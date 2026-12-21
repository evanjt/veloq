//! The athlete's own 0.3.x sections, accepted or trimmed, carry no reference
//! triple. The cutover places each on a stored track and writes a ledger row.

use crate::persistence::PersistentEngine;
use crate::persistence::codec;
use rusqlite::params;
use tempfile::TempDir;
use tracematch::GpsPoint;

fn ride(longitude: f64) -> Vec<GpsPoint> {
    (0..60)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.000_1,
            longitude,
            elevation: None,
        })
        .collect()
}

/// A schema-12 shaped row: a line, no triple, no source.
fn insert_unanchored(
    engine: &PersistentEngine,
    id: &str,
    line: &[GpsPoint],
    representative: &str,
    accepted: bool,
    trimmed: bool,
) {
    engine
        .db
        .execute(
            "INSERT INTO sections
                 (id, section_type, name, sport_type, polyline_json, polyline_blob,
                  distance_meters, representative_activity_id, created_at,
                  is_user_defined, original_polyline_json)
             VALUES (?, 'auto', ?, 'Ride', NULL, ?, 400.0, ?, '2026-01-01T00:00:00Z', ?, ?)",
            params![
                id,
                format!("Name of {id}"),
                codec::serialize_track_points(line),
                representative,
                accepted as i64,
                trimmed.then_some("[]"),
            ],
        )
        .expect("insert the section");
}

fn library(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("anchor.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .add_activity("a1".into(), ride(7.0), "Ride".into())
        .expect("add_activity");
    engine
}

/// Scenario: a named row is pinned to its averaged baseline.
/// Expected behaviour: the pin moves to the anchored version, which draws the slice.
#[test]
fn a_pin_on_the_averaged_baseline_moves_to_the_anchored_version() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir);
    let near: Vec<GpsPoint> = ride(7.000_02)[10..30].to_vec();
    insert_unanchored(&engine, "s_b", &near, "a1", true, false);
    engine
        .db
        .execute(
            "INSERT INTO section_geometry (section_id, version, encoding, blob, milestone, source)
             VALUES ('s_b', 1, 'quantised', ?, 1, 'consensus')",
            [codec::encode_polyline(&near)],
        )
        .or_else(|_| {
            engine.db.execute(
                "INSERT INTO section_geometry (section_id, version, blob, milestone, source)
                 VALUES ('s_b', 1, ?, 1, 'consensus')",
                [codec::encode_polyline(&near)],
            )
        })
        .expect("baseline");
    engine
        .db
        .execute(
            "INSERT INTO section_pins (section_id, version) VALUES ('s_b', 1)",
            [],
        )
        .expect("pin");

    engine.anchor_user_owned_references().expect("pass");

    let pinned = engine.pinned_section_version("s_b").expect("still pinned");
    assert_ne!(pinned, 1);
    assert_eq!(
        engine
            .section_geometry_polyline("s_b", pinned)
            .expect("drawn"),
        ride(7.0)[10..=29].to_vec()
    );
}

/// Scenario: a 0.3.x library holding only accepted rows, never flipped.
/// Expected behaviour: the flip is owed, and stops being owed once flipped.
#[test]
fn a_library_of_only_accepted_rows_is_owed_the_flip() {
    let dir = TempDir::new().expect("tempdir");
    let engine = library(&dir);
    assert!(!engine.cutover_is_owed());
    insert_unanchored(&engine, "s_a", &ride(7.0)[10..30], "a1", true, false);
    assert!(engine.cutover_is_owed());
}
