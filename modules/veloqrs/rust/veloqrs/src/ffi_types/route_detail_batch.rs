//! Route Detail Batch Types.

use super::*;

/// Everything the route detail screen paints with that one sport and one
/// range do not change. It carries this route and nothing of any other, so it
/// stays the same size as the library grows; the attempt times come from the
/// route detail performance read.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteDetailData {
    /// Total activities held by the engine
    /// Unit: count.
    pub activity_count: u32,
    /// The route itself, or `None` when the ID is unknown. Its `custom_name`
    /// is the name it is shown under.
    pub group: Option<FfiRouteGroup>,
    /// The representative activity's distance in meters, the figure the routes
    /// list shows and sorts on. Zero when the route is unknown.
    /// Unit: metre.
    pub distance_meters: f64,
    /// The representative activity's elevation gain in meters, the climbing
    /// the route hero shows beside its distance. Zero when the route is
    /// unknown.
    /// Unit: metre.
    pub elevation_gain_meters: f64,
    /// Representative activity's polyline, delta+varint encoded
    #[serde(with = "crate::remote::bytes")]
    pub encoded_representative: Vec<u8>,
    /// Attempts the user excluded from this route, each named and dated the
    /// way an included attempt is
    pub excluded_attempts: Vec<FfiExcludedAttempt>,
    /// Simplified GPS signatures for the route's activities
    pub map_signatures: Vec<FfiMapSignature>,
    /// The route's activities whose time streams still have to be fetched
    /// before the delta curves can draw them
    pub missing_time_stream_ids: Vec<String>,
    /// The screen's blocks in the order the athlete's layout draws them,
    /// hidden ones included.
    pub blocks: Vec<FfiLayoutBlock>,
    /// Whether a regional orthophoto covers any of this ground, so the map
    /// choosing between imagery and the basemap knows the imagery is sharp
    /// there. None when the ground has no bounds or no imagery providers are
    /// registered.
    pub imagery_sharp: Option<bool>,
}
