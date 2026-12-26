//! One job's page, read from the registry's row and the marks the passes keep.
//!
//! The row is the list's own, so the page and the list never disagree. The
//! progress adds what a run in flight knows of itself (when it started and the
//! activity in hand) and the estimate the engine makes of it, so no screen
//! divides counts or reads a clock. The read is counts and keyed lookups only,
//! so a tick every second while the page is open runs the same statements on
//! any library.

use rusqlite::{Connection, OptionalExtension};

use super::job_registry::{FfiJobRow, FfiJobState, FfiJobWait, LiveJobs, OwedWork, job_rows};
use super::job_runs::{BackgroundJob, DETAIL_RUNS, job_run_history_of, job_runs};
use crate::net::governor::{Allowance, days_to_draw};
use crate::{
    FfiCurrentActivity, FfiHoldCause, FfiJobDetail, FfiJobDetailRun, FfiJobLimits, FfiJobProgress,
    FfiJobRunDetail, FfiRunGroup, FfiRunRole, FfiRunRow, FfiRunThing,
};

/// Items a run has to finish before the engine states a rate or a time left.
/// Fewer say nothing: the first few items of a run are not its pace.
pub(crate) const ESTIMATE_MIN_DONE: u32 = 5;

/// Milliseconds a run has to last before the engine states a rate or a time
/// left, for the same reason.
pub(crate) const ESTIMATE_MIN_ELAPSED_MS: i64 = 30_000;

/// Whether the job's requests are drawn from the backfill's daily share.
fn draws_on_share(job: BackgroundJob) -> bool {
    matches!(
        job,
        BackgroundJob::ElevationBackfill
            | BackgroundJob::StreamBackfill
            | BackgroundJob::OriginalFiles
    )
}

/// The day figure the job draws against: the original files' own tenth, or the
/// backfill's for every other download.
fn share_for(job: BackgroundJob, live: &LiveJobs) -> Option<crate::net::governor::FfiDailyLimit> {
    if job == BackgroundJob::OriginalFiles {
        live.originals_limit
    } else {
        live.daily_limit
    }
}

/// The job's page. `live` is the process state and `conn` the library.
pub(crate) fn job_detail(
    conn: &Connection,
    job: BackgroundJob,
    live: &LiveJobs,
) -> rusqlite::Result<FfiJobDetail> {
    let owed = OwedWork::read_for(conn, live, job)?;
    let runs = job_runs(conn)?;
    let row = job_rows(live, &owed, &runs)
        .into_iter()
        .find(|row| row.job == job)
        .expect("every job has a row");
    let progress = progress_of(conn, &row, live)?;
    let limits = limits_of(&row, live);
    let runs = job_run_history_of(conn, job, DETAIL_RUNS)?
        .into_iter()
        .map(detail_run)
        .collect();
    let failures = super::job_failures::job_failures(conn, job)?;
    let owed_bytes = match job {
        BackgroundJob::StreamBackfill => Some(crate::WholeNumber(stream_owed_bytes(conn, live)?)),
        _ => None,
    };
    let garmin_pull = match job {
        BackgroundJob::GarminPull => live.garmin.clone(),
        _ => None,
    };
    let rebuilds = match job {
        BackgroundJob::LibraryCheck => super::library_rebuild::rebuilds(conn)?,
        _ => Vec::new(),
    };
    let library_check = match job {
        BackgroundJob::LibraryCheck => super::library_check::last_report(conn)?,
        _ => None,
    };
    let route_matching_off = job == BackgroundJob::ElevationBackfill
        && !crate::persistence::settings::detection_enabled_from(conn);
    let backup_destinations = match job {
        BackgroundJob::Backup => super::backup_destinations::job_destinations_at(conn, live.now_ms)?,
        _ => Vec::new(),
    };
    let left_alone = super::job_skips::left_alone_count(conn, job)?;
    Ok(FfiJobDetail {
        row,
        progress,
        limits,
        runs,
        failures,
        owed_bytes,
        garmin_pull,
        rebuilds,
        library_check,
        route_matching_off,
        backup_destinations,
        source: super::job_registry::source_of(job),
        brings_weather: super::job_registry::brings_weather(job),
        leaves_alone: super::job_skips::leaves_alone(job),
        left_alone,
    })
}

