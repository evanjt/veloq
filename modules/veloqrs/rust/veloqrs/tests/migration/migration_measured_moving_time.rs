//! Scenario: a library holds rides read from GPX and TCX files and health
//! sessions, stored with their elapsed time as their moving time, beside a
//! ride read from a FIT file and a ride intervals.icu served. It is opened by
//! the build that measures the moving time of a format with no timer from its
//! samples. The library reached that state from a fresh install and from each
//! release in the field.
//!
//! Expected behaviour: every row is kept. The track and series a GPX, TCX or
//! health original gave are owed to the re-derive pass again, which measures
//! the moving time from the kept original. A ride with nothing to measure from
//! (a health session that kept no original, or an original that gave no track
//! and no series) has no moving time and no average speed, and its metrics row
//! reads 0. The FIT ride and the served ride are not touched.

use super::migration_support;

use migration_support::*;
use rusqlite::{Connection, params};
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str = include_str!("../../src/migrations/m20261219_133320_measured_moving_time.sql");

/// Read from a GPX file, its track and series from the kept original.
const GPX: &str = "src-file-00000000000000a1";
/// A health session whose series are from its kept original.
const HEALTH: &str = "src-health-connect-run-b2";
/// A health session that kept no original.
const BARE_SESSION: &str = "src-health-connect-run-c3";
/// Read from a TCX file whose original gave no track and no series.
const EMPTY_TCX: &str = "src-file-00000000000000d4";
/// Read from a FIT file, whose moving time is the file's timer.
const FIT: &str = "src-file-00000000000000e5";
/// Served by intervals.icu, its track supplied by a GPX file.
const SERVED: &str = "i9001";

const ELAPSED: i64 = 3_600;
const DISTANCE: f64 = 9_000.0;

fn body(id: &str) -> String {
    serde_json::json!({
        "id": id,
        "name": format!("Morning run {id}"),
        "type": "Run",
        "start_date_local": "2026-11-20T07:00:00",
        "distance": DISTANCE,
        "moving_time": ELAPSED,
        "elapsed_time": ELAPSED,
        "average_speed": DISTANCE / ELAPSED as f64,
        "average_heartrate": 141.0,
    })
    .to_string()
}

fn seed_rides(conn: &Connection) {
    let rides = [GPX, HEALTH, BARE_SESSION, EMPTY_TCX, FIT, SERVED];
    for id in rides {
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
            params![id, body(id)],
        )
        .expect("the ride's body");
        conn.execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, avg_hr, sport_type)
             VALUES (?1, ?1, 1763622000, ?2, ?3, ?3, 12.0, 141.0, 'Run')",
            params![id, DISTANCE, ELAPSED],
        )
        .expect("the ride's metrics");
    }
    let originals = [
        (GPX, "files", "gpx"),
        (HEALTH, "health_connect", "health"),
        (EMPTY_TCX, "files", "tcx"),
        (FIT, "files", "fit"),
        (SERVED, "files", "gpx"),
    ];
    for (id, source, format) in originals {
        conn.execute(
            "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body,
                                         kept_at)
             VALUES (?1, ?2, ?3, 3, x'00', x'000000', 5)",
            params![id, source, format],
        )
        .expect("the kept original");
    }
    let sources = [
        (GPX, "files", "digest-a1"),
        (HEALTH, "health_connect", "run-b2"),
        (BARE_SESSION, "health_connect", "run-c3"),
        (EMPTY_TCX, "files", "digest-d4"),
        (FIT, "files", "digest-e5"),
        (SERVED, "intervals", SERVED),
        (SERVED, "files", "digest-f6"),
    ];
    for (id, kind, upstream) in sources {
        conn.execute(
            "INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
             VALUES (?1, ?2, '', ?3, 5)",
            params![id, kind, upstream],
        )
        .expect("the ride's source");
    }
    let parts = [
        (GPX, "track", "files"),
        (GPX, "series", "files"),
        (GPX, "figures", "veloq"),
        (HEALTH, "series", "health_connect"),
        (BARE_SESSION, "series", "health_connect"),
        (EMPTY_TCX, "figures", "veloq"),
        (FIT, "track", "files"),
        (FIT, "series", "files"),
        (SERVED, "track", "files"),
        (SERVED, "series", "intervals"),
        (SERVED, "server_figures", "intervals"),
    ];
    for (id, part, origin) in parts {
        conn.execute(
            "INSERT INTO ride_parts (activity_id, part, origin, stamped_at, derivation, looked)
             VALUES (?1, ?2, ?3, 5, 1, 1)",
            params![id, part, origin],
        )
        .expect("the ride's part");
    }
}

