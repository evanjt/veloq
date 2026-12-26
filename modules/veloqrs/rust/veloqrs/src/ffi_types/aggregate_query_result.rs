//! Aggregate Query Result Types.

use super::*;

/// One week's totals and when the week starts.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWeeklyTotal {
    /// Epoch seconds of the week's first instant.
    /// Unit: epoch_second.
    pub start: f64,
    pub stats: FfiPeriodStats,
    /// The week is still running, so its totals cover only the days so far.
    pub partial: bool,
}

/// Aggregated stats for a date range.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfiPeriodStats {
    /// Number of activities
    /// Unit: count.
    pub count: u32,
    /// Total moving time in seconds
    /// Unit: second.
    pub total_duration: f64,
    /// Total distance in meters
    /// Unit: metre.
    pub total_distance: f64,
    /// Total training load (TSS)
    /// Unit: tss.
    pub total_tss: f64,
    /// Activities in the range with no recorded load. `total_tss` counts each
    /// as zero, so it is a floor when this is above zero.
    /// Unit: count.
    pub loadless_count: u32,
}

/// Whether a local day's recorded activity load can be totalled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiDayLoadStatus {
    /// Every activity that day carries a recorded load, an explicit zero included.
    Complete,
    /// Some activities carry a load and some do not; the total is the known part.
    Partial,
    /// The day has activities and none carries a load.
    Unavailable,
    /// The day has no activities.
    Rest,
}

/// One local calendar day's recorded activity training load.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDayLoad {
    /// Local date, `YYYY-MM-DD`.
    /// Unit: iso_date.
    pub date: String,
    pub status: FfiDayLoadStatus,
    /// Sum of the recorded loads, absent when none is recorded.
    /// Unit: tss.
    pub total: Option<f64>,
    /// Activities on the day, loaded or not.
    /// Unit: count.
    pub activity_count: u32,
}

/// How much of each day a calendar read answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiCalendarGrain {
    /// Each day's activities and planned events.
    Days,
    /// Each day's load and activity count, and its planned events without their
    /// steps, step bar and description, for a window of a year.
    Weeks,
}

/// What the calendar screen read is asked.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCalendarScreenAsk {
    /// The first local day of the window, `YYYY-MM-DD`.
    /// Unit: iso_date.
    pub oldest: String,
    /// The last local day of the window, `YYYY-MM-DD`, inclusive.
    /// Unit: iso_date.
    pub newest: String,
    /// The athlete's wall clock now, in the seconds an activity's date is
    /// recorded in. Decides today and which week is still running.
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
    pub grain: FfiCalendarGrain,
}

/// An activity on a calendar day.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCalendarActivity {
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// The sport family the activity is drawn in.
    pub family: String,
    /// The local start, `YYYY-MM-DDTHH:MM:SS`.
    pub start_date_local: String,
    /// Unit: second.
    pub moving_time: f64,
    /// Unit: metre.
    pub distance: f64,
    /// Unit: tss.
    pub training_load: Option<f64>,
    pub has_track: bool,
    /// The planned event that names this activity as the one that answered it.
    /// Unit: identifier.
    pub planned_event_id: Option<f64>,
    /// The planned event's figures beside this activity's, for an activity
    /// that answered one. `None` otherwise, and under the weeks grain.
    pub beside: Option<crate::persistence::plan_pairs::BesideDoneWire>,
}

/// One local day of the calendar.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCalendarDay {
    /// Unit: iso_date.
    pub date: String,
    /// The day's load as `fitness.loads` reads it, a rest day included.
    pub load: FfiDayLoad,
    /// Empty under the weeks grain.
    pub activities: Vec<FfiCalendarActivity>,
    /// Under the weeks grain each event comes without its steps, step bar and
    /// description.
    pub events: Vec<crate::persistence::calendar::FfiPlannedEvent>,
}

