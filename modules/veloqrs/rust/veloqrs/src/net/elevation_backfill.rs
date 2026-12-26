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

mod reduce;
mod sources;
use crate::net::backfill_pass::{self, BATCH, Ended, PassState, Ran};
use crate::net::governor::{Lane, UPGRADE_DAY_BACKFILL_SHARE};
use crate::net::intervals::endpoints::{DEFAULT_STREAM_TYPES, TRACK_STREAM_TYPES};
use crate::net::source::Source;
use crate::net::transport::{FailedAsk, NetError, Transport};
use crate::net::types::{
    ParsedStreams, StreamDto, TrackClock, parse_streams, storable_series, track_clock, track_times,
};
use crate::net::{LiveSource, live_source};
use crate::objects::detection::wait_on_slot;
use crate::observer::Announcement;
use crate::persistence::cutover::CutoverOutcome;
use crate::persistence::job_runs::{BackgroundJob, FfiRunEnd, RunItem, RunItemRole, RunOutcome};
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
use crate::threads::JobSlot;
use reduce::*;
use rusqlite::{Result as SqlResult, params};
pub use sources::*;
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

mod resume;
pub use resume::*;

// ============================================================================
// Phases
// ============================================================================

/// No backfill has run in this process.
pub const BACKFILL_PHASE_IDLE: crate::ffi::FfiElevationBackfillPhase =
    crate::ffi::FfiElevationBackfillPhase::Idle;
/// Downloading tracks.
pub const BACKFILL_PHASE_FETCHING: crate::ffi::FfiElevationBackfillPhase =
    crate::ffi::FfiElevationBackfillPhase::Fetching;
/// The pass finished and nothing is outstanding.
pub const BACKFILL_PHASE_COMPLETE: crate::ffi::FfiElevationBackfillPhase =
    crate::ffi::FfiElevationBackfillPhase::Complete;
/// The pass finished but some activities still lack elevation, so a later run
/// has work. Distinct from `complete` because the queue is not empty.
pub const BACKFILL_PHASE_PARTIAL: crate::ffi::FfiElevationBackfillPhase =
    crate::ffi::FfiElevationBackfillPhase::Partial;
/// The pass could not proceed at all: no credential, a rejected credential, or
/// an unreadable queue.
pub const BACKFILL_PHASE_FAILED: crate::ffi::FfiElevationBackfillPhase =
    crate::ffi::FfiElevationBackfillPhase::Failed;
/// The athlete paused the download. Nothing runs until the app is reopened.
pub const BACKFILL_PHASE_PAUSED: crate::ffi::FfiElevationBackfillPhase =
    crate::ffi::FfiElevationBackfillPhase::Paused;
/// intervals.icu refused, or the request budget deferred, the download. The
/// rows it did not reach are owed, and the engine resumes it when the refusal
/// lifts.
pub const BACKFILL_PHASE_WAITING: crate::ffi::FfiElevationBackfillPhase =
    crate::ffi::FfiElevationBackfillPhase::Waiting;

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
    pass: PassState<crate::ffi::FfiElevationBackfillPhase>,
    detects: AtomicU32,
}

impl std::ops::Deref for BackfillState {
    type Target = PassState<crate::ffi::FfiElevationBackfillPhase>;
    fn deref(&self) -> &Self::Target {
        &self.pass
    }
}

static BACKFILL: BackfillState = BackfillState {
    pass: PassState::new(BACKFILL_PHASE_IDLE, Announcement::BackfillPhase),
    detects: AtomicU32::new(0),
};

pub(crate) fn set_phase(phase: crate::ffi::FfiElevationBackfillPhase) {
    BACKFILL.set_phase(phase);
}

/// Settle on [`BACKFILL_PHASE_WAITING`], resuming at `at`.
fn set_waiting(at: chrono::DateTime<chrono::Utc>) {
    BACKFILL.set_waiting(at);
}

/// What a poller sees while the backfill runs and after it settles.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackfillSnapshot {
    pub phase: crate::ffi::FfiElevationBackfillPhase,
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
#[derive(Debug, Clone, Default, PartialEq, Eq)]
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
    /// The tracks each count above stands for, named in the run's detail.
    items: Vec<RunItem>,
}

