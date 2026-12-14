use super::*;
use crate::persistence::init::{FfiInitOutcome, record_init_outcome, record_storage_shortfall};
use crate::poison::Recover;
use log::info;

/// Guards one-time installation of the Rust panic hook.
static PANIC_HOOK_INIT: std::sync::Once = std::sync::Once::new();

fn panic_log_line(
    time: chrono::DateTime<chrono::Utc>,
    thread: &str,
    location: &str,
    message: &str,
) -> String {
    format!(
        "{} [{}] panic at {}: {}",
        time.to_rfc3339(),
        thread,
        location,
        message
    )
}

/// Install a process-wide panic hook that logs before the crate unwinds.
/// The default hook still runs, and the file is read by hand from the
/// device. Write errors are ignored.
fn install_panic_hook(db_path: &str) {
    let log_path = std::path::Path::new(db_path)
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("veloq_panic.log");

    PANIC_HOOK_INIT.call_once(move || {
        let default_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            use std::io::Write;
            let location = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                .unwrap_or_else(|| "unknown".to_string());
            let message = info.payload().downcast_ref::<&str>().map_or_else(
                || {
                    info.payload()
                        .downcast_ref::<String>()
                        .cloned()
                        .unwrap_or_else(|| "<non-string panic payload>".to_string())
                },
                |s| s.to_string(),
            );
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&log_path)
            {
                let thread = std::thread::current();
                let line = panic_log_line(
                    chrono::Utc::now(),
                    thread.name().unwrap_or("unnamed"),
                    &location,
                    &message,
                );
                let _ = writeln!(file, "{line}");
            }
            default_hook(info);
        }));
    });
}

/// How the last init in this process ended, for the banner to translate.
pub use crate::persistence::init::last_init_outcome;

/// Initialise the persistent engine with a database path.
/// Called by VeloqEngine::create() - not exported via FFI directly.
/// The bare `bool` is "is the engine usable"; `last_init_outcome` carries
/// why it is not.
pub fn persistent_engine_init(db_path: String) -> bool {
    let opened = persistent_engine_init_without_owed_work(db_path);
    if opened {
        crate::net::elevation_backfill::start_owed_work();
    }
    opened
}

/// Open the library and start nothing, for a caller that drives the owed
/// elevation backfill and detector cutover by hand from a known state.
pub fn persistent_engine_init_without_owed_work(db_path: String) -> bool {
    let _lifecycle = ENGINE_LIFECYCLE.lock_recover();
    persistent_engine_init_locked(db_path, EngineOpenMode::Foreground)
}

/// Open once under the lifecycle lock. A native push may cold-start the
/// engine, but cannot reopen it after JavaScript began replacing the file.
pub fn open_if_closed(db_path: String, owner_reopen: bool) -> Option<bool> {
    let opened = open_if_closed_with_mode(db_path, owner_reopen, EngineOpenMode::Foreground);
    if opened == Some(true) {
        crate::net::elevation_backfill::start_owed_work();
    }
    opened
}

/// Open a push handler's engine once without foreground launch recovery.
/// A failed open leaves the live database in place for its owner.
pub fn open_for_push_if_closed(db_path: String) -> Option<bool> {
    open_if_closed_with_mode(db_path, false, EngineOpenMode::Push)
}

fn open_if_closed_with_mode(
    db_path: String,
    owner_reopen: bool,
    mode: EngineOpenMode,
) -> Option<bool> {
    let _lifecycle = ENGINE_LIFECYCLE.lock_recover();
    if owner_reopen {
        RESTORE_CLOSING.store(false, Ordering::Release);
    } else if RESTORE_CLOSING.load(Ordering::Acquire) {
        return None;
    }
    if PERSISTENT_ENGINE.lock_recover().is_some() {
        return Some(false);
    }
    persistent_engine_init_locked(db_path, mode).then_some(true)
}

