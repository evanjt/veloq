//! The candidates each moved category finds, as one table per category.
//!
//! Each row is a bundle the app's own generator tests drew a card from, and
//! what the engine now sends for it: the category, the message key and its
//! arguments, and the order the sheet lists the rows in.

use super::{route, section_changed, section_trend};
use crate::{
    FfiInsightCandidate, FfiRankedSection, FfiRankedSectionsBySport, FfiRouteInsight,
    FfiSectionChange,
};

const NOW: i64 = 1_782_000_000;
const DAY: i64 = 86_400;

/// A section trend row as the ranker sends it: one sport, compared or not.
struct Row {
    id: &'static str,
    name: &'static str,
    sport: &'static str,
    trend: i8,
    change: Option<f64>,
    relevance: f64,
    traversals: u32,
    days_since_last: u32,
}

const fn row(id: &'static str, trend: i8, change: Option<f64>, relevance: f64) -> Row {
    Row {
        id,
        name: id,
        sport: "Ride",
        trend,
        change,
        relevance,
        traversals: 6,
        days_since_last: 3,
    }
}

fn ranked(r: &Row) -> FfiRankedSection {
    FfiRankedSection {
        section_id: r.id.to_string(),
        section_name: r.name.to_string(),
        relevance_score: r.relevance,
        recency_score: 0.5,
        improvement_score: 0.5,
        improvement_change: r.change,
        improvement_basis: r.change.map(|_| crate::FfiImprovementBasis::MedianOfThree),
        improvement_since: None,
        anomaly_score: 0.0,
        engagement_score: 0.5,
        traversal_count: r.traversals,
        best_time_secs: 300.0,
        median_recent_secs: 310.0,
        days_since_last: r.days_since_last,
        trend: r.trend,
        recent_efforts: Vec::new(),
        best_activity_id: None,
    }
}

/// The rows grouped by sport in the order each sport first appears, as the
/// read hands them over.
fn bundle(rows: &[Row]) -> Vec<FfiRankedSectionsBySport> {
    let mut batches: Vec<FfiRankedSectionsBySport> = Vec::new();
    for r in rows {
        match batches.iter_mut().find(|b| b.sport_type == r.sport) {
            Some(batch) => batch.sections.push(ranked(r)),
            None => batches.push(FfiRankedSectionsBySport {
                sport_type: r.sport.to_string(),
                sections: vec![ranked(r)],
            }),
        }
    }
    batches
}

fn summary(rows: &[Row], faster: u32, slower: u32) -> Option<FfiInsightCandidate> {
    section_trend::candidate(&bundle(rows), faster, slower, NOW)
}

fn listed(candidate: &FfiInsightCandidate) -> Vec<&str> {
    candidate.rows.iter().map(|r| r.id.as_str()).collect()
}

fn arg(candidate: &FfiInsightCandidate, name: &str) -> Option<f64> {
    candidate
        .args
        .iter()
        .find(|a| a.name == name)
        .and_then(|a| a.number)
}

