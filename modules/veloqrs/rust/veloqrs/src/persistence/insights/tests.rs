//! The candidates each moved category finds, as one table per category.
//!
//! Each row is a bundle the app's own generator tests drew a card from, and
//! what the engine now sends for it: the category, the message key and its
//! arguments, and the order the sheet lists the rows in.

use super::section_trend;
use crate::{FfiInsightCandidate, FfiRankedSection, FfiRankedSectionsBySport};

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
    assert!(
        super::candidates(&super::Inputs {
            trend_sections: &[],
            trend_faster_count: 0,
            trend_slower_count: 0,
            now: NOW,
        })
        .is_empty()
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_key_a_candidate_carries_is_listed_for_the_app() {
    let found = super::candidates(&super::Inputs {
        trend_sections: &bundle(&[row("s1", 1, None, 0.5)]),
        trend_faster_count: 1,
        trend_slower_count: 0,
        now: NOW,
    });
    assert!(!found.is_empty());
    for candidate in &found {
        assert!(
            super::MESSAGE_KEYS.contains(&candidate.key.as_str()),
            "{} is not in MESSAGE_KEYS",
            candidate.key
        );
    }
}
