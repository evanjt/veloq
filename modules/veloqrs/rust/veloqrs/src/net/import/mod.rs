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
    *SNAPSHOT.lock_recover() = Some(snapshot);
}

/// Replaces a `Running` snapshot with `Stopped` when a job's thread ends
/// without publishing its own last state, as a panic does, so the screen and the
/// service notice never show a job that is gone as still running.
struct ShownState;

impl Drop for ShownState {
    fn drop(&mut self) {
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
                    record_import_run(&e.db, &ended, Some(started_at))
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
    Ok(archive::progress_of(report.rides()))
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

/// The names the index files of the collection at `root` give its rides. An
/// index the walk stopped reading keeps what it read before.
fn read_index(root: &Path) -> sidecar::Index {
    let (index, unread) = sidecar::read(root);
    if let Some(e) = unread {
        log::warn!("veloqrs: [import] the index files were not read: {}", e.0);
    }
    index
}

/// The wellness days the JSON files of the collection at `root` hold, which
/// its FIT files then fill as the walk reads them, and whether the walk of
/// the JSON stopped early. A walk that stopped keeps what it read.
pub(super) fn read_wellness(root: &Path) -> (Wellness, bool) {
    let (wellness, unread) = veloq_import::wellness::read(root);
    if let Some(e) = &unread {
        log::warn!(
            "veloqrs: [import] the wellness files were not read: {}",
            e.0
        );
    }
    (wellness, unread.is_some())
}

/// Wellness days as the library stores them.
pub(super) fn upstream_days(wellness: Wellness) -> Vec<UpstreamDay> {
    wellness
        .into_days()
        .into_iter()
        .map(|day| UpstreamDay {
            date: day.date,
            hrv_method: day.hrv_rmssd.map(|_| "rmssd".to_string()),
            hrv: day.hrv_rmssd,
            resting_hr: day.resting_hr,
            weight: day.weight_kg,
            sleep_secs: day.sleep_secs,
            sleep_score: day.sleep_score,
            steps: day.steps.map(f64::from),
            vo2max: day.vo2max,
            body_fat: day.body_fat,
            raw: None,
        })
        .collect()
}

/// Store the wellness days read under files, and note
/// on run `run_id` how many the files held, whether every file was read, and
/// how many were stored. A refused day write still notes the days found, so
/// the run holds them found and none stored. The rides go on whether or not
/// the days were written. Once the days are committed, a wellness read that is
/// already open is told of the change, and none is told when no shown day
/// moved.
fn store_wellness(install: u64, run_id: i64, wellness: Wellness, unread: bool) {
    let days = upstream_days(wellness);
    let count = u32::try_from(days.len()).unwrap_or(u32::MAX);
    let mut shown_changed = Vec::new();
    let written = write(install, |e| -> rusqlite::Result<()> {
        let tx = crate::persistence::WriteTxn::begin(&e.db)?;
        import_runs::set_wellness_found(&tx, run_id, count, unread)?;
        shown_changed = wellness_store::write_file_days(&tx, &days)?;
        import_runs::set_wellness_days(&tx, run_id, count)?;
        tx.commit()
    });
    if matches!(written, Some(Ok(()))) && !shown_changed.is_empty() {
        crate::observer::notify(crate::observer::Announcement::BodyStored {
            kind: "wellness".to_string(),
            activity_id: String::new(),
        });
    }
    let Some(Err(e)) = written else {
        return;
    };
    log::warn!("veloqrs: [import] the wellness days were not written: {e}");
    let noted = write(install, |e| {
        import_runs::set_wellness_found(&e.db, run_id, count, unread)
    });
    if let Some(Err(e)) = noted {
        log::warn!("veloqrs: [import] the wellness days found were not noted: {e}");
    }
}

/// What an index says of a ride, as the list entry a stored ride takes its
/// name, description and sport from, and its offset, elapsed time and
/// distance when its file gives none.
fn listed(listing: &sidecar::Listing) -> ListedActivity {
    let wall = |unix: i64| {
        chrono::DateTime::from_timestamp(unix, 0)
            .map(|at| at.format("%Y-%m-%d %H:%M:%S").to_string())
    };
    let start = listing.start_unix;
    ListedActivity {
        activity_id: 0,
        start_time_local: start
            .zip(listing.utc_offset_secs)
            .and_then(|(start, offset)| wall(start + offset)),
        start_time_gmt: listing.utc_offset_secs.and(start).and_then(wall),
        activity_name: listing.name.clone(),
        description: listing.description.clone(),
        activity_type: listing
            .sport
            .clone()
            .map(|type_key| crate::net::garmin::wire::ActivityType { type_key }),
        duration: None,
        elapsed_duration: listing.elapsed_secs,
        distance: listing.distance_m,
        manual_activity: None,
    }
}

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
        record_import_run(&tx, ended, started_at);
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
) {
    use crate::persistence::job_failures::FfiJobFailureReason as Reason;
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_job_run,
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
    record_job_run(
        conn,
        &JobRun {
            job: BackgroundJob::CollectionImport,
            finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
            outcome,
            handled: progress.seen,
            added: progress.stored,
            changed: progress.already_stored,
            retired: 0,
            failed: progress.failed,
            ended_because: Some(ended_because),
            left,
        },
        started_at,
    );
}

/// A decoded file waiting for its batch's transaction.
struct Decoded {
    key: String,
    digest: String,
    bytes: Vec<u8>,
    prepared: Result<Prepared, IngestError>,
}

/// An entry walked and not yet written: its record, and what storing it takes
/// when it is a ride to store.
struct Pending {
    record: EntryRecord,
    decoded: Option<Decoded>,
    held: Option<HeldText>,
}

/// Entries walked and not yet written. A batch commits its rows, their
/// checkpoints on the run and what its rides owe the library as one
/// transaction, so a kill leaves a whole batch or none of it.
#[derive(Default)]
struct Batch {
    pending: Vec<Pending>,
    /// The bytes of the rides waiting in `pending`.
    held: usize,
    tracked: u32,
    /// The names the collection's index files give its rides.
    index: sidecar::Index,
    /// Whether each entry is written as soon as it is read.
    careful: bool,
    /// The entry of the run that first held each file read, so the same
    /// bytes again are a copy of it.
    firsts: HashMap<String, u64>,
    /// The wellness days read so far.
    wellness: Wellness,
}

impl Batch {
    fn push(&mut self, record: EntryRecord, decoded: Option<Decoded>, held: Option<HeldText>) {
        self.held += decoded.as_ref().map_or(0, |d| d.bytes.len());
        self.pending.push(Pending {
            record,
            decoded,
            held,
        });
    }