/// One bundle and what its card says: the counts it is worded with, the move
/// it reports, and the order of its rows.
struct Case {
    what: &'static str,
    rows: Vec<Row>,
    faster: u32,
    slower: u32,
    direction: &'static str,
    verdict: &'static str,
    listed: Vec<&'static str>,
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_trend_bundle_gives_one_summary_worded_from_the_read_counts() {
    let cases = vec![
        Case {
            what: "a tie between faster and slower is flat",
            rows: vec![row("s1", 1, None, 0.5), row("s2", -1, None, 0.5)],
            faster: 3,
            slower: 3,
            direction: "flat",
            verdict: "flat",
            listed: vec!["s1", "s2"],
        },
        Case {
            what: "more faster than slower is an improvement",
            rows: vec![row("s1", 1, None, 0.5), row("s2", -1, None, 0.5)],
            faster: 4,
            slower: 3,
            direction: "up",
            verdict: "improved",
            listed: vec!["s1", "s2"],
        },
        Case {
            what: "more slower than faster is a decline",
            rows: vec![row("s1", 1, None, 0.5), row("s2", -1, None, 0.5)],
            faster: 3,
            slower: 4,
            direction: "down",
            verdict: "declined",
            listed: vec!["s1", "s2"],
        },
        Case {
            what: "equal unmeasured trends list by relevance, not by traversals",
            rows: vec![
                Row {
                    traversals: 50,
                    ..row("weak", 1, None, 0.2)
                },
                Row {
                    traversals: 5,
                    ..row("strong", 1, None, 0.9)
                },
            ],
            faster: 2,
            slower: 0,
            direction: "up",
            verdict: "improved",
            listed: vec!["strong", "weak"],
        },
        Case {
            what: "unranked trends list by traversals",
            rows: vec![
                Row {
                    traversals: 5,
                    ..row("few", 1, None, 0.0)
                },
                Row {
                    traversals: 50,
                    ..row("many", 1, None, 0.0)
                },
            ],
            faster: 2,
            slower: 0,
            direction: "up",
            verdict: "improved",
            listed: vec!["many", "few"],
        },
        Case {
            what: "faster by relative gain, then unchanged, then slower by smallest loss",
            rows: vec![
                Row {
                    name: "Slip Big",
                    ..row("slip-big", -1, Some(-0.12), 0.7)
                },
                Row {
                    name: "Flat Rail",
                    ..row("flat-rail", 0, Some(0.01), 1.0)
                },
                Row {
                    name: "Long Climb",
                    ..row("long-climb", 1, Some(0.04), 0.9)
                },
                Row {
                    name: "Slip Small",
                    ..row("slip-small", -1, Some(-0.02), 0.8)
                },
                Row {
                    name: "Quick Loop",
                    ..row("quick-loop", 1, Some(0.1), 0.5)
                },
                Row {
                    name: "Mid Ridge",
                    ..row("mid-ridge", 1, Some(0.1), 0.1)
                },
            ],
            faster: 3,
            slower: 2,
            direction: "up",
            verdict: "improved",
            listed: vec![
                "mid-ridge",
                "quick-loop",
                "long-climb",
                "flat-rail",
                "slip-small",
                "slip-big",
            ],
        },
        Case {
            what: "a compared faster row lists ahead of an uncompared one",
            rows: vec![
                row("quarry", 1, None, 0.3),
                row("ford", -1, Some(-0.05), 0.6),
                row("mill", 1, Some(0.12), 0.9),
            ],
            faster: 1,
            slower: 1,
            direction: "flat",
            verdict: "flat",
            listed: vec!["mill", "quarry", "ford"],
        },
        Case {
            what: "every section and sport stays on the one card",
            rows: (0..7)
                .map(|index| Row {
                    sport: if index == 1 { "Run" } else { "Ride" },
                    ..row(
                        [
                            "hill-0", "hill-1", "hill-2", "hill-3", "hill-4", "hill-5", "hill-6",
                        ][index],
                        if index < 5 { 1 } else { -1 },
                        None,
                        0.5,
                    )
                })
                .collect(),
            faster: 5,
            slower: 2,
            direction: "up",
            verdict: "improved",
            listed: vec![
                "hill-0", "hill-2", "hill-3", "hill-4", "hill-1", "hill-5", "hill-6",
            ],
        },
    ];

    for case in cases {
        let card = summary(&case.rows, case.faster, case.slower)
            .unwrap_or_else(|| panic!("{}: no candidate", case.what));
        assert_eq!(card.category, "section_trend", "{}", case.what);
        assert_eq!(card.key, section_trend::KEY, "{}", case.what);
        assert_eq!(
            arg(&card, "faster"),
            Some(f64::from(case.faster)),
            "{}",
            case.what
        );
        assert_eq!(
            arg(&card, "slower"),
            Some(f64::from(case.slower)),
            "{}",
            case.what
        );
        assert_eq!(
            card.direction.as_deref(),
            Some(case.direction),
            "{}",
            case.what
        );
        assert_eq!(card.verdict.as_deref(), Some(case.verdict), "{}", case.what);
        assert_eq!(card.priority, 3, "{}", case.what);
        assert_eq!(listed(&card), case.listed, "{}", case.what);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_trend_lists_each_sport_of_one_section_as_its_own_row() {
    let card = summary(
        &[
            Row {
                sport: "Run",
                ..row("cedar", 1, None, 0.5)
            },
            Row {
                sport: "GravelRide",
                ..row("cedar", 1, None, 0.4)
            },
            Row {
                sport: "Run",
                ..row("cedar", 1, None, 0.1)
            },
        ],
        2,
        0,
    )
    .expect("candidate");
    let rows: Vec<(&str, &str)> = card
        .rows
        .iter()
        .map(|r| (r.id.as_str(), r.sport_type.as_str()))
        .collect();
    assert_eq!(rows, [("cedar", "Run"), ("cedar", "GravelRide")]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_trend_draws_each_measured_change_in_relevance_order() {
    let card = summary(
        &[
            row("quarry", 1, None, 0.3),
            row("ford", -1, Some(-0.05), 0.6),
            row("mill", 1, Some(0.12), 0.9),
        ],
        1,
        1,
    )
    .expect("candidate");
    let bars: Vec<(&str, f64)> = card
        .changes
        .iter()
        .map(|c| (c.key.as_str(), c.value))
        .collect();
    assert_eq!(bars, [("mill", 0.12), ("ford", -0.05)]);

    let uncompared = summary(&[row("quarry", 1, None, 0.3)], 1, 0).expect("candidate");
    assert!(uncompared.changes.is_empty(), "no bar at zero");
    let unreadable = summary(&[row("quarry", 1, Some(f64::NAN), 0.3)], 1, 0).expect("candidate");
    assert!(
        unreadable.changes.is_empty(),
        "no bar for a change that is not a number"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_trend_is_dated_by_its_newest_outing_and_founded_on_its_leader() {
    let card = summary(
        &[
            Row {
                days_since_last: 9,
                traversals: 5,
                ..row("lead", 1, None, 0.9)
            },
            Row {
                days_since_last: 2,
                traversals: 40,
                ..row("second", 1, None, 0.1)
            },
        ],
        2,
        0,
    )
    .expect("candidate");
    assert_eq!(card.source_date, (NOW - 2 * DAY) as f64);
    assert_eq!(card.repetition_count, Some(5));
    assert_eq!(card.confidence, Some(0.5));

    let saturated = summary(
        &[Row {
            traversals: 25,
            ..row("lead", 1, None, 0.9)
        }],
        1,
        0,
    )
    .expect("candidate");
    assert_eq!(saturated.confidence, Some(1.0));

    let untravelled = summary(
        &[Row {
            traversals: 0,
            ..row("lead", 1, None, 0.9)
        }],
        1,
        0,
    )
    .expect("candidate");
    assert_eq!(untravelled.confidence, Some(0.0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_section_trend_gives_no_candidate() {
    assert!(summary(&[], 0, 0).is_none());
    assert!(
        summary(&[row("", 1, None, 0.5)], 1, 0).is_none(),
        "a row with no section"
    );
    assert!(super::candidates(&inputs(&[], &[], &[])).is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_key_a_candidate_carries_is_listed_for_the_app() {
    let trends = bundle(&[row("s1", 1, None, 0.5)]);
    let routes = [
        route_row("r1", "Ride", false, 1),
        route_row("r2", "Ride", false, -1),
    ];
    let single = [route_row("r1", "Ride", true, 0)];
    let changes = [
        change("s1", "recut", "2026-06-20 08:00:00"),
        change("s2", "split", "2026-06-20 07:00:00"),
    ];
    let mut found = super::candidates(&inputs(&trends, &routes, &changes));
    found.extend(super::candidates(&inputs(
        &[],
        &single,
        &[
            change("s3", "restored", "2026-06-20 08:00:00"),
            change("s4", "reverted", "2026-06-20 07:00:00"),
        ],
    )));
    for trend in [1, -1] {
        found.extend(super::candidates(&inputs(
            &[],
            &[route_row("r1", "Ride", false, trend)],
            &[],
        )));
    }
    let mut keys: Vec<&str> = found.iter().map(|c| c.key.as_str()).collect();
    keys.sort_unstable();
    keys.dedup();
    let mut listed = super::MESSAGE_KEYS.to_vec();
    listed.sort_unstable();
    assert_eq!(keys, listed, "every listed key is one a read can send");
    for candidate in &found {
        assert!(
            super::MESSAGE_KEYS.contains(&candidate.key.as_str()),
            "{} is not in MESSAGE_KEYS",
            candidate.key
        );
    }
}

/// A read's inputs holding these trends, routes and ledger changes, with the
/// read's counts taken over the rows given.
fn inputs<'a>(
    trends: &'a [FfiRankedSectionsBySport],
    routes: &'a [FfiRouteInsight],
    changes: &'a [FfiSectionChange],
) -> super::Inputs<'a> {
    let sections = trends.iter().flat_map(|b| b.sections.iter());
    super::Inputs {
        trend_sections: trends,
        trend_faster_count: sections.clone().filter(|s| s.trend > 0).count() as u32,
        trend_slower_count: sections.filter(|s| s.trend < 0).count() as u32,
        route_insights: routes,
        route_counts: counted(routes),
        section_changes: changes,
        now: NOW,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_moved_categories_come_in_the_order_the_app_made_their_cards() {
    let trends = bundle(&[row("s1", 1, None, 0.5)]);
    let routes = [route_row("r1", "Ride", true, 0)];
    let changes = [change("s9", "recut", "2026-06-20 08:00:00")];
    let found = super::candidates(&inputs(&trends, &routes, &changes));
    let categories: Vec<&str> = found.iter().map(|c| c.category.as_str()).collect();
    assert_eq!(categories, ["section_trend", "route", "section_changed"]);
}

/// A route bucket as the read sends it: one sport, one direction, a record or
/// a trend, eight counted attempts, newest three days back.
fn route_row(id: &str, sport: &str, record: bool, trend: i8) -> FfiRouteInsight {
    FfiRouteInsight {
        route_id: id.to_string(),
        route_name: format!("Route {id}"),
        sport_type: sport.to_string(),
        is_reverse: false,
        is_recent_record: record,
        trend,
        trend_seconds: None,
        trend_since: None,
        best_time: 1500.0,
        days_since_last: 3,
        attempt_count: 8,
        recent_efforts: Vec::new(),
    }
}

/// The read's counts over the rows given.
fn counted(rows: &[FfiRouteInsight]) -> route::Counts {
    route::Counts {
        records: rows.iter().filter(|r| r.is_recent_record).count() as u32,
        faster: rows.iter().filter(|r| r.trend > 0).count() as u32,
        slower: rows.iter().filter(|r| r.trend < 0).count() as u32,
    }
}

fn route_card(rows: &[FfiRouteInsight], counts: route::Counts) -> FfiInsightCandidate {
    route::candidate(rows, &counts, NOW).expect("a route candidate")
}

fn route_rows(candidate: &FfiInsightCandidate) -> Vec<(&str, &str)> {
    candidate
        .rows
        .iter()
        .map(|r| (r.id.as_str(), r.sport_type.as_str()))
        .collect()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_route_row_gives_no_route_candidate() {
    assert!(route::candidate(&[], &counted(&[]), NOW).is_none());
}

/// One route row and what its card says.
struct SingleCase {
    what: &'static str,
    row: FfiRouteInsight,
    key: &'static str,
    priority: u8,
    change: Option<f64>,
    since: Option<f64>,
    moved: Option<(&'static str, &'static str)>,
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_single_route_row_gives_a_card_about_that_route() {
    let december = 1_765_670_400.0;
    let cases = vec![
        SingleCase {
            what: "a record keeps its record sentence and reports no move",
            row: FfiRouteInsight {
                trend_seconds: Some(-100.0),
                trend_since: Some(december),
                ..route_row("r1", "Run", true, 1)
            },
            key: route::RECORD,
            priority: 2,
            change: None,
            since: None,
            moved: None,
        },
        SingleCase {
            what: "a faster trend states its change and the month it goes back to",
            row: FfiRouteInsight {
                trend_seconds: Some(-100.0),
                trend_since: Some(december),
                ..route_row("r1", "Run", false, 1)
            },
            key: route::FASTER,
            priority: 3,
            change: Some(-100.0),
            since: Some(december),
            moved: Some(("down", "improved")),
        },
        SingleCase {
            what: "a slower trend states its change",
            row: FfiRouteInsight {
                trend_seconds: Some(42.0),
                ..route_row("r1", "Run", false, -1)
            },
            key: route::SLOWER,
            priority: 3,
            change: Some(42.0),
            since: None,
            moved: Some(("up", "declined")),
        },
        SingleCase {
            what: "a trend the read measured no change for states none",
            row: route_row("r1", "Run", false, 1),
            key: route::FASTER,
            priority: 3,
            change: None,
            since: None,
            moved: None,
        },
        SingleCase {
            what: "a change that is not a number is none",
            row: FfiRouteInsight {
                trend_seconds: Some(f64::NAN),
                trend_since: Some(f64::INFINITY),
                ..route_row("r1", "Run", false, -1)
            },
            key: route::SLOWER,
            priority: 3,
            change: None,
            since: None,
            moved: None,
        },
    ];

    for case in cases {
        let rows = [case.row];
        let card = route_card(&rows, counted(&rows));
        assert_eq!(card.category, "route", "{}", case.what);
        assert_eq!(card.key, case.key, "{}", case.what);
        assert_eq!(card.priority, case.priority, "{}", case.what);
        assert_eq!(arg(&card, "best_time"), Some(1500.0), "{}", case.what);
        assert_eq!(arg(&card, "change"), case.change, "{}", case.what);
        assert_eq!(arg(&card, "since"), case.since, "{}", case.what);
        assert_eq!(
            card.direction.as_deref().zip(card.verdict.as_deref()),
            case.moved,
            "{}",
            case.what
        );
        assert_eq!(card.route_id.as_deref(), Some("r1"), "{}", case.what);
        assert_eq!(card.sport_type.as_deref(), Some("Run"), "{}", case.what);
        assert_eq!(route_rows(&card), [("r1", "Run")], "{}", case.what);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_single_route_is_founded_on_its_attempts_and_dated_by_its_newest() {
    let card = route_card(
        &[FfiRouteInsight {
            attempt_count: 3,
            days_since_last: 4,
            ..route_row("r1", "Run", true, 0)
        }],
        route::Counts {
            records: 1,
            faster: 0,
            slower: 0,
        },
    );
    assert_eq!(card.confidence, Some(0.3));
    assert_eq!(card.repetition_count, Some(3));
    assert_eq!(card.source_date, (NOW - 4 * DAY) as f64);
}

/// Several route rows, the read's counts over them, and what the one card
/// says.
struct GroupCase {
    what: &'static str,
    rows: Vec<FfiRouteInsight>,
    counts: route::Counts,
    priority: u8,
    moved: (&'static str, &'static str),
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn several_route_rows_give_one_group_card_stating_the_read_counts() {
    let three = vec![
        FfiRouteInsight {
            days_since_last: 2,
            ..route_row("r1", "Run", true, 0)
        },
        FfiRouteInsight {
            days_since_last: 5,
            attempt_count: 12,
            ..route_row("r2", "Run", false, 1)
        },
        FfiRouteInsight {
            days_since_last: 9,
            attempt_count: 7,
            ..route_row("r3", "Run", false, 1)
        },
    ];
    let no_record: Vec<FfiRouteInsight> = three
        .iter()
        .cloned()
        .map(|r| FfiRouteInsight {
            is_recent_record: false,
            ..r
        })
        .collect();
    let counts = |records, faster, slower| route::Counts {
        records,
        faster,
        slower,
    };
    let cases = vec![
        GroupCase {
            what: "a record leads the group",
            rows: three.clone(),
            counts: counts(1, 2, 0),
            priority: 2,
            moved: ("up", "improved"),
        },
        GroupCase {
            what: "the counts are the read's, not recounted",
            rows: three.clone(),
            counts: counts(4, 5, 6),
            priority: 2,
            moved: ("up", "improved"),
        },
        GroupCase {
            what: "a tie between faster and slower is flat",
            rows: no_record.clone(),
            counts: counts(0, 1, 1),
            priority: 3,
            moved: ("flat", "flat"),
        },
        GroupCase {
            what: "more slower than faster is a decline",
            rows: no_record.clone(),
            counts: counts(0, 1, 2),
            priority: 3,
            moved: ("down", "declined"),
        },
        GroupCase {
            what: "more faster than slower is an improvement",
            rows: no_record,
            counts: counts(0, 2, 1),
            priority: 3,
            moved: ("up", "improved"),
        },
    ];

    for case in cases {
        let (records, faster, slower) =
            (case.counts.records, case.counts.faster, case.counts.slower);
        let card = route_card(&case.rows, case.counts);
        assert_eq!(card.category, "route", "{}", case.what);
        assert_eq!(card.key, route::GROUP, "{}", case.what);
        assert_eq!(
            arg(&card, "records"),
            Some(f64::from(records)),
            "{}",
            case.what
        );
        assert_eq!(
            arg(&card, "faster"),
            Some(f64::from(faster)),
            "{}",
            case.what
        );
        assert_eq!(
            arg(&card, "slower"),
            Some(f64::from(slower)),
            "{}",
            case.what
        );
        assert_eq!(card.priority, case.priority, "{}", case.what);
        assert_eq!(
            card.direction.as_deref().zip(card.verdict.as_deref()),
            Some(case.moved),
            "{}",
            case.what
        );
        assert_eq!(card.route_id, None, "{}", case.what);
        assert_eq!(
            route_rows(&card),
            [("r1", "Run"), ("r2", "Run"), ("r3", "Run")],
            "{}",
            case.what
        );
        // The thinnest route founds the claim and the freshest dates it.
        assert_eq!(card.repetition_count, Some(7), "{}", case.what);
        assert_eq!(card.confidence, Some(0.7), "{}", case.what);
        assert_eq!(card.source_date, (NOW - 2 * DAY) as f64, "{}", case.what);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_route_ridden_and_run_is_two_rows_of_the_group() {
    let rows = [
        route_row("r9", "Ride", false, 1),
        route_row("r9", "Run", false, -1),
    ];
    let card = route_card(&rows, counted(&rows));
    assert_eq!(card.key, route::GROUP);
    assert_eq!(route_rows(&card), [("r9", "Ride"), ("r9", "Run")]);
}

/// A ledger row as the read sends it.
fn change(id: &str, kind: &str, at: &str) -> FfiSectionChange {
    FfiSectionChange {
        section_id: id.to_string(),
        section_name: format!("Section {id}"),
        kind: kind.to_string(),
        at: at.to_string(),
        encoded_polyline: Vec::new(),
    }
}

fn changed(candidates: &[FfiInsightCandidate]) -> Vec<(&str, &str)> {
    candidates
        .iter()
        .map(|c| (c.section_id.as_deref().unwrap_or(""), c.key.as_str()))
        .collect()
}

fn seconds(at: &str) -> f64 {
    chrono::NaiveDateTime::parse_from_str(at, "%Y-%m-%d %H:%M:%S")
        .expect("a ledger stamp")
        .and_utc()
        .timestamp() as f64
}

/// A ledger and the cards it gives, as section and message.
struct ChangedCase {
    what: &'static str,
    ledger: Vec<FfiSectionChange>,
    said: Vec<(&'static str, &'static str)>,
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ledger_gives_one_card_per_changed_section_newest_first() {
    let cases = vec![
        ChangedCase {
            what: "newest change first, one per section",
            ledger: vec![
                change("s1", "split", "2026-06-20 06:00:00"),
                change("s2", "reverted", "2026-06-20 07:00:00"),
                change("s1", "recut", "2026-06-20 08:00:00"),
            ],
            said: vec![
                ("s1", section_changed::RECUT),
                ("s2", section_changed::REVERTED),
            ],
        },
        ChangedCase {
            what: "no more than the tab shows of one category",
            ledger: vec![
                change("s1", "recut", "2026-06-20 08:00:00"),
                change("s2", "split", "2026-06-20 07:00:00"),
                change("s3", "restored", "2026-06-20 06:00:00"),
            ],
            said: vec![
                ("s1", section_changed::RECUT),
                ("s2", section_changed::SPLIT),
            ],
        },
        ChangedCase {
            what: "a kind no card is written for is passed over",
            ledger: vec![
                change("s1", "renamed", "2026-06-20 08:00:00"),
                change("s2", "restored", "2026-06-20 07:00:00"),
            ],
            said: vec![("s2", section_changed::RESTORED)],
        },
        ChangedCase {
            what: "a change the ledger cannot date is passed over",
            ledger: vec![
                change("s1", "recut", "yesterday"),
                change("s2", "recut", "2026-06-20T07:00:00Z"),
            ],
            said: vec![("s2", section_changed::RECUT)],
        },
        ChangedCase {
            what: "a change with no section is passed over",
            ledger: vec![change("", "recut", "2026-06-20 08:00:00")],
            said: vec![],
        },
        ChangedCase {
            what: "no change gives no card",
            ledger: vec![],
            said: vec![],
        },
    ];

    for case in cases {
        let found = section_changed::candidates(&case.ledger);
        assert_eq!(changed(&found), case.said, "{}", case.what);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_changed_section_card_is_dated_by_its_change_and_named_as_the_athlete_sees_it() {
    let found = section_changed::candidates(&[change("s1", "recut", "2026-06-20 08:00:00")]);
    let [card] = found.as_slice() else {
        panic!("one card, found {}", found.len());
    };
    assert_eq!(card.category, "section_changed");
    assert_eq!(card.priority, 3);
    assert_eq!(card.source_date, seconds("2026-06-20 08:00:00"));
    assert_eq!(card.confidence, None, "a ledger fact counts no population");
    let name = card
        .args
        .iter()
        .find(|a| a.name == "name")
        .and_then(|a| a.text.as_deref());
    assert_eq!(name, Some("Section s1"));
}
