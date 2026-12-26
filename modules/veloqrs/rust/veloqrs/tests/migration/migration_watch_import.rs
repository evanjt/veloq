//! Scenario: a library is opened by the build that adds the watch as an import
//! origin, which rebuilds the import runs and their entries: once from each
//! shipped release's library, and once from the schema just before the
//! rebuild with runs, entries and read files in it.
//!
//! Expected behaviour: every activity, run, entry and read file is kept with
//! every value, a removed run's id is never handed out again, an import from
//! the watch can be written, and the library starts remembering no watch file.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::import_runs::{self, Origin};

const IMPORT_TABLES: [&str; 3] = ["import_runs", "import_entries", "import_seen"];

fn open(path: &Path) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
}

fn every_row(conn: &Connection, tables: &[&str]) -> Vec<Vec<Vec<String>>> {
    tables
        .iter()
        .map(|table| rows_of(conn, table, &columns_of(conn, table)))
        .collect()
}

/// Every activity's key, from each table that holds one. Other columns are
/// left out: migrations in the chain since rewrite some of them on purpose.
fn activity_keys(conn: &Connection) -> Vec<Vec<String>> {
    let mut keys = rows_of(conn, "activities", &["id".to_string()]);
    if tables_at(conn).contains(&"activity_bodies".to_string()) {
        keys.extend(rows_of(
            conn,
            "activity_bodies",
            &["activity_id".to_string()],
        ));
    }
    keys
}

fn a_watch_run_opens(conn: &Connection, from: &str) -> i64 {
    import_runs::open_scan(
        conn,
        Origin::Watch,
        Some("Trail watch"),
        "/staged/watch",
        "c0ffee",
        1_800_000_000,
    )
    .unwrap_or_else(|e| panic!("a watch run opens after an upgrade from {from}: {e}"))
}

#[test]
fn an_upgrade_from_each_release_keeps_every_activity_and_takes_a_watch_import() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let before = match release.library {
            Some(sql) => {
                let conn = Connection::open(&path).unwrap();
                replay_library(&conn, sql);
                let keys = activity_keys(&conn);
                assert!(!keys.is_empty(), "{} holds rides", release.name);
                keys
            }
            None => {
                let seed = seed_at_version(&path, release.user_version);
                activity_keys(&seed)
            }
        };

        open(&path);

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        assert_eq!(
            activity_keys(&conn),
            before,
            "an upgrade from {} keeps every activity",
            release.name
        );
        assert_eq!(row_count(&conn, "watch_files"), Some(0));
        let run_id = a_watch_run_opens(&conn, release.name);
        let run = import_runs::run(&conn, run_id).unwrap().expect("the run");
        assert_eq!(run.origin, "watch");
    }
}

#[test]
fn the_rebuild_keeps_every_import_row_and_never_reuses_a_removed_run_id() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261226_001500_watch_import.sql"
        )),
    );
    seed.execute_batch(
        "PRAGMA foreign_keys = ON;
         INSERT INTO import_runs
             (id, origin, label, folder_id, collection_digest, state, halt_reason,
              total_entries, next_entry, stored, ambiguous, linked, held, not_activity,
              unsupported, unreadable, started_at, scanned_at, confirmed_at, ended_at, path,
              wellness_days, walk_starts, attempt_entry, attempts, wellness_found,
              wellness_unread, copies)
         VALUES
             (3, 'folder', 'Rides', 'tree-1', 'feed03', 'done', NULL, 4, 4, 2, 0, 1, 1, 0,
              0, 0, 1700000000, 1700000010, 1700000020, 1700000030, '/rides', 12, 0, NULL, 0,
              12, 0, 1),
             (7, 'computer', NULL, NULL, 'feed07', 'stopped', 'interrupted', NULL, 2, 1, 0,
              0, 0, 0, 0, 1, 1700000100, NULL, NULL, NULL, '/sent', 0, 2, 1, 1, 0, 1, 0),
             (9, 'picker', 'export.zip', NULL, 'feed09', 'previewed', NULL, 2, 2, 0, 0, 0,
              0, 0, 0, 0, 1700000200, 1700000210, NULL, NULL, '/export.zip', 0, 0, NULL, 0,
              0, 0, 0);
         INSERT INTO import_entries
             (run_id, idx, path, size, sha256, outcome, reason, class, activity_id,
              start_utc, sport, adds, start_local, elapsed_s, distance_m, rivals,
              listed_name, reason_kind, copy_of)
         VALUES
             (3, 0, 'a.fit', 2048, 'aa', 'stored', NULL, 'new', 'src-file-aa', 1700000000,
              'Ride', NULL, 1700007200, 3600, 30000.5, NULL, 'Morning ride', NULL, NULL),
             (3, 1, 'b.fit', 2048, 'aa', NULL, NULL, 'new', NULL, NULL, NULL, NULL, NULL,
              NULL, NULL, NULL, NULL, NULL, 0),
             (7, 0, 'c.fit', 99, 'cc', 'unreadable', 'did not decode', 'unreadable', NULL,
              NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'did_not_decode', NULL),
             (9, 1, 'd.fit', 512, 'dd', NULL, NULL, 'enhances', 'i42', 1700003600, 'Run',
              'track,series', 1700010800, 1200, 4000.0, 'i43,i44', NULL, NULL, NULL);
         INSERT INTO import_seen (sha256, outcome, activity_id, run_id, seen_at)
         VALUES ('aa', 'stored', 'src-file-aa', 3, 1700000030);
         DELETE FROM import_runs WHERE id = 9;
         INSERT INTO import_runs (id, origin, collection_digest, state, started_at)
         VALUES (12, 'share', 'feed12', 'done', 1700000300);
         DELETE FROM import_runs WHERE id = 12;",
    )
    .unwrap();
    let before = every_row(&seed, &IMPORT_TABLES);
    assert_eq!(before[1].len(), 3, "a removed run takes its entries");
    drop(seed);

    open(&path);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        every_row(&conn, &IMPORT_TABLES),
        before,
        "every run, entry and read file is kept"
    );
    let next = a_watch_run_opens(&conn, "the schema before the rebuild");
    assert!(
        next > 12,
        "a removed run's id is not handed out again: {next}"
    );
    conn.execute_batch("PRAGMA foreign_keys = ON; DELETE FROM import_runs WHERE id = 3;")
        .unwrap();
    assert_eq!(
        row_count(&conn, "import_entries"),
        Some(1),
        "a removed run still takes its entries"
    );
}
