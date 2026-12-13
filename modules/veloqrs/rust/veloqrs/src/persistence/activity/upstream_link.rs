//! Activity ids: minting local ids, and the link between a stored ride and its intervals.icu id, including uploads and server copies.

use super::*;

/// The intervals.icu id a web link may name for a stored activity, or None
/// when intervals.icu holds no page for it.
///
/// `stored` is the `intervals_id` column. A demo row is seeded here and the
/// ingest writes its own key into that column, so the column alone would name
/// a page that does not exist. A row the device minted has no page until an
/// upload answers with the server's id. Every other row came from
/// intervals.icu, so its key is that id when the column is empty.
pub fn intervals_web_id(key: &str, stored: Option<&str>) -> Option<String> {
    let origin = origin_of(key);
    if origin == ActivityOrigin::Demo {
        return None;
    }
    match stored {
        Some(id) => Some(id.to_owned()),
        None if origin.minted_here() => None,
        None => Some(key.to_owned()),
    }
}

/// A key for a ride the device recorded and no server has named.
///
/// `activities.id` holds both these and intervals.icu's own ids, so the two
/// spaces must never meet. An intervals.icu id is `i` and digits; this is
/// `local-` and hex, so no server id can be minted here and no key can be
/// mistaken for one upstream. The `demo-` prefixes the seeded corpora use are
/// likewise out of reach.
///
/// Uniqueness is the clock at nanosecond resolution, a process-lifetime
/// counter so two saves inside one tick differ, and a per-process random seed
/// so two devices restoring into one library cannot collide. They are mixed
/// rather than concatenated, so the key carries no timestamp a reader could
/// come to depend on. The mixer is `splitmix64`: this wants distinctness, not
/// secrecy, and a hash dependency for a row key is not worth carrying.
pub fn mint_local_activity_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn mix(mut z: u64) -> u64 {
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    static COUNTER: AtomicU64 = AtomicU64::new(0);
    static SEED: std::sync::OnceLock<u64> = std::sync::OnceLock::new();

    let seed = *SEED.get_or_init(|| {
        use std::hash::{BuildHasher, Hasher};
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(u64::from(std::process::id()));
        h.finish()
    });
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let tick = COUNTER.fetch_add(1, Ordering::Relaxed);

    let hi = mix(seed ^ nanos.rotate_left(17) ^ tick);
    let lo = mix(hi ^ seed.rotate_left(41) ^ nanos);
    format!("local-{hi:016x}{lo:016x}")
}

