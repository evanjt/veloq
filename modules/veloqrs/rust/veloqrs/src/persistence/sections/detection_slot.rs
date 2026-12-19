//! The detection slot: the process-wide record of the run that holds it, the
//! outcome it ended with, the wait on it and the claim on the detect key.
//!
//! The engine's own layers read and write it, so it lives beside the detection
//! persistence and not with the front-end object that starts runs.

use crate::error::VeloqError;
use crate::persistence::attempts::{Claim, ClaimGuard, JobKey, Release, now_ms};
use crate::persistence::persistent_engine_ffi::SECTION_DETECTION_HANDLE;
use crate::persistence::start::{FfiStartOutcome, FfiStartResult};
use crate::poison::Recover;
use log::info;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

/// Status of the current or most recently finished run for read-only surfaces.
/// A start resets it to idle until the run ends.
pub(crate) static LAST_DETECTION_OUTCOME: AtomicU8 = AtomicU8::new(OUTCOME_IDLE);
static NEXT_RUN_ID: AtomicU64 = AtomicU64::new(1);
pub(crate) static RUN_OUTCOMES: LazyLock<Mutex<RunOutcomes>> =
    LazyLock::new(|| Mutex::new(RunOutcomes::default()));

#[derive(Default)]
pub(crate) struct RunOutcomes {
    pub(crate) latest: u64,
    pub(crate) terminal: HashMap<u64, u8>,
}

pub(crate) const OUTCOME_IDLE: u8 = 0;
pub(crate) const OUTCOME_COMPLETE: u8 = 1;
pub(crate) const OUTCOME_ERROR: u8 = 2;

pub(crate) fn record_outcome(outcome: u8) {
    LAST_DETECTION_OUTCOME.store(outcome, Ordering::Relaxed);
}

/// Every start that installs a run calls this with the detection slot's lock
/// held, just before it installs.
pub(crate) fn record_started_run(slot: &crate::persistence::CheckpointSlot) {
    slot.mark_run_id(NEXT_RUN_ID.fetch_add(1, Ordering::Relaxed));
    record_outcome(OUTCOME_IDLE);
    // The sync status carries the run from here. The screens that render it
    // read again on this rather than polling an idle engine, and the read
    // waits on the slot's lock, so it finds the run installed.
    crate::observer::notify(crate::observer::Announcement::SyncProgress);
}

/// `pool` is what the run's load found, read off its progress before the
/// handle is cleared: the pool size and the unreadable count.
///
/// In memory only, so a caller holding the slot lock can publish it before the
/// slot is free. The failed run's row is an engine write: `write_failed_run`
/// files it once the lock is released.
pub(crate) fn record_run_outcome(slot: &crate::persistence::CheckpointSlot, outcome: u8) {
    record_outcome(outcome);
    let run_id = slot.run_id();
    if run_id != 0 {
        let mut outcomes = RUN_OUTCOMES.lock_recover();
        outcomes.latest = run_id;
        outcomes.terminal.insert(run_id, outcome);
    }
}

/// What a run that ended without applying leaves for its row: when it started,
/// `None` when no run was held, and the pool its load found as `(size,
/// unreadable)`.
pub(crate) struct FailedRun {
    pub(crate) started_at: Option<i64>,
    pub(crate) pool: (u32, u32),
}

impl FailedRun {
    /// The failed run the handle held, or an empty pool with no start when
    /// there was none.
    pub(crate) fn of(handle: Option<&crate::persistence::SectionDetectionHandle>) -> Self {
        match handle {
            Some(handle) => Self {
                started_at: Some(handle.progress.started_at),
                pool: handle.progress.pool(),
            },
            None => Self {
                started_at: None,
                pool: (0, 0),
            },
        }
    }
}

/// File the run row of a run that ended in error. Takes the engine write lock,
/// so it is called with the slot lock released.
pub(crate) fn write_failed_run(slot: &crate::persistence::CheckpointSlot, run: FailedRun) {
    crate::persistence::sections::detection::record_failed_run(
        slot.install(),
        run.started_at,
        run.pool.0,
        run.pool.1,
    );
}

