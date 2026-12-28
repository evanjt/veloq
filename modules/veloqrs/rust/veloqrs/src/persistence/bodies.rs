//! Untyped intervals.icu payloads fetched on demand: power and pace curves,
//! activity intervals, and calendar events.
//!
//! Each is stored as the body the server sent, keyed by whatever parameters
//! produced it, and parsed on read into the shapes the screens draw:
//! `curves.rs` for the curves and `intervals.rs` for the laps. A curve only
//! means anything alongside the sport, window and gap flag it was computed
//! for, so a typed row would be both lossy and ambiguous, and an interval
//! carries about eighty keys of which the screens read thirteen.

use std::borrow::Cow;

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::PersistentEngine;
use super::activities::detail_body_present;
use super::fitness::derivations::pooled::SYNC_PACE_WINDOW_DAYS;
use super::ride_parts::Part;
use super::source_kind::Origin;
use super::streams::{FROM_THE_TRACK, SeriesIndex, WEATHER_SERIES, stocking_asks_for};

pub(crate) mod pooled {
    use super::*;

    pub(crate) fn stream_body(
        conn: &Connection,
        activity_id: &str,
        types: &str,
    ) -> SqlResult<(Option<String>, bool)> {
        let cached: Option<(String, Option<i64>)> = conn
            .query_row(
                "SELECT raw, updated_at FROM stream_bodies WHERE activity_id = ? AND types = ?",
                params![activity_id, types],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        if let Some((raw, stamped)) = cached {
            let stale = stamped
                .is_none_or(|at| chrono::Utc::now().timestamp() - at >= STREAM_BODY_TOUCH_SECS);
            return Ok((Some(raw), stale));
        }
        Ok((reconstruct_stream_body(conn, activity_id, types), false))
    }

    pub(crate) fn reconstruct_stream_body(
        conn: &Connection,
        activity_id: &str,
        types: &str,
    ) -> Option<String> {
        reconstruct_stream_body_reporting(conn, activity_id, types, true)
    }

    /// [`reconstruct_stream_body`] for a caller that is not the one the series
    /// is dropped for, so that a series misaligned with the track is said so
    /// once, by the read that serves it, and not again by each write.
    pub(crate) fn reconstruct_stream_body_quietly(
        conn: &Connection,
        activity_id: &str,
        types: &str,
    ) -> Option<String> {
        reconstruct_stream_body_reporting(conn, activity_id, types, false)
    }

    fn reconstruct_stream_body_reporting(
        conn: &Connection,
        activity_id: &str,
        types: &str,
        report: bool,
    ) -> Option<String> {
        let wanted: Vec<&str> = types.split(',').filter(|kind| !kind.is_empty()).collect();
        if wanted.is_empty() {
            return None;
        }
        let stored = crate::persistence::streams::pooled::activity_streams(conn, activity_id)
            .unwrap_or_default();
        // A `time` row means the rows were written in the server's own index,
        // for an activity that had no track. Its selection is answered from
        // them while it still has none.
        if wanted.iter().any(|kind| FROM_THE_TRACK.contains(kind))
            && stored.iter().any(|item| item.kind == "time")
            && !track_stored(conn, activity_id)
        {
            return serde_json::to_string(&samples_selection(&wanted, &stored)?).ok();
        }
        // The rows of an activity with a track are written by the wide sync,
        // the stream pass and the detail screen's fetch, which all ask for
        // every series the screen draws and store every one upstream answers.
        // The map preview's fetch stores none, its two series being the
        // track's. So for a chart of the track, a series those fetches ask
        // for and did not store is one upstream does not have, and it is left
        // out the way the server's own body leaves it out. A selection that
        // does not chart the track is served only whole. A weather series the
        // stream pass has not yet asked for, on a library stocked before the
        // ask named them, is left out too: the chart draws the rest meanwhile.
        let charts_the_track = wanted.iter().any(|kind| FROM_THE_TRACK.contains(kind));
        let stocked = charts_the_track && !stored.is_empty();
        let available = |kind: &&str| {
            FROM_THE_TRACK.contains(kind)
                || stored.iter().any(|item| &item.kind.as_str() == kind)
                || (stocked && (stocking_asks_for(kind) || WEATHER_SERIES.contains(kind)))
        };
        if !wanted.iter().all(available) {
            return None;
        }
        let items = if charts_the_track {
            let points = crate::persistence::activities::pooled::recorded_track(conn, activity_id)?;
            if points.is_empty() {
                return None;
            }
            let mut items = track_series(&points, &wanted);
            append_time_series(conn, activity_id, points.len(), &wanted, report, &mut items);
            append_stored_series(
                activity_id,
                points.len(),
                &wanted,
                &stored,
                report,
                &mut items,
            )?;
            items
        } else {
            wanted
                .iter()
                .filter_map(|kind| {
                    stored
                        .iter()
                        .find(|item| &item.kind.as_str() == kind)
                        .cloned()
                })
                .collect()
        };
        serde_json::to_string(&items).ok()
    }

    pub(crate) fn track_stored(conn: &Connection, activity_id: &str) -> bool {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM gps_tracks WHERE activity_id = ?)",
            params![activity_id],
            |row| row.get(0),
        )
        .unwrap_or(false)
    }

    /// A selection answered from rows in the server's own index, for an
    /// activity with no track. The fetches that store a clock without
    /// coordinates, the stream pass and the detail screen's, both ask for
    /// every series the screen draws, so a wanted series that is not among
    /// the rows is one upstream does not have, and it is left out the way the
    /// server's own body leaves it out. A selection that does not ask for
    /// `time` is not a chart of this activity, a map preview say, and is not
    /// served.
    fn samples_selection(
        wanted: &[&str],
        stored: &[crate::net::types::StreamDto],
    ) -> Option<Vec<crate::net::types::StreamDto>> {
        if !wanted.contains(&"time") {
            return None;
        }
        Some(
            wanted
                .iter()
                .filter_map(|kind| stored.iter().find(|item| &item.kind.as_str() == kind))
                .cloned()
                .collect(),
        )
    }

    fn track_series(
        points: &[crate::GpsPoint],
        wanted: &[&str],
    ) -> Vec<crate::net::types::StreamDto> {
        let mut items = Vec::new();
        if wanted.contains(&"latlng") {
            items.push(crate::net::types::StreamDto {
                kind: "latlng".to_string(),
                data: points.iter().map(|point| Some(point.latitude)).collect(),
                data2: Some(points.iter().map(|point| Some(point.longitude)).collect()),
                lists: None,
            });
        }
        let asked = wanted.contains(&"altitude") || wanted.contains(&"fixed_altitude");
        if asked && points.iter().any(|point| point.elevation.is_some()) {
            items.push(crate::net::types::StreamDto {
                kind: "altitude".to_string(),
                data: points.iter().map(|point| point.elevation).collect(),
                data2: None,
                lists: None,
            });
        }
        items
    }

    fn append_time_series(
        conn: &Connection,
        activity_id: &str,
        point_count: usize,
        wanted: &[&str],
        report: bool,
        items: &mut Vec<crate::net::types::StreamDto>,
    ) {
        if !wanted.contains(&"time") {
            return;
        }
        let Some(times) = crate::persistence::activities::pooled::time_stream(conn, activity_id)
        else {
            return;
        };
        if times.len() != point_count {
            if report {
                log::warn!(
                    "[Streams] {} series time carries {} samples against {} track points, no scrubber",
                    activity_id,
                    times.len(),
                    point_count
                );
            }
            return;
        }
        items.push(crate::net::types::StreamDto {
            kind: "time".to_string(),
            data: times.iter().map(|time| Some(f64::from(*time))).collect(),
            data2: None,
            lists: None,
        });
    }

    fn append_stored_series(
        activity_id: &str,
        point_count: usize,
        wanted: &[&str],
        stored: &[crate::net::types::StreamDto],
        report: bool,
        items: &mut Vec<crate::net::types::StreamDto>,
    ) -> Option<()> {
        for kind in wanted {
            // The two altitudes are the track series the store may hold: the
            // corrected one, and the recorded one of a track yet to take it.
            // Each is served once, so a held copy of what the track answered
            // is passed over.
            let altitude = matches!(*kind, "altitude" | "fixed_altitude");
            if FROM_THE_TRACK.contains(kind)
                && (!altitude || items.iter().any(|item| &item.kind.as_str() == kind))
            {
                continue;
            }
            // Absent only when the caller judged it one upstream does not hold.
            let Some(item) = stored.iter().find(|item| &item.kind.as_str() == kind) else {
                continue;
            };
            if item.data.len() != point_count {
                if report {
                    log::warn!(
                        "[Streams] {} series {} carries {} samples against {} track points, selection not served",
                        activity_id,
                        kind,
                        item.data.len(),
                        point_count
                    );
                }
                return None;
            }
            items.push(item.clone());
        }
        Some(())
    }

    pub(crate) fn interval_body(conn: &Connection, activity_id: &str) -> SqlResult<Option<String>> {
        conn.query_row(
            "SELECT raw FROM interval_bodies WHERE activity_id = ?",
            params![activity_id],
            |row| row.get(0),
        )
        .optional()
    }

    /// The stored curve with the time it was fetched, or `None` when that
    /// combination has never been fetched.
    pub(crate) fn stored_curve(
        conn: &Connection,
        kind: CurveKind,
        sport: &str,
        days: i64,
        gap: bool,
    ) -> SqlResult<Option<FfiStoredCurve>> {
        conn.query_row(
            "SELECT raw, updated_at FROM curve_bodies
                 WHERE kind = ? AND sport = ? AND days = ? AND gap = ?",
            params![kind.as_str(), sport, days, gap as i64],
            |row| {
                Ok(FfiStoredCurve {
                    raw: row.get(0)?,
                    fetched_at: row.get(1)?,
                })
            },
        )
        .map(Some)
        .or_else(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            other => Err(other),
        })
    }
}

