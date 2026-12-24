//! Section types.
//!
//! The shapes a section crosses the crate in. Everything that reads or writes
//! one lives in `persistence::sections`, which is the single tree for storage,
//! detection, identity, editing and history.
//! Sections are stored in a single table with a `section_type` discriminator (auto vs custom).

pub(crate) mod track_index;

use serde::{Deserialize, Serialize};
use tracematch::GpsPoint;

/// Section type discriminator.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SectionType {
    Auto,
    Custom,
}

impl SectionType {
    pub fn as_str(&self) -> &'static str {
        match self {
            SectionType::Auto => "auto",
            SectionType::Custom => "custom",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "auto" => Some(SectionType::Auto),
            "custom" => Some(SectionType::Custom),
            _ => None,
        }
    }
}

/// A section (auto-detected or custom).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub section_type: SectionType,
    pub name: Option<String>,
    /// The label detection stored, which only a detect that partitions by
    /// sport reads. Nothing shows or filters a section by it: `sport_types`
    /// is what a section is to every reader.
    pub sport_type: String,
    pub polyline: Vec<GpsPoint>,
    pub distance_meters: f64,

    /// The activity used as reference for the polyline.
    pub representative_activity_id: Option<String>,
    /// The slice of the representative activity's stream the line was drawn
    /// from; None when the line is a consensus or was never anchored.
    #[serde(default)]
    pub representative_range: Option<(u32, u32)>,
    /// Whether the line reads that slice backwards.
    #[serde(default)]
    pub representative_reversed: bool,

    /// Activity IDs that match this section.
    pub activity_ids: Vec<String>,

    /// Number of times this section has been visited.
    pub visit_count: u32,

    // Auto-specific metadata (None for custom sections)
    pub confidence: Option<f64>,
    pub observation_count: Option<u32>,
    pub average_spread: Option<f64>,
    pub point_density: Option<Vec<u32>>,
    pub scale: Option<String>,

    pub is_user_defined: bool,

    /// How well the reference trace aligns with the consensus polyline (0.0-1.0)
    pub stability: Option<f64>,
    /// Elevation gain (m) over the representative slice; None when unknown
    pub elevation_gain_m: Option<f64>,
    /// Net grade (%) over the representative slice; None when unknown
    pub avg_grade_percent: Option<f64>,
    pub elevation_loss_m: Option<f64>,
    /// Steepest grade (%) held over 300 m of the slice.
    pub max_grade_percent: Option<f64>,
    /// Chord over arc, 0..1.
    pub straightness: Option<f64>,
    /// climb, descent, rolling, flat or loop; None when nothing says.
    pub klass: Option<String>,
    pub is_lift: bool,
    /// Interestingness percentile across the catalogue, 0..1.
    pub rank_score: Option<f64>,
    /// Interestingness percentile within the section's sport, 0..1.
    pub sport_rank_score: Option<f64>,
    /// Number of times this section has been recalibrated
    pub version: Option<u32>,
    /// ISO timestamp of last recalibration
    pub updated_at: Option<String>,

    pub created_at: String,

    // Route associations
    pub route_ids: Option<Vec<String>>,

    // Custom-specific fields (None for auto sections)
    pub source_activity_id: Option<String>,
    pub start_index: Option<u32>,
    pub end_index: Option<u32>,

    // Visibility state
    /// Whether the user has disabled (hidden) this section.
    pub disabled: bool,
    /// If this auto section is superseded by a custom section, stores its ID.
    pub superseded_by: Option<String>,
    /// Every sport whose included outings have taken the section, sorted.
    pub sport_types: Vec<String>,
}

/// Result of cheap per-activity section indexing (post-ingest).
#[derive(Debug, Default, Clone)]
pub struct IndexActivitySummary {
    pub matched_sections: u32,
    pub inserted_portions: u32,
    pub regroup_scheduled: bool,
    pub indicators_recomputed: bool,
}

/// Result of attaching a stored batch to the catalogue (two-tier ingest).
#[derive(Debug, Default, Clone)]
pub struct BatchAttachSummary {
    /// Activities that matched at least one existing section.
    pub attached_activities: u32,
    pub inserted_portions: u32,
    pub regroup_scheduled: bool,
    pub indicators_recomputed: bool,
}

/// Parameters for creating a new section.
#[derive(Debug, Clone)]
pub struct CreateSectionParams {
    pub sport_type: String,
    pub polyline: Vec<GpsPoint>,
    pub distance_meters: f64,
    pub name: Option<String>,
    /// If provided, creates a custom section. Otherwise creates auto section.
    pub source_activity_id: Option<String>,
    pub start_index: Option<u32>,
    pub end_index: Option<u32>,
}

/// Vertical below this reads as noise on a slice, not as terrain.
const MIN_SHOWN_ELEVATION_M: f64 = 10.0;

