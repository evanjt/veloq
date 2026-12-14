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

use crate::persistence::schema_info;
use crate::persistence::sql::question_marks;
use rusqlite::{OptionalExtension, params};

use crate::persistence::PersistentEngine;
use crate::persistence::codec;
use crate::persistence::sections::geometry;
use tracematch::GpsPoint;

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
/// two ends of a reference re-anchor. None of them says the activity caused
/// the change.
/// It is where the activity was around the change, never a cause.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiActivityLedgerChange")]
pub struct ActivityLedgerChange {
    pub event_id: crate::WholeNumber,
    pub section_id: String,
    /// The section's name now, absent when it has none.
    pub section_name: Option<String>,
    /// `auto` or `custom`.
    pub section_type: String,
    pub at: String,
    /// The ledger kind of the change, as in `FfiSectionHistoryEvent`.
    pub kind: String,
    /// How the row names the activity: around, fork_around, reanchored_from or
    /// reanchored_to.
    pub relation: String,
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
fn open_quarantined(path: &str) -> Option<rusqlite::Connection> {
    rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .or_else(|_| rusqlite::Connection::open(path))
        .ok()
}

/// What one quarantine salvage carried into the fresh database, per table.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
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
    let version: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) + 1 FROM section_geometry WHERE section_id = ?",
        params![section_id],
        |row| row.get(0),
    )?;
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
    let version: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) + 1 FROM section_geometry WHERE section_id = ?",
        params![section_id],
        |row| row.get(0),
    )?;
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

/// Copy the rows `select` yields from `src` into `dst` with `insert`, one
/// at a time, skipping any row that fails to read or write. Returns the
/// rows written.
fn salvage_rows(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    select: &str,
    insert: &str,
    columns: usize,
) -> usize {
    let Ok(mut stmt) = src.prepare(select) else {
        return 0;
    };
    let rows = stmt.query_map([], |row| {
        (0..columns)
            .map(|i| row.get::<_, rusqlite::types::Value>(i))
            .collect::<Result<Vec<_>, _>>()
    });
    let Ok(rows) = rows else { return 0 };
    let mut written = 0;
    for values in rows.flatten() {
        if dst
            .execute(insert, rusqlite::params_from_iter(values.iter()))
            .is_ok()
        {
            written += 1;
        }
    }
    written
}

/// The columns a table carries in BOTH databases, in the destination's order.
/// A quarantined file is one that failed to open or migrate, so its shape can
/// lag the fresh schema by any number of versions; a fixed column list would
/// salvage nothing at all from it.
fn shared_columns(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
) -> Vec<String> {
    let names = |conn: &rusqlite::Connection| -> Vec<String> {
        let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info({table})")) else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(1)) else {
            return Vec::new();
        };
        rows.flatten().collect()
    };
    let source: std::collections::BTreeSet<String> = names(src).into_iter().collect();
    names(dst)
        .into_iter()
        .filter(|c| source.contains(c))
        .collect()
}

/// Copy readable rows of one table across on the shared columns, `filter`
/// narrowing which rows qualify. Returns how many landed.
fn salvage_table(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    filter: &str,
) -> usize {
    let columns = shared_columns(src, dst, table);
    if columns.is_empty() {
        return 0;
    }
    let list = columns.join(", ");
    let placeholders = question_marks(columns.len());
    salvage_rows(
        src,
        dst,
        &format!("SELECT {list} FROM {table} {filter}"),
        &format!("INSERT OR IGNORE INTO {table} ({list}) VALUES ({placeholders})"),
        columns.len(),
    )
}

fn salvage_declared_records(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
) -> std::collections::BTreeMap<&'static str, usize> {
    let mut records = std::collections::BTreeMap::new();
    for class in [
        crate::persistence::tables::TableClass::Record,
        crate::persistence::tables::TableClass::Identity,
        crate::persistence::tables::TableClass::Device,
    ] {
        for table in crate::persistence::tables::tables_of(class) {
            records.insert(table, salvage_table(src, dst, table, ""));
        }
    }
    records
}

/// The ride-keyed table a derived clear empties whole rather than per ride, so
/// the next detect sees every kept ride again.
const RIDE_TABLES_CLEARED_WHOLE: &[&str] = &["processed_activities"];

/// A row of a ride-keyed identity table names a ride the fresh database holds
/// nothing of: no catalogue row, no body and no original.
const UNHELD_RIDE: &str = "activity_id NOT IN (SELECT id FROM activities)
     AND activity_id NOT IN (SELECT activity_id FROM activity_bodies)
     AND activity_id NOT IN (SELECT activity_id FROM ride_originals)";

/// What a quarantine did with the rides no source serves again.
#[derive(Debug, Default, Clone, Copy)]
struct RideSalvage {
    carried: usize,
    lost: usize,
}

/// Carry across every ride a derived clear keeps, the complement of
/// `CLEAR_DROPPABLE_SQL`, and let go of every source a fresh database no
/// longer holds a ride for.
///
/// A ride read from a file or recorded on the phone has no upstream to refill
/// it, so its catalogue row comes across with every row the declaration keys
/// on it, as a derived clear leaves them. A ride whose catalogue row could not
/// be read keeps only its original, which the Identity salvage already
/// carried, for the rebuild from originals. Runs after the Identity tables
/// and the athlete's sections are in the fresh database: the rule reads
/// `ride_originals` there, and the members of a carried ride on a salvaged
/// section have both their parents.
fn salvage_kept_rides(src: &rusqlite::Connection, dst: &rusqlite::Connection) -> RideSalvage {
    let carried = carry_kept_rides(src, dst) + originals_owed_a_rebuild(dst);
    let _ = src.execute_batch("DROP TABLE IF EXISTS temp.salvage_kept");
    let _ = dst.execute_batch("DROP TABLE IF EXISTS temp.salvage_catalogue");
    RideSalvage {
        carried,
        lost: release_unheld_rides(dst),
    }
}

