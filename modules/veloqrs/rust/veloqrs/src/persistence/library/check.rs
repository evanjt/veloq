//! A scheduled look at the library file for damaged pages.
//!
//! The open reads 16 header bytes and quarantines only when the open or the
//! load fails, so a damaged interior page lets the engine open and say
//! nothing. `PRAGMA integrity_check` walks every b-tree, compares each index
//! with its table and reports it. When every line names an index, one
//! `REINDEX` of each repairs the file in place and the library is not rebuilt.
//! A lost index page fails that and stays with the rebuild. The check
//! runs on its own read connection on its own thread, under the suspension
//! read guard, so a suspend waits for it and a long run never holds a read
//! mark in the background.
//!
//! The verdict is stored in `schema_info`, and the damaged state is kept there
//! until a repair clears it, so a later clean check of a file a repair has
//! not touched cannot hide what an earlier one found.

use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use rusqlite::{Connection, Result as SqlResult};

use crate::persistence::job_failures::FfiJobFailureReason;
use crate::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemKind, RunItemRole, RunOutcome,
    record_job_run_items,
};
use crate::persistence::open_failure::{is_corruption_error, is_disk_full, transient_open_failure};
use crate::persistence::schema_info;

/// A check younger than this is not run again.
pub const RECHECK_AFTER: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// How long a launch is left to settle before the check starts.
pub const LAUNCH_SETTLE: Duration = Duration::from_secs(30);

/// The lines of SQLite's report that are kept.
const REPORT_LINES: usize = 5;

const CHECKED_AT: &str = "library_check_at";
const DURATION_MS: &str = "library_check_duration_ms";
const REPORT: &str = "library_check_report";
const DAMAGED: &str = "library_damaged";
const REPAIRED: &str = "library_repaired_indexes";
/// When a check last could not run. A stored verdict clears it, and while it
/// stands a check is owed whatever the last verdict's age.
const NOT_RUN_AT: &str = "library_not_run_at";

/// What the last check found, closed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLibraryCheckVerdict {
    /// Every page and index agreed.
    Sound,
    /// An index disagreed with its table and was rebuilt in place.
    IndexRebuilt,
    /// Rows break a rule the file states; the pages are sound.
    RulesBroken,
    /// A page or tree is damaged.
    Damaged,
    /// The check could not run and is owed again.
    CouldNotRun,
}

/// The last check as the library check's page says it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLibraryCheckReport {
    /// When the check finished, in epoch milliseconds.
    pub checked_at: crate::WholeNumber,
    pub verdict: FfiLibraryCheckVerdict,
    /// The indexes the check rebuilt.
    pub repaired: Vec<String>,
    /// The first lines SQLite reported, empty when sound.
    pub report: String,
}

/// The last check's report, `None` when the library has never been checked.
pub fn last_report(conn: &Connection) -> SqlResult<Option<FfiLibraryCheckReport>> {
    let repaired: Vec<String> = schema_info::get(conn, REPAIRED)?
        .map(|names| names.lines().map(str::to_string).collect())
        .unwrap_or_default();
    let last = last_check(conn)?;
    let report = last.as_ref().map(|c| c.report.clone()).unwrap_or_default();
    if let Some(at) = schema_info::get_integer(conn, NOT_RUN_AT)? {
        return Ok(Some(FfiLibraryCheckReport {
            checked_at: at.into(),
            verdict: FfiLibraryCheckVerdict::CouldNotRun,
            repaired: Vec::new(),
            report,
        }));
    }
    let Some(last) = last else {
        return Ok(None);
    };
    let verdict = if last.damaged {
        FfiLibraryCheckVerdict::Damaged
    } else if !last.report.is_empty() {
        FfiLibraryCheckVerdict::RulesBroken
    } else if !repaired.is_empty() {
        FfiLibraryCheckVerdict::IndexRebuilt
    } else {
        FfiLibraryCheckVerdict::Sound
    };
    Ok(Some(FfiLibraryCheckReport {
        checked_at: last.checked_at,
        verdict,
        repaired,
        report: last.report,
    }))
}

