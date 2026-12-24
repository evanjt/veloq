//! Scenario: an athlete with no power meter, or in a sport with no pace, reads
//! the highest heart rate held for each standard duration, per activity and
//! over a window of the library.
//!
//! Expected behaviour: a steady effort answers its own heart rate at every
//! duration up to its length; a dropout ends a run and is never averaged
//! through; the window curve takes the higher of two activities at each
//! duration and names the one that holds it; an activity with no heart-rate
//! stream writes no row; a library from before the figures were kept answers
//! how many activities are still owed, then the curve once the backfill has
//! walked them.

use super::*;
use crate::net::types::StreamDto;
use crate::persistence::PersistentEngine;
use crate::persistence::fitness::curve_backfill::owed_ids;
use crate::persistence::fitness::curves_local::POWER_DURATIONS;
use rusqlite::params;
use std::collections::HashSet;
use tempfile::TempDir;

const AT: i64 = 1_700_000_000;
const DAY_S: i64 = 86_400;
const NOW: i64 = AT + 10 * DAY_S;

fn slot(secs: u32) -> usize {
    POWER_DURATIONS.iter().position(|&d| d == secs).unwrap()
}

fn open() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let engine = PersistentEngine::new(dir.path().join("hr_curve.db").to_str().unwrap()).unwrap();
    (dir, engine)
}

fn stream(kind: &str, data: Vec<Option<f64>>) -> StreamDto {
    StreamDto {
        kind: kind.into(),
        data,
        data2: None,
        lists: None,
    }
}

fn clock(len: usize) -> StreamDto {
    stream("time", (0..len).map(|t| Some(t as f64)).collect())
}

fn steady(bpm: f64, secs: usize) -> Vec<StreamDto> {
    vec![clock(secs), stream("heartrate", vec![Some(bpm); secs])]
}

fn add(engine: &PersistentEngine, id: &str, sport: &str, at: i64, streams: &[StreamDto]) {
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
    engine.store_trackless_streams(id, streams).unwrap();
}

fn hr_rows(engine: &PersistentEngine, id: &str) -> i64 {
    engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM activity_curves WHERE activity_id = ?1 AND kind = 'hr'",
            params![id],
            |row| row.get(0),
        )
        .unwrap()
}

fn bpm_at(curve: &FfiHeartRateCurve, secs: f64) -> Option<f64> {
    curve
        .secs
        .iter()
        .position(|s| *s == secs)
        .map(|i| curve.bpm[i])
}

#[test]
fn a_ride_holding_five_minutes_at_a_heart_rate_answers_that_figure_at_five_minutes() {
    let mut bpm = vec![Some(120.0); 900];
    bpm[300..600].fill(Some(171.0));
    let streams = [clock(900), stream("heartrate", bpm)];

    let points = heart_rate_points(&streams).expect("a heart-rate stream");

    assert_eq!(points[slot(300)], 171.0);
    assert!(points[slot(600)] < 171.0, "ten minutes dilutes the effort");
    assert_eq!(points[slot(3600)], 0.0, "the ride is 15 minutes long");
}

#[test]
fn a_dropout_ends_a_run_and_is_never_averaged_through() {
    // 400 s at 150, one sample lost, then 250 s at 180.
    let mut bpm = vec![Some(150.0); 400];
    bpm.push(None);
    bpm.extend(vec![Some(180.0); 250]);
    let streams = [clock(bpm.len()), stream("heartrate", bpm)];

    let points = heart_rate_points(&streams).unwrap();

    assert_eq!(points[slot(240)], 180.0);
    assert_eq!(
        points[slot(300)],
        150.0,
        "the 180 run is 250 s long, and no 300 s window may cross the dropout"
    );
    assert_eq!(points[slot(600)], 0.0, "no unbroken ten minutes");
}

#[test]
fn a_zero_reading_and_a_gap_in_the_clock_are_dropouts_too() {
    let mut bpm = vec![Some(160.0); 100];
    bpm[50] = Some(0.0);
    let streams = [clock(100), stream("heartrate", bpm)];
    let points = heart_rate_points(&streams).unwrap();
    assert_eq!(
        points[slot(60)],
        0.0,
        "no 60 s run: 50 s either side of the zero"
    );
    assert_eq!(points[slot(45)], 160.0);

    let time = stream(
        "time",
        [0.0, 1.0, 2.0, 3.0, 10.0, 11.0, 12.0, 13.0]
            .map(Some)
            .to_vec(),
    );
    let bpm = stream("heartrate", vec![Some(150.0); 8]);
    let points = heart_rate_points(&[time, bpm]).unwrap();
    assert_eq!(points[slot(4)], 150.0);
    assert_eq!(
        points[slot(5)],
        0.0,
        "the clock jumped 7 s between the runs"
    );
}

