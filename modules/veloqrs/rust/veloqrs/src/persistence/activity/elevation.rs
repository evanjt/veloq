//! Elevation state and provenance of stored tracks, and splicing fetched elevation into them.

use super::*;

/// Elevation provenance a stored track can be in: `elevation_state` 0.
pub const ELEVATION_STATE_UNKNOWN: u8 = 0;

/// Elevation provenance a stored track can be in: `elevation_state` 1.
pub const ELEVATION_STATE_FETCHED: u8 = 1;

/// Elevation provenance a stored track can be in: `elevation_state` 2.
pub const ELEVATION_STATE_UNAVAILABLE: u8 = 2;

/// Elevation provenance a stored track can be in: `elevation_state` 3.
///
/// Distinct from `UNAVAILABLE` on purpose. That value is upstream answering
/// that it holds no altitude for the ride, which the lift rescue reads as
/// fact. This one is nobody ever getting an answer at all, so it makes no
/// claim about the ground.
pub const ELEVATION_STATE_UNREACHABLE: u8 = 3;

/// Elevation provenance a stored track can be in: `elevation_state` 4.
///
/// Upstream refused the ask with a 403, which is what a data block looks like
/// and says nothing about the ground. Out of the queue, so it never holds
/// detection or the cutover, and asked again when the activity's version
/// changes or the athlete asks.
pub const ELEVATION_STATE_WITHHELD: u8 = 4;

/// Which altitude series a stored track's points carry: `elevation_source` 0.
/// Every row stored before the column existed, and every track whose points
/// carry no elevation at all.
pub const ELEVATION_SOURCE_UNKNOWN: u8 = 0;

/// `elevation_source` 1: upstream's corrected series, `fixed_altitude`, as an
/// earlier build stored it. Nothing stores one now: such a track is owed the
/// elevation its device recorded, and offers none until that has settled.
pub const ELEVATION_SOURCE_CORRECTED: u8 = 1;

/// `elevation_source` 2: the series the device recorded, `altitude`.
pub const ELEVATION_SOURCE_DEVICE: u8 = 2;

/// `elevation_source` 3: altitude recorded on the phone by this app.
pub const ELEVATION_SOURCE_RECORDED: u8 = 3;

/// How far a stored elevation may sit from the series it was stored from: half
/// the codec's 0.1 m step, and a hair for the float arithmetic.
const STORED_ELEVATION_TOLERANCE_M: f64 = 0.05 + 1e-6;

/// Whether `points` carry `elevations` sample for sample: the same length, an
/// elevation within the codec's rounding wherever the series has a finite
/// sample, and none wherever it has not.
fn carries_series(points: &[GpsPoint], elevations: &[f64]) -> bool {
    points.len() == elevations.len()
        && points
            .iter()
            .zip(elevations)
            .all(|(p, e)| match (p.elevation, e.is_finite()) {
                (Some(stored), true) => (stored - e).abs() <= STORED_ELEVATION_TOLERANCE_M,
                (None, false) => true,
                _ => false,
            })
}

/// Whether a stored track still carries the corrected series an earlier build
/// put on it, so its elevation is not one the activity can be read as having.
/// False when no track is stored.
pub(crate) fn elevation_is_owed(conn: &rusqlite::Connection, id: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM gps_tracks
                         WHERE activity_id = ?1 AND elevation_source = ?2)",
    )?
    .query_row(params![id, i64::from(ELEVATION_SOURCE_CORRECTED)], |row| {
        row.get(0)
    })
}

