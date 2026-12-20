//! Each climbing activity's best window per length, stored when its inputs move.
//!
//! The climb curve takes a maximum per window over every activity of a sport,
//! and measuring each track on demand misses the tap budget on a cold read. So
//! `activity_climb_bests` holds what [`best_climb_windows`] gives over
//! [`CLIMB_WINDOWS_S`] for each activity, and [`refresh`] is its one writer.
//! Its inputs are the stored track's elevation, the stored time stream and the
//! activity's sport, and every writer of one of those calls it inside the
//! transaction that moved it. A removal takes the rows by cascade.
//!
//! Each row names the climbing read whose family counts the activity's sport,
//! and whether its track's elevation is one the reads trust: the writer sets
//! both, and triggers on `gps_tracks` follow a change of source, which is
//! recorded without the rows being measured again. A read walks one family's
//! shown rows of a window fastest first, so it takes the best without reading
//! every row the library holds.
//!
//! An activity that was measured and gave no window, a track with no
//! elevation for one, holds a single row at [`NO_WINDOW_S`], which every read
//! of the windows leaves out.
//!
//! A library stored before the table holds the inputs and no rows. What is owed
//! is read from the tables rather than flagged: a measurable activity with no
//! row. [`start_backfill`] works it off on a thread of its own, in pages.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::codec::{self, TrackRead};
use super::records::activity_sport_sql;
use super::{PersistentEngine, with_persistent_engine_for};
use crate::metrics::vertical_power::{CLIMB_WINDOWS_S, ClimbBest, best_climb_windows};
use crate::persistence::start::FfiStartOutcome;
use crate::sport::{UNPOWERED_ELEVATION_EXCLUDED, climbing_family, sql_list};

/// The `window_s` of the row an activity holds when it was measured and gave
/// no window, so it is not owed again until its inputs move.
pub(crate) const NO_WINDOW_S: u32 = 0;

/// The settings row that marks the Best Efforts judgement owed. Device-local:
/// a backup does not carry it and `clear` removes it.
pub(crate) const JUDGEMENT_OWED_KEY: &str = "__best_efforts_judgement_owed";

/// Activities measured under one hold of the engine lock.
const PAGE: usize = 25;

static RUNNING: AtomicBool = AtomicBool::new(false);

thread_local! {
    static REFRESHES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    static JUDGEMENTS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
pub(crate) fn reset_test_refreshes() {
    REFRESHES.with(|count| count.set(0));
    JUDGEMENTS.with(|count| count.set(0));
}

/// How many times this thread has judged the Best Efforts seen-state.
#[cfg(test)]
pub(crate) fn judgements() -> usize {
    JUDGEMENTS.with(std::cell::Cell::get)
}

/// How many activities this thread has measured and rewritten.
#[cfg(test)]
pub(crate) fn refreshes() -> usize {
    REFRESHES.with(std::cell::Cell::get)
}

/// Replace one activity's rows with what its stored inputs give now.
///
/// It gets no rows when its sport is outside its own climbing family, when it
/// has no readable track or no time stream, or when the two differ in length.
/// A window the track cannot measure gets no row. An activity that would be
/// owed and measures to no window at all gets the [`NO_WINDOW_S`] row, so it
/// leaves the owed set until its inputs move.
///
/// The Best Efforts seen-state is judged against the new rows, so a best from
/// an import, a recording or a retype is new like one from a sync. The
/// judgement is only marked owed here ([`owe_judgement`]): the writer that ends
/// a batch, page or fetch settles it once ([`settle_judgement`]), and a Best
/// Efforts read or the next open settles one nobody did.
pub(crate) fn refresh(conn: &Connection, activity_id: &str) -> SqlResult<()> {
    rewrite(conn, activity_id)?;
    owe_judgement(conn)
}

/// [`refresh`] for a batch: every activity is rewritten, then the seen-state
/// is judged once, so a batch costs one judgement and not one per activity.
pub(crate) fn refresh_all<'a>(
    conn: &Connection,
    activity_ids: impl IntoIterator<Item = &'a str>,
) -> SqlResult<()> {
    let mut any = false;
    for id in activity_ids {
        rewrite(conn, id)?;
        any = true;
    }
    if any {
        owe_judgement(conn)?;
        settle_judgement(conn);
    }
    Ok(())
}

