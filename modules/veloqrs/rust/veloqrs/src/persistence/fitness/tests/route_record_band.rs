//! A route record counts only attempts whose recorded distance sits within a
//! band of the route's usual distance, the median over the attempts that count.
//! The route page and the feed card read the same rule.

use std::collections::{HashMap, HashSet};

use crate::ActivityMetrics;
use crate::persistence::fitness::derivations::highlights::{self, Effort, GroupView};
use crate::persistence::fitness::performances::route_performances;
use crate::persistence::records::{OutingSpan, Outings};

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
    page_among(attempts, excluded, current, &Outings::none())
}

fn page_among(
    attempts: &[Attempt],
    excluded: &[&str],
    current: &str,
    outings: &Outings,
) -> crate::RoutePerformanceResult {
    let ids: Vec<String> = attempts.iter().map(|a| a.id.clone()).collect();
    let excluded: Vec<String> = excluded.iter().map(|s| s.to_string()).collect();
    route_performances(
        &ids,
        None,
        &excluded,
        metrics_of(attempts, 0),
        Some(current),
        None,
        outings,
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
    feed_among(attempts, excluded, match_directions, &Outings::none())
}

fn feed_among(
    attempts: &[Attempt],
    excluded: &[&str],
    match_directions: &[(&str, &str)],
    outings: &Outings,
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
        &highlights::HighlightJudging {
            now: 0,
            trend_deadband: 0.02,
            outings,
        },
    );
    rows.into_iter()
        .map(|(r, _)| (r.activity_id, r.is_pr))
        .collect()
}

/// The attempts a feed highlight reports for `current`.
fn feed_attempts(attempts: &[Attempt], current: &str) -> u32 {
    feed_attempts_among(attempts, current, &Outings::none())
}

fn feed_attempts_among(attempts: &[Attempt], current: &str, outings: &Outings) -> u32 {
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
        &highlights::HighlightJudging {
            now: 0,
            trend_deadband: 0.02,
            outings,
        },
    )
    .into_iter()
    .find(|(row, _)| row.activity_id == current)
    .expect("highlight present")
    .1
}

