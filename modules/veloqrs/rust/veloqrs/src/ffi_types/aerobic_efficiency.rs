//! Aerobic Efficiency Types.

use serde::{Deserialize, Serialize};

/// A single data point for aerobic efficiency tracking.
/// Represents one section traversal with pace and heart rate data.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiEfficiencyPoint {
    /// Unix timestamp of the activity
    /// Unit: epoch_second.
    pub date: f64,
    /// Pace in seconds per km
    /// Unit: second_per_kilometre.
    pub pace_secs_per_km: f64,
    /// Average heart rate during this traversal
    /// Unit: beat_per_minute.
    pub avg_hr: f64,
    /// Heart rate per unit of speed: avg_hr * pace_secs_per_km. Lower is
    /// fewer beats for the same speed, which is more efficient.
    /// Unit: beat_second_per_kilometre.
    pub hr_pace_ratio: f64,
}

/// Direction of the ratio's trend over matched section efforts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum EfficiencyDirection {
    Improving,
    Flat,
    Worsening,
}

/// Tracks how heart rate per unit of speed changes over time across matched
/// section efforts. A declining ratio indicates improving aerobic efficiency
/// (Coyle et al., J Appl Physiol, 1991; Jones & Carter, Sports Med, 2000).
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiEfficiencyTrend {
    /// Section ID
    pub section_id: String,
    /// The sport the trend was taken over: efforts of other sports on the
    /// section are not in it
    pub sport_type: String,
    /// Section name
    pub section_name: String,
    /// Individual data points sorted by date (oldest first)
    pub points: Vec<FfiEfficiencyPoint>,
    /// Linear regression slope of the ratio over time (negative = improving)
    /// Unit: ratio.
    pub trend_slope: f64,
    /// Direction of the ratio's significant movement.
    pub direction: EfficiencyDirection,
    /// The ratio's own change over the observed range, restated in bpm at the
    /// mean pace. Not a measured heart rate delta: an effort set that only
    /// changed pace moves it too.
    /// Unit: beat_per_minute.
    pub hr_change_bpm: f64,
    /// Efforts the regression used: both signals present and a plausible pace
    /// Unit: count.
    pub effort_count: u32,
    /// The newest effort's ratio against the mean of the series, in the
    /// series' own standard deviations. Absent where the series has no spread
    /// to measure against.
    /// Unit: standard_deviation.
    pub signal_delta: Option<f64>,
}
