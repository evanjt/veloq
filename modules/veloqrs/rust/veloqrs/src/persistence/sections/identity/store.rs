//! The registry on the engine: its reads, the stored blob it restores from and
//! persists to, a rekey, the hold over a final cut, and a backup's registry
//! installed in its place, with the relinquish and admit that keep it in step.

use super::*;

impl PersistentEngine {
    #[cfg(test)]
    pub(in crate::persistence::sections) fn section_era_snapshot(
        &self,
        real_id: &str,
    ) -> serde_json::Map<String, serde_json::Value> {
        section_era_snapshot_on(&self.db, real_id)
    }

    /// Every id the database holds or has held: the live rows, the rows the
    /// view hides, and every id the ledger, the geometry versions or the pins
    /// name, the cutover's archived states among them. A content id retired by
    /// a merge or a delete never comes back for the same ground, or its history
    /// would read as one section. The ledger and the pins outlive the
    /// `sections` wipe, so a mint that skipped them could re-issue an id a dead
    /// pin still claims.
    pub(super) fn stored_section_ids(&self) -> SqlResult<BTreeSet<String>> {
        let mut stmt = self.db.prepare(
            "SELECT id FROM sections
             UNION SELECT section_id FROM section_history
             UNION SELECT section_id FROM section_geometry
             UNION SELECT section_id FROM section_pins",
        )?;
        stmt.query_map([], |row| row.get::<_, String>(0))?.collect()
    }

    /// Read accessor for tests: every id a mint has to avoid, as a scan.
    #[doc(hidden)]
    pub fn section_ids_a_mint_must_avoid(&self) -> SqlResult<BTreeSet<String>> {
        self.stored_section_ids()
    }

    /// Read accessor for tests/measurement: the number of visible registry rows.
    #[doc(hidden)]
    pub fn section_identity_visible_len(&self) -> usize {
        self.identity.rows.len()
    }

    /// The payload the registry holds for a real id, whichever pure id it sits under.
    #[cfg(test)]
    pub(crate) fn section_identity_payload(&self, real_id: &str) -> Option<&FrequentSection> {
        self.identity
            .rows
            .values()
            .find(|r| r.real_id == real_id)
            .map(|r| &*r.section)
    }

    /// The last RAW detection catalogue applied, before the identity/hysteresis
    /// remap. This is the convergence truth, order-free and tracking the
    /// batch every step, as opposed to the DAMPED `get_sections()` view, which
    /// can lag it by up to `k` steps while a dissolve debounces. The parity
    /// gates compare this so a legitimate hysteresis lag is not read as a
    /// detection desync.
    #[doc(hidden)]
    pub fn raw_detection_catalogue(&self) -> &[FrequentSection] {
        self.raw_sections.as_deref().unwrap_or(&[])
    }

    /// Test-only fingerprint of the full section registry state (visible ids,
    /// tombstones, debounce, seen, ordinal), for asserting a restart restores it
    /// exactly. Behind `synthetic` so it never reaches the shipped API.
    #[cfg(feature = "synthetic")]
    pub fn section_identity_fingerprint(&self) -> Vec<u8> {
        codec::serialize_gps_composite(&self.identity).unwrap_or_default()
    }

