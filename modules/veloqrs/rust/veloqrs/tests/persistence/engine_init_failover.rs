//! Init failover: an unreadable database must never brick the engine.
//!
//! Scenario: a user's SQLite file is corrupted (interrupted write, bad flash
//! sector). Before the failover, `persistent_engine_init` returned `false`,
//! the constructor discarded it, and every feature silently returned empty
//! data on every launch. Expected behaviour: the corrupt file is quarantined
//! (renamed aside, one generation kept) and a fresh database takes its place.
//!
//! The tests share the process-global `PERSISTENT_ENGINE` and the process-wide
//! panic hook, so they take `SERIAL` rather than running on cargo's default
//! thread pool. Integration test files are their own process, so this cannot
//! race other test files.

use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tempfile::TempDir;
use veloqrs::objects::quarantine::take_quarantine_report;
use veloqrs::persistence::persistent_engine_ffi::{
    persistent_engine_init, persistent_engine_init_without_owed_work,
};
use veloqrs::persistence::with_persistent_engine;
use veloqrs::sections::CreateSectionParams;
use veloqrs::{GpsPoint, PersistentEngine};

static SERIAL: Mutex<()> = Mutex::new(());

fn quarantine_files(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.contains(".corrupt-"))
        .collect()
}

/// Page-level corruption the rest of the file survives: the activities table's
/// root page and every index on it are overwritten, so reading the catalogue
/// reports a malformed image while the schema and the section pages stay
/// readable.
fn corrupt_activities_pages(db_path: &Path, db_str: &str) {
    corrupt_table_pages(db_path, db_str, "activities");
}

/// Overwrite the root page of `table` and of every index on it, so a read of
/// that table reports a malformed image and every other table still reads.
fn corrupt_table_pages(db_path: &Path, db_str: &str, table: &str) {
    let conn = rusqlite::Connection::open(db_path).unwrap();
    let page_size: i64 = conn
        .query_row("PRAGMA page_size", [], |r| r.get(0))
        .unwrap();
    let roots: Vec<i64> = conn
        .prepare("SELECT rootpage FROM sqlite_master WHERE tbl_name = ?1 AND rootpage > 0")
        .unwrap()
        .query_map([table], |r| r.get(0))
        .unwrap()
        .flatten()
        .collect();
    drop(conn);
    assert!(!roots.is_empty());
    let mut bytes = fs::read(db_path).unwrap();
    for root in roots {
        let start = ((root - 1) * page_size) as usize;
        for b in &mut bytes[start..start + page_size as usize] {
            *b = 0xFF;
        }
    }
    fs::write(db_path, bytes).unwrap();
    let _ = fs::remove_file(format!("{}-wal", db_str));
    let _ = fs::remove_file(format!("{}-shm", db_str));

    let conn = rusqlite::Connection::open(db_path).unwrap();
    let read: Result<Vec<()>, _> = conn
        .prepare(&format!("SELECT * FROM {table}"))
        .and_then(|mut stmt| stmt.query_map([], |_| Ok(()))?.collect());
    assert!(
        read.is_err(),
        "test premise: the {table} pages must read as corrupt"
    );
}

fn activity_count(db_path: &Path) -> i64 {
    let conn = rusqlite::Connection::open(db_path).unwrap();
    conn.query_row("SELECT COUNT(*) FROM activities", [], |row| row.get(0))
        .unwrap()
}

/// Lock contention at launch is not corruption. Quarantining on a busy file
/// would rename a healthy cache aside and resync from scratch, silently, for
/// every user whose launch races a background write.
#[test]
fn transient_lock_does_not_quarantine() {
    let _serial_state = crate::serial_state();
    let _short_wait = crate::ShortOpenWait::new();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    {
        let mut engine = PersistentEngine::new(&db_str).unwrap();
        engine
            .add_activity(
                "a1".to_string(),
                vec![
                    GpsPoint::new(46.2330, 7.3600),
                    GpsPoint::new(46.2340, 7.3610),
                    GpsPoint::new(46.2350, 7.3620),
                ],
                "Ride".to_string(),
            )
            .unwrap();
    }
    assert_eq!(activity_count(&db_path), 1, "seed must land");

    // An exclusive transaction blocks every other connection for as long as it
    // is held. Five seconds is the engine's busy_timeout, so init gives up.
    let mut blocker = rusqlite::Connection::open(&db_path).unwrap();
    let held = blocker
        .transaction_with_behavior(rusqlite::TransactionBehavior::Exclusive)
        .unwrap();

    assert!(
        !persistent_engine_init(db_str.clone()),
        "a locked database must report failure, not recover"
    );
    assert!(
        quarantine_files(tmp.path()).is_empty(),
        "lock contention must never quarantine: {:?}",
        quarantine_files(tmp.path())
    );

    drop(held);
    drop(blocker);

    assert_eq!(
        activity_count(&db_path),
        1,
        "the cache must survive a failed launch untouched"
    );
    // The retry the banner offers succeeds on the same file.
    assert!(persistent_engine_init(db_str.clone()));
    assert!(quarantine_files(tmp.path()).is_empty());
    assert_eq!(activity_count(&db_path), 1);
}

