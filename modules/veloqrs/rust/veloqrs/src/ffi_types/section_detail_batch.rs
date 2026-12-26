//! Section Detail Batch Types.

use super::*;
use serde::{Deserialize, Serialize};

/// How a section left the catalogue, for the page that can no longer show it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionRetirement {
    /// dissolved, merged or superseded
    pub kind: String,
    pub at: String,
    /// The live section that took its ground, following the chain to its end
    pub into: Option<String>,
    /// Display name of `into`, when it has one
    pub into_name: Option<String>,
    /// The version a restore rolls it back to, `None` when no state can recreate it
    pub restorable_version: Option<crate::WholeNumber>,
}

/// An activity row in the section detail read.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionActivityRow {
    pub activity_id: String,
    pub name: String,
    pub sport_type: String,
    /// Unix seconds, as stored by the engine.
    /// Unit: epoch_second.
    pub start_time: f64,
    /// Unit: metre.
    pub distance: f64,
    /// Unit: second.
    pub moving_time: u32,
    /// Metres per second; zero when moving time is zero.
    /// Unit: metre_per_second.
    pub average_speed: f64,
}

/// An attempt the athlete left out of a route, with what names it in a list.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExcludedAttempt {
    pub activity_id: String,
    pub name: String,
    /// Unix seconds, as stored by the engine.
    /// Unit: epoch_second.
    pub date: f64,
    /// Unit: second.
    pub moving_time: u32,
}

/// The section detail reads that do not depend on time streams.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionDetailData {
    /// Total activities held by the engine
    /// Unit: count.
    pub activity_count: u32,
    /// The section itself, or `None` when the ID is unknown
    pub section: Option<FfiSection>,
    /// How the section left the catalogue, when the ID has no row and the
    /// ledger holds its departure
    pub retirement: Option<FfiSectionRetirement>,
    /// Sections this one could merge with
    pub merge_candidates: Vec<FfiMergeCandidate>,
    /// Activities the user excluded from this section
    pub excluded_activity_ids: Vec<String>,
    /// Whether the original bounds can still be restored
    pub has_original_bounds: bool,
    /// Display rows for every activity on the section
    pub activity_rows: Vec<FfiSectionActivityRow>,
    /// Simplified GPS signatures for scrub-time trace display
    pub map_signatures: Vec<FfiMapSignature>,
    /// Activities whose time streams still have to be fetched
    pub missing_time_stream_ids: Vec<String>,
    /// How many rows the section's history card lists: every ledger row but
    /// the kept archived states. The rows come from `get_history`.
    /// Unit: count.
    pub history_count: u32,
    /// Every stored geometry version, with the pinned one flagged
    pub geometry_versions: Vec<FfiSectionGeometryVersion>,
    /// The pinned version, or `None` when the section follows the newest cut
    /// Unit: identifier.
    pub pinned_version: Option<f64>,
    /// The section card's blocks in the order the athlete's layout draws them,
    /// hidden ones included.
    pub blocks: Vec<FfiLayoutBlock>,
    /// Whether a regional orthophoto covers any of this ground, so the map
    /// choosing between imagery and the basemap knows the imagery is sharp
    /// there. None when the ground has no bounds or no imagery providers are
    /// registered.
    pub imagery_sharp: Option<bool>,
    /// Why the line starts where it does, from the record the last detect kept
    /// for that end. `None` for a section with no record there: a named, pinned
    /// or hand-made one, and any whose cut no detect has explained yet.
    pub start_reason: Option<FfiChangeReason>,
    /// Why the line stops where it does, as `start_reason` reads.
    pub end_reason: Option<FfiChangeReason>,
    /// What the section's line is waiting on: a redraw its pin holds back, or
    /// a change still being confirmed. Held rows first, empty when nothing is.
    pub waiting: Vec<FfiSectionWaiting>,
}

