//! The intervals.icu sync service - the single first-class FFI contract for all
//! network I/O.
//!
//! TypeScript holds no axios client and constructs no per-call auth header. It
//! sets credentials once, issues commands (`sync_now`, `cancel`), and reads a
//! status snapshot (`get_sync_status`). The service owns a `Transport`, runs work
//! on the shared `ASYNC_RUNTIME`, and never blocks the JS thread: commands return
//! instantly after posting to the runtime; results surface through status.
//!
//! Reads follow that command + status boundary. Writes cannot: whether a
//! recording was accepted, rejected or merely delayed decides what happens to
//! the file on the device, and the caller needs that answer inline. So the
//! upload verbs are async and resolve to an `FfiCallOutcome` the caller branches
//! on, while still running their I/O on the shared runtime.

use crate::poison::Recover;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;
use std::sync::LazyLock;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use rusqlite::Result as SqlResult;

use super::coverage::RangeCoverage;
use super::error::{VeloqError, with_reader};
use super::library::LibraryCoverage;
use super::observer;
use super::observer::Announcement;
use super::start::{FfiStartOutcome, FfiStartResult};
use crate::governor;
use crate::governor::{AuthMethod, Dispatch, Intent, Lane};
use crate::net::intervals::activity_metrics_row;
use crate::net::intervals::endpoints;
use crate::net::intervals::wire::{ActivityRecord, ListedActivity, ManualActivityBody};
use crate::net::offline_prefetch::{
    ALL_TIME_CURVE_DAYS, CURVE_DAYS, CURVE_KEYS, CurveKey, curve_window, every_curve_window,
    split_curve_windows,
};
use crate::net::source::{Source, SourceWrites};
use crate::net::transport::{NetError, Transport};
use crate::net::{LiveSource, live_source};
use crate::persistence::PersistentEngine;
use crate::persistence::attempts::{Claim, JobKey, Release, now_ms};
use crate::persistence::bodies::CurveKind;

use super::record_dependency::fetch_owed_record_activities;

/// The sync's own requests paced as backfill: the census, the newest five and
/// their bodies, the window at the head of the feed and wellness. The budget
/// gives them the sync's small allowance and holds them through a cooldown.
const SYNC_REQUEST: Dispatch = Dispatch::new(Lane::Backfill, Intent::Sync);

/// The profile slice and the calendar: paced as interactive, since the feed's
/// summary card waits on them, and budgeted as the sync.
const PROFILE_SLICE: Dispatch = Dispatch::new(Lane::Interactive, Intent::Sync);

/// The library behind the head window, which nobody is waiting on.
const LIBRARY_HISTORY: Dispatch = Dispatch::new(Lane::Backfill, Intent::Backfill);

/// A window the athlete asked for, by scrolling the feed or widening the range.
const ASKED_WINDOW: Dispatch = Dispatch::new(Lane::Backfill, Intent::User);

/// The lifecycle state TypeScript renders.
///
/// Crosses as an enum: the word was stringified here and spelt again in a
/// TypeScript mirror, and every reader only ever branches on it. Wire order
/// is declaration order, so append and never reorder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum SyncState {
    Idle = 1,
    Syncing = 2,
    Paused = 3,
    AuthExpired = 4,
}

/// Authentication scheme for the held credential.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthKind {
    OAuth,
    ApiKey,
}

impl AuthKind {
    fn parse(method: &str) -> Option<AuthKind> {
        match method.to_ascii_lowercase().as_str() {
            "oauth" | "bearer" => Some(AuthKind::OAuth),
            "api_key" | "apikey" | "basic" => Some(AuthKind::ApiKey),
            _ => None,
        }
    }

    /// The scheme `secret` is sent under. Every door that turns a credential
    /// into a request goes through here, so the held credential and a
    /// candidate under check carry the same header.
    pub(crate) fn auth_method(self, secret: &str) -> AuthMethod<'_> {
        match self {
            AuthKind::OAuth => AuthMethod::Bearer(secret),
            AuthKind::ApiKey => AuthMethod::ApiKey(secret),
        }
    }
}

/// Credentials held in Rust RAM only (TypeScript owns SecureStore). Cleared on
/// logout via `clear_credentials`.
#[derive(Clone)]
struct Credentials {
    method: AuthKind,
    secret: String,
    athlete_id: String,
}

/// The status fields TypeScript reads / subscribes to.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSyncStatus {
    pub state: SyncState,
    /// Unit: count.
    pub in_flight: u32,
    /// Unit: count.
    pub completed: u32,
    /// Unit: count.
    pub total: u32,
    /// Activities the running per-activity step has handled, of
    /// `step_items_total`. Both are zero for a step that is not a walk over
    /// activities, and between steps.
    /// Unit: count.
    pub step_items_done: u32,
    /// Activities the running per-activity step owes, read when it began.
    /// Unit: count.
    pub step_items_total: u32,
    /// Which endpoint the run is on, or `None` when nothing is running. The
    /// counters beside it count steps, so this is the only field that says
    /// what the sync is actually doing.
    pub step: Option<FfiSyncStep>,
    pub last_error: Option<String>,
    /// Which kind of failure the message describes, so the banner can render a
    /// translated line rather than the engine's own English.
    pub last_error_reason: Option<FfiSyncErrorReason>,
    /// When a run last finished clean, as a millisecond RFC 3339 instant in
    /// UTC. Read from the settings row each time, so a wipe or a restore is
    /// reflected with no copy to clear. `None` before any clean run.
    pub last_success_at: Option<String>,
    /// When the work the last run left owed is asked for again, as epoch
    /// milliseconds, when it ended on a refusal or a deferral from the
    /// request budget. The engine resumes it itself at this time.
    /// Unit: epoch_millisecond.
    pub retry_at_ms: Option<f64>,
    /// The track work running beside the sync or after it: the GPS download,
    /// section detection or the heatmap pass, whichever comes first in that
    /// order, or `None` when none of them is running. Independent of `state`,
    /// which is the metadata sync's alone, so a pass the engine starts by
    /// itself after the sync has settled is reported all the same.
    pub tracks: Option<super::track_stage::FfiTrackStage>,
    /// How many activities the last download newly marked as held back by
    /// intervals.icu, which it serves as empty stubs. Zero before any download
    /// and after one that found none.
    /// Unit: count.
    pub held_back_in_last_download: u32,
}

/// Why the last sync failed, as the kind the banner branches on.
///
/// The message beside it stays, because it carries the detail a bug report
/// needs, but it is never the thing an athlete reads. A locale table keyed on
/// the message would break the first time one is reworded, so the classifying
/// happens here, where the engine already knows which case it is in.
///
/// The wire carries the variant's position, so the order here is the contract:
/// append, never reorder. The discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiSyncErrorReason {
    /// The credential was refused, 401.
    Unauthorized = 1,
    /// The server asked for a pause, 429, and the retries ran out.
    RateLimited = 2,
    /// The server answered, and with something the sync could not use: a
    /// non-success status, or a body that did not deserialise.
    Server = 3,
    /// The server was never reached. A dead radio, a captive portal, a timeout.
    Network = 4,
    /// A file on the device could not be read. Not a network failure.
    Storage = 5,
    /// There is nothing to sync with: no credential is stored, or the base URL
    /// will not build a transport.
    NotConfigured = 6,
    /// The sync stopped in a way it has no case for, including a panic.
    Internal = 7,
    /// The engine went away while the run was going: a restore, or clear and
    /// sync. Whatever the run had fetched had nowhere to land, so the run is
    /// a failure however many steps had already succeeded.
    EngineClosed = 8,
    /// The device ran out of space while the sync was writing what it had
    /// fetched: SQLite reported the disk full, or a write failed with no
    /// space left. Freeing space is the fix, not a retry.
    StorageFull = 9,
}

/// Which endpoint a running sync is on, so the line an athlete reads names the
/// work rather than a counter.
///
/// The step is the engine's to report. `completed` counts steps that landed,
/// so a label derived from it in TypeScript lags by one for every step that
/// failed, and goes wrong outright the first time the order moves.
///
/// The wire carries the variant's position, so the order here is the contract:
/// append, never reorder. The discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiSyncStep {
    /// The athlete profile: FTP, zones, the name on the settings screen.
    Athlete = 1,
    /// Per-sport settings, which the zone charts read. No run reports it now:
    /// the athlete body carries them and the athlete step stores both. Kept
    /// because the wire carries the position.
    SportSettings = 2,
    /// The wellness rows: the trailing fortnight once a year is stored, back
    /// to the oldest day still owed otherwise.
    Wellness = 3,
    /// What the account holds against what is stored, which the window step
    /// reads to know what is still owed.
    Census = 4,
    /// The newest owed window, the step a first launch waits on: the standby
    /// lifts the moment its rows land.
    Activities = 5,
    /// The power and pace curves every fitness range charts.
    Curves = 6,
    /// Interval and lap bodies for the activities that have none.
    IntervalBodies = 7,
    /// The rest of the library, behind the profile slice. Its own step because
    /// it is the backfill rather than the thing the standby is waiting on.
    RemainingActivities = 8,
    /// The newest few activities by count, ahead of every window. The step a
    /// first launch actually waits on, since the window behind it spans the
    /// whole library.
    FirstActivities = 9,
    /// The older activities a restored backup names, fetched by id so its
    /// pins, cuts and history can land without waiting for the window.
    RecordActivities = 10,
    /// Planned workouts and notes in the forward calendar window.
    Calendar = 11,
}

/// A terminal failure: the kind, and the message that describes it.
///
/// The two travel together because every site that knows one knows the other,
/// and passing them separately is how they drift apart.
#[derive(Debug, Clone)]
pub struct SyncFailure {
    pub reason: FfiSyncErrorReason,
    pub message: String,
}

impl SyncFailure {
    pub fn new(reason: FfiSyncErrorReason, message: impl Into<String>) -> Self {
        SyncFailure {
            reason,
            message: message.into(),
        }
    }

    /// The rejected credential, spelt the one way `useSyncAuthExpiry` reads.
    pub fn unauthorized() -> Self {
        SyncFailure::new(FfiSyncErrorReason::Unauthorized, "unauthorized")
    }
}

impl From<&NetError> for SyncFailure {
    fn from(e: &NetError) -> Self {
        let reason = match e {
            NetError::Unauthorized => FfiSyncErrorReason::Unauthorized,
            // A deferral reaches here only inside a refusal's cooldown, which
            // is intervals.icu asking for a pause. The install's own allowance
            // never does: `finish_refused` ends that run with nothing to report.
            NetError::RateLimited | NetError::Deferred { .. } => FfiSyncErrorReason::RateLimited,
            NetError::Http { .. } | NetError::Decode(_) => FfiSyncErrorReason::Server,
            NetError::Transport(_) => FfiSyncErrorReason::Network,
            NetError::Io(_) | NetError::Storage(_) => FfiSyncErrorReason::Storage,
            NetError::StorageFull(_) => FfiSyncErrorReason::StorageFull,
            NetError::EngineClosed => FfiSyncErrorReason::EngineClosed,
        };
        SyncFailure::new(reason, e.to_string())
    }
}

/// How a call ended, as the kind the caller branches on.
///
/// A closed set crossing as an enum rather than a word, so TypeScript compares
/// against a generated member and not a string it spelt itself. The wire
/// carries the variant's position, so the order here is the contract: append,
/// never reorder. The discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiCallKind {
    /// The server accepted the call.
    Ok = 1,
    /// The credential was refused, 401.
    Unauthorized = 2,
    /// The server asked for a pause, 429, and the retries ran out.
    RateLimited = 3,
    /// Any other status the server answered with.
    Http = 4,
    /// No response reached the server.
    Network = 5,
    /// A failure that never left the device: no credentials, an unreadable
    /// file, a body that would not serialize.
    Internal = 6,
    /// The credential held belongs to a different athlete than the one the
    /// call was made for, so nothing was sent.
    OtherAthlete = 7,
}

/// The outcome of a write, or of a credential check.
///
/// Failures come back as data rather than as a thrown error, because the caller
/// has to branch on the status: a 403 asks for write permission, a 5xx waits for
/// the queue's next attempt, and a 400 parks the recording for the athlete to
/// look at. Getting that wrong costs someone a ride, so the classification is
/// explicit here rather than inferred from an error message downstream.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCallOutcome {
    pub kind: FfiCallKind,
    /// The id the call produced or confirmed, when `kind` is `Ok`.
    pub id: Option<String>,
    /// The status the server answered with, when it answered at all.
    pub status: Option<u16>,
    /// The server's own message, when the body carried one.
    pub detail: Option<String>,
    /// When a refusal lifts, as epoch milliseconds, when `kind` is `RateLimited`
    /// and the engine knows the time: the end of the deferral or cooldown that
    /// refused the call. `None` otherwise.
    pub retry_at_ms: Option<f64>,
    /// Diagnostic text. Always present.
    pub message: String,
}

impl FfiCallOutcome {
    fn ok(id: Option<String>) -> Self {
        FfiCallOutcome {
            kind: FfiCallKind::Ok,
            id,
            status: None,
            detail: None,
            retry_at_ms: None,
            message: "ok".to_string(),
        }
    }

    /// A failure that never reached the network: no credentials, an unreadable
    /// file, a body that would not serialize.
    fn internal(message: impl Into<String>) -> Self {
        FfiCallOutcome {
            kind: FfiCallKind::Internal,
            id: None,
            status: None,
            detail: None,
            retry_at_ms: None,
            message: message.into(),
        }
    }

    fn from_error(e: &NetError) -> Self {
        let message = e.to_string();
        let (kind, status, detail, retry_at_ms) = match e {
            NetError::Unauthorized => (FfiCallKind::Unauthorized, Some(401), None, None),
            // The 429's cooldown is not in the error; the caller that holds the
            // transport names it with `with_refusal_lift`.
            NetError::RateLimited => (FfiCallKind::RateLimited, Some(429), None, None),
            // Nothing was sent, or the refusal set a cooldown: the caller
            // waits as it waits on a 429, and sends again later.
            NetError::Deferred { until } => (
                FfiCallKind::RateLimited,
                None,
                None,
                Some(until.timestamp_millis() as f64),
            ),
            NetError::Http { status, body } => {
                (FfiCallKind::Http, Some(*status), server_detail(body), None)
            }
            NetError::Transport(_) => (FfiCallKind::Network, None, None, None),
            // A decode or file failure is local. Calling it a network error
            // would queue the item for a connectivity retry that cannot help.
            NetError::Decode(_)
            | NetError::Io(_)
            | NetError::Storage(_)
            | NetError::StorageFull(_)
            | NetError::EngineClosed => (FfiCallKind::Internal, None, None, None),
        };
        FfiCallOutcome {
            kind,
            id: None,
            status,
            detail,
            retry_at_ms,
            message,
        }
    }
}

/// Names when a refused call may be asked again: a 429 that carries no time of
/// its own takes `lifts_at`, the end of the cooldown the transport holds. A
/// deferral keeps the time it came with.
fn with_refusal_lift(
    mut outcome: FfiCallOutcome,
    lifts_at: chrono::DateTime<chrono::Utc>,
) -> FfiCallOutcome {
    if outcome.kind == FfiCallKind::RateLimited && outcome.retry_at_ms.is_none() {
        outcome.retry_at_ms = Some(lifts_at.timestamp_millis() as f64);
    }
    outcome
}

/// How long a body may be and still be worth showing someone. Past this it is
/// an error page rather than a message.
const MAX_DETAIL_LEN: usize = 500;

/// The user-facing part of an error body: a `message` or `error` field if the
/// body is JSON, otherwise the body itself when it is short enough to read.
fn server_detail(body: &str) -> Option<String> {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(body) {
        for key in ["message", "error"] {
            if let Some(found) = value.get(key) {
                return Some(match found {
                    serde_json::Value::String(s) => s.clone(),
                    other => other.to_string(),
                });
            }
        }
    }
    let trimmed = body.trim();
    (!trimmed.is_empty() && trimmed.len() < MAX_DETAIL_LEN).then(|| trimmed.to_string())
}

struct SyncInner {
    state: SyncState,
    in_flight: u32,
    completed: u32,
    total: u32,
    step_items_done: u32,
    step_items_total: u32,
    step: Option<FfiSyncStep>,
    last_error: Option<String>,
    last_error_reason: Option<FfiSyncErrorReason>,
    /// When the last run's refusal lifts, if it ended on one that no governor
    /// cooldown holds, and the short wait after a first transient failure.
    /// A cooldown is read from the governor, never copied here.
    retry_at: Option<chrono::DateTime<chrono::Utc>>,
    /// When the install's own allowance frees, if the last run stopped on it.
    /// Not a refusal: nothing is shown for it, and a restart waits for it.
    deferred_until: Option<chrono::DateTime<chrono::Utc>>,
    /// The install the running job claimed its slot against, so a clean finish
    /// stamps the library it ran for and never one that replaced it.
    install: Option<u64>,
    /// What holds the exclusive slot, or `None` when it is free. The one
    /// answer to whether a sync is running, and to what it was asked to do,
    /// so an interrupt can hand it back.
    running: Option<SyncRequest>,
    /// The athlete the running job was started for, so a default sync asked
    /// for by another athlete is not mistaken for one the run covers.
    running_for: Option<String>,
    cancel: bool,
    /// The last run token handed out, so no two claims share one.
    run_seq: u64,
    /// The token of the run holding the slot, 0 when none does. A run's
    /// terminal transition counts only while its token is this one.
    run_token: u64,
    /// A credential the profile confirmed as rejected. Set by the park and
    /// cleared only by a credential change, so the running sync's own
    /// terminal transition cannot write `Idle` over it and nothing new
    /// begins on the dead token.
    auth_expired: bool,
    /// A restart waiting for the interrupted run to settle.
    resume: Option<PendingResume>,
    /// Runs refused because the slot was held, in the order they were asked
    /// for. Started by the engine as the slot frees, since a refusal that is
    /// not a network failure is retried by no edge the caller sees.
    owed: Vec<OwedRun>,
    /// Runs that failed in a way the connection coming back can cure. Moved
    /// onto `owed` on the online edge and not before, so a run that keeps
    /// failing costs one attempt per edge rather than a loop.
    owed_to_reconnect: Vec<OwedRun>,
    /// Whether a short-wait retry was already scheduled since the last clean
    /// run, so a failure that repeats it is shown rather than chased again.
    transient_retried: bool,
}

impl SyncInner {
    /// Keep `run` owed to the slot, once.
    fn owe(&mut self, run: OwedRun) {
        owe_into(&mut self.owed, run);
    }

    /// Keep `run` owed to the slot, once, unless the run in flight already
    /// fetches what it asks for.
    fn owe_unless_covered(&mut self, run: OwedRun) {
        if !self.running_covers(&run.request, &run.athlete_id) {
            self.owe(run);
        }
    }

    /// Whether the run in flight already fetches what `request` for
    /// `athlete_id` would. Only a default sync is covered, and only by a
    /// default sync for the same athlete, which fetches what it would have. A
    /// window fetches its own range alone, so it is never covered.
    fn running_covers(&self, request: &SyncRequest, athlete_id: &str) -> bool {
        matches!(request, SyncRequest::Full { .. })
            && matches!(self.running, Some(SyncRequest::Full { .. }))
            && self.running_for.as_deref() == Some(athlete_id)
    }
}

/// Add `run` to `queue` unless it is there already. A default sync already
/// owed for the same athlete takes the force of either ask.
fn owe_into(queue: &mut Vec<OwedRun>, run: OwedRun) {
    if let SyncRequest::Full { force } = run.request
        && let Some(SyncRequest::Full { force: held }) = queue
            .iter_mut()
            .find(|owed| {
                owed.athlete_id == run.athlete_id
                    && matches!(owed.request, SyncRequest::Full { .. })
            })
            .map(|owed| &mut owed.request)
    {
        *held |= force;
        return;
    }
    if !queue.contains(&run) {
        queue.push(run);
    }
}

/// A run the engine still owes, and whose athlete asked for it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct OwedRun {
    athlete_id: String,
    request: SyncRequest,
}

/// Whether the connection coming back can cure a run that failed this way.
///
/// The server not reached, an answer it could not use, a pause it asked for,
/// and a 401 the profile check did not confirm are all worth one more run
/// once the connection returns. A missing credential, a full disk, an
/// unreadable file, a closed engine and a panic are not: nothing about the
/// network changed them, and a closed engine's clear restarts its own run.
fn reconnect_cures(reason: FfiSyncErrorReason) -> bool {
    matches!(
        reason,
        FfiSyncErrorReason::Network
            | FfiSyncErrorReason::Server
            | FfiSyncErrorReason::RateLimited
            | FfiSyncErrorReason::Unauthorized
    )
}

/// How long a first transient failure waits before its one retry.
const TRANSIENT_RETRY_WAIT: chrono::Duration = chrono::Duration::seconds(5);

/// Whether one short wait can cure a run that failed this way: the server not
/// reached or an answer it could not use. A pause the server asked for has its
/// own time, and a 401 is not shown as a pending retry.
fn short_wait_cures(reason: FfiSyncErrorReason) -> bool {
    matches!(
        reason,
        FfiSyncErrorReason::Network | FfiSyncErrorReason::Server
    )
}

/// What a sync was started for: the default pass, or one date window.
///
/// `force` asks the default pass for the athlete body even when the stored one
/// is younger than the profile gate, so a pull to refresh or a saved recording
/// is never answered from an hours-old profile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SyncRequest {
    Full { force: bool },
    Window { oldest: String, newest: String },
}

/// A run cut short by a partial clear, and whose athlete it belonged to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Interrupted {
    pub(crate) request: SyncRequest,
    athlete_id: String,
}

struct PendingResume {
    athlete_id: String,
    start: Box<dyn FnOnce() + Send>,
}

impl Default for SyncInner {
    fn default() -> Self {
        SyncInner {
            state: SyncState::Idle,
            in_flight: 0,
            completed: 0,
            total: 0,
            step_items_done: 0,
            step_items_total: 0,
            step: None,
            last_error: None,
            last_error_reason: None,
            retry_at: None,
            deferred_until: None,
            install: None,
            running: None,
            running_for: None,
            cancel: false,
            run_seq: 0,
            run_token: 0,
            auth_expired: false,
            resume: None,
            owed: Vec::new(),
            owed_to_reconnect: Vec::new(),
            transient_retried: false,
        }
    }
}

/// The long-lived service: status + credentials + base URL. One instance lives in
/// the `SYNC_SERVICE` static; tests construct their own.
pub struct SyncService {
    inner: Mutex<SyncInner>,
    creds: Mutex<Option<Credentials>>,
    /// Bumped each time the held credential is set or cleared, inside the
    /// credentials lock. A session carries the value it was built under, so
    /// a refusal on a replaced token is told from one on the held token.
    generation: AtomicU64,
    base_url: Mutex<String>,
    /// Starts a default sync the slot refused, once it frees.
    start_full: Box<dyn Fn(bool) -> FfiStartOutcome + Send + Sync>,
    /// Starts a window the slot refused, once it frees.
    start_window: Box<dyn Fn(String, String) -> FfiStartOutcome + Send + Sync>,
}

impl SyncService {
    #[cfg(test)]
    fn new() -> Self {
        Self::starting_windows_with(|_, _| {})
    }

    #[cfg(test)]
    fn starting_windows_with(
        start_window: impl Fn(String, String) + Send + Sync + 'static,
    ) -> Self {
        Self::starting_with(
            |_| FfiStartOutcome::Started,
            move |oldest, newest| {
                start_window(oldest, newest);
                FfiStartOutcome::Started
            },
        )
    }

    fn starting_with(
        start_full: impl Fn(bool) -> FfiStartOutcome + Send + Sync + 'static,
        start_window: impl Fn(String, String) -> FfiStartOutcome + Send + Sync + 'static,
    ) -> Self {
        SyncService {
            inner: Mutex::new(SyncInner::default()),
            creds: Mutex::new(None),
            generation: AtomicU64::new(0),
            base_url: Mutex::new(crate::net::LIVE_BASE_URL.to_string()),
            start_full: Box::new(start_full),
            start_window: Box::new(start_window),
        }
    }

    fn set_credentials(&self, method: AuthKind, secret: String, athlete_id: String) {
        {
            let mut g = self.creds.lock_recover();
            *g = Some(Credentials {
                method,
                secret,
                athlete_id,
            });
            self.generation.fetch_add(1, Ordering::SeqCst);
        }
        // A credential the athlete just gave is not the one that was
        // rejected, so the park is released here and nowhere else.
        self.release_auth_park();
    }

    fn clear_credentials(&self) {
        {
            let mut g = self.creds.lock_recover();
            *g = None;
            self.generation.fetch_add(1, Ordering::SeqCst);
        }
        // A sign-out leaves nothing to be rejected, and the next sign-in must
        // not find the park still standing.
        self.release_auth_park();
        // A running sync built its transport before it spawned, with the token
        // already baked in, so clearing the credential does not stop it on its
        // own. Stop the dispatch as well, or the signed-out athlete's next step
        // still goes out and still writes what it fetches.
        self.request_cancel();
    }

    /// Whether `athlete_id` is still the athlete this device is signed in as.
    ///
    /// A sync carries the athlete it was started for and re-asks between steps,
    /// so a sign-out or a second athlete signing in stops the run rather than
    /// letting it write one athlete's data into the other's database. No
    /// credential at all authorises nobody.
    fn still_signed_in(&self, athlete_id: &str) -> bool {
        let g = self.creds.lock_recover();
        g.as_ref().is_some_and(|c| c.athlete_id == athlete_id)
    }

    /// The `Authorization` header value for the held credential, if any.
    /// Only the credential tests read this: the app resolves headers through
    /// `current_transport`.
    #[cfg(test)]
    fn auth_header(&self) -> Option<String> {
        let g = self.creds.lock_recover();
        g.as_ref()
            .map(|c| governor::format_auth_header(c.method.auth_method(&c.secret)))
    }

    /// The scheme of the held credential, or none while signed out.
    fn held_kind(&self) -> Option<AuthKind> {
        let g = self.creds.lock_recover();
        g.as_ref().map(|c| c.method)
    }

    /// Lift or restore the backfill's day cap on `gov`. Lifting is refused
    /// unless the held credential is a personal key: the shared pool of the
    /// OAuth application is not the athlete's to spend.
    fn set_backfill_cap_lifted(
        &self,
        gov: &governor::Governor,
        lifted: bool,
    ) -> Result<(), VeloqError> {
        if lifted && self.held_kind() != Some(AuthKind::ApiKey) {
            return Err(VeloqError::ParseError {
                msg: "the backfill day cap can be lifted only on a personal key sign-in"
                    .to_string(),
            });
        }
        gov.lift_backfill_cap(gov.now(), lifted);
        Ok(())
    }

    /// A credential was given: any sign-in but a personal key puts the
    /// backfill's day cap back.
    fn note_credentials_given(&self, gov: &governor::Governor, kind: AuthKind) {
        if kind != AuthKind::ApiKey {
            gov.lift_backfill_cap(gov.now(), false);
        }
    }

