//! Curves worked out on the phone, on synthetic streams.
//!
//! Expected behaviour: a constant hour holds its watts at every duration to
//! the hour and none beyond; a short hard effort shows at its own length and
//! dilutes at a longer one; the library curve is the best of the rides in it
//! and carries no model; a window the server filled is never rewritten here;
//! a stored server body read later gives each point whose ride left its
//! window to a ride still in it; and the figures an earlier build fitted are
//! cleared once.

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::bodies::CurveKind;

fn ride(id: &str, at: i64, points: Vec<f32>) -> RideCurve {
    RideCurve {
        id: id.into(),
        name: format!("Ride {id}"),
        distance: 0.0,
        moving_time: 0.0,
        at,
        points,
    }
}

fn at_duration(curve: &[f32], secs: u32) -> f32 {
    curve[POWER_DURATIONS.iter().position(|&d| d == secs).unwrap()]
}

#[test]
fn a_constant_hour_holds_its_watts_to_the_hour_and_nothing_beyond() {
    let curve = mean_max(&vec![250.0; 3600], &POWER_DURATIONS);

    for (&secs, &watts) in POWER_DURATIONS.iter().zip(&curve) {
        if secs <= 3600 {
            assert_eq!(watts, 250.0, "{secs} s");
        } else {
            assert_eq!(watts, 0.0, "{secs} s is longer than the ride");
        }
    }
}

#[test]
fn one_hard_minute_shows_at_a_minute_and_dilutes_at_two() {
    let mut watts = vec![100.0; 600];
    watts[200..260].fill(300.0);

    let curve = mean_max(&watts, &POWER_DURATIONS);

    assert_eq!(at_duration(&curve, 60), 300.0);
    assert_eq!(at_duration(&curve, 120), 200.0);
    assert!(at_duration(&curve, 30) == 300.0);
}

#[test]
fn the_library_curve_takes_the_best_of_the_rides_at_each_duration() {
    let steady = ride("a", 10, mean_max(&vec![200.0; 1800], &POWER_DURATIONS));
    let mut surge = vec![100.0; 600];
    surge[0..60].fill(400.0);
    let surge = ride("b", 20, mean_max(&surge, &POWER_DURATIONS));

    let best = best_of(&[&steady, &surge], POWER_DURATIONS.len(), Sense::Highest);

    let slot = |secs: u32| POWER_DURATIONS.iter().position(|&d| d == secs).unwrap();
    assert_eq!(best.values[slot(60)], 400.0);
    assert_eq!(best.owner[slot(60)], Some(1));
    assert_eq!(best.values[slot(1200)], 200.0);
    assert_eq!(best.owner[slot(1200)], Some(0));
    assert_eq!(best.values[slot(3600)], 0.0);
    assert_eq!(best.owner[slot(3600)], None);
}

#[test]
fn the_fastest_stretch_of_a_run_sets_its_best_time() {
    // 2 m/s, then 200 s at 5 m/s, then 2 m/s again.
    let mut time = Vec::new();
    let mut distance = Vec::new();
    let mut covered = 0.0;
    for second in 0..600 {
        let speed = if (200..400).contains(&second) {
            5.0
        } else {
            2.0
        };
        time.push(f64::from(second));
        distance.push(covered);
        covered += speed;
    }

    let times = best_times(&time, &distance, &[1000]);

    assert_eq!(times, vec![200.0]);
}

/// A steady 3 m/s over 1,200 s whose distance jumps 600 m out and 600 m back at
/// the 600th second.
fn run_with_one_bad_fix() -> (Vec<f64>, Vec<f64>) {
    let time: Vec<f64> = (0..=1200).map(f64::from).collect();
    let mut covered = 0.0;
    let distance = time
        .iter()
        .map(|&t| {
            covered += 3.0;
            if t == 600.0 || t == 601.0 {
                covered += 600.0;
            }
            covered
        })
        .collect();
    (time, distance)
}

#[test]
fn one_bad_gps_jump_does_not_set_a_pace_best() {
    let (time, distance) = run_with_one_bad_fix();
    let times = best_times_below(&time, &distance, &[400, 1000], pace_speed_ceiling("Run"));
    assert!(
        (times[0] - 400.0 / 3.0).abs() < 0.5,
        "400 m took {}",
        times[0]
    );
    assert!(
        (times[1] - 1000.0 / 3.0).abs() < 0.5,
        "1 km took {}",
        times[1]
    );
    assert!(
        best_times(&time, &distance, &[400])[0] < 1.0,
        "the unbroken series takes the jump as the record"
    );
}

#[test]
fn a_pace_best_stored_for_a_run_leaves_out_a_bad_fix() {
    let engine = engine();
    let (time, distance) = run_with_one_bad_fix();
    add_activity(
        &engine,
        "src-fix",
        "Run",
        RIDE_AT,
        &[stream("time", time), stream("distance", distance)],
    );
    let at = PACE_DISTANCES.iter().position(|d| *d == 400).unwrap();
    let engine_best = figures_of(&engine, "src-fix").expect("figures kept");
    assert!(
        engine_best[at] > 100.0,
        "400 m took {} s, not a jump's worth",
        engine_best[at]
    );
}

fn window(days: i64) -> Window {
    Window {
        days,
        now: 1_700_100_000,
        earliest: 1_700_000_000,
    }
}

#[test]
fn the_power_body_reads_back_through_the_server_parser_with_no_model() {
    let a = ride("a", 10, mean_max(&vec![220.0; 1500], &POWER_DURATIONS));
    let mut surge = vec![120.0; 900];
    surge[0..5].fill(900.0);
    let b = ride("b", 20, mean_max(&surge, &POWER_DURATIONS));

    let body = power_body(&[&a, &b], window(0), Some(70.0)).expect("reaches durations");
    let curve = crate::persistence::curves::parse_power_curve(&body, "Ride", 7).expect("parses");

    let slot = |secs: f64| curve.secs.iter().position(|s| *s == secs).unwrap();
    assert_eq!(curve.watts[slot(5.0)], 900.0);
    assert_eq!(curve.activity_ids.as_ref().unwrap()[slot(5.0)], "b");
    assert_eq!(curve.watts[slot(1200.0)], 220.0);
    assert_eq!(curve.weight, Some(70.0));
    assert!((curve.watts_per_kg.as_ref().unwrap()[slot(1200.0)] - 220.0 / 70.0).abs() < 1e-9);
    assert_eq!(curve.activities["b"].name, "Ride b");
    assert!(curve.models.is_empty(), "no model is fitted on the phone");
    assert!(
        !body.contains("powerModels"),
        "the body carries no model key"
    );
    assert_eq!(curve.source, "veloq");
}

#[test]
fn a_pace_body_carries_the_best_times_and_no_model() {
    let steady = ride(
        "a",
        10,
        best_times(
            &(0..=1300).map(f64::from).collect::<Vec<_>>(),
            &(0..=1300).map(|t| f64::from(t) * 4.0).collect::<Vec<_>>(),
            &PACE_DISTANCES,
        ),
    );

    let body = pace_body(&[&steady], window(0)).expect("covers distances");

    assert!(!body.contains("paceModels"));
    let curve = crate::persistence::curves::parse_pace_curve(&body, "Run", 7).expect("parses");
    assert_eq!(curve.critical_speed, None);
    assert_eq!(curve.d_prime, None);
}

// ----------------------------------------------------------------------------
// Storage
// ----------------------------------------------------------------------------

const RIDE_AT: i64 = 1_700_000_000;
const NOW: i64 = 1_700_100_000;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().unwrap()
}

