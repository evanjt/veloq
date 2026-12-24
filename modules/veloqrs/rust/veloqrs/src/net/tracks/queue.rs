//! The download queue: which fetch run holds the network, and each run's progress and cancel flag.

use crate::net::governor::{Dispatch, Intent, Lane};
use crate::poison::Recover;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

/// Why a run wants the network, which decides what waits for what.
///
/// `Interactive` is a screen the athlete is looking at: the map tap that owns
/// no track yet, an activity opened before its download landed. It is one or
/// two activities and somebody is watching it arrive. `Bulk` is the sync's own
/// pass over the window, hundreds of them, with nothing on screen waiting for
/// any particular one.
#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadPriority {
    Interactive,
    Bulk,
}

/// How a track request asks the governor for a slot. A bulk pass has nothing
/// on screen waiting, so it stays behind the requests a screen makes, and it
/// draws on the install's own share rather than an upgrade's catch-up pace.
pub(super) fn track_dispatch(priority: DownloadPriority) -> Dispatch {
    match priority {
        DownloadPriority::Interactive => Dispatch::from(Lane::Interactive),
        DownloadPriority::Bulk => Dispatch::new(Lane::Backfill, Intent::Track),
    }
}

/// One fetch-and-store run's share of the download slot.
struct QueuedRun {
    run: u64,
    total: u32,
    completed: u32,
    cancelled: bool,
    abort_requested: bool,
    abort_notify: Arc<tokio::sync::Notify>,
    priority: DownloadPriority,
    uncapped: bool,
}

/// The runs that have been started, oldest first. The head holds the slot.
///
/// Three callers start a fetch-and-store: the foreground GPS sync, the headless
/// push task and the map's own download. There was one set of counters and one
/// cancel flag, so a second start reset both under the run in flight. The first
/// caller's poll then settled on the second run's guard drop, read no result of
/// its own and reported a download that was still running as a failure, and a
/// cancel aimed at either run stopped both.
///
/// A run joins the queue on the thread that starts it, before the id is handed
/// back, so the slot reads busy from the moment the caller has something to
/// poll. Its own thread waits for the head before fetching anything.
pub(super) struct DownloadQueue {
    runs: std::collections::VecDeque<QueuedRun>,
}

static DOWNLOAD_QUEUE: std::sync::Mutex<DownloadQueue> = std::sync::Mutex::new(DownloadQueue {
    runs: std::collections::VecDeque::new(),
});
static DOWNLOAD_SLOT_FREED: std::sync::Condvar = std::sync::Condvar::new();
static NEXT_DOWNLOAD_RUN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

pub(crate) fn next_download_run() -> u64 {
    NEXT_DOWNLOAD_RUN.fetch_add(1, Ordering::Relaxed)
}

/// Hold an interactive place in the download queue for other network work.
pub(crate) fn claim_interactive_download() -> DownloadSlotGuard {
    let run = next_download_run();
    enqueue_download_with_cap(run, 0, DownloadPriority::Interactive, true);
    hold_download_slot(run)
}

pub(super) fn queue() -> std::sync::MutexGuard<'static, DownloadQueue> {
    DOWNLOAD_QUEUE.lock_recover()
}

impl DownloadQueue {
    /// The run the process-wide poll speaks for, which is the oldest in the
    /// queue: the bulk pass whenever one is running, since an interactive run
    /// joins behind it rather than ahead of it. It reads as active from the
    /// moment it is enqueued, before its own thread has started fetching, so a
    /// caller that has just been handed a run id never polls an idle slot.
    #[cfg(test)]
    fn holder(&self) -> Option<&QueuedRun> {
        self.runs.front()
    }

    fn any_interactive(&self) -> bool {
        self.runs
            .iter()
            .any(|r| r.priority == DownloadPriority::Interactive)
    }

    fn any_uncapped_interactive(&self) -> bool {
        self.runs.iter().any(|r| r.uncapped)
    }

