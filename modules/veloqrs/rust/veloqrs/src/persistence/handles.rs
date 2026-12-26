use super::*;

/// What a detection worker hands back: the sections it found and the ids of
/// the activities it read.
pub(super) type DetectionOutput = (Vec<FrequentSection>, Vec<String>);

/// Handle for background section detection.
pub struct SectionDetectionHandle {
    pub(super) receiver: mpsc::Receiver<DetectionOutput>,
    /// The final cache update, when a checkpoint drain met it first.
    pub(super) final_update: std::sync::Mutex<Option<CacheUpdate>>,
    /// Out-of-band channel for the detector's evidence-cache update.
    /// The worker sends this BEFORE the section result on `receiver`, so a
    /// `Ready`/`recv` on the main channel guarantees the cache is already
    /// available to `take_cache`. The no-new-activities short-circuit does not
    /// send here, so `take_cache` returns None and the
    /// caller leaves the engine cache untouched.
    pub(super) cache_receiver: mpsc::Receiver<CacheUpdate>,
    /// The newest mid-fold checkpoint. Off the channel on purpose: a run the
    /// follower never polls would otherwise queue one every two seconds.
    pub(super) checkpoint: Arc<CheckpointSlot>,
    /// Shared progress state
    pub progress: SectionDetectionProgress,
    /// Set by a self-applying worker once its own apply has landed. Present
    /// only for the runs that apply on the worker, so the poll knows whether
    /// the message on `receiver` is a result to save or a run already saved.
    pub(super) worker_applied: Option<Arc<AtomicBool>>,
    /// Raised by `request_cancel`, read by the worker between stages.
    pub(super) cancel: Arc<AtomicBool>,
    /// What the run's regroup left owed, beside the groups epoch it captured
    /// at spawn. Written by the worker before it sends its result, and only
    /// by a run that reached the regroup step, so a caller that applies the
    /// result can settle the flag the way a self-applying run does.
    pub(super) run_groups: Arc<OnceLock<(bool, u64)>>,
}

/// What a poll that observes completion still has to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkerApply {
    /// Nothing was applied on the worker: the caller applies the result it
    /// received, which is what every blocking consumer does.
    Caller,
    /// The worker applied its own result before reporting finished, so the
    /// message on the channel is a completion signal and nothing more.
    Landed,
    /// The worker was to apply and could not. Its result went with the
    /// attempt, so the caller must report the failure rather than save the
    /// empty message left behind.
    Failed,
}

/// Non-blocking poll result that distinguishes a still-running worker from
/// one that died without sending (panic, early abort). Collapsing the two
/// into "running" leaves the handle installed forever: no new detection can
/// start and sections/routes silently stop updating for the whole session.
pub enum WorkerPoll<T> {
    Ready(T),
    Running,
    Died,
}

impl SectionDetectionHandle {
    /// Ask the run to stop. Cooperative: the worker checks between stages and
    /// after each cluster the fold cuts, so a cancel ends the fold at its next
    /// cluster boundary and discards the run rather than saving a partial
    /// catalogue. The grouping call is atomic, so a cancel that lands inside it
    /// does not shorten it.
    pub fn request_cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    /// What the run's regroup left owed and the groups epoch it captured at
    /// spawn, for a caller applying the result to settle the flag with
    /// `adopt_run_groups`. `None` from a run that never reached the regroup
    /// step, which decided nothing about the grouping.
    pub(crate) fn run_groups(&self) -> Option<(bool, u64)> {
        self.run_groups.get().copied()
    }

