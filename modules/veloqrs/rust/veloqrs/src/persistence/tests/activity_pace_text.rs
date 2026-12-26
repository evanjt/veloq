//! Scenario: the activity screen prints a run's section laps, its history
//! sparkline and its summary speeds as pace, and a ride's as speed.
//!
//! Expected behaviour: a pace sport's encounter carries the lap pace and one
//! pace text per history entry in both unit systems, and its summary carries
//! the shown average and the maximum the same way; a ride carries none, so the
//! screen prints its speed.

use std::collections::BTreeMap;

use rusqlite::params;

use super::activity_summary;
use crate::PersistentEngine;
use crate::persistence::fitness::derivations::pooled::activity_section_encounters;

fn seed_laps(engine: &PersistentEngine, laps: &[(&str, i64, f64, f64)]) {
    let polyline =
        "[{\"latitude\":46.2,\"longitude\":7.3},{\"latitude\":46.21,\"longitude\":7.31}]";
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES ('sec', 'auto', 'Lantern loop', 'Ride', ?, 3000.0, 0, 1,
                '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
            params![polyline],
        )
        .unwrap();
    for (id, date, lap_time, distance) in laps {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, start_date, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?, 'Ride', ?, 46.2, 46.21, 7.3, 7.31)",
                params![id, date],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance,
                    moving_time, elapsed_time, elevation_gain, sport_type)
                 VALUES (?, ?, ?, 3000.0, 600, 600, 10.0, 'Ride')",
                params![id, id, date],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace)
                 VALUES ('sec', ?, 'same', 0, 100, ?, ?, ? / ?)",
                params![id, distance, lap_time, distance, lap_time],
            )
            .unwrap();
    }
}

fn best_time_for(laps: &[(&str, i64, f64, f64)], activity: &str) -> Option<f64> {
    let engine = PersistentEngine::in_memory().expect("engine");
    seed_laps(&engine, laps);
    let found = activity_section_encounters(&engine.db, activity, &BTreeMap::new());
    assert_eq!(found.len(), 1, "one section encountered");
    found[0].best_time
}

#[test]
fn the_best_time_is_the_fastest_complete_traversal_and_ignores_a_partial_one() {
    let laps = [
        ("a", 1_735_689_600, 200.0, 3000.0),
        ("b", 1_735_776_000, 190.0, 3000.0),
        ("c", 1_735_862_400, 210.0, 3000.0),
        ("fragment", 1_735_948_800, 150.0, 300.0),
        ("now", 1_736_035_200, 205.0, 3000.0),
    ];

    assert_eq!(best_time_for(&laps, "now"), Some(190.0));
}

#[test]
fn a_first_traversal_is_its_own_best_time() {
    let laps = [("now", 1_736_035_200, 205.0, 3000.0)];

    assert_eq!(best_time_for(&laps, "now"), Some(205.0));
}

const BODY: &str = r#"{"moving_time": 1500, "elapsed_time": 1800,
    "average_speed": 2.5, "max_speed": 4.0}"#;

#[test]
fn the_shown_average_is_distance_over_moving_time_and_reads_as_pace_on_foot() {
    let run = activity_summary(Some(BODY), "Run", 5000.0, 1700);

    assert_eq!(run.shown_average_speed, Some(5000.0 / 1500.0));
    assert_eq!(run.shown_average_pace_metric_text.as_deref(), Some("5:00"));
    assert_eq!(
        run.shown_average_pace_imperial_text.as_deref(),
        Some("8:03")
    );
    assert_eq!(run.max_pace_metric_text.as_deref(), Some("4:10"));
    assert_eq!(run.max_pace_imperial_text.as_deref(), Some("6:42"));
}

#[test]
fn the_stored_average_stands_only_without_a_distance_over_time() {
    let run = activity_summary(Some(r#"{"average_speed": 2.5}"#), "Run", 0.0, 0);

    assert_eq!(run.shown_average_speed, Some(2.5));
    assert_eq!(run.shown_average_pace_metric_text.as_deref(), Some("6:40"));
    assert_eq!(run.max_pace_metric_text, None, "no maximum was stored");

    let none = activity_summary(None, "Run", 5000.0, 0);
    assert_eq!(none.shown_average_speed, None);
    assert_eq!(none.shown_average_pace_metric_text, None);
}

#[test]
fn a_ride_summary_carries_speeds_and_no_pace_text() {
    let ride = activity_summary(Some(BODY), "Ride", 5000.0, 1700);

    assert_eq!(ride.shown_average_speed, Some(5000.0 / 1500.0));
    assert_eq!(ride.shown_average_pace_metric_text, None);
    assert_eq!(ride.max_pace_metric_text, None);
    assert_eq!(ride.max_speed, Some(4.0));
}

/// A 1,000 m run section and its passes, each (activity, date, GPS metres, lap
/// time, stored lap pace, direction). The stored pace is what the indicator
/// writes: the section's length over the time, or the pass's own ground for a
/// partial one.
fn seed_run_passes(engine: &PersistentEngine, passes: &[(&str, i64, f64, f64, Option<f64>, &str)]) {
    let polyline =
        "[{\"latitude\":46.2,\"longitude\":7.3},{\"latitude\":46.21,\"longitude\":7.31}]";
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES ('sec', 'auto', 'Riverside', 'Run', ?, 1000.0, 0, 1,
                '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
            params![polyline],
        )
        .unwrap();
    for (id, date, metres, lap_time, lap_pace, direction) in passes {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, start_date, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?, 'Run', ?, 46.2, 46.21, 7.3, 7.31)",
                params![id, date],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance,
                    moving_time, elapsed_time, elevation_gain, sport_type)
                 VALUES (?, ?, ?, ?, 240, 240, 10.0, 'Run')",
                params![id, id, date, metres],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace)
                 VALUES ('sec', ?, ?, 0, 100, ?, ?, ?)",
                params![id, direction, metres, lap_time, lap_pace],
            )
            .unwrap();
    }
}

