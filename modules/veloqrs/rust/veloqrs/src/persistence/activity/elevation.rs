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

/// `elevation_source` 1: upstream's corrected series, `fixed_altitude`.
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

/// What [`PersistentEngine::settle_elevation_source`] did with one track.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceSettled {
    /// The points carry the series, and it is recorded.
    Recorded,
    /// The points carry something else, so the track is owed elevation again.
    HandedBack,
    /// No fetched track of unknown series is stored under the id any more.
    Missing,
}

/// The series an activity read from a file is stored with, already in the
/// index its track makes. See [`PersistentEngine::save_file_activity`].
pub(crate) struct FileSeries<'a> {
    pub streams: &'a [crate::net::types::StreamDto],
    pub clock: &'a [u32],
}

/// The series a set of points was built from, as the writer that built them
/// knows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ElevationSeries {
    Corrected,
    Device,
    Recorded,
}

impl ElevationSeries {
    /// The upstream series `parse_streams` chose, from its `altitude_is_fixed`.
    pub fn upstream(altitude_is_fixed: bool) -> Self {
        if altitude_is_fixed {
            Self::Corrected
        } else {
            Self::Device
        }
    }
}

/// The `elevation_source` a stored track records. It follows the points the
/// engine keeps, so a track no series could elevate is unknown rather than a
/// claim about a series it does not carry.
pub fn elevation_source_of(points: &[GpsPoint], series: ElevationSeries) -> u8 {
    if !points.iter().any(|p| p.elevation.is_some()) {
        return ELEVATION_SOURCE_UNKNOWN;
    }
    match series {
        ElevationSeries::Corrected => ELEVATION_SOURCE_CORRECTED,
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

        let spliced: Vec<GpsPoint> = points
            .iter()
            .zip(elevations)
            .map(|(p, ele)| {
                if ele.is_finite() {
                    GpsPoint::with_elevation(p.latitude, p.longitude, *ele)
                } else {
                    GpsPoint::new(p.latitude, p.longitude)
                }
            })
            .collect();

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
        Ok(())
    }

    /// Settle which series a fetched track carries, given the series upstream
    /// answers with now.
    ///
    /// A track stored before the column existed holds elevation from one of
    /// the two upstream series and nothing says which. When its points carry
    /// `elevations` sample for sample, that series is the one, and it is
    /// recorded without a byte of the points moving. When they do not, the
    /// track is handed back to the elevation queue, whose splice replaces the
    /// elevation with the series a fresh ingest would choose and records it.
    /// Only a row still fetched and still unknown is touched, so an answer that
    /// crossed with a re-ingest changes nothing.
    pub fn settle_elevation_source(
        &self,
        id: &str,
        elevations: &[f64],
        series: ElevationSeries,
    ) -> SqlResult<SourceSettled> {
        let Some(points) = self.load_gps_track_from_db(id) else {
            return Ok(SourceSettled::Missing);
        };
        let fetched = i64::from(ELEVATION_STATE_FETCHED);
        let unknown = i64::from(ELEVATION_SOURCE_UNKNOWN);
        if carries_series(&points, elevations) {
            let source = i64::from(elevation_source_of(&points, series));
            let changed = self.db.execute(
                "UPDATE gps_tracks SET elevation_source = ?1 \
                 WHERE activity_id = ?2 AND elevation_state = ?3 AND elevation_source = ?4",
                params![source, id, fetched, unknown],
            )?;
            return Ok(if changed > 0 {
                SourceSettled::Recorded
            } else {
                SourceSettled::Missing
            });
        }
        let changed = self.db.execute(
            "UPDATE gps_tracks SET elevation_state = ?1, elevation_attempts = 0 \
             WHERE activity_id = ?2 AND elevation_state = ?3 AND elevation_source = ?4",
            params![i64::from(ELEVATION_STATE_UNKNOWN), id, fetched, unknown],
        )?;
        Ok(if changed > 0 {
            SourceSettled::HandedBack
        } else {
            SourceSettled::Missing
        })
    }

    /// One track's recorded altitude series, or `None` when no track is
    /// stored. Test support: the readers of the series read the column.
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
        let released = self.db.execute(
            "UPDATE gps_tracks SET elevation_state = ?1, elevation_attempts = 0, \
                    elevation_settled_version = NULL \
             WHERE elevation_state IN (?2, ?3)",
            params![
                i64::from(ELEVATION_STATE_UNKNOWN),
                i64::from(ELEVATION_STATE_WITHHELD),
                i64::from(ELEVATION_STATE_UNREACHABLE),
            ],
        )?;
        Ok(released as u64)
    }

    /// Ask again for every track and series upstream withheld, on the
    /// athlete's request, and return how many went back to the queues. What
    /// Retry now calls before it restarts the downloads.
    pub fn release_withheld_downloads(&self) -> SqlResult<u64> {
        Ok(self.release_withheld_elevation()? + self.release_withheld_streams()?)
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
