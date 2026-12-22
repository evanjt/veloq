//! A scheduled look at the library file for damaged pages.
//!
//! The open reads 16 header bytes and quarantines only when the open or the
//! load fails, so a damaged interior page lets the engine open and say
//! nothing. `PRAGMA quick_check` walks every b-tree and reports it. The check
//! runs on its own read connection on its own thread, under the suspension
//! read guard, so a suspend waits for it and a long run never holds a read
//! mark in the background.
//!
//! The verdict is stored in `schema_info`, and the damaged state is kept there
//! until a repair clears it, so a later clean check of a file a repair has
//! not touched cannot hide what an earlier one found.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OpenFlags, Result as SqlResult};

use crate::persistence::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_job_run};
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

/// What `PRAGMA quick_check` says of the file at `path`: `None` when clean,
/// else the first lines it reported. A file whose check cannot run is damaged,
/// and says why.
fn quick_check(path: &str) -> Option<String> {
    let opened = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        // A read-only open cannot create the `-shm` a WAL file needs.
        .or_else(|_| Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE));
    let conn = match opened {
        Ok(conn) => conn,
        Err(e) => return Some(e.to_string()),
    };
    let lines: SqlResult<Vec<String>> = conn.prepare("PRAGMA quick_check").and_then(|mut stmt| {
        stmt.query_map([], |row| row.get::<_, String>(0))?
            .take(REPORT_LINES)
            .collect()
    });
    match lines {
        Ok(lines) if lines == ["ok"] => None,
        Ok(lines) => Some(lines.join("\n")),
        Err(e) => Some(e.to_string()),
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
    let started_at = crate::persistence::attempts::now_ms();
    let started = Instant::now();
    let finding = {
        let _read = crate::persistence::suspension::begin_read()?;
        quick_check(db_path)
    };
    let duration_ms = u32::try_from(started.elapsed().as_millis()).unwrap_or(u32::MAX);
    let finished_at = crate::persistence::attempts::now_ms();
    let _write = crate::persistence::suspension::begin_write()?;
    let stored = (|| -> SqlResult<()> {
        // The time goes last: a reader that sees it sees the whole verdict.
        if let Some(report) = &finding {
            schema_info::set(conn, DAMAGED, report)?;
        }
        schema_info::set(conn, DURATION_MS, &duration_ms.to_string())?;
        schema_info::set(conn, REPORT, finding.as_deref().unwrap_or(""))?;
        schema_info::set(conn, CHECKED_AT, &finished_at.to_string())?;
        Ok(())
    })();
    if let Err(e) = stored {
        log::warn!("veloqrs: [library check] Could not record the verdict: {e}");
    }
    record_job_run(
        conn,
        &JobRun {
            job: BackgroundJob::LibraryCheck,
            finished_at: finished_at.into(),
            outcome: if finding.is_some() {
                RunOutcome::Failed
            } else {
                RunOutcome::Complete
            },
            handled: 1,
            added: 0,
            changed: 0,
            retired: 0,
            failed: u32::from(finding.is_some()),
            ended_because: Some(if finding.is_some() {
                FfiRunEnd::error(
                    crate::persistence::job_failures::FfiJobFailureReason::UnreadableFile,
                )
            } else {
                FfiRunEnd::Finished
            }),
            left: Some(0),
        },
        Some(started_at),
    );
    last_check(conn).ok().flatten()
}

/// Start a check on a thread of its own when one is due, after the launch has
/// settled. The thread opens its own connection to the file, so it never
/// shares the engine's.
pub(crate) fn start_if_due(conn: &Connection, db_path: &str) {
    if db_path == ":memory:" || !check_due(conn, crate::persistence::attempts::now_ms()) {
        return;
    }
    spawn_check(db_path);
}

/// Start a check now on a thread of its own, due or not.
pub(crate) fn start_now(db_path: &str) {
    if db_path != ":memory:" {
        spawn_check(db_path);
    }
}

fn spawn_check(db_path: &str) {
    let path = db_path.to_string();
    crate::threads::spawn_background("veloq-libcheck", move || {
        std::thread::sleep(LAUNCH_SETTLE);
        let Ok(own) = Connection::open(&path) else {
            return;
        };
        let _ = own.busy_timeout(Duration::from_secs(5));
        run_check(&own, &path);
    });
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
    let spawned = crate::threads::try_spawn_background("veloq-libcheck2", {
        let path = path.clone();
        move || {
            // Without CREATE: a file a quarantine moved aside is not remade.
            if let Ok(own) = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE) {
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