fn stream(kind: &str, data: Vec<f64>) -> StreamDto {
    StreamDto {
        kind: kind.into(),
        data: data.into_iter().map(Some).collect(),
        data2: None,
        lists: None,
    }
}

fn add_activity(engine: &PersistentEngine, id: &str, sport: &str, at: i64, streams: &[StreamDto]) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, ?2, 0, 0, 0, 0, ?3, ?1, 0, 0)",
            params![id, sport, at],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, ?3)",
            params![id, at, sport],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    engine.store_trackless_streams(id, streams).unwrap();
}

fn power_streams(watts: Vec<f64>) -> Vec<StreamDto> {
    let time: Vec<f64> = (0..watts.len()).map(|i| i as f64).collect();
    vec![stream("time", time), stream("watts", watts)]
}

fn body_of(
    engine: &PersistentEngine,
    kind: &str,
    sport: &str,
    days: i64,
) -> Option<(String, String)> {
    engine
        .db
        .query_row(
            "SELECT raw, source FROM curve_bodies
              WHERE kind = ?1 AND sport = ?2 AND days = ?3 AND gap = 0",
            params![kind, sport, days],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .unwrap()
}

#[test]
fn a_garmin_only_library_gets_a_curve_from_its_rides_streams() {
    let engine = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 3600]),
    );

    refresh(&engine.db, NOW).unwrap();

    let (raw, source) = body_of(&engine, "power", "Ride", 0).expect("all-time curve");
    assert_eq!(source, SOURCE_LOCAL);
    let curve = crate::persistence::curves::parse_power_curve(&raw, "Ride", NOW).unwrap();
    let hour = curve.secs.iter().position(|s| *s == 3600.0).unwrap();
    assert_eq!(curve.watts[hour], 250.0);
    assert_eq!(
        *curve.secs.last().unwrap(),
        3600.0,
        "nothing past the ride's length"
    );
    assert_eq!(curve.activity_ids.unwrap()[hour], "src-garmin-1");
}

