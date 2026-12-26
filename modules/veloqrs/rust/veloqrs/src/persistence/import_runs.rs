//! Each import of files as a run, what became of each entry, and every file
//! the library has read.
//!
//! A run is one import of one collection: where it came from, what it walks
//! (the collection's digest), its state, the entry it goes on from and a count
//! per outcome. The row is written after each entry in the same transaction as
//! that entry's own row, so a kill leaves it at the last entry finished with
//! the counts that entry made, and the next start of the same collection goes
//! on from it.
//!
//! A file the library has read is kept by the full SHA-256 of its bytes with
//! the outcome and what it said about its ride, whatever run read it, so the
//! digest alone says whether a file is known.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use std::collections::HashMap;

/// Where an import came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// Files or an archive picked in the app.
    Picker,
    /// A folder the athlete keeps importing from.
    Folder,
    /// A file another app opened with this one.
    Opened,
    /// A file another app shared to this one.
    Share,
    /// A file sent from a linked browser.
    Link,
    /// A file sent from a computer.
    Computer,
    /// Files copied from a watch on the cable, each of which must end on a
    /// closing checksum that matches it.
    Watch,
}

impl Origin {
    const ALL: [Self; 7] = [
        Self::Picker,
        Self::Folder,
        Self::Opened,
        Self::Share,
        Self::Link,
        Self::Computer,
        Self::Watch,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::Picker => "picker",
            Self::Folder => "folder",
            Self::Opened => "opened",
            Self::Share => "share",
            Self::Link => "link",
            Self::Computer => "computer",
            Self::Watch => "watch",
        }
    }

    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|origin| origin.token() == token)
    }
}

/// Where a run stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunState {
    Scanning,
    Previewed,
    Running,
    Done,
    /// Ended by the athlete, or by a kill before a later run went on.
    Stopped,
    /// Ended because the collection or the library could not be used.
    Failed,
}

impl RunState {
    const ALL: [Self; 6] = [
        Self::Scanning,
        Self::Previewed,
        Self::Running,
        Self::Done,
        Self::Stopped,
        Self::Failed,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::Scanning => "scanning",
            Self::Previewed => "previewed",
            Self::Running => "running",
            Self::Done => "done",
            Self::Stopped => "stopped",
            Self::Failed => "failed",
        }
    }

    fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|state| state.token() == token)
    }
}

/// What became of one entry of a run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// Stored as a new row.
    Stored,
    /// Stored as a new row although more than one row could be its ride.
    Ambiguous,
    /// Its ride is a row the library holds under another key.
    Linked,
    /// The library already holds a row under its key.
    Held,
    /// A file of a format the import reads that holds no activity.
    NotActivity,
    /// A file the import does not read.
    Unsupported,
    /// A file that could not be read or did not decode.
    Unreadable,
}

impl Outcome {
    const ALL: [Self; 7] = [
        Self::Stored,
        Self::Ambiguous,
        Self::Linked,
        Self::Held,
        Self::NotActivity,
        Self::Unsupported,
        Self::Unreadable,
    ];

    /// The stored token, which is also the run's count column.
    pub fn token(self) -> &'static str {
        match self {
            Self::Stored => "stored",
            Self::Ambiguous => "ambiguous",
            Self::Linked => "linked",
            Self::Held => "held",
            Self::NotActivity => "not_activity",
            Self::Unsupported => "unsupported",
            Self::Unreadable => "unreadable",
        }
    }

    fn from_token(token: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|outcome| outcome.token() == token)
    }
}

/// The outcome a digest's record settles its file to, when the record holds
/// and the file is refused without being read again. Only the refusals that
/// follow from the file's bytes hold, since its type is a function of them.
/// Whether a file decodes is a function of the build that read it, so a
/// `did_not_decode` record holds for the build that wrote it and no other, and
/// a `not_stored` record holds for none: the store may have been full, and a
/// later build may have fixed the decoder. The scan and a direct import both
/// take their refusals from here, so one place owns which refusals last.
pub fn settled_refusal(seen: &Seen) -> Option<Outcome> {
    match Outcome::from_token(&seen.outcome)? {
        Outcome::NotActivity => Some(Outcome::NotActivity),
        Outcome::Unsupported => Some(Outcome::Unsupported),
        Outcome::Unreadable => {
            let did_not_decode =
                seen.reason.as_ref().map(|r| r.reason) == Some(FfiImportReason::DidNotDecode);
            let same_build = seen.build.as_deref() == Some(env!("CARGO_PKG_VERSION"));
            (did_not_decode && same_build).then_some(Outcome::Unreadable)
        }
        Outcome::Stored | Outcome::Ambiguous | Outcome::Linked | Outcome::Held => None,
    }
}

/// The engine build a record's `meta_json` names, if it names one.
fn build_of(meta: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(meta)
        .ok()?
        .get("build")?
        .as_str()
        .map(str::to_owned)
}

/// The `meta_json` a record is written with: the engine build writing it.
fn written_by_this_build() -> String {
    serde_json::json!({ "build": env!("CARGO_PKG_VERSION") }).to_string()
}

/// Why a file did not become a ride. The import records the token, and every
/// screen words it in the athlete's language.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportReason {
    /// A FIT whose file type is not an activity: a course, a workout, a
    /// monitoring file.
    NotActivity,
    /// A GPX or TCX with no timed recording: a planned route or a course.
    Route,
    /// The file's bytes are not the ones its scan read.
    ChangedSinceScan,
    /// Reading the file ended the app twice, so it is not read again.
    LeftOut,
    /// The file's bytes could not be read out of the collection.
    Unreadable,
    /// The file was read and did not decode.
    DidNotDecode,
    /// The file decoded and the library would not store it.
    NotStored,
    /// The file is in an archive under a password the import cannot take.
    Encrypted,
    /// The file, or the archive holding it, is past what the import reads.
    TooLarge,
    /// The archive stores the file in a way the import does not read.
    UnsupportedFormat,
}

