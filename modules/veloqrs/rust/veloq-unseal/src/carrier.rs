//! What an input holds and what comes out of it.
//!
//! An input is a carrier folder, the encrypted export zip (the same objects a
//! carrier holds, one entry each) or one sealed file. The key that opens packs
//! and the manifest is wrapped in the sealed record, so the record is opened
//! with the recovery key first and the data key it yields opens the rest.

use std::collections::BTreeSet;
use std::io::Read;
use std::path::Path;

use crate::seal::pack::{EntryKind, Manifest, read_manifest, read_pack};
use crate::seal::{Kind, SealError, header, open_with_dek, open_with_recovery_key};

/// The most one sealed object or zip entry may inflate to.
const OBJECT_LIMIT: u64 = 4 * 1024 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}: {1}")]
    Io(String, std::io::Error),
    #[error("{0} holds no sealed objects")]
    Nothing(String),
    #[error(
        "no sealed record was found: the recovery key's wrap is kept in the record backup, so \
         it has to be beside the packs"
    )]
    NoRecord,
    #[error("the recovery key does not open the sealed record{0}")]
    Key(String),
    #[error("the zip is not valid: {0}")]
    Zip(String),
}

/// What a run wrote and what it could not vouch for.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Report {
    /// Rides written as a file of their own: the original in its own format, or
    /// the FIT file built from their rows where there is no original.
    pub rides_written: usize,
    /// Rides the packs hold only as the engine's own rows, with neither an
    /// original nor a FIT file built from those rows, so nothing of their own
    /// is written.
    pub rides_without_fit: Vec<String>,
    /// Whether `record.json` was written.
    pub record_written: bool,
    /// Whether `activity.json` was written: the recorded strength sessions the
    /// manifest's activity object holds, in the record's form.
    pub activity_written: bool,
    /// Whether `wellness.json` was written: the wellness rows of the library's
    /// wellness object, as the object holds them.
    pub wellness_written: bool,
    /// The name of the sealed record `record.json` was read from.
    pub record_used: String,
    /// How many older records of the same library were passed over.
    pub records_passed_over: usize,
    /// Folders under the output folder, one for each other library the recovery
    /// key opens a record of, named by its key id.
    pub other_libraries: Vec<String>,
    /// Objects that were refused, missing or contradicted the manifest. Each
    /// is a line for the athlete.
    pub problems: Vec<String>,
}

struct Object {
    name: String,
    bytes: Vec<u8>,
    /// The file's own modification time, where the input has one.
    modified: Option<std::time::SystemTime>,
}

fn io(path: &Path, e: std::io::Error) -> Error {
    Error::Io(path.display().to_string(), e)
}

fn read_limited(source: impl Read, name: &str) -> Result<Vec<u8>, Error> {
    let mut bytes = Vec::new();
    source
        .take(OBJECT_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| Error::Io(name.to_string(), e))?;
    if bytes.len() as u64 > OBJECT_LIMIT {
        return Err(Error::Zip(format!("{name} is over the size limit")));
    }
    Ok(bytes)
}

fn objects(input: &Path) -> Result<Vec<Object>, Error> {
    let meta = std::fs::metadata(input).map_err(|e| io(input, e))?;
    let name_of = |path: &Path| {
        path.file_name()
            .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
    };
    if meta.is_dir() {
        let mut out = Vec::new();
        for item in std::fs::read_dir(input).map_err(|e| io(input, e))? {
            let item = item.map_err(|e| io(input, e))?;
            let path = item.path();
            if !path.is_file() {
                continue;
            }
            let file = std::fs::File::open(&path).map_err(|e| io(&path, e))?;
            let modified = file.metadata().and_then(|m| m.modified()).ok();
            out.push(Object {
                name: name_of(&path),
                modified,
                bytes: read_limited(file, &path.display().to_string())?,
            });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        return Ok(out);
    }
    let file = std::fs::File::open(input).map_err(|e| io(input, e))?;
    let bytes = read_limited(&file, &input.display().to_string())?;
    if bytes.starts_with(b"PK") {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))
            .map_err(|e| Error::Zip(e.to_string()))?;
        let mut out = Vec::new();
        for at in 0..zip.len() {
            let entry = zip.by_index(at).map_err(|e| Error::Zip(e.to_string()))?;
            if entry.is_dir() {
                continue;
            }
            let full = entry
                .name()
                .map_err(|e| Error::Zip(e.to_string()))?
                .into_owned();
            let name = full.rsplit('/').next().unwrap_or_default().to_string();
            out.push(Object {
                bytes: read_limited(entry, &name)?,
                modified: None,
                name,
            });
        }
        return Ok(out);
    }
    Ok(vec![Object {
        name: name_of(input),
        bytes,
        modified: None,
    }])
}

