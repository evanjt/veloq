//! Activity management: CRUD, GPS tracks, signatures, spatial queries, time streams.

mod bodies_sync;
mod census;
mod coverage;
mod debug;
pub mod edits;
mod elevation;
mod feed;
pub mod held_back;
pub mod labels;
pub mod lines;
mod removal;
pub mod sync_failures;
mod upstream_link;

pub use census::*;
pub(crate) use coverage::*;
pub use elevation::*;
pub(crate) use feed::*;
pub use removal::*;
pub use upstream_link::*;

use crate::persistence::schema_info;
use crate::persistence::sql::{
    FailedChunk, IN_LIST_CHUNK, TrackChunkEvent, question_marks, read_track_chunks,
};
use std::collections::{BTreeMap, HashMap};
use std::convert::Infallible;
use std::sync::{Arc, LazyLock};

use rstar::{AABB, RTree};
use rusqlite::{OptionalExtension, Result as SqlResult, params, types::Type};

use super::codec;
use super::codec::{TrackRead, TrackWalk};
use super::streams::SeriesIndex;
use super::{ActivityBoundsEntry, ActivityMetadata, PersistentEngine};
use crate::net::intervals::metrics_from_body;
use crate::net::types::ActivityCensusEntry;
use crate::{
    ActivityMatchInfo, ActivityMetrics, Bounds, FrequentSection, GpsPoint, RouteSignature,
};
use crate::{LibraryCoverage, RangeCoverage};

use super::origin::{ActivityOrigin, origin_of};
use super::ride_parts::Part;
use super::source_kind::Origin;

/// Write one activity's signature row, the one writer of `signatures` rows.
pub(super) fn write_signature(
    conn: &rusqlite::Connection,
    id: &str,
    sig: &RouteSignature,
) -> SqlResult<()> {
    // One codec for stored GPS, ~3 B/point against postcard's 25. Every
    // earlier container still reads, so no bulk rewrite runs: a row moves
    // when its activity is next stored.
    let points_blob = codec::serialize_track_points(&sig.points);
    conn.execute(
        "INSERT OR REPLACE INTO signatures (activity_id, points, start_point_lat, start_point_lng, end_point_lat, end_point_lng, total_distance, point_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            id,
            points_blob,
            sig.start_point.latitude,
            sig.start_point.longitude,
            sig.end_point.latitude,
            sig.end_point.longitude,
            sig.total_distance,
            sig.points.len() as i64
        ],
    )?;
    Ok(())
}

/// Mark every id of a batch the SQL failure covers as `Corrupt`, leaving ids
/// the query already answered alone.
fn fail_chunk(decoded: &mut HashMap<String, TrackRead>, chunk: &[String], reason: &str) {
    log::error!("[tracks_batch] {}", reason);
    for id in chunk {
        decoded
            .entry(id.clone())
            .or_insert_with(|| TrackRead::Corrupt(reason.to_string()));
    }
}

/// The activities either side of one in the feed's order.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct ActivityNeighbours {
    /// The row above it in the feed, listed before it.
    pub newer: Option<String>,
    /// The row below it in the feed, listed after it.
    pub older: Option<String>,
}

/// An activity a section or dormant record names is not the engine's to remove.
const REFERENCE_ACTIVITY_EXCLUSION: &str = "id NOT IN (SELECT representative_activity_id \
    FROM sections WHERE representative_activity_id IS NOT NULL) \
    AND id NOT IN (SELECT rep_activity_id FROM section_geometry \
    WHERE rep_activity_id IS NOT NULL) \
    AND id NOT IN (SELECT json_extract(value, '$.ground.rep_activity_id') \
    FROM json_each(COALESCE((SELECT value FROM settings \
    WHERE key = '__record_restore_pending'), '[]')) \
    WHERE json_extract(value, '$.ground.rep_activity_id') IS NOT NULL)";

/// One signature from the columns its row carries. A corrupt points blob names
/// itself in the log before the read gives up, so route grouping never drops an
/// activity in silence.
fn signature_from_parts(
    id: &str,
    points_blob: &[u8],
    start_point: GpsPoint,
    end_point: GpsPoint,
    total_distance: f64,
) -> Option<RouteSignature> {
    let points = TrackRead::from_blob(points_blob).into_option("load_signature_from_db", id)?;
    let bounds = Bounds::from_points(&points).unwrap_or(Bounds {
        min_lat: 0.0,
        max_lat: 0.0,
        min_lng: 0.0,
        max_lng: 0.0,
    });
    let center = bounds.center();
    Some(RouteSignature {
        activity_id: id.to_string(),
        points,
        total_distance,
        start_point,
        end_point,
        bounds,
        center,
    })
}

/// Signature reads over a connection rather than the engine.
///
/// The query touches nothing the engine holds in memory, which is what lets a
/// feed card's preview line come from a pooled read-only connection while a
/// write is in flight. The method above is the same function on the write
/// connection.
pub(crate) mod pooled;

/// Write back the signatures a card read rebuilt from their tracks, so each
/// row costs one track decode in its lifetime.
///
/// Best effort: a busy write lock, or an engine other than the one the read
/// ran against, leaves the rows as they are and the next read rebuilds them
/// again.
pub(crate) fn persist_refilled_signatures(install: u64, signatures: &[RouteSignature]) {
    if signatures.is_empty() {
        return;
    }
    let written = super::try_with_persistent_engine_for(install, |engine| {
        engine.store_refilled_signatures(signatures)
    });
    if let Some(Err(error)) = written {
        log::warn!("[persist_refilled_signatures] {error}");
    }
}

impl PersistentEngine {
    // ========================================================================
    // Loading
    // ========================================================================

    /// Load activity metadata into memory (lightweight).
    pub(super) fn load_metadata(&mut self) -> SqlResult<()> {
        self.activity_metadata.clear();

        // The start point rides along on the same pass. It lives in `signatures`,
        // which is a left join rather than a second query: an activity with no
        // signature yet still has to load, with `None` for its start.
        let mut stmt = self.db.prepare(
            "SELECT a.id, a.sport_type, a.min_lat, a.max_lat, a.min_lng, a.max_lng,
                    s.start_point_lat, s.start_point_lng
             FROM activities a LEFT JOIN signatures s ON s.activity_id = a.id",
        )?;

        let rows: Vec<SqlResult<ActivityBoundsEntry>> = stmt
            .query_map([], |row| {
                let id: String = row.get(0)?;
                let sport_type: String = row.get(1)?;
                let bounds = Bounds {
                    min_lat: row.get(2)?,
                    max_lat: row.get(3)?,
                    min_lng: row.get(4)?,
                    max_lng: row.get(5)?,
                };
                let start_lat: Option<f64> = row.get(6)?;
                let start_lng: Option<f64> = row.get(7)?;

                self.activity_metadata.insert(
                    id.clone(),
                    ActivityMetadata {
                        id: id.clone(),
                        sport_type,
                        bounds,
                        start_point: start_lat.zip(start_lng),
                    },
                );

                Ok(ActivityBoundsEntry {
                    activity_id: id,
                    bounds,
                })
            })?
            .collect::<Vec<_>>();
        // A malformed row is skipped; a corrupt page is the caller's to
        // quarantine, and swallowing it here would hide the one signal the
        // failover keys on.
        let mut entries = Vec::with_capacity(rows.len());
        for r in rows {
            match r {
                Ok(v) => entries.push(v),
                Err(e) if super::is_corruption_error(&e) => return Err(e),
                Err(e) => {
                    log::warn!("Skipping malformed row during metadata loading: {:?}", e);
                }
            }
        }

        drop(stmt);
        self.set_spatial_index(RTree::bulk_load(entries));
        Ok(())
    }

