//! The library export, in two forms the athlete chooses between.
//!
//! **Decrypted** is one zip that opens with any unzip tool: the athlete's
//! record, the library's own tables and every ride, each ride as a FIT file
//! other software opens.
//!
//! ```text
//! library.json              format, schema version, options, rides: [{key, source, start, kinds, extraSources?, originalLost?}]
//! record.json               the record payload, as a record backup writes it
//! tables/<name>.jsonl       a library-wide mirror table, one JSON row a line
//! tables/<name>.bin         the blob columns of that table, each row naming its offset and length
//! plan/plan.csv            the plan as a spreadsheet, notes and received entries in
//! plan/plan.ics            the plan as a calendar file, which holds no entry on any day of a week
//! plan/workouts/<id>.fit   each of the plan's strength workouts as a FIT workout file
//! rides/<key>/streams.bin   the ride's decoded rows, as `seal::ride_bytes` packs them
//! rides/<key>/activity.fit  a FIT file built from the rows, for every ride whose rows hold samples; for a lift the phone and a watch both recorded, the watch's file with the phone's sets
//! rides/<key>/tables/<name>.jsonl  a ride-keyed mirror table the rows do not carry (swim lengths, pool length, strength sets, cached stream pulls), the rows of that ride, with a `.bin` beside it for blob columns
//! rides/<key>/original.<ext>  the ride's kept file, when one is held, named by its format (fit, gpx, tcx, or health as `original.health.json`)
//! rides/<key>/original-<n>.<ext>  each file held beside the original because each holds something the other lacks, numbered from 1, named as the original is
//! ```
//!
//! Which table goes where is read from `tables.rs`, never listed here: record
//! tables and the record part of mixed tables travel in `record.json`, a
//! mirror table with no `activity_id` gets a table file, and a mirror table
//! keyed by a ride travels in that ride's rows, or under that ride as a table
//! file when `PACKED_RIDE_TABLES` does not name it. Every derived, identity, meta
//! and device table is left out, so the private key and the pinned devices of
//! the link are never in the file. The index is the last entry written, so it
//! lists what the archive holds.
//!
//! A ride's rows entry is already deflated, so it is stored as it is. A kept
//! original or file held as a deflate stream has its entry copied across as
//! that stream. One held as columns is deflated once for its entry.
//!
//! **Encrypted** is one zip of stored entries holding exactly the objects a
//! backup carrier holds, written by the writers a carrier's objects come from:
//! the sealed record of the metadata, one sealed pack per month of rides, the
//! sealed activity object, the sealed manifest and the sealed wellness object. Nothing plain is in it, and it has no `library.json`: a reader
//! tells the two forms apart by the listing, never by the file's name. It
//! needs the backup key, and without one it is refused before anything is
//! written. It reads and writes no backup state, so it works on a library that
//! has never backed up and leaves a carrier's staging as it was.

use std::collections::BTreeMap;
use std::io::Cursor;

use rusqlite::Connection;
use rusqlite::types::ValueRef;
use serde_json::{Map, Value, json};

use crate::persistence::SourceKind;
use crate::persistence::export::{BulkExportProgress, held_read};
use crate::persistence::originals::{
    StoredOriginal, extra_files_by_source_of, extra_stored_originals_of, original_format_of,
    stored_original_of,
};
use crate::persistence::record_backup::{
    RecordScope, collect_record_payload, collect_record_payload_for, sealed_record_bytes,
};
use crate::persistence::ride_sources::{Holder, holders_by_ride, label_of};
use crate::persistence::schema::SUPPORTED_SCHEMA_VERSION;
use crate::persistence::seal::pack::{EntryKind, wellness_name};
use crate::persistence::seal::pack_run::{RideWindow, seal_objects};
use crate::persistence::seal::ride_bytes::{
    PACKED_RIDE_TABLES, activity_recording_of, exported_rows,
};
use crate::persistence::seal::wellness::{wellness_rows, write_wellness};
use crate::persistence::seal::{OsRandom, Sealing};
use crate::persistence::sql::{column_names, has_column, table_exists};
use crate::persistence::tables::{TableClass, declared_tables};
use crate::sport::{UNKNOWN, sport_family};

/// The version of the archive layout this build writes.
pub const LIBRARY_EXPORT_FORMAT: u32 = 1;

const ROWS_ENTRY: &str = "streams.bin";
/// The entry name a kept original is written under, from the kind that owns its
/// format. `None` for a format no kind holds, which is then not written.
fn original_entry(format: &str) -> Option<String> {
    EntryKind::original_of_format(format).map(EntryKind::file_name)
}

/// The entry name of the `n`th file held beside a ride's original, from 1, from
/// the kind that owns its format. `None` for a format no kind holds.
fn extra_original_entry(n: usize, format: &str) -> Option<String> {
    let n = u16::try_from(n).ok()?;
    EntryKind::extra_of_format(format, n).map(EntryKind::file_name)
}
const FIT_ENTRY: &str = "activity.fit";

/// The name of the sealed record in an encrypted export. A reader tells it from
/// the packs by the container's kind, not by this name.
pub const SEALED_RECORD_ENTRY: &str = "veloq-record.sealed";

/// Which of the two archives an export writes.
///
/// The wire carries the variant's position, so the order here is the contract:
/// append, never reorder. The discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum LibraryExportForm {
    /// The sealed objects a backup carrier holds, which need the backup key.
    Encrypted = 1,
    /// Open files: the record as JSON and each ride as a FIT file.
    Decrypted = 2,
    /// A zip of one GPX file a ride that has a track, shortened by the export
    /// privacy trim as a single share is.
    Gpx = 3,
    /// A zip of one FIT file a ride that has samples, shortened by the same trim.
    Fit = 4,
    /// One CSV: a row an activity, the stored summary figures in base units.
    Table = 5,
}

