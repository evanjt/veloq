//! Loading the engine's in-memory tier from the database, each loader on its
//! own so one failure leaves the rest.

use super::*;

impl PersistentEngine {
    /// Load all metadata and groups from the database.
    ///
    /// Each loader runs independently: one failing (a bad row, a transient
    /// SQLITE_BUSY) must not abort the rest, or the engine comes up with an
    /// arbitrarily truncated view of the data. Corruption errors propagate
    /// so the caller can quarantine the file.
    pub fn load(&mut self) -> SqlResult<()> {
        self.load_in_mode(EngineOpenMode::Foreground)
    }

    /// `load` for a push handler's engine. The metadata backfill and the
    /// identity registry write are repairs the next foreground open makes, and
    /// a push has a few seconds and no need of either.
    pub fn load_for_push(&mut self) -> SqlResult<()> {
        self.load_in_mode(EngineOpenMode::Push)
    }

    fn load_in_mode(&mut self, mode: EngineOpenMode) -> SqlResult<()> {
        // A repair before the token is read, so it is this open's own write and
        // not one another session made. It runs before the sections load, which
        // then reads the row as user-made.
        if mode == EngineOpenMode::Foreground
            && let Err(e) = self.repair_drawn_sections_user_made()
        {
            log::warn!(
                "veloqrs: [PersistentEngine] load: drawn-section repair failed: {}",
                e
            );
        }
        // Read before any loader: a write that lands during the load may be
        // missed by a loader that already ran, so it must stay owed.
        let token_before_load = self.external_write_token();
        // Before the groups: whether they stand is a question about the rule
        // they were made under, and the rule is what this loads.
        let match_strictness = self.load_match_strictness_from_settings();
        let outcomes = [
            ("metadata", self.load_metadata()),
            ("heatmap_hidden", self.load_heatmap_hidden()),
            ("groups", self.load_groups()),
            ("sections", self.load_sections()),
            ("processed_activity_ids", self.load_processed_activity_ids()),
            ("activity_metrics", self.load_activity_metrics()),
            ("match_strictness", match_strictness),
            ("section_config", self.load_section_config_from_settings()),
        ];
        let mut first_error: Option<rusqlite::Error> = None;
        for (name, result) in outcomes {
            if let Err(e) = result {
                log::error!("veloqrs: [PersistentEngine] load: {} failed: {}", name, e);
                if first_error.is_none() {
                    first_error = Some(e);
                }
            }
        }
        let loaded_whole = first_error.is_none();
        if mode == EngineOpenMode::Foreground {
            self.refresh_section_rank_inputs();
            // After the groups load, which numbers any route that has no
            // number yet. A library upgraded with stored groups has no layer.
            if let Err(e) = route_lines::ensure_current(&self.db) {
                log::warn!("veloqrs: [PersistentEngine] route line layer: {}", e);
            }
            // A Garmin row stored as Other before its sport was read, outside
            // any window a listing reaches again.
            if let Err(e) = self.repair_other_garmin_rows() {
                log::warn!("veloqrs: [PersistentEngine] garmin sport repair: {}", e);
            }
            // A judgement a closed app left owed is made once the library loads.
            self.settle_best_efforts_judgement();
        }
        // The tiers speak for the file as it stood before the first loader.
        self.seen_external_write_token = token_before_load;
        if let Some(e) = first_error
            && is_corruption_error(&e)
        {
            return Err(e);
        }

        // The config is loaded before the cache's first read checks its digest.
        if loaded_whole {
            self.mark_evidence_cache_unrestored();
        }

        // Read the cutover token and set the pending flag. Nothing slow.
        self.check_cutover_state();

        // Prefer the persisted registry blob (exact debounce + tombstone
        // state). Failing that, seed the identity registry from the sections
        // just loaded so an existing install adopts its current ids as stable
        // seeds. The evidence cache stays cold (the next detect cold-rebatches),
        // but identity is preserved: a resync carries the seeded ids onto their
        // surviving ground rather than re-deriving them. Must run after both
        // `sections` and `metadata` load so it sees the managed catalogue and
        // the activity set.
        // A reseed off a truncated `sections` (a loader error this function
        // deliberately continues past) stays in memory, so the next open reseeds
        // from the whole catalogue instead of restoring the truncation.
        // A launch whose owed work follows leaves a current blob's decode to
        // it, off the thread the first screen waits on.
        let deferrable = std::mem::take(&mut self.identity_restore_deferrable);
        if mode == EngineOpenMode::Push {
            self.identity_unrestored = true;
            self.identity_reseed_persists = false;
        } else if deferrable && self.section_identity_blob_current() {
            self.identity_unrestored = true;
            self.identity_reseed_persists = loaded_whole;
        } else {
            self.identity_unrestored = false;
            if !self.section_identity_restore() {
                self.section_identity_reseed();
                if loaded_whole {
                    self.section_identity_persist();
                }
            }
        }

        // Same for routes: restore the persisted registry (mint counter +
        // seniority), else adopt the loaded group_ids as stable seeds. Must run
        // after `groups` load.
        if !self.route_identity_restore() {
            self.route_identity_reseed();
        }

        // Repair for libraries written before the activity write filled these
        // itself. The fitness import remains authoritative.
        let backfilled = if mode == EngineOpenMode::Foreground {
            self.fill_activity_metadata_from_metrics(None).unwrap_or(0)
        } else {
            0
        };
        if backfilled > 0 {
            log::info!(
                "veloqrs: [PersistentEngine] Backfilled activity metadata for {} activities",
                backfilled
            );
        }

        // If activities exist but none are marked as processed (migration cleared the table),
        // mark sections as dirty so re-detection runs with the updated algorithm.
        if !self.activity_metadata.is_empty() && self.processed_activity_ids.is_empty() {
            log::info!(
                "veloqrs: [PersistentEngine] {} activities but no processed IDs - marking sections dirty for re-detection",
                self.activity_metadata.len()
            );
            self.sections_dirty = true;
        }

        // Warm the named-corridor overlay so memory-only listings (which may not
        // refresh it themselves) start correct rather than empty. One EXISTS
        // probe when no names exist.
        self.ensure_named_overlay();

        // Once per open, after the config and sections load, and not while the
        // cutover still owes a re-cut: that re-cut replaces the auto rows, and
        // the recount runs on the open after it.
        if mode == EngineOpenMode::Foreground && loaded_whole && !self.cutover_is_owed() {
            self.start_section_repairs();
            library_check::start_if_due(&self.db, &self.db_path);
        }

        // Indicators are not populated here: the version pass runs once in
        // `PersistentEngine::new`, and `get_activity_indicators` only reads.

        Ok(())
    }
}