/// One change a section's line is waiting on.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionWaiting {
    /// `held_redraw`: the pin keeps the line the detector would redraw.
    /// `held_ground`: the pin keeps a new section off ground it claims.
    /// `pending_recut`: a re-cut waits for its confirmations.
    /// `pending_removal`: a removal waits for its confirmations.
    pub kind: String,
    /// The length the line would take; `None` for a removal.
    /// Unit: metre.
    pub length_meters: Option<f64>,
    /// The line's length as it stands.
    /// Unit: metre.
    pub current_length_meters: f64,
    /// Which end the change moves: `start`, `end` or `both`; `None` when
    /// neither end moves far, or for a removal.
    pub ends: Option<String>,
    /// Confirmations counted so far; `None` for a held row, which no count
    /// releases. One confirmation can stand for several activities.
    /// Unit: count.
    pub confirmations: Option<u32>,
    /// Confirmations the change needs before it applies.
    /// Unit: count.
    pub needed: Option<u32>,
    /// When the change was first seen.
    /// Unit: epoch_second.
    pub first_seen_at: f64,
}

/// The purpose preset in force and how the athlete's layouts stand against it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPurposeState {
    /// One of `lean`, `racer`, `endurance`, `commuter`, `strength`, `pool_and_track`, `data`.
    pub purpose: String,
    /// True when the athlete chose none and the engine inferred it from the library.
    pub inferred: bool,
    /// True when a screen's stored layout differs from the preset.
    pub custom: bool,
}

/// One block of a screen, in the order the athlete's layout draws it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLayoutBlock {
    /// The block's id, one of the screen's registry.
    pub id: String,
    /// Whether the screen draws it. A hidden block still lists, so an editor can show it again.
    pub shown: bool,
    /// An anchor is always shown and its toggle is not offered.
    pub anchor: bool,
    /// The sport families an Insights category's rows fall in, of those the library holds, in
    /// the engine's family order. Each says whether the category keeps the family. Empty for a
    /// category with no sport and for every other screen.
    pub sport_families: Vec<FfiSportFamilyChoice>,
}

/// A sport family a category's rows fall in, and whether the category keeps it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportFamilyChoice {
    pub family: crate::FfiSportFamily,
    pub on: bool,
}

/// One block as the athlete arranged it, to be stored for a screen.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLayoutChoice {
    pub id: String,
    pub shown: bool,
}

/// How many traversals of a section one sport made over the chosen range.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionSportCount {
    pub sport_type: String,
    /// Laps the chart would plot under this sport, not activities.
    /// Unit: count.
    pub count: u32,
}

/// One attempt a map sheet previews under a page's head figures.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPreviewEffort {
    pub activity_id: String,
    pub activity_name: String,
    /// Unit: second.
    pub time_seconds: f64,
}

/// The best and the latest attempt a map sheet previews, from the read that
/// serves the page itself.
#[derive(Debug, Clone, Default, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPagePreview {
    /// The faster of the two directions' bests.
    pub best: Option<FfiPreviewEffort>,
    /// The attempt with the newest date.
    pub latest: Option<FfiPreviewEffort>,
}

/// A section where an activity holds the record, with its time there.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPreviewRecord {
    pub section_name: String,
    /// Unit: second.
    pub time_seconds: f64,
}

/// What a map sheet previews of an activity's page: the sections where it
/// holds the record.
#[derive(Debug, Clone, Default, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityPreview {
    pub records: Vec<FfiPreviewRecord>,
}