/// Whether the elevation of `id` is owed and a request can still settle it: the
/// track carries the corrected series, the walk has asked fewer than
/// the attempt limit times, and a live intervals.icu holder names the
/// ride and does not hold it back. The same rule the source queue reads, so a
/// track the walk will never ask for is not told it is being fetched.
pub(crate) fn elevation_can_still_be_asked(
    conn: &rusqlite::Connection,
    id: &str,
) -> SqlResult<bool> {
    conn.prepare_cached(concat!(
        "SELECT EXISTS (SELECT 1 FROM gps_tracks g
                         WHERE g.activity_id = ?1 AND g.elevation_source = ?2
                           AND g.elevation_attempts < ?3
                           AND ",
        crate::net::elevation_backfill::upstream_named_sql!(),
        ")"
    ))?
    .query_row(
        params![
            id,
            i64::from(ELEVATION_SOURCE_CORRECTED),
            i64::from(crate::net::elevation_backfill::ELEVATION_ATTEMPT_LIMIT)
        ],
        |row| row.get(0),
    )
}

/// The same points with no elevation on any of them.
pub(crate) fn without_elevation(mut points: Vec<GpsPoint>) -> Vec<GpsPoint> {
    for point in &mut points {
        point.elevation = None;
    }
    points
}

/// `points` with `elevations` on them, one each, and no coordinate moved. A
/// sample that is not finite leaves its point without an elevation.
fn with_elevations(points: &[GpsPoint], elevations: &[f64]) -> Vec<GpsPoint> {
    points
        .iter()
        .zip(elevations)
        .map(|(p, ele)| {
            if ele.is_finite() {
                GpsPoint::with_elevation(p.latitude, p.longitude, *ele)
            } else {
                GpsPoint::new(p.latitude, p.longitude)
            }
        })
        .collect()
}

/// What [`PersistentEngine::settle_elevation_source`] did with one track.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceSettled {
    /// The points already carry the recorded series, and it is named.
    Recorded,
    /// The points carried another series and now carry the recorded one.
    Restated,
    /// The recorded series covers another number of samples than the track, so
    /// it cannot be placed and nothing was written.
    Misfit,
    /// No fetched track of an unsettled series is stored under the id.
    Missing,
}

/// The series an activity read from a file is stored with, already in the
/// index its track makes. See [`PersistentEngine::save_file_activity`].
pub(crate) struct FileSeries<'a> {
    pub streams: &'a [crate::net::types::StreamDto],
    pub clock: &'a [u32],
    /// The source the file came from, which gives the track and the series.
    pub origin: Origin,
}

/// The series a set of points was built from, as the writer that built them
/// knows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ElevationSeries {
    /// What the activity's own device recorded, as upstream holds it.
    Device,
    /// Altitude recorded on the phone by this app.
    Recorded,
}

/// The `elevation_source` a stored track records. It follows the points the
/// engine keeps, so a track no series could elevate is unknown rather than a
/// claim about a series it does not carry.
pub fn elevation_source_of(points: &[GpsPoint], series: ElevationSeries) -> u8 {
    if !points.iter().any(|p| p.elevation.is_some()) {
        return ELEVATION_SOURCE_UNKNOWN;
    }
    match series {
        ElevationSeries::Device => ELEVATION_SOURCE_DEVICE,
        ElevationSeries::Recorded => ELEVATION_SOURCE_RECORDED,
    }
}

/// How many stored tracks sit in each elevation provenance state.
///
/// The question the rest of the system asks is whether the library is
/// uniformly elevated, which is a scalar. Counts answer it without loading a
/// list of ids the caller would then have to walk.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ElevationStateCounts {
    /// Never asked, or stored before the provenance column existed.
    pub unknown: u64,
    /// Points carry elevation.
    pub fetched: u64,
    /// Asked, and upstream had no usable altitude series.
    pub unavailable: u64,
    /// Asked until the backfill gave up, and upstream never answered.
    pub unreachable: u64,
    /// Upstream refused the ask with a 403.
    pub withheld: u64,
}

impl ElevationStateCounts {
    /// Tracks in a state other than `fetched`, ie. the size of the remaining
    /// backfill plus the activities that can never be filled.
    pub fn not_fetched(&self) -> u64 {
        self.unknown + self.unavailable + self.unreachable + self.withheld
    }
}

/// Whether any point has an elevation.
pub(super) fn carries_elevation(points: &[GpsPoint]) -> bool {
    points.iter().any(|p| p.elevation.is_some())
}

