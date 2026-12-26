//! Activity ids: minting local ids, and the link between a stored ride and its intervals.icu id, including uploads and server copies.

use super::*;

/// The intervals.icu id a web link may name for a stored activity, or None
/// when intervals.icu holds no page for it.
///
/// `stored` is the id of the ride's connected intervals.icu holder, and a ride
/// with none has no page, whatever its key. A demo row is sample data and has
/// no page whatever it holds.
pub fn intervals_web_id(key: &str, stored: Option<&str>) -> Option<String> {
    if origin_of(key) == ActivityOrigin::Demo {
        return None;
    }
    stored.map(str::to_owned)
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

/// The stored row other than `activity_id` that holds the intervals.icu id
/// `intervals_id`, however the sync stored it: claimed by a tracked row,
/// claimed by a trackless one, or a trackless one keyed by the server's id
/// because nothing claimed it then.
pub(crate) fn synced_copy_of(
    conn: &rusqlite::Connection,
    activity_id: &str,
    intervals_id: &str,
) -> SqlResult<Option<String>> {
    conn.query_row(
        "SELECT activity_id FROM ride_sources
         WHERE kind = 'intervals' AND upstream_ref = ?1 AND activity_id != ?2
         UNION ALL
         SELECT activity_id FROM activity_bodies
         WHERE activity_id = ?1 AND activity_id != ?2
         LIMIT 1",
        params![intervals_id, activity_id],
        |row| row.get(0),
    )
    .optional()
}

/// Link a ride's stored row to the intervals.icu id, under the account the
/// library's intervals.icu source names. True when the link is new, and a
/// `tracked` row then has its retired elevation asked for again.
pub(crate) fn write_intervals_link(
    conn: &rusqlite::Connection,
    activity_id: &str,
    intervals_id: &str,
    tracked: bool,
) -> SqlResult<bool> {
    let changed = super::super::ride_sources::link_intervals(
        conn,
        activity_id,
        intervals_id,
        crate::clock::Clock::now().now_seconds,
    )?;
    if changed && tracked {
        reopen_retired_elevation(conn, activity_id)?;
    }
    Ok(changed)
}

/// Ask upstream again for the elevation of a ride that was just linked. It
/// was retired while no id named the ride, so the silence was ours, and the
/// count starts over.
pub(crate) fn reopen_retired_elevation(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> SqlResult<usize> {
    conn.execute(
        "UPDATE gps_tracks SET elevation_state = ?, elevation_attempts = 0
         WHERE activity_id = ? AND elevation_state = ?",
        params![
            ELEVATION_STATE_UNKNOWN,
            activity_id,
            ELEVATION_STATE_UNREACHABLE
        ],
    )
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
            let stored: bool = self.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
                [activity_id],
                |row| row.get(0),
            )?;
            let provisional = (tracked || stored)
                && super::super::ride_sources::live_intervals_ref(&self.db, activity_id).is_none();
            // The server's copy, however the sync stored it: claimed by a
            // tracked row, claimed by a trackless one, or a trackless one
            // keyed by the server's id because nothing claimed it then.
            let synced = synced_copy_of(&self.db, activity_id, intervals_id)?;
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
            if !provisional {
                crate::persistence::commit_write_txn(&self.db)?;
                return Ok(false);
            }
            let changed = write_intervals_link(&self.db, activity_id, intervals_id, tracked)?;
            if changed {
                crate::persistence::ride_uploads::mark_linked(
                    &self.db,
                    activity_id,
                    crate::persistence::ride_uploads::INTERVALS,
                    intervals_id,
                )?;
            }
            crate::persistence::commit_write_txn(&self.db)?;
            Ok(changed)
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
            // The upload follows the ride to the key that survives it, and is
            // linked there, since that row already carries the id.
            crate::persistence::ride_uploads::rekey(&self.db, activity_id, synced_id)?;
            crate::persistence::ride_uploads::mark_linked(
                &self.db,
                synced_id,
                crate::persistence::ride_uploads::INTERVALS,
                intervals_id,
            )?;
            // The ride's own upload landed as this id, so its session takes it.
            self.rehome_sessions_held_by(activity_id, synced_id, Some(intervals_id))?;
            let source = super::history::holder_token(&self.db, activity_id);
            super::super::ride_rows::move_athlete_rows(self, activity_id, synced_id)?;
            super::super::ride_rows::move_sources(&self.db, activity_id, synced_id)?;
            let memory = self.remove_activity_rows(
                activity_id,
                super::removal::RemovalCause::JoinedAnother,
                None,
            )?;
            super::history::note_joined(&self.db, synced_id, activity_id, source.as_deref())?;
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
            // The upload follows the ride to the key that survives it, and is
            // linked there, since that row already carries the id.
            crate::persistence::ride_uploads::rekey(&self.db, copy, kept)?;
            crate::persistence::ride_uploads::mark_linked(
                &self.db,
                kept,
                crate::persistence::ride_uploads::INTERVALS,
                intervals_id,
            )?;
            let source = super::history::holder_token(&self.db, copy);
            super::super::ride_rows::move_athlete_rows(self, copy, kept)?;
            super::super::ride_rows::move_sources(&self.db, copy, kept)?;
            super::super::activity_held_back::carry(&self.db, copy, kept)?;
            let memory =
                self.remove_activity_rows(copy, super::removal::RemovalCause::JoinedAnother, None)?;
            super::history::note_joined(&self.db, kept, copy, source.as_deref())?;
            if super::super::ride_sources::live_intervals_ref(&self.db, kept).is_none() {
                super::super::ride_sources::link_intervals(
                    &self.db,
                    kept,
                    intervals_id,
                    crate::clock::Clock::now().now_seconds,
                )?;
            }
            let metrics = match served {
                Some((date, raw)) => {
                    // The figures a file gave the row's own body that the
                    // served one lacks stay, as every other served write keeps them.
                    let raw = super::bodies_sync::with_file_figures(&self.db, kept, raw)?;
                    let raw = raw.as_str();
                    self.db.execute(
                        "UPDATE activity_bodies SET date = ?, raw = ? WHERE activity_id = ?",
                        params![date, raw, kept],
                    )?;
                    super::super::body_check::stamp(&self.db, kept)?;
                    super::bodies_sync::stamp_served(&self.db, kept)?;
                    crate::persistence::fitness::ride_metrics::take_served_figures(&self.db, kept)?;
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
                // The rollback put every re-anchored section back on the copy.
                for section_id in self.sections_anchored_to(copy) {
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
        super::super::ride_sources::intervals_ref_of(&self.db, activity_id)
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
            "SELECT activity_id, upstream_ref FROM ride_holders
             WHERE kind = ?1 AND connected = 1 AND activity_id IN ({placeholders})
             ORDER BY first_seen DESC, upstream_ref DESC"
        );
        let Ok(mut stmt) = self.db.prepare(&sql) else {
            return out;
        };
        let params = rusqlite::params_from_iter(
            std::iter::once(crate::persistence::SourceKind::Intervals.as_str())
                .chain(activity_ids.iter().map(String::as_str)),
        );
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
        for id in intervals_ids {
            if let Some(key) = super::super::ride_sources::intervals_holder(&self.db, id)? {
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
        let dropped = match drop_trackless_copy(&self.db, copy_id, claimed) {
            Ok(dropped) => crate::persistence::commit_write_txn(&self.db).map(|()| dropped),
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                Err(error)
            }
        };
        if let Ok(true) = dropped {
            self.activity_metrics.remove(copy_id);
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
        let sql = format!(
            "SELECT upstream_ref, activity_id FROM ride_sources
             WHERE kind = ?1 AND upstream_ref IN ({placeholders})"
        );
        let mut stmt = self.db.prepare(&sql)?;
        let params = rusqlite::params_from_iter(
            std::iter::once(crate::persistence::SourceKind::Intervals.as_str())
                .chain(intervals_ids.iter().map(String::as_str)),
        );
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