    fn is_full(&self) -> bool {
        self.careful || self.pending.len() >= FILES_PER_BATCH || self.held >= BATCH_BYTES
    }

    /// Write every pending entry and its checkpoint in one transaction, then
    /// tell the feed the stored rides are there.
    fn finish(
        &mut self,
        install: u64,
        run_id: Option<i64>,
        progress: &mut Progress,
    ) -> Result<(), Halt> {
        if self.pending.is_empty() {
            return Ok(());
        }
        let pending = std::mem::take(&mut self.pending);
        self.held = 0;
        let now = now();
        let mut stored_keys = Vec::new();
        let mut owed = Vec::new();
        let mut tracked = 0u32;
        let mut full = false;
        let before = progress.clone();
        let written = write(install, |e| {
            crate::persistence::begin_write_txn(&e.db)?;
            for entry in pending {
                let Pending {
                    mut record,
                    decoded,
                    held,
                } = entry;
                if let Some(decoded) = decoded {
                    store_decoded(
                        e,
                        &mut record,
                        decoded,
                        progress,
                        &mut stored_keys,
                        &mut owed,
                        &mut tracked,
                        &mut full,
                    );
                    // SQLite may have rolled the transaction back already, and
                    // each write after that would commit alone.
                    if full {
                        break;
                    }
                }
                if let Some(held) = held {
                    fill_listed(
                        e,
                        &held.row,
                        held.name.as_deref(),
                        held.description.as_deref(),
                    );
                }
                progress.current = Some(record.path.clone());
                if let Some(run_id) = run_id
                    && let Err(error) = import_runs::record_entry(&e.db, run_id, &record, now)
                {
                    // The ride is stored either way. Unrecorded, the entry is
                    // read again by a resume and found held by its key.
                    log::warn!(
                        "veloqrs: [import] {} was not recorded: {error}",
                        record.path
                    );
                }
            }
            if full {
                crate::persistence::rollback_write_txn(&e.db);
                return Err(rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
                    None,
                ));
            }
            // The rows the batch joined are owed the same work as those it stored,
            // once for the batch.
            let mut finished = stored_keys.clone();
            finished.extend(owed);
            finish_batch(e, &finished);
            crate::persistence::commit_write_txn(&e.db)
        });
        match written {
            None => return Err(Halt::Unstorable),
            Some(Err(e)) => {
                log::warn!("veloqrs: [import] a batch was not written: {e}");
                // The batch rolled back whole, so its rows are not stored.
                *progress = before;
                return Err(if crate::persistence::is_disk_full(&e) {
                    Halt::Storage
                } else {
                    Halt::Unstorable
                });
            }
            Some(Ok(())) => {}
        }
        self.tracked += tracked;
        if !stored_keys.is_empty() {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
        Ok(())
    }

