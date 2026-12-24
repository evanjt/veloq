//! Ranked Section Types (weighted relevance scoring).

use super::*;
use serde::{Deserialize, Serialize};

/// What an improvement change was measured between.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImprovementBasis {
    /// Median of the latest three efforts against the median of the three before.
    MedianOfThree,
    /// The latest effort against the first, with three to five efforts.
    FirstToLast,
}

/// A section ranked by composite relevance score combining recency, improvement,
/// anomaly detection, and engagement signals.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRankedSection {
    pub section_id: String,
    pub section_name: String,
    /// Unit: point.
    pub relevance_score: f64,
    /// Unit: point.
    pub recency_score: f64,
    /// Unit: point.
    pub improvement_score: f64,
    /// Signed fraction the athlete got faster by before the score clamps it,
    /// +0.14 for 14% faster and -1.5 for 150% slower. Absent with fewer than
    /// three efforts or a nonpositive earlier time, never an invented zero.
    /// Unit: ratio.
    pub improvement_change: Option<f64>,
    /// What `improvement_change` compares, absent when it is.
    pub improvement_basis: Option<FfiImprovementBasis>,
    /// The date of the oldest effort `improvement_change` compares, no more
    /// than the reach before the newest, so the sheet can name the month the
    /// comparison goes back to. Absent when the change is. The trend compares
    /// the same six efforts whenever it is not stable.
    /// Unit: epoch_second.
    pub improvement_since: Option<f64>,
    /// Unit: point.
    pub anomaly_score: f64,
    /// Unit: point.
    pub engagement_score: f64,
    /// Unit: count.
    pub traversal_count: u32,
    /// Unit: second.
    pub best_time_secs: f64,
    /// Unit: second.
    pub median_recent_secs: f64,
    /// Unit: day.
    pub days_since_last: u32,
    /// -1 = declining, 0 = stable, 1 = improving: the median of the last
    /// three efforts against the three before, among those within the reach
    /// of the newest.
    /// Unit: code.
    pub trend: i8,
    /// The last efforts on the section, oldest first, capped by the ranker's
    /// own limit. The scoring already holds every traversal to compute the
    /// medians above, so carrying the tail of them costs the ranker nothing.
    pub recent_efforts: Vec<FfiSeriesPoint>,
    /// The activity `best_time_secs` was set in. Absent when no stored
    /// traversal matches the best, which a stale rank cache can cause.
    pub best_activity_id: Option<String>,
}

/// Per-exercise contribution to a muscle group, aggregated across all active
/// sets of one activity. Role reflects whether the muscle is primary or
/// secondary for the exercise.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseContribution {
    pub name: String,
    /// "primary" | "secondary"
    pub role: String,
    /// Unit: count.
    pub sets: f64,
    /// Unit: count.
    pub reps: f64,
    /// Unit: kilogram.
    pub volume_kg: f64,
}

/// Full muscle-group breakdown for one activity, one muscle slug. Rust groups
/// exercise sets by display name, classifies primary/secondary, and returns
/// totals - replacing the useMemo grouping/reducing in `useMuscleDetail`.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMuscleGroupDetail {
    pub slug: String,
    pub exercises: Vec<FfiExerciseContribution>,
    /// Unit: count.
    pub total_sets: f64,
    /// Unit: count.
    pub total_reps: f64,
    /// Unit: kilogram.
    pub volume_kg: f64,
    /// Unit: count.
    pub primary_exercises: u32,
    /// Unit: count.
    pub secondary_exercises: u32,
}

/// A difference between two paces, in seconds, in each unit system: per
/// kilometre or mile for a pace sport, per 100 m or 100 yd for a swim.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPaceGap {
    /// Per kilometre, or per 100 m for a swim.
    /// Unit: second.
    pub metric: f64,
    /// Per mile, or per 100 yd for a swim.
    /// Unit: second.
    pub imperial: f64,
}

/// A speed as pace text in both unit systems, no unit: per kilometre or mile on
/// foot, per 100 m or 100 yd in the water. Present only for a sport read as a
/// pace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPaceText {
    /// Per kilometre, or per 100 m for a swim.
    pub metric_text: String,
    /// Per mile, or per 100 yd for a swim.
    pub imperial_text: String,
}

