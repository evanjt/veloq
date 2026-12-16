//! Insights Batch Types.

use super::*;

/// One point of a history series: a value and when it was recorded.
///
/// Every insight card draws a graphic of its own history, and the read carried
/// a series for two of eight generators. The rest carried summary numbers, so
/// a card either drew nothing or the sheet behind it read the engine again per
/// open. One shape serves all of them: a lap time against its activity date, an
/// eFTP against its day, a critical speed against its snapshot.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSeriesPoint {
    /// Unit: varies.
    pub value: f64,
    /// Epoch seconds.
    /// Unit: epoch_second.
    pub date: f64,
    /// The activity the value was recorded in, for a series whose points are
    /// efforts. Absent where a point is a day's estimate with no activity
    /// behind it. A card marks and opens the activity a point stands on.
    pub activity_id: Option<String>,
    /// For a pace series, `value` as pace text per kilometre (per 100 m for
    /// swimming), no unit. `None` for every other series.
    pub metric_text: Option<String>,
    /// For a pace series, `value` as pace text per mile (per 100 yd for
    /// swimming). `None` for every other series.
    pub imperial_text: Option<String>,
}

/// How many sections hold a recent record in one sport.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportPrCount {
    pub sport_type: String,
    /// Unit: count.
    pub count: u32,
}

/// A recent section PR detected in the last 7 days.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecentPr {
    pub section_id: String,
    pub section_name: String,
    /// Unit: second.
    pub best_time: f64,
    /// Unit: day.
    pub days_ago: u32,
    /// The day the record was set, as the engine stores an activity date.
    /// Unit: epoch_second.
    pub achieved_date: f64,
    /// The sport the record was set in. Shared ground holds a record in each
    /// sport that travels it and neither is measured against the other's laps,
    /// so a row that names no sport leaves the card labelling a run with a
    /// bicycle.
    pub sport_type: String,
    /// Traversals in that sport, one per pass. A record set over three outings
    /// and one set over fifty are different claims, and the ranker has no other
    /// way to tell them apart. It counted the section's own traversals until
    /// 2026-09-20, so three runs on a much-ridden climb claimed the rides.
    /// Unit: count.
    pub traversal_count: u32,
    /// Timed, eligible laps in the record's direction.
    /// Unit: count.
    pub standing_count: u32,
    /// Percent of other counted laps slower than the record, when at least five count.
    /// Unit: percent.
    pub percentile_faster: Option<u32>,
    /// The next fastest counted lap in the record's direction.
    /// Unit: second.
    pub previous_best_time: Option<f64>,
    /// Unit: epoch_second.
    pub previous_best_date: Option<f64>,
    /// Unit: second.
    pub delta_seconds: Option<f64>,
    /// The last efforts on the section, oldest first, capped by
    /// `FfiInsightsParams::history_limit`. What the card draws, so the list
    /// does not read the engine again per card to draw a line it already had.
    pub recent_efforts: Vec<FfiSeriesPoint>,
    /// The section's own line, delta+varint encoded as every other track
    /// leaves the engine, thinned to what a thumbnail can draw. A record on
    /// "section 6" says nothing about which stretch of road that is, and the
    /// summary this row is built from already holds the geometry.
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
    /// The activity the record was set in, so the section opens at its best
    /// effort. Absent when the record's activity cannot be named.
    pub best_activity_id: Option<String>,
}

/// One route's standing in one sport and one direction, for the insights
/// panel. A route ridden and run is two rows, and forward and reverse are two
/// more, because none of those attempts is measured against another's.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteInsight {
    pub route_id: String,
    pub route_name: String,
    pub sport_type: String,
    pub is_reverse: bool,
    /// The bucket's fastest counted attempt beats every other and fell inside
    /// the recent record window.
    pub is_recent_record: bool,
    /// -1 slower, 0 stable or too few attempts, 1 faster, on the median
    /// window rule sections use.
    /// Unit: code.
    pub trend: i8,
    /// The trend's size: the recent median moving time minus the previous
    /// median, in seconds, negative faster. `None` where `trend` is 0.
    /// Unit: second.
    pub trend_seconds: Option<f64>,
    /// The fastest counted attempt's moving time, in seconds.
    /// Unit: second.
    pub best_time: f64,
    /// Whole days from the newest counted attempt to the end of the current
    /// week.
    /// Unit: day.
    pub days_since_last: u32,
    /// Counted attempts: timed, not excluded, not partial, inside the
    /// distance band.
    /// Unit: count.
    pub attempt_count: u32,
    /// The last counted attempts' moving times, oldest first, capped by
    /// `FfiInsightsParams::history_limit`.
    pub recent_efforts: Vec<FfiSeriesPoint>,
}

