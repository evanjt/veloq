//! Scenario: a library from the last released build, which kept no activity
//! lines, is opened by this build.
//!
//! Expected behaviour: the upgrade keeps every activity and track and leaves
//! the table empty, and once the backfill has run every stored track has a
//! line, so a second pass owes nothing.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::activity_lines;

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |row| row.get(0)).expect(sql)
}

fn upgrade_and_backfill(path: &Path) {
    let before = {
        let conn = Connection::open(path).unwrap();
        assert!(!tables_at(&conn).contains(&"activity_lines".to_string()));
        (
            count(&conn, "SELECT count(*) FROM activities"),
            count(&conn, "SELECT count(*) FROM gps_tracks"),
        )
    };
    assert!(before.1 > 0, "the fixture holds tracks");

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);
    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(count(&conn, "SELECT count(*) FROM activity_lines"), 0);
    assert_eq!(
        (
            count(&conn, "SELECT count(*) FROM activities"),
            count(&conn, "SELECT count(*) FROM gps_tracks"),
        ),
        before
    );

    let written = activity_lines::backfill(&conn).expect("backfill");

    assert_eq!(written as i64, before.1);
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM gps_tracks t
             LEFT JOIN activity_lines l ON l.activity_id = t.activity_id
             WHERE l.activity_id IS NULL"
        ),
        0,
        "every stored track has a line"
    );
    assert_eq!(activity_lines::backfill(&conn).expect("second pass"), 0);
}

#[test]
fn an_upgrade_from_the_last_release_keeps_every_row_and_the_backfill_gives_every_track_a_line() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    Connection::open(&path)
        .unwrap()
        .execute_batch(latest_release().library.expect("a library fixture"))
        .unwrap();

    upgrade_and_backfill(&path);
}
