//! A zip the athlete hands to the import, and what it carries back.
//!
//! The listing alone says what a zip is, and [`archive_form`] is the one place
//! that reads it:
//!
//! - `library.json` present: a decrypted library export. The record is
//!   `record.json`, and each ride is `rides/<key>/streams.bin`.
//! - an entry ending `.sealed`: an encrypted library export, the objects a backup
//!   carrier holds. The record is the entry whose container says it is one, and
//!   the rest are packs, the manifest that lists them, the activity object and
//!   the wellness object. The activity object's record rows are restored with
//!   the record, after its own.
//! - a lone `record.json`, or a sealed container: a record backup.
//! - anything else: recordings, left to the file import.
//!
//! A ride is stored under the key it was packed with, with its census row
//! (`store_packed_ride`), so the ride is the same row it was before the export
//! and importing the archive again stores nothing. Only a ride entry that holds
//! no rows goes through the file import, one recording at a time.
//!
//! The wellness rows come back from the wellness object of an encrypted export,
//! or from the table files of the wellness scope in a decrypted one, once the
//! rides are stored. The days they hold are resolved after the rides' own
//! figures are derived.
//!
//! The library-wide mirror rows of the activity scope (the planned workouts,
//! the curves, the pace model and the census) come back the same way, from the
//! activity object or from their table files, each row the library already
//! holds kept. Which table files are read is the declaration's, never a name
//! the archive lists, so a hand-edited file for any other table writes nothing.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use rusqlite::Connection;

use super::record_backup::{
    OpenedRecord, RecordPayload, read_record_file, read_record_file_with_platform_key,
};
use super::seal::activity::read_activity;
use super::seal::pack::{ENTRY_LIMIT, EntryKind, PackRide, RideEntry, check_key, read_manifest};
use super::seal::pack_restore::{
    PackImport, RideFailure, StoreFailure, guarded_piece, store_pack_until, store_ride_guarded,
};
use super::seal::table_rows::{library_activity_tables, place_library_rows};
use super::seal::wellness::{Cell, TableRows, place_wellness, read_wellness, resolve_restored};
use super::seal::{Kind, PlatformKey, Sealing, header};
use super::tables::{BackupScope, scope_rows_of};

/// The most bytes of a container read to learn its kind: the header's
/// longest allowed length and the bytes around it.
const HEAD_BYTES: u64 = 70_000;

/// The largest `library.json` an import reads.
const INDEX_LIMIT: u64 = 64 * 1024 * 1024;

/// What a zip is, read from its listing.
///
/// The wire carries the variant's position, so the order is the contract:
/// append, never reorder. The discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum ArchiveForm {
    /// Recordings, or anything that is not a backup: the file import reads it.
    Files = 1,
    /// One record, plain or sealed.
    Record = 2,
    /// A library export as open files.
    Decrypted = 3,
    /// A library export as the sealed objects of a carrier.
    Encrypted = 4,
}

/// The form a listing of entry names has.
fn form_of_names<'a>(names: impl Iterator<Item = &'a str>) -> ArchiveForm {
    let (mut count, mut library, mut sealed, mut record) = (0usize, false, false, false);
    for name in names {
        count += 1;
        library |= name == "library.json";
        sealed |= name.ends_with(".sealed");
        record |= name == "record.json";
    }
    if library {
        ArchiveForm::Decrypted
    } else if sealed {
        ArchiveForm::Encrypted
    } else if record && count == 1 {
        ArchiveForm::Record
    } else {
        ArchiveForm::Files
    }
}

/// The form of an opened zip.
pub(crate) fn form_of_archive<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
) -> ArchiveForm {
    let names: Vec<String> = (0..archive.len())
        .filter_map(|index| {
            archive
                .name_for_index(index)?
                .ok()
                .map(|name| name.into_owned())
        })
        .collect();
    form_of_names(names.iter().map(String::as_str))
}