/// The last check of the library file.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLibraryCheck")]
pub struct LibraryCheck {
    /// When the check finished, in epoch milliseconds.
    pub checked_at: crate::WholeNumber,
    /// Unit: millisecond.
    pub duration_ms: u32,
    /// Whether SQLite reported damage, now or in an earlier check no repair
    /// has cleared.
    pub damaged: bool,
    /// The first lines SQLite reported when it found damage, empty when clean.
    pub report: String,
}

/// How long the checking connection waits on a locked file before the check
/// is called not run.
const CHECK_BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// What a check found.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Verdict {
    Clean,
    /// A page, tree, freelist or index is broken, or SQLite said the file is
    /// unusable.
    Damaged(String),
    /// Rows that break a `NOT NULL` or `CHECK` rule. The pages are sound and a
    /// rebuild would copy the same rows across.
    Constraint(String),
    /// The check could not run, so the file is neither cleared nor accused.
    NotRun {
        why: String,
        reason: FfiJobFailureReason,
    },
}

fn is_constraint_line(line: &str) -> bool {
    line.starts_with("NULL value in ") || line.starts_with("CHECK constraint failed")
}

/// The verdict of the lines `PRAGMA integrity_check` reported.
fn verdict_of_report(lines: &[String]) -> Verdict {
    if lines == ["ok"] || lines.is_empty() {
        return Verdict::Clean;
    }
    let first = |keep_constraint: bool| {
        lines
            .iter()
            .filter(|line| is_constraint_line(line) == keep_constraint)
            .take(REPORT_LINES)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    };
    if lines.iter().any(|line| !is_constraint_line(line)) {
        Verdict::Damaged(first(false))
    } else {
        Verdict::Constraint(first(true))
    }
}

/// The index a report line names, `None` for any other line.
fn index_named(line: &str) -> Option<&str> {
    let rest = line
        .strip_prefix("wrong # of entries in index ")
        .or_else(|| line.strip_prefix("non-unique entry in index "));
    let name = match rest {
        Some(name) => name,
        None => {
            line.strip_prefix("row ")?
                .split_once(" missing from index ")?
                .1
        }
    };
    let name = name.trim();
    (!name.is_empty()).then_some(name)
}

/// The indexes to rebuild when every line of the report names one, `None`
/// when any line says something else.
fn repairable_indexes(lines: &[String]) -> Option<Vec<String>> {
    let mut names: Vec<String> = Vec::new();
    for line in lines.iter().filter(|l| !l.starts_with("*** in database")) {
        let name = index_named(line)?;
        if !names.iter().any(|n| n == name) {
            names.push(name.to_string());
        }
    }
    (!names.is_empty()).then_some(names)
}

/// The verdict of a statement or open that failed with `e`.
fn verdict_of_error(e: &rusqlite::Error) -> Verdict {
    if is_corruption_error(e) {
        return Verdict::Damaged(e.to_string());
    }
    let reason = if is_disk_full(e) {
        FfiJobFailureReason::StorageFull
    } else {
        FfiJobFailureReason::Other
    };
    // Whatever else failed says nothing of the pages, `transient_open_failure`
    // causes included.
    Verdict::NotRun {
        why: e.to_string(),
        reason,
    }
}

/// The lines `PRAGMA integrity_check` reports of the file at `path`, or the
/// verdict when it could not run.
fn report_lines(path: &str, busy: Duration) -> Result<Vec<String>, Verdict> {
    let opened = crate::persistence::library_file::open_library(
        path,
        crate::persistence::library_file::Access::ReadOnly,
    )
    // A read-only open cannot create the `-shm` a WAL file needs.
    .or_else(|_| {
        crate::persistence::library_file::open_library(
            path,
            crate::persistence::library_file::Access::ReadWrite,
        )
    });
    let conn = opened.map_err(|e| verdict_of_error(&e))?;
    conn.busy_timeout(busy).map_err(|e| verdict_of_error(&e))?;
    let lines: SqlResult<Vec<String>> = conn
        .prepare("PRAGMA integrity_check")
        .and_then(|mut stmt| stmt.query_map([], |row| row.get::<_, String>(0))?.collect());
    lines.map_err(|e| verdict_of_error(&e))
}

