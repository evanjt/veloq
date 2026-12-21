//! Scenario: one corridor travelled by both a ride and a run, detected pooled.
//! Expected behaviour: the ground is ONE neutral section that lists under both
//! sports, while every effort comparison stays inside a single sport.
//!
//! This gates the query layer, not the detector. Invariant 2 says
//! `section.sport_type` is a derived attribute of one ground, so a filter that
//! reads it as a key hides a section from a sport that genuinely traverses it,
//! and a ranking that reads it compares a run's lap against a ride's.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test section_synthetic -- section_sport_membership::`

#![cfg(feature = "synthetic")]

use std::collections::BTreeSet;

use tempfile::TempDir;
use veloqrs::PersistentEngine;

const RIDE: &str = "Ride";
const RUN: &str = "Run";

/// Seed one section on shared ground: four rides and three runs, all with lap
/// times. Runs are made far slower than rides, so a ranking that mixed the two
/// would report a ride's time as the runs' best.
fn seed_shared_section(db_path: &std::path::Path) {
    let raw = rusqlite::Connection::open(db_path).expect("raw open");
    raw.execute(
        "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES ('sec-shared', 'auto', 'Ride', '[]', 1000.0)",
        [],
    )
    .expect("insert section");

    let add = |id: &str, sport: &str, lap: f64, day: i64| {
        raw.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES (?1, ?2, 46.0, 46.1, 7.0, 7.1)",
            rusqlite::params![id, sport],
        )
        .expect("insert activity");
        raw.execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?1, ?2, 1000.0, 600, 600, 10.0, ?3)",
            rusqlite::params![id, 1_600_000_000_i64 + day * 86_400, sport],
        )
        .expect("insert metrics");
        raw.execute(
            "INSERT INTO section_activities
             (section_id, activity_id, direction, start_index, end_index, distance_meters, lap_time, lap_pace)
             VALUES ('sec-shared', ?1, 'same', 0, 10, 1000.0, ?2, 1.0)",
            rusqlite::params![id, lap],
        )
        .expect("insert traversal");
    };

    for i in 0..4 {
        add(&format!("ride-{i}"), RIDE, 100.0 + i as f64, i);
    }
    for i in 0..3 {
        add(&format!("run-{i}"), RUN, 500.0 + i as f64, 10 + i);
    }
}

/// A record belongs to the sport that set it. Rides here are five times faster
/// than runs over the same ground, so a pooled best would deny every run a PR
/// forever.
#[test]
fn a_record_is_earned_against_the_same_sport() {
    let dir = TempDir::new().unwrap();
    let db_path = dir.path().join("pr.db");
    let engine = PersistentEngine::new(db_path.to_str().unwrap()).expect("engine");
    seed_shared_section(&db_path);
    engine
        .recompute_activity_indicators()
        .expect("recompute_activity_indicators");

    let ids: Vec<String> = (0..4)
        .map(|i| format!("ride-{i}"))
        .chain((0..3).map(|i| format!("run-{i}")))
        .collect();
    let prs: BTreeSet<String> = engine
        .get_activity_indicators(&ids)
        .into_iter()
        .filter(|i| i.indicator_type == "section_pr")
        .map(|i| i.activity_id)
        .collect();

    assert!(
        prs.contains("run-0"),
        "the fastest run set no record: its 500s lap was judged against the rides' 100s over the same ground (PRs: {prs:?})"
    );
    assert!(
        prs.contains("ride-0"),
        "the fastest ride set no record (PRs: {prs:?})"
    );
    assert!(
        !prs.contains("run-1") && !prs.contains("ride-1"),
        "only the fastest effort in each sport is a record (PRs: {prs:?})"
    );
}
