//! Integration tests for the local FIT strength parser and its storage path.
//!
//! Covers:
//!   1. `parse_fit_strength_sets` error branches (empty / malformed bytes)
//!   2. `store_exercise_sets` -> `get_exercise_sets` roundtrip on a real DB,
//!      exercising the same persistence path a recorded session's upload
//!      takes after a successful parse.
//!
//! Run: `cargo test --test app -p veloqrs -- strength_fit_parser::`

use std::path::PathBuf;
use tempfile::TempDir;
use veloqrs::fit::FitExerciseSet;
use veloqrs::fit::parse::parse_fit_strength_sets;
use veloqrs::{ActivityMetrics, FitOutcome, PersistentEngine};

#[test]
fn parse_empty_bytes_reports_empty_error() {
    let err = parse_fit_strength_sets(&[]).expect_err("empty input should error");
    assert!(
        format!("{}", err).to_lowercase().contains("empty"),
        "unexpected error: {}",
        err
    );
}

#[test]
fn parse_malformed_bytes_reports_decode_error() {
    // 16 zero bytes is a non-empty but invalid FIT header.
    let err = parse_fit_strength_sets(&[0u8; 16]).expect_err("malformed input should error");
    assert!(
        format!("{}", err).to_lowercase().contains("decode"),
        "unexpected error: {}",
        err
    );
}

#[test]
fn store_and_read_back_exercise_sets() {
    let tmp = TempDir::new().expect("temp dir");
    let path: PathBuf = tmp.path().join("test.db");
    let path_str = path.to_str().unwrap().to_string();
    let engine = PersistentEngine::new(&path_str).expect("engine new");

    let activity_id = "test-activity-1";
    let sets = vec![
        // Bench Press, 10 reps at 60kg, active
        FitExerciseSet {
            set_order: 0,
            exercise_category: 0,
            exercise_name: None,
            set_type: 0,
            repetitions: Some(10),
            weight_kg: Some(60.0),
            duration_secs: None,
            start_time: Some(1_700_000_000),
            corrected_from: None,
            side: None,
        },
        // Rest
        FitExerciseSet {
            set_order: 1,
            exercise_category: 0,
            exercise_name: None,
            set_type: 1,
            repetitions: None,
            weight_kg: None,
            duration_secs: Some(60.0),
            start_time: Some(1_700_000_060),
            corrected_from: None,
            side: None,
        },
        // Squat, 8 reps at 100kg
        FitExerciseSet {
            set_order: 2,
            exercise_category: 28,
            exercise_name: Some(3),
            set_type: 0,
            repetitions: Some(8),
            weight_kg: Some(100.0),
            duration_secs: None,
            start_time: Some(1_700_000_120),
            corrected_from: None,
            side: None,
        },
    ];

    engine
        .store_exercise_sets(activity_id, &sets)
        .expect("store ok");
    engine
        .mark_fit_outcome(activity_id, FitOutcome::Parsed)
        .expect("mark processed");

    assert!(
        engine
            .is_fit_processed(activity_id)
            .expect("is_fit_processed")
    );

    let read_back = engine.get_exercise_sets(activity_id).expect("read ok");
    assert_eq!(read_back.len(), 3, "expected 3 sets");
    assert_eq!(read_back[0].set_order, 0);
    assert_eq!(read_back[0].exercise_category, 0);
    assert_eq!(read_back[0].repetitions, Some(10));
    assert_eq!(read_back[0].weight_kg, Some(60.0));

    assert_eq!(read_back[1].set_type, 1, "rest set preserved");
    assert_eq!(read_back[1].duration_secs, Some(60.0));

    assert_eq!(read_back[2].exercise_category, 28, "Squat preserved");
    assert_eq!(read_back[2].exercise_name, Some(3));
    assert_eq!(read_back[2].weight_kg, Some(100.0));
}

