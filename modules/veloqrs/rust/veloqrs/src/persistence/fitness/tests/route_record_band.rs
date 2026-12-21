//! A route record counts only attempts whose recorded distance sits within a
//! band of the route's usual distance, the median over the attempts that count.
//! The route page and the feed card read the same rule.

use std::collections::{HashMap, HashSet};

use crate::ActivityMetrics;
use crate::persistence::fitness::derivations::highlights::{self, Effort, GroupView};
use crate::persistence::fitness::performances::route_performances;

struct Attempt {
    id: String,
    sport: &'static str,
    distance: f64,
    moving_time: u32,
}

fn attempt(id: &str, sport: &'static str, distance: f64, moving_time: u32) -> Attempt {
    Attempt {
        id: id.to_string(),
        sport,
        distance,
        moving_time,
    }
}

fn metrics_of(attempts: &[Attempt], index: usize) -> impl Fn(&str) -> Option<ActivityMetrics> + '_ {
    move |id| {
        let a = attempts.iter().find(|a| a.id == id)?;
        Some(ActivityMetrics {
            activity_id: a.id.clone(),
            name: a.id.clone(),
            date: 1_700_000_000
                + (attempts.iter().position(|x| x.id == id)? + index) as i64 * 86_400,
            distance: a.distance,
            moving_time: a.moving_time,
            elapsed_time: a.moving_time,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: a.sport.to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        })
    }
}

fn page(attempts: &[Attempt], excluded: &[&str], current: &str) -> crate::RoutePerformanceResult {
    let ids: Vec<String> = attempts.iter().map(|a| a.id.clone()).collect();
    let excluded: Vec<String> = excluded.iter().map(|s| s.to_string()).collect();
    route_performances(
        &ids,
        None,
        &excluded,
        metrics_of(attempts, 0),
        Some(current),
        None,
    )
}

fn feed(attempts: &[Attempt], excluded: &[&str]) -> HashMap<String, bool> {
    feed_with_directions(attempts, excluded, &[])
}

fn feed_with_directions(
    attempts: &[Attempt],
    excluded: &[&str],
    match_directions: &[(&str, &str)],
) -> HashMap<String, bool> {
    let ids: Vec<String> = attempts.iter().map(|a| a.id.clone()).collect();
    let groups = [GroupView {
        group_id: "g",
        activity_ids: &ids,
    }];
    let mut excl: HashMap<String, HashSet<String>> = HashMap::new();
    excl.insert(
        "g".to_string(),
        excluded.iter().map(|s| s.to_string()).collect(),
    );
    let lookup = metrics_of(attempts, 0);
    let directions = HashMap::from([(
        "g",
        match_directions
            .iter()
            .map(|(id, direction)| (*id, direction.parse().expect("valid direction")))
            .collect(),
    )]);
    let rows = highlights::route_highlights(
        &groups,
        &directions,
        &excl,
        &HashMap::new(),
        |id| lookup(id).as_ref().map(Effort::from),
        &ids,
        0.02,
    );
    rows.into_iter()
        .map(|(r, _)| (r.activity_id, r.is_pr))
        .collect()
}

/// The attempts a feed highlight reports for `current`.
fn feed_attempts(attempts: &[Attempt], current: &str) -> u32 {
    let ids: Vec<String> = attempts.iter().map(|a| a.id.clone()).collect();
    let groups = [GroupView {
        group_id: "g",
        activity_ids: &ids,
    }];
    let lookup = metrics_of(attempts, 0);
    highlights::route_highlights(
        &groups,
        &HashMap::new(),
        &HashMap::new(),
        &HashMap::new(),
        |id| lookup(id).as_ref().map(Effort::from),
        &ids,
        0.02,
    )
    .into_iter()
    .find(|(row, _)| row.activity_id == current)
    .expect("highlight present")
    .1
}

#[test]
fn partial_match_cannot_take_a_reverse_route_record() {
    let attempts = vec![
        attempt("reverse_best", "Ride", 10_000.0, 900),
        attempt("reverse_other", "Ride", 10_000.0, 950),
        attempt("overlap", "Ride", 10_000.0, 600),
    ];
    let rows = feed_with_directions(
        &attempts,
        &[],
        &[
            ("reverse_best", "reverse"),
            ("reverse_other", "reverse"),
            ("overlap", "partial"),
        ],
    );

    assert!(!rows.contains_key("overlap"));
    assert!(rows["reverse_best"]);
}

fn outside(result: &crate::RoutePerformanceResult, id: &str) -> bool {
    result
        .performances
        .iter()
        .find(|p| p.activity_id == id)
        .expect("performance present")
        .outside_distance_band
}