#[test]
fn partial_match_cannot_take_a_reverse_route_record() {
    let attempts = vec![
        attempt("reverse_older", "Ride", 10_000.0, 990),
        attempt("reverse_best", "Ride", 10_000.0, 900),
        attempt("reverse_other", "Ride", 10_000.0, 950),
        attempt("overlap", "Ride", 10_000.0, 600),
    ];
    let rows = feed_with_directions(
        &attempts,
        &[],
        &[
            ("reverse_older", "reverse"),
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
        attempt("f3", "Run", 4300.0, 1300),
        attempt("r1", "Run", 4300.0, 1500),
        attempt("r2", "Run", 4300.0, 1400),
        attempt("r3", "Run", 4300.0, 1450),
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
        &Outings::none(),
    );

    assert!(is_record(&result, "f1") && is_record(&result, "r2"));
    assert!(!is_record(&result, "f2") && !is_record(&result, "r1"));
}

fn directed_page(
    attempts: &[Attempt],
    reverse: &[&str],
    current: &str,
) -> crate::RoutePerformanceResult {
    let ids: Vec<String> = attempts.iter().map(|a| a.id.clone()).collect();
    let matches: Vec<crate::ActivityMatchInfo> = attempts
        .iter()
        .map(|a| crate::ActivityMatchInfo {
            activity_id: a.id.clone(),
            match_percentage: 95.0,
            direction: if reverse.contains(&a.id.as_str()) {
                crate::Direction::Reverse
            } else {
                crate::Direction::Same
            },
        })
        .collect();
    route_performances(
        &ids,
        Some(&matches),
        &[],
        metrics_of(attempts, 0),
        Some(current),
        None,
        &Outings::none(),
    )
}

fn standing(result: &crate::RoutePerformanceResult, id: &str) -> (Option<u32>, Option<u32>) {
    let p = result
        .performances
        .iter()
        .find(|p| p.activity_id == id)
        .expect("performance present");
    (p.rank, p.gap)
}

/// Scenario: a route done forward twice, once in reverse and once cut short outside the band.
/// Expected behaviour: the engine answers each attempt's place and gap among its own sport and
/// direction's counted attempts, so the cut-short faster one takes no place and moves no gap, and
/// the reverse one is not ranked against the forward ones.
#[test]
fn each_attempt_answers_its_rank_and_gap_among_the_counted_ones_of_its_direction() {
    let attempts = vec![
        attempt("f1", "Run", 4300.0, 1200),
        attempt("f2", "Run", 4300.0, 1300),
        attempt("r1", "Run", 4300.0, 1100),
        attempt("cut", "Run", 3650.0, 900),
    ];

    let result = directed_page(&attempts, &["r1"], "f1");

    assert_eq!(standing(&result, "f1"), (Some(1), Some(0)));
    assert_eq!(standing(&result, "f2"), (Some(2), Some(100)));
    assert_eq!(standing(&result, "cut"), (None, None));
    // Alone in its direction: nothing to place against, but it is the fastest there.
    assert_eq!(standing(&result, "r1"), (None, Some(0)));
}

/// Scenario: two attempts tie for first.
/// Expected behaviour: both show second with no gap, as a tie for first is no record.
#[test]
fn a_tie_for_first_answers_second_with_no_gap() {
    let attempts = vec![
        attempt("a", "Run", 4300.0, 1200),
        attempt("b", "Run", 4300.0, 1200),
        attempt("c", "Run", 4300.0, 1250),
    ];

    let result = page(&attempts, &[], "a");

    assert_eq!(standing(&result, "a"), (Some(2), Some(0)));
    assert_eq!(standing(&result, "b"), (Some(2), Some(0)));
    assert_eq!(standing(&result, "c"), (Some(3), Some(50)));
}

/// Scenario: a route attempted twice, the second faster.
/// Expected behaviour: a pair is not a record. The third attempt can take one.
#[test]
fn two_attempts_hold_no_route_record() {
    let pair = vec![
        attempt("first", "Ride", 10_000.0, 900),
        attempt("second", "Ride", 10_000.0, 800),
    ];
    assert_eq!(feed(&pair, &["x"]).get("second"), Some(&false));
    let page_of_pair = page(&pair, &[], "second");
    assert!(
        page_of_pair.performances.iter().all(|p| !p.is_record),
        "the route page holds no record for a pair, as the feed does"
    );

    let three = vec![
        attempt("first", "Ride", 10_000.0, 900),
        attempt("second", "Ride", 10_000.0, 950),
        attempt("third", "Ride", 10_000.0, 800),
    ];
    assert_eq!(feed(&three, &[]).get("third"), Some(&true));
    assert!(is_record(&page(&three, &[], "third"), "third"));
}

/// Scenario: three attempts one way and a pair the other.
/// Expected behaviour: the direction with three has a record and the pair
/// has none, each direction counting its own outings.
#[test]
fn each_direction_needs_its_own_third_outing_for_a_record() {
    let attempts = vec![
        attempt("f1", "Run", 4300.0, 1200),
        attempt("f2", "Run", 4300.0, 1250),
        attempt("f3", "Run", 4300.0, 1300),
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
        &Outings::none(),
    );

    assert!(is_record(&result, "f1"));
    assert!(!is_record(&result, "r2"), "two outings the other way");
}

/// Scenario: the same tie as above, read through the route's lap shape the
/// route chart draws its record from.
/// Expected behaviour: with the copies carried, one of them holds the record;
/// with no overlap the tie holds none.
#[test]
fn the_route_chart_names_a_record_holder_among_tied_copies() {
    use crate::persistence::fitness::performances::{laps, route_attempts};
    use crate::persistence::records::{
        route_record_lap, route_record_progression, section_record_lap,
    };

    let attempts = vec![
        attempt("oldest", "Ride", 10_000.0, 1_100),
        attempt("older", "Ride", 10_000.0, 1_000),
        attempt("copy_a", "Ride", 10_000.0, 900),
        attempt("copy_b", "Ride", 10_000.0, 900),
    ];
    let copies = one_outing(&["copy_a", "copy_b"]);
    let chart = |outings: &Outings| {
        route_attempts(
            &page_among(&attempts, &[], "copy_a", outings),
            10_000.0,
            laps::Rows::Included,
            outings,
        )
    };

    let merged = chart(&copies);
    let (holder, _) = section_record_lap(&merged, false).expect("one copy holds the record");
    assert!(holder.activity_id == "copy_a" || holder.activity_id == "copy_b");
    assert!(route_record_lap(&merged, false).is_some());
    assert!(!route_record_progression(&merged, false).is_empty());

    let apart = chart(&Outings::none());
    assert!(section_record_lap(&apart, false).is_none());
    assert!(route_record_lap(&apart, false).is_none());
}

/// Expected behaviour: the route chart's record waits for a third outing, as
/// the page and the feed do, and counts the copies of one outing as one.
#[test]
fn the_route_chart_holds_no_record_for_fewer_than_three_outings() {
    use crate::persistence::fitness::performances::{laps, route_attempts};
    use crate::persistence::records::{
        route_record_lap, route_record_progression, section_record_lap,
    };

    let attempts = vec![
        attempt("older", "Ride", 10_000.0, 1_000),
        attempt("copy_a", "Ride", 10_000.0, 900),
        attempt("copy_b", "Ride", 10_000.0, 900),
    ];
    let copies = one_outing(&["copy_a", "copy_b"]);
    let chart = route_attempts(
        &page_among(&attempts, &[], "copy_a", &copies),
        10_000.0,
        laps::Rows::Included,
        &copies,
    );

    assert!(
        section_record_lap(&chart, false).is_some(),
        "a section's own rule has no floor"
    );
    assert!(route_record_lap(&chart, false).is_none());
    assert!(route_record_progression(&chart, false).is_empty());
}

/// The ids given, run at once on one afternoon in one sport family, are copies
/// of one outing.
fn one_outing(ids: &[&str]) -> Outings {
    let spans: Vec<OutingSpan> = ids
        .iter()
        .map(|id| OutingSpan {
            activity_id: id.to_string(),
            family: "ride".to_string(),
            start: 1_700_000_000,
            elapsed: 3_600,
        })
        .collect();
    Outings::from_spans(&spans)
}

/// Scenario: two copies of one outing tie for the fastest on a route, and an
/// older, slower outing sits beside them.
/// Expected behaviour: each copy holds the route record over the older outing;
/// without the overlap, the same two times are a tie and hold none.
#[test]
fn copies_of_one_outing_each_hold_the_route_record_over_a_slower_outing() {
    let attempts = vec![
        attempt("oldest", "Ride", 10_000.0, 1_100),
        attempt("older", "Ride", 10_000.0, 1_000),
        attempt("copy_a", "Ride", 10_000.0, 900),
        attempt("copy_b", "Ride", 10_000.0, 900),
    ];
    let copies = one_outing(&["copy_a", "copy_b"]);

    let record = |result: &crate::RoutePerformanceResult, id: &str| {
        result
            .performances
            .iter()
            .find(|p| p.activity_id == id)
            .is_some_and(|p| p.is_record)
    };
    let merged = page_among(&attempts, &[], "copy_a", &copies);
    assert!(record(&merged, "copy_a") && record(&merged, "copy_b"));
    assert!(!record(&merged, "older"));

    let marks = feed_among(&attempts, &[], &[], &copies);
    assert!(marks["copy_a"] && marks["copy_b"]);
    assert!(!marks["older"]);

    let apart = page(&attempts, &[], "copy_a");
    assert!(!record(&apart, "copy_a") && !record(&apart, "copy_b"));
    let tied = feed(&attempts, &[]);
    assert!(!tied["copy_a"] && !tied["copy_b"]);
}

/// Scenario: a copy of the fastest outing, slower than its twin, beside a
/// third outing between the two.
/// Expected behaviour: the slower copy is no record, and the faster copy's
/// rival is the third outing, not its own copy.
#[test]
fn a_slower_copy_is_no_record_and_the_faster_copy_is_judged_against_other_outings() {
    let attempts = vec![
        attempt("oldest", "Ride", 10_000.0, 1_000),
        attempt("other", "Ride", 10_000.0, 950),
        attempt("copy_a", "Ride", 10_000.0, 900),
        attempt("copy_b", "Ride", 10_000.0, 920),
    ];
    let copies = one_outing(&["copy_a", "copy_b"]);

    let marks = feed_among(&attempts, &[], &[], &copies);

    assert!(marks["copy_a"]);
    assert!(!marks["copy_b"]);
    assert!(!marks["other"]);
}

/// Expected behaviour: the attempts a route counts take one entry per outing.
#[test]
fn copies_of_one_outing_count_as_one_attempt_on_a_route() {
    let attempts = vec![
        attempt("older", "Ride", 10_000.0, 1_000),
        attempt("copy_a", "Ride", 10_000.0, 900),
        attempt("copy_b", "Ride", 10_000.0, 900),
    ];

    assert_eq!(feed_attempts(&attempts, "older"), 3);
    assert_eq!(
        feed_attempts_among(&attempts, "older", &one_outing(&["copy_a", "copy_b"])),
        2
    );
}

/// Scenario: an outing held as two copies on the fastest time, and one slower
/// outing, read from the slower outing's page.
/// Expected behaviour: the route standing counts two attempts and ranks the
/// slower one second, not third; the copies alone are one attempt.
#[test]
fn copies_of_one_outing_count_once_in_the_route_standing() {
    let attempts = vec![
        attempt("copy_a", "Ride", 10_000.0, 300),
        attempt("copy_b", "Ride", 10_000.0, 300),
        attempt("slower", "Ride", 10_000.0, 320),
    ];
    let copies = one_outing(&["copy_a", "copy_b"]);

    let merged = page_among(&attempts, &[], "slower", &copies);
    assert_eq!(merged.attempt_count, 2);
    assert_eq!(merged.current_rank, Some(2));

    let alone = page_among(&attempts[..2], &[], "copy_a", &copies);
    assert_eq!(alone.attempt_count, 1);

    let apart = page(&attempts, &[], "slower");
    assert_eq!(apart.attempt_count, 3);
}

/// Each activity's route highlight read at `now`: its record flag and whether
/// that record is recent.
fn marks_at(attempts: &[Attempt], now: i64) -> HashMap<String, (bool, bool)> {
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
        &highlights::HighlightJudging {
            now,
            trend_deadband: 0.02,
            outings: &Outings::none(),
        },
    )
    .into_iter()
    .map(|(row, _)| (row.activity_id, (row.is_pr, row.is_recent_pr)))
    .collect()
}