    /// Note the tracked rows once for section detection and let it run.
    fn condition(&mut self, install: u64) {
        if self.tracked == 0 {
            return;
        }
        use crate::persistence::sections::conditioning;
        conditioning::note_stored_for(install, std::mem::take(&mut self.tracked));
        conditioning::condition_pending();
    }
}

/// Whether the library holds a row under `key`, read off the engine's lock.
/// The store checks again, so this only spares the decode of a repeat.
fn holds(key: &str) -> bool {
    crate::error::with_reader(|conn| {
        conn.query_row(
            "SELECT 1 FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |_| Ok(()),
        )
        .is_ok()
    })
    .unwrap_or(false)
}

/// The row `import_seen` keeps for a file of this digest that was refused as
/// not an activity, read off the engine's lock. The file's type is a function
/// of its bytes, so a repeat takes the refusal from that row, as a held ride is
/// taken by its digest. Which refusals hold is `settled_refusal`'s to say, the
/// same as the scan's.
fn refused_before(digest: &str) -> Option<import_runs::Seen> {
    crate::error::with_reader(|conn| import_runs::seen(conn, digest).ok().flatten())
        .ok()
        .flatten()
        .filter(|seen| import_runs::settled_refusal(seen) == Some(Outcome::NotActivity))
}

fn note_failure(progress: &mut Progress, name: &str, key: Option<String>, reason: Refusal) {
    progress.failed += 1;
    if progress.failures.len() < MAX_LISTED_FAILURES {
        progress.failures.push(Failure {
            name: name.to_string(),
            key,
            reason,
        });
    }
}

/// An entry's record with no bytes behind it.
fn unread(idx: u64, name: String, outcome: Outcome, reason: Option<Refusal>) -> EntryRecord {
    EntryRecord {
        idx,
        path: name,
        size: None,
        sha256: None,
        outcome,
        activity_id: None,
        reason,
        facts: FileFacts::default(),
        rivals: Vec::new(),
        copy_of: None,
    }
}

/// Count entry `idx` and read what it is, then queue it on the batch with its
/// record, which moves run past it when the batch is written. A file whose
/// digest is not `expected`, when that is given, is failed unread.
fn settle_entry(
    idx: u64,
    entry: Entry,
    expected: Option<&str>,
    progress: &mut Progress,
    batch: &mut Batch,
) {
    let (record, decoded, held) = match entry {
        Entry::Skipped { name } => {
            progress.skipped += 1;
            (unread(idx, name, Outcome::Unsupported, None), None, None)
        }
        Entry::Fit { name, bytes } | Entry::OtherFormat { name, bytes } => match bytes {
            Err(failure) => {
                let reason = Refusal::of_failure(failure);
                note_failure(progress, &name, None, reason.clone());
                (
                    unread(idx, name, Outcome::Unreadable, Some(reason)),
                    None,
                    None,
                )
            }
            Ok(bytes) => read_file(
                idx,
                name,
                bytes,
                expected,
                progress,
                &batch.index,
                &mut batch.firsts,
                &mut batch.wellness,
            ),
        },
    };
    batch.push(record, decoded, held);
}

/// Queue entry `idx`, which ended the app twice, on the batch as failed,
/// without reading it.
fn settle_left_out(idx: u64, entry: Entry, progress: &mut Progress, batch: &mut Batch) {
    let name = entry_name(entry);
    let reason = Refusal::of(FfiImportReason::LeftOut);
    note_failure(progress, &name, None, reason.clone());
    let record = unread(idx, name, Outcome::Unreadable, Some(reason));
    batch.push(record, None, None);
}

/// Decode `bytes` as the format they are: a GPX or TCX by the root element at
/// their head, else a FIT.
///
/// `name` is the entry's name in the collection, which an index may list.
fn prepare_any(
    key: &str,
    name: &str,
    bytes: &[u8],
    index: &sidecar::Index,
) -> Result<Prepared, IngestError> {
    prepare_decoded(key, name, veloq_import::read_text_ride(bytes), bytes, index)
}

/// The track of the file `bytes`, from its positions alone: what
/// [`prepare_any`] would give as `coords`, without the streams, laps and body
/// a placement has no use for.
fn positions_any(key: &str, bytes: &[u8]) -> Result<Vec<crate::GpsPoint>, IngestError> {
    let positions: Vec<Option<(f64, f64)>> = match veloq_import::read_text_ride(bytes) {
        Some(text) => {
            let (activity, _) = text.map_err(|fault| IngestError::Storage(fault.to_string()))?;
            activity.samples.iter().map(|s| s.position).collect()
        }
        None => veloq_import::fit::read_positions(bytes).map_err(IngestError::Fit)?,
    };
    crate::net::garmin::ingest::track_of_positions(key, &positions)
}

/// [`prepare_any`] with the text decode of `bytes` already read, so a caller
/// that has classed the file by it decodes it once.
fn prepare_decoded(
    key: &str,
    name: &str,
    text: Option<Result<(veloq_import::fit::FitActivity, &'static str), veloq_import::TextFault>>,
    bytes: &[u8],
    index: &sidecar::Index,
) -> Result<Prepared, IngestError> {
    let Some(text) = text else {
        let listing = listing_of_fit(index, name, bytes);
        return prepare_file_listed(key, bytes, listing.map(listed).as_ref());
    };
    let (activity, format) = text.map_err(|fault| IngestError::Storage(fault.to_string()))?;
    let listing = index.listing(
        name,
        Some(activity.start_unix),
        activity.totals.elapsed_secs,
    );
    prepare_activity(
        key.to_string(),
        &activity,
        listing.map(listed).as_ref(),
        format,
    )
}

/// The entry of `index` a FIT file named `name` is listed by: its name, else
/// the one whose start and length the file's own header matches.
fn listing_of_fit<'a>(
    index: &'a sidecar::Index,
    name: &str,
    bytes: &[u8],
) -> Option<&'a sidecar::Listing> {
    index.for_file(name).or_else(|| {
        let peeked = crate::fit::peek(bytes).ok()?;
        index.for_ride(peeked.start_unix?, peeked.elapsed_secs)
    })
}