impl FfiImportReason {
    pub const ALL: [Self; 10] = [
        Self::NotActivity,
        Self::Route,
        Self::ChangedSinceScan,
        Self::LeftOut,
        Self::Unreadable,
        Self::DidNotDecode,
        Self::NotStored,
        Self::Encrypted,
        Self::TooLarge,
        Self::UnsupportedFormat,
    ];

    /// The stored token.
    pub fn token(self) -> &'static str {
        match self {
            Self::NotActivity => "not_activity",
            Self::Route => "route",
            Self::ChangedSinceScan => "changed_since_scan",
            Self::LeftOut => "left_out",
            Self::Unreadable => "unreadable",
            Self::DidNotDecode => "did_not_decode",
            Self::NotStored => "not_stored",
            Self::Encrypted => "encrypted",
            Self::TooLarge => "too_large",
            Self::UnsupportedFormat => "unsupported_format",
        }
    }

    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|reason| reason.token() == token)
    }
}

/// Why one file was refused: its reason, and what the failure itself said
/// when it said more than the reason does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    pub reason: FfiImportReason,
    /// The failure's own words, kept for a report and never shown as the
    /// reason.
    pub detail: Option<String>,
}

impl Refusal {
    /// A refusal the reason says all of.
    pub fn of(reason: FfiImportReason) -> Self {
        Self {
            reason,
            detail: None,
        }
    }

    /// The refusal for a file the walk could not read: its cause as the
    /// reason, and the failure's words kept as detail only when the cause says
    /// less than they do.
    pub fn of_failure(failure: veloq_import::walk::Failure) -> Self {
        use veloq_import::walk::Cause;
        match failure.cause {
            Cause::Encrypted => Self::of(FfiImportReason::Encrypted),
            Cause::TooLarge => Self::of(FfiImportReason::TooLarge),
            Cause::UnsupportedFormat => {
                Self::with(FfiImportReason::UnsupportedFormat, failure.detail)
            }
            Cause::Other => Self::with(FfiImportReason::Unreadable, failure.detail),
        }
    }

    /// A refusal with the failure's own words.
    pub fn with(reason: FfiImportReason, detail: impl Into<String>) -> Self {
        Self {
            reason,
            detail: Some(detail.into()),
        }
    }

    /// The refusal a row holds as its `reason_kind` and `reason` columns. A
    /// token this build does not know, or a detail with no token, reads as
    /// unreadable, so no refused file is listed with no reason.
    pub(crate) fn from_columns(kind: Option<String>, detail: Option<String>) -> Option<Self> {
        match kind.as_deref().map(FfiImportReason::from_token) {
            Some(Some(reason)) => Some(Self { reason, detail }),
            Some(None) => Some(Self {
                reason: FfiImportReason::Unreadable,
                detail,
            }),
            None => detail.map(|detail| Self::with(FfiImportReason::Unreadable, detail)),
        }
    }

    /// The `reason_kind` column of `refusal`.
    fn kind_of(refusal: Option<&Self>) -> Option<&'static str> {
        refusal.map(|refusal| refusal.reason.token())
    }

    /// The `reason` column of `refusal`.
    fn detail_of(refusal: Option<&Self>) -> Option<&str> {
        refusal.and_then(|refusal| refusal.detail.as_deref())
    }
}

/// A run's count of entries per outcome. Each entry is counted once.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Counts {
    pub stored: u32,
    pub ambiguous: u32,
    pub linked: u32,
    pub held: u32,
    pub not_activity: u32,
    pub unsupported: u32,
    pub unreadable: u32,
    /// Entries whose bytes an earlier entry of the run held, which have no
    /// outcome of their own.
    pub copies: u32,
}

impl Counts {
    /// Every entry the run has read.
    pub fn seen(&self) -> u32 {
        self.stored
            + self.ambiguous
            + self.linked
            + self.held
            + self.not_activity
            + self.unsupported
            + self.unreadable
            + self.copies
    }
}

/// One run as its row holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Run {
    pub id: i64,
    pub origin: String,
    pub label: Option<String>,
    pub collection_digest: Option<String>,
    /// Where the collection was read, `None` for a run written before the
    /// path was kept.
    pub path: Option<String>,
    /// Whether the run was scanned before anything was stored, so going on
    /// with it stores what its scan classed rather than walking it again.
    pub scanned: bool,
    pub state: RunState,
    pub halt_reason: Option<String>,
    /// The collection's entries, once a walk has reached its end.
    pub total_entries: Option<u32>,
    /// The number of the next entry to read.
    pub next_entry: u64,
    pub counts: Counts,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    /// The days of wellness the run stored from the collection's export files.
    pub wellness_days: u32,
    /// The days of wellness the collection's export files held when the run
    /// last read them, by its scan or its import.
    pub wellness_found: u32,
    /// Whether that read stopped before the end of the export files.
    pub wellness_unread: bool,
}

/// What a file said about its ride, kept beside its digest.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FileFacts {
    pub file_type: Option<String>,
    pub start_utc: Option<i64>,
    pub start_local: Option<i64>,
    pub sport: Option<String>,
    pub elapsed_s: Option<i64>,
    /// The ride's length in metres.
    pub distance_m: Option<f64>,
    pub device_serial: Option<u64>,
    pub created_unix: Option<i64>,
}

/// One entry of a run as it is recorded.
#[derive(Debug, Clone, PartialEq)]
pub struct EntryRecord {
    /// The entry's number in the collection's walk.
    pub idx: u64,
    /// The entry as the collection names it.
    pub path: String,
    pub size: Option<u64>,
    /// The hex SHA-256 of its bytes, `None` when they were not read.
    pub sha256: Option<String>,
    pub outcome: Outcome,
    /// The row it stored or linked to.
    pub activity_id: Option<String>,
    pub reason: Option<Refusal>,
    pub facts: FileFacts,
    /// The held rows a ride stored beside them could also be.
    pub rivals: Vec<String>,
    /// The entry of the run that first held the same bytes, when this one is
    /// a copy of it. A copy is recorded with no outcome and counted as a copy.
    pub copy_of: Option<u64>,
}