/// The file name an export is given, from a stamp of the athlete's local time.
/// The name says which form it holds; the archive's listing is what decides.
#[must_use]
#[cfg(test)]
pub fn library_export_file_name(form: LibraryExportForm, stamp: &str) -> String {
    match form {
        LibraryExportForm::Encrypted => format!("veloq-export-{stamp}.sealed.zip"),
        LibraryExportForm::Decrypted => format!("veloq-export-{stamp}.zip"),
        LibraryExportForm::Gpx => format!("veloq-export-{stamp}.gpx.zip"),
        LibraryExportForm::Fit => format!("veloq-export-{stamp}.fit.zip"),
        LibraryExportForm::Table => format!("veloq-activities-{stamp}.csv"),
    }
}

/// What the export carries.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct LibraryExportOptions {
    /// Keep the rides that start at this Unix time, in seconds, or later. The record and
    /// the library tables are written whole whatever this says.
    pub since: Option<f64>,
    /// Keep the rides that start at this Unix time, in seconds, or earlier; the same
    /// bound as `since` on the other side, so a period that ended before today stops there.
    pub until: Option<f64>,
    /// Which archive to write.
    pub form: LibraryExportForm,
}

/// The columns a ride query selects to know its sport: the type the stored body
/// names, else the sport its track was filed under. It needs `activity_bodies b`
/// and a `LEFT JOIN activities a ON a.id = b.activity_id`.
pub(crate) const RIDE_SPORT_SQL: &str = "CASE WHEN json_valid(b.raw)
        THEN COALESCE(json_extract(b.raw, '$.type'), a.sport_type)
        ELSE a.sport_type END";

/// The most activity keys one export names, so a longer list is refused rather
/// than held. It is above the largest library measured.
pub const MAX_NARROWING_KEYS: usize = 5000;

/// Which rides an export keeps beyond its time window: the ones in the named
/// sport families and the ones with the named keys. An empty list narrows
/// nothing; both lists together keep the rides in both. The record and the
/// library tables are written whole whatever these say.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RideNarrowing {
    /// Sport family names, as `sport::FAMILIES` names them.
    pub sports: Vec<String>,
    /// Activity keys.
    pub keys: Vec<String>,
}

impl RideNarrowing {
    /// Whether a ride with this key and sport is kept. A ride whose sport is
    /// not known falls in the family a sport no family lists falls in.
    pub(crate) fn keeps(&self, key: &str, sport: Option<&str>) -> bool {
        (self.keys.is_empty() || self.keys.iter().any(|k| k == key))
            && (self.sports.is_empty()
                || self
                    .sports
                    .iter()
                    .any(|family| family == sport_family(sport.unwrap_or(UNKNOWN))))
    }

    /// Refuses a list the export cannot take, naming the bound or the family.
    ///
    /// # Errors
    ///
    /// Fails when more than [`MAX_NARROWING_KEYS`] keys are named or a sport
    /// is not a family name.
    pub fn check(&self) -> Result<(), String> {
        if self.keys.len() > MAX_NARROWING_KEYS {
            return Err(format!(
                "keys names {} activities; at most {MAX_NARROWING_KEYS} are taken",
                self.keys.len()
            ));
        }
        for family in &self.sports {
            if !crate::sport::FAMILIES
                .iter()
                .any(|(name, _)| name == family)
            {
                return Err(format!("{family} is not a sport family"));
            }
        }
        Ok(())
    }
}

/// What a finished export wrote.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiLibraryExportResult")]
#[serde(rename_all = "camelCase")]
pub struct LibraryExportResult {
    pub rides: u32,
    /// Rides whose original file is in the archive.
    pub originals: u32,
    /// Library tables written as table files. The encrypted form writes none:
    /// the library-wide rows of the activity scope travel in the sealed
    /// activity object, the wellness rows in the wellness object and the zones
    /// in the sealed record.
    pub tables: u32,
    pub total_bytes: f64,
    /// Rides whose kept original no longer matches its digest. The archive
    /// carries no original for them; the rows are still exported, with the FIT
    /// built from them, and the index lists each as `originalLost`. Once the
    /// export ends each is marked in the library as having lost its original,
    /// so every export after names it again until the file is kept again.
    pub unreadable_originals: Vec<UnreadableOriginal>,
}

/// A ride whose kept original failed its digest check, named so the export can
/// say which file the athlete's archive lacks.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[uniffi(name = "FfiUnreadableOriginal")]
#[serde(rename_all = "camelCase")]
pub struct UnreadableOriginal {
    /// The ride's activity key.
    pub key: String,
    /// Where the ride came from, as the original was kept.
    pub source: String,
    /// The ride's start, in Unix seconds.
    pub start: f64,
}

struct RideListing {
    key: String,
    source: String,
    start: i64,
    /// The format of the kept original the archive holds, when it holds one.
    original: Option<String>,
    /// When that original was kept.
    kept_at: Option<i64>,
    /// The format and source of each file held beside the original, in entry order.
    extras: Vec<(String, String)>,
    /// Whether a kept original fails its digest, so the archive lacks it.
    unreadable: bool,
    /// Whether the rows held samples to build a FIT file from. Known once the
    /// ride is written.
    fit: bool,
    /// The ride-keyed tables that hold a row for this ride.
    tables: Vec<&'static str>,
}

impl RideListing {
    /// The entries the ride holds, in the order they are written. The files
    /// beside the original are listed whenever the original is held, whatever
    /// its format, as the export writes them then.
    fn kinds(&self) -> Vec<String> {
        let mut kinds = Vec::new();
        if let Some(format) = &self.original {
            kinds.extend(original_entry(format));
            kinds.extend(
                self.extras
                    .iter()
                    .enumerate()
                    .filter_map(|(at, (format, _))| extra_original_entry(at + 1, format)),
            );
        }
        kinds.push(ROWS_ENTRY.to_string());
        if self.fit {
            kinds.push(FIT_ENTRY.to_string());
        }
        kinds.extend(self.tables.iter().map(|t| format!("tables/{t}.jsonl")));
        kinds
    }

