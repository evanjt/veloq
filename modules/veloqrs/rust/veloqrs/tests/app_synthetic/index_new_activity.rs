//! Cheap per-activity indexing after ingest.
//!
//! Scenario: a library already has detected sections, then one new activity
//! arrives over the same corridor (the background push handler path).
//! Expected behaviour: index_new_activity attaches the activity to the
//! existing sections via junction rows, schedules regroup, and is
//! idempotent on re-delivery, all without a full re-detection.

#![cfg(feature = "synthetic")]

use tempfile::TempDir;
use tracematch::scenarios::{LifecycleConfig, LifecycleCorpus};
use veloqrs::PersistentEngine;

/// Scenario: a detect run is going when two more rides are stored; the second is
/// indexed at once and its page shows its sections.
/// Expected behaviour: the run's apply leaves that ride on every section it had
/// that is still in the catalogue, since the run's pool never held it.
#[test]
fn apply_keeps_rows_of_a_ride_stored_after_the_run_started() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("apply_keeps_late_ride.db");

    let corpus = LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 30,
        bucket_b_delta_count: 2,
        bucket_d_delta_count: 0,
        bucket_e_delta_count: 0,
        parallel_street_count: 0,
        ..LifecycleConfig::default()
    });

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let store = |engine: &mut PersistentEngine,
                 activity: &tracematch::scenarios::LifecycleActivity| {
        engine
            .add_activity(
                activity.id.clone(),
                activity.gps_points.clone(),
                activity.sport_type.clone(),
            )
            .unwrap();
        engine
            .update_activity_metadata(
                &activity.id,
                Some(activity.start_date_unix),
                None,
                None,
                None,
            )
            .unwrap();
    };
    for activity in corpus.through_a() {
        store(&mut engine, activity);
    }
    let (sections, _) = engine
        .detect_sections_background()
        .recv()
        .expect("the detect ran");
    engine.apply_sections(sections).unwrap();

    store(&mut engine, &corpus.bucket_b_delta[1]);
    let running = engine.detect_sections_background();

    let late = &corpus.bucket_b_delta[0];
    store(&mut engine, late);
    engine.index_new_activity(&late.id).unwrap();
    let mut held: Vec<String> = engine
        .get_sections_for_activity(&late.id)
        .iter()
        .map(|s| s.id.clone())
        .collect();
    held.sort();
    assert!(!held.is_empty(), "the attach must give the ride sections");

    let (output, update) = running.recv_with_cache();
    let (sections, _) = output.expect("the run finished");
    engine.apply_sections_with_cache(sections, update).unwrap();
    let catalogue: std::collections::HashSet<String> =
        engine.get_sections().iter().map(|s| s.id.clone()).collect();

    let mut after: Vec<String> = engine
        .get_sections_for_activity(&late.id)
        .iter()
        .map(|s| s.id.clone())
        .collect();
    after.sort();
    let expected: Vec<String> = held
        .into_iter()
        .filter(|id| catalogue.contains(id))
        .collect();
    assert!(
        !expected.is_empty(),
        "the run must keep a section the ride was on"
    );
    assert_eq!(after, expected, "the apply took the ride's rows");
}

fn store_lifecycle(
    engine: &mut PersistentEngine,
    activity: &tracematch::scenarios::LifecycleActivity,
) {
    engine
        .add_activity(
            activity.id.clone(),
            activity.gps_points.clone(),
            activity.sport_type.clone(),
        )
        .unwrap();
    engine
        .update_activity_metadata(
            &activity.id,
            Some(activity.start_date_unix),
            None,
            None,
            None,
        )
        .unwrap();
}

/// The apply a detection worker makes: the save with the run's evidence cache,
/// then the run's pool recorded as processed.
fn apply_as_the_worker(engine: &mut PersistentEngine, handle: veloqrs::SectionDetectionHandle) {
    let (output, update) = handle.recv_with_cache();
    let (sections, processed) = output.expect("the detect ran");
    engine.apply_sections_with_cache(sections, update).unwrap();
    engine.save_processed_activity_ids(&processed).unwrap();
}

fn matched_section_ids(engine: &PersistentEngine, activity_id: &str) -> Vec<String> {
    let mut ids: Vec<String> = engine
        .activity_detail_data(activity_id, 2)
        .matched_sections
        .iter()
        .map(|s| s.id.clone())
        .collect();
    ids.sort();
    ids
}

