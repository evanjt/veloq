//! Scenario: a library from before the athlete could keep named pages is opened
//! by this build, once from the schema the first 0.4 release shipped and once
//! from the one just before the table arrived.
//!
//! Expected behaviour: the upgrade keeps every activity and track and leaves
//! the table empty, and a view kept afterwards is still there, in its place,
//! when the library is opened again.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::saved_views;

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

fn upgrade_and_keep_views(path: &Path) {
    let before = {
        let conn = Connection::open(path).unwrap();
        assert!(!tables_at(&conn).contains(&"saved_views".to_string()));
        (count(&conn, "activities"), count(&conn, "gps_tracks"))
    };

    let engine = reopen(path);
    let conn = Connection::open(path).unwrap();
    assert_eq!(
        user_version(&Connection::open(path).unwrap()),
        latest_version()
    );
    {
        let conn = Connection::open(path).unwrap();
        assert_eq!(count(&conn, "saved_views"), 0);
        assert_eq!(
            (count(&conn, "activities"), count(&conn, "gps_tracks")),
            before
        );
    }
    assert!(saved_views::list(&conn).unwrap().is_empty());

    saved_views::save(&conn, "Season", "#/fitness?period=season", 10).unwrap();
    saved_views::save(&conn, "Rides", "#/activities", 11).unwrap();
    drop((engine, conn));

    let engine = reopen(path);
    drop(engine);
    let names: Vec<String> = saved_views::list(&Connection::open(path).unwrap())
        .unwrap()
        .into_iter()
        .map(|view| view.name)
        .collect();
    assert_eq!(names, ["Season", "Rides"]);
}

#[test]
fn an_upgrade_from_the_first_0_4_release_keeps_every_row_and_starts_with_no_views() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    assert_eq!(release.user_version, 79);
    Connection::open(&path)
        .unwrap()
        .execute_batch(release.library.expect("a library fixture"))
        .unwrap();

    upgrade_and_keep_views(&path);
}

#[test]
fn an_upgrade_from_the_schema_before_the_table_starts_with_no_views() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, 111));

    upgrade_and_keep_views(&path);
}
