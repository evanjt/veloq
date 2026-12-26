//! Map Screen Batch Types.

use super::*;

/// Everything the map tab paints with in one call.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMapScreenData {
    /// Total activities held by the engine, before the date and sport filters
    /// Unit: count.
    pub activity_count: u32,
    /// Sport types with at least one activity
    pub available_sport_types: Vec<String>,
    /// Mapped activities by display group in the date window before filters
    pub category_counts: Vec<FfiMapCategoryCount>,
    /// How many activities inside the requested window pass the sport, distance
    /// band and name filters.
    /// Unit: count.
    pub kept_count: u32,
    /// The box around every kept activity, for fit all; `None` while none is kept.
    #[serde(with = "crate::remote::bounds::option")]
    pub kept_bounds: Option<crate::Bounds>,
    /// The newest kept activities, at most `MAP_RESULT_LIMIT`: the list a name
    /// search shows. One activity beyond them is read by its id.
    pub results: Vec<crate::persistence::MapActivityComplete>,
    /// Routes the map can draw: groups of at least two activities with a
    /// stored line. Zero while the route-line layer is stale.
    /// Unit: count.
    pub route_count: u32,
    /// The pre-built route lines, present only when the read asked for them
    /// and the layer is current
    pub route_lines: Option<FfiRouteLineLayer>,
    /// Visible sections, regardless of whether the overlay was requested
    /// Unit: count.
    pub section_count: u32,
    /// The section overlay, present only while the layer is requested
    pub sections: Option<FfiMapSectionLayer>,
    /// Why the map draws no activity, from the date window's own counts.
    /// `None` while the filters keep one.
    pub empty_reason: Option<FfiMapEmptyReason>,
    /// The window's activities with no stored track that pass the same sport,
    /// distance and name filters as the kept set, so the two together are
    /// every activity in the period the filters keep.
    pub unmapped: FfiMapUnmapped,
    /// Names the activities the filters keep in the heatmap's tile source,
    /// so a filter draws its own heat. `None` while the filter keeps every
    /// activity the heatmap draws: the whole library's tiles are the answer.
    /// Two filters keeping the same activities share a token.
    pub heatmap_token: Option<String>,
    /// The key the page asks `veloq-geo/activity-marks/<key>` under for the
    /// marks of the kept set, one point per activity at its start. A read that
    /// keeps what the last one kept answers the same key.
    pub marks_key: String,
    /// Where the map opens over the kept set; `None` while there are none.
    pub opening_frame: Option<FfiMapOpeningFrame>,
}

/// Where the Map tab's camera opens: the bounds of the densest cluster of the
/// activities a read keeps, rather than of all of them, so a library spread
/// over two continents does not open on the ocean between them.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMapOpeningFrame {
    /// Unit: degree.
    pub south: f64,
    /// Unit: degree.
    pub west: f64,
    /// Unit: degree.
    pub north: f64,
    /// Unit: degree.
    pub east: f64,
    /// The centre of the bounds, the latitude half.
    /// Unit: degree.
    pub centre_lat: f64,
    /// The centre of the bounds, the longitude half.
    /// Unit: degree.
    pub centre_lng: f64,
    /// The bounds fit only below zoom 3, so the camera jumps to the centre at
    /// `cluster_zoom` rather than fitting them.
    pub world_spanning: bool,
    /// The zoom the bounds fit at, held to 5 through 9: the web map's zoom
    /// level, which doubles the scale at each step.
    /// Unit: index.
    pub cluster_zoom: f64,
}

/// The library's sections and routes alone, the two layers a detail map draws
/// under its subject. Each is the layer `FfiMapScreenData` carries, stamped the
/// same way.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMapContextLayers {
    /// The section overlay, its sections absent when the caller held its stamp
    pub sections: Option<FfiMapSectionLayer>,
    /// The route lines, absent while the layer is stale and its lines absent
    /// when the caller held its stamp
    pub routes: Option<FfiRouteLineLayer>,
}

/// The activities a map read keeps but cannot draw, by why.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMapUnmapped {
    /// No track is owed: no GPS upstream, a track refused for good, or one the
    /// download gave up on, as `FfiMapEmptyReason::NoGps` reads it.
    /// Unit: count.
    pub without_gps: u32,
    /// A track is upstream and the GPS download has still to fetch it.
    /// Unit: count.
    pub downloading: u32,
}

/// An activity whose track the engine has given up on: it failed the limit of
/// settled runs at the upstream version the census still names.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGivenUpTrack {
    pub activity_id: String,
    /// The name in the stored body, empty when none is stored.
    pub name: String,
    /// The start on the athlete's wall clock, as the census holds it.
    pub start_date_local: String,
}

/// The activities whose track the engine has given up on, newest first.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGivenUpTracks {
    pub tracks: Vec<FfiGivenUpTrack>,
}

/// Why the map draws no activity, so the tab names its cause rather than
/// showing a bare basemap.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiMapEmptyReason {
    /// The library holds no activity at all and nothing is filling it, so no
    /// period, filter or GPS cause applies.
    LibraryEmpty,
    /// No activity falls inside the date window.
    NoActivities,
    /// The window holds tracks and the sport, distance or name filters leave
    /// none of them. `mapped` is the window's tracks before those filters.
    Filtered { mapped: u32 },
    /// The window's activities have no stored track yet, and `pending` of them
    /// have one upstream that the GPS download has still to fetch.
    TracksPending { activities: u32, pending: u32 },
    /// The window's activities have no track and none is owed: trainer, pool
    /// or strength sessions, or tracks the download gave up on.
    NoGps { activities: u32 },
}

/// The route-line layer the map draws, with the generation it was built from
/// so the front end can keep what it decoded while the generation is unchanged.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteLineLayer {
    /// The route group generation the lines were built from. Declared as a
    /// double, which holds every generation a library reaches exactly.
    /// Unit: identifier.
    pub generation: f64,
    /// The database state the layer was read in, which the caller passes back
    /// to say it still holds these lines. `None` when the read could not vouch
    /// for one.
    /// Unit: identifier.
    pub stamp: Option<f64>,
    /// The lines, absent when the caller passed back this layer's `stamp`:
    /// nothing has committed since, so the lines and names it holds are these.
    pub routes: Option<Vec<FfiRouteLine>>,
}

/// The section overlay the map draws, stamped so a filter change that re-reads
/// the map does not ship a catalogue the caller already holds.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMapSectionLayer {
    /// The database state the overlay was read in, passed back to say the
    /// caller still holds it. `None` when the read could not vouch for one.
    /// Unit: identifier.
    pub stamp: Option<f64>,
    /// The sections, absent when the caller passed back this layer's `stamp`.
    pub sections: Option<Vec<FfiMapSection>>,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteLine {
    pub route_id: String,
    /// The number the route is shown under, absent until one is minted
    /// Unit: identifier.
    pub route_number: Option<u32>,
    /// The name the route is shown under, read when the map is, so a rename
    /// shows without the layer being rebuilt
    pub name: String,
    /// The activities in the route
    /// Unit: count.
    pub activity_count: u32,
    /// The representative's distance in metres, the figure the route list
    /// shows, read when the map is
    /// Unit: metre.
    pub distance_meters: f64,
    /// The representative's signature in `codec::encode_polyline` form
    #[serde(with = "crate::remote::bytes")]
    pub polyline: Vec<u8>,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMapCategoryCount {
    pub family: FfiSportFamily,
    /// Unit: count.
    pub count: u32,
}
