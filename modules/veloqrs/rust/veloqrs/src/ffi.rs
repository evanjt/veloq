//! FFI bindings for mobile platforms (iOS/Android).
//!
//! This module provides the UniFFI bindings that expose Rust functionality
//! to Kotlin and Swift. The free functions exported here cover logging,
//! credentials, fetch-and-store runs, GPS passes, backfills, network state,
//! the database cutover and engine open.

use log::info;

use crate::init_logging;

#[derive(Debug, Clone, Copy, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum EngineLogLevel {
    Boot,
    Info,
}

/// Set the engine's process-wide log level after logger initialisation.
#[uniffi::export]
pub fn set_engine_log_level(level: EngineLogLevel) {
    init_logging();
    log::set_max_level(match level {
        EngineLogLevel::Boot => crate::log_level(),
        EngineLogLevel::Info => log::LevelFilter::Info,
    });
}

/// Milliseconds since the device booted, counting the time it slept, and unmoved by
/// the phone's date and time being set. `NaN` when the platform gives no reading.
#[uniffi::export]
pub fn boot_elapsed_ms() -> f64 {
    crate::clock::boot_elapsed_ms()
}

/// The name a file opened or shared into the app is kept under for the import,
/// from its first bytes and its `name`, or `None` when the import does not
/// read it. Needs no open library, so a file opened signed out is told apart
/// from a backup too.
#[uniffi::export]
pub fn import_staged_name(path: String, name: String) -> Option<String> {
    crate::net::import::staged_name(std::path::Path::new(&path), &name)
}

/// Kilograms in the athlete's weight unit, unrounded: pounds when `is_metric` is false.
#[uniffi::export]
pub fn weight_in_display_unit(kg: f64, is_metric: bool) -> f64 {
    use crate::strength::weight::{unit_for_metric, weight_in_unit};
    weight_in_unit(kg, unit_for_metric(is_metric))
}

/// A weight the athlete entered in their unit, back to the kilograms that are stored.
#[uniffi::export]
pub fn weight_to_kilograms(entered: f64, is_metric: bool) -> f64 {
    use crate::strength::weight::{stored_weight_kg, unit_for_metric};
    stored_weight_kg(entered, unit_for_metric(is_metric))
}

/// The symbol printed beside a weight in the athlete's unit, `"kg"` or `"lb"`.
#[uniffi::export]
pub fn weight_unit_symbol(is_metric: bool) -> String {
    crate::strength::weight::unit_for_metric(is_metric)
        .symbol()
        .to_string()
}

/// Result of polling download progress.
/// Used by TypeScript to show real-time progress without cross-thread callbacks.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressResult {
    /// Number of activities fetched so far
    pub completed: u32,
    /// Total number of activities to fetch
    pub total: u32,
    /// Whether a download is currently active
    pub active: bool,
}

/// Check a credential and report the athlete it belongs to, without storing it.
///
/// Standalone rather than a method on the engine, because a sign-in screen has
/// no engine: the layout opens one only once the athlete is authenticated, so
/// the engine-object form answered `engineUnavailable` on every fresh install
/// and the screen rendered that as "Failed to connect". Nothing here reads the
/// database. The transport is built from the process base URL, the runtime is
/// built on first use, and a rejected candidate deliberately leaves the sync
/// service's own state alone, since it is not an expired session.
#[uniffi::export]
pub async fn validate_credentials(
    method: String,
    secret: String,
) -> crate::net::sync::FfiCallOutcome {
    crate::net::sync::validate_credentials_detached(method, secret).await
}

/// Check a pasted Garmin Personal key and report the account it belongs to,
/// without holding it.
///
/// Standalone for the same reason as [`validate_credentials`]: the sign-in
/// screen that offers a Garmin key as the only credential has no engine yet.
/// The key is sent to Garmin's token endpoint and nowhere else, and a refused
/// key leaves nothing behind. The app keeps an accepted key in the keychain,
/// and the engine is given it once the library is open.
#[uniffi::export]
pub async fn check_garmin_key(key: String) -> crate::net::garmin_key::GarminKeyCheck {
    crate::net::garmin_key::check_garmin_key(key).await
}

