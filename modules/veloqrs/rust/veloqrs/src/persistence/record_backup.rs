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
/// state, reference and link of its ride's intervals.icu upload travel, as
/// `state`, `upstream_ref` and `engine_reconciled`. The state tells a restore whether the ride
/// still owes its upload. A manual entry's body is read from its file into
/// `manual_body`, since the file does not travel.
const RECORD_COLUMNS: &[(&str, &str)] = &[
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
    let mut statement = db
        .prepare(&format!(
            "SELECT rep_activity_id, rep_start_index, rep_end_index, point_count, blob, {reversed},
                 {milestone}
         FROM section_geometry WHERE section_id = ?1 AND (?2 IS NULL OR version = ?2)
         ORDER BY version DESC LIMIT 1"
        ))
        .map_err(|e| e.to_string())?;
    statement
        .query_row((section_id, version), |row| {
            let blob: Vec<u8> = row.get(4)?;
            let polyline_json = if blob.is_empty() {
                None
            } else {
                codec::decode_polyline(&blob).and_then(|points| serde_json::to_string(&points).ok())
            };
            Ok(RecordGround {
                rep_activity_id: row.get(0)?,
                rep_start_index: row.get(1)?,
                rep_end_index: row.get(2)?,
                rep_reversed: row.get(5)?,
                point_count: row.get(3)?,
                polyline_json,
                activity_ids: None,
                milestone: row.get(6)?,
            })
        })
        .optional()
        .map_err(|e| e.to_string())
}

