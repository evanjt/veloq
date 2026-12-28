//! Applying a finished run: the save that installs a section set and writes its
//! changes, the cached forms of it, and the deferred tail that merges across
//! sports and refreshes the indicators.

use super::*;

impl PersistentEngine {
    /// Hot path of apply_sections: replace in-memory sections, persist
    /// them to SQLite, clear the relevant LRU caches. Returns as soon as
    /// the new section set is durably saved and queryable from in-memory
    /// reads. Does NOT do the cross-sport merge or the indicator
    /// recompute - those are the deferred tail
    /// (`apply_sections_finalize`) so callers that want the UI interactive
    /// can return after `_save` and do the tail on a background thread.
    ///
    /// If `save_sections_over` fails the prior in-memory state is restored -
    /// the rollback contract is unchanged from the monolithic
    /// `apply_sections`.
    pub fn apply_sections_save(&mut self, sections: Vec<FrequentSection>) -> SqlResult<()> {
        self.apply_sections_save_prepared(sections, None, Some(&DetectionRun::applied_now()))
    }

    /// The save. The ranking reads every pass, date and track, so it does not
    /// run on the engine's connection (`rank_after_write`): under the library
    /// lock the saved sections carry the scores they had, or none, until the
    /// lock's release ranks them.
    ///
    /// `run` is the detection run the save belongs to, whose history row it
    /// writes in the transaction that writes the changes. `None` for a save
    /// that records its run elsewhere or is no run's: a rebuild, a restore.
    pub(super) fn apply_sections_save_prepared(
        &mut self,
        sections: Vec<FrequentSection>,
        prepared: Option<(super::super::identity::SectionIdentity, ReplayApplied)>,
        run: Option<&DetectionRun>,
    ) -> SqlResult<()> {
        self.identity_restore_if_owed();
        // A detected section with no portions at all is a producer bug, not an
        // input to handle: the detector cannot draw a line nobody traversed.
        // The unpooled case below is the ordinary one and stays a silent drop.
        // Release keeps that drop rather than panicking across the UniFFI
        // boundary, so this catches an upstream regression in debug only.
        // A pinned section is the exception: a pin freezes existence, so the
        // fold carries it with whatever portions it still has, none included.
        // The batch an idle detect handed out has no arrival behind it, so it
        // is a replay of no step: nothing moves and nothing is written.
        if prepared.is_none() && self.take_idle_batch(&sections) {
            if let Some(run) = run {
                let counts = super::super::identity::SectionChangeCounts::default();
                record_keyed_job_run_detail(
                    &self.db,
                    &run.job_run(&counts),
                    run.started_at,
                    &run.key,
                    &run.detail(),
                );
            }
            return Ok(());
        }
        let pinned: std::collections::HashSet<String> =
            self.pinned_section_ids().into_iter().collect();
        debug_assert!(
            !sections.iter().any(|s| !s.is_user_defined
                && s.activity_portions.is_empty()
                && !pinned.contains(&s.id)),
            "apply_sections_save was handed a section with no portions"
        );
        // Remap the raw detection batch through the assign-once identity +
        // hysteresis registry into the id-stable, churn-damped VISIBLE catalogue
        // the app renders. Run on a clone of the registry so a failed save never
        // advances identity past what is durable in the DB; commit it only on Ok.
        // With an ingest open the clone is the registry the ingest began on.
        let (trial_identity, applied) = match prepared {
            Some(prepared) => prepared,
            None => {
                let mut identity = self.identity.replay_origin();
                let applied = self
                    .section_identity_apply_into(&mut identity, SectionReplay::whole(sections))?;
                (identity, applied)
            }
        };
        let ReplayApplied {
            mut visible,
            events,
            raw: raw_for_convergence,
            arrived,
            adoptions,
            ends,
        } = applied;
        // A section whose every portion belongs to an activity the pool no
        // longer holds gets zero junction rows, so no trigger fires and it renders
        // as "0 visits" over an empty detail screen. Keep it out of the visible
        // catalogue. The registry row stays, so the hysteresis still dissolves the
        // ground on its own schedule and its grave can re-emerge under the old id.
        visible.retain(|section| {
            let any_pooled = !section.is_user_defined
                && section
                    .activity_portions
                    .iter()
                    .any(|p| self.activity_metadata.contains_key(&p.activity_id));
            match drop_reason(
                section.is_user_defined || pinned.contains(&section.id),
                section.activity_portions.len(),
                any_pooled,
            ) {
                Some(why) => {
                    log::warn!(
                        "veloqrs: [apply_sections_save] dropping section {} - {}",
                        section.id,
                        why,
                    );
                    false
                }
                None => true,
            }
        });
        // The identity layer owns only the auto catalogue. Carry the durable
        // user-defined sections (custom + accepted) already held in memory across
        // the apply so get_sections() keeps mirroring the full visible catalogue -
        // the in-memory matcher must keep seeing custom sections after a detect.
        // save_sections_over skips them (durable rows), so this touches only the view.
        for s in &self.sections {
            if s.is_user_defined && !visible.iter().any(|v| v.id == s.id) {
                visible.push(s.clone());
            }
        }
        let old_sections = std::mem::replace(&mut self.sections, visible);
        // Make the trial registry live BEFORE the save: `save_sections_over` writes its
        // blob inside the same transaction as the catalogue, so the two
        // commit atomically and a crash cannot leave the registry ahead of the DB.
        let old_identity = std::mem::replace(&mut self.identity, trial_identity);
        let keyed = run.map(|run| super::super::catalogue::CatalogueRun {
            run,
            arrived: &arrived,
        });
        match self.save_sections_over(&events, &adoptions, &ends, &old_sections, keyed.as_ref()) {
            Ok(()) => {
                // The prior catalogue and registry hold the payloads the new
                // ones carried over, so they go before any edit below, which
                // would otherwise copy each section it touches.
                drop(old_sections);
                drop(old_identity);
                if let Some(raw) = raw_for_convergence {
                    self.raw_sections = Some(Arc::from(raw));
                }
                self.sections_dirty = false;
                // Clear activity_traces to prevent memory leak. These GPS
                // traces were used for consensus computation but aren't
                // persisted; shrink_to_fit() releases the bucket
                // allocation too.
                let traced: Vec<usize> = self
                    .sections
                    .iter()
                    .enumerate()
                    .filter(|(_, s)| s.activity_traces.capacity() > 0)
                    .map(|(idx, _)| idx)
                    .collect();
                self.edit_sections(traced, |_, section| {
                    section.activity_traces.clear();
                    section.activity_traces.shrink_to_fit();
                });
                self.section_cache.clear();
                self.invalidate_perf_cache();
                // A traversal counts only once its coverage is known, so the
                // rows just written are measured before the save returns. The
                // counts the save leaves are the ones a reopen reads.
                let _ = self.backfill_section_coverage();
                self.rank_after_write();
                if let Err(e) = self.settle_record_restore() {
                    log::warn!("veloqrs: [detection] record restore retry paused: {}", e);
                }
                Ok(())
            }
            Err(e) => {
                // The transaction rolled back both the catalogue and the blob;
                // roll the in-memory registry back to match.
                self.sections = old_sections;
                self.identity = old_identity;
                Err(e)
            }
        }
    }