#[cfg(test)]
#[path = "tests/bodies_pooled.rs"]
mod pooled_tests;

/// Which curve a body belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CurveKind {
    Power,
    Pace,
}

impl CurveKind {
    fn as_str(self) -> &'static str {
        match self {
            CurveKind::Power => "power",
            CurveKind::Pace => "pace",
        }
    }
}

/// A stored curve and when it was fetched.
///
/// The two travel together because a curve drawn offline says nothing about
/// its own age, and reading the time as a second call would be a second FFI
/// hop on a screen that already makes one per mount.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStoredCurve {
    /// The body the server sent, unparsed.
    pub raw: String,
    /// Epoch seconds at the fetch that stored it.
    pub fetched_at: f64,
}

/// The bodies an activity still lacks, as `newest_activities_owing_bodies`
/// reports them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BodiesOwed {
    pub activity_id: String,
    pub detail: bool,
    pub streams: bool,
    pub intervals: bool,
    /// A cached full stream body carries GPS but no durable track is stored,
    /// so the body is held and still has to be ingested.
    pub track: bool,
    /// The activity's sport, which the track stored with its streams is filed under.
    pub sport_type: String,
}

impl PersistentEngine {
    /// Store a curve body under the parameters that produced it.
    pub fn set_curve_body(
        &self,
        kind: CurveKind,
        sport: &str,
        days: i64,
        gap: bool,
        raw: &str,
    ) -> SqlResult<()> {
        let transaction = crate::persistence::WriteTxn::begin(&self.db)?;
        transaction.execute(
            "INSERT INTO curve_bodies (kind, sport, days, gap, raw, updated_at, source)
             VALUES (?, ?, ?, ?, ?, strftime('%s', 'now'), 'intervals')
             ON CONFLICT(kind, sport, days, gap) DO UPDATE SET
                raw = excluded.raw,
                updated_at = excluded.updated_at,
                source = excluded.source",
            params![kind.as_str(), sport, days, gap as i64, raw],
        )?;
        if kind == CurveKind::Pace
            && days == SYNC_PACE_WINDOW_DAYS
            && !gap
            && matches!(sport, "Run" | "Swim")
            && let Some((date, speed, d_prime, r2)) = pace_snapshot(raw, sport)
        {
            let by = crate::persistence::fitness::derivations::pace_snapshot_activity(
                &transaction,
                sport,
                date,
                &super::curves::critical_speed_fit_activities(raw),
            )?;
            transaction.execute(
                "INSERT OR REPLACE INTO pace_history
                 (date, sport_type, critical_speed, d_prime, r2, window_days, activity_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
                params![date, sport, speed, d_prime, r2, days, by],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    /// The stored curve with the time it was fetched, or `None` when that
    /// combination has never been fetched. Callers treat `None` as "ask for
    /// it", not as "no data".
    ///
    /// Keyed by kind, sport, window and gap flag: a curve only means anything
    /// alongside the ones it was computed for, and so does its age.
    pub fn get_stored_curve(
        &self,
        kind: CurveKind,
        sport: &str,
        days: i64,
        gap: bool,
    ) -> SqlResult<Option<FfiStoredCurve>> {
        pooled::stored_curve(&self.db, kind, sport, days, gap)
    }

    /// Store an activity's interval body, without the null fields of its intervals and groups.
    pub fn set_interval_body(&mut self, activity_id: &str, raw: &str) -> SqlResult<()> {
        self.set_interval_bodies(&[(activity_id.to_owned(), raw.to_owned())])
    }

    /// Store the interval bodies intervals.icu sent for several activities in one
    /// transaction, each without the null fields of its intervals and groups.
    ///
    /// A ride whose interval body is the file's laps keeps them: what
    /// intervals.icu sends addresses other samples.
    pub fn set_interval_bodies(&mut self, rows: &[(String, String)]) -> SqlResult<()> {
        self.write_interval_bodies(rows, Some(Origin::INTERVALS))
    }

    /// Store a body the engine itself worked out from the stored one, so it
    /// replaces the file's laps too. The laps stay known as the source's that
    /// gave them.
    pub(crate) fn rewrite_interval_body(&mut self, activity_id: &str, raw: &str) -> SqlResult<()> {
        self.write_interval_bodies(&[(activity_id.to_owned(), raw.to_owned())], None)
    }

    /// `given_by` is the source that sent the bodies, which a file's laps
    /// outlast. `None` is a body worked out from the stored one.
    fn write_interval_bodies(
        &mut self,
        rows: &[(String, String)],
        given_by: Option<Origin>,
    ) -> SqlResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let transaction = crate::persistence::WriteTxn::begin(&self.db)?;
        {
            let mut upsert = transaction.prepare(
                "INSERT INTO interval_bodies (activity_id, raw, updated_at)
                 VALUES (?, ?, strftime('%s', 'now'))
                 ON CONFLICT(activity_id) DO UPDATE SET
                    raw = excluded.raw,
                    updated_at = excluded.updated_at",
            )?;
            let held = format!(
                "SELECT {}",
                super::file_track_checks::laps_from_file_of("?1")
            );
            for (activity_id, raw) in rows {
                // The file's laps address the series the row holds.
                let file_laps: bool =
                    transaction.query_row(&held, params![activity_id], |r| r.get(0))?;
                if given_by.is_some() && file_laps {
                    continue;
                }
                let raw = interval_body_to_store(raw);
                upsert.execute(params![activity_id, raw.as_ref()])?;
                if let Some(origin) = given_by {
                    super::ride_parts::stamp_now(&transaction, activity_id, Part::Laps, origin)?;
                }
            }
        }
        transaction.commit()?;
        self.recheck_file_tracks(rows);
        Ok(())
    }

    /// An activity's stored interval body, or `None` if never fetched.
    pub fn get_interval_body(&self, activity_id: &str) -> SqlResult<Option<String>> {
        pooled::interval_body(&self.db, activity_id)
    }

    /// Every activity in the library with no interval body, newest first,
    /// that a connected intervals.icu holder names: a ride no such holder
    /// names has nothing upstream to ask for.
    ///
    /// The predicate is `ride_sources::named_upstream_exists_sql`.
    ///
    /// The sync's prefetch queue, derived rather than stored: an id that was
    /// fetched has a row and leaves the queue, so a killed pass resumes by
    /// re-deriving the same list and needs no checkpoint.
    pub fn activities_missing_interval_bodies(&self) -> SqlResult<Vec<String>> {
        let mut stmt = self.db.prepare(concat!(
            "SELECT m.activity_id FROM activity_metrics m
             LEFT JOIN interval_bodies b ON b.activity_id = m.activity_id
             WHERE b.activity_id IS NULL
               AND ",
            crate::persistence::ride_sources::named_upstream_exists_sql!("m.activity_id"),
            "
             ORDER BY m.date DESC"
        ))?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect()
    }

    /// What each of the newest `limit` activities still lacks for a screen that
    /// opens with no network: the detail body, the detail stream set and the
    /// interval body. Newest first, and an activity with nothing owed is left
    /// out.
    ///
    /// The detail form is told from the list form by `icu_athlete_id`, the key
    /// only `GET /activity/{id}` carries. The stream set is answered by
    /// [`Self::read_stream_body`], so one the track and series stores can
    /// rebuild whole is not fetched again. A cached stream body that carries a
    /// `latlng` series while `gps_tracks` has no row for the activity is owed
    /// its ingestion, since the raw body cache evicts and the track must not
    /// depend on it.
    pub fn newest_activities_owing_bodies(
        &self,
        limit: usize,
        stream_types: &str,
    ) -> SqlResult<Vec<BodiesOwed>> {
        self.activities_owing_bodies(
            "ORDER BY m.date DESC, m.activity_id LIMIT ?2",
            params![stream_types, limit as i64],
            stream_types,
        )
    }

    /// Whether the series of `activity_id` are refused upstream with a 403 or
    /// the activity is held back, so asking for them again cannot help.
    fn streams_withheld(&self, activity_id: &str) -> SqlResult<bool> {
        self.db.query_row(
            "SELECT EXISTS (SELECT 1 FROM activity_stream_backfill
                             WHERE activity_id = ?1 AND withheld = 1)
                 OR EXISTS (SELECT 1 FROM activity_held_back WHERE activity_id = ?1)",
            params![activity_id],
            |r| r.get(0),
        )
    }

    /// What one activity still lacks, read the way
    /// [`Self::newest_activities_owing_bodies`] reads it, or `None` when it
    /// lacks nothing or has no metrics row.
    pub fn activity_owing_bodies(
        &self,
        activity_id: &str,
        stream_types: &str,
    ) -> SqlResult<Option<BodiesOwed>> {
        Ok(self
            .activities_owing_bodies(
                "WHERE m.activity_id = ?2",
                params![stream_types, activity_id],
                stream_types,
            )?
            .pop())
    }

    /// The owed-bodies read over the metrics rows `tail` selects. `?1` is the
    /// stream selection, and `tail` binds what follows it.
    fn activities_owing_bodies(
        &self,
        tail: &str,
        bound: impl rusqlite::Params,
        stream_types: &str,
    ) -> SqlResult<Vec<BodiesOwed>> {
        let detail_body = detail_body_present("b.raw");
        let mut stmt = self.db.prepare(&format!(
            "SELECT m.activity_id,
                    NOT EXISTS (SELECT 1 FROM activity_bodies b
                                 WHERE b.activity_id = m.activity_id
                                   AND ({detail_body})),
                    NOT EXISTS (SELECT 1 FROM interval_bodies i
                                 WHERE i.activity_id = m.activity_id),
                    m.sport_type,
                    EXISTS (SELECT 1 FROM stream_bodies s
                             WHERE s.activity_id = m.activity_id
                               AND s.types = ?1
                               AND instr(s.raw, '\"latlng\"') > 0)
                    AND NOT EXISTS (SELECT 1 FROM gps_tracks g
                                     WHERE g.activity_id = m.activity_id)
               FROM activity_metrics m
              {tail}"
        ))?;
        let rows = stmt
            .query_map(bound, |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, bool>(4)?,
                ))
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        let mut owed = Vec::new();
        for (activity_id, detail, intervals, sport_type, cached_gps) in rows {
            let streams = self.read_stream_body(&activity_id, stream_types)?.is_none()
                && !self.streams_withheld(&activity_id)?;
            let track = cached_gps && !streams;
            if detail || streams || intervals || track {
                owed.push(BodiesOwed {
                    activity_id,
                    detail,
                    streams,
                    intervals,
                    track,
                    sport_type,
                });
            }
        }
        Ok(owed)
    }

    /// Store a source's calendar answer for a window. An event the window
    /// held and the answer does not list is marked absent and kept. A listed
    /// event held as it is is not written.
    pub fn replace_calendar_events(
        &mut self,
        oldest_ts: i64,
        newest_ts: i64,
        rows: &[(String, i64, String)],
    ) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        super::calendar_store::store_window(&tx, None, oldest_ts, newest_ts, rows)?;
        tx.commit()
    }

