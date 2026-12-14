//! One-shot fetch of the elevation every stored track is missing.
//!
//! The coordinates are already on the device, so the pass asks for
//! `fixed_altitude,altitude` alone, about a fifth of the bytes the whole track
//! costs, and splices the series onto the points already stored. Nothing about
//! a track's geometry moves, so the catalogue derived from it is not
//! invalidated. The stored `point_count` against the length of the series is
//! the guard: equal is the same stream, unequal means intervals.icu
//! re-processed that activity, and only then is the whole track fetched and
//! replaced, which is what evicts it from the processed set.
//!
//! A track the stream pass also owes its series is asked once for the whole
//! series set instead, when the athlete's answers allow that download
//! (`stream_backfill::series_permission`, read before every batch). The one
//! answer carries the coordinates, so it settles the elevation, stocks the
//! series store and the section maths' clock, and replaces a moved track,
//! where the three passes asking apart cost three requests. A track the
//! answers do not allow it for, or one outside the retention window, keeps
//! the elevation-only ask: a series download asked for and thrown away is
//! never made.
//!
//! A partly elevated library is worse than a uniformly flat one. A lift
//! candidate survives when its own track has no elevation, but a track without
//! elevation cannot rescue one, so a genuine climb is vetoed mid-conversion and
//! the spurious section takes a durable ledger id. The library therefore has to
//! cross from flat to elevated with detection held off, and re-cut once at the
//! end.
//!
//! The work queue is derived, never stored: it is every `gps_tracks` row whose
//! `elevation_state` is still `UNKNOWN`, ie. every track upstream has not been
//! asked about. A crash, a kill or a logout costs the activities in flight and
//! nothing else, because the next run re-derives the same queue from the column
//! the completed work already advanced.
//!
//! Three rules make the pass terminate. Upstream that answers with an altitude
//! series it cannot fill, or with nothing for the whole track, or with a 4xx
//! other than 401 and 403, records `UNAVAILABLE` on the first ask, so it leaves
//! the queue. A 403 records `WITHHELD`, which also leaves the queue but makes
//! no claim about the ground. Both are stamped with the activity's version in
//! the census and asked again when a sync moves it, and a withheld track also
//! when the athlete asks. A network failure, a 5xx or a refusal leaves the row
//! untouched, so it can be asked again; the pass counts that ask once against
//! the track's limit, and a track retired by its limit is reopened by a sync
//! that moves its version and by the athlete's request. A 401 ends the pass outright rather
//! than spending the whole library on rejected requests. An elevation ask that
//! comes back with nothing at all cannot tell the first case from the second,
//! since the request carried no coordinates, so that activity alone is asked
//! for whole and the coordinates settle it.
//!
//! A track the connection refused is re-asked inside the same pass, in
//! [`BACKFILL_RETRY_ROUNDS`] rounds that wait longer each time, before it is
//! left to the next run. A blink of a connection costs seconds rather than a
//! whole launch. The rounds are skipped when the pass stopped because the
//! connection is gone: the stop threshold has already decided nothing is
//! coming back.
//!
//! The final re-cut runs only when a pass ends with the queue empty, so
//! detection is never re-derived over a half-converted library. A pass that
//! ends partial or failed leaves the flat-era catalogue standing and the next
//! run finishes the job.
//!
//! On an install still owed the detector cutover that cut is the cutover
//! itself, not a bare re-cut. The cutover does not wait for the whole queue:
//! it starts once the newest slice of the library has its elevation (see
//! [`cutover_slice_ready`]), and a pass hands over there, with the rest of the
//! queue still to walk. The drained pass then ends with its re-cut over the
//! whole library. `cutover::start_cutover` answers `Held` until the slice is
//! decided. See [`terminal_cut`] and [`drain_staged`].
//!
//! Every track the pass writes records which upstream series its elevation
//! is, corrected or device, in `elevation_source`. A track fetched before that
//! column existed reads unknown, and once a pass has run its queue it asks for
//! each of those once, with the same elevation-only read. Points that carry
//! the answered series keep every byte and gain the record. Points that carry
//! something else go back to this queue, so the splice that replaces them
//! records the series it writes.
//!
//! The athlete can pause the download. The pause lives for the process and
//! nowhere else: the pass in flight ends at its next batch boundary, no start
//! in this process is accepted, and the next launch begins unpaused with no
//! code to clear it, so a forgotten pause can never strand the migration.

use crate::governor::{Lane, UPGRADE_DAY_BACKFILL_SHARE};
use crate::net::intervals::endpoints::{DEFAULT_STREAM_TYPES, TRACK_STREAM_TYPES};
use crate::net::source::Source;
use crate::net::transport::{NetError, Transport};
use crate::net::types::{
    ParsedStreams, StreamDto, TrackClock, parse_streams, storable_series, track_clock, track_times,
};
use crate::net::{LiveSource, live_source};
use crate::objects::FfiStartOutcome;
use crate::objects::detection::{SlotWait, wait_on_slot};
use crate::objects::observer::Announcement;
use crate::persistence::attempts::now_ms;
use crate::persistence::cutover::CutoverOutcome;
use crate::persistence::job_runs::{BackgroundJob, JobRun, RunOutcome, record_job_run};
use crate::persistence::persistent_engine_ffi::SECTION_DETECTION_HANDLE;
use crate::persistence::settings::detection_switched_off;
use crate::persistence::{
    ELEVATION_STATE_UNAVAILABLE, ELEVATION_STATE_WITHHELD, ElevationSeries, PersistentEngine,
    elevation_source_of, engine_install, suspend_detection, with_persistent_engine,
    with_persistent_engine_for,
};
use crate::poison::Recover;
use rusqlite::{Result as SqlResult, params};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::time::Duration;
use tracematch::GpsPoint;

/// Activities fetched per pass through the store step. Small enough that a kill
/// loses little, large enough that the index rebuild and the metadata restore
/// amortise over a batch rather than a single track.
const BATCH: usize = 20;

/// Requests in flight at once. Under the governor's 8 req/s so the shared pace
/// is the limiter, not this number.
const FETCH_CONCURRENCY: usize = 6;

/// Consecutive connectivity failures that end the pass.
///
/// A failed fetch leaves its row untouched, so without a stop the pass asks
/// once per queued track and only then reports partial. The backfill lane has
/// a 30 s per-attempt ceiling, no whole-request budget and three retries, so
/// a connection that accepts and then goes quiet costs up to four of those
/// per track. One thousand tracks at six in flight is hours of a detached
/// thread achieving nothing, and it burns the governor's pace with it.
///
/// One batch, because the results inside a batch arrive unordered: reaching
/// this count means a whole batch came back with nothing to work with, which
/// no partial outage can produce.
pub const MAX_CONSECUTIVE_FAILURES: usize = BATCH;

/// Asks that settle nothing before a track leaves the series queue.
///
/// Only the series-provenance walk counts asks. The elevation pass settles an
/// answered track on the first ask, so the queue that holds the detector
/// cutover never waits on one: only intervals.icu pushing back or an outage
/// keeps a row for another pass.
pub const ELEVATION_ATTEMPT_LIMIT: u32 = 3;

/// How often the final-detect driver polls the worker it started.
const DRIVER_POLL: Duration = Duration::from_millis(250);

/// Rounds of re-asking a pass gives the tracks the connection refused.
///
/// Bounded, and small: one ask already carries the lane's own three retries,
/// so this is the ladder above that one, for an outage that outlives a single
/// request rather than one that outlives the pass.
pub const BACKFILL_RETRY_ROUNDS: usize = 2;

/// What each retry round waits before it asks again, longest last.
pub fn backfill_retry_delays() -> [Duration; BACKFILL_RETRY_ROUNDS] {
    [Duration::from_millis(500), Duration::from_secs(2)]
}

/// How long a resume attempt waits after the one before it, longest last.
///
/// The last entry is the resting rate, five minutes: an answered track never
/// waits, so the ladder only covers an outage or pushback, and a Retry-After
/// longer than a rung is honoured by the cooldown check rather than by the
/// ladder. This is the ladder between passes, where [`backfill_retry_delays`]
/// is the one inside a single pass.
pub const RESUME_WAITS: [Duration; 3] = [
    Duration::from_secs(60),
    Duration::from_secs(120),
    Duration::from_secs(300),
];

/// What the attempt after `attempts` earlier ones waits, capped at the last rung.
pub fn resume_wait(attempts: usize) -> Duration {
    RESUME_WAITS[attempts.min(RESUME_WAITS.len() - 1)]
}

/// Whether a ladder is climbing in this process. One at a time: a second start
/// joins the ladder that is already running rather than laying a parallel one.
static RESUME_ARMED: AtomicBool = AtomicBool::new(false);

/// Holds the single-ladder slot. Release is structural, like `RunGuard`'s, so a
/// panic anywhere in the climb cannot leave the resume armed for the life of
/// the process. The crate unwinds and the panic hook logs rather than aborting,
/// so a release written as the last statement of the thread body is skipped.
struct ResumeGuard;

impl Drop for ResumeGuard {
    fn drop(&mut self) {
        RESUME_ARMED.store(false, Ordering::SeqCst);
    }
}

impl ResumeGuard {
    /// Claim the slot, or `None` when a ladder is already climbing.
    fn claim() -> Option<Self> {
        RESUME_ARMED
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| ResumeGuard)
    }
}

/// The ladder itself, with everything it waits on handed in.
///
/// Split out so the schedule can be exercised without spending an evening on
/// it, the same way `drain_queue_with` splits the fetch out of the walk. A
/// sleep that ends early still counts as a rung climbed, so an online edge
/// shortens the wait it lands in without resetting the ladder, and a flapping
/// connection cannot hold it at its first rung.
///
/// **This is the one background loop in the crate with no external cancel, and
/// that is deliberate.** Every other one is either bounded, like both slot
/// drivers through `wait_on_slot`, or cooperatively stopped. The queue reading
/// empty finishes the job; a pause or disabled detector ends this climb until
/// Resume or Route Matching being turned back on arms another. A
/// cancel would need a terminal state distinguishable from those, and the
/// climb it would stop costs one sleeping thread waking at most every half
/// hour, so there is nothing for a caller to gain by stopping it.
///
/// `sleep` returning false ends the climb, which is how a test stops it and
/// nothing else. `elevation_resume_ladder.rs` pins all of this, the absence
/// included.
pub fn resume_ladder(
    sleep: impl FnMut(Duration) -> bool,
    remaining: impl FnMut() -> Option<u64>,
    offline: impl FnMut() -> bool,
    paused_or_switched_off: impl FnMut() -> bool,
    engine_gone: impl FnMut() -> bool,
    attempt: impl FnMut(),
) {
    resume_ladder_after_cooldown(
        sleep,
        remaining,
        offline,
        paused_or_switched_off,
        engine_gone,
        || None,
        attempt,
    );
}

/// The ladder, holding every attempt until a refusal's cooldown has ended.
///
/// `cooldown_left` answers how long the governor's cooldown still holds, or
/// `None` once it does not. A rung waits at least that long, and a rung that
/// wakes early, on the connection coming back, sends nothing while it holds.
pub fn resume_ladder_after_cooldown(
    mut sleep: impl FnMut(Duration) -> bool,
    mut remaining: impl FnMut() -> Option<u64>,
    mut offline: impl FnMut() -> bool,
    mut paused_or_switched_off: impl FnMut() -> bool,
    mut engine_gone: impl FnMut() -> bool,
    mut cooldown_left: impl FnMut() -> Option<Duration>,
    mut attempt: impl FnMut(),
) {
    let mut attempts = 0usize;
    let mut last_remaining = remaining();
    loop {
        // A pass that drained part of the queue since the last rung was
        // healthy, so the next follows at once and the climb starts again from
        // the bottom. Only a pass that moved nothing waits and climbs.
        let drained = matches!(
            (remaining(), last_remaining),
            (Some(now), Some(before)) if now < before
        );
        let rung = if drained {
            Duration::ZERO
        } else {
            resume_wait(attempts)
        };
        let wait = rung.max(cooldown_left().unwrap_or_default());
        if !sleep(wait) {
            return;
        }
        attempts = if drained { 0 } else { attempts + 1 };
        let left = remaining();
        // Zero is the one answer that ends the ladder for good. A queue that
        // cannot be read is not an empty one, so it climbs and asks again.
        if left == Some(0) {
            return;
        }
        // The ladder is for a connection that is failing. A queue that shrank
        // since the last rung is being drained, so the climb starts again from
        // the bottom and a slow healthy drain never reaches the long waits.
        if let (Some(now), Some(before)) = (left, last_remaining)
            && now < before
        {
            attempts = 0;
        }
        if left.is_some() {
            last_remaining = left;
        }
        // A destroyed engine reads as an unreadable queue and so climbed for the
        // life of the process, waking every few minutes against a handle that was
        // gone. Asked separately because that is the only way to tell it from a
        // read that failed for a moment, and a moment must end nothing. A
        // restore re-arms the ladder itself and a clear empties the queue, so
        // neither path needs this climb to survive the engine it works for.
        if engine_gone() {
            return;
        }
        // A paused or switched-off install needs no further attempts. Resume
        // or switching Route Matching back on lays a new ladder.
        if paused_or_switched_off() {
            return;
        }
        // A rung spent offline costs no request and still moves up the ladder,
        // so a device that is away for an evening is not asked every minute
        // when it comes back.
        if offline() {
            continue;
        }
        // A rung that woke early, or a cooldown a later refusal lengthened,
        // sends nothing before the cooldown ends.
        if cooldown_left().is_some() {
            continue;
        }
        attempt();
    }
}

/// How long the resume ladder holds off a pass at `now`: the longest of a
/// refusal's cooldown, the backfill's own deferral (its day share or window)
/// and a low pool figure. A pass started inside any of these asks for nothing,
/// so the ladder waits out the hold rather than climbing through it.
fn ladder_hold_left(
    gov: &crate::governor::Governor,
    now: chrono::DateTime<chrono::Utc>,
) -> Option<Duration> {
    gov.cooldown_until(now)
        .into_iter()
        .chain(gov.deferred_until(crate::governor::Intent::Backfill, now))
        .chain(gov.pool_hold_until(now))
        .filter(|until| *until > now)
        .max()
        .and_then(|until| (until - now).to_std().ok())
}

/// What a production rung waits on: its own clock, or the connection coming
/// back, whichever is first. Always climbs, since in production the ladder
/// ends on the queue, pause or switch and never on the sleep.
pub fn resume_sleep(wait: Duration) -> bool {
    crate::net::connectivity::sleep_or_online_edge(wait);
    true
}

/// Put a climb on a thread, unless one is already running. Returns the thread
/// so a test can wait on it; production drops the handle and lets it run.
fn spawn_resume_ladder(
    climb: impl FnOnce() + Send + 'static,
) -> Option<std::thread::JoinHandle<()>> {
    let slot = ResumeGuard::claim()?;
    Some(crate::threads::spawn_background("veloq-elev", move || {
        let _slot = slot;
        climb();
    }))
}

/// Whether the engine this ladder works for is still installed.
///
/// A read of the queue answers `None` for a destroyed engine and for a read
/// that failed, and the ladder must end on the first and never on the second.
/// This is the cheap, unambiguous half: no lock is taken for long and there is
/// no query behind it.
fn engine_gone() -> bool {
    crate::persistence::PERSISTENT_ENGINE
        .lock_recover()
        .is_none()
}

/// Whether the elevation pass in flight fetches the series of the tracks it
/// owes: it holds the slot, Route Matching is on, nothing paused it, and the
/// athlete's answers grant the download.
pub(crate) fn elevation_pass_covers_series() -> bool {
    use crate::net::stream_backfill::{SeriesPermission, current_series_permission};
    BACKFILL.running.load(Ordering::SeqCst)
        && !detection_switched_off()
        && !elevation_backfill_paused()
        && crate::objects::error::with_reader(current_series_permission)
            .ok()
            .and_then(Result::ok)
            == Some(SeriesPermission::Granted)
}

/// Put a ladder behind the pass, unless one is already climbing.
///
/// `before` is the queue as it stood before the pass that was just started, so
/// the first rung can tell that pass drained part of it. Every later read
/// waits for the pass in flight to end first: a count taken mid-pass would
/// read as no progress and put a healthy drain back on the wait.
fn arm_resume_ladder(before: Option<u64>) {
    spawn_resume_ladder(move || {
        let mut before = before;
        resume_ladder_after_cooldown(
            resume_sleep,
            move || {
                if let Some(n) = before.take() {
                    return Some(n);
                }
                while BACKFILL.running.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(250));
                }
                match with_persistent_engine(|engine| engine.elevation_backfill_remaining()) {
                    Some(Ok(n)) => Some(n),
                    _ => None,
                }
            },
            crate::net::connectivity::is_offline,
            || elevation_backfill_paused() || detection_switched_off(),
            engine_gone,
            || ladder_hold_left(&crate::governor::GOVERNOR, chrono::Utc::now()),
            || {
                start_pass();
            },
        );
    });
}

// ============================================================================
// Phases
// ============================================================================

/// No backfill has run in this process.
pub const BACKFILL_PHASE_IDLE: &str = "idle";
/// Downloading tracks.
pub const BACKFILL_PHASE_FETCHING: &str = "fetching";
/// The pass finished and nothing is outstanding.
pub const BACKFILL_PHASE_COMPLETE: &str = "complete";
/// The pass finished but some activities still lack elevation, so a later run
/// has work. Distinct from `complete` because the queue is not empty.
pub const BACKFILL_PHASE_PARTIAL: &str = "partial";
/// The pass could not proceed at all: no credential, a rejected credential, or
/// an unreadable queue.
pub const BACKFILL_PHASE_FAILED: &str = "failed";
/// The athlete paused the download. Nothing runs until the app is reopened.
pub const BACKFILL_PHASE_PAUSED: &str = "paused";
/// intervals.icu refused, or the request budget deferred, the download. The
/// rows it did not reach are owed, and the engine resumes it when the refusal
/// lifts.
pub const BACKFILL_PHASE_WAITING: &str = "waiting";

// ============================================================================
// Pause
// ============================================================================

/// Whether the athlete has paused the download in this process.
static PAUSED: AtomicBool = AtomicBool::new(false);

/// Stop the download for the rest of this process.
///
/// The pass in flight ends at its next batch boundary and reports
/// [`BACKFILL_PHASE_PAUSED`] itself; with no pass in flight the phase is set
/// here so the page reads paused at once. Either way the phase is what says it,
/// so there is nothing for this to answer.
pub fn pause_elevation_backfill() {
    PAUSED.store(true, Ordering::SeqCst);
    if !BACKFILL.running.load(Ordering::SeqCst) {
        set_phase(BACKFILL_PHASE_PAUSED);
    }
    log::info!("[Elevation] backfill paused until the next launch");
}

/// Whether the download is paused in this process.
pub fn elevation_backfill_paused() -> bool {
    PAUSED.load(Ordering::SeqCst)
}

/// Lift the pause and put the download back to work.
///
/// The pause was process-local with only a new process to clear it, so an
/// athlete who paused had no way back: detection stayed held, the detector
/// cutover never ran, and a force-quit resumed into the same place. Returns
/// whether there was a pause to lift, so a second press answers false rather
/// than laying a second ladder.
pub fn resume_elevation_backfill() -> bool {
    if !PAUSED.swap(false, Ordering::SeqCst) {
        return false;
    }
    // The phase is what the page reads, so a resume that left it on `paused`
    // would read as a pause that did not lift. A pass in flight reports its own
    // phase, so only a stopped one is set here.
    if !BACKFILL.running.load(Ordering::SeqCst) {
        set_phase(BACKFILL_PHASE_IDLE);
    }
    log::info!("[Elevation] backfill resumed");
    start_elevation_backfill();
    true
}

/// Lift the pause, which in production only a new process does.
#[cfg(test)]
pub(crate) fn reset_pause() {
    PAUSED.store(false, Ordering::SeqCst);
}

/// [`reset_pause`] for the integration tests, which share the process.
#[doc(hidden)]
pub fn reset_elevation_backfill_pause() {
    PAUSED.store(false, Ordering::SeqCst);
}

// ============================================================================
// Observable state
// ============================================================================

struct BackfillState {
    running: AtomicBool,
    completed: AtomicU32,
    total: AtomicU32,
    failed: AtomicU32,
    detects: AtomicU32,
    /// The phase, and when a waiting one resumes in epoch milliseconds, under
    /// one lock so no reader sees a resume time beside another phase.
    phase: Mutex<(&'static str, Option<i64>)>,
}

static BACKFILL: BackfillState = BackfillState {
    running: AtomicBool::new(false),
    completed: AtomicU32::new(0),
    total: AtomicU32::new(0),
    failed: AtomicU32::new(0),
    detects: AtomicU32::new(0),
    phase: Mutex::new((BACKFILL_PHASE_IDLE, None)),
};

pub(crate) fn set_phase(phase: &'static str) {
    set_phase_resuming(phase, None);
}

/// Settle on [`BACKFILL_PHASE_WAITING`], resuming at `at`.
fn set_waiting(at: chrono::DateTime<chrono::Utc>) {
    set_phase_resuming(BACKFILL_PHASE_WAITING, Some(at.timestamp_millis()));
}

fn set_phase_resuming(phase: &'static str, resumes_at_ms: Option<i64>) {
    *BACKFILL.phase.lock_recover() = (phase, resumes_at_ms);
    // The guard above is a temporary of the statement it is in, so the
    // announcement is made with the phase lock already released.
    crate::objects::observer::notify(Announcement::BackfillPhase(phase.to_string()));
}

/// What a poller sees while the backfill runs and after it settles.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackfillSnapshot {
    pub phase: &'static str,
    /// Activities this run has finished with, successfully or not.
    pub completed: u32,
    /// Activities the run started with.
    pub total: u32,
    /// Activities whose fetch failed, so their state is unchanged and a later
    /// run retries them.
    pub failed: u32,
    /// When a waiting pass resumes, in epoch milliseconds: the end of the
    /// request budget's deferral or of intervals.icu's refusal. `None` in every
    /// other phase.
    pub resumes_at_ms: Option<i64>,
}

impl BackfillSnapshot {
    /// Whole-percent progress. An empty queue is finished, not zero.
    pub fn percent(&self) -> u32 {
        if self.total == 0 {
            return 100;
        }
        (self.completed.min(self.total) * 100) / self.total
    }
}

/// The current backfill state, safe to read from any thread at any time.
pub fn backfill_progress() -> BackfillSnapshot {
    let (phase, resumes_at_ms) = *BACKFILL.phase.lock_recover();
    BackfillSnapshot {
        phase,
        completed: BACKFILL.completed.load(Ordering::Relaxed),
        total: BACKFILL.total.load(Ordering::Relaxed),
        failed: BACKFILL.failed.load(Ordering::Relaxed),
        resumes_at_ms,
    }
}

/// Detection runs this process's backfills have started. The one-detect rule is
/// otherwise invisible from outside, so it is reported rather than inferred.
pub fn detect_runs_started() -> u32 {
    BACKFILL.detects.load(Ordering::Relaxed)
}

/// Whether a pass holds the single-run slot, for the fixture that waits on it.
#[cfg(test)]
pub(crate) fn pass_running() -> bool {
    BACKFILL.running.load(Ordering::SeqCst)
}

/// Holds the single-run slot. Release is structural, so a panic or an early
/// return cannot leave the backfill permanently unstartable.
struct RunGuard;

impl Drop for RunGuard {
    fn drop(&mut self) {
        BACKFILL.running.store(false, Ordering::SeqCst);
    }
}

impl RunGuard {
    /// Claim the slot, or `None` when a run already holds it.
    fn claim() -> Option<Self> {
        BACKFILL
            .running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| RunGuard)
    }
}

// ============================================================================
// Outcome
// ============================================================================

/// What one pass did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BackfillOutcome {
    /// Tracks the derived queue held when the pass began.
    pub queued: u32,
    /// Tracks re-stored with elevation.
    pub elevated: u32,
    /// Tracks whose upstream carries no usable altitude, now recorded
    /// `UNAVAILABLE` and gone from the queue for good.
    pub unavailable: u32,
    /// Tracks upstream refused with a 403, now recorded `WITHHELD`. Out of the
    /// queue, and asked again when the activity changes or the athlete asks.
    pub withheld: u32,
    /// Tracks whose fetch failed. Their state is unchanged, so the next run
    /// retries them.
    pub failed: u32,
    /// Detection runs this pass started. One when it elevated anything, zero
    /// otherwise.
    pub detects_started: u32,
}

/// How a call to [`run_elevation_backfill`] ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BackfillRun {
    /// Another run holds the slot. Nothing was fetched and nothing was changed.
    Refused,
    /// The pass ran to the end of its queue.
    Finished(BackfillOutcome),
    /// The pass could not proceed.
    Failed(String),
}

// ============================================================================
// The queue
// ============================================================================

/// A key minted here, a recording or an import, that upstream cannot name
/// yet is not owed: the ride waits for its upload rather than spending
/// attempts on a 404. Any other key is its own upstream id, as every row an
/// older build stored is. That is `origin::intervals_upstream` over the stored
/// id on the activity row or the body.
///
/// A demo key is never owed. Demo mode seeds its tracks on the device with no
/// altitude and no credential to ask with, so counting them would hold
/// detection and the cutover on a queue nothing can ever drain.
macro_rules! upstream_named_sql {
    () => {
        "g.activity_id NOT LIKE 'demo-%'
                AND ((g.activity_id NOT LIKE 'local-%' AND g.activity_id NOT LIKE 'src-%')
                  OR a.intervals_id IS NOT NULL
                  OR EXISTS (SELECT 1 FROM activity_bodies b
                              WHERE b.activity_id = g.activity_id
                                AND b.intervals_id IS NOT NULL))
                AND NOT EXISTS (SELECT 1 FROM activity_held_back hb
                                 WHERE hb.activity_id = g.activity_id)"
    };
}