/// Mark the Best Efforts judgement owed. The mark is a settings row, so it
/// outlives the process, and it is written only when absent, so a batch of
/// writers marks once.
pub(crate) fn owe_judgement(conn: &Connection) -> SqlResult<()> {
    conn.prepare_cached("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?1, '1', strftime('%s', 'now'))")?
        .execute(params![JUDGEMENT_OWED_KEY])?;
    Ok(())
}

/// Whether a writer has moved the climb rows or the curves since the last
/// judgement.
pub(crate) fn judgement_owed(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT 1 FROM settings WHERE key = ?1",
        params![JUDGEMENT_OWED_KEY],
        |_| Ok(()),
    )
    .optional()
    .ok()
    .flatten()
    .is_some()
}

/// Judge the Best Efforts seen-state if it is owed, once, and clear the mark.
/// A failure leaves it owed, to be judged at the next settle, and never fails
/// the write behind it.
pub(crate) fn settle_judgement(conn: &Connection) {
    if !judgement_owed(conn) {
        return;
    }
    #[cfg(test)]
    JUDGEMENTS.with(|count| count.set(count.get() + 1));
    if let Err(error) = super::fitness::bests_seen::refresh(conn, crate::clock::Clock::now()) {
        log::warn!("[Climb] best efforts seen-state not judged: {error}");
    }
}

/// Judge what a writer left owed before a read shows it. A read with nothing
/// owed takes no engine lock.
pub(crate) fn settle_before_read() -> Result<(), crate::error::VeloqError> {
    if crate::error::with_reader_try(|conn| {
        Ok::<bool, crate::error::VeloqError>(judgement_owed(conn))
    })? {
        crate::error::with_engine(|engine| engine.settle_best_efforts_judgement())?;
    }
    Ok(())
}

impl PersistentEngine {
    /// Judge the Best Efforts seen-state if a writer left it owed. A fetch or
    /// a page calls it when it ends.
    pub(crate) fn settle_best_efforts_judgement(&self) {
        settle_judgement(&self.db);
    }
}

fn rewrite(conn: &Connection, activity_id: &str) -> SqlResult<()> {
    REFRESHES.with(|count| count.set(count.get() + 1));
    let (bests, family) = measure(conn, activity_id)?;
    conn.prepare_cached("DELETE FROM activity_climb_bests WHERE activity_id = ?1")?
        .execute(params![activity_id])?;
    if bests.is_empty() && is_owed(conn, activity_id)? {
        conn.prepare_cached(
            "INSERT INTO activity_climb_bests (activity_id, window_s, start_idx, end_idx, vam)
             VALUES (?1, ?2, 0, 0, 0.0)",
        )?
        .execute(params![activity_id, NO_WINDOW_S])?;
        return Ok(());
    }
    let mut insert = conn.prepare_cached(
        "INSERT INTO activity_climb_bests
             (activity_id, window_s, start_idx, end_idx, vam, family, shown)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, COALESCE((
             SELECT elevation_source IN (?7, ?8) FROM gps_tracks WHERE activity_id = ?1), 0))",
    )?;
    for best in bests {
        insert.execute(params![
            activity_id,
            best.window_s,
            best.start as i64,
            best.end as i64,
            best.vam,
            family,
            super::ELEVATION_SOURCE_DEVICE,
            super::ELEVATION_SOURCE_RECORDED
        ])?;
    }
    Ok(())
}

/// The climbing read whose family counts `sport`: the base sport the Best
/// Efforts page reads it under, or none for a sport no climbing read takes.
/// The elevation's source decides separately whether the read shows the rows.
pub(crate) fn read_family(sport: &str) -> Option<&'static str> {
    crate::persistence::screens::CLIMB_SPORTS
        .into_iter()
        .find(|read| climbing_family(read).contains(&sport))
}