    /// The athlete signed out: the backfill's day cap goes back.
    fn note_signed_out(&self, gov: &governor::Governor) {
        gov.lift_backfill_cap(gov.now(), false);
    }

    /// The athlete id the held credential belongs to, if any.
    fn athlete_id(&self) -> Option<String> {
        let g = self.creds.lock_recover();
        g.as_ref().map(|c| c.athlete_id.clone())
    }

    /// Build the session the held credentials and base URL name.
    fn build_session(&self) -> Result<LiveSource, SyncFailure> {
        let creds_guard = self.creds.lock_recover();
        let creds = creds_guard.as_ref().ok_or_else(|| {
            SyncFailure::new(FfiSyncErrorReason::NotConfigured, "no credentials set")
        })?;
        let base = self.base_url.lock_recover().clone();
        let transport = Transport::new(base, creds.method.auth_method(&creds.secret))
            .map_err(|e| SyncFailure::new(FfiSyncErrorReason::NotConfigured, e))?;
        Ok(live_source(transport, creds.athlete_id.clone())
            .built_under(self.generation.load(Ordering::SeqCst)))
    }

    /// Whether the feed is offered the account search: the held credential's
    /// source answers one. With no intervals.icu credential there is no source,
    /// and the search is not offered.
    pub(crate) fn remote_search_offered(&self) -> bool {
        self.build_session().is_ok_and(|session| session.searches())
    }

    /// Whether the credential `source` was built under is still the held one.
    /// A source bound to none counts as current.
    fn holds_generation(&self, source: &impl Source) -> bool {
        source
            .credential_generation()
            .is_none_or(|g| g == self.generation.load(Ordering::SeqCst))
    }

    /// Atomically claim the running slot and move to `Syncing`. Returns false if a
    /// sync is already in flight (so commands are idempotent under rapid taps).
    #[cfg(test)]
    fn try_begin(&self) -> bool {
        self.claim_slot().is_ok()
    }

    /// Claim the slot, or name why not: a parked credential or a held slot.
    ///
    /// Both are read under the one lock that claims. Read apart, a park
    /// landing between the two reads would answer `Busy` for a credential
    /// that no retry brings back.
    #[cfg(test)]
    fn claim_slot(&self) -> Result<(), FfiStartOutcome> {
        self.claim_slot_for(SyncRequest::Full { force: false })
    }

    #[cfg(test)]
    fn claim_slot_for(&self, request: SyncRequest) -> Result<(), FfiStartOutcome> {
        self.claim_run_for(request).map(|_| ())
    }

    /// Claim the slot for `request` and return the token of the run that now
    /// holds it, or name why not.
    ///
    /// A run refused because the slot is held is kept owed under the same
    /// lock, so the finish that frees the slot cannot pass between the
    /// refusal and the record and leave it unasked. The one refusal not kept
    /// is a default sync behind a default sync for the same athlete, which
    /// fetches what it would have.
    fn claim_run_for(&self, request: SyncRequest) -> Result<u64, FfiStartOutcome> {
        let athlete_id = self.athlete_id();
        let mut inner = self.inner.lock_recover();
        if inner.auth_expired {
            return Err(FfiStartOutcome::NotConfigured);
        }
        if inner.running.is_some() {
            if let Some(athlete_id) = athlete_id {
                inner.owe_unless_covered(OwedRun {
                    athlete_id,
                    request,
                });
            }
            return Err(FfiStartOutcome::Busy);
        }
        inner.running = Some(request);
        inner.running_for = athlete_id;
        inner.run_seq += 1;
        inner.run_token = inner.run_seq;
        let token = inner.run_token;
        inner.install = Some(crate::persistence::engine_install());
        inner.cancel = false;
        inner.state = SyncState::Syncing;
        inner.total = 1;
        inner.in_flight = 1;
        inner.completed = 0;
        inner.last_error = None;
        inner.last_error_reason = None;
        inner.retry_at = None;
        inner.deferred_until = None;
        Ok(token)
    }

    /// Claim the slot and build the transport, naming why when either refuses.
    ///
    /// The two refusals are opposite situations, a slot held for a moment and a
    /// credential that is not there, and the caller's only sane reaction to
    /// them differs. Deciding it here keeps both starts honest and keeps the
    /// verdict out of the FFI methods, which cannot be tested without the
    /// global service.
    #[cfg(test)]
    fn try_start(&self) -> Result<LiveSource, FfiStartOutcome> {
        self.try_start_for(SyncRequest::Full { force: false })
    }

    fn try_start_for(&self, request: SyncRequest) -> Result<LiveSource, FfiStartOutcome> {
        let token = self.claim_run_for(request)?;
        match self.build_session() {
            Ok(session) => Ok(session.for_run(token)),
            Err(_) => {
                // No credential is a state, not a failed sync: an athlete who
                // imports files never signs in, and no run was attempted.
                self.finish(SyncState::Idle, None, false);
                Err(FfiStartOutcome::NotConfigured)
            }
        }
    }

    /// Declare how many steps the job will run, so a poll of the status shows
    /// real progress instead of a single opaque unit.
    fn begin_steps(&self, total: u32) {
        let mut inner = self.inner.lock_recover();
        inner.total = total;
        inner.completed = 0;
        inner.step = None;
        inner.step_items_done = 0;
        inner.step_items_total = 0;
        inner.in_flight = 1;
    }

    /// Name the step about to run, for the line that says what is happening.
    ///
    /// Set on entry rather than on completion, because the step an athlete is
    /// waiting on is the one in flight, not the one that just landed.
    fn begin_step(&self, step: FfiSyncStep) {
        {
            let mut inner = self.inner.lock_recover();
            inner.step = Some(step);
            inner.step_items_done = 0;
            inner.step_items_total = 0;
        }
        observer::notify(Announcement::SyncProgress);
    }

    /// Report how many activities the running step has handled of how many it
    /// owes, so a step that walks the library for minutes shows how far along
    /// it is.
    fn set_step_items(&self, done: u32, total: u32) {
        {
            let mut inner = self.inner.lock_recover();
            inner.step_items_done = done;
            inner.step_items_total = total;
        }
        observer::notify(Announcement::SyncProgress);
    }

    /// Advance the completed counter by one step.
    fn complete_step(&self) {
        {
            let mut inner = self.inner.lock_recover();
            inner.completed = (inner.completed + 1).min(inner.total);
        }
        observer::notify(Announcement::SyncProgress);
    }

    /// Terminal transition for a finished job. The one place a job ends, so it
    /// is the one place the settle is announced.
    pub fn finish(&self, state: SyncState, failure: Option<SyncFailure>, success: bool) {
        self.finish_for(None, state, failure, success);
    }

    /// The terminal transition of the run `source` was claimed for. A run that
    /// was ended or replaced since leaves the slot to whoever holds it now.
    fn finish_run(
        &self,
        source: &impl Source,
        state: SyncState,
        failure: Option<SyncFailure>,
        success: bool,
    ) {
        self.finish_for(source.run_token(), state, failure, success);
    }

    fn finish_for(
        &self,
        run: Option<u64>,
        state: SyncState,
        failure: Option<SyncFailure>,
        success: bool,
    ) {
        let stamp;
        let failed_install;
        let failed_with;
        let mut retry_at = None;
        let resume = {
            let mut inner = self.inner.lock_recover();
            if run.is_some_and(|token| token != inner.run_token) {
                log::info!("[Sync] a run that was already ended or replaced finished; ignored");
                return;
            }
            inner.run_token = 0;
            let install = inner.install.take();
            failed_install = install;
            let resume = inner.resume.take();
            // A park outlives whatever was running when it landed. Without
            // this the interrupted run's own tail wrote `Idle` over it and
            // the athlete was never told the session was gone.
            if inner.auth_expired && state != SyncState::AuthExpired {
                inner.running = None;
                inner.running_for = None;
                inner.in_flight = 0;
                inner.step = None;
                drop(inner);
                observer::notify(Announcement::SyncSettled);
                return;
            }
            stamp = install.filter(|_| success && failure.is_none() && state == SyncState::Idle);
            let ended = inner.running.take();
            let ended_for = inner.running_for.take();
            // A run cancelled on purpose is not owed again: a sign-out or a
            // clear stopped it, and the clear restarts its own.
            if let (Some(request), Some(athlete_id), Some(failure)) = (ended, ended_for, &failure)
                && state == SyncState::Idle
                && !inner.cancel
                && reconnect_cures(failure.reason)
            {
                owe_into(
                    &mut inner.owed_to_reconnect,
                    OwedRun {
                        athlete_id,
                        request,
                    },
                );
                // A phone that never reads as offline gives no edge, so the
                // first transient failure is asked again after a short wait,
                // and the pending time holds the banner back meanwhile.
                if short_wait_cures(failure.reason) && !inner.transient_retried {
                    inner.transient_retried = true;
                    let at = chrono::Utc::now() + TRANSIENT_RETRY_WAIT;
                    inner.retry_at = Some(at);
                    retry_at = Some(at);
                }
            }
            if success {
                inner.transient_retried = false;
            }
            inner.state = state;
            inner.in_flight = 0;
            inner.step = None;
            inner.step_items_done = 0;
            inner.step_items_total = 0;
            if success {
                inner.completed = inner.total;
            }
            inner.last_error_reason = failure.as_ref().map(|f| f.reason);
            failed_with = failure.as_ref().map(|f| f.message.clone());
            inner.last_error = failure.map(|f| f.message);
            // A parked credential starts nothing, so a waiting restart goes
            // with it.
            resume.filter(|_| !inner.auth_expired)
        };
        // After the service lock is released, since the engine lock is taken,
        // and before the settle is announced so a read on it sees the time.
        if let Some(install) = stamp {
            stamp_last_success(install);
        }
        if let (Some(install), Some(message)) = (failed_install, failed_with) {
            stamp_source_error(install, &message);
        }
        observer::notify(Announcement::SyncSettled);
        if let Some(resume) = resume
            && self.still_signed_in(&resume.athlete_id)
        {
            (resume.start)();
        }
        if let Some(at) = retry_at {
            crate::net::resume::resume_at(at);
        }
        self.start_owed_runs();
    }

    /// The short wait after a first transient failure has passed: the runs it
    /// left owed to the connection start again, as on an online edge.
    pub(crate) fn retry_transient_failure(&self) {
        let due = {
            let inner = self.inner.lock_recover();
            inner.transient_retried && !inner.owed_to_reconnect.is_empty()
        };
        if due {
            self.reconnected();
        }
    }

    /// The connection came back: the runs a failure left owed to it join the
    /// runs owed to the slot, unless the run in flight already fetches them,
    /// and start as it frees.
    ///
    /// The one place a failed sync or window is asked again. A screen that
    /// wanted the window asks nothing on the edge itself.
    pub(crate) fn reconnected(&self) {
        {
            let mut inner = self.inner.lock_recover();
            if inner.auth_expired {
                return;
            }
            for run in std::mem::take(&mut inner.owed_to_reconnect) {
                inner.owe_unless_covered(run);
            }
        }
        self.start_owed_runs();
    }

    /// The app came back from the background: start the default sync.
    ///
    /// The one place a return is turned into network work, so a screen
    /// mounted twice cannot start it twice and a run that settled with an
    /// error is asked again here rather than from a hook. The profile is left
    /// to its age gate. Nothing starts while the credential is parked, for no
    /// credential, which is a signed-out or demo install, or while the engine
    /// is suspended, whose resume restarts what it cut short.
    ///
    /// The return is a fresh attempt, with the network as the phone finds it
    /// now. The process lives in the background for hours and syncs there,
    /// from the resume sleeper and every online edge, where a run fails on
    /// a restricted network and spends the one short-wait retry. So the
    /// return re-arms it, and a transient failure it asks again is no longer
    /// current: the fresh attempt's own finish decides the banner, not a
    /// run that ended while nobody was looking.
    pub(crate) fn foregrounded(&self) {
        if crate::persistence::suspension::is_suspended() || self.athlete_id().is_none() {
            return;
        }
        {
            let mut inner = self.inner.lock_recover();
            if inner.auth_expired {
                return;
            }
            inner.transient_retried = false;
            if inner.last_error_reason.is_some_and(reconnect_cures) {
                inner.last_error = None;
                inner.last_error_reason = None;
            }
            // A phone that never read as offline gives no online edge, so the
            // runs a transient failure left owed to the connection are owed
            // to the return as well. The default sync joins them, once, unless
            // the run in flight already fetches it.
            for run in std::mem::take(&mut inner.owed_to_reconnect) {
                inner.owe_unless_covered(run);
            }
            inner.owe_unless_covered(OwedRun {
                athlete_id: self.athlete_id().unwrap_or_default(),
                request: SyncRequest::Full { force: false },
            });
        }
        self.start_owed_runs();
    }

    /// Start the runs the slot refused, oldest ask first, until one of them
    /// holds it again. The rest wait for that run's finish.
    ///
    /// A start that does not take the slot, a window that landed meanwhile
    /// and answers `NotOwed`, a default sync held by a cooldown, an engine not
    /// open, is passed over for the next. Nothing starts while the credential
    /// is parked or the engine is suspended: the resume that ends a suspension
    /// restarts the run it cut short, and that run's finish comes back here.
    /// A run owed for an athlete who has since signed out is dropped.
    fn start_owed_runs(&self) {
        if crate::persistence::suspension::is_suspended() {
            return;
        }
        loop {
            let next = {
                let mut inner = self.inner.lock_recover();
                if inner.running.is_some() || inner.auth_expired || inner.owed.is_empty() {
                    return;
                }
                inner.owed.remove(0)
            };
            if !self.still_signed_in(&next.athlete_id) {
                continue;
            }
            let outcome = match next.request {
                SyncRequest::Full { force } => (self.start_full)(force),
                SyncRequest::Window { oldest, newest } => (self.start_window)(oldest, newest),
            };
            // The start that refused kept the run owed to the connection, so
            // the online edge asks for it; the runs behind it would be
            // refused the same way.
            if outcome == FfiStartOutcome::Offline {
                return;
            }
        }
    }

    /// Keep a run that was refused for want of a connection owed to the
    /// connection, so the online edge starts it. A signed-out install owes
    /// nothing.
    fn owe_to_reconnect(&self, request: SyncRequest) {
        let Some(athlete_id) = self.athlete_id() else {
            return;
        };
        let mut inner = self.inner.lock_recover();
        owe_into(
            &mut inner.owed_to_reconnect,
            OwedRun {
                athlete_id,
                request,
            },
        );
    }

    /// End the run on a refusal from intervals.icu or the request budget,
    /// recording when it lifts and asking the engine to resume the work then.
    ///
    /// Only intervals.icu refusing, a 429 or the cooldown one left, is told to
    /// the athlete as a pause. The install's own allowance holding the work
    /// back is pacing, not a fault: the run ends with nothing to report, the
    /// work stays owed, and a restart waits for the allowance to free. Such a
    /// run still reports `earlier`, a step that failed before it stopped.
    fn finish_refused(
        &self,
        source: &impl Source,
        step: FfiSyncStep,
        e: &NetError,
        earlier: Option<SyncFailure>,
    ) {
        let now = chrono::Utc::now();
        if let NetError::Deferred { until } = e
            && source.cooldown_until(now).is_none()
        {
            log::info!("[Sync] {step:?} step waits for the request allowance until {until}");
            self.inner.lock_recover().deferred_until = Some(*until);
            self.finish_run(source, SyncState::Idle, earlier, false);
            crate::net::resume::resume_at(*until);
            return;
        }
        let retry_at = source.refusal_lifts_at(e, now);
        let failure = SyncFailure::from(e);
        log::info!(
            "[Sync] {:?} step refused, resuming at {:?}: {}",
            step,
            retry_at,
            failure.message
        );
        self.inner.lock_recover().retry_at =
            retry_at.filter(|_| source.cooldown_until(now).is_none());
        self.finish_run(
            source,
            SyncState::Idle,
            Some(SyncFailure::new(
                failure.reason,
                format!("{:?}: {}", step, failure.message),
            )),
            false,
        );
        if let Some(at) = retry_at {
            crate::net::resume::resume_at(at);
        }
    }

    /// Park the service on a credential the profile confirmed as rejected.
    ///
    /// The running slot is released, since nothing more will succeed on this
    /// token, but the latch is what keeps the state: a sync that was already
    /// mid-step reaches its own `finish` afterwards, and that call used to
    /// overwrite `AuthExpired` with `Idle`.
    pub fn park_auth_expired_now(&self) {
        self.park_for(None);
    }

    fn park_for(&self, run: Option<u64>) {
        {
            let mut inner = self.inner.lock_recover();
            if run.is_some_and(|token| token != inner.run_token) {
                return;
            }
            inner.auth_expired = true;
            // The run that was mid-step holds the rejected credential. Its
            // loop reads the cancel flag between steps and inside a walk, so
            // the park raises it: otherwise the run kept sending requests on
            // a token already known dead until one of them came back 401.
            inner.cancel = true;
        }
        self.finish_for(
            run,
            SyncState::AuthExpired,
            Some(SyncFailure::unauthorized()),
            false,
        );
    }

    /// Park the service on a credential `source` confirmed as rejected, when
    /// that is still the credential held. A refusal on a token that a later
    /// sign-in replaced says nothing about the new one.
    pub async fn park_if_rejected(&self, source: &impl Source) {
        if !source.confirm_rejected().await {
            log::info!("[Sync] a 401 was not confirmed by the profile, the session stands");
        } else if !self.holds_generation(source) {
            log::info!("[Sync] a 401 on a replaced credential, the new session stands");
        } else {
            self.park_auth_expired_now();
        }
    }

    /// End the run `source` was claimed for on a 401: parked when the held
    /// credential is confirmed rejected, a failed run otherwise.
    async fn end_unauthorized(&self, source: &impl Source) {
        let run = source.run_token();
        if source.confirm_rejected().await && self.holds_generation(source) {
            self.park_for(run);
        } else {
            self.finish_for(
                run,
                SyncState::Idle,
                Some(SyncFailure::from(&NetError::Unauthorized)),
                false,
            );
        }
    }

    /// Release the park. Only a credential change does this.
    fn release_auth_park(&self) {
        let mut inner = self.inner.lock_recover();
        inner.auth_expired = false;
        if inner.state == SyncState::AuthExpired {
            inner.state = SyncState::Idle;
        }
    }

    /// Soft cancel: flag the loop so it stops dispatching new work. An in-flight
    /// request is allowed to finish.
    pub(crate) fn request_cancel(&self) {
        let mut inner = self.inner.lock_recover();
        inner.cancel = true;
        // Pause dispatch while a request is in flight; the job's terminal
        // transition then settles back to Idle.
        if inner.running.is_some() {
            inner.state = SyncState::Paused;
        }
    }

    /// Cancel as `request_cancel` does and hand back what was running, or
    /// `None` when nothing was. A partial clear calls this so the run it cuts
    /// short can be started again once the wipe has ended.
    pub(crate) fn interrupt(&self) -> Option<Interrupted> {
        let running = {
            let inner = self.inner.lock_recover();
            inner.running.clone()
        };
        let athlete_id = self.athlete_id();
        self.request_cancel();
        Some(Interrupted {
            request: running?,
            athlete_id: athlete_id?,
        })
    }

    /// Start again what `interrupt` cut short, once the wipe has ended.
    ///
    /// Starts nothing when the athlete signed out or changed, or when the
    /// credential is parked as rejected. While the cancelled run still holds
    /// the slot the start is parked and `finish` runs it, so the run it
    /// replaces cannot refuse it as busy.
    pub(crate) fn resume_after_clear(
        &self,
        interrupted: Interrupted,
        start: impl FnOnce() + Send + 'static,
    ) {
        if !self.still_signed_in(&interrupted.athlete_id) {
            return;
        }
        {
            let mut inner = self.inner.lock_recover();
            if inner.auth_expired {
                return;
            }
            if inner.running.is_some() {
                inner.resume = Some(PendingResume {
                    athlete_id: interrupted.athlete_id,
                    start: Box::new(start),
                });
                return;
            }
        }
        start();
    }

    fn is_cancelled(&self) -> bool {
        self.inner.lock_recover().cancel
    }

    /// Whether the credential is parked as rejected. A run reads this before
    /// each step: a park landing from another path says nothing more will
    /// succeed on this token.
    fn is_parked(&self) -> bool {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .auth_expired
    }

    /// When the install's own allowance frees, if the last run stopped on it.
    fn deferred_until(&self) -> Option<chrono::DateTime<chrono::Utc>> {
        self.inner.lock_recover().deferred_until
    }

    pub fn snapshot(&self) -> FfiSyncStatus {
        self.snapshot_at(&crate::governor::GOVERNOR, chrono::Utc::now())
    }

    /// The status at `now`. `retry_at_ms` is when work held back may be asked
    /// for again: the governor's cooldown while one holds, else the service's
    /// own short retry while it is still ahead.
    fn snapshot_at(
        &self,
        governor: &crate::governor::Governor,
        now: chrono::DateTime<chrono::Utc>,
    ) -> FfiSyncStatus {
        let cooldown = governor.cooldown_until(now);
        // Read before the service's own lock, so no slot lock is ever taken
        // under it.
        let tracks = super::track_stage::read();
        let inner = self.inner.lock_recover();
        FfiSyncStatus {
            state: inner.state,
            in_flight: inner.in_flight,
            completed: inner.completed,
            total: inner.total,
            step_items_done: inner.step_items_done,
            step_items_total: inner.step_items_total,
            step: inner.step,
            last_error: inner.last_error.clone(),
            last_error_reason: inner.last_error_reason,
            last_success_at: read_last_success_at(),
            retry_at_ms: cooldown
                .or(inner.retry_at.filter(|at| *at > now))
                .map(|at| at.timestamp_millis() as f64),
            tracks,
            held_back_in_last_download: read_held_back_in_last_download(),
        }
    }
}

/// The count a download keeps, from the read pool like the last success.
fn read_held_back_in_last_download() -> u32 {
    crate::objects::error::with_reader(|conn| {
        crate::persistence::activity_held_back::new_in_last_download(conn).ok()
    })
    .ok()
    .flatten()
    .unwrap_or(0)
}

/// The row a clean finish writes, from the read pool so it never waits on a
/// step holding the write lock.
fn read_last_success_at() -> Option<String> {
    crate::objects::error::with_reader(|conn| {
        crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT,
        )
        .ok()
        .flatten()
    })
    .ok()
    .flatten()
}

/// Record now as the last clean finish, against the install the run began on.
/// A closed engine or an install a wipe has moved past writes nothing.
fn stamp_last_success(install: u64) {
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let written = crate::persistence::with_persistent_engine_for(install, |engine| {
        engine.set_setting(
            crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT,
            &now,
        )?;
        crate::persistence::library_sources::stamp_success(
            &engine.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
            chrono::Utc::now().timestamp(),
        )
    });
    if let Some(Err(e)) = written {
        log::warn!("veloqrs: [Sync] could not record the last clean sync: {e}");
    }
}

/// Record on the intervals.icu source what the run failed with, against the
/// install it began on.
fn stamp_source_error(install: u64, message: &str) {
    use crate::persistence::library_sources::{FfiSourceKind, stamp_error};
    let written = crate::persistence::with_persistent_engine_for(install, |engine| {
        stamp_error(&engine.db, FfiSourceKind::Intervals, message)
    });
    if let Some(Err(e)) = written {
        log::warn!("veloqrs: [Sync] could not record the source's error: {e}");
    }
}

/// The library's coverage of the signed-in athlete's account, from a
/// connection that holds no engine lock. The one read the phone's screens and
/// a linked browser both make. With no credential the figures count the
/// Garmin rows stored.
pub(crate) fn library_coverage_of(conn: &rusqlite::Connection) -> LibraryCoverage {
    let athlete_id = SYNC_SERVICE.athlete_id().unwrap_or_default();
    crate::persistence::activities::pooled::library_coverage(conn, &athlete_id)
}

/// The sync's in-memory status, as the phone's own status read answers it.
pub(crate) fn sync_status() -> FfiSyncStatus {
    SYNC_SERVICE.snapshot()
}

/// The process-wide sync service.
pub static SYNC_SERVICE: LazyLock<SyncService> = LazyLock::new(|| {
    SyncService::starting_with(|force| start_full_sync(force).outcome, start_window_sync)
});

/// The connection came back. Pushed from the FFI on the online edge.
///
/// The one place work the connection cost is asked again: the syncs and
/// windows the service keeps, the GPS track pass and a series pass the
/// connection cut short.
pub(crate) fn reconnected() {
    SYNC_SERVICE.reconnected();
    crate::objects::gps_pass::reconnected();
    crate::net::stream_backfill::reconnected();
}

/// The short wait after a first transient failure has passed.
#[cfg(not(test))]
pub(crate) fn retry_transient_failure() {
    SYNC_SERVICE.retry_transient_failure();
}

/// The app came back from the background. Pushed from the FFI with the
/// network reading the provider takes on the return.
pub(crate) fn foregrounded() {
    SYNC_SERVICE.foregrounded();
}

/// Ask the credential again, on an endpoint a live one always answers.
///
/// [`Source::confirm_rejected`] on the session, which goes straight to the
/// transport rather than through a step, so its own 401 cannot re-enter
/// [`park_auth_expired`] and recurse.
#[cfg(test)]
async fn credential_is_rejected(transport: &Transport, athlete_id: &str) -> bool {
    live_source(transport.clone(), athlete_id)
        .confirm_rejected()
        .await
}

/// Park the service on a rejected credential, once the rejection is confirmed.
///
/// Every 401 the app sees ends here, whatever raised it: a sync step, an
/// on-demand fetch, a write, or the elevation backfill. A **confirmed**
/// rejection signs the athlete out and keeps the database, and this state is
/// what `useSyncAuthExpiry` reads to do it, so a caller that reports its own
/// failure instead leaves the dead session standing.
///
/// An unconfirmed 401 leaves the state alone and the caller reports its own
/// error, so a single refusal never signs anybody out.
pub async fn park_auth_expired(source: &impl Source) {
    SYNC_SERVICE.park_if_rejected(source).await;
}

/// Releases the running slot when a sync task unwinds.
///
/// Tokio catches the panic, so without this the skipped `finish()` leaves
/// state=Syncing and `claim_slot()` refuses every later sync for the session.
pub(crate) struct FinishGuard;

impl Drop for FinishGuard {
    fn drop(&mut self) {
        if std::thread::panicking() {
            SYNC_SERVICE.finish(
                SyncState::Idle,
                Some(SyncFailure::new(
                    FfiSyncErrorReason::Internal,
                    "sync task panicked",
                )),
                false,
            );
        }
    }
}

