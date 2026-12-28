//! One-shot fetch of the per-metric series a library holds none of.
//!
//! An activity synced before the library kept every series downloaded only the
//! three series the track needs, and its cadence, heart rate, power and
//! temperature were never asked for. Nothing re-reads that decision for what
//! is already on the device: there is no row in `activity_streams` to find.
//! This pass is what goes back for them.
//!
//! The queue is derived, never stored: every activity with a track that has no `activity_streams` rows and has not
//! been asked [`STREAM_ATTEMPT_LIMIT`] times already. A crash or a kill costs
//! the activities in flight and nothing else, because the stored rows of the
//! ones that landed take them out of the queue on their own.
//!
//! An activity with no track joins the same queue when the census says
//! upstream holds a series for it: a strength session with heart rate, say.
//! The sync downloads only tracks, so this pass, which a settled sync starts,
//! is how such an activity's series reach the device. With no coordinates
//! there is no mask and no track to match, so its series are stored in the
//! server's own sample index with the `time` series that addresses it.
//!
//! The ask is the whole [`DEFAULT_STREAM_TYPES`] set, coordinates included,
//! even though the coordinates are already on the device. `storable_series`
//! reduces every series to the index space `latlng` defines, dropping the
//! samples whose coordinate was null, and a section addresses the stored track
//! in exactly that space. Without `latlng` in the response there is no mask to
//! reduce by, and a series stored in the server's space is offset from the
//! track by every dropped sample, silently, for every lap slice over it.
//!
//! A response whose masked length disagrees with the stored `point_count` is
//! upstream having re-processed that activity. Its series cannot be addressed
//! against the track this device holds, so nothing is stored and the ask is
//! counted. Re-ingesting the track is the elevation pass's business, not this
//! one's: moving a track's geometry invalidates the catalogue derived from it.
//!
//! Three rules make the pass terminate. An ask that settles nothing is counted
//! against the activity, so a ride recorded with no sensors leaves the queue
//! after [`STREAM_ATTEMPT_LIMIT`] passes rather than being offered for the life
//! of the install. A connection failure leaves the row untouched and uncounted,
//! so it is asked again. A 401 ends the pass outright rather than spending the
//! whole library on rejected requests.
//!
//! A sync that settles successfully starts the pass by itself when activities
//! still owe their series, and so does the detector
//! cutover's settle on an upgrade ([`autostart_stream_backfill`] decides for
//! both). It defers while the elevation backfill still owes or a cutover is
//! pending or running, so it never competes with the work the cutover waits
//! on. With Route Matching off neither of those runs, so it waits only on a
//! cutover already running. The athlete can still stop it, and
//! [`stop_stream_backfill`] takes effect at the next batch boundary. A stop
//! holds the automatic start until the athlete says yes
//! ([`release_autostart_hold`]); the Download action on the settings row starts
//! a pass regardless.

use crate::net::backfill_pass::{self, BATCH, Ended, PassState, Ran};
use crate::net::governor::Lane;
use crate::net::intervals::endpoints::{DEFAULT_STREAM_TYPES, WEATHER_STREAM_TYPES};
use crate::net::original_backfill::owed_original_bytes;
use crate::net::source::Source;
use crate::net::transport::{FailedAsk, NetError, Transport};
use crate::net::types::{
    StreamDto, TrackClock, parse_streams, storable_series, track_clock, trackless_series,
};
use crate::net::{LiveSource, live_source};
use crate::observer::Announcement;
use crate::persistence::job_runs::{BackgroundJob, FfiRunEnd, RunItem, RunItemRole, RunOutcome};
use crate::persistence::start::FfiStartOutcome;
use crate::persistence::streams::WEATHER_SERIES;
use crate::persistence::{PersistentEngine, StreamGap, engine_install, with_persistent_engine_for};
use crate::threads::JobSlot;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};

/// Consecutive failures that end the pass. One whole batch: the results inside
/// a batch arrive unordered, so reaching this means a full batch came back with
/// nothing to work with, which no partial outage produces.
pub const MAX_CONSECUTIVE_FAILURES: usize = BATCH;

/// Asks that settle nothing before an activity is retired out of the queue.
///
/// An ask settles nothing when upstream answers and the answer carries no
/// storable series: a ride with no sensors, a body that will not parse, or a
/// track upstream has since re-processed. A connection that is gone is not one
/// of these and is not counted.
pub const STREAM_ATTEMPT_LIMIT: u32 = 3;

/// Nothing is running.
pub const STREAM_PHASE_IDLE: crate::ffi::FfiStreamBackfillPhase =
    crate::ffi::FfiStreamBackfillPhase::Idle;
/// A pass is asking upstream.
pub const STREAM_PHASE_FETCHING: crate::ffi::FfiStreamBackfillPhase =
    crate::ffi::FfiStreamBackfillPhase::Fetching;
/// A pass reached the end of its queue.
pub const STREAM_PHASE_COMPLETE: crate::ffi::FfiStreamBackfillPhase =
    crate::ffi::FfiStreamBackfillPhase::Complete;
/// A pass ended before its queue did, and the rows it did not reach are
/// unchanged, so the next pass asks about them.
pub const STREAM_PHASE_PARTIAL: crate::ffi::FfiStreamBackfillPhase =
    crate::ffi::FfiStreamBackfillPhase::Partial;
/// The athlete stopped it.
pub const STREAM_PHASE_STOPPED: crate::ffi::FfiStreamBackfillPhase =
    crate::ffi::FfiStreamBackfillPhase::Stopped;
/// Series are owed and the automatic start is waiting for the elevation
/// backfill or the detector cutover to finish first. Nothing is fetched, and
/// the athlete can start the pass by hand.
pub const STREAM_PHASE_DEFERRED: crate::ffi::FfiStreamBackfillPhase =
    crate::ffi::FfiStreamBackfillPhase::Deferred;
/// A pass could not proceed at all.
pub const STREAM_PHASE_FAILED: crate::ffi::FfiStreamBackfillPhase =
    crate::ffi::FfiStreamBackfillPhase::Failed;
/// intervals.icu refused, or the request budget deferred, the pass. The rows
/// it did not reach are owed, and the engine resumes it when the refusal
/// lifts.
pub const STREAM_PHASE_WAITING: crate::ffi::FfiStreamBackfillPhase =
    crate::ffi::FfiStreamBackfillPhase::Waiting;

/// Series owed past which the elevation pass runs ahead of the series pass,
/// which then waits for it. The same figure as the history slider's
/// large-download threshold.
pub const STREAM_CONSENT_THRESHOLD: u32 = 500;

/// Bytes on the wire, with gzip, per sample of each requested series an
/// activity's body lists. Measured against the live API on 2026-10-10 over 33
/// activities with a track, fetched with the full request: 2.75 pooled, 2.2 to
/// 3.9 each. Counting the listed series absorbs the derived ones upstream
/// serves without listing (`grade_smooth`, `w_bal`, `fixed_altitude`,
/// `ga_velocity`), and counting samples rather than moving seconds absorbs the
/// recording rate, which moved bytes per moving second from 0.5 to 3.3 over
/// the same activities.
pub const WIRE_BYTES_PER_SERIES_SAMPLE: f64 = 2.75;

/// Bytes on the wire per moving second of one full series request, for an
/// activity whose body says nothing about its series, measured against the
/// live API with gzip (20.5, rounded up).
pub const WIRE_BYTES_PER_MOVING_SECOND: u64 = 21;

/// The settings row holding the athlete's stop. The automatic start stays quiet
/// while it is present. A row of its own, so a stop after a yes leaves the yes
/// in place.
pub const STREAM_HOLD_KEY: &str = "__stream_backfill_held";

/// What the stream pass would download, in the units the ask states: the
/// listed series' samples at the per-series rate, and the activities that list
/// none at the flat rate.
pub fn estimate_bytes(series_samples: u64, unlisted_seconds: u64) -> u64 {
    let listed = (series_samples as f64 * WIRE_BYTES_PER_SERIES_SAMPLE).round() as u64;
    listed.saturating_add(unlisted_seconds.saturating_mul(WIRE_BYTES_PER_MOVING_SECOND))
}

/// The stream queue's length, and what a yes downloads: the series it owes plus
/// the original files still owed, each at the flat rate, all from one read of
/// the connection. A yes starts both passes, so the ask and the status row both
/// price the download here and the card and the row cannot disagree. The
/// length is the stream queue's alone, which the days-to-finish figure reads.
pub(crate) fn queue_estimate(conn: &rusqlite::Connection) -> rusqlite::Result<(u64, u64)> {
    let queue = crate::persistence::streams::pooled::backfill_estimate(conn, STREAM_ATTEMPT_LIMIT)?;
    let originals = crate::persistence::originals::originals_owed_count(conn)?;
    Ok((
        queue.owed as u64,
        estimate_bytes(queue.series_samples, queue.unlisted_seconds)
            .saturating_add(owed_original_bytes(originals)),
    ))
}