/// The file a pack entry is written as beside its ride, and whether that file is
/// the ride's own, its original or the FIT file built from its rows. `None` for
/// the rows, which a restore reads, and for a built FIT file beside an original,
/// which the original replaces. The match names every kind with no wildcard, so
/// a kind added later is placed here by the compiler rather than left out.
fn written_as(key: &str, kind: EntryKind, kept: bool) -> Option<(String, bool)> {
    match kind {
        EntryKind::OriginalFit => Some((format!("{key}.fit"), true)),
        EntryKind::OriginalGpx => Some((format!("{key}.gpx"), true)),
        EntryKind::OriginalTcx => Some((format!("{key}.tcx"), true)),
        EntryKind::OriginalHealth => Some((format!("{key}.health.json"), true)),
        EntryKind::ActivityFit if kept => None,
        EntryKind::ActivityFit => Some((format!("{key}.fit"), true)),
        EntryKind::ExtraOriginalFit(n) => Some((format!("{key}-{n}.fit"), false)),
        EntryKind::ExtraOriginalGpx(n) => Some((format!("{key}-{n}.gpx"), false)),
        EntryKind::ExtraOriginalTcx(n) => Some((format!("{key}-{n}.tcx"), false)),
        EntryKind::ExtraOriginalHealth(n) => Some((format!("{key}-{n}.health.json"), false)),
        EntryKind::StreamsBin => None,
    }
}

fn record_json(plaintext: Vec<u8>) -> Result<Vec<u8>, String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(plaintext))
        .map_err(|e| format!("the record's zip is not valid: {e}"))?;
    let entry = zip
        .by_name("record.json")
        .map_err(|e| format!("the record holds no record.json: {e}"))?;
    read_limited(entry, "record.json").map_err(|e| e.to_string())
}

/// Write what `input` holds under `recovery_key` into the folder `out`.
///
/// A wrong key or an input with no record fails before anything is written. After
/// that a pack that is damaged, of another library or contradicted by the
/// manifest is named in the report and the rest still comes out.
///
/// # Errors
///
/// Fails when the input cannot be read, holds no record, or the key opens no
/// record in it, and when the output folder cannot be written.
pub fn unseal(input: &Path, recovery_key: &str, out: &Path) -> Result<Report, Error> {
    let found = objects(input)?;
    if found.is_empty() {
        return Err(Error::Nothing(input.display().to_string()));
    }
    let mut report = Report::default();
    let mut kinds: Sealed<'_> = Vec::new();
    for object in &found {
        match header(&object.bytes) {
            Ok(h) => kinds.push((object, h)),
            Err(SealError::NotSealed) => {}
            Err(e) => report.problems.push(format!("{}: {e}", object.name)),
        }
    }

    let mut records = Vec::new();
    let mut last_failure = String::new();
    for (object, h) in &kinds {
        if h.kind != Kind::Record {
            continue;
        }
        match open_with_recovery_key(&object.bytes, recovery_key) {
            Ok(opened) => records.push((*object, opened)),
            Err(e) => last_failure = format!(": {e}"),
        }
    }
    if records.is_empty() {
        return Err(if kinds.iter().any(|(_, h)| h.kind == Kind::Record) {
            Error::Key(last_failure)
        } else {
            Error::NoRecord
        });
    }

    let (mut libraries, passed_over) = newest_record_of_each_library(records);
    report.records_passed_over = passed_over;
    for (object, h) in &kinds {
        if h.kind != Kind::Record
            && !libraries
                .iter()
                .any(|(_, opened)| opened.sealing.key_id == h.key_id)
        {
            report.problems.push(format!(
                "{} belongs to another library and was left out",
                object.name
            ));
        }
    }

    std::fs::create_dir_all(out).map_err(|e| io(out, e))?;
    let (first_object, first) = libraries.remove(0);
    report.record_used = first_object.name.clone();
    write_library(&kinds, first_object, first, out, &mut report)?;
    for (object, opened) in libraries {
        let name = key_id_hex(opened.sealing.key_id);
        let folder = out.join(&name);
        std::fs::create_dir_all(&folder).map_err(|e| io(&folder, e))?;
        report.other_libraries.push(name);
        write_library(&kinds, object, opened, &folder, &mut report)?;
    }
    Ok(report)
}

