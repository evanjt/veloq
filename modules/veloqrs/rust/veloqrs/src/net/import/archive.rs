//! A library export handed to the import, from the phone's picker or from
//! Connect.
//!
//! [`crate::persistence::archive_import`] says what the zip is and stores its
//! rides; this reads what a ride entry without rows leaves to the file import,
//! and runs the whole on a connection of its own so the engine stays free.

use std::path::Path;

use super::{Batch, Halt, Progress, read_file};
use crate::persistence::archive_import::{FitOutcome, Prepared, RideImport, import_rides_until};
use crate::persistence::import_runs::Outcome;

/// Store the rides of the archive at `path` into the library open at
/// `install`, after its record is restored.
///
/// # Errors
///
/// Fails when the library is closed or the archive cannot be read as the form
/// `prepared` says.
/// On a failure it also says what the batches already written stored.
pub(crate) fn rides(
    install: u64,
    path: &Path,
    prepared: &Prepared,
) -> Result<RideImport, (String, Progress)> {
    let db_path = crate::error::with_reader(|conn| conn.path().map(str::to_string))
        .map_err(|e| (e.to_string(), Progress::default()))?
        .filter(|path| !path.is_empty())
        .ok_or_else(|| ("The library is not open".to_string(), Progress::default()))?;
    let conn = crate::persistence::seal::pack_run::open_run_connection(&db_path)
        .map_err(|why| (why, Progress::default()))?;
    let mut progress = Progress::default();
    let mut batch = Batch::default();
    let mut closed = false;
    let mut halt = None;
    let mut decoded_ok = 0u32;
    let stop = || crate::persistence::engine_install() != install;
    let done = import_rides_until(
        &conn,
        path,
        prepared,
        &mut |name, bytes| {
            // A library export is restored rather than walked as a run, so the
            // entry's record has nowhere to go.
            let (record, decoded, held) = read_file(
                0,
                name.to_string(),
                bytes.to_vec(),
                None,
                &mut progress,
                &batch.index,
                &mut batch.firsts,
                &mut batch.wellness,
            );
            let outcome = match &decoded {
                Some(decoded) if decoded.prepared.is_ok() => {
                    decoded_ok += 1;
                    FitOutcome::Stored
                }
                Some(_) => FitOutcome::Refused,
                None if record.outcome == Outcome::Held => FitOutcome::Skipped,
                None => FitOutcome::Refused,
            };
            batch.push(record, decoded, held);
            if batch.is_full()
                && let Err(stopped) = batch.finish(install, None, &mut progress)
            {
                closed = true;
                halt = Some(stopped);
                return FitOutcome::Refused;
            }
            outcome
        },
        &stop,
    )
    .map_err(|why| {
        let stored = Progress {
            stored: progress.stored,
            ..Progress::default()
        };
        (why, stored)
    })?;
    if let Err(stopped) = batch.finish(install, None, &mut progress) {
        closed = true;
        halt.get_or_insert(stopped);
    }
    batch.condition(install);
    let kept = Progress {
        stored: progress.stored,
        ..Progress::default()
    };
    if halt == Some(Halt::Storage) {
        return Err((
            crate::persistence::archive_import::storage_error("the library is full"),
            kept,
        ));
    }
    if closed {
        return Err(("The library closed during the import".to_string(), kept));
    }
    // A decoded file counts as stored only once its batch has written it, and
    // a file the library already held or could not store is counted as that.
    let unplaced = decoded_ok.saturating_sub(progress.stored + progress.already_stored);
    Ok(RideImport {
        stored: done.stored - decoded_ok.min(done.stored) + progress.stored,
        skipped: done.skipped + progress.already_stored,
        refused: done.refused + unplaced,
    })
}

/// What a library import counts as the job's progress.
pub(crate) fn progress_of(rides: RideImport) -> Progress {
    Progress {
        seen: rides.stored + rides.skipped + rides.refused,
        stored: rides.stored,
        already_stored: rides.skipped,
        failed: rides.refused,
        ..Progress::default()
    }
}
