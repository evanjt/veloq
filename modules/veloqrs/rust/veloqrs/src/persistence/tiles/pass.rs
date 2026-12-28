use super::*;

/// The running tile pass's stop, or `None` when no pass is on a thread in this
/// process. There is one handle slot, so a second pass would drop the first's
/// handle while both workers wrote the same tile files, and a wipe needs the
/// one token that reaches the worker actually drawing.
pub(super) static TILE_PASS: Mutex<Option<crate::persistence::CancelToken>> = Mutex::new(None);

/// A wipe holds this exclusively from before stopping a pass until every set
/// is marked. A pass claims and a tile drawn on request is written under a
/// shared hold, so neither waits on the other and neither lands inside a wipe.
pub(super) static TILE_WIPE_GATE: RwLock<()> = RwLock::new(());

/// Wipes begun in this process, so a tile drawn on request can tell a wipe ran
/// while it drew though the wipe has since ended.
pub(super) static TILE_WIPES: AtomicU64 = AtomicU64::new(0);

/// Signalled when the pass in [`TILE_PASS`] ends.
pub(super) static TILE_PASS_ENDED: Condvar = Condvar::new();

#[derive(Clone, PartialEq, Eq)]
pub(super) struct TilePassRetry {
    path: String,
    install: u64,
}

pub(super) static TILE_PASS_RETRY: Mutex<Option<TilePassRetry>> = Mutex::new(None);

pub(super) fn tile_pass_retry() -> MutexGuard<'static, Option<TilePassRetry>> {
    TILE_PASS_RETRY.lock_recover()
}

pub(super) fn schedule_tile_pass_retry(engine: &PersistentEngine) {
    let Some(path) = engine.heatmap_tiles_path().map(str::to_string) else {
        return;
    };
    let mut pending = tile_pass_retry();
    let spawn = pending.is_none();
    *pending = Some(TilePassRetry {
        path,
        install: crate::persistence::engine_install(),
    });
    drop(pending);
    if spawn {
        crate::threads::spawn_background("veloq-tileretry", run_tile_pass_retry);
    }
}

pub(super) fn run_tile_pass_retry() {
    loop {
        std::thread::sleep(Duration::from_millis(100));
        let Some(target) = tile_pass_retry().clone() else {
            return;
        };
        if !request_pass(Some(&target.path), target.install) {
            continue;
        }
        let mut pending = tile_pass_retry();
        if pending.as_ref() == Some(&target) {
            *pending = None;
            return;
        }
    }
}

/// What one tile pass did, as its run record keeps it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TileRun {
    /// Tiles the pass planned to draw.
    pub(crate) planned: u32,
    /// Tiles it drew.
    pub(crate) drawn: u32,
    /// Activities whose track did not read, whose tiles the next pass redraws.
    pub(crate) unreadable: u32,
    /// The activities among those counted whose ids the pass knows.
    pub(crate) unreadable_ids: Vec<String>,
    /// Tiles it drew or marked but could not save, which stay owed.
    pub(crate) undrawn: u32,
    /// Whether it was stopped before its plan ended.
    pub(crate) cancelled: bool,
}

/// Record a tile pass's run: the tiles it drew, the activities it could not
/// read and, for a stopped pass, the tiles it left undrawn.
pub(crate) fn record_tile_run(conn: &Connection, started_at: i64, run: TileRun) {
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunOutcome, record_job_run_items,
    };
    let items: Vec<RunItem> = run
        .unreadable_ids
        .iter()
        .map(|id| {
            RunItem::activity(RunItemRole::Failed, id.as_str())
                .with_reason(FfiRunEnd::OutOfReach.token())
        })
        .collect();
    let (outcome, ended_because, left) = if run.cancelled {
        (
            RunOutcome::Stopped,
            FfiRunEnd::Stopped,
            run.planned.saturating_sub(run.drawn),
        )
    } else if run.unreadable > 0 || run.undrawn > 0 {
        (RunOutcome::Partial, FfiRunEnd::OutOfReach, run.undrawn)
    } else {
        (RunOutcome::Complete, FfiRunEnd::Finished, 0)
    };
    record_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::HeatmapTiles,
            finished_at: crate::WholeNumber(now_ms()),
            outcome,
            handled: run.planned.max(run.drawn),
            added: run.drawn,
            changed: 0,
            retired: 0,
            failed: run.unreadable,
            ended_because: Some(ended_because),
            left: Some(left),
        },
        Some(started_at),
        &items,
    );
}