fn run_encounters(
    passes: &[(&str, i64, f64, f64, Option<f64>, &str)],
    activity: &str,
) -> crate::ffi_types::FfiSectionEncounter {
    let engine = PersistentEngine::in_memory().expect("engine");
    seed_run_passes(&engine, passes);
    let found = activity_section_encounters(&engine.db, activity, &BTreeMap::new());
    assert_eq!(found.len(), 1, "one section encountered");
    found.into_iter().next().unwrap()
}

/// Four minutes over the 1,000 m section is 4:00 /km, whatever the GPS of the
/// pass recorded. The best and the history are over the section's length, as
/// the lap pace is, so one lap cannot show two paces.
#[test]
fn a_runs_best_and_history_pace_read_over_the_section_not_its_gps_distance() {
    let passes = [
        (
            "earlier",
            1_735_689_600,
            990.0,
            240.0,
            Some(1000.0 / 240.0),
            "same",
        ),
        (
            "now",
            1_736_035_200,
            1050.0,
            240.0,
            Some(1000.0 / 240.0),
            "same",
        ),
    ];

    let now = run_encounters(&passes, "now");
    assert_eq!(now.lap_pace_metric_text.as_deref(), Some("4:00"));
    assert_eq!(now.best_pace_metric_text, now.lap_pace_metric_text);
    assert_eq!(now.best_pace_imperial_text, now.lap_pace_imperial_text);
    assert_eq!(
        now.history_pace_metric_texts,
        vec!["4:00".to_string(), "4:00".to_string()]
    );

    // The same best, read from the other outing, is the same pace.
    let earlier = run_encounters(&passes, "earlier");
    assert_eq!(earlier.lap_pace_metric_text.as_deref(), Some("4:00"));
    assert_eq!(earlier.best_pace_metric_text.as_deref(), Some("4:00"));
    assert_eq!(
        earlier.history_pace_metric_texts,
        vec!["4:00".to_string(), "4:00".to_string()]
    );
}

/// With no stored lap pace the read divides the section's length by the time,
/// as the stored pace does, not the GPS distance of the pass.
#[test]
fn a_run_pass_with_no_stored_pace_reads_its_pace_over_the_section() {
    let passes = [("now", 1_736_035_200, 1050.0, 240.0, None, "same")];

    let now = run_encounters(&passes, "now");
    assert!((now.lap_pace - 1000.0 / 240.0).abs() < 1e-9);
    assert_eq!(now.lap_pace_metric_text.as_deref(), Some("4:00"));
    assert_eq!(now.best_pace_metric_text.as_deref(), Some("4:00"));
}

/// A partial pass has no section to be paced over: its own ground is its
/// length, as `pace_over` gives it.
#[test]
fn a_partial_pass_with_no_stored_pace_reads_its_own_ground() {
    let passes = [("part", 1_736_035_200, 300.0, 90.0, None, "partial")];

    let part = run_encounters(&passes, "part");
    assert!((part.lap_pace - 300.0 / 90.0).abs() < 1e-9);
    assert_eq!(part.lap_pace_metric_text.as_deref(), Some("5:00"));
}

fn card_of(sport: &str) -> crate::FfiFeedCard {
    let raw = format!(
        r#"{{"id":"i1","type":"{sport}","distance":5000,"moving_time":1500,"average_speed":2.5}}"#
    );
    crate::persistence::activities::feed_card(|| None, "i1", None, &raw, false, None).expect("card")
}

#[test]
fn a_feed_card_carries_a_pace_sports_average_in_both_units_and_a_ride_none() {
    let run = card_of("Run");
    assert_eq!(run.average_pace_metric_text.as_deref(), Some("5:00"));
    assert_eq!(run.average_pace_imperial_text.as_deref(), Some("8:03"));

    let swim = card_of("Swim");
    assert_eq!(swim.average_pace_metric_text.as_deref(), Some("0:30"));

    let ride = card_of("Ride");
    assert_eq!(ride.average_pace_metric_text, None);
    assert_eq!(ride.average_pace_imperial_text, None);
}