/// The section detail reads that need lap times, all for one sport and one
/// range, so no two figures on the screen disagree about which laps count.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionPerformanceData {
    /// The sport this answer is for: the one asked for, or with none asked
    /// on ground more than one sport has taken, the one with the most
    /// outings. `None` when no traversal has a known sport.
    pub sport_type: Option<String>,
    /// Laps per sport over the range, the pills' counts, most outings first.
    pub sport_counts: Vec<FfiSectionSportCount>,
    /// Year and month performance history over the whole record, or `None`
    /// with no records
    pub calendar_summary: Option<crate::CalendarSummary>,
    /// Per-activity performance records inside the range, with the bests and
    /// direction stats taken over them
    pub performances: crate::SectionPerformanceResult,
    /// Pre-computed chart payload for the range
    pub chart_data: FfiSectionChartData,
    /// The excluded traversals inside the range, as chart points, for the
    /// show-excluded view. Never counted, fitted or ranked.
    pub excluded_points: Vec<FfiSectionChartPoint>,
    /// Every activity's laps over the whole record, included and excluded,
    /// each flagged: the lap list, where an excluded lap keeps its undo.
    pub lap_records: Vec<crate::SectionPerformanceRecord>,
    /// True when the forward best shown is the forward record: the same lap
    /// as the best over the whole included history, and a strict beat of that
    /// history's second best. A ranged best that is not is only the best of
    /// the range.
    pub best_forward_is_record: bool,
    /// The same for the reverse best.
    pub best_reverse_is_record: bool,
    /// True when the forward best is the record and its holder started inside
    /// the recent window.
    pub best_forward_is_recent_record: bool,
    /// The same for the reverse best.
    pub best_reverse_is_recent_record: bool,
    /// The trend curve and band over the counted attempts of the range, for
    /// the scatter chart.
    pub trend_curves: FfiSectionTrendCurves,
    /// The histogram of those attempts' section times, per direction.
    pub histograms: FfiAttemptHistograms,
    /// Each recorded wellness variable's relationship to attempt speed over
    /// the counted attempts, per direction.
    pub correlations: Vec<FfiSectionCorrelation>,
    /// Complete pairs a variable needed before its correlation carries a
    /// figure: the floor every `TooFew` above fell short of.
    /// Unit: count.
    pub correlation_floor: u32,
    /// Each lap's time won or lost against the section's reference at every
    /// point along it, for the laps inside the range. `None` when neither
    /// direction holds a lap to compare with its reference.
    pub curves: Option<FfiSectionLapCurves>,
    /// True when this read left the curves owed rather than computing them:
    /// a detail screen's read serves them only once held, and
    /// `SectionManager::load_detail_performance` computes them off the JS
    /// thread.
    pub curves_pending: bool,
    /// Aerobic efficiency over the answered sport's counted efforts across the
    /// whole record, or `None` with fewer than three that carry heart rate.
    pub efficiency_trend: Option<FfiEfficiencyTrend>,
    /// The range each direction's scatter axis draws, with the points past it
    /// counted. Speed on a section, time on a route.
    pub scatter_focus: FfiScatterFocus,
    /// Each direction's record progression over the whole included history,
    /// whatever the range: the screen draws the steps inside the range and
    /// carries the level in from before it.
    pub record_progression: FfiRecordProgressions,
    /// The forward line under the card's stats, `None` with no counted
    /// forward attempt in the range.
    pub forward_line: Option<FfiDirectionLine>,
    /// The same for the reverse direction.
    pub reverse_line: Option<FfiDirectionLine>,
    /// What a map sheet previews of the page: its best and latest attempt.
    pub preview: FfiPagePreview,
    /// Each direction's five quickest counted efforts over the range, quickest
    /// first.
    pub best_efforts: FfiSectionBestEfforts,
    /// Each direction's improvement and record falls over the range.
    pub progress: FfiSectionProgress,
    /// Both directions' attempts on one grade-adjusted scale. `None` where
    /// `grade_adjusted_withheld` says why. No record, rank, gap, progress or
    /// correlation is taken from it.
    pub grade_adjusted: Option<FfiGradeAdjusted>,
    /// Why `grade_adjusted` is not offered, `None` when it is.
    pub grade_adjusted_withheld: Option<FfiGradeAdjustedWithheld>,
}

/// Why a read offers no grade-adjusted scale.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiGradeAdjustedWithheld {
    /// The answered sport is not a running one, or is not known.
    Sport,
    /// Fewer than three counted attempts over the range.
    TooFewAttempts,
    /// Every counted attempt over the range ran the same way.
    OneDirection,
    /// The line holds no elevation that was recorded on the ground.
    NoElevation,
    /// Too little of the line holds an elevation.
    LowCoverage,
    /// The line is steeper than the cost of running is known for.
    TooSteep,
}