    /// Test-only view of the graves as (pure join id, real id) pairs. The seam
    /// tests assert these track the pure layer's tombstones exactly, which no
    /// public read exposes.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_grave_rows(&self) -> Vec<(String, String)> {
        self.identity
            .graves
            .iter()
            .map(|(pid, r)| (pid.clone(), r.real_id.clone()))
            .collect()
    }

    /// Test-only view of the pure layer's tombstoned join ids, sorted.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_tombstone_ids(&self) -> Vec<String> {
        self.identity.hysteresis.tombstone_ids()
    }

    /// Test-only override of the registry's tombstone horizon, for a replay
    /// that sweeps it.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_set_tombstone_horizon(&mut self, steps: u64) {
        self.identity_restore_if_owed();
        self.identity.hysteresis.set_tombstone_horizon_steps(steps);
    }

    /// Test-only view of each tombstoned join id with the step that retired
    /// it, sorted by id, and the pure layer's step clock.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_tombstone_clock(&self) -> (Vec<(String, Option<u64>)>, u64) {
        let hysteresis = &self.identity.hysteresis;
        let stamps = hysteresis
            .tombstone_ids()
            .into_iter()
            .map(|pid| {
                let retired_at = hysteresis.tombstone_retired_at(&pid);
                (pid, retired_at)
            })
            .collect();
        (stamps, hysteresis.steps())
    }

    /// Test-only view of the pure layer's visible join ids, sorted.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_pure_visible_ids(&self) -> Vec<String> {
        self.identity.hysteresis.visible_ids()
    }

    /// Test-only count of pure-layer ids with an active debounce.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_pending_len(&self) -> usize {
        self.identity.hysteresis.pending_len()
    }

    /// Test-only mirror view, one tuple per visible registry row: the pure join
    /// id, the real DB id, the ground the pure layer holds under that join id
    /// (empty when it holds none, itself a seam breach), and the payload
    /// polyline persisted under the real id. The seam tests assert the two
    /// geometries are equal after every apply.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_mirror_rows(
        &self,
    ) -> Vec<(String, String, Vec<GpsPoint>, Vec<GpsPoint>)> {
        self.identity
            .rows
            .iter()
            .map(|(pid, r)| {
                let pure_ground = self
                    .identity
                    .hysteresis
                    .ground_of(pid)
                    .map(<[GpsPoint]>::to_vec)
                    .unwrap_or_default();
                (
                    pid.clone(),
                    r.real_id.clone(),
                    pure_ground,
                    r.section.polyline.clone(),
                )
            })
            .collect()
    }

    /// The whole section registry as a version-tagged serde blob, or None if
    /// serialisation fails. Written INSIDE the `save_sections_over` transaction (via
    /// `write_identity_state`) so the registry and the catalogue it describes
    /// commit atomically, a crash cannot leave the blob ahead of the DB. The
    /// leading byte is [`SECTION_IDENTITY_BLOB_VERSION`]; a mismatch on restore
    /// reseeds rather than misparsing. rmp-encoded, not postcard: the payload
    /// carries GpsPoint composites (see the version-constant note).
    pub(crate) fn section_identity_blob(&self) -> Option<Vec<u8>> {
        identity_blob_for(&self.identity)
    }

    /// The one owner of an open's deferred restore: restore the registry, or
    /// reseed it from the loaded sections when no blob stands, the first time
    /// anything reads or writes it. A push's reseed stays in memory, as it did
    /// when it ran at open, and a launch's is written when its open loaded the
    /// whole catalogue.
    pub(crate) fn identity_restore_if_owed(&mut self) {
        if !self.identity_unrestored {
            return;
        }
        self.identity_unrestored = false;
        let persists = std::mem::take(&mut self.identity_reseed_persists);
        if !self.section_identity_restore() {
            self.section_identity_reseed();
            if persists {
                self.section_identity_persist();
            }
        }
    }

    /// Whether the stored registry blob carries this build's version tag, read
    /// without the blob, so a launch can leave its decode to the owed work.
    pub(crate) fn section_identity_blob_current(&self) -> bool {
        self.db
            .query_row(
                "SELECT hex(substr(blob, 1, 1)) FROM identity_state WHERE key = ?",
                rusqlite::params![SECTION_IDENTITY_KEY],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
            .is_some_and(|tag| tag == format!("{SECTION_IDENTITY_BLOB_VERSION:02X}"))
    }

    /// Install a registry decoded off the engine lock from `stored`, if the
    /// restore is still owed and the row still holds `stored`. A row that moved
    /// since the read, or a restore already made, leaves the decode unused.
    pub(crate) fn install_decoded_registry(&mut self, stored: &[u8], identity: SectionIdentity) {
        if !self.identity_unrestored {
            return;
        }
        match super::recut::stored_registry(&self.db) {
            Ok(Some(now)) if now == stored => {}
            _ => return,
        }
        self.identity_unrestored = false;
        self.identity_reseed_persists = false;
        self.identity = identity;
        self.share_loaded_sections();
    }

    /// Restore the section registry from its persisted blob. Returns false, so
    /// the caller reseeds from the DB rows, when there is no blob (a fresh
    /// install), the version byte does not match, or it fails to decode.
    /// Treating an UNREADABLE blob exactly like a missing one is crash-consistency
    /// healing, not just the migration path: a torn or stale blob self-heals to a
    /// reseed, never a failed load. On a clean restore the exact debounce +
    /// tombstone state is back, so a pending dissolve resumes its streak and a
    /// tombstoned ground still re-emerges under its old id.
    pub(crate) fn section_identity_restore(&mut self) -> bool {
        self.identity_unrestored = false;
        self.section_identity_restore_key(SECTION_IDENTITY_KEY)
    }

    pub(super) fn section_identity_restore_key(&mut self, key: &str) -> bool {
        #[cfg(test)]
        REGISTRY_READS.with(|n| n.set(n.get() + 1));
        let bytes: Option<Vec<u8>> = self
            .db
            .query_row(
                "SELECT blob FROM identity_state WHERE key = ?",
                rusqlite::params![key],
                |row| row.get(0),
            )
            .ok();
        let Some(bytes) = bytes else {
            return false;
        };
        let Some(body) = codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &bytes) else {
            log::warn!("veloqrs: [section_identity_restore] blob version mismatch, reseeding");
            return false;
        };
        match codec::deserialize_gps_composite::<SectionIdentity>(body) {
            Ok(state) => {
                self.identity = state;
                self.share_loaded_sections();
                // Stored ids seed `taken` before minting, so a stale blob cannot
                // mint a duplicate content id for a section saved after the blob.
                true
            }
            Err(e) => {
                log::error!("identity_state {key}: blob decode failed, reseeding: {e}");
                false
            }
        }
    }

    /// Write the registry blob on its own, outside the catalogue save.
    ///
    /// The registry also moves on events that write no catalogue: a relinquish,
    /// an activity purge, a reseed. Each of those follows a DB change that is
    /// already committed, so the blob has to follow it at once. Otherwise a kill
    /// before the next detect restores a registry describing rows the DB no
    /// longer holds, and the outcome of the next detect depends on when the
    /// process died. Best-effort: a failed write leaves the older blob, which the
    /// next apply's ground remap heals.
    pub(crate) fn section_identity_persist(&self) {
        // Nothing has changed a registry that was never restored, and writing
        // the empty one would replace the stored registry.
        if self.identity_unrestored {
            return;
        }
        #[cfg(test)]
        REGISTRY_WRITES.with(|n| n.set(n.get() + 1));
        let Some(blob) = self.section_identity_blob() else {
            log::warn!("veloqrs: [section_identity_persist] serialisation failed");
            return;
        };
        if let Err(e) = self.db.execute(
            "INSERT INTO identity_state (key, blob, updated_at)
             VALUES (?, ?, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
            rusqlite::params![SECTION_IDENTITY_KEY, blob],
        ) {
            log::warn!("veloqrs: [section_identity_persist] {e}");
        }
    }

    /// Whether the registry holds `id`, visible or retired.
    pub(crate) fn section_identity_holds(&mut self, id: &str) -> bool {
        self.identity_restore_if_owed();
        self.identity.real_ids().any(|held| held == id)
    }

    /// Every id the registry holds, visible or retired.
    pub(crate) fn section_identity_real_ids(&mut self) -> Vec<String> {
        self.identity_restore_if_owed();
        self.identity.real_ids().map(str::to_string).collect()
    }

    /// Carry the section under `from` on as `to` in the registry, and in the
    /// one kept for the drain's final re-cut, and write both. The caller
    /// moves the rows in the same transaction.
    pub(crate) fn section_identity_rekey(&mut self, from: &str, to: &str) -> Result<(), String> {
        self.identity_restore_if_owed();
        self.identity.rekey(from, to);
        let blob = self
            .section_identity_blob()
            .ok_or("the section registry did not serialise")?;
        self.db
            .execute(
                "INSERT INTO identity_state (key, blob, updated_at)
                 VALUES (?, ?, datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET blob = excluded.blob,
                     updated_at = excluded.updated_at",
                rusqlite::params![SECTION_IDENTITY_KEY, blob],
            )
            .map_err(|e| e.to_string())?;
        let kept: Option<Vec<u8>> = self
            .db
            .query_row(
                "SELECT blob FROM identity_state WHERE key = ?",
                rusqlite::params![SECTION_IDENTITY_CUTOVER_KEY],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(kept) = kept else {
            return Ok(());
        };
        let Some(mut state) = codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &kept)
            .and_then(|body| codec::deserialize_gps_composite::<SectionIdentity>(body).ok())
        else {
            return Ok(());
        };
        state.rekey(from, to);
        let blob =
            identity_blob_for(&state).ok_or("the kept section registry did not serialise")?;
        self.db
            .execute(
                "UPDATE identity_state SET blob = ?2, updated_at = datetime('now') WHERE key = ?1",
                rusqlite::params![SECTION_IDENTITY_CUTOVER_KEY, blob],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Keep the registry as it stands for the drain's final re-cut.
    pub(crate) fn section_identity_keep_for_final_cut(&self) {
        if let Err(e) = self.db.execute(
            "INSERT OR REPLACE INTO identity_state (key, blob, updated_at)
             SELECT ?1, blob, datetime('now') FROM identity_state WHERE key = ?2",
            rusqlite::params![SECTION_IDENTITY_CUTOVER_KEY, SECTION_IDENTITY_KEY],
        ) {
            log::warn!("veloqrs: [section_identity_keep_for_final_cut] {e}");
        }
    }

    /// Forget the kept registry once the final catalogue is settled.
    pub(crate) fn section_identity_release_final_cut(&self) {
        if let Err(e) = self.db.execute(
            "DELETE FROM identity_state WHERE key = ?",
            rusqlite::params![SECTION_IDENTITY_CUTOVER_KEY],
        ) {
            log::warn!("veloqrs: [section_identity_release_final_cut] {e}");
        }
    }

    /// Put the kept registry back in force, so the final re-cut carries ids
    /// from the cutover's catalogue and not from whatever ordinary detects
    /// minted since. False when none is kept, and the live registry stands.
    ///
    /// What the live registry held beyond the kept one is not discarded: it
    /// becomes graves, so ground that re-emerges in the cut returns under the
    /// id it already had.
    pub(crate) fn section_identity_restore_for_final_cut(&mut self) -> bool {
        self.identity_restore_if_owed();
        let live = self.identity.clone();
        if !self.section_identity_restore_key(SECTION_IDENTITY_CUTOVER_KEY) {
            self.identity = live;
            return false;
        }
        let kept = self
            .identity
            .hysteresis
            .retain_unheld_from(&live.hysteresis);
        for pid in kept {
            let grave = live
                .rows
                .get(&pid)
                .cloned()
                .map(GraveRow::from)
                .or_else(|| live.graves.get(&pid).cloned());
            if let Some(grave) = grave {
                self.identity.graves.insert(pid, grave);
            }
        }
        self.identity.mint_seq = self.identity.mint_seq.max(live.mint_seq);
        self.section_identity_persist();
        true
    }

    /// The registry a backup carried, read from the part
    /// [`shown_sections_for_backup`] wrote, under ids minted here, ready for
    /// [`section_identity_install_seeded`](Self::section_identity_install_seeded).
    ///
    /// Each carried section takes a content id from its line, clear of every
    /// id this library holds or held and of every id in `recorded`, which the
    /// record names and keeps for the sections it carries, those that left the
    /// list among them, and each grave one
    /// from its retained ground. `None` when the part cannot be read: the
    /// restore then leaves the library's own registry, and its next detect cuts
    /// as before.
    pub(crate) fn section_registry_from_backup(
        &mut self,
        carried: &str,
        recorded: &BTreeSet<String>,
    ) -> Option<SeededRegistry> {
        self.identity_restore_if_owed();
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(carried)
            .ok()?;
        let body = codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &bytes)?;
        let mut identity = codec::deserialize_gps_composite::<SectionIdentity>(body).ok()?;
        let mut taken = self.stored_section_ids().ok()?;
        taken.extend(recorded.iter().cloned());
        taken.extend(self.sections.iter().map(|s| s.id.clone()));
        taken.extend(self.identity.real_ids().map(str::to_string));
        let mut seq = 0;
        for row in identity.rows.values_mut() {
            let real_id = mint_content_id(&row.section.polyline, |id| taken.contains(id), &mut seq);
            taken.insert(real_id.clone());
            Arc::make_mut(&mut row.section).id.clone_from(&real_id);
            row.real_id = real_id;
        }
        for (pid, grave) in &mut identity.graves {
            let ground = identity.hysteresis.tombstone_ground_of(pid).unwrap_or(&[]);
            let real_id = mint_content_id(ground, |id| taken.contains(id), &mut seq);
            taken.insert(real_id.clone());
            grave.real_id = real_id;
        }
        identity.mint_seq = seq;
        identity.ingest = None;
        identity.resumed = true;
        identity.owes_apply = true;
        Some(SeededRegistry(identity))
    }

    /// Put a registry read from a backup in place of this library's, and hold
    /// it until a ride it has not seen arrives outside a download.
    ///
    /// A registry this library already holds is replaced: it is derived from
    /// the rides the re-sync has stored so far, and the restore is the athlete
    /// asking for the library they backed up. The next detect is owed, so it
    /// applies the seeded registry even with every ride already detected. A
    /// download already open carries on, begun afresh on the seeded registry.
    pub(crate) fn section_identity_install_seeded(&mut self, seeded: SeededRegistry) {
        self.identity_restore_if_owed();
        let SeededRegistry(mut identity) = seeded;
        identity.ingest = self
            .identity
            .ingest
            .as_ref()
            .filter(|i| i.downloading)
            .map(|_| {
                Box::new(OpenIngest {
                    downloading: true,
                    ..OpenIngest::default()
                })
            });
        self.identity = identity;
        self.section_identity_persist();
    }

    /// Relinquish a registry row whose ground has just passed to a durable intent
    /// row, so the next detect does not carry (or debounce-dissolve) a ground the
    /// DB row now owns. Called by the mutations (accept/trim/rename/set-ref/merge)
    /// after they promote a section to user-defined. Idempotent: a real id the
    /// registry does not manage is a no-op.
    pub(crate) fn section_identity_relinquish(&mut self, real_id: &str) {
        self.section_identity_relinquish_many(&[real_id.to_owned()]);
    }

    /// Relinquish each of the real ids in one pass, and write the registry once.
    pub(crate) fn section_identity_relinquish_many(&mut self, real_ids: &[String]) {
        self.identity_restore_if_owed();
        let mut changed = false;
        for real_id in real_ids {
            if let Some(base) = self.identity.ingest_base_mut() {
                relinquish_in(base, real_id);
            }
            changed |= relinquish_in(&mut self.identity, real_id);
        }
        if changed {
            self.section_identity_persist();
        }
    }

    /// Re-admit an auto section to the registry under its real id, the one-row
    /// form of [`section_identity_reseed`](Self::section_identity_reseed).
    ///
    /// A reset or an enable hands a row back to the detection wipe after the
    /// registry let it go, so with no prior for its ground the next detect
    /// would mint it a new id and strand its exclusions on the old one. The
    /// section is seeded as one prior under a fresh pure id that the real id is
    /// joined to, without planning it against the rows already held: those
    /// keep their state exactly, and the cost is the one section rather than
    /// the registry, on a tap that blocks the JS thread. The next detect plans
    /// it with the rest. Only if the hysteresis refuses the seed, or the
    /// registry already holds the id it minted, does the whole registry
    /// reseed. Idempotent: a section already held, user-defined, disabled or
    /// absent from the catalogue is left alone.
    pub(crate) fn section_identity_admit(&mut self, real_id: &str) {
        self.section_identity_admit_many(&[real_id.to_owned()]);
    }

    /// Admit each of the real ids as [`section_identity_admit`](Self::section_identity_admit)
    /// does, and write the registry once for the set.
    pub(crate) fn section_identity_admit_many(&mut self, real_ids: &[String]) {
        let mut changed = false;
        for real_id in real_ids {
            changed |= self.admit_without_write(real_id);
        }
        if changed {
            self.section_identity_persist();
        }
    }

    /// Whether the registry took the section in or was rebuilt for it, so the
    /// caller owes a write.
    pub(super) fn admit_without_write(&mut self, real_id: &str) -> bool {
        self.identity_restore_if_owed();
        if self.identity.rows.values().any(|r| r.real_id == real_id) {
            return false;
        }
        let Some(section) = self
            .sections
            .iter()
            .find(|s| s.id == real_id && !s.is_user_defined)
            .map(|s| self.with_excluded_members(s))
        else {
            return false;
        };

        // The registry an open ingest began on is handed the row too, or the
        // ingest's next run would mint the ground a new id. A refused seed
        // there leaves it to that run.
        if let Some(base) = self.identity.ingest_base_mut()
            && !base.rows.values().any(|r| r.real_id == real_id)
        {
            admit_in(base, real_id, Arc::clone(&section));
        }
        // A reseed rebuilds the hysteresis too, so a seed the registry cannot
        // join needs no undoing.
        if !admit_in(&mut self.identity, real_id, section) {
            self.section_identity_reseed();
        }
        true
    }
}