#[test]
fn migration_busy_keeps_the_released_library_in_place() {
    let _serial_state = crate::serial_state();
    let _short_wait = crate::ShortOpenWait::new();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("v12.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let mut blocker = rusqlite::Connection::open(&db_path).unwrap();
    blocker
        .execute_batch(include_str!("../fixtures/v12_demo.sql"))
        .unwrap();
    blocker.pragma_update(None, "journal_mode", "WAL").unwrap();
    let held = blocker
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();

    assert!(!persistent_engine_init(db_str.clone()));
    assert!(
        quarantine_files(tmp.path()).is_empty(),
        "a busy migration must not quarantine"
    );
    drop(held);
    drop(blocker);
    assert!(persistent_engine_init(db_str.clone()));
    assert_eq!(activity_count(&db_path), 75);
}

#[test]
fn two_openers_upgrade_one_released_library_without_quarantine() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("v12.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute_batch(include_str!("../fixtures/v12_demo.sql"))
        .unwrap();
    drop(conn);
    let barrier = std::sync::Arc::new(std::sync::Barrier::new(3));
    let handles: Vec<_> = (0..2)
        .map(|_| {
            let barrier = barrier.clone();
            let path = db_str.clone();
            std::thread::spawn(move || {
                barrier.wait();
                persistent_engine_init(path)
            })
        })
        .collect();
    barrier.wait();
    for handle in handles {
        assert!(handle.join().unwrap());
    }
    assert!(quarantine_files(tmp.path()).is_empty());
    assert_eq!(activity_count(&db_path), 75);
}

/// A ruined main file beside an intact log. Under WAL SQLite rebuilds the
/// schema out of the log, so the open succeeds, `load()` returns cleanly and
/// the library reads as zero activities: the quarantine never runs and nothing
/// says anything. The mode is set here rather than relied on from the engine's
/// default, because the guarantee is about the file and holds whichever journal
/// the engine is configured for.
///
/// It passes on the rollback default too, where the open fails and the old
/// inference quarantines for its own reasons. That is why it is worth holding:
/// the header check is what keeps it green once the engine takes WAL, and this
/// is the test that would otherwise have gone red then.
#[test]
fn init_quarantines_a_ruined_main_file_beside_an_intact_log() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    assert!(persistent_engine_init(db_str.clone()));

    // The connection stays open so the log stays beside the file: a checkpoint
    // on close would fold it back in and delete it, which is not the state a
    // half-written file is found in.
    let live = rusqlite::Connection::open(&db_path).unwrap();
    live.pragma_update(None, "journal_mode", "WAL").unwrap();
    live.execute_batch("CREATE TABLE IF NOT EXISTS wal_probe (id INTEGER PRIMARY KEY)")
        .unwrap();
    live.execute_batch("INSERT INTO wal_probe (id) VALUES (1)")
        .unwrap();
    live.execute(
        "INSERT INTO sections (id, section_type, name, sport_type, polyline_json, distance_meters, is_user_defined)
         VALUES ('wal-custom', 'custom', 'Kept climb', 'Ride', '[]', 1, 1)",
        [],
    ).unwrap();
    assert!(
        Path::new(&format!("{}-wal", db_str)).exists(),
        "the fixture needs a log beside the file"
    );

    fs::write(&db_path, b"not a database").unwrap();

    let recovered = (0..20).any(|attempt| {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        persistent_engine_init(db_str.clone())
    });
    assert!(recovered, "init must recover from a ruined main file");

    let quarantined = quarantine_files(tmp.path());
    assert!(
        quarantined
            .iter()
            .any(|n| n.starts_with("routes.db.corrupt-")),
        "a file that is not a database must be renamed aside, got {:?}",
        quarantined
    );
    // The old log went with the file. Under WAL the fresh database writes a log
    // of its own straight away, so the question is not whether one exists but
    // whether the old one was replayed into it: the probe table the fixture
    // wrote lives only in that log.
    assert!(
        quarantined.iter().any(|n| n.ends_with("-wal")),
        "the old log must be renamed aside with the file, got {:?}",
        quarantined
    );
    assert_eq!(
        with_persistent_engine(|engine| engine.stats().unwrap().section_count),
        Some(1),
        "the installed engine must load sections salvaged from the log"
    );
    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    let probe: i64 = fresh
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE name = 'wal_probe'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        probe, 0,
        "the quarantined log must not refill the fresh database"
    );
    drop(fresh);
    drop(live);
}

/// Absent and empty are new, not corrupt: SQLite creates the file on open and
/// writes the header on the first write, so a fresh install passes through.
#[test]
fn an_empty_file_is_a_fresh_install_and_not_a_corrupt_one() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    fs::write(&db_path, b"").unwrap();
    assert!(persistent_engine_init(db_str.clone()));
    assert!(
        quarantine_files(tmp.path()).is_empty(),
        "an empty file is what a fresh install starts from"
    );
}

