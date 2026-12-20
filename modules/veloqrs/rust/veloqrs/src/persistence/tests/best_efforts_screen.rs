//! Scenario: the Best Efforts screen draws power, pace and climbing bests for
//! one period, toggled between a season and all time while it stays mounted.
//!
//! Expected behaviour: one read gives every sport's bests at the screen's
//! checkpoints from the curve stored for that period, says which curves were
//! never fetched, and gives each climbing family's best window per length from
//! the stored climb rows, with the activity that holds it and how many
//! activities in the period are still owed rows. Nothing it returns is
//! non-finite.

use super::pooled::{best_efforts_data, best_efforts_data_ending};
use crate::FfiBestEffortKind::{Distance, Duration, HalfMarathon, Marathon, Mile};
use crate::GpsPoint;
use crate::clock::Clock;
use crate::metrics::vertical_power::CLIMB_WINDOWS_S;
use crate::persistence::PersistentEngine;
use crate::persistence::bodies::CurveKind;
use crate::persistence::{
    ELEVATION_SOURCE_CORRECTED, ELEVATION_SOURCE_DEVICE, ELEVATION_SOURCE_RECORDED,
    ELEVATION_SOURCE_UNKNOWN, ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNAVAILABLE,
};
use crate::{FfiBestEffortKind, FfiBestEffortsData, FfiBestEffortsSport, FfiClimbBests};

const NOW: i64 = 1_760_000_000;
const DAY: i64 = 86_400;
const SEASON: i64 = 90;
const ALL_TIME: i64 = 0;
/// Long enough that every stored window fits.
const POINTS: u32 = 1300;

const RIDE_POWER: &str = r#"{
    "list": [{
        "secs": [1, 5, 60, 301, 1200, 7200],
        "values": [900, 780, 410, 300, 260, 200],
        "activity_id": ["p1", "p2", "p3", "p4", "p5", "p6"]
    }]
}"#;

const RUN_PACE: &str = r#"{
    "list": [{
        "distance": [400, 1000, 5000, 10000, 21098],
        "values": [80, 210, 1200, 2500, 0],
        "activity_id": ["r1", "r2", "r3", "r4", "r5"]
    }]
}"#;

/// Kind, checkpoint, watts and the activity holding them.
type PowerRow<'a> = (FfiBestEffortKind, f64, Option<f64>, Option<&'a str>);

/// Checkpoint, watts, its activity, watts per kilogram and its activity.
type PowerKgRow<'a> = (
    f64,
    Option<f64>,
    Option<&'a str>,
    Option<f64>,
    Option<&'a str>,
);

/// Kind, metres, speed, time and the activity holding them.
type PaceRow<'a> = (
    FfiBestEffortKind,
    f64,
    Option<f64>,
    Option<f64>,
    Option<&'a str>,
);

/// Flat, then a rep of `rep_m` metres over 15 s from t=40, then flat again.
fn hill_rep(rep_m: f64) -> impl Fn(u32) -> f64 {
    move |t| match t {
        0..=40 => 100.0,
        41..=55 => 100.0 + rep_m * f64::from(t - 40) / 15.0,
        _ => 100.0 + rep_m,
    }
}

fn climbed(engine: &mut PersistentEngine, id: &str, sport: &str, rep_m: f64, days_ago: i64) {
    climbed_at(engine, id, sport, rep_m, NOW - days_ago * DAY);
}

fn climbed_at(engine: &mut PersistentEngine, id: &str, sport: &str, rep_m: f64, start: i64) {
    let rep = hill_rep(rep_m);
    let points: Vec<GpsPoint> = (0..POINTS)
        .map(|t| GpsPoint::with_elevation(46.0, 7.0 + f64::from(t) * 0.00003, rep(t)))
        .collect();
    engine
        .add_activities_batch(vec![(id.to_string(), points, sport.to_string())])
        .unwrap();
    engine
        .update_activity_metadata(id, Some(start), Some(id), None, None)
        .unwrap();
    let times: Vec<u32> = (0..POINTS).collect();
    engine.store_time_streams_flat(&[id.to_string()], &times, &[0]);
    engine
        .record_elevation_source(&[(id.to_string(), ELEVATION_SOURCE_DEVICE)])
        .unwrap();
}

/// A track with no elevation on any point, settled as having none.
fn flat_track(engine: &mut PersistentEngine, id: &str, sport: &str, days_ago: i64) {
    let points: Vec<GpsPoint> = (0..POINTS)
        .map(|t| GpsPoint::new(46.0, 7.0 + f64::from(t) * 0.00003))
        .collect();
    engine
        .add_activities_batch(vec![(id.to_string(), points, sport.to_string())])
        .unwrap();
    engine
        .update_activity_metadata(id, Some(NOW - days_ago * DAY), Some(id), None, None)
        .unwrap();
    let times: Vec<u32> = (0..POINTS).collect();
    engine.store_time_streams_flat(&[id.to_string()], &times, &[0]);
    engine
        .record_elevation_state(&[(id.to_string(), ELEVATION_STATE_UNAVAILABLE)])
        .unwrap();
}

fn set_source(engine: &PersistentEngine, id: &str, source: u8) {
    engine
        .record_elevation_source(&[(id.to_string(), source)])
        .unwrap();
}

fn read(engine: &PersistentEngine, days: i64) -> FfiBestEffortsData {
    best_efforts_data(&engine.db, days, clock_at(NOW)).unwrap()
}

/// A clock whose wall reading is the true instant, as on a UTC device.
fn clock_at(now: i64) -> Clock {
    Clock {
        now_seconds: now,
        now_wall_seconds: now,
    }
}

fn sport<'a>(data: &'a FfiBestEffortsData, name: &str) -> &'a FfiBestEffortsSport {
    data.sports.iter().find(|s| s.sport == name).unwrap()
}

fn climbing<'a>(data: &'a FfiBestEffortsData, name: &str) -> &'a FfiClimbBests {
    data.climbing.iter().find(|c| c.sport == name).unwrap()
}

/// The 15 s best's vam and the activity holding it.
fn fifteen_seconds(bests: &FfiClimbBests) -> (Option<f64>, Option<String>) {
    let best = bests.bests.iter().find(|b| b.window_s == 15).unwrap();
    (best.vam, best.activity_id.clone())
}

fn assert_all_finite(data: &FfiBestEffortsData) {
    for s in &data.sports {
        for e in &s.efforts {
            assert!(
                e.value.is_none_or(f64::is_finite),
                "{} {}",
                s.sport,
                e.checkpoint
            );
            assert!(
                e.time.is_none_or(f64::is_finite),
                "{} {}",
                s.sport,
                e.checkpoint
            );
        }
    }
    for c in &data.climbing {
        for b in &c.bests {
            assert!(b.vam.is_none_or(f64::is_finite), "{} {}", c.sport, b.label);
            assert!(b.watts_per_kg.is_none_or(f64::is_finite));
        }
    }
}