/// What the owed downloads cover: the activities owing series, the activities
/// owing an original file, and the activities owing either, each once. A yes
/// downloads both queues, so the ask counts the third figure.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct OwedCover {
    pub series: u64,
    pub originals: u64,
    pub covered: u64,
}

/// The activities owing series and those owing an original, and how many
/// activities that is once those owing both are counted once.
pub(crate) fn owed_cover(conn: &rusqlite::Connection) -> rusqlite::Result<OwedCover> {
    let series =
        crate::persistence::streams::pooled::backfill_remaining(conn, STREAM_ATTEMPT_LIMIT)? as u64;
    let originals = crate::persistence::originals::originals_owed_count(conn)?;
    let both = if series == 0 || originals == 0 {
        0
    } else {
        let ids: Vec<String> = crate::persistence::originals::originals_owed(conn)?
            .into_iter()
            .map(|owed| owed.activity_id)
            .collect();
        crate::persistence::streams::pooled::owed_among(conn, &ids, STREAM_ATTEMPT_LIMIT)?.len()
            as u64
    };
    Ok(OwedCover {
        series,
        originals,
        covered: series + originals - both,
    })
}

struct BackfillState {
    pass: PassState<crate::ffi::FfiStreamBackfillPhase>,
    cancelled: AtomicBool,
    /// The last pass ended because the connection was gone, and none has
    /// started since. Read by the online edge to ask for the pass again.
    stopped_offline: AtomicBool,
    stored: AtomicU32,
    estimate_requests: AtomicU32,
    estimate_bytes: AtomicU64,
}

impl std::ops::Deref for BackfillState {
    type Target = PassState<crate::ffi::FfiStreamBackfillPhase>;
    fn deref(&self) -> &Self::Target {
        &self.pass
    }
}

static BACKFILL: BackfillState = BackfillState {
    pass: PassState::new(STREAM_PHASE_IDLE, Announcement::StreamBackfillPhase),
    cancelled: AtomicBool::new(false),
    stopped_offline: AtomicBool::new(false),
    stored: AtomicU32::new(0),
    estimate_requests: AtomicU32::new(0),
    estimate_bytes: AtomicU64::new(0),
};

pub(crate) fn set_phase(phase: crate::ffi::FfiStreamBackfillPhase) {
    BACKFILL.set_phase(phase);
}

/// Settle on [`STREAM_PHASE_WAITING`], resuming at `at`.
fn set_waiting(at: chrono::DateTime<chrono::Utc>) {
    BACKFILL.set_waiting(at);
}

/// What a poller sees while the pass runs and after it settles.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamBackfillSnapshot {
    pub phase: crate::ffi::FfiStreamBackfillPhase,
    /// Activities this pass has finished with, however they ended.
    pub completed: u32,
    /// Activities the pass started with.
    pub total: u32,
    /// Activities whose series landed in the store.
    pub stored: u32,
    /// Activities whose fetch failed, so they are unchanged and asked again.
    pub failed: u32,
    /// Requests the held pass would make; meaningful while awaiting consent.
    pub estimate_requests: u32,
    /// Bytes on the wire the held pass would download.
    pub estimate_bytes: u64,
    /// When a waiting pass resumes, in epoch milliseconds: the end of the
    /// request budget's deferral or of intervals.icu's refusal. `None` in every
    /// other phase.
    pub resumes_at_ms: Option<i64>,
}

impl StreamBackfillSnapshot {
    /// Whole-percent progress. An empty queue is finished, not zero.
    pub fn percent(&self) -> u32 {
        if self.total == 0 {
            return 100;
        }
        (self.completed.min(self.total) * 100) / self.total
    }
}

/// The current state, safe to read from any thread at any time.
pub fn stream_backfill_progress() -> StreamBackfillSnapshot {
    let (phase, resumes_at_ms) = BACKFILL.phase();
    StreamBackfillSnapshot {
        phase,
        completed: BACKFILL.completed.load(Ordering::Relaxed),
        total: BACKFILL.total.load(Ordering::Relaxed),
        stored: BACKFILL.stored.load(Ordering::Relaxed),
        failed: BACKFILL.failed.load(Ordering::Relaxed),
        estimate_requests: BACKFILL.estimate_requests.load(Ordering::Relaxed),
        estimate_bytes: BACKFILL.estimate_bytes.load(Ordering::Relaxed),
        resumes_at_ms,
    }
}

/// Ask the pass in flight to stop. It ends at its next batch boundary, so the
/// activities already stored stay stored and nothing is half written.
///
/// The queue is derived, so a stopped pass and a crashed one resume
/// identically. What is persisted is the stop itself, in [`STREAM_HOLD_KEY`],
/// so the automatic start leaves the queue alone across launches until the
/// athlete says yes.
///
pub fn stop_stream_backfill() {
    BACKFILL.cancelled.store(true, Ordering::SeqCst);
    hold_autostart();
}

/// The stop, recorded on `conn`: the same as [`stop_stream_backfill`], for a
/// caller that already holds the library's connection.
pub(crate) fn stop_stream_backfill_on(conn: &rusqlite::Connection) {
    BACKFILL.cancelled.store(true, Ordering::SeqCst);
    if crate::net::backfill_pass::store_hold(conn, STREAM_HOLD_KEY).is_err() {
        log::warn!(
            "[StreamBackfill] the stop could not be recorded, so the next sync may ask again"
        );
    }
}

/// Record the athlete's stop.
fn hold_autostart() {
    crate::net::backfill_pass::store_hold_in_engine(STREAM_HOLD_KEY, "StreamBackfill");
}

/// Whether a stop holds the automatic start: one was recorded and no yes has
/// lifted it since.
pub(crate) fn autostart_held(conn: &rusqlite::Connection) -> rusqlite::Result<bool> {
    let held = crate::persistence::settings::setting_from(conn, STREAM_HOLD_KEY)?;
    Ok(held.is_some())
}

/// Lift the hold a stop left. Called on a yes.
pub fn release_autostart_hold() {
    let _ = crate::error::with_engine(|e| e.delete_setting(STREAM_HOLD_KEY));
}

/// What the automatic start reads.
#[derive(Debug, Clone, Copy)]
struct AutostartInputs {
    /// Activities still owing their series.
    owed: u64,
    /// Activities still owing their original file.
    originals_owed: u64,
    /// Tracks the elevation backfill still owes.
    elevation_owed: u64,
    /// A detector cutover is owed and has not started.
    cutover_pending: bool,
    /// A detector cutover is running.
    cutover_running: bool,
    /// Route Matching is on, so the elevation backfill and the cutover will
    /// run on their own.
    detection_enabled: bool,
    stopped_by_athlete: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AutostartVerdict {
    Start,
    NotOwed,
    /// The elevation backfill or the cutover still has work that will run.
    Deferred,
    /// The athlete stopped the pass and has not said yes since.
    Held,
}

/// What the athlete's answers say about downloading the series still owed,
/// whichever pass would do it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SeriesPermission {
    /// The athlete stopped the stream pass and has not said yes since.
    Held,
    Granted,
}

/// The one decision on whether the owed downloads may start: only the
/// athlete's stop holds them. The stream pass's automatic start reads it, and
/// so do the originals pass and the elevation pass, which asks a track for its
/// series too only when this grants it. How fast they draw is the governor's
/// pace, not a question.
pub(crate) fn series_permission(stopped_by_athlete: bool) -> SeriesPermission {
    if stopped_by_athlete {
        SeriesPermission::Held
    } else {
        SeriesPermission::Granted
    }
}

fn autostart_verdict(i: AutostartInputs) -> AutostartVerdict {
    if i.owed == 0 && i.originals_owed == 0 {
        return AutostartVerdict::NotOwed;
    }
    match series_permission(i.stopped_by_athlete) {
        SeriesPermission::Held => AutostartVerdict::Held,
        // Only original files are owed and they may come: the originals pass
        // starts them, with nothing for this pass to do.
        SeriesPermission::Granted if i.owed == 0 => AutostartVerdict::NotOwed,
        // With Route Matching off neither the elevation backfill nor the
        // cutover runs, so waiting on what they owe is waiting for ever. A
        // cutover already running ends on its own and is still waited out.
        // Elevation is waited on only past the threshold: at or under it the
        // elevation pass asks its tracks for their series itself, and this
        // pass leaves those to it, so both run at once.
        SeriesPermission::Granted
            if i.cutover_running
                || (i.detection_enabled
                    && ((i.elevation_owed > 0 && i.owed > STREAM_CONSENT_THRESHOLD as u64)
                        || i.cutover_pending)) =>
        {
            AutostartVerdict::Deferred
        }
        SeriesPermission::Granted => AutostartVerdict::Start,
    }
}

/// The permission as it stands now, read from the athlete's stop.
pub(crate) fn current_series_permission(
    conn: &rusqlite::Connection,
) -> rusqlite::Result<SeriesPermission> {
    Ok(series_permission(autostart_held(conn)?))
}

#[cfg(test)]
pub(crate) fn hold_autostart_for_test() {
    hold_autostart();
}

