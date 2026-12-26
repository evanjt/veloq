//! The candidates each category finds, as one table per category.
//!
//! Each row is a bundle the app's own generator tests drew a card from, and
//! what the engine now sends for it: the category, the message key and its
//! arguments, and the order the sheet lists the rows in.

use super::{
    efficiency, fitness_milestone, hrv, period_comparison, route, section_changed, section_pr,
    section_trend, stale_pr, strength,
};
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
    found.extend(section_pr::candidates(
        &[
            record("p1", "Ride"),
            crate::FfiRecentPr {
                delta_seconds: Some(3.0),
                ..record("p2", "Ride")
            },
        ],
        NOW,
    ));
    for (label, reason) in [
        ("trendingUp", "halves"),
        ("stable", "halves"),
        ("trendingDown", "halves"),
        ("trendingDown", "lastTwoDays"),
    ] {
        found.extend(hrv::candidate(Some(&hrv_trend(label, reason)), NOW));
    }
    let (busy, empty) = (week(3), week(0));
    let (over_last, over_average) = (
        compared(0.5, crate::FfiLoadMetric::Tss),
        compared(0.5, crate::FfiLoadMetric::Tss),
    );
    for current in [&busy, &empty] {
        found.extend(period_comparison::candidate(
            &period_comparison::Weeks {
                current,
                previous: &busy,
                chronic_week: &busy,
                week_over_week: Some(&over_last),
                week_against_chronic: Some(&over_average),
            },
            NOW,
        ));
    }
    found.extend(fitness_milestone::candidates(
        &ftp_step(260, 250, 10),
        &pace_step(3.6, 3.4, 5.8, 9.0),
        &pace_step(1.2, 1.1, 9.1, 7.0),
        NOW,
    ));
    found.extend(fitness_milestone::candidates(
        &ftp_step(240, 250, -10),
        &pace_step(3.3, 3.4, -2.9, -8.0),
        &pace_step(1.0, 1.1, -9.1, -7.0),
        NOW,
    ));
    found.extend(stale_pr::candidate(&[stale("q", "Ride", 4)], NOW));
    found.extend(stale_pr::candidate(
        &[stale("q", "Ride", 4), stale("w", "Ride", 4)],
        NOW,
    ));
    found.extend(efficiency::candidates(
        &[efficiency_trend("e", "Run", 3.0)],
        NOW,
    ));
    for status in ["watch", "imbalanced", "one-sided"] {
        found.extend(strength::candidates(
            Some(&strength_month(
                3,
                30,
                vec![muscle("chest", 9.0), muscle("lats", 9.0)],
                vec![pair("chest_back", status, Some(2.0), 8.0, 4.0)],
                vec![
                    progression("chest", "up", [1.0, 1.0, 3.0, 4.0]),
                    progression("lats", "down", [3.0, 2.0, 1.0, 1.0]),
                ],
            )),
            NOW,
        ));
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
        ..quiet()
    }
}

/// A read in which no category finds anything, for a case to fill in the
/// rows it is about.
fn quiet() -> super::Inputs<'static> {
    static EMPTY_WEEK: std::sync::LazyLock<crate::FfiPeriodStats> =
        std::sync::LazyLock::new(crate::FfiPeriodStats::default);
    static NO_FTP: std::sync::LazyLock<crate::FfiFtpTrend> =
        std::sync::LazyLock::new(crate::FfiFtpTrend::default);
    static NO_PACE: std::sync::LazyLock<crate::FfiPaceTrend> =
        std::sync::LazyLock::new(crate::FfiPaceTrend::default);
    super::Inputs {
        recent_prs: &[],
        hrv_trend: None,
        weeks: period_comparison::Weeks {
            current: &EMPTY_WEEK,
            previous: &EMPTY_WEEK,
            chronic_week: &EMPTY_WEEK,
            week_over_week: None,
            week_against_chronic: None,
        },
        ftp: &NO_FTP,
        run_pace: &NO_PACE,
        swim_pace: &NO_PACE,
        stale_prs: &[],
        trend_sections: &[],
        trend_faster_count: 0,
        trend_slower_count: 0,
        route_insights: &[],
        route_counts: route::Counts {
            records: 0,
            faster: 0,
            slower: 0,
        },
        section_changes: &[],
        efficiency_trends: &[],
        strength: None,
        now: NOW,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_category_comes_in_the_order_the_app_made_their_cards() {
    let trends = bundle(&[row("s1", 1, None, 0.5)]);
    let routes = [route_row("r1", "Ride", true, 0)];
    let changes = [change("s9", "recut", "2026-06-20 08:00:00")];
    let records = [record("p1", "Ride")];
    let hrv = hrv_trend("stable", "halves");
    let (busy, over_last) = (week(3), compared(0.5, crate::FfiLoadMetric::Tss));
    let ftp = ftp_step(260, 250, 10);
    let stale_records = [stale("q", "Ride", 4)];
    let trends_at_pace = [efficiency_trend("e", "Run", 3.0)];
    let month = strength_month(3, 30, vec![], vec![], vec![]);
    let found = super::candidates(&super::Inputs {
        recent_prs: &records,
        hrv_trend: Some(&hrv),
        weeks: period_comparison::Weeks {
            current: &busy,
            previous: &busy,
            chronic_week: &busy,
            week_over_week: Some(&over_last),
            week_against_chronic: None,
        },
        ftp: &ftp,
        stale_prs: &stale_records,
        efficiency_trends: &trends_at_pace,
        strength: Some(&month),
        ..inputs(&trends, &routes, &changes)
    });
    let categories: Vec<&str> = found.iter().map(|c| c.category.as_str()).collect();
    assert_eq!(
        categories,
        [
            "section_pr",
            "hrv_trend",
            "period_comparison",
            "fitness_milestone",
            "stale_pr",
            "section_trend",
            "route",
            "section_changed",
            "efficiency_trend",
            "strength_progression",
        ]
    );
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
        subject: "section".to_string(),
        event_id: 0.0,
        summary: None,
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

fn text_arg<'a>(candidate: &'a FfiInsightCandidate, name: &str) -> Option<&'a str> {
    candidate
        .args
        .iter()
        .find(|a| a.name == name)
        .and_then(|a| a.text.as_deref())
}