/// The form of the file at `path`. A file that is not a zip is a sealed record
/// when it opens with the container's magic, else it is left to the file
/// import, as is a path that cannot be read.
#[must_use]
pub fn archive_form(path: &Path) -> ArchiveForm {
    let Ok(mut file) = File::open(path) else {
        return ArchiveForm::Files;
    };
    let mut magic = [0u8; 8];
    if file.read_exact(&mut magic).is_ok() && &magic == super::seal::MAGIC {
        return ArchiveForm::Record;
    }
    match zip::ZipArchive::new(file) {
        Ok(mut archive) => form_of_archive(&mut archive),
        Err(_) => ArchiveForm::Files,
    }
}

/// The first `limit` bytes of an entry.
fn read_head<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    index: usize,
    limit: u64,
) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    archive
        .by_index(index)
        .map_err(|e| e.to_string())?
        .take(limit)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    Ok(bytes)
}

/// The first `limit` bytes of an entry that could be read, whether or not the
/// entry's checksum held at its end. A damaged entry still has the header its
/// kind is told from.
fn read_leading<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    index: usize,
    limit: u64,
) -> Vec<u8> {
    let mut bytes = Vec::new();
    if let Ok(entry) = archive.by_index(index) {
        let _ = entry.take(limit).read_to_end(&mut bytes);
    }
    bytes
}

/// The names of the sealed entries and the kind each container says it is.
fn sealed_entries<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
) -> Vec<(usize, String, Option<Kind>)> {
    let named: Vec<(usize, String)> = (0..archive.len())
        .filter_map(|index| {
            let name = archive.name_for_index(index)?.ok()?.into_owned();
            name.ends_with(".sealed").then_some((index, name))
        })
        .collect();
    named
        .into_iter()
        .map(|(index, name)| {
            let head = read_leading(archive, index, HEAD_BYTES);
            let kind = header(&head).ok().map(|header| header.kind);
            (index, name, kind)
        })
        .collect()
}

/// The sealed record of an encrypted export, told from the packs by the
/// container's kind and not by its name.
///
/// # Errors
///
/// Fails when no entry is a sealed record or it is over `limit` bytes.
pub(crate) fn sealed_record_object<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    limit: u64,
) -> Result<Vec<u8>, String> {
    let index = sealed_entries(archive)
        .into_iter()
        .find_map(|(index, _, kind)| (kind == Some(Kind::Record)).then_some(index))
        .ok_or("This archive holds no sealed record")?;
    let size = archive.by_index(index).map_err(|e| e.to_string())?.size();
    if size > limit {
        return Err(format!(
            "The sealed record is over the {limit} byte size limit"
        ));
    }
    read_head(archive, index, limit)
}

/// The activity rows of an encrypted export, from its activity object, or
/// `None` for an export written before the object or of a library with none.
///
/// # Errors
///
/// Fails when the zip cannot be read or the object does not open under the
/// record's data key.
fn sealed_activity(path: &Path, sealing: &Sealing) -> Result<Option<RecordPayload>, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let Some(index) = sealed_entries(&mut archive)
        .into_iter()
        .find_map(|(index, _, kind)| (kind == Some(Kind::Activity)).then_some(index))
    else {
        return Ok(None);
    };
    let bytes = read_head(&mut archive, index, ENTRY_LIMIT)?;
    read_activity(&bytes, &sealing.dek).map(Some)
}

