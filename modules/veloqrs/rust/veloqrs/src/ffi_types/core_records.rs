//! Core Types.

use serde::{Deserialize, Serialize};
use tracematch::{Bounds, GpsPoint};

/// Extension track for expanding section bounds.
/// Contains the representative activity's full GPS track with section start/end indices.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionExtensionTrack {
    /// The representative activity the track is from, which a save names.
    pub activity_id: String,
    /// Delta+varint encoded coordinates of the full representative activity track
    #[serde(with = "crate::remote::bytes")]
    pub encoded_track: Vec<u8>,
    /// Index in the track where the current section starts
    pub section_start_idx: u32,
    /// Index in the track where the current section ends
    pub section_end_idx: u32,
}

/// Where a detection run stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiDetectionStatus {
    Idle,
    Running,
    Complete,
    Error,
}

/// A followed detection run and where it stands.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFollowedRun {
    /// The run followed, to hand back on the next poll. 0 when none is bound.
    pub run: f64,
    pub status: FfiDetectionStatus,
}

/// Section detection progress info.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDetectionProgress {
    /// Current phase, such as "loading", "analyzing" or "saving".
    pub phase: String,
    /// Number of items completed in current phase
    pub completed: u32,
    /// Total items in current phase
    pub total: u32,
    /// Phase-weighted overall percent (0–100)
    pub percent: u32,
}

/// A ride a section edit took out of the section: its library name and its
/// start as seconds since the epoch.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDepartedRide {
    pub activity_id: String,
    pub name: String,
    /// Unit: epoch_second.
    pub date: f64,
}

/// A merge's result: the section kept and the rides that left it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMergeOutcome {
    pub section_id: String,
    pub departed: Vec<FfiDepartedRide>,
}

/// An activity's chart series as they cross the bridge: no JSON, no per-value
/// objects. Every series but `latlng` is its samples as little-endian 64-bit
/// floats, read through a `Float64Array`, and a gap is NaN. `latlng` is the
/// engine's one track encoding, unframed. A series the activity does not have
/// is an empty buffer. All the series share one index space, so sample `i` of
/// one is sample `i` of every other.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityStreams {
    #[serde(with = "crate::remote::bytes")]
    pub latlng: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub time: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub altitude: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub heartrate: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub watts: Vec<u8>,
    /// Cadence in the sport's cadence unit, so steps a minute on foot.
    #[serde(with = "crate::remote::bytes")]
    pub cadence: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub velocity_smooth: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub distance: Vec<u8>,
    /// Grade in per cent, worked out from `altitude` over distance.
    #[serde(with = "crate::remote::bytes")]
    pub grade_smooth: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub temp: Vec<u8>,
    /// Air temperature at the activity, in degrees Celsius.
    #[serde(with = "crate::remote::bytes")]
    pub weather_temp: Vec<u8>,
    /// Feels-like temperature at the activity, in degrees Celsius.
    #[serde(with = "crate::remote::bytes")]
    pub feels_like: Vec<u8>,
    /// Wind speed in metres per second.
    #[serde(with = "crate::remote::bytes")]
    pub wind_speed: Vec<u8>,
    /// Wind gust in metres per second.
    #[serde(with = "crate::remote::bytes")]
    pub wind_gust: Vec<u8>,
    /// Wind direction in degrees.
    #[serde(with = "crate::remote::bytes")]
    pub wind_deg: Vec<u8>,
    /// W' balance in joules remaining.
    #[serde(with = "crate::remote::bytes")]
    pub wbal: Vec<u8>,
    /// Grade-adjusted pace in minutes per kilometre. Empty unless the elevation
    /// upstream worked it out from is the recorded one.
    #[serde(with = "crate::remote::bytes")]
    pub gap: Vec<u8>,
    /// An outdoor activity recorded no elevation, so it has no elevation,
    /// grade or adjusted pace series and the screen says why.
    pub no_elevation: bool,
    /// The activity's elevation is held back until its recorded series is
    /// fetched, so the screen says it is coming and not that none exists.
    pub elevation_owed: bool,
}

/// Lightweight map signature for rendering activity traces on the map.
/// Contains simplified GPS points (max ~100 via Douglas-Peucker) as encoded coords.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMapSignature {
    pub activity_id: String,
    /// Delta+varint encoded coordinates (simplified, max ~100 points)
    #[serde(with = "crate::remote::bytes")]
    pub encoded_coords: Vec<u8>,
    /// Unit: degree.
    pub center_lat: f64,
    /// Unit: degree.
    pub center_lng: f64,
}

/// Where a ride stands against the route it follows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiFollowStatus {
    /// No fix has yet come within the joining distance of the route.
    NotJoined,
    OnRoute,
    OffRoute,
}