/// One Monday-to-Sunday week the window touches, whole whatever part of it the
/// window covers.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCalendarWeek {
    /// The week's Monday.
    /// Unit: iso_date.
    pub start: String,
    /// The week's Sunday.
    /// Unit: iso_date.
    pub end: String,
    /// The week has not ended, so its totals cover the days so far and are
    /// compared with the same part of the week before.
    pub partial: bool,
    /// Moving time of the week's planned workouts and races.
    /// Unit: second.
    pub planned_duration: f64,
    /// Training load of the week's planned workouts and races.
    /// Unit: tss.
    pub planned_load: f64,
    /// The athlete's own lines for the week that are on no day of it, in the
    /// order they were added. A line on a day is among that day's events.
    pub undated: Vec<crate::persistence::week_plan::WeekPlanLine>,
    /// The week's totals done against the week before, judged by the engine.
    pub comparison: FfiSummaryComparison,
}

/// The first and last local day of the calendar that lists read whole.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCalendarCoverage {
    /// Unit: iso_date.
    pub oldest: String,
    /// Unit: iso_date.
    pub newest: String,
}

/// A window of days with what was done, what was planned and each week's totals.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCalendarScreen {
    /// The athlete's local day now.
    /// Unit: iso_date.
    pub today: String,
    /// The day a week starts on, 1 for Monday, as the engine's week totals cut it.
    /// Unit: index.
    pub first_weekday: u32,
    /// The days of the source's calendar that lists read whole for the account
    /// connected now. A day outside it has never had a plan fetched, so the page
    /// asks `calendar.fetchWindow` for it before it trusts an empty plan there.
    /// Absent when no list has landed since the account, a restore or a rebuild.
    pub planned_window: Option<FfiCalendarCoverage>,
    /// Whether the library has a source that serves a planned workout, which
    /// is intervals.icu alone. False when none does: the page owes no fetch of
    /// plan and draws no plan state.
    pub plan_source: bool,
    /// One per day of the window, in order.
    pub days: Vec<FfiCalendarDay>,
    /// One per week the window touches, in order.
    pub weeks: Vec<FfiCalendarWeek>,
}

/// Which total a period comparison was taken on. A week with no training load
/// recorded still has moving time, so the comparison falls back rather than
/// reading zero against zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLoadMetric {
    /// Training load, when both periods carry some.
    Tss,
    /// Moving time in seconds.
    Duration,
}

/// One period measured against another, on whichever total both carry.
///
/// The card's threshold test is the reader's: this says how far apart the two
/// periods are and on what, not whether that is worth saying.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPeriodComparison {
    /// The total both values are under.
    pub metric: FfiLoadMetric,
    /// The later period's total, in TSS or in seconds.
    /// Unit: varies.
    pub current: f64,
    /// The earlier period's total, on the same metric.
    /// Unit: varies.
    pub previous: f64,
    /// `current / previous - 1`, so 0.28 is 28% more than the period before.
    /// Unit: ratio.
    pub ratio: f64,
    /// Epoch seconds where the later period starts, the week the verdict is
    /// about, so a graphic of the weekly totals can mark it.
    /// Unit: epoch_second.
    pub compared_start: f64,
    /// Which way the total moved, `up`, `down` or `flat` inside the metric's
    /// deadband in the trend table, with moving time judged in hours.
    pub direction: String,
    /// The judgement of that move off the trend table's polarity: `improved`,
    /// `declined`, `moved` for a metric with no polarity, or `flat`.
    pub verdict: String,
}

/// One week or month of a zone series.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiZoneBucket {
    /// The bucket's first day at midnight, a Monday for a week.
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Seconds per zone, lowest zone first.
    /// Unit: second.
    pub seconds: Vec<f64>,
    /// Each zone's share of the bucket's time as a whole percent.
    /// Unit: percent.
    pub shares: Vec<u32>,
}

/// A sport's time in each zone for each week or month, oldest first.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiZoneSeries {
    /// The athlete's zone names, lowest first, once for every bucket.
    pub names: Vec<String>,
    pub buckets: Vec<FfiZoneBucket>,
}