    /// Store a calendar answer the session of `account` fetched, as
    /// [`Self::replace_calendar_events`] does, then fill one batch of rows an
    /// older reader filled, in the same write. Refused, writing nothing, when
    /// the calendar source holds another account by then. Answers the absent
    /// events to ask for by id.
    pub(crate) fn store_calendar_and_refill(
        &mut self,
        account: Option<&str>,
        oldest_ts: i64,
        newest_ts: i64,
        rows: &[(String, i64, String)],
    ) -> SqlResult<Vec<String>> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let ask = super::calendar_store::store_window(&tx, account, oldest_ts, newest_ts, rows)?;
        super::calendar_store::refill_stale(
            &tx,
            super::calendar_store::READER_VERSION,
            super::calendar_store::REFILL_BATCH,
        )?;
        tx.commit()?;
        Ok(ask)
    }

    /// Store what the session of `account` was answered for absent events
    /// asked by id. Refused when the calendar source holds another account.
    pub(crate) fn store_calendar_checks(
        &mut self,
        account: Option<&str>,
        answers: &[(String, super::calendar_store::ById)],
    ) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        super::calendar_store::store_checks(&tx, account, answers)?;
        tx.commit()
    }

    /// Plan what an index of all time owes and mark what it found absent, in
    /// one write. Answers the plan and the absent events to ask for by id.
    pub(crate) fn store_calendar_index(
        &mut self,
        account: Option<&str>,
        index: &[super::calendar_store::IndexRow],
        range: (&str, &str),
        routine: (&str, &str),
    ) -> SqlResult<(super::calendar_store::IndexPlan, Vec<String>)> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let plan = super::calendar_store::index_plan(&tx, account, index, range, routine)?;
        let ask = super::calendar_store::store_index_absences(&tx, account, &plan)?;
        tx.commit()?;
        Ok((plan, ask))
    }

    /// Record an index of all time whose changed spans all landed.
    pub(crate) fn record_calendar_index(
        &mut self,
        account: Option<&str>,
        range: (&str, &str),
        pairs_seen: bool,
        now: i64,
    ) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        super::calendar_store::record_index(&tx, account, range, pairs_seen, now)?;
        tx.commit()
    }

    /// Every stored calendar body over an inclusive window, oldest first,
    /// offered or not: what a test checks the store wrote.
    #[cfg(test)]
    pub fn get_calendar_event_bodies(
        &self,
        oldest_ts: i64,
        newest_ts: i64,
    ) -> SqlResult<Vec<String>> {
        let mut stmt = self.db.prepare(
            "SELECT raw FROM calendar_event_bodies
             WHERE date >= ? AND date <= ?
             ORDER BY date ASC",
        )?;
        let rows = stmt.query_map(params![oldest_ts, newest_ts], |r| r.get::<_, String>(0))?;
        rows.collect()
    }
}