    /// Whether this run has been asked to stop.
    pub fn cancel_requested(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    /// Whether this run applied its own result. Only meaningful once the
    /// main channel has answered `Ready`: the worker sets the flag before it
    /// sends.
    pub fn worker_apply(&self) -> WorkerApply {
        match &self.worker_applied {
            None => WorkerApply::Caller,
            Some(flag) if flag.load(Ordering::SeqCst) => WorkerApply::Landed,
            Some(_) => WorkerApply::Failed,
        }
    }

    /// Non-blocking poll that also reports a dead worker thread.
    pub fn poll_state(&self) -> WorkerPoll<DetectionOutput> {
        match self.receiver.try_recv() {
            Ok(v) => WorkerPoll::Ready(v),
            Err(mpsc::TryRecvError::Empty) => WorkerPoll::Running,
            Err(mpsc::TryRecvError::Disconnected) => WorkerPoll::Died,
        }
    }

    /// Get current progress.
    pub fn get_progress(&self) -> (String, u32, u32) {
        (
            self.progress.get_phase(),
            self.progress.get_completed(),
            self.progress.get_total(),
        )
    }

    /// Wait for detection to complete, or for the phase it ended in.
    ///
    /// A run sends nothing when it was refused before it started, when the
    /// worker could not open its database, and when it died. None of those is
    /// a catalogue, and a caller that read the absence as an empty one
    /// reported a run that never happened as a verdict about the library. So
    /// the phase travels in the `Err`, rather than being left on `progress`
    /// for a caller to have cloned before this consumed the handle.
    pub fn recv(self) -> Result<DetectionOutput, String> {
        let progress = self.progress.clone();
        self.receiver.recv().map_err(|_| progress.get_phase())
    }

    /// Take the detector's evidence-cache update, if any. The short-circuit
    /// sends none, leaving the engine cache as-is.
    /// Call only after the main result is `Ready`/recv'd, the worker sends the
    /// cache first, so by then it is present.
    pub fn take_cache(&self) -> Option<CacheUpdate> {
        if let Some(u) = self.final_update.lock_recover().take() {
            return Some(u);
        }
        while let Ok(u) = self.cache_receiver.try_recv() {
            if !u.checkpoint {
                return Some(u);
            }
        }
        None
    }

    /// The newest checkpoint the worker has left, or None. The slot holds one,
    /// so this is a take rather than a drain and the channel is untouched.
    pub fn take_checkpoint(&self) -> Option<CacheUpdate> {
        self.checkpoint.take()
    }

    /// The slot this run writes its checkpoints into.
    ///
    /// Handed out so a follower can hold on to the one run it started and tell
    /// it from whatever occupies the slot later, which no id on the handle
    /// would do any better.
    pub fn checkpoint_slot(&self) -> Arc<CheckpointSlot> {
        Arc::clone(&self.checkpoint)
    }

    /// Block for the section result AND collect the evidence-cache update in one
    /// call (the cutover and harness path; the background poller uses
    /// `poll_state` + `take_cache`). `recv()` blocks until the worker has sent
    /// the main result, which it does AFTER the cache, so by then every update
    /// the run produced is already queued.
    ///
    /// The worker sends the authoritative update LAST, behind any number of
    /// throttled mid-fold checkpoints, so a single `try_recv` would hand back
    /// the FIRST checkpoint: clusters still dirty, `leaves` stripped, and
    /// `folded_ids` already claiming the whole pool. Adopting that as final
    /// makes the next detect compute `pool - folded = {}` and reload the whole
    /// pool anyway, and loses every fork attribution, since a checkpoint
    /// carries no `boundaries`. So drain to the first non-checkpoint update,
    /// and fall back to the checkpoint slot only when the run ended without
    /// one.
    pub fn recv_with_cache(self) -> (Option<DetectionOutput>, Option<CacheUpdate>) {
        let (state, cache) = self.recv_state_with_cache();
        match state {
            WorkerPoll::Ready(v) => (Some(v), cache),
            _ => (None, cache),
        }
    }

    /// The same read, keeping the one distinction `recv_with_cache` throws
    /// away: a worker that died without sending against a run with nothing to
    /// report.
    ///
    /// A panic inside the fold drops the sender, and `recv().ok()` then answers
    /// `None`, which every caller treats as an empty catalogue and applies. The
    /// previous catalogue stands and nothing says the detect never happened.
    /// `poll_state` has reported `Died` since the failover work; this is the
    /// blocking read catching up with it.
    ///
    /// `Running` is never returned: the read blocks until the channel answers
    /// one way or the other.
    pub fn recv_state_with_cache(self) -> (WorkerPoll<DetectionOutput>, Option<CacheUpdate>) {
        self.recv_state_with_cache_within(None)
    }

    /// The same read, giving up after `limit` and answering `Running`.
    ///
    /// A worker that hangs rather than dies never closes its channel, so the
    /// unbounded read above waits for the life of the process and whatever the
    /// caller holds is held with it. `None` is the unbounded read, for callers
    /// that are the worker's only reader and have nothing to release.
    ///
    /// `Running` is the honest answer for an expiry: the run may still be going,
    /// and its checkpoints are on disk for the next launch to resume from.
    pub fn recv_state_with_cache_within(
        &self,
        limit: Option<std::time::Duration>,
    ) -> (WorkerPoll<DetectionOutput>, Option<CacheUpdate>) {
        let received = match limit {
            Some(limit) => self
                .receiver
                .recv_timeout(limit)
                .map_err(|e| matches!(e, std::sync::mpsc::RecvTimeoutError::Timeout)),
            None => self.receiver.recv().map_err(|_| false),
        };
        let main = match received {
            Ok(v) => WorkerPoll::Ready(v),
            Err(true) => WorkerPoll::Running,
            Err(false) => WorkerPoll::Died,
        };
        let stashed = self.final_update.lock_recover().take();
        let cache = stashed
            .or_else(|| {
                loop {
                    match self.cache_receiver.try_recv() {
                        Ok(u) if u.checkpoint => continue,
                        Ok(u) => return Some(u),
                        Err(_) => return None,
                    }
                }
            })
            .or_else(|| self.checkpoint.take());
        (main, cache)
    }
}

/// Handle for a background wipe of the derived catalogue.
///
/// Its own type rather than a reuse of `BackupHandle`: the two occupy
/// different slots and a poll must never read the wrong one.
pub struct ClearHandle {
    pub(super) receiver: mpsc::Receiver<Result<(), String>>,
}

impl ClearHandle {
    /// Non-blocking poll that also reports a dead worker thread.
    pub fn poll_state(&self) -> WorkerPoll<Result<(), String>> {
        match self.receiver.try_recv() {
            Ok(v) => WorkerPoll::Ready(v),
            Err(mpsc::TryRecvError::Empty) => WorkerPoll::Running,
            Err(mpsc::TryRecvError::Disconnected) => WorkerPoll::Died,
        }
    }