    /// Load activity match info from the database.
    pub(super) fn load_activity_matches(&mut self) -> SqlResult<()> {
        self.activity_matches.clear();

        let mut stmt = self.db.prepare(
            "SELECT route_id, activity_id, match_percentage, direction FROM activity_matches",
        )?;

        let matches: Vec<(String, ActivityMatchInfo)> = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    ActivityMatchInfo {
                        activity_id: row.get(1)?,
                        match_percentage: row.get(2)?,
                        direction: {
                            let s: String = row.get(3)?;
                            s.parse().map_err(|_: ()| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    3,
                                    Type::Text,
                                    Box::new(std::io::Error::new(
                                        std::io::ErrorKind::InvalidData,
                                        "invalid direction",
                                    )),
                                )
                            })?
                        },
                    },
                ))
            })?
            .filter_map(|r| match r {
                Ok(v) => Some(v),
                Err(e) => {
                    log::warn!(
                        "Skipping malformed row during activity match loading: {:?}",
                        e
                    );
                    None
                }
            })
            .collect();

        // Group by route_id
        for (route_id, match_info) in matches {
            self.activity_matches
                .entry(route_id)
                .or_default()
                .push(match_info);
        }

        Ok(())
    }

    /// Load activity metrics from the database.
    pub(super) fn load_activity_metrics(&mut self) -> SqlResult<()> {
        self.activity_metrics.clear();

        let mut stmt = self.db.prepare(
            "SELECT activity_id, name, date, distance, moving_time, elapsed_time,
                    elevation_gain, avg_hr, avg_power, sport_type,
                    training_load, ftp
             FROM activity_metrics",
        )?;

        let metrics_iter = stmt.query_map([], |row| {
            Ok(ActivityMetrics {
                activity_id: row.get(0)?,
                name: row.get(1)?,
                date: row.get(2)?,
                distance: row.get(3)?,
                moving_time: row.get(4)?,
                elapsed_time: row.get(5)?,
                elevation_gain: row.get(6)?,
                avg_hr: row.get::<_, Option<i32>>(7)?.map(|v| v as u16),
                avg_power: row.get::<_, Option<i32>>(8)?.map(|v| v as u16),
                sport_type: row.get(9)?,
                training_load: row.get(10)?,
                ftp: row.get::<_, Option<i32>>(11)?.map(|v| v as u16),
                power_zone_times: None,
                hr_zone_times: None,
            })
        })?;

        for m in metrics_iter.flatten() {
            self.activity_metrics.insert(m.activity_id.clone(), m);
        }

        Ok(())
    }

    // ========================================================================
    // Activity Management
    // ========================================================================

    /// Add an activity with the GPS coordinates intervals.icu sent for it.
    pub fn add_activity(
        &mut self,
        id: String,
        coords: Vec<GpsPoint>,
        sport_type: String,
    ) -> SqlResult<Vec<String>> {
        self.add_activities_batch(vec![(id, coords, sport_type)])
    }

    /// Add multiple activities intervals.icu sent in a single transaction with
    /// one R-tree rebuild.
    ///
    /// Reports the ids whose stored track was replaced with a different one.
    /// Everything derived from a track is stale for exactly those, and the
    /// caller is what announces it: this runs under the engine lock, and a
    /// reader woken here would wake into a lock it cannot take.
    pub fn add_activities_batch(
        &mut self,
        mut activities: Vec<(String, Vec<GpsPoint>, String)>,
    ) -> SqlResult<Vec<String>> {
        if activities.is_empty() {
            return Ok(Vec::new());
        }

        // A server id another row already claims is that row's: `ride_sources`
        // holds one row per server id, so a ride the
        // sync linked to a saved recording is stored under the recording's key.
        let server_ids: Vec<String> = activities.iter().map(|(id, ..)| id.clone()).collect();
        let claimed = self.local_ids_for_intervals_ids(&server_ids)?;
        for (id, ..) in &mut activities {
            if let Some(claimant) = claimed.get(id.as_str()) {
                id.clone_from(claimant);
            }
        }

        // An add that REPLACES a previously-synced activity with a
        // DIFFERENT track is a GPS mutation the catalogue must re-derive. Detect
        // it here, before the store overwrites the old track, so the ids can be
        // evicted from the processed set after commit (below). A verbatim
        // re-ingest (identical points) is NOT a mutation and must stay
        // idempotent, so compare the stored track, not just the id.
        //
        // The old track is kept for each one, since the tiles it reached hold
        // heat the new track may no longer lay down, and after the overwrite
        // only its bounds are left.
        let mut covered_before: HashMap<String, SweepGround> = HashMap::new();
        for (id, coords, _) in &activities {
            let Some(known) = self.activity_metadata.get(id) else {
                continue;
            };
            let stored = self.load_gps_track_blob(id);
            if stored
                .as_deref()
                .is_some_and(|stored| codec::track_matches(stored, coords))
            {
                continue;
            }
            let before = match stored.as_deref().map(TrackRead::from_blob) {
                Some(TrackRead::Present(points)) => SweepGround::Track(points),
                // Unreadable or gone: the box is the widest the old heat can be.
                _ => SweepGround::Bounds(known.bounds),
            };
            covered_before.insert(id.clone(), before);
        }
        let mutated_ids: Vec<String> = activities
            .iter()
            .filter(|(id, _, _)| covered_before.contains_key(id))
            .map(|(id, _, _)| id.clone())
            .collect();

        // Read before the loop inserts into the map, or every activity reads
        // as already known and nothing would ever be swept.
        let known_before: std::collections::HashSet<String> = activities
            .iter()
            .filter(|(id, _, _)| self.activity_metadata.contains_key(id))
            .map(|(id, _, _)| id.clone())
            .collect();
        // The climb bests are measured from the track and the sport, so a new
        // track, a different one or a sport change each measures them again.
        let climb_moved: Vec<&str> = activities
            .iter()
            .filter(|(id, _, sport)| {
                !known_before.contains(id)
                    || covered_before.contains_key(id)
                    || self
                        .activity_metadata
                        .get(id)
                        .is_some_and(|known| known.sport_type != *sport)
            })
            .map(|(id, _, _)| id.as_str())
            .collect();

        // The rollback arm every sibling writer has. Without it a failed write
        // left the connection inside the transaction, so every later `BEGIN`
        // failed with "cannot start a transaction within a transaction" and the
        // first sibling that does roll back discarded everything since.
        crate::persistence::begin_write_txn(&self.db)?;
        let written = self
            .write_activities_batch(&activities, Origin::INTERVALS)
            .and_then(|written| {
                super::climb_bests::refresh_all(&self.db, climb_moved.iter().copied())?;
                Ok(written)
            });
        let written = match written {
            Ok(w) => {
                super::commit_write_txn(&self.db)?;
                w
            }
            Err(e) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(e);
            }
        };

        // In-memory only once the rows are on disk, or a rolled-back batch
        // leaves the catalogue claiming activities the database does not hold.
        for (id, metadata, signature) in written {
            if let Some(sig) = signature {
                self.signature_cache.put(id.clone(), sig);
            }
            self.activity_metadata.insert(id, metadata);
        }

        self.rebuild_spatial_index();

        // Evict the mutated activities so the next detect re-analyses them
        // (their new tracks now count as unprocessed). No-op when nothing
        // changed, so a routine re-sync of unchanged activities stays free.
        if !mutated_ids.is_empty() {
            for id in &mutated_ids {
                self.time_streams.pop(id);
            }
            self.evict_processed_activity_ids(&mutated_ids);
        }

        // A re-sync that hands back what is already stored changes nothing a
        // route or section was built from, so it owes no regrouping.
        if !climb_moved.is_empty() {
            self.set_groups_dirty(true);
            self.sections_dirty = true;
        }
        for id in &mutated_ids {
            self.moved_tracks
                .insert(id.clone(), self.groups_dirty_epoch);
        }

        if let Some(tiles_path) = self.heatmap_tiles_path.clone() {
            let ground = ground_needing_tile_sweep(&activities, &known_before, &covered_before);
            if !ground.is_empty() {
                // Tile invalidation deletes files on disk, slow filesystem
                // I/O. Run it on a detached thread so it does not happen while
                // the engine write lock is held, which would convoy every
                // foreground read. The sweep needs only the path and the
                // ground, never `self`.
                spawn_tile_sweep(tiles_path, ground, "new activities");
            }
        }

        Ok(mutated_ids)
    }

    /// Commit all provisional rows before publishing them to any engine reader.
    pub fn save_provisional_activity(
        &mut self,
        id: &str,
        coords: Vec<GpsPoint>,
        body: &crate::FfiActivityBody,
    ) -> SqlResult<()> {
        self.save_provisional_activity_inner(id, &coords, body, false, None)
    }

    pub(crate) fn try_save_provisional_activity(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
    ) -> SqlResult<()> {
        self.save_provisional_activity_inner(id, coords, body, true, None)
    }

    /// Store an activity read from a file: its row, its track and its series
    /// in one transaction, so a failure leaves nothing of it behind. Storing a
    /// key already stored changes nothing.
    pub(crate) fn save_file_activity(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
        series: &FileSeries<'_>,
    ) -> SqlResult<()> {
        self.save_provisional_activity_inner(id, coords, body, false, Some(series))
    }

    /// Put the figures a decoder measures from a ride's samples into the
    /// stored body of `id` and its metrics row, in one transaction. Each of
    /// `keys` takes its value in `measured`, a body the current decoder built,
    /// or leaves the body when `measured` has none. Every other key of the
    /// body stays as stored. False when the body already holds them, or the
    /// ride has no body or no metrics row.
    pub(crate) fn rewrite_measured_figures(
        &mut self,
        id: &str,
        measured: &serde_json::Map<String, serde_json::Value>,
        keys: &[&str],
    ) -> SqlResult<bool> {
        let Some(held) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let date: Option<i64> = self
            .db
            .query_row(
                "SELECT date FROM activity_metrics WHERE activity_id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        let Some(date) = date else {
            return Ok(false);
        };
        let invalid = |e: serde_json::Error| rusqlite::Error::ToSqlConversionFailure(Box::new(e));
        let mut raw: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&held).map_err(invalid)?;
        let before = raw.clone();
        for key in keys {
            match measured.get(*key) {
                Some(value) => raw.insert((*key).to_string(), value.clone()),
                None => raw.remove(*key),
            };
        }
        if raw == before {
            return Ok(false);
        }
        let raw = serde_json::Value::Object(raw).to_string();
        let metrics = metrics_from_body(&raw, date, id)?;
        crate::persistence::begin_write_txn(&self.db)?;
        let written = (|| {
            self.db.execute(
                "UPDATE activity_bodies SET raw = ?2, updated_at = strftime('%s', 'now')
                 WHERE activity_id = ?1",
                params![id, raw],
            )?;
            super::body_check::stamp(&self.db, id)?;
            self.write_activity_metrics(&[&metrics], true).map(|_| ())
        })();
        match written {
            Ok(()) => crate::persistence::commit_write_txn(&self.db)?,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        }
        self.cache_metrics(metrics);
        self.invalidate_perf_cache();
        Ok(true)
    }

    /// Whether a body and a metrics row are stored under `id`.
    pub(crate) fn has_stored_activity(&self, id: &str) -> bool {
        self.get_activity_body(id).is_some() && self.activity_metrics.contains_key(id)
    }

    /// The streams and clock an activity read from a file is stored with, in
    /// the index its track makes: `clock` has one second per point of
    /// `coords`, and `streams` carry one sample per point. With no track the
    /// streams are in the file's own samples and carry their `time`.
    fn write_file_series(
        &self,
        id: &str,
        coords: &[GpsPoint],
        series: &FileSeries<'_>,
    ) -> SqlResult<()> {
        let index = if coords.is_empty() {
            SeriesIndex::Samples
        } else {
            SeriesIndex::Track
        };
        // The clock is stored before the series: the figures kept as the series
        // are written read their time from it, and without it they would count
        // each reading as one second.
        if !coords.is_empty() {
            self.record_elevation_state(&[(
                id.to_owned(),
                crate::net::tracks::run::elevation_state_of(coords),
            )])?;
            if series.clock.len() == coords.len() {
                self.store_time_stream(id, series.clock)?;
            }
        }
        if !series.streams.is_empty() {
            self.write_activity_streams(id, series.streams, index, Some(series.origin))?;
        }
        Ok(())
    }

    /// The write behind every row saved before a sync can hand its own: a
    /// recording at save time, which the phone gave, and with `series` an
    /// activity read from a file.
    fn save_provisional_activity_inner(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
        nonblocking_begin: bool,
        series: Option<&FileSeries<'_>>,
    ) -> SqlResult<()> {
        if body.activity_id != id {
            return Err(rusqlite::Error::InvalidParameterName(
                "provisional activity id mismatch".into(),
            ));
        }
        let metrics = metrics_from_body(&body.raw, crate::ffi_types::int_from_wire(body.date), id)?;
        // The recording key is stable. A committed retry has nothing left to write,
        // including the heatmap count, which must only increase once per ride.
        if self.get_activity_body(id).is_some() && self.activity_metrics.contains_key(id) {
            return Ok(());
        }
        let track_replaced = !coords.is_empty() && self.activity_metadata.contains_key(id);
        if nonblocking_begin {
            self.db.busy_timeout(std::time::Duration::ZERO)?;
        }
        let begin = crate::persistence::begin_write_txn(&self.db);
        if nonblocking_begin
            && let Err(error) = self.db.busy_timeout(std::time::Duration::from_secs(5))
        {
            if begin.is_ok() {
                crate::persistence::rollback_write_txn(&self.db);
            }
            return Err(error);
        }
        begin?;
        let result = (|| {
            let written = if coords.is_empty() {
                Vec::new()
            } else {
                let written = self.write_activities_batch(
                    &[(id.to_owned(), coords.to_vec(), metrics.sport_type.clone())],
                    series.map_or(Origin::PHONE, |series| series.origin),
                )?;
                // The store resets the series to unknown, so it is recorded
                // after the points. Unknown while a recording keeps no altitude.
                self.record_elevation_source(&[(
                    id.to_owned(),
                    elevation_source_of(coords, ElevationSeries::Recorded),
                )])?;
                if let Some(series) = series {
                    self.write_file_series(id, coords, series)?;
                }
                super::climb_bests::refresh(&self.db, id)?;
                written
            };
            // With no track the body is what makes the ride stored, and the
            // figures kept as the series are written ask for a stored ride.
            self.write_body_rows(id, body, &metrics)?;
            if coords.is_empty()
                && let Some(series) = series
            {
                self.write_file_series(id, coords, series)?;
            }
            crate::persistence::commit_write_txn(&self.db)?;
            Ok::<_, rusqlite::Error>(written)
        })();
        let written = match result {
            Ok(written) => written,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };
        self.cache_metrics(metrics);
        self.publish_written_track(id, coords, series, written, track_replaced);
        Ok(())
    }

    /// The body and metrics rows of an activity stored on the device.
    fn write_body_rows(
        &self,
        id: &str,
        body: &crate::FfiActivityBody,
        metrics: &ActivityMetrics,
    ) -> SqlResult<()> {
        self.db.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at) VALUES (?1, ?2, ?3, strftime('%s', 'now'))
             ON CONFLICT(activity_id) DO UPDATE SET date=excluded.date, raw=excluded.raw, updated_at=excluded.updated_at",
            params![id, crate::ffi_types::int_from_wire(body.date), body.raw],
        )?;
        super::body_check::stamp(&self.db, id)?;
        self.write_activity_metrics(&[metrics], true)?;
        Ok(())
    }

    /// Write the rows of an activity with no track inside the caller's
    /// transaction. Once that commits, the answer goes to
    /// [`Self::publish_untracked_activity`].
    pub(crate) fn write_untracked_activity(
        &self,
        body: &crate::FfiActivityBody,
    ) -> SqlResult<ActivityMetrics> {
        let id = body.activity_id.as_str();
        let metrics = metrics_from_body(&body.raw, crate::ffi_types::int_from_wire(body.date), id)?;
        self.write_body_rows(id, body, &metrics)?;
        Ok(metrics)
    }

    pub(crate) fn publish_untracked_activity(&mut self, metrics: ActivityMetrics) {
        let id = metrics.activity_id.clone();
        self.cache_metrics(metrics);
        self.publish_written_track(&id, &[], None, Vec::new(), false);
    }

    /// What a committed write of a track owes the engine's memory and the
    /// work derived from the track: the catalogue and signature of the points,
    /// the clock, the spatial index, the regrouping, the performance cache and
    /// the heatmap tiles the track covers.
    fn publish_written_track(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        series: Option<&FileSeries<'_>>,
        written: Vec<(String, ActivityMetadata, Option<Arc<RouteSignature>>)>,
        track_replaced: bool,
    ) {
        let ground: Vec<SweepGround> = if written.is_empty() {
            Vec::new()
        } else {
            vec![SweepGround::Track(coords.to_vec())]
        };
        for (id, metadata, signature) in written {
            if let Some(signature) = signature {
                self.signature_cache.put(id.clone(), signature);
            }
            self.activity_metadata.insert(id, metadata);
        }
        if let Some(series) = series
            && !coords.is_empty()
            && series.clock.len() == coords.len()
        {
            self.time_streams.put(id.to_owned(), series.clock.to_vec());
        }
        self.rebuild_spatial_index();
        self.set_groups_dirty(true);
        if track_replaced {
            self.moved_tracks
                .insert(id.to_owned(), self.groups_dirty_epoch);
        }
        self.sections_dirty = true;
        self.invalidate_perf_cache();
        if let Some(path) = self.heatmap_tiles_path.clone()
            && !ground.is_empty()
        {
            spawn_tile_sweep(path, ground, "provisional activity");
        }
    }

    /// Give a stored ride the track and series its own file holds, when the
    /// ride has neither. `true` when they were written.
    ///
    /// A ride that holds a track or any series keeps what it has: a file never
    /// replaces a download or a recording. The row, its body and its metrics
    /// are not touched, and the sport the track is stored under is the body's
    /// own. A ride with no body, or a file with neither a track nor a series,
    /// writes nothing.
    pub(crate) fn store_file_series_for_row(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        series: &FileSeries<'_>,
    ) -> SqlResult<bool> {
        if coords.is_empty() && series.streams.is_empty() {
            return Ok(false);
        }
        let Some(body) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let holds_any: bool = self.db.query_row(
            "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)
                 OR EXISTS (SELECT 1 FROM activity_streams WHERE activity_id = ?1)",
            params![id],
            |row| row.get(0),
        )?;
        if holds_any {
            return Ok(false);
        }
        let sport = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|raw| raw.get("type")?.as_str().map(str::to_owned))
            .or_else(|| self.activity_metrics.get(id).map(|m| m.sport_type.clone()))
            .unwrap_or_else(|| crate::sport::UNKNOWN.to_string());
        crate::persistence::begin_write_txn(&self.db)?;
        let result = (|| {
            let written = if coords.is_empty() {
                Vec::new()
            } else {
                let written = self.write_activities_batch(
                    &[(id.to_owned(), coords.to_vec(), sport)],
                    series.origin,
                )?;
                self.record_elevation_source(&[(
                    id.to_owned(),
                    elevation_source_of(coords, ElevationSeries::Recorded),
                )])?;
                written
            };
            self.write_file_series(id, coords, series)?;
            if !coords.is_empty() {
                super::climb_bests::refresh(&self.db, id)?;
            }
            crate::persistence::commit_write_txn(&self.db)?;
            Ok::<_, rusqlite::Error>(written)
        })();
        let written = match result {
            Ok(written) => written,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };
        self.publish_written_track(id, coords, Some(series), written, false);
        Ok(true)
    }

    /// Give a stored ride that has no track the one `coords` make, with the
    /// series indexed on it. `true` when they were written.
    ///
    /// For a source that stored its own ride before it could give the route.
    /// The series held on the ride's own samples are replaced, and the body
    /// takes what the new one works out while the name, type and description
    /// held stay. A ride with a track, or none stored, writes nothing.
    pub(crate) fn add_route_to_row(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
        series: &FileSeries<'_>,
    ) -> SqlResult<bool> {
        if coords.is_empty() {
            return Ok(false);
        }
        let Some(held) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let tracked: bool = self.db.query_row(
            "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)",
            params![id],
            |row| row.get(0),
        )?;
        if tracked {
            return Ok(false);
        }
        let invalid = |e: serde_json::Error| rusqlite::Error::ToSqlConversionFailure(Box::new(e));
        let mut raw: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&held).map_err(invalid)?;
        let worked: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&body.raw).map_err(invalid)?;
        for (field, value) in worked {
            if !matches!(field.as_str(), "name" | "type" | "description") {
                raw.insert(field, value);
            }
        }
        let sport = raw
            .get("type")
            .and_then(serde_json::Value::as_str)
            .unwrap_or(crate::sport::UNKNOWN)
            .to_string();
        let raw = serde_json::Value::Object(raw).to_string();
        let metrics = metrics_from_body(&raw, crate::ffi_types::int_from_wire(body.date), id)?;
        crate::persistence::begin_write_txn(&self.db)?;
        let result = (|| {
            self.db.execute(
                "DELETE FROM activity_streams WHERE activity_id = ?1",
                params![id],
            )?;
            let written = self.write_activities_batch(
                &[(id.to_owned(), coords.to_vec(), sport)],
                series.origin,
            )?;
            self.record_elevation_source(&[(
                id.to_owned(),
                elevation_source_of(coords, ElevationSeries::Recorded),
            )])?;
            self.write_file_series(id, coords, series)?;
            super::climb_bests::refresh(&self.db, id)?;
            self.db.execute(
                "UPDATE activity_bodies SET raw = ?2, updated_at = strftime('%s', 'now')
                 WHERE activity_id = ?1",
                params![id, raw],
            )?;
            super::body_check::stamp(&self.db, id)?;
            self.write_activity_metrics(&[&metrics], true)?;
            crate::persistence::commit_write_txn(&self.db)?;
            Ok::<_, rusqlite::Error>(written)
        })();
        let written = match result {
            Ok(written) => written,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };
        self.cache_metrics(metrics);
        self.publish_written_track(id, coords, Some(series), written, false);
        Ok(true)
    }

    // ========================================================================
    // Database Storage
    // ========================================================================

    /// Write one batch's rows, answering what the in-memory catalogue owes.
    ///
    /// `origin` is what gave the tracks. Takes `&self`, so nothing it returns
    /// has touched the catalogue yet: the caller applies that after the commit.
    #[allow(clippy::type_complexity)]
    fn write_activities_batch(
        &self,
        activities: &[(String, Vec<GpsPoint>, String)],
        origin: Origin,
    ) -> SqlResult<Vec<(String, ActivityMetadata, Option<Arc<RouteSignature>>)>> {
        let mut written = Vec::with_capacity(activities.len());

        for (id, arrived, sport_type) in activities {
            // What is derived from the track is derived from the track as it
            // will be stored, so a restore of it derives the same values.
            let coords = &codec::as_stored(arrived);
            let bounds = Bounds::from_points(coords).unwrap_or(Bounds {
                min_lat: 0.0,
                max_lat: 0.0,
                min_lng: 0.0,
                max_lng: 0.0,
            });

            let signature = RouteSignature::from_points(id, coords, &self.match_config);

            self.store_activity(id, sport_type, &bounds)?;
            self.store_gps_track(id, arrived, Some(origin))?;
            if let Some(sig) = &signature {
                self.store_signature(id, sig)?;
            }

            written.push((
                id.clone(),
                ActivityMetadata {
                    id: id.clone(),
                    sport_type: sport_type.clone(),
                    bounds,
                    // Straight from the signature just stored, so a freshly
                    // synced activity's marker lands on its start without
                    // waiting for the next load.
                    start_point: signature
                        .as_ref()
                        .map(|sig| (sig.start_point.latitude, sig.start_point.longitude)),
                },
                signature.map(Arc::new),
            ));
        }

        Ok(written)
    }

    pub(super) fn store_activity(
        &self,
        id: &str,
        sport_type: &str,
        bounds: &Bounds,
    ) -> SqlResult<()> {
        // An upsert, never REPLACE: SQLite runs REPLACE as DELETE then INSERT,
        // and the delete cascades to every child row keyed on the activity
        // (section_activities, signatures, time_streams). A re-ingest must
        // update the row in place so those links and the unnamed columns
        // (date, name, distance) survive.
        //
        // No source is recorded here: who holds a ride is what the store path
        // that read it from a source says.
        self.db.execute(
            "INSERT INTO activities
                 (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
                 sport_type = excluded.sport_type,
                 min_lat = excluded.min_lat, max_lat = excluded.max_lat,
                 min_lng = excluded.min_lng, max_lng = excluded.max_lng",
            params![
                id,
                sport_type,
                bounds.min_lat,
                bounds.max_lat,
                bounds.min_lng,
                bounds.max_lng
            ],
        )?;
        // On a first sync the metrics land before the activity rows, and the
        // fitness write skips a row that is not there yet. Detection and the
        // indicators read `start_date` in this same session, so the row takes
        // what the metrics already know as it is written.
        self.fill_activity_metadata_from_metrics(Some(id))?;
        Ok(())
    }

    /// Fill each hole in an activity's date, name, distance and duration from
    /// its `activity_metrics` row, for one activity or, with `None`, all of
    /// them. `COALESCE` only fills: a value already written stays.
    pub(super) fn fill_activity_metadata_from_metrics(&self, id: Option<&str>) -> SqlResult<usize> {
        const FILL: &str = "UPDATE activities SET
                duration_secs = COALESCE(duration_secs, (
                    SELECT moving_time FROM activity_metrics
                    WHERE activity_metrics.activity_id = activities.id
                )),
                distance_meters = COALESCE(distance_meters, (
                    SELECT distance FROM activity_metrics
                    WHERE activity_metrics.activity_id = activities.id
                )),
                start_date = COALESCE(start_date, (
                    SELECT date FROM activity_metrics
                    WHERE activity_metrics.activity_id = activities.id
                )),
                name = COALESCE(name, (
                    SELECT name FROM activity_metrics
                    WHERE activity_metrics.activity_id = activities.id
                ))
             WHERE (duration_secs IS NULL OR distance_meters IS NULL
                    OR start_date IS NULL OR name IS NULL)
               AND EXISTS (
                 SELECT 1 FROM activity_metrics
                 WHERE activity_metrics.activity_id = activities.id
               )";
        match id {
            // A key lookup per stored activity, not a scan of the table.
            Some(id) => self.db.execute(&format!("{FILL} AND id = ?1"), params![id]),
            None => self.db.execute(FILL, []),
        }
    }

    /// Update activity metadata (date, name, distance, duration).
    /// Called after GPS sync to add metadata from intervals.icu API.
    pub fn update_activity_metadata(
        &self,
        id: &str,
        start_date: Option<i64>,
        name: Option<&str>,
        distance_meters: Option<f64>,
        duration_secs: Option<i64>,
    ) -> SqlResult<()> {
        self.db.execute(
            "UPDATE activities SET start_date = ?, name = ?, distance_meters = ?, duration_secs = ? WHERE id = ?",
            params![start_date, name, distance_meters, duration_secs, id],
        )?;
        Ok(())
    }

    /// Store a track as it arrived: every point is kept, and what is derived
    /// from it is derived from the usable ones.
    ///
    /// `origin` is what gave the points. `None` is a repair that puts back the
    /// track the ride held, which stays known as it was.
    pub(super) fn store_gps_track(
        &self,
        id: &str,
        received: &[GpsPoint],
        origin: Option<Origin>,
    ) -> SqlResult<()> {
        let coords = &codec::as_stored(received);
        let track_data = codec::serialize_track_points(received);
        // What was measured from the track being replaced no longer stands.
        super::sections::measures::clear_for_replaced_track(&self.db, id, &track_data)?;
        crate::persistence::terrain_pose::clear_for_replaced_track(&self.db, id, &track_data)?;
        self.db.execute(
            "INSERT OR REPLACE INTO gps_tracks (activity_id, track_data, point_count)
             VALUES (?, ?, ?)",
            params![id, track_data, coords.len() as i64],
        )?;
        if let Some(origin) = origin {
            super::ride_parts::stamp_now(&self.db, id, Part::Track, origin)?;
        }
        // The line the activity is drawn with among others is read from the
        // same track, so it is written with it.
        super::activity_lines::write(&self.db, id, coords)?;
        // A stored shape that names this ride while it was absent is settled
        // against it here, the one place a stream arrives.
        super::sections::history::settle_orphaned_references_on(&self.db, id, coords)?;
        Ok(())
    }

    pub(super) fn store_signature(&self, id: &str, sig: &RouteSignature) -> SqlResult<()> {
        write_signature(&self.db, id, sig)
    }

    /// Write back signatures a reader rebuilt from their tracks so that each
    /// vertex carries its elevation.
    ///
    /// A row is written only while it still carries none: the activity may
    /// have been stored again, with elevation, between the read that rebuilt
    /// the signature and this write, and that newer row stands.
    pub(crate) fn store_refilled_signatures(
        &mut self,
        signatures: &[RouteSignature],
    ) -> SqlResult<()> {
        for signature in signatures {
            let id = &signature.activity_id;
            let still_bare = pooled::signature(&self.db, id)
                .is_some_and(|stored| !carries_elevation(&stored.points));
            if still_bare {
                write_signature(&self.db, id, signature)?;
                self.signature_cache.pop(id);
            }
        }
        Ok(())
    }

    pub(super) fn rebuild_spatial_index(&mut self) {
        let entries: Vec<ActivityBoundsEntry> = self
            .activity_metadata
            .values()
            .map(|m| ActivityBoundsEntry {
                activity_id: m.id.clone(),
                bounds: m.bounds,
            })
            .collect();
        self.set_spatial_index(RTree::bulk_load(entries));
    }

    /// Replace the index of every activity's bounds. The one write to it, so
    /// the heatmap's lock-free copy moves with every change to the catalogue.
    pub(super) fn set_spatial_index(&mut self, index: RTree<ActivityBoundsEntry>) {
        self.spatial_index = Arc::new(index);
        self.publish_heatmap_source();
    }

    // ========================================================================
    // Queries
    // ========================================================================

    /// Get activity count.
    pub fn activity_count(&self) -> usize {
        self.activity_metadata.len()
    }

    /// Flag the catalogue as owing a detect. Used where a caller knows the
    /// pool moved under a run that has already reported its own result.
    pub fn mark_sections_dirty(&mut self) {
        self.sections_dirty = true;
    }

    pub fn get_activity_ids(&self) -> Vec<String> {
        self.activity_metadata.keys().cloned().collect()
    }

    /// Get activity IDs filtered by sport type.
    pub fn get_activity_ids_by_sport(&self, sport_type: &str) -> Vec<String> {
        self.activity_metadata
            .iter()
            .filter(|(_, meta)| meta.sport_type == sport_type)
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// Check if an activity exists.
    pub fn has_activity(&self, id: &str) -> bool {
        self.activity_metadata.contains_key(id)
    }

    /// Query activities within a viewport. Test accessor: the regroup and
    /// the line probes ask `activities_near` over the same index.
    #[doc(hidden)]
    pub fn query_viewport(&self, bounds: &Bounds) -> Vec<String> {
        let search_bounds = AABB::from_corners(
            [bounds.min_lng, bounds.min_lat],
            [bounds.max_lng, bounds.max_lat],
        );

        self.spatial_index
            .locate_in_envelope_intersecting(&search_bounds)
            .map(|b| b.activity_id.clone())
            .collect()
    }

    /// The activities whose bounds could reach a line, padded by the same
    /// proximity threshold the matcher uses. `track_portions` already refuses
    /// a track whose points all miss that box, but it refuses it after the
    /// read and the decode, so on a real library the refusal costs one DB read
    /// and one decode per activity the athlete owns. The bounds are in memory
    /// and indexed, so the same refusal is free here. A bounding box that
    /// intersects is implied by any point inside the box, so this drops
    /// nothing the matcher would have kept.
    pub fn activities_near_polyline(&self, polyline: &[GpsPoint], pad_metres: f64) -> Vec<String> {
        activities_near(&self.spatial_index, polyline, pad_metres)
    }

    /// Get a signature, loading from DB if not cached.
    pub fn get_signature(&mut self, id: &str) -> Option<Arc<RouteSignature>> {
        if let Some(sig) = self.signature_cache.get(&id.to_string()) {
            return Some(Arc::clone(sig));
        }

        let sig = self.load_signature_from_db(id)?;
        let arc = Arc::new(sig);
        self.signature_cache.put(id.to_string(), Arc::clone(&arc));
        Some(arc)
    }

    /// Test accessor: the ids the signature LRU currently holds, in no
    /// particular order. `iter` does not promote, so asking does not change
    /// the answer, which is the whole point when the question is whether
    /// something else touched the cache.
    #[doc(hidden)]
    pub fn signature_cache_ids(&self) -> Vec<String> {
        self.signature_cache
            .iter()
            .map(|(k, _)| k.clone())
            .collect()
    }

    /// Every activity's signature the catalogue claims, in one statement.
    ///
    /// The regroup wants all of them at once and the LRU holds 200, so walking
    /// them through `get_signature` evicts what it has just loaded and reads
    /// every blob back a row at a time on any library past that size. Bypasses
    /// the cache for the same reason `get_all_map_signatures` does, and leaves
    /// what the cache already holds alone.
    pub(crate) fn load_all_signatures(&self) -> HashMap<String, Arc<RouteSignature>> {
        let mut out = HashMap::with_capacity(self.activity_metadata.len());
        let mut stmt = match self.db.prepare(
            "SELECT activity_id, points, start_point_lat, start_point_lng,
                    end_point_lat, end_point_lng, total_distance
             FROM signatures",
        ) {
            Ok(s) => s,
            Err(e) => {
                log::warn!("[load_all_signatures] query failed: {}", e);
                return out;
            }
        };
        let rows = match stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Vec<u8>>(1)?,
                GpsPoint::new(row.get(2)?, row.get(3)?),
                GpsPoint::new(row.get(4)?, row.get(5)?),
                row.get::<_, f64>(6)?,
            ))
        }) {
            Ok(rows) => rows,
            Err(e) => {
                log::warn!("[load_all_signatures] row walk failed: {}", e);
                return out;
            }
        };
        for row in rows.flatten() {
            let (id, blob, start_point, end_point, total_distance) = row;
            // A signature whose activity the catalogue no longer holds is not
            // the regroup's business, and decoding its blob is the cost this
            // is here to avoid.
            if !self.activity_metadata.contains_key(&id) {
                continue;
            }
            let Some(signature) =
                signature_from_parts(&id, &blob, start_point, end_point, total_distance)
            else {
                continue;
            };
            out.insert(id, Arc::new(signature));
        }
        out
    }

    /// Load a stored signature. A corrupt points blob names itself in the log
    /// before the read gives up, so route grouping never drops an activity in
    /// silence.
    fn load_signature_from_db(&self, id: &str) -> Option<RouteSignature> {
        pooled::signature(&self.db, id)
    }

    /// Get all map signatures in a single query.
    /// Returns lightweight flat-coord signatures for map rendering.
    /// Bypasses LRU cache since we want all rows at once.
    pub fn get_all_map_signatures(&self) -> Vec<crate::ffi_types::FfiMapSignature> {
        pooled::all_map_signatures(&self.db)
    }

    /// Get map signatures for a specific set of activity IDs.
    /// Avoids deserializing the whole `signatures` table when only a handful
    /// of activities are needed (e.g. section-detail map overlay).
    pub fn get_map_signatures_for_ids(
        &self,
        ids: &[String],
    ) -> Vec<crate::ffi_types::FfiMapSignature> {
        pooled::map_signatures_for_ids(&self.db, ids)
    }

    // ========================================================================
    // Track reads
    // ========================================================================

    /// Read one stored track, distinguishing an activity with no row from a row
    /// that did not decode. The engine's entry to [`codec::read_track`], the
    /// one decode path every single-track read shares.
    pub fn track(&self, activity_id: &str) -> TrackRead {
        codec::read_track(&self.db, activity_id)
    }

    /// Read many tracks in one query per chunk. Ids with no row come back as
    /// `Missing`, and the result carries one entry per requested id in the
    /// order requested, repeated ids included. A SQL failure is reported as
    /// `Corrupt` for every id it covers, the same classification [`track`]
    /// gives the same event, so a readable row is never reported as an
    /// activity that was never synced.
    ///
    /// [`track`]: Self::track
    pub fn tracks_batch(&self, ids: &[String]) -> Vec<(String, TrackRead)> {
        let mut decoded: HashMap<String, TrackRead> = HashMap::with_capacity(ids.len());

        let marked = read_track_chunks(
            &self.db,
            ids,
            IN_LIST_CHUNK,
            FailedChunk::Mark,
            "tracks_batch",
            || Ok::<(), Infallible>(()),
            |event| {
                if let TrackChunkEvent::Row { activity_id, blob } = event {
                    let Ok(bytes) = blob else { return Ok(()) };
                    let read = TrackRead::of_row(&self.db, &activity_id, &bytes);
                    if let TrackRead::Corrupt(reason) = &read {
                        log::warn!(
                            "[tracks_batch] activity {}: corrupt track, {}",
                            activity_id,
                            reason
                        );
                    }
                    decoded.insert(activity_id, read);
                }
                Ok(())
            },
        )
        .unwrap_or_default();
        // An id the chunk did not account for is unresolved rather than known
        // to be absent.
        for chunk in &marked {
            fail_chunk(&mut decoded, &chunk.ids, &chunk.reason);
        }

        // A repeated id is cloned for each earlier occurrence and moved out of
        // `decoded` on its last, so each decoded track is held once.
        let mut pending: HashMap<&str, usize> = HashMap::with_capacity(ids.len());
        for id in ids {
            *pending.entry(id.as_str()).or_insert(0) += 1;
        }
        ids.iter()
            .map(|id| {
                let left = pending.entry(id.as_str()).or_insert(0);
                *left = left.saturating_sub(1);
                let read = if *left == 0 {
                    decoded.remove(id)
                } else {
                    decoded.get(id).cloned()
                };
                (id.clone(), read.unwrap_or(TrackRead::Missing))
            })
            .collect()
    }

    /// Visit the stored tracks `wanted` names, once each, streaming. The
    /// callback borrows the points for the length of the call and the decoded
    /// buffer is dropped before the next row, so the whole library is never
    /// resident at once.
    ///
    /// A row outside `wanted` is skipped before its blob is read, so an
    /// unwanted track costs neither the copy out of SQLite nor the decode.
    ///
    /// A corrupt row is logged and visited with an empty slice. The returned
    /// [`TrackWalk`] counts what the walk saw and what it lost, so a caller
    /// can tell a short result from a complete one. Every count is against
    /// `wanted`: a row nobody asked for is neither visited nor corrupt.
    pub fn for_each_track(
        &self,
        wanted: &std::collections::HashSet<&str>,
        f: impl FnMut(&str, &[GpsPoint]),
    ) -> TrackWalk {
        for_each_track_on(&self.db, wanted, f)
    }

    /// Drop one activity's cached stream, so a read goes back to the database.
    /// A fresh launch has nothing cached, which is the shape the length rule is
    /// about.
    #[doc(hidden)]
    pub fn forget_time_stream_for_test(&mut self, activity_id: &str) {
        self.time_streams.pop(&activity_id.to_string());
    }

    /// The same, for a batch, so a pass over many portions makes one query.
    pub(crate) fn track_point_counts(
        &self,
        activity_ids: &[String],
    ) -> std::collections::HashMap<String, usize> {
        if activity_ids.is_empty() {
            return std::collections::HashMap::new();
        }
        let placeholders = question_marks(activity_ids.len());
        let sql = format!(
            "SELECT activity_id, point_count FROM gps_tracks WHERE activity_id IN ({placeholders})"
        );
        let Ok(mut stmt) = self.db.prepare(&sql) else {
            return std::collections::HashMap::new();
        };
        stmt.query_map(rusqlite::params_from_iter(activity_ids.iter()), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? as usize))
        })
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
    }

    /// Get GPS track from database (on-demand, never cached).
    pub fn get_gps_track(&self, id: &str) -> Option<Vec<GpsPoint>> {
        self.track(id).into_option("get_gps_track", id)
    }

    /// The stored bytes, undecoded. The mutation check compares encodings
    /// rather than points, so it must not go through a decode that would erase
    /// which container the row is in.
    fn load_gps_track_blob(&self, activity_id: &str) -> Option<Vec<u8>> {
        codec::track_blob(&self.db, activity_id).ok().flatten()
    }

    pub(super) fn load_gps_track_from_db(&self, activity_id: &str) -> Option<Vec<GpsPoint>> {
        self.track(activity_id)
            .into_option("load_gps_track_from_db", activity_id)
    }

    // ========================================================================
    // Time Streams (for section performance calculations)
    // ========================================================================

    /// Store time stream to database.
    pub(super) fn store_time_stream(&self, activity_id: &str, times: &[u32]) -> SqlResult<()> {
        let times_blob = codec::serialize(times)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
        self.db.execute(
            "INSERT OR REPLACE INTO time_streams (activity_id, times, point_count)
             VALUES (?, ?, ?)",
            params![activity_id, times_blob, times.len() as i64],
        )?;
        // A new stream may time the traversals the old one could not.
        self.db.execute(
            "UPDATE section_activities SET time_empty = 0
             WHERE activity_id = ? AND time_empty = 1",
            params![activity_id],
        )?;
        Ok(())
    }

    /// Load time stream from database.
    pub(super) fn load_time_stream(&self, activity_id: &str) -> Option<Vec<u32>> {
        let mut stmt = self
            .db
            .prepare_cached("SELECT times FROM time_streams WHERE activity_id = ?")
            .ok()?;

        match stmt.query_row(params![activity_id], |row| {
            let times_blob: Vec<u8> = row.get(0)?;
            codec::deserialize(&times_blob)
                .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, Type::Blob, e.into()))
        }) {
            Ok(times) => Some(times),
            Err(rusqlite::Error::QueryReturnedNoRows) => None,
            Err(e) => {
                log::error!("time_streams {activity_id}: times read failed: {e}");
                None
            }
        }
    }

    /// Check which activities have no usable stored time stream.
    /// Returns list of activity IDs that need to be fetched from the API.
    pub fn get_activities_missing_time_streams(&self, activity_ids: &[String]) -> Vec<String> {
        // The cache is not consulted, so the stored row and the length rule in
        // the pooled form are the whole answer.
        pooled::activities_missing_time_streams(&self.db, activity_ids)
    }
}