/// One renderable chart point on the section-detail chart. One entry per
/// lap traversal (activities with multiple laps expand into multiple points).
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionChartPoint {
    pub lap_id: String,
    pub activity_id: String,
    pub activity_name: String,
    /// Unix seconds
    /// Unit: epoch_second.
    pub activity_date: f64,
    /// m/s
    /// Unit: metre_per_second.
    pub speed: f64,
    /// `speed` as pace text for a sport read as a pace.
    pub speed_pace: Option<FfiPaceText>,
    /// Section time for this lap (seconds)
    /// Unit: second.
    pub section_time: u32,
    /// Unit: metre.
    pub section_distance: f64,
    /// "same" | "reverse"
    pub direction: String,
    /// The section record for this point's direction: the one traversal that
    /// beats every other by time over the whole included history, whatever
    /// range the chart shows. False for a tie, a lone traversal, and any point
    /// when the range holds no record traversal.
    pub is_best: bool,
    /// `is_best`, and the lap's activity started no more than the recent record
    /// window before now. Never true when `is_best` is false.
    pub is_recent_best: bool,
    /// The lap's stored mean watts. `None` for a lap with no power stream and
    /// for a record without laps, which has no single lap to read it from.
    /// Unit: watt.
    pub avg_power: Option<f64>,
    /// A route attempt outside the band around the route's usual distance:
    /// drawn, but never the record, fitted or binned. Always false on a
    /// section.
    pub outside_distance_band: bool,
    /// How much of the route the attempt matched, 0 to 100. `None` on a
    /// section, and on a route attempt with no stored match.
    /// Unit: percent.
    pub match_percentage: Option<f64>,
    /// Which side of its direction's focus range the point lies past, so the
    /// scatter draws it at the edge with a flag rather than stretching the
    /// axis.
    pub off_scale: FfiOffScale,
    /// Seconds behind the direction's record: zero for the record holder,
    /// positive for a slower attempt. `None` for an excluded attempt, one
    /// outside a route's distance band, and in a direction with no record.
    /// Unit: second.
    pub record_gap_secs: Option<f64>,
    /// Metres per second behind the direction's record, signed as
    /// `record_gap_secs` is: positive is slower. `None` where it is.
    /// Unit: metre_per_second.
    pub record_gap_speed: Option<f64>,
    /// `record_gap_speed` as a difference in pace, in both unit systems. `None`
    /// where the gap is, for a sport whose speed does not read as a pace, and
    /// where either speed has no pace.
    pub record_gap_pace: Option<FfiPaceGap>,
    /// The lap's time was projected to a gate over ground the recording did
    /// not cover. Charted and ranked, and the record only when no lap in its
    /// direction was timed on the ground.
    pub estimated: bool,
    /// Where the attempt places among its direction's counted attempts over
    /// the range, by time: 1 for the quickest, and equal times rank the older
    /// attempt first, since it set the mark first. `None` for an attempt that
    /// is not counted: an excluded one, or one outside a route's distance band.
    /// Unit: count.
    pub rank: Option<u32>,
}

/// Where a scatter point lies against its direction's focus range.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiOffScale {
    /// Inside the range.
    None,
    /// Past the slow end: below the range on a speed axis, above it on a time
    /// axis.
    Slow,
    /// Past the fast end.
    Fast,
}

/// The range a direction's scatter axis draws, in the axis's own unit: metres
/// per second on a section, seconds on a route.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFocusRange {
    /// Unit: varies.
    pub low: f64,
    /// Unit: varies.
    pub high: f64,
    /// `low` as pace text on a section read for a sport read as a pace.
    pub low_pace: Option<FfiPaceText>,
    /// The midpoint of `low` and `high` as pace text, as `low_pace`.
    pub mid_pace: Option<FfiPaceText>,
    /// `high` as pace text, as `low_pace`.
    pub high_pace: Option<FfiPaceText>,
    /// Marks at round pace values per kilometre (per 100 m for a swim) inside
    /// the range, fastest first, for a sport read as a pace. Empty otherwise.
    pub pace_ticks_metric: Vec<FfiPaceTick>,
    /// As `pace_ticks_metric`, per mile (per 100 yd for a swim).
    pub pace_ticks_imperial: Vec<FfiPaceTick>,
    /// Points drawn past the slow end.
    /// Unit: count.
    pub slow_count: u32,
    /// Points drawn past the fast end.
    /// Unit: count.
    pub fast_count: u32,
}

/// An axis mark at a round pace: the speed it sits at and the text it prints.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPaceTick {
    /// Metres per second.
    /// Unit: metre_per_second.
    pub speed: f64,
    pub pace: FfiPaceText,
}

/// The focus range per direction. `None` for a direction with no point.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiScatterFocus {
    pub forward: Option<FfiFocusRange>,
    pub reverse: Option<FfiFocusRange>,
}

