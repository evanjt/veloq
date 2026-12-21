//! Per-activity elevation provenance on `gps_tracks`.
//!
//! A partly elevated library is worse than a uniformly flat one: a track
//! without elevation can mint a lift candidate but can never rescue one, so
//! mid-backfill a genuine climb is vetoed as a lift and the spurious section
//! keeps a durable ledger id afterwards. `elevation_state` is how the rest of
//! the system knows whether the all-or-nothing condition holds.
//!
//! Run: `cargo test --test app -p veloqrs -- elevation_state::`

use rusqlite::{Connection, params};
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

use crate::migration_support::*;

fn engine_at(path: &Path) -> PersistentEngine {
    PersistentEngine::new(path.to_str().expect("utf-8 path")).expect("open engine")
}

/// Read the raw column, bypassing the engine, so an assertion cannot be
/// satisfied by an in-memory value the database never received.
fn stored_states(path: &Path) -> Vec<(String, i64)> {
    let conn = Connection::open(path).expect("reopen database");
    let mut stmt = conn
        .prepare("SELECT activity_id, elevation_state FROM gps_tracks ORDER BY activity_id")
        .expect("prepare");
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .expect("query");
    rows.map(|r| r.expect("row")).collect()
}

/// The upgrade path, not the fresh one. A schema change whose upgrade is
/// untested loses user data.
#[test]
fn upgrading_from_v12_reaches_the_column_with_existing_rows_at_unknown() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");

    let conn = seed_at_version(&path, 12);
    assert!(
        !columns_of(&conn, "gps_tracks").contains(&"elevation_state".to_string()),
        "the seed must predate the column, or the test proves nothing"
    );
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('legacy', 'Ride', 46.2, 46.3, 7.3, 7.4)",
        [],
    )
    .expect("insert legacy activity");
    // A blob long enough that a truncation or a re-encode during the upgrade
    // shows up, which a one-byte placeholder would hide.
    let blob: Vec<u8> = (0..2000u32).map(|i| (i % 251) as u8).collect();
    conn.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count)
         VALUES ('legacy', ?1, 500)",
        rusqlite::params![blob],
    )
    .expect("insert legacy track");
    drop(conn);

    let engine = engine_at(&path);
    drop(engine);

    let conn = Connection::open(&path).expect("reopen upgraded");
    assert!(
        columns_of(&conn, "gps_tracks").contains(&"elevation_state".to_string()),
        "the upgrade must add the column"
    );
    let state: i64 = conn
        .query_row(
            "SELECT elevation_state FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |row| row.get(0),
        )
        .expect("read legacy state");
    assert_eq!(
        state, 0,
        "a row that predates the column must read as unknown"
    );
    assert_eq!(
        conn.query_row(
            "SELECT point_count FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .expect("read legacy point_count"),
        500,
        "the existing row must survive the upgrade intact"
    );
    assert_eq!(
        conn.query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |r| r.get::<_, Vec<u8>>(0)
        )
        .expect("read legacy track_data"),
        blob,
        "the upgrade must not rewrite or truncate a stored track"
    );
}

/// Read the attempt count directly, so an assertion cannot be satisfied by a
/// number the database never received.
fn stored_attempts(path: &Path, id: &str) -> i64 {
    let conn = Connection::open(path).expect("reopen database");
    conn.query_row(
        "SELECT elevation_attempts FROM gps_tracks WHERE activity_id = ?",
        params![id],
        |row| row.get(0),
    )
    .expect("read attempts")
}

