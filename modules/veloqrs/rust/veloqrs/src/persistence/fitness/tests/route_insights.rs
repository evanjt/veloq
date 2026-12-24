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
use crate::persistence::records::{OutingSpan, Outings};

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
        recent_window_days: 14,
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
    read_among(attempts, non_attempts, window, &Outings::none())
}

fn read_among(
    attempts: &[Attempt],
    non_attempts: &[&str],
    window: &RouteInsightWindow,
    outings: &Outings,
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
        outings,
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
fn a_record_is_recent_through_the_window_edge_and_not_after() {
    // (label, days since the best attempt, recent)
    let cases = [
        ("thirteen_days_ago", 13, true),
        ("exactly_on_the_edge", 14, true),
        ("fifteen_days_ago", 15, false),
    ];
    for (label, days_ago, recent) in cases {
        let attempts = series(&[1000, 1000, 1000, 960], days_ago);
        let rows = read(&attempts, &[], &window());
        // A stale record with no trend names no route, so it has no row at all.
        assert_eq!(rows.len(), usize::from(recent), "{label}");
        assert!(rows.iter().all(|r| r.is_recent_record), "{label}");
    }
}

#[test]
fn a_trend_carries_its_change_in_seconds_recent_median_minus_previous() {
    let attempts = series(&[3000, 3010, 3020, 2900, 2910, 2920], 1);

    let rows = read(&attempts, &[], &window());

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].trend, 1);
    assert_eq!(rows[0].trend_seconds, Some(-100.0));
    assert_eq!(rows[0].trend_since, Some((NOW - 6 * DAY) as f64));
}

/// Scenario: a route run three times about five years ago and three times this
/// month, all quicker now, and one run three times a year ago and three times
/// this month.
///
/// Expected behaviour: the five-year-old runs are past the reach, so the first
/// route has no trend and no card; the second compares with last year and
/// names the oldest run it compared.
#[test]
fn a_trend_counts_back_only_as_far_as_the_reach() {
    let long_ago = 5 * 365;
    let attempts = [
        run("then0", long_ago + 2, 1000),
        run("then1", long_ago + 1, 1000),
        run("then2", long_ago, 1000),
        run("now0", 3, 900),
        run("now1", 2, 900),
        run("now2", 1, 900),
    ];
    assert!(read(&attempts, &[], &window()).is_empty());

    let attempts = [
        run("then0", 367, 1000),
        run("then1", 366, 1000),
        run("then2", 365, 1000),
        run("now0", 3, 900),
        run("now1", 2, 900),
        run("now2", 1, 900),
    ];
    let rows = read(&attempts, &[], &window());
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].trend, 1);
    assert_eq!(rows[0].trend_since, Some((NOW - 367 * DAY) as f64));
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

/// Scenario: the newest two attempts are copies of one outing, tied fastest,
/// over three older and slower outings.
/// Expected behaviour: the route holds a recent record, and the copies count as
/// one attempt. Read as two outings they would be a tie and hold none.
#[test]
fn copies_of_one_outing_hold_the_recent_record_and_count_once() {
    let mut attempts = series(&[1100, 1090, 1080, 900, 900], 1);
    attempts[3].days_ago = 2;
    attempts[4].days_ago = 2;
    let copies = Outings::from_spans(&[
        OutingSpan {
            activity_id: "a3".to_string(),
            family: "run".to_string(),
            start: 1_000,
            elapsed: 3_000,
        },
        OutingSpan {
            activity_id: "a4".to_string(),
            family: "run".to_string(),
            start: 1_100,
            elapsed: 3_000,
        },
    ]);

    let apart = read(&attempts, &[], &window());
    assert!(apart.iter().all(|row| !row.is_recent_record));

    let rows = read_among(&attempts, &[], &window(), &copies);
    assert!(rows[0].is_recent_record);
    assert_eq!(rows[0].attempt_count, 4);
}

/// Scenario: twelve attempts on one route whose times scatter by a tenth and
/// went nowhere; and nine near 300 s with three per cent scatter, then three at 240 s.
///
/// Expected behaviour: the scatter is no trend, in either direction, and the
/// change past it is.
#[test]
fn a_route_trend_shows_only_a_change_past_its_scatter() {
    let noisy = series(
        &[481, 461, 494, 497, 455, 424, 472, 493, 444, 523, 483, 405],
        1,
    );
    assert!(
        read(&noisy, &[], &window())
            .iter()
            .all(|row| row.trend == 0)
    );

    let mut times = vec![300, 309, 291, 306, 294, 303, 297, 309, 291];
    times.extend([240; 3]);
    let moved = read(&series(&times, 1), &[], &window());
    assert_eq!(moved.len(), 1);
    assert_eq!(moved[0].trend, 1);
}
