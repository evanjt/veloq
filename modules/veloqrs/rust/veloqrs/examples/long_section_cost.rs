//! Times creating and reading a custom section along a long road, in a library
//! of rides that travel it plus unrelated rides.
//!
//!     cargo run --release -p veloqrs --features measure --example long_section_cost

use std::time::Instant;

use tempfile::TempDir;
use tracematch::GpsPoint;
use tracematch::matching::calculate_route_distance;
use veloqrs::PersistentEngine;
use veloqrs::sections::CreateSectionParams;

const SPACING_M: f64 = 8.0;
const ROAD_KM: f64 = 220.0;
const ON_ROAD_RIDES: usize = 40;
const OTHER_RIDES: usize = 400;

fn road(km: f64, lat0: f64, lng0: f64, seed: u64) -> Vec<GpsPoint> {
    let n = (km * 1000.0 / SPACING_M) as usize;
    let mut heading: f64 = 0.3;
    let (mut lat, mut lng) = (lat0, lng0);
    let mut s = seed;
    (0..n)
        .map(|_| {
            s = s
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            heading += ((s >> 33) as f64 / u32::MAX as f64 - 0.5) * 0.02;
            lat += SPACING_M * heading.cos() / 111_320.0;
            lng += SPACING_M * heading.sin() / (111_320.0 * lat.to_radians().cos());
            GpsPoint::new(lat, lng)
        })
        .collect()
}

fn jitter(track: &[GpsPoint], seed: u64) -> Vec<GpsPoint> {
    let mut s = seed;
    track
        .iter()
        .map(|p| {
            s = s
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let d = ((s >> 33) as f64 / u32::MAX as f64 - 0.5) * 6.0 / 111_320.0;
            GpsPoint::new(p.latitude + d, p.longitude + d)
        })
        .collect()
}

fn main() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("long.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");

    let base = road(ROAD_KM, 46.2, 7.35, 7);
    println!(
        "road: {} points, {:.0} km",
        base.len(),
        calculate_route_distance(&base) / 1000.0
    );

    let store = Instant::now();
    for i in 0..ON_ROAD_RIDES {
        engine
            .add_activity(
                format!("road-{i}"),
                jitter(&base, i as u64 + 1),
                "Ride".into(),
            )
            .expect("add");
    }
    for i in 0..OTHER_RIDES {
        let t = road(
            60.0,
            47.0 + (i % 20) as f64 * 0.05,
            8.0 + (i / 20) as f64 * 0.05,
            1000 + i as u64,
        );
        engine
            .add_activity(format!("other-{i}"), t, "Ride".into())
            .expect("add");
    }
    println!(
        "library: {} rides ({} on the road), stored in {} ms",
        ON_ROAD_RIDES + OTHER_RIDES,
        ON_ROAD_RIDES,
        store.elapsed().as_millis()
    );

    let source = engine.get_gps_track("road-0").expect("track");
    for km in [20.0_f64, 100.0, 199.0] {
        let end = ((km * 1000.0 / SPACING_M) as usize).min(source.len() - 1);
        let polyline: Vec<GpsPoint> = source[..=end].to_vec();
        let distance = calculate_route_distance(&polyline);
        let create = Instant::now();
        let id = engine
            .create_section(CreateSectionParams {
                sport_type: "Ride".into(),
                polyline: polyline.clone(),
                distance_meters: distance,
                name: None,
                source_activity_id: Some("road-0".into()),
                start_index: Some(0),
                end_index: Some(end as u32),
            })
            .expect("create");
        let create_ms = create.elapsed().as_millis();
        let read = Instant::now();
        let section = engine.get_section_by_id(&id).expect("section");
        let read_ms = read.elapsed().as_secs_f64() * 1000.0;
        println!(
            "{km:>4.0} km section: {} points, create+match {create_ms} ms, {} traversals, read {read_ms:.1} ms ({} points back)",
            polyline.len(),
            section.visit_count,
            section.polyline.len()
        );
    }
}
