//! Section history, versioned geometry, and pins: the storage layer.
//!
//! Three tables keyed on the durable real section id with no foreign key to
//! the wipe-managed `sections` table, so events outlive every catalogue
//! rebuild. `section_history` holds one row per lifecycle event, kept
//! forever; the event vocabulary and `details` payload shape belong to the
//! lifecycle emitter, which is the only writer of event rows. `section_geometry`
//! holds independently-decodable polyline versions (codec `encode_polyline`,
//! corpus-measured ~3 B/point); `section_pins` freezes a section at a stored
//! version (revert = pin at version).
//!
//! Retention on every geometry write: version 1 (the birth geometry),
//! milestones, the pinned version, and the newest [`GEOMETRY_KEEP_RECENT`]
//! versions always survive, as does any version a told ledger row names in
//! `geometry_version` or `before_version`; anything else is pruned. The 10-year budget for
//! this policy is measured in the lab (`geometry_codec`, REPORT round 10).
//!
//! A catalogue the cutover replaces is kept here too, one [`KIND_ARCHIVED`]
//! row per outgoing section naming a milestone version, so a past catalogue
//! state is pinned, rolled back and backed up like any other version.

use crate::persistence::library_rebuild::LostRide;
use crate::persistence::schema_info;
use crate::persistence::sql::question_marks;
use rusqlite::{OptionalExtension, params};

use crate::persistence::PersistentEngine;
use crate::persistence::codec;
use crate::persistence::sections::changes::{Actor, ChangeDraft, write_change_on};
use crate::persistence::sections::geometry;
use tracematch::GpsPoint;

mod baseline;
mod records;
mod salvage;
pub(crate) use salvage::*;

#[cfg(test)]
#[path = "tests/section_sport_consistency.rs"]
mod section_sport_consistency;

/// The activity and point range an exact geometry version was sliced from, and
/// whether its line reads that range backwards.
type SliceReference = (String, u32, u32, bool);

/// Newest versions always retained, besides version 1, milestones, and the
/// pinned version.
const GEOMETRY_KEEP_RECENT: usize = 3;

/// `section_geometry.encoding` for the quantised zigzag-varint stream.
const ENCODING_QUANTISED: i64 = 1;

/// `section_geometry.source` for an averaged line no single activity carries,
/// which is why its representative triple is NULL.
pub const SOURCE_CONSENSUS: &str = "consensus";

/// A line sliced whole from one activity, so re-slicing its triple reproduces
/// the stored blob and the blob is a droppable cache.
pub const SOURCE_EXACT: &str = "exact";

/// A line that names the activity and range it was sliced from, which do not
/// reproduce it here: the stream is not stored, or no longer slices to it. The
/// blob is the line until the stream that does arrives.
pub const SOURCE_ORPHANED: &str = "orphaned";

/// The cutover replaced the section's catalogue. `geometry_version` is the
/// milestone that draws the outgoing shape, and `details` names the cutover's
/// token and the section's name, sport, distance, visit count and birth.
pub const KIND_ARCHIVED: &str = "archived";

/// A detect cut the section for the first time. `geometry_version` is the line
/// it was born with.
pub const KIND_FORMED: &str = "formed";

/// Baseline row an upgrade writes for a section that pre-dates the ledger.
pub const KIND_BASELINE: &str = "baseline";

/// First detect after the detector generation the catalogue was cut under
/// stops matching the live one.
pub const KIND_ALGORITHM_CHANGED: &str = "algorithm_changed";

/// One id gave way to another across a detector change. Written on both ids,
/// `superseded_by` on the old and `supersedes` on the new.
pub const KIND_SUPERSEDED: &str = "superseded";

/// A re-cut moved the section's record: the old best time was set over a
/// different extent, so the PR is re-based on the current one.
pub const KIND_PR_REBASED: &str = "pr_rebased";

/// Not a stored kind: the history read's one entry for a run of quiet rows.
pub const KIND_QUIET_REDRAWS: &str = "quiet_redraws";

/// The user put a stored geometry version back and pinned it there.
pub const KIND_REVERTED: &str = "reverted";

/// The athlete cut the section's line to a range of itself. `details` names the
/// first and last point kept, and `geometry_version` is the trimmed line.
pub const KIND_TRIMMED: &str = "trimmed";

/// The athlete redrew the section's line over a range of one activity.
/// `details` names the activity and the range, and `geometry_version` is the
/// new line.
pub const KIND_EXPANDED: &str = "expanded";

/// The athlete put the line the section had before their edits back.
/// `geometry_version` is the restored line.
pub const KIND_BOUNDS_RESET: &str = "bounds_reset";

/// The athlete chose another activity as the section's reference. `details`
/// names the activity, and `geometry_version` is the line cut from it.
pub const KIND_REFERENCE_SET: &str = "reference_set";

/// The athlete handed the reference back to detection.
pub const KIND_REFERENCE_RESET: &str = "reference_reset";

/// The athlete accepted a detected section as their own.
pub const KIND_ACCEPTED: &str = "accepted";

/// The athlete named or renamed the section. `details` holds the name before
/// and after, null where there was none.
pub const KIND_RENAMED: &str = "renamed";

/// The athlete merged another section into this one. `details` names the
/// absorbed ids. The absorbed section's own ledger ends in a `merged` row
/// naming this one.
pub const KIND_ABSORBED: &str = "absorbed";

/// The user rolled a section the cutover retired back to an archived state,
/// which gave it a row again and pinned it there.
pub const KIND_RESTORED: &str = "restored";

/// The activity a section's line was sliced from left intervals.icu, so the
/// line was re-cut from another member's own pass. `details` names the
/// activity that was the reference, the one that replaced it, and the cause,
/// because a line must not move without the athlete being able to read why.
pub const KIND_REFERENCE_REANCHORED: &str = "reference_reanchored";

/// The upgrade placed an accepted or trimmed section's line on a stored track,
/// so it names a range of one activity. `details` names the activity, the
/// range, and whether the drawn line moved (`moved` is false when it already
/// was that slice, point for point).
pub const KIND_REFERENCE_ANCHORED: &str = "reference_anchored";

/// A detect left a typed name on another section than the one that showed it.
/// Written on the section that showed it. `details` names the name, the section
/// it left and the one it landed on (`to` is null while the name has no
/// section).
pub const KIND_NAME_RELEASED: &str = "name_released";

/// A detect put a typed name on this section that another section showed
/// before. `details` has the same shape as [`KIND_NAME_RELEASED`], `from` being
/// null when the name had no section.
pub const KIND_NAME_TAKEN: &str = "name_taken";

/// The section's members moved it to another sport: `from_sport` and
/// `to_sport` name both. A section is born with its sport, so a new one
/// writes none.
pub const KIND_SPORT_CHANGED: &str = "sport_changed";

/// The athlete drew a section on ground no detected section held.
pub const KIND_DRAWN: &str = "drawn";

/// The athlete left a ride, or one lap of it, out of the section's figures.
/// `details` names the ride and the lap's start when it was one lap.
pub const KIND_EXCLUDED: &str = "excluded";

/// The athlete counted a ride, or one lap of it, in the section again.
pub const KIND_INCLUDED: &str = "included";

/// The athlete handed an accepted section back to detection.
pub const KIND_UNACCEPTED: &str = "unaccepted";

/// The athlete attached a ride to the section by hand. `details` names it.
pub const KIND_ATTACHED: &str = "attached";

/// The athlete hid the section.
pub const KIND_HIDDEN: &str = "hidden";

/// The athlete showed a hidden section again.
pub const KIND_SHOWN: &str = "shown";

/// The athlete let go of the line the section was pinned at.
pub const KIND_UNPINNED: &str = "unpinned";

/// A ride the section held was removed, by the athlete or because the source
/// no longer has it. `details` lists the ride under `left`.
pub const KIND_ACTIVITY_REMOVED: &str = "activity_removed";

/// The `cause` a re-anchor gives when the census found the activity gone.
pub const REANCHOR_CAUSE_ACTIVITY_REMOVED: &str = "activity_removed";

/// The `basis` every re-based PR row carries.
pub const PR_BASIS_CURRENT_EXTENT: &str = "current_extent";

/// The detector and parameters a catalogue was cut under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetectorGeneration {
    pub method: String,
    pub digest: String,
}

/// Where a split sibling came from: the parent it was carved out of and the
/// discriminator its birth recorded (a cardinal, or an ordinal among the
/// siblings). An unnamed sibling's shown name is composed from the parent and
/// its part, see `numbers::compose_split_labels`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SectionLineage {
    pub section_id: String,
    pub parent_id: String,
    pub discriminator: String,
    /// Position along the original parent line, including the retained piece.
    pub line_order: Option<u32>,
    /// The part number among the parent's split children, from 1. A child
    /// keeps its recorded `line_order` unless another child already holds
    /// it; otherwise it takes one more than the highest held so far.
    pub part: u32,
}

/// A section the ledger remembers and the catalogue no longer holds: its
/// last event says how it left, and its stored versions still draw it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiRetiredSection")]
pub struct RetiredSection {
    pub section_id: String,
    /// dissolved, merged or superseded. A state a record restore still holds
    /// pending reads superseded, with no survivor.
    pub kind: String,
    pub at: String,
    /// The survivor a merge or supersession handed the ground to.
    pub into: Option<String>,
    /// Surviving geometry versions, newest last.
    pub versions: Vec<crate::WholeNumber>,
    /// The name it was last shown under, so two retirements can be told
    /// apart. `None` when nothing the ledger kept names it.
    pub name: Option<String>,
    /// Its length when it left, else its newest stored line's.
    /// Unit: metre.
    pub distance_meters: Option<f64>,
    /// How many passes it had when it left: its retirement event's count,
    /// else the newest archived state's. `None` when neither recorded one.
    /// Unit: count.
    pub visit_count: Option<u32>,
    /// The version a restore rolls it back to: the newest `archived` state
    /// that names a sport, which is what recreating the row needs. `None`
    /// when no such state exists, and for a state a record restore still
    /// holds pending, whose ground is not present yet.
    pub restorable_version: Option<crate::WholeNumber>,
}

/// A change the ledger recorded on a live section, for the insights feed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SectionChange {
    pub event_id: i64,
    pub section_id: String,
    pub kind: String,
    pub at: String,
    pub details: Option<String>,
    pub geometry_version: Option<i64>,
}

/// A ledger row that names one activity, with the section it sits on.
///
/// `relation` says how the row names it: `around` and `fork_around` for the
/// lists a change attributes, `reanchored_from` and `reanchored_to` for the
/// two ends of a reference re-anchor, `record_lost` and `record_gained` for
/// the two ends of a record move, and `reference` for the ride a section's
/// line was anchored, set or expanded on. None of them says the activity caused
/// the change.
/// It is where the activity was around the change, never a cause.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiActivityLedgerChange")]
pub struct ActivityLedgerChange {
    pub event_id: crate::WholeNumber,
    pub section_id: String,
    /// The section's name now, or the name its retirement kept when it is
    /// gone. Absent when it has none.
    pub section_name: Option<String>,
    /// `auto` or `custom`, empty for a section that is gone.
    pub section_type: String,
    pub at: String,
    /// The ledger kind of the change, as in `FfiSectionHistoryEvent`.
    pub kind: String,
    /// How the row names the activity: around, fork_around, reanchored_from,
    /// reanchored_to, record_gained, record_lost or reference. `run` on a
    /// run's page, where the row is a change the run made.
    pub relation: String,
    /// Whether the section can still be opened: it is in the catalogue, not
    /// disabled and not superseded. A merged or dissolved section is not.
    pub available: bool,
    /// The live section that took the ground of a section that is gone, when
    /// the ledger names one.
    pub survivor: Option<crate::FfiSectionLink>,
    /// What the change did to the line and why, as the section's own ledger
    /// reads it. Absent on a row that is not a detector change.
    pub summary: Option<crate::FfiSectionChangeSummary>,
}