    /// The source each file beside the original was kept from, by its entry name, so an
    /// import keeps it under that source and not the original's.
    fn extra_sources(&self) -> Map<String, Value> {
        if self.original.is_none() {
            return Map::new();
        }
        self.extras
            .iter()
            .enumerate()
            .filter_map(|(at, (format, source))| {
                Some((
                    extra_original_entry(at + 1, format)?,
                    Value::String(source.clone()),
                ))
            })
            .collect()
    }
}

fn sql(e: rusqlite::Error) -> String {
    e.to_string()
}

fn io(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn stop_if_cancelled(progress: &BulkExportProgress) -> Result<(), String> {
    progress.stop_reason().map_or(Ok(()), Err)
}

/// Where a ride came from, as a listing names it: the source its kept original
/// came from, else the source its holders name, spelt `intervals.icu` for that
/// account, else `unknown` for a ride no source holds.
pub(crate) fn ride_source(kept_from: Option<String>, holders: Option<&Vec<Holder>>) -> String {
    kept_from.unwrap_or_else(|| match holders.map(|held| label_of(held)) {
        Some(SourceKind::Intervals) => "intervals.icu".to_string(),
        Some(kind) => kind.as_str().to_string(),
        None => "unknown".to_string(),
    })
}

/// Every ride the library holds a body for, oldest first, and whether an
/// original is kept whole for it. Rides go through `activity_bodies`, which
/// holds every ride, not `activities`, which holds only those with a track.
fn list_rides(
    conn: &Connection,
    options: LibraryExportOptions,
    narrowing: &RideNarrowing,
) -> Result<Vec<RideListing>, String> {
    let ride_tables = ride_tables(conn)?;
    let mut statement = conn
        .prepare(&format!(
            "SELECT b.activity_id, b.date, o.source, {RIDE_SPORT_SQL}
                 FROM activity_bodies b
                 LEFT JOIN ride_originals o ON o.activity_id = b.activity_id
                 LEFT JOIN activities a ON a.id = b.activity_id
                 WHERE (?1 IS NULL OR b.date >= ?1) AND (?2 IS NULL OR b.date <= ?2)
                 ORDER BY b.date, b.activity_id",
        ))
        .map_err(sql)?;
    let rows = statement
        .query_map([options.since, options.until], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(sql)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(sql)?;
    let holders = holders_by_ride(conn).map_err(sql)?;
    let mut rides = Vec::with_capacity(rows.len());
    for (key, start, kept_from, sport) in rows {
        if !narrowing.keeps(&key, sport.as_deref()) {
            continue;
        }
        // An original that no longer matches its digest is not listed, so the
        // index says what the archive holds, and the ride is named as unreadable.
        let original = match kept_from {
            Some(_) => original_format_of(conn, &key).map_err(sql)?,
            None => None,
        };
        let extras = if original.is_some() {
            extra_files_by_source_of(conn, &key)
                .map_err(sql)?
                .into_iter()
                .map(|(source, format, _)| (format, source))
                .collect()
        } else {
            Vec::new()
        };
        let kept_at = match original {
            Some(_) => crate::persistence::originals::original_kept_at(conn, &key).map_err(sql)?,
            None => None,
        };
        let unreadable = kept_from.is_some() && original.is_none();
        let source = ride_source(kept_from, holders.get(&key));
        let mut tables = Vec::new();
        for table in &ride_tables {
            if ride_has_rows(conn, table, &key)? {
                tables.push(*table);
            }
        }
        rides.push(RideListing {
            key,
            source,
            start,
            kept_at,
            original,
            extras,
            unreadable,
            fit: false,
            tables,
        });
    }
    Ok(rides)
}

/// The keys of the rides an export of `options` and `narrowing` keeps, oldest first.
fn kept_keys(
    conn: &Connection,
    options: LibraryExportOptions,
    narrowing: &RideNarrowing,
) -> Result<Vec<String>, String> {
    let mut statement = conn
        .prepare(&format!(
            "SELECT b.activity_id, {RIDE_SPORT_SQL}
             FROM activity_bodies b
             LEFT JOIN activities a ON a.id = b.activity_id
             WHERE (?1 IS NULL OR b.date >= ?1) AND (?2 IS NULL OR b.date <= ?2)
             ORDER BY b.date, b.activity_id"
        ))
        .map_err(sql)?;
    let rows = statement
        .query_map([options.since, options.until], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })
        .map_err(sql)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(sql)?;
    Ok(rows
        .into_iter()
        .filter(|(key, sport)| narrowing.keeps(key, sport.as_deref()))
        .map(|(key, _)| key)
        .collect())
}

/// What an export would carry, before it is written.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LibraryExportEstimate {
    /// Rides the export keeps.
    pub rides: u32,
    /// An upper estimate of the archive's ride entries, in bytes: the size of
    /// the kept rides' stored rows and kept originals, a margin for the files
    /// built from them and for each entry's framing. The record and the library
    /// tables are not in it.
    pub bytes: f64,
}

/// Bytes a ride's entries are allowed beyond its stored rows: entry headers, the
/// index line and the table files' framing.
const RIDE_FRAMING_BYTES: u64 = 4096;
/// Bytes a FIT record is allowed for each sample of a ride's time stream.
const FIT_BYTES_PER_SAMPLE: u64 = 32;

