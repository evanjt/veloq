//! A watch on the cable as a source of rides.
//!
//! The module that talks to the watch lists its files and copies the ones the
//! athlete asks for. The engine decides. [`answer`] takes the watch's listing
//! and says of each file whether the library holds it, probably holds it,
//! lacks it, or read it before and found it damaged on the watch. [`scan`]
//! scans the copies through the same staged import as any collection, under
//! the `watch` origin, and remembers each file it read by the watch's serial,
//! the folder and the name.
//!
//! The digest decides. A file remembered from the watch is held only while the
//! library holds the bytes that were read, and a scan classes each copy by its
//! digest whatever the listing said. A file gone from a listing changes
//! nothing, here or in the library.
//!
//! A copy holds the `Files` kind as its holder, as any file does: the holder is
//! keyed by the digest, and a watch's file is the same file wherever it is
//! copied from. Which watch it came from is `watch_files`, read by digest.

use super::{Halt, Scanned, now, write};
use crate::persistence::import_runs::{FfiImportReason, Origin, Refusal};
use crate::persistence::ride_identity::START_TOLERANCE_SECS;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use std::ops::ControlFlow;
use std::path::Path;
use veloq_import::fit::Closing;

/// The refusal detail of a copy that ends before its closing checksum. The
/// copy stopped early, so the watch's file is not marked by it.
pub(crate) const CUT: &str = "the file ends before its closing checksum";

/// The refusal detail of a whole file whose closing checksum does not match
/// it, which is damaged on the watch.
pub(crate) const DAMAGED: &str = "the file is whole and its closing checksum does not match it";

/// Why a FIT copied from a watch is refused before it is read, or `None` for a
/// file that ends on a checksum that matches it. The folder import has no such
/// rule, so it reads what it read before.
pub(crate) fn refusal_of(bytes: &[u8]) -> Option<Refusal> {
    match veloq_import::fit::closing(bytes) {
        Closing::Whole => None,
        Closing::Cut => Some(Refusal::with(FfiImportReason::Unreadable, CUT)),
        Closing::Mismatch => Some(Refusal::with(FfiImportReason::Unreadable, DAMAGED)),
    }
}

/// One file as the watch lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListedFile {
    /// The folder the watch keeps it in, such as `GARMIN/Activity`.
    pub folder: String,
    pub name: String,
    pub size: u64,
    /// When the watch says the file last changed, in Unix seconds, if it says.
    pub modified: Option<i64>,
}

impl ListedFile {
    /// Where a copy of the file sits below the staging directory: its folder
    /// and name joined with `/`, as the walk names an entry.
    fn staged_path(&self) -> String {
        let folder = self.folder.trim_matches('/');
        if folder.is_empty() {
            self.name.clone()
        } else {
            format!("{folder}/{}", self.name)
        }
    }

    /// The start the file's name gives, on the wall clock in seconds, for a
    /// name of the form `2026-12-20-07-31-02.fit`.
    fn named_start(&self) -> Option<i64> {
        let (stem, extension) = self.name.rsplit_once('.')?;
        if !extension.eq_ignore_ascii_case("fit") {
            return None;
        }
        chrono::NaiveDateTime::parse_from_str(stem, "%Y-%m-%d-%H-%M-%S")
            .ok()
            .map(|start| start.and_utc().timestamp())
    }

    /// When the file is from, for the newest-first order: its named start, else
    /// when the watch says it changed.
    fn when(&self) -> Option<i64> {
        self.named_start().or(self.modified)
    }
}

/// What the library has of one listed file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Standing {
    /// Read from this watch before, and the library holds its bytes.
    Held,
    /// Not read yet, and its name starts within a minute of a ride the library
    /// holds. Its header has not been read, so the import still decides.
    ProbablyHeld,
    /// The library has not read it and holds nothing at its start.
    New,
    /// Read before as a whole file whose closing checksum did not match it.
    Damaged,
}

/// One listed file and what the library has of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    pub file: ListedFile,
    pub standing: Standing,
    /// The row that holds it, or probably holds it.
    pub activity_id: Option<String>,
}

/// What the library has of each file `device` lists, newest first. Reads only.
pub fn answer(conn: &Connection, device: &str, files: &[ListedFile]) -> SqlResult<Vec<Answer>> {
    let mut answers = files
        .iter()
        .map(|file| answer_one(conn, device, file))
        .collect::<SqlResult<Vec<_>>>()?;
    answers.sort_by(|a, b| {
        b.file
            .when()
            .cmp(&a.file.when())
            .then_with(|| b.file.name.cmp(&a.file.name))
    });
    Ok(answers)
}