impl PersistentEngine {
    /// Record an upload answer, removing a provisional duplicate if sync already stored it.
    ///
    /// A row with a track keeps the id on `activities`. A row without one has
    /// no `activities` row at all, only a body and metrics, so the id goes on
    /// its body. False means no row was waiting for an id: the row already
    /// carries one, or no row has this key. False also when the duplicate is
    /// kept because a section's line is cut from it and neither another
    /// member nor the server's copy can carry that line.
    pub fn record_upload(&mut self, activity_id: &str, intervals_id: &str) -> SqlResult<bool> {
        crate::persistence::begin_write_txn(&self.db)?;
        let result = (|| {
            let tracked: bool = self.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?)",
                [activity_id],
                |row| row.get(0),
            )?;
            let provisional: bool = self.db.query_row(
                if tracked {
                    "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ? AND intervals_id IS NULL)"
                } else {
                    "SELECT EXISTS(SELECT 1 FROM activity_bodies
                     WHERE activity_id = ? AND intervals_id IS NULL)"
                },
                [activity_id],
                |row| row.get(0),
            )?;
            // The server's copy, however the sync stored it: claimed by a
            // tracked row, claimed by a trackless one, or a trackless one
            // keyed by the server's id because nothing claimed it then.
            let synced: Option<String> = self
                .db
                .query_row(
                    "SELECT id FROM activities WHERE intervals_id = ?1 AND id != ?2
                     UNION ALL
                     SELECT activity_id FROM activity_bodies
                     WHERE (intervals_id = ?1 OR activity_id = ?1) AND activity_id != ?2
                     LIMIT 1",
                    params![intervals_id, activity_id],
                    |row| row.get(0),
                )
                .optional()?;
            if provisional && let Some(synced) = synced {
                if !self.release_section_references(activity_id, Some(&synced)) {
                    log::info!(
                        "veloqrs: [upload] {} duplicates {} but a section has nothing else to cut from, kept",
                        activity_id,
                        synced
                    );
                    crate::persistence::commit_write_txn(&self.db)?;
                    return Ok(false);
                }
                self.remove_uploaded_duplicate(activity_id, &synced, intervals_id)?;
                return Ok(true);
            }
            let changed = if tracked {
                let changed = self.db.execute(
                    "UPDATE activities SET intervals_id = ? WHERE id = ? AND intervals_id IS NULL",
                    params![intervals_id, activity_id],
                )?;
                if changed > 0 {
                    // Retired while no id named the ride, so the silence was
                    // ours. Now upstream can be asked, and the count starts over.
                    self.db.execute(
                        "UPDATE gps_tracks SET elevation_state = ?, elevation_attempts = 0
                         WHERE activity_id = ? AND elevation_state = ?",
                        params![
                            ELEVATION_STATE_UNKNOWN,
                            activity_id,
                            ELEVATION_STATE_UNREACHABLE
                        ],
                    )?;
                }
                changed
            } else {
                self.db.execute(
                    "UPDATE activity_bodies SET intervals_id = ?
                     WHERE activity_id = ? AND intervals_id IS NULL",
                    params![intervals_id, activity_id],
                )?
            };
            crate::persistence::commit_write_txn(&self.db)?;
            Ok(changed > 0)
        })();
        if result.is_err() {
            crate::persistence::rollback_write_txn(&self.db);
            // A re-anchor refreshed its section from rows the rollback undid.
            for section_id in self.sections_anchored_to(activity_id) {
                self.invalidate_section_cache(&section_id);
                self.refresh_section_in_memory(&section_id);
            }
        }
        result
    }

    /// Remove a duplicate inside the caller's transaction, then publish its memory tiers.
    fn remove_uploaded_duplicate(
        &mut self,
        activity_id: &str,
        synced_id: &str,
        intervals_id: &str,
    ) -> SqlResult<()> {
        let result: SqlResult<()> = (|| {
            self.db.execute(
                "UPDATE recordings SET engine_activity_id = ? WHERE engine_activity_id = ?",
                params![synced_id, activity_id],
            )?;
            self.rehome_sessions_held_by(activity_id, synced_id, intervals_id)?;
            super::super::activity_edits::rehome(&self.db, activity_id, synced_id)?;
            super::super::activity_labels::rehome(&self.db, activity_id, synced_id)?;
            let memory = self.remove_activity_rows(activity_id)?;
            self.commit_activity_removal(memory)
        })();
        result?;
        let bounds = self.activity_metadata.get(activity_id).map(|m| m.bounds);
        self.forget_activity_in_memory(activity_id);
        self.rebuild_spatial_index();
        if let Some(bounds) = bounds {
            self.sweep_tiles_for(vec![bounds], "uploaded duplicate");
        }
        Ok(())
    }

    /// Settle a row minted here against the server's copy of it that the sync
    /// stored first, keeping this row: it gains the server's id, the copy goes,
    /// and `served` is the server's body when it serves one, which replaces this
    /// row's body and metrics. `None` leaves the row's own figures as they are.
    ///
    /// [`Self::record_upload`] settles the same pair the other way round, and
    /// keeps the copy. A row with a track of its own is the one to keep when the
    /// copy has none to give. False means the row stays unlinked: a section is
    /// cut from the copy and neither this row nor another member can carry it.
    pub(in crate::persistence) fn absorb_server_copy(
        &mut self,
        kept: &str,
        copy: &str,
        intervals_id: &str,
        served: Option<(i64, &str)>,
    ) -> SqlResult<bool> {
        crate::persistence::begin_write_txn(&self.db)?;
        let result = (|| {
            if !self.release_section_references(copy, Some(kept)) {
                log::info!(
                    "veloqrs: [link] {} duplicates {} but a section has nothing else to cut from, kept",
                    kept,
                    copy
                );
                crate::persistence::commit_write_txn(&self.db)?;
                return Ok(None);
            }
            self.db.execute(
                "UPDATE recordings SET engine_activity_id = ? WHERE engine_activity_id = ?",
                params![kept, copy],
            )?;
            self.rehome_sessions_held_by(copy, kept, intervals_id)?;
            super::super::activity_edits::rehome(&self.db, copy, kept)?;
            super::super::activity_labels::rehome(&self.db, copy, kept)?;
            let memory = self.remove_activity_rows(copy)?;
            let tracked: bool = self.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?)",
                [kept],
                |row| row.get(0),
            )?;
            if tracked {
                self.db.execute(
                    "UPDATE activities SET intervals_id = ? WHERE id = ? AND intervals_id IS NULL",
                    params![intervals_id, kept],
                )?;
            } else {
                self.db.execute(
                    "UPDATE activity_bodies SET intervals_id = ?
                     WHERE activity_id = ? AND intervals_id IS NULL",
                    params![intervals_id, kept],
                )?;
            }
            let metrics = match served {
                Some((date, raw)) => {
                    self.db.execute(
                        "UPDATE activity_bodies SET date = ?, raw = ? WHERE activity_id = ?",
                        params![date, raw, kept],
                    )?;
                    super::super::body_check::stamp(&self.db, kept)?;
                    let metrics = metrics_from_body(raw, date, kept)?;
                    self.write_activity_metrics(&[&metrics], true)?;
                    Some(metrics)
                }
                None => None,
            };
            self.commit_activity_removal(memory)?;
            Ok::<_, rusqlite::Error>(Some(metrics))
        })();
        let metrics = match result {
            Ok(Some(metrics)) => metrics,
            Ok(None) => return Ok(false),
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                for section_id in self.sections_anchored_to(kept) {
                    self.invalidate_section_cache(&section_id);
                    self.refresh_section_in_memory(&section_id);
                }
                return Err(error);
            }
        };
        let bounds = self.activity_metadata.get(copy).map(|m| m.bounds);
        self.forget_activity_in_memory(copy);
        if let Some(metrics) = metrics {
            self.cache_metrics(metrics);
        }
        self.rebuild_spatial_index();
        if let Some(bounds) = bounds {
            self.sweep_tiles_for(vec![bounds], "linked duplicate");
        }
        Ok(true)
    }

    /// The intervals.icu id for a stored activity, or None for one the server
    /// has never seen.
    ///
    /// Every URL that names an activity upstream is built from this, never
    /// from the key: the two are equal for every row today and the whole
    /// point of the column is that they stop being.
    pub fn intervals_id(&self, activity_id: &str) -> Option<String> {
        pooled::stored_intervals_id(&self.db, activity_id)
    }

    /// The intervals.icu id for each of `activity_ids` that has one, keyed by
    /// the local id. One query, so a batch of URLs never takes the engine lock
    /// per activity.
    pub fn intervals_ids(
        &self,
        activity_ids: &[String],
    ) -> std::collections::HashMap<String, String> {
        let mut out = std::collections::HashMap::with_capacity(activity_ids.len());
        if activity_ids.is_empty() {
            return out;
        }
        let placeholders = question_marks(activity_ids.len());
        let sql = format!(
            "SELECT activity_id, intervals_id FROM activity_bodies
             WHERE intervals_id IS NOT NULL AND activity_id IN ({placeholders})
             UNION ALL
             SELECT id, intervals_id FROM activities
             WHERE intervals_id IS NOT NULL AND id IN ({placeholders})"
        );
        let Ok(mut stmt) = self.db.prepare(&sql) else {
            return out;
        };
        let params = rusqlite::params_from_iter(activity_ids.iter().chain(activity_ids.iter()));
        if let Ok(rows) = stmt.query_map(params, |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        }) {
            for row in rows.flatten() {
                out.insert(row.0, row.1);
            }
        }
        out
    }

    /// The local key for one activity the server named, or None when no
    /// stored row claims it.
    pub fn activity_id_for_intervals_id(&self, intervals_id: &str) -> Option<String> {
        pooled::claiming_key(&self.db, intervals_id)
    }

    /// The local key for each activity the server named, keyed by the server's
    /// own id, for those a stored row claims.
    ///
    /// The sync matches on this, so a row the device minted and later uploaded
    /// is found rather than stored a second time. A server id nothing claims
    /// is absent, and the caller then uses it as the key, which is what every
    /// row an older build stored already did.
    ///
    /// A failed read is an error and not an empty map. The two read the same
    /// to the caller, and taking a failure for "nothing claims this id" is
    /// what stores an uploaded ride a second time.
    /// The stored key that claims each of `intervals_ids`, a tracked row ahead
    /// of a trackless one. An id nothing claims is absent.
    pub(super) fn claimed_keys_of(
        &self,
        intervals_ids: &[String],
    ) -> SqlResult<std::collections::HashMap<String, String>> {
        let mut out = std::collections::HashMap::new();
        let mut trackless = self
            .db
            .prepare_cached("SELECT activity_id FROM activity_bodies WHERE intervals_id = ?1")?;
        let mut tracked = self
            .db
            .prepare_cached("SELECT id FROM activities WHERE intervals_id = ?1")?;
        for id in intervals_ids {
            let key = tracked
                .query_row([id], |row| row.get::<_, String>(0))
                .optional()?
                .or(trackless
                    .query_row([id], |row| row.get::<_, String>(0))
                    .optional()?);
            if let Some(key) = key {
                out.insert(id.clone(), key);
            }
        }
        Ok(out)
    }

    /// Which of the server's `ids` the library already holds: one a stored row
    /// claims, or one stored under the server's id as its own key, which is
    /// how a row an earlier build stored is keyed.
    pub fn held_upstream_ids(
        &self,
        ids: &[String],
    ) -> SqlResult<std::collections::HashSet<String>> {
        let claims = self.claimed_keys_of(ids)?;
        let mut by_key = self.db.prepare_cached(
            "SELECT 1 FROM activities WHERE id = ?1
             UNION ALL
             SELECT 1 FROM activity_bodies WHERE activity_id = ?1
             LIMIT 1",
        )?;
        let mut held = std::collections::HashSet::new();
        for id in ids {
            if claims.contains_key(id) || by_key.exists([id])? {
                held.insert(id.clone());
            }
        }
        Ok(held)
    }

    /// Remove the trackless copy keyed by the server's id `copy_id` when a
    /// different row claims that id, and answer whether it went.
    ///
    /// A library synced before a page was stored on the claiming row holds the
    /// pair, and a track stored under the copy's key would take the id the
    /// claiming row holds. Nothing is removed when the copy has a track of its
    /// own or when no other row claims the id.
    pub fn settle_server_keyed_copy(&mut self, copy_id: &str) -> SqlResult<bool> {
        let claims = self.claimed_keys_of(&[copy_id.to_string()])?;
        let Some(claimed) = claims.get(copy_id).filter(|claimed| *claimed != copy_id) else {
            return Ok(false);
        };
        crate::persistence::begin_write_txn(&self.db)?;
        let dropped = drop_trackless_copy(&self.db, copy_id, claimed)
            .and_then(|dropped| self.db.execute_batch("COMMIT").map(|()| dropped));
        match dropped {
            Ok(true) => {
                self.activity_metrics.remove(copy_id);
            }
            Ok(false) => {}
            Err(_) => {
                crate::persistence::rollback_write_txn(&self.db);
            }
        }
        dropped
    }

    pub fn local_ids_for_intervals_ids(
        &self,
        intervals_ids: &[String],
    ) -> SqlResult<std::collections::HashMap<String, String>> {
        let mut out = std::collections::HashMap::with_capacity(intervals_ids.len());
        if intervals_ids.is_empty() {
            return Ok(out);
        }
        let placeholders = question_marks(intervals_ids.len());
        // A trackless row keeps its id on its body. The tracked rows come
        // second, so a server id both claim resolves to the row with the track.
        let sql = format!(
            "SELECT intervals_id, activity_id FROM activity_bodies
             WHERE intervals_id IN ({placeholders})
             UNION ALL
             SELECT intervals_id, id FROM activities
             WHERE intervals_id IN ({placeholders})"
        );
        let mut stmt = self.db.prepare(&sql)?;
        let params = rusqlite::params_from_iter(intervals_ids.iter().chain(intervals_ids.iter()));
        let rows = stmt.query_map(params, |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (intervals_id, local_id) = row?;
            out.insert(intervals_id, local_id);
        }
        Ok(out)
    }
}
