//! The durable per-activity stream store.
//!
//! `stream_bodies` is a cache of the raw payloads the server sent, with a
//! ceiling, so a fifty-first activity evicts the fiftieth. This is the store
//! the athlete sizes instead: one row per activity and series, packed with the
//! quantised codec, kept for every activity the library holds.
//!
//! It holds the series a track cannot. Coordinates, elevation and time already
//! live in `gps_tracks` and `time_streams` and are reconstructed from there, so
//! storing them again would pay twice for the same samples. An activity with no
//! track has nothing to reconstruct from, so its rows keep the server's own
//! sample index and carry the `time` series that addresses it ([`SeriesIndex`]).

use crate::persistence::sql::question_marks;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::ride_parts::Part;
use super::source_kind::Origin;
use super::{PersistentEngine, codec};
use crate::net::intervals::endpoints::DEFAULT_STREAM_TYPES;
use crate::net::types::StreamDto;
use crate::persistence::ride_sources::refillable_sql;

/// The weather series, as an SQL list. The library ask named them only after
/// 0.4.1 shipped, so a library stocked before then holds none of them.
macro_rules! weather_series_sql {
    () => {
        "'wind_speed','wind_gust','wind_deg','weather_temp','feels_like'"
    };
}

/// The weather series, which the library ask named only after 0.4.1 shipped.
pub(crate) const WEATHER_SERIES: [&str; 5] = [
    "wind_speed",
    "wind_gust",
    "wind_deg",
    "weather_temp",
    "feels_like",
];