#[test]
fn test_best_efforts_match_curve_reads_for_each_sport_and_period() {
    let engine = PersistentEngine::in_memory().unwrap();
    for days in [SEASON, ALL_TIME] {
        let power_body = if days == SEASON {
            RIDE_POWER
        } else {
            r#"{"list":[{"secs":[5],"values":[1000],"activity_id":["long-ride"]}]}"#
        };
        let pace_body = if days == SEASON {
            RUN_PACE
        } else {
            r#"{"list":[{"distance":[400],"values":[70],"activity_id":["long-run"]}]}"#
        };
        engine
            .set_curve_body(CurveKind::Power, "Ride", days, false, power_body)
            .unwrap();
        for sport in ["Run", "Swim"] {
            engine
                .set_curve_body(CurveKind::Pace, sport, days, false, pace_body)
                .unwrap();
        }

        let data = read(&engine, days);
        let (fetched, power) = crate::persistence::curves::pooled::power_curve_with_unserved(
            &engine.db,
            "Ride",
            days,
            crate::clock::Clock::now(),
        )
        .unwrap();
        assert_eq!(sport(&data, "Ride").fetched, fetched);
        assert_eq!(
            format!("{:?}", sport(&data, "Ride").efforts),
            format!("{:?}", super::power_bests(power.as_ref()))
        );
        for name in ["Run", "Swim"] {
            let (fetched, pace) =
                crate::persistence::curves::pooled::pace_curve(&engine.db, name, days, false)
                    .unwrap();
            let checkpoints = if name == "Run" {
                &super::RUN_CHECKPOINTS[..]
            } else {
                &super::SWIM_CHECKPOINTS[..]
            };
            assert_eq!(sport(&data, name).fetched, fetched);
            assert_eq!(
                format!("{:?}", sport(&data, name).efforts),
                format!("{:?}", super::pace_bests(pace.as_ref(), name, checkpoints))
            );
        }
    }
}

#[test]
fn power_bests_are_read_at_each_checkpoint_of_the_stored_ride_curve() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Power, "Ride", SEASON, false, RIDE_POWER)
        .unwrap();

    let data = read(&engine, SEASON);
    let ride = sport(&data, "Ride");
    assert!(ride.fetched);
    let rows: Vec<PowerRow> = ride
        .efforts
        .iter()
        .map(|e| (e.kind, e.checkpoint, e.value, e.activity_id.as_deref()))
        .collect();
    let held: Vec<PowerRow> = rows.into_iter().filter(|r| r.2.is_some()).collect();
    assert_eq!(
        held,
        vec![
            (Duration, 5.0, Some(780.0), Some("p2")),
            (Duration, 60.0, Some(410.0), Some("p3")),
            // A sample a second off its checkpoint stands for it.
            (Duration, 300.0, Some(300.0), Some("p4")),
            (Duration, 1200.0, Some(260.0), Some("p5")),
            (Duration, 7200.0, Some(200.0), Some("p6")),
        ]
    );
    // The curve holds no hour, and the two-hour best is not one.
    let hour = ride
        .efforts
        .iter()
        .find(|e| e.checkpoint == 3600.0)
        .unwrap();
    assert_eq!((hour.value, hour.activity_id.as_deref()), (None, None));
    assert!(ride.efforts.iter().all(|e| e.time.is_none()));
}

#[test]
fn a_running_best_carries_its_pace_text_in_both_unit_systems() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Pace, "Run", SEASON, false, RUN_PACE)
        .unwrap();

    let data = read(&engine, SEASON);
    let run = sport(&data, "Run");
    let text = |metres: f64| {
        let e = run.efforts.iter().find(|e| e.checkpoint == metres).unwrap();
        (
            e.pace_metric_text.as_deref(),
            e.pace_imperial_text.as_deref(),
        )
    };
    // 5 m/s is 3:20 per km and 5:22 per mile.
    assert_eq!(text(400.0), (Some("3:20"), Some("5:22")));
    // The half marathon holds no best, so it has no pace text.
    assert_eq!(text(21097.5), (None, None));
    let ride = sport(&read(&engine, SEASON), "Ride").efforts.clone();
    assert!(
        ride.iter()
            .all(|e| e.pace_metric_text.is_none() && e.pace_imperial_text.is_none())
    );
}

#[test]
fn a_swimming_best_carries_its_pace_text_per_hundred_metres() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(
            CurveKind::Pace,
            "Swim",
            SEASON,
            false,
            r#"{"list":[{"distance":[100,400],"values":[80,0],"activity_id":["s1","s2"]}]}"#,
        )
        .unwrap();

    let data = read(&engine, SEASON);
    let swim = sport(&data, "Swim");
    let text = |metres: f64| {
        let e = swim
            .efforts
            .iter()
            .find(|e| e.checkpoint == metres)
            .unwrap();
        (
            e.pace_metric_text.as_deref(),
            e.pace_imperial_text.as_deref(),
        )
    };
    // 1.25 m/s is 1:20 per 100 m and 1:13 per 100 yd.
    assert_eq!(text(100.0), (Some("1:20"), Some("1:13")));
    assert_eq!(text(400.0), (None, None));
}

#[test]
fn pace_bests_carry_the_time_and_drop_a_distance_with_no_time() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Pace, "Run", SEASON, false, RUN_PACE)
        .unwrap();

    let data = read(&engine, SEASON);
    let run = sport(&data, "Run");
    assert!(run.fetched);
    let rows: Vec<PaceRow> = run
        .efforts
        .iter()
        .map(|e| {
            (
                e.kind,
                e.checkpoint,
                e.value,
                e.time,
                e.activity_id.as_deref(),
            )
        })
        .collect();
    let held: Vec<PaceRow> = rows.into_iter().filter(|r| r.2.is_some()).collect();
    assert_eq!(
        held,
        vec![
            (Distance, 400.0, Some(5.0), Some(80.0), Some("r1")),
            (
                Distance,
                1000.0,
                Some(1000.0 / 210.0),
                Some(210.0),
                Some("r2")
            ),
            (
                Distance,
                5000.0,
                Some(5000.0 / 1200.0),
                Some(1200.0),
                Some("r3")
            ),
            (Distance, 10000.0, Some(4.0), Some(2500.0), Some("r4")),
        ]
    );
    // Within a metre of the half, but a zero time is no best.
    let half = run.efforts.iter().find(|e| e.kind == HalfMarathon).unwrap();
    assert_eq!((half.value, half.activity_id.as_deref()), (None, None));
    assert_all_finite(&data);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_curve_never_fetched_for_the_period_says_so_and_holds_no_values() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Power, "Ride", SEASON, false, RIDE_POWER)
        .unwrap();

    let all_time = read(&engine, ALL_TIME);
    let names: Vec<&str> = all_time.sports.iter().map(|s| s.sport.as_str()).collect();
    assert_eq!(names, vec!["Ride", "Run", "Swim"]);
    for s in &all_time.sports {
        assert!(!s.fetched, "{} was fetched for the season only", s.sport);
        assert!(
            s.efforts
                .iter()
                .all(|e| e.value.is_none() && e.activity_id.is_none())
        );
    }
    let swim: Vec<(FfiBestEffortKind, f64)> = sport(&all_time, "Swim")
        .efforts
        .iter()
        .map(|e| (e.kind, e.checkpoint))
        .collect();
    assert_eq!(
        swim,
        vec![
            (Distance, 100.0),
            (Distance, 200.0),
            (Distance, 400.0),
            (Distance, 800.0),
            (Distance, 1500.0)
        ]
    );
}

