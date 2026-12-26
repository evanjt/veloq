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
    /// The period, in days, the Best Efforts page should open on to show what
    /// is new since the athlete last visited, zero being all time. Absent when
    /// nothing is new.
    /// Unit: day.
    pub new_best_efforts_days: Option<u32>,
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
    /// The family of every sport the library holds, each once, in the order
    /// the families are drawn: the sports the Trends page offers.
    pub sport_families: Vec<String>,
    /// What the library has ever held for each of Ride, Run and Swim, over all
    /// time and not the range read, so a range never moves a card. The pages
    /// draw a card only for data held here.
    pub sport_held: Vec<FfiSportHeld>,
    /// The fitness time constant in days in effect today
    /// Unit: day.
    pub fitness_days: u32,
    /// The fatigue time constant in days in effect today
    /// Unit: day.
    pub fatigue_days: u32,
    /// The cycling FTP the athlete or a source gave, in watts, as the
    /// Thresholds page shows it. Unset when only an estimate would answer.
    /// Unit: watt.
    pub cycling_ftp_setting: Option<f64>,
    /// The running LTHR the athlete or a source gave, in bpm, as the
    /// Thresholds page shows it. Unset when only an estimate would answer.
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
    /// Volume for each span the read was asked for, in the order asked: days
    /// for 30 days or fewer, weeks beyond, each with its sports, totals and
    /// the average of its whole bars.
    pub volume: Vec<FfiVolumeSpan>,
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
    /// The tab's cards in the order the athlete's layout draws them, hidden
    /// ones included. Each page draws the cards that belong to it, in this order.
    pub blocks: Vec<FfiLayoutBlock>,
    /// The rides of the longest span whose load intervals.icu served.
    /// Unit: count.
    pub served_rides: u32,
}

/// What the library has ever held for one sport.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportHeld {
    /// `Ride`, `Run` or `Swim`.
    pub sport: String,
    /// Any activity of the sport's family.
    pub activity: bool,
    /// An activity of the family with a heart rate reading.
    pub heart_rate: bool,
    /// An activity of the family with a power reading.
    pub power: bool,
    /// A curve to draw: power for a ride, pace otherwise.
    pub curve: bool,
    /// A threshold to draw: power for a ride, pace otherwise.
    pub threshold: bool,
    /// A ride with power and heart rate, the pair decoupling reads.
    pub decoupling: bool,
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
    /// The stored running critical speeds inside the span, oldest first, from
    /// the rows the insights read. Snapshots of another window length are left out.
    pub run_series: Vec<FfiPaceSeriesPoint>,
    /// The stored swimming critical speeds inside the span, oldest first.
    pub swim_series: Vec<FfiPaceSeriesPoint>,
}

/// One stored critical speed, dated by the day it was stored for.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPaceSeriesPoint {
    /// Unit: epoch_second.
    pub date: f64,
    /// Unit: metre_per_second.
    pub speed: f64,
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

/// One span's volume: its bars, the sports across them and their average.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiVolumeSpan {
    /// The span's length in days, back from today.
    /// Unit: day.
    pub days: u32,
    /// Days up to 30 days, weeks beyond.
    pub bucket: crate::remote::protocol::FfiTotalsBucket,
    /// Every bar from the one holding the span's first day to today's, a bar
    /// with nothing in it kept. A week bar opens on its Monday, so the first
    /// one is whole.
    pub bars: Vec<crate::remote::protocol::FfiTotalsBucketRow>,
    /// Each sport family's figures across the bars.
    pub by_sport: Vec<crate::remote::protocol::FfiTotalsCell>,
    /// The figures across the bars.
    pub total: crate::remote::protocol::FfiTotalsFigures,
    /// The mean of the bars that have ended, so the running one neither lifts
    /// nor drags it. Absent when none has.
    pub average: Option<FfiVolumeAverage>,
    /// The same mean for each sport family the ended bars hold, in the order
    /// the families are drawn, so a card showing some sports adds theirs up.
    /// A family missing here averaged nothing.
    pub sport_averages: Vec<FfiVolumeSportAverage>,
    /// Whether the span's days were downloaded, so an empty chart says why.
    pub coverage: crate::RangeCoverage,
}

/// The mean of the whole bars of a span.
#[derive(Debug, Clone, Copy, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiVolumeAverage {
    /// The bars averaged over.
    /// Unit: count.
    pub bars: u32,
    /// Activities per bar.
    /// Unit: count.
    pub count: f64,
    /// Unit: second.
    pub moving_seconds: f64,
    /// Unit: metre.
    pub metres: f64,
    /// Unit: metre.
    pub climb_metres: f64,
    /// Unit: tss.
    pub load: f64,
}

/// One sport family's mean over the whole bars of a span.
#[derive(Debug, Clone, Copy, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiVolumeSportAverage {
    pub family: crate::FfiSportFamily,
    pub average: FfiVolumeAverage,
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