/// How many on-demand bodies have landed in SQLite this session.
///
/// The observer is what wakes a waiting reader. This is the reconciliation
/// behind it: a body stored between engine init and the observer registering
/// announces to nobody, and the count is the only record that it landed.
static BODIES_STORED: AtomicU64 = AtomicU64::new(0);

/// The count a cold start reads to catch a body stored before it was listening.
pub fn bodies_stored() -> u64 {
    BODIES_STORED.load(Ordering::Relaxed)
}

/// How many fetched bodies had nowhere to land this session.
///
/// The engine answers `None` when it is not there: destroyed, or not yet
/// initialised. That is not a write that failed, it is bytes that came off the
/// network and were dropped, and counting it with the failures would hide it.
static BODIES_DISCARDED: AtomicU64 = AtomicU64::new(0);

/// The count of fetched bodies dropped for want of an engine to write them to.
/// The running total rides on the warning `discarded` writes, so nothing in
/// the crate reads it back except the tests that prove it moves.
#[cfg(test)]
pub(crate) fn bodies_discarded() -> u64 {
    BODIES_DISCARDED.load(Ordering::Relaxed)
}

/// The id a URL upstream needs for a stored activity.
///
/// The key is ours; `intervals_id` is the server's. They are equal for every
/// row an older build stored, and a caller can name an activity no row claims,
/// so an unknown one falls back to the key it was given.
pub(crate) async fn upstream_id(install: u64, activity_id: &str) -> Option<String> {
    let key = activity_id.to_string();
    let stored = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.intervals_id(&key)
    })
    .await
    .flatten();
    resolve_upstream(activity_id, stored)
}

/// The id a URL may name for `activity_id`, given the intervals id stored for
/// it. A key minted here that no upload has named has no id upstream, so it
/// is never turned into a URL.
fn resolve_upstream(activity_id: &str, stored: Option<String>) -> Option<String> {
    crate::persistence::origin::intervals_upstream(activity_id, stored)
}

/// `store_body_or_fail` with the outcome dropped, for tests that only read the
/// count or the announcement it leaves behind.
#[cfg(test)]
async fn store_body<F>(install: u64, kind: &'static str, activity_id: String, write: F)
where
    F: FnOnce(&mut PersistentEngine) -> SqlResult<()> + Send + 'static,
{
    let _ = store_body_or_fail(install, kind, activity_id, write).await;
}

/// Write one on-demand body, then announce it once it is actually in SQLite.
///
/// Only a successful write announces. A failed store leaves nothing for a
/// reader to find, so waking it would cost an FFI read for a body that is
/// still absent. `activity_id` is empty for a body keyed by something else,
/// such as a curve keyed by sport and window.
///
/// The observer is called after the engine lock is released, since the binding
/// blocks this thread until JavaScript returns.
///
/// The outcome is the caller's: a refused write is `NetError::Storage`, and an
/// absent engine is `EngineClosed`.
///
/// A step whose write found no engine used to count as a success: the run
/// reported `Idle` with no error and the health row stamped `lastSuccessAt`,
/// so a clear-and-sync or a restore mid-run left the athlete told the library
/// was fresh as of now while every remaining write had been dropped.
async fn store_body_or_fail<F>(
    install: u64,
    kind: &'static str,
    activity_id: String,
    write: F,
) -> Result<(), NetError>
where
    F: FnOnce(&mut PersistentEngine) -> SqlResult<()> + Send + 'static,
{
    store_bodies_or_fail(install, vec![(kind, activity_id)], write).await
}

/// [`store_body_or_fail`] for one write that lands several bodies, each
/// announced as `(kind, activity_id)` once the write is in SQLite.
async fn store_bodies_or_fail<F>(
    install: u64,
    bodies: Vec<(&'static str, String)>,
    write: F,
) -> Result<(), NetError>
where
    F: FnOnce(&mut PersistentEngine) -> SqlResult<()> + Send + 'static,
{
    let kinds = bodies
        .iter()
        .map(|(kind, _)| *kind)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>()
        .join("+");
    let failed_kinds = kinds.clone();
    let stored = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        write(engine).inspect_err(|e| {
            log::warn!("[Sync] {} store failed: {}", failed_kinds, e);
        })
    })
    .await;
    match stored {
        Some(Ok(())) => {
            BODIES_STORED.fetch_add(bodies.len() as u64, Ordering::Relaxed);
            for (kind, activity_id) in bodies {
                observer::notify(Announcement::BodyStored {
                    kind: kind.to_string(),
                    activity_id,
                });
            }
            Ok(())
        }
        // The write reached the engine and the engine refused it. Counting
        // that as a step that landed is what stamped `lastSuccessAt` on a run
        // whose page is not in the library.
        Some(Err(e)) => Err(NetError::storage(format!("{kinds} store failed"), &e)),
        // No engine answered, so nothing was even attempted.
        None => {
            for (kind, activity_id) in &bodies {
                discarded(kind, activity_id);
            }
            Err(NetError::EngineClosed)
        }
    }
}

/// Store one activity's `time` stream, then tell whoever is waiting for it.
///
/// The announcement is made after the engine lock is released, and only when
/// the write landed in SQLite: a cold start has nowhere to put the stream, and a screen
/// told it had arrived would read a gap that is still there.
///
/// Answers whether it landed: a write the engine refused or had nowhere to make
/// is an error, so the pass that asked ends as failed and its key backs off
/// rather than releasing as done.
pub(crate) async fn store_time_stream(
    install: u64,
    activity_id: String,
    times: Vec<u32>,
) -> Result<(), NetError> {
    let id = activity_id.clone();
    let stored = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.set_time_streams_flat(&[id], &times, &[0])
    })
    .await;
    if let Some(persisted) = stored {
        if persisted.is_empty() {
            log::warn!("time_stream store failed for {activity_id}: not persisted");
            Err(NetError::Storage(format!(
                "time_stream for {activity_id} not persisted"
            )))
        } else {
            observer::notify(Announcement::TimeStreamsStored(persisted));
            Ok(())
        }
    } else {
        discarded("time_stream", &activity_id);
        Err(NetError::EngineClosed)
    }
}

/// How many leftover time streams are asked for at once, by the sync tail and by the
/// on-demand pass alike.
///
/// Only activities outside the stream retention window reach here: a widened
/// fetch carries `time` with the track and stores it there. The governor paces
/// the requests either way, so this bounds the memory a chunk holds rather
/// than the rate.
pub(crate) const TIME_STREAM_CONCURRENCY: usize = 25;

/// The walk over the activities missing a `time` stream, with the fetch, the
/// store and the sign-in read handed in so every stop condition can be
/// exercised without a transport.
///
/// The sign-in read is at the boundary and not only before the walk. The
/// transport was built before the job was spawned, so it carries a token the
/// athlete can sign out of part way through: a list of a hundred would
/// otherwise keep fetching on a revoked credential until it was exhausted,
/// spending the governor's budget and writing streams into a library that is
/// about to be cleared. Signing out is not a failure, so the pass ends `Ok`
/// and the job key releases rather than backing off against whoever signs in
/// next.
///
/// A refusal ends the walk after the chunk it arrived in and is returned. A
/// per-activity 404 is skipped. Any other failure, a failed store included, does not stop the walk, and
/// the first one is returned once the walk is over, so the caller backs the key
/// off instead of releasing it as done.
async fn drain_time_streams_with<S, F, Fut, St, StFut>(
    missing: Vec<String>,
    mut still_signed_in: S,
    mut fetch: F,
    mut store: St,
) -> Result<(), NetError>
where
    S: FnMut() -> bool,
    F: FnMut(String) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u32>, NetError>>,
    St: FnMut(String, Vec<u32>) -> StFut,
    StFut: std::future::Future<Output = Result<(), NetError>>,
{
    let mut first_failure = None;
    for chunk in missing.chunks(TIME_STREAM_CONCURRENCY) {
        if !still_signed_in() {
            log::info!("[Sync] abandoning a time-stream pass, the athlete has signed out");
            return Ok(());
        }
        // The chunk is fetched together, so a long list costs one round trip
        // per chunk rather than one per activity. A wait on the whole pass
        // is bounded by the chunk count, not the list length.
        let fetched = futures::future::join_all(chunk.iter().map(|activity_id| {
            let request = fetch(activity_id.clone());
            async move { (activity_id.clone(), request.await) }
        }))
        .await;
        let mut unauthorized = false;
        let mut refusal = None;
        for (activity_id, result) in fetched {
            match result {
                // An empty answer is stored too, as a zero-length row. This lane
                // asked for exactly one thing and upstream said there is none, so
                // the row records that the question was put. Dropping it left the
                // activity named by `get_activities_missing_time_streams` on every
                // pass for the life of the install, and left the section screens
                // waiting out `TIME_STREAM_TIMEOUT_MS` for an announcement that
                // never came.
                Ok(times) => {
                    if let Err(e) = store(activity_id.clone(), times).await {
                        log::warn!("[Sync] time stream {activity_id} not stored: {e}");
                        first_failure.get_or_insert(e);
                    }
                }
                // One refusal speaks for the chunk: what already came back is
                // kept and nothing further is asked for.
                Err(NetError::Unauthorized) => unauthorized = true,
                Err(e) if e.is_refusal() => {
                    log::info!("[Sync] time stream {} held back: {}", activity_id, e);
                    refusal.get_or_insert(e);
                }
                // Upstream has no stream for this activity, so there is nothing
                // to be owed and nothing failed.
                Err(NetError::Http { status: 404, .. }) => {
                    log::warn!("[Sync] time stream {} not found upstream", activity_id);
                }
                // One activity without streams must not stop the batch; the
                // section list would stay stuck on "loading". The first such
                // failure is returned once the walk is over, so the key backs
                // off rather than releasing as done.
                Err(e) => {
                    log::warn!("[Sync] time stream {} failed: {}", activity_id, e);
                    first_failure.get_or_insert(e);
                }
            }
        }
        if unauthorized {
            return Err(NetError::Unauthorized);
        }
        if let Some(e) = refusal {
            return Err(e);
        }
    }
    match first_failure {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Record a fetched body that had no engine to be written to.
///
/// The engine answers `None` when it is gone or not yet up, and the caller
/// cannot tell that from a write nobody asked for. Both the count and the line
/// exist so the loss is visible: the request was made, the bytes came back and
/// they were dropped.
pub(crate) fn discarded(kind: &str, activity_id: &str) {
    let total = BODIES_DISCARDED.fetch_add(1, Ordering::Relaxed) + 1;
    log::warn!(
        "[Sync] {kind} discarded, no engine to store it in: {activity_id} ({total} this session)"
    );
}

/// Fetch and store a power curve for a sport and window, the work behind
/// [`SyncManager::sync_power_curve`].
async fn power_curve_job(
    install: u64,
    source: &impl Source,
    sport: String,
    days: i64,
) -> Result<(), NetError> {
    let body = source
        .power_curves(&sport, &curve_window(days), Lane::Interactive.into())
        .await?;
    store_body_or_fail(install, "power_curve", String::new(), move |engine| {
        engine.set_curve_body(CurveKind::Power, &sport, days, false, &body)
    })
    .await
}

/// Fetch and store a pace curve, the work behind [`SyncManager::sync_pace_curve`].
async fn pace_curve_job(
    install: u64,
    source: &impl Source,
    sport: String,
    days: i64,
    gap: bool,
) -> Result<(), NetError> {
    let body = source
        .pace_curves(&sport, &curve_window(days), gap, Lane::Interactive.into())
        .await?;
    store_body_or_fail(install, "pace_curve", String::new(), move |engine| {
        engine.set_curve_body(CurveKind::Pace, &sport, days, gap, &body)
    })
    .await
}

/// Fetch and store an activity's intervals, the work behind
/// [`SyncManager::sync_activity_intervals`]. An activity with no id upstream
/// asks nothing.
async fn activity_intervals_job(
    install: u64,
    source: &impl Source,
    activity_id: String,
) -> Result<(), NetError> {
    let Some(upstream) = upstream_id(install, &activity_id).await else {
        return Ok(());
    };
    let body = source
        .intervals_body(&upstream, Lane::Interactive.into())
        .await?;
    store_body_or_fail(install, "intervals", activity_id.clone(), move |engine| {
        engine.set_interval_body(&activity_id, &body)
    })
    .await
}

/// Fetch and store an activity's streams for a series selection, the work
/// behind [`SyncManager::sync_activity_streams`].
async fn activity_streams_job(
    install: u64,
    source: &impl Source,
    activity_id: String,
    types: String,
) -> Result<(), NetError> {
    let Some(upstream) = upstream_id(install, &activity_id).await else {
        return Ok(());
    };
    let body = source
        .streams_body(&upstream, &types, Lane::Interactive.into())
        .await?;
    store_body_or_fail(install, "streams", activity_id.clone(), move |engine| {
        engine.set_stream_body(&activity_id, &types, &body)
    })
    .await
}

/// Fetch and store an activity's full detail body, the work behind
/// [`SyncManager::sync_activity_detail`].
///
/// A caller may name the activity by the server's id, as a push or a deep
/// link does. When a stored row claims that id, the body is stored under that
/// row's key, so an uploaded recording keeps one row rather than gaining a
/// second under the server's id.
async fn activity_detail_job(
    install: u64,
    source: &impl Source,
    activity_id: String,
) -> Result<(), NetError> {
    let Some(upstream) = upstream_id(install, &activity_id).await else {
        return Ok(());
    };
    let named = activity_id.clone();
    let activity_id =
        crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
            engine.activity_id_for_intervals_id(&named)
        })
        .await
        .flatten()
        .unwrap_or(activity_id);
    let body = source
        .activity_body(&upstream, Lane::Interactive.into())
        .await?;
    let Some(date) = detail_body_date(&body) else {
        return Ok(());
    };
    store_body_or_fail(
        install,
        "activity_detail",
        activity_id.clone(),
        move |engine| engine.store_activity_detail_body(&activity_id, date, &body),
    )
    .await
}

/// Fetch and store the time streams the listed activities are missing, the
/// work behind [`SyncManager::sync_time_streams`]. Only an activity with an id
/// upstream is asked for.
async fn time_streams_job(
    install: u64,
    source: &impl Source,
    activity_ids: Vec<String>,
) -> Result<(), NetError> {
    let missing = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.get_activities_missing_time_streams(&activity_ids)
    })
    .await
    .unwrap_or_default();
    let mut askable = Vec::with_capacity(missing.len());
    for id in missing {
        if upstream_id(install, &id).await.is_some() {
            askable.push(id);
        }
    }
    let athlete_id = source.account().to_string();

    drain_time_streams_with(
        askable,
        || SYNC_SERVICE.still_signed_in(&athlete_id),
        |activity_id| async move {
            let Some(upstream) = upstream_id(install, &activity_id).await else {
                return Err(NetError::Storage(format!(
                    "{activity_id} has no id upstream"
                )));
            };
            source.time_stream(&upstream, Lane::Backfill.into()).await
        },
        |activity_id, times| store_time_stream(install, activity_id, times),
    )
    .await
}

/// Run an on-demand fetch unless one with the same key is already running.
///
/// The key is a lease on the attempt store rather than a process-local set.
/// A set a restart empties cannot tell a fetch that was in flight when the app
/// died from a key nobody ever asked for, so a job that died holding one used
/// to be invisibly free and a key that kept failing was re-admitted the
/// instant it landed. Both are now the store's answer: the lease is a
/// generation the engine mints at init, and a failure backs the key off.
///
/// The refusals are five opposite answers rather than one `false`. No
/// credential never becomes one by asking again. A device that has said it is
/// offline gets nothing by asking until it is back. A key already in flight
/// stops being held the moment that job lands. A key backing off lands on its
/// own schedule. And a start before the engine opens is early, not refused.
///
/// `intent` is what the job's requests are for. A start the request budget
/// would defer under that intent is held with the time the hold lifts, before
/// the lease is taken, so the key stays free for the reconnect or resume.
pub(crate) fn spawn_once<F, Fut>(key: JobKey, intent: Intent, job: F) -> FfiStartResult
where
    F: FnOnce(u64, LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<(), NetError>> + Send,
{
    spawn_once_at(key, &crate::governor::GOVERNOR, intent, now_ms, job)
}

/// The start itself, with the governor and the clock handed in.
///
/// Split out the way `drain_queue_with` and `re_ask_with` are: the backoff is
/// a pure function of the attempt count, and a test that has to spend the
/// ladder to read it asserts on wall clock, which this suite has failed on
/// twice under load. The clock is read twice, once for the claim and once for
/// the release, because the release genuinely happens later.
fn spawn_once_at<F, Fut, C>(
    key: JobKey,
    governor: &crate::governor::Governor,
    intent: Intent,
    clock: C,
    job: F,
) -> FfiStartResult
where
    F: FnOnce(u64, LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<(), NetError>> + Send,
    C: Fn() -> i64 + Send + 'static,
{
    let now = clock();
    let Ok(session) = SYNC_SERVICE.build_session() else {
        return FfiStartOutcome::NotConfigured.into();
    };
    // After the credential, because coming back online does not start a job
    // that has no credential, and the screen should name the fix that works.
    // Before the claim, so a request that cannot land takes no lease and
    // spends no backoff rung, and the reconnect that asks again finds it free.
    if crate::net::connectivity::is_offline() {
        log::info!("[Sync] {} deferred: offline", key.as_str());
        return FfiStartOutcome::Offline.into();
    }
    // Asked of the budget before the claim. A job whose requests the budget
    // would all defer still takes the lease and answers `Started`, and then
    // announces nothing, so the screen waits out its deadline. Held with the
    // time the hold lifts instead, which leaves the key free for the resume
    // that asks again. A user request is held here too while a Retry-After the
    // refusal carried runs and inside the probe interval after a probe; only
    // the request that may go as the probe gets through.
    let at = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(now)
        .unwrap_or_else(chrono::Utc::now);
    if let Some(until) = governor.deferred_until(intent, at) {
        log::info!("[Sync] {} held until {}", key.as_str(), until);
        return FfiStartResult::backing_off(until.timestamp_millis());
    }
    // Which library this job belongs to, read on the calling thread, which is
    // the one that holds the engine. The lease and every write the job makes
    // belong to it, and a restore mid-fetch installs another.
    let install = crate::persistence::engine_install();
    let claim = crate::persistence::with_persistent_engine(|engine| engine.claim_job(&key, now));
    match claim {
        // The lease lives in the engine, so a start before it opens is early
        // rather than refused for a reason that will never lift.
        None => return FfiStartOutcome::NotReady.into(),
        Some(Err(e)) => {
            log::warn!("[Sync] could not claim {}: {}", key.as_str(), e);
            return FfiStartOutcome::NotReady.into();
        }
        Some(Ok(Claim::InFlight)) => return FfiStartOutcome::Busy.into(),
        // Not `Busy`: nothing else holds the key, the last attempt failed and
        // this one would too. `Held` is the taxonomy's answer for work a stage
        // that does finish is keeping back, and it is retryable.
        Some(Ok(Claim::BackingOff { until })) => {
            log::info!("[Sync] {} is backing off until {}", key.as_str(), until);
            return FfiStartResult::backing_off(until);
        }
        Some(Ok(Claim::Taken)) => {}
    }

    crate::runtime::spawn(async move {
        // Release the key even if the job panics, or that resource could
        // never be requested again for the rest of the session. A panic is a
        // failed attempt and backs off, which is why the guard starts on
        // `Failed` and the success path has to say otherwise.
        struct ReleaseGuard<C: Fn() -> i64> {
            key: JobKey,
            release: Release,
            clock: C,
            install: u64,
        }
        impl<C: Fn() -> i64> Drop for ReleaseGuard<C> {
            fn drop(&mut self) {
                let release = std::mem::replace(&mut self.release, Release::Done);
                let at = (self.clock)();
                crate::persistence::with_persistent_engine_for(self.install, |engine| {
                    if let Err(e) = engine.release_job(&self.key, release, at) {
                        log::warn!("[Sync] could not release {}: {}", self.key.as_str(), e);
                    }
                });
            }
        }
        let mut guard = ReleaseGuard {
            key,
            release: Release::failed(FfiStartOutcome::Failed, Some("the job did not return")),
            clock,
            install,
        };

        // Kept back for the confirmation: the job consumes the session, and
        // the confirmation has to ask on the same credential that was refused.
        let confirm = session.clone();
        // The transport was built before the spawn, so it still carries a token
        // the athlete may have signed out of by the time the job is polled.
        if !SYNC_SERVICE.still_signed_in(confirm.account()) {
            log::info!("[Sync] dropping an on-demand fetch for an athlete who has signed out");
            // Nothing was asked for, so nothing failed. A backoff here would
            // hold the key against the athlete who signs in next.
            guard.release = Release::Done;
            return;
        }
        guard.release = match job(install, session).await {
            Ok(()) => Release::Done,
            Err(NetError::Unauthorized) => {
                park_auth_expired(&confirm).await;
                Release::failed(FfiStartOutcome::NotConfigured, Some("unauthorized"))
            }
            Err(e) if e.is_network_absent() => {
                log::info!("[Sync] on-demand fetch had no network: {}", e);
                Release::Deferred
            }
            // The request budget held it back, or intervals.icu refused it.
            // The work is still owed and nothing failed, so the key's backoff
            // must not grow for it.
            Err(e) if e.is_refusal() => {
                log::info!("[Sync] on-demand fetch {}", e);
                Release::Deferred
            }
            Err(e) => {
                log::warn!("[Sync] on-demand fetch failed: {}", e);
                Release::failed(FfiStartOutcome::Failed, Some(&e.to_string()))
            }
        };
    });
    FfiStartOutcome::Started.into()
}

/// A transport built from the process-wide credential, so every outbound
/// request in the app shares one client, pool, governor and retry policy.
/// `None` before TypeScript has called `set_credentials`.
/// Stand a credential up for a test, so a code path that declines without one
/// can be reached. Returns a guard that clears it again on drop: the service
/// is process-wide, and a credential left behind would change what every test
/// after it sees.
#[cfg(test)]
pub(crate) fn test_credentials() -> TestCredentials {
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "test-secret".to_string(), "1".to_string());
    TestCredentials
}

/// Take the process-wide credential away, for a test of a path that has to
/// decline without one and may run after a test that left one standing.
#[cfg(test)]
pub(crate) fn clear_test_credentials() {
    SYNC_SERVICE.clear_credentials();
}

/// Point every transport the service builds at `base`, so a test can drive a
/// production entry point, and the profile check behind a 401, against a mock.
/// The guard puts the intervals.icu address back on drop. Take
/// `serial_global_state` first: the address is process-wide.
#[cfg(test)]
pub(crate) fn test_base_url(base: String) -> TestBaseUrl {
    *SYNC_SERVICE.base_url.lock_recover() = base;
    TestBaseUrl
}

/// Hold the sync slot as a running default sync would, so a test can clear
/// under it. `SYNC_SERVICE.finish` settles it.
#[cfg(test)]
pub(crate) fn test_hold_sync_slot() {
    SYNC_SERVICE
        .claim_slot_for(SyncRequest::Full { force: false })
        .expect("nothing else holds the sync slot");
}

#[cfg(test)]
pub(crate) struct TestBaseUrl;

#[cfg(test)]
impl Drop for TestBaseUrl {
    fn drop(&mut self) {
        *SYNC_SERVICE.base_url.lock_recover() = crate::net::LIVE_BASE_URL.to_string();
    }
}

#[cfg(test)]
pub(crate) struct TestCredentials;

#[cfg(test)]
impl Drop for TestCredentials {
    fn drop(&mut self) {
        SYNC_SERVICE.clear_credentials();
    }
}

/// Take the process-wide credential away again, the counterpart of
/// [`set_credentials_from_native`] for a caller that reached Rust without
/// `SyncManager`. A held credential narrows the detection pool to the tracks
/// that already carry elevation, so one left behind starves whatever detects
/// next.
pub fn clear_credentials_from_native() {
    SYNC_SERVICE.clear_credentials();
    SYNC_SERVICE.note_signed_out(&governor::GOVERNOR);
}

/// Set the process-wide credential from a native handler, which reached Rust
/// without JavaScript and so without `SyncManager`.
///
/// Its own function rather than the `SyncManager` method because that method is
/// part of the UniFFI surface and a JNI caller has no object to call it on. The
/// method name is the same on purpose: one credential slot, two doors.
pub fn set_credentials_from_native(
    method: &str,
    secret: &str,
    athlete_id: &str,
) -> Result<(), String> {
    let kind = AuthKind::parse(method).ok_or_else(|| format!("unknown auth method: {method}"))?;
    SYNC_SERVICE.set_credentials(kind, secret.to_string(), athlete_id.to_string());
    SYNC_SERVICE.note_credentials_given(&governor::GOVERNOR, kind);
    Ok(())
}

/// The credential JavaScript hands over once the library is open. Owed work
/// that was waiting on it starts here, so no caller has to remember to ask.
pub(crate) fn give_credentials(
    method: &str,
    secret: String,
    athlete_id: String,
) -> Result<(), VeloqError> {
    let kind = AuthKind::parse(method).ok_or(VeloqError::ParseError {
        msg: format!("unknown auth method: {}", method),
    })?;
    SYNC_SERVICE.set_credentials(kind, secret, athlete_id);
    SYNC_SERVICE.note_credentials_given(&governor::GOVERNOR, kind);
    crate::net::elevation_backfill::start_owed_work();
    Ok(())
}

pub fn current_transport() -> Option<Result<Transport, String>> {
    current_session().map(|r| r.map(|session| session.transport().clone()))
}

/// The scheme of the credential the process holds, or none while signed out.
pub(crate) fn held_auth_kind() -> Option<AuthKind> {
    SYNC_SERVICE.held_kind()
}

pub(crate) fn signed_in_athlete_id() -> Option<String> {
    SYNC_SERVICE.athlete_id()
}

/// Whether the process still holds a credential for this athlete.
pub(crate) fn still_signed_in(athlete_id: &str) -> bool {
    SYNC_SERVICE.still_signed_in(athlete_id)
}

/// The session for the held credential, for a caller that has to ask on the
/// athlete's own resources. `None` before TypeScript has called
/// `set_credentials`.
/// Whether a credential is held, which is what lets a queued download run.
pub(crate) fn credentials_held() -> bool {
    SYNC_SERVICE.creds.lock_recover().is_some()
}

pub fn current_session() -> Option<Result<LiveSource, String>> {
    let creds_present = SYNC_SERVICE.creds.lock_recover().is_some();
    if !creds_present {
        return None;
    }
    Some(SYNC_SERVICE.build_session().map_err(|e| e.message))
}

/// Check a credential against `/athlete/me` and report the athlete it belongs
/// to, without storing it.
///
/// A free function because it touches no engine state: the base URL is the
/// process default until something sets it, the runtime is built on first use,
/// and nothing here opens the database. That is what lets a sign-in screen use
/// it on a fresh install, where no engine exists yet.
pub(crate) async fn validate_credentials_detached(
    method: String,
    secret: String,
) -> FfiCallOutcome {
    let Some(kind) = AuthKind::parse(&method) else {
        return FfiCallOutcome::internal(format!("unknown auth method: {}", method));
    };
    let base = SYNC_SERVICE.base_url.lock_recover().clone();
    let transport = match Transport::new(base, kind.auth_method(&secret)) {
        Ok(t) => t,
        Err(e) => return FfiCallOutcome::internal(e),
    };
    // The athlete is what this asks, so the session names none yet.
    let cooldown = transport.clone();
    let session = live_source(transport, String::new());
    // A rejected candidate is not an expired session, so unlike a write this
    // deliberately leaves the service state alone.
    let outcome = run_on_runtime(async move { credential_athlete(&session).await }).await;
    with_refusal_lift(outcome, cooldown.cooldown_lifts_at(chrono::Utc::now()))
}

/// The athlete a credential belongs to, asked on the athlete's own tap.
async fn credential_athlete(source: &impl Source) -> Result<Option<String>, NetError> {
    source
        .current_athlete(Lane::Interactive.into())
        .await
        .map(|athlete| Some(athlete.id))
}

/// Drive a request on the shared runtime and await its outcome.
///
/// The work is spawned rather than awaited in place for two reasons: this future
/// is polled by the foreign executor, which is not a tokio context, and the JS
/// thread has to stay free while a large FIT goes up.
async fn run_on_runtime<Fut>(job: Fut) -> FfiCallOutcome
where
    Fut: std::future::Future<Output = Result<Option<String>, NetError>> + Send + 'static,
{
    let (tx, rx) = tokio::sync::oneshot::channel();
    crate::runtime::spawn(async move {
        let _ = tx.send(job.await);
    });
    match rx.await {
        Ok(Ok(id)) => FfiCallOutcome::ok(id),
        Ok(Err(e)) => FfiCallOutcome::from_error(&e),
        // The task died without answering. Report it as local rather than as a
        // network failure: nothing is known about whether the write landed.
        Err(_) => FfiCallOutcome::internal("the request ended without reporting"),
    }
}

/// The refusal for a post made for one athlete while another is signed in.
///
/// The app checks the owner before it posts, but a sign-in can land in the
/// gap, and the engine posts with whatever credential it holds then. `None`
/// for a ride saved before rides carried their athlete: it has no owner to
/// compare and posts as it always did.
fn athlete_mismatch(held: &str, expected: Option<&str>) -> Option<FfiCallOutcome> {
    let expected = expected?;
    if expected == held {
        return None;
    }
    Some(FfiCallOutcome {
        kind: FfiCallKind::OtherAthlete,
        id: None,
        status: None,
        detail: None,
        retry_at_ms: None,
        message: "the signed-in athlete is not the one this was recorded for".to_string(),
    })
}

/// The athlete whose credential the service holds, `None` when it holds none.
pub(crate) fn signed_in_athlete() -> Option<String> {
    SYNC_SERVICE
        .creds
        .lock_recover()
        .as_ref()
        .map(|c| c.athlete_id.clone())
}

/// Upload a recorded activity file.
///
/// `expected_athlete_id` is the athlete the ride was recorded for. A
/// different credential held now refuses the call before anything is sent.
///
/// The FIT streams from `file_path`, so a long ride never lands in memory. The
/// call resolves when the server has answered; failures come back as an
/// outcome, not as an error.
pub(crate) async fn send_activity_file(
    expected_athlete_id: Option<String>,
    file_path: String,
    filename: String,
    fields: UploadFields,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        upload_file_job(
            &session,
            &file_path,
            &filename,
            endpoints::UploadDetails {
                external_id: Some(&fields.external_id),
                name: fields.name.as_deref(),
                description: fields.description.as_deref(),
                paired_event_id: fields.paired_event_id,
                device_name: fields.device_name.as_deref(),
            },
        )
        .await
    })
    .await
}