/// What the stream download still has to fetch, in bytes. A pass in flight
/// priced its whole queue once when it began, so the page scales that price by
/// the share left and reads nothing; with no pass running the page does not
/// tick, so it prices the queue once, on open.
fn stream_owed_bytes(conn: &Connection, live: &LiveJobs) -> rusqlite::Result<i64> {
    let pass = &live.stream;
    if pass.phase == crate::ffi::FfiStreamBackfillPhase::Fetching
        && pass.total > 0
        && live.stream_priced_bytes > 0
    {
        let left = u128::from(pass.total.saturating_sub(pass.done));
        let scaled = u128::from(live.stream_priced_bytes) * left / u128::from(pass.total);
        return Ok(i64::try_from(scaled).unwrap_or(i64::MAX));
    }
    Ok(crate::net::stream_backfill::queue_estimate(conn)?.1 as i64)
}

/// The rows a run's page carries of each group, and a page of the rest holds.
pub const RUN_GROUP_ROWS: u32 = 50;

/// One run of the history, by its id, with what it touched and what failed.
/// `None` when the history no longer holds it.
pub(crate) fn job_run_detail(
    conn: &Connection,
    id: i64,
) -> rusqlite::Result<Option<FfiJobRunDetail>> {
    let Some(run) = super::job_runs::job_run_entry(conn, id)? else {
        return Ok(None);
    };
    let key = run_key_of(conn, id)?;
    let kept = super::job_runs::recorded_run(conn, id)?;
    let failures = match &kept {
        Some(kept) => super::job_runs::run_failures(conn, &kept.key)?,
        None => {
            let window = super::job_failures::RunWindow {
                from_ms: run.started_at.unwrap_or(run.finished_at).0,
                to_ms: run.finished_at.0,
            };
            super::job_failures::job_failures_in(conn, run.job, window)?
        }
    };
    let groups = match &key {
        Some(key) => run_groups(conn, key, kept.as_ref())?,
        None => Vec::new(),
    };
    Ok(Some(FfiJobRunDetail {
        units: super::job_registry::units_of(run.job),
        duration_ms: run
            .started_at
            .map(|started| crate::WholeNumber(run.finished_at.0 - started.0)),
        run,
        failures,
        items_recorded: key.is_some(),
        groups,
    }))
}

/// The key the history row `id` carries, `None` for a run written before keys
/// were kept.
fn run_key_of(conn: &Connection, id: i64) -> rusqlite::Result<Option<String>> {
    Ok(conn
        .prepare_cached("SELECT run_key FROM job_run_log WHERE id = ?1")?
        .query_row([id], |row| row.get::<_, Option<String>>(0))
        .optional()?
        .flatten())
}

