//! What an activity's detail read holds across the writes that follow its
//! arrival: the attach, a detect run that started before it arrived, and the
//! run after that. It prints the section ids at each step and asserts nothing.
//!
//!     cargo test -p veloqrs --features synthetic --test app_synthetic \
//!         detail_sections_measure -- --nocapture --ignored

#![cfg(feature = "synthetic")]

use std::collections::BTreeSet;

use tempfile::TempDir;
use tracematch::scenarios::{LifecycleActivity, LifecycleConfig, LifecycleCorpus};
use veloqrs::PersistentEngine;

fn store(engine: &mut PersistentEngine, activity: &LifecycleActivity) {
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

fn detect_and_apply(engine: &mut PersistentEngine) {
    let handle = engine.detect_sections_background();
    apply(engine, handle);
}

/// The apply a detection worker makes: the save with the evidence cache the
/// run built, the indicator tail, then the run's pool recorded as processed.
fn apply(engine: &mut PersistentEngine, handle: veloqrs::SectionDetectionHandle) {
    let (output, cache) = handle.recv_with_cache();
    let (sections, processed) = output.expect("the detect ran");
    engine.apply_sections_with_cache(sections, cache).unwrap();
    engine.save_processed_activity_ids(&processed).unwrap();
}

fn read(
    engine: &PersistentEngine,
    step: &str,
    id: &str,
    before: &BTreeSet<String>,
) -> BTreeSet<String> {
    let detail = engine.activity_detail_data(id, 2);
    let now: BTreeSet<String> = detail
        .matched_sections
        .iter()
        .map(|s| s.id.clone())
        .collect();
    let left: Vec<&String> = before.difference(&now).collect();
    let joined: Vec<&String> = now.difference(before).collect();
    let catalogue = engine.get_sections();
    let gone: Vec<&String> = left
        .iter()
        .copied()
        .filter(|id| !catalogue.iter().any(|s| &s.id == *id))
        .collect();
    println!(
        "  catalogue={} of the ids that left, no longer a section: {gone:?}",
        catalogue.len()
    );
    println!(
        "{step}: matched={} encounters={} cards={} left={left:?} joined={joined:?}",
        now.len(),
        detail.encounters.len(),
        detail.section_card_count,
    );
    now
}

fn corpus() -> LifecycleCorpus {
    LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 30,
        bucket_b_delta_count: 2,
        bucket_d_delta_count: 3,
        bucket_e_delta_count: 0,
        parallel_street_count: 0,
        ..LifecycleConfig::default()
    })
}

fn library(name: &str, corpus: &LifecycleCorpus) -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join(name);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    for activity in corpus.through_a() {
        store(&mut engine, activity);
    }
    detect_and_apply(&mut engine);
    println!(
        "{name}: {} sections over 30 rides",
        engine.get_sections().len()
    );
    (dir, engine)
}

#[test]
#[ignore = "measurement: prints what the detail read holds and asserts nothing"]
fn detail_sections_measure() {
    let corpus = corpus();
    let none = BTreeSet::new();

    println!("-- a ride that arrives while a detect run is going");
    let (_dir, mut engine) = library("mid_run.db", &corpus);
    store(&mut engine, &corpus.bucket_d_delta[0]);
    let running = engine.detect_sections_background();
    let ride = &corpus.bucket_b_delta[0];
    store(&mut engine, ride);
    let summary = engine.index_new_activity(&ride.id).unwrap().0;
    println!("attach: {summary:?}");
    let held = read(&engine, "after the attach", &ride.id, &none);
    apply(&mut engine, running);
    let held = read(
        &engine,
        "after the run that started before it",
        &ride.id,
        &held,
    );
    detect_and_apply(&mut engine);
    read(&engine, "after the next run", &ride.id, &held);

    println!("-- a ride attached, then folded by the next run");
    let (_dir, mut engine) = library("folded.db", &corpus);
    store(&mut engine, ride);
    engine.index_new_activity(&ride.id).unwrap();
    let held = read(&engine, "after the attach", &ride.id, &none);
    detect_and_apply(&mut engine);
    let held = read(&engine, "after the run that folds it", &ride.id, &held);
    store(&mut engine, &corpus.bucket_d_delta[0]);
    detect_and_apply(&mut engine);
    let held = read(&engine, "after a run for a later ride", &ride.id, &held);
    detect_and_apply(&mut engine);
    read(&engine, "after an idle run", &ride.id, &held);

    println!("-- a ride stored with no attach, then folded by the next run");
    let (_dir, mut engine) = library("unattached.db", &corpus);
    store(&mut engine, ride);
    detect_and_apply(&mut engine);
    read(&engine, "after the run that folds it", &ride.id, &none);

    println!("-- the same rides given to one run");
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("at_once.db").to_str().unwrap()).unwrap();
    for activity in corpus.through_a() {
        store(&mut engine, activity);
    }
    store(&mut engine, ride);
    detect_and_apply(&mut engine);
    read(&engine, "after the one run", &ride.id, &none);

    println!("-- the mid-run order with no overlap: the earlier ride's run ends first");
    let (_dir, mut engine) = library("in_turn.db", &corpus);
    store(&mut engine, &corpus.bucket_d_delta[0]);
    detect_and_apply(&mut engine);
    store(&mut engine, ride);
    engine.index_new_activity(&ride.id).unwrap();
    let held = read(&engine, "after the attach", &ride.id, &none);
    detect_and_apply(&mut engine);
    read(&engine, "after the run that folds it", &ride.id, &held);

    println!("-- mid-run arrival with no attach");
    let (_dir, mut engine) = library("mid_run_unattached.db", &corpus);
    store(&mut engine, &corpus.bucket_d_delta[0]);
    let running = engine.detect_sections_background();
    store(&mut engine, ride);
    apply(&mut engine, running);
    let held = read(
        &engine,
        "after the run that started before it",
        &ride.id,
        &none,
    );
    detect_and_apply(&mut engine);
    read(&engine, "after the next run", &ride.id, &held);
}