/// Start the pass when the library owes series and nothing else has a claim on
/// the engine first. The one place that decides, called after a successful
/// sync and after a cutover settles. Answers what the start did, so a caller
/// that cares can read it; the others ignore it.
pub fn autostart_stream_backfill() -> Option<FfiStartOutcome> {
    let inputs = crate::error::with_reader(|conn| {
        let cover = owed_cover(conn)?;
        let elevation_owed =
            crate::net::elevation_backfill::pooled_elevation_backfill_remaining(conn)?;
        let detection_enabled = crate::persistence::settings::detection_enabled_from(conn);
        let held = autostart_held(conn)?;
        Ok::<_, rusqlite::Error>((cover, elevation_owed, detection_enabled, held))
    })
    .ok()?
    .ok()?;
    let verdict = autostart_verdict(AutostartInputs {
        owed: inputs.0.series,
        originals_owed: inputs.0.originals,
        elevation_owed: inputs.1,
        cutover_pending: crate::persistence::cutover::cutover_pending(),
        cutover_running: crate::persistence::cutover::cutover_running(),
        detection_enabled: inputs.2,
        stopped_by_athlete: inputs.3,
    });
    if !BACKFILL.running.load(Ordering::SeqCst) {
        let phase = stream_backfill_progress().phase;
        let waiting = phase == STREAM_PHASE_DEFERRED;
        match verdict {
            // Said rather than left idle, so the row can offer the pass by
            // hand instead of sitting on an owed count with no action. A
            // finished pass's own phase stays, since it says how that pass
            // ended.
            AutostartVerdict::Deferred if phase == STREAM_PHASE_IDLE || waiting => {
                set_phase(STREAM_PHASE_DEFERRED);
            }
            AutostartVerdict::Held | AutostartVerdict::Deferred => {}
            AutostartVerdict::Start | AutostartVerdict::NotOwed if waiting => {
                set_phase(STREAM_PHASE_IDLE);
            }
            AutostartVerdict::Start | AutostartVerdict::NotOwed => {}
        }
    }
    match verdict {
        AutostartVerdict::Start => Some(start_stream_backfill()),
        _ => {
            // Nothing owed to the stream pass, or it waits: the originals
            // pass does not compete with it for the connection, so it starts
            // only when that pass is not running.
            if !BACKFILL.running.load(Ordering::SeqCst) {
                crate::net::original_backfill::autostart_original_backfill();
            }
            None
        }
    }
}

/// The connection came back: ask for the pass again when the last one was cut
/// short by losing it.
///
/// Only a pass that ended offline is restarted here. One that ended for
/// another reason, or none at all, is left to the starts that already decide
/// for it, and the first push of an online state, which is no edge from
/// offline, finds no such pass. The start is the same decision every other
/// caller takes, so the athlete's stop and a cutover still hold it.
pub(crate) fn reconnected() -> Option<FfiStartOutcome> {
    if !BACKFILL.stopped_offline.load(Ordering::SeqCst) {
        return None;
    }
    autostart_stream_backfill()
}

/// Start the pass by the athlete's hand, lifting a stop they gave earlier.
///
/// While the elevation pass still has tracks owed the answer is `Held`: that
/// pass asks each track it has not reached for its series too, and the
/// automatic start after it takes what is left, so starting here would ask for
/// the same tracks twice.
pub fn consent_stream_backfill() -> FfiStartOutcome {
    release_autostart_hold();
    // The stop's phase is lifted with its hold, or the row keeps reading held
    // for a pass that was told yes.
    if !BACKFILL.running.load(Ordering::SeqCst)
        && stream_backfill_progress().phase == STREAM_PHASE_STOPPED
    {
        set_phase(crate::ffi::FfiStreamBackfillPhase::Idle);
    }
    let elevation_owed = crate::error::with_reader(
        crate::net::elevation_backfill::pooled_elevation_backfill_remaining,
    );
    let busy =
        matches!(elevation_owed, Ok(Ok(n)) if n > 0) || crate::persistence::cutover::cutover_held();
    if busy && !BACKFILL.running.load(Ordering::SeqCst) {
        return FfiStartOutcome::Held;
    }
    match start_stream_backfill() {
        // Only original files are owed: the yes starts their pass, and the
        // ask is over either way.
        FfiStartOutcome::NotOwed => {
            if crate::net::original_backfill::autostart_original_backfill() {
                FfiStartOutcome::Started
            } else {
                FfiStartOutcome::NotOwed
            }
        }
        outcome => outcome,
    }
}

/// Whether a stop is pending or the pass that honoured one has not been
/// restarted.
pub fn stream_backfill_cancelled() -> bool {
    BACKFILL.cancelled.load(Ordering::SeqCst)
}

/// Whether a pass holds the single-run slot, for the fixture that waits on it.
#[cfg(test)]
pub(crate) fn pass_running() -> bool {
    BACKFILL.running.load(Ordering::SeqCst)
}

/// What one pass did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StreamBackfillOutcome {
    /// Activities the derived queue held when the pass began.
    pub queued: u32,
    /// Activities whose series are now in the store.
    pub stored: u32,
    /// Activities upstream answered for with nothing to store. Counted against
    /// the activity, so enough of these retire it.
    pub empty: u32,
    /// Activities whose fetch failed. Unchanged, so the next pass asks again.
    pub failed: u32,
    /// Each activity the pass answered, stored, empty, failed or refused.
    pub items: Vec<RunItem>,
}

/// How a call to [`run_stream_backfill`] ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StreamBackfillRun {
    /// Another pass holds the slot. Nothing was fetched and nothing changed.
    Refused,
    /// The pass ran to the end of its queue.
    Finished(StreamBackfillOutcome),
    /// The pass could not proceed.
    Failed(String),
}

/// Why a pass ended before its queue did.
enum Stopped {
    SignedOut,
    /// Another library was installed under the walk, so what it fetches would
    /// be discarded.
    Superseded,
    /// The device's storage is full, so every batch fetched from here would be
    /// dropped at the store step and charged to the backfill share.
    StorageFull,
    /// The credential was rejected, so every remaining request would be too.
    Unauthorized,
    /// [`MAX_CONSECUTIVE_FAILURES`] in a row: there is nothing to work with.
    NothingToWorkWith,
    /// TypeScript says the network is gone.
    Offline,
    /// The athlete stopped it.
    Cancelled,
    /// intervals.icu refused, or the request budget deferred, the walk. It
    /// lifts at the latest `until` a deferral named, and when a 429 was among
    /// the refusals, no earlier than the cooldown it left.
    Refused {
        until: Option<chrono::DateTime<chrono::Utc>>,
        rate_limited: bool,
    },
}

/// What one activity's ask came back as.
enum Fetched {
    /// Series reduced to the track's index space, ready to store, and what
    /// the answer says about the clock in that space. The series are empty
    /// only when there is a clock that fits the track to store.
    Series(Vec<StreamDto>, TrackClock),
    /// Series of an activity with no track, in the server's own sample index
    /// with the `time` series that addresses it, ready to store.
    Samples(Vec<StreamDto>),
    /// Upstream answered the weather ask for an activity stocked before the
    /// library ask named the weather series: those series in the track's
    /// index space, to store beside the ones it holds. Empty when upstream
    /// holds none.
    Weather(Vec<StreamDto>),
    /// Upstream answered and there is nothing to store: no sensors on the
    /// ride, a body that will not parse, or a track that has since moved.
    Nothing,
    /// The ask did not reach an answer about this activity.
    Failed(NetError),
}

/// One activity's series, reduced to the index space its stored track is in,
/// or kept in the server's own when it has no track. An activity owed only the
/// weather series is asked for those alone.
async fn fetch_one(
    source: &impl Source,
    upstream: &str,
    points: Option<usize>,
    weather_only: bool,
) -> Fetched {
    if weather_only && let Some(points) = points {
        return fetch_weather(source, upstream, points).await;
    }
    let bytes = match source
        .streams_bytes(upstream, DEFAULT_STREAM_TYPES, Lane::Backfill.into())
        .await
    {
        Ok(b) => b,
        Err(e) => return Fetched::Failed(e),
    };
    reduce(&bytes, points, upstream)
}

/// What a response body comes to for an activity whose stored track holds
/// `points` samples, or that has no track when `points` is `None`. The whole
/// decision, with no transport in it.
fn reduce(body: &[u8], points: Option<usize>, named: &str) -> Fetched {
    let raw: Vec<StreamDto> = match serde_json::from_slice(body) {
        Ok(d) => d,
        Err(e) => {
            log::warn!("[Streams] {} did not parse: {}", named, e);
            return Fetched::Nothing;
        }
    };
    let Some(points) = points else {
        // Coordinates in the answer mean upstream now holds a track this device
        // has not stored, which is the track fetch's to take, so this reads as
        // an answer with nothing to store.
        let series = trackless_series(&raw);
        return if series.is_empty() {
            Fetched::Nothing
        } else {
            Fetched::Samples(series)
        };
    };
    let series = storable_series(&raw);
    // The clock arrived with the series, so storing it spares the section
    // maths a `time,latlng` request of their own.
    let parsed = parse_streams(raw);
    let clock = track_clock(&parsed);
    if series.is_empty() && !matches!(clock, TrackClock::Fits(_)) {
        return Fetched::Nothing;
    }
    // The series and the clock are reduced by the same mask as the
    // coordinates, so the coordinates measure them. A length that no longer
    // matches the stored track is upstream having re-processed the activity,
    // and the stored section indices address the track this device holds.
    if parsed.latlng.len() != points {
        log::info!(
            "[Streams] {} came back covering {} samples, the stored track holds {}, not storing",
            named,
            parsed.latlng.len(),
            points
        );
        return Fetched::Nothing;
    }
    Fetched::Series(series, clock)
}

