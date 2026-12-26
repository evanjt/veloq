//! Scenario: a section is 596 m long and each pass's GPS records its own
//! ground, which runs longer than the section. A section lap's pace is the
//! section's length over its time, the same basis the best pace uses. A route
//! attempt's pace is its own distance over its time.
//!
//! Expected behaviour: a section's average is the section's length over the
//! counted laps' total time, so it lies between the slowest and fastest lap
//! pace. A route's average stays on its attempts' own distance.

use super::laps::summarise;
use crate::{SectionLap, SectionPerformanceRecord};

const SECTION_M: f64 = 596.0;

/// One pass of the section: its pace is the section's length over its time,
/// and its distance is the ground its GPS recorded.
fn section_pass(date: i64, gps_m: f64, time: f64, direction: &str) -> SectionPerformanceRecord {
    pass(date, gps_m, time, SECTION_M / time, direction)
}

/// One route attempt: its pace is its own distance over its time.
fn route_attempt(date: i64, gps_m: f64, time: f64, direction: &str) -> SectionPerformanceRecord {
    pass(date, gps_m, time, gps_m / time, direction)
}

fn pass(
    date: i64,
    distance: f64,
    time: f64,
    pace: f64,
    direction: &str,
) -> SectionPerformanceRecord {
    let lap = SectionLap {
        pace_text: None,
        id: format!("lap_{date}"),
        activity_id: format!("act_{date}"),
        time,
        pace,
        distance,
        direction: direction.to_string(),
        start_index: 0,
        end_index: 10,
        avg_hr: None,
        avg_power: None,
        coverage: Some(1.0),
        excluded: false,
        outside_distance_band: false,
        match_percentage: None,
        is_record: false,
        is_recent_record: false,
        estimated: false,
        vam_m_per_h: None,
        vertical_w_per_kg: None,
    };
    SectionPerformanceRecord {
        avg_pace_text: None,
        best_pace_text: None,
        activity_id: format!("act_{date}"),
        activity_name: "Run".to_string(),
        activity_date: crate::WholeNumber(date),
        laps: vec![lap],
        lap_count: 1,
        best_time: time,
        best_pace: pace,
        best_forward_time: Some(time),
        best_reverse_time: None,
        best_estimated: false,
        avg_time: time,
        avg_pace: pace,
        direction: direction.to_string(),
        section_distance: SECTION_M,
    }
}

#[test]
fn a_section_average_is_its_length_over_the_laps_total_time() {
    let result = summarise(
        SECTION_M,
        vec![
            section_pass(1, 650.0, 200.0, "same"),
            section_pass(2, 650.0, 200.0, "same"),
        ],
    );
    let stats = result.forward_stats.expect("forward stats");
    let speed = stats.avg_speed.expect("average speed");
    let best = result
        .best_forward_record
        .expect("a forward best")
        .best_pace;

    assert!((speed - 2.98).abs() < 1e-9, "got {speed}");
    assert!(
        speed <= best,
        "average {speed} is faster than the best {best}"
    );
}

#[test]
fn a_section_average_lies_between_the_slowest_and_fastest_lap() {
    let result = summarise(
        SECTION_M,
        vec![
            section_pass(1, 650.0, 200.0, "same"),
            section_pass(2, 580.0, 300.0, "same"),
        ],
    );
    let speed = result
        .forward_stats
        .expect("forward stats")
        .avg_speed
        .expect("average speed");
    let fastest = SECTION_M / 200.0;
    let slowest = SECTION_M / 300.0;

    assert!(
        (speed - 2.0 * SECTION_M / 500.0).abs() < 1e-9,
        "got {speed}"
    );
    assert!(slowest < speed && speed < fastest, "got {speed}");
}

#[test]
fn a_single_section_lap_averages_its_own_pace_not_its_gps_distance() {
    let result = summarise(SECTION_M, vec![section_pass(1, 650.0, 200.0, "same")]);
    let speed = result
        .forward_stats
        .expect("forward stats")
        .avg_speed
        .expect("average speed");

    assert!((speed - SECTION_M / 200.0).abs() < 1e-9, "got {speed}");
}

#[test]
fn reverse_laps_do_not_enter_the_forward_average() {
    let result = summarise(
        SECTION_M,
        vec![
            section_pass(1, 600.0, 200.0, "same"),
            section_pass(2, 900.0, 600.0, "reverse"),
        ],
    );
    let forward = result.forward_stats.unwrap().avg_speed.unwrap();
    let reverse = result.reverse_stats.unwrap().avg_speed.unwrap();

    assert!((forward - SECTION_M / 200.0).abs() < 1e-9, "got {forward}");
    assert!((reverse - SECTION_M / 600.0).abs() < 1e-9, "got {reverse}");
}

#[test]
fn a_route_average_stays_on_its_attempts_own_distance() {
    let result = summarise(
        SECTION_M,
        vec![
            route_attempt(1, 650.0, 200.0, "same"),
            route_attempt(2, 700.0, 250.0, "same"),
        ],
    );
    let speed = result
        .forward_stats
        .expect("forward stats")
        .avg_speed
        .expect("average speed");

    assert!((speed - 1350.0 / 450.0).abs() < 1e-9, "got {speed}");
}