    /// Block until the wipe reports, or until its thread dies without doing so.
    ///
    /// For a caller that is already off the JS thread and has nothing to do
    /// until the answer arrives. A poll loop in its place is the same wait plus
    /// an interval nobody chose.
    pub fn wait(self) -> Result<(), String> {
        self.receiver
            .recv()
            .unwrap_or_else(|_| Err("Clear thread died without a result".to_string()))
    }
}

/// Handle for a background wipe of everything the engine can re-derive.
///
/// Its own type rather than a reuse of `ClearHandle`: it carries the counts the
/// clear-cache screen reports, and the two occupy different slots.
pub struct DerivedClearHandle {
    pub(super) receiver: mpsc::Receiver<Result<activities::DerivedClear, String>>,
}

impl DerivedClearHandle {
    /// Non-blocking poll that also reports a dead worker thread.
    pub fn poll_state(&self) -> WorkerPoll<Result<activities::DerivedClear, String>> {
        match self.receiver.try_recv() {
            Ok(v) => WorkerPoll::Ready(v),
            Err(mpsc::TryRecvError::Empty) => WorkerPoll::Running,
            Err(mpsc::TryRecvError::Disconnected) => WorkerPoll::Died,
        }
    }

    /// Block until the wipe reports what it removed, or until its thread dies
    /// without doing so.
    pub fn wait(self) -> Result<activities::DerivedClear, String> {
        self.receiver
            .recv()
            .unwrap_or_else(|_| Err("Clear thread died without a result".to_string()))
    }
}

/// Empty what the engine can re-derive, on a background thread.
///
/// 734 ms on a 750-activity library, the worst of the three wipes, and it sits
/// behind the clear-cache button. The write lock is still taken, what moves off
/// the calling thread is the wait.
pub fn clear_derived_background() -> DerivedClearHandle {
    let install = engine_install();
    let refills = crate::net::sync::credentials_held();
    let (tx, rx) = mpsc::channel();
    crate::threads::spawn_named("veloq-clear", move || {
        let result = wipe_with_persistent_engine_for(install, |engine| {
            engine
                .clear_derived_for(refills)
                .map_err(|e| format!("{}", e))
        })
        .unwrap_or_else(|| Err("Engine is not initialised".to_string()));
        tx.send(result).ok();
    });
    DerivedClearHandle { receiver: rx }
}

/// Wipe every table on a background thread, then the heatmap tiles.
///
/// 401 ms on a 750-activity library. The caller re-opens the engine after
/// this, and that re-open must stay ordered against the wipe rather than
/// racing it, which is what waiting on the handle gives it.
///
/// `heatmap_tiles_dir` is where the app keeps the tiles whether or not the
/// heatmap is on. The engine knows the path only once the heatmap is turned on
/// in this process, and the login screen wipes before that, so the caller
/// names it. The path in force is wiped too, when it is somewhere else.
pub fn clear_all_background(heatmap_tiles_dir: Option<String>) -> ClearHandle {
    let install = engine_install();
    let (tx, rx) = mpsc::channel();
    crate::threads::spawn_named("veloq-clear", move || {
        let result = wipe_with_persistent_engine_for(install, |engine| {
            let in_force = engine.heatmap_tiles_path().map(std::path::PathBuf::from);
            engine.clear().map_err(|e| format!("{}", e))?;
            super::session_mark::library_wiped(&engine.db_path);
            read_pool::release_for_wipe();
            // The rows are gone once `clear` commits. A scrub that fails
            // leaves the old bytes in free pages, which no read reaches, so
            // it is logged and the wipe still goes on to the tiles.
            if let Err(e) = engine.scrub_freed_pages() {
                log::warn!("veloqrs: [Engine] the wipe left freed pages in the file: {e}");
            }
            Ok(in_force)
        })
        .unwrap_or_else(|| Err("Engine is not initialised".to_string()));
        // Out here because the lock is released: a full set is tens of
        // thousands of files, and every reader would otherwise wait out the
        // walk. A wipe that failed keeps the library, so it keeps its tiles.
        let result = result.and_then(|in_force| {
            let mut dirs: Vec<std::path::PathBuf> = heatmap_tiles_dir
                .map(std::path::PathBuf::from)
                .into_iter()
                .collect();
            dirs.extend(in_force.filter(|dir| !dirs.contains(dir)));
            tiles::wipe_tile_sets(&dirs)
        });
        // The wipe took every link, and the relay still holds their wake
        // records: `link_wakes` outlives the wipe so the removals are sent.
        crate::remote::wake_registry::kick();
        tx.send(result).ok();
    });
    ClearHandle { receiver: rx }
}

/// Handle for a background database backup.
pub struct BackupHandle {
    pub(super) receiver: mpsc::Receiver<Result<(), String>>,
}

impl BackupHandle {
    /// A handle around a channel the caller already owns. Test path: it is
    /// how a worker that died without sending is staged.
    #[cfg(test)]
    pub fn from_receiver(receiver: mpsc::Receiver<Result<(), String>>) -> Self {
        Self { receiver }
    }

