//! Scenario: a library from the newest release, and one from the schema before
//! the table arrived, holding a watch session's sets, is opened by this build.
//!
//! Expected behaviour: the upgrade keeps every set as the watch wrote it and
//! leaves the corrections empty, and a correction made afterwards is still on
//! the set when the library is opened again.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::fit::FitExerciseSet;

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
        row.get(0)
    })
    .expect(table)
}

fn reopen(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    engine
}

fn set_of(order: u32) -> FitExerciseSet {
    FitExerciseSet {
        set_order: order,
        exercise_category: 4,
        exercise_name: Some(2),
        set_type: 0,
        repetitions: Some(8),
        weight_kg: Some(40.0),
        duration_secs: None,
        start_time: None,
        corrected_from: None,
        side: None,
    }
}

fn upgrade_and_correct(path: &Path) {
    let before = {
        let conn = Connection::open(path).unwrap();
        assert!(!tables_at(&conn).contains(&"exercise_set_corrections".to_string()));
        count(&conn, "exercise_sets")
    };

    let engine = reopen(path);
    {
        let conn = Connection::open(path).unwrap();
        assert_eq!(user_version(&conn), latest_version());
        assert_eq!(count(&conn, "exercise_set_corrections"), 0);
        assert_eq!(count(&conn, "exercise_sets"), before);
    }
    engine
        .store_exercise_sets("watch-session", &[set_of(0), set_of(1)])
        .unwrap();
    drop(engine);

    let conn = Connection::open(path).unwrap();
    conn.execute(
        "INSERT INTO exercise_set_corrections
             (activity_id, set_order, from_category, from_name,
              exercise_category, exercise_name, corrected_at)
         VALUES ('watch-session', 1, 4, 2, 9, 3, 0)",
        [],
    )
    .unwrap();
    drop(conn);

    let engine = reopen(path);
    engine
        .store_exercise_sets("watch-session", &[set_of(0), set_of(1)])
        .unwrap();
    let read = engine.get_exercise_sets("watch-session").unwrap();
    assert_eq!(read[0].exercise_category, 4);
    assert_eq!(read[1].exercise_category, 9);
    assert_eq!(read[1].corrected_from, Some((4, Some(2))));
}

#[test]
fn an_upgrade_from_the_newest_release_library_keeps_every_set_and_starts_with_no_corrections() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    Connection::open(&path)
        .unwrap()
        .execute_batch(latest_release().library.expect("a library fixture"))
        .unwrap();

    upgrade_and_correct(&path);
}

#[test]
fn an_upgrade_from_the_schema_before_the_table_keeps_every_set() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, 105));

    upgrade_and_correct(&path);
}