/// Scenario: a main file from a rollback-mode build is corrupt and a hot
/// journal sits beside it. Expected behaviour: the journal is quarantined with
/// the file, so it is never replayed into the fresh database that takes its place.
#[test]
fn a_rollback_journal_is_quarantined_with_its_main_file() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    fs::write(&db_path, b"this is not a sqlite database, not even close").unwrap();
    fs::write(format!("{db_str}-journal"), b"hot journal bytes").unwrap();
    assert!(persistent_engine_init(db_str.clone()));

    assert!(
        !Path::new(&format!("{db_str}-journal")).exists(),
        "the journal must not sit beside the fresh database"
    );
    assert!(
        quarantine_files(tmp.path())
            .iter()
            .any(|n| n.ends_with("-journal")),
        "the journal is kept with the quarantined file"
    );
}

#[test]
fn an_empty_main_file_with_a_populated_log_is_quarantined() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();
    drop(PersistentEngine::new(&db_str).unwrap());

    let live = rusqlite::Connection::open(&db_path).unwrap();
    live.pragma_update(None, "journal_mode", "WAL").unwrap();
    live.execute_batch(
        "CREATE TABLE wal_probe (id INTEGER PRIMARY KEY); INSERT INTO wal_probe VALUES (1)",
    )
    .unwrap();
    assert!(fs::metadata(format!("{}-wal", db_str)).unwrap().len() > 0);
    fs::write(&db_path, b"").unwrap();
    assert!(fs::metadata(format!("{}-wal", db_str)).unwrap().len() > 0);

    assert!(persistent_engine_init(db_str.clone()));
    let quarantined = quarantine_files(tmp.path());
    assert!(
        quarantined
            .iter()
            .any(|n| n.starts_with("routes.db.corrupt-"))
    );
    assert!(
        quarantined.iter().any(|n| n.ends_with("-wal")),
        "{quarantined:?}"
    );
    assert!(take_quarantine_report().is_some());
    drop(live);
}

#[test]
fn init_survives_corrupt_database() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    // Fresh directory, no database: plain init works.
    assert!(persistent_engine_init(db_str.clone()));
    assert!(db_path.exists());
    assert!(quarantine_files(tmp.path()).is_empty());

    // Re-init on a healthy database: no quarantine.
    assert!(persistent_engine_init(db_str.clone()));
    assert!(quarantine_files(tmp.path()).is_empty());

    // Corrupt the file: init must quarantine it and start fresh.
    fs::write(&db_path, b"this is not a sqlite database, not even close").unwrap();
    fs::write(format!("{}-wal", db_str), b"garbage wal").unwrap();
    // A background thread the healthy init spawned may still hold the file, and
    // SQLite then answers with a transient code that init rightly declines to
    // quarantine on. Retry so the verdict under test is the file's own.
    let recovered = (0..20).any(|attempt| {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        persistent_engine_init(db_str.clone())
    });
    assert!(recovered, "init must recover from a corrupt database");
    assert!(db_path.exists(), "a fresh database must exist");
    let generation_one = quarantine_files(tmp.path());
    assert!(
        generation_one
            .iter()
            .any(|n| n.starts_with("routes.db.corrupt-")),
        "corrupt file must be renamed aside, got {:?}",
        generation_one
    );
    // The stale wal must leave the live namespace. Its absence is no longer the
    // test: the fresh database is WAL and has a `-wal` of its own,
    // so what matters is that the sibling sitting there is the new one and the
    // garbage went aside with the file it belonged to. Whether quarantine
    // renamed it or SQLite deleted it during a racing open attempt is timing.
    let live_wal = format!("{}-wal", db_str);
    if Path::new(&live_wal).exists() {
        assert_ne!(
            fs::read(&live_wal).unwrap(),
            b"garbage wal",
            "the stale wal survived beside the fresh database"
        );
    }

    // The fresh database is functional (schema created, zero activities).
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 0);
    drop(conn);

    // A second corruption event replaces the previous quarantine generation
    // instead of accumulating files.
    // Sleep so the epoch-seconds suffix differs from generation one.
    std::thread::sleep(std::time::Duration::from_millis(1100));
    // The sidecars go with it. The live database is WAL and has a
    // real `-wal` beside it, and SQLite recovers the file from that rather than
    // declaring it unusable, so overwriting the main file alone is no longer a
    // corrupt database at all: generation one stayed the only generation.
    fs::write(&db_path, b"corrupted again").unwrap();
    let _ = fs::remove_file(format!("{}-wal", db_str));
    let _ = fs::remove_file(format!("{}-shm", db_str));
    assert!(persistent_engine_init(db_str.clone()));
    let generation_two = quarantine_files(tmp.path());
    let db_generations: Vec<_> = generation_two
        .iter()
        .filter(|n| !n.ends_with("-wal") && !n.ends_with("-shm"))
        .collect();
    assert_eq!(
        db_generations.len(),
        1,
        "only one quarantine generation may remain, got {:?}",
        generation_two
    );
    assert_eq!(
        db_generations[0],
        generation_one
            .iter()
            .find(|n| !n.ends_with("-wal") && !n.ends_with("-shm"))
            .unwrap(),
        "the first generation holds the original library and is the one kept"
    );
}

