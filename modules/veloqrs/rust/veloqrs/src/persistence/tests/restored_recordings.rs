//! What the athlete wrote about a recorded ride travels in the record backup
//! without the file or the retry state, and a restore puts it back on the
//! ride it names. A restored row with no kept original to send is never
//! offered to the upload queue.

use crate::persistence::PersistentEngine;
use crate::persistence::record_backup::collect_record_payload;
use crate::persistence::recordings::FfiRecordingEntry;
use crate::persistence::ride_sources;

fn recording(id: &str) -> FfiRecordingEntry {
    FfiRecordingEntry {
        id: id.to_string(),
        kind: "fit".to_string(),
        fit_path: format!("/disk/{id}.fit"),
        streams_path: Some(format!("/disk/{id}.json")),
        activity_type: "Ride".to_string(),
        name: "Dawn loop".to_string(),
        start_time: 1_700_000_000_000.0,
        duration_seconds: 3600.0,
        distance_meters: 20_000.0,
        elevation_gain: None,
        avg_heartrate: None,
        paired_event_id: Some(4242.0),
        created_at: 1_700_000_100_000.0,
        upload_status: "localOnly".to_string(),
        retry_count: 3,
        last_attempt_at: Some(1_700_000_200_000.0),
        last_error: Some("offline".to_string()),
        engine_activity_id: None,
        athlete_id: Some("athlete-1".to_string()),
        notes: Some("Cold start, legs heavy".to_string()),
        rpe: Some(7),
        name_typed: None,
        uploads: Vec::new(),
    }
}

fn engine(dir: &tempfile::TempDir, name: &str) -> PersistentEngine {
    PersistentEngine::new(dir.path().join(name).to_str().unwrap()).unwrap()
}

fn backup_of(source: &PersistentEngine) -> String {
    serde_json::to_string(&collect_record_payload(&source.db).unwrap()).unwrap()
}

fn words(
    engine: &PersistentEngine,
    id: &str,
) -> (String, Option<String>, Option<u32>, Option<f64>) {
    let row = engine.get_recording(id).unwrap().unwrap();
    (row.name, row.notes, row.rpe, row.paired_event_id)
}

#[test]
fn the_backup_holds_the_athletes_words_and_not_the_file_or_the_upload_state() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine(&dir, "source.db");
    source.insert_recording(&recording("rec-1")).unwrap();

    let payload = collect_record_payload(&source.db).unwrap();
    let rows: Vec<_> = payload
        .entries
        .iter()
        .filter(|row| row.table == "recordings")
        .collect();
    assert_eq!(rows.len(), 1);
    let values = &rows[0].values;
    assert_eq!(values["name"], "Dawn loop");
    assert_eq!(values["notes"], "Cold start, legs heavy");
    assert_eq!(values["rpe"], 7);
    assert_eq!(values["paired_event_id"], 4242);
    assert_eq!(values["state"], "localOnly");
    assert_eq!(values["duration_seconds"], 3600.0);
    for left_out in ["fit_path", "streams_path", "retry_count"] {
        assert!(!values.contains_key(left_out), "{left_out} travelled");
    }
}

#[test]
fn a_restore_puts_the_words_back_on_the_recording_the_library_holds() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine(&dir, "source.db");
    source.insert_recording(&recording("rec-1")).unwrap();
    let json = backup_of(&source);

    let mut target = engine(&dir, "target.db");
    let mut bare = recording("rec-1");
    bare.name = "Ride".to_string();
    bare.notes = None;
    bare.rpe = None;
    bare.paired_event_id = None;
    target.insert_recording(&bare).unwrap();

    let result = target.restore_record_json(&json).unwrap();

    assert_eq!(result.unplaced, 0);
    assert_eq!(
        words(&target, "rec-1"),
        (
            "Dawn loop".to_string(),
            Some("Cold start, legs heavy".to_string()),
            Some(7),
            Some(4242.0)
        )
    );
}