/// A clock whose steps repeat `pattern` seconds until it passes `secs`.
fn uneven_clock(pattern: &[usize], secs: usize) -> Vec<f64> {
    let mut stamps = vec![0.0];
    let mut at = 0;
    for step in pattern.iter().cycle() {
        at += step;
        if at > secs {
            break;
        }
        stamps.push(at as f64);
    }
    stamps
}

#[test]
fn a_watch_that_writes_only_on_a_change_has_unbroken_runs_across_its_usual_gaps() {
    let stamps = uneven_clock(&[1, 3, 5, 7], 3700);
    let bpm = vec![Some(160.0); stamps.len()];
    let streams = [
        stream("time", stamps.into_iter().map(Some).collect()),
        stream("heartrate", bpm),
    ];
    let points = heart_rate_points(&streams).unwrap();
    for secs in [60, 600, 1200] {
        assert_eq!(points[slot(secs)], 160.0, "{secs} s on an uneven clock");
    }
}

#[test]
fn streams_without_heart_rate_have_no_figures() {
    let streams = [clock(100), stream("watts", vec![Some(200.0); 100])];
    assert!(heart_rate_points(&streams).is_none());
}

#[test]
fn the_window_curve_takes_the_higher_of_two_activities_at_each_duration_and_names_it() {
    let (_dir, engine) = open();
    // `long` holds 150 bpm for 20 minutes; `short` holds 180 bpm for 5 minutes.
    add(&engine, "src-long", "Ride", AT, &steady(150.0, 1200));
    add(&engine, "src-short", "Run", AT + DAY_S, &steady(180.0, 300));
    add(
        &engine,
        "src-walk",
        "Hike",
        AT + 2 * DAY_S,
        &steady(200.0, 3600),
    );

    let curve = heart_rate_curve_ending(&engine.db, "Ride", 30, NOW, NOW).unwrap();

    // The cycling family does not hold the run or the hike.
    assert_eq!(bpm_at(&curve, 300.0), Some(150.0));
    assert_eq!(
        curve.activity_ids[curve.secs.iter().position(|s| *s == 300.0).unwrap()],
        "src-long"
    );
    assert_eq!(bpm_at(&curve, 1200.0), Some(150.0));
    assert_eq!(bpm_at(&curve, 1500.0), None, "no ride is that long");
    assert_eq!(curve.owed, 0);
    assert_eq!(curve.source, "veloq");
    assert_eq!(
        curve.activities.keys().collect::<Vec<_>>(),
        vec!["src-long"]
    );

    add(
        &engine,
        "src-hard",
        "VirtualRide",
        AT + 3 * DAY_S,
        &steady(170.0, 600),
    );
    let curve = heart_rate_curve_ending(&engine.db, "Ride", 30, NOW, NOW).unwrap();
    let at = |secs: f64| curve.secs.iter().position(|s| *s == secs).unwrap();
    assert_eq!(curve.bpm[at(300.0)], 170.0);
    assert_eq!(curve.activity_ids[at(300.0)], "src-hard");
    assert_eq!(curve.bpm[at(900.0)], 150.0);
    assert_eq!(curve.activity_ids[at(900.0)], "src-long");
}

#[test]
fn a_sport_with_no_power_or_pace_has_a_curve_from_its_heart_rate() {
    let (_dir, engine) = open();
    add(&engine, "src-row", "Rowing", AT, &steady(165.0, 900));

    let curve = heart_rate_curve_ending(&engine.db, "Rowing", 0, NOW, NOW).unwrap();

    assert_eq!(bpm_at(&curve, 600.0), Some(165.0));
    assert_eq!(curve.activity_ids[0], "src-row");
}

#[test]
fn the_window_keeps_to_its_dates_and_an_empty_one_holds_nothing() {
    let (_dir, engine) = open();
    add(&engine, "src-old", "Ride", AT, &steady(190.0, 600));
    add(
        &engine,
        "src-new",
        "Ride",
        AT + 8 * DAY_S,
        &steady(140.0, 600),
    );

    let week = heart_rate_curve_ending(&engine.db, "Ride", 7, NOW, NOW).unwrap();
    assert_eq!(bpm_at(&week, 300.0), Some(140.0));

    let all = heart_rate_curve_ending(&engine.db, "Ride", 0, NOW, NOW).unwrap();
    assert_eq!(bpm_at(&all, 300.0), Some(190.0));

    let none = heart_rate_curve_ending(&engine.db, "Ride", 7, AT - 100 * DAY_S, NOW).unwrap();
    assert!(none.secs.is_empty() && none.bpm.is_empty() && none.activity_ids.is_empty());
    assert_eq!(none.owed, 0);
}

