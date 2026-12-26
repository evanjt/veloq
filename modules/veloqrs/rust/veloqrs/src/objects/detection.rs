use crate::error::{VeloqError, with_engine, with_engine_try, with_reader_try};
use crate::persistence::attempts::Release;
use crate::persistence::persistent_engine_ffi::SECTION_DETECTION_HANDLE;
use crate::persistence::sections::DetectionRefusal;
use crate::persistence::sections::detection_slot::{
    DetectionPoll, FailedRun, LAST_DETECTION_OUTCOME, OUTCOME_COMPLETE, OUTCOME_ERROR,
    OUTCOME_IDLE, RUN_OUTCOMES, SLOT_WAIT_LIMIT, START_WINDOW_CANCELLED, SlotDriver, SlotWait,
    StartWindow, claim_detect_guarded, outcome_status, recorded_run_outcome, settle_ended_run,
    start_window_open, wait_on_slot_with,
};
use crate::persistence::start::{FfiStartOutcome, FfiStartResult};
use crate::poison::Recover;
use crate::{FfiDetectionStatus, FfiFollowedRun};
use log::{info, warn};
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

#[derive(uniffi::Object)]
pub struct DetectionManager {
    pub(crate) _private: (),
}

/// [`wait_on_slot_with`] against the real clock and the shared poll.
///
/// Counted for the whole wait. Every caller of this is polling the slot on
/// somebody else's behalf, from a thread that outlives the call, and the FFI
/// polls use `poll_detection_once_for_caller` or a recorded verdict without
/// entering this wait. The count is exactly the drivers a caller must wait out.
pub(crate) fn wait_on_slot(poll_every: Duration, stop_at_end: bool) -> SlotWait {
    let _counted = SlotDriver::started();
    let started = std::time::Instant::now();
    wait_on_slot_with(
        SLOT_WAIT_LIMIT,
        poll_every,
        stop_at_end,
        || {
            if stop_at_end {
                poll_detection_once_for_follower()
            } else {
                poll_detection_once()
            }
        },
        std::thread::sleep,
        || started.elapsed(),
    )
}

/// Poll the shared detection handle once. The worker applies and settles its
/// own run, so a poll after completion reads an empty slot.
///
/// Every take of the detection handle recovers a poisoned guard rather than
/// failing: one panic under the lock would otherwise kill detection for the
/// rest of the process with no way back.
pub(crate) fn poll_detection_once() -> Result<DetectionPoll, VeloqError> {
    poll_detection_once_with(|| {})
}

/// A detached driver's following poll: it also writes the run's checkpoints.
fn poll_detection_once_for_follower() -> Result<DetectionPoll, VeloqError> {
    poll_detection_once_inner(|| {}, true, true)
}

/// The poll TypeScript reaches over the FFI. It runs on the JS thread, so it
/// never encodes or writes a checkpoint: that waits on the engine lock for as
/// long as a sync or apply holds it. The checkpoint stays in the slot for the
/// detached driver.
fn poll_detection_once_for_caller() -> Result<DetectionPoll, VeloqError> {
    poll_detection_once_inner(|| {}, true, false)
}

fn poll_followed_run(run: u64) -> Result<FfiFollowedRun, VeloqError> {
    poll_followed_run_with(run, || {})
}

/// `run` is the run being followed, or 0 to bind to the current one.
fn poll_followed_run_with(
    run: u64,
    after_prior: impl FnOnce(),
) -> Result<FfiFollowedRun, VeloqError> {
    let current = {
        let guard = SECTION_DETECTION_HANDLE.lock_recover();
        // A start is building the next run: the recorded outcome belongs to
        // the run before it, so an unbound follower reports a run in flight.
        if run == 0 && guard.is_none() && start_window_open() {
            return Ok(followed(0, FfiDetectionStatus::Running));
        }
        guard
            .as_ref()
            .map(|handle| handle.checkpoint_slot().run_id())
            .unwrap_or(0)
    };
    let latest = RUN_OUTCOMES.lock_recover().latest;
    let expected = match run {
        0 if current == 0 => latest,
        0 => current,
        named => named,
    };
    let prior = recorded_run_outcome(expected);
    if let Some(outcome) = prior {
        return Ok(followed(expected, outcome_status(outcome)));
    }
    after_prior();
    let polled = match poll_detection_once_for_caller() {
        Ok(polled) => polled,
        Err(error) => {
            if let Some(outcome) = recorded_run_outcome(expected) {
                return Ok(followed(expected, outcome_status(outcome)));
            }
            return Err(error);
        }
    };
    let terminal = recorded_run_outcome(expected);
    let status = match terminal {
        Some(outcome) => outcome_status(outcome),
        _ if expected == current && current != 0 => FfiDetectionStatus::Running,
        _ if expected == 0 => polled.into(),
        _ => FfiDetectionStatus::Error,
    };
    Ok(followed(expected, status))
}

fn followed(run: u64, status: FfiDetectionStatus) -> FfiFollowedRun {
    FfiFollowedRun {
        run: run as f64,
        status,
    }
}

impl From<DetectionPoll> for FfiDetectionStatus {
    fn from(polled: DetectionPoll) -> Self {
        match polled {
            DetectionPoll::Idle => Self::Idle,
            DetectionPoll::Running => Self::Running,
            DetectionPoll::Applied => Self::Complete,
            DetectionPoll::Died => Self::Error,
        }
    }
}

fn poll_detection_once_with(after_slot_clear: impl FnOnce()) -> Result<DetectionPoll, VeloqError> {
    poll_detection_once_inner(after_slot_clear, false, true)
}