/// What `PRAGMA integrity_check` says of the file at `path`.
fn integrity_check(path: &str, busy: Duration) -> Verdict {
    match report_lines(path, busy) {
        Ok(lines) => verdict_of_report(&lines),
        Err(verdict) => verdict,
    }
}

/// `REINDEX` each index through the library's own connection.
fn reindex(conn: &Connection, names: &[String]) -> SqlResult<()> {
    for name in names {
        conn.execute_batch(&format!("REINDEX \"{}\"", name.replace('"', "\"\"")))?;
    }
    Ok(())
}

/// The verdict of the file, after a repair when the report names only
/// indexes. The indexes returned are those a clean second check vouches for.
fn check_and_repair(
    conn: &Connection,
    path: &str,
    busy: Duration,
) -> Option<(Verdict, Vec<String>)> {
    let lines = {
        let _read = crate::persistence::suspension::begin_read()?;
        match report_lines(path, busy) {
            Ok(lines) => lines,
            Err(verdict) => return Some((verdict, Vec::new())),
        }
    };
    let verdict = verdict_of_report(&lines);
    let Some(names) = repairable_indexes(&lines).filter(|_| matches!(verdict, Verdict::Damaged(_)))
    else {
        return Some((verdict, Vec::new()));
    };
    let _write = crate::persistence::suspension::begin_write()?;
    match reindex(conn, &names) {
        Ok(()) => match integrity_check(path, busy) {
            Verdict::Clean => Some((Verdict::Clean, names)),
            // A second look that could not run says nothing of the repair, so
            // the check stays owed rather than marking a mended file damaged.
            not_run @ Verdict::NotRun { .. } => Some((not_run, Vec::new())),
            _ => Some((verdict, Vec::new())),
        },
        // A repair a busy, full or failing phone refused says nothing of the
        // indexes. Corruption and a constraint failure go to the rebuild.
        Err(e) if transient_open_failure(&e).is_some() => {
            log::warn!("veloqrs: [library check] REINDEX could not run, check owed again: {e}");
            Some((verdict_of_error(&e), Vec::new()))
        }
        Err(e) => {
            log::warn!("veloqrs: [library check] REINDEX failed, leaving it to the rebuild: {e}");
            Some((verdict, Vec::new()))
        }
    }
}

/// The last check, `None` when the library has never been checked.
pub fn last_check(conn: &Connection) -> SqlResult<Option<LibraryCheck>> {
    let Some(checked_at) = schema_info::get_integer(conn, CHECKED_AT)? else {
        return Ok(None);
    };
    let damaged_report = schema_info::get(conn, DAMAGED)?;
    Ok(Some(LibraryCheck {
        checked_at: checked_at.into(),
        duration_ms: u32::try_from(schema_info::get_integer(conn, DURATION_MS)?.unwrap_or(0))
            .unwrap_or(u32::MAX),
        damaged: damaged_report.is_some(),
        report: damaged_report
            .or(schema_info::get(conn, REPORT)?)
            .unwrap_or_default(),
    }))
}

/// Whether a check is owed at `now_ms`: none has run, or the last is older
/// than [`RECHECK_AFTER`].
pub fn check_due(conn: &Connection, now_ms: i64) -> bool {
    if matches!(schema_info::get_integer(conn, NOT_RUN_AT), Ok(Some(_))) {
        return true;
    }
    match schema_info::get_integer(conn, CHECKED_AT) {
        Ok(Some(at)) => {
            now_ms.saturating_sub(at)
                >= i64::try_from(RECHECK_AFTER.as_millis()).unwrap_or(i64::MAX)
        }
        Ok(None) => true,
        Err(_) => false,
    }
}

/// Clear the damaged state. The repair calls this once the file is whole.
pub fn clear_damaged(conn: &Connection) -> SqlResult<()> {
    schema_info::delete(conn, DAMAGED)
}

/// Check the file at `db_path` and record the verdict through `conn`, which
/// is the library's own connection. Returns the check, `None` when the engine
/// is suspended and this thread may not wait.
pub fn run_check(conn: &Connection, db_path: &str) -> Option<LibraryCheck> {
    run_check_waiting(conn, db_path, CHECK_BUSY_TIMEOUT)
}