#[test]
fn a_restore_with_no_ride_waits_and_places_when_the_ride_arrives() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine(&dir, "source.db");
    let mut uploaded = recording("rec-1");
    uploaded.upload_status = "uploaded".to_string();
    uploaded = uploaded.landed("i777", false);
    source.insert_recording(&uploaded).unwrap();
    let json = backup_of(&source);

    let mut target = engine(&dir, "target.db");
    let result = target.restore_record_json(&json).unwrap();
    assert_eq!(result.unplaced, 1);
    assert!(target.get_recording("rec-1").unwrap().is_none());

    target
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('i777', 'Ride', 1, 1, 1, 1)",
            [],
        )
        .unwrap();
    crate::persistence::ride_sources::link_intervals(&target.db, "i777", "i777", 0).unwrap();
    let result = target.retry_record_restore().unwrap();

    assert_eq!(result.unplaced, 0);
    let row = target.get_recording("rec-1").unwrap().unwrap();
    assert_eq!(row.notes.as_deref(), Some("Cold start, legs heavy"));
    assert_eq!(row.rpe, Some(7));
    assert_eq!(row.paired_event_id, Some(4242.0));
    assert_eq!(row.engine_activity_id.as_deref(), Some("i777"));
    assert!(
        ride_sources::holds(
            &target.db,
            crate::persistence::SourceKind::Phone,
            "",
            "rec-1"
        )
        .unwrap()
    );
    assert_eq!(row.fit_path, "");
    assert_eq!(row.upload_status, "uploaded");
    assert!(
        target
            .next_pending_recording(i64::MAX / 2)
            .unwrap()
            .is_none(),
        "a restored row has no file and must not be uploaded"
    );
}

#[test]
fn a_restored_row_without_an_upload_id_is_never_queued() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine(&dir, "source.db");
    source.insert_recording(&recording("rec-1")).unwrap();
    let json = backup_of(&source);

    let mut target = engine(&dir, "target.db");
    target
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('rec-1', 'Ride', 1, 1, 1, 1)",
            [],
        )
        .unwrap();
    target.restore_record_json(&json).unwrap();

    let row = target.get_recording("rec-1").unwrap().unwrap();
    assert_eq!(row.upload_status, "localOnly");
    assert!(
        target
            .next_pending_recording(i64::MAX / 2)
            .unwrap()
            .is_none()
    );
}

/// Scenario: a recording's upload stopped for good on the old phone, perhaps
/// because the athlete deleted the duplicate on intervals.icu. Its original is
/// in the restored library.
///
/// Expected behaviour: the recording comes back `failed` with its reason, and
/// is not offered to the automatic queue, so only the athlete's Upload now
/// sends it. One that was only waiting still comes back `pending`.
#[test]
fn a_restored_failed_recording_stays_failed_and_a_waiting_one_stays_owed() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine(&dir, "source.db");
    let mut failed = recording("rec-1");
    failed.upload_status = "failed".to_string();
    failed.last_error = Some("rejected".to_string());
    source.insert_recording(&failed).unwrap();
    let mut waiting = recording("rec-2");
    waiting.upload_status = "pending".to_string();
    waiting.last_error = None;
    waiting.start_time += 1_000.0;
    waiting.created_at += 1_000.0;
    source.insert_recording(&waiting).unwrap();
    let json = backup_of(&source);

    let mut target = engine(&dir, "target.db");
    for id in ["rec-1", "rec-2"] {
        target
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?1, 'Ride', 1, 1, 1, 1)",
                [id],
            )
            .unwrap();
        crate::persistence::originals::keep_original(
            &target.db,
            id,
            crate::persistence::SourceKind::Phone,
            "fit",
            b"fit bytes",
            0,
        )
        .unwrap();
    }
    target.restore_record_json(&json).unwrap();

    let row = target.get_recording("rec-1").unwrap().unwrap();
    assert_eq!(row.upload_status, "failed");
    assert_eq!(row.last_error.as_deref(), Some("rejected"));
    let due = target
        .next_pending_recording(i64::MAX / 2)
        .unwrap()
        .expect("the waiting recording is still owed");
    assert_eq!(due.id, "rec-2");
    assert_eq!(due.upload_status, "pending");
}
