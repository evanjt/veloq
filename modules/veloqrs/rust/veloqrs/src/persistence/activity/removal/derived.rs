//! Clearing what the engine can derive again, keeping what the athlete made.

use super::*;

/// What a derived-data clear removed and what it kept.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct DerivedClear {
    pub sections_removed: u32,
    pub activities_removed: u32,
    pub activities_kept: u32,
}

/// Remove the detected catalogue and the route caches, keeping every
/// section the athlete touched. Returns how many sections went.
pub(crate) fn wipe_derived_catalogue(db: &rusqlite::Connection) -> SqlResult<usize> {
    let sections = super::super::super::sections::wipe_detected_sections(db)?;
    // Every indicator row the engine writes targets a section; the legacy
    // route kinds target route groups, which this wipe empties whole, so they
    // go too.
    db.execute(
        "DELETE FROM activity_indicators WHERE target_id NOT IN (SELECT id FROM sections)",
        [],
    )?;
    // An excluded match row is the athlete taking one attempt out of a route,
    // and the `activity_matches` entry in `persistence/tables.rs` declares it
    // the record part of an otherwise derived table. Both group writers hold
    // this policy through `write_group_catalogue` in `persistence/routes.rs`,
    // which keeps the row of every pair that survives a regroup, and so its
    // exclusion. This wipe was the one that did not,
    // so a clear took every exclusion the athlete had made.
    //
    // The spared row outlives its group until the next regroup re-mints one.
    // Nothing shows it: every read either joins through `sections` and
    // `section_activities`, which this wipe empties, or is keyed by a route id
    // that now has no group.
    // The routes go with their groups, so their ids, members and chosen
    // references are held for the regroup that follows to carry the names and
    // numbers by.
    super::super::super::route_hold::hold_routes_through_wipe(db)?;
    db.execute_batch(
        "DELETE FROM route_groups;
         DELETE FROM activity_matches WHERE excluded = 0;
         DELETE FROM overlap_cache;",
    )?;
    // The generation stays where it was, so the layer would still read as
    // current for the groups just deleted.
    super::super::super::route_lines::clear(db)?;
    Ok(sections)
}

impl PersistentEngine {
    /// Clear detected route/section data, keeping GPS tracks, activities and
    /// user-defined sections intact. Used when route matching is toggled off
    /// to free section memory without losing the underlying GPS data (needed
    /// for heatmap).
    pub fn clear_routes_and_sections(&mut self) -> SqlResult<()> {
        // One commit, so a kill mid-wipe cannot leave the exclusions held and
        // their rows still in place, or the rows gone and nothing held.
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        wipe_derived_catalogue(&tx)?;
        tx.commit()?;

        self.groups.clear();
        self.load_sections()?;
        self.invalidate_evidence_cache();
        self.set_groups_dirty(true);
        self.sections_dirty = true;
        self.clear_memory_caches();

        log::info!("[engine] Cleared routes and sections (GPS tracks preserved)");
        Ok(())
    }

    /// Empty what the engine can re-derive and keep what the athlete made.
    ///
    /// The catalogue side is the detection wipe's own predicate and the
    /// activity side is the retention delete's reference exclusion, so a
    /// hand-cut, trimmed or disabled section and the stream its geometry is
    /// cut from survive by construction. The ledger, pins, intents, names,
    /// identity registry and cutover archive are records and are not touched.
    /// So is an excluded match row, which is the athlete taking one attempt
    /// out of a route: `wipe_derived_catalogue` spares it. A lap taken out of
    /// an auto section goes with the section's rows and is held for the
    /// re-detect, which puts it back on the re-minted id, and so does a drawn
    /// section's replacement of one.
    /// Every spared section comes back memberless until the next detect
    /// re-matches it.
    /// An activity is deleted only when intervals.icu sends it again; a key
    /// minted here, a row read from a file and one holding a file original
    /// stay even when linked to an intervals.icu page, and `activities_kept`
    /// counts them.
    #[doc(hidden)]
    pub fn clear_derived(&mut self) -> SqlResult<DerivedClear> {
        self.clear_derived_for(true)
    }