impl BackfillOutcome {
    /// Tracks re-stored with elevation.
    pub(crate) fn elevate(&mut self, ids: Vec<String>) {
        self.elevated += ids.len() as u32;
        self.items.extend(
            ids.into_iter()
                .map(|id| RunItem::activity(RunItemRole::Changed, id)),
        );
    }

    /// A track upstream has no usable altitude for.
    pub(crate) fn retire(&mut self, id: impl Into<String>) {
        self.unavailable += 1;
        self.items
            .push(RunItem::activity(RunItemRole::Skipped, id).with_reason("no altitude upstream"));
    }

    /// A track upstream refused with a 403.
    pub(crate) fn withhold(&mut self, id: impl Into<String>) {
        self.withheld += 1;
        self.items
            .push(RunItem::activity(RunItemRole::Skipped, id).with_reason("withheld by upstream"));
    }

    /// Tracks whose fetch failed and stay owed.
    pub(crate) fn fail(&mut self, ids: Vec<String>) {
        self.failed += ids.len() as u32;
        self.items.extend(ids.into_iter().map(|id| {
            RunItem::activity(RunItemRole::Failed, id)
                .with_reason("fetch failed, asked again next run")
        }));
    }

    fn absorb(&mut self, next: BackfillOutcome) {
        self.queued += next.queued;
        self.elevated += next.elevated;
        self.unavailable += next.unavailable;
        self.withheld += next.withheld;
        self.failed += next.failed;
        self.items.extend(next.items);
    }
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
            crate::persistence::ride_sources::served_figures_sql!("g.activity_id")
        )
    };
}

pub(crate) use upstream_named_sql;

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
fn run_in_slot(_slot: JobSlot, install: u64, session: &LiveSource) -> BackfillRun {
    let started_at = crate::persistence::attempts::now_ms();
    let (run, stopped) = run_queue(install, session);
    settle_held_elevation(install);
    if matches!(run, BackfillRun::Finished(_)) && !stopped {
        resolve_sources(install, session);
    }
    if let BackfillRun::Finished(outcome) = &run {
        fold_landed_elevation(install, outcome);
    }
    let _ = with_persistent_engine_for(install, |engine| record_run(&engine.db, &run, started_at));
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
pub(crate) fn record_run(conn: &rusqlite::Connection, run: &BackfillRun, started_at: i64) {
    let ended = match run {
        BackfillRun::Refused => Ended::Refused,
        BackfillRun::Failed(message) => Ended::Failed(FfiRunEnd::from_error_text(message)),
        BackfillRun::Finished(outcome) => Ended::Finished(Ran {
            handled: outcome.queued,
            added: 0,
            changed: outcome.elevated,
            retired: outcome.unavailable,
            failed: outcome.failed,
        }),
    };
    let outcome_items: &[RunItem] = match run {
        BackfillRun::Finished(outcome) => &outcome.items,
        _ => &[],
    };
    backfill_pass::record_run(
        conn,
        BackgroundJob::ElevationBackfill,
        started_at,
        &ended,
        backfill_progress().phase,
        (BACKFILL_PHASE_PAUSED, RunOutcome::Paused),
        &outcome_items,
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
    let _mark = crate::persistence::job_now::begin(BackgroundJob::ElevationBackfill);
    log::warn!("[Elevation] backfill starting over {} tracks", queue.len());

    let _suspend = suspend_detection();

    let (walk, staged_cut) = drain_staged(install, session, &queue);
    let (mut outcome, stopped, owed) = re_ask(install, session, walk);
    read_for(install, settle_upgrade_day);
    outcome.detects_started = u32::from(staged_cut);
    // Whatever is still owed was asked and refused, so it is this pass's
    // failure count. Stored rather than added: the gauge counted every refusal
    // as it happened, and a track that landed on a later round is not one.
    outcome.fail(owed.iter().map(|(id, _)| id.clone()).collect());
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

mod drain;
pub(crate) use drain::*;

mod store;
use store::*;

mod start;
pub use start::*;

#[cfg(test)]
#[path = "tests/elevation_backfill.rs"]
mod tests;

#[cfg(test)]
#[path = "tests/staged_cut.rs"]
mod staged_cut_tests;

#[cfg(test)]
#[path = "tests/elevation_wide.rs"]
mod wide_tests;

#[cfg(test)]
#[path = "tests/elevation_series.rs"]
mod series;