/// [`PersistentEngine::for_each_track`] over any connection, so a caller that
/// holds a read connection of its own walks the tracks without the engine lock.
pub(crate) fn for_each_track_on(
    conn: &rusqlite::Connection,
    wanted: &std::collections::HashSet<&str>,
    mut f: impl FnMut(&str, &[GpsPoint]),
) -> TrackWalk {
    let mut walk = TrackWalk::default();
    let mut stmt = match conn.prepare("SELECT activity_id, track_data FROM gps_tracks") {
        Ok(s) => s,
        Err(e) => {
            log::error!("[for_each_track] prepare failed: {}", e);
            walk.failed += 1;
            return walk;
        }
    };
    let mut rows = match stmt.query([]) {
        Ok(r) => r,
        Err(e) => {
            log::error!("[for_each_track] query failed: {}", e);
            walk.failed += 1;
            return walk;
        }
    };
    loop {
        // rusqlite resets the statement on a row error, so the next call
        // ends the walk. The count is what tells the caller it was short.
        let row = match rows.next() {
            Ok(Some(row)) => row,
            Ok(None) => break,
            Err(e) => {
                log::warn!("[for_each_track] row read failed: {}", e);
                walk.failed += 1;
                continue;
            }
        };
        let id: String = match row.get(0) {
            Ok(id) => id,
            Err(e) => {
                log::warn!("[for_each_track] column read failed: {}", e);
                walk.failed += 1;
                continue;
            }
        };
        if !wanted.contains(id.as_str()) {
            continue;
        }
        let blob: Vec<u8> = match row.get(1) {
            Ok(blob) => blob,
            Err(e) => {
                log::warn!("[for_each_track] column read failed: {}", e);
                walk.failed += 1;
                continue;
            }
        };
        walk.visited += 1;
        match TrackRead::of_row(conn, &id, &blob) {
            TrackRead::Present(points) => f(&id, &points),
            TrackRead::Missing => f(&id, &[]),
            TrackRead::Corrupt(reason) => {
                walk.corrupt += 1;
                log::warn!(
                    "[for_each_track] activity {}: corrupt track, {}",
                    id,
                    reason
                );
                f(&id, &[]);
            }
        }
    }
    walk
}