/// The counted attempts of both directions at the speed on the flat that costs
/// the same energy: each attempt's own speed times its direction's factor,
/// which comes from the line's recorded elevation alone.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGradeAdjusted {
    /// What a forward attempt's speed is multiplied by.
    /// Unit: ratio.
    pub forward_factor: f64,
    /// What a reverse attempt's speed is multiplied by.
    /// Unit: ratio.
    pub reverse_factor: f64,
    /// One for each chart point the adjusted scatter draws, in the points'
    /// order. An excluded attempt has none.
    pub attempts: Vec<FfiGradeAdjustedAttempt>,
    /// The trend and band over both directions together, on speed for a
    /// section and time for a route. `None` below the attempts a trend needs.
    pub trend: Option<Vec<FfiTrendBandPoint>>,
    /// Both directions' adjusted times in one set of bins.
    pub histogram: FfiAttemptHistogram,
    /// The one range the adjusted scatter axis draws.
    pub focus: FfiFocusRange,
}

/// One attempt on the grade-adjusted scale.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGradeAdjustedAttempt {
    /// Joins the figure to its chart point, which keeps the real one.
    pub lap_id: String,
    /// Unit: metre_per_second.
    pub speed: f64,
    /// `speed` as pace text.
    pub speed_pace: Option<FfiPaceText>,
    /// The attempt's time divided by its direction's factor. `None` on a
    /// section, whose scatter plots speed.
    /// Unit: second.
    pub time_secs: Option<u32>,
    /// Which side of `focus` the attempt lies past.
    pub off_scale: FfiOffScale,
}

/// One of a direction's quickest counted efforts over a read's range.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionBestEffort {
    /// 1 for the quickest. Equal times rank the older effort first.
    /// Unit: count.
    pub rank: u32,
    pub activity_id: String,
    pub lap_id: String,
    pub activity_name: String,
    /// Unix seconds.
    /// Unit: epoch_second.
    pub activity_date: f64,
    /// Unit: second.
    pub time_secs: f64,
    /// Unit: metre_per_second.
    pub speed: f64,
    /// `speed` as pace text, for a sport read as a pace.
    pub pace_text: Option<FfiPaceText>,
    /// The lap's mean heart rate, `None` when the activity carried no stream.
    /// Unit: beat_per_minute.
    pub avg_hr: Option<f64>,
    /// The lap's mean power, `None` when the activity carried no stream.
    /// Unit: watt.
    pub avg_power: Option<f64>,
    /// This effort is the lap the direction's record stands on, judged over
    /// every included traversal.
    pub is_record: bool,
    /// `is_record`, and the lap's activity started no more than the recent
    /// record window before now. Never true when `is_record` is false.
    pub is_recent_record: bool,
    /// The lap's time was projected to a gate rather than timed on the ground.
    pub estimated: bool,
}

/// The quickest counted efforts per direction, at most five each, quickest
/// first. Empty in a direction with no counted effort in the range.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionBestEfforts {
    pub forward: Vec<FfiSectionBestEffort>,
    pub reverse: Vec<FfiSectionBestEffort>,
}

/// How a direction's counted efforts over a read's range have moved.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiEffortProgress {
    /// The counted efforts in this direction over the range, which the ranks
    /// run through.
    /// Unit: count.
    pub effort_count: u32,
    /// Signed fraction of the earlier time the athlete got faster by: +0.14 is
    /// 14% faster. Absent with fewer than three efforts or a nonpositive
    /// earlier time, never an invented zero. Read over every effort in the
    /// range, where the section ranking reads only those within its reach of
    /// the newest.
    /// Unit: ratio.
    pub improvement_change: Option<f64>,
    /// What `improvement_change` compares, absent when it is.
    pub improvement_basis: Option<FfiImprovementBasis>,
    /// The date of the oldest effort `improvement_change` compares, so the
    /// sentence can say how far back the range reached. Absent when the
    /// change is.
    /// Unit: epoch_second.
    pub improvement_since: Option<f64>,
    /// Times the direction's record fell inside the range: each lap that beat
    /// every eligible lap before it, the first lap ever left out, since it beat
    /// nothing.
    /// Unit: count.
    pub record_falls: u32,
    /// The date of the latest of those falls, `None` with none.
    /// Unit: epoch_second.
    pub latest_record_fall: Option<f64>,
}