#[test]
fn a_route_record_shines_only_inside_the_recent_window() {
    let attempts = vec![
        attempt("a", "Ride", 10_000.0, 1_000),
        attempt("b", "Ride", 10_000.0, 1_000),
        attempt("c", "Ride", 10_000.0, 900),
    ];
    let record_start = 1_700_000_000 + 2 * 86_400;
    let day = 86_400;
    // (label, days after the record's start, shines)
    let cases = [
        ("the_day_it_was_set", 0, true),
        ("thirteen_days_on", 13, true),
        ("exactly_on_the_edge", 14, true),
        ("fifteen_days_on", 15, false),
        ("a_year_on", 365, false),
    ];
    for (label, days, shines) in cases {
        let marks = marks_at(&attempts, record_start + days * day);
        assert_eq!(marks["c"], (true, shines), "{label}");
    }
}

#[test]
fn an_effort_that_is_not_a_route_record_never_shines() {
    let attempts = vec![
        attempt("a", "Ride", 10_000.0, 1_000),
        attempt("b", "Ride", 10_000.0, 1_000),
        attempt("c", "Ride", 10_000.0, 900),
    ];
    // Read on the day the newest was set, so every date is fresh.
    let marks = marks_at(&attempts, 1_700_000_000 + 2 * 86_400);
    assert_eq!(marks["a"], (false, false));
    assert_eq!(marks["b"], (false, false));
}

#[test]
fn a_route_record_dated_after_now_does_not_shine() {
    let attempts = vec![
        attempt("a", "Ride", 10_000.0, 1_000),
        attempt("b", "Ride", 10_000.0, 1_000),
        attempt("c", "Ride", 10_000.0, 900),
    ];
    let marks = marks_at(&attempts, 1_700_000_000);
    assert_eq!(marks["c"], (true, false));
}

#[test]
fn a_route_attempt_carries_pace_text_for_a_swim_and_none_for_a_ride() {
    let text = |sport: &'static str, distance: f64| {
        page(&[attempt("x", sport, distance, 1200)], &[], "x").performances[0]
            .pace_text
            .clone()
    };
    assert_eq!(text("Swim", 1000.0).unwrap().metric_text, "2:00");
    assert_eq!(text("Ride", 10000.0), None);
}