/// Ask one fetch-and-store run to stop. Returns whether that run was still in
/// the queue.
///
/// Cooperative and scoped to the run: the loop checks between activities, so
/// the one in flight finishes and lands, and the attach tail still runs over
/// whatever did. The flag belongs to that run's queue entry and ends with the run, so a
/// cancel cannot reach a later download.
#[uniffi::export]
pub fn cancel_fetch_and_store(run: f64) -> bool {
    crate::net::tracks::queue::cancel_download(crate::ffi_types::uint_from_wire(run))
}

/// Ask one bulk export, record backup or detector cutover to stop, by the id
/// its screen read names. Returns whether that run was still going.
///
/// An export stops at its next activity, or its next stage for the backup,
/// removes what it had written and answers `Cancelled`. The cutover stops at
/// its next step boundary and is still owed, so the next launch runs it again.
/// The id belongs to the run and ends with it, so a stop cannot reach a later
/// one.
#[uniffi::export]
pub fn cancel_run(run: f64) -> bool {
    crate::objects::cancel_stoppable_run(crate::ffi_types::uint_from_wire(run))
}

/// Progress for one fetch run, by the id `start_fetch_and_store` returned.
///
/// The global read answers for the queue head and reports active for
/// any non-empty queue, so a caller whose own run has already finished kept
/// reading active for as long as somebody else's held the slot, and its screen
/// sat on a bar counting someone else's activities. A run that has left the
/// queue reads inactive here, whatever is still downloading.
#[uniffi::export]
pub fn get_fetch_run_progress(run: f64) -> DownloadProgressResult {
    let (completed, total, active) =
        crate::net::tracks::queue::run_download_progress(crate::ffi_types::uint_from_wire(run));
    DownloadProgressResult {
        completed,
        total,
        active,
    }
}

// =============================================================================
// Combined Fetch + Store (Eliminates FFI Round-Trip)
// =============================================================================

/// Result of the combined fetch and store operation.

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FetchAndStoreResult {
    /// Activity IDs that were successfully fetched and stored
    pub synced_ids: Vec<String>,
    /// Activity IDs that failed to fetch
    pub failed_ids: Vec<String>,
    /// Activity IDs the request budget or a refusal held back. Nothing is
    /// wrong with them: they are still owed and a later run fetches them.
    pub owed_ids: Vec<String>,
    /// Total number of activities processed
    pub total: u32,
    /// Number successfully synced
    pub success_count: u32,
    /// Total GPS points stored
    pub total_points: u32,
}

/// Sport type mapping for activities.

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySportMapping {
    pub activity_id: String,
    pub sport_type: String,
    /// Start of the activity, epoch seconds, or `None` when the caller does
    /// not know it. It decides whether the sync downloads every series or only
    /// the three the track needs, and the engine cannot supply it:
    /// `activities.start_date` is filled by the metrics sync, which lands
    /// after this one on a first run.
    pub start_date: Option<f64>,
}

/// Set the name this phone gives itself in the records it writes, so a restore
/// can say which phone a backup came from. Held for the life of the process. A
/// blank name clears it, and the records then name no phone.
#[uniffi::export]
pub fn set_backup_device_name(name: String) {
    crate::persistence::record_backup::set_writer_device_name(&name);
}

/// Convert a SQLite backup to the record format through a migrated copy.
#[uniffi::export]
pub async fn convert_legacy_database_to_record_backup(
    source_path: String,
    dest_path: String,
) -> Result<(), crate::VeloqError> {
    crate::runtime::ASYNC_RUNTIME
        .spawn_blocking(move || {
            crate::persistence::record_backup::convert_legacy_database(&source_path, &dest_path)
        })
        .await
        .unwrap_or_else(|e| Err(format!("Backup conversion thread died: {e}")))
        .map_err(crate::VeloqError::database)
}