/// The weather series of an activity stocked before the library ask named
/// them. The narrow ask goes first. An answer with no weather in it is asked
/// again as the whole set, whose `includeDefaults` returns every series
/// upstream holds, so weather the narrow ask leaves out still arrives. Only an
/// answer to the whole set with none settles that upstream holds none.
async fn fetch_weather(source: &impl Source, upstream: &str, points: usize) -> Fetched {
    for types in [WEATHER_STREAM_TYPES, DEFAULT_STREAM_TYPES] {
        let bytes = match source
            .streams_bytes(upstream, types, Lane::Backfill.into())
            .await
        {
            Ok(b) => b,
            Err(e) => return Fetched::Failed(e),
        };
        match reduce_weather(&bytes, points, upstream) {
            Fetched::Weather(series) if series.is_empty() => continue,
            answered => return answered,
        }
    }
    Fetched::Weather(Vec::new())
}

/// What an answer to the weather ask comes to for an activity whose stored
/// track holds `points` samples: its weather series in the track's index
/// space, and nothing else, since the store already holds the rest. A length
/// that no longer matches the stored track is a re-processed activity, as in
/// [`reduce`].
fn reduce_weather(body: &[u8], points: usize, named: &str) -> Fetched {
    let raw: Vec<StreamDto> = match serde_json::from_slice(body) {
        Ok(d) => d,
        Err(e) => {
            log::warn!("[Streams] {} weather did not parse: {}", named, e);
            return Fetched::Nothing;
        }
    };
    let weather: Vec<StreamDto> = storable_series(&raw)
        .into_iter()
        .filter(|s| WEATHER_SERIES.contains(&s.kind.as_str()))
        .collect();
    if weather.is_empty() {
        return Fetched::Weather(weather);
    }
    let covered = parse_streams(raw).latlng.len();
    if covered != points {
        log::info!(
            "[Streams] {} weather came back covering {} samples, the stored track holds {}, not storing",
            named,
            covered,
            points
        );
        return Fetched::Nothing;
    }
    Fetched::Weather(weather)
}

/// One batch of asks, naming each activity by its upstream id.
async fn fetch_batch(
    source: &impl Source,
    batch: &[StreamGap],
    upstream: &std::collections::HashMap<String, String>,
) -> Vec<(String, Fetched)> {
    backfill_pass::fetch_batch(
        batch
            .iter()
            .map(|gap| (gap.activity_id.clone(), (gap.point_count, gap.weather_only))),
        upstream,
        |named, (points, weather_only)| async move {
            fetch_one(source, &named, points, weather_only).await
        },
    )
    .await
}

/// What the pass names for each answer in a batch. A refusal is owed again,
/// not failed.
fn stream_items(results: &[(String, Fetched)]) -> Vec<RunItem> {
    let empty = || FfiRunEnd::OutOfReach.token();
    results
        .iter()
        .map(|(id, result)| match result {
            Fetched::Series(series, _) | Fetched::Weather(series) if series.is_empty() => {
                RunItem::activity(RunItemRole::Skipped, id.as_str()).with_reason(empty())
            }
            Fetched::Series(..) | Fetched::Samples(_) | Fetched::Weather(_) => {
                RunItem::activity(RunItemRole::Changed, id.as_str())
            }
            Fetched::Nothing => {
                RunItem::activity(RunItemRole::Skipped, id.as_str()).with_reason(empty())
            }
            Fetched::Failed(e) => {
                let role = if e.is_refusal() {
                    RunItemRole::Skipped
                } else {
                    RunItemRole::Failed
                };
                RunItem::activity(role, id.as_str())
                    .with_reason(FfiRunEnd::from_error_text(&e.to_string()).token())
            }
        })
        .collect()
}

/// What one batch's store step did.
#[derive(Debug, Default)]
struct Applied {
    /// Activities whose series landed.
    stored: u32,
    /// Activities upstream answered with no series to store.
    empty: u32,
    /// Activities whose clock landed, to announce once the lock is let go.
    clocks: Vec<String>,
}

impl PersistentEngine {
    /// Store one batch's series and count the asks that settled nothing, in one
    /// pass over the engine lock rather than one per activity.
    ///
    /// A full disk ends the batch with [`NetError::StorageFull`]: every later
    /// store would fail the same way.
    fn apply_stream_batch(&mut self, results: &[(String, Fetched)]) -> Result<Applied, NetError> {
        let mut applied = Applied::default();
        let link_works = results
            .iter()
            .any(|(_, f)| !matches!(f, Fetched::Failed(_)))
            || crate::net::connectivity::has_link_proof();
        for (id, result) in results {
            match result {
                Fetched::Series(series, clock) => {
                    match self.store_track_series(id, series, clock.to_store()) {
                        Ok(clock) => {
                            if clock {
                                applied.clocks.push(id.clone());
                            }
                            if series.is_empty() {
                                applied.empty += 1;
                                if let Err(e) = self.record_stream_backfill_attempt(id) {
                                    log::warn!(
                                        "[Streams] counting the ask for {} failed: {}",
                                        id,
                                        e
                                    );
                                }
                            } else {
                                applied.stored += 1;
                            }
                        }
                        Err(e) => {
                            storage_failure_ends_batch(id, &e)?;
                        }
                    }
                }
                Fetched::Samples(series) => match self.store_trackless_streams(id, series) {
                    Ok(()) => applied.stored += 1,
                    Err(e) => storage_failure_ends_batch(id, &e)?,
                },
                Fetched::Weather(series) => {
                    if series.is_empty() {
                        applied.empty += 1;
                    } else {
                        // Written beside the stored series, not over them:
                        // the track index replaces only the kinds it writes.
                        match self.store_track_series(id, series, None) {
                            Ok(_) => applied.stored += 1,
                            Err(e) => {
                                storage_failure_ends_batch(id, &e)?;
                                continue;
                            }
                        }
                    }
                    if let Err(e) = self.record_weather_asked(id) {
                        log::warn!(
                            "[Streams] recording the weather ask for {} failed: {}",
                            id,
                            e
                        );
                    }
                }
                Fetched::Nothing => {
                    applied.empty += 1;
                    if let Err(e) = self.record_stream_backfill_attempt(id) {
                        log::warn!("[Streams] counting the ask for {} failed: {}", id, e);
                    }
                }
                Fetched::Failed(e) => match e.failed_ask() {
                    FailedAsk::Withheld => {
                        log::info!("[Streams] {} withheld by upstream (403)", id);
                        if let Err(e) = self.withhold_stream_backfill(id) {
                            log::warn!("[Streams] withholding {} failed: {}", id, e);
                        }
                    }
                    FailedAsk::Walk => {}
                    // With no proof the link works, a failed connection or
                    // server cannot be told from the phone being offline.
                    FailedAsk::Unreachable if !link_works => {}
                    ask => {
                        let reason =
                            crate::persistence::job_failures::reason_of(None, Some(&e.to_string()));
                        let counted = if ask == FailedAsk::Unreachable {
                            self.record_stream_backfill_unreachable(id, reason.token())
                        } else {
                            self.record_stream_backfill_failure(id, reason.token())
                        };
                        if let Err(e) = counted {
                            log::warn!("[Streams] counting the ask for {} failed: {}", id, e);
                        }
                    }
                },
            }
        }
        // Once for the batch: the scan is whole-table, and the portions a new
        // clock can time are the ones it finds.
        if !applied.clocks.is_empty() {
            self.backfill_section_performance_cache();
        }
        Ok(applied)
    }
}

/// A store failure for one activity: logged and passed over, unless the disk
/// is full, which no later store in the pass can get past.
fn storage_failure_ends_batch(id: &str, e: &rusqlite::Error) -> Result<(), NetError> {
    match NetError::storage(format!("storing {id}"), e) {
        full @ NetError::StorageFull(_) => Err(full),
        other => {
            log::warn!("[Streams] {}", other);
            Ok(())
        }
    }
}

/// Run a pass over the queue, claiming the single-run slot first.
pub fn run_stream_backfill(transport: &Transport, athlete_id: &str) -> StreamBackfillRun {
    let Some(slot) = BACKFILL.claim() else {
        log::info!("[Streams] backfill refused: a pass is already in flight");
        return StreamBackfillRun::Refused;
    };
    BACKFILL.cancelled.store(false, Ordering::SeqCst);
    run_in_slot(
        slot,
        engine_install(),
        &live_source(transport.clone(), athlete_id),
    )
}

