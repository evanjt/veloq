//! Fitness Screen Types.

use super::*;

/// Everything the fitness tab paints with that stays fixed while it is
/// mounted, its calendar, weekly card and year comparison among it. Its sport
/// is chosen with a tap, so the reads over it are their own; the parts that
/// follow the range carry every span, and the weekly card every range, so a
/// tap reads nothing.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFitnessScreenData {
    /// Whether a best effort is new since the athlete last visited the Best
    /// Efforts page.
    pub has_new_best_efforts: bool,
    /// The cycling eFTP compared across the chart's three months, with the
    /// daily series of that window and every activity that moved it.
    pub ftp_trend: FfiFtpTrend,
    /// Whether the wellness the trend is read from was pulled for the days
    /// its chart draws. `NotFetched` makes an empty chart a download still
    /// owed rather than an athlete with no estimate.
    pub ftp_trend_coverage: crate::RangeCoverage,
    /// The running and swimming threshold pace of each span the read was asked
    /// for, in that order, chosen and printed by the engine.
    pub threshold_paces: Vec<FfiSpanThresholdPaces>,
    /// The rides, runs and swims among the latest activities, which the
    /// primary sport defaults to until the athlete chooses one.
    pub sport_mix: FfiSportMix,
    /// The fitness time constant in days in effect today
    /// Unit: day.
    pub fitness_days: u32,
    /// The fatigue time constant in days in effect today
    /// Unit: day.
    pub fatigue_days: u32,
    /// The cycling FTP the athlete set, in watts, else the one the newest
    /// cycling activity was analysed against.
    /// Unit: watt.
    pub cycling_ftp_setting: Option<f64>,
    /// The running LTHR the athlete set, in bpm.
    /// Unit: beat_per_minute.
    pub running_lthr: Option<f64>,
    /// The decoupling ride of each span the read was asked for, in that order.
    pub decoupling_sources: Vec<FfiSpanDecoupling>,
    /// Every activity inside the longest span asked for, oldest first, for the
    /// strip under the fitness plot.
    pub load_dots: Vec<FfiLoadDot>,
    /// The least-squares line through `load_dots` by day, which the strip's
    /// scatter draws. Absent for fewer than two dots or dots on one day.
    pub load_trend: Option<FfiLoadTrend>,
    /// Moving hours per week and sport family over the twelve weeks ending at
    /// the latest week that holds an activity, oldest first. A week with
    /// nothing in it stays in the series with no hours. It does not follow the
    /// spans the read was asked for.
    pub weekly_hours: Vec<FfiWeeklyHours>,
    /// Days with activities from `calendar_first_day` to the window's last
    /// day, oldest first.
    pub heatmap: Vec<FfiHeatmapDay>,
    /// The calendar's first drawn day, `YYYY-MM-DD`: the Monday of the latest
    /// of the held window's oldest day and the account's oldest activity, and
    /// never before the window's first day, which is the calendar's cap. It
    /// is no later than the Monday of the oldest activity the device holds.
    pub calendar_first_day: String,
    /// The activities from the cap to the day before `calendar_first_day`
    /// that the account holds and the device has not downloaded.
    /// Unit: count.
    pub calendar_older_owed: u32,
    /// Calendar months with activities inside the monthly span, oldest first.
    pub months: Vec<FfiMonthlyStats>,
    /// The year to date against the same span of last year.
    pub season_year: FfiSummaryComparison,
    /// Each month of this year to date against the same month a year before,
    /// January first: the months before this one whole, then this month to
    /// date against the same span of last year's.
    pub season_months: Vec<FfiSummaryComparison>,
    /// The weekly card's periods to now, each against the same span before.
    pub comparisons: FfiSummaryComparisons,
    /// The imported rides the server does not serve whose load Veloq worked
    /// out on the phone and adds to every fitness, fatigue and form day. Zero
    /// for a Garmin-only library, whose own fold counts every ride.
    /// Unit: count.
    pub counted_imports: u32,
    /// The imported rides no figures cover, with no streams or no threshold
    /// to score them: shown as rides, and in no curve, best effort or fitness
    /// day. Zero for a Garmin-only library.
    /// Unit: count.
    pub uncounted_imports: u32,
    /// Whether the figures switch is off in a library with no intervals.icu
    /// figures, so Veloq's own fold, the only fitness, fatigue and form it
    /// holds, is withheld and the plot is empty for that reason.
    pub figures_withheld: bool,
    /// The window of recent days whose fitness moved from Veloq's own figures
    /// to intervals.icu's when the library first held its figures, carried on
    /// every read until the athlete acknowledges it. `None` when there is no
    /// such change to show.
    pub fitness_source_change: Option<FfiFitnessSourceChange>,
    /// The tab's cards in the order the athlete's layout draws them, hidden
    /// ones included. Each page draws the cards that belong to it, in this order.
    pub blocks: Vec<FfiLayoutBlock>,
    /// The rides of the longest span whose load Veloq scored.
    /// Unit: count.
    pub veloq_scored_rides: u32,
    /// The rides of the longest span whose load intervals.icu served.
    /// Unit: count.
    pub served_rides: u32,
}

