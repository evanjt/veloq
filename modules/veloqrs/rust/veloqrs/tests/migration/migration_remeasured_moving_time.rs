//! Scenario: a library holds rides read from GPX and TCX files and health
//! sessions beside a ride read from a FIT file and a ride intervals.icu
//! served. It is opened by the build that measures the moving time of a
//! no-timer format at the sport's stop speed. The library reached that state from a
//! fresh install and from each release in the field.
//!
//! Expected behaviour: every row is kept. The track and series a GPX, TCX or
//! health original gave are owed to the re-derive pass again, which writes the
//! moving time from the kept original. The FIT ride and the served ride are not
//! touched.

use super::migration_support;

use migration_support::*;
use rusqlite::{Connection, params};
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str =
    include_str!("../../src/migrations/m20261222_052303_remeasured_moving_time.sql");

const GPX: &str = "src-file-00000000000000a1";
const HEALTH: &str = "src-health-connect-run-b2";
const FIT: &str = "src-file-00000000000000e5";
const SERVED: &str = "i9001";

fn seed_rides(conn: &Connection) {
    for id in [GPX, HEALTH, FIT, SERVED] {
        conn.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     created_at)
             VALUES (?1, 'Run', 46.5, 46.6, 6.5, 6.6, 5)",
            [id],
        )
        .expect("the ride's row");
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
             VALUES (?1, 1763622000, ?2, 5)",
            params![
                id,
                serde_json::json!({"id": id, "total_elevation_gain": 337.0}).to_string()
            ],
        )
        .expect("the ride's body");
        conn.execute(
            "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body,
                                         kept_at)
             VALUES (?1, ?2, ?3, 3, x'00', x'000000', 5)",
            params![
                id,
                if id == HEALTH {
                    "health_connect"
                } else {
                    "files"
                },
                match id {
                    HEALTH => "health",
                    FIT => "fit",
                    _ => "gpx",
                }
            ],
        )
        .expect("the kept original");
        for (part, origin) in [("track", "files"), ("series", "files")] {
            let origin = if id == HEALTH {
                "health_connect"
            } else {
                origin
            };
            conn.execute(
                "INSERT INTO ride_parts (activity_id, part, origin, stamped_at, derivation, looked)
                 VALUES (?1, ?2, ?3, 5, 1, 1)",
                params![id, part, origin],
            )
            .expect("the ride's part");
        }
    }
    conn.execute(
        "INSERT INTO ride_parts (activity_id, part, origin, stamped_at, derivation, looked)
         VALUES (?1, 'server_figures', 'intervals', 5, 1, 1)",
        [SERVED],
    )
    .expect("the served figures");
}

fn derivations(conn: &Connection, id: &str) -> Vec<i64> {
    conn.prepare(
        "SELECT derivation FROM ride_parts WHERE activity_id = ?1 AND part IN ('track', 'series')",
    )
    .unwrap()
    .query_map([id], |r| r.get(0))
    .unwrap()
    .collect::<rusqlite::Result<_>>()
    .unwrap()
}

fn rows(conn: &Connection) -> Vec<i64> {
    [
        "activities",
        "activity_bodies",
        "ride_originals",
        "ride_parts",
    ]
    .iter()
    .map(|t| {
        conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0))
            .unwrap()
    })
    .collect()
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

fn upgrade_owes_the_moving_time(path: &std::path::Path, from: &str) {
    let seed = Connection::open(path).unwrap();
    seed_rides(&seed);
    let before = rows(&seed);
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version(), "{from}");
    assert_eq!(rows(&conn), before, "{from}: every row is kept");
    for id in [GPX, HEALTH] {
        assert_eq!(derivations(&conn, id), vec![0, 0], "{from}: {id} is owed");
    }
    for id in [FIT, SERVED] {
        assert_eq!(derivations(&conn, id), vec![1, 1], "{from}: {id} is kept");
    }
}

#[test]
fn rides_with_no_timer_are_owed_their_moving_time_and_every_row_is_kept() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, version_before(SCRIPT)));

    upgrade_owes_the_moving_time(&path, "the build before");
}

#[test]
fn each_release_upgrades_with_its_rides_kept() {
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

        upgrade_owes_the_moving_time(&path, release.name);
    }
}