fn run_in_slot(_slot: JobSlot, install: u64, session: &LiveSource) -> StreamBackfillRun {
    let started_at = crate::persistence::attempts::now_ms();
    let run = run_pass(install, session);
    let _ = with_persistent_engine_for(install, |engine| record_run(&engine.db, &run, started_at));
    drop(_slot);
    crate::net::original_backfill::autostart_original_backfill();
    run
}

/// The pass's one exit: the last-run summary is written here, from the phase
/// the pass settled on, so no early return can skip it.
pub(crate) fn record_run(conn: &rusqlite::Connection, run: &StreamBackfillRun, started_at: i64) {
    crate::net::elevation_backfill::settle_upgrade_day(conn);
    let no_items = Vec::new();
    let ended = match run {
        StreamBackfillRun::Refused => Ended::Refused,
        StreamBackfillRun::Failed(message) => Ended::Failed(FfiRunEnd::from_error_text(message)),
        StreamBackfillRun::Finished(outcome) => Ended::Finished(Ran {
            handled: outcome.queued,
            added: 0,
            changed: outcome.stored,
            retired: 0,
            failed: outcome.failed,
        }),
    };
    backfill_pass::record_run(
        conn,
        BackgroundJob::StreamBackfill,
        started_at,
        &ended,
        stream_backfill_progress().phase,
        (STREAM_PHASE_STOPPED, RunOutcome::Stopped),
        match run {
            StreamBackfillRun::Finished(outcome) => &outcome.items,
            _ => &no_items,
        },
    );
}

/// The queue without the activities another pass asks for their series.
fn without_covered<'a>(
    queue: Vec<StreamGap>,
    covered: impl IntoIterator<Item = &'a str>,
) -> Vec<StreamGap> {
    let covered: std::collections::HashSet<&str> = covered.into_iter().collect();
    queue
        .into_iter()
        .filter(|g| !covered.contains(g.activity_id.as_str()))
        .collect()
}

fn run_pass(install: u64, session: &LiveSource) -> StreamBackfillRun {
    // The elevation pass asks a track it owes for its series in the same
    // request, so this pass leaves those tracks to it. Whatever that ask does
    // not settle is still owed afterwards and the next start takes it.
    let covers_series = crate::net::elevation_backfill::elevation_pass_covers_series();
    let queue = match with_persistent_engine_for(install, |engine| -> rusqlite::Result<_> {
        let queue = engine.activities_missing_streams(STREAM_ATTEMPT_LIMIT)?;
        if !covers_series {
            return Ok(queue);
        }
        let covered = engine.tracks_missing_elevation().unwrap_or_default();
        Ok(without_covered(
            queue,
            covered.iter().map(|(id, _)| id.as_str()),
        ))
    }) {
        Some(Ok(queue)) => queue,
        Some(Err(e)) => {
            set_phase(STREAM_PHASE_FAILED);
            return StreamBackfillRun::Failed(format!("queue unreadable: {}", e));
        }
        None => {
            set_phase(STREAM_PHASE_FAILED);
            return StreamBackfillRun::Failed("no engine".to_string());
        }
    };

    // Priced once here, so nothing that reads the pass's progress prices the
    // queue again. A failed read leaves the price at zero and the page prices
    // on its own.
    let priced = with_persistent_engine_for(install, |engine| queue_estimate(&engine.db))
        .and_then(Result::ok)
        .map_or(0, |(_, bytes)| bytes);
    BACKFILL.estimate_bytes.store(priced, Ordering::Relaxed);
    BACKFILL.total.store(queue.len() as u32, Ordering::Relaxed);
    BACKFILL.completed.store(0, Ordering::Relaxed);
    BACKFILL.stored.store(0, Ordering::Relaxed);
    BACKFILL.failed.store(0, Ordering::Relaxed);
    set_phase(STREAM_PHASE_FETCHING);
    let _mark = crate::persistence::job_now::begin(BackgroundJob::StreamBackfill);
    log::info!(
        "[Streams] backfill starting over {} activities",
        queue.len()
    );

    let (outcome, stopped) = drain_queue(install, session, &queue);
    BACKFILL.failed.store(outcome.failed, Ordering::Relaxed);

    match stopped {
        Some(Stopped::SignedOut | Stopped::Superseded) => {
            set_phase(STREAM_PHASE_PARTIAL);
            return StreamBackfillRun::Finished(outcome);
        }
        Some(Stopped::StorageFull) => {
            set_phase(STREAM_PHASE_FAILED);
            log::warn!("[Streams] backfill stopped: device storage is full");
            return StreamBackfillRun::Failed("storage full".to_string());
        }
        Some(Stopped::Unauthorized) => {
            set_phase(STREAM_PHASE_FAILED);
            log::warn!("[Streams] backfill stopped: unauthorized");
            crate::runtime::block_on(crate::net::sync::park_auth_expired(session));
            return StreamBackfillRun::Failed("unauthorized".to_string());
        }
        Some(Stopped::NothingToWorkWith) => {
            set_phase(STREAM_PHASE_PARTIAL);
            log::warn!(
                "[Streams] backfill gave up after {} failures in a row",
                MAX_CONSECUTIVE_FAILURES
            );
        }
        Some(Stopped::Offline) => {
            BACKFILL.stopped_offline.store(true, Ordering::SeqCst);
            set_phase(STREAM_PHASE_PARTIAL);
            log::info!("[Streams] backfill stopped: offline");
        }
        Some(Stopped::Cancelled) => {
            set_phase(STREAM_PHASE_STOPPED);
            log::info!("[Streams] backfill stopped by the athlete");
        }
        // Nothing more is sent until the refusal lifts, and the engine's own
        // wake-up starts the next pass then.
        Some(Stopped::Refused {
            until,
            rate_limited,
        }) => {
            let at = session
                .transport()
                .refusals_lift_at(until, rate_limited, chrono::Utc::now());
            set_waiting(at);
            log::info!("[Streams] backfill stopped: refused until {at}");
            crate::net::resume::resume_at(at);
        }
        None => set_phase(STREAM_PHASE_COMPLETE),
    }

    log::info!(
        "[Streams] backfill finished: {} stored, {} with nothing to store, {} failed, of {} queued",
        outcome.stored,
        outcome.empty,
        outcome.failed,
        outcome.queued
    );
    StreamBackfillRun::Finished(outcome)
}

/// The walk over the queue, with the fetch handed in so every stop condition
/// can be exercised without a transport.
///
/// The cancel read is handed in beside the offline one rather than reached for,
/// because `BACKFILL.cancelled` is process-wide: a walk that read it directly
/// answered to any stop anywhere, which under cargo's parallel runner is the
/// test in the next thread rather than the athlete.
#[cfg(test)]
fn drain_queue_with(
    queue: &[StreamGap],
    fetch: impl FnMut(&[StreamGap]) -> Vec<(String, Fetched)>,
    apply: impl FnMut(&[(String, Fetched)]) -> Result<(u32, u32), NetError>,
    cancelled: impl FnMut() -> bool,
    offline: impl FnMut() -> bool,
) -> (StreamBackfillOutcome, Option<Stopped>) {
    drain_queue_with_auth(queue, fetch, apply, cancelled, offline, || true, || true)
}