/// Batch insights data: combines period stats, trends, patterns, and recent PRs.
/// Reduces Insights hook FFI calls from 13-16 to 1.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiInsightsData {
    /// The Insights categories in the athlete's layout, hidden ones included.
    /// A hidden category draws no card; the order is not used, the engine's
    /// ranking decides it.
    pub blocks: Vec<FfiLayoutBlock>,
    /// Current week stats
    pub current_week: FfiPeriodStats,
    /// Previous week stats
    pub previous_week: FfiPeriodStats,
    /// 4-week chronic period stats (raw total, not averaged)
    pub chronic_period: FfiPeriodStats,
    /// `chronic_period` over the four weeks it is divided into, which is what
    /// a week is compared against.
    pub chronic_week_average: FfiPeriodStats,
    /// The four chronic weeks and then the compared week, one at a time,
    /// oldest first and each dated. The comparison card's claim is about the
    /// last four weeks, and two totals cannot draw it. The first four sum to
    /// `chronic_period`.
    pub weekly_totals: Vec<FfiWeeklyTotal>,
    /// FTP trend
    pub ftp_trend: FfiFtpTrend,
    /// Running pace trend
    pub run_pace_trend: FfiPaceTrend,
    /// Swimming pace trend
    pub swim_pace_trend: FfiPaceTrend,
    /// Up to 3 recent section PRs (best times set in last 7 days)
    pub recent_prs: Vec<FfiRecentPr>,
    /// Sections holding a record set inside the window, per sport. The
    /// workout list holds five rows, so a count taken from it stops at five.
    pub recent_pr_counts: Vec<FfiSportPrCount>,
    /// Sections held by the engine, for the section-readiness check
    /// Unit: count.
    pub section_count: u32,
    /// Sport types the ranked-section lists were built for
    pub sport_types: Vec<String>,
    /// ranked sections per sport, empty when sections were not requested
    pub ranked_sections: Vec<FfiRankedSectionsBySport>,
    /// Every eligible section trend, independent of the ranked-list display limit.
    pub trend_sections: Vec<FfiRankedSectionsBySport>,
    /// Unit: count.
    pub trend_faster_count: u32,
    /// Unit: count.
    pub trend_slower_count: u32,
    /// Every route bucket holding a recent record or an eligible trend, recent
    /// records first and then newest attempt. Not capped.
    pub route_insights: Vec<FfiRouteInsight>,
    /// Unit: count.
    pub route_record_count: u32,
    /// Unit: count.
    pub route_faster_count: u32,
    /// Unit: count.
    pub route_slower_count: u32,
    /// Aerobic efficiency trends worth surfacing, already filtered and capped
    pub efficiency_trends: Vec<FfiEfficiencyTrend>,
    /// Whether any strength activity exists
    pub has_strength_data: bool,
    /// Strength volume over the requested month and weeks, when data exists
    pub strength_series: Option<FfiStrengthInsightSeries>,
    /// Form as the newest day in the requested wellness window has it, or
    /// `None` when the window holds no day at all
    pub form: Option<FfiInsightForm>,
    /// This week against last, absent when neither total gives the earlier
    /// week something to divide by.
    pub week_over_week: Option<FfiPeriodComparison>,
    /// Last week against the chronic weekly average, on the same terms.
    pub week_against_chronic: Option<FfiPeriodComparison>,
    /// HRV over the trailing window, or `None` under five valid days
    pub hrv_trend: Option<FfiHrvTrend>,
    /// The date of the newest stored wellness row when `hrv_trend` is absent
    /// because the window is stale. `None` when the window is fresh or no
    /// wellness was ever synced.
    pub hrv_withheld_since: Option<String>,
    /// Re-cuts, splits, restores and reverts inside the requested window
    pub recent_section_changes: Vec<FfiSectionChange>,
    /// Sections a fitness gain makes worth revisiting, already excluding the
    /// ones `recent_prs` covers
    pub stale_pr_opportunities: Vec<FfiStalePrOpportunity>,
    /// How many rides of the active window Veloq scored.
    /// Unit: count.
    pub veloq_scored_rides: u32,
    /// How many rides of the active window intervals.icu served the figures of.
    /// Unit: count.
    pub served_rides: u32,
}

