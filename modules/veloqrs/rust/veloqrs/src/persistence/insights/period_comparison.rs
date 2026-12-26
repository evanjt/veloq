//! The volume card: this week against last, or last week against the four
//! before it once this week holds nothing yet.
//!
//! The read has already compared the weeks and judged the move, so this
//! decides which comparison is said and whether the change is large enough to
//! say.

use crate::{FfiInsightCandidate, FfiLoadMetric, FfiPeriodComparison, FfiPeriodStats};

pub const CATEGORY: &str = "period_comparison";

/// This week against last. Arguments `ratio`, the signed change, and `current`
/// and `previous`, the two totals in the compared measure, with `metric`
/// naming it: `tss` or `duration`.
pub const WEEK: &str = "period_comparison.week";
/// Last week against the chronic weekly average, with the arguments of
/// [`WEEK`].
pub const AVERAGE: &str = "period_comparison.average";

const PRIORITY: u8 = 2;

/// The smallest change, either way, worth a card. A change of exactly this
/// much shows.
/// Unit: percent.
pub const VOLUME_CHANGE_PERCENT: f64 = 15.0;

/// Activities behind the two totals at which the claim is as well founded as
/// it gets.
const CONFIDENCE_SATURATION: f64 = 10.0;

/// The weeks the card compares, as the read took them.
pub struct Weeks<'a> {
    pub current: &'a FfiPeriodStats,
    pub previous: &'a FfiPeriodStats,
    /// The chronic window as one week of it.
    pub chronic_week: &'a FfiPeriodStats,
    pub week_over_week: Option<&'a FfiPeriodComparison>,
    pub week_against_chronic: Option<&'a FfiPeriodComparison>,
}

/// Whether a change is large enough to say, judged unrounded.
pub fn is_material(ratio: f64) -> bool {
    ratio.abs() >= VOLUME_CHANGE_PERCENT / 100.0
}

/// The card, or none when the change is too small or nothing compares.
pub fn candidate(weeks: &Weeks<'_>, now: i64) -> Option<FfiInsightCandidate> {
    // An empty week so far says nothing about this week, so the card turns to
    // last week against the average.
    let (key, comparison, population) = if weeks.current.count == 0 {
        if weeks.previous.count == 0 {
            return None;
        }
        (
            AVERAGE,
            weeks.week_against_chronic?,
            weeks.previous.count + weeks.chronic_week.count,
        )
    } else {
        // Both weeks' activities are what a week against one other rests on.
        (
            WEEK,
            weeks.week_over_week?,
            weeks.current.count + weeks.previous.count,
        )
    };
    if !is_material(comparison.ratio) {
        return None;
    }
    let metric = match comparison.metric {
        FfiLoadMetric::Tss => "tss",
        FfiLoadMetric::Duration => "duration",
    };
    Some(FfiInsightCandidate {
        category: CATEGORY.to_string(),
        key: key.to_string(),
        args: vec![
            super::number("ratio", comparison.ratio),
            super::number("current", comparison.current),
            super::number("previous", comparison.previous),
            super::text("metric", metric),
        ],
        source_date: now as f64,
        section_id: None,
        route_id: None,
        sport_type: None,
        priority: PRIORITY,
        confidence: Some(super::confidence_from(
            f64::from(population),
            CONFIDENCE_SATURATION,
        )),
        repetition_count: None,
        signal_delta: None,
        direction: Some(comparison.direction.clone()),
        verdict: Some(comparison.verdict.clone()),
        rows: Vec::new(),
        history: Vec::new(),
        changes: Vec::new(),
    })
}
