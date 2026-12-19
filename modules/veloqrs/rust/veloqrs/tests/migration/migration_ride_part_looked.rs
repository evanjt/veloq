//! Scenario: a library holding ride parts below their derivation version is
//! opened by this build, and so is the library the latest release shipped.
//!
//! Expected behaviour: every part is kept with its version, and reads as never
//! looked at by the re-derive pass.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn parts(conn: &Connection) -> Vec<(String, String, i64, i64)> {
    conn.prepare("SELECT activity_id, part, derivation, looked FROM ride_parts ORDER BY 1, 2")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn parts_held_before_the_pass_existed_read_never_looked_at() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261219_060929_ride_part_looked.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO ride_parts (activity_id, part, origin, stamped_at, derivation)
         VALUES ('i1', 'track', 'intervals', 5, 0), ('i1', 'series', 'garmin', 6, 1);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        parts(&conn),
        [
            ("i1".to_string(), "series".to_string(), 1, 0),
            ("i1".to_string(), "track".to_string(), 0, 0),
        ]
    );
}

#[test]
fn the_latest_release_keeps_its_ride_parts_never_looked_at() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = Connection::open(&path).unwrap();
    replay_library(&seed, latest_release().library.expect("a library fixture"));
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert!(parts(&conn).iter().all(|(_, _, _, looked)| *looked == 0));
}