fn key_id_hex(key_id: [u8; 8]) -> String {
    key_id.iter().map(|b| format!("{b:02x}")).collect()
}

/// The stamp a record's name carries, `veloq-backup-YYYY-MM-DD-HHMMSS`, which
/// sorts as time does.
fn stamp_of(name: &str) -> Option<&str> {
    let stamp = name.strip_prefix("veloq-backup-")?.get(..17)?;
    stamp
        .bytes()
        .enumerate()
        .all(|(at, b)| {
            if matches!(at, 4 | 7 | 10) {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
        .then_some(stamp)
}

/// Which of two records is newer: by the stamp in its name, else by the file's
/// own time, else by name.
fn newer(a: &Object, b: &Object) -> std::cmp::Ordering {
    (stamp_of(&a.name), a.modified, &a.name).cmp(&(stamp_of(&b.name), b.modified, &b.name))
}

type Opened<'a> = (&'a Object, crate::seal::Opened);

/// The newest record of each key id, newest library first, and how many older
/// records were passed over. This is the one place a record is chosen.
fn newest_record_of_each_library(records: Vec<Opened<'_>>) -> (Vec<Opened<'_>>, usize) {
    let total = records.len();
    let mut best: Vec<Opened<'_>> = Vec::new();
    for record in records {
        match best
            .iter_mut()
            .find(|(_, o)| o.sealing.key_id == record.1.sealing.key_id)
        {
            Some(held) if newer(record.0, held.0).is_gt() => *held = record,
            Some(_) => {}
            None => best.push(record),
        }
    }
    best.sort_by(|a, b| newer(b.0, a.0));
    let passed = total - best.len();
    (best, passed)
}

/// Write one library: its record, activity and wellness objects and its packs.
fn write_library(
    kinds: &Sealed<'_>,
    record: &Object,
    opened: crate::seal::Opened,
    out: &Path,
    report: &mut Report,
) -> Result<(), Error> {
    let key_id = opened.sealing.key_id;
    let dek = opened.sealing.dek.clone();
    match record_json(opened.plaintext) {
        Ok(json) => {
            let path = out.join("record.json");
            std::fs::write(&path, json).map_err(|e| io(&path, e))?;
            report.record_written = true;
        }
        Err(why) => report.problems.push(format!("{}: {why}", record.name)),
    }

    let manifest: Option<Manifest> = kinds
        .iter()
        .filter(|(_, h)| h.kind == Kind::Manifest && h.key_id == key_id)
        .find_map(|(object, _)| match read_manifest(&object.bytes, &dek) {
            Ok(m) => Some(m),
            Err(e) => {
                report.problems.push(format!("{}: {e}", object.name));
                None
            }
        });

    write_activity(kinds, &dek, key_id, manifest.as_ref(), out, report)?;
    write_wellness(kinds, &dek, key_id, out, report)?;
    write_packs(kinds, &dek, key_id, manifest.as_ref(), out, report)?;
    Ok(())
}

/// Write the wellness object of the library as `wellness.json`, or name it as a
/// problem when it does not open. The manifest does not list it, so a folder
/// with none gives no problem.
fn write_wellness(
    kinds: &Sealed<'_>,
    dek: &crate::seal::Dek,
    key_id: [u8; 8],
    out: &Path,
    report: &mut Report,
) -> Result<(), Error> {
    for (object, h) in kinds {
        if h.kind != Kind::Wellness {
            continue;
        }
        if h.key_id != key_id {
            continue;
        }
        match open_with_dek(&object.bytes, dek.clone()) {
            Ok(opened) => {
                let path = out.join("wellness.json");
                std::fs::write(&path, opened.plaintext).map_err(|e| io(&path, e))?;
                report.wellness_written = true;
            }
            Err(e) => report.problems.push(format!("{}: {e}", object.name)),
        }
    }
    Ok(())
}

/// Write the rows of the activity object the manifest lists as
/// `activity.json`, beside `record.json`, or name it as a problem when it is
/// missing or does not open.
fn write_activity(
    kinds: &Sealed<'_>,
    dek: &crate::seal::Dek,
    key_id: [u8; 8],
    manifest: Option<&Manifest>,
    out: &Path,
    report: &mut Report,
) -> Result<(), Error> {
    let Some(listed) = manifest.and_then(|m| m.activity.as_ref()) else {
        return Ok(());
    };
    let Some((object, _)) = kinds
        .iter()
        .find(|(o, h)| h.kind == Kind::Activity && h.key_id == key_id && o.name == listed.name)
    else {
        report
            .problems
            .push(format!("{} is listed but missing", listed.name));
        return Ok(());
    };
    let json = open_with_dek(&object.bytes, dek.clone())
        .map_err(|e| e.to_string())
        .and_then(|opened| record_json(opened.plaintext));
    match json {
        Ok(json) => {
            let path = out.join("activity.json");
            std::fs::write(&path, json).map_err(|e| io(&path, e))?;
            report.activity_written = true;
        }
        Err(why) => report.problems.push(format!("{}: {why}", object.name)),
    }
    Ok(())
}

type Sealed<'a> = Vec<(&'a Object, crate::seal::Header)>;

/// Write the rides of every pack that belongs to the library, checking each
/// against the manifest, and name every pack the manifest lists that was not
/// read.
fn write_packs(
    kinds: &Sealed<'_>,
    dek: &crate::seal::Dek,
    key_id: [u8; 8],
    manifest: Option<&Manifest>,
    out: &Path,
    report: &mut Report,
) -> Result<(), Error> {
    let mut seen = BTreeSet::new();
    for (object, h) in kinds {
        if h.kind != Kind::Pack {
            continue;
        }
        if h.key_id != key_id {
            continue;
        }
        let pack = match read_pack(&object.bytes, dek) {
            Ok(pack) => pack,
            Err(e) => {
                report.problems.push(format!("{}: {}", object.name, e));
                continue;
            }
        };
        seen.insert(object.name.clone());
        if let Some(listed) = manifest
            .as_ref()
            .and_then(|m| m.packs.iter().find(|p| p.name == object.name))
        {
            if let Err(e) = listed.verify_pack(&pack, object.bytes.len() as u64) {
                report.problems.push(format!("{}: {}", object.name, e));
            }
        } else if manifest.is_some() {
            report
                .problems
                .push(format!("{} is not listed in the manifest", object.name));
        }
        for ride in &pack.rides {
            let kept = ride
                .entries
                .iter()
                .any(|entry| entry.kind.original_format().is_some());
            let mut own = false;
            for entry in &ride.entries {
                let Some((name, is_own)) = written_as(&ride.key, entry.kind, kept) else {
                    continue;
                };
                let path = out.join(&name);
                std::fs::write(&path, &entry.bytes).map_err(|e| io(&path, e))?;
                own |= is_own;
            }
            if own {
                report.rides_written += 1;
            } else {
                report.rides_without_fit.push(ride.key.clone());
            }
        }
    }
    if let Some(manifest) = manifest {
        for listed in &manifest.packs {
            if !seen.contains(&listed.name) {
                report.problems.push(format!(
                    "{} is listed in the manifest ({} rides) and was not read",
                    listed.name, listed.rides
                ));
            }
        }
    }
    Ok(())
}
