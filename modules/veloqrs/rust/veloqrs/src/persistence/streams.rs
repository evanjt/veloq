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
    /// so it is never priced at nothing.
    pub(crate) fn backfill_estimate(
        conn: &Connection,
        attempt_limit: u32,
    ) -> SqlResult<BackfillEstimate> {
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
                               AND instr(',' || ?2 || ',', ',' || st.value || ',') > 0)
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
/// which widens for it.
///
/// Whether a row is upstream is `origin::intervals_upstream` over the id
/// held in `ride_sources`, so a key minted here that no id names waits. Demo rows are out: they carry no upstream copy and demo mode
/// holds no credential, so nothing could fetch a series for them.
pub(crate) const STREAM_GAP_FROM_WHERE: &str = concat!(
    "FROM activities a
               LEFT JOIN gps_tracks g ON g.activity_id = a.id
               LEFT JOIN activity_stream_backfill b ON b.activity_id = a.id
              WHERE (g.activity_id IS NOT NULL
                     OR EXISTS (
                        SELECT 1 FROM activity_census c
                         WHERE (c.intervals_id = a.id OR ",
    crate::persistence::ride_sources::intervals_names_sql!("a.id", "c.intervals_id"),
    ")
                           AND c.has_series = 1 AND c.has_latlng = 0))
                AND NOT EXISTS (
                        SELECT 1 FROM activity_streams s WHERE s.activity_id = a.id)
                AND a.id NOT LIKE 'demo-%'
                AND ",
    refillable_sql!(),
    "
                AND COALESCE(b.attempts, 0) < ?1
                AND COALESCE(b.withheld, 0) = 0
                AND NOT EXISTS (
                        SELECT 1 FROM activity_held_back hb WHERE hb.activity_id = a.id)"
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

/// The queue read, in the order the athlete watches it fill.
pub(crate) fn stream_gap_queue_sql() -> String {
    format!(
        "SELECT a.id, g.point_count {STREAM_GAP_FROM_WHERE}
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

/// Whether the fetches that stock an activity with a track ask upstream for
/// `kind`. The wide sync and the stream pass both ask for the whole
/// [`DEFAULT_STREAM_TYPES`] set and store every non-empty series in the
/// answer, so for an activity they stocked, a series in that set with no row
/// is one upstream does not hold. A series outside it was never asked about.
pub(crate) fn stocking_asks_for(kind: &str) -> bool {
    DEFAULT_STREAM_TYPES.split(',').any(|asked| asked == kind)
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
                "INSERT INTO activity_streams (activity_id, kind, data, sample_count, updated_at)
                 VALUES (?, ?, ?, ?, strftime('%s', 'now'))
                 ON CONFLICT(activity_id, kind) DO UPDATE SET
                    data = excluded.data,
                    sample_count = excluded.sample_count,
                    updated_at = excluded.updated_at",
                params![activity_id, kind, blob, samples as i64],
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

    /// Ask again for every withheld series, on the athlete's request.
    pub(super) fn release_withheld_streams(&self) -> SqlResult<u64> {
        let released = self.db.execute(
            "DELETE FROM activity_stream_backfill WHERE withheld = 1",
            [],
        )?;
        Ok(released as u64)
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
    use crate::persistence::library_sources::FfiSourceKind;
    use tempfile::TempDir;

    fn engine() -> (TempDir, PersistentEngine) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        (dir, engine)
    }

    /// Hold `id` for intervals.icu the way a sync does.
    fn held_by_intervals(engine: &PersistentEngine, id: &str) {
        engine
            .db
            .execute(
                "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
                 VALUES (?1, 'intervals', ?1, 0)",
                [id],
            )
            .unwrap();
    }

    fn connect(engine: &PersistentEngine, kind: FfiSourceKind, on: bool) {
        crate::persistence::library_sources::add(&engine.db, kind, None, None, 1).unwrap();
        if !on {
            crate::persistence::library_sources::remove(&engine.db, kind, 2).unwrap();
        }
    }

    /// Scenario: a ride keyed by the server's id whose intervals.icu holder has
    /// left, and which a health session now holds.
    ///
    /// Expected behaviour: the bare key does not make it refillable, so the
    /// retention prune and the derived clear keep it and its series, while a
    /// ride only intervals.icu holds is still let go.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_whose_intervals_holder_left_is_not_refillable() {
        let (_dir, mut engine) = engine();
        connect(&engine, FfiSourceKind::Intervals, true);
        for id in ["i7", "i8"] {
            activity_aged_unheld(&engine, id, 730);
            held_by_intervals(&engine, id);
            engine
                .store_activity_streams(id, &[series("watts", &[Some(1.0)])])
                .unwrap();
        }
        crate::persistence::ride_sources::depart(
            &engine.db,
            crate::persistence::SourceKind::Intervals,
            "",
            "i7",
            5,
        )
        .unwrap();
        crate::persistence::ride_sources::record(
            &engine.db,
            "i7",
            crate::persistence::SourceKind::HealthConnect,
            "",
            "hs-7",
            6,
        )
        .unwrap();

        assert!(!source_refills(&engine.db, "i7").unwrap());
        assert!(source_refills(&engine.db, "i8").unwrap());
        engine.clear_derived().unwrap();
        let kept: Vec<String> = engine
            .db
            .prepare("SELECT id FROM activities ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(kept, vec!["i7".to_string()]);
    }

    /// Scenario: intervals.icu is removed from the library, which keeps every
    /// row. Nothing is left to send a ride again.
    ///
    /// Expected behaviour: with the source disconnected no row is refillable,
    /// so the derived clear keeps tracks and series. With
    /// it connected a held ride is refillable, a bare key with no holder and
    /// no `intervals_id` is not, and a Garmin row with an `intervals_id`
    /// follows intervals.icu, not Garmin.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_is_refillable_only_while_intervals_is_connected_and_holds_it() {
        let (_dir, mut engine) = engine();
        for id in ["i1", "i2", "src-garmin-7"] {
            activity_aged_unheld(&engine, id, 730);
            engine
                .store_activity_streams(id, &[series("watts", &[Some(1.0)])])
                .unwrap();
        }
        held_by_intervals(&engine, "i1");
        crate::persistence::ride_sources::link_intervals(&engine.db, "src-garmin-7", "i9", 0)
            .unwrap();
        connect(&engine, FfiSourceKind::Garmin, true);

        connect(&engine, FfiSourceKind::Intervals, false);
        assert!(!source_refills(&engine.db, "i1").unwrap());
        assert!(!source_refills(&engine.db, "src-garmin-7").unwrap());
        engine.clear_derived().unwrap();
        for id in ["i1", "i2", "src-garmin-7"] {
            assert_eq!(
                engine.stored_stream_kinds(id).unwrap(),
                vec!["watts"],
                "{id}"
            );
        }

        connect(&engine, FfiSourceKind::Intervals, true);
        assert!(source_refills(&engine.db, "i1").unwrap());
        assert!(source_refills(&engine.db, "src-garmin-7").unwrap());
        assert!(!source_refills(&engine.db, "i2").unwrap());
        engine.clear_derived().unwrap();
        assert!(engine.stored_stream_kinds("i1").unwrap().is_empty());
        assert_eq!(engine.stored_stream_kinds("i2").unwrap(), vec!["watts"]);
    }

    /// Scenario: the same ride key in each namespace, under each state of its
    /// intervals.icu link: connected and held, the source removed, the holder
    /// departed, and never held.
    ///
    /// Expected behaviour: the four readers of the server-refill rule (the
    /// repair check, the derived clear, the census candidates and the body
    /// withdrawal) give one answer per cell, and it is yes only for a held ride
    /// while the source is connected.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_reader_of_the_refill_rule_agrees_across_namespaces_and_link_states() {
        #[derive(Clone, Copy, Debug)]
        enum Link {
            Connected,
            SourceRemoved,
            HolderDeparted,
            Unheld,
        }
        for id in ["i1", "local-a1", "src-file-aa", "src-garmin-7", "demo-1"] {
            for link in [
                Link::Connected,
                Link::SourceRemoved,
                Link::HolderDeparted,
                Link::Unheld,
            ] {
                // A seeded demo row is never held, so only its unheld cell exists.
                if id.starts_with("demo-") && !matches!(link, Link::Unheld) {
                    continue;
                }
                let (_dir, mut engine) = engine();
                activity_aged_unheld(&engine, id, 730);
                engine
                    .db
                    .execute(
                        "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local, icu_sync_date)
                         VALUES ('athlete', ?1, '2024-03-02T08:00:00', 'v1')",
                        [id],
                    )
                    .unwrap();
                if !matches!(link, Link::Unheld) {
                    held_by_intervals(&engine, id);
                }
                connect(
                    &engine,
                    FfiSourceKind::Intervals,
                    !matches!(link, Link::SourceRemoved),
                );
                if matches!(link, Link::HolderDeparted) {
                    crate::persistence::ride_sources::depart_intervals_claim(&engine.db, id, 5)
                        .unwrap();
                }
                let expected = matches!(link, Link::Connected);
                let cell = format!("{id} {link:?}");

                assert_eq!(source_refills(&engine.db, id).unwrap(), expected, "{cell}");
                let droppable: i64 = engine
                    .db
                    .query_row(
                        &format!(
                            "SELECT COUNT(*) FROM activities a WHERE a.id = ?1 AND {}",
                            crate::persistence::ride_sources::CLEAR_DROPPABLE_SQL
                        ),
                        [id],
                        |row| row.get(0),
                    )
                    .unwrap();
                assert_eq!(droppable == 1, expected, "{cell}");
                let candidate = engine
                    .census_candidates("2099-01-01")
                    .iter()
                    .any(|(key, _)| key == id);
                assert_eq!(candidate, expected, "{cell}");
                assert_eq!(engine.withdraw_body(id).unwrap(), expected, "{cell}");
            }
        }
    }

    /// Give an activity a stored track, which is what makes it a candidate:
    /// the backfill only asks about activities the sync already ingested.
    fn track(engine: &PersistentEngine, id: &str, points: usize) {
        engine
            .db
            .execute(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES (?, X'00', ?)",
                params![id, points as i64],
            )
            .unwrap();
    }

    /// Scenario: the default retention window used to be ninety days, so every
    /// activity older than that synced with only the three series the track
    /// needs. Widening the default fixes the next sync and nothing about the
    /// library already on the device.
    ///
    /// Expected behaviour: the backfill queue names exactly the activities with
    /// no stored series, and nothing it already has them for.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_queue_names_only_activities_with_no_stored_series() {
        let (_dir, engine) = engine();
        activity_aged(&engine, "bare", 400);
        track(&engine, "bare", 120);
        activity_aged(&engine, "stocked", 300);
        track(&engine, "stocked", 90);
        engine
            .store_activity_streams("stocked", &[series("watts", &[Some(1.0)])])
            .unwrap();

        let queue = engine.activities_missing_streams(3).unwrap();

        assert_eq!(
            queue,
            vec![StreamGap {
                activity_id: "bare".to_string(),
                point_count: Some(120),
            }]
        );
    }

    /// Scenario: two stored tracks with no series, one a recording whose upload
    /// the server answered with an id held in `ride_sources`, the other a
    /// recording nothing upstream has named.
    ///
    /// Expected behaviour: the stream queue asks for the linked recording and
    /// leaves out the unlinked one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_stream_queue_follows_the_link_held_in_ride_sources() {
        let (_dir, engine) = engine();
        for id in ["local-sent", "local-unsent"] {
            activity_aged(&engine, id, 10);
            track(&engine, id, 10);
        }
        crate::persistence::ride_sources::link_intervals(&engine.db, "local-sent", "i2", 0)
            .unwrap();

        let queue = engine.activities_missing_streams(3).unwrap();

        assert_eq!(
            queue
                .iter()
                .map(|g| g.activity_id.as_str())
                .collect::<Vec<_>>(),
            vec!["local-sent"]
        );
    }

    /// Record what the census says about each activity: whether upstream
    /// holds a track for it and whether it carries a series beyond one.
    fn census(engine: &mut PersistentEngine, rows: &[(&str, bool, bool)]) {
        let entries: Vec<crate::net::types::ActivityCensusEntry> = rows
            .iter()
            .map(
                |(id, has_latlng, has_series)| crate::net::types::ActivityCensusEntry {
                    id: id.to_string(),
                    start_date_local: Some("2026-09-01T08:00:00".to_string()),
                    has_latlng: *has_latlng,
                    has_series: *has_series,
                    ..Default::default()
                },
            )
            .collect();
        engine.record_activity_census("i0", &entries).unwrap();
    }

    /// Scenario: inside the window sit a strength session the census says
    /// carries heart rate and no track, a session it says carries nothing, a
    /// ride with its track stored, and a ride whose track has not landed yet.
    ///
    /// Expected behaviour: the queue lists the strength session, with no track
    /// length to match, beside the stored ride, and not the empty session or
    /// the ride the track fetch still owes. The count agrees, and storing the
    /// session's series takes it out.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_queue_lists_a_trackless_activity_only_when_upstream_holds_a_series_for_it() {
        let (_dir, mut engine) = engine();
        for id in ["i1", "i2", "i3", "i4"] {
            activity_aged(&engine, id, 10);
        }
        track(&engine, "i3", 50);
        census(
            &mut engine,
            &[
                ("i1", false, true),
                ("i2", false, false),
                ("i3", true, true),
                ("i4", true, true),
            ],
        );

        let mut queue = engine.activities_missing_streams(3).unwrap();
        queue.sort_by(|a, b| a.activity_id.cmp(&b.activity_id));

        assert_eq!(
            queue,
            vec![
                StreamGap {
                    activity_id: "i1".to_string(),
                    point_count: None,
                },
                StreamGap {
                    activity_id: "i3".to_string(),
                    point_count: Some(50),
                },
            ]
        );
        assert_eq!(engine.stream_backfill_remaining(3).unwrap(), 2);

        engine
            .set_stream_body(
                "i1",
                "heartrate,time",
                r#"[{"type":"time","data":[0,1]},{"type":"heartrate","data":[90,91]}]"#,
            )
            .unwrap();
        assert_eq!(
            engine
                .activities_missing_streams(3)
                .unwrap()
                .iter()
                .map(|g| g.activity_id.as_str())
                .collect::<Vec<_>>(),
            vec!["i3"]
        );
    }

    /// A trackless activity is matched by the id upstream knows it by, so a
    /// session recorded on the device and uploaded later joins the queue under
    /// the census row its upload named.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_trackless_recording_joins_the_queue_through_its_intervals_id() {
        let (_dir, mut engine) = engine();
        activity_aged(&engine, "local-gym", 10);
        crate::persistence::ride_sources::link_intervals(&engine.db, "local-gym", "i7", 0).unwrap();
        census(&mut engine, &[("i7", false, true)]);

        let queue = engine.activities_missing_streams(3).unwrap();

        assert_eq!(
            queue,
            vec![StreamGap {
                activity_id: "local-gym".to_string(),
                point_count: None,
            }]
        );
    }

    /// Scenario: the ask before a large download sizes the queue.
    ///
    /// Expected behaviour: the count is the queue's own, and the moving
    /// seconds are summed over exactly those activities.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_estimate_sums_moving_seconds_over_the_queue_only() {
        let (_dir, engine) = engine();
        for (id, secs) in [("a", 600), ("b", 1800), ("stocked", 9000)] {
            activity_aged(&engine, id, 10);
            track(&engine, id, 10);
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics
                         (activity_id, name, date, distance, moving_time, elapsed_time,
                          elevation_gain, sport_type)
                     VALUES (?, 'r', 0, 0, ?, ?, 0, 'Ride')",
                    params![id, secs, secs],
                )
                .unwrap();
        }
        engine
            .store_activity_streams("stocked", &[series("heartrate", &[Some(120.0)])])
            .unwrap();

        assert_eq!(
            pooled::backfill_estimate(&engine.db, 3).unwrap(),
            BackfillEstimate {
                owed: 2,
                series_samples: 0,
                unlisted_seconds: 2400
            }
        );
    }

    /// The series bytes the ask quotes for a queue of one owed activity: a 3,000
    /// s track recorded at `points` samples, whose stored body is `raw`. The
    /// original file owed beside it is priced separately and left out here.
    fn priced_alone(points: usize, raw: Option<&str>) -> u64 {
        let (_dir, engine) = engine();
        activity_aged(&engine, "owed", 10);
        track(&engine, "owed", points);
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                     (activity_id, name, date, distance, moving_time, elapsed_time,
                      elevation_gain, sport_type)
                 VALUES ('owed', 'r', 0, 0, 3000, 3000, 0, 'Run')",
                [],
            )
            .unwrap();
        if let Some(raw) = raw {
            engine
                .db
                .execute(
                    "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('owed', 0, ?)",
                    params![raw],
                )
                .unwrap();
        }
        let queue = pooled::backfill_estimate(
            &engine.db,
            crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT,
        )
        .unwrap();
        assert_eq!(queue.owed, 1);
        crate::net::stream_backfill::estimate_bytes(queue.series_samples, queue.unlisted_seconds)
    }

    /// Scenario: the ask before a large download prices a library of runs
    /// carrying power beside strength sessions carrying a heart rate, of the
    /// same length.
    ///
    /// Expected behaviour: each activity is priced by the requested series its
    /// stored body lists and the samples it holds, so the run costs at least
    /// three times the session; a body that lists nothing requested, or no
    /// body at all, falls back to the flat rate rather than to nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_estimate_prices_each_activity_by_the_series_it_lists() {
        use crate::net::stream_backfill::WIRE_BYTES_PER_MOVING_SECOND;
        let flat = 3000 * WIRE_BYTES_PER_MOVING_SECOND;
        let power = priced_alone(
            3000,
            Some(
                r#"{"stream_types":["time","distance","latlng","velocity_smooth","heartrate",
                    "watts","altitude","fixed_altitude","cadence","grade_smooth","temp",
                    "w_bal","respiration"]}"#,
            ),
        );
        let strength = priced_alone(
            3000,
            Some(r#"{"stream_types":["time","heartrate","temp"]}"#),
        );

        assert!(strength > 0);
        assert!(
            power >= 3 * strength,
            "twelve requested series priced {power}, three priced {strength}"
        );
        assert_eq!(priced_alone(3000, None), flat, "no body");
        assert_eq!(priced_alone(3000, Some("{}")), flat, "no list");
        assert_eq!(
            priced_alone(3000, Some(r#"{"stream_types":["respiration"]}"#)),
            flat,
            "a list naming nothing requested"
        );
        assert_eq!(priced_alone(3000, Some("not json")), flat, "a garbled body");
    }

    /// Scenario: two runs of the same length and series, one recorded every
    /// second and one with smart recording.
    ///
    /// Expected behaviour: the price follows the samples the track holds, so
    /// the run with a third of the samples costs a third as much.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_estimate_prices_the_samples_the_track_holds() {
        let body = r#"{"stream_types":["time","latlng","heartrate","altitude"]}"#;
        let every_second = priced_alone(3000, Some(body));
        let smart = priced_alone(1000, Some(body));

        assert_eq!(every_second, 3 * smart);
    }

    /// Scenario: a recorded ride with a track is saved under a `local-` key
    /// and has not uploaded.
    ///
    /// Expected behaviour: the queue and its count leave it out until an
    /// intervals id is recorded for it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_local_recording_with_no_server_id_is_not_in_the_stream_queue() {
        let (_dir, engine) = engine();
        for id in ["i1", "local-unsent", "local-sent"] {
            activity_aged(&engine, id, 10);
            track(&engine, id, 10);
        }
        crate::persistence::ride_sources::link_intervals(&engine.db, "local-sent", "i2", 0)
            .unwrap();

        let queue = engine.activities_missing_streams(3).unwrap();

        let mut ids: Vec<&str> = queue.iter().map(|g| g.activity_id.as_str()).collect();
        ids.sort();
        assert_eq!(ids, vec!["i1", "local-sent"]);
        assert_eq!(engine.stream_backfill_remaining(3).unwrap(), 2);
    }

    /// The queue is derived, so a pass that stored half its batch and died
    /// resumes on what is left rather than starting over.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_activity_leaves_the_queue_without_any_bookkeeping() {
        let (_dir, engine) = engine();
        for id in ["a", "b"] {
            activity_aged(&engine, id, 400);
            track(&engine, id, 10);
        }
        assert_eq!(engine.stream_backfill_remaining(3).unwrap(), 2);

        engine
            .store_activity_streams("a", &[series("heartrate", &[Some(120.0)])])
            .unwrap();

        let queue = engine.activities_missing_streams(3).unwrap();
        assert_eq!(
            queue
                .iter()
                .map(|g| g.activity_id.as_str())
                .collect::<Vec<_>>(),
            vec!["b"],
            "the stored activity is out of the queue, the other is still in it"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn counting_the_stream_queue_does_not_sort_but_reading_it_does() {
        let (_dir, engine) = engine();
        let plan = |sql: String| {
            let mut stmt = engine
                .db
                .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
                .expect("prepares");
            let rows = stmt
                .query_map(params![3], |row| row.get::<_, String>(3))
                .expect("plan reads")
                .collect::<SqlResult<Vec<String>>>()
                .expect("rows read");
            rows.join(" | ")
        };

        let count = plan(stream_gap_count_sql());
        let queue = plan(stream_gap_queue_sql());

        assert!(!count.contains("TEMP B-TREE"), "the count sorts: {count}");
        assert!(
            queue.contains("TEMP B-TREE"),
            "the queue lost its order: {queue}"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_remaining_count_is_the_queue_length_at_every_attempt_limit() {
        let (_dir, engine) = engine();
        for (id, start_date) in [
            ("recent", 4_000_000_000i64),
            ("old", 0),
            ("stocked", 4_000_000_000),
            ("retired", 4_000_000_000),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                     VALUES (?1, 'Ride', 0, 0, 0, 0, ?2)",
                    params![id, start_date],
                )
                .expect("activity");
            track(&engine, id, 10);
        }
        engine
            .store_activity_streams("stocked", &[series("watts", &[Some(1.0)])])
            .expect("stocked stream");
        for _ in 0..3 {
            engine
                .record_stream_backfill_attempt("retired")
                .expect("attempt");
        }

        for limit in [0, 3, 4] {
            assert_eq!(
                pooled::backfill_remaining(&engine.db, limit).expect("count"),
                engine
                    .activities_missing_streams(limit)
                    .expect("queue")
                    .len(),
                "attempt limit {limit}"
            );
        }
    }

    /// Scenario: a library an earlier build left holding a thirty-day window,
    /// with an activity two years old, an undated one, and a new stream write.
    ///
    /// Expected behaviour: the stored window is read by nothing, so the write
    /// prunes no series, and the undated activity is in the queue like any
    /// other.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_window_prunes_nothing_and_narrows_no_queue() {
        let (_dir, engine) = engine();
        activity_aged(&engine, "old", 730);
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES ('undated', 'Ride', 0, 0, 0, 0)",
                [],
            )
            .unwrap();
        track(&engine, "undated", 10);
        connect_intervals_holding_synced_rows(&engine.db);
        engine.set_setting("__stream_retention_days", "30").unwrap();
        engine
            .store_activity_streams("old", &[series("watts", &[Some(1.0)])])
            .unwrap();
        engine
            .store_activity_streams("old", &[series("heartrate", &[Some(1.0)])])
            .unwrap();

        assert_eq!(
            engine.stored_stream_kinds("old").unwrap(),
            vec!["heartrate", "watts"]
        );
        assert_eq!(engine.stream_backfill_remaining(3).unwrap(), 1);
        assert_eq!(
            engine
                .activities_missing_streams(3)
                .unwrap()
                .iter()
                .map(|g| g.activity_id.as_str())
                .collect::<Vec<_>>(),
            vec!["undated"]
        );
    }

    /// Scenario: a ride recorded with no sensors carries no series beyond the
    /// track, so every pass asks about it, stores nothing, and offers it again.
    ///
    /// Expected behaviour: the asks are counted and the activity retires, so a
    /// library of such rides lets a pass end rather than never draining.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_upstream_never_answers_for_retires_out_of_the_queue() {
        let (_dir, engine) = engine();
        activity_aged(&engine, "sensorless", 400);
        track(&engine, "sensorless", 10);

        for _ in 0..3 {
            assert_eq!(engine.stream_backfill_remaining(3).unwrap(), 1);
            engine.record_stream_backfill_attempt("sensorless").unwrap();
        }

        assert_eq!(
            engine.stream_backfill_remaining(3).unwrap(),
            0,
            "three asks that settled nothing is upstream's position, not a bad afternoon"
        );
    }

    fn series(kind: &str, data: &[Option<f64>]) -> StreamDto {
        StreamDto {
            kind: kind.to_string(),
            data: data.to_vec(),
            data2: None,
            lists: None,
        }
    }

    /// Insert an activity whose start date is `days_ago` days behind now.
    fn activity_aged_unheld(engine: &PersistentEngine, id: &str, days_ago: i64) {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?, 'Ride', 0, 0, 0, 0, ? - ? * 86400)",
                params![id, wall_now_seconds(), days_ago],
            )
            .unwrap();
    }

    /// An activity as a sync stores it: held by a connected intervals.icu.
    fn activity_aged(engine: &PersistentEngine, id: &str, days_ago: i64) {
        activity_aged_unheld(engine, id, days_ago);
        connect_intervals_holding_synced_rows(&engine.db);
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

    /// Scenario: an in-window activity is synced, so its response carried
    /// every series and the storing loop put the extra ones away.
    ///
    /// Expected behaviour: a later read of power and heart rate is served
    /// from the store, with no fetch and no body cached for it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_wide_sync_leaves_power_and_heart_rate_readable_without_a_fetch() {
        let (_dir, engine) = engine();
        let response = vec![
            StreamDto {
                kind: "latlng".into(),
                data: vec![Some(46.1), None, Some(46.3)],
                data2: Some(vec![Some(7.1), None, Some(7.3)]),
                lists: None,
            },
            series("watts", &[Some(100.0), Some(200.0), Some(300.0)]),
            series("heartrate", &[Some(140.0), Some(150.0), Some(160.0)]),
        ];

        engine
            .store_activity_streams("a1", &crate::net::types::storable_series(&response))
            .unwrap();

        let body = engine
            .read_stream_body("a1", "watts,heartrate")
            .unwrap()
            .expect("the store answers the selection");
        let served: Vec<StreamDto> = serde_json::from_str(&body).unwrap();

        // The dropped coordinate takes its samples with it, so the stored
        // series are in the index space the track is stored in.
        assert_eq!(
            served
                .iter()
                .find(|s| s.kind == "watts")
                .map(|s| s.data.clone()),
            Some(vec![Some(100.0), Some(300.0)])
        );
        assert_eq!(
            served
                .iter()
                .find(|s| s.kind == "heartrate")
                .map(|s| s.data.clone()),
            Some(vec![Some(140.0), Some(160.0)])
        );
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_track_series_are_not_stored_twice() {
        let (_dir, engine) = engine();
        engine
            .store_activity_streams(
                "a1",
                &[
                    series("latlng", &[Some(1.0)]),
                    series("altitude", &[Some(2.0)]),
                    series("fixed_altitude", &[Some(3.0)]),
                    series("time", &[Some(4.0)]),
                    series("watts", &[Some(5.0)]),
                ],
            )
            .unwrap();

        // The corrected altitude has no other home beside a recorded track.
        assert_eq!(
            engine.stored_stream_kinds("a1").unwrap(),
            vec!["fixed_altitude", "watts"]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_series_is_not_stored() {
        let (_dir, engine) = engine();
        engine
            .store_activity_streams("a1", &[series("watts", &[])])
            .unwrap();

        assert!(engine.stored_stream_kinds("a1").unwrap().is_empty());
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_readout_counts_what_is_stored() {
        let (_dir, engine) = engine();
        assert_eq!(engine.stream_store_bytes().unwrap(), 0);

        engine
            .store_activity_streams("a1", &[series("watts", &[Some(1.0); 100])])
            .unwrap();
        assert!(engine.stream_store_bytes().unwrap() > 0);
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_write_of_the_same_body_is_one_commit() {
        let (_dir, mut engine) = engine();
        let body = [
            series("watts", &[Some(100.0), Some(200.0)]),
            series("heartrate", &[Some(140.0), Some(150.0)]),
        ];
        engine.store_activity_streams("a1", &body).unwrap();

        let commits = super::super::commit_counter::watch(&mut engine);
        engine.store_activity_streams("a1", &body).unwrap();

        assert_eq!(super::super::commit_counter::count(&commits), 1);
    }

    /// Nothing to write is still one prune per call, never one per skipped
    /// series.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_body_with_nothing_storable_is_one_commit_per_call() {
        let (_dir, mut engine) = engine();
        let commits = super::super::commit_counter::watch(&mut engine);

        engine.store_activity_streams("a1", &[]).unwrap();
        engine
            .store_activity_streams(
                "a1",
                &[
                    series("latlng", &[Some(1.0)]),
                    series("altitude", &[Some(2.0)]),
                    series("watts", &[]),
                ],
            )
            .unwrap();

        assert_eq!(super::super::commit_counter::count(&commits), 2);
        assert!(engine.stored_stream_kinds("a1").unwrap().is_empty());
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
}
