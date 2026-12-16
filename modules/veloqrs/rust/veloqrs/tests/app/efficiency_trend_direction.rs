//! Scenario: the efficiency card states how heart rate at a matched pace
//! changed. Heart rate is regressed on the day and on speed together, so an
//! effort set that only changed pace is not a change.
//!
//! Expected behaviour: a falling heart rate at one pace is a fall of that many
//! beats over the window, a pace change at one heart rate is no change, and the
//! count the card prints is the efforts the regression actually used.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test app -p veloqrs -- efficiency_trend_direction::`

use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::types::ActivityMetrics;
use veloqrs::{EfficiencyDirection, PersistentEngine};

/// The section is 800 m, so a lap time is four fifths of its pace per km.
const SECTION_METRES: f64 = 800.0;

fn track() -> Vec<GpsPoint> {
    (0..60)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0002,
            longitude: 7.0,
            elevation: None,
        })
        .collect()
}

/// A section travelled once a day, each effort at the pace and heart rate
/// given. `efforts` is `(pace_secs_per_km, avg_hr)`.
fn engine_with_efforts(dir: &TempDir, efforts: &[(f64, f64)]) -> PersistentEngine {
    let path = dir.path().join("routes.db");
    let mut engine = PersistentEngine::new(path.to_str().expect("utf-8")).expect("open");

    for (i, _) in efforts.iter().enumerate() {
        let id = format!("a{i}");
        engine
            .add_activity(id.clone(), track(), "Ride".into())
            .expect("add");
        engine
            .set_activity_metrics(vec![ActivityMetrics {
                activity_id: id.clone(),
                name: format!("Effort {i}"),
                date: 1_700_000_000 + (i as i64) * 86_400,
                distance: 1000.0,
                moving_time: 300,
                elapsed_time: 300,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".into(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("metrics");
    }

    let conn = Connection::open(&path).expect("open");
    let polyline = serde_json::to_string(&track()).expect("polyline");
    conn.execute(
        "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                               distance_meters, disabled, version, source_activity_id)
         VALUES ('auto1', 'auto', 'Church Hill', 'Ride', ?1, 800.0, 0, 1, NULL)",
        rusqlite::params![polyline],
    )
    .expect("section");

    for (i, (pace, hr)) in efforts.iter().enumerate() {
        let lap_time = pace * SECTION_METRES / 1000.0;
        conn.execute(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace, avg_hr, excluded)
             VALUES ('auto1', ?1, 'same', 0, 60, ?2, ?3, ?4, ?5, 0)",
            rusqlite::params![format!("a{i}"), SECTION_METRES, lap_time, pace / 60.0, hr],
        )
        .expect("traversal");
    }

    drop(engine);
    drop(conn);
    let mut engine = PersistentEngine::new(path.to_str().expect("utf-8")).expect("reopen");
    engine.load().expect("catalogue");
    engine
}

fn flat_series(paces: [f64; 8]) -> Vec<(f64, f64)> {
    paces.iter().map(|p| (*p, 150.0)).collect()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn slowing_down_at_the_same_heart_rate_is_no_change() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with_efforts(
        &dir,
        &flat_series([300.0, 310.0, 320.0, 330.0, 340.0, 350.0, 360.0, 370.0]),
    );

    let trend = engine
        .get_section_efficiency_trend("auto1", "Ride")
        .expect("eight efforts are a trend");

    assert_eq!(trend.direction, EfficiencyDirection::Flat);
    assert!(
        trend.hr_change_bpm.abs() < 1e-6,
        "heart rate did not move at any pace: {}",
        trend.hr_change_bpm
    );
}

#[test]
fn a_falling_heart_rate_at_the_same_pace_is_an_improvement() {
    let dir = TempDir::new().expect("tempdir");
    let efforts: Vec<(f64, f64)> = (0..8)
        .map(|i| (300.0, 150.0 - 2.0 * f64::from(i)))
        .collect();
    let mut engine = engine_with_efforts(&dir, &efforts);

    let trend = engine
        .get_section_efficiency_trend("auto1", "Ride")
        .expect("eight efforts are a trend");

    assert_eq!(trend.direction, EfficiencyDirection::Improving);
    assert_eq!(trend.efforts_needed, 0);
    assert!(
        (trend.hr_change_bpm + 14.0).abs() < 0.5,
        "150 to 136 at one pace is fourteen beats: {}",
        trend.hr_change_bpm
    );
    assert!((trend.reference_pace_secs_per_km.expect("a pace") - 300.0).abs() < 1e-6);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn speeding_up_at_the_same_heart_rate_is_no_change() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with_efforts(
        &dir,
        &flat_series([370.0, 360.0, 350.0, 340.0, 330.0, 320.0, 310.0, 300.0]),
    );

    let trend = engine
        .get_section_efficiency_trend("auto1", "Ride")
        .expect("eight efforts are a trend");

    assert_eq!(trend.direction, EfficiencyDirection::Flat);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_count_is_the_efforts_the_regression_used() {
    let dir = TempDir::new().expect("tempdir");
    // The second effort is 15 s/km, faster than the 60 s/km floor, so the
    // series drops it and the sentence must not count it.
    let mut efforts: Vec<(f64, f64)> = (0..8)
        .map(|i| (300.0, 150.0 - 2.0 * f64::from(i)))
        .collect();
    efforts.insert(1, (15.0, 150.0));
    let mut engine = engine_with_efforts(&dir, &efforts);

    let trend = engine
        .get_section_efficiency_trend("auto1", "Ride")
        .expect("eight surviving efforts are a trend");

    assert_eq!(
        trend.points.len(),
        8,
        "the implausible pace is filtered out"
    );
    assert_eq!(
        trend.effort_count, 8,
        "the count is the points regressed, not the rows read"
    );
}

/// The athlete named the section, and the name lives on the named overlay
/// rather than on the detected row. The card titles the trend with it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_trend_carries_the_name_the_athlete_gave_the_section() {
    let dir = TempDir::new().expect("tmp");
    let mut engine = engine_with_efforts(&dir, &[(300.0, 150.0), (300.0, 148.0), (300.0, 146.0)]);
    engine
        .set_section_name("auto1", Some("Col du Test"))
        .expect("name the section");

    let trend = engine
        .get_section_efficiency_trend("auto1", "Ride")
        .expect("three efforts are a trend");

    assert_eq!(trend.section_name, "Col du Test");
}