fn keys(found: &[FfiInsightCandidate]) -> Vec<&str> {
    found.iter().map(|c| c.key.as_str()).collect()
}

/// A recent record as the read sends it: three days back, eight passes, no
/// earlier best.
fn record(id: &str, sport: &str) -> crate::FfiRecentPr {
    crate::FfiRecentPr {
        section_id: id.to_string(),
        section_name: format!("Section {id}"),
        best_time: 300.0,
        best_estimated: false,
        days_ago: 3,
        achieved_date: (NOW - 3 * DAY) as f64,
        sport_type: sport.to_string(),
        traversal_count: 8,
        standing_count: 8,
        percentile_faster: None,
        previous_best_time: None,
        previous_best_date: None,
        delta_seconds: None,
        recent_efforts: Vec::new(),
        encoded_polyline: Vec::new(),
        best_activity_id: None,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn recent_records_give_a_card_each_newest_first_up_to_the_tab_cap() {
    struct RecordCase {
        what: &'static str,
        rows: Vec<crate::FfiRecentPr>,
        said: Vec<(&'static str, &'static str, &'static str)>,
    }
    let cases = vec![
        RecordCase {
            what: "a record with no earlier best is a plain record",
            rows: vec![record("s1", "Ride")],
            said: vec![("s1", "Ride", section_pr::RECORD)],
        },
        RecordCase {
            what: "a record that beat an earlier best states its margin",
            rows: vec![crate::FfiRecentPr {
                delta_seconds: Some(12.0),
                ..record("s1", "Run")
            }],
            said: vec![("s1", "Run", section_pr::FASTER)],
        },
        RecordCase {
            what: "a margin of nothing is no margin",
            rows: vec![crate::FfiRecentPr {
                delta_seconds: Some(0.0),
                ..record("s1", "Run")
            }],
            said: vec![("s1", "Run", section_pr::RECORD)],
        },
        RecordCase {
            what: "no more than three, the newest kept",
            rows: ["a", "b", "c", "d"]
                .iter()
                .map(|id| record(id, "Ride"))
                .collect(),
            said: vec![
                ("a", "Ride", section_pr::RECORD),
                ("b", "Ride", section_pr::RECORD),
                ("c", "Ride", section_pr::RECORD),
            ],
        },
        RecordCase {
            what: "one section ridden and run is two records",
            rows: vec![record("s1", "Ride"), record("s1", "Run")],
            said: vec![
                ("s1", "Ride", section_pr::RECORD),
                ("s1", "Run", section_pr::RECORD),
            ],
        },
        RecordCase {
            what: "a row with no section, no name or no time makes no card",
            rows: vec![
                record("", "Ride"),
                crate::FfiRecentPr {
                    section_name: String::new(),
                    ..record("s2", "Ride")
                },
                crate::FfiRecentPr {
                    best_time: f64::NAN,
                    ..record("s3", "Ride")
                },
                record("s4", "Ride"),
            ],
            said: vec![],
        },
        RecordCase {
            what: "no record gives no card",
            rows: vec![],
            said: vec![],
        },
    ];
    for case in cases {
        let found = section_pr::candidates(&case.rows, NOW);
        let said: Vec<(&str, &str, &str)> = found
            .iter()
            .map(|c| {
                (
                    c.section_id.as_deref().unwrap_or(""),
                    c.sport_type.as_deref().unwrap_or(""),
                    c.key.as_str(),
                )
            })
            .collect();
        assert_eq!(said, case.said, "{}", case.what);
        for card in &found {
            assert_eq!(card.category, "section_pr", "{}", case.what);
            assert_eq!(card.priority, 1, "{}", case.what);
        }
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_recent_record_is_dated_by_its_day_and_founded_on_its_sport_passes() {
    let rows = [
        crate::FfiRecentPr {
            traversal_count: 3,
            delta_seconds: Some(4.5),
            ..record("s1", "Run")
        },
        crate::FfiRecentPr {
            achieved_date: 0.0,
            days_ago: 5,
            traversal_count: 40,
            ..record("s2", "Ride")
        },
    ];
    let found = section_pr::candidates(&rows, NOW);
    let [run, ride] = found.as_slice() else {
        panic!("two cards, found {}", found.len());
    };
    assert_eq!(run.source_date, (NOW - 3 * DAY) as f64);
    assert_eq!(
        run.confidence,
        Some(0.3),
        "three runs, not the section's rides"
    );
    assert_eq!(arg(run, "best_time"), Some(300.0));
    assert_eq!(arg(run, "delta"), Some(4.5));
    assert_eq!(route_rows(run), [("s1", "Run")]);
    assert_eq!(
        ride.source_date,
        (NOW - 5 * DAY) as f64,
        "a row with no stored day counts back from now"
    );
    assert_eq!(ride.confidence, Some(1.0));
    assert_eq!(arg(ride, "delta"), None);
}

fn hrv_trend(label: &str, reason: &str) -> crate::FfiHrvTrend {
    crate::FfiHrvTrend {
        label: label.to_string(),
        reason: reason.to_string(),
        avg: 62.4,
        latest: 58.6,
        data_points: 6,
        sparkline: Vec::new(),
        window_split: None,
        signal_delta: Some(1.2),
        sources: Vec::new(),
        method: None,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_hrv_verdict_gives_one_card_saying_the_rule_that_fired() {
    let cases = [
        ("trendingUp", "halves", Some(hrv::RISING)),
        ("stable", "halves", Some(hrv::STEADY)),
        ("trendingDown", "halves", Some(hrv::FALLING)),
        ("trendingDown", "lastTwoDays", Some(hrv::LAST_TWO_DAYS)),
        ("unknown", "halves", None),
    ];
    for (label, reason, key) in cases {
        let trend = hrv_trend(label, reason);
        let card = hrv::candidate(Some(&trend), NOW);
        assert_eq!(
            card.as_ref().map(|c| c.key.as_str()),
            key,
            "{label} {reason}"
        );
        let Some(card) = card else { continue };
        assert_eq!(card.category, "hrv_trend");
        assert_eq!(card.priority, 2);
        assert_eq!(card.source_date, NOW as f64);
        assert_eq!(card.confidence, Some(6.0 / 7.0));
        assert_eq!(card.signal_delta, Some(1.2));
        assert_eq!(arg(&card, "latest"), Some(58.6));
        assert_eq!(arg(&card, "mean"), Some(62.4));
    }
    assert!(hrv::candidate(None, NOW).is_none(), "no verdict, no card");
    let flat = crate::FfiHrvTrend {
        signal_delta: None,
        data_points: 9,
        ..hrv_trend("stable", "halves")
    };
    let card = hrv::candidate(Some(&flat), NOW).expect("a card");
    assert_eq!(card.signal_delta, None);
    assert_eq!(card.confidence, Some(1.0));
}

fn week(count: u32) -> crate::FfiPeriodStats {
    crate::FfiPeriodStats {
        count,
        total_duration: 3600.0 * f64::from(count),
        total_distance: 0.0,
        total_tss: 50.0 * f64::from(count),
        loadless_count: 0,
    }
}

fn compared(ratio: f64, metric: crate::FfiLoadMetric) -> crate::FfiPeriodComparison {
    let up = ratio > 0.0;
    crate::FfiPeriodComparison {
        metric,
        current: 100.0 * (1.0 + ratio),
        previous: 100.0,
        ratio,
        compared_start: (NOW - 7 * DAY) as f64,
        direction: if up { "up" } else { "down" }.to_string(),
        verdict: "moved".to_string(),
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_week_gives_a_volume_card_only_past_the_change_it_needs() {
    struct WeekCase {
        what: &'static str,
        current: u32,
        previous: u32,
        chronic: u32,
        over_last: Option<f64>,
        over_average: Option<f64>,
        said: Option<(&'static str, f64)>,
    }
    let cases = [
        WeekCase {
            what: "this week against last, past the change",
            current: 5,
            previous: 4,
            chronic: 4,
            over_last: Some(0.4),
            over_average: Some(0.9),
            said: Some((period_comparison::WEEK, 0.9)),
        },
        WeekCase {
            what: "a change of exactly the share shows",
            current: 2,
            previous: 3,
            chronic: 4,
            over_last: Some(-0.15),
            over_average: None,
            said: Some((period_comparison::WEEK, 0.5)),
        },
        WeekCase {
            what: "a change just under the share does not",
            current: 2,
            previous: 3,
            chronic: 4,
            over_last: Some(0.149),
            over_average: None,
            said: None,
        },
        WeekCase {
            what: "no comparison, no card",
            current: 2,
            previous: 3,
            chronic: 4,
            over_last: None,
            over_average: Some(0.5),
            said: None,
        },
        WeekCase {
            what: "an empty week so far turns to last week against the average",
            current: 0,
            previous: 3,
            chronic: 4,
            over_last: Some(-1.0),
            over_average: Some(0.3),
            said: Some((period_comparison::AVERAGE, 0.7)),
        },
        WeekCase {
            what: "last week under the share against the average says nothing",
            current: 0,
            previous: 3,
            chronic: 4,
            over_last: None,
            over_average: Some(-0.1),
            said: None,
        },
        WeekCase {
            what: "two empty weeks say nothing",
            current: 0,
            previous: 0,
            chronic: 4,
            over_last: None,
            over_average: Some(-1.0),
            said: None,
        },
    ];
    for case in cases {
        let (current, previous, chronic) =
            (week(case.current), week(case.previous), week(case.chronic));
        let over_last = case
            .over_last
            .map(|r| compared(r, crate::FfiLoadMetric::Tss));
        let over_average = case
            .over_average
            .map(|r| compared(r, crate::FfiLoadMetric::Duration));
        let card = period_comparison::candidate(
            &period_comparison::Weeks {
                current: &current,
                previous: &previous,
                chronic_week: &chronic,
                week_over_week: over_last.as_ref(),
                week_against_chronic: over_average.as_ref(),
            },
            NOW,
        );
        assert_eq!(
            card.as_ref()
                .map(|c| (c.key.as_str(), c.confidence.unwrap_or(-1.0))),
            case.said,
            "{}",
            case.what
        );
        let Some(card) = card else { continue };
        let comparison = if card.key == period_comparison::WEEK {
            over_last.as_ref()
        } else {
            over_average.as_ref()
        }
        .expect("the comparison said");
        assert_eq!(card.category, "period_comparison", "{}", case.what);
        assert_eq!(card.priority, 2, "{}", case.what);
        assert_eq!(arg(&card, "ratio"), Some(comparison.ratio), "{}", case.what);
        assert_eq!(
            arg(&card, "current"),
            Some(comparison.current),
            "{}",
            case.what
        );
        assert_eq!(
            text_arg(&card, "metric"),
            Some(if card.key == period_comparison::WEEK {
                "tss"
            } else {
                "duration"
            }),
            "{}",
            case.what
        );
        assert_eq!(
            card.direction.as_deref(),
            Some(comparison.direction.as_str()),
            "{}",
            case.what
        );
        assert_eq!(card.verdict.as_deref(), Some("moved"), "{}", case.what);
    }
}

/// An eFTP step between two dated readings, over twelve snapshots.
fn ftp_step(latest: u16, previous: u16, delta: i32) -> crate::FfiFtpTrend {
    crate::FfiFtpTrend {
        latest_ftp: Some(latest),
        latest_date: Some((NOW - 2 * DAY) as f64),
        previous_ftp: Some(previous),
        previous_date: Some((NOW - 60 * DAY) as f64),
        delta_watts: Some(delta),
        sample_count: 12,
        ..crate::FfiFtpTrend::default()
    }
}

/// A pace step: `latest` and `previous` are speeds, faster higher, and the
/// read's change carries the gain's sign.
fn pace_step(latest: f64, previous: f64, gain: f64, delta: f64) -> crate::FfiPaceTrend {
    crate::FfiPaceTrend {
        latest_pace: Some(latest),
        latest_date: Some((NOW - 2 * DAY) as f64),
        previous_pace: Some(previous),
        previous_date: Some((NOW - 60 * DAY) as f64),
        gain_percent: Some(gain),
        delta_seconds: Some(delta),
        glyph: Some(if gain > 0.0 { "↑" } else { "↓" }.to_string()),
        sample_count: 5,
        ..crate::FfiPaceTrend::default()
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_eftp_step_gives_a_milestone_past_its_threshold_either_way() {
    let none = crate::FfiPaceTrend::default();
    let cases = [
        (
            "a rise at the floor",
            ftp_step(255, 250, 5),
            Some(fitness_milestone::EFTP_UP),
        ),
        ("a rise under the floor", ftp_step(254, 250, 4), None),
        (
            "a fall at twice the rise floor",
            ftp_step(240, 250, -10),
            Some(fitness_milestone::EFTP_DOWN),
        ),
        ("a fall just under it", ftp_step(241, 250, -9), None),
        (
            "a delta that disagrees with the readings",
            ftp_step(260, 250, -10),
            None,
        ),
        ("no change", ftp_step(250, 250, 0), None),
        (
            "a step the trend does not carry",
            crate::FfiFtpTrend {
                delta_watts: None,
                ..ftp_step(260, 250, 10)
            },
            None,
        ),
        (
            "a reading of nothing",
            crate::FfiFtpTrend {
                previous_ftp: Some(0),
                ..ftp_step(260, 250, 10)
            },
            None,
        ),
    ];
    for (what, ftp, key) in cases {
        let found = fitness_milestone::candidates(&ftp, &none, &none, NOW);
        assert_eq!(keys(&found), key.into_iter().collect::<Vec<_>>(), "{what}");
        let Some(card) = found.first() else { continue };
        assert_eq!(card.category, "fitness_milestone", "{what}");
        assert_eq!(card.priority, 2, "{what}");
        assert_eq!(card.source_date, (NOW - 2 * DAY) as f64, "{what}");
        assert_eq!(card.confidence, Some(0.6), "{what}");
        assert_eq!(
            arg(card, "change"),
            ftp.delta_watts.map(f64::from),
            "{what}"
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pace_step_gives_a_milestone_only_when_the_read_calls_it_a_move() {
    let no_ftp = crate::FfiFtpTrend::default();
    let none = crate::FfiPaceTrend::default();
    let cases = [
        (
            "a run gain",
            pace_step(3.6, 3.4, 5.8, 9.0),
            Some(fitness_milestone::RUN_UP),
        ),
        (
            "a run fall past the floor",
            pace_step(3.3, 3.4, -2.9, -8.0),
            Some(fitness_milestone::RUN_DOWN),
        ),
        (
            "a run fall under the floor",
            pace_step(3.35, 3.4, -1.5, -4.0),
            None,
        ),
        (
            "a gain that rounds to nothing",
            pace_step(3.401, 3.4, 0.4, 0.6),
            None,
        ),
        (
            "a gain whose change disagrees",
            pace_step(3.6, 3.4, 5.8, -9.0),
            None,
        ),
        (
            "a gain the read's arrow calls flat",
            crate::FfiPaceTrend {
                glyph: Some("→".to_string()),
                ..pace_step(3.6, 3.4, 5.8, 9.0)
            },
            None,
        ),
        (
            "a step the trend does not carry",
            crate::FfiPaceTrend {
                gain_percent: None,
                ..pace_step(3.6, 3.4, 5.8, 9.0)
            },
            None,
        ),
    ];
    for (what, run, key) in cases {
        let found = fitness_milestone::candidates(&no_ftp, &run, &none, NOW);
        assert_eq!(keys(&found), key.into_iter().collect::<Vec<_>>(), "{what}");
        let Some(card) = found.first() else { continue };
        assert_eq!(card.confidence, Some(0.25), "{what}");
        assert_eq!(
            arg(card, "gain"),
            run.gain_percent.map(|g| (g + 0.5).floor()),
            "{what}"
        );
        assert_eq!(arg(card, "change"), run.delta_seconds, "{what}");
    }
    let swim = pace_step(1.2, 1.1, 9.1, 7.0);
    let found = fitness_milestone::candidates(&no_ftp, &none, &swim, NOW);
    assert_eq!(keys(&found), [fitness_milestone::SWIM_UP]);
    assert_eq!(
        found[0]
            .direction
            .as_deref()
            .zip(found[0].verdict.as_deref()),
        Some(("up", "improved"))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn milestones_come_eftp_then_run_then_swim_and_date_by_their_reading() {
    let ftp = crate::FfiFtpTrend {
        latest_date: Some(1000.0),
        ..ftp_step(260, 250, 10)
    };
    let run = crate::FfiPaceTrend {
        latest_date: Some(((NOW - DAY) * 1000) as f64),
        ..pace_step(3.3, 3.4, -2.9, -8.0)
    };
    let swim = pace_step(1.2, 1.1, 9.1, 7.0);
    let found = fitness_milestone::candidates(&ftp, &run, &swim, NOW);
    assert_eq!(
        keys(&found),
        [
            fitness_milestone::EFTP_UP,
            fitness_milestone::RUN_DOWN,
            fitness_milestone::SWIM_UP
        ]
    );
    assert_eq!(
        found[0].source_date, NOW as f64,
        "a placeholder date is now"
    );
    assert_eq!(
        found[1].source_date,
        (NOW - DAY) as f64,
        "a date in milliseconds is read as one"
    );
    assert_eq!(
        found[1]
            .direction
            .as_deref()
            .zip(found[1].verdict.as_deref()),
        Some(("down", "declined"))
    );
}

/// A stale record as the read sends it.
fn stale(id: &str, sport: &str, passes: u32) -> crate::FfiStalePrOpportunity {
    crate::FfiStalePrOpportunity {
        section_id: id.to_string(),
        section_name: format!("Section {id}"),
        best_time_secs: 420.0,
        traversal_count: passes,
        days_since_last: 45,
        fitness_metric: "power".to_string(),
        current_value: 260.0,
        previous_value: 245.0,
        gain_percent: 6.1,
        current_metric_text: None,
        current_imperial_text: None,
        previous_metric_text: None,
        previous_imperial_text: None,
        unit: "W".to_string(),
        sport_type: sport.to_string(),
        recent_efforts: Vec::new(),
        best_activity_id: None,
        pr_date: (NOW - 300 * DAY) as f64,
        pr_power: None,
        pr_speed: None,
        pr_speed_metric_text: None,
        pr_speed_imperial_text: None,
        pr_share_percent: None,
        fitness_history: Vec::new(),
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn stale_records_give_one_card_about_one_section_or_all_of_them() {
    assert!(stale_pr::candidate(&[], NOW).is_none(), "none, no card");

    let one = [stale("quarry", "Ride", 9)];
    let card = stale_pr::candidate(&one, NOW).expect("a card");
    assert_eq!(card.key, stale_pr::SINGLE);
    assert_eq!(card.category, "stale_pr");
    assert_eq!(card.priority, 2);
    assert_eq!(card.section_id.as_deref(), Some("quarry"));
    assert_eq!(card.sport_type.as_deref(), Some("Ride"));
    assert_eq!(arg(&card, "best_time"), Some(420.0));
    assert_eq!(arg(&card, "gain"), Some(6.1));
    assert_eq!(card.confidence, Some(0.9));
    assert_eq!(card.repetition_count, Some(9));
    assert_eq!(card.source_date, NOW as f64);
    for (name, said) in [
        ("min_traversals", 2.0),
        ("threshold_days", 30.0),
        ("crossing_window_days", 28.0),
        ("max_record_age_days", 760.0),
        ("min_gain_percent", 3.0),
        ("max_opportunities", 3.0),
    ] {
        assert_eq!(arg(&card, name), Some(said), "{name} is the engine's rule");
    }

    let several = [
        stale("quarry", "Ride", 20),
        stale("weir", "Run", 3),
        stale("quarry", "Run", 12),
    ];
    let card = stale_pr::candidate(&several, NOW).expect("a card");
    assert_eq!(card.key, stale_pr::GROUP);
    assert_eq!(arg(&card, "count"), Some(3.0));
    assert_eq!(card.section_id, None);
    assert_eq!(
        route_rows(&card),
        [("quarry", "Ride"), ("weir", "Run"), ("quarry", "Run")],
        "every section and sport, in the read's order"
    );
    assert_eq!(
        card.repetition_count,
        Some(3),
        "the thinnest section founds it"
    );
    assert_eq!(card.confidence, Some(0.3));
}

/// A heart rate trend at a matched pace, compared over ten activities.
fn efficiency_trend(id: &str, sport: &str, hr_change: f64) -> crate::FfiEfficiencyTrend {
    crate::FfiEfficiencyTrend {
        section_id: id.to_string(),
        sport_type: sport.to_string(),
        section_name: format!("Section {id}"),
        points: Vec::new(),
        direction: if hr_change < 0.0 {
            crate::EfficiencyDirection::Improving
        } else {
            crate::EfficiencyDirection::Worsening
        },
        hr_change_bpm: hr_change,
        hr_change_interval_bpm: 1.5,
        reference_pace_secs_per_km: Some(300.0),
        reference_power_watts: None,
        effort_count: 10,
        efforts_needed: 0,
        signal_delta: Some(0.8),
        comparison: Some(crate::FfiEfficiencyComparison {
            recent_count: 5,
            baseline_count: 5,
            recent_from: (NOW - 20 * DAY) as f64,
            baseline_from: (NOW - 200 * DAY) as f64,
            recent_hr_bpm: 140.0,
            baseline_hr_bpm: 144.0,
            is_new: false,
        }),
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn efficiency_trends_are_said_in_the_reads_order_up_to_the_asked_cap() {
    struct EfficiencyCase {
        what: &'static str,
        trends: Vec<crate::FfiEfficiencyTrend>,
        said: Vec<(&'static str, &'static str, &'static str)>,
    }
    let cases = vec![
        EfficiencyCase {
            what: "the read's order of evidence, a rise before a fall",
            trends: vec![
                efficiency_trend("a", "Run", 3.0),
                efficiency_trend("b", "Run", -4.0),
            ],
            said: vec![("a", "Run", "up"), ("b", "Run", "down")],
        },
        EfficiencyCase {
            what: "no more than asked for",
            trends: vec![
                efficiency_trend("a", "Run", 3.0),
                efficiency_trend("b", "Ride", -4.0),
                efficiency_trend("c", "Run", -2.0),
            ],
            said: vec![("a", "Run", "up"), ("b", "Ride", "down")],
        },
        EfficiencyCase {
            what: "one section in two sports is two cards",
            trends: vec![
                efficiency_trend("a", "Run", 3.0),
                efficiency_trend("a", "Walk", -2.0),
            ],
            said: vec![("a", "Run", "up"), ("a", "Walk", "down")],
        },
        EfficiencyCase {
            what: "a trend with no comparison, a flat one or a thin one is passed over",
            trends: vec![
                crate::FfiEfficiencyTrend {
                    comparison: None,
                    ..efficiency_trend("a", "Run", 3.0)
                },
                crate::FfiEfficiencyTrend {
                    direction: crate::EfficiencyDirection::Flat,
                    ..efficiency_trend("b", "Run", 0.5)
                },
                crate::FfiEfficiencyTrend {
                    effort_count: 2,
                    ..efficiency_trend("c", "Run", 3.0)
                },
                efficiency_trend("d", "Run", -3.0),
            ],
            said: vec![("d", "Run", "down")],
        },
    ];
    for case in cases {
        let found = efficiency::candidates(&case.trends, NOW);
        let said: Vec<(&str, &str, &str)> = found
            .iter()
            .map(|c| {
                (
                    c.section_id.as_deref().unwrap_or(""),
                    c.sport_type.as_deref().unwrap_or(""),
                    c.direction.as_deref().unwrap_or(""),
                )
            })
            .collect();
        assert_eq!(said, case.said, "{}", case.what);
        for card in &found {
            assert_eq!(card.key, efficiency::MOVED, "{}", case.what);
            assert_eq!(card.priority, 1, "{}", case.what);
            assert_eq!(card.verdict.as_deref(), Some("moved"), "{}", case.what);
            assert_eq!(card.confidence, Some(1.0), "{}", case.what);
            assert_eq!(card.repetition_count, Some(10), "{}", case.what);
            assert_eq!(card.signal_delta, Some(0.8), "{}", case.what);
        }
    }
}

fn muscle(slug: &str, sets: f64) -> crate::FfiMuscleVolume {
    crate::FfiMuscleVolume {
        slug: slug.to_string(),
        primary_sets: sets as u32,
        secondary_sets: 0,
        weighted_sets: sets,
        total_reps: 0.0,
        volume_kg: 0.0,
        exercise_names: Vec::new(),
        shade: 1,
    }
}

fn pair(
    id: &str,
    status: &str,
    ratio: Option<f64>,
    left: f64,
    right: f64,
) -> crate::FfiStrengthBalancePair {
    crate::FfiStrengthBalancePair {
        id: id.to_string(),
        left_slug: format!("{id}-left"),
        right_slug: format!("{id}-right"),
        left_weighted_sets: left,
        right_weighted_sets: right,
        dominant_slug: Some(format!("{id}-left")),
        ratio,
        status: status.to_string(),
    }
}

fn progression(slug: &str, trend: &str, weeks: [f64; 4]) -> crate::FfiStrengthProgression {
    crate::FfiStrengthProgression {
        muscle_slug: slug.to_string(),
        weekly_weighted_sets: weeks.to_vec(),
        recent_average: (weeks[2] + weeks[3]) / 2.0,
        baseline_average: (weeks[0] + weeks[1]) / 2.0,
        peak_weighted_sets: weeks.iter().copied().fold(0.0, f64::max),
        change_pct: None,
        trend: trend.to_string(),
        signal_delta: Some(1.4),
    }
}

/// A month of strength work: sessions, sets, the muscles trained, the pairs
/// and the muscles' trends, over four weeks.
fn strength_month(
    sessions: u32,
    sets: u32,
    muscles: Vec<crate::FfiMuscleVolume>,
    pairs: Vec<crate::FfiStrengthBalancePair>,
    progressions: Vec<crate::FfiStrengthProgression>,
) -> crate::FfiStrengthInsightSeries {
    crate::FfiStrengthInsightSeries {
        monthly: crate::FfiStrengthSummary {
            activity_count: sessions,
            total_sets: sets,
            muscle_volumes: muscles,
            balance: pairs,
            ..crate::FfiStrengthSummary::default()
        },
        weekly: vec![crate::FfiStrengthSummary::default(); 4],
        progressions,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_strength_month_gives_its_snapshot_its_worst_pair_and_each_moving_muscle() {
    struct StrengthCase {
        what: &'static str,
        series: Option<crate::FfiStrengthInsightSeries>,
        said: Vec<(&'static str, Option<&'static str>)>,
    }
    let cases = vec![
        StrengthCase {
            what: "no strength work, no card",
            series: None,
            said: vec![],
        },
        StrengthCase {
            what: "a month of no sessions, no card",
            series: Some(strength_month(0, 12, vec![], vec![], vec![])),
            said: vec![],
        },
        StrengthCase {
            what: "the snapshot at exactly the minimum sets",
            series: Some(strength_month(2, 4, vec![], vec![], vec![])),
            said: vec![(strength::SNAPSHOT, None)],
        },
        StrengthCase {
            what: "no snapshot under it",
            series: Some(strength_month(1, 3, vec![], vec![], vec![])),
            said: vec![],
        },
        StrengthCase {
            what: "the worst pair by status, then by ratio",
            series: Some(strength_month(
                3,
                2,
                vec![],
                vec![
                    pair("chest_back", "watch", Some(1.6), 8.0, 5.0),
                    pair("quads_hamstrings", "imbalanced", Some(2.1), 10.0, 4.8),
                    pair("biceps_triceps", "imbalanced", Some(2.6), 13.0, 5.0),
                    pair("glutes_hips", "balanced", Some(1.0), 6.0, 6.0),
                ],
                vec![],
            )),
            said: vec![(strength::BALANCE_IMBALANCED, Some("biceps_triceps"))],
        },
        StrengthCase {
            what: "one side trained outranks every ratio",
            series: Some(strength_month(
                3,
                2,
                vec![],
                vec![
                    pair("chest_back", "imbalanced", Some(3.0), 9.0, 3.0),
                    pair("biceps_triceps", "one-sided", None, 6.0, 0.0),
                ],
                vec![],
            )),
            said: vec![(strength::BALANCE_ONE_SIDED, Some("biceps_triceps"))],
        },
        StrengthCase {
            what: "a pair only to watch still has its card",
            series: Some(strength_month(
                3,
                2,
                vec![],
                vec![pair("chest_back", "watch", Some(1.6), 8.0, 5.0)],
                vec![],
            )),
            said: vec![(strength::BALANCE_WATCH, Some("chest_back"))],
        },
        StrengthCase {
            what: "balanced and untrained pairs have none",
            series: Some(strength_month(
                3,
                2,
                vec![],
                vec![
                    pair("chest_back", "balanced", Some(1.1), 8.0, 7.0),
                    pair("biceps_triceps", "insufficient", None, 1.0, 0.0),
                ],
                vec![],
            )),
            said: vec![],
        },
        StrengthCase {
            what: "each moving muscle trained enough this month, in the series' order",
            series: Some(strength_month(
                3,
                2,
                vec![
                    muscle("chest", 9.0),
                    muscle("lats", 6.0),
                    muscle("calves", 3.5),
                    muscle("biceps", 8.0),
                    muscle("triceps", 8.0),
                ],
                vec![],
                vec![
                    progression("chest", "up", [1.0, 1.0, 3.0, 4.0]),
                    progression("lats", "down", [3.0, 2.0, 1.0, 0.0]),
                    progression("calves", "up", [0.0, 0.0, 1.5, 2.0]),
                    progression("biceps", "flat", [2.0, 2.0, 2.0, 2.0]),
                    progression("triceps", "up", [0.0, 0.0, 0.0, 0.0]),
                    progression("abs", "up", [0.0, 0.0, 2.0, 2.0]),
                ],
            )),
            said: vec![
                (strength::PROGRESSION_UP, Some("chest")),
                (strength::PROGRESSION_DOWN, Some("lats")),
            ],
        },
    ];
    for case in cases {
        let found = strength::candidates(case.series.as_ref(), NOW);
        let said: Vec<(&str, Option<&str>)> = found
            .iter()
            .map(|c| (c.key.as_str(), c.rows.first().map(|r| r.id.as_str())))
            .collect();
        assert_eq!(said, case.said, "{}", case.what);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn strength_cards_carry_their_category_priority_and_population() {
    let series = strength_month(
        3,
        30,
        vec![muscle("chest", 9.0)],
        vec![
            pair("chest_back", "watch", Some(1.6), 8.0, 5.0),
            pair("biceps_triceps", "watch", Some(1.5), 2.0, 1.0),
        ],
        vec![crate::FfiStrengthProgression {
            change_pct: Some(250.0),
            ..progression("chest", "up", [1.0, 0.0, 3.0, 4.0])
        }],
    );
    let found = strength::candidates(Some(&series), NOW);
    let [snapshot, balance, chest] = found.as_slice() else {
        panic!("three cards, found {}", found.len());
    };
    assert_eq!(snapshot.category, "strength_progression");
    assert_eq!(snapshot.priority, 4);
    assert_eq!(snapshot.confidence, Some(0.5));
    assert_eq!(arg(snapshot, "sessions"), Some(3.0));
    assert_eq!(arg(snapshot, "sets"), Some(30.0));

    assert_eq!(balance.category, "strength_balance");
    assert_eq!(
        balance.priority, 3,
        "a pair to watch ranks under an imbalance"
    );
    assert_eq!(balance.confidence, Some(1.0));
    assert_eq!(arg(balance, "ratio"), Some(1.6));

    assert_eq!(chest.category, "strength_progression");
    assert_eq!(chest.priority, 3);
    assert_eq!(chest.confidence, Some(0.5), "three trained weeks of six");
    assert_eq!(chest.signal_delta, Some(1.4));
    assert_eq!(arg(chest, "change"), Some(250.0));
    assert_eq!(
        chest.direction.as_deref().zip(chest.verdict.as_deref()),
        Some(("up", "moved"))
    );

    let imbalance = strength_month(
        3,
        2,
        vec![],
        vec![pair("chest_back", "imbalanced", Some(2.2), 1.0, 0.5)],
        vec![],
    );
    let found = strength::candidates(Some(&imbalance), NOW);
    assert_eq!(found[0].priority, 2);
    assert_eq!(found[0].confidence, Some(1.5 / 8.0));
}
