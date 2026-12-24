//! Route Types.

use serde::{Deserialize, Serialize};
use tracematch::Bounds;

/// Route group for FFI
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteGroup {
    pub group_id: String,
    pub representative_id: String,
    pub activity_ids: Vec<String>,
    #[serde(default, with = "crate::remote::bounds::option")]
    pub bounds: Option<Bounds>,
    pub custom_name: Option<String>,
    /// Unit: second.
    #[serde(default)]
    pub best_time: Option<f64>,
    /// Unit: second.
    #[serde(default)]
    pub avg_time: Option<f64>,
    /// Unit: metre_per_second.
    #[serde(default)]
    pub best_pace: Option<f64>,
    #[serde(default)]
    pub best_activity_id: Option<String>,
    /// Whether the athlete picked the representative, rather than the grouping.
    /// A conversion from the group alone holds no choice, so the screen reads
    /// set it from the route's row.
    #[serde(default)]
    pub representative_chosen: bool,
}

impl From<tracematch::RouteGroup> for FfiRouteGroup {
    fn from(g: tracematch::RouteGroup) -> Self {
        Self {
            group_id: g.group_id,
            representative_id: g.representative_id,
            activity_ids: g.activity_ids,
            bounds: g.bounds,
            custom_name: g.custom_name,
            best_time: g.best_time,
            avg_time: g.avg_time,
            best_pace: g.best_pace,
            best_activity_id: g.best_activity_id,
            representative_chosen: false,
        }
    }
}
