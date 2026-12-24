//! Scenario: a library from the last release, whose phone recordings were
//! saved with a track and no series, is opened by a build that reads each
//! recording's file once for the series and clock it holds.
//!
//! Expected behaviour: the upgrade adds the table that marks a recording read,
//! empty, so every recording is owed its read, and changes no recording and
//! no track.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn counts(conn: &Connection) -> Vec<(&'static str, i64)> {
    ["recordings", "gps_tracks"]
        .into_iter()
        .map(|table| {
            let rows = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap_or_else(|e| panic!("{table}: {e}"));
            (table, rows)
        })
        .collect()
}

#[test]
fn an_upgraded_library_owes_every_recording_its_read_and_keeps_every_row() {
    let _serial_state = super::serial_state();
    let release = latest_release();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let before = {
        let conn = Connection::open(&path).expect("open fixture");
        conn.execute_batch(release.library.expect("the latest release has a library"))
            .expect("replay fixture");
        assert!(columns_of(&conn, "phone_series_checked").is_empty());
        counts(&conn)
    };

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(
        columns_of(&conn, "phone_series_checked"),
        vec!["activity_id"]
    );
    let marked: i64 = conn
        .query_row("SELECT COUNT(*) FROM phone_series_checked", [], |r| {
            r.get(0)
        })
        .expect("the table exists");
    assert_eq!(marked, 0);
    assert_eq!(counts(&conn), before);
}