    /// Non-blocking poll that also reports a dead worker thread.
    pub fn poll_state(&self) -> WorkerPoll<Result<(), String>> {
        match self.receiver.try_recv() {
            Ok(v) => WorkerPoll::Ready(v),
            Err(mpsc::TryRecvError::Empty) => WorkerPoll::Running,
            Err(mpsc::TryRecvError::Disconnected) => WorkerPoll::Died,
        }
    }

    /// Block until the copy finishes, returning its outcome.
    /// Test and bench path; production polls.
    pub fn recv_blocking(&self) -> Option<Result<(), String>> {
        self.receiver.recv().ok()
    }
}

/// Handle for a background heatmap cache-size walk.
///
/// The walk is linear in cached tiles and reads nothing but the filesystem,
/// so it takes no engine lock and no connection. What it does take is time:
/// 40,061 tiles measured 170 ms on a second test handset, and the mount that asks for
/// it has 100 ms for the whole screen.
pub struct CacheSizeHandle {
    pub(super) receiver: mpsc::Receiver<u64>,
}

impl CacheSizeHandle {
    /// Non-blocking poll that also reports a dead worker thread.
    pub fn poll_state(&self) -> WorkerPoll<u64> {
        match self.receiver.try_recv() {
            Ok(v) => WorkerPoll::Ready(v),
            Err(mpsc::TryRecvError::Empty) => WorkerPoll::Running,
            Err(mpsc::TryRecvError::Disconnected) => WorkerPoll::Died,
        }
    }