#[test]
fn the_climb_best_per_window_is_the_period_and_family_maximum() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    climbed(&mut engine, "recent-run", "Run", 10.0, 10);
    climbed(&mut engine, "old-run", "Run", 20.0, 200);
    climbed(&mut engine, "trail", "TrailRun", 15.0, 300);
    climbed(&mut engine, "hike", "Hike", 40.0, 5);
    climbed(&mut engine, "ride", "Ride", 5.0, 20);

    let season = read(&engine, SEASON);
    let run = climbing(&season, "Run");
    let (vam, holder) = fifteen_seconds(run);
    assert_eq!(holder.as_deref(), Some("recent-run"));
    let vam = vam.unwrap();
    assert!((vam - 10.0 / 15.0 * 3600.0).abs() < 1.0, "15 s vam {vam}");
    let best = run.bests.iter().find(|b| b.window_s == 15).unwrap();
    assert!((best.watts_per_kg.unwrap() - vam / 3600.0 * 9.81).abs() < 1e-9);
    assert_eq!(
        fifteen_seconds(climbing(&season, "Ride")).1.as_deref(),
        Some("ride")
    );

    let windows: Vec<u32> = run.bests.iter().map(|b| b.window_s).collect();
    assert_eq!(windows, CLIMB_WINDOWS_S.to_vec());
    assert_eq!(run.bests[0].label, "15s");

    // All time reaches the older and steeper run, and still never a hike.
    let all_time = read(&engine, ALL_TIME);
    assert_eq!(
        fifteen_seconds(climbing(&all_time, "Run")).1.as_deref(),
        Some("old-run")
    );
    assert_eq!(climbing(&all_time, "Run").owed, 0);
    assert_all_finite(&all_time);
}

#[test]
fn a_virtual_or_assisted_activity_never_holds_a_climb_best() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    climbed(&mut engine, "road", "Ride", 5.0, 3);
    for (id, sport) in [("trainer", "VirtualRide"), ("motor", "EBikeRide")] {
        climbed(&mut engine, id, sport, 50.0, 3);
        // The writer stores none for these sports, so the read is the only
        // thing left to keep a row that got in anyway out of the ranking.
        engine
            .db
            .execute(
                "INSERT INTO activity_climb_bests (activity_id, window_s, start_idx, end_idx, vam)
                 VALUES (?1, 15, 40, 55, 12000.0)",
                [id],
            )
            .unwrap();
    }

    let data = read(&engine, SEASON);
    assert_eq!(
        fifteen_seconds(climbing(&data, "Ride")).1.as_deref(),
        Some("road")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_library_has_every_climb_window_and_no_value() {
    let engine = PersistentEngine::in_memory().unwrap();
    let data = read(&engine, ALL_TIME);
    let names: Vec<&str> = data.climbing.iter().map(|c| c.sport.as_str()).collect();
    assert_eq!(names, vec!["Ride", "Run"]);
    for c in &data.climbing {
        assert_eq!(c.owed, 0);
        assert_eq!(c.bests.len(), CLIMB_WINDOWS_S.len());
        assert!(
            c.bests
                .iter()
                .all(|b| b.vam.is_none() && b.watts_per_kg.is_none() && b.activity_id.is_none())
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn activities_still_owed_rows_are_counted_within_the_period_and_family() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    climbed(&mut engine, "recent-run", "Run", 10.0, 10);
    climbed(&mut engine, "old-run", "Run", 20.0, 200);
    climbed(&mut engine, "ride", "Ride", 5.0, 20);
    engine
        .db
        .execute(
            "DELETE FROM activity_climb_bests WHERE activity_id IN ('recent-run', 'old-run')",
            [],
        )
        .unwrap();

    let season = read(&engine, SEASON);
    assert_eq!(climbing(&season, "Run").owed, 1);
    assert_eq!(climbing(&season, "Ride").owed, 0);
    assert_eq!(fifteen_seconds(climbing(&season, "Run")), (None, None));
    assert_eq!(climbing(&read(&engine, ALL_TIME), "Run").owed, 2);
}

/// Activity dates hold the local wall clock, so the window edge moves with
/// the zone offset of the wall clock, not the true instant.
const UTC_PLUS_TEN_S: i64 = 10 * 3600;

#[test]
fn the_climb_window_edge_follows_the_wall_clock_ahead_of_utc() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    let wall_now = NOW + UTC_PLUS_TEN_S;
    let edge = wall_now - 30 * DAY;
    climbed_at(&mut engine, "at-the-edge", "Run", 10.0, edge);
    climbed_at(&mut engine, "five-hours-past", "Run", 60.0, edge - 5 * 3600);
    let clock = Clock {
        now_seconds: NOW,
        now_wall_seconds: wall_now,
    };

    let data = best_efforts_data(&engine.db, 30, clock).unwrap();

    assert_eq!(
        fifteen_seconds(climbing(&data, "Run")).1.as_deref(),
        Some("at-the-edge")
    );
}

#[test]
fn the_climb_window_edge_follows_the_wall_clock_behind_utc() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    let wall_now = NOW - 8 * 3600;
    climbed_at(
        &mut engine,
        "twenty-nine-days-twenty-hours",
        "Run",
        10.0,
        wall_now - 29 * DAY - 20 * 3600,
    );
    let clock = Clock {
        now_seconds: NOW,
        now_wall_seconds: wall_now,
    };

    let data = best_efforts_data(&engine.db, 30, clock).unwrap();

    assert_eq!(
        fifteen_seconds(climbing(&data, "Run")).1.as_deref(),
        Some("twenty-nine-days-twenty-hours")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_checkpoint_between_distant_samples_or_past_the_curve_has_no_best() {
    let engine = PersistentEngine::in_memory().unwrap();
    let short_run = r#"{"list": [{
        "distance": [400, 1000, 5000, 14000],
        "values": [80, 222, 1250, 4000],
        "activity_id": ["a", "b", "c", "d"]
    }]}"#;
    let short_ride = r#"{"list": [{
        "secs": [5, 60, 1200, 3600],
        "values": [900, 500, 280, 220],
        "activity_id": ["a", "b", "c", "d"]
    }]}"#;
    engine
        .set_curve_body(CurveKind::Pace, "Run", SEASON, false, short_run)
        .unwrap();
    engine
        .set_curve_body(CurveKind::Power, "Ride", SEASON, false, short_ride)
        .unwrap();

    let data = read(&engine, SEASON);
    let at = |sport_name: &str, checkpoint: f64| {
        sport(&data, sport_name)
            .efforts
            .iter()
            .find(|e| e.checkpoint == checkpoint)
            .cloned()
            .unwrap()
    };
    for metres in [10000.0, 21097.5] {
        let missing = at("Run", metres);
        assert_eq!(
            (missing.value, missing.time, missing.activity_id),
            (None, None, None)
        );
    }
    let one_k = at("Run", 1000.0);
    assert_eq!(
        (one_k.time, one_k.activity_id.as_deref()),
        (Some(222.0), Some("b"))
    );
    let five_minutes = at("Ride", 300.0);
    assert_eq!((five_minutes.value, five_minutes.activity_id), (None, None));
    assert_eq!(at("Ride", 60.0).value, Some(500.0));
}