/// The row a file of this digest is held as, or the row a ride with this key
/// is held under.
fn held_row(key: &str, digest: &str) -> Option<String> {
    if holds(key) {
        return Some(key.to_string());
    }
    crate::error::with_reader(|conn| {
        crate::persistence::ride_sources::settled_file_row(conn, digest).ok()
    })
    .ok()
    .flatten()
    .flatten()
}

/// What an index lists for a file the library already holds as `row`, and
/// which the batch writes onto that row. A text ride is decoded only when the
/// collection has an index at all, since its entry may match by start.
fn held_text(row: String, index: &sidecar::Index, name: &str, bytes: &[u8]) -> Option<HeldText> {
    if index.is_empty() {
        return None;
    }
    let listing = match veloq_import::read_text_ride(bytes) {
        None => listing_of_fit(index, name, bytes),
        Some(Ok((activity, _))) => index.listing(
            name,
            Some(activity.start_unix),
            activity.totals.elapsed_secs,
        ),
        Some(Err(_)) => None,
    }?;
    Some(HeldText {
        row,
        name: listing.name.clone(),
        description: listing.description.clone(),
    })
}

/// What a collection's index gives a held ride, to be written after the
/// batch's rides are stored.
struct HeldText {
    row: String,
    name: Option<String>,
    description: Option<String>,
}

/// Fill the listed name and description onto `row`, as far as the athlete's
/// own words and the row's existing name allow. A failure is logged; the ride
/// keeps the name it had.
fn fill_listed(
    e: &mut crate::persistence::PersistentEngine,
    row: &str,
    name: Option<&str>,
    description: Option<&str>,
) {
    if let Err(error) = e.fill_listed_text(row, name, description) {
        log::warn!("veloqrs: [import] the listed names of {row} were not written: {error}");
    }
}