fn persistent_engine_init_locked(db_path: String, mode: EngineOpenMode) -> bool {
    crate::init_logging();
    install_panic_hook(&db_path);
    info!(
        "veloqrs: [PersistentEngine] Initialising with db: {}",
        db_path
    );

    if let Some(parent) = std::path::Path::new(&db_path).parent()
        && !parent.exists()
    {
        if let Err(e) = std::fs::create_dir_all(parent) {
            log::error!(
                "veloqrs: [PersistentEngine] Failed to create directory {:?}: {}",
                parent,
                e
            );
            return record_init_outcome(FfiInitOutcome::StorageUnavailable);
        }
        info!(
            "veloqrs: [PersistentEngine] Created parent directory: {:?}",
            parent
        );
    }

    // Another process can reach the same App Group file while this one
    // upgrades it. Hold a sibling-file lock before reading user_version so
    // the second opener sees the version the first one committed.
    let lock_path = format!("{db_path}.init.lock");
    let init_file = match std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&lock_path)
    {
        Ok(file) => file,
        Err(e) => {
            log::error!("veloqrs: [PersistentEngine] Could not open init lock: {e}");
            return record_init_outcome(FfiInitOutcome::StorageUnavailable);
        }
    };
    if let Err(e) = file_lock::lock_exclusive(&init_file) {
        log::error!("veloqrs: [PersistentEngine] Could not lock database init: {e}");
        return record_init_outcome(FfiInitOutcome::StorageUnavailable);
    }

    // Read the file before opening it. Under WAL a ruined main file beside
    // an intact log opens cleanly and loads cleanly, and the library reads
    // as zero activities, so the open cannot be the only thing that decides
    // whether the file is a database.
    let mut engine = if !file_can_be_a_database(&db_path) {
        log::error!(
            "veloqrs: [PersistentEngine] '{}' carries no SQLite header",
            db_path
        );
        if mode == EngineOpenMode::Push {
            return record_init_outcome(FfiInitOutcome::StorageUnavailable);
        }
        match reopen_after_quarantine(&db_path) {
            Some(engine) => engine,
            None => return record_init_outcome(FfiInitOutcome::StorageUnavailable),
        }
    } else {
        let opened = match mode {
            EngineOpenMode::Foreground => PersistentEngine::new(&db_path),
            EngineOpenMode::Push => PersistentEngine::new_for_push(&db_path),
        };
        match opened {
            Ok(engine) => engine,
            Err(e) => {
                let short = pre_upgrade_copy::shortfall(&e, &db_path);
                let e = pre_upgrade_copy::explain_shortfall(e, &db_path);
                log::error!(
                    "veloqrs: [PersistentEngine] Failed to open database '{}': {:?}",
                    db_path,
                    e
                );
                if let Some(outcome) = schema::refused_outcome(&e) {
                    // The schema check refused the version records, not the
                    // bytes. A newer database is healthy and an overstated
                    // one is a diagnosis, so quarantining either would move
                    // the athlete's library aside for a fault no fresh file
                    // fixes.
                    return record_init_outcome(outcome);
                }
                if let Some(failure) = transient_open_failure(&e) {
                    // The next launch (or the banner retry) can succeed on the
                    // same file. Quarantining here would discard a healthy
                    // library over contention or a full disk.
                    if let (TransientOpenFailure::StorageUnavailable, Some(short)) =
                        (failure, short)
                    {
                        return record_storage_shortfall(short);
                    }
                    return record_init_outcome(match failure {
                        TransientOpenFailure::Retry => FfiInitOutcome::Busy,
                        TransientOpenFailure::StorageUnavailable => {
                            FfiInitOutcome::StorageUnavailable
                        }
                    });
                }
                if mode == EngineOpenMode::Push {
                    return record_init_outcome(FfiInitOutcome::StorageUnavailable);
                }
                // Corruption or a deterministic open/migration failure: the
                // same file would fail every launch, bricking the engine
                // permanently. Quarantine and start fresh.
                match reopen_after_quarantine(&db_path) {
                    Some(engine) => engine,
                    None => return record_init_outcome(FfiInitOutcome::StorageUnavailable),
                }
            }
        }
    };

    // A scheduled check that found damage the open could not see is acted
    // on here, once, before the engine is published. A push or widget open
    // never repairs.
    if mode == EngineOpenMode::Foreground
        && library_check::last_check(&engine.db)
            .ok()
            .flatten()
            .is_some_and(|check| check.damaged)
    {
        log::warn!(
            "veloqrs: [PersistentEngine] The library check found damage in '{}', rebuilding",
            db_path
        );
        drop(engine);
        engine = match reopen_after_quarantine(&db_path) {
            Some(fresh) => {
                if let Err(e) = library_check::clear_damaged(&fresh.db) {
                    log::warn!(
                        "veloqrs: [PersistentEngine] Could not clear the damaged state: {e}"
                    );
                }
                fresh
            }
            // The files are back under their names and the state stays
            // set, so the next launch tries the repair again.
            None => match PersistentEngine::new(&db_path) {
                Ok(engine) => engine,
                Err(_) => return record_init_outcome(FfiInitOutcome::StorageUnavailable),
            },
        };
    }

    let loaded = match mode {
        EngineOpenMode::Foreground => engine.load(),
        EngineOpenMode::Push => engine.load_for_push(),
    };
    if let Err(e) = loaded {
        if is_corruption_error(&e) {
            log::error!(
                "veloqrs: [PersistentEngine] Corruption while loading '{}': {:?}",
                db_path,
                e
            );
            if mode == EngineOpenMode::Push {
                return record_init_outcome(FfiInitOutcome::StorageUnavailable);
            }
            // Close the connection before the quarantine rename.
            drop(engine);
            engine = match reopen_after_quarantine(&db_path) {
                Some(engine) => engine,
                None => return record_init_outcome(FfiInitOutcome::StorageUnavailable),
            };
            if let Err(reload_error) = engine.load() {
                log::error!(
                    "veloqrs: [PersistentEngine] Could not load salvaged data after quarantine: {:?}",
                    reload_error
                );
            }
        } else {
            info!(
                "veloqrs: [PersistentEngine] Warning: Failed to load existing data: {:?}",
                e
            );
        }
    }

    // The file a restore put in place is another library, so the feed's
    // epoch is minted again for the copies of the one it replaced.
    if EPOCH_OWED.swap(false, Ordering::AcqRel)
        && let Err(e) = link_feed::mint_epoch(&engine.db)
    {
        log::warn!("veloqrs: [PersistentEngine] Could not mint a feed epoch: {e:?}");
    }

    // Exactly one mint per process, and it is what frees every lease the
    // last one left behind. A generation costs no clock, so a process that
    // was killed mid-fetch strands nothing: `attempts::claim_job` reads
    // any row from an earlier generation as free.
    if mode == EngineOpenMode::Foreground {
        match engine.mint_lease_generation() {
            Ok(generation) => info!(
                "veloqrs: [PersistentEngine] Lease generation {}",
                generation
            ),
            // A store that cannot mint holds no leases anybody claimed, so the
            // run goes on with the generation it has rather than refusing to
            // open over bookkeeping.
            Err(e) => log::warn!(
                "veloqrs: [PersistentEngine] Could not mint a lease generation: {:?}",
                e
            ),
        }
    }

    let mut guard = PERSISTENT_ENGINE.lock_recover();
    publish_for_readers(&engine);
    *guard = Some(engine);
    // Under the same lock as the install, so a worker taking the lock next
    // reads the counter that belongs to the engine it was handed.
    ENGINE_INSTALL.fetch_add(1, Ordering::AcqRel);
    PERSISTENT_ENGINE.clear_poison();
    // After the engine, so the pool never points at a database no engine
    // has opened, and after the quarantine rename for the same reason.
    read_pool::bind(&db_path);
    info!("veloqrs: [PersistentEngine] Initialised successfully");

    record_init_outcome(FfiInitOutcome::Opened)
}

