//! Scenario: a library from before Veloq kept what each watch confirmed is opened by this build:
//! once from the schema the 0.3.x releases shipped, and once from each later release's own
//! library. A watch then confirms a setting, and the athlete signs out.
//!
//! Expected behaviour: the upgrade leaves an empty table of what each watch confirmed, every
//! section the release kept is still there, and a sign-out leaves no setting a watch confirmed.

use super::migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn sections(conn: &Connection) -> Vec<String> {
    let mut stmt = conn.prepare("SELECT id FROM sections ORDER BY id").unwrap();
    stmt.query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn upgraded(path: &Path, before: &[String], from: &str) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate");

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        row_count(&conn, "watch_settings"),
        Some(0),
        "an upgrade from {from} starts with no watch confirming anything"
    );
    assert_eq!(
        sections(&conn),
        before,
        "an upgrade from {from} keeps every section"
    );
    conn.execute(
        "INSERT INTO watch_settings (watch_id, key, held_value, held_at)
         VALUES ('watch-a', 'buzz_rest', 0, 1800000000)",
        [],
    )
    .unwrap();

    engine.clear().expect("sign out");
    assert_eq!(
        row_count(&conn, "watch_settings"),
        Some(0),
        "a sign-out after an upgrade from {from} leaves no setting a watch confirmed"
    );
}

#[test]
fn an_upgrade_from_the_released_schema_starts_with_no_confirmed_watch_settings() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seeded = seed_at_version(&path, 12);
    assert!(!tables_at(&seeded).contains(&"watch_settings".to_string()));
    drop(seeded);

    upgraded(&path, &[], "v12");
}

#[test]
fn an_upgrade_from_each_release_library_keeps_its_sections_and_starts_with_no_confirmed_watch_settings()
 {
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
        assert!(!tables_at(&conn).contains(&"watch_settings".to_string()));
        let before = sections(&conn);
        drop(conn);

        upgraded(&path, &before, release.name);
    }
}