/// The progress per direction, `None` for a direction with no counted effort
/// in the range.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionProgress {
    pub forward: Option<FfiEffortProgress>,
    pub reverse: Option<FfiEffortProgress>,
}

/// Whose attempts a performance read answers: a section's laps, or a route's
/// whole activities in the section read's shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPerformanceSubject {
    Section,
    Route,
}

/// Which lap a direction's deltas are measured against. The stored curves are
/// measured against `Record` or `AthleteSet`; the others are references a
/// chart re-bases onto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiReferenceSource {
    /// The direction's record over the whole included history.
    Record,
    /// The activity the athlete set as the section's reference.
    AthleteSet,
    /// The lap that held the direction's record before the current one.
    PreviousRecord,
    /// The point-by-point median of the laps other than the record.
    Typical,
}

/// Why a lap in range has no delta curve.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLapDeltaMissingReason {
    /// The activity has no stored time stream.
    NoTimeStream,
    /// The stored time stream is not the track's length, so its indices are
    /// not the track's.
    MisalignedTimeStream,
    /// The activity has no track, or the lap does not advance along the
    /// section's line by a grid step.
    NotProjectable,
}

/// A run of 32-bit floats, held once and shared by every read that keeps it,
/// so a clone copies a pointer and not the values. It crosses the bridge as
/// its values in little-endian bytes and arrives as a `Float32Array`, so a
/// long curve is one copy rather than a lift per value. Both platforms the
/// app ships on are little-endian, which is the order a `Float32Array` reads.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FfiFloat32Array(std::sync::Arc<[f32]>);

impl FfiFloat32Array {
    pub fn to_le_bytes(&self) -> Vec<u8> {
        self.0
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect()
    }

    /// `None` for bytes that are not a whole number of floats.
    pub fn from_le_bytes(bytes: &[u8]) -> Option<Self> {
        let (floats, remainder) = bytes.as_chunks::<4>();
        if !remainder.is_empty() {
            return None;
        }
        Some(Self(
            floats
                .iter()
                .map(|&four| f32::from_le_bytes(four))
                .collect(),
        ))
    }
}

impl std::ops::Deref for FfiFloat32Array {
    type Target = [f32];

    fn deref(&self) -> &[f32] {
        &self.0
    }
}

impl<'a> IntoIterator for &'a FfiFloat32Array {
    type Item = &'a f32;
    type IntoIter = std::slice::Iter<'a, f32>;

    fn into_iter(self) -> Self::IntoIter {
        self.0.iter()
    }
}

impl From<Vec<f32>> for FfiFloat32Array {
    fn from(values: Vec<f32>) -> Self {
        Self(values.into())
    }
}

/// The link carries the floats as the same little-endian bytes the bridge
/// does, written as one base64 string like every other byte field.
impl serde::Serialize for FfiFloat32Array {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        crate::remote::bytes::serialize(&self.to_le_bytes(), serializer)
    }
}

uniffi::custom_type!(FfiFloat32Array, Vec<u8>, {
    lower: |floats| floats.to_le_bytes(),
    try_lift: |bytes| match FfiFloat32Array::from_le_bytes(&bytes) {
        Some(floats) => Ok(floats),
        None => uniffi::deps::anyhow::bail!("{} bytes are not a run of f32", bytes.len()),
    },
});

/// The distance-domain deltas of one sport's laps on a section, per direction.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionLapCurves {
    /// Metres between two points of a lap's `delta_secs`.
    /// Unit: metre.
    pub grid_step_m: f64,
    /// Metres each of a lap's `split_delta_secs` spans; the last is short.
    /// Unit: metre.
    pub split_step_m: f64,
    /// The section's line length the grid runs over.
    /// Unit: metre.
    pub section_length_m: f64,
    pub forward: Option<FfiDirectionDeltas>,
    pub reverse: Option<FfiDirectionDeltas>,
}