/// The direction a ride runs a route in, decided once enough of it is ridden.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiFollowDirection {
    Undecided,
    Forward,
    Reverse,
}

/// One fix placed on a followed route.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteFollow {
    /// Metres from the route's start to the matched point.
    pub along_m: f64,
    /// Metres to the route's end, or to its start once the ride is decided reverse.
    pub remaining_m: f64,
    /// Metres from the fix to the matched point.
    pub cross_track_m: f64,
    /// Bearing of the route at the matched point in the ride's direction, degrees from north.
    pub route_bearing_deg: f64,
    /// Bearing from the fix to the matched point, degrees from north.
    pub bearing_to_route_deg: f64,
    pub status: FfiFollowStatus,
    pub direction: FfiFollowDirection,
    /// The first turn ahead in the ride's direction; `None` until the ride is on the
    /// route with its direction decided, and while it is off the route.
    pub next_turn: Option<crate::persistence::routes::follower::NextTurn>,
}

/// The activities whose tracks pass under a point on the map, grouped by route.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivitiesUnderPoint {
    /// Every activity that passes under the point, before the cap.
    /// Unit: count.
    pub total: u32,
    /// The cap left some of them out of `groups`.
    pub truncated: bool,
    /// The most traces the map draws for one group under the point, so the
    /// sheet can say how many of a group are drawn. Zero when nothing is under
    /// the point.
    /// Unit: count.
    pub trace_cap: u32,
    /// One group per route the activities belong to, the biggest first, then
    /// the group of activities in no route.
    pub groups: Vec<FfiUnderPointGroup>,
    /// Every activity the groups list, each once, newest first, without the
    /// grouping. A shared activity is listed here once, where the groups list
    /// it under both.
    pub activities: Vec<FfiUnderPointActivity>,
}

/// What an under-point group collects the activities of.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiUnderPointKind {
    /// The activities of one route.
    Route,
    /// The activities that ride one section.
    Section,
    /// The activities in no route.
    NoRoute,
}

/// The activities under a point that belong to one route or one section, or
/// to no route.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiUnderPointGroup {
    /// What the group collects.
    pub kind: FfiUnderPointKind,
    /// The route or the section, `None` for the activities in no route.
    pub id: Option<String>,
    /// The name the athlete gave the route or the section.
    pub name: Option<String>,
    /// The number an unnamed route is shown under.
    /// Unit: count.
    pub number: Option<u32>,
    /// How many activities of this group pass under the point, before the cap.
    /// Unit: count.
    pub count: u32,
    /// The sports of a route's attempts, or the section's sport. Empty for the activities in no
    /// route.
    pub sport_types: Vec<String>,
    /// The route's representative's length, or the section's, in metres. Zero for no route.
    /// Unit: metre.
    pub distance_m: f64,
    /// A route's counted attempts, a section's visit count. Zero for no route.
    /// Unit: count.
    pub passes: u32,
    /// Moving time in seconds of the fastest counted attempt.
    /// Unit: second.
    pub best_time: Option<u32>,
    /// Unix seconds of the latest counted attempt.
    /// Unit: epoch_second.
    pub last_date: Option<f64>,
    /// The group's activities that fit under the cap, newest first.
    pub activities: Vec<FfiUnderPointActivity>,
}

/// One activity under the point.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiUnderPointActivity {
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// Unix seconds.
    /// Unit: epoch_second.
    pub date: f64,
    /// Metres.
    /// Unit: metre.
    pub distance: f64,
    /// Moving time in seconds.
    /// Unit: second.
    pub duration: u32,
    /// How close the track comes to the point, in metres.
    /// Unit: metre.
    pub nearest_m: f64,
}

/// Distance range selected for the map in the current unit system.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
pub enum MapDistanceBand {
    #[default]
    All,
    XShort,
    Short,
    Medium,
    Long,
}

/// What the map keeps: a time window, sport families and sport types, a
/// distance band and free ranges of distance and moving time, and a name
/// search. An unset field keeps everything. Ranges are inclusive at both
/// ends, as the feed's are; a band's upper bound is exclusive.
#[derive(
    Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