/// The activities in `index` whose bounds come within `pad_metres` of a line.
pub(crate) fn activities_near(
    index: &RTree<ActivityBoundsEntry>,
    polyline: &[GpsPoint],
    pad_metres: f64,
) -> Vec<String> {
    let Some(bounds) = Bounds::from_points(polyline) else {
        return Vec::new();
    };
    // A degree of longitude shrinks with latitude, so the east-west pad is
    // taken at the box's own latitude rather than at the equator.
    let d_lat = pad_metres / 111_132.0;
    let d_lng = pad_metres / (111_320.0 * bounds.min_lat.to_radians().cos()).max(1.0);
    let search = AABB::from_corners(
        [bounds.min_lng - d_lng, bounds.min_lat - d_lat],
        [bounds.max_lng + d_lng, bounds.max_lat + d_lat],
    );
    index
        .locate_in_envelope_intersecting(&search)
        .map(|entry| entry.activity_id.clone())
        .collect()
}

#[cfg(test)]
#[path = "../tests/census_bounds.rs"]
mod census_bounds_tests;

#[cfg(test)]
#[path = "../tests/activities_pool.rs"]
mod activities_pool_tests;

#[cfg(test)]
#[path = "../tests/synced_activity_bodies.rs"]
mod synced_activity_bodies_tests;

#[cfg(test)]
#[path = "../tests/activity_body_metrics.rs"]
mod activity_body_metrics_tests;

#[cfg(test)]
#[path = "../tests/activity_record.rs"]
mod activity_record_tests;

#[cfg(test)]
#[path = "../tests/given_up_tracks.rs"]
mod given_up_tracks_tests;

#[cfg(test)]
#[path = "../tests/feed_cards.rs"]
mod feed_cards_tests;

#[cfg(test)]
#[path = "../tests/activity_neighbours.rs"]
mod activity_neighbours_tests;

#[cfg(test)]
mod tests {
    use super::super::commit_counter;
    use super::*;
    use std::collections::HashSet;

    fn ride_points() -> Vec<GpsPoint> {
        vec![GpsPoint::new(46.0, 7.0), GpsPoint::new(46.001, 7.001)]
    }