fn pace_snapshot(raw: &str, sport: &str) -> Option<(i64, f64, Option<f64>, Option<f64>)> {
    let curve = super::curves::parse_pace_curve(raw, sport, 0)?;
    let speed = curve.critical_speed.filter(|speed| *speed > 0.0)?;
    let end = curve.end_date.as_deref()?.get(..10)?;
    let date = chrono::NaiveDate::parse_from_str(end, "%Y-%m-%d")
        .ok()?
        .and_hms_opt(0, 0, 0)?
        .and_utc()
        .timestamp();
    Some((date, speed, curve.d_prime, curve.r2))
}

/// How much raw payload to keep, in bytes rather than rows: fifty rows is
/// 5 MB of one athlete's streams and 25 MB of another's, so a row count is not
/// a ceiling. The durable series behind these bodies live in
/// `activity_streams` and are sized by the athlete instead, which is what lets
/// this stay small: it is a hot cache of exactly what the server sent, not the
/// history.
const MAX_STREAM_BODY_BYTES: i64 = 8 * 1024 * 1024;

/// How stale a cache hit's stamp has to be before the read moves it to the
/// front of the eviction order.
///
/// The stamp is what makes the ceiling an LRU, but stamping on every hit makes
/// a read an autocommit write: it needs the engine's write lock and rewrites
/// `idx_stream_bodies_updated`, on the activity-open path and once a scrub
/// frame. An hour is coarse enough that a screen reading the same
/// body repeatedly writes once, and fine enough that the eviction order still
/// reflects which activities the athlete actually opens.
const STREAM_BODY_TOUCH_SECS: i64 = 3600;

