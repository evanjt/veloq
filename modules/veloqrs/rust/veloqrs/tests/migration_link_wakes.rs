//! Scenario: a library from before the phone kept its link wake registrations
//! is opened by this build, once as the last released schema wrote it and once
//! from the schema just before the table arrived, holding linked browsers.
//!
//! Expected behaviour: the table is there and empty, and every activity, track
//! and linked browser is kept.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
        row.get(0)
    })
    .expect(table)
}

fn reopen(path: &Path) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
}

#[test]
fn an_upgrade_from_the_last_release_starts_with_no_wake_registrations() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.1")
        .expect("the 0.4.1 release row");
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch(release.library.expect("a library fixture"))
        .unwrap();
    assert!(!tables_at(&conn).contains(&"link_wakes".to_string()));
    let before = (count(&conn, "activities"), count(&conn, "gps_tracks"));
    drop(conn);

    reopen(&path);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(count(&conn, "link_wakes"), 0);
    assert_eq!(
        (count(&conn, "activities"), count(&conn, "gps_tracks")),
        before
    );
}

#[test]
fn an_upgrade_from_the_schema_before_the_table_keeps_every_linked_browser() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let before = seed_at_version(&path, 114);
    before
        .execute_batch(
            "INSERT INTO linked_devices (id, fingerprint, name, created_at, last_seen_at, kind, scope, room_secret, renewed_at)
             VALUES (1, 'sha-256 0D:01', 'Kite on Plinth', 100, 150, 'browser', 'read', x'0505', 150),
                    (2, 'sha-256 0D:02', 'Lantern', 200, NULL, 'computer', 'read', NULL, 200);",
        )
        .unwrap();
    drop(before);

    reopen(&path);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(count(&conn, "link_wakes"), 0);
    let kept: Vec<(i64, String, Option<Vec<u8>>, i64)> = conn
        .prepare("SELECT id, name, room_secret, renewed_at FROM linked_devices ORDER BY id")
        .unwrap()
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        kept,
        vec![
            (1, "Kite on Plinth".to_string(), Some(vec![5, 5]), 150),
            (2, "Lantern".to_string(), None, 200),
        ]
    );
}