fn poll_detection_once_inner(
    after_slot_clear: impl FnOnce(),
    follow_idle: bool,
    persist_checkpoints: bool,
) -> Result<DetectionPoll, VeloqError> {
    let handle_guard = SECTION_DETECTION_HANDLE.lock_recover();

    if handle_guard.is_none() {
        if start_window_open() {
            return Ok(DetectionPoll::Running);
        }
        return Ok(if follow_idle {
            match LAST_DETECTION_OUTCOME.load(Ordering::Relaxed) {
                OUTCOME_COMPLETE => DetectionPoll::Applied,
                OUTCOME_ERROR => DetectionPoll::Died,
                _ => DetectionPoll::Idle,
            }
        } else {
            DetectionPoll::Idle
        });
    }

    let slot = handle_guard.as_ref().unwrap().checkpoint_slot();
    let install = slot.install();
    // Zero is the gap between publishing a handle and `mark_installed`. A
    // settle against it is refused and the lease would stay taken for the
    // session, so the run is left for `mark_installed`, which settles a worker
    // that finished first.
    if install == 0 {
        return Ok(DetectionPoll::Running);
    }
    // A run whose end a settler has claimed is still releasing its key, and
    // reads as running until the key is free and its verdict is published.
    if slot.is_ending() {
        return Ok(DetectionPoll::Running);
    }
    let result = handle_guard.as_ref().unwrap().poll_state();

    match result {
        crate::persistence::WorkerPoll::Died => {
            // A run that was asked to stop leaves the channel gone too, and it
            // is not a failure: the worker did what it was told. Read the phase
            // before clearing the handle, since that is what tells the two
            // apart.
            let cancelled = handle_guard.as_ref().is_some_and(|h| {
                h.get_progress().0 == crate::persistence::sections::detection::PHASE_CANCELLED
            });
            // The worker thread died without sending (panic or early
            // abort). The handle is cleared so the next start() can run,
            // otherwise detection is blocked for the rest of the session.
            let failed = FailedRun::of(handle_guard.as_ref());
            let stopped = FailedRun::stopped_of(handle_guard.as_ref());
            slot.mark_ending();
            if cancelled {
                // A run that was asked to stop did what it was told, so the
                // key starts clean: backing it off would hold the next detect
                // back for a cancel the athlete made.
                settle_ended_run(
                    handle_guard,
                    &slot,
                    OUTCOME_IDLE,
                    Some(stopped),
                    Release::Done,
                );
                info!("veloqrs: [DetectionManager] Detection cancelled, the slot is free");
            } else {
                settle_ended_run(
                    handle_guard,
                    &slot,
                    OUTCOME_ERROR,
                    Some(failed),
                    Release::failed(
                        FfiStartOutcome::Failed,
                        Some("the detection thread died without a result"),
                    ),
                );
                log::error!("veloqrs: [DetectionManager] Detection thread died without a result");
            }
            Ok(DetectionPoll::Died)
        }
        crate::persistence::WorkerPoll::Ready(_) => {
            let worker_apply = handle_guard
                .as_ref()
                .map(|h| h.worker_apply())
                .unwrap_or(crate::persistence::WorkerApply::Caller);
            let failed = FailedRun::of(handle_guard.as_ref());
            slot.mark_ending();
            if worker_apply == crate::persistence::WorkerApply::Landed {
                settle_ended_run(handle_guard, &slot, OUTCOME_COMPLETE, None, Release::Done);
                after_slot_clear();
                info!("veloqrs: [DetectionManager] Section detection complete");
                Ok(DetectionPoll::Applied)
            } else {
                settle_ended_run(
                    handle_guard,
                    &slot,
                    OUTCOME_ERROR,
                    Some(failed),
                    Release::failed(
                        FfiStartOutcome::Failed,
                        Some("the run did not apply on its worker"),
                    ),
                );
                after_slot_clear();
                log::error!(
                    "veloqrs: [DetectionManager] Run in shared slot did not apply on worker"
                );
                Err(VeloqError::database(
                    "detection did not apply on worker".to_string(),
                ))
            }
        }
        crate::persistence::WorkerPoll::Running => {
            if !persist_checkpoints {
                return Ok(DetectionPoll::Running);
            }
            if let Some((install, progress, checkpoint)) = handle_guard.as_ref().and_then(|h| {
                h.take_checkpoint().map(|checkpoint| {
                    (
                        h.checkpoint_slot().install(),
                        h.progress.clone(),
                        checkpoint,
                    )
                })
            }) {
                drop(handle_guard);
                persist_checkpoint(install, &progress, checkpoint);
            }
            Ok(DetectionPoll::Running)
        }
    }
}

/// Persist the checkpoints of a run started from TypeScript.
///
/// The conditioning path has had a driver since it was written; `start` and
/// `force_redetect` had none, and TypeScript's follower reads the engine once
/// at start and once on `detectionApplied`, never on the clock. So
/// `persist_evidence_checkpoint` never ran on the one path that most needs it:
/// a `force_redetect` clears the processed set and the evidence cache, so it is
/// a cold rebatch of minutes that resumed from nothing when the OS killed it.
///
/// It writes checkpoints and nothing else. The worker applies and settles
/// the run, so this thread never needs to read the result channel.
///
/// It follows the run it was spawned for and no other, by holding that run's
/// own checkpoint slot: a handle in the shared slot whose slot is a different
/// one is somebody else's run, and this thread is done.
fn spawn_checkpoint_driver(install: u64) {
    const DRIVER_POLL: Duration = Duration::from_millis(250);

    let Some((slot, progress)) = SECTION_DETECTION_HANDLE
        .lock_recover()
        .as_ref()
        .map(|h| (h.checkpoint_slot(), h.progress.clone()))
    else {
        return;
    };

    // Counted before the thread starts, so a caller that asks straight after
    // the start does not race the spawn and read no driver at all.
    let counted = SlotDriver::started();
    crate::threads::spawn_named("veloq-ckpt", move || {
        let _counted = counted;
        let started = std::time::Instant::now();
        let end = drive_checkpoints_with(
            &slot,
            DRIVER_POLL,
            SLOT_WAIT_LIMIT,
            || still_running(&slot),
            |checkpoint| persist_checkpoint(install, &progress, checkpoint),
            std::thread::sleep,
            || started.elapsed(),
        );
        if end == DriverEnd::Quiet {
            log::warn!(
                "veloqrs: [DetectionManager] checkpoint driver stopped: the run wrote no checkpoint for {:?}",
                SLOT_WAIT_LIMIT
            );
        }
    });
}

/// How the checkpoint driver's loop ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DriverEnd {
    /// The run left the shared handle, and the worker settled it.
    RunLeft,
    /// No checkpoint reached the slot for longer than the limit, with the run
    /// still holding the handle.
    Quiet,
}