/// One stored geometry version, without its polyline.
#[derive(Debug, Clone, PartialEq)]
pub struct SectionGeometryVersion {
    pub version: i64,
    pub created_at: String,
    pub milestone: bool,
}

/// Open a quarantined database to read what can still be salvaged out of it.
///
/// Read-only first, which is what a file that may be corrupt deserves. But
/// SQLite cannot open a WAL database read-only unless the `-shm` sidecar is
/// already there, and a cleanly closed one has none: the mode is in the
/// header and the sidecars are gone. Every database here is WAL, so
/// read-only alone would have made salvage return nothing on exactly the
/// files it exists for. The fallback opens read-write, which lets SQLite
/// create the sidecar; nothing here writes to the file.
pub(crate) fn open_quarantined(path: &str) -> Option<rusqlite::Connection> {
    crate::persistence::library_file::open_library(
        path,
        crate::persistence::library_file::Access::ReadOnly,
    )
    .or_else(|_| {
        crate::persistence::library_file::open_library(
            path,
            crate::persistence::library_file::Access::Create,
        )
    })
    .ok()
}

/// What one quarantine salvage carried into the fresh database, per table.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SalvageCounts {
    pub history: usize,
    pub geometry: usize,
    pub pins: usize,
    /// User-owned `sections` rows: custom, accepted, renamed, trimmed.
    pub sections: usize,
    /// `section_intents` suppressions, the disabled and deleted corridors.
    pub intents: usize,
    pub recordings: usize,
    pub route_names: usize,
    /// Rides no source serves again, carried whole with their rows, or with
    /// the original the rebuild stores them from.
    pub rides_carried: usize,
    /// Rides read from a file that kept neither their rows nor their original.
    pub rides_lost: usize,
    /// The same rides, by start, sport and source.
    pub losses: Vec<LostRide>,
    /// The athlete's export and backup choices carried out of `settings`.
    pub settings: usize,
    /// The quarantined file's settings could not be read, so a choice in it,
    /// the export home radius among them, may be missing.
    pub settings_unread: bool,
    /// Keys the damaged-table reader could not read, per owned kind.
    pub unread: UnreadCounts,
    /// A write into the fresh file was refused for want of space, so rows
    /// that were read are missing from it and the counts above are short.
    pub storage_full: bool,
}

impl SalvageCounts {
    /// The counts of a source that could not be read as a whole: a file of no
    /// bytes, one that would not open, a read refused, or a schema query that
    /// fails. Nothing in it is known, so its settings count as unread, which the
    /// one loss rule already reports.
    pub(crate) fn unreadable() -> Self {
        Self {
            settings_unread: true,
            ..Self::default()
        }
    }

    /// Whether the read brought something across and left nothing behind: no
    /// unread keys, no unread settings, no rides lost and no write refused for
    /// want of space. A read that found nothing says nothing of what the file
    /// held, so it is not whole.
    pub(crate) fn carried_whole(&self) -> bool {
        let brought = self.history
            + self.geometry
            + self.pins
            + self.sections
            + self.intents
            + self.recordings
            + self.route_names
            + self.rides_carried
            + self.settings;
        brought > 0
            && !self.settings_unread
            && !self.storage_full
            && self.rides_lost == 0
            && self.unread == UnreadCounts::default()
    }
}

/// Keys of the quarantined file that could not be read, per owned kind.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct UnreadCounts {
    pub history: usize,
    pub geometry: usize,
    pub pins: usize,
    pub sections: usize,
    pub intents: usize,
    pub recordings: usize,
    pub route_names: usize,
    /// Unread rows of the tables declared `Loss::Details`.
    pub details: usize,
    /// Unread rows of the tables declared `Loss::Lifts`.
    pub lifts: usize,
    /// Unread rows of the tables declared `Loss::Files`.
    pub files: usize,
    /// Unread rows of every other table that holds the athlete's own rows.
    pub others: usize,
    /// Unread rows of the tables declared `unrefillable`, known when the
    /// catalogue copy ends, so zero in the salvage that owes it.
    pub unrefillable: usize,
}

/// One section lifecycle event.
#[derive(Debug, Clone, PartialEq)]
pub struct SectionHistoryEvent {
    pub id: i64,
    pub at: String,
    pub kind: String,
    pub details: Option<String>,
    pub geometry_version: Option<i64>,
    /// The version of the newest told row before this one, the line it is
    /// compared with. Absent on a row written before rows named it.
    pub before_version: Option<i64>,
    /// The writer judged the change too small to tell.
    pub quiet: bool,
}

/// The blob to store for a version: nothing when the version is a slice of a
/// stored stream, the encoded line otherwise.
///
/// A section is `(activity_id, start, end)` into one stored stream, so an
/// exact version's blob is a second copy of geometry the device already holds.
/// It is dropped only when re-slicing the triple reproduces the line here and
/// now, so a caller that names a range the line did not come from keeps its
/// blob rather than losing the version. The two sides are compared through the
/// encoding, the same normalisation the ingest's mutation check uses, so a
/// quantised store of the same ground is not read as a difference.
fn droppable_blob(
    conn: &rusqlite::Connection,
    polyline: &[GpsPoint],
    reference: Option<(&str, u32, u32, bool)>,
) -> Vec<u8> {
    version_blob(
        polyline,
        reference
            .and_then(|r| geometry::rebuild(conn, r))
            .as_deref(),
    )
}

/// The blob a version of `polyline` stores, given what its range re-slices to
/// here: nothing when the slice is the line, the encoded line otherwise.
pub(in crate::persistence) fn version_blob(
    polyline: &[GpsPoint],
    sliced: Option<&[GpsPoint]>,
) -> Vec<u8> {
    let encoded = codec::encode_polyline(polyline);
    let reproduces = sliced.is_some_and(|sliced| codec::encode_polyline(sliced) == encoded);
    if reproduces { Vec::new() } else { encoded }
}

/// The next geometry version to mint for `section_id`: past every version the
/// section stores and every version its ledger names, so a number a ledger row
/// keeps for a pruned version is never given to another line.
pub(in crate::persistence) fn next_geometry_version(
    conn: &rusqlite::Connection,
    section_id: &str,
) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT MAX(
             COALESCE((SELECT MAX(version) FROM section_geometry WHERE section_id = ?1), 0),
             COALESCE((SELECT MAX(geometry_version) FROM section_history WHERE section_id = ?1), 0)
         ) + 1",
        params![section_id],
        |row| row.get(0),
    )
}

/// Store `polyline` as the next geometry version of `section_id` and prune
/// per the retention policy. Returns the version number written. Takes a bare
/// connection so the emitter can write inside the catalogue-save transaction;
/// statements on the connection join whatever transaction is open on it.
pub(super) fn record_geometry_on(
    conn: &rusqlite::Connection,
    section_id: &str,
    polyline: &[GpsPoint],
    milestone: bool,
    reference: Option<(&str, u32, u32, bool)>,
) -> rusqlite::Result<i64> {
    let version = next_geometry_version(conn, section_id)?;
    // The stream's count at the moment of the cut, so a later re-slice can
    // tell the same stream from one a sync replaced under the same id.
    let point_count: Option<i64> = match reference {
        Some((activity_id, _, _, _)) => conn
            .query_row(
                "SELECT point_count FROM gps_tracks WHERE activity_id = ?",
                params![activity_id],
                |row| row.get(0),
            )
            .optional()?,
        None => None,
    };
    conn.execute(
        "INSERT INTO section_geometry
             (section_id, version, encoding, blob, milestone,
              rep_activity_id, rep_start_index, rep_end_index, rep_reversed, source,
              point_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            section_id,
            version,
            ENCODING_QUANTISED,
            droppable_blob(conn, polyline, reference),
            milestone as i64,
            reference.map(|(id, _, _, _)| id),
            reference.map(|(_, start, _, _)| start),
            reference.map(|(_, _, end, _)| end),
            reference.is_some_and(|(_, _, _, reversed)| reversed),
            if reference.is_some() {
                SOURCE_EXACT
            } else {
                SOURCE_CONSENSUS
            },
            point_count,
        ],
    )?;
    // Newest-N is by surviving version rank, not version arithmetic:
    // earlier pruning leaves gaps, so `version > max - N` would under-keep.
    conn.execute(
        "DELETE FROM section_geometry
         WHERE section_id = ?1 AND milestone = 0 AND version > 1
           AND version NOT IN (
               SELECT version FROM section_geometry WHERE section_id = ?1
               ORDER BY version DESC LIMIT ?2)
           AND version != COALESCE(
               (SELECT version FROM section_pins WHERE section_id = ?1), -1)
           AND version NOT IN (
               SELECT geometry_version FROM section_history
               WHERE section_id = ?1 AND quiet = 0 AND geometry_version IS NOT NULL
               UNION
               SELECT before_version FROM section_history
               WHERE section_id = ?1 AND quiet = 0 AND before_version IS NOT NULL)",
        params![section_id, GEOMETRY_KEEP_RECENT as i64],
    )?;
    Ok(version)
}

/// The encoded line with elevation left out. Two lines over the same
/// coordinates are one course whether or not the stream they were cut from
/// carried elevation, and a second version for the difference would offer a
/// revert to a line that looks identical.
fn encode_course(points: &[GpsPoint]) -> Vec<u8> {
    let flat: Vec<GpsPoint> = points
        .iter()
        .map(|p| GpsPoint {
            elevation: None,
            ..*p
        })
        .collect();
    codec::encode_polyline(&flat)
}