/// The activity's windows, with the climbing read that counts them.
fn measure(
    conn: &Connection,
    activity_id: &str,
) -> SqlResult<(Vec<ClimbBest>, Option<&'static str>)> {
    let Some(sport) = conn
        .query_row(
            &format!(
                "SELECT {} FROM activities a
                 LEFT JOIN activity_metrics am ON am.activity_id = a.id
                 WHERE a.id = ?1",
                activity_sport_sql()
            ),
            params![activity_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
    else {
        return Ok((Vec::new(), None));
    };
    if !climbing_family(&sport).contains(&sport.as_str()) {
        return Ok((Vec::new(), None));
    }
    // The stream first: a track stored before its stream is the common
    // case on a first sync, and it is not worth decoding the track for.
    let Some(times) = conn
        .query_row(
            "SELECT times FROM time_streams WHERE activity_id = ?1",
            params![activity_id],
            |row| row.get::<_, Vec<u8>>(0),
        )
        .optional()?
    else {
        return Ok((Vec::new(), None));
    };
    let times = match codec::deserialize::<Vec<u32>>(&times) {
        Ok(times) => times,
        Err(error) => {
            log::error!("time_streams {activity_id}: times read failed: {error}");
            return Ok((Vec::new(), None));
        }
    };
    let Some(blob) = codec::track_blob(conn, activity_id)? else {
        return Ok((Vec::new(), None));
    };
    let TrackRead::Present(points) = TrackRead::of_row(conn, activity_id, &blob) else {
        return Ok((Vec::new(), None));
    };
    if times.len() != points.len() || super::activities::elevation_is_owed(conn, activity_id)? {
        return Ok((Vec::new(), None));
    }
    let elevation: Vec<Option<f64>> = points.iter().map(|p| p.elevation).collect();
    Ok((
        best_climb_windows(&times, &elevation, &CLIMB_WINDOWS_S)
            .into_iter()
            .flatten()
            .collect(),
        read_family(&sport),
    ))
}

/// What a measurable activity looks like before it has rows: a climbing sport
/// whose stored track and time stream agree in length and that holds no row.
/// A stream of another length is never measured, so it is never owed.
fn owed_from_sql() -> String {
    format!(
        "FROM activities a
         JOIN gps_tracks g ON g.activity_id = a.id
         JOIN time_streams t ON t.activity_id = a.id AND t.point_count = g.point_count
         LEFT JOIN activity_metrics am ON am.activity_id = a.id
         WHERE {sport} NOT IN ({})
           AND NOT EXISTS (SELECT 1 FROM activity_climb_bests b WHERE b.activity_id = a.id)",
        sql_list(UNPOWERED_ELEVATION_EXCLUDED),
        sport = activity_sport_sql()
    )
}

fn is_owed(conn: &Connection, activity_id: &str) -> SqlResult<bool> {
    conn.prepare_cached(&format!(
        "SELECT EXISTS (SELECT 1 {} AND a.id = ?1)",
        owed_from_sql()
    ))?
    .query_row(params![activity_id], |row| row.get(0))
}

/// How many activities are owed rows. Reads through any connection, so the
/// climb curve can report it from the read pool.
pub(crate) fn owed_count(conn: &Connection) -> SqlResult<u64> {
    conn.query_row(&format!("SELECT COUNT(*) {}", owed_from_sql()), [], |row| {
        row.get::<_, i64>(0)
    })
    .map(|count| count.max(0) as u64)
}

/// How many activities of `sports` starting at or after `since` and at or
/// before `until` are owed rows, either edge left open when it is empty.
pub(crate) fn owed_among(
    conn: &Connection,
    sports: &[&str],
    since: Option<i64>,
    until: Option<i64>,
) -> SqlResult<u64> {
    let sql = format!(
        "SELECT COUNT(*) {} AND {} IN ({}) AND (?1 IS NULL OR a.start_date >= ?1)
            AND (?2 IS NULL OR a.start_date <= ?2)",
        owed_from_sql(),
        activity_sport_sql(),
        sql_list(sports)
    );
    conn.prepare_cached(&sql)?
        .query_row(params![since, until], |row| row.get::<_, i64>(0))
        .map(|count| count.max(0) as u64)
}

impl PersistentEngine {
    /// Activities owed climb rows.
    #[cfg(test)]
    pub(crate) fn climb_bests_owed(&self) -> SqlResult<u64> {
        owed_count(&self.db)
    }

    /// Measure up to `limit` owed activities not yet in `attempted`, newest
    /// first, and return how many it took.
    ///
    /// Every activity taken leaves the owed set, with its windows or with the
    /// no-window row. The pass still remembers the ones it has taken, so an
    /// activity that somehow stays owed ends the pass rather than holding it.
    pub(crate) fn backfill_climb_bests_page(
        &self,
        attempted: &mut HashSet<String>,
        limit: usize,
    ) -> SqlResult<usize> {
        let sql = format!(
            "SELECT a.id {} ORDER BY a.start_date DESC, a.id LIMIT ?1",
            owed_from_sql()
        );
        // Taken ones are skipped in Rust, so the page is read wide enough to
        // still hold `limit` fresh ids behind them.
        let width = i64::try_from(limit + attempted.len()).unwrap_or(i64::MAX);
        let ids: Vec<String> = self
            .db
            .prepare(&sql)?
            .query_map(params![width], |row| row.get::<_, String>(0))?
            .collect::<SqlResult<Vec<_>>>()?
            .into_iter()
            .filter(|id| !attempted.contains(id))
            .take(limit)
            .collect();
        for id in &ids {
            attempted.insert(id.clone());
            in_connection_write_txn(&self.db, |conn| rewrite(conn, id))?;
        }
        if !ids.is_empty() {
            in_connection_write_txn(&self.db, |conn| {
                owe_judgement(conn)?;
                settle_judgement(conn);
                Ok(())
            })?;
        }
        Ok(ids.len())
    }
}

/// Work the owed rows off in pages, each under its own hold of the engine
/// lock, so a sync or a read waits for one page and not for the library.
/// Stops when nothing is owed, when the library it began against is replaced,
/// or when a page fails.
fn run_pass(install: u64) -> usize {
    let mut attempted = HashSet::new();
    let mut total = 0;
    loop {
        match with_persistent_engine_for(install, |engine| {
            engine.backfill_climb_bests_page(&mut attempted, PAGE)
        }) {
            Some(Ok(0)) | None => return total,
            Some(Ok(done)) => total += done,
            Some(Err(error)) => {
                log::warn!("[Climb] backfill stopped: {error}");
                return total;
            }
        }
        std::thread::yield_now();
    }
}

/// Start a pass on a thread of its own when rows are owed.
///
/// It reads only what is stored, so it needs no credential and does not wait
/// for Route Matching. The count reads through the pool, so an empty queue
/// costs one query and no thread. It is safe to ask at every open.
pub fn start_backfill() -> FfiStartOutcome {
    match crate::error::with_reader(owed_count) {
        Ok(Ok(0)) => return FfiStartOutcome::NotOwed,
        Ok(Ok(_)) => {}
        _ => return FfiStartOutcome::NotReady,
    }
    if RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return FfiStartOutcome::Busy;
    }
    let install = super::engine_install();
    crate::threads::spawn_named("veloq-climb", move || {
        if run_pass(install) > 0 {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
        RUNNING.store(false, Ordering::SeqCst);
    });
    FfiStartOutcome::Started
}

/// Run `work` inside a write transaction of its own, or inside a savepoint
/// when the connection is already in one, rolling back if it fails.
pub(crate) fn in_connection_write_txn<T>(
    conn: &Connection,
    work: impl FnOnce(&Connection) -> SqlResult<T>,
) -> SqlResult<T> {
    super::in_write_txn(conn, || work(conn))
}

#[cfg(test)]
#[path = "tests/climb_bests.rs"]
mod tests;
