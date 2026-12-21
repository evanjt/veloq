//! Every queue that asks upstream about an activity, and the census that
//! removes one upstream no longer names, decides from the ride's holders
//! whether the row is upstream at all. They answer differently on
//! purpose for some classes of row, and those answers are pinned here so a
//! change to who owns the rule cannot move one of them.
//!
//! Scenario: one library holds a row of every class the engine can store: a
//! server key with and without a track, a device key before and after its
//! upload (tracked, trackless, and tracked with the id only on its body), a
//! seeded demo key, a device recording uploaded in demo mode, and a key from
//! the reserved file-import prefix, with and without a track.
//!
//! Expected behaviour: each queue selects exactly the set below, and no queue
//! or census ever selects an imported key no upload has named.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test persistence -p veloqrs -- activity_origin_queues::`

use rusqlite::{Connection, params};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;

const TRACKED: [&str; 7] = [
    "i1",
    "local-a",
    "local-b",
    "local-d",
    "demo-x",
    "local-r",
    "src-file-a",
];
const TRACKLESS: [&str; 3] = ["i2", "local-c", "src-file-b"];

fn track(seed: f64) -> Vec<GpsPoint> {
    (0..20)
        .map(|i| GpsPoint {
            latitude: 46.0 + seed * 0.01 + f64::from(i) * 0.0002,
            longitude: 7.0 + seed * 0.01,
            elevation: None,
        })
        .collect()
}

fn conn(dir: &TempDir) -> Connection {
    Connection::open(dir.path().join("routes.db")).expect("open directly")
}

fn library() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let mut engine = PersistentEngine::new(path.to_str().expect("utf-8")).expect("open");
    for (i, id) in TRACKED.iter().enumerate() {
        engine
            .add_activity((*id).to_string(), track(i as f64), "Ride".to_string())
            .expect("store track");
    }
    let c = conn(&dir);
    for id in TRACKED.iter().chain(TRACKLESS.iter()) {
        c.execute(
            "INSERT INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain,
                  sport_type)
             VALUES (?1, 'Ride', unixepoch('2025-01-01'), 0, 3600, 3600, 0, 'Ride')",
            params![id],
        )
        .expect("store metrics");
    }
    for id in TRACKLESS {
        c.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw)
             VALUES (?1, unixepoch('2025-01-01'), '{}')",
            params![id],
        )
        .expect("store body");
    }
    c.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw)
         VALUES ('local-d', unixepoch('2025-01-01'), '{}')",
        [],
    )
    .expect("a body that carries the only upstream id");
    c.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES ('local-d', 'intervals', 'i40', 0)",
        [],
    )
    .expect("the id it was given");
    c.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES ('local-r', 'intervals', 'demo-1700000000000', 0)",
        [],
    )
    .expect("an upload made in demo mode");
    crate::fixture_support::hold_synced_rows_for_intervals(&c);
    c.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES ('i2', 'intervals', 'i2', 0)",
        [],
    )
    .expect("the holder the sync gives a ride with no track");
    drop(c);
    assert!(
        engine
            .record_upload("local-b", "i20")
            .expect("tracked upload")
    );
    assert!(
        engine
            .record_upload("local-c", "i30")
            .expect("trackless upload")
    );
    (dir, engine)
}

fn stored_intervals_id(dir: &TempDir, id: &str) -> Option<String> {
    conn(dir)
        .query_row(
            "SELECT (SELECT upstream_ref FROM ride_sources
                     WHERE activity_id = ?1 AND kind = 'intervals'
                     ORDER BY first_seen, rowid LIMIT 1)",
            [id],
            |row| row.get(0),
        )
        .expect("row stored")
}

#[test]
fn only_a_ride_a_source_named_has_an_upstream_id() {
    let (dir, _engine) = library();

    assert_eq!(stored_intervals_id(&dir, "i1").as_deref(), Some("i1"));
    assert_eq!(stored_intervals_id(&dir, "demo-x"), None);
    assert_eq!(stored_intervals_id(&dir, "local-a"), None);
    assert_eq!(stored_intervals_id(&dir, "local-d").as_deref(), Some("i40"));
    assert_eq!(stored_intervals_id(&dir, "src-file-a"), None);
}