/// What an uploaded file carries beside its bytes.
#[derive(Debug, Default)]
pub(crate) struct UploadFields {
    pub external_id: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub paired_event_id: Option<i64>,
    pub device_name: Option<String>,
}

/// Send the file, the work behind [`send_activity_file`].
async fn upload_file_job(
    source: &impl SourceWrites,
    file_path: &str,
    filename: &str,
    details: endpoints::UploadDetails<'_>,
) -> Result<Option<String>, NetError> {
    source
        .upload_activity(file_path, filename, details, Lane::Interactive.into())
        .await
}

/// Create an activity with no file behind it, for indoor entries. See
/// `send_activity_file` for `expected_athlete_id`.
pub(crate) async fn send_manual_activity(
    expected_athlete_id: Option<String>,
    activity: ManualActivityBody,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        manual_activity_job(&session, &activity).await
    })
    .await
}

/// Create the entry, the work behind [`send_manual_activity`].
async fn manual_activity_job(
    source: &impl SourceWrites,
    activity: &ManualActivityBody,
) -> Result<Option<String>, NetError> {
    source
        .create_activity(activity, Lane::Interactive.into())
        .await
}

/// Look on intervals.icu for the activity an earlier upload may have created,
/// between two local dates, under the athlete the ride was recorded for. `Ok`
/// with an id is the activity `matches` picked, `Ok` with none says the server
/// holds no such activity, and anything else is no answer.
pub(crate) async fn find_landed_activity(
    expected_athlete_id: Option<String>,
    oldest: String,
    newest: String,
    matches: impl FnOnce(&[ListedActivity]) -> Option<String> + Send + 'static,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        landed_activity_job(&session, &oldest, &newest, matches).await
    })
    .await
}

/// List the window and pick from it, the work behind [`find_landed_activity`].
async fn landed_activity_job(
    source: &impl SourceWrites,
    oldest: &str,
    newest: &str,
    matches: impl FnOnce(&[ListedActivity]) -> Option<String>,
) -> Result<Option<String>, NetError> {
    let listed = source
        .activities_between(oldest, newest, Lane::Interactive.into())
        .await?;
    Ok(matches(&listed))
}

/// Set the effort the athlete gave an uploaded ride, as its `icu_rpe`. It names
/// the activity the upload created, so a failure never sends the file again.
///
/// `expected_athlete_id` is the athlete the ride belongs to: another account's
/// credential never sets its effort.
pub(crate) async fn send_activity_rpe(
    expected_athlete_id: Option<String>,
    intervals_id: String,
    rpe: u32,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        activity_rpe_job(&session, intervals_id, rpe).await
    })
    .await
}

/// Set the effort, the work behind [`send_activity_rpe`].
async fn activity_rpe_job(
    source: &impl SourceWrites,
    intervals_id: String,
    rpe: u32,
) -> Result<Option<String>, NetError> {
    source
        .update_activity_rpe(&intervals_id, rpe, Lane::Interactive.into())
        .await
        .map(|()| Some(intervals_id))
}

/// Read the activity an upload created back off intervals.icu.
///
/// A 200 from the upload says the server took the bytes, not that the ride
/// survived: it can be rejected, deduplicated against an existing activity or
/// lost afterwards, and the device's copy is the only other one. So the
/// recording is not deleted until this reads the activity back. `Ok` means
/// present, `Http` with 404 means gone, and everything else means unknown,
/// which is not an answer and must not be treated as one.
///
/// It goes through `run_write_for` for the credential handling rather than for
/// the verb: a confirmation refused for a dead credential parks the service
/// exactly as a refused upload does, and one asked for another athlete than the
/// one signed in is refused before any request leaves.
pub(crate) async fn read_back_activity(
    expected_athlete_id: Option<String>,
    intervals_id: String,
) -> FfiCallOutcome {
    run_write_for(expected_athlete_id, move |session| async move {
        // Paced as backfill, but the recording waits on it to be deleted, so
        // it is the athlete's request and the budget always lets it go.
        session
            .activity_body(&intervals_id, Dispatch::new(Lane::Backfill, Intent::User))
            .await
            .map(|_| Some(intervals_id))
    })
    .await
}

/// Read from intervals.icu with the held credential, keeping what the job
/// fetched beside how the call ended. The value is `None` unless the outcome
/// is `Ok`.
async fn run_fetch<T, F, Fut>(job: F) -> (FfiCallOutcome, Option<T>)
where
    T: Send + 'static,
    F: FnOnce(LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<T, NetError>> + Send + 'static,
{
    let slot = Arc::new(Mutex::new(None));
    let kept = slot.clone();
    let outcome = run_write(move |session| async move {
        let value = job(session).await?;
        *kept.lock_recover() = Some(value);
        Ok(None)
    })
    .await;
    let value = slot.lock_recover().take();
    (outcome, value)
}

/// The activity as intervals.icu holds it now, as the JSON it sent.
pub(crate) async fn fetch_activity_json(intervals_id: String) -> (FfiCallOutcome, Option<String>) {
    run_fetch(move |session| async move {
        session
            .activity_body(&intervals_id, Dispatch::new(Lane::Backfill, Intent::User))
            .await
    })
    .await
}

/// The file intervals.icu holds for the activity, byte for byte.
pub(crate) async fn fetch_activity_file(intervals_id: String) -> (FfiCallOutcome, Option<Vec<u8>>) {
    run_fetch(move |session| async move {
        session
            .original_file(&intervals_id, Dispatch::new(Lane::Backfill, Intent::User))
            .await
    })
    .await
}

/// Replace the activity's file in place from `file_path`. `Ok` with an id says
/// the file was replaced under that id, and `Ok` with none says intervals.icu
/// held that file already.
pub(crate) async fn replace_activity_file_in_place(
    intervals_id: String,
    file_path: String,
    filename: String,
    keep_intervals: bool,
) -> FfiCallOutcome {
    run_write(move |session| async move {
        replace_file_job(
            &session,
            &intervals_id,
            &file_path,
            &filename,
            keep_intervals,
        )
        .await
    })
    .await
}

/// Post the replacement, the work behind [`replace_activity_file_in_place`].
async fn replace_file_job(
    source: &impl SourceWrites,
    intervals_id: &str,
    file_path: &str,
    filename: &str,
    keep_intervals: bool,
) -> Result<Option<String>, NetError> {
    let answer = source
        .replace_activity_file(
            intervals_id,
            file_path,
            filename,
            keep_intervals,
            Lane::Interactive.into(),
        )
        .await?;
    Ok(match answer {
        endpoints::Replacement::Replaced(id) => Some(id),
        endpoints::Replacement::Unchanged => None,
    })
}

/// Run one swap step on a blocking thread: it makes several requests in a
/// row and must not hold the JavaScript thread or the calling executor.
async fn swap_off_thread<R: Send + 'static>(
    activity_id: String,
    step: fn(&dyn crate::net::garmin_swap::SwapLink, &str) -> R,
) -> R {
    let (tx, rx) = tokio::sync::oneshot::channel();
    crate::threads::spawn_named("garmin-swap", move || {
        let _ = tx.send(step(&crate::net::garmin_swap::Live, &activity_id));
    });
    rx.await.expect("the swap thread reports before it ends")
}

/// Run a write against the held credential.
async fn run_write<F, Fut>(job: F) -> FfiCallOutcome
where
    F: FnOnce(LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<Option<String>, NetError>> + Send + 'static,
{
    run_write_for(None, job).await
}

/// Run a write against the held credential, refusing when it belongs to an
/// athlete other than `expected`.
async fn run_write_for<F, Fut>(expected: Option<String>, job: F) -> FfiCallOutcome
where
    F: FnOnce(LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<Option<String>, NetError>> + Send + 'static,
{
    let session = match SYNC_SERVICE.build_session() {
        Ok(session) => session,
        Err(e) => return FfiCallOutcome::internal(e.message),
    };
    write_with(session, expected, job).await
}

/// Run a write against `session`, the credential already in hand, refusing
/// when it belongs to an athlete other than `expected`.
async fn write_with<S, F, Fut>(session: S, expected: Option<String>, job: F) -> FfiCallOutcome
where
    S: SourceWrites + Clone + 'static,
    F: FnOnce(S) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<Option<String>, NetError>> + Send + 'static,
{
    if let Some(refusal) = athlete_mismatch(session.account(), expected.as_deref()) {
        return refusal;
    }
    // Kept back for the confirmation, for the same reason as `spawn_once`.
    let confirm = session.clone();
    // A write refused for a dead credential parks the service, so an upload
    // reaches the same session-expiry path a failed sync already does. The
    // confirmation goes inside the spawn with the job: awaited out here it
    // would reach the transport from the foreign executor, which is not a
    // tokio context, and panic rather than park.
    run_on_runtime(async move {
        let result = job(session).await;
        if matches!(result, Err(NetError::Unauthorized)) {
            park_auth_expired(&confirm).await;
        }
        result
    })
    .await
}

/// How many days of wellness one request covers, and the window the sync
/// refreshes. Matches the widest range the fitness screens offer, so a range
/// change never needs a fresh request. The days held follow the library's
/// rides: older days are asked in chunks of this length back to the oldest
/// stored ride.
const WELLNESS_DAYS: i64 = 365;

/// How many days of activities one sync pulls. Matches the default range the
/// settings slider starts at, so the number the app says it holds is the
/// number it downloaded. Every accepted `sync_activities_window` ask widens
/// the window the engine records beyond this.
pub(crate) const ACTIVITY_DAYS: i64 = 90;

/// The steps `perform_sync` runs, for the progress counters TypeScript polls.
/// The activity pull is two of them: the newest owed window ahead of the rest
/// of the library, and the rest of the library behind the calendar.
const SYNC_STEPS: u32 = 10;

/// [`perform_sync_from`] over the intervals.icu session a transport and an
/// athlete make, the form the mock-server tests drive.
#[cfg(test)]
pub(crate) async fn perform_sync(
    svc: &SyncService,
    install: u64,
    transport: Transport,
    athlete_id: String,
    force: bool,
) {
    let session = live_source(transport, athlete_id);
    perform_sync_from(svc, install, &session, force).await;
}

/// The sync job: fetch the profile slice and write it into SQLite. Every step
/// is independent, so one failing endpoint does not cost the others their data.
/// A 401 is terminal, because no later step can succeed with a dead credential.
///
/// Free function over `&SyncService` so tests can drive it against a local
/// service instance, and generic over the source so they can drive it with a
/// fake that records what it was asked and when.
pub(crate) async fn perform_sync_from<S: Source>(
    svc: &SyncService,
    install: u64,
    source: &S,
    force: bool,
) {
    let athlete_id = source.account();
    if svc.is_cancelled() || svc.is_parked() || !svc.still_signed_in(athlete_id) {
        svc.finish_run(source, SyncState::Idle, None, false);
        return;
    }
    svc.begin_steps(SYNC_STEPS);
    if let Some(Err(e)) = crate::persistence::with_persistent_engine_for(install, |engine| {
        crate::persistence::activity_held_back::begin_download(&engine.db)
    }) {
        log::warn!("veloqrs: [Sync] could not reset the held-back count: {e}");
    }

    let mut last_error: Option<SyncFailure> = None;
    let cancelled = || svc.is_cancelled();

    macro_rules! step {
        ($step:expr, $body:expr) => {{
            if svc.is_cancelled() || svc.is_parked() || !svc.still_signed_in(athlete_id) {
                svc.finish_run(source, SyncState::Idle, last_error, false);
                return;
            }
            svc.begin_step($step);
            match $body {
                Ok(()) => {
                    svc.complete_step();
                    true
                }
                // The loop parks itself rather than calling
                // `park_auth_expired`: it holds its own service, which under
                // test is not the process-wide one, and it owes a terminal
                // finish either way. `park_auth_expired_now` is that finish
                // plus the latch, so a confirmed rejection refuses the next
                // `sync_now` rather than letting it spend a round trip on a
                // credential already known to be dead.
                Err(NetError::Unauthorized) => {
                    svc.end_unauthorized(source).await;
                    return;
                }
                // A refusal speaks for every step after it, so the run ends
                // here, sends nothing more and resumes when it lifts.
                Err(e) if e.is_refusal() => {
                    svc.finish_refused(source, $step, &e, last_error);
                    return;
                }
                // A failed step is not a completed one, so the counter stays
                // an honest count of what actually landed in SQLite.
                Err(e) => {
                    let failure = SyncFailure::from(&e);
                    log::warn!("[Sync] {:?} step failed: {}", $step, failure.message);
                    last_error = Some(SyncFailure::new(
                        failure.reason,
                        format!("{:?}: {}", $step, failure.message),
                    ));
                    false
                }
            }
        }};
    }

    // The profile slice first. Each part is one small request, and together
    // they fill the feed's summary card: the athlete's name, the FTP and the
    // fitness figure. Behind the activity windows they took minutes to arrive
    // on a first launch, and the card sat on its placeholders beside a feed
    // already full of cards. A step that fails costs the others nothing.
    //
    // Every foreground runs this, so the parts that rarely change are gated:
    // the athlete body, which carries the sport settings, only once the stored
    // one is older than the gate or when the caller forces it. A step skipped
    // as current still counts, so a finished run reads every step done.
    if profile_is_owed(athlete_id, force) {
        step!(FfiSyncStep::Athlete, sync_athlete(install, source).await);
    } else {
        svc.complete_step();
    }
    // Wellness asks a whole year only when the stored year is short at its
    // oldest end, a first launch above all, and then nothing the census says
    // can widen it, so it keeps its place ahead of the census for the fitness
    // figure. Otherwise it waits for the census, which names the older days
    // whose fitness and form an activity download is about to move.
    let today = chrono::Local::now().date_naive();
    let floor = oldest_stored_ride_day();
    let stored_wellness = stored_wellness_dates(today, floor);
    let answered = answered_wellness(athlete_id);
    let (whole_year, whole_year_newest, whole_year_answering) =
        wellness_request(&stored_wellness, answered, None, floor, today, force);
    let wellness_ahead =
        whole_year_newest >= today && whole_year <= today - chrono::Duration::days(WELLNESS_DAYS);
    if wellness_ahead {
        let answering = whole_year_answering;
        step!(
            FfiSyncStep::Wellness,
            sync_wellness(install, source, whole_year, Some(answering)).await
        );
    }
    // Then the census, because it is the input to every window: they ask it
    // what is still owed. A census step that fails leaves them on their fixed
    // range, which is what ran before the census existed, so the activities
    // still land.
    let census_succeeded = step!(
        FfiSyncStep::Census,
        sync_activity_history_summary(install, source).await
    );
    // Then the newest owed window on its own, ahead of the rest of the
    // library. The first-launch standby lifts on the first stored activity
    // (`src/features/home/lib/feedEmptyState.ts`), so the profile slice above
    // is the whole of what this window waits on.
    let plan = owed_activity_windows(athlete_id, census_succeeded).await;
    let windows = &plan.windows;
    if !wellness_ahead {
        step!(
            FfiSyncStep::Wellness,
            sync_wellness_to_floor(
                install,
                source,
                athlete_id,
                plan.owed_from.as_deref(),
                floor,
                force,
                &cancelled,
            )
            .await
        );
    }
    // The newest few by count before any window, because the newest window is
    // the whole library on a first launch and the athlete waits on it.
    step!(
        FfiSyncStep::FirstActivities,
        sync_newest_activities(install, source, windows, &cancelled).await
    );
    let (head, rest) = windows.split_at(windows.len().min(1));
    let has_first_use_window = first_use_window(windows).is_some();
    let head_landed = step!(
        FfiSyncStep::Activities,
        async {
            sync_activity_windows(install, source, head, SYNC_REQUEST, &cancelled).await?;
            // A window without a count-limited request ahead of it lands the
            // newest rows here, so those activities owe bodies only now.
            if !has_first_use_window {
                ready_newest_activities(install, source, &cancelled).await?;
            }
            Ok(())
        }
        .await
    );
    let (oldest, newest) = calendar_window();
    step!(
        FfiSyncStep::Calendar,
        fetch_and_store_calendar(install, source, &oldest, &newest, PROFILE_SLICE).await
    );
    // The rest of the library behind the head window and the calendar, so a
    // ninety-day backfill does not hold the fitness and health screens on
    // nothing.
    let rest_landed = step!(
        FfiSyncStep::RemainingActivities,
        sync_activity_windows(install, source, rest, LIBRARY_HISTORY, &cancelled).await
    );
    // A cancel stops the windows without an error, so it is read here too: a
    // refetch that stopped part way has not brought every body up to the set.
    if head_landed
        && rest_landed
        && !cancelled()
        && let Some(fields) = plan.fields.clone()
    {
        record_activity_fields(install, fields).await;
    }
    step!(
        FfiSyncStep::Curves,
        sync_curves(install, source, &cancelled).await
    );
    step!(
        FfiSyncStep::IntervalBodies,
        sync_interval_bodies(install, source, &cancelled, &|done, total| {
            svc.set_step_items(done, total)
        })
        .await
    );
    step!(
        FfiSyncStep::RecordActivities,
        fetch_owed_record_activities(install, source, &cancelled, &|done, total| {
            svc.set_step_items(done, total)
        })
        .await
    );

    // The last step returns Ok when it is cut short: a cancel ends its walk
    // and a sign-out ends it before the next request. The step guards only
    // read these before they start, so a run is judged here, once it has
    // finished, for the athlete it began for.
    let interrupted = cancelled() || !svc.still_signed_in(athlete_id);
    let success = last_error.is_none() && !interrupted;
    crate::persistence::sections::conditioning::condition_pending_for_install(install);
    svc.finish_run(source, SyncState::Idle, last_error, success);
    if success {
        crate::net::stream_backfill::autostart_stream_backfill();
    }
    // Garmin is its own service: a sync that intervals.icu refused is no
    // reason to leave Garmin's rides unpulled. A cut short run is different,
    // since the athlete it was for is being cleared or has changed.
    if !interrupted {
        crate::net::garmin::pull::start(install);
    }
    if success {
        crate::net::garmin_auto_swap::start(install);
    }
}

/// [`perform_window_sync_from`] over the intervals.icu session a transport and
/// an athlete make.
#[cfg(test)]
pub(crate) async fn perform_window_sync(
    svc: &SyncService,
    install: u64,
    transport: Transport,
    athlete_id: String,
    oldest: &str,
    newest: &str,
) {
    let session = live_source(transport, athlete_id);
    perform_window_sync_from(svc, install, &session, oldest, newest).await;
}

/// The window job: fetch and store one date window of activities.
///
/// Free function over `&SyncService` for the same reason `perform_sync_from`
/// is one, so a test can drive the whole job against a local service instead
/// of the process-wide one.
pub(crate) async fn perform_window_sync_from<S: Source>(
    svc: &SyncService,
    install: u64,
    source: &S,
    oldest: &str,
    newest: &str,
) {
    let athlete_id = source.account();
    if svc.is_cancelled() || !svc.still_signed_in(athlete_id) {
        svc.finish_run(source, SyncState::Idle, None, false);
        return;
    }
    svc.begin_steps(1);
    svc.begin_step(FfiSyncStep::Activities);
    let cancelled = || svc.is_cancelled();
    let owner = athlete_id.to_string();
    let from = oldest.to_string();
    let through = newest.to_string();
    let owed = crate::persistence::with_persistent_engine_blocking(move |engine| {
        engine.owed_dates_in_window(&owner, &from, &through)
    })
    .await
    .flatten();
    let windows = owed.map_or_else(
        || vec![(oldest.into(), newest.into())],
        |days| owed_windows(&days),
    );
    let windows: Vec<_> = windows
        .into_iter()
        .map(|range| ActivityWindow {
            range,
            eligible_ids: None,
        })
        .collect();
    match sync_activity_windows(install, source, &windows, ASKED_WINDOW, &cancelled).await {
        Ok(()) if !svc.is_cancelled() => {
            svc.complete_step();
            svc.finish_run(source, SyncState::Idle, None, true);
        }
        Ok(()) => svc.finish_run(source, SyncState::Idle, None, false),
        Err(NetError::Unauthorized) => {
            // Latched, for the same reason the step loop latches: one confirmed
            // rejection is the answer for every caller until the credential
            // changes.
            svc.end_unauthorized(source).await;
        }
        Err(e) if e.is_refusal() => svc.finish_refused(source, FfiSyncStep::Activities, &e, None),
        Err(e) => svc.finish_run(source, SyncState::Idle, Some(SyncFailure::from(&e)), false),
    }
}

/// How long a stored athlete profile stays current for the default sync.
///
/// The profile and the sport settings it carries change when the athlete
/// edits them on intervals.icu, which is rare, and nothing tells the app when
/// they do. So an edit reaches the device within this, or at once on a pull
/// to refresh or a saved recording, which force the request.
const PROFILE_MAX_AGE_SECS: i64 = 6 * 60 * 60;

/// Whether the default sync owes the athlete body: forced, none stored for
/// this athlete, or the stored one written `PROFILE_MAX_AGE_SECS` or more ago.
/// A write time ahead of `now` is a clock set back, and counts as owed rather
/// than holding the profile until the clock catches up.
fn profile_owed(fetched_at: Option<i64>, now: i64, force: bool) -> bool {
    force || fetched_at.is_none_or(|at| at > now || now - at >= PROFILE_MAX_AGE_SECS)
}

/// [`profile_owed`] over the stored profile, read off the write lock.
fn profile_is_owed(athlete_id: &str, force: bool) -> bool {
    if force {
        return true;
    }
    let fetched_at =
        with_reader(|conn| crate::persistence::fitness::profile_fetched_at(conn, athlete_id))
            .ok()
            .flatten();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64);
    profile_owed(fetched_at, now, false)
}

/// Persist the athlete profile and the sport settings its body carries.
///
/// `GET /athlete/{id}` holds the same per-sport entries `/sport-settings`
/// answers, measured equal but for `mmp_model`, which only the athlete body
/// fills in. So one request serves both. A body without them falls back to
/// their own endpoint, because a profile stored without sport settings is
/// never current and would be asked for on every run.
///
/// An answer that is not the athlete's own, or sport settings that are not a
/// list, fails the step before anything is written. The stored profile is what
/// every reader of FTP and zones sees until a valid answer replaces it.
async fn sync_athlete(install: u64, source: &impl Source) -> Result<(), NetError> {
    let body = source.athlete_body(PROFILE_SLICE).await?;
    if !is_athlete_body(&body, source.account()) {
        return Err(NetError::Decode(
            "athlete body is not a profile for this athlete".into(),
        ));
    }
    let sport_settings = match embedded_sport_settings(&body) {
        Some(settings) => settings,
        None => {
            let settings = source.sport_settings_body(PROFILE_SLICE).await?;
            if !is_json_array(&settings) {
                return Err(NetError::Decode("sport settings body is not a list".into()));
            }
            settings
        }
    };
    // The fitness and fatigue days change rarely and default to 42 and 7, so
    // a failed read keeps whatever was stored rather than failing the profile.
    let fitness_model_events = source
        .fitness_model_events_body(PROFILE_SLICE)
        .await
        .inspect_err(|e| log::warn!("[Sync] fitness model events fetch failed: {}", e))
        .ok()
        .filter(|body| is_json_array(body));
    // A dropped write leaves the previous athlete's profile, FTP and zones
    // standing with nothing to say so, and the step above counts as done. The
    // helper reports all three outcomes, so this needs no mapping of its own.
    store_body_or_fail(install, "athlete profile", String::new(), move |engine| {
        // The settings first: the profile's write time is what the gate
        // reads, so a profile never stands current without its settings.
        engine.set_sport_settings(&sport_settings)?;
        if let Some(events) = &fitness_model_events {
            engine.set_setting(
                crate::persistence::settings_keys::FITNESS_MODEL_EVENTS,
                events,
            )?;
        }
        engine.set_athlete_profile(&body)
    })
    .await
}

/// The `sportSettings` array an athlete body carries, as JSON, or `None` when
/// the body has none.
fn embedded_sport_settings(body: &str) -> Option<String> {
    let body: serde_json::Value = serde_json::from_str(body).ok()?;
    let settings = body.get("sportSettings")?;
    settings.is_array().then(|| settings.to_string())
}

/// Whether `body` is a JSON object whose `id` is `athlete_id`. The profile
/// gate reads a stored profile as current only when its id matches the
/// athlete, and the account's id comes from the same `id` field, so a body
/// that fails this is refused rather than stored in place of a good one.
fn is_athlete_body(body: &str, athlete_id: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body)
        .is_ok_and(|v| v.get("id").and_then(serde_json::Value::as_str) == Some(athlete_id))
}