    /// Write what the section registry shows as the saved catalogue, with no
    /// detect and no arrival: the replay steps nothing and fires no event.
    /// A restore that put a backed-up registry in place of this library's
    /// calls it, so the library shows the backed-up catalogue at once.
    pub(crate) fn apply_section_registry_view(&mut self) -> SqlResult<()> {
        self.identity_restore_if_owed();
        let mut identity = self.identity.replay_origin();
        let applied =
            self.section_identity_apply_into(&mut identity, SectionReplay::<()>::new(Vec::new()))?;
        self.apply_sections_save_prepared(Vec::new(), Some((identity, applied)), None)?;
        self.apply_sections_finalize();
        Ok(())
    }

    /// Whether `sections` is the batch the last idle detect handed out,
    /// forgetting that batch either way: it answers one apply.
    pub(super) fn take_idle_batch(&mut self, sections: &[FrequentSection]) -> bool {
        self.idle_batch.take().is_some_and(|idle| {
            idle.len() == sections.len() && idle.iter().zip(sections).all(|(a, b)| a.id == b.id)
        })
    }

    /// Cache-aware hot save: `apply_sections_save`, then advance the
    /// evidence cache iff the save succeeded. `update` is the worker's
    /// `CacheUpdate`, or None for the no-new-activities short-circuit.
    /// With no update, the cache stays as-is.
    ///
    /// The consistency contract: the cache must never get ahead of the applied
    /// catalogue. On success the returned cache exactly reflects the sections
    /// just persisted, so it is adopted wholesale. On failure `apply_sections_save`
    /// has already rolled the in-memory sections back to the prior state, so the
    /// cache is dropped (`invalidate_evidence_cache`) and the next detect
    /// cold-rebatches from the real DB state rather than from a catalogue that was
    /// never durably saved.
    pub fn apply_sections_save_with_cache(
        &mut self,
        sections: Vec<FrequentSection>,
        update: Option<CacheUpdate>,
    ) -> SqlResult<()> {
        self.apply_sections_save_with_cache_row(sections, update, None)
    }