/// How long a wipe waits for a running pass to end. The pass checks its stop
/// between tiles and a tile is tens of milliseconds, but the track load before
/// the first check cannot be left, and on a large library it is seconds.
pub(super) const TILE_PASS_STOP_WAIT: Duration = Duration::from_secs(30);

pub(super) fn tile_pass_slot() -> MutexGuard<'static, Option<crate::persistence::CancelToken>> {
    TILE_PASS.lock_recover()
}

/// Whether a tile pass is drawing now. The slot is held for the generation and
/// emptied when its guard drops, a panic included, so a pass that ended reads
/// false however it ended.
pub(crate) fn tile_pass_running() -> bool {
    tile_pass_slot().is_some()
}

/// Ask the pass drawing now to stop between tiles. Answers whether one was
/// going.
pub(crate) fn cancel_tile_pass() -> bool {
    match tile_pass_slot().as_ref() {
        Some(token) => {
            token.cancel();
            true
        }
        None => false,
    }
}

/// The attempt-store identity of the one tile pass.
pub(super) fn tile_pass_key() -> JobKey {
    JobKey::new("tile_pass", &[])
}

/// Holds the tile-pass lease in the attempt store and registers the pass's
/// stop in [`TILE_PASS`]. Release is structural, so a panic in the pass cannot
/// leave tile generation unstartable, and it reads as a failure so the key
/// backs off.
///
/// The store is the owner of "a pass is running". The slot carries only the
/// token a wipe needs to stop the pass, and it also covers a pass that
/// outlives the engine install its lease was written under.
pub(super) struct TilePassGuard {
    pub(super) install: u64,
    /// The database the lease was written to, which is the claiming engine's
    /// and not always the installed one's.
    pub(super) db_path: String,
}

impl Drop for TilePassGuard {
    fn drop(&mut self) {
        let release = if std::thread::panicking() {
            Release::failed(
                crate::persistence::start::FfiStartOutcome::Failed,
                Some("the tile pass panicked"),
            )
        } else {
            Release::Done
        };
        // Before the slot empties, so a wipe that sees it empty finds the key
        // free too.
        let at = now_ms();
        let in_installed = crate::persistence::with_persistent_engine_for(self.install, |engine| {
            if engine.db_path != self.db_path {
                return false;
            }
            if let Err(e) = engine.release_job(&tile_pass_key(), release.clone(), at) {
                log::warn!("[heatmap] Could not release the tile pass: {e}");
            }
            true
        })
        .unwrap_or(false);
        // A pass started on an engine that is not the installed one holds its
        // lease in that engine's database, and left there the key reads as in
        // flight for good. An install that moved means the library was wiped
        // or replaced, and the lease went with it.
        if !in_installed
            && crate::persistence::engine_install() == self.install
            && let Some(_write) = crate::persistence::suspension::begin_write()
        {
            let released = crate::persistence::library_file::open_library(
                &self.db_path,
                crate::persistence::library_file::Access::Create,
            )
            .and_then(|db| {
                db.busy_timeout(Duration::from_secs(5))?;
                crate::persistence::attempts::release_job_in(&db, &tile_pass_key(), release, at)
            });
            if let Err(e) = released {
                log::warn!("[heatmap] Could not release the tile pass: {e}");
            }
        }
        *tile_pass_slot() = None;
        TILE_PASS_ENDED.notify_all();
    }
}

impl TilePassGuard {
    /// Claim the pass for one that stops on `cancel`, or `None` when a pass
    /// already holds it, the key is backing off after a failure, or a wipe is
    /// under way.
    pub(super) fn claim(
        engine: &PersistentEngine,
        cancel: &crate::persistence::CancelToken,
    ) -> Option<Self> {
        let _gate = match TILE_WIPE_GATE.try_read() {
            Ok(gate) => gate,
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            Err(TryLockError::WouldBlock) => return None,
        };
        let mut slot = tile_pass_slot();
        if slot.is_some() {
            return None;
        }
        match engine.claim_job(&tile_pass_key(), now_ms()) {
            Ok(Claim::Taken) => {}
            Ok(Claim::InFlight) => return None,
            Ok(Claim::BackingOff { until }) => {
                info!("[heatmap] The tile pass is backing off until {until}");
                return None;
            }
            Err(e) => {
                if matches!(
                    e.sqlite_error_code(),
                    Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
                ) {
                    schedule_tile_pass_retry(engine);
                }
                log::warn!("[heatmap] Could not claim the tile pass: {e}");
                return None;
            }
        }
        *slot = Some(cancel.clone());
        Some(TilePassGuard {
            install: crate::persistence::engine_install(),
            db_path: engine.db_path.clone(),
        })
    }
}