/// The vertical a section row prints, and whether it is the loss: the loss for
/// a descent and the gain for a climb (each falling back to the other side),
/// otherwise the larger side. The floor applies to the chosen side, so a flat
/// line has no figure rather than its other side's. The climb bound and the
/// row read this one choice.
pub fn shown_elevation(
    gain: Option<f64>,
    loss: Option<f64>,
    klass: Option<&str>,
) -> Option<(f64, bool)> {
    let side = |metres: Option<f64>| metres.filter(|m| m.is_finite() && *m > 0.0);
    let (gain, loss) = (side(gain), side(loss));
    let gain = gain.map(|metres| (metres, false));
    let loss = loss.map(|metres| (metres, true));
    let chosen = match (klass, gain, loss) {
        (Some("descent"), gain, loss) => loss.or(gain),
        (Some("climb"), gain, loss) => gain.or(loss),
        (_, Some(gain), Some(loss)) => Some(if loss.0 > gain.0 { loss } else { gain }),
        (_, gain, loss) => gain.or(loss),
    };
    chosen.filter(|(metres, _)| *metres >= MIN_SHOWN_ELEVATION_M)
}

/// Lightweight section summary without polyline data.
/// Unified type used by both the persistence layer and sections CRUD.
#[derive(Debug, Clone, Default, Serialize, Deserialize, uniffi::Record)]
pub struct SectionSummary {
    /// Unique section ID
    pub id: String,
    /// Section type: "auto" or "custom"
    pub section_type: String,
    /// Custom name (user-defined, None if not set)
    pub name: Option<String>,
    /// Section length in meters
    pub distance_meters: f64,
    /// Traversals: one per pass, so ten laps count ten. Never below
    /// `activity_count`.
    pub visit_count: u32,
    /// Outings: distinct activities traversing this section.
    pub activity_count: u32,
    /// Activity that provides the representative polyline
    pub representative_activity_id: Option<String>,
    /// Confidence score (0.0-1.0)
    pub confidence: f64,
    /// Detection scale (e.g., "neighborhood", "city")
    pub scale: Option<String>,
    /// Bounding box for map display
    pub bounds: Option<crate::Bounds>,
    /// Elevation gain (m) over the representative slice; None when unknown
    pub elevation_gain_m: Option<f64>,
    /// Net grade (%) over the representative slice; None when unknown
    pub avg_grade_percent: Option<f64>,
    pub elevation_loss_m: Option<f64>,
    /// Steepest grade (%) held over 300 m of the slice.
    pub max_grade_percent: Option<f64>,
    /// climb, descent, rolling, flat or loop; None when nothing says.
    pub klass: Option<String>,
    pub is_lift: bool,
    /// Interestingness percentile across the catalogue, 0..1.
    pub rank_score: Option<f64>,
    /// Interestingness percentile within the section's sport, 0..1.
    pub sport_rank_score: Option<f64>,
    /// ISO timestamp when section was created
    pub created_at: String,
    /// Every sport whose included outings have taken the section, sorted. A
    /// section has no sport of its own.
    pub sport_types: Vec<String>,
    /// Whether the user has accepted/pinned this section.
    pub is_user_defined: bool,
    /// Whether the user has disabled (hidden) this section.
    pub disabled: bool,
    /// If superseded by a custom section, stores its ID.
    pub superseded_by: Option<String>,
}

/// An activity's laps on a section before an edit took its rows, for an
/// activity with some laps excluded and some included. Both lists are
/// `start_index` values; the included ones are kept so the spacing the laps
/// had is known when the excluded ones are matched onto the rebuilt rows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "LapCarryRepr")]
pub(crate) struct LapCarry {
    pub(crate) excluded: Vec<u32>,
    pub(crate) included: Vec<u32>,
}

/// A hold written before the included laps were kept is the excluded starts
/// alone.
#[derive(Deserialize)]
#[serde(untagged)]
enum LapCarryRepr {
    Current {
        excluded: Vec<u32>,
        included: Vec<u32>,
    },
    ExcludedOnly(Vec<u32>),
}

impl From<LapCarryRepr> for LapCarry {
    fn from(repr: LapCarryRepr) -> Self {
        match repr {
            LapCarryRepr::Current { excluded, included } => Self { excluded, included },
            LapCarryRepr::ExcludedOnly(excluded) => Self {
                excluded,
                included: Vec::new(),
            },
        }
    }
}

/// Match carried lap exclusions onto rebuilt junction rows by nearest
/// `start_index`. Pairs are taken greedily in order of increasing distance,
/// one rebuilt row per carried index, and a pairing further than half the
/// smallest gap between adjacent laps, before the edit or after it, is
/// refused rather than guessed. When the capture held an included lap and
/// every rebuilt row would end up excluded, nothing carries: a per-lap
/// exclusion never leaves the activity fully excluded.
/// All inputs are `start_index` values in ascending order.
pub(crate) fn assign_carried_exclusions(carried: &LapCarry, rebuilt: &[u32]) -> Vec<u32> {
    let mut landed: Vec<u32> = carried_lap_targets(carried, rebuilt)
        .into_iter()
        .flatten()
        .collect();
    landed.sort_unstable();
    landed
}

