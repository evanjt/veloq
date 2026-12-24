//! Scenario: a library from the 0.4.0 release, at schema 79, holds a stream
//! retention window of thirty days and an activity older than that with its
//! stored series, and is opened by the build that has no window.
//!
//! Expected behaviour: the stored window is gone, every other row survives,
//! and the old activity keeps its series through a later stream write.

use super::change_ledger::kept_row_counts;
use super::migration_support::*;
use rusqlite::{Connection, params};
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::net::types::StreamDto;

fn release_040() -> &'static Release {
    RELEASES
        .iter()
        .find(|release| release.user_version == 79)
        .expect("the 0.4.0 release")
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
    let before = kept_row_counts(&conn);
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
    let after = kept_row_counts(&conn);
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

fn upgrade_with_settings(user_version: u32, settings: &[(&str, &str)]) -> (TempDir, Connection) {
    let release = RELEASES
        .iter()
        .find(|release| release.user_version == user_version)
        .expect("a release");
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    replay_library(&conn, release.library.expect("a library fixture"));
    for (key, value) in settings {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?1, ?2, 0)",
            params![key, value],
        )
        .unwrap();
    }
    drop(conn);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);
    let conn = Connection::open(&path).unwrap();
    (dir, conn)
}

fn setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .ok()
}

/// Scenario: an athlete stopped, or declined, the activity data download on a
/// build that stored the hold beside its window.
///
/// Expected behaviour: the hold is still set after the upgrade that deletes
/// the window, and no carry row is left behind.
#[test]
fn an_upgrade_keeps_a_hold_still_in_force() {
    let _serial = super::serial_state();
    for version in [79, 81] {
        let (_dir, conn) = upgrade_with_settings(
            version,
            &[
                ("__stream_retention_days", "30"),
                ("__stream_backfill_held", "30"),
            ],
        );
        assert_eq!(setting(&conn, "__stream_retention_days"), None, "{version}");
        assert!(
            setting(&conn, "__stream_backfill_held").is_some(),
            "the hold survives from {version}"
        );
        assert_eq!(
            setting(&conn, "__stream_backfill_held_carry"),
            None,
            "{version}"
        );
    }
}

/// Scenario: an athlete on the default window stopped the download, so the
/// build stored a hold of 0 and no window row, or a window it reads as 0.
///
/// Expected behaviour: the hold is still set after the upgrade.
#[test]
fn an_upgrade_keeps_a_hold_made_without_a_window_row() {
    let _serial = super::serial_state();
    for version in [79, 81] {
        for window in [None, Some("abc"), Some("-5")] {
            let mut settings = vec![("__stream_backfill_held", "0")];
            if let Some(window) = window {
                settings.push(("__stream_retention_days", window));
            }
            let (_dir, conn) = upgrade_with_settings(version, &settings);
            assert_eq!(
                setting(&conn, "__stream_backfill_held").as_deref(),
                Some("0"),
                "{version} {window:?}"
            );
            assert_eq!(
                setting(&conn, "__stream_backfill_held_carry"),
                None,
                "{version} {window:?}"
            );
        }
    }
}

/// Scenario: a hold of 30 with no window row, which the default window of 0
/// had already lifted.
///
/// Expected behaviour: the hold is dropped.
#[test]
fn an_upgrade_drops_a_hold_when_the_missing_window_reads_as_zero() {
    let _serial = super::serial_state();
    let (_dir, conn) = upgrade_with_settings(81, &[("__stream_backfill_held", "30")]);
    assert_eq!(setting(&conn, "__stream_backfill_held"), None);
}

/// Scenario: the hold was made under a window that has since changed, so the
/// athlete's yes after it already lifted it.
///
/// Expected behaviour: a hold that does not match the stored window is dropped.
#[test]
fn an_upgrade_drops_a_hold_made_under_another_window() {
    let _serial = super::serial_state();
    let (_dir, conn) = upgrade_with_settings(
        81,
        &[
            ("__stream_retention_days", "30"),
            ("__stream_backfill_held", "14"),
        ],
    );
    assert_eq!(setting(&conn, "__stream_backfill_held"), None);
    assert_eq!(setting(&conn, "__stream_backfill_held_carry"), None);
}

/// Scenario: the process died after the migration deleted the hold and before
/// it was written back.
///
/// Expected behaviour: the next open writes the carried hold back.
#[test]
fn a_carried_hold_is_written_back_on_the_next_open() {
    let _serial = super::serial_state();
    let (_dir, conn) = upgrade_with_settings(81, &[("__stream_backfill_held_carry", "30")]);
    assert!(setting(&conn, "__stream_backfill_held").is_some());
    assert_eq!(setting(&conn, "__stream_backfill_held_carry"), None);
}
