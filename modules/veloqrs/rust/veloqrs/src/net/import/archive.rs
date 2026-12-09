//! A library export handed to the import, from the phone's picker or from
//! Connect.
//!
//! [`crate::persistence::archive_import`] says what the zip is and stores its
//! rides; this reads what a ride entry without rows leaves to the file import,
//! and runs the whole on a connection of its own so the engine stays free.

use std::path::Path;

use super::{Batch, Progress, store_file};
use crate::persistence::archive_import::{FitOutcome, Prepared, RideImport, import_rides};

/// Store the rides of the archive at `path` into the library open at
/// `install`, after its record is restored.
///
/// # Errors
///
/// Fails when the library is closed or the archive cannot be read as the form
/// `prepared` says.
pub(crate) fn rides(install: u64, path: &Path, prepared: &Prepared) -> Result<RideImport, String> {
    let db_path = crate::objects::error::with_reader(|conn| conn.path().map(str::to_string))
        .map_err(|e| e.to_string())?
        .filter(|path| !path.is_empty())
        .ok_or("The library is not open")?;
    let conn = crate::persistence::seal::pack_run::open_run_connection(&db_path)?;
    let mut progress = Progress::default();
    let mut batch = Batch::default();
    let mut closed = false;
    let done = import_rides(&conn, path, prepared, &mut |name, bytes| {
        let (stored, held) = (progress.stored, progress.already_stored);
        // A library export is restored rather than walked as a run, so the
        // entry's record has nowhere to go.
        let filed = store_file(
            install,
            0,
            name.to_string(),
            bytes,
            None,
            &mut progress,
            &mut batch,
        );
        if filed.is_err() {
            closed = true;
            FitOutcome::Refused
        } else if progress.stored > stored {
            FitOutcome::Stored
        } else if progress.already_stored > held {
            FitOutcome::Skipped
        } else {
            FitOutcome::Refused
        }
    })?;
    batch.finish(install);
    batch.condition(install);
    if closed {
        return Err("The library closed during the import".to_string());
    }
    Ok(done)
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