/// Every group of the run under `key`, each with its true total and its first
/// rows: what set it off, the sections and routes its ledgers hold, then its
/// kept items by role and kind. `kept` is `None` for a run that kept no items.
///
/// A role keeps its first [`super::job_runs::ITEMS_PER_ROLE`] items. The run
/// counted every arrival and skip before that cap, so a role held by one kind
/// alone takes the run's count as its total.
fn run_groups(
    conn: &Connection,
    key: &str,
    kept: Option<&super::job_runs::RecordedRun>,
) -> rusqlite::Result<Vec<FfiRunGroup>> {
    use super::job_runs::RunItemRole;
    let mut counts = match kept {
        Some(_) => super::job_runs::run_item_counts(conn, key)?,
        None => Vec::new(),
    };
    if let Some(kept) = kept {
        for (role, counted) in [
            (RunItemRole::Trigger, kept.arrived),
            (RunItemRole::Skipped, kept.skipped),
        ] {
            let mut held = counts.iter_mut().filter(|c| c.0 == role);
            if let (Some(only), None) = (held.next(), held.next()) {
                only.2 = only.2.max(counted);
            }
        }
    }
    // An activity whose figure the run changed is listed even when the run
    // kept no item for it.
    let figure_only = super::job_runs::run_figure_only_count(conn, key)?;
    if figure_only > 0 {
        let wanted = (RunItemRole::Changed, super::job_runs::RunItemKind::Activity);
        match counts.iter_mut().find(|c| (c.0, c.1) == wanted) {
            Some(held) => held.2 += figure_only,
            None => {
                counts.push((wanted.0, wanted.1, figure_only));
                counts.sort();
            }
        }
    }
    let mut groups = Vec::new();
    let mut push = |role: FfiRunRole, thing: FfiRunThing, total: u32| -> rusqlite::Result<()> {
        if total > 0 {
            groups.push(FfiRunGroup {
                role,
                thing,
                total,
                rows: run_rows(conn, key, role, thing, 0)?,
            });
        }
        Ok(())
    };
    for (role, kind, total) in counts.iter().filter(|c| c.0 == RunItemRole::Trigger) {
        push(role.ffi(), kind.ffi(), *total)?;
    }
    let sections = super::sections::history::pooled::run_change_count(conn, key)?;
    push(FfiRunRole::Changed, FfiRunThing::Section, sections)?;
    let routes = super::route_changes::run_route_count(conn, key)?;
    push(FfiRunRole::Changed, FfiRunThing::Route, routes)?;
    for (role, kind, total) in counts.iter().filter(|c| c.0 != RunItemRole::Trigger) {
        // A run's section changes are its ledger's, so a list of its own
        // could only repeat them.
        let ledger_holds =
            (role.ffi(), kind.ffi()) == (FfiRunRole::Changed, FfiRunThing::Section) && sections > 0;
        if !ledger_holds {
            push(role.ffi(), kind.ffi(), *total)?;
        }
    }
    Ok(groups)
}

/// One page of a group of the run under `key`, [`RUN_GROUP_ROWS`] at most,
/// after the first `offset`. The sections a run changed and its routes come
/// from their ledgers, everything else from its kept items.
fn run_rows(
    conn: &Connection,
    key: &str,
    role: FfiRunRole,
    thing: FfiRunThing,
    offset: u32,
) -> rusqlite::Result<Vec<FfiRunRow>> {
    use super::job_runs::{RunItemKind, RunItemRole};
    let ledger = role == FfiRunRole::Changed;
    match thing {
        FfiRunThing::Route if ledger => {
            super::route_changes::run_route_rows(conn, key, offset, RUN_GROUP_ROWS)
        }
        FfiRunThing::Route => Ok(Vec::new()),
        FfiRunThing::Section
            if ledger && super::sections::history::pooled::run_change_count(conn, key)? > 0 =>
        {
            Ok(
                super::sections::history::pooled::run_changes(conn, key, offset, RUN_GROUP_ROWS)?
                    .into_iter()
                    .map(|change| FfiRunRow {
                        id: change.section_id.clone(),
                        opens: Some(change.section_id.clone()),
                        name: change.section_name.clone(),
                        detail: String::new(),
                        reason: None,
                        section_change: Some(change),
                        route_change: None,
                    })
                    .collect(),
            )
        }
        _ => match RunItemKind::of_ffi(thing) {
            Some(kind) => super::job_runs::run_item_rows(
                conn,
                key,
                RunItemRole::of_ffi(role),
                kind,
                offset,
                RUN_GROUP_ROWS,
            ),
            None => Ok(Vec::new()),
        },
    }
}

/// A later page of one group of the run with history id `id`, after the first
/// `offset` rows. Empty when the history no longer holds the run, it kept no
/// key, or the group holds no more.
pub(crate) fn job_run_rows(
    conn: &Connection,
    id: i64,
    role: FfiRunRole,
    thing: FfiRunThing,
    offset: u32,
) -> rusqlite::Result<Vec<FfiRunRow>> {
    match run_key_of(conn, id)? {
        Some(key) => run_rows(conn, &key, role, thing, offset),
        None => Ok(Vec::new()),
    }
}

/// The job's runs older than `before`, newest first, a page of
/// [`DETAIL_RUNS`] at most, each with how long it took.
pub(crate) fn job_runs_before(
    conn: &Connection,
    job: BackgroundJob,
    before: &crate::FfiRunCursor,
) -> rusqlite::Result<Vec<FfiJobDetailRun>> {
    Ok(
        super::job_runs::job_run_history_before(conn, job, before, DETAIL_RUNS)?
            .into_iter()
            .map(detail_run)
            .collect(),
    )
}

