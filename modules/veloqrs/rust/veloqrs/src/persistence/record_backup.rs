//! Record-only backup payload and its ZIP container.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs::File;
use std::io::{Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::{Connection, OpenFlags, OptionalExtension, types::ValueRef};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::sql::{has_column, table_exists};
use super::tables::{BackupScope, Scoping, record_columns_of, record_rows_of, scoping_of};
use super::{PersistentEngine, codec};

mod file;
pub(crate) use file::*;

pub(crate) const RECORD_VERSION: u32 = 1;

/// What every temporary file and directory the record writer makes starts
/// with. Each sits beside its destination, so a kill before the rename leaves
/// it in a directory the app owns, under a name the wipe deletes
/// (`RECORD_TEMP_PREFIX` in `platformRecord.ts`).
pub(crate) const RECORD_TEMP_PREFIX: &str = "veloq-record-";

/// Largest inflated `record.json` a restore will read, far above any real
/// record, so a small archive cannot inflate until the allocator aborts.
pub(crate) const RECORD_JSON_LIMIT: u64 = 64 * 1024 * 1024;

/// Largest sealed record a restore will read into memory: the zip it holds is
/// smaller than the inflated record, so the same bound covers it.
const RECORD_SEALED_LIMIT: u64 = RECORD_JSON_LIMIT;

/// What a restore answers for a sealed record and no secret. The restore
/// screen reads it as the cue to ask for one.
pub(crate) const SEALED_NEEDS_SECRET: &str = "This backup is sealed and needs its secret";

/// What a restore answers when the secret opens no wrap.
pub(crate) const SEALED_WRONG_SECRET: &str = "The secret does not open this backup";

/// Where a run asked for `dest` leaves its record: `dest` as given, or the
/// same name with the `.sealed` extension when it seals.
pub(crate) fn record_output_path(dest: &str, sealed: bool) -> String {
    if !sealed {
        return dest.to_string();
    }
    PathBuf::from(dest)
        .with_extension("sealed")
        .to_string_lossy()
        .into_owned()
}

/// The file a record zip is written into before it replaces `destination`.
fn record_temporary(destination: &Path) -> Result<tempfile::NamedTempFile, String> {
    let parent = destination.parent().ok_or("Backup path has no parent")?;
    tempfile::Builder::new()
        .prefix(RECORD_TEMP_PREFIX)
        .tempfile_in(parent)
        .map_err(|e| e.to_string())
}

/// The directory an older library is copied into for conversion, beside the
/// record it becomes rather than in the system temporary directory, which no
/// wipe reaches.
fn conversion_directory(destination: &Path) -> Result<tempfile::TempDir, String> {
    let parent = destination.parent().ok_or("Backup path has no parent")?;
    tempfile::Builder::new()
        .prefix(RECORD_TEMP_PREFIX)
        .tempdir_in(parent)
        .map_err(|e| e.to_string())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct RecordPayload {
    pub(crate) version: u32,
    /// The intervals.icu account the record was written under.
    #[serde(default)]
    pub(crate) athlete_id: Option<String>,
    pub(crate) entries: Vec<RecordRow>,
    /// The intervals.icu id each device-minted key the entries name was
    /// uploaded as, so a restore where the sync stored the ride under that id
    /// places the record on it.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) upstream_ids: BTreeMap<String, String>,
    /// Each key an entry names that joined another ride, with the key it
    /// joined. The library's own join table is never carried, so without this
    /// the ride that stays lists nothing written under the key that went.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) merged_rides: BTreeMap<String, String>,
    /// What names each stored ride the entries mention, by its key: the
    /// sources that hold it and its start and sport, with no device serial or
    /// file time. A restore into a library that keys the ride differently
    /// finds it by these. A record written before this field carries none.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) rides: BTreeMap<String, super::ride_door::RideRef>,
    /// When the record was written, RFC 3339 in UTC. The file's own time is
    /// not kept by every restore that carries it back, so a record dates
    /// itself. A record written before this field reads as `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) written_at: Option<String>,
    /// The settings the writer had and left out for where the file was going,
    /// by key. A restore unsets each one rather than keep the value the
    /// restoring library held. A record written before this field, or for a
    /// destination that leaves nothing out, names none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) left_out: Vec<String>,
    /// The rows of the library-wide mirror tables of the activity scope (the
    /// planned workouts, the curves, the pace model and the census), each value
    /// typed as SQLite stored it. Only the activity object carries them, and
    /// they are placed after the rides rather than by the record restore. A
    /// record, or an object written before this field, carries none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) library_rows: Vec<super::seal::table_rows::TableRows>,
    /// The detected sections the library showed and the changes pending
    /// behind them, keyed by ground. A restore onto a library with no
    /// sections of its own seeds its section registry from it, so the
    /// restored library shows what this one showed rather than a cold cut. A
    /// record written before this field carries none and restores cold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) shown_sections: Option<String>,
    /// The scopes beside the metadata the writing install's backups carried,
    /// by name (`activity`, `wellness`). A restore never adopts them; it only
    /// reports those wider than the restoring install's own choice. A record
    /// written before this field carries none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) backup_scopes: Vec<String>,
    /// The name the phone that wrote the record gave itself, so a restore can
    /// say which phone it came from. Only a record written from the live
    /// library carries one: a record converted from an older database file
    /// names none, since that file may have come from another phone. A record
    /// written before this field carries none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) device_name: Option<String>,
    /// The id of the install that wrote the record, carried and bounded as
    /// the device name is. Two phones of one model give one name, so only the
    /// id tells a restore whether this install wrote it. A record converted
    /// from an older database file, or written before this field, carries none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) install_id: Option<String>,
}

/// The name this phone gives itself in the records it writes, as the platform
/// reports it. Held for the life of the process, since it is the phone's and
/// not the library's.
static WRITER_DEVICE_NAME: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// The id of this install in the records it writes. Held for the life of the
/// process, beside the name.
static WRITER_INSTALL_ID: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// The longest device name a record carries or a check reports, in characters.
const DEVICE_NAME_LIMIT: usize = 64;

/// A device name as a record carries it: trimmed and bounded, or `None` when
/// it is blank. A name read from a record came from outside the app, so a
/// check bounds it the same way.
pub(crate) fn bounded_device_name(name: &str) -> Option<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(DEVICE_NAME_LIMIT).collect())
}

/// Set the name and install id the records this phone writes carry. A blank
/// value clears it, so the records carry none.
pub(crate) fn set_writer_device(name: &str, install_id: &str) {
    *WRITER_DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = bounded_device_name(name);
    *WRITER_INSTALL_ID
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = bounded_device_name(install_id);
}

/// The name the records this phone writes carry, if one was set.
fn writer_device_name() -> Option<String> {
    WRITER_DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone()
}

/// The install id the records this phone writes carry, if one was set.
fn writer_install_id() -> Option<String> {
    WRITER_INSTALL_ID
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone()
}

/// Where a record backup is going, which decides what it may hold. Either
/// holds the metadata scope alone: the recorded sessions travel in the
/// activity object beside the packs, and the body figures in the wellness
/// object.
///
/// The wire carries the variant's position, so the order here is the contract:
/// append, never reorder. The discriminants start at one so no member is
/// falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum RecordScope {
    /// Every setting the record carries, for a file the athlete exports and
    /// keeps or shares by choice.
    Whole = 1,
    /// An automatic backup, whichever destination takes it: the device's
    /// documents, WebDAV, Google Drive, iCloud Drive or a folder. It leaves
    /// out the export privacy home.
    Automatic = 2,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct RecordRow {
    pub(crate) table: String,
    pub(crate) values: Map<String, Value>,
    #[serde(default)]
    pub(crate) ground: Option<RecordGround>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct RecordGround {
    pub(crate) rep_activity_id: Option<String>,
    pub(crate) rep_start_index: Option<i64>,
    pub(crate) rep_end_index: Option<i64>,
    /// Whether the line reads the range backwards. Left out when it does not,
    /// so a file an older build reads holds nothing it cannot place.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) rep_reversed: bool,
    pub(crate) point_count: Option<i64>,
    pub(crate) polyline_json: Option<String>,
    /// The line as the library stores it, base64 of the encoded points, for a
    /// line no activity carries: the stored bytes need no decode and re-encode
    /// on the way through. A reader takes this form or `polyline_json`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) polyline_encoded: Option<String>,
    /// A route's members, which a restore resolves its group by. A route has
    /// no line of its own and its representative is whichever member the
    /// grouping picked on that device.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) activity_ids: Option<Vec<String>>,
    /// Whether the library kept the geometry version a row names as a
    /// milestone. Left out for a row that names no version, and by a build
    /// that did not carry it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) milestone: Option<bool>,
    /// When the library stored the geometry version a row names, which the
    /// row's own time can follow by a second or more. Left out for a row that
    /// names no version, and by a build that did not carry it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) version_created_at: Option<String>,
    /// Whether the line is the section's live line, carried only so the row
    /// can be matched to a section: the version the row names is no longer
    /// stored, so the line is not that version's. Left out when it is.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) version_missing: bool,
}

/// The `rep_reversed` column of `table` as a select term, or a forward `0` for a file
/// written before a line could run backwards.
fn reversed_column(db: &Connection, table: &str) -> Result<&'static str, String> {
    let reversed = has_column(db, table, "rep_reversed").map_err(|e| e.to_string())?;
    Ok(if reversed { "rep_reversed" } else { "0" })
}

/// The point lists a record carries as JSON text: the blob column the library
/// stores each in, and the key the record has always written it under. A
/// record file stays one format whichever column the row's line was read from.
const LINE_COLUMNS: &[(&str, &str, &str)] = &[
    ("section_intents", "polyline_blob", "polyline_json"),
    (
        "sections",
        "original_polyline_blob",
        "original_polyline_json",
    ),
];

/// The columns of a table a backup carries when it carries only some. A table
/// not listed here travels whole.
///
/// A recording's file paths name a disk the restored phone does not have, and
/// its retry count describes this phone's queue, so only the athlete's own
/// columns, the keys that name the ride, the figures its row lists and the
/// state, reference, link, last error and held mark of its ride's intervals.icu upload travel, as
/// `state`, `upstream_ref`, `engine_reconciled`, `last_error` and `held`. The state tells a restore whether the ride
/// still owes its upload. A manual entry's body is read from its file into
/// `manual_body`, since the file does not travel.
const RECORD_COLUMNS: &[(&str, &str)] = &[
    // The set-aside sets are a blob, which a row carries as hex text.
    (
        "lift_pairs",
        "recording_id, parted_at, watch_answer, watch_answer_key, \
         CASE WHEN partner_sets IS NULL THEN NULL ELSE hex(partner_sets) END AS partner_sets",
    ),
    (
        "recordings",
        "id, athlete_id, kind, activity_type, start_time, name, notes, rpe, paired_event_id, \
         (SELECT u.upstream_ref FROM ride_uploads u \
          WHERE u.activity_id = COALESCE(recordings.engine_activity_id, \
                                         'local-recording-' || recordings.id) \
            AND u.target = 'intervals' \
          ORDER BY u.account_ref = COALESCE(recordings.athlete_id, '') DESC LIMIT 1) \
             AS upstream_ref, \
         (SELECT u.state FROM ride_uploads u \
          WHERE u.activity_id = COALESCE(recordings.engine_activity_id, \
                                         'local-recording-' || recordings.id) \
            AND u.target = 'intervals' \
          ORDER BY u.account_ref = COALESCE(recordings.athlete_id, '') DESC LIMIT 1) \
             AS state, \
         (SELECT u.linked FROM ride_uploads u \
          WHERE u.activity_id = COALESCE(recordings.engine_activity_id, \
                                         'local-recording-' || recordings.id) \
            AND u.target = 'intervals' \
          ORDER BY u.account_ref = COALESCE(recordings.athlete_id, '') DESC LIMIT 1) \
             AS engine_reconciled, \
         (SELECT u.last_error FROM ride_uploads u \
          WHERE u.activity_id = COALESCE(recordings.engine_activity_id, \
                                         'local-recording-' || recordings.id) \
            AND u.target = 'intervals' \
          ORDER BY u.account_ref = COALESCE(recordings.athlete_id, '') DESC LIMIT 1) \
             AS last_error, \
         (SELECT u.held FROM ride_uploads u \
          WHERE u.activity_id = COALESCE(recordings.engine_activity_id, \
                                         'local-recording-' || recordings.id) \
            AND u.target = 'intervals' \
          ORDER BY u.account_ref = COALESCE(recordings.athlete_id, '') DESC LIMIT 1) \
             AS held, \
         duration_seconds, distance_meters, elevation_gain, avg_heartrate, streams_path",
    ),
    // The choice alone: the members and the bounds are the grouping's, and the
    // row's ground names the route it belongs to.
    (
        "route_groups",
        "id, representative_id, representative_chosen",
    ),
];

/// Replace a recording row's `streams_path` with the body it names, for a
/// manual entry whose file can be read.
fn carry_manual_body(values: &mut Map<String, Value>) {
    let path = values.remove("streams_path");
    if string(values, "kind") != Some("manual") {
        return;
    }
    let body = path
        .as_ref()
        .and_then(Value::as_str)
        .and_then(crate::net::upload_recording::recording_file)
        .and_then(|file| std::fs::read_to_string(file).ok());
    if let Some(body) = body {
        values.insert("manual_body".to_string(), Value::String(body));
    }
}

/// A recording's columns read off a library from before the upload was the
/// ride's own row, which held it on the recording, under the names the
/// recording gave them.
const LEGACY_RECORDING_COLUMNS: &str = "id, athlete_id, kind, activity_type, start_time, name, \
     notes, rpe, paired_event_id, intervals_activity_id, upload_status, engine_reconciled, \
     duration_seconds, distance_meters, elevation_gain, avg_heartrate, streams_path";

fn rows(db: &Connection, table: &str, filter: &str) -> Result<Vec<RecordRow>, String> {
    if !table_exists(db, table).map_err(|e| e.to_string())? {
        return Ok(Vec::new());
    }
    let legacy =
        table == "recordings" && !table_exists(db, "ride_uploads").map_err(|e| e.to_string())?;
    let columns = RECORD_COLUMNS
        .iter()
        .find_map(|(name, columns)| (*name == table && !legacy).then_some(*columns))
        .unwrap_or(if legacy {
            LEGACY_RECORDING_COLUMNS
        } else {
            "*"
        });
    let sql = format!("SELECT {columns} FROM {table} WHERE {filter}");
    let mut statement = db.prepare(&sql).map_err(|e| e.to_string())?;
    let columns: Vec<String> = statement.column_names().map(str::to_string).collect();
    let results = statement
        .query_map([], |row| {
            let mut values = Map::new();
            let mut lines = Vec::new();
            for (index, key) in columns.iter().enumerate() {
                let value = match row.get_ref(index)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(n) => Value::from(n),
                    ValueRef::Real(n) => Value::from(n),
                    ValueRef::Text(bytes) => {
                        Value::String(String::from_utf8_lossy(bytes).into_owned())
                    }
                    ValueRef::Blob(bytes) => {
                        if let Some((_, _, json_key)) = LINE_COLUMNS
                            .iter()
                            .find(|(t, blob_key, _)| *t == table && blob_key == key)
                        {
                            match codec::deserialize_points(bytes) {
                                Ok(points) => {
                                    if let Ok(json) = serde_json::to_string(&points) {
                                        lines.push((json_key.to_string(), Value::String(json)));
                                    }
                                }
                                Err(error) => {
                                    let id: String = row.get("id")?;
                                    log::error!("{table} {id}: {key} read failed: {error}");
                                }
                            }
                        }
                        continue;
                    }
                };
                values.insert(key.clone(), value);
            }
            // A decoded blob wins over its JSON column; an undecodable blob leaves the JSON intact.
            values.extend(lines);
            if table == "recordings" {
                carry_manual_body(&mut values);
            }
            Ok(RecordRow {
                table: table.to_string(),
                values,
                ground: None,
            })
        })
        .map_err(|e| e.to_string())?;
    results
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub(crate) fn string<'a>(values: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    values.get(key).and_then(Value::as_str)
}

pub(crate) fn integer(values: &Map<String, Value>, key: &str) -> Option<i64> {
    values.get(key).and_then(Value::as_i64)
}