/// The rides and the bytes an export of `options` and `narrowing` keeps. It
/// reads the stored rows' sizes and writes nothing.
///
/// # Errors
///
/// Fails when `narrowing` is refused by [`RideNarrowing::check`] or the
/// library cannot be read.
pub fn estimate_library_export(
    conn: &Connection,
    options: LibraryExportOptions,
    narrowing: &RideNarrowing,
) -> Result<LibraryExportEstimate, String> {
    narrowing.check()?;
    let kept = held_read(|| kept_keys(conn, options, narrowing))?;
    let mut bytes: BTreeMap<&str, u64> = kept
        .iter()
        .map(|key| (key.as_str(), RIDE_FRAMING_BYTES))
        .collect();
    let mut tables: Vec<&'static str> = PACKED_RIDE_TABLES.to_vec();
    tables.extend(held_read(|| ride_tables(conn))?);
    for table in tables {
        let sizes = held_read(|| table_sizes(conn, table))?;
        for (key, size) in sizes {
            if let Some(total) = bytes.get_mut(key.as_str()) {
                *total += size;
            }
        }
    }
    for (key, size) in
        held_read(|| keyed_sizes(conn, "SELECT activity_id, raw_len FROM ride_originals"))?
    {
        if let Some(total) = bytes.get_mut(key.as_str()) {
            *total += size;
        }
    }
    for (key, size) in held_read(|| {
        keyed_sizes(
            conn,
            "SELECT activity_id, raw_len FROM ride_original_extras",
        )
    })? {
        if let Some(total) = bytes.get_mut(key.as_str()) {
            *total += size;
        }
    }
    for (key, points) in
        held_read(|| keyed_sizes(conn, "SELECT activity_id, point_count FROM time_streams"))?
    {
        if let Some(total) = bytes.get_mut(key.as_str()) {
            *total += points * FIT_BYTES_PER_SAMPLE;
        }
    }
    Ok(LibraryExportEstimate {
        rides: u32::try_from(kept.len()).unwrap_or(u32::MAX),
        bytes: bytes.values().sum::<u64>() as f64,
    })
}

fn keyed_sizes(conn: &Connection, query: &str) -> Result<Vec<(String, u64)>, String> {
    let mut statement = conn.prepare(query).map_err(sql)?;
    statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                u64::try_from(row.get::<_, i64>(1)?).unwrap_or(0),
            ))
        })
        .map_err(sql)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(sql)
}

/// The size of each ride's rows in `table`: every column's length, and its
/// name and punctuation as a JSON line writes it.
fn table_sizes(conn: &Connection, table: &str) -> Result<Vec<(String, u64)>, String> {
    let columns = column_names(conn, table).map_err(sql)?;
    let row_size = columns
        .iter()
        .map(|column| format!("COALESCE(LENGTH(\"{column}\"), 0) + {}", column.len() + 8))
        .collect::<Vec<_>>()
        .join(" + ");
    keyed_sizes(
        conn,
        &format!("SELECT activity_id, SUM({row_size}) FROM {table} GROUP BY activity_id"),
    )
}

/// Library-wide mirror tables that carry an `activity_id` only to say which
/// ride a row was attributed to. Their rows exist without one and are the
/// library's, so a ride does not own them.
pub(crate) const ATTRIBUTED_LIBRARY_TABLES: &[&str] = &["pace_history"];

/// Whether a ride owns the rows of `table`: it names the ride in `activity_id`
/// and is not one of the tables that only attribute a row to a ride.
pub(crate) fn ride_owns_rows(conn: &Connection, table: &str) -> Result<bool, String> {
    Ok(!ATTRIBUTED_LIBRARY_TABLES.contains(&table)
        && has_column(conn, table, "activity_id").map_err(sql)?)
}

/// The mirror tables that are written as table files: the ones the
/// declaration calls mirror and no ride owns. A ride owns the rows of a table
/// that names it in `activity_id`, and `activities` itself, whose key is `id`.
/// A table in [`ATTRIBUTED_LIBRARY_TABLES`] is the library's whatever its
/// columns.
pub(crate) fn library_tables(conn: &Connection) -> Result<Vec<&'static str>, String> {
    let mut names = Vec::new();
    for table in declared_tables() {
        if table.class != TableClass::Mirror || table.name == "activities" {
            continue;
        }
        if table_exists(conn, table.name).map_err(sql)? && !ride_owns_rows(conn, table.name)? {
            names.push(table.name);
        }
    }
    names.sort_unstable();
    Ok(names)
}

/// The mirror tables keyed by a ride whose rows the ride's packed bytes do not
/// carry, each written under the ride it belongs to.
pub(crate) fn ride_tables(conn: &Connection) -> Result<Vec<&'static str>, String> {
    let mut names = Vec::new();
    for table in declared_tables() {
        if table.class != TableClass::Mirror
            || table.name == "activities"
            || PACKED_RIDE_TABLES.contains(&table.name)
            || ATTRIBUTED_LIBRARY_TABLES.contains(&table.name)
        {
            continue;
        }
        if table_exists(conn, table.name).map_err(sql)? && ride_owns_rows(conn, table.name)? {
            names.push(table.name);
        }
    }
    names.sort_unstable();
    Ok(names)
}

fn ride_has_rows(conn: &Connection, table: &str, key: &str) -> Result<bool, String> {
    conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE activity_id = ?1)"),
        [key],
        |r| r.get::<_, bool>(0),
    )
    .map_err(sql)
}

/// A table's JSON lines, then the blob bytes its rows name.
type TableFiles = (Vec<u8>, Vec<u8>);

/// One table as JSON lines, with its blob columns moved into a second buffer
/// and each row naming where its bytes are. `None` for a table with no rows.
/// `key` limits it to one ride's rows.
fn table_files(
    conn: &Connection,
    table: &str,
    key: Option<&str>,
) -> Result<Option<TableFiles>, String> {
    let mut statement = conn
        .prepare(&format!(
            "SELECT * FROM {table}{}",
            if key.is_some() {
                " WHERE activity_id = ?1"
            } else {
                ""
            }
        ))
        .map_err(sql)?;
    let columns: Vec<String> = statement.column_names().map(str::to_string).collect();
    let mut rows = match key {
        Some(key) => statement.query([key]),
        None => statement.query([]),
    }
    .map_err(sql)?;
    let mut lines = Vec::new();
    let mut blobs = Vec::new();
    let mut any = false;
    while let Some(row) = rows.next().map_err(sql)? {
        any = true;
        let mut values = Map::new();
        for (index, name) in columns.iter().enumerate() {
            let value = match row.get_ref(index).map_err(sql)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(n) => Value::from(n),
                ValueRef::Real(n) => Value::from(n),
                ValueRef::Text(bytes) => Value::String(String::from_utf8_lossy(bytes).into_owned()),
                ValueRef::Blob(bytes) => {
                    let offset = blobs.len();
                    blobs.extend_from_slice(bytes);
                    json!({ "blob": { "offset": offset, "len": bytes.len() } })
                }
            };
            values.insert(name.clone(), value);
        }
        serde_json::to_writer(&mut lines, &values).map_err(io)?;
        lines.push(b'\n');
    }
    Ok(any.then_some((lines, blobs)))
}

