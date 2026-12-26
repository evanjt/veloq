//! Rides read from files that no connector can serve again.
//!
//! The athlete hands over a directory, a FIT, a gzipped FIT, a zip, or a zip
//! of zips, and each FIT in it becomes a row keyed by its bytes
//! (`origin::file_source_key_of_digest`), with the file itself kept as the ride's
//! original. The same bytes arriving twice are one row, and so is the same
//! ride arriving as a different file (`ride_identity`): a file whose ride the
//! library already holds under another row is not stored, and is kept as that
//! row's original when it is the fuller one.
//!
//! The job runs on a thread of its own and holds the engine for one file at a
//! time. Each import is a run (`persistence::import_runs`) of the collection's
//! identity, and after each entry the job records that entry, the file it read
//! by its digest, the outcome's count and the run's next entry in one
//! transaction. So a kill or a cancel leaves the run where it stood with its
//! counts, the same collection resumes at its next entry, and a different
//! collection starts a run of its own at its first. The run keeps where its
//! collection sits, so a run a kill left running is taken up by the next
//! launch with nothing picked. The rows belong to this library and never
//! travel in a backup.
//!
//! What the stored rides owe the library (their zone times, the curves) is
//! worked out once per hundred files and once at the end,
//! not after each file, since that work grows with the library. A file that
//! does not decode is recorded against its key and the job goes on.

pub(crate) mod archive;
#[allow(
    unsafe_code,
    reason = "exports the C symbol the iOS background task calls"
)]
mod c;
#[cfg(target_os = "android")]
#[allow(unsafe_code, reason = "exports the JNI function the Android app calls")]
mod jni;
pub(crate) mod rebuild;
pub(crate) mod repair;
mod scan;
pub(crate) mod watch;

use crate::net::garmin::ingest::{
    IngestError, Ingested, Kept, Prepared, finish_batch, lies_on_leg, link_to_row_owing,
    place_file, prepare_activity, prepare_file_listed, settle,
};
use crate::net::garmin::wire::ListedActivity;
use crate::net::writer::FfiWriterHolder;
use crate::persistence::archive_import::{self, ArchiveForm};
use crate::persistence::import_runs::{
    self, EntryRecord, FfiImportReason, FileFacts, Outcome, Refusal, RunState,
};
use crate::persistence::origin::{file_digest, file_source_key_of_digest};
use crate::persistence::ride_door::Placed;
use crate::persistence::wellness_store::{self, UpstreamDay};
use crate::poison::Recover;
use std::collections::HashMap;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use veloq_import::sidecar;
use veloq_import::walk::{self, Entry, WalkError};
use veloq_import::wellness::Wellness;

pub use crate::persistence::import_runs::{Class, ClassCounts, Origin};
pub use scan::Scan;

/// Entries after which the batch is written before the walk goes on.
const FILES_PER_BATCH: usize = 100;

/// Bytes of decoded rides a batch holds before it is written, so a batch of
/// large files does not wait for a hundred of them.
const BATCH_BYTES: usize = 16 * 1024 * 1024;

/// Failures kept by name for the screen. The count is exact past this.
const MAX_LISTED_FAILURES: usize = 200;

/// Keys kept by name for the screen, for stored rows and for rows stored beside
/// a candidate each. The counts are exact past this.
const MAX_LISTED_KEYS: usize = 500;

/// A file that did not become a ride, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    /// The file, as the collection names it.
    pub name: String,
    /// The key it was recorded against, `None` when its bytes could not be
    /// read and so no key could be made.
    pub key: Option<String>,
    pub reason: Refusal,
}

/// What a job has walked. A job counts what it read itself; read back from
/// its run, the counts are the run's over every job that walked it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Progress {
    /// The run the job walks, once it has one.
    pub run_id: Option<i64>,
    /// Entries in the collection, once a walk has reached its end.
    pub total: Option<u32>,
    /// Entries read.
    pub seen: u32,
    /// New rows, those stored beside a candidate among them.
    pub stored: u32,
    /// Files whose ride the library already holds, by the same bytes or as a
    /// row under another key.
    pub already_stored: u32,
    /// Of those, the files whose ride is a row under another key.
    pub linked: u32,
    /// Files stored as a row of their own although more than one row could be
    /// their ride, so none was chosen.
    pub ambiguous: u32,
    /// Files that did not decode or store, or could not be read.
    pub failed: u32,
    /// Files of a format the import reads that hold no activity, never
    /// counted as failed.
    pub not_activity: u32,
    /// Entries whose bytes an earlier entry of the same collection held,
    /// counted here and in no other count.
    pub copies: u32,
    /// Always zero: a GPX or TCX is decoded and counted as stored, already
    /// stored or failed like a FIT. The field stays for the binding.
    pub other_format: u32,
    /// Files that are not rides.
    pub skipped: u32,
    /// The entry being worked on, or the last one.
    pub current: Option<String>,
    /// The first [`MAX_LISTED_FAILURES`] failures.
    pub failures: Vec<Failure>,
    /// The keys of the first [`MAX_LISTED_KEYS`] rows stored.
    pub stored_keys: Vec<String>,
    /// The keys of the first [`MAX_LISTED_KEYS`] rows stored although more than
    /// one row could be their ride.
    pub ambiguous_keys: Vec<String>,
}

/// Why a job ended before the collection did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Halt {
    /// Stopped by the athlete. What is stored stays.
    Cancelled,
    /// The collection could not be read, and why.
    Unreadable(Unread),
    /// The library the job writes into is gone or not yet known.
    Unstorable,
    /// The phone has no room left to store what the import read.
    Storage,
}

/// The kinds of unreadable halt. The screens word each from its own text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HaltReason {
    /// The collection could not be opened or walked.
    Unreadable,
    /// The collection changed after its scan began.
    Changed,
    /// The app ended twice before a file of the run was read.
    EndedTwice,
    /// The job ended without saying why.
    EndedUnexpectedly,
    /// No scanned import holds the id the athlete confirmed.
    NoScan,
}