/// What `start_gps_pass` answered.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGpsPassStart {
    /// `Started`, or why not: `Busy` keeps the pass owed until the running one
    /// ends, `Held` keeps it owed until the request budget's hold lifts,
    /// `Offline` keeps it owed until the connection returns, `NotOwed` has no
    /// track to fetch.
    pub outcome: crate::persistence::start::FfiStartOutcome,
    /// The fetch run to follow with `get_fetch_run_progress` and
    /// `take_fetch_and_store_result`, 0 when nothing started.
    pub run: f64,
    /// How many tracks the run was given.
    pub total: u32,
}

/// Start the GPS track pass over a date range, or keep it owed.
///
/// The engine reads the tracks the census still owes over the range and
/// downloads them in one bulk run, `head` first in its order. One pass runs at
/// a time: a pass asked for while one runs, one the connection cost, or one the
/// request budget held back, is kept owed and started by the engine itself,
/// when the running pass ends, on the online edge, or when the hold lifts. The
/// caller follows the run it is handed and asks again for nothing.
#[uniffi::export]
pub fn start_gps_pass(oldest: String, newest: String, head: Vec<String>) -> FfiGpsPassStart {
    init_logging();
    let started = crate::net::gps_pass::request(crate::net::gps_pass::PassRange {
        oldest,
        newest,
        head,
    });
    FfiGpsPassStart {
        outcome: started.outcome,
        run: started.run as f64,
        total: started.total,
    }
}

/// Take the result of one fetch+store run.
///
/// `run` is what `start_fetch_and_store` answered. None means that run has not
/// finished, which is what a caller polls on; it never means another caller's
/// run has finished.

#[uniffi::export]
pub fn take_fetch_and_store_result(run: f64) -> Option<FetchAndStoreResult> {
    init_logging();

    let run = crate::ffi_types::uint_from_wire(run);
    let result = crate::net::tracks::run::take_fetch_run_result(run);

    if let Some(ref r) = result {
        info!(
            "[RUST: take_fetch_and_store_result] Run {} returning result: {} synced, {} failed",
            run,
            r.success_count,
            r.failed_ids.len()
        );
    }
    // Don't log when returning None - this is called frequently during polling

    result
}

// =============================================================================
// Elevation backfill
// =============================================================================

/// Where the elevation backfill is, live or settled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "snake_case")]
pub enum FfiElevationBackfillPhase {
    Idle,
    Fetching,
    Complete,
    Partial,
    Failed,
    Paused,
    Waiting,
}

impl FfiElevationBackfillPhase {
    /// The phase as one word, for the log and the announcement.
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Fetching => "fetching",
            Self::Complete => "complete",
            Self::Partial => "partial",
            Self::Failed => "failed",
            Self::Paused => "paused",
            Self::Waiting => "waiting",
        }
    }
}

/// Progress of the one-shot elevation backfill.
///
/// `phase` is the terminal signal as well as the live one: `Complete` when
/// nothing is outstanding, `Partial` when the pass finished but activities
/// remain for a later run, `Failed` when it could not proceed at all.
///
/// The single re-cut that follows a conversion runs detached and reports
/// through `DetectionManager::get_progress`, so this record covers the download
/// alone rather than duplicating a second detection progress surface.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct ElevationBackfillProgress {
    pub phase: FfiElevationBackfillPhase,
    /// Activities this run has finished with.
    pub completed: u32,
    /// Activities the run started with.
    pub total: u32,
    /// Activities whose fetch failed, so a later run retries them.
    pub failed: u32,
    /// Whole percent of the queue handled. An empty queue reads 100.
    pub percent: u32,
    /// When a waiting pass resumes, epoch milliseconds. `None` in every other
    /// phase.
    pub resumes_at: Option<f64>,
}