/// A run as the job's page lists it, with how long it took.
fn detail_run(run: super::job_runs::JobRunEntry) -> FfiJobDetailRun {
    FfiJobDetailRun {
        duration_ms: run
            .started_at
            .map(|started| crate::WholeNumber(run.finished_at.0 - started.0)),
        run,
    }
}

fn progress_of(
    conn: &Connection,
    row: &FfiJobRow,
    live: &LiveJobs,
) -> rusqlite::Result<FfiJobProgress> {
    let running = row.state == FfiJobState::Running;
    let mark = live.mark(row.job).filter(|_| running);
    let percent = (row.total > 0).then(|| (row.done.min(row.total) * 100) / row.total);
    let elapsed_ms = mark.map(|mark| live.now_ms - mark.started_ms);
    let rate_per_minute = elapsed_ms
        .filter(|elapsed| *elapsed >= ESTIMATE_MIN_ELAPSED_MS && row.done >= ESTIMATE_MIN_DONE)
        .map(|elapsed| f64::from(row.done) * 60_000.0 / elapsed as f64);
    let seconds_left = if running && row.total > row.done {
        seconds_left(row, live, rate_per_minute)
    } else {
        None
    };
    let current = match mark.and_then(|mark| mark.current.as_deref()) {
        Some(id) => Some(current_activity(conn, id)?),
        None => None,
    };
    Ok(FfiJobProgress {
        done: row.done,
        total: row.total,
        percent,
        started_at: mark.map(|mark| crate::WholeNumber(mark.started_ms)),
        current,
        rate_per_minute,
        seconds_left,
    })
}

/// Seconds a run in flight has left. A download that owes more requests than
/// today's share has left is paced by the share: today's remainder, then the
/// days the share takes. Any other run is paced by its own rate so far.
fn seconds_left(row: &FfiJobRow, live: &LiveJobs, rate_per_minute: Option<f64>) -> Option<u32> {
    let remaining = u64::from(row.total - row.done);
    if draws_on_share(row.job)
        && let Some(limit) = share_for(row.job, live)
    {
        let left_today = limit.per_day.saturating_sub(limit.used);
        let allowance = Allowance {
            per_fifteen_minutes: None,
            per_day: Some(limit.per_day),
        };
        if let Some(days) = days_to_draw(remaining, allowance, left_today) {
            let until_reset_ms = (limit.resets_at_ms as i64 - live.now_ms).max(0);
            let seconds = until_reset_ms / 1000 + i64::from(days - 1) * 86_400;
            return Some(u32::try_from(seconds).unwrap_or(u32::MAX));
        }
    }
    let rate = rate_per_minute.filter(|rate| *rate > 0.0)?;
    Some((remaining as f64 / rate * 60.0).round() as u32)
}

/// The activity's name and local start date by its key. An id the library
/// does not hold reads as the id alone.
fn current_activity(conn: &Connection, id: &str) -> rusqlite::Result<FfiCurrentActivity> {
    let found: Option<(Option<String>, Option<i64>)> = conn
        .prepare_cached("SELECT name, date FROM activity_metrics WHERE activity_id = ?1")?
        .query_row([id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    let (name, date) = found.unwrap_or_default();
    Ok(FfiCurrentActivity {
        id: id.to_string(),
        name: name.filter(|name| !name.is_empty()),
        start_date: date
            .and_then(|seconds| chrono::DateTime::from_timestamp(seconds, 0))
            .map(|start| start.date_naive().to_string()),
    })
}

fn limits_of(row: &FfiJobRow, live: &LiveJobs) -> FfiJobLimits {
    let shared = draws_on_share(row.job);
    let daily_share = share_for(row.job, live).filter(|_| shared);
    let hold = live.hold_of(row.job);
    FfiJobLimits {
        share_left: daily_share.map(|limit| limit.per_day.saturating_sub(limit.used)),
        daily_share,
        hold_cause: hold.map(|hold| FfiHoldCause::from(hold.cause)),
        hold_until_ms: hold.map(|hold| crate::WholeNumber(hold.until.timestamp_millis())),
        waits_behind: match row.waits_on {
            FfiJobWait::AnotherJob { job } => Some(job),
            _ => None,
        },
    }
}