    /// The same save, with the cache blob already encoded.
    ///
    /// The encode is the expensive half, about 13 MB and 60 ms at 1,000
    /// activities, and it ran here under the write lock while every reader
    /// waited it out. `encode_cache_for_apply` pays it on the worker before the
    /// lock is taken and hands the row in, so what is left under the lock is the
    /// save, the in-memory adoption and one `INSERT`. That is the shape the
    /// checkpoint path has used since it was measured.
    ///
    /// `encoded` is `None` for the harness path, which has no worker to encode
    /// on, and for a run with no cache to persist. A `None` beside a `Some`
    /// update falls back to encoding here, so the contract is unchanged and only
    /// the cost moves.
    pub fn apply_sections_save_with_cache_row(
        &mut self,
        sections: Vec<FrequentSection>,
        update: Option<CacheUpdate>,
        encoded: Option<EvidenceRow>,
    ) -> SqlResult<()> {
        self.apply_sections_save_with_cache_row_prepared(sections, update, encoded, None, None)
    }

    /// The same save over a replay already taken off the lock, when there is
    /// one.
    pub(super) fn apply_sections_save_with_cache_row_prepared(
        &mut self,
        sections: Vec<FrequentSection>,
        update: Option<CacheUpdate>,
        encoded: Option<EvidenceRow>,
        prepared: Option<(super::super::identity::SectionIdentity, ReplayApplied)>,
        run: Option<&DetectionRun>,
    ) -> SqlResult<()> {
        // A checkpoint is a mid-fold snapshot, never the record of what was
        // persisted: adopting one as the final cache silently poisons the next
        // detect. The callers drain to the real update, so reaching here with
        // one is a bug in the caller, not a state to tolerate.
        debug_assert!(
            !update.as_ref().is_some_and(|u| u.checkpoint),
            "apply_sections_save_with_cache adopted a mid-fold checkpoint as the final cache"
        );
        self.boundary_records = update
            .as_ref()
            .map(|u| u.boundaries.clone())
            .unwrap_or_default();
        self.apply_pool = update.as_ref().map(|u| u.pool.clone());
        self.apply_held_out = update.as_ref().map(|u| u.held_out.clone());
        self.apply_held_lines = update.as_ref().and_then(|u| u.held_lines.clone());
        let saved = self.apply_sections_save_prepared(sections, prepared, run);
        self.apply_pool = None;
        self.apply_held_out = None;
        self.apply_held_lines = None;
        self.boundary_records.clear();
        match saved {
            Ok(()) => {
                if let Some(u) = update {
                    // A ride is taken in by the first run applied over it, and
                    // the processed set names every ride an earlier run took
                    // in. The cache's folded set cannot stand in for it: the
                    // engine hands the cache to the worker for the run, which
                    // leaves its own set empty, and a checkpoint folds rides no
                    // run applied.
                    // A ride stored under the run was read by it before the
                    // store, so it is taken in by the next run instead.
                    let evicted = self.evicted_since_spawn();
                    let mut taken_in: Vec<String> = u
                        .pool
                        .iter()
                        .filter(|id| !self.processed_activity_ids.contains(*id))
                        .filter(|id| !evicted.contains(*id))
                        .cloned()
                        .collect();
                    taken_in.sort();
                    let joined_user = self.attach_new_rides_to_user_sections(&taken_in);
                    let joined_removed = self.attach_new_rides_to_removed_sections(&taken_in);
                    // The attach rewrites the rows of every ride it joins, and a
                    // rewritten row carries no coverage until it is measured. A
                    // visit count reads coverage, and the indicator pass that
                    // follows this apply reads visit counts, so the rows are
                    // measured here, as the attach tier does.
                    if joined_user > 0 || joined_removed > 0 {
                        self.backfill_section_coverage();
                    }
                    if u.folded_ids.iter().any(|id| evicted.contains(id)) {
                        // The cache folded a ride from data the store since
                        // replaced: adopting it would keep the old cut, so the
                        // next run folds again from the stored rows.
                        self.invalidate_evidence_cache();
                        self.sections_dirty = true;
                        return Ok(());
                    }
                    self.section_evidence_cache = Arc::new(u.cache);
                    self.cache_folded_ids = Arc::new(u.folded_ids);
                    self.evidence_cache_restored = true;
                    match encoded {
                        // An empty fold has nothing to file, and the row that
                        // is there describes a cache this apply just replaced.
                        _ if self.cache_folded_ids.is_empty() => {
                            self.clear_persisted_evidence_cache()
                        }
                        Some(row) => {
                            // Encoded before the lock, so a config that moved
                            // since files the row under a digest a restore
                            // would refuse.
                            let current = row.digest == self.evidence_config_digest();
                            self.evidence_row_current = self.write_evidence_row(&row) && current;
                        }
                        None => self.persist_evidence_cache(),
                    }
                }
                Ok(())
            }
            Err(e) => {
                self.invalidate_evidence_cache();
                Err(e)
            }
        }
    }