/// The key an archive is opened with.
#[derive(Clone, Copy)]
pub(crate) enum ArchiveKey<'a> {
    /// No key: a plain archive opens, a sealed one is refused.
    None,
    /// A typed secret or the recovery key, as the athlete wrote it.
    Secret(&'a [u8]),
    /// The key the platform keeps.
    Platform(&'a PlatformKey),
}

/// An archive opened as far as its record, with nothing written.
#[derive(Debug)]
pub(crate) struct Prepared {
    pub form: ArchiveForm,
    /// The record, for every form but [`ArchiveForm::Files`]. For an encrypted
    /// export it carries the data key that opens the packs.
    pub record: Option<OpenedRecord>,
    /// The library-wide mirror rows of an encrypted export's activity object,
    /// placed once the rides are stored.
    pub library_rows: Vec<TableRows>,
    /// Objects of the archive that could not be read, counted refused.
    pub refused: u32,
}

/// Read what the archive at `path` is and open its record with `key`.
///
/// # Errors
///
/// Fails, having written nothing, when the archive is sealed and `key` is
/// missing or opens nothing, or when its record cannot be read.
pub(crate) fn prepare(path: &Path, key: ArchiveKey<'_>) -> Result<Prepared, String> {
    let form = archive_form(path);
    if form == ArchiveForm::Files {
        return Ok(Prepared {
            form,
            record: None,
            library_rows: Vec::new(),
            refused: 0,
        });
    }
    let text = path.to_str().ok_or("The file's path is not readable")?;
    let mut library_rows = Vec::new();
    let mut refused = 0;
    let mut record = match key {
        ArchiveKey::None => read_record_file(text, None),
        ArchiveKey::Secret(secret) => read_record_file(text, Some(secret)),
        ArchiveKey::Platform(key) => read_record_file_with_platform_key(text, key),
    }?;
    if form == ArchiveForm::Encrypted
        && let Some(sealing) = &record.sealing
    {
        // A damaged activity object costs its own rows, never the packs.
        match sealed_activity(path, sealing) {
            Ok(Some(mut activity)) => {
                library_rows = std::mem::take(&mut activity.library_rows);
                // The recorded sessions are placed after the record they go with.
                record.payload.entries.extend(activity.entries);
                record.payload.upstream_ids.extend(activity.upstream_ids);
                record.payload.rides.extend(activity.rides);
            }
            Ok(None) => {}
            Err(_) => refused += 1,
        }
    }
    Ok(Prepared {
        form,
        record: Some(record),
        library_rows,
        refused,
    })
}

/// What the rides of an archive did to the library.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct RideImport {
    /// Rides written.
    pub stored: u32,
    /// Rides the library already held, left as they were.
    pub skipped: u32,
    /// Rides the archive lists that this build could not store.
    pub refused: u32,
}

impl RideImport {
    fn add(&mut self, other: Self) {
        self.stored += other.stored;
        self.skipped += other.skipped;
        self.refused += other.refused;
    }
}

impl From<PackImport> for RideImport {
    fn from(done: PackImport) -> Self {
        Self {
            stored: done.stored,
            skipped: done.skipped,
            refused: done.refused,
        }
    }
}

/// What an import ends with when the phone's storage could not take a write, as
/// against an archive this build could not read. The rides stored before it stay
/// stored.
pub(crate) fn storage_error(why: &str) -> String {
    format!("{STORAGE_PREFIX}{why}")
}

const STORAGE_PREFIX: &str = "This phone's storage could not take the import: ";

/// Whether `error`, an import's own words, is a storage failure of the phone.
pub(crate) fn is_storage_error(error: &str) -> bool {
    error.contains(STORAGE_PREFIX)
}

/// What the file import did with one recording.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FitOutcome {
    Stored,
    Skipped,
    Refused,
}

#[derive(serde::Deserialize)]
struct Listing {
    rides: Vec<Listed>,
}

#[derive(serde::Deserialize)]
struct Listed {
    key: String,
    #[serde(default)]
    source: String,
    #[serde(default)]
    start: serde_json::Value,
    #[serde(default, rename = "keptAt")]
    kept_at: Option<i64>,
    /// The entries the ride holds under its folder, which name the files beside its
    /// original.
    #[serde(default)]
    kinds: Vec<String>,
    /// The source each file beside the original was kept from, by its entry name.
    /// An archive written before these were listed names none.
    #[serde(default, rename = "extraSources")]
    extra_sources: std::collections::HashMap<String, String>,
}