/// Whether `a.id` is owed the weather ask: its track is stored, its body says
/// upstream holds weather, it holds series in the track's index and no weather
/// series, and no answer to the weather ask has come back since its version
/// last changed. A `time` row marks rows in the server's own index, which a
/// write in the track's index would replace, so such an activity is not owed.
macro_rules! weather_owed_sql {
    () => {
        concat!(
            "(g.activity_id IS NOT NULL
              AND COALESCE(b.weather_asked, 0) = 0
              AND NOT EXISTS (
                     SELECT 1 FROM activity_streams s
                      WHERE s.activity_id = a.id
                        AND s.kind IN ('time',",
            weather_series_sql!(),
            "))
              AND EXISTS (
                     SELECT 1 FROM activity_streams s WHERE s.activity_id = a.id)
              AND EXISTS (
                     SELECT 1 FROM activity_bodies ab
                      WHERE ab.activity_id = a.id
                        AND json_valid(ab.raw)
                        AND json_extract(ab.raw, '$.has_weather') = 1))"
        )
    };
}

pub(crate) mod pooled {
    use super::*;

    pub(crate) fn activity_streams(
        conn: &Connection,
        activity_id: &str,
    ) -> SqlResult<Vec<StreamDto>> {
        let mut stmt = conn.prepare(
            "SELECT kind, data FROM activity_streams WHERE activity_id = ? ORDER BY kind",
        )?;
        let rows = stmt.query_map(params![activity_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (kind, blob) = row?;
            match codec::decode_stored_series(conn, activity_id, &kind, &blob) {
                Some(data) => out.push(StreamDto {
                    kind,
                    data,
                    data2: None,
                    lists: None,
                }),
                None => log::warn!(
                    "veloqrs: [Streams] {} series for {} did not decode, dropping it",
                    kind,
                    activity_id
                ),
            }
        }
        Ok(out)
    }

    /// One stored series of an activity, in its track's index, or `None` when
    /// the activity holds none or the row does not decode.
    pub(crate) fn activity_series(
        conn: &Connection,
        activity_id: &str,
        kind: &str,
    ) -> Option<Vec<Option<f64>>> {
        let blob: Vec<u8> = conn
            .query_row(
                "SELECT data FROM activity_streams WHERE activity_id = ?1 AND kind = ?2",
                params![activity_id, kind],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten()?;
        let decoded = codec::decode_stored_series(conn, activity_id, kind, &blob);
        if decoded.is_none() {
            log::warn!("veloqrs: [Streams] {kind} series for {activity_id} did not decode");
        }
        decoded
    }

    pub(crate) fn store_bytes(conn: &Connection) -> SqlResult<i64> {
        conn.query_row(
            "SELECT COALESCE(SUM(LENGTH(data)), 0) FROM activity_streams",
            [],
            |r| r.get(0),
        )
    }

    pub(crate) fn backfill_remaining(conn: &Connection, attempt_limit: u32) -> SqlResult<usize> {
        let count: i64 =
            conn.query_row(&stream_gap_count_sql(), params![attempt_limit], |row| {
                row.get(0)
            })?;
        Ok(count.max(0) as usize)
    }

    /// Which of `ids` the stream backfill owes an ask, through the same rows as
    /// its queue, so a track another pass asks for whole is one this pass
    /// would have asked for anyway.
    pub(crate) fn owed_among(
        conn: &Connection,
        ids: &[String],
        attempt_limit: u32,
    ) -> SqlResult<std::collections::HashSet<String>> {
        let mut owed = std::collections::HashSet::new();
        for chunk in ids.chunks(500) {
            let placeholders = question_marks(chunk.len());
            let sql = format!("SELECT a.id {STREAM_GAP_FROM_WHERE} AND a.id IN ({placeholders})");
            let mut values: Vec<rusqlite::types::Value> = vec![i64::from(attempt_limit).into()];
            values.extend(chunk.iter().map(|id| id.clone().into()));
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(rusqlite::params_from_iter(values), |row| {
                row.get::<_, String>(0)
            })?;
            for row in rows {
                owed.insert(row?);
            }
        }
        Ok(owed)
    }

    /// The queue's length and what it would download, read through the same
    /// rows as the count so the two cannot describe different queues.
    ///
    /// An activity whose stored body lists requested series is counted as
    /// those series times its samples: the clock's sample count, else the
    /// track's, else its moving seconds. One with no body, no list, or a list
    /// naming nothing requested is counted as moving seconds for the flat rate,
    /// so it is never priced at nothing. An activity owed only the weather
    /// ask is counted as the weather series its body lists.
    pub(crate) fn backfill_estimate(
        conn: &Connection,
        attempt_limit: u32,
    ) -> SqlResult<BackfillEstimate> {
        let weather = weather_series_sql!();
        let (count, series_samples, unlisted_seconds): (i64, i64, i64) = conn.query_row(
            &format!(
                "SELECT COUNT(*),
                        COALESCE(SUM(CASE WHEN listed > 0 THEN listed * samples END), 0),
                        COALESCE(SUM(CASE WHEN listed > 0 THEN 0 ELSE moving END), 0)
                   FROM (SELECT
                           (SELECT COUNT(*)
                              FROM activity_bodies ab,
                                   json_each(CASE WHEN json_valid(ab.raw) THEN ab.raw END,
                                             '$.stream_types') st
                             WHERE ab.activity_id = a.id
                               AND st.type = 'text'
                               AND instr(',' || ?2 || ',', ',' || st.value || ',') > 0
                               AND (st.value IN ({weather})
                                    OR NOT EXISTS (SELECT 1 FROM activity_streams s
                                                    WHERE s.activity_id = a.id)))
                             AS listed,
                           COALESCE((SELECT t.point_count FROM time_streams t
                                      WHERE t.activity_id = a.id),
                                    g.point_count,
                                    (SELECT m.moving_time FROM activity_metrics m
                                      WHERE m.activity_id = a.id),
                                    0) AS samples,
                           COALESCE((SELECT m.moving_time FROM activity_metrics m
                                      WHERE m.activity_id = a.id), 0) AS moving
                         {STREAM_GAP_FROM_WHERE})"
            ),
            params![attempt_limit, DEFAULT_STREAM_TYPES],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        Ok(BackfillEstimate {
            owed: count.max(0) as usize,
            series_samples: series_samples.max(0) as u64,
            unlisted_seconds: unlisted_seconds.max(0) as u64,
        })
    }
}

/// What the owed stream queue holds, in the units its price is set in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct BackfillEstimate {
    /// Activities owed.
    pub owed: usize,
    /// The requested series each listed activity's body names, times its
    /// samples, summed.
    pub series_samples: u64,
    /// Moving seconds of the activities whose body names no requested series.
    pub unlisted_seconds: u64,
}

/// Whether intervals.icu sends `activity_id`'s track and series again, by the
/// same rule as the stream backfill queue: a repair lets a damaged part go
/// only where that queue, or the track fetch, will ask for it again.
pub(crate) fn source_refills(conn: &Connection, activity_id: &str) -> SqlResult<bool> {
    conn.prepare_cached(concat!(
        "SELECT EXISTS (SELECT 1 FROM activities a WHERE a.id = ?1
            AND a.id NOT LIKE 'demo-%' AND ",
        refillable_sql!(),
        ")"
    ))?
    .query_row(params![activity_id], |row| row.get(0))
}

/// The rows the stream backfill still has to ask about, shared by the queue
/// and its count so the two cannot disagree. `?1` is the attempt limit.
///
/// An activity is a candidate when its track is stored, or when it has none and
/// the census says upstream holds a series for it. An activity upstream holds
/// a track for that this device has not stored yet belongs to the track fetch,
/// which widens for it. An activity that holds series is a candidate only for
/// the weather ask (`weather_owed_sql`).
///
/// Whether a row is upstream is `origin::intervals_upstream` over the id
/// held in `ride_sources`, so a key minted here that no id names waits. Demo rows are out: they carry no upstream copy and demo mode
/// holds no credential, so nothing could fetch a series for them.
pub(crate) const STREAM_GAP_FROM_WHERE: &str = concat!(
    "FROM activities a
               LEFT JOIN gps_tracks g ON g.activity_id = a.id
               LEFT JOIN activity_stream_backfill b ON b.activity_id = a.id
              WHERE (((g.activity_id IS NOT NULL
                       OR EXISTS (
                          SELECT 1 FROM activity_census c
                           WHERE (c.intervals_id = a.id OR ",
    crate::persistence::ride_sources::intervals_names_sql!("a.id", "c.intervals_id"),
    ")
                             AND c.has_series = 1 AND c.has_latlng = 0))
                      AND NOT EXISTS (
                          SELECT 1 FROM activity_streams s WHERE s.activity_id = a.id))
                     OR ",
    weather_owed_sql!(),
    ")
                AND a.id NOT LIKE 'demo-%'
                AND ",
    refillable_sql!(),
    "
                AND COALESCE(b.attempts, 0) < ?1
                AND COALESCE(b.withheld, 0) = 0
                AND NOT EXISTS (
                        SELECT 1 FROM activity_held_back hb WHERE hb.activity_id = a.id)
                AND NOT ",
    crate::persistence::job_skips::left_alone_sql!("streamBackfill", "a.id")
);

/// The version of the activity bound to `?1` that the census names now, under
/// either of its ids. NULL when the census holds no row for it.
const STREAM_CENSUS_VERSION: &str = concat!(
    "SELECT c.icu_sync_date FROM activity_census c
     WHERE (c.intervals_id = ?1 OR ",
    crate::persistence::ride_sources::intervals_names_sql!("?1", "c.intervals_id"),
    ")
     LIMIT 1"
);

/// The write behind [`PersistentEngine::reopen_changed_streams`], over any
/// connection so a census write can run it inside its own transaction.
pub(super) fn reopen_changed_streams_on(conn: &Connection) -> SqlResult<u64> {
    const NOW: &str = concat!(
        "(SELECT c.icu_sync_date FROM activity_census c
          WHERE (c.intervals_id = activity_stream_backfill.activity_id OR ",
        crate::persistence::ride_sources::intervals_names_sql!(
            "activity_stream_backfill.activity_id",
            "c.intervals_id"
        ),
        ")
          LIMIT 1)"
    );
    let reopened = conn.execute(
        &format!(
            "DELETE FROM activity_stream_backfill
              WHERE settled_version IS NOT NULL
                AND {NOW} IS NOT NULL
                AND {NOW} IS NOT settled_version"
        ),
        [],
    )?;
    Ok(reopened as u64)
}

/// The queue read, in the order the athlete watches it fill. An activity that
/// holds series is in the queue only for the weather ask, so holding any is
/// what marks the weather ask.
pub(crate) fn stream_gap_queue_sql() -> String {
    format!(
        "SELECT a.id, g.point_count,
                EXISTS (SELECT 1 FROM activity_streams s WHERE s.activity_id = a.id)
         {STREAM_GAP_FROM_WHERE}
              ORDER BY a.start_date IS NULL, a.start_date DESC, a.id"
    )
}

/// The count read: no order, so it never materialises the rows to sort them.
pub(crate) fn stream_gap_count_sql() -> String {
    format!("SELECT COUNT(*) {STREAM_GAP_FROM_WHERE}")
}

/// Series that come out of the track and its time stream rather than out of
/// this store. The writers skip them for an activity with a track, since
/// storing them would hold the same samples twice, and the reader rebuilds them
/// from the track without looking for a stored copy. Anything outside this set
/// only arrives as a fetched body.
pub const FROM_THE_TRACK: [&str; 4] = ["latlng", "altitude", "fixed_altitude", "time"];

/// Whether every fetch that stocked an activity with a track asked upstream
/// for `kind`. The wide sync and the stream pass both ask for the whole
/// [`DEFAULT_STREAM_TYPES`] set and store every non-empty series in the
/// answer, so for an activity they stocked, a series in that set with no row
/// is one upstream does not hold. A series outside it was never asked about.
///
/// The weather series are left out: a library stocked before the set named
/// them holds none, so a missing weather row may be one the stream pass's
/// weather ask has not reached yet.
pub(crate) fn stocking_asks_for(kind: &str) -> bool {
    !WEATHER_SERIES.contains(&kind) && DEFAULT_STREAM_TYPES.split(',').any(|asked| asked == kind)
}

/// The index one activity's stored series are addressed by.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SeriesIndex {
    /// The stored track's points, `latlng`'s mask applied. The track and its
    /// time stream answer [`FROM_THE_TRACK`], so none of those is stored.
    Track,
    /// The server's own samples, for an activity with no track. Its `time`
    /// series is stored with the rest, and a `time` row is what marks an
    /// activity's rows as in this index: the track index never stores one.
    Samples,
}

/// The rows one activity's response becomes: each series the index does not
/// already answer, packed with the quantised codec. In the track index that is
/// everything outside [`FROM_THE_TRACK`]; in the server's samples it is every
/// series but coordinates, which an activity with no track has none of. An
/// empty series is left out, because a row of nothing would report the
/// activity as stocked.
///
/// This is the one place the packing rule lives, so a diagnostic that sizes
/// the store measures exactly what the store writes.
pub fn pack_activity_streams(raw: &[StreamDto], index: SeriesIndex) -> Vec<(&str, Vec<u8>, usize)> {
    raw.iter()
        .filter(|s| !s.data.is_empty() || s.lists.as_ref().is_some_and(|l| !l.is_empty()))
        .filter(|s| match index {
            // The corrected altitude is the one track series with no other
            // home, since the track holds the recorded one.
            SeriesIndex::Track => {
                !FROM_THE_TRACK.contains(&s.kind.as_str()) || s.kind == "fixed_altitude"
            }
            SeriesIndex::Samples => s.kind != "latlng",
        })
        .map(|s| match &s.lists {
            Some(lists) => (
                s.kind.as_str(),
                codec::encode_list_series(lists),
                lists.len(),
            ),
            None => (
                s.kind.as_str(),
                codec::encode_series_exact(&s.data),
                s.data.len(),
            ),
        })
        .collect()
}

/// One activity the stream backfill owes an ask, with the track length the
/// answer has to match.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamGap {
    pub activity_id: String,
    /// Samples the stored track holds. A response that covers a different
    /// number is a re-processed activity, not this one's series. `None` for
    /// an activity with no track, whose series stay in the server's own
    /// sample index.
    pub point_count: Option<usize>,
    /// The activity holds its series and is owed only the weather series,
    /// which the ask that stocked it did not name. Always with a
    /// `point_count`.
    pub weather_only: bool,
}

/// The device's wall clock now, stamped as UTC: the space an activity's
/// `start_date` is stored in. A true instant against that column slides the
/// window by the zone offset.
pub(crate) fn wall_now_seconds() -> i64 {
    crate::clock::Clock::now().now_wall_seconds
}

impl PersistentEngine {
    /// Store the series intervals.icu sent for one activity, in its track's
    /// index, replacing whatever it held. Series the track already answers are skipped, and an
    /// empty series is not stored at all: a row of nothing would report the
    /// activity as stocked and stop the fetch that would fill it.
    pub fn store_activity_streams(&self, activity_id: &str, raw: &[StreamDto]) -> SqlResult<()> {
        self.store_streams_in(activity_id, raw, SeriesIndex::Track)
    }

    /// Store the series intervals.icu sent for an activity with no track, in
    /// the server's own sample index, `time` among them. `raw` is what
    /// [`crate::net::types::trackless_series`] kept.
    pub fn store_trackless_streams(&self, activity_id: &str, raw: &[StreamDto]) -> SqlResult<()> {
        self.store_streams_in(activity_id, raw, SeriesIndex::Samples)
    }

    fn store_streams_in(
        &self,
        activity_id: &str,
        raw: &[StreamDto],
        index: SeriesIndex,
    ) -> SqlResult<()> {
        // One transaction for the body. A series per autocommit paid an fsync
        // apiece under the engine lock, and the prune paid another, so an
        // activity with four series held every screen read out five times.
        crate::persistence::begin_write_txn(&self.db)?;
        match self.write_activity_streams(activity_id, raw, index, Some(Origin::INTERVALS)) {
            Ok(()) => super::commit_write_txn(&self.db)?,
            Err(e) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(e);
            }
        }
        Ok(())
    }

    /// The write itself, with no transaction of its own, so a caller that is
    /// already inside one commits the streams alongside its own rows.
    ///
    /// `origin` is what gave the series. `None` is a repair that puts back
    /// what the ride held, so the series stay known as they were.
    pub(super) fn write_activity_streams(
        &self,
        activity_id: &str,
        raw: &[StreamDto],
        index: SeriesIndex,
        origin: Option<Origin>,
    ) -> SqlResult<()> {
        self.write_streams_as(activity_id, raw, index, origin, None)
    }

    /// [`Self::write_activity_streams`] for readings a second recording fills
    /// where the ride held none: each row names `filled.0` and the lag
    /// `filled.1` it was read at, and the stamp of the ride's series stays with
    /// what gave the rest of them.
    pub(super) fn write_filled_streams(
        &self,
        activity_id: &str,
        raw: &[StreamDto],
        index: SeriesIndex,
        filled: (Origin, i64),
    ) -> SqlResult<()> {
        self.write_streams_as(activity_id, raw, index, None, Some(filled))
    }

    /// The write behind both. A row written with no `filled` is its ride's own
    /// reading, so rewriting one clears what filled it before.
    fn write_streams_as(
        &self,
        activity_id: &str,
        raw: &[StreamDto],
        index: SeriesIndex,
        origin: Option<Origin>,
        filled: Option<(Origin, i64)>,
    ) -> SqlResult<()> {
        let packed = pack_activity_streams(raw, index);
        let wrote = !packed.is_empty();
        if index == SeriesIndex::Track && wrote {
            // Rows in the server's index are addressed against other samples,
            // so none of them may stay beside these. An activity stored
            // without a track that later gains one is the case: its rows would
            // otherwise be read against the track's points. The other way
            // round needs nothing, since a server-index write is only made for
            // an activity with no track to have indexed anything by.
            self.db.execute(
                "DELETE FROM activity_streams WHERE activity_id = ?1
                   AND EXISTS (SELECT 1 FROM activity_streams
                                WHERE activity_id = ?1 AND kind = 'time')",
                params![activity_id],
            )?;
        }
        for (kind, blob, samples) in packed {
            let mean = match kind {
                "heartrate" => Some("avg_hr"),
                "watts" => Some("avg_power"),
                _ => None,
            };
            if let Some(mean) = mean {
                // A mean taken from a stored series stands until other bytes
                // replace that series. A series arriving where none was stored
                // leaves a recorded mean alone: it may be the one kept after
                // the streams were pruned, which no series can give back.
                self.db.execute(
                    &format!(
                        "UPDATE section_activities SET {mean} = NULL
                         WHERE activity_id = ?1 AND {mean} IS NOT NULL
                           AND EXISTS (SELECT 1 FROM activity_streams
                                       WHERE activity_id = ?1 AND kind = ?2 AND data IS NOT ?3)"
                    ),
                    params![activity_id, kind, blob],
                )?;
            }
            self.db.execute(
                "INSERT INTO activity_streams
                    (activity_id, kind, data, sample_count, updated_at, filled_from, filled_lag)
                 VALUES (?, ?, ?, ?, strftime('%s', 'now'), ?, ?)
                 ON CONFLICT(activity_id, kind) DO UPDATE SET
                    data = excluded.data,
                    sample_count = excluded.sample_count,
                    updated_at = excluded.updated_at,
                    filled_from = excluded.filled_from,
                    filled_lag = excluded.filled_lag",
                params![
                    activity_id,
                    kind,
                    blob,
                    samples as i64,
                    filled.map(|(from, _)| from.as_str()),
                    filled.map(|(_, lag)| lag)
                ],
            )?;
            // A new series may cover the traversals the old one left empty.
            let cleared = match kind {
                "heartrate" => "hr_empty",
                "watts" => "power_empty",
                _ => continue,
            };
            self.db.execute(
                &format!("UPDATE section_activities SET {cleared} = 0 WHERE activity_id = ? AND {cleared} = 1"),
                params![activity_id],
            )?;
        }
        if wrote && let Some(origin) = origin {
            super::ride_parts::stamp_now(&self.db, activity_id, Part::Series, origin)?;
        }
        // A failure to summarise leaves the streams written: the figures are
        // derived.
        if wrote
            && let Err(e) = super::fitness::curves_local::summarise_streamed(&self.db, activity_id)
        {
            log::warn!("[Streams] {activity_id}: ride curve figures not kept: {e}");
        }
        Ok(())
    }

    /// The stored series of one activity, in the order they were written.
    ///
    /// A blob that will not decode is dropped rather than returned empty: an
    /// empty series reads downstream as "the ride had no power", which is a
    /// different claim from "this row is unreadable".
    pub fn load_activity_streams(&self, activity_id: &str) -> SqlResult<Vec<StreamDto>> {
        pooled::activity_streams(&self.db, activity_id)
    }

    /// Which of the wanted series this store can answer for an activity.
    pub fn stored_stream_kinds(&self, activity_id: &str) -> SqlResult<Vec<String>> {
        let mut stmt = self
            .db
            .prepare("SELECT kind FROM activity_streams WHERE activity_id = ?")?;
        let rows = stmt.query_map(params![activity_id], |r| r.get::<_, String>(0))?;
        rows.collect()
    }

    /// One activity the stream backfill still has to ask about: what the sync
    /// would have widened for today and has no stored series for.
    ///
    /// Derived on every call rather than held anywhere, so an interrupted pass
    /// resumes with no bookkeeping and an activity the athlete's detail screen
    /// stocked in the meantime leaves the queue on its own.
    ///
    /// An activity with no track is listed when the census says upstream holds
    /// a series for it, with no `point_count`: its series keep the server's
    /// own index.
    ///
    /// `point_count` rides along because the fetch has to check the series it
    /// gets back still covers the track it will be addressed against. Newest
    /// first, so an athlete watching the progress sees the activities they
    /// care about most fill in first.
    pub fn activities_missing_streams(&self, attempt_limit: u32) -> SqlResult<Vec<StreamGap>> {
        let mut stmt = self.db.prepare(&stream_gap_queue_sql())?;
        let rows = stmt.query_map(params![attempt_limit], |row| {
            Ok(StreamGap {
                activity_id: row.get(0)?,
                point_count: row.get::<_, Option<i64>>(1)?.map(|n| n.max(0) as usize),
                weather_only: row.get(2)?,
            })
        })?;
        rows.collect()
    }

    /// How many activities the stream backfill still has to ask about.
    pub fn stream_backfill_remaining(&self, attempt_limit: u32) -> SqlResult<usize> {
        pooled::backfill_remaining(&self.db, attempt_limit)
    }

    /// Count one ask that settled nothing against an activity, so an activity
    /// upstream carries no extra series for eventually leaves the queue.
    ///
    /// An ask that stored something never reaches here: the stored rows are
    /// what take it out of the queue, and they say more than a count could.
    pub fn record_stream_backfill_attempt(&self, activity_id: &str) -> SqlResult<()> {
        self.db.execute(
            &format!(
                "INSERT INTO activity_stream_backfill
                    (activity_id, attempts, updated_at, settled_version)
                 VALUES (?1, 1, strftime('%s', 'now'), ({STREAM_CENSUS_VERSION}))
                 ON CONFLICT(activity_id) DO UPDATE SET
                    attempts = attempts + 1,
                    failure = NULL,
                    unreachable = 0,
                    settled_version = excluded.settled_version,
                    updated_at = excluded.updated_at"
            ),
            params![activity_id],
        )?;
        Ok(())
    }

    /// Count one ask that failed for a cause the athlete can read, and keep
    /// the reason so the job's error list names the activity and says why.
    /// The ask counts against the attempt limit like any other that settled
    /// nothing. A later answer, empty or stored, ends the failure.
    pub fn record_stream_backfill_failure(&self, activity_id: &str, reason: &str) -> SqlResult<()> {
        self.count_stream_backfill_failure(activity_id, reason, false)
    }

    /// Count one ask the server or the connection failed while the link was
    /// known to work. It counts like any failure, and the row is marked so
    /// the athlete's Try again asks again for a series that never reached an
    /// answer.
    pub fn record_stream_backfill_unreachable(
        &self,
        activity_id: &str,
        reason: &str,
    ) -> SqlResult<()> {
        self.count_stream_backfill_failure(activity_id, reason, true)
    }

    fn count_stream_backfill_failure(
        &self,
        activity_id: &str,
        reason: &str,
        unreachable: bool,
    ) -> SqlResult<()> {
        self.db.execute(
            &format!(
                "INSERT INTO activity_stream_backfill
                    (activity_id, attempts, updated_at, settled_version, failure, unreachable)
                 VALUES (?1, 1, strftime('%s', 'now'), ({STREAM_CENSUS_VERSION}), ?2, ?3)
                 ON CONFLICT(activity_id) DO UPDATE SET
                    attempts = attempts + 1,
                    failure = excluded.failure,
                    unreachable = excluded.unreachable,
                    settled_version = excluded.settled_version,
                    updated_at = excluded.updated_at"
            ),
            params![activity_id, reason, unreachable],
        )?;
        Ok(())
    }

    /// Record that upstream answered the weather ask for an activity stocked
    /// before the library ask named the weather series, whether or not it sent
    /// any, so the pass does not ask again until the activity's version
    /// changes. Not an attempt: an answer settles the ask.
    pub fn record_weather_asked(&self, activity_id: &str) -> SqlResult<()> {
        self.db.execute(
            &format!(
                "INSERT INTO activity_stream_backfill
                    (activity_id, attempts, updated_at, settled_version, weather_asked)
                 VALUES (?1, 0, strftime('%s', 'now'), ({STREAM_CENSUS_VERSION}), 1)
                 ON CONFLICT(activity_id) DO UPDATE SET
                    weather_asked = 1,
                    failure = NULL,
                    unreachable = 0,
                    settled_version = excluded.settled_version,
                    updated_at = excluded.updated_at"
            ),
            params![activity_id],
        )?;
        Ok(())
    }

    /// Record that upstream refused the series with a 403, which says nothing
    /// about the activity. It is not an attempt and never retires the
    /// activity: it leaves the queue until the activity's version changes or
    /// the athlete asks again.
    pub fn withhold_stream_backfill(&self, activity_id: &str) -> SqlResult<()> {
        self.db.execute(
            &format!(
                "INSERT INTO activity_stream_backfill
                    (activity_id, attempts, updated_at, withheld, settled_version)
                 VALUES (?1, 0, strftime('%s', 'now'), 1, ({STREAM_CENSUS_VERSION}))
                 ON CONFLICT(activity_id) DO UPDATE SET
                    withheld = 1,
                    settled_version = excluded.settled_version,
                    updated_at = excluded.updated_at"
            ),
            params![activity_id],
        )?;
        Ok(())
    }

    /// Ask again for every series upstream withheld, that was unreachable or
    /// that ran out of attempts by failing, on the athlete's request. A series
    /// upstream answered for stays settled.
    pub(super) fn release_withheld_streams(&self) -> SqlResult<u64> {
        release_withheld_streams_on(&self.db)
    }

    /// Record that an answer to the full series ask carried nothing this store
    /// keeps, as if the stream backfill had asked `attempt_limit` times. The
    /// pass would ask the same question and get the same answer, so it leaves
    /// the queue rather than costing another request.
    pub fn settle_stream_backfill(&self, activity_id: &str, attempt_limit: u32) -> SqlResult<()> {
        self.db.execute(
            &format!(
                "INSERT INTO activity_stream_backfill
                    (activity_id, attempts, updated_at, settled_version)
                 VALUES (?1, ?2, strftime('%s', 'now'), ({STREAM_CENSUS_VERSION}))
                 ON CONFLICT(activity_id) DO UPDATE SET
                    attempts = MAX(attempts, excluded.attempts),
                    failure = NULL,
                    unreachable = 0,
                    settled_version = excluded.settled_version,
                    updated_at = excluded.updated_at"
            ),
            params![activity_id, attempt_limit],
        )?;
        Ok(())
    }

    /// Drop every stored series of one activity. A track about to be replaced
    /// by one of another length takes its series with it, since they address
    /// the points it is losing.
    pub fn drop_activity_streams(&self, activity_id: &str) -> SqlResult<()> {
        self.db.execute(
            "DELETE FROM activity_streams WHERE activity_id = ?1",
            params![activity_id],
        )?;
        super::ride_parts::clear(&self.db, activity_id, Part::Series)
    }

    /// Store what one intervals.icu streams answer carried for an activity with a stored
    /// track: its series and its clock, both in the track's index space, in
    /// one transaction. Returns whether the clock was stored.
    ///
    /// `clock` is stored only when it covers exactly the stored points, since
    /// a section times a traversal by indexing it with the track's own
    /// indices. An empty clock records that upstream has none, the zero-length
    /// row the clock pass writes, and only where no clock is stored yet.
    /// `None` leaves the clock alone. An activity with no stored track has
    /// nothing to address the series against, so nothing is written.
    pub fn store_track_series(
        &mut self,
        activity_id: &str,
        streams: &[StreamDto],
        clock: Option<&[u32]>,
    ) -> SqlResult<bool> {
        let points = self
            .track_point_counts(&[activity_id.to_string()])
            .get(activity_id)
            .copied();
        let Some(points) = points else {
            return Ok(false);
        };
        self.write_track_series(activity_id, streams, clock, points, |_| Ok(false))
    }

    /// The write behind [`Self::store_track_series`], with a write of the
    /// caller's own made inside the same transaction first. `alongside`
    /// answers whether it moved what the climb bests are measured from.
    /// `points` is the length the track has once `alongside` has run.
    pub(super) fn write_track_series(
        &mut self,
        activity_id: &str,
        streams: &[StreamDto],
        clock: Option<&[u32]>,
        points: usize,
        alongside: impl FnOnce(&Connection) -> SqlResult<bool>,
    ) -> SqlResult<bool> {
        let times = clock.unwrap_or_default();
        let clock_fits = !times.is_empty() && times.len() == points;
        let none_upstream =
            clock.is_some_and(|t| t.is_empty()) && self.load_time_stream(activity_id).is_none();
        if !times.is_empty() && !clock_fits {
            log::warn!(
                "veloqrs: [Streams] {activity_id} clock covers {} samples, the track {points}, not storing it",
                times.len()
            );
        }
        let clock_moved =
            clock_fits && self.load_time_stream(activity_id).as_deref() != Some(times);
        super::climb_bests::in_connection_write_txn(&self.db, |conn| {
            let climbs_moved = alongside(conn)?;
            if !streams.is_empty() {
                self.write_activity_streams(
                    activity_id,
                    streams,
                    SeriesIndex::Track,
                    Some(Origin::INTERVALS),
                )?;
            }
            if clock_fits || none_upstream {
                self.store_time_stream(activity_id, times)?;
            }
            if clock_moved {
                // The lap times the old clock produced must not survive it.
                self.clear_lap_times_for(&[activity_id.to_string()]);
            }
            if climbs_moved || clock_moved {
                super::climb_bests::refresh(conn, activity_id)?;
            }
            Ok(())
        })?;
        if clock_fits {
            self.time_streams
                .put(activity_id.to_string(), times.to_vec());
            if clock_moved {
                // The lift veto reads the clock, so a cut made without it
                // has to be made again.
                self.evict_processed_activity_ids(&[activity_id.to_string()]);
            }
            self.invalidate_perf_cache();
        }
        Ok(clock_fits)
    }

    /// Let every stored series of one ride go, with what the backfill recorded
    /// of asking for them, so the ride is back in the backfill queue. The
    /// queue asks only for a ride that holds no series, so one damaged series
    /// takes the rest with it.
    pub(crate) fn withdraw_series(&mut self, activity_id: &str) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        for table in ["activity_streams", "activity_stream_backfill"] {
            tx.execute(
                &format!("DELETE FROM {table} WHERE activity_id = ?1"),
                params![activity_id],
            )?;
        }
        super::ride_parts::clear(&tx, activity_id, Part::Series)?;
        tx.commit()?;
        self.invalidate_perf_cache();
        Ok(())
    }

    /// Write one series of a ride back over a stored row that failed its
    /// check, in the index the ride's series are stored in. False when the
    /// series packs to nothing.
    pub(crate) fn restore_stored_series(
        &mut self,
        activity_id: &str,
        series: &StreamDto,
    ) -> SqlResult<bool> {
        self.write_stored_series(activity_id, std::slice::from_ref(series), None)
    }

    /// Write a ride's series again as the current code derives them from
    /// `origin`, in the index the ride's series are stored in, and stamp the
    /// series as `origin`'s at the current version. A stored kind `series`
    /// does not carry is kept. False when the series pack to nothing.
    pub(crate) fn rederive_stored_series(
        &mut self,
        activity_id: &str,
        series: &[StreamDto],
        origin: Origin,
    ) -> SqlResult<bool> {
        self.write_stored_series(activity_id, series, Some(origin))
    }

    fn write_stored_series(
        &mut self,
        activity_id: &str,
        series: &[StreamDto],
        origin: Option<Origin>,
    ) -> SqlResult<bool> {
        let tracked: bool = self.db.query_row(
            "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)",
            params![activity_id],
            |row| row.get(0),
        )?;
        let index = if tracked {
            SeriesIndex::Track
        } else {
            SeriesIndex::Samples
        };
        if pack_activity_streams(series, index).is_empty() {
            return Ok(false);
        }
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        self.write_activity_streams(activity_id, series, index, origin)?;
        tx.commit()?;
        self.invalidate_perf_cache();
        Ok(true)
    }

    /// Bytes the stream store holds, for the settings readout.
    pub fn stream_store_bytes(&self) -> SqlResult<i64> {
        pooled::store_bytes(&self.db)
    }
}

/// Connect intervals.icu and mark every row a sync would have stored as held by
/// it, for tests that seed activities directly and need the series they store to
/// be refillable.
#[cfg(test)]
pub(crate) fn connect_intervals_holding_synced_rows(conn: &Connection) {
    super::library_sources::add(
        conn,
        super::library_sources::FfiSourceKind::Intervals,
        None,
        None,
        1,
    )
    .unwrap();
    conn.execute(
        "INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         SELECT id, 'intervals', id, 0 FROM activities
          WHERE id NOT LIKE 'local-%' AND id NOT LIKE 'src-%' AND id NOT LIKE 'demo-%'",
        [],
    )
    .unwrap();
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

    fn series(kind: &str, data: &[Option<f64>]) -> StreamDto {
        StreamDto {
            kind: kind.to_string(),
            data: data.to_vec(),
            data2: None,
            lists: None,
        }
    }

    /// Scenario: the athlete opens an activity whose `latlng` carries a null
    /// sample. The sync path masks those samples out before storing, so every
    /// stored series shares the index space the track is stored in, and the
    /// detail screen's `set_stream_body` writes over the same rows.
    ///
    /// Expected behaviour: both writers store the same thing. A row written by
    /// the detail screen in the server's index space is offset from the track
    /// by the number of dropped samples, and every lap slice over it is wrong
    /// by that much, silently.
    #[test]
    fn the_detail_screen_stores_the_same_index_space_the_sync_does() {
        let (_dir, engine) = engine();
        let body = serde_json::json!([
            {"type": "latlng",
             "data": [46.1, null, 46.3],
             "data2": [7.1, null, 7.3]},
            {"type": "watts", "data": [100, 200, 300]},
        ])
        .to_string();

        engine.set_stream_body("a1", "watts", &body).unwrap();

        let stored: (Vec<u8>, i64) = engine
            .db
            .query_row(
                "SELECT data, sample_count FROM activity_streams
                 WHERE activity_id = 'a1' AND kind = 'watts'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("the detail screen stored a watts row");

        let response: Vec<StreamDto> = serde_json::from_str(&body).unwrap();
        engine
            .store_activity_streams("a2", &crate::net::types::storable_series(&response))
            .unwrap();
        let synced: (Vec<u8>, i64) = engine
            .db
            .query_row(
                "SELECT data, sample_count FROM activity_streams
                 WHERE activity_id = 'a2' AND kind = 'watts'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("the sync stored a watts row");

        assert_eq!(
            stored.1, 2,
            "the null coordinate must take its sample with it"
        );
        assert_eq!(
            stored, synced,
            "the two writers disagree about what is stored"
        );
    }

    /// A series that does not fit the coordinates is not storable at all, and
    /// a writer that trusts its caller stores it anyway.
    #[test]
    fn a_series_that_does_not_fit_the_coordinates_is_refused() {
        let (_dir, engine) = engine();
        let body = serde_json::json!([
            {"type": "latlng", "data": [46.1, 46.2, 46.3], "data2": [7.1, 7.2, 7.3]},
            {"type": "watts", "data": [100, 200]},
        ])
        .to_string();

        engine.set_stream_body("a1", "watts", &body).unwrap();

        let rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM activity_streams
                 WHERE activity_id = 'a1' AND kind = 'watts'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(rows, 0, "a misaligned series must not be stored");
    }

    #[test]
    fn a_series_round_trips_through_the_quantised_codec() {
        let (_dir, engine) = engine();
        engine
            .store_activity_streams(
                "a1",
                &[
                    series("watts", &[Some(100.0), Some(0.0), Some(342.0)]),
                    series("velocity_smooth", &[Some(8.25), Some(8.26), Some(0.0)]),
                ],
            )
            .unwrap();

        let loaded = engine.load_activity_streams("a1").unwrap();
        let watts = loaded.iter().find(|s| s.kind == "watts").unwrap();
        assert_eq!(watts.data, vec![Some(100.0), Some(0.0), Some(342.0)]);
        let v = loaded.iter().find(|s| s.kind == "velocity_smooth").unwrap();
        assert_eq!(v.data, vec![Some(8.25), Some(8.26), Some(0.0)]);
    }

    #[test]
    fn a_gap_in_a_series_survives_as_a_gap() {
        let (_dir, engine) = engine();
        engine
            .store_activity_streams(
                "a1",
                &[series("heartrate", &[Some(140.0), None, Some(142.0)])],
            )
            .unwrap();

        let loaded = engine.load_activity_streams("a1").unwrap();
        assert_eq!(loaded[0].data, vec![Some(140.0), None, Some(142.0)]);
    }

    #[test]
    fn a_series_of_nothing_but_gaps_still_reads_at_full_length() {
        let (_dir, engine) = engine();
        engine
            .store_activity_streams("a1", &[series("temp", &[None, None, None])])
            .unwrap();

        let loaded = engine.load_activity_streams("a1").unwrap();
        assert_eq!(loaded[0].data, vec![None, None, None]);
    }

    #[test]
    fn refetching_replaces_the_stored_series() {
        let (_dir, engine) = engine();
        engine
            .store_activity_streams("a1", &[series("watts", &[Some(1.0)])])
            .unwrap();
        engine
            .store_activity_streams("a1", &[series("watts", &[Some(9.0), Some(9.0)])])
            .unwrap();

        let loaded = engine.load_activity_streams("a1").unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].data, vec![Some(9.0), Some(9.0)]);
    }

    #[test]
    fn an_unreadable_blob_is_dropped_rather_than_read_as_empty() {
        let (_dir, engine) = engine();
        engine
            .store_activity_streams("a1", &[series("watts", &[Some(1.0)])])
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE activity_streams SET data = X'DEADBEEF' WHERE activity_id = 'a1'",
                [],
            )
            .unwrap();

        assert!(engine.load_activity_streams("a1").unwrap().is_empty());
    }

    /// A body's series were written one autocommit each, so four series was
    /// four fsyncs under the engine lock and the prune a fifth.
    #[test]
    fn a_body_of_series_is_one_commit() {
        let (_dir, mut engine) = engine();
        let commits = super::super::commit_counter::watch(&mut engine);

        engine
            .store_activity_streams(
                "a1",
                &[
                    series("watts", &[Some(100.0), Some(200.0)]),
                    series("heartrate", &[Some(140.0), Some(150.0)]),
                    series("cadence", &[Some(80.0), Some(82.0)]),
                    series("velocity_smooth", &[Some(8.0), Some(8.5)]),
                ],
            )
            .unwrap();

        assert_eq!(super::super::commit_counter::count(&commits), 1);
        assert_eq!(engine.stored_stream_kinds("a1").unwrap().len(), 4);
    }

    /// A failing row rolls the whole call back rather than leaving the ones
    /// before it committed.
    #[test]
    fn a_failed_write_leaves_no_series_behind() {
        let (_dir, engine) = engine();
        engine
            .db
            .execute_batch("DROP TABLE activity_streams")
            .unwrap();

        let err = engine.store_activity_streams(
            "a1",
            &[
                series("watts", &[Some(100.0)]),
                series("heartrate", &[Some(140.0)]),
            ],
        );

        assert!(err.is_err());
        // The rollback ran, so the connection is not left inside a
        // transaction and the next writer can begin its own.
        assert!(engine.db.is_autocommit());
    }

    /// Seeds an activity with a stored track, the series kinds named, and a
    /// body that says whether upstream holds weather.
    fn seed_stocked(engine: &PersistentEngine, id: &str, kinds: &[&str], has_weather: bool) {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?1, 'Ride', 0, 0, 0, 0, 1740000000)",
                params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
                 VALUES (?1, X'00', 3, ?2)",
                params![id, i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, ?2)",
                params![id, format!("{{\"has_weather\":{has_weather}}}")],
            )
            .unwrap();
        let rows: Vec<StreamDto> = kinds
            .iter()
            .map(|k| series(k, &[Some(1.0), Some(2.0), Some(3.0)]))
            .collect();
        engine.store_activity_streams(id, &rows).unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
                 SELECT ?1, 'time', X'00', 3 WHERE ?2",
                params![id, kinds.contains(&"time")],
            )
            .unwrap();
    }

    fn weather_owed(engine: &PersistentEngine) -> Vec<String> {
        let mut ids: Vec<String> = engine
            .activities_missing_streams(3)
            .unwrap()
            .into_iter()
            .inspect(|gap| {
                assert!(
                    gap.weather_only,
                    "{} owed more than weather",
                    gap.activity_id
                )
            })
            .map(|gap| gap.activity_id)
            .collect();
        ids.sort();
        ids
    }

    /// Scenario: a library stocked before the library ask named the weather
    /// series holds heart rate for rides whose bodies say upstream has weather.
    ///
    /// Expected behaviour: only a stocked track whose body says weather, that
    /// holds no weather row and no server-indexed `time` row, is queued, and
    /// only for the weather ask.
    #[test]
    fn a_stocked_activity_is_owed_weather_only_when_upstream_holds_it_and_it_holds_none() {
        // (body says weather, stored kinds, owed)
        let table: [(bool, &[&str], bool); 5] = [
            (true, &["heartrate"], true),
            (false, &["heartrate"], false),
            (true, &["heartrate", "weather_temp"], false),
            (true, &["heartrate", "feels_like"], false),
            (true, &["heartrate", "time"], false),
        ];
        for (at, (has_weather, kinds, owed)) in table.into_iter().enumerate() {
            let (_dir, engine) = engine();
            seed_stocked(&engine, "i1", kinds, has_weather);
            connect_intervals_holding_synced_rows(&engine.db);

            let expected = if owed { vec!["i1".to_string()] } else { vec![] };
            assert_eq!(weather_owed(&engine), expected, "row {at}: {kinds:?}");
            assert_eq!(
                engine.stream_backfill_remaining(3).unwrap(),
                expected.len(),
                "row {at}: the count and the queue agree"
            );
        }
    }

    /// Scenario: upstream answered the weather ask, with or without weather,
    /// and later the activity's version in the census moves on.
    ///
    /// Expected behaviour: the answered activity is not queued again until its
    /// version changes, then it is asked once more.
    #[test]
    fn an_answered_weather_ask_is_not_repeated_until_the_version_changes() {
        let (_dir, engine) = engine();
        seed_stocked(&engine, "i1", &["heartrate"], true);
        connect_intervals_holding_synced_rows(&engine.db);
        engine
            .db
            .execute(
                "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local, icu_sync_date)
                 VALUES ('a1', 'i1', '2026-09-01T08:00:00', 'v1')",
                [],
            )
            .unwrap();
        assert_eq!(weather_owed(&engine), vec!["i1".to_string()]);

        engine.record_weather_asked("i1").unwrap();
        assert!(weather_owed(&engine).is_empty(), "asked, so not owed");
        let attempts: i64 = engine
            .db
            .query_row(
                "SELECT attempts FROM activity_stream_backfill WHERE activity_id = 'i1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(attempts, 0, "an answer is not an attempt");

        reopen_changed_streams_on(&engine.db).unwrap();
        assert!(weather_owed(&engine).is_empty(), "same version stays asked");

        engine
            .db
            .execute("UPDATE activity_census SET icu_sync_date = 'v2'", [])
            .unwrap();
        reopen_changed_streams_on(&engine.db).unwrap();
        assert_eq!(weather_owed(&engine), vec!["i1".to_string()]);
    }
}