/// The threshold pace the fitness cards print for one span of the range picker.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSpanThresholdPaces {
    /// The span's length in days, back from today.
    /// Unit: day.
    pub days: u32,
    /// `None` when no setting, curve or stored speed names a running pace.
    pub run: Option<FfiThresholdPace>,
    /// `None` when no setting, curve or stored speed names a swimming pace.
    pub swim: Option<FfiThresholdPace>,
}

/// Where a threshold pace came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiThresholdPaceSource {
    /// The pace the athlete set in their sport settings.
    Set,
    /// The critical speed of the span's stored curve.
    Curve,
    /// The last critical speed a download stored.
    Stored,
}

/// A threshold pace as a speed, with its text in both unit systems.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdPace {
    /// Unit: metre_per_second.
    pub speed: f64,
    pub source: FfiThresholdPaceSource,
    /// Per kilometre for running, per 100 m for swimming, with no unit.
    pub metric_text: String,
    /// Per mile for running, per 100 yd for swimming, with no unit.
    pub imperial_text: String,
}

/// The ride the decoupling card names for one span of the range picker.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSpanDecoupling {
    /// The span's length in days, back from today.
    /// Unit: day.
    pub days: u32,
    /// `None` when no ride inside the span qualifies.
    pub source: Option<FfiDecouplingSource>,
}

/// The newest cycling activity of half an hour or more with power, heart rate
/// and a finite stored decoupling, and that value.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDecouplingSource {
    pub activity_id: String,
    pub name: String,
    /// Wall-clock start, `YYYY-MM-DDTHH:MM:SS`.
    pub start_date_local: String,
    /// Percentage, as intervals.icu or Veloq computed it.
    /// Unit: percent.
    pub decoupling: f64,
    /// Whether Veloq worked the figure out on this phone.
    pub computed_here: bool,
}

/// A least-squares line of load against day, with the spread of the points
/// about it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLoadTrend {
    /// The day the line is anchored on, `YYYY-MM-DD`: the first point's day.
    pub origin_day: String,
    /// The change in load per day.
    /// Unit: tss_per_day.
    pub slope_per_day: f64,
    /// The line's load on `origin_day`.
    /// Unit: tss.
    pub intercept: f64,
    /// The standard deviation of the points about the line, zero for two.
    /// Unit: tss.
    pub spread: f64,
}

/// One activity as the fitness strip marks it and its day picker lists it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLoadDot {
    pub activity_id: String,
    pub name: String,
    pub sport_type: String,
    /// The sport's family, lower case as `FfiFamilyHours` names it: `ride`,
    /// `winter`, `run`, `water`, `foot`, `strength` or `other`.
    pub family: String,
    /// Wall-clock start, `YYYY-MM-DDTHH:MM:SS`.
    pub start_date_local: String,
    /// Seconds.
    /// Unit: second.
    pub moving_time: u32,
    /// Metres.
    /// Unit: metre.
    pub distance: f64,
    /// The recorded training load, zero when none is recorded.
    /// Unit: tss.
    pub load: f64,
}

/// One week's moving hours, by the sport families that have any.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWeeklyHours {
    /// The week's Monday, `YYYY-MM-DD`.
    pub week_start: String,
    /// The families with moving time that week, in the order a stack of them
    /// is drawn; empty for a week with no activity.
    pub hours: Vec<FfiFamilyHours>,
}

/// Moving hours in one sport family.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFamilyHours {
    /// The family's lower-case name: `ride`, `winter`, `run`, `water`, `foot`,
    /// `strength` or `other`.
    pub family: String,
    /// Unit: hour.
    pub hours: f64,
}

/// The latest activities by the three sports the fitness tab draws.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportMix {
    /// Unit: count.
    pub rides: u32,
    /// Unit: count.
    pub runs: u32,
    /// Unit: count.
    pub swims: u32,
    /// "Cycling", "Running" or "Swimming", whichever counts the most. `None`
    /// for an empty library or a tie, which is no evidence for either sport.
    pub dominant: Option<String>,
}

/// The first and last day of a window of fitness that moved from Veloq's own
/// figures to intervals.icu's. Both are `YYYY-MM-DD`.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFitnessSourceChange {
    /// The earliest day that moved.
    pub first: String,
    /// The latest day that moved.
    pub last: String,
}
