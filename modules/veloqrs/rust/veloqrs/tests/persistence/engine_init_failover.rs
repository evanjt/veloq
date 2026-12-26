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

/// The child pages of `table`'s root, read from the file: its leaves when the
/// table spans several pages. Empty when the root is itself a leaf.
fn child_pages(db_path: &Path, table: &str) -> Vec<usize> {
    let conn = rusqlite::Connection::open(db_path).unwrap();
    let page_size: usize = conn
        .query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))
        .unwrap() as usize;
    let root: usize = conn
        .query_row(
            "SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [table],
            |r| r.get::<_, i64>(0),
        )
        .unwrap() as usize;
    drop(conn);
    let bytes = fs::read(db_path).unwrap();
    let page = &bytes[(root - 1) * page_size..root * page_size];
    // An interior page of a table keyed by rowid, or of one without a rowid,
    // which is stored as an index.
    if page[0] != 0x05 && page[0] != 0x02 {
        return Vec::new();
    }
    let cells = u16::from_be_bytes([page[3], page[4]]) as usize;
    let mut children: Vec<usize> = (0..cells)
        .map(|i| {
            let at = u16::from_be_bytes([page[12 + 2 * i], page[13 + 2 * i]]) as usize;
            u32::from_be_bytes([page[at], page[at + 1], page[at + 2], page[at + 3]]) as usize
        })
        .collect();
    children.push(u32::from_be_bytes([page[8], page[9], page[10], page[11]]) as usize);
    children
}

