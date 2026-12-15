//! What the detection methods are asked and answer: route matching on or off,
//! its strictness, and the detection and grouping previews.

use super::*;

/// What `detection.setEnabled` is asked: whether route matching is on.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionEnabledAsk {
    pub enabled: bool,
}

/// The two numbers route grouping is matched by, as the phone's grouping
/// preview sets them: how much of a route has to match, in percent, and how
/// far apart the two ends may be, in metres.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrictness {
    /// Unit: percent.
    pub min_match_pct: f64,
    /// Unit: metre.
    pub endpoint_threshold: f64,
}

/// What `detection.settings` answers: the switch, the match strictness and the
/// section config, each as the engine reads it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionSettings {
    pub enabled: bool,
    pub strictness: FfiLinkStrictness,
    pub section_config: crate::FfiSectionConfig,
}

/// What `detection.previewAreas` is asked: how many riding areas to rank.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewAreasAsk {
    /// Unit: count.
    pub limit: u32,
}

/// What `detection.previewAreas` answers: the ranked riding areas, most visited first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewAreas {
    pub areas: Vec<crate::persistence::sections::preview::PreviewCentre>,
}

/// What `detection.previewCurrent` is asked: a point inside the riding area.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewPointAsk {
    /// Unit: degree.
    pub lat: f64,
    /// Unit: degree.
    pub lng: f64,
}

/// One section of a preview, with its line packed as `geo.section`'s `packed` form packs it.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewSection {
    pub id: String,
    /// The live section this one was paired with, when it was paired.
    pub live_id: Option<String>,
    /// "unchanged" | "changed" | "new" | "gone"
    pub status: String,
    pub name: Option<String>,
    /// The line as one integer array, capped to [`PREVIEW_LINE_POINTS`] points.
    /// Unit: varies.
    pub packed_line: Vec<i32>,
    /// Unit: count.
    pub visits: u32,
    /// Unit: metre.
    pub distance_m: f64,
    /// Unit: metre.
    pub elevation_gain_m: Option<f64>,
    /// Unit: percent.
    pub avg_grade_percent: Option<f64>,
    pub pinned: bool,
}

/// What `detection.previewCurrent` answers: the live catalogue of the area, none when no activity
/// covers the point.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewCurrent {
    pub sections: Option<Vec<FfiLinkDetectionPreviewSection>>,
}

/// What `detection.previewStart` is asked: the point, and the five numbers the run overlays on
/// the live section config. Nothing is stored.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewStartAsk {
    /// Unit: degree.
    pub lat: f64,
    /// Unit: degree.
    pub lng: f64,
    pub config: crate::FfiSectionConfig,
}

/// What `detection.previewStart` answers: the start's verdict as a word, and when a failed
/// component may be asked again.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewStarted {
    /// "started" | "busy" | "held" | "notReady" | "notConfigured" | "notOwed" | "failed" | "offline"
    pub outcome: String,
    /// Unit: epoch_millisecond.
    pub retry_at_ms: Option<f64>,
    /// What holds detection, when the outcome is "held" and the engine can name it.
    pub hold: Option<crate::FfiDetectionHold>,
}

/// What `detection.previewProgress` answers: where the run stands.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewProgress {
    /// "idle" | "running" | "complete" | "cancelled" | "failed" | "refused"
    pub state: String,
    pub phase: String,
    /// Unit: count.
    pub completed: u32,
    /// Unit: count.
    pub total: u32,
    /// Unit: percent.
    pub percent: u32,
}

/// How a proposed catalogue compares with the live one.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewCounts {
    /// Unit: count.
    pub current: u32,
    /// Unit: count.
    pub proposed: u32,
    /// Unit: count.
    pub unchanged: u32,
    /// Unit: count.
    pub changed: u32,
    /// Unit: count.
    pub new: u32,
    /// Unit: count.
    pub gone: u32,
}

/// One finished preview run.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewPayload {
    pub pool: crate::FfiPreviewPool,
    /// Unit: millisecond.
    pub elapsed_ms: f64,
    pub config: crate::FfiSectionConfig,
    pub counts: FfiLinkDetectionPreviewCounts,
    pub sections: Vec<FfiLinkDetectionPreviewSection>,
}

/// What `detection.previewTake` answers: the run's payload the first time, none after.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewTaken {
    pub payload: Option<FfiLinkDetectionPreviewPayload>,
}

/// What `detection.previewCancel` answers: whether a run was there to be asked to stop.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewCancelled {
    pub cancelled: bool,
}

/// What `detection.groupingPreview` is asked: the strictness to group the library at.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGroupingPreviewAsk {
    pub strictness: FfiLinkStrictness,
}

/// What `detection.groupingPreview` answers: how the run ended and, when it grouped, the groups
/// and how today's routes spread over them.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGroupingPreview {
    /// "grouped" | "cancelled" | "refused"
    pub outcome: String,
    pub groups: Vec<crate::objects::preview::FfiRouteGroupPreview>,
    pub spreads: Vec<crate::persistence::route_grouping_preview::RouteSpread>,
}
