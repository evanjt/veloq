use super::*;

/// What `map.screen` is asked: the phone's map filters. The date window is in
/// epoch seconds, as the phone reads it; an empty `sportTypes` keeps every sport.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMapAsk {
    /// Unit: epoch_second.
    pub start_date: f64,
    /// Unit: epoch_second.
    pub end_date: f64,
    #[serde(default)]
    pub sport_types: Vec<String>,
    pub distance_band: crate::MapDistanceBand,
    #[serde(default)]
    pub is_metric: bool,
    #[serde(default)]
    pub name_needle: String,
    /// An empty list keeps every sport; otherwise any listed family keeps it.
    #[serde(default)]
    pub sport_families: Vec<crate::FfiSportFamily>,
    /// Inclusive lower bound on distance. None is unbounded.
    /// Unit: metre.
    #[serde(default)]
    pub min_distance: Option<f64>,
    /// Inclusive upper bound on distance. None is unbounded.
    /// Unit: metre.
    #[serde(default)]
    pub max_distance: Option<f64>,
    /// Inclusive lower bound on moving time. None is unbounded.
    /// Unit: second.
    #[serde(default)]
    pub min_moving_time: Option<f64>,
    /// Inclusive upper bound on moving time. None is unbounded.
    /// Unit: second.
    #[serde(default)]
    pub max_moving_time: Option<f64>,
}

macro_rules! map_ask_filter {
    ($ask:ty) => {
        impl $ask {
            /// The one filter the map reads through, as this ask states it.
            pub fn filter(&self) -> crate::FfiMapFilter {
                crate::FfiMapFilter {
                    oldest_ts: Some(self.start_date),
                    newest_ts: Some(self.end_date),
                    sport_families: self.sport_families.clone(),
                    sport_types: self.sport_types.clone(),
                    distance_band: self.distance_band,
                    is_metric: self.is_metric,
                    min_distance: self.min_distance,
                    max_distance: self.max_distance,
                    min_moving_time: self.min_moving_time,
                    max_moving_time: self.max_moving_time,
                    name_needle: self.name_needle.clone(),
                    ..Default::default()
                }
            }
        }
    };
}
map_ask_filter!(FfiLinkMapAsk);
map_ask_filter!(FfiLinkGeoTracksAsk);

/// What `geo.tracks` is asked: the map's filters, as `map.screen` takes them, and how
/// many of the newest activities to draw.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoTracksAsk {
    /// Unit: epoch_second.
    pub start_date: f64,
    /// Unit: epoch_second.
    pub end_date: f64,
    #[serde(default)]
    pub sport_types: Vec<String>,
    pub distance_band: crate::MapDistanceBand,
    #[serde(default)]
    pub is_metric: bool,
    #[serde(default)]
    pub name_needle: String,
    /// An empty list keeps every sport; otherwise any listed family keeps it.
    #[serde(default)]
    pub sport_families: Vec<crate::FfiSportFamily>,
    /// Inclusive lower bound on distance. None is unbounded.
    /// Unit: metre.
    #[serde(default)]
    pub min_distance: Option<f64>,
    /// Inclusive upper bound on distance. None is unbounded.
    /// Unit: metre.
    #[serde(default)]
    pub max_distance: Option<f64>,
    /// Inclusive lower bound on moving time. None is unbounded.
    /// Unit: second.
    #[serde(default)]
    pub min_moving_time: Option<f64>,
    /// Inclusive upper bound on moving time. None is unbounded.
    /// Unit: second.
    #[serde(default)]
    pub max_moving_time: Option<f64>,
    /// The most lines to draw, the newest first. The engine draws no more than
    /// its own ceiling whatever this says.
    /// Unit: count.
    pub limit: u32,
}

/// What `geo.tracks` answers: the filtered activities' lines as GeoJSON text, and how many
/// the filter kept against how many the text draws.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoTracks {
    /// A `FeatureCollection` of `LineString`s, each with `id`, `sport` and `date`.
    pub text: String,
    /// The activities the filter keeps, whether or not their lines are in `text`.
    /// Unit: count.
    pub count: u32,
    /// The lines in `text`: none when `count` is over the engine's ceiling.
    /// Unit: count.
    pub drawn: u32,
}

/// What `map.screen` answers: the phone's map read without its line layers,
/// and the revisions of the two layers the page fetches by URL, so a filter
/// change that leaves a layer alone refetches nothing.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMapScreen {
    pub screen: crate::FfiMapScreenData,
    /// Every activity the filters keep, which the page draws its own marks and list from.
    pub activities: Vec<crate::persistence::MapActivityComplete>,
    /// The route group generation the route-line layer is built from; `None`
    /// while there is no layer.
    /// Unit: identifier.
    pub route_generation: Option<f64>,
    /// The database state the section layer and the tracks layer are read in, so a
    /// copy of either is current while it holds; `None` when the read cannot
    /// vouch for one.
    /// Unit: identifier.
    pub section_stamp: Option<f64>,
}

/// One activity's FIT file, with the export privacy trim applied.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityFit {
    /// `ready`, `noRows` when the library holds no samples for the activity,
    /// `noTimes` when its track has no stored times yet, `trimmedAway` when the trim
    /// leaves too little of its track, or `noOriginal` when the original was asked for
    /// and the activity keeps none.
    pub outcome: String,
    /// The file to save, set when the outcome is `ready`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<crate::persistence::export::FitCourseFile>,
}

