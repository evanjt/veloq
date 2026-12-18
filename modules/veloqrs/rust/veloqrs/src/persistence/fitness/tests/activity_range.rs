//! Scenario: the activity page asks for the figures of a brushed part of one
//! stored activity.
//!
//! Expected behaviour: the part's figures are worked out from the stored
//! streams by the functions that work out the whole ride's, so the whole range
//! agrees with the ride, a half gives that half's figures, a range past the end
//! is clamped, a range with no samples answers nothing, and a figure whose
//! stream is missing is absent.

use super::{FfiActivityRange as ActivityRange, activity_range};
use crate::fit::synthetic::{Activity, Sample, SessionTotals, Thresholds, outdoor_ride};
use crate::net::garmin::ingest::ingest_into;
use crate::net::garmin::wire::ListedActivity;
use crate::persistence::PersistentEngine;
use crate::persistence::origin::garmin_source_key;
use serde_json::json;
use tempfile::TempDir;

const GARMIN_ID: i64 = 24_686_966_034;
const SECONDS: u32 = 120;

fn listed() -> ListedActivity {
    serde_json::from_value(json!({
        "activityId": GARMIN_ID,
        "activityName": "Hill ride",
        "startTimeLocal": "2026-03-14 09:00:00",
        "startTimeGMT": "2026-03-14 07:00:00",
        "activityType": {"typeKey": "cycling"},
        "duration": 120.0,
        "elapsedDuration": 120.0,
        "distance": 595.0
    }))
    .unwrap()
}

/// Two minutes at 1 Hz and 5 m/s: flat on 100 W and 120 bpm for a minute, then
/// a 1 m/s climb on 300 W with the heart rate rising a beat a second.
fn ride(power: bool) -> Activity {
    let mut ride = outdoor_ride();
    ride.samples = (0..SECONDS)
        .map(|at| {
            let second_half = at >= 60;
            Sample {
                at,
                position: None,
                altitude: Some(500.0 + f64::from(at.saturating_sub(60))),
                heart_rate: Some(if second_half {
                    (120 + at - 60) as u8
                } else {
                    120
                }),
                cadence: Some(90),
                distance: Some(f64::from(at) * 5.0),
                speed: Some(5.0),
                power: power.then_some(if second_half { 300 } else { 100 }),
                temperature: None,
            }
        })
        .collect();
    ride.totals = SessionTotals {
        elapsed_secs: Some(120.0),
        timer_secs: Some(120.0),
        distance: Some(595.0),
        max_heart_rate: Some(179),
        ..SessionTotals::default()
    };
    ride.thresholds = Some(Thresholds {
        ftp: Some(250),
        threshold_hr: Some(170),
        max_hr: Some(190),
        resting_hr: Some(50),
        ..Thresholds::default()
    });
    ride
}

fn stored(power: bool) -> (TempDir, PersistentEngine, String) {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("routes.db").to_str().unwrap()).unwrap();
    ingest_into(&mut engine, false, &listed(), &ride(power).to_fit()).expect("stored");
    (dir, engine, garmin_source_key(GARMIN_ID))
}

fn near(got: Option<f64>, want: f64, tolerance: f64) {
    let got = got.expect("a figure");
    assert!((got - want).abs() <= tolerance, "{got} != {want}");
}

fn range(engine: &PersistentEngine, key: &str, from: u32, to: u32) -> Option<ActivityRange> {
    activity_range(&engine.db, key, from, to)
}

#[test]
fn the_whole_range_agrees_with_the_ride() {
    let (_dir, engine, key) = stored(true);
    let whole = range(&engine, &key, 0, SECONDS - 1).expect("figures");
    let body: serde_json::Value =
        serde_json::from_str(&engine.get_activity_body(&key).unwrap()).unwrap();

    near(
        whole.max_heart_rate,
        body["max_heartrate"].as_f64().unwrap(),
        0.0,
    );
    near(whole.distance, body["distance"].as_f64().unwrap(), 0.0);
    near(
        whole.normalised_power,
        body["icu_weighted_avg_watts"].as_f64().unwrap(),
        0.001,
    );
    near(whole.elapsed_seconds, 119.0, 0.0);
    near(whole.moving_seconds, 119.0, 0.0);
}

#[test]
fn the_second_half_gives_the_figures_worked_out_by_hand() {
    let (_dir, engine, key) = stored(true);
    let half = range(&engine, &key, 60, 119).expect("figures");

    near(half.elapsed_seconds, 59.0, 0.0);
    near(half.moving_seconds, 59.0, 0.0);
    near(half.distance, 295.0, 0.0);
    near(half.climb, 59.0, 2.0);
    near(half.descent, 0.0, 0.0);
    near(half.average_grade, 59.0 / 295.0 * 100.0, 0.001);
    near(half.average_heart_rate, 149.5, 0.0);
    near(half.max_heart_rate, 179.0, 0.0);
    near(half.average_watts, 300.0, 0.0);
    near(half.max_watts, 300.0, 0.0);
    near(half.normalised_power, 300.0, 0.001);
    near(half.average_speed, 5.0, 0.0);
    near(half.average_cadence, 90.0, 0.0);
    assert_eq!(half.pace, None, "a ride is read as a speed");
}

#[test]
fn a_range_past_the_end_is_clamped() {
    let (_dir, engine, key) = stored(true);
    let clamped = range(&engine, &key, 60, 10_000).expect("figures");
    assert_eq!(Some(clamped), range(&engine, &key, 60, SECONDS - 1));
}

#[test]
fn a_range_with_no_samples_answers_nothing() {
    let (_dir, engine, key) = stored(true);
    assert_eq!(range(&engine, &key, 500, 600), None);
    assert_eq!(range(&engine, &key, 70, 60), None);
    assert_eq!(range(&engine, &key_of_nothing(), 0, 10), None);
}

fn key_of_nothing() -> String {
    "src.missing".to_owned()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_no_power_stream_gives_no_power_figure() {
    let (_dir, engine, key) = stored(false);
    let half = range(&engine, &key, 60, 119).expect("figures");
    assert_eq!(half.average_watts, None);
    assert_eq!(half.max_watts, None);
    assert_eq!(half.normalised_power, None);
    near(half.max_heart_rate, 179.0, 0.0);
}

#[test]
fn a_single_sample_has_a_point_and_no_span() {
    let (_dir, engine, key) = stored(true);
    let one = range(&engine, &key, 70, 70).expect("figures");
    near(one.elapsed_seconds, 0.0, 0.0);
    near(one.max_heart_rate, 130.0, 0.0);
    assert_eq!(
        one.normalised_power, None,
        "shorter than the rolling window"
    );
    assert_eq!(one.average_grade, None, "no distance to divide by");
}
