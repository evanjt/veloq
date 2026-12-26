//! Startup Batch Types.

use super::*;

/// GPS track for a single activity (for feed map previews).
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPreviewTrack {
    pub activity_id: String,
    /// Delta+varint encoded coordinates
    #[serde(with = "crate::remote::bytes")]
    pub encoded_coords: Vec<u8>,
}

/// The two things the feed paints on its first pass, in one call.
///
/// The insights record and the cached metric id list used to ride along here.
/// Neither reached the screen: the insights tab fetches its own copy when it
/// opens, and nothing ever read the id list.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStartupData {
    /// Summary card data (replaces getSummaryCardData)
    pub summary_card: FfiSummaryCardData,
    /// GPS tracks for initial visible activities (replaces N × getGpsTrack)
    pub preview_tracks: Vec<FfiPreviewTrack>,
    /// The card's sparklines, over the window the feed draws. `None` when the
    /// athlete has no wellness at all. Bundled here rather than fetched
    /// beside this read, which cost the feed a second call per wellness
    /// invalidation and every `activities` event causes one.
    pub sparklines: Option<FfiWellnessSparklines>,
    /// Whether the held credential's source answers the account search, so the
    /// feed offers it only where it can be answered.
    pub remote_search: bool,
    /// The stats an activity card draws along its primary row, in order, hidden
    /// ones included so the editor can offer them.
    pub feed_card_blocks: Vec<FfiLayoutBlock>,
    /// The period, in days, Best efforts should open on to show what is new,
    /// the same fact the Fitness read carries, so the summary card's trophy
    /// shines without a second call. Absent when nothing is new.
    pub new_best_efforts_days: Option<u32>,
}