    /// Cache-aware equivalent of `apply_sections`: the hot save-with-cache
    /// followed by the deferred finalize tail, under one engine lock. The
    /// cutover's detect and the harness ingest take it; a detection worker
    /// splits the two halves across separate engine locks instead.
    ///
    /// The run regrouped and committed on its own connection, and the apply
    /// adopts that commit, as the worker's own apply does. The shared engine's
    /// lock take follows it anyway, but an engine opened on its own has no lock
    /// take to do it: left on the groups it held at spawn, its next run
    /// regroups the whole pool from nothing and has its write refused as stale.
    /// The grouping stays owed, since the result does not say whether a store
    /// landed while the run went.
    pub fn apply_sections_with_cache(
        &mut self,
        sections: Vec<FrequentSection>,
        update: Option<CacheUpdate>,
    ) -> SqlResult<()> {
        self.apply_sections_save_with_cache(sections, update)?;
        self.follow_committed_groups();
        self.apply_sections_finalize();
        Ok(())
    }

    /// Deferred tail of apply_sections: activity-indicator recompute. It is
    /// best-effort (errors are logged, not returned) because it doesn't affect
    /// the ability to query the just-saved sections, it only refines derived
    /// state. Safe to invoke on a background thread after
    /// `apply_sections_save` returns.
    pub fn apply_sections_finalize(&mut self) {
        self.apply_sections_finalize_with_progress(None);
    }

    /// Variant that emits phase markers to the supplied progress tracker
    /// so the UI can show "still recomputing indicators" instead of a
    /// frozen-looking 100% bar.
    pub fn apply_sections_finalize_with_progress(
        &mut self,
        progress: Option<&super::super::super::SectionDetectionProgress>,
    ) {
        if let Some(p) = progress {
            p.set_phase("recomputing_indicators", 1);
        }
        if let Err(e) = self.recompute_owed_indicators() {
            log::warn!(
                "veloqrs: [apply_sections_finalize] Indicator recomputation failed: {}",
                e
            );
        }
        self.fill_cutover_counts();
        // The indicators and cutover counts above move what the ranking reads, so the
        // save's own ranking is stale until this one.
        self.rank_after_write();
        if let Some(p) = progress {
            p.increment();
            p.set_phase("complete", 1);
            p.increment();
        }
    }

    /// Apply completed section detection results synchronously: hot save
    /// path followed by the deferred tail. Runs both stages in one call on the
    /// calling thread. Callers that want to keep the UI responsive during the tail should use `apply_sections_save` followed by
    /// `apply_sections_finalize` on a background thread.
    pub fn apply_sections(&mut self, sections: Vec<FrequentSection>) -> SqlResult<()> {
        self.apply_sections_save(sections)?;
        self.follow_committed_groups();
        self.apply_sections_finalize();
        Ok(())
    }
}
