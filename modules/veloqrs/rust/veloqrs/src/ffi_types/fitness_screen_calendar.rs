//! Fitness Screen Calendar Types.

use super::*;

/// The windows the fitness tab's calendar, week and year cards draw, each
/// fixed for as long as it stays mounted. The front end names them because
/// its grid and its season cards lay out the same days.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFitnessScreenWindows {
    /// The first day the heatmap may draw, its cap, and its last drawn day,
    /// `YYYY-MM-DD`, inclusive. The read answers the first day it draws.
    pub heatmap_first_day: String,
    pub heatmap_last_day: String,
    /// The span the monthly rows cover.
    pub months: FfiTimestampRange,
    /// The instant the weekly card's periods and the season card's year and
    /// month to date run to, in the wall-clock seconds an activity's date is
    /// recorded in.
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
    /// The sport families the year comparison sums, every sport when empty.
    /// The weekly card and the other calendar parts do not follow it.
    #[serde(default)]
    pub families: Vec<FfiSportFamily>,
}

/// One total of a period against the same elapsed part of the period before,
/// judged once in the engine.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStatTrend {
    /// The glyph `trend_table::glyph` draws for the move.
    pub glyph: String,
    /// The size of the move in whole percent of the earlier total, absent for
    /// a move inside the deadband.
    /// Unit: percent.
    pub percent: Option<u32>,
    /// The signed move in percent of the earlier total, unrounded, for a card
    /// that prints its own precision.
    /// Unit: percent.
    pub change: f64,
}

/// A period against an earlier one, each window inclusive at both ends. A
/// trend is absent when the earlier period has none of that total, so nothing
/// is compared with zero, and every trend is absent while either period is
/// not fully on the device.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSummaryComparison {
    pub current: FfiTimestampRange,
    pub previous: FfiTimestampRange,
    pub current_stats: FfiPeriodStats,
    pub previous_stats: FfiPeriodStats,
    pub count: Option<FfiStatTrend>,
    pub duration: Option<FfiStatTrend>,
    pub distance: Option<FfiStatTrend>,
    pub load: Option<FfiStatTrend>,
    /// Whether each period's activities are on the device, by the census.
    pub current_coverage: crate::RangeCoverage,
    pub previous_coverage: crate::RangeCoverage,
}

/// Every range the weekly card offers, so a tap between them reads nothing.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSummaryComparisons {
    /// Monday to now, against the same weekday and hour of last week.
    pub week: FfiSummaryComparison,
    /// The calendar month to now.
    pub month: FfiSummaryComparison,
    /// This calendar month and the two before it, to now.
    pub three_months: FfiSummaryComparison,
    /// This calendar month and the five before it, to now.
    pub six_months: FfiSummaryComparison,
}
