//! A detect with nothing new is no step for the debounce.
//!
//! The debounce counts arrivals. A detect that finds every activity already
//! processed and no cluster owing a recompute has no evidence to offer, so it
//! must leave the visible catalogue, the pending ledger and the registry as
//! the last ingest left them. A run of idle syncs would otherwise confirm a
//! change one ride began to make until it fired.

use std::collections::HashMap;

use rusqlite::params;
use tempfile::TempDir;
use tracematch::{FrequentSection, GpsPoint};

use crate::persistence::PersistentEngine;

/// A line of `n` points running north from `lat`, about 11 m apart.
fn line_at(lat: f64, n: u32) -> Vec<GpsPoint> {
    (0..n)
        .map(|i| GpsPoint::new(lat + f64::from(i) * 0.000_1, 7.0))
        .collect()
}

/// The ground the first ingest holds.
fn orchard() -> Vec<GpsPoint> {
    line_at(46.0, 40)
}

/// A raw detection cut on `line`, every member riding the whole of it.
fn cut(line: Vec<GpsPoint>, members: &[&str]) -> FrequentSection {
    let distance = tracematch::matching::calculate_route_distance(&line);
    FrequentSection {
        id: "raw".to_string(),
        name: None,
        sport_type: "Ride".to_string(),
        distance_meters: distance,
        point_density: vec![members.len() as u32; line.len()],
        representative_activity_id: members[0].to_string(),
        representative_range: Some((0, line.len() as u32 - 1)),
        representative_reversed: false,
        activity_ids: members.iter().map(|m| m.to_string()).collect(),
        visit_count: members.len() as u32,
        activity_portions: members
            .iter()
            .map(|m| tracematch::SectionPortion {
                activity_id: m.to_string(),
                start_index: 0,
                end_index: line.len() as u32 - 1,
                distance_meters: distance,
                direction: tracematch::Direction::Same,
            })
            .collect(),
        polyline: line,
        activity_traces: HashMap::new(),
        confidence: 0.9,
        observation_count: members.len() as u32,
        average_spread: 4.0,
        scale: None,
        is_user_defined: false,
        stability: 1.0,
        elevation_gain_m: None,
        avg_grade_percent: None,
        version: 0,
        updated_at: None,
        created_at: None,
        enrichment: Default::default(),
        rank: None,
    }
}

/// Midnight UTC on a day of 2026, as the store keeps a start date.
const fn day(n: i64) -> i64 {
    1_767_225_600 + n * 86_400
}

fn store(engine: &mut PersistentEngine, id: &str, date: i64, track: Vec<GpsPoint>) {
    engine
        .add_activity(id.into(), track, "Ride".into())
        .expect("add_activity");
    engine
        .update_activity_metadata(id, Some(date), None, None, None)
        .expect("update_activity_metadata");
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

/// Apply `raw` as an ingest's batch and mark every stored activity processed,
/// as a sync does.
fn ingest(engine: &mut PersistentEngine, raw: Vec<FrequentSection>) {
    engine.apply_sections(raw).expect("apply_sections");
    let ids: Vec<String> = engine.activity_metadata.keys().cloned().collect();
    engine
        .save_processed_activity_ids(&ids)
        .expect("save_processed_activity_ids");
}

/// One sync's detect and apply, as the blocking callers run it.
fn redetect(engine: &mut PersistentEngine) {
    let handle = engine.detect_sections_background();
    let (sections, processed) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).expect("apply_sections");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save_processed_activity_ids");
}

fn visible_ids(engine: &PersistentEngine) -> Vec<String> {
    let mut ids: Vec<String> = engine.sections.iter().map(|s| s.id.clone()).collect();
    ids.sort();
    ids
}

/// Scenario: a catalogue stands over three tracks, then credentials are held
/// so every one of them is owed its elevation, and a recompute is owed. The
/// detect cannot short-circuit, so it reaches the worker with an empty pool.
/// Expected behaviour: the detect keeps the standing catalogue.
#[test]
fn a_wholly_owed_library_keeps_its_catalogue_through_a_detect() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let mut engine =
        PersistentEngine::new(dir.path().join("owed.db").to_str().unwrap()).expect("engine");
    store(&mut engine, "orchard-1", day(1), orchard());
    store(&mut engine, "orchard-2", day(2), orchard());
    store(&mut engine, "orchard-3", day(3), orchard());
    ingest(
        &mut engine,
        vec![cut(orchard(), &["orchard-1", "orchard-2", "orchard-3"])],
    );
    let standing = visible_ids(&engine);
    assert!(!standing.is_empty(), "the orchard forms a section");

    let _creds = crate::net::sync::test_credentials();
    assert!(engine.detect_pool_ids().is_empty());
    let digest = super::super::section_config_digest(&engine.section_config);
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO evidence_cache (id, config_digest, folded_ids, cache, updated_at, dirty_clusters)
             VALUES (1, ?1, x'00', x'00', 0, 1)",
            params![digest],
        )
        .expect("owe a recompute");
    engine.mark_evidence_cache_unrestored();

    redetect(&mut engine);

    assert_eq!(visible_ids(&engine), standing);
}
