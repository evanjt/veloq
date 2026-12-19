//! Scenario: a library holding ride parts written before derivation versions
//! were recorded is opened by this build, and so is the library the latest
//! release shipped.
//!
//! Expected behaviour: every part is kept and reads version 0.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn derivations(conn: &Connection) -> Vec<(String, String, i64)> {
    conn.prepare("SELECT activity_id, part, derivation FROM ride_parts ORDER BY 1, 2")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn parts_written_before_versions_were_recorded_read_version_zero() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261219_052510_ride_part_derivation.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
         VALUES ('i1', 'track', 'intervals', 5), ('i1', 'series', 'garmin', 6);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        derivations(&conn),
        [
            ("i1".to_string(), "series".to_string(), 0),
            ("i1".to_string(), "track".to_string(), 0),
        ]
    );
}

#[test]
fn the_latest_release_keeps_its_ride_parts_at_version_zero() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = Connection::open(&path).unwrap();
    replay_library(&seed, latest_release().library.expect("a library fixture"));
    let before = row_count(&seed, "ride_parts").unwrap_or(0);
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let held = derivations(&conn);
    assert!(i64::try_from(held.len()).unwrap() >= before);
    assert!(held.iter().all(|(_, _, version)| *version == 0));
}