impl PersistentEngine {
    /// Store a stream payload for an activity and series selection.
    ///
    /// The body goes in the cache and its series go in the durable store, so a
    /// payload evicted from here is still answerable from the device. A body
    /// that will not parse is still cached: it is what the server sent, and
    /// refusing to cache it would refetch it on every open.
    pub fn set_stream_body(&self, activity_id: &str, types: &str, raw: &str) -> SqlResult<()> {
        // One transaction for the body, the series it parses into and the two
        // sweeps that follow. Each was its own autocommit, so one activity's
        // streams cost six fsyncs under the engine lock.
        super::begin_write_txn(&self.db)?;
        match self.write_stream_body(activity_id, types, raw) {
            Ok(()) => super::commit_write_txn(&self.db)?,
            Err(e) => {
                super::rollback_write_txn(&self.db);
                return Err(e);
            }
        }
        Ok(())
    }

    fn write_stream_body(&self, activity_id: &str, types: &str, raw: &str) -> SqlResult<()> {
        self.db.execute(
            "INSERT INTO stream_bodies (activity_id, types, raw, updated_at)
             VALUES (?, ?, ?, strftime('%s', 'now'))
             ON CONFLICT(activity_id, types) DO UPDATE SET
                raw = excluded.raw,
                updated_at = excluded.updated_at",
            params![activity_id, types, raw],
        )?;
        match serde_json::from_str::<Vec<crate::net::types::StreamDto>>(raw) {
            // A body carrying coordinates goes through the same mask the sync
            // uses, or this writer stores the server's index space over rows
            // the track addresses. A body without them carries no mask to
            // apply. For an activity with no track the server's index is the
            // only one, so the body is kept in it, with the clock that
            // addresses it when it carries one, and the detail screen is
            // answered from it once the body is evicted. For one whose track
            // is stored it goes in as it arrived.
            Ok(parsed) => {
                let (to_store, index) = if parsed.iter().any(|s| s.kind == "latlng") {
                    (
                        crate::net::types::storable_series(&parsed),
                        SeriesIndex::Track,
                    )
                } else if pooled::track_stored(&self.db, activity_id) {
                    let mut parsed = parsed;
                    crate::net::types::drop_the_altitude_the_track_holds(&mut parsed);
                    (parsed, SeriesIndex::Track)
                } else if parsed.iter().any(|s| s.kind == "time") {
                    (
                        crate::net::types::trackless_series(&parsed),
                        SeriesIndex::Samples,
                    )
                } else {
                    (parsed, SeriesIndex::Samples)
                };
                self.write_activity_streams(
                    activity_id,
                    &to_store,
                    index,
                    Some(Origin::INTERVALS),
                )?;
            }
            Err(e) => log::warn!(
                "veloqrs: [Streams] {} body for {} did not parse, caching it unstored: {}",
                types,
                activity_id,
                e
            ),
        }
        self.trim_stream_bodies_to_budget()?;
        Ok(())
    }

