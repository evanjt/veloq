//! What the engine holds per activity and per route group for the map and the lists.

use super::*;

#[derive(Debug, Clone)]
pub struct ActivityMetadata {
    pub id: String,
    pub sport_type: String,
    pub bounds: Bounds,
    /// Where the ride began, from the signature's own stored start point.
    ///
    /// The map draws a marker per activity and wants the start, not the middle
    /// of the bounding box. Holding it here is what lets the map screen answer
    /// with it: the page used to place every marker on its bounds centre, then
    /// move all of them once the signatures finished loading, which is two
    /// uploads and two cluster indexes per mount. `None` for an activity with
    /// no signature yet, where the bounds centre is still the best guess.
    pub start_point: Option<(f64, f64)>,
}

/// Bounds wrapper for R-tree spatial indexing.
#[derive(Debug, Clone)]
pub struct ActivityBoundsEntry {
    pub activity_id: String,
    pub bounds: Bounds,
}

impl RTreeObject for ActivityBoundsEntry {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        AABB::from_corners(
            [self.bounds.min_lng, self.bounds.min_lat],
            [self.bounds.max_lng, self.bounds.max_lat],
        )
    }
}

/// Lightweight group metadata for list views.
/// Used to avoid loading full group data with activity ID arrays when only summary info is needed.

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
pub struct GroupSummary {
    /// Unique group ID
    pub group_id: String,
    /// Representative activity ID
    pub representative_id: String,
    /// Number of activities in this group
    pub activity_count: u32,
    /// Custom name (user-defined, None if not set)
    pub custom_name: Option<String>,
    /// Bounding box for map display
    pub bounds: Option<crate::Bounds>,
    /// All sport types present in this group's activities
    pub sport_types: Vec<String>,
    /// The representative activity's distance in metres, 0 when it has no
    /// metrics row. The routes list shows the same figure.
    pub distance_meters: f64,
}

/// Complete activity data for map display.
/// Contains both spatial bounds and metadata for filtering and display.

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct MapActivityComplete {
    /// Activity ID
    pub activity_id: String,
    /// Sport type ("Run", "Ride", etc.)
    pub sport_type: String,
    /// Whether the sport is recorded in a simulated world, so its track is not
    /// where the athlete rides.
    pub is_virtual: bool,
    /// Bounding box for map display
    #[serde(with = "crate::remote::bounds")]
    pub bounds: crate::Bounds,
    /// Where the ride began, for the marker. `None` leaves the caller the
    /// bounds centre, which is where every marker used to start out before the
    /// signatures finished loading and moved it.
    /// Unit: degree.
    pub start_lat: Option<f64>,
    /// Unit: degree.
    pub start_lng: Option<f64>,
    /// Start date as Unix timestamp (seconds since epoch)
    /// Unit: epoch_second.
    pub date: f64,
    /// Activity name
    pub name: String,
    /// Total distance in meters
    /// Unit: metre.
    pub distance: f64,
    /// Total duration in seconds (moving time)
    /// Unit: second.
    pub duration: u32,
}
