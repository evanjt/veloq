//! Section history: the ledger rows, their reasons and the stored geometry versions.

use serde::{Deserialize, Serialize};

/// One ledger row of a section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionHistoryEvent {
    /// Unit: identifier.
    pub id: f64,
    pub at: String,
    /// formed, restored, split, recut, dissolved, merged, superseded,
    /// reverted, pr_rebased, baseline, algorithm_changed, name_released,
    /// name_taken or quiet_redraws.
    pub kind: String,
    /// What the row recorded, read from the stored payload. Absent when the
    /// row stored none or stored something unreadable.
    pub details: Option<FfiSectionEventDetails>,
    /// Unit: identifier.
    pub geometry_version: Option<f64>,
    /// How many quiet redraws a `quiet_redraws` entry folds, 0 on any other row.
    /// Unit: count.
    pub quiet_count: u32,
    /// The `at` of the oldest row a `quiet_redraws` entry folds. Absent on any
    /// other row.
    pub quiet_from: Option<String>,
    /// The `at` of the newest row a `quiet_redraws` entry folds. Absent on any
    /// other row.
    pub quiet_to: Option<String>,
}

/// The fixed fields of a ledger row's stored payload. Keys a row does not
/// carry read as empty lists and absent options, and keys this record does
/// not name are ignored, so a row written by an older or newer build reads.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionEventDetails {
    /// Activities that arrived while the change was pending.
    pub around: Vec<String>,
    /// Activities a fork at the line's end collected.
    pub fork_around: Vec<String>,
    /// The era's records, one per sport and direction; a row written before
    /// records were held per direction carries no direction, and one written
    /// before they were held per sport carries one record and no sport.
    pub prs: Vec<FfiSectionEraRecord>,
    /// A re-based record's time before and after, within `pr_sport` and
    /// `pr_direction`.
    /// Unit: second.
    pub pr_from: Option<f64>,
    /// Unit: second.
    pub pr_to: Option<f64>,
    pub pr_sport: Option<String>,
    /// `same` or `reverse`; absent on a row written before records were held
    /// per direction.
    pub pr_direction: Option<String>,
    /// The sections a split left behind, in line order.
    pub siblings: Vec<String>,
    /// Unit: identifier.
    pub version: Option<f64>,
    /// The activity a re-anchor moved the line off, and the one it moved to.
    pub reanchored_from: Option<String>,
    pub reanchored_to: Option<String>,
    /// Whether an anchoring moved the line; absent on a row that does not say.
    pub moved: Option<bool>,
    /// The section a split piece was carved from, with its standing now.
    pub split_from: Option<FfiSectionLink>,
    /// The pieces a split left, with their standing now.
    pub split_into: Vec<FfiSectionLink>,
    /// Why the detector cut the line where it did, one entry per record that
    /// names this section, in the detector's order. Empty when the change
    /// recorded none.
    pub boundaries: Vec<FfiBoundaryReason>,
    /// What the change did to the line and the one reason for it, read from
    /// the row's version and the one before. Absent on a row that is not a
    /// detector change.
    pub summary: Option<FfiSectionChangeSummary>,
    /// The activities on the section once the change was made. Absent on a
    /// row written before rows counted them.
    /// Unit: count.
    pub member_count: Option<u32>,
    /// A sport change's sport before and after.
    pub sport_from: Option<String>,
    pub sport_to: Option<String>,
}