#[test]
fn a_curve_the_server_sent_for_the_same_window_is_left_untouched() {
    let engine = engine();
    engine
        .set_curve_body(CurveKind::Power, "Ride", 0, false, r#"{"list":[]}"#)
        .unwrap();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );

    refresh(&engine.db, NOW).unwrap();

    let (raw, source) = body_of(&engine, "power", "Ride", 0).unwrap();
    assert_eq!(raw, r#"{"list":[]}"#);
    assert_eq!(source, "intervals");
    assert_eq!(
        body_of(&engine, "power", "Ride", 365).unwrap().1,
        SOURCE_LOCAL
    );
}

#[test]
fn a_server_sync_of_a_window_takes_it_back_from_the_phone() {
    let engine = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    refresh(&engine.db, NOW).unwrap();
    assert_eq!(
        body_of(&engine, "power", "Ride", 0).unwrap().1,
        SOURCE_LOCAL
    );

    engine
        .set_curve_body(CurveKind::Power, "Ride", 0, false, r#"{"list":[]}"#)
        .unwrap();

    assert_eq!(body_of(&engine, "power", "Ride", 0).unwrap().1, "intervals");
}

#[test]
fn a_library_holding_an_intervals_activity_writes_a_curve_only_where_the_server_stored_none() {
    let engine = engine();
    add_activity(
        &engine,
        "i123",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT + 100,
        &power_streams(vec![300.0; 600]),
    );
    engine
        .set_curve_body(CurveKind::Power, "Ride", 42, false, SERVER_POWER)
        .unwrap();

    refresh(&engine.db, NOW).unwrap();

    let (raw, source) = body_of(&engine, "power", "Ride", 0).expect("no server body for it");
    assert_eq!(source, SOURCE_LOCAL);
    let curve = crate::persistence::curves::parse_power_curve(&raw, "Ride", NOW).unwrap();
    assert_eq!(curve.watts[0], 300.0, "the best of every stored ride");
    assert_eq!(
        body_of(&engine, "power", "Ride", 42),
        Some((SERVER_POWER.to_string(), "intervals".to_string()))
    );
    let days: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM wellness", [], |r| r.get(0))
        .unwrap();
    assert_eq!(days, 0, "no eFTP is fitted for the day no server serves");
}

#[test]
fn a_run_with_distance_and_clock_writes_a_pace_curve() {
    let engine = engine();
    let time: Vec<f64> = (0..=1300).map(f64::from).collect();
    let distance: Vec<f64> = time.iter().map(|t| t * 4.0).collect();
    add_activity(
        &engine,
        "src-garmin-2",
        "Run",
        RIDE_AT,
        &[stream("time", time), stream("distance", distance)],
    );

    refresh(&engine.db, NOW).unwrap();

    let (raw, source) = body_of(&engine, "pace", "Run", 0).expect("pace curve");
    assert_eq!(source, SOURCE_LOCAL);
    let curve = crate::persistence::curves::parse_pace_curve(&raw, "Run", NOW).unwrap();
    let at = |metres: f64| curve.distances.iter().position(|d| *d == metres).unwrap();
    assert_eq!(curve.times[at(400.0)], 100.0);
    assert_eq!(curve.times[at(5000.0)], 1250.0);
    assert_eq!(curve.critical_speed, None, "critical speed is left blank");
    assert_eq!(curve.source, "veloq");
}

#[test]
fn signing_out_takes_the_ride_curves_with_it() {
    let mut engine = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    refresh(&engine.db, NOW).unwrap();

    engine.clear().unwrap();

    let held: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM activity_curves", [], |r| r.get(0))
        .unwrap();
    assert_eq!(held, 0);
}

// ----------------------------------------------------------------------------
// A window that closed before today
// ----------------------------------------------------------------------------

fn figures_of(engine: &PersistentEngine, id: &str) -> Option<Vec<f32>> {
    engine
        .db
        .query_row(
            "SELECT points FROM activity_curves WHERE activity_id = ?1",
            params![id],
            |row| row.get::<_, Vec<u8>>(0),
        )
        .optional()
        .unwrap()
        .map(|blob| codec::deserialize(&blob).unwrap())
}

const WINDOW_END: i64 = RIDE_AT - 100 * DAY_S;

/// Three Garmin rides around a window of 30 days ending at `WINDOW_END`: one
/// inside it, one before it and one after it.
fn rides_around_a_window() -> PersistentEngine {
    let engine = engine();
    for (id, at, watts) in [
        ("src-before", WINDOW_END - 40 * DAY_S, 500.0),
        ("src-inside", WINDOW_END - 10 * DAY_S, 300.0),
        ("src-after", WINDOW_END + DAY_S, 600.0),
    ] {
        add_activity(&engine, id, "Ride", at, &power_streams(vec![watts; 1300]));
    }
    refresh(&engine.db, NOW).unwrap();
    engine
}

fn watts_at(curve: &crate::persistence::curves::FfiPowerCurve, secs: f64) -> f64 {
    curve.watts[curve.secs.iter().position(|s| *s == secs).unwrap()]
}

#[test]
fn a_window_that_closed_earlier_holds_only_the_rides_inside_it() {
    let engine = rides_around_a_window();

    let curve = power_curve_ending(&engine.db, "Ride", 30, WINDOW_END, NOW)
        .unwrap()
        .expect("a ride is inside");

    assert_eq!(watts_at(&curve, 1200.0), 300.0);
    assert_eq!(
        curve.activities.keys().collect::<Vec<_>>(),
        vec!["src-inside"]
    );
    assert_eq!(curve.source, SOURCE_LOCAL);
    assert_eq!(curve.days, Some(30.0));
    assert_eq!(
        curve.end_date.as_deref(),
        Some(local_stamp(WINDOW_END).as_str())
    );
    assert_eq!(curve.fetched_at, NOW as f64);
}

#[test]
fn an_all_time_window_that_closed_earlier_holds_every_ride_up_to_its_end() {
    let engine = rides_around_a_window();

    let curve = power_curve_ending(&engine.db, "Ride", 0, WINDOW_END, NOW)
        .unwrap()
        .expect("a ride precedes it");

    assert_eq!(watts_at(&curve, 1200.0), 500.0);
    let mut held: Vec<_> = curve.activities.keys().cloned().collect();
    held.sort();
    assert_eq!(held, vec!["src-before"]);
}

#[test]
fn a_window_that_closed_earlier_with_no_ride_in_it_has_no_curve() {
    let engine = rides_around_a_window();

    let before_everything = WINDOW_END - 400 * DAY_S;
    assert!(
        power_curve_ending(&engine.db, "Ride", 30, before_everything, NOW)
            .unwrap()
            .is_none()
    );
    assert!(
        power_curve_ending(&engine.db, "Run", 30, WINDOW_END, NOW)
            .unwrap()
            .is_none(),
        "a sport with no ride reads as no curve, not as the cyclist's"
    );
}

#[test]
fn a_past_pace_window_holds_only_the_runs_inside_it() {
    let engine = engine();
    let time: Vec<f64> = (0..=1300).map(f64::from).collect();
    let run = |pace: f64| {
        vec![
            stream("time", time.clone()),
            stream("distance", time.iter().map(|t| t * pace).collect()),
        ]
    };
    add_activity(
        &engine,
        "src-fast-later",
        "Run",
        WINDOW_END + DAY_S,
        &run(5.0),
    );
    add_activity(
        &engine,
        "src-inside",
        "Run",
        WINDOW_END - 5 * DAY_S,
        &run(4.0),
    );
    refresh(&engine.db, NOW).unwrap();

    let curve = pace_curve_ending(&engine.db, "Run", 30, WINDOW_END, NOW)
        .unwrap()
        .expect("a run is inside");

    let at = |metres: f64| curve.distances.iter().position(|d| *d == metres).unwrap();
    assert_eq!(curve.times[at(400.0)], 100.0);
    assert_eq!(curve.source, SOURCE_LOCAL);
}

#[test]
fn a_window_closes_before_today_when_its_last_second_is_on_an_earlier_day() {
    let today = 20_000 * DAY_S;
    assert!(!ends_before_today(today + DAY_S - 1, today + 3600));
    assert!(!ends_before_today(today, today + 3600));
    assert!(ends_before_today(today - 1, today + 3600));
    assert!(ends_before_today(today - 400 * DAY_S, today + 3600));
}

fn spaced_power(step: usize, from: usize, to: usize, watts: f64) -> (Vec<f64>, Vec<f64>) {
    let time: Vec<f64> = (from..=to).step_by(step).map(|t| t as f64).collect();
    let data = vec![watts; time.len()];
    (time, data)
}

fn stored_power_curve(
    time: Vec<f64>,
    watts: Vec<f64>,
) -> crate::persistence::curves::FfiPowerCurve {
    let engine = engine();
    add_activity(
        &engine,
        "src-spaced",
        "Ride",
        RIDE_AT,
        &[stream("time", time), stream("watts", watts)],
    );
    refresh(&engine.db, NOW).unwrap();
    let (raw, _) = body_of(&engine, "power", "Ride", 0).expect("all-time curve");
    crate::persistence::curves::parse_power_curve(&raw, "Ride", NOW).unwrap()
}

#[test]
fn a_power_stream_read_every_few_seconds_holds_its_watts_across_the_gaps() {
    for step in [2, 5] {
        let (time, watts) = spaced_power(step, 0, 3600, 200.0);
        let curve = stored_power_curve(time, watts);
        for secs in [300.0, 1200.0, 3600.0] {
            let at = curve.secs.iter().position(|s| *s == secs).unwrap();
            assert_eq!(curve.watts[at], 200.0, "{secs} s at {step} s spacing");
        }
    }
}

#[test]
fn a_power_stream_with_uneven_steps_holds_its_watts_across_the_usual_gaps() {
    let pattern = [1.0, 1.0, 1.0, 1.0, 1.0, 4.0];
    let mut time = vec![0.0];
    for step in pattern.iter().cycle() {
        let next = time.last().unwrap() + step;
        if next > 3600.0 {
            break;
        }
        time.push(next);
    }
    let watts = vec![200.0; time.len()];
    let curve = stored_power_curve(time, watts);
    for secs in [300.0, 1200.0] {
        let at = curve.secs.iter().position(|s| *s == secs).unwrap();
        assert_eq!(curve.watts[at], 200.0, "{secs} s");
    }
}

#[test]
fn a_dropout_longer_than_the_usual_spacing_stays_nought_in_the_power_curve() {
    let (mut time, mut watts) = spaced_power(5, 0, 595, 200.0);
    let (later, more) = spaced_power(5, 655, 1250, 200.0);
    time.extend(later);
    watts.extend(more);
    let curve = stored_power_curve(time, watts);
    let at = curve.secs.iter().position(|s| *s == 1200.0).unwrap();
    assert!(
        (curve.watts[at] - 190.17).abs() < 0.1,
        "got {}",
        curve.watts[at]
    );
}

#[test]
fn storing_an_intervals_activitys_streams_keeps_its_figures() {
    let engine = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 1300]),
    );

    let points = figures_of(&engine, "i-ride").expect("a row after the streams were stored");

    assert_eq!(at_duration(&points, 1200), 250.0);
}

#[test]
fn streams_with_nothing_to_summarise_leave_the_activity_unsummarised() {
    let engine = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        RIDE_AT,
        &[stream("time", (0..600).map(f64::from).collect())],
    );

    assert!(
        figures_of(&engine, "i-ride").is_none(),
        "no row, so a later write of power is the one that makes it"
    );
}

#[test]
fn a_later_write_of_power_replaces_the_figures_of_an_earlier_one() {
    let engine = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        RIDE_AT,
        &power_streams(vec![200.0; 1300]),
    );

    engine
        .store_trackless_streams("i-ride", &power_streams(vec![260.0; 1300]))
        .unwrap();

    let points = figures_of(&engine, "i-ride").unwrap();
    assert_eq!(at_duration(&points, 1200), 260.0);
}

#[test]
fn a_garmin_only_librarys_ride_is_summarised_as_its_streams_are_stored() {
    let engine = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 1300]),
    );

    let points = figures_of(&engine, "src-garmin-1").expect("one writer in every library");
    assert_eq!(at_duration(&points, 1200), 250.0);
    refresh(&engine.db, NOW).unwrap();
    assert!(body_of(&engine, "power", "Ride", 0).is_some());
}

const SERVER_POWER: &str = r#"{
    "list": [{
        "start_date_local": "2023-11-01T00:00:00",
        "end_date_local": "2023-12-13T00:00:00",
        "days": 42,
        "weight": 70.0,
        "secs": [60, 300, 1200],
        "values": [400.0, 300.0, 250.0],
        "activity_id": ["i-ride", "i-ride", "i-ride"],
        "watts_per_kg": [5.0, 4.0, 3.0],
        "wkg_activity_id": ["i-ride", "i-ride", "i-ride"],
        "powerModels": [{"type": "ECP", "criticalPower": 240.0, "wPrime": 20000.0, "ftp": 245.0}]
    }],
    "activities": {
        "i-ride": {"id": "i-ride", "name": "Served", "start_date_local": "2023-12-01T08:00:00"}
    }
}"#;