/// The front end words a checkpoint in the athlete's language and units, so a
/// row carries what it measures and no display string. The pattern names every
/// field, so a label added back fails to compile here.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_checkpoint_row_carries_its_kind_and_measure_and_no_words() {
    let engine = PersistentEngine::in_memory().unwrap();
    let data = read(&engine, ALL_TIME);
    let run: Vec<(FfiBestEffortKind, f64)> = sport(&data, "Run")
        .efforts
        .iter()
        .map(|effort| {
            let crate::FfiBestEffort {
                kind,
                checkpoint,
                value: _,
                time: _,
                activity_id: _,
                watts_per_kg: _,
                wkg_activity_id: _,
                activity: _,
                pace_metric_text: _,
                pace_imperial_text: _,
                is_new: _,
            } = effort;
            (*kind, *checkpoint)
        })
        .collect();
    assert_eq!(
        run,
        vec![
            (Distance, 400.0),
            (Distance, 800.0),
            (Distance, 1000.0),
            (Mile, 1609.34),
            (Distance, 5000.0),
            (Distance, 10000.0),
            (HalfMarathon, 21097.5),
            (Marathon, 42195.0),
        ]
    );
    assert!(
        sport(&data, "Ride")
            .efforts
            .iter()
            .all(|e| e.kind == Duration)
    );
}

#[test]
fn a_half_stored_as_a_rounded_distance_keeps_its_best() {
    let engine = PersistentEngine::in_memory().unwrap();
    let run = r#"{"list": [{
        "distance": [21098],
        "values": [5860],
        "activity_id": ["e"]
    }]}"#;
    engine
        .set_curve_body(CurveKind::Pace, "Run", ALL_TIME, false, run)
        .unwrap();

    let data = read(&engine, ALL_TIME);
    let half = sport(&data, "Run")
        .efforts
        .iter()
        .find(|e| e.kind == HalfMarathon)
        .unwrap();
    assert_eq!(half.time, Some(5860.0));
    assert_eq!(half.activity_id.as_deref(), Some("e"));
    assert!((half.value.unwrap() - 21098.0 / 5860.0).abs() < 1e-12);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn device_and_recorded_tracks_rank_and_a_track_with_no_elevation_is_counted_out() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    climbed(&mut engine, "watch", "Run", 10.0, 3);
    climbed(&mut engine, "phone", "Ride", 10.0, 4);
    set_source(&engine, "phone", ELEVATION_SOURCE_RECORDED);
    // Owed the recorded series: one stored on the corrected one, one fetched
    // before the series was named. Neither ranks, and neither is said to have
    // no elevation.
    climbed(&mut engine, "owed", "Ride", 40.0, 5);
    set_source(&engine, "owed", ELEVATION_SOURCE_CORRECTED);
    climbed(&mut engine, "unnamed", "Ride", 50.0, 6);
    set_source(&engine, "unnamed", ELEVATION_SOURCE_UNKNOWN);
    engine
        .record_elevation_state(&[("unnamed".to_string(), ELEVATION_STATE_FETCHED)])
        .unwrap();
    flat_track(&mut engine, "bare", "Ride", 7);
    flat_track(&mut engine, "trainer", "VirtualRide", 7);

    let data = read(&engine, SEASON);
    let ride = climbing(&data, "Ride");
    assert_eq!(fifteen_seconds(ride).1.as_deref(), Some("phone"));
    assert_eq!(ride.source_excluded, 1);
    let run = climbing(&data, "Run");
    assert_eq!(fifteen_seconds(run).1.as_deref(), Some("watch"));
    assert_eq!(run.source_excluded, 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_family_with_no_elevation_has_no_best_and_a_count_within_the_period() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    flat_track(&mut engine, "bare", "Run", 4);
    flat_track(&mut engine, "old-bare", "Run", 400);

    for (days, count) in [(SEASON, 1), (ALL_TIME, 2)] {
        let data = read(&engine, days);
        let run = climbing(&data, "Run");
        assert_eq!(run.owed, 0);
        assert_eq!(run.source_excluded, count);
        assert!(
            run.bests
                .iter()
                .all(|b| b.vam.is_none() && b.activity_id.is_none())
        );
        assert_eq!(run.bests.len(), CLIMB_WINDOWS_S.len());
        assert_eq!(climbing(&data, "Ride").source_excluded, 0);
        assert_all_finite(&data);
    }
}

/// A metrics row naming `id`, which is what the device holds of an activity
/// once its list sync has landed.
fn named(engine: &PersistentEngine, id: &str, name: &str, date: i64) {
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                 elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?2, ?3, 0, 0, 0, 0, 'Run')",
            rusqlite::params![id, name, date],
        )
        .unwrap();
}

/// 2026-03-01T23:30:00 stamped as UTC, which is how a start is stored.
const LATE_START: i64 = 1_772_407_800;