    /// `clear_derived`, told whether a credential is held to send the
    /// activities again. With none, no activity is deleted: the stored copy is
    /// the only one until the athlete signs in.
    pub fn clear_derived_for(&mut self, refills: bool) -> SqlResult<DerivedClear> {
        self.identity_restore_if_owed();
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let sections_removed = wipe_derived_catalogue(&tx)?;
        // A version that stores its line reads without its ride, so the ride is
        // not kept for it. Store the lines of those that do not yet, where the
        // stream still gives them: one it cannot rebuild keeps its ride.
        if refills {
            let unstored: Vec<String> = tx
                .prepare(
                    "SELECT DISTINCT rep_activity_id FROM section_geometry
                     WHERE rep_activity_id IS NOT NULL AND length(blob) = 0",
                )?
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<SqlResult<_>>()?;
            for activity_id in &unstored {
                super::super::super::sections::history::store_geometry_cut_from_on(
                    &tx,
                    activity_id,
                    false,
                )?;
            }
        }
        // Only a row every part of which comes back is the engine's to delete:
        // a key minted here, or an imported file's row, may be linked to a
        // page that serves no track, and has no other copy.
        let doomed = format!(
            "FROM activities a WHERE {} AND {REFERENCE_ACTIVITY_EXCLUSION}",
            super::super::super::ride_sources::CLEAR_DROPPABLE_SQL,
        );
        // A row that fails to read is an unreadable dormant reference, and the
        // clear stops there rather than keep going with a partial list.
        let removed_ids: Vec<String> = if refills {
            tx.prepare(&format!("SELECT a.id {doomed}"))?
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<SqlResult<_>>()?
        } else {
            Vec::new()
        };
        let mut activities_removed = 0;
        for id in &removed_ids {
            activities_removed += tx.execute("DELETE FROM activities WHERE id = ?1", [id])?;
        }
        for id in &removed_ids {
            delete_activity_keyed_rows(&tx, id, KeepAthleteRows::Yes)?;
        }
        super::super::super::new_ground::invalidate(&tx, &mut self.new_ground)?;
        super::super::super::schema::recompute_all_heatmap(&tx)?;
        let activities_kept: u32 =
            tx.query_row("SELECT COUNT(*) FROM activities", [], |row| row.get(0))?;
        tx.execute("DELETE FROM processed_activities", [])?;
        super::super::super::sections::detection::delete_evidence_rows(&tx)?;
        super::super::super::attempts::release_held_leases_in(&tx, self.lease_generation()?)?;
        // Every section and many activities are about to be derived again, so
        // a copy made before the clear is read again rather than patched.
        super::super::super::link_feed::mint_epoch(&tx)?;
        // A removed activity stays a phantom member of a carried section
        // otherwise, and the next apply would re-insert its junction row
        // against a foreign key that no longer resolves. The purged registry
        // is written once, inside the transaction, and published after it.
        let mut identity = self.identity.clone();
        let mut sections = self.sections.clone();
        for id in &removed_ids {
            super::super::super::sections::purge_activity_from_tiers(
                &mut identity,
                &mut sections,
                id,
            );
        }
        let blob =
            super::super::super::sections::identity_blob_for(&identity).ok_or_else(|| {
                rusqlite::Error::ToSqlConversionFailure("Cannot encode section identity".into())
            })?;
        tx.execute(
            "INSERT INTO identity_state (key, blob, updated_at)
             VALUES (?, ?, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
            params![super::super::super::sections::SECTION_IDENTITY_KEY, blob],
        )?;
        let cleared = serde_json::json!({
            "sections_removed": sections_removed,
            "activities_removed": activities_removed,
            "activities_kept": activities_kept,
        });
        super::super::super::library_events::record(
            &tx,
            super::super::super::library_events::LibraryEvent::Clear,
            Some(&cleared),
        )?;
        tx.commit()?;

        self.identity = identity;
        self.sections = sections;
        for id in &removed_ids {
            self.activity_metrics.remove(id);
        }
        self.processed_activity_ids.clear();
        self.forget_evidence_cache_in_memory();
        self.signature_cache.clear();
        self.time_streams.clear();
        self.groups.clear();
        // Everything that cannot fail runs before the reloads that can, so a
        // failed reload leaves the dirty markers set rather than memory short
        // of what the commit just wrote.
        self.set_groups_dirty(true);
        self.sections_dirty = true;
        self.clear_memory_caches();
        self.mark_heatmap_dirty();
        self.load_metadata()?;
        self.load_sections()?;
        // A section load settles the flag, and the catalogue it just read is
        // the one the wipe emptied, so the next detect still has to re-cut.
        self.sections_dirty = true;

        log::info!(
            "[engine] Cleared derived data: {} sections, {} activities removed, {} kept",
            sections_removed,
            activities_removed,
            activities_kept
        );
        Ok(DerivedClear {
            sections_removed: sections_removed as u32,
            activities_removed: activities_removed as u32,
            activities_kept,
        })
    }
}