    /// Scenario: a web link to intervals.icu is built for every kind of row
    /// the library holds.
    ///
    /// Expected behaviour: only a row intervals.icu has named gets an id. A
    /// demo row's stored id is its own key and names no page upstream, and a
    /// recording names none until an upload answers.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_web_link_names_only_an_id_intervals_has_given() {
        let cases: [(&str, Option<&str>, Option<&str>); 7] = [
            ("i901", Some("i901"), Some("i901")),
            ("i902", None, None),
            ("demo-ride-1", Some("demo-ride-1"), None),
            ("demo-ride-2", None, None),
            ("local-ride-1", None, None),
            ("local-ride-2", Some("i900"), Some("i900")),
            ("local-ride-3", Some("i903"), Some("i903")),
        ];
        for (key, stored, expected) in cases {
            assert_eq!(
                intervals_web_id(key, stored).as_deref(),
                expected,
                "{key} stored as {stored:?}"
            );
        }
    }

    /// Scenario: a trackless copy and a claiming row share a day, and the copy
    /// is dropped. A second copy sits alone on another day.
    ///
    /// Expected behaviour: the shared day counts the one row left and equals a
    /// fresh recompute; the lone day leaves the heatmap.
    #[test]
    fn dropping_a_trackless_copy_recounts_its_heatmap_day() {
        let engine = PersistentEngine::in_memory().unwrap();
        let day_one = 1_700_000_000_i64;
        let day_two = day_one + 3 * 86_400;
        for (id, date) in [("claimer", day_one), ("copy", day_one), ("lone", day_two)] {
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance,
                         moving_time, elapsed_time, elevation_gain, sport_type)
                     VALUES (?1, 'n', ?2, 0, 600, 600, 0, 'Ride')",
                    params![id, date],
                )
                .unwrap();
        }
        for date in [day_one, day_two] {
            super::super::schema::recompute_heatmap_day(&engine.db, date).unwrap();
        }
        // The claimer has a track row; the copies do not.
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat,
                     min_lng, max_lng)
                 VALUES ('claimer', 'Ride', 0, 0, 0, 0)",
                [],
            )
            .unwrap();

        assert!(drop_trackless_copy(&engine.db, "copy", "kept").unwrap());
        assert!(drop_trackless_copy(&engine.db, "lone", "kept").unwrap());

        let days: Vec<(String, i64)> = engine
            .db
            .prepare("SELECT date, activity_count FROM activity_heatmap ORDER BY date")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<SqlResult<_>>()
            .unwrap();
        assert_eq!(days.len(), 1);
        assert_eq!(days[0].1, 1);
        super::super::schema::recompute_all_heatmap(&engine.db).unwrap();
        let after: Vec<(String, i64)> = engine
            .db
            .prepare("SELECT date, activity_count FROM activity_heatmap ORDER BY date")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<SqlResult<_>>()
            .unwrap();
        assert_eq!(days, after);
    }

    /// Scenario: a trackless recording is uploaded, so its server id sits on
    /// its body and it has no `activities` row at all.
    ///
    /// Expected behaviour: the pooled read finds the id on the body, the same
    /// answer the engine's own lookup gives.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_stored_id_of_a_trackless_recording_is_read_from_its_body() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .upsert_activity_bodies(&[("local-ride-3".into(), 1_700_000_000, "{}".into())])
            .unwrap();
        assert_eq!(
            pooled::stored_intervals_id(&engine.db, "local-ride-3"),
            None
        );
        assert!(engine.record_upload("local-ride-3", "i903").unwrap());
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        assert_eq!(
            pooled::stored_intervals_id(&engine.db, "local-ride-3").as_deref(),
            Some("i903")
        );
        assert_eq!(engine.intervals_id("local-ride-3").as_deref(), Some("i903"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn resyncing_unchanged_activities_leaves_grouping_settled() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity("a1".into(), ride_points(), "Ride".into())
            .unwrap();
        engine.groups_dirty = false;
        engine.sections_dirty = false;

        engine
            .add_activity("a1".into(), ride_points(), "Ride".into())
            .unwrap();
        assert!(
            !engine.groups_dirty,
            "an identical re-ingest owes no regroup"
        );
        assert!(!engine.sections_dirty);

        engine
            .add_activity("a1".into(), ride_points(), "Run".into())
            .unwrap();
        assert!(engine.groups_dirty, "a sport change is owed a regroup");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_new_or_replaced_track_marks_grouping_owed() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity("a1".into(), ride_points(), "Ride".into())
            .unwrap();
        engine.groups_dirty = false;
        engine
            .add_activity("a2".into(), ride_points(), "Ride".into())
            .unwrap();
        assert!(engine.groups_dirty);

        engine.groups_dirty = false;
        let moved = vec![GpsPoint::new(47.0, 8.0), GpsPoint::new(47.001, 8.001)];
        engine
            .add_activity("a1".into(), moved, "Ride".into())
            .unwrap();
        assert!(engine.groups_dirty);
    }

    #[test]
    fn provisional_failure_rolls_back_every_row_and_retry_succeeds() {
        for table in [
            "activities",
            "gps_tracks",
            "signatures",
            "activity_bodies",
            "activity_metrics",
            "activity_heatmap",
        ] {
            let mut engine = PersistentEngine::in_memory().unwrap();
            engine.groups_dirty = false;
            engine.sections_dirty = false;
            engine.db.execute_batch(&format!("CREATE TRIGGER fail_provisional BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT, 'injected failure'); END;")).unwrap();
            let body = crate::FfiActivityBody {
                activity_id: "local-test".into(),
                date: 1000.0,
                raw: r#"{"id":"local-test","name":"Ride","type":"Ride","distance":50,"moving_time":30,"elapsed_time":30}"#.into(),
            };
            let points = vec![GpsPoint::new(46.0, 7.0), GpsPoint::new(46.001, 7.001)];
            assert!(
                engine
                    .save_provisional_activity("local-test", points.clone(), &body,)
                    .is_err()
            );
            for row_table in [
                "activities",
                "activity_bodies",
                "activity_metrics",
                "activity_heatmap",
                "gps_tracks",
                "signatures",
            ] {
                let count: i64 = engine
                    .db
                    .query_row(&format!("SELECT COUNT(*) FROM {row_table}"), [], |r| {
                        r.get(0)
                    })
                    .unwrap();
                assert_eq!(count, 0, "failure at {table} left rows in {row_table}");
            }
            assert!(!engine.has_activity("local-test"));
            assert!(!engine.activity_metrics.contains_key("local-test"));
            assert!(engine.get_gps_track("local-test").is_none());
            assert!(engine.signature_cache.peek("local-test").is_none());
            assert!(!engine.groups_dirty);
            assert!(!engine.sections_dirty);
            assert!(engine.processed_activity_ids.is_empty());
            assert!(engine.db.is_autocommit());
            engine
                .db
                .execute_batch("DROP TRIGGER fail_provisional")
                .unwrap();
            engine
                .save_provisional_activity("local-test", points, &body)
                .unwrap();
            assert!(engine.has_activity("local-test"));
            assert!(engine.get_activity_body("local-test").is_some());
            assert!(engine.activity_metrics.contains_key("local-test"));
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn provisional_empty_track_and_committed_retry_are_complete() {
        for points in [
            Vec::new(),
            vec![GpsPoint::new(46.0, 7.0), GpsPoint::new(46.001, 7.001)],
        ] {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let body = crate::FfiActivityBody {
                activity_id: "local-test".into(),
                date: 1000.0,
                raw: r#"{"id":"local-test","name":"Ride","type":"Ride","distance":50,"moving_time":30,"elapsed_time":30}"#.into(),
            };
            for _ in 0..2 {
                engine
                    .save_provisional_activity("local-test", points.clone(), &body)
                    .unwrap();
                assert_eq!(
                    engine.get_activity_body("local-test").as_deref(),
                    Some(body.raw.as_str())
                );
                assert_eq!(engine.activity_metrics.len(), 1);
                let count: i64 = engine
                    .db
                    .query_row("SELECT activity_count FROM activity_heatmap", [], |r| {
                        r.get(0)
                    })
                    .unwrap();
                assert_eq!(count, 1);
                assert_eq!(engine.has_activity("local-test"), !points.is_empty());
            }
        }
    }

    #[test]
    fn provisional_rejects_mismatched_ids_before_any_write() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let body = crate::FfiActivityBody {
            activity_id: "other".into(),
            date: 1000.0,
            raw: r#"{"id":"local-test","name":"Ride","type":"Ride","distance":50,"moving_time":30,"elapsed_time":30}"#.into(),
        };
        assert!(
            engine
                .save_provisional_activity("local-test", Vec::new(), &body)
                .is_err()
        );
        assert!(engine.activity_metrics.is_empty());
        assert!(engine.get_activity_body("local-test").is_none());
        assert!(engine.db.is_autocommit());
    }

    #[test]
    #[ignore = "manual timing of the five-second SQLite lock timeout"]
    fn provisional_locked_database_leaves_no_rows() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("provisional.db");
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let blocker = rusqlite::Connection::open(path).unwrap();
        blocker.execute_batch("BEGIN IMMEDIATE").unwrap();
        let body = crate::FfiActivityBody {
            activity_id: "local-test".into(),
            date: 1000.0,
            raw: r#"{"id":"local-test","name":"Ride","type":"Ride","distance":50,"moving_time":30,"elapsed_time":30}"#.into(),
        };
        let started = std::time::Instant::now();
        assert!(
            engine
                .save_provisional_activity("local-test", vec![GpsPoint::new(46.0, 7.0)], &body,)
                .is_err()
        );
        eprintln!("provisional SQLite lock failure: {:?}", started.elapsed());
        assert!(!engine.has_activity("local-test"));
        assert!(engine.get_activity_body("local-test").is_none());
        assert!(engine.activity_metrics.is_empty());
        assert!(engine.db.is_autocommit());
        blocker.execute_batch("ROLLBACK").unwrap();
        engine
            .save_provisional_activity("local-test", Vec::new(), &body)
            .unwrap();
    }

    #[test]
    #[ignore = "manual host timing for the save call budget"]
    fn provisional_long_ride_timing() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let points = (0..18000)
            .map(|i| {
                GpsPoint::new(
                    46.0 + i as f64 * 0.00001,
                    7.0 + (i as f64 / 80.0).sin() * 0.002,
                )
            })
            .collect();
        let body = crate::FfiActivityBody {
            activity_id: "local-test".into(),
            date: 1000.0,
            raw: r#"{"id":"local-test","name":"Ride","type":"Ride","distance":50,"moving_time":30,"elapsed_time":30}"#.into(),
        };
        let started = std::time::Instant::now();
        engine
            .save_provisional_activity("local-test", points, &body)
            .unwrap();
        eprintln!("provisional 18000-point host save: {:?}", started.elapsed());
        assert!(engine.has_activity("local-test"));
    }

    /// An engine holding one activity with a stored track, so a removal has
    /// bounds to hand back.
    fn engine_with_track(id: &str, bounds: Bounds) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let coords = vec![
            GpsPoint {
                latitude: bounds.min_lat,
                longitude: bounds.min_lng,
                elevation: None,
            },
            GpsPoint {
                latitude: bounds.max_lat,
                longitude: bounds.max_lng,
                elevation: None,
            },
        ];
        engine
            .add_activity(id.to_string(), coords, "Ride".to_string())
            .unwrap();
        engine
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_uploaded_duplicate_leaves_no_cached_metrics_or_time_stream() {
        let mut engine = engine_with_track("local-recording", bounds_at(46.0));
        engine
            .add_activity(
                "i4242".to_string(),
                vec![
                    GpsPoint {
                        latitude: 46.0,
                        longitude: 7.0,
                        elevation: None,
                    },
                    GpsPoint {
                        latitude: 46.1,
                        longitude: 7.1,
                        elevation: None,
                    },
                ],
                "Ride".to_string(),
            )
            .unwrap();
        engine
            .set_activity_metrics(vec![ActivityMetrics {
                activity_id: "local-recording".to_string(),
                ..Default::default()
            }])
            .unwrap();
        engine.set_time_streams_flat(&["local-recording".to_string()], &[0, 5], &[0]);
        crate::persistence::ride_sources::hold_for_test(&engine.db, "i4242", "i4242");
        assert!(engine.activity_metrics.contains_key("local-recording"));
        assert!(engine.time_streams.contains(&"local-recording".to_string()));
        engine.record_upload("local-recording", "i4242").unwrap();
        assert!(!engine.activity_metrics.contains_key("local-recording"));
        assert!(!engine.time_streams.contains(&"local-recording".to_string()));
    }

    /// Scenario: the `time` stream for an activity comes back empty upstream,
    /// and the fetch stores a zero-length row so the activity reads as
    /// answered rather than being asked again forever.
    ///
    /// Expected behaviour: it stays answered across a reload. The `point_count`
    /// guard beside it exists to refetch a legacy stream whose length disagrees
    /// with its track, and without the exemption it reads 0 against the track's
    /// 2 and offers the activity on every pass.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_stream_row_reads_as_answered() {
        let mut engine = engine_with_track("a1", bounds_at(46.0));
        let ids = vec!["a1".to_string()];

        engine.set_time_streams_flat(&ids, &[], &[0]);
        // The memory cache would answer for this session, so ask the store the
        // question a relaunch asks.
        engine.time_streams.pop(&"a1".to_string());

        assert_eq!(
            engine.get_activities_missing_time_streams(&ids),
            Vec::<String>::new()
        );
    }

    /// Scenario: a stored stream longer than its track is read into the
    /// in-memory cache by a performance read, then a sync asks which
    /// activities still owe a stream.
    ///
    /// Expected behaviour: the cache does not answer for it; the length rule
    /// decides, so the activity is still owed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cached_stream_of_the_wrong_length_is_still_missing() {
        let mut engine = engine_with_track("a1", bounds_at(46.0));
        let ids = vec!["a1".to_string()];

        engine.store_time_stream("a1", &[0, 5, 10, 15, 20]).unwrap();
        engine
            .time_streams
            .put("a1".to_string(), vec![0, 5, 10, 15, 20]);

        assert_eq!(engine.get_activities_missing_time_streams(&ids), ids);
    }

    /// The zero-count exemption must not swallow the case it sits beside: a
    /// stored stream whose length disagrees with its track is still offered
    /// for refetch, which is what puts every released 0.3.x row back in front
    /// of the sync.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stream_shorter_than_its_track_is_still_missing() {
        let mut engine = engine_with_track("a1", bounds_at(46.0));
        let ids = vec!["a1".to_string()];

        engine.store_time_stream("a1", &[0]).unwrap();
        engine.time_streams.pop(&"a1".to_string());

        assert_eq!(engine.get_activities_missing_time_streams(&ids), ids);
    }

    /// A stream that matches its track is answered, empty row or not.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stream_matching_its_track_is_answered() {
        let mut engine = engine_with_track("a1", bounds_at(46.0));
        let ids = vec!["a1".to_string()];

        engine.set_time_streams_flat(&ids, &[0, 5], &[0]);
        engine.time_streams.pop(&"a1".to_string());

        assert_eq!(
            engine.get_activities_missing_time_streams(&ids),
            Vec::<String>::new()
        );
    }

    /// Storing the empty answer twice is the same answer. The second pass must
    /// not reopen the activity, since a repeat sync is the ordinary case.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_repeated_empty_answer_stays_answered() {
        let mut engine = engine_with_track("a1", bounds_at(46.0));
        let ids = vec!["a1".to_string()];

        engine.set_time_streams_flat(&ids, &[], &[0]);
        engine.set_time_streams_flat(&ids, &[], &[0]);
        engine.time_streams.pop(&"a1".to_string());

        assert_eq!(
            engine.get_activities_missing_time_streams(&ids),
            Vec::<String>::new()
        );
    }

    /// An activity that was never asked has no row at all, and that is still
    /// the missing case. The exemption is on a row that exists and says zero.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_with_no_row_is_missing() {
        let engine = engine_with_track("a1", bounds_at(46.0));
        let ids = vec!["a1".to_string()];

        assert_eq!(engine.get_activities_missing_time_streams(&ids), ids);
    }

    /// An activity with no track at all, an indoor ride, answers empty too.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_answer_without_a_track_is_answered() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity("a1".to_string(), Vec::new(), "VirtualRide".to_string())
            .ok();
        let ids = vec!["a1".to_string()];

        engine.set_time_streams_flat(&ids, &[], &[0]);
        engine.time_streams.pop(&"a1".to_string());

        assert_eq!(
            engine.get_activities_missing_time_streams(&ids),
            Vec::<String>::new()
        );
    }

    /// Scenario: the rows are deleted but the transaction has not committed,
    /// which is every instant between the deletes and the `COMMIT`, and the
    /// one a panic or a failed commit strands the engine in.
    ///
    /// Expected behaviour: the memory tiers still hold the activity, so a
    /// rollback leaves the two agreeing. They used to be emptied inside the
    /// transaction, and the engine is recovered from a poisoned lock rather
    /// than rebuilt, so the activity stayed on disk and gone from the feed for
    /// the rest of the session.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_row_deletes_leave_the_memory_tiers_alone() {
        let mut engine = engine_with_track("a1", bounds_at(47.0));

        engine.db.execute_batch("BEGIN IMMEDIATE").unwrap();
        engine.remove_activity_rows("a1").expect("rows deleted");

        assert!(
            engine.has_activity("a1"),
            "memory must still hold it while the transaction is open"
        );

        engine.db.execute_batch("ROLLBACK").unwrap();

        let rows: i64 = engine
            .db
            .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 1, "the rollback kept the row");
        assert!(
            engine.has_activity("a1"),
            "and memory agrees with it, which is the whole point"
        );
    }

    /// The other half: a removal that commits does empty them.
    #[test]
    fn a_committed_removal_empties_the_memory_tiers() {
        let mut engine = engine_with_track("a1", bounds_at(47.0));
        engine
            .set_activity_metrics(vec![ActivityMetrics {
                activity_id: "a1".to_string(),
                date: 1000,
                moving_time: 30,
                ..Default::default()
            }])
            .unwrap();
        assert!(engine.activity_metrics.contains_key("a1"));

        engine.remove_activity("a1").expect("removed");

        assert!(!engine.has_activity("a1"));
        assert_eq!(engine.activity_count(), 0);
        assert!(!engine.activity_metrics.contains_key("a1"));
        engine
            .set_activity_metrics_extended(vec![crate::FfiActivityMetrics::from(ActivityMetrics {
                activity_id: "a1".into(),
                ..Default::default()
            })])
            .expect("metrics written again");
        let rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM activity_metrics WHERE activity_id = 'a1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(rows, 1);
    }

    #[test]
    fn a_failed_removal_commit_keeps_the_prior_memory_generation() {
        let mut engine = engine_with_track("a1", bounds_at(47.0));
        engine
            .db
            .execute_batch(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at, visit_count)
             VALUES ('s1', 'auto', 'Section 1', 'Ride', '[]', 400.0, 0, 1,
                '2026-01-01T00:00:00Z', 1);
             INSERT INTO section_activities (section_id, activity_id, direction,
                start_index, end_index, distance_meters)
             VALUES ('s1', 'a1', 'same', 0, 2, 400.0)",
            )
            .unwrap();
        engine.load_sections().unwrap();
        assert_eq!(engine.sections[0].activity_ids, vec!["a1"]);
        engine.section_identity_reseed();
        engine.section_identity_persist();
        assert_eq!(engine.section_identity_visible_len(), 1);
        engine
            .db
            .execute(
                "INSERT INTO processed_activities (activity_id) VALUES ('a1')",
                [],
            )
            .unwrap();
        engine.processed_activity_ids.insert("a1".to_string());
        let identity = engine.section_identity_blob();
        engine.db.commit_hook(Some(|| true)).unwrap();

        assert!(engine.remove_activity("a1").is_err());

        assert!(engine.has_activity("a1"));
        assert!(engine.processed_activity_ids.contains("a1"));
        assert_eq!(engine.sections[0].activity_ids, vec!["a1"]);
        assert_eq!(engine.sections[0].visit_count, 1);
        assert_eq!(engine.section_identity_blob(), identity);
        let stored_identity: Vec<u8> = engine
            .db
            .query_row(
                "SELECT blob FROM identity_state WHERE key = ?",
                [super::super::sections::SECTION_IDENTITY_KEY],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(Some(stored_identity), identity);
        let rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM activities WHERE id = 'a1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(rows, 1);
        engine.db.commit_hook(Some(|| false)).unwrap();
        engine.remove_activity("a1").unwrap();
        assert!(!engine.has_activity("a1"));
    }

    fn track_of(engine: &mut PersistentEngine, id: &str) {
        let coords = vec![
            GpsPoint {
                latitude: 47.0,
                longitude: 8.0,
                elevation: None,
            },
            GpsPoint {
                latitude: 47.1,
                longitude: 8.1,
                elevation: None,
            },
        ];
        engine
            .add_activity(id.to_string(), coords, "Ride".to_string())
            .unwrap();
    }

    fn held_ids(engine: &PersistentEngine) -> Vec<String> {
        let mut stmt = engine
            .db
            .prepare("SELECT id FROM activities ORDER BY id")
            .unwrap();
        stmt.query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    }

    #[test]
    fn removing_an_activity_forgets_the_file_digest_that_made_it() {
        let engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute_batch(
                "INSERT INTO import_seen (sha256, outcome, activity_id, seen_at)
                 VALUES ('aa', 'stored', 'src-file-1', 0), ('bb', 'stored', 'src-file-2', 0)",
            )
            .unwrap();

        delete_activity_keyed_rows(&engine.db, "src-file-1", KeepAthleteRows::No).unwrap();

        let left: Vec<String> = engine
            .db
            .prepare("SELECT sha256 FROM import_seen")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(left, vec!["bb"]);
    }

    /// Scenario: a pace snapshot names the activity that moved it, and that
    /// activity is removed.
    ///
    /// Expected behaviour: the snapshot stays, with no activity named.
    #[test]
    fn removing_an_activity_keeps_the_pace_snapshot_it_moved_and_names_nobody() {
        let engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute_batch(
                "INSERT INTO pace_history (date, sport_type, critical_speed, window_days, activity_id)
                 VALUES (86400, 'Run', 4.0, 42, 'src-file-1'), (172800, 'Run', 4.1, 42, 'src-file-2')",
            )
            .unwrap();

        delete_activity_keyed_rows(&engine.db, "src-file-1", KeepAthleteRows::No).unwrap();

        let held: Vec<(i64, Option<String>)> = engine
            .db
            .prepare("SELECT date, activity_id FROM pace_history ORDER BY date")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(
            held,
            vec![(86400, None), (172800, Some("src-file-2".into()))]
        );
    }

    #[test]
    fn clearing_derived_keeps_rides_no_sync_refills() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in [
            "12345",
            "src-garmin-777",
            "src-fit-abc",
            "local-rec",
            "local-sent",
        ] {
            track_of(&mut engine, id);
        }
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        crate::persistence::ride_sources::link_intervals(&engine.db, "local-sent", "i99", 0)
            .unwrap();
        crate::persistence::ride_sources::record(
            &engine.db,
            "local-sent",
            crate::persistence::SourceKind::Phone,
            "",
            "sent",
            1,
        )
        .unwrap();

        let cleared = engine.clear_derived().unwrap();

        assert_eq!(
            held_ids(&engine),
            vec!["local-rec", "local-sent", "src-fit-abc", "src-garmin-777"]
        );
        assert_eq!(cleared.activities_removed, 1);
        assert_eq!(cleared.activities_kept, 4);
        for id in ["local-rec", "local-sent", "src-fit-abc", "src-garmin-777"] {
            let tracks: i64 = engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM gps_tracks WHERE activity_id = ?1",
                    [id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(tracks, 1, "{id} lost its track");
        }
    }

    fn keep_recording_original(engine: &PersistentEngine, key: &str, bytes: &[u8]) {
        crate::persistence::originals::keep_original(
            &engine.db,
            key,
            crate::persistence::SourceKind::Phone,
            "fit",
            bytes,
            1,
        )
        .unwrap();
    }

    fn recording_original_holder(engine: &PersistentEngine, bytes: &[u8]) -> Vec<String> {
        let mut stmt = engine
            .db
            .prepare("SELECT activity_id, source FROM ride_originals ORDER BY activity_id")
            .unwrap();
        let rows: Vec<(String, String)> = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        rows.into_iter()
            .filter(|(id, source)| {
                source == "phone"
                    && crate::persistence::originals::original_of(&engine.db, id)
                        .unwrap()
                        .as_deref()
                        == Some(bytes)
            })
            .map(|(id, _)| id)
            .collect()
    }

    /// Scenario: a row the sync refills holds the only copy of a phone
    /// recording's file, kept under the recording source.
    ///
    /// Expected behaviour: a derived clear keeps the row and its original.
    #[test]
    fn clearing_derived_keeps_a_row_holding_a_recording_original() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        track_of(&mut engine, "12345");
        track_of(&mut engine, "67890");
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        keep_recording_original(&engine, "12345", b"phone fit");

        engine.clear_derived().unwrap();

        assert_eq!(held_ids(&engine), vec!["12345"]);
        assert_eq!(
            recording_original_holder(&engine, b"phone fit"),
            vec!["12345"]
        );
    }

    /// Scenario: the sync stored the server's copy of a phone recording first,
    /// then the upload answer settled the recording against it.
    ///
    /// Expected behaviour: the surviving row holds the recording's original,
    /// and a derived clear keeps both.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_upload_settled_against_the_synced_copy_keeps_the_recordings_original() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        track_of(&mut engine, "local-recording-r1");
        track_of(&mut engine, "i900");
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        keep_recording_original(&engine, "local-recording-r1", b"phone fit");

        assert!(engine.record_upload("local-recording-r1", "i900").unwrap());

        assert_eq!(held_ids(&engine), vec!["i900"]);
        assert_eq!(
            recording_original_holder(&engine, b"phone fit"),
            vec!["i900"]
        );
        engine.clear_derived().unwrap();
        assert_eq!(held_ids(&engine), vec!["i900"]);
        assert_eq!(
            recording_original_holder(&engine, b"phone fit"),
            vec!["i900"]
        );
    }

    /// Expected behaviour: a survivor that holds an original of its own keeps
    /// it, and the dropped row's recording original is not written over it.
    #[test]
    fn a_rekey_does_not_replace_the_survivors_own_original() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        track_of(&mut engine, "local-recording-r1");
        track_of(&mut engine, "i900");
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        keep_recording_original(&engine, "local-recording-r1", b"phone fit");
        crate::persistence::originals::keep_original(
            &engine.db,
            "i900",
            crate::persistence::SourceKind::Files,
            "fit",
            b"own",
            1,
        )
        .unwrap();

        assert!(engine.record_upload("local-recording-r1", "i900").unwrap());

        assert_eq!(
            crate::persistence::originals::original_of(&engine.db, "i900").unwrap(),
            Some(b"own".to_vec())
        );
    }

    /// Scenario: a recording's row is absorbed into the server's copy, which
    /// is the row that remains.
    ///
    /// Expected behaviour: the dropped row's recording original moves to the
    /// surviving row, and a derived clear keeps it.
    #[test]
    fn absorbing_the_server_copy_keeps_the_recordings_original() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        track_of(&mut engine, "local-recording-r1");
        track_of(&mut engine, "i900");
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        keep_recording_original(&engine, "i900", b"phone fit");

        assert!(
            engine
                .absorb_server_copy("local-recording-r1", "i900", "i900", None)
                .unwrap()
        );

        assert_eq!(held_ids(&engine), vec!["local-recording-r1"]);
        assert_eq!(
            recording_original_holder(&engine, b"phone fit"),
            vec!["local-recording-r1"]
        );
    }

    fn watch_sets(engine: &PersistentEngine, id: &str) {
        let sets: Vec<crate::fit::FitExerciseSet> = (0..3)
            .map(|order| crate::fit::FitExerciseSet {
                set_order: order,
                exercise_category: 0,
                exercise_name: Some(1),
                set_type: 0,
                repetitions: Some(8),
                weight_kg: Some(40.0),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
            })
            .collect();
        engine.store_exercise_sets(id, &sets).unwrap();
    }

    fn correct_set(engine: &PersistentEngine, id: &str, order: u32) {
        crate::persistence::exercise_corrections::correct(&engine.db, id, &[order], 28, Some(3))
            .unwrap();
    }

    fn hides_of(engine: &PersistentEngine) -> Vec<(String, i64)> {
        let mut stmt = engine
            .db
            .prepare("SELECT activity_id, hidden_at FROM heatmap_hidden_activities ORDER BY 1")
            .unwrap();
        stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    }

    fn correction_keys(engine: &PersistentEngine) -> Vec<String> {
        let mut stmt = engine
            .db
            .prepare("SELECT activity_id FROM exercise_set_corrections ORDER BY 1")
            .unwrap();
        stmt.query_map([], |row| row.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    }

    fn set_zero(engine: &PersistentEngine, id: &str) -> (u16, Option<u16>) {
        let sets = engine.get_exercise_sets(id).unwrap();
        (sets[0].exercise_category, sets[0].exercise_name)
    }

    /// Scenario: a phone recording was hidden from the heatmap and has a
    /// corrected set; the upload settles it onto the synced copy.
    ///
    /// Expected behaviour: the synced copy is hidden and holds the chosen
    /// exercise, and no row of either table names the old key.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_upload_settled_onto_the_synced_copy_carries_the_hide_and_the_correction() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        track_of(&mut engine, "local-recording-r1");
        track_of(&mut engine, "i900");
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        watch_sets(&engine, "local-recording-r1");
        correct_set(&engine, "local-recording-r1", 0);
        engine
            .set_heatmap_hidden("local-recording-r1", true)
            .unwrap();
        watch_sets(&engine, "i900");

        assert!(engine.record_upload("local-recording-r1", "i900").unwrap());

        let hidden: Vec<String> = hides_of(&engine).into_iter().map(|h| h.0).collect();
        assert_eq!(hidden, vec!["i900"]);
        assert!(engine.heatmap_hidden.contains("i900"));
        assert!(!engine.heatmap_hidden.contains("local-recording-r1"));
        assert_eq!(correction_keys(&engine), vec!["i900"]);
        assert_eq!(set_zero(&engine, "i900"), (28, Some(3)));
    }

    /// Scenario: the same pair settled the other way, the phone row kept and
    /// the synced copy absorbed.
    ///
    /// Expected behaviour: the copy's hide and correction are on the kept row.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn absorbing_the_server_copy_carries_its_hide_and_its_correction() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        track_of(&mut engine, "local-recording-r1");
        track_of(&mut engine, "i900");
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        watch_sets(&engine, "i900");
        correct_set(&engine, "i900", 0);
        engine.set_heatmap_hidden("i900", true).unwrap();
        watch_sets(&engine, "local-recording-r1");

        assert!(
            engine
                .absorb_server_copy("local-recording-r1", "i900", "i900", None)
                .unwrap()
        );

        let hidden: Vec<String> = hides_of(&engine).into_iter().map(|h| h.0).collect();
        assert_eq!(hidden, vec!["local-recording-r1"]);
        assert_eq!(correction_keys(&engine), vec!["local-recording-r1"]);
        assert_eq!(set_zero(&engine, "local-recording-r1"), (28, Some(3)));
    }

    /// Expected behaviour: with both rows hidden one hide remains, with the
    /// earlier time, and the staying row's own correction of a set stands.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn two_hidden_rows_settle_to_one_hide_with_the_earlier_time() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        track_of(&mut engine, "local-recording-r1");
        track_of(&mut engine, "i900");
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        engine
            .db
            .execute_batch(
                "INSERT INTO heatmap_hidden_activities VALUES ('local-recording-r1', 100);
                 INSERT INTO heatmap_hidden_activities VALUES ('i900', 200);",
            )
            .unwrap();
        engine.load_heatmap_hidden().unwrap();
        watch_sets(&engine, "local-recording-r1");
        watch_sets(&engine, "i900");
        correct_set(&engine, "local-recording-r1", 0);
        crate::persistence::exercise_corrections::correct(&engine.db, "i900", &[0], 23, Some(2))
            .unwrap();

        assert!(engine.record_upload("local-recording-r1", "i900").unwrap());

        assert_eq!(hides_of(&engine), vec![("i900".to_string(), 100)]);
        assert_eq!(correction_keys(&engine), vec!["i900"]);
        assert_eq!(set_zero(&engine, "i900"), (23, Some(2)));
    }

    /// Expected behaviour: a move from a key that holds nothing changes nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn moving_again_from_a_key_holding_nothing_changes_nothing() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        track_of(&mut engine, "i900");
        engine.set_heatmap_hidden("i900", true).unwrap();
        let before = hides_of(&engine);

        crate::persistence::ride_rows::move_athlete_rows(
            &mut engine,
            "local-recording-r1",
            "i900",
            Some("i900"),
        )
        .unwrap();

        assert_eq!(hides_of(&engine), before);
        assert!(engine.heatmap_hidden.contains("i900"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn clearing_derived_activities_drops_their_metrics_from_memory() {
        let mut engine = engine_with_track("a1", bounds_at(47.0));
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
        engine
            .set_activity_metrics(vec![ActivityMetrics {
                activity_id: "a1".to_string(),
                ..Default::default()
            }])
            .unwrap();

        engine.clear_derived().unwrap();

        assert!(!engine.activity_metrics.contains_key("a1"));
    }

    #[test]
    fn a_clear_removes_the_evidence_row_in_its_own_commit() {
        let mut engine = engine_with_track("a1", bounds_at(47.0));
        engine
            .db
            .execute_batch(
                "INSERT INTO evidence_cache (id, config_digest, folded_ids, cache, updated_at) VALUES (1, 'd', x'00', x'00', 0);
                 CREATE TRIGGER keep_evidence BEFORE DELETE ON evidence_cache
                 BEGIN SELECT RAISE(FAIL, 'cannot delete'); END",
            )
            .unwrap();

        assert!(engine.clear().is_err());

        assert_eq!(held_ids(&engine), vec!["a1"]);
    }

    #[test]
    fn a_derived_clear_resets_memory_before_its_reloads_can_fail() {
        let mut engine = engine_with_track("a1", bounds_at(47.0));
        engine
            .db
            .execute_batch("ALTER TABLE signatures RENAME COLUMN start_point_lat TO moved_lat")
            .unwrap();
        engine.set_groups_dirty(false);
        engine.sections_dirty = false;

        assert!(engine.clear_derived().is_err());

        assert!(engine.groups_dirty);
        assert!(engine.sections_dirty);
    }

    #[test]
    fn a_failed_clear_keeps_the_prior_database_and_memory_generation() {
        let mut engine = engine_with_track("a1", bounds_at(47.0));
        engine
            .db
            .execute_batch(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('r1', 'a1', '[\"a1\"]', 'Ride');
             CREATE TRIGGER fail_clear BEFORE DELETE ON activities
             BEGIN SELECT RAISE(FAIL, 'cannot clear'); END",
            )
            .unwrap();
        assert!(crate::persistence::routes::pooled::group_by_id(&engine.db, "r1").is_some());

        assert!(engine.clear().is_err());

        let groups: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM route_groups WHERE id = 'r1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(groups, 1);
        assert!(engine.has_activity("a1"));
        assert!(crate::persistence::routes::pooled::group_by_id(&engine.db, "r1").is_some());

        engine.db.execute_batch("DROP TRIGGER fail_clear").unwrap();
        engine.db.commit_hook(Some(|| true)).unwrap();
        assert!(engine.clear().is_err());
        let groups: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM route_groups WHERE id = 'r1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(groups, 1);
        assert!(engine.has_activity("a1"));

        engine.db.commit_hook(Some(|| false)).unwrap();
        engine.clear().unwrap();
        assert!(!engine.has_activity("a1"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn clear_forgets_every_remembered_garmin_check() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine.set_setting("garmin_check.a1", "{}").unwrap();
        engine.set_setting("garmin_check.a2", "{}").unwrap();

        engine.clear().unwrap();

        for key in ["garmin_check.a1", "garmin_check.a2"] {
            assert_eq!(
                engine.get_setting(key).unwrap(),
                None,
                "{key} survived the wipe"
            );
        }
    }

    #[test]
    fn clear_forgets_garmin_pull_state() {
        use crate::persistence::library_sources::{FfiSourceKind, add, cursor_get, cursor_set};
        let mut engine = PersistentEngine::in_memory().unwrap();
        add(&engine.db, FfiSourceKind::Garmin, None, None, 1).unwrap();
        for key in crate::net::garmin::pull::SETTING_KEYS {
            cursor_set(&engine.db, FfiSourceKind::Garmin, key, "1", 1).unwrap();
        }

        engine.clear().unwrap();

        for key in crate::net::garmin::pull::SETTING_KEYS {
            assert_eq!(
                cursor_get(&engine.db, FfiSourceKind::Garmin, key).unwrap(),
                None,
                "{key} survived the wipe"
            );
        }
    }

    fn bounds_at(lat: f64) -> Bounds {
        Bounds {
            min_lat: lat,
            max_lat: lat + 0.1,
            min_lng: 7.0,
            max_lng: 7.1,
        }
    }

    /// A tile on athlete A's ground in Lausanne, as the pass would have saved it.
    fn lausanne_tile(tiles: &std::path::Path) -> std::path::PathBuf {
        let z = 12;
        let x = crate::heatmap::raster::lon_to_tile_x(6.63, z).floor() as u32;
        let y = crate::heatmap::raster::lat_to_tile_y(46.52, z).floor() as u32;
        crate::heatmap::raster::save_tile(tiles, z, x, y, b"A's heat").expect("tile written");
        tiles
            .join(z.to_string())
            .join(x.to_string())
            .join(format!("{y}.png"))
    }

    /// Athlete B's first ride, all of it in Melbourne.
    fn melbourne_ride() -> Vec<GpsPoint> {
        (0..20)
            .map(|i| GpsPoint::new(-37.81 + f64::from(i) * 0.001, 144.96 + f64::from(i) * 0.001))
            .collect()
    }

    /// Store B's ride in the global engine and run one tile pass over it,
    /// answering how many tiles it drew. The pass slot is process-wide, so a
    /// pass another test left running is waited out rather than read as a
    /// refusal.
    fn sync_melbourne_and_draw() -> u32 {
        crate::persistence::with_persistent_engine(|e| {
            e.add_activity("b1".into(), melbourne_ride(), "Ride".into())
                .expect("B's ride stored")
        })
        .expect("engine");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
        loop {
            let handle =
                crate::persistence::with_persistent_engine(|e| e.generate_tiles_background())
                    .expect("engine");
            if let Some(handle) = handle {
                return handle.recv_blocking().expect("the pass answers");
            }
            assert!(
                std::time::Instant::now() < deadline,
                "no tile pass could start"
            );
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    /// A library whose ids and interval bodies carry `marker`, large enough to
    /// spread over many pages of the file.
    fn seed_marked_library(marker: &str) {
        crate::persistence::with_persistent_engine(|e| {
            for i in 0..50 {
                let id = format!("{marker}-{i}");
                e.add_activity(id.clone(), ride_points(), "Ride".into())
                    .expect("activity stored");
                let body = format!("{{\"note\":\"{}\"}}", marker.repeat(200));
                e.set_interval_body(&id, &body)
                    .expect("interval body stored");
            }
        })
        .expect("engine");
    }

    fn file_holds(path: &std::path::Path, marker: &str) -> bool {
        let bytes = std::fs::read(path).unwrap_or_default();
        bytes
            .windows(marker.len())
            .any(|window| window == marker.as_bytes())
    }

    /// Scenario: athlete A signs out on a shared device. The wipe deletes
    /// every row, but a DELETE only moves the pages to the freelist, and the
    /// pages, plus the log frames that wrote them, still hold A's interval
    /// bodies and activity ids, readable from a backup copy of the file.
    ///
    /// Expected behaviour: after the wipe neither the database nor its log
    /// holds a byte of A's library, the file keeps no free pages, and the log
    /// is empty or gone. An idle pooled reader is parked at the time, which is
    /// the state the app is in whenever a screen has read.
    #[test]
    fn a_wipe_leaves_no_byte_of_the_previous_library_in_the_file() {
        let _guard = crate::test_globals::serial_global_state();
        let tmp = crate::test_globals::init_global_engine("wipe-bytes.db");
        let db = tmp.path().join("wipe-bytes.db");
        let wal = tmp.path().join("wipe-bytes.db-wal");
        let marker = "QUOKKA-LEDGER-7731";
        seed_marked_library(marker);
        assert!(
            crate::persistence::read_pool::with_read_conn(|_| ()).is_some(),
            "a pooled reader is parked"
        );
        assert!(
            file_holds(&db, marker) || file_holds(&wal, marker),
            "the seed never reached the file, so the check proves nothing"
        );

        crate::persistence::clear_all_background(None)
            .wait()
            .expect("the wipe");

        let (free, mode): (i64, String) =
            crate::persistence::with_persistent_engine(|e| -> SqlResult<_> {
                let free: i64 =
                    e.db.query_row("PRAGMA freelist_count", [], |row| row.get(0))?;
                let mode: String =
                    e.db.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
                Ok((free, mode))
            })
            .expect("engine")
            .expect("pragmas");
        let wal_len = std::fs::metadata(&wal).map(|m| m.len()).unwrap_or(0);
        let db_held = file_holds(&db, marker);
        let wal_held = file_holds(&wal, marker);
        crate::persistence::clear_persistent_engine();

        assert!(!db_held, "the database file still holds A's library");
        assert!(!wal_held, "the log still holds A's library");
        assert_eq!(free, 0, "the wipe left free pages in the file");
        assert_eq!(wal_len, 0, "the log was not reset after the wipe");
        assert_eq!(mode, "wal", "the rebuilt file left WAL mode");
    }

    /// Scenario: athlete A rode in Lausanne with the heatmap on. B signs in on
    /// the same device, accepts "Continue and delete" and syncs rides that are
    /// all in Melbourne. The wipe only marked the set dirty, and a dirty pass
    /// draws the tiles that are missing and removes none, so it never visits
    /// Lausanne and A's heat stayed on disk for B's map to serve.
    ///
    /// Expected behaviour: the wipe removes the whole set, so after it and B's
    /// first pass nothing of A's is left, and B's own ground is drawn.
    #[test]
    fn a_wipe_removes_the_previous_library_tiles() {
        let _guard = crate::test_globals::serial_global_state();
        let tmp = crate::test_globals::init_global_engine("wipe.db");
        let tiles = tmp.path().join("tiles");
        crate::persistence::with_persistent_engine(|e| {
            e.set_heatmap_tiles_path(tiles.to_string_lossy().into_owned())
        })
        .expect("engine");
        let a_tile = lausanne_tile(&tiles);

        crate::persistence::clear_all_background(None)
            .wait()
            .expect("the wipe");
        let drawn = sync_melbourne_and_draw();

        crate::persistence::with_persistent_engine(|e| e.clear_heatmap_tiles_path());
        assert!(drawn > 0, "B's pass drew nothing, so it proves nothing");
        assert!(
            !a_tile.exists(),
            "athlete A's Lausanne tile outlived the wipe"
        );
    }

    /// Scenario: the login screen wipes with the engine freshly opened, and
    /// the tiles path is set only once the heatmap turns on after sign-in, so
    /// the engine doing the wipe has no path of its own. The tiles are still
    /// on disk where the app always keeps them, and the map serves whatever
    /// file it finds there once B turns the heatmap on.
    ///
    /// Expected behaviour: the wipe removes the set in the directory it was
    /// handed, and leaves it marked so B's first pass draws the whole set.
    #[test]
    fn a_login_screen_wipe_removes_the_tiles_with_no_path_set() {
        let _guard = crate::test_globals::serial_global_state();
        let tmp = crate::test_globals::init_global_engine("login-wipe.db");
        let tiles = tmp.path().join("tiles");
        let a_tile = lausanne_tile(&tiles);
        assert!(
            crate::persistence::with_persistent_engine(|e| e.heatmap_tiles_path().is_none())
                .expect("engine"),
            "the engine has a tiles path, so this is not the login screen's wipe"
        );

        crate::persistence::clear_all_background(Some(tiles.to_string_lossy().into_owned()))
            .wait()
            .expect("the wipe");

        assert!(
            !a_tile.exists(),
            "athlete A's Lausanne tile outlived the wipe"
        );
        assert!(
            tiles.join(crate::persistence::tiles::DIRTY_MARKER).exists(),
            "the emptied set is not marked owed a draw"
        );
    }

    /// Puts a directory's permissions back when dropped, so a test that
    /// locked one leaves a temp directory its cleanup can remove.
    struct Unlock(std::path::PathBuf, u32);

    impl Drop for Unlock {
        fn drop(&mut self) {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.0, std::fs::Permissions::from_mode(self.1));
        }
    }

    /// Lock `dir` to `mode`, and refuse when the process can write into it
    /// anyway, since a privileged run cannot stage the failure at all.
    fn lock_dir(dir: &std::path::Path, mode: u32) -> Unlock {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(mode)).expect("chmod");
        let unlock = Unlock(dir.to_path_buf(), 0o755);
        assert!(
            std::fs::write(dir.join("probe"), b"").is_err(),
            "this process ignores directory permissions, so no failure can be staged"
        );
        unlock
    }

    /// Scenario: a zoom directory of athlete A's tiles cannot be removed during
    /// B's sign-in wipe. The wipe ignored the error, reported success, and the
    /// account change went ahead with A's tiles still on disk for B's map.
    ///
    /// Expected behaviour: the wipe fails, so the transition does not complete,
    /// and it still removed every tile it could.
    #[cfg(unix)]
    #[test]
    fn a_wipe_that_cannot_delete_a_tile_reports_failure() {
        let _guard = crate::test_globals::serial_global_state();
        let tmp = crate::test_globals::init_global_engine("stuck-wipe.db");
        let tiles = tmp.path().join("tiles");
        let a_tile = lausanne_tile(&tiles);
        crate::heatmap::raster::save_tile(&tiles, 11, 1, 1, b"A's heat").expect("tile written");
        let other = tiles.join("11").join("1").join("1.png");
        let _unlock = lock_dir(a_tile.parent().expect("column"), 0o555);

        let outcome =
            crate::persistence::clear_all_background(Some(tiles.to_string_lossy().into_owned()))
                .wait();

        assert!(
            outcome.is_err(),
            "the wipe reported success with A's tile still on disk"
        );
        assert!(a_tile.exists(), "the staged failure did not hold");
        assert!(
            !other.exists(),
            "one stuck zoom stopped the rest being removed"
        );
        assert!(
            tiles.join(crate::persistence::tiles::DIRTY_MARKER).exists(),
            "what was emptied is not marked owed a draw"
        );
    }

    /// Scenario: a zoom directory of tiles cannot be removed when the athlete
    /// taps Clear cache or turns the heatmap off. The clear logged it and
    /// answered as though the set was empty, so the settings screen said the
    /// cache was cleared with the heat still on disk.
    ///
    /// Expected behaviour: the clear fails, and it still removed every tile it
    /// could and marked the set owed a draw.
    #[cfg(unix)]
    #[test]
    fn a_clear_that_cannot_delete_a_tile_reports_failure() {
        let _guard = crate::test_globals::serial_global_state();
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let tiles = tmp.path().join("tiles");
        let stuck = lausanne_tile(&tiles);
        crate::heatmap::raster::save_tile(&tiles, 11, 1, 1, b"heat").expect("tile written");
        let other = tiles.join("11").join("1").join("1.png");
        let _unlock = lock_dir(stuck.parent().expect("column"), 0o555);

        let outcome = crate::persistence::tiles::clear_tile_set(&tiles);

        assert!(
            outcome.is_err(),
            "the clear reported success with a tile still on disk"
        );
        assert!(stuck.exists(), "the staged failure did not hold");
        assert!(
            !other.exists(),
            "one stuck zoom stopped the rest being removed"
        );
        assert!(
            tiles.join(crate::persistence::tiles::DIRTY_MARKER).exists(),
            "what was emptied is not marked owed a draw"
        );
    }

    /// Scenario: an upgrade changes the tile format and one zoom directory of
    /// old-format tiles cannot be removed. The version file was stamped
    /// current anyway, so the next launch saw a current set and served the
    /// old tiles for good.
    ///
    /// Expected behaviour: the version file stays stale while the clear fails,
    /// so the next launch retries, and stamps it once the clear succeeds.
    #[cfg(unix)]
    #[test]
    fn a_failed_format_clear_leaves_the_version_unstamped_until_a_retry_succeeds() {
        let _guard = crate::test_globals::serial_global_state();
        let tmp = crate::test_globals::init_global_engine("stale-format.db");
        let tiles = tmp.path().join("tiles");
        let stuck = lausanne_tile(&tiles);
        std::fs::write(tiles.join("version.txt"), "0").expect("old version written");
        let path = tiles.to_string_lossy().into_owned();
        let read_version =
            || std::fs::read_to_string(tiles.join("version.txt")).unwrap_or_default();

        let unlock = lock_dir(stuck.parent().expect("column"), 0o555);
        crate::persistence::with_persistent_engine(|e| e.set_heatmap_tiles_path(path.clone()))
            .expect("engine");
        assert!(stuck.exists(), "the staged failure did not hold");
        assert_ne!(
            read_version().trim(),
            crate::persistence::tiles::TILE_FORMAT_VERSION,
            "the version was stamped current with old-format tiles still on disk"
        );

        drop(unlock);
        crate::persistence::with_persistent_engine(|e| e.set_heatmap_tiles_path(path.clone()))
            .expect("engine");
        crate::persistence::with_persistent_engine(|e| e.clear_heatmap_tiles_path());
        assert!(!stuck.exists(), "the retry did not clear the old tile");
        assert_eq!(
            read_version().trim(),
            crate::persistence::tiles::TILE_FORMAT_VERSION,
            "the version was not stamped after a successful clear"
        );
    }

    /// Scenario: the tiles directory cannot be listed, so Clear cache removed
    /// nothing and reported nothing wrong.
    ///
    /// Expected behaviour: the clear fails rather than reading an unlisted set
    /// as an empty one.
    #[cfg(unix)]
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_clear_that_cannot_list_the_tiles_reports_failure() {
        let _guard = crate::test_globals::serial_global_state();
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let tiles = tmp.path().join("tiles");
        let tile = lausanne_tile(&tiles);
        let _unlock = lock_dir(&tiles, 0o100);

        let outcome = crate::persistence::tiles::clear_tile_set(&tiles);

        drop(_unlock);
        assert!(
            outcome.is_err(),
            "the clear reported success over a set it could not list"
        );
        assert!(tile.exists(), "the staged failure did not hold");
    }

    /// Scenario: the tiles directory cannot be listed, so the wipe removed
    /// nothing and said nothing.
    ///
    /// Expected behaviour: the wipe fails rather than reading an unlisted set
    /// as an empty one.
    #[cfg(unix)]
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_wipe_that_cannot_list_the_tiles_reports_failure() {
        let _guard = crate::test_globals::serial_global_state();
        let tmp = crate::test_globals::init_global_engine("unlisted-wipe.db");
        let tiles = tmp.path().join("tiles");
        let a_tile = lausanne_tile(&tiles);
        let _unlock = lock_dir(&tiles, 0o100);

        let outcome =
            crate::persistence::clear_all_background(Some(tiles.to_string_lossy().into_owned()))
                .wait();

        drop(_unlock);
        assert!(
            outcome.is_err(),
            "the wipe reported success over a set it could not list"
        );
        assert!(a_tile.exists(), "the staged failure did not hold");
    }

    /// Scenario: `remove_activity` swept the removed activity's tiles inline,
    /// under the engine write lock. A 40 km bounding box at z17 is about 10,000
    /// tiles with two `path.exists()` each, and a census reconcile calls this
    /// once per activity the athlete deleted upstream, inside one hold.
    ///
    /// Expected behaviour: the removal answers with the bounds and sweeps
    /// nothing, so a caller removing many hands one set to one detached thread
    /// rather than spawning a thread apiece, each overwriting the cancel token
    /// of the one before it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_deferred_removal_hands_back_its_bounds_and_sweeps_nothing() {
        let mut engine = engine_with_track("gone", bounds_at(46.0));

        let swept = engine
            .remove_departed_activity("gone")
            .expect("the removal succeeds");

        assert_eq!(
            swept.map(|b| b.min_lat),
            Some(46.0),
            "the caller gets the ground to sweep"
        );
        assert!(
            !engine.activity_metadata.contains_key("gone"),
            "and the rows are gone all the same"
        );
    }

    /// An activity with no stored bounds owes no sweep, so the caller is handed
    /// nothing rather than a rectangle at the origin, which at z17 is a walk of
    /// the Gulf of Guinea.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_removal_with_no_bounds_owes_no_sweep() {
        let mut engine = engine_with_track("gone", bounds_at(46.0));
        engine.activity_metadata.remove("gone");

        assert!(engine.remove_departed_activity("gone").unwrap().is_none());
    }

    /// Scenario: an activity leaves intervals.icu. The server's curves were
    /// drawn with it, and nothing else tells the curve sweep they changed.
    ///
    /// Expected behaviour: the removal stamps its sport for the sweep, and a
    /// clear takes the stamp with the library it described.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_departed_activity_stamps_its_sport_for_the_curve_sweep() {
        let mut engine = engine_with_track("gone", bounds_at(46.0));
        assert!(engine.try_curve_removals_by_sport().unwrap().is_empty());

        engine.remove_departed_activity("gone").unwrap();

        let stamps = engine.try_curve_removals_by_sport().unwrap();
        assert_eq!(stamps.len(), 1);
        assert_eq!(stamps[0].0, "Ride");
        assert!(stamps[0].1.is_some_and(|at| at > 1_700_000_000));

        engine.clear().unwrap();
        assert!(engine.try_curve_removals_by_sport().unwrap().is_empty());
    }

    /// A body stored without a metrics row or a track still names its sport,
    /// so its departure refetches that family's curves.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_departed_body_with_no_metrics_row_stamps_its_type() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .upsert_activity_bodies(&[(
                "body-only".to_string(),
                1_700_000_000,
                r#"{"id":"body-only","type":"Run"}"#.to_string(),
            )])
            .unwrap();

        engine.remove_departed_activity("body-only").unwrap();

        let stamps = engine.try_curve_removals_by_sport().unwrap();
        assert_eq!(stamps.len(), 1);
        assert_eq!(stamps[0].0, "Run");
    }

    /// A departure kept for a section leaves a marker beside its stamp, and
    /// both describe the library a clear takes.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_clear_takes_a_kept_departures_marker() {
        let mut engine = engine_with_track("gone", bounds_at(46.0));
        stamp_kept_departure(&engine.db, "gone").unwrap();
        let settings = |engine: &PersistentEngine| -> i64 {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM settings
                     WHERE substr(key, 1, length(?1)) = ?1 OR substr(key, 1, length(?2)) = ?2",
                    params![
                        crate::persistence::settings_keys::CURVE_REMOVED_AT_PREFIX,
                        crate::persistence::settings_keys::CURVE_DEPARTED_PREFIX
                    ],
                    |row| row.get(0),
                )
                .unwrap()
        };
        assert_eq!(settings(&engine), 2);

        engine.clear().unwrap();

        assert_eq!(settings(&engine), 0);
    }

    /// The stamp is written in the removal's own transaction, so a removal
    /// that does not commit leaves the sweep nothing to act on.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_departed_removal_that_fails_stamps_nothing() {
        let mut engine = engine_with_track("gone", bounds_at(46.0));
        engine
            .db
            .execute_batch(
                "CREATE TEMP TRIGGER refuse_removal BEFORE DELETE ON activities
                 BEGIN SELECT RAISE(ABORT, 'refused'); END;",
            )
            .unwrap();

        assert!(engine.remove_departed_activity("gone").is_err());

        assert!(engine.has_activity("gone"));
        assert!(engine.try_curve_removals_by_sport().unwrap().is_empty());
    }

    /// Nothing to sweep spawns nothing: a reconcile that removed only
    /// activities with no track must not start a thread to do nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_sweep_starts_nothing() {
        let mut engine = engine_with_track("kept", bounds_at(46.0));
        engine.heatmap_tiles_path = None;

        engine.sweep_tiles_for(Vec::new(), "nothing");
        engine.sweep_tiles_for(vec![bounds_at(46.0)], "no path configured");
    }

    /// Scenario: a sync re-ingests activities it already holds, which is most
    /// of what a sync does, and `add_activities_batch` sweeps the heatmap tiles
    /// of every activity it stored.
    ///
    /// Expected behaviour: only the activities whose ground actually moved owe
    /// a sweep. The batch already decides this for the processed set, and the
    /// comment there says a verbatim re-ingest "is NOT a mutation and must stay
    /// idempotent". The tile sweep did not ask: it walked the full rectangle of
    /// every stored activity at every zoom, deleting tiles that were correct,
    /// and then marked the whole set dirty for a redraw nobody needed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn only_new_and_mutated_activities_owe_a_tile_sweep() {
        let batch = vec![
            ("fresh".to_string(), track_at(46.0), "Ride".to_string()),
            ("changed".to_string(), track_at(47.0), "Ride".to_string()),
            ("same".to_string(), track_at(48.0), "Ride".to_string()),
        ];
        let known: HashSet<String> = ["changed".to_string(), "same".to_string()].into();
        let before: HashMap<String, SweepGround> =
            [("changed".to_string(), SweepGround::Track(track_at(47.5)))].into();

        let owed = ground_needing_tile_sweep(&batch, &known, &before);

        assert_eq!(
            owed,
            vec![
                SweepGround::Track(track_at(46.0)),
                SweepGround::Track(track_at(47.0)),
                SweepGround::Track(track_at(47.5)),
            ],
            "the unchanged re-ingest was swept, or the changed one's old ground was not"
        );
    }

    /// Expected behaviour: a batch of nothing but verbatim re-ingests owes no
    /// sweep at all, so no thread is spawned and the tile set is not marked
    /// dirty. That is the case a routine sync is mostly made of.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_batch_of_verbatim_re_ingests_owes_no_sweep() {
        let batch = vec![
            ("a".to_string(), track_at(46.0), "Ride".to_string()),
            ("b".to_string(), track_at(47.0), "Ride".to_string()),
        ];
        let known: HashSet<String> = ["a".to_string(), "b".to_string()].into();

        assert!(ground_needing_tile_sweep(&batch, &known, &HashMap::new()).is_empty());
    }

    /// Expected behaviour: a first sync, where the catalogue is empty, still
    /// sweeps everything. The narrowing must not read as "never sweep".
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_first_sync_sweeps_every_activity_it_stored() {
        let batch = vec![
            ("a".to_string(), track_at(46.0), "Ride".to_string()),
            ("b".to_string(), track_at(47.0), "Ride".to_string()),
        ];

        assert_eq!(
            ground_needing_tile_sweep(&batch, &HashSet::new(), &HashMap::new()).len(),
            2
        );
    }

    fn track_at(lat: f64) -> Vec<GpsPoint> {
        vec![GpsPoint::new(lat, 7.0), GpsPoint::new(lat + 0.01, 7.01)]
    }

    fn engine_with_activity_in_sections(sections: usize) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let coords = vec![
            GpsPoint {
                latitude: 46.2,
                longitude: 7.3,
                elevation: None,
            },
            GpsPoint {
                latitude: 46.21,
                longitude: 7.31,
                elevation: None,
            },
        ];
        engine
            .add_activity("a1".to_string(), coords, "Ride".to_string())
            .unwrap();
        for s in 0..sections {
            let sid = format!("s{s}");
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?, 'auto', ?, 'Ride', '[]', 3000.0, 0, 1, '2026-01-01T00:00:00Z',
                        46.2, 46.21, 7.3, 7.31)",
                    params![sid, format!("Section {s}")],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, lap_time, lap_pace)
                     VALUES (?, 'a1', 'same', 0, 100, 3000.0, 600.0, 5.0)",
                    params![sid],
                )
                .unwrap();
        }
        engine
    }

    /// Scenario: ranking wants the tracks of the few activities that have
    /// passes, and the library holds many that do not.
    ///
    /// Expected behaviour: the walk hands over only what was asked for, and
    /// never pays the blob read or the decode for the rest.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_track_walk_decodes_only_the_ids_it_was_asked_for() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let coords = vec![
            GpsPoint {
                latitude: 46.2,
                longitude: 7.3,
                elevation: None,
            },
            GpsPoint {
                latitude: 46.21,
                longitude: 7.31,
                elevation: None,
            },
        ];
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(id.to_string(), coords.clone(), "Ride".to_string())
                .unwrap();
        }

        let wanted: HashSet<&str> = ["a2"].into_iter().collect();
        let mut seen: Vec<(String, usize)> = Vec::new();
        let walk = engine.for_each_track(&wanted, |id, pts| seen.push((id.to_string(), pts.len())));

        assert_eq!(seen, vec![("a2".to_string(), 2)]);
        assert_eq!(walk.visited, 1);
        assert_eq!(walk.corrupt, 0);
        assert!(!walk.is_incomplete());
    }

    /// A corrupt row the caller did not ask for is not its problem, and
    /// decoding it to find out would be the cost the filter exists to avoid.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_corrupt_row_outside_the_wanted_set_is_not_counted() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let coords = vec![GpsPoint {
            latitude: 46.2,
            longitude: 7.3,
            elevation: None,
        }];
        for id in ["a1", "a2"] {
            engine
                .add_activity(id.to_string(), coords.clone(), "Ride".to_string())
                .unwrap();
        }
        engine
            .db
            .execute(
                "UPDATE gps_tracks SET track_data = ? WHERE activity_id = 'a1'",
                params![vec![0xff_u8, 0xfe, 0xfd]],
            )
            .unwrap();

        let wanted: HashSet<&str> = ["a2"].into_iter().collect();
        let walk = engine.for_each_track(&wanted, |_, _| {});

        assert_eq!(walk.visited, 1);
        assert_eq!(walk.corrupt, 0);
    }

    /// A deletion ran the cascade, then one visit_count update per section the
    /// activity was in, then the registry and processed-set writes, each its
    /// own autocommit under the engine lock.
    #[test]
    fn removing_an_activity_is_one_commit() {
        let mut engine = engine_with_activity_in_sections(12);
        let commits = commit_counter::watch(&mut engine);

        engine.remove_activity("a1").unwrap();

        assert_eq!(commit_counter::count(&commits), 1);
        assert!(!engine.has_activity("a1"));
        let junction: i64 = engine
            .db
            .query_row("SELECT COUNT(*) FROM section_activities", [], |r| r.get(0))
            .unwrap();
        assert_eq!(junction, 0);
        let visits: i64 = engine
            .db
            .query_row("SELECT SUM(visit_count) FROM sections", [], |r| r.get(0))
            .unwrap();
        assert_eq!(visits, 0);
    }

    /// An activity in no section still commits once, and removing an id that
    /// was never there writes nothing to roll back.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_an_activity_in_no_section_is_one_commit() {
        let mut engine = engine_with_activity_in_sections(0);
        let commits = commit_counter::watch(&mut engine);

        engine.remove_activity("a1").unwrap();

        assert_eq!(commit_counter::count(&commits), 1);
        assert!(!engine.has_activity("a1"));
    }

    /// Every table an activity id reaches, with the column that holds it.
    /// `overlap_cache` holds a pair, so an activity is either side of it.
    const ACTIVITY_KEYED: &[(&str, &str)] = &[
        ("activity_bodies", "activity_id"),
        ("activity_metrics", "activity_id"),
        ("activity_indicators", "activity_id"),
        ("activity_matches", "activity_id"),
        ("activity_streams", "activity_id"),
        ("stream_bodies", "activity_id"),
        ("interval_bodies", "activity_id"),
        ("exercise_sets", "activity_id"),
        ("fit_file_status", "activity_id"),
        ("swim_lengths", "activity_id"),
        ("pool_swims", "activity_id"),
        ("ride_parts", "activity_id"),
        ("section_forced_matches", "activity_id"),
    ];

    fn seed_activity_keyed_rows(engine: &mut PersistentEngine, id: &str) {
        let seeds: &[&str] = &[
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, '{}')",
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                 elapsed_time, elevation_gain, sport_type)
             VALUES (?1, 'n', 0, 0, 0, 0, 0, 'Ride')",
            "INSERT INTO activity_indicators
                 (activity_id, indicator_type, target_id, direction, computed_at)
             VALUES (?1, 'section_pr', 't', 'same', 0)",
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES ('r1', ?1, 1.0, 'same')",
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES (?1, 'watts', X'00', 1)",
            "INSERT INTO stream_bodies (activity_id, types, raw) VALUES (?1, 'watts', '{}')",
            "INSERT INTO interval_bodies (activity_id, raw) VALUES (?1, '{}')",
            "INSERT INTO exercise_sets (activity_id, set_order, exercise_category, set_type)
             VALUES (?1, 0, 0, 0)",
            "INSERT INTO fit_file_status (activity_id, processed_at) VALUES (?1, 0)",
            "INSERT INTO swim_lengths (activity_id, length_index) VALUES (?1, 0)",
            "INSERT INTO pool_swims (activity_id, pool_length_m) VALUES (?1, 25)",
            "INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
             VALUES (?1, 'series', 'intervals', 0)",
            "INSERT INTO section_forced_matches (section_id, activity_id, forced_at)
             VALUES ('s1', ?1, 0)",
            "INSERT INTO section_rank_dirty_activity (activity_id) VALUES (?1) ON CONFLICT DO NOTHING",
            "INSERT INTO overlap_cache (activity_a, activity_b, has_overlap, computed_at)
             VALUES (?1, 'other', 0, 0)",
            "INSERT INTO overlap_cache (activity_a, activity_b, has_overlap, computed_at)
             VALUES ('other', ?1, 0, 0)",
        ];
        for sql in seeds {
            engine
                .db
                .execute(sql, params![id])
                .unwrap_or_else(|e| panic!("seed failed: {sql}: {e}"));
        }
    }

    fn rows_for(engine: &PersistentEngine, table: &str, column: &str, id: &str) -> i64 {
        engine
            .db
            .query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE {column} = ?1"),
                params![id],
                |r| r.get(0),
            )
            .unwrap()
    }

    /// A removal cleared six tables and stranded the rest, so the feed kept
    /// rendering an activity that had left the map, the routes and the
    /// sections. `get_activity_bodies` reads `activity_bodies` alone.
    #[test]
    fn removing_an_activity_takes_every_row_keyed_on_it() {
        let mut engine = engine_with_activity_in_sections(2);
        seed_activity_keyed_rows(&mut engine, "a1");

        engine.remove_activity("a1").unwrap();

        for (table, column) in ACTIVITY_KEYED {
            assert_eq!(
                rows_for(&engine, table, column, "a1"),
                0,
                "{table} still holds the removed activity"
            );
        }
        assert_eq!(rows_for(&engine, "overlap_cache", "activity_a", "a1"), 0);
        assert_eq!(rows_for(&engine, "overlap_cache", "activity_b", "a1"), 0);
    }

    /// The feed is the visible half of it: the body is what the home screen
    /// renders, so an activity with its body left behind never leaves.
    #[test]
    fn a_removed_activity_is_gone_from_the_feed() {
        let mut engine = engine_with_activity_in_sections(0);
        seed_activity_keyed_rows(&mut engine, "a1");

        engine.remove_activity("a1").unwrap();

        assert!(engine.get_activity_bodies(0, i64::MAX).unwrap().is_empty());
    }

    /// Only the removed activity goes. A neighbour sharing every table keeps
    /// its rows, and the other side of an overlap pair keeps its own.
    #[test]
    fn removing_an_activity_leaves_its_neighbour_alone() {
        let mut engine = engine_with_activity_in_sections(0);
        seed_activity_keyed_rows(&mut engine, "a1");
        seed_activity_keyed_rows(&mut engine, "a2");

        engine.remove_activity("a1").unwrap();

        for (table, column) in ACTIVITY_KEYED {
            assert_eq!(
                rows_for(&engine, table, column, "a2"),
                1,
                "{table} lost a row belonging to another activity"
            );
        }
    }

    /// Scenario: an activity with a stored 3D terrain pose is removed.
    /// Expected behaviour: the pose goes with it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_an_activity_removes_its_terrain_pose() {
        let mut engine = engine_with_activity_in_sections(0);
        engine
            .db
            .execute(
                "INSERT INTO activity_terrain_pose (activity_id, bearing, pitch, rule_version)
                 VALUES ('a1', 90.0, 45.0, 1)",
                [],
            )
            .unwrap();

        engine.remove_activity("a1").unwrap();

        let left: i64 = engine
            .db
            .query_row("SELECT count(*) FROM activity_terrain_pose", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(left, 0);
    }

    /// Scenario: a critical speed snapshot names the activity that moved it.
    /// Expected behaviour: removing that activity keeps the snapshot and stops
    /// naming it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_an_activity_keeps_the_snapshot_it_was_named_on() {
        let mut engine = engine_with_activity_in_sections(0);
        engine
            .db
            .execute(
                "INSERT INTO pace_history (date, sport_type, critical_speed, window_days, activity_id)
                 VALUES (19700, 'Run', 4.0, 42, 'a1')",
                [],
            )
            .unwrap();

        engine.remove_activity("a1").unwrap();

        let named: Option<String> = engine
            .db
            .query_row("SELECT activity_id FROM pace_history", [], |r| r.get(0))
            .unwrap();
        assert_eq!(named, None);
    }

    /// The removal stays one commit with eleven more deletes inside it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_an_activity_with_every_table_seeded_is_still_one_commit() {
        let mut engine = engine_with_activity_in_sections(12);
        seed_activity_keyed_rows(&mut engine, "a1");
        let commits = commit_counter::watch(&mut engine);

        engine.remove_activity("a1").unwrap();

        assert_eq!(commit_counter::count(&commits), 1);
    }

    /// The list above is a hand-kept list, so the schema is what holds it
    /// honest: a table added later with an `activity_id` column is covered by
    /// this without anyone remembering to extend the test.
    #[test]
    fn every_activity_keyed_table_in_the_schema_is_covered() {
        let engine = PersistentEngine::in_memory().unwrap();
        let tables: Vec<String> = engine
            .db
            .prepare(
                "SELECT m.name FROM sqlite_master m
                 JOIN pragma_table_info(m.name) p
                 WHERE m.type = 'table' AND p.name = 'activity_id'
                 ORDER BY m.name",
            )
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();

        // A query that found nothing would pass this test vacuously.
        assert!(tables.len() >= ACTIVITY_KEYED_TABLES.len());

        // The ones the foreign key cascade already reaches, and `push_runs`, whose
        // `activity_id` is a label in a log line rather than the activity's
        // data: it is the newest twenty runs of the native push worker,
        // trimmed by count, and a removed activity does not unmake the run
        // that happened. `heatmap_hidden_activities` is kept past the activity
        // on purpose: a sync that removes an activity and stores it again must
        // not show it on the heatmap, and `exercise_set_corrections` for the
        // same reason: the exercises the athlete chose are put back on the
        // sets of the file stored again. `import_entries` names the row a scan
        // matched an entry to, a record of that scan: confirming asks the
        // library again, so a removed row is never written to through it.
        // `activity_edits` likewise: the name the athlete gave is laid over
        // the body stored again. `activity_labels` too: a ride stored again
        // carries the labels the athlete put on it. `ride_uploads` is where a
        // ride was sent and what it is still owed, which the recording's own
        // files answer for, so it stays as the recording does.
        // `pace_history` is the library's reading: a removal clears the
        // activity it names and keeps the snapshot.
        // `activity_terrain_pose` is reached by its foreign key cascade.
        // `section_history_activity` indexes the ids the ledger rows name; the
        // ledger is kept past a removal, and the index follows its rows.
        let cascaded = [
            "gps_tracks",
            "signatures",
            "activity_lines",
            "time_streams",
            "section_activities",
            "processed_activities",
            "activity_climb_bests",
            "activity_new_ground",
            "push_runs",
            "heatmap_hidden_activities",
            "exercise_set_corrections",
            "activity_edits",
            "activity_labels",
            "import_entries",
            "ride_uploads",
            "pace_history",
            "activity_terrain_pose",
            "section_history_activity",
        ];
        let uncovered: Vec<&String> = tables
            .iter()
            .filter(|t| !ACTIVITY_KEYED_TABLES.contains(&t.as_str()))
            .filter(|t| !cascaded.contains(&t.as_str()))
            .collect();

        assert!(
            uncovered.is_empty(),
            "these tables hold an activity_id and no removal clears them: {uncovered:?}"
        );
    }

    fn two_points() -> Vec<GpsPoint> {
        vec![
            GpsPoint {
                latitude: 46.2,
                longitude: 7.3,
                elevation: None,
            },
            GpsPoint {
                latitude: 46.21,
                longitude: 7.31,
                elevation: None,
            },
        ]
    }

    /// Scenario: the id reconcile answered a failed query with an empty map,
    /// which the sync reads as "no row claims this server id" and stores the
    /// activity a second time under a fresh key.
    ///
    /// Expected behaviour: the failure is the answer, so the caller can tell
    /// an unclaimed id from a lookup it never got.
    #[test]
    fn a_failed_id_reconcile_is_an_error_and_not_an_empty_map() {
        let engine = PersistentEngine::in_memory().unwrap();
        engine.db.execute_batch("DROP TABLE ride_sources").unwrap();

        let looked_up = engine.local_ids_for_intervals_ids(&["i1".to_string()]);

        assert!(looked_up.is_err(), "the lookup had no table to read");
    }

    /// An empty request needs no query, and answers with an empty map rather
    /// than an error.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_id_reconcile_answers_without_a_query() {
        let engine = PersistentEngine::in_memory().unwrap();

        assert_eq!(
            engine.local_ids_for_intervals_ids(&[]).expect("no query"),
            std::collections::HashMap::new()
        );
    }

    /// Scenario: `add_activities_batch` opened `BEGIN IMMEDIATE` and propagated
    /// every write error with `?`, so a failure left the connection inside the
    /// transaction. Every later `BEGIN` then failed with "cannot start a
    /// transaction within a transaction", and the first sibling that does roll
    /// back discarded everything written since.
    ///
    /// Expected behaviour: the same rollback arm every sibling writer has.
    #[test]
    fn a_failed_batch_leaves_the_connection_out_of_its_transaction() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine.db.execute_batch("DROP TABLE gps_tracks").unwrap();

        let failed =
            engine.add_activities_batch(vec![("a1".to_string(), two_points(), "Ride".to_string())]);

        assert!(failed.is_err(), "the write had nowhere to store the track");
        assert!(
            engine.db.is_autocommit(),
            "the rollback ran, so the next writer can begin its own"
        );
    }

    /// The in-memory catalogue is the engine's answer to what it holds, so a
    /// batch that rolled back must not leave it claiming the activity.
    #[test]
    fn a_failed_batch_adds_nothing_to_the_in_memory_catalogue() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine.db.execute_batch("DROP TABLE gps_tracks").unwrap();

        let _ =
            engine.add_activities_batch(vec![("a1".to_string(), two_points(), "Ride".to_string())]);

        assert!(
            !engine.activity_metadata.contains_key("a1"),
            "nothing was stored, so nothing is known"
        );
        assert!(engine.signature_cache.get(&"a1".to_string()).is_none());
    }

    #[test]
    fn a_batch_that_lands_is_still_in_the_catalogue_afterwards() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activities_batch(vec![("a1".to_string(), two_points(), "Ride".to_string())])
            .unwrap();

        assert!(engine.activity_metadata.contains_key("a1"));
        assert!(engine.db.is_autocommit());
    }

    /// Scenario: the feed's preview line is drawn from the stored track, and a
    /// re-ingest can replace that track with a different one. Nothing said
    /// which activities that happened to, so the only shape available to a
    /// reader was re-reading every card's track on every activities event.
    ///
    /// Expected behaviour: the batch reports exactly the ids whose stored
    /// track it replaced with a different one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_batch_reports_the_tracks_it_replaced_with_different_ones() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activities_batch(vec![
                ("kept".to_string(), two_points(), "Ride".to_string()),
                ("moved".to_string(), two_points(), "Ride".to_string()),
            ])
            .unwrap();

        let mut elsewhere = two_points();
        elsewhere[1].latitude = 47.5;

        let mutated = engine
            .add_activities_batch(vec![
                ("kept".to_string(), two_points(), "Ride".to_string()),
                ("moved".to_string(), elsewhere, "Ride".to_string()),
                ("new".to_string(), two_points(), "Ride".to_string()),
            ])
            .unwrap();

        assert_eq!(
            mutated,
            vec!["moved".to_string()],
            "a verbatim re-ingest is not a mutation, and an activity the library did not hold is not one either"
        );
    }

    /// A first sync is every activity arriving at once, which is the batch a
    /// reader must not be told to re-read anything for.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_first_sync_reports_no_mutations() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        let mutated = engine
            .add_activities_batch(vec![("a1".to_string(), two_points(), "Ride".to_string())])
            .unwrap();

        assert!(mutated.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_the_same_activity_twice_is_one_commit_each() {
        let mut engine = engine_with_activity_in_sections(3);
        engine.remove_activity("a1").unwrap();

        let commits = commit_counter::watch(&mut engine);
        engine.remove_activity("a1").unwrap();

        assert_eq!(commit_counter::count(&commits), 1);
        assert!(engine.db.is_autocommit());
    }
}

