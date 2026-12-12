//! Section Matching & Merge Types.

use super::*;

/// Result of cheap per-activity section indexing after ingest.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiIndexActivitySummary {
    pub matched_sections: u32,
    pub inserted_portions: u32,
    pub regroup_scheduled: bool,
}

impl From<crate::sections::IndexActivitySummary> for FfiIndexActivitySummary {
    fn from(s: crate::sections::IndexActivitySummary) -> Self {
        Self {
            matched_sections: s.matched_sections,
            inserted_portions: s.inserted_portions,
            regroup_scheduled: s.regroup_scheduled,
        }
    }
}

/// Candidate for merging with another section.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMergeCandidate {
    pub section_id: String,
    pub name: Option<String>,
    /// Every sport whose included outings have taken the section, sorted.
    pub sport_types: Vec<String>,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: count.
    pub visit_count: u32,
    /// Unit: percent.
    pub overlap_pct: f64,
    /// Unit: metre.
    pub center_distance_meters: f64,
    /// The candidate's line thinned to what a row thumbnail draws, delta+varint
    /// encoded as `FfiRecentPr.encoded_polyline` is. Empty when it cannot be read.
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
}

/// A ride a merge would take out of the section it is merged into. The ride
/// stays in the library.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMergeDropped {
    pub activity_id: String,
    pub name: String,
    /// Unix seconds
    /// Unit: epoch_second.
    pub start_date: f64,
}

/// User-tunable match strictness, persisted in the settings table.
/// Read by Rust on engine load; written by `DetectionManager.set_match_strictness`.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMatchStrictness {
    pub min_match_pct: f64,
    pub endpoint_threshold: f64,
}

/// One stale-PR opportunity: a section whose PR might be beatable because
/// the user's threshold fitness (FTP for cycling, critical speed for run/swim)
/// has improved since the PR was set, and the section hasn't been visited
/// recently. Pure pattern recognition - TS formats as an Insight.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStalePrOpportunity {
    pub section_id: String,
    pub section_name: String,
    /// Unit: second.
    pub best_time_secs: f64,
    /// Unit: count.
    pub traversal_count: u32,
    /// Days since the last traversal. The insight gates on this, so it has to
    /// travel with the opportunity rather than be recovered downstream.
    /// Unit: day.
    pub days_since_last: u32,
    /// "power" for cycling (FTP), "pace" for running/swimming (critical speed)
    pub fitness_metric: String,
    /// Unit: varies.
    pub current_value: f64,
    /// Unit: varies.
    pub previous_value: f64,
    /// Unit: percent.
    pub gain_percent: f64,
    /// `current_value` as pace text per kilometre (per 100 m for swimming),
    /// no unit. `None` for power.
    pub current_metric_text: Option<String>,
    /// `current_value` as pace text per mile (per 100 yd for swimming).
    pub current_imperial_text: Option<String>,
    /// `previous_value` as pace text, metric, as `current_metric_text`.
    pub previous_metric_text: Option<String>,
    /// `previous_value` as pace text, imperial, as `current_imperial_text`.
    pub previous_imperial_text: Option<String>,
    /// "W" for power, "/km" for running, "/100m" for swimming
    pub unit: String,
    /// The sport the section was ranked under. A section travelled in two
    /// sports is ranked in each, and the card names which one it is offering.
    pub sport_type: String,
    /// The last efforts on the section, oldest first, with the record's own
    /// effort in front when it is older than all of them. The card's claim is
    /// that a fitness gain makes the section worth revisiting, and the efforts
    /// are what that claim is drawn against.
    pub recent_efforts: Vec<FfiSeriesPoint>,
    /// The activity the record being offered for a retry was set in.
    pub best_activity_id: Option<String>,
    /// When the record was set, epoch seconds. `previous_value` is the
    /// fitness on this day.
    /// Unit: epoch_second.
    pub pr_date: f64,
    /// The record effort's mean power in watts, for a cycling section whose
    /// record carried a power stream. Absent otherwise, never a zero.
    /// Unit: watt.
    pub pr_power: Option<f64>,
    /// The record effort's mean speed in m/s, for a running or swimming
    /// section. Absent for cycling.
    /// Unit: metre_per_second.
    pub pr_speed: Option<f64>,
    /// `pr_speed` as pace text per kilometre (per 100 m for swimming), no
    /// unit. Absent when `pr_speed` is.
    pub pr_speed_metric_text: Option<String>,
    /// `pr_speed` as pace text per mile (per 100 yd for swimming).
    pub pr_speed_imperial_text: Option<String>,
    /// The record effort as a percent of the fitness held that day: power
    /// over eFTP for cycling, speed over critical speed for running and
    /// swimming. Absent when the effort is.
    /// Unit: percent.
    pub pr_share_percent: Option<f64>,
    /// The fitness `previous_value` and `current_value` are read from, oldest
    /// first, from the first of `recent_efforts` to the newest value, with a
    /// point at `pr_date` carrying `previous_value`.
    pub fitness_history: Vec<FfiSeriesPoint>,
}