/// The write behind [`PersistentEngine::reopen_changed_elevation`], over any
/// connection so a census write can run it inside its own transaction.
pub(super) fn reopen_changed_elevation_on(conn: &rusqlite::Connection) -> SqlResult<u64> {
    let reopened = conn.execute(
        &format!(
            "UPDATE gps_tracks SET elevation_state = ?1, elevation_attempts = 0, \
                    elevation_settled_version = NULL \
             WHERE elevation_state IN (?2, ?3, ?4) \
               AND elevation_settled_version IS NOT NULL \
               AND ({CENSUS_VERSION_OF_TRACK}) IS NOT NULL \
               AND ({CENSUS_VERSION_OF_TRACK}) IS NOT elevation_settled_version"
        ),
        params![
            i64::from(ELEVATION_STATE_UNKNOWN),
            i64::from(ELEVATION_STATE_UNAVAILABLE),
            i64::from(ELEVATION_STATE_WITHHELD),
            i64::from(ELEVATION_STATE_UNREACHABLE),
        ],
    )?;
    Ok(reopened as u64)
}

/// The splice's one statement: the points with their elevation, the
/// provenance, and the attempt count cleared, so the track leaves the queue.
fn write_spliced_track(
    conn: &rusqlite::Connection,
    id: &str,
    spliced: &[GpsPoint],
    source: u8,
) -> SqlResult<()> {
    conn.execute(
        "UPDATE gps_tracks SET track_data = ?, elevation_state = ?, elevation_source = ?, \
         elevation_attempts = 0 WHERE activity_id = ?",
        params![
            codec::serialize_track_points(spliced),
            i64::from(crate::persistence::ELEVATION_STATE_FETCHED),
            i64::from(source),
            id
        ],
    )?;
    Ok(())
}

/// The tracks that carry the corrected series and hold the recorded one as a
/// series of the same length. A `time` row marks series kept in the server's
/// own index, which do not address the track.
pub(crate) const HELD_ELEVATION_SQL: &str = "SELECT g.activity_id
       FROM gps_tracks g
       JOIN activity_streams s
         ON s.activity_id = g.activity_id AND s.kind = 'altitude'
        AND s.sample_count = g.point_count
       LEFT JOIN activities a ON a.id = g.activity_id
      WHERE g.elevation_state = ?1 AND g.elevation_source = ?2
        AND NOT EXISTS (SELECT 1 FROM activity_streams t
                         WHERE t.activity_id = g.activity_id AND t.kind = 'time')
      ORDER BY a.start_date IS NULL, a.start_date DESC, g.activity_id";

/// Let the held `altitude` row of a settled track go, since the track carries
/// it now. An activity's only row stays, because it is what marks the activity
/// as stocked.
fn drop_series_the_track_holds(conn: &rusqlite::Connection, id: &str) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM activity_streams
         WHERE activity_id = ?1 AND kind = 'altitude'
           AND EXISTS (SELECT 1 FROM activity_streams
                        WHERE activity_id = ?1 AND kind NOT IN ('altitude', 'time'))
           AND NOT EXISTS (SELECT 1 FROM activity_streams
                            WHERE activity_id = ?1 AND kind = 'time')",
        params![id],
    )?;
    Ok(())
}

impl PersistentEngine {
    /// Put a fetched altitude series onto a stored track, leaving its
    /// coordinates exactly where they are.
    ///
    /// The stored blob is the device's only copy of the coordinates, and
    /// `store_gps_track` is `INSERT OR REPLACE`, so re-ingesting a whole track
    /// to add elevation replaces geometry the catalogue was derived from and
    /// evicts the activity from the processed set. Splicing writes the points
    /// already held, with their elevation filled in, so no coordinate moves and
    /// nothing is re-derived. Held points are read on the quantised grid, a
    /// legacy row included, so writing them back changes none. `point_count` is unchanged and the provenance,
    /// both whether elevation was fetched and which series it is, is set in
    /// the same statement, which is why this does not need the separate
    /// `record_elevation_state` and `record_elevation_source` passes that a
    /// replace does.
    ///
    /// Returns false, having written nothing, when there is no stored track or
    /// when the series is a different length from it. A different length means
    /// intervals.icu re-processed the activity, and the caller has to fetch the
    /// whole track instead.
    pub fn splice_track_elevation(
        &self,
        id: &str,
        elevations: &[f64],
        series: ElevationSeries,
    ) -> SqlResult<bool> {
        let Some((spliced, source)) = self.spliced_track(id, elevations, series) else {
            return Ok(false);
        };
        super::super::climb_bests::in_connection_write_txn(&self.db, |conn| {
            write_spliced_track(conn, id, &spliced, source)?;
            super::super::climb_bests::refresh(conn, id)
        })?;
        Ok(true)
    }