fn run_check_waiting(conn: &Connection, db_path: &str, busy: Duration) -> Option<LibraryCheck> {
    let started_at = crate::persistence::attempts::now_ms();
    let started = Instant::now();
    let (verdict, repaired) = check_and_repair(conn, db_path, busy)?;
    let duration_ms = u32::try_from(started.elapsed().as_millis()).unwrap_or(u32::MAX);
    let finished_at = crate::persistence::attempts::now_ms();
    let _write = crate::persistence::suspension::begin_write()?;
    let stored = (|| -> SqlResult<()> {
        match &verdict {
            // A check that did not run leaves the last verdict alone and is
            // owed again until one runs.
            Verdict::NotRun { .. } => {
                return schema_info::set(conn, NOT_RUN_AT, &finished_at.to_string());
            }
            Verdict::Damaged(report) => schema_info::set(conn, DAMAGED, report)?,
            Verdict::Clean | Verdict::Constraint(_) => {}
        }
        if repaired.is_empty() {
            schema_info::delete(conn, REPAIRED)?;
        } else {
            schema_info::set(conn, REPAIRED, &repaired.join("\n"))?;
        }
        let report = match &verdict {
            Verdict::Constraint(report) => report.as_str(),
            _ => "",
        };
        schema_info::set(conn, DURATION_MS, &duration_ms.to_string())?;
        schema_info::set(conn, REPORT, report)?;
        // The time goes last: a reader that sees it sees the whole verdict.
        schema_info::set(conn, CHECKED_AT, &finished_at.to_string())?;
        schema_info::delete(conn, NOT_RUN_AT)?;
        Ok(())
    })();
    if let Err(e) = stored {
        log::warn!("veloqrs: [library check] Could not record the verdict: {e}");
    }
    let (outcome, ended_because) = match &verdict {
        Verdict::Clean => (RunOutcome::Complete, FfiRunEnd::Finished),
        Verdict::Damaged(_) => (
            RunOutcome::Failed,
            FfiRunEnd::error(FfiJobFailureReason::UnreadableFile),
        ),
        Verdict::Constraint(_) => (
            RunOutcome::Failed,
            FfiRunEnd::error(FfiJobFailureReason::Other),
        ),
        Verdict::NotRun { why, reason } => {
            log::warn!("veloqrs: [library check] The check could not run: {why}");
            (RunOutcome::Failed, FfiRunEnd::error(*reason))
        }
    };
    if !repaired.is_empty() {
        log::info!(
            "veloqrs: [library check] Repaired in place: {}",
            repaired.join(", ")
        );
    }
    let failed = u32::from(verdict != Verdict::Clean);
    let items: Vec<RunItem> = repaired
        .iter()
        .map(|name| RunItem::new(RunItemRole::Changed, RunItemKind::Index, name.as_str()))
        .collect();
    record_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::LibraryCheck,
            finished_at: finished_at.into(),
            outcome,
            handled: 1,
            added: 0,
            changed: u32::try_from(repaired.len()).unwrap_or(u32::MAX),
            retired: 0,
            failed,
            ended_because: Some(ended_because),
            left: Some(0),
        },
        Some(started_at),
        &items,
    );
    last_check(conn).ok().flatten()
}

/// The files a check is in flight on. One slot covers the launch check, Run
/// now and the check after a failed read, so two never walk or reindex the
/// same file at once.
static CHECKS_RUNNING: LazyLock<Mutex<HashSet<String>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));

/// Whether a check is in flight, so the jobs list reads it running.
pub(crate) fn running() -> bool {
    !CHECKS_RUNNING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .is_empty()
}

/// The slot of a check in flight, released when dropped.
pub(crate) struct CheckSlot(String);

impl Drop for CheckSlot {
    fn drop(&mut self) {
        CHECKS_RUNNING
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&self.0);
        crate::observer::jobs_changed();
    }
}

/// Take the slot for a check of `db_path`, `None` when one is in flight.
pub(crate) fn claim_check(db_path: &str) -> Option<CheckSlot> {
    CHECKS_RUNNING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .insert(db_path.to_string())
        .then(|| CheckSlot(db_path.to_string()))
}