/// The stored version of `section_id` that already draws `line`, over the
/// range `reference` names when it names one: `preferred` when it does, else
/// the newest that does. A line is compared as a course, so an exact version,
/// which stores its range and no blob, is read through its range. None for an
/// empty line.
pub(in crate::persistence) fn version_drawing_on(
    conn: &rusqlite::Connection,
    section_id: &str,
    line: &[GpsPoint],
    reference: Option<(&str, u32, u32, bool)>,
    preferred: Option<i64>,
) -> rusqlite::Result<Option<i64>> {
    if line.is_empty() {
        return Ok(None);
    }
    let encoded = encode_course(line);
    let mut versions: Vec<i64> = {
        let mut stmt = conn.prepare(
            "SELECT version FROM section_geometry WHERE section_id = ? ORDER BY version DESC",
        )?;
        stmt.query_map(params![section_id], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?
    };
    if let Some(index) = preferred.and_then(|wanted| versions.iter().position(|v| *v == wanted)) {
        let wanted = versions.remove(index);
        versions.insert(0, wanted);
    }
    for version in versions {
        let Some((points, stored)) = pooled::section_geometry_version(conn, section_id, version)
        else {
            continue;
        };
        let same_range = match (reference, stored.as_ref()) {
            (None, _) => true,
            (Some(wanted), Some((id, start, end, reversed))) => {
                wanted == (id.as_str(), *start, *end, *reversed)
            }
            (Some(_), None) => false,
        };
        if same_range && encode_course(&points) == encoded {
            return Ok(Some(version));
        }
    }
    Ok(None)
}

/// Keep a shape the cutover is about to replace as a milestone version, and
/// return the version that draws it.
///
/// A version that already draws `line` is milestoned rather than written
/// again, unless it names no range where this one does. A new version stores
/// the range alone when the stream re-slices to `line`, the line beside the
/// range when the stream is missing or slices to other ground, and the line
/// alone when there is no range. None when there is neither a line nor a range.
pub(in crate::persistence) fn record_archived_geometry_on(
    conn: &rusqlite::Connection,
    section_id: &str,
    line: &[GpsPoint],
    reference: Option<(&str, u32, u32, bool)>,
) -> rusqlite::Result<Option<i64>> {
    if line.is_empty() && reference.is_none() {
        return Ok(None);
    }
    if let Some(version) = version_drawing_on(conn, section_id, line, reference, None)? {
        conn.execute(
            "UPDATE section_geometry SET milestone = 1 WHERE section_id = ? AND version = ?",
            params![section_id, version],
        )?;
        return Ok(Some(version));
    }
    let version = next_geometry_version(conn, section_id)?;
    let reproduced = reference.and_then(|r| {
        let sliced = geometry::rebuild(conn, r)?;
        (line.is_empty() || codec::encode_polyline(&sliced) == codec::encode_polyline(line))
            .then_some(())
    });
    let (source, blob) = match (reference, reproduced) {
        (Some(_), Some(())) => (SOURCE_EXACT, Vec::new()),
        (Some(_), None) if line.is_empty() => (SOURCE_ORPHANED, Vec::new()),
        (Some(_), None) => (SOURCE_ORPHANED, codec::encode_polyline(line)),
        (None, _) => (SOURCE_CONSENSUS, codec::encode_polyline(line)),
    };
    let point_count: Option<i64> = match (reference, source) {
        (Some((activity_id, _, _, _)), SOURCE_EXACT) => conn
            .query_row(
                "SELECT point_count FROM gps_tracks WHERE activity_id = ?",
                params![activity_id],
                |row| row.get(0),
            )
            .optional()?,
        _ => None,
    };
    conn.execute(
        "INSERT INTO section_geometry
             (section_id, version, encoding, blob, milestone,
              rep_activity_id, rep_start_index, rep_end_index, source, point_count)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)",
        params![
            section_id,
            version,
            ENCODING_QUANTISED,
            blob,
            reference.map(|(id, _, _, _)| id),
            reference.map(|(_, start, _, _)| start),
            reference.map(|(_, _, end, _)| end),
            source,
            point_count,
        ],
    )?;
    // Only a backwards line names the direction. The archive carry an upgrade
    // runs writes here before the column exists, and every line it keeps runs
    // forwards, which is the column's default.
    if reference.is_some_and(|(_, _, _, reversed)| reversed) {
        conn.execute(
            "UPDATE section_geometry SET rep_reversed = 1 WHERE section_id = ? AND version = ?",
            params![section_id, version],
        )?;
    }
    Ok(Some(version))
}

/// Store the line of each exact version cut from `activity_id`'s stream, as
/// `source = 'orphaned'` when `orphan` is set. A version whose stream does not
/// rebuild it is left as it is.
pub(in crate::persistence) fn store_geometry_cut_from_on(
    conn: &rusqlite::Connection,
    activity_id: &str,
    orphan: bool,
) -> rusqlite::Result<usize> {
    type PendingRow = (String, i64, u32, u32, Option<i64>, bool);
    let pending: Vec<PendingRow> = conn
        .prepare(
            "SELECT section_id, version, rep_start_index, rep_end_index, point_count,
                    rep_reversed
             FROM section_geometry
             WHERE rep_activity_id = ?1 AND length(blob) = 0
               AND rep_start_index IS NOT NULL AND rep_end_index IS NOT NULL",
        )?
        .query_map(params![activity_id], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
            ))
        })?
        .collect::<rusqlite::Result<_>>()?;

    let mut written = 0;
    for (section_id, version, start, end, point_count, reversed) in pending {
        let Some(line) =
            geometry::rebuild_counted(conn, (activity_id, start, end, reversed), point_count)
        else {
            continue;
        };
        written += conn.execute(
            "UPDATE section_geometry
             SET blob = ?1, source = CASE WHEN ?4 THEN 'orphaned' ELSE source END
             WHERE section_id = ?2 AND version = ?3",
            params![codec::encode_polyline(&line), section_id, version, orphan],
        )?;
    }
    Ok(written)
}

/// Settle the orphaned versions that name `activity_id` against its stream,
/// just stored. A version whose range indexes the stream and re-slices to the
/// line it carries, or that carries no line, becomes exact: the range is then
/// its truth and the carried line goes. Any other stays as it was, on its own
/// line. Returns how many settled.
pub(in crate::persistence) fn settle_orphaned_references_on(
    conn: &rusqlite::Connection,
    activity_id: &str,
    stream: &[GpsPoint],
) -> rusqlite::Result<usize> {
    type Orphan = (
        String,
        i64,
        Vec<u8>,
        Option<u32>,
        Option<u32>,
        Option<i64>,
        bool,
    );
    let orphans: Vec<Orphan> = {
        let mut stmt = conn.prepare(
            "SELECT section_id, version, blob, rep_start_index, rep_end_index, point_count,
                    rep_reversed
             FROM section_geometry
             WHERE rep_activity_id = ? AND source = 'orphaned' AND encoding = ?",
        )?;
        stmt.query_map(params![activity_id, ENCODING_QUANTISED], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
                row.get(6)?,
            ))
        })?
        .collect::<rusqlite::Result<_>>()?
    };
    let mut settled = 0;
    for (section_id, version, blob, start, end, point_count, reversed) in orphans {
        let (Some(start), Some(end)) = (start, end) else {
            continue;
        };
        // A count recorded beside the range names the stream it was cut from.
        if point_count.is_some_and(|count| count != stream.len() as i64) {
            continue;
        }
        let Some(sliced) = geometry::slice(stream, (activity_id, start, end, reversed)) else {
            continue;
        };
        if !blob.is_empty() && codec::encode_polyline(&sliced) != blob {
            continue;
        }
        settled += conn.execute(
            "UPDATE section_geometry SET source = 'exact', blob = X'', point_count = ?
             WHERE section_id = ? AND version = ?",
            params![stream.len() as i64, section_id, version],
        )?;
    }
    Ok(settled)
}

pub(super) use records::{
    SectionRecords, current_prs_on, prs_json, record_name_moves_on, record_pr_rebase_on,
};

pub(in crate::persistence) use baseline::seed_baseline_geometry_on;
use baseline::{PRE_LEDGER_DIGEST, pending_baselines_on, seed_one_baseline_on};

/// The generation stored beside a catalogue, absent until a save records one.
pub(super) fn stored_generation_on(conn: &rusqlite::Connection) -> Option<DetectorGeneration> {
    let value = |key: &str| -> Option<String> { schema_info::get(conn, key).ok().flatten() };
    Some(DetectorGeneration {
        method: value(super::CATALOGUE_METHOD_KEY)?,
        digest: value(super::CATALOGUE_CONFIG_DIGEST_KEY)?,
    })
}

/// Keep the shape `section_id` carries right now as a milestone and return its
/// version.
///
/// `current` is the line on the section row, which is the authority. Only when
/// the newest stored version already encodes to it is that version milestoned;
/// otherwise the section drifted without an event (an adopted batch geometry
/// does exactly that) and the stored line is stale, so `current` is written as
/// a new milestone version. None when there is neither.
pub(super) fn milestone_prior_geometry_on(
    conn: &rusqlite::Connection,
    section_id: &str,
    current: Option<&[GpsPoint]>,
) -> rusqlite::Result<Option<i64>> {
    // The newest version's own line, not its bytes: an exact version stores
    // its triple and no blob, so comparing the raw column would call every
    // unchanged line a change and write a version per detect.
    let newest: Option<(i64, Vec<u8>)> = conn
        .query_row(
            "SELECT version, blob, rep_activity_id, rep_start_index, rep_end_index, point_count,
                    rep_reversed
             FROM section_geometry
             WHERE section_id = ?1
               AND version = (SELECT MAX(version) FROM section_geometry WHERE section_id = ?1)",
            params![section_id],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, Vec<u8>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<u32>>(3)?,
                    row.get::<_, Option<u32>>(4)?,
                    row.get::<_, Option<i64>>(5)?,
                    row.get::<_, bool>(6)?,
                ))
            },
        )
        .optional()?
        .map(
            |(version, blob, rep_id, start, end, point_count, reversed)| {
                let stored = match (blob.is_empty(), rep_id, start, end) {
                    (true, Some(id), Some(start), Some(end)) => geometry::rebuild_counted(
                        conn,
                        (id.as_str(), start, end, reversed),
                        point_count,
                    )
                    .map(|points| codec::encode_polyline(&points))
                    .unwrap_or_default(),
                    _ => blob,
                };
                (version, stored)
            },
        );
    let current = current.filter(|points| !points.is_empty());
    // The outgoing line's provenance is whatever the row still says it is.
    let reference: Option<(String, u32, u32, bool)> = conn
        .query_row(
            "SELECT representative_activity_id, rep_start_index, rep_end_index, rep_reversed
             FROM sections WHERE id = ? AND geometry_source = 'exact'",
            params![section_id],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, Option<u32>>(1)?,
                    row.get::<_, Option<u32>>(2)?,
                    row.get::<_, bool>(3)?,
                ))
            },
        )
        .optional()?
        .and_then(|(id, start, end, reversed)| Some((id?, start?, end?, reversed)));
    let reference = reference
        .as_ref()
        .map(|(id, s, e, r)| (id.as_str(), *s, *e, *r));
    match (newest, current) {
        (Some((_, blob)), Some(points)) if codec::encode_polyline(points) != blob => Ok(Some(
            record_geometry_on(conn, section_id, points, true, reference)?,
        )),
        (Some((version, _)), _) => {
            conn.execute(
                "UPDATE section_geometry SET milestone = 1 WHERE section_id = ? AND version = ?",
                params![section_id, version],
            )?;
            Ok(Some(version))
        }
        (None, Some(points)) => Ok(Some(record_geometry_on(
            conn, section_id, points, true, reference,
        )?)),
        (None, None) => Ok(None),
    }
}

/// Keep the shape a section held under the outgoing detector, then record that
/// the detector changed. The milestone runs first because the save that
/// follows overwrites the row and the "before" line has to already be stored.
pub(super) fn record_algorithm_change_on(
    conn: &rusqlite::Connection,
    section_id: &str,
    prior_polyline: Option<&[GpsPoint]>,
    from: Option<&DetectorGeneration>,
    to: &DetectorGeneration,
) -> rusqlite::Result<i64> {
    let prior_version = milestone_prior_geometry_on(conn, section_id, prior_polyline)?;
    let details = serde_json::json!({
        "from_method": from.map(|g| g.method.clone()),
        "to_method": to.method,
        "config_digest_from": from.map(|g| g.digest.clone()),
        "config_digest_to": to.digest,
        "prior_version": prior_version,
    })
    .to_string();
    write_change_on(
        conn,
        ChangeDraft::new(section_id, KIND_ALGORITHM_CHANGED, Actor::Detector)
            .details(Some(details))
            .version(prior_version),
    )
}

