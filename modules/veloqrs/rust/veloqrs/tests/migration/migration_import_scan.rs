//! Scenario: a library holding an import that was running when the app was
//! updated, from the schema just before an import was scanned first, is opened
//! by this build.
//!
//! Expected behaviour: the run, its entries and the files it read are kept as
//! they were, the entries carry no class, and the same collection still goes
//! on from the entry the run reached. The run names no files, so a launch does
//! not take it up until the collection is picked again.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::import_runs::{self, Origin, RunState};

#[test]
fn a_running_import_is_kept_and_goes_on_after_the_upgrade() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261209_040142_import_scan.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO import_runs
             (id, origin, collection_digest, state, next_entry, stored, held, started_at)
         VALUES (4, 'picker', 'feed01', 'running', 2, 1, 1, 1700000000);
         INSERT INTO import_entries (run_id, idx, path, size, sha256, outcome)
         VALUES (4, 0, 'a.fit', 10, 'aa', 'stored'), (4, 1, 'b.fit', 12, 'bb', 'held');
         INSERT INTO import_seen (sha256, outcome, activity_id, seen_at)
         VALUES ('aa', 'stored', 'src-file-aa', 1700000000);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let run = import_runs::run(&conn, 4)
        .unwrap()
        .expect("the run is kept");
    assert_eq!(run.state, RunState::Running);
    assert_eq!(
        (run.next_entry, run.counts.stored, run.counts.held),
        (2, 1, 1)
    );
    let entries: Vec<(String, Option<String>, Option<String>)> = conn
        .prepare("SELECT path, outcome, class FROM import_entries WHERE run_id = 4 ORDER BY idx")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        entries,
        [
            ("a.fit".to_string(), Some("stored".to_string()), None),
            ("b.fit".to_string(), Some("held".to_string()), None),
        ]
    );
    assert!(import_runs::seen(&conn, "aa").unwrap().is_some());
    assert_eq!(run.path, None);
    assert_eq!(
        import_runs::left_running(&conn).unwrap(),
        None,
        "a run that never kept where its files sit is not taken up at launch"
    );
    let (id, next) = import_runs::open_run(
        &conn,
        Origin::Picker,
        None,
        "feed01",
        "/collection",
        1_700_000_100,
    )
    .unwrap();
    assert_eq!((id, next), (4, 2), "the same collection goes on there");
    let (taken, origin) = import_runs::left_running(&conn)
        .unwrap()
        .expect("picked again, the run names its files");
    assert_eq!(
        (taken.id, taken.path.as_deref(), origin),
        (4, Some("/collection"), Origin::Picker)
    );
}