    /// Whether this bulk run may start: no interactive run wants the network,
    /// no other bulk run is fetching, and it is the oldest bulk run waiting.
    fn bulk_may_start(&self, run: u64) -> bool {
        if self.any_interactive() {
            return false;
        }
        let next = self
            .runs
            .iter()
            .find(|r| r.priority == DownloadPriority::Bulk)
            .map(|r| r.run);
        next == Some(run)
    }
}

/// Join the download queue and answer the place taken.
///
/// Called on the thread that starts the run, not the one that fetches, so a
/// caller that has been given a run id is already visible to the poll.
pub fn enqueue_download(run: u64, total: u32, priority: DownloadPriority) {
    enqueue_download_with_cap(run, total, priority, false);
}

fn enqueue_download_with_cap(run: u64, total: u32, priority: DownloadPriority, uncapped: bool) {
    queue().runs.push_back(QueuedRun {
        run,
        total,
        completed: 0,
        cancelled: false,
        abort_requested: false,
        abort_notify: Arc::new(tokio::sync::Notify::new()),
        priority,
        uncapped,
    });
}

/// The priority a run was enqueued with. A run that was never enqueued is a
/// single fetch somebody is waiting on, so it reads as interactive.
pub(super) fn run_priority(run: u64) -> DownloadPriority {
    queue()
        .runs
        .iter()
        .find(|entry| entry.run == run)
        .map_or(DownloadPriority::Interactive, |entry| entry.priority)
}

/// Wait until this run may fetch, and hold that place.
///
/// A bulk run waits for the bulk run ahead of it, as it always has, and now
/// also for any interactive run. An interactive run waits for nothing: it is
/// one activity somebody is watching for, so it goes out beside the bulk pass
/// rather than behind its hundreds, and the bulk pass stops dispatching while
/// it is out (`should_yield_to_interactive`).
///
/// The guard leaves the queue however the fetch thread ends. The crate unwinds
/// rather than aborts and the panic hook logs and returns, so a panic in the
/// fetch thread kills that thread alone: without the guard the slot stayed held
/// for the life of the process, the only consumer polls it every 100 ms and
/// breaks on nothing else, and the app spun at 10 Hz behind a sync banner that
/// never cleared.
pub fn hold_download_slot(run: u64) -> DownloadSlotGuard {
    let mut guard = queue();
    loop {
        let entry = guard
            .runs
            .iter()
            .find(|r| r.run == run)
            .map(|r| (r.priority, r.cancelled))
            // A run nobody enqueued is a test or a caller that skipped the
            // queue. It fetches, and speaks for nothing.
            .unwrap_or((DownloadPriority::Interactive, false));
        if entry.1 || entry.0 == DownloadPriority::Interactive || guard.bulk_may_start(run) {
            return DownloadSlotGuard { run };
        }
        guard = DOWNLOAD_SLOT_FREED
            .wait(guard)
            .unwrap_or_else(|e| e.into_inner());
    }
}

/// Whether this run should hold its next request back.
///
/// True for a bulk run while any interactive run is queued or fetching. The
/// bulk pass has fifty requests in flight and the governor paces every one of
/// them, so a tap that arrives mid-pass would otherwise sit behind whatever
/// share of those hundreds is still to dispatch.
pub fn should_yield_to_interactive(run: u64) -> bool {
    let guard = queue();
    let mine = guard.runs.iter().find(|r| r.run == run);
    match mine {
        Some(entry) if entry.priority == DownloadPriority::Bulk => guard.any_interactive(),
        _ => false,
    }
}

pub struct DownloadSlotGuard {
    run: u64,
}

impl Drop for DownloadSlotGuard {
    fn drop(&mut self) {
        leave_download_queue(self.run);
    }
}

/// Drop a run from the queue whether it ever held the slot or not.
pub fn leave_download_queue(run: u64) {
    queue().runs.retain(|r| r.run != run);
    DOWNLOAD_SLOT_FREED.notify_all();
}

