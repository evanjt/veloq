//! One-shot fetch of the elevation every stored track is missing.
//!
//! The coordinates are already on the device, so the pass asks for the two
//! altitude series alone, about a fifth of the bytes the whole track costs,
//! and splices the one the device recorded onto the points already stored. A
//! track upstream holds only a corrected series for has no elevation. Nothing about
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
//! answers do not allow it for keeps the elevation-only ask: a series
//! download the athlete has not agreed to is never made.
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
//! Every track the pass writes names the series its elevation is in
//! `elevation_source`. A track an earlier build stored on the corrected series,
//! or before that column existed, is owed the recorded one, and once a pass has
//! run its queue it settles each of those. A track whose recorded series the
//! store holds takes it with no request, and the rest are asked for once, with
//! the same elevation-only read. Points that carry the recorded series keep
//! every byte and gain the name. Points that carry something else take it in
//! place. Neither enters this queue, which would hold detection and end in a
//! cold re-cut; only a track whose sample count no longer matches upstream goes
//! back to it.
//!
//! The athlete can pause the download. The pause lives for the process and
//! nowhere else: the pass in flight ends at its next batch boundary, no start
//! in this process is accepted, and the next launch begins unpaused with no
//! code to clear it, so a forgotten pause can never strand the migration.

use crate::net::backfill_pass::{self, BATCH, Ended, PassState, Ran, RunGuard};
use crate::net::governor::{Lane, UPGRADE_DAY_BACKFILL_SHARE};
use crate::net::intervals::endpoints::{DEFAULT_STREAM_TYPES, TRACK_STREAM_TYPES};
use crate::net::source::Source;
use crate::net::transport::{NetError, Transport};
use crate::net::types::{
    ParsedStreams, StreamDto, TrackClock, parse_streams, storable_series, track_clock, track_times,
};
use crate::net::{LiveSource, live_source};
use crate::objects::detection::wait_on_slot;
use crate::observer::Announcement;
use crate::persistence::cutover::CutoverOutcome;
use crate::persistence::job_runs::{BackgroundJob, RunOutcome};
use crate::persistence::persistent_engine_ffi::SECTION_DETECTION_HANDLE;
use crate::persistence::sections::detection_slot::SlotWait;
use crate::persistence::settings::detection_switched_off;
use crate::persistence::start::FfiStartOutcome;
use crate::persistence::{
    ELEVATION_STATE_UNAVAILABLE, ELEVATION_STATE_WITHHELD, ElevationSeries, PersistentEngine,
    SourceSettled, elevation_source_of, engine_install, suspend_detection, with_persistent_engine,
    with_persistent_engine_for,
};
use crate::poison::Recover;
use rusqlite::{Result as SqlResult, params};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::time::Duration;
use tracematch::GpsPoint;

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
    resume_ladder_with_hold(
        sleep,
        remaining,
        offline,
        paused_or_switched_off,
        engine_gone,
        || false,
        attempt,
    );
}

