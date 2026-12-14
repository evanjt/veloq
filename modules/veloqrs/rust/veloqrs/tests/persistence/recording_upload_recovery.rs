use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::persistence::recordings::UploadTransition;

#[test]
fn a_synced_upload_that_disappears_can_retry_without_another_local_copy() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let track: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0002,
            longitude: 7.0,
            elevation: None,
        })
        .collect();
    for id in ["local-recording", "i-old"] {
        engine
            .add_activity(id.to_string(), track.clone(), "Ride".to_string())
            .unwrap();
    }
    let conn = Connection::open(&path).unwrap();
    conn.execute(
        "INSERT INTO recordings (
            id, fit_path, activity_type, name, start_time, duration_seconds, distance_meters,
            created_at, upload_status, intervals_activity_id, engine_activity_id, engine_reconciled
        ) VALUES ('r1', 'ride.fit', 'Ride', 'Ride', 1, 20, 100, 1, 'uploaded', 'i-old', 'local-recording', 1)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO ride_uploads (activity_id, target, state, upstream_ref, linked)
         VALUES ('local-recording', 'intervals', 'uploaded', 'i-old', 1)",
        [],
    )
    .unwrap();

    assert!(engine.record_upload("local-recording", "i-old").unwrap());
    let canonical = engine
        .get_recording("r1")
        .unwrap()
        .unwrap()
        .engine_activity_id
        .unwrap();
    assert_eq!(canonical, "i-old");
    let rejected = UploadTransition::Rejected {
        install: 0.0,
        error: "intervals.icu no longer has this activity".to_string(),
    };
    assert!(
        engine
            .transition_recording("r1", &rejected, 2_000)
            .unwrap()
            .applied
    );
    let rejected = engine.get_recording("r1").unwrap().unwrap();
    assert_eq!(rejected.upload_status, "failed");
    assert_eq!(rejected.intervals_activity_id, None);
    assert!(!rejected.engine_reconciled);
    assert_eq!(rejected.fit_path, "ride.fit");
    assert!(engine.next_pending_recording(10_000).unwrap().is_none());
    assert_eq!(engine.activity_id_for_intervals_id("i-old"), None);

    let landed = UploadTransition::Uploaded {
        install: 0.0,
        upstream_ref: Some("i-new".to_string()),
    };
    for transition in [UploadTransition::Requeue, UploadTransition::Begin, landed] {
        let answer = engine.transition_recording("r1", &transition, 0).unwrap();
        assert!(answer.applied, "{transition:?} was refused: {answer:?}");
    }
    // The landing linked the stored row in the same write, so there is
    // nothing left for a reconcile to write.
    assert!(
        engine
            .get_recording("r1")
            .unwrap()
            .unwrap()
            .engine_reconciled
    );
    assert!(!engine.record_upload(&canonical, "i-new").unwrap());
    assert_eq!(engine.activity_count(), 1);
    assert_eq!(
        engine.activity_id_for_intervals_id("i-new"),
        Some(canonical.clone())
    );
    assert_eq!(engine.activity_id_for_intervals_id("i-old"), None);
    drop(engine);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.load().unwrap();
    assert_eq!(engine.get_activity_ids(), vec![canonical]);
    let recording = engine.get_recording("r1").unwrap().unwrap();
    assert_eq!(recording.upload_status, "uploaded");
    assert_eq!(recording.intervals_activity_id.as_deref(), Some("i-new"));
    assert!(recording.engine_reconciled);
}

/// Scenario: a section's line is cut from the provisional ride, and the server's
/// copy of it is too short to carry that line, so the duplicate is kept.
/// Expected behaviour: the ride is not marked reconciled, so the recording
/// stays until the duplicate is gone.
#[test]
fn a_kept_provisional_duplicate_leaves_the_recording_unreconciled() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let long: Vec<GpsPoint> = (0..60)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0002,
            longitude: 7.0,
            elevation: None,
        })
        .collect();
    engine
        .add_activity("prov".to_string(), long.clone(), "Ride".to_string())
        .unwrap();
    engine
        .add_activity("server".to_string(), long[..3].to_vec(), "Ride".to_string())
        .unwrap();
    let conn = Connection::open(&path).unwrap();
    conn.execute(
        "DELETE FROM ride_sources WHERE activity_id = 'prov' AND kind = 'intervals'",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES ('server', 'intervals', 'i-9', 0)",
        [],
    )
    .unwrap();
    let blob = veloqrs::persistence::codec::serialize_track_points(&long[10..40]);
    conn.execute(
        "INSERT INTO sections
             (id, name, sport_type, section_type, polyline_blob, distance_meters,
              visit_count, created_at, source_activity_id, start_index, end_index,
              bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
              representative_activity_id, rep_start_index, rep_end_index, geometry_source)
         VALUES ('s1', 'Section 1', 'Ride', 'auto', ?, 1000.0, 1, datetime('now'),
                 'prov', 10, 39, 0, 0, 0, 0, 'prov', 10, 40, 'exact')",
        [blob],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO section_activities
             (section_id, activity_id, start_index, end_index, distance_meters, excluded)
         VALUES ('s1', 'prov', 10, 40, 1000.0, 0)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO recordings (
            id, fit_path, activity_type, name, start_time, duration_seconds, distance_meters,
            created_at, upload_status, intervals_activity_id, engine_activity_id, engine_reconciled
        ) VALUES ('r1', 'ride.fit', 'Ride', 'Ride', 1, 20, 100, 1, 'uploaded', 'i-9', 'prov', 0)",
        [],
    )
    .unwrap();

    for _ in 0..2 {
        assert!(!engine.reconcile_recording_upload("r1").unwrap());
        assert!(
            !engine
                .get_recording("r1")
                .unwrap()
                .unwrap()
                .engine_reconciled
        );
        assert!(engine.get_gps_track("prov").is_some());
    }
}
