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
    /// How many changes the route's history lists by name: every row but the
    /// quiet ones and the upgrade's baseline.
    /// Unit: count.
    pub history_count: u32,
    /// When the history began for a route that stood before the record did:
    /// the time of its baseline row. `None` when its whole life is recorded.
    pub recorded_since: Option<String>,
    /// How the route left, when the ID names no route and its history holds
    /// its departure.
    pub retirement: Option<FfiRouteRetirement>,
}

/// How a route left the catalogue, read from its history.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteRetirement {
    /// merged or dissolved
    pub kind: String,
    pub at: String,
    /// The live route that took its activities, following later merges to
    /// the live end. `None` for a dissolve, or a chain that ends in no route.
    pub into: Option<String>,
    /// The name `into` is shown under.
    pub into_name: Option<String>,
}

/// An activity a route history row names, with the name it is shown under
/// when the library still holds it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteHistoryActivity {
    pub id: String,
    pub name: Option<String>,
}

/// Another route a history row names: its name as the row stored it, else as
/// it is shown now, and whether it still stands.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteLink {
    pub id: String,
    pub name: Option<String>,
    pub available: bool,
}

/// One line of a route's history: a told change, or a run of quiet ones
/// folded into one.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteHistoryEvent {
    /// The row's id; for a folded run, its oldest row's.
    /// Unit: identifier.
    pub id: f64,
    pub at: String,
    /// formed, joined, left, merged, absorbed, split, dissolved or
    /// reference_moved.
    pub kind: String,
    /// How many quiet changes this line stands for, zero for a told one.
    /// Unit: count.
    pub quiet_count: u32,
    /// Unit: count.
    pub count_before: Option<u32>,
    /// Unit: count.
    pub count_after: Option<u32>,
    pub activities_in: Vec<FfiRouteHistoryActivity>,
    pub activities_out: Vec<FfiRouteHistoryActivity>,
    /// The other routes the change names.
    pub routes: Vec<FfiRouteLink>,
    /// The activity the route's line is drawn from after the change.
    pub reference_after: Option<FfiRouteHistoryActivity>,
    /// The reference's distance before the change.
    /// Unit: metre.
    pub length_before: Option<f64>,
    /// Unit: metre.
    pub length_after: Option<f64>,
    /// The route's typed name before and after.
    pub name_before: Option<String>,
    pub name_after: Option<String>,
}

/// A page of a route's history, newest first.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteHistoryPage {
    pub events: Vec<FfiRouteHistoryEvent>,
    /// The `before` that reads the next page, `None` once the history ends.
    /// Unit: identifier.
    pub next_before: Option<f64>,
}

/// A route change that names an activity, as the activity's Route tab shows it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityRouteChange {
    pub route_id: String,
    /// The route's name now, else the name its history row stored.
    pub route_name: Option<String>,
    /// Whether the route still stands and can be opened.
    pub available: bool,
    /// The live route that took the ground of a route that is gone.
    pub survivor: Option<FfiRouteLink>,
    /// How the row names the activity: joined, left or reference.
    pub relation: String,
    /// The match the activity holds on the route now, when it holds one.
    /// Unit: percent.
    pub match_percentage: Option<f64>,
    /// The activity the route's line was drawn from before the change.
    pub reference_before: Option<FfiRouteHistoryActivity>,
    pub event: FfiRouteHistoryEvent,
}
