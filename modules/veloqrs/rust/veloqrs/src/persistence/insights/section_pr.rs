//! The recent section record: a card for each section and sport that set one.
//!
//! The read has already found the records inside the window, newest first, on
//! sections ridden often enough to hold one. This decides which of them are
//! said: as many as the tab shows of the category, newest first.

use crate::{FfiInsightCandidate, FfiInsightRow, FfiRecentPr};

pub const CATEGORY: &str = "section_pr";

/// A record with no earlier best to beat. Argument `best_time`, in seconds.
pub const RECORD: &str = "section_pr.record";
/// A record that beat an earlier best. Arguments `best_time` and `delta`, the
/// margin over that best, both in seconds.
pub const FASTER: &str = "section_pr.faster";

/// A record counts as recent when set within this many days.
/// Unit: day.
pub const RECENT_WINDOW_DAYS: u32 = 14;

/// Fewest outings a section needs to hold a recent-record slot.
/// Unit: count.
pub const MIN_OUTINGS: u32 = 3;

const PRIORITY: u8 = 1;

/// The most records one read sends, which is as many as the tab shows of the
/// category.
const LIMIT: usize = 3;

/// Traversals of the section at which the claim is as well founded as it gets.
const CONFIDENCE_SATURATION: f64 = 10.0;

const DAY_SECS: i64 = 86_400;

/// One card per record, in the read's order, which is newest first. A row the
/// card could not name or time makes no card.
pub fn candidates(records: &[FfiRecentPr], now: i64) -> Vec<FfiInsightCandidate> {
    records
        .iter()
        .take(LIMIT)
        .filter(|pr| {
            !pr.section_id.is_empty() && !pr.section_name.is_empty() && pr.best_time.is_finite()
        })
        .map(|pr| candidate(pr, now))
        .collect()
}

fn candidate(pr: &FfiRecentPr, now: i64) -> FfiInsightCandidate {
    let mut args = vec![super::number("best_time", pr.best_time)];
    let key = match pr
        .delta_seconds
        .filter(|delta| delta.is_finite() && *delta > 0.0)
    {
        Some(delta) => {
            args.push(super::number("delta", delta));
            FASTER
        }
        None => RECORD,
    };
    // The stored date of the record, or whole days back from now for a row
    // that carries none.
    let source_date = if pr.achieved_date.is_finite() && pr.achieved_date > 0.0 {
        pr.achieved_date
    } else {
        (now - i64::from(pr.days_ago) * DAY_SECS) as f64
    };
    FfiInsightCandidate {
        category: CATEGORY.to_string(),
        key: key.to_string(),
        args,
        source_date,
        section_id: Some(pr.section_id.clone()),
        route_id: None,
        sport_type: Some(pr.sport_type.clone()),
        priority: PRIORITY,
        confidence: Some(super::confidence_from(
            f64::from(pr.traversal_count),
            CONFIDENCE_SATURATION,
        )),
        repetition_count: None,
        signal_delta: None,
        direction: None,
        verdict: None,
        rows: vec![FfiInsightRow {
            id: pr.section_id.clone(),
            sport_type: pr.sport_type.clone(),
        }],
        history: Vec::new(),
        changes: Vec::new(),
    }
}
