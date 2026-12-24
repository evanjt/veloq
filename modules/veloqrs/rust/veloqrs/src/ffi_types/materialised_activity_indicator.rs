//! Materialised Activity Indicator (from activity_indicators table).

/// Pre-computed PR or trend indicator for an activity.
/// Read from the `activity_indicators` table - no on-demand computation.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityIndicator {
    pub activity_id: String,
    /// "section_pr", "section_trend", "route_trend"
    pub indicator_type: String,
    /// section_id or route_id
    pub target_id: String,
    pub target_name: String,
    pub direction: String,
    /// Unit: second.
    pub lap_time: f64,
    /// -1=declining, 0=stable, 1=improving
    /// Unit: code.
    pub trend: i8,
    /// The chip text a feed row shows for this indicator, worded here once.
    pub label: String,
}

/// A section encounter: one (section, direction) pair for a given activity.
/// This is the canonical unit for displaying section data in the activity detail.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionEncounter {
    pub section_id: String,
    pub section_type: String,
    pub section_name: String,
    pub direction: String,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Where this activity's track first enters the section in this direction.
    /// Encounters come back ordered by it.
    /// Unit: index.
    pub start_index: u32,
    /// This activity's time on this section in this direction
    /// Unit: second.
    pub lap_time: f64,
    /// This activity's pace on this section in this direction
    /// Unit: metre_per_second.
    pub lap_pace: f64,
    /// `lap_pace` as pace text per kilometre (per 100 m for a swim), no unit.
    /// `None` for a sport read as a speed.
    pub lap_pace_metric_text: Option<String>,
    /// `lap_pace` as pace text per mile (per 100 yd for a swim).
    pub lap_pace_imperial_text: Option<String>,
    /// Whether this activity holds the PR for this (section, direction)
    pub is_pr: bool,
    /// `is_pr`, and this activity started no more than the recent record
    /// window before now. Never true when `is_pr` is false.
    pub is_recent_pr: bool,
    /// Whether this traversal meets the section's completion rule.
    pub is_complete: bool,
    /// Podium place, 1 to 3, among the other outings on this (section,
    /// direction); `None` for fourth and below, a fragment or a lone outing.
    /// `is_pr` is exactly `rank == Some(1)`.
    /// Unit: index.
    pub rank: Option<u32>,
    /// How many total traversals exist for this (section, direction)
    /// Unit: count.
    pub visit_count: u32,
    /// The fastest complete traversal of this section in this direction, over
    /// the same laps that give `rank`. `None` for a fragment with no history.
    /// Unit: second.
    pub best_time: Option<f64>,
    /// `best_time` over this section's length as pace text per kilometre (per
    /// 100 m for a swim), no unit. `None` for a sport read as a speed.
    pub best_pace_metric_text: Option<String>,
    /// `best_time` over this section's length as pace text per mile (per 100 yd
    /// for a swim).
    pub best_pace_imperial_text: Option<String>,
    /// Historical lap times for sparkline (chronological, all activities in this direction)
    /// Unit: second.
    pub history_times: Vec<f64>,
    /// The speed of each entry of `history_times` over this section's length,
    /// as pace text per kilometre (per 100 m for a swim), no unit. Empty for a
    /// sport read as a speed.
    pub history_pace_metric_texts: Vec<String>,
    /// The same speeds as pace text per mile (per 100 yd for a swim).
    pub history_pace_imperial_texts: Vec<String>,
    /// Activity IDs corresponding to history_times (for highlighting current activity)
    pub history_activity_ids: Vec<String>,
    /// Start of each activity in history_times, Unix seconds, so the sparkline
    /// can place each outing at its date
    /// Unit: epoch_second.
    pub history_dates: Vec<f64>,
}
