//! Ride sources on a library upgraded from the last release.
//!
//! Expected behaviour: every activity the last release held is still there,
//! and each one is known by the source its key or its original names.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

#[test]
fn an_upgraded_library_keeps_every_ride_and_backfills_one_source_each() {
    let _serial_state = super::serial_state();
    let release = latest_release();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let conn = Connection::open(&path).expect("open fixture");
    conn.execute_batch(release.library.expect("the latest release has a library"))
        .expect("replay fixture");
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at) VALUES ('src-garmin-4242', 'Ride', 0, 0, 0, 0, 7)",
        [],
    )
    .expect("a Garmin row");
    let before: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    let after: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after, "no ride is lost");
    let garmin: String = conn
        .query_row(
            "SELECT upstream_ref FROM ride_sources WHERE activity_id = 'src-garmin-4242' AND kind = 'garmin'",
            [],
            |r| r.get(0),
        )
        .expect("the Garmin row is known by its id");
    assert_eq!(garmin, "4242");
    let unsourced: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM activities a WHERE a.id LIKE 'i%'
             AND NOT EXISTS (SELECT 1 FROM ride_sources s WHERE s.activity_id = a.id)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(unsourced, 0);
}