/// The checkpoint driver's loop, with its clock, sleep, run check and sink
/// passed in so the schedule can be driven without seven minutes of wall time.
///
/// `limit` bounds the silence, not the run: a run that keeps checkpointing
/// keeps the driver, and the driver gives up only when no checkpoint has
/// reached the slot for longer than `limit`. The run's own exit is checked
/// first, so a finished run is never waited out.
fn drive_checkpoints_with(
    slot: &crate::persistence::CheckpointSlot,
    poll_every: Duration,
    limit: Duration,
    mut still_running: impl FnMut() -> bool,
    mut persist: impl FnMut(crate::persistence::CacheUpdate),
    mut sleep: impl FnMut(Duration),
    mut now: impl FnMut() -> Duration,
) -> DriverEnd {
    let mut last_checkpoint = now();
    loop {
        sleep(poll_every);
        if !still_running() {
            return DriverEnd::RunLeft;
        }
        if let Some(checkpoint) = slot.take() {
            persist(checkpoint);
            last_checkpoint = now();
        }
        if now().saturating_sub(last_checkpoint) > limit {
            return DriverEnd::Quiet;
        }
    }
}

/// When the run holding the slot started, in epoch milliseconds.
pub(crate) fn run_started_at() -> Option<i64> {
    SECTION_DETECTION_HANDLE
        .lock_recover()
        .as_ref()
        .map(|handle| handle.progress.started_at)
}

/// Whether the run that owns `slot` still holds the shared handle.
fn still_running(slot: &Arc<crate::persistence::CheckpointSlot>) -> bool {
    SECTION_DETECTION_HANDLE
        .lock_recover()
        .as_ref()
        .is_some_and(|h| Arc::ptr_eq(&h.checkpoint_slot(), slot))
}

/// Write one checkpoint, paying the encode off the engine lock.
///
/// The encode is the expensive half, about 75 ms at 1,000 activities. Run under
/// the lock it was that long a hold every two seconds for the length of the
/// detect, and every screen read arriving inside one waited it out. So the lock
/// is taken twice and briefly instead: once for the digest, once for the write.
///
/// A checkpoint that reaches the write after the run's final apply has begun is
/// dropped, since the final row describes a fold at least as far on.
pub(crate) fn persist_checkpoint(
    install: u64,
    progress: &crate::persistence::SectionDetectionProgress,
    checkpoint: crate::persistence::CacheUpdate,
) {
    persist_checkpoint_with(install, progress, checkpoint, || {});
}

fn persist_checkpoint_with(
    install: u64,
    progress: &crate::persistence::SectionDetectionProgress,
    checkpoint: crate::persistence::CacheUpdate,
    after_digest: impl FnOnce(),
) {
    if checkpoint.folded_ids.is_empty() {
        return;
    }
    let Some(digest) =
        crate::persistence::with_persistent_engine_for(install, |e| e.evidence_config_digest())
    else {
        return;
    };
    after_digest();
    let row = crate::persistence::sections::detection::encode_evidence_row(
        &checkpoint.cache,
        &checkpoint.folded_ids,
        digest,
    );
    if let Some(row) = row {
        let _ = crate::persistence::with_persistent_engine_for(install, |e| {
            if progress.checkpoints_are_sealed() {
                return;
            }
            e.write_evidence_row(&row);
        });
    }
}

/// Whether a detection run currently holds the shared slot. A snapshot only:
/// callers that must not lose the race hold the guard themselves.
fn detection_running() -> bool {
    let guard = SECTION_DETECTION_HANDLE.lock_recover();
    guard.is_some() || start_window_open()
}

/// Ask a running preview to stop. Cooperative and non-blocking: the preview
/// worker aborts at its next cancellation point and its poller reads
/// "cancelled".
fn cancel_running_preview() {
    // Recover the guard from a poisoned lock. Skipping the cancel would let a
    // detect start beside a preview that is still running.
    let slot = crate::persistence::sections::preview::SECTION_PREVIEW_HANDLE.lock_recover();
    if let Some(handle) = slot.as_ref() {
        handle.request_cancel();
        info!("veloqrs: [DetectionManager] Cancelled the running preview");
    }
}

/// The verdict a refusal crosses the FFI as.
///
/// A switch the athlete holds is not a hold that lifts, so it answers
/// `NotConfigured` and reads as not retryable. The other two do lift, one when
/// the backfill's pass ends and one when the cutover has run, which is exactly
/// what `Held` says.
fn refusal_outcome(refusal: DetectionRefusal) -> FfiStartOutcome {
    match refusal {
        DetectionRefusal::SwitchedOff => FfiStartOutcome::NotConfigured,
        DetectionRefusal::Suspended | DetectionRefusal::CutoverOwed => FfiStartOutcome::Held,
        DetectionRefusal::NotSaved | DetectionRefusal::MemoryEngine => {
            FfiStartOutcome::NotConfigured
        }
    }
}

fn refusal_result(refusal: DetectionRefusal) -> FfiStartResult {
    refusal_outcome(refusal).into()
}

/// The refusal as one line of log, so the reason is in the log as well as in
/// the return.
pub(crate) fn refusal_reason(refusal: DetectionRefusal) -> &'static str {
    match refusal {
        DetectionRefusal::SwitchedOff => "route matching is switched off",
        DetectionRefusal::Suspended => "an elevation backfill holds the engine",
        DetectionRefusal::CutoverOwed => "a detector cutover is owed",
        DetectionRefusal::NotSaved => "the settings could not be saved",
        DetectionRefusal::MemoryEngine => "a memory engine has no file for the worker to open",
    }
}

