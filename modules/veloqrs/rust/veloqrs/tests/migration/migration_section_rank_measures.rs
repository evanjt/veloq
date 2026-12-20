//! Scenario: a library from before ranking kept its track measures is opened
//! by this build: once from the schema the 0.3.x releases shipped, and once
//! from each later release's own library, then ranked.
//!
//! Expected behaviour: the upgrade leaves an empty measures table and every
//! section as it was, and the first ranking after it runs and stores measures
//! only for sections the library holds.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn section_ids(conn: &Connection) -> Vec<String> {
    let mut stmt = conn.prepare("SELECT id FROM sections ORDER BY id").unwrap();
    stmt.query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn upgraded_and_ranked(path: &Path, before: &[String], from: &str) {
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        row_count(&conn, "section_rank_measures"),
        Some(0),
        "an upgrade from {from} starts with no measures"
    );
    assert_eq!(
        section_ids(&conn),
        before,
        "an upgrade from {from} keeps every section"
    );
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("reopen");
    engine.load().expect("load");
    engine
        .rank_catalogue_for_test()
        .unwrap_or_else(|e| panic!("ranking a library upgraded from {from}: {e}"));
    let conn = Connection::open(path).unwrap();
    let orphans: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM section_rank_measures
             WHERE section_id NOT IN (SELECT id FROM sections)",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        orphans, 0,
        "a ranking after {from} measured a section it lacks"
    );
}

#[test]
fn an_upgrade_from_the_released_schema_starts_with_no_measures() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seeded = seed_at_version(&path, 12);
    assert!(!tables_at(&seeded).contains(&"section_rank_measures".to_string()));
    drop(seeded);

    upgraded_and_ranked(&path, &[], "v12");
}

#[test]
fn an_upgrade_from_each_release_library_keeps_its_sections_and_ranks() {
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
        assert!(!tables_at(&conn).contains(&"section_rank_measures".to_string()));
        let before = section_ids(&conn);
        drop(conn);

        upgraded_and_ranked(&path, &before, release.name);
    }
}