const SERVER_PACE: &str = r#"{
    "list": [{
        "start_date_local": "2023-11-01T00:00:00",
        "end_date_local": "2023-12-13T00:00:00",
        "days": 42,
        "distance": [1000, 5000],
        "values": [200.0, 1100.0],
        "activity_id": ["i-run", "i-run"]
    }],
    "activities": {
        "i-run": {"id": "i-run", "name": "Served run", "start_date_local": "2023-12-01T08:00:00"}
    }
}"#;

const READ_AT: Clock = Clock {
    now_seconds: NOW,
    now_wall_seconds: NOW,
};

/// A library that holds one intervals.icu ride and one file ride 3 days
/// before `NOW`, the file ride holding `watts` for 1300 s.
fn mixed_library(file_ride_at: i64, watts: f64) -> PersistentEngine {
    let engine = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        NOW - 5 * DAY_S,
        &power_streams(vec![250.0; 1300]),
    );
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i-ride", "i-ride");
    add_activity(
        &engine,
        "src-file",
        "Ride",
        file_ride_at,
        &power_streams(vec![watts; 1300]),
    );
    engine
        .set_curve_body(CurveKind::Power, "Ride", 42, false, SERVER_POWER)
        .unwrap();
    engine
}

#[test]
fn an_unserved_rides_better_best_joins_the_server_curve_and_is_marked() {
    let engine = mixed_library(NOW - 3 * DAY_S, 320.0);

    let (_, curve) = pooled_power(&engine, 42);
    let curve = curve.expect("a stored body");

    assert_eq!(watts_at(&curve, 300.0), 320.0);
    assert_eq!(
        watts_at(&curve, 60.0),
        400.0,
        "the server's higher figure stays"
    );
    assert_eq!(owner_at(&curve, 300.0), "src-file");
    assert_eq!(owner_at(&curve, 60.0), "i-ride");
    assert_eq!(curve.activities["src-file"].source, SOURCE_LOCAL);
    assert_eq!(curve.activities["i-ride"].source, "intervals");
    assert_eq!(
        curve.local_points as usize,
        curve.secs.len() - 1,
        "every point but the 60 s one is the file ride's"
    );
    assert_eq!(watts_at(&curve, 1200.0), 320.0);
    let per_kg = curve.watts_per_kg.as_ref().unwrap();
    let slot = curve.secs.iter().position(|s| *s == 300.0).unwrap();
    assert!((per_kg[slot] - 320.0 / 70.0).abs() < 1e-9);
    assert_eq!(curve.models.len(), 1);
    assert_eq!(
        curve.models[0].critical_power, 240.0,
        "the server's fit is not recomputed"
    );
}

/// Scenario: an e-bike ride intervals.icu holds as a Ride owns the 60 s point
/// of the served cycling curve. The athlete edits its sport to Run, then
/// clears the edit.
///
/// Expected behaviour: while it is a Run the point goes to the next best ride,
/// and when the edit is cleared the ride has it again.
#[test]
fn a_ride_edited_out_of_the_curves_family_gives_its_point_to_the_next_best() {
    let engine = mixed_library(NOW - 3 * DAY_S, 320.0);
    let retype = |sport: &str| {
        engine
            .db
            .execute(
                "UPDATE activity_metrics SET sport_type = ?1 WHERE activity_id = 'i-ride'",
                params![sport],
            )
            .unwrap();
    };

    retype("Run");
    let (_, curve) = pooled_power(&engine, 42);
    let curve = curve.expect("a stored body");
    assert_eq!(owner_at(&curve, 60.0), "src-file");
    assert_eq!(watts_at(&curve, 60.0), 320.0);

    retype("Ride");
    let (_, curve) = pooled_power(&engine, 42);
    let curve = curve.expect("a stored body");
    assert_eq!(owner_at(&curve, 60.0), "i-ride");
    assert_eq!(watts_at(&curve, 60.0), 400.0);
}

#[test]
fn an_unserved_ride_outside_the_window_leaves_the_server_curve_as_it_is() {
    let engine = mixed_library(NOW - 60 * DAY_S, 320.0);

    let (_, curve) = pooled_power(&engine, 42);
    let curve = curve.expect("a stored body");
    let server = parse_power_curve(SERVER_POWER, "Ride", curve.fetched_at as i64).unwrap();

    assert_eq!(format!("{curve:?}").len(), format!("{server:?}").len());
    assert_eq!(curve.watts, server.watts);
    assert_eq!(curve.local_points, 0);
    assert_eq!(curve.source, "intervals");
}

fn laid_window(body: &str) -> serde_json::Map<String, Value> {
    let mut body: Value = serde_json::from_str(body).unwrap();
    body["list"][0].take().as_object().unwrap().clone()
}

/// A ride whose curve holds `watts` at each of the given durations.
fn power_ride(id: &str, held: &[(u32, f32)]) -> RideCurve {
    let mut points = vec![0.0; POWER_DURATIONS.len()];
    for &(secs, watts) in held {
        points[POWER_DURATIONS.iter().position(|&d| d == secs).unwrap()] = watts;
    }
    ride(id, NOW - DAY_S, points)
}

fn numbers(window: &serde_json::Map<String, Value>, key: &str) -> Vec<f64> {
    number_array(window, key)
}

#[test]
fn a_ride_below_the_server_points_lays_nothing_over_them() {
    let mut window = laid_window(SERVER_POWER);
    let before = window.clone();
    let lower = power_ride("src-file", &[(60, 200.0), (300, 200.0), (1200, 200.0)]);

    let (laid, owned) = lay_rides_over(&mut window, &[&lower], &axis_of(CurveKind::Power));

    assert_eq!((laid, owned), (0, vec![]));
    assert_eq!(window, before);
}

#[test]
fn a_ride_that_ties_a_server_point_leaves_it_with_the_server() {
    let mut window = laid_window(SERVER_POWER);
    let tie = power_ride("src-file", &[(300, 300.0)]);

    let (laid, _) = lay_rides_over(&mut window, &[&tie], &axis_of(CurveKind::Power));

    assert_eq!(laid, 0);
    assert_eq!(string_array(&window, "activity_id").unwrap()[1], "i-ride");
}

#[test]
fn a_duration_the_server_lacks_is_added_in_order_with_its_owner() {
    let mut window = laid_window(SERVER_POWER);
    let between = power_ride("src-file", &[(600, 180.0)]);

    let (laid, owned) = lay_rides_over(&mut window, &[&between], &axis_of(CurveKind::Power));

    assert_eq!((laid, owned), (1, vec![0]));
    assert_eq!(numbers(&window, "secs"), [60.0, 300.0, 600.0, 1200.0]);
    assert_eq!(numbers(&window, "values"), [400.0, 300.0, 180.0, 250.0]);
    assert_eq!(
        string_array(&window, "activity_id").unwrap(),
        ["i-ride", "i-ride", "src-file", "i-ride"]
    );
}

#[test]
fn a_better_ride_takes_the_point_and_the_per_kilogram_best_over_the_body_weight() {
    let mut window = laid_window(SERVER_POWER);
    window.insert("weight".into(), json!(80.0));
    let better = power_ride("src-file", &[(300, 480.0)]);

    let (laid, owned) = lay_rides_over(&mut window, &[&better], &axis_of(CurveKind::Power));

    assert_eq!((laid, owned), (1, vec![0]));
    assert_eq!(numbers(&window, "values")[1], 480.0);
    assert_eq!(numbers(&window, "watts_per_kg")[1], 6.0);
    assert_eq!(
        string_array(&window, "wkg_activity_id").unwrap()[1],
        "src-file"
    );
}