/// An activity is retried until it settles. `get_unprocessed_strength_ids` is
/// the queue, and only a recorded outcome takes an activity out of it, so a
/// download that failed for a retryable reason must record nothing.
#[test]
fn only_a_recorded_outcome_leaves_the_retry_queue() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db = dir.path().join("fit_queue.db");
    let mut engine = PersistentEngine::new(db.to_str().unwrap()).expect("engine");

    strength_metrics(
        &mut engine,
        &db,
        &[
            ("settled_with_sets", "WeightTraining"),
            ("settled_empty", "WeightTraining"),
            ("settled_absent", "WeightTraining"),
            ("failed_download", "WeightTraining"),
        ],
    );

    engine
        .mark_fit_outcome("settled_with_sets", FitOutcome::Parsed)
        .expect("mark parsed");
    engine
        .mark_fit_outcome("settled_empty", FitOutcome::Empty)
        .expect("mark empty");
    engine
        .mark_fit_outcome("settled_absent", FitOutcome::Absent)
        .expect("mark absent");

    let unprocessed = engine.get_unprocessed_strength_ids().expect("unprocessed");
    assert_eq!(
        unprocessed,
        vec!["failed_download".to_string()],
        "an activity whose download failed must stay in the queue, and every \
         settled verdict must leave it"
    );

    assert!(
        engine.is_fit_processed("settled_empty").expect("processed"),
        "a FIT that genuinely carries no sets is settled, not pending"
    );
    assert!(
        !engine.is_fit_processed("failed_download").expect("pending"),
        "a failed download must not read as processed"
    );
}

/// Store `ids` as activities intervals.icu sends, which is where the FIT
/// download fetches them from.
fn strength_metrics(engine: &mut PersistentEngine, db: &std::path::Path, ids: &[(&str, &str)]) {
    let metrics = ids
        .iter()
        .enumerate()
        .map(|(i, (id, sport))| ActivityMetrics {
            activity_id: (*id).to_string(),
            name: (*id).to_string(),
            date: 1_700_000_000 + i as i64 * 86_400,
            distance: 0.0,
            moving_time: 3600,
            elapsed_time: 3600,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: (*sport).to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        })
        .collect();
    engine.set_activity_metrics(metrics).expect("metrics");
    let conn = rusqlite::Connection::open(db).expect("open the library");
    conn.execute(
        "INSERT INTO library_sources (kind, enabled, added_at) VALUES ('intervals', 1, 0)
             ON CONFLICT(kind) DO UPDATE SET enabled = 1, removed_at = NULL",
        [],
    )
    .expect("connect intervals.icu");
    for (id, _) in ids {
        conn.execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
             VALUES (?1, 'intervals', ?1, 0)",
            [id],
        )
        .expect("held by intervals.icu");
    }
}

#[test]
fn an_empty_library_asks_for_nothing() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db = dir.path().join("fit_none.db");
    let engine = PersistentEngine::new(db.to_str().unwrap()).expect("engine");
    assert!(
        engine
            .get_unprocessed_strength_ids()
            .expect("unprocessed")
            .is_empty()
    );
}

/// Scenario: the queue took a list of ids, and a non-empty list skipped the
/// sport filter, so a caller that passed a ride's id was told the ride was a
/// strength activity owed a FIT download.
///
/// Expected behaviour: the queue is the engine's own, every strength activity
/// with no recorded outcome, newest first, and no ride. The sport is a column,
/// so the filter sits in the SQL beside the one on `fit_file_status`.
#[test]
fn every_unsettled_strength_activity_is_owed_and_no_ride_is() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db = dir.path().join("fit_ride.db");
    let mut engine = PersistentEngine::new(db.to_str().unwrap()).expect("engine");

    strength_metrics(
        &mut engine,
        &db,
        &[
            ("lifted_a", "WeightTraining"),
            ("rode", "Ride"),
            ("lifted_b", "WeightTraining"),
            ("lifted_settled", "WeightTraining"),
        ],
    );
    engine
        .mark_fit_outcome("lifted_settled", FitOutcome::Parsed)
        .expect("mark parsed");

    let queue = engine.get_unprocessed_strength_ids().expect("unprocessed");
    assert_eq!(queue, vec!["lifted_b".to_string(), "lifted_a".to_string()]);
}