fn drain_queue_with_auth(
    queue: &[StreamGap],
    mut fetch: impl FnMut(&[StreamGap]) -> Vec<(String, Fetched)>,
    mut apply: impl FnMut(&[(String, Fetched)]) -> Result<(u32, u32), NetError>,
    mut cancelled: impl FnMut() -> bool,
    mut offline: impl FnMut() -> bool,
    mut still_signed_in: impl FnMut() -> bool,
    mut install_current: impl FnMut() -> bool,
) -> (StreamBackfillOutcome, Option<Stopped>) {
    let mut outcome = StreamBackfillOutcome {
        queued: queue.len() as u32,
        ..StreamBackfillOutcome::default()
    };
    let mut consecutive_failures = 0usize;

    for (chunk, batch) in queue.chunks(BATCH).enumerate() {
        // Before the checks below, so a pass that waited behind the athlete
        // re-reads every reason to stop once it wakes. The first batch has
        // nothing before it to wait behind.
        if chunk > 0 {
            crate::net::pacing::pause();
        }
        if !install_current() {
            return (outcome, Some(Stopped::Superseded));
        }
        if !still_signed_in() {
            return (outcome, Some(Stopped::SignedOut));
        }
        // Read at the boundary, not only before the walk: a pass that loses the
        // network half way through would otherwise spend the rest of its queue
        // discovering that one request at a time.
        if cancelled() {
            return (outcome, Some(Stopped::Cancelled));
        }
        if offline() {
            return (outcome, Some(Stopped::Offline));
        }

        if let Some(gap) = batch.first() {
            crate::persistence::job_now::set_current(
                BackgroundJob::StreamBackfill,
                &gap.activity_id,
            );
        }
        let results = fetch(batch);

        // A rejected credential rejects every remaining request too.
        if results
            .iter()
            .any(|(_, f)| matches!(f, Fetched::Failed(NetError::Unauthorized)))
        {
            // What the batch did answer was fetched on budget already spent.
            let answered: Vec<(String, Fetched)> = results
                .into_iter()
                .filter(|(_, f)| !matches!(f, Fetched::Failed(_)))
                .collect();
            match apply(&answered) {
                Ok((stored, empty)) => {
                    outcome.items.extend(stream_items(&answered));
                    outcome.stored += stored;
                    outcome.empty += empty;
                    BACKFILL.stored.fetch_add(stored, Ordering::Relaxed);
                }
                Err(_) => return (outcome, Some(Stopped::StorageFull)),
            }
            return (outcome, Some(Stopped::Unauthorized));
        }
        // So does a refusal, and it is never counted against the pass: the
        // rows it held are owed and asked again once it lifts.
        let refusals: Vec<&NetError> = results
            .iter()
            .filter_map(|(_, f)| match f {
                Fetched::Failed(e) if e.is_refusal() => Some(e),
                _ => None,
            })
            .collect();
        if !refusals.is_empty() {
            let until = refusals
                .iter()
                .filter_map(|e| match e {
                    NetError::Deferred { until } => Some(*until),
                    _ => None,
                })
                .max();
            let rate_limited = refusals
                .iter()
                .any(|e| !matches!(e, NetError::Deferred { .. }));
            let (refused, answered): (Vec<_>, Vec<_>) = results
                .into_iter()
                .partition(|(_, f)| matches!(f, Fetched::Failed(e) if e.is_refusal()));
            outcome.items.extend(stream_items(&refused));
            outcome.failed += answered
                .iter()
                .filter(|(_, f)| matches!(f, Fetched::Failed(_)))
                .count() as u32;
            let (stored, empty) = match apply(&answered) {
                Ok(counts) => counts,
                Err(_) => return (outcome, Some(Stopped::StorageFull)),
            };
            outcome.items.extend(stream_items(&answered));
            outcome.stored += stored;
            outcome.empty += empty;
            BACKFILL.stored.fetch_add(stored, Ordering::Relaxed);
            return (
                outcome,
                Some(Stopped::Refused {
                    until,
                    rate_limited,
                }),
            );
        }

        for (_, result) in &results {
            match result {
                Fetched::Failed(e) if e.is_connectivity() => consecutive_failures += 1,
                _ => consecutive_failures = 0,
            }
        }
        outcome.failed += results
            .iter()
            .filter(|(_, f)| matches!(f, Fetched::Failed(_)))
            .count() as u32;

        let (stored, empty) = match apply(&results) {
            Ok(counts) => counts,
            Err(_) => return (outcome, Some(Stopped::StorageFull)),
        };
        outcome.items.extend(stream_items(&results));
        outcome.stored += stored;
        outcome.empty += empty;
        BACKFILL.stored.fetch_add(stored, Ordering::Relaxed);
        BACKFILL
            .completed
            .fetch_add(batch.len() as u32, Ordering::Relaxed);

        if consecutive_failures >= MAX_CONSECUTIVE_FAILURES {
            return (outcome, Some(Stopped::NothingToWorkWith));
        }
    }

    (outcome, None)
}

fn drain_queue(
    install: u64,
    session: &LiveSource,
    queue: &[StreamGap],
) -> (StreamBackfillOutcome, Option<Stopped>) {
    let ids: Vec<String> = queue.iter().map(|g| g.activity_id.clone()).collect();
    // The URL names the activity upstream, the queue names it locally. Resolved
    // once for the whole pass rather than per fetch, so the dispatch loop never
    // waits on the engine lock.
    let upstream = with_persistent_engine_for(install, |engine| engine.intervals_ids(&ids))
        .unwrap_or_default();

    drain_queue_with_auth(
        queue,
        |batch| crate::runtime::block_on(fetch_batch(session, batch, &upstream)),
        |results| {
            let applied =
                with_persistent_engine_for(install, |engine| engine.apply_stream_batch(results))
                    .unwrap_or_else(|| Ok(Applied::default()))?;
            // With the engine lock let go, so a reader woken by it can take it.
            if !applied.clocks.is_empty() {
                crate::observer::notify(crate::observer::Announcement::TimeStreamsStored(
                    applied.clocks,
                ));
            }
            Ok((applied.stored, applied.empty))
        },
        stream_backfill_cancelled,
        crate::net::connectivity::is_offline,
        || crate::net::sync::still_signed_in(session.account()),
        || engine_install() == install,
    )
}

/// Start a pass on a detached thread using the process credential.
///
/// The verdict names the refusal, so a caller can tell an empty queue, which is
/// the job finished, from a device that is merely offline.
pub fn start_stream_backfill() -> FfiStartOutcome {
    // A rebuild's catalogue copy brings the series across; its end restarts
    // the downloads.
    if crate::persistence::library::carry::holds() {
        return FfiStartOutcome::Held;
    }
    // A count, so it reads through the pool rather than waiting on the write
    // lock behind a sync page: the screen that taps start is on the JS thread.
    let remaining = crate::error::with_reader(|conn| {
        crate::persistence::streams::pooled::backfill_remaining(conn, STREAM_ATTEMPT_LIMIT)
    });
    match remaining {
        Ok(Ok(n)) if n > 0 => {}
        Ok(Ok(_)) => return FfiStartOutcome::NotOwed,
        _ => {
            log::info!("[Streams] backfill deferred: queue unreadable");
            return FfiStartOutcome::NotReady;
        }
    }
    // Claimed here rather than on the thread, so a `Started` means a pass holds
    // the slot: a second start in the same instant is refused rather than
    // spawning alongside.
    let Some(slot) = BACKFILL.claim() else {
        return FfiStartOutcome::Busy;
    };
    BACKFILL.cancelled.store(false, Ordering::SeqCst);
    BACKFILL.stopped_offline.store(false, Ordering::SeqCst);
    if crate::net::connectivity::is_offline() {
        log::info!("[Streams] backfill deferred: offline");
        return FfiStartOutcome::Offline;
    }
    let Some(Ok(session)) = crate::net::sync::current_session() else {
        log::info!("[Streams] backfill deferred: no credential yet");
        return crate::persistence::start::refusal_without_session_now();
    };

    // Which library this pass belongs to, read here rather than on the worker:
    // a restore installing another database mid-pass would otherwise take
    // streams fetched against the old library's activity ids.
    let install = engine_install();
    crate::threads::spawn_background("veloq-streams", move || {
        run_in_slot(slot, install, &session);
    });
    FfiStartOutcome::Started
}

#[cfg(test)]
mod tests {
    use super::*;

    fn without_items(run: StreamBackfillRun) -> StreamBackfillRun {
        match run {
            StreamBackfillRun::Finished(outcome) => {
                StreamBackfillRun::Finished(StreamBackfillOutcome {
                    items: Vec::new(),
                    ..outcome
                })
            }
            other => other,
        }
    }

    fn gaps(n: usize) -> Vec<StreamGap> {
        (0..n)
            .map(|i| StreamGap {
                activity_id: format!("a{i}"),
                point_count: Some(3),
                weather_only: false,
            })
            .collect()
    }

    /// Scenario: the owed queue is past the old large-download threshold.
    ///
    /// Expected behaviour: the pass starts with no ask, at any size. The
    /// governor's pace limits what it draws; a stop still holds it, and other
    /// work in flight still defers it.
    #[test]
    fn a_queue_past_the_old_large_download_threshold_starts_without_asking() {
        let past = AutostartInputs {
            owed: 10 * STREAM_CONSENT_THRESHOLD as u64,
            originals_owed: 0,
            elevation_owed: 0,
            cutover_pending: false,
            cutover_running: false,
            detection_enabled: true,
            stopped_by_athlete: false,
        };
        assert_eq!(autostart_verdict(past), AutostartVerdict::Start);
        assert_eq!(
            autostart_verdict(AutostartInputs {
                stopped_by_athlete: true,
                ..past
            }),
            AutostartVerdict::Held
        );
        assert_eq!(
            autostart_verdict(AutostartInputs {
                elevation_owed: 1,
                ..past
            }),
            AutostartVerdict::Deferred
        );
    }

    /// Scenario: the stream pass and the elevation pass both read whether the
    /// owed series may be downloaded.
    ///
    /// Expected behaviour: one answer for both, the athlete's stop alone.
    #[test]
    fn the_series_permission_is_the_athletes_stop_alone() {
        assert_eq!(series_permission(true), SeriesPermission::Held);
        assert_eq!(series_permission(false), SeriesPermission::Granted);
    }

    /// Scenario: the store step reports the device storage full on the first
    /// batch.
    /// Expected behaviour: the walk stops after that one fetch rather than
    /// fetching and dropping every remaining batch.
    #[test]
    fn a_full_disk_stops_the_walk_after_one_fetch() {
        let mut asked = 0usize;
        let (_, stopped) = drain_queue_with(
            &gaps(3 * BATCH),
            |batch| {
                asked += 1;
                batch
                    .iter()
                    .map(|g| (g.activity_id.clone(), Fetched::Nothing))
                    .collect()
            },
            |_| Err(NetError::StorageFull("no space".to_string())),
            || false,
            || false,
        );
        assert!(matches!(stopped, Some(Stopped::StorageFull)));
        assert_eq!(asked, 1);
    }

