use super::*;
use crate::persistence::init::{
    FfiInitOutcome, FfiStorageShortfall, record_init_outcome, record_storage_shortfall,
};
use crate::persistence::library::rebuild::{
    self as library_rebuild, FfiRebuildCause, RebuildFacts,
};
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
                // Created by this write, possibly in a process with no open yet.
                if let Some(path) = log_path.to_str() {
                    super::backup_exclusion::protect_path(path);
                }
            }
            default_hook(info);
        }));
    });
}

/// How the last init in this process ended, for the banner to translate.
pub use crate::persistence::init::last_init_outcome;

/// Initialise the persistent engine with a database path, and start the owed
/// work on this thread, for a caller that reads its effects straight after.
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
    persistent_engine_init_locked(db_path, EngineOpenMode::Foreground, false)
}

/// Open once under the lifecycle lock. A native push may cold-start the
/// engine, but cannot reopen it after JavaScript began replacing the file.
/// The owed work is asked for and runs off this thread.
pub fn open_if_closed(db_path: String, owner_reopen: bool) -> Option<bool> {
    let swept_db = db_path.clone();
    let opened = open_if_closed_with_mode(db_path, owner_reopen, EngineOpenMode::Foreground, true);
    if opened.is_some() {
        super::session_mark::library_opened(&swept_db);
    }
    if opened == Some(true) {
        crate::remote::service::sweep_spools_at_launch(&swept_db);
        crate::net::owed_work::ask();
    }
    opened
}

/// Open a push handler's engine once without foreground launch recovery.
/// A failed open leaves the live database in place for its owner.
pub fn open_for_push_if_closed(db_path: String) -> Option<bool> {
    open_if_closed_with_mode(db_path, false, EngineOpenMode::Push, false)
}

fn open_if_closed_with_mode(
    db_path: String,
    owner_reopen: bool,
    mode: EngineOpenMode,
    owed_work_follows: bool,
) -> Option<bool> {
    let _lifecycle = ENGINE_LIFECYCLE.lock_recover();
    if owner_reopen {
        RESTORE_CLOSING.store(false, Ordering::Release);
    } else if RESTORE_CLOSING.load(Ordering::Acquire) {
        return None;
    }
    if super::lock_engine_recover().is_some() {
        return Some(false);
    }
    persistent_engine_init_locked(db_path, mode, owed_work_follows).then_some(true)
}