/// Move an unusable database aside and open a fresh one in its place.
///
/// A file that cannot be opened or migrated would otherwise brick every
/// engine-backed feature on every launch. The file also holds athlete
/// records and handset recordings, so salvage every readable owned row
/// before the next sync refills the replaceable data. Keep one quarantined
/// generation, the oldest, for recovery from anything the damaged file
/// could not read, and delete nothing until the fresh file has opened.
fn reopen_after_quarantine(db_path: &str) -> Option<PersistentEngine> {
    reopen_after_quarantine_with(
        db_path,
        |src, dst| std::fs::rename(src, dst),
        PersistentEngine::new,
    )
}

/// The quarantine and fresh open of `reopen_after_quarantine`, taking the
/// rename and the opener so a failure of either is reachable. A failure
/// of either leaves the files under their own names.
fn reopen_after_quarantine_with(
    db_path: &str,
    rename: impl Fn(&str, &str) -> std::io::Result<()>,
    open: impl FnOnce(&str) -> rusqlite::Result<PersistentEngine>,
) -> Option<PersistentEngine> {
    let path = std::path::Path::new(db_path);
    if !path.exists() {
        // Environmental failure (permissions, missing dir). Nothing to
        // quarantine, and a fresh open would fail the same way.
        return None;
    }

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // A rename onto an existing name replaces it, so a generation taken in
    // the same second as an earlier one would overwrite it.
    let Some(ts) = (now..now + QUARANTINE_NAME_ATTEMPTS).find(|ts| {
        QUARANTINE_SUFFIXES.iter().all(|suffix| {
            std::fs::symlink_metadata(format!("{}.corrupt-{}{}", db_path, ts, suffix)).is_err()
        })
    }) else {
        log::error!(
            "veloqrs: [PersistentEngine] No free quarantine name beside '{}'",
            db_path
        );
        return None;
    };

    let moved = match move_aside(db_path, ts, rename) {
        Ok(moved) => moved,
        Err(e) => {
            log::error!(
                "veloqrs: [PersistentEngine] Could not quarantine '{}': {}",
                db_path,
                e
            );
            return None;
        }
    };
    log::warn!(
        "veloqrs: [PersistentEngine] Quarantined unusable database to '{}.corrupt-{}', starting fresh",
        db_path,
        ts
    );

    match open(db_path) {
        Ok(engine) => {
            // Detector output is a re-derivable cache; the ledger and the
            // user's own rows are not. Whatever the quarantined file still
            // yields comes across.
            let quarantined_path = format!("{}.corrupt-{}", db_path, ts);
            // Opening a zero-page database makes SQLite discard its WAL.
            // Preserve that log as evidence; it is the only surviving
            // content when the main file was truncated to zero bytes.
            let salvaged = if std::fs::metadata(&quarantined_path)
                .map(|meta| meta.len() == 0)
                .unwrap_or(false)
            {
                sections::SalvageCounts::default()
            } else {
                engine.salvage_ledger_from(&quarantined_path)
            };
            // The warning below is the whole record today, and release
            // keeps it where nobody reads it. This is the same fact where
            // the app can ask for it.
            crate::objects::quarantine::record_quarantine(&salvaged);
            log::warn!(
                "veloqrs: [PersistentEngine] Salvaged {} history rows, {} geometry versions, {} pins, {} user sections, {} intents, {} recordings, {} route names, {} rides from the quarantined database, {} rides read from files lost",
                salvaged.history,
                salvaged.geometry,
                salvaged.pins,
                salvaged.sections,
                salvaged.intents,
                salvaged.recordings,
                salvaged.route_names,
                salvaged.rides_carried,
                salvaged.rides_lost
            );
            prune_quarantine_generations(db_path);
            Some(engine)
        }
        Err(e) => {
            log::error!(
                "veloqrs: [PersistentEngine] Fresh database after quarantine also failed: {:?}",
                e
            );
            restore_moved(db_path, &moved);
            None
        }
    }
}