/// One step of a direction's record progression: an eligible lap strictly
/// faster than every eligible lap before it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordStep {
    pub activity_id: String,
    pub lap_id: String,
    /// Unix seconds.
    /// Unit: epoch_second.
    pub activity_date: f64,
    /// Seconds.
    /// Unit: second.
    pub section_time: f64,
    /// Metres per second.
    /// Unit: metre_per_second.
    pub speed: f64,
    /// Seconds faster than the step before. The record's own step is measured
    /// against the best other outing instead. `None` on the first step unless
    /// that step is the record.
    /// Unit: second.
    pub improvement_secs: Option<f64>,
    /// Metres per second faster than the step before, with the record's own
    /// step measured against the best other outing as `improvement_secs` is.
    /// `None` on the first step unless that step is the record.
    /// Unit: metre_per_second.
    pub improvement_speed: Option<f64>,
    /// `improvement_speed` as a difference in pace, in both unit systems.
    /// `None` where it is, for a sport whose speed does not read as a pace,
    /// and where either speed has no pace.
    pub improvement_pace: Option<FfiPaceGap>,
}

/// The record progression per direction, oldest step first, over the whole
/// included history. Empty in a direction that holds no record.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordProgressions {
    pub forward: Vec<FfiRecordStep>,
    pub reverse: Vec<FfiRecordStep>,
}

/// Bundled chart payload for the section-detail screen. Rust composes
/// per-lap points, ranks, and summary stats from the performance records
/// it already owns so the TS hook stops iterating + sorting multiple times.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionChartData {
    pub points: Vec<FfiSectionChartPoint>,
    /// Unit: metre_per_second.
    pub min_speed: f64,
    /// Unit: metre_per_second.
    pub max_speed: f64,
    pub has_reverse_runs: bool,
    /// The quickest lap in the section's own direction.
    /// Unit: second.
    pub best_time_secs: Option<f64>,
    /// `best_time_secs` is an estimate: no lap in the direction it was read
    /// from was timed on the ground.
    pub best_time_estimated: bool,
    /// `best_time_secs` is the lap the section's record stands on, judged over
    /// every included traversal. A range's best that is not that lap is only
    /// the best of the range.
    pub best_time_is_record: bool,
    /// The oldest point's date, unix seconds.
    /// Unit: epoch_second.
    pub first_activity_date: Option<f64>,
    /// Unit: epoch_second.
    pub last_activity_date: Option<f64>,
    /// Unit: count.
    pub total_activities: u32,
}

/// One direction's line under a section or route card's stats: its quickest
/// counted attempt and its average over the range, so each direction states
/// its own best beside its own average.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDirectionLine {
    /// The quickest counted attempt in this direction over the range. An
    /// estimated lap is the best only when no lap timed on the ground stands.
    /// Unit: second.
    pub best_time_secs: f64,
    /// `best_time_secs` was projected to a gate rather than timed on the ground.
    pub best_estimated: bool,
    /// The best is the lap this direction's record stands on, judged over
    /// every included traversal. A range's best that is not is only the best
    /// of the range.
    pub best_is_record: bool,
    /// `best_is_record`, and the best's activity started no more than the
    /// recent record window before now. Never true when `best_is_record` is
    /// false.
    pub best_is_recent_record: bool,
    /// The direction's record time over every included traversal, whatever the
    /// range. `None` when the direction holds no record.
    /// Unit: second.
    pub record_time_secs: Option<f64>,
    /// The activity holding that record.
    pub record_activity_id: Option<String>,
    /// The record as pace text, for a sport read as a pace.
    pub record_pace_text: Option<FfiPaceText>,
    /// The best as pace text, for a sport read as a pace.
    pub best_pace_text: Option<FfiPaceText>,
    /// The average over the counted attempts in this direction.
    /// Unit: second.
    pub avg_time_secs: Option<f64>,
    /// The average as pace text, for a sport read as a pace.
    pub avg_pace_text: Option<FfiPaceText>,
}

/// Enriched workout section for the home-screen "Sections for you" list.
/// Composes ranking + performance lookups server-side so the TS hook is a
/// thin pass-through instead of a per-section FFI loop.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWorkoutSection {
    pub id: String,
    pub name: String,
    /// Unit: second.
    pub pr_time_secs: Option<f64>,
    /// Second-best time (prior PR before current best)
    /// Unit: second.
    pub previous_best_time_secs: Option<f64>,
    /// Unit: second.
    pub last_time_secs: Option<f64>,
    /// Unit: day.
    pub days_since_last: Option<i32>,
    /// Unit: day.
    pub pr_days_ago: Option<i32>,
    /// -1 = declining, 0 = stable, 1 = improving. None when there is not
    /// enough history to say.
    /// Unit: code.
    pub trend: Option<i8>,
}