fn start_with(after_claim: impl FnOnce()) -> Result<FfiStartResult, VeloqError> {
    // Refuse before touching the shared handle: installing a refused
    // handle would occupy the slot with a dead run and block the
    // backfill's final re-cut behind it.
    if crate::persistence::detection_suspended() {
        log::warn!(
            "veloqrs: [DetectionManager] Start refused: {}",
            refusal_reason(DetectionRefusal::Suspended)
        );
        return Ok(FfiStartOutcome::Held.into());
    }
    // A cheap refusal before the cancel below, so a start that is going to
    // lose does not cost a running preview its answer. The decision that
    // counts is made under the guard held further down.
    if detection_running() {
        info!("veloqrs: [DetectionManager] Section detection already running");
        return Ok(FfiStartOutcome::Busy.into());
    }
    // Before the preview is cancelled and before the pool is read: a run
    // inside its backoff is not going to happen, so it must not cost a
    // running preview its answer either. Every return from here on gives the
    // key back, a refusal and a `?` included, unless the run is installed.
    let install = crate::persistence::engine_install();
    let claim = match claim_detect_guarded(install) {
        Ok(claim) => claim,
        Err(refusal) => return Ok(refusal),
    };
    after_claim();

    // A real detect supersedes any running preview: the preview's answer
    // is for a catalogue that is about to move, so cancel it rather than
    // let the two runs overlap. Done before the guard is taken, because
    // `objects/preview.rs` takes the preview slot then the detection slot
    // and the reverse order here would deadlock the pair.
    cancel_running_preview();

    // The slot is taken for the build and the mutex let go, so a status read
    // never waits behind the engine hold. Releasing it with the slot free
    // would let every loser start a worker of its own that rewrites
    // `route_groups` beside the winner, so the window refuses them.
    let Some(window) = StartWindow::open() else {
        info!("veloqrs: [DetectionManager] Section detection already running");
        // This start did no work. Preserve an earlier failure count when
        // the run holding the slot did not claim the key.
        drop(claim);
        return Ok(FfiStartOutcome::Busy.into());
    };

    // Built against the engine that owns the claim: a restore between the
    // claim and here must not run the old claim's run on the new library.
    let Some(handle) = crate::persistence::with_persistent_engine_for(install, |e| {
        e.detect_sections_background_applying(
            crate::persistence::sections::detection::ApplyOn::Worker,
        )
    }) else {
        drop(claim);
        // A suspended engine gives no engine too, and keeps its own answer.
        if crate::persistence::suspension::is_suspended() {
            return Err(VeloqError::Suspended);
        }
        return Ok(FfiStartOutcome::NotReady.into());
    };
    // The funnel refuses with a dead handle when a backfill takes the
    // suspension, or the detector cutover is still owed. Installing it
    // would occupy the slot with a run that never happened.
    if let Some(refusal) = crate::persistence::sections::detection_refusal(&handle) {
        // `warn!` rather than `info!`: a release build filters the
        // engine's log at Warn (`log_level` in `lib.rs`), so at `info!` this
        // said nothing on the CI runner, where detection is held for a
        // whole flow and the only evidence was a screenshot.
        warn!(
            "veloqrs: [DetectionManager] Start refused: {}",
            refusal_reason(refusal)
        );
        // Nothing ran, so nothing failed. A backoff for a suspension or an
        // owed cutover would hold detection back after the stage that
        // refused it has finished.
        drop(claim);
        return Ok(refusal_result(refusal));
    }

    let slot = handle.checkpoint_slot();
    slot.mark_detect_claimed();
    window.install(handle);
    claim.hand_over();
    slot.mark_installed(install);
    spawn_checkpoint_driver(install);
    info!("veloqrs: [DetectionManager] Section detection started");
    Ok(FfiStartOutcome::Started.into())
}

/// How a caller's wait for one activity's section detection ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ActivityDetection {
    /// The activity has been through a detect and its sections are applied.
    Detected,
    /// The activity stores no track, so there is nothing to detect.
    NoTrack,
    /// The athlete has route matching switched off.
    SwitchedOff,
    /// Detection would not start, and why.
    Refused(&'static str),
    /// A run still held the slot at the limit. It applies on its own when it
    /// ends, and a run after it takes the activity if it did not.
    TimedOut,
    /// The run ended without applying.
    Failed,
}

/// Run section detection for an activity just stored in the library of
/// `install`, and wait up to `limit` for it to apply.
///
/// The run is the ordinary one, installed in the shared slot and applying on
/// its own worker, so a caller that stops waiting leaves it to finish as any
/// run started from a screen would. Detection is incremental: the activity's
/// pairs are folded against the evidence cache, so a library that has been
/// through a detect pays for the one track.
///
/// A run already in the slot may have loaded its pool before the activity was
/// stored, so it is followed to its end and the activity's own state decides
/// whether a second run is owed. At most two runs are followed.
pub(crate) fn detect_for_activity(
    install: u64,
    activity_id: &str,
    limit: Duration,
) -> ActivityDetection {
    let started = std::time::Instant::now();
    for _ in 0..2 {
        if let Err(settled) = detection_owed_for(install, activity_id) {
            return settled;
        }
        let own = match start_with(|| {}) {
            Ok(result) => match result.outcome {
                FfiStartOutcome::Started => true,
                FfiStartOutcome::Busy => false,
                FfiStartOutcome::Held => {
                    return ActivityDetection::Refused("detection is held back");
                }
                FfiStartOutcome::NotConfigured => return ActivityDetection::SwitchedOff,
                FfiStartOutcome::NotReady => {
                    return ActivityDetection::Refused("the engine is not ready");
                }
                _ => return ActivityDetection::Refused("detection did not start"),
            },
            Err(e) => {
                warn!("veloqrs: [DetectionManager] a start for {activity_id} failed: {e}");
                return ActivityDetection::Failed;
            }
        };
        match follow_current_run(|| started.elapsed() >= limit) {
            FfiDetectionStatus::Running => return ActivityDetection::TimedOut,
            FfiDetectionStatus::Error => return ActivityDetection::Failed,
            // A run of its own that applied has taken the activity, or left it
            // out of its pool, which a second run would do again.
            FfiDetectionStatus::Complete | FfiDetectionStatus::Idle if own => {
                return ActivityDetection::Detected;
            }
            FfiDetectionStatus::Complete | FfiDetectionStatus::Idle => {}
        }
    }
    ActivityDetection::Refused("other runs held the slot")
}

/// Start section detection for an activity just stored in the library of
/// `install`, and return without waiting: the run applies on its own worker.
/// Nothing starts when the activity stores no track, a detect has already
/// taken it, or a run holds the slot, which is today's order for that run.
pub(crate) fn start_for_activity(install: u64, activity_id: &str) -> bool {
    if detection_owed_for(install, activity_id).is_err() {
        return false;
    }
    matches!(
        start_with(|| {}),
        Ok(FfiStartResult {
            outcome: FfiStartOutcome::Started,
            ..
        })
    )
}