fn le16(out: &mut Vec<u8>, n: u16) {
    out.extend_from_slice(&n.to_le_bytes());
}

fn le32(out: &mut Vec<u8>, n: u32) {
    out.extend_from_slice(&n.to_le_bytes());
}

/// A one-entry zip whose entry is `original`'s stored deflate stream as it is,
/// so the writer can take it across without compressing it again. The
/// archive's own crate has no call for a stream that was deflated elsewhere,
/// and reads this one back as it would any other.
fn archive_of(original: &StoredOriginal) -> Result<Vec<u8>, String> {
    let name = b"o";
    let compressed = u32::try_from(original.body.len()).map_err(io)?;
    let raw = u32::try_from(original.raw_len).map_err(io)?;
    // 1980-01-01: the zip epoch, since the stored file keeps no date.
    let date = 0x0021;
    let mut out = Vec::with_capacity(original.body.len() + 128);
    le32(&mut out, 0x0403_4b50);
    le16(&mut out, 20);
    le16(&mut out, 0);
    le16(&mut out, 8);
    le16(&mut out, 0);
    le16(&mut out, date);
    le32(&mut out, original.crc32);
    le32(&mut out, compressed);
    le32(&mut out, raw);
    le16(&mut out, name.len() as u16);
    le16(&mut out, 0);
    out.extend_from_slice(name);
    out.extend_from_slice(&original.body);
    let directory = out.len();
    le32(&mut out, 0x0201_4b50);
    le16(&mut out, 20);
    le16(&mut out, 20);
    le16(&mut out, 0);
    le16(&mut out, 8);
    le16(&mut out, 0);
    le16(&mut out, date);
    le32(&mut out, original.crc32);
    le32(&mut out, compressed);
    le32(&mut out, raw);
    le16(&mut out, name.len() as u16);
    le16(&mut out, 0);
    le16(&mut out, 0);
    le16(&mut out, 0);
    le16(&mut out, 0);
    le32(&mut out, 0);
    le32(&mut out, 0);
    out.extend_from_slice(name);
    let size = out.len() - directory;
    le32(&mut out, 0x0605_4b50);
    le16(&mut out, 0);
    le16(&mut out, 0);
    le16(&mut out, 1);
    le16(&mut out, 1);
    le32(&mut out, u32::try_from(size).map_err(io)?);
    le32(&mut out, u32::try_from(directory).map_err(io)?);
    le16(&mut out, 0);
    Ok(out)
}

fn write_original(
    zip: &mut zip::ZipWriter<std::fs::File>,
    name: &str,
    original: &StoredOriginal,
) -> Result<(), String> {
    let mut archive = zip::ZipArchive::new(Cursor::new(archive_of(original)?)).map_err(io)?;
    let file = archive.by_index_raw(0).map_err(io)?;
    zip.raw_copy_file_rename(file, name).map_err(io)
}

fn deflated() -> zip::write::SimpleFileOptions {
    zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(6))
}

fn stored() -> zip::write::SimpleFileOptions {
    zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)
}

/// The rides whose kept original failed its digest, named for the outcome.
fn unreadable_of(rides: &[RideListing]) -> Vec<UnreadableOriginal> {
    rides
        .iter()
        .filter(|ride| ride.unreadable)
        .map(|ride| UnreadableOriginal {
            key: ride.key.clone(),
            source: ride.source.clone(),
            start: ride.start as f64,
        })
        .collect()
}

/// The `library.json` index: what the archive holds and the options it was written under.
fn index_of(rides: &[RideListing], options: LibraryExportOptions, trim_on: bool) -> Value {
    let listed: Vec<Value> = rides
        .iter()
        .map(|r| {
            let mut listed =
                json!({ "key": r.key, "source": r.source, "start": r.start, "kinds": r.kinds() });
            if let Some(kept_at) = r.kept_at {
                listed["keptAt"] = Value::from(kept_at);
            }
            let extra_sources = r.extra_sources();
            if !extra_sources.is_empty() {
                listed["extraSources"] = Value::Object(extra_sources);
            }
            if r.unreadable {
                listed["originalLost"] = Value::Bool(true);
            }
            listed
        })
        .collect();
    let mut index = json!({
        "format": LIBRARY_EXPORT_FORMAT,
        "schemaVersion": SUPPORTED_SCHEMA_VERSION,
        "writtenAt": chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        "options": { "since": options.since, "until": options.until, "form": "decrypted" },
        "rides": listed,
    });
    // The archive holds each ride whole, so a reader who set a home to keep
    // out of what they share is told that this file is not covered by it.
    if trim_on {
        index["ridesTrimmed"] = Value::Bool(false);
        index["privacyNote"] = Value::String(
            "The export privacy trim is on, and the rides in this archive are not trimmed."
                .to_string(),
        );
    }
    index
}

