//! Muscle Exercise Detail Types.

use super::*;

/// Exercise summary for a specific muscle group within a date range.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseSummary {
    /// Human-readable exercise name
    pub exercise_name: String,
    /// FIT exercise category ID (pass back for drill-down query)
    /// Unit: identifier.
    pub exercise_category: u16,
    /// The exercise's name within its category (pass back with the category); absent when the
    /// sets were recorded with none.
    /// Unit: identifier.
    pub exercise_name_id: Option<u16>,
    /// Sets credited to this muscle across all activities
    /// Unit: count.
    pub total_sets: f64,
    /// Reps credited to this muscle
    /// Unit: count.
    pub total_reps: f64,
    /// Total volume load in kg (weight × reps)
    /// Unit: kilogram.
    pub volume_kg: f64,
    /// Number of distinct activities containing this exercise
    /// Unit: count.
    pub activity_count: u32,
    /// True if the muscle is a primary target for at least one occurrence
    pub is_primary: bool,
}

/// Combined payload for batched activity-list highlights: pre-computed
/// section indicators (PRs + trends) and route highlights for the same
/// activity IDs, and the strength cards among them, delivered in a single FFI
/// round-trip.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityHighlightsBundle {
    pub indicators: Vec<FfiActivityIndicator>,
    pub route_highlights: Vec<FfiActivityRouteHighlight>,
    /// Tile coverage against earlier activities, for the activities with any.
    pub new_ground: Vec<FfiActivityNewGround>,
    /// One row per strength activity among the ids, with what its card paints.
    pub strength_cards: Vec<FfiStrengthCardSummary>,
    /// One row per activity among the ids that has a section indicator, each
    /// section counted once by its best standing.
    pub section_counts: Vec<FfiActivitySectionCounts>,
}

/// An activity's sections counted by card. A section crossed both ways is one,
/// held at its best standing, so `prs + faster + slower <= sections`.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivitySectionCounts {
    pub activity_id: String,
    /// Sections with a PR or trend indicator.
    /// Unit: count.
    pub sections: u32,
    /// Unit: count.
    pub prs: u32,
    /// True when a counted PR is recent: its holder started inside the recent
    /// window, by the one rule in `persistence/records.rs`.
    pub has_recent_pr: bool,
    /// Sections whose best standing is a faster trend, not a PR.
    /// Unit: count.
    pub faster: u32,
    /// Sections whose best standing is a slower trend.
    /// Unit: count.
    pub slower: u32,
}

/// How much of an activity's ground no earlier activity had covered, counted
/// in z17 tiles. It is coverage of a fixed grid, not metres of new road.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityNewGround {
    pub activity_id: String,
    /// `new_tiles` over `tiles`, from 0 to 1.
    /// Unit: ratio.
    pub fraction: f64,
    /// Tiles the activity touches.
    /// Unit: count.
    pub tiles: u32,
    /// Tiles no earlier activity touched.
    /// Unit: count.
    pub new_tiles: u32,
}