/// Move the main file and each sidecar to the quarantine generation `ts`,
/// all or none. A file that cannot be moved is never removed to get past
/// it: the files already moved go back under their names and the error is
/// returned, so a failed step leaves the library where it was. Returns the
/// `(original, moved)` pairs.
fn move_aside(
    db_path: &str,
    ts: u64,
    rename: impl Fn(&str, &str) -> std::io::Result<()>,
) -> std::io::Result<Vec<(String, String)>> {
    let mut moved: Vec<(String, String)> = Vec::new();
    for suffix in QUARANTINE_SUFFIXES {
        let src = format!("{}{}", db_path, suffix);
        if !std::path::Path::new(&src).exists() {
            continue;
        }
        let dst = format!("{}.corrupt-{}{}", db_path, ts, suffix);
        match rename(&src, &dst) {
            Ok(()) => moved.push((src, dst)),
            // SQLite deletes a stale wal/shm itself when a concurrent
            // connection opens the corrupt file; a sibling that vanished
            // between the exists check and the rename is already gone
            // from the live namespace, which is all quarantine needs.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                put_back(&moved);
                return Err(e);
            }
        }
    }
    Ok(moved)
}

/// Put moved files back under their names, after removing whatever a
/// failed fresh open left at the live names so no partial file or stale
/// sidecar sits beside the restored library.
fn restore_moved(db_path: &str, moved: &[(String, String)]) {
    for suffix in QUARANTINE_SUFFIXES {
        let _ = std::fs::remove_file(format!("{}{}", db_path, suffix));
    }
    put_back(moved);
}

