//! Route Highlight Types.

/// Lightweight route highlight for an activity: was this a PR on the route?
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityRouteHighlight {
    pub activity_id: String,
    pub route_id: String,
    pub route_name: String,
    /// True when this activity's duration is the best across all route attempts
    pub is_pr: bool,
    /// `is_pr`, and this activity started no more than the recent record
    /// window before now. Never true when `is_pr` is false.
    pub is_recent_pr: bool,
    /// -1=slower, 0=neutral, 1=faster, by the route insights' rule: the
    /// median of this attempt and the two before it against the median of
    /// the three before those.
    /// Unit: code.
    pub trend: i8,
    /// The change between those two medians, recent minus previous, so
    /// negative when `trend` is faster. None when `trend` is 0.
    /// Unit: second.
    pub trend_seconds: Option<f64>,
    /// How much quicker this activity's moving time is than the median of the
    /// three counted attempts before it, in this sport and direction. None
    /// unless it is quicker by at least the trend deadband and a second, so
    /// "faster than usual" is only ever said of a time that was faster.
    /// Unit: second.
    pub usual_gap_seconds: Option<f64>,
    /// How much slower this activity's moving time is than that same usual.
    /// None unless it is slower by at least the trend deadband and a second,
    /// so "slower than usual" is only ever said of a time that was slower.
    /// Unit: second.
    pub usual_loss_seconds: Option<f64>,
    /// Seconds between this activity's moving time and the route PR's moving
    /// time. Negative = ahead of PR, positive = behind PR. None when there is
    /// no PR comparison available (e.g. first attempt).
    /// Unit: second.
    pub time_delta_seconds: Option<i32>,
    /// When is_pr: seconds faster than the previous best attempt. None when
    /// this is the only timed attempt, when times tie, or when not a PR.
    /// Unit: second.
    pub pr_improvement_seconds: Option<u32>,
    /// The chip text a feed row shows for this highlight, worded here once.
    pub label: String,
}

/// The chip under a feed row for a route: its name, with PR for a record.
pub fn route_chip_label(route_name: &str, is_pr: bool) -> String {
    if is_pr {
        format!("{route_name} PR")
    } else {
        route_name.to_string()
    }
}

/// The chip under a feed row for an indicator: a section record reads PR, any
/// other kind reads an arrow from the trend sign. The stored kind is a
/// database key and is never shown.
pub fn indicator_chip_label(indicator_type: &str, target_name: &str, trend: i8) -> String {
    if indicator_type == "section_pr" {
        return format!("{target_name} PR");
    }
    match trend.signum() {
        1 => format!("{target_name} ↑"),
        -1 => format!("{target_name} ↓"),
        _ => target_name.to_string(),
    }
}