/// Scenario: an earlier launch quarantined the athlete's library, and the
/// fresh file that replaced it fails to open too. This time the rename aside
/// fails, so nothing new is quarantined.
/// Expected behaviour: init reports the engine unavailable and the earlier
/// generation, the only copy of the original library, is still on disk.
#[test]
fn a_failed_quarantine_deletes_no_earlier_generation() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    let earlier = tmp.path().join("routes.db.corrupt-1");
    fs::write(&earlier, b"the original library").unwrap();
    fs::write(&db_path, b"not a database either").unwrap();
    // A directory at every name the quarantine could pick for this second
    // makes the rename of the main file fail, the way an unmovable file would.
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    for ts in now.saturating_sub(5)..now + 1_000 {
        fs::create_dir(tmp.path().join(format!("routes.db.corrupt-{ts}"))).unwrap();
    }

    assert!(!persistent_engine_init(db_str.clone()));
    assert_eq!(
        fs::read(&earlier).ok().as_deref(),
        Some(&b"the original library"[..]),
        "a quarantine that did not happen deleted the earlier generation"
    );
    assert_eq!(fs::read(&db_path).unwrap(), b"not a database either");
}

/// Scenario: an earlier launch quarantined the athlete's library, and the
/// nearly empty file that replaced it is quarantined in turn.
/// Expected behaviour: the earlier generation, which holds the original
/// library, is the one kept, and the new generation goes with its sidecars.
#[test]
fn a_second_quarantine_keeps_the_oldest_generation() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    let earlier = tmp.path().join("routes.db.corrupt-1");
    let earlier_wal = tmp.path().join("routes.db.corrupt-1-wal");
    fs::write(&earlier, b"the original library").unwrap();
    fs::write(&earlier_wal, b"the original log").unwrap();
    fs::write(&db_path, b"not a database either").unwrap();
    fs::write(format!("{db_str}-wal"), b"garbage wal").unwrap();

    assert!(persistent_engine_init(db_str.clone()));
    assert_eq!(fs::read(&earlier).unwrap(), b"the original library");
    assert_eq!(fs::read(&earlier_wal).unwrap(), b"the original log");
    let mut remaining = quarantine_files(tmp.path());
    remaining.sort();
    assert_eq!(
        remaining,
        vec![
            "routes.db.corrupt-1".to_string(),
            "routes.db.corrupt-1-wal".to_string()
        ],
        "only the oldest generation may remain"
    );
}

/// The catalogue is a re-derivable cache; the ledger is not. A quarantine
/// brings every readable history row, geometry version and pin across into
/// the fresh database before the catalogue is rebuilt from scratch.
#[test]
fn quarantine_salvages_readable_history_rows() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap();
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("ledger.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let line: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    {
        let mut engine = PersistentEngine::new(&db_str).unwrap();
        engine
            .add_activity("act_1".to_string(), line.clone(), "Ride".to_string())
            .unwrap();
        let v1 = engine
            .record_section_geometry("sec_ledger", &line, true, Some(("act_1", 3, 22, false)))
            .unwrap();
        engine
            .append_section_history("sec_ledger", "formed", Some("{\"note\":1}"), Some(v1))
            .unwrap();
        engine
            .append_section_history("sec_ledger", "recut", None, None)
            .unwrap();
        assert!(engine.pin_section_geometry("sec_ledger", v1).unwrap());
    }

    corrupt_activities_pages(&db_path, &db_str);
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let ledger: i64 = conn
            .query_row("SELECT COUNT(*) FROM section_history", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ledger, 2, "test premise: the ledger pages still read");
    }
    let recovered = (0..20).any(|attempt| {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        persistent_engine_init(db_str.clone())
    });
    assert!(recovered, "init must quarantine and start fresh");
    assert!(!quarantine_files(tmp.path()).is_empty());

    let fresh = PersistentEngine::new(&db_str).unwrap();
    let kinds: Vec<String> = fresh
        .section_history("sec_ledger")
        .into_iter()
        .map(|e| e.kind)
        .collect();
    assert_eq!(
        kinds,
        vec!["formed", "recut"],
        "history rows came across in order"
    );
    let (polyline, reference) = fresh
        .section_geometry_version("sec_ledger", 1)
        .expect("the geometry version came across");
    assert_eq!(polyline.len(), line.len());
    assert_eq!(reference, Some(("act_1".to_string(), 3, 22, false)));
    assert_eq!(fresh.pinned_section_version("sec_ledger"), Some(1));
    assert_eq!(
        activity_count(&db_path),
        0,
        "the catalogue itself starts over"
    );
}

#[test]
fn quarantine_keeps_recordings_and_route_names() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("records.db");
    let db_str = db_path.to_string_lossy().into_owned();
    drop(PersistentEngine::new(&db_str).unwrap());
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute(
        "INSERT INTO recordings (id, fit_path, activity_type, name, start_time,
         duration_seconds, distance_meters, created_at)
         VALUES ('offline', 'offline.fit', 'Ride', 'Morning', 1, 60, 1000, 1)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO ride_uploads (activity_id, target, state)
         VALUES ('local-recording-offline', 'intervals', 'pending')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO route_names (route_id, custom_name) VALUES ('route-1', 'Home climb')",
        [],
    )
    .unwrap();
    drop(conn);
    corrupt_activities_pages(&db_path, &db_str);
    let damaged = rusqlite::Connection::open(&db_path).unwrap();
    assert_eq!(
        damaged
            .query_row("SELECT COUNT(*) FROM route_names", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
    drop(damaged);

    assert!(persistent_engine_init(db_str.clone()));
    let report = take_quarantine_report().expect("quarantine report");
    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    for table in ["recordings", "ride_uploads", "route_names"] {
        let count: i64 = fresh
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 1, "{table} must survive quarantine");
    }
    assert_eq!(report.recordings, 1);
    assert_eq!(report.route_names, 1);
}