/// Whether a check of `db_path` is in flight.
pub(crate) fn check_running(db_path: &str) -> bool {
    CHECKS_RUNNING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .contains(db_path)
}

/// Start a check on a thread of its own when one is due, after the launch has
/// settled. The thread opens its own connection to the file, so it never
/// shares the engine's.
pub(crate) fn start_if_due(conn: &Connection, db_path: &str) {
    if db_path == ":memory:" || !check_due(conn, crate::persistence::attempts::now_ms()) {
        return;
    }
    spawn_check(db_path, LAUNCH_SETTLE);
}

/// Start a check now on a thread of its own, due or not and without the
/// launch settle. `false` when one is already in flight.
pub(crate) fn start_now(db_path: &str) -> bool {
    db_path != ":memory:" && spawn_check(db_path, Duration::ZERO)
}

fn spawn_check(db_path: &str, settle: Duration) -> bool {
    let Some(slot) = claim_check(db_path) else {
        return false;
    };
    let path = db_path.to_string();
    let spawned = crate::threads::try_spawn_background("veloq-libcheck", move || {
        let _slot = slot;
        if !settle.is_zero() {
            std::thread::sleep(settle);
        }
        let Ok(own) = crate::persistence::library_file::open_library(
            &path,
            crate::persistence::library_file::Access::Create,
        ) else {
            return;
        };
        let _ = own.busy_timeout(Duration::from_secs(5));
        run_check(&own, &path);
    });
    spawned.is_ok()
}

/// A check started by a failed read is not repeated inside this window, so a
/// screen that fails on every poll does not walk the file again each time.
const CORRUPTION_RECHECK_AFTER: Duration = Duration::from_secs(10 * 60);

struct CorruptionSlot {
    running: bool,
    last: Instant,
}

static CORRUPTION_CHECKS: LazyLock<Mutex<HashMap<String, CorruptionSlot>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Take the slot for a check of `db_path`: `false` when one is running or the
/// last started inside [`CORRUPTION_RECHECK_AFTER`].
fn claim_corruption_check(db_path: &str) -> bool {
    let mut slots = CORRUPTION_CHECKS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(slot) = slots.get(db_path)
        && (slot.running || slot.last.elapsed() < CORRUPTION_RECHECK_AFTER)
    {
        return false;
    }
    slots.insert(
        db_path.to_string(),
        CorruptionSlot {
            running: true,
            last: Instant::now(),
        },
    );
    true
}

fn release_corruption_check(db_path: &str) {
    let mut slots = CORRUPTION_CHECKS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(slot) = slots.get_mut(db_path) {
        slot.running = false;
        slot.last = Instant::now();
    }
}

/// Whether an error message is SQLite's report that the file itself is
/// unusable. Most sites carry only the message of the rusqlite error, so the
/// message is what is left to read.
fn is_corruption_message(msg: &str) -> bool {
    msg.contains("database disk image is malformed") || msg.contains("file is not a database")
}

/// Run the check now, on a thread of its own, when a read failed with
/// `msg` against the library the engine is open on. At most one runs at a
/// time and the same file is not rechecked within ten minutes.
pub(crate) fn check_after_corruption(msg: &str) {
    if !is_corruption_message(msg) {
        return;
    }
    let Some(path) = crate::persistence::read_pool::bound_path() else {
        return;
    };
    if path == ":memory:" || !claim_corruption_check(&path) {
        return;
    }
    let Some(slot) = claim_check(&path) else {
        release_corruption_check(&path);
        return;
    };
    let spawned = crate::threads::try_spawn_background("veloq-libcheck2", {
        let path = path.clone();
        move || {
            let _slot = slot;
            // Without CREATE: a file a quarantine moved aside is not remade.
            if let Ok(own) = crate::persistence::library_file::open_library(
                &path,
                crate::persistence::library_file::Access::ReadWrite,
            ) {
                let _ = own.busy_timeout(Duration::from_secs(5));
                run_check(&own, &path);
            }
            release_corruption_check(&path);
        }
    });
    if spawned.is_err() {
        release_corruption_check(&path);
    }
}

#[cfg(test)]
#[path = "../tests/library_check.rs"]
mod tests;