/// The headline of a ledger row and at most one reason, computed in the
/// engine so no screen does geometry or arithmetic on counts.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionChangeSummary {
    /// The line's length in metres in the version before, when one is stored.
    /// Unit: metre.
    pub length_before: Option<f64>,
    /// The line's length in metres in the row's version.
    /// Unit: metre.
    pub length_after: Option<f64>,
    /// The part of the line that moved: `start`, `end`, `both`, `side` for a
    /// told re-cut whose ends stayed and whose line moved beside the old one,
    /// or `split` for a split. Absent when nothing moved.
    pub moved: Option<String>,
    /// How far the new line runs beside the old over the ground they share,
    /// the mean distance as the writer measured it. Absent on a row written
    /// before the writer measured it, and on a kind that is not a re-cut or a
    /// split.
    /// Unit: metre.
    pub offset_metres: Option<f64>,
    /// The stored version of the line the change replaced, present only
    /// while that line is stored. Absent outside the section's history.
    /// Unit: identifier.
    pub version_before: Option<f64>,
    /// The stored version of the line the change drew, present only while
    /// that line is stored. Absent outside the section's history.
    /// Unit: identifier.
    pub version_after: Option<f64>,
    /// For a split, the distance along the line in metres where it was cut.
    /// Unit: metre.
    pub at_metres: Option<f64>,
    /// The boundary record nearest the part that moved. Absent when the row
    /// stored none there, or only a kind this build does not explain.
    pub reason: Option<FfiChangeReason>,
    /// The records that moved with this re-cut, folded from the rows written
    /// beside it.
    pub records: Vec<FfiRecordMove>,
    /// On a record row folded onto a re-cut, the id of that re-cut's row.
    /// Unit: identifier.
    pub folded_into: Option<f64>,
    /// Which side of a hand-over the row is: `replaced` for the section that
    /// left, `took_over` for the one that stayed, `merged_into` for a section
    /// folded into another, `absorbed` for the survivor of that merge. Absent
    /// on a row that names no other section.
    pub role: Option<String>,
    /// The other section in that hand-over, with its standing now.
    pub other: Option<FfiSectionLink>,
    /// For a split, how many sections it left behind.
    /// Unit: count.
    pub piece_count: Option<u32>,
    /// For a change that moved the line, the section's passes over the ground
    /// that moved that run nearer the new line. A pass that never covers that
    /// ground is in neither count. Absent when the row recorded none: a row
    /// written before the count was kept, or a change shown quietly.
    /// Unit: count.
    pub passes_new_line: Option<u32>,
    /// The section's passes over the ground that moved that run nearer the
    /// line the change replaced.
    /// Unit: count.
    pub passes_old_line: Option<u32>,
    /// The detects that confirmed the change before it was shown. Absent on a
    /// change that waited for none.
    /// Unit: count.
    pub confirmed: Option<u32>,
    /// The confirmations the change needed before it was shown.
    /// Unit: count.
    pub confirmations_needed: Option<u32>,
}

/// One boundary record, reduced to its counts. `count` of `of` is the share
/// of the line's rides the record names: the rides that turn back, leave or
/// take the branch out of the rides through the join. A low-support reason
/// carries the support floor in `of` and no `count`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiChangeReason {
    pub kind: String,
    /// Unit: count.
    pub count: Option<u32>,
    /// Unit: count.
    pub of: Option<u32>,
    /// Metres a trim removed or a seam clip shortened.
    /// Unit: metre.
    pub metres: Option<f64>,
    /// The neighbouring section the record names, with its standing now.
    pub neighbour: Option<FfiSectionLink>,
}

/// A record's time before and after a re-cut, within one sport and direction.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordMove {
    pub sport: Option<String>,
    pub direction: Option<String>,
    /// Unit: second.
    pub from: Option<f64>,
    /// Unit: second.
    pub to: Option<f64>,
}

/// One reason the detector gave for where a section's line was cut.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBoundaryReason {
    /// The reason's serde tag: usage_change, fork, traffic_cliff, trim,
    /// low_support, terminus, pass_end or seam_clip.
    pub kind: String,
    /// How much of the drawn line a seam clip took off, in metres; absent on
    /// every other reason.
    /// Unit: metre.
    pub clipped_metres: Option<f64>,
}

/// One sport's record in one direction on a section when an era ended.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionEraRecord {
    pub sport: Option<String>,
    /// `same` or `reverse`; absent on a row written before records were held
    /// per direction.
    pub direction: Option<String>,
    /// Seconds.
    /// Unit: second.
    pub time: f64,
}

/// A section the ledger names, with whether the catalogue still shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionLink {
    pub id: String,
    pub name: Option<String>,
    pub available: bool,
}

/// One stored geometry version of a section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionGeometryVersion {
    /// Unit: identifier.
    pub version: f64,
    pub created_at: String,
    pub milestone: bool,
    pub pinned: bool,
    /// The line's length, as the row that wrote it measured it, else as the
    /// stored line reads. Absent when neither gives one.
    /// Unit: metre.
    pub length_metres: Option<f64>,
    /// The ledger row that wrote this version, its id and kind. Absent on a
    /// version no listed row names.
    /// Unit: identifier.
    pub event_id: Option<f64>,
    pub event_kind: Option<String>,
}

/// A recent change on a live section, for the insights feed.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionChange {
    /// `section` or `route`: what `section_id` names.
    pub subject: String,
    /// The ledger row's id, which the history opens at.
    /// Unit: identifier.
    pub event_id: f64,
    /// The section's id, or the route's when `subject` is `route`.
    pub section_id: String,
    /// The name the athlete is shown for the section: their own, else its
    /// number, else the composition from its split parent. The id when the
    /// section has none.
    pub section_name: String,
    pub kind: String,
    pub at: String,
    /// What the change did: the lengths either side, the end that moved, the
    /// reason and the survivor of a hand-over. Absent on a route, and on a row
    /// that stored none.
    pub summary: Option<FfiSectionChangeSummary>,
    /// The section's line as it now stands, delta+varint encoded and thinned
    /// as `FfiRecentPr.encoded_polyline` is. Empty when it cannot be read.
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
}