#[cfg(test)]
mod statement_cache_tests {
    //! Scenario: the per-row loaders call `prepare`, which parses the SQL
    //! afresh every time. A regroup over 750 activities parses the same
    //! `SELECT` 750 times, under the write lock.
    //!
    //! Expected behaviour: they go through the connection's statement cache,
    //! so the SQL is parsed once and the rest of the walk reuses it. The
    //! authorizer is what counts parses: SQLite runs it while a statement is
    //! being prepared and not when a prepared one runs again.

    use std::sync::atomic::{AtomicUsize, Ordering};

    use rusqlite::hooks::{AuthContext, Authorization};

    use super::*;

    static PREPARES: AtomicUsize = AtomicUsize::new(0);

    /// One column, because the authorizer runs once per column a statement
    /// reads and the count wanted here is of statements.
    fn count_prepares(engine: &mut PersistentEngine, table: &'static str, column: &'static str) {
        PREPARES.store(0, Ordering::Relaxed);
        engine
            .db
            .authorizer(Some(move |ctx: AuthContext<'_>| {
                if let rusqlite::hooks::AuthAction::Read {
                    table_name,
                    column_name,
                    ..
                } = ctx.action
                    && table_name == table
                    && column_name == column
                {
                    PREPARES.fetch_add(1, Ordering::Relaxed);
                }
                Authorization::Allow
            }))
            .unwrap();
    }

    fn stop_counting(engine: &mut PersistentEngine) {
        engine
            .db
            .authorizer(None::<fn(AuthContext<'_>) -> Authorization>)
            .unwrap();
    }

    fn engine_with(ids: &[&str]) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for (i, id) in ids.iter().enumerate() {
            let base = 46.0 + i as f64 * 0.01;
            let coords = vec![
                GpsPoint {
                    latitude: base,
                    longitude: 7.0,
                    elevation: None,
                },
                GpsPoint {
                    latitude: base + 0.005,
                    longitude: 7.0,
                    elevation: None,
                },
            ];
            engine
                .add_activity((*id).to_string(), coords, "Ride".to_string())
                .unwrap();
        }
        engine
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_walk_of_the_signatures_parses_the_select_once() {
        let ids = ["a1", "a2", "a3", "a4"];
        let mut engine = engine_with(&ids);

        count_prepares(&mut engine, "signatures", "points");
        for id in ids {
            engine.load_signature_from_db(id);
        }
        let parses = PREPARES.load(Ordering::Relaxed);
        stop_counting(&mut engine);

        assert_eq!(
            parses, 1,
            "four signature loads parsed the same SELECT {parses} times"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_walk_of_the_time_streams_parses_the_select_once() {
        let ids = ["a1", "a2", "a3", "a4"];
        let mut engine = engine_with(&ids);
        for id in ids {
            engine.set_time_streams_flat(&[(*id).to_string()], &[1, 2], &[2]);
        }

        count_prepares(&mut engine, "time_streams", "times");
        for id in ids {
            engine.load_time_stream(id);
        }
        let parses = PREPARES.load(Ordering::Relaxed);
        stop_counting(&mut engine);

        assert_eq!(
            parses, 1,
            "four time-stream loads parsed the same SELECT {parses} times"
        );
    }
}