/// Tell the engine what TypeScript sees on the network, and whether the
/// reading is the one taken as the app came back from the background.
///
/// The network lifecycle is Rust's, and nothing in the crate can see the
/// network or the app's lifecycle itself, so this is the whole of its input
/// for both. Call it from the same place that calls
/// `onlineManager.setOnline`, on every transition and on foreground, so there
/// is one debounce and one edge rather than two. `foregrounded` is true only
/// for a return from the background: a re-read on a clock, or the app
/// passing through inactive for a system sheet, is not one.
///
/// The online value is advisory and only ever a reason to refuse work: a
/// state nobody has refreshed for an hour expires back to "try", and
/// an install that never calls this behaves exactly as it did before. A
/// return starts the default sync, which the sync service gates on the
/// credential.
#[uniffi::export]
pub fn set_network_online(online: bool, foregrounded: bool) {
    init_logging();
    if crate::net::connectivity::set_online(online) {
        crate::net::sync::reconnected();
    }
    if foregrounded {
        crate::net::sync::foregrounded();
    }
}

/// Tell the engine whether the athlete is touching the screen.
///
/// Call it with `true` on the first touch and again every couple of seconds
/// of a continuous gesture, and with `false` once a second has passed without
/// one. While it holds, a background pass leaves a gap at each boundary
/// between units of work, so the cores are free for the thread drawing the
/// screen. A free function over a process-wide value, like
/// [`set_network_online`], so a push before the engine opens still lands.
///
/// The value is advisory and only ever a reason to wait longer: one nobody has
/// refreshed for five seconds expires back to idle, and an install that never
/// calls this behaves exactly as it did before.
#[uniffi::export]
pub fn set_interacting(interacting: bool) {
    init_logging();
    crate::net::pacing::set_interacting(interacting);
}

/// Ask the elevation and stream downloads again now, through the path the
/// engine's own sleeper takes, so the governor still decides what is sent.
/// Refused, with the time it lifts, while a Retry-After, a cooldown or the
/// request budget holds them.
#[uniffi::export]
pub fn retry_downloads_now() -> crate::FfiRetryNow {
    init_logging();
    match crate::net::resume::retry_downloads_now() {
        crate::net::resume::RetryNow::Started => crate::FfiRetryNow {
            started: true,
            held_until_ms: None,
            held_cause: None,
        },
        crate::net::resume::RetryNow::Held(hold) => crate::FfiRetryNow {
            started: false,
            held_until_ms: Some(hold.until.timestamp_millis() as f64),
            held_cause: Some(crate::FfiHoldCause::from(hold.cause)),
        },
    }
}

/// Pause the elevation backfill for the rest of this process.
///
/// The pass in flight ends at its next batch and reports `paused`, and no
/// launch or resume attempt starts another until the app is reopened. Nothing
/// is persisted, so a forgotten pause can never strand the migration. The phase
/// is what says it is paused, so there is nothing to return.
#[uniffi::export]
pub fn pause_elevation_backfill() {
    init_logging();
    crate::net::elevation_backfill::pause_elevation_backfill()
}

/// Lift a pause on the elevation backfill and start a pass again.
///
/// The pause only a new process could clear left detection held and the
/// detector cutover unable to run, with a force-quit as the only exit. Returns
/// whether there was a pause to lift.
#[uniffi::export]
pub fn resume_elevation_backfill() -> bool {
    init_logging();
    crate::net::elevation_backfill::resume_elevation_backfill()
}

/// Whether the elevation backfill is paused in this process. Read by
/// [`get_routes_status_data`], which is what TypeScript polls.
pub fn is_elevation_backfill_paused() -> bool {
    crate::net::elevation_backfill::elevation_backfill_paused()
}

/// How many stored tracks the backfill still has to ask upstream about.
/// Zero means the library has been fully asked.
///
/// Raises rather than answering zero when it cannot answer at all. The launch
/// trigger stamps the app version on a zero and the cutover start reads one
/// as permission to cut (it answers held until the newest slice of the queue
/// is decided), so an absent engine or a locked database has to reach the
/// caller as an error.
///
/// Read by [`get_routes_status_data`], which is what TypeScript polls.
pub fn get_elevation_backfill_remaining() -> Result<u32, crate::VeloqError> {
    let remaining = crate::error::with_reader_try(|conn| {
        crate::net::elevation_backfill::pooled_elevation_backfill_remaining(conn)
    })?;
    Ok(remaining.try_into().unwrap_or(u32::MAX))
}

