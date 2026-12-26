//! The activity census: what intervals.icu lists, track fetch outcomes and refusals, and reconciling the library against it.

use super::*;

/// The days the tracks given up on span, inclusive, after Retry now asked for
/// them again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReopenedTracks {
    pub oldest: String,
    pub newest: String,
}

/// The `fetched_sync_date` a download writes for a row whose upstream version
/// is `version`: the version itself, or `''` when upstream names none. Every
/// writer of the mark builds it here, and `CENSUS_ROW_CHANGED` compares against
/// the same form. NULL stays the never-marked test that the readers make first,
/// so a row whose version is NULL cannot be marked with NULL.
pub(crate) fn census_fetch_mark(version: &str) -> String {
    format!("COALESCE({version}, '')")
}

// Both fragments refer to the activity_census alias `c`.
pub(super) static CENSUS_ROW_CHANGED: LazyLock<String> = LazyLock::new(|| {
    format!(
        "c.fetched_sync_date IS NOT {}",
        census_fetch_mark("c.icu_sync_date")
    )
});

/// The version of the activity upstream now names for a `gps_tracks` row
/// under the alias `gps_tracks`, read from the census under either of the
/// row's ids. NULL when the census holds no row for it.
pub(super) const CENSUS_VERSION_OF_TRACK: &str = concat!(
    "SELECT c.icu_sync_date FROM activity_census c
     WHERE (c.intervals_id = gps_tracks.activity_id OR ",
    crate::persistence::ride_sources::intervals_names_sql!(
        "gps_tracks.activity_id",
        "c.intervals_id"
    ),
    ")
     LIMIT 1"
);

/// Put back in the download queues every settled or withheld answer whose
/// activity the census now names at another version, and lift what the athlete
/// left alone at the old one. The one place a version moves is a census write,
/// so each of those runs this in its own transaction and the next pass finds
/// the activity owed.
pub(in crate::persistence) fn reopen_changed_answers(conn: &rusqlite::Connection) -> SqlResult<()> {
    reopen_changed_elevation_on(conn)?;
    super::super::streams::reopen_changed_streams_on(conn)?;
    super::super::originals::reopen_changed_originals_on(conn)?;
    super::super::job_skips::lift_changed_on(conn)?;
    Ok(())
}

pub(in crate::persistence) fn detail_body_present(raw: &str) -> String {
    format!("json_valid({raw}) AND COALESCE(json_extract({raw}, '$.icu_athlete_id'), '') != ''")
}

/// A census row whose track was refused for good at the version the census
/// still names. An edit upstream moves `icu_sync_date` off the recorded one,
/// which retires the refusal. Refers to the alias `c`.
pub(in crate::persistence) const CENSUS_TRACK_REFUSED: &str =
    "c.track_refusal IS NOT NULL AND c.track_refused_sync_date IS c.icu_sync_date";

/// Settled runs a track may fail before the engine gives up on it. A run is
/// settled when the download ended on a server answer rather than on a lost
/// network or a cancel.
pub const TRACK_FAILURE_LIMIT: u32 = 3;

/// A census row whose track failed `TRACK_FAILURE_LIMIT` settled runs at the
/// version the census still names. An edit upstream moves `icu_sync_date` off
/// the recorded one, which retires the mark. Refers to the alias `c`.
pub(super) static CENSUS_TRACK_UNAVAILABLE: LazyLock<String> = LazyLock::new(|| {
    format!(
        "c.track_fetch_failures >= {TRACK_FAILURE_LIMIT}
         AND c.track_failed_sync_date IS c.icu_sync_date"
    )
});

/// A track the athlete left alone under the track download. Refers to the
/// alias `c`.
pub(super) const CENSUS_TRACK_LEFT_ALONE: &str =
    crate::persistence::job_skips::left_alone_sql!("trackDownload", "c.intervals_id");

/// A track no sync asks for or reports: refused for good, unavailable, or left
/// alone by the athlete.
pub(super) static CENSUS_TRACK_SETTLED_OUT: LazyLock<String> = LazyLock::new(|| {
    format!(
        "({CENSUS_TRACK_REFUSED}) OR ({}) OR {CENSUS_TRACK_LEFT_ALONE}",
        *CENSUS_TRACK_UNAVAILABLE
    )
});

/// A census row whose track is on the device, filed under either of its ids.
/// Refers to the alias `c`.
pub(super) const CENSUS_TRACK_STORED: &str = concat!(
    "EXISTS (
         SELECT 1 FROM gps_tracks g
         WHERE g.activity_id = c.intervals_id
            OR g.activity_id = ",
    crate::persistence::ride_sources::intervals_holder_sql!("c.intervals_id"),
    ")"
);

/// An `activity_metrics` row, under the alias `m`, whose track the census says
/// is upstream and that no refusal or run of failures has settled out: the GPS
/// download still owes it. Holds only for a row with no stored track.
///
/// A library seeded without a census, as the demo is, has no row to ask, so
/// the stored body's own `stream_types` says the track exists: a body listing
/// `latlng` with no census row at all still owes it.
// The census key leads with the athlete, so the lookup names every athlete
// the census holds rather than scanning the table once per row.
pub(crate) static METRICS_TRACK_OWED: LazyLock<String> = LazyLock::new(|| {
    format!(
        concat!(
            "(EXISTS (
             SELECT 1 FROM activity_census c
             WHERE c.athlete_id IN (SELECT DISTINCT athlete_id FROM activity_census)
               AND (c.intervals_id = m.activity_id OR ",
            crate::persistence::ride_sources::intervals_names_sql!(
                "m.activity_id",
                "c.intervals_id"
            ),
            ")
               AND c.has_latlng = 1
               AND NOT ({settled_out})
               AND NOT {stored})
         OR (NOT EXISTS (
                 SELECT 1 FROM activity_census c
                 WHERE (c.intervals_id = m.activity_id OR ",
            crate::persistence::ride_sources::intervals_names_sql!(
                "m.activity_id",
                "c.intervals_id"
            ),
            "))
             AND EXISTS (
                 SELECT 1 FROM activity_bodies ab,
                              json_each(CASE WHEN json_valid(ab.raw) THEN ab.raw END,
                                        '$.stream_types') st
                 WHERE ab.activity_id = m.activity_id
                   AND st.value = 'latlng')))"
        ),
        settled_out = CENSUS_TRACK_SETTLED_OUT.as_str(),
        stored = CENSUS_TRACK_STORED,
    )
});

/// Prefix of one key per athlete, valued with the epoch second their whole
/// intervals.icu list was last read. An activity listed in that read was on
/// intervals.icu that day, which is all the census can claim.
pub(crate) const CENSUS_CHECKED_AT_PREFIX: &str = "__census_checked_at:";

pub(crate) fn census_checked_key(athlete_id: &str) -> String {
    format!("{CENSUS_CHECKED_AT_PREFIX}{athlete_id}")
}

/// When the whole list of `athlete_id` was last read, none before the first
/// census since the stamp was added. Unit: epoch_second.
pub(crate) fn census_checked_at(conn: &rusqlite::Connection, athlete_id: &str) -> Option<i64> {
    crate::persistence::settings::setting_from(conn, &census_checked_key(athlete_id))
        .ok()
        .flatten()
        .and_then(|value| value.parse().ok())
}

/// Why a track can never be stored from what the server returned.
///
/// Only the two refusals that are final: a failed fetch is not one, and is
/// not representable here, so it cannot be recorded by mistake.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrackRefusalKind {
    /// The response carried no `latlng` series.
    NoTrack,
    /// The series is under two storable points.
    TooShort,
}

/// What a census did to the library: the activities it removed, and those
/// that left intervals.icu but stay for a section's sake.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CensusOutcome {
    pub removed: Vec<String>,
    pub kept: Vec<String>,
}

