//! What the export trim would do, before it is switched on.
//!
//! The radius is meaningless as a number. The athlete needs to know how many
//! of their rides it reaches and how many it would leave out of the archive
//! altogether, and the home itself is a guess the app makes and the athlete
//! confirms. Both are reads over stored endpoints and bounding boxes, so no
//! track blob is decoded to answer either.
//!
//! Synthetic coordinates only.

use tempfile::TempDir;
use veloqrs::{GpsPoint, PersistentEngine};

const HOME_LAT: f64 = 46.2333;
const HOME_LNG: f64 = 7.36;

/// Roughly `metres` north of home.
fn north(metres: f64) -> GpsPoint {
    GpsPoint {
        latitude: HOME_LAT + metres / 111_320.0,
        longitude: HOME_LNG,
        elevation: None,
    }
}

fn ride(metres: &[f64]) -> Vec<GpsPoint> {
    metres.iter().map(|m| north(*m)).collect()
}

fn engine(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("routes.db");
    PersistentEngine::new(path.to_str().unwrap()).expect("engine")
}

/// One ride from the door, one from the next suburb, one from another valley.
fn three_rides(dir: &TempDir) -> PersistentEngine {
    let mut engine = engine(dir);
    engine
        .add_activity(
            "door".into(),
            ride(&[10.0, 600.0, 1200.0, 400.0, 8.0]),
            "Ride".into(),
        )
        .expect("door");
    engine
        .add_activity(
            "suburb".into(),
            ride(&[300.0, 1400.0, 2000.0, 900.0, 350.0]),
            "Ride".into(),
        )
        .expect("suburb");
    engine
        .add_activity(
            "away".into(),
            ride(&[5000.0, 6000.0, 7000.0, 5200.0]),
            "Ride".into(),
        )
        .expect("away");
    engine
}

#[test]
fn the_preview_counts_only_the_rides_the_radius_reaches() {
    let dir = TempDir::new().unwrap();
    let engine = three_rides(&dir);
    // (label, radius in metres, rides the radius touches)
    let cases = [
        (
            "the_preview_counts_only_the_rides_the_radius_reaches",
            100.0,
            1,
        ),
        ("the_off_position_reaches_nothing", 0.0, 0),
    ];
    for (label, radius, touched) in cases {
        let preview = engine
            .export_privacy_preview(HOME_LAT, HOME_LNG, radius)
            .expect("preview");

        assert_eq!(preview.with_track, 3, "{label}");
        assert_eq!(preview.touched, touched, "{label}");
        assert_eq!(preview.dropped, 0, "{label}");
    }
}

#[test]
fn a_ride_that_never_leaves_the_radius_is_counted_as_dropped() {
    let dir = TempDir::new().unwrap();
    let mut engine = three_rides(&dir);
    engine
        .add_activity(
            "backyard".into(),
            ride(&[10.0, 40.0, 25.0, 15.0]),
            "Ride".into(),
        )
        .expect("backyard");

    let preview = engine
        .export_privacy_preview(HOME_LAT, HOME_LNG, 100.0)
        .expect("preview");

    assert_eq!(preview.with_track, 4);
    assert_eq!(preview.touched, 2);
    assert_eq!(preview.dropped, 1);
}

#[test]
fn a_ride_that_passes_the_door_mid_way_is_counted_as_touched() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine(&dir);
    engine
        .add_activity(
            "loop".into(),
            ride(&[2000.0, 1000.0, 5.0, 1000.0, 2000.0]),
            "Ride".into(),
        )
        .expect("loop");

    let preview = engine
        .export_privacy_preview(HOME_LAT, HOME_LNG, 100.0)
        .expect("preview");

    assert_eq!(preview.with_track, 1);
    assert_eq!(preview.touched, 1);
    assert_eq!(preview.dropped, 0);
}

#[test]
fn the_preview_counts_by_the_displaced_zone_the_export_cuts() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine(&dir);
    engine
        .set_settings(&[("__export_zone_seed".to_string(), "7".to_string())])
        .expect("seed");
    // Sixteen rides leave from 120 m out, beyond a 100 m circle around home,
    // each heading away along its own bearing.
    for step in 0..16 {
        let bearing = std::f64::consts::TAU * f64::from(step) / 16.0;
        let at = |metres: f64| GpsPoint {
            latitude: HOME_LAT + metres * bearing.cos() / 111_320.0,
            longitude: HOME_LNG
                + metres * bearing.sin() / (111_320.0 * HOME_LAT.to_radians().cos()),
            elevation: None,
        };
        engine
            .add_activity(
                format!("out-{step}"),
                vec![at(120.0), at(3000.0), at(6000.0)],
                "Ride".into(),
            )
            .expect("ride");
    }

    let preview = engine
        .export_privacy_preview(HOME_LAT, HOME_LNG, 100.0)
        .expect("preview");

    assert_eq!(preview.with_track, 16);
    assert!(
        preview.touched >= 1,
        "the zone reaches past the plain circle"
    );
    assert!(preview.touched < 16, "the zone is not the whole ring");
}

#[test]
fn the_preview_names_the_zone_the_map_draws() {
    let dir = TempDir::new().unwrap();
    let engine = three_rides(&dir);

    let on = engine
        .export_privacy_preview(HOME_LAT, HOME_LNG, 100.0)
        .expect("preview");
    let off = engine
        .export_privacy_preview(HOME_LAT, HOME_LNG, 0.0)
        .expect("preview");

    assert!(
        (130.0..=160.0).contains(&on.zone_radius_m),
        "{}",
        on.zone_radius_m
    );
    let north_m = (on.zone_lat - HOME_LAT) * 111_320.0;
    let east_m = (on.zone_lng - HOME_LNG) * 111_320.0 * HOME_LAT.to_radians().cos();
    let moved = north_m.hypot(east_m);
    assert!((30.0..=60.0).contains(&moved), "{moved}");
    assert_eq!(off.zone_radius_m, 0.0);
}

#[test]
fn a_radius_written_before_the_seed_existed_gets_one_at_launch() {
    let dir = TempDir::new().unwrap();
    drop(engine(&dir));
    let path = dir.path().join("routes.db");
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute(
            "INSERT INTO settings (key, value, updated_at)
             VALUES ('__export_privacy_radius_m', '200', 0)",
            [],
        )
        .unwrap();

    let reopened = engine(&dir);
    let seed = reopened
        .get_setting("__export_zone_seed")
        .unwrap()
        .expect("a held radius has a seed after launch");
    drop(reopened);

    assert_eq!(
        engine(&dir).get_setting("__export_zone_seed").unwrap(),
        Some(seed),
        "a later launch keeps the seed"
    );
}

#[test]
fn a_launch_with_no_radius_still_draws_a_seed_and_keeps_it() {
    let dir = TempDir::new().unwrap();
    drop(engine(&dir));
    let seed = engine(&dir)
        .get_setting("__export_zone_seed")
        .unwrap()
        .expect("an unanswered library has a seed after launch");
    assert_eq!(
        engine(&dir).get_setting("__export_zone_seed").unwrap(),
        Some(seed),
        "a later launch keeps the seed"
    );
}