/// A sport's time in each zone, with the athlete's own name for each zone.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiZoneDistribution {
    /// Seconds per zone, lowest zone first. Empty for an unknown zone type.
    /// Unit: second.
    pub seconds: Vec<f64>,
    /// Each zone's share of the time as a whole percent, beside `seconds`,
    /// totalling 100 when any zone holds time and all zero when none does.
    /// Unit: percent.
    pub shares: Vec<u32>,
    /// The names the cached sport settings give the zones, lowest first, never
    /// more than `seconds` holds.
    /// Empty when the settings do not name them.
    pub names: Vec<String>,
    /// The same time per day or week over the range, oldest first, when the
    /// read asks for a bucket, so a chart can line up under the volume bars.
    /// Empty when it asks for none.
    pub series: Vec<FfiZoneBucket>,
}

/// One calendar month's totals, for the season chart's month bars.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMonthlyStats {
    /// Calendar year, in the athlete's own timezone.
    /// Unit: year.
    pub year: i32,
    /// Calendar month, 1 to 12.
    /// Unit: month.
    pub month: u32,
    /// The same four totals `get_period_stats` gives a window.
    pub stats: FfiPeriodStats,
}

/// Cycling FTP trend, read from the daily cycling eFTP in the `sportInfo`
/// entries of `wellness.raw`, not from the configured FTP setting (`icu_ftp`)
/// or the per-activity estimate (`icu_pm_ftp_watts`). The latest and previous
/// values are days of that series and are not activity starts.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfiFtpTrend {
    /// eFTP of the newest day carrying one
    /// Unit: watt.
    pub latest_ftp: Option<u16>,
    /// That day's epoch (Unix timestamp seconds)
    /// Unit: epoch_second.
    pub latest_date: Option<f64>,
    /// eFTP of the newest day on or before `lookback_days` earlier than
    /// `latest_date`. It may equal `latest_ftp`
    /// Unit: watt.
    pub previous_ftp: Option<u16>,
    /// That day's epoch (Unix timestamp seconds)
    /// Unit: epoch_second.
    pub previous_date: Option<f64>,
    /// The step from `previous_ftp` to `latest_ftp` in watts, with its sign.
    /// Derived here so a screen, a widget and a notification cannot each
    /// subtract and round their own way. `None` when there is nothing to
    /// compare against.
    /// Unit: watt.
    pub delta_watts: Option<i32>,
    /// The arrow the step draws, judged by [`crate::stats::trend_table::glyph`]: up
    /// for a gain, flat inside the deadband, `None` when there is nothing to
    /// compare against.
    pub glyph: Option<String>,
    /// The window in days `delta_watts` was measured across, carried so a
    /// caption names the window of the step it shows rather than the range of
    /// the chart it sits on, which can be longer.
    /// Unit: day.
    pub lookback_days: u32,
    /// Days carrying an estimate from the one compared against to the newest,
    /// inclusive. The insight ranker weighs a claim by what it stands on, and
    /// a step measured off three days is not the one measured off thirty.
    /// Unit: count.
    pub sample_count: u32,
    /// The daily estimates the step was read from, oldest first. The same
    /// series `sample_count` counts, carried rather than counted, so the
    /// milestone card draws the run-up to the step it names.
    pub history: Vec<FfiSeriesPoint>,
    /// Beside `history`, one per point: the day it is the estimate of,
    /// `YYYY-MM-DD`. The points are stamped at midnight UTC of that day, so a
    /// page reads the day here and does not convert the stamp to a local one.
    pub history_days: Vec<String>,
    /// Every activity that moved the accepted eFTP, oldest first, whatever the
    /// window: the fitness plot marks them over its own range.
    pub changes: Vec<FfiEftpChange>,
    /// The connector that served the newest day's eFTP. `None` when Veloq
    /// computed it (see `latest_computed`) or the day names none.
    pub latest_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// The newest day's eFTP is Veloq's own estimate from the power curve.
    pub latest_computed: bool,
    /// The connector that served the compared-against day's eFTP, as
    /// `latest_source`.
    pub previous_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// The compared-against day's eFTP is Veloq's own estimate.
    pub previous_computed: bool,
}