/// Rename each moved file back to its original name, newest first.
fn put_back(moved: &[(String, String)]) {
    for (src, dst) in moved.iter().rev() {
        if let Err(e) = std::fs::rename(dst, src) {
            log::error!(
                "veloqrs: [PersistentEngine] Could not put '{}' back as '{}': {}",
                dst,
                src,
                e
            );
        }
    }
}

/// The main file, the sidecars SQLite keeps beside it, and the rollback
/// journal a build from before WAL leaves beside it.
const QUARANTINE_SUFFIXES: [&str; 4] = ["", "-wal", "-shm", "-journal"];

/// How many seconds past now a quarantine looks for a name no earlier
/// generation holds before it gives up.
const QUARANTINE_NAME_ATTEMPTS: u64 = 64;

/// Remove every quarantined generation beside `db_path` but the oldest.
///
/// The oldest holds the athlete's library as it was before the first
/// failure; a later one holds only what a fresh file gathered since. Run
/// only once a quarantine has fully succeeded, so a failed one deletes
/// nothing.
fn prune_quarantine_generations(db_path: &str) {
    let path = std::path::Path::new(db_path);
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return;
    };
    let prefix = format!("{}.corrupt-", name.to_string_lossy());
    let Ok(entries) = std::fs::read_dir(parent) else {
        return;
    };
    let generations: Vec<(u64, std::path::PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let rest = file_name.strip_prefix(&prefix)?;
            let digits = rest
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(rest.len());
            if !QUARANTINE_SUFFIXES.contains(&&rest[digits..]) {
                return None;
            }
            Some((rest[..digits].parse().ok()?, entry.path()))
        })
        .collect();
    let Some(oldest) = generations.iter().map(|(ts, _)| *ts).min() else {
        return;
    };
    for (ts, file) in generations {
        if ts != oldest {
            let _ = std::fs::remove_file(file);
        }
    }
}

/// Handle for tracking background section detection progress.
/// Used by DetectionManager.
pub static SECTION_DETECTION_HANDLE: LazyLock<Mutex<Option<SectionDetectionHandle>>> =
    LazyLock::new(|| Mutex::new(None));

pub static TILE_GENERATION_HANDLE: LazyLock<Mutex<Option<TileGenerationHandle>>> =
    LazyLock::new(|| Mutex::new(None));

/// Handle for the running database backup, if any.
pub static BACKUP_HANDLE: LazyLock<Mutex<Option<BackupHandle>>> =
    LazyLock::new(|| Mutex::new(None));

/// Handle for the running heatmap cache-size walk, if any.
pub static CACHE_SIZE_HANDLE: LazyLock<Mutex<Option<CacheSizeHandle>>> =
    LazyLock::new(|| Mutex::new(None));