    /// Drop least recently used bodies until the cache is inside its byte
    /// budget, always keeping the most recent one. A single payload larger than
    /// the whole budget would otherwise delete itself the moment it was
    /// written, and the activity it belongs to would refetch forever.
    fn trim_stream_bodies_to_budget(&self) -> SqlResult<()> {
        self.db.execute(
            "DELETE FROM stream_bodies WHERE rowid IN (
                 SELECT rowid FROM (
                     SELECT rowid,
                            SUM(LENGTH(raw)) OVER (
                                ORDER BY updated_at DESC, rowid DESC
                                ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                            ) AS running,
                            ROW_NUMBER() OVER (ORDER BY updated_at DESC, rowid DESC) AS rank
                     FROM stream_bodies
                 )
                 WHERE running > ? AND rank > 1
             )",
            params![MAX_STREAM_BODY_BYTES],
        )?;
        Ok(())
    }

    /// The read order for a series selection: the cached server body first,
    /// then a reconstruction from what the device already holds, which is the
    /// track, its time stream and the durable series store. `None` means
    /// nothing on device can answer it, which is what makes the caller fetch.
    ///
    /// The reconstruction is not a second cache. It is the same data in the
    /// shape the charts read, so it is rebuilt per call and never written
    /// back: storing it would evict a real body to hold a copy of the track.
    pub fn read_stream_body(&self, activity_id: &str, types: &str) -> SqlResult<Option<String>> {
        if let Some(cached) = self.get_stream_body(activity_id, types)? {
            return Ok(Some(cached));
        }
        Ok(self.reconstruct_stream_body(activity_id, types))
    }

    /// Rebuild a stream body from `gps_tracks`, `time_streams` and the
    /// durable series store, or `None` when the selection asks for a series
    /// none of them can answer.
    ///
    /// Answering a selection only in part would be worse than answering none
    /// of it: the detail screen treats any body as "stocked" and stops
    /// fetching, so an athlete would lose their power and heart rate to a
    /// reconstruction that never had them. A series is left out only when the
    /// activity's stored rows came from a fetch that asked for it and upstream
    /// had none, which is what the server's own body does.
    fn reconstruct_stream_body(&self, activity_id: &str, types: &str) -> Option<String> {
        pooled::reconstruct_stream_body(&self.db, activity_id, types)
    }

    /// A stored stream payload, or `None` when this activity and series
    /// selection has not been fetched or has aged out of the cache.
    ///
    /// A hit stamps `updated_at`, which is what makes the ceiling an LRU: an
    /// activity the athlete keeps opening outlives one fetched once and never
    /// looked at again. Without the stamp the order is write order, so the
    /// activity on screen is evicted while a stale neighbour survives.
    ///
    /// The stamp is only rewritten once the stored one is
    /// `STREAM_BODY_TOUCH_SECS` old, because the write is what costs: stamping
    /// every hit made a read need the engine's write lock and rewrite
    /// `idx_stream_bodies_updated`, once per activity open and once a scrub
    /// frame.
    pub fn get_stream_body(&self, activity_id: &str, types: &str) -> SqlResult<Option<String>> {
        // The stamp comes back with the payload, so deciding whether to touch
        // costs nothing beyond the read that was happening anyway.
        let hit: Option<(String, Option<i64>)> = self
            .db
            .query_row(
                "SELECT raw, updated_at FROM stream_bodies WHERE activity_id = ? AND types = ?",
                params![activity_id, types],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map(Some)
            .or_else(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => Ok(None),
                other => Err(other),
            })?;
        let Some((raw, stamped)) = hit else {
            return Ok(None);
        };
        // A row with no stamp cannot be ordered, so it is touched to give it
        // one rather than left to sort as the oldest thing in the cache.
        let stale =
            stamped.is_none_or(|at| chrono::Utc::now().timestamp() - at >= STREAM_BODY_TOUCH_SECS);
        if stale {
            self.db.execute(
                "UPDATE stream_bodies SET updated_at = strftime('%s', 'now')
                 WHERE activity_id = ? AND types = ?",
                params![activity_id, types],
            )?;
        }
        Ok(Some(raw))
    }

    pub(crate) fn try_touch_stream_body(&self, activity_id: &str, types: &str) -> SqlResult<()> {
        self.db.busy_timeout(std::time::Duration::ZERO)?;
        let touched = self.db.execute(
            "UPDATE stream_bodies SET updated_at = strftime('%s', 'now')
             WHERE activity_id = ? AND types = ?
               AND (updated_at IS NULL OR updated_at <= strftime('%s', 'now') - ?)",
            params![activity_id, types, STREAM_BODY_TOUCH_SECS],
        );
        self.db.busy_timeout(std::time::Duration::from_secs(5))?;
        touched.map(|_| ())
    }
}

