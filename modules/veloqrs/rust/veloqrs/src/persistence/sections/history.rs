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
//! versions always survive; anything else is pruned. The 10-year budget for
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
    pub section_id: String,
    pub kind: String,
    pub at: String,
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
    /// reanchored_to, record_gained, record_lost or reference.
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
    rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .or_else(|_| rusqlite::Connection::open(path))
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
}

/// One section lifecycle event.
#[derive(Debug, Clone, PartialEq)]
pub struct SectionHistoryEvent {
    pub id: i64,
    pub at: String,
    pub kind: String,
    pub details: Option<String>,
    pub geometry_version: Option<i64>,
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
               (SELECT version FROM section_pins WHERE section_id = ?1), -1)",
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

/// A section's records keyed by (sport, direction), each the holding
/// activity and its lap time.
pub(super) type SectionRecords = std::collections::BTreeMap<(String, String), (String, f64)>;

/// The section's records as the junction rows stand now, one per sport and
/// direction under the one record rule: the fastest included full traversal,
/// when it beats every other outing's. A record is held within one sport, a
/// reverse traversal is a different effort, and a lone outing or a tie between
/// outings holds nothing.
pub(super) fn current_prs_on(conn: &rusqlite::Connection, section_id: &str) -> SectionRecords {
    let complete = crate::persistence::records::complete_traversal_clause("sa", "s");
    let sport = crate::persistence::records::activity_sport_sql();
    let mut records = SectionRecords::new();
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT {sport}, sa.direction, sa.activity_id, sa.lap_time, sa.projected_m
         FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         LEFT JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = ? AND sa.excluded = 0 AND sa.lap_time IS NOT NULL{complete}
         ORDER BY 1, 2, sa.lap_time ASC, sa.activity_id ASC"
    )) else {
        return records;
    };
    let rows = stmt.query_map(params![section_id], |row| {
        Ok((
            (row.get::<_, String>(0)?, row.get::<_, String>(1)?),
            row.get::<_, String>(2)?,
            row.get::<_, f64>(3)?,
            super::lap_timing::is_estimated(row.get(4)?),
        ))
    });
    type Lap = (String, f64, bool);
    let mut laps: std::collections::BTreeMap<(String, String), Vec<Lap>> =
        std::collections::BTreeMap::new();
    if let Ok(rows) = rows {
        for (key, activity_id, lap_time, estimated) in rows.flatten() {
            laps.entry(key)
                .or_default()
                .push((activity_id, lap_time, estimated));
        }
    }
    let outings = crate::persistence::ride_identity::outings_among(
        conn,
        laps.values()
            .flatten()
            .map(|(activity_id, _, _)| activity_id.as_str()),
    );
    for (key, laps) in laps {
        let laps: Vec<(String, f64)> =
            crate::persistence::records::standing_tier(laps, |(_, _, estimated)| *estimated)
                .into_iter()
                .map(|(activity_id, time, _)| (activity_id, time))
                .collect();
        let Some((activity_id, time)) = laps.first() else {
            continue;
        };
        let held = crate::persistence::records::holds_section_record(
            *time,
            activity_id,
            laps.iter().map(|(a, t)| (a.as_str(), *t)),
            &outings,
        );
        if held {
            records.insert(key, (activity_id.clone(), *time));
        }
    }
    records
}

/// The records as the era snapshot stores them: a list of entries, each
/// naming its sport and direction, in that order.
pub(super) fn prs_json(records: &SectionRecords) -> serde_json::Value {
    serde_json::Value::Array(
        records
            .iter()
            .map(|((sport, direction), (activity_id, time))| {
                serde_json::json!({
                    "sport": sport,
                    "direction": direction,
                    "activity_id": activity_id,
                    "time": time,
                })
            })
            .collect(),
    )
}

/// The records an era snapshot holds, or `None` when it holds them in a
/// shape keyed by sport alone. Such a snapshot took the fastest lap in either
/// direction and let a lone outing hold a record, so nothing compares with it.
fn era_records(era: &serde_json::Value) -> Option<SectionRecords> {
    let Some(prs) = era.get("prs") else {
        return Some(SectionRecords::new());
    };
    let entries = prs.as_array()?;
    Some(
        entries
            .iter()
            .filter_map(|entry| {
                let text = |key: &str| entry.get(key).and_then(|v| v.as_str()).map(str::to_string);
                Some((
                    (text("sport")?, text("direction")?),
                    (text("activity_id")?, entry.get("time")?.as_f64()?),
                ))
            })
            .collect(),
    )
}

/// After a re-cut's junction rows are written, compare each record they hold
/// with the one the era snapshot the re-cut event carried, and write one
/// [`KIND_PR_REBASED`] row per sport and direction whose record moved. A
/// record that merely gained precision is not a move: times compare to the
/// millisecond.
pub(super) fn record_pr_rebase_on(
    conn: &rusqlite::Connection,
    section_id: &str,
    recut_details: Option<&str>,
) -> rusqlite::Result<()> {
    let era: serde_json::Value = recut_details
        .and_then(|d| serde_json::from_str(d).ok())
        .unwrap_or(serde_json::Value::Null);
    let Some(before) = era_records(&era) else {
        return Ok(());
    };
    let now = current_prs_on(conn, section_id);
    let keys: std::collections::BTreeSet<&(String, String)> =
        before.keys().chain(now.keys()).collect();
    for key in keys {
        let (from_activity, from_time) = match before.get(key) {
            Some((a, t)) => (Some(a.clone()), Some(*t)),
            None => (None, None),
        };
        let (to_activity, to_time) = match now.get(key) {
            Some((a, t)) => (Some(a.clone()), Some(*t)),
            None => (None, None),
        };
        let same_time = match (from_time, to_time) {
            (Some(a), Some(b)) => (a - b).abs() < 0.001,
            (None, None) => true,
            _ => false,
        };
        if from_activity == to_activity && same_time {
            continue;
        }
        let (sport, direction) = key;
        let details = serde_json::json!({
            "sport": sport,
            "direction": direction,
            "from_activity_id": from_activity,
            "from_time": from_time,
            "to_activity_id": to_activity,
            "to_time": to_time,
            "basis": PR_BASIS_CURRENT_EXTENT,
        });
        write_change_on(
            conn,
            ChangeDraft::new(section_id, KIND_PR_REBASED, Actor::Detector)
                .details(Some(details.to_string())),
        )?;
    }
    Ok(())
}

