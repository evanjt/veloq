//! The changed section: a card for each section the detector re-cut, split,
//! restored, put back, merged, dissolved or replaced, and for each route that
//! merged, dissolved, took in or split off another.
//!
//! The ledger says what moved and when, and the card points at the section's
//! history rather than judging the change, so the claim has no population to
//! count. This decides which changes are said: the newest change of each
//! section, newest first, and no more than the tab shows of one category.

use crate::{FfiInsightCandidate, FfiSectionChange};

pub const CATEGORY: &str = "section_changed";

/// The section's extent was re-cut. Argument `name`, the section's name.
pub const RECUT: &str = "section_changed.recut";
/// The section split into more than one. Argument `name`.
pub const SPLIT: &str = "section_changed.split";
/// The section came back. Argument `name`.
pub const RESTORED: &str = "section_changed.restored";
/// The section was put back to an earlier version. Argument `name`.
pub const REVERTED: &str = "section_changed.reverted";

/// The section was folded into another. Argument `name`, the name it was
/// last shown under.
pub const MERGED: &str = "section_changed.merged";
/// The section was dissolved. Argument `name`.
pub const DISSOLVED: &str = "section_changed.dissolved";
/// The section was replaced by another. Argument `name`.
pub const REPLACED: &str = "section_changed.replaced";
/// A route merged into another. Argument `name`.
pub const ROUTE_MERGED: &str = "section_changed.route_merged";
/// A route dissolved. Argument `name`.
pub const ROUTE_DISSOLVED: &str = "section_changed.route_dissolved";

/// The trailing days the ledger's changes are read over.
/// Unit: day.
pub const WINDOW_DAYS: u32 = 14;

const PRIORITY: u8 = 3;

/// The most changed-section cards one read sends, which is as many as the tab
/// shows of one category.
const LIMIT: usize = 2;

/// The message for a ledger kind, or none for a kind no card is written for.
fn key_of(subject: &str, kind: &str) -> Option<&'static str> {
    if subject == "route" {
        return match kind {
            "merged" => Some(ROUTE_MERGED),
            "dissolved" => Some(ROUTE_DISSOLVED),
            _ => None,
        };
    }
    match kind {
        "merged" => Some(MERGED),
        "dissolved" => Some(DISSOLVED),
        "superseded" => Some(REPLACED),
        "recut" => Some(RECUT),
        "split" => Some(SPLIT),
        "restored" => Some(RESTORED),
        "reverted" => Some(REVERTED),
        _ => None,
    }
}

/// When the ledger row was written, as the ledger stamps it: SQLite's own
/// UTC `datetime('now')`, or RFC 3339.
fn seconds_of(at: &str) -> Option<i64> {
    chrono::NaiveDateTime::parse_from_str(at, "%Y-%m-%d %H:%M:%S")
        .map(|stamp| stamp.and_utc().timestamp())
        .ok()
        .or_else(|| {
            chrono::DateTime::parse_from_rfc3339(at)
                .map(|stamp| stamp.timestamp())
                .ok()
        })
}

/// One card per changed section, newest change first. A section changed more
/// than once is said once, by its newest change. A change the ledger cannot
/// date makes no card, since nothing could say how recent it is.
pub fn candidates(changes: &[FfiSectionChange]) -> Vec<FfiInsightCandidate> {
    let mut dated: Vec<(i64, &'static str, &FfiSectionChange)> = changes
        .iter()
        .filter(|change| !change.section_id.is_empty())
        .filter_map(|change| {
            Some((
                seconds_of(&change.at)?,
                key_of(&change.subject, &change.kind)?,
                change,
            ))
        })
        .collect();
    // Stable, so two changes at one second keep the ledger's order.
    dated.sort_by(|(a, _, _), (b, _, _)| b.cmp(a));

    let mut said: Vec<&str> = Vec::new();
    let mut found = Vec::new();
    for (at, key, change) in dated {
        if found.len() >= LIMIT {
            break;
        }
        if said.contains(&change.section_id.as_str()) {
            continue;
        }
        said.push(change.section_id.as_str());
        let is_route = change.subject == "route";
        found.push(FfiInsightCandidate {
            category: CATEGORY.to_string(),
            key: key.to_string(),
            args: vec![super::text("name", &change.section_name)],
            source_date: at as f64,
            section_id: (!is_route).then(|| change.section_id.clone()),
            route_id: is_route.then(|| change.section_id.clone()),
            sport_type: None,
            priority: PRIORITY,
            confidence: None,
            repetition_count: None,
            signal_delta: None,
            direction: None,
            verdict: None,
            rows: Vec::new(),
            history: Vec::new(),
            changes: Vec::new(),
        });
    }
    found
}
