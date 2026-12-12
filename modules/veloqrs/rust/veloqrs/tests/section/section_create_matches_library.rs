//! A new section is matched against every ride that travels it, however many
//! rides the library holds.
//!
//! Run: `cargo test --test section -p veloqrs -- section_create_matches_library::`

use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::GpsPoint;
use tracematch::matching::calculate_route_distance;
use veloqrs::PersistentEngine;
use veloqrs::sections::CreateSectionParams;

const ON_ROAD: usize = 70;
const ELSEWHERE: usize = 30;

fn road(points: usize, lat0: f64, lng0: f64, jitter_seed: u64) -> Vec<GpsPoint> {
    let mut s = jitter_seed;
    (0..points)
        .map(|i| {
            s = s
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let jitter = ((s >> 33) as f64 / u32::MAX as f64 - 0.5) * 4.0 / 111_320.0;
            GpsPoint::new(lat0 + i as f64 * 0.0001 + jitter, lng0 + jitter)
        })
        .collect()
}

/// Scenario: a library holds more rides on one road than are matched in one
/// batch, among rides that never come near it, and a section is cut from one
/// of the road rides.
///
/// Expected behaviour: every road ride counts one traversal, and no other ride
/// is touched.
#[test]
fn a_cut_over_a_library_larger_than_one_batch_counts_every_ride_on_it() {
    let tmp = TempDir::new().expect("temp dir");
    let path = tmp.path().join("library.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    for i in 0..ON_ROAD {
        engine
            .add_activity(
                format!("road-{i:03}"),
                road(400, 46.2, 7.35, i as u64 + 1),
                "Ride".into(),
            )
            .expect("add road ride");
    }
    for i in 0..ELSEWHERE {
        engine
            .add_activity(
                format!("away-{i:03}"),
                road(400, 47.0 + i as f64 * 0.1, 8.5, 1000 + i as u64),
                "Ride".into(),
            )
            .expect("add away ride");
    }

    let source = engine.get_gps_track("road-000").expect("source track");
    let polyline: Vec<GpsPoint> = source[50..=350].to_vec();
    let id = engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".into(),
            distance_meters: calculate_route_distance(&polyline),
            polyline,
            name: None,
            source_activity_id: Some("road-000".into()),
            start_index: Some(50),
            end_index: Some(350),
        })
        .expect("create");

    let db = Connection::open(&path).expect("open");
    let mut rows = db
        .prepare("SELECT activity_id FROM section_activities WHERE section_id = ?")
        .expect("prepare");
    let mut matched: Vec<String> = rows
        .query_map([&id], |row| row.get(0))
        .expect("query")
        .map(|r| r.expect("row"))
        .collect();
    matched.sort();
    let expected: Vec<String> = (0..ON_ROAD).map(|i| format!("road-{i:03}")).collect();
    assert_eq!(matched, expected);
}