/// Overwrite one page with noise and drop the log, so reads of the rows on it
/// report a malformed image and the rest of the file stays readable.
fn corrupt_page(db_path: &Path, db_str: &str, page_number: usize) {
    let conn = rusqlite::Connection::open(db_path).unwrap();
    let page_size: usize = conn
        .query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))
        .unwrap() as usize;
    drop(conn);
    let mut bytes = fs::read(db_path).unwrap();
    let start = (page_number - 1) * page_size;
    for b in &mut bytes[start..start + page_size] {
        *b = 0xFF;
    }
    fs::write(db_path, bytes).unwrap();
    let _ = fs::remove_file(format!("{}-wal", db_str));
    let _ = fs::remove_file(format!("{}-shm", db_str));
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

    // A second corruption event whose file yields nothing keeps the previous
    // generation too, since the newer file may be the only copy of what the
    // fresh library lacks.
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
    let first = generation_one
        .iter()
        .find(|n| !n.ends_with("-wal") && !n.ends_with("-shm"))
        .unwrap();
    assert_eq!(
        db_generations.len(),
        2,
        "both quarantine generations must remain, got {:?}",
        generation_two
    );
    assert!(
        db_generations.iter().any(|n| *n == first),
        "the first generation holds the original library and must be kept"
    );
    assert!(
        db_generations.iter().any(|n| *n != first),
        "the second corruption must add a new generation"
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
/// file that replaced it is so ruined that nothing can be read from it when it
/// is quarantined in turn.
/// Expected behaviour: both generations stay on disk, since the newer may be
/// the only copy of what the fresh library is missing.
#[test]
fn a_second_quarantine_that_reads_nothing_keeps_both_generations() {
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
    let newer: Vec<String> = quarantine_files(tmp.path())
        .into_iter()
        .filter(|name| name != "routes.db.corrupt-1" && name != "routes.db.corrupt-1-wal")
        .collect();
    assert!(
        newer
            .iter()
            .any(|name| !name.ends_with("-wal") && !name.ends_with("-shm")),
        "the newer generation was deleted though nothing was read from it: {newer:?}"
    );
}

/// Scenario: an earlier launch quarantined a library, and the check later
/// found the rebuilt one damaged. The rebuild carries every row.
/// Expected behaviour: once the copy has ended whole, the earlier generation,
/// whose rows the new file holds, goes, and the generation just made stays.
#[test]
fn a_rebuild_that_carried_every_row_replaces_the_earlier_generation() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("pruned.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);
    let earlier = tmp.path().join("pruned.db.corrupt-1");
    fs::write(&earlier, b"an earlier library").unwrap();

    take_quarantine_report();
    corrupt_table_pages(&db_path, &db_str, "activity_streams");
    let own = rusqlite::Connection::open(&db_path).unwrap();
    let check =
        veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
    assert!(check.damaged, "test premise: the check finds the damage");
    drop(own);

    init_after_damage(&db_str);
    veloqrs::persistence::library::carry::run_owed();

    assert!(!earlier.exists(), "the earlier generation is replaced");
    assert!(
        quarantine_files(tmp.path())
            .iter()
            .any(|name| name.starts_with("pruned.db.corrupt-") && !name.ends_with("-1")),
        "the generation just made stays"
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
    veloqrs::persistence::library::carry::run_owed();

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
    veloqrs::persistence::library::carry::run_owed();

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

/// The athlete's export home, the seed that places its zone, its trim radius and
/// the backup switches live in the settings table, which no declared record
/// class covers. A rebuild keeps them: a home that came back untrimmed would
/// publish the athlete's door, and a zone drawn again would move it. The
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
        ("__export_zone_seed", "4123456789012345678"),
        // What an athlete arranged and typed: a page layout, the default rest,
        // an activity window, and restored records still waiting for their
        // activity.
        ("veloq-layout-fitness", "{\"hidden\":[\"load\"]}"),
        ("veloq-strength-set-rest", "90"),
        ("__activity_window_oldest:i1", "2020-01-01"),
        ("__record_restore_pending", "[{\"table\":\"route_names\"}]"),
        ("__record_activities_owed", "[\"i1\",\"i2\"]"),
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
    // The fresh library may carry other settings of its own that a backup
    // would carry, so the report counts at least the ones set here.
    assert!(report.settings >= chosen.len() as u32);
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

/// Scenario: an older build's file fails its upgrade and is rebuilt while the
/// ride tables still read. A ride read from a file has no upstream to refill
/// it.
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
    // An older build's file whose upgrade fails: the last step runs again
    // over a schema that already holds it.
    conn.execute_batch(&format!(
        "DELETE FROM schema_migrations WHERE name = 'm20261223_110500_ride_upload_held.sql';
         UPDATE schema_info SET value = '{}' WHERE key = 'schema_version';",
        veloqrs::persistence::SUPPORTED_SCHEMA_VERSION - 1
    ))
    .unwrap();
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

    // A ride recorded on this phone whose rows are gone too, and a file ride
    // that intervals.icu also holds, which the sync sends again.
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
                 VALUES ('rec-lost', 'phone', 'rec-lost', 0),
                        ('both-lost', 'files', 'both-digest', 0),
                        ('both-lost', 'intervals', 'both-lost', 0);
             INSERT INTO ride_identity (activity_id, start_local, sport)
                 VALUES ('rec-lost', 1700500000, 'Run'),
                        ('both-lost', 1700600000, 'Ride');",
        )
        .unwrap();
        conn.execute(
            "UPDATE ride_identity SET sport = 'Ride' WHERE activity_id = ?1",
            [unkept],
        )
        .unwrap();
    }

    take_quarantine_report();
    corrupt_activities_pages(&db_path, &db_str);
    init_after_damage(&db_str);
    veloqrs::persistence::library::carry::run_owed();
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
    assert_eq!(
        report.rides_lost, 2,
        "the file ride and the recording, not the ride a sync sends again"
    );

    let listed: Vec<(String, String, Option<i64>, Option<String>)> = fresh
        .prepare(
            "SELECT activity_key, source_kind, start_local, sport FROM library_rebuild_losses
              WHERE rebuild_id = (SELECT MAX(id) FROM library_rebuilds)
              ORDER BY start_local DESC",
        )
        .unwrap()
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        listed,
        vec![
            (
                "rec-lost".to_string(),
                "phone".to_string(),
                Some(1_700_500_000),
                Some("Run".to_string())
            ),
            (
                unkept.to_string(),
                "files".to_string(),
                Some(1_700_000_000),
                Some("Ride".to_string())
            ),
        ],
        "the lost rides are listed by start, sport and source, and the synced ones are not"
    );
    let read = veloqrs::persistence::library_rebuild::rebuilds(&fresh).unwrap();
    assert_eq!(
        read[0]
            .lost
            .iter()
            .map(|ride| (ride.start_local.map(|n| n.0), ride.sport.clone(), ride.source_label_key.clone()))
            .collect::<Vec<_>>(),
        vec![
            (Some(1_700_500_000), Some("Run".to_string()), "sources.kind.phone".to_string()),
            (Some(1_700_000_000), Some("Ride".to_string()), "sources.kind.files".to_string()),
        ],
        "the status read carries the lost rides, newest first"
    );
    assert_eq!(
        fresh
            .query_row("SELECT COUNT(*) FROM removed_rides", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        0,
        "a loss is not a ride the athlete removed on purpose"
    );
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
    veloqrs::persistence::library::carry::run_owed();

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

/// Scenario: the check found the library damaged, the next open rebuilt it
/// and owes a catalogue copy, and the athlete deletes the library before the
/// copy ends.
/// Expected behaviour: the delete settles the debt, so the open that follows
/// does not resume the copy and the deleted library stays empty.
#[test]
fn deleting_the_library_while_a_copy_is_owed_brings_nothing_back() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("wiped.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);

    take_quarantine_report();
    corrupt_table_pages(&db_path, &db_str, "activity_streams");
    let own = rusqlite::Connection::open(&db_path).unwrap();
    let check =
        veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
    assert!(check.damaged, "test premise: the check finds the damage");
    drop(own);

    init_after_damage(&db_str);
    let owed: i64 = rusqlite::Connection::open(&db_path)
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM schema_info WHERE key = 'catalogue_copy'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(owed, 1, "test premise: the rebuild owes a copy");

    with_persistent_engine(|engine| engine.clear())
        .expect("an engine is open")
        .expect("the wipe succeeds");
    assert!(persistent_engine_init(db_str.clone()));
    veloqrs::persistence::library::carry::run_owed();

    let conn = rusqlite::Connection::open(&db_path).unwrap();
    for table in [
        "activities",
        "activity_bodies",
        "gps_tracks",
        "activity_streams",
        "wellness_upstream",
    ] {
        let rows: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 0, "{table} came back after the library was deleted");
    }
}

/// Scenario: one leaf page of `sections` is ruined and the open quarantines.
/// Expected behaviour: every custom section whose row sat on another page
/// comes across, not only the rows before the damaged page.
#[test]
fn quarantine_keeps_sections_on_pages_after_a_damaged_one() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("pages.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let line: Vec<GpsPoint> = (0..30)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    let mut ids = Vec::new();
    {
        let mut engine = PersistentEngine::new(&db_str).unwrap();
        for i in 0..200 {
            let id = engine
                .create_section(CreateSectionParams {
                    sport_type: "Ride".to_string(),
                    polyline: line.clone(),
                    distance_meters: 1200.0,
                    name: Some(format!("Climb {i}")),
                    source_activity_id: None,
                    start_index: None,
                    end_index: None,
                })
                .unwrap();
            ids.push(id);
        }
    }
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    }
    let leaves = child_pages(&db_path, "sections");
    assert!(
        leaves.len() > 3,
        "test premise: sections spans several leaves"
    );
    let damaged = leaves[1];
    corrupt_page(&db_path, &db_str, damaged);
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let scan: Result<Vec<()>, _> = conn
        .prepare("SELECT * FROM sections")
        .and_then(|mut stmt| stmt.query_map([], |_| Ok(()))?.collect());
    assert!(scan.is_err(), "test premise: the scan must hit the damage");
    drop(conn);

    let recovered = (0..20).any(|attempt| {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        persistent_engine_init(db_str.clone())
    });
    assert!(recovered, "init must quarantine and start fresh");

    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let kept: i64 = conn
        .query_row("SELECT COUNT(*) FROM sections", [], |r| r.get(0))
        .unwrap();
    let per_leaf = ids.len() as i64 / leaves.len() as i64;
    assert!(
        kept >= ids.len() as i64 - 2 * per_leaf,
        "only the rows of the damaged page may be lost, kept {kept} of {}",
        ids.len()
    );
}