/// The series Retry failed asks for again: refused, unreachable, or failed until
/// the attempts ran out, and not left alone by the athlete. One test shared by
/// the release and its count.
const STREAM_GIVEN_UP: &str = concat!(
    "(withheld = 1 OR unreachable = 1
     OR (failure IS NOT NULL AND attempts >= ?1))
     AND NOT ",
    crate::persistence::job_skips::left_alone_sql!(
        "streamBackfill",
        "activity_stream_backfill.activity_id"
    )
);

/// Ask again for every given-up series over `conn`.
pub(crate) fn release_withheld_streams_on(conn: &Connection) -> SqlResult<u64> {
    let released = conn.execute(
        &format!("DELETE FROM activity_stream_backfill WHERE {STREAM_GIVEN_UP}"),
        params![crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT],
    )?;
    Ok(released as u64)
}

/// [`release_withheld_streams_on`] for one activity's series.
pub(crate) fn release_withheld_stream_of(conn: &Connection, activity_id: &str) -> SqlResult<u64> {
    let released = conn.execute(
        &format!("DELETE FROM activity_stream_backfill WHERE activity_id = ?2 AND {STREAM_GIVEN_UP}"),
        params![crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT, activity_id],
    )?;
    Ok(released as u64)
}

/// How many series are given up, which Retry failed asks for again.
pub(crate) fn given_up_stream_count(conn: &Connection) -> SqlResult<u64> {
    let count: i64 = conn.query_row(
        &format!("SELECT COUNT(*) FROM activity_stream_backfill WHERE {STREAM_GIVEN_UP}"),
        params![crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT],
        |row| row.get(0),
    )?;
    Ok(count.max(0) as u64)
}