/// One activity that moved the athlete's accepted eFTP.
///
/// The estimate an activity produced is not a change: only a non-zero delta on
/// the rolling value is, which is what intervals.icu marks on its own plot.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiEftpChange {
    pub activity_id: String,
    /// Activity start (Unix timestamp seconds).
    /// Unit: epoch_second.
    pub date: f64,
    /// The accepted eFTP after the activity, in watts.
    /// Unit: watt.
    pub eftp: f64,
    /// What the activity moved it by, with its sign.
    /// Unit: watt.
    pub delta: f64,
    pub activity_name: String,
}

/// Pace trend data (critical speed for running/swimming).
#[derive(Debug, Clone, serde::Serialize, uniffi::Record, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfiPaceTrend {
    /// Most recent critical speed in m/s
    /// Unit: metre_per_second.
    pub latest_pace: Option<f64>,
    /// Date of most recent snapshot (Unix timestamp seconds)
    /// Unit: epoch_second.
    pub latest_date: Option<f64>,
    /// Previous different critical speed in m/s
    /// Unit: metre_per_second.
    pub previous_pace: Option<f64>,
    /// Date of previous snapshot (Unix timestamp seconds)
    /// Unit: epoch_second.
    pub previous_date: Option<f64>,
    /// The move from `previous_pace` to `latest_pace` as a percent of the
    /// earlier speed, positive for faster. `None` with nothing to compare
    /// against.
    /// Unit: percent.
    pub gain_percent: Option<f64>,
    /// The same move in seconds per unit distance, the unit the sport is
    /// paced in: 100 m for swimming, a kilometre otherwise. Positive is
    /// seconds saved.
    /// Unit: second.
    pub delta_seconds: Option<f64>,
    /// The arrow the move draws, judged on pace in the unit the sport is paced
    /// in by [`crate::stats::trend_table::glyph`]: up for faster. Flat when no earlier
    /// snapshot differs, `None` with no snapshot at all.
    pub glyph: Option<String>,
    /// The latest pace as text per kilometre (per 100 m for swimming), no
    /// unit. `None` with no snapshot.
    pub latest_pace_metric_text: Option<String>,
    /// The latest pace as text per mile (per 100 yd for swimming), no unit.
    pub latest_pace_imperial_text: Option<String>,
    /// `previous_pace` as text, metric, as `latest_pace_metric_text`.
    pub previous_pace_metric_text: Option<String>,
    /// `previous_pace` as text, imperial, as `latest_pace_imperial_text`.
    pub previous_pace_imperial_text: Option<String>,
    /// The latest pace as whole minutes and seconds per kilometre (per 100 m
    /// for swimming), the figures `latest_pace_metric_text` prints, for a
    /// sentence the app words in its own language. `None` with no snapshot or
    /// a pace the text cannot print.
    pub latest_pace_metric_parts: Option<FfiPaceParts>,
    /// The latest pace as parts per mile (per 100 yd for swimming).
    pub latest_pace_imperial_parts: Option<FfiPaceParts>,
    /// `previous_pace` as parts, metric, as `latest_pace_metric_parts`.
    pub previous_pace_metric_parts: Option<FfiPaceParts>,
    /// `previous_pace` as parts, imperial, as `latest_pace_imperial_parts`.
    pub previous_pace_imperial_parts: Option<FfiPaceParts>,
    /// Snapshots the trend was read from, for the same reason as
    /// `FfiFtpTrend::sample_count`.
    /// Unit: count.
    pub sample_count: u32,
    /// Those snapshots, oldest first, for the same reason as
    /// `FfiFtpTrend::history`.
    pub history: Vec<FfiSeriesPoint>,
}

/// A pace as whole minutes and whole seconds, the seconds under sixty.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPaceParts {
    /// Whole minutes, counted past sixty rather than carried into hours.
    /// Unit: count.
    pub minutes: u32,
    /// Whole seconds, under sixty.
    /// Unit: second.
    pub seconds: u32,
}

/// What a trend or verdict was measured against and how much evidence stood
/// behind it, so a surface can state the method and the engine can withhold a
/// claim its evidence cannot carry (`crate::stats::claim`).
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiClaimBasis {
    /// What the reading is compared with, as a key a surface translates:
    /// `earlierReading` is the newest reading at least `lookback_days` before it.
    pub baseline: String,
    /// The earlier readings inside the window.
    /// Unit: count.
    pub population: u32,
}