/// One direction's laps measured against its reference, on an axis running
/// in the direction of travel.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDirectionDeltas {
    pub reference_activity_id: String,
    pub reference_source: FfiReferenceSource,
    /// Oldest first. The reference is among them, level with itself, when it
    /// is inside the range.
    pub laps: Vec<FfiLapDelta>,
    /// Laps inside the range that could not be drawn, and why.
    pub missing: Vec<FfiLapDeltaMissing>,
    /// The largest number of seconds any of `laps` is behind or ahead of the
    /// reference, 0 when none has a finite delta.
    /// Unit: second.
    pub peak_delta_secs: f32,
    /// The typical lap's time against the reference per split, over the laps
    /// other than the reference. `None` when no split has enough laps.
    pub split_summary: Option<FfiSplitSummary>,
    /// The typical lap's delta at each grid point, the median over the laps
    /// other than the reference that reach it. NaN at a point fewer laps
    /// reach than a typical lap needs, and `None` when no point has enough.
    pub typical_delta_secs: Option<FfiFloat32Array>,
    /// The lap that held the record before the current one, measured against
    /// the reference like every lap, whatever the range. `None` when the
    /// record has never been beaten or that lap has no curve.
    pub previous_record: Option<FfiLapDelta>,
    /// The reference the chart opens on for the highlighted attempt: the
    /// athlete's own when set, else the record, else the previous record when
    /// the highlighted attempt is the record and so level with itself.
    pub default_reference: FfiReferenceSource,
}

/// Each split's distribution of `split_delta_secs` over a direction's laps,
/// the reference left out, in travel order. A split's median is NaN under
/// the laps a typical lap needs and its quartiles NaN under the laps a spread
/// needs.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSplitSummary {
    pub median_secs: FfiFloat32Array,
    pub lower_quartile_secs: FfiFloat32Array,
    pub upper_quartile_secs: FfiFloat32Array,
    /// The laps with a finite delta over each split, which its figures come
    /// from.
    /// Unit: index.
    pub laps: Vec<u32>,
}

/// One lap's time against the reference along the section.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLapDelta {
    pub activity_id: String,
    /// Joins the curve to its chart point and lap row.
    /// Unit: index.
    pub start_index: u32,
    /// Unix seconds
    /// Unit: epoch_second.
    pub activity_date: f64,
    /// Seconds behind the reference (positive) or ahead of it (negative) at
    /// each grid point from the start of travel, zero at the first shared point and
    /// NaN outside the covered range.
    pub delta_secs: FfiFloat32Array,
    /// The change in delta over each split, in travel order. NaN for a split
    /// the lap does not fully cover.
    pub split_delta_secs: FfiFloat32Array,
    /// The lap's own seconds over each split, on the split grid of
    /// `split_delta_secs`. NaN for a split the lap does not fully cover.
    pub split_secs: FfiFloat32Array,
    /// The delta at the end of the section, only for a lap that covers both
    /// of its ends.
    /// Unit: second.
    pub end_delta_secs: Option<f32>,
}

/// A stream a lap's series can be read from.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
pub enum FfiLapSeriesKind {
    Speed,
    HeartRate,
    Power,
    Cadence,
    /// Seconds behind the leading chosen lap at each grid point.
    TimeGap,
}

/// What the chosen laps of a section or route did along it, on the grid the
/// delta curves use, and the line's own profile.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLapSeriesRead {
    /// Metres between two points of a series.
    /// Unit: metre.
    pub grid_step_m: f64,
    /// The line's length the grid runs over.
    /// Unit: metre.
    pub length_m: f64,
    /// The line's elevation, `None` when the stored line holds none.
    pub profile: Option<FfiLineProfile>,
    pub laps: Vec<FfiLapSeries>,
    /// The laps asked for that have no series, with why.
    pub missing: Vec<FfiLapSeriesMissing>,
}

/// The line's elevation and grade at each grid point.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLineProfile {
    /// Unit: metre.
    pub elevation_m: FfiFloat32Array,
    /// The grade over the 100 m centred on each point, shorter at the ends of
    /// the line.
    /// Unit: percent.
    pub grade_percent: FfiFloat32Array,
}

