//! Scenario: a library from the 0.4.0 release, at schema 79, holds a stream
//! retention window of thirty days and an activity older than that with its
//! stored series, and is opened by the build that has no window.
//!
//! Expected behaviour: the stored window is gone, every other row survives,
//! and the old activity keeps its series through a later stream write.

use super::migration_support::*;
use rusqlite::{Connection, params};
use std::collections::BTreeMap;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::net::types::StreamDto;

fn release_040() -> &'static Release {
    RELEASES
        .iter()
        .find(|release| release.user_version == 79)
        .expect("the 0.4.0 release")
}

fn row_counts(conn: &Connection) -> BTreeMap<String, i64> {
    tables_at(conn)
        .into_iter()
        .map(|table| {
            let count = row_count(conn, &table).expect("count");
            (table, count)
        })
        .collect()
}

fn series(kind: &str, value: f64) -> StreamDto {
    StreamDto {
        kind: kind.to_string(),
        data: vec![Some(value)],
        data2: None,
        lists: None,
    }
}

#[test]
fn an_upgrade_drops_the_window_and_keeps_every_series() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    replay_library(&conn, release_040().library.expect("a library fixture"));
    conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES ('__stream_retention_days', '30', 0)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
         VALUES ('i-old', 'Ride', 0, 0, 0, 0, 1000000)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO activity_streams (activity_id, kind, data, sample_count, updated_at)
         VALUES ('i-old', 'watts', X'00', 1, 0)",
        [],
    )
    .unwrap();
    let before = row_counts(&conn);
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    engine
        .store_activity_streams("i-old", &[series("heartrate", 120.0)])
        .expect("a stream write");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let windows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM settings WHERE key = '__stream_retention_days'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(windows, 0, "the stored window is deleted");
    let after = row_counts(&conn);
    for (table, count) in &before {
        if table == "settings" {
            continue;
        }
        let kept = after.get(table).copied().unwrap_or(0);
        assert!(kept >= *count, "{table} held {count} rows and keeps {kept}");
    }
    let kinds: Vec<String> = conn
        .prepare("SELECT kind FROM activity_streams WHERE activity_id = ?1 ORDER BY kind")
        .unwrap()
        .query_map(params!["i-old"], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(kinds, vec!["heartrate", "watts"], "no series is pruned");
}

fn kept_means(conn: &Connection, activity_id: &str) -> Vec<(f64, f64)> {
    conn.prepare("SELECT avg_hr, avg_power FROM kept_lap_means WHERE activity_id = ?1")
        .unwrap()
        .query_map(params![activity_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Scenario: a 0.4.0 library holds a lap whose series were pruned, and a ride
/// with no track, so no `activities` row, has lap means to keep.
///
/// Expected behaviour: the pruned lap's means survive the upgrade, the ride
/// with no track keeps its own, and each goes when its ride is removed.
#[test]
fn a_ride_with_no_track_keeps_its_lap_means() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    replay_library(&conn, release_040().library.expect("a library fixture"));
    conn.execute(
        "UPDATE section_activities SET avg_hr = 141.5, avg_power = 203.25
         WHERE activity_id = 'lib-ride-1'",
        [],
    )
    .unwrap();
    conn.execute(
        "DELETE FROM activity_streams WHERE activity_id = 'lib-ride-1'",
        [],
    )
    .unwrap();
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");

    let conn = Connection::open(&path).unwrap();
    conn.execute_batch("PRAGMA foreign_keys = ON").unwrap();
    assert_eq!(kept_means(&conn, "lib-ride-1"), vec![(141.5, 203.25)]);
    conn.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw)
         VALUES ('indoor-1', 1761000000, '{\"type\":\"VirtualRide\"}')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO kept_lap_means
            (activity_id, direction, start_index, end_index, avg_hr, avg_power)
         VALUES ('indoor-1', 'same', 20, 80, 138.0, 190.0)",
        [],
    )
    .expect("a ride with no track keeps its lap means");
    assert_eq!(kept_means(&conn, "indoor-1"), vec![(138.0, 190.0)]);

    for id in ["indoor-1", "lib-ride-1"] {
        engine.remove_activity(id).expect("remove the ride");
        assert_eq!(kept_means(&conn, id), vec![], "{id}");
    }
}