/// The backfill queue, newest first. The order is what makes a scrolling
/// athlete's newest activities convert first, and it is worth a sort.
const ELEVATION_QUEUE_SQL: &str = concat!(
    "SELECT g.activity_id, a.sport_type
               FROM gps_tracks g
               JOIN activities a ON a.id = g.activity_id
              WHERE g.elevation_state = ?1
                AND ",
    upstream_named_sql!(),
    "
              ORDER BY a.start_date IS NULL, a.start_date DESC, g.activity_id"
);

/// The rows the queue is made of, shared so the count and the id read can
/// never name different tracks. Binds the elevation state as `?1`.
macro_rules! owed_rows_sql {
    () => {
        concat!(
            "FROM gps_tracks g
               JOIN activities a ON a.id = g.activity_id
              WHERE g.elevation_state = ?1
                AND ",
            upstream_named_sql!()
        )
    };
}

/// How long that queue is, without building it. Both launch triggers ask, and
/// neither cares about the order, so counting must not pay for it. The join
/// stays: a stored track whose activity row has gone is not in the queue, so a
/// bare count over `gps_tracks` would answer a different question.
const ELEVATION_REMAINING_SQL: &str = concat!("SELECT COUNT(*) ", owed_rows_sql!());

const ELEVATION_OWED_IDS_SQL: &str = concat!("SELECT g.activity_id ", owed_rows_sql!());