/// An interval body as it is stored: every null-valued key dropped from each object in
/// `icu_intervals` and `icu_groups`. Nearly half of those keys arrive null, and every reader
/// treats an absent key and a null one alike. A body that is not a JSON object, or has no
/// such null, is stored as given.
pub(super) fn interval_body_to_store(raw: &str) -> Cow<'_, str> {
    let Ok(serde_json::Value::Object(mut body)) = serde_json::from_str(raw) else {
        return Cow::Borrowed(raw);
    };
    let mut dropped = false;
    for key in ["icu_intervals", "icu_groups"] {
        let Some(serde_json::Value::Array(objects)) = body.get_mut(key) else {
            continue;
        };
        for object in objects
            .iter_mut()
            .filter_map(serde_json::Value::as_object_mut)
        {
            let before = object.len();
            object.retain(|_, field| !field.is_null());
            dropped |= object.len() != before;
        }
    }
    if !dropped {
        return Cow::Borrowed(raw);
    }
    serde_json::to_string(&body).map_or(Cow::Borrowed(raw), Cow::Owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn engine() -> (TempDir, PersistentEngine) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        (dir, engine)
    }

    /// What a reconstructed stream body costs against a cached one, measured
    /// rather than estimated. The shape that matters is the one the activity
    /// screen opens with: a few thousand track points across five series.
    ///
    /// Ignored by default: it is a measurement, not an assertion.
    /// Run: `cargo test --release -p veloqrs --lib bodies::tests::what_a_reconstruction_costs -- --ignored --nocapture`
    #[test]
    #[ignore = "a measurement; run it deliberately"]
    fn what_a_reconstruction_costs_against_a_cached_body() {
        use crate::net::types::StreamDto;

        const TYPES: &str = "latlng,time,heartrate,watts,altitude";

        // `storable_series` masks the lot against the latlng index space, so
        // coordinates have to be real ones or the mask drops most of the track
        // and every other series is then refused as misaligned.
        fn series(kind: &str, points: usize) -> StreamDto {
            if kind == "latlng" {
                return StreamDto {
                    kind: kind.to_string(),
                    data: (0..points).map(|i| Some(46.0 + i as f64 * 1e-5)).collect(),
                    data2: Some((0..points).map(|i| Some(7.0 + i as f64 * 1e-5)).collect()),
                    lists: None,
                };
            }
            StreamDto {
                kind: kind.to_string(),
                data: (0..points).map(|i| Some(i as f64 * 1.5)).collect(),
                data2: None,
                lists: None,
            }
        }

        println!("points  body_bytes  cached_ms  reconstructed_ms  ratio");
        for &points in &[1_000usize, 4_000, 10_000] {
            let (_dir, mut engine) = engine();
            // The reconstruction reads the track first, so the activity has to
            // be on disk before its series mean anything.
            engine
                .add_activity(
                    "a1".to_string(),
                    (0..points)
                        .map(|i| tracematch::GpsPoint {
                            latitude: 46.0 + i as f64 * 1e-5,
                            longitude: 7.0 + i as f64 * 1e-5,
                            elevation: Some(500.0 + i as f64 * 0.01),
                        })
                        .collect(),
                    "Ride".to_string(),
                )
                .expect("add_activity");
            // The ingest may simplify the track, and a series whose sample
            // count disagrees with the stored points is refused whole, so the
            // body is built at the length that actually landed.
            let stored_points = match engine.track("a1") {
                crate::persistence::codec::TrackRead::Present(p) => p.len(),
                _ => panic!("the track did not store"),
            };
            let body = serde_json::to_string(
                &["latlng", "time", "heartrate", "watts", "altitude"]
                    .iter()
                    .map(|k| series(k, stored_points))
                    .collect::<Vec<_>>(),
            )
            .expect("encode");

            // `set_stream_body` caches the body and writes the durable series
            // the reconstruction reads, so one call seeds both paths.
            engine.set_stream_body("a1", TYPES, &body).expect("seed");

            let cached = median_ms(|| {
                engine
                    .get_stream_body("a1", TYPES)
                    .expect("read")
                    .expect("cached")
                    .len()
            });
            let probe = engine.reconstruct_stream_body("a1", TYPES);
            assert!(
                probe.is_some(),
                "the reconstruction refused the selection at {stored_points} points"
            );
            let rebuilt = median_ms(|| {
                engine
                    .reconstruct_stream_body("a1", TYPES)
                    .map(|s| s.len())
                    .unwrap_or(0)
            });

            println!(
                "{stored_points:>6}  {:>10}  {cached:>9.2}  {rebuilt:>16.2}  {:>5.1}x",
                body.len(),
                rebuilt / cached.max(f64::MIN_POSITIVE)
            );
        }
    }

    /// Median of five, so one scheduling hiccup does not become the number.
    fn median_ms(mut run: impl FnMut() -> usize) -> f64 {
        let mut runs: Vec<f64> = (0..5)
            .map(|_| {
                let start = std::time::Instant::now();
                let n = run();
                assert!(n > 0, "the read answered nothing");
                start.elapsed().as_secs_f64() * 1000.0
            })
            .collect();
        runs.sort_by(|a, b| a.partial_cmp(b).expect("finite"));
        runs[2]
    }

    /// The activity a stored 42-day run snapshot names, or `None`.
    fn snapshot_activity(engine: &PersistentEngine) -> Option<String> {
        engine
            .db
            .query_row(
                "SELECT activity_id FROM pace_history WHERE sport_type = 'Run' AND window_days = 42",
                [],
                |row| row.get(0),
            )
            .expect("snapshot")
    }

    /// Scenario: a run curve whose end day, 2026-08-20, holds a morning run
    /// and an evening run the device recorded and intervals.icu serves under
    /// its own id. The critical speed fit is drawn through three points: two
    /// of a run three weeks back and one of the evening run. The morning run
    /// holds a point the fit does not use.
    ///
    /// Expected behaviour: the snapshot names the evening run by the device's
    /// id. When the fit also uses the morning run's point, two runs of the day
    /// moved it and it names neither, and a curve that lists no fit points
    /// names none.
    #[test]
    fn a_pace_snapshot_names_the_one_activity_of_its_day_the_fit_used() {
        let (_dir, engine) = engine();
        let day = 1_787_184_000;
        for (id, at) in [
            ("old", day - 19 * 86_400),
            ("morning", day + 28_800),
            ("device-evening", day + 64_800),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                         elapsed_time, elevation_gain, sport_type)
                     VALUES (?1, ?1, ?2, 5000, 1500, 1500, 0, 'Run')",
                    params![id, at],
                )
                .unwrap();
        }
        engine
            .db
            .execute(
                "INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
                 VALUES ('device-evening', 'intervals', 'i1', 'i-evening', 0)",
                [],
            )
            .unwrap();
        let body = |inputs: &str| {
            format!(
                r#"{{"list":[{{"end_date_local":"2026-08-20T00:00:00",
                "activity_id":["old","morning","i-evening","old"],
                "paceModels":[{{"type":"CS","criticalSpeed":4.2,"dPrime":180,"r2":0.97{inputs}}}]}}]}}"#
            )
        };

        engine
            .set_curve_body(
                CurveKind::Pace,
                "Run",
                42,
                false,
                &body(r#","inputPointIndexes":[0,2,3]"#),
            )
            .unwrap();
        assert_eq!(
            snapshot_activity(&engine).as_deref(),
            Some("device-evening")
        );

        engine
            .set_curve_body(
                CurveKind::Pace,
                "Run",
                42,
                false,
                &body(r#","inputPointIndexes":[1,2,3]"#),
            )
            .unwrap();
        assert_eq!(snapshot_activity(&engine), None);

        engine
            .set_curve_body(CurveKind::Pace, "Run", 42, false, &body(""))
            .unwrap();
        assert_eq!(snapshot_activity(&engine), None);
    }

    /// A narrow selection must never be served for a wide one. The body cache
    /// keys on the selection, and the durable store answers only a selection
    /// every series of which it holds.
    #[test]
    fn a_narrow_store_never_answers_a_wide_selection() {
        let (_dir, engine) = engine();
        engine
            .set_stream_body("a1", "watts", r#"[{"type":"watts","data":[100,110]}]"#)
            .unwrap();

        assert!(engine.read_stream_body("a1", "watts").unwrap().is_some());
        // heartrate was never fetched, so the pair is unanswerable and the
        // caller must go and get it.
        assert!(
            engine
                .read_stream_body("a1", "watts,heartrate")
                .unwrap()
                .is_none()
        );
    }

    /// A stored series is addressed positionally against the track, so one that
    /// disagrees with it is not in the same index space and must not be served
    /// beside it.
    #[test]
    fn a_series_that_disagrees_with_the_track_is_not_served_with_it() {
        let (_dir, engine) = engine();
        let points = vec![
            crate::GpsPoint {
                latitude: 1.0,
                longitude: 2.0,
                elevation: Some(10.0),
            },
            crate::GpsPoint {
                latitude: 1.1,
                longitude: 2.1,
                elevation: Some(11.0),
            },
        ];
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES ('a1', 'Ride', 0, 0, 0, 0)",
                [],
            )
            .unwrap();
        engine
            .store_gps_track("a1", &points, Some(Origin::INTERVALS))
            .unwrap();
        engine
            .store_activity_streams(
                "a1",
                &[crate::net::types::StreamDto {
                    kind: "watts".to_string(),
                    data: vec![Some(100.0), Some(110.0), Some(120.0)],
                    data2: None,
                    lists: None,
                }],
            )
            .unwrap();

        assert!(
            engine
                .read_stream_body("a1", "latlng,watts")
                .unwrap()
                .is_none()
        );
        // The same series alone is still servable: nothing is being addressed
        // against the track there.
        assert!(engine.read_stream_body("a1", "watts").unwrap().is_some());
    }

    /// The reader keeps carrying a misaligned series and the writer does not
    /// refuse it, on one condition: the drop is never silent. Two sites here
    /// drop one, and a warning is the only evidence an athlete's missing chart
    /// would ever leave.
    #[test]
    fn a_misaligned_stored_series_is_dropped_out_loud() {
        crate::test_log::capturing();
        let (_dir, engine) = engine();
        seed_two_point_track(&engine, "loud-watts");
        engine
            .store_activity_streams(
                "loud-watts",
                &[crate::net::types::StreamDto {
                    kind: "watts".to_string(),
                    data: vec![Some(100.0), Some(110.0), Some(120.0)],
                    data2: None,
                    lists: None,
                }],
            )
            .unwrap();

        assert!(
            engine
                .read_stream_body("loud-watts", "latlng,watts")
                .unwrap()
                .is_none(),
            "the behaviour is unchanged: the pair is still not served"
        );
        let said = crate::test_log::warnings_with("loud-watts");
        assert_eq!(
            said.len(),
            1,
            "one warning naming the activity, the series and both lengths: {said:?}"
        );
        assert!(
            said[0].contains("watts") && said[0].contains('3') && said[0].contains('2'),
            "the warning has to carry the kind and both lengths: {}",
            said[0]
        );
    }

    /// The time guard drops only the scrubber and serves the rest, so the
    /// detail screen gets a body with no cursor and, until now, no reason.
    #[test]
    fn a_misaligned_time_stream_is_dropped_out_loud() {
        crate::test_log::capturing();
        let (_dir, engine) = engine();
        seed_two_point_track(&engine, "loud-time");
        engine.store_time_stream("loud-time", &[0, 1, 2]).unwrap();

        let body = engine
            .read_stream_body("loud-time", "latlng,time")
            .unwrap()
            .expect("the track still serves");
        assert!(
            !body.contains("\"time\""),
            "the behaviour is unchanged: the misaligned clock is left out"
        );
        let said = crate::test_log::warnings_with("loud-time");
        assert_eq!(said.len(), 1, "one warning: {said:?}");
        assert!(
            said[0].contains("time") && said[0].contains('3') && said[0].contains('2'),
            "the warning has to carry the kind and both lengths: {}",
            said[0]
        );
    }

    /// A two-point track under `id`, the shortest thing both reader guards
    /// measure a series against.
    fn seed_two_point_track(engine: &PersistentEngine, id: &str) {
        let points = vec![
            crate::GpsPoint {
                latitude: 1.0,
                longitude: 2.0,
                elevation: Some(10.0),
            },
            crate::GpsPoint {
                latitude: 1.1,
                longitude: 2.1,
                elevation: Some(11.0),
            },
        ];
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?, 'Ride', 0, 0, 0, 0)",
                [id],
            )
            .unwrap();
        engine
            .store_gps_track(id, &points, Some(Origin::INTERVALS))
            .unwrap();
    }

    #[test]
    fn clearing_empties_the_stream_store() {
        let (_dir, mut engine) = engine();
        engine
            .set_stream_body("a1", "watts", r#"[{"type":"watts","data":[1]}]"#)
            .unwrap();
        assert!(!engine.stored_stream_kinds("a1").unwrap().is_empty());

        engine.clear().unwrap();
        assert!(engine.stored_stream_kinds("a1").unwrap().is_empty());
    }

    #[test]
    fn interval_bodies_round_trip() {
        let (_dir, mut engine) = engine();
        assert!(engine.get_interval_body("a1").unwrap().is_none());

        engine.set_interval_body("a1", r#"{"id":"a1"}"#).unwrap();
        assert_eq!(
            engine.get_interval_body("a1").unwrap().as_deref(),
            Some(r#"{"id":"a1"}"#)
        );
    }

    #[test]
    fn calendar_events_outside_the_replaced_window_survive() {
        let (_dir, mut engine) = engine();
        engine
            .replace_calendar_events(
                1_600_000_000,
                1_600_100_000,
                &[("old".to_string(), 1_600_050_000, "kept".to_string())],
            )
            .unwrap();
        engine
            .replace_calendar_events(
                1_700_000_000,
                1_700_600_000,
                &[("new".to_string(), 1_700_100_000, "fresh".to_string())],
            )
            .unwrap();

        assert_eq!(
            engine
                .get_calendar_event_bodies(1_600_000_000, 1_600_100_000)
                .unwrap(),
            vec!["kept".to_string()]
        );
    }

    // Reconstruction from `gps_tracks` and `time_streams`. Every ingested
    // activity already has its points on device, so a preview that misses the
    // body cache has no reason to pay for the same bytes twice.

    fn elevated_track(n: usize) -> Vec<crate::GpsPoint> {
        (0..n)
            .map(|i| {
                crate::GpsPoint::with_elevation(
                    46.2 + i as f64 * 0.001,
                    7.35 + i as f64 * 0.001,
                    100.0 + i as f64,
                )
            })
            .collect()
    }

    fn series<'a>(
        items: &'a [crate::net::types::StreamDto],
        kind: &str,
    ) -> Option<&'a crate::net::types::StreamDto> {
        items.iter().find(|s| s.kind == kind)
    }

    fn parse_body(raw: &str) -> Vec<crate::net::types::StreamDto> {
        serde_json::from_str(raw).expect("reconstruction is an intervals.icu stream array")
    }

    #[test]
    fn a_time_stream_of_the_wrong_length_is_dropped_rather_than_misaligned() {
        let (_dir, mut engine) = engine();
        engine
            .add_activity("a1".to_string(), elevated_track(4), "cycling".to_string())
            .unwrap();
        engine.set_time_streams_flat(&["a1".to_string()], &[0, 5], &[0]);

        let raw = engine
            .read_stream_body("a1", "latlng,time")
            .unwrap()
            .unwrap();
        let items = parse_body(&raw);
        // A scrubber on the wrong index space is worse than no scrubber, but
        // the line still draws.
        assert!(series(&items, "time").is_none());
        assert!(series(&items, "latlng").is_some());
    }
}
