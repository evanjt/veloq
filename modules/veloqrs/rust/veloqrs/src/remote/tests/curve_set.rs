//! Scenario: a page compares two closed seasons of one athlete's power curve,
//! and two of a run's pace curve.
//!
//! Expected behaviour: each checkpoint carries every window's best with the
//! activity that set it, the signed change against the first window as a number
//! and as text, and a flag on the window holding the best of the set. A window
//! with no figure has no change.

use super::*;
use crate::clock::Clock;
use crate::persistence::PersistentEngine;
use crate::persistence::bodies::CurveKind;

const NOW: i64 = 1_760_000_000;
const DAY: i64 = 86_400;
const FIVE_MINUTES: f64 = 300.0;

fn clock() -> Clock {
    Clock {
        now_seconds: NOW,
        now_wall_seconds: NOW,
    }
}

fn stream(kind: &str, data: Vec<f64>) -> crate::net::types::StreamDto {
    crate::net::types::StreamDto {
        kind: kind.into(),
        data: data.into_iter().map(Some).collect(),
        data2: None,
        lists: None,
    }
}

/// A ride holding a steady `watts` for `secs` seconds from `start`.
fn powered(engine: &PersistentEngine, id: &str, start: i64, watts: f64, secs: usize) {
    add_activity(engine, id, "Ride", start);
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

fn add_activity(engine: &PersistentEngine, id: &str, sport: &str, start: i64) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, ?3, 0, 0, 0, 0, ?2, ?1, 0, 0)",
            rusqlite::params![id, start, sport],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, ?3)",
            rusqlite::params![id, start, sport],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

fn window(end: i64) -> Window {
    Window {
        days: 30,
        end: Some(end),
    }
}

fn five_minutes(set: &FfiLinkCurveSet) -> &FfiLinkCurveCheckpoint {
    set.checkpoints
        .iter()
        .find(|c| c.checkpoint == FIVE_MINUTES)
        .unwrap()
}

#[test]
fn the_second_window_is_compared_against_the_first_and_the_better_window_is_flagged() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let first_end = NOW - 100 * DAY;
    let second_end = NOW - 200 * DAY;
    powered(&engine, "season-a", first_end - 5 * DAY, 300.0, 1300);
    powered(&engine, "season-b", second_end - 5 * DAY, 280.0, 1300);

    let set = curve_set(
        &engine.db,
        FfiLinkCurveKind::Power,
        "Ride",
        false,
        &[window(first_end), window(second_end)],
        clock(),
    )
    .unwrap();

    assert_eq!(set.curves.len(), 2);
    assert!(
        set.curves
            .iter()
            .all(|c| c.power.is_some() && c.pace.is_none())
    );
    let row = five_minutes(&set);
    let [first, second] = row.windows.as_slice() else {
        panic!("two windows")
    };
    assert_eq!(first.effort.value, Some(300.0));
    assert_eq!(first.effort.activity_id.as_deref(), Some("season-a"));
    assert_eq!(
        first.effort.activity.as_ref().map(|a| a.name.as_str()),
        Some("season-a")
    );
    assert_eq!(second.effort.value, Some(280.0));
    assert_eq!(first.change, None);
    assert!(first.best && !second.best);
    assert_eq!(second.change, Some(-20.0));
    let text = second.change_text.as_ref().unwrap();
    assert_eq!(
        (text.metric_text.as_str(), text.imperial_text.as_str()),
        ("-20 W", "-20 W")
    );
}

/// A window that runs to today reads the stored curve body, which names the
/// ride by its intervals.icu id. The effort must name the key the library
/// stores the ride under, as the best efforts read does.
#[test]
fn a_window_to_today_names_the_ride_by_its_library_key_not_its_intervals_id() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    add_activity(&engine, "src-garmin-42", "Ride", NOW - 5 * DAY);
    crate::persistence::ride_sources::hold_for_test(&engine.db, "src-garmin-42", "i900");
    engine
        .set_curve_body(
            CurveKind::Power,
            "Ride",
            30,
            false,
            r#"{"list":[{"secs":[300],"values":[300],"activity_id":["i900"]}]}"#,
        )
        .unwrap();

    let set = curve_set(
        &engine.db,
        FfiLinkCurveKind::Power,
        "Ride",
        false,
        &[Window {
            days: 30,
            end: None,
        }],
        clock(),
    )
    .unwrap();

    let [only] = five_minutes(&set).windows.as_slice() else {
        panic!("one window")
    };
    assert_eq!(only.effort.value, Some(300.0));
    assert_eq!(only.effort.activity_id.as_deref(), Some("src-garmin-42"));
    assert_eq!(
        only.effort.activity.as_ref().map(|a| a.name.as_str()),
        Some("src-garmin-42")
    );
}

#[test]
fn a_window_with_no_rides_has_an_empty_curve_and_no_change() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let first_end = NOW - 100 * DAY;
    powered(&engine, "season-a", first_end - 5 * DAY, 300.0, 1300);

    let set = curve_set(
        &engine.db,
        FfiLinkCurveKind::Power,
        "Ride",
        false,
        &[window(first_end), window(NOW - 300 * DAY)],
        clock(),
    )
    .unwrap();

    assert!(set.curves[1].power.is_none());
    let [first, empty] = five_minutes(&set).windows.as_slice() else {
        panic!("two windows")
    };
    assert_eq!(empty.effort.value, None);
    assert_eq!((empty.change, empty.best), (None, false));
    assert!(first.best);
}