    /// [`Self::splice_track_elevation`] with the series and the clock the same
    /// answer carried, all in one transaction, so the elevation never lands
    /// without them. The elevation is what takes the track out of the
    /// backfill queue, so an interrupted write leaves it owed.
    ///
    /// Returns false, having written nothing, on the same terms. Since the
    /// series share the track's index space, a track of another length cannot
    /// take them either.
    pub fn splice_track_elevation_with_series(
        &mut self,
        id: &str,
        elevations: &[f64],
        series: ElevationSeries,
        streams: &[crate::net::types::StreamDto],
        clock: Option<&[u32]>,
    ) -> SqlResult<Option<bool>> {
        let Some((spliced, source)) = self.spliced_track(id, elevations, series) else {
            return Ok(None);
        };
        let points = spliced.len();
        let clock = self.write_track_series(id, streams, clock, points, |conn| {
            write_spliced_track(conn, id, &spliced, source)?;
            Ok(true)
        })?;
        Ok(Some(clock))
    }

    /// The stored track with `elevations` put on it, and which series that
    /// makes it, or `None` when there is no track or the series is another
    /// length.
    fn spliced_track(
        &self,
        id: &str,
        elevations: &[f64],
        series: ElevationSeries,
    ) -> Option<(Vec<GpsPoint>, u8)> {
        let points = self.load_gps_track_from_db(id)?;
        if points.len() != elevations.len() {
            return None;
        }

        let spliced = with_elevations(&points, elevations);
        let source = elevation_source_of(&spliced, series);
        Some((spliced, source))
    }

    /// Record elevation provenance for tracks that are already stored, where
    /// `state` is 0 unknown, 1 fetched, 2 unavailable upstream.
    ///
    /// Provenance cannot ride on the insert: the batch tuple is
    /// `(id, coords, sport)` with no room for it, and an activity whose
    /// upstream has no altitude still stores its points, so state 2 has nothing
    /// to attach to. This writer touches `elevation_state` alone, leaving the
    /// points blob, `point_count` and every activity column untouched, and an
    /// id with no track row updates nothing rather than minting a phantom.
    ///
    /// `store_gps_track` writes with `INSERT OR REPLACE`, which resets the
    /// column to its default, so a re-ingest must record state AFTER storing
    /// the track.
    ///
    /// One statement per chunk, grouped by state, chunked like `tracks_batch`
    /// to stay under SQLite's parameter limit.
    pub fn record_elevation_state(&self, states: &[(String, u8)]) -> SqlResult<()> {
        const CHUNK: usize = 500;
        let mut by_state: BTreeMap<u8, Vec<&String>> = BTreeMap::new();
        for (id, state) in states {
            by_state.entry(*state).or_default().push(id);
        }

        for (state, ids) in by_state {
            let state = i64::from(state);
            for chunk in ids.chunks(CHUNK) {
                let placeholders = question_marks(chunk.len());
                let version = if state == i64::from(ELEVATION_STATE_UNAVAILABLE)
                    || state == i64::from(ELEVATION_STATE_WITHHELD)
                {
                    format!("({CENSUS_VERSION_OF_TRACK})")
                } else {
                    "NULL".to_string()
                };
                let sql = format!(
                    "UPDATE gps_tracks SET elevation_state = ?, elevation_attempts = 0, \
                     elevation_settled_version = {version} \
                     WHERE activity_id IN ({})",
                    placeholders
                );
                let mut params_vec: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(chunk.len() + 1);
                params_vec.push(&state);
                params_vec.extend(chunk.iter().map(|s| *s as &dyn rusqlite::ToSql));
                self.db.execute(&sql, params_vec.as_slice())?;
            }
        }
        Ok(())
    }