/// Read the elevation backfill's progress. Safe to poll at any time. Read by
/// [`get_routes_status_data`], which is what TypeScript polls.
pub fn get_elevation_backfill_progress() -> ElevationBackfillProgress {
    let snapshot = crate::net::elevation_backfill::backfill_progress();
    ElevationBackfillProgress {
        phase: snapshot.phase,
        completed: snapshot.completed,
        total: snapshot.total,
        failed: snapshot.failed,
        percent: snapshot.percent(),
        resumes_at: snapshot.resumes_at_ms.map(|ms| ms as f64),
    }
}

/// Record the athlete's yes to a large automatic download and start the pass.
#[uniffi::export]
pub fn consent_stream_backfill() -> crate::persistence::start::FfiStartOutcome {
    init_logging();
    crate::net::stream_backfill::consent_stream_backfill()
}

/// Ask the stream backfill to stop. It ends at its next batch boundary, so the
/// activities already stored stay stored. Stopping a pass held for the
/// athlete's answer is the no.
#[uniffi::export]
pub fn stop_stream_backfill() {
    init_logging();
    crate::net::stream_backfill::stop_stream_backfill()
}

/// Read the stream backfill's progress. Safe to poll at any time. Read by
/// [`get_routes_status_data`], which is what TypeScript polls.
pub fn get_stream_backfill_progress() -> StreamBackfillProgress {
    let snapshot = crate::net::stream_backfill::stream_backfill_progress();
    StreamBackfillProgress {
        phase: snapshot.phase,
        completed: snapshot.completed,
        total: snapshot.total,
        stored: snapshot.stored,
        failed: snapshot.failed,
        percent: snapshot.percent(),
        estimate_requests: snapshot.estimate_requests,
        estimate_bytes: snapshot.estimate_bytes as f64,
        resumes_at: snapshot.resumes_at_ms.map(|ms| ms as f64),
    }
}

/// Where the stream backfill is, live or settled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "snake_case")]
pub enum FfiStreamBackfillPhase {
    Idle,
    Fetching,
    Complete,
    Partial,
    Stopped,
    Failed,
    Deferred,
    Waiting,
}

impl FfiStreamBackfillPhase {
    /// The phase as one word, for the log and the announcement.
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Fetching => "fetching",
            Self::Complete => "complete",
            Self::Partial => "partial",
            Self::Stopped => "stopped",
            Self::Failed => "failed",
            Self::Deferred => "deferred",
            Self::Waiting => "waiting",
        }
    }
}

/// What a poller sees while the stream backfill runs and after it settles.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct StreamBackfillProgress {
    pub phase: FfiStreamBackfillPhase,
    /// Activities this pass has finished with, however they ended.
    pub completed: u32,
    /// Activities the pass started with.
    pub total: u32,
    /// Activities whose series landed in the store.
    pub stored: u32,
    /// Activities whose fetch failed, so the next pass asks about them again.
    pub failed: u32,
    /// Whole-percent progress. An empty queue is 100, not 0.
    pub percent: u32,
    /// Requests the held pass would make. Meaningful while awaiting consent.
    pub estimate_requests: u32,
    /// Bytes on the wire the held pass would download.
    pub estimate_bytes: f64,
    /// When a waiting pass resumes, epoch milliseconds. `None` in every other
    /// phase.
    pub resumes_at: Option<f64>,
}

/// Whether the Corridor-to-Unified cutover is still owed. Not exported: a
/// screen asks [`is_cutover_held`], which also answers for a run in flight.
pub fn is_cutover_pending() -> bool {
    crate::persistence::cutover::cutover_pending()
}

/// Whether the cutover holds detection, owed or running. The one answer every
/// screen that defers to the migration reads.
#[uniffi::export]
pub fn is_cutover_held() -> bool {
    crate::persistence::cutover::cutover_held()
}