impl HaltReason {
    const ALL: [Self; 5] = [
        Self::Unreadable,
        Self::Changed,
        Self::EndedTwice,
        Self::EndedUnexpectedly,
        Self::NoScan,
    ];

    /// The word a run's `halt_reason` starts with.
    pub fn token(self) -> &'static str {
        match self {
            Self::Unreadable => "unreadable",
            Self::Changed => "changed",
            Self::EndedTwice => "ended_twice",
            Self::EndedUnexpectedly => "ended_unexpectedly",
            Self::NoScan => "no_scan",
        }
    }
}

/// An unreadable halt: its kind, and the English the job gave, kept for a report.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unread {
    pub reason: HaltReason,
    pub detail: String,
}

impl Halt {
    /// A collection that could not be read, with the reader's own words.
    pub fn unreadable(detail: impl Into<String>) -> Self {
        Self::because(HaltReason::Unreadable, detail)
    }

    pub fn because(reason: HaltReason, detail: impl Into<String>) -> Self {
        Self::Unreadable(Unread {
            reason,
            detail: detail.into(),
        })
    }

    /// What a run's `halt_reason` holds for this halt: a token, then `: ` and
    /// the detail for an unreadable one.
    pub fn run_reason(&self) -> String {
        match self {
            Self::Cancelled => "cancelled".to_string(),
            Self::Unstorable => "unstorable".to_string(),
            Self::Storage => "storage".to_string(),
            Self::Unreadable(Unread { reason, detail }) if detail.is_empty() => {
                reason.token().to_string()
            }
            Self::Unreadable(Unread { reason, detail }) => {
                format!("{}: {detail}", reason.token())
            }
        }
    }

    /// The halt a run's `halt_reason` records. Text that names no token is an
    /// unreadable halt carrying it whole, which is what a run written before
    /// the reasons were typed holds.
    pub fn of_run_reason(recorded: &str) -> Option<Self> {
        match recorded {
            "" => return None,
            "cancelled" => return Some(Self::Cancelled),
            "unstorable" => return Some(Self::Unstorable),
            "storage" => return Some(Self::Storage),
            _ => {}
        }
        let (word, detail) = recorded.split_once(": ").unwrap_or((recorded, ""));
        match HaltReason::ALL.into_iter().find(|r| r.token() == word) {
            Some(reason) => Some(Self::because(reason, detail)),
            None => Some(Self::unreadable(recorded)),
        }
    }
}

/// Where the job stands, for the screen to show.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum State {
    #[default]
    Idle,
    /// A scan is reading a collection and storing nothing.
    Scanning,
    Running,
    Done,
    Stopped(Halt),
}

/// The state and what the job has walked, in this process.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Snapshot {
    pub state: State,
    pub progress: Progress,
}

static SNAPSHOT: Mutex<Option<Snapshot>> = Mutex::new(None);
static CANCEL: AtomicBool = AtomicBool::new(false);
static CANCEL_SCAN: AtomicBool = AtomicBool::new(false);

/// The job's state as this process last published it, with no read of the
/// run's counts. `None` before any job or scan has run.
pub(crate) fn published() -> Option<Snapshot> {
    SNAPSHOT.lock_recover().clone()
}

fn publish(snapshot: Snapshot) {
    let ended = snapshot.state != State::Running;
    *SNAPSHOT.lock_recover() = Some(snapshot);
    if ended {
        crate::observer::jobs_changed();
    }
}

/// Replaces a `Running` snapshot with `Stopped` when a job's thread ends
/// without publishing its own last state, as a panic does, so the screen and the
/// service notice never show a job that is gone as still running.
struct ShownState;

impl Drop for ShownState {
    fn drop(&mut self) {
        {
            let mut held = SNAPSHOT.lock_recover();
            if let Some(snapshot) = held.as_mut()
                && snapshot.state == State::Running
            {
                snapshot.state = State::Stopped(Halt::because(
                    HaltReason::EndedUnexpectedly,
                    "the import ended unexpectedly",
                ));
            }
        }
        crate::observer::jobs_changed();
    }
}

/// Show a scan's reading as the job's state, unless an import job is running,
/// whose own state stands.
fn publish_scan(reading: &scan::Reading) {
    let mut held = SNAPSHOT.lock_recover();
    if held.as_ref().is_some_and(|s| s.state == State::Running) {
        return;
    }
    *held = Some(Snapshot {
        state: State::Scanning,
        progress: Progress {
            run_id: Some(reading.run_id),
            total: reading.total,
            seen: reading.read,
            current: reading.current.clone(),
            ..Progress::default()
        },
    });
}

/// A scan has ended: the job reads idle again, unless it has since moved on.
fn settle_scan() {
    let mut held = SNAPSHOT.lock_recover();
    if held.as_ref().is_some_and(|s| s.state == State::Scanning) {
        *held = Some(Snapshot::default());
    }
}

/// The one place the job takes the engine's write lock: for a file's row and
/// its checkpoint, a batch's settling, and the checkpoint's reset.
fn write<R>(
    install: u64,
    work: impl FnOnce(&mut crate::persistence::PersistentEngine) -> R,
) -> Option<R> {
    crate::persistence::with_persistent_engine_for(install, work)
}

/// The job's progress in this process: its state, with the counts, the entry
/// and the lists read from its run while the library is open.
pub fn progress_now() -> Snapshot {
    let Some(mut snapshot) = SNAPSHOT.lock_recover().clone() else {
        return Snapshot::default();
    };
    if snapshot.state == State::Scanning {
        return snapshot;
    }
    if let Some(run_id) = snapshot.progress.run_id {
        let read = crate::error::with_reader(|conn| progress_of_run(conn, run_id));
        if let Ok(Ok(Some(progress))) = read {
            snapshot.progress = progress;
        }
    }
    snapshot
}