/// Whether `body` parses as a JSON array.
fn is_json_array(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body).is_ok_and(|v| v.is_array())
}

/// `start_date_local` as epoch seconds. intervals.icu sends local wall-clock
/// with no zone, which is how the rest of the app already treats it.
pub(crate) fn start_date_to_timestamp(start_date_local: Option<&str>) -> Option<i64> {
    let raw = start_date_local?;
    let trimmed = raw.split('.').next().unwrap_or(raw);
    chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S")
        .ok()
        .map(|dt| dt.and_utc().timestamp())
}

/// One requested range and the fetched activity ids it may store.
#[derive(Debug)]
struct ActivityWindow {
    range: (String, String),
    eligible_ids: Option<HashSet<String>>,
}

/// The date windows the activity pull owes, newest first.
///
/// Read after the census step, because the census is its input: it says which
/// days inside the span the device does not already hold. `None` is the
/// census being unable to answer, which is a fresh install or a failed read,
/// and then the fixed window is what runs, exactly as before it existed.
///
/// When the stored bodies were fetched with another field set than this
/// build asks for, the plan also refetches every stored activity once. The
/// census cannot say so: it tracks what changed upstream, and a field the
/// request newly names changed nothing there.
async fn owed_activity_windows(athlete_id: &str, census_succeeded: bool) -> ActivityPlan {
    let newest = chrono::Local::now().date_naive();
    let oldest = newest - chrono::Duration::days(ACTIVITY_DAYS);
    let whole = (oldest.to_string(), newest.to_string());
    let fixed = || ActivityPlan {
        windows: vec![ActivityWindow {
            range: whole.clone(),
            eligible_ids: None,
        }],
        fields: None,
        owed_from: None,
    };
    if !census_succeeded {
        return fixed();
    }

    let owed = {
        let athlete = athlete_id.to_string();
        let (oldest, newest) = whole.clone();
        crate::persistence::with_persistent_engine_blocking(move |engine| {
            let mut dates = engine.owed_dates_in_window(&athlete, &oldest, &newest)?;
            let fetched = engine.fetched_activity_days(&athlete)?;
            let fields = engine
                .get_setting(crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS)
                .map_err(|e| log::warn!("[Sync] field set read failed: {e}"))
                .ok()?;
            dates.sort();
            dates.dedup();
            Some((dates, fetched, fields))
        })
        .await
        .flatten()
    };
    let Some((dates, fetched, stored_fields)) = owed else {
        return fixed();
    };
    let mut old_ids: BTreeMap<String, HashSet<String>> = BTreeMap::new();
    let mut old_changes = BTreeSet::new();
    for (day, id, changed) in &fetched {
        if *day < whole.0 && *changed {
            old_changes.insert(day.clone());
            old_ids.entry(day.clone()).or_default().insert(id.clone());
        }
    }
    let old_changes: Vec<_> = old_changes.into_iter().collect();
    let mut windows: Vec<_> = owed_windows(&dates)
        .into_iter()
        .map(|range| ActivityWindow {
            range,
            eligible_ids: None,
        })
        .collect();
    windows.extend(owed_runs(&old_changes).into_iter().map(|range| {
        let eligible_ids = old_ids
            .range(range.0.clone()..=range.1.clone())
            .flat_map(|(_, ids)| ids.iter().cloned())
            .collect();
        ActivityWindow {
            range,
            eligible_ids: Some(eligible_ids),
        }
    }));
    windows.sort_by(|left, right| right.range.1.cmp(&left.range.1));

    // Behind everything the census owes, so the head is still the newest
    // owed window and a refetch never delays a new ride.
    let current = crate::net::intervals::wire::stored_activity_fields();
    let fields = (stored_fields.as_deref() != Some(current.as_str())).then_some(current);
    if fields.is_some() {
        let covered: BTreeSet<String> = fetched
            .iter()
            .filter(|(day, id, _)| {
                dates.binary_search(day).is_ok()
                    || old_ids.get(day).is_some_and(|ids| ids.contains(id))
            })
            .map(|(_, id, _)| id.clone())
            .collect();
        windows.extend(refetch_windows(&fetched, &covered));
    }
    // From what the census owes and not from the refetch: a field set this
    // build newly asks for changed nothing upstream.
    let owed_from = [dates.first(), old_changes.first()]
        .into_iter()
        .flatten()
        .min()
        .cloned();
    ActivityPlan {
        windows,
        fields,
        owed_from,
    }
}

/// The windows a launch sync asks for, and the field set to record once every
/// one of them has landed.
#[derive(Debug)]
struct ActivityPlan {
    windows: Vec<ActivityWindow>,
    /// The build's field set when the stored bodies were fetched with another,
    /// so the windows include a refetch of every stored activity.
    fields: Option<String>,
    /// The oldest day the census owes a download for, `YYYY-MM-DD`: an
    /// activity added, or one edited upstream since it was fetched. Fitness
    /// and form move from that day on. `None` when nothing is owed or the
    /// census could not answer.
    owed_from: Option<String>,
}

/// The widest span one refetch window covers, in days.
///
/// The census owes nothing on a library it agrees with, so a refetch is every
/// stored activity at once. One request for all of them would carry the whole
/// history in a single body, and one per run of days would be a request per
/// ride for someone who rides every other day. The launch window is ninety
/// days, so this asks for no more per request than a first launch does.
const REFETCH_SPAN_DAYS: i64 = 90;

/// Windows over every fetched activity not already covered, each limited to
/// the ids it refetches, newest first.
///
/// Limited to those ids because the span also holds activities this device
/// never downloaded, and storing them would mark them fetched without the
/// athlete having asked for that range. A day that does not parse is its own
/// window, as in `owed_runs`.
fn refetch_windows(
    fetched: &[(String, String, bool)],
    covered: &BTreeSet<String>,
) -> Vec<ActivityWindow> {
    let mut days: Vec<(&str, &str)> = fetched
        .iter()
        .filter(|(_, id, _)| !covered.contains(id))
        .map(|(day, id, _)| (day.as_str(), id.as_str()))
        .collect();
    days.sort();
    let mut windows: Vec<ActivityWindow> = Vec::new();
    let mut first: Option<chrono::NaiveDate> = None;
    for (day, id) in days {
        let parsed = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok();
        let continues = match (parsed, first) {
            (Some(today), Some(start)) => (today - start).num_days() < REFETCH_SPAN_DAYS,
            _ => false,
        };
        match windows.last_mut() {
            Some(window) if continues => {
                window.range.1 = day.to_string();
                if let Some(ids) = window.eligible_ids.as_mut() {
                    ids.insert(id.to_string());
                }
            }
            _ => {
                windows.push(ActivityWindow {
                    range: (day.to_string(), day.to_string()),
                    eligible_ids: Some(HashSet::from([id.to_string()])),
                });
                first = parsed;
            }
        }
    }
    windows.reverse();
    windows
}

/// Record that the stored bodies carry `fields`, once every window of the
/// refetch landed. A write that fails leaves the old set, so the next sync
/// refetches again rather than reading as done.
async fn record_activity_fields(install: u64, fields: String) {
    let written = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.set_setting(
            crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS,
            &fields,
        )
    })
    .await;
    if let Some(Err(e)) = written {
        log::warn!("[Sync] field set write failed: {e}");
    }
}

/// Persist the given activity windows: aggregate metrics for Rust, plus the
/// untyped body per activity for the screens. No GPS required, so activities
/// that never reach the `activities` table still show up in the feed.
///
/// `perform_sync` calls this twice, the head window and then the rest, so the
/// repair sweep runs per call rather than per sync. The head's rows are what
/// the feed reads first and an activity that lost its metrics row is absent
/// from every aggregate until something fills it. The sweep's ordinary answer
/// is an empty list, so the second call costs one indexed read.
async fn sync_activity_windows(
    install: u64,
    source: &impl Source,
    windows: &[ActivityWindow],
    dispatch: Dispatch,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    let mut stored = false;
    for window in windows {
        if cancelled() {
            break;
        }
        // The outcome is dropped because the loop's own gate owns the terminal
        // state: an abandoned window is followed by a step check that finishes
        // the job unsuccessfully, so reporting it twice would say nothing new.
        let outcome =
            sync_planned_activity_window(install, source, window, None, dispatch, cancelled)
                .await?;
        stored |= outcome == WindowOutcome::Stored;
    }
    // After the windows, so a page whose metrics write failed a moment ago is
    // repaired by the same sync rather than by the next one. Nothing was
    // written for an abandoned window, so there is nothing new to repair.
    if stored {
        repair_missing_activity_metrics(install).await;
        // Here rather than at the settle, because the head window is the whole
        // point of running first: its rows are in SQLite and nothing else in
        // the job will write an activity for as long as the rest of the
        // library, the curves and the owed interval bodies take. Announced once per step
        // rather than once per window, since every reader on the `activities`
        // channel re-reads its whole range on one.
        observer::notify(Announcement::ActivitiesStored);
    }
    Ok(())
}

/// How many of the newest activities the first request asks for, by count.
///
/// Five, because that is what fills the feed's first screen, and because the
/// point is a round trip the athlete does not wait out rather than a slice of
/// the library. Everything else about the sync is unchanged behind it: the
/// window that spans these five runs next and upserts the same rows.
///
/// A count is possible at all because the endpoint takes `limit` beside the
/// date range and answers newest first, measured against the real API on
/// 2026-09-20. The head window below is counted in owed days because that is
/// what the census answers in, which was taken at the time to rule a count
/// out entirely.
const FIRST_USE_ACTIVITIES: u32 = 5;

fn first_use_window(windows: &[ActivityWindow]) -> Option<ActivityWindow> {
    let head = windows.first()?;
    let owed: Vec<_> = windows
        .iter()
        .filter(|window| window.eligible_ids.is_none())
        .collect();
    if owed.is_empty() {
        // A refetch keeps its eligible ids so the count cannot add unknown rows.
        return (head.range.0 != head.range.1).then(|| ActivityWindow {
            range: head.range.clone(),
            eligible_ids: head.eligible_ids.clone(),
        });
    }
    if owed.len() == 1 && owed[0].range.0 == owed[0].range.1 {
        return None;
    }
    let oldest = owed.iter().map(|window| window.range.0.as_str()).min()?;
    let newest = owed.iter().map(|window| window.range.1.as_str()).max()?;
    Some(ActivityWindow {
        range: (oldest.to_string(), newest.to_string()),
        eligible_ids: None,
    })
}

/// The newest few activities across the planned owed span, ahead of its windows.
///
/// A single owed day uses its ordinary window. A span or several windows uses
/// one count-limited request so rest days do not exclude newer activities.
async fn sync_newest_activities(
    install: u64,
    source: &impl Source,
    windows: &[ActivityWindow],
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    // Readiness is owed by the bodies the newest rows still lack, not by the
    // summary windows: a failed body leaves the census advanced, so the next
    // sync owes no window at all and would otherwise never ask again.
    let Some(window) = first_use_window(windows) else {
        return ready_newest_activities(install, source, cancelled).await;
    };
    let outcome = sync_planned_activity_window(
        install,
        source,
        &window,
        Some(FIRST_USE_ACTIVITIES),
        SYNC_REQUEST,
        cancelled,
    )
    .await?;
    if outcome == WindowOutcome::Stored {
        // The whole point of the step: the rows are in SQLite and the feed can
        // paint. Everything behind this is minutes on a fresh library.
        repair_missing_activity_metrics(install).await;
        observer::notify(Announcement::ActivitiesStored);
    }
    ready_newest_activities(install, source, cancelled).await
}

/// The series the detail screen reads, as the key its stored body sits under.
///
/// Sorted and comma-joined exactly as the front end's `streamTypesKey` builds
/// it from `DETAIL_STREAM_TYPES`, which is what makes the body fetched here the
/// one the screen finds. A contract test holds the two together.
pub(crate) const DETAIL_STREAM_TYPES_KEY: &str = "altitude,cadence,distance,fixed_altitude,ga_velocity,\
     grade_smooth,heartrate,latlng,temp,time,velocity_smooth,w_bal,watts";

/// Whether the server's answer ends the wait for a body rather than failing
/// it: the resource does not exist or is gone, and asking again will not
/// change that.
fn is_permanently_unavailable(error: &NetError) -> bool {
    matches!(error, NetError::Http { status, .. } if matches!(*status, 404 | 410))
}

/// The bodies the server has answered 404 or 410 for, by install.
///
/// Nothing is stored for an absent body, so without this every sync would ask
/// for it again for as long as the activity is among the newest. It is kept
/// for the life of the process, which bounds the repeat to one probe per
/// launch, and a wipe moves the install so a new library starts clean.
static KNOWN_ABSENT_BODIES: LazyLock<Mutex<HashSet<AbsentBody>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));

type AbsentBody = (u64, String, &'static str);

fn is_known_absent(install: u64, activity_id: &str, kind: &'static str) -> bool {
    KNOWN_ABSENT_BODIES
        .lock_recover()
        .contains(&(install, activity_id.to_string(), kind))
}

fn note_known_absent(install: u64, activity_id: &str, kind: &'static str) {
    KNOWN_ABSENT_BODIES
        .lock_recover()
        .insert((install, activity_id.to_string(), kind));
}

/// Bring each of the newest activities to what opens with no network: the
/// detail body, the detail streams (which carry the track) and the intervals.
///
/// Runs inside the first-use step, once the rows have landed and before the
/// window behind them or any bulk request, so an athlete
/// who loses the connection right after the first screen can open any of the
/// five. What each activity lacks is derived from SQLite, so a pass cut short
/// resumes on what is still owed. The detail and interval bodies of all five
/// come in one bulk request, and only what its answer leaves unsettled is
/// asked for one activity at a time. A successful empty body is stored and
/// counts as ready; a 404 or 410 ends that body's wait and stores nothing. Any
/// other failure leaves the activity's other bodies to be fetched and fails
/// the step, so the next sync asks again.
pub(crate) async fn ready_newest_activities(
    install: u64,
    source: &impl Source,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    let _download_slot = crate::net::tracks::queue::claim_interactive_download();
    let owed = crate::persistence::with_persistent_engine_blocking_for(install, |engine| {
        engine
            .newest_activities_owing_bodies(FIRST_USE_ACTIVITIES as usize, DETAIL_STREAM_TYPES_KEY)
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("first-use queue read failed", &e))?;

    // A copy beside its claiming row is settled before anything is asked of
    // the server for it.
    let mut owed = owed;
    let mut kept = Vec::with_capacity(owed.len());
    for gap in owed.drain(..) {
        if !settle_server_keyed_copy(install, &gap.activity_id).await? {
            kept.push(gap);
        }
    }
    let owed = kept;

    // Detail and interval bodies for all of them in one bulk request; the
    // streams have no bulk form and are asked for one activity at a time.
    let mut wanted: Vec<String> = Vec::new();
    for gap in &owed {
        let id = &gap.activity_id;
        if (gap.detail && !is_known_absent(install, id, "detail"))
            || (gap.intervals && !is_known_absent(install, id, "intervals"))
        {
            wanted.push(id.clone());
        }
    }
    let mut last_error: Option<NetError> = None;
    let mut unsettled: Vec<UnsettledBodies> = Vec::new();
    if !wanted.is_empty() && !cancelled() {
        let pairs = upstream_pairs(install, wanted).await?;
        let pass =
            fetch_bodies_in_bulk(install, source, &pairs, SYNC_REQUEST, cancelled, &|_| {}).await?;
        last_error = pass.error;
        unsettled = pass.unsettled;
    }

    for gap in owed {
        if cancelled() {
            return Ok(());
        }
        let Some(upstream) = upstream_id(install, &gap.activity_id).await else {
            continue;
        };
        // What the bulk answer settled is not asked again, and what it left is
        // asked for one body at a time, as the single endpoints answer it.
        let mut gap = gap;
        let left = unsettled.iter().find(|u| u.activity_id == gap.activity_id);
        gap.detail &= left.is_some_and(|u| !u.detail_stored);
        gap.intervals &= left.is_some();
        match ready_activity(install, source, &gap, &upstream, SYNC_REQUEST).await {
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if e.is_refusal() => return Err(e),
            Err(e) => last_error = Some(e),
            Ok(()) => {}
        }
    }
    match last_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Remove `activity_id` when it is a trackless copy keyed by the server's id
/// beside the row that claims that id, and answer whether it went.
async fn settle_server_keyed_copy(install: u64, activity_id: &str) -> Result<bool, NetError> {
    let id = activity_id.to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.settle_server_keyed_copy(&id)
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("server-keyed copy settle failed", &e))
}

/// Fetch and store what one activity still lacks for a screen that opens with
/// no network, as `gap` names it: the detail body, the detail streams (which
/// carry the track) and the intervals.
///
/// The newest-activities pass and the push both bring an activity to that
/// state, and both go through here so the library each leaves is the same.
/// A 404 or 410 ends that body's wait and stores nothing. Every other body is
/// still fetched when one fails, and the answer is the last failure, or
/// `Unauthorized` as soon as one is refused.
pub(crate) async fn ready_activity(
    install: u64,
    source: &impl Source,
    gap: &crate::persistence::BodiesOwed,
    upstream: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<(), NetError> {
    let dispatch = dispatch.into();
    let id = gap.activity_id.clone();
    // A copy keyed by the server's id beside the row that claims it cannot
    // take a track: the claiming row holds the id the track would carry.
    if settle_server_keyed_copy(install, &id).await? {
        return Ok(());
    }
    let mut outcomes: Vec<Result<(), NetError>> = Vec::new();
    let absent = |kind: &'static str| is_known_absent(install, &id, kind);
    let mut kinds: Vec<&'static str> = Vec::new();
    if gap.detail && !absent("detail") {
        kinds.push("detail");
        outcomes.push(ready_detail_body(install, source, &id, upstream, dispatch).await);
    }
    if gap.streams && !absent("streams") {
        kinds.push("streams");
        let fetched = source
            .streams_body(upstream, DETAIL_STREAM_TYPES_KEY, dispatch)
            .await;
        outcomes.push(match fetched {
            Ok(body) => {
                // The track is stored before the body, so a pass cut short
                // between the two leaves the body owed and the next sync
                // fetches both again.
                match ingest_first_use_track(install, &id, &gap.sport_type, &body) {
                    Ok(()) => {
                        let id = id.clone();
                        store_body_or_fail(install, "streams", id.clone(), move |engine| {
                            engine.set_stream_body(&id, DETAIL_STREAM_TYPES_KEY, &body)
                        })
                        .await
                    }
                    Err(e) => Err(e),
                }
            }
            Err(e) => Err(e),
        });
    }
    if gap.track {
        // The body is held, so no request is made: ingest it so the track
        // does not depend on the raw body cache keeping it.
        kinds.push("track");
        let held = {
            let id = id.clone();
            crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
                engine.get_stream_body(&id, DETAIL_STREAM_TYPES_KEY)
            })
            .await
        };
        outcomes.push(match held {
            Some(Ok(Some(body))) => ingest_first_use_track(install, &id, &gap.sport_type, &body),
            Some(Ok(None)) => Ok(()),
            Some(Err(e)) => Err(NetError::storage("first-use stream body read failed", &e)),
            None => Err(NetError::EngineClosed),
        });
    }
    if gap.intervals && !absent("intervals") {
        kinds.push("intervals");
        let fetched = source.intervals_body(upstream, dispatch).await;
        outcomes.push(match fetched {
            Ok(body) => {
                let id = id.clone();
                store_body_or_fail(install, "intervals", id.clone(), move |engine| {
                    engine.set_interval_body(&id, &body)
                })
                .await
            }
            Err(e) => Err(e),
        });
    }
    let mut last_error: Option<NetError> = None;
    let mut activity_fault: Option<String> = None;
    for (kind, outcome) in kinds.into_iter().zip(outcomes) {
        match outcome {
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if is_permanently_unavailable(&e) => note_known_absent(install, &id, kind),
            Err(e) if is_activity_fault(&e) => {
                activity_fault.get_or_insert_with(|| format!("{kind}: {e}"));
            }
            Err(e) => last_error = Some(e),
            Ok(()) => {}
        }
    }
    // The fault is kept against the activity and does not fail the caller's
    // run. A failure of the run's own, the network or a refusal, says nothing
    // about whether the activity readied, so it leaves the mark as it was.
    match (&activity_fault, &last_error) {
        (Some(message), _) => note_activity_fault(install, &id, message).await,
        (None, None) => clear_activity_fault(install, &id).await,
        (None, Some(_)) => {}
    }
    match last_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Whether a failure readying one activity belongs to that activity.
///
/// A body that will not decode, or a track or body the engine will not store,
/// fails the same way on every attempt for that activity and for no other, so
/// it is shown on the activity and the run goes on. The network, a refusal, a
/// full disk and a closed engine speak for the whole run and stay its failure.
fn is_activity_fault(error: &NetError) -> bool {
    matches!(error, NetError::Storage(_) | NetError::Decode(_))
}

/// Keep `message` as the activity's failure, replacing the one before.
async fn note_activity_fault(install: u64, activity_id: &str, message: &str) {
    log::warn!("[Sync] {activity_id} could not be readied: {message}");
    let id = activity_id.to_string();
    let message = message.to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        crate::persistence::activity_sync_failures::record(
            &engine.db,
            &id,
            &message,
            crate::persistence::attempts::now_ms(),
        );
    })
    .await;
}

/// Drop the activity's failure: it readied cleanly.
async fn clear_activity_fault(install: u64, activity_id: &str) {
    let id = activity_id.to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        crate::persistence::activity_sync_failures::clear(&engine.db, &id);
    })
    .await;
}

/// Bring one activity to a screen that opens with no network, fetching what
/// [`PersistentEngine::activity_owing_bodies`] says it lacks, and answer
/// whether it lacks nothing afterwards.
///
/// The push that names a ride stores its detail and track, and where it does
/// not also ready the streams and intervals, the app's own task finishes the
/// ride through here rather than leaving it to the next sync. An activity that
/// owes nothing asks nothing, so a push that already readied it costs one read.
/// A body that fails stays owed for the sync to ask again, and only a refused
/// credential is the answer.
pub(crate) async fn ready_owed_activity(
    install: u64,
    source: &impl Source,
    activity_id: &str,
) -> Result<bool, NetError> {
    let owed = |id: String| async move {
        crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
            engine.activity_owing_bodies(&id, DETAIL_STREAM_TYPES_KEY)
        })
        .await
        .ok_or(NetError::EngineClosed)?
        .map_err(|e| NetError::storage("owed bodies read failed", &e))
    };
    let Some(gap) = owed(activity_id.to_string()).await? else {
        clear_activity_fault(install, activity_id).await;
        return Ok(true);
    };
    let Some(upstream) = upstream_id(install, activity_id).await else {
        return Ok(false);
    };
    match ready_activity(install, source, &gap, &upstream, Lane::Interactive).await {
        Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
        Err(e) => log::warn!("[Sync] {activity_id} still owes part of its bodies: {e}"),
        Ok(()) => {}
    }
    if gap.streams || gap.track {
        // The track the streams carry replaces the narrow one, so the index
        // is taken again over what landed. Idempotent, and an activity with
        // no track has nothing to index.
        let id = activity_id.to_string();
        let indexed = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || crate::net::tracks::run::index_stored_track(install, &id))
            .await;
        if let Ok(Err(e)) = indexed {
            log::warn!("[Sync] {activity_id} was readied but not indexed: {e}");
        }
    }
    Ok(owed(activity_id.to_string()).await?.is_none())
}

#[cfg(test)]
#[path = "tests/first_use_queue.rs"]
mod first_use_queue_tests;

#[cfg(test)]
#[path = "tests/bulk_bodies.rs"]
mod bulk_bodies_tests;

/// Store the track, time series and stream series a fetched streams body
/// carries, and attach the activity to the catalogue, so the activity opens
/// with its map and processed detail without the bulk GPS job.
///
/// The raw body cache evicts, so it cannot be where the only copy of the
/// coordinates lives. A body with no track (an indoor ride, one too short to
/// be a line) is a final answer and succeeds with nothing stored; a body that
/// does not decode fails, so the next sync asks again.
fn ingest_first_use_track(
    install: u64,
    activity_id: &str,
    sport_type: &str,
    body: &str,
) -> Result<(), NetError> {
    let result =
        crate::net::tracks::fetcher::track_from_streams_body(activity_id, body.as_bytes(), true);
    let coords = match crate::net::tracks::run::usable_track(&result) {
        Ok(coords) => coords,
        Err(refusal) if crate::net::tracks::run::counts_as_failure(&refusal) => {
            return Err(NetError::Storage(format!(
                "first-use streams for {activity_id} did not decode: {refusal:?}"
            )));
        }
        Err(_) => return Ok(()),
    };
    match crate::net::tracks::run::store_track(
        install,
        activity_id,
        coords,
        crate::persistence::ElevationSeries::upstream(result.elevation_corrected),
        sport_type.to_string(),
        &result.streams,
        &result.times,
        true,
    ) {
        Some((true, _, _)) => Ok(()),
        Some((false, _, _)) => Err(NetError::Storage(format!(
            "first-use track for {activity_id} was not stored"
        ))),
        None => Err(NetError::EngineClosed),
    }
}

/// Fetch and store one activity's detail body, replacing the list row.
async fn ready_detail_body(
    install: u64,
    source: &impl Source,
    activity_id: &str,
    upstream: &str,
    dispatch: Dispatch,
) -> Result<(), NetError> {
    let body = source.activity_body(upstream, dispatch).await?;
    let Some(date) = detail_body_date(&body) else {
        return Ok(());
    };
    let id = activity_id.to_string();
    store_body_or_fail(install, "activity_detail", id.clone(), move |engine| {
        engine.store_activity_detail_body(&id, date, &body)
    })
    .await
}

