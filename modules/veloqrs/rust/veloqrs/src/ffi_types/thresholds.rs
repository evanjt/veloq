//! The thresholds settings screen, its history and the experimental examples.

use super::*;

/// Where a threshold figure shown on the thresholds screen came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiThresholdSource {
    /// The athlete set it in the app.
    Athlete,
    /// The sport settings body the athlete's account holds.
    SportSettings,
    /// The athlete profile the athlete's account holds.
    Profile,
    /// The newest figure the athlete's own activity files carry.
    File,
    /// The fitness model the athlete's intervals.icu account holds, which the
    /// app reads and does not set.
    IntervalsIcu,
    /// The figure the app assumes when nothing else gives one.
    Default,
    /// The figure the athlete's Garmin account gave, in force on the day.
    Garmin,
    /// The figure a ride recorded on this phone gave, in force on the day.
    Phone,
    /// The figure the phone's Health Connect store gave, in force on the day.
    HealthConnect,
    /// The figure the phone's Apple Health store gave, in force on the day.
    AppleHealth,
    /// The newest wellness day at or before the ride that holds the figure.
    Wellness,
    /// What the app estimates from the athlete's own rides when no source
    /// gives a figure.
    Estimate,
}

/// One of the figures the thresholds screen lets the athlete set.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiThresholdField {
    Ftp,
    ThresholdHr,
    MaxHr,
    RestingHr,
    WeightKg,
    /// Threshold pace, as a speed in metres per second.
    ThresholdPace,
    /// The fitness time constant, in whole days.
    FitnessDays,
    /// The fatigue time constant, in whole days.
    FatigueDays,
}

/// One figure with its value and source, both unset when nothing gives it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdFigure {
    pub field: FfiThresholdField,
    /// Unit: varies.
    pub value: Option<f64>,
    pub source: Option<FfiThresholdSource>,
    /// The day, `YYYY-MM-DD`, a figure the athlete set holds from. Unset for
    /// one that holds from the start of history and for every other source.
    pub effective_from: Option<String>,
}

/// The figures of one sport family.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportThresholds {
    /// The family's first sport type, the key a write names.
    pub sport: String,
    pub figures: Vec<FfiThresholdFigure>,
    /// The sport's heart rate zone edges and where they came from.
    pub hr_zones: crate::persistence::fitness::zone_settings::ZoneBounds,
    /// The upper edge of each power zone as a percent of FTP: the athlete's
    /// own, else the sport settings', else the defaults a ride is scored by.
    /// Unit: percent.
    pub power_zones: Vec<f64>,
    /// Where `power_zones` came from.
    pub power_zone_source: FfiZoneSource,
    /// Beside `power_zones`, each zone's upper edge in watts at the sport's
    /// current FTP, absent for the open top zone. Empty when the sport lists
    /// no zones or has no FTP.
    /// Unit: watt.
    pub power_zone_watts: Vec<Option<f64>>,
    /// Beside `hr_zones`, each zone's upper edge in beats per minute: the
    /// listed edges, or the default percents of the sport's maximum heart
    /// rate. Empty when the edges are percents and no maximum is known.
    /// Unit: beat_per_minute.
    pub hr_zone_bpm: Vec<f64>,
    /// A pace sport's zone edges as percents of threshold pace, read as a
    /// speed, the open top 999, and where they came from. Absent for a sport
    /// not judged by pace.
    pub pace_zones: Option<crate::persistence::fitness::zone_settings::ZoneBounds>,
}

/// Where a list of zone edges came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiZoneSource {
    /// The sport's entry in the sport settings body.
    SportSettings,
    /// The fixed bands used when no zones are listed: percents of FTP for
    /// power, of maximum heart rate for heart rate.
    Default,
    /// The bounds the athlete set by hand.
    Athlete,
}

/// The kind of zone bounds the athlete sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiZoneKind {
    /// Each bound is a zone's upper edge as a percent of FTP, 999 for an open
    /// top zone.
    Power,
    /// Each bound is a zone's upper edge in bpm.
    HeartRate,
    /// Each bound is a zone's upper edge as a percent of threshold pace read
    /// as a speed, 999 for an open top zone.
    Pace,
}

/// What the thresholds settings screen shows.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdsScreenData {
    /// The athlete's own figures, resting heart rate and weight, which hold
    /// for every sport.
    pub profile: Vec<FfiThresholdFigure>,
    pub sports: Vec<FfiSportThresholds>,
    /// The upper edge of each heart rate zone, as a percent of maximum heart
    /// rate, used when the athlete's sport settings list no zones of their own.
    /// Unit: percent.
    pub hr_zone_default_percents: Vec<f64>,
}

/// One value of a threshold figure that differs from the one before it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdChange {
    /// The first stored activity scored against the new value.
    pub activity_id: String,
    /// That activity's start.
    /// Unit: epoch_second.
    pub date: f64,
    /// The value the activity before it carried, absent for the first.
    /// Unit: varies.
    pub before: Option<f64>,
    /// Unit: varies.
    pub after: f64,
}

/// One figure's changes over a window.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdLane {
    pub field: FfiThresholdField,
    /// The value in force on the window's first day: the one the last
    /// activity before it carried. Absent when none did.
    /// Unit: varies.
    pub in_force: Option<f64>,
    /// Oldest first.
    pub changes: Vec<FfiThresholdChange>,
}

/// The figures of one sport family over a window, as its stored activities
/// carried them.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportThresholdHistory {
    /// The family's first sport type, as in [`FfiSportThresholds`].
    pub sport: String,
    /// Functional threshold power, threshold heart rate and maximum heart
    /// rate, in that order.
    pub lanes: Vec<FfiThresholdLane>,
}

/// One stored threshold pace reading.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdPaceReading {
    pub sport: String,
    /// Unit: epoch_second.
    pub date: f64,
    pub pace: FfiThresholdPace,
}

/// The cycling eFTP over a window.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiEftpWindow {
    /// The daily estimates inside the window, oldest first.
    pub history: Vec<FfiSeriesPoint>,
    /// Beside `history`, the day each point is the estimate of, `YYYY-MM-DD`.
    pub history_days: Vec<String>,
    /// The activities inside the window that moved it, oldest first.
    pub changes: Vec<FfiEftpChange>,
    /// Whether the wellness the estimates are read from was pulled.
    pub coverage: crate::RangeCoverage,
}

/// What the thresholds settings read answers over a window.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdHistory {
    pub sports: Vec<FfiSportThresholdHistory>,
    pub eftp: FfiEftpWindow,
    /// The running and swimming readings stored inside the window, oldest
    /// first.
    pub threshold_paces: Vec<FfiThresholdPaceReading>,
    /// Whether the activities the figures are read from were downloaded.
    pub activity_coverage: crate::RangeCoverage,
}

/// The sections where each experimental feature has something to show.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExperimentalExamples {
    /// A section whose page carries a wellness correlation, if any does.
    pub section_correlation_section_id: Option<String>,
    /// The busiest section whose page opens with the grade-adjusted view
    /// offered, if any does.
    pub grade_adjusted_section_id: Option<String>,
}