/// `Ok` when the activity stores a track no detect has taken, in the library
/// the caller started in, and otherwise how a wait for it would end.
fn detection_owed_for(install: u64, activity_id: &str) -> Result<(), ActivityDetection> {
    let state = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::sections::pooled::activity_detection_state(conn, activity_id)
    });
    match state {
        Some(Ok((false, _))) => Err(ActivityDetection::NoTrack),
        Some(Ok((true, true))) => Err(ActivityDetection::Detected),
        Some(Ok((true, false))) if crate::persistence::engine_install() != install => {
            Err(ActivityDetection::Refused("the library changed"))
        }
        Some(Ok((true, false))) => Ok(()),
        Some(Err(e)) => {
            warn!("veloqrs: [DetectionManager] the state of {activity_id} was unreadable: {e}");
            Err(ActivityDetection::Failed)
        }
        None => Err(ActivityDetection::Refused("the engine is not open")),
    }
}

/// Follow the run in the slot, or the one that has just left it, to its end,
/// and answer its status: `Running` when `expired` said so first.
fn follow_current_run(mut expired: impl FnMut() -> bool) -> FfiDetectionStatus {
    let mut run = 0;
    loop {
        let followed = match poll_followed_run(run) {
            Ok(followed) => followed,
            Err(e) => {
                warn!("veloqrs: [DetectionManager] following a run failed: {e}");
                return FfiDetectionStatus::Error;
            }
        };
        if followed.status != FfiDetectionStatus::Running {
            return followed.status;
        }
        if expired() {
            return FfiDetectionStatus::Running;
        }
        run = followed.run as u64;
        std::thread::sleep(crate::persistence::sections::detection_slot::SLOT_POLL);
    }
}

fn force_redetect_with(after_claim: impl FnOnce()) -> Result<FfiStartResult, VeloqError> {
    // Refuse before clearing the processed set: a refused run must not
    // cost the evidence cache, and must not park a dead handle in the
    // slot the backfill's final re-cut needs.
    if crate::persistence::detection_suspended() {
        log::warn!(
            "veloqrs: [DetectionManager] Force redetect refused: {}",
            refusal_reason(DetectionRefusal::Suspended)
        );
        return Ok(FfiStartOutcome::Held.into());
    }
    if detection_running() {
        info!("veloqrs: [DetectionManager] Cannot force redetect: detection already running");
        return Ok(FfiStartOutcome::Busy.into());
    }

    let install = crate::persistence::engine_install();
    let claim = match claim_detect_guarded(install) {
        Ok(claim) => claim,
        Err(refusal) => return Ok(refusal),
    };
    after_claim();

    cancel_running_preview();

    // The window is held across check, clear, spawn and install, for the same
    // reason as `start`. The clear belongs inside it too: two losers clearing
    // the processed set behind the winner would throw away the evidence cache
    // a run that is already going has been folding into.
    let Some(window) = StartWindow::open() else {
        info!("veloqrs: [DetectionManager] Cannot force redetect: detection already running");
        drop(claim);
        return Ok(FfiStartOutcome::Busy.into());
    };

    // Clear and spawn against the engine that owns the claim. A refusal
    // leaves the processed set intact.
    let started = crate::persistence::with_persistent_engine_for(install, |e| {
        e.force_detect_sections_background_applying()
    });
    let handle = match started {
        Some(Ok(handle)) => handle,
        Some(Err(refusal)) => {
            warn!(
                "veloqrs: [DetectionManager] Force redetect refused: {}",
                refusal_reason(refusal)
            );
            drop(claim);
            return Ok(refusal_result(refusal));
        }
        None => {
            drop(claim);
            return Ok(FfiStartOutcome::NotReady.into());
        }
    };
    let slot = handle.checkpoint_slot();
    slot.mark_detect_claimed();
    window.install(handle);
    claim.hand_over();
    slot.mark_installed(install);
    spawn_checkpoint_driver(install);
    info!("veloqrs: [DetectionManager] Forced full section re-detection started");
    Ok(FfiStartOutcome::Started.into())
}

impl DetectionManager {
    /// How the last finished run ended, without taking anything.
    ///
    /// The routes status read reports this beside the progress: progress says
    /// whether a run holds the slot now, this says how the previous one ended.
    /// Neither touches the worker's channel, so neither can settle a run the
    /// follower is waiting on, which is what `poll` is for and why only the
    /// follower calls it. Not exported: the status read is its one production
    /// reader.
    pub fn last_outcome(&self) -> FfiDetectionStatus {
        outcome_status(LAST_DETECTION_OUTCOME.load(Ordering::Relaxed))
    }
}