    /// Record which altitude series each stored track's points carry, where
    /// `source` is one of the `ELEVATION_SOURCE_*` values.
    ///
    /// The same shape as [`Self::record_elevation_state`], and for the same
    /// reason: `store_gps_track` is `INSERT OR REPLACE`, which resets the
    /// column to unknown, so a writer that stores points records their series
    /// after them. Touches `elevation_source` alone, and an id with no track
    /// row updates nothing.
    pub fn record_elevation_source(&self, sources: &[(String, u8)]) -> SqlResult<()> {
        const CHUNK: usize = 500;
        let mut by_source: BTreeMap<u8, Vec<&String>> = BTreeMap::new();
        for (id, source) in sources {
            by_source.entry(*source).or_default().push(id);
        }

        for (source, ids) in by_source {
            let source = i64::from(source);
            for chunk in ids.chunks(CHUNK) {
                let placeholders = question_marks(chunk.len());
                let sql = format!(
                    "UPDATE gps_tracks SET elevation_source = ? WHERE activity_id IN ({})",
                    placeholders
                );
                let mut params_vec: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(chunk.len() + 1);
                params_vec.push(&source);
                params_vec.extend(chunk.iter().map(|s| *s as &dyn rusqlite::ToSql));
                self.db.execute(&sql, params_vec.as_slice())?;
            }
        }
        // The source decides which climb rows count as bests, so a track that
        // gains a counted source may hold a new one.
        super::super::climb_bests::owe_judgement(&self.db)
    }

    /// Put the elevation the device recorded on a fetched track whose points
    /// carry the corrected series, or a series nothing names.
    ///
    /// Points that carry `recorded` sample for sample keep every byte and gain
    /// the name. Points that carry something else take `recorded` in place, so
    /// no coordinate moves and the track leaves no pool and enters no queue:
    /// going through the elevation queue would hold detection and end in a cold
    /// re-cut. The climb rows and the lines cut from the track follow in the
    /// same transaction. A corrected series that is replaced is kept as the
    /// activity's other form, where the activity holds its series already.
    ///
    /// Only a row still fetched and still unsettled is touched, so an answer
    /// that crossed with a re-ingest, and a second settle, change nothing.
    pub fn settle_elevation_source(
        &mut self,
        id: &str,
        recorded: &[f64],
    ) -> SqlResult<SourceSettled> {
        let Some((points, source)) = self.unsettled_track(id)? else {
            return Ok(SourceSettled::Missing);
        };
        if points.len() != recorded.len() {
            return Ok(SourceSettled::Misfit);
        }
        let carried = carries_series(&points, recorded);
        let settled = if carried {
            points.clone()
        } else {
            with_elevations(&points, recorded)
        };
        let named = elevation_source_of(&settled, ElevationSeries::Device);
        let restated = super::super::climb_bests::in_connection_write_txn(&self.db, |conn| {
            if carried {
                conn.execute(
                    "UPDATE gps_tracks SET elevation_source = ?1, elevation_attempts = 0 \
                     WHERE activity_id = ?2",
                    params![i64::from(named), id],
                )?;
            } else {
                write_spliced_track(conn, id, &settled, named)?;
                if source == ELEVATION_SOURCE_CORRECTED {
                    self.keep_corrected_series(id, &points)?;
                }
            }
            drop_series_the_track_holds(conn, id)?;
            super::super::climb_bests::refresh(conn, id)?;
            super::super::sections::line_elevation::restate_lines(conn, id, &settled)
        })?;
        self.adopt_restated_lines(restated);
        Ok(if carried {
            SourceSettled::Recorded
        } else {
            SourceSettled::Restated
        })
    }