    fn body(series: &[(&str, &str)]) -> Vec<u8> {
        let json: Vec<_> = series
            .iter()
            .map(|(kind, data)| format!("{{\"type\":\"{}\",\"data\":{}}}", kind, data))
            .collect();
        format!("[{}]", json.join(",")).into_bytes()
    }

    /// `latlng` carries lat in `data` and lng in `data2`, so a test body has to
    /// be shaped the way the wire shapes it or the mask comes out empty.
    fn latlng(n: usize) -> String {
        let lats: Vec<String> = (0..n).map(|i| format!("{}.0", 40 + i)).collect();
        let lngs: Vec<String> = (0..n).map(|i| format!("{}.0", 7 + i)).collect();
        format!("[{}],\"data2\":[{}]", lats.join(","), lngs.join(","))
    }

    /// Scenario: upstream re-processed an activity after this device stored its
    /// track. Its series are in a different index space, and every stored
    /// section index addresses the space the device holds.
    ///
    /// Expected behaviour: nothing is stored. Re-ingesting a moved track is the
    /// elevation pass's business, because it invalidates the catalogue.
    #[test]
    fn a_track_that_moved_upstream_stores_nothing() {
        let body = body(&[("latlng", &latlng(4)), ("watts", "[100,110,120,130]")]);

        assert!(matches!(reduce(&body, Some(4), "a1"), Fetched::Series(..)));
        assert!(
            matches!(reduce(&body, Some(3), "a1"), Fetched::Nothing),
            "the stored track holds three samples, the answer covers four"
        );
    }

    /// An activity with no track has no mask and no track length to match, so
    /// its series are kept in the server's own sample index, with the `time`
    /// series that addresses them.
    #[test]
    fn a_trackless_answer_keeps_its_series_in_the_servers_sample_index() {
        let body = body(&[("time", "[0,1,2]"), ("heartrate", "[90,null,95]")]);

        let Fetched::Samples(series) = reduce(&body, None, "a1") else {
            panic!("a trackless answer with heart rate is something to store");
        };
        assert_eq!(
            series.iter().map(|s| s.kind.as_str()).collect::<Vec<_>>(),
            vec!["time", "heartrate"]
        );
        assert_eq!(series[1].data, vec![Some(90.0), None, Some(95.0)]);
    }

    /// Whole passes through `run_stream_backfill` and `start_stream_backfill`
    /// against the process-wide engine and a local mock upstream. They hold the
    /// crate lock: the engine, the connectivity state, the credential and the
    /// single-run slot are all process-wide.
    mod pass {
        use super::*;