/// Where each carried exclusion lands, in the order `carried.excluded` holds
/// them: the rebuilt row it is matched to, or `None` when it waits. The rules
/// are those of [`assign_carried_exclusions`], which is this without the
/// per-lap answer. A restore places one exclusion row at a time, so it asks
/// for the whole list and takes the entry its own lap holds.
pub(crate) fn carried_lap_targets(carried: &LapCarry, rebuilt: &[u32]) -> Vec<Option<u32>> {
    let mut targets = vec![None; carried.excluded.len()];
    if carried.excluded.is_empty() || rebuilt.is_empty() {
        return targets;
    }
    let mut before: Vec<u32> = carried
        .excluded
        .iter()
        .chain(&carried.included)
        .copied()
        .collect();
    before.sort_unstable();
    before.dedup();
    let cap = [before.as_slice(), rebuilt]
        .iter()
        .flat_map(|rows| rows.windows(2).map(|w| w[1].saturating_sub(w[0])))
        .min()
        .map(|gap| gap / 2)
        .unwrap_or(u32::MAX);
    let included = &carried.included;
    let excluded = &carried.excluded[..];
    let mut pairs: Vec<(u32, usize, usize)> = Vec::new();
    for (ci, c) in excluded.iter().enumerate() {
        for (ri, r) in rebuilt.iter().enumerate() {
            let distance = c.abs_diff(*r);
            if distance <= cap {
                pairs.push((distance, ci, ri));
            }
        }
    }
    pairs.sort_unstable();
    let mut carried_taken = vec![false; excluded.len()];
    let mut rebuilt_taken = vec![false; rebuilt.len()];
    let mut matched = 0usize;
    for (_, ci, ri) in pairs {
        if carried_taken[ci] || rebuilt_taken[ri] {
            continue;
        }
        carried_taken[ci] = true;
        rebuilt_taken[ri] = true;
        targets[ci] = Some(rebuilt[ri]);
        matched += 1;
    }
    if !included.is_empty() && matched == rebuilt.len() {
        return vec![None; excluded.len()];
    }
    targets
}

#[cfg(test)]
mod shown_elevation_tests {
    use super::shown_elevation;

    #[test]
    fn says_nothing_when_the_section_carries_no_elevation() {
        assert_eq!(shown_elevation(None, None, None), None);
    }

    #[test]
    fn says_nothing_when_both_sides_sit_under_the_floor() {
        assert_eq!(shown_elevation(Some(4.0), Some(6.0), Some("flat")), None);
    }

    #[test]
    fn reports_the_gain_on_a_climb() {
        assert_eq!(
            shown_elevation(Some(420.0), Some(15.0), Some("climb")),
            Some((420.0, false))
        );
    }

    #[test]
    fn reports_the_loss_on_a_descent() {
        assert_eq!(
            shown_elevation(Some(12.0), Some(640.0), Some("descent")),
            Some((640.0, true))
        );
    }

    #[test]
    fn falls_back_to_the_gain_when_a_descent_has_no_loss() {
        assert_eq!(
            shown_elevation(Some(55.0), None, Some("descent")),
            Some((55.0, false))
        );
    }

    #[test]
    fn takes_the_larger_side_when_nothing_classed_the_line() {
        assert_eq!(
            shown_elevation(Some(30.0), Some(210.0), None),
            Some((210.0, true))
        );
    }

    #[test]
    fn holds_the_chosen_side_to_the_floor_rather_than_swapping_to_the_other() {
        assert_eq!(shown_elevation(Some(3.0), Some(400.0), Some("climb")), None);
    }

    #[test]
    fn gives_the_same_answer_on_a_second_call() {
        assert_eq!(
            shown_elevation(Some(12.0), Some(640.0), Some("descent")),
            shown_elevation(Some(12.0), Some(640.0), Some("descent"))
        );
    }
}

#[cfg(test)]
mod carry_tests {
    use super::{LapCarry, assign_carried_exclusions};

    fn carry(excluded: &[u32], included: &[u32]) -> LapCarry {
        LapCarry {
            excluded: excluded.to_vec(),
            included: included.to_vec(),
        }
    }

    #[test]
    fn an_unchanged_recut_keeps_every_lap() {
        assert_eq!(
            assign_carried_exclusions(&carry(&[100, 500], &[900]), &[0, 100, 500, 900]),
            vec![100, 500]
        );
    }

    #[test]
    fn a_uniform_shift_carries() {
        assert_eq!(
            assign_carried_exclusions(&carry(&[100, 500], &[0, 900]), &[8, 108, 508, 908]),
            vec![108, 508]
        );
    }

    #[test]
    fn an_added_lap_does_not_steal_the_exclusion() {
        assert_eq!(
            assign_carried_exclusions(&carry(&[500], &[0]), &[0, 250, 500, 750]),
            vec![500]
        );
    }

    #[test]
    fn a_removed_lap_drops_its_exclusion() {
        assert_eq!(
            assign_carried_exclusions(&carry(&[100, 500], &[900]), &[100, 900]),
            vec![100]
        );
    }

    #[test]
    fn a_hold_written_with_excluded_starts_alone_still_reads() {
        let held: LapCarry = serde_json::from_str("[100,500]").unwrap();
        assert_eq!(held, carry(&[100, 500], &[]));
    }
}