/// The job as the Android service's notification reads it, one JSON object:
/// `phase` (`idle`, `scanning`, `running`, `done`, `cancelled` or `stopped`),
/// the entries `seen`, the `total` once the walk has reached the end, or while
/// a scan runs when the collection says it up front (else null), and the
/// rides `stored`, the files `held` already and those `failed`. The service
/// runs with no JavaScript, so the counts reach it in one read.
pub(crate) fn notice_json(snapshot: &Snapshot) -> String {
    let phase = match &snapshot.state {
        State::Idle => "idle",
        State::Scanning => "scanning",
        State::Running => "running",
        State::Done => "done",
        State::Stopped(Halt::Cancelled) => "cancelled",
        State::Stopped(_) => "stopped",
    };
    let progress = &snapshot.progress;
    serde_json::json!({
        "phase": phase,
        "seen": progress.seen,
        "total": progress.total,
        "stored": progress.stored,
        "held": progress.already_stored,
        "failed": progress.failed,
    })
    .to_string()
}

/// What run `run_id` has walked, as its rows hold it.
pub(crate) fn progress_of_run(
    conn: &rusqlite::Connection,
    run_id: i64,
) -> rusqlite::Result<Option<Progress>> {
    let Some(run) = import_runs::run(conn, run_id)? else {
        return Ok(None);
    };
    let counts = run.counts;
    let key_of =
        |entry: &import_runs::ListedEntry| entry.sha256.as_deref().map(file_source_key_of_digest);
    let failures =
        import_runs::entries_with(conn, run_id, &[Outcome::Unreadable], MAX_LISTED_FAILURES)?
            .into_iter()
            .map(|entry| Failure {
                key: key_of(&entry),
                reason: entry
                    .reason
                    .unwrap_or_else(|| Refusal::of(FfiImportReason::Unreadable)),
                name: entry.path,
            })
            .collect();
    let keys = |outcomes: &[Outcome]| -> rusqlite::Result<Vec<String>> {
        Ok(
            import_runs::entries_with(conn, run_id, outcomes, MAX_LISTED_KEYS)?
                .iter()
                .filter_map(key_of)
                .collect(),
        )
    };
    Ok(Some(Progress {
        run_id: Some(run_id),
        total: run.total_entries,
        seen: counts.seen(),
        stored: counts.stored + counts.ambiguous,
        already_stored: counts.held + counts.linked,
        linked: counts.linked,
        ambiguous: counts.ambiguous,
        failed: counts.unreadable,
        not_activity: counts.not_activity,
        copies: counts.copies,
        other_format: 0,
        skipped: counts.unsupported,
        current: import_runs::last_entry(conn, run_id)?.map(|entry| entry.path),
        failures,
        stored_keys: keys(&[Outcome::Stored, Outcome::Ambiguous])?,
        ambiguous_keys: keys(&[Outcome::Ambiguous])?,
    }))
}

/// How the job of run `run_id` ended in this process, `None` while it runs or
/// when this process ran no job of it.
pub fn halt_of_run(run_id: i64) -> Option<Halt> {
    let snapshot = SNAPSHOT.lock_recover();
    let snapshot = snapshot.as_ref()?;
    match &snapshot.state {
        State::Stopped(halt) if snapshot.progress.run_id == Some(run_id) => Some(halt.clone()),
        _ => None,
    }
}

/// One importer at a time, and none while another bulk writer runs: they all
/// write rows and settle the library's curves.
fn claim() -> Option<crate::net::writer::Claim> {
    crate::net::writer::claim(crate::net::writer::FfiWriterHolder::Import).ok()
}

/// Start importing the collection at `path`, handed over through `origin`,
/// into the library open at `install`, on a thread of its own. Refused with
/// the writer that holds the library when a job did not start.
pub fn start(install: u64, path: PathBuf, origin: Origin) -> Result<(), FfiWriterHolder> {
    begin(install, path, origin, None)
}

/// A run taken up with nothing picked: the job walks it only while its
/// collection is still the one it began.
#[derive(Debug, Clone)]
pub(crate) struct TakenUp {
    run_id: i64,
    digest: Option<String>,
}

/// Go on with the run a job was walking when the process ended, on a thread of
/// its own, as a launch does once the library is open. A run left scanning is
/// scanned on from its next entry and ends previewed; a scanned run stores
/// what its scan classed and has not stored yet, as its confirm did; any other
/// run walks its collection from its next entry. Returns where its collection
/// sits when a job started.
///
/// A run whose collection is gone is stopped here, and one whose collection
/// has changed is stopped by its job before any entry is read (a scanned run
/// fails each entry whose bytes are not the ones scanned, as a confirm does),
/// so a launch takes up a run once. Nothing starts while an import or the
/// Garmin pull runs, and the run is then left for the next launch.
pub fn resume_left_running(install: u64) -> Option<PathBuf> {
    let left = write(install, |e| import_runs::left_running(&e.db))?;
    let (run, origin) = match left {
        Ok(Some(left)) => left,
        Ok(None) => return None,
        Err(e) => {
            log::warn!("veloqrs: [import] the run left running was not read: {e}");
            return None;
        }
    };
    if crate::net::writer::holder().is_some() {
        return None;
    }
    let path = PathBuf::from(run.path.as_deref()?);
    if !path.exists() {
        if run.state == RunState::Scanning {
            scan::forget(install, run.id);
        } else {
            stop_run(install, run.id, "files gone");
        }
        return None;
    }
    if run.state == RunState::Scanning {
        let run_id = run.id;
        let scan_path = path.clone();
        crate::threads::spawn_named("veloq-scan", move || {
            CANCEL_SCAN.store(false, Ordering::SeqCst);
            let _ = resume_scan(install, run_id, &scan_path, &mut |_| {
                ControlFlow::Continue(())
            });
        });
        return Some(path);
    }
    if run.scanned {
        return confirm(install, run.id).ok().map(|()| path);
    }
    let taken = TakenUp {
        run_id: run.id,
        digest: run.collection_digest,
    };
    begin(install, path.clone(), origin, Some(taken))
        .ok()
        .map(|()| path)
}