/// The rides the rebuild from originals will store: held by an original or a
/// recording's file, with no catalogue row or body carried for them.
pub(crate) fn originals_owed_a_rebuild(dst: &rusqlite::Connection) -> usize {
    let held = |key: &str| {
        dst.query_row(
            "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
                 OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
            params![key],
            |row| row.get::<_, bool>(0),
        )
        .unwrap_or(false)
    };
    crate::net::import::rebuild::owed_keys(dst)
        .map_or(0, |keys| keys.iter().filter(|key| !held(key)).count())
}

/// Read each ride `table` lists, keyed by `key`, with its intervals.icu link
/// when the file's shape has one, into `temp.salvage_catalogue` on `dst`.
/// Answers whether every row read: a table that broke off part way may have
/// lost any row, so its silence about a ride says nothing.
fn read_catalogue(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    key: &str,
) -> bool {
    let link = if shared_columns(src, dst, table)
        .iter()
        .any(|c| c == "intervals_id")
    {
        "intervals_id"
    } else {
        "NULL"
    };
    let Ok(mut stmt) = src.prepare(&format!("SELECT {key}, {link} FROM {table}")) else {
        return false;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
    }) else {
        return false;
    };
    let mut whole = true;
    for row in rows {
        match row {
            Ok((id, intervals_id)) => {
                let _ = dst.execute(
                    "INSERT OR IGNORE INTO temp.salvage_catalogue (id, intervals_id) VALUES (?1, ?2)",
                    params![id, intervals_id],
                );
            }
            Err(_) => whole = false,
        }
    }
    whole
}

/// Copy the kept rides and every row keyed on them. Returns the rides that
/// arrived with a catalogue row or a body.
fn carry_kept_rides(src: &rusqlite::Connection, dst: &rusqlite::Connection) -> usize {
    use crate::persistence::tables::{TableClass, declared_tables};
    if dst
        .execute_batch(
            "CREATE TEMP TABLE IF NOT EXISTS salvage_catalogue
                 (id TEXT PRIMARY KEY, intervals_id TEXT);
             DELETE FROM temp.salvage_catalogue;",
        )
        .is_err()
    {
        return 0;
    }
    // A ride without a track has a body and no catalogue row, which is also
    // what a ride whose catalogue row was lost looks like. Only a catalogue
    // that read whole tells the two apart.
    if read_catalogue(src, dst, "activities", "id") {
        read_catalogue(src, dst, "activity_bodies", "activity_id");
    }
    let kept: Vec<String> = {
        let Ok(mut stmt) = dst.prepare(&format!(
            "SELECT a.id FROM temp.salvage_catalogue a WHERE NOT {}",
            crate::persistence::ride_sources::CLEAR_DROPPABLE_SQL
        )) else {
            return 0;
        };
        let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(0)) else {
            return 0;
        };
        rows.flatten().collect()
    };
    if kept.is_empty()
        || src
            .execute_batch(
                "CREATE TEMP TABLE IF NOT EXISTS salvage_kept (id TEXT PRIMARY KEY);
                 DELETE FROM temp.salvage_kept;",
            )
            .is_err()
    {
        return 0;
    }
    for id in &kept {
        let _ = src.execute(
            "INSERT OR IGNORE INTO temp.salvage_kept (id) VALUES (?1)",
            params![id],
        );
    }
    // The catalogue first: the track and the rows that cascade from it
    // name it as their parent.
    let keyed = |table: &str| {
        shared_columns(src, dst, table)
            .iter()
            .any(|c| c == "activity_id")
    };
    let children = declared_tables()
        .iter()
        .filter(|t| matches!(t.class, TableClass::Mirror | TableClass::Derived))
        .filter(|t| t.name != "activities" && !RIDE_TABLES_CLEARED_WHOLE.contains(&t.name))
        .map(|t| t.name)
        .filter(|name| keyed(name));
    salvage_table(
        src,
        dst,
        "activities",
        "WHERE id IN (SELECT id FROM temp.salvage_kept)",
    );
    for table in children {
        salvage_table(
            src,
            dst,
            table,
            "WHERE activity_id IN (SELECT id FROM temp.salvage_kept)",
        );
    }
    // What the catalogue wipe of a derived clear leaves of a kept ride: the
    // laps and records on the sections that stand, and the attempts the
    // athlete took out of a route, which the next regroup puts back.
    if let Err(error) = dst.execute_batch(
        "DELETE FROM section_activities WHERE section_id NOT IN (SELECT id FROM sections);
         DELETE FROM activity_indicators WHERE target_id NOT IN (SELECT id FROM sections);
         DELETE FROM activity_matches WHERE excluded = 0;",
    ) {
        log::warn!(
            "veloqrs: [salvage] could not settle the carried rides' catalogue rows: {error}"
        );
    }
    if let Err(error) = crate::persistence::schema::recompute_all_heatmap(dst) {
        log::warn!(
            "veloqrs: [salvage] could not count the carried rides into the heatmap: {error}"
        );
    }
    kept.iter()
        .filter(|id| {
            dst.query_row(
                "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
                     OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
                params![id],
                |row| row.get::<_, bool>(0),
            )
            .unwrap_or(false)
        })
        .count()
}