/// Put the record back to "nothing has finished here".
///
/// The atomic is process-wide and the crate's tests share one process, so a
/// test that finishes a run leaves its outcome standing for whatever runs
/// next. `clear_detection_handle` calls this, since the handle slot and the
/// outcome are the same state described twice.
#[cfg(test)]
pub(crate) fn reset_last_outcome() {
    record_outcome(OUTCOME_IDLE);
    *RUN_OUTCOMES.lock_recover() = RunOutcomes::default();
}

/// Outcome of one poll of the shared background-detection handle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DetectionPoll {
    Idle,
    Running,
    Applied,
    Died,
}

// ============================================================================
// Waiting on the slot
// ============================================================================

/// The longest any caller waits on the detection slot before giving up.
///
/// Sized on the work, not on any screen: a cold re-cut over a large library
/// legitimately takes minutes, and a limit under that would abandon runs that
/// were going to finish. TypeScript stops watching at two minutes and says the
/// run is still going, which is a screen giving up and not a caller: this wait
/// is off the screen and outlives it.
///
/// The checkpoint driver reads it as a quiet bound, not as a cap on the run:
/// the longest the slot may go without a checkpoint before the driver stops.
pub(crate) const SLOT_WAIT_LIMIT: Duration = Duration::from_secs(420);

/// How often the slot is re-read while a run holds it.
pub(crate) const SLOT_POLL: Duration = Duration::from_millis(100);

/// How a wait on the detection slot ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SlotWait {
    /// Nothing holds the slot.
    Idle,
    /// A run finished and its result was applied.
    Applied,
    /// The worker died without sending a result.
    Died,
    /// The limit ran out with a run still going.
    TimedOut,
    /// The poll itself failed.
    Failed(String),
}

/// Poll the detection slot until it settles, or until the limit runs out.
///
/// Four loops used to do this by hand with no cap and no deadline, one of them
/// on the launch path: `WorkerPoll::Died` only fires on channel disconnect, so
/// a worker that hangs rather than panicking held them open for the life of the
/// process. Every outcome sleeps before the next read, including the terminal
/// ones a drain walks through, so a slot that keeps answering the same thing
/// costs the deadline rather than a core.
///
/// `stop_at_end` is the difference between the two callers. A drain wants the
/// slot empty, so it walks past a run that has just finished and reads again. A
/// follower wants this run's end and stops there.
///
/// The clock and the sleep are handed in so the schedule can be exercised
/// without spending seven minutes on it, the same way `resume_ladder` splits
/// its waits out.
pub(crate) fn wait_on_slot_with(
    limit: Duration,
    poll_every: Duration,
    stop_at_end: bool,
    poll: impl FnMut() -> Result<DetectionPoll, VeloqError>,
    sleep: impl FnMut(Duration),
    elapsed: impl FnMut() -> Duration,
) -> SlotWait {
    wait_on_slot_counting(
        &SLOT_TIMEOUTS,
        limit,
        poll_every,
        stop_at_end,
        poll,
        sleep,
        elapsed,
    )
}

/// The same wait, counting its give-ups where it is told to.
///
/// Production counts into `SLOT_TIMEOUTS`, which is process-wide and which
/// every caller and every other test reaches. A test that asserts one wait
/// counted once needs a counter nobody else holds, or it reads a neighbour's
/// increment and fails in a full run rather than on the test that caused it.
pub(crate) fn wait_on_slot_counting(
    timeouts: &AtomicU32,
    limit: Duration,
    poll_every: Duration,
    stop_at_end: bool,
    mut poll: impl FnMut() -> Result<DetectionPoll, VeloqError>,
    mut sleep: impl FnMut(Duration),
    mut elapsed: impl FnMut() -> Duration,
) -> SlotWait {
    loop {
        if elapsed() >= limit {
            timeouts.fetch_add(1, Ordering::Relaxed);
            return SlotWait::TimedOut;
        }
        match poll() {
            Ok(DetectionPoll::Idle) => return SlotWait::Idle,
            Ok(DetectionPoll::Applied) if stop_at_end => return SlotWait::Applied,
            Ok(DetectionPoll::Died) if stop_at_end => return SlotWait::Died,
            Ok(_) => sleep(poll_every),
            Err(e) => return SlotWait::Failed(format!("{}", e)),
        }
    }
}