/// Write the ledger rows for every typed name whose holder differs between two
/// resolutions of the overlay: [`KIND_NAME_RELEASED`] on the section that showed
/// it and [`KIND_NAME_TAKEN`] on the one that shows it now. The overlay is
/// derived at read time, so a catalogue write is the only place a move can be
/// seen: the caller resolves it before and after the write. A name a restore
/// placed takes no row where it first lands: the record's ledger carries it.
pub(super) fn record_name_moves_on(
    conn: &rusqlite::Connection,
    before: &super::named::NamedOverlay,
    after: &super::named::NamedOverlay,
) -> rusqlite::Result<()> {
    let held_before: std::collections::BTreeMap<&str, &str> = before
        .corridors
        .iter()
        .filter_map(|c| Some((c.intent_id.as_str(), c.section_id.as_deref()?)))
        .collect();
    for corridor in &after.corridors {
        let from = held_before.get(corridor.intent_id.as_str()).copied();
        let to = corridor.section_id.as_deref();
        if from == to {
            continue;
        }
        let details = serde_json::json!({
            "name": corridor.name,
            "from": from,
            "to": to,
        })
        .to_string();
        if let Some(from) = from {
            write_change_on(
                conn,
                ChangeDraft::new(from, KIND_NAME_RELEASED, Actor::Detector)
                    .details(Some(details.clone()))
                    .names(Some(&after.by_section)),
            )?;
        }
        // A restored name finding its ground for the first time is the restore
        // placing it, and the record's own ledger already says how the name came.
        let placed_by_restore = from.is_none()
            && corridor
                .intent_id
                .starts_with(crate::persistence::record_restore::RESTORED_INTENT_PREFIX);
        if let Some(to) = to.filter(|_| !placed_by_restore) {
            write_change_on(
                conn,
                ChangeDraft::new(to, KIND_NAME_TAKEN, Actor::Detector)
                    .details(Some(details))
                    .names(Some(&after.by_section)),
            )?;
        }
    }
    Ok(())
}

/// `schema_info` key marking the one-off baseline seeding as done.
const BASELINE_MARKER_KEY: &str = "section_geometry_baseline_v1";

/// Detector every catalogue that pre-dates the generation marker was cut under.
/// The marker's only writer is a detect, and no shipped build ran one, so a
/// migrating database would otherwise present as having always been current.
const PRE_LEDGER_METHOD: &str = "corridor";

/// Digest stamped beside [`PRE_LEDGER_METHOD`]. [`super::section_config_digest`]
/// emits 16 hex digits, so this can never collide with a live config.
const PRE_LEDGER_DIGEST: &str = "pre-ledger";

/// One section awaiting its birth geometry: the stored line in whichever form
/// it survives in, its earliest member ride, and how many rides it holds.
struct PendingBaseline {
    id: String,
    blob: Option<Vec<u8>>,
    json: Option<String>,
    rep_activity_id: Option<String>,
    rep_start: Option<u32>,
    rep_end: Option<u32>,
    rep_reversed: bool,
    at: String,
    activity_count: i64,
}

/// Write the birth geometry of every section that pre-dates the ledger.
///
/// A database upgraded onto the history tables carries sections with no
/// versions and no events, so the first change to any of them has nothing to
/// sit beside. This writes each one's current polyline as version 1, a
/// milestone by construction, and appends one `baseline` event backdated to the
/// section's earliest member ride rather than to upgrade day.
///
/// The row names a triple only when the line was checked against it: a line
/// that is a contiguous slice of its representative activity's stream is
/// `exact` with that half-open range. Any other line was cut by a detector that
/// never recorded which activity it came from, and is `consensus` with a NULL
/// triple, because claiming a triple that was never checked would put a wrong
/// line under a prior-versus-current overlay. Runs once, guarded on [`BASELINE_MARKER_KEY`]; a fresh install
/// marks itself done over an empty catalogue and never seeds.
///
/// Seeding a non-empty catalogue also stamps the generation marker at
/// [`PRE_LEDGER_METHOD`], because the catalogue it just described was cut by
/// that detector and nothing else will ever say so. Without it the first
/// detect under a new detector sees no generation change and the flip goes
/// unexplained for exactly the users the ledger exists for.
///
/// Returns the number of sections seeded and the number skipped for an
/// undecodable or empty polyline.
fn pending_baselines_on(conn: &rusqlite::Connection) -> rusqlite::Result<Vec<PendingBaseline>> {
    // Backdating reads the member rides, so a section whose junction rows are
    // gone falls back to now rather than claiming a date it cannot support.
    let mut stmt = conn.prepare(
        "SELECT s.id, s.polyline_blob, s.polyline_json,
                s.representative_activity_id, s.rep_start_index, s.rep_end_index,
                s.rep_reversed,
                COALESCE(
                    (SELECT datetime(MIN(a.start_date), 'unixepoch')
                     FROM section_activities sa JOIN activities a ON a.id = sa.activity_id
                     WHERE sa.section_id = s.id),
                    datetime('now')),
                (SELECT COUNT(*) FROM section_activities sa WHERE sa.section_id = s.id)
         FROM sections s
         WHERE NOT EXISTS (SELECT 1 FROM section_geometry g WHERE g.section_id = s.id)",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok(PendingBaseline {
                id: row.get(0)?,
                blob: row.get(1)?,
                json: row.get(2)?,
                rep_activity_id: row.get(3)?,
                rep_start: row.get(4)?,
                rep_end: row.get(5)?,
                rep_reversed: row.get(6)?,
                at: row.get(7)?,
                activity_count: row.get(8)?,
            })
        })?
        .filter_map(|r| r.ok())
        .collect();
    drop(stmt);
    Ok(rows)
}

/// The half-open range of `activity_id`'s stored stream that `line` is a slice
/// of, whether the line reads it backwards, and the stream's point count, when
/// it is one. A reference the row already carries wins when it reproduces the
/// line, so a stream that holds the line twice does not lose a range that was
/// never ambiguous.
fn exact_reference(
    conn: &rusqlite::Connection,
    activity_id: &str,
    stored: Option<(&str, u32, u32, bool)>,
    line: &[GpsPoint],
) -> Option<(String, u32, u32, bool, i64)> {
    let stream = geometry::stream(conn, activity_id)?;
    let (start, end, reversed) = match stored {
        Some((id, start, end, reversed))
            if id == activity_id
                && geometry::slice(&stream, (id, start, end, reversed)).is_some_and(|sliced| {
                    codec::encode_polyline(&sliced) == codec::encode_polyline(line)
                }) =>
        {
            (start, end, reversed)
        }
        _ => geometry::locate_reference(&stream, line)?,
    };
    Some((
        activity_id.to_string(),
        start,
        end,
        reversed,
        stream.len() as i64,
    ))
}

fn seed_one_baseline_on(
    conn: &rusqlite::Connection,
    row: PendingBaseline,
    schema_from: i32,
    detector: Option<&str>,
) -> rusqlite::Result<bool> {
    let PendingBaseline {
        id,
        blob,
        json,
        rep_activity_id,
        rep_start,
        rep_end,
        rep_reversed,
        at,
        activity_count,
    } = row;
    let stored_reference =
        geometry::reference(rep_activity_id.as_deref(), rep_start, rep_end, rep_reversed);
    let Ok(polyline) = geometry::line(conn, blob.as_deref(), json.as_deref(), stored_reference)
    else {
        return Ok(false);
    };
    if polyline.is_empty() {
        return Ok(false);
    }
    let exact = rep_activity_id
        .as_deref()
        .and_then(|activity_id| exact_reference(conn, activity_id, stored_reference, &polyline));
    match &exact {
        Some((activity_id, start, end, reversed, point_count)) => conn.execute(
            "INSERT INTO section_geometry
                 (section_id, version, created_at, encoding, blob, milestone,
                  rep_activity_id, rep_start_index, rep_end_index, rep_reversed, source,
                  point_count)
             VALUES (?, 1, ?, ?, X'', 1, ?, ?, ?, ?, ?, ?)",
            params![
                id,
                at,
                ENCODING_QUANTISED,
                activity_id,
                start,
                end,
                reversed,
                SOURCE_EXACT,
                point_count,
            ],
        )?,
        None => conn.execute(
            "INSERT INTO section_geometry
                 (section_id, version, created_at, encoding, blob, milestone, source)
             VALUES (?, 1, ?, ?, ?, 1, ?)",
            params![
                id,
                at,
                ENCODING_QUANTISED,
                codec::encode_polyline(&polyline),
                SOURCE_CONSENSUS,
            ],
        )?,
    };
    let details = serde_json::json!({
        "source": "upgrade",
        "schema_from": schema_from,
        "detector": detector,
        "activity_count": activity_count,
    })
    .to_string();
    write_change_on(
        conn,
        ChangeDraft::new(&id, KIND_BASELINE, Actor::Upgrade)
            .details(Some(details))
            .version(Some(1))
            .at(Some(&at)),
    )?;
    Ok(true)
}