/// Drop every source, identity and import row naming a ride the fresh database
/// holds nothing of, so a sync fetches a synced ride again and an import
/// takes the file of a lost one. Returns the rides read from a file that were
/// lost this way.
fn release_unheld_rides(dst: &rusqlite::Connection) -> usize {
    let lost = dst
        .query_row(
            &format!(
                "SELECT COUNT(DISTINCT activity_id) FROM ride_sources
                  WHERE kind = ?1 AND {UNHELD_RIDE}"
            ),
            params![crate::persistence::ride_sources::FILE],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0);
    for table in ["ride_sources", "ride_identity", "import_seen"] {
        if let Err(error) = dst.execute(
            &format!("DELETE FROM {table} WHERE activity_id IS NOT NULL AND {UNHELD_RIDE}"),
            [],
        ) {
            log::warn!(
                "veloqrs: [salvage] could not release the {table} rows of lost rides: {error}"
            );
        }
    }
    usize::try_from(lost).unwrap_or(0)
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
        append_history_on(
            conn,
            section_id,
            KIND_PR_REBASED,
            Some(&details.to_string()),
            None,
            None,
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
            append_history_on(conn, from, KIND_NAME_RELEASED, Some(&details), None, None)?;
        }
        // A restored name finding its ground for the first time is the restore
        // placing it, and the record's own ledger already says how the name came.
        let placed_by_restore = from.is_none()
            && corridor
                .intent_id
                .starts_with(crate::persistence::record_restore::RESTORED_INTENT_PREFIX);
        if let Some(to) = to.filter(|_| !placed_by_restore) {
            append_history_on(conn, to, KIND_NAME_TAKEN, Some(&details), None, None)?;
        }
    }
    Ok(())
}

/// Append one lifecycle event row at `at`, or at the current time when `at` is
/// None. An upgrade backdates its baseline row to when the catalogue it
/// describes was actually cut; a live event passes None. Returns the event row
/// id. Connection-level for the same transactional reason as
/// [`record_geometry_on`].
pub(in crate::persistence) fn append_history_on(
    conn: &rusqlite::Connection,
    section_id: &str,
    kind: &str,
    details: Option<&str>,
    geometry_version: Option<i64>,
    at: Option<&str>,
) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO section_history (section_id, at, kind, details, geometry_version)
         VALUES (?, COALESCE(?, datetime('now')), ?, ?, ?)",
        params![section_id, at, kind, details, geometry_version],
    )?;
    Ok(conn.last_insert_rowid())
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
    append_history_on(conn, &id, KIND_BASELINE, Some(&details), Some(1), Some(&at))?;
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
    append_history_on(
        conn,
        section_id,
        KIND_ALGORITHM_CHANGED,
        Some(&details),
        prior_version,
        None,
    )
}