/// Go on with the scan `run_id` a process ended inside, on the calling thread:
/// from its next entry when its collection at `path` is the one it began, else
/// the run is removed. `observe` hears each entry as the scan records it, and
/// breaking leaves the run as it stands.
pub(crate) fn resume_scan(
    install: u64,
    run_id: i64,
    path: &Path,
    observe: &mut dyn FnMut(&scan::Reading) -> ControlFlow<()>,
) -> Result<Scan, Halt> {
    let mut seen = |reading: &scan::Reading| {
        publish_scan(reading);
        observe(reading)
    };
    let scanned = scan::resume(install, run_id, path, &CANCEL_SCAN, &mut seen);
    settle_scan();
    scanned
}

/// Mark run `run_id` stopped for `reason`, with no entry read.
fn stop_run(install: u64, run_id: i64, reason: &str) {
    let written = write(install, |e| {
        import_runs::end_run(&e.db, run_id, RunState::Stopped, Some(reason), now())
    });
    if let Some(Err(e)) = written {
        log::warn!("veloqrs: [import] the run's stop was not written: {e}");
    }
}

/// The claim an import job holds. A Garmin pass holding the library is not a
/// refusal: the job takes the claim once the pass has stopped at its next
/// activity, and the pass starts again when the job ends.
enum Held {
    Now(crate::net::writer::Claim),
    AfterGarmin,
}

/// The claim now, or the promise of it once the Garmin pass yields. The holder
/// when another writer holds the library.
fn claim_or_yield() -> Result<Held, FfiWriterHolder> {
    match crate::net::writer::claim(FfiWriterHolder::Import) {
        Ok(claim) => Ok(Held::Now(claim)),
        Err(FfiWriterHolder::GarminPull) => Ok(Held::AfterGarmin),
        Err(other) => Err(other),
    }
}

/// Wait out `held` on the job's own thread. `None` when the pass did not yield
/// in time or another writer took the library meanwhile.
fn hold(install: u64, held: Held) -> Option<Box<dyn std::any::Any>> {
    match held {
        Held::Now(claim) => Some(Box::new(claim)),
        Held::AfterGarmin => crate::runtime::block_on(crate::net::garmin::pull::claim_for(
            crate::net::writer::FfiWriterHolder::Import,
            install,
        ))
        .ok()
        .map(|claim| Box::new(claim) as Box<dyn std::any::Any>),
    }
}

fn begin(
    install: u64,
    path: PathBuf,
    origin: Origin,
    taken: Option<TakenUp>,
) -> Result<(), FfiWriterHolder> {
    let held = claim_or_yield()?;
    CANCEL.store(false, Ordering::SeqCst);
    publish(Snapshot {
        state: State::Running,
        progress: Progress::default(),
    });
    crate::threads::spawn_named("veloq-import", move || {
        let _shown = ShownState;
        let Some(_claim) = hold(install, held) else {
            publish(Snapshot {
                state: State::Stopped(Halt::Unstorable),
                progress: Progress::default(),
            });
            return;
        };
        let last = Mutex::new(Progress::default());
        let outcome = match archive_import::archive_form(&path) {
            ArchiveForm::Decrypted | ArchiveForm::Encrypted => {
                let started_at = crate::persistence::attempts::now_ms();
                let ended = import_library_archive(&path);
                let _ = write(install, |e| {
                    record_import_run(&e.db, &ended, Some(started_at), None)
                });
                ended
            }
            ArchiveForm::Files | ArchiveForm::Record => import_as(
                install,
                &path,
                origin,
                taken.as_ref(),
                &CANCEL,
                |progress| {
                    *last.lock_recover() = progress.clone();
                    publish(Snapshot {
                        state: State::Running,
                        progress: progress.clone(),
                    });
                },
            ),
        };
        let (state, progress) = match outcome {
            Ok(progress) => (State::Done, progress),
            Err(stopped) => {
                let (halt, progress) = *stopped;
                (State::Stopped(halt), progress)
            }
        };
        publish(Snapshot { state, progress });
    });
    Ok(())
}

/// Whether the file at `path` is a library export, the zip the phone writes of
/// its whole library, which is restored rather than walked.
pub(crate) fn is_library_export(path: &Path) -> bool {
    matches!(
        archive_import::archive_form(path),
        ArchiveForm::Decrypted | ArchiveForm::Encrypted
    )
}

/// Restore the library export at `path` on a thread of its own, as [`start`]
/// does with one picked on the phone, and tell `ended` how it ended. Returns
/// whether it started; it does not while another import or the Garmin pull
/// runs.
pub(crate) fn restore_export(
    path: PathBuf,
    ended: impl FnOnce(Result<Progress, Halt>) + Send + 'static,
) -> bool {
    let Some(claim) = claim() else {
        return false;
    };
    publish(Snapshot {
        state: State::Running,
        progress: Progress::default(),
    });
    crate::threads::spawn_named("veloq-import", move || {
        let _claim = claim;
        let (snapshot, outcome) = match import_library_archive(&path) {
            Ok(progress) => (
                Snapshot {
                    state: State::Done,
                    progress: progress.clone(),
                },
                Ok(progress),
            ),
            Err(stopped) => {
                let (halt, progress) = *stopped;
                (
                    Snapshot {
                        state: State::Stopped(halt.clone()),
                        progress,
                    },
                    Err(halt),
                )
            }
        };
        publish(snapshot);
        ended(outcome);
    });
    true
}

