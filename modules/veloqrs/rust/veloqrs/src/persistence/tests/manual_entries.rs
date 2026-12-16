//! A manual entry is a row the engine writes, kept past its recording: the
//! typed values survive the upload's confirmation, an earlier build's body file
//! becomes a row once, and the record backup carries the row.

use crate::persistence::PersistentEngine;
use crate::persistence::manual_entries::{FfiManualEntry, StoredEntry};
use crate::persistence::record_backup::collect_record_payload;
use crate::persistence::recordings::FfiRecordingEntry;

const START_MS: i64 = 1_767_337_200_000; // 2026-01-02T07:00:00Z

fn engine(dir: &tempfile::TempDir, name: &str) -> PersistentEngine {
    PersistentEngine::new(dir.path().join(name).to_str().unwrap()).unwrap()
}

fn recording(id: &str) -> FfiRecordingEntry {
    FfiRecordingEntry {
        id: id.to_string(),
        kind: "manual".to_string(),
        fit_path: String::new(),
        streams_path: None,
        activity_type: "Rowing".to_string(),
        name: "Erg".to_string(),
        start_time: START_MS as f64,
        duration_seconds: 2700.0,
        distance_meters: 12_000.0,
        elevation_gain: None,
        avg_heartrate: None,
        paired_event_id: None,
        created_at: 1_767_340_000_000.0,
        upload_status: "pending".to_string(),
        retry_count: 0,
        last_attempt_at: None,
        last_error: None,
        engine_activity_id: Some(format!("local-recording-{id}")),
        athlete_id: Some("athlete-1".to_string()),
        notes: None,
        rpe: None,
        uploads: Vec::new(),
    }
}

fn typed() -> FfiManualEntry {
    FfiManualEntry {
        sport: "Rowing".to_string(),
        name: "Erg".to_string(),
        start_time: START_MS as f64,
        utc_offset_seconds: Some(3600),
        elapsed_seconds: 2700.0,
        moving_seconds: None,
        distance_meters: Some(12_000.0),
        elevation_gain: None,
        avg_heartrate: Some(141.0),
        description: Some("steady".to_string()),
        trainer: true,
        commute: false,
    }
}

fn held(e: &PersistentEngine, key: &str) -> Option<StoredEntry> {
    let ride = FfiRecordingEntry {
        engine_activity_id: Some(key.to_string()),
        ..recording("probe")
    };
    e.manual_entry_of(&ride).unwrap()
}

fn count(e: &PersistentEngine) -> i64 {
    e.db.query_row("SELECT COUNT(*) FROM manual_entries", [], |r| r.get(0))
        .unwrap()
}

/// Scenario: a manual entry is saved, and its recording is deleted after the
/// upload is confirmed.
/// Expected behaviour: the typed values stay, in the engine's units, under the
/// ride's key.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_typed_values_outlive_the_recording() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(&dir, "a.db");
    assert!(
        e.insert_manual_recording(&recording("m1"), &typed())
            .unwrap()
    );

    e.delete_recording("m1").unwrap();

    assert!(e.get_recording("m1").unwrap().is_none());
    let kept = held(&e, "local-recording-m1").expect("the entry stays");
    assert_eq!(kept.elapsed_s, 2700);
    assert_eq!(kept.distance_m, Some(12_000.0));
    assert_eq!(kept.recording_id.as_deref(), Some("m1"));
    assert!(kept.trainer);
}

/// Scenario: the same recording is saved twice, and a recording of another kind
/// is saved with typed values.
/// Expected behaviour: the second save writes nothing; a FIT recording takes no
/// values.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_save_writes_nothing_and_only_a_manual_recording_takes_values() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(&dir, "a.db");
    assert!(
        e.insert_manual_recording(&recording("m1"), &typed())
            .unwrap()
    );
    assert!(
        !e.insert_manual_recording(&recording("m1"), &typed())
            .unwrap()
    );
    assert_eq!(count(&e), 1);

    let mut fit = recording("f1");
    fit.kind = "fit".to_string();
    assert!(e.insert_manual_recording(&fit, &typed()).is_err());
    assert!(e.get_recording("f1").unwrap().is_none());
    assert_eq!(count(&e), 1);
}

/// Scenario: the ride the entry became is removed from the library.
/// Expected behaviour: its values go with the ride's other rows.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_the_ride_removes_its_entry() {
    let dir = tempfile::tempdir().unwrap();
    let mut e = engine(&dir, "a.db");
    e.insert_manual_recording(&recording("m1"), &typed())
        .unwrap();

    e.remove_activity("local-recording-m1").unwrap();

    assert_eq!(count(&e), 0);
}