/// What a decoded file says about its ride.
fn facts_of(prepared: &Prepared) -> FileFacts {
    let raw = serde_json::from_str::<serde_json::Value>(&prepared.body.raw).ok();
    let elapsed_s = raw
        .as_ref()
        .and_then(|raw| raw.get("elapsed_time").and_then(serde_json::Value::as_i64));
    let distance_m = raw
        .as_ref()
        .and_then(|raw| raw.get("distance").and_then(serde_json::Value::as_f64));
    FileFacts {
        file_type: Some(prepared.format.to_string()),
        start_utc: Some(prepared.start_unix),
        start_local: Some(prepared.identity.start_local),
        sport: Some(prepared.sport.clone()),
        elapsed_s,
        distance_m,
        device_serial: prepared.identity.device_serial,
        created_unix: prepared.identity.created_unix,
    }
}

/// Read the file `name` holds, entry `idx` of the walk, as far as the library
/// need not be written to: what it already holds or refuses is settled here,
/// and a ride to store comes back decoded. A file whose digest is not
/// `expected`, when that is given, is failed and not stored. A file an earlier
/// entry of the run held, as `firsts` records, is a copy of it and read no
/// further.
fn read_file(
    idx: u64,
    name: String,
    bytes: Vec<u8>,
    expected: Option<&str>,
    progress: &mut Progress,
    index: &sidecar::Index,
    firsts: &mut HashMap<String, u64>,
    wellness: &mut Wellness,
) -> (EntryRecord, Option<Decoded>, Option<HeldText>) {
    let digest = file_digest(&bytes);
    if expected.is_some_and(|expected| expected != digest) {
        let reason = Refusal::of(FfiImportReason::ChangedSinceScan);
        note_failure(progress, &name, None, reason.clone());
        return (
            unread(idx, name, Outcome::Unreadable, Some(reason)),
            None,
            None,
        );
    }
    let key = file_source_key_of_digest(&digest);
    let mut record = EntryRecord {
        idx,
        path: name,
        size: u64::try_from(bytes.len()).ok(),
        sha256: Some(digest.clone()),
        outcome: Outcome::Held,
        activity_id: Some(key.clone()),
        reason: None,
        facts: FileFacts::default(),
        rivals: Vec::new(),
        copy_of: None,
    };
    match firsts.get(&digest) {
        Some(&first) if first != idx => {
            progress.copies += 1;
            record.activity_id = None;
            record.copy_of = Some(first);
            return (record, None, None);
        }
        Some(_) => {}
        None => {
            firsts.insert(digest.clone(), idx);
        }
    }
    // Read before what the library recorded of the file, so a collection
    // imported again gives its days again.
    if veloq_import::wellness_fit::is_wellness_fit(&bytes) {
        wellness.add_fit(&bytes);
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = Some(Refusal::with(
            FfiImportReason::NotActivity,
            import_runs::WELLNESS_REASON,
        ));
        record.facts.file_type = crate::fit::file_type(&bytes).map(crate::fit::file_type_name);
        return (record, None, None);
    }
    if let Some(row) = held_row(&key, &digest) {
        progress.already_stored += 1;
        let held = held_text(row, index, &record.path, &bytes);
        return (record, None, held);
    }
    if let Some(refused) = refused_before(&digest) {
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = refused.reason;
        record.facts = refused.facts;
        return (record, None, None);
    }
    if let Some(kind) =
        crate::fit::file_type(&bytes).filter(|kind| *kind != crate::fit::FILE_TYPE_ACTIVITY)
    {
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = Some(Refusal::of(FfiImportReason::NotActivity));
        record.facts.file_type = Some(crate::fit::file_type_name(kind));
        return (record, None, None);
    }
    let text = veloq_import::read_text_ride(&bytes);
    if let Some(Err(veloq_import::TextFault::NoRecording { format })) = &text {
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = Some(Refusal::of(FfiImportReason::Route));
        record.facts.file_type = Some((*format).to_string());
        return (record, None, None);
    }
    // The decode runs before the engine is taken, so the lock is held for the
    // writes alone.
    let prepared = prepare_decoded(&key, &record.path, text, &bytes, index);
    if let Err(IngestError::Fit(no_activity @ crate::fit::FitParseError::NoActivity)) = &prepared {
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = Some(Refusal::of(FfiImportReason::NotActivity));
        record.facts.file_type = Some("fit".to_string());
        return (record, None, None);
    }
    if let Ok(prepared) = &prepared {
        record.facts = facts_of(prepared);
    }
    let decoded = Decoded {
        key,
        digest,
        bytes,
        prepared,
    };
    (record, Some(decoded), None)
}