/// The name a file opened or shared into the app, as `name`, is kept under for
/// the import to read it as what its first bytes say it is, or `None` when it
/// is nothing the import reads. A zip that is a backup or a library export is
/// `None`: the restore reads it.
pub fn staged_name(path: &Path, name: &str) -> Option<String> {
    use std::io::Read;
    let mut head = Vec::with_capacity(walk::HEAD_BYTES);
    std::fs::File::open(path)
        .ok()?
        .take(walk::HEAD_BYTES as u64)
        .read_to_end(&mut head)
        .ok()?;
    let staged = walk::staged_name(name, &head)?;
    let zip = walk::readable_row(&staged).is_some_and(|row| row.format == walk::Format::Zip);
    (!zip || archive_import::archive_form(path) == ArchiveForm::Files).then_some(staged)
}

/// Import a library export: its record, then its rides. The job holds no key,
/// so an encrypted export is refused with the message that asks for one.
fn import_library_archive(path: &Path) -> Result<Progress, Box<(Halt, Progress)>> {
    let stopped = |reason: String, kept: Progress| {
        let halt = if archive_import::is_storage_error(&reason) {
            Halt::Storage
        } else {
            Halt::unreadable(reason)
        };
        Box::new((halt, kept))
    };
    let prepared = archive_import::prepare(path, archive_import::ArchiveKey::None)
        .map_err(|reason| stopped(reason, Progress::default()))?;
    let report = crate::runtime::ASYNC_RUNTIME
        .block_on(crate::objects::import_prepared_counted(
            path.to_path_buf(),
            prepared,
        ))
        .map_err(|(e, kept)| stopped(e.to_string(), kept))?;
    let progress = archive::progress_of(report.rides());
    match report.rides_error {
        Some(why) => Err(stopped(why, progress)),
        None => Ok(progress),
    }
}

/// Whether the walk would read a file of this name: a ride it decodes, or an
/// index file that names the rides of an export. A file only its bytes
/// identify is not named here, since watches name their files by extension.
pub fn reads_name(name: &str) -> bool {
    walk::reads_name(name) || sidecar::is_index_name(name)
}

/// Stop the job at its next entry, and a scan at its next entry. What is
/// stored stays, and the checkpoint with it; a stopped scan leaves nothing.
pub fn cancel() {
    CANCEL.store(true, Ordering::SeqCst);
    CANCEL_SCAN.store(true, Ordering::SeqCst);
}

/// Stop a scan at its next entry, leaving nothing. The job, if one runs, goes
/// on.
pub fn cancel_scan() {
    CANCEL_SCAN.store(true, Ordering::SeqCst);
}

/// What scanning a collection came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scanned {
    pub scan: Scan,
    /// Whether the scan's one new file was stored straight away.
    pub imported: bool,
}

/// Scan the collection at `path`, handed over through `origin`, into the
/// library open at `install`, storing nothing, on the calling thread.
///
/// A single file another app opened or shared with this one, scanned as new,
/// is stored at once: one ride needs no preview. Anything else waits for
/// [`confirm`].
pub fn scan_collection(install: u64, path: &Path, origin: Origin) -> Result<Scanned, Halt> {
    scan_collection_observed(install, path, origin, &mut |_| ControlFlow::Continue(()))
}

/// [`scan_collection`] that tells `observe` where the scan stands after each
/// entry. Breaking stops the scan and keeps its run, as a process ending
/// would.
pub(crate) fn scan_collection_observed(
    install: u64,
    path: &Path,
    origin: Origin,
    observe: &mut dyn FnMut(&scan::Reading) -> ControlFlow<()>,
) -> Result<Scanned, Halt> {
    scan_collection_labelled(install, path, origin, None, observe)
}

/// [`scan_collection_observed`] with the name the athlete picked the collection
/// under, which labels its run in place of the staged path's file name.
pub(crate) fn scan_collection_labelled(
    install: u64,
    path: &Path,
    origin: Origin,
    label: Option<&str>,
    observe: &mut dyn FnMut(&scan::Reading) -> ControlFlow<()>,
) -> Result<Scanned, Halt> {
    CANCEL_SCAN.store(false, Ordering::SeqCst);
    let mut seen = |reading: &scan::Reading| {
        publish_scan(reading);
        observe(reading)
    };
    let scanned = scan::scan(install, path, origin, label, &CANCEL_SCAN, &mut seen);
    settle_scan();
    let scan = scanned?;
    let single_new = scan.counts.total() == 1 && scan.counts.new == 1;
    let imported = matches!(origin, Origin::Opened | Origin::Share)
        && single_new
        && claim().is_some_and(|claim| {
            let _claim = claim;
            CANCEL.store(false, Ordering::SeqCst);
            let ended = confirm_as(install, scan.run_id, &CANCEL, |_| {});
            let stored = ended.as_ref().is_ok_and(|progress| progress.stored == 1);
            publish(snapshot_of(ended));
            stored
        });
    Ok(Scanned { scan, imported })
}

/// Store what scanned run `run_id` classed new or enhances, on a thread of its
/// own, from where an earlier confirm of it stopped. Returns whether a job
/// started; it waits for a Garmin pass to stop at its next activity, and is
/// refused with the holder while another import or restore runs.
pub fn confirm(install: u64, run_id: i64) -> Result<(), FfiWriterHolder> {
    let held = claim_or_yield()?;
    CANCEL.store(false, Ordering::SeqCst);
    publish(Snapshot {
        state: State::Running,
        progress: Progress {
            run_id: Some(run_id),
            ..Progress::default()
        },
    });
    crate::threads::spawn_named("veloq-import", move || {
        let _shown = ShownState;
        let Some(_claim) = hold(install, held) else {
            publish(Snapshot {
                state: State::Stopped(Halt::Unstorable),
                progress: Progress::default(),
            });
            return;
        };
        let ended = confirm_as(install, run_id, &CANCEL, |progress| {
            publish(Snapshot {
                state: State::Running,
                progress: progress.clone(),
            });
        });
        publish(snapshot_of(ended));
    });
    Ok(())
}

/// The snapshot a job that ended this way leaves.
fn snapshot_of(ended: Result<Progress, Box<(Halt, Progress)>>) -> Snapshot {
    match ended {
        Ok(progress) => Snapshot {
            state: State::Done,
            progress,
        },
        Err(stopped) => {
            let (halt, progress) = *stopped;
            Snapshot {
                state: State::Stopped(halt),
                progress,
            }
        }
    }
}