/// The summary card's numbers and the arrow beside each.
///
/// A glyph is the engine's judgement of improvement. `None` means the
/// comparison had no nearby baseline or enough earlier readings.
///
/// Beside each arrow is what it was judged against, so the card can state the
/// method: `*_previous` is the baseline value, `*_previous_date` the day it was
/// read (Unix timestamp seconds of that day's midnight, UTC, as `FfiFtpTrend`
/// dates its estimates), and `*_basis` the evidence behind the claim. A metric
/// with no baseline row carries no previous value and no date.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfiWellnessSummary {
    /// Unit: tss.
    pub fitness: Option<f64>,
    pub fitness_trend: Option<String>,
    /// Unit: tss.
    pub form: Option<f64>,
    pub form_trend: Option<String>,
    /// The zone `form` falls in on the athlete's denominator, absent with no
    /// form, or with no fitness under the percentage setting.
    pub form_zone: Option<String>,
    /// `form` as printed in the athlete's unit, absent where `form_zone` is.
    pub form_text: Option<String>,
    /// `form_previous` as printed, against the fitness of the day it was read.
    pub form_previous_text: Option<String>,
    /// Unit: millisecond.
    pub hrv: Option<f64>,
    pub hrv_trend: Option<String>,
    /// The day `hrv` was read from.
    /// Unit: epoch_second.
    pub hrv_date: Option<f64>,
    /// The source of the newest HRV reading, absent with none or with a
    /// source this build does not name.
    pub hrv_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// Unit: beat_per_minute.
    pub rhr: Option<f64>,
    pub rhr_trend: Option<String>,
    /// The day `rhr` was read from.
    /// Unit: epoch_second.
    pub rhr_date: Option<f64>,
    /// Unit: kilogram.
    pub weight: Option<f64>,
    pub weight_trend: Option<String>,
    /// The day `weight` was read from.
    /// Unit: epoch_second.
    pub weight_date: Option<f64>,
    /// The newest row's fatigue, rounded as `fitness` is. It has no arrow of its own.
    /// Unit: tss.
    pub fatigue: Option<f64>,
    /// Unit: tss.
    pub fitness_previous: Option<f64>,
    /// Unit: epoch_second.
    pub fitness_previous_date: Option<f64>,
    pub fitness_basis: Option<FfiClaimBasis>,
    /// Unit: tss.
    pub form_previous: Option<f64>,
    /// Unit: epoch_second.
    pub form_previous_date: Option<f64>,
    pub form_basis: Option<FfiClaimBasis>,
    /// Unit: millisecond.
    pub hrv_previous: Option<f64>,
    /// Unit: epoch_second.
    pub hrv_previous_date: Option<f64>,
    pub hrv_basis: Option<FfiClaimBasis>,
    /// Unit: beat_per_minute.
    pub rhr_previous: Option<f64>,
    /// Unit: epoch_second.
    pub rhr_previous_date: Option<f64>,
    pub rhr_basis: Option<FfiClaimBasis>,
    /// Unit: kilogram.
    pub weight_previous: Option<f64>,
    /// Unit: epoch_second.
    pub weight_previous_date: Option<f64>,
    pub weight_basis: Option<FfiClaimBasis>,
}

/// The readings and baselines consumed while composing a native widget.
#[derive(Debug, Clone, Default)]
pub struct WidgetWellnessSummary {
    pub fitness: Option<f64>,
    pub fitness_trend: Option<String>,
    pub form: Option<f64>,
    pub form_trend: Option<String>,
    pub hrv: Option<f64>,
    pub hrv_trend: Option<String>,
    pub rhr: Option<f64>,
    pub rhr_trend: Option<String>,
    pub weight: Option<f64>,
    pub weight_trend: Option<String>,
    pub fatigue: Option<f64>,
    pub fitness_previous: Option<f64>,
    pub fatigue_previous: Option<f64>,
    pub form_previous: Option<f64>,
    pub hrv_previous: Option<f64>,
    pub rhr_previous: Option<f64>,
    pub weight_previous: Option<f64>,
    /// The day each reading was taken from, as `FfiWellnessSummary` dates them.
    pub hrv_date: Option<f64>,
    pub rhr_date: Option<f64>,
    pub weight_date: Option<f64>,
    /// The day each baseline was read, as `FfiWellnessSummary` dates them.
    /// Fatigue shares fitness's row, and form is read off that row too.
    pub load_previous_date: Option<f64>,
    pub hrv_previous_date: Option<f64>,
    pub rhr_previous_date: Option<f64>,
    pub weight_previous_date: Option<f64>,
    pub fitness_basis: Option<FfiClaimBasis>,
    pub fatigue_basis: Option<FfiClaimBasis>,
    pub form_basis: Option<FfiClaimBasis>,
    pub hrv_basis: Option<FfiClaimBasis>,
    pub rhr_basis: Option<FfiClaimBasis>,
    pub weight_basis: Option<FfiClaimBasis>,
}