fn read_entry<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    name: &str,
    limit: u64,
) -> Result<Option<Vec<u8>>, String> {
    let Ok(entry) = archive.by_name(name) else {
        return Ok(None);
    };
    if entry.size() > limit {
        return Err(format!("{name} is over the {limit} byte size limit"));
    }
    let mut bytes = Vec::new();
    entry
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit {
        return Err(format!("{name} is over the {limit} byte size limit"));
    }
    Ok(Some(bytes))
}

/// A ride's kept original, read under the name each kind writes it under, with
/// the entry name it came from. Every kind is looked for, so a GPX, TCX or health
/// original is read as well as a FIT. A health original is also read under
/// `original.health`, the name archives written before the kinds had one owner
/// carry. A file over the size limit is no original.
fn read_original<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    base: &str,
) -> Option<(String, EntryKind, Vec<u8>)> {
    [
        EntryKind::OriginalFit,
        EntryKind::OriginalGpx,
        EntryKind::OriginalTcx,
        EntryKind::OriginalHealth,
    ]
    .into_iter()
    .find_map(|kind| {
        let name = format!("{base}/{}", kind.file_name());
        let bytes = read_entry(archive, &name, ENTRY_LIMIT).ok().flatten()?;
        Some((name, kind, bytes))
    })
    .or_else(|| {
        let name = format!("{base}/original.health");
        let bytes = read_entry(archive, &name, ENTRY_LIMIT).ok().flatten()?;
        Some((name, EntryKind::OriginalHealth, bytes))
    })
}

/// The files held beside a ride's original, read from the names its listing
/// gives them, in the order it gives them. A name that is not a file beside an
/// original, or a file the archive lacks or holds over the size limit, is passed
/// over, so one missing file does not hide the ones after it.
fn extra_entries<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    base: &str,
    kinds: &[String],
    sources: &std::collections::HashMap<String, String>,
) -> Vec<RideEntry> {
    kinds
        .iter()
        .filter_map(|name| {
            let kind = EntryKind::extra_named(name)?;
            let bytes = read_entry(archive, &format!("{base}/{name}"), ENTRY_LIMIT)
                .ok()
                .flatten()?;
            Some(RideEntry {
                kind,
                bytes,
                source: sources.get(name).cloned(),
            })
        })
        .collect()
}