/// Store what scanned run `run_id` classed new or enhances, calling
/// `after_file` after each. Every other entry is recorded with its class as
/// its outcome and read no further, and an entry already stored by an earlier
/// confirm is passed. An entry whose bytes are not the ones scanned is failed:
/// the collection changed since its scan.
pub(crate) fn confirm_as(
    install: u64,
    run_id: i64,
    cancel: &AtomicBool,
    mut after_file: impl FnMut(&Progress),
) -> Result<Progress, Box<(Halt, Progress)>> {
    let progress = Progress {
        run_id: Some(run_id),
        ..Progress::default()
    };
    let fail = |halt: Halt, progress: &Progress| Box::new((halt, progress.clone()));
    let confirmed = write(install, |e| -> rusqlite::Result<_> {
        // The confirm reads the run before it writes it. Taken deferred, the
        // read's snapshot cannot become a write once another connection has
        // written, and SQLite answers busy at once rather than waiting.
        let tx = crate::persistence::WriteTxn::begin(&e.db)?;
        let confirmed = import_runs::confirm_run(&tx, run_id, now())?;
        tx.commit()?;
        Ok(confirmed)
    });
    let confirmed = match confirmed {
        Some(Ok(Some(confirmed))) => confirmed,
        Some(Ok(None)) => {
            return Err(fail(
                Halt::because(HaltReason::NoScan, "no scanned import has that id"),
                &progress,
            ));
        }
        Some(Err(e)) => {
            log::warn!("veloqrs: [import] the run was not confirmed: {e}");
            return Err(fail(Halt::Unstorable, &progress));
        }
        None => return Err(fail(Halt::Unstorable, &progress)),
    };
    let plan = match begin_walk(install, run_id, false) {
        Ok(plan) => plan,
        Err(halt) => return Err(fail(halt, &progress)),
    };
    let pending: HashMap<u64, Option<String>> = confirmed.pending.into_iter().collect();
    let wellness_files: HashMap<u64, Option<String>> = confirmed.wellness.into_iter().collect();
    let resume_at = pending
        .keys()
        .chain(wellness_files.keys())
        .min()
        .copied()
        .unwrap_or(u64::MAX);
    let path = PathBuf::from(&confirmed.path);
    let (wellness, wellness_unread) = read_wellness(&path);
    let ended = if pending.is_empty() && wellness_files.is_empty() {
        store_wellness(install, run_id, wellness, wellness_unread);
        Ok(progress)
    } else {
        store_walked(
            install,
            run_id,
            progress,
            cancel,
            &mut after_file,
            |visit| {
                walk::walk_only(
                    &path,
                    resume_at,
                    &|idx| pending.contains_key(&idx) || wellness_files.contains_key(&idx),
                    visit,
                )
            },
            Collection {
                expected: &|idx| pending.get(&idx).cloned().flatten(),
                index: read_index(&path),
                plan,
                wellness,
                wellness_unread,
                wellness_only: &|idx| wellness_files.contains_key(&idx),
            },
        )
    };
    end_run(install, run_id, &ended);
    let whole_run = |progress: Progress| {
        crate::error::with_reader(|conn| progress_of_run(conn, run_id))
            .ok()
            .and_then(Result::ok)
            .flatten()
            .unwrap_or(progress)
    };
    match ended {
        Ok(progress) => Ok(whole_run(progress)),
        Err(stopped) => {
            let (halt, progress) = *stopped;
            Err(Box::new((halt, whole_run(progress))))
        }
    }
}

/// The scanned entries of run `run_id` of one class, with the run's totals and the class's span.
#[cfg(test)]
pub fn preview(
    conn: &rusqlite::Connection,
    run_id: i64,
    class: Class,
    offset: u32,
    limit: u32,
) -> rusqlite::Result<Option<Preview>> {
    let Some(run) = import_runs::run(conn, run_id)? else {
        return Ok(None);
    };
    Ok(Some(Preview {
        run,
        counts: import_runs::class_counts(conn, run_id)?,
        span: import_runs::class_span(conn, run_id, class)?,
        entries: import_runs::scanned_page(conn, run_id, class, offset, limit)?,
    }))
}

/// A scanned run's totals by class, and one page of one class with its span.
#[cfg(test)]
#[derive(Debug, Clone, PartialEq)]
pub struct Preview {
    pub run: import_runs::Run,
    pub counts: ClassCounts,
    /// Where the class's starts fall, and its sports.
    pub span: import_runs::ClassSpan,
    pub entries: Vec<import_runs::ScannedEntry>,
}