/// Scenario: a different page of a multi-page `sections` table is ruined on
/// each trial: the root, first, middle and last leaf, and the file's last page.
/// Expected behaviour: the salvage keeps every row a read by its own key can
/// still reach, so only the rows on the damaged page are lost.
#[test]
fn quarantine_keeps_every_section_a_keyed_read_reaches() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let source = tmp.path().join("source.db");
    let source_str = source.to_string_lossy().into_owned();
    let line: Vec<GpsPoint> = (0..30)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    {
        let mut engine = PersistentEngine::new(&source_str).unwrap();
        for i in 0..200 {
            engine
                .create_section(CreateSectionParams {
                    sport_type: "Ride".to_string(),
                    polyline: line.clone(),
                    distance_meters: 1200.0,
                    name: Some(format!("Climb {i}")),
                    source_activity_id: None,
                    start_index: None,
                    end_index: None,
                })
                .unwrap();
        }
    }
    {
        let conn = rusqlite::Connection::open(&source).unwrap();
        let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    }
    let pristine = fs::read(&source).unwrap();
    let leaves = child_pages(&source, "sections");
    let page_size = rusqlite::Connection::open(&source)
        .unwrap()
        .query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))
        .unwrap() as usize;
    let root: usize = rusqlite::Connection::open(&source)
        .unwrap()
        .query_row(
            "SELECT rootpage FROM sqlite_master WHERE name = 'sections'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap() as usize;
    let trials = [
        root,
        leaves[0],
        leaves[leaves.len() / 2],
        leaves[leaves.len() - 1],
        pristine.len() / page_size,
    ];
    for (n, page) in trials.into_iter().enumerate() {
        let db_path = tmp.path().join(format!("trial{n}.db"));
        let db_str = db_path.to_string_lossy().into_owned();
        fs::write(&db_path, &pristine).unwrap();
        corrupt_page(&db_path, &db_str, page);
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let reachable = (1..=400_i64)
            .filter(|key| {
                conn.query_row(
                    "SELECT id, polyline_blob FROM sections WHERE rowid = ?1",
                    [key],
                    |_| Ok(()),
                )
                .is_ok()
            })
            .count() as i64;
        drop(conn);
        let recovered = (0..20).any(|attempt| {
            if attempt > 0 {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            persistent_engine_init(db_str.clone())
        });
        assert!(recovered, "page {page}: init must start fresh");
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let kept: i64 = conn
            .query_row("SELECT COUNT(*) FROM sections", [], |r| r.get(0))
            .unwrap();
        assert!(
            kept >= reachable,
            "page {page}: kept {kept}, a keyed read reaches {reachable}"
        );
    }
}

fn rebuilds_in(db_path: &Path) -> Vec<veloqrs::persistence::library_rebuild::FfiLibraryRebuild> {
    let conn = rusqlite::Connection::open(db_path).unwrap();
    veloqrs::persistence::library_rebuild::rebuilds(&conn).unwrap()
}

/// Scenario: a release build replaces the library and the log line that says
/// why is out of reach.
///
/// Expected behaviour: the fresh file holds a record of each rebuild, with its
/// cause, the old file's version records and what the salvage carried. It
/// survives a second init, and the one-time report is still owed until taken.
#[test]
fn a_rebuild_keeps_its_cause_in_the_fresh_file() {
    use veloqrs::persistence::library_rebuild::FfiRebuildCause;
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let supported = veloqrs::persistence::SUPPORTED_SCHEMA_VERSION;

    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("header.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);
    let mut bytes = fs::read(&db_path).unwrap();
    bytes[..16].copy_from_slice(b"not a database!!");
    fs::write(&db_path, bytes).unwrap();
    let _ = fs::remove_file(format!("{db_str}-wal"));
    let _ = fs::remove_file(format!("{db_str}-shm"));
    take_quarantine_report();
    init_after_damage(&db_str);
    let kept = rebuilds_in(&db_path);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].cause, FfiRebuildCause::NoHeader);
    assert_eq!(kept[0].old_user_version, None);
    assert_eq!(kept[0].build, env!("CARGO_PKG_VERSION"));
    assert!(kept[0].quarantined_file.contains(".corrupt-"));

    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("migration.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute_batch(
        "DELETE FROM schema_migrations WHERE name = 'm20261223_110500_ride_upload_held.sql';
         PRAGMA user_version = 99;
         UPDATE schema_info SET value = '99' WHERE key = 'schema_version';",
    )
    .unwrap();
    drop(conn);
    take_quarantine_report();
    init_after_damage(&db_str);
    let kept = rebuilds_in(&db_path);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].cause, FfiRebuildCause::MigrationFailed);
    assert_eq!(
        (kept[0].old_schema_version, kept[0].old_user_version),
        (Some(99), Some(99))
    );
    let script = kept[0]
        .migration
        .as_deref()
        .expect("the failed script is named");
    assert!(script.contains("ride_upload_held"), "{script}");
    assert!(!kept[0].message.is_empty());
    assert!(kept[0].salvaged.rides_carried > 0);

    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("damaged.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);
    corrupt_table_pages(&db_path, &db_str, "activity_streams");
    let own = rusqlite::Connection::open(&db_path).unwrap();
    veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
    drop(own);
    take_quarantine_report();
    init_after_damage(&db_str);
    let kept = rebuilds_in(&db_path);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].cause, FfiRebuildCause::DamageFound);
    assert_eq!(kept[0].old_user_version, Some(supported));
    assert!(kept[0].salvaged.rides_carried > 0);
    veloqrs::persistence::library::carry::run_owed();

    assert!(persistent_engine_init(db_str.clone()));
    assert_eq!(
        rebuilds_in(&db_path).len(),
        1,
        "a second init keeps the record"
    );
    assert!(
        take_quarantine_report().is_some(),
        "the report is still owed"
    );
    assert!(take_quarantine_report().is_none(), "and told once");

    rusqlite::Connection::open(&db_path)
        .unwrap()
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
        .unwrap();
    corrupt_activities_pages(&db_path, &db_str);
    init_after_damage(&db_str);
    let kept = rebuilds_in(&db_path);
    assert_eq!(kept.len(), 2, "the earlier rebuild is carried across");
    assert_eq!(kept[1].cause, FfiRebuildCause::DamageFound);
}