/// Detector output is a re-derivable cache; the user's own rows are not. A
/// quarantine brings the custom, accepted and renamed sections across, and the
/// suppression intents with them, so a removed corridor stays removed.
#[test]
fn quarantine_salvages_user_sections_and_intents() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("intent.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let line: Vec<GpsPoint> = (0..30)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    let kept_id;
    let removed_id;
    {
        let mut engine = PersistentEngine::new(&db_str).unwrap();
        engine
            .add_activity("act_1".to_string(), line.clone(), "Ride".to_string())
            .unwrap();
        kept_id = engine
            .create_section(CreateSectionParams {
                sport_type: "Ride".to_string(),
                polyline: line.clone(),
                distance_meters: 1200.0,
                name: Some("Col du Test".to_string()),
                source_activity_id: Some("act_1".to_string()),
                start_index: Some(0),
                end_index: Some(29),
            })
            .unwrap();
        removed_id = engine
            .create_section(CreateSectionParams {
                sport_type: "Ride".to_string(),
                polyline: line.iter().rev().cloned().collect(),
                distance_meters: 1200.0,
                name: Some("Wrong way".to_string()),
                source_activity_id: None,
                start_index: None,
                end_index: None,
            })
            .unwrap();
        engine.delete_section(&removed_id).unwrap();
    }

    corrupt_activities_pages(&db_path, &db_str);

    let recovered = (0..20).any(|attempt| {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        persistent_engine_init(db_str.clone())
    });
    assert!(recovered, "init must quarantine and start fresh");

    let fresh = PersistentEngine::new(&db_str).unwrap();
    let kept = fresh
        .get_section(&kept_id)
        .expect("the custom section came across");
    assert_eq!(kept.name.as_deref(), Some("Col du Test"));
    assert_eq!(kept.polyline.len(), line.len());
    assert_eq!(
        with_persistent_engine(|engine| engine.stats().unwrap().section_count),
        Some(1),
        "the installed engine must load the salvaged section into memory"
    );

    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let intents: Vec<String> = conn
        .prepare("SELECT id FROM section_intents WHERE kind = 'deleted'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .flatten()
        .collect();
    assert_eq!(
        intents,
        vec![removed_id],
        "the delete intent must survive, or the corridor re-emerges"
    );
    assert_eq!(
        activity_count(&db_path),
        0,
        "the detector's own cache still starts over"
    );
}

#[test]
fn quarantine_promotes_a_v12_auto_name_before_recut() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("v12-named.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute_batch(include_str!("../fixtures/v12_demo.sql"))
        .unwrap();
    conn.execute(
        "UPDATE sections SET name = 'Col des Planches' WHERE id = 'sec_hike_38'",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO sections
         (id, section_type, name, sport_type, polyline_json, distance_meters,
          source_activity_id, is_user_defined, polyline_blob)
         SELECT 'custom_kept', 'custom', 'Drawn', sport_type, polyline_json,
                distance_meters, representative_activity_id, 1, polyline_blob
         FROM sections WHERE id = 'sec_hike_38'",
        [],
    )
    .unwrap();
    drop(conn);

    corrupt_activities_pages(&db_path, &db_str);
    assert!(persistent_engine_init(db_str.clone()));

    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let names: Vec<String> = conn
        .prepare("SELECT name FROM section_intents WHERE kind = 'named'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .flatten()
        .collect();
    assert!(
        names.contains(&"Col des Planches".to_string()),
        "the typed name must survive quarantine as a durable intent"
    );
    let baseline: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM section_geometry WHERE section_id = 'custom_kept' AND version = 1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        baseline, 1,
        "the salvaged custom section needs its birth geometry"
    );
}

/// Scenario: a backup or a synced file written by a later build carries a
/// schema this build has never seen. Migrations only run upward, so the extra
/// columns are simply missing and every query that names one fails.
///
/// Expected behaviour: the open is refused, naming both versions, and the file
/// is left exactly where it is. Quarantining it would move a healthy database
/// aside for the crime of being newer than the app.
#[test]
fn a_forward_schema_is_refused_and_left_in_place() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    {
        let mut engine = PersistentEngine::new(&db_str).unwrap();
        engine
            .add_activity(
                "a1".to_string(),
                vec![
                    GpsPoint::new(46.2330, 7.3600),
                    GpsPoint::new(46.2340, 7.3610),
                    GpsPoint::new(46.2350, 7.3620),
                ],
                "Ride".to_string(),
            )
            .unwrap();
    }

    let supported = veloqrs::persistence::SUPPORTED_SCHEMA_VERSION;
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO schema_info (key, value) VALUES ('schema_version', ?)",
            rusqlite::params![(supported + 1).to_string()],
        )
        .unwrap();
    }

    let message = match PersistentEngine::new(&db_str) {
        Ok(_) => panic!("a forward schema must not open"),
        Err(e) => e.to_string(),
    };
    assert!(
        message.contains(&(supported + 1).to_string()) && message.contains(&supported.to_string()),
        "the refusal must name both versions: {message}"
    );

    assert!(
        !persistent_engine_init(db_str.clone()),
        "a forward database must report failure rather than open"
    );
    assert!(
        quarantine_files(tmp.path()).is_empty(),
        "a newer database is healthy and must not be quarantined: {:?}",
        quarantine_files(tmp.path())
    );
    assert_eq!(
        activity_count(&db_path),
        1,
        "the newer database must be left untouched"
    );

    // Back on a version this build knows, the same file opens.
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO schema_info (key, value) VALUES ('schema_version', ?)",
            rusqlite::params![supported.to_string()],
        )
        .unwrap();
    }
    assert!(persistent_engine_init(db_str.clone()));
    assert_eq!(activity_count(&db_path), 1);
}