/// The start of an activity's detail body as epoch seconds, or `None` when the
/// body carries no date that parses.
fn detail_body_date(body: &str) -> Option<i64> {
    #[derive(serde::Deserialize)]
    struct DetailDate {
        #[serde(default)]
        start_date_local: Option<serde_json::Value>,
    }
    let date = serde_json::from_str::<DetailDate>(body)
        .ok()?
        .start_date_local?;
    start_date_to_timestamp(Some(date.as_str()?))
}

/// How many of the newest owed days the collapsed case asks for on its own,
/// before the spanning window behind it.
///
/// Counted in owed days rather than calendar days or activities, because the
/// census answers in distinct dates: ten of them is ten to twenty activities
/// for someone who rides most days, and reaches further back for someone who
/// rides monthly. Either way the feed has cards from the first request instead
/// of waiting out the whole span.
const HEAD_OWED_DAYS: usize = 10;

/// The head has to fit inside what the collapse holds, or the index below it
/// walks off the front. Both are compile-time, so this is caught at build time
/// rather than by a runtime branch no test could ever reach.
const _: () = assert!(HEAD_OWED_DAYS < MAX_OWED_WINDOWS);

/// Past this many separate windows, ask for one spanning window instead.
///
/// A library with holes scattered through the year would otherwise be one
/// request per hole, and the request that replaces them is the one the sync
/// made before the census existed. So the scattered case is never worse than
/// today by more than this many requests.
const MAX_OWED_WINDOWS: usize = 30;

/// Group owed days into the fewest windows that cover them, newest first.
///
/// One window per run of consecutive days: an unchanged library asks for
/// nothing, one new ride is a one-day window, and a fresh install is the one
/// window it is today. Days arrive ascending and as `YYYY-MM-DD`; a day that
/// does not parse is its own window rather than being dropped, since the
/// alternative is not downloading it at all.
///
/// The runs come back newest first because the sync walks them in order and
/// the feed reads newest first. Ascending, a fresh install spent its first
/// minutes downloading the oldest end of the 90 days while the top of the
/// feed, which is what the athlete is looking at, filled last.
fn owed_runs(days: &[String]) -> Vec<(String, String)> {
    let mut runs: Vec<(String, String)> = Vec::new();
    let mut last: Option<chrono::NaiveDate> = None;
    for day in days {
        let parsed = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok();
        let continues = match (parsed, last) {
            (Some(today), Some(previous)) => today == previous + chrono::Duration::days(1),
            _ => false,
        };
        match runs.last_mut() {
            Some(run) if continues => run.1 = day.clone(),
            _ => runs.push((day.clone(), day.clone())),
        }
        last = parsed;
    }
    runs.reverse();
    runs
}

fn owed_windows(days: &[String]) -> Vec<(String, String)> {
    let runs = owed_runs(days);
    if runs.len() > MAX_OWED_WINDOWS {
        // The collapse keeps a head. One spanning window meant nothing at all
        // landed until the whole span did, which on a fresh install is the
        // ninety days: a feed of download icons and a zero summary card for as
        // long as that took. The newest owed days come first as their own
        // window, so the feed has cards after the first request, and the rest
        // follows behind it.
        let newest = runs.first().expect("checked non-empty").1.clone();
        let oldest = runs.last().expect("checked non-empty").0.clone();
        let head_start = days[days.len() - HEAD_OWED_DAYS].clone();
        // The remainder ends where the head begins rather than the day before
        // it: one overlapping day costs nothing, and stepping back a day would
        // have to know the calendar to do it.
        return vec![(head_start.clone(), newest), (oldest, head_start)];
    }
    runs
}

#[cfg(test)]
#[path = "tests/sync_window.rs"]
mod sync_window_tests;

#[cfg(test)]
#[path = "tests/sync_refused.rs"]
mod sync_refused_tests;

/// What a window sync did with the page it asked for. A job that was cancelled
/// wrote nothing, so its caller owes a terminal state that does not read as a
/// success.
#[derive(Debug, PartialEq, Eq)]
enum WindowOutcome {
    Stored,
    /// The window was asked for and the server held nothing in it. The job
    /// did what it was asked, so it is not an abandonment, but no row was
    /// written and nothing reads differently for it: a repair sweep and an
    /// announcement both cost every reader its whole range for no change.
    Empty,
    Abandoned,
}

/// Persist one date window of activities. The default sync covers 90 days; the
/// feed asks for older windows as the reader scrolls past it.
#[cfg(test)]
async fn sync_activity_window(
    install: u64,
    source: &impl Source,
    oldest: &str,
    newest: &str,
    limit: Option<u32>,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<WindowOutcome, NetError> {
    let window = ActivityWindow {
        range: (oldest.to_string(), newest.to_string()),
        eligible_ids: None,
    };
    sync_planned_activity_window(install, source, &window, limit, LIBRARY_HISTORY, cancelled).await
}

async fn sync_planned_activity_window(
    install: u64,
    source: &impl Source,
    window: &ActivityWindow,
    limit: Option<u32>,
    dispatch: Dispatch,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<WindowOutcome, NetError> {
    if cancelled() {
        return Ok(WindowOutcome::Abandoned);
    }
    let items = source
        .activities(&window.range.0, &window.range.1, true, limit, dispatch)
        .await?;
    if items.is_empty() {
        return Ok(WindowOutcome::Empty);
    }
    // The cancel is soft, so the page in flight was allowed to finish, but
    // writing it is not part of that bargain: the state machine moved to
    // Paused when the athlete stopped the sync, and rows landing after that
    // is what makes the UI lie.
    if cancelled() {
        return Ok(WindowOutcome::Abandoned);
    }
    let items: Vec<_> = items
        .into_iter()
        .filter(|(record, _)| {
            window
                .eligible_ids
                .as_ref()
                .is_none_or(|ids| ids.contains(&record.id))
        })
        .collect();
    if items.is_empty() {
        return Ok(WindowOutcome::Empty);
    }

    // The server names the activity by its own id; the row it belongs to is
    // keyed by ours. They are equal for every row an older build stored, so
    // an id nothing claims stays the key it arrived as. Matching on the
    // column instead is what stops an activity the device minted and later
    // uploaded from being stored a second time.
    let named: Vec<String> = items.iter().map(|(record, _)| record.id.clone()).collect();
    // A lookup that failed reads the same as an id no row claims, so the page
    // is not written at all: storing it under the server's key is what puts a
    // ride the device uploaded into the feed twice.
    let local = crate::persistence::with_persistent_engine_blocking(move |engine| {
        engine.local_ids_for_intervals_ids(&named)
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("activity id reconcile failed", &e))?;

    let mut bodies = Vec::with_capacity(items.len());
    let mut metrics = Vec::with_capacity(items.len());
    // The activities that moved the accepted eFTP, which the fitness plot
    // marks. Only a non-zero delta is a change: an activity that merely
    // produced an estimate did not move anything.
    let mut eftp_changes: Vec<(String, i64, f64, f64, String)> = Vec::new();
    // The census names activities by the server's id, and the loop below
    // rewrites `record.id` to the local key, so the mark is taken before that.
    // Only rows that are actually written are marked: one skipped for a missing
    // start date was not stored and does not cover anything.
    let mut fetched: Vec<String> = Vec::with_capacity(items.len());
    for (mut record, body) in items {
        let Some(date) = start_date_to_timestamp(record.start_date_local.as_deref()) else {
            // Without a start time the row cannot be windowed or ordered, and
            // a fabricated one would sort into the wrong week.
            continue;
        };
        fetched.push(record.id.clone());
        if let Some(key) = local.get(&record.id) {
            record.id = key.clone();
        }
        if let (Some(eftp), Some(delta)) = (record.icu_rolling_ftp, record.icu_rolling_ftp_delta)
            && delta != 0.0
            && eftp.is_finite()
            && delta.is_finite()
            && record
                .activity_type
                .as_deref()
                .is_some_and(crate::sport::is_cycling)
        {
            eftp_changes.push((
                record.id.clone(),
                date,
                eftp,
                delta,
                record.name.clone().unwrap_or_default(),
            ));
        }
        bodies.push((record.id.clone(), date, body));
        metrics.push(activity_metrics_row(record, date));
    }

    let owner = source.account().to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.store_synced_activity_bodies(&owner, &bodies, &fetched, metrics)?;
        for (id, date, eftp, delta, name) in &eftp_changes {
            if let Err(e) = engine.set_eftp_change(id, *date, *eftp, *delta, name) {
                log::warn!("[Sync] eFTP marker write failed for {id}: {e}");
            }
        }
        Ok::<(), rusqlite::Error>(())
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("activity body upsert failed", &e))?;
    Ok(WindowOutcome::Stored)
}

/// How many page metrics writes have failed this session.
///
/// The page write warns and carries on rather than failing, so before this
/// counter nothing said whether the loss ever happens in the field. The
/// running total rides on the warning, which is the only reader outside the
/// test that proves it moves.
static METRICS_WRITES_FAILED: AtomicU64 = AtomicU64::new(0);

/// The count of page metrics writes that failed this session.
#[cfg(test)]
pub(crate) fn metrics_writes_failed() -> u64 {
    METRICS_WRITES_FAILED.load(Ordering::Relaxed)
}

/// Record a page whose metrics write failed while its bodies landed.
fn metrics_write_failed(e: &rusqlite::Error) {
    let total = METRICS_WRITES_FAILED.fetch_add(1, Ordering::Relaxed) + 1;
    log::warn!("[Sync] activity metrics upsert failed ({total} this session): {e}");
}

/// Fill the metrics rows of activities that hold a body and nothing else, and
/// answer how many were written.
///
/// `sync_activity_window` writes both tables in one closure and warns rather
/// than failing when the metrics half does not land, so an activity can keep
/// its body and lose its row. It is then absent from every aggregate reading
/// `activity_metrics`, which is the whole Health tab, until a later window
/// happens to carry it again. The body is the payload the row was built from,
/// so the repair needs no network.
///
/// Once per activity step, not once per page: the ordinary answer is an empty
/// list, and the TypeScript pass this replaces read every stored id back over
/// the FFI on every `activities` announcement and filtered a whole-library
/// parsed array against it.
async fn repair_missing_activity_metrics(install: u64) -> usize {
    let orphans = crate::persistence::with_persistent_engine_blocking(|engine| {
        engine.activity_bodies_without_metrics()
    })
    .await
    .and_then(|r| r.ok())
    .unwrap_or_default();
    if orphans.is_empty() {
        return 0;
    }

    let mut metrics = Vec::with_capacity(orphans.len());
    for (activity_id, date, raw) in orphans {
        // One unreadable payload is not the sweep's problem: failing here
        // would leave every other activity out of the Health tab.
        match crate::net::intervals::metrics_from_body(&raw, date, &activity_id) {
            Ok(row) => metrics.push(row),
            Err(_) => {
                log::warn!("[Sync] metrics repair could not read the body for {activity_id}");
            }
        }
    }
    if metrics.is_empty() {
        return 0;
    }

    let filled = metrics.len();
    let stored = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.set_activity_metrics(metrics)
    })
    .await;
    match stored {
        Some(Ok(())) => {
            // No announcement of its own: the repair runs inside the activity
            // step, and `sync_settled` at the end of the job is what wakes the
            // screens that read `activity_metrics`.
            log::info!("[Sync] metrics repair filled {filled} activities");
            filled
        }
        Some(Err(e)) => {
            metrics_write_failed(&e);
            0
        }
        None => 0,
    }
}

/// Midnight for a YYYY-MM-DD day, as epoch seconds.
fn day_start_timestamp(day: &str) -> Option<i64> {
    start_date_to_timestamp(Some(&format!("{}T00:00:00", day)))
}

/// The routine sync's calendar window: a fortnight back, so a pairing or an
/// edit the source writes after the day reaches the phone, to a fortnight on.
fn calendar_window() -> (String, String) {
    let today = chrono::Local::now().date_naive();
    (
        (today - chrono::Duration::days(14)).to_string(),
        (today + chrono::Duration::days(14)).to_string(),
    )
}

/// The most days, both ends counted, one calendar fetch asks for.
pub(crate) const MAX_CALENDAR_FETCH_DAYS: i64 = 400;

/// A window of local days a calendar fetch may ask for, or the refusal.
pub(crate) fn validate_calendar_window(oldest: &str, newest: &str) -> Result<(), String> {
    let day = |text: &str| {
        chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d")
            .map_err(|_| format!("{text} is not a YYYY-MM-DD day"))
    };
    let (first, last) = (day(oldest)?, day(newest)?);
    if last < first {
        return Err("the newest day is before the oldest".into());
    }
    if (last - first).num_days() + 1 > MAX_CALENDAR_FETCH_DAYS {
        return Err(format!(
            "a window of more than {MAX_CALENDAR_FETCH_DAYS} days is not fetched"
        ));
    }
    Ok(())
}

/// One calendar fetch in progress, which a second ask for the same window
/// waits on instead of fetching again.
pub(crate) struct CalendarFlight {
    done: std::sync::Mutex<Option<Result<(), String>>>,
    finished: std::sync::Condvar,
}

impl CalendarFlight {
    /// Block until the fetch ends, and answer what it answered.
    pub(crate) fn wait(&self) -> Result<(), String> {
        let mut done = self.done.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(result) = done.clone() {
                return result;
            }
            done = self.finished.wait(done).unwrap_or_else(|e| e.into_inner());
        }
    }
}

pub(crate) struct CalendarFlights;

type CalendarFlightMap =
    std::sync::Mutex<std::collections::HashMap<(String, String), std::sync::Arc<CalendarFlight>>>;

static CALENDAR_FLIGHTS: std::sync::LazyLock<CalendarFlightMap> =
    std::sync::LazyLock::new(Default::default);

impl CalendarFlights {
    /// The fetch for `key`, and whether this caller is the one to run it.
    pub(crate) fn join(key: &(String, String)) -> (std::sync::Arc<CalendarFlight>, bool) {
        let mut flights = CALENDAR_FLIGHTS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flight) = flights.get(key) {
            return (flight.clone(), false);
        }
        let flight = std::sync::Arc::new(CalendarFlight {
            done: std::sync::Mutex::new(None),
            finished: std::sync::Condvar::new(),
        });
        flights.insert(key.clone(), flight.clone());
        (flight, true)
    }

    /// End the fetch for `key` with `result`, waking every ask that joined it.
    pub(crate) fn finish(
        key: &(String, String),
        flight: &CalendarFlight,
        result: Result<(), String>,
    ) {
        CALENDAR_FLIGHTS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(key);
        *flight.done.lock().unwrap_or_else(|e| e.into_inner()) = Some(result);
        flight.finished.notify_all();
    }
}

/// Fetch and store the calendar events of a window of local days from
/// `source`, replacing what the window held, and answer the window stored.
/// The source is asked before anything is written, so a failure leaves the
/// stored window as it was.
pub(crate) async fn fetch_calendar_window_from(
    install: u64,
    source: &impl Source,
    oldest: &str,
    newest: &str,
) -> Result<(String, String), String> {
    validate_calendar_window(oldest, newest)?;
    fetch_and_store_calendar(install, source, oldest, newest, Lane::Interactive.into())
        .await
        .map_err(|e| e.to_string())?;
    Ok((oldest.to_owned(), newest.to_owned()))
}

/// Fetch a calendar window with the signed-in credential and answer when it
/// is stored. Blocks the calling thread, so it is called from a link worker
/// and never from the JS thread. An ask for a window already being fetched
/// answers with that fetch.
pub(crate) fn fetch_calendar_window(
    oldest: &str,
    newest: &str,
) -> Result<(String, String), String> {
    validate_calendar_window(oldest, newest)?;
    let key = (oldest.to_owned(), newest.to_owned());
    let (flight, leads) = CalendarFlights::join(&key);
    if !leads {
        flight.wait()?;
        return Ok(key);
    }
    let result = match SYNC_SERVICE.build_session() {
        Err(e) => Err(e.message),
        Ok(session) => crate::runtime::block_on(fetch_calendar_window_from(
            crate::persistence::engine_install(),
            &session,
            oldest,
            newest,
        )),
    };
    CalendarFlights::finish(&key, &flight, result.clone().map(|_| ()));
    result
}

async fn fetch_and_store_calendar(
    install: u64,
    source: &impl Source,
    oldest: &str,
    newest: &str,
    dispatch: Dispatch,
) -> Result<(), NetError> {
    let items = source.calendar(oldest, newest, dispatch).await?;
    let rows: Vec<(String, i64, String)> = items
        .into_iter()
        .filter_map(|(id, start, raw)| {
            start_date_to_timestamp(Some(&start)).map(|ts| (id, ts, raw))
        })
        .collect();
    let (Some(oldest_ts), Some(newest_ts)) = (
        day_start_timestamp(oldest),
        day_start_timestamp(newest).map(|t| t + 86_399),
    ) else {
        return Err(NetError::Decode("invalid calendar window".into()));
    };
    store_body_or_fail(install, "calendar", String::new(), move |engine| {
        engine.replace_calendar_events(oldest_ts, newest_ts, &rows)
    })
    .await
}

/// Settings key holding the athlete's first-ever activity date.
pub const OLDEST_ACTIVITY_DATE_KEY: &str = "oldest_activity_date";

/// Settings key holding the per-year activity counts, as a `{"YYYY": n}` JSON
/// object. The history slider gates a large widening on it.
pub const ACTIVITY_YEAR_COUNTS_KEY: &str = "activity_year_counts";

/// The calendar date part of a `YYYY-MM-DDT...` local timestamp.
fn local_date_of(stamp: &str) -> Option<chrono::NaiveDate> {
    chrono::NaiveDate::parse_from_str(stamp.get(..10)?, "%Y-%m-%d").ok()
}

/// The local date a stored curve describes up to, and the local dates of the
/// activities its response lists.
///
/// The response's own `end_date_local` is the day the window ends on. A body
/// that carries none falls back to the local date of the fetch.
fn stored_curve_frame(
    raw: &str,
    days: i64,
    fetched_at: f64,
) -> (chrono::NaiveDate, Vec<chrono::NaiveDate>) {
    let parsed: serde_json::Value = serde_json::from_str(raw).unwrap_or_default();
    let windows = parsed.get("list").and_then(|list| list.as_array());
    let window = windows.and_then(|windows| {
        windows
            .iter()
            .find(|window| window.get("days").and_then(|d| d.as_i64()) == Some(days))
            .or_else(|| windows.first())
    });
    let end = window
        .and_then(|window| window.get("end_date_local"))
        .and_then(|end| end.as_str())
        .and_then(local_date_of)
        .unwrap_or_else(|| {
            chrono::DateTime::from_timestamp(fetched_at as i64, 0)
                .map(|at| at.with_timezone(&chrono::Local).date_naive())
                .unwrap_or_default()
        });
    let contributors = parsed
        .get("activities")
        .and_then(|activities| activities.as_object())
        .map(|activities| {
            activities
                .values()
                .filter_map(|activity| activity.get("start_date_local")?.as_str())
                .filter_map(local_date_of)
                .collect()
        })
        .unwrap_or_default();
    (end, contributors)
}

/// Whether an activity on one of `dates` is inside the `days`-day window
/// ending `fetched_end` but outside the one ending `today`, or the reverse.
///
/// A window holds the dates from `end - days` to `end`, both inclusive. A
/// day rollover that moves no listed date across an edge changes nothing.
fn crossed_window_edge(
    dates: &[chrono::NaiveDate],
    days: i64,
    fetched_end: chrono::NaiveDate,
    today: chrono::NaiveDate,
) -> bool {
    let within = |date: chrono::NaiveDate, end: chrono::NaiveDate| {
        date <= end && date >= end - chrono::Duration::days(days)
    };
    dates
        .iter()
        .any(|&date| within(date, fetched_end) != within(date, today))
}

fn curve_requests(engine: &PersistentEngine) -> SqlResult<Vec<(CurveKey, i64)>> {
    curve_requests_on(engine, chrono::Local::now().date_naive())
}

/// The curve windows owed, with `today` as the local date the windows end on.
///
/// The all-time window has no leading edge, so only an arrival or a removal
/// owes it.
fn curve_requests_on(
    engine: &PersistentEngine,
    today: chrono::NaiveDate,
) -> SqlResult<Vec<(CurveKey, i64)>> {
    // A removal counts as an arrival: the server's curves drew the activity
    // that left, and the family's newest body cannot say so.
    let mut arrivals = engine.try_latest_arrival_by_sport()?;
    arrivals.extend(engine.try_curve_removals_by_sport()?);
    let days_by_sport = engine.try_activity_days_by_sport()?;
    let mut requests = Vec::new();
    for &key in CURVE_KEYS {
        let family = crate::sport::family_of(key.sport);
        let mut held = arrivals
            .iter()
            .filter(|(sport, _)| family.contains(&sport.as_str()))
            .peekable();
        if held.peek().is_none() {
            continue;
        }
        let latest = held.filter_map(|(_, arrived)| *arrived).max();
        let family_dates: Vec<chrono::NaiveDate> = days_by_sport
            .iter()
            .filter(|(sport, _)| family.contains(&sport.as_str()))
            .filter_map(|&(_, day)| {
                chrono::NaiveDate::from_num_days_from_ce_opt(719_163 + day as i32)
            })
            .collect();
        for &days in CURVE_DAYS {
            let stored = engine.get_stored_curve(key.kind, key.sport, days, key.gap)?;
            // A body written in the fetch's own second was written before it:
            // the page write runs ahead of this sweep in the same job.
            if let Some(curve) = stored {
                let arrived_since = latest.is_some_and(|arrived| curve.fetched_at < arrived as f64);
                if !arrived_since {
                    if days == ALL_TIME_CURVE_DAYS {
                        continue;
                    }
                    let (fetched_end, mut dates) =
                        stored_curve_frame(&curve.raw, days, curve.fetched_at);
                    dates.extend(&family_dates);
                    if !crossed_window_edge(&dates, days, fetched_end, today) {
                        continue;
                    }
                }
            }
            requests.push((key, days));
        }
    }
    Ok(requests)
}

/// Every window of `key` in one request.
async fn fetch_curve_windows(source: &impl Source, key: CurveKey) -> Result<String, NetError> {
    let windows = every_curve_window();
    let dispatch = Dispatch::from(Lane::Backfill);
    match key.kind {
        CurveKind::Power => source.power_curves(key.sport, &windows, dispatch).await,
        CurveKind::Pace => {
            source
                .pace_curves(key.sport, &windows, key.gap, dispatch)
                .await
        }
    }
}

/// Fetch the screen-read curves whose sport family had an activity arrive,
/// or leave intervals.icu, since the stored curve was fetched.
///
/// A key owing any window is asked for all of them in one request, and the
/// answer is stored as one body per window. A key whose request fails stores
/// nothing and stays owed in full.
async fn sync_curves(
    install: u64,
    source: &impl Source,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    let requests =
        crate::persistence::with_persistent_engine_blocking(|engine| curve_requests(engine))
            .await
            .ok_or(NetError::EngineClosed)?
            .map_err(|e| NetError::storage("curve plan read failed", &e))?;

    let mut keys: Vec<CurveKey> = Vec::new();
    for (key, _) in requests {
        if !keys.contains(&key) {
            keys.push(key);
        }
    }

    let mut last_error: Option<NetError> = None;
    for key in keys {
        if cancelled() {
            return Ok(());
        }
        let windows = fetch_curve_windows(source, key)
            .await
            .and_then(|body| split_curve_windows(&body).map_err(NetError::Decode));
        match windows {
            Ok(windows) => {
                let name = match key.kind {
                    CurveKind::Power => "power_curve",
                    CurveKind::Pace => "pace_curve",
                };
                store_body_or_fail(install, name, String::new(), move |engine| {
                    for (days, body) in &windows {
                        engine.set_curve_body(key.kind, key.sport, *days, key.gap, body)?;
                    }
                    Ok(())
                })
                .await?;
            }
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if e.is_refusal() => return Err(e),
            Err(e) => last_error = Some(e),
        }
    }

    store_body_or_fail(install, "best_efforts_seen", String::new(), |engine| {
        engine.refresh_best_efforts_seen(crate::widget_snapshot::Clock::now())
    })
    .await?;

    match last_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// What an activity upstream has no intervals for is stored as.
const NO_INTERVALS_BODY: &str = r#"{"icu_intervals":[]}"#;

/// Fetch the interval body of every activity that has none.
///
/// `sync_activity_intervals` is demand-driven: the detail screen asks the
/// first time it is opened, so an activity never opened online shows no lap
/// table offline and nothing says the laps were simply never downloaded. The
/// sweep asks through the bulk endpoint, which answers the detail body with
/// the intervals, so a library owing a body for every activity, as an upgrade
/// to interval bodies does, costs one request per 200 activities rather than
/// one each.
///
/// The queue is derived from SQLite rather than stored: an id whose body
/// landed leaves it, so a sweep killed halfway resumes by re-deriving what is
/// still missing and needs no checkpoint. Backfill lane, so the sweep steps
/// aside for a tapped screen.
async fn sync_interval_bodies(
    install: u64,
    source: &impl Source,
    cancelled: &(dyn Fn() -> bool + Sync),
    progress: &(dyn Fn(u32, u32) + Sync),
) -> Result<(), NetError> {
    // A failed read must not read as "nothing missing": that would report a
    // sweep that fetched nothing as a success and leave the athlete with an
    // empty lap table and no error anywhere.
    let missing = crate::persistence::with_persistent_engine_blocking(|engine| {
        engine.activities_missing_interval_bodies()
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("interval queue read failed", &e))?;

    let owed_total = u32::try_from(missing.len()).unwrap_or(u32::MAX);
    progress(0, owed_total);
    if missing.is_empty() {
        return Ok(());
    }
    let owed = upstream_pairs(install, missing.clone()).await?;
    // An id with nothing upstream to ask for is handled by being skipped, so a
    // run of them still reaches the total.
    let skipped = missing.len() - owed.len();
    let report = |handled: usize| {
        progress(
            u32::try_from(skipped + handled).unwrap_or(u32::MAX),
            owed_total,
        )
    };

    let pass = fetch_bodies_in_bulk(
        install,
        source,
        &owed,
        Dispatch::from(Lane::Backfill),
        cancelled,
        &report,
    )
    .await?;
    let mut last_error = pass.error;
    let mut handled = pass.handled;
    for unsettled in pass.unsettled {
        if cancelled() {
            return Ok(());
        }
        match fetch_one_interval_body(
            install,
            source,
            &unsettled.activity_id,
            &unsettled.upstream,
            Lane::Backfill,
        )
        .await
        {
            Ok(()) => {}
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e @ (NetError::Storage(_) | NetError::StorageFull(_) | NetError::EngineClosed)) => {
                return Err(e);
            }
            // A refusal speaks for every activity after this one. A 404, a
            // 410, a 422 or a 5xx is about this one, and the walk goes on.
            Err(e) if e.is_refusal() => return Err(e),
            Err(e) => last_error = Some(e),
        }
        handled += 1;
        report(handled);
    }

    match last_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Each key paired with the id a URL upstream names it by, in the order given.
/// A device-minted key no upload has named is left out, since upstream has no
/// such activity to ask for.
async fn upstream_pairs(
    install: u64,
    keys: Vec<String>,
) -> Result<Vec<(String, String)>, NetError> {
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        let stored = engine.intervals_ids(&keys);
        keys.into_iter()
            .filter_map(|key| {
                let upstream = resolve_upstream(&key, stored.get(&key).cloned())?;
                Some((key, upstream))
            })
            .collect::<Vec<_>>()
    })
    .await
    .ok_or(NetError::EngineClosed)
}