/// [`import_as`] for a collection picked in the app.
#[cfg(test)]
pub(crate) fn import_with(
    install: u64,
    path: &Path,
    cancel: &AtomicBool,
    after_file: impl FnMut(&Progress),
) -> Result<Progress, Box<(Halt, Progress)>> {
    import_as(install, path, Origin::Picker, None, cancel, after_file)
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

/// Import the collection at `path`, handed over through `origin`, calling
/// `after_file` with the progress after each entry. Stops when `cancel` is
/// set, before the next entry. The import is the run of the collection that
/// has not finished, from its next entry, or else a new run. A run `taken` up
/// at launch is walked only while the collection is the one it began; else it
/// is stopped and nothing is read.
///
/// The error carries the progress made before it, since a cancel has stored
/// rides.
pub(crate) fn import_as(
    install: u64,
    path: &Path,
    origin: Origin,
    taken: Option<&TakenUp>,
    cancel: &AtomicBool,
    mut after_file: impl FnMut(&Progress),
) -> Result<Progress, Box<(Halt, Progress)>> {
    let mut progress = Progress::default();
    let fail = |halt: Halt, progress: &Progress| Box::new((halt, progress.clone()));
    let collection = match walk::identity(path) {
        Ok(collection) => collection,
        Err(e) => return Err(fail(Halt::unreadable(e.0), &progress)),
    };
    if let Some(taken) = taken
        && taken.digest.as_deref() != Some(collection.as_str())
    {
        stop_run(install, taken.run_id, "files changed");
        let why = "the files changed since the import began";
        return Err(fail(Halt::because(HaltReason::Changed, why), &progress));
    }
    let source = path.to_string_lossy();
    let label = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned());
    let opened = write(install, |e| {
        import_runs::open_run(&e.db, origin, label.as_deref(), &collection, &source, now())
    });
    let (run_id, resume_at) = match opened {
        Some(Ok(opened)) => opened,
        Some(Err(e)) => {
            log::warn!("veloqrs: [import] the run did not open: {e}");
            return Err(fail(Halt::Unstorable, &progress));
        }
        None => return Err(fail(Halt::Unstorable, &progress)),
    };
    progress.run_id = Some(run_id);
    let plan = match begin_walk(install, run_id, false) {
        Ok(plan) => plan,
        Err(halt) => return Err(fail(halt, &progress)),
    };
    let (wellness, wellness_unread) = read_wellness(path);
    let ended = store_walked(
        install,
        run_id,
        progress,
        cancel,
        &mut after_file,
        |visit| walk::walk(path, resume_at, visit),
        Collection {
            expected: &|_| None,
            index: read_index(path),
            plan,
            wellness,
            wellness_unread,
            wellness_only: &|_| false,
        },
    );
    end_run(install, run_id, &ended);
    ended
}

mod wellness;
pub(in crate::net) use wellness::*;

/// What is known of a collection before its entries are read.
struct Collection<'a> {
    /// The digest an entry's bytes must have, when a scan read them.
    expected: &'a dyn Fn(u64) -> Option<String>,
    /// The names its index files give its rides.
    index: sidecar::Index,
    /// How the walk goes, as the run's earlier walks decide.
    plan: WalkGo,
    /// The wellness its JSON files hold, which its FIT files fill as they
    /// are walked.
    wellness: Wellness,
    /// Whether the walk of its JSON files stopped early.
    wellness_unread: bool,
    /// Whether an entry is walked only for its wellness: a confirm reads the
    /// wellness files a scan found and records them no further.
    wellness_only: &'a dyn Fn(u64) -> bool,
}

/// Store each entry `walk` hands over on run `run_id`, settling the stored
/// rows a batch at a time.
fn store_walked(
    install: u64,
    run_id: i64,
    mut progress: Progress,
    cancel: &AtomicBool,
    after_file: &mut dyn FnMut(&Progress),
    walk: impl FnOnce(
        &mut dyn FnMut(u64, Entry) -> ControlFlow<()>,
    ) -> Result<ControlFlow<()>, WalkError>,
    collection: Collection<'_>,
) -> Result<Progress, Box<(Halt, Progress)>> {
    let firsts = crate::error::with_reader(|conn| import_runs::first_copies(conn, run_id))
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();
    let wellness_unread = collection.wellness_unread;
    let mut batch = Batch {
        index: collection.index,
        wellness: collection.wellness,
        careful: collection.plan.careful,
        firsts: firsts
            .into_iter()
            .map(|(digest, (idx, _))| (digest, idx))
            .collect(),
        ..Batch::default()
    };
    let mut halt = None;
    let walked = walk(&mut |index, entry| {
        // A walk that went on past a halt would settle entries after the lost
        // ones and move the resume point beyond them.
        if halt.is_some() {
            return ControlFlow::Break(());
        }
        if cancel.load(Ordering::SeqCst) {
            halt = Some(Halt::Cancelled);
            return ControlFlow::Break(());
        }
        if (collection.wellness_only)(index) {
            if let Entry::Fit {
                bytes: Ok(bytes), ..
            }
            | Entry::OtherFormat {
                bytes: Ok(bytes), ..
            } = entry
            {
                batch.wellness.add_fit(&bytes);
            }
            return ControlFlow::Continue(());
        }
        let left_out = collection.plan.skip == Some(index);
        if !left_out && collection.plan.careful && !mark_entry(install, run_id, index) {
            halt = Some(Halt::Unstorable);
            return ControlFlow::Break(());
        }
        progress.seen += 1;
        if left_out {
            settle_left_out(index, entry, &mut progress, &mut batch);
        } else {
            let digest = (collection.expected)(index);
            settle_entry(index, entry, digest.as_deref(), &mut progress, &mut batch);
        }
        if batch.is_full()
            && let Err(stop) = batch.finish(install, Some(run_id), &mut progress)
        {
            halt = Some(stop);
            return ControlFlow::Break(());
        }
        after_file(&progress);
        ControlFlow::Continue(())
    });
    let closed = batch.finish(install, Some(run_id), &mut progress);
    if halt.is_none() {
        halt = closed.err();
    }
    batch.condition(install);
    // What the walk read is kept however it ended, and a resume reads the rest.
    store_wellness(
        install,
        run_id,
        std::mem::take(&mut batch.wellness),
        wellness_unread,
    );

    match (walked, halt) {
        (Err(e), _) => Err(Box::new((Halt::unreadable(e.0), progress))),
        (Ok(_), Some(halt)) => Err(Box::new((halt, progress))),
        (Ok(_), None) => Ok(progress),
    }
}

/// How a walk goes, as its run's earlier walks decide.
#[derive(Debug, Clone, Copy)]
pub(super) struct WalkGo {
    pub(super) careful: bool,
    pub(super) skip: Option<u64>,
}