/// Record that `old_id` gave way to `new_id`, on both ids, so the ledger reads
/// forwards from the retired section and backwards from its replacement.
pub(super) fn append_superseded_pair_on(
    conn: &rusqlite::Connection,
    old_id: &str,
    new_id: &str,
    overlap_fraction: Option<f64>,
    chosen: bool,
) -> rusqlite::Result<(i64, i64)> {
    let mut snapshot = serde_json::Map::new();
    if chosen {
        snapshot.insert("chosen".into(), serde_json::json!(true));
    }
    append_superseded_pair_with_on(conn, old_id, new_id, overlap_fraction, snapshot)
}

/// Whether the athlete, and not the overlap rule, put `old_id` behind `new_id`.
/// A pair marked chosen is, and so is an older one with no measured overlap or
/// one at or below `overlap_bar`, since only a choice hides a section under
/// the bar. A pair the ledger does not hold reads as chosen too, so a row with
/// no proof of a measurement is never shown again behind the athlete's back.
pub(super) fn supersession_was_chosen_on(
    conn: &rusqlite::Connection,
    old_id: &str,
    new_id: &str,
    overlap_bar: f64,
) -> bool {
    let rows: Vec<String> = conn
        .prepare(
            "SELECT details FROM section_history
             WHERE section_id = ? AND kind = ? AND details IS NOT NULL
             ORDER BY id DESC",
        )
        .and_then(|mut stmt| {
            stmt.query_map(params![old_id, KIND_SUPERSEDED], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()
        })
        .unwrap_or_default();
    for details in rows {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&details) else {
            continue;
        };
        if value.get("superseded_by").and_then(|v| v.as_str()) != Some(new_id) {
            continue;
        }
        if value.get("chosen").and_then(|v| v.as_bool()) == Some(true) {
            return true;
        }
        return match value.get("overlap_fraction").and_then(|v| v.as_f64()) {
            Some(fraction) => fraction <= overlap_bar,
            None => true,
        };
    }
    true
}

/// [`append_superseded_pair_on`] with `snapshot` merged into the retired id's
/// event: what a section that is leaving the catalogue looked like, read
/// before its row is deleted.
pub(super) fn append_superseded_pair_with_on(
    conn: &rusqlite::Connection,
    old_id: &str,
    new_id: &str,
    overlap_fraction: Option<f64>,
    mut snapshot: serde_json::Map<String, serde_json::Value>,
) -> rusqlite::Result<(i64, i64)> {
    snapshot.insert("superseded_by".into(), serde_json::json!(new_id));
    snapshot.insert(
        "overlap_fraction".into(),
        serde_json::json!(overlap_fraction),
    );
    let old_details = serde_json::Value::Object(snapshot).to_string();
    let new_details = serde_json::json!({
        "supersedes": old_id,
        "overlap_fraction": overlap_fraction,
    })
    .to_string();
    let old_event = write_change_on(
        conn,
        ChangeDraft::new(old_id, KIND_SUPERSEDED, Actor::Athlete).details(Some(old_details)),
    )?;
    let new_event = write_change_on(
        conn,
        ChangeDraft::new(new_id, KIND_SUPERSEDED, Actor::Athlete).details(Some(new_details)),
    )?;
    Ok((old_event, new_event))
}

impl PersistentEngine {
    /// The generation the stored catalogue was cut under, when it disagrees
    /// with the live config. None on a catalogue nothing has saved yet, and
    /// None while the two agree.
    ///
    /// A seeded generation names the detector and not its parameters, so it is
    /// compared on method alone. Reading its sentinel digest as a real one
    /// would tell every migrating user their algorithm changed, including the
    /// ones staying on the detector they already had.
    pub fn detector_generation_change(&self) -> Option<(DetectorGeneration, DetectorGeneration)> {
        let stored = stored_generation_on(&self.db)?;
        let live = DetectorGeneration {
            method: super::DETECTOR_METHOD.to_string(),
            digest: super::section_config_digest(&self.section_config),
        };
        let changed = if stored.digest == PRE_LEDGER_DIGEST {
            stored.method != live.method
        } else {
            stored != live
        };
        changed.then_some((stored, live))
    }

    /// Milestone the outgoing shape and append `algorithm_changed`. Returns the
    /// event row id.
    pub fn record_section_algorithm_change(
        &mut self,
        section_id: &str,
        prior_polyline: Option<&[GpsPoint]>,
        from: Option<&DetectorGeneration>,
        to: &DetectorGeneration,
    ) -> rusqlite::Result<i64> {
        record_algorithm_change_on(&self.db, section_id, prior_polyline, from, to)
    }

    /// Append the `superseded` pair linking a retired id to its replacement.
    pub fn record_section_superseded(
        &mut self,
        old_id: &str,
        new_id: &str,
        overlap_fraction: Option<f64>,
    ) -> rusqlite::Result<(i64, i64)> {
        append_superseded_pair_on(&self.db, old_id, new_id, overlap_fraction, false)
    }

    /// [`Self::record_section_superseded`] for a pair the athlete chose, which
    /// a later edit of the covering line never un-hides.
    pub(super) fn record_section_supersession_chosen(
        &mut self,
        old_id: &str,
        new_id: &str,
        overlap_fraction: Option<f64>,
    ) -> rusqlite::Result<(i64, i64)> {
        append_superseded_pair_on(&self.db, old_id, new_id, overlap_fraction, true)
    }

    /// Store `polyline` as the next geometry version of `section_id` and
    /// prune per the retention policy. Returns the version number written.
    pub fn record_section_geometry(
        &mut self,
        section_id: &str,
        polyline: &[GpsPoint],
        milestone: bool,
        reference: Option<(&str, u32, u32, bool)>,
    ) -> rusqlite::Result<i64> {
        record_geometry_on(&self.db, section_id, polyline, milestone, reference)
    }

    /// Store the line of every geometry version cut from this activity's
    /// stream, so the versions stay readable once the stream is deleted.
    ///
    /// An exact version drops its blob because the stream can rebuild it, and
    /// `section_geometry` has no foreign key to the stream, so the row would
    /// outlive what it is read from. Returns how many versions were written.
    /// A version that already carries a blob, or whose stream no longer
    /// rebuilds it, is left as it is.
    pub fn materialise_geometry_cut_from(&self, activity_id: &str) -> rusqlite::Result<usize> {
        store_geometry_cut_from_on(&self.db, activity_id, false)
    }

    /// Store the line of every version cut from this activity's stream while
    /// the stream still holds it, and mark each orphaned: the stream is about
    /// to be replaced or withdrawn, so the range no longer names the line it
    /// was cut from. `settle_orphaned_references_on` makes one exact again if
    /// the same stream returns.
    pub(in crate::persistence) fn orphan_geometry_cut_from(
        &self,
        activity_id: &str,
    ) -> rusqlite::Result<usize> {
        store_geometry_cut_from_on(&self.db, activity_id, true)
    }

    /// One stored geometry version with the reference it was sliced from:
    /// `(polyline, Some((activity, start, end)))` for an exact version, `None`
    /// reference for an averaged one. None when the version is absent, pruned,
    /// or carries an unknown encoding.
    pub fn section_geometry_version(
        &self,
        section_id: &str,
        version: i64,
    ) -> Option<(Vec<GpsPoint>, Option<SliceReference>)> {
        pooled::section_geometry_version(&self.db, section_id, version)
    }

    /// Decode one stored geometry version. None when the version is absent,
    /// pruned, or carries an unknown encoding.
    pub fn section_geometry_polyline(
        &self,
        section_id: &str,
        version: i64,
    ) -> Option<Vec<GpsPoint>> {
        self.section_geometry_version(section_id, version)
            .map(|(polyline, _)| polyline)
    }

    /// Every section that left the catalogue through a fired retirement and
    /// still has a ledger, newest departure first.
    pub fn retired_sections(&self) -> Vec<RetiredSection> {
        pooled::retired_sections(&self.db)
    }

    /// Visible changes on live sections in the last `days`, newest first:
    /// the re-cuts, splits, restores and reverts a feed can point at. A
    /// section's birth and its record re-basing are not changes to it.
    pub fn recent_section_changes(&self, days: u32) -> Vec<SectionChange> {
        pooled::recent_section_changes(&self.db, days)
    }

    /// Every live section born as a split sibling, with its parent and
    /// discriminator. The newest birth row wins when a section was carved
    /// more than once.
    pub fn section_lineages(&self) -> Vec<SectionLineage> {
        pooled::section_lineages(&self.db)
    }

    /// The surviving versions of one section, oldest first, polylines
    /// excluded.
    pub fn section_geometry_versions(&self, section_id: &str) -> Vec<SectionGeometryVersion> {
        pooled::section_geometry_versions(&self.db, section_id)
    }

    /// Append one change the athlete made, at the current time. Returns the
    /// event row id.
    pub fn append_section_history(
        &mut self,
        section_id: &str,
        kind: &str,
        details: Option<&str>,
        geometry_version: Option<i64>,
    ) -> rusqlite::Result<i64> {
        write_change_on(
            &self.db,
            ChangeDraft::new(section_id, kind, Actor::Athlete)
                .details(details.map(str::to_string))
                .version(geometry_version),
        )
    }

    /// [`Self::append_section_history`] at `at`, for a change which happened
    /// before this call.
    #[doc(hidden)]
    pub fn append_section_history_at(
        &mut self,
        section_id: &str,
        kind: &str,
        details: Option<&str>,
        geometry_version: Option<i64>,
        at: &str,
    ) -> rusqlite::Result<i64> {
        write_change_on(
            &self.db,
            ChangeDraft::new(section_id, kind, Actor::Athlete)
                .details(details.map(str::to_string))
                .version(geometry_version)
                .at(Some(at)),
        )
    }

    /// Every event of one section, oldest first.
    pub fn section_history(&self, section_id: &str) -> Vec<SectionHistoryEvent> {
        pooled::section_history(&self.db, section_id)
    }

    /// Ledger rows with display names and availability for split links.
    pub fn linked_section_history(&self, section_id: &str) -> Vec<crate::FfiSectionHistoryEvent> {
        self.ensure_named_overlay();
        pooled::linked_section_history(&self.db, section_id, &self.named_overlay_cached_names())
    }