/// The rows name the activity each best was set on, so the screen reads no
/// activity of its own to label them. An activity the device does not hold
/// has no name, which is the cue the screen shows as not cached.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pace_best_carries_the_name_and_start_of_the_activity_holding_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Pace, "Run", SEASON, false, RUN_PACE)
        .unwrap();
    named(&engine, "r3", "Lakeside tempo", LATE_START);

    let data = read(&engine, SEASON);
    let run = sport(&data, "Run");
    let five_k = run.efforts.iter().find(|e| e.checkpoint == 5000.0).unwrap();
    let activity = five_k.activity.as_ref().expect("the 5 km best is named");
    assert_eq!(activity.activity_id, "r3");
    assert_eq!(activity.name, "Lakeside tempo");
    assert_eq!(activity.date, LATE_START as f64);

    let quarter = run.efforts.iter().find(|e| e.checkpoint == 400.0).unwrap();
    assert_eq!(quarter.activity_id.as_deref(), Some("r1"));
    assert!(quarter.activity.is_none(), "r1 is not on the device");

    let half = run.efforts.iter().find(|e| e.kind == HalfMarathon).unwrap();
    assert!(
        half.activity.is_none(),
        "a checkpoint with no best names nothing"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_power_best_carries_the_name_of_the_activity_holding_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Power, "Ride", SEASON, false, RIDE_POWER)
        .unwrap();
    named(&engine, "p3", "Col sprint", NOW - DAY);

    let data = read(&engine, SEASON);
    let minute = sport(&data, "Ride")
        .efforts
        .iter()
        .find(|e| e.checkpoint == 60.0)
        .unwrap();
    assert_eq!(
        minute.activity.as_ref().map(|a| a.name.as_str()),
        Some("Col sprint")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_climb_best_carries_the_name_of_the_activity_holding_it() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    climbed(&mut engine, "steep-run", "Run", 10.0, 10);
    named(&engine, "steep-run", "Quarry repeats", NOW - 10 * DAY);

    let data = read(&engine, SEASON);
    let best = climbing(&data, "Run")
        .bests
        .iter()
        .find(|b| b.window_s == 15)
        .unwrap();
    let activity = best.activity.as_ref().expect("the 15 s best is named");
    assert_eq!(activity.name, "Quarry repeats");
    assert_eq!(activity.date, (NOW - 10 * DAY) as f64);
    assert!(
        climbing(&data, "Ride")
            .bests
            .iter()
            .all(|b| b.activity.is_none()),
        "no ride holds a best"
    );
}

const FULL_POWER: &str = r#"{
    "list": [{
        "secs": [1, 5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200],
        "values": [1000, 900, 800, 700, 600, 500, 400, 350, 300, 280, 250, 220],
        "activity_id": ["a1", "a5", "a15", "a30", "a60", "a120", "a300", "a600", "a1200", "a1800", "a3600", "a7200"],
        "watts_per_kg": [14.0, 12.5, 11.0, 9.5, 8.0, 7.0, 5.5, 4.8, 4.1, 3.9, 3.4, 3.0],
        "wkg_activity_id": ["w1", "w5", "w15", "w30", "w60", "w120", "w300", "w600", "w1200", "w1800", "w3600", "w7200"]
    }]
}"#;

const FULL_RUN: &str = r#"{
    "list": [{
        "distance": [100, 400, 800, 1000, 1609.34, 3000, 5000, 10000, 21097.5],
        "values": [12, 70, 150, 190, 320, 600, 1100, 2300, 4800],
        "activity_id": ["x100", "x400", "x800", "x1000", "xmile", "x3000", "x5000", "x10000", "xhalf"]
    }]
}"#;

const FULL_SWIM: &str = r#"{
    "list": [{
        "distance": [50, 100, 200, 400, 800, 1000, 1500, 1609.34],
        "values": [35, 80, 170, 360, 740, 930, 1400, 1500],
        "activity_id": ["s50", "s100", "s200", "s400", "s800", "s1000", "s1500", "smile"]
    }]
}"#;

#[test]
fn every_checkpoint_equals_the_body_value_at_its_exact_point_for_each_period() {
    let engine = PersistentEngine::in_memory().unwrap();
    for days in [SEASON, ALL_TIME] {
        engine
            .set_curve_body(CurveKind::Power, "Ride", days, false, FULL_POWER)
            .unwrap();
        engine
            .set_curve_body(CurveKind::Pace, "Run", days, false, FULL_RUN)
            .unwrap();
        engine
            .set_curve_body(CurveKind::Pace, "Swim", days, false, FULL_SWIM)
            .unwrap();
        let data = read(&engine, days);

        let power: Vec<PowerKgRow> = sport(&data, "Ride")
            .efforts
            .iter()
            .map(|e| {
                (
                    e.checkpoint,
                    e.value,
                    e.activity_id.as_deref(),
                    e.watts_per_kg,
                    e.wkg_activity_id.as_deref(),
                )
            })
            .collect();
        let expected = |secs: f64, w: f64, kg: f64| {
            let s = secs as u32;
            (
                secs,
                Some(w),
                Some(format!("a{s}")),
                Some(kg),
                Some(format!("w{s}")),
            )
        };
        let want = [
            expected(5.0, 900.0, 12.5),
            expected(15.0, 800.0, 11.0),
            expected(30.0, 700.0, 9.5),
            expected(60.0, 600.0, 8.0),
            expected(120.0, 500.0, 7.0),
            expected(300.0, 400.0, 5.5),
            expected(600.0, 350.0, 4.8),
            expected(1200.0, 300.0, 4.1),
            expected(1800.0, 280.0, 3.9),
            expected(3600.0, 250.0, 3.4),
            expected(7200.0, 220.0, 3.0),
        ];
        assert_eq!(power.len(), want.len());
        for (got, want) in power.iter().zip(want.iter()) {
            assert_eq!(got.0, want.0);
            assert_eq!(got.1, want.1);
            assert_eq!(got.2.map(str::to_string), want.2);
            assert_eq!(got.3, want.3);
            assert_eq!(got.4.map(str::to_string), want.4);
        }

        let run = sport(&data, "Run");
        let by_metres = |name: &str, m: f64| {
            let e = sport(&data, name)
                .efforts
                .iter()
                .find(|e| e.checkpoint == m)
                .unwrap_or_else(|| panic!("{name} {m}"));
            (e.time, e.activity_id.clone())
        };
        let run_want = [
            (400.0, 70.0, "x400"),
            (800.0, 150.0, "x800"),
            (1000.0, 190.0, "x1000"),
            (1609.34, 320.0, "xmile"),
            (5000.0, 1100.0, "x5000"),
            (10000.0, 2300.0, "x10000"),
            (21097.5, 4800.0, "xhalf"),
        ];
        for (m, t, id) in run_want {
            assert_eq!(by_metres("Run", m), (Some(t), Some(id.to_string())), "{m}");
        }
        // The curve ends at the half, so the marathon stays empty.
        assert_eq!(run.efforts.last().unwrap().checkpoint, 42195.0);
        assert_eq!(by_metres("Run", 42195.0), (None, None));
        for (m, t, id) in [
            (100.0, 80.0, "s100"),
            (200.0, 170.0, "s200"),
            (400.0, 360.0, "s400"),
            (800.0, 740.0, "s800"),
            (1500.0, 1400.0, "s1500"),
        ] {
            assert_eq!(by_metres("Swim", m), (Some(t), Some(id.to_string())), "{m}");
        }
        assert_all_finite(&data);
    }
}