/// Record that `old_id` gave way to `new_id`, on both ids, so the ledger reads
/// forwards from the retired section and backwards from its replacement.
pub(super) fn append_superseded_pair_on(
    conn: &rusqlite::Connection,
    old_id: &str,
    new_id: &str,
    overlap_fraction: Option<f64>,
) -> rusqlite::Result<(i64, i64)> {
    append_superseded_pair_with_on(conn, old_id, new_id, overlap_fraction, Default::default())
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
    let old_event = append_history_on(
        conn,
        old_id,
        KIND_SUPERSEDED,
        Some(&old_details),
        None,
        None,
    )?;
    let new_event = append_history_on(
        conn,
        new_id,
        KIND_SUPERSEDED,
        Some(&new_details),
        None,
        None,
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
        append_superseded_pair_on(&self.db, old_id, new_id, overlap_fraction)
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
        type PendingRow = (String, i64, u32, u32, Option<i64>, bool);
        let pending: Vec<PendingRow> = self
            .db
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
            let Some(line) = geometry::rebuild_counted(
                &self.db,
                (activity_id, start, end, reversed),
                point_count,
            ) else {
                continue;
            };
            written += self.db.execute(
                "UPDATE section_geometry SET blob = ? WHERE section_id = ? AND version = ?",
                params![codec::encode_polyline(&line), section_id, version],
            )?;
        }
        Ok(written)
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

    /// Append one lifecycle event at the current time. Returns the event row id.
    pub fn append_section_history(
        &mut self,
        section_id: &str,
        kind: &str,
        details: Option<&str>,
        geometry_version: Option<i64>,
    ) -> rusqlite::Result<i64> {
        append_history_on(&self.db, section_id, kind, details, geometry_version, None)
    }

    /// Append one lifecycle event at `at`, for a row that records something
    /// which happened before this call.
    pub fn append_section_history_at(
        &mut self,
        section_id: &str,
        kind: &str,
        details: Option<&str>,
        geometry_version: Option<i64>,
        at: &str,
    ) -> rusqlite::Result<i64> {
        append_history_on(
            &self.db,
            section_id,
            kind,
            details,
            geometry_version,
            Some(at),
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
    pub fn salvage_ledger_from(&self, corrupt_path: &str) -> SalvageCounts {
        // Taken before the quarantined file opens so it drops after the
        // connection closes: every read below runs under it, and the
        // suspension waits for the salvage to end.
        let Some(_read) = crate::persistence::suspension::begin_read() else {
            log::warn!("veloqrs: [salvage] Refused while the engine is suspended");
            return SalvageCounts::default();
        };
        let Some(src) = open_quarantined(corrupt_path) else {
            return SalvageCounts::default();
        };
        // Guarded on the source's own shape: an older file may lack a column,
        // and one missing name would fail the whole statement.
        let geometry_columns = shared_columns(&src, &self.db, "section_geometry");
        let geometry = if geometry_columns.is_empty() {
            0
        } else {
            let names = geometry_columns.join(", ");
            let marks = question_marks(geometry_columns.len());
            salvage_rows(
                &src,
                &self.db,
                &format!("SELECT {names} FROM section_geometry ORDER BY section_id, version"),
                &format!("INSERT OR IGNORE INTO section_geometry ({names}) VALUES ({marks})"),
                geometry_columns.len(),
            )
        };
        let records = salvage_declared_records(&src, &self.db);
        let needs_name_promotion = schema_info::get(&src, "named_backfill_done")
            .ok()
            .flatten()
            .is_none();
        let promoted_names = if needs_name_promotion {
            PersistentEngine::promote_legacy_named_rows(&src, &self.db, false).unwrap_or(0)
        } else {
            0
        };
        // Ownership is any of the three marks a promotion leaves, the backed-up
        // line counting in either of its columns, matching the predicate the
        // detection wipe spares and `durable_intent_rows` reads.
        // Guarded on the source's own shape: an older file may lack a column,
        // and one missing name would fail the whole statement.
        let owned = [
            "section_type = 'custom'",
            "is_user_defined = 1",
            "original_polyline_blob IS NOT NULL",
            "original_polyline_json IS NOT NULL",
        ];
        let present = shared_columns(&src, &self.db, "sections");
        let predicate: Vec<&str> = owned
            .iter()
            .copied()
            .filter(|clause| present.iter().any(|c| clause.starts_with(c.as_str())))
            .collect();
        let sections = if predicate.is_empty() {
            0
        } else {
            salvage_table(
                &src,
                &self.db,
                "sections",
                &format!("WHERE {}", predicate.join(" OR ")),
            )
        };
        let rides = salvage_kept_rides(&src, &self.db);
        let schema_from: i32 = schema_info::get_integer(&src, "schema_version")
            .ok()
            .flatten()
            .and_then(|v| i32::try_from(v).ok())
            .unwrap_or(0);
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
        SalvageCounts {
            history: records["section_history"],
            geometry,
            pins: records["section_pins"],
            sections,
            intents: records["section_intents"] + promoted_names,
            recordings: records["recordings"],
            route_names: records["route_names"],
            rides_carried: rides.carried,
            rides_lost: rides.lost,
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

    /// How many of the ledger's retired sections hold an `archived` row: the
    /// cutover's, or a record restore's pending state. A plain dissolve writes
    /// no archived row, so a library whose sections a detect dissolved, with no
    /// cutover behind it, reads zero here. That is what the "your matching
    /// changed" card gates on, and not the wider retired list.
    pub(crate) fn archived_retired_count(conn: &Connection, retired: &[RetiredSection]) -> u32 {
        if retired.is_empty() {
            return 0;
        }
        let ids: Vec<String> = retired.iter().map(|r| r.section_id.clone()).collect();
        let placeholders = crate::persistence::sql::question_marks(ids.len());
        let sql = format!(
            "SELECT COUNT(DISTINCT section_id) FROM section_history
             WHERE kind = ? AND section_id IN ({placeholders})"
        );
        let kind = super::KIND_ARCHIVED.to_string();
        let mut params: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(ids.len() + 1);
        params.push(&kind);
        for id in &ids {
            params.push(id);
        }
        conn.prepare(&sql)
            .and_then(|mut stmt| stmt.query_row(params.as_slice(), |row| row.get::<_, i64>(0)))
            .map(|n| n as u32)
            .unwrap_or(0)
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

    /// What a retirement event records of the section as it left: the name
    /// it was shown under and its length, read before its row is deleted.
    pub(crate) fn retirement_snapshot_on(
        conn: &Connection,
        section_id: &str,
        details: &mut serde_json::Map<String, serde_json::Value>,
    ) {
        if let Some(name) =
            crate::persistence::sections::naming::pooled::section_name(conn, section_id)
        {
            details.insert("name".into(), serde_json::json!(name));
        }
        let distance: Option<f64> = conn
            .query_row(
                "SELECT distance_meters FROM sections WHERE id = ?",
                [section_id],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten();
        if let Some(distance) = distance.filter(|d| *d > 0.0) {
            details.insert("distance_meters".into(), serde_json::json!(distance));
        }
        let visits: Option<u32> = conn
            .query_row(
                "SELECT visit_count FROM sections WHERE id = ?",
                [section_id],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten();
        if let Some(visits) = visits {
            details.insert("visit_count".into(), serde_json::json!(visits));
        }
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

    /// The line a ledger row narrates: its stored version, or the newest
    /// stored one that decodes when the row names none, as a retirement does.
    /// A section that never stored a version narrates its current line.
    fn row_line(
        conn: &Connection,
        section_id: &str,
        geometry_version: Option<i64>,
    ) -> Vec<GpsPoint> {
        let line = |version: i64| {
            section_geometry_version(conn, section_id, version)
                .map(|(points, _)| points)
                .filter(|points| points.len() >= 2)
        };
        geometry_version
            .and_then(line)
            .or_else(|| {
                section_geometry_versions(conn, section_id)
                    .iter()
                    .rev()
                    .find_map(|v| line(v.version))
            })
            .or_else(|| {
                super::geometry::stored_line(conn, section_id)
                    .ok()
                    .filter(|points| points.len() >= 2)
            })
            .unwrap_or_default()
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
        if line.is_empty() {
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

    pub(crate) fn linked_section_history(
        conn: &Connection,
        section_id: &str,
        names: &std::collections::BTreeMap<String, String>,
    ) -> Vec<crate::FfiSectionHistoryEvent> {
        let mut history = section_history(conn, section_id);
        // The cutover's snapshot row is bookkeeping for the diff and the
        // backup. The shape it keeps is in the version list, and the
        // `algorithm_changed` row is what tells the change.
        history.retain(|event| event.kind != super::KIND_ARCHIVED);
        let mut target = conn.prepare(
            "SELECT section_type, name, disabled, superseded_by FROM sections WHERE id = ?",
        );
        let mut link = |id: &str| {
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
                        names.get(id).cloned().or(name)
                    } else {
                        name.or_else(|| names.get(id).cloned())
                    },
                    available: !disabled && superseded_by.is_none(),
                },
                None => crate::FfiSectionLink {
                    id: id.to_string(),
                    name: None,
                    available: false,
                },
            }
        };
        let mut events: Vec<crate::FfiSectionHistoryEvent> = history
            .into_iter()
            .map(|event| crate::FfiSectionHistoryEvent {
                id: event.id as f64,
                at: event.at,
                details: crate::persistence::sections::ledger_details::event_details(
                    event.details.as_deref(),
                    &event.kind,
                    &mut link,
                )
                .map(|mut details| {
                    let line = row_line(conn, section_id, event.geometry_version);
                    if !around_is_judged(event.details.as_deref()) {
                        details.around = rides_on_line(conn, &line, &details.around);
                    }
                    let before = line_before(conn, section_id, event.geometry_version);
                    details.summary = crate::persistence::sections::ledger_details::change_summary(
                        event.details.as_deref(),
                        &event.kind,
                        &before,
                        &line,
                        &mut link,
                    );
                    details
                }),
                kind: event.kind,
                geometry_version: event.geometry_version.map(|v| v as f64),
            })
            .collect();
        crate::persistence::sections::ledger_details::fold_record_moves(&mut events);
        events
    }

    /// The line of the newest stored version older than a row's own, which a
    /// re-cut is compared with. A row that names no version, or the first
    /// stored one, has none.
    fn line_before(
        conn: &Connection,
        section_id: &str,
        geometry_version: Option<i64>,
    ) -> Vec<GpsPoint> {
        let Some(version) = geometry_version else {
            return Vec::new();
        };
        section_geometry_versions(conn, section_id)
            .iter()
            .rev()
            .filter(|v| v.version < version)
            .find_map(|v| {
                section_geometry_version(conn, section_id, v.version)
                    .map(|(points, _)| points)
                    .filter(|points| points.len() >= 2)
            })
            .unwrap_or_default()
    }

    /// Every ledger row on a section that names `activity_id`, newest first.
    ///
    /// A ride is around a change only when its track has portions on the line
    /// of the row's version, so rows written before rides were attributed by
    /// track do not list rides elsewhere. The fork list is not read.
    ///
    /// `instr` on the quoted id narrows the rows and takes no wildcard, so an
    /// id carrying `%` or `_` matches only itself; the details are then parsed
    /// and the id must sit in one of the keys a row attributes, so a longer id
    /// that contains it, or a key that merely mentions it, is not a match. A
    /// section that no longer has a row is left out.
    pub(crate) fn ledger_changes_naming_activity(
        conn: &Connection,
        activity_id: &str,
        names: &std::collections::BTreeMap<String, String>,
    ) -> Vec<super::ActivityLedgerChange> {
        let Ok(needle) = serde_json::to_string(activity_id) else {
            return Vec::new();
        };
        let Ok(mut stmt) = conn.prepare(
            "SELECT h.id, h.section_id, h.at, h.kind, h.details, s.section_type, s.name,
                    h.geometry_version
             FROM section_history h JOIN sections s ON s.id = h.section_id
             WHERE h.details IS NOT NULL AND instr(h.details, ?) > 0
             ORDER BY h.at DESC, h.id DESC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map(params![needle], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<i64>>(7)?,
            ))
        });
        let Ok(rows) = rows else {
            return Vec::new();
        };
        let mut found = Vec::new();
        let mut ledgers: std::collections::BTreeMap<String, Vec<crate::FfiSectionHistoryEvent>> =
            std::collections::BTreeMap::new();
        for (event_id, section_id, at, kind, details, section_type, name, geometry_version) in
            rows.flatten()
        {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&details) else {
                continue;
            };
            let lists_it = |key: &str| {
                value
                    .get(key)
                    .and_then(|v| v.as_array())
                    .is_some_and(|ids| ids.iter().any(|v| v.as_str() == Some(activity_id)))
            };
            let is_it = |key: &str| value.get(key).and_then(|v| v.as_str()) == Some(activity_id);
            let mut relations = Vec::new();
            if lists_it("around")
                && (value.get(super::AROUND_JUDGED).and_then(|v| v.as_bool()) == Some(true)
                    || !rides_on_line(
                        conn,
                        &row_line(conn, &section_id, geometry_version),
                        &[activity_id.to_string()],
                    )
                    .is_empty())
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
            let section_name = if section_type == "auto" {
                names.get(&section_id).cloned().or(name)
            } else {
                name.or_else(|| names.get(&section_id).cloned())
            };
            let summary = if relations.is_empty() {
                None
            } else {
                ledgers
                    .entry(section_id.clone())
                    .or_insert_with(|| linked_section_history(conn, &section_id, names))
                    .iter()
                    .find(|event| event.id == event_id as f64)
                    .and_then(|event| event.details.as_ref())
                    .and_then(|details| details.summary.clone())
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
                });
            }
        }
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
                assert_eq!(counts[table], 1, "{table} must be copied");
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

    /// The milestone asks whether the newest stored version is already the
    /// line it is about to keep. An exact version answers that from its
    /// triple, so dropping its blob must not make every change look like a
    /// change and write a version per detect.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_milestone_of_an_unchanged_exact_version_writes_no_second_copy() {
        let (engine, _dir, stored) = engine_with_ride();
        let line = stored[20..60].to_vec();
        let reference = Some(("a1", 20u32, 60u32, false));
        record_geometry_on(&engine.db, "s1", &line, false, reference).expect("record");

        let milestoned = milestone_prior_geometry_on(&engine.db, "s1", Some(&line))
            .expect("milestone")
            .expect("a stored version to keep");

        assert_eq!(milestoned, 1, "the version already stored is the milestone");
        assert_eq!(versions(&engine.db, "s1"), vec![1]);
    }

    /// Scenario: an exact version was cut from a stream that a sync has since
    /// replaced, and the section row still names the same triple.
    ///
    /// Expected behaviour: the version no longer rebuilds, so it is not the
    /// line being kept, and the current line lands as a new milestone.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_milestone_does_not_keep_an_exact_version_whose_stream_was_replaced() {
        let (engine, _dir, stored) = engine_with_ride();
        let line = stored[20..60].to_vec();
        record_geometry_on(&engine.db, "s1", &line, false, Some(("a1", 20, 60, false)))
            .expect("record");
        engine
            .db
            .execute(
                "UPDATE section_geometry SET point_count = ? WHERE section_id = 's1'",
                params![stored.len() as i64 - 1],
            )
            .expect("age the version");

        let milestoned = milestone_prior_geometry_on(&engine.db, "s1", Some(&line))
            .expect("milestone")
            .expect("a version");

        assert_eq!(milestoned, 2);
        assert_eq!(versions(&engine.db, "s1"), vec![1, 2]);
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

    fn seed_birth(
        engine: &PersistentEngine,
        child: &str,
        parent: &str,
        line_order: Option<u32>,
        live: bool,
    ) {
        if live {
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at)
                     VALUES (?1, 'auto', 'Part', 'Ride', '[]', 100.0, 0, 1,
                        '2026-01-01T00:00:00Z')",
                    [child],
                )
                .expect("section");
        }
        let mut details = serde_json::json!({
            "split_from": parent,
            "discriminator": "2",
        });
        if let Some(order) = line_order {
            details["line_order"] = serde_json::json!(order);
        }
        engine
            .db
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details)
                 VALUES (?1, '2026-01-01T00:00:00Z', 'formed', ?2)",
                params![child, details.to_string()],
            )
            .expect("birth");
    }

    fn parts_of(engine: &PersistentEngine, ids: &[&str]) -> Vec<u32> {
        let lineages = engine.section_lineages();
        ids.iter()
            .map(|id| {
                lineages
                    .iter()
                    .find(|l| l.section_id == *id)
                    .unwrap_or_else(|| panic!("{id} has no lineage"))
                    .part
            })
            .collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_child_after_the_retained_piece_is_part_two() {
        let engine = PersistentEngine::in_memory().expect("engine");
        seed_birth(&engine, "c", "p", Some(2), true);
        assert_eq!(parts_of(&engine, &["c"]), vec![2]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn children_either_side_of_the_retained_piece_are_parts_one_and_three() {
        let engine = PersistentEngine::in_memory().expect("engine");
        seed_birth(&engine, "before", "p", Some(1), true);
        seed_birth(&engine, "after", "p", Some(3), true);
        assert_eq!(parts_of(&engine, &["before", "after"]), vec![1, 3]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_split_numbers_after_the_first_in_birth_order() {
        let engine = PersistentEngine::in_memory().expect("engine");
        seed_birth(&engine, "a", "p", Some(1), true);
        seed_birth(&engine, "b", "p", Some(2), true);
        seed_birth(&engine, "c", "p", Some(1), true);
        seed_birth(&engine, "d", "p", Some(2), true);
        assert_eq!(parts_of(&engine, &["a", "b", "c", "d"]), vec![1, 2, 3, 4]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_child_without_a_recorded_place_follows_the_highest_held() {
        let engine = PersistentEngine::in_memory().expect("engine");
        seed_birth(&engine, "a", "p", Some(4), true);
        seed_birth(&engine, "legacy", "p", None, true);
        assert_eq!(parts_of(&engine, &["a", "legacy"]), vec![4, 5]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_child_with_no_place_and_no_siblings_is_part_one() {
        let engine = PersistentEngine::in_memory().expect("engine");
        seed_birth(&engine, "legacy", "p", None, true);
        assert_eq!(parts_of(&engine, &["legacy"]), vec![1]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_dissolved_sibling_keeps_its_place_held() {
        let engine = PersistentEngine::in_memory().expect("engine");
        seed_birth(&engine, "gone", "p", Some(2), false);
        seed_birth(&engine, "kept", "p", Some(3), true);
        seed_birth(&engine, "later", "p", Some(2), true);
        assert_eq!(parts_of(&engine, &["kept", "later"]), vec![3, 4]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn parents_number_their_children_independently() {
        let engine = PersistentEngine::in_memory().expect("engine");
        seed_birth(&engine, "a", "p", Some(2), true);
        seed_birth(&engine, "b", "q", Some(2), true);
        assert_eq!(parts_of(&engine, &["a", "b"]), vec![2, 2]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rewritten_birth_row_keeps_the_first_place() {
        let engine = PersistentEngine::in_memory().expect("engine");
        seed_birth(&engine, "a", "p", Some(2), true);
        seed_birth(&engine, "a", "p", Some(5), false);
        seed_birth(&engine, "b", "p", Some(2), true);
        assert_eq!(parts_of(&engine, &["a", "b"]), vec![2, 3]);
    }

    fn section_row(engine: &PersistentEngine, id: &str, section_type: &str, name: &str) {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at)
                 VALUES (?1, ?2, ?3, 'Ride', '[]', 1000.0, 0, 1, '2026-01-01T00:00:00Z')",
                params![id, section_type, name],
            )
            .expect("section");
    }

    fn change(engine: &PersistentEngine, section_id: &str, kind: &str, at: &str, details: &str) {
        append_history_on(&engine.db, section_id, kind, Some(details), None, Some(at))
            .expect("history row");
    }

    fn relations_of(conn: &rusqlite::Connection, activity_id: &str) -> Vec<(String, String)> {
        let names = std::collections::BTreeMap::new();
        pooled::ledger_changes_naming_activity(conn, activity_id, &names)
            .into_iter()
            .map(|c| (c.section_id, c.relation))
            .collect()
    }

    fn path(latitude: f64, longitude: f64) -> Vec<tracematch::GpsPoint> {
        (0..100)
            .map(|i| tracematch::GpsPoint {
                latitude: latitude + f64::from(i) * 0.000_1,
                longitude,
                elevation: None,
            })
            .collect()
    }

    /// A section whose stored line is `path(46.0, 7.0)`, a ride on it (`near`),
    /// a ride 500 km away (`far`), a ride with no stored track (`gone`), and a
    /// stored row that lists all three.
    fn stored_row_listing_far_rides() -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        section_row(&engine, "s1", "auto", "Climb");
        engine
            .add_activity("near".into(), path(46.0, 7.0), "Ride".into())
            .expect("near");
        engine
            .add_activity("far".into(), path(50.5, 7.0), "Ride".into())
            .expect("far");
        let version = record_archived_geometry_on(&engine.db, "s1", &path(46.0, 7.0), None)
            .expect("line")
            .expect("version");
        append_history_on(
            &engine.db,
            "s1",
            "recut",
            Some(r#"{"around":["near","far","gone"],"fork_around":["far"]}"#),
            Some(version),
            Some("2026-02-01 10:00:00"),
        )
        .expect("row");
        engine
    }

    /// Scenario: a row written before rides were attributed by track lists a
    /// ride on the line, a ride 500 km away and a ride whose track is gone.
    ///
    /// Expected behaviour: the section's ledger read keeps only the ride on
    /// the line. The far ride's activity read lists no change, the near
    /// ride's lists one, and neither lists the fork key.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_row_lists_only_the_rides_on_its_version_line() {
        let engine = stored_row_listing_far_rides();
        let names = std::collections::BTreeMap::new();

        let history = pooled::linked_section_history(&engine.db, "s1", &names);
        let details = history[0].details.as_ref().expect("details");
        assert_eq!(details.around, vec!["near".to_string()]);

        assert!(relations_of(&engine.db, "far").is_empty());
        assert!(relations_of(&engine.db, "gone").is_empty());
        assert_eq!(
            relations_of(&engine.db, "near"),
            vec![("s1".to_string(), "around".to_string())]
        );
    }

    /// Scenario: a re-cut removed the tail of a section's line, and the row
    /// the writer stamped lists a ride only on that removed tail.
    ///
    /// Expected behaviour: the writer judged the ride against the line before
    /// and after the change, so the section's ledger and the ride's activity
    /// read both keep it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stamped_row_keeps_a_ride_on_the_ground_the_recut_removed() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        section_row(&engine, "s1", "auto", "Climb");
        engine
            .add_activity(
                "tail_only".into(),
                path(46.0, 7.0)[60..].to_vec(),
                "Ride".into(),
            )
            .expect("tail_only");
        record_archived_geometry_on(&engine.db, "s1", &path(46.0, 7.0), None)
            .expect("long line")
            .expect("first version");
        let recut = record_archived_geometry_on(&engine.db, "s1", &path(46.0, 7.0)[..50], None)
            .expect("short line")
            .expect("second version");
        append_history_on(
            &engine.db,
            "s1",
            "recut",
            Some(r#"{"around":["tail_only"],"around_judged":true}"#),
            Some(recut),
            Some("2026-02-01 10:00:00"),
        )
        .expect("row");
        let names = std::collections::BTreeMap::new();

        let history = pooled::linked_section_history(&engine.db, "s1", &names);
        let details = history[0].details.as_ref().expect("details");
        assert_eq!(details.around, vec!["tail_only".to_string()]);
        assert_eq!(
            relations_of(&engine.db, "tail_only"),
            vec![("s1".to_string(), "around".to_string())]
        );
    }

    /// Scenario: a ride on a re-cut section's line reads the section's changes.
    ///
    /// Expected behaviour: the activity read carries the same summary the
    /// section's own ledger read gives that row, so both screens word it alike.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_change_carries_the_summary_its_section_ledger_reads() {
        let engine = stored_row_listing_far_rides();
        let names = std::collections::BTreeMap::new();

        let history = pooled::linked_section_history(&engine.db, "s1", &names);
        let expected = history[0]
            .details
            .as_ref()
            .and_then(|d| d.summary.clone())
            .expect("a re-cut row reads a summary");
        assert!(expected.length_after.is_some());

        let found = pooled::ledger_changes_naming_activity(&engine.db, "near", &names);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].summary, Some(expected));
    }

    /// Scenario: a section's line is stored at 99 points, then re-cut 50
    /// points longer at the end with a traffic cliff recorded at the new end,
    /// and the re-cut moved a ride record in the same step.
    ///
    /// Expected behaviour: the ledger read gives the re-cut row its two lengths,
    /// the end as the part that moved, the cliff's counts, and the record move
    /// folded onto it. The rebase row points at the re-cut and the first row
    /// of the version reads no part that moved.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_ledger_read_summarises_a_recut_against_the_version_before() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        section_row(&engine, "s1", "auto", "Climb");
        engine
            .add_activity("a1".into(), path(46.0, 7.0), "Ride".into())
            .expect("a1");
        let longer: Vec<tracematch::GpsPoint> = (0..150)
            .map(|i| tracematch::GpsPoint::new(46.0 + f64::from(i) * 0.000_1, 7.0))
            .collect();
        let first = record_archived_geometry_on(&engine.db, "s1", &path(46.0, 7.0), None)
            .expect("line")
            .expect("version");
        let second = record_archived_geometry_on(&engine.db, "s1", &longer, None)
            .expect("line")
            .expect("version");
        assert!(second > first);
        let cliff = serde_json::json!({"boundaries": [{
            "kind": "traffic_cliff", "thin": 4, "thick": 15,
            "latitude": 46.0 + 149.0 * 0.000_1, "longitude": 7.0}]})
        .to_string();
        let at = "2026-02-01 10:00:00";
        append_history_on(
            &engine.db,
            "s1",
            "formed",
            Some("{}"),
            Some(first),
            Some(at),
        )
        .expect("row");
        append_history_on(
            &engine.db,
            "s1",
            "recut",
            Some(&cliff),
            Some(second),
            Some(at),
        )
        .expect("row");
        change(
            &engine,
            "s1",
            KIND_PR_REBASED,
            at,
            r#"{"sport":"Ride","direction":"same","from_time":600.0,"to_time":580.0}"#,
        );

        let names = std::collections::BTreeMap::new();
        let history = pooled::linked_section_history(&engine.db, "s1", &names);
        let summary = |index: usize| {
            history[index]
                .details
                .as_ref()
                .and_then(|d| d.summary.clone())
        };
        let recut = summary(1).expect("summary");
        assert!((recut.length_before.expect("before") - 1101.0).abs() < 10.0);
        assert!((recut.length_after.expect("after") - 1657.0).abs() < 10.0);
        assert_eq!(recut.moved.as_deref(), Some("end"));
        let reason = recut.reason.expect("reason");
        assert_eq!(
            (reason.kind.as_str(), reason.count, reason.of),
            ("traffic_cliff", Some(11), Some(15))
        );
        assert_eq!(recut.records.len(), 1);
        assert_eq!(summary(2).and_then(|s| s.folded_into), Some(history[1].id));
        assert!(summary(0).expect("formed").moved.is_none());
    }

    /// Scenario: a fork re-cut and a pending change both name activity `a1` on
    /// their sections' ledgers, and a re-anchor moved a line off `a1`.
    ///
    /// Expected behaviour: the activity's read lists each change once with how
    /// it names the activity (the fork list is not read), newest first, and a row naming only `a10` or
    /// `a1` as a substring of another id is not a match.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ledger_row_naming_an_activity_is_found_from_the_activity() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        section_row(&engine, "s1", "auto", "Climb");
        section_row(&engine, "s2", "custom", "Loop");
        engine
            .add_activity("a1".into(), path(46.0, 7.0), "Ride".into())
            .expect("a1");
        let version = record_archived_geometry_on(&engine.db, "s1", &path(46.0, 7.0), None)
            .expect("line")
            .expect("version");
        append_history_on(
            &engine.db,
            "s1",
            "recut",
            Some(r#"{"around":["a1","a2"],"fork_around":["a1"]}"#),
            Some(version),
            Some("2026-02-01 10:00:00"),
        )
        .expect("row");
        change(
            &engine,
            "s2",
            KIND_REFERENCE_REANCHORED,
            "2026-03-01 10:00:00",
            r#"{"from":"a1","to":"a3","cause":"activity_removed"}"#,
        );
        change(
            &engine,
            "s1",
            "recut",
            "2026-04-01 10:00:00",
            r#"{"around":["a10"]}"#,
        );
        change(
            &engine,
            "s1",
            "recut",
            "2026-05-01 10:00:00",
            r#"{"split_from":"a1"}"#,
        );
        change(&engine, "s1", "recut", "2026-06-01 10:00:00", "not json a1");

        let names = std::collections::BTreeMap::from([("s1".to_string(), "Named".to_string())]);
        let found = pooled::ledger_changes_naming_activity(&engine.db, "a1", &names);
        let shape: Vec<(&str, &str, Option<&str>)> = found
            .iter()
            .map(|c| {
                (
                    c.section_id.as_str(),
                    c.relation.as_str(),
                    c.section_name.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            shape,
            vec![
                ("s2", "reanchored_from", Some("Loop")),
                ("s1", "around", Some("Named")),
            ]
        );
        assert_eq!(found[0].section_type, "custom");
        assert_eq!(found[0].kind, KIND_REFERENCE_REANCHORED);

        assert_eq!(
            relations_of(&engine.db, "a3"),
            vec![("s2".to_string(), "reanchored_to".to_string())]
        );
        assert!(relations_of(&engine.db, "a%").is_empty());
        assert!(relations_of(&engine.db, "nobody").is_empty());
    }
}