/// The ladder, holding every attempt while the downloads are held.
///
/// `held` answers whether a refusal, the backfill's deferral or a low pool
/// figure holds the downloads. The ladder is the outage backoff only: its waits
/// are its own rungs, and a rung that lands inside a hold sends nothing. The
/// resume sleeper is the one waker for a refusal that lifts.
pub fn resume_ladder_with_hold(
    mut sleep: impl FnMut(Duration) -> bool,
    mut remaining: impl FnMut() -> Option<u64>,
    mut offline: impl FnMut() -> bool,
    mut paused_or_switched_off: impl FnMut() -> bool,
    mut engine_gone: impl FnMut() -> bool,
    mut held: impl FnMut() -> bool,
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
        if !sleep(rung) {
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
        // A rung inside a hold sends nothing: the sleeper restarts the
        // downloads when the hold lifts.
        if held() {
            continue;
        }
        attempt();
    }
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
        && crate::error::with_reader(current_series_permission)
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
        resume_ladder_with_hold(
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
            || crate::net::resume::downloads_hold().is_some(),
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
    pass: PassState,
    detects: AtomicU32,
}

impl std::ops::Deref for BackfillState {
    type Target = PassState;
    fn deref(&self) -> &PassState {
        &self.pass
    }
}

static BACKFILL: BackfillState = BackfillState {
    pass: PassState::new(BACKFILL_PHASE_IDLE, Announcement::BackfillPhase),
    detects: AtomicU32::new(0),
};

pub(crate) fn set_phase(phase: &'static str) {
    BACKFILL.set_phase(phase);
}

/// Settle on [`BACKFILL_PHASE_WAITING`], resuming at `at`.
fn set_waiting(at: chrono::DateTime<chrono::Utc>) {
    BACKFILL.set_waiting(at);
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
    let (phase, resumes_at_ms) = BACKFILL.phase();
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

/// A ride no connected intervals.icu holder names is not owed: it waits for
/// its upload, or for its source, rather than spending attempts on a 404.
/// That is `ride_sources::named_upstream_exists_sql`.
///
/// A demo key is never owed. Demo mode seeds its tracks on the device with no
/// altitude and no credential to ask with, so counting them would hold
/// detection and the cutover on a queue nothing can ever drain.
macro_rules! upstream_named_sql {
    () => {
        concat!(
            "g.activity_id NOT LIKE 'demo-%'
                AND ",
            crate::persistence::ride_sources::named_upstream_exists_sql!("g.activity_id"),
            "
                AND NOT EXISTS (SELECT 1 FROM activity_held_back hb
                                 WHERE hb.activity_id = g.activity_id)"
        )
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
    Ok(crate::net::sync::credentials_held() && cutover_slice_ready(conn)?)
}

/// A read on the pooled connection for the library installed as `install`, or
/// `None` once another library has replaced it. The slice read has no business
/// behind the write lock a sync page may hold.
fn read_for<R>(install: u64, read: impl FnOnce(&rusqlite::Connection) -> R) -> Option<R> {
    if engine_install() != install {
        return None;
    }
    crate::error::with_reader(read).ok()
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

/// The tracks whose elevation has not settled on what the device recorded,
/// newest first: the ones an earlier build stored on the corrected series, and
/// the ones fetched before the engine recorded which series it is. A track
/// asked [`ELEVATION_ATTEMPT_LIMIT`] times with no answer leaves it as it is,
/// so the walk can end.
const ELEVATION_SOURCE_QUEUE_SQL: &str = concat!(
    "SELECT g.activity_id
               FROM gps_tracks g
               JOIN activities a ON a.id = g.activity_id
              WHERE g.elevation_state = ?1
                AND g.elevation_source IN (?2, ?3)
                AND g.elevation_attempts < ?4
                AND ",
    upstream_named_sql!(),
    "
              ORDER BY a.start_date IS NULL, a.start_date DESC, g.activity_id"
);

/// What [`ELEVATION_SOURCE_QUEUE_SQL`] binds.
fn source_queue_params() -> [i64; 4] {
    [
        i64::from(crate::persistence::ELEVATION_STATE_FETCHED),
        i64::from(crate::persistence::ELEVATION_SOURCE_UNKNOWN),
        i64::from(crate::persistence::ELEVATION_SOURCE_CORRECTED),
        i64::from(ELEVATION_ATTEMPT_LIMIT),
    ]
}

impl PersistentEngine {
    /// Every fetched track whose elevation has not settled and is still worth
    /// asking about. Not part of the backfill queue: the points are already
    /// elevated, so nothing here holds detection or the cutover.
    pub fn tracks_owed_elevation_source(&self) -> SqlResult<Vec<String>> {
        let mut stmt = self.db.prepare(ELEVATION_SOURCE_QUEUE_SQL)?;
        let rows = stmt.query_map(source_queue_params(), |row| row.get::<_, String>(0))?;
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
    /// The recorded altitude series, to splice onto the points already stored.
    Altitudes(Vec<f64>),
    /// A whole track, re-fetched because the stored one no longer matches, and
    /// its clock when the answer carried one that fits.
    Elevated(Vec<GpsPoint>, Vec<u32>),
    /// The answer to the whole series set, coordinates included.
    Wide(WideAnswer),
    /// The response arrived and carried no usable altitude the device recorded,
    /// though it may have carried one corrected against a terrain model.
    /// Upstream has answered and the answer will not change.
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
    Fetched::Altitudes(parsed.altitude)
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
    let points = crate::net::tracks::run::parsed_points(&parsed.latlng, &parsed.altitude);
    let times = track_times(&parsed);
    Fetched::Elevated(points, times)
}

/// One track's answer to the whole series set, reduced to the index space its
/// coordinates make.
struct WideAnswer {
    /// The coordinates upstream holds, null samples dropped.
    latlng: Vec<[f64; 2]>,
    /// The altitude the device recorded, one per coordinate.
    altitude: Vec<f64>,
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
        crate::net::tracks::run::parsed_points(&self.latlng, &self.altitude)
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
        latlng: parsed.latlng,
        altitude: parsed.altitude,
        streams,
        clock,
    })
}

/// Fetch one batch, naming each activity by the id upstream knows it by. The
/// results stay keyed by the local key.
async fn fetch_batch(
    source: &impl Source,
    ids: &[String],
    ask: Ask,
    upstream: &std::collections::HashMap<String, String>,
) -> Vec<(String, Fetched)> {
    backfill_pass::fetch_batch(
        ids.iter().map(|id| (id.clone(), ())),
        upstream,
        |named, ()| async move {
            match ask {
                Ask::Elevation => match source.altitude(&named, Lane::Backfill.into()).await {
                    Ok(altitudes) => reduce_altitudes(altitudes),
                    Err(e) => Fetched::Failed(e),
                },
                Ask::Track => match source
                    .streams(&named, TRACK_STREAM_TYPES, Lane::Backfill.into())
                    .await
                {
                    Ok(parsed) => reduce(parsed),
                    Err(e) => Fetched::Failed(e),
                },
                Ask::Wide => match source
                    .stream_series(&named, DEFAULT_STREAM_TYPES, Lane::Backfill.into())
                    .await
                {
                    Ok(raw) => reduce_wide(raw),
                    Err(e) => Fetched::Failed(e),
                },
            }
        },
    )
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
    let Some(slot) = BACKFILL.claim() else {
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
/// The tracks owed the elevation their device recorded are settled after the
/// suspension has dropped: that moves no coordinate, so it holds nothing. The
/// ones whose recorded series is held need no connection and settle however the
/// pass ended. The rest are asked for by a pass that ran its queue without
/// being stopped.
fn run_in_slot(_slot: RunGuard, install: u64, session: &LiveSource) -> BackfillRun {
    let (run, stopped) = run_queue(install, session);
    settle_held_elevation(install);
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
    let ended = match run {
        BackfillRun::Refused => Ended::Refused,
        BackfillRun::Failed(_) => Ended::Failed,
        BackfillRun::Finished(outcome) => Ended::Finished(Ran {
            handled: outcome.queued,
            added: 0,
            changed: outcome.elevated,
            retired: outcome.unavailable,
            failed: outcome.failed,
        }),
    };
    backfill_pass::record_run(
        install,
        BackgroundJob::ElevationBackfill,
        &ended,
        backfill_progress().phase,
        (BACKFILL_PHASE_PAUSED, RunOutcome::Paused),
    );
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
            crate::runtime::block_on(crate::net::sync::park_auth_expired(session));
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
        Some(Stopped::Refused {
            until,
            rate_limited,
        }) => {
            let at = session
                .transport()
                .refusals_lift_at(until, rate_limited, chrono::Utc::now());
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
    /// lifts at the latest `until` a deferral named, and when a 429 was among
    /// the refusals, no earlier than the cooldown it left.
    Refused {
        until: Option<chrono::DateTime<chrono::Utc>>,
        rate_limited: bool,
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
        || crate::net::sync::still_signed_in(session.account()),
        |ids| wide_asks(install, ids),
        |ids, ask| crate::runtime::block_on(fetch_batch(session, ids, ask, &upstream)),
    )
}

/// Which of `ids` to ask for the whole series set rather than elevation
/// alone: the tracks the stream pass owes, and none at all unless the athlete's answers allow the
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
    crate::error::with_reader(|conn| {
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
            // The tracks answered beside the rejection cost budget already:
            // store whole tracks and splice the altitudes, as the whole-track
            // ask does.
            let sports: std::collections::HashMap<&str, &str> = batch
                .iter()
                .map(|(id, sport)| (id.as_str(), sport.as_str()))
                .collect();
            let mut plan = Plan::default();
            let mut owed: Vec<(String, String)> = Vec::new();
            for (id, result) in fetched {
                if matches!(result, Fetched::Failed(_)) {
                    if let Some(row) = batch.iter().find(|(b, _)| *b == id) {
                        owed.push(row.clone());
                    }
                    continue;
                }
                let ask = if asked_wide.contains(&id) {
                    Ask::Wide
                } else {
                    Ask::Elevation
                };
                plan.sort(id, result, ask, &sports, &mut outcome);
            }
            let (spliced, _, wide) = splice_batch(install, &plan.splice, &plan.wide, &sports);
            outcome.elevated += spliced + wide.elevated;
            outcome.unavailable += wide.unavailable;
            outcome.elevated += store_batch(
                install,
                &plan.store,
                &plan.states,
                &plan.sources,
                &plan.clocks,
            ) as u32;
            refused.append(&mut plan.refused);
            owed.extend_from_slice(&queue[chunk * BATCH + batch.len()..]);
            return Walk {
                outcome,
                stopped: Some(Stopped::Unauthorized),
                refused,
                unasked: owed,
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
                    rate_limited: plan.rate_limited,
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
    splice: Vec<(String, Vec<f64>)>,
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
    /// A 429 the retries ran out on was among this batch's refusals.
    rate_limited: bool,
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
            Fetched::Altitudes(altitudes) => {
                self.splice.push((id, altitudes));
                true
            }
            Fetched::Elevated(points, times) => {
                let sport = sport(&id);
                self.sources.push((
                    id.clone(),
                    elevation_source_of(&points, ElevationSeries::Device),
                ));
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
                match e {
                    NetError::Deferred { until } => {
                        self.refused_until =
                            Some(self.refused_until.map_or(until, |u| u.max(until)));
                    }
                    _ => self.rate_limited = true,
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
    splice: &[(String, Vec<f64>)],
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
        for (id, altitudes) in splice {
            match engine.splice_track_elevation(id, altitudes, ElevationSeries::Device) {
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
        crate::observer::notify(Announcement::GpsTracksMutated(mutated));
    }
    if !clocked.is_empty() {
        crate::observer::notify(Announcement::TimeStreamsStored(clocked));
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
                        ElevationSeries::Device,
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
                        let source = elevation_source_of(&points, ElevationSeries::Device);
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
    /// Tracks whose points already carried the recorded series, now named as
    /// carrying it.
    pub recorded: u32,
    /// Tracks whose points took the recorded series in place of another.
    pub restated: u32,
    /// Tracks upstream holds no recorded series for, settled as having no
    /// elevation.
    pub without: u32,
    /// Tracks whose sample count no longer matches upstream, handed back to the
    /// elevation queue.
    pub handed_back: u32,
    /// Tracks upstream answered about with nothing to settle them by, counted
    /// against them.
    pub unanswered: u32,
    /// Whether the walk ended before its list did.
    pub stopped: bool,
    /// Whether the walk ended on a rejected credential, as opposed to an
    /// offline, paused or signed-out stop.
    pub unauthorized: bool,
}

/// Settle every track whose recorded series the store holds beside the
/// corrected one it carries. Makes no request, so it runs whatever the network,
/// the credential and the pause say. Returns how many settled.
fn settle_held_elevation(install: u64) -> usize {
    let held = match with_persistent_engine_for(install, |engine| {
        engine.tracks_holding_recorded_elevation()
    }) {
        Some(Ok(held)) => held,
        Some(Err(e)) => {
            log::warn!("[Elevation] held series unreadable: {}", e);
            return 0;
        }
        None => return 0,
    };
    let mut settled = 0;
    for batch in held.chunks(BATCH) {
        let moved = with_persistent_engine_for(install, |engine| {
            let mut moved = Vec::new();
            for id in batch {
                match engine.settle_held_elevation(id) {
                    Ok(SourceSettled::Recorded | SourceSettled::Restated) => moved.push(id.clone()),
                    Ok(SourceSettled::Misfit | SourceSettled::Missing) => {}
                    Err(e) => log::warn!("[Elevation] held series of {} not settled: {}", id, e),
                }
            }
            moved
        })
        .unwrap_or_default();
        settled += moved.len();
        announce(moved, Vec::new());
    }
    if settled > 0 {
        log::info!("[Elevation] {} tracks settled from held series", settled);
    }
    settled
}

/// Settle the elevation of every fetched track that does not carry what its
/// device recorded, by asking for it.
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
    log::info!(
        "[Elevation] settling the elevation of {} tracks",
        queue.len()
    );
    let walk = resolve_sources_with(
        install,
        &queue,
        || crate::net::sync::still_signed_in(session.account()),
        |ids, ask| crate::runtime::block_on(fetch_batch(session, ids, ask, &upstream)),
    );
    log::info!(
        "[Elevation] settled: {} as stored, {} restated, {} without elevation, {} handed back, \
         {} unanswered{}",
        walk.recorded,
        walk.restated,
        walk.without,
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
        crate::runtime::block_on(crate::net::sync::park_auth_expired(session));
    }
    walk
}

/// One batch of the settle's answers, sorted by what each says about its track.
#[derive(Default)]
struct SourceAnswers {
    /// The recorded series, as it answered the ask.
    recorded: Vec<(String, Vec<f64>)>,
    /// Upstream answered and holds no recorded series.
    without: Vec<String>,
    /// Nothing came back, which the whole-track ask can tell apart.
    empty: Vec<String>,
    /// Upstream answered with nothing to settle by.
    unanswered: Vec<String>,
    /// intervals.icu or the request budget refused, which speaks for every
    /// track behind it.
    refused: bool,
    unauthorized: bool,
    /// Asks the connection lost, and whether any was answered.
    failed: usize,
    answered: bool,
}

impl SourceAnswers {
    fn sort(fetched: Vec<(String, Fetched)>) -> Self {
        let mut out = Self::default();
        for (id, result) in fetched {
            match result {
                Fetched::Failed(NetError::Unauthorized) => {
                    out.unauthorized = true;
                    continue;
                }
                // Owed and never counted against the track, and the walk
                // stops once this batch is settled.
                Fetched::Failed(e) if e.is_refusal() => {
                    out.refused = true;
                    continue;
                }
                Fetched::Failed(e) if e.is_connectivity() => {
                    out.failed += 1;
                    continue;
                }
                Fetched::Altitudes(altitudes) => out.recorded.push((id, altitudes)),
                Fetched::Elevated(points, _) => out.recorded.push((
                    id,
                    points
                        .iter()
                        .map(|p| p.elevation.unwrap_or(f64::NAN))
                        .collect(),
                )),
                Fetched::NoAltitude => out.without.push(id),
                Fetched::Empty => out.empty.push(id),
                Fetched::Wide(_) | Fetched::Failed(_) => out.unanswered.push(id),
            }
            out.answered = true;
        }
        out
    }
}

/// Write what one batch was answered, in one take of the engine, and return the
/// tracks whose recorded series covers another number of samples.
///
/// A track upstream holds no recorded series for is settled without elevation
/// when it carries the corrected one. A track whose series nothing names is
/// counted as unanswered instead: its points may be the ones the phone
/// recorded.
fn settle_answers(install: u64, answers: SourceAnswers, walk: &mut SourceWalk) -> Vec<String> {
    let SourceAnswers {
        recorded,
        without,
        mut unanswered,
        ..
    } = answers;
    let (misfits, moved) = with_persistent_engine_for(install, |engine| {
        let mut misfits = Vec::new();
        let mut moved = Vec::new();
        for (id, series) in &recorded {
            match engine.settle_elevation_source(id, series) {
                Ok(SourceSettled::Recorded) => {
                    walk.recorded += 1;
                    moved.push(id.clone());
                }
                Ok(SourceSettled::Restated) => {
                    walk.restated += 1;
                    moved.push(id.clone());
                }
                Ok(SourceSettled::Misfit) => misfits.push(id.clone()),
                Ok(SourceSettled::Missing) => {}
                Err(e) => log::warn!("[Elevation] elevation of {} not settled: {}", id, e),
            }
        }
        for id in without {
            match engine.settle_without_elevation(&id) {
                Ok(true) => {
                    walk.without += 1;
                    moved.push(id);
                }
                Ok(false) => unanswered.push(id),
                Err(e) => log::warn!("[Elevation] elevation of {} not settled: {}", id, e),
            }
        }
        if !unanswered.is_empty() {
            match engine.record_elevation_attempts(&unanswered, ELEVATION_ATTEMPT_LIMIT) {
                Ok(_) => walk.unanswered += unanswered.len() as u32,
                Err(e) => log::warn!("[Elevation] elevation asks not counted: {}", e),
            }
        }
        (misfits, moved)
    })
    .unwrap_or_default();
    // Outside the closure, so the reader this wakes is not woken into the
    // engine lock this thread still holds.
    announce(moved, Vec::new());
    misfits
}

/// The walk, with the fetch handed in. Stops where the backfill's walk stops:
/// another library installed, a sign-out, the network gone, a pause, a
/// rejected credential, or a whole batch of the connection refusing.
///
/// A series of another length, and an answer with nothing in it, are asked
/// again as a whole track. Only that ask drops the samples upstream holds no
/// position for, which the stored track left out too, so a length that still
/// differs is an activity upstream re-processed.
fn resolve_sources_with(
    install: u64,
    queue: &[String],
    mut still_signed_in: impl FnMut() -> bool,
    mut fetch: impl FnMut(&[String], Ask) -> Vec<(String, Fetched)>,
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
        let mut ask = Ask::Elevation;
        let mut ids = batch.to_vec();
        while !ids.is_empty() {
            let mut answers = SourceAnswers::sort(fetch(&ids, ask));
            if answers.unauthorized {
                walk.stopped = true;
                walk.unauthorized = true;
                return walk;
            }
            consecutive_failures = if answers.answered {
                answers.failed
            } else {
                consecutive_failures + answers.failed
            };
            let stop = answers.refused || consecutive_failures >= MAX_CONSECUTIVE_FAILURES;
            let mut again = std::mem::take(&mut answers.empty);
            if ask == Ask::Track {
                answers.unanswered.append(&mut again);
            }
            let misfits = settle_answers(install, answers, &mut walk);
            if ask == Ask::Track {
                walk.handed_back += hand_back(install, &misfits);
                ids = Vec::new();
            } else {
                again.extend(misfits);
                ids = again;
            }
            if stop {
                walk.stopped = true;
                return walk;
            }
            ask = Ask::Track;
        }
    }
    walk
}

/// Put the tracks upstream re-processed back in the elevation queue, whose pass
/// replaces each whole. Returns how many went.
fn hand_back(install: u64, ids: &[String]) -> u32 {
    if ids.is_empty() {
        return 0;
    }
    with_persistent_engine_for(install, |engine| {
        ids.iter()
            .filter(|id| match engine.hand_back_elevation(id) {
                Ok(handed) => handed,
                Err(e) => {
                    log::warn!("[Elevation] {} not handed back: {}", id, e);
                    false
                }
            })
            .count() as u32
    })
    .unwrap_or(0)
}

/// Put the settle of the unsettled tracks on a thread when nothing holds the
/// slot.
///
/// For a launch whose elevation queue is empty: a pass that runs settles them
/// itself once its queue is done, and the slot it holds refuses this. The
/// tracks whose recorded series is held settle offline, paused and signed out
/// too; the rest wait for a connection and a credential.
pub(crate) fn start_source_pass() {
    use crate::persistence::{
        ELEVATION_SOURCE_CORRECTED, ELEVATION_STATE_FETCHED, activities::HELD_ELEVATION_SQL,
    };
    let exists = |conn: &rusqlite::Connection, sql: &str, bound: &[i64]| {
        conn.query_row(
            &format!("SELECT EXISTS ({sql})"),
            rusqlite::params_from_iter(bound),
            |row| row.get::<_, bool>(0),
        )
        .unwrap_or(false)
    };
    let (held, owed) = crate::error::with_reader(|conn| {
        let held = [
            i64::from(ELEVATION_STATE_FETCHED),
            i64::from(ELEVATION_SOURCE_CORRECTED),
        ];
        (
            exists(conn, HELD_ELEVATION_SQL, &held),
            exists(conn, ELEVATION_SOURCE_QUEUE_SQL, &source_queue_params()),
        )
    })
    .unwrap_or((false, false));
    let session = (owed && !elevation_backfill_paused() && !crate::net::connectivity::is_offline())
        .then(crate::net::sync::current_session)
        .flatten()
        .and_then(Result::ok);
    if !held && session.is_none() {
        return;
    }
    let Some(slot) = BACKFILL.claim() else {
        return;
    };
    let install = engine_install();
    crate::threads::spawn_background("veloq-elev", move || {
        let _slot = slot;
        settle_held_elevation(install);
        if let Some(session) = session {
            resolve_sources(install, &session);
        }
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
    if guard.is_some() || crate::persistence::sections::detection_slot::start_window_open() {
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
    crate::persistence::sections::detection_slot::record_started_run(&slot);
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
    let before = crate::error::with_reader(pooled_elevation_backfill_remaining)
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
/// check. The tracks that do not carry what their device recorded are settled
/// last, by the pass when one runs and on a thread of its own when none does.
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
        Some(true) if crate::net::sync::current_session().is_none() => {
            crate::persistence::start::refusal_without_session_now()
        }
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
    // A track's elevation is shown and ranked whether or not Route Matching is
    // on, so this is not gated on it.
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
    let remaining = crate::error::with_reader(pooled_elevation_backfill_remaining);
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
    let Some(slot) = BACKFILL.claim() else {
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
    let Some(Ok(session)) = crate::net::sync::current_session() else {
        log::warn!("[Elevation] backfill deferred: no credential yet");
        return crate::persistence::start::refusal_without_session_now();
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
#[path = "tests/elevation_backfill.rs"]
mod tests;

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

#[cfg(test)]
#[path = "tests/elevation_series.rs"]
mod series;