#[test]
fn a_faster_run_takes_a_pace_point_and_a_slower_one_does_not() {
    let mut window = laid_window(SERVER_PACE);
    let mut points = vec![0.0; PACE_DISTANCES.len()];
    let at = |metres: u32| PACE_DISTANCES.iter().position(|&d| d == metres).unwrap();
    points[at(1000)] = 200.0;
    points[at(5000)] = 1000.0;
    let run = ride("src-run", NOW - DAY_S, points);

    let (laid, _) = lay_rides_over(&mut window, &[&run], &axis_of(CurveKind::Pace));

    assert_eq!(laid, 1, "a tie keeps the server's point");
    assert_eq!(numbers(&window, "values"), [200.0, 1000.0]);
    assert_eq!(
        string_array(&window, "activity_id").unwrap(),
        ["i-run", "src-run"]
    );
}

#[test]
fn an_unserved_run_beats_the_server_pace_time_and_is_marked() {
    let engine = engine();
    for (id, at) in [("i-run", NOW - 5 * DAY_S), ("src-run", NOW - DAY_S)] {
        add_activity(&engine, id, "Run", at, &[]);
    }
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i-run", "i-run");
    // 5 m/s for 1300 s: 1000 m in 200 s ties the server, 5000 m in 1000 s beats it.
    let time: Vec<f64> = (0..1300).map(f64::from).collect();
    let distance: Vec<f64> = time.iter().map(|t| t * 5.0).collect();
    engine
        .store_trackless_streams(
            "src-run",
            &[stream("time", time), stream("distance", distance)],
        )
        .unwrap();
    engine
        .set_curve_body(CurveKind::Pace, "Run", 42, false, SERVER_PACE)
        .unwrap();

    let (_, curve) = crate::persistence::curves::pooled::pace_curve_with_unserved(
        &engine.db, "Run", 42, false, READ_AT,
    )
    .unwrap();
    let curve = curve.unwrap();

    let at = |metres: f64| curve.distances.iter().position(|d| *d == metres).unwrap();
    assert_eq!(curve.times[at(5000.0)], 1000.0);
    assert_eq!(curve.activity_ids.as_ref().unwrap()[at(5000.0)], "src-run");
    assert_eq!(
        curve.times[at(1000.0)],
        200.0,
        "a tie keeps the server's point"
    );
    assert_eq!(curve.activity_ids.as_ref().unwrap()[at(1000.0)], "i-run");
    assert!(curve.local_points >= 1);
    assert_eq!(curve.activities["src-run"].source, SOURCE_LOCAL);
}

fn pooled_power(
    engine: &PersistentEngine,
    days: i64,
) -> (bool, Option<crate::persistence::curves::FfiPowerCurve>) {
    crate::persistence::curves::pooled::power_curve_with_unserved(&engine.db, "Ride", days, READ_AT)
        .unwrap()
}

fn owner_at(curve: &crate::persistence::curves::FfiPowerCurve, secs: f64) -> &str {
    let slot = curve.secs.iter().position(|s| *s == secs).unwrap();
    &curve.activity_ids.as_ref().unwrap()[slot]
}

fn set_training_load(engine: &PersistentEngine, id: &str, load: f64) {
    engine
        .db
        .execute(
            "UPDATE activity_metrics SET training_load = ?2 WHERE activity_id = ?1",
            params![id, load],
        )
        .unwrap();
}

fn connect_intervals(engine: &PersistentEngine) {
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        Some("a1"),
        10,
    )
    .unwrap();
}

fn serve_load(engine: &PersistentEngine, at: i64, ctl: f64, atl: f64) {
    crate::persistence::wellness_store::write_intervals_days(
        &engine.db,
        &[crate::persistence::wellness::WellnessRow {
            date: local_stamp(at)[..10].to_string(),
            ctl: Some(ctl),
            atl: Some(atl),
            ramp_rate: Some(0.0),
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: None,
        }],
    )
    .unwrap();
}

fn wellness_rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT COUNT(*) FROM wellness", [], |row| row.get(0))
        .unwrap()
}

/// A library intervals.icu serves through the day of `RIDE_AT`, with one
/// ride of its own the day before that the server never saw, carrying a load.
fn served_through_ride_day() -> PersistentEngine {
    let engine = engine();
    connect_intervals(&engine);
    add_activity(
        &engine,
        "src-watch-1",
        "Ride",
        RIDE_AT - DAY_S,
        &power_streams(vec![200.0; 600]),
    );
    set_training_load(&engine, "src-watch-1", 80.0);
    serve_load(&engine, RIDE_AT, 50.0, 40.0);
    engine
}

/// Scenario: a library intervals.icu serves through one day is rolled three
/// days on, and again a month after intervals.icu is removed.
///
/// Expected behaviour: neither roll writes a wellness day; the served day is
/// the only one.
#[test]
fn the_day_roll_writes_no_wellness_day_with_intervals_or_after_its_removal() {
    let engine = served_through_ride_day();
    settle_day(&engine.db, RIDE_AT + 3 * DAY_S).unwrap();
    assert_eq!(wellness_rows(&engine), 1);

    crate::persistence::library_sources::remove_source(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        20,
    )
    .unwrap();
    settle_day(&engine.db, RIDE_AT + 30 * DAY_S).unwrap();
    assert_eq!(wellness_rows(&engine), 1);
}

#[test]
fn a_library_with_no_curve_to_roll_is_not_rolled_and_costs_one_statement() {
    use rusqlite::trace::{TraceEvent, TraceEventCodes};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let mut engine = served_through_ride_day();
    let seen = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&seen);
    engine
        .db
        .trace_v2(
            TraceEventCodes::SQLITE_TRACE_STMT,
            Some(move |event: TraceEvent<'_>| {
                if matches!(event, TraceEvent::Stmt(..)) {
                    counter.fetch_add(1, Ordering::SeqCst);
                }
            }),
        )
        .unwrap();

    assert!(!settle_day(&engine.db, RIDE_AT + 3 * DAY_S).unwrap());

    assert_eq!(seen.load(Ordering::SeqCst), 1);
}

// ----------------------------------------------------------------------------
// A stored server body read against the clock
// ----------------------------------------------------------------------------

/// The day the server body was synced on, and the read a week later.
const SYNCED: i64 = NOW;
const WEEK_LATER: Clock = Clock {
    now_seconds: SYNCED + 7 * DAY_S,
    now_wall_seconds: SYNCED + 7 * DAY_S,
};
const SYNC_DAY: Clock = Clock {
    now_seconds: SYNCED,
    now_wall_seconds: SYNCED,
};

/// A server power body over `days` whose every point is `owner`'s 300 W.
fn served_power(days: i64, owner: &str) -> String {
    json!({
        "list": [{
            "start_date_local": "2023-10-05T00:00:00",
            "end_date_local": "2023-11-16T00:00:00",
            "days": days,
            "weight": 75.0,
            "secs": [60, 300, 1200],
            "values": [300.0, 300.0, 300.0],
            "activity_id": [owner, owner, owner],
            "watts_per_kg": [4.0, 4.0, 4.0],
            "wkg_activity_id": [owner, owner, owner],
            "powerModels": [{"type": "ECP", "criticalPower": 240.0, "wPrime": 20000.0, "ftp": 245.0}]
        }],
        "activities": {
            owner: {"id": owner, "name": "Served", "start_date_local": "2023-10-07T08:00:00"}
        }
    })
    .to_string()
}