fn geometry_ground(
    db: &Connection,
    section_id: &str,
    version: Option<i64>,
) -> Result<Option<RecordGround>, String> {
    if !table_exists(db, "section_geometry").map_err(|e| e.to_string())? {
        return Ok(None);
    }
    let reversed = reversed_column(db, "section_geometry")?;
    let milestone = if version.is_some()
        && has_column(db, "section_geometry", "milestone").map_err(|e| e.to_string())?
    {
        "milestone"
    } else {
        "NULL"
    };
    let created_at = if version.is_some()
        && has_column(db, "section_geometry", "created_at").map_err(|e| e.to_string())?
    {
        "created_at"
    } else {
        "NULL"
    };
    let mut statement = db
        .prepare(&format!(
            "SELECT rep_activity_id, rep_start_index, rep_end_index, point_count, blob, {reversed},
                 {milestone}, {created_at}
         FROM section_geometry WHERE section_id = ?1 AND (?2 IS NULL OR version = ?2)
         ORDER BY version DESC LIMIT 1"
        ))
        .map_err(|e| e.to_string())?;
    statement
        .query_row((section_id, version), |row| {
            let blob: Vec<u8> = row.get(4)?;
            let orphan = row.get::<_, Option<String>>(0)?.is_none();
            let (polyline_json, polyline_encoded) = if blob.is_empty() {
                (None, None)
            } else if orphan {
                use base64::Engine;
                (
                    None,
                    Some(base64::engine::general_purpose::STANDARD.encode(&blob)),
                )
            } else {
                (
                    codec::decode_polyline(&blob)
                        .and_then(|points| serde_json::to_string(&points).ok()),
                    None,
                )
            };
            Ok(RecordGround {
                rep_activity_id: row.get(0)?,
                rep_start_index: row.get(1)?,
                rep_end_index: row.get(2)?,
                rep_reversed: row.get(5)?,
                point_count: row.get(3)?,
                polyline_json,
                polyline_encoded,
                activity_ids: None,
                milestone: row.get(6)?,
                version_created_at: row.get(7)?,
                version_missing: false,
            })
        })
        .optional()
        .map_err(|e| e.to_string())
}

/// The ground a row names. A row that names a version the section no longer
/// stores has no line of that version, so the section's live line stands in
/// to match the row and is flagged as not being that version's.
fn section_ground(
    db: &Connection,
    section_id: &str,
    version: Option<i64>,
) -> Result<Option<RecordGround>, String> {
    let mut ground = live_or_version_ground(db, section_id, version)?;
    if let (Some(version), Some(ground)) = (version, ground.as_mut()) {
        let stored = geometry_ground(db, section_id, Some(version))?.is_some();
        ground.version_missing = !stored;
    }
    Ok(ground)
}

fn live_or_version_ground(
    db: &Connection,
    section_id: &str,
    version: Option<i64>,
) -> Result<Option<RecordGround>, String> {
    let geometry = geometry_ground(db, section_id, version)?;
    if geometry.as_ref().is_some_and(|ground| {
        ground.rep_activity_id.is_some()
            && ground.rep_start_index.is_some()
            && ground.rep_end_index.is_some()
    }) {
        return Ok(geometry);
    }
    // A row that names a version keeps that version's line. The section row
    // itself takes the cut's own triple over a latest version that has none,
    // which is the baseline an upgrade wrote for a hand-cut.
    if version.is_some() && geometry.is_some() {
        return Ok(geometry);
    }
    match section_row_ground(db, section_id)? {
        Some(mut row)
            if row.rep_activity_id.is_some()
                && row.rep_start_index.is_some()
                && row.rep_end_index.is_some() =>
        {
            if row.polyline_json.is_none() {
                row.polyline_json = geometry.and_then(|ground| ground.polyline_json);
            }
            Ok(Some(row))
        }
        row => Ok(geometry.or(row)),
    }
}