/// Store each ride of a decrypted export: from its rows when it has them, and
/// from its recording through `fit_only` when it has none.
fn import_decrypted<R: std::io::Read + std::io::Seek>(
    conn: &Connection,
    archive: &mut zip::ZipArchive<R>,
    fit_only: &mut dyn FnMut(&str, &[u8]) -> FitOutcome,
    stop: &dyn Fn() -> bool,
) -> Result<RideImport, String> {
    let index = read_entry(archive, "library.json", INDEX_LIMIT)?
        .ok_or("This export has no library.json")?;
    let listing: Listing = serde_json::from_slice(&index).map_err(|e| e.to_string())?;
    let mut done = RideImport::default();
    for ride in listing.rides {
        if stop() {
            return Err(STOPPED.to_string());
        }
        if check_key(&ride.key).is_err() {
            done.refused += 1;
            continue;
        }
        let base = format!("rides/{}", ride.key);
        let rows = read_entry(archive, &format!("{base}/streams.bin"), ENTRY_LIMIT);
        let original = read_original(archive, &base);
        match rows {
            Ok(Some(rows)) => {
                let mut entries = vec![RideEntry {
                    kind: EntryKind::StreamsBin,
                    bytes: rows,
                    source: None,
                }];
                // The ride's original is stored under its own format, whichever it is.
                if let Some((_, kind, bytes)) = original {
                    entries.push(RideEntry {
                        kind,
                        bytes,
                        source: None,
                    });
                }
                // The files beside it are read whatever the original's format is, from the
                // names the listing gives, so no number is missed for a gap before it.
                entries.extend(extra_entries(
                    archive,
                    &base,
                    &ride.kinds,
                    &ride.extra_sources,
                ));
                let packed = PackRide {
                    key: ride.key,
                    source: if ride.source.is_empty() {
                        "unknown".to_string()
                    } else {
                        ride.source
                    },
                    start: ride.start.to_string(),
                    kept_at: ride.kept_at,
                    entries,
                };
                match store_ride_guarded(conn, &packed, stop) {
                    Ok(Some(true)) => done.stored += 1,
                    Ok(Some(false)) => done.skipped += 1,
                    Ok(None) => return Err(STOPPED.to_string()),
                    Err(RideFailure::Refused(_)) => done.refused += 1,
                    Err(RideFailure::Storage(why)) => return Err(storage_error(&why)),
                }
            }
            Ok(None) => {
                // The ride's rows are not in the file: its recording, the kept
                // original or else the one built from the rows, is all there is. A
                // health original is JSON no FIT reader takes, so it is not one.
                let recording = original.filter(|(_, kind, _)| *kind != EntryKind::OriginalHealth);
                let (name, bytes) = match recording {
                    Some((name, _, bytes)) => (name, Some(bytes)),
                    None => {
                        let name = format!("{base}/activity.fit");
                        let bytes = read_entry(archive, &name, ENTRY_LIMIT).ok().flatten();
                        (name, bytes)
                    }
                };
                match bytes.map(|bytes| fit_only(&name, &bytes)) {
                    Some(FitOutcome::Stored) => done.stored += 1,
                    Some(FitOutcome::Skipped) => done.skipped += 1,
                    Some(FitOutcome::Refused) | None => done.refused += 1,
                }
            }
            Err(_) => done.refused += 1,
        }
    }
    let mut wellness: Vec<&str> = scope_rows_of(BackupScope::Wellness)
        .into_iter()
        .map(|(name, _, _)| name)
        .collect();
    wellness.dedup();
    let (tables, unreadable) = table_files(archive, &wellness);
    done.refused += unreadable;
    placed(conn, stop, || place_wellness(conn, &tables))?;
    let library: Vec<&str> = library_activity_tables(conn)?
        .into_iter()
        .map(|(name, _, _)| name)
        .collect();
    let (tables, unreadable) = table_files(archive, &library);
    done.refused += unreadable;
    placed(conn, stop, || place_library_rows(conn, &tables, None))?;
    Ok(done)
}

/// The rows of each of `names` a decrypted export holds as a table file,
/// `tables/<name>.jsonl` with its blob columns in `tables/<name>.bin`, and how
/// many of those files could not be read. A table file that does not read is
/// left out whole and counted, so one bad line costs its table and no other.
fn table_files<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    names: &[&str],
) -> (Vec<TableRows>, u32) {
    let mut tables = Vec::new();
    let mut unreadable = 0;
    for &name in names {
        match table_file(archive, name) {
            Ok(Some(table)) => tables.push(table),
            Ok(None) => {}
            Err(_) => unreadable += 1,
        }
    }
    (tables, unreadable)
}

fn table_file<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    name: &str,
) -> Result<Option<TableRows>, String> {
    let Some(lines) = read_entry(archive, &format!("tables/{name}.jsonl"), ENTRY_LIMIT)? else {
        return Ok(None);
    };
    let blobs =
        read_entry(archive, &format!("tables/{name}.bin"), ENTRY_LIMIT)?.unwrap_or_default();
    let mut table = TableRows {
        name: name.to_string(),
        columns: Vec::new(),
        rows: Vec::new(),
    };
    for line in lines.split(|b| *b == b'\n').filter(|line| !line.is_empty()) {
        let row: serde_json::Map<String, serde_json::Value> =
            serde_json::from_slice(line).map_err(|e| format!("tables/{name}.jsonl: {e}"))?;
        for column in row.keys() {
            if !table.columns.contains(column) {
                table.columns.push(column.clone());
                for earlier in &mut table.rows {
                    earlier.push(None);
                }
            }
        }
        let cells = table
            .columns
            .iter()
            .map(|column| {
                row.get(column)
                    .map_or(Ok(None), |v| cell_of_json(v, &blobs))
            })
            .collect::<Result<Vec<_>, String>>()?;
        table.rows.push(cells);
    }
    Ok(Some(table))
}