/// Detached threads currently polling the shared detection slot.
///
/// Three production paths spawn one and none of them is joined: the
/// conditioning driver (`persistence/sections/conditioning.rs`), the
/// elevation re-cut (`net/elevation_backfill.rs`) and the resume ladder's
/// drain. Each outlives the call that spawned it. A following driver uses
/// `poll_detection_once_for_follower` and a draining driver uses
/// `poll_detection_once`, so either can settle a run somebody else started.
pub(crate) static SLOT_DRIVERS: AtomicUsize = AtomicUsize::new(0);

/// Waits on the slot that ran out of time rather than reaching an end.
///
/// `wait_on_slot` answers `SlotWait::TimedOut` properly and three of its four
/// callers fold it into a `warn!` and carry on, so a seven-minute wait that
/// expired and one that succeeded were the same thing to everything
/// downstream, on a build where the log line is stripped or unread. Counting
/// it here covers every caller at once and changes none of their behaviour:
/// the give-up becomes a fact somebody can read rather than only a line
/// somebody has to be watching for.
pub(crate) static SLOT_TIMEOUTS: AtomicU32 = AtomicU32::new(0);

/// How many detached drivers are on the slot right now. Read by the test
/// globals alone: production never waits on this, it only counts.
#[cfg(test)]
pub(crate) fn slot_drivers() -> usize {
    SLOT_DRIVERS.load(Ordering::SeqCst)
}

/// Counts one detached driver for as long as it lives.
///
/// An RAII guard rather than a pair of calls, so a driver that panics mid-poll
/// still leaves the count where it found it. A leaked count is worse than no
/// count: whoever waits on it waits for a thread that is already dead.
pub(crate) struct SlotDriver;

impl SlotDriver {
    pub(crate) fn started() -> Self {
        SLOT_DRIVERS.fetch_add(1, Ordering::SeqCst);
        Self
    }
}