#[test]
fn when_the_first_window_has_no_figure_nothing_is_compared() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let second_end = NOW - 200 * DAY;
    powered(&engine, "season-b", second_end - 5 * DAY, 280.0, 1300);

    let set = curve_set(
        &engine.db,
        FfiLinkCurveKind::Power,
        "Ride",
        false,
        &[window(NOW - 100 * DAY), window(second_end)],
        clock(),
    )
    .unwrap();

    let [_, second] = five_minutes(&set).windows.as_slice() else {
        panic!("two windows")
    };
    assert_eq!(second.change, None);
    assert!(second.best);
}

#[test]
fn a_pace_set_reads_the_run_checkpoints_and_compares_time_taken() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let first_end = NOW - 100 * DAY;
    let second_end = NOW - 200 * DAY;
    run_at(&engine, "run-a", first_end - 5 * DAY, 4.0);
    run_at(&engine, "run-b", second_end - 5 * DAY, 5.0);

    let set = curve_set(
        &engine.db,
        FfiLinkCurveKind::Pace,
        "Run",
        false,
        &[window(first_end), window(second_end)],
        clock(),
    )
    .unwrap();

    assert!(
        set.curves
            .iter()
            .all(|c| c.pace.is_some() && c.power.is_none())
    );
    let row = set
        .checkpoints
        .iter()
        .find(|c| c.checkpoint == 1000.0)
        .unwrap();
    let [first, second] = row.windows.as_slice() else {
        panic!("two windows")
    };
    assert_eq!(first.effort.time, Some(250.0));
    assert_eq!(second.effort.time, Some(200.0));
    assert_eq!(second.change, Some(-50.0));
    assert_eq!(second.change_text.as_ref().unwrap().metric_text, "-0:50");
    assert!(second.best && !first.best);
}

/// A run over 3 km at a steady `speed` metres a second.
fn run_at(engine: &PersistentEngine, id: &str, start: i64, speed: f64) {
    add_activity(engine, id, "Run", start);
    let secs = (3000.0 / speed) as usize;
    engine
        .store_trackless_streams(
            id,
            &[
                stream("time", (0..=secs).map(|t| t as f64).collect()),
                stream("distance", (0..=secs).map(|t| t as f64 * speed).collect()),
            ],
        )
        .unwrap();
}

/// A ride at a steady `bpm` for `secs` seconds from `start`, with no power.
fn paced_by_heart(engine: &PersistentEngine, id: &str, start: i64, bpm: f64, secs: usize) {
    add_activity(engine, id, "Ride", start);
    engine
        .store_trackless_streams(
            id,
            &[
                stream("time", (0..secs).map(|t| t as f64).collect()),
                stream("heartrate", vec![bpm; secs]),
            ],
        )
        .unwrap();
}

#[test]
fn a_heart_rate_set_compares_beats_a_minute_and_names_the_activity() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let first_end = NOW - 100 * DAY;
    let second_end = NOW - 200 * DAY;
    paced_by_heart(&engine, "season-a", first_end - 5 * DAY, 160.0, 1300);
    paced_by_heart(&engine, "season-b", second_end - 5 * DAY, 172.0, 1300);

    let set = curve_set(
        &engine.db,
        FfiLinkCurveKind::Hr,
        "Ride",
        false,
        &[window(first_end), window(second_end)],
        clock(),
    )
    .unwrap();

    assert!(
        set.curves
            .iter()
            .all(|c| c.hr.is_some() && c.power.is_none() && c.pace.is_none())
    );
    let [first, second] = five_minutes(&set).windows.as_slice() else {
        panic!("two windows")
    };
    assert_eq!(first.effort.value, Some(160.0));
    assert_eq!(first.effort.activity_id.as_deref(), Some("season-a"));
    assert_eq!(
        first.effort.activity.as_ref().map(|a| a.name.as_str()),
        Some("season-a")
    );
    assert_eq!(second.effort.value, Some(172.0));
    assert_eq!(second.change, Some(12.0));
    assert_eq!(second.change_text.as_ref().unwrap().metric_text, "+12 bpm");
    assert!(second.best && !first.best);
}

#[test]
fn a_heart_rate_window_still_owed_says_so_beside_its_empty_curve() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let end = NOW - 100 * DAY;
    paced_by_heart(&engine, "season-a", end - 5 * DAY, 160.0, 1300);
    engine
        .db
        .execute("DELETE FROM activity_curves WHERE kind = 'hr'", [])
        .unwrap();

    let set = curve_set(
        &engine.db,
        FfiLinkCurveKind::Hr,
        "Ride",
        false,
        &[window(end)],
        clock(),
    )
    .unwrap();

    let hr = set.curves[0]
        .hr
        .as_ref()
        .expect("the read answers while owed");
    assert_eq!(hr.owed, 1);
    assert!(hr.secs.is_empty());
    assert_eq!(five_minutes(&set).windows[0].effort.value, None);
}