/// Ride `i1` 40 days before the sync at 300 W, ride `i2` 3 days before it at
/// 200 W for `i2_secs`, and the server's 42-day and all-time bodies naming
/// `i1` at every point.
fn aged_library(i2_secs: usize) -> PersistentEngine {
    let engine = engine();
    add_activity(
        &engine,
        "i1",
        "Ride",
        SYNCED - 40 * DAY_S,
        &power_streams(vec![300.0; 1300]),
    );
    add_activity(
        &engine,
        "i2",
        "Ride",
        SYNCED - 3 * DAY_S,
        &power_streams(vec![200.0; i2_secs]),
    );
    for days in [42, ALL_TIME_CURVE_DAYS] {
        engine
            .set_curve_body(
                CurveKind::Power,
                "Ride",
                days,
                false,
                &served_power(days, "i1"),
            )
            .unwrap();
    }
    engine
}

fn remove_intervals(engine: &PersistentEngine) {
    crate::persistence::library_sources::remove(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        SYNCED,
    )
    .unwrap();
}

fn power_read(
    engine: &PersistentEngine,
    days: i64,
    clock: Clock,
) -> crate::persistence::curves::FfiPowerCurve {
    crate::persistence::curves::pooled::power_curve_with_unserved(&engine.db, "Ride", days, clock)
        .unwrap()
        .1
        .expect("a stored body")
}

/// Scenario: intervals.icu was removed, so its 42-day body is never synced
/// again, and a week later the ride that held its 300 s best has left the
/// window.
///
/// Expected behaviour: the point reads the best stored ride still inside the
/// window, and the served model is dropped rather than fitted again, since it
/// no longer describes the points.
#[test]
fn a_best_that_left_its_window_gives_way_to_a_ride_inside_it_and_the_served_model_is_dropped() {
    let engine = aged_library(1300);
    remove_intervals(&engine);

    let curve = power_read(&engine, 42, WEEK_LATER);

    assert_eq!(owner_at(&curve, 300.0), "i2");
    assert_eq!(watts_at(&curve, 300.0), 200.0);
    assert!(
        curve
            .activity_ids
            .as_ref()
            .unwrap()
            .iter()
            .all(|id| id == "i2"),
        "no point keeps the ride that left"
    );
    assert!(curve.models.is_empty(), "{:?}", curve.models);
    assert!(!curve.activities.contains_key("i1"));
}

#[test]
fn a_connected_library_moves_the_aged_point_and_keeps_the_served_model() {
    let engine = aged_library(1300);

    let curve = power_read(&engine, 42, WEEK_LATER);

    assert_eq!(owner_at(&curve, 300.0), "i2");
    assert_eq!(watts_at(&curve, 300.0), 200.0);
    assert_eq!(curve.models.len(), 1);
    assert_eq!(
        curve.models[0].kind, "ECP",
        "the next sync replaces the body"
    );
    assert_eq!(curve.models[0].critical_power, 240.0);
}

#[test]
fn the_all_time_body_keeps_a_best_whose_ride_is_still_stored() {
    let engine = aged_library(1300);
    remove_intervals(&engine);

    let curve = power_read(&engine, ALL_TIME_CURVE_DAYS, WEEK_LATER);

    assert_eq!(owner_at(&curve, 300.0), "i1");
    assert_eq!(watts_at(&curve, 300.0), 300.0);
}

/// Record that intervals.icu holds each of `rides`, begun at the local stamp.
fn census(engine: &PersistentEngine, rides: &[(&str, &str)]) {
    for (id, start) in rides {
        engine
            .db
            .execute(
                "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local)
                 VALUES ('a1', ?1, ?2)",
                params![id, start],
            )
            .unwrap();
    }
}

#[test]
fn the_all_time_body_drops_a_best_whose_ride_is_no_longer_stored() {
    let engine = aged_library(1300);
    census(
        &engine,
        &[("i1", "2023-10-07T02:13:20"), ("i2", "2023-11-13T02:13:20")],
    );
    engine
        .set_curve_body(
            CurveKind::Power,
            "Ride",
            ALL_TIME_CURVE_DAYS,
            false,
            &served_power(ALL_TIME_CURVE_DAYS, "i-gone"),
        )
        .unwrap();

    let curve = power_read(&engine, ALL_TIME_CURVE_DAYS, WEEK_LATER);

    assert_eq!(owner_at(&curve, 300.0), "i1");
    assert!(
        !curve
            .activity_ids
            .as_ref()
            .unwrap()
            .iter()
            .any(|id| id == "i-gone")
    );
}

#[test]
fn a_body_whose_every_ride_is_inside_its_window_comes_back_byte_for_byte() {
    let engine = engine();
    add_activity(
        &engine,
        "i1",
        "Ride",
        SYNCED - 3 * DAY_S,
        &power_streams(vec![300.0; 1300]),
    );
    let raw = served_power(42, "i1");

    let read = read_served_body(
        &engine.db,
        CurveKind::Power,
        "Ride",
        42,
        false,
        &raw,
        WEEK_LATER,
    )
    .unwrap();

    assert_eq!(read, raw);
}

/// Scenario: a library intervals.icu serves in full, read on the day it synced.
///
/// Expected behaviour: every curve body reads as it was stored.
#[test]
fn an_intervals_only_library_read_on_the_day_of_its_sync_reads_every_body_as_stored() {
    let engine = aged_library(1300);
    add_activity(&engine, "i-run", "Run", SYNCED - 5 * DAY_S, &[]);
    for (kind, sport, days, gap, raw) in [
        (CurveKind::Power, "Ride", 42, false, served_power(42, "i1")),
        (
            CurveKind::Power,
            "Ride",
            ALL_TIME_CURVE_DAYS,
            false,
            served_power(ALL_TIME_CURVE_DAYS, "i1"),
        ),
        (CurveKind::Pace, "Run", 42, false, SERVER_PACE.to_string()),
        (CurveKind::Pace, "Run", 42, true, SERVER_PACE.to_string()),
    ] {
        let read = read_served_body(&engine.db, kind, sport, days, gap, &raw, SYNC_DAY).unwrap();
        assert_eq!(read, raw, "{kind:?} {sport} {days} gap {gap}");
    }
}

#[test]
fn a_dropped_point_no_stored_ride_reaches_is_absent_not_nought() {
    let engine = aged_library(600);
    remove_intervals(&engine);

    let curve = power_read(&engine, 42, WEEK_LATER);

    assert!(
        !curve.secs.contains(&1200.0),
        "the 600 s ride reaches no 20 minutes"
    );
    assert!(curve.watts.iter().all(|w| *w > 0.0));
    assert_eq!(curve.secs.len(), curve.watts.len());
    assert_eq!(watts_at(&curve, 300.0), 200.0);
}

/// Scenario: the library holds only the rides it fetched, and the server's
/// body names a ride intervals.icu holds that was never fetched.
///
/// Expected behaviour: the point stands on the body's figure until the ride's
/// own date leaves the window.
#[test]
fn a_best_from_a_ride_never_fetched_stands_until_it_leaves_its_window() {
    let engine = aged_library(1300);
    census(
        &engine,
        &[
            ("i1", "2023-10-07T02:13:20"),
            ("i2", "2023-11-13T02:13:20"),
            ("i-old", "2023-10-07T08:00:00"),
        ],
    );
    let raw = served_power(42, "i-old");

    let read = |clock| {
        read_served_body(&engine.db, CurveKind::Power, "Ride", 42, false, &raw, clock).unwrap()
    };

    assert_eq!(read(SYNC_DAY), raw);
    let aged = crate::persistence::curves::parse_power_curve(&read(WEEK_LATER), "Ride", 0).unwrap();
    assert_eq!(owner_at(&aged, 300.0), "i2");
    assert!(!aged.activities.contains_key("i-old"));
}