#[test]
fn an_activity_with_no_heart_rate_stream_writes_no_row() {
    let power_only = || [clock(600), stream("watts", vec![Some(200.0); 600])];

    // A Garmin-only library, then one holding an intervals.icu activity.
    let (_dir, engine) = open();
    add(&engine, "src-power", "Ride", AT, &power_only());
    add(&engine, "src-hr", "Ride", AT, &steady(150.0, 600));
    assert_eq!(hr_rows(&engine, "src-power"), 0);
    assert_eq!(hr_rows(&engine, "src-hr"), 1);

    let (_dir, engine) = open();
    add(&engine, "i-power", "Ride", AT, &power_only());
    add(&engine, "i-hr", "Ride", AT, &steady(150.0, 600));
    assert_eq!(hr_rows(&engine, "i-power"), 0);
    assert_eq!(hr_rows(&engine, "i-hr"), 1);
}

#[test]
fn a_stream_of_dropouts_leaves_a_marker_so_it_is_not_owed_again() {
    let (_dir, engine) = open();
    add(
        &engine,
        "i-dead-strap",
        "Ride",
        AT,
        &[clock(600), stream("heartrate", vec![None; 600])],
    );

    assert_eq!(hr_rows(&engine, "i-dead-strap"), 1);
    assert!(owed_ids(&engine.db).unwrap().is_empty());
    let curve = heart_rate_curve_ending(&engine.db, "Ride", 0, NOW, NOW).unwrap();
    assert!(curve.secs.is_empty());
}

fn forget_heart_rate_figures(engine: &PersistentEngine) {
    engine
        .db
        .execute("DELETE FROM activity_curves WHERE kind = 'hr'", [])
        .unwrap();
}

#[test]
fn a_library_stored_before_the_figures_answers_the_owed_count_then_the_curve() {
    let (_dir, mut engine) = open();
    // One intervals.icu activity makes the library a server one; the other is
    // a Garmin import beside it.
    add(&engine, "i-ride", "Ride", AT, &steady(155.0, 900));
    add(&engine, "src-ride", "Ride", AT + DAY_S, &steady(165.0, 900));
    add(&engine, "i-run", "Run", AT + 2 * DAY_S, &steady(175.0, 900));
    forget_heart_rate_figures(&engine);

    let before = heart_rate_curve_ending(&engine.db, "Ride", 30, NOW, NOW).unwrap();
    assert_eq!(before.owed, 2, "the run is not in the cycling family");
    assert!(before.secs.is_empty(), "nothing is walked yet");

    let mut attempted = HashSet::new();
    let tried = engine
        .backfill_curve_figures_page(&mut attempted, 25)
        .unwrap();
    assert_eq!(tried, 3);

    let after = heart_rate_curve_ending(&engine.db, "Ride", 30, NOW, NOW).unwrap();
    assert_eq!(after.owed, 0);
    assert_eq!(bpm_at(&after, 600.0), Some(165.0));
    assert_eq!(after.activity_ids[0], "src-ride");
    assert!(owed_ids(&engine.db).unwrap().is_empty());
}

#[test]
fn a_garmin_only_library_is_walked_for_heart_rate_but_not_for_power() {
    let (_dir, mut engine) = open();
    add(&engine, "src-ride", "Ride", AT, &steady(150.0, 600));
    forget_heart_rate_figures(&engine);
    assert_eq!(owed_ids(&engine.db).unwrap(), ["src-ride"]);

    engine
        .backfill_curve_figures_page(&mut HashSet::new(), 25)
        .unwrap();

    assert_eq!(hr_rows(&engine, "src-ride"), 1);
    let power: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM activity_curves WHERE kind = 'power'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        power, 0,
        "the refresh owns a Garmin-only library's power curve"
    );
}

#[test]
fn heart_rate_read_every_fifth_second_on_a_one_second_clock_is_unbroken() {
    let bpm: Vec<Option<f64>> = (0..900).map(|s| (s % 5 == 0).then_some(160.0)).collect();
    let streams = [clock(900), stream("heartrate", bpm)];

    let points = heart_rate_points(&streams).unwrap();

    assert_eq!(points[slot(600)], 160.0);
}
