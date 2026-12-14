//! Aerobic Efficiency Types.

use serde::{Deserialize, Serialize};

/// A single data point for efficiency tracking: one section traversal or
/// route attempt, its heart rate and the load it was taken at.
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
    /// Average power of the effort where it carries one
    /// Unit: watt.
    pub avg_power: Option<f64>,
    /// The effort's heart rate moved to the trend's reference load by the
    /// fitted effect of load on heart rate.
    /// Unit: beat_per_minute.
    pub hr_at_reference_pace: f64,
}

/// Direction of heart rate at a matched load over the efforts: lower heart
/// rate is `Improving`, higher is `Worsening`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum EfficiencyDirection {
    Improving,
    Flat,
    Worsening,
}

/// How heart rate at a matched pace (or power) changes over time across
/// efforts on one piece of ground: the regression of effort heart rate on day
/// and load, whose day coefficient over the window is `hr_change_bpm`
/// (Buchheit, Front Physiol 5:73, 2014; Lamberts & Lambert, J Strength Cond
/// Res 23:1005, 2009).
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
    /// Direction of the change once eight efforts are counted and the interval
    /// excludes zero.
    pub direction: EfficiencyDirection,
    /// Change in heart rate at the reference load over the observed range.
    /// Meaningful only while `efforts_needed` is 0.
    /// Unit: beat_per_minute.
    pub hr_change_bpm: f64,
    /// Half-width of the 95 % interval of `hr_change_bpm`.
    /// Unit: beat_per_minute.
    pub hr_change_interval_bpm: f64,
    /// The pace the points are moved to, for a trend matched on speed.
    /// Unit: second_per_kilometre.
    pub reference_pace_secs_per_km: Option<f64>,
    /// The power the points are moved to, for a ride matched on power.
    /// Unit: watt.
    pub reference_power_watts: Option<f64>,
    /// Efforts counted, after the effort-length floor and the pace check.
    /// Unit: count.
    pub effort_count: u32,
    /// Efforts still missing before a direction is called: eight less the
    /// efforts counted, 0 from eight.
    /// Unit: count.
    pub efforts_needed: u32,
    /// The newest effort's heart rate at the reference load against the mean
    /// of the series, in the series' own standard deviations. Absent where the
    /// series has no spread to measure against.
    /// Unit: standard_deviation.
    pub signal_delta: Option<f64>,
}