/// Ask the running download to stop. Returns whether there was one.
///
/// Cooperative: the fetch and the storing loop both check between activities,
/// so a request already in flight finishes and no further one is dispatched.
/// Stopping mid-activity would leave a track half written, and the loop is the
/// only place the library is whole.
/// Scoped to the named run, wherever it sits in the queue, so a cancel cannot
/// reach the run ahead of it or the one that starts next. A run that has left
/// the queue answers false and nothing is armed for a later one.
pub fn cancel_download(run: u64) -> bool {
    let mut guard = queue();
    match guard.runs.iter_mut().find(|r| r.run == run) {
        Some(entry) => {
            entry.cancelled = true;
            DOWNLOAD_SLOT_FREED.notify_all();
            true
        }
        None => false,
    }
}

/// Ask every running and queued download to stop before the engine closes.
pub fn cancel_all_downloads() {
    let mut guard = queue();
    for run in &mut guard.runs {
        run.cancelled = true;
        run.abort_requested = true;
        run.abort_notify.notify_one();
    }
    DOWNLOAD_SLOT_FREED.notify_all();
}

/// What wakes a run's in-flight requests when it is cancelled, `None` once the
/// run has left the queue.
pub(super) fn abort_notify(run: u64) -> Option<Arc<tokio::sync::Notify>> {
    queue()
        .runs
        .iter()
        .find(|entry| entry.run == run)
        .map(|entry| Arc::clone(&entry.abort_notify))
}

/// Whether this run has been asked to stop.
pub fn download_cancelled(run: u64) -> bool {
    queue().runs.iter().any(|r| r.run == run && r.cancelled)
}

pub(super) fn download_abort_requested(run: u64) -> bool {
    queue()
        .runs
        .iter()
        .any(|r| r.run == run && r.abort_requested)
}

/// Count one activity against the run that fetched it.
///
/// Against the run and not against the holder, because an interactive run now
/// fetches beside a bulk pass and either one's completions would otherwise be
/// counted by whichever was admitted first.
pub fn increment_run_download_progress(run: u64) {
    if let Some(entry) = queue().runs.iter_mut().find(|r| r.run == run) {
        // A retry pass re-counts the ids it offers again.
        entry.completed = (entry.completed + 1).min(entry.total);
    }
}

/// Current progress for the FFI poll: the holder's counters, and whether any
/// run is still queued.
///
/// A caller waiting its turn reads the holder's counters rather than its own.
/// That keeps the poll's stall deadline honest, which is on movement and not on
/// wall clock, and the bar it feeds is scaled against the caller's own id count
/// anyway.
#[cfg(test)]
pub fn get_download_progress() -> (u32, u32, bool) {
    let guard = queue();
    match guard.holder() {
        Some(holder) => (holder.completed, holder.total, true),
        None => (0, 0, false),
    }
}

/// Progress for one run alone. Inactive once that run has left the queue,
/// whatever else is downloading.
pub fn run_download_progress(run: u64) -> (u32, u32, bool) {
    let guard = queue();
    match guard.runs.iter().find(|r| r.run == run) {
        Some(entry) => (entry.completed, entry.total, true),
        None => (0, 0, false),
    }
}

/// How long a bulk request waits for interactive runs before going anyway.
///
/// A track request that wedges must not stop the sync for the session. The
/// first-use claim instead holds bulk until the readiness step exits.
const INTERACTIVE_YIELD_CAP: std::time::Duration = std::time::Duration::from_secs(15);

/// How often the gate looks again. Short enough that the pause after the
/// interactive run finishes is not itself the delay.
const INTERACTIVE_YIELD_POLL: std::time::Duration = std::time::Duration::from_millis(25);

/// Pause a bulk run's next request while an interactive one wants the network.
pub(super) async fn wait_out_interactive_runs(run: u64) {
    if !should_yield_to_interactive(run) {
        return;
    }
    let until = Instant::now() + INTERACTIVE_YIELD_CAP;
    while should_yield_to_interactive(run)
        && (Instant::now() < until || queue().any_uncapped_interactive())
    {
        tokio::time::sleep(INTERACTIVE_YIELD_POLL).await;
    }
}

// Dispatch pace is the governor's job now (≤8 req/s across the whole process),
// so this module no longer carries its own burst/sustained intervals.

#[cfg(test)]
pub(crate) fn reset_download_queue() {
    queue().runs.clear();
    DOWNLOAD_SLOT_FREED.notify_all();
}