/// The version the probe reports is the one a fresh database is stamped with,
/// or the restore guard compares a backup against a number that means nothing.
#[test]
fn the_probe_reports_the_version_a_fresh_database_gets() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();

    PersistentEngine::new(&db_str).unwrap();

    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let stamped: i32 = conn
        .query_row(
            "SELECT CAST(value AS INTEGER) FROM schema_info WHERE key = 'schema_version'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(stamped, veloqrs::persistence::SUPPORTED_SCHEMA_VERSION);

    let probed = veloqrs::persistence::validate_backup_database(db_str).unwrap();
    assert_eq!(
        probed.supported_schema_version, stamped,
        "the probe must report this build's version, not the file's"
    );
    assert_eq!(probed.schema_version, stamped.to_string());
}

/// Scenario: a library is quarantined and replaced. Init then reports success,
/// so the athlete opens the app to an empty library with no message and a sync
/// that starts from scratch, and the only record is a `log::warn` nobody reads.
///
/// Expected behaviour: the engine says a quarantine happened and how much came
/// across, once. What the athlete is shown for it is a separate decision and
/// is not this test's business.
#[test]
fn a_quarantine_is_readable_once_with_what_it_salvaged() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("told.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let line: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    {
        let mut engine = PersistentEngine::new(&db_str).unwrap();
        engine
            .add_activity("act_1".to_string(), line.clone(), "Ride".to_string())
            .unwrap();
        let v1 = engine
            .record_section_geometry("sec_told", &line, true, Some(("act_1", 3, 22, false)))
            .unwrap();
        engine
            .append_section_history("sec_told", "formed", None, Some(v1))
            .unwrap();
        assert!(engine.pin_section_geometry("sec_told", v1).unwrap());
    }

    veloqrs::take_quarantine_report();
    corrupt_activities_pages(&db_path, &db_str);
    let recovered = (0..20).any(|attempt| {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        persistent_engine_init(db_str.clone())
    });
    assert!(recovered, "init must quarantine and start fresh");

    let report = veloqrs::take_quarantine_report().expect("the quarantine is reported");
    assert_eq!(report.history, 1);
    assert_eq!(report.geometry, 1);
    assert_eq!(report.pins, 1);

    assert!(
        veloqrs::take_quarantine_report().is_none(),
        "a one-time notice is read once, so a second read has nothing"
    );
}

/// The athlete's export home, its trim radius and the backup switches live in
/// the settings table, which no declared record class covers. A rebuild keeps
/// them: a home that came back untrimmed would publish the athlete's door. The
/// library's own id is not a choice and stays behind, so the backup key entry
/// sees a library other than the one it sealed and starts a set of its own
/// rather than sealing the emptier library under the fuller set's names.
#[test]
fn a_quarantine_keeps_the_athletes_export_and_backup_choices() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("choices.db");
    let db_str = db_path.to_string_lossy().into_owned();
    drop(PersistentEngine::new(&db_str).unwrap());
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let library_id = |conn: &rusqlite::Connection| -> String {
        conn.query_row(
            "SELECT value FROM settings WHERE key = '__library_id'",
            [],
            |row| row.get(0),
        )
        .unwrap()
    };
    let damaged_library = library_id(&conn);
    let chosen = [
        ("__export_home_lat", "46.5"),
        ("__export_home_lng", "7.25"),
        ("__export_home_chosen", "1"),
        ("__export_privacy_radius_m", "250"),
        ("__auto_backup_enabled", "1"),
        ("__backup_folder", "content://tree/folder"),
        ("__backup_folder_name", "Backups"),
        ("__backup_folder_off", "1"),
        ("__backup_icloud_enabled", "0"),
        ("__backup_scope_activity", "0"),
        ("__backup_scope_wellness", "1"),
    ];
    for (key, value) in chosen {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?1, ?2, 1)",
            [key, value],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES ('__sync_cursor_probe', 'x', 1)",
        [],
    )
    .unwrap();
    drop(conn);
    corrupt_activities_pages(&db_path, &db_str);
    take_quarantine_report();

    assert!(persistent_engine_init(db_str.clone()));
    let report = take_quarantine_report().expect("quarantine report");
    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    for (key, value) in chosen {
        let kept: Option<String> = fresh
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .ok();
        assert_eq!(kept.as_deref(), Some(value), "{key} must survive");
    }
    let library_state: i64 = fresh
        .query_row(
            "SELECT COUNT(*) FROM settings WHERE key = '__sync_cursor_probe'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(library_state, 0, "library state is left behind");
    assert_ne!(
        library_id(&fresh),
        damaged_library,
        "the rebuilt library is another library"
    );
    assert_eq!(report.settings, chosen.len() as u32);
    assert!(!report.settings_unread);
}

