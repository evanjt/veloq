//! The catalogue copy a rebuild at this build's version owes.
//!
//! A library at this build's version that is rebuilt carries every readable
//! row. The open carries the athlete's records, identity and device rows (the
//! kept originals and recordings among them), the settings they chose and
//! their sections, and owes the rest, the catalogue and the derived tables, to
//! this copy. The copy runs once the engine is published, in pieces short
//! enough that a tap waits at most one of them, so the list fills as it
//! writes.
//!
//! This module owns the fact that a copy is owed. The fresh file keeps it in
//! `schema_info`, with where the copy stands, written in the same transaction
//! as each piece, so a copy the process did not finish carries on from the
//! last piece that landed at the next open. While it is owed the sync and the
//! derived jobs wait, so they neither fetch nor derive what the copy is about
//! to bring across. A copy that fails ends as the salvage of an older file
//! does: what it brought stays, and the gap rules owe the rest to the sync
//! and the jobs.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use rusqlite::Connection;

use crate::persistence::schema_info;
use crate::persistence::sections::conditioning::DetectionSuspendGuard;
use crate::persistence::sections::history::{
    CatalogueCopy, copy_catalogue_piece, finish_catalogue_copy, give_up_catalogue_copy,
    open_quarantined, release_catalogue_copy,
};
use crate::poison::Recover;

/// The `schema_info` key the owed copy is kept under.
const OWED_KEY: &str = "catalogue_copy";

/// Keys read per piece. A piece of series rows is a few megabytes, which
/// writes in tens of milliseconds.
const PIECE_KEYS: usize = 256;

/// The install whose open found a copy owed, with detection held for it,
/// until the copy ends.
static HOLD: Mutex<Option<(u64, DetectionSuspendGuard)>> = Mutex::new(None);

/// Whether a copy is running on its thread.
static RUNNING: AtomicBool = AtomicBool::new(false);

/// Rows the copy has written in this process: a work counter for the tests.
static COPIED: AtomicU64 = AtomicU64::new(0);

pub(crate) fn count_copied(rows: usize) {
    COPIED.fetch_add(u64::try_from(rows).unwrap_or(u64::MAX), Ordering::Relaxed);
}

/// Rows the catalogue copy has written in this process.
pub fn rows_copied() -> u64 {
    COPIED.load(Ordering::Relaxed)
}

/// Owe a copy from the quarantined file at `from`.
pub(crate) fn owe(conn: &Connection, from: &str) -> rusqlite::Result<()> {
    store(
        conn,
        &CatalogueCopy {
            from: from.to_string(),
            ..CatalogueCopy::default()
        },
    )
}

fn store(conn: &Connection, copy: &CatalogueCopy) -> rusqlite::Result<()> {
    let value = serde_json::to_string(copy)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    schema_info::set(conn, OWED_KEY, &value)
}

/// Forget the copy `conn` owes. A library wipe calls it inside its
/// transaction: the rows the copy was bringing belong to the library that
/// went, and a debt left behind would bring them back at the next open.
pub(crate) fn forget(conn: &Connection) -> rusqlite::Result<()> {
    schema_info::delete(conn, OWED_KEY)
}

/// The copy `conn` owes, if any. One whose record cannot be read is owed
/// from no file, and ends as a copy with no source does.
fn owed(conn: &Connection) -> Option<CatalogueCopy> {
    let value = schema_info::get(conn, OWED_KEY).ok().flatten()?;
    Some(serde_json::from_str(&value).unwrap_or_default())
}

/// Whether `conn` owes a copy.
pub(crate) fn is_owed(conn: &Connection) -> bool {
    schema_info::get(conn, OWED_KEY).ok().flatten().is_some()
}

/// Hold the sync and the derived jobs for the library an open is about to
/// publish as `install`, when it owes a copy, and lift a hold an earlier
/// library left. Called under the lifecycle lock, before the publish.
pub(crate) fn arm(conn: &Connection, install: u64) {
    let mut hold = HOLD.lock_recover();
    if is_owed(conn) {
        if hold.as_ref().is_none_or(|(held, _)| *held != install) {
            *hold = Some((install, crate::persistence::suspend_detection()));
        }
    } else {
        *hold = None;
    }
}

/// Whether a copy is owed, so the sync and the derived jobs wait for it.
pub(crate) fn holds() -> bool {
    HOLD.lock_recover().is_some()
}

/// Whether a copy is running on its thread.
pub(crate) fn running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

fn held_install() -> Option<u64> {
    HOLD.lock_recover().as_ref().map(|(install, _)| *install)
}

fn release(install: u64) {
    let mut hold = HOLD.lock_recover();
    if hold.as_ref().is_some_and(|(held, _)| *held == install) {
        *hold = None;
    }
}

/// Start the owed copy on a thread of its own. Answers whether a copy is
/// owed, running or started, so the caller leaves the rest of the owed work
/// to the copy's end, which starts it.
pub(crate) fn start() -> bool {
    let Some(install) = held_install() else {
        return false;
    };
    let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) else {
        return true;
    };
    crate::threads::spawn_named("veloq-carry", move || {
        let ended = {
            let _slot = slot;
            run_for(install)
        };
        if ended {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
            crate::net::elevation_backfill::start_owed_work();
            crate::net::resume::resume_at(chrono::Utc::now());
        }
    });
    true
}

/// Run the owed copy on this thread to its end, or wait for the end of the
/// one running. Starts none of the work it held.
pub fn run_owed() {
    let _slot = loop {
        if let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) {
            break slot;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    };
    if let Some(install) = held_install() {
        run_for(install);
    }
}