/// An entry of a run as a list of them reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListedEntry {
    pub idx: u64,
    pub path: String,
    pub sha256: Option<String>,
    pub outcome: Option<Outcome>,
    pub activity_id: Option<String>,
    pub reason: Option<Refusal>,
}

/// A file the library has read, by its digest.
#[derive(Debug, Clone, PartialEq)]
pub struct Seen {
    pub sha256: String,
    pub outcome: String,
    pub activity_id: Option<String>,
    pub reason: Option<Refusal>,
    pub facts: FileFacts,
    pub run_id: Option<i64>,
    pub seen_at: i64,
    /// The engine build that wrote the record, `None` for one written before
    /// builds were kept.
    pub build: Option<String>,
}

fn count(value: i64) -> u32 {
    u32::try_from(value.max(0)).unwrap_or(u32::MAX)
}

const RUN_COLUMNS: &str = "id, origin, label, collection_digest, state, halt_reason, \
     total_entries, next_entry, stored, ambiguous, linked, held, not_activity, unsupported, \
     unreadable, started_at, ended_at, path, scanned_at IS NOT NULL, wellness_days, \
     wellness_found, wellness_unread, copies";

/// The columns `RUN_COLUMNS` names, so a read that selects more after them
/// finds its own.
const RUN_COLUMN_COUNT: usize = 23;

fn run_of(row: &rusqlite::Row<'_>) -> SqlResult<Run> {
    let state: String = row.get(4)?;
    Ok(Run {
        id: row.get(0)?,
        origin: row.get(1)?,
        label: row.get(2)?,
        collection_digest: row.get(3)?,
        state: RunState::from_token(&state).unwrap_or(RunState::Failed),
        halt_reason: row.get(5)?,
        total_entries: row.get::<_, Option<i64>>(6)?.map(count),
        next_entry: u64::try_from(row.get::<_, i64>(7)?.max(0)).unwrap_or(0),
        counts: Counts {
            stored: count(row.get(8)?),
            ambiguous: count(row.get(9)?),
            linked: count(row.get(10)?),
            held: count(row.get(11)?),
            not_activity: count(row.get(12)?),
            unsupported: count(row.get(13)?),
            unreadable: count(row.get(14)?),
            copies: count(row.get(22)?),
        },
        started_at: row.get(15)?,
        ended_at: row.get(16)?,
        path: row.get(17)?,
        scanned: row.get(18)?,
        wellness_days: count(row.get(19)?),
        wellness_found: count(row.get(20)?),
        wellness_unread: row.get(21)?,
    })
}