/// An init that opens the file it was given has nothing to report, so a launch
/// on a healthy library never shows the notice.
#[test]
fn a_clean_open_reports_no_quarantine() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_str = tmp.path().join("healthy.db").to_string_lossy().into_owned();

    veloqrs::take_quarantine_report();
    assert!(persistent_engine_init(db_str));

    assert!(veloqrs::take_quarantine_report().is_none());
}

/// Three rides read from files and one synced ride, each with a track, a body
/// and one series; the file rides with their originals, sources and the import
/// record of the file each came from.
const FILE_RIDES: [&str; 3] = [
    "src-file-1111111111111111",
    "src-file-2222222222222222",
    "src-file-3333333333333333",
];
const SYNCED_RIDE: &str = "i4242";

fn digest_of(id: &str) -> String {
    format!("{:0>64}", id.trim_start_matches("src-file-"))
}

fn seed_file_and_synced_rides(db_str: &str) {
    let line: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    let mut engine = PersistentEngine::new(db_str).unwrap();
    for id in FILE_RIDES.iter().chain([&SYNCED_RIDE]) {
        engine
            .add_activity(id.to_string(), line.clone(), "Ride".to_string())
            .unwrap();
    }
    drop(engine);
    let conn = rusqlite::Connection::open(db_str).unwrap();
    for id in FILE_RIDES.iter().chain([&SYNCED_RIDE]) {
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 1700000000, '{}')",
            [id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES (?1, 'watts', X'0102', 2)",
            [id],
        )
        .unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO ride_identity (activity_id, start_local, sport)
             VALUES (?1, 1700000000, 'Ride')",
            [id],
        )
        .unwrap();
    }
    for id in FILE_RIDES {
        conn.execute(
            "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body, kept_at)
             VALUES (?1, 'files', 'fit', 2, x'00', x'0102', 0)",
            [id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
             VALUES (?1, 'files', ?2, 0)",
            [id, &digest_of(id)],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO import_seen (sha256, outcome, activity_id, seen_at)
             VALUES (?2, 'stored', ?1, 0)",
            [id, &digest_of(id)],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES (?1, 'intervals', ?1, 0)",
        [SYNCED_RIDE],
    )
    .unwrap();
    crate::fixture_support::hold_synced_rows_for_intervals(&conn);
}

fn rows_for(conn: &rusqlite::Connection, table: &str, id: &str) -> i64 {
    let key = if table == "activities" {
        "id"
    } else {
        "activity_id"
    };
    conn.query_row(
        &format!("SELECT COUNT(*) FROM {table} WHERE {key} = ?1"),
        [id],
        |row| row.get(0),
    )
    .unwrap()
}

fn init_after_damage(db_str: &str) {
    // Owed work is not started: the rebuild from originals runs on its own
    // thread at open and lets go of the sources of an original that does not
    // decode, which these fixtures' bytes do not, so it would race the
    // assertions on what the quarantine itself carried.
    let recovered = (0..20).any(|attempt| {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        persistent_engine_init_without_owed_work(db_str.to_string())
    });
    assert!(recovered, "init must quarantine and start fresh");
}

/// Scenario: a damaged page makes the load fail while the ride tables still
/// read. A ride read from a file has no upstream to refill it.
///
/// Expected behaviour: each file ride comes across whole, its catalogue row,
/// body, track, series and original; the synced ride is left for the sync,
/// and no source row still claims it; the report counts the three.
#[test]
fn a_quarantine_carries_the_rides_no_source_serves_again() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("files.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    for (section, kind, member) in [
        ("sec-own", "custom", FILE_RIDES[0]),
        ("sec-auto", "auto", FILE_RIDES[1]),
    ] {
        conn.execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                 distance_meters, is_user_defined, version, created_at)
             VALUES (?1, ?2, 'Climb', 'Ride', '[]', 1000.0, 0, 1, '2026-01-01T00:00:00Z')",
            [section, kind],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO section_activities (section_id, activity_id, direction, start_index,
                 end_index, distance_meters)
             VALUES (?1, ?2, 'same', 0, 19, 1000.0)",
            [section, member],
        )
        .unwrap();
    }
    drop(conn);

    take_quarantine_report();
    corrupt_table_pages(&db_path, &db_str, "heatmap_hidden_activities");
    init_after_damage(&db_str);
    assert!(!quarantine_files(tmp.path()).is_empty());
    let report = take_quarantine_report().expect("the quarantine is reported");

    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    for id in FILE_RIDES {
        for table in [
            "activities",
            "activity_bodies",
            "gps_tracks",
            "activity_streams",
            "ride_originals",
            "ride_sources",
            "ride_identity",
            "import_seen",
        ] {
            assert_eq!(rows_for(&fresh, table, id), 1, "{id} lost its {table} row");
        }
    }
    with_persistent_engine(|engine| {
        for id in FILE_RIDES {
            assert_eq!(
                engine.get_gps_track(id).map(|track| track.len()),
                Some(20),
                "{id} is listed with its track"
            );
        }
        assert!(engine.get_gps_track(SYNCED_RIDE).is_none());
    })
    .expect("the engine is open");
    for table in [
        "activities",
        "activity_bodies",
        "gps_tracks",
        "activity_streams",
        "ride_sources",
        "ride_identity",
    ] {
        assert_eq!(
            rows_for(&fresh, table, SYNCED_RIDE),
            0,
            "the synced ride's {table} row is the sync's to refill"
        );
    }
    let members: Vec<(String, String)> = fresh
        .prepare("SELECT section_id, activity_id FROM section_activities")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        members,
        [("sec-own".to_string(), FILE_RIDES[0].to_string())],
        "a carried ride keeps its lap on the athlete's own section, and the detected one is cut again"
    );
    assert_eq!(report.rides_carried, 3);
    assert_eq!(report.rides_lost, 0);
}

