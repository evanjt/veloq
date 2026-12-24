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
        name_typed: None,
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

/// Scenario: a pending upload whose ride intervals.icu holds already, as
/// when the ride joined a row the sync stored.
/// Expected behaviour: the begin closes it as landed under the held
/// reference and refuses, so nothing is sent.
#[test]
fn a_begin_on_a_ride_intervals_holds_closes_the_upload_unsent() {
    let (_dir, e) = engine();
    stored_ride(&e, "local-r1");
    e.insert_recording(&recording("r1", Some("local-r1"), "pending"))
        .unwrap();
    crate::persistence::ride_sources::record(
        &e.db,
        "local-r1",
        crate::persistence::SourceKind::Intervals,
        ATHLETE,
        "i200",
        1,
    )
    .unwrap();

    let answer = e
        .transition_recording("r1", &UploadTransition::Begin, NOW)
        .unwrap();

    assert!(!answer.applied);
    let upload = get(&e.db, &intervals_key("local-r1")).unwrap().unwrap();
    assert_eq!(upload.state, "uploaded");
    assert_eq!(upload.upstream_ref.as_deref(), Some("i200"));
}

/// Scenario: the athlete deleted an activity at intervals.icu, so the census
/// stamped that holder gone, and the activity stays for another source. A
/// phone recording of it still owes its upload and begins.
/// Expected behaviour: the reference the activity held is not a copy the
/// server still has, so the upload is not closed as landed and is sent.
#[test]
fn a_begin_on_a_ride_whose_intervals_holder_has_gone_is_sent() {
    let (_dir, e) = engine();
    stored_ride(&e, "local-r1");
    e.insert_recording(&recording("r1", Some("local-r1"), "pending"))
        .unwrap();
    crate::persistence::ride_sources::record(
        &e.db,
        "local-r1",
        crate::persistence::SourceKind::Intervals,
        ATHLETE,
        "i200",
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::depart_intervals_claim(&e.db, "local-r1", 2).unwrap();

    let answer = e
        .transition_recording("r1", &UploadTransition::Begin, NOW)
        .unwrap();

    assert!(answer.applied, "the upload was closed against a deleted id");
    let upload = get(&e.db, &intervals_key("local-r1")).unwrap().unwrap();
    assert_eq!(upload.state, "uploading");
    assert_eq!(upload.upstream_ref, None);
}

/// Scenario: a pending upload joins an activity whose intervals.icu holder
/// has gone.
/// Expected behaviour: nothing is closed as landed under the departed id, and
/// the upload is owed under the joined key.
#[test]
fn a_join_onto_a_ride_whose_intervals_holder_has_gone_leaves_the_upload_owed() {
    let (_dir, e) = engine();
    stored_ride(&e, "local-r1");
    stored_ride(&e, "held-row");
    e.insert_recording(&recording("r1", Some("local-r1"), "pending"))
        .unwrap();
    crate::persistence::ride_sources::record(
        &e.db,
        "held-row",
        crate::persistence::SourceKind::Intervals,
        ATHLETE,
        "i200",
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::depart_intervals_claim(&e.db, "held-row", 2).unwrap();

    super::settle_on_join(&e.db, "local-r1", "held-row", NOW).unwrap();

    let upload = get(&e.db, &intervals_key("held-row")).unwrap().unwrap();
    assert_ne!(upload.state, "uploaded", "closed against a deleted id");
    assert_eq!(upload.upstream_ref, None);
}