pub(in crate::persistence) fn seed_baseline_geometry_on(
    conn: &rusqlite::Connection,
    schema_from: i32,
) -> rusqlite::Result<(usize, usize)> {
    if schema_info::get(conn, BASELINE_MARKER_KEY)?.is_some() {
        return Ok((0, 0));
    }

    // One transaction over the whole seed, marker included, so a kill mid-run
    // leaves no half-written ledger and the next open starts over.
    let tx = crate::persistence::WriteTxn::begin(conn)?;
    let conn = &*tx;

    let stored_detector = schema_info::get(conn, super::CATALOGUE_METHOD_KEY)?;

    let rows = pending_baselines_on(conn)?;

    let detector = stored_detector
        .clone()
        .or_else(|| (!rows.is_empty()).then(|| PRE_LEDGER_METHOD.to_string()));

    let mut seeded = 0usize;
    let mut skipped = 0usize;
    for row in rows {
        if seed_one_baseline_on(conn, row, schema_from, detector.as_deref())? {
            seeded += 1;
        } else {
            skipped += 1;
        }
    }

    // The catalogue just described was cut by the pre-ledger detector, and a
    // save under the live one would otherwise be the first thing to name a
    // generation, hiding the change it is about to make.
    if seeded > 0 && stored_detector.is_none() {
        for (key, value) in [
            (super::CATALOGUE_METHOD_KEY, PRE_LEDGER_METHOD),
            (super::CATALOGUE_CONFIG_DIGEST_KEY, PRE_LEDGER_DIGEST),
        ] {
            schema_info::set(conn, key, value)?;
        }
    }

    // A name the athlete typed in 0.3.x marks the line as theirs: pin it at
    // the baseline so the first detect under the new detector leaves it whole.
    // The named-intent backfill runs earlier in the same open, so its
    // `ni_bf_<section id>` intents say which rows carried a typed name.
    conn.execute(
        "INSERT OR IGNORE INTO section_pins (section_id, version)
         SELECT s.id, 1
         FROM section_intents i
         JOIN sections s ON s.id = substr(i.id, 7)
         JOIN section_geometry g ON g.section_id = s.id AND g.version = 1
         WHERE i.kind = 'named' AND substr(i.id, 1, 6) = 'ni_bf_'",
        [],
    )?;

    conn.execute(
        "INSERT OR REPLACE INTO schema_info (key, value) VALUES (?, datetime('now'))",
        params![BASELINE_MARKER_KEY],
    )?;
    tx.commit()?;
    Ok((seeded, skipped))
}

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
    pub fn unpin_section_geometry(&mut self, section_id: &str) -> rusqlite::Result<()> {
        self.db.execute(
            "DELETE FROM section_pins WHERE section_id = ?",
            params![section_id],
        )?;
        Ok(())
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
        // Guarded on the source's own shape: an older file may lack a column,
        // and one missing name would fail the whole statement.
        let geometry_columns = shared_columns(src, &self.db, "section_geometry");
        let (geometry, geometry_unread) = if geometry_columns.is_empty() {
            (0, 0)
        } else {
            let names = geometry_columns.join(", ");
            let marks = question_marks(geometry_columns.len());
            let (written, reading) = salvage_rows(
                src,
                &self.db,
                "section_geometry",
                &names,
                "",
                &format!("INSERT OR IGNORE INTO section_geometry ({names}) VALUES ({marks})"),
                geometry_columns.len(),
            );
            (written, reading.unread)
        };
        let records = salvage_declared_records(src, &self.db);
        let unread_of = |table: &str| records[table].1.unread;
        // The table declaration decides which unread rows are the athlete's
        // and on which line they land, so a table added there is reported
        // without this list being touched.
        let unread_under = |wanted: crate::persistence::tables::Loss| -> usize {
            records
                .iter()
                .filter(|(table, _)| {
                    crate::persistence::tables::declaration_of(table)
                        .and_then(|t| t.loss())
                        == Some(wanted)
                })
                .map(|(_, (_, reading))| reading.unread)
                .sum()
        };
        let (settings, settings_unread) = salvage_settings(src, &self.db);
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
            }
        } else {
            salvage_kept_rides(src, &self.db)
        };
        SalvageCounts {
            history: records["section_history"].0,
            geometry,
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
                geometry: geometry_unread,
                pins: unread_of("section_pins"),
                sections: sections_unread,
                intents: unread_of("section_intents"),
                recordings: unread_of("recordings"),
                route_names: unread_of("route_names"),
                details: unread_under(crate::persistence::tables::Loss::Details),
                lifts: unread_under(crate::persistence::tables::Loss::Lifts),
                files: unread_under(crate::persistence::tables::Loss::Files),
                others: unread_under(crate::persistence::tables::Loss::Other),
            },
            storage_full: false,
        }
    }

    /// The pinned version of one section, if any.
    pub fn pinned_section_version(&self, section_id: &str) -> Option<i64> {
        pooled::pinned_section_version(&self.db, section_id)
    }
}

/// The lifecycle reads a screen makes, over a pooled connection rather than
/// the engine's own. Each one is a plain query on committed rows, so the
/// engine methods above delegate here rather than carrying a second copy.
/// The details key a writer sets when it judged a row's `around` list against
/// every line the change moved. A row without it predates that judgement, and
/// the read keeps only the rides on the line of the row's own version.
pub(crate) const AROUND_JUDGED: &str = "around_judged";