fn section_row_ground(db: &Connection, section_id: &str) -> Result<Option<RecordGround>, String> {
    if !table_exists(db, "sections").map_err(|e| e.to_string())? {
        return Ok(None);
    }
    let reversed = reversed_column(db, "sections")?;
    let ground = db
        .query_row(
            &format!(
                "SELECT representative_activity_id, rep_start_index, rep_end_index,
                     source_activity_id, start_index, end_index, polyline_blob, polyline_json,
                     section_type = 'custom' AND geometry_source IS NOT 'consensus', {reversed}
                 FROM sections WHERE id = ?1"
            ),
            [section_id],
            |row| {
                let blob: Option<Vec<u8>> = row.get(6)?;
                let fallback: Option<String> = row.get(7)?;
                let polyline_json = blob
                    .as_deref()
                    .and_then(|bytes| {
                        codec::decode_polyline_row(Some(bytes), fallback.as_deref()).ok()
                    })
                    .and_then(|points| serde_json::to_string(&points).ok())
                    .or(fallback);
                // Only a hand-cut is a slice of one ride. Its rep triple is
                // half-open and its own columns are inclusive, so their end
                // moves on by one to name the same slice.
                let exact_cut: bool = row.get(8)?;
                let half_open: (Option<String>, Option<i64>, Option<i64>) =
                    (row.get(0)?, row.get(1)?, row.get(2)?);
                let inclusive: (Option<String>, Option<i64>, Option<i64>) =
                    (row.get(3)?, row.get(4)?, row.get(5)?);
                let rep_reversed: bool = row.get(9)?;
                let (rep_activity_id, rep_start_index, rep_end_index, rep_reversed) =
                    match (half_open, inclusive) {
                        (_, (id, start, end)) if !exact_cut => (id, start, end, false),
                        ((Some(id), Some(start), Some(end)), _) if end > start => {
                            (Some(id), Some(start), Some(end), rep_reversed)
                        }
                        (_, (Some(id), Some(start), Some(end))) if end > start => {
                            (Some(id), Some(start), Some(end + 1), false)
                        }
                        (_, (id, start, end)) => (id, start, end, false),
                    };
                let ground = RecordGround {
                    rep_activity_id,
                    rep_start_index,
                    rep_end_index,
                    rep_reversed,
                    point_count: None,
                    polyline_json,
                    polyline_encoded: None,
                    activity_ids: None,
                    milestone: None,
                    version_created_at: None,
                    version_missing: false,
                };
                Ok((ground, exact_cut))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((mut ground, exact_cut)) = ground else {
        return Ok(None);
    };
    if exact_cut
        && let Some(activity_id) = ground.rep_activity_id.as_deref()
        && table_exists(db, "gps_tracks").map_err(|e| e.to_string())?
    {
        ground.point_count = db
            .query_row(
                "SELECT point_count FROM gps_tracks WHERE activity_id = ?1",
                [activity_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();
    }
    Ok(Some(ground))
}

/// Write the laps an exclusion row's activity had on its section, excluded and
/// kept, into the row. A row names only its own lap otherwise, and a restore
/// cannot tell an activity every lap of which was excluded from one that kept
/// a lap, so it cannot place the exclusion on the lap the athlete meant.
fn carry_lap_state(db: &Connection, row: &mut RecordRow) -> Result<(), String> {
    let (Some(section_id), Some(activity_id)) = (
        string(&row.values, "section_id"),
        string(&row.values, "activity_id"),
    ) else {
        return Ok(());
    };
    let mut statement = db
        .prepare(
            "SELECT start_index, excluded FROM section_activities
             WHERE section_id = ?1 AND activity_id = ?2 ORDER BY start_index",
        )
        .map_err(|e| e.to_string())?;
    let laps = statement
        .query_map([section_id, activity_id], |lap| {
            Ok((
                lap.get::<_, i64>(0)?,
                lap.get::<_, Option<i64>>(1)?.unwrap_or(0),
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<(i64, i64)>>>()
        .map_err(|e| e.to_string())?;
    let starts = |excluded: bool| {
        Value::Array(
            laps.iter()
                .filter(|lap| (lap.1 != 0) == excluded)
                .map(|lap| Value::from(lap.0))
                .collect(),
        )
    };
    row.values.insert("laps_excluded".to_string(), starts(true));
    row.values
        .insert("laps_included".to_string(), starts(false));
    Ok(())
}

fn row_ground(db: &Connection, row: &RecordRow) -> Result<Option<RecordGround>, String> {
    let values = &row.values;
    match row.table.as_str() {
        "section_intents" => Ok(Some(RecordGround {
            rep_activity_id: None,
            rep_start_index: None,
            rep_end_index: None,
            rep_reversed: false,
            point_count: None,
            polyline_json: string(values, "polyline_json").map(str::to_string),
            polyline_encoded: None,
            activity_ids: None,
            milestone: None,
            version_created_at: None,
            version_missing: false,
        })),
        "section_activities" => {
            string(values, "section_id").map_or(Ok(None), |id| section_ground(db, id, None))
        }
        "sections" => string(values, "id").map_or(Ok(None), |id| section_ground(db, id, None)),
        "section_numbers" => {
            string(values, "section_id").map_or(Ok(None), |id| section_ground(db, id, None))
        }
        "section_history" => string(values, "section_id").map_or(Ok(None), |id| {
            section_ground(db, id, integer(values, "geometry_version"))
        }),
        "section_pins" => string(values, "section_id").map_or(Ok(None), |id| {
            section_ground(db, id, integer(values, "version"))
        }),
        "section_forced_matches" | "watch_section_choices" => {
            string(values, "section_id").map_or(Ok(None), |id| section_ground(db, id, None))
        }
        "route_names" | "route_numbers" | "activity_matches" | "route_groups" | "route_history" => {
            let key = if row.table == "route_groups" {
                "id"
            } else {
                "route_id"
            };
            let Some(route_id) = string(values, key) else {
                return Ok(None);
            };
            if !table_exists(db, "route_groups").map_err(|e| e.to_string())? {
                return Ok(None);
            }
            let blob_column = if has_column(db, "route_groups", "activity_ids_blob")
                .map_err(|e| e.to_string())?
            {
                "activity_ids_blob"
            } else {
                "NULL"
            };
            let group: Option<(String, Vec<String>)> = db
                .query_row(
                    &format!(
                        "SELECT representative_id, activity_ids, {blob_column}
                         FROM route_groups WHERE id = ?1"
                    ),
                    [route_id],
                    |row| {
                        Ok((
                            row.get(0)?,
                            super::routes::decode_activity_ids(row, route_id, 1, 2)?,
                        ))
                    },
                )
                .optional()
                .map_err(|e| e.to_string())?;
            // A route the catalogue wipe took has no row until its members are
            // back, and its name rides on the ground the hold kept.
            let group = group.or_else(|| {
                super::route_hold::held_route(db, route_id)
                    .map(|held| (held.representative, held.members))
            });
            Ok(group.map(|(rep_activity_id, members)| RecordGround {
                rep_activity_id: Some(rep_activity_id),
                rep_start_index: None,
                rep_end_index: None,
                rep_reversed: false,
                point_count: None,
                polyline_json: None,
                polyline_encoded: None,
                activity_ids: Some(members),
                milestone: None,
                version_created_at: None,
                version_missing: false,
            }))
        }
        _ => Ok(None),
    }
}

/// The key a ledger or number row carries when its section has left the list:
/// removed, or retired and no longer a section at all. A restore places such a
/// row under the id it names, since a section on its ground is another one.
pub(crate) const DEPARTED: &str = "departed";

/// Mark a ledger or number row whose section is not shown: it has no row in
/// `sections`, or its row is removed. A section a hand-cut covers is not
/// removed, and is left to the grounds it is placed by. An `archived` row is a kept state a
/// restore places by ground, so it is left unmarked.
fn mark_departed(db: &Connection, row: &mut RecordRow) -> Result<(), String> {
    if string(&row.values, "kind") == Some(super::sections::KIND_ARCHIVED) {
        return Ok(());
    }
    let Some(section_id) = string(&row.values, "section_id") else {
        return Ok(());
    };
    if !table_exists(db, "sections").map_err(|e| e.to_string())? {
        return Ok(());
    }
    let shown: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sections
                 WHERE id = ?1 AND (disabled = 0 OR superseded_by IS NOT NULL))",
            [section_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !shown {
        row.values.insert(DEPARTED.to_string(), Value::from(1));
    }
    Ok(())
}

/// Put the numbered section's type and birth on its number row, so a restore
/// looks for a hand-cut among hand-cuts and a detected section among detected
/// ones, and the section it lands on keeps the birth it had.
fn carry_section_type(db: &Connection, row: &mut RecordRow) -> Result<(), String> {
    let Some(id) = string(&row.values, "section_id") else {
        return Ok(());
    };
    if !table_exists(db, "sections").map_err(|e| e.to_string())? {
        return Ok(());
    }
    let birth = if has_column(db, "sections", "created_at").map_err(|e| e.to_string())? {
        "created_at"
    } else {
        "NULL"
    };
    let carried: Option<(Option<String>, Option<String>)> = db
        .query_row(
            &format!("SELECT section_type, {birth} FROM sections WHERE id = ?1"),
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((section_type, created_at)) = carried else {
        return Ok(());
    };
    for (key, value) in [("section_type", section_type), ("created_at", created_at)] {
        if let Some(value) = value {
            row.values.insert(key.to_string(), Value::String(value));
        }
    }
    Ok(())
}

/// The tables a record backup carries, each with the rows of it that are the
/// athlete's, in the order a restore places them.
///
/// It is the declaration's `Record` set, the record part of each mixed table,
/// and the settings. `identity_state` is not here: its ids and tombstones name
/// this library's sections. What the section registry shows travels keyed by
/// ground in the payload's `shown_sections`, under ids a restore mints. A past catalogue state needs no table of its own, it is
/// an `archived` row of `section_history` grounded on the version it names.
/// No activity is carried, so an activity with no intervals.icu copy would not
/// survive a restore.
pub(crate) const RECORD_TABLES: &[(&str, &str)] = &[
    // Which settings travel is `is_record_setting`, applied to every row read.
    ("settings", "1 = 1"),
    ("route_names", "1 = 1"),
    // The routes whose reference the athlete picked. A restore sets it on the
    // route its members land in, once the route stands.
    ("route_groups", "representative_chosen = 1"),
    // In the order they were written, which a restore keeps. A row lands
    // once the route stands on its ground.
    ("route_history", "1 = 1 ORDER BY id"),
    (
        "sections",
        concat!(
            "section_type = 'custom' OR is_user_defined != 0 OR name IS NOT NULL OR (disabled != 0 AND superseded_by IS NULL) OR ",
            crate::persistence::sections::has_original_line!()
        ),
    ),
    ("section_intents", "1 = 1"),
    ("section_history", "1 = 1"),
    ("section_pins", "1 = 1"),
    ("section_forced_matches", "1 = 1"),
    ("watch_section_choices", "1 = 1"),
    ("heatmap_hidden_activities", "1 = 1"),
    ("job_skips", "1 = 1"),
    ("activity_edits", "1 = 1"),
    // In the order the athlete added them, which a restore keeps.
    ("activity_labels", "1 = 1 ORDER BY added_at, rowid"),
    // In the order they were written, which a restore keeps.
    ("activity_history", "1 = 1 ORDER BY id"),
    // In the order they were written, which a restore keeps.
    ("insight_outcomes", "1 = 1 ORDER BY id"),
    // In the athlete's order, which a restore places them in.
    ("saved_views", "1 = 1 ORDER BY position, id"),
    // Each entry's own workout before the entries, so a restore holds the body
    // an entry is compared by when the entry is placed.
    ("plan_workouts", "1 = 1 ORDER BY id"),
    // Each week's lines in the order they were added, which a restore keeps.
    // Before the strength tables: a line an older build wrote names a saved lift,
    // which the restore copies once the strength rows are placed.
    ("week_plan_lines", "1 = 1 ORDER BY week_start, position, id"),
    // After the lines, so a pair on a line the restore merged into a held one
    // names the held line. Each is placed under its activity's key at once.
    ("plan_pairs", "1 = 1 ORDER BY decided_at, activity_id"),
    // Activity data: only a backup with activity data carries it, and each is
    // placed under its activity's key at once.
    ("plan_step_logs", "1 = 1 ORDER BY activity_id"),
    // After the workouts, so a stand-in whose steps were replaced finds its
    // own workout waiting. The one held here wins. None hiding an event whose
    // deletion is owed, since the link is left out and the deletion with it.
    (
        "plan_stand_ins",
        "event_id NOT IN (SELECT substr(subject, 7) FROM plan_links
                          WHERE state = 'removing' AND subject LIKE 'event:%')
         ORDER BY event_id",
    ),
    // After the lines, so a link on a line the restore merged into a held one
    // names the held line. None whose deletion there is owed, and none whose
    // entry is gone.
    ("plan_links", crate::persistence::plan_links::BACKUP_FILTER),
    // Each saved plan whole, its workouts inside it.
    ("plan_templates", "1 = 1 ORDER BY id"),
    // A restore places the source and its account, not where its pull stands.
    ("library_sources", "1 = 1"),
    ("athlete_thresholds", "1 = 1"),
    ("profile_values", "1 = 1"),
    ("zone_settings", "1 = 1"),
    // intervals.icu's zones and thresholds, which the scope declaration puts
    // with the metadata so a library restored offline has them.
    ("sport_settings", "1 = 1"),
    // The session first, so a restore has its row before the rows that hang
    // off it. A restore writes the sets to the library once all are placed.
    // A saved workout travels in the record, and a recorded session with its
    // heart rate in the activity object, as the scope declaration divides them.
    ("strength_sessions", "1 = 1"),
    ("strength_session_exercises", "1 = 1"),
    ("strength_session_sets", "1 = 1"),
    ("strength_session_groups", "1 = 1"),
    ("strength_session_rests", "1 = 1"),
    // Only a session the record carries, in the order the phone took them.
    (
        "strength_watch_press",
        "session_id IN (SELECT id FROM strength_sessions WHERE kind != 'saved') ORDER BY no",
    ),
    ("strength_session_heart_rate", "1 = 1"),
    // One setup in three tables, which a restore puts in place whole, the bars
    // in the athlete's order.
    ("strength_equipment_bars", "1 = 1 ORDER BY position, id"),
    ("strength_equipment_plates", "1 = 1"),
    ("strength_equipment_fixed", "1 = 1"),
    // Keyed on the ride key and the set's order in its file.
    ("exercise_set_corrections", "1 = 1"),
    // Before the recordings, so a manual recording is placed beside its values.
    ("manual_entries", "1 = 1"),
    ("recordings", "1 = 1"),
    // By the phone recording's id, which the pack's rides name as their phone source.
    ("lift_pairs", "1 = 1"),
    ("section_activities", "excluded != 0"),
    ("activity_matches", "excluded != 0"),
    // After the sections, so a restore has recreated a hand-cut before
    // its number looks for it. The numbers of retired sections and routes
    // travel too, so a restore keeps them off new ground. A number a restore holds for
    // ground this library lacks rides in the waiting records instead.
    ("section_numbers", "section_id NOT LIKE 'restored:%'"),
    ("route_numbers", "route_id NOT LIKE 'restored:%'"),
];

/// Record tables whose rows a backup carries inside another row's ground, with
/// where. A restore mints new section ids, so a version's line is placed from
/// the history or pin row that names it, never as a row of its own.
#[cfg(test)]
const CARRIED_IN_GROUNDS: &[(&str, &str)] = &[(
    "section_geometry",
    "the line of each version a history or pin row names, in that row's ground",
)];

/// The stored columns a restore writes as its own time or order, not the value
/// the backup held, with the reason. A column of a record table that is not
/// listed here comes back as the backup carried it. The full-backup test holds
/// each entry to the schema.
#[cfg(test)]
pub(crate) const RESTORE_REWRITES: &[(&str, &str, &str)] = &[
    (
        "saved_views",
        "position",
        "renumbered from 0 in the athlete's order, which a restore keeps",
    ),
    (
        "week_plan_lines",
        "position",
        "placed after the lines the library holds in that week, in the backup's order",
    ),
    (
        "settings",
        "updated_at",
        "stamped when this device stored the setting",
    ),
    (
        "activity_streams",
        "updated_at",
        "stamped when this device stored the series, since the pack carries none",
    ),
    (
        "interval_bodies",
        "updated_at",
        "stamped when this device stored the body, since the pack carries none",
    ),
];

/// The export privacy home. The coordinates say where the athlete lives, and
/// a record can be read by other apps, a computer or a cloud account, so no
/// record of any scope carries them. A record carries the marker that a home
/// was chosen instead, and the restore asks the athlete to set it again.
pub(crate) const EXPORT_HOME: &[&str] = &[
    super::settings_keys::EXPORT_HOME_LAT,
    super::settings_keys::EXPORT_HOME_LNG,
    super::settings_keys::EXPORT_ZONE_SEED,
];

/// The settings of [`EXPORT_HOME`] that say a home was chosen. Every library
/// draws a zone seed, so the seed says nothing about a home.
pub(crate) const EXPORT_HOME_CHOSEN_BY: &[&str] = &[
    super::settings_keys::EXPORT_HOME_LAT,
    super::settings_keys::EXPORT_HOME_LNG,
];

/// What an automatic record leaves out. The home is not here because no record
/// carries it.
const AUTOMATIC_LEFT_OUT: &[&str] = &[];

fn setting_row(key: &str, value: &str) -> RecordRow {
    let mut values = Map::new();
    values.insert("key".to_string(), Value::String(key.to_string()));
    values.insert("value".to_string(), Value::String(value.to_string()));
    RecordRow {
        table: "settings".to_string(),
        values,
        ground: None,
    }
}

/// Replace any export home in `entries` with the marker that one was chosen,
/// and answer whether the entries now carry it. A record from an earlier
/// release that still holds the pair reads the same as one that carries only
/// the marker. `also` is a reason beyond the rows to carry it.
pub(crate) fn home_as_marker(entries: &mut Vec<RecordRow>, also: bool) -> bool {
    let named_home = entries
        .iter()
        .any(|row| names_setting(row, EXPORT_HOME_CHOSEN_BY));
    entries.retain(|row| !names_setting(row, EXPORT_HOME));
    let chosen = also
        || named_home
        || entries
            .iter()
            .any(|row| names_setting(row, &[super::settings_keys::EXPORT_HOME_CHOSEN]));
    if chosen
        && !entries
            .iter()
            .any(|row| names_setting(row, &[super::settings_keys::EXPORT_HOME_CHOSEN]))
    {
        entries.push(setting_row(super::settings_keys::EXPORT_HOME_CHOSEN, "1"));
    }
    chosen
}

/// The settings without the `__` prefix that belong to this library or
/// install rather than to the athlete, so neither a backup writes them nor a
/// restore places them. The upload grant is the scope of this install's OAuth
/// token, which only the server that granted it can state. The last clean
/// sync is a sync this library ran, and the oldest activity date and the
/// per-year counts are the server's answer, which the next sync writes again.
/// The terrain cleanup flag, the What's New record, the support prompt's state
/// and the usage record (days of use, a clean sync seen) are this install's own
/// bookkeeping. The Apple Health and Health Connect read cursors are its place
/// in the phone's health store, which a restore onto another install cannot
/// name.
const DEVICE_SETTINGS: &[&str] = &[
    "veloq-upload-permission",
    super::settings_keys::SYNC_LAST_SUCCESS_AT,
    super::settings_keys::HELD_BACK_IN_LAST_DOWNLOAD,
    crate::net::sync::OLDEST_ACTIVITY_DATE_KEY,
    crate::net::sync::ACTIVITY_YEAR_COUNTS_KEY,
    "veloq-terrain-override-cleanup-done",
    "veloq-whats-new-seen",
    "veloq-support-store",
    "veloq-usage",
    super::settings_keys::APPLE_HEALTH_ANCHOR,
    super::settings_keys::APPLE_HEALTH_WELLNESS_READ_FROM,
    super::settings_keys::APPLE_HEALTH_WELLNESS_ZONES,
    super::settings_keys::HEALTH_CONNECT_SYNC_STATE,
    super::settings_keys::HEALTH_CONNECT_WELLNESS_READ_FROM,
    super::settings_keys::HEALTH_CONNECT_WELLNESS_READ_TYPES,
    // The Garmin connector's choices belong to this device with its key.
    "veloq-garmin-feed",
    "veloq-garmin-upload",
    // The addresses this phone meets its computers at, and the switch for
    // direct connections, describe this phone's network. A file that placed
    // them would move every link without its own relay to another server.
    "link-relay",
    "link-stun",
    "link-helper-server",
    "link-needs-relink",
    "link_direct",
    // Developer and per-install choices the repository declares device-only.
    "veloq-debug-mode",
    "veloq-section-row-style",
    "veloq-garmin-offer-declined-at",
    // Reading wellness from the phone's health store is granted per install.
    "apple_health.wellness_enabled",
];

/// Whether a settings row under `key` belongs in a record backup. The writer
/// and the restore both ask this, so a file the writer never produced cannot
/// place a key the writer would have left out.
pub(crate) fn is_record_setting(key: &str) -> bool {
    if let Some(class) = super::setting_class::class_of(key) {
        return class.carried();
    }
    // What the Garmin pull has fetched is the originals on this device.
    if DEVICE_SETTINGS.contains(&key)
        || crate::net::garmin::pull::SETTING_KEYS.contains(&key)
        || crate::net::garmin_auto_swap::SETTING_KEYS.contains(&key)
    {
        return false;
    }
    !key.starts_with("__")
}

/// Whether a row read from a library belongs in its record backup, past the
/// table's own filter.
fn carried(row: &RecordRow) -> bool {
    row.table != "settings"
        || row
            .values
            .get("key")
            .and_then(Value::as_str)
            .is_some_and(is_record_setting)
}

/// The row a converted `.veloq` file holds for a name it keeps by old id only.
pub(crate) const LEGACY_SECTION_NAME: &str = "legacy_section_name";

/// The rows a converted `.veloq` file holds for a section it disabled or
/// superseded, kept by old id only. Auto section ids are positional, so one
/// names unrelated ground in another library and is never applied by id.
pub(crate) const LEGACY_SECTION_DISABLED: &str = "legacy_section_disabled";
pub(crate) const LEGACY_SECTION_SUPERSEDED: &str = "legacy_section_superseded";

/// Whether a row of `table` travels between libraries: a table a backup
/// carries, or a legacy row kept by old id. Anything else, such as another
/// build's registry, is this library's own and is neither placed nor kept.
pub(crate) fn travels(table: &str) -> bool {
    matches!(
        table,
        LEGACY_SECTION_NAME | LEGACY_SECTION_DISABLED | LEGACY_SECTION_SUPERSEDED
    ) || RECORD_TABLES.iter().any(|(name, _)| *name == table)
}

fn setting(db: &Connection, key: &str) -> Result<Option<String>, String> {
    db.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .optional()
    .map_err(|e| e.to_string())
}

/// The intervals.icu id of every ride the entries name, read from its holder.
/// A ride with no such holder, and a key that is its own id, is left out.
fn upstream_ids(
    db: &Connection,
    entries: &[RecordRow],
) -> Result<BTreeMap<String, String>, String> {
    let mut keys = BTreeSet::new();
    for row in entries {
        let mut value = serde_json::to_value(row).map_err(|e| e.to_string())?;
        super::record_restore::for_each_activity_key(&mut value, &mut |key| {
            keys.insert(key.clone());
        });
    }
    let mut upstream = BTreeMap::new();
    if !table_exists(db, "ride_sources").map_err(|e| e.to_string())? {
        return Ok(upstream);
    }
    for key in keys {
        if let Some(id) = super::ride_sources::live_intervals_ref(db, &key)
            && id != key
        {
            upstream.insert(key, id);
        }
    }
    Ok(upstream)
}

/// The key each ride the entries name joined, by the key that went.
fn merged_rides(
    db: &Connection,
    entries: &[RecordRow],
) -> Result<BTreeMap<String, String>, String> {
    let mut keys = BTreeSet::new();
    for row in entries {
        let mut value = serde_json::to_value(row).map_err(|e| e.to_string())?;
        super::record_restore::for_each_activity_key(&mut value, &mut |key| {
            keys.insert(key.clone());
        });
    }
    let mut merged = BTreeMap::new();
    if !table_exists(db, "merged_rides").map_err(|e| e.to_string())? {
        return Ok(merged);
    }
    for key in keys {
        if let Some(kept) = super::ride_sources::merged_into(db, &key).map_err(|e| e.to_string())? {
            merged.insert(key, kept);
        }
    }
    Ok(merged)
}

/// The reference of every stored ride the entries name, by its key. A string
/// that is not a stored ride's key, a section id for one, has no entry.
fn ride_refs(
    db: &Connection,
    entries: &[RecordRow],
) -> Result<BTreeMap<String, super::ride_door::RideRef>, String> {
    let mut strings = BTreeSet::new();
    for row in entries {
        let mut value = serde_json::to_value(row).map_err(|e| e.to_string())?;
        super::record_restore::for_each_activity_key(&mut value, &mut |text| {
            strings.insert(text.clone());
        });
    }
    let mut rides = BTreeMap::new();
    for key in strings {
        if let Some(reference) =
            super::ride_door::RideRef::of(db, &key).map_err(|e| e.to_string())?
        {
            rides.insert(key, reference);
        }
    }
    Ok(rides)
}

/// The heart rate readings of each session as one row, in the form
/// [`place_packed_heart_rate`] reads: the session, the time of the first
/// reading, each reading's seconds after it and its beats a minute. A reading
/// a second is about six bytes here and about 140 as a row of its own, which
/// is what keeps a year of strap sessions inside the size a restore reads.
fn packed_heart_rate(db: &Connection) -> Result<Vec<RecordRow>, String> {
    let table = super::strength_sessions::HEART_RATE_TABLE;
    if !table_exists(db, table).map_err(|e| e.to_string())? {
        return Ok(Vec::new());
    }
    let mut statement = db
        .prepare(&format!(
            "SELECT session_id, at, bpm FROM {table} ORDER BY session_id, at"
        ))
        .map_err(|e| e.to_string())?;
    let mut readings = statement.query([]).map_err(|e| e.to_string())?;
    let mut packed = Vec::new();
    let mut open: Option<(String, i64, Vec<i64>, Vec<i64>)> = None;
    let mut close = |open: Option<(String, i64, Vec<i64>, Vec<i64>)>| {
        if let Some((session_id, first, offsets, bpm)) = open {
            let mut values = Map::new();
            values.insert("session_id".to_string(), Value::String(session_id));
            values.insert("first_at".to_string(), Value::from(first));
            values.insert("offsets".to_string(), Value::from(offsets));
            values.insert("bpm".to_string(), Value::from(bpm));
            packed.push(RecordRow {
                table: table.to_string(),
                values,
                ground: None,
            });
        }
    };
    while let Some(row) = readings.next().map_err(|e| e.to_string())? {
        let session_id: String = row.get(0).map_err(|e| e.to_string())?;
        let at: i64 = row.get(1).map_err(|e| e.to_string())?;
        let bpm: i64 = row.get(2).map_err(|e| e.to_string())?;
        match open.as_mut() {
            Some((id, first, offsets, beats)) if *id == session_id => {
                offsets.push(at - *first);
                beats.push(bpm);
            }
            _ => {
                close(open.take());
                open = Some((session_id, at, vec![0], vec![bpm]));
            }
        }
    }
    close(open.take());
    Ok(packed)
}

/// Read only the athlete's decisions from one consistent SQLite snapshot,
/// whole: every row of every table a record names, of every scope. It is the
/// open library export's `record.json`, which the athlete places by hand, and
/// what a record written before the scopes divided held.
pub(crate) fn collect_record_payload(db: &Connection) -> Result<RecordPayload, String> {
    let tables: Vec<(&'static str, String)> = RECORD_TABLES
        .iter()
        .map(|&(table, filter)| (table, filter.to_string()))
        .collect();
    collect_rows_of(db, &tables, None, RecordScope::Whole)
}

/// Read the athlete's decisions for a record going to `scope`: the rows of the
/// metadata scope alone. What was measured during an activity travels in the
/// activity object beside the packs ([`collect_activity_payload`]), and the
/// body figures in the wellness object.
///
/// A table the declaration divides by column keeps its row here with the
/// metadata columns, and the activity columns go to the activity object.
pub(crate) fn collect_record_payload_for(
    db: &Connection,
    scope: RecordScope,
) -> Result<RecordPayload, String> {
    let mut payload = collect_rows_of(
        db,
        &record_rows_of(BackupScope::Metadata),
        Some(BackupScope::Metadata),
        scope,
    )?;
    payload.device_name = writer_device_name();
    payload.install_id = writer_install_id();
    for row in &mut payload.entries {
        if let Some(Scoping::Columns { parts, .. }) = scoping_of(&row.table) {
            for (part, columns) in *parts {
                if *part == BackupScope::Activity {
                    for column in *columns {
                        row.values.remove(*column);
                    }
                }
            }
        }
    }
    Ok(payload)
}

/// The rows of the activity scope among the tables a record names, as the
/// activity object a pack run seals carries them: the recorded strength
/// sessions and what hangs off them, and for a table divided by column the
/// row's keys with the activity columns alone.
pub(crate) fn collect_activity_payload(db: &Connection) -> Result<RecordPayload, String> {
    let mut payload = collect_rows_of(
        db,
        &record_rows_of(BackupScope::Activity),
        Some(BackupScope::Activity),
        RecordScope::Whole,
    )?;
    payload.shown_sections = None;
    for row in &mut payload.entries {
        if let Some(columns) = record_columns_of(&row.table, BackupScope::Activity) {
            row.values.retain(|key, _| columns.contains(&key.as_str()));
        }
    }
    Ok(payload)
}

/// The Garmin source row of the library, which an activity object carries
/// beside its athlete_id. The athlete's intervals.icu account travels as the
/// athlete_id; the Garmin account has no other place in the object, and a
/// restore judges the object by every account its rows name, as it judges a
/// record.
pub(crate) fn garmin_source_rows(db: &Connection) -> Result<Vec<RecordRow>, String> {
    rows(
        db,
        "library_sources",
        &format!(
            "kind = '{}'",
            super::library::sources::FfiSourceKind::Garmin.as_str()
        ),
    )
}

/// The scope an owed row belongs to, read from the declaration: a table that
/// divides its rows is asked its conditions over the row's own values. A row of
/// a table the declaration does not scope, or of one divided by column, is the
/// record's.
fn owed_scope(db: &Connection, row: &RecordRow) -> BackupScope {
    match scoping_of(&row.table) {
        Some(Scoping::Whole(scope)) => *scope,
        Some(Scoping::Split(parts)) => parts
            .iter()
            .find(|(_, condition)| row_meets(db, row, condition))
            .map_or(BackupScope::Metadata, |(scope, _)| *scope),
        Some(Scoping::Columns { .. }) | None => BackupScope::Metadata,
    }
}

/// Whether the SQL `condition` holds for `row`'s values. A condition naming a
/// column the row lacks does not hold.
fn row_meets(db: &Connection, row: &RecordRow, condition: &str) -> bool {
    if row.values.is_empty() {
        return false;
    }
    let names: Vec<String> = row
        .values
        .keys()
        .map(|name| format!("\"{}\"", name.replace('"', "\"\"")))
        .collect();
    let marks: Vec<String> = (1..=names.len()).map(|n| format!("?{n}")).collect();
    let values: Vec<rusqlite::types::Value> = row
        .values
        .values()
        .map(|value| match value {
            Value::Null => rusqlite::types::Value::Null,
            Value::Bool(b) => rusqlite::types::Value::Integer(i64::from(*b)),
            Value::Number(n) => n.as_i64().map_or_else(
                || rusqlite::types::Value::Real(n.as_f64().unwrap_or_default()),
                rusqlite::types::Value::Integer,
            ),
            Value::String(text) => rusqlite::types::Value::Text(text.clone()),
            other => rusqlite::types::Value::Text(other.to_string()),
        })
        .collect();
    db.query_row(
        &format!(
            "WITH r({}) AS (VALUES ({})) SELECT EXISTS (SELECT 1 FROM r WHERE {condition})",
            names.join(", "),
            marks.join(", ")
        ),
        rusqlite::params_from_iter(values.iter()),
        |r| r.get::<_, bool>(0),
    )
    .unwrap_or(false)
}

/// Read the rows `tables` name, each with its condition, and the owed rows of
/// `scope` (every owed row when it is `None`), for a record going to `to`.
fn collect_rows_of(
    db: &Connection,
    tables: &[(&'static str, String)],
    scope: Option<BackupScope>,
    to: RecordScope,
) -> Result<RecordPayload, String> {
    let mut athlete_id = super::library::identity::backup_account(db);
    let mut entries = Vec::new();
    for (table, filter) in tables {
        let table = *table;
        if table == super::strength_sessions::HEART_RATE_TABLE {
            entries.extend(packed_heart_rate(db)?);
            continue;
        }
        for mut row in rows(db, table, filter)?.into_iter().filter(carried) {
            row.ground = row_ground(db, &row)?;
            if table == "section_activities" {
                carry_lap_state(db, &mut row)?;
            }
            // A force-match whose section is gone has nothing to re-key it
            // on, so a restore could never place it.
            if matches!(table, "section_forced_matches" | "watch_section_choices")
                && row.ground.is_none()
            {
                continue;
            }
            if matches!(table, "section_numbers" | "section_forced_matches") {
                carry_section_type(db, &mut row)?;
            }
            if matches!(table, "section_history" | "section_numbers") {
                mark_departed(db, &mut row)?;
            }
            // A route that merged away or dissolved has no ground, and its
            // history is placed under its own id.
            if table == "route_history" && row.ground.is_none() {
                row.values.insert(DEPARTED.to_string(), Value::from(1));
            }
            entries.push(row);
        }
    }
    // Rows still owed to this library ride along, so a backup taken while a
    // restore waits or an import is paused never drops what they carry.
    if table_exists(db, "settings").map_err(|e| e.to_string())? {
        let mut owed: Vec<RecordRow> = Vec::new();
        if let Some(raw) = setting(db, super::record_restore::PENDING_KEY)? {
            owed.extend(
                serde_json::from_str::<Vec<RecordRow>>(&raw)
                    .map_err(|e| format!("Unreadable pending record: {e}"))?,
            );
        }
        if let Some(raw) = setting(db, super::record_restore::PAUSED_IMPORT_KEY)? {
            let paused: RecordPayload =
                serde_json::from_str(&raw).map_err(|e| format!("Unreadable paused import: {e}"))?;
            athlete_id = athlete_id.or(paused.athlete_id);
            owed.extend(paused.entries);
        }
        let mut seen: HashSet<String> = entries
            .iter()
            .map(serde_json::to_string)
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        for row in owed.into_iter().filter(|row| {
            travels(&row.table)
                && carried(row)
                && scope.is_none_or(|scope| owed_scope(db, row) == scope)
        }) {
            let key = serde_json::to_string(&row).map_err(|e| e.to_string())?;
            if seen.insert(key) {
                entries.push(row);
            }
        }
    }
    let home_held = EXPORT_HOME_CHOSEN_BY
        .iter()
        .any(|key| setting(db, key).ok().flatten().is_some());
    if scope.is_none_or(|scope| scope == BackupScope::Metadata) {
        home_as_marker(&mut entries, home_held);
    }
    let left_out = leave_out(&mut entries, to);
    let upstream_ids = upstream_ids(db, &entries)?;
    let merged_rides = merged_rides(db, &entries)?;
    let rides = ride_refs(db, &entries)?;
    Ok(RecordPayload {
        version: RECORD_VERSION,
        athlete_id,
        entries,
        upstream_ids,
        merged_rides,
        rides,
        written_at: Some(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)),
        left_out,
        shown_sections: super::sections::shown_sections_for_backup(db),
        library_rows: Vec::new(),
        backup_scopes: backup_scope_names(db)?,
        device_name: None,
        install_id: None,
    })
}

/// The names of the scopes beside the metadata this install's backups carry,
/// none for a database that has no choice to read yet.
fn backup_scope_names(db: &Connection) -> Result<Vec<String>, String> {
    let readable = table_exists(db, "settings").map_err(|e| e.to_string())?
        && table_exists(db, "pack_carried").map_err(|e| e.to_string())?;
    if !readable {
        return Ok(Vec::new());
    }
    Ok(
        super::seal::scope_choice::chosen_scopes(db, cfg!(target_os = "ios"))
            .map_err(|e| e.to_string())?
            .into_iter()
            .filter(|scope| *scope != BackupScope::Metadata)
            .map(|scope| scope.name().to_string())
            .collect(),
    )
}

/// Take out of `entries` the settings `scope` may not hold, answering their
/// keys when any was there. A library that never held them leaves nothing
/// out, so a restore from its file has nothing to ask the athlete to set.
fn leave_out(entries: &mut Vec<RecordRow>, scope: RecordScope) -> Vec<String> {
    let keys: &[&str] = match scope {
        RecordScope::Whole => return Vec::new(),
        RecordScope::Automatic => AUTOMATIC_LEFT_OUT,
    };
    let before = entries.len();
    entries.retain(|row| !names_setting(row, keys));
    if entries.len() == before {
        return Vec::new();
    }
    keys.iter().map(|key| (*key).to_string()).collect()
}

/// Whether `row` is a settings row under one of `keys`.
pub(crate) fn names_setting(row: &RecordRow, keys: &[&str]) -> bool {
    row.table == "settings" && string(&row.values, "key").is_some_and(|key| keys.contains(&key))
}

/// What a picked backup file says about itself, read without touching the
/// global engine.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfiBackupValidation {
    /// The file's own schema version, as it stores it. `"0"` when the file
    /// carries no `schema_info` row at all.
    pub schema_version: String,
    /// Who the backup belongs to, or `None` for a file that stored no athlete.
    pub athlete_id: Option<String>,
    pub activity_count: u32,
    /// What the athlete recognises the file by. `None` for a backup whose
    /// activities carry no date, which reads as "unknown" rather than as new.
    pub newest_activity: Option<f64>,
    /// This build's own version, not the file's. It is the only honest thing
    /// to compare a backup against: the live database is the other candidate
    /// and a fresh install cannot read one.
    pub supported_schema_version: i32,
}

/// Validate a backup database file without touching the global engine.
///
/// Opens the file read-only. Test support: the Rust tests that open a backup
/// copy are its only callers.
pub fn validate_backup_database(path: String) -> Result<FfiBackupValidation, crate::VeloqError> {
    use rusqlite::{Connection, OpenFlags};

    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| crate::VeloqError::database(format!("Cannot open backup: {}", e)))?;

    let schema_version: String = super::schema_info::get(&conn, "schema_version")
        .ok()
        .flatten()
        .unwrap_or_else(|| "0".to_string());

    let athlete_id = super::library::identity::backup_account(&conn);

    let activity_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |row| row.get(0))
        .unwrap_or(0);

    // What the athlete recognises the file by. Null for a backup whose
    // activities carry no date, which reads as "unknown" rather than as new.
    let newest_activity: Option<i64> = conn
        .query_row("SELECT MAX(date) FROM activity_metrics", [], |row| {
            row.get(0)
        })
        .unwrap_or(None);

    Ok(FfiBackupValidation {
        schema_version,
        athlete_id,
        activity_count: activity_count.max(0) as u32,
        newest_activity: newest_activity.map(|v| v as f64),
        supported_schema_version: super::SUPPORTED_SCHEMA_VERSION,
    })
}

#[cfg(test)]
mod tests {
    use crate::persistence::SourceKind;
    use rusqlite::Connection;

    /// Expected behaviour: a split condition is judged over the row's own
    /// values, so a row below its bar is filtered out, a row at it is kept,
    /// and a row with no values or a column the condition lacks is not.
    #[test]
    fn a_condition_holds_only_for_rows_whose_values_meet_it() {
        let db = Connection::open_in_memory().unwrap();
        let row = |values: serde_json::Value| super::RecordRow {
            table: "t".to_string(),
            values: values.as_object().unwrap().clone(),
            ground: None,
        };
        let saved = row(serde_json::json!({"kind": "saved"}));
        let recorded = row(serde_json::json!({"kind": "recorded"}));
        assert!(super::row_meets(&db, &saved, "kind = 'saved'"));
        assert!(!super::row_meets(&db, &recorded, "kind = 'saved'"));
        assert!(super::row_meets(&db, &recorded, "kind != 'saved'"));
        assert!(!super::row_meets(&db, &row(serde_json::json!({})), "1 = 1"));
        assert!(!super::row_meets(&db, &saved, "missing = 1"));
    }

    /// Scenario: a record, written by another phone or crafted, names the
    /// relay, the STUN server and the direct-link switch.
    /// Expected behaviour: none of them is carried or placed, so this phone
    /// keeps meeting its computers at the addresses it was set to.
    #[test]
    fn this_phones_link_settings_never_travel() {
        for key in [
            "link-relay",
            "link-stun",
            "link-helper-server",
            "link-needs-relink",
            "link_direct",
            "veloq-debug-mode",
            "veloq-garmin-offer-declined-at",
            "veloq-section-row-style",
            "apple_health.wellness_enabled",
            "apple_health.wellness_zones",
            "health_connect.wellness_read_types",
        ] {
            assert!(!super::is_record_setting(key), "{key} travelled");
        }
        assert!(super::is_record_setting("veloq-experimental"));
    }

    /// Expected behaviour: the Garmin connector's choices stay on the device
    /// and no record backup carries or restores them.
    #[test]
    fn the_garmin_connector_settings_never_travel() {
        for key in ["veloq-garmin-feed", "veloq-garmin-upload"]
            .into_iter()
            .chain(crate::net::garmin::pull::SETTING_KEYS)
            .chain(crate::net::garmin_auto_swap::SETTING_KEYS)
        {
            assert!(!super::is_record_setting(key), "{key} travelled");
        }
    }

    /// Scenario: the athlete set every significance choice off its default,
    /// backs up, and restores onto a new install.
    /// Expected behaviour: the restored install reads every choice back equal.
    #[test]
    fn the_significance_choices_survive_a_backup_and_restore() {
        use crate::notifications::preferences::{
            self, NotificationOptions, NotificationPreferences, Significance,
        };
        let chosen = Significance {
            faster_percent: 7,
            ftp_step_watts: 12,
            strength_record_weeks: 20,
        };
        let from = crate::persistence::PersistentEngine::in_memory().unwrap();
        preferences::write(
            &from.db,
            &NotificationPreferences {
                enabled: true,
                options: NotificationOptions {
                    significance: chosen,
                    ..Default::default()
                },
                ..Default::default()
            },
        )
        .unwrap();
        let payload = collect_record_payload(&from.db).unwrap();

        let mut to = crate::persistence::PersistentEngine::in_memory().unwrap();
        assert_eq!(Significance::on(&to.db), Significance::default());
        to.restore_record_json(&serde_json::to_string(&payload).unwrap())
            .unwrap();

        assert_eq!(Significance::on(&to.db), chosen);
    }

    /// Scenario: the athlete switched off the iCloud destination and the
    /// device copy, then restores onto a new install, where an absent key
    /// reads as on.
    /// Expected behaviour: both switches travel in a record.
    #[test]
    fn the_backup_destination_switches_travel() {
        for key in ["__backup_icloud_enabled", "__backup_folder_off"] {
            assert!(super::is_record_setting(key), "{key} stayed behind");
        }
    }

    /// Scenario: the athlete connected a Garmin key, then backs up and restores
    /// onto a new phone, which holds no key.
    /// Expected behaviour: the record carries the Garmin source, so the
    /// connector can ask for the key again, and no Garmin setting travels with
    /// it.
    #[test]
    fn a_connected_garmin_source_travels_and_no_garmin_setting_does() {
        use crate::persistence::library_sources::{self, FfiSourceKind, FfiSourceScheme};
        let from = crate::persistence::PersistentEngine::in_memory().unwrap();
        library_sources::add(
            &from.db,
            FfiSourceKind::Garmin,
            Some(FfiSourceScheme::PersonalKey),
            Some("g-77"),
            100,
        )
        .unwrap();
        from.set_setting("veloq-garmin-feed", "true").unwrap();
        from.set_setting("veloq-garmin-upload", "true").unwrap();

        let payload = collect_record_payload(&from.db).unwrap();
        let carried: Vec<String> = payload
            .entries
            .iter()
            .filter(|row| row.table == "settings")
            .filter_map(|row| row.values.get("key").and_then(serde_json::Value::as_str))
            .filter(|key| key.contains("garmin"))
            .map(str::to_string)
            .collect();
        assert!(carried.is_empty(), "{carried:?}");

        let mut to = crate::persistence::PersistentEngine::in_memory().unwrap();
        to.restore_record_json(&serde_json::to_string(&payload).unwrap())
            .unwrap();
        let garmin = library_sources::get(&to.db, FfiSourceKind::Garmin)
            .unwrap()
            .expect("the Garmin source travels");
        assert!(garmin.enabled);
        assert_eq!(garmin.account_ref.as_deref(), Some("g-77"));
        assert_eq!(garmin.added_at, 100.0);
    }

    /// Scenario: a record an earlier build wrote carries the Garmin connector
    /// as a settings flag, and is restored by this build.
    /// Expected behaviour: the flag becomes the Garmin source, connected or
    /// removed as it said, and is not written back as a setting.
    #[test]
    fn an_earlier_builds_garmin_flag_restores_as_the_garmin_source() {
        use crate::persistence::library_sources::{self, FfiSourceKind};
        for (flag, connected) in [("true", true), ("false", false)] {
            let from = crate::persistence::PersistentEngine::in_memory().unwrap();
            let mut payload = collect_record_payload(&from.db).unwrap();
            let mut values = serde_json::Map::new();
            values.insert("key".into(), "__garmin_connector_enabled".into());
            values.insert("value".into(), flag.into());
            payload.entries.push(super::RecordRow {
                table: "settings".into(),
                values,
                ground: None,
            });

            let mut to = crate::persistence::PersistentEngine::in_memory().unwrap();
            to.restore_record_json(&serde_json::to_string(&payload).unwrap())
                .unwrap();
            let garmin = library_sources::get(&to.db, FfiSourceKind::Garmin)
                .unwrap()
                .expect("a Garmin source");
            assert_eq!(garmin.enabled, connected, "flag {flag}");
            assert_eq!(to.get_setting("__garmin_connector_enabled").unwrap(), None);
        }
    }

    use super::{
        RECORD_JSON_LIMIT, RECORD_TEMP_PREFIX, collect_record_payload, conversion_directory,
        convert_legacy_database, read_record_zip, record_temporary, write_record_zip,
    };

    #[test]
    fn test_rows_undecodable_line_logs_and_carries_json() {
        crate::test_log::capturing();
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE section_intents (id TEXT, polyline_blob BLOB, polyline_json TEXT);
             INSERT INTO section_intents VALUES ('garbled-line', x'ff', '[]');",
        )
        .unwrap();

        let records = super::rows(&db, "section_intents", "1 = 1").unwrap();
        assert_eq!(records[0].values["polyline_json"], "[]");
        assert_eq!(
            crate::test_log::errors_with("section_intents garbled-line").len(),
            1
        );
    }

    /// Whether `left` sits beside `destination` under the name the wipe deletes.
    fn left_where_the_wipe_reaches(left: &std::path::Path, destination: &std::path::Path) -> bool {
        left.parent() == destination.parent()
            && left
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(RECORD_TEMP_PREFIX))
    }

    fn files_in(dir: &std::path::Path) -> Vec<String> {
        std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn test_record_backup_started_before_a_wipe_leaves_no_zip_behind() {
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let destination = documents.path().join("veloq-decisions.zip");

        crate::persistence::invalidate_engine_install();
        let outcome = super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            destination.to_str().unwrap(),
            super::RecordScope::Whole,
            &std::sync::atomic::AtomicBool::new(false),
            &sealing_for_tests(),
        );

        assert!(outcome.is_err());
        assert!(
            files_in(documents.path()).is_empty(),
            "{:?}",
            files_in(documents.path())
        );
    }

    #[test]
    fn test_record_backup_on_the_open_library_writes_its_zip() {
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let destination = documents.path().join("veloq-decisions.zip");

        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            destination.to_str().unwrap(),
            super::RecordScope::Whole,
            &std::sync::atomic::AtomicBool::new(false),
            &sealing_for_tests(),
        )
        .unwrap();

        assert_eq!(
            files_in(documents.path()),
            vec!["veloq-decisions.sealed".to_string()]
        );
        let written = super::record_output_path(destination.to_str().unwrap(), true);
        super::read_record_file(&written, Some(b"correct horse")).unwrap();
    }

    /// A plain record zip of the library at `source`, as an older install wrote.
    fn write_plain_record(source: &std::path::Path, path: &str) {
        let db = Connection::open(source).unwrap();
        let payload = super::collect_record_payload_for(&db, super::RecordScope::Whole).unwrap();
        super::write_record_zip(&payload, path).unwrap();
    }

    fn sealing_for_tests() -> crate::persistence::seal::Sealing {
        let mut rng = crate::persistence::seal::OsRandom;
        crate::persistence::seal::Sealing::new(b"correct horse", &mut rng).unwrap()
    }

    /// Scenario: a sealed record is staged beside the previous backup, and the
    /// staged file is damaged on disk or sealed under other wraps.
    /// Expected behaviour: a staged file that opens to the same record passes,
    /// and a damaged one, a truncated one, or one whose wraps are not the run's
    /// is refused, so it never replaces the previous backup.
    #[test]
    fn a_sealed_record_that_does_not_open_again_is_refused() {
        let documents = tempfile::tempdir().unwrap();
        let destination = documents.path().join("veloq-backup.sealed");
        let sealing = sealing_for_tests();

        let staged = super::stage_sealed_record(b"record bytes", &sealing, &destination).unwrap();
        let good = std::fs::read(staged.path()).unwrap();
        assert!(super::check_sealed_record(staged.path(), b"record bytes", &sealing).is_ok());

        let mut damaged = good.clone();
        let last = damaged.len() - 1;
        damaged[last] ^= 0xff;
        std::fs::write(staged.path(), &damaged).unwrap();
        assert_eq!(
            super::check_sealed_record(staged.path(), b"record bytes", &sealing).unwrap_err(),
            super::SEALED_DID_NOT_OPEN
        );

        std::fs::write(staged.path(), &good[..good.len() / 2]).unwrap();
        assert!(super::check_sealed_record(staged.path(), b"record bytes", &sealing).is_err());

        std::fs::write(staged.path(), &good).unwrap();
        let mut other = sealing.clone();
        other.wraps = sealing_for_tests().wraps;
        assert!(super::check_sealed_record(staged.path(), b"record bytes", &other).is_err());
        assert!(super::check_sealed_record(staged.path(), b"other bytes", &sealing).is_err());
    }

    /// Scenario: automatic backup runs with a data key, then the athlete
    /// restores the file from another install.
    /// Expected behaviour: the run leaves one file, a sealed container beside
    /// the name it was asked for and no plain zip; the right secret reads the
    /// same record a plain run writes, no secret and a wrong secret are
    /// refused, and a plain zip written without a key still reads.
    #[test]
    fn a_record_backup_with_a_key_is_written_sealed_and_read_back_by_its_secret() {
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let plain = documents.path().join("plain.zip");
        let sealed_request = documents.path().join("veloq-decisions.zip");
        let never = std::sync::atomic::AtomicBool::new(false);

        write_plain_record(&source, plain.to_str().unwrap());
        let sealing = sealing_for_tests();
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            sealed_request.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            &sealing,
        )
        .unwrap();

        let written = super::record_output_path(sealed_request.to_str().unwrap(), true);
        assert!(written.ends_with("veloq-decisions.sealed"));
        let mut names = files_in(documents.path());
        names.sort();
        assert_eq!(names, vec!["plain.zip", "veloq-decisions.sealed"]);
        let bytes = std::fs::read(&written).unwrap();
        assert_eq!(&bytes[..8], b"VQSEALED");

        let opened = super::read_record_file(&written, Some(b"correct horse")).unwrap();
        assert!(opened.sealed);
        let baseline = read_record_zip(plain.to_str().unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(&opened.payload.entries).unwrap(),
            serde_json::to_value(&baseline.entries).unwrap()
        );

        let missing = super::read_record_file(&written, None).unwrap_err();
        assert_eq!(missing, super::SEALED_NEEDS_SECRET);
        let wrong = super::read_record_file(&written, Some(b"battery staple")).unwrap_err();
        assert_eq!(wrong, super::SEALED_WRONG_SECRET);

        let old = super::read_record_file(plain.to_str().unwrap(), None).unwrap();
        assert!(!old.sealed);
    }

    /// Scenario: a library with no platform key seals its record under the
    /// recovery key only, and a new install holds the key as the athlete wrote
    /// it down, in groups and lower case.
    /// Expected behaviour: the typed form opens the record to the same payload
    /// the printed form does, and no secret is refused as needing one.
    #[test]
    fn a_record_sealed_by_recovery_key_alone_opens_with_the_typed_key() {
        use crate::persistence::seal::{
            KdfParams, OsRandom, make_backup_key_with, make_recovery_key,
        };
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let never = std::sync::atomic::AtomicBool::new(false);
        let mut rng = OsRandom;
        let recovery = make_recovery_key(&mut rng).unwrap();
        let sealing = make_backup_key_with(
            KdfParams::standard(&mut rng).unwrap(),
            &recovery,
            None,
            &mut rng,
        )
        .unwrap();
        let requested = documents.path().join("recovery-only.zip");
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            requested.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            &sealing,
        )
        .unwrap();
        let written = super::record_output_path(requested.to_str().unwrap(), true);

        let printed = super::read_record_file(&written, Some(recovery.as_bytes())).unwrap();
        let typed: Vec<&str> = recovery
            .as_bytes()
            .chunks(4)
            .map(|c| std::str::from_utf8(c).unwrap())
            .collect();
        let typed = typed.join("-").to_lowercase();
        let by_typed = super::read_record_file(&written, Some(typed.as_bytes())).unwrap();
        assert!(by_typed.sealing.is_some());
        assert_eq!(
            serde_json::to_value(&by_typed.payload.entries).unwrap(),
            serde_json::to_value(&printed.payload.entries).unwrap()
        );
        assert_eq!(
            super::read_record_file(&written, None).unwrap_err(),
            super::SEALED_NEEDS_SECRET
        );
    }

    /// Scenario: a sealed record carries a platform wrap, and the restore
    /// holds the platform key and no typed secret.
    /// Expected behaviour: the key opens the record to the same payload the
    /// secret does, another key is refused with the wrong-secret answer before
    /// the payload is read, a record with no platform wrap is refused the same
    /// way, and a plain zip reads without any key.
    #[test]
    fn a_sealed_record_opens_with_its_platform_key() {
        use crate::persistence::seal::{OsRandom, make_platform_key, rewrap_platform};
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let never = std::sync::atomic::AtomicBool::new(false);
        let mut rng = OsRandom;
        let key = make_platform_key(&mut rng).unwrap();
        let sealing = rewrap_platform(&sealing_for_tests(), &key, &mut rng).unwrap();
        let requested = documents.path().join("with-wrap.zip");
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            requested.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            &sealing,
        )
        .unwrap();
        let written = super::record_output_path(requested.to_str().unwrap(), true);

        let by_secret = super::read_record_file(&written, Some(b"correct horse")).unwrap();
        let by_key = super::read_record_file_with_platform_key(&written, &key).unwrap();
        assert!(by_key.sealed);
        assert_eq!(
            serde_json::to_value(&by_key.payload.entries).unwrap(),
            serde_json::to_value(&by_secret.payload.entries).unwrap()
        );

        let other = make_platform_key(&mut rng).unwrap();
        let wrong = super::read_record_file_with_platform_key(&written, &other).unwrap_err();
        assert_eq!(wrong, super::SEALED_WRONG_SECRET);

        let bare = documents.path().join("no-wrap.zip");
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            bare.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            &sealing_for_tests(),
        )
        .unwrap();
        let bare_written = super::record_output_path(bare.to_str().unwrap(), true);
        let refused = super::read_record_file_with_platform_key(&bare_written, &key).unwrap_err();
        assert_eq!(refused, super::SEALED_WRONG_SECRET);

        let plain = documents.path().join("plain.zip");
        write_plain_record(&source, plain.to_str().unwrap());
        let old = super::read_record_file_with_platform_key(plain.to_str().unwrap(), &key).unwrap();
        assert!(!old.sealed);
    }

    /// Scenario: a restore on a new phone holds no platform key, and the
    /// athlete types the recovery key as they wrote it down, in lower case
    /// with spaces and hyphens.
    /// Expected behaviour: the typed key opens the record to the same payload
    /// the key as issued does, and another key is refused as a wrong secret.
    #[test]
    fn a_sealed_record_opens_with_its_recovery_key_as_typed() {
        use crate::persistence::seal::{OsRandom, make_backup_key_with};
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let never = std::sync::atomic::AtomicBool::new(false);
        let recovery = "ABCDEFGHJKMNPQRSTVWXYZ2345";
        let kdf = crate::persistence::seal::KdfParams::standard(&mut OsRandom).unwrap();
        let sealing = make_backup_key_with(kdf, recovery, None, &mut OsRandom).unwrap();
        let requested = documents.path().join("recovery.zip");
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            requested.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            &sealing,
        )
        .unwrap();
        let written = super::record_output_path(requested.to_str().unwrap(), true);

        let typed = "abcd efgh-jkmn pqrs tvwx yz23 45";
        let by_recovery = super::read_record_file(&written, Some(typed.as_bytes())).unwrap();
        let canonical = super::read_record_file(&written, Some(recovery.as_bytes())).unwrap();
        assert!(by_recovery.sealed);
        assert_eq!(
            serde_json::to_value(&by_recovery.payload.entries).unwrap(),
            serde_json::to_value(&canonical.payload.entries).unwrap()
        );

        let other = super::read_record_file(&written, Some(b"abcd efgh jkmn pqrs tvwx yz23 44"))
            .unwrap_err();
        assert_eq!(other, super::SEALED_WRONG_SECRET);
    }

    /// Scenario: the restore reads the key id from a sealed file to find the
    /// platform key it holds.
    /// Expected behaviour: a sealed file answers its key id, a plain zip and a
    /// file that is not a container answer none.
    #[test]
    fn the_key_id_is_read_from_a_sealed_file_header() {
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let never = std::sync::atomic::AtomicBool::new(false);
        let sealing = sealing_for_tests();
        let requested = documents.path().join("a.zip");
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            requested.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            &sealing,
        )
        .unwrap();
        let written = super::record_output_path(requested.to_str().unwrap(), true);
        assert_eq!(
            super::sealed_key_id(&written).unwrap(),
            Some(sealing.key_id)
        );

        let plain = documents.path().join("plain.zip");
        write_plain_record(&source, plain.to_str().unwrap());
        assert_eq!(super::sealed_key_id(plain.to_str().unwrap()).unwrap(), None);
        assert!(super::sealed_key_id(documents.path().join("gone").to_str().unwrap()).is_err());
    }

    /// Scenario: a sealed archive is renamed `.zip`, or a file named `.sealed`
    /// is a zip.
    /// Expected behaviour: the first bytes decide, never the name.
    #[test]
    fn the_first_bytes_and_not_the_name_tell_a_sealed_record_from_a_zip() {
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let requested = documents.path().join("a.zip");
        let never = std::sync::atomic::AtomicBool::new(false);
        let sealing = sealing_for_tests();
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            requested.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            &sealing,
        )
        .unwrap();
        let renamed = documents.path().join("renamed.zip");
        std::fs::rename(documents.path().join("a.sealed"), &renamed).unwrap();
        assert!(super::read_record_file(renamed.to_str().unwrap(), Some(b"correct horse")).is_ok());

        let junk = documents.path().join("junk.sealed");
        std::fs::write(&junk, b"not a container at all").unwrap();
        assert!(super::read_record_file(junk.to_str().unwrap(), Some(b"x")).is_err());
    }

    /// Scenario: a sealed run is asked to stop after the key is taken.
    /// Expected behaviour: a stopped run leaves the earlier plain zip alone.
    #[test]
    fn a_sealed_run_leaves_an_earlier_plain_zip_only_once_the_sealed_file_is_in_place() {
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let requested = documents.path().join("veloq-decisions.zip");
        std::fs::write(&requested, b"earlier").unwrap();
        let stopped = std::sync::atomic::AtomicBool::new(true);
        let sealing = sealing_for_tests();
        let outcome = super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            requested.to_str().unwrap(),
            super::RecordScope::Whole,
            &stopped,
            &sealing,
        );
        assert!(outcome.is_err());
        assert_eq!(files_in(documents.path()), vec!["veloq-decisions.zip"]);
        assert_eq!(std::fs::read(&requested).unwrap(), b"earlier");
    }

    /// Scenario: a sealed run writes the record while a watcher lists the
    /// destination directory.
    /// Expected behaviour: no file in it opens as a zip at any moment of the
    /// run, so the unsealed record never reaches the disk.
    #[test]
    fn a_sealed_run_never_puts_the_plain_record_zip_on_disk() {
        let _guard = crate::test_globals::serial_global_state();
        let _library = crate::test_globals::init_global_engine("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let destination = documents.path().join("veloq-decisions.zip");
        let payload =
            super::collect_record_payload_for(&fixture(), super::RecordScope::Whole).unwrap();
        let sealing = sealing_for_tests();
        let never = std::sync::atomic::AtomicBool::new(false);
        let done = std::sync::atomic::AtomicBool::new(false);

        let seen_plain = std::thread::scope(|scope| {
            let watcher = scope.spawn(|| {
                let mut seen = false;
                while !done.load(std::sync::atomic::Ordering::SeqCst) {
                    for entry in std::fs::read_dir(documents.path()).unwrap().flatten() {
                        let Ok(bytes) = std::fs::read(entry.path()) else {
                            continue;
                        };
                        if bytes.starts_with(b"PK\x03\x04") {
                            seen = true;
                        }
                    }
                }
                seen
            });
            for _ in 0..20 {
                super::write_record_zip_for(
                    install,
                    &payload,
                    destination.to_str().unwrap(),
                    &never,
                    &sealing,
                )
                .unwrap();
            }
            done.store(true, std::sync::atomic::Ordering::SeqCst);
            watcher.join().unwrap()
        });

        assert!(
            !seen_plain,
            "a plain record zip was on disk during a sealed run"
        );
    }

    /// Scenario: a library with no export privacy home is written as an
    /// automatic backup.
    ///
    /// Expected behaviour: nothing was left out, so the file names nothing as
    /// left out and a restore from it asks the athlete to set nothing again.
    #[test]
    fn test_automatic_record_backup_without_a_home_leaves_nothing_out() {
        let payload =
            super::collect_record_payload_for(&fixture(), super::RecordScope::Automatic).unwrap();
        assert!(payload.left_out.is_empty());
    }

    /// Scenario: the app names this phone, then the library writes a backup,
    /// and an older database file is converted to a record.
    ///
    /// Expected behaviour: the backup carries the phone's name through the
    /// file and back, trimmed. The converted record names no phone, since the
    /// database may have come from another. A blank name clears it, and a name
    /// past the bound is cut to it.
    #[test]
    fn test_a_backup_names_the_phone_and_install_that_wrote_it_and_a_conversion_names_none() {
        let _guard = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("record.zip");
        super::set_writer_device("  Kestrel 8  ", " a1b2c3d4e5f6 ");

        let written =
            super::collect_record_payload_for(&fixture(), super::RecordScope::Automatic).unwrap();
        write_record_zip(&written, path.to_str().unwrap()).unwrap();
        let read = read_record_zip(path.to_str().unwrap()).unwrap();
        let converted = collect_record_payload(&fixture()).unwrap();

        assert_eq!(written.device_name.as_deref(), Some("Kestrel 8"));
        assert_eq!(read.device_name.as_deref(), Some("Kestrel 8"));
        assert_eq!(read.install_id.as_deref(), Some("a1b2c3d4e5f6"));
        assert_eq!(
            converted.device_name, None,
            "a converted record named this phone"
        );
        assert_eq!(
            converted.install_id, None,
            "a converted record named this install"
        );

        super::set_writer_device("   ", "");
        let unnamed =
            super::collect_record_payload_for(&fixture(), super::RecordScope::Automatic).unwrap();
        assert_eq!(unnamed.device_name, None, "a blank name was written");
        assert_eq!(unnamed.install_id, None, "a blank install id was written");

        super::set_writer_device(&"k".repeat(200), &"f".repeat(200));
        let long =
            super::collect_record_payload_for(&fixture(), super::RecordScope::Automatic).unwrap();
        assert_eq!(long.device_name.map(|name| name.chars().count()), Some(64));
        assert_eq!(long.install_id.map(|id| id.chars().count()), Some(64));
        super::set_writer_device("", "");
    }

    /// Scenario: the athlete stops a record backup while it waits to put its
    /// zip in place.
    /// Expected behaviour: it answers cancelled and leaves neither the zip nor
    /// its temporary behind.
    #[test]
    fn test_record_backup_cancelled_while_running_leaves_nothing_behind() {
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let destination = documents.path().join("veloq-decisions.zip");
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));

        // The lock holds the worker short of its rename, so the stop lands on
        // a run that is certainly still going.
        let (holding, held) = std::sync::mpsc::channel();
        let (release, released) = std::sync::mpsc::channel::<()>();
        let writer = std::thread::spawn(move || {
            crate::persistence::with_persistent_engine(|_| {
                holding.send(()).ok();
                released.recv().ok();
            })
            .expect("engine");
        });
        held.recv().expect("the writer took the lock");
        let worker = {
            let cancel = std::sync::Arc::clone(&cancel);
            let source = source.to_str().unwrap().to_string();
            let destination = destination.to_str().unwrap().to_string();
            std::thread::spawn(move || {
                super::write_record_from_database(
                    install,
                    &source,
                    &destination,
                    super::RecordScope::Whole,
                    &cancel,
                    &sealing_for_tests(),
                )
            })
        };
        cancel.store(true, std::sync::atomic::Ordering::SeqCst);
        release.send(()).ok();
        writer.join().expect("writer thread");
        let outcome = worker.join().expect("record worker");

        assert_eq!(
            outcome.err().as_deref(),
            Some(crate::persistence::export::JOB_CANCELLED)
        );
        assert!(
            files_in(documents.path()).is_empty(),
            "{:?}",
            files_in(documents.path())
        );
    }

    #[test]
    fn test_record_zip_killed_before_rename_leaves_its_temporary_where_the_wipe_reaches() {
        let dir = tempfile::tempdir().unwrap();
        let destination = dir.path().join("veloq-decisions.zip");

        // A kill runs no destructor, so the file stays as `keep` leaves it.
        let (_, left) = record_temporary(&destination).unwrap().keep().unwrap();

        assert!(left.exists());
        assert!(left_where_the_wipe_reaches(&left, &destination), "{left:?}");
    }

    #[test]
    fn test_legacy_conversion_killed_part_way_leaves_its_copy_where_the_wipe_reaches() {
        let dir = tempfile::tempdir().unwrap();
        let restores = dir.path().join("restores");
        std::fs::create_dir(&restores).unwrap();
        let destination = restores.join("restore-legacy-1-1.zip");

        let left = conversion_directory(&destination).unwrap().keep();

        assert!(left.is_dir());
        assert!(left_where_the_wipe_reaches(&left, &destination), "{left:?}");
    }

    #[test]
    fn test_legacy_conversion_leaves_nothing_beside_its_record() {
        let dir = tempfile::tempdir().unwrap();
        let source_path = dir.path().join("released.db");
        let mut source = Connection::open(&source_path).unwrap();
        super::PersistentEngine::migrations()
            .to_version(&mut source, 12)
            .unwrap();
        drop(source);
        let restores = dir.path().join("restores");
        std::fs::create_dir(&restores).unwrap();
        let record_path = restores.join("restore-legacy-1-1.zip");

        convert_legacy_database(source_path.to_str().unwrap(), record_path.to_str().unwrap())
            .unwrap();

        let names: Vec<_> = std::fs::read_dir(&restores)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(
            names,
            vec![std::ffi::OsString::from("restore-legacy-1-1.zip")]
        );
    }

    #[test]
    fn test_schema_12_import_converts_decisions_without_touching_source() {
        let dir = tempfile::tempdir().unwrap();
        let source_path = dir.path().join("released.db");
        let record_path = dir.path().join("record.zip");
        let mut source = Connection::open(&source_path).unwrap();
        super::PersistentEngine::migrations()
            .to_version(&mut source, 12)
            .unwrap();
        source.execute_batch(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('ride-1', 'Ride', 1, 1, 1, 1);
             INSERT INTO sections (id, section_type, name, sport_type, polyline_json, distance_meters,
                 source_activity_id, start_index, end_index)
             VALUES ('old-section', 'custom', 'Hill', 'Ride', '[]', 100, 'ride-1', 2, 8);
             INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
             VALUES ('old-section', 'ride-1', 2, 8, 1);
             INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('old-route', 'ride-1', '[\"ride-1\"]', 'Ride');
             INSERT INTO route_names (route_id, custom_name) VALUES ('old-route', 'Loop');",
        )
        .unwrap();
        drop(source);

        convert_legacy_database(source_path.to_str().unwrap(), record_path.to_str().unwrap())
            .unwrap();
        let record = read_record_zip(record_path.to_str().unwrap()).unwrap();
        assert!(record.entries.iter().any(|entry| entry.table == "sections"
            && entry.values.get("name").and_then(serde_json::Value::as_str) == Some("Hill")));
        assert!(record.entries.iter().any(|entry| {
            entry.table == "section_activities"
                && entry
                    .values
                    .get("excluded")
                    .and_then(serde_json::Value::as_i64)
                    == Some(1)
        }));
        assert!(record.entries.iter().any(|entry| {
            entry.table == "route_names"
                && entry
                    .ground
                    .as_ref()
                    .and_then(|ground| ground.rep_activity_id.as_deref())
                    == Some("ride-1")
        }));
        let source = Connection::open(source_path).unwrap();
        let activities: i64 = source
            .query_row("SELECT COUNT(*) FROM activities", [], |row| row.get(0))
            .unwrap();
        assert_eq!(activities, 1);
        let version: i64 = source
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 12);
    }

    fn schema_12_backup(dir: &std::path::Path, extra_sql: &str) -> (String, String) {
        backup_at(dir, 12, extra_sql)
    }

    fn backup_at(dir: &std::path::Path, version: usize, extra_sql: &str) -> (String, String) {
        let source_path = dir.join("foreign.db");
        let record_path = dir.join("record.zip");
        let mut source = Connection::open(&source_path).unwrap();
        super::PersistentEngine::migrations()
            .to_version(&mut source, version)
            .unwrap();
        source.execute_batch(extra_sql).unwrap();
        drop(source);
        (
            source_path.to_str().unwrap().to_string(),
            record_path.to_str().unwrap().to_string(),
        )
    }

    #[test]
    fn test_foreign_trigger_never_runs_during_legacy_conversion() {
        let dir = tempfile::tempdir().unwrap();
        let (source, record) = schema_12_backup(
            dir.path(),
            "CREATE TRIGGER foreign_trap AFTER INSERT ON settings
             BEGIN SELECT RAISE(ABORT, 'trap'); END;",
        );

        convert_legacy_database(&source, &record).unwrap();
    }

    #[test]
    fn test_shipped_trigger_name_with_another_body_never_runs() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("released.db");
        let record = dir.path().join("record.zip");
        let db = Connection::open(&source).unwrap();
        db.execute_batch(include_str!("../../tests/fixtures/v81_library.sql"))
            .unwrap();
        db.execute_batch(
            "DROP TRIGGER section_activities_visit_count_ai;
             CREATE TRIGGER section_activities_visit_count_ai AFTER INSERT ON settings
             BEGIN SELECT RAISE(ABORT, 'trap'); END;",
        )
        .unwrap();
        drop(db);

        convert_legacy_database(source.to_str().unwrap(), record.to_str().unwrap()).unwrap();
    }

    #[test]
    fn test_legacy_conversion_refuses_a_view() {
        let dir = tempfile::tempdir().unwrap();
        let (source, record) =
            schema_12_backup(dir.path(), "CREATE VIEW foreign_view AS SELECT 1 AS one;");

        let refused = convert_legacy_database(&source, &record).unwrap_err();

        assert!(refused.contains("view"), "{refused}");
        assert!(!std::path::Path::new(&record).exists());
    }

    #[test]
    fn test_legacy_conversion_refuses_a_virtual_table() {
        let dir = tempfile::tempdir().unwrap();
        let (source, record) = schema_12_backup(
            dir.path(),
            "CREATE VIRTUAL TABLE foreign_index USING fts5(body);",
        );

        let refused = convert_legacy_database(&source, &record).unwrap_err();

        assert!(refused.contains("virtual"), "{refused}");
    }

    #[test]
    fn test_legacy_conversion_refuses_a_structurally_damaged_file() {
        let dir = tempfile::tempdir().unwrap();
        let (source, record) = schema_12_backup(dir.path(), "SELECT 1");
        let mut bytes = std::fs::read(&source).unwrap();
        let page = 4096;
        for byte in bytes.iter_mut().skip(page).take(page * 2) {
            *byte = 0xA5;
        }
        std::fs::write(&source, bytes).unwrap();

        assert!(convert_legacy_database(&source, &record).is_err());
    }

    fn fixture() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE settings (key TEXT, value TEXT, updated_at TEXT);
             CREATE TABLE section_history (id INTEGER, section_id TEXT, at TEXT, kind TEXT, details TEXT, geometry_version INTEGER);
             CREATE TABLE section_geometry (section_id TEXT, version INTEGER, rep_activity_id TEXT, rep_start_index INTEGER, rep_end_index INTEGER, point_count INTEGER, blob BLOB);
             CREATE TABLE section_pins (section_id TEXT, version INTEGER, created_at TEXT);
             CREATE TABLE identity_state (key TEXT, blob BLOB);
             INSERT INTO settings VALUES ('__athlete_id', 'athlete-1', '1');
             INSERT INTO settings VALUES ('units', 'metric', '1');
             INSERT INTO settings VALUES ('__record_restore_pending', '[]', '1');
             INSERT INTO settings VALUES ('__detector_cutover', 'local-only', '1');
             INSERT INTO settings VALUES ('__section_config_json', '{}', '1');
             INSERT INTO settings VALUES ('__auto_backup_enabled', '1', '1');
             INSERT INTO section_history VALUES (1, 'old-section', '2026-01-01', 'formed', '{\"activity_ids\":[\"ride-1\"]}', 7);
             INSERT INTO section_history VALUES (2, 'old-section', '2026-01-02', 'archived', '{\"source\":\"catalogue\"}', 7);
             INSERT INTO section_geometry VALUES ('old-section', 7, 'ride-1', 10, 40, 100, X'');
             INSERT INTO section_pins VALUES ('old-section', 7, '2026-01-02');
             INSERT INTO identity_state VALUES ('registry', X'010203');",
        )
        .unwrap();
        db
    }

    #[test]
    fn test_record_backup_carries_full_ledger_and_pin_reference_without_local_registry() {
        let db = fixture();
        let payload = collect_record_payload(&db).unwrap();
        assert_eq!(payload.version, 1);
        assert_eq!(payload.athlete_id.as_deref(), Some("athlete-1"));
        assert_eq!(
            payload
                .entries
                .iter()
                .filter(|r| r.table == "section_history")
                .count(),
            2
        );
        let pin = payload
            .entries
            .iter()
            .find(|r| r.table == "section_pins")
            .unwrap();
        let ground = pin.ground.as_ref().unwrap();
        assert_eq!(ground.rep_activity_id.as_deref(), Some("ride-1"));
        assert_eq!(ground.rep_start_index, Some(10));
        assert_eq!(ground.rep_end_index, Some(40));
        assert_eq!(ground.point_count, Some(100));
        assert!(!payload.entries.iter().any(|r| r.table == "identity_state"));
        assert!(
            !payload
                .entries
                .iter()
                .any(|r| r.values.get("key").and_then(|v| v.as_str())
                    == Some("__record_restore_pending"))
        );
        assert!(!payload.entries.iter().any(|r| r.values.get("key").and_then(|v| v.as_str()) == Some("__detector_cutover")));
        assert!(
            payload
                .entries
                .iter()
                .any(|r| r.values.get("key").and_then(|v| v.as_str())
                    == Some("__section_config_json"))
        );
    }

    /// Scenario: a library holds the zone seed every library draws, and the
    /// athlete never chose a home.
    ///
    /// Expected behaviour: the record says no home was chosen, so a restore
    /// does not ask the athlete to set one again.
    #[test]
    fn test_record_backup_marks_no_home_when_only_the_zone_seed_is_held() {
        let dir = tempfile::tempdir().unwrap();
        let source =
            crate::persistence::PersistentEngine::new(dir.path().join("a.db").to_str().unwrap())
                .unwrap();
        assert!(
            source
                .get_setting(crate::persistence::settings_keys::EXPORT_ZONE_SEED)
                .unwrap()
                .is_some()
        );

        let payload = collect_record_payload(&source.db).unwrap();

        assert!(!payload.entries.iter().any(|row| super::names_setting(
            row,
            &[crate::persistence::settings_keys::EXPORT_HOME_CHOSEN]
        )));
    }

    /// Scenario: a trimmed section's original line and a section intent's
    /// footprint are stored as quantised blobs, which a row read skips.
    ///
    /// Expected behaviour: the record carries both as the JSON it has always
    /// carried, a legacy JSON row reads the same, and a restore stores them
    /// back as blobs.
    #[test]
    fn test_record_backup_carries_blob_lines_as_json_and_restores_them_as_blobs() {
        use crate::persistence::codec;
        use tracematch::GpsPoint;

        let line: Vec<GpsPoint> = (0..12)
            .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect();
        let quantised = codec::deserialize_points(&codec::serialize_track_points(&line)).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let source =
            crate::persistence::PersistentEngine::new(dir.path().join("a.db").to_str().unwrap())
                .unwrap();
        source
            .db
            .execute(
                "INSERT INTO sections (id, section_type, sport_type, polyline_blob,
                                       distance_meters, is_user_defined, original_polyline_blob)
                 VALUES ('trimmed', 'auto', 'Ride', ?1, 500.0, 1, ?2)",
                rusqlite::params![
                    codec::serialize_track_points(&line[2..10]),
                    codec::serialize_track_points(&line)
                ],
            )
            .unwrap();
        source
            .db
            .execute(
                "INSERT INTO section_intents (id, kind, polyline_blob, name, sport_type)
                 VALUES ('hidden', 'disabled', ?1, NULL, NULL)",
                [codec::serialize_track_points(&line)],
            )
            .unwrap();
        source
            .db
            .execute(
                "INSERT INTO section_intents (id, kind, polyline_json, name, sport_type)
                 VALUES ('legacy', 'disabled', ?1, NULL, NULL)",
                [serde_json::to_string(&line).unwrap()],
            )
            .unwrap();

        let payload = collect_record_payload(&source.db).unwrap();
        let carried = |table: &str, id: &str, key: &str| -> Vec<GpsPoint> {
            let row = payload
                .entries
                .iter()
                .find(|r| {
                    r.table == table && r.values.get("id").and_then(|v| v.as_str()) == Some(id)
                })
                .unwrap_or_else(|| panic!("{table} {id} is in the record"));
            let json = row.values.get(key).and_then(|v| v.as_str()).expect(key);
            serde_json::from_str(json).unwrap()
        };
        assert_eq!(
            carried("sections", "trimmed", "original_polyline_json"),
            quantised
        );
        assert_eq!(
            carried("section_intents", "hidden", "polyline_json"),
            quantised
        );
        assert_eq!(carried("section_intents", "legacy", "polyline_json"), line);

        let mut target =
            crate::persistence::PersistentEngine::new(dir.path().join("b.db").to_str().unwrap())
                .unwrap();
        target
            .restore_record_json(&serde_json::to_string(&payload).unwrap())
            .unwrap();
        let (blob, json): (Vec<u8>, Option<String>) = target
            .db
            .query_row(
                "SELECT polyline_blob, polyline_json FROM section_intents WHERE id = 'hidden'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(codec::deserialize_points(&blob).unwrap(), quantised);
        assert_eq!(json, None);
    }

    /// One row in `table` with a placeholder in every column that must have
    /// a value, and the athlete's exclusion set where the table has one, so
    /// the writer's own filter is all that decides whether it travels.
    fn placeholder_row(db: &Connection, table: &str) -> rusqlite::Result<usize> {
        let columns: Vec<(String, String)> = db
            .prepare(&format!(
                "SELECT name, type FROM pragma_table_info('{table}')
                 WHERE (\"notnull\" = 1 AND dflt_value IS NULL) OR (pk > 0 AND type = 'TEXT')
                    OR name IN ('excluded', 'representative_chosen')"
            ))
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        let names: Vec<&str> = columns.iter().map(|(name, _)| name.as_str()).collect();
        let values: Vec<String> = columns
            .iter()
            .map(|(name, kind)| match (name.as_str(), kind.as_str()) {
                ("kind", _) => "'named'".to_string(),
                ("section_type", _) => "'custom'".to_string(),
                ("activity_ids", _) => "'[\"ride-1\"]'".to_string(),
                (_, "INTEGER") => "1".to_string(),
                (_, "REAL") => "1.0".to_string(),
                (_, "BLOB") => "X'00'".to_string(),
                _ => "'placeholder'".to_string(),
            })
            .collect();
        db.execute(
            &format!(
                "INSERT INTO {table} ({}) VALUES ({})",
                names.join(", "),
                values.join(", ")
            ),
            [],
        )
    }

    /// Scenario: a backup is written after a clear and before the activities
    /// are back, so the typed name has no route row to take its ground from.
    ///
    /// Expected behaviour: the name's ground is the route the clear held.
    #[test]
    fn a_route_name_backed_up_between_a_clear_and_the_reload_keeps_its_ground() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("held.db");
        drop(super::PersistentEngine::new(path.to_str().unwrap()).unwrap());
        let db = Connection::open(&path).unwrap();
        db.execute(
            "INSERT INTO route_names (route_id, custom_name) VALUES ('r_9', 'Lake loop')",
            [],
        )
        .unwrap();
        crate::persistence::route_hold::write_held(
            &db,
            &[crate::persistence::route_hold::HeldRoute {
                id: "r_9".into(),
                members: vec!["a1".into(), "a2".into()],
                representative: "a2".into(),
                chosen: true,
            }],
        )
        .unwrap();

        let payload = collect_record_payload(&db).unwrap();

        let ground = payload
            .entries
            .iter()
            .find(|entry| entry.table == "route_names")
            .and_then(|entry| entry.ground.as_ref())
            .expect("the name carries a ground");
        assert_eq!(ground.rep_activity_id.as_deref(), Some("a2"));
        assert_eq!(
            ground.activity_ids.as_deref(),
            Some(&["a1".to_string(), "a2".to_string()][..])
        );
    }

    #[test]
    fn test_record_backup_carries_every_table_declared_record_and_nothing_library_local() {
        use super::RESTORE_REWRITES;
        use crate::persistence::tables::{TableClass, class_of, declared_tables, tables_of};

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("manifest.db");
        drop(super::PersistentEngine::new(path.to_str().unwrap()).unwrap());
        let db = Connection::open(&path).unwrap();
        db.execute_batch("PRAGMA foreign_keys = OFF").unwrap();
        let mixed: Vec<&str> = declared_tables()
            .iter()
            .filter(|t| t.record_part.is_some())
            .map(|t| t.name)
            .collect();
        let held: Vec<&str> = declared_tables()
            .iter()
            .filter(|t| {
                (t.class != TableClass::Meta && t.class != TableClass::Device)
                    || t.record_part.is_some()
            })
            .map(|t| t.name)
            .collect();
        // A table the declaration calls record has to take its row. Any other
        // takes one where its own constraints allow, so a writer that read it
        // would be seen carrying it.
        for table in &held {
            let record = class_of(table) == Some(TableClass::Record) || mixed.contains(table);
            if let Err(e) = placeholder_row(&db, table)
                && record
            {
                panic!("placeholder row in {table}: {e}");
            }
        }

        let payload = collect_record_payload(&db).unwrap();
        let carried: std::collections::BTreeSet<&str> = payload
            .entries
            .iter()
            .map(|row| row.table.as_str())
            .filter(|table| *table != "settings")
            .collect();
        // A mirror table the scope declaration puts with the metadata is the
        // athlete's own record of what intervals.icu holds for them.
        let metadata_mirrors = tables_of(TableClass::Mirror).filter(|table| {
            crate::persistence::tables::record_rows_of(
                crate::persistence::tables::BackupScope::Metadata,
            )
            .iter()
            .any(|(name, _)| name == table)
        });
        let declared: std::collections::BTreeSet<&str> = tables_of(TableClass::Record)
            .filter(|table| {
                !super::CARRIED_IN_GROUNDS
                    .iter()
                    .any(|(name, _)| name == table)
            })
            .chain(mixed)
            .chain(metadata_mirrors)
            .collect();

        assert_eq!(
            carried, declared,
            "the tables a backup carries are the ones the declaration calls record, and the mirror tables it scopes to the metadata"
        );
        assert!(!carried.contains("identity_state"));
        for (table, column, _) in RESTORE_REWRITES {
            let present: i64 = db
                .query_row(
                    "SELECT COUNT(*) FROM pragma_table_info(?1) WHERE name = ?2",
                    [table, column],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(
                present, 1,
                "{table}.{column} is declared as rewritten by a restore but is not a column"
            );
        }
    }

    #[test]
    fn test_record_backup_carries_forced_matches_grounded_on_their_section() {
        let db = fixture();
        db.execute_batch(
            "CREATE TABLE section_forced_matches (section_id TEXT, activity_id TEXT, forced_at INTEGER);
             INSERT INTO section_forced_matches VALUES ('old-section', 'attached-ride', 1700000000);",
        )
        .unwrap();
        let payload = collect_record_payload(&db).unwrap();
        let forced = payload
            .entries
            .iter()
            .find(|r| r.table == "section_forced_matches")
            .expect("the force-match record is in the backup");
        assert_eq!(
            forced.values.get("activity_id").and_then(|v| v.as_str()),
            Some("attached-ride")
        );
        assert_eq!(
            forced.values.get("forced_at").and_then(|v| v.as_i64()),
            Some(1_700_000_000)
        );
        let ground = forced
            .ground
            .as_ref()
            .expect("a ground to re-key the section");
        assert_eq!(ground.rep_activity_id.as_deref(), Some("ride-1"));
        assert_eq!(ground.rep_start_index, Some(10));
        assert_eq!(ground.rep_end_index, Some(40));
    }

    #[test]
    fn test_record_backup_leaves_out_forced_matches_of_a_removed_section() {
        let db = fixture();
        db.execute_batch(
            "CREATE TABLE section_forced_matches (section_id TEXT, activity_id TEXT, forced_at INTEGER);
             INSERT INTO section_forced_matches VALUES ('removed-section', 'attached-ride', 1700000000);",
        )
        .unwrap();
        let payload = collect_record_payload(&db).unwrap();
        assert!(
            payload
                .entries
                .iter()
                .all(|r| r.table != "section_forced_matches")
        );
    }

    #[test]
    fn test_record_backup_grounds_an_exclusion_on_its_section() {
        let db = fixture();
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS section_activities (section_id TEXT, activity_id TEXT, start_index INTEGER, end_index INTEGER, excluded INTEGER DEFAULT 0);
             INSERT INTO section_activities VALUES ('old-section', 'attached-ride', 12, 30, 1);",
        )
        .unwrap();
        let payload = collect_record_payload(&db).unwrap();
        let exclusion = payload
            .entries
            .iter()
            .find(|r| r.table == "section_activities")
            .expect("the exclusion is in the backup");
        let ground = exclusion
            .ground
            .as_ref()
            .expect("a ground to find the section again");
        assert_eq!(ground.rep_activity_id.as_deref(), Some("ride-1"));
        assert_eq!(ground.rep_start_index, Some(10));
        assert_eq!(ground.rep_end_index, Some(40));
    }

    #[test]
    fn test_record_backup_carries_the_laps_an_excluded_activity_had() {
        let db = fixture();
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS section_activities (section_id TEXT, activity_id TEXT, start_index INTEGER, end_index INTEGER, excluded INTEGER DEFAULT 0);
             INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
                 VALUES ('old-section', 'attached-ride', 12, 30, 1);
             INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
                 VALUES ('old-section', 'attached-ride', 40, 60, 0);
             INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
                 VALUES ('old-section', 'attached-ride', 70, 90, 1);",
        )
        .unwrap();
        let payload = collect_record_payload(&db).unwrap();
        let exclusions: Vec<_> = payload
            .entries
            .iter()
            .filter(|r| r.table == "section_activities")
            .collect();
        assert_eq!(exclusions.len(), 2, "one row per excluded lap");
        for exclusion in exclusions {
            assert_eq!(
                exclusion.values["laps_excluded"],
                serde_json::json!([12, 70])
            );
            assert_eq!(exclusion.values["laps_included"], serde_json::json!([40]));
        }
    }

    /// A stored ride of sport Ride starting at `start`, held by the given
    /// `(kind, account, reference)` holders in that order.
    fn stored_ride(
        engine: &crate::persistence::PersistentEngine,
        key: &str,
        start: i64,
        holders: &[(SourceKind, &str, &str)],
    ) {
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
                rusqlite::params![key, start, r#"{"type":"Ride"}"#],
            )
            .unwrap();
        for (index, (kind, account, upstream)) in holders.iter().enumerate() {
            crate::persistence::ride_sources::record(
                &engine.db,
                key,
                *kind,
                account,
                upstream,
                10 + index as i64,
            )
            .unwrap();
        }
    }

    /// Scenario: a recording uploaded to intervals.icu and a ride under a key
    /// another source minted, both linked, are named by a record row.
    ///
    /// Expected behaviour: `upstream_ids` carries each link as its holder
    /// names it, and nothing for a key that is its own id.
    #[test]
    fn upstream_ids_carry_each_link_the_holder_names() {
        let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        for (key, upstream) in [("local-x", "i903"), ("xq-1", "i905"), ("i9", "i9")] {
            stored_ride(
                &engine,
                key,
                1_773_480_000,
                &[(SourceKind::Intervals, "a", upstream)],
            );
            engine
                .db
                .execute(
                    "INSERT INTO activity_labels (activity_id, label, label_key, added_at)
                     VALUES (?1, 'Commute', 'commute', 1)",
                    [key],
                )
                .unwrap();
        }

        let payload = collect_record_payload(&engine.db).unwrap();

        assert_eq!(
            payload.upstream_ids.into_iter().collect::<Vec<_>>(),
            vec![
                ("local-x".to_string(), "i903".to_string()),
                ("xq-1".to_string(), "i905".to_string()),
            ]
        );
    }

    /// Scenario: a ride linked first under `i100`, which intervals.icu then
    /// deleted, and later under `i200`.
    ///
    /// Expected behaviour: the backup names `i200`, so a restore never asks
    /// for the deleted id.
    #[test]
    fn upstream_ids_name_the_live_link_not_the_departed_one() {
        let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        stored_ride(
            &engine,
            "local-x",
            1_773_480_000,
            &[
                (SourceKind::Intervals, "a", "i100"),
                (SourceKind::Intervals, "a", "i200"),
            ],
        );
        engine
            .db
            .execute(
                "INSERT INTO activity_labels (activity_id, label, label_key, added_at)
                 VALUES ('local-x', 'Commute', 'commute', 1)",
                [],
            )
            .unwrap();
        crate::persistence::ride_sources::depart(&engine.db, SourceKind::Intervals, "a", "i100", 50)
            .unwrap();

        let payload = collect_record_payload(&engine.db).unwrap();

        assert_eq!(
            payload.upstream_ids.into_iter().collect::<Vec<_>>(),
            vec![("local-x".to_string(), "i200".to_string())]
        );
    }

    #[test]
    fn a_real_value_comes_back_bit_for_bit_through_a_record_zip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("record.zip");
        let weight = f64::from_bits(0x406a_f5dc_8b63_cbd8);
        let threshold = f64::from_bits(0x4090_d323_d70a_3d70);
        let row = |table: &str, column: &str, value: f64| super::RecordRow {
            table: table.to_string(),
            values: serde_json::Map::from_iter([
                ("id".to_string(), serde_json::Value::from("row-1")),
                (column.to_string(), serde_json::Value::from(value)),
            ]),
            ground: None,
        };
        let payload = super::RecordPayload {
            version: super::RECORD_VERSION,
            athlete_id: None,
            entries: vec![
                row("strength_session_sets", "weight_kg", weight),
                row("athlete_thresholds", "value", threshold),
            ],
            upstream_ids: Default::default(),
            merged_rides: Default::default(),
            rides: Default::default(),
            written_at: None,
            left_out: Vec::new(),
            shown_sections: None,
            library_rows: Vec::new(),
            backup_scopes: Vec::new(),
            device_name: None,
            install_id: None,
        };
        write_record_zip(&payload, path.to_str().unwrap()).unwrap();
        let read = read_record_zip(path.to_str().unwrap()).unwrap();
        let bits = |index: usize, column: &str| {
            read.entries[index].values[column]
                .as_f64()
                .unwrap()
                .to_bits()
        };
        assert_eq!(bits(0, "weight_kg"), weight.to_bits());
        assert_eq!(bits(1, "value"), threshold.to_bits());
    }

    #[test]
    fn test_record_zip_is_deflated_and_replaces_only_after_complete_write() {
        let db = fixture();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("record.zip");
        std::fs::write(&path, b"prior").unwrap();
        let payload = collect_record_payload(&db).unwrap();
        write_record_zip(&payload, path.to_str().unwrap()).unwrap();
        let read = read_record_zip(path.to_str().unwrap()).unwrap();
        assert_eq!(read.entries.len(), payload.entries.len());
        let file = std::fs::File::open(&path).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        assert_eq!(zip.len(), 1);
        let entry = zip.by_name("record.json").unwrap();
        assert_eq!(entry.compression(), zip::CompressionMethod::Deflated);
    }

    fn seed_heart_rate(db: &Connection, session: &str, from: i64, readings: i64) {
        db.execute(
            "INSERT OR IGNORE INTO strength_sessions (id, kind, created_at)
             VALUES (?1, 'finished', 1)",
            [session],
        )
        .unwrap();
        db.execute_batch("BEGIN").unwrap();
        let mut insert = db
            .prepare(
                "INSERT INTO strength_session_heart_rate (session_id, at, bpm)
                 VALUES (?1, ?2, ?3)",
            )
            .unwrap();
        for at in from..from + readings {
            insert
                .execute(rusqlite::params![session, at, 90 + at % 80])
                .unwrap();
        }
        drop(insert);
        db.execute_batch("COMMIT").unwrap();
    }

    fn heart_rate_count(db: &Connection) -> i64 {
        db.query_row(
            "SELECT COUNT(*) FROM strength_session_heart_rate",
            [],
            |r| r.get(0),
        )
        .unwrap()
    }

    /// Scenario: a year of strap heart rate, one reading a second, is in the
    /// library when the record backup is written and read back.
    ///
    /// Expected behaviour: the readings travel as one row per session, the
    /// zip reads back inside the restore limit, and a restore places every
    /// reading.
    #[test]
    fn test_record_zip_carries_half_a_million_heart_rate_readings_and_restores_them() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.db");
        drop(super::PersistentEngine::new(source.to_str().unwrap()).unwrap());
        let db = Connection::open(&source).unwrap();
        seed_heart_rate(&db, "morning", 1_700_000_000, 300_000);
        seed_heart_rate(&db, "evening", 1_800_000_000, 200_000);

        let payload = collect_record_payload(&db).unwrap();
        let carried = payload
            .entries
            .iter()
            .filter(|row| row.table == "strength_session_heart_rate")
            .count();
        assert_eq!(carried, 2, "one packed row per session");

        let zip = dir.path().join("record.zip");
        write_record_zip(&payload, zip.to_str().unwrap()).unwrap();
        let read = read_record_zip(zip.to_str().unwrap()).unwrap();

        let target = dir.path().join("target.db");
        let mut engine = super::PersistentEngine::new(target.to_str().unwrap()).unwrap();
        engine.restore_record_payload(read).unwrap();
        let restored = Connection::open(&target).unwrap();
        assert_eq!(heart_rate_count(&restored), 500_000);
        let (at, bpm): (i64, i64) = restored
            .query_row(
                "SELECT at, bpm FROM strength_session_heart_rate
                 WHERE session_id = 'evening' ORDER BY at DESC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(
            (at, bpm),
            (1_800_000_000 + 199_999, 90 + (1_800_000_000 + 199_999) % 80)
        );
    }

    /// Scenario: a record written before readings were packed holds one row
    /// per reading.
    ///
    /// Expected behaviour: a restore still places each of them.
    #[test]
    fn test_restore_places_heart_rate_written_one_row_per_reading() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("target.db");
        let mut engine = super::PersistentEngine::new(target.to_str().unwrap()).unwrap();
        let row = |table: &str, values: serde_json::Value| super::RecordRow {
            table: table.to_string(),
            values: values.as_object().unwrap().clone(),
            ground: None,
        };
        let mut entries = vec![row(
            "strength_sessions",
            serde_json::json!({"id": "old", "kind": "finished", "created_at": 1}),
        )];
        for at in 100..110 {
            entries.push(row(
                "strength_session_heart_rate",
                serde_json::json!({"session_id": "old", "at": at, "bpm": 120}),
            ));
        }
        let payload = super::RecordPayload {
            version: super::RECORD_VERSION,
            athlete_id: None,
            entries,
            upstream_ids: Default::default(),
            merged_rides: Default::default(),
            rides: Default::default(),
            written_at: None,
            left_out: Vec::new(),
            shown_sections: None,
            library_rows: Vec::new(),
            backup_scopes: Vec::new(),
            device_name: None,
            install_id: None,
        };
        engine.restore_record_payload(payload).unwrap();
        let restored = Connection::open(&target).unwrap();
        assert_eq!(heart_rate_count(&restored), 10);
    }

    /// Scenario: a payload larger than a restore will read is written.
    ///
    /// Expected behaviour: the writer refuses it and leaves the destination
    /// as it was, rather than write a backup that verifies and cannot restore.
    #[test]
    fn test_record_zip_that_cannot_be_read_back_is_refused_by_the_writer() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("record.zip");
        std::fs::write(&path, b"prior").unwrap();
        let mut values = serde_json::Map::new();
        values.insert(
            "text".to_string(),
            serde_json::Value::String("a".repeat(super::RECORD_JSON_LIMIT as usize)),
        );
        let payload = super::RecordPayload {
            version: super::RECORD_VERSION,
            athlete_id: None,
            entries: vec![super::RecordRow {
                table: "settings".to_string(),
                values,
                ground: None,
            }],
            upstream_ids: Default::default(),
            merged_rides: Default::default(),
            rides: Default::default(),
            written_at: None,
            left_out: Vec::new(),
            shown_sections: None,
            library_rows: Vec::new(),
            backup_scopes: Vec::new(),
            device_name: None,
            install_id: None,
        };
        assert!(write_record_zip(&payload, path.to_str().unwrap()).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"prior");
        assert_eq!(files_in(dir.path()), vec!["record.zip".to_string()]);
    }

    /// Write a record zip whose one entry inflates to `len` spaces.
    fn spaces_zip(path: &std::path::Path, len: u64) {
        use std::io::Write;
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("record.json", options).unwrap();
        let chunk = vec![b' '; 1 << 20];
        let mut left = len;
        while left > 0 {
            let n = left.min(chunk.len() as u64) as usize;
            zip.write_all(&chunk[..n]).unwrap();
            left -= n as u64;
        }
        zip.finish().unwrap();
    }

    /// Overwrite the declared uncompressed size in the local and central headers.
    fn declare_size(path: &std::path::Path, size: u32) {
        let mut bytes = std::fs::read(path).unwrap();
        let find = |bytes: &[u8], signature: [u8; 4]| {
            bytes.windows(4).rposition(|w| w == signature).unwrap()
        };
        let local = find(&bytes, [0x50, 0x4b, 0x03, 0x04]);
        bytes[local + 22..local + 26].copy_from_slice(&size.to_le_bytes());
        let central = find(&bytes, [0x50, 0x4b, 0x01, 0x02]);
        bytes[central + 24..central + 28].copy_from_slice(&size.to_le_bytes());
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn test_record_zip_inflating_past_the_limit_is_refused_by_its_declared_size() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("record.zip");
        spaces_zip(&path, RECORD_JSON_LIMIT + 1);
        assert!(std::fs::metadata(&path).unwrap().len() < RECORD_JSON_LIMIT / 100);
        let err = read_record_zip(path.to_str().unwrap()).err().unwrap();
        assert!(err.contains("size limit"), "{err}");
    }

    #[test]
    fn test_record_zip_understating_its_size_is_refused_once_reading_passes_its_declared_size() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("record.zip");
        spaces_zip(&path, RECORD_JSON_LIMIT + 1);
        declare_size(&path, 16);
        let file = std::fs::File::open(&path).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        assert_eq!(zip.by_name("record.json").unwrap().size(), 16);
        let err = read_record_zip(path.to_str().unwrap()).err().unwrap();
        assert!(err.contains("declared uncompressed size"), "{err}");
    }

    /// Scenario: a record zip's one entry is a symbolic link named
    /// `record.json` whose target is a valid record outside the archive.
    ///
    /// Expected behaviour: the restore reads the entry's own bytes, never the
    /// file the link points at, refuses it, and leaves the target directory
    /// as it was.
    #[test]
    fn test_record_zip_whose_entry_is_a_symlink_out_of_the_archive_is_refused() {
        let db = fixture();
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let target = outside.path().join("record.json");
        let payload = collect_record_payload(&db).unwrap();
        let valid = serde_json::to_vec(&payload).unwrap();
        std::fs::write(&target, &valid).unwrap();

        let path = dir.path().join("record.zip");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        zip.add_symlink(
            "record.json",
            target.to_str().unwrap(),
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        zip.finish().unwrap();

        assert!(read_record_zip(path.to_str().unwrap()).is_err());
        let left: Vec<_> = std::fs::read_dir(outside.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(left, vec![std::ffi::OsString::from("record.json")]);
        assert_eq!(std::fs::read(&target).unwrap(), valid);
        let beside: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(beside, vec![std::ffi::OsString::from("record.zip")]);
    }

    /// Scenario: a pinned version whose line belongs to no activity.
    /// Expected behaviour: the backup carries the stored bytes, no JSON points,
    /// and the reader gets the same line back from them.
    #[test]
    fn test_record_backup_carries_an_orphan_line_encoded() {
        let db = fixture();
        let line: Vec<crate::GpsPoint> = (0..6)
            .map(|i| crate::GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect();
        db.execute(
            "INSERT INTO section_geometry VALUES ('orphan-section', 3, NULL, NULL, NULL, 6, ?1)",
            [super::codec::encode_polyline(&line)],
        )
        .unwrap();
        db.execute(
            "INSERT INTO section_pins VALUES ('orphan-section', 3, '2026-01-02')",
            [],
        )
        .unwrap();

        let payload = collect_record_payload(&db).unwrap();
        let ground = payload
            .entries
            .iter()
            .find(|r| {
                r.table == "section_pins"
                    && super::string(&r.values, "section_id") == Some("orphan-section")
            })
            .and_then(|r| r.ground.as_ref())
            .expect("the pin carries a ground");

        assert!(ground.polyline_json.is_none());
        assert!(ground.polyline_encoded.is_some());
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(ground.polyline_encoded.as_deref().unwrap())
            .unwrap();
        assert_eq!(
            super::codec::decode_polyline(&bytes).map(|p| p.len()),
            Some(line.len())
        );
    }

    #[test]
    fn test_record_backup_carries_dormant_rows_after_partial_restore() {
        let db = fixture();
        let dormant = serde_json::json!([{
            "table": "section_pins",
            "values": {"section_id": "dormant-section", "version": 2},
            "ground": {
                "rep_activity_id": "old-ride",
                "rep_start_index": 5,
                "rep_end_index": 20,
                "point_count": 90,
                "polyline_json": null
            }
        }]);
        db.execute(
            "UPDATE settings SET value = ?1 WHERE key = '__record_restore_pending'",
            [dormant.to_string()],
        )
        .unwrap();
        let payload = collect_record_payload(&db).unwrap();
        let pending = payload
            .entries
            .iter()
            .find(|row| {
                row.values
                    .get("section_id")
                    .and_then(|value| value.as_str())
                    == Some("dormant-section")
            })
            .expect("dormant pin must survive another backup");
        assert_eq!(
            pending.ground.as_ref().unwrap().rep_activity_id.as_deref(),
            Some("old-ride")
        );
        assert!(
            !payload.entries.iter().any(|row| row
                .values
                .get("key")
                .and_then(|value| value.as_str())
                == Some("__record_restore_pending"))
        );
    }

    /// The library's pin row as a backup reads it, so a paused import can name
    /// the same row and the merge can be seen to keep it once.
    fn library_pin(db: &Connection) -> serde_json::Value {
        let payload = collect_record_payload(db).unwrap();
        let pin = payload
            .entries
            .iter()
            .find(|row| row.table == "section_pins")
            .unwrap();
        serde_json::to_value(pin).unwrap()
    }

    fn pause_import(db: &Connection, athlete_id: Option<&str>, entries: serde_json::Value) {
        let paused = serde_json::json!({
            "version": 1,
            "athlete_id": athlete_id,
            "entries": entries,
        });
        db.execute(
            "INSERT INTO settings VALUES ('__record_import_paused', ?1, '1')",
            [paused.to_string()],
        )
        .unwrap();
    }

    fn rows_naming<'a>(
        payload: &'a super::RecordPayload,
        table: &str,
        id: &str,
    ) -> Vec<&'a super::RecordRow> {
        payload
            .entries
            .iter()
            .filter(|row| {
                row.table == table
                    && ["id", "section_id"]
                        .iter()
                        .any(|key| row.values.get(*key).and_then(|v| v.as_str()) == Some(id))
            })
            .collect()
    }

    #[test]
    fn test_record_backup_carries_a_paused_import_with_nothing_placed() {
        let db = fixture();
        let pin = library_pin(&db);
        pause_import(
            &db,
            Some("athlete-1"),
            serde_json::json!([
                {
                    "table": "sections",
                    "values": {"id": "hand-cut-climb", "section_type": "custom", "name": "Quarry climb"},
                    "ground": null
                },
                {
                    "table": "section_intents",
                    "values": {"id": "intent-climb", "section_id": "hand-cut-climb"},
                    "ground": null
                },
                {
                    "table": "identity_state",
                    "values": {"key": "registry"},
                    "ground": null
                },
                pin,
            ]),
        );

        let payload = collect_record_payload(&db).unwrap();

        assert_eq!(rows_naming(&payload, "sections", "hand-cut-climb").len(), 1);
        assert_eq!(
            rows_naming(&payload, "section_intents", "intent-climb").len(),
            1
        );
        assert_eq!(
            rows_naming(&payload, "section_pins", "old-section").len(),
            1
        );
        assert!(
            !payload
                .entries
                .iter()
                .any(|row| row.table == "identity_state")
        );
        assert!(!payload.entries.iter().any(|row| {
            row.values.get("key").and_then(|value| value.as_str()) == Some("__record_import_paused")
        }));
        assert_eq!(payload.athlete_id.as_deref(), Some("athlete-1"));
    }

    #[test]
    fn test_record_backup_takes_the_paused_import_athlete_when_the_library_has_none() {
        let db = fixture();
        db.execute("DELETE FROM settings WHERE key = '__athlete_id'", [])
            .unwrap();
        pause_import(&db, Some("athlete-7"), serde_json::json!([]));

        let payload = collect_record_payload(&db).unwrap();

        assert_eq!(payload.athlete_id.as_deref(), Some("athlete-7"));
    }

    #[test]
    fn test_record_backup_rejects_an_unreadable_paused_import() {
        let db = fixture();
        db.execute(
            "INSERT INTO settings VALUES ('__record_import_paused', 'broken', '1')",
            [],
        )
        .unwrap();
        assert!(
            collect_record_payload(&db)
                .unwrap_err()
                .contains("Unreadable paused import")
        );
    }

    #[test]
    fn test_record_backup_rejects_unreadable_dormant_rows() {
        let db = fixture();
        db.execute(
            "UPDATE settings SET value = ?1 WHERE key = '__record_restore_pending'",
            ["broken"],
        )
        .unwrap();
        assert!(
            collect_record_payload(&db)
                .unwrap_err()
                .contains("Unreadable pending record")
        );
    }
}