/// Stop the running tile pass and wait up to `wait` for its worker to end.
///
/// A cancel alone is not enough before a delete: the worker reads it between
/// tiles, so a tile in flight is saved after the cancel, and a delete that
/// went first leaves it on disk. An error when the pass is still running at
/// the end of the wait, since deleting under it would be that leak.
pub(super) fn stop_tile_pass(wait: Duration) -> Result<(), String> {
    // Whichever pass holds the slot at each wakeup is stopped, not only the
    // one found first: another may claim it the moment that one ends.
    let (slot, _) = TILE_PASS_ENDED
        .wait_timeout_while(tile_pass_slot(), wait, |running| match running {
            Some(cancel) => {
                cancel.cancel();
                true
            }
            None => false,
        })
        .unwrap_or_else(|e| e.into_inner());
    if slot.is_some() {
        return Err(format!(
            "A heatmap tile pass did not stop within {} s, so its tiles were not removed",
            wait.as_secs()
        ));
    }
    Ok(())
}

/// Stop any tile pass, then remove every tile in each of `dirs` and mark the
/// emptied sets owed a draw.
///
/// For a wipe, and through [`clear_tile_set`] for Clear cache and turning the
/// heatmap off. The tiles draw a library that no longer exists, and a dirty
/// pass only fills tiles that are missing, so a mark alone leaves every tile
/// outside the next library's ground on disk for the map to serve. The
/// corrupt record goes too: it names the wiped library's activities, and a
/// pass over an empty set draws every activity again. A pass still drawing
/// would write into the emptied set, so it is stopped and waited out first.
///
/// An error when a pass would not stop, a set could not be inspected or
/// emptied, or its dirty mark could not be written. Every set is attempted.
///
/// It walks the whole set, so the caller runs it with the engine lock
/// released.
pub(crate) fn wipe_tile_sets(dirs: &[PathBuf]) -> Result<(), String> {
    wipe_tile_sets_within(dirs, TILE_PASS_STOP_WAIT)
}

pub(super) fn wipe_tile_sets_within(dirs: &[PathBuf], wait: Duration) -> Result<(), String> {
    wipe_tile_sets_within_after_stop(dirs, wait, || {})
}

pub(super) fn wipe_tile_sets_within_after_stop(
    dirs: &[PathBuf],
    wait: Duration,
    after_stop: impl FnOnce(),
) -> Result<(), String> {
    let _gate = TILE_WIPE_GATE.write_recover();
    TILE_WIPES.fetch_add(1, Ordering::AcqRel);
    // A wipe drew a library that is gone and a clear was asked for, so the
    // set is owed a draw either way.
    let mut failed = Vec::new();
    let stopped = match stop_tile_pass(wait) {
        Ok(()) => true,
        Err(e) => {
            failed.push(e);
            false
        }
    };
    if stopped {
        after_stop();
    }
    for dir in dirs {
        match std::fs::metadata(dir) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => failed.push(format!(
                "Could not inspect the heatmap tiles at {}: {}",
                dir.display(),
                e
            )),
        }
        if stopped {
            match crate::heatmap::raster::clear_all_tiles(dir) {
                Ok(removed) => info!("[heatmap] Wipe removed {} zoom levels of tiles", removed),
                Err(e) => failed.push(e),
            }
            write_corrupt_record(dir, &[]);
        }
        crate::persistence::deep_tiles::forget();
        if let Err(e) = try_write_dirty_marker(dir) {
            failed.push(e);
        }
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(failed.join("; "))
    }
}