    /// Settle a track that carries the corrected series as having no elevation,
    /// since upstream answered and holds none its device recorded. Returns
    /// false, having written nothing, for any other track.
    ///
    /// The points keep their coordinates, and the corrected series is kept as
    /// the activity's other form on the same terms as a replaced one.
    pub fn settle_without_elevation(&mut self, id: &str) -> SqlResult<bool> {
        let Some((points, ELEVATION_SOURCE_CORRECTED)) = self.unsettled_track(id)? else {
            return Ok(false);
        };
        let flat = without_elevation(points.clone());
        let restated = super::super::climb_bests::in_connection_write_txn(&self.db, |conn| {
            write_spliced_track(conn, id, &flat, ELEVATION_SOURCE_UNKNOWN)?;
            self.record_elevation_state(&[(id.to_string(), ELEVATION_STATE_UNAVAILABLE)])?;
            self.keep_corrected_series(id, &points)?;
            super::super::climb_bests::refresh(conn, id)?;
            super::super::sections::line_elevation::restate_lines(conn, id, &flat)
        })?;
        self.adopt_restated_lines(restated);
        Ok(true)
    }

    /// Send a track whose elevation could not be placed back to the elevation
    /// queue, which fetches a re-processed activity whole. The points and the
    /// series they carry stay as they are until then.
    pub fn hand_back_elevation(&self, id: &str) -> SqlResult<bool> {
        let changed = self.db.execute(
            "UPDATE gps_tracks SET elevation_state = ?1, elevation_attempts = 0 \
             WHERE activity_id = ?2 AND elevation_state = ?3 AND elevation_source IN (?4, ?5)",
            params![
                i64::from(ELEVATION_STATE_UNKNOWN),
                id,
                i64::from(ELEVATION_STATE_FETCHED),
                i64::from(ELEVATION_SOURCE_UNKNOWN),
                i64::from(ELEVATION_SOURCE_CORRECTED),
            ],
        )?;
        Ok(changed > 0)
    }

    /// Every track that carries the corrected series beside a held copy of what
    /// the device recorded, in its own index, newest first. These settle with
    /// no request.
    pub fn tracks_holding_recorded_elevation(&self) -> SqlResult<Vec<String>> {
        self.db
            .prepare(HELD_ELEVATION_SQL)?
            .query_map(
                params![
                    i64::from(ELEVATION_STATE_FETCHED),
                    i64::from(ELEVATION_SOURCE_CORRECTED)
                ],
                |row| row.get(0),
            )?
            .collect()
    }

    /// Settle one of [`Self::tracks_holding_recorded_elevation`] from its held
    /// series. A held series that does not decode settles nothing, so the track
    /// stays owed and is asked for.
    pub fn settle_held_elevation(&mut self, id: &str) -> SqlResult<SourceSettled> {
        let held = crate::persistence::streams::pooled::activity_series(&self.db, id, "altitude");
        match held {
            Some(series) if series.iter().flatten().any(|v| v.is_finite()) => {
                let recorded: Vec<f64> = series.iter().map(|v| v.unwrap_or(f64::NAN)).collect();
                self.settle_elevation_source(id, &recorded)
            }
            _ => Ok(SourceSettled::Missing),
        }
    }

    /// A fetched track whose elevation has not settled, with the source its row
    /// names.
    fn unsettled_track(&self, id: &str) -> SqlResult<Option<(Vec<GpsPoint>, u8)>> {
        use rusqlite::OptionalExtension;
        let source = self
            .db
            .prepare_cached(
                "SELECT elevation_source FROM gps_tracks
                 WHERE activity_id = ?1 AND elevation_state = ?2 AND elevation_source IN (?3, ?4)",
            )?
            .query_row(
                params![
                    id,
                    i64::from(ELEVATION_STATE_FETCHED),
                    i64::from(ELEVATION_SOURCE_UNKNOWN),
                    i64::from(ELEVATION_SOURCE_CORRECTED),
                ],
                |row| row.get::<_, u8>(0),
            )
            .optional()?;
        Ok(source.and_then(|source| Some((self.load_gps_track_from_db(id)?, source))))
    }

