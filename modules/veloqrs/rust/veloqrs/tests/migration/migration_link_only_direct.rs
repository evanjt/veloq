//! Scenario: a library that holds a linked device from the build before the
//! only-direct choice is opened by this build, and a library from the first
//! 0.4 release, which has no linked devices, is opened too.
//!
//! Expected behaviour: the existing link survives and is not only-direct, so
//! the phone still waits for it in a relay room. A link set to connect only
//! directly afterwards is left out of the relay rooms and keeps its row.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str = include_str!("../../src/migrations/m20261222_070000_link_only_direct.sql");

fn only_direct(conn: &Connection) -> Vec<(String, i64)> {
    conn.prepare("SELECT fingerprint, only_direct FROM linked_devices ORDER BY id")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn a_link_made_before_the_choice_is_kept_and_is_not_only_direct() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(&path, version_before(SCRIPT));
    seed.execute(
        "INSERT INTO linked_devices (fingerprint, name, created_at, room_secret)
         VALUES ('sha-256 AA:AA', 'Laptop', 1, x'0102')",
        [],
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(only_direct(&conn), vec![("sha-256 AA:AA".to_owned(), 0)]);
    conn.execute(
        "UPDATE linked_devices SET only_direct = 1 WHERE fingerprint = 'sha-256 AA:AA'",
        [],
    )
    .unwrap();
    assert_eq!(only_direct(&conn), vec![("sha-256 AA:AA".to_owned(), 1)]);
}

#[test]
fn an_upgrade_from_the_first_0_4_release_adds_the_column() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
    }
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    conn.execute(
        "INSERT INTO linked_devices (fingerprint, name, created_at) VALUES ('sha-256 BB:BB', 'Tablet', 1)",
        [],
    )
    .unwrap();
    assert_eq!(only_direct(&conn), vec![("sha-256 BB:BB".to_owned(), 0)]);
}