        /// Scenario: a pass an earlier test started is still in flight when
        /// the next test takes the crate lock.
        ///
        /// Expected behaviour: taking the lock waits for that pass, so the
        /// next test's own pass is not refused as already running.
        #[test]
        fn the_crate_lock_waits_for_a_stream_pass_in_flight() {
            let _serial = crate::test_globals::serial_global_state();
            let held = BACKFILL.claim().expect("the slot starts free");
            let release = std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(300));
                drop(held);
            });
            crate::test_globals::drain_backfill();
            assert!(!pass_running(), "the drain returned with a pass in flight");
            release.join().expect("release thread");
        }

        use crate::net::connectivity;
        use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
        use crate::persistence::with_persistent_engine;
        use crate::test_globals::{init_global_engine, serial_global_state};
        use httpmock::prelude::*;
        use std::sync::Arc;
        use tempfile::TempDir;
        use tracematch::GpsPoint;

        const POINTS: usize = 8;

        fn transport(server: &MockServer) -> Transport {
            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov).unwrap()
        }

        fn track(seed: f64) -> Vec<GpsPoint> {
            (0..POINTS)
                .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                .collect()
        }

        /// A fresh process-wide engine holding one track per id, none with
        /// streams, so every id is in the derived queue.
        fn engine_with(ids: &[&str]) -> TempDir {
            let tmp = init_global_engine("stream_backfill.db");
            crate::net::sync::set_credentials_from_native("api_key", "secret", "1")
                .expect("test credential");
            with_persistent_engine(|engine| {
                for (i, id) in ids.iter().enumerate() {
                    engine
                        .add_activity(id.to_string(), track(i as f64 * 0.05), "Ride".into())
                        .expect("add activity");
                }
                crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
            })
            .expect("engine");
            tmp
        }

        fn queue() -> Vec<String> {
            let mut ids: Vec<String> =
                with_persistent_engine(|e| e.activities_missing_streams(STREAM_ATTEMPT_LIMIT))
                    .expect("engine")
                    .expect("queue")
                    .into_iter()
                    .map(|g| g.activity_id)
                    .collect();
            ids.sort();
            ids
        }

        fn serves<'a>(
            server: &'a MockServer,
            upstream: &str,
            series: &[(&str, &str)],
        ) -> httpmock::Mock<'a> {
            let body = body(series);
            let path = format!("/activity/{upstream}/streams.json");
            server.mock(|when, then| {
                when.method(GET).path(path);
                then.status(200).body(body);
            })
        }

        fn watts() -> String {
            format!("[{}]", ["150"; POINTS].join(","))
        }

        /// Scenario: one pass over a queue holding an activity with sensors, a
        /// ride with none, an activity upstream refuses, and a ride the device
        /// recorded that an upload later gave an intervals.icu id.
        ///
        /// Expected behaviour: the series land for both activities with
        /// sensors and take them out of the queue, the sensorless ride is
        /// counted as answered, the refusal is counted as failed and left
        /// unchanged, and the recorded ride is asked for under the id upstream
        /// knows it by rather than the device's own key.
        #[test]
        fn a_pass_stores_what_upstream_carries_and_counts_what_it_does_not() {
            let _serial = serial_global_state();
            connectivity::reset();
            let _tmp = engine_with(&["i1", "i2", "i3", "local-rec"]);
            with_persistent_engine(|e| e.record_upload("local-rec", "i77"))
                .expect("engine")
                .expect("upload recorded");

            let server = MockServer::start();
            let sensors = serves(
                &server,
                "i1",
                &[("latlng", &latlng(POINTS)), ("watts", &watts())],
            );
            let bare = serves(&server, "i2", &[("latlng", &latlng(POINTS))]);
            let refused = server.mock(|when, then| {
                when.method(GET).path("/activity/i3/streams.json");
                then.status(404);
            });
            let uploaded = serves(
                &server,
                "i77",
                &[("latlng", &latlng(POINTS)), ("watts", &watts())],
            );
            let by_local_key = server.mock(|when, then| {
                when.method(GET).path("/activity/local-rec/streams.json");
                then.status(500);
            });

            let run = without_items(run_stream_backfill(&transport(&server), "1"));

            assert_eq!(
                run,
                StreamBackfillRun::Finished(StreamBackfillOutcome {
                    queued: 4,
                    stored: 2,
                    empty: 1,
                    failed: 1,
                    items: Vec::new(),
                })
            );
            sensors.assert_calls(1);
            bare.assert_calls(1);
            refused.assert_calls(1);
            uploaded.assert_calls(1);
            by_local_key.assert_calls(0);
            assert_eq!(
                queue(),
                vec!["i2".to_string(), "i3".to_string()],
                "stored rows take an activity out of the queue on their own"
            );
            let progress = stream_backfill_progress();
            assert_eq!(progress.phase, STREAM_PHASE_COMPLETE);
            assert_eq!((progress.completed, progress.total), (4, 4));
            assert_eq!((progress.stored, progress.failed), (2, 1));
            assert_eq!(progress.percent(), 100);
        }

        /// Scenario: the streams endpoint fails with a 500 for one activity
        /// through every pass the attempt limit allows, while other requests
        /// prove the link works, and a second activity is answered with no
        /// series each time. The athlete then presses Try again.
        ///
        /// Expected behaviour: both leave the queue at the limit. Try again
        /// asks again for the one that never reached an answer, and the one
        /// upstream answered stays settled.
        #[test]
        fn try_again_reopens_series_a_server_fault_retired() {
            let _serial = serial_global_state();
            connectivity::reset();
            let _tmp = engine_with(&["i1", "i2"]);

            let server = MockServer::start();
            let fault = server.mock(|when, then| {
                when.method(GET).path("/activity/i1/streams.json");
                then.status(500);
            });
            let bare = serves(&server, "i2", &[("latlng", &latlng(POINTS))]);
            let gov = Governor::new(1000, Box::new(NoopPolicy)).without_backoff_waits();
            let transport = Transport::with_governor(
                server.base_url(),
                AuthMethod::ApiKey("secret"),
                Arc::new(gov),
            )
            .unwrap();

            for _ in 0..STREAM_ATTEMPT_LIMIT {
                connectivity::note_link_proof();
                run_stream_backfill(&transport, "1");
            }
            assert!(fault.calls() > 0);
            bare.assert_calls(STREAM_ATTEMPT_LIMIT as usize);
            assert!(queue().is_empty(), "both retire at the attempt limit");

            with_persistent_engine(|e| e.release_withheld_downloads())
                .expect("engine")
                .expect("release");

            assert_eq!(queue(), vec!["i1".to_string()]);
        }

        /// Scenario: a strength session recorded with heart rate and no
        /// coordinates sits beside a ride with a track, and
        /// the census says upstream holds a series for it.
        ///
        /// Expected behaviour: one pass asks about both and stores both, the
        /// session's heart rate with the clock that indexes it, and the detail
        /// selection is then answered from the device with no track and no
        /// cached body.
        #[test]
        fn a_pass_stores_a_trackless_activitys_series_for_the_detail_screen() {
            let _serial = serial_global_state();
            connectivity::reset();
            let _tmp = engine_with(&["i1"]);
            with_persistent_engine(|e| {
                e.db.execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                     VALUES ('i9', 'WeightTraining', 0, 0, 0, 0, strftime('%s', 'now') - 86400)",
                    [],
                )
                .expect("trackless activity");
                e.record_activity_census(
                    "1",
                    &[crate::net::types::ActivityCensusEntry {
                        id: "i9".to_string(),
                        start_date_local: Some("2026-09-01T08:00:00".to_string()),
                        has_series: true,
                        ..Default::default()
                    }],
                )
                .expect("census");
                crate::persistence::streams::connect_intervals_holding_synced_rows(&e.db);
            })
            .expect("engine");

            let server = MockServer::start();
            let ride = serves(
                &server,
                "i1",
                &[("latlng", &latlng(POINTS)), ("watts", &watts())],
            );
            let gym = serves(
                &server,
                "i9",
                &[("time", "[0,1,2,3]"), ("heartrate", "[90,95,100,104]")],
            );

            let run = without_items(run_stream_backfill(&transport(&server), "1"));

            assert_eq!(
                run,
                StreamBackfillRun::Finished(StreamBackfillOutcome {
                    queued: 2,
                    stored: 2,
                    empty: 0,
                    failed: 0,
                    items: Vec::new(),
                })
            );
            ride.assert_calls(1);
            gym.assert_calls(1);
            assert!(queue().is_empty());

            let raw = with_persistent_engine(|e| {
                e.read_stream_body("i9", crate::net::sync::detail_stream_types_key())
            })
            .expect("engine")
            .expect("read")
            .expect("the session's chart is on the device");
            let items: Vec<StreamDto> = serde_json::from_str(&raw).expect("a stream array");
            let of = |kind: &str| {
                items
                    .iter()
                    .find(|s| s.kind == kind)
                    .map(|s| s.data.clone())
            };
            assert_eq!(
                of("heartrate"),
                Some(vec![Some(90.0), Some(95.0), Some(100.0), Some(104.0)])
            );
            assert_eq!(
                of("time"),
                Some(vec![Some(0.0), Some(1.0), Some(2.0), Some(3.0)])
            );
            assert_eq!(of("latlng"), None);
        }

        const WEATHER: [&str; 5] = [
            "wind_speed",
            "wind_gust",
            "wind_deg",
            "weather_temp",
            "feels_like",
        ];

        fn weather_series() -> Vec<(&'static str, String)> {
            WEATHER.iter().map(|k| (*k, watts())).collect()
        }

        /// A ride stocked before the weather was asked for: its track, a heart
        /// rate row, and a body saying upstream holds weather.
        fn stocked_before_weather(id: &str) {
            with_persistent_engine(|e| {
                e.db.execute(
                    "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, '{\"has_weather\":true}')",
                    [id],
                )
                .expect("body");
                let hr = StreamDto {
                    kind: "heartrate".to_string(),
                    data: (0..POINTS).map(|i| Some(120.0 + i as f64)).collect(),
                    data2: None,
                    lists: None,
                };
                e.store_activity_streams(id, &[hr]).expect("heart rate");
            })
            .expect("engine");
        }

        fn stored_rows(id: &str) -> Vec<(String, Vec<u8>)> {
            with_persistent_engine(|e| {
                let mut stmt = e
                    .db
                    .prepare("SELECT kind, data FROM activity_streams WHERE activity_id = ?1 ORDER BY kind")
                    .unwrap();
                stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
                    .unwrap()
                    .collect::<Result<Vec<_>, _>>()
                    .unwrap()
            })
            .expect("engine")
        }

        fn serves_types<'a>(
            server: &'a MockServer,
            types: &'static str,
            series: &[(&str, &str)],
        ) -> httpmock::Mock<'a> {
            let body = body(series);
            server.mock(|when, then| {
                when.method(GET)
                    .path("/activity/i1/streams.json")
                    .query_param("types", types);
                then.status(200).body(body);
            })
        }

        /// Scenario: a ride stocked with heart rate before the library ask
        /// named weather, whose body says upstream holds weather.
        ///
        /// Expected behaviour: one narrow ask stores the five weather rows
        /// beside the heart rate row, which is unchanged byte for byte, and
        /// the ride leaves the queue.
        #[test]
        fn a_pass_stores_the_weather_beside_the_heart_rate_it_leaves_alone() {
            let _serial = serial_global_state();
            connectivity::reset();
            let _tmp = engine_with(&["i1"]);
            stocked_before_weather("i1");
            let before = stored_rows("i1");
            assert_eq!(before.len(), 1);
            assert_eq!(queue(), vec!["i1".to_string()]);

            let server = MockServer::start();
            let owned = weather_series();
            let mut answer: Vec<(&str, &str)> = vec![("latlng", "")];
            let ll = latlng(POINTS);
            answer[0].1 = &ll;
            answer.extend(owned.iter().map(|(k, v)| (*k, v.as_str())));
            let narrow = serves_types(&server, WEATHER_STREAM_TYPES, &answer);

            run_stream_backfill(&transport(&server), "1");

            narrow.assert_calls(1);
            let after = stored_rows("i1");
            let kinds: Vec<&str> = after.iter().map(|(k, _)| k.as_str()).collect();
            assert_eq!(
                kinds,
                vec![
                    "feels_like",
                    "heartrate",
                    "weather_temp",
                    "wind_deg",
                    "wind_gust",
                    "wind_speed"
                ]
            );
            let hr =
                |rows: &[(String, Vec<u8>)]| rows.iter().find(|(k, _)| k == "heartrate").cloned();
            assert_eq!(hr(&before), hr(&after), "heart rate is unchanged");
            assert!(queue().is_empty());
        }

        /// Scenario: the narrow weather ask comes back with the coordinates
        /// and no weather.
        ///
        /// Expected behaviour: the ride is asked once more for the whole set,
        /// whose answer carries the weather, and it is stored.
        #[test]
        fn a_narrow_answer_with_no_weather_falls_back_to_the_whole_set_once() {
            let _serial = serial_global_state();
            connectivity::reset();
            let _tmp = engine_with(&["i1"]);
            stocked_before_weather("i1");

            let server = MockServer::start();
            let ll = latlng(POINTS);
            let narrow = serves_types(&server, WEATHER_STREAM_TYPES, &[("latlng", &ll)]);
            let owned = weather_series();
            let mut answer: Vec<(&str, &str)> = vec![("latlng", &ll)];
            answer.extend(owned.iter().map(|(k, v)| (*k, v.as_str())));
            let whole = serves_types(&server, DEFAULT_STREAM_TYPES, &answer);

            run_stream_backfill(&transport(&server), "1");

            narrow.assert_calls(1);
            whole.assert_calls(1);
            let kinds: Vec<String> = stored_rows("i1").into_iter().map(|(k, _)| k).collect();
            assert!(kinds.contains(&"weather_temp".to_string()), "{kinds:?}");
            assert!(queue().is_empty());
        }

        /// Scenario: upstream answers both the narrow and the whole ask with
        /// no weather, and a second pass follows.
        ///
        /// Expected behaviour: the ride is marked asked, stores nothing new,
        /// and the second pass asks nothing.
        #[test]
        fn an_answer_with_no_weather_marks_the_ask_and_the_next_pass_does_not_repeat_it() {
            let _serial = serial_global_state();
            connectivity::reset();
            let _tmp = engine_with(&["i1"]);
            stocked_before_weather("i1");
            let before = stored_rows("i1");

            let server = MockServer::start();
            let ll = latlng(POINTS);
            let narrow = serves_types(&server, WEATHER_STREAM_TYPES, &[("latlng", &ll)]);
            let whole = serves_types(&server, DEFAULT_STREAM_TYPES, &[("latlng", &ll)]);

            run_stream_backfill(&transport(&server), "1");
            assert_eq!(stored_rows("i1"), before, "nothing was stored");
            assert!(queue().is_empty(), "the answer settles the ask");

            run_stream_backfill(&transport(&server), "1");
            narrow.assert_calls(1);
            whole.assert_calls(1);
        }
    }
}

#[cfg(test)]
#[path = "tests/stream_time.rs"]
mod time_tests;