/// The upgrade path, not the fresh one. A schema change whose upgrade is
/// untested loses user data.
#[test]
fn upgrading_from_v12_reaches_the_attempts_column_at_zero() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");

    let conn = seed_at_version(&path, 12);
    assert!(
        !columns_of(&conn, "gps_tracks").contains(&"elevation_attempts".to_string()),
        "the seed must predate the column, or the test proves nothing"
    );
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('legacy', 'Ride', 46.2, 46.3, 7.3, 7.4)",
        [],
    )
    .expect("insert legacy activity");
    let blob: Vec<u8> = (0..2000u32).map(|i| (i % 251) as u8).collect();
    conn.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count)
         VALUES ('legacy', ?1, 500)",
        params![blob],
    )
    .expect("insert legacy track");
    drop(conn);

    drop(engine_at(&path));

    let conn = Connection::open(&path).expect("reopen upgraded");
    assert!(
        columns_of(&conn, "gps_tracks").contains(&"elevation_attempts".to_string()),
        "the upgrade must add the column"
    );
    assert_eq!(
        stored_attempts(&path, "legacy"),
        0,
        "a row that predates the column has been asked about no times"
    );
    assert_eq!(
        conn.query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |r| r.get::<_, Vec<u8>>(0)
        )
        .expect("read legacy track_data"),
        blob,
        "the upgrade must not rewrite or truncate a stored track"
    );
}

fn stored_source(path: &Path, id: &str) -> i64 {
    let conn = Connection::open(path).expect("reopen database");
    conn.query_row(
        "SELECT elevation_source FROM gps_tracks WHERE activity_id = ?",
        params![id],
        |row| row.get(0),
    )
    .expect("read source")
}

/// Scenario: a library from the oldest supported release holds a stored track
/// and opens on this build. Nothing it holds says which altitude series its
/// points carry.
///
/// Expected behaviour: the column is added with the row at unknown, and the
/// stored track is untouched.
#[test]
fn upgrading_from_v12_reaches_the_source_column_at_unknown() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");

    let conn = seed_at_version(&path, 12);
    assert!(
        !columns_of(&conn, "gps_tracks").contains(&"elevation_source".to_string()),
        "the seed must predate the column, or the test proves nothing"
    );
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('legacy', 'Ride', 46.2, 46.3, 7.3, 7.4)",
        [],
    )
    .expect("insert legacy activity");
    let blob: Vec<u8> = (0..2000u32).map(|i| (i % 251) as u8).collect();
    conn.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count)
         VALUES ('legacy', ?1, 500)",
        params![blob],
    )
    .expect("insert legacy track");
    drop(conn);

    drop(engine_at(&path));

    let conn = Connection::open(&path).expect("reopen upgraded");
    assert!(
        columns_of(&conn, "gps_tracks").contains(&"elevation_source".to_string()),
        "the upgrade must add the column"
    );
    assert_eq!(stored_source(&path, "legacy"), 0);
    assert_eq!(
        conn.query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = 'legacy'",
            [],
            |r| r.get::<_, Vec<u8>>(0)
        )
        .expect("read legacy track_data"),
        blob,
        "the upgrade must not rewrite or truncate a stored track"
    );
}

/// Scenario: a library from the release before the column holds tracks whose
/// elevation was fetched, one of them from the device series. Nothing recorded
/// which.
///
/// Expected behaviour: every fetched row reads unknown, never corrected, and
/// keeps its fetched state, so the climb read cannot rank it as corrected
/// before the backfill has asked.
#[test]
fn upgrading_a_fetched_library_leaves_every_source_unknown() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");

    let conn = seed_at_version(&path, 60);
    // The provenance columns the hooks of that release had already added.
    conn.execute_batch(
        "ALTER TABLE gps_tracks ADD COLUMN elevation_state INTEGER NOT NULL DEFAULT 0;
         ALTER TABLE gps_tracks ADD COLUMN elevation_attempts INTEGER NOT NULL DEFAULT 0;
         INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('ridge', 'Ride', 46.2, 46.3, 7.3, 7.4),
                    ('valley', 'Ride', 46.2, 46.3, 7.3, 7.4);
         INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
             VALUES ('ridge', X'00', 3, 1), ('valley', X'00', 3, 2);",
    )
    .expect("seed fetched rows");
    assert!(!columns_of(&conn, "gps_tracks").contains(&"elevation_source".to_string()));
    drop(conn);

    drop(engine_at(&path));

    assert_eq!(stored_source(&path, "ridge"), 0);
    assert_eq!(stored_source(&path, "valley"), 0);
    assert_eq!(
        stored_states(&path),
        vec![("ridge".to_string(), 1), ("valley".to_string(), 2)],
        "the upgrade keeps each row's state"
    );
}
