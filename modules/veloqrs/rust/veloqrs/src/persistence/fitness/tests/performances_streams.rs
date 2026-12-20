use rusqlite::params;

use super::PersistentEngine;

fn seed_activity(engine: &PersistentEngine, id: &str, track_len: Option<usize>) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES (?, 'Ride', 46.0, 46.1, 7.0, 7.1)",
            params![id],
        )
        .unwrap();
    if let Some(track_len) = track_len {
        engine
            .db
            .execute(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count)
                 VALUES (?, X'00', ?)",
                params![id, track_len as i64],
            )
            .unwrap();
    }
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

fn seed_portion(engine: &PersistentEngine, activity_id: &str, lap_time: Option<f64>) {
    engine
        .db
        .execute(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                start_index, end_index, distance_meters, lap_time)
             VALUES ('section', ?, 'same', 1, 30, 400.0, ?)",
            params![activity_id, lap_time],
        )
        .unwrap();
}

fn seed_section(engine: &PersistentEngine) {
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES ('section', 'auto', 'Section', 'Ride', '[]', 400.0, 0, 1,
                '2026-01-01T00:00:00Z', 46.0, 46.1, 7.0, 7.1)",
            [],
        )
        .unwrap();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_get_activities_needing_time_streams_lists_legacy_mismatch() {
    let engine = PersistentEngine::in_memory().unwrap();
    seed_section(&engine);

    for id in ["mismatch", "matching", "empty", "missing", "excluded"] {
        seed_activity(&engine, id, Some(40));
    }
    engine
        .store_time_stream("mismatch", &(0..43).collect::<Vec<u32>>())
        .unwrap();
    engine
        .store_time_stream("matching", &(0..40).collect::<Vec<u32>>())
        .unwrap();
    engine.store_time_stream("empty", &[]).unwrap();
    engine
        .store_time_stream("excluded", &(0..43).collect::<Vec<u32>>())
        .unwrap();
    seed_portion(&engine, "mismatch", Some(30.0));
    seed_portion(&engine, "matching", None);
    seed_portion(&engine, "empty", None);
    seed_portion(&engine, "missing", None);
    seed_portion(&engine, "excluded", None);
    engine
        .db
        .execute(
            "UPDATE section_activities SET excluded = 1 WHERE activity_id = 'excluded'",
            [],
        )
        .unwrap();

    let mut actual = engine.get_activities_needing_time_streams();
    actual.sort();
    assert_eq!(actual, ["mismatch", "missing"]);
}