    /// Pin `section_id` at a stored geometry version. Returns false without
    /// writing when that version does not exist (absent or already pruned) -
    /// a pin must always be restorable.
    pub fn pin_section_geometry(
        &mut self,
        section_id: &str,
        version: i64,
    ) -> rusqlite::Result<bool> {
        let exists: bool = self.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM section_geometry WHERE section_id = ? AND version = ?)",
            params![section_id, version],
            |row| row.get(0),
        )?;
        if !exists {
            return Ok(false);
        }
        self.db.execute(
            "INSERT INTO section_pins (section_id, version) VALUES (?, ?)
             ON CONFLICT(section_id) DO UPDATE SET
                 version = excluded.version, created_at = datetime('now')",
            params![section_id, version],
        )?;
        Ok(true)
    }

    /// Drop the pin; the formerly pinned version becomes prunable on the
    /// next geometry write like any other.
    #[doc(hidden)]
    pub fn unpin_section_geometry(&mut self, section_id: &str) -> rusqlite::Result<()> {
        self.db.execute(
            "DELETE FROM section_pins WHERE section_id = ?",
            params![section_id],
        )?;
        super::waiting::clear_held(&self.db, section_id)?;
        Ok(())
    }

    /// The athlete's unpin: the pin goes and one row says so. A section with
    /// no pin changes nothing. Trim, merge and delete drop the pin through
    /// `drop_section_pin` and write no such row.
    pub fn unpin_section_by_athlete(&mut self, section_id: &str) -> rusqlite::Result<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let dropped = tx.execute(
            "DELETE FROM section_pins WHERE section_id = ?",
            params![section_id],
        )?;
        if dropped > 0 {
            write_change_on(
                &tx,
                ChangeDraft::new(section_id, KIND_UNPINNED, Actor::Athlete),
            )?;
        }
        tx.commit()
    }

    /// Pin a section at the version that draws its current line, writing that
    /// version first when none does (with the reference triple where the row
    /// has one). A section already pinned keeps its pin and its version.
    /// Statements join whatever transaction is open on the connection.
    pub(crate) fn pin_at_current_geometry(&self, section_id: &str) -> Result<(), String> {
        if pooled::pinned_section_version(&self.db, section_id).is_some() {
            return Ok(());
        }
        type Row = (bool, Option<String>, Option<u32>, Option<u32>, bool);
        let (consensus, activity_id, start, end, reversed): Row = self
            .db
            .query_row(
                "SELECT geometry_source IS 'consensus', representative_activity_id,
                        rep_start_index, rep_end_index, rep_reversed
                 FROM sections WHERE id = ?",
                params![section_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .map_err(|e| e.to_string())?;
        // An averaged line belongs to no activity, so it is kept whole.
        let reference = geometry::reference(activity_id.as_deref(), start, end, reversed)
            .filter(|_| !consensus);
        let line = geometry::stored_line(&self.db, section_id)?;
        let version = record_archived_geometry_on(&self.db, section_id, &line, reference)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Section {section_id} has no line to pin"))?;
        self.db
            .execute(
                "INSERT INTO section_pins (section_id, version) VALUES (?, ?)
                 ON CONFLICT(section_id) DO UPDATE SET
                     version = excluded.version, created_at = datetime('now')",
                params![section_id, version],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Drop a section's pin. Every promotion mutation calls this: a user who
    /// accepts (one or all), trims, expands, resets, merges
    /// or re-references a section has taken it over, and a pin that then holds
    /// an older line would fight the edit they just made. Attaching a ride by
    /// hand leaves the line alone, so it keeps the pin.
    pub(crate) fn drop_section_pin(&self, section_id: &str) {
        let _ = self.db.execute(
            "DELETE FROM section_pins WHERE section_id = ?",
            params![section_id],
        );
        let _ = super::waiting::clear_held(&self.db, section_id);
    }

    /// Copy every readable row a rebuild cannot re-derive out of a quarantined
    /// database into this one. Best effort, row by row, so one torn page costs
    /// its rows and nothing else.
    ///
    /// Every Record, Identity and Device table in the declaration comes across,
    /// the id registry included, since this is the same library. Geometry
    /// and user-owned sections need their own treatment because those tables
    /// are classed Derived but carry durable athlete decisions.
    ///
    /// A file that predates the drop of the cutover archive tables has its
    /// archived states converted into the ledger, as opening it would have.
    ///
    /// The rides no source serves again come across whole, as a derived clear
    /// keeps them, with their members on the salvaged sections. Every other
    /// junction row is left behind: its ride comes back with the next sync, and
    /// the ingest attach tier (`attach_stored_activity`) matches each re-synced
    /// activity against the whole catalogue, custom sections included, so the
    /// members come back as the library does.
    ///
    /// A file at this build's version owes the rest of its readable rows, the
    /// catalogue and the derived tables with the kept rides among them, to a
    /// copy that runs once the engine is open (`library::carry`), so the
    /// rebuild downloads only what could not be read and the open does not
    /// wait for it. The originals and recordings come inside the open, so a
    /// kept ride the copy cannot bring is still rebuilt from them, and every
    /// source stays until that copy ends. An older file's catalogue rows have
    /// not had the data steps of the migrations between, so it keeps the
    /// salvage above alone.
    pub fn salvage_ledger_from(&self, corrupt_path: &str) -> SalvageCounts {
        // Taken before the quarantined file opens so it drops after the
        // connection closes: every read below runs under it, and the
        // suspension waits for the salvage to end.
        let Some(_read) = crate::persistence::suspension::begin_read() else {
            log::warn!("veloqrs: [salvage] Refused while the engine is suspended");
            return SalvageCounts::unreadable();
        };
        begin_writes();
        let Some(src) = open_quarantined(corrupt_path) else {
            return SalvageCounts::unreadable();
        };
        // A file with a ruined header opens lazily and only fails on its first
        // read, which every table reader below would turn into zero rows.
        if src
            .query_row("SELECT COUNT(*) FROM sqlite_master", [], |row| {
                row.get::<_, i64>(0)
            })
            .is_err()
        {
            log::warn!("veloqrs: [salvage] The quarantined file's schema cannot be read");
            return SalvageCounts::unreadable();
        }
        let version_of = |conn: &rusqlite::Connection| -> i32 {
            schema_info::get_integer(conn, "schema_version")
                .ok()
                .flatten()
                .and_then(|v| i32::try_from(v).ok())
                .unwrap_or(0)
        };
        let schema_from = version_of(&src);
        let same_version = schema_from > 0 && schema_from == version_of(&self.db);
        let copy_owed = same_version
            && match crate::persistence::library::carry::owe(&self.db, corrupt_path) {
                Ok(()) => true,
                Err(error) => {
                    log::warn!("veloqrs: [salvage] could not owe the catalogue copy: {error}");
                    false
                }
            };
        let mut counts = self.salvage_by_class(&src, copy_owed);
        if let Ok(rows) = pending_baselines_on(&self.db) {
            for row in rows {
                if let Err(error) = seed_one_baseline_on(&self.db, row, schema_from, None) {
                    log::warn!("veloqrs: could not seed salvaged section geometry: {error}");
                }
            }
        }
        // The archive an older build wrote lives in no declared table, so
        // nothing above copied it; it is read from the source and converted
        // against the ledger rows just salvaged.
        if let Err(error) =
            crate::persistence::cutover::carry_legacy_archive_between(&src, &self.db)
        {
            log::warn!("veloqrs: could not salvage the cutover archive: {error}");
        }
        counts.storage_full = writes_ran_out_of_space();
        counts
    }

    /// The salvage of a file at any version: the tables no source serves
    /// again, class by class, and the rides a derived clear keeps. With a
    /// catalogue copy owed the rides are left to it, sources and all.
    fn salvage_by_class(&self, src: &rusqlite::Connection, copy_owed: bool) -> SalvageCounts {
        let records = salvage_declared_records(src, &self.db);
        let unread_of = |table: &str| records[table].1.unread;
        // The table declaration decides which unread rows are the athlete's
        // and on which line they land, so a table added there is reported
        // without this list being touched.
        let unread_under = |wanted: crate::persistence::tables::Loss| -> usize {
            records
                .iter()
                .filter(|(table, _)| {
                    crate::persistence::tables::declaration_of(table).and_then(|t| t.loss())
                        == Some(wanted)
                })
                .map(|(_, (_, reading))| reading.unread)
                .sum()
        };
        let (settings, settings_unread) = salvage_settings(src, &self.db);
        salvage_received_events(src, &self.db);
        let needs_name_promotion = schema_info::get(src, "named_backfill_done")
            .ok()
            .flatten()
            .is_none();
        let promoted_names = if needs_name_promotion {
            PersistentEngine::promote_legacy_named_rows(src, &self.db, false).unwrap_or(0)
        } else {
            0
        };
        let predicate = owned_section_predicate(src, &self.db);
        let (sections, sections_unread) = if predicate.is_empty() {
            (0, 0)
        } else {
            let (written, reading) = salvage_table_read(src, &self.db, "sections", &predicate);
            (written, reading.unread)
        };
        let rides = if copy_owed {
            RideSalvage {
                carried: originals_owed_a_rebuild(&self.db),
                lost: Vec::new(),
                ..RideSalvage::default()
            }
        } else {
            salvage_kept_rides(src, &self.db)
        };
        SalvageCounts {
            history: records["section_history"].0,
            geometry: records["section_geometry"].0,
            pins: records["section_pins"].0,
            sections,
            intents: records["section_intents"].0 + promoted_names,
            recordings: records["recordings"].0,
            route_names: records["route_names"].0,
            rides_carried: rides.carried,
            rides_lost: rides.lost.len(),
            losses: rides.lost,
            settings,
            settings_unread,
            unread: UnreadCounts {
                history: unread_of("section_history"),
                geometry: unread_of("section_geometry"),
                pins: unread_of("section_pins"),
                sections: sections_unread,
                intents: unread_of("section_intents"),
                recordings: unread_of("recordings"),
                route_names: unread_of("route_names"),
                details: unread_under(crate::persistence::tables::Loss::Details),
                lifts: unread_under(crate::persistence::tables::Loss::Lifts),
                files: unread_under(crate::persistence::tables::Loss::Files),
                others: unread_under(crate::persistence::tables::Loss::Other),
                unrefillable: 0,
            },
            storage_full: false,
        }
    }

    /// The pinned version of one section, if any.
    pub fn pinned_section_version(&self, section_id: &str) -> Option<i64> {
        pooled::pinned_section_version(&self.db, section_id)
    }
}

/// The details key a writer sets when it judged a row's `around` list against
/// every line the change moved. A row without it predates that judgement, and
/// the read keeps only the rides on the line of the row's own version.
pub(crate) const AROUND_JUDGED: &str = "around_judged";

pub(crate) mod pooled;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::PersistentEngine;
    use tempfile::TempDir;

    fn retired_row(id: &str, into: Option<&str>) -> RetiredSection {
        RetiredSection {
            section_id: id.into(),
            kind: "merged".into(),
            at: "2026-01-01T00:00:00Z".into(),
            into: into.map(str::to_string),
            versions: Vec::new(),
            name: None,
            distance_meters: None,
            visit_count: None,
            restorable_version: None,
        }
    }

    #[test]
    fn a_merge_survivor_that_retired_resolves_to_the_live_end_of_the_chain() {
        let mut rows = vec![
            retired_row("a", Some("b")),
            retired_row("b", Some("c")),
            retired_row("d", Some("e")),
            retired_row("f", Some("g")),
            retired_row("g", Some("f")),
            retired_row("h", Some("c")),
            retired_row("i", None),
        ];
        pooled::resolve_survivors(&mut rows, |id| id == "c");
        let into: Vec<Option<&str>> = rows.iter().map(|r| r.into.as_deref()).collect();
        assert_eq!(
            into,
            [Some("c"), Some("c"), None, None, None, Some("c"), None],
            "a chain through a retired survivor ends at the live one; a chain ending in nothing live, or looping, names none"
        );
    }

    #[test]
    fn every_declared_record_identity_and_device_table_enters_quarantine_salvage() {
        let src = rusqlite::Connection::open_in_memory().unwrap();
        let dst = rusqlite::Connection::open_in_memory().unwrap();
        for class in [
            crate::persistence::tables::TableClass::Record,
            crate::persistence::tables::TableClass::Identity,
            crate::persistence::tables::TableClass::Device,
        ] {
            for table in crate::persistence::tables::tables_of(class) {
                let create = format!("CREATE TABLE {table} (value TEXT)");
                src.execute(&create, []).unwrap();
                dst.execute(&create, []).unwrap();
                src.execute(&format!("INSERT INTO {table} VALUES ('owned')"), [])
                    .unwrap();
            }
        }
        let counts = salvage_declared_records(&src, &dst);
        for class in [
            crate::persistence::tables::TableClass::Record,
            crate::persistence::tables::TableClass::Identity,
            crate::persistence::tables::TableClass::Device,
        ] {
            for table in crate::persistence::tables::tables_of(class) {
                assert_eq!(counts[table].0, 1, "{table} must be copied");
                let count: i64 = dst
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get(0)
                    })
                    .unwrap();
                assert_eq!(count, 1, "{table} must reach the new database");
            }
        }
    }

    /// Scenario: a damaged library holds three received events: one from an
    /// account another has since replaced, paired with a ride; one from the
    /// connected account; and one whose row cannot be read.
    /// Expected behaviour: the rebuild keeps the first two with their account
    /// and departure, and fills their typed columns again. The departed one
    /// cannot be fetched again, so dropping it would lose it.
    #[test]
    fn a_rebuild_keeps_every_readable_received_event_with_its_account() {
        let src = PersistentEngine::in_memory().expect("damaged library");
        src.db
            .execute_batch(
                r#"
                INSERT INTO calendar_event_bodies
                    (event_id, date, raw, updated_at, account_ref, departed_at)
                VALUES
                    ('9101', 1767312000,
                     '{"id":9101,"category":"WORKOUT","type":"Ride","name":"Ridge climbs","start_date_local":"2026-01-02T00:00:00","paired_activity_id":"r55"}',
                     5, 'a1', 300),
                    ('9102', 1767398400,
                     '{"id":9102,"category":"WORKOUT","type":"Run","name":"Harbour tempo","start_date_local":"2026-01-03T07:30:00"}',
                     6, 'a2', NULL),
                    ('9103', 1767484800, CAST(x'ff' AS TEXT), 7, 'a2', NULL);
                "#,
            )
            .expect("seed the damaged library");
        let dst = PersistentEngine::in_memory().expect("fresh library");

        dst.salvage_by_class(&src.db, false);

        type Kept = (
            String,
            Option<String>,
            Option<i64>,
            Option<String>,
            Option<String>,
            Option<String>,
            i64,
        );
        let kept: Vec<Kept> = dst
            .db
            .prepare(
                "SELECT event_id, account_ref, departed_at, first_day, starts_at, paired_ref,
                        reader_version
                 FROM calendar_event_bodies ORDER BY event_id",
            )
            .unwrap()
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                ))
            })
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let version = crate::persistence::calendar_store::READER_VERSION;
        assert_eq!(
            kept,
            [
                (
                    "9101".to_string(),
                    Some("a1".to_string()),
                    Some(300),
                    Some("2026-01-02".to_string()),
                    None,
                    Some("r55".to_string()),
                    version,
                ),
                (
                    "9102".to_string(),
                    Some("a2".to_string()),
                    None,
                    Some("2026-01-03".to_string()),
                    Some("07:30".to_string()),
                    None,
                    version,
                ),
            ]
        );
    }

    /// A 1,000 m section `s1` and one traversal per `(activity, sport,
    /// direction, lap_time, coverage)`, each activity added under its sport.
    fn section_with_laps(laps: &[(&str, &str, &str, f64, Option<f64>)]) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at)
                 VALUES ('s1', 'auto', 'Climb', 'Ride', '[]', 1000.0, 0, 1,
                    '2026-01-01T00:00:00Z')",
                [],
            )
            .expect("section");
        for (activity, sport, direction, lap_time, coverage) in laps {
            if engine.get_gps_track(activity).is_none() {
                engine
                    .add_activity(activity.to_string(), ride(), sport.to_string())
                    .expect("add_activity");
            }
            let start: i64 = engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM section_activities WHERE activity_id = ?",
                    params![activity],
                    |row| row.get(0),
                )
                .expect("count");
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, lap_time, lap_pace, coverage)
                     VALUES ('s1', ?1, ?2, ?3, ?3 + 10, 1000.0, ?4, 1000.0 / ?4, ?5)",
                    params![activity, direction, start * 20, lap_time, coverage],
                )
                .expect("traversal");
        }
        engine
    }

    fn rebased_rows(conn: &rusqlite::Connection) -> Vec<serde_json::Value> {
        let mut stmt = conn
            .prepare("SELECT details FROM section_history WHERE kind = 'pr_rebased' ORDER BY id")
            .expect("prepare");
        stmt.query_map([], |row| row.get::<_, String>(0))
            .expect("query")
            .filter_map(Result::ok)
            .map(|d| serde_json::from_str(&d).expect("json"))
            .collect()
    }

    /// The era a re-cut carried, one record per sport and direction.
    fn era(records: &[(&str, &str, &str, f64)]) -> String {
        let prs: Vec<serde_json::Value> = records
            .iter()
            .map(|(sport, direction, activity, time)| {
                serde_json::json!({
                    "sport": sport,
                    "direction": direction,
                    "activity_id": activity,
                    "time": time,
                })
            })
            .collect();
        serde_json::json!({ "prs": prs }).to_string()
    }

    /// The era as a build that keyed the record by sport alone stored it.
    fn era_by_sport(records: &[(&str, &str, f64)]) -> String {
        let prs: serde_json::Map<String, serde_json::Value> = records
            .iter()
            .map(|(sport, activity, time)| {
                (
                    sport.to_string(),
                    serde_json::json!({ "activity_id": activity, "time": time }),
                )
            })
            .collect();
        serde_json::json!({ "prs": prs }).to_string()
    }

    fn key(sport: &str, direction: &str) -> (String, String) {
        (sport.to_string(), direction.to_string())
    }

    /// Scenario: a section is run in about four minutes and ridden in about
    /// one. A re-cut lands a faster run.
    ///
    /// Expected behaviour: the record is held within one sport, so the
    /// ledger says the run record moved from 250 s to 240 s and says nothing
    /// about the ride, which never was the run's record.
    #[test]
    fn a_rebase_compares_each_sport_with_its_own_record() {
        let engine = section_with_laps(&[
            ("run1", "Run", "same", 250.0, Some(1.0)),
            ("run2", "Run", "same", 240.0, Some(1.0)),
            ("ride1", "Ride", "same", 65.0, Some(1.0)),
            ("ride2", "Ride", "same", 70.0, Some(1.0)),
        ]);
        let before = era(&[
            ("Run", "same", "run1", 250.0),
            ("Ride", "same", "ride1", 65.0),
        ]);

        record_pr_rebase_on(&engine.db, "s1", Some(&before)).expect("rebase");

        let rows = rebased_rows(&engine.db);
        assert_eq!(rows.len(), 1, "one sport's record moved: {rows:?}");
        assert_eq!(rows[0]["sport"], "Run");
        assert_eq!(rows[0]["direction"], "same");
        assert_eq!(rows[0]["from_time"], 250.0);
        assert_eq!(rows[0]["to_time"], 240.0);
        assert_eq!(rows[0]["to_activity_id"], "run2");
    }

    /// Scenario: one section ridden up in 600 s and 580 s and down in 200 s
    /// and 210 s, all rides. The era before a re-cut held the 600 s climb.
    ///
    /// Expected behaviour: a reverse traversal is a different effort, so each
    /// direction holds its own record, and the ledger says the climb moved
    /// from 600 s to 580 s without naming the descent as the climb's record.
    #[test]
    fn a_rebase_compares_each_direction_with_its_own_record() {
        let engine = section_with_laps(&[
            ("up1", "Ride", "same", 600.0, Some(1.0)),
            ("up2", "Ride", "same", 580.0, Some(1.0)),
            ("down1", "Ride", "reverse", 200.0, Some(1.0)),
            ("down2", "Ride", "reverse", 210.0, Some(1.0)),
        ]);

        let prs = current_prs_on(&engine.db, "s1");
        assert_eq!(prs.len(), 2, "{prs:?}");
        assert_eq!(prs[&key("Ride", "same")], ("up2".to_string(), 580.0));
        assert_eq!(prs[&key("Ride", "reverse")], ("down1".to_string(), 200.0));

        let before = era(&[
            ("Ride", "same", "up1", 600.0),
            ("Ride", "reverse", "down1", 200.0),
        ]);
        record_pr_rebase_on(&engine.db, "s1", Some(&before)).expect("rebase");

        let rows = rebased_rows(&engine.db);
        assert_eq!(rows.len(), 1, "only the climb's record moved: {rows:?}");
        assert_eq!(rows[0]["sport"], "Ride");
        assert_eq!(rows[0]["direction"], "same");
        assert_eq!(rows[0]["from_activity_id"], "up1");
        assert_eq!(rows[0]["from_time"], 600.0);
        assert_eq!(rows[0]["to_activity_id"], "up2");
        assert_eq!(rows[0]["to_time"], 580.0);
    }

    /// Scenario: a re-cut touches only the descent laps, so the descent
    /// record moves and the climb's does not.
    ///
    /// Expected behaviour: the one row written is the descent's, labelled
    /// reverse, and the climb's record is left unnarrated.
    #[test]
    fn a_descent_that_moves_is_not_written_as_the_climbs_move() {
        let engine = section_with_laps(&[
            ("up1", "Ride", "same", 600.0, Some(1.0)),
            ("up2", "Ride", "same", 580.0, Some(1.0)),
            ("down1", "Ride", "reverse", 190.0, Some(1.0)),
            ("down2", "Ride", "reverse", 210.0, Some(1.0)),
        ]);
        let before = era(&[
            ("Ride", "same", "up2", 580.0),
            ("Ride", "reverse", "down1", 200.0),
        ]);

        record_pr_rebase_on(&engine.db, "s1", Some(&before)).expect("rebase");

        let rows = rebased_rows(&engine.db);
        assert_eq!(rows.len(), 1, "{rows:?}");
        assert_eq!(rows[0]["direction"], "reverse");
        assert_eq!(rows[0]["from_time"], 200.0);
        assert_eq!(rows[0]["to_time"], 190.0);
    }

    /// Scenario: the era was written by a build that held one record per
    /// sport, the fastest lap in either direction, and a lone outing counted.
    ///
    /// Expected behaviour: that snapshot was judged by another rule, so
    /// nothing is compared against it and no move is invented, neither the
    /// descent as the climb's record nor a lone outing's record vanishing.
    #[test]
    fn a_snapshot_keyed_by_sport_alone_invents_no_move() {
        let engine = section_with_laps(&[
            ("up1", "Ride", "same", 600.0, Some(1.0)),
            ("up2", "Ride", "same", 580.0, Some(1.0)),
            ("down1", "Ride", "reverse", 200.0, Some(1.0)),
            ("down2", "Ride", "reverse", 210.0, Some(1.0)),
            ("run1", "Run", "same", 900.0, Some(1.0)),
        ]);
        let before = era_by_sport(&[("Ride", "down1", 200.0), ("Run", "run1", 900.0)]);

        record_pr_rebase_on(&engine.db, "s1", Some(&before)).expect("rebase");

        assert_eq!(rebased_rows(&engine.db), Vec::<serde_json::Value>::new());
    }

    /// Scenario: a section ridden once, and run once in two laps.
    ///
    /// Expected behaviour: an outing with nothing beside it has beaten
    /// nothing, so neither sport holds a record, and a lapped session cannot
    /// hold one against itself.
    #[test]
    fn a_lone_outing_holds_no_record() {
        let engine = section_with_laps(&[
            ("ride1", "Ride", "same", 65.0, Some(1.0)),
            ("run1", "Run", "same", 250.0, Some(1.0)),
            ("run1", "Run", "same", 260.0, Some(1.0)),
        ]);

        assert!(current_prs_on(&engine.db, "s1").is_empty());
        let snap = serde_json::Value::Object(engine.section_era_snapshot("s1"));
        assert_eq!(snap["prs"], serde_json::json!([]));
    }

    /// Scenario: the fastest included row covers 59 per cent of the section,
    /// and a `partial` row is shorter still.
    ///
    /// Expected behaviour: neither is a traversal the record can be taken
    /// from, so the record is still the full lap and no move is written.
    #[test]
    fn a_fragment_does_not_move_the_record() {
        let engine = section_with_laps(&[
            ("full", "Ride", "same", 98.0, Some(1.0)),
            ("slow", "Ride", "same", 110.0, Some(1.0)),
            ("frag", "Ride", "same", 44.0, Some(0.59)),
            ("part", "Ride", "partial", 40.0, None),
        ]);
        let before = era(&[("Ride", "same", "full", 98.0)]);

        record_pr_rebase_on(&engine.db, "s1", Some(&before)).expect("rebase");

        assert_eq!(rebased_rows(&engine.db), Vec::<serde_json::Value>::new());
    }

    /// Scenario: a section is run once, ridden once in full, ridden once in
    /// three laps, crossed once on a 50 per cent fragment, and ridden once
    /// faster but excluded. Detection then dissolves or re-cuts it and
    /// snapshots the era.
    ///
    /// Expected behaviour: the snapshot holds only the records, each from an
    /// included full traversal that beats another outing in its sport and
    /// direction; the lone run holds none.
    #[test]
    fn the_era_snapshot_keeps_one_full_lap_record_per_sport_and_direction() {
        let engine = section_with_laps(&[
            ("run1", "Run", "same", 250.0, Some(1.0)),
            ("ride1", "Ride", "same", 65.0, Some(1.0)),
            ("loop", "Ride", "same", 70.0, Some(1.0)),
            ("loop", "Ride", "same", 71.0, Some(1.0)),
            ("loop", "Ride", "same", 72.0, Some(1.0)),
            ("frag", "Ride", "same", 30.0, Some(0.5)),
            ("hidden", "Ride", "same", 40.0, Some(1.0)),
            ("back1", "Ride", "reverse", 80.0, Some(1.0)),
            ("back2", "Ride", "reverse", 85.0, Some(1.0)),
        ]);
        engine
            .db
            .execute(
                "UPDATE section_activities SET excluded = 1 WHERE activity_id = 'hidden'",
                [],
            )
            .expect("exclude");

        let snap = serde_json::Value::Object(engine.section_era_snapshot("s1"));

        assert_eq!(
            snap["prs"],
            serde_json::json!([
                { "sport": "Ride", "direction": "reverse", "activity_id": "back1", "time": 80.0 },
                { "sport": "Ride", "direction": "same", "activity_id": "ride1", "time": 65.0 },
            ])
        );
        let keys: Vec<&String> = snap.as_object().expect("object").keys().collect();
        assert_eq!(keys, vec!["prs"]);
    }

    /// Scenario: two rides tie at the fastest lap time, and a run's two tied
    /// fastest laps belong to one lapped session that beats another run.
    ///
    /// Expected behaviour: a tie between outings beats nobody, so the ride
    /// holds no record; two tied laps of one outing are that outing's record.
    #[test]
    fn a_tie_between_outings_holds_no_record() {
        let engine = section_with_laps(&[
            ("act_b", "Ride", "same", 60.0, Some(1.0)),
            ("act_a", "Ride", "same", 60.0, Some(1.0)),
            ("run_a", "Run", "same", 200.0, Some(1.0)),
            ("run_a", "Run", "same", 200.0, Some(1.0)),
            ("run_b", "Run", "same", 210.0, Some(1.0)),
        ]);

        let prs = current_prs_on(&engine.db, "s1");
        assert_eq!(prs.len(), 1, "{prs:?}");
        assert_eq!(prs[&key("Run", "same")], ("run_a".to_string(), 200.0));
    }

    /// A line long enough that the version below is an interior slice of it.
    fn ride() -> Vec<GpsPoint> {
        (0..80)
            .map(|i| GpsPoint {
                latitude: 46.2 + f64::from(i) * 0.000_09,
                longitude: 7.36 + f64::from(i) * 0.000_11,
                elevation: None,
            })
            .collect()
    }

    fn engine_with_ride() -> (PersistentEngine, TempDir, Vec<GpsPoint>) {
        let dir = TempDir::new().expect("tempdir");
        let mut engine =
            PersistentEngine::new(dir.path().join("history.db").to_str().expect("utf-8"))
                .expect("open engine");
        engine
            .add_activity("a1".to_string(), ride(), "Ride".to_string())
            .expect("add_activity");
        let stored = engine.get_gps_track("a1").expect("stored track");
        (engine, dir, stored)
    }

    fn versions(conn: &rusqlite::Connection, section_id: &str) -> Vec<i64> {
        let mut stmt = conn
            .prepare("SELECT version FROM section_geometry WHERE section_id = ? ORDER BY version")
            .expect("prepare");
        let rows = stmt
            .query_map(params![section_id], |row| row.get::<_, i64>(0))
            .expect("query");
        rows.filter_map(|r| r.ok()).collect()
    }

    /// A line that really did change still lands as a new milestone version.
    #[test]
    fn a_milestone_of_a_changed_line_writes_a_new_version() {
        let (engine, _dir, stored) = engine_with_ride();
        let line = stored[20..60].to_vec();
        record_geometry_on(&engine.db, "s1", &line, false, Some(("a1", 20, 60, false)))
            .expect("record");

        let moved = stored[24..64].to_vec();
        let milestoned = milestone_prior_geometry_on(&engine.db, "s1", Some(&moved))
            .expect("milestone")
            .expect("a version");

        assert_eq!(milestoned, 2);
        assert_eq!(versions(&engine.db, "s1"), vec![1, 2]);
    }

    fn north(metres: f64) -> Vec<GpsPoint> {
        (0..=10)
            .map(|i| GpsPoint::new(metres * f64::from(i) / 10.0 / 111_194.9, 0.0))
            .collect()
    }

    fn recut_row(conn: &rusqlite::Connection, version: i64, extra: &str) {
        write_change_on(
            conn,
            ChangeDraft::new("s1", "recut", Actor::Detector)
                .details(Some(format!(r#"{{"around_judged":true{extra}}}"#)))
                .version(Some(version)),
        )
        .expect("append");
    }

    fn lengths_by_version(engine: &PersistentEngine) -> Vec<(Option<f64>, Option<f64>)> {
        engine
            .linked_section_history("s1")
            .iter()
            .map(|event| {
                let summary = event.details.as_ref().and_then(|d| d.summary.as_ref());
                (
                    summary.and_then(|s| s.length_before),
                    summary.and_then(|s| s.length_after),
                )
            })
            .collect()
    }

    /// Seven versions of one section, lengths 1100 to 1700 m, leave versions
    /// 1, 5, 6 and 7 once the pruning has run.
    #[test]
    fn an_old_change_states_only_the_lengths_of_its_own_pair_once_its_line_is_pruned() {
        let (engine, _dir, _) = engine_with_ride();
        for version in 1..=7 {
            record_geometry_on(
                &engine.db,
                "s1",
                &north(1000.0 + 100.0 * f64::from(version as i32)),
                false,
                None,
            )
            .expect("record");
        }
        for version in 2..=7 {
            recut_row(&engine.db, version, "");
        }
        assert_eq!(versions(&engine.db, "s1"), vec![1, 5, 6, 7]);
        let read = lengths_by_version(&engine);
        for pruned in &read[..3] {
            assert_eq!(*pruned, (None, None), "a pruned row states no length");
        }
        let near = |value: Option<f64>, want: f64| (value.expect("a length") - want).abs() < 5.0;
        assert_eq!(
            read[3],
            (None, None),
            "the version it replaced is gone, and the nearest survivor is another line"
        );
        assert!(near(read[4].0, 1500.0) && near(read[4].1, 1600.0));
        assert!(near(read[5].0, 1600.0) && near(read[5].1, 1700.0));
    }

    #[test]
    fn a_measured_change_keeps_its_figures_when_both_lines_are_pruned() {
        let (engine, _dir, _) = engine_with_ride();
        for version in 1..=7 {
            record_geometry_on(
                &engine.db,
                "s1",
                &north(1000.0 + 100.0 * f64::from(version as i32)),
                false,
                None,
            )
            .expect("record");
        }
        recut_row(
            &engine.db,
            3,
            r#","measured":{"length_before":1200.0,"length_after":1300.0,"moved":"end"}"#,
        );
        let read = lengths_by_version(&engine);
        assert_eq!(read, vec![(Some(1200.0), Some(1300.0))]);
    }

    /// Scenario: a section forms on one line and a detect moves it 28 m to
    /// the side, then the older line is dropped from storage.
    /// Expected behaviour: the re-cut row names the offset and both stored
    /// versions; once the older line is gone it names the offset and the one
    /// version still stored.
    #[test]
    fn a_change_names_each_of_its_versions_only_while_its_line_is_stored() {
        let (engine, _dir, _) = engine_with_ride();
        record_geometry_on(&engine.db, "s1", &north(1000.0), false, None).expect("record");
        write_change_on(
            &engine.db,
            ChangeDraft::new("s1", "formed", Actor::Detector)
                .details(Some(r#"{"around_judged":true}"#.to_string()))
                .version(Some(1)),
        )
        .expect("formed");
        record_geometry_on(&engine.db, "s1", &north(1004.0), false, None).expect("record");
        recut_row(
            &engine.db,
            2,
            r#","measured":{"length_before":1000.0,"length_after":1004.0,"sideways_m":28.0}"#,
        );
        let recut = |engine: &PersistentEngine| {
            engine
                .linked_section_history("s1")
                .into_iter()
                .find(|event| event.kind == "recut")
                .and_then(|event| event.details?.summary)
                .expect("the re-cut's summary")
        };
        let both = recut(&engine);
        assert_eq!(
            (both.offset_metres, both.version_before, both.version_after),
            (Some(28.0), Some(1.0), Some(2.0))
        );
        engine
            .db
            .execute(
                "DELETE FROM section_geometry WHERE section_id = 's1' AND version = 1",
                [],
            )
            .expect("drop the older line");
        let one = recut(&engine);
        assert_eq!(
            (one.offset_metres, one.version_before, one.version_after),
            (Some(28.0), None, Some(2.0))
        );
    }

    /// Scenario: a section forms, then a detect re-cuts it longer, and a
    /// third line is stored that no row names.
    /// Expected behaviour: each version lists its length and the row that
    /// wrote it; the unnamed one lists the length of its stored line and no
    /// row.
    #[test]
    fn each_stored_version_lists_its_length_and_the_row_that_wrote_it() {
        let (engine, _dir, _) = engine_with_ride();
        record_geometry_on(&engine.db, "s1", &north(1000.0), false, None).expect("record");
        write_change_on(
            &engine.db,
            ChangeDraft::new("s1", "formed", Actor::Detector)
                .details(Some(r#"{"around_judged":true}"#.to_string()))
                .version(Some(1)),
        )
        .expect("formed");
        record_geometry_on(&engine.db, "s1", &north(1400.0), false, None).expect("record");
        recut_row(
            &engine.db,
            2,
            r#","measured":{"length_before":1000.0,"length_after":1390.0}"#,
        );
        record_geometry_on(&engine.db, "s1", &north(1600.0), false, None).expect("record");
        let listed = pooled::listed_geometry_versions(&engine.db, "s1", None);
        let read: Vec<(f64, Option<String>, bool)> = listed
            .iter()
            .map(|v| (v.version, v.event_kind.clone(), v.event_id.is_some()))
            .collect();
        assert_eq!(
            read,
            vec![
                (1.0, Some("formed".to_string()), true),
                (2.0, Some("recut".to_string()), true),
                (3.0, None, false),
            ]
        );
        let near = |value: Option<f64>, want: f64| (value.expect("a length") - want).abs() < 5.0;
        assert!(near(listed[0].length_metres, 1000.0), "{listed:?}");
        assert_eq!(
            listed[1].length_metres,
            Some(1390.0),
            "the row's own figure"
        );
        assert!(near(listed[2].length_metres, 1600.0), "{listed:?}");
    }

    #[test]
    fn a_row_whose_line_is_pruned_keeps_its_rides_listed_unless_judged() {
        let (engine, _dir, _) = engine_with_ride();
        for version in 1..=7 {
            record_geometry_on(
                &engine.db,
                "s1",
                &north(1000.0 + 100.0 * f64::from(version as i32)),
                false,
                None,
            )
            .expect("record");
        }
        write_change_on(
            &engine.db,
            ChangeDraft::new("s1", "recut", Actor::Detector)
                .details(Some(r#"{"around":["a1","a2"]}"#.to_string()))
                .version(Some(3)),
        )
        .expect("append");
        let events = engine.linked_section_history("s1");
        let around = &events[0].details.as_ref().expect("details").around;
        assert_eq!(around, &vec!["a1".to_string(), "a2".to_string()]);
    }

    /// Expected behaviour: a version a told row names stays readable however
    /// many lines are written after it, a quiet row's line goes as before.
    #[test]
    fn a_told_change_keeps_both_its_lines_across_later_writes() {
        let (engine, _dir, _) = engine_with_ride();
        let write = |n: i32| {
            record_geometry_on(
                &engine.db,
                "s1",
                &north(1000.0 + 100.0 * f64::from(n)),
                false,
                None,
            )
            .expect("record")
        };
        write(1);
        write(2);
        recut_row(&engine.db, 2, "");
        for n in 3..=9 {
            write(n);
        }
        let kept = versions(&engine.db, "s1");
        assert!(kept.contains(&1) && kept.contains(&2), "{kept:?}");
        assert!(
            kept.contains(&7) && kept.contains(&8) && kept.contains(&9),
            "{kept:?}"
        );
        assert_eq!(kept.len(), 5, "the unnamed middle goes: {kept:?}");
    }

    /// Expected behaviour: whatever order writes, told rows, pins and quiet
    /// marks come in, the birth line, the pin, every milestone, the newest
    /// three and every told line are still stored.
    #[test]
    fn retention_keeps_every_named_line_over_random_writes() {
        for seed in 1..=12u64 {
            let (engine, _dir, _) = engine_with_ride();
            let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
            let mut next = move |bound: u64| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                state % bound
            };
            let mut must: std::collections::BTreeSet<i64> = std::collections::BTreeSet::new();
            for step in 0..30 {
                let milestone = next(7) == 0;
                let v = record_geometry_on(
                    &engine.db,
                    "s1",
                    &north(1000.0 + 10.0 * f64::from(step)),
                    milestone,
                    None,
                )
                .expect("record");
                if v == 1 || milestone {
                    must.insert(v);
                }
                match next(4) {
                    0 => {
                        recut_row(&engine.db, v, "");
                        must.insert(v);
                    }
                    1 => {
                        engine
                            .db
                            .execute(
                                "INSERT OR REPLACE INTO section_pins (section_id, version) VALUES ('s1', ?)",
                                params![v],
                            )
                            .expect("pin");
                        must.retain(|kept| *kept != -1);
                        must.insert(v);
                    }
                    _ => {}
                }
                let stored = versions(&engine.db, "s1");
                let newest: Vec<i64> = stored.iter().rev().take(3).copied().collect();
                for want in must.iter().chain(newest.iter()) {
                    // A pin moved later releases the earlier one.
                    let pinned: Option<i64> = engine
                        .db
                        .query_row(
                            "SELECT version FROM section_pins WHERE section_id = 's1'",
                            [],
                            |r| r.get(0),
                        )
                        .ok();
                    let told: bool = engine
                        .db
                        .query_row(
                            "SELECT EXISTS (SELECT 1 FROM section_history WHERE section_id = 's1' AND quiet = 0 AND (geometry_version = ?1 OR before_version = ?1))",
                            params![want],
                            |r| r.get(0),
                        )
                        .expect("told");
                    let named = told || pinned == Some(*want) || *want == 1;
                    let milestoned: bool = engine
                        .db
                        .query_row(
                            "SELECT COALESCE((SELECT milestone FROM section_geometry WHERE section_id = 's1' AND version = ?), 0)",
                            params![want],
                            |r| r.get::<_, i64>(0).map(|m| m != 0),
                        )
                        .expect("milestone");
                    if named || milestoned || newest.contains(want) {
                        assert!(
                            stored.contains(want),
                            "seed {seed} step {step}: {want} lost from {stored:?}"
                        );
                    }
                }
            }
        }
    }

    /// The version the told change of the sequence test draws.
    const TOLD_AFTER: f64 = 2.0;

    /// What an activity is told about one change, with the section's two lines
    /// that change names.
    fn told_read(
        engine: &PersistentEngine,
        activity: &str,
        row: Option<f64>,
        step: &str,
    ) -> (ActivityLedgerChange, Vec<GpsPoint>, Vec<GpsPoint>) {
        let change = engine
            .activity_detail_data(activity, 1)
            .ledger_changes
            .into_iter()
            .find(|c| match row {
                Some(row) => c.event_id.0 == row as i64,
                // A restore numbers its rows again, so the change is told apart
                // by the line it drew.
                None => {
                    c.kind == "recut"
                        && c.summary
                            .as_ref()
                            .is_some_and(|s| s.version_after == Some(TOLD_AFTER))
                }
            })
            .unwrap_or_else(|| panic!("{activity} no longer lists its change after {step}"));
        let (before, after): (Option<i64>, Option<i64>) = engine
            .db
            .query_row(
                "SELECT before_version, geometry_version FROM section_history WHERE id = ?",
                params![change.event_id.0],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("the row");
        let line = |version: Option<i64>| {
            let version = version.expect("a told row names both its lines");
            let line = engine
                .section_geometry_polyline(&change.section_id, version)
                .unwrap_or_else(|| panic!("version {version} no longer decodes after {step}"));
            assert!(line.len() >= 2, "version {version} holds no line");
            line
        };
        let (before, after) = (line(before), line(after));
        (change, before, after)
    }

    /// Scenario: an activity is on a section's ground and a told re-cut names
    /// it. Five more re-cuts, a merge, a track replaced by a longer one, a
    /// removed activity and a derived clear follow, then a backup restored on
    /// a fresh engine.
    /// Expected behaviour: after every step the activity reads the change as it
    /// did on the day (kind, date, lengths, versions) and both lines of it
    /// decode.
    #[test]
    fn an_activitys_told_change_reads_as_it_did_across_later_writes_and_a_restore() {
        use crate::persistence::full_backup_tests::{back_up, restore};
        use crate::persistence::library_export::LibraryExportForm;
        let _serial = crate::test_globals::serial_global_state();
        let (mut engine, dir, stored) = engine_with_ride();
        let batch = |ids: &[&str], track: &[GpsPoint]| -> Vec<(String, Vec<GpsPoint>, String)> {
            ids.iter()
                .map(|id| (id.to_string(), track.to_vec(), "Ride".to_string()))
                .collect()
        };
        engine
            .add_activities_batch(batch(&["a2", "a3"], &stored))
            .expect("rides");
        let make = |engine: &mut PersistentEngine, name: &str, from: usize, to: usize| {
            engine
                .create_section(crate::sections::CreateSectionParams {
                    sport_type: "Ride".into(),
                    polyline: stored[from..to].to_vec(),
                    distance_meters: 500.0,
                    name: Some(name.into()),
                    source_activity_id: Some("a1".into()),
                    start_index: Some(from as u32),
                    end_index: Some(to as u32),
                })
                .expect("section")
        };
        let section = make(&mut engine, "Ridge", 0, 50);
        let donor = make(&mut engine, "Rise", 30, 70);

        let recut = |engine: &PersistentEngine, to: usize, around: &str| -> f64 {
            let line = stored[0..to].to_vec();
            record_geometry_on(&engine.db, &section, &line, false, None).expect("line");
            let version = next_geometry_version(&engine.db, &section).expect("next") - 1;
            write_change_on(
                &engine.db,
                ChangeDraft::new(&section, "recut", Actor::Detector)
                    .details(Some(format!(
                        r#"{{"around":["{around}"],"around_judged":true}}"#
                    )))
                    .version(Some(version)),
            )
            .expect("row") as f64
        };
        recut(&engine, 52, "a2");
        let told = recut(&engine, 55, "a1");
        let day = told_read(&engine, "a1", Some(told), "the write");
        assert_eq!(day.0.kind, "recut");

        assert_eq!(
            day.0.summary.as_ref().and_then(|s| s.version_after),
            Some(TOLD_AFTER)
        );
        let same = |engine: &PersistentEngine, step: &str| {
            let (mut change, before, after) = told_read(engine, "a1", None, step);
            change.event_id = day.0.event_id.clone();
            assert_eq!((change, before, after), day, "after {step}");
        };
        for (n, to) in [58, 60, 62, 64, 66].into_iter().enumerate() {
            recut(&engine, to, if n % 2 == 0 { "a2" } else { "a3" });
            same(&engine, &format!("re-cut {}", n + 1));
        }
        engine.merge_user_sections(&section, &donor).expect("merge");
        same(&engine, "the merge");
        let longer: Vec<GpsPoint> = stored
            .iter()
            .cloned()
            .chain((1..=10).map(|i| GpsPoint {
                latitude: stored[stored.len() - 1].latitude + f64::from(i) * 0.000_09,
                longitude: stored[stored.len() - 1].longitude,
                elevation: None,
            }))
            .collect();
        engine
            .add_activities_batch(batch(&["a3"], &longer))
            .expect("replaced track");
        same(&engine, "a replaced track");
        engine.remove_activity("a2").expect("remove");
        same(&engine, "a removed activity");
        engine.clear_derived_for(false).expect("clear");
        same(&engine, "a derived clear");

        let archive = back_up(&engine, dir.path(), LibraryExportForm::Encrypted);
        let target = tempfile::tempdir().expect("target");
        let restored = restore(&archive, target.path(), LibraryExportForm::Encrypted);
        same(&restored, "a restore");
    }
}