/// The smallest chunk a timed-out bulk request is halved down to. Below it a
/// link that cannot carry the answer is failing on its own, not on the size.
const BULK_BODIES_FLOOR: usize = 25;

/// An owed activity the bulk answer did not settle: the answer left it out,
/// or carried it with no `icu_intervals` field.
#[derive(Debug, Clone, PartialEq, Eq)]
struct UnsettledBodies {
    activity_id: String,
    upstream: String,
    /// The answer carried its detail body and it was stored.
    detail_stored: bool,
}

/// What a bulk pass did.
#[derive(Debug, Default)]
struct BulkPass {
    /// Activities whose chunk ended, however it ended, less the unsettled.
    handled: usize,
    /// What only a single request can settle.
    unsettled: Vec<UnsettledBodies>,
    /// The last failure that left a chunk owed, so the step is not reported
    /// complete while bodies are still missing.
    error: Option<NetError>,
}

/// Fetch and store the detail and interval bodies of `owed`, given as
/// `(key, upstream id)`, through the bulk endpoint, at most
/// [`endpoints::BULK_ACTIVITIES_MAX`] a request.
///
/// The one owner of a bulk body fetch: the interval sweep and the first-use
/// readying both come through here. A chunk that does not come back, which is
/// a timeout on a weak link far more often than an outage, is halved and asked
/// again, down to [`BULK_BODIES_FLOOR`], and the smaller size holds for the
/// rest of the pass since the link is still the same link. A refused
/// credential or a write that fails ends the pass; any other failure leaves
/// that chunk owed and moves on. `handled` is told the running count of
/// activities whose chunk has ended.
async fn fetch_bodies_in_bulk(
    install: u64,
    source: &impl Source,
    owed: &[(String, String)],
    dispatch: Dispatch,
    cancelled: &(dyn Fn() -> bool + Sync),
    handled: &(dyn Fn(usize) + Sync),
) -> Result<BulkPass, NetError> {
    let mut pass = BulkPass::default();
    let mut size = endpoints::BULK_ACTIVITIES_MAX;
    let mut start = 0;
    while start < owed.len() {
        if cancelled() {
            return Ok(pass);
        }
        let chunk = &owed[start..(start + size).min(owed.len())];
        let upstream: Vec<String> = chunk.iter().map(|(_, id)| id.clone()).collect();
        match source.activity_bodies_in_bulk(&upstream, dispatch).await {
            Ok(items) => {
                let answer = match_bulk_answer(chunk, items);
                store_bulk_bodies(install, answer.details, answer.intervals).await?;
                pass.handled += chunk.len() - answer.unsettled.len();
                pass.unsettled.extend(answer.unsettled);
                if let Some(e) = answer.mismatch {
                    pass.error = Some(e);
                }
            }
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if e.is_refusal() => return Err(e),
            Err(NetError::Transport(e)) if chunk.len() > BULK_BODIES_FLOOR => {
                size = (chunk.len() / 2).max(BULK_BODIES_FLOOR);
                log::info!(
                    "[Sync] a bulk body request for {} activities did not come back ({e}); asking {size} at a time",
                    chunk.len()
                );
                continue;
            }
            // At the floor the link is not carrying anything, so the rest of
            // the pass would fail the same way and is left for the next sync.
            Err(e @ NetError::Transport(_)) => {
                pass.error = Some(e);
                return Ok(pass);
            }
            Err(e) => {
                pass.handled += chunk.len();
                pass.error = Some(e);
            }
        }
        start += chunk.len();
        handled(pass.handled);
    }
    Ok(pass)
}

/// One bulk answer matched to the chunk that asked for it.
#[derive(Debug, Default)]
struct MatchedAnswer {
    /// `(key, date, body)` for each item in the detail form.
    details: Vec<(String, i64, String)>,
    /// `(key, body)` for each item that carried an interval body, a null one
    /// included.
    intervals: Vec<(String, String)>,
    unsettled: Vec<UnsettledBodies>,
    /// Set when the answer named an id the chunk did not ask for.
    mismatch: Option<NetError>,
}

/// Match a bulk answer to `chunk` by id, since the answer is sorted by id and
/// not by the order asked.
///
/// An item counts as a detail body only in the detail form, which a stub for
/// an activity the server cannot share is not. An item with no `icu_intervals`
/// field is left for the single request to settle, as is an id the answer left
/// out, but only when the answer's ids are a subset of those asked: an answer that
/// names an id nobody asked for is not this request's answer, so nothing it
/// omits is taken as absent.
fn match_bulk_answer(
    chunk: &[(String, String)],
    items: Vec<endpoints::BulkActivityBodies>,
) -> MatchedAnswer {
    let mut keys_by_upstream: HashMap<&str, Vec<&str>> = HashMap::new();
    for (key, upstream) in chunk {
        keys_by_upstream
            .entry(upstream.as_str())
            .or_default()
            .push(key.as_str());
    }
    let mut answer = MatchedAnswer::default();
    let mut answered: HashSet<String> = HashSet::new();
    let mut strays = 0usize;
    for item in items {
        let Some(keys) = keys_by_upstream.get(item.id.as_str()) else {
            strays += 1;
            continue;
        };
        let date = detail_form_date(&item.detail);
        for key in keys {
            if let Some(date) = date {
                answer
                    .details
                    .push((key.to_string(), date, item.detail.clone()));
            }
            match &item.intervals {
                Some(body) => answer.intervals.push((key.to_string(), body.clone())),
                None => answer.unsettled.push(UnsettledBodies {
                    activity_id: key.to_string(),
                    upstream: item.id.clone(),
                    detail_stored: date.is_some(),
                }),
            }
        }
        answered.insert(item.id);
    }
    if strays > 0 {
        log::warn!("[Sync] a bulk answer named {strays} activities that were not asked for");
        answer.mismatch = Some(NetError::Decode(format!(
            "bulk answer named {strays} activities not asked for"
        )));
        return answer;
    }
    for (key, upstream) in chunk {
        if !answered.contains(upstream) {
            answer.unsettled.push(UnsettledBodies {
                activity_id: key.clone(),
                upstream: upstream.clone(),
                detail_stored: false,
            });
        }
    }
    answer
}

/// The start of a body as epoch seconds when it is the detail form, the one
/// carrying `icu_athlete_id`, as `GET /activity/{id}` answers it. A list row
/// or a stub is `None`.
fn detail_form_date(body: &str) -> Option<i64> {
    let record = serde_json::from_str::<ActivityRecord>(body).ok()?;
    if !record.is_detail() {
        return None;
    }
    start_date_to_timestamp(record.start_date_local.as_deref())
}

/// Store one bulk answer's bodies in one engine call. The detail bodies go
/// first: the interval sweep's queue is the missing interval bodies, so a
/// write that stops between the two leaves the activity owed and both are
/// fetched again.
async fn store_bulk_bodies(
    install: u64,
    details: Vec<(String, i64, String)>,
    intervals: Vec<(String, String)>,
) -> Result<(), NetError> {
    if details.is_empty() && intervals.is_empty() {
        return Ok(());
    }
    let announced = details
        .iter()
        .map(|(id, _, _)| ("activity_detail", id.clone()))
        .chain(intervals.iter().map(|(id, _)| ("intervals", id.clone())))
        .collect();
    store_bodies_or_fail(install, announced, move |engine| {
        engine.store_activity_detail_bodies(&details)?;
        engine.set_interval_bodies(&intervals)
    })
    .await
}

/// Fetch one activity's interval body through the single endpoint and store
/// it. A 404, 410 or 422 is the server answering that it has none to give, and
/// is stored as `NO_INTERVALS_BODY` so the queue, derived from the missing
/// rows, does not ask again on every sync.
async fn fetch_one_interval_body(
    install: u64,
    source: &impl Source,
    activity_id: &str,
    upstream: &str,
    lane: Lane,
) -> Result<(), NetError> {
    let body = match source.intervals_body(upstream, lane.into()).await {
        Ok(body) => body,
        Err(NetError::Http { status, .. }) if matches!(status, 404 | 410 | 422) => {
            log::info!(
                "[Sync] intervals for {} refused with {}; recorded as none",
                activity_id,
                status
            );
            NO_INTERVALS_BODY.to_string()
        }
        Err(e) => return Err(e),
    };
    let id = activity_id.to_string();
    store_body_or_fail(install, "intervals", id.clone(), move |engine| {
        engine.set_interval_body(&id, &body)
    })
    .await
}

/// Persist the athlete's history summary. It spans all history, not the synced
/// window, so the timeline slider knows how far back it may reach and how much
/// a widening would download. One request answers both.
async fn sync_activity_history_summary(install: u64, source: &impl Source) -> Result<(), NetError> {
    let athlete_id = source.account();
    let today = chrono::Local::now().date_naive().to_string();
    let summary = source.census(&today, SYNC_REQUEST).await?;

    // The same pull that answers the timeline slider is the census. A request
    // that errored never reaches here, and an empty list is indistinguishable
    // from an athlete who deleted everything, so the reconcile refuses one.
    let census = summary.ids();
    let entries = summary.entries.clone();
    let athlete = athlete_id.to_string();
    if !census.is_empty() {
        crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
            // Recorded before the reconcile, so a census that removes rows has
            // already said what it carries: the two read the same pull and the
            // coverage table is what the next sync diffs against.
            engine.record_activity_census(&athlete, &entries)?;
            let removed = engine.reconcile_against_census(&census, &today);
            if !removed.is_empty() {
                log::info!(
                    "[Sync] {} activities left intervals.icu and were removed",
                    removed.len()
                );
            }
            Ok::<(), rusqlite::Error>(())
        })
        .await
        .ok_or(NetError::EngineClosed)?
        .map_err(|e| NetError::storage("activity census write failed", &e))?;
    }

    let Some(oldest) = summary.oldest else {
        // No activities at all: nothing to record, and writing an empty
        // counts object would read as a real answer of zero everywhere.
        return Ok(());
    };
    let counts = match serde_json::to_string(&summary.counts_by_year) {
        Ok(json) => json,
        Err(e) => {
            log::warn!("[Sync] year counts encode failed: {}", e);
            String::new()
        }
    };
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        if let Err(e) = engine.set_setting(OLDEST_ACTIVITY_DATE_KEY, &oldest) {
            log::warn!("[Sync] oldest activity date write failed: {}", e);
        }
        if !counts.is_empty()
            && let Err(e) = engine.set_setting(ACTIVITY_YEAR_COUNTS_KEY, &counts)
        {
            log::warn!("[Sync] year counts write failed: {}", e);
        }
    })
    .await
    .ok_or(NetError::EngineClosed)?;
    Ok(())
}

/// How many days of wellness a targeted refresh pulls. Only the last fortnight
/// can have changed in a way a screen or a widget shows, and the upsert is
/// keyed on date, so the narrow window merges into the year a full sync stored.
pub(crate) const WELLNESS_REFRESH_DAYS: i64 = 14;

/// Settings key holding the wellness window intervals.icu last answered for
/// the default sync, as `athlete|from|through`. Upstream keeps no row for a
/// day it has no data for, so a stored row cannot say a day was asked. The
/// `__` prefix keeps it out of a record backup, which carries no wellness
/// rows, and a clear takes it with the rows.
pub(crate) const WELLNESS_ANSWERED_KEY: &str = "__wellness_answered";

/// A run of days intervals.icu answered wellness for, both ends included,
/// whether or not it had a row for each of them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct AnsweredDays {
    from: chrono::NaiveDate,
    through: chrono::NaiveDate,
}

impl AnsweredDays {
    fn contains(&self, day: chrono::NaiveDate) -> bool {
        self.from <= day && day <= self.through
    }

    fn encode(&self, athlete_id: &str) -> String {
        format!("{athlete_id}|{}|{}", self.from, self.through)
    }

    /// The run a stored value names, when it was answered for `athlete_id`.
    fn decode(value: &str, athlete_id: &str) -> Option<Self> {
        Self::decode_any(value)
            .filter(|(owner, _)| *owner == athlete_id)
            .map(|(_, run)| run)
    }

    /// The owner and run a stored value names.
    fn decode_any(value: &str) -> Option<(&str, Self)> {
        let mut parts = value.split('|');
        let (owner, from, through) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() {
            return None;
        }
        let day = |text: &str| chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").ok();
        let answered = Self {
            from: day(from)?,
            through: day(through)?,
        };
        (answered.from <= answered.through).then_some((owner, answered))
    }
}

/// Whether the stored answered run covers every day of the window, whoever
/// it was answered for: a switch of account clears the run with the rows.
pub(crate) fn answered_wellness_covers(value: &str, oldest: &str, newest: &str) -> bool {
    let day = |text: &str| chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").ok();
    match (AnsweredDays::decode_any(value), day(oldest), day(newest)) {
        (Some((_, run)), Some(oldest), Some(newest)) => {
            run.contains(oldest) && run.contains(newest)
        }
        _ => false,
    }
}

/// The wellness run intervals.icu last answered for this athlete. `None` when
/// none is stored or the read fails, which asks by the stored rows alone.
fn answered_wellness(athlete_id: &str) -> Option<AnsweredDays> {
    with_reader(|conn| {
        crate::persistence::settings::setting_from(conn, WELLNESS_ANSWERED_KEY)
            .map_err(|e| log::warn!("[Sync] answered wellness read failed: {e}"))
            .ok()
            .flatten()
    })
    .ok()
    .flatten()
    .and_then(|value| AnsweredDays::decode(&value, athlete_id))
}

/// The answered run once a request from `asked` through `today` succeeds.
///
/// It reaches back to the run held before when nothing lies between the two
/// but stored rows, so a request that starts at the first unheld day extends
/// the run rather than replacing it. Otherwise it is the request alone.
fn answered_after(
    stored: &BTreeSet<chrono::NaiveDate>,
    held: Option<AnsweredDays>,
    asked: chrono::NaiveDate,
    today: chrono::NaiveDate,
) -> AnsweredDays {
    let from = match held {
        Some(held)
            if held.from < asked
                && held
                    .through
                    .iter_days()
                    .skip(1)
                    .take_while(|day| *day < asked)
                    .all(|day| stored.contains(&day)) =>
        {
            held.from
        }
        _ => asked,
    };
    AnsweredDays {
        from,
        through: today.max(from),
    }
}

/// The oldest day the default sync asks wellness from.
///
/// The fortnight when every day of the year before it is held, since only
/// recent days move upstream and the upsert merges the fortnight into the
/// year. Otherwise back to the first day the year is missing, so a gap left by
/// a week away is filled by the next run, and an empty store asks the whole
/// year. A day is held when a row is stored for it or when it lies in the run
/// intervals.icu last `answered`: upstream keeps no row for a day it has no
/// data for, so a young account's oldest days never get one. A wipe takes both
/// the rows and the run, so it asks again on its own.
///
/// `owed_from` is the oldest day the census owes an activity download for.
/// That activity moves fitness and form from its day on, so the window reaches
/// back to it, never past the year the screens show.
fn wellness_oldest(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    owed_from: Option<&str>,
    today: chrono::NaiveDate,
) -> chrono::NaiveDate {
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let oldest = first_unheld(stored, answered, year, today);
    let owed = owed_from.and_then(|day| chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok());
    match owed {
        Some(day) if day < oldest => day.max(year),
        _ => oldest,
    }
}

/// The first day, from `start`, the fortnight's year does not hold: `start`
/// itself when nothing is held, the fortnight when every day before it is.
fn first_unheld(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    start: chrono::NaiveDate,
    today: chrono::NaiveDate,
) -> chrono::NaiveDate {
    let fortnight = today - chrono::Duration::days(WELLNESS_REFRESH_DAYS);
    start
        .iter_days()
        .take_while(|day| *day < fortnight)
        .find(|day| !day_held(stored, answered, *day))
        .unwrap_or(fortnight)
}

fn day_held(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    day: chrono::NaiveDate,
) -> bool {
    stored.contains(&day) || answered.is_some_and(|run| run.contains(day))
}

/// The year-long chunk of days older than the held window that is still
/// owed, newest first, as its first and last day. `None` when the library's
/// oldest ride (`floor`) lies inside the year, or every day back to it is held.
///
/// The window is held through the fortnight and back through every day a
/// stored row or the answered run covers; the chunk is the year below the
/// oldest day that run reaches, cut at `floor`.
fn wellness_chunk(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    floor: Option<chrono::NaiveDate>,
    today: chrono::NaiveDate,
) -> Option<(chrono::NaiveDate, chrono::NaiveDate)> {
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let floor = floor.filter(|floor| *floor < year)?;
    let fortnight = today - chrono::Duration::days(WELLNESS_REFRESH_DAYS);
    if first_unheld(stored, answered, year, today) < fortnight {
        return None;
    }
    let mut reach = year;
    while reach > floor && day_held(stored, answered, reach - chrono::Duration::days(1)) {
        reach -= chrono::Duration::days(1);
    }
    (reach > floor).then(|| {
        (
            (reach - chrono::Duration::days(WELLNESS_DAYS)).max(floor),
            reach - chrono::Duration::days(1),
        )
    })
}

/// The days to ask wellness for and the run that request answers: its first
/// day, its last day and the run.
///
/// Normally the last day is today. When the stored year is whole and the
/// library's rides (`floor`) reach further back, it is the year-long chunk
/// below the held days, so one response stays the size the year's is.
///
/// A forced sync ignores the recorded run: upstream can fill a day after it
/// answered empty for it, and the run would otherwise hold that day as asked
/// for ever. The request then starts at the first day, back to `floor`, that
/// no stored row covers, and the run it records replaces the old one.
fn wellness_request(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    owed_from: Option<&str>,
    floor: Option<chrono::NaiveDate>,
    today: chrono::NaiveDate,
    force: bool,
) -> (chrono::NaiveDate, chrono::NaiveDate, AnsweredDays) {
    let answered = answered.filter(|_| !force);
    if !force && let Some((from, through)) = wellness_chunk(stored, answered, floor, today) {
        return (from, through, answered_after(stored, answered, from, today));
    }
    let oldest = match floor.filter(|_| force) {
        Some(floor) if floor < today - chrono::Duration::days(WELLNESS_DAYS) => {
            let held = first_unheld(stored, None, floor, today);
            let owed = wellness_oldest(stored, None, owed_from, today);
            held.min(owed)
        }
        _ => wellness_oldest(stored, answered, owed_from, today),
    };
    (
        oldest,
        today,
        answered_after(stored, answered, oldest, today),
    )
}

/// Ask wellness until the days the library's rides reach are held: the chunks
/// below the stored year, newest first, then the request the default sync
/// makes. Each answered chunk is recorded before the next is asked, so a
/// cancelled or failed run keeps what it stored and the next one resumes.
async fn sync_wellness_to_floor(
    install: u64,
    source: &impl Source,
    athlete_id: &str,
    owed_from: Option<&str>,
    floor: Option<chrono::NaiveDate>,
    force: bool,
    cancelled: &impl Fn() -> bool,
) -> Result<(), NetError> {
    let today = chrono::Local::now().date_naive();
    for _ in 0..WELLNESS_CHUNKS_MAX {
        let stored = stored_wellness_dates(today, floor);
        let answered = answered_wellness(athlete_id);
        let (oldest, newest, answering) =
            wellness_request(&stored, answered, owed_from, floor, today, force);
        sync_wellness_through(install, source, oldest, newest, Some(answering)).await?;
        if newest >= today || cancelled() {
            break;
        }
    }
    Ok(())
}

/// The most chunks one sync asks, so a run that records nothing cannot loop.
const WELLNESS_CHUNKS_MAX: usize = 60;

/// The day of the oldest ride the library stores, the floor wellness is held
/// back to. `None` with no rides or when the read fails.
fn oldest_stored_ride_day() -> Option<chrono::NaiveDate> {
    with_reader(|conn| {
        crate::persistence::activities::pooled::oldest_ride_day(conn)
            .map_err(|e| log::warn!("[Sync] oldest ride read failed: {e}"))
            .ok()
            .flatten()
    })
    .ok()
    .flatten()
    .and_then(|day| chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d").ok())
}

/// The days of the window the device holds wellness for, from the older of
/// the trailing year and `floor`, read off the write lock. Empty when the read
/// fails, which asks the whole year again rather than trusting rows nothing
/// could see.
fn stored_wellness_dates(
    today: chrono::NaiveDate,
    floor: Option<chrono::NaiveDate>,
) -> BTreeSet<chrono::NaiveDate> {
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let oldest = floor.map_or(year, |floor| floor.min(year)).to_string();
    let newest = today.to_string();
    let dates = with_reader(|conn| {
        crate::persistence::wellness::pooled::dates_between(conn, &oldest, &newest)
            .map_err(|e| log::warn!("[Sync] stored wellness read failed: {e}"))
            .ok()
    })
    .ok()
    .flatten()
    .unwrap_or_default();
    dates
        .iter()
        .filter_map(|day| chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok())
        .collect()
}

/// Persist wellness from `oldest` through today, typed columns plus the
/// untyped body per day, then record `answered` as the run upstream answered.
async fn sync_wellness(
    install: u64,
    source: &impl Source,
    oldest: chrono::NaiveDate,
    answered: Option<AnsweredDays>,
) -> Result<(), NetError> {
    let newest = chrono::Local::now().date_naive();
    sync_wellness_through(install, source, oldest, newest, answered).await
}

/// Persist wellness for `oldest` through `newest`, then record `answered`.
async fn sync_wellness_through(
    install: u64,
    source: &impl Source,
    oldest: chrono::NaiveDate,
    newest: chrono::NaiveDate,
    answered: Option<AnsweredDays>,
) -> Result<(), NetError> {
    let answered = answered.map(|run| run.encode(source.account()));
    sync_wellness_window(install, source, oldest, newest, SYNC_REQUEST, answered).await
}

/// The targeted wellness pull: the trailing `days` on the interactive lane,
/// without the rest of the profile slice. For a caller that wants current form
/// and fitness and is waiting on the answer.
pub(crate) async fn refresh_wellness(
    install: u64,
    source: &impl Source,
    days: i64,
) -> Result<(), NetError> {
    let oldest = chrono::Local::now().date_naive() - chrono::Duration::days(days);
    let newest = chrono::Local::now().date_naive();
    sync_wellness_window(install, source, oldest, newest, PROFILE_SLICE, None).await
}

/// Persist wellness from `oldest` through today, typed columns plus the
/// untyped body per day.
///
/// `answered`, when given, is written as `WELLNESS_ANSWERED_KEY` only after
/// the rows are stored, so a failed fetch or write leaves the days owed. An
/// empty answer is still an answer: upstream has nothing for those days.
async fn sync_wellness_window(
    install: u64,
    source: &impl Source,
    oldest: chrono::NaiveDate,
    newest: chrono::NaiveDate,
    dispatch: Dispatch,
    answered: Option<String>,
) -> Result<(), NetError> {
    let days = source
        .wellness(&oldest.to_string(), &newest.to_string(), dispatch)
        .await?;
    if days.is_empty() {
        if let Some(answered) = answered {
            crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
                record_answered_wellness(engine, &answered);
            })
            .await
            .ok_or(NetError::EngineClosed)?;
        }
        return Ok(());
    }

    let rows: Vec<crate::persistence::wellness::WellnessRow> = days
        .into_iter()
        .map(|(r, body)| crate::persistence::wellness::WellnessRow {
            date: r.id,
            ctl: r.ctl,
            atl: r.atl,
            ramp_rate: r.ramp_rate,
            hrv: r.hrv,
            resting_hr: r.resting_hr,
            weight: r.weight,
            sleep_secs: r.sleep_secs.map(|s| crate::WholeNumber(s as i64)),
            sleep_score: r.sleep_score,
            soreness: r.soreness,
            fatigue: r.fatigue,
            stress: r.stress,
            mood: r.mood,
            motivation: r.motivation,
            raw: Some(body),
        })
        .collect();

    // Through `store_body` for the announcement: nothing else says wellness
    // landed, so the three screens that read it were woken by the `activities`
    // channel, which fires per synced page while wellness is written once. The
    // activity id is empty because wellness is a day and not an activity; the
    // kind is what a reader filters on.
    store_body_or_fail(install, "wellness", String::new(), move |engine| {
        engine.upsert_wellness(&rows)?;
        if let Some(answered) = answered {
            record_answered_wellness(engine, &answered);
        }
        Ok(())
    })
    .await?;
    Ok(())
}

/// Write the answered run. A failure only costs the next run a wider request,
/// so it is logged rather than failing a step whose rows already landed.
fn record_answered_wellness(engine: &PersistentEngine, answered: &str) {
    if let Err(e) = engine.set_setting(WELLNESS_ANSWERED_KEY, answered) {
        log::warn!("[Sync] answered wellness write failed: {e}");
    }
}

/// The FFI service object. The single thing TypeScript calls for I/O.
#[derive(uniffi::Object)]
pub struct SyncManager {
    pub(crate) _private: (),
}

/// Why the default sync must not start at `now`, held with the time it lifts.
///
/// A device the engine holds offline comes first: nothing is sent, nothing
/// is timed, and the connection returning is what asks again.
///
/// A refusal's cooldown, or the sync's own allowance spent, defers every step
/// it would run. `deferred` is when the allowance that stopped the last run
/// frees: a restart before then would spend the sync's requests only to stop
/// at the same place, so it waits, unless the athlete asked for it with a pull
/// to refresh, whose newest activities are the sync's own requests. Nothing is
/// asked of the budget, so the one probe a cooldown lets through is left for a
/// user request.
fn sync_hold(
    governor: &crate::governor::Governor,
    deferred: Option<chrono::DateTime<chrono::Utc>>,
    force: bool,
    now: chrono::DateTime<chrono::Utc>,
    offline: bool,
) -> Option<FfiStartResult> {
    if offline {
        return Some(FfiStartOutcome::Offline.into());
    }
    governor
        .deferred_until(crate::governor::Intent::Sync, now)
        .or_else(|| deferred.filter(|until| !force && *until > now))
        .map(|until| FfiStartResult::backing_off(until.timestamp_millis()))
}

