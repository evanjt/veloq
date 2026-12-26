//! Heart rate at a matched pace: a card for each section whose recent
//! activities moved against the ones before them.
//!
//! The read has already compared the blocks, judged the direction and ordered
//! the claims by their evidence, so this decides which of them are said: the
//! ones with a comparison and enough activities behind them, as many as the
//! read was asked for.

use crate::{EfficiencyDirection, FfiEfficiencyTrend, FfiInsightCandidate, FfiInsightRow};

pub const CATEGORY: &str = "efficiency_trend";

/// The heart rate at the section's reference pace or power moved. Argument
/// `hr_change`, the recent block less the earlier one, in beats a minute.
pub const MOVED: &str = "efficiency_trend.moved";

const PRIORITY: u8 = 1;

/// Matched activities at which the claim is as well founded as it gets.
const CONFIDENCE_SATURATION: f64 = 10.0;

/// The most trends said.
/// Unit: count.
pub const LIMIT: u32 = 2;

/// Fewest matched activities a trend needs.
/// Unit: count.
pub const MIN_EFFORTS: u32 = 3;

/// Efficiency candidates taken from each sport's ranked list.
/// Unit: count.
pub const PER_SPORT: u32 = 5;

/// Smallest rounded heart-rate change, in bpm, a trend may report.
/// Unit: beat_per_minute.
pub const MIN_HR_CHANGE_BPM: u32 = 1;

/// One card per qualifying trend, in the read's order of evidence.
pub fn candidates(trends: &[FfiEfficiencyTrend], now: i64) -> Vec<FfiInsightCandidate> {
    trends
        .iter()
        .filter(|trend| {
            trend.comparison.is_some()
                && trend.direction != EfficiencyDirection::Flat
                && trend.effort_count >= MIN_EFFORTS
        })
        .take(LIMIT as usize)
        .map(|trend| candidate(trend, now))
        .collect()
}

fn candidate(trend: &FfiEfficiencyTrend, now: i64) -> FfiInsightCandidate {
    // A heart rate move has no better way: the arrow points and the verdict
    // says only that it moved.
    let direction = if trend.hr_change_bpm < 0.0 {
        "down"
    } else if trend.hr_change_bpm > 0.0 {
        "up"
    } else {
        "flat"
    };
    FfiInsightCandidate {
        category: CATEGORY.to_string(),
        key: MOVED.to_string(),
        args: vec![super::number("hr_change", trend.hr_change_bpm)],
        source_date: now as f64,
        section_id: Some(trend.section_id.clone()),
        route_id: None,
        sport_type: Some(trend.sport_type.clone()),
        priority: PRIORITY,
        confidence: Some(super::confidence_from(
            f64::from(trend.effort_count),
            CONFIDENCE_SATURATION,
        )),
        repetition_count: Some(trend.effort_count),
        // The newest effort against the mean of its own series.
        signal_delta: trend.signal_delta.filter(|delta| delta.is_finite()),
        direction: Some(direction.to_string()),
        verdict: Some("moved".to_string()),
        rows: vec![FfiInsightRow {
            id: trend.section_id.clone(),
            sport_type: trend.sport_type.clone(),
        }],
        history: Vec::new(),
        changes: Vec::new(),
    }
}