fn signed(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

/// The run that walks the collection of `digest` read at `path`: the latest
/// one of it that has not finished, set running again, or else a new one.
/// Returns its id and the entry it goes on from.
pub fn open_run(
    conn: &Connection,
    origin: Origin,
    label: Option<&str>,
    digest: &str,
    path: &str,
    now: i64,
) -> SqlResult<(i64, u64)> {
    let unfinished: Option<(i64, i64)> = conn
        .query_row(
            "SELECT id, next_entry FROM import_runs
             WHERE collection_digest = ?1 AND state IN ('running', 'stopped', 'failed')
               AND scanned_at IS NULL
             ORDER BY id DESC LIMIT 1",
            [digest],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    if let Some((id, next)) = unfinished {
        conn.execute(
            "UPDATE import_runs
             SET state = 'running', halt_reason = NULL, ended_at = NULL, path = ?2
             WHERE id = ?1",
            params![id, path],
        )?;
        return Ok((id, u64::try_from(next.max(0)).unwrap_or(0)));
    }
    conn.execute(
        "INSERT INTO import_runs
             (origin, label, collection_digest, path, state, started_at, confirmed_at)
         VALUES (?1, ?2, ?3, ?4, 'running', ?5, ?5)",
        params![origin.token(), label, digest, path, now],
    )?;
    Ok((conn.last_insert_rowid(), 0))
}

/// Record one entry of run `run_id`: its row, its file by digest, its count
/// and the run's next entry. The caller holds the transaction, so the four
/// land together.
pub fn record_entry(
    conn: &Connection,
    run_id: i64,
    entry: &EntryRecord,
    now: i64,
) -> SqlResult<()> {
    // An entry a scan recorded keeps its class and what the scan read of it.
    let outcome = entry.copy_of.is_none().then(|| entry.outcome.token());
    conn.prepare_cached(
        "INSERT INTO import_entries
             (run_id, idx, path, size, sha256, outcome, reason_kind, reason, rivals, copy_of)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT (run_id, idx) DO UPDATE SET
             path = excluded.path, size = excluded.size, sha256 = excluded.sha256,
             outcome = excluded.outcome, reason_kind = excluded.reason_kind,
             reason = excluded.reason, copy_of = excluded.copy_of,
             rivals = CASE WHEN excluded.outcome IN ('stored', 'ambiguous')
                           THEN excluded.rivals ELSE import_entries.rivals END",
    )?
    .execute(params![
        run_id,
        signed(entry.idx),
        entry.path,
        entry.size.map(signed),
        entry.sha256,
        outcome,
        Refusal::kind_of(entry.reason.as_ref()),
        Refusal::detail_of(entry.reason.as_ref()),
        joined(&entry.rivals),
        entry.copy_of.map(signed),
    ])?;
    if let Some(sha256) = &entry.sha256
        && entry.copy_of.is_none()
    {
        note_seen(conn, run_id, sha256, entry, now)?;
    }
    // The column is the outcome's own token, one of a fixed set, or the
    // run's count of copies.
    let column = outcome.unwrap_or("copies");
    conn.execute(
        &format!(
            "UPDATE import_runs SET {column} = {column} + 1, next_entry = ?2,
                 walk_starts = 0, attempt_entry = NULL, attempts = 0
             WHERE id = ?1"
        ),
        params![run_id, signed(entry.idx + 1)],
    )?;
    Ok(())
}

/// Keep a file the run read under its digest. A file the library already held
/// says nothing new about itself, so it keeps what an earlier read recorded.
fn note_seen(
    conn: &Connection,
    run_id: i64,
    sha256: &str,
    entry: &EntryRecord,
    now: i64,
) -> SqlResult<()> {
    let outcome = match entry.outcome {
        Outcome::Held => "stored",
        other => other.token(),
    };
    let facts = &entry.facts;
    let refresh = if entry.outcome == Outcome::Held {
        "run_id = excluded.run_id, seen_at = excluded.seen_at"
    } else {
        "outcome = excluded.outcome,
         activity_id = excluded.activity_id,
         file_type = coalesce(excluded.file_type, file_type),
         start_utc = coalesce(excluded.start_utc, start_utc),
         start_local = coalesce(excluded.start_local, start_local),
         sport = coalesce(excluded.sport, sport),
         elapsed_s = coalesce(excluded.elapsed_s, elapsed_s),
         device_serial = coalesce(excluded.device_serial, device_serial),
         created_unix = coalesce(excluded.created_unix, created_unix),
         reason_kind = excluded.reason_kind,
         reason = excluded.reason,
         meta_json = excluded.meta_json,
         run_id = excluded.run_id,
         seen_at = excluded.seen_at"
    };
    conn.prepare_cached(&format!(
        "INSERT INTO import_seen
             (sha256, outcome, activity_id, file_type, start_utc, start_local, sport,
              elapsed_s, device_serial, created_unix, reason_kind, reason, run_id, seen_at,
              meta_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT (sha256) DO UPDATE SET {refresh}"
    ))?
    .execute(params![
        sha256,
        outcome,
        entry.activity_id,
        facts.file_type,
        facts.start_utc,
        facts.start_local,
        facts.sport,
        facts.elapsed_s,
        facts.device_serial.map(signed),
        facts.created_unix,
        Refusal::kind_of(entry.reason.as_ref()),
        Refusal::detail_of(entry.reason.as_ref()),
        run_id,
        now,
        written_by_this_build(),
    ])?;
    Ok(())
}

/// End run `run_id` in `state`. A run that is done has walked every entry, so
/// its next entry is the collection's total, unless its scan counted them.
pub fn end_run(
    conn: &Connection,
    run_id: i64,
    state: RunState,
    halt_reason: Option<&str>,
    now: i64,
) -> SqlResult<()> {
    conn.execute(
        "UPDATE import_runs
         SET state = ?2, halt_reason = ?3, ended_at = ?4, walk_starts = 0,
             total_entries = CASE WHEN ?2 = 'done' THEN coalesce(total_entries, next_entry)
                                   ELSE total_entries END
         WHERE id = ?1",
        params![run_id, state.token(), halt_reason, now],
    )?;
    Ok(())
}

/// How a walk of a run goes, read from what the walks the process ended left
/// on the run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WalkPlan {
    /// Walk the run. `careful` marks each entry before it is read and writes
    /// it as soon as it is read, so a kill names the entry that caused it.
    /// `skip` is an entry begun twice and never finished, recorded unreadable
    /// without being decoded.
    Go { careful: bool, skip: Option<u64> },
    /// Two walks ended before any entry was begun, so a third would end the
    /// same way. The run is stopped.
    Stop,
}

/// Note that a walk of run `run_id` begins, and say how it goes. A walk that
/// follows one that ended with nothing written is careful; one that follows
/// two that ended before an entry was marked stops the run.
pub fn begin_walk(conn: &Connection, run_id: i64) -> SqlResult<WalkPlan> {
    let (starts, marked, attempts): (i64, Option<i64>, i64) = conn.query_row(
        "SELECT walk_starts, attempt_entry, attempts FROM import_runs WHERE id = ?1",
        [run_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    if let Some(entry) = marked
        && attempts >= UNFINISHED_ATTEMPTS
    {
        conn.execute(
            "UPDATE import_runs SET walk_starts = walk_starts + 1 WHERE id = ?1",
            [run_id],
        )?;
        return Ok(WalkPlan::Go {
            careful: true,
            skip: Some(u64::try_from(entry.max(0)).unwrap_or(0)),
        });
    }
    if starts >= UNMARKED_STARTS && marked.is_none() {
        conn.execute(
            "UPDATE import_runs SET walk_starts = 0 WHERE id = ?1",
            [run_id],
        )?;
        return Ok(WalkPlan::Stop);
    }
    conn.execute(
        "UPDATE import_runs SET walk_starts = walk_starts + 1 WHERE id = ?1",
        [run_id],
    )?;
    Ok(WalkPlan::Go {
        careful: starts >= 1 || marked.is_some(),
        skip: None,
    })
}

/// Times an entry may be begun and not finished before it is left out.
const UNFINISHED_ATTEMPTS: i64 = 2;

/// Walks that may end with no entry marked before the run is stopped.
const UNMARKED_STARTS: i64 = 2;

/// Note, before its bytes are decoded, that entry `idx` of run `run_id` is
/// about to be read. The note stays until the entry is recorded.
pub fn mark_entry(conn: &Connection, run_id: i64, idx: u64) -> SqlResult<()> {
    conn.prepare_cached(
        "UPDATE import_runs
         SET attempts = CASE WHEN attempt_entry = ?2 THEN attempts + 1 ELSE 1 END,
             attempt_entry = ?2
         WHERE id = ?1",
    )?
    .execute(params![run_id, signed(idx)])?;
    Ok(())
}

/// Run `run_id`, `None` when there is no such run.
pub fn run(conn: &Connection, run_id: i64) -> SqlResult<Option<Run>> {
    conn.query_row(
        &format!("SELECT {RUN_COLUMNS} FROM import_runs WHERE id = ?1"),
        [run_id],
        run_of,
    )
    .optional()
}

/// A run a job was walking when the process ended, which no later job has
/// taken up: the latest run still marked running, or a scan still marked
/// scanning, that names where its collection was read, with the origin it
/// came through.
pub fn left_running(conn: &Connection) -> SqlResult<Option<(Run, Origin)>> {
    let run = conn
        .query_row(
            &format!(
                "SELECT {RUN_COLUMNS} FROM import_runs
                 WHERE state IN ('running', 'scanning') AND path IS NOT NULL
                 ORDER BY id DESC LIMIT 1"
            ),
            [],
            run_of,
        )
        .optional()?;
    Ok(run.and_then(|run| Origin::from_token(&run.origin).map(|origin| (run, origin))))
}

/// The entry of run `run_id` that first held each file it has read, with the
/// class a scan gave it, so a resumed walk still counts the same bytes again
/// as a copy of that entry.
pub fn first_copies(
    conn: &Connection,
    run_id: i64,
) -> SqlResult<HashMap<String, (u64, Option<Class>)>> {
    let mut stmt = conn.prepare_cached(
        "SELECT sha256, idx, class FROM import_entries
         WHERE run_id = ?1 AND sha256 IS NOT NULL AND copy_of IS NULL",
    )?;
    stmt.query_map([run_id], |row| {
        let class: Option<String> = row.get(2)?;
        Ok((
            row.get::<_, String>(0)?,
            (
                u64::try_from(row.get::<_, i64>(1)?.max(0)).unwrap_or(0),
                class.as_deref().and_then(Class::from_token),
            ),
        ))
    })?
    .collect()
}

/// The run started last, `None` when no import has run.
pub fn latest(conn: &Connection) -> SqlResult<Option<Run>> {
    conn.query_row(
        &format!("SELECT {RUN_COLUMNS} FROM import_runs ORDER BY id DESC LIMIT 1"),
        [],
        run_of,
    )
    .optional()
}

fn listed_of(row: &rusqlite::Row<'_>) -> SqlResult<ListedEntry> {
    let outcome: Option<String> = row.get(3)?;
    Ok(ListedEntry {
        idx: u64::try_from(row.get::<_, i64>(0)?.max(0)).unwrap_or(0),
        path: row.get(1)?,
        sha256: row.get(2)?,
        outcome: outcome.as_deref().and_then(Outcome::from_token),
        activity_id: row.get(4)?,
        reason: Refusal::from_columns(row.get(6)?, row.get(5)?),
    })
}

/// The first `limit` entries of run `run_id` with one of `outcomes`, in walk
/// order, with the row each stored or linked to.
///
/// Each outcome is read on its own, in walk order from the
/// `(run_id, outcome, idx)` index, and the reads are merged: one query over
/// all the outcomes is planned as a walk of the whole run, which costs a poll
/// the size of the collection.
pub fn entries_with(
    conn: &Connection,
    run_id: i64,
    outcomes: &[Outcome],
    limit: usize,
) -> SqlResult<Vec<ListedEntry>> {
    let mut stmt = conn.prepare_cached(
        "SELECT e.idx, e.path, e.sha256, e.outcome, s.activity_id, e.reason, e.reason_kind
         FROM import_entries e INDEXED BY import_entries_by_outcome
         LEFT JOIN import_seen s ON s.sha256 = e.sha256
         WHERE e.run_id = ?1 AND e.outcome = ?2
         ORDER BY e.idx LIMIT ?3",
    )?;
    let limit = i64::try_from(limit).unwrap_or(i64::MAX);
    let mut listed = Vec::new();
    for outcome in outcomes {
        let rows = stmt.query_map(params![run_id, outcome.token(), limit], listed_of)?;
        for row in rows {
            listed.push(row?);
        }
    }
    listed.sort_by_key(|entry| entry.idx);
    listed.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    Ok(listed)
}

/// The entry of run `run_id` recorded last, `None` before its first.
pub fn last_entry(conn: &Connection, run_id: i64) -> SqlResult<Option<ListedEntry>> {
    conn.query_row(
        "SELECT e.idx, e.path, e.sha256, e.outcome, s.activity_id, e.reason, e.reason_kind
         FROM import_entries e LEFT JOIN import_seen s ON s.sha256 = e.sha256
         WHERE e.run_id = ?1 ORDER BY e.idx DESC LIMIT 1",
        [run_id],
        listed_of,
    )
    .optional()
}

/// The file whose bytes have the hex SHA-256 `sha256`, when the library has
/// read it.
pub fn seen(conn: &Connection, sha256: &str) -> SqlResult<Option<Seen>> {
    conn.query_row(
        "SELECT sha256, outcome, activity_id, reason, file_type, start_utc, start_local,
                sport, elapsed_s, device_serial, created_unix, run_id, seen_at, reason_kind,
                meta_json
         FROM import_seen WHERE sha256 = ?1",
        [sha256],
        |row| {
            Ok(Seen {
                sha256: row.get(0)?,
                outcome: row.get(1)?,
                activity_id: row.get(2)?,
                reason: Refusal::from_columns(row.get(13)?, row.get(3)?),
                facts: FileFacts {
                    file_type: row.get(4)?,
                    start_utc: row.get(5)?,
                    start_local: row.get(6)?,
                    sport: row.get(7)?,
                    elapsed_s: row.get(8)?,
                    distance_m: None,
                    device_serial: row
                        .get::<_, Option<i64>>(9)?
                        .and_then(|v| u64::try_from(v).ok()),
                    created_unix: row.get(10)?,
                },
                run_id: row.get(11)?,
                seen_at: row.get(12)?,
                build: row
                    .get::<_, Option<String>>(14)?
                    .and_then(|meta| build_of(&meta)),
            })
        },
    )
    .optional()
}

/// What a scan found an entry to be, before anything is stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Class {
    /// A ride the library does not hold: confirming stores it.
    New,
    /// A ride the library holds under another row: confirming links the file
    /// to that row and fills only what the row lacks.
    Enhances,
    /// The same file is already in the library.
    Held,
    /// A file of a format the import reads that holds no activity.
    NotActivity,
    /// A file the import does not read.
    Unsupported,
    /// A file that could not be read or did not decode.
    Unreadable,
}

impl Class {
    pub const ALL: [Self; 6] = [
        Self::New,
        Self::Enhances,
        Self::Held,
        Self::NotActivity,
        Self::Unsupported,
        Self::Unreadable,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::New => "new",
            Self::Enhances => "enhances",
            Self::Held => "held",
            Self::NotActivity => "not_activity",
            Self::Unsupported => "unsupported",
            Self::Unreadable => "unreadable",
        }
    }

    fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|class| class.token() == token)
    }

    /// The outcome an entry confirming leaves alone is recorded with.
    fn settled_outcome(self) -> Option<Outcome> {
        match self {
            Self::New | Self::Enhances => None,
            Self::Held => Some(Outcome::Held),
            Self::NotActivity => Some(Outcome::NotActivity),
            Self::Unsupported => Some(Outcome::Unsupported),
            Self::Unreadable => Some(Outcome::Unreadable),
        }
    }
}