/// Note that a walk of run `run_id` begins. A run whose earlier walks ended
/// the app before any entry was begun is stopped, and the walk is refused. A
/// scan so stopped is removed, as a scan that cannot go on always is.
pub(super) fn begin_walk(install: u64, run_id: i64, scanning: bool) -> Result<WalkGo, Halt> {
    match write(install, |e| import_runs::begin_walk(&e.db, run_id)) {
        Some(Ok(import_runs::WalkPlan::Go { careful, skip })) => Ok(WalkGo { careful, skip }),
        Some(Ok(import_runs::WalkPlan::Stop)) => {
            if scanning {
                scan::forget(install, run_id);
            } else {
                stop_run(install, run_id, &stopped_twice().run_reason());
            }
            Err(stopped_twice())
        }
        Some(Err(e)) => {
            log::warn!("veloqrs: [import] the walk was not noted: {e}");
            Err(Halt::Unstorable)
        }
        None => Err(Halt::Unstorable),
    }
}

/// Why a run that ended the app before reading any entry is stopped.
fn stopped_twice() -> Halt {
    Halt::because(
        HaltReason::EndedTwice,
        "the app ended twice before a file was read",
    )
}

/// Note that entry `idx` of run `run_id` is about to be read. False when the
/// note could not be written.
pub(super) fn mark_entry(install: u64, run_id: i64, idx: u64) -> bool {
    matches!(
        write(install, |e| import_runs::mark_entry(&e.db, run_id, idx)),
        Some(Ok(()))
    )
}

/// The name of an entry, whatever it holds.
pub(super) fn entry_name(entry: Entry) -> String {
    match entry {
        Entry::Fit { name, .. } | Entry::OtherFormat { name, .. } | Entry::Skipped { name } => name,
    }
}

/// Write how the job ended onto its run. A library that has closed keeps the
/// run as the last entry left it, running, which is what a kill leaves too.
fn end_run(install: u64, run_id: i64, ended: &Result<Progress, Box<(Halt, Progress)>>) {
    let (state, reason) = match ended {
        Ok(_) => (RunState::Done, None),
        Err(stopped) => match &stopped.0 {
            Halt::Cancelled => (RunState::Stopped, Some(stopped.0.run_reason())),
            halt => (RunState::Failed, Some(halt.run_reason())),
        },
    };
    let written = write(install, |e| {
        let tx = crate::persistence::WriteTxn::begin(&e.db)?;
        import_runs::end_run(&tx, run_id, state, reason.as_deref(), now())?;
        let started_at = import_runs::run(&tx, run_id)?.map(|run| run.started_at * 1000);
        record_import_run(&tx, ended, started_at, Some(run_id));
        tx.commit()
    });
    if let Some(Err(e)) = written {
        log::warn!("veloqrs: [import] the run's end was not written: {e}");
    }
}

/// Record an import's run in the background jobs' history: the files it
/// read, the activities it stored, those it already held, those that failed, and
/// why it ended.
pub(crate) fn record_import_run(
    conn: &rusqlite::Connection,
    ended: &Result<Progress, Box<(Halt, Progress)>>,
    started_at: Option<i64>,
    run_id: Option<i64>,
) {
    use crate::persistence::job_failures::FfiJobFailureReason as Reason;
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemKind, RunItemRole, RunOutcome,
        record_job_run, record_job_run_items,
    };
    let (outcome, ended_because, progress) = match ended {
        Ok(progress) if progress.failed == 0 => {
            (RunOutcome::Complete, FfiRunEnd::Finished, progress)
        }
        Ok(progress) => (RunOutcome::Partial, FfiRunEnd::Finished, progress),
        Err(stopped) => {
            let (halt, progress) = stopped.as_ref();
            let (outcome, end) = match halt {
                Halt::Cancelled => (RunOutcome::Stopped, FfiRunEnd::Stopped),
                Halt::Unreadable(_) => {
                    (RunOutcome::Failed, FfiRunEnd::error(Reason::UnreadableFile))
                }
                Halt::Unstorable => (RunOutcome::Failed, FfiRunEnd::error(Reason::Other)),
                Halt::Storage => (RunOutcome::Failed, FfiRunEnd::error(Reason::StorageFull)),
            };
            (outcome, end, progress)
        }
    };
    let left = progress
        .total
        .map(|total| total.saturating_sub(progress.seen));
    let run = JobRun {
        job: BackgroundJob::CollectionImport,
        finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
        outcome,
        handled: progress.seen,
        added: progress.stored,
        // A file the library already held changed nothing: it is skipped.
        changed: 0,
        retired: 0,
        failed: progress.failed,
        ended_because: Some(ended_because),
        left,
    };
    let Some(run_id) = run_id else {
        record_job_run(conn, &run, started_at);
        return;
    };
    // The run's own page opens its import run by this one item.
    let mut items = vec![RunItem::new(
        RunItemRole::Trigger,
        RunItemKind::Import,
        run_id.to_string(),
    )];
    items.extend(held_paths(conn, run_id).into_iter().map(|path| {
        let name = path.rsplit(['/', '\\']).next().unwrap_or(&path).to_string();
        RunItem::new(RunItemRole::Skipped, RunItemKind::File, path).with_label(name)
    }));
    record_job_run_items(conn, &run, started_at, &items);
}

/// The files run `run_id` read that the library already held.
fn held_paths(conn: &rusqlite::Connection, run_id: i64) -> Vec<String> {
    let read = || -> rusqlite::Result<Vec<String>> {
        conn.prepare_cached(
            "SELECT path FROM import_entries
             WHERE run_id = ?1 AND outcome IN ('held', 'linked') ORDER BY idx",
        )?
        .query_map([run_id], |row| row.get(0))?
        .collect()
    };
    read().unwrap_or_default()
}

mod batch;
use batch::*;

/// A fixture's take of the write lock, for the tests that read what a job
/// left in the library.
#[cfg(test)]
fn test_engine<R>(
    install: u64,
    work: impl FnOnce(&mut crate::persistence::PersistentEngine) -> R,
) -> Option<R> {
    crate::persistence::with_persistent_engine_for(install, work)
}

#[cfg(test)]
#[allow(
    unsafe_code,
    reason = "reclaims the string the progress entry allocates"
)]
mod tests;