/// Write one decoded file inside the batch's transaction and say what became
/// of it on its `record`. A stored ride's key joins `stored_keys`.
fn store_decoded(
    e: &mut crate::persistence::PersistentEngine,
    record: &mut EntryRecord,
    decoded: Decoded,
    progress: &mut Progress,
    stored_keys: &mut Vec<String>,
    owed: &mut Vec<String>,
    tracked: &mut u32,
    full: &mut bool,
) {
    let Decoded {
        key,
        digest,
        bytes,
        prepared,
    } = decoded;
    let mut ambiguous = false;
    let decoded = prepared.is_ok();
    let file = crate::persistence::SourceKind::Files;
    let stored = match place_file(e, &prepared, file, &digest, &[]) {
        Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) | Placed::Within(row) => {
            let linked = link_to_row_owing(
                e,
                &row,
                file,
                &bytes,
                &prepared,
                (file, digest.as_str()),
                owed,
            );
            // A race lying on its first leg names nothing of the leg.
            if let Ok(prepared) = &prepared
                && !lies_on_leg(&e.db, prepared, &row).unwrap_or(true)
            {
                fill_listed(
                    e,
                    &row,
                    prepared.listed_name.as_deref(),
                    prepared.listed_description.as_deref(),
                );
            }
            linked
        }
        Placed::New { rivals } => {
            ambiguous = !rivals.is_empty();
            record.rivals = rivals;
            settle(e, &key, Kept::Table { source: file }, &bytes, prepared)
        }
    };
    match stored {
        Ok(Ingested::Stored { tracked: has_track }) => {
            progress.stored += 1;
            progress.ambiguous += u32::from(ambiguous);
            if progress.stored_keys.len() < MAX_LISTED_KEYS {
                progress.stored_keys.push(key.clone());
            }
            if ambiguous && progress.ambiguous_keys.len() < MAX_LISTED_KEYS {
                progress.ambiguous_keys.push(key.clone());
            }
            stored_keys.push(key);
            *tracked += u32::from(has_track);
            record.outcome = if ambiguous {
                Outcome::Ambiguous
            } else {
                Outcome::Stored
            };
        }
        Ok(Ingested::AlreadyStored) => progress.already_stored += 1,
        Ok(Ingested::Linked { to }) => {
            progress.already_stored += 1;
            progress.linked += 1;
            record.outcome = Outcome::Linked;
            record.activity_id = Some(to);
        }
        Err(IngestError::EngineClosed) => {}
        Err(error) => {
            log::warn!("veloqrs: [import] {} did not store: {error}", record.path);
            if matches!(&error, IngestError::Storage(why) if why.contains("disk is full")) {
                *full = true;
            }
            let reason = refusal_of(&error, decoded);
            note_failure(progress, &record.path, Some(key), reason.clone());
            record.outcome = Outcome::Unreadable;
            record.activity_id = None;
            record.reason = Some(reason);
        }
    }
}

/// The refusal of a file whose store failed with `error`. A file that had not
/// decoded before the store was tried did not decode, whatever the error is
/// called.
fn refusal_of(error: &IngestError, decoded: bool) -> Refusal {
    match error {
        IngestError::Fit(e) => Refusal::with(FfiImportReason::DidNotDecode, e.to_string()),
        IngestError::Undecodable(e) => Refusal::with(FfiImportReason::DidNotDecode, e.clone()),
        IngestError::Storage(e) if !decoded => {
            Refusal::with(FfiImportReason::DidNotDecode, e.clone())
        }
        IngestError::Storage(e) => Refusal::with(FfiImportReason::NotStored, e.clone()),
        IngestError::EngineClosed => Refusal::with(FfiImportReason::NotStored, error.to_string()),
    }
}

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