#[test]
fn a_run_curve_ending_at_nineteen_kilometres_leaves_the_half_and_marathon_empty() {
    let engine = PersistentEngine::in_memory().unwrap();
    let body = r#"{"list":[{"distance":[5000,10000,19000],"values":[1100,2300,4300],
        "activity_id":["a","b","c"]}]}"#;
    engine
        .set_curve_body(CurveKind::Pace, "Run", SEASON, false, body)
        .unwrap();
    let data = read(&engine, SEASON);
    let run = sport(&data, "Run");
    for e in run.efforts.iter().filter(|e| e.checkpoint > 19000.0) {
        assert_eq!(
            (e.value, e.activity_id.clone()),
            (None, None),
            "{}",
            e.checkpoint
        );
    }
    assert!(
        run.efforts
            .iter()
            .any(|e| e.checkpoint == 10000.0 && e.value.is_some())
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_power_body_without_per_kilogram_series_leaves_watts_per_kg_empty() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Power, "Ride", SEASON, false, RIDE_POWER)
        .unwrap();
    let data = read(&engine, SEASON);
    assert!(
        sport(&data, "Ride")
            .efforts
            .iter()
            .all(|e| e.watts_per_kg.is_none() && e.wkg_activity_id.is_none())
    );
}

/// A new sport has the climb measured again.
fn retype(engine: &mut PersistentEngine, id: &str, sport: &str) {
    engine
        .set_activity_metrics(vec![crate::ActivityMetrics {
            activity_id: id.to_string(),
            date: NOW - 10 * DAY,
            sport_type: sport.to_string(),
            ..Default::default()
        }])
        .unwrap();
}

#[test]
fn a_ride_retyped_to_a_run_counts_in_the_run_climb_and_leaves_the_ride_climb() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    climbed(&mut engine, "moved", "Ride", 10.0, 10);
    climbed(&mut engine, "stays", "Ride", 5.0, 20);
    assert_eq!(
        fifteen_seconds(climbing(&read(&engine, SEASON), "Ride"))
            .1
            .as_deref(),
        Some("moved")
    );

    retype(&mut engine, "moved", "Run");

    let data = read(&engine, SEASON);
    assert_eq!(
        fifteen_seconds(climbing(&data, "Ride")).1.as_deref(),
        Some("stays")
    );
    assert_eq!(
        fifteen_seconds(climbing(&data, "Run")).1.as_deref(),
        Some("moved")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_retyped_to_a_virtual_ride_holds_no_climb_rows() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    climbed(&mut engine, "moved", "Ride", 10.0, 10);

    retype(&mut engine, "moved", "VirtualRide");

    let data = read(&engine, SEASON);
    assert_eq!(fifteen_seconds(climbing(&data, "Ride")).1, None);
    assert_eq!(climbing(&data, "Ride").owed, 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unmeasured_ride_retyped_to_a_run_is_owed_to_the_run_family() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    climbed(&mut engine, "moved", "Ride", 10.0, 10);
    retype(&mut engine, "moved", "Run");
    engine
        .db
        .execute("DELETE FROM activity_climb_bests", [])
        .unwrap();

    let data = read(&engine, SEASON);
    assert_eq!(climbing(&data, "Run").owed, 1);
    assert_eq!(climbing(&data, "Ride").owed, 0);
}

/// An intervals.icu ride whose streams hold a steady `watts` for `secs`
/// seconds, starting at `start`.
fn powered(engine: &PersistentEngine, id: &str, start: i64, watts: f64, secs: usize) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?1, 0, 0)",
            rusqlite::params![id, start],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, 'Ride')",
            rusqlite::params![id, start],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    let stream = |kind: &str, data: Vec<f64>| crate::net::types::StreamDto {
        kind: kind.into(),
        data: data.into_iter().map(Some).collect(),
        data2: None,
        lists: None,
    };
    engine
        .store_trackless_streams(
            id,
            &[
                stream("time", (0..secs).map(|t| t as f64).collect()),
                stream("watts", vec![watts; secs]),
            ],
        )
        .unwrap();
}

fn twenty_minutes(data: &FfiBestEffortsData) -> (Option<f64>, Option<String>) {
    let effort = sport(data, "Ride")
        .efforts
        .iter()
        .find(|e| e.checkpoint == 1200.0)
        .unwrap();
    (effort.value, effort.activity_id.clone())
}

#[test]
fn a_period_that_closed_earlier_reads_the_rides_inside_it_and_not_the_stored_curve() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Power, "Ride", 30, false, RIDE_POWER)
        .unwrap();
    let end = NOW - 100 * DAY;
    powered(&engine, "i-inside", end - 10 * DAY, 280.0, 1300);
    powered(&engine, "i-after", end + DAY, 700.0, 1300);

    let past = best_efforts_data_ending(&engine.db, 30, Some(end), clock_at(NOW)).unwrap();

    assert!(sport(&past, "Ride").fetched);
    assert_eq!(
        twenty_minutes(&past),
        (Some(280.0), Some("i-inside".to_string()))
    );
    let today = best_efforts_data_ending(&engine.db, 30, None, clock_at(NOW)).unwrap();
    assert_eq!(
        twenty_minutes(&today),
        (Some(260.0), Some("p5".to_string()))
    );
}

#[test]
fn a_period_ending_today_is_the_stored_curve() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Power, "Ride", 30, false, RIDE_POWER)
        .unwrap();
    powered(&engine, "i-recent", NOW - 2 * DAY, 700.0, 1300);

    let data = best_efforts_data_ending(&engine.db, 30, Some(NOW + 3600), clock_at(NOW)).unwrap();

    assert_eq!(twenty_minutes(&data), (Some(260.0), Some("p5".to_string())));
}

#[test]
fn a_past_period_with_no_ride_in_it_has_nothing_to_fetch() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_curve_body(CurveKind::Power, "Ride", 30, false, RIDE_POWER)
        .unwrap();

    let data =
        best_efforts_data_ending(&engine.db, 30, Some(NOW - 100 * DAY), clock_at(NOW)).unwrap();

    for name in ["Ride", "Run", "Swim"] {
        let one = sport(&data, name);
        assert!(one.fetched, "{name}: a fetch cannot fill a past window");
        assert!(one.efforts.iter().all(|e| e.value.is_none()), "{name}");
    }
}

#[test]
fn climbing_in_a_past_period_is_the_climbs_inside_it() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    let end = NOW - 100 * DAY;
    climbed_at(&mut engine, "inside", "Run", 10.0, end - 5 * DAY);
    climbed_at(&mut engine, "after", "Run", 60.0, end + 5 * DAY);
    climbed_at(&mut engine, "before", "Run", 80.0, end - 90 * DAY);

    let past = best_efforts_data_ending(&engine.db, 30, Some(end), clock_at(NOW)).unwrap();

    assert_eq!(
        fifteen_seconds(climbing(&past, "Run")).1.as_deref(),
        Some("inside")
    );
    assert_eq!(climbing(&past, "Run").owed, 0);
}