/// Scenario: a healthy library is rebuilt only because a migration failed.
/// Expected behaviour: the report counts nothing unread and says nothing the
/// athlete owns was lost, whatever it kept.
#[test]
fn a_rebuild_of_a_healthy_library_reports_nothing_lost() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("healthy.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_file_and_synced_rides(&db_str);
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute_batch(
        "DELETE FROM schema_migrations WHERE name = 'm20261223_110500_ride_upload_held.sql';
         PRAGMA user_version = 99;
         UPDATE schema_info SET value = '99' WHERE key = 'schema_version';",
    )
    .unwrap();
    drop(conn);
    take_quarantine_report();
    init_after_damage(&db_str);

    let report = take_quarantine_report().expect("the rebuild is reported");
    assert!(report.rides_carried > 0);
    assert_eq!(
        (
            report.history_unread,
            report.pins_unread,
            report.sections_unread,
            report.intents_unread,
            report.recordings_unread,
            report.route_names_unread,
        ),
        (0, 0, 0, 0, 0, 0)
    );
    assert!(!report.anything_lost);
}

/// Scenario: one leaf page of `sections` is overwritten and the open
/// rebuilds the library.
/// Expected behaviour: the report counts the section rows it could not read
/// and says something the athlete owns was lost.
#[test]
fn a_rebuild_over_a_damaged_sections_page_reports_sections_lost() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("lost.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let line: Vec<GpsPoint> = (0..30)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    {
        let mut engine = PersistentEngine::new(&db_str).unwrap();
        for i in 0..200 {
            engine
                .create_section(CreateSectionParams {
                    sport_type: "Ride".to_string(),
                    polyline: line.clone(),
                    distance_meters: 1200.0,
                    name: Some(format!("Climb {i}")),
                    source_activity_id: None,
                    start_index: None,
                    end_index: None,
                })
                .unwrap();
        }
    }
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    }
    let leaves = child_pages(&db_path, "sections");
    assert!(leaves.len() > 3, "test premise: several leaves");
    corrupt_page(&db_path, &db_str, leaves[1]);

    take_quarantine_report();
    init_after_damage(&db_str);

    let report = take_quarantine_report().expect("the rebuild is reported");
    assert!(report.sections_unread > 0);
    assert!(report.sections > 0, "the readable sections are kept");
    assert!(report.anything_lost);
}

/// Scenario: one leaf page of a table the athlete's own rows live in is
/// overwritten and the open rebuilds the library, with every activity's
/// catalogue row still readable.
/// Expected behaviour: the report counts the rows it could not read in that
/// table and says something the athlete owns was lost, whichever table it was.
#[test]
fn a_rebuild_over_a_damaged_owned_table_reports_it_lost() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let line: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    let pad = "x".repeat(150);
    let cases: [(&str, usize, Box<dyn Fn(usize) -> String>); 3] = [
        (
            "activity_edits",
            300,
            Box::new(|i| {
                format!(
                    "INSERT INTO activity_edits (activity_id, name, description, edited_at) \
                     VALUES ('act-{i}', 'Renamed', '{pad}', 0)"
                )
            }),
        ),
        (
            "strength_session_sets",
            1200,
            Box::new(|i| {
                format!(
                    "INSERT INTO strength_session_sets (session_id, exercise_position, set_index, reps) \
                     VALUES ('session', {}, {}, 5)",
                    i / 10,
                    i % 10
                )
            }),
        ),
        (
            "ride_originals",
            300,
            Box::new(|i| {
                format!(
                    "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body, kept_at) \
                     VALUES ('act-{i}', 'files', 'fit', 2, x'00', zeroblob(600), 0)"
                )
            }),
        ),
    ];
    for (table, rows, insert) in cases {
        let tmp = TempDir::new().unwrap();
        let db_path = tmp.path().join("owned.db");
        let db_str = db_path.to_string_lossy().into_owned();
        {
            let mut engine = PersistentEngine::new(&db_str).unwrap();
            for i in 0..rows.min(300) {
                engine
                    .add_activity(format!("act-{i}"), line.clone(), "Ride".to_string())
                    .unwrap();
            }
        }
        {
            let conn = rusqlite::Connection::open(&db_path).unwrap();
            conn.execute_batch("BEGIN").unwrap();
            for i in 0..rows {
                conn.execute(&insert(i), []).unwrap();
            }
            conn.execute_batch("COMMIT").unwrap();
            let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
        }
        let leaves = child_pages(&db_path, table);
        assert!(
            leaves.len() > 3,
            "test premise: {table} spans several leaves"
        );
        corrupt_page(&db_path, &db_str, leaves[1]);

        take_quarantine_report();
        let own = rusqlite::Connection::open(&db_path).unwrap();
        let check =
            veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
        assert!(check.damaged, "{table}: test premise: the check finds it");
        drop(own);
        init_after_damage(&db_str);

        let report = take_quarantine_report().expect("the rebuild is reported");
        assert_eq!(report.rides_lost, 0, "{table}: every catalogue row is kept");
        assert!(report.anything_lost, "{table}: its unread rows are a loss");
    }
}

