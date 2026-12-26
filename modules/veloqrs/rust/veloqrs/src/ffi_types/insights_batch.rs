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
    /// `best_time` is an estimate: every eligible lap of the record's
    /// direction was projected to a gate, so the time and the gain over
    /// `previous_best_time` are estimated too.
    pub best_estimated: bool,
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
    /// window rule sections use, counting only attempts within its reach of
    /// the newest.
    /// Unit: code.
    pub trend: i8,
    /// The trend's size: the recent median moving time minus the previous
    /// median, in seconds, negative faster. `None` where `trend` is 0.
    /// Unit: second.
    pub trend_seconds: Option<f64>,
    /// The date of the oldest of the six attempts the trend compares, so the
    /// sheet can name the month it goes back to. `None` where `trend` is 0.
    /// Unit: epoch_second.
    pub trend_since: Option<f64>,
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

/// One argument of an insight's message, by the name its words use. A number
/// is formatted where the words are, in the athlete's units; a text is put in
/// as it stands.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiInsightArg {
    pub name: String,
    /// Unit: varies.
    pub number: Option<f64>,
    pub text: Option<String>,
}

/// One signed change an insight pictures as a bar: what `key` names and the
/// change the engine measured for it, above zero the better way.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiInsightChange {
    pub key: String,
    /// Unit: ratio.
    pub value: f64,
}

/// One thing an insight lists, a section or a route in one sport, in the
/// order its sheet lists them.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiInsightRow {
    pub id: String,
    pub sport_type: String,
}

/// One insight the engine found worth saying, with no sentence in it.
///
/// The engine decides what qualifies and the app puts it into words: `key`
/// names the message, `args` fill it, and everything else is what the card,
/// its sheet and the ranking read.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiInsightCandidate {
    /// The insight category, as the layout names its block.
    pub category: String,
    /// The message the app words the card with.
    pub key: String,
    /// The message's arguments, by name.
    pub args: Vec<FfiInsightArg>,
    /// When the event the insight reports happened.
    /// Unit: epoch_second.
    pub source_date: f64,
    /// The one section the insight is about, when it is about one.
    pub section_id: Option<String>,
    /// The one route the insight is about, when it is about one.
    pub route_id: Option<String>,
    /// The sport of that section or route.
    pub sport_type: Option<String>,
    /// 1 is the highest and 5 the lowest.
    /// Unit: code.
    pub priority: u8,
    /// How much population the claim stands on, 0 to 1, or `None` where the
    /// category has none to count.
    /// Unit: ratio.
    pub confidence: Option<f64>,
    /// Lifetime count of the repeated behaviour the claim rests on.
    /// Unit: count.
    pub repetition_count: Option<u32>,
    /// How far the reported value sits from its baseline.
    /// Unit: standard_deviation.
    pub signal_delta: Option<f64>,
    /// Which way the reported figure moved: `up`, `down` or `flat`.
    pub direction: Option<String>,
    /// Whether that move was good: `improved`, `declined`, `moved` or `flat`.
    pub verdict: Option<String>,
    /// What the card lists, in the order its sheet lists it.
    pub rows: Vec<FfiInsightRow>,
    /// The series the card draws, oldest first.
    pub history: Vec<FfiSeriesPoint>,
    /// The signed changes the card draws as bars, in the order it draws them.
    pub changes: Vec<FfiInsightChange>,
}

/// How one insight scored, term by term, so a reader can see why it landed
/// where it did. `total` is the sum of the rest.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiInsightScore {
    /// Unit: point.
    pub total: f64,
    /// What the candidate's priority is worth.
    /// Unit: point.
    pub base: f64,
    /// What the population behind the claim is worth.
    /// Unit: point.
    pub confidence: f64,
    /// What the category itself is worth.
    /// Unit: point.
    pub category: f64,
    /// What a number, a place and a moment other than now are worth.
    /// Unit: point.
    pub specificity: f64,
    /// What comparing the athlete with their own past is worth.
    /// Unit: point.
    pub temporal_self: f64,
    /// What a change of a usable size is worth.
    /// Unit: point.
    pub signal: f64,
    /// What the engine's relevance of the section behind it is worth.
    /// Unit: point.
    pub ranking: f64,
}

/// An insight the ranking left out, and why.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDroppedInsight {
    pub candidate: FfiInsightCandidate,
    /// Why it was left out: `hidden_category`, `too_old`, `category_cap`,
    /// `surface_cap`, `story_cap`, `covered_by_record` or `covered_by_story`.
    pub reason: String,
    /// Its score, or `None` where it was gated before scoring.
    pub score: Option<FfiInsightScore>,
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
    /// Every route bucket holding a recent record or an eligible trend, recent
    /// records first and then newest attempt. Not capped.
    pub route_insights: Vec<FfiRouteInsight>,
    /// Aerobic efficiency trends worth surfacing, already filtered and capped
    pub efficiency_trends: Vec<FfiEfficiencyTrend>,
    /// Whether any strength activity exists
    pub has_strength_data: bool,
    /// Strength volume over the requested month and weeks, when data exists
    pub strength_series: Option<FfiStrengthInsightSeries>,
    /// This week against last, absent when neither total gives the earlier
    /// week something to divide by.
    pub week_over_week: Option<FfiPeriodComparison>,
    /// Last week against the chronic weekly average, on the same terms.
    pub week_against_chronic: Option<FfiPeriodComparison>,
    /// HRV over the trailing window, or `None` under five valid days
    pub hrv_trend: Option<FfiHrvTrend>,
    /// The date of the newest day holding an HRV reading when `hrv_trend` is
    /// absent because the window is stale. `None` when the window is fresh or
    /// HRV was never stored.
    pub hrv_withheld_since: Option<String>,
    /// Re-cuts, splits, restores and reverts inside the requested window
    pub recent_section_changes: Vec<FfiSectionChange>,
    /// Sections a fitness gain makes worth revisiting, already excluding the
    /// ones `recent_prs` covers
    pub stale_pr_opportunities: Vec<FfiStalePrOpportunity>,
    /// How many rides of the active window intervals.icu served the figures of.
    /// Unit: count.
    pub served_rides: u32,
    /// Nothing is stored and nothing is filling the library, the one cause
    /// that ends in recording or adding a source rather than waiting.
    pub library_empty: bool,
    /// The insights the list shows, gated, scored, capped and merged, in the
    /// order it shows them: the app only words them.
    pub candidates: Vec<FfiInsightCandidate>,
    /// Each shown insight's score, one per `candidates` entry and in its order.
    pub scores: Vec<FfiInsightScore>,
    /// Every insight found and left out, with its reason.
    pub dropped: Vec<FfiDroppedInsight>,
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
    /// Trailing month the strength summary covers
    pub strength_month: FfiTimestampRange,
    /// Trailing weeks the strength summary covers
    pub strength_weeks: Vec<FfiTimestampRange>,
    /// Oldest day of the wellness window form is read from, `YYYY-MM-DD`
    pub wellness_oldest: String,
    /// Newest day of it, which is normally today in the athlete's own zone
    pub wellness_newest: String,
}