#[test]
fn test_store_time_streams_flat_rejects_mismatched_track_length() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_activity(&engine, "activity", Some(40));

    engine.store_time_streams_flat(
        &["activity".to_string()],
        &(0..43).collect::<Vec<u32>>(),
        &[0],
    );

    assert!(engine.load_time_stream("activity").is_none());
    assert!(!engine.time_streams.contains(&"activity".to_string()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_store_time_streams_flat_rejects_mismatch_after_matching_stream() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_activity(&engine, "activity", Some(40));
    let matching: Vec<u32> = (0..40).collect();
    let mismatched: Vec<u32> = (0..43).collect();
    let ids = ["activity".to_string()];

    engine.store_time_streams_flat(&ids, &matching, &[0]);
    engine.store_time_streams_flat(&ids, &mismatched, &[0]);

    assert_eq!(engine.load_time_stream("activity"), Some(matching.clone()));
    assert_eq!(
        engine.time_streams.get(&"activity".to_string()),
        Some(&matching)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_store_time_streams_flat_accepts_matching_track_length() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_activity(&engine, "activity", Some(40));
    let times: Vec<u32> = (0..40).collect();

    engine.store_time_streams_flat(&["activity".to_string()], &times, &[0]);

    assert_eq!(engine.load_time_stream("activity"), Some(times));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_store_time_streams_flat_accepts_empty_stream() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_activity(&engine, "activity", Some(40));

    engine.store_time_streams_flat(&["activity".to_string()], &[], &[0]);

    assert_eq!(engine.load_time_stream("activity"), Some(Vec::new()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_store_time_streams_flat_accepts_activity_without_track() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_activity(&engine, "activity", None);

    engine.store_time_streams_flat(&["activity".to_string()], &[0, 5], &[0]);

    assert_eq!(engine.load_time_stream("activity"), Some(vec![0, 5]));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_store_time_streams_flat_reports_only_persisted_ids() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_activity(&engine, "good", Some(3));
    seed_activity(&engine, "full-disk", Some(3));
    engine
        .db
        .execute_batch(
            "CREATE TRIGGER refuse_stream BEFORE INSERT ON time_streams
             WHEN NEW.activity_id = 'full-disk'
             BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
        )
        .unwrap();
    let ids = ["good".to_string(), "full-disk".to_string()];

    let persisted = engine.store_time_streams_flat(&ids, &[0, 1, 2, 0, 1, 2], &[0, 3]);

    assert_eq!(persisted, ["good"]);
    assert!(engine.load_time_stream("full-disk").is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_set_time_streams_flat_reports_nothing_for_a_refused_insert() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_activity(&engine, "a", Some(3));
    engine
        .db
        .execute_batch(
            "CREATE TRIGGER refuse_stream BEFORE INSERT ON time_streams
             BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
        )
        .unwrap();

    assert!(
        engine
            .set_time_streams_flat(&["a".to_string()], &[0, 1, 2], &[0])
            .is_empty()
    );
}

/// Scenario: a ride the device recorded is saved under a `local-` key with a
/// track and no time stream, so detection gives it a portion with no lap time.
///
/// Expected behaviour: the backfill list leaves it out until an upload records
/// the server's id, on the activity row or on its body, and keeps every server
/// id. Upstream has nothing to fetch for a key no server has named.
#[test]
fn test_get_activities_needing_time_streams_skips_unsent_local_recording() {
    let engine = PersistentEngine::in_memory().unwrap();
    seed_section(&engine);
    for id in [
        "local-recording-unsent",
        "local-recording-sent",
        "local-recording-body-sent",
        "i100",
    ] {
        seed_activity(&engine, id, Some(40));
        seed_portion(&engine, id, None);
    }
    crate::persistence::ride_sources::link_intervals(&engine.db, "local-recording-sent", "i200", 0)
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
             VALUES ('local-recording-body-sent', 1700300000, '{}', 0)",
            [],
        )
        .unwrap();
    crate::persistence::ride_sources::link_intervals(
        &engine.db,
        "local-recording-body-sent",
        "i300",
        0,
    )
    .unwrap();

    let mut actual = engine.get_activities_needing_time_streams();
    actual.sort();
    assert_eq!(
        actual,
        ["i100", "local-recording-body-sent", "local-recording-sent"]
    );
}

fn climbing_points(n: usize) -> Vec<crate::GpsPoint> {
    (0..n)
        .map(|i| {
            crate::GpsPoint::with_elevation(46.0 + i as f64 * 1e-5, 7.0, 100.0 + 0.25 * i as f64)
        })
        .collect()
}

fn climb_of_ride(source: u8, is_lift: bool) -> (Option<f64>, Option<f64>) {
    let mut engine = PersistentEngine::in_memory().unwrap();
    seed_section(&engine);
    engine
        .add_activity("ride".into(), climbing_points(1201), "Ride".into())
        .unwrap();
    engine
        .record_elevation_source(&[("ride".to_string(), source)])
        .unwrap();
    engine
        .store_time_stream("ride", &(0..1201).collect::<Vec<u32>>())
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                start_index, end_index, distance_meters, lap_time, lap_pace)
             VALUES ('section', 'ride', 'same', 0, 1200, 400.0, 1200.0, 0.33)",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                elapsed_time, elevation_gain, sport_type)
             VALUES ('ride', 'Hill', 1767225600, 400, 1200, 1200, 300, 'Ride')",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "UPDATE sections SET is_lift = ?",
            params![i64::from(is_lift)],
        )
        .unwrap();
    let result = super::pooled::section_performances(&engine.db, "section", None);
    let lap = &result.records[0].laps[0];
    (lap.vam_m_per_h, lap.vertical_w_per_kg)
}

#[test]
fn a_lap_on_recorded_elevation_carries_its_climb_rate() {
    for source in [
        crate::persistence::ELEVATION_SOURCE_DEVICE,
        crate::persistence::ELEVATION_SOURCE_RECORDED,
    ] {
        let (vam, watts) = climb_of_ride(source, false);
        let vam = vam.expect("a climb rate");
        assert!((vam - 900.0).abs() < 1e-6, "{vam}");
        assert!((watts.expect("vertical power") - 900.0 / 3600.0 * 9.81).abs() < 1e-9);
    }
}

#[test]
fn a_lap_on_corrected_or_unknown_elevation_or_on_a_lift_has_no_climb_rate() {
    assert_eq!(
        climb_of_ride(crate::persistence::ELEVATION_SOURCE_CORRECTED, false),
        (None, None)
    );
    assert_eq!(
        climb_of_ride(crate::persistence::ELEVATION_SOURCE_UNKNOWN, false),
        (None, None)
    );
    assert_eq!(
        climb_of_ride(crate::persistence::ELEVATION_SOURCE_DEVICE, true),
        (None, None)
    );
}

/// Scenario: a one-sport section of twenty attempts on recorded elevation,
/// opened cold, then read again over another range.
///
/// Expected behaviour: the open decodes each attempt's track and clock once,
/// and a range change on the warm section decodes none.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn opening_a_section_decodes_each_attempt_once_and_a_range_change_none() {
    use crate::persistence::sections::lap_climb;
    const ATTEMPTS: usize = 20;
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("climb_decodes.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    seed_section(&engine);
    for i in 0..ATTEMPTS {
        let id = format!("ride{i}");
        engine
            .add_activity(id.clone(), climbing_points(1201), "Ride".into())
            .unwrap();
        engine
            .record_elevation_source(&[(id.clone(), crate::persistence::ELEVATION_SOURCE_DEVICE)])
            .unwrap();
        engine
            .store_time_stream(&id, &(0..1201).collect::<Vec<u32>>())
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace)
                 VALUES ('section', ?1, 'same', 0, 1200, 400.0, 1200.0, 0.33)",
                params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                    elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, 'Hill', ?2, 400, 1200, 1200, 300, 'Ride')",
                params![id, 1_767_225_600 + i as i64 * 86_400],
            )
            .unwrap();
    }
    crate::persistence::read_pool::bind(&engine.db_path);
    let read = |days: u32| {
        crate::persistence::read_pool::with_read_conn(|conn| {
            crate::persistence::screens::pooled::section_detail_performance(
                conn,
                "section",
                days,
                None,
                None,
                crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
            )
        })
        .expect("reader")
    };
    crate::persistence::read_cache::clear();
    lap_climb::reset_series_decodes();
    let cold = read(0);
    assert_eq!(lap_climb::series_decodes(), ATTEMPTS);
    assert_eq!(cold.performances.records.len(), ATTEMPTS);
    assert!(
        cold.performances
            .records
            .iter()
            .flat_map(|r| &r.laps)
            .all(|lap| lap.vam_m_per_h.is_some())
    );

    lap_climb::reset_series_decodes();
    read(90);
    assert_eq!(lap_climb::series_decodes(), 0);
}