impl DetectionManager {
    pub fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl DetectionManager {
    pub fn start(&self) -> Result<FfiStartResult, VeloqError> {
        start_with(|| {})
    }

    pub fn poll(&self) -> Result<FfiDetectionStatus, VeloqError> {
        Ok(poll_detection_once_for_caller()?.into())
    }

    /// Polls the run named by `run`, or binds to the current run when 0.
    pub fn poll_followed(&self, run: f64) -> Result<FfiFollowedRun, VeloqError> {
        poll_followed_run(run as u64)
    }

    /// How many stored activities have never been through a detect.
    ///
    /// `get_progress` answers only for a run holding the slot now, and the
    /// phase behind it is process-global and starts at idle, so a relaunch with
    /// work outstanding reads as nothing to report. This is the durable half,
    /// counted against the persisted processed set, and it is what a resting
    /// row on the jobs screen rests on.
    pub fn awaiting_count(&self) -> Result<u32, VeloqError> {
        let owed = crate::error::with_reader_try(
            crate::persistence::sections::pooled::activities_awaiting_detection,
        )?;
        Ok(owed.try_into().unwrap_or(u32::MAX))
    }

    pub fn get_progress(&self) -> Result<Option<crate::FfiDetectionProgress>, VeloqError> {
        let handle_guard = SECTION_DETECTION_HANDLE.lock_recover();

        if handle_guard.is_none() && start_window_open() {
            // A run being built has reported nothing yet: answer what a fresh
            // run reports, so a follower that looks right after a start lands
            // still follows it.
            let fresh = crate::persistence::SectionDetectionProgress::new();
            return Ok(Some(crate::FfiDetectionProgress {
                phase: fresh.get_phase(),
                completed: fresh.get_completed(),
                total: fresh.get_total(),
                percent: fresh.get_percent(),
            }));
        }
        Ok(handle_guard.as_ref().map(|handle| {
            let (phase, completed, total) = handle.get_progress();
            let percent = handle.progress.get_percent();
            crate::FfiDetectionProgress {
                phase,
                completed,
                total,
                percent,
            }
        }))
    }

    /// Ask a running detection to stop. Returns whether there was one.
    ///
    /// Cooperative: the call returns at once and the run ends on its own
    /// clock, at the next stage check or the next cluster the fold cuts. The
    /// run is discarded rather than saved as a partial catalogue.
    pub fn cancel(&self) -> bool {
        let guard = SECTION_DETECTION_HANDLE.lock_recover();
        match guard.as_ref() {
            Some(handle) => {
                handle.request_cancel();
                info!("veloqrs: [DetectionManager] Cancel requested");
                true
            }
            None if start_window_open() => {
                START_WINDOW_CANCELLED.store(true, Ordering::SeqCst);
                info!("veloqrs: [DetectionManager] Cancel requested while the run is being built");
                true
            }
            None => false,
        }
    }

    /// Force full re-detection by clearing processed activity IDs first.
    /// This ensures all activities are re-evaluated against sections.
    /// Refuses, and says why, if detection is suspended or already running.
    pub fn force_redetect(&self) -> Result<FfiStartResult, VeloqError> {
        force_redetect_with(|| {})
    }

    pub fn set_config(&self, config: crate::FfiSectionConfig) -> Result<(), VeloqError> {
        with_engine(|e| e.set_section_config(config.into()))?.map_err(|refusal| VeloqError::Busy {
            msg: refusal_reason(refusal).to_string(),
        })
    }

    pub fn get_config(&self) -> Result<crate::FfiSectionConfig, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::settings::section_config_from(conn)
                .map(|config| crate::FfiSectionConfig::from(&config))
        })
    }

    pub fn set_match_strictness(
        &self,
        min_match_pct: f64,
        endpoint_threshold: f64,
    ) -> Result<(), VeloqError> {
        with_engine_try(|e| e.set_match_strictness(min_match_pct, endpoint_threshold))
    }

    pub fn get_match_strictness(&self) -> Result<crate::FfiMatchStrictness, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::settings::match_config_from(conn).map(|config| {
                crate::FfiMatchStrictness {
                    min_match_pct: config.min_match_percentage,
                    endpoint_threshold: config.endpoint_threshold,
                }
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::persistence::sections::detection_slot::*;
    use crate::poison::Recover;

    use crate::persistence::sections::detection_workers_started;
    use crate::persistence::sections::preview::SECTION_PREVIEW_HANDLE;
    use crate::test_globals::{
        clear_detection_handle, drain_detection, hold_detection_workers, race,
        seeded_global_engine, serial_global_state,
    };
    use std::panic::{AssertUnwindSafe, catch_unwind};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use tempfile::TempDir;

    pub fn init_global_engine() -> TempDir {
        crate::test_globals::init_global_engine("poison.db")
    }

    /// Panic under a lock, swallowing the unwind and the hook's output.
    pub fn poison<T>(lock: &Mutex<T>) {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(|_| {}));
        let result = catch_unwind(AssertUnwindSafe(|| {
            let _guard = lock.lock_recover();
            panic!("blew up under the lock");
        }));
        std::panic::set_hook(previous);
        assert!(result.is_err(), "the closure was supposed to panic");
        assert!(lock.is_poisoned(), "the lock must be poisoned now");
    }

    #[test]
    pub fn concurrent_starts_spawn_exactly_one_worker() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        let before = detection_workers_started();

        let hold = hold_detection_workers();
        let won = race(|| DetectionManager::new().start().expect("start").started());
        drop(hold);

        assert_eq!(won, 1, "exactly one start may win the race");
        assert_eq!(
            detection_workers_started() - before,
            1,
            "a losing start must not leave an orphan worker behind"
        );

        drain_detection();
    }

    #[test]
    pub fn concurrent_force_redetects_spawn_exactly_one_worker() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        let before = detection_workers_started();

        let hold = hold_detection_workers();
        let won = race(|| {
            DetectionManager::new()
                .force_redetect()
                .expect("redetect")
                .started()
        });
        drop(hold);

        assert_eq!(won, 1, "exactly one force redetect may win the race");
        assert_eq!(
            detection_workers_started() - before,
            1,
            "a losing force redetect must not leave an orphan worker behind"
        );

        drain_detection();
    }

    /// Watch a run to its end through its own progress, never through
    /// `poll_detection_once`: the poll is what applied the result under the
    /// old shape, so polling here would hide the thing under test. Returns
    /// the last phase seen.
    ///
    /// A run reads complete before its worker has settled it and let go of
    /// the slot, so on complete this also waits for the worker to exit. A
    /// caller that reads the outcome, polls or starts the next run straight
    /// after would otherwise meet the run still going whenever the machine
    /// is busy enough to hold the worker back between the two.
    pub fn wait_for_the_run_to_apply(manager: &DetectionManager) -> String {
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            if manager.last_outcome() == crate::FfiDetectionStatus::Complete {
                crate::test_globals::wait_for_detection_workers();
                return "complete".to_string();
            }
            let phase = manager
                .get_progress()
                .expect("progress")
                .map(|p| p.phase)
                .unwrap_or_default();
            if phase == "complete" {
                crate::test_globals::wait_for_detection_workers();
                return phase;
            }
            if Instant::now() >= deadline {
                return phase;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// Expected behaviour: a run applies its own result before it reports
    /// finished, so the 500 ms tick that happens to observe completion has no
    /// write to do on the thread that called it.
    #[test]
    pub fn a_run_applies_before_it_reports_finished() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();

        let manager = DetectionManager::new();
        assert!(manager.start().expect("start").started(), "the run starts");

        let phase = wait_for_the_run_to_apply(&manager);
        assert_eq!(
            phase, "complete",
            "the run has to apply itself with nothing polling it, it stalled at {:?}",
            phase
        );

        // The worker settles its own run and has exited, so a poll that still
        // had a write to do would wait for this writer.
        let poll = crate::test_globals::read_while_writer_holds(poll_to_completion);
        assert!(matches!(poll, DetectionPoll::Applied | DetectionPoll::Idle));

        assert_eq!(
            poll_detection_once().expect("second poll"),
            DetectionPoll::Idle,
            "the applied run leaves the slot free"
        );
    }

    #[test]
    fn a_checkpoint_in_flight_when_the_final_apply_begins_writes_no_row() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine();
        clear_detection_handle();
        let install = crate::persistence::engine_install();
        let progress = crate::persistence::SectionDetectionProgress::new();
        let checkpoint = crate::persistence::CacheUpdate {
            cache: crate::SectionEvidenceCache::new(),
            folded_ids: std::collections::HashSet::from(["early-activity".to_string()]),
            pool: std::collections::HashSet::new(),
            held_out: std::collections::HashSet::new(),
            checkpoint: true,
            boundaries: Vec::new(),
            held_lines: None,
        };

        persist_checkpoint_with(install, &progress, checkpoint, || {
            progress.seal_checkpoints();
        });

        let rows: i64 = with_engine(|e| {
            e.db.query_row("SELECT COUNT(*) FROM evidence_cache", [], |r| r.get(0))
        })
        .expect("engine")
        .expect("count");
        assert_eq!(
            rows, 0,
            "a sealed run's checkpoint leaves the final row alone"
        );
    }

    #[test]
    fn a_checkpoint_before_the_final_apply_writes_its_row() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine();
        clear_detection_handle();
        let install = crate::persistence::engine_install();
        let progress = crate::persistence::SectionDetectionProgress::new();
        let checkpoint = crate::persistence::CacheUpdate {
            cache: crate::SectionEvidenceCache::new(),
            folded_ids: std::collections::HashSet::from(["early-activity".to_string()]),
            pool: std::collections::HashSet::new(),
            held_out: std::collections::HashSet::new(),
            checkpoint: true,
            boundaries: Vec::new(),
            held_lines: None,
        };

        persist_checkpoint(install, &progress, checkpoint);

        let rows: i64 = with_engine(|e| {
            e.db.query_row("SELECT COUNT(*) FROM evidence_cache", [], |r| r.get(0))
        })
        .expect("engine")
        .expect("count");
        assert_eq!(rows, 1);
    }

    #[test]
    fn a_replacement_between_checkpoint_reads_receives_no_old_row() {
        let _serial = serial_global_state();
        let tmp = init_global_engine();
        clear_detection_handle();
        let old_install = crate::persistence::engine_install();
        let checkpoint = crate::persistence::CacheUpdate {
            cache: crate::SectionEvidenceCache::new(),
            folded_ids: std::collections::HashSet::from(["old-activity".to_string()]),
            pool: std::collections::HashSet::new(),
            held_out: std::collections::HashSet::new(),
            checkpoint: true,
            boundaries: Vec::new(),
            held_lines: None,
        };

        let progress = crate::persistence::SectionDetectionProgress::new();
        persist_checkpoint_with(old_install, &progress, checkpoint, || {
            crate::persistence::clear_persistent_engine();
            assert!(
                crate::persistence::persistent_engine_ffi::persistent_engine_init(
                    tmp.path()
                        .join("replacement.db")
                        .to_string_lossy()
                        .into_owned()
                )
            );
        });

        let rows: i64 = with_engine(|e| {
            e.db.query_row("SELECT COUNT(*) FROM evidence_cache", [], |r| r.get(0))
        })
        .expect("engine")
        .expect("count");
        assert_eq!(
            rows, 0,
            "the replacement has no checkpoint from the old run"
        );
    }

    mod checkpoint_driver {
        use super::super::*;
        use std::cell::{Cell, RefCell};

        const POLL: Duration = Duration::from_millis(250);

        fn checkpoint_for(folded: &str) -> crate::persistence::CacheUpdate {
            crate::persistence::CacheUpdate {
                cache: crate::SectionEvidenceCache::new(),
                folded_ids: std::collections::HashSet::from([folded.to_string()]),
                pool: std::collections::HashSet::new(),
                held_out: std::collections::HashSet::new(),
                checkpoint: true,
                boundaries: Vec::new(),
                held_lines: None,
            }
        }

        /// Scenario: the fold puts a checkpoint in the slot every two seconds,
        /// so a run that is still folding past seven minutes has been writing
        /// the whole time. The driver follows that run, and a checkpoint taken
        /// after the seven-minute mark is the one a kill would resume from.
        ///
        /// Expected behaviour: the driver keeps persisting while its run holds
        /// the slot, and leaves only when the run does.
        #[test]
        fn a_checkpoint_driver_keeps_persisting_past_the_limit_while_its_run_folds() {
            let slot = crate::persistence::CheckpointSlot::default();
            let clock = Cell::new(Duration::ZERO);
            let persisted = RefCell::new(Vec::new());

            let end = drive_checkpoints_with(
                &slot,
                POLL,
                SLOT_WAIT_LIMIT,
                || clock.get() < Duration::from_secs(600),
                |_| persisted.borrow_mut().push(clock.get()),
                |d| {
                    clock.set(clock.get() + d);
                    slot.put(checkpoint_for("folded"));
                },
                || clock.get(),
            );

            assert_eq!(
                end,
                DriverEnd::RunLeft,
                "the run ended, so the driver leaves"
            );
            assert!(
                persisted.borrow().iter().any(|at| *at > SLOT_WAIT_LIMIT),
                "a checkpoint taken after the limit reaches the database"
            );
        }
    }

    /// The poll that observes completion. A `Running` poll or two can
    /// precede it: the worker posts its result just after the last phase
    /// marker, so the phase leads the channel by a hair.
    pub fn poll_to_completion() -> DetectionPoll {
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let poll = poll_detection_once().expect("poll");
            if poll != DetectionPoll::Running || Instant::now() >= deadline {
                return poll;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// A section standing on the fixture's own activities, so a catalogue can
    /// be seeded without a detector run finding one. Its line lies along the
    /// first activity's track, end to end, so that ride is a traversal of it.
    pub fn seeded_section() -> crate::FrequentSection {
        let activity_ids = vec!["a0".to_string(), "a1".to_string()];
        crate::FrequentSection {
            id: "seeded-1".to_string(),
            name: None,
            sport_type: "Ride".to_string(),
            polyline: (0..50)
                .map(|i| tracematch::GpsPoint::new(46.2 + f64::from(i) * 0.00014, 7.35))
                .collect(),
            representative_activity_id: "a0".to_string(),
            representative_range: None,
            representative_reversed: false,
            activity_portions: activity_ids
                .iter()
                .map(|id| crate::SectionPortion {
                    activity_id: id.clone(),
                    start_index: 0,
                    end_index: 7,
                    distance_meters: 1_000.0,
                    direction: tracematch::Direction::Same,
                })
                .collect(),
            activity_ids,
            visit_count: 2,
            distance_meters: 1_000.0,
            activity_traces: std::collections::HashMap::new(),
            confidence: 0.8,
            observation_count: 2,
            average_spread: 10.0,
            point_density: vec![2; 50],
            scale: Some("medium".to_string()),
            is_user_defined: false,
            stability: 0.0,
            elevation_gain_m: None,
            avg_grade_percent: None,
            version: 1,
            updated_at: None,
            created_at: Some("2026-01-28T00:00:00Z".to_string()),
            enrichment: Default::default(),
            rank: None,
        }
    }

    /// A global engine holding a catalogue with every activity already
    /// processed, which is what the no-new-activities short-circuit needs: it
    /// folds nothing and steps nothing.
    pub fn engine_with_a_catalogue() -> TempDir {
        let tmp = seeded_global_engine();
        with_engine(|engine| {
            engine
                .apply_sections(vec![seeded_section()])
                .expect("seed the catalogue");
            let ids: Vec<String> = (0..6).map(|i| format!("a{}", i)).collect();
            engine
                .save_processed_activity_ids(&ids)
                .expect("nothing is left unprocessed");
        })
        .expect("engine");
        assert_eq!(
            with_engine(|e| e.get_sections().len()).expect("engine"),
            1,
            "the fixture has to leave a catalogue for the short-circuit to keep"
        );
        tmp
    }

    /// Expected behaviour: a run that could not apply itself reports the
    /// failure. Its result went with the attempt, so saving the empty message
    /// it sends behind would replace the catalogue with nothing.
    #[test]
    pub fn a_run_that_could_not_apply_itself_saves_nothing() {
        let _serial = serial_global_state();
        let _tmp = engine_with_a_catalogue();
        clear_detection_handle();

        let held = with_engine(|e| e.get_sections().len()).expect("engine");

        let handle =
            crate::persistence::SectionDetectionHandle::finished_without_its_worker_apply();
        let slot = handle.checkpoint_slot();
        *SECTION_DETECTION_HANDLE.lock_recover() = Some(handle);
        slot.mark_installed(crate::persistence::engine_install());

        assert!(
            poll_detection_once().is_err(),
            "the poll has to report an apply that never landed"
        );
        assert_eq!(
            with_engine(|e| e.get_sections().len()).expect("engine"),
            held,
            "a failed apply leaves the catalogue alone"
        );
        assert_eq!(
            poll_detection_once().expect("second poll"),
            DetectionPoll::Idle,
            "the failed run still frees the slot"
        );
    }

    #[test]
    fn a_failed_track_pool_read_cannot_be_saved_as_empty() {
        let _serial = serial_global_state();
        let tmp = seeded_global_engine();
        clear_detection_handle();
        rusqlite::Connection::open(tmp.path().join("detection.db"))
            .expect("db")
            .execute("DROP TABLE gps_tracks", [])
            .expect("remove track table");

        let manager = DetectionManager::new();
        assert_eq!(manager.start().expect("start"), FfiStartOutcome::Started);
        drain_detection();
        assert_eq!(manager.last_outcome(), crate::FfiDetectionStatus::Error);
        assert_eq!(manager.start().expect("retry"), FfiStartOutcome::Held);
        settle_detect(Release::Done);
    }

    #[test]
    fn an_unreadable_track_is_not_an_empty_usable_pool() {
        let _serial = serial_global_state();
        let tmp = init_global_engine();
        clear_detection_handle();
        with_engine(|engine| {
            let points = (0..32)
                .map(|i| crate::GpsPoint::new(46.0 + f64::from(i) * 0.0001, 7.0))
                .collect();
            engine
                .add_activity("broken".into(), points, "Ride".into())
                .expect("activity");
        })
        .expect("engine");
        rusqlite::Connection::open(tmp.path().join("poison.db"))
            .expect("db")
            .execute(
                "UPDATE gps_tracks SET track_data = ? WHERE activity_id = 'broken'",
                rusqlite::params![&[0x7f_u8, 1, 2, 3][..]],
            )
            .expect("corrupt track");

        let manager = DetectionManager::new();
        assert_eq!(manager.start().expect("start"), FfiStartOutcome::Started);
        drain_detection();
        assert_eq!(manager.last_outcome(), crate::FfiDetectionStatus::Error);
        assert_eq!(manager.start().expect("retry"), FfiStartOutcome::Held);
        settle_detect(Release::Done);
    }

    #[test]
    pub fn detection_survives_a_poisoned_handle_lock() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine();
        clear_detection_handle();

        poison(&SECTION_DETECTION_HANDLE);

        assert_eq!(
            poll_detection_once().expect("poll must not fail"),
            DetectionPoll::Idle,
            "an empty handle reads Idle through a poisoned lock"
        );

        let manager = DetectionManager::new();
        assert!(
            manager.start().expect("start must not fail").started(),
            "detection still starts after the handle lock is poisoned"
        );
        assert!(
            manager.get_progress().is_ok(),
            "progress still reads after the handle lock is poisoned"
        );

        clear_detection_handle();
    }

    #[test]
    pub fn a_poisoned_preview_lock_still_cancels() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine();
        clear_detection_handle();

        poison(&SECTION_PREVIEW_HANDLE);

        // Silently skipping the cancel is the failure this guards: a detect
        // would then start beside a preview that is still running.
        cancel_running_preview();

        let manager = DetectionManager::new();
        assert!(
            manager.start().expect("start must not fail").started(),
            "a detect starts after cancelling through a poisoned preview lock"
        );

        clear_detection_handle();
    }
}
