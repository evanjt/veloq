//! Scenario: a library from before background Garmin checks kept a record is
//! opened by this build: once from the schema the 0.3.x releases shipped, and
//! once from each later release's own library holding a push run.
//!
//! Expected behaviour: the upgrade leaves an empty checks table and every push
//! run as it was.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn runs(conn: &Connection) -> Vec<(String, String)> {
    let mut stmt = conn
        .prepare("SELECT activity_id, outcome FROM push_runs ORDER BY id")
        .unwrap();
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn upgraded(path: &Path, before: &[(String, String)], from: &str) {
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        row_count(&conn, "garmin_checks"),
        Some(0),
        "an upgrade from {from} starts with no checks"
    );
    assert_eq!(
        runs(&conn),
        before,
        "an upgrade from {from} keeps every push run"
    );
}

#[test]
fn an_upgrade_from_the_released_schema_starts_with_no_checks() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seeded = seed_at_version(&path, 12);
    assert!(!tables_at(&seeded).contains(&"garmin_checks".to_string()));
    drop(seeded);

    upgraded(&path, &[], "v12");
}

#[test]
fn an_upgrade_from_each_release_library_keeps_its_runs_and_starts_with_no_checks() {
    let _serial = super::serial_state();
    let libraries: Vec<_> = RELEASES
        .iter()
        .filter_map(|release| release.library.map(|sql| (release, sql)))
        .collect();
    assert!(
        !libraries.is_empty(),
        "no release carries a library fixture"
    );
    for (release, sql) in libraries {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let conn = Connection::open(&path).unwrap();
        replay_library(&conn, sql);
        assert!(!tables_at(&conn).contains(&"garmin_checks".to_string()));
        conn.execute(
            "INSERT INTO push_runs (ts, activity_id, outcome) VALUES (100, 'a1', 'posted')",
            [],
        )
        .unwrap();
        let before = runs(&conn);
        drop(conn);

        upgraded(&path, &before, release.name);
    }
}