/// A value of a table file as the cell it was stored as: a whole number as an
/// integer, any other number as a real, a blob by the bytes it names.
fn cell_of_json(value: &serde_json::Value, blobs: &[u8]) -> Result<Option<Cell>, String> {
    use base64::Engine;
    use serde_json::Value;
    Ok(match value {
        Value::Null => None,
        Value::Number(n) => match (n.as_i64(), n.as_f64()) {
            (Some(n), _) => Some(Cell::Integer(n)),
            (None, Some(n)) => Some(Cell::Real(format!("{:016x}", n.to_bits()))),
            (None, None) => return Err(format!("{n} is not a stored number")),
        },
        Value::String(text) => Some(Cell::Text(text.clone())),
        Value::Bool(_) | Value::Array(_) => {
            return Err("a table file holds a value no column stores".to_string());
        }
        Value::Object(object) => {
            let span = object
                .get("blob")
                .and_then(|blob| Some((blob.get("offset")?.as_u64()?, blob.get("len")?.as_u64()?)))
                .ok_or("a table file holds a value no column stores")?;
            let start = usize::try_from(span.0).map_err(|e| e.to_string())?;
            let end = start
                .checked_add(usize::try_from(span.1).map_err(|e| e.to_string())?)
                .filter(|end| *end <= blobs.len())
                .ok_or("a blob reaches past its table's blob file")?;
            Some(Cell::Blob(
                base64::engine::general_purpose::STANDARD.encode(&blobs[start..end]),
            ))
        }
    })
}

/// Store each pack of an encrypted export under its data key. A pack the
/// manifest lists and the zip lacks, or one that does not open, counts every
/// ride the manifest names for it as refused, and a manifest or wellness object
/// that does not read or open counts one. The packs come first, then the
/// wellness object, so a damaged object costs only itself.
fn import_encrypted<R: std::io::Read + std::io::Seek>(
    conn: &Connection,
    archive: &mut zip::ZipArchive<R>,
    sealing: &Sealing,
    library_rows: &[TableRows],
    stop: &dyn Fn() -> bool,
) -> Result<RideImport, String> {
    let entries = sealed_entries(archive);
    let mut expected: Vec<(String, u32)> = Vec::new();
    let mut unlisted = 0;
    if let Some((index, _, _)) = entries
        .iter()
        .find(|(_, _, kind)| *kind == Some(Kind::Manifest))
    {
        match read_head(archive, *index, ENTRY_LIMIT)
            .and_then(|bytes| read_manifest(&bytes, &sealing.dek).map_err(|e| e.to_string()))
        {
            Ok(manifest) => {
                expected = manifest
                    .packs
                    .into_iter()
                    .map(|pack| (pack.name, pack.rides))
                    .collect();
            }
            Err(_) => unlisted += 1,
        }
    }
    let mut done = RideImport {
        refused: unlisted,
        ..RideImport::default()
    };
    let mut seen: Vec<&str> = Vec::new();
    for (index, name, kind) in &entries {
        if *kind != Some(Kind::Pack) {
            continue;
        }
        seen.push(name);
        let listed = || {
            expected
                .iter()
                .find_map(|(listed, rides)| (listed == name).then_some(*rides))
                .unwrap_or(1)
        };
        let Ok(bytes) = read_head(archive, *index, ENTRY_LIMIT) else {
            done.refused += listed();
            continue;
        };
        if stop() {
            return Err(STOPPED.to_string());
        }
        match store_pack_until(conn, &bytes, &sealing.dek, stop) {
            Ok(pack) => done.add(pack.into()),
            Err(StoreFailure::Storage(why)) => return Err(storage_error(&why)),
            Err(StoreFailure::Unreadable(_)) => done.refused += listed(),
        }
    }
    for (index, _, kind) in &entries {
        if *kind != Some(Kind::Wellness) {
            continue;
        }
        let tables = read_head(archive, *index, ENTRY_LIMIT)
            .and_then(|bytes| read_wellness(&bytes, &sealing.dek).map_err(|e| e.to_string()));
        match tables {
            Ok(tables) => {
                placed(conn, stop, || place_wellness(conn, &tables))?;
            }
            Err(_) => done.refused += 1,
        }
    }
    for (name, rides) in &expected {
        if !seen.contains(&name.as_str()) {
            done.refused += rides;
        }
    }
    placed(conn, stop, || place_library_rows(conn, library_rows, None))?;
    Ok(done)
}