/// `owed_work_follows` says the caller asks the owed work once the engine is
/// installed, which decodes the section registry this open leaves unread.
fn persistent_engine_init_locked(
    db_path: String,
    mode: EngineOpenMode,
    owed_work_follows: bool,
) -> bool {
    crate::init_logging();
    install_panic_hook(&db_path);
    info!(
        "veloqrs: [PersistentEngine] Initialising with db: {}",
        db_path
    );

    if let Some(parent) = std::path::Path::new(&db_path).parent() {
        veloq_import::walk::set_spill_dir(parent.to_path_buf());
    }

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

    // A library moved aside whose fresh file was never made is put back, so
    // the open below reads it, finds it damaged and rebuilds it again.
    restore_newest_generation(&db_path);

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
        match reopen_after_quarantine(&db_path, &RebuildFacts::bare(FfiRebuildCause::NoHeader)) {
            Rebuilt::Opened(engine) => engine,
            Rebuilt::NoRoom(short) => return record_storage_shortfall(short),
            Rebuilt::Failed => return record_init_outcome(FfiInitOutcome::StorageUnavailable),
        }
    } else {
        schema::take_failed_migration();
        let opened = match mode {
            EngineOpenMode::Foreground => PersistentEngine::new(&db_path),
            EngineOpenMode::Push => PersistentEngine::new_for_push(&db_path),
            EngineOpenMode::Foreign => PersistentEngine::open_foreign(&db_path),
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
                let facts = RebuildFacts::from_error(FfiRebuildCause::OpenFailed, &e)
                    .in_migration(schema::take_failed_migration());
                match reopen_after_quarantine(&db_path, &facts) {
                    Rebuilt::Opened(engine) => engine,
                    Rebuilt::NoRoom(short) => return record_storage_shortfall(short),
                    Rebuilt::Failed => {
                        return record_init_outcome(FfiInitOutcome::StorageUnavailable);
                    }
                }
            }
        }
    };

    // A scheduled check that found damage the open could not see is acted
    // on here, once, before the engine is published. A push or widget open
    // never repairs.
    let damage = if mode == EngineOpenMode::Foreground {
        library_check::last_check(&engine.db)
            .ok()
            .flatten()
            .filter(|check| check.damaged)
    } else {
        None
    };
    if let Some(check) = damage {
        log::warn!(
            "veloqrs: [PersistentEngine] The library check found damage in '{}', rebuilding",
            db_path
        );
        drop(engine);
        engine = match reopen_after_quarantine(
            &db_path,
            &RebuildFacts::with_message(FfiRebuildCause::DamageFound, &check.report),
        ) {
            Rebuilt::Opened(fresh) => {
                if let Err(e) = library_check::clear_damaged(&fresh.db) {
                    log::warn!(
                        "veloqrs: [PersistentEngine] Could not clear the damaged state: {e}"
                    );
                }
                fresh
            }
            // The files are back under their names and the state stays
            // set, so the next launch tries the repair again.
            Rebuilt::Failed | Rebuilt::NoRoom(_) => match PersistentEngine::new(&db_path) {
                Ok(engine) => engine,
                Err(_) => return record_init_outcome(FfiInitOutcome::StorageUnavailable),
            },
        };
    }

    // A rebuild an earlier process began and did not end, finished before the
    // engine is published. Only a foreground open carries it out.
    if mode == EngineOpenMode::Foreground {
        finish_owed_salvage(&engine, &db_path);
    }

    // The install below adds one under the lifecycle lock this open holds, so
    // work the load starts is stamped with the number its engine will have.
    engine.install_on_open = Some(engine_install() + 1);
    engine.identity_restore_deferrable = owed_work_follows;
    let loaded = match mode {
        EngineOpenMode::Foreground => engine.load(),
        EngineOpenMode::Push => engine.load_for_push(),
        EngineOpenMode::Foreign => engine.load_for_push(),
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
            engine = match reopen_after_quarantine(
                &db_path,
                &RebuildFacts::from_error(FfiRebuildCause::LoadFailed, &e),
            ) {
                Rebuilt::Opened(engine) => engine,
                Rebuilt::NoRoom(short) => return record_storage_shortfall(short),
                Rebuilt::Failed => return record_init_outcome(FfiInitOutcome::StorageUnavailable),
            };
            engine.install_on_open = Some(engine_install() + 1);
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

    // Before the publish, so no sync or derived job starts between the open
    // and the hold on a library that owes its catalogue copy.
    if mode == EngineOpenMode::Foreground {
        crate::persistence::library::carry::arm(&engine.db, engine_install() + 1);
    }

    let mut guard = super::lock_engine_recover();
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
/// before the next sync refills the replaceable data. Delete no earlier
/// generation unless the rebuild carried every row, and nothing until the
/// fresh file has opened.
fn reopen_after_quarantine(db_path: &str, facts: &RebuildFacts) -> Rebuilt {
    reopen_after_quarantine_with(
        db_path,
        facts,
        |src, dst| std::fs::rename(src, dst),
        PersistentEngine::new,
        pre_upgrade_copy::free_bytes,
    )
}

/// How a rebuild ended.
pub(crate) enum Rebuilt {
    /// The fresh library is open, carrying what the damaged one yielded.
    Opened(PersistentEngine),
    /// Nothing was changed, or all of it was put back, for a reason other
    /// than space.
    Failed,
    /// The volume cannot hold the second library. The damaged one is back
    /// under its own name and stays until there is room.
    NoRoom(FfiStorageShortfall),
}

/// The quarantine and fresh open of `reopen_after_quarantine`, taking the
/// rename, the opener and the free-space read so a failure of any is
/// reachable. A failure of any leaves the files under their own names.
///
/// A rebuild keeps the damaged file and writes a second library beside it, so
/// it needs the room for one. Too little free space before the move, or a
/// write refused for want of it during the carry, puts the damaged library
/// back: a rebuild that dropped the rows it could not write, and said nothing,
/// would open a library with the athlete's recordings and originals gone.
pub(crate) fn reopen_after_quarantine_with(
    db_path: &str,
    facts: &RebuildFacts,
    rename: impl Fn(&str, &str) -> std::io::Result<()>,
    open: impl FnOnce(&str) -> rusqlite::Result<PersistentEngine>,
    free: impl Fn(&str) -> Option<u64>,
) -> Rebuilt {
    let path = std::path::Path::new(db_path);
    if !path.exists() {
        // Environmental failure (permissions, missing dir). Nothing to
        // quarantine, and a fresh open would fail the same way.
        return Rebuilt::Failed;
    }
    if let Some(short) = pre_upgrade_copy::rebuild_shortfall(db_path, &free) {
        log::error!(
            "veloqrs: [PersistentEngine] Not rebuilding '{}': it needs {} bytes free, {:?} are",
            db_path,
            short.needed_bytes,
            short.free_bytes
        );
        return Rebuilt::NoRoom(short);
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
        return Rebuilt::Failed;
    };

    let moved = match move_aside(db_path, ts, rename) {
        Ok(moved) => moved,
        Err(e) => {
            log::error!(
                "veloqrs: [PersistentEngine] Could not quarantine '{}': {}",
                db_path,
                e
            );
            return Rebuilt::Failed;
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
            // Written before the salvage and removed with the rebuild's row,
            // so a process that dies between the two finishes the salvage at
            // its next open.
            library_rebuild::owe_salvage(&engine.db, facts, &quarantined_path);
            let salvaged = salvage_quarantined(&engine, &quarantined_path);
            // The warning below is kept where nobody reads it on a release
            // build. This is the same fact, and its cause, where the app can
            // ask for it.
            let recorded = library_rebuild::record(&engine.db, facts, &quarantined_path, &salvaged);
            if salvaged.storage_full || recorded.as_ref().is_err_and(is_disk_full) {
                log::error!(
                    "veloqrs: [PersistentEngine] The volume filled while rebuilding '{}', putting the library back",
                    db_path
                );
                // Closed before the files move, so nothing holds the fresh
                // file's names while the damaged one goes back.
                drop(engine);
                restore_moved(db_path, &moved);
                drop_read_sidecars(db_path, ts);
                return Rebuilt::NoRoom(pre_upgrade_copy::rebuild_ran_short(db_path, &free));
            }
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
            // A catalogue copy still to come reads the generation just made,
            // so the prune waits for the copy's end.
            if !crate::persistence::library::carry::is_owed(&engine.db) {
                prune_quarantine_generations(db_path, ts, salvaged.carried_whole());
            }
            Rebuilt::Opened(engine)
        }
        Err(e) => {
            log::error!(
                "veloqrs: [PersistentEngine] Fresh database after quarantine also failed: {:?}",
                e
            );
            restore_moved(db_path, &moved);
            Rebuilt::Failed
        }
    }
}

/// What the quarantined file at `quarantined_path` still yields. Opening a
/// zero-page database makes SQLite discard its WAL, which is kept as evidence
/// and is the only surviving content when the main file was truncated to zero
/// bytes, so an empty file is not read.
fn salvage_quarantined(
    engine: &PersistentEngine,
    quarantined_path: &str,
) -> sections::SalvageCounts {
    let empty = std::fs::metadata(quarantined_path)
        .map(|meta| meta.len() == 0)
        .unwrap_or(false);
    if empty {
        sections::SalvageCounts::unreadable()
    } else {
        engine.salvage_ledger_from(quarantined_path)
    }
}

/// Finish a salvage an earlier process began and did not end. Every copy is
/// an insert that leaves a row already there, so reading again what the first
/// pass carried changes nothing. A quarantined file that is gone leaves
/// nothing to read and the debt is dropped.
fn finish_owed_salvage(engine: &PersistentEngine, db_path: &str) {
    let Some((facts, quarantined)) = library_rebuild::salvage_owed(&engine.db) else {
        return;
    };
    if !std::path::Path::new(&quarantined).exists() {
        log::warn!(
            "veloqrs: [PersistentEngine] The salvage owed from '{}' has no file to read",
            quarantined
        );
        library_rebuild::forget_salvage(&engine.db);
        return;
    }
    log::warn!(
        "veloqrs: [PersistentEngine] Finishing the salvage of '{}' an earlier launch began",
        quarantined
    );
    let salvaged = salvage_quarantined(engine, &quarantined);
    let _ = library_rebuild::record(&engine.db, &facts, &quarantined, &salvaged);
    if !crate::persistence::library::carry::is_owed(&engine.db)
        && let Some(made) = generation_of(&quarantined)
    {
        prune_quarantine_generations(db_path, made, salvaged.carried_whole());
    }
}

/// Put the newest quarantined generation back under the library's name when
/// no library file exists. A process that died between the move aside and the
/// fresh file's creation leaves exactly that, and an empty library would open
/// in its place. The generation just made is the newest; the oldest is the one
/// the prune keeps. Answers whether a generation was put back.
fn restore_newest_generation(db_path: &str) -> bool {
    if std::fs::symlink_metadata(db_path).is_ok() {
        return false;
    }
    let Some((ts, _)) = quarantine_generations(db_path)
        .into_iter()
        .filter(|(ts, _)| std::fs::symlink_metadata(format!("{}.corrupt-{}", db_path, ts)).is_ok())
        .max_by_key(|(ts, _)| *ts)
    else {
        return false;
    };
    let moved: Vec<(String, String)> = QUARANTINE_SUFFIXES
        .iter()
        .map(|suffix| {
            (
                format!("{}{}", db_path, suffix),
                format!("{}.corrupt-{}{}", db_path, ts, suffix),
            )
        })
        .filter(|(_, generation)| std::path::Path::new(generation).exists())
        .collect();
    // Sidecars with no main file belong to no library.
    for suffix in QUARANTINE_SUFFIXES {
        let _ = std::fs::remove_file(format!("{}{}", db_path, suffix));
    }
    put_back(&moved);
    log::warn!(
        "veloqrs: [PersistentEngine] No library file, put back quarantined generation {}",
        ts
    );
    true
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

/// Remove the sidecars reading the generation `ts` made beside it once its
/// main file is back under the library's name. Opening a WAL file even for
/// reading makes them, and nothing else would ever name or prune them.
fn drop_read_sidecars(db_path: &str, ts: u64) {
    for suffix in QUARANTINE_SUFFIXES
        .iter()
        .filter(|suffix| !suffix.is_empty())
    {
        let _ = std::fs::remove_file(format!("{}.corrupt-{}{}", db_path, ts, suffix));
    }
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

/// The generation number in a quarantined file's name, `routes.db.corrupt-17`
/// giving 17.
pub(crate) fn generation_of(quarantined: &str) -> Option<u64> {
    let (_, rest) = quarantined.rsplit_once(".corrupt-")?;
    let digits = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    rest[..digits].parse().ok()
}

/// Remove the quarantined generations beside `db_path` that the rebuild which
/// made generation `made` has replaced.
///
/// A rebuild at this build's version carries the whole library into the fresh
/// file, so once it has carried every row its source held, the generations
/// before it hold nothing it lacks. When the read brought nothing, left keys
/// unread or lost rides, the generation just made may be the only copy of what
/// is missing, and every generation stays for a manual recovery. Run only once
/// a quarantine has fully succeeded, so a failed one deletes nothing.
pub(crate) fn prune_quarantine_generations(db_path: &str, made: u64, carried_whole: bool) {
    if !carried_whole {
        return;
    }
    for (ts, file) in quarantine_generations(db_path) {
        if ts < made {
            let _ = std::fs::remove_file(file);
        }
    }
}

/// Each file of every quarantined generation beside `db_path`, with the
/// generation's number.
fn quarantine_generations(db_path: &str) -> Vec<(u64, std::path::PathBuf)> {
    let path = std::path::Path::new(db_path);
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Vec::new();
    };
    let prefix = format!("{}.corrupt-", name.to_string_lossy());
    let Ok(entries) = std::fs::read_dir(parent) else {
        return Vec::new();
    };
    entries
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
        .collect()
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
mod tests {
    use super::*;
    use crate::test_globals::serial_global_state;
    use tempfile::TempDir;

    const EDITS: i64 = 200;

    /// A library on disk holding `EDITS` activity edits, each with a long
    /// description so the whole of them cannot fit in a file the size of an
    /// empty one.
    fn library_with_edits(dir: &TempDir) -> String {
        let path = dir.path().join("routes.db").to_string_lossy().into_owned();
        let engine = PersistentEngine::new(&path).unwrap();
        let filler = "x".repeat(4000);
        for n in 0..EDITS {
            engine
                .db
                .execute(
                    "INSERT INTO activity_edits (activity_id, name, edited_at, source_description)
                     VALUES (?1, 'Edited', 1, ?2)",
                    rusqlite::params![format!("i{n}"), filler],
                )
                .unwrap();
        }
        drop(engine);
        path
    }

    fn edits_in(path: &str) -> i64 {
        rusqlite::Connection::open(path)
            .unwrap()
            .query_row("SELECT COUNT(*) FROM activity_edits", [], |row| row.get(0))
            .unwrap()
    }

    fn quarantined_files(dir: &TempDir) -> Vec<String> {
        std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains(".corrupt-"))
            .collect()
    }

    /// The generations kept: the main file of each, without the sidecars that
    /// reading it leaves beside it.
    fn quarantined_generations(dir: &TempDir) -> Vec<String> {
        quarantined_files(dir)
            .into_iter()
            .filter(|name| {
                name.rsplit(".corrupt-")
                    .next()
                    .is_some_and(|rest| rest.bytes().all(|byte| byte.is_ascii_digit()))
            })
            .collect()
    }

    fn rebuild(
        path: &str,
        open: impl FnOnce(&str) -> rusqlite::Result<PersistentEngine>,
        free: impl Fn(&str) -> Option<u64>,
    ) -> Rebuilt {
        reopen_after_quarantine_with(
            path,
            &RebuildFacts::bare(FfiRebuildCause::DamageFound),
            |src, dst| std::fs::rename(src, dst),
            open,
            free,
        )
    }

    /// Scenario: a rebuild of a library whose phone has room for the fresh
    /// file's schema and a few pages more. Each write past that is refused.
    ///
    /// Expected behaviour: the library is back under its own name with every
    /// row, no quarantined generation is left beside it, and the answer is a
    /// shortfall rather than an engine that opened with some of the rows.
    #[test]
    fn a_rebuild_that_runs_out_of_room_puts_the_library_back() {
        let _serial = serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = library_with_edits(&dir);

        let capped = |p: &str| {
            let engine = PersistentEngine::new(p)?;
            let pages: i64 = engine
                .db
                .query_row("PRAGMA page_count", [], |row| row.get(0))?;
            engine
                .db
                .execute_batch(&format!("PRAGMA max_page_count = {}", pages + 4))?;
            Ok(engine)
        };
        let rebuilt = rebuild(&path, capped, |_| Some(u64::MAX));

        let Rebuilt::NoRoom(short) = rebuilt else {
            panic!("a rebuild that dropped rows it could not write opened");
        };
        assert!(short.needed_bytes > 0.0);
        assert_eq!(edits_in(&path), EDITS);
        assert!(quarantined_files(&dir).is_empty());
    }

    /// Scenario: the volume holds less free space than a second copy of the
    /// library needs.
    ///
    /// Expected behaviour: nothing is moved, the opener is never called and
    /// the shortfall names what was needed and what was free.
    #[test]
    fn a_rebuild_with_too_little_free_space_moves_nothing() {
        let _serial = serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = library_with_edits(&dir);

        let rebuilt = rebuild(
            &path,
            |_| panic!("the fresh file must not be opened without room for it"),
            |_| Some(1000),
        );

        let Rebuilt::NoRoom(short) = rebuilt else {
            panic!("a rebuild without room went ahead");
        };
        assert_eq!(short.free_bytes, Some(1000.0));
        assert!(short.needed_bytes > 1000.0);
        assert_eq!(edits_in(&path), EDITS);
        assert!(quarantined_files(&dir).is_empty());
    }

    /// Scenario: the same library with room to spare.
    ///
    /// Expected behaviour: the rebuild opens a fresh file carrying every row.
    #[test]
    fn a_rebuild_with_room_carries_every_row() {
        let _serial = serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = library_with_edits(&dir);

        let Rebuilt::Opened(engine) = rebuild(&path, PersistentEngine::new, |_| Some(u64::MAX))
        else {
            panic!("a rebuild with room did not open");
        };
        drop(engine);

        assert_eq!(edits_in(&path), EDITS);
        assert_eq!(quarantined_generations(&dir).len(), 1);
    }
}