    /// Keep the corrected elevation of `points` as the activity's other form.
    ///
    /// Only where the activity holds series in its track's index already: any
    /// row marks an activity as stocked, so a first row written here would stop
    /// the download of the rest for good.
    fn keep_corrected_series(&self, id: &str, points: &[GpsPoint]) -> SqlResult<()> {
        let held = self.stored_stream_kinds(id)?;
        if held.is_empty() || held.iter().any(|k| k == "time" || k == "fixed_altitude") {
            return Ok(());
        }
        let corrected = crate::net::types::StreamDto {
            kind: "fixed_altitude".to_string(),
            data: points.iter().map(|p| p.elevation).collect(),
            data2: None,
            lists: None,
        };
        self.write_activity_streams(
            id,
            std::slice::from_ref(&corrected),
            crate::persistence::streams::SeriesIndex::Track,
            // The track gave it up, so the series stay known as they were.
            None,
        )
    }

    /// One track's recorded altitude series, or `None` when no track is
    /// stored.
    #[doc(hidden)]
    pub fn elevation_source_of_track(&self, id: &str) -> Option<u8> {
        self.db
            .query_row(
                "SELECT elevation_source FROM gps_tracks WHERE activity_id = ?1",
                params![id],
                |row| row.get::<_, i64>(0),
            )
            .ok()
            .and_then(|v| u8::try_from(v).ok())
    }

    /// Count one ask that settled nothing against each track, and retire the
    /// ones that have now been asked `limit` times. Returns how many retired.
    ///
    /// The queue is derived from `elevation_state` on every call, so a row an
    /// ask leaves untouched is re-offered by every pass for the life of the
    /// install. One such row holds `elevation_backfill_remaining()` above zero,
    /// which holds section detection and vetoes the detector cutover at every
    /// launch. Counting the asks is what lets the queue end.
    ///
    /// The count is stored rather than held in the process: the passes are one
    /// per launch, so a counter that resets with the process would never reach
    /// any limit.
    ///
    /// Only a row still at `UNKNOWN` retires. A track that has since been
    /// fetched is not demoted by an ask that crossed with it, and a retired
    /// track is not retired twice.
    pub fn record_elevation_attempts(&self, ids: &[String], limit: u32) -> SqlResult<u64> {
        const CHUNK: usize = 500;
        let mut retired = 0u64;
        for chunk in ids.chunks(CHUNK) {
            let placeholders = question_marks(chunk.len());
            let ids_params: Vec<&dyn rusqlite::ToSql> =
                chunk.iter().map(|s| s as &dyn rusqlite::ToSql).collect();

            self.db.execute(
                &format!(
                    "UPDATE gps_tracks SET elevation_attempts = elevation_attempts + 1 \
                     WHERE activity_id IN ({})",
                    placeholders
                ),
                ids_params.as_slice(),
            )?;

            let limit = i64::from(limit);
            let unreachable = i64::from(ELEVATION_STATE_UNREACHABLE);
            let unknown = i64::from(ELEVATION_STATE_UNKNOWN);
            let mut params_vec: Vec<&dyn rusqlite::ToSql> = vec![&unreachable, &unknown, &limit];
            params_vec.extend(ids_params.iter().copied());
            retired += self.db.execute(
                &format!(
                    "UPDATE gps_tracks SET elevation_state = ?, \
                            elevation_settled_version = ({CENSUS_VERSION_OF_TRACK}) \
                     WHERE elevation_state = ? AND elevation_attempts >= ? \
                       AND activity_id IN ({placeholders})"
                ),
                params_vec.as_slice(),
            )? as u64;
        }
        Ok(retired)
    }

    /// Ask again for every withheld or unreachable track, on the athlete's
    /// request. A track settled flat is an answer about the activity and stays
    /// settled; an unreachable one never was an answer.
    fn release_withheld_elevation(&self) -> SqlResult<u64> {
        Self::release_withheld_elevation_on(&self.db)
    }