pub(crate) fn pooled_elevation_backfill_remaining(conn: &rusqlite::Connection) -> SqlResult<u64> {
    conn.query_row(
        ELEVATION_REMAINING_SQL,
        params![i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as u64)
}

/// Every track the queue could ever ask about, whatever its elevation state:
/// the library the download works through. Decided tracks stay in it, so the
/// figure does not shrink as the queue drains.
pub(crate) fn pooled_elevation_library_total(conn: &rusqlite::Connection) -> SqlResult<u64> {
    conn.query_row(
        concat!(
            "SELECT COUNT(*)
               FROM gps_tracks g
               JOIN activities a ON a.id = g.activity_id
              WHERE ",
            upstream_named_sql!()
        ),
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as u64)
}

/// The activities the queue still owes, which a detect holds out of its pool
/// while the download can run.
pub(crate) fn pooled_elevation_owed_ids(
    conn: &rusqlite::Connection,
) -> SqlResult<std::collections::HashSet<String>> {
    conn.prepare(ELEVATION_OWED_IDS_SQL)?
        .query_map(
            params![i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
            |row| row.get::<_, String>(0),
        )?
        .collect()
}

/// How far back from the newest track the cutover's slice reaches. It is the
/// window the app shows first.
const CUTOVER_SLICE_DAYS: i64 = 90;

/// The tracks the queue could ever ask about, newest first, whatever their
/// elevation state, with the state and the start date.
const CUTOVER_SLICE_SQL: &str = concat!(
    "SELECT g.activity_id, g.elevation_state, a.start_date
               FROM gps_tracks g
               JOIN activities a ON a.id = g.activity_id
              WHERE ",
    upstream_named_sql!(),
    "
              ORDER BY a.start_date IS NULL, a.start_date DESC, g.activity_id
              LIMIT ?1"
);

/// The tracks the cutover cuts on and their elevation states: the newest ones
/// inside [`CUTOVER_SLICE_DAYS`] of the newest track, and no more than the
/// upgrade day's share can fetch. A library smaller than that is its own
/// slice.
///
/// Measured from the newest track and not from the clock, so an athlete who
/// stopped riding still has a newest slice. Decided tracks stay in it, so the
/// slice does not move as the queue drains.
pub(crate) fn pooled_cutover_slice(conn: &rusqlite::Connection) -> SqlResult<Vec<(String, u8)>> {
    let rows = conn
        .prepare(CUTOVER_SLICE_SQL)?
        .query_map(params![i64::from(UPGRADE_DAY_BACKFILL_SHARE)], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, Option<i64>>(2)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let newest = rows.first().and_then(|(_, _, date)| *date);
    let since = newest.map(|newest| newest - CUTOVER_SLICE_DAYS * 86_400);
    Ok(rows
        .into_iter()
        .take_while(|(_, _, date)| match (since, date) {
            (Some(since), Some(date)) => *date >= since,
            (Some(_), None) => false,
            (None, _) => true,
        })
        .map(|(id, state, _)| (id, state as u8))
        .collect())
}

/// Whether every track in the cutover's slice has a decided elevation state.
pub(crate) fn cutover_slice_ready(conn: &rusqlite::Connection) -> SqlResult<bool> {
    Ok(pooled_cutover_slice(conn)?
        .iter()
        .all(|(_, state)| *state != crate::persistence::ELEVATION_STATE_UNKNOWN))
}

/// Whether the library is ready for the cutover's cut: nothing is owed, or the
/// newest slice is decided and a detect can hold the rest out of its pool.
///
/// The one owner of the question, for the native start and the pass's
/// hand-over alike. Without a credential the download cannot run and the pool
/// is the whole library, so a slice decided beside an owed queue would mix
/// flat tracks with elevated ones: that waits for the queue as it always did.
pub(crate) fn cutover_ready(conn: &rusqlite::Connection) -> SqlResult<bool> {
    if pooled_elevation_backfill_remaining(conn)? == 0 {
        return Ok(true);
    }
    Ok(crate::objects::credentials_held() && cutover_slice_ready(conn)?)
}

/// A read on the pooled connection for the library installed as `install`, or
/// `None` once another library has replaced it. The slice read has no business
/// behind the write lock a sync page may hold.
fn read_for<R>(install: u64, read: impl FnOnce(&rusqlite::Connection) -> R) -> Option<R> {
    if engine_install() != install {
        return None;
    }
    crate::objects::error::with_reader(read).ok()
}

/// Tracks with the sport their re-ingest has to preserve, in queue order.
type QueuePart = Vec<(String, String)>;

/// The queue split into the tracks of `slice` and the rest, each in the order
/// the queue held them.
fn split_at_slice(
    queue: &[(String, String)],
    slice: &std::collections::HashSet<String>,
) -> (QueuePart, QueuePart) {
    queue
        .iter()
        .cloned()
        .partition(|(id, _)| slice.contains(id))
}

/// The tracks whose elevation was fetched before the engine recorded which
/// series it is, newest first. A track asked [`ELEVATION_ATTEMPT_LIMIT`] times
/// with no answer leaves it and stays unknown, so the walk can end.
const ELEVATION_SOURCE_QUEUE_SQL: &str = concat!(
    "SELECT g.activity_id
               FROM gps_tracks g
               JOIN activities a ON a.id = g.activity_id
              WHERE g.elevation_state = ?1
                AND g.elevation_source = ?2
                AND g.elevation_attempts < ?3
                AND ",
    upstream_named_sql!(),
    "
              ORDER BY a.start_date IS NULL, a.start_date DESC, g.activity_id"
);

impl PersistentEngine {
    /// Every fetched track whose series is still unknown and still worth
    /// asking about. Not part of the backfill queue: the points are already
    /// elevated, so nothing here holds detection or the cutover.
    pub fn tracks_owed_elevation_source(&self) -> SqlResult<Vec<String>> {
        let mut stmt = self.db.prepare(ELEVATION_SOURCE_QUEUE_SQL)?;
        let rows = stmt.query_map(
            params![
                i64::from(crate::persistence::ELEVATION_STATE_FETCHED),
                i64::from(crate::persistence::ELEVATION_SOURCE_UNKNOWN),
                i64::from(ELEVATION_ATTEMPT_LIMIT)
            ],
            |row| row.get::<_, String>(0),
        )?;
        rows.collect()
    }
}

impl PersistentEngine {
    /// The backfill queue: every stored track upstream has not been asked
    /// about, with the sport its re-ingest has to preserve.
    ///
    /// Derived from `elevation_state` on every call rather than held anywhere,
    /// so completed work leaves the queue the moment its provenance lands and a
    /// half-finished run needs no bookkeeping to resume.
    ///
    /// `UNAVAILABLE` is out of the queue, not in it. Upstream has already
    /// answered for those tracks and the answer will not change, so keeping
    /// them would mean no pass over such a library could ever end. They still
    /// count against `elevation_backfill_outstanding`, which answers the
    /// different question of whether the library reads uniformly.
    ///
    /// Newest first: a user scrolling their feed after an update sees the
    /// activities they care about most convert first.
    pub fn tracks_missing_elevation(&self) -> SqlResult<Vec<(String, String)>> {
        let mut stmt = self.db.prepare(ELEVATION_QUEUE_SQL)?;
        let rows = stmt.query_map(
            params![i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )?;
        rows.collect()
    }
}

/// Where the next pass begins in the derived queue.
///
/// The queue is re-derived in the same order every pass, so a block of tracks
/// the connection keeps refusing stops every pass in the same place and
/// nothing behind it is ever asked. A pass that gave up therefore starts the
/// next one past the block it gave up on. Process-local on purpose: the ladder
/// asks again at most every five minutes and a launch that re-reads from the
/// newest track costs one pass, where a stored offset costs a column and a
/// migration.
static NEXT_START: AtomicUsize = AtomicUsize::new(0);

/// Where the pass after this one starts, given where this one started and
/// whether it gave up.
///
/// Only a give-up moves it. Every other ending leaves the rows untouched for a
/// reason that is not about these tracks, an outage or a pause, and the next
/// pass should ask in the order the athlete sees convert first.
fn next_pass_start(start: usize, gave_up: bool, queue_len: usize) -> usize {
    if !gave_up || queue_len == 0 {
        return 0;
    }
    // Past the whole block that ended the walk, not one track past its first:
    // a give-up means this many in a row answered with nothing to work with.
    (start + MAX_CONSECUTIVE_FAILURES) % queue_len
}

/// The queue as this pass walks it: the derived order, rotated to `start`.
///
/// Every track is still walked exactly once, so a rotation costs nothing but
/// the order, and the order only moves after a give-up.
fn rotated(queue: &[(String, String)], start: usize) -> Vec<(String, String)> {
    if queue.is_empty() {
        return Vec::new();
    }
    let start = start % queue.len();
    let mut walked = queue[start..].to_vec();
    walked.extend_from_slice(&queue[..start]);
    walked
}

impl PersistentEngine {
    /// How many tracks the backfill still has to ask about. Zero means a pass
    /// has nothing left to do, which is not the same as the library reading
    /// uniformly elevated.
    ///
    /// The query error is propagated rather than counted as zero. Both launch
    /// triggers treat a zero as the definitive "nothing left", one of them by
    /// stamping the app version, and a locked database at launch is ordinary.
    pub fn elevation_backfill_remaining(&self) -> SqlResult<u64> {
        pooled_elevation_backfill_remaining(&self.db)
    }

    /// One track's elevation provenance, or `None` when no track is stored.
    /// The counts answer "is the library uniform"; this answers "did this
    /// activity's own re-fetch land", which is what a per-activity assertion
    /// and a debug screen need.
    pub fn elevation_state_of_track(&self, id: &str) -> Option<u8> {
        self.db
            .query_row(
                "SELECT elevation_state FROM gps_tracks WHERE activity_id = ?1",
                params![id],
                |row| row.get::<_, i64>(0),
            )
            .ok()
            .and_then(|v| u8::try_from(v).ok())
    }
}

// ============================================================================
// The run
// ============================================================================

/// What the pass asks upstream for.
///
/// Elevation alone is the ordinary ask: the coordinates of every row in the
/// queue are already stored, so re-downloading them costs about five times the
/// bytes and risks replacing geometry the catalogue was derived from. The
/// whole track is asked for only when the stored sample count no longer
/// matches upstream.
///
/// A track the stream pass also owes its series is asked once for the whole
/// series set instead, when the athlete's answers allow that download at all.
/// The one answer carries the coordinates, both altitudes, the series and the
/// clock, so it settles this pass, the stream pass and the section maths'
/// clock together, where asked separately they cost three requests.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Ask {
    Elevation,
    Track,
    Wide,
}

/// One track's fetch, reduced to what the store step needs.
enum Fetched {
    /// An altitude series to splice onto the points already stored, and which
    /// series it is.
    Altitudes(Vec<f64>, ElevationSeries),
    /// A whole track, re-fetched because the stored one no longer matches, the
    /// series its elevation came from, and its clock when the answer carried
    /// one that fits.
    Elevated(Vec<GpsPoint>, ElevationSeries, Vec<u32>),
    /// The answer to the whole series set, coordinates included.
    Wide(WideAnswer),
    /// The response arrived, carried an altitude series, and none of it was
    /// usable. Upstream has answered and the answer will not change.
    NoAltitude,
    /// The response carried no altitude series at all. A stored track exists,
    /// so upstream once had this activity; nothing now is a transient answer,
    /// and the row stays as it is for the next run to retry.
    Empty,
    /// The request failed. The row stays as it is.
    Failed(NetError),
}

/// Reduce an elevation-only response to the store step's cases.
///
/// A response with no altitude series at all cannot be read here: with the
/// coordinates left out of the request there is nothing to tell "upstream has
/// no altitude for this ride" from "upstream answered with nothing at all",
/// and those end differently, one permanently and one on the next run. It
/// comes back as [`Fetched::Empty`], which sends that activity to the whole
/// track ask, where the coordinates settle it.
fn reduce_altitudes(parsed: Option<ParsedStreams>) -> Fetched {
    let Some(parsed) = parsed else {
        return Fetched::Empty;
    };
    if !parsed.altitude.iter().any(|e| e.is_finite()) {
        return Fetched::NoAltitude;
    }
    Fetched::Altitudes(
        parsed.altitude,
        ElevationSeries::upstream(parsed.altitude_is_fixed),
    )
}

/// Reduce a whole-track response to the store step's cases. Coordinates and
/// altitude already share one index space, so a sample's elevation is the one
/// at its own index or none at all.
fn reduce(parsed: ParsedStreams) -> Fetched {
    if parsed.latlng.is_empty() {
        return Fetched::Empty;
    }
    let usable = parsed.altitude.iter().any(|e| e.is_finite());
    if !usable || parsed.latlng.len() < 2 {
        return Fetched::NoAltitude;
    }
    let points = parsed
        .latlng
        .iter()
        .enumerate()
        .map(|(i, p)| {
            match parsed
                .altitude
                .get(i)
                .copied()
                .filter(|e: &f64| e.is_finite())
            {
                Some(ele) => GpsPoint::with_elevation(p[0], p[1], ele),
                None => GpsPoint::new(p[0], p[1]),
            }
        })
        .collect();
    let times = track_times(&parsed);
    Fetched::Elevated(
        points,
        ElevationSeries::upstream(parsed.altitude_is_fixed),
        times,
    )
}

/// One track's answer to the whole series set, reduced to the index space its
/// coordinates make.
struct WideAnswer {
    /// The coordinates upstream holds, null samples dropped.
    latlng: Vec<[f64; 2]>,
    /// The altitude series `parse_streams` chose, one per coordinate.
    altitude: Vec<f64>,
    series: ElevationSeries,
    /// The series the stream store keeps, in the same index space.
    streams: Vec<StreamDto>,
    /// What the answer says about the clock in the same index space.
    clock: TrackClock,
}

impl WideAnswer {
    fn has_altitude(&self) -> bool {
        self.altitude.iter().any(|e| e.is_finite())
    }

    /// The track the answer describes, a sample's elevation the one at its own
    /// index or none.
    fn points(&self) -> Vec<GpsPoint> {
        self.latlng
            .iter()
            .enumerate()
            .map(
                |(i, p)| match self.altitude.get(i).copied().filter(|e| e.is_finite()) {
                    Some(ele) => GpsPoint::with_elevation(p[0], p[1], ele),
                    None => GpsPoint::new(p[0], p[1]),
                },
            )
            .collect()
    }
}

/// Reduce an answer to the whole series set to the store step's cases.
///
/// With coordinates in it the answer is read whole. Without any it is read
/// on the elevation ask's terms, since that is all it can say: its altitude
/// is in upstream's own index, matched against the stored track by length,
/// and nothing in it is addressable as a series. An answer with neither
/// settles nothing, the same as an empty whole-track ask.
fn reduce_wide(raw: Vec<StreamDto>) -> Fetched {
    let streams = storable_series(&raw);
    let carries_altitude = raw
        .iter()
        .any(|s| s.kind == "altitude" || s.kind == "fixed_altitude");
    let parsed = parse_streams(raw);
    if parsed.misaligned.iter().any(|m| m.series == "latlng") {
        return Fetched::Failed(NetError::Decode(
            "latlng misaligned in the series answer".to_string(),
        ));
    }
    if parsed.latlng.is_empty() {
        return if carries_altitude {
            reduce_altitudes(Some(parsed))
        } else {
            Fetched::Empty
        };
    }
    let clock = track_clock(&parsed);
    Fetched::Wide(WideAnswer {
        series: ElevationSeries::upstream(parsed.altitude_is_fixed),
        latlng: parsed.latlng,
        altitude: parsed.altitude,
        streams,
        clock,
    })
}

/// Fetch one batch, bounded to [`FETCH_CONCURRENCY`] requests in flight.
///
/// The URL names each activity by the id upstream knows it by, which `upstream`
/// maps from the local key. A key it does not hold is its own upstream id. The
/// results stay keyed by the local key.
async fn fetch_batch(
    source: &impl Source,
    ids: &[String],
    ask: Ask,
    upstream: &std::collections::HashMap<String, String>,
) -> Vec<(String, Fetched)> {
    use futures::stream::{self, StreamExt};

    stream::iter(ids.to_vec())
        .map(|id| async move {
            let named = crate::persistence::origin::upstream_or_key(
                &id,
                upstream.get(&id).map(String::as_str),
            );
            let outcome = match ask {
                Ask::Elevation => match source.altitude(named, Lane::Backfill.into()).await {
                    Ok(altitudes) => reduce_altitudes(altitudes),
                    Err(e) => Fetched::Failed(e),
                },
                Ask::Track => match source
                    .streams(named, TRACK_STREAM_TYPES, Lane::Backfill.into())
                    .await
                {
                    Ok(parsed) => reduce(parsed),
                    Err(e) => Fetched::Failed(e),
                },
                Ask::Wide => match source
                    .stream_series(named, DEFAULT_STREAM_TYPES, Lane::Backfill.into())
                    .await
                {
                    Ok(raw) => reduce_wide(raw),
                    Err(e) => Fetched::Failed(e),
                },
            };
            (id, outcome)
        })
        .buffer_unordered(FETCH_CONCURRENCY)
        .collect()
        .await
}

/// Fetch the elevation every flat stored track is missing, splice it onto the
/// points already held, then re-cut the catalogue once.
///
/// Blocking, so a caller can drive it and see the outcome. Detection is
/// suspended from before the first fetch until after the terminal phase is
/// set, structurally: the guard's drop is the release, so a failure part way
/// through resumes detection just as a clean finish does. The final re-cut
/// starts while the guard is still held (through the unchecked engine path),
/// so nothing else can claim the detection slot between the last store and
/// the re-cut, and it runs only when the queue drained to empty, so no
/// catalogue is ever cut over a half-converted library.
pub fn run_elevation_backfill(transport: &Transport, athlete_id: &str) -> BackfillRun {
    let Some(slot) = RunGuard::claim() else {
        log::info!("[Elevation] backfill refused: a run is already in flight");
        return BackfillRun::Refused;
    };
    run_in_slot(
        slot,
        engine_install(),
        &live_source(transport.clone(), athlete_id),
    )
}

/// The pass proper, on a slot the caller already holds. The guard lives to
/// the end of the run so the slot is released after the terminal phase, and
/// after the suspension, which was taken later and so drops first.
///
/// A pass that ran its queue without being stopped then settles the series of
/// the tracks fetched before the engine recorded it, after the suspension has
/// dropped: that walk moves no point, so it holds nothing.
fn run_in_slot(_slot: RunGuard, install: u64, session: &LiveSource) -> BackfillRun {
    let (run, stopped) = run_queue(install, session);
    if matches!(run, BackfillRun::Finished(_)) && !stopped {
        resolve_sources(install, session);
    }
    if let BackfillRun::Finished(outcome) = &run {
        fold_landed_elevation(install, outcome);
    }
    record_run(install, &run);
    run
}

/// Elevation that landed after the cutover joins the catalogue through the
/// ordinary detect, once per pass and never per batch.
///
/// A splice moves no geometry, so it evicts nothing and nothing else would ask
/// for a detect until a sync tail or a launch did. Called after the pass's
/// suspension has dropped, so the start goes through the ordinary arm and
/// yields like any other. A pass that landed nothing, that already cut, or
/// that ran while the cutover is still owed (it owns the first cut) starts
/// none, and so does one that leaves tracks owed: that library is cut once,
/// by the pass that drains the queue. A busy or refused start is not retried: the dirty mark stands for the
/// next trigger.
fn fold_landed_elevation(install: u64, outcome: &BackfillOutcome) -> bool {
    if outcome.elevated == 0 || outcome.detects_started > 0 {
        return false;
    }
    let held = with_persistent_engine_for(install, |engine| {
        let owed = engine.cutover_is_owed();
        if !owed {
            engine.mark_sections_dirty();
        }
        // A library still owed elevation is cut once, when the queue drains.
        // A fold over part of it mints ids for ground the final cut then
        // finds under other ids, so two paths to the same library end on
        // different catalogues.
        owed || engine
            .elevation_backfill_remaining()
            .map_or(true, |n| n > 0)
    })
    .unwrap_or(true);
    if held {
        return false;
    }
    match crate::objects::DetectionManager::new().start() {
        Ok(result) => result.started(),
        Err(e) => {
            log::warn!("[Elevation] fold of landed elevation not started: {}", e);
            false
        }
    }
}

/// The pass's one exit: the last-run summary is written here, from the phase
/// the pass settled on, so no early return can skip it.
fn record_run(install: u64, run: &BackfillRun) {
    let phase = backfill_progress().phase;
    let summary = match run {
        BackfillRun::Refused => return,
        BackfillRun::Failed(_) => JobRun {
            job: BackgroundJob::ElevationBackfill,
            finished_at: crate::WholeNumber(now_ms()),
            outcome: RunOutcome::Failed,
            handled: 0,
            added: 0,
            changed: 0,
            retired: 0,
            failed: 0,
        },
        BackfillRun::Finished(outcome) => JobRun {
            job: BackgroundJob::ElevationBackfill,
            finished_at: crate::WholeNumber(now_ms()),
            outcome: run_outcome(phase, outcome.failed),
            handled: outcome.queued,
            added: 0,
            changed: outcome.elevated,
            retired: outcome.unavailable,
            failed: outcome.failed,
        },
    };
    let _ = with_persistent_engine_for(install, |engine| record_job_run(&engine.db, &summary));
}

/// How a finished pass reads in the last-run summary. A pass that walked its
/// whole queue but left tracks for the next one is partial, not complete.
fn run_outcome(phase: &str, failed: u32) -> RunOutcome {
    match phase {
        BACKFILL_PHASE_PAUSED => RunOutcome::Paused,
        BACKFILL_PHASE_WAITING => RunOutcome::Deferred,
        BACKFILL_PHASE_FAILED => RunOutcome::Failed,
        BACKFILL_PHASE_COMPLETE if failed == 0 => RunOutcome::Complete,
        _ => RunOutcome::Partial,
    }
}

/// The elevation queue, under the detection suspension. Returns how the pass
/// ended and whether it was stopped before its queue was.
fn run_queue(install: u64, session: &LiveSource) -> (BackfillRun, bool) {
    let queue =
        match with_persistent_engine_for(install, |engine| engine.tracks_missing_elevation()) {
            Some(Ok(queue)) => queue,
            Some(Err(e)) => {
                set_phase(BACKFILL_PHASE_FAILED);
                return (
                    BackfillRun::Failed(format!("queue unreadable: {}", e)),
                    true,
                );
            }
            None => {
                set_phase(BACKFILL_PHASE_FAILED);
                return (BackfillRun::Failed("no engine".to_string()), true);
            }
        };

    // A pass that gave up leaves its start past the block it gave up on, so
    // the next one asks about the library behind it rather than stopping in
    // the same place for ever.
    let start = if queue.is_empty() {
        0
    } else {
        NEXT_START.load(Ordering::Relaxed) % queue.len()
    };
    let queue = rotated(&queue, start);

    // A library past the large-download threshold is asked before the walk,
    // so a yes reaches the tracks this pass asks for their series. The start
    // itself stays deferred while this queue owes anything.
    if !queue.is_empty() {
        crate::net::stream_backfill::autostart_stream_backfill();
    }

    BACKFILL.total.store(queue.len() as u32, Ordering::Relaxed);
    BACKFILL.completed.store(0, Ordering::Relaxed);
    BACKFILL.failed.store(0, Ordering::Relaxed);
    set_phase(BACKFILL_PHASE_FETCHING);
    log::warn!("[Elevation] backfill starting over {} tracks", queue.len());

    let _suspend = suspend_detection();

    let (walk, staged_cut) = drain_staged(install, session, &queue);
    let (mut outcome, stopped, owed) = re_ask(install, session, walk);
    outcome.detects_started = u32::from(staged_cut);
    // Whatever is still owed was asked and refused, so it is this pass's
    // failure count. Stored rather than added: the gauge counted every refusal
    // as it happened, and a track that landed on a later round is not one.
    outcome.failed += owed.len() as u32;
    BACKFILL.failed.store(outcome.failed, Ordering::Relaxed);

    // When a refused or deferred walk resumes, for the terminal phase below.
    let mut resumes_at = None;
    match stopped {
        Some(Stopped::SignedOut | Stopped::Superseded) => {
            set_phase(BACKFILL_PHASE_PARTIAL);
            return (BackfillRun::Finished(outcome), true);
        }
        Some(Stopped::Unauthorized) => {
            set_phase(BACKFILL_PHASE_FAILED);
            log::warn!("[Elevation] backfill stopped: unauthorized");
            // The pass is the only thing talking upstream during a
            // conversion, so a credential rejected here is reported the way
            // sync reports one. Nothing else would ask until the next sync,
            // and until then the revoked session stands.
            crate::runtime::block_on(crate::objects::park_auth_expired(session));
            return (BackfillRun::Failed("unauthorized".to_string()), true);
        }
        // Not a failed pass: the rows are untouched and the queue is
        // unchanged, so this ends partial and the next launch retries. A
        // rejected credential is different, nothing will change until the
        // user signs in again.
        Some(Stopped::NothingToWorkWith) => log::warn!(
            "[Elevation] backfill gave up after {} failures in a row, {} of {} tracks still to ask",
            MAX_CONSECUTIVE_FAILURES,
            queue.len() as u32 - outcome.elevated - outcome.unavailable,
            queue.len()
        ),
        // Also not a failed pass. The rows are untouched, the queue is
        // unchanged, and the ladder that owns the retry decides when to ask
        // again now that the network is worth asking on.
        Some(Stopped::Offline) => log::info!(
            "[Elevation] backfill stopped: offline, {} of {} tracks still to ask",
            queue.len() as u32 - outcome.elevated - outcome.unavailable,
            queue.len()
        ),
        // The rows are untouched here too. Nothing asks again until the next
        // launch, by design, and the phase says so.
        Some(Stopped::Paused) => log::info!(
            "[Elevation] backfill stopped: paused, {} of {} tracks still to ask",
            queue.len() as u32 - outcome.elevated - outcome.unavailable,
            queue.len()
        ),
        Some(Stopped::SwitchedOff) => log::info!(
            "[Elevation] backfill stopped: Route Matching off, {} of {} tracks still to ask",
            queue.len() as u32 - outcome.elevated - outcome.unavailable,
            queue.len()
        ),
        // Not a failed pass either. Nothing more is sent until the refusal
        // lifts, and the engine's own wake-up starts the next pass then.
        Some(Stopped::Refused { until }) => {
            let at =
                until.unwrap_or_else(|| session.transport().cooldown_lifts_at(chrono::Utc::now()));
            log::info!(
                "[Elevation] backfill stopped: refused until {}, {} of {} tracks still to ask",
                at,
                queue.len() as u32 - outcome.elevated - outcome.unavailable,
                queue.len()
            );
            crate::net::resume::resume_at(at);
            resumes_at = Some(at);
        }
        None => {}
    }

    NEXT_START.store(
        next_pass_start(
            start,
            matches!(stopped, Some(Stopped::NothingToWorkWith)),
            queue.len(),
        ),
        Ordering::Relaxed,
    );

    // An unreadable count is not a drained one: a pass that cannot see its own
    // queue ends partial, so the next launch asks again rather than the run
    // claiming a library it never checked.
    let remaining =
        with_persistent_engine_for(install, |engine| engine.elevation_backfill_remaining().ok())
            .unwrap_or(None);
    let drained = remaining == Some(0);

    // The terminal phase lands before the guard releases, so there is no
    // window in which the phase still reads "fetching" while detection has
    // already resumed.
    if let Some(at) = resumes_at {
        set_waiting(at);
    } else {
        set_phase(if matches!(stopped, Some(Stopped::Paused)) {
            BACKFILL_PHASE_PAUSED
        } else if drained {
            BACKFILL_PHASE_COMPLETE
        } else {
            BACKFILL_PHASE_PARTIAL
        });
    }

    // The terminal cut fires on the pass that drains the queue, whatever the
    // queue turned out to hold. It used to also require the library to carry
    // some elevation, which excluded a library upstream has altitude for
    // nothing: the queue drains honestly, elevates nothing, and the cut never
    // fired, leaving the cutover owed and detection refused.
    // `terminal_cut` re-checks whether a cutover is owed and falls through to a
    // plain re-cut when it is not, so the drained queue is the whole condition.
    // The guard is still held here, so nothing else can claim the slot first.
    if drained && outcome.queued > 0 && terminal_cut(install) {
        outcome.detects_started += 1;
        BACKFILL.detects.fetch_add(1, Ordering::Relaxed);
    }
    log::info!(
        "[Elevation] backfill finished: {} elevated, {} unavailable, {} failed, {} still to ask",
        outcome.elevated,
        outcome.unavailable,
        outcome.failed,
        remaining.map_or_else(|| "an unreadable number of".to_string(), |n| n.to_string())
    );

    (BackfillRun::Finished(outcome), stopped.is_some())
}

/// Why a pass ended before its queue did.
enum Stopped {
    SignedOut,
    /// Another library was installed under the walk, so what it fetches would
    /// be discarded and what it holds would keep detection suspended.
    Superseded,
    /// The credential was rejected, so every remaining request would be too.
    Unauthorized,
    /// Nothing to work with: [`MAX_CONSECUTIVE_FAILURES`] in a row.
    NothingToWorkWith,
    /// TypeScript says the network is gone, so the rest of the queue would
    /// only be spent discovering that one request at a time.
    Offline,
    /// The athlete paused the download.
    Paused,
    /// Route Matching was switched off during the download.
    SwitchedOff,
    /// intervals.icu refused, or the request budget deferred, the walk. It
    /// lifts at `until`, or when the governor's cooldown ends when the
    /// refusal carried no time.
    Refused {
        until: Option<chrono::DateTime<chrono::Utc>>,
    },
}

/// Ask again for the tracks the connection refused, in bounded rounds that
/// wait longer each time.
///
/// Skipped when the first walk stopped: a rejected credential rejects the
/// retry too, and the consecutive-failure threshold has already established
/// that the connection is gone rather than blinking. Returns the accumulated
/// outcome, why the pass ended if it did, and what is still owed.
fn re_ask(
    install: u64,
    session: &LiveSource,
    first: Walk,
) -> (BackfillOutcome, Option<Stopped>, Vec<(String, String)>) {
    re_ask_with(
        first,
        |delay| {
            session.transport().governor().backoff_pause_blocking(delay);
            true
        },
        |queue| drain_queue(install, session, queue, false),
    )
}

/// The ladder itself, with the waiting and the asking handed in.
///
/// Split from [`re_ask`] the way [`drain_queue_with`] is split from
/// [`drain_queue`], and for the same reason `resume_ladder` takes its sleep:
/// the schedule is an array, and a test that has to spend it to read it costs
/// the suite the whole ladder and asserts on wall clock, which two earlier
/// passes over this file already failed on.
///
/// `wait` returning false ends the re-asking at that round, which is both how
/// a test skips the ladder and the only cancel this pass has.
fn re_ask_with(
    first: Walk,
    mut wait: impl FnMut(Duration) -> bool,
    mut ask: impl FnMut(&[(String, String)]) -> Walk,
) -> (BackfillOutcome, Option<Stopped>, Vec<(String, String)>) {
    let Walk {
        mut outcome,
        stopped,
        mut refused,
        unasked,
    } = first;

    if stopped.is_some() {
        return (outcome, stopped, refused);
    }

    let mut stopped = None;
    for delay in backfill_retry_delays() {
        if refused.is_empty() {
            break;
        }
        log::info!(
            "[Elevation] re-asking {} refused tracks in {:?}",
            refused.len(),
            delay
        );
        if !wait(delay) {
            break;
        }

        let round = ask(&refused);
        outcome.elevated += round.outcome.elevated;
        outcome.unavailable += round.outcome.unavailable;
        outcome.failed += round.outcome.failed;
        // A round that stopped part way never asked the rest, and they were
        // refused once already, so they stay owed rather than disappearing.
        refused = round.refused;
        refused.extend(round.unasked);
        if round.stopped.is_some() {
            stopped = round.stopped;
            break;
        }
    }

    refused.extend(unasked);
    (outcome, stopped, refused)
}

/// One walk of a list of tracks, and what it left owing.
struct Walk {
    outcome: BackfillOutcome,
    /// Why the walk ended before its list did, if it did.
    stopped: Option<Stopped>,
    /// Asked, and the connection refused. Worth asking again.
    refused: Vec<(String, String)>,
    /// Never asked, because the walk stopped first.
    unasked: Vec<(String, String)>,
}

impl Walk {
    /// This walk reached the end of its list, and `next` is the walk of the
    /// list behind it.
    fn then(mut self, next: Walk) -> Walk {
        self.outcome.queued += next.outcome.queued;
        self.outcome.elevated += next.outcome.elevated;
        self.outcome.unavailable += next.outcome.unavailable;
        self.outcome.withheld += next.outcome.withheld;
        self.outcome.failed += next.outcome.failed;
        self.refused.extend(next.refused);
        Walk {
            outcome: self.outcome,
            stopped: next.stopped,
            refused: self.refused,
            unasked: next.unasked,
        }
    }
}

/// The pass's walk. When the detector cutover is owed it is two walks, the
/// newest slice first, with the cutover handed over between them once the
/// slice is decided, so the athlete's recent sections do not wait for the
/// rest of the library. Returns whether that hand-over started a cut.
///
/// A slice that is the whole queue is not split: the pass's own terminal cut
/// is that cut. A slice already decided leaves the first walk empty, and the
/// cutover starts before a single request.
fn drain_staged(install: u64, session: &LiveSource, queue: &[(String, String)]) -> (Walk, bool) {
    let slice = read_for(install, |conn| {
        crate::persistence::cutover::pooled::cutover_is_owed(conn)
            .then(|| pooled_cutover_slice(conn).ok())
            .flatten()
    })
    .flatten();
    let Some(slice) = slice else {
        return (drain_queue(install, session, queue, true), false);
    };
    crate::persistence::cutover::mark_upgrade_day();
    let slice: std::collections::HashSet<String> = slice.into_iter().map(|(id, _)| id).collect();
    let (head, tail) = split_at_slice(queue, &slice);
    if tail.is_empty() {
        return (drain_queue(install, session, queue, true), false);
    }
    let mut walk = drain_queue(install, session, &head, true);
    if walk.stopped.is_some() {
        walk.unasked.extend(tail);
        return (walk, false);
    }
    let cut = cut_on_slice(install);
    if cut {
        BACKFILL.detects.fetch_add(1, Ordering::Relaxed);
    }
    (walk.then(drain_queue(install, session, &tail, true)), cut)
}

/// Walk a list of tracks in batches, fetching and storing what it can.
///
/// `count_progress` is false for a retry round, which also counts no failed ask
/// against a track's limit, so one pass costs a track one ask however many
/// rounds re-ask it: those tracks are already in
/// the completed count from the first walk, and counting them again pushes the
/// progress line past its own total.
fn drain_queue(
    install: u64,
    session: &LiveSource,
    queue: &[(String, String)],
    count_progress: bool,
) -> Walk {
    // Resolved once for the walk, so the dispatch loop never waits on the
    // engine lock.
    let keys: Vec<String> = queue.iter().map(|(id, _)| id.clone()).collect();
    let upstream = with_persistent_engine_for(install, |engine| engine.intervals_ids(&keys))
        .unwrap_or_default();
    drain_queue_asking(
        install,
        queue,
        count_progress,
        || crate::objects::sync::still_signed_in(session.account()),
        |ids| wide_asks(install, ids),
        |ids, ask| crate::runtime::block_on(fetch_batch(session, ids, ask, &upstream)),
    )
}

/// Which of `ids` to ask for the whole series set rather than elevation
/// alone: the tracks the stream pass owes, which already puts them inside the
/// retention window, and none at all unless the athlete's answers allow the
/// series download. Read before every batch, so a yes given while the pass
/// runs reaches the tracks it has not asked yet.
///
/// An unreadable answer is read as no. The elevation ask is the one this pass
/// owes, and a series download the athlete never allowed is not one to make
/// on a guess.
fn wide_asks(install: u64, ids: &[String]) -> std::collections::HashSet<String> {
    use crate::net::stream_backfill::{
        STREAM_ATTEMPT_LIMIT, SeriesPermission, current_series_permission,
    };
    // A read, so it goes through the pool. The library it reads is the one
    // installed now, and a walk whose library was replaced stops at the next
    // batch boundary before anything it asks for is stored.
    if engine_install() != install {
        return std::collections::HashSet::new();
    }
    crate::objects::error::with_reader(|conn| {
        if current_series_permission(conn)? != SeriesPermission::Granted {
            return Ok(std::collections::HashSet::new());
        }
        crate::persistence::streams::pooled::owed_among(conn, ids, STREAM_ATTEMPT_LIMIT)
    })
    .ok()
    .and_then(|owed: SqlResult<_>| owed.ok())
    .unwrap_or_default()
}

/// The walk itself, with the fetch handed in.
///
/// Split from [`drain_queue`] so the stop conditions can be exercised without
/// a transport: everything that ends a walk early is decided here.
#[cfg(test)]
fn drain_queue_with(
    install: u64,
    queue: &[(String, String)],
    count_progress: bool,
    fetch: impl FnMut(&[String], Ask) -> Vec<(String, Fetched)>,
) -> Walk {
    drain_queue_with_auth(install, queue, count_progress, || true, fetch)
}

#[cfg(test)]
fn drain_queue_with_auth(
    install: u64,
    queue: &[(String, String)],
    count_progress: bool,
    still_signed_in: impl FnMut() -> bool,
    fetch: impl FnMut(&[String], Ask) -> Vec<(String, Fetched)>,
) -> Walk {
    drain_queue_asking(
        install,
        queue,
        count_progress,
        still_signed_in,
        |_| std::collections::HashSet::new(),
        fetch,
    )
}

/// The walk, with which tracks to ask wide handed in beside the fetch.
fn drain_queue_asking(
    install: u64,
    queue: &[(String, String)],
    count_progress: bool,
    mut still_signed_in: impl FnMut() -> bool,
    mut wide: impl FnMut(&[String]) -> std::collections::HashSet<String>,
    mut fetch: impl FnMut(&[String], Ask) -> Vec<(String, Fetched)>,
) -> Walk {
    let mut outcome = BackfillOutcome {
        queued: queue.len() as u32,
        ..BackfillOutcome::default()
    };
    let mut refused: Vec<(String, String)> = Vec::new();

    let mut consecutive_failures = 0usize;

    for (chunk, batch) in queue.chunks(BATCH).enumerate() {
        // Before the checks below, so a pass that waited behind the athlete
        // re-reads every reason to stop once it wakes. The first batch has
        // nothing before it to wait behind.
        if chunk > 0 {
            crate::net::pacing::pause();
        }
        if engine_install() != install {
            return Walk {
                outcome,
                stopped: Some(Stopped::Superseded),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }
        if !still_signed_in() {
            return Walk {
                outcome,
                stopped: Some(Stopped::SignedOut),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }
        // Read before every batch, not only before the walk: a pass that
        // loses the network half way through would otherwise spend the rest
        // of its queue discovering that one request at a time. Advisory, so
        // an unset or stale state falls through and the walk carries on.
        if crate::net::connectivity::is_offline() {
            return Walk {
                outcome,
                stopped: Some(Stopped::Offline),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }
        if elevation_backfill_paused() {
            return Walk {
                outcome,
                stopped: Some(Stopped::Paused),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }
        if detection_switched_off() {
            return Walk {
                outcome,
                stopped: Some(Stopped::SwitchedOff),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }

        let ids: Vec<String> = batch.iter().map(|(id, _)| id.clone()).collect();
        let asked_wide = wide(&ids);
        let (wide_ids, narrow_ids): (Vec<String>, Vec<String>) =
            ids.into_iter().partition(|id| asked_wide.contains(id));
        let mut fetched = Vec::with_capacity(batch.len());
        if !narrow_ids.is_empty() {
            fetched.extend(fetch(&narrow_ids, Ask::Elevation));
        }
        if !wide_ids.is_empty() {
            fetched.extend(fetch(&wide_ids, Ask::Wide));
        }

        // A rejected credential rejects every remaining request too. Spending
        // the rest of the library on 401s helps nobody, so the pass stops and
        // the untouched rows wait for the next one.
        if fetched
            .iter()
            .any(|(_, f)| matches!(f, Fetched::Failed(NetError::Unauthorized)))
        {
            return Walk {
                outcome,
                stopped: Some(Stopped::Unauthorized),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }

        let sports: std::collections::HashMap<&str, &str> = batch
            .iter()
            .map(|(id, sport)| (id.as_str(), sport.as_str()))
            .collect();

        let mut plan = Plan::default();
        let mut batch_answered = false;
        for (id, result) in fetched {
            let ask = if asked_wide.contains(&id) {
                Ask::Wide
            } else {
                Ask::Elevation
            };
            if plan.sort(id, result, ask, &sports, &mut outcome) {
                consecutive_failures = 0;
                batch_answered = true;
            } else {
                consecutive_failures += 1;
            }
        }

        // A sample count that no longer matches the stored track means
        // intervals.icu re-processed the activity, so its coordinates really
        // did move and the catalogue has to be re-derived from what it holds
        // now. That, and an unreadable answer, are the only reasons a whole
        // track is ever downloaded again.
        let (spliced, mut moved, wide) = splice_batch(install, &plan.splice, &plan.wide, &sports);
        outcome.elevated += spliced + wide.elevated;
        outcome.unavailable += wide.unavailable;
        moved.append(&mut plan.whole);
        if !moved.is_empty() {
            log::info!(
                "[Elevation] {} tracks need the whole series, asking again",
                moved.len()
            );
            let whole = fetch(&moved, Ask::Track);
            // The same credential rejection as the first ask: none of these
            // tracks was answered about, so none is settled.
            if whole
                .iter()
                .any(|(_, f)| matches!(f, Fetched::Failed(NetError::Unauthorized)))
            {
                refused.append(&mut plan.refused);
                outcome.elevated += store_batch(
                    install,
                    &plan.store,
                    &plan.states,
                    &plan.sources,
                    &plan.clocks,
                ) as u32;
                let owed: std::collections::HashSet<&str> =
                    moved.iter().map(String::as_str).collect();
                let mut unasked: Vec<(String, String)> = batch
                    .iter()
                    .filter(|(id, _)| owed.contains(id.as_str()))
                    .cloned()
                    .collect();
                unasked.extend_from_slice(&queue[chunk * BATCH + batch.len()..]);
                return Walk {
                    outcome,
                    stopped: Some(Stopped::Unauthorized),
                    refused,
                    unasked,
                };
            }
            for (id, result) in whole {
                if plan.sort(id, result, Ask::Track, &sports, &mut outcome) {
                    batch_answered = true;
                }
            }
        }
        if count_progress && (batch_answered || crate::net::connectivity::has_link_proof()) {
            count_failures_beside_answers(install, &mut plan.refused);
        }
        refused.append(&mut plan.refused);

        outcome.elevated += store_batch(
            install,
            &plan.store,
            &plan.states,
            &plan.sources,
            &plan.clocks,
        ) as u32;
        if count_progress {
            BACKFILL.completed.fetch_add(
                (batch.len() - plan.deferred.len()) as u32,
                Ordering::Relaxed,
            );
        }

        // A refusal speaks for the rest of the queue. What this batch was
        // answered is stored above; the refused tracks and every one behind
        // them stay owed, unasked, until the refusal lifts.
        if !plan.deferred.is_empty() {
            let mut unasked = std::mem::take(&mut plan.deferred);
            unasked.extend_from_slice(&queue[chunk * BATCH + batch.len()..]);
            return Walk {
                outcome,
                stopped: Some(Stopped::Refused {
                    until: plan.refused_until,
                }),
                refused,
                unasked,
            };
        }

        if consecutive_failures >= MAX_CONSECUTIVE_FAILURES {
            return Walk {
                outcome,
                stopped: Some(Stopped::NothingToWorkWith),
                refused,
                unasked: queue[chunk * BATCH + batch.len()..].to_vec(),
            };
        }
    }

    Walk {
        outcome,
        stopped: None,
        refused,
        unasked: Vec::new(),
    }
}

/// Count one ask against each track a batch failed with a 5xx, timeout or
/// transport error, and drop the ones that retire from the list to ask again.
///
/// Called only when the link demonstrably works, so the failure is about the
/// track: the batch was answered for at least one other track, or a response
/// to a request outside this pass arrived recently
/// ([`crate::net::connectivity::has_link_proof`]). A batch where nothing is
/// answered and no such response is known is indistinguishable from the
/// connection being down, and counts nothing.
fn count_failures_beside_answers(install: u64, refused: &mut Vec<(String, String)>) {
    if refused.is_empty() {
        return;
    }
    let ids: Vec<String> = refused.iter().map(|(id, _)| id.clone()).collect();
    let retired = with_persistent_engine_for(install, |engine| {
        match engine.record_elevation_attempts(&ids, ELEVATION_ATTEMPT_LIMIT) {
            Ok(_) => ids
                .iter()
                .filter(|id| {
                    engine.elevation_state_of_track(id)
                        != Some(crate::persistence::ELEVATION_STATE_UNKNOWN)
                })
                .cloned()
                .collect::<std::collections::HashSet<String>>(),
            Err(e) => {
                log::warn!("[Elevation] failed asks not counted: {}", e);
                std::collections::HashSet::new()
            }
        }
    })
    .unwrap_or_default();
    refused.retain(|(id, _)| !retired.contains(id));
}

/// Count one ask against tracks whose answer arrived and could not be stored.
///
/// The connection is not in question, so no proof of it is needed; a store
/// that fails on every pass retires the track at the limit like any other
/// ask that never settles it.
///
/// A full disk is not the track's fault and freeing space clears it, so it is
/// left uncounted, as a request the network refused is.
fn count_local_failure(engine: &PersistentEngine, ids: &[String], cause: &rusqlite::Error) {
    if !counts_against_track(cause) {
        return;
    }
    if let Err(e) = engine.record_elevation_attempts(ids, ELEVATION_ATTEMPT_LIMIT) {
        log::warn!("[Elevation] failed store not counted: {}", e);
    }
}

/// Whether a failed store is held against the track it failed on.
fn counts_against_track(cause: &rusqlite::Error) -> bool {
    !crate::persistence::is_disk_full(cause)
}

/// What one batch decided to do, before the engine is touched.
#[derive(Default)]
struct Plan {
    /// Altitude series to splice onto tracks already stored.
    splice: Vec<(String, Vec<f64>, ElevationSeries)>,
    /// Whole tracks to re-ingest, from the whole-track ask.
    store: Vec<(String, Vec<GpsPoint>, String)>,
    /// The series each of `store` carries, recorded once its points land.
    sources: Vec<(String, u8)>,
    /// The clock each of `store` carried, stored once its points land.
    clocks: Vec<(String, Vec<u32>)>,
    /// Answers to the whole series set, each stored with everything it
    /// carries.
    wide: Vec<(String, WideAnswer)>,
    /// Activities the elevation ask could not settle, which the whole track
    /// can.
    whole: Vec<String>,
    /// Provenance for activities whose points are not being written.
    states: Vec<(String, u8)>,
    /// Asked, and the connection refused. Worth asking again.
    refused: Vec<(String, String)>,
    /// Asked, and intervals.icu or the request budget refused. Owed, never
    /// counted, and the walk stops once the batch is stored.
    deferred: Vec<(String, String)>,
    /// The latest time a deferral in this batch named, if any did.
    refused_until: Option<chrono::DateTime<chrono::Utc>>,
}

impl Plan {
    /// Sort one activity's answer into what the store step will do with it.
    /// Returns whether the answer proves the connection is working, which is
    /// what resets the consecutive-failure count.
    fn sort(
        &mut self,
        id: String,
        result: Fetched,
        ask: Ask,
        sports: &std::collections::HashMap<&str, &str>,
        outcome: &mut BackfillOutcome,
    ) -> bool {
        let sport = |id: &str| crate::sport::sport_or_unknown(sports.get(id).copied()).to_string();
        match result {
            Fetched::Altitudes(altitudes, series) => {
                self.splice.push((id, altitudes, series));
                true
            }
            Fetched::Elevated(points, series, times) => {
                let sport = sport(&id);
                self.sources
                    .push((id.clone(), elevation_source_of(&points, series)));
                if !times.is_empty() {
                    self.clocks.push((id.clone(), times));
                }
                self.store.push((id, points, sport));
                true
            }
            Fetched::Wide(answer) => {
                self.wide.push((id, answer));
                true
            }
            Fetched::NoAltitude => {
                self.states.push((id, ELEVATION_STATE_UNAVAILABLE));
                outcome.unavailable += 1;
                true
            }
            Fetched::Empty if ask == Ask::Elevation => {
                // Nothing came back for an ask that left the coordinates out.
                // The whole track tells an activity upstream has no altitude
                // for from one it has nothing for at all.
                self.whole.push(id);
                true
            }
            Fetched::Empty => {
                // The coordinates were asked for and none came back: upstream
                // replied and has nothing for this activity, so it leaves the
                // queue now rather than holding the cutover across passes.
                log::info!("[Elevation] {} answered empty, recorded unavailable", id);
                self.states.push((id, ELEVATION_STATE_UNAVAILABLE));
                outcome.unavailable += 1;
                true
            }
            // A refusal says nothing about the track or the connection. It
            // is owed, and the walk stops after this batch.
            Fetched::Failed(e) if e.is_refusal() => {
                if let NetError::Deferred { until } = e {
                    self.refused_until = Some(self.refused_until.map_or(until, |u| u.max(until)));
                }
                let sport = sport(&id);
                self.deferred.push((id, sport));
                true
            }
            // A 403 is what a block on the data looks like, and says nothing
            // about the ground, so it is not a final "no elevation".
            Fetched::Failed(NetError::Http { status: 403, .. }) => {
                log::info!("[Elevation] {} withheld by upstream (403)", id);
                self.states.push((id, ELEVATION_STATE_WITHHELD));
                outcome.withheld += 1;
                true
            }
            Fetched::Failed(e) => {
                BACKFILL.failed.fetch_add(1, Ordering::Relaxed);
                if e.is_connectivity() {
                    log::warn!("[Elevation] {} refused, worth asking again: {}", id, e);
                    let sport = sport(&id);
                    self.refused.push((id, sport));
                    false
                } else {
                    log::info!("[Elevation] {} answered, recorded unavailable: {}", id, e);
                    self.states.push((id, ELEVATION_STATE_UNAVAILABLE));
                    outcome.unavailable += 1;
                    true
                }
            }
        }
    }
}

/// Splice each fetched altitude series onto the track already stored, and
/// store each answer to the whole series set with everything it carries, in
/// one take of the engine.
///
/// Returns how many altitude series landed, the ids whose stored sample count
/// no longer matches upstream, which are the only ones that need the whole
/// track, and what the whole-set answers came to. The splice sets provenance
/// in the same statement, so nothing here goes through
/// `record_elevation_state`.
fn splice_batch(
    install: u64,
    splice: &[(String, Vec<f64>, ElevationSeries)],
    wide: &[(String, WideAnswer)],
    sports: &std::collections::HashMap<&str, &str>,
) -> (u32, Vec<String>, WideStored) {
    if splice.is_empty() && wide.is_empty() {
        return (0, Vec::new(), WideStored::default());
    }
    let (spliced, moved, stored) = with_persistent_engine_for(install, |engine| {
        let mut spliced = 0;
        let mut spliced_ids = Vec::new();
        let mut moved = Vec::new();
        for (id, altitudes, series) in splice {
            match engine.splice_track_elevation(id, altitudes, *series) {
                Ok(true) => {
                    spliced += 1;
                    spliced_ids.push(id.clone());
                }
                Ok(false) => moved.push(id.clone()),
                Err(e) => {
                    log::warn!("[Elevation] splice of {} failed: {}", id, e);
                    count_local_failure(engine, std::slice::from_ref(id), &e);
                }
            }
        }
        let mut stored = store_wide_answers(engine, wide, sports);
        stored.mutated.extend(spliced_ids);
        (spliced, moved, stored)
    })
    .unwrap_or_default();
    // Outside the closure, so the reader this wakes is not woken into the
    // engine lock this thread still holds. An in-place splice replaces the
    // points a preview line was drawn from, so it is announced like a re-ingest.
    announce(stored.mutated.clone(), stored.clocked.clone());
    (spliced, moved, stored)
}

/// Re-ingest the elevated tracks and stamp provenance for the whole batch:
/// `states` for every track, `sources` and `clocks` for the tracks
/// re-ingested. Returns how many tracks landed with elevation.
fn store_batch(
    install: u64,
    to_store: &[(String, Vec<GpsPoint>, String)],
    states: &[(String, u8)],
    sources: &[(String, u8)],
    clocks: &[(String, Vec<u32>)],
) -> usize {
    let (stored, mutated, clocked) = with_persistent_engine_for(install, |engine| {
        // The re-ingest upserts the activity row in place, so its date, name
        // and distance survive, and the section_activities links keyed on the
        // id are never cascade-deleted.
        let mut stored = 0;
        let mut mutated = Vec::new();
        let mut clocked = Vec::new();
        let mut all_states = states.to_vec();
        if !to_store.is_empty() {
            drop_series_of_moved_tracks(engine, to_store);
            match engine.add_activities_batch(to_store.to_vec()) {
                Ok(ids) => {
                    stored = to_store.len();
                    mutated = ids;
                    // Provenance follows the points the engine kept, so a track
                    // left flat by an unusable series reads as unavailable.
                    all_states.extend(to_store.iter().map(|(id, points, _)| {
                        (
                            id.clone(),
                            crate::net::tracks::run::elevation_state_of(points),
                        )
                    }));
                    // The re-ingest reset the series to unknown.
                    if let Err(e) = engine.record_elevation_source(sources) {
                        log::warn!("[Elevation] series not recorded: {}", e);
                    }
                    for (id, times) in clocks {
                        match engine.store_track_series(id, &[], Some(times)) {
                            Ok(true) => clocked.push(id.clone()),
                            Ok(false) => {}
                            Err(e) => log::warn!("[Elevation] clock of {} not stored: {}", id, e),
                        }
                    }
                    if !clocked.is_empty() {
                        engine.backfill_section_performance_cache();
                    }
                }
                Err(e) => {
                    log::warn!("[Elevation] batch store failed: {}", e);
                    let ids: Vec<String> = to_store.iter().map(|(id, _, _)| id.clone()).collect();
                    count_local_failure(engine, &ids, &e);
                }
            }
        }

        if let Err(e) = engine.record_elevation_state(&all_states) {
            log::warn!("[Elevation] provenance not recorded: {}", e);
        }
        (stored, mutated, clocked)
    })
    .unwrap_or_default();

    // Outside the closure, so the reader this wakes is not woken into the
    // engine lock this thread still holds. A splice replaces a stored track,
    // so every preview line drawn from one is stale until its reader is told.
    announce(mutated, clocked);
    stored
}

/// Drop the stored series of every track about to be replaced by one of
/// another length. They address the points the track is losing, and nothing
/// else would ever take them out: the stream pass lists only an activity with
/// no series at all.
fn drop_series_of_moved_tracks(
    engine: &PersistentEngine,
    to_store: &[(String, Vec<GpsPoint>, String)],
) {
    let ids: Vec<String> = to_store.iter().map(|(id, _, _)| id.clone()).collect();
    let held = engine.track_point_counts(&ids);
    for (id, points, _) in to_store {
        if held.get(id).is_some_and(|&n| n != points.len())
            && let Err(e) = engine.drop_activity_streams(id)
        {
            log::warn!("[Elevation] series of moved {} not dropped: {}", id, e);
        }
    }
}

/// Tell readers what a store step changed, once the engine lock is let go.
fn announce(mutated: Vec<String>, clocked: Vec<String>) {
    if !mutated.is_empty() {
        crate::objects::observer::notify(Announcement::GpsTracksMutated(mutated));
    }
    if !clocked.is_empty() {
        crate::objects::observer::notify(Announcement::TimeStreamsStored(clocked));
    }
}

/// What storing a batch's answers to the whole series set came to.
#[derive(Debug, Default)]
struct WideStored {
    /// Tracks elevated.
    elevated: u32,
    /// Tracks upstream has no altitude for.
    unavailable: u32,
    /// Tracks replaced with another, to announce.
    mutated: Vec<String>,
    /// Tracks whose clock landed, to announce.
    clocked: Vec<String>,
}

/// Store each answer to the whole series set with everything it carries,
/// inside the caller's take of the engine.
///
/// Each track's writes end with the one that takes it out of this queue, so
/// an interrupted store leaves the track owed and the next pass asks again,
/// rather than leaving elevation that arrived without its series:
///
/// - A track of the stored length takes the elevation, the series and the
///   clock in one transaction.
/// - A track of another length is upstream having re-processed the activity.
///   Its old series are dropped, the track is replaced, the new series and
///   clock land in its index space, and the provenance is recorded last,
///   since the replace leaves it unknown.
/// - A track upstream has no altitude for keeps its points, takes the series
///   when they address them, and is then recorded as unavailable.
///
/// An answer that carried no series the store keeps settles the stream pass's
/// ask for that activity, which would get the same answer.
fn store_wide_answers(
    engine: &mut PersistentEngine,
    answers: &[(String, WideAnswer)],
    sports: &std::collections::HashMap<&str, &str>,
) -> WideStored {
    use crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT;
    use crate::persistence::ELEVATION_STATE_UNAVAILABLE;
    let mut elevated = 0;
    let mut unavailable = 0;
    let mut mutated = Vec::new();
    let mut clocked = Vec::new();
    {
        for (id, answer) in answers {
            let stored = (|| -> SqlResult<(bool, bool)> {
                let settle = |engine: &PersistentEngine| {
                    if answer.streams.is_empty() {
                        engine.settle_stream_backfill(id, STREAM_ATTEMPT_LIMIT)
                    } else {
                        Ok(())
                    }
                };
                if answer.has_altitude() {
                    if let Some(clock) = engine.splice_track_elevation_with_series(
                        id,
                        &answer.altitude,
                        answer.series,
                        &answer.streams,
                        answer.clock.to_store(),
                    )? {
                        settle(engine)?;
                        mutated.push(id.clone());
                        return Ok((true, clock));
                    }
                    if answer.latlng.len() >= 2 {
                        let points = answer.points();
                        let state = crate::net::tracks::run::elevation_state_of(&points);
                        let source = elevation_source_of(&points, answer.series);
                        let sport =
                            crate::sport::sport_or_unknown(sports.get(id.as_str()).copied());
                        engine.drop_activity_streams(id)?;
                        mutated.extend(engine.add_activities_batch(vec![(
                            id.clone(),
                            points,
                            sport.to_string(),
                        )])?);
                        let clock = engine.store_track_series(
                            id,
                            &answer.streams,
                            answer.clock.to_store(),
                        )?;
                        settle(engine)?;
                        engine.record_elevation_source(&[(id.clone(), source)])?;
                        engine.record_elevation_state(&[(id.clone(), state)])?;
                        return Ok((true, clock));
                    }
                }
                let held = engine.track_point_counts(std::slice::from_ref(id));
                let clock = if held.get(id) == Some(&answer.latlng.len()) {
                    let clock =
                        engine.store_track_series(id, &answer.streams, answer.clock.to_store())?;
                    settle(engine)?;
                    clock
                } else {
                    // The series address a track this device does not hold,
                    // which is the stream pass's own reason to count an ask.
                    engine.record_stream_backfill_attempt(id)?;
                    false
                };
                engine.record_elevation_state(&[(id.clone(), ELEVATION_STATE_UNAVAILABLE)])?;
                Ok((false, clock))
            })();
            match stored {
                Ok((true, clock)) => {
                    elevated += 1;
                    if clock {
                        clocked.push(id.clone());
                    }
                }
                Ok((false, clock)) => {
                    unavailable += 1;
                    if clock {
                        clocked.push(id.clone());
                    }
                }
                Err(e) => {
                    log::warn!("[Elevation] store of {} failed, left owed: {}", id, e);
                    count_local_failure(engine, std::slice::from_ref(id), &e);
                }
            }
        }
    }
    if !clocked.is_empty() {
        engine.backfill_section_performance_cache();
    }
    WideStored {
        elevated,
        unavailable,
        mutated,
        clocked,
    }
}

// ============================================================================
// The series a fetched track carries
// ============================================================================

/// What one walk of [`PersistentEngine::tracks_owed_elevation_source`] did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SourceWalk {
    /// Tracks whose points carry the series upstream answered with, now
    /// recorded as that series.
    pub recorded: u32,
    /// Tracks whose points carry something else, handed back to the elevation
    /// queue.
    pub handed_back: u32,
    /// Tracks upstream answered about with nothing to compare, counted against
    /// them.
    pub unanswered: u32,
    /// Whether the walk ended before its list did.
    pub stopped: bool,
    /// Whether the walk ended on a rejected credential, as opposed to an
    /// offline, paused or signed-out stop.
    pub unauthorized: bool,
}

/// Settle the series of every fetched track the engine does not know it for.
///
/// One elevation-only read per track, the cheap ask the backfill makes. A
/// track handed back is owed elevation again, so the ladder that drains that
/// queue is armed for it.
fn resolve_sources(install: u64, session: &LiveSource) -> SourceWalk {
    let (queue, upstream) = match with_persistent_engine_for(install, |engine| {
        let queue = engine.tracks_owed_elevation_source()?;
        let upstream = engine.intervals_ids(&queue);
        Ok::<_, rusqlite::Error>((queue, upstream))
    }) {
        Some(Ok(found)) => found,
        Some(Err(e)) => {
            log::warn!("[Elevation] series queue unreadable: {}", e);
            return SourceWalk::default();
        }
        None => return SourceWalk::default(),
    };
    if queue.is_empty() {
        return SourceWalk::default();
    }
    log::info!("[Elevation] settling the series of {} tracks", queue.len());
    let walk = resolve_sources_with(
        install,
        &queue,
        || crate::objects::sync::still_signed_in(session.account()),
        |ids| crate::runtime::block_on(fetch_batch(session, ids, Ask::Elevation, &upstream)),
    );
    log::info!(
        "[Elevation] series settled: {} recorded, {} handed back, {} unanswered{}",
        walk.recorded,
        walk.handed_back,
        walk.unanswered,
        if walk.stopped { ", stopped early" } else { "" }
    );
    if walk.handed_back > 0 {
        arm_resume_ladder(None);
    }
    if walk.unauthorized {
        // Nothing else asks upstream between syncs, so a credential rejected
        // here is reported the way the drain reports one.
        crate::runtime::block_on(crate::objects::park_auth_expired(session));
    }
    walk
}

/// The walk, with the fetch handed in. Stops where the backfill's walk stops:
/// another library installed, a sign-out, the network gone, a pause, a
/// rejected credential, or a whole batch of the connection refusing.
fn resolve_sources_with(
    install: u64,
    queue: &[String],
    mut still_signed_in: impl FnMut() -> bool,
    mut fetch: impl FnMut(&[String]) -> Vec<(String, Fetched)>,
) -> SourceWalk {
    let mut walk = SourceWalk::default();
    let mut consecutive_failures = 0usize;
    for batch in queue.chunks(BATCH) {
        if engine_install() != install
            || !still_signed_in()
            || crate::net::connectivity::is_offline()
            || elevation_backfill_paused()
        {
            walk.stopped = true;
            return walk;
        }
        let fetched = fetch(batch);
        if fetched
            .iter()
            .any(|(_, f)| matches!(f, Fetched::Failed(NetError::Unauthorized)))
        {
            walk.stopped = true;
            walk.unauthorized = true;
            return walk;
        }

        let mut answered = Vec::new();
        let mut attempted = Vec::new();
        let mut refused = false;
        for (id, result) in fetched {
            match result {
                Fetched::Altitudes(altitudes, series) => {
                    consecutive_failures = 0;
                    answered.push((id, altitudes, series));
                }
                // Owed and never counted against the track, and the walk
                // stops once this batch is settled.
                Fetched::Failed(e) if e.is_refusal() => refused = true,
                Fetched::Failed(e) if e.is_connectivity() => {
                    consecutive_failures += 1;
                }
                // Upstream replied with nothing to compare the points with.
                _ => {
                    consecutive_failures = 0;
                    attempted.push(id);
                }
            }
        }

        with_persistent_engine_for(install, |engine| {
            for (id, altitudes, series) in &answered {
                match engine.settle_elevation_source(id, altitudes, *series) {
                    Ok(crate::persistence::SourceSettled::Recorded) => walk.recorded += 1,
                    Ok(crate::persistence::SourceSettled::HandedBack) => walk.handed_back += 1,
                    Ok(crate::persistence::SourceSettled::Missing) => {}
                    Err(e) => log::warn!("[Elevation] series of {} not settled: {}", id, e),
                }
            }
            if !attempted.is_empty() {
                match engine.record_elevation_attempts(&attempted, ELEVATION_ATTEMPT_LIMIT) {
                    Ok(_) => walk.unanswered += attempted.len() as u32,
                    Err(e) => log::warn!("[Elevation] series asks not counted: {}", e),
                }
            }
        });

        if refused || consecutive_failures >= MAX_CONSECUTIVE_FAILURES {
            walk.stopped = true;
            return walk;
        }
    }
    walk
}

/// Put a walk of the unknown series on a thread when nothing holds the slot.
///
/// For a launch whose elevation queue is empty: a pass that runs settles the
/// series itself once its queue is done, and the slot it holds refuses this.
fn start_source_pass() {
    let owed = crate::objects::error::with_reader(|conn| {
        conn.query_row(
            &format!("SELECT EXISTS ({})", ELEVATION_SOURCE_QUEUE_SQL),
            params![
                i64::from(crate::persistence::ELEVATION_STATE_FETCHED),
                i64::from(crate::persistence::ELEVATION_SOURCE_UNKNOWN),
                i64::from(ELEVATION_ATTEMPT_LIMIT)
            ],
            |row| row.get::<_, bool>(0),
        )
    });
    if !matches!(owed, Ok(Ok(true))) {
        return;
    }
    if elevation_backfill_paused() || crate::net::connectivity::is_offline() {
        return;
    }
    let Some(slot) = RunGuard::claim() else {
        return;
    };
    let Some(Ok(session)) = crate::objects::current_session() else {
        return;
    };
    let install = engine_install();
    crate::threads::spawn_background("veloq-elev", move || {
        let _slot = slot;
        resolve_sources(install, &session);
    });
}

/// The one cut a drained pass owes, handed to whoever owns it.
///
/// An upgrading install is owed the detector cutover. It starts once the
/// newest slice is decided, so a pass that walked a longer queue has usually
/// handed it over already, and what is left to cut here is the re-cut over the
/// library the rest of the queue has since elevated. A pass whose slice was
/// the whole queue, or that never saw the slice decided, is the only thing
/// left that can hand the migration over. It has to hand over rather than
/// re-cut: the cutover archives the flat-era catalogue, switches the config
/// and then runs the same cold detect, so a bare re-cut here is both a
/// duplicate pass and the thing that retires the migration before it has
/// run. It stamps `DETECTOR_METHOD` on the catalogue, and
/// `cutover_is_owed` reads false from that stamp forever after.
///
/// Run inline rather than spawned, so the suspension guard this is called
/// under covers the migration too. Spawning would release it between the two
/// and let an ordinary conditioning detect land a catalogue for the archive to
/// snapshot instead of the flat-era one.
fn terminal_cut(install: u64) -> bool {
    let owed =
        with_persistent_engine_for(install, |engine| engine.cutover_is_owed()).unwrap_or(false);
    if !owed {
        return start_final_detect(install);
    }
    hand_over_cutover()
}

/// The hand-over of a pass that finds the slice of the library decided, with
/// the rest of the queue still to walk. False when the cutover is not owed,
/// the slice is not decided yet, or the cutover did not run.
fn cut_on_slice(install: u64) -> bool {
    let ready = read_for(install, |conn| {
        crate::persistence::cutover::pooled::cutover_is_owed(conn)
            && cutover_ready(conn).unwrap_or(false)
    })
    .unwrap_or(false);
    ready && hand_over_cutover()
}

/// Run the cutover inline, under the suspension the caller holds.
fn hand_over_cutover() -> bool {
    match crate::persistence::cutover::run_cutover() {
        Ok(CutoverOutcome::Completed(_)) => true,
        // Owed a moment ago and not owed now, or a run already in flight:
        // either way something else is doing the cold detect this pass would
        // have started, so starting a second one duplicates it.
        Ok(CutoverOutcome::NotOwed) => false,
        // The athlete stopped it. The migration is still owed and the next
        // launch runs it again, so this pass starts nothing of its own: a
        // final detect here would rebuild the catalogue the cancel was asking
        // the app to stop rebuilding.
        Ok(CutoverOutcome::Cancelled) => false,
        // The switch went off under the pass. The migration stays owed for
        // the day it comes back on, and a plain re-cut is detection too.
        Ok(CutoverOutcome::SwitchedOff) => false,
        Err(e) => {
            log::warn!("[Elevation] cutover handover failed: {}", e);
            false
        }
    }
}

/// Start the single re-cut and drive it to a durable catalogue. Called with
/// the suspension guard still held, which is why it uses the unchecked engine
/// path: the guard blocks every other arm, so a slot this drains stays free.
///
/// Clearing the processed set is what makes it cold: it drops the evidence
/// cache, and with it the per-track lift candidates memoised on activity id
/// alone while the library was flat.
///
/// It also puts the identity registry back as the cutover left it. An ordinary
/// detect that ran while elevation was still landing folded partial-era ground
/// into the registry, so the cut would carry and freeze against ground a cold
/// cut never saw. What the registry held beyond that is kept as graves, so the
/// same ground returns under the id it had.
fn start_final_detect(install: u64) -> bool {
    // The unchecked path below passes the switch the ordinary arms read, so it
    // is read here: a library that wants no detection wants no re-cut.
    if detection_switched_off() {
        log::info!("[Elevation] re-cut skipped: Route Matching off");
        return false;
    }
    // A run that predates the backfill may still hold the detection slot.
    // Wait on the shared poll until its worker has applied and freed it. The
    // cold re-cut below then supersedes whatever it wrote. The suspension
    // refuses every new start, so once the slot empties it stays empty.
    match wait_on_slot(DRIVER_POLL, false) {
        SlotWait::Idle => {}
        other => {
            // Bounded, because a worker that hangs rather than panicking never
            // reports `Died`. The re-cut is skipped and the ladder asks again.
            log::warn!(
                "[Elevation] re-cut skipped: could not drain the slot: {:?}",
                other
            );
            return false;
        }
    }

    // Held across check, spawn and install. Releasing it to spawn lets a loser
    // start a second worker that rewrites `route_groups` on its own connection
    // beside the winner, with both track pools resident.
    let mut guard = SECTION_DETECTION_HANDLE.lock_recover();
    if guard.is_some() || crate::objects::detection::start_window_open() {
        // Something took the slot between the drain and here. The winning run
        // covers the same pool.
        return false;
    }

    let handle = with_persistent_engine_for(install, |engine| {
        engine.clear_processed_activity_ids();
        engine.section_identity_restore_for_final_cut();
        engine.detect_sections_background_unchecked_applying(
            crate::persistence::sections::detection::ApplyOn::Worker,
        )
    });

    let Some(handle) = handle else {
        return false;
    };

    let slot = handle.checkpoint_slot();
    crate::objects::detection::record_started_run(&slot);
    *guard = Some(handle);
    drop(guard);
    slot.mark_installed(install);

    crate::threads::spawn_named("veloq-elev", || {
        // Bounded like the drain above: this thread outlives the call, so a
        // run that hangs would otherwise leave it polling for the life of the
        // process.
        match wait_on_slot(DRIVER_POLL, true) {
            SlotWait::Applied => {
                log::info!("[Elevation] re-cut applied");
            }
            SlotWait::Idle | SlotWait::Died => {}
            other => log::warn!("[Elevation] re-cut not followed to its end: {:?}", other),
        }
    });
    true
}

/// Start a backfill on a detached thread using the process credential.
///
/// The verdict names the refusal, so a caller can tell an empty queue, which
/// is the job finished, from a device that is merely offline. It is safe to
/// fire at every launch.
pub fn start_elevation_backfill() -> FfiStartOutcome {
    let before = crate::objects::error::with_reader(pooled_elevation_backfill_remaining)
        .ok()
        .and_then(Result::ok);
    let outcome = start_pass();
    // A pass refused for want of a credential, or one that ends partial when
    // the connection goes away, needs the ladder. A switched-off library waits
    // for the setting write to arm a new one.
    if !detection_switched_off() {
        arm_resume_ladder(before);
    }
    outcome
}

/// What the engine starts on its own once it has a library and a credential.
///
/// Called where either arrives: the library opening, which a restore does
/// too, and the credential being handed over. The queue in `gps_tracks` is the
/// only record of what is owed, so a library that has been replaced is asked
/// about afresh with nothing to clear. The pass refuses while Route Matching
/// is off, and with no credential nothing is armed, since the credential's
/// arrival asks again. A queue that is empty hands over to the detector
/// cutover, which answers held while any of it remains and refuses while Route
/// Matching is off; the pass that drains the queue hands over itself. A pass
/// refused for any reason, offline or paused included, asks the cutover too,
/// which starts once its newest slice is decided. The
/// stored climb rows owed to a library that predates them start first, on a
/// thread of their own, and so do the load and zone times owed to the source
/// rows that have streams and no figures, and so do the curve figures owed to
/// the intervals.icu activities whose streams were stored before those were
/// kept, and so does the repair of stored tracks and series that failed their
/// check. The series of tracks fetched before
/// the engine recorded it is settled last, by the pass when one runs and on a
/// thread of its own when none does.
pub fn start_owed_work() -> FfiStartOutcome {
    // The climb rows read only what is stored, so they are owed whatever the
    // credential and Route Matching say.
    crate::persistence::climb_bests::start_backfill();
    crate::net::import::rebuild::start_backfill();
    crate::net::import::repair::start_pass();
    crate::persistence::fitness::ride_metrics::start_backfill();
    crate::persistence::fitness::curve_backfill::start_backfill();
    crate::persistence::new_ground::start_pass();
    let outcome = match with_persistent_engine(|engine| engine.detection_enabled()) {
        None => return FfiStartOutcome::NotReady,
        Some(false) => FfiStartOutcome::NotConfigured,
        Some(true) if crate::objects::current_session().is_none() => FfiStartOutcome::NotConfigured,
        Some(true) => start_elevation_backfill(),
    };
    // The cutover needs no network and answers for itself whether its slice is
    // decided, so a pass that was refused (offline, paused, busy) does not
    // hold it back. Only a started pass hands over on its own when it drains.
    if outcome != FfiStartOutcome::Started {
        crate::persistence::cutover::start_cutover();
    }
    // The open's load finds the regroup owed for any activity stored after the
    // last one, and only a sync tail would otherwise schedule it. A regroup
    // reads only stored tracks, so it is gated on Route Matching and not on
    // the credential. An owed or running cutover regroups in its own detect
    // and schedules what it leaves owed, so it is left the flag. Taken under
    // one hold and started after it, as the sync tail does.
    if let Some(scheduled) = with_persistent_engine(|engine| {
        (engine.detection_enabled()
            && !crate::persistence::cutover::pooled::cutover_holds_detection(&engine.db))
        .then(|| engine.schedule_regroup())
        .flatten()
    })
    .flatten()
    {
        scheduled.start();
    }
    // Which series a fetched track carries matters to the climb ranking
    // whether or not Route Matching is on, so this is not gated on it.
    start_source_pass();
    outcome
}

/// One attempt to put a pass on a thread, and why it was refused when it was.
fn start_pass() -> FfiStartOutcome {
    // A queue that cannot be read is not an empty one, but it is also not a
    // queue a run could work, so this declines and the next launch asks again.
    // The two are separate answers: an empty queue is the job finished and
    // stops the caller asking, an unreadable one is worth asking about again.
    // The count reads through the pool, so a launch sync holding the write
    // lock for a page does not hold the JS thread that asked.
    let remaining = crate::objects::error::with_reader(pooled_elevation_backfill_remaining);
    match remaining {
        Ok(Ok(n)) if n > 0 => {}
        Ok(Ok(_)) => return FfiStartOutcome::NotOwed,
        _ => {
            log::warn!("[Elevation] backfill deferred: queue unreadable");
            return FfiStartOutcome::NotReady;
        }
    }
    if detection_switched_off() {
        log::info!("[Elevation] backfill deferred: Route Matching off");
        return FfiStartOutcome::NotConfigured;
    }
    // The slot is claimed here, not on the thread, so a `Started` below means a
    // pass holds it: a second start in the same instant is refused rather
    // than spawning alongside, and anything waiting on the slot sees it
    // taken. A decline further down drops the guard and frees it again.
    let Some(slot) = RunGuard::claim() else {
        log::warn!("[Elevation] backfill deferred: a pass already holds the slot");
        return FfiStartOutcome::Busy;
    };
    if let Some(hold) = crate::net::resume::downloads_hold() {
        log::info!(
            "[Elevation] backfill deferred: held until {} ({:?})",
            hold.until,
            hold.cause
        );
        return FfiStartOutcome::Held;
    }
    if elevation_backfill_paused() {
        log::warn!("[Elevation] backfill deferred: paused");
        // A pause that arrived while this start held the slot saw a run in
        // flight and left the phase to it, so it is set here.
        set_phase(BACKFILL_PHASE_PAUSED);
        return FfiStartOutcome::Held;
    }
    // The state TypeScript pushes is advisory, so this only declines on a
    // fresh offline. Unset or stale falls through and the pass runs, which is
    // exactly what happened before there was a state to read.
    if crate::net::connectivity::is_offline() {
        log::warn!("[Elevation] backfill deferred: offline");
        return FfiStartOutcome::Offline;
    }
    let Some(Ok(session)) = crate::objects::current_session() else {
        log::warn!("[Elevation] backfill deferred: no credential yet");
        return FfiStartOutcome::NotConfigured;
    };

    // Which library this pass belongs to, read here rather than on the
    // worker: a restore installing another database mid-splice would otherwise
    // take elevation computed from the old library's tracks.
    let install = engine_install();
    crate::threads::spawn_background("veloq-elev", move || {
        run_in_slot(slot, install, &session);
    });
    FfiStartOutcome::Started
}

#[cfg(test)]
mod tests {
    /// Scenario: the device is out of space when a track's answer is stored.
    /// Expected behaviour: the failure is not held against the track; any
    /// other store failure still is.
    #[test]
    fn a_full_disk_is_not_held_against_the_track() {
        let full = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
            None,
        );
        let corrupt = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
            None,
        );
        assert!(!counts_against_track(&full));
        assert!(counts_against_track(&corrupt));
    }

    use super::*;
    use crate::persistence::sections::conditioning::detection_suspended;
    use crate::persistence::sections::detection_workers_started;
    use crate::poison::Recover;
    use crate::test_globals::{
        clear_detection_handle, drain_backfill, drain_detection, init_global_engine, race,
        seeded_global_engine, serial_global_state,
    };
    use tempfile::TempDir;

    /// A restore lands while a pass is splicing. The batch finishes and writes
    /// elevation computed from the old library's tracks into the restored
    /// database, which is the item's failing case with this worker in it.
    #[test]
    fn a_splice_from_the_library_before_a_restore_writes_nothing() {
        let _serial = serial_global_state();
        let _first = init_global_engine("elevation_splice_first.db");
        let started_against = engine_install();

        let _second = init_global_engine("elevation_splice_second.db");
        assert_ne!(engine_install(), started_against);

        let (spliced, moved, _) = splice_batch(
            started_against,
            &[(
                "a1".to_string(),
                vec![100.0, 101.0],
                ElevationSeries::Corrected,
            )],
            &[],
            &Default::default(),
        );

        assert_eq!(spliced, 0, "the splice is lost, not applied");
        assert!(moved.is_empty(), "nothing is reported as moved either");
    }

    /// Scenario: a series of the stored length splices onto the points in
    /// place, which re-ingests nothing.
    ///
    /// Expected behaviour: the track is still announced as mutated, because a
    /// card drawn from its preview line holds the flat fallback until told.
    #[test]
    fn a_same_length_splice_announces_the_track() {
        use crate::objects::observer::{recorder::Recorder, set_observer};
        let _serial = serial_global_state();
        let _dir = seeded_global_engine();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        let (spliced, _, _) = splice_batch(
            engine_install(),
            &[(
                "a0".to_string(),
                vec![100.0, 101.0, 102.0, 103.0, 104.0, 105.0, 106.0, 107.0],
                ElevationSeries::Corrected,
            )],
            &[],
            &Default::default(),
        );
        let events = recorder.events();
        set_observer(None);

        assert_eq!(spliced, 1);
        assert!(
            events.contains(&"gps_tracks_mutated:a0".to_string()),
            "a spliced track must be announced: {events:?}"
        );
    }

    /// Scenario: the whole-series answer carries the stored length, so the
    /// track takes its elevation in place.
    ///
    /// Expected behaviour: it is announced like any other replaced track.
    #[test]
    fn a_same_length_wide_answer_announces_the_track() {
        use crate::objects::observer::{recorder::Recorder, set_observer};
        let _serial = serial_global_state();
        let _dir = seeded_global_engine();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        let answer = WideAnswer {
            latlng: (0..8)
                .map(|i| [46.2 + f64::from(i) * 0.001, 7.35])
                .collect(),
            altitude: (0..8).map(|i| 100.0 + f64::from(i)).collect(),
            series: ElevationSeries::Corrected,
            streams: Vec::new(),
            clock: TrackClock::Absent,
        };
        let (_, _, stored) = splice_batch(
            engine_install(),
            &[],
            &[("a0".to_string(), answer)],
            &Default::default(),
        );
        let events = recorder.events();
        set_observer(None);

        assert_eq!(stored.elevated, 1);
        assert!(
            events.contains(&"gps_tracks_mutated:a0".to_string()),
            "a spliced track must be announced: {events:?}"
        );
    }

    /// The stamp must not refuse the pass it belongs to.
    #[test]
    fn a_splice_into_the_library_it_started_against_still_runs() {
        let _serial = serial_global_state();
        let _dir = seeded_global_engine();

        let (spliced, moved, _) = splice_batch(
            engine_install(),
            &[(
                "a0".to_string(),
                vec![100.0, 101.0],
                ElevationSeries::Corrected,
            )],
            &[],
            &Default::default(),
        );

        assert_eq!(
            spliced + moved.len() as u32,
            1,
            "the batch reached the engine and answered for its one track"
        );
    }

    /// Scenario: the backfill's final re-cut is normally the only arm running,
    /// but nothing in the function itself enforces that. Several starting
    /// together must spawn exactly as many workers as claimed the slot: each
    /// worker opens its own connection and rewrites `route_groups` with the
    /// whole pool resident, so one that nobody holds a handle to is loose in
    /// the database with no way to stop or apply it.
    ///
    /// The re-cut drains the slot before it cuts, so the losers here go on to
    /// take their turn rather than refuse. That is the design. What must never
    /// happen is a spawn whose handle is thrown away.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_final_detect_never_spawns_a_worker_it_drops() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        let before = detection_workers_started();

        let won = race(|| start_final_detect(engine_install()));

        assert!(won > 0, "at least one final re-cut has to start");
        assert_eq!(
            detection_workers_started() - before,
            won as u64,
            "every worker spawned must belong to a run that claimed the slot"
        );

        drain_detection();
    }

    /// Scenario: a promoted library's pass lands the last elevation it was
    /// owed, by a path that did not drain the queue through the final re-cut.
    /// Expected behaviour: one ordinary detect starts for what landed, a pass
    /// that landed nothing starts none, and an owed cutover keeps it refused.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn landed_elevation_starts_one_ordinary_detect() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        with_persistent_engine(|e| {
            e.db.execute(
                "UPDATE gps_tracks SET elevation_state = ?1",
                [i64::from(crate::persistence::ELEVATION_STATE_FETCHED)],
            )
            .expect("fetch every track");
        })
        .expect("engine");
        let landed = BackfillOutcome {
            elevated: 2,
            ..Default::default()
        };

        let before = detection_workers_started();
        assert!(
            !fold_landed_elevation(engine_install(), &BackfillOutcome::default()),
            "a pass that landed nothing schedules nothing"
        );
        assert_eq!(detection_workers_started(), before);

        assert!(fold_landed_elevation(engine_install(), &landed));
        assert_eq!(detection_workers_started() - before, 1);
        drain_detection();

        let handled = BackfillOutcome {
            elevated: 2,
            detects_started: 1,
            ..Default::default()
        };
        assert!(
            !fold_landed_elevation(engine_install(), &handled),
            "a pass that already cut starts no second detect"
        );
        assert_eq!(detection_workers_started() - before, 1);
    }

    /// Scenario: a pass lands elevation for some tracks and leaves others owed.
    /// Expected behaviour: no ordinary detect starts, so the library is cut
    /// once, whole, when the queue drains.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn landed_elevation_waits_for_the_rest_of_the_queue() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        with_persistent_engine(|e| {
            e.db.execute(
                "UPDATE gps_tracks SET elevation_state = ?1 WHERE rowid = (SELECT MIN(rowid) FROM gps_tracks)",
                [i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
            )
            .expect("owe one track");
            assert!(e.elevation_backfill_remaining().expect("queue") > 0);
        })
        .expect("engine");
        let before = detection_workers_started();

        let landed = BackfillOutcome {
            elevated: 2,
            ..Default::default()
        };
        assert!(!fold_landed_elevation(engine_install(), &landed));
        assert_eq!(detection_workers_started(), before);
    }

    /// Expected behaviour: a re-cut that finds the slot still held drains it
    /// first, so the cold cut it needs is the one that lands.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_final_detect_drains_a_run_it_finds_in_the_slot() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();

        let earlier = with_persistent_engine(|engine| {
            engine.detect_sections_background_applying(
                crate::persistence::sections::detection::ApplyOn::Worker,
            )
        })
        .expect("the earlier run starts");
        let slot = earlier.checkpoint_slot();
        *SECTION_DETECTION_HANDLE.lock_recover() = Some(earlier);
        slot.mark_installed(engine_install());

        let before = detection_workers_started();
        assert!(
            start_final_detect(engine_install()),
            "the re-cut starts after the drain"
        );
        assert_eq!(
            detection_workers_started() - before,
            1,
            "the re-cut spawns its own worker and nothing else"
        );

        drain_detection();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_final_recut_clears_the_previous_runs_outcome() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        let manager = crate::objects::DetectionManager::new();
        assert!(manager.start().expect("first run").started());
        drain_detection();
        assert_eq!(manager.last_outcome(), "complete");

        with_persistent_engine(|engine| {
            for i in 0..30 {
                let points = (0..32)
                    .map(|j| {
                        GpsPoint::new(46.0 + f64::from(j) * 0.0001, 7.0 + f64::from(i) * 0.001)
                    })
                    .collect();
                engine
                    .add_activity(format!("next_{i}"), points, "Ride".into())
                    .expect("activity");
            }
        })
        .expect("engine");
        assert!(start_final_detect(engine_install()));
        assert_eq!(
            manager.last_outcome(),
            "idle",
            "the previous verdict cannot describe the re-cut"
        );
        drain_detection();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unclaimed_recut_keeps_another_starts_detect_claim() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        let install = engine_install();

        let handle = crate::persistence::SectionDetectionHandle::finished_after_worker_apply();
        let slot = handle.checkpoint_slot();
        *SECTION_DETECTION_HANDLE.lock_recover() = Some(handle);
        slot.mark_installed(install);
        assert!(!slot.detect_claimed(), "the re-cut does not claim the key");
        assert!(crate::objects::detection::claim_detect_for(install).is_ok());
        slot.mark_worker_finished();

        assert!(
            crate::objects::detection::claim_detect_for(install).is_err(),
            "the re-cut did not own the other start's detect key"
        );
        crate::objects::detection::settle_detect_for(
            install,
            crate::persistence::attempts::Release::Done,
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_busy_refusal_during_an_unclaimed_recut_keeps_the_failure_ladder() {
        let _serial = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_detection_handle();
        let install = engine_install();
        assert!(crate::objects::detection::claim_detect_for(install).is_ok());
        crate::objects::detection::settle_detect_for(
            install,
            crate::persistence::attempts::Release::failed(
                FfiStartOutcome::Failed,
                Some("earlier failure"),
            ),
        );
        let earlier = crate::persistence::attempts::now_ms() - 86_400_000;
        with_persistent_engine_for(install, |engine| {
            engine.db.execute(
                "UPDATE job_attempts SET last_attempt_at = ? WHERE key = ?",
                rusqlite::params![earlier, crate::objects::detection::detect_key().as_str(),],
            )
        })
        .expect("engine")
        .expect("age failure");

        let handle = crate::persistence::SectionDetectionHandle::finished_after_worker_apply();
        let slot = handle.checkpoint_slot();
        *SECTION_DETECTION_HANDLE.lock_recover() = Some(handle);
        slot.mark_installed(install);
        assert!(!slot.detect_claimed(), "the re-cut does not claim the key");
        assert!(!crate::persistence::sections::conditioning::try_start_conditioning());
        let (attempts, failed_at) = with_persistent_engine_for(install, |engine| {
            engine.db.query_row(
                "SELECT attempts, last_attempt_at FROM job_attempts WHERE key = ?",
                [crate::objects::detection::detect_key().as_str()],
                |row| Ok((row.get::<_, u32>(0)?, row.get::<_, i64>(1)?)),
            )
        })
        .expect("engine")
        .expect("attempt row");
        assert_eq!(attempts, 1, "the busy refusal retains the failure count");
        assert_eq!(
            failed_at, earlier,
            "the busy refusal does not restart backoff"
        );
        assert!(
            crate::objects::detection::claim_detect_for(install).is_ok(),
            "the earlier backoff already elapsed"
        );

        slot.mark_worker_finished();
        crate::objects::detection::settle_detect_for(
            install,
            crate::persistence::attempts::Release::Done,
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_queue_reads_as_finished_not_as_zero() {
        let snapshot = BackfillSnapshot {
            phase: BACKFILL_PHASE_COMPLETE,
            completed: 0,
            total: 0,
            failed: 0,
            resumes_at_ms: None,
        };
        assert_eq!(snapshot.percent(), 100);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn percent_tracks_the_queue() {
        let at = |completed, total| {
            BackfillSnapshot {
                phase: BACKFILL_PHASE_FETCHING,
                completed,
                total,
                failed: 0,
                resumes_at_ms: None,
            }
            .percent()
        };
        assert_eq!(at(0, 200), 0);
        assert_eq!(at(50, 200), 25);
        assert_eq!(at(200, 200), 100);
        assert_eq!(at(300, 200), 100, "a miscount cannot report over 100");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_response_with_no_finite_altitude_is_unavailable() {
        let parsed = ParsedStreams {
            latlng: vec![[46.0, 7.0], [46.1, 7.1]],
            altitude: vec![f64::NAN, f64::NAN],
            ..ParsedStreams::default()
        };
        assert!(matches!(reduce(parsed), Fetched::NoAltitude));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_response_with_no_altitude_series_is_unavailable() {
        let parsed = ParsedStreams {
            latlng: vec![[46.0, 7.0], [46.1, 7.1]],
            ..ParsedStreams::default()
        };
        assert!(matches!(reduce(parsed), Fetched::NoAltitude));
    }

    /// A gap keeps its own index rather than shifting the samples after it.
    #[test]
    fn a_gap_in_altitude_costs_only_its_own_sample() {
        let parsed = ParsedStreams {
            latlng: vec![[46.0, 7.0], [46.1, 7.1], [46.2, 7.2]],
            altitude: vec![500.0, f64::NAN, 520.0],
            ..ParsedStreams::default()
        };
        let Fetched::Elevated(points, _, _) = reduce(parsed) else {
            panic!("a finite sample makes the track elevated");
        };
        assert_eq!(points.len(), 3);
        assert_eq!(points[0].elevation, Some(500.0));
        assert_eq!(points[1].elevation, None);
        assert_eq!(points[2].elevation, Some(520.0));
        assert_eq!(points[2].latitude, 46.2);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_track_too_short_to_store_is_unavailable_rather_than_retried() {
        let parsed = ParsedStreams {
            latlng: vec![[46.0, 7.0]],
            altitude: vec![500.0],
            ..ParsedStreams::default()
        };
        assert!(matches!(reduce(parsed), Fetched::NoAltitude));
    }

    /// Scenario: the remaining count is read as the one definitive answer.
    /// `elevationBackfillTrigger` stamps the app version on a zero and never
    /// asks again for that release, and `start_cutover` reads a zero as
    /// permission to cut a library over.
    ///
    /// Expected behaviour: an engine that is not there cannot answer, so the
    /// export raises rather than reporting a finished library.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_engineless_remaining_call_raises_rather_than_reading_zero() {
        let _serial = serial_global_state();
        // The pool goes with the engine, or a pool an earlier test bound
        // answers the count and the export never reaches the missing engine.
        crate::persistence::clear_persistent_engine();

        assert!(matches!(
            crate::ffi::get_elevation_backfill_remaining(),
            Err(crate::VeloqError::NotInitialized)
        ));
    }

    /// Scenario: a launch sync holds the write lock for a page while the
    /// launch trigger asks for a pass.
    ///
    /// Expected behaviour: the count a start opens with reads through the
    /// pool, so an empty queue answers `NotOwed` without waiting for the
    /// writer.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_start_counts_its_queue_without_waiting_for_a_writer() {
        let _serial = serial_global_state();
        let _tmp = init_global_engine("elevation_start_under_writer.db");

        let outcome = crate::test_globals::read_while_writer_holds(start_pass);
        assert_eq!(outcome, FfiStartOutcome::NotOwed);
    }

    /// With no engine and no pool there is no queue to read, which is not an
    /// empty one: the start declines as not ready rather than as finished.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_engineless_start_is_not_ready() {
        let _serial = serial_global_state();
        crate::persistence::clear_persistent_engine();
        assert_eq!(start_pass(), FfiStartOutcome::NotReady);
    }

    /// A busy or locked database is exactly what launch looks like, since a
    /// sync may hold the write lock, so the query failing has to be
    /// distinguishable from a drained queue.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failing_queue_query_is_an_error_rather_than_zero() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("broken.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
        engine
            .db
            .execute("DROP TABLE activities", [])
            .expect("the join's table goes away");

        assert!(engine.elevation_backfill_remaining().is_err());
    }

    /// The same failure seen through the export, which is what the delegate's
    /// catch turns into the null both triggers already handle.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failing_queue_query_raises_through_the_export() {
        let _serial = serial_global_state();
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("broken.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
        engine
            .db
            .execute("DROP TABLE activities", [])
            .expect("the join's table goes away");
        *crate::persistence::PERSISTENT_ENGINE.lock_recover() = Some(engine);
        crate::persistence::read_pool::bind(path.to_str().unwrap());

        let answer = crate::ffi::get_elevation_backfill_remaining();

        crate::persistence::read_pool::close();
        *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

        assert!(matches!(answer, Err(crate::VeloqError::Database { .. })));
    }

    /// The count is asked twice per launch, by both triggers, so it must not
    /// pay for the queue's order. A plan that sorts is a plan that materialised
    /// every row to do it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn counting_the_queue_neither_sorts_nor_scans_activities_twice() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("plan.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

        let plan = query_plan(&engine, ELEVATION_REMAINING_SQL);

        assert!(
            !plan.contains("TEMP B-TREE"),
            "counting must not sort, the plan was: {plan}"
        );
    }

    /// The queue's own read still sorts, and should: the order is what makes a
    /// scrolling athlete's newest activities convert first.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reading_the_queue_still_takes_its_order() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("plan.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

        let plan = query_plan(&engine, ELEVATION_QUEUE_SQL);

        assert!(plan.contains("TEMP B-TREE"), "the plan was: {plan}");
    }

    /// The count and the queue answer the same question, so they have to agree.
    /// The join cannot make them disagree: `gps_tracks.activity_id` is a
    /// foreign key onto `activities`, enforced, so a stored track with no
    /// activity row does not exist to be dropped. That is why the count keeps
    /// the join rather than reading `gps_tracks` alone: it costs a primary-key
    /// lookup per row and holds the contract that a missing `activities` table
    /// is an error rather than a zero.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_count_agrees_with_the_queue() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("agree.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
        seed_track(
            &engine,
            "one",
            true,
            crate::persistence::ELEVATION_STATE_UNKNOWN,
        );
        seed_track(
            &engine,
            "two",
            true,
            crate::persistence::ELEVATION_STATE_UNKNOWN,
        );

        let queue = engine.tracks_missing_elevation().expect("queue reads");

        assert_eq!(queue.len(), 2);
        assert_eq!(engine.elevation_backfill_remaining().ok(), Some(2));
    }

    #[test]
    fn a_track_cannot_outlive_its_activity_row() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("orphan.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

        let orphan = engine.db.execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
             VALUES ('orphan', X'00', 0, 0)",
            [],
        );

        assert!(orphan.is_err(), "the foreign key is enforced");
    }

    /// Only `UNKNOWN` is in the queue. A state upstream has already answered
    /// for must not be counted, or no pass over such a library could end.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_count_holds_only_the_tracks_still_to_ask_about() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("states.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");
        seed_track(
            &engine,
            "unknown",
            true,
            crate::persistence::ELEVATION_STATE_UNKNOWN,
        );
        seed_track(
            &engine,
            "unavailable",
            true,
            crate::persistence::ELEVATION_STATE_UNAVAILABLE,
        );

        assert_eq!(engine.elevation_backfill_remaining().ok(), Some(1));
        assert_eq!(
            engine
                .tracks_missing_elevation()
                .expect("queue reads")
                .len(),
            1
        );
    }

    /// `EXPLAIN QUERY PLAN` for a statement, joined into one line.
    fn query_plan(engine: &PersistentEngine, sql: &str) -> String {
        let mut stmt = engine
            .db
            .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .expect("the statement prepares");
        let rows = stmt
            .query_map(
                params![i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
                |row| row.get::<_, String>(3),
            )
            .expect("the plan reads")
            .collect::<SqlResult<Vec<String>>>()
            .expect("every plan row reads");
        rows.join(" | ")
    }

    /// One stored track, with or without the activity row the queue joins to.
    fn seed_track(engine: &PersistentEngine, id: &str, with_activity: bool, state: u8) {
        if with_activity {
            engine
                .db
                .execute(
                    "INSERT INTO activities
                        (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                     VALUES (?1, 'Ride', 0, 0, 0, 0, 1)",
                    params![id],
                )
                .expect("activity row inserts");
        }
        engine
            .db
            .execute(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
                 VALUES (?1, X'00', 0, ?2)",
                params![id, i64::from(state)],
            )
            .expect("track row inserts");
    }

    /// A drained queue still has to read as drained, or the backfill would
    /// retry for ever and the cutover would never fire.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_drained_queue_still_reads_as_zero() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("empty.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

        assert_eq!(engine.elevation_backfill_remaining().ok(), Some(0));
    }

    /// Scenario: a ride recorded on the device is stored under a local key
    /// that upstream cannot name until the upload gives it an id.
    ///
    /// Expected behaviour: before the upload it is not in the queue or the
    /// count and spends no attempts. After the upload it is asked for under
    /// the upstream id, never under the local key.
    mod local_keys {
        use super::*;
        use crate::governor::{AuthMethod, Governor, NoopPolicy};
        use crate::persistence::with_persistent_engine;
        use httpmock::prelude::*;
        use std::sync::Arc;
        use tracematch::GpsPoint;

        fn transport(server: &MockServer) -> Transport {
            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov).unwrap()
        }

        fn engine_with_recorded_ride() -> TempDir {
            let tmp = init_global_engine("elevation_local_keys.db");
            crate::objects::sync::set_credentials_from_native("api_key", "secret", "1")
                .expect("test credential");
            with_persistent_engine(|engine| {
                for (id, seed) in [("i1", 0.0), ("local-ab12", 0.05)] {
                    let track = (0..8)
                        .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                        .collect();
                    engine
                        .add_activity(id.to_string(), track, "Ride".into())
                        .expect("add activity");
                }
            })
            .expect("engine");
            tmp
        }

        fn queued() -> Vec<String> {
            let mut ids: Vec<String> = with_persistent_engine(|e| e.tracks_missing_elevation())
                .expect("engine")
                .expect("queue")
                .into_iter()
                .map(|(id, _)| id)
                .collect();
            ids.sort();
            ids
        }

        fn remaining() -> u64 {
            with_persistent_engine(|e| e.elevation_backfill_remaining())
                .expect("engine")
                .expect("count")
        }

        fn attempts(id: &str) -> i64 {
            with_persistent_engine(|e| {
                e.db.query_row(
                    "SELECT elevation_attempts FROM gps_tracks WHERE activity_id = ?1",
                    params![id],
                    |row| row.get(0),
                )
            })
            .expect("engine")
            .expect("attempts")
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_ride_no_upload_has_named_is_not_queued_asked_or_counted() {
            let _serial = serial_global_state();
            let _tmp = engine_with_recorded_ride();
            let server = MockServer::start();
            let by_local_key = server.mock(|when, then| {
                when.method(GET).path("/activity/local-ab12/streams.json");
                then.status(404);
            });
            let synced = server.mock(|when, then| {
                when.method(GET).path("/activity/i1/streams.json");
                then.status(404);
            });

            assert_eq!(queued(), vec!["i1".to_string()]);
            assert_eq!(remaining(), 1);

            for _ in 0..ELEVATION_ATTEMPT_LIMIT + 1 {
                run_elevation_backfill(&transport(&server), "1");
            }

            by_local_key.assert_calls(0);
            assert!(synced.calls() > 0, "the synced track is still asked");
            assert_eq!(attempts("local-ab12"), 0);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_uploaded_ride_is_asked_for_under_its_upstream_id() {
            let _serial = serial_global_state();
            let _tmp = engine_with_recorded_ride();
            with_persistent_engine(|e| e.record_upload("local-ab12", "i123"))
                .expect("engine")
                .expect("upload recorded");
            let server = MockServer::start();
            let by_local_key = server.mock(|when, then| {
                when.method(GET).path("/activity/local-ab12/streams.json");
                then.status(404);
            });
            let upstream = server.mock(|when, then| {
                when.method(GET).path("/activity/i123/streams.json");
                then.status(200).body("[]");
            });
            server.mock(|when, then| {
                when.method(GET).path("/activity/i1/streams.json");
                then.status(200).body("[]");
            });

            assert_eq!(queued(), vec!["i1".to_string(), "local-ab12".to_string()]);
            run_elevation_backfill(&transport(&server), "1");

            by_local_key.assert_calls(0);
            assert!(upstream.calls() > 0, "asked under the upstream id");
        }
    }

    /// Scenario: a pass elevates two tracks and finds one with no usable
    /// altitude upstream.
    ///
    /// Expected behaviour: the last run is recorded once, complete, with all
    /// three handled, two changed and one unavailable, and a refused start
    /// records nothing.
    mod last_run {
        use super::*;
        use crate::governor::{AuthMethod, Governor, NoopPolicy};
        use crate::persistence::with_persistent_engine;
        use httpmock::prelude::*;
        use std::sync::Arc;
        use tracematch::GpsPoint;

        fn transport(server: &MockServer) -> Transport {
            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov).unwrap()
        }

        fn engine_with(ids: &[&str]) -> TempDir {
            let tmp = init_global_engine("elevation_last_run.db");
            crate::objects::sync::set_credentials_from_native("api_key", "secret", "1")
                .expect("test credential");
            with_persistent_engine(|engine| {
                for (n, id) in ids.iter().enumerate() {
                    let seed = n as f64 * 0.05;
                    let track = (0..8)
                        .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                        .collect();
                    engine
                        .add_activity(id.to_string(), track, "Ride".into())
                        .expect("add activity");
                }
            })
            .expect("engine");
            tmp
        }

        fn runs() -> Vec<crate::persistence::job_runs::JobRun> {
            with_persistent_engine(|e| crate::persistence::job_runs::job_runs(&e.db))
                .expect("engine")
                .expect("runs read")
        }

        fn serves(server: &MockServer, id: &str, altitude: serde_json::Value) {
            let path = format!("/activity/{id}/streams.json");
            server.mock(|when, then| {
                when.method(GET).path(path);
                then.status(200)
                    .json_body(serde_json::json!([{"type": "altitude", "data": altitude}]));
            });
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_pass_records_its_last_run() {
            let _serial = serial_global_state();
            let _tmp = engine_with(&["i1", "i2", "i3"]);
            let server = MockServer::start();
            let rising: Vec<f64> = (0..8).map(|i| 400.0 + i as f64 * 3.0).collect();
            serves(&server, "i1", serde_json::json!(rising));
            serves(&server, "i2", serde_json::json!(rising));
            serves(
                &server,
                "i3",
                serde_json::json!(vec![serde_json::Value::Null; 8]),
            );

            let held = RunGuard::claim().expect("the slot starts free");
            assert_eq!(
                run_elevation_backfill(&transport(&server), "1"),
                BackfillRun::Refused
            );
            drop(held);
            assert!(runs().is_empty(), "a refused start ran nothing");

            run_elevation_backfill(&transport(&server), "1");

            let runs = runs();
            let run = runs
                .iter()
                .find(|run| {
                    run.job == crate::persistence::job_runs::BackgroundJob::ElevationBackfill
                })
                .expect("the pass recorded its run");
            assert_eq!(
                run.outcome,
                crate::persistence::job_runs::RunOutcome::Complete
            );
            assert_eq!(
                (run.handled, run.added, run.changed, run.retired, run.failed),
                (3, 0, 2, 1, 0)
            );
            assert!(run.finished_at > crate::WholeNumber(0));
        }
    }

    /// Scenario: intervals.icu answers 200 with no streams for some tracks and
    /// 503 for another, in one pass.
    ///
    /// Expected behaviour: the answered tracks read `UNAVAILABLE` after that
    /// one pass and the queue holds only the track the outage touched.
    mod answered_empty {
        use super::*;
        use crate::governor::{AuthMethod, Governor, NoopPolicy};
        use crate::persistence::{ELEVATION_STATE_UNKNOWN, with_persistent_engine};
        use httpmock::prelude::*;
        use std::sync::Arc;
        use tracematch::GpsPoint;

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn one_pass_drains_every_track_upstream_answered_for() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("elevation_answered_empty.db");
            crate::objects::sync::set_credentials_from_native("api_key", "secret", "1")
                .expect("test credential");
            with_persistent_engine(|engine| {
                for (n, id) in ["e1", "e2", "e3"].iter().enumerate() {
                    let seed = n as f64 * 0.05;
                    let track = (0..8)
                        .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                        .collect();
                    engine
                        .add_activity(id.to_string(), track, "Ride".into())
                        .expect("add activity");
                }
            })
            .expect("engine");
            let server = MockServer::start();
            for id in ["e1", "e2"] {
                server.mock(|when, then| {
                    when.method(GET)
                        .path(format!("/activity/{id}/streams.json"));
                    then.status(200).json_body(serde_json::json!([]));
                });
            }
            server.mock(|when, then| {
                when.method(GET).path("/activity/e3/streams.json");
                then.status(503);
            });
            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
            let transport =
                Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov)
                    .unwrap();

            run_elevation_backfill(&transport, "1");

            let states: Vec<(String, i64)> = with_persistent_engine(|e| {
                let mut stmt =
                    e.db.prepare("SELECT activity_id, elevation_state FROM gps_tracks ORDER BY 1")
                        .unwrap();
                stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                    .unwrap()
                    .map(Result::unwrap)
                    .collect()
            })
            .expect("engine");
            assert_eq!(
                states,
                vec![
                    ("e1".to_string(), i64::from(ELEVATION_STATE_UNAVAILABLE)),
                    ("e2".to_string(), i64::from(ELEVATION_STATE_UNAVAILABLE)),
                    ("e3".to_string(), i64::from(ELEVATION_STATE_UNKNOWN)),
                ]
            );
            let owed = with_persistent_engine(|e| e.elevation_backfill_remaining())
                .expect("engine")
                .expect("count");
            assert_eq!(
                owed, 1,
                "only the outage-touched track still holds the queue"
            );
        }
    }

    /// Scenario: the install's own backfill allowance is one request, so the
    /// pass asks for the first track and the budget defers the rest. Nothing
    /// was refused upstream.
    ///
    /// Expected behaviour: the pass reports waiting, with the time it resumes
    /// equal to the deferral's own, and any later phase clears that time.
    mod waiting {
        use super::*;
        use crate::governor::{
            Allowance, AuthMethod, Budget, Governor, NoopPolicy, SYNC_ALLOWANCE,
        };
        use crate::persistence::with_persistent_engine;
        use httpmock::prelude::*;
        use std::sync::Arc;
        use tracematch::GpsPoint;

        fn noon() -> chrono::DateTime<chrono::Utc> {
            chrono::DateTime::parse_from_rfc3339("2026-10-20T12:00:00Z")
                .expect("fixed time")
                .with_timezone(&chrono::Utc)
        }

        fn budgeted() -> Arc<Governor> {
            let one = Allowance {
                per_fifteen_minutes: Some(1),
                per_day: None,
            };
            Arc::new(
                Governor::new(1000, Box::new(NoopPolicy))
                    .with_clock(noon)
                    .with_budget(
                        Budget::with_allowances(one, SYNC_ALLOWANCE, 0),
                        None,
                        || 0.0,
                    ),
            )
        }

        /// Scenario: the backfill's day share is spent and no refusal was
        /// received, so there is no cooldown.
        /// Expected behaviour: the ladder holds until the share resets.
        #[test]
        fn the_ladder_holds_until_the_day_share_resets() {
            let day = Allowance {
                per_fifteen_minutes: None,
                per_day: Some(2),
            };
            let gov = Governor::new(1000, Box::new(NoopPolicy))
                .with_clock(noon)
                .with_budget(
                    Budget::with_allowances(day, SYNC_ALLOWANCE, 0),
                    None,
                    || 0.0,
                );
            let now = noon();
            assert_eq!(ladder_hold_left(&gov, now), None, "nothing held yet");
            for _ in 0..2 {
                assert_eq!(
                    gov.admit(crate::governor::Intent::Backfill, now),
                    crate::governor::Admission::Admitted
                );
            }
            let until = gov
                .deferred_until(crate::governor::Intent::Backfill, now)
                .expect("the share is spent");
            assert_eq!(ladder_hold_left(&gov, now), (until - now).to_std().ok());
            assert_eq!(ladder_hold_left(&gov, until), None, "released at the reset");
        }

        fn engine_with(ids: &[&str]) -> TempDir {
            let tmp = init_global_engine("elevation_waiting.db");
            crate::objects::sync::set_credentials_from_native("api_key", "secret", "1")
                .expect("test credential");
            with_persistent_engine(|engine| {
                for (n, id) in ids.iter().enumerate() {
                    let seed = n as f64 * 0.05;
                    let track = (0..8)
                        .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                        .collect();
                    engine
                        .add_activity(id.to_string(), track, "Ride".into())
                        .expect("add activity");
                }
            })
            .expect("engine");
            tmp
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_pass_the_allowance_defers_reports_when_it_resumes() {
            let _serial = serial_global_state();
            let _tmp = engine_with(&["i1", "i2", "i3"]);
            let server = MockServer::start();
            let rising: Vec<f64> = (0..8).map(|i| 400.0 + i as f64 * 3.0).collect();
            for id in ["i1", "i2", "i3"] {
                let path = format!("/activity/{id}/streams.json");
                let altitude = rising.clone();
                server.mock(|when, then| {
                    when.method(GET).path(path);
                    then.status(200)
                        .json_body(serde_json::json!([{"type": "altitude", "data": altitude}]));
                });
            }
            let governor = budgeted();
            let transport = Transport::with_governor(
                server.base_url(),
                AuthMethod::ApiKey("secret"),
                Arc::clone(&governor),
            )
            .unwrap();

            run_elevation_backfill(&transport, "1");

            let deferred_until = governor
                .deferred_until(crate::governor::Intent::Backfill, noon())
                .expect("the allowance is spent");
            let progress = backfill_progress();
            assert_eq!(progress.phase, BACKFILL_PHASE_WAITING);
            assert_eq!(
                progress.resumes_at_ms,
                Some(deferred_until.timestamp_millis())
            );

            set_phase(BACKFILL_PHASE_FETCHING);
            assert_eq!(
                backfill_progress().resumes_at_ms,
                None,
                "a pass that started again is not waiting"
            );
        }
    }

    /// Scenario: demo mode seeds its tracks on the device, coordinates only,
    /// under `demo-` keys no upstream has ever held, and demo mode carries no
    /// credential to ask with.
    ///
    /// Expected behaviour: those tracks are not owed. Counted, they would hold
    /// detection on "waiting" and hold the cutover for ever, since nothing
    /// could ever answer for them.
    mod demo_keys {
        use super::*;
        use crate::governor::{AuthMethod, Governor, NoopPolicy};
        use crate::persistence::with_persistent_engine;
        use httpmock::prelude::*;
        use std::sync::Arc;
        use tracematch::GpsPoint;

        fn engine_with(ids: &[&str]) -> TempDir {
            let tmp = init_global_engine("elevation_demo_keys.db");
            with_persistent_engine(|engine| {
                for (n, id) in ids.iter().enumerate() {
                    let seed = n as f64 * 0.05;
                    let track = (0..8)
                        .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                        .collect();
                    engine
                        .add_activity(id.to_string(), track, "Ride".into())
                        .expect("add activity");
                }
            })
            .expect("engine");
            tmp
        }

        fn queued() -> Vec<String> {
            let mut ids: Vec<String> = with_persistent_engine(|e| e.tracks_missing_elevation())
                .expect("engine")
                .expect("queue")
                .into_iter()
                .map(|(id, _)| id)
                .collect();
            ids.sort();
            ids
        }

        fn remaining() -> u64 {
            with_persistent_engine(|e| e.elevation_backfill_remaining())
                .expect("engine")
                .expect("count")
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_demo_library_owes_no_elevation_and_holds_nothing() {
            let _serial = serial_global_state();
            let _tmp = engine_with(&["demo-test-0", "demo-2026-08-08-301"]);

            assert!(queued().is_empty(), "no demo track is queued");
            assert_eq!(remaining(), 0, "no demo track is counted as owed");
            assert_eq!(
                start_pass(),
                FfiStartOutcome::NotOwed,
                "a demo library is finished, not waiting on a credential"
            );
        }

        #[test]
        fn a_demo_track_is_never_asked_for_beside_a_synced_one() {
            let _serial = serial_global_state();
            let _tmp = engine_with(&["i1", "demo-test-0"]);
            crate::objects::sync::set_credentials_from_native("api_key", "secret", "1")
                .expect("test credential");
            let server = MockServer::start();
            let demo = server.mock(|when, then| {
                when.method(GET).path("/activity/demo-test-0/streams.json");
                then.status(404);
            });
            let synced = server.mock(|when, then| {
                when.method(GET).path("/activity/i1/streams.json");
                then.status(404);
            });

            assert_eq!(queued(), vec!["i1".to_string()]);
            assert_eq!(remaining(), 1);

            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
            let transport =
                Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov)
                    .unwrap();
            run_elevation_backfill(&transport, "1");

            demo.assert_calls(0);
            assert!(synced.calls() > 0, "the synced track is still asked");
        }
    }

    /// Scenario: one track's streams request answers 500 on every ask while
    /// the tracks beside it are answered.
    ///
    /// Expected behaviour: each pass counts an ask against the failing track,
    /// which retires at the limit and leaves the queue, so the queue drains.
    /// A batch where nothing is answered counts nothing.
    mod failing_beside_answered {
        use super::*;
        use crate::persistence::with_persistent_engine;
        use tracematch::GpsPoint;

        fn engine_with(ids: &[&str]) -> TempDir {
            let tmp = init_global_engine("elevation_failing_beside.db");
            with_persistent_engine(|engine| {
                for (n, id) in ids.iter().enumerate() {
                    let seed = n as f64 * 0.05;
                    let track = (0..8)
                        .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                        .collect();
                    engine
                        .add_activity(id.to_string(), track, "Ride".into())
                        .expect("add activity");
                }
            })
            .expect("engine");
            tmp
        }

        fn queue() -> Vec<(String, String)> {
            with_persistent_engine(|e| e.tracks_missing_elevation())
                .expect("engine")
                .expect("queue")
        }

        fn remaining() -> u64 {
            with_persistent_engine(|e| e.elevation_backfill_remaining())
                .expect("engine")
                .expect("count")
        }

        fn server_error() -> Fetched {
            Fetched::Failed(NetError::Http {
                status: 500,
                body: String::new(),
            })
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_track_failing_beside_answered_ones_retires_and_the_queue_drains() {
            let _serial = serial_global_state();
            let _tmp = engine_with(&["good-a", "bad", "good-b"]);
            // The same queue every pass: the answered tracks leave the stored
            // queue after the first, and a lone failure is the next ticket's.
            let owed = queue();

            for _ in 0..ELEVATION_ATTEMPT_LIMIT {
                drain_queue_with(engine_install(), &owed, true, |ids, _ask| {
                    ids.iter()
                        .map(|id| {
                            let f = if id == "bad" {
                                server_error()
                            } else {
                                Fetched::NoAltitude
                            };
                            (id.clone(), f)
                        })
                        .collect()
                });
            }

            assert_eq!(remaining(), 0, "the failing track left the queue");
            assert_eq!(
                with_persistent_engine(|e| e.elevation_state_of_track("bad")).expect("engine"),
                Some(crate::persistence::ELEVATION_STATE_UNREACHABLE)
            );
        }

        /// Scenario: the only owed track answers 500 on every ask, and an
        /// answer to another request shows the link works.
        ///
        /// Expected behaviour: each ask counts, and the track retires at the
        /// limit although nothing beside it was answered.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_lone_failure_with_a_working_link_retires() {
            let _serial = serial_global_state();
            crate::net::connectivity::reset();
            let _tmp = engine_with(&["bad"]);
            crate::net::connectivity::note_link_proof();

            for _ in 0..ELEVATION_ATTEMPT_LIMIT {
                drain_queue_with(engine_install(), &queue(), true, |ids, _ask| {
                    ids.iter().map(|id| (id.clone(), server_error())).collect()
                });
            }

            assert_eq!(remaining(), 0, "the lone failing track left the queue");
            assert_eq!(
                with_persistent_engine(|e| e.elevation_state_of_track("bad")).expect("engine"),
                Some(crate::persistence::ELEVATION_STATE_UNREACHABLE)
            );
            crate::net::connectivity::reset();
        }

        /// Scenario: a short outage makes the only owed track answer 500 to
        /// the pass's ask and to each of the re-ask rounds that follow, while
        /// another response shows the link works.
        ///
        /// Expected behaviour: the re-ask rounds count nothing, so the track
        /// stays owed for the next pass instead of retiring inside this one.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn re_ask_rounds_do_not_count_against_the_limit() {
            let _serial = serial_global_state();
            crate::net::connectivity::reset();
            let _tmp = engine_with(&["bad"]);
            crate::net::connectivity::note_link_proof();

            for _ in 0..ELEVATION_ATTEMPT_LIMIT + 1 {
                drain_queue_with(engine_install(), &queue(), false, |ids, _ask| {
                    ids.iter().map(|id| (id.clone(), server_error())).collect()
                });
            }

            assert_eq!(remaining(), 1, "the track is still owed");
            assert_eq!(
                with_persistent_engine(|e| e.elevation_state_of_track("bad")).expect("engine"),
                Some(crate::persistence::ELEVATION_STATE_UNKNOWN)
            );
            crate::net::connectivity::reset();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_batch_where_nothing_is_answered_counts_nothing() {
            let _serial = serial_global_state();
            crate::net::connectivity::reset();
            let _tmp = engine_with(&["bad-a", "bad-b"]);

            for _ in 0..ELEVATION_ATTEMPT_LIMIT + 1 {
                drain_queue_with(engine_install(), &queue(), true, |ids, _ask| {
                    ids.iter().map(|id| (id.clone(), server_error())).collect()
                });
            }

            assert_eq!(remaining(), 2, "a blinking link retires nothing");
        }
    }

    /// Scenario: the network lifecycle is Rust's, so a pass has to react to
    /// the connectivity TypeScript pushes rather than spending its
    /// whole queue discovering the network is gone one request at a time.
    ///
    /// Expected behaviour: the state is advisory. Never pushed means try, a
    /// pushed offline stops the walk where it stands, and a flip back to
    /// online lets the next walk run.
    mod offline {
        use super::*;
        use crate::net::connectivity;
        use crate::poison::Recover;
        use std::time::SystemTime;

        fn queue(n: usize) -> Vec<(String, String)> {
            (0..n)
                .map(|i| (format!("a{}", i), "Ride".to_string()))
                .collect()
        }

        /// One flat point per id, which stores as unavailable rather than
        /// elevated. Whether it lands is not what these tests measure; what
        /// they measure is how many ids the walk asked about.
        fn answer(ids: &[String]) -> Vec<(String, Fetched)> {
            ids.iter()
                .map(|id| (id.clone(), Fetched::NoAltitude))
                .collect()
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_never_pushed_state_walks_the_whole_queue() {
            let _serial = serial_global_state();
            connectivity::reset();

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                answer(ids)
            });

            assert_eq!(asked, 3 * BATCH, "an unset state must not refuse work");
            assert!(walk.stopped.is_none());
            assert!(walk.unasked.is_empty());
        }

        /// Scenario: an earlier test switched route matching off on its own
        /// library and ended, and the next test walks without opening one.
        ///
        /// Expected behaviour: the earlier library is gone with its test, so
        /// its switch cannot stop this walk.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_library_an_earlier_test_switched_off_does_not_stop_the_next_walk() {
            {
                let _serial = serial_global_state();
                let _tmp = seeded_global_engine();
                with_persistent_engine(|engine| engine.set_detection_enabled(false))
                    .expect("engine")
                    .expect("switch off");
            }
            let _serial = serial_global_state();
            connectivity::reset();

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                answer(ids)
            });

            assert_eq!(asked, 3 * BATCH, "an ended test's switch refused this walk");
            assert!(walk.stopped.is_none());
        }

        /// Three batches have two boundaries between them, and an athlete who
        /// is touching the screen gets the gap at each. The first batch has
        /// nothing before it to wait behind.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_interacting_athlete_widens_the_gap_between_batches() {
            use crate::net::pacing;
            let _serial = serial_global_state();
            connectivity::reset();
            pacing::reset();
            pacing::set_interacting(true);

            let started = std::time::Instant::now();
            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                answer(ids)
            });
            let elapsed = started.elapsed();
            pacing::reset();

            assert_eq!(asked, 3 * BATCH, "pacing delays work, it never drops it");
            assert!(walk.unasked.is_empty());
            assert!(
                elapsed >= 2 * pacing::GAP,
                "two boundaries, each held for the gap, took only {elapsed:?}"
            );
        }

        /// Scenario: intervals.icu refuses the walk's first batch, or the
        /// budget defers it.
        ///
        /// Expected behaviour: the refusal speaks for the rest of the queue,
        /// so the walk stops as it does offline. The refused tracks stay owed
        /// unasked, none of them counts toward the failures in a row or the
        /// pass's failures, and the stop carries when it lifts.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_refused_batch_stops_the_walk_and_counts_nothing() {
            let _serial = serial_global_state();
            connectivity::reset();
            let until = chrono::Utc::now() + chrono::TimeDelta::minutes(10);

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                ids.iter()
                    .map(|id| (id.clone(), Fetched::Failed(NetError::Deferred { until })))
                    .collect()
            });

            assert_eq!(asked, BATCH);
            assert!(
                matches!(walk.stopped, Some(Stopped::Refused { until: Some(u) }) if u == until),
                "the walk did not stop on the refusal"
            );
            assert!(walk.refused.is_empty(), "a refused track was re-asked");
            assert_eq!(
                walk.unasked.len(),
                3 * BATCH,
                "the whole queue is still owed"
            );
            assert_eq!(walk.outcome.failed, 0);
        }

        /// Expected behaviour: the tracks a batch answered before the refusal
        /// are kept, and only the refused ones and those behind them stay
        /// owed.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_batch_refused_part_way_keeps_what_was_answered() {
            let _serial = serial_global_state();
            connectivity::reset();

            let walk = drain_queue_with(engine_install(), &queue(2 * BATCH), true, |ids, _ask| {
                ids.iter()
                    .enumerate()
                    .map(|(i, id)| {
                        let fetched = if i < 5 {
                            Fetched::NoAltitude
                        } else {
                            Fetched::Failed(NetError::RateLimited)
                        };
                        (id.clone(), fetched)
                    })
                    .collect()
            });

            assert!(matches!(
                walk.stopped,
                Some(Stopped::Refused { until: None })
            ));
            assert_eq!(walk.outcome.unavailable, 5);
            assert_eq!(walk.unasked.len(), 2 * BATCH - 5);
            assert_eq!(walk.outcome.failed, 0);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_pass_that_starts_offline_asks_nothing() {
            let _serial = serial_global_state();
            connectivity::reset();
            connectivity::set_online(false);

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(2 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                answer(ids)
            });

            assert_eq!(asked, 0, "nothing should be dispatched while offline");
            assert!(matches!(walk.stopped, Some(Stopped::Offline)));
            assert_eq!(
                walk.unasked.len(),
                2 * BATCH,
                "the whole queue is still owed"
            );

            connectivity::reset();
        }

        /// Scenario: the credential is revoked between a batch's elevation
        /// ask and its whole-track ask.
        ///
        /// Expected behaviour: the walk stops unauthorized, the batch's tracks
        /// are still owed, and no track is counted against its attempt limit.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_401_on_the_whole_track_ask_stops_the_walk_without_counting_it() {
            let _serial = serial_global_state();
            connectivity::reset();

            let full = queue(BATCH);
            let walk = drain_queue_with(engine_install(), &full, true, |ids, ask| {
                ids.iter()
                    .map(|id| match ask {
                        Ask::Elevation => (id.clone(), Fetched::Empty),
                        _ => (id.clone(), Fetched::Failed(NetError::Unauthorized)),
                    })
                    .collect()
            });

            assert!(matches!(walk.stopped, Some(Stopped::Unauthorized)));
            assert_eq!(walk.unasked.len(), BATCH, "the batch is still owed");
        }

        /// Scenario: a restore installs another library while a walk is part
        /// way through its queue.
        ///
        /// Expected behaviour: the walk ends at the next batch boundary without
        /// fetching for the old library, and its stop is not a terminal cut.
        #[test]
        fn a_restore_mid_walk_ends_it_before_the_next_batch() {
            let _serial = serial_global_state();
            connectivity::reset();
            let _first = init_global_engine("elevation_walk_first.db");
            let started_against = engine_install();
            let _second_dir = std::cell::RefCell::new(None);

            let mut asked = 0usize;
            let walk = drain_queue_with(started_against, &queue(3 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                _second_dir.replace(Some(init_global_engine("elevation_walk_second.db")));
                answer(ids)
            });

            assert_ne!(engine_install(), started_against);
            assert_eq!(asked, BATCH, "no batch is fetched after the install moved");
            assert!(matches!(walk.stopped, Some(Stopped::Superseded)));
            assert_eq!(walk.unasked.len(), 2 * BATCH);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn losing_the_network_stops_the_walk_where_it_stands() {
            let _serial = serial_global_state();
            connectivity::reset();
            connectivity::set_online(true);

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(4 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                connectivity::set_online(false);
                answer(ids)
            });

            assert_eq!(
                asked, BATCH,
                "the walk must stop after the batch that lost the network, not finish the queue"
            );
            assert!(matches!(walk.stopped, Some(Stopped::Offline)));
            assert_eq!(walk.unasked.len(), 3 * BATCH);

            connectivity::reset();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_flip_back_to_online_leaves_the_walk_running() {
            let _serial = serial_global_state();
            connectivity::reset();
            connectivity::set_online(false);

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                answer(ids)
            });
            assert_eq!(asked, 0);

            connectivity::set_online(true);
            let mut asked_again = 0usize;
            let second = drain_queue_with(engine_install(), &walk.unasked, true, |ids, _ask| {
                asked_again += ids.len();
                connectivity::set_online(true);
                answer(ids)
            });

            assert_eq!(
                asked_again,
                3 * BATCH,
                "a state that came back online must not leave the pass stopped"
            );
            assert!(second.stopped.is_none());

            connectivity::reset();
        }

        /// Scenario: a block of tracks upstream answers 5xx for, every time,
        /// sits at the head of a queue that is re-derived in the same order
        /// on every pass.
        ///
        /// Expected behaviour: the pass after the one that gave up begins
        /// past that block, so the rest of the library is asked about. The
        /// derived order is total and stable, so without this every pass
        /// stops on the same twenty tracks and nothing behind them is ever
        /// fetched, which holds `elevation_backfill_remaining` above zero for
        /// the life of the install and vetoes the detector cutover with it.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_refusing_head_does_not_hide_the_rest_of_the_queue() {
            let _serial = serial_global_state();
            connectivity::reset();

            let full = queue(3 * BATCH);
            let blocked: std::collections::HashSet<String> =
                full[..BATCH].iter().map(|(id, _)| id.clone()).collect();
            let reply = |ids: &[String]| -> Vec<(String, Fetched)> {
                ids.iter()
                    .map(|id| {
                        let answer = if blocked.contains(id) {
                            Fetched::Failed(NetError::Http {
                                status: 503,
                                body: String::new(),
                            })
                        } else {
                            Fetched::NoAltitude
                        };
                        (id.clone(), answer)
                    })
                    .collect()
            };

            let first =
                drain_queue_with(engine_install(), &rotated(&full, 0), true, |ids, _ask| {
                    reply(ids)
                });
            assert!(
                matches!(first.stopped, Some(Stopped::NothingToWorkWith)),
                "a whole batch with nothing to work with must end the walk"
            );

            let next = next_pass_start(0, true, full.len());
            let mut asked: Vec<String> = Vec::new();
            drain_queue_with(
                engine_install(),
                &rotated(&full, next),
                true,
                |ids, _ask| {
                    asked.extend_from_slice(ids);
                    reply(ids)
                },
            );

            assert!(
                asked.iter().any(|id| !blocked.contains(id)),
                "the pass after a give-up must reach the tracks behind the block"
            );
        }

        /// Scenario: the failure threshold is crossed in a final batch shorter
        /// than `BATCH`, because the count carries across batches.
        ///
        /// Expected behaviour: the walk stops with nothing to work with and
        /// nothing left unasked, rather than slicing past the queue.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_give_up_in_a_short_final_batch_leaves_nothing_unasked() {
            let _serial = serial_global_state();
            connectivity::reset();

            let full = queue(BATCH + 7);
            let mut call = 0usize;
            let walk = drain_queue_with(engine_install(), &full, true, |ids, _ask| {
                call += 1;
                ids.iter()
                    .enumerate()
                    .map(|(i, id)| {
                        let answer = if call == 1 && i < 5 {
                            Fetched::NoAltitude
                        } else {
                            Fetched::Failed(NetError::Http {
                                status: 503,
                                body: String::new(),
                            })
                        };
                        (id.clone(), answer)
                    })
                    .collect()
            });

            assert!(matches!(walk.stopped, Some(Stopped::NothingToWorkWith)));
            assert!(walk.unasked.is_empty());
        }

        /// Only a give-up moves the start. An outage and a pause say nothing
        /// about these tracks, so the next pass asks newest first again.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn only_a_give_up_moves_where_the_next_pass_starts() {
            assert_eq!(next_pass_start(0, false, 3 * BATCH), 0);
            assert_eq!(next_pass_start(2 * BATCH, false, 3 * BATCH), 0);
            assert_eq!(next_pass_start(0, true, 3 * BATCH), BATCH);
            assert_eq!(next_pass_start(BATCH, true, 3 * BATCH), 2 * BATCH);
        }

        /// A start that walks off the end wraps rather than asking nothing,
        /// and an empty queue has nowhere to start.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_start_wraps_and_an_empty_queue_stays_at_zero() {
            assert_eq!(next_pass_start(2 * BATCH, true, 3 * BATCH), 0);
            assert_eq!(next_pass_start(0, true, 0), 0);
            assert_eq!(
                next_pass_start(0, true, BATCH / 2),
                MAX_CONSECUTIVE_FAILURES % (BATCH / 2)
            );
        }

        /// A rotation changes the order and nothing else: every track is
        /// still walked exactly once.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_rotation_keeps_every_track_exactly_once() {
            let full = queue(3 * BATCH);
            for start in [0, 1, BATCH, 3 * BATCH - 1, 3 * BATCH, 7 * BATCH] {
                let walked = rotated(&full, start);
                assert_eq!(walked.len(), full.len(), "start {}", start);
                let mut sorted = walked.clone();
                sorted.sort();
                let mut expected = full.clone();
                expected.sort();
                assert_eq!(sorted, expected, "start {}", start);
                assert_eq!(walked[0], full[start % full.len()], "start {}", start);
            }
            assert!(rotated(&[], 3).is_empty());
        }

        /// An offline nobody refreshed is a missed push, not a fact. Rust
        /// refusing work on a live connection is worse than never knowing, so
        /// the state expires and the walk goes back to trying.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_stale_offline_reads_as_try_rather_than_do_not() {
            let _serial = serial_global_state();
            connectivity::reset();
            connectivity::set_online_at(false, SystemTime::now() - connectivity::STALE_AFTER);

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(2 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                answer(ids)
            });

            assert_eq!(asked, 2 * BATCH, "a state this old must not refuse work");
            assert!(walk.stopped.is_none());

            connectivity::reset();
        }

        /// The window is the backgrounded-only fallback, so it has to outlive
        /// the ladder that runs while backgrounded. A push aged by the resting
        /// rung is the ordinary case for a device left offline, and it must
        /// still refuse: an expiry that lands first spends every resting pass
        /// asking a network the device already said was gone.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_offline_still_refuses_at_the_ladders_resting_rung() {
            let _serial = serial_global_state();
            connectivity::reset();
            let resting = *RESUME_WAITS.last().expect("the ladder has rungs");
            connectivity::set_online_at(false, SystemTime::now() - resting);

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(2 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                answer(ids)
            });

            assert_eq!(asked, 0, "a push younger than the resting rung is a fact");
            assert!(walk.stopped.is_some());

            connectivity::reset();
        }

        /// The walk-level read is the one that saves the queue, but a start
        /// that already knows there is no network should not spawn a thread
        /// to find out. Credentials are set here because the start declines
        /// without one anyway, which would hide what is being measured.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_start_declines_while_offline_and_goes_ahead_once_it_is_back() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            let _creds = crate::objects::test_credentials();

            connectivity::set_online(false);
            assert!(
                !start_elevation_backfill().started(),
                "a fresh offline must not spawn a pass"
            );
            assert!(
                !BACKFILL.running.load(Ordering::SeqCst),
                "and must not leave the run flag claimed"
            );

            connectivity::reset();
            assert!(
                start_elevation_backfill().started(),
                "a never-pushed state has to behave exactly as it did before"
            );

            connectivity::reset();
            drain_backfill();
            drain_detection();
            // The pass runs detached and holds detection suspended for its
            // whole life. Returning while it still runs leaks that suspension
            // into whichever test takes the crate lock next, and every start
            // there is refused.
            assert!(
                !BACKFILL.running.load(Ordering::SeqCst),
                "the pass must be finished before the test releases the crate lock"
            );
            assert!(
                !detection_suspended(),
                "the pass's suspension must not outlive the test"
            );
        }

        /// A true from the start has to mean the slot is held, not that a
        /// thread will claim it shortly. Otherwise a second start in that
        /// window spawns a second pass, and a test that waits on the slot
        /// sees it free and returns while the pass is still to come.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_start_that_went_ahead_holds_the_slot_before_it_returns() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            let _creds = crate::objects::test_credentials();

            assert!(start_elevation_backfill().started());
            assert!(
                BACKFILL.running.load(Ordering::SeqCst),
                "the run flag must be claimed by the time the start reports true"
            );
            assert!(
                !start_elevation_backfill().started(),
                "a second start while the first is in flight must be refused"
            );

            drain_backfill();
            drain_detection();
            assert!(!BACKFILL.running.load(Ordering::SeqCst));
            assert!(!detection_suspended());
        }

        /// Scenario: the engine opens, or a credential arrives, and nothing
        /// outside Rust asks for the backfill.
        /// Expected behaviour: an owed queue with a credential starts a pass, an
        /// empty one starts none, and the Route Matching switch off refuses.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_engine_starts_an_owed_backfill_itself() {
            use crate::objects::FfiStartOutcome;

            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            let _creds = crate::objects::test_credentials();

            assert_eq!(start_owed_work(), FfiStartOutcome::Started);
            assert!(BACKFILL.running.load(Ordering::SeqCst));

            drain_backfill();
            drain_detection();
            assert!(!detection_suspended());
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_engine_starts_nothing_for_an_empty_queue() {
            use crate::objects::FfiStartOutcome;

            let _serial = serial_global_state();
            let _tmp = init_global_engine("no_elevation_owed_launch.db");
            connectivity::reset();
            let _creds = crate::objects::test_credentials();

            assert_eq!(start_owed_work(), FfiStartOutcome::NotOwed);
            assert!(!BACKFILL.running.load(Ordering::SeqCst));
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_engine_starts_nothing_with_route_matching_off() {
            use crate::objects::FfiStartOutcome;

            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            let _creds = crate::objects::test_credentials();
            with_persistent_engine(|e| e.set_detection_enabled(false))
                .expect("engine")
                .expect("switch");

            assert_eq!(start_owed_work(), FfiStartOutcome::NotConfigured);
            assert!(!BACKFILL.running.load(Ordering::SeqCst));
        }

        /// A seeded library whose elevation is all fetched and whose stored
        /// catalogue was cut by another detector, so the detector cutover is
        /// owed and nothing holds it.
        fn owe_the_cutover_with_an_empty_elevation_queue() {
            with_persistent_engine(|e| {
                e.db.execute(
                    "UPDATE gps_tracks SET elevation_state = ?1",
                    [i64::from(crate::persistence::ELEVATION_STATE_FETCHED)],
                )
                .expect("fetch every track");
                let line: Vec<GpsPoint> = (0..8)
                    .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
                    .collect();
                e.db.execute(
                    "INSERT INTO sections
                         (id, section_type, name, sport_type, polyline_json, polyline_blob,
                          distance_meters, representative_activity_id, rep_start_index,
                          rep_end_index, geometry_source, created_at, is_user_defined,
                          bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES ('s_flat_era', 'auto', 'Flat era', 'Ride', NULL, ?1, 700.0,
                             'a0', 0, 7, 'exact', '2026-01-01T00:00:00Z', 0,
                             46.2, 46.21, 7.35, 7.36)",
                    rusqlite::params![crate::persistence::codec::serialize_track_points(&line)],
                )
                .expect("a catalogue another detector cut");
                assert!(e.cutover_is_owed());
                assert_eq!(e.elevation_backfill_remaining().expect("queue"), 0);
            })
            .expect("engine");
        }

        /// Scenario: elevation lands while the detector cutover is still owed.
        /// Expected behaviour: no ordinary detect starts, since the cutover
        /// owns the first cut.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn landed_elevation_waits_for_an_owed_cutover() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            clear_detection_handle();
            owe_the_cutover_with_an_empty_elevation_queue();
            let before = detection_workers_started();

            let landed = BackfillOutcome {
                elevated: 2,
                ..Default::default()
            };
            assert!(!fold_landed_elevation(engine_install(), &landed));
            assert_eq!(detection_workers_started(), before);
        }

        fn catalogue_method() -> Option<String> {
            with_persistent_engine(|e| e.catalogue_detection_method()).expect("engine")
        }

        /// Scenario: an upgraded library with Route Matching off has drained
        /// its elevation queue and still owes the detector cutover, and the
        /// engine opens.
        /// Expected behaviour: the cutover is not started, so its cold detect
        /// does not rewrite the catalogue behind the switch, and it stays owed
        /// for the day the switch comes back on.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_engine_starts_no_cutover_with_route_matching_off() {
            use crate::objects::FfiStartOutcome;

            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            clear_detection_handle();
            let _creds = crate::objects::test_credentials();
            owe_the_cutover_with_an_empty_elevation_queue();
            with_persistent_engine(|e| e.set_detection_enabled(false))
                .expect("engine")
                .expect("switch");
            let method = catalogue_method();

            assert_eq!(start_owed_work(), FfiStartOutcome::NotConfigured);
            assert!(!crate::persistence::cutover::cutover_running());
            assert_eq!(
                crate::persistence::cutover::start_cutover(),
                FfiStartOutcome::NotConfigured
            );
            assert!(!crate::persistence::cutover::cutover_running());
            assert_eq!(
                crate::persistence::cutover::run_cutover(),
                Ok(crate::persistence::cutover::CutoverOutcome::SwitchedOff)
            );
            assert!(!crate::persistence::cutover::cutover_running());

            assert_eq!(catalogue_method(), method);
            assert!(with_persistent_engine(|e| e.cutover_is_owed()).expect("engine"));
        }

        /// Owes the cutover with the newest slice decided and one older track
        /// still queued, so the pass has work and the cutover is ready.
        fn owe_the_cutover_with_a_decided_slice_and_an_older_queue() {
            owe_the_cutover_with_an_empty_elevation_queue();
            with_persistent_engine(|e| {
                e.db.execute(
                    "UPDATE activities SET start_date = start_date - 31536000
                      WHERE id = 'a5'",
                    [],
                )
                .expect("age one activity out of the slice");
                e.db.execute(
                    "UPDATE gps_tracks SET elevation_state = ?1 WHERE activity_id = 'a5'",
                    [i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
                )
                .expect("queue it");
                assert_eq!(e.elevation_backfill_remaining().expect("queue"), 1);
            })
            .expect("engine");
        }

        /// Wait for the cutover to have started and finished, bounded.
        fn wait_for_cutover_to_finish() -> bool {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
            while std::time::Instant::now() < deadline {
                if !with_persistent_engine(|e| e.cutover_is_owed()).expect("engine")
                    && !crate::persistence::cutover::cutover_running()
                {
                    return true;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            false
        }

        /// Scenario: a launch finds the device offline, or the download
        /// paused, while the newest slice is decided and the cutover is owed.
        /// Expected behaviour: the pass is refused with its own verdict and
        /// the cutover still runs, since it needs no network.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_refused_pass_still_starts_a_cutover_whose_slice_is_decided() {
            use crate::objects::FfiStartOutcome;

            for refusal in ["offline", "paused"] {
                let _serial = serial_global_state();
                let _tmp = seeded_global_engine();
                connectivity::reset();
                clear_detection_handle();
                let _creds = crate::objects::test_credentials();
                owe_the_cutover_with_a_decided_slice_and_an_older_queue();
                let expected = if refusal == "offline" {
                    connectivity::set_online(false);
                    FfiStartOutcome::Offline
                } else {
                    pause_elevation_backfill();
                    FfiStartOutcome::Held
                };

                assert_eq!(start_owed_work(), expected, "{refusal}");
                assert!(wait_for_cutover_to_finish(), "{refusal}: cutover never ran");

                PAUSED.store(false, Ordering::SeqCst);
                connectivity::reset();
                drain_detection();
            }
        }

        /// Scenario: a pass drains the queue and Route Matching is switched off
        /// before it hands over its re-cut.
        /// Expected behaviour: neither the cutover nor the plain re-cut starts,
        /// so the slot stays empty and the catalogue is untouched.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_drained_pass_starts_no_recut_with_route_matching_off() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            clear_detection_handle();
            with_persistent_engine(|e| e.set_detection_enabled(false))
                .expect("engine")
                .expect("switch");
            let method = catalogue_method();

            assert!(!start_final_detect(engine_install()));
            assert!(!terminal_cut(engine_install()));
            owe_the_cutover_with_an_empty_elevation_queue();
            assert!(!terminal_cut(engine_install()));

            assert!(SECTION_DETECTION_HANDLE.lock_recover().is_none());
            assert!(!crate::persistence::cutover::cutover_running());
            assert_eq!(catalogue_method(), method);
            assert!(with_persistent_engine(|e| e.cutover_is_owed()).expect("engine"));
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_engine_starts_nothing_without_a_credential() {
            use crate::objects::FfiStartOutcome;

            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();

            assert_eq!(start_owed_work(), FfiStartOutcome::NotConfigured);
            assert!(!BACKFILL.running.load(Ordering::SeqCst));
        }

        /// Scenario: JavaScript hands the engine its credential after the
        /// library is open, which is the order of every launch.
        /// Expected behaviour: the credential itself starts the owed pass.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn handing_over_a_credential_starts_an_owed_backfill() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();

            crate::objects::sync::give_credentials("api_key", "secret".into(), "1".into())
                .expect("credential");
            assert!(BACKFILL.running.load(Ordering::SeqCst));

            drain_backfill();
            drain_detection();
            crate::objects::clear_test_credentials();
            assert!(!detection_suspended());
        }

        /// Scenario: the database is opened while a credential is already held,
        /// as a restore does.
        /// Expected behaviour: the open starts the owed pass.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn opening_a_library_starts_an_owed_backfill() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            let _creds = crate::objects::test_credentials();
            let path = _tmp.path().join("detection.db");
            crate::persistence::close_for_restore();
            assert!(!BACKFILL.running.load(Ordering::SeqCst));

            assert_eq!(
                crate::persistence::persistent_engine_ffi::open_if_closed(
                    path.to_string_lossy().into_owned(),
                    true
                ),
                Some(true)
            );
            assert!(BACKFILL.running.load(Ordering::SeqCst));

            drain_backfill();
            drain_detection();
            assert!(!detection_suspended());
        }

        /// Scenario: the launch trigger fires the backfill on every start and
        /// gets the same `false` for five different reasons.
        /// Expected behaviour: the start names the reason, so a caller can
        /// tell a connection that comes back from a sign-in that never will.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_refusal_names_its_reason() {
            use crate::objects::FfiStartOutcome;

            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            reset_pause();

            let no_credential = start_elevation_backfill();
            assert_eq!(no_credential, FfiStartOutcome::NotConfigured);
            assert!(
                !no_credential.is_retryable(),
                "waiting does not produce a sign-in"
            );

            let _creds = crate::objects::test_credentials();

            connectivity::set_online(false);
            let offline = start_elevation_backfill();
            assert_eq!(offline, FfiStartOutcome::Offline);
            assert!(offline.is_retryable(), "a connection comes back");
            connectivity::reset();

            pause_elevation_backfill();
            assert_eq!(start_elevation_backfill(), FfiStartOutcome::Held);
            reset_pause();

            assert_eq!(start_elevation_backfill(), FfiStartOutcome::Started);
            assert_eq!(
                start_elevation_backfill(),
                FfiStartOutcome::Busy,
                "a pass already holds the slot"
            );

            drain_backfill();
            drain_detection();
            assert!(!detection_suspended());
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_switched_off_library_starts_no_elevation_pass() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            reset_pause();
            let _creds = crate::objects::test_credentials();

            with_persistent_engine(|engine| engine.set_detection_enabled(false))
                .expect("engine")
                .expect("switch off");
            assert_eq!(start_pass(), FfiStartOutcome::NotConfigured);
            assert_eq!(start_elevation_backfill(), FfiStartOutcome::NotConfigured);
            assert!(!BACKFILL.running.load(Ordering::SeqCst));
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn switching_off_ends_the_resume_ladder() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            let mut sleeps = 0;
            let mut attempts = 0;
            resume_ladder(
                |_| {
                    sleeps += 1;
                    if sleeps == 2 {
                        with_persistent_engine(|engine| engine.set_detection_enabled(false))
                            .expect("engine")
                            .expect("switch off");
                    }
                    true
                },
                || Some(3),
                || false,
                detection_switched_off,
                || false,
                || attempts += 1,
            );
            assert_eq!(sleeps, 2);
            assert_eq!(attempts, 1);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn switching_off_between_batches_leaves_the_rest_unasked() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            reset_pause();
            let queue: Vec<_> = (0..3 * BATCH)
                .map(|n| (format!("track-{n}"), "Ride".to_string()))
                .collect();
            let mut asked = 0;
            let walk = drain_queue_with(engine_install(), &queue, true, |ids, _| {
                asked += ids.len();
                with_persistent_engine(|engine| engine.set_detection_enabled(false))
                    .expect("engine")
                    .expect("switch off");
                ids.iter()
                    .map(|id| (id.clone(), Fetched::NoAltitude))
                    .collect()
            });

            assert_eq!(asked, BATCH);
            assert!(matches!(walk.stopped, Some(Stopped::SwitchedOff)));
            assert_eq!(walk.unasked.len(), 2 * BATCH);
        }

        /// The queue running out is the job finishing. It used to arrive as
        /// the same `false` as being offline, and it is what stamps the app
        /// version and stops the trigger asking on every later launch.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_empty_queue_is_a_success() {
            use crate::objects::FfiStartOutcome;

            let _serial = serial_global_state();
            let _tmp = init_global_engine("no_elevation_owed.db");
            connectivity::reset();
            reset_pause();
            let _creds = crate::objects::test_credentials();

            let outcome = start_elevation_backfill();
            assert_eq!(outcome, FfiStartOutcome::NotOwed);
            assert!(
                !outcome.is_retryable(),
                "there is nothing later asking could add"
            );
            assert!(
                !BACKFILL.running.load(Ordering::SeqCst),
                "refusing must not leave the slot claimed"
            );
        }

        /// A stale *online* is harmless: the value is only ever a reason to
        /// refuse, so expiry can only ever open the gate, never close it.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_stale_online_still_reads_as_try() {
            let _serial = serial_global_state();
            connectivity::reset();
            connectivity::set_online_at(true, SystemTime::now() - connectivity::STALE_AFTER);

            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(BATCH), true, |ids, _ask| {
                asked += ids.len();
                answer(ids)
            });

            assert_eq!(asked, BATCH);
            assert!(walk.stopped.is_none());

            connectivity::reset();
        }
    }
    /// Scenario: a pass finished its walk with tracks the connection refused,
    /// and the ladder above the lane's own retries decides how often it asks
    /// again.
    ///
    /// Expected behaviour: the schedule is the ladder, longest last, and a
    /// wait that ends the re-asking ends it at that round. Neither is worth
    /// wall-clock time to assert, so the wait is handed in.
    mod re_asking {
        use super::*;

        fn owed(n: usize) -> Vec<(String, String)> {
            (0..n)
                .map(|i| (format!("a{}", i), "Ride".to_string()))
                .collect()
        }

        fn refused_walk(n: usize) -> Walk {
            Walk {
                outcome: BackfillOutcome::default(),
                stopped: None,
                refused: owed(n),
                unasked: Vec::new(),
            }
        }

        /// A round that refuses everything it was handed, so the ladder runs
        /// to its last rung.
        fn refuse_again(queue: &[(String, String)]) -> Walk {
            Walk {
                outcome: BackfillOutcome::default(),
                stopped: None,
                refused: queue.to_vec(),
                unasked: Vec::new(),
            }
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_re_asking_is_bounded_and_waits_longer_each_round() {
            let mut waited: Vec<Duration> = Vec::new();
            let mut asked = 0usize;

            let (outcome, stopped, still_owed) = re_ask_with(
                refused_walk(1),
                |delay| {
                    waited.push(delay);
                    true
                },
                |queue| {
                    asked += 1;
                    refuse_again(queue)
                },
            );

            assert_eq!(
                waited,
                backfill_retry_delays().to_vec(),
                "the rounds waited something other than the ladder"
            );
            assert!(
                waited.windows(2).all(|w| w[1] > w[0]),
                "each round has to wait longer than the one before it"
            );
            assert_eq!(
                asked, BACKFILL_RETRY_ROUNDS,
                "one ask per rung, and no more"
            );
            assert!(stopped.is_none());
            assert_eq!(outcome.elevated, 0);
            assert_eq!(
                still_owed.len(),
                1,
                "a track refused on every round is still owed"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_wait_that_ends_the_re_asking_stops_at_that_round() {
            let mut waited = 0usize;
            let mut asked = 0usize;

            let (_outcome, stopped, still_owed) = re_ask_with(
                refused_walk(2),
                |_delay| {
                    waited += 1;
                    waited < 2
                },
                |queue| {
                    asked += 1;
                    refuse_again(queue)
                },
            );

            assert_eq!(waited, 2, "the second rung is where the wait said stop");
            assert_eq!(
                asked, 1,
                "the round whose wait was cut short must not ask anyway"
            );
            assert!(
                stopped.is_none(),
                "a cancelled ladder is not a walk that stopped"
            );
            assert_eq!(still_owed.len(), 2, "both tracks are still owed");
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn nothing_refused_waits_for_nothing() {
            let mut waited = 0usize;
            let mut asked = 0usize;

            let (_outcome, stopped, still_owed) = re_ask_with(
                refused_walk(0),
                |_delay| {
                    waited += 1;
                    true
                },
                |queue| {
                    asked += 1;
                    refuse_again(queue)
                },
            );

            assert_eq!(waited, 0, "a pass that owes nothing must not back off");
            assert_eq!(asked, 0);
            assert!(stopped.is_none());
            assert!(still_owed.is_empty());
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_walk_that_already_stopped_is_not_re_asked() {
            let mut waited = 0usize;
            let walk = Walk {
                outcome: BackfillOutcome::default(),
                stopped: Some(Stopped::Offline),
                refused: owed(1),
                unasked: owed(2),
            };

            let (_outcome, stopped, still_owed) = re_ask_with(
                walk,
                |_delay| {
                    waited += 1;
                    true
                },
                refuse_again,
            );

            assert_eq!(waited, 0, "an offline pass must not spend the ladder");
            assert!(matches!(stopped, Some(Stopped::Offline)));
            assert_eq!(
                still_owed.len(),
                1,
                "a stopped walk hands back what it was refused, and its unasked \
                 tracks stay where the caller left them"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_round_that_stops_ends_the_ladder_where_it_stands() {
            let mut waited = 0usize;
            let mut asked = 0usize;

            let (_outcome, stopped, still_owed) = re_ask_with(
                refused_walk(3),
                |_delay| {
                    waited += 1;
                    true
                },
                |queue| {
                    asked += 1;
                    Walk {
                        outcome: BackfillOutcome::default(),
                        stopped: Some(Stopped::Offline),
                        refused: queue[..1].to_vec(),
                        unasked: queue[1..].to_vec(),
                    }
                },
            );

            assert_eq!(waited, 1);
            assert_eq!(
                asked, 1,
                "the ladder must not climb past a round that stopped"
            );
            assert!(matches!(stopped, Some(Stopped::Offline)));
            assert_eq!(
                still_owed.len(),
                3,
                "what a stopped round never asked about is still owed"
            );
        }
    }

    /// Scenario: a pass ended partial because the connection went away, and
    /// the ladder is sleeping on a long rung when the device comes back. The
    /// rung has to end there, not thirty minutes later, and the climb has to
    /// carry on from where it was so a flapping connection cannot pin the
    /// ladder to its first rung.
    mod online_edge {
        use super::*;
        use crate::net::connectivity;
        use std::sync::Arc;

        /// Drive the production sleep for `rungs` rungs while another thread
        /// fires offline-to-online edges until the climb ends. Every rung is a
        /// minute or more, so a rung the edge did not end outlasts the guard,
        /// which is half the shortest.
        fn climb_through_edges(
            rungs: usize,
            remaining: impl Fn() -> Option<u64> + Send + 'static,
        ) -> (Vec<Duration>, usize) {
            let done = Arc::new(AtomicBool::new(false));
            let stop = Arc::clone(&done);
            let waker = std::thread::spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(10));
                    connectivity::set_online(false);
                    connectivity::set_online(true);
                }
            });
            let climbed = crate::test_globals::returns_within(
                RESUME_WAITS[0] / 2,
                "a ladder rung the edge did not end",
                move || {
                    let mut slept = Vec::new();
                    let mut attempts = 0usize;
                    resume_ladder(
                        |d| {
                            if slept.len() == rungs {
                                return false;
                            }
                            slept.push(d);
                            resume_sleep(d)
                        },
                        &remaining,
                        || false,
                        || false,
                        || false,
                        || {
                            attempts += 1;
                        },
                    );
                    (slept, attempts)
                },
            );
            done.store(true, Ordering::SeqCst);
            waker.join().unwrap();
            climbed
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_online_edge_ends_the_rung_without_waiting_it_out() {
            let _serial = serial_global_state();
            connectivity::reset();

            let (slept, attempts) = climb_through_edges(1, || Some(5));

            assert_eq!(slept, vec![RESUME_WAITS[0]]);
            assert_eq!(attempts, 1, "the pass is attempted on the edge");
            connectivity::reset();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_flapping_connection_climbs_the_ladder_rather_than_resetting_it() {
            let _serial = serial_global_state();
            connectivity::reset();

            let (slept, attempts) = climb_through_edges(3, || Some(5));

            assert_eq!(
                slept,
                RESUME_WAITS[..3].to_vec(),
                "each edge moves up a rung"
            );
            assert_eq!(attempts, 3);
            connectivity::reset();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_edge_with_nothing_outstanding_attempts_nothing() {
            let _serial = serial_global_state();
            connectivity::reset();

            let (slept, attempts) = climb_through_edges(3, || Some(0));

            assert_eq!(
                slept.len(),
                1,
                "a zero queue ends the ladder on the woken rung"
            );
            assert_eq!(attempts, 0);
            connectivity::reset();
        }
    }

    /// Scenario: an ask that settles nothing leaves the row where it is, so the
    /// derived queue offers it again on the next pass. Which answers count
    /// against the track is what decides whether the queue can ever end.
    mod attempts {
        use super::*;

        fn sort_one(result: Fetched, ask: Ask) -> (Plan, BackfillOutcome) {
            let sports = std::collections::HashMap::from([("a1", "Ride")]);
            let mut plan = Plan::default();
            let mut outcome = BackfillOutcome::default();
            plan.sort("a1".to_string(), result, ask, &sports, &mut outcome);
            (plan, outcome)
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_answer_about_the_activity_settles_it_on_the_first_ask() {
            let _serial = serial_global_state();

            let (plan, outcome) = sort_one(
                Fetched::Failed(NetError::Http {
                    status: 404,
                    body: "no such activity".to_string(),
                }),
                Ask::Elevation,
            );

            assert_eq!(
                plan.states,
                vec![("a1".to_string(), ELEVATION_STATE_UNAVAILABLE)],
                "upstream answered about this activity, so it leaves the queue now"
            );
            assert_eq!(outcome.unavailable, 1);
            assert!(plan.refused.is_empty(), "a 404 is not worth asking again");
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_whole_track_ask_that_comes_back_empty_settles_it_on_the_first_ask() {
            let _serial = serial_global_state();

            let (plan, _) = sort_one(Fetched::Empty, Ask::Track);

            assert_eq!(
                plan.states,
                vec![("a1".to_string(), ELEVATION_STATE_UNAVAILABLE)],
                "the coordinates were asked for and none came back, which is the last ask there is"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn pushback_and_outages_keep_the_row_for_a_retry() {
            let _serial = serial_global_state();

            for e in [
                NetError::RateLimited,
                NetError::Http {
                    status: 503,
                    body: String::new(),
                },
            ] {
                let (plan, _) = sort_one(Fetched::Failed(e), Ask::Elevation);
                assert!(plan.states.is_empty(), "the row stays UNKNOWN");
                assert_eq!(plan.refused.len() + plan.deferred.len(), 1);
            }
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_connection_that_is_gone_says_nothing_about_the_activity() {
            let _serial = serial_global_state();

            let (plan, _) = sort_one(
                Fetched::Failed(NetError::Transport("connection reset".to_string())),
                Ask::Elevation,
            );

            assert!(
                plan.states.is_empty(),
                "a track must never be retired for the network being down"
            );
            assert_eq!(plan.refused.len(), 1, "it is worth asking again instead");
        }
    }

    /// Scenario: the athlete pauses the download from Settings. The pass in
    /// flight ends at its next batch boundary, and nothing starts another in
    /// this process: not the launch trigger, not the ladder.
    mod paused {
        use super::*;
        use crate::net::connectivity;

        fn queue(n: usize) -> Vec<(String, String)> {
            (0..n)
                .map(|i| (format!("p{}", i), "Ride".to_string()))
                .collect()
        }

        fn answer(ids: &[String]) -> Vec<(String, Fetched)> {
            ids.iter()
                .map(|id| (id.clone(), Fetched::NoAltitude))
                .collect()
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_pause_between_batches_ends_the_walk_with_no_further_fetches() {
            let _serial = serial_global_state();
            let _previous = seeded_global_engine();
            with_persistent_engine(|engine| engine.set_detection_enabled(false))
                .expect("engine")
                .expect("switch off");
            let _current = init_global_engine("pause_between_batches.db");
            connectivity::reset();
            reset_pause();

            let completed_before = BACKFILL.completed.load(Ordering::Relaxed);
            let mut asked = 0usize;
            let walk = drain_queue_with(engine_install(), &queue(3 * BATCH), true, |ids, _ask| {
                asked += ids.len();
                pause_elevation_backfill();
                answer(ids)
            });

            assert_eq!(
                asked, BATCH,
                "the batch in flight finishes, the next never starts"
            );
            assert!(matches!(walk.stopped, Some(Stopped::Paused)));
            assert_eq!(walk.unasked.len(), 2 * BATCH, "the rest is still owed");
            assert_eq!(
                BACKFILL.completed.load(Ordering::Relaxed) - completed_before,
                BATCH as u32,
                "the in-flight batch reaches the completion counter"
            );

            reset_pause();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_pause_with_no_pass_in_flight_reads_as_paused_at_once() {
            let _serial = serial_global_state();
            reset_pause();
            set_phase(BACKFILL_PHASE_PARTIAL);

            assert!(
                !BACKFILL.running.load(Ordering::SeqCst),
                "nothing was running to stop"
            );

            pause_elevation_backfill();
            assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PAUSED);
            assert!(elevation_backfill_paused());

            reset_pause();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_start_that_meets_the_pause_leaves_the_phase_paused() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            reset_pause();
            set_phase(BACKFILL_PHASE_PARTIAL);

            // A start holds the slot while it checks, and a pause landing in
            // that window sees a run in flight and leaves the phase to it.
            let slot = RunGuard::claim().expect("the slot is free");
            pause_elevation_backfill();
            assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PARTIAL);
            drop(slot);

            assert!(matches!(start_pass(), FfiStartOutcome::Held));
            assert_eq!(
                backfill_progress().phase,
                BACKFILL_PHASE_PAUSED,
                "the start that declines for the pause is the one left to say so"
            );

            reset_pause();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_resume_lifts_the_pause_without_a_new_process() {
            let _serial = serial_global_state();
            reset_pause();
            set_phase(BACKFILL_PHASE_PARTIAL);

            pause_elevation_backfill();
            assert!(elevation_backfill_paused());
            assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PAUSED);

            assert!(
                resume_elevation_backfill(),
                "a paused install had a pause to lift"
            );
            assert!(
                !elevation_backfill_paused(),
                "the flag is the pause, so it has to clear"
            );
            assert_ne!(
                backfill_progress().phase,
                BACKFILL_PHASE_PAUSED,
                "a resumed install must not still read paused"
            );

            reset_pause();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_resume_with_no_pause_to_lift_changes_nothing() {
            let _serial = serial_global_state();
            reset_pause();
            set_phase(BACKFILL_PHASE_PARTIAL);

            assert!(!resume_elevation_backfill(), "there was no pause to lift");
            assert_eq!(backfill_progress().phase, BACKFILL_PHASE_PARTIAL);

            reset_pause();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_resumed_install_starts_a_pass_again() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            reset_pause();

            pause_elevation_backfill();
            assert!(!start_pass().started(), "a paused install starts no pass");

            resume_elevation_backfill();
            assert!(!elevation_backfill_paused());

            reset_pause();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_paused_start_attempts_nothing_even_with_work_outstanding() {
            let _serial = serial_global_state();
            let _tmp = seeded_global_engine();
            connectivity::reset();
            reset_pause();
            assert!(
                matches!(
                    with_persistent_engine(|engine| engine.elevation_backfill_remaining()),
                    Some(Ok(n)) if n > 0
                ),
                "the fixture has to hold work, or the refusal proves nothing"
            );

            pause_elevation_backfill();
            assert!(!start_pass().started(), "a paused install starts no pass");
            assert!(!pass_running(), "and holds no slot");

            reset_pause();
        }
    }

    /// Scenario: the crate unwinds on panic and the panic hook logs rather
    /// than aborting, so a panic anywhere inside the climb runs past the line
    /// that clears the flag. The ladder would then be armed for the life of
    /// the process and the elevation resume dead with it.
    mod resume_slot {
        use super::*;

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_panicking_climb_releases_the_slot() {
            let _serial = serial_global_state();
            RESUME_ARMED.store(false, Ordering::SeqCst);

            let climb = spawn_resume_ladder(|| panic!("resume_ladder")).expect("the slot was free");
            assert!(climb.join().is_err(), "the climb panicked");

            assert!(
                !RESUME_ARMED.load(Ordering::SeqCst),
                "a panicked climb left the ladder armed for the process"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_climb_that_returns_releases_the_slot() {
            let _serial = serial_global_state();
            RESUME_ARMED.store(false, Ordering::SeqCst);

            spawn_resume_ladder(|| {})
                .expect("the slot was free")
                .join()
                .expect("the climb returned");

            assert!(!RESUME_ARMED.load(Ordering::SeqCst));
        }

        /// One ladder at a time: the second arm joins the climb that is
        /// already running rather than laying a parallel one.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_second_arm_is_refused_while_one_climbs() {
            let _serial = serial_global_state();
            RESUME_ARMED.store(false, Ordering::SeqCst);

            let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
            let first = spawn_resume_ladder(move || {
                release_rx.recv().ok();
            })
            .expect("the slot was free");

            assert!(
                spawn_resume_ladder(|| {}).is_none(),
                "a second ladder was laid beside the first"
            );

            release_tx.send(()).unwrap();
            first.join().unwrap();

            assert!(
                spawn_resume_ladder(|| {})
                    .expect("the slot was free again")
                    .join()
                    .is_ok()
            );
        }

        /// The slot is released after a panic, so the next arm gets it. A flag
        /// cleared but a ladder nobody can lay again is the same outage.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_next_arm_after_a_panic_gets_the_slot() {
            let _serial = serial_global_state();
            RESUME_ARMED.store(false, Ordering::SeqCst);

            let _ = spawn_resume_ladder(|| panic!("resume_ladder"))
                .expect("the slot was free")
                .join();

            let second = spawn_resume_ladder(|| {}).expect("the slot was free again");
            second.join().expect("the second climb returned");
            assert!(!RESUME_ARMED.load(Ordering::SeqCst));
        }
    }
}

#[cfg(test)]
#[path = "tests/elevation_auth.rs"]
mod auth_tests;

#[cfg(test)]
#[path = "tests/staged_cut.rs"]
mod staged_cut_tests;

#[cfg(test)]
#[path = "tests/elevation_wide.rs"]
mod wide_tests;

#[cfg(test)]
#[path = "tests/elevation_source.rs"]
mod source_tests;

/// Scenario: a climbing best keeps to the corrected series, so every track the
/// backfill writes, and every track it wrote before the engine recorded the
/// series, has to say which series its points carry.
///
/// Expected behaviour: the reducers keep the series `parse_streams` chose, a
/// pass records it with the points, and the walk over older tracks records it
/// only when the points carry what upstream answers with.
#[cfg(test)]
mod series {
    use super::*;
    use crate::net::connectivity;
    use crate::persistence::{
        ELEVATION_SOURCE_CORRECTED, ELEVATION_SOURCE_DEVICE, ELEVATION_SOURCE_UNKNOWN,
        ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNKNOWN,
    };
    use crate::test_globals::{init_global_engine, serial_global_state};
    use tempfile::TempDir;

    const POINTS: usize = 8;

    fn line(seed: f64) -> Vec<GpsPoint> {
        (0..POINTS)
            .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
            .collect()
    }

    fn heights(base: f64) -> Vec<f64> {
        (0..POINTS).map(|i| base + i as f64 * 1.3).collect()
    }

    fn elevate(points: &[GpsPoint], series: &[f64]) -> Vec<GpsPoint> {
        points
            .iter()
            .zip(series)
            .map(|(p, e)| GpsPoint::with_elevation(p.latitude, p.longitude, *e))
            .collect()
    }

    fn parsed(fixed: bool) -> ParsedStreams {
        ParsedStreams {
            latlng: line(0.0)
                .iter()
                .map(|p| [p.latitude, p.longitude])
                .collect(),
            altitude: heights(500.0),
            altitude_is_fixed: fixed,
            ..ParsedStreams::default()
        }
    }

    /// A library holding each named track, stored flat.
    fn library(ids: &[&str]) -> TempDir {
        let tmp = init_global_engine("elevation_series.db");
        connectivity::reset();
        reset_pause();
        with_persistent_engine(|engine| {
            for (i, id) in ids.iter().enumerate() {
                engine
                    .add_activity(id.to_string(), line(i as f64 * 0.01), "Ride".into())
                    .expect("add activity");
            }
        })
        .expect("engine");
        tmp
    }

    /// A library of tracks a build before the column fetched elevation for:
    /// elevated, fetched, and of unknown series.
    fn fetched_library(ids: &[&str]) -> TempDir {
        let tmp = library(&[]);
        with_persistent_engine(|engine| {
            for (i, id) in ids.iter().enumerate() {
                let flat = line(i as f64 * 0.01);
                engine
                    .add_activity(
                        id.to_string(),
                        elevate(&flat, &heights(500.0)),
                        "Ride".into(),
                    )
                    .expect("add activity");
            }
            let states: Vec<(String, u8)> = ids
                .iter()
                .map(|id| (id.to_string(), ELEVATION_STATE_FETCHED))
                .collect();
            engine.record_elevation_state(&states).expect("state");
        })
        .expect("engine");
        tmp
    }

    fn source(id: &str) -> u8 {
        with_persistent_engine(|e| e.elevation_source_of_track(id))
            .expect("engine")
            .expect("stored")
    }

    fn state(id: &str) -> u8 {
        let state: i64 = with_persistent_engine(|e| {
            e.db.query_row(
                "SELECT elevation_state FROM gps_tracks WHERE activity_id = ?1",
                params![id],
                |row| row.get(0),
            )
        })
        .expect("engine")
        .expect("stored");
        u8::try_from(state).expect("a state")
    }

    fn blob(id: &str) -> Vec<u8> {
        with_persistent_engine(|e| {
            e.db.query_row(
                "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
                params![id],
                |row| row.get(0),
            )
        })
        .expect("engine")
        .expect("blob")
    }

    fn owed() -> Vec<String> {
        with_persistent_engine(|e| e.tracks_owed_elevation_source())
            .expect("engine")
            .expect("queue")
    }

    fn walk(answer: impl Fn(&str) -> Fetched) -> SourceWalk {
        let queue = owed();
        resolve_sources_with(
            engine_install(),
            &queue,
            || true,
            |ids| ids.iter().map(|id| (id.clone(), answer(id))).collect(),
        )
    }

    #[test]
    fn the_reducers_keep_the_series_parse_streams_chose() {
        assert!(matches!(
            reduce(parsed(true)),
            Fetched::Elevated(_, ElevationSeries::Corrected, _)
        ));
        assert!(matches!(
            reduce(parsed(false)),
            Fetched::Elevated(_, ElevationSeries::Device, _)
        ));
        assert!(matches!(
            reduce_altitudes(Some(parsed(true))),
            Fetched::Altitudes(_, ElevationSeries::Corrected)
        ));
        assert!(matches!(
            reduce_altitudes(Some(parsed(false))),
            Fetched::Altitudes(_, ElevationSeries::Device)
        ));
    }

    /// Scenario: one track takes the splice from the device series, the other
    /// was re-processed upstream and comes back whole with the corrected one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pass_records_the_series_of_each_track_it_elevates() {
        let _serial = serial_global_state();
        let _dir = library(&["spliced", "replaced"]);
        let queue: Vec<(String, String)> = ["spliced", "replaced"]
            .iter()
            .map(|id| (id.to_string(), "Ride".to_string()))
            .collect();

        drain_queue_with(engine_install(), &queue, true, |ids, ask| {
            ids.iter()
                .map(|id| {
                    let answer = match (id.as_str(), ask) {
                        ("spliced", _) => {
                            Fetched::Altitudes(heights(700.0), ElevationSeries::Device)
                        }
                        (_, Ask::Elevation) => {
                            Fetched::Altitudes(vec![1.0; POINTS + 2], ElevationSeries::Device)
                        }
                        (_, Ask::Track | Ask::Wide) => Fetched::Elevated(
                            elevate(&line(0.01), &heights(800.0)),
                            ElevationSeries::Corrected,
                            Vec::new(),
                        ),
                    };
                    (id.clone(), answer)
                })
                .collect()
        });

        assert_eq!(state("spliced"), ELEVATION_STATE_FETCHED);
        assert_eq!(source("spliced"), ELEVATION_SOURCE_DEVICE);
        assert_eq!(state("replaced"), ELEVATION_STATE_FETCHED);
        assert_eq!(source("replaced"), ELEVATION_SOURCE_CORRECTED);
    }

    /// Only a fetched track of unknown series is owed the read. A track still
    /// owed elevation goes through the backfill, and one whose series is known
    /// has nothing to settle.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_series_queue_holds_only_fetched_tracks_of_unknown_series() {
        let _serial = serial_global_state();
        let _dir = fetched_library(&["owed", "known", "demo-ride"]);
        with_persistent_engine(|e| {
            e.add_activity("flat".into(), line(0.5), "Ride".into())
                .expect("add flat");
            e.record_elevation_source(&[("known".to_string(), ELEVATION_SOURCE_CORRECTED)])
                .expect("source");
        })
        .expect("engine");

        assert_eq!(owed(), vec!["owed".to_string()]);
    }

    /// Scenario: upstream answers with the series the stored points carry.
    /// Expected behaviour: the series is recorded and not a byte of the track
    /// moves.
    #[test]
    fn a_track_carrying_the_answered_series_records_it_and_keeps_its_points() {
        let _serial = serial_global_state();
        let _dir = fetched_library(&["valley"]);
        let before = blob("valley");

        let walked = walk(|_| Fetched::Altitudes(heights(500.0), ElevationSeries::Device));

        assert_eq!(walked.recorded, 1);
        assert_eq!(source("valley"), ELEVATION_SOURCE_DEVICE);
        assert_eq!(state("valley"), ELEVATION_STATE_FETCHED);
        assert_eq!(blob("valley"), before, "the points are left as they are");
        assert!(owed().is_empty());
    }

    /// Scenario: upstream now answers with a series the stored points do not
    /// carry, so which one they hold cannot be told.
    /// Expected behaviour: the track goes back to the elevation queue, whose
    /// splice writes the series a fresh ingest would choose and records it.
    #[test]
    fn a_track_carrying_another_series_is_handed_back_to_the_backfill() {
        let _serial = serial_global_state();
        let _dir = fetched_library(&["ridge"]);

        let walked = walk(|_| Fetched::Altitudes(heights(900.0), ElevationSeries::Corrected));

        assert_eq!(walked.handed_back, 1);
        assert_eq!(state("ridge"), ELEVATION_STATE_UNKNOWN);
        assert_eq!(source("ridge"), ELEVATION_SOURCE_UNKNOWN);
        let queued = with_persistent_engine(|e| e.tracks_missing_elevation())
            .expect("engine")
            .expect("queue");
        assert_eq!(queued, vec![("ridge".to_string(), "Ride".to_string())]);
        assert!(owed().is_empty());
    }

    /// Scenario: upstream answers about the activity with no altitude to
    /// compare, on every pass.
    /// Expected behaviour: each answer counts against the track, which leaves
    /// the series queue at the limit and stays unknown and fetched.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_track_upstream_never_answers_for_leaves_the_series_queue() {
        let _serial = serial_global_state();
        let _dir = fetched_library(&["quiet"]);

        for asked in 1..=ELEVATION_ATTEMPT_LIMIT {
            assert_eq!(owed(), vec!["quiet".to_string()], "owed before ask {asked}");
            let walked = walk(|_| Fetched::NoAltitude);
            assert_eq!(walked.unanswered, 1);
        }

        assert!(owed().is_empty());
        assert_eq!(source("quiet"), ELEVATION_SOURCE_UNKNOWN);
        assert_eq!(state("quiet"), ELEVATION_STATE_FETCHED);
    }

    /// A refused connection and a rejected credential say nothing about the
    /// track, so neither counts against it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_ask_counts_nothing_and_a_rejected_credential_stops_the_walk() {
        let _serial = serial_global_state();
        let _dir = fetched_library(&["offline"]);

        let walked = walk(|_| Fetched::Failed(NetError::Transport("reset".into())));
        assert_eq!(walked, SourceWalk::default());
        assert!(!walked.unauthorized);

        let walked = walk(|_| Fetched::Failed(NetError::Unauthorized));
        assert!(walked.stopped);
        assert!(walked.unauthorized);
        assert_eq!(owed(), vec!["offline".to_string()], "still owed");
        assert_eq!(source("offline"), ELEVATION_SOURCE_UNKNOWN);
    }
}