/// Start the default sync. The one dispatch both the FFI and a resume after
/// a clear go through.
///
/// While [`sync_hold`] holds it answers held with the time the hold lifts and
/// sends nothing: every foreground asks for a sync, and each of those would
/// otherwise start a run whose steps are deferred.
fn start_full_sync(force: bool) -> FfiStartResult {
    if let Some(held) = sync_hold(
        &crate::governor::GOVERNOR,
        SYNC_SERVICE.deferred_until(),
        force,
        chrono::Utc::now(),
        crate::net::connectivity::is_offline(),
    ) {
        if held.outcome == FfiStartOutcome::Offline {
            SYNC_SERVICE.owe_to_reconnect(SyncRequest::Full { force });
        }
        // A wake-up that came early for other work spent the one this start
        // was owed, so it is asked for again.
        if let Some(at) = held
            .retry_at_ms
            .and_then(|ms| chrono::DateTime::from_timestamp_millis(ms as i64))
        {
            crate::net::resume::resume_at(at);
        }
        return held;
    }
    let session = match SYNC_SERVICE.try_start_for(SyncRequest::Full { force }) {
        Ok(session) => session,
        Err(refusal) => return refusal.into(),
    };
    // Which library this run belongs to, read on this thread rather than
    // on the runtime: a restore installing another database mid-run would
    // otherwise take pages fetched against the old one.
    let install = crate::persistence::engine_install();
    crate::runtime::spawn(async move {
        let _guard = FinishGuard;
        perform_sync_from(&SYNC_SERVICE, install, &session, force).await;
    });
    FfiStartOutcome::Started.into()
}

/// Start the default sync once a refusal has lifted. The engine's own
/// wake-up calls this; the profile is left to its age gate.
#[cfg(not(test))]
pub(crate) fn start_resumed_sync() -> FfiStartResult {
    start_full_sync(false)
}

/// Start a sync of one date window, answering `NotOwed` for a window the
/// census holds current.
///
/// A window refused `Busy` is not forgotten: the service keeps it owed and
/// starts it here again when the run holding the slot finishes, so the caller
/// asks once.
fn start_window_sync(oldest: String, newest: String) -> FfiStartOutcome {
    if let Some(athlete_id) = SYNC_SERVICE.athlete_id() {
        // Recorded for every ask, including one that answers `NotOwed` or is
        // refused busy. Off this thread: the engine lock can be held by a long
        // write, and this call answers a gesture.
        let asked = (athlete_id.clone(), oldest.clone());
        let install = crate::persistence::engine_install();
        crate::runtime::spawn(async move {
            crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
                if let Err(e) = engine.record_activity_window(&asked.0, &asked.1) {
                    log::warn!("veloqrs: [sync] window record failed: {}", e);
                }
            })
            .await;
        });
        let window = (oldest.clone(), newest.clone());
        match with_reader(move |conn| {
            crate::persistence::activities::pooled::window_is_covered(
                conn,
                &athlete_id,
                &window.0,
                &window.1,
            )
        }) {
            // Early rather than refused: the engine is not open yet, so
            // nothing is known about the window either way.
            Err(_) => return FfiStartOutcome::NotReady,
            Ok(true) => return FfiStartOutcome::NotOwed,
            Ok(false) => {}
        }
    }
    let request = SyncRequest::Window {
        oldest: oldest.clone(),
        newest: newest.clone(),
    };
    if crate::net::connectivity::is_offline() {
        SYNC_SERVICE.owe_to_reconnect(request);
        return FfiStartOutcome::Offline;
    }
    let session = match SYNC_SERVICE.try_start_for(request) {
        Ok(session) => session,
        Err(refusal) => return refusal,
    };
    let install = crate::persistence::engine_install();
    crate::runtime::spawn(async move {
        let _guard = FinishGuard;
        perform_window_sync_from(&SYNC_SERVICE, install, &session, &oldest, &newest).await;
    });
    FfiStartOutcome::Started
}

/// Cancel the running sync for a partial clear, handing back what it was.
pub(crate) fn interrupt_sync() -> Option<Interrupted> {
    SYNC_SERVICE.interrupt()
}

/// Start again the sync a partial clear interrupted, once the wipe has ended.
pub(crate) fn resume_sync_after_clear(interrupted: Option<Interrupted>) {
    let Some(interrupted) = interrupted else {
        return;
    };
    let request = interrupted.request.clone();
    SYNC_SERVICE.resume_after_clear(interrupted, move || match request {
        SyncRequest::Full { force } => {
            start_full_sync(force);
        }
        SyncRequest::Window { oldest, newest } => {
            start_window_sync(oldest, newest);
        }
    });
}

#[uniffi::export]
impl SyncManager {
    #[uniffi::constructor]
    fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// Set the credential once (method = "oauth" | "api_key"). Never passed per request.
    fn set_credentials(
        &self,
        method: String,
        secret: String,
        athlete_id: String,
    ) -> Result<(), VeloqError> {
        give_credentials(&method, secret, athlete_id)
    }

    /// Forget the intervals.icu credential (logout). The Garmin key is a
    /// separate credential for a separate source and stays held: a Garmin-only
    /// session has no intervals.icu credential at all, and `clear_garmin_key`
    /// is the one way to drop the key.
    fn clear_credentials(&self) {
        SYNC_SERVICE.clear_credentials();
        SYNC_SERVICE.note_signed_out(&governor::GOVERNOR);
    }

    /// Lift the backfill's day cap, or put it back. Refused unless the held
    /// credential is a personal key.
    fn set_backfill_cap_lifted(&self, lifted: bool) -> Result<(), VeloqError> {
        SYNC_SERVICE.set_backfill_cap_lifted(&governor::GOVERNOR, lifted)
    }

    /// Ask Garmin whether a pasted Personal key works, with one token
    /// exchange, and hold it for this process only when it does. The key goes
    /// to Garmin's token endpoint and nowhere else, and is never stored by
    /// the engine: the app keeps it in the keychain.
    async fn connect_garmin(&self, key: String) -> super::garmin_key::GarminKeyStatus {
        super::garmin_key::connect_garmin(key).await
    }

    /// The account behind the key Garmin accepted: the name on it. `None` when
    /// no key is held.
    async fn garmin_account(&self) -> Option<super::garmin_account::GarminAccount> {
        super::garmin_account::garmin_account().await
    }

    /// Hold the key the keychain gave back at launch, without asking Garmin.
    fn hold_garmin_key(&self, key: String) {
        super::garmin_key::hold_garmin_key(&key);
    }

    /// Disconnect Garmin: forget the key. Nothing already fetched is removed.
    fn clear_garmin_key(&self) {
        super::garmin_key::clear_garmin_key();
    }

    /// Pull Garmin's rides now: a paused pass goes on at once and a stopped
    /// one starts. Returns whether a pass is running afterwards.
    fn pull_garmin_now(&self) -> bool {
        crate::net::garmin::pull::pull_now(crate::persistence::engine_install())
    }

    /// Retry the Garmin rides the pull gave up on: they are listed and tried
    /// again by a new pass. Returns whether a pass started, which it does not
    /// while one runs.
    fn retry_garmin_given_up(&self) -> bool {
        crate::net::garmin::pull::retry_given_up(crate::persistence::engine_install())
    }

    /// Import the FIT files at `path`: a file, a directory, a zip or a zip of
    /// zips the app can read. Runs on a thread of its own. Returns whether a
    /// job started; it does not while another import or the Garmin pass runs.
    fn start_import(&self, path: String) -> bool {
        crate::net::import::start(
            crate::persistence::engine_install(),
            std::path::PathBuf::from(path),
            crate::net::import::Origin::Picker,
        )
    }

    /// Scan the collection at `path`, handed over through `origin`, off the JS
    /// thread, storing nothing: each entry is classed new, enhances, held, not
    /// an activity, unsupported or unreadable, for the preview to read and
    /// `confirm_import` to store. A single file opened or shared from another
    /// app that scans as new is stored straight away.
    async fn scan_import(
        &self,
        path: String,
        origin: crate::ffi_types::FfiImportOrigin,
    ) -> crate::ffi_types::FfiImportScan {
        use crate::ffi_types::{FfiImportHalt, FfiImportScan};
        use crate::net::import::Halt;
        let install = crate::persistence::engine_install();
        let scanned = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                crate::net::import::scan_collection(
                    install,
                    std::path::Path::new(&path),
                    origin.into(),
                )
            })
            .await
            .unwrap_or_else(|e| Err(Halt::Unreadable(e.to_string())));
        match scanned {
            Ok(scanned) => {
                if scanned.imported {
                    crate::objects::observer::notify(
                        crate::objects::observer::Announcement::ActivitiesStored,
                    );
                }
                FfiImportScan {
                    run_id: u32::try_from(scanned.scan.run_id).ok(),
                    halt: None,
                    totals: scanned.scan.counts.into(),
                    imported: scanned.imported,
                }
            }
            Err(halt) => FfiImportScan {
                run_id: None,
                halt: Some(match halt {
                    Halt::Cancelled => FfiImportHalt::Cancelled,
                    Halt::Unreadable(reason) => FfiImportHalt::Unreadable { reason },
                    Halt::Unstorable => FfiImportHalt::Unstorable,
                }),
                totals: crate::ffi_types::FfiImportTotals::default(),
                imported: false,
            },
        }
    }

    /// The scanned import `run_id`'s totals by class, and the `limit` entries
    /// of class `kind` from the `offset`th with the span of their starts and
    /// their sports. `None` when there is no such import.
    fn import_preview(
        &self,
        run_id: u32,
        kind: crate::ffi_types::FfiImportClass,
        offset: u32,
        limit: u32,
    ) -> Option<crate::ffi_types::FfiImportPreview> {
        crate::objects::error::with_reader(|conn| {
            crate::ffi_types::FfiImportPreview::read(conn, i64::from(run_id), kind, offset, limit)
        })
        .ok()?
    }

    /// The `limit` import runs started last, newest first, with what each
    /// scanned, what it did with each entry and whether it was confirmed.
    fn import_history(&self, limit: u32) -> Vec<crate::ffi_types::FfiImportHistoryRun> {
        const MAX_RUNS: u32 = 200;
        crate::objects::error::with_reader(|conn| {
            crate::persistence::import_runs::history(conn, limit.min(MAX_RUNS))
        })
        .ok()
        .and_then(|read| {
            read.map_err(|e| log::warn!("veloqrs: [import] the history was not read: {e}"))
                .ok()
        })
        .map(|runs| runs.into_iter().map(Into::into).collect())
        .unwrap_or_default()
    }

    /// Drop the scanned import `run_id` the athlete dismissed, with its
    /// entries. Returns whether one was dropped: a confirmed run, one still
    /// scanning and an unknown one stay.
    fn drop_import_scan(&self, run_id: u32) -> bool {
        crate::objects::error::with_engine(|engine| {
            crate::persistence::import_runs::drop_scan(&engine.db, i64::from(run_id))
        })
        .ok()
        .and_then(|dropped| {
            dropped
                .map_err(|e| log::warn!("veloqrs: [import] the scan was not dropped: {e}"))
                .ok()
        })
        .unwrap_or(false)
    }

    /// Store what the scanned import `run_id` classed new or enhances, on a
    /// thread of its own, from where an earlier confirm of it stopped. Returns
    /// whether a job started; it does not while another import or the Garmin
    /// pass runs.
    fn confirm_import(&self, run_id: u32) -> bool {
        crate::net::import::confirm(crate::persistence::engine_install(), i64::from(run_id))
    }

    /// Go on with an import a kill left running, with nothing picked, as launch
    /// asks once the library is open: a confirmed scan stores what it has not
    /// stored yet, any other import walks on from its next entry. Returns where
    /// its collection sits when a job started, so the caller can follow it and
    /// remove a copy it staged once the job ends. A collection that is gone or
    /// has changed stops the run instead, so it is taken up at one launch only.
    fn resume_import(&self) -> Option<String> {
        crate::net::import::resume_left_running(crate::persistence::engine_install())
            .map(|path| path.to_string_lossy().into_owned())
    }

    /// Whether the import reads a file of this name: a format it decodes that
    /// is not litter. A picked folder is staged by this rule alone.
    fn import_reads_name(&self, name: String) -> bool {
        crate::net::import::reads_name(&name)
    }

    /// Stop the import at its next file. What is stored stays.
    fn cancel_import(&self) {
        crate::net::import::cancel();
    }

    /// The import's state, counts and failures, in this process.
    fn import_progress(&self) -> crate::ffi_types::FfiImportProgress {
        crate::net::import::progress_now().into()
    }

    /// A webhook named this activity: start a Garmin pass when intervals.icu
    /// says Garmin supplied it. Returns whether one started.
    fn pull_garmin_for_activity(&self, activity_id: String) -> bool {
        crate::net::garmin::pull::pull_for_webhook(
            crate::persistence::engine_install(),
            &activity_id,
        )
    }

    /// What the activity offers from Garmin: a check, Garmin's own file, or an
    /// undo of an earlier swap. Reads only what the phone holds and makes no
    /// request.
    async fn garmin_swap_state(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapState {
        swap_off_thread(activity_id, crate::net::garmin_swap::state).await
    }

    /// Compare Garmin's original with intervals.icu's file and remember the
    /// answer against the activity. Downloads both, so it runs off the calling
    /// thread, and writes nothing to intervals.icu.
    async fn garmin_swap_check(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapState {
        swap_off_thread(activity_id, crate::net::garmin_swap::check).await
    }

    /// What the last check of the activity found: Garmin's activity id, both
    /// files and the fields only Garmin's holds. Reads only what the phone
    /// holds and makes no request.
    async fn garmin_swap_match(
        &self,
        activity_id: String,
    ) -> Option<crate::net::garmin_swap::FfiGarminMatch> {
        swap_off_thread(activity_id, crate::net::garmin_swap::matched).await
    }

    /// Replace intervals.icu's file for the activity with Garmin's original.
    /// The earlier file is kept for `garmin_swap_undo`.
    async fn garmin_swap_replace(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapResult {
        swap_off_thread(activity_id, crate::net::garmin_swap::replace).await
    }

    /// Put the file intervals.icu held before the swap back.
    async fn garmin_swap_undo(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapResult {
        swap_off_thread(activity_id, crate::net::garmin_swap::undo).await
    }

    /// Start a sync. Returns instantly, naming whether the job started and, if
    /// not, whether asking again later would. Work runs on the shared runtime;
    /// observe progress via `get_sync_status`.
    ///
    /// `force` fetches the athlete profile and its sport settings whatever
    /// their age. A foreground passes false and they come at most once in six
    /// hours; a pull to refresh and a saved recording pass true.
    ///
    /// Inside a refusal's cooldown, or before the install's own allowance
    /// frees for a run that stopped on it, it answers `Held` with the time it
    /// lifts, and the engine starts the sync itself at that time.
    fn sync_now(&self, force: bool) -> Result<FfiStartResult, VeloqError> {
        Ok(start_full_sync(force))
    }

    /// What a date range holds: nothing, a download still owed, or every
    /// activity in it local and current.
    ///
    /// A chart that draws an empty axis cannot say why on its own, and saying
    /// "no data" for a range nobody pulled is the collapse this answers. The
    /// read is a count over the census, so it is a screen read and not a sync.
    ///
    /// No open engine answers `NotFetched`: nothing is known about the range
    /// either way, and `Empty` would be a claim. With no credential the rows
    /// are Garmin's, and the backfill's progress says how far they reach.
    fn range_coverage(&self, oldest: String, newest: String) -> RangeCoverage {
        let athlete_id = SYNC_SERVICE.athlete_id().unwrap_or_default();
        with_reader(move |conn| {
            crate::persistence::activities::pooled::range_coverage(
                conn,
                &athlete_id,
                &oldest,
                &newest,
            )
        })
        .unwrap_or(RangeCoverage::NotFetched)
    }

    /// How much of the signed-in athlete's library is on the device: the
    /// activity pages and the GPS tracks, each as stored against upstream.
    ///
    /// Every progress figure before this one was the current run's own queue,
    /// so a library of 1,598 rides with 400 tracks stored reported "12/12" and
    /// then nothing. This is the window the athlete asked for, counted off the census.
    ///
    /// No open engine answers zeros, which every surface reads as nothing to
    /// report: nothing is known about the account, and a figure would be a
    /// claim. With no credential the figures count the Garmin rows stored.
    fn library_coverage(&self) -> LibraryCoverage {
        with_reader(library_coverage_of).unwrap_or_default()
    }

    /// Fetch and store one date window of activities. Returns instantly,
    /// naming whether the job started and, if not, whether asking again later
    /// would. The feed calls this for windows the default sync misses.
    ///
    /// A window the census says is already local and current answers `NotOwed`
    /// without starting anything. The check is made before the exclusive slot
    /// is claimed, so a window that owes nothing never shows up as a running
    /// sync, and the caller needs no memory of what it has already asked for:
    /// a `Set` a relaunch empties is what made every launch re-download the
    /// pages the feed had already scrolled to.
    fn sync_activities_window(
        &self,
        oldest: String,
        newest: String,
    ) -> Result<FfiStartOutcome, VeloqError> {
        Ok(start_window_sync(oldest, newest))
    }

    /// Fetch and store a power curve for a sport and window. The outcome says
    /// why it did not start: `Busy` while the same curve is being fetched,
    /// `Held` while a failed one backs off, `NotConfigured` with no credential.
    fn sync_power_curve(&self, sport: String, days: f64) -> FfiStartResult {
        let days = crate::ffi_types::int_from_wire(days);
        spawn_once(
            JobKey::new("power", &[&sport, &days.to_string()]),
            Intent::User,
            move |install, session| async move { power_curve_job(install, &session, sport, days).await },
        )
    }

    /// Fetch and store a pace curve. `gap` asks for gradient-adjusted pace and
    /// is only honoured for running.
    fn sync_pace_curve(&self, sport: String, days: f64, gap: bool) -> FfiStartResult {
        let days = crate::ffi_types::int_from_wire(days);
        spawn_once(
            JobKey::new("pace", &[&sport, &days.to_string(), &gap.to_string()]),
            Intent::User,
            move |install, session| async move {
                pace_curve_job(install, &session, sport, days, gap).await
            },
        )
    }

    /// Fetch and store an activity's work/recovery intervals.
    fn sync_activity_intervals(&self, activity_id: String) -> FfiStartResult {
        spawn_once(
            JobKey::new("intervals", &[&activity_id]),
            Intent::User,
            move |install, session| async move {
                activity_intervals_job(install, &session, activity_id).await
            },
        )
    }

    /// Fetch and store the calendar events in a date window, replacing what
    /// was there so an event cancelled upstream disappears here too.
    fn sync_calendar_events(&self, oldest: String, newest: String) -> FfiStartResult {
        spawn_once(
            JobKey::new("calendar", &[&oldest, &newest]),
            Intent::User,
            move |install, session| async move {
                fetch_and_store_calendar(
                    install,
                    &session,
                    &oldest,
                    &newest,
                    Lane::Interactive.into(),
                )
                .await
            },
        )
    }

    /// Fetch and store an activity's streams for a series selection. The
    /// types string is the cache key, so callers must pass it consistently.
    fn sync_activity_streams(&self, activity_id: String, types: String) -> FfiStartResult {
        spawn_once(
            JobKey::new("streams", &[&activity_id, &types]),
            Intent::User,
            move |install, session| async move {
                activity_streams_job(install, &session, activity_id, types).await
            },
        )
    }

    /// Fetch and store an activity's full detail body, replacing the lighter
    /// row the list sync wrote.
    fn sync_activity_detail(&self, activity_id: String) -> FfiStartResult {
        spawn_once(
            JobKey::new("detail", &[&activity_id]),
            Intent::User,
            move |install, session| async move {
                activity_detail_job(install, &session, activity_id).await
            },
        )
    }

    /// Search the signed-in athlete's account for the activities the library
    /// does not hold, for the end of a feed search that has run out of local
    /// results. `query` is the feed's own: a name is searched by name, a date
    /// range alone is listed, and the sport, distance and moving time bounds
    /// narrow what comes back; its paging fields are ignored. Opening a row is
    /// `sync_activity_detail` on its server id.
    ///
    /// A refused or unreachable request resolves `Failed` rather than an empty
    /// list, so the screen can say the search did not happen.
    pub async fn search_remote_activities(
        &self,
        query: crate::FfiActivityBodiesQuery,
    ) -> crate::FfiRemoteActivitySearch {
        use crate::FfiRemoteSearchStatus as Status;
        let Ok(session) = SYNC_SERVICE.build_session() else {
            return crate::FfiRemoteActivitySearch::without_rows(Status::Unavailable);
        };
        if crate::net::connectivity::is_offline() {
            return crate::FfiRemoteActivitySearch::without_rows(Status::Failed);
        }
        let install = crate::persistence::engine_install();
        crate::runtime::ASYNC_RUNTIME
            .spawn(async move {
                let held = async |ids: Vec<String>| {
                    crate::persistence::with_persistent_engine_blocking_for(install, move |e| {
                        e.held_upstream_ids(&ids)
                    })
                    .await
                    .and_then(Result::ok)
                    .unwrap_or_default()
                };
                match crate::net::remote_search::search(&session, &query, held).await {
                    Ok(found) => found.into(),
                    Err(NetError::Unauthorized) => {
                        park_auth_expired(&session).await;
                        crate::FfiRemoteActivitySearch::without_rows(Status::Failed)
                    }
                    Err(e) => {
                        log::warn!("[Sync] remote activity search failed: {e}");
                        crate::FfiRemoteActivitySearch::without_rows(Status::Failed)
                    }
                }
            })
            .await
            .unwrap_or_else(|_| crate::FfiRemoteActivitySearch::without_rows(Status::Failed))
    }

    /// Fetch and store what one activity still lacks for a screen that opens
    /// with no network, its detail streams, intervals and track, resolving with
    /// whether it lacks nothing afterwards.
    ///
    /// For the task a push wakes, which has seconds to finish the ride before
    /// the athlete taps its entry, so it resolves when the work ends rather than
    /// starting a job nobody can wait on. No credential, no network and a
    /// refused credential all resolve false: the bodies stay owed and the next
    /// sync asks for them.
    pub async fn ready_activity_bodies(&self, activity_id: String) -> bool {
        let Ok(session) = SYNC_SERVICE.build_session() else {
            return false;
        };
        if crate::net::connectivity::is_offline() {
            return false;
        }
        let install = crate::persistence::engine_install();
        crate::runtime::ASYNC_RUNTIME
            .spawn(async move {
                if !SYNC_SERVICE.still_signed_in(session.account()) {
                    return false;
                }
                match ready_owed_activity(install, &session, &activity_id).await {
                    Ok(ready) => ready,
                    Err(NetError::Unauthorized) => {
                        park_auth_expired(&session).await;
                        false
                    }
                    Err(e) => {
                        log::warn!("[Sync] {activity_id} could not be readied: {e}");
                        false
                    }
                }
            })
            .await
            .unwrap_or(false)
    }

    /// Fetch and store the `time` streams the section-performance maths needs.
    /// Activities that already have one are skipped, so a repeat call over the
    /// same list costs nothing.
    fn sync_time_streams(&self, activity_ids: Vec<String>) -> FfiStartResult {
        if activity_ids.is_empty() {
            // Nothing was asked for, so refusing is the right answer and will
            // stay the right answer.
            return FfiStartOutcome::NotOwed.into();
        }
        let key = JobKey::over("timestreams", &activity_ids);
        spawn_once(key, Intent::Backfill, move |install, session| async move {
            time_streams_job(install, &session, activity_ids).await
        })
    }

    /// Soft-cancel the running sync.
    fn cancel(&self) {
        SYNC_SERVICE.request_cancel();
    }

    /// Current status snapshot.
    fn get_sync_status(&self) -> FfiSyncStatus {
        SYNC_SERVICE.snapshot()
    }

    /// How many on-demand bodies have landed in SQLite this session.
    ///
    /// An on-demand fetch settles on a Rust thread with no way to reach the
    /// TypeScript listener map, so a reader waiting on a body watches this and
    /// fans a change out over the engine channel when it moves.
    fn bodies_stored(&self) -> f64 {
        bodies_stored() as f64
    }
}

#[cfg(test)]
#[path = "tests/sync_coverage.rs"]
mod sync_coverage_tests;

#[cfg(test)]
#[path = "tests/sync_calendar.rs"]
mod sync_calendar_tests;

#[cfg(test)]
#[path = "tests/sync_profile_gate.rs"]
mod sync_profile_gate_tests;

#[cfg(test)]
#[path = "tests/sync_athlete_body.rs"]
mod sync_athlete_body_tests;

#[cfg(test)]
#[path = "tests/sync_install_stamp.rs"]
mod sync_install_stamp_tests;

#[cfg(test)]
#[path = "tests/sync_slot.rs"]
mod sync_slot_tests;

#[cfg(test)]
#[path = "tests/sync_request_counts.rs"]
mod sync_request_counts_tests;

#[cfg(test)]
#[path = "tests/sync_source_order.rs"]
mod sync_source_order_tests;

#[cfg(test)]
#[path = "tests/sync_verbs_source.rs"]
mod sync_verbs_source_tests;

#[cfg(test)]
#[path = "tests/record_dependency_auth.rs"]
mod record_dependency_auth;

#[cfg(test)]
#[path = "tests/curve_window_split.rs"]
mod curve_window_split;

#[cfg(test)]
#[path = "tests/sync_writes_source.rs"]
mod sync_writes_source_tests;

#[cfg(test)]
#[path = "tests/upstream_resolution_tests.rs"]
mod upstream_resolution_tests;

#[cfg(test)]
#[path = "tests/sync_tests.rs"]
mod tests;

/// The same fixtures are asserted in `src/__tests__/lib/startDateParity.test.ts`.
/// A change to either parser fails on both sides rather than drifting.
#[cfg(test)]
#[path = "tests/start_date_parity_tests.rs"]
mod start_date_parity_tests;

/// An on-demand body lands on a Rust thread that cannot reach the listener map.
///
/// Scenario: an activity screen opens for the first time, asks for its
/// intervals, and the fetch succeeds. The observer is what wakes the query
/// that asked, and the count is the cold-start reconciliation behind it, so
/// these pin both to what actually reached SQLite.
#[cfg(test)]
#[path = "tests/body_count_tests.rs"]
mod body_count_tests;

/// Scenario: a write is refused with 401 and the foreign caller polls the
/// returned future itself, on a thread that is not a tokio context.
///
/// Expected behaviour: the confirmation reaches the profile, the session parks,
/// and the caller gets an `Unauthorized` outcome rather than a panic.
#[cfg(test)]
#[path = "tests/write_auth_tests.rs"]
mod write_auth_tests;

#[cfg(test)]
#[path = "tests/metrics_repair_tests.rs"]
mod metrics_repair_tests;