    /// Block until the walk finishes. Test and bench path; production polls.
    pub fn recv_blocking(&self) -> Option<u64> {
        self.receiver.recv().ok()
    }
}

/// Start a cache-size walk on its own thread.
pub fn walk_cache_size_background(base_path: String, walk: fn(&str) -> u64) -> CacheSizeHandle {
    let (tx, rx) = mpsc::channel();
    crate::threads::spawn_named("veloq-du", move || {
        tx.send(walk(&base_path)).ok();
    });
    CacheSizeHandle { receiver: rx }
}

/// Handle for a background library export.
pub struct LibraryExportHandle {
    pub(super) receiver: mpsc::Receiver<Result<library_export::LibraryExportResult, String>>,
}

impl LibraryExportHandle {
    /// Block until the export finishes, returning its outcome.
    pub fn recv_blocking(&self) -> Option<Result<library_export::LibraryExportResult, String>> {
        self.receiver.recv().ok()
    }
}

/// Finished runs for the slot's tests. The synthetic lane gets them too,
/// because an integration test can only stand a worker-applied run in the
/// shared slot through one of these.
#[cfg(any(test, feature = "synthetic"))]
impl SectionDetectionHandle {
    /// A finished run whose worker apply never landed, for the poll's
    /// failure path: the channel carries the empty message the worker sends
    /// after it applies, and the flag says the apply did not happen.
    #[doc(hidden)]
    pub fn finished_without_its_worker_apply() -> Self {
        let (tx, rx) = mpsc::channel();
        let (cache_tx, cache_rx) = mpsc::channel::<CacheUpdate>();
        tx.send((Vec::new(), Vec::new())).ok();
        drop(tx);
        drop(cache_tx);
        SectionDetectionHandle {
            receiver: rx,
            final_update: Mutex::new(None),
            cache_receiver: cache_rx,
            checkpoint: Arc::new(CheckpointSlot::default()),
            progress: SectionDetectionProgress::new(),
            worker_applied: Some(Arc::new(AtomicBool::new(false))),
            cancel: Arc::new(AtomicBool::new(false)),
            run_groups: Default::default(),
        }
    }

    #[doc(hidden)]
    pub fn finished_after_worker_apply() -> Self {
        let handle = Self::finished_without_its_worker_apply();
        handle
            .worker_applied
            .as_ref()
            .expect("self-applying handle")
            .store(true, Ordering::SeqCst);
        handle
    }
}

#[cfg(test)]
impl SectionDetectionHandle {
    /// A worker that hangs rather than dies: it holds its sender, so the
    /// channel neither answers nor closes. The sender is returned so the test
    /// keeps it alive; dropping it would make this a dead worker instead.
    pub(crate) fn worker_that_never_answers() -> (
        Self,
        mpsc::Sender<DetectionOutput>,
        mpsc::Sender<CacheUpdate>,
    ) {
        let (tx, rx) = mpsc::channel();
        let (cache_tx, cache_rx) = mpsc::channel::<CacheUpdate>();
        let handle = SectionDetectionHandle {
            receiver: rx,
            final_update: Mutex::new(None),
            cache_receiver: cache_rx,
            checkpoint: Arc::new(CheckpointSlot::default()),
            progress: SectionDetectionProgress::new(),
            worker_applied: None,
            cancel: Arc::new(AtomicBool::new(false)),
            run_groups: Default::default(),
        };
        (handle, tx, cache_tx)
    }
}

/// A stop the athlete asked for, checked by a background pass at its own safe
/// points.
///
/// The house shape for cancelling detached work. A pass owns one, its handle
/// holds a clone, and cancelling is one atomic store: no channel to drain, no
/// lock for the worker to contend on, and no way for a cancel to arrive
/// half-applied. It latches, so a second cancel is not an un-cancel, and a
/// pass that has already finished simply ignores it.
///
/// Where the safe points are is the pass's own decision, and the only rule is
/// that state a later pass depends on must be left as if this one never ran.
#[derive(Clone, Default)]
pub struct CancelToken(Arc<std::sync::atomic::AtomicBool>);

impl CancelToken {
    pub fn new() -> Self {
        Self::default()
    }