/// A scanned run's count of entries per class.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ClassCounts {
    pub new: u32,
    pub enhances: u32,
    pub held: u32,
    pub not_activity: u32,
    pub unsupported: u32,
    pub unreadable: u32,
    /// Entries whose bytes an earlier entry of the run held. Each carries its
    /// first copy's class and is counted here alone.
    pub copies: u32,
}

impl ClassCounts {
    fn slot(&mut self, class: Class) -> &mut u32 {
        match class {
            Class::New => &mut self.new,
            Class::Enhances => &mut self.enhances,
            Class::Held => &mut self.held,
            Class::NotActivity => &mut self.not_activity,
            Class::Unsupported => &mut self.unsupported,
            Class::Unreadable => &mut self.unreadable,
        }
    }

    pub fn add(&mut self, class: Class) {
        *self.slot(class) += 1;
    }

    /// Count one scanned entry: a copy as a copy, any other in its class.
    pub fn note(&mut self, entry: &ScannedEntry) {
        if entry.copy_of.is_some() {
            self.copies += 1;
        } else {
            self.add(entry.class);
        }
    }

    /// The count of `class`.
    pub fn of(&self, class: Class) -> u32 {
        let mut copy = *self;
        *copy.slot(class)
    }

    pub fn total(&self) -> u32 {
        self.new
            + self.enhances
            + self.held
            + self.not_activity
            + self.unsupported
            + self.unreadable
            + self.copies
    }
}