/// Scenario: one leaf page of the stored section shapes is overwritten and
/// the open rebuilds the library.
/// Expected behaviour: every shape that still reads is kept, since no detect
/// draws the history of a line again.
#[test]
fn a_rebuild_over_one_unreadable_geometry_row_keeps_the_others() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("shapes.db");
    let db_str = db_path.to_string_lossy().into_owned();
    drop(PersistentEngine::new(&db_str).unwrap());
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = OFF; BEGIN")
            .unwrap();
        for i in 0..300 {
            conn.execute(
                "INSERT INTO section_geometry (section_id, version, blob, point_count)
                 VALUES (?1, 1, zeroblob(600), 0)",
                [format!("shape-{i}")],
            )
            .unwrap();
        }
        conn.execute_batch("COMMIT").unwrap();
        let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    }
    let leaves = child_pages(&db_path, "section_geometry");
    assert!(leaves.len() > 3, "test premise: several leaves");
    corrupt_page(&db_path, &db_str, leaves[1]);
    corrupt_table_pages(&db_path, &db_str, "heatmap_hidden_activities");

    take_quarantine_report();
    init_after_damage(&db_str);

    take_quarantine_report().expect("the rebuild is reported");
    veloqrs::persistence::library::carry::run_owed();
    let kept: i64 = rusqlite::Connection::open(&db_path)
        .unwrap()
        .query_row("SELECT COUNT(*) FROM section_geometry", [], |r| r.get(0))
        .unwrap();
    assert!(kept > 150, "the readable shapes stay, got {kept}");
}

/// A library with one custom section, checkpointed so its rows sit in the main
/// file, and the log and shared memory gone.
fn library_with_a_custom_section(db_path: &Path, db_str: &str) {
    {
        let mut engine = PersistentEngine::new(db_str).unwrap();
        let line: Vec<GpsPoint> = (0..30)
            .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
            .collect();
        engine
            .create_section(CreateSectionParams {
                sport_type: "Ride".to_string(),
                polyline: line,
                distance_meters: 1200.0,
                name: Some("Climb".to_string()),
                source_activity_id: None,
                start_index: None,
                end_index: None,
            })
            .unwrap();
    }
    {
        let conn = rusqlite::Connection::open(db_path).unwrap();
        let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    }
    let _ = fs::remove_file(format!("{db_str}-wal"));
    let _ = fs::remove_file(format!("{db_str}-shm"));
}

/// Scenario: the first page of the library file is overwritten, so nothing in it
/// can be read at all, not even the schema.
/// Expected behaviour: the rebuild is reported as a loss, since a file that
/// cannot be read as a whole gives no counts to say what it held.
#[test]
fn a_rebuild_over_a_file_with_a_ruined_first_page_reports_a_loss() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("ruined.db");
    let db_str = db_path.to_string_lossy().into_owned();
    library_with_a_custom_section(&db_path, &db_str);
    let mut bytes = fs::read(&db_path).unwrap();
    for b in &mut bytes[..16] {
        *b = 0xFF;
    }
    fs::write(&db_path, bytes).unwrap();

    take_quarantine_report();
    init_after_damage(&db_str);

    let report = take_quarantine_report().expect("the rebuild is reported");
    assert!(report.anything_lost);
}

/// Scenario: the main file is cut to zero bytes while its log still holds frames.
/// Expected behaviour: the rebuild is reported as a loss. With no log the empty
/// file reads as a fresh install.
#[test]
fn a_rebuild_over_a_zero_byte_file_reports_a_loss() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("empty.db");
    let db_str = db_path.to_string_lossy().into_owned();
    library_with_a_custom_section(&db_path, &db_str);
    fs::write(&db_path, b"").unwrap();
    fs::write(format!("{db_str}-wal"), vec![0x37u8; 4096]).unwrap();

    take_quarantine_report();
    init_after_damage(&db_str);

    let report = take_quarantine_report().expect("the rebuild is reported");
    assert!(report.anything_lost);
}

/// The rowids of the cells on one table leaf page, read from the file.
fn leaf_rowids(db_path: &Path, page_number: usize) -> Vec<i64> {
    fn varint(bytes: &[u8], at: &mut usize) -> u64 {
        let mut value = 0u64;
        for i in 0..9 {
            let byte = bytes[*at];
            *at += 1;
            if i == 8 {
                return (value << 8) | u64::from(byte);
            }
            value = (value << 7) | u64::from(byte & 0x7F);
            if byte & 0x80 == 0 {
                break;
            }
        }
        value
    }
    let conn = rusqlite::Connection::open(db_path).unwrap();
    let page_size: usize = conn
        .query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))
        .unwrap() as usize;
    drop(conn);
    let bytes = fs::read(db_path).unwrap();
    let page = &bytes[(page_number - 1) * page_size..page_number * page_size];
    assert_eq!(page[0], 0x0D, "test premise: a table leaf page");
    let cells = u16::from_be_bytes([page[3], page[4]]) as usize;
    (0..cells)
        .map(|i| {
            let mut at = u16::from_be_bytes([page[8 + 2 * i], page[9 + 2 * i]]) as usize;
            let _payload = varint(page, &mut at);
            varint(page, &mut at) as i64
        })
        .collect()
}