/// Every part with its version and the version it was looked at under.
fn parts(conn: &Connection) -> Vec<(String, String, i64, i64)> {
    conn.prepare("SELECT activity_id, part, derivation, looked FROM ride_parts ORDER BY 1, 2")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

fn stored_body(conn: &Connection, id: &str) -> serde_json::Value {
    let raw: String = conn
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [id],
            |r| r.get(0),
        )
        .unwrap();
    serde_json::from_str(&raw).unwrap()
}

fn moving_time(conn: &Connection, id: &str) -> i64 {
    conn.query_row(
        "SELECT moving_time FROM activity_metrics WHERE activity_id = ?1",
        [id],
        |r| r.get(0),
    )
    .unwrap()
}

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

const TABLES: [&str; 6] = [
    "activities",
    "activity_bodies",
    "activity_metrics",
    "ride_originals",
    "ride_sources",
    "ride_parts",
];

/// Apply the chain up to the migration this test names, from whatever
/// version the file is at, as the build before it would have left it.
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

fn upgrade_keeps_rows_and_owes_the_measure(path: &std::path::Path, from: &str) {
    let seed = Connection::open(path).unwrap();
    seed_rides(&seed);
    let before: Vec<i64> = TABLES.iter().map(|t| count(&seed, t)).collect();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version(), "{from}");
    let after: Vec<i64> = TABLES.iter().map(|t| count(&conn, t)).collect();
    assert_eq!(after, before, "{from}: every row is kept");

    let owed = |id: &str, part: &str| (id.to_string(), part.to_string(), 0, 0);
    let kept = |id: &str, part: &str| (id.to_string(), part.to_string(), 1, 1);
    let mine: Vec<_> = parts(&conn)
        .into_iter()
        .filter(|(id, ..)| {
            [GPX, HEALTH, BARE_SESSION, EMPTY_TCX, FIT, SERVED].contains(&id.as_str())
        })
        .collect();
    let mut expected = vec![
        kept(SERVED, "series"),
        kept(SERVED, "server_figures"),
        kept(SERVED, "track"),
        kept(FIT, "series"),
        kept(FIT, "track"),
        owed(GPX, "series"),
        owed(GPX, "track"),
        kept(GPX, "figures"),
        kept(EMPTY_TCX, "figures"),
        kept(BARE_SESSION, "series"),
        owed(HEALTH, "series"),
    ];
    expected.sort();
    assert_eq!(
        mine, expected,
        "{from}: the parts of a no-timer original are owed"
    );

    for id in [GPX, HEALTH, FIT, SERVED] {
        let stored = stored_body(&conn, id);
        assert_eq!(
            stored["moving_time"].as_i64(),
            Some(ELAPSED),
            "{from}: {id}"
        );
        assert_eq!(moving_time(&conn, id), ELAPSED, "{from}: {id}");
    }
    for id in [BARE_SESSION, EMPTY_TCX] {
        let stored = stored_body(&conn, id);
        assert!(stored.get("moving_time").is_none(), "{from}: {id} {stored}");
        assert!(
            stored.get("average_speed").is_none(),
            "{from}: {id} {stored}"
        );
        assert_eq!(
            stored["elapsed_time"].as_i64(),
            Some(ELAPSED),
            "{from}: {id}"
        );
        assert_eq!(stored["distance"].as_f64(), Some(DISTANCE), "{from}: {id}");
        assert_eq!(
            stored["name"].as_str(),
            Some(format!("Morning run {id}").as_str()),
            "{from}: {id}"
        );
        assert_eq!(moving_time(&conn, id), 0, "{from}: {id}");
    }
}

#[test]
fn rides_with_no_timer_are_owed_their_moving_time_and_every_row_is_kept() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, version_before(SCRIPT)));

    upgrade_keeps_rows_and_owes_the_measure(&path, "the build before");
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
        assert_eq!(
            user_version(&seed),
            release.user_version,
            "{}",
            release.name
        );
        migrate_to_before(&mut seed);
        let released: Vec<i64> = TABLES[..3].iter().map(|t| count(&seed, t)).collect();
        drop(seed);

        upgrade_keeps_rows_and_owes_the_measure(&path, release.name);

        let conn = Connection::open(&path).unwrap();
        let ours = 6;
        let after: Vec<i64> = TABLES[..3].iter().map(|t| count(&conn, t) - ours).collect();
        assert_eq!(
            after, released,
            "{}: the release's own rides are kept",
            release.name
        );
    }
}
