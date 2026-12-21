//! A custom section hides the auto sections it covers. That question used to be
//! answered from TypeScript, one FFI call per auto section, each rebuilding the
//! same R-tree over the custom polyline and each decoding a polyline the engine
//! already held. The engine answers it in one read now, so this pins what the
//! answer is: the fraction of the *auto* section lying within the custom one,
//! strictly above the threshold.
//!
//! Run: `cargo test --test app -p veloqrs -- superseded_lookup_is_one_call::`

use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::sections::CreateSectionParams;

const THRESHOLD_M: f64 = 50.0;
const OVERLAP: f64 = 0.8;

struct Setup {
    engine: PersistentEngine,
    _tmp: TempDir,
}

fn setup() -> Setup {
    let tmp = TempDir::new().expect("temp dir");
    let path = tmp.path().join("superseded.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine new");
    Setup { engine, _tmp: tmp }
}

/// `count` points ~55 m apart along a meridian, starting at `lat`.
fn line(lat: f64, lng: f64, count: usize) -> Vec<GpsPoint> {
    (0..count)
        .map(|i| GpsPoint::new(lat + i as f64 * 0.0005, lng))
        .collect()
}

fn create(engine: &mut PersistentEngine, polyline: Vec<GpsPoint>, custom: bool) -> String {
    let distance = tracematch::matching::calculate_route_distance(&polyline);
    engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline,
            distance_meters: distance,
            name: None,
            source_activity_id: custom.then(|| "act-1".to_string()),
            start_index: custom.then_some(0),
            end_index: custom.then_some(19),
        })
        .expect("create section")
}

#[test]
fn an_auto_section_the_custom_one_covers_is_returned() {
    let mut s = setup();
    let auto = create(&mut s.engine, line(46.0, 7.0, 20), false);
    let custom = create(&mut s.engine, line(46.0, 7.0, 20), true);

    let found = s
        .engine
        .find_superseded_auto_sections(&custom, THRESHOLD_M, OVERLAP);

    assert_eq!(found, vec![auto]);
}

#[test]
fn an_already_superseded_auto_section_is_not_returned_again() {
    let mut s = setup();
    create(&mut s.engine, line(46.0, 7.0, 20), false);
    create(&mut s.engine, line(46.0, 7.0, 20), true);

    let second = create(&mut s.engine, line(46.0, 7.0, 20), true);
    let found = s
        .engine
        .find_superseded_auto_sections(&second, THRESHOLD_M, OVERLAP);

    assert!(found.is_empty(), "expected nothing, got {found:?}");
}