/// Where a detector cutover is, live or settled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "snake_case")]
pub enum FfiCutoverPhase {
    Idle,
    Draining,
    Archiving,
    Detecting,
    Diffing,
    Complete,
    Failed,
    /// Failed once the new catalogue had landed.
    FailedAfterApply,
}

impl FfiCutoverPhase {
    /// The phase as one word, for the log and the announcement.
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Draining => "draining",
            Self::Archiving => "archiving",
            Self::Detecting => "detecting",
            Self::Diffing => "diffing",
            Self::Complete => "complete",
            Self::Failed => "failed",
            Self::FailedAfterApply => "failed_after_apply",
        }
    }
}

/// How far a detector cutover has got. The phase is the whole story: a cut has
/// no unit of work to count, unlike the elevation queue.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct CutoverProgress {
    pub phase: FfiCutoverPhase,
    /// Whether a run holds the slot right now.
    pub running: bool,
    /// The running cutover's id, for `cancel_run`.
    pub run: Option<f64>,
}

/// Every background-job figure the routes and settings screens poll, in one
/// read.
///
/// Four timers used to poll four exports on the one screen, each taking the
/// engine lock on its own interval, and `get_elevation_backfill_remaining` was
/// read from three files on three schedules. This is a poller consolidation
/// and not a screen read: it carries no catalogue, nothing it holds is drawn
/// as content, and it is refreshed by a tick rather than by an announcement,
/// because progress deliberately has no observer event. The binding blocks the
/// Rust thread until JavaScript returns, so a per-item event would park the
/// worker it is reporting on.
///
/// Two figures are deliberately not here. The stored cutover diff is read once
/// when the run settles, and parsing it walks every section. The count of
/// activities awaiting a detect is a `COUNT` under the engine's write lock, so
/// a tick landing while a sync write holds it stalls the caller for as long as
/// that write runs; it changes only when activities land or a detect applies,
/// which are both announced, so it is read on those channels instead.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRoutesStatusData {
    /// The running detection, or `None` when no run holds the slot.
    pub detection: Option<crate::FfiDetectionProgress>,
    /// How the last finished detect ended: `Idle`, `Complete` or `Error`. Read
    /// beside the progress rather than through `poll`, which takes the run's
    /// completion out from under the follower waiting on it.
    pub detection_outcome: crate::FfiDetectionStatus,
    pub stream: StreamBackfillProgress,
    /// Activities with no stored series, on the same terms as the elevation
    /// count: withheld while a pass runs, null when it cannot be answered.
    pub stream_remaining: Option<u32>,
    /// What downloading those activities' series would use, in bytes, priced
    /// from the same rows as `stream_remaining`. Withheld and null on the same
    /// terms, so a null is "cannot answer" and never a free download.
    pub stream_remaining_bytes: Option<f64>,
    pub elevation: ElevationBackfillProgress,
    /// How many stored tracks the elevation backfill has still to ask about.
    ///
    /// `None` is "cannot answer", which is what an absent engine or a locked
    /// database gives, and the triggers read it differently from a zero: a
    /// zero is permission to stop, a null is a reason to try again. Not read
    /// while a pass is running, where the progress figures say more.
    pub elevation_remaining: Option<u32>,
    pub elevation_paused: bool,
    pub cutover: CutoverProgress,
    /// The retired map's ground pairs are being worked out in the background.
    pub retired_pairs_running: bool,
}

