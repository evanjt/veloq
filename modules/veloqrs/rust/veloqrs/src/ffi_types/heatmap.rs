//! Heatmap Types.

/// Pre-computed daily activity intensity for the activity heatmap.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiHeatmapDay {
    /// Date string in YYYY-MM-DD format
    pub date: String,
    /// Bracket of the day's total moving time: 0 (none), 1 (up to 45 min),
    /// 2 (up to 1.5 h), 3 (up to 2.5 h), 4 (beyond)
    /// Unit: code.
    pub intensity: u8,
    /// Longest activity duration in seconds for this day
    /// Unit: second.
    pub max_duration: f64,
    /// Total moving time of the day's activities in seconds, the measure the
    /// intensity brackets.
    /// Unit: second.
    pub total_duration: f64,
    /// Number of activities on this day
    /// Unit: count.
    pub activity_count: u32,
}