#[serde(rename_all = "camelCase", default)]
pub struct FfiMapFilter {
    /// Inclusive start time in epoch seconds. None reaches the oldest.
    /// Unit: epoch_second.
    pub oldest_ts: Option<f64>,
    /// Inclusive start time in epoch seconds. None reaches the newest.
    /// Unit: epoch_second.
    pub newest_ts: Option<f64>,
    /// An empty list keeps every sport; otherwise any listed family keeps it.
    pub sport_families: Vec<crate::FfiSportFamily>,
    /// An empty list keeps every sport; otherwise only these sport types.
    pub sport_types: Vec<String>,
    pub distance_band: MapDistanceBand,
    /// Whether the distance band is read in kilometres rather than miles.
    pub is_metric: bool,
    /// Inclusive lower bound on distance. None is unbounded.
    /// Unit: metre.
    pub min_distance: Option<f64>,
    /// Inclusive upper bound on distance. None is unbounded.
    /// Unit: metre.
    pub max_distance: Option<f64>,
    /// Inclusive lower bound on moving time. None is unbounded.
    /// Unit: second.
    pub min_moving_time: Option<f64>,
    /// Inclusive upper bound on moving time. None is unbounded.
    /// Unit: second.
    pub max_moving_time: Option<f64>,
    /// Inclusive lower bound on climb, as the feed reads it. None is
    /// unbounded; an activity with no climb fails any bound.
    /// Unit: metre.
    pub min_climb: Option<f64>,
    /// Inclusive upper bound on climb. None is unbounded.
    /// Unit: metre.
    pub max_climb: Option<f64>,
    /// Inclusive lower bound on climb per kilometre. None is unbounded. An
    /// activity under 1 km has none and fails any bound.
    /// Unit: metre_per_kilometre.
    pub min_climb_per_km: Option<f64>,
    /// Inclusive upper bound on climb per kilometre. None is unbounded.
    /// Unit: metre_per_kilometre.
    pub max_climb_per_km: Option<f64>,
    /// Matched against the activity's name, ignoring case and accents. Empty
    /// keeps every name.
    pub name_needle: String,
}

impl FfiMapFilter {
    /// A filter that keeps every activity between two times, in epoch seconds.
    pub fn window(oldest: i64, newest: i64) -> Self {
        Self {
            oldest_ts: Some(oldest as f64),
            newest_ts: Some(newest as f64),
            ..Self::default()
        }
    }
}

// The matcher's track point and bounding box cross the boundary as they are.
// The field lists repeat the matcher's, and the macro reads every field, so a
// field added there fails this build until it is declared here.
/// A track point, elevation in metres when the source recorded one.
#[uniffi::remote(Record)]
#[uniffi(name = "FfiGpsPoint")]
pub struct GpsPoint {
    pub latitude: f64,
    pub longitude: f64,
    pub elevation: Option<f64>,
}

/// A bounding box in degrees.
#[uniffi::remote(Record)]
#[uniffi(name = "FfiBounds")]
pub struct Bounds {
    /// Unit: degree.
    pub min_lat: f64,
    /// Unit: degree.
    pub max_lat: f64,
    /// Unit: degree.
    pub min_lng: f64,
    /// Unit: degree.
    pub max_lng: f64,
}

/// Activity metrics for FFI
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityMetrics {
    pub activity_id: String,
    pub name: String,
    /// Unix timestamp (seconds since epoch)
    /// Unit: epoch_second.
    pub date: f64,
    /// Distance in meters
    /// Unit: metre.
    pub distance: f64,
    /// Moving time in seconds
    /// Unit: second.
    pub moving_time: u32,
    /// Elapsed time in seconds
    /// Unit: second.
    pub elapsed_time: u32,
    /// Total elevation gain in meters
    /// Unit: metre.
    pub elevation_gain: f64,
    /// Average heart rate (optional)
    /// Unit: beat_per_minute.
    pub avg_hr: Option<u16>,
    /// Average power in watts (optional)
    /// Unit: watt.
    pub avg_power: Option<u16>,
    /// Sport type (e.g., "Ride", "Run")
    pub sport_type: String,
    /// Training load / TSS (optional)
    /// Unit: tss.
    pub training_load: Option<f64>,
    /// FTP used for this activity (optional)
    /// Unit: watt.
    pub ftp: Option<u16>,
}

impl From<crate::ActivityMetrics> for FfiActivityMetrics {
    fn from(m: crate::ActivityMetrics) -> Self {
        Self {
            activity_id: m.activity_id,
            name: m.name,
            date: m.date as f64,
            distance: m.distance,
            moving_time: m.moving_time,
            elapsed_time: m.elapsed_time,
            elevation_gain: m.elevation_gain,
            avg_hr: m.avg_hr,
            avg_power: m.avg_power,
            sport_type: m.sport_type,
            training_load: m.training_load,
            ftp: m.ftp,
        }
    }
}

impl From<FfiActivityMetrics> for crate::ActivityMetrics {
    fn from(m: FfiActivityMetrics) -> Self {
        Self {
            activity_id: m.activity_id,
            name: m.name,
            date: crate::ffi_types::int_from_wire(m.date),
            distance: m.distance,
            moving_time: m.moving_time,
            elapsed_time: m.elapsed_time,
            elevation_gain: m.elevation_gain,
            avg_hr: m.avg_hr,
            avg_power: m.avg_power,
            sport_type: m.sport_type,
            training_load: m.training_load,
            ftp: m.ftp,
            power_zone_times: None,
            hr_zone_times: None,
        }
    }
}