fn write_decrypted(
    conn: &Connection,
    dest: &str,
    options: LibraryExportOptions,
    narrowing: &RideNarrowing,
    progress: &BulkExportProgress,
) -> Result<LibraryExportResult, String> {
    let file = std::fs::File::create(dest).map_err(io)?;
    let mut zip = zip::ZipWriter::new(file);
    let (deflated, stored) = (deflated(), stored());

    let mut rides = held_read(|| list_rides(conn, options, narrowing))?;
    progress.set_total(u32::try_from(rides.len()).unwrap_or(u32::MAX));
    let tables = held_read(|| library_tables(conn))?;

    stop_if_cancelled(progress)?;
    let trim_on =
        held_read(|| crate::persistence::export::PrivacyTrim::for_activity(conn))?.is_some();
    let record = held_read(|| collect_record_payload(conn))?;
    zip.start_file("record.json", deflated).map_err(io)?;
    serde_json::to_writer(&mut zip, &record).map_err(io)?;

    if let Some(plan) = held_read(|| {
        crate::persistence::week_plan::plan_files(conn, chrono::Local::now().date_naive())
    })? {
        zip.start_file("plan/plan.csv", deflated).map_err(io)?;
        std::io::Write::write_all(&mut zip, plan.csv.as_bytes()).map_err(io)?;
        zip.start_file("plan/plan.ics", deflated).map_err(io)?;
        std::io::Write::write_all(&mut zip, plan.ics.as_bytes()).map_err(io)?;
        for (id, bytes) in &plan.fits {
            let stem: String = id
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' })
                .collect();
            zip.start_file(format!("plan/workouts/{stem}.fit"), stored)
                .map_err(io)?;
            std::io::Write::write_all(&mut zip, bytes).map_err(io)?;
        }
    }

    let mut written_tables = 0u32;
    for table in tables {
        stop_if_cancelled(progress)?;
        let Some((lines, blobs)) = held_read(|| table_files(conn, table, None))? else {
            continue;
        };
        zip.start_file(format!("tables/{table}.jsonl"), deflated)
            .map_err(io)?;
        std::io::Write::write_all(&mut zip, &lines).map_err(io)?;
        if !blobs.is_empty() {
            zip.start_file(format!("tables/{table}.bin"), deflated)
                .map_err(io)?;
            std::io::Write::write_all(&mut zip, &blobs).map_err(io)?;
        }
        written_tables += 1;
    }

    let mut originals = 0u32;
    for ride in &mut rides {
        stop_if_cancelled(progress)?;
        let (rows, fit, original, extras) = held_read(|| {
            let rows = exported_rows(conn, &ride.key).map_err(io)?;
            // A lift the phone and a watch both recorded is the watch's file with the phone's
            // sets, as a single export hands it out but with nothing of the watch's left out.
            let fit = match crate::persistence::export::merged_lift_fit(conn, &ride.key)? {
                Some(merged) => Some(merged),
                None => activity_recording_of(conn, &ride.key)
                    .map_err(io)?
                    .map(|recording| recording.to_fit()),
            };
            let original = if ride.original.is_some() {
                stored_original_of(conn, &ride.key).map_err(sql)?
            } else {
                None
            };
            let extras = if original.is_some() {
                extra_stored_originals_of(conn, &ride.key).map_err(sql)?
            } else {
                Vec::new()
            };
            Ok((rows, fit, original, extras))
        })?;
        let rows = rows.ok_or_else(|| format!("The ride {} has no rows to export", ride.key))?;
        // Already deflated by the packer, so stored.
        zip.start_file(format!("rides/{}/{ROWS_ENTRY}", ride.key), stored)
            .map_err(io)?;
        std::io::Write::write_all(&mut zip, &rows).map_err(io)?;
        if let Some(fit) = fit {
            zip.start_file(format!("rides/{}/{FIT_ENTRY}", ride.key), deflated)
                .map_err(io)?;
            std::io::Write::write_all(&mut zip, &fit).map_err(io)?;
            ride.fit = true;
        }
        for table in &ride.tables {
            let Some((lines, blobs)) = held_read(|| table_files(conn, table, Some(&ride.key)))?
            else {
                continue;
            };
            let base = format!("rides/{}/tables/{table}", ride.key);
            zip.start_file(format!("{base}.jsonl"), deflated)
                .map_err(io)?;
            std::io::Write::write_all(&mut zip, &lines).map_err(io)?;
            if !blobs.is_empty() {
                zip.start_file(format!("{base}.bin"), deflated)
                    .map_err(io)?;
                std::io::Write::write_all(&mut zip, &blobs).map_err(io)?;
            }
        }
        if let Some(original) = original
            && let Some(name) = original_entry(&original.format)
        {
            write_original(&mut zip, &format!("rides/{}/{name}", ride.key), &original)?;
            originals += 1;
        }
        for (at, extra) in extras.iter().enumerate() {
            if let Some(name) = extra_original_entry(at + 1, &extra.format) {
                write_original(&mut zip, &format!("rides/{}/{name}", ride.key), extra)?;
            }
        }
        progress.visit();
    }

    zip.start_file("library.json", deflated).map_err(io)?;
    serde_json::to_writer(&mut zip, &index_of(&rides, options, trim_on)).map_err(io)?;

    let file = zip.finish().map_err(io)?;
    file.sync_all().map_err(io)?;
    let total_bytes = file.metadata().map_err(io)?.len();
    Ok(LibraryExportResult {
        rides: u32::try_from(rides.len()).unwrap_or(u32::MAX),
        originals,
        tables: written_tables,
        total_bytes: total_bytes as f64,
        unreadable_originals: unreadable_of(&rides),
    })
}

fn write_encrypted(
    conn: &Connection,
    dest: &str,
    options: LibraryExportOptions,
    narrowing: &RideNarrowing,
    sealing: &Sealing,
    progress: &BulkExportProgress,
) -> Result<LibraryExportResult, String> {
    let file = std::fs::File::create(dest).map_err(io)?;
    let mut zip = zip::ZipWriter::new(file);
    let stored = stored();
    let mut rng = OsRandom;

    stop_if_cancelled(progress)?;
    // The metadata alone, as a carrier holds it: the recorded sessions are
    // in the activity object beside the packs.
    let record = held_read(|| collect_record_payload_for(conn, RecordScope::Whole))?;
    let sealed = sealed_record_bytes(&record, sealing, &mut rng)?;
    zip.start_file(SEALED_RECORD_ENTRY, stored).map_err(io)?;
    std::io::Write::write_all(&mut zip, &sealed).map_err(io)?;
    drop(sealed);

    let total = held_read(|| kept_keys(conn, options, narrowing))?.len();
    progress.set_total(u32::try_from(total).unwrap_or(u32::MAX));
    let carried = seal_objects(
        conn,
        sealing,
        &mut rng,
        RideWindow {
            since: options.since,
            until: options.until,
            narrowing: narrowing.clone(),
        },
        &|| progress.stop_reason(),
        &|| progress.visit(),
        &mut |name, bytes| {
            zip.start_file(name, stored).map_err(io)?;
            std::io::Write::write_all(&mut zip, bytes).map_err(io)
        },
    )?;

    stop_if_cancelled(progress)?;
    let wellness = held_read(|| wellness_rows(conn))?;
    let object = write_wellness(&wellness, sealing, &mut rng).map_err(io)?;
    zip.start_file(wellness_name(&sealing.key_id), stored)
        .map_err(io)?;
    std::io::Write::write_all(&mut zip, &object).map_err(io)?;

    let file = zip.finish().map_err(io)?;
    file.sync_all().map_err(io)?;
    let total_bytes = file.metadata().map_err(io)?.len();
    Ok(LibraryExportResult {
        rides: carried.rides,
        originals: carried.originals,
        tables: 0,
        total_bytes: total_bytes as f64,
        unreadable_originals: carried.unreadable,
    })
}

