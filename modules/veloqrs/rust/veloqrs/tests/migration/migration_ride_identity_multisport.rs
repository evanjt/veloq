//! Scenario: a library holds a ride typed Other whose kept original does not
//! decode, a ride typed Other with none, and a run, and is opened by the build
//! that marks multisport rides. It reached that state from a fresh install and
//! from each release in the field.
//!
//! Expected behaviour: every identity row is kept, the mark is added, and a
//! row whose original cannot be read is settled as not multisport rather than
//! left to be read on every open.

use super::migration_support;

use migration_support::*;
use rusqlite::{Connection, params};
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str =
    include_str!("../../src/migrations/m20261223_015052_ride_identity_multisport.sql");

const START: i64 = 1_773_479_000;
const UNREADABLE: &str = "src-file-00000000000000b1";
const NO_ORIGINAL: &str = "i7001";
const RUN: &str = "i7002";

fn seed_rides(conn: &Connection) {
    for (id, sport) in [(UNREADABLE, "Other"), (NO_ORIGINAL, "Other"), (RUN, "Run")] {
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
             VALUES (?1, ?2, ?3, 5)",
            params![id, START, serde_json::json!({"type": sport}).to_string()],
        )
        .expect("the ride's body");
    }
    conn.execute(
        "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body, kept_at)
         VALUES (?1, 'files', 'fit', 3, x'00', x'000000', 5)",
        [UNREADABLE],
    )
    .expect("the kept original");
}

fn marks(conn: &Connection) -> Vec<(String, Option<i64>)> {
    conn.prepare("SELECT activity_id, multisport FROM ride_identity ORDER BY activity_id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

fn migrate_to_before(conn: &mut Connection) {
    let upto = version_before(SCRIPT) as usize;
    let prefix: Vec<M> = PersistentEngine::migration_scripts()[..upto]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(prefix).to_latest(conn).unwrap();
    stamp_app_schema_version(conn, upto as u32);
}

fn upgrade_keeps_every_identity(path: &std::path::Path, from: &str) {
    let seed = Connection::open(path).unwrap();
    seed_rides(&seed);
    let before: Vec<String> = marks_keys(&seed);
    drop(seed);

    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    drop(engine);

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version(), "{from}");
    let after = marks(&conn);
    assert_eq!(
        after.iter().map(|(key, _)| key.clone()).collect::<Vec<_>>(),
        before,
        "{from}: every identity is kept"
    );
    let mark = |key: &str| after.iter().find(|(k, _)| k == key).unwrap().1;
    assert_eq!(mark(UNREADABLE), Some(0), "{from}: settled as read");
    assert_eq!(mark(NO_ORIGINAL), None, "{from}: no original to read");
    assert_eq!(mark(RUN), None, "{from}: a run is not read");
}

fn marks_keys(conn: &Connection) -> Vec<String> {
    conn.prepare("SELECT activity_id FROM ride_identity ORDER BY activity_id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn rides_are_kept_when_the_mark_arrives() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, version_before(SCRIPT)));

    upgrade_keeps_every_identity(&path, "the build before");
}

#[test]
fn each_release_upgrades_with_its_identities_kept() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let mut seed = match release.library {
            Some(library) => {
                let conn = Connection::open(&path).unwrap();
                replay_library(&conn, library);
                conn
            }
            None => seed_at_version(&path, release.user_version),
        };
        migrate_to_before(&mut seed);
        drop(seed);

        upgrade_keeps_every_identity(&path, release.name);
    }
}