fn section_ground(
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
                    activity_ids: None,
                    milestone: None,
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
            activity_ids: None,
            milestone: None,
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
        "section_forced_matches" => {
            string(values, "section_id").map_or(Ok(None), |id| section_ground(db, id, None))
        }
        "route_names" | "route_numbers" | "activity_matches" | "route_groups" => {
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
            Ok(group.map(|(rep_activity_id, members)| RecordGround {
                rep_activity_id: Some(rep_activity_id),
                rep_start_index: None,
                rep_end_index: None,
                rep_reversed: false,
                point_count: None,
                polyline_json: None,
                activity_ids: Some(members),
                milestone: None,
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
    ("heatmap_hidden_activities", "1 = 1"),
    ("activity_edits", "1 = 1"),
    // In the order the athlete added them, which a restore keeps.
    ("activity_labels", "1 = 1 ORDER BY added_at, rowid"),
    // In the athlete's order, which a restore places them in.
    ("saved_views", "1 = 1 ORDER BY position, id"),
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
    ("strength_session_heart_rate", "1 = 1"),
    // Keyed on the ride key and the set's order in its file.
    ("exercise_set_corrections", "1 = 1"),
    // Before the recordings, so a manual recording is placed beside its values.
    ("manual_entries", "1 = 1"),
    ("recordings", "1 = 1"),
    ("section_activities", "excluded != 0"),
    ("activity_matches", "excluded != 0"),
    // After the sections, so a restore has recreated a hand-cut before
    // its number looks for it. The numbers of retired sections and routes
    // travel too, so a restore keeps them off new ground. A number a restore holds for
    // ground this library lacks rides in the waiting records instead.
    ("section_numbers", "section_id NOT LIKE 'restored:%'"),
    ("route_numbers", "route_id NOT LIKE 'restored:%'"),
];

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

/// The internal settings a record backup carries: the athlete's choices that
/// happen to sit behind the `__` prefix. Every other `__` key is this
/// library's own state, so neither a backup writes it nor a restore places
/// it.
const RECORD_INTERNAL_SETTINGS: &[&str] = &[
    "__match_min_match_pct",
    "__match_endpoint_threshold",
    "__section_proximity_threshold",
    "__section_min_length",
    "__section_min_activities",
    "__section_config_json",
    "__detection_enabled",
    super::settings_keys::EXPORT_HOME_CHOSEN,
    "__export_privacy_radius_m",
    "__auto_backup_enabled",
    // intervals.icu's fitness and fatigue days, which no device computation
    // can derive and which set each day's constants for the fitness series.
    super::settings::settings_keys::FITNESS_MODEL_EVENTS,
    // An absent key reads as on, so a restore that dropped a switch the
    // athlete turned off would write the library to that destination again.
    "__backup_icloud_enabled",
    "__backup_folder_off",
    // Only a backup made before the dated table carries it, and a restore moves
    // its figures into that table.
    super::settings_keys::THRESHOLD_OVERRIDES,
    // The athlete's connector order and the connector wellness comes from
    // alone: what each wellness day shows.
    super::wellness_order::ORDER_KEY,
    super::wellness_order::EXCLUSIVE_KEY,
];

/// The export privacy home. The coordinates say where the athlete lives, and
/// a record can be read by other apps, a computer or a cloud account, so no
/// record of any scope carries them. A record carries the marker that a home
/// was chosen instead, and the restore asks the athlete to set it again.
pub(crate) const EXPORT_HOME: &[&str] = &[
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
    let before = entries.len();
    entries.retain(|row| !names_setting(row, EXPORT_HOME));
    let chosen = also
        || entries.len() != before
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
    super::settings_keys::HEALTH_CONNECT_SYNC_STATE,
    // The Garmin connector's choices belong to this device with its key.
    "veloq-garmin-feed",
    "veloq-garmin-upload",
];

/// Whether a settings row under `key` belongs in a record backup. The writer
/// and the restore both ask this, so a file the writer never produced cannot
/// place a key the writer would have left out.
pub(crate) fn is_record_setting(key: &str) -> bool {
    // What the Garmin pull has fetched is the originals on this device, and a
    // remembered check describes a file the swap kept on it.
    if DEVICE_SETTINGS.contains(&key)
        || crate::net::garmin::pull::SETTING_KEYS.contains(&key)
        || crate::net::garmin_auto_swap::SETTING_KEYS.contains(&key)
        || key.starts_with(crate::net::garmin_swap::CHECK_KEY_PREFIX)
    {
        return false;
    }
    !key.starts_with("__")
        || key.starts_with(super::activities::ACTIVITY_WINDOW_KEY_PREFIX)
        || RECORD_INTERNAL_SETTINGS.contains(&key)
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

/// The upload id of every key minted here that the entries name, a recording
/// or an import. A key never uploaded has none and is left out.
fn upstream_ids(
    db: &Connection,
    entries: &[RecordRow],
) -> Result<BTreeMap<String, String>, String> {
    let mut keys = BTreeSet::new();
    for row in entries {
        let mut value = serde_json::to_value(row).map_err(|e| e.to_string())?;
        super::record_restore::for_each_activity_key(&mut value, &mut |key| {
            if super::origin::origin_of(key).minted_here() {
                keys.insert(key.clone());
            }
        });
    }
    let mut upstream = BTreeMap::new();
    if !table_exists(db, "ride_sources").map_err(|e| e.to_string())? {
        return Ok(upstream);
    }
    for key in keys {
        if let Some(id) = super::ride_sources::intervals_ref_of(db, &key) {
            upstream.insert(key, id);
        }
    }
    Ok(upstream)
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
            // A force-match whose section is gone has nothing to re-key it
            // on, so a restore could never place it.
            if table == "section_forced_matches" && row.ground.is_none() {
                continue;
            }
            if matches!(table, "section_numbers" | "section_forced_matches") {
                carry_section_type(db, &mut row)?;
            }
            if matches!(table, "section_history" | "section_numbers") {
                mark_departed(db, &mut row)?;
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
    let home_held = EXPORT_HOME
        .iter()
        .any(|key| setting(db, key).ok().flatten().is_some());
    if scope.is_none_or(|scope| scope == BackupScope::Metadata) {
        home_as_marker(&mut entries, home_held);
    }
    let left_out = leave_out(&mut entries, to);
    let upstream_ids = upstream_ids(db, &entries)?;
    let rides = ride_refs(db, &entries)?;
    Ok(RecordPayload {
        version: RECORD_VERSION,
        athlete_id,
        entries,
        upstream_ids,
        rides,
        written_at: Some(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)),
        left_out,
        shown_sections: super::sections::shown_sections_for_backup(db),
        library_rows: Vec::new(),
    })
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

/// A writer that stops at the size a restore will read, so a record the
/// restore would refuse is refused when it is written.
struct BoundedWriter<W> {
    inner: W,
    written: u64,
}

impl<W: std::io::Write> std::io::Write for BoundedWriter<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let next = self.written + buf.len() as u64;
        if next > RECORD_JSON_LIMIT {
            self.written = next;
            return Err(std::io::Error::other("record over the size limit"));
        }
        let n = self.inner.write(buf)?;
        self.written += n as u64;
        Ok(n)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

/// Write `payload` into `writer` as the record zip: one deflated `record.json`.
fn write_record_zip_into<W: std::io::Write + Seek>(
    payload: &RecordPayload,
    writer: W,
) -> Result<W, String> {
    let mut zip = zip::ZipWriter::new(writer);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(6));
    zip.start_file("record.json", options)
        .map_err(|e| e.to_string())?;
    let mut bounded = BoundedWriter {
        inner: &mut zip,
        written: 0,
    };
    serde_json::to_writer(&mut bounded, payload).map_err(|e| {
        if bounded.written > RECORD_JSON_LIMIT {
            format!("Record backup is over the {RECORD_JSON_LIMIT} byte size limit")
        } else {
            e.to_string()
        }
    })?;
    zip.finish().map_err(|e| e.to_string())
}

/// The record zip of `payload`, in memory.
pub(crate) fn record_zip_bytes(payload: &RecordPayload) -> Result<Vec<u8>, String> {
    write_record_zip_into(payload, std::io::Cursor::new(Vec::new()))
        .map(std::io::Cursor::into_inner)
}

/// Write one deflated JSON entry beside `path`, ready to replace it.
fn stage_record_zip(
    payload: &RecordPayload,
    path: &str,
) -> Result<tempfile::NamedTempFile, String> {
    let mut temporary = record_temporary(Path::new(path))?;
    write_record_zip_into(payload, temporary.as_file_mut())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    Ok(temporary)
}

/// Write one deflated JSON entry, replacing the destination after completion.
pub(crate) fn write_record_zip(payload: &RecordPayload, path: &str) -> Result<(), String> {
    stage_record_zip(payload, path)?
        .persist(path)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Whether the athlete stopped the run, as the error that ends it.
fn stop_if_cancelled(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        return Err(super::export::JOB_CANCELLED.to_string());
    }
    Ok(())
}

/// A staged record zip sealed as a record container, in memory.
fn seal_record_zip(
    plain: &tempfile::NamedTempFile,
    sealing: &super::seal::Sealing,
    rng: &mut dyn super::seal::Randomness,
) -> Result<Vec<u8>, String> {
    let plaintext = std::fs::read(plain.path()).map_err(|e| e.to_string())?;
    super::seal::seal(&plaintext, super::seal::Kind::Record, sealing, rng)
        .map_err(|e| e.to_string())
}

/// The sealed container of a staged record zip, in a file beside its
/// destination, ready to replace it.
fn stage_sealed_record(
    plain: &tempfile::NamedTempFile,
    sealing: &super::seal::Sealing,
    sealed_path: &Path,
) -> Result<tempfile::NamedTempFile, String> {
    let sealed = seal_record_zip(plain, sealing, &mut super::seal::OsRandom)?;
    let mut temporary = record_temporary(sealed_path)?;
    std::io::Write::write_all(temporary.as_file_mut(), &sealed).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    Ok(temporary)
}

/// The record `payload` as the sealed container a record backup writes, built
/// in `scratch` and returned as bytes. The plain zip it is sealed from is
/// removed with the scratch directory.
///
/// # Errors
///
/// Fails when the record cannot be written or sealed.
pub(crate) fn sealed_record_bytes(
    payload: &RecordPayload,
    sealing: &super::seal::Sealing,
    rng: &mut dyn super::seal::Randomness,
    scratch: &Path,
) -> Result<Vec<u8>, String> {
    let staged = stage_record_zip(payload, &scratch.join("record.zip").to_string_lossy())?;
    seal_record_zip(&staged, sealing, rng)
}

/// Publish under the engine lock so a wipe either removes or refuses the file.
/// A stop that lands while the lock is awaited drops the temporary unrenamed,
/// so the destination keeps whatever it held before.
///
/// With `seal`, the record goes out as a sealed container under the
/// destination's `.sealed` name and the plain zip of that name is removed once
/// the sealed file is in place, so no plain copy of a sealed library is left
/// beside it.
fn write_record_zip_for(
    install: u64,
    payload: &RecordPayload,
    path: &str,
    cancel: &AtomicBool,
    seal: Option<&super::seal::Sealing>,
) -> Result<(), String> {
    let staged = stage_record_zip(payload, path)?;
    let Some(sealing) = seal else {
        return publish_record(install, cancel, || {
            staged.persist(path).map(|_| ()).map_err(|e| e.to_string())
        });
    };
    let sealed_path = PathBuf::from(record_output_path(path, true));
    let sealed = stage_sealed_record(&staged, sealing, &sealed_path)?;
    let plaintext = std::fs::read(staged.path()).map_err(|e| e.to_string())?;
    check_sealed_record(sealed.path(), &plaintext, sealing)?;
    drop(staged);
    publish_record(install, cancel, || {
        sealed.persist(&sealed_path).map_err(|e| e.to_string())?;
        if sealed_path != Path::new(path) {
            match std::fs::remove_file(path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        Ok(())
    })
}

/// What a run answers when the sealed record it wrote does not open again.
pub(crate) const SEALED_DID_NOT_OPEN: &str =
    "The sealed backup did not open again, so the previous backup was kept";

/// Read the staged sealed file back from disk and open it with the data key.
/// It replaces the previous backup only when it opens to the same record under
/// the same key id and wraps, so a backup that does not open never overwrites
/// one that does.
fn check_sealed_record(
    path: &Path,
    plaintext: &[u8],
    sealing: &super::seal::Sealing,
) -> Result<(), String> {
    let refused = || SEALED_DID_NOT_OPEN.to_string();
    let bytes = std::fs::read(path).map_err(|_| refused())?;
    let opened = super::seal::open_with_dek(&bytes, sealing.dek.clone()).map_err(|_| refused())?;
    let same = opened.plaintext == plaintext
        && opened.sealing.key_id == sealing.key_id
        && opened.sealing.wraps == sealing.wraps;
    if same { Ok(()) } else { Err(refused()) }
}

fn publish_record(
    install: u64,
    cancel: &AtomicBool,
    publish: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    super::with_persistent_engine_for(install, |_| {
        stop_if_cancelled(cancel)?;
        publish()
    })
    .unwrap_or_else(|| Err("The library changed while the backup was written".to_string()))
}

/// Read a plain record zip and reject versions this build cannot restore.
#[cfg(test)]
pub(crate) fn read_record_zip(path: &str) -> Result<RecordPayload, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    read_record_archive(zip::ZipArchive::new(file).map_err(|e| e.to_string())?, true)
}

/// A record read from a file, and whether the file was a sealed container.
#[derive(Debug)]
pub(crate) struct OpenedRecord {
    pub payload: RecordPayload,
    pub sealed: bool,
    /// The data key and wraps of a sealed file, which also opens the ride packs
    /// sealed beside it. `None` for a plain zip.
    pub sealing: Option<super::seal::Sealing>,
}

/// Read a record file of either kind. The first bytes decide, never the name:
/// `VQSEALED` is a sealed container, which opens with `secret`, and anything
/// else is the plain zip, which restores without one.
///
/// A secret is tried as given and then as a recovery key, which the athlete
/// types back with the spacing and case they wrote it down in.
pub(crate) fn read_record_file(path: &str, secret: Option<&[u8]>) -> Result<OpenedRecord, String> {
    read_record_file_by(path, |bytes| {
        match secret.filter(|secret| !secret.is_empty()) {
            Some(secret) => open_with_typed_secret(bytes, secret).map_err(seal_refusal),
            None => Err(SEALED_NEEDS_SECRET.to_string()),
        }
    })
}

fn open_with_typed_secret(
    bytes: &[u8],
    secret: &[u8],
) -> Result<super::seal::Opened, super::seal::SealError> {
    match super::seal::open(bytes, secret) {
        Err(super::seal::SealError::WrongSecret) => {
            let Ok(text) = std::str::from_utf8(secret) else {
                return Err(super::seal::SealError::WrongSecret);
            };
            if super::seal::normalise_recovery_key(text).as_bytes() == secret {
                return Err(super::seal::SealError::WrongSecret);
            }
            super::seal::open_with_recovery_key(bytes, text)
        }
        other => other,
    }
}

/// The same read for a restore that holds the platform key and no typed
/// secret. A plain zip reads without it, and a sealed file with no platform
/// wrap the key opens is refused as a wrong secret.
pub(crate) fn read_record_file_with_platform_key(
    path: &str,
    key: &super::seal::PlatformKey,
) -> Result<OpenedRecord, String> {
    read_record_file_by(path, |bytes| {
        super::seal::open_with_platform_key(bytes, key).map_err(seal_refusal)
    })
}

/// The id of the data key a sealed file is sealed under, read from its header,
/// or `None` for a file that is not sealed. A file that is a zip holding a
/// sealed record, as an encrypted export does, is read at that record.
pub(crate) fn sealed_key_id(path: &str) -> Result<Option<[u8; 8]>, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.by_ref()
        .take(RECORD_SEALED_LIMIT)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if !bytes.starts_with(super::seal::MAGIC) {
        if super::archive_import::archive_form(Path::new(path))
            != super::archive_import::ArchiveForm::Encrypted
        {
            return Ok(None);
        }
        file.rewind().map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        bytes = super::archive_import::sealed_record_object(&mut archive, RECORD_SEALED_LIMIT)?;
    }
    super::seal::key_id(&bytes)
        .map(Some)
        .map_err(|e| e.to_string())
}

fn seal_refusal(error: super::seal::SealError) -> String {
    match error {
        super::seal::SealError::WrongSecret => SEALED_WRONG_SECRET.to_string(),
        other => other.to_string(),
    }
}

fn read_record_file_by(
    path: &str,
    open: impl FnOnce(&[u8]) -> Result<super::seal::Opened, String>,
) -> Result<OpenedRecord, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut magic = [0u8; 8];
    let is_sealed = file.read_exact(&mut magic).is_ok() && &magic == super::seal::MAGIC;
    file.rewind().map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    if is_sealed {
        file.take(RECORD_SEALED_LIMIT)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
    } else {
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        match super::archive_import::form_of_archive(&mut archive) {
            super::archive_import::ArchiveForm::Encrypted => {
                bytes =
                    super::archive_import::sealed_record_object(&mut archive, RECORD_SEALED_LIMIT)?;
            }
            form => {
                // A library export holds the record beside its rides; any
                // other zip is the record alone.
                let alone = form != super::archive_import::ArchiveForm::Decrypted;
                return read_record_archive(archive, alone).map(|payload| OpenedRecord {
                    payload,
                    sealed: false,
                    sealing: None,
                });
            }
        }
    }
    let opened = open(&bytes)?;
    if opened.kind != super::seal::Kind::Record {
        return Err("This sealed file is not a record backup".to_string());
    }
    let inner =
        zip::ZipArchive::new(std::io::Cursor::new(opened.plaintext)).map_err(|e| e.to_string())?;
    read_record_archive(inner, true).map(|payload| OpenedRecord {
        payload,
        sealed: true,
        sealing: Some(opened.sealing),
    })
}

/// The record in `archive`. `alone` demands it be the archive's only entry,
/// which a record backup is and a library export is not.
pub(crate) fn read_record_archive<R: Read + Seek>(
    mut archive: zip::ZipArchive<R>,
    alone: bool,
) -> Result<RecordPayload, String> {
    if alone && archive.len() != 1 {
        return Err("Record backup must contain one entry".to_string());
    }
    let entry = archive.by_name("record.json").map_err(|e| e.to_string())?;
    let too_large = || format!("Record backup is over the {RECORD_JSON_LIMIT} byte size limit");
    if entry.size() > RECORD_JSON_LIMIT {
        return Err(too_large());
    }
    // The declared size is the archive's own claim, so the read is bounded too.
    let mut json = Vec::new();
    entry
        .take(RECORD_JSON_LIMIT + 1)
        .read_to_end(&mut json)
        .map_err(|e| e.to_string())?;
    if json.len() as u64 > RECORD_JSON_LIMIT {
        return Err(too_large());
    }
    let payload: RecordPayload = serde_json::from_slice(&json).map_err(|e| e.to_string())?;
    check_record_version(payload.version)?;
    Ok(payload)
}

/// Refuse a record format this build cannot restore, whichever path the
/// payload arrived by.
pub(crate) fn check_record_version(version: u32) -> Result<(), String> {
    if version > RECORD_VERSION {
        return Err(format!(
            "Record backup version {version} is newer than supported version {RECORD_VERSION}"
        ));
    }
    if version != RECORD_VERSION {
        return Err(format!("Unsupported record backup version {version}"));
    }
    Ok(())
}

/// Export a live database without exposing its mirror tables, refusing the
/// final rename once `install` is no longer the open library.
fn write_record_from_database(
    install: u64,
    source_path: &str,
    dest_path: &str,
    scope: RecordScope,
    cancel: &AtomicBool,
    seal: Option<&super::seal::Sealing>,
) -> Result<(), String> {
    stop_if_cancelled(cancel)?;
    let payload = {
        // Taken before the connection opens so it drops after it closes: the
        // read is one snapshot, and the suspension waits for it to end.
        let _read = super::suspension::begin_read()
            .ok_or_else(|| "The backup was refused while the engine is suspended".to_string())?;
        let db = Connection::open_with_flags(source_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
        db.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| e.to_string())?;
        db.execute_batch("BEGIN DEFERRED")
            .map_err(|e| e.to_string())?;
        let payload = collect_record_payload_for(&db, scope)?;
        db.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        payload
    };
    stop_if_cancelled(cancel)?;
    write_record_zip_for(install, &payload, dest_path, cancel, seal)
}

/// Migrate an older SQLite backup in a temporary copy, then export its record.
pub(crate) fn convert_legacy_database(source_path: &str, dest_path: &str) -> Result<(), String> {
    let directory = conversion_directory(Path::new(dest_path))?;
    let copy_path = directory.path().join("import.db");
    let source = Connection::open_with_flags(source_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    let mut copy = Connection::open(&copy_path).map_err(|e| e.to_string())?;
    let backup = rusqlite::backup::Backup::new(&source, &mut copy).map_err(|e| e.to_string())?;
    backup
        .run_to_completion(100, std::time::Duration::from_millis(10), None)
        .map_err(|e| e.to_string())?;
    drop(backup);
    drop(copy);
    let engine = PersistentEngine::new(copy_path.to_str().ok_or("Invalid temporary path")?)
        .map_err(|e| e.to_string())?;
    let payload = collect_record_payload(&engine.db)?;
    write_record_zip(&payload, dest_path)
}

impl PersistentEngine {
    /// Export the record on a worker thread, independent of the JS thread.
    ///
    /// `install` is the library the backup was asked of, and the zip is only
    /// put in place while it is still the one open.
    ///
    /// `scope` is where the zip is going, which decides what it leaves out.
    ///
    /// `cancel` is the run's own latch. Set, the worker stops at its next stage
    /// and the destination is left as it was.
    pub fn record_backup_background(
        &self,
        dest_path: &str,
        scope: RecordScope,
        install: u64,
        cancel: Arc<AtomicBool>,
        seal: Option<super::seal::Sealing>,
    ) -> super::BackupHandle {
        let source_path = self.db_path.clone();
        let dest_path = dest_path.to_string();
        let (tx, rx) = std::sync::mpsc::channel();
        crate::threads::spawn_named("veloq-record", move || {
            let result = write_record_from_database(
                install,
                &source_path,
                &dest_path,
                scope,
                &cancel,
                seal.as_ref(),
            );
            let _ = tx.send(result);
        });
        super::BackupHandle { receiver: rx }
    }

    /// The record a whole backup of this library carries, as the JSON a
    /// restore reads. Test-only, behind `synthetic`.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn record_backup_json(&self) -> Result<String, String> {
        serde_json::to_string(&collect_record_payload(&self.db)?).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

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

    /// The keys that say how far this install has read the phone's health
    /// store, as the app writes them.
    const HEALTH_READ_CURSORS: [&str; 3] = [
        "apple_health.anchor",
        "apple_health.wellness_read_from",
        "health_connect_sync_state",
    ];

    /// Scenario: the athlete has read Apple Health and Health Connect on this
    /// phone, turned on the Apple Health wellness read, then backs up.
    /// Expected behaviour: the record carries the athlete's wellness choice
    /// and none of the cursors, which name this install's place in the
    /// phone's health store.
    #[test]
    fn the_health_read_cursors_stay_on_the_device() {
        let from = crate::persistence::PersistentEngine::in_memory().unwrap();
        for key in HEALTH_READ_CURSORS {
            from.set_setting(key, "cursor").unwrap();
        }
        from.set_setting("apple_health.wellness_enabled", "true")
            .unwrap();

        let payload = collect_record_payload(&from.db).unwrap();
        let carried: Vec<String> = payload
            .entries
            .iter()
            .filter(|row| row.table == "settings")
            .filter_map(|row| row.values.get("key").and_then(serde_json::Value::as_str))
            .filter(|key| key.starts_with("apple_health.") || key.starts_with("health_connect"))
            .map(str::to_string)
            .collect();
        assert_eq!(carried, ["apple_health.wellness_enabled"]);
    }

    /// Scenario: a record an earlier build wrote carries the health read
    /// cursors of another phone, and is restored onto a new install.
    /// Expected behaviour: the cursors are not placed, so the new install reads
    /// the health store from its own start, and the wellness choice is placed.
    #[test]
    fn a_restore_places_no_health_read_cursor() {
        let from = crate::persistence::PersistentEngine::in_memory().unwrap();
        let mut payload = collect_record_payload(&from.db).unwrap();
        let settings = HEALTH_READ_CURSORS
            .into_iter()
            .map(|key| (key, "cursor"))
            .chain([("apple_health.wellness_enabled", "true")]);
        for (key, value) in settings {
            let mut values = serde_json::Map::new();
            values.insert("key".into(), key.into());
            values.insert("value".into(), value.into());
            payload.entries.push(super::RecordRow {
                table: "settings".into(),
                values,
                ground: None,
            });
        }

        let mut to = crate::persistence::PersistentEngine::in_memory().unwrap();
        to.restore_record_json(&serde_json::to_string(&payload).unwrap())
            .unwrap();
        for key in HEALTH_READ_CURSORS {
            assert_eq!(to.get_setting(key).unwrap(), None, "{key} was placed");
        }
        assert_eq!(
            to.get_setting("apple_health.wellness_enabled").unwrap(),
            Some("true".to_string())
        );
    }

    /// Scenario: the athlete swapped Garmin's file into a ride on this phone,
    /// which keeps a check of it.
    /// Expected behaviour: the check names a file this device kept, so no
    /// record carries it.
    #[test]
    fn a_remembered_garmin_check_stays_on_the_device() {
        assert!(!super::is_record_setting("garmin_check.a1"));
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
            None,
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
            None,
        )
        .unwrap();

        assert_eq!(
            files_in(documents.path()),
            vec!["veloq-decisions.zip".to_string()]
        );
        read_record_zip(destination.to_str().unwrap()).unwrap();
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
        let mut plain = super::record_temporary(&destination).unwrap();
        std::io::Write::write_all(plain.as_file_mut(), b"record bytes").unwrap();
        let sealing = sealing_for_tests();

        let staged = super::stage_sealed_record(&plain, &sealing, &destination).unwrap();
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

        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            plain.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            None,
        )
        .unwrap();
        let sealing = sealing_for_tests();
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            sealed_request.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            Some(&sealing),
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
            Some(&sealing),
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
            Some(&sealing),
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
            Some(&sealing_for_tests()),
        )
        .unwrap();
        let bare_written = super::record_output_path(bare.to_str().unwrap(), true);
        let refused = super::read_record_file_with_platform_key(&bare_written, &key).unwrap_err();
        assert_eq!(refused, super::SEALED_WRONG_SECRET);

        let plain = documents.path().join("plain.zip");
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            plain.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            None,
        )
        .unwrap();
        let old = super::read_record_file_with_platform_key(plain.to_str().unwrap(), &key).unwrap();
        assert!(!old.sealed);
    }

    /// Scenario: a restore on a new phone holds no platform key, and the
    /// athlete types the recovery key as they wrote it down, in lower case
    /// with spaces and hyphens.
    /// Expected behaviour: the typed key opens the record to the same payload
    /// the secret does, and another key is refused as a wrong secret.
    #[test]
    fn a_sealed_record_opens_with_its_recovery_key_as_typed() {
        use crate::persistence::seal::{OsRandom, rewrap_recovery_key};
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-source.db");
        let source = library.path().join("record-source.db");
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let never = std::sync::atomic::AtomicBool::new(false);
        let recovery = "ABCDEFGHJKMNPQRSTVWXYZ2345";
        let sealing = rewrap_recovery_key(&sealing_for_tests(), recovery, &mut OsRandom).unwrap();
        let requested = documents.path().join("recovery.zip");
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            requested.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            Some(&sealing),
        )
        .unwrap();
        let written = super::record_output_path(requested.to_str().unwrap(), true);

        let typed = "abcd efgh-jkmn pqrs tvwx yz23 45";
        let by_recovery = super::read_record_file(&written, Some(typed.as_bytes())).unwrap();
        let by_secret = super::read_record_file(&written, Some(b"correct horse")).unwrap();
        assert!(by_recovery.sealed);
        assert_eq!(
            serde_json::to_value(&by_recovery.payload.entries).unwrap(),
            serde_json::to_value(&by_secret.payload.entries).unwrap()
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
            Some(&sealing),
        )
        .unwrap();
        let written = super::record_output_path(requested.to_str().unwrap(), true);
        assert_eq!(
            super::sealed_key_id(&written).unwrap(),
            Some(sealing.key_id)
        );

        let plain = documents.path().join("plain.zip");
        super::write_record_from_database(
            install,
            source.to_str().unwrap(),
            plain.to_str().unwrap(),
            super::RecordScope::Whole,
            &never,
            None,
        )
        .unwrap();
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
            Some(&sealing),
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
            Some(&sealing),
        );
        assert!(outcome.is_err());
        assert_eq!(files_in(documents.path()), vec!["veloq-decisions.zip"]);
        assert_eq!(std::fs::read(&requested).unwrap(), b"earlier");
    }

    fn settings_in(path: &std::path::Path) -> std::collections::BTreeMap<String, String> {
        read_record_zip(path.to_str().unwrap())
            .unwrap()
            .entries
            .into_iter()
            .filter(|row| row.table == "settings")
            .filter_map(|row| {
                Some((
                    super::string(&row.values, "key")?.to_string(),
                    super::string(&row.values, "value")?.to_string(),
                ))
            })
            .collect()
    }

    /// Scenario: the athlete has set a home for export privacy, and the record
    /// is written once whole, as an export, and once as an automatic backup.
    ///
    /// Expected behaviour: the automatic copy holds no home coordinates and
    /// names them as left out, the whole one holds them, and both keep the
    /// radius.
    #[test]
    fn test_no_record_scope_carries_the_export_home_only_the_marker() {
        use crate::persistence::settings_keys::{
            EXPORT_HOME_LAT, EXPORT_HOME_LNG, EXPORT_PRIVACY_RADIUS_M,
        };
        let _guard = crate::test_globals::serial_global_state();
        let library = crate::test_globals::init_global_engine("record-home.db");
        let source = library.path().join("record-home.db");
        Connection::open(&source)
            .unwrap()
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, '46.2044'), (?2, '6.1432'), (?3, '250')",
                [EXPORT_HOME_LAT, EXPORT_HOME_LNG, EXPORT_PRIVACY_RADIUS_M],
            )
            .unwrap();
        let install = crate::persistence::engine_install();
        let documents = tempfile::tempdir().unwrap();
        let write = |name: &str, scope: super::RecordScope| {
            let destination = documents.path().join(name);
            super::write_record_from_database(
                install,
                source.to_str().unwrap(),
                destination.to_str().unwrap(),
                scope,
                &std::sync::atomic::AtomicBool::new(false),
                None,
            )
            .unwrap();
            destination
        };

        let whole = write("whole.zip", super::RecordScope::Whole);
        let automatic = write("automatic.zip", super::RecordScope::Automatic);

        for file in [&whole, &automatic] {
            let settings = settings_in(file);
            assert!(!settings.contains_key(EXPORT_HOME_LAT));
            assert!(!settings.contains_key(EXPORT_HOME_LNG));
            assert_eq!(
                settings.get(EXPORT_PRIVACY_RADIUS_M).map(String::as_str),
                Some("250")
            );
            assert_eq!(
                settings
                    .get(crate::persistence::settings_keys::EXPORT_HOME_CHOSEN)
                    .map(String::as_str),
                Some("1")
            );
            let raw = std::fs::read(file).unwrap();
            let mut archive = zip::ZipArchive::new(std::io::Cursor::new(raw)).unwrap();
            let mut json = String::new();
            std::io::Read::read_to_string(&mut archive.by_name("record.json").unwrap(), &mut json)
                .unwrap();
            assert!(
                !json.contains("46.2044") && !json.contains("6.1432"),
                "no record names a home coordinate anywhere"
            );
            assert!(
                read_record_zip(file.to_str().unwrap())
                    .unwrap()
                    .left_out
                    .is_empty()
            );
        }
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
                    None,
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
                "SELECT polyline_blob, polyline_json FROM section_intents WHERE id = 'ri_hidden'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(codec::deserialize_points(&blob).unwrap(), quantised);
        assert_eq!(json, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_record_backup_carries_the_automatic_backup_switch() {
        let payload = collect_record_payload(&fixture()).unwrap();
        assert!(payload.entries.iter().any(|r| {
            r.values.get("key").and_then(|v| v.as_str()) == Some("__auto_backup_enabled")
                && r.values.get("value").and_then(|v| v.as_str()) == Some("1")
        }));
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_record_backup_omits_the_section_health_check_stamp() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("stamp.db");
        drop(super::PersistentEngine::new(path.to_str().unwrap()).unwrap());
        let db = Connection::open(&path).unwrap();
        db.execute(
            "INSERT INTO settings (key, value) VALUES (?1, '1'), ('unit_system', 'metric')",
            [crate::persistence::settings_keys::SECTION_HEALTH_CHECK_DONE],
        )
        .unwrap();

        let payload = collect_record_payload(&db).unwrap();
        let keys: Vec<String> = payload
            .entries
            .iter()
            .filter(|row| row.table == "settings")
            .filter_map(|row| super::string(&row.values, "key").map(str::to_string))
            .collect();

        assert!(keys.contains(&"unit_system".to_string()));
        assert!(
            !keys.contains(
                &crate::persistence::settings_keys::SECTION_HEALTH_CHECK_DONE.to_string()
            ),
            "a restored library must start with the health check unspent: {keys:?}"
        );
    }

    /// Scenario: a library has synced and shown its prompts, and holds an
    /// athlete's preference beside that state.
    ///
    /// Expected behaviour: the preference travels, and the sync's own record
    /// of this library, the server's counts and this install's prompt state
    /// stay behind, so an import never states a sync the library did not run.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_record_backup_leaves_this_library_sync_and_prompt_state_behind() {
        use crate::net::sync::{ACTIVITY_YEAR_COUNTS_KEY, OLDEST_ACTIVITY_DATE_KEY};
        use crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("synced.db");
        drop(super::PersistentEngine::new(path.to_str().unwrap()).unwrap());
        let db = Connection::open(&path).unwrap();
        let local = [
            SYNC_LAST_SUCCESS_AT,
            OLDEST_ACTIVITY_DATE_KEY,
            ACTIVITY_YEAR_COUNTS_KEY,
            "veloq-terrain-override-cleanup-done",
            "veloq-whats-new-seen",
            "veloq-support-store",
            "veloq-usage",
        ];
        for key in local.iter().chain(&["veloq-device-unit-system"]) {
            db.execute(
                "INSERT INTO settings (key, value) VALUES (?1, 'stored')",
                [key],
            )
            .unwrap();
        }

        let payload = collect_record_payload(&db).unwrap();
        let keys: Vec<String> = payload
            .entries
            .iter()
            .filter(|row| row.table == "settings")
            .filter_map(|row| super::string(&row.values, "key").map(str::to_string))
            .collect();

        assert!(keys.contains(&"veloq-device-unit-system".to_string()));
        for key in local {
            assert!(
                !keys.contains(&key.to_string()),
                "{key} travelled: {keys:?}"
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

    /// A stored ride of sport Ride starting at `start`, held by the given
    /// `(kind, account, reference)` holders in that order.
    fn stored_ride(
        engine: &crate::persistence::PersistentEngine,
        key: &str,
        start: i64,
        holders: &[(&str, &str, &str)],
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
                kind,
                account,
                upstream,
                10 + index as i64,
            )
            .unwrap();
        }
    }

    fn holder(
        kind: &str,
        account: &str,
        upstream: &str,
    ) -> crate::persistence::ride_door::HolderRef {
        crate::persistence::ride_door::HolderRef {
            kind: kind.to_string(),
            account_ref: account.to_string(),
            upstream_ref: upstream.to_string(),
        }
    }

    /// Scenario: a ride synced from intervals.icu also holds a file and a
    /// health record, and carries a label.
    ///
    /// Expected behaviour: the record names the ride by its three holders
    /// with their accounts, its start and its sport, and not by the device
    /// serial of its file.
    #[test]
    fn a_ride_the_record_names_carries_its_holders_start_and_sport() {
        let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        stored_ride(
            &engine,
            "i5001",
            1_773_479_000,
            &[
                ("intervals", "athlete-a", "i5001"),
                ("file", "", "digest-1"),
                ("health", "store-1", "session-9"),
            ],
        );
        crate::persistence::ride_identity::record(
            &engine.db,
            "i5001",
            &crate::persistence::ride_identity::RideIdentity {
                device_serial: Some(777),
                created_unix: Some(1_773_479_100),
                start_local: 1_773_479_000,
                start_utc: Some(1_773_475_400),
                sport: "Ride".to_string(),
            },
        )
        .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_labels (activity_id, label, label_key, added_at)
                 VALUES ('i5001', 'Commute', 'commute', 1)",
                [],
            )
            .unwrap();
        let payload = collect_record_payload(&engine.db).unwrap();
        let reference = payload.rides.get("i5001").expect("the ride has an entry");
        assert_eq!(
            reference.holders,
            vec![
                holder("intervals", "athlete-a", "i5001"),
                holder("file", "", "digest-1"),
                holder("health", "store-1", "session-9"),
            ]
        );
        assert_eq!(reference.start_local, Some(1_773_479_000));
        assert_eq!(reference.start_utc, Some(1_773_475_400));
        assert_eq!(reference.sport.as_deref(), Some("Ride"));
        assert_eq!(reference.device_serial, None);
        assert_eq!(reference.created_unix, None);
        assert!(!serde_json::to_string(&payload).unwrap().contains("777"));
    }

    /// Scenario: rides named only inside a ledger row's details and as a
    /// route's member.
    ///
    /// Expected behaviour: each has an entry, a section id has none.
    #[test]
    fn a_ride_named_only_in_ledger_details_or_a_route_member_has_an_entry() {
        let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        stored_ride(
            &engine,
            "i6001",
            1_773_480_000,
            &[("intervals", "a", "i6001")],
        );
        stored_ride(
            &engine,
            "i6002",
            1_773_490_000,
            &[("intervals", "a", "i6002")],
        );
        stored_ride(
            &engine,
            "i6003",
            1_773_500_000,
            &[("intervals", "a", "i6003")],
        );
        engine
            .db
            .execute(
                "INSERT INTO section_history (section_id, kind, details)
                 VALUES ('sec-1', 'formed', '{\"activity_ids\":[\"i6001\"]}')",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO route_groups
                    (id, representative_id, activity_ids, sport_type, representative_chosen)
                 VALUES ('route-1', 'i6002', '[\"i6002\",\"i6003\"]', 'Ride', 1)",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO route_names (route_id, custom_name) VALUES ('route-1', 'Lake loop')",
                [],
            )
            .unwrap();
        let payload = collect_record_payload(&engine.db).unwrap();
        for key in ["i6001", "i6002", "i6003"] {
            assert!(payload.rides.contains_key(key), "{key} has an entry");
        }
        assert!(!payload.rides.contains_key("sec-1"));
        assert!(!payload.rides.contains_key("route-1"));
    }

    /// Scenario: an unuploaded phone recording with an edit, and a Garmin
    /// original with a label.
    ///
    /// Expected behaviour: the phone ride's entry holds its phone holder, the
    /// Garmin ride's its Garmin id; a holder the source stopped serving still
    /// travels.
    #[test]
    fn a_phone_recording_and_a_garmin_original_name_their_holders() {
        let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        stored_ride(
            &engine,
            "phone-1",
            1_773_510_000,
            &[("phone", "", "device-a")],
        );
        stored_ride(
            &engine,
            "garmin-424242",
            1_773_520_000,
            &[("garmin", "g-1", "424242")],
        );
        crate::persistence::ride_sources::depart(&engine.db, "garmin", "g-1", "424242", 99)
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE activity_edits SET name = 'Hill reps', edited_at = 5 WHERE activity_id = 'phone-1'",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT OR IGNORE INTO activity_edits (activity_id, name, edited_at)
                 VALUES ('phone-1', 'Hill reps', 5)",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_labels (activity_id, label, label_key, added_at)
                 VALUES ('garmin-424242', 'Race', 'race', 1)",
                [],
            )
            .unwrap();
        let payload = collect_record_payload(&engine.db).unwrap();
        assert_eq!(
            payload.rides["phone-1"].holders,
            vec![holder("phone", "", "device-a")]
        );
        assert_eq!(
            payload.rides["garmin-424242"].holders,
            vec![holder("garmin", "g-1", "424242")]
        );
    }

    /// Scenario: a record from before rides were carried, and a library with
    /// no ride tables.
    ///
    /// Expected behaviour: the old record parses with no entries and the
    /// field is left out of what the writer emits when empty.
    #[test]
    fn a_record_without_rides_parses_and_writes_none() {
        let old = serde_json::json!({"version": 1, "entries": []});
        let parsed: super::RecordPayload = serde_json::from_value(old).unwrap();
        assert!(parsed.rides.is_empty());
        let payload = collect_record_payload(&fixture()).unwrap();
        assert!(payload.rides.is_empty());
        assert!(
            !serde_json::to_string(&payload)
                .unwrap()
                .contains("\"rides\"")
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
            rides: Default::default(),
            written_at: None,
            left_out: Vec::new(),
            shown_sections: None,
            library_rows: Vec::new(),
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
            rides: Default::default(),
            written_at: None,
            left_out: Vec::new(),
            shown_sections: None,
            library_rows: Vec::new(),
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
            rides: Default::default(),
            written_at: None,
            left_out: Vec::new(),
            shown_sections: None,
            library_rows: Vec::new(),
        };
        assert!(write_record_zip(&payload, path.to_str().unwrap()).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"prior");
        assert_eq!(files_in(dir.path()), vec!["record.zip".to_string()]);
    }

    /// Scenario: a record zip comes back through the platform's restore, which
    /// rewrites the file's modification time to a date in January 1970.
    ///
    /// Expected behaviour: the zip still says when it was written, from its
    /// own content, and a zip written before it carried that reads as unknown.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_record_zip_carries_the_time_it_was_written_past_a_lost_file_time() {
        let db = fixture();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("record.zip");
        let before = chrono::Utc::now();
        let payload = collect_record_payload(&db).unwrap();
        write_record_zip(&payload, path.to_str().unwrap()).unwrap();
        let after = chrono::Utc::now();
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_790_856))
            .unwrap();

        let read = read_record_zip(path.to_str().unwrap()).unwrap();
        let written_at = read.written_at.expect("the zip names no time of writing");
        let written_at = chrono::DateTime::parse_from_rfc3339(&written_at)
            .unwrap()
            .with_timezone(&chrono::Utc);
        let second = chrono::Duration::seconds(1);
        assert!(
            written_at >= before - second && written_at <= after + second,
            "written at {written_at}, between {before} and {after}"
        );

        let older: super::RecordPayload =
            serde_json::from_str(r#"{"version":1,"athlete_id":"athlete-1","entries":[]}"#).unwrap();
        assert_eq!(older.written_at, None);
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_record_zip_at_exactly_the_limit_is_read_past_the_size_check() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("record.zip");
        spaces_zip(&path, RECORD_JSON_LIMIT);
        let err = read_record_zip(path.to_str().unwrap()).err().unwrap();
        assert!(!err.contains("size limit"), "{err}");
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