/// Scenario: two libraries built alike. In one, a ride is stored after the
/// earlier ride's run has applied; in the other, it is stored while that run is
/// going, and the next run folds it.
/// Expected behaviour: once the run that folds it has applied, the ride's page
/// carries the same sections in both, since a ride stored after a run's pool was
/// read is outside that run and the next run folds it whole.
#[test]
fn a_ride_stored_mid_run_is_folded_whole_by_the_next_run() {
    let corpus = LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 30,
        bucket_b_delta_count: 2,
        bucket_d_delta_count: 3,
        bucket_e_delta_count: 0,
        parallel_street_count: 0,
        ..LifecycleConfig::default()
    });
    let earlier = &corpus.bucket_d_delta[0];
    let ride = &corpus.bucket_b_delta[0];
    let library = |dir: &TempDir, name: &str| {
        let path = dir.path().join(name);
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        for activity in corpus.through_a() {
            store_lifecycle(&mut engine, activity);
        }
        let handle = engine.detect_sections_background();
        apply_as_the_worker(&mut engine, handle);
        engine
    };

    let dir = TempDir::new().unwrap();
    let mut in_turn = library(&dir, "in_turn.db");
    store_lifecycle(&mut in_turn, earlier);
    let handle = in_turn.detect_sections_background();
    apply_as_the_worker(&mut in_turn, handle);
    store_lifecycle(&mut in_turn, ride);
    in_turn.index_new_activity(&ride.id).unwrap();
    let handle = in_turn.detect_sections_background();
    apply_as_the_worker(&mut in_turn, handle);
    let expected = matched_section_ids(&in_turn, &ride.id);
    assert!(!expected.is_empty(), "the ride must lie on sections");

    let mut mid_run = library(&dir, "mid_run.db");
    store_lifecycle(&mut mid_run, earlier);
    let running = mid_run.detect_sections_background();
    store_lifecycle(&mut mid_run, ride);
    mid_run.index_new_activity(&ride.id).unwrap();
    apply_as_the_worker(&mut mid_run, running);
    let handle = mid_run.detect_sections_background();
    apply_as_the_worker(&mut mid_run, handle);

    assert_eq!(
        matched_section_ids(&mid_run, &ride.id),
        expected,
        "the ride stored mid-run lost sections the next run should fold it onto"
    );
}

/// Scenario: a first detection is folding a pool when a time stream is stored
/// for one of its rides, then the run applies.
/// Expected behaviour: the ride is not marked processed, since the run cut it
/// without that clock, so the next run reads it again.
#[test]
fn a_time_stream_stored_while_a_run_folds_leaves_its_ride_unprocessed() {
    let corpus = LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 30,
        bucket_b_delta_count: 0,
        bucket_d_delta_count: 0,
        bucket_e_delta_count: 0,
        parallel_street_count: 0,
        ..LifecycleConfig::default()
    });
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("stream_mid_run.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    for activity in corpus.through_a() {
        store_lifecycle(&mut engine, activity);
    }
    let pooled = corpus.through_a()[0];

    let running = engine.detect_sections_background();
    let clock: Vec<u32> = (0..pooled.gps_points.len() as u32).collect();
    let stored = engine.store_time_streams_flat(&[pooled.id.clone()], &clock, &[0]);
    assert_eq!(stored, vec![pooled.id.clone()]);
    apply_as_the_worker(&mut engine, running);

    assert_eq!(engine.activities_awaiting_detection().unwrap(), 1);
    let handle = engine.detect_sections_background();
    let (output, _) = handle.recv_with_cache();
    let (_, pool) = output.expect("the next run read the ride again");
    assert!(pool.contains(&pooled.id));
}

/// Scenario: as above, with the ride's track replaced by another in the
/// window.
/// Expected behaviour: the same: the run's cut of the old track is not taken
/// as the ride's detection.
#[test]
fn a_track_replaced_while_a_run_folds_leaves_its_ride_unprocessed() {
    let corpus = LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 30,
        bucket_b_delta_count: 0,
        bucket_d_delta_count: 0,
        bucket_e_delta_count: 0,
        parallel_street_count: 0,
        ..LifecycleConfig::default()
    });
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("track_mid_run.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    for activity in corpus.through_a() {
        store_lifecycle(&mut engine, activity);
    }
    let pooled = corpus.through_a()[0];

    let running = engine.detect_sections_background();
    let mut other = pooled.gps_points.clone();
    other.truncate(other.len() / 2);
    engine
        .add_activity(pooled.id.clone(), other, pooled.sport_type.clone())
        .unwrap();
    apply_as_the_worker(&mut engine, running);

    assert_eq!(engine.activities_awaiting_detection().unwrap(), 1);
}