/// One entry as a scan records it.
#[derive(Debug, Clone, PartialEq)]
pub struct ScannedEntry {
    pub idx: u64,
    pub path: String,
    pub size: Option<u64>,
    /// The hex SHA-256 of its bytes, `None` when they were not read.
    pub sha256: Option<String>,
    pub class: Class,
    /// The row the file is held as, or the row it enhances.
    pub activity_id: Option<String>,
    /// What the file would give the row it enhances: `original`, `track`,
    /// `series`.
    pub adds: Vec<String>,
    /// The held rows a file placed as new could also be.
    pub rivals: Vec<String>,
    pub reason: Option<Refusal>,
    pub facts: FileFacts,
    /// The name the collection's index gives the ride, when it lists it.
    pub listed_name: Option<String>,
    /// The entry of the run that first held the same bytes, when this one is
    /// a copy of it. A copy carries that entry's class and is counted as a
    /// copy alone.
    pub copy_of: Option<u64>,
}

/// Activity ids as one comma-separated column, `None` for none.
fn joined(ids: &[String]) -> Option<String> {
    (!ids.is_empty()).then(|| ids.join(","))
}

/// Start a scan of the collection of `digest`, read at `path`, as a run of its
/// own. Returns its id.
pub fn open_scan(
    conn: &Connection,
    origin: Origin,
    label: Option<&str>,
    path: &str,
    digest: &str,
    now: i64,
) -> SqlResult<i64> {
    conn.execute(
        "INSERT INTO import_runs (origin, label, path, collection_digest, state, started_at)
         VALUES (?1, ?2, ?3, ?4, 'scanning', ?5)",
        params![origin.token(), label, path, digest, now],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Record one scanned entry of run `run_id`. A file whose class is final
/// (not an activity, unreadable) is kept under its digest as well, and a file
/// already held is noted as read again, so a later scan skips it by its digest.
pub fn record_scanned(
    conn: &Connection,
    run_id: i64,
    entry: &ScannedEntry,
    now: i64,
) -> SqlResult<()> {
    let adds = (!entry.adds.is_empty()).then(|| entry.adds.join(","));
    let rivals = joined(&entry.rivals);
    conn.prepare_cached(
        "INSERT OR REPLACE INTO import_entries
             (run_id, idx, path, size, sha256, class, activity_id, start_utc, sport, adds,
              reason, start_local, elapsed_s, distance_m, rivals, listed_name, reason_kind,
              copy_of)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
    )?
    .execute(params![
        run_id,
        signed(entry.idx),
        entry.path,
        entry.size.map(signed),
        entry.sha256,
        entry.class.token(),
        entry.activity_id,
        entry.facts.start_utc,
        entry.facts.sport,
        adds,
        Refusal::detail_of(entry.reason.as_ref()),
        entry.facts.start_local,
        entry.facts.elapsed_s,
        entry.facts.distance_m,
        rivals,
        entry.listed_name,
        Refusal::kind_of(entry.reason.as_ref()),
        entry.copy_of.map(signed),
    ])?;
    conn.prepare_cached(
        "UPDATE import_runs SET next_entry = ?2, walk_starts = 0, attempt_entry = NULL, attempts = 0
         WHERE id = ?1",
    )?
        .execute(params![run_id, signed(entry.idx.saturating_add(1))])?;
    let Some(sha256) = &entry.sha256 else {
        return Ok(());
    };
    if entry.copy_of.is_some() {
        return Ok(());
    }
    let outcome = match entry.class {
        Class::NotActivity => Outcome::NotActivity,
        Class::Unreadable => Outcome::Unreadable,
        Class::Held => Outcome::Held,
        Class::New | Class::Enhances | Class::Unsupported => return Ok(()),
    };
    let record = EntryRecord {
        idx: entry.idx,
        path: entry.path.clone(),
        size: entry.size,
        sha256: Some(sha256.clone()),
        outcome,
        activity_id: entry.activity_id.clone(),
        reason: entry.reason.clone(),
        facts: entry.facts.clone(),
        rivals: Vec::new(),
        copy_of: None,
    };
    note_seen(conn, run_id, sha256, &record, now)
}

/// End the scan of run `run_id`: it is previewed, with `total` entries.
pub fn end_scan(conn: &Connection, run_id: i64, total: u64, now: i64) -> SqlResult<()> {
    conn.execute(
        "UPDATE import_runs SET state = 'previewed', scanned_at = ?2, total_entries = ?3,
             walk_starts = 0, attempt_entry = NULL, attempts = 0
         WHERE id = ?1",
        params![run_id, now, signed(total)],
    )?;
    Ok(())
}

/// Note on run `run_id` the days of wellness its collection's export files
/// held when it read them, and whether that read stopped early.
pub fn set_wellness_found(
    conn: &Connection,
    run_id: i64,
    days: u32,
    unread: bool,
) -> SqlResult<()> {
    conn.execute(
        "UPDATE import_runs SET wellness_found = ?2, wellness_unread = ?3 WHERE id = ?1",
        params![run_id, days, unread],
    )?;
    Ok(())
}

/// Note on run `run_id` the days of wellness it stored.
pub fn set_wellness_days(conn: &Connection, run_id: i64, days: u32) -> SqlResult<()> {
    conn.execute(
        "UPDATE import_runs SET wellness_days = ?2 WHERE id = ?1",
        params![run_id, days],
    )?;
    Ok(())
}

/// Run `run_id`'s entries counted by class, and its copies apart.
pub fn class_counts(conn: &Connection, run_id: i64) -> SqlResult<ClassCounts> {
    let mut counts = ClassCounts::default();
    let mut stmt = conn.prepare_cached(
        "SELECT class, copy_of IS NOT NULL, count(*) FROM import_entries
         WHERE run_id = ?1 AND class IS NOT NULL GROUP BY 1, 2",
    )?;
    let rows = stmt.query_map([run_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, bool>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;
    for row in rows {
        let (token, copy, n) = row?;
        if copy {
            counts.copies += count(n);
        } else if let Some(class) = Class::from_token(&token) {
            *counts.slot(class) = count(n);
        }
    }
    Ok(counts)
}

/// The entries of run `run_id` of class `class`, `limit` of them from the
/// `offset`th, in walk order.
pub fn scanned_page(
    conn: &Connection,
    run_id: i64,
    class: Class,
    offset: u32,
    limit: u32,
) -> SqlResult<Vec<ScannedEntry>> {
    let mut stmt = conn.prepare_cached(
        "SELECT idx, path, size, sha256, activity_id, start_utc, sport, adds, reason,
                start_local, elapsed_s, distance_m, rivals, listed_name, reason_kind
         FROM import_entries WHERE run_id = ?1 AND class = ?2 AND copy_of IS NULL
         ORDER BY idx LIMIT ?3 OFFSET ?4",
    )?;
    let rows = stmt.query_map(
        params![run_id, class.token(), i64::from(limit), i64::from(offset)],
        |row| {
            let adds: Option<String> = row.get(7)?;
            let rivals: Option<String> = row.get(12)?;
            Ok(ScannedEntry {
                idx: u64::try_from(row.get::<_, i64>(0)?.max(0)).unwrap_or(0),
                path: row.get(1)?,
                size: row
                    .get::<_, Option<i64>>(2)?
                    .and_then(|v| u64::try_from(v).ok()),
                sha256: row.get(3)?,
                class,
                activity_id: row.get(4)?,
                adds: adds
                    .map(|adds| adds.split(',').map(str::to_owned).collect())
                    .unwrap_or_default(),
                rivals: rivals
                    .map(|rivals| rivals.split(',').map(str::to_owned).collect())
                    .unwrap_or_default(),
                reason: Refusal::from_columns(row.get(14)?, row.get(8)?),
                facts: FileFacts {
                    start_utc: row.get(5)?,
                    sport: row.get(6)?,
                    start_local: row.get(9)?,
                    elapsed_s: row.get(10)?,
                    distance_m: row.get(11)?,
                    ..FileFacts::default()
                },
                listed_name: row.get(13)?,
                copy_of: None,
            })
        },
    )?;
    rows.collect()
}

/// Where the starts of one class of a scanned run fall, and its sports.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ClassSpan {
    pub first_start: Option<i64>,
    pub last_start: Option<i64>,
    /// Each sport with its count, the commonest first.
    pub sports: Vec<(String, u32)>,
}

/// The first and last start and the count per sport of run `run_id`'s entries
/// of class `class`, among those whose start or sport the scan read.
pub fn class_span(conn: &Connection, run_id: i64, class: Class) -> SqlResult<ClassSpan> {
    let (first_start, last_start) = conn.query_row(
        "SELECT min(start_utc), max(start_utc) FROM import_entries
         WHERE run_id = ?1 AND class = ?2 AND copy_of IS NULL",
        params![run_id, class.token()],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let mut stmt = conn.prepare_cached(
        "SELECT sport, count(*) FROM import_entries
         WHERE run_id = ?1 AND class = ?2 AND copy_of IS NULL AND sport IS NOT NULL
         GROUP BY sport ORDER BY count(*) DESC, sport",
    )?;
    let sports = stmt
        .query_map(params![run_id, class.token()], |row| {
            Ok((row.get::<_, String>(0)?, count(row.get(1)?)))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(ClassSpan {
        first_start,
        last_start,
        sports,
    })
}

/// The reason a FIT file of wellness days is not an activity. The import
/// reads its days, and a confirm finds the files to read by it.
pub const WELLNESS_REASON: &str = "the file holds wellness days, not an activity";

/// What confirming a scanned run walks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Confirmed {
    /// Where the collection was read.
    pub path: String,
    /// The entries still to store or link, in walk order, each with the digest
    /// the scan read.
    pub pending: Vec<(u64, Option<String>)>,
    /// The entries the scan found to be wellness files, in walk order, each
    /// with its digest: read again for their days, never recorded again.
    pub wellness: Vec<(u64, Option<String>)>,
}

/// Confirm scanned run `run_id`, or go on with one confirmed before: it runs,
/// and every entry it does not store is recorded with its outcome now. `None`
/// when there is no such run or it was never scanned.
pub fn confirm_run(conn: &Connection, run_id: i64, now: i64) -> SqlResult<Option<Confirmed>> {
    let found: Option<(Option<String>, String)> = conn
        .query_row(
            "SELECT path, state FROM import_runs WHERE id = ?1 AND scanned_at IS NOT NULL",
            [run_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((Some(path), state)) = found else {
        return Ok(None);
    };
    if state == RunState::Done.token() {
        return Ok(Some(Confirmed {
            path,
            pending: Vec::new(),
            wellness: Vec::new(),
        }));
    }
    // Until the walk stores the days the run holds none, so a refused write
    // leaves zero stored beside the days found. A run scanned before the two
    // were kept apart holds its scanned count here.
    set_wellness_days(conn, run_id, 0)?;
    for class in Class::ALL {
        if let Some(outcome) = class.settled_outcome() {
            conn.execute(
                "UPDATE import_entries SET outcome = ?3
                 WHERE run_id = ?1 AND class = ?2 AND outcome IS NULL AND copy_of IS NULL",
                params![run_id, class.token(), outcome.token()],
            )?;
        }
    }
    let columns: Vec<String> = Outcome::ALL
        .iter()
        .map(|outcome| {
            let token = outcome.token();
            format!(
                "{token} = (SELECT count(*) FROM import_entries
                            WHERE run_id = ?1 AND outcome = '{token}')"
            )
        })
        .chain(std::iter::once(
            "copies = (SELECT count(*) FROM import_entries
                       WHERE run_id = ?1 AND copy_of IS NOT NULL)"
                .to_string(),
        ))
        .collect();
    conn.execute(
        &format!(
            "UPDATE import_runs SET {}, state = 'running', halt_reason = NULL, ended_at = NULL,
                 confirmed_at = coalesce(confirmed_at, ?2)
             WHERE id = ?1",
            columns.join(", ")
        ),
        params![run_id, now],
    )?;
    let mut stmt = conn.prepare_cached(
        "SELECT idx, sha256 FROM import_entries
         WHERE run_id = ?1 AND class IN ('new', 'enhances') AND outcome IS NULL
           AND copy_of IS NULL
         ORDER BY idx",
    )?;
    let entry = |row: &rusqlite::Row<'_>| {
        Ok((
            u64::try_from(row.get::<_, i64>(0)?.max(0)).unwrap_or(0),
            row.get(1)?,
        ))
    };
    let pending = stmt
        .query_map([run_id], entry)?
        .collect::<SqlResult<Vec<_>>>()?;
    let wellness = conn
        .prepare_cached(
            "SELECT idx, sha256 FROM import_entries
             WHERE run_id = ?1 AND class = 'not_activity' AND reason = ?2
             ORDER BY idx",
        )?
        .query_map(params![run_id, WELLNESS_REASON], entry)?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(Some(Confirmed {
        path,
        pending,
        wellness,
    }))
}

/// One past run as the import screen lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryRun {
    pub run: Run,
    /// What its scan found, per class. Empty for a run that was never scanned.
    pub classes: ClassCounts,
    /// Whether the athlete confirmed the run, or it began walking without a
    /// preview.
    pub confirmed: bool,
}

/// The `limit` runs started last, newest first, each with its class counts
/// and whether it was confirmed. A run's outcome counts are in its `counts`.
pub fn history(conn: &Connection, limit: u32) -> SqlResult<Vec<HistoryRun>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {RUN_COLUMNS}, confirmed_at IS NOT NULL OR scanned_at IS NULL
         FROM import_runs ORDER BY id DESC LIMIT ?1"
    ))?;
    let rows = stmt
        .query_map([i64::from(limit)], |row| {
            Ok((run_of(row)?, row.get::<_, bool>(RUN_COLUMN_COUNT)?))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    rows.into_iter()
        .map(|(run, confirmed)| {
            Ok(HistoryRun {
                classes: class_counts(conn, run.id)?,
                run,
                confirmed,
            })
        })
        .collect()
}

/// Drop run `run_id` and its entries when it is a scan the athlete has not
/// confirmed and no scan is still writing. Returns whether a run was dropped.
pub fn drop_scan(conn: &Connection, run_id: i64) -> SqlResult<bool> {
    let dropped = conn.execute(
        "DELETE FROM import_runs
         WHERE id = ?1 AND state = 'previewed' AND confirmed_at IS NULL",
        [run_id],
    )?;
    Ok(dropped > 0)
}

#[cfg(test)]
#[path = "tests/import_runs.rs"]
mod tests;
