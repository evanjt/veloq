//! Scenario: a library in which a Garmin original absorbed a phone recording
//! and an imported file, each of which recorded the absorbed row's key as the
//! id intervals.icu holds the ride by, is opened by the build that refuses such
//! an id. The library reached that state from a fresh install and from each
//! release in the field.
//!
//! Expected behaviour: the two false intervals.icu holders are dropped, and
//! every other holder, the real intervals.icu ids among them, is kept as it was.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str = include_str!("../../src/migrations/m20261223_013917_intervals_local_refs.sql");

const HOLDERS: &str = r"
INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
VALUES ('src-garmin-7001', 'garmin', '', '7001', 10),
       ('src-garmin-7001', 'intervals', '', 'local-recording-r1', 11),
       ('src-garmin-7002', 'garmin', '', '7002', 12),
       ('src-garmin-7002', 'intervals', '', 'src-file-ab12', 13),
       ('local-recording-r3', 'intervals', '', 'i903', 14),
       ('local-recording-r3', 'phone', '', 'r3', 15),
       ('src-file-cd34', 'files', '', 'cd34', 16),
       ('i904', 'intervals', '', 'i904', 17);
";

fn holders(conn: &Connection) -> Vec<(String, String, String)> {
    conn.prepare(
        "SELECT activity_id, kind, upstream_ref FROM ride_sources
         WHERE activity_id IN ('src-garmin-7001', 'src-garmin-7002', 'local-recording-r3',
                               'src-file-cd34', 'i904')
         ORDER BY first_seen",
    )
    .unwrap()
    .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

fn migrate_to_before_repair(conn: &mut Connection) {
    let upto = version_before(SCRIPT) as usize;
    let prefix: Vec<M> = PersistentEngine::migration_scripts()[..upto]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(prefix).to_latest(conn).unwrap();
    stamp_app_schema_version(conn, upto as u32);
}

fn upgrade_drops_only_the_false_holders(path: &std::path::Path, from: &str) {
    let seed = Connection::open(path).unwrap();
    seed.execute_batch(HOLDERS).unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version(), "{from}");
    let kept = |a: &str, k: &str, u: &str| (a.to_string(), k.to_string(), u.to_string());
    assert_eq!(
        holders(&conn),
        vec![
            kept("src-garmin-7001", "garmin", "7001"),
            kept("src-garmin-7002", "garmin", "7002"),
            kept("local-recording-r3", "intervals", "i903"),
            kept("local-recording-r3", "phone", "r3"),
            kept("src-file-cd34", "files", "cd34"),
            kept("i904", "intervals", "i904"),
        ],
        "{from}"
    );
}

#[test]
fn the_false_intervals_holders_are_dropped_and_the_rest_kept() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, version_before(SCRIPT)));

    upgrade_drops_only_the_false_holders(&path, "the build before");
}

#[test]
fn each_release_upgrades_with_only_the_false_holders_dropped() {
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
        assert_eq!(
            user_version(&seed),
            release.user_version,
            "{}",
            release.name
        );
        migrate_to_before_repair(&mut seed);
        drop(seed);

        upgrade_drops_only_the_false_holders(&path, release.name);
    }
}