/// One file a ride in a zip, entry `<key>.gpx` or `<key>.fit`, from the writer
/// a single share uses, so the export privacy trim applies the same way. A ride
/// with no track (GPX) or no samples (FIT), or that the trim leaves too little
/// of, has no entry. The result's `rides` is the entries written.
fn write_tracks(
    conn: &Connection,
    dest: &str,
    options: LibraryExportOptions,
    narrowing: &RideNarrowing,
    progress: &BulkExportProgress,
    fit: bool,
) -> Result<LibraryExportResult, String> {
    use crate::persistence::export::{
        ActivityFit, ActivityGpx, activity_fit_file_from, activity_gpx_file_from,
    };

    let keys = held_read(|| kept_keys(conn, options, narrowing))?;
    progress.set_total(u32::try_from(keys.len()).unwrap_or(u32::MAX));
    let file = std::fs::File::create(dest).map_err(io)?;
    let mut zip = zip::ZipWriter::new(file);
    let deflated = deflated();
    let mut written = 0u32;
    for key in &keys {
        stop_if_cancelled(progress)?;
        let content: Option<Vec<u8>> = held_read(|| {
            Ok(if fit {
                match activity_fit_file_from(conn, key)? {
                    ActivityFit::Ready(file) => Some(file.content),
                    ActivityFit::NoRows | ActivityFit::NoTimes | ActivityFit::TrimmedAway => None,
                }
            } else {
                match activity_gpx_file_from(conn, key)? {
                    ActivityGpx::Ready(file) => Some(file.content.into_bytes()),
                    ActivityGpx::NoTrack | ActivityGpx::TrimmedAway => None,
                }
            })
        })?;
        if let Some(content) = content {
            let extension = if fit { "fit" } else { "gpx" };
            zip.start_file(format!("{key}.{extension}"), deflated)
                .map_err(io)?;
            std::io::Write::write_all(&mut zip, &content).map_err(io)?;
            written += 1;
        }
        progress.visit();
    }
    let file = zip.finish().map_err(io)?;
    file.sync_all().map_err(io)?;
    let total_bytes = file.metadata().map_err(io)?.len();
    Ok(LibraryExportResult {
        rides: written,
        originals: 0,
        tables: 0,
        total_bytes: total_bytes as f64,
        unreadable_originals: Vec::new(),
    })
}

/// The columns of the activity table, each with its unit in the name.
const TABLE_HEADER: [&str; 15] = [
    "key",
    "start",
    "sport",
    "name",
    "distance_m",
    "moving_time_s",
    "elapsed_time_s",
    "elevation_gain_m",
    "avg_heart_rate_bpm",
    "max_heart_rate_bpm",
    "avg_power_w",
    "normalised_power_w",
    "training_load",
    "ftp_w",
    "source",
];

/// A body field read as a number, empty when the body is not JSON or lacks it.
fn body_number(path: &str) -> String {
    format!("CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '{path}') END")
}

/// Free text as a spreadsheet reads it: one that starts with `=`, `+`, `-`,
/// `@`, a tab or a carriage return gets an apostrophe before it, so the cell
/// shows the text rather than running it as a formula. Only text a person may
/// have written goes through this; a signed figure stays a figure.
pub(crate) fn formula_safe(text: &str) -> String {
    if text.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        format!("'{text}")
    } else {
        text.to_owned()
    }
}

/// One CSV cell under RFC 4180: quoted when it holds a comma, a quote or a
/// line break, a quote inside it doubled.
pub(crate) fn csv_cell(cell: &str) -> String {
    if cell.contains([',', '"', '\r', '\n']) {
        format!("\"{}\"", cell.replace('"', "\"\""))
    } else {
        cell.to_owned()
    }
}

fn csv_number(value: Option<f64>) -> String {
    value
        .filter(|v| v.is_finite())
        .map_or_else(String::new, |v| v.to_string())
}

