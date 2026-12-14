//! A Garmin original owed to intervals.icu used to be a `kind = 'garmin'`
//! recording beside its ride's upload row.
//!
//! Scenario: a library one migration back holds a pending and an uploaded
//! Garmin recording, a phone recording, and the rides, bodies and originals
//! behind them, and this build opens it.
//!
//! Expected behaviour: the Garmin recordings are gone and their upload rows
//! stay in the states they were in; the phone recording stays; no ride, body
//! or original is lost; and the library lists the same entries in the same
//! states as before.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const BEFORE_THIS_MIGRATION: u32 = 152;

fn recording(id: &str, kind: &str, key: &str, name: &str, created_at: i64) -> String {
    format!(
        "INSERT INTO recordings (id, kind, fit_path, activity_type, name, start_time,
                                duration_seconds, distance_meters, created_at, upload_status,
                                engine_activity_id, athlete_id)
         VALUES ('{id}', '{kind}', 'recordings/{id}.fit', 'Ride', '{name}', 1000, 3600, 20000,
                 {created_at}, '', '{key}', 'i4242');"
    )
}

fn ride(key: &str, name: &str, date: i64) -> String {
    format!(
        "INSERT INTO activity_bodies (activity_id, date, raw)
         VALUES ('{key}', {date},
                 '{{\"name\":\"{name}\",\"type\":\"Ride\",\"elapsed_time\":3600,\"distance\":20000}}');
         INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
         VALUES ('{key}', 'garmin', '', '{date}', 1);"
    )
}

fn upload(key: &str, state: &str, upstream: &str) -> String {
    let upstream = if upstream.is_empty() {
        "NULL".to_string()
    } else {
        format!("'{upstream}'")
    };
    format!(
        "INSERT INTO ride_uploads (activity_id, target, account_ref, state, upstream_ref)
         VALUES ('{key}', 'intervals', 'i4242', '{state}', {upstream});"
    )
}

#[test]
fn an_upgraded_library_loses_its_garmin_recordings_and_keeps_their_uploads() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let conn = seed_at_version(&path, BEFORE_THIS_MIGRATION);
    conn.execute_batch(&format!(
        "{} {} {} {} {} {} {} {}",
        ride("src-garmin-1", "Lake loop", 1_700_000_000),
        ride("src-garmin-2", "Hill repeats", 1_700_100_000),
        recording("src-garmin-1", "garmin", "src-garmin-1", "Lake loop", 10),
        recording("src-garmin-2", "garmin", "src-garmin-2", "Hill repeats", 20),
        recording("phone", "fit", "local-phone", "Evening spin", 30),
        upload("src-garmin-1", "pending", ""),
        upload("src-garmin-2", "uploaded", "i9001"),
        upload("local-phone", "pending", ""),
    ))
    .expect("the library one migration back");
    for key in ["src-garmin-1", "src-garmin-2"] {
        conn.execute(
            "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body,
                                         kept_at, body_codec)
             VALUES (?1, 'garmin', 'fit', 3, 'x', X'010203', 1, 'raw')",
            [key],
        )
        .expect("an original");
    }
    let bodies = row_count(&conn, "activity_bodies");
    let originals = row_count(&conn, "ride_originals");
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    let listed: Vec<(String, String, Option<String>)> = {
        let mut entries = engine.list_recordings().expect("the list");
        entries.sort_by(|a, b| a.id.cmp(&b.id));
        entries
            .into_iter()
            .map(|e| {
                let reference = e.intervals_ref().map(str::to_owned);
                (e.id, e.upload_status, reference)
            })
            .collect()
    };
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(user_version(&conn), latest_version());
    let garmin_recordings: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM recordings WHERE kind = 'garmin'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(garmin_recordings, 0);
    assert_eq!(row_count(&conn, "recordings"), Some(1), "the phone's stays");
    assert_eq!(row_count(&conn, "activity_bodies"), bodies);
    assert_eq!(row_count(&conn, "ride_originals"), originals);
    let state_of = |key: &str| -> (String, Option<String>) {
        conn.query_row(
            "SELECT state, upstream_ref FROM ride_uploads WHERE activity_id = ?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    };
    assert_eq!(state_of("src-garmin-1"), ("pending".into(), None));
    assert_eq!(
        state_of("src-garmin-2"),
        ("uploaded".into(), Some("i9001".into()))
    );
    assert_eq!(
        listed,
        vec![
            ("phone".to_string(), "pending".to_string(), None),
            ("src-garmin-1".to_string(), "pending".to_string(), None),
            (
                "src-garmin-2".to_string(),
                "uploaded".to_string(),
                Some("i9001".to_string())
            ),
        ],
        "the list answers the same entries in the same states"
    );
}