fn with_body_file(dir: &tempfile::TempDir, id: &str, text: &str) -> FfiRecordingEntry {
    let file = dir.path().join(format!("{id}.manual.json"));
    std::fs::write(&file, text).unwrap();
    FfiRecordingEntry {
        streams_path: Some(file.to_string_lossy().into_owned()),
        ..recording(id)
    }
}

const BODY: &str = r#"{"type":"Rowing","name":"Erg","start_date_local":"2026-01-02T08:00:00",
    "elapsed_time":2700.4,"distance":12000,"average_heartrate":141,"description":"steady",
    "trainer":true}"#;

/// Scenario: a manual recording an earlier build saved with a body file and no
/// row.
/// Expected behaviour: adoption gives it the row, deletes the file and clears
/// its name; a second adoption changes nothing.
#[test]
fn an_old_body_file_becomes_a_row_once() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(&dir, "a.db");
    let old = with_body_file(&dir, "m1", BODY);
    let file = old.streams_path.clone().unwrap();
    e.insert_recording(&old).unwrap();

    assert_eq!(e.adopt_manual_files().unwrap(), 1);

    let row = held(&e, "local-recording-m1").expect("the row");
    assert_eq!(row.elapsed_s, 2700);
    assert_eq!(
        row.utc_offset_s,
        Some(3600),
        "the wall clock gives the offset"
    );
    assert_eq!(row.start_time, START_MS);
    assert!(!std::path::Path::new(&file).exists(), "the file is gone");
    assert_eq!(e.get_recording("m1").unwrap().unwrap().streams_path, None);
    assert_eq!(e.adopt_manual_files().unwrap(), 0);
    assert_eq!(count(&e), 1);
}

/// Scenario: a body file that is not JSON.
/// Expected behaviour: the recording keeps its file and its name, and no row is
/// written.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unreadable_body_file_leaves_the_recording_as_it_is() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(&dir, "a.db");
    let old = with_body_file(&dir, "m1", "not json");
    e.insert_recording(&old).unwrap();

    assert_eq!(e.adopt_manual_files().unwrap(), 0);

    assert_eq!(count(&e), 0);
    assert_eq!(
        e.get_recording("m1").unwrap().unwrap().streams_path,
        old.streams_path
    );
    assert!(std::path::Path::new(old.streams_path.as_deref().unwrap()).exists());
}

fn restore_into_empty(source: &PersistentEngine, dir: &tempfile::TempDir) -> PersistentEngine {
    let json = serde_json::to_string(&collect_record_payload(&source.db).unwrap()).unwrap();
    let mut target = engine(dir, "target.db");
    target
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('local-recording-m1', 'Rowing', 1, 1, 1, 1)",
            [],
        )
        .unwrap();
    target.restore_record_json(&json).unwrap();
    target
}

/// Scenario: a pending manual entry is backed up and restored into an empty
/// library that holds its ride.
/// Expected behaviour: it is pending there with its row, and no file.
#[test]
fn a_pending_entry_restores_pending_with_its_row() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine(&dir, "source.db");
    source
        .insert_manual_recording(&recording("m1"), &typed())
        .unwrap();

    let target = restore_into_empty(&source, &dir);

    let restored = target.get_recording("m1").unwrap().unwrap();
    assert_eq!(restored.upload_status, "pending");
    assert_eq!(restored.streams_path, None);
    let row = held(&target, "local-recording-m1").expect("the row");
    assert_eq!((row.elapsed_s, row.distance_m), (2700, Some(12_000.0)));
    assert!(
        target
            .next_pending_recording(i64::MAX / 2)
            .unwrap()
            .is_some()
    );
}

/// Scenario: a backup an earlier build wrote, carrying the body as text.
/// Expected behaviour: it restores to the same row.
#[test]
fn a_backup_carrying_only_the_body_restores_to_the_same_row() {
    let dir = tempfile::tempdir().unwrap();
    let source = engine(&dir, "source.db");
    source.insert_recording(&recording("m1")).unwrap();
    let mut payload = collect_record_payload(&source.db).unwrap();
    payload
        .entries
        .iter_mut()
        .find(|row| row.table == "recordings")
        .unwrap()
        .values
        .insert("manual_body".into(), BODY.into());
    let json = serde_json::to_string(&payload).unwrap();
    let mut target = engine(&dir, "target.db");
    target
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('local-recording-m1', 'Rowing', 1, 1, 1, 1)",
            [],
        )
        .unwrap();

    target.restore_record_json(&json).unwrap();

    let row = held(&target, "local-recording-m1").expect("the row");
    assert_eq!((row.elapsed_s, row.sport.as_str()), (2700, "Rowing"));
    assert_eq!(
        target.get_recording("m1").unwrap().unwrap().upload_status,
        "pending"
    );
}