impl Drop for SlotDriver {
    fn drop(&mut self) {
        SLOT_DRIVERS.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Section detection's identity on the attempt store. One key: there is one
/// detection slot for the whole catalogue, so there is nothing to discriminate
/// on.
pub(crate) fn detect_key() -> JobKey {
    JobKey::new("section_detect", &[])
}

/// What a claim on that key means for a start.
///
/// A pure mapping, so the taxonomy is read rather than exercised through a
/// worker. `BackingOff` is `Held` and not `Busy`: nothing else holds the key,
/// the last run failed, and this one would too. `Held` is the answer for work
/// a stage that does finish is keeping back, and it is retryable.
pub(crate) fn outcome_for_claim(claim: Claim) -> Result<(), FfiStartResult> {
    match claim {
        Claim::Taken => Ok(()),
        Claim::InFlight => Err(FfiStartOutcome::Busy.into()),
        Claim::BackingOff { until } => {
            info!("veloqrs: [DetectionManager] section_detect is backing off until {until}");
            Err(FfiStartResult::backing_off(until))
        }
    }
}

/// Claim the detect key, or say why the start does not happen.
///
/// An engine that is not open yet is `NotReady` rather than a refusal that
/// will never lift: the lease lives in the engine, so nothing is known about
/// the key until it opens. Same reading as `spawn_once`.
#[cfg(test)]
pub(crate) fn claim_detect() -> Result<(), FfiStartResult> {
    claim_detect_for(crate::persistence::engine_install())
}

pub(crate) fn claim_detect_for(install: u64) -> Result<(), FfiStartResult> {
    match crate::persistence::with_persistent_engine_for(install, |engine| {
        engine.claim_job(&detect_key(), now_ms())
    }) {
        None => Err(FfiStartOutcome::NotReady.into()),
        Some(Err(e)) => {
            log::warn!("veloqrs: [DetectionManager] could not claim section_detect: {e}");
            Err(FfiStartOutcome::NotReady.into())
        }
        Some(Ok(claim)) => outcome_for_claim(claim),
    }
}

#[cfg(test)]
pub(crate) fn settle_detect(release: Release) {
    settle_detect_for(crate::persistence::engine_install(), release);
}

/// Give the detect key back, saying how the run ended.
///
/// Called at every terminal transition of a run, which is the same set of
/// points that records the outcome. A key never released is detection wedged
/// for the session, so a path that clears the handle clears this too.
pub(crate) fn settle_detect_for(install: u64, release: Release) {
    crate::persistence::attempts::release_job_for(install, detect_key(), release);
}

/// Claim the detect key for a start, held until the run that frees it is
/// installed.
pub(crate) fn claim_detect_guarded(install: u64) -> Result<ClaimGuard, FfiStartResult> {
    claim_detect_for(install)?;
    Ok(ClaimGuard::new(install, detect_key()))
}

pub(crate) fn settle_claimed_detect(slot: &crate::persistence::CheckpointSlot, release: Release) {
    if slot.detect_claimed() {
        settle_detect_for(slot.install(), release);
    }
}

/// A start is building its run and has not installed it yet.
///
/// The slot has three states: empty, a start building (this flag), and a run
/// installed (the handle). A start needs the handle mutex only to check the
/// slot and to install, so a status read never waits behind the engine hold of
/// the build. Both flags are written only while the mutex is held, so a reader
/// that holds it sees the handle or the window, never the gap between them.
pub(crate) static START_WINDOW_OPEN: AtomicBool = AtomicBool::new(false);
/// A cancel arrived while the window was open; the installer applies it.
pub(crate) static START_WINDOW_CANCELLED: AtomicBool = AtomicBool::new(false);

/// Whether a start is building its run. Read it with the handle mutex held
/// when the answer has to agree with the handle.
pub(crate) fn start_window_open() -> bool {
    START_WINDOW_OPEN.load(Ordering::SeqCst)
}

/// The slot taken by a start that is building its run.
///
/// Dropped without `install`, it empties the slot again, so a refusal or an
/// early return cannot wedge it.
pub(crate) struct StartWindow {
    installed: bool,
}

impl StartWindow {
    /// Take the slot, or `None` when a run or another start holds it.
    pub(crate) fn open() -> Option<Self> {
        let guard = SECTION_DETECTION_HANDLE.lock_recover();
        if guard.is_some() || start_window_open() {
            return None;
        }
        START_WINDOW_CANCELLED.store(false, Ordering::SeqCst);
        START_WINDOW_OPEN.store(true, Ordering::SeqCst);
        Some(Self { installed: false })
    }

    /// Put the built run in the slot, stopping it at once when a cancel
    /// arrived while it was being built.
    pub(crate) fn install(mut self, handle: crate::persistence::SectionDetectionHandle) {
        let mut guard = SECTION_DETECTION_HANDLE.lock_recover();
        // The record describes the last run that finished. A run that has just
        // started has not, so the previous outcome stops being the answer the
        // moment this one takes the slot.
        record_started_run(&handle.checkpoint_slot());
        if START_WINDOW_CANCELLED.swap(false, Ordering::SeqCst) {
            handle.request_cancel();
        }
        *guard = Some(handle);
        START_WINDOW_OPEN.store(false, Ordering::SeqCst);
        self.installed = true;
    }
}

impl Drop for StartWindow {
    fn drop(&mut self) {
        if !self.installed {
            START_WINDOW_CANCELLED.store(false, Ordering::SeqCst);
            START_WINDOW_OPEN.store(false, Ordering::SeqCst);
        }
    }
}

/// Settle the key and publish the verdict of a run whose end its caller has
/// claimed with [`CheckpointSlot::mark_ending`].
///
/// The failed row and the key are settled while the handle still stands, so the
/// run reads as running until its key is free. Then the handle is cleared and
/// the verdict published under one hold of the slot lock, so a start cannot
/// install until the handle is empty and this verdict cannot overwrite the
/// reset that start publishes.
///
/// Takes the guard by value and returns with the slot lock released, since the
/// failed row and the release are engine writes.
pub(crate) fn settle_ended_run(
    guard: std::sync::MutexGuard<'_, Option<crate::persistence::SectionDetectionHandle>>,
    slot: &Arc<crate::persistence::CheckpointSlot>,
    verdict: u8,
    failed_run: Option<FailedRun>,
    release: Release,
) {
    drop(guard);
    if let Some(run) = failed_run {
        write_failed_run(slot, run);
    }
    settle_claimed_detect(slot, release);
    let mut guard = SECTION_DETECTION_HANDLE.lock_recover();
    if guard
        .as_ref()
        .is_some_and(|h| Arc::ptr_eq(&h.checkpoint_slot(), slot))
    {
        *guard = None;
        record_run_outcome(slot, verdict);
    }
}

/// Settle only the self-applying run that still owns this slot.
pub(crate) fn settle_finished_worker(slot: &Arc<crate::persistence::CheckpointSlot>) {
    settle_finished_worker_with(slot, || {});
}

/// [`settle_finished_worker`], with `after_slot_clear` run once the slot is
/// empty and the verdict is published, before the key is released.
pub(crate) fn settle_finished_worker_with(
    slot: &Arc<crate::persistence::CheckpointSlot>,
    after_slot_clear: impl FnOnce(),
) {
    let guard = SECTION_DETECTION_HANDLE.lock_recover();
    let Some(handle) = guard.as_ref() else {
        return;
    };
    if !Arc::ptr_eq(&handle.checkpoint_slot(), slot) || slot.is_ending() {
        return;
    }
    slot.mark_ending();
    let cancelled =
        handle.get_progress().0 == crate::persistence::sections::detection::PHASE_CANCELLED;
    let applied = handle.worker_apply() == crate::persistence::WorkerApply::Landed;
    let verdict = if cancelled {
        OUTCOME_IDLE
    } else if applied {
        OUTCOME_COMPLETE
    } else {
        OUTCOME_ERROR
    };
    let (failed_run, release) = if cancelled || applied {
        (None, Release::Done)
    } else {
        (
            Some(FailedRun::of(Some(handle))),
            Release::failed(
                FfiStartOutcome::Failed,
                Some("the detection worker ended without applying"),
            ),
        )
    };
    settle_ended_run(guard, slot, verdict, failed_run, release);
    after_slot_clear();
}

pub(crate) fn recorded_run_outcome(run_id: u64) -> Option<u8> {
    RUN_OUTCOMES.lock_recover().terminal.get(&run_id).copied()
}

pub(crate) fn outcome_status(outcome: u8) -> crate::FfiDetectionStatus {
    match outcome {
        OUTCOME_COMPLETE => crate::FfiDetectionStatus::Complete,
        OUTCOME_ERROR => crate::FfiDetectionStatus::Error,
        _ => crate::FfiDetectionStatus::Idle,
    }
}

#[cfg(test)]
/// The deadline on every wait for the detection slot.
///
/// `WorkerPoll::Died` only fires on channel disconnect, so a worker that
/// hangs rather than panicking answers `Running` for ever. Four loops
/// polled it with no cap and no deadline, and one of them, the cutover's
/// drain, is on the launch path.
mod slot_wait {
    use super::*;
    use std::cell::{Cell, RefCell};

    const LIMIT: Duration = Duration::from_secs(420);
    const POLL: Duration = Duration::from_millis(100);
    const RUNGS: usize = 4200;

    /// Drives the wait with a fake clock the sleeps advance, so a
    /// seven-minute deadline is exercised without waiting seven minutes.
    struct Fake {
        answers: RefCell<Vec<Result<DetectionPoll, String>>>,
        last: Result<DetectionPoll, String>,
        now: Cell<Duration>,
        slept: Cell<usize>,
        timeouts: AtomicU32,
    }

    impl Fake {
        fn new(
            answers: Vec<Result<DetectionPoll, String>>,
            last: Result<DetectionPoll, String>,
        ) -> Self {
            Self {
                answers: RefCell::new(answers.into_iter().rev().collect()),
                last,
                now: Cell::new(Duration::ZERO),
                slept: Cell::new(0),
                timeouts: AtomicU32::new(0),
            }
        }

        fn run(&self, stop_at_end: bool) -> SlotWait {
            wait_on_slot_counting(
                &self.timeouts,
                LIMIT,
                POLL,
                stop_at_end,
                || {
                    let next = self.answers.borrow_mut().pop().unwrap_or(self.last.clone());
                    next.map_err(VeloqError::database)
                },
                |d| {
                    self.slept.set(self.slept.get() + 1);
                    self.now.set(self.now.get() + d);
                },
                || self.now.get(),
            )
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_slot_answers_at_once_and_sleeps_none() {
        let fake = Fake::new(vec![], Ok(DetectionPoll::Idle));
        assert_eq!(fake.run(false), SlotWait::Idle);
        assert_eq!(fake.slept.get(), 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_run_that_finishes_is_waited_out() {
        let fake = Fake::new(
            vec![
                Ok(DetectionPoll::Running),
                Ok(DetectionPoll::Running),
                Ok(DetectionPoll::Applied),
            ],
            Ok(DetectionPoll::Idle),
        );
        assert_eq!(fake.run(false), SlotWait::Idle);
        assert_eq!(
            fake.slept.get(),
            3,
            "the applied read sleeps too, or it spins"
        );
    }

    /// The defect itself: this used to never return.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_run_that_hangs_costs_the_limit_and_no_more() {
        let fake = Fake::new(vec![], Ok(DetectionPoll::Running));
        assert_eq!(fake.run(false), SlotWait::TimedOut);
        assert!(fake.now.get() >= LIMIT, "gave up before the limit");
        assert_eq!(fake.slept.get(), RUNGS, "one sleep a rung, no spinning");
    }

    /// Scenario: three of the four callers fold a timeout into a `warn!`
    /// and carry on, and a release build strips or never reads that line.
    ///
    /// Expected behaviour: the give-up is a fact, counted where every
    /// caller passes rather than at each of them, so a wait that expired
    /// and one that succeeded are not the same thing to everything
    /// downstream.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_wait_that_ran_out_of_time_is_counted() {
        let hung = Fake::new(vec![], Ok(DetectionPoll::Running));
        assert_eq!(hung.run(false), SlotWait::TimedOut);

        assert_eq!(hung.timeouts.load(Ordering::Relaxed), 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_wait_that_ended_is_not_counted() {
        let empty = Fake::new(vec![], Ok(DetectionPoll::Idle));
        assert_eq!(empty.run(false), SlotWait::Idle);
        let applied = Fake::new(vec![], Ok(DetectionPoll::Applied));
        assert_eq!(applied.run(true), SlotWait::Applied);

        assert_eq!(
            empty.timeouts.load(Ordering::Relaxed) + applied.timeouts.load(Ordering::Relaxed),
            0,
            "an ended wait is not a give-up"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_follower_stops_at_the_end_of_its_own_run() {
        let fake = Fake::new(
            vec![Ok(DetectionPoll::Running), Ok(DetectionPoll::Applied)],
            Ok(DetectionPoll::Idle),
        );
        assert_eq!(fake.run(true), SlotWait::Applied);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_follower_stops_on_a_worker_that_died() {
        let fake = Fake::new(vec![Ok(DetectionPoll::Died)], Ok(DetectionPoll::Idle));
        assert_eq!(fake.run(true), SlotWait::Died);
    }

    /// A drain wants the slot empty, not this run's end, so it reads again
    /// past a run that has just finished and past a worker that died.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_drain_walks_past_an_end_to_the_empty_slot() {
        let fake = Fake::new(
            vec![Ok(DetectionPoll::Died), Ok(DetectionPoll::Applied)],
            Ok(DetectionPoll::Idle),
        );
        assert_eq!(fake.run(false), SlotWait::Idle);
        assert_eq!(fake.slept.get(), 2);
    }

    /// A slot that keeps answering the same terminal read is the hot-loop
    /// shape. The deadline holds it, and every read sleeps, so it costs no
    /// core while it waits.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_drain_that_never_empties_still_ends_without_spinning() {
        let fake = Fake::new(vec![], Ok(DetectionPoll::Applied));
        assert_eq!(fake.run(false), SlotWait::TimedOut);
        assert_eq!(fake.slept.get(), RUNGS);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_poll_ends_the_wait_and_carries_the_reason() {
        let fake = Fake::new(vec![Err("locked".to_string())], Ok(DetectionPoll::Idle));
        match fake.run(false) {
            SlotWait::Failed(msg) => assert!(msg.contains("locked"), "{}", msg),
            other => panic!("expected a failure, got {:?}", other),
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_limit_of_zero_gives_up_before_it_polls_at_all() {
        let answered = wait_on_slot_with(
            Duration::ZERO,
            POLL,
            false,
            || panic!("must not poll"),
            |_| panic!("must not sleep"),
            || Duration::ZERO,
        );
        assert_eq!(answered, SlotWait::TimedOut);
    }
}
