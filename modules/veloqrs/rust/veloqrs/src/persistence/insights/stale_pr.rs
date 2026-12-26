//! The record worth another go: one card, about one section or about all of
//! them.
//!
//! The read has already found the sections whose record was set at a lower
//! fitness than now, capped and ordered, so this decides only which card they
//! make: one is a card about that section, two or more one card over all of
//! them.

use crate::persistence::fitness::stale_pr::{CROSSING_WINDOW_DAYS, MAX_RECORD_AGE_DAYS};
use crate::{FfiInsightCandidate, FfiInsightRow, FfiStalePrOpportunity};

pub const CATEGORY: &str = "stale_pr";

/// One section's record. Argument `best_time`, in seconds, and `gain`, the
/// percent fitness rose since the record's day.
pub const SINGLE: &str = "stale_pr.single";
/// Several sections. Argument `count`.
pub const GROUP: &str = "stale_pr.group";

/// A section unvisited for this many days is stale.
/// Unit: day.
pub const THRESHOLD_DAYS: u32 = 30;

/// Fitness has to have risen by this much for a stale section to qualify.
/// Unit: percent.
pub const MIN_GAIN_PERCENT: f64 = 3.0;

/// Opportunities returned at most.
/// Unit: count.
pub const MAX_OPPORTUNITIES: u32 = 3;

/// Fewest traversals a stale section needs to be offered.
/// Unit: count.
pub const MIN_TRAVERSALS: u32 = 2;

/// The figures the card's methodology wording prints, by argument name.
const RULE_ARGS: [(&str, f64); 6] = [
    ("min_traversals", MIN_TRAVERSALS as f64),
    ("threshold_days", THRESHOLD_DAYS as f64),
    ("crossing_window_days", CROSSING_WINDOW_DAYS),
    ("max_record_age_days", MAX_RECORD_AGE_DAYS),
    ("min_gain_percent", MIN_GAIN_PERCENT),
    ("max_opportunities", MAX_OPPORTUNITIES as f64),
];

const PRIORITY: u8 = 2;

/// Lifetime traversals at which the claim is as well founded as it gets.
const CONFIDENCE_SATURATION: f64 = 10.0;

/// The card, or none when no section qualifies.
pub fn candidate(opportunities: &[FfiStalePrOpportunity], now: i64) -> Option<FfiInsightCandidate> {
    let first = opportunities.first()?;
    // The thinnest section founds the claim: one well-visited section does not
    // make the others' records solid, nor carry a group through a gate one of
    // them would fail alone.
    let thinnest = opportunities
        .iter()
        .map(|o| o.traversal_count)
        .min()
        .unwrap_or(0);
    let (key, mut args, section_id, sport_type) = if opportunities.len() == 1 {
        (
            SINGLE,
            vec![
                super::number("best_time", first.best_time_secs),
                super::number("gain", first.gain_percent),
            ],
            Some(first.section_id.clone()),
            Some(first.sport_type.clone()),
        )
    } else {
        (
            GROUP,
            vec![super::number("count", opportunities.len() as f64)],
            None,
            None,
        )
    };
    // The rules the card was found under, for the wording that says them.
    args.extend(
        RULE_ARGS
            .iter()
            .map(|(name, value)| super::number(name, *value)),
    );
    Some(FfiInsightCandidate {
        category: CATEGORY.to_string(),
        key: key.to_string(),
        args,
        // Every section crossed inside the read's window, so the card is as
        // old as that window allows.
        source_date: now as f64,
        section_id,
        route_id: None,
        sport_type,
        priority: PRIORITY,
        confidence: Some(super::confidence_from(
            f64::from(thinnest),
            CONFIDENCE_SATURATION,
        )),
        repetition_count: Some(thinnest),
        signal_delta: None,
        direction: None,
        verdict: None,
        rows: opportunities
            .iter()
            .map(|o| FfiInsightRow {
                id: o.section_id.clone(),
                sport_type: o.sport_type.clone(),
            })
            .collect(),
        history: Vec::new(),
        changes: Vec::new(),
    })
}