pub(crate) mod pooled {
    /// Visible changes on live sections in the last `days`, newest first.
    ///
    /// Read through the pool as well as through the engine, because the
    /// insights bundle carries them and is served from the pool's connection.
    pub(crate) fn recent_section_changes(
        conn: &rusqlite::Connection,
        days: u32,
    ) -> Vec<super::SectionChange> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT h.section_id, h.kind, h.at FROM section_history h
             JOIN sections s ON s.id = h.section_id
             WHERE h.kind IN ('recut', 'split', 'restored', 'reverted')
               AND h.at >= datetime('now', ?)
             ORDER BY h.at DESC, h.id DESC",
        ) else {
            return Vec::new();
        };
        let window = format!("-{days} days");
        let rows = stmt.query_map(rusqlite::params![window], |row| {
            Ok(super::SectionChange {
                section_id: row.get(0)?,
                kind: row.get(1)?,
                at: row.get(2)?,
            })
        });
        rows.map(|iter| iter.flatten().collect())
            .unwrap_or_default()
    }

    use rusqlite::{Connection, OptionalExtension, params};
    use tracematch::GpsPoint;

    use super::{
        ENCODING_QUANTISED, RetiredSection, SectionGeometryVersion, SectionHistoryEvent,
        SectionLineage, SliceReference, codec, geometry,
    };

    /// The newest stored geometry version of the section's line, 0 when none
    /// is stored. Every write of the line stores the next version, so a
    /// change of this number is a change of the line.
    pub(crate) fn current_geometry_version(conn: &Connection, section_id: &str) -> i64 {
        conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM section_geometry WHERE section_id = ?",
            params![section_id],
            |row| row.get(0),
        )
        .unwrap_or(0)
    }

    /// One stored geometry version with the reference it was sliced from.
    pub(crate) fn section_geometry_version(
        conn: &Connection,
        section_id: &str,
        version: i64,
    ) -> Option<(Vec<GpsPoint>, Option<SliceReference>)> {
        stored_geometry_version(conn, section_id, version).or_else(|| {
            crate::persistence::record_restore::pending_archived_line(conn, section_id, version)
                .map(|points| (points, None))
        })
    }

    fn stored_geometry_version(
        conn: &Connection,
        section_id: &str,
        version: i64,
    ) -> Option<(Vec<GpsPoint>, Option<SliceReference>)> {
        type GeometryRow = (
            i64,
            Vec<u8>,
            Option<String>,
            Option<u32>,
            Option<u32>,
            Option<i64>,
            bool,
        );
        let row: GeometryRow = conn
            .query_row(
                "SELECT encoding, blob, rep_activity_id, rep_start_index, rep_end_index,
                        point_count, rep_reversed
                 FROM section_geometry WHERE section_id = ? AND version = ?",
                params![section_id, version],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .optional()
            .ok()
            .flatten()?;
        if row.0 != ENCODING_QUANTISED {
            return None;
        }
        let reference = match (row.2, row.3, row.4) {
            (Some(id), Some(start), Some(end)) => Some((id, start, end, row.6)),
            _ => None,
        };
        // The version blob is a cache of its own triple, exactly as the live
        // row's is. A version that no longer decodes is still a revert target
        // while its triple indexes the stream it was cut from, which the
        // stored point count vouches for.
        let polyline = codec::decode_polyline(&row.1)
            .filter(|points| !points.is_empty())
            .or_else(|| {
                geometry::rebuild_counted(
                    conn,
                    reference
                        .as_ref()
                        .map(|(id, s, e, r)| (id.as_str(), *s, *e, *r))?,
                    row.5,
                )
            })?;
        Some((polyline, reference))
    }

    /// Every section a fired retirement took out of the catalogue. An
    /// `archived` row is a kept state and not an event, and an upgrade carries
    /// one in after the retirement it follows, so it never stands for how the
    /// section left.
    pub(crate) fn retired_sections(conn: &Connection) -> Vec<RetiredSection> {
        let mut retired = ledger_retired_sections(conn);
        retired.extend(crate::persistence::record_restore::pending_retired_sections(conn));
        resolve_survivors(&mut retired, |id| {
            conn.query_row("SELECT 1 FROM sections WHERE id = ?1", [id], |_| Ok(()))
                .is_ok()
        });
        retired
    }

    /// Points every retired section's `into` at the live end of its chain: a
    /// survivor that itself retired later hands on to its own. A chain that
    /// ends in no live section, or loops, names none.
    pub(crate) fn resolve_survivors(
        retired: &mut [RetiredSection],
        is_live: impl Fn(&str) -> bool,
    ) {
        let handed_to: std::collections::HashMap<String, Option<String>> = retired
            .iter()
            .map(|r| (r.section_id.clone(), r.into.clone()))
            .collect();
        for r in retired.iter_mut() {
            let mut seen = std::collections::HashSet::from([r.section_id.clone()]);
            let mut next = r.into.take();
            r.into = loop {
                let Some(id) = next else { break None };
                if !seen.insert(id.clone()) {
                    break None;
                }
                match handed_to.get(&id) {
                    Some(onward) => next = onward.clone(),
                    None => break is_live(&id).then_some(id),
                }
            };
        }
    }

    /// The ledger's retired sections, as the rows `ledger_retired_sections`
    /// lists: the last departure of a section no longer in the catalogue. A
    /// superseded departure counts only when it names the section that
    /// covered it, in `into` or else in `superseded_by`. Read from the
    /// departures' index, a departure with no later row but an archive on its
    /// section, so the read steps through departures and not the whole ledger.
    const LEDGER_RETIRED_IDS: &str = "
        SELECT h.section_id AS section_id
        FROM section_history h INDEXED BY idx_section_history_departure
        WHERE h.kind IN ('dissolved', 'merged', 'superseded')
          AND NOT EXISTS (SELECT 1 FROM section_history later
                          WHERE later.section_id = h.section_id AND later.id > h.id
                            AND later.kind <> 'archived')
          AND h.section_id NOT IN (SELECT id FROM sections)
          AND (h.kind <> 'superseded' OR CASE WHEN json_valid(h.details) THEN
                 CASE WHEN json_type(h.details, '$.into') IS NOT NULL
                      THEN json_type(h.details, '$.into') = 'text'
                      ELSE COALESCE(json_type(h.details, '$.superseded_by') = 'text', 0)
                 END ELSE 0 END)";

    /// The two figures the retired screen's entry points show, counted in SQL
    /// so that no retired section is built: how many sections the ledger
    /// lists as retired, the record restore's pending ones included, and of
    /// them how many hold an `archived` row. A plain dissolve writes no
    /// archived row, so a library whose sections a detect dissolved, with no
    /// cutover behind it, reads zero for the second. That is what the "your
    /// matching changed" card gates on, and not the wider retired list.
    pub(crate) fn retired_counts(conn: &Connection) -> (u32, u32) {
        let (ledger, archived): (i64, i64) = conn
            .query_row(
                &format!(
                    "WITH ledger AS ({LEDGER_RETIRED_IDS})
                     SELECT COUNT(*),
                            COALESCE(SUM(EXISTS(SELECT 1 FROM section_history a
                                     WHERE a.section_id = ledger.section_id
                                       AND a.kind = ?1)), 0)
                     FROM ledger"
                ),
                [super::KIND_ARCHIVED],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap_or((0, 0));
        let pending = crate::persistence::record_restore::pending_retired_ids(conn);
        if pending.is_empty() {
            return (ledger as u32, archived as u32);
        }
        let placeholders = crate::persistence::sql::question_marks(pending.len());
        let kind = super::KIND_ARCHIVED.to_string();
        let mut params: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(pending.len() + 1);
        params.push(&kind);
        for id in &pending {
            params.push(id);
        }
        let pending_archived: i64 = conn
            .prepare(&format!(
                "WITH ledger AS ({LEDGER_RETIRED_IDS})
                 SELECT COUNT(DISTINCT section_id) FROM section_history
                 WHERE kind = ?1 AND section_id IN ({placeholders})
                   AND section_id NOT IN (SELECT section_id FROM ledger)"
            ))
            .and_then(|mut stmt| stmt.query_row(params.as_slice(), |row| row.get(0)))
            .unwrap_or(0);
        (
            (ledger as u32).saturating_add(pending.len() as u32),
            (archived as u32).saturating_add(pending_archived as u32),
        )
    }

    /// How `section_id` left the catalogue and the live section that took its
    /// ground, or `None` when the ledger holds no departure for it.
    ///
    /// The survivor is the live end of the `into` chain: a survivor that
    /// itself retired later hands on to its own, and a chain that ends in no
    /// live section, or loops, names none.
    pub(crate) fn retirement_of(conn: &Connection, section_id: &str) -> Option<RetiredSection> {
        retired_sections(conn)
            .into_iter()
            .find(|r| r.section_id == section_id)
    }

    /// What a retirement event records of a section as it left: the name it
    /// was shown under, its length and its pass count, read before its row is
    /// deleted. Kept by an open ingest for every section it began on, so its
    /// runs record a section as it stood before the ingest.
    #[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
    #[serde(default)]
    pub(crate) struct RetirementSnapshot {
        #[serde(skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        distance_meters: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        visit_count: Option<u32>,
    }

    impl RetirementSnapshot {
        /// The section as the catalogue shows it now. A section with no row
        /// reads as nothing.
        pub(crate) fn read(conn: &Connection, section_id: &str) -> Self {
            let name = crate::persistence::sections::naming::pooled::section_name(conn, section_id);
            let (distance_meters, visit_count): (Option<f64>, Option<u32>) = conn
                .query_row(
                    "SELECT distance_meters, visit_count FROM sections WHERE id = ?",
                    [section_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()
                .ok()
                .flatten()
                .unwrap_or((None, None));
            Self {
                name,
                distance_meters: distance_meters.filter(|d| *d > 0.0),
                visit_count,
            }
        }

        /// Write what it holds into a retirement's details.
        pub(crate) fn write_into(&self, details: &mut serde_json::Map<String, serde_json::Value>) {
            if let Some(name) = &self.name {
                details.insert("name".into(), serde_json::json!(name));
            }
            if let Some(distance) = self.distance_meters {
                details.insert("distance_meters".into(), serde_json::json!(distance));
            }
            if let Some(visits) = self.visit_count {
                details.insert("visit_count".into(), serde_json::json!(visits));
            }
        }
    }

    /// Add what a retirement event records of the section as it left, as the
    /// catalogue shows it now.
    pub(crate) fn retirement_snapshot_on(
        conn: &Connection,
        section_id: &str,
        details: &mut serde_json::Map<String, serde_json::Value>,
    ) {
        RetirementSnapshot::read(conn, section_id).write_into(details);
    }

    /// The pass count the newest archived state of a section recorded.
    pub(crate) fn archived_visit_count(conn: &Connection, section_id: &str) -> Option<u32> {
        let mut stmt = conn
            .prepare(
                "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? ORDER BY id DESC",
            )
            .ok()?;
        let rows = stmt
            .query_map(params![section_id, super::KIND_ARCHIVED], |row| {
                row.get::<_, Option<String>>(0)
            })
            .ok()?;
        rows.flatten().flatten().find_map(|details| {
            serde_json::from_str::<serde_json::Value>(&details)
                .ok()?
                .get("visit_count")?
                .as_u64()
                .and_then(|v| u32::try_from(v).ok())
        })
    }

    /// The name of a retired section whose departure recorded none: the
    /// newest name the athlete gave it, else the label it showed unnamed, its
    /// number.
    pub(crate) fn retired_name(conn: &Connection, section_id: &str) -> Option<String> {
        let renamed: Option<Option<String>> = conn
            .query_row(
                "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? ORDER BY id DESC LIMIT 1",
                params![section_id, super::KIND_RENAMED],
                |row| row.get::<_, Option<String>>(0),
            )
            .optional()
            .ok()
            .flatten()
            .map(|details| {
                details
                    .as_deref()
                    .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
                    .and_then(|d| d.get("to").and_then(|v| v.as_str()).map(str::to_string))
            });
        if let Some(Some(name)) = renamed {
            return Some(name);
        }
        let number: Option<u32> = conn
            .query_row(
                "SELECT number FROM section_numbers WHERE section_id = ?",
                [section_id],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten();
        number.map(|n| {
            crate::persistence::sections::numbers::numbered_label(
                &crate::persistence::get_section_word(),
                n,
            )
        })
    }

    /// The length of a retired section's newest stored line.
    pub(crate) fn retired_distance(
        conn: &Connection,
        section_id: &str,
        versions: &[crate::WholeNumber],
    ) -> Option<f64> {
        let (points, _) = section_geometry_version(conn, section_id, versions.last()?.0)?;
        Some(tracematch::matching::calculate_route_distance(&points)).filter(|d| *d > 0.0)
    }

    fn ledger_retired_sections(conn: &Connection) -> Vec<RetiredSection> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT h.section_id, h.kind, h.at, h.details FROM section_history h
             WHERE h.id IN (SELECT MAX(id) FROM section_history
                            WHERE kind <> 'archived' GROUP BY section_id)
               AND h.kind IN ('dissolved', 'merged', 'superseded')
               AND h.section_id NOT IN (SELECT id FROM sections)
             ORDER BY h.at DESC, h.id DESC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        });
        let Ok(iter) = rows else { return Vec::new() };
        iter.flatten()
            .map(|(section_id, kind, at, details)| {
                let d: serde_json::Value = details
                    .as_deref()
                    .and_then(|d| serde_json::from_str(d).ok())
                    .unwrap_or(serde_json::Value::Null);
                let into = d
                    .get("into")
                    .or_else(|| d.get("superseded_by"))
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
                let versions: Vec<crate::WholeNumber> =
                    section_geometry_versions(conn, &section_id)
                        .into_iter()
                        .map(|v| crate::WholeNumber(v.version))
                        .collect();
                let name = d
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::to_string)
                    .or_else(|| retired_name(conn, &section_id));
                let distance_meters = d
                    .get("distance_meters")
                    .and_then(|v| v.as_f64())
                    .or_else(|| retired_distance(conn, &section_id, &versions));
                let visit_count = d
                    .get("visit_count")
                    .and_then(|v| v.as_u64())
                    .and_then(|v| u32::try_from(v).ok())
                    .or_else(|| archived_visit_count(conn, &section_id));
                let restorable_version = restorable_version_of(conn, &section_id);
                RetiredSection {
                    section_id,
                    kind,
                    at,
                    into,
                    versions,
                    name,
                    distance_meters,
                    visit_count,
                    restorable_version,
                }
            })
            // A superseded pair writes its covering side a `supersedes` event
            // that names no retirement, so a covering section removed later
            // without a retirement of its own is not on the list.
            .filter(|entry| entry.kind != super::KIND_SUPERSEDED || entry.into.is_some())
            .collect()
    }

    /// The newest archived state of `section_id` that names a sport: the
    /// same rule `recreate_retired_section` applies before it refuses.
    pub(crate) fn restorable_version_of(
        conn: &Connection,
        section_id: &str,
    ) -> Option<crate::WholeNumber> {
        let mut stmt = conn
            .prepare(
                "SELECT geometry_version, details FROM section_history
                 WHERE section_id = ? AND kind = ? AND geometry_version IS NOT NULL
                 ORDER BY id DESC",
            )
            .ok()?;
        let rows = stmt
            .query_map(params![section_id, super::KIND_ARCHIVED], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?))
            })
            .ok()?;
        rows.flatten()
            .find(|(_, details)| {
                details
                    .as_deref()
                    .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
                    .is_some_and(|d| d.get("sport_type").and_then(|v| v.as_str()).is_some())
            })
            .map(|(version, _)| crate::WholeNumber(version))
    }

    /// Every live section born as a split sibling, newest birth row winning
    /// for its fields. Parts are numbered over every birth in the ledger,
    /// dissolved children included, so a child's number never moves when a
    /// sibling leaves.
    pub(crate) fn section_lineages(conn: &Connection) -> Vec<SectionLineage> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT h.section_id, h.details, s.id IS NOT NULL FROM section_history h
             LEFT JOIN sections s ON s.id = h.section_id
             WHERE h.kind = 'formed' AND h.details LIKE '%split_from%'
             ORDER BY h.id",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, bool>(2)?,
            ))
        });
        let Ok(iter) = rows else { return Vec::new() };
        let mut births: Vec<SplitBirth> = Vec::new();
        let mut live: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
        for (section_id, details, is_live) in iter.flatten() {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&details) else {
                continue;
            };
            let (Some(parent), Some(disc)) = (
                v.get("split_from").and_then(|x| x.as_str()),
                v.get("discriminator").and_then(|x| x.as_str()),
            ) else {
                continue;
            };
            if is_live {
                live.insert(section_id.clone());
            }
            births.push(SplitBirth {
                section_id,
                parent_id: parent.to_string(),
                discriminator: disc.to_string(),
                line_order: v
                    .get("line_order")
                    .and_then(|value| value.as_u64())
                    .and_then(|number| u32::try_from(number).ok()),
            });
        }
        let parts = assign_parts(&births);
        let mut by_id: std::collections::BTreeMap<String, SectionLineage> =
            std::collections::BTreeMap::new();
        for birth in births {
            if !live.contains(&birth.section_id) {
                continue;
            }
            let part = parts[&birth.section_id];
            by_id.insert(
                birth.section_id.clone(),
                SectionLineage {
                    section_id: birth.section_id,
                    parent_id: birth.parent_id,
                    discriminator: birth.discriminator,
                    line_order: birth.line_order,
                    part,
                },
            );
        }
        by_id.into_values().collect()
    }

    /// One split birth row, as the ledger recorded it.
    pub(crate) struct SplitBirth {
        pub section_id: String,
        pub parent_id: String,
        pub discriminator: String,
        pub line_order: Option<u32>,
    }

    /// The part number of every child, from births in ledger order. Per
    /// parent, a child whose recorded place no earlier child holds keeps it;
    /// any other takes one more than the highest held. A child's first birth
    /// row fixes its place.
    pub(crate) fn assign_parts(births: &[SplitBirth]) -> std::collections::HashMap<String, u32> {
        use std::collections::{HashMap, HashSet};
        let mut parts: HashMap<String, u32> = HashMap::new();
        let mut held: HashMap<&str, HashSet<u32>> = HashMap::new();
        let mut highest: HashMap<&str, u32> = HashMap::new();
        for birth in births {
            if parts.contains_key(&birth.section_id) {
                continue;
            }
            let places = held.entry(&birth.parent_id).or_default();
            let top = highest.entry(&birth.parent_id).or_insert(0);
            let part = match birth.line_order {
                Some(order) if order > 0 && !places.contains(&order) => order,
                _ => *top + 1,
            };
            places.insert(part);
            *top = (*top).max(part);
            parts.insert(birth.section_id.clone(), part);
        }
        parts
    }

    pub(crate) fn section_geometry_versions(
        conn: &Connection,
        section_id: &str,
    ) -> Vec<SectionGeometryVersion> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT version, created_at, milestone FROM section_geometry
             WHERE section_id = ? ORDER BY version",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map(params![section_id], |row| {
            Ok(SectionGeometryVersion {
                version: row.get(0)?,
                created_at: row.get(1)?,
                milestone: row.get::<_, i64>(2)? != 0,
            })
        });
        rows.map(|iter| iter.flatten().collect())
            .unwrap_or_default()
    }

    /// The activity the athlete set as the section's reference, when the
    /// newest of the section's reference set and reference reset rows is a
    /// set. The section's `representative_activity_id` cannot answer this:
    /// detection writes it too.
    pub(crate) fn athlete_reference(conn: &Connection, section_id: &str) -> Option<String> {
        let (kind, details): (String, Option<String>) = conn
            .query_row(
                "SELECT kind, details FROM section_history
                 WHERE section_id = ? AND kind IN (?, ?)
                 ORDER BY id DESC LIMIT 1",
                params![
                    section_id,
                    super::KIND_REFERENCE_SET,
                    super::KIND_REFERENCE_RESET
                ],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .ok()
            .flatten()?;
        if kind != super::KIND_REFERENCE_SET {
            return None;
        }
        let details: serde_json::Value = serde_json::from_str(details.as_deref()?).ok()?;
        details
            .get("activity_id")
            .and_then(serde_json::Value::as_str)
            .map(str::to_string)
    }

    pub(crate) fn section_history(conn: &Connection, section_id: &str) -> Vec<SectionHistoryEvent> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, at, kind, details, geometry_version FROM section_history
             WHERE section_id = ? ORDER BY id",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map(params![section_id], |row| {
            Ok(SectionHistoryEvent {
                id: row.get(0)?,
                at: row.get(1)?,
                kind: row.get(2)?,
                details: row.get(3)?,
                geometry_version: row.get(4)?,
            })
        });
        rows.map(|iter| iter.flatten().collect())
            .unwrap_or_default()
    }

    /// The line a ledger row narrates. A row that names a version has that
    /// one line or none: when pruning has taken it there is nothing to
    /// narrate, and no other version stands in for it. A row that names none,
    /// as a retirement does, narrates the newest stored line that decodes, or
    /// the section's current line when it never stored a version.
    fn row_line(
        conn: &Connection,
        section_id: &str,
        geometry_version: Option<i64>,
    ) -> Option<Vec<GpsPoint>> {
        let line = |version: i64| {
            section_geometry_version(conn, section_id, version)
                .map(|(points, _)| points)
                .filter(|points| points.len() >= 2)
        };
        if let Some(version) = geometry_version {
            return line(version);
        }
        Some(
            section_geometry_versions(conn, section_id)
                .iter()
                .rev()
                .find_map(|v| line(v.version))
                .or_else(|| {
                    super::geometry::stored_line(conn, section_id)
                        .ok()
                        .filter(|points| points.len() >= 2)
                })
                .unwrap_or_default(),
        )
    }

    /// Whether the writer already judged a row's `around` list against every
    /// line the change moved, so a reader does not judge it again against the
    /// one line it can see.
    fn around_is_judged(details: Option<&str>) -> bool {
        details
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
            .and_then(|value| value.get(super::AROUND_JUDGED).and_then(|v| v.as_bool()))
            == Some(true)
    }

    /// The ids of `activity_ids` whose track has portions on `line`, the
    /// rides a change to that line can be around. A ride with no stored track
    /// rides nothing, and a row with no line has no ground to ride.
    fn rides_on_line(conn: &Connection, line: &[GpsPoint], activity_ids: &[String]) -> Vec<String> {
        if line.is_empty() || activity_ids.is_empty() {
            return Vec::new();
        }
        let tracks: std::collections::BTreeMap<String, Vec<GpsPoint>> = activity_ids
            .iter()
            .filter_map(|id| {
                crate::persistence::activities::pooled::gps_track(conn, id)
                    .map(|track| (id.clone(), track))
            })
            .collect();
        let on = crate::persistence::sections::identity::arrivals_on(
            &[line],
            &tracks,
            &tracematch::SectionConfig::default(),
        );
        activity_ids
            .iter()
            .filter(|id| on.contains(id.as_str()))
            .cloned()
            .collect()
    }

    /// The rows of a section's ledger the history card lists, in order. The
    /// cutover's snapshot row is bookkeeping for the diff and the backup. The
    /// shape it keeps is in the version list, and the `algorithm_changed` row
    /// is what tells the change.
    fn listed_history(conn: &Connection, section_id: &str) -> Vec<SectionHistoryEvent> {
        let mut history = section_history(conn, section_id);
        history.retain(|event| event.kind != super::KIND_ARCHIVED);
        history
    }

    /// The link a row's payload resolves a section id through: its name,
    /// and whether it can still be opened.
    fn section_linker<'a>(
        conn: &'a Connection,
        names: &'a impl crate::persistence::sections::named::pooled::SectionNames,
    ) -> impl FnMut(&str) -> crate::FfiSectionLink + 'a {
        let mut target = conn.prepare(
            "SELECT section_type, name, disabled, superseded_by FROM sections WHERE id = ?",
        );
        move |id: &str| {
            let row = target.as_mut().ok().and_then(|stmt| {
                stmt.query_row(params![id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, bool>(2)?,
                        row.get::<_, Option<String>>(3)?,
                    ))
                })
                .optional()
                .ok()
                .flatten()
            });
            match row {
                Some((section_type, name, disabled, superseded_by)) => crate::FfiSectionLink {
                    id: id.to_string(),
                    name: if section_type == "auto" {
                        names.name_of(id).or(name)
                    } else {
                        name.or_else(|| names.name_of(id))
                    },
                    available: !disabled && superseded_by.is_none(),
                },
                None => crate::FfiSectionLink {
                    id: id.to_string(),
                    name: None,
                    available: false,
                },
            }
        }
    }

    /// One ledger row as the history card shows it, before a record move of the
    /// same instant is folded into it. A line is decoded only for what needs
    /// it: the rides a row without a judged list is around, and the headline of
    /// a kind the detector writes.
    fn history_event(
        conn: &Connection,
        section_id: &str,
        event: SectionHistoryEvent,
        link: &mut dyn FnMut(&str) -> crate::FfiSectionLink,
    ) -> crate::FfiSectionHistoryEvent {
        let details = crate::persistence::sections::ledger_details::event_details(
            event.details.as_deref(),
            &event.kind,
            link,
        )
        .map(|mut details| {
            let decoded = std::cell::OnceCell::new();
            let line =
                || decoded.get_or_init(|| row_line(conn, section_id, event.geometry_version));
            if !around_is_judged(event.details.as_deref()) && !details.around.is_empty() {
                if let Some(line) = line() {
                    details.around = rides_on_line(conn, line, &details.around);
                }
            }
            if crate::persistence::sections::ledger_details::is_summarised(&event.kind) {
                let (before, after) = measured_pair(conn, section_id, event.geometry_version);
                details.summary = crate::persistence::sections::ledger_details::change_summary(
                    event.details.as_deref(),
                    &event.kind,
                    &before,
                    &after,
                    link,
                );
            }
            details
        });
        crate::FfiSectionHistoryEvent {
            id: event.id as f64,
            at: event.at,
            details,
            kind: event.kind,
            geometry_version: event.geometry_version.map(|v| v as f64),
        }
    }

    /// How many rows `linked_section_history` lists for a section: every row
    /// but the kept archived states. A record move folds into the re-cut of its
    /// instant and keeps its row, so the fold changes no count.
    pub(crate) fn listed_history_count(conn: &Connection, section_id: &str) -> u32 {
        conn.query_row(
            "SELECT COUNT(*) FROM section_history WHERE section_id = ? AND kind <> ?",
            params![section_id, super::KIND_ARCHIVED],
            |row| row.get(0),
        )
        .unwrap_or(0)
    }

    pub(crate) fn linked_section_history(
        conn: &Connection,
        section_id: &str,
        names: &impl crate::persistence::sections::named::pooled::SectionNames,
    ) -> Vec<crate::FfiSectionHistoryEvent> {
        let mut link = section_linker(conn, names);
        let mut events: Vec<crate::FfiSectionHistoryEvent> = listed_history(conn, section_id)
            .into_iter()
            .map(|event| history_event(conn, section_id, event, &mut link))
            .collect();
        crate::persistence::sections::ledger_details::fold_record_moves(&mut events);
        events
    }

    /// The two lines a row's figures are measured between: the row's own
    /// version and the version it replaced, which is the one numbered before
    /// it. A row that names no version has no pair, and neither has one
    /// whose own line or replaced line pruning has taken, since the nearest
    /// survivor is a different line and would state its lengths. The first
    /// version replaced nothing, so it has its own line alone.
    fn measured_pair(
        conn: &Connection,
        section_id: &str,
        geometry_version: Option<i64>,
    ) -> (Vec<GpsPoint>, Vec<GpsPoint>) {
        let Some(version) = geometry_version else {
            return (Vec::new(), Vec::new());
        };
        let Some(after) = row_line(conn, section_id, Some(version)) else {
            return (Vec::new(), Vec::new());
        };
        if version <= 1 {
            return (Vec::new(), after);
        }
        match row_line(conn, section_id, Some(version - 1)) {
            Some(before) => (before, after),
            None => (Vec::new(), Vec::new()),
        }
    }

    /// The one row of `history` with `event_id`, built as `linked_section_history`
    /// builds it and nothing else of the ledger. A record move folds into the
    /// re-cut of the same instant, so the run of `pr_rebased` rows around the
    /// row, and the row before the run, are built with it.
    fn linked_event(
        conn: &Connection,
        section_id: &str,
        history: &[SectionHistoryEvent],
        event_id: i64,
        link: &mut dyn FnMut(&str) -> crate::FfiSectionLink,
    ) -> Option<crate::FfiSectionHistoryEvent> {
        let index = history.iter().position(|event| event.id == event_id)?;
        let mut start = index;
        while start > 0 && history[start].kind == super::KIND_PR_REBASED {
            start -= 1;
        }
        let mut end = index + 1;
        while end < history.len() && history[end].kind == super::KIND_PR_REBASED {
            end += 1;
        }
        let mut events: Vec<crate::FfiSectionHistoryEvent> = history[start..end]
            .iter()
            .cloned()
            .map(|event| history_event(conn, section_id, event, link))
            .collect();
        crate::persistence::sections::ledger_details::fold_record_moves(&mut events);
        events.into_iter().nth(index - start)
    }

    /// The newest stored line of a section, which the next version replaces.
    pub(crate) fn newest_stored_line(conn: &Connection, section_id: &str) -> Vec<GpsPoint> {
        section_geometry_versions(conn, section_id)
            .iter()
            .rev()
            .find_map(|v| {
                section_geometry_version(conn, section_id, v.version)
                    .map(|(points, _)| points)
                    .filter(|points| points.len() >= 2)
            })
            .unwrap_or_default()
    }

    /// Every ledger row on a section that names `activity_id` or a key that
    /// joined it, newest first, each row listed once.
    ///
    /// A ride is around a change only when its track has portions on the line
    /// of the row's version, so rows written before rides were attributed by
    /// track do not list rides elsewhere. The fork list is not read.
    ///
    /// A row names the key its ride had when the row was written, so the keys
    /// are the ones `ride_sources::keys_of_ride` gives: the ride's own and
    /// every key a copy of it joined under. Each key is looked up in turn, and a
    /// row that names two of them is one row, with each relation it carries.
    ///
    /// The rows are found through `section_history_activity`, which lists the
    /// ids each row names, so the cost follows the activity and not the
    /// ledger. `instr` on the quoted id then narrows them and takes no wildcard, so an
    /// id carrying `%` or `_` matches only itself; the details are then parsed
    /// and the id must sit in one of the keys a row attributes, so a longer id
    /// that contains it, or a key that merely mentions it, is not a match. A
    /// section that no longer has a row is left out.
    pub(crate) fn ledger_changes_naming_activity(
        conn: &Connection,
        activity_id: &str,
        names: &std::collections::BTreeMap<String, String>,
    ) -> Vec<super::ActivityLedgerChange> {
        type LedgerRead = (
            i64,
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<i64>,
        );
        let keys = crate::persistence::ride_sources::keys_of_ride(conn, activity_id)
            .unwrap_or_else(|_| vec![activity_id.to_string()]);
        let mut rows: Vec<LedgerRead> = Vec::new();
        let mut listed = std::collections::HashSet::new();
        for key in &keys {
            let Ok(needle) = serde_json::to_string(key) else {
                continue;
            };
            let Ok(mut stmt) = conn.prepare(
                "SELECT h.id, h.section_id, h.at, h.kind, h.details, s.section_type, s.name,
                        h.geometry_version
                 FROM section_history h LEFT JOIN sections s ON s.id = h.section_id
                 WHERE h.details IS NOT NULL
                   AND h.id IN (SELECT history_id FROM section_history_activity WHERE activity_id = ?1)
                   AND instr(h.details, ?2) > 0",
            ) else {
                continue;
            };
            let Ok(found) = stmt.query_map(params![key, needle], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<i64>>(7)?,
                ))
            }) else {
                continue;
            };
            for row in found.flatten() {
                if listed.insert(row.0) {
                    rows.push(row);
                }
            }
        }
        rows.sort_by(|a, b| b.2.cmp(&a.2).then(b.0.cmp(&a.0)));
        let mut found = Vec::new();
        // Read once, for the first section that is gone: it lists every
        // retired section, so reading it per row would repeat the work.
        let mut retired: Option<std::collections::HashMap<String, RetiredSection>> = None;
        let mut ledgers: std::collections::BTreeMap<String, Vec<SectionHistoryEvent>> =
            std::collections::BTreeMap::new();
        let mut link = section_linker(conn, names);
        for (event_id, section_id, at, kind, details, section_type, name, geometry_version) in rows
        {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&details) else {
                continue;
            };
            let names_one_of_keys =
                |id: Option<&str>| id.is_some_and(|id| keys.iter().any(|key| key.as_str() == id));
            let lists_it = |key: &str| {
                value
                    .get(key)
                    .and_then(|v| v.as_array())
                    .is_some_and(|ids| ids.iter().any(|v| names_one_of_keys(v.as_str())))
            };
            let is_it = |key: &str| names_one_of_keys(value.get(key).and_then(|v| v.as_str()));
            let mut relations = Vec::new();
            if lists_it("around")
                && (value.get(super::AROUND_JUDGED).and_then(|v| v.as_bool()) == Some(true)
                    || row_line(conn, &section_id, geometry_version)
                        .is_none_or(|line| !rides_on_line(conn, &line, &keys).is_empty()))
            {
                relations.push("around");
            }
            if kind == super::KIND_REFERENCE_REANCHORED {
                if is_it("from") {
                    relations.push("reanchored_from");
                }
                if is_it("to") {
                    relations.push("reanchored_to");
                }
            }
            if kind == super::KIND_PR_REBASED {
                if is_it("from_activity_id") {
                    relations.push("record_lost");
                }
                if is_it("to_activity_id") {
                    relations.push("record_gained");
                }
            }
            let reference_key = match kind.as_str() {
                super::KIND_REFERENCE_ANCHORED => Some("activity"),
                super::KIND_REFERENCE_SET | super::KIND_EXPANDED => Some("activity_id"),
                _ => None,
            };
            if reference_key.is_some_and(|key| is_it(key)) {
                relations.push("reference");
            }
            let gone = section_type.is_none();
            let retirement = if gone {
                retired
                    .get_or_insert_with(|| {
                        retired_sections(conn)
                            .into_iter()
                            .map(|r| (r.section_id.clone(), r))
                            .collect()
                    })
                    .get(&section_id)
            } else {
                None
            };
            let section_type = section_type.unwrap_or_default();
            let section_name = if gone {
                retirement
                    .and_then(|r| r.name.clone())
                    .or_else(|| retired_name(conn, &section_id))
            } else if section_type == "auto" {
                names.get(&section_id).cloned().or(name)
            } else {
                name.or_else(|| names.get(&section_id).cloned())
            };
            let available = link(&section_id).available;
            let survivor = retirement
                .and_then(|r| r.into.as_deref())
                .map(|id| link(id));
            let summary = if relations.is_empty() {
                None
            } else {
                let history = ledgers
                    .entry(section_id.clone())
                    .or_insert_with(|| listed_history(conn, &section_id));
                linked_event(conn, &section_id, history, event_id, &mut link)
                    .and_then(|event| event.details)
                    .and_then(|details| details.summary)
            };
            for relation in relations {
                found.push(super::ActivityLedgerChange {
                    summary: summary.clone(),
                    event_id: crate::WholeNumber(event_id),
                    section_id: section_id.clone(),
                    section_name: section_name.clone(),
                    section_type: section_type.clone(),
                    at: at.clone(),
                    kind: kind.clone(),
                    relation: relation.to_string(),
                    available,
                    survivor: survivor.clone(),
                });
            }
        }
        // A record move is folded into the re-cut of the same instant, so
        // when that re-cut names the activity too the move is shown once, on
        // the re-cut.
        let recut_names: std::collections::HashSet<(String, String)> = found
            .iter()
            .filter(|c| c.kind == "recut")
            .map(|c| (c.section_id.clone(), c.at.clone()))
            .collect();
        found.retain(|c| {
            !(matches!(c.relation.as_str(), "record_gained" | "record_lost")
                && recut_names.contains(&(c.section_id.clone(), c.at.clone())))
        });
        found
    }

    pub(crate) fn pinned_section_version(conn: &Connection, section_id: &str) -> Option<i64> {
        conn.query_row(
            "SELECT version FROM section_pins WHERE section_id = ?",
            params![section_id],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten()
    }
}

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
            if version > 1 {
                recut_row(&engine.db, version, "");
            }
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
}