/// The copy for the library published as `install`. Answers whether it
/// ended, so the held work can start; a library replaced meanwhile ends it
/// with nothing to start.
fn run_for(install: u64) -> bool {
    let started_ms = crate::persistence::attempts::now_ms();
    let Some(mut copy) =
        crate::persistence::with_persistent_engine_for(install, |engine| owed(&engine.db))
    else {
        return false;
    };
    let Some(copy_from) = copy.as_ref().map(|c| c.from.clone()) else {
        release(install);
        return true;
    };
    let src = open_quarantined(&copy_from).filter(|src| {
        crate::persistence::with_persistent_engine_for(install, |engine| {
            same_version(src, &engine.db)
        })
        .unwrap_or(false)
    });
    let mut failed = false;
    if let (Some(src), Some(at)) = (src.as_ref(), copy.as_mut()) {
        loop {
            let piece = crate::persistence::with_persistent_engine_for(install, |engine| {
                let mut next = at.clone();
                crate::persistence::in_write_txn(&engine.db, || {
                    let done = copy_catalogue_piece(src, &engine.db, &mut next, PIECE_KEYS);
                    store(&engine.db, &next)?;
                    Ok(done)
                })
                .map(|done| (next, done))
            });
            match piece {
                None => return false,
                Some(Ok((next, done))) => {
                    *at = next;
                    if done {
                        break;
                    }
                }
                Some(Err(error)) => {
                    log::warn!("veloqrs: [carry] a piece of the catalogue copy failed: {error}");
                    failed = true;
                    break;
                }
            }
            crate::persistence::yield_to_waiters();
        }
    }
    let had_source = src.is_some();
    let mut lost = 0;
    let ended = crate::persistence::with_persistent_engine_for(install, |engine| {
        let finished = crate::persistence::in_write_txn(&engine.db, || {
            let rides = match (src.as_ref(), copy.as_mut()) {
                (Some(src), Some(at)) => {
                    if failed {
                        give_up_catalogue_copy(&engine.db, at);
                    }
                    finish_catalogue_copy(src, &engine.db, at)?
                }
                _ => release_catalogue_copy(&engine.db),
            };
            schema_info::delete(&engine.db, OWED_KEY)?;
            Ok(rides)
        });
        let rides = match finished {
            Ok(rides) => rides,
            Err(error) => {
                log::warn!("veloqrs: [carry] could not settle the catalogue copy: {error}");
                let rides = release_catalogue_copy(&engine.db);
                if let Err(error) = schema_info::delete(&engine.db, OWED_KEY) {
                    log::warn!("veloqrs: [carry] could not end the catalogue copy: {error}");
                }
                rides
            }
        };
        lost = rides.lost.len();
        record_copy_run(&engine.db, rides.carried, lost, failed, started_ms);
        if let Err(error) = crate::persistence::library_rebuild::settle_rides(
            &engine.db,
            &copy_from,
            rides.carried,
            &rides.lost,
            rides.unrefillable_unread,
        ) {
            log::warn!("veloqrs: [carry] could not record the rides the copy settled: {error}");
        }
        if let Err(error) = engine.reload_external_writes() {
            log::warn!("veloqrs: [carry] could not reload after the catalogue copy: {error}");
        }
        log::info!(
            "veloqrs: [carry] catalogue copy ended, {} rides carried, {} read from files lost",
            rides.carried,
            rides.lost.len()
        );
    });
    if ended.is_none() {
        return false;
    }
    drop(src);
    release(install);
    // The copy carried the file whole when it opened, ran every piece and lost
    // no ride read from a file.
    if let Some((db_path, _)) = copy_from.rsplit_once(".corrupt-")
        && let Some(made) = crate::persistence::persistent_engine_ffi::generation_of(&copy_from)
    {
        let carried_whole = had_source && !failed && lost == 0;
        crate::persistence::persistent_engine_ffi::prune_quarantine_generations(
            db_path,
            made,
            carried_whole,
        );
    }
    true
}

/// Record the run of a copy that ended: the rides it carried, and those read
/// from a file that it lost, as failed.
pub(crate) fn record_copy_run(
    conn: &Connection,
    carried: usize,
    lost: usize,
    failed: bool,
    started_ms: i64,
) {
    use crate::persistence::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome};
    let whole = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    let (outcome, ended_because) = if failed {
        (
            RunOutcome::Failed,
            FfiRunEnd::error(crate::persistence::job_failures::FfiJobFailureReason::Other),
        )
    } else if lost > 0 {
        (RunOutcome::Partial, FfiRunEnd::OutOfReach)
    } else {
        (RunOutcome::Complete, FfiRunEnd::Finished)
    };
    let run = JobRun {
        job: BackgroundJob::LibraryCopy,
        finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
        outcome,
        handled: whole(carried.saturating_add(lost)),
        added: 0,
        changed: whole(carried),
        retired: 0,
        failed: whole(lost),
        ended_because: Some(ended_because),
        left: Some(0),
    };
    crate::persistence::job_runs::record_job_run(conn, &run, Some(started_ms));
}

/// Whether both files carry the same schema version, so the copy's rows are
/// already in this build's shape.
fn same_version(src: &Connection, dst: &Connection) -> bool {
    let version_of = |conn: &Connection| {
        schema_info::get_integer(conn, "schema_version")
            .ok()
            .flatten()
            .filter(|v| *v > 0)
    };
    version_of(src).is_some_and(|v| Some(v) == version_of(dst))
}