fn serve_eftp(engine: &PersistentEngine, at: i64, eftp: f64) {
    crate::persistence::wellness_store::write_intervals_days(
        &engine.db,
        &[crate::persistence::wellness::WellnessRow {
            date: local_stamp(at)[..10].to_string(),
            ctl: None,
            atl: None,
            ramp_rate: None,
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: Some(format!(
                r#"{{"sportInfo":[{{"type":"Ride","eftp":{eftp}}}]}}"#
            )),
        }],
    )
    .unwrap();
}

fn computed_eftp(engine: &PersistentEngine, at: i64) -> Option<f64> {
    engine
        .db
        .query_row(
            "SELECT eftp FROM wellness_computed WHERE date = ?1",
            params![local_stamp(at)[..10].to_string()],
            |row| row.get(0),
        )
        .optional()
        .unwrap()
        .flatten()
}

fn shown_eftp(engine: &PersistentEngine, at: i64) -> Option<f64> {
    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM wellness WHERE date = ?1",
            params![local_stamp(at)[..10].to_string()],
            |row| row.get(0),
        )
        .optional()
        .unwrap()?;
    serde_json::from_str::<Value>(&raw).unwrap()["sportInfo"][0]["eftp"].as_f64()
}

fn marks(engine: &PersistentEngine) -> Vec<(String, f64, f64)> {
    engine
        .db
        .prepare("SELECT activity_id, eftp, delta FROM eftp_changes ORDER BY date")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn pace_readings(engine: &PersistentEngine, sport: &str) -> Vec<(i64, f64)> {
    engine
        .db
        .prepare(
            "SELECT date, critical_speed FROM pace_history
              WHERE sport_type = ?1 AND window_days = 42 ORDER BY date",
        )
        .unwrap()
        .query_map([sport], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Scenario: intervals.icu served an eFTP five days before a hard ride it does
/// not serve.
///
/// Expected behaviour: the ride's day holds no eFTP and the ride carries no
/// change mark. Nothing is fitted from the ride's power.
#[test]
fn a_day_with_no_served_eftp_has_none_and_no_change_mark() {
    let engine = engine();
    serve_eftp(&engine, RIDE_AT - 5 * DAY_S, 250.0);
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![400.0; 1500]),
    );

    refresh(&engine.db, NOW).unwrap();

    assert_eq!(computed_eftp(&engine, RIDE_AT), None);
    assert_eq!(shown_eftp(&engine, RIDE_AT), None);
    assert_eq!(shown_eftp(&engine, RIDE_AT - 5 * DAY_S), Some(250.0));
    assert!(marks(&engine).is_empty());
}

/// Scenario: a library upgraded from a build that fitted daily eFTPs holds a
/// fitted day, the change mark that build wrote for its ride, the state of
/// the fit, and beside them a day and a mark intervals.icu served.
///
/// Expected behaviour: the next fold clears the fitted day, its mark and the
/// state, and leaves the served day and the served mark as they were. A
/// second fold changes nothing.
#[test]
fn a_fold_clears_the_eftp_an_earlier_build_fitted_and_keeps_the_served_one() {
    let engine = engine();
    serve_eftp(&engine, RIDE_AT - 5 * DAY_S, 250.0);
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![400.0; 1500]),
    );
    add_activity(
        &engine,
        "i-served",
        "Ride",
        RIDE_AT - 5 * DAY_S,
        &power_streams(vec![300.0; 1500]),
    );
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw)
             VALUES ('i-served', ?1, '{\"icu_rolling_ftp\":250,\"icu_rolling_ftp_delta\":5}')",
            params![RIDE_AT - 5 * DAY_S],
        )
        .unwrap();
    engine
        .set_eftp_change("i-served", RIDE_AT - 5 * DAY_S, 250.0, 5.0, "Ride")
        .unwrap();
    engine
        .set_eftp_change("src-garmin-1", RIDE_AT, 281.0, 31.0, "Ride")
        .unwrap();
    let fitted_day = local_stamp(RIDE_AT)[..10].to_string();
    engine
        .db
        .execute(
            "INSERT INTO wellness_computed (date, eftp, updated_at) VALUES (?1, 281.0, 0)",
            [&fitted_day],
        )
        .unwrap();
    crate::persistence::wellness_store::resolve_dates(&engine.db, [fitted_day.as_str()]).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO settings (key, value) VALUES (?1, '{}')",
            [super::FITTED_EFTP_STATE_KEY],
        )
        .unwrap();
    assert_eq!(shown_eftp(&engine, RIDE_AT), Some(281.0));

    refresh(&engine.db, NOW).unwrap();

    assert_eq!(computed_eftp(&engine, RIDE_AT), None);
    assert_eq!(shown_eftp(&engine, RIDE_AT), None);
    assert_eq!(shown_eftp(&engine, RIDE_AT - 5 * DAY_S), Some(250.0));
    assert_eq!(marks(&engine), vec![("i-served".into(), 250.0, 5.0)]);
    assert_eq!(
        crate::persistence::settings::setting_from(&engine.db, super::FITTED_EFTP_STATE_KEY)
            .unwrap(),
        None
    );
    refresh(&engine.db, NOW).unwrap();
    assert_eq!(marks(&engine), vec![("i-served".into(), 250.0, 5.0)]);
}

#[test]
fn a_page_that_serves_the_day_afterwards_takes_the_figure_and_the_mark() {
    let engine = engine();
    serve_eftp(&engine, RIDE_AT - 5 * DAY_S, 250.0);
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![400.0; 1500]),
    );
    refresh(&engine.db, NOW).unwrap();

    serve_eftp(&engine, RIDE_AT, 260.0);
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw)
             VALUES ('src-garmin-1', ?1, '{\"icu_rolling_ftp\":260,\"icu_rolling_ftp_delta\":10}')",
            params![RIDE_AT],
        )
        .unwrap();
    engine
        .set_eftp_change("src-garmin-1", RIDE_AT, 260.0, 10.0, "Ride")
        .unwrap();
    engine.drop_veloq_figures().unwrap();
    refresh(&engine.db, NOW).unwrap();

    assert_eq!(shown_eftp(&engine, RIDE_AT), Some(260.0));
    assert_eq!(computed_eftp(&engine, RIDE_AT), None);
    assert_eq!(marks(&engine), vec![("src-garmin-1".into(), 260.0, 10.0)]);
}

/// A pace reading of `speed` on the day `at` falls on, as a sync or an earlier
/// build would have left it.
fn serve_pace(engine: &PersistentEngine, at: i64, speed: f64) {
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO pace_history
             (date, sport_type, critical_speed, window_days) VALUES (?1, 'Run', ?2, 42)",
            params![at.div_euclid(DAY_S) * DAY_S, speed],
        )
        .unwrap();
}

/// Put the library back as a build that fitted its own figures left it: no
/// record that they were cleared.
fn forget_the_clearing(engine: &PersistentEngine) {
    engine
        .db
        .execute(
            "DELETE FROM settings WHERE key = ?1",
            [super::FITTED_FIGURES_CLEARED_KEY],
        )
        .unwrap();
}

