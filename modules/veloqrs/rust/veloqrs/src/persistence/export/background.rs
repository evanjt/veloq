use super::*;

/// Start the library export on a background thread, on a connection of its
/// own to the file at `db_path`, the way a bulk export runs. It reads nothing
/// from the engine, so it takes no engine lock. `progress` is the run's own
/// counters and stop latch, made by the caller.
pub fn library_export_background(
    db_path: String,
    options: super::super::library_export::LibraryExportOptions,
    sealing: Option<super::super::seal::Sealing>,
    dest_path: &str,
    progress: Arc<BulkExportProgress>,
) -> super::super::LibraryExportHandle {
    library_export_background_narrowed(
        db_path,
        options,
        super::super::library_export::RideNarrowing::default(),
        sealing,
        dest_path,
        progress,
    )
}

/// [`library_export_background`] keeping only the rides `narrowing` names.
pub fn library_export_background_narrowed(
    db_path: String,
    options: super::super::library_export::LibraryExportOptions,
    narrowing: super::super::library_export::RideNarrowing,
    sealing: Option<super::super::seal::Sealing>,
    dest_path: &str,
    progress: Arc<BulkExportProgress>,
) -> super::super::LibraryExportHandle {
    let dest_path = dest_path.to_string();
    let (tx, rx) = std::sync::mpsc::channel();

    crate::threads::spawn_named("veloq-export", move || {
        let result = open_export_connection(&db_path).and_then(|db| {
            super::super::library_export::write_library_export_narrowed(
                &db,
                &dest_path,
                options,
                &narrowing,
                sealing.as_ref(),
                &progress,
            )
        });
        match &result {
            Ok(written) => settle_found_originals(&db_path, written),
            Err(e) => log::error!("[LibraryExport] Export to {} failed: {}", dest_path, e),
        }
        tx.send(result).ok();
    });

    super::super::LibraryExportHandle { receiver: rx }
}

/// Mark the rides a finished export found with an unreadable original as
/// having lost it. The export reads through a read-only connection, so the
/// marks go through one of their own once the archive is written. The archive
/// is the athlete's either way, so a mark that cannot be written is logged and
/// the export still answers.
pub(super) fn settle_found_originals(
    db_path: &str,
    written: &super::super::library_export::LibraryExportResult,
) {
    let found: Vec<String> = written
        .unreadable_originals
        .iter()
        .map(|ride| ride.key.clone())
        .collect();
    match super::super::seal::pack_run::open_run_connection(db_path) {
        Ok(conn) => super::super::originals::settle_after_run(&conn, &found, "LibraryExport"),
        Err(e) => log::warn!("veloqrs: [LibraryExport] Lost originals not marked: {e}"),
    }
}

/// A read-only connection for the export thread. The engine's own connection
/// stays free, and a write landing mid-export is waited out rather than
/// failing the export on a transient busy.
pub(super) fn open_export_connection(db_path: &str) -> Result<rusqlite::Connection, String> {
    let db = rusqlite::Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_NO_MUTEX
            | OpenFlags::SQLITE_OPEN_URI,
    )
    .map_err(|e| format!("Failed to open export source: {}", e))?;
    db.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| format!("Failed to set export busy timeout: {}", e))?;
    Ok(db)
}
