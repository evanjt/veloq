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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn indexes_new_activity_against_existing_sections() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("index_new_activity.db");
    let db_path_str = path.to_str().unwrap();

    let corpus = LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 30,
        bucket_b_delta_count: 1,
        bucket_d_delta_count: 3,
        bucket_e_delta_count: 0,
        parallel_street_count: 0,
        ..LifecycleConfig::default()
    });

    let mut engine = PersistentEngine::new(db_path_str).unwrap();

    for activity in corpus.through_a() {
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

    let handle = engine.detect_sections_background();
    let (sections, _) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).unwrap();
    assert!(
        !engine.get_sections().is_empty(),
        "expected sections from 30 overlapping tracks"
    );

    let new_activity = &corpus.bucket_b_delta[0];
    engine
        .add_activity(
            new_activity.id.clone(),
            new_activity.gps_points.clone(),
            new_activity.sport_type.clone(),
        )
        .unwrap();

    let (summary, _) = engine.index_new_activity(&new_activity.id).unwrap();
    assert!(
        summary.matched_sections >= 1,
        "new corridor activity should match at least one existing section; got {:?}",
        summary
    );
    assert!(
        summary.inserted_portions >= 1,
        "expected junction rows: {:?}",
        summary
    );
    assert!(
        summary.regroup_scheduled,
        "ingest sets groups_dirty, so indexing must regroup"
    );
    assert!(
        !summary.indicators_recomputed,
        "the worker refreshes indicators when its groups swap: {:?}",
        summary
    );

    let attached = engine.get_sections_for_activity(&new_activity.id);
    assert_eq!(
        attached.len() as u32,
        summary.matched_sections,
        "junction rows must make the activity queryable via get_sections_for_activity"
    );

    let in_memory_has_activity = engine
        .get_sections()
        .iter()
        .any(|s| s.activity_ids.iter().any(|id| id == &new_activity.id));
    assert!(
        in_memory_has_activity,
        "refresh_section_in_memory must expose the new activity on the in-memory section"
    );

    // Re-delivered webhook: same result, no duplicate rows.
    let (again, _) = engine.index_new_activity(&new_activity.id).unwrap();
    assert_eq!(again.matched_sections, summary.matched_sections);
    assert_eq!(again.inserted_portions, summary.inserted_portions);
    let attached_again = engine.get_sections_for_activity(&new_activity.id);
    assert_eq!(attached_again.len(), attached.len());
}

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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn returns_empty_summary_for_unknown_or_tiny_activity() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("index_empty.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();

    let (summary, _) = engine.index_new_activity("does-not-exist").unwrap();
    assert_eq!(summary.matched_sections, 0);
    assert_eq!(summary.inserted_portions, 0);
    assert!(!summary.regroup_scheduled);
}
