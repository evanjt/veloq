//! Scenario: the insights panel names the routes holding a recent record or a
//! trend, from the same counted attempts the route page and the feed read.
//!
//! Expected behaviour: a bucket is one route in one sport and one direction.
//! Only attempts that are timed, not excluded, not partial and inside the
//! distance band stand in its record or its trend.

use std::collections::{HashMap, HashSet};

use tracematch::Direction;

use crate::persistence::fitness::derivations::highlights::{
    self, Effort, GroupView, RouteInsightWindow,
};

const DAY: i64 = 86_400;
const NOW: i64 = 1_760_000_000;

struct Attempt {
    id: String,
    sport: &'static str,
    distance: f64,
    moving_time: u32,
    days_ago: i64,
    direction: Direction,
}

fn run(id: &str, days_ago: i64, moving_time: u32) -> Attempt {
    Attempt {
        id: id.to_string(),
        sport: "Run",
        distance: 5_000.0,
        moving_time,
        days_ago,
        direction: Direction::Same,
    }
}

fn window() -> RouteInsightWindow {
    RouteInsightWindow {
        now: NOW,
        recent_since: NOW - 14 * DAY,
        active_window_days: 28,
        history_limit: 20,
        trend_deadband: 0.02,
    }
}

fn read(
    attempts: &[Attempt],
    non_attempts: &[&str],
    window: &RouteInsightWindow,
) -> Vec<crate::FfiRouteInsight> {
    let ids: Vec<String> = attempts.iter().map(|a| a.id.clone()).collect();
    let groups = [GroupView {
        group_id: "g",
        activity_ids: &ids,
    }];
    let by_activity: HashMap<&str, Direction> = attempts
        .iter()
        .map(|a| (a.id.as_str(), a.direction))
        .collect();
    let directions: HashMap<&str, HashMap<&str, Direction>> = HashMap::from([("g", by_activity)]);
    let excluded: HashMap<String, HashSet<String>> = HashMap::from([(
        "g".to_string(),
        non_attempts.iter().map(|s| s.to_string()).collect(),
    )]);
    highlights::route_insights(
        &groups,
        &directions,
        &excluded,
        &HashMap::from([("g".to_string(), "Route 1".to_string())]),
        |id| {
            let a = attempts.iter().find(|a| a.id == id)?;
            Some(Effort {
                distance: a.distance,
                moving_time: a.moving_time,
                date: NOW - a.days_ago * DAY,
                sport_type: a.sport.to_string(),
            })
        },
        window,
    )
}

/// Oldest first, `times` seconds each, the newest `newest_days_ago` old.
fn series(times: &[u32], newest_days_ago: i64) -> Vec<Attempt> {
    let n = times.len() as i64;
    times
        .iter()
        .enumerate()
        .map(|(i, t)| run(&format!("a{i}"), newest_days_ago + (n - 1 - i as i64), *t))
        .collect()
}

#[test]
fn seven_attempts_with_a_faster_recent_median_give_a_faster_trend() {
    let attempts = series(&[1000, 1000, 1000, 1000, 970, 970, 970], 1);

    let rows = read(&attempts, &[], &window());

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].trend, 1);
    assert_eq!(rows[0].route_name, "Route 1");
    assert_eq!(rows[0].attempt_count, 7);
    assert!(!rows[0].is_recent_record, "a tied best beats nothing");
    assert_eq!(rows[0].days_since_last, 1);
}

#[test]
fn a_trend_carries_its_change_in_seconds_recent_median_minus_previous() {
    let attempts = series(&[3000, 3010, 3020, 2900, 2910, 2920], 1);

    let rows = read(&attempts, &[], &window());

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].trend, 1);
    assert_eq!(rows[0].trend_seconds, Some(-100.0));
}

#[test]
fn excluded_and_partial_attempts_are_in_neither() {
    let mut attempts = series(&[1000, 1000, 1020], 5);
    attempts.push(run("excluded", 1, 800));
    attempts.push(Attempt {
        direction: Direction::Partial,
        ..run("partial", 2, 700)
    });

    let rows = read(&attempts, &["excluded"], &window());

    assert!(rows.is_empty(), "{rows:?}");
}

#[test]
fn each_sport_and_each_direction_is_its_own_bucket() {
    let mut attempts = series(&[1010, 1020, 1000, 950], 3);
    for (i, t) in [2000, 2010, 1990, 1900].into_iter().enumerate() {
        attempts.push(Attempt {
            sport: "Ride",
            ..run(&format!("r{i}"), 3 + (3 - i as i64), t)
        });
    }
    for (i, t) in [1100, 1110, 1090, 1040].into_iter().enumerate() {
        attempts.push(Attempt {
            direction: Direction::Reverse,
            ..run(&format!("v{i}"), 3 + (3 - i as i64), t)
        });
    }

    let rows = read(&attempts, &[], &window());

    assert_eq!(rows.len(), 3);
    let find = |sport: &str, reverse: bool| {
        rows.iter()
            .find(|r| r.sport_type == sport && r.is_reverse == reverse)
            .expect("bucket")
    };
    assert_eq!(find("Run", false).best_time, 950.0);
    assert_eq!(find("Ride", false).best_time, 1900.0);
    assert_eq!(find("Run", true).best_time, 1040.0);
    for row in &rows {
        assert_eq!(row.attempt_count, 4);
        assert_eq!(row.recent_efforts.len(), 4);
    }
}

/// Scenario: the recent median is 3 % quicker than the previous one.
///
/// Expected behaviour: the route screen's trend is faster at a 2 % deadband
/// and steady at the 5 % the athlete may set.
#[test]
fn the_trend_deadband_is_the_one_the_window_carries() {
    let attempts = series(&[1000, 1000, 1000, 970, 970, 970], 1);

    assert_eq!(read(&attempts, &[], &window())[0].trend, 1);
    let strict = RouteInsightWindow {
        trend_deadband: 0.05,
        ..window()
    };
    assert!(read(&attempts, &[], &strict).is_empty());
}
