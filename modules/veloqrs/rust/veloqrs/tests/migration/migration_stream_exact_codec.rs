//! Scenario: a library the first 0.4 release left holds stream rows packed at
//! the old fixed scales, some already rounded. This build opens it.
//!
//! Expected behaviour: every row is kept byte for byte and decodes to the
//! values it held, and nothing is rewritten into another form.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::codec::{decode_series, encode_series};

fn rows(conn: &Connection) -> Vec<(String, String, Vec<u8>)> {
    let mut stmt = conn
        .prepare("SELECT activity_id, kind, data FROM activity_streams ORDER BY 1, 2")
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn an_upgrade_from_0_4_0_keeps_every_stored_series_unaltered() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    let rounded = [Some(412.0), Some(413.0), None, Some(22.0)];
    let before = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        conn.execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES ('lib-ride-1', 'altitude', ?1, 4)",
            [encode_series(&rounded, 1.0)],
        )
        .unwrap();
        rows(&conn)
    };
    assert!(before.len() > 2);

    let _engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    let conn = Connection::open(&path).unwrap();
    let after = rows(&conn);
    assert_eq!(after, before, "no stream row is rewritten or lost");
    for (id, kind, data) in &after {
        assert!(decode_series(data).is_some(), "{id} {kind} decodes");
    }
    let altitude = after.iter().find(|r| r.1 == "altitude").unwrap();
    assert_eq!(decode_series(&altitude.2), Some(rounded.to_vec()));
}

#[test]
fn an_upgrade_from_0_4_0_keeps_every_stored_track_unaltered_and_readable() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    let rounded = [
        veloqrs::GpsPoint::new(46.519712, 6.632342),
        veloqrs::GpsPoint::new(46.519812, 6.632442),
    ];
    let track_rows = |conn: &Connection| -> Vec<(String, Vec<u8>)> {
        let mut stmt = conn
            .prepare("SELECT activity_id, track_data FROM gps_tracks ORDER BY 1")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    let before = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO gps_tracks (activity_id, track_data, point_count)
             VALUES ('lib-ride-1', ?1, 2)",
            [veloqrs::persistence::codec::serialize_track_points(
                &rounded,
            )],
        )
        .unwrap();
        track_rows(&conn)
    };
    assert!(!before.is_empty());

    let _engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    let conn = Connection::open(&path).unwrap();
    let after = track_rows(&conn);
    assert_eq!(after, before, "no track row is rewritten or lost");
    for (id, data) in &after {
        assert!(
            veloqrs::persistence::codec::deserialize_points(data).is_ok(),
            "{id} decodes"
        );
    }
}

#[test]
fn storing_both_altitude_forms_after_an_upgrade_leaves_every_older_row_unaltered() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    let before = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        rows(&conn)
    };

    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    let track = |kind: &str, data: Vec<Option<f64>>| veloqrs::net::types::StreamDto {
        kind: kind.to_string(),
        data,
        data2: None,
        lists: None,
    };
    let response = vec![
        veloqrs::net::types::StreamDto {
            kind: "latlng".to_string(),
            data: vec![Some(46.2), Some(46.3)],
            data2: Some(vec![Some(7.3), Some(7.4)]),
            lists: None,
        },
        track("fixed_altitude", vec![Some(100.0), Some(101.0)]),
        track("altitude", vec![Some(93.5), Some(95.5)]),
    ];
    engine
        .store_activity_streams(
            "lib-ride-1",
            &veloqrs::net::types::storable_series(&response),
        )
        .unwrap();
    drop(engine);

    let after = rows(&Connection::open(&path).unwrap());
    for old in &before {
        if old.0 == "lib-ride-1" && old.1 == "altitude" {
            continue;
        }
        assert!(after.contains(old), "{} {} is kept as it was", old.0, old.1);
    }
    let altitude = after
        .iter()
        .find(|r| r.0 == "lib-ride-1" && r.1 == "altitude")
        .expect("the recorded altitude is stored");
    assert_eq!(
        decode_series(&altitude.2),
        Some(vec![Some(93.5), Some(95.5)])
    );
    assert!(
        !after.iter().any(|r| r.1 == "fixed_altitude"),
        "the corrected form stays in the track"
    );
}