/// Scenario: the catalogue root itself is ruined, so no ride row reads. Two
/// file rides keep their originals; a third lost its original too.
///
/// Expected behaviour: the originals are kept for the rebuild from them, no
/// body is carried for a ride whose catalogue row is gone, and no source,
/// identity or import row claims a ride that has neither rows nor an
/// original, so the file is taken again by the next import.
#[test]
fn a_quarantine_that_reads_no_ride_keeps_the_originals_and_frees_the_rest() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("root.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);
    let unkept = FILE_RIDES[2];
    rusqlite::Connection::open(&db_path)
        .unwrap()
        .execute(
            "DELETE FROM ride_originals WHERE activity_id = ?1",
            [unkept],
        )
        .unwrap();

    take_quarantine_report();
    corrupt_activities_pages(&db_path, &db_str);
    init_after_damage(&db_str);
    let report = take_quarantine_report().expect("the quarantine is reported");

    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    for id in &FILE_RIDES[..2] {
        assert_eq!(rows_for(&fresh, "ride_originals", id), 1);
        assert_eq!(rows_for(&fresh, "ride_sources", id), 1);
        assert_eq!(
            rows_for(&fresh, "activity_bodies", id),
            0,
            "a ride whose catalogue row is gone waits for the rebuild from its original"
        );
    }
    for id in [unkept, SYNCED_RIDE] {
        for table in [
            "activities",
            "activity_bodies",
            "ride_originals",
            "ride_sources",
            "ride_identity",
            "import_seen",
        ] {
            assert_eq!(rows_for(&fresh, table, id), 0, "{id} kept a {table} row");
        }
    }
    assert!(
        !veloqrs::persistence::ride_sources::file_is_settled(&fresh, &digest_of(unkept)).unwrap(),
        "the file of a ride with nothing left is imported again"
    );
    assert_eq!(
        report.rides_carried, 2,
        "the rides the rebuild from originals will store are carried"
    );
    assert_eq!(report.rides_lost, 1);
}

/// Scenario: a series page is damaged. The file still opens and loads, and
/// the scheduled check records the damage.
///
/// Expected behaviour: the next foreground init quarantines the file on
/// purpose, the athlete's own section and the file ride come across, the
/// report is taken once, the damaged state is clear, and a second init
/// quarantines nothing.
#[test]
fn a_library_the_check_found_damaged_is_rebuilt_on_the_next_launch() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("damaged.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute(
        "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
             distance_meters, is_user_defined, version, created_at)
         VALUES ('sec-own', 'custom', 'Climb', 'Ride', '[]', 1000.0, 1, 1, '2026-01-01T00:00:00Z')",
        [],
    )
    .unwrap();
    drop(conn);

    take_quarantine_report();
    corrupt_table_pages(&db_path, &db_str, "activity_streams");
    let own = rusqlite::Connection::open(&db_path).unwrap();
    let check =
        veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
    assert!(check.damaged, "test premise: the check finds the damage");
    drop(own);

    init_after_damage(&db_str);
    assert!(
        !quarantine_files(tmp.path()).is_empty(),
        "the damaged file is moved aside"
    );
    assert!(
        take_quarantine_report().is_some(),
        "the rebuild is reported"
    );
    assert!(
        take_quarantine_report().is_none(),
        "the report is taken once"
    );

    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    let own_sections: i64 = fresh
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE id = 'sec-own'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(own_sections, 1, "the athlete's own section survives");
    for id in FILE_RIDES {
        assert_eq!(rows_for(&fresh, "activities", id), 1, "{id} survives");
    }
    let state = veloqrs::persistence::library_check::last_check(&fresh).unwrap();
    assert!(
        state.is_none_or(|c| !c.damaged),
        "the damaged state is clear"
    );
    drop(fresh);

    let before = quarantine_files(tmp.path()).len();
    assert!(persistent_engine_init(db_str.clone()));
    assert_eq!(
        quarantine_files(tmp.path()).len(),
        before,
        "a second init quarantines nothing"
    );
}