#[test]
fn a_run_shortcut_holds_no_record_and_is_flagged() {
    let attempts = vec![
        attempt("a", "Run", 4300.0, 1200),
        attempt("b", "Run", 4280.0, 1210),
        attempt("c", "Run", 4320.0, 1190),
        attempt("short", "Run", 3650.0, 1120),
    ];

    let result = page(&attempts, &[], "c");
    let rows = feed(&attempts, &[]);

    assert!(outside(&result, "short"));
    assert!(!outside(&result, "c"));
    assert_eq!(result.best.as_ref().unwrap().activity_id, "c");
    assert_eq!(result.attempt_count, 3);
    assert_eq!(
        feed_attempts(&attempts, "c"),
        result.attempt_count,
        "the push counts the attempts the route screen counts"
    );
    assert_eq!(result.current_rank, Some(1));
    assert!(!rows["short"]);
    assert!(rows["c"]);
    assert!(result.performances.iter().any(|p| p.activity_id == "short"));
}

#[test]
fn test_route_stats_average_only_counted_timed_attempts() {
    let attempts = vec![
        attempt("first", "Run", 5000.0, 1000),
        attempt("second", "Run", 5000.0, 1050),
        attempt("short", "Run", 2000.0, 400),
        attempt("untimed", "Run", 5000.0, 0),
    ];

    let result = page(&attempts, &[], "second");
    let stats = result.forward_stats.expect("forward stats");

    assert_eq!(result.best.as_ref().unwrap().moving_time, 1000);
    assert_eq!(stats.avg_time, Some(1025.0));
    assert_eq!(stats.count, 2);
    assert_eq!(stats.outside_band_count, 1);
    assert_eq!(stats.avg_speed, Some(10_000.0 / 2050.0));
}

#[test]
fn route_average_speed_is_counted_distance_over_counted_time() {
    let attempts = vec![
        attempt("quick", "Run", 5000.0, 1000),
        attempt("slow", "Run", 5200.0, 1300),
    ];

    let stats = page(&attempts, &[], "quick")
        .forward_stats
        .expect("forward stats");
    let speed = stats.avg_speed.expect("average speed");

    assert!((speed - 10_200.0 / 2300.0).abs() < 1e-9, "got {speed}");
}

#[test]
fn a_tie_for_first_shows_second_and_a_tie_below_it_shares_one() {
    let tied_top = vec![
        attempt("a", "Run", 4300.0, 1190),
        attempt("b", "Run", 4300.0, 1190),
        attempt("c", "Run", 4300.0, 1210),
    ];
    assert_eq!(page(&tied_top, &[], "a").current_rank, Some(2));
    assert_eq!(page(&tied_top, &[], "b").current_rank, Some(2));

    let tied_second = vec![
        attempt("a", "Run", 4300.0, 1180),
        attempt("b", "Run", 4300.0, 1190),
        attempt("c", "Run", 4300.0, 1190),
    ];
    assert_eq!(page(&tied_second, &[], "b").current_rank, Some(2));
    assert_eq!(page(&tied_second, &[], "c").current_rank, Some(2));
}

fn is_record(result: &crate::RoutePerformanceResult, id: &str) -> bool {
    result
        .performances
        .iter()
        .find(|p| p.activity_id == id)
        .expect("performance present")
        .is_record
}

#[test]
fn the_fastest_in_band_attempt_is_stamped_a_record_and_no_other() {
    let attempts = vec![
        attempt("a", "Run", 4300.0, 1200),
        attempt("b", "Run", 4280.0, 1210),
        attempt("c", "Run", 4320.0, 1190),
    ];

    let result = page(&attempts, &[], "a");

    assert!(is_record(&result, "c"));
    assert!(!is_record(&result, "a") && !is_record(&result, "b"));
}

#[test]
fn an_out_of_band_faster_attempt_neither_holds_nor_blocks_the_record() {
    let attempts = vec![
        attempt("a", "Run", 4300.0, 1200),
        attempt("b", "Run", 4280.0, 1210),
        attempt("c", "Run", 4320.0, 1190),
        attempt("short", "Run", 3650.0, 1120),
    ];

    let result = page(&attempts, &[], "a");

    assert!(outside(&result, "short"));
    assert!(!is_record(&result, "short"));
    assert!(is_record(&result, "c"));
}

#[test]
fn each_direction_judges_its_own_attempts() {
    let attempts = vec![
        attempt("f1", "Run", 4300.0, 1200),
        attempt("f2", "Run", 4300.0, 1250),
        attempt("r1", "Run", 4300.0, 1500),
        attempt("r2", "Run", 4300.0, 1400),
    ];
    let ids: Vec<String> = attempts.iter().map(|a| a.id.clone()).collect();
    let matches: Vec<crate::ActivityMatchInfo> = attempts
        .iter()
        .map(|a| crate::ActivityMatchInfo {
            activity_id: a.id.clone(),
            match_percentage: 95.0,
            direction: if a.id.starts_with('r') {
                crate::Direction::Reverse
            } else {
                crate::Direction::Same
            },
        })
        .collect();

    let result = route_performances(
        &ids,
        Some(&matches),
        &[],
        metrics_of(&attempts, 0),
        Some("f1"),
        None,
    );

    assert!(is_record(&result, "f1") && is_record(&result, "r2"));
    assert!(!is_record(&result, "f2") && !is_record(&result, "r1"));
}