impl TrackRefusalKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            TrackRefusalKind::NoTrack => "no_track",
            TrackRefusalKind::TooShort => "too_short",
        }
    }
}

pub(super) static CENSUS_ROW_OWED: LazyLock<String> = LazyLock::new(|| {
    format!(
        concat!(
            "c.fetched_sync_date IS NULL
     OR {changed}
     OR NOT EXISTS (
          SELECT 1 FROM activity_bodies b
          WHERE b.activity_id = c.intervals_id
             OR b.activity_id = ",
            crate::persistence::ride_sources::intervals_holder_sql!("c.intervals_id"),
            ")"
        ),
        changed = CENSUS_ROW_CHANGED.as_str()
    )
});

impl PersistentEngine {
    /// Record the census: what intervals.icu says this athlete's history
    /// holds, keyed on the athlete so a second sign-in never reads the first
    /// one's coverage.
    ///
    /// The pull spans all history in one request, so an id the new census does
    /// not carry is gone upstream and its row goes with it: a row left behind
    /// would answer "already there" for an activity that no longer exists. An
    /// empty census is refused for the same reason `reconcile_against_census`
    /// refuses one, a failed request and an emptied account being
    /// indistinguishable here.
    ///
    /// `fetched_sync_date` is not upstream's to say and survives the rewrite.
    /// It records the version this device came away with, so clearing it made
    /// every window owe its download again after any sync: `window_is_covered`
    /// answered false everywhere, the feed re-downloaded pages it held, and
    /// every chart said "not downloaded yet" over a library that was fully
    /// downloaded. An id that leaves the account and returns is a new download
    /// either way, because its row went with the id.
    ///
    /// Written as an upsert that touches a row only when an upstream field
    /// moved, then a delete of the athlete's rows whose ids the pull did not
    /// carry. The pull is the whole history on every sync and nearly all of it
    /// is unchanged, so rewriting every row to move a stamp cost one write per
    /// activity under the write lock for nothing. `census_at` moves only with
    /// the row, so it reads as when upstream last changed it here. Returns the
    /// transaction's result.
    pub fn record_activity_census(
        &mut self,
        athlete_id: &str,
        entries: &[ActivityCensusEntry],
    ) -> SqlResult<()> {
        self.record_activity_census_at(athlete_id, entries, chrono::Utc::now().timestamp())
    }

    /// [`Self::record_activity_census`] read at `now`, which the census
    /// stamp records as the time this athlete's whole list was last read.
    /// Unit: epoch_second.
    pub fn record_activity_census_at(
        &mut self,
        athlete_id: &str,
        entries: &[ActivityCensusEntry],
        now: i64,
    ) -> SqlResult<()> {
        if athlete_id.is_empty() || entries.is_empty() {
            return Ok(());
        }
        let ids = serde_json::to_string(&entries.iter().map(|e| e.id.as_str()).collect::<Vec<_>>())
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let written = (|| -> SqlResult<()> {
            {
                let mut stmt = tx.prepare(
                    "INSERT INTO activity_census
                         (athlete_id, intervals_id, start_date_local, created, icu_sync_date,
                          has_latlng, has_series)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT(athlete_id, intervals_id) DO UPDATE SET
                         start_date_local = excluded.start_date_local,
                         created = excluded.created,
                         icu_sync_date = excluded.icu_sync_date,
                         has_latlng = excluded.has_latlng,
                         has_series = excluded.has_series,
                         census_at = datetime('now')
                     WHERE activity_census.start_date_local IS NOT excluded.start_date_local
                        OR activity_census.created IS NOT excluded.created
                        OR activity_census.icu_sync_date IS NOT excluded.icu_sync_date
                        OR activity_census.has_latlng IS NOT excluded.has_latlng
                        OR activity_census.has_series IS NOT excluded.has_series",
                )?;
                for entry in entries {
                    stmt.execute(params![
                        athlete_id,
                        entry.id,
                        entry.start_date_local,
                        entry.created,
                        entry.icu_sync_date,
                        entry.has_latlng,
                        entry.has_series,
                    ])?;
                }
            }
            tx.execute(
                "DELETE FROM activity_census
                 WHERE athlete_id = ?1
                   AND intervals_id NOT IN (SELECT value FROM json_each(?2))",
                params![athlete_id, ids],
            )?;
            tx.execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                                                updated_at = excluded.updated_at",
                params![census_checked_key(athlete_id), now.to_string(), now],
            )?;
            reopen_changed_answers(&tx)?;
            Ok(())
        })();
        written?;
        tx.commit()
    }

    /// Remember the tracks refused for good, against the version the census
    /// names now. An id the census does not carry for this athlete is ignored:
    /// there is no row to hold the refusal, and nothing would ask for it.
    pub fn record_track_refusals(
        &self,
        athlete_id: &str,
        refusals: &[(String, TrackRefusalKind)],
    ) -> SqlResult<()> {
        if athlete_id.is_empty() || refusals.is_empty() {
            return Ok(());
        }
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        {
            let mut stmt = tx.prepare(
                "UPDATE activity_census
                 SET track_refusal = ?3, track_refused_sync_date = icu_sync_date
                 WHERE athlete_id = ?1 AND intervals_id = ?2",
            )?;
            for (id, kind) in refusals {
                stmt.execute(params![athlete_id, id, kind.as_str()])?;
            }
        }
        tx.commit()
    }

    /// The activities whose track the engine refused for good and whose
    /// upstream version has not moved since. Asking the server again returns
    /// the same stream, so none of these is a fetch candidate.
    pub fn refused_track_ids(&self, athlete_id: &str) -> Vec<String> {
        pooled::refused_track_ids(&self.db, athlete_id)
    }

    /// Count the settled runs of each failed track against the version the
    /// census names now, and clear the count of each that landed. An id the
    /// census does not carry for this athlete is ignored.
    pub fn record_track_fetch_outcomes(
        &self,
        athlete_id: &str,
        landed: &[String],
        failed: &[String],
    ) -> SqlResult<()> {
        if athlete_id.is_empty() || (landed.is_empty() && failed.is_empty()) {
            return Ok(());
        }
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        {
            let mut clear = tx.prepare(
                "UPDATE activity_census
                 SET track_fetch_failures = 0, track_failed_sync_date = NULL
                 WHERE athlete_id = ?1 AND intervals_id = ?2 AND track_fetch_failures != 0",
            )?;
            for id in landed {
                clear.execute(params![athlete_id, id])?;
            }
            let mut bump = tx.prepare(
                "UPDATE activity_census
                 SET track_fetch_failures =
                         CASE WHEN track_failed_sync_date IS icu_sync_date
                              THEN track_fetch_failures + 1 ELSE 1 END,
                     track_failed_sync_date = icu_sync_date
                 WHERE athlete_id = ?1 AND intervals_id = ?2",
            )?;
            for id in failed {
                bump.execute(params![athlete_id, id])?;
            }
        }
        tx.commit()
    }

    /// How many tracks the engine gave up on that Retry failed would ask for
    /// again: those a refusal for good does not explain.
    pub(crate) fn given_up_track_count(conn: &rusqlite::Connection) -> SqlResult<u64> {
        let count: i64 = conn.query_row(
            &format!(
                "SELECT COUNT(*) FROM activity_census c
                 WHERE ({unavailable}) AND NOT ({refused}) AND NOT {left_alone}",
                unavailable = CENSUS_TRACK_UNAVAILABLE.as_str(),
                refused = CENSUS_TRACK_REFUSED,
                left_alone = CENSUS_TRACK_LEFT_ALONE,
            ),
            [],
            |row| row.get(0),
        )?;
        Ok(count.max(0) as u64)
    }

    /// Ask again for every track the engine gave up on, on the athlete's
    /// request. The census row's failure count and mark are cleared and the
    /// track's job row, which carries its attempts and backoff, is dropped, so
    /// the next pass owes it and asks the server as for a track never tried.
    /// A track refused for good stays refused: the server would answer the
    /// same. `None` when no athlete is signed in or nothing was reopened.
    pub fn reopen_given_up_tracks(&self) -> SqlResult<Option<ReopenedTracks>> {
        self.reopen_given_up_tracks_of(None)
    }

    /// [`Self::reopen_given_up_tracks`] for one activity alone when `only` names
    /// it, so a row's own Retry asks for nothing else.
    pub fn reopen_given_up_tracks_of(
        &self,
        only: Option<&str>,
    ) -> SqlResult<Option<ReopenedTracks>> {
        let Some(athlete_id) = crate::persistence::library::identity::account_of(
            &self.db,
            crate::persistence::library::sources::FfiSourceKind::Intervals,
        ) else {
            return Ok(None);
        };
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let reopened: Vec<(String, Option<String>)> = {
            let mut stmt = tx.prepare(&format!(
                "SELECT c.intervals_id, c.start_date_local FROM activity_census c
                 WHERE c.athlete_id = ?1 AND ({unavailable}) AND NOT ({refused})
                   AND (?2 IS NULL OR c.intervals_id = ?2)
                   AND NOT {left_alone}",
                unavailable = CENSUS_TRACK_UNAVAILABLE.as_str(),
                refused = CENSUS_TRACK_REFUSED,
                left_alone = CENSUS_TRACK_LEFT_ALONE,
            ))?;
            stmt.query_map(params![athlete_id, only], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<SqlResult<_>>()?
        };
        {
            let mut clear = tx.prepare(
                "UPDATE activity_census
                 SET track_fetch_failures = 0, track_failed_sync_date = NULL
                 WHERE athlete_id = ?1 AND intervals_id = ?2",
            )?;
            let mut forget = tx.prepare("DELETE FROM job_attempts WHERE key = ?1")?;
            for (id, _) in &reopened {
                clear.execute(params![athlete_id, id])?;
                forget.execute(params![
                    crate::net::tracks::attempts::track_key(id).as_str()
                ])?;
            }
        }
        tx.commit()?;
        let days = || {
            reopened
                .iter()
                .filter_map(|(_, start)| start.as_deref().and_then(|s| s.get(..10)))
        };
        let (Some(oldest), Some(newest)) = (days().min(), days().max()) else {
            return Ok(None);
        };
        Ok(Some(ReopenedTracks {
            oldest: oldest.to_string(),
            newest: newest.to_string(),
        }))
    }

    /// The tracks a GPS pass still owes for an athlete between two local
    /// days, inclusive, newest first. See `pooled::gps_fetch_candidates`.
    pub fn gps_fetch_candidates(
        &self,
        athlete_id: &str,
        oldest: &str,
        newest: &str,
    ) -> Vec<crate::ffi::ActivitySportMapping> {
        pooled::gps_fetch_candidates(&self.db, athlete_id, oldest, newest)
    }

    /// The activities whose track failed the limit of settled runs and whose
    /// upstream version has not moved since. Not fetch candidates.
    pub fn unavailable_track_ids(&self, athlete_id: &str) -> Vec<String> {
        pooled::unavailable_track_ids(&self.db, athlete_id)
    }

    /// The tracks the engine has given up on, newest first. See
    /// `pooled::given_up_tracks`.
    pub fn given_up_tracks(&self, athlete_id: &str) -> crate::FfiGivenUpTracks {
        pooled::given_up_tracks(&self.db, athlete_id)
    }

    /// The census as last recorded for an athlete.
    pub fn activity_census(&self, athlete_id: &str) -> Vec<ActivityCensusEntry> {
        let mut stmt = match self.db.prepare(
            "SELECT intervals_id, start_date_local, created, icu_sync_date, has_latlng,
                    has_series
             FROM activity_census WHERE athlete_id = ?",
        ) {
            Ok(stmt) => stmt,
            Err(e) => {
                log::warn!("veloqrs: [census] coverage read failed: {}", e);
                return Vec::new();
            }
        };
        let rows = stmt.query_map(params![athlete_id], |row| {
            Ok(ActivityCensusEntry {
                id: row.get(0)?,
                start_date_local: row.get(1)?,
                created: row.get(2)?,
                icu_sync_date: row.get(3)?,
                has_latlng: row.get(4)?,
                has_series: row.get(5)?,
            })
        });
        match rows {
            Ok(rows) => rows.flatten().collect(),
            Err(e) => {
                log::warn!("veloqrs: [census] coverage read failed: {}", e);
                Vec::new()
            }
        }
    }

    /// Ids this athlete's sync wrote, as the server names them, paired with
    /// the local key.
    ///
    /// Every stored activity is one, track or not. The track store is the
    /// only writer of `activities`, so a trainer ride, a swim or strength work
    /// has metrics and a body and no row there. Its key is the server's id,
    /// unless the device minted it and its upload's id is held in `ride_sources`.
    ///
    /// Scoped by the holder, and each scope is a library wiped if it is
    /// dropped. Only a ride with a live, connected intervals.icu holder under
    /// the signed-in account is read, so a ride the server never named and a
    /// ride held under another account are out. A demo row is out by its key,
    /// since the ingest gives it a holder named by that key, and a holder that
    /// carries a `demo-` id is out too, since no census names one.
    /// A row dated after `newest` is one the census could not have named. And
    /// the comparison is against the id the holder carries, never against the
    /// key, or a row the device minted would read as deleted the moment it was
    /// stored.
    pub fn census_candidates(&self, newest: &str) -> Vec<(String, String)> {
        let mut stmt = match self
            .db
            .prepare(super::super::ride_sources::CENSUS_CANDIDATES_SQL)
        {
            Ok(stmt) => stmt,
            Err(e) => {
                log::warn!("veloqrs: [census] candidate read failed: {}", e);
                return Vec::new();
            }
        };
        let rows = stmt.query_map(params![newest], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        });
        match rows {
            Ok(rows) => rows.flatten().collect(),
            Err(e) => {
                log::warn!("veloqrs: [census] candidate read failed: {}", e);
                Vec::new()
            }
        }
    }

    /// Stamp gone each intervals.icu holder the census does not name on a ride
    /// it still names through another holder, so a copy the athlete deleted
    /// there stops counting as held and stops being a candidate. Only holders
    /// `candidates` lists are touched: the live, connected ones.
    fn depart_unnamed_holders_of_named_rides(
        &self,
        candidates: &[(String, String)],
        named: &std::collections::HashSet<&str>,
        still_named: &std::collections::HashSet<&str>,
    ) {
        let now = chrono::Utc::now().timestamp();
        for (key, intervals_id) in candidates {
            if named.contains(intervals_id.as_str()) || !still_named.contains(key.as_str()) {
                continue;
            }
            if let Err(e) = self.db.execute(
                "UPDATE ride_sources SET gone_at = ?3
                 WHERE activity_id = ?1 AND kind = 'intervals' AND upstream_ref = ?2
                   AND gone_at IS NULL",
                params![key, intervals_id, now],
            ) {
                log::warn!(
                    "veloqrs: [census] departure of {} from {} failed: {}",
                    intervals_id,
                    key,
                    e
                );
            }
        }
    }

    /// Remove every stored activity the census does not carry, re-anchoring
    /// any section that pointed at one first. Returns the local keys removed.
    ///
    /// **`upstream` must be a census that succeeded whole.** A truncated or
    /// empty list is indistinguishable from an athlete who deleted everything,
    /// and a blind difference then wipes the library, so an empty one removes
    /// nothing and says so.
    pub fn reconcile_against_census(&mut self, upstream: &[String], newest: &str) -> Vec<String> {
        self.reconcile_against_census_in_run(upstream, newest, None)
    }

    /// [`Self::reconcile_against_census`] for a run, whose key each removal's
    /// history row carries so the run can list what it removed.
    pub(crate) fn reconcile_against_census_in_run(
        &mut self,
        upstream: &[String],
        newest: &str,
        run_key: Option<&crate::persistence::job_runs::RunKey>,
    ) -> Vec<String> {
        self.reconcile_census_for_run(upstream, newest, run_key)
            .removed
    }

    /// [`Self::reconcile_against_census_in_run`], also naming the activities
    /// that left intervals.icu and stay because a section has no other member.
    /// A claim released to another source is neither.
    pub(crate) fn reconcile_census_for_run(
        &mut self,
        upstream: &[String],
        newest: &str,
        run_key: Option<&crate::persistence::job_runs::RunKey>,
    ) -> CensusOutcome {
        let mut kept = Vec::new();
        let removed = self.reconcile_census_inner(upstream, newest, run_key, &mut kept);
        CensusOutcome { removed, kept }
    }

    fn reconcile_census_inner(
        &mut self,
        upstream: &[String],
        newest: &str,
        run_key: Option<&crate::persistence::job_runs::RunKey>,
        kept: &mut Vec<String>,
    ) -> Vec<String> {
        if upstream.is_empty() {
            log::info!("veloqrs: [census] empty census, nothing reconciled");
            return Vec::new();
        }
        let named: std::collections::HashSet<&str> = upstream.iter().map(String::as_str).collect();
        let candidates = self.census_candidates(newest);
        // A ride is named when any of its intervals.icu holders is, and a ride
        // with several holders the census does not name is one vanished ride.
        let still_named: std::collections::HashSet<&str> = candidates
            .iter()
            .filter(|(_, intervals_id)| named.contains(intervals_id.as_str()))
            .map(|(key, _)| key.as_str())
            .collect();
        let mut seen = std::collections::HashSet::new();
        let vanished: Vec<String> = candidates
            .iter()
            .map(|(key, _)| key)
            .filter(|key| !still_named.contains(key.as_str()) && seen.insert(key.as_str()))
            .cloned()
            .collect();
        self.revive_named_holders(&named);
        self.forget_returned_departures(&vanished);
        self.depart_unnamed_holders_of_named_rides(&candidates, &named, &still_named);
        let mut vanished = vanished;
        vanished.extend(self.departed_rides_kept_whole(&named));
        if vanished.is_empty() {
            return Vec::new();
        }

        let mut removed = Vec::with_capacity(vanished.len());
        let mut swept: Vec<Bounds> = Vec::new();
        for key in vanished {
            // A ride another source also holds loses only intervals.icu's
            // claim, so what the other source gave stays.
            match self.release_if_held_elsewhere(&key) {
                Ok(true) => continue,
                Ok(false) => {}
                Err(e) => {
                    log::warn!("veloqrs: [census] claim release of {} failed: {}", key, e);
                    continue;
                }
            }
            if !self.release_section_references(&key, None) {
                // A section's only visit was this activity, so there is
                // nothing to re-cut against. The row is protected and the
                // delete is skipped. The server's curves no longer carry it,
                // so its sport is stamped, once for the departure rather than
                // once per census.
                log::info!(
                    "veloqrs: [census] {} left upstream but a section has no other member, kept",
                    key
                );
                if let Err(e) = self.stamp_kept_departure(&key) {
                    log::warn!(
                        "veloqrs: [census] curve stamp for kept {} failed: {}",
                        key,
                        e
                    );
                }
                kept.push(key);
                continue;
            }
            match self.remove_departed_activity_in_run(&key, run_key) {
                Ok(bounds) => {
                    if let Some(bounds) = bounds {
                        swept.push(bounds);
                    }
                    removed.push(key);
                }
                Err(e) => log::warn!("veloqrs: [census] removal of {} failed: {}", key, e),
            }
        }
        // One sweep for the whole reconcile rather than one per activity: this
        // loop runs inside a single engine hold, and a thread apiece would each
        // overwrite the cancel token of the one before it.
        self.sweep_tiles_for(swept, "activities removed by the census");
        if !removed.is_empty() {
            log::info!(
                "veloqrs: [census] {} activities left intervals.icu and were removed",
                removed.len()
            );
        }
        removed
    }

    /// Rides whose only holder is a departed intervals.icu one and whose only
    /// original is the one intervals.icu gave: the census deleted their holder
    /// while an earlier rule kept the ride. A ride a section still anchors to
    /// is left, since removing it would move the section.
    /// The census decides: a ride it names is never one it dropped.
    fn departed_rides_kept_whole(&self, named: &std::collections::HashSet<&str>) -> Vec<String> {
        let keys: Vec<String> = match self
            .db
            .prepare(super::super::ride_sources::DEPARTED_INTERVALS_ONLY_SQL)
            .and_then(|mut stmt| {
                stmt.query_map([], |row| row.get::<_, String>(0))?
                    .collect::<SqlResult<_>>()
            }) {
            Ok(keys) => keys,
            Err(e) => {
                log::warn!("veloqrs: [census] departed ride read failed: {}", e);
                return Vec::new();
            }
        };
        keys.into_iter()
            .filter(|key| {
                !self
                    .holder_ids_of(key)
                    .iter()
                    .any(|id| named.contains(id.as_str()))
            })
            .filter(|key| self.sections_anchored_to(key).is_empty())
            .collect()
    }

    fn holder_ids_of(&self, key: &str) -> Vec<String> {
        self.db
            .prepare(
                "SELECT upstream_ref FROM ride_sources WHERE activity_id = ?1 AND kind = 'intervals'",
            )
            .and_then(|mut stmt| {
                stmt.query_map([key], |row| row.get::<_, String>(0))?
                    .collect::<SqlResult<_>>()
            })
            .unwrap_or_default()
    }

    /// A holder stamped gone while its account was replaced is live again once
    /// that account is connected and its census names the ride.
    fn revive_named_holders(&self, named: &std::collections::HashSet<&str>) {
        let departed: SqlResult<Vec<(String, String)>> = self
            .db
            .prepare(
                "SELECT rs.activity_id, rs.upstream_ref FROM ride_sources rs
                 WHERE rs.kind = 'intervals' AND rs.gone_at IS NOT NULL
                   AND (rs.account_ref = '' OR EXISTS (
                        SELECT 1 FROM library_sources ls
                        WHERE ls.kind = 'intervals' AND ls.account_ref = rs.account_ref))",
            )
            .and_then(|mut stmt| {
                stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                    .collect()
            });
        let Ok(departed) = departed else { return };
        for (id, upstream) in departed.iter().filter(|(_, u)| named.contains(u.as_str())) {
            if let Err(e) = self.db.execute(
                "UPDATE ride_sources SET gone_at = NULL
                 WHERE activity_id = ?1 AND kind = 'intervals' AND upstream_ref = ?2",
                params![id, upstream],
            ) {
                log::warn!("veloqrs: [census] revival of {} failed: {}", id, e);
            }
        }
    }

    /// Drop intervals.icu's claim on `key` when another source holds the ride.
    /// True when it did, and the ride stays.
    fn release_if_held_elsewhere(&mut self, key: &str) -> SqlResult<bool> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        if !super::super::ride_sources::held_by_another(
            &tx,
            key,
            crate::persistence::SourceKind::Intervals,
        )? {
            return Ok(false);
        }
        if super::super::ride_sources::depart_intervals_claim(
            &tx,
            key,
            chrono::Utc::now().timestamp(),
        )? {
            super::history::note_left_source(&tx, key, "intervals", "held_by_another_source")?;
        }
        tx.commit()?;
        log::info!(
            "veloqrs: [census] {} left intervals.icu, kept for its other source",
            key
        );
        Ok(true)
    }

    /// Sections whose current line is sliced from this activity, through the
    /// custom anchor or the representative triple a detected section carries.
    /// Old geometry versions cut from it are not listed: they are kept
    /// readable by `materialise_geometry_cut_from`, not by moving a section.
    pub fn sections_anchored_to(&self, activity_id: &str) -> Vec<String> {
        let mut stmt = match self.db.prepare(
            "SELECT id FROM sections
             WHERE source_activity_id = ?1 OR representative_activity_id = ?1",
        ) {
            Ok(stmt) => stmt,
            Err(_) => return Vec::new(),
        };
        let rows = stmt.query_map(params![activity_id], |row| row.get::<_, String>(0));
        match rows {
            Ok(rows) => rows.flatten().collect(),
            Err(_) => Vec::new(),
        }
    }
}
