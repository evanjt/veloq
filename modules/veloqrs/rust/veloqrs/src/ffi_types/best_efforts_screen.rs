//! Best Efforts Screen Types.

use super::*;

/// Everything the Best Efforts screen paints with, over one period.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBestEffortsData {
    /// Ride power, then Run and Swim pace.
    pub sports: Vec<FfiBestEffortsSport>,
    /// The Ride and Run climbing families.
    pub climbing: Vec<FfiClimbBests>,
    /// The days of every period holding a best the athlete has not seen, in
    /// the page's order, zero for all time. Empty outside a visit that
    /// followed a new best.
    /// Unit: day.
    pub new_periods: Vec<f64>,
}

/// One sport's bests at the screen's checkpoints, read from its stored curve.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBestEffortsSport {
    pub sport: String,
    /// Whether the library has ever held this sport, over all time and not the
    /// period read: any activity of its family, a ride that carried power for
    /// Ride, or any stored effort. The screen draws only the held sports.
    pub held: bool,
    /// False when the curve for this period was never fetched, which is the
    /// cue to ask for it. Every value is then empty.
    pub fetched: bool,
    pub efforts: Vec<FfiBestEffort>,
}

/// What a best effort's checkpoint measures. The front end words it in the
/// athlete's language and units, so the engine sends no display string.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiBestEffortKind {
    /// A duration in seconds, for power.
    Duration,
    /// A distance in metres, for pace.
    Distance,
    /// The mile, a distance in metres named for its unit.
    Mile,
    /// The half marathon, a distance in metres named for its race.
    HalfMarathon,
    /// The marathon, a distance in metres named for its race.
    Marathon,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBestEffort {
    pub kind: FfiBestEffortKind,
    /// Seconds for power, metres for pace.
    /// Unit: metre.
    pub checkpoint: f64,
    /// Watts for power, metres per second for pace. Empty when the curve
    /// holds no sample within tolerance of the checkpoint.
    /// Unit: watt.
    pub value: Option<f64>,
    /// Seconds taken to cover the distance, for pace only.
    /// Unit: second.
    pub time: Option<f64>,
    pub activity_id: Option<String>,
    /// Watts per kilogram for power, from the curve's own per-kilogram series.
    /// Unit: watt_per_kilogram.
    pub watts_per_kg: Option<f64>,
    /// The activity holding the per-kilogram best, which need not be the one
    /// holding the watts.
    pub wkg_activity_id: Option<String>,
    /// The name and start of the activity holding the best, when the device
    /// holds that activity. Empty for one it does not, which the screen shows
    /// as not cached.
    pub activity: Option<FfiActivityName>,
    /// The pace of the best per kilometre, or per 100 m for a swim, as minutes
    /// and seconds with no unit. Empty for power, and when there is no best.
    pub pace_metric_text: Option<String>,
    /// The same pace per mile, or per 100 yd for a swim.
    pub pace_imperial_text: Option<String>,
    /// Whether the athlete has not seen this best in the period read.
    pub is_new: bool,
}

/// A climbing family's best window per stored length.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiClimbBests {
    pub sport: String,
    /// Activities in the period whose climb rows are still being computed.
    /// Unit: count.
    pub owed: u32,
    /// Activities in the period whose stored track has no elevation.
    /// Unit: count.
    pub source_excluded: u32,
    /// One per stored window length, shortest first.
    pub bests: Vec<FfiClimbBest>,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiClimbBest {
    pub label: String,
    /// Unit: second.
    pub window_s: u32,
    /// Vertical metres per hour. Empty when no activity measured the window.
    /// Unit: metre_per_hour.
    pub vam: Option<f64>,
    /// Unit: watt_per_kilogram.
    pub watts_per_kg: Option<f64>,
    pub activity_id: Option<String>,
    /// The name and start of the activity holding the best, when the device
    /// holds that activity.
    pub activity: Option<FfiActivityName>,
    /// Whether the athlete has not seen this best in the period read.
    pub is_new: bool,
}