/// Read every routes background-job figure at once. Safe to poll at any time.
#[uniffi::export]
pub fn get_routes_status_data() -> FfiRoutesStatusData {
    let detection = crate::objects::DetectionManager::new()
        .get_progress()
        .ok()
        .flatten();

    let detection_outcome = crate::objects::DetectionManager::new().last_outcome();

    let stream = get_stream_backfill_progress();
    let (stream_remaining, stream_remaining_bytes) =
        if stream.phase == crate::net::stream_backfill::STREAM_PHASE_FETCHING {
            (None, None)
        } else {
            let read = crate::error::with_reader(|conn| {
                let (_, bytes) = crate::net::stream_backfill::queue_estimate(conn)?;
                let cover = crate::net::stream_backfill::owed_cover(conn)?;
                Ok::<_, rusqlite::Error>((cover.covered, bytes))
            });
            match read {
                Ok(Ok((covered, bytes))) => (
                    Some(covered.try_into().unwrap_or(u32::MAX)),
                    Some(bytes as f64),
                ),
                _ => (None, None),
            }
        };

    let elevation = get_elevation_backfill_progress();
    // The count is a `COUNT(*)` over the stored tracks, so it is skipped while
    // a pass is reporting its own figures, exactly as the hook that used to
    // make two calls did.
    let elevation_remaining =
        if elevation.phase == crate::net::elevation_backfill::BACKFILL_PHASE_FETCHING {
            None
        } else {
            get_elevation_backfill_remaining().ok()
        };

    FfiRoutesStatusData {
        detection,
        detection_outcome,
        stream,
        stream_remaining,
        stream_remaining_bytes,
        elevation,
        elevation_remaining,
        elevation_paused: is_elevation_backfill_paused(),
        cutover: get_cutover_progress(),
        retired_pairs_running: crate::persistence::sections::retired_map::levelling(),
    }
}

/// How far the running cutover has got. Read by [`get_routes_status_data`],
/// which is what TypeScript polls.
pub fn get_cutover_progress() -> CutoverProgress {
    CutoverProgress {
        phase: crate::persistence::cutover::cutover_phase(),
        running: crate::persistence::cutover::cutover_running(),
        run: crate::persistence::cutover::cutover_run().map(|run| run as f64),
    }
}

/// Open the library on a thread of its own and return at once, for a launch
/// that has an upgrade to run. A file with none (absent, empty or already on
/// this build's schema) answers `NotOwed` and starts nothing: the caller opens
/// it with the one blocking call. [`get_engine_open_progress`] is polled for
/// the terminal state; a second start while one runs answers `Busy`.
#[uniffi::export]
pub fn start_engine_open(db_path: String) -> crate::persistence::start::FfiStartOutcome {
    crate::persistence::open_run::start_open(db_path)
}

/// How far the off-thread open has got, and how it ended.
#[uniffi::export]
pub fn get_engine_open_progress() -> crate::persistence::open_run::FfiOpenProgress {
    crate::persistence::open_run::open_progress()
}

/// The stored cutover diff, if any.
///
/// It is persisted as JSON in a settings row, so it is parsed here rather than
/// handed across as a string for the other side to cast blind. A
/// payload that will not parse reads as no diff; a reset that will not parse is
/// dropped alone, never taking the diff it rides in.
#[uniffi::export]
pub fn get_cutover_diff() -> Option<crate::FfiCutoverDiff> {
    let json = crate::persistence::cutover::cutover_diff_payload()?;
    parse_cutover_diff(&json)
}

fn parse_cutover_diff(json: &str) -> Option<crate::FfiCutoverDiff> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    Some(crate::FfiCutoverDiff {
        token: value.get("token")?.as_str()?.to_string(),
        counts: serde_json::from_value(value.get("counts")?.clone()).ok()?,
        settings_reset: value
            .get("settings_reset")
            .cloned()
            .and_then(|reset| serde_json::from_value(reset).ok()),
    })
}

#[cfg(test)]
#[path = "tests/cutover_reads_under_a_writer.rs"]
mod cutover_reads_under_a_writer_tests;

#[cfg(test)]
#[path = "tests/ffi_tests.rs"]
mod tests;

#[cfg(test)]
/// Scenario: the cutover diff is persisted as JSON in a settings row and
/// read back long after the run that wrote it, by a version of the app
/// that may not be the one that wrote it.
///
/// Expected behaviour: the counts come back typed, an older payload
/// carrying rows is read past rather than rejected, and a reset that will
/// not parse is dropped alone rather than taking the diff with it.
#[path = "tests/cutover_diff.rs"]
mod cutover_diff;