    /// Ask the pass to stop. Latching, and safe from any thread.
    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    /// Whether a stop has been asked for.
    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

/// Every tile sweep that is running, so a cancel reaches all of them.
///
/// A sweep is detached and returns no handle, so unlike the tile pass it has
/// nowhere of its own to keep its token. One slot held one, and two sweeps are
/// reachable at once: `add_activities_batch` spawns one for new and mutated
/// activities, the removal path spawns another, and the elevation backfill
/// stores through the same batch while a GPS sync stores its own. The second
/// spawn overwrote the first, so the first swept its whole bounds list with
/// nobody able to stop it, and whichever thread ended first cleared the slot.
///
/// A set rather than a guard refusing the second sweep. Refusing it would drop
/// the invalidation that sweep was spawned to do, and the tiles it would have
/// taken stay on disk claiming ground that has changed.
pub(super) static TILE_SWEEPS: LazyLock<Mutex<Vec<(u64, SweepScope, CancelToken)>>> =
    LazyLock::new(|| Mutex::new(Vec::new()));

/// What a registration is scoped to. Production has one library and every
/// sweep belongs to it. Lib tests share the process and run in parallel, and
/// the ones that add activities spawn sweeps without any guard, so a test's
/// cancel reaches only the sweeps registered from its own thread.
#[derive(PartialEq)]
pub(super) struct SweepScope(#[cfg(test)] std::thread::ThreadId);

fn current_sweep_scope() -> SweepScope {
    SweepScope(
        #[cfg(test)]
        std::thread::current().id(),
    )
}

static NEXT_TILE_SWEEP_ID: AtomicU64 = AtomicU64::new(0);

#[cfg(test)]
thread_local! {
    static SWEEPS_REGISTERED_HERE: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

/// How many sweeps the calling thread has registered, so a test counts the
/// sweeps its own call took while other tests run beside it.
#[cfg(test)]
pub(crate) fn sweeps_registered_on_this_thread() -> u64 {
    SWEEPS_REGISTERED_HERE.with(std::cell::Cell::get)
}

/// One sweep's place in [`TILE_SWEEPS`]. Dropping it takes that sweep's
/// registration and leaves every sibling's, so a sweep that ends cannot make
/// another unstoppable.
pub struct TileSweepRegistration {
    pub(super) id: u64,
    pub(super) token: CancelToken,
}

impl TileSweepRegistration {
    /// The token the sweep checks at its safe points.
    pub fn token(&self) -> CancelToken {
        self.token.clone()
    }
}

impl Drop for TileSweepRegistration {
    fn drop(&mut self) {
        if let Ok(mut sweeps) = TILE_SWEEPS.lock() {
            sweeps.retain(|(id, _, _)| *id != self.id);
        }
    }
}

/// Register a sweep about to start. Hold the registration for as long as the
/// sweep runs.
pub fn register_tile_sweep() -> TileSweepRegistration {
    #[cfg(test)]
    SWEEPS_REGISTERED_HERE.with(|count| count.set(count.get() + 1));
    let id = NEXT_TILE_SWEEP_ID.fetch_add(1, Ordering::SeqCst);
    let token = CancelToken::new();
    if let Ok(mut sweeps) = TILE_SWEEPS.lock() {
        sweeps.push((id, current_sweep_scope(), token.clone()));
    }
    TileSweepRegistration { id, token }
}

/// Stop every sweep that is running. Answers whether there was one, so the
/// caller can tell a cancel that reached something from one that did not.
///
/// The registrations stay: each sweep takes its own when it winds down, and
/// taking them here would leave a still-running sweep unreachable by a second
/// cancel, which is the bug this replaced.
pub fn cancel_tile_sweeps() -> bool {
    let Ok(sweeps) = TILE_SWEEPS.lock() else {
        return false;
    };
    let scope = current_sweep_scope();
    let mut reached = false;
    for (_, owner, token) in sweeps.iter() {
        if *owner == scope {
            token.cancel();
            reached = true;
        }
    }
    reached
}

/// Handle for background heatmap tile generation with progress tracking.
pub struct TileGenerationHandle {
    pub(super) receiver: mpsc::Receiver<u32>,
    /// Number of tiles generated so far (updated atomically by background thread)
    pub generated: Arc<AtomicU32>,
    /// Total tiles to process
    pub total: Arc<AtomicU32>,
    /// Nanoseconds the worker spent from the request to the last tile, set
    /// before the count is sent. Zero until the pass ends.
    pub(super) elapsed_nanos: Arc<AtomicU64>,
    /// The stop this pass checks. Cancelling costs a stale heatmap the next
    /// pass redraws, which is why the dirty marker survives a cancelled run.
    pub(super) cancel: CancelToken,
}

impl TileGenerationHandle {
    /// Non-blocking poll that also reports a dead worker thread.
    pub fn poll_state(&self) -> WorkerPoll<u32> {
        match self.receiver.try_recv() {
            Ok(v) => WorkerPoll::Ready(v),
            Err(mpsc::TryRecvError::Empty) => WorkerPoll::Running,
            Err(mpsc::TryRecvError::Disconnected) => WorkerPoll::Died,
        }
    }

    /// Block until generation completes, returning the tiles-generated count.
    /// Test and bench path; production uses `poll_state()` via the HeatmapManager poll loop.
    pub fn recv_blocking(&self) -> Option<u32> {
        self.receiver.recv().ok()
    }

    /// How long the pass took, measured by its own worker from the request
    /// through the catalogue snapshot to the last tile. Read after the count
    /// arrives: it does not depend on when the handle was taken, so a caller
    /// that collects a finished pass late still gets the whole of its cost.
    pub fn generation_elapsed(&self) -> std::time::Duration {
        std::time::Duration::from_nanos(self.elapsed_nanos.load(Ordering::SeqCst))
    }

    /// Ask the pass to stop at its next tile.
    pub fn cancel(&self) {
        self.cancel.cancel();
    }

    /// Whether this pass was asked to stop. True from the moment `cancel` is
    /// called, whether or not the worker has noticed yet.
    pub fn was_cancelled(&self) -> bool {
        self.cancel.is_cancelled()
    }

    /// Get current progress: (generated, total)
    pub fn get_progress(&self) -> (u32, u32) {
        (
            self.generated.load(Ordering::SeqCst),
            self.total.load(Ordering::SeqCst),
        )
    }
}

#[cfg(test)]
mod worker_poll_tests {
    use super::*;

    /// Scenario: the detection worker dies (panic, early abort) without
    /// sending a result. Expected behaviour: poll_state reports Died so the
    /// caller can clear the handle, never Running, which wedged detection
    /// for the rest of the session.
    #[test]
    fn dead_worker_reports_died_not_running() {
        let (tx, rx) = mpsc::channel::<DetectionOutput>();
        let (_cache_tx, cache_rx) = mpsc::channel::<CacheUpdate>();
        let handle = SectionDetectionHandle {
            receiver: rx,
            final_update: std::sync::Mutex::new(None),
            cache_receiver: cache_rx,
            checkpoint: Arc::new(CheckpointSlot::default()),
            progress: SectionDetectionProgress::new(),
            worker_applied: None,
            cancel: Arc::new(AtomicBool::new(false)),
            run_groups: Default::default(),
        };

        assert!(matches!(handle.poll_state(), WorkerPoll::Running));
        drop(tx);
        assert!(matches!(handle.poll_state(), WorkerPoll::Died));
    }

    #[test]
    fn finished_worker_reports_ready_then_died() {
        let (tx, rx) = mpsc::channel::<DetectionOutput>();
        let (_cache_tx, cache_rx) = mpsc::channel::<CacheUpdate>();
        let handle = SectionDetectionHandle {
            receiver: rx,
            final_update: std::sync::Mutex::new(None),
            cache_receiver: cache_rx,
            checkpoint: Arc::new(CheckpointSlot::default()),
            progress: SectionDetectionProgress::new(),
            worker_applied: None,
            cancel: Arc::new(AtomicBool::new(false)),
            run_groups: Default::default(),
        };

        tx.send((Vec::new(), vec!["a1".to_string()])).unwrap();
        drop(tx);
        assert!(matches!(handle.poll_state(), WorkerPoll::Ready(_)));
        // Channel now drained and disconnected; callers clear the handle on
        // Ready so this state is never polled again in production.
        assert!(matches!(handle.poll_state(), WorkerPoll::Died));
    }
}
