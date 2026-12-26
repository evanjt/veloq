//! The HRV trend: one card stating the verdict the read took over its window.
//!
//! The verdict is the wellness read's own, over the trailing window, so this
//! decides only which message says it. The card is always given when the read
//! has a verdict, a steady week included.

use crate::{FfiHrvTrend, FfiInsightCandidate};

pub const CATEGORY: &str = "hrv_trend";

/// The window's mean rose. Arguments `latest` and `mean`, in milliseconds.
pub const RISING: &str = "hrv_trend.rising";
/// The window's mean held. Arguments as [`RISING`].
pub const STEADY: &str = "hrv_trend.steady";
/// The window's mean fell. Arguments as [`RISING`].
pub const FALLING: &str = "hrv_trend.falling";
/// The last two days fell below the window, whatever its mean did. Arguments
/// as [`RISING`].
pub const LAST_TWO_DAYS: &str = "hrv_trend.last_two_days";

/// The trailing days the verdict is read over.
/// Unit: day.
pub const WINDOW_DAYS: u32 = 7;

const PRIORITY: u8 = 2;

/// Days of readings at which the claim is as well founded as it gets: one
/// week, which is the window.
const CONFIDENCE_SATURATION: f64 = 7.0;

/// The message for a verdict and the rule that gave it, or none for a verdict
/// no card is written for.
fn key_of(trend: &FfiHrvTrend) -> Option<&'static str> {
    if trend.reason == "lastTwoDays" {
        return Some(LAST_TWO_DAYS);
    }
    match trend.label.as_str() {
        "trendingUp" => Some(RISING),
        "stable" => Some(STEADY),
        "trendingDown" => Some(FALLING),
        _ => None,
    }
}

/// The card, or none when the read took no verdict.
pub fn candidate(trend: Option<&FfiHrvTrend>, now: i64) -> Option<FfiInsightCandidate> {
    let trend = trend?;
    let key = key_of(trend)?;
    Some(FfiInsightCandidate {
        category: CATEGORY.to_string(),
        key: key.to_string(),
        args: vec![
            super::number("latest", trend.latest),
            super::number("mean", trend.avg),
        ],
        source_date: now as f64,
        section_id: None,
        route_id: None,
        sport_type: None,
        priority: PRIORITY,
        confidence: Some(super::confidence_from(
            f64::from(trend.data_points),
            CONFIDENCE_SATURATION,
        )),
        repetition_count: None,
        // The spread of the window the verdict was read over, so the ranker
        // can tell a move from a wobble.
        signal_delta: trend.signal_delta.filter(|delta| delta.is_finite()),
        direction: None,
        verdict: None,
        rows: Vec::new(),
        history: Vec::new(),
        changes: Vec::new(),
    })
}
