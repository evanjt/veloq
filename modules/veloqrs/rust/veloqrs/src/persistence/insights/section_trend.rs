//! The section trend: one card over every section that moved.
//!
//! The ranker has already judged each section's trend from its own outings and
//! the read has kept the eligible ones, so this decides only what the card
//! says about them together and the order its sheet lists them in.

use std::cmp::Ordering;

use crate::{FfiInsightCandidate, FfiInsightChange, FfiInsightRow, FfiRankedSection};

pub const CATEGORY: &str = "section_trend";

/// The summary: how many sections got faster and how many slower.
/// Arguments `faster` and `slower`, both counts.
pub const KEY: &str = "section_trend.summary";

const PRIORITY: u8 = 3;

/// Traversals of the most relevant section at which the claim is as well
/// founded as it gets.
const CONFIDENCE_SATURATION: f64 = 10.0;

const DAY_SECS: i64 = 86_400;

/// The card, or none when no section qualifies. `faster` and `slower` are the
/// read's own counts over the same rows.
pub fn candidate(
    trends: &[crate::FfiRankedSectionsBySport],
    faster: u32,
    slower: u32,
    now: i64,
) -> Option<FfiInsightCandidate> {
    let mut sections: Vec<(&str, &FfiRankedSection)> = Vec::new();
    for batch in trends {
        for section in &batch.sections {
            if section.section_id.is_empty() {
                continue;
            }
            // One row per section and sport: the same section ridden and run
            // is two rows, and a repeat of a pair keeps the first.
            let held = sections.iter().any(|(sport, kept)| {
                *sport == batch.sport_type.as_str() && kept.section_id == section.section_id
            });
            if !held {
                sections.push((batch.sport_type.as_str(), section));
            }
        }
    }

    // Most relevant first, then most travelled. The sort is stable, so equal
    // rows keep the read's order.
    sections.sort_by(|(_, a), (_, b)| {
        relevance(b)
            .partial_cmp(&relevance(a))
            .unwrap_or(Ordering::Equal)
            .then_with(|| b.traversal_count.cmp(&a.traversal_count))
    });
    let (_, best) = *sections.first()?;

    let newest_age = sections
        .iter()
        .map(|(_, section)| section.days_since_last)
        .min()
        .unwrap_or(0);

    // Each measured change, in relevance order. A section the engine compared
    // nothing on draws no bar, rather than a bar at zero.
    let changes = sections
        .iter()
        .filter_map(|(_, section)| {
            gain(section).map(|value| FfiInsightChange {
                key: section.section_id.clone(),
                value,
            })
        })
        .collect();

    let mut listed = sections.clone();
    listed.sort_by(|(_, a), (_, b)| by_relative_change(a, b));
    let rows = listed
        .iter()
        .map(|(sport, section)| FfiInsightRow {
            id: section.section_id.clone(),
            sport_type: (*sport).to_string(),
        })
        .collect();

    // A tie between faster and slower sections is no improvement.
    let (direction, verdict) = match faster.cmp(&slower) {
        Ordering::Greater => ("up", "improved"),
        Ordering::Less => ("down", "declined"),
        Ordering::Equal => ("flat", "flat"),
    };

    Some(FfiInsightCandidate {
        category: CATEGORY.to_string(),
        key: KEY.to_string(),
        args: vec![
            super::number("faster", f64::from(faster)),
            super::number("slower", f64::from(slower)),
        ],
        source_date: (now - i64::from(newest_age) * DAY_SECS) as f64,
        section_id: None,
        route_id: None,
        sport_type: None,
        priority: PRIORITY,
        confidence: Some(super::confidence_from(
            f64::from(best.traversal_count),
            CONFIDENCE_SATURATION,
        )),
        repetition_count: Some(best.traversal_count),
        signal_delta: None,
        direction: Some(direction.to_string()),
        verdict: Some(verdict.to_string()),
        rows,
        history: Vec::new(),
        changes,
    })
}

/// The relevance a section is sorted on, with an unreadable score as none, so
/// the order is total.
fn relevance(section: &FfiRankedSection) -> f64 {
    if section.relevance_score.is_finite() {
        section.relevance_score
    } else {
        0.0
    }
}

/// The engine's signed relative change, or none when it compared nothing.
fn gain(section: &FfiRankedSection) -> Option<f64> {
    section
        .improvement_change
        .filter(|change| change.is_finite())
}

/// Faster rows sort ahead of unchanged ones, and those ahead of slower ones.
fn verdict_rank(section: &FfiRankedSection) -> u8 {
    match section.trend.cmp(&0) {
        Ordering::Greater => 0,
        Ordering::Equal => 1,
        Ordering::Less => 2,
    }
}

fn name(section: &FfiRankedSection) -> &str {
    if section.section_name.is_empty() {
        "Section"
    } else {
        &section.section_name
    }
}

/// Faster rows first, largest relative gain at the top. Unchanged rows follow,
/// ordered by name. Slower rows come last, smallest loss first. Within a faster
/// or slower group, a row with no change sorts after the measured ones and
/// keeps its place among the other unmeasured rows, so the relevance order
/// stands where the engine measured nothing. Equal changes break by name.
fn by_relative_change(a: &FfiRankedSection, b: &FfiRankedSection) -> Ordering {
    let rank = verdict_rank(a);
    rank.cmp(&verdict_rank(b)).then_with(|| {
        if rank == 1 {
            return name(a).cmp(name(b));
        }
        match (gain(a), gain(b)) {
            (None, None) => Ordering::Equal,
            (None, Some(_)) => Ordering::Greater,
            (Some(_), None) => Ordering::Less,
            (Some(x), Some(y)) => y
                .partial_cmp(&x)
                .unwrap_or(Ordering::Equal)
                .then_with(|| name(a).cmp(name(b))),
        }
    })
}