/// Store the rides of the archive at `path`, after its record is restored.
///
/// # Errors
///
/// Fails when the archive cannot be read as the form `prepared` says it is.
#[cfg(test)]
pub(crate) fn import_rides(
    conn: &Connection,
    path: &Path,
    prepared: &Prepared,
    fit_only: &mut dyn FnMut(&str, &[u8]) -> FitOutcome,
) -> Result<RideImport, String> {
    import_rides_until(conn, path, prepared, fit_only, &|| false)
}

/// One placement of restored rows as a guarded write, which fails with
/// [`STOPPED`] when the library moved first.
fn placed<T>(
    conn: &Connection,
    stop: &dyn Fn() -> bool,
    write: impl FnOnce() -> Result<T, String>,
) -> Result<(), String> {
    if guarded_piece(conn, stop, || write().map(|_| ()))? {
        Ok(())
    } else {
        Err(STOPPED.to_string())
    }
}

/// What an import that `stop` ended fails with.
pub(crate) const STOPPED: &str = "The library changed during the import";

/// [`import_rides`] that asks `stop` before each ride and each pack, and fails
/// with [`STOPPED`] once it answers true, writing nothing more.
///
/// # Errors
///
/// As [`import_rides`], and when `stop` answers true.
pub(crate) fn import_rides_until(
    conn: &Connection,
    path: &Path,
    prepared: &Prepared,
    fit_only: &mut dyn FnMut(&str, &[u8]) -> FitOutcome,
    stop: &dyn Fn() -> bool,
) -> Result<RideImport, String> {
    // The rides imported here can bring bodies kept under an older codec.
    if let Err(e) = crate::persistence::originals::clear_reencode_stamp(conn) {
        log::warn!("[Import] clearing the re-encode stamp failed: {e}");
    }
    let open = || -> Result<_, String> {
        let file = File::open(path).map_err(|e| e.to_string())?;
        zip::ZipArchive::new(file).map_err(|e| e.to_string())
    };
    let result = match prepared.form {
        ArchiveForm::Files | ArchiveForm::Record => Ok(RideImport::default()),
        ArchiveForm::Decrypted => import_decrypted(conn, &mut open()?, fit_only, stop),
        ArchiveForm::Encrypted => {
            let sealing = prepared
                .record
                .as_ref()
                .and_then(|record| record.sealing.as_ref())
                .ok_or("The sealed record holds no key for the packs")?;
            import_encrypted(conn, &mut open()?, sealing, &prepared.library_rows, stop)
        }
    };
    let mut stored = match result {
        Ok(stored) => stored,
        Err(error) => {
            // Rides stored before a failure that is not a stop or the phone's storage
            // are derived all the same, best effort, and the failure is the answer.
            if error != STOPPED
                && !is_storage_error(&error)
                && !matches!(prepared.form, ArchiveForm::Files | ArchiveForm::Record)
            {
                let _ = super::seal::pack_restore::derive_restored(conn, 1, stop);
                let _ = placed(conn, stop, || resolve_restored(conn));
            }
            return Err(error);
        }
    };
    stored.refused += prepared.refused;
    // An interrupted import that stored nothing this time may have left bodies
    // from the last one without their rows, so the fill does not wait on a
    // count.
    if !matches!(prepared.form, ArchiveForm::Files | ArchiveForm::Record) {
        super::seal::pack_restore::derive_restored(conn, stored.stored, stop)?;
        placed(conn, stop, || resolve_restored(conn))?;
    }
    Ok(stored)
}