impl From<WidgetWellnessSummary> for FfiWellnessSummary {
    fn from(w: WidgetWellnessSummary) -> Self {
        Self {
            fitness: w.fitness,
            fitness_trend: w.fitness_trend,
            form: w.form,
            form_trend: w.form_trend,
            form_zone: None,
            form_text: None,
            form_previous_text: None,
            hrv: w.hrv,
            hrv_trend: w.hrv_trend,
            hrv_date: w.hrv_date,
            hrv_source: None,
            rhr: w.rhr,
            rhr_trend: w.rhr_trend,
            rhr_date: w.rhr_date,
            weight: w.weight,
            weight_trend: w.weight_trend,
            weight_date: w.weight_date,
            fatigue: w.fatigue,
            fitness_previous: w.fitness_previous,
            fitness_previous_date: w.fitness_previous.and(w.load_previous_date),
            fitness_basis: w.fitness_basis,
            form_previous: w.form_previous,
            form_previous_date: w.form_previous.and(w.load_previous_date),
            form_basis: w.form_basis,
            hrv_previous: w.hrv_previous,
            hrv_previous_date: w.hrv_previous_date,
            hrv_basis: w.hrv_basis,
            rhr_previous: w.rhr_previous,
            rhr_previous_date: w.rhr_previous_date,
            rhr_basis: w.rhr_basis,
            weight_previous: w.weight_previous,
            weight_previous_date: w.weight_previous_date,
            weight_basis: w.weight_basis,
        }
    }
}

/// Screen trends paired with the Rust-only wellness baselines for a widget.
#[derive(Debug, Clone, Default)]
pub struct WidgetSummaryCardData {
    pub wellness: WidgetWellnessSummary,
    pub current_week: FfiPeriodStats,
    pub prev_week: FfiPeriodStats,
    pub week_hours_trend: Option<String>,
    pub week_count_trend: Option<String>,
    pub ftp_trend: FfiFtpTrend,
    pub run_pace_trend: FfiPaceTrend,
    pub swim_pace_trend: FfiPaceTrend,
}

/// Summary card batch data: combines period stats, FTP trend, and pace trends.
/// Reduces Home screen FFI calls from 5 to 1.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfiSummaryCardData {
    pub wellness: FfiWellnessSummary,
    pub current_week: FfiPeriodStats,
    pub prev_week: FfiPeriodStats,
    /// The arrow for this week's hours so far against the same part of the
    /// week before, on hours rounded to a tenth as the card prints them.
    pub week_hours_trend: Option<String>,
    /// The same for this week's activity count.
    pub week_count_trend: Option<String>,
    pub ftp_trend: FfiFtpTrend,
    pub run_pace_trend: FfiPaceTrend,
    pub swim_pace_trend: FfiPaceTrend,
}

/// Section summaries with total count: combines count + summaries in one call.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionSummariesResult {
    /// Total section count (unfiltered)
    pub total_count: u32,
    /// Summaries (optionally filtered by sport type)
    pub summaries: Vec<crate::SectionSummary>,
}

/// Group summaries with total count: combines count + summaries in one call.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGroupSummariesResult {
    /// Total group count
    pub total_count: u32,
    /// All group summaries
    pub summaries: Vec<crate::GroupSummary>,
}