/// Scenario: a sync stores curves, the athlete opens the Best Efforts page,
/// and a later sync stores a better figure.
///
/// Expected behaviour: the engine judges after each sync, a visit marks what
/// is new in the reads that follow, and a second visit marks nothing.
mod seen {
    use super::*;
    use crate::persistence::ride_sources;
    use crate::persistence::settings::settings_keys::BEST_EFFORTS_SEEN;

    const VISIT_1: i64 = NOW + 100;
    const VISIT_2: i64 = NOW + 200;

    fn five_minutes(watts: u32, holder: &str) -> String {
        format!(r#"{{"list":[{{"secs":[301],"values":[{watts}],"activity_id":["{holder}"]}}]}}"#)
    }

    fn store_power(engine: &PersistentEngine, periods: &[i64], watts: u32, holder: &str) {
        for &days in periods {
            engine
                .set_curve_body(
                    CurveKind::Power,
                    "Ride",
                    days,
                    false,
                    &five_minutes(watts, holder),
                )
                .unwrap();
        }
    }

    fn arrive(engine: &PersistentEngine, id: &str, at: i64) {
        ride_sources::record(
            &engine.db,
            id,
            crate::persistence::SourceKind::Intervals,
            "",
            id,
            at,
        )
        .unwrap();
    }

    fn judge(engine: &PersistentEngine) {
        engine.refresh_best_efforts_seen(clock_at(NOW)).unwrap();
    }

    fn has_new(engine: &PersistentEngine) -> bool {
        crate::persistence::fitness::bests_seen::read(&engine.db).has_fresh()
    }

    fn marked(data: &FfiBestEffortsData) -> Vec<f64> {
        sport(data, "Ride")
            .efforts
            .iter()
            .filter(|e| e.is_new)
            .map(|e| e.checkpoint)
            .collect()
    }

    #[test]
    fn a_first_sync_absorbs_every_best_and_none_is_new() {
        let engine = PersistentEngine::in_memory().unwrap();
        store_power(&engine, &[SEASON, ALL_TIME], 300, "p4");
        judge(&engine);
        assert!(!has_new(&engine));
        engine.begin_best_efforts_visit(VISIT_1).unwrap();
        let data = read(&engine, SEASON);
        assert!(marked(&data).is_empty());
        assert!(data.new_periods.is_empty());
    }

    #[test]
    fn a_better_figure_is_marked_in_every_period_holding_it_after_a_visit() {
        let engine = PersistentEngine::in_memory().unwrap();
        store_power(&engine, &[SEASON, ALL_TIME], 300, "p4");
        judge(&engine);
        engine.begin_best_efforts_visit(VISIT_1).unwrap();
        arrive(&engine, "p9", VISIT_1 + 10);
        store_power(&engine, &[SEASON, ALL_TIME], 310, "p9");
        judge(&engine);
        assert!(has_new(&engine));
        // Judged, not yet shown.
        assert!(marked(&read(&engine, SEASON)).is_empty());

        engine.begin_best_efforts_visit(VISIT_2).unwrap();
        assert!(!has_new(&engine));
        let season = read(&engine, SEASON);
        assert_eq!(marked(&season), vec![300.0]);
        assert_eq!(season.new_periods, vec![90.0, 0.0]);
        assert_eq!(marked(&read(&engine, ALL_TIME)), vec![300.0]);
        assert!(marked(&read(&engine, 30)).is_empty());

        engine.begin_best_efforts_visit(VISIT_2 + 100).unwrap();
        let again = read(&engine, SEASON);
        assert!(marked(&again).is_empty());
        assert!(again.new_periods.is_empty());
    }

    #[test]
    fn the_feed_and_fitness_reads_both_say_a_best_is_new_until_a_visit() {
        let engine = PersistentEngine::in_memory().unwrap();
        let feed_says_new = |engine: &PersistentEngine| {
            crate::persistence::screens::pooled::startup_data(&engine.db, 0, 1, 0, 1, &[], false)
                .has_new_best_efforts
        };
        let fitness_says_new = |engine: &PersistentEngine| has_new(engine);

        store_power(&engine, &[SEASON, ALL_TIME], 300, "p4");
        judge(&engine);
        assert!(!feed_says_new(&engine));
        assert!(!fitness_says_new(&engine));

        engine.begin_best_efforts_visit(VISIT_1).unwrap();
        arrive(&engine, "p9", VISIT_1 + 10);
        store_power(&engine, &[SEASON, ALL_TIME], 310, "p9");
        judge(&engine);
        assert!(feed_says_new(&engine));
        assert!(fitness_says_new(&engine));

        engine.begin_best_efforts_visit(VISIT_2).unwrap();
        assert!(!feed_says_new(&engine));
        assert!(!fitness_says_new(&engine));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_equal_figure_from_a_re_stored_body_is_not_new() {
        let engine = PersistentEngine::in_memory().unwrap();
        store_power(&engine, &[SEASON], 300, "p4");
        judge(&engine);
        store_power(&engine, &[SEASON], 300, "p4");
        judge(&engine);
        assert!(!has_new(&engine));
    }

    #[test]
    fn a_better_figure_is_new_only_when_its_holder_reached_the_device_after_the_visit() {
        let engine = PersistentEngine::in_memory().unwrap();
        store_power(&engine, &[SEASON], 300, "p4");
        judge(&engine);
        engine.begin_best_efforts_visit(VISIT_1).unwrap();

        arrive(&engine, "early", VISIT_1 - 10);
        store_power(&engine, &[SEASON], 310, "early");
        judge(&engine);
        assert!(!has_new(&engine));

        arrive(&engine, "late", VISIT_1 + 10);
        store_power(&engine, &[SEASON], 320, "late");
        judge(&engine);
        assert!(has_new(&engine));
    }

    #[test]
    fn the_same_stored_rides_judged_eight_days_later_report_nothing_new() {
        let engine = PersistentEngine::in_memory().unwrap();
        store_power(&engine, &[7, SEASON, ALL_TIME], 300, "p4");
        judge(&engine);
        engine.begin_best_efforts_visit(VISIT_1).unwrap();
        arrive(&engine, "p9", VISIT_1 + 10);
        // The best aged out of the seven day window, a weaker later ride took it.
        store_power(&engine, &[7], 250, "p9");
        engine
            .refresh_best_efforts_seen(clock_at(NOW + 8 * 86_400))
            .unwrap();
        assert!(!has_new(&engine));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_period_stored_for_the_first_time_is_absorbed() {
        let engine = PersistentEngine::in_memory().unwrap();
        store_power(&engine, &[SEASON], 300, "p4");
        judge(&engine);
        store_power(&engine, &[SEASON, ALL_TIME], 300, "p4");
        judge(&engine);
        assert!(!has_new(&engine));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_lower_pace_time_is_new_and_a_higher_one_is_not() {
        let engine = PersistentEngine::in_memory().unwrap();
        let body = |time: u32, holder: &str| {
            format!(
                r#"{{"list":[{{"distance":[5000],"values":[{time}],"activity_id":["{holder}"]}}]}}"#
            )
        };
        engine
            .set_curve_body(CurveKind::Pace, "Run", SEASON, false, &body(1500, "r1"))
            .unwrap();
        judge(&engine);
        engine.begin_best_efforts_visit(VISIT_1).unwrap();
        arrive(&engine, "r2", VISIT_1 + 10);
        engine
            .set_curve_body(CurveKind::Pace, "Run", SEASON, false, &body(1510, "r1"))
            .unwrap();
        judge(&engine);
        assert!(!has_new(&engine));
        engine
            .set_curve_body(CurveKind::Pace, "Run", SEASON, false, &body(1490, "r2"))
            .unwrap();
        judge(&engine);
        assert!(has_new(&engine));
    }

    fn fifteen_new(data: &FfiBestEffortsData, name: &str) -> bool {
        climbing(data, name)
            .bests
            .iter()
            .find(|b| b.window_s == 15)
            .unwrap()
            .is_new
    }

    #[test]
    fn a_steeper_climb_stored_outside_a_sync_is_new_for_one_visit() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        climbed(&mut engine, "first", "Run", 10.0, 10);
        judge(&engine);
        engine.begin_best_efforts_visit(VISIT_1).unwrap();
        assert!(!fifteen_new(&read(&engine, ALL_TIME), "Run"));

        arrive(&engine, "steeper", VISIT_1 + 10);
        climbed(&mut engine, "steeper", "Run", 20.0, 5);
        engine.begin_best_efforts_visit(VISIT_2).unwrap();
        let data = read(&engine, ALL_TIME);
        assert!(fifteen_new(&data, "Run"));
        assert!(!fifteen_new(&data, "Ride"));
        assert_eq!(data.new_periods, vec![0.0]);

        engine.begin_best_efforts_visit(VISIT_2 + 100).unwrap();
        let again = read(&engine, ALL_TIME);
        assert!(!fifteen_new(&again, "Run"));
        assert!(again.new_periods.is_empty());
    }

    #[test]
    fn a_seen_row_without_climb_cells_keeps_its_curves_and_absorbs_the_climbs() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        store_power(&engine, &[ALL_TIME], 300, "p4");
        judge(&engine);
        let row = engine.get_setting(BEST_EFFORTS_SEEN).unwrap().unwrap();
        assert!(!row.contains("climb"));
        engine.begin_best_efforts_visit(VISIT_1).unwrap();

        climbed(&mut engine, "first", "Run", 10.0, 10);
        engine.begin_best_efforts_visit(VISIT_2).unwrap();
        let data = read(&engine, ALL_TIME);
        assert!(!fifteen_new(&data, "Run"));
        assert!(marked(&data).is_empty());
        assert!(data.new_periods.is_empty());

        arrive(&engine, "p9", VISIT_2 + 10);
        store_power(&engine, &[ALL_TIME], 310, "p9");
        judge(&engine);
        engine.begin_best_efforts_visit(VISIT_2 + 100).unwrap();
        assert_eq!(marked(&read(&engine, ALL_TIME)), vec![300.0]);
    }

    fn engine_with_seen_row() -> PersistentEngine {
        let engine = PersistentEngine::in_memory().unwrap();
        store_power(&engine, &[SEASON], 300, "p4");
        judge(&engine);
        assert!(engine.get_setting(BEST_EFFORTS_SEEN).unwrap().is_some());
        engine
    }

    #[test]
    fn clear_removes_the_row() {
        let mut engine = engine_with_seen_row();
        engine.clear().unwrap();
        assert!(engine.get_setting(BEST_EFFORTS_SEEN).unwrap().is_none());
    }

    #[test]
    fn a_record_backup_does_not_carry_the_row_and_a_restore_leaves_none() {
        let engine = engine_with_seen_row();
        let payload =
            crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
        let json = serde_json::to_string(&payload).unwrap();
        assert!(!json.contains(BEST_EFFORTS_SEEN));

        let mut target = engine_with_seen_row();
        target.restore_record_json(&json).unwrap();
        assert!(target.get_setting(BEST_EFFORTS_SEEN).unwrap().is_none());
    }
}

/// The SQLite steps one judgement of the Best Efforts seen-state takes over a
/// library of `rides` climbing rides, one a day back from `NOW`, each newer
/// one steeper than the last.
fn judgement_steps(rides: usize) -> usize {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let mut engine = PersistentEngine::in_memory().unwrap();
    for i in 0..rides {
        let rep_m = 40.0 - i as f64 * 0.1;
        climbed(
            &mut engine,
            &format!("ride-{i:03}"),
            "Ride",
            rep_m,
            i as i64,
        );
    }
    let steps = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&steps);
    engine
        .db
        .progress_handler(
            1,
            Some(move || {
                counted.fetch_add(1, Ordering::Relaxed);
                false
            }),
        )
        .unwrap();
    crate::persistence::fitness::bests_seen::refresh(&engine.db, clock_at(NOW)).unwrap();
    engine.db.progress_handler(1, None::<fn() -> bool>).unwrap();
    steps.load(Ordering::Relaxed)
}

/// Scenario: a library three times larger stores one more ride, and the Best
/// Efforts judgement settles once over every period.
/// Expected behaviour: the judgement reads each family's best per window and
/// period, not every climb row, so its steps stay within the margin rather
/// than following the library.
#[test]
fn judging_the_climb_bests_costs_the_same_in_a_larger_library() {
    let _serial = crate::test_globals::serial_global_state();
    let small = judgement_steps(20);
    let large = judgement_steps(60);
    assert!(
        large as f64 <= small as f64 * 1.2,
        "the judgement took {large} steps over 60 rides and {small} over 20"
    );
}

/// Scenario: forty steep rides months ago and one gentle ride this week, so
/// the week's best ranks below every older climb.
/// Expected behaviour: the week names the gentle ride, and all time names the
/// steepest, the lowest id on a tie.
#[test]
fn a_recent_period_names_its_own_climb_when_every_older_one_is_steeper() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    for i in 0..40 {
        climbed(&mut engine, &format!("steep-{i:02}"), "Ride", 30.0, 100 + i);
    }
    climbed(&mut engine, "gentle", "Ride", 5.0, 2);

    let periods =
        super::climb_best_windows(&engine.db, "Ride", &[Some(NOW - 7 * DAY), None], None).unwrap();

    for window_s in CLIMB_WINDOWS_S {
        assert_eq!(
            periods[0].get(&window_s).map(|(_, id)| id.as_str()),
            Some("gentle"),
            "the week's {window_s} s best"
        );
        assert_eq!(
            periods[1].get(&window_s).map(|(_, id)| id.as_str()),
            Some("steep-00"),
            "the all-time {window_s} s best"
        );
    }
}
