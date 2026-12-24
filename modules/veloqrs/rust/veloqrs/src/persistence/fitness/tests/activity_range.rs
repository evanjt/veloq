//! Scenario: the activity page asks for the figures of a brushed part of one
//! stored activity.
//!
//! Expected behaviour: the part's figures are worked out from the stored
//! streams by the functions that work out the whole ride's, so the whole range
//! agrees with the ride, a half gives that half's figures, a range past the end
//! is clamped, a range with no samples answers nothing, and a figure whose
//! stream is missing is absent.

use super::{FfiActivityRange as ActivityRange, activity_range};
use crate::FfiCadenceUnit;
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
    stored_ride(&ride(power))
}

fn stored_ride(activity: &Activity) -> (TempDir, PersistentEngine, String) {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("routes.db").to_str().unwrap()).unwrap();
    ingest_into(&mut engine, &listed(), &activity.to_fit()).expect("stored");
    (dir, engine, garmin_source_key(GARMIN_ID))
}

/// A cycling activity at 3 m/s with one sample at each second in `ats`, and the
/// distance `distance` gives for that second.
fn sampled_ride(ats: &[u32], distance: impl Fn(u32) -> f64) -> Activity {
    let mut ride = outdoor_ride();
    ride.samples = ats
        .iter()
        .map(|&at| Sample {
            at,
            position: None,
            altitude: None,
            heart_rate: None,
            cadence: None,
            distance: Some(distance(at)),
            speed: Some(3.0),
            power: None,
            temperature: None,
        })
        .collect();
    ride.totals = SessionTotals {
        elapsed_secs: ats.last().map(|&at| f64::from(at)),
        ..SessionTotals::default()
    };
    ride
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
    // A minute at 100 W then a minute at 300 W: a steady part's normalised
    // power is its power, and the whole lies between the two.
    near(
        range(&engine, &key, 0, 59).unwrap().normalised_power,
        100.0,
        1e-9,
    );
    near(
        range(&engine, &key, 60, SECONDS - 1)
            .unwrap()
            .normalised_power,
        300.0,
        1e-9,
    );
    let np = whole.normalised_power.expect("a normalised power");
    assert!(np > 200.0 && np < 300.0, "{np}");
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

/// Scenario: 90 s with no sample in the middle of a 1 Hz track, the distance
/// still counting at 3 m/s across it.
///
/// Expected behaviour: the gap's time counts as moving, because the distance
/// covered over it is at a moving pace, so the average speed is the pace the
/// distance and the time together give.
#[test]
fn a_gap_that_covers_distance_counts_its_time() {
    let ats: Vec<u32> = (0..60).chain(150..210).collect();
    let (_dir, engine, key) = stored_ride(&sampled_ride(&ats, |at| f64::from(at) * 3.0));
    let whole = range(&engine, &key, 0, (ats.len() - 1) as u32).expect("figures");

    near(whole.moving_seconds, 209.0, 0.0);
    near(whole.average_speed, 3.0, 0.001);
}

/// Scenario: samples 12 s apart at 3 m/s, with the distance advancing across
/// every gap.
///
/// Expected behaviour: each gap is judged by the distance it covers, so the
/// whole span is moving and the average speed is 3 m/s.
#[test]
fn samples_twelve_seconds_apart_still_have_moving_time() {
    let ats: Vec<u32> = (0..12).map(|i| i * 12).collect();
    let (_dir, engine, key) = stored_ride(&sampled_ride(&ats, |at| f64::from(at) * 3.0));
    let whole = range(&engine, &key, 0, (ats.len() - 1) as u32).expect("figures");

    near(whole.moving_seconds, 132.0, 0.0);
    near(whole.average_speed, 3.0, 0.001);
}

/// Scenario: the same 90 s gap, but the distance stops with the recorder's
/// samples, so the athlete stood still in it.
///
/// Expected behaviour: the stopped gap is not moving time, and the average
/// speed is the pace of the two moving halves.
#[test]
fn a_gap_with_no_distance_is_not_moving_time() {
    let ats: Vec<u32> = (0..60).chain(150..210).collect();
    let distance = |at: u32| match at {
        0..60 => f64::from(at) * 3.0,
        60..150 => 177.0,
        _ => 177.0 + f64::from(at - 150) * 3.0,
    };
    let (_dir, engine, key) = stored_ride(&sampled_ride(&ats, distance));
    let whole = range(&engine, &key, 0, (ats.len() - 1) as u32).expect("figures");

    near(whole.moving_seconds, 118.0, 0.0);
    near(whole.average_speed, 3.0, 0.001);
}

/// FIT sport number for running.
const SPORT_RUNNING: u8 = 1;

fn with_cadence(mut activity: Activity, cadence: u8) -> Activity {
    for sample in &mut activity.samples {
        sample.cadence = Some(cadence);
    }
    activity
}

/// Scenario: a run and a ride, each recorded at a cadence of 85 in the unit its
/// sport stores it in: strides a minute for a run, revolutions for a ride.
///
/// Expected behaviour: the run's range answers its cadence in steps a minute,
/// twice the stored strides, and the ride's answers the stored revolutions.
#[test]
fn a_range_answers_cadence_in_the_unit_its_sport_counts_in() {
    let mut run = ride(false);
    run.sport = SPORT_RUNNING;
    let (_dir, engine, key) = stored_ride(&with_cadence(run, 85));
    let on_foot = range(&engine, &key, 0, SECONDS - 1).expect("figures");
    near(on_foot.average_cadence, 170.0, 0.0);
    assert_eq!(on_foot.cadence_unit, FfiCadenceUnit::StepsPerMinute);

    let (_dir, engine, key) = stored_ride(&with_cadence(ride(false), 85));
    let cycling = range(&engine, &key, 0, SECONDS - 1).expect("figures");
    near(cycling.average_cadence, 85.0, 0.0);
    assert_eq!(cycling.cadence_unit, FfiCadenceUnit::Rpm);
}

/// A cycling activity with one sample at each second in `ats`, each the sample
/// `sample` gives for its second.
fn timed_ride(ats: &[u32], sample: impl Fn(u32) -> Sample) -> Activity {
    let mut ride = outdoor_ride();
    ride.samples = ats.iter().map(|&at| sample(at)).collect();
    ride.totals = SessionTotals {
        elapsed_secs: ats.last().map(|&at| f64::from(at)),
        ..SessionTotals::default()
    };
    ride
}

/// Scenario: a part of a ride whose readings do not all count alike, one case
/// for each way a figure goes wrong: a coast of zero cadence among the riding,
/// a dropout of zero heart rate, a real 0 W among the power, and a recorder
/// that logs power every seven seconds after a stretch logged each second.
///
/// Expected behaviour: a zero cadence or heart rate is no reading and is left
/// out of its mean, a 0 W reading stays in the average power, and each reading
/// weighs the seconds it stands for, so a seven-second sample weighs seven times
/// a one-second sample. The last reading of a part stands for one second, as it
/// does in the zone times, which puts the uneven case at 160.4 W rather than 160.
#[test]
fn a_range_mean_weighs_each_reading_by_the_seconds_it_stands_for() {
    let coasting = timed_ride(&(0..80).collect::<Vec<u32>>(), |at| Sample {
        at,
        distance: Some(f64::from(at) * 3.0),
        speed: Some(3.0),
        heart_rate: Some(120),
        cadence: Some(if at < 60 { 90 } else { 0 }),
        ..Sample::default()
    });
    let dropout = timed_ride(&(0..80).collect::<Vec<u32>>(), |at| Sample {
        at,
        distance: Some(f64::from(at) * 3.0),
        speed: Some(3.0),
        heart_rate: Some(if at < 60 { 120 } else { 0 }),
        ..Sample::default()
    });
    let zero_watts = timed_ride(&(0..60).collect::<Vec<u32>>(), |at| Sample {
        at,
        distance: Some(f64::from(at) * 3.0),
        speed: Some(3.0),
        power: Some(if at < 30 { 0 } else { 200 }),
        ..Sample::default()
    });
    let uneven_ats: Vec<u32> = (0..300).chain((300..1000).step_by(7)).collect();
    let uneven = timed_ride(&uneven_ats, |at| Sample {
        at,
        distance: Some(f64::from(at) * 3.0),
        speed: Some(3.0),
        power: Some(if at < 300 { 300 } else { 100 }),
        ..Sample::default()
    });

    let cases: [(&str, Activity, fn(&ActivityRange) -> Option<f64>, f64, f64); 4] = [
        (
            "coasting cadence",
            coasting,
            |r: &ActivityRange| r.average_cadence,
            90.0,
            0.0,
        ),
        (
            "heart rate dropout",
            dropout,
            |r: &ActivityRange| r.average_heart_rate,
            120.0,
            0.0,
        ),
        (
            "0 W kept",
            zero_watts,
            |r: &ActivityRange| r.average_watts,
            100.0,
            0.0,
        ),
        (
            "uneven power",
            uneven,
            |r: &ActivityRange| r.average_watts,
            160.0,
            0.5,
        ),
    ];
    for (label, activity, figure, want, tolerance) in cases {
        let last = (activity.samples.len() - 1) as u32;
        let (_dir, engine, key) = stored_ride(&activity);
        let part = range(&engine, &key, 0, last).expect("figures");
        let got = figure(&part).unwrap_or_else(|| panic!("{label}: no figure"));
        assert!((got - want).abs() <= tolerance, "{label}: {got} != {want}");
    }
}
