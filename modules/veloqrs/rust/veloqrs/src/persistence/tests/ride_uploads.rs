//! Scenario: rides owed to one target or two, landing, landing again and every
//! move an upload makes.
//!
//! Expected behaviour: each ride's upload to each target is its own row, a
//! landing writes the ride's holder and its link with the state or none of
//! them, and every move leaves only from the states its table names.

use super::{INTERVALS, UploadKey, UploadTransition, get};
use crate::persistence::PersistentEngine;
use crate::persistence::recordings::FfiRecordingEntry;
use rusqlite::Connection;
use tempfile::TempDir;

const ATHLETE: &str = "i4242";
const NOW: i64 = 1_700_000_000_000;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

fn recording(id: &str, key: Option<&str>, status: &str) -> FfiRecordingEntry {
    FfiRecordingEntry {
        id: id.to_string(),
        kind: "fit".to_string(),
        fit_path: format!("recordings/{id}.fit"),
        streams_path: None,
        activity_type: "Ride".to_string(),
        name: format!("Ride {id}"),
        start_time: 1_000.0,
        duration_seconds: 3600.0,
        distance_meters: 20_000.0,
        elevation_gain: None,
        avg_heartrate: None,
        paired_event_id: None,
        created_at: 1_000.0,
        upload_status: status.to_string(),
        retry_count: 0,
        last_attempt_at: None,
        last_error: None,
        engine_activity_id: key.map(str::to_string),
        athlete_id: Some(ATHLETE.to_string()),
        notes: None,
        rpe: None,
        uploads: Vec::new(),
    }
}

/// A stored ride under `key`, with the library's intervals.icu source under
/// the athlete's account.
fn stored_ride(e: &PersistentEngine, key: &str) {
    e.db.execute_batch(&format!(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('{key}', 'Ride', 0, 0, 0, 0);
         INSERT INTO library_sources (kind, account_ref, enabled, added_at)
         VALUES ('intervals', '{ATHLETE}', 1, 0)
         ON CONFLICT(kind) DO UPDATE SET account_ref = excluded.account_ref;"
    ))
    .unwrap();
}

fn holders_of_ref(db: &Connection, upstream_ref: &str) -> Vec<(String, String)> {
    db.prepare(
        "SELECT activity_id, account_ref FROM ride_sources
         WHERE kind = 'intervals' AND upstream_ref = ?1 ORDER BY account_ref",
    )
    .unwrap()
    .query_map([upstream_ref], |r| Ok((r.get(0)?, r.get(1)?)))
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

fn landed(upstream_ref: &str) -> UploadTransition {
    UploadTransition::Uploaded {
        install: 1.0,
        upstream_ref: Some(upstream_ref.to_string()),
    }
}

fn intervals_key(activity_id: &str) -> UploadKey {
    UploadKey::new(activity_id, INTERVALS, ATHLETE)
}

/// Scenario: the holder write fails after the landing has moved the upload's
/// state.
/// Expected behaviour: the transition fails and writes nothing: the upload is
/// still in flight with no id, unlinked, and no holder or row id is written.
#[test]
fn a_landing_whose_holder_fails_writes_neither() {
    let (_dir, e) = engine();
    stored_ride(&e, "local-r1");
    e.insert_recording(&recording("r1", Some("local-r1"), "pending"))
        .unwrap();
    e.transition_recording("r1", &UploadTransition::Begin, NOW)
        .unwrap();
    e.db.execute_batch(
        "CREATE TEMP TRIGGER refuse_holder BEFORE INSERT ON ride_sources
         WHEN NEW.kind = 'intervals'
         BEGIN SELECT RAISE(ABORT, 'refused'); END;",
    )
    .unwrap();

    assert!(e.transition_recording("r1", &landed("i42"), NOW).is_err());

    let upload = get(&e.db, &intervals_key("local-r1")).unwrap().unwrap();
    assert_eq!(upload.state, "uploading");
    assert_eq!(upload.upstream_ref, None);
    assert!(!upload.linked);
    assert!(holders_of_ref(&e.db, "i42").is_empty());
    assert_eq!(e.intervals_id("local-r1"), None);
}