    /// Ask again for every track, series and original file upstream withheld,
    /// on the athlete's request, and return how many went back to the queues.
    /// What Retry now calls before it restarts the downloads.
    pub fn release_withheld_downloads(&self) -> SqlResult<u64> {
        Ok(self.release_withheld_elevation()?
            + self.release_withheld_streams()?
            + crate::persistence::originals::release_withheld_originals(&self.db)?)
    }

    /// How many stored tracks sit in each elevation provenance state. Any value
    /// outside the known set counts as unknown, which is the honest reading of
    /// a state this build does not understand.
    pub fn elevation_state_counts(&self) -> SqlResult<ElevationStateCounts> {
        let mut stmt = self
            .db
            .prepare("SELECT elevation_state, COUNT(*) FROM gps_tracks GROUP BY elevation_state")?;
        let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))?;

        let mut counts = ElevationStateCounts::default();
        for row in rows {
            let (state, n) = row?;
            let n = n.max(0) as u64;
            match u8::try_from(state).unwrap_or(ELEVATION_STATE_UNKNOWN) {
                ELEVATION_STATE_FETCHED => counts.fetched += n,
                ELEVATION_STATE_UNAVAILABLE => counts.unavailable += n,
                ELEVATION_STATE_UNREACHABLE => counts.unreachable += n,
                ELEVATION_STATE_WITHHELD => counts.withheld += n,
                _ => counts.unknown += n,
            }
        }
        Ok(counts)
    }
}

impl PersistentEngine {
    /// Ask again for every withheld or unreachable track over `conn`, but
    /// one the athlete left alone.
    pub(crate) fn release_withheld_elevation_on(conn: &rusqlite::Connection) -> SqlResult<u64> {
        let released = conn.execute(
            concat!(
                "UPDATE gps_tracks SET elevation_state = ?1, elevation_attempts = 0, \
                        elevation_settled_version = NULL \
                 WHERE elevation_state IN (?2, ?3) AND NOT ",
                crate::persistence::job_skips::left_alone_sql!(
                    "elevationBackfill",
                    "gps_tracks.activity_id"
                )
            ),
            params![
                i64::from(ELEVATION_STATE_UNKNOWN),
                i64::from(ELEVATION_STATE_WITHHELD),
                i64::from(ELEVATION_STATE_UNREACHABLE),
            ],
        )?;
        Ok(released as u64)
    }

    /// [`Self::release_withheld_elevation_on`] for one activity's track.
    pub(crate) fn release_withheld_elevation_of(
        conn: &rusqlite::Connection,
        activity_id: &str,
    ) -> SqlResult<u64> {
        let released = conn.execute(
            "UPDATE gps_tracks SET elevation_state = ?1, elevation_attempts = 0, \
                    elevation_settled_version = NULL \
             WHERE activity_id = ?4 AND elevation_state IN (?2, ?3)",
            params![
                i64::from(ELEVATION_STATE_UNKNOWN),
                i64::from(ELEVATION_STATE_WITHHELD),
                i64::from(ELEVATION_STATE_UNREACHABLE),
                activity_id,
            ],
        )?;
        Ok(released as u64)
    }

    /// How many tracks the elevation download was refused or could not reach, which
    /// Retry failed asks for again: none the athlete left alone.
    pub(crate) fn withheld_elevation_count(conn: &rusqlite::Connection) -> SqlResult<u64> {
        let count: i64 = conn.query_row(
            concat!(
                "SELECT COUNT(*) FROM gps_tracks WHERE elevation_state IN (?1, ?2) AND NOT ",
                crate::persistence::job_skips::left_alone_sql!(
                    "elevationBackfill",
                    "gps_tracks.activity_id"
                )
            ),
            params![
                i64::from(ELEVATION_STATE_WITHHELD),
                i64::from(ELEVATION_STATE_UNREACHABLE),
            ],
            |row| row.get(0),
        )?;
        Ok(count.max(0) as u64)
    }
}