/// Clear cache and turning the heatmap off: the wipe's stop-then-delete for
/// the one set at `base_path`.
///
/// A pass still drawing would put back the tiles it had in flight, and the
/// dirty pass after skips a tile that exists, so that heat would stay however
/// the library changed. An error when a tile could not be removed or its set
/// could not be marked, so the settings screen does not report an incomplete clear.
///
/// It waits out a pass and walks the whole set, so it runs off the JS thread
/// and with the engine lock released.
pub fn clear_tile_set(base_path: &Path) -> Result<(), String> {
    wipe_tile_sets(&[base_path.to_path_buf()])
}

/// Start a pass from a thread that holds no engine: a sweep that has just
/// deleted tiles, or a pass that ended on a set changed under it.
///
/// Asked of the engine of `install` and only while `tiles_path` is still its
/// set: an athlete who turned the heatmap off, or a library signed in since,
/// is owed nothing. Takes the engine lock for the microseconds the pass needs
/// to snapshot the catalogue.
pub(crate) fn request_tile_pass(tiles_path: &str, install: u64) {
    request_pass(Some(tiles_path), install);
}

/// Start a pass after a partial clear's wipe has ended, when the engine has a
/// tiles path and its set is dirty. The wipe cancelled any running pass and
/// can have removed activities, so nothing else would redraw the heatmap until
/// the next launch. A clean set, or a heatmap that is off, starts nothing.
pub(crate) fn request_tile_pass_if_dirty(install: u64) {
    request_pass(None, install);
}

/// What Run now on the heatmap did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TileRunNow {
    Started,
    /// The set is clean, so there is nothing to draw.
    NothingOwed,
    /// A pass is drawing now, or no engine is open to start one.
    Unavailable,
    /// The athlete has the heatmap off.
    Off,
}

/// Start a pass over a dirty set now, as the athlete asked.
pub(crate) fn run_now(install: u64) -> TileRunNow {
    crate::persistence::with_persistent_engine_for(install, |engine| {
        if engine.heatmap_tiles_path().is_none() {
            TileRunNow::Off
        } else if !engine.is_heatmap_dirty() {
            TileRunNow::NothingOwed
        } else if engine.start_tile_pass() {
            TileRunNow::Started
        } else {
            TileRunNow::Unavailable
        }
    })
    .unwrap_or(TileRunNow::Unavailable)
}

pub(super) fn request_pass(tiles_path: Option<&str>, install: u64) -> bool {
    if let Some(tiles_path) = tiles_path {
        let mut held = deferred_passes();
        if held.depth > 0 {
            held.owed = Some((tiles_path.to_string(), install));
            return true;
        }
    }
    crate::persistence::with_persistent_engine_for(install, |engine| {
        let wanted = match tiles_path {
            Some(path) => engine.heatmap_tiles_path() == Some(path) && engine.is_heatmap_dirty(),
            None => engine.is_heatmap_dirty(),
        };
        if wanted {
            engine.start_tile_pass()
        } else {
            true
        }
    })
    .unwrap_or(true)
}

/// Pass requests held back while a sync stores, and the last one owed.
pub(super) struct DeferredPasses {
    depth: u32,
    owed: Option<(String, u64)>,
}

pub(super) static DEFERRED_PASSES: Mutex<DeferredPasses> = Mutex::new(DeferredPasses {
    depth: 0,
    owed: None,
});

pub(super) fn deferred_passes() -> MutexGuard<'static, DeferredPasses> {
    DEFERRED_PASSES.lock_recover()
}

/// Holds back the passes sweeps and finished passes ask for, until dropped.
///
/// A sync stores one activity at a time and each store sweeps, so every
/// sweep's end asking for a pass would chain passes through the whole
/// download, each reloading every track and redrawing the home tiles the next
/// store deletes again. The sync starts one pass at its end instead. Dropping
/// this asks for the last pass that was held back, which a pass the sync
/// already started refuses and covers. Drop it with no engine lock held.
pub(crate) struct TilePassDeferral(());

impl Drop for TilePassDeferral {
    fn drop(&mut self) {
        let owed = {
            let mut held = deferred_passes();
            held.depth = held.depth.saturating_sub(1);
            if held.depth > 0 {
                return;
            }
            held.owed.take()
        };
        if let Some((tiles_path, install)) = owed {
            request_tile_pass(&tiles_path, install);
        }
    }
}

/// Hold back every requested pass until the returned value drops.
pub(crate) fn defer_tile_passes() -> TilePassDeferral {
    deferred_passes().depth += 1;
    TilePassDeferral(())
}