/// The library's own memory of one file of `device`.
struct Remembered {
    size: u64,
    modified: Option<i64>,
    sha256: String,
    damaged: bool,
}

fn remembered(conn: &Connection, device: &str, file: &ListedFile) -> SqlResult<Option<Remembered>> {
    conn.prepare_cached(
        "SELECT size, modified, sha256, damaged FROM watch_files
         WHERE device = ?1 AND folder = ?2 AND name = ?3",
    )?
    .query_row(params![device, file.folder, file.name], |row| {
        Ok(Remembered {
            size: u64::try_from(row.get::<_, i64>(0)?).unwrap_or(u64::MAX),
            modified: row.get(1)?,
            sha256: row.get(2)?,
            damaged: row.get::<_, i64>(3)? != 0,
        })
    })
    .optional()
}

fn answer_one(conn: &Connection, device: &str, file: &ListedFile) -> SqlResult<Answer> {
    let answer = |standing, activity_id| Answer {
        file: file.clone(),
        standing,
        activity_id,
    };
    // A file the watch rewrote since it was read is another file.
    let same = remembered(conn, device, file)?.filter(|was| {
        was.size == file.size
            && (was.modified.is_none() || file.modified.is_none() || was.modified == file.modified)
    });
    if let Some(was) = same {
        if was.damaged {
            return Ok(answer(Standing::Damaged, None));
        }
        if let Some(known) = super::scan::known(conn, &was.sha256)?
            && known.class == super::Class::Held
        {
            return Ok(answer(Standing::Held, known.activity_id));
        }
    }
    if let Some(start) = file.named_start() {
        let near: Option<String> = conn
            .prepare_cached(
                "SELECT activity_id FROM ride_identity
                 WHERE start_local BETWEEN ?1 - ?2 AND ?1 + ?2
                 ORDER BY ABS(start_local - ?1), activity_id LIMIT 1",
            )?
            .query_row(params![start, START_TOLERANCE_SECS], |row| row.get(0))
            .optional()?;
        if let Some(row) = near {
            return Ok(answer(Standing::ProbablyHeld, Some(row)));
        }
    }
    Ok(answer(Standing::New, None))
}

/// Remember each file of `files` that scan `run_id` read from `device`: its
/// size, time, digest and whether it was damaged on the watch. A copy the scan
/// found cut short, or whose size is not the listed one, is not the watch's
/// file and is not remembered. Returns how many were.
pub fn remember(
    conn: &Connection,
    device: &str,
    run_id: i64,
    files: &[ListedFile],
    now: i64,
) -> SqlResult<usize> {
    let mut stmt = conn.prepare(
        "SELECT path, size, sha256, reason_kind, reason FROM import_entries
         WHERE run_id = ?1 AND sha256 IS NOT NULL",
    )?;
    let entries = stmt
        .query_map([run_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let unreadable = Some(FfiImportReason::Unreadable.token());
    let mut kept = 0;
    for (path, size, sha256, kind, detail) in entries {
        let refused = kind.as_deref() == unreadable;
        if refused && detail.as_deref() == Some(CUT) {
            continue;
        }
        let damaged = refused && detail.as_deref() == Some(DAMAGED);
        let Some(file) = files
            .iter()
            .find(|file| file.staged_path() == path && i64::try_from(file.size).ok() == size)
        else {
            continue;
        };
        conn.prepare_cached(
            "INSERT OR REPLACE INTO watch_files
                 (device, folder, name, size, modified, sha256, damaged, run_id, read_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?
        .execute(params![
            device,
            file.folder,
            file.name,
            size,
            file.modified,
            sha256,
            damaged,
            run_id,
            now,
        ])?;
        kept += 1;
    }
    Ok(kept)
}

/// Scan the files copied from `device` into `path`, each at its folder and
/// name below it, as an import from the watch labelled `label`, and remember
/// what it read of each file of `files`. Stores no ride: the athlete's confirm
/// does, through the same staged import as any collection.
pub(crate) fn scan(
    install: u64,
    path: &Path,
    device: &str,
    label: Option<&str>,
    files: &[ListedFile],
    observe: &mut dyn FnMut(&super::scan::Reading) -> ControlFlow<()>,
) -> Result<Scanned, Halt> {
    let scanned = super::scan_collection_labelled(install, path, Origin::Watch, label, observe)?;
    let run_id = scanned.scan.run_id;
    match write(install, |e| remember(&e.db, device, run_id, files, now())) {
        Some(Ok(_)) => {}
        Some(Err(e)) => log::warn!("veloqrs: [import] the watch's files were not remembered: {e}"),
        None => log::warn!("veloqrs: [import] the watch's files were not remembered"),
    }
    Ok(scanned)
}