/// A library at this build's version holding `count` activities intervals.icu
/// serves, each with a body, a track and three series, and one section the
/// athlete drew.
fn seed_synced_library(db_str: &str, count: usize) -> Vec<String> {
    let line: Vec<GpsPoint> = (0..30)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect();
    let ids: Vec<String> = (0..count).map(|i| format!("i{}", 7000 + i)).collect();
    {
        let mut engine = PersistentEngine::new(db_str).unwrap();
        for id in &ids {
            engine
                .add_activity(id.clone(), line.clone(), "Ride".to_string())
                .unwrap();
        }
        engine
            .create_section(CreateSectionParams {
                sport_type: "Ride".to_string(),
                polyline: line.clone(),
                distance_meters: 1200.0,
                name: Some("Bakery climb".to_string()),
                source_activity_id: None,
                start_index: None,
                end_index: None,
            })
            .unwrap();
    }
    let conn = rusqlite::Connection::open(db_str).unwrap();
    for (n, id) in ids.iter().enumerate() {
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 1700000000, ?2)",
            [
                id,
                &format!(
                    "{{\"name\":\"Morning loop {n}\",\"notes\":\"{}\"}}",
                    "x".repeat(200)
                ),
            ],
        )
        .unwrap();
        for (k, kind) in ["watts", "heartrate", "cadence"].iter().enumerate() {
            let data: Vec<u8> = (0..300)
                .map(|i| ((n * 7 + k * 13 + i) % 251) as u8)
                .collect();
            conn.execute(
                "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
                 VALUES (?1, ?2, ?3, 300)",
                rusqlite::params![id, kind, data],
            )
            .unwrap();
        }
    }
    // Names long enough that the catalogue spans several leaf pages.
    conn.execute(
        "UPDATE activities SET name = 'Morning loop ' || id || replace(hex(zeroblob(150)), '0', ' ')",
        [],
    )
    .unwrap();
    crate::fixture_support::hold_synced_rows_for_intervals(&conn);
    let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    ids
}