/// One lap's streams on its own axis, which runs from the far end of the line
/// for a reverse lap. A point is NaN where the lap has no sample, and a stream
/// the activity does not hold, or that was not asked for, is `None`.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLapSeries {
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
    /// "same" or "reverse".
    pub direction: String,
    /// Unit: metre_per_second.
    pub speed: Option<FfiFloat32Array>,
    /// Unit: beat_per_minute.
    pub heart_rate: Option<FfiFloat32Array>,
    /// Unit: watt.
    pub power: Option<FfiFloat32Array>,
    /// Unit: FfiCadenceUnit.
    pub cadence: Option<FfiFloat32Array>,
    /// The unit `cadence` is written in, which is the lap's own sport's: laps
    /// of different sports share one read.
    pub cadence_unit: crate::FfiCadenceUnit,
    /// Seconds behind the leading chosen lap at each grid point, NaN where the
    /// lap's clock does not reach.
    /// Unit: second.
    pub time_gap: Option<FfiFloat32Array>,
}

/// A lap asked for with no series.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLapSeriesMissing {
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
    pub reason: FfiLapDeltaMissingReason,
}

/// A lap inside the range with no curve.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLapDeltaMissing {
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
    /// Unix seconds
    /// Unit: epoch_second.
    pub activity_date: f64,
    pub reason: FfiLapDeltaMissingReason,
}

/// One point on a trend curve with its band, clamped to the attempts' range.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiTrendBandPoint {
    /// Unix seconds
    /// Unit: epoch_second.
    pub time: f64,
    /// Unit: second.
    pub value: f64,
    /// Unit: second.
    pub upper: f64,
    /// Unit: second.
    pub lower: f64,
}

/// The Gaussian kernel trend of a section's counted attempts, per direction
/// and axis. `None` for a direction with fewer than two attempts. Excluded
/// attempts are never in it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionTrendCurves {
    /// Speed in m/s, forward attempts
    pub forward_speed: Option<Vec<FfiTrendBandPoint>>,
    /// Section time in seconds, forward attempts
    pub forward_time: Option<Vec<FfiTrendBandPoint>>,
    /// Speed in m/s, reverse attempts
    pub reverse_speed: Option<Vec<FfiTrendBandPoint>>,
    /// Section time in seconds, reverse attempts
    pub reverse_time: Option<Vec<FfiTrendBandPoint>>,
}

/// The counted attempts' times binned for the histogram plot, per direction.
/// `None` for a direction with fewer than three counted attempts. Excluded
/// attempts are never in it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiAttemptHistograms {
    pub forward: Option<FfiAttemptHistogram>,
    pub reverse: Option<FfiAttemptHistogram>,
}

/// Equal-width bins of attempt time. Bin `i` covers
/// `[start_secs + i * bin_width_secs, start_secs + (i + 1) * bin_width_secs)`
/// and the last bin is closed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiAttemptHistogram {
    /// Unit: second.
    pub start_secs: f64,
    /// Unit: second.
    pub bin_width_secs: f64,
    /// Unit: count.
    pub counts: Vec<u32>,
    /// A section's speed in m/s over each bin edge, `counts.len() + 1` values,
    /// so the axis is labelled in the scatter's unit. `None` for a route,
    /// whose attempts differ in length and whose scatter plots time. An edge
    /// at zero seconds reads 0.
    /// Unit: metre_per_second.
    pub edge_speeds: Option<Vec<f64>>,
    /// Each of `edge_speeds` as pace text, for a sport read as a pace. `None`
    /// where `edge_speeds` is, and for any other sport. An edge with no pace
    /// is `None` in its place.
    pub edge_pace: Option<Vec<Option<FfiPaceText>>>,
    /// Attempts in the bins.
    /// Unit: count.
    pub binned: u32,
    /// Route attempts the scatter draws that the bins leave out for lying
    /// outside the distance band. Zero for a section.
    /// Unit: count.
    pub unbinned_outside_band: u32,
}