/// One activity's GPX file, with the export privacy trim applied.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityGpx {
    /// `ready`, `noTrack` when the activity has no stored track, or `trimmedAway`
    /// when the trim leaves too little of it to be a track.
    pub outcome: String,
    /// The file to save, set when the outcome is `ready`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<crate::persistence::export::GpxFile>,
}

/// One route's or section's GPX file, with the export privacy trim applied. `file` is null when
/// the line has no finite point or the trim leaves too little of it to be a track.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGpxFile {
    pub file: Option<crate::persistence::export::GpxFile>,
}

/// One route's or section's FIT course, with the export privacy trim applied. `file` is null when
/// the trim leaves too little of the line to be a course.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFitFile {
    pub file: Option<crate::persistence::export::FitCourseFile>,
}

/// A GeoJSON `FeatureCollection` as its text.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoText {
    pub text: String,
    /// The line as one integer array, when the ask was `packed`: then `text` is empty. See
    /// [`pack_line`](crate::persistence::codec::pack_line) for the layout.
    #[serde(skip_serializing_if = "Option::is_none")]
    /// Unit: varies.
    pub packed_line: Option<Vec<i32>>,
}

/// What `geo.route`, `geo.routeLatest` and `geo.routeAttempts` are asked: one route group.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoGroupAsk {
    pub group_id: String,
}

/// What `geo.section` and `geo.sectionPasses` are asked: one section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoSectionAsk {
    pub section_id: String,
}

/// What `geo.section` is asked: one section, and how its line comes back. With neither field the
/// reply is the GeoJSON it has always been.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoSectionLineAsk {
    pub section_id: String,
    /// Cap the line to at most this many points, first and last kept. Absent or zero keeps it
    /// whole.
    #[serde(default)]
    /// Unit: count.
    pub max_points: u32,
    /// Answer the line as `packedLine`, one integer array, in place of GeoJSON text.
    #[serde(default)]
    pub packed: bool,
}

/// What `nearby.places` is asked: the point and sport, the kinds of place wanted, the route
/// followed, and how each line comes back.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNearbyAsk {
    /// Unit: degree.
    pub latitude: f64,
    /// Unit: degree.
    pub longitude: f64,
    pub sport: String,
    /// The kinds of place to list, so the limit counts only these. Absent or empty lists both.
    #[serde(default)]
    pub kinds: Vec<crate::persistence::nearby_routes::NearbyKind>,
    #[serde(default)]
    pub followed_route_id: Option<String>,
    /// Cap each line to at most this many points. Absent or zero keeps the read's default.
    #[serde(default)]
    /// Unit: count.
    pub max_points: u32,
    /// Carry each line as `packedLine` in place of `encodedCoords`.
    #[serde(default)]
    pub packed: bool,
}

/// The routes and sections near a point, nearest first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNearbyPlaces {
    pub places: Vec<crate::persistence::nearby_routes::NearbyPlace>,
}

/// What `nearby.fit` is asked: the planned entry by its owner and key, the point, the ground
/// wanted, and how each line comes back.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFitAsk {
    pub owner: crate::persistence::calendar::FfiPlanOwner,
    /// The entry's key under its owner.
    pub key: String,
    /// Unit: degree.
    pub latitude: f64,
    /// Unit: degree.
    pub longitude: f64,
    pub terrain: crate::persistence::screens::fitting_places::FfiFitTerrain,
    /// Cap each line to at most this many points. Absent or zero keeps the read's default.
    #[serde(default)]
    /// Unit: count.
    pub max_points: u32,
    /// Carry each line as `packedLine` in place of `encodedCoords`.
    #[serde(default)]
    pub packed: bool,
}

/// The places that suit a planned session, best fit first, each with why it fits.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNearbyFit {
    /// Where the list was looked for: always the asked point here.
    pub anchor: crate::persistence::screens::fitting_places::FfiFitAnchor,
    pub places: Vec<crate::persistence::screens::fitting_places::FfiFittingPlace>,
}

/// What `geo.sectionVersion` is asked: one stored geometry version of one section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoSectionVersionAsk {
    pub section_id: String,
    /// A version number from `section.history`'s geometry versions.
    /// Unit: identifier.
    pub version: f64,
}

/// What `heatmap.tile` is asked: one tile and the base map it is painted for.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapTileAsk {
    /// Unit: index.
    pub z: u32,
    /// Unit: index.
    pub x: u32,
    /// Unit: index.
    pub y: u32,
    /// `light`, `dark` or `satellite`.
    pub base: String,
}

/// What `heatmap.tile` answers: the PNG, or `None` for a tile with no heat or
/// one the pass has not drawn yet.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapTile {
    #[serde(with = "crate::remote::bytes::option")]
    pub png: Option<Vec<u8>>,
}

/// What `heatmap.progress` answers: the tiles the pass has drawn of the tiles
/// it owes, both 0 while no pass runs.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapProgress {
    /// Unit: count.
    pub processed: u32,
    /// Unit: count.
    pub total: u32,
}

/// What `heatmap.underPoint` is asked: the point clicked and the whole zoom
/// the page's camera is at.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapUnderPointAsk {
    /// Unit: degree.
    pub latitude: f64,
    /// Unit: degree.
    pub longitude: f64,
    /// Unit: index.
    pub zoom: u32,
}