fn run_streams(speed: f64) -> Vec<StreamDto> {
    let time: Vec<f64> = (0..=1300).map(f64::from).collect();
    let distance: Vec<f64> = time.iter().map(|t| t * speed).collect();
    vec![stream("time", time), stream("distance", distance)]
}

#[test]
fn a_library_with_no_intervals_icu_fits_no_pace_reading() {
    let engine = engine();
    let days = [RIDE_AT - 30 * DAY_S, RIDE_AT - 15 * DAY_S, RIDE_AT];
    for (n, at) in days.into_iter().enumerate() {
        add_activity(
            &engine,
            &format!("src-garmin-{n}"),
            "Run",
            at,
            &run_streams(4.0),
        );
    }

    refresh(&engine.db, NOW).unwrap();

    assert!(pace_readings(&engine, "Run").is_empty());
    assert_eq!(engine.get_pace_trend("Run").sample_count, 0);
}

/// Scenario: a connected library holds two pace readings intervals.icu
/// served, one a week before a run file the server does not hold and one on
/// the day before it. The run is imported and the figures are refreshed.
///
/// Expected behaviour: the readings are the two the server served, none is
/// added for the run's day and the pace trend is unmoved.
#[test]
fn a_run_intervals_icu_does_not_serve_leaves_the_served_pace_readings_as_they_were() {
    let engine = engine();
    connect_intervals(&engine);
    for (id, at) in [("i-run", RIDE_AT - 7 * DAY_S), ("i-run2", RIDE_AT - DAY_S)] {
        add_activity(&engine, id, "Run", at, &run_streams(4.0));
        crate::persistence::ride_sources::record(
            &engine.db,
            id,
            crate::persistence::SourceKind::Intervals,
            "a1",
            id,
            1,
        )
        .unwrap();
        serve_pace(&engine, at, 4.1);
    }
    let served = pace_readings(&engine, "Run");
    assert_eq!(served.len(), 2);
    add_activity(&engine, "src-new-run", "Run", RIDE_AT, &run_streams(5.0));

    refresh(&engine.db, NOW).unwrap();

    assert_eq!(pace_readings(&engine, "Run"), served);
    assert_eq!(engine.get_pace_trend("Run").sample_count, 2);
}

#[test]
fn a_library_intervals_icu_serves_in_full_gets_no_phone_figures() {
    let engine = engine();
    connect_intervals(&engine);
    add_activity(
        &engine,
        "i1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![400.0; 1500]),
    );
    add_activity(&engine, "i2", "Run", RIDE_AT, &run_streams(4.0));
    for id in ["i1", "i2"] {
        crate::persistence::ride_sources::record(
            &engine.db,
            id,
            crate::persistence::SourceKind::Intervals,
            "a1",
            id,
            1,
        )
        .unwrap();
    }
    serve_eftp(&engine, RIDE_AT, 380.0);

    refresh(&engine.db, NOW).unwrap();

    assert_eq!(computed_eftp(&engine, RIDE_AT), None);
    assert!(marks(&engine).is_empty());
    assert!(pace_readings(&engine, "Run").is_empty());
}

// ----------------------------------------------------------------------------
// The figures an earlier build fitted
// ----------------------------------------------------------------------------

/// Scenario: a library upgraded from a build that fitted its own critical
/// speed and critical power holds, beside a reading a server served on a day
/// with no run of the phone's own, a reading fitted on each of two run days, a
/// library power body carrying a fitted model, and the state of the fit.
///
/// Expected behaviour: the next refresh takes the two fitted readings, the
/// model and the state, and leaves the served reading. A reading stored on a
/// run day after that is left, since the clearing is done once.
#[test]
fn a_refresh_clears_the_pace_readings_and_models_an_earlier_build_fitted_once() {
    let engine = engine();
    add_activity(
        &engine,
        "src-run1",
        "Run",
        RIDE_AT - 10 * DAY_S,
        &run_streams(4.0),
    );
    add_activity(&engine, "src-run2", "Run", RIDE_AT, &run_streams(4.0));
    add_activity(
        &engine,
        "src-ride",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 1500]),
    );
    refresh(&engine.db, NOW).unwrap();
    let (raw, _, _) = stored_body_of(&engine.db, "power", "Ride", 42)
        .unwrap()
        .expect("a library body");
    let mut body: Value = serde_json::from_str(&raw).unwrap();
    body["list"][0]["powerModels"] = json!([{
        "type": "CP_LINEAR", "criticalPower": 250.0, "wPrime": 1.0, "ftp": 250.0
    }]);
    engine
        .db
        .execute(
            "UPDATE curve_bodies SET raw = ?1 WHERE kind = 'power' AND sport = 'Ride' AND days = 42",
            [body.to_string()],
        )
        .unwrap();
    serve_pace(&engine, RIDE_AT - 100 * DAY_S, 3.9);
    serve_pace(&engine, RIDE_AT - 10 * DAY_S, 4.0);
    serve_pace(&engine, RIDE_AT, 4.0);
    engine
        .db
        .execute(
            "INSERT INTO settings (key, value) VALUES (?1, '{}')",
            [format!("{PACE_FIT_STATE_PREFIX}Run")],
        )
        .unwrap();
    forget_the_clearing(&engine);

    refresh(&engine.db, NOW).unwrap();

    assert_eq!(
        pace_readings(&engine, "Run"),
        vec![(RIDE_AT.div_euclid(DAY_S) * DAY_S - 100 * DAY_S, 3.9)]
    );
    let (raw, _, _) = stored_body_of(&engine.db, "power", "Ride", 42)
        .unwrap()
        .expect("a library body");
    assert!(!raw.contains("powerModels"), "{raw}");
    assert_eq!(
        crate::persistence::settings::setting_from(
            &engine.db,
            &format!("{PACE_FIT_STATE_PREFIX}Run")
        )
        .unwrap(),
        None
    );
    serve_pace(&engine, RIDE_AT, 4.2);
    refresh(&engine.db, NOW).unwrap();
    assert_eq!(pace_readings(&engine, "Run").len(), 2);
}

/// Scenario: a connected library's server served the reading of the day a
/// phone-only run was imported, and an older fitted reading sits on another
/// day of that kind. The library was left by a build that fitted its own.
///
/// Expected behaviour: the clearing keeps the reading of the day the stored
/// server body ends on and takes the older one.
#[test]
fn the_clearing_keeps_the_reading_of_the_day_the_server_body_ends_on() {
    let engine = engine();
    connect_intervals(&engine);
    add_activity(
        &engine,
        "src-old",
        "Run",
        RIDE_AT - 9 * DAY_S,
        &run_streams(4.0),
    );
    add_activity(&engine, "src-new", "Run", RIDE_AT, &run_streams(4.0));
    let end = local_stamp(RIDE_AT);
    engine
        .set_curve_body(
            CurveKind::Pace,
            "Run",
            42,
            false,
            &json!({
                "list": [{
                    "days": 42,
                    "end_date_local": end,
                    "distance": [1000],
                    "values": [250.0],
                    "paceModels": [{"type": "CS", "criticalSpeed": 4.2, "dPrime": 180, "r2": 0.97}]
                }],
                "activities": {}
            })
            .to_string(),
        )
        .unwrap();
    serve_pace(&engine, RIDE_AT - 9 * DAY_S, 3.8);
    forget_the_clearing(&engine);

    refresh(&engine.db, NOW).unwrap();

    let readings = pace_readings(&engine, "Run");
    assert_eq!(readings.len(), 1, "{readings:?}");
    assert_eq!(readings[0].0, RIDE_AT.div_euclid(DAY_S) * DAY_S);
    assert!((readings[0].1 - 4.2).abs() < 1e-9);
}