/// Scalar inputs for the insights bundle.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiInsightsParams {
    /// Start of the current week, filled by the engine from current_end
    /// Unit: epoch_second.
    pub current_start: f64,
    /// Current wall-clock second; the engine derives both week windows from it
    /// Unit: epoch_second.
    pub current_end: f64,
    /// Start of the previous week, filled by the engine
    /// Unit: epoch_second.
    pub prev_start: f64,
    /// End of the previous elapsed week, filled by the engine
    /// Unit: epoch_second.
    pub prev_end: f64,
    /// Start of the four-week chronic window, filled by the engine
    /// Unit: epoch_second.
    pub chronic_start: f64,
    /// Start of today
    /// Unit: epoch_second.
    pub today_start: f64,
    /// Whether section-derived insights are wanted at all
    pub include_sections: bool,
    /// Ranked sections requested per sport
    /// Unit: count.
    pub ranked_limit: u32,
    /// History points a card carries at most, per section and per trend. The
    /// graphic is a strip a few dozen pixels wide, so the read is capped
    /// rather than carrying a library of laps across the bridge.
    /// Unit: count.
    pub history_limit: u32,
    /// Sections last visited beyond this many days get no efficiency trend
    /// Unit: day.
    pub active_window_days: u32,
    /// Efficiency candidates taken from each sport's ranked list
    /// Unit: count.
    pub efficiency_per_sport: u32,
    /// Smallest rounded heart-rate change, in bpm, an efficiency trend may report
    /// Unit: beat_per_minute.
    pub efficiency_min_hr_change_bpm: u32,
    /// Efficiency trends to return at most
    /// Unit: count.
    pub efficiency_limit: u32,
    /// Minimum matched efforts before an efficiency trend counts
    /// Unit: count.
    pub efficiency_min_efforts: u32,
    /// Trailing month the strength summary covers
    pub strength_month: FfiTimestampRange,
    /// Trailing weeks the strength summary covers
    pub strength_weeks: Vec<FfiTimestampRange>,
    /// Oldest day of the wellness window form is read from, `YYYY-MM-DD`
    pub wellness_oldest: String,
    /// Newest day of it, which is normally today in the athlete's own zone
    pub wellness_newest: String,
    /// Trailing days the HRV trend is read over
    /// Unit: day.
    pub hrv_window_days: u32,
    /// Trailing days the section-change list covers
    /// Unit: day.
    pub section_change_window_days: u32,
    /// A section unvisited for this many days is stale
    /// Unit: day.
    pub stale_threshold_days: u32,
    /// Fitness has to have risen by this much for a stale section to qualify
    /// Unit: percent.
    pub stale_min_gain_percent: f64,
    /// Stale-PR opportunities to return at most
    /// Unit: count.
    pub stale_max_opportunities: u32,
    /// Fewest traversals a stale section needs to be offered
    /// Unit: count.
    pub stale_min_traversals: u32,
    /// A section record counts as recent when set within this many days
    /// Unit: day.
    pub recent_pr_window_days: u32,
    /// Fewest outings a section needs to hold a recent-record slot
    /// Unit: count.
    pub recent_pr_min_outings: u32,
}

/// Fitness and fatigue, as the newest day in the window has them.
///
/// The two were derived per recompute by sorting the window's rows, over rows
/// that had crossed the boundary only to be reduced to these. The day is carried so a stale reading can be named rather than
/// passed off as today's.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiInsightForm {
    /// The day the reading is from, `YYYY-MM-DD`
    pub date: String,
    /// Chronic training load, zero when the day carries none
    /// Unit: tss.
    pub ctl: f64,
    /// Acute training load, zero when the day carries none
    /// Unit: tss.
    pub atl: f64,
    /// Form in the unit the athlete reads it in, as `FfiWellnessDays::form`
    /// gives it for the same day.
    /// Unit: tss_or_percent.
    pub form: Option<f64>,
    /// The zone `form` falls in, absent where `form` is.
    pub form_zone: Option<String>,
    /// `form` as printed in the athlete's unit, absent where `form` is.
    pub form_text: Option<String>,
    /// Whether `form` is a percentage of fitness rather than absolute TSB.
    pub form_as_percent: bool,
}