/// The activity list as one CSV: a header, then a row an activity in start
/// order from the stored summary figures, with the stored body
/// filling a figure the metrics row lacks. The start is the stored wall clock
/// with no zone; every value is in base units, unlocalised.
fn write_table(
    conn: &Connection,
    dest: &str,
    options: LibraryExportOptions,
    narrowing: &RideNarrowing,
    progress: &BulkExportProgress,
) -> Result<LibraryExportResult, String> {
    let figure = |column: &str, path: &str| format!("COALESCE({column}, {})", body_number(path));
    let query = format!(
        "SELECT b.activity_id, b.date, o.source, {RIDE_SPORT_SQL},
                COALESCE(m.name, a.name, {name}),
                {distance}, {moving}, {elapsed}, {gain}, {avg_hr}, {max_hr},
                {avg_power}, {normalised}, {load}, {ftp}
         FROM activity_bodies b
         LEFT JOIN ride_originals o ON o.activity_id = b.activity_id
         LEFT JOIN activities a ON a.id = b.activity_id
         LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
         WHERE (?1 IS NULL OR b.date >= ?1) AND (?2 IS NULL OR b.date <= ?2)
         ORDER BY b.date, b.activity_id",
        name = body_number("$.name"),
        distance = figure("m.distance", "$.distance"),
        moving = figure("m.moving_time", "$.moving_time"),
        elapsed = figure("m.elapsed_time", "$.elapsed_time"),
        gain = figure("m.elevation_gain", "$.total_elevation_gain"),
        avg_hr = figure("m.avg_hr", "$.average_heartrate"),
        max_hr = body_number("$.max_heartrate"),
        avg_power = figure("m.avg_power", "$.icu_average_watts"),
        normalised = body_number("$.icu_weighted_avg_watts"),
        load = figure("m.training_load", "$.icu_training_load"),
        ftp = figure("m.ftp", "$.icu_ftp"),
    );
    let rows = held_read(|| {
        let holders = holders_by_ride(conn).map_err(sql)?;
        let mut statement = conn.prepare(&query).map_err(sql)?;
        let rows = statement
            .query_map([options.since, options.until], |row| {
                let number = |at: usize| row.get::<_, Option<f64>>(at);
                let key: String = row.get(0)?;
                let sport: Option<String> = row.get(3)?;
                Ok((
                    narrowing.keeps(&key, sport.as_deref()),
                    [
                        csv_cell(&key),
                        row.get::<_, i64>(1)
                            .ok()
                            .and_then(crate::persistence::export::wall_clock)
                            .unwrap_or_default(),
                        csv_cell(sport.as_deref().unwrap_or_default()),
                        csv_cell(&formula_safe(
                            row.get::<_, Option<String>>(4)
                                .ok()
                                .flatten()
                                .as_deref()
                                .unwrap_or_default(),
                        )),
                        csv_number(number(5)?),
                        csv_number(number(6)?),
                        csv_number(number(7)?),
                        csv_number(number(8)?),
                        csv_number(number(9)?),
                        csv_number(number(10)?),
                        csv_number(number(11)?),
                        csv_number(number(12)?),
                        csv_number(number(13)?),
                        csv_number(number(14)?),
                        csv_cell(&ride_source(
                            row.get::<_, Option<String>>(2)?,
                            holders.get(&key),
                        )),
                    ],
                ))
            })
            .map_err(sql)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(sql)?;
        Ok(rows)
    })?;
    let rows: Vec<_> = rows
        .into_iter()
        .filter_map(|(kept, cells)| kept.then_some(cells))
        .collect();
    progress.set_total(u32::try_from(rows.len()).unwrap_or(u32::MAX));

    let mut out = std::io::BufWriter::new(std::fs::File::create(dest).map_err(io)?);
    let line = |out: &mut std::io::BufWriter<std::fs::File>, cells: &[String]| {
        std::io::Write::write_all(out, format!("{}\r\n", cells.join(",")).as_bytes()).map_err(io)
    };
    line(&mut out, &TABLE_HEADER.map(str::to_owned))?;
    for cells in &rows {
        stop_if_cancelled(progress)?;
        line(&mut out, cells)?;
        progress.visit();
    }
    let file = out.into_inner().map_err(io)?;
    file.sync_all().map_err(io)?;
    let total_bytes = file.metadata().map_err(io)?.len();
    Ok(LibraryExportResult {
        rides: u32::try_from(rows.len()).unwrap_or(u32::MAX),
        originals: 0,
        tables: 0,
        total_bytes: total_bytes as f64,
        unreadable_originals: Vec::new(),
    })
}

/// Write the library to `dest` as one zip, reading through `conn`.
///
/// The decrypted form needs no key. The encrypted form seals under `sealing`,
/// and is refused without it before anything is written.
///
/// The export reads in short holds, one table or one ride at a time, so a
/// suspension never waits on the whole run. A stop asked for, or any failure,
/// leaves nothing at `dest`: a half-written archive opens as a shorter library
/// than the athlete has.
///
/// # Errors
///
/// Fails when a table cannot be read or the file cannot be written, when the
/// encrypted form has no backup key, and with [`crate::persistence::export::JOB_CANCELLED`]
/// when the run was stopped.
#[cfg(test)]
pub fn write_library_export(
    conn: &Connection,
    dest: &str,
    options: LibraryExportOptions,
    sealing: Option<&Sealing>,
    progress: &BulkExportProgress,
) -> Result<LibraryExportResult, String> {
    write_library_export_narrowed(
        conn,
        dest,
        options,
        &RideNarrowing::default(),
        sealing,
        progress,
    )
}

/// [`write_library_export`] keeping only the rides `narrowing` names, besides
/// those the time window keeps.
///
/// # Errors
///
/// As [`write_library_export`], and when `narrowing` is refused by
/// [`RideNarrowing::check`].
pub fn write_library_export_narrowed(
    conn: &Connection,
    dest: &str,
    options: LibraryExportOptions,
    narrowing: &RideNarrowing,
    sealing: Option<&Sealing>,
    progress: &BulkExportProgress,
) -> Result<LibraryExportResult, String> {
    narrowing.check()?;
    let outcome = match (options.form, sealing) {
        (LibraryExportForm::Decrypted, _) => {
            write_decrypted(conn, dest, options, narrowing, progress)
        }
        (LibraryExportForm::Encrypted, Some(sealing)) => {
            write_encrypted(conn, dest, options, narrowing, sealing, progress)
        }
        (LibraryExportForm::Encrypted, None) => {
            return Err("An encrypted export needs the backup key".to_string());
        }
        (LibraryExportForm::Gpx, _) => {
            write_tracks(conn, dest, options, narrowing, progress, false)
        }
        (LibraryExportForm::Fit, _) => write_tracks(conn, dest, options, narrowing, progress, true),
        (LibraryExportForm::Table, _) => write_table(conn, dest, options, narrowing, progress),
    };
    if outcome.is_err() {
        let _ = std::fs::remove_file(dest);
    }
    outcome
}