/// The figure a finished walk produced, held until `CacheSizeRun::take`.
/// Only one read gets the message off the channel, so the figure moves
/// here and outlives that read. Cleared by `clear_tiles`, which makes it
/// wrong.
pub static CACHE_SIZE_LAST: LazyLock<Mutex<Option<u64>>> = LazyLock::new(|| Mutex::new(None));

/// Handle for the running derived-catalogue wipe, if any.
pub static CLEAR_HANDLE: LazyLock<Mutex<Option<ClearHandle>>> = LazyLock::new(|| Mutex::new(None));

/// Handle for the running clear-cache wipe, if any.
pub static CLEAR_DERIVED_HANDLE: LazyLock<Mutex<Option<DerivedClearHandle>>> =
    LazyLock::new(|| Mutex::new(None));

#[cfg(test)]
mod quarantine_rollback_tests {
    use super::reopen_after_quarantine_with;

    /// Scenario: a file that is not a database, with a log beside it, is
    /// moved aside and the fresh open fails.
    /// Expected behaviour: both files are back under their names with
    /// their bytes, nothing is left under a quarantine name, and no
    /// partial fresh file remains.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_fresh_open_puts_the_files_back() {
        let tmp = tempfile::TempDir::new().unwrap();
        let db = tmp.path().join("lib.db");
        let wal = tmp.path().join("lib.db-wal");
        std::fs::write(&db, b"main bytes").unwrap();
        std::fs::write(&wal, b"log bytes").unwrap();
        let db_str = db.to_string_lossy().into_owned();

        let engine = reopen_after_quarantine_with(
            &db_str,
            |a, b| std::fs::rename(a, b),
            |path| {
                std::fs::write(path, b"").unwrap();
                std::fs::write(format!("{path}-shm"), b"x").unwrap();
                Err(rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
                    None,
                ))
            },
        );

        assert!(engine.is_none());
        assert_eq!(std::fs::read(&db).unwrap(), b"main bytes");
        assert_eq!(std::fs::read(&wal).unwrap(), b"log bytes");
        assert!(!tmp.path().join("lib.db-shm").exists());
        let moved: Vec<_> = std::fs::read_dir(tmp.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".corrupt-"))
            .collect();
        assert!(moved.is_empty(), "left under quarantine names: {moved:?}");
    }

    /// Scenario: the log cannot be moved aside.
    /// Expected behaviour: the log is not removed, the main file does not
    /// stay moved, and the opener is never called.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_sidecar_rename_moves_nothing_and_removes_nothing() {
        let tmp = tempfile::TempDir::new().unwrap();
        let db = tmp.path().join("lib.db");
        let wal = tmp.path().join("lib.db-wal");
        std::fs::write(&db, b"main bytes").unwrap();
        std::fs::write(&wal, b"log bytes").unwrap();
        let db_str = db.to_string_lossy().into_owned();

        let engine = reopen_after_quarantine_with(
            &db_str,
            |a, b| {
                if a.ends_with("-wal") {
                    Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied))
                } else {
                    std::fs::rename(a, b)
                }
            },
            |_| panic!("the fresh open must not run"),
        );

        assert!(engine.is_none());
        assert_eq!(std::fs::read(&db).unwrap(), b"main bytes");
        assert_eq!(std::fs::read(&wal).unwrap(), b"log bytes");
        let moved: Vec<_> = std::fs::read_dir(tmp.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".corrupt-"))
            .collect();
        assert!(moved.is_empty(), "left under quarantine names: {moved:?}");
    }
}

#[cfg(test)]
mod panic_log_tests {
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn panic_line_identifies_time_thread_and_location() {
        let time = chrono::DateTime::parse_from_rfc3339("2026-09-30T14:00:00Z")
            .unwrap()
            .with_timezone(&chrono::Utc);
        assert_eq!(
            super::panic_log_line(time, "fetch-worker", "worker.rs:3:2", "failed"),
            "2026-09-30T14:00:00+00:00 [fetch-worker] panic at worker.rs:3:2: failed"
        );
    }
}