/// Scenario: a library at this build's version holds 50 synced activities,
/// each with a body, a track and three series, and one section the athlete
/// drew. One leaf page of `activity_streams` is overwritten and the scheduled
/// check marks the library damaged.
/// Expected behaviour: the open returns on the athlete's records before the
/// catalogue is copied, and the copy runs after it as its own job. Once the
/// job ends the rebuild has carried every row it can read. The list holds all
/// 50, every series off the lost page reads back equal, and the series queue
/// owes exactly the activities that had a series on that page.
#[test]
fn a_rebuild_at_this_version_carries_every_readable_row() {
    use std::collections::{BTreeMap, BTreeSet};
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("whole.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let ids = seed_synced_library(&db_str, 50);
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let series_of = |conn: &rusqlite::Connection| -> BTreeMap<(String, String), Vec<u8>> {
        conn.prepare("SELECT activity_id, kind, data FROM activity_streams")
            .unwrap()
            .query_map([], |r| Ok(((r.get(0)?, r.get(1)?), r.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    let before = series_of(&conn);
    let owner_of: BTreeMap<i64, String> = conn
        .prepare("SELECT rowid, activity_id FROM activity_streams")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    drop(conn);

    let leaves = child_pages(&db_path, "activity_streams");
    assert!(
        leaves.len() > 3,
        "test premise: the series span several leaves"
    );
    let damaged: BTreeSet<String> = leaf_rowids(&db_path, leaves[1])
        .iter()
        .map(|rowid| owner_of[rowid].clone())
        .collect();
    assert!(!damaged.is_empty());
    corrupt_page(&db_path, &db_str, leaves[1]);
    let own = rusqlite::Connection::open(&db_path).unwrap();
    let check =
        veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
    assert!(check.damaged, "test premise: the check finds the damage");
    drop(own);

    take_quarantine_report();
    let copied_before = veloqrs::persistence::library::carry::rows_copied();
    init_after_damage(&db_str);
    assert!(
        !quarantine_files(tmp.path()).is_empty(),
        "the file is rebuilt"
    );
    assert_eq!(
        veloqrs::persistence::library::carry::rows_copied(),
        copied_before,
        "the open returns before the catalogue is copied"
    );
    let drawn_at_open: i64 = rusqlite::Connection::open(&db_path)
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE name = 'Bakery climb'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(drawn_at_open, 1, "the athlete's section is there at open");

    veloqrs::persistence::library::carry::run_owed();
    assert!(
        veloqrs::persistence::library::carry::rows_copied() > copied_before,
        "the job copies the catalogue"
    );

    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    let listed: BTreeSet<String> = fresh
        .prepare("SELECT id FROM activities")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        listed,
        ids.iter().cloned().collect(),
        "the list holds all 50"
    );
    let after = series_of(&fresh);
    for ((id, kind), data) in &before {
        if damaged.contains(id) {
            assert!(
                !after.contains_key(&(id.clone(), kind.clone())),
                "{id} lost a series, so it holds none until the fetch"
            );
        } else {
            assert_eq!(
                after.get(&(id.clone(), kind.clone())),
                Some(data),
                "{id} {kind} reads back equal"
            );
        }
    }
    let drawn: i64 = fresh
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE name = 'Bakery climb'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(drawn, 1, "the athlete's section comes across");
    drop(fresh);

    with_persistent_engine(|engine| {
        let owed: BTreeSet<String> = engine
            .activities_missing_streams(3)
            .unwrap()
            .into_iter()
            .map(|gap| gap.activity_id)
            .collect();
        assert_eq!(
            owed, damaged,
            "only the activities with a series on the lost page are fetched again"
        );
        for id in &ids {
            assert!(engine.get_gps_track(id).is_some(), "{id} keeps its track");
        }
    })
    .expect("the engine is open");
}

/// Scenario: a library at this build's version loses one leaf page, of the
/// catalogue, the tracks or the bodies, and the check marks it damaged.
/// Expected behaviour: an activity with no row on the lost page comes across
/// whole. One whose catalogue row was lost keeps nothing a sync gives, so the
/// sync stocks it again from the start. One that lost its track or body keeps
/// every other row.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rebuild_at_this_version_loses_only_the_rows_on_the_lost_page() {
    use std::collections::{BTreeMap, BTreeSet};
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    const HELD: [&str; 4] = [
        "activities",
        "gps_tracks",
        "activity_bodies",
        "activity_streams",
    ];
    let rows_of = |conn: &rusqlite::Connection, id: &str| -> Vec<i64> {
        HELD.iter().map(|table| rows_for(conn, table, id)).collect()
    };
    for lost_table in ["activities", "gps_tracks", "activity_bodies"] {
        let tmp = TempDir::new().unwrap();
        let db_path = tmp.path().join("leaf.db");
        let db_str = db_path.to_string_lossy().into_owned();
        let ids = seed_synced_library(&db_str, 120);
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let key = if lost_table == "activities" {
            "id"
        } else {
            "activity_id"
        };
        let owner_of: BTreeMap<i64, String> = conn
            .prepare(&format!("SELECT rowid, {key} FROM {lost_table}"))
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        let before: BTreeMap<String, Vec<i64>> = ids
            .iter()
            .map(|id| (id.clone(), rows_of(&conn, id)))
            .collect();
        drop(conn);

        let leaves = child_pages(&db_path, lost_table);
        assert!(
            leaves.len() > 2,
            "test premise: {lost_table} spans several leaves"
        );
        let damaged: BTreeSet<String> = leaf_rowids(&db_path, leaves[1])
            .iter()
            .map(|rowid| owner_of[rowid].clone())
            .collect();
        assert!(!damaged.is_empty());
        corrupt_page(&db_path, &db_str, leaves[1]);
        let own = rusqlite::Connection::open(&db_path).unwrap();
        let check =
            veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
        assert!(check.damaged, "test premise: the check finds the damage");
        drop(own);
        take_quarantine_report();
        init_after_damage(&db_str);
        veloqrs::persistence::library::carry::run_owed();

        let fresh = rusqlite::Connection::open(&db_path).unwrap();
        for id in &ids {
            let after = rows_of(&fresh, id);
            let expected: Vec<i64> = if !damaged.contains(id) {
                before[id].clone()
            } else if lost_table == "activities" {
                vec![0; HELD.len()]
            } else {
                HELD.iter()
                    .zip(&before[id])
                    .map(|(table, n)| if *table == lost_table { 0 } else { *n })
                    .collect()
            };
            assert_eq!(
                after, expected,
                "{lost_table} lost a page: {id} holds {HELD:?} rows {after:?}"
            );
        }
    }
}

/// Scenario: an athlete read two thousand days of a watch export into the
/// library, and one page of the table that holds them is lost.
/// Expected behaviour: the rebuild keeps every day it could read. No sync
/// refills a day from a file, so a table emptied for its sync would lose them
/// for good. The report counts the days the lost page took, since the athlete
/// cannot get them back by syncing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rebuild_keeps_the_file_days_it_read_around_a_lost_page() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("days.db");
    let db_str = db_path.to_string_lossy().into_owned();
    drop(PersistentEngine::new(&db_str).unwrap());
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    const DAYS: i64 = 2000;
    conn.execute(
        "WITH RECURSIVE d(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM d WHERE n < ?1 - 1)
         INSERT INTO wellness_upstream (date, source, hrv, hrv_method, resting_hr, sleep_secs)
         SELECT date('2010-01-01', '+' || n || ' days'), 'files', 50 + n % 20,
                'rmssd-' || n, 48, 25000 FROM d",
        [DAYS],
    )
    .unwrap();
    let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    drop(conn);
    let leaves = child_pages(&db_path, "wellness_upstream");
    assert!(
        leaves.len() > 2,
        "test premise: the days span several leaves"
    );
    corrupt_page(&db_path, &db_str, leaves[1]);
    let own = rusqlite::Connection::open(&db_path).unwrap();
    let check =
        veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
    assert!(check.damaged, "test premise: the check finds the damage");
    drop(own);
    take_quarantine_report();
    init_after_damage(&db_str);
    veloqrs::persistence::library::carry::run_owed();

    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    let held: i64 = fresh
        .query_row("SELECT COUNT(*) FROM wellness_upstream", [], |r| r.get(0))
        .unwrap();
    let per_leaf = DAYS / leaves.len() as i64 + 1;
    assert!(
        held < DAYS,
        "test premise: the rows on the lost page are gone"
    );
    assert!(
        held >= DAYS - 2 * per_leaf,
        "{held} of {DAYS} days held: only the days on the lost page may be lost"
    );
    for day in ["2010-01-01", "2015-06-23"] {
        let got: i64 = fresh
            .query_row(
                "SELECT COUNT(*) FROM wellness_upstream WHERE date = ?1 AND source = 'files'",
                [day],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(got, 1, "{day} was read and must be held");
    }
    let report = &rebuilds_in(&db_path)[0].salvaged;
    assert!(
        report.unrefillable_unread > 0,
        "the days on the lost page are counted as unread"
    );
    assert!(report.anything_lost, "the lost file days are a loss");
}

/// Scenario: a library of rides read from files loses one page of the tracks.
/// Each ride's original is kept and no source sends the ride again.
/// Expected behaviour: each ride whose track sat on the lost page owes its
/// track, marked as lost in a rebuild, so the repair reads the original. A
/// ride whose track was on another page owes nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rebuild_owes_the_track_of_a_file_ride_that_lost_its_page() {
    use std::collections::{BTreeMap, BTreeSet};
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("tracks.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let ids = seed_synced_library(&db_str, 120);
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute("DELETE FROM ride_sources", []).unwrap();
    for id in &ids {
        let digest = format!("{id:0>64}");
        conn.execute(
            "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body, kept_at)
             VALUES (?1, 'files', 'fit', 2, x'00', x'0102', 0)",
            [id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
             VALUES (?1, 'files', ?2, 0)",
            [id, &digest],
        )
        .unwrap();
    }
    let owner_of: BTreeMap<i64, String> = conn
        .prepare("SELECT rowid, activity_id FROM gps_tracks")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    drop(conn);
    let leaves = child_pages(&db_path, "gps_tracks");
    assert!(
        leaves.len() > 2,
        "test premise: the tracks span several leaves"
    );
    let damaged: BTreeSet<String> = leaf_rowids(&db_path, leaves[1])
        .iter()
        .map(|rowid| owner_of[rowid].clone())
        .collect();
    assert!(!damaged.is_empty());
    corrupt_page(&db_path, &db_str, leaves[1]);
    let own = rusqlite::Connection::open(&db_path).unwrap();
    let check =
        veloqrs::persistence::library_check::run_check(&own, &db_str).expect("the check runs");
    assert!(check.damaged, "test premise: the check finds the damage");
    drop(own);
    take_quarantine_report();
    init_after_damage(&db_str);
    veloqrs::persistence::library::carry::run_owed();

    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    for id in &ids {
        let track = rows_for(&fresh, "gps_tracks", id);
        let owed: Vec<(String, i64)> = fresh
            .prepare("SELECT part, rebuilt FROM stored_part_repairs WHERE activity_id = ?1")
            .unwrap()
            .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        if damaged.contains(id) {
            assert_eq!(track, 0, "{id} lost its track");
            assert_eq!(
                owed,
                vec![("track".to_string(), 1)],
                "{id} owes its track, marked as lost in a rebuild"
            );
        } else {
            assert_eq!(track, 1, "{id} keeps its track");
            assert!(owed.is_empty(), "{id} owes nothing: {owed:?}");
        }
    }
}

/// A readable library holding a recording and a route name, at `path`.
fn seed_owned_rows(path: &Path, recording: &str, route_name: &str) {
    drop(PersistentEngine::new(&path.to_string_lossy()).unwrap());
    let conn = rusqlite::Connection::open(path).unwrap();
    conn.execute(
        "INSERT INTO recordings (id, fit_path, activity_type, name, start_time,
         duration_seconds, distance_meters, created_at)
         VALUES (?1, 'kept.fit', 'Ride', 'Morning', 1, 60, 1000, 1)",
        [recording],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO route_names (route_id, custom_name) VALUES ('route-1', ?1)",
        [route_name],
    )
    .unwrap();
    let _ = conn.pragma_update(None, "wal_checkpoint", "TRUNCATE");
}

/// Scenario: a rebuild is stopped part way. The damaged file has been moved
/// aside and a fresh one made, and the process died before the salvage ended,
/// so the fresh file holds none of the athlete's rows and carries the debt the
/// rebuild wrote with it.
///
/// Expected behaviour: the next open reads the quarantined file again, the
/// rows are there and the rebuild is reported.
#[test]
fn a_rebuild_stopped_part_way_finishes_at_the_next_open() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();
    let quarantined = format!("{db_str}.corrupt-1700000000");
    seed_owned_rows(Path::new(&quarantined), "kept", "Home climb");
    drop(PersistentEngine::new(&db_str).unwrap());
    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    let owed = serde_json::json!({
        "file": quarantined,
        "cause": "open_failed",
        "sqlite_code": null,
        "message": "",
        "migration": null,
    });
    fresh
        .execute(
            "INSERT INTO schema_info (key, value) VALUES ('salvage_owed', ?1)",
            [owed.to_string()],
        )
        .unwrap();
    drop(fresh);
    take_quarantine_report();

    assert!(persistent_engine_init(db_str.clone()));

    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    let count = |table: &str| -> i64 {
        fresh
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap()
    };
    assert_eq!(count("recordings"), 1, "the recording must come across");
    assert_eq!(count("route_names"), 1, "the route name must come across");
    assert_eq!(count("library_rebuilds"), 1);
    let owed: Option<String> = fresh
        .query_row(
            "SELECT value FROM schema_info WHERE key = 'salvage_owed'",
            [],
            |row| row.get(0),
        )
        .ok();
    assert!(owed.is_none(), "the debt ends with the rebuild's row");
    let report = take_quarantine_report().expect("a report is owed");
    assert_eq!(report.recordings, 1);
    assert_eq!(report.route_names, 1);
}

/// A debt whose quarantined file is gone is dropped and the library opens.
#[test]
fn a_salvage_owed_from_a_missing_file_is_dropped() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();
    drop(PersistentEngine::new(&db_str).unwrap());
    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    let owed = serde_json::json!({
        "file": format!("{db_str}.corrupt-1"),
        "cause": "open_failed",
        "sqlite_code": null,
        "message": "",
        "migration": null,
    });
    fresh
        .execute(
            "INSERT INTO schema_info (key, value) VALUES ('salvage_owed', ?1)",
            [owed.to_string()],
        )
        .unwrap();
    drop(fresh);

    assert!(persistent_engine_init(db_str));

    let fresh = rusqlite::Connection::open(&db_path).unwrap();
    let left: i64 = fresh
        .query_row(
            "SELECT COUNT(*) FROM schema_info WHERE key = 'salvage_owed'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(left, 0);
}

/// Scenario: the library was moved aside and the process died before the
/// fresh file was made, so no `routes.db` exists beside the generations.
///
/// Expected behaviour: the open puts back the generation just made, the
/// newest, and not the oldest one the prune keeps, and reads its rows.
#[test]
fn a_library_moved_aside_with_no_fresh_file_is_put_back() {
    let _serial_state = crate::serial_state();
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("routes.db");
    let db_str = db_path.to_string_lossy().into_owned();
    seed_owned_rows(
        Path::new(&format!("{db_str}.corrupt-1700000000")),
        "older",
        "Older name",
    );
    seed_owned_rows(
        Path::new(&format!("{db_str}.corrupt-1700000500")),
        "newer",
        "Newer name",
    );
    assert!(!db_path.exists());

    assert!(persistent_engine_init(db_str.clone()));

    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let names: Vec<String> = conn
        .prepare("SELECT custom_name FROM route_names")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .flatten()
        .collect();
    assert_eq!(names, vec!["Newer name".to_string()]);
    assert!(
        Path::new(&format!("{db_str}.corrupt-1700000000")).exists(),
        "the older generation stays"
    );
}
