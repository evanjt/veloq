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

#[cfg(test)]
mod upstream_resolution_tests {
    use super::resolve_upstream;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_key_with_no_stored_server_id_names_nothing_upstream() {
        let cases = [
            (
                "a_local_key_with_no_stored_server_id_names_nothing_upstream",
                "local-ab12",
            ),
            (
                "an_imported_key_with_no_stored_server_id_names_nothing_upstream",
                "src-file-a",
            ),
        ];
        for (label, key) in cases {
            assert_eq!(resolve_upstream(key, None), None, "{label}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_local_key_resolves_to_the_server_id_recorded_for_it() {
        assert_eq!(
            resolve_upstream("local-ab12", Some("i77".to_string())),
            Some("i77".to_string())
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_server_key_with_no_row_falls_back_to_itself() {
        assert_eq!(resolve_upstream("i5", None), Some("i5".to_string()));
    }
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

/// How many days of wellness the device holds. Matches the widest range the
/// fitness screens offer, so a range change never needs a fresh request.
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
    let stored_wellness = stored_wellness_dates(today);
    let answered = answered_wellness(athlete_id);
    let (whole_year, whole_year_answering) =
        wellness_request(&stored_wellness, answered, None, today, force);
    let wellness_ahead = whole_year <= today - chrono::Duration::days(WELLNESS_DAYS);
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
        let (oldest, answering) = wellness_request(
            &stored_wellness,
            answered,
            plan.owed_from.as_deref(),
            today,
            force,
        );
        step!(
            FfiSyncStep::Wellness,
            sync_wellness(install, source, oldest, Some(answering)).await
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
    let _download_slot = crate::http::claim_interactive_download();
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
            .spawn_blocking(move || crate::ffi::index_stored_track(install, &id))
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
    let result = crate::http::track_from_streams_body(activity_id, body.as_bytes(), true);
    let coords = match crate::ffi::usable_track(&result) {
        Ok(coords) => coords,
        Err(refusal) if crate::ffi::counts_as_failure(&refusal) => {
            return Err(NetError::Storage(format!(
                "first-use streams for {activity_id} did not decode: {refusal:?}"
            )));
        }
        Err(_) => return Ok(()),
    };
    match crate::ffi::store_track(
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
        let Ok(mut record) = serde_json::from_str::<ActivityRecord>(&raw) else {
            log::warn!("[Sync] metrics repair could not read the body for {activity_id}");
            continue;
        };
        // The body is keyed by the local id, and the payload carries the
        // intervals one. They differ for an activity the device minted and
        // later uploaded, and the row belongs to the key.
        record.id = activity_id;
        metrics.push(activity_metrics_row(record, date));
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
        let mut parts = value.split('|');
        let (owner, from, through) = (parts.next()?, parts.next()?, parts.next()?);
        if owner != athlete_id || parts.next().is_some() {
            return None;
        }
        let day = |text: &str| chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").ok();
        let answered = Self {
            from: day(from)?,
            through: day(through)?,
        };
        (answered.from <= answered.through).then_some(answered)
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
    let fortnight = today - chrono::Duration::days(WELLNESS_REFRESH_DAYS);
    let held = |day: &chrono::NaiveDate| {
        stored.contains(day) || answered.is_some_and(|run| run.contains(*day))
    };
    let oldest = year
        .iter_days()
        .take_while(|day| *day < fortnight)
        .find(|day| !held(day))
        .unwrap_or(fortnight);
    let owed = owed_from.and_then(|day| chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok());
    match owed {
        Some(day) if day < oldest => day.max(year),
        _ => oldest,
    }
}

/// The oldest day to ask wellness from and the run that request answers.
///
/// A forced sync ignores the recorded run: upstream can fill a day after it
/// answered empty for it, and the run would otherwise hold that day as asked
/// for ever. The request then starts at the first day no stored row covers,
/// and the run it records replaces the old one.
fn wellness_request(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    owed_from: Option<&str>,
    today: chrono::NaiveDate,
    force: bool,
) -> (chrono::NaiveDate, AnsweredDays) {
    let answered = answered.filter(|_| !force);
    let oldest = wellness_oldest(stored, answered, owed_from, today);
    (oldest, answered_after(stored, answered, oldest, today))
}

/// The days of the trailing year the device holds wellness for, read off the
/// write lock. Empty when the read fails, which asks the whole year again
/// rather than trusting rows nothing could see.
fn stored_wellness_dates(today: chrono::NaiveDate) -> BTreeSet<chrono::NaiveDate> {
    let oldest = (today - chrono::Duration::days(WELLNESS_DAYS)).to_string();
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
    let answered = answered.map(|run| run.encode(source.account()));
    sync_wellness_window(install, source, oldest, SYNC_REQUEST, answered).await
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
    sync_wellness_window(install, source, oldest, PROFILE_SLICE, None).await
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
    dispatch: Dispatch,
    answered: Option<String>,
) -> Result<(), NetError> {
    let newest = chrono::Local::now().date_naive();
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
mod tests {
    use crate::poison::Recover;
    /// Expected behaviour: the switch that lifts the backfill's day cap is
    /// refused on an OAuth credential, written on a key, and cleared by an
    /// OAuth sign-in and by a sign-out. Driven through the doors the app
    /// calls, with the stored switch read back on a key sign-in, since the
    /// budget reports it only while a key is held.
    #[test]
    fn the_backfill_cap_switch_follows_the_sign_in() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("backfill_cap_switch.db");
        let _base = test_base_url("http://127.0.0.1:9".to_string());
        let _live = governor::GOVERNOR.live_budget();
        let manager = SyncManager::new();
        let lifted = || {
            governor::GOVERNOR
                .budget_snapshot(governor::GOVERNOR.now())
                .is_some_and(|s| s.backfill_cap_lifted)
        };

        give_credentials("oauth", "t".into(), "i1".into()).unwrap();
        assert!(manager.set_backfill_cap_lifted(true).is_err());
        give_credentials("api_key", "k".into(), "i1".into()).unwrap();
        assert!(!lifted(), "a refused switch writes nothing");

        manager.set_backfill_cap_lifted(true).unwrap();
        assert!(lifted());

        give_credentials("api_key", "k".into(), "i1".into()).unwrap();
        assert!(lifted(), "a key signing in again keeps it");

        give_credentials("oauth", "t".into(), "i1".into()).unwrap();
        give_credentials("api_key", "k".into(), "i1".into()).unwrap();
        assert!(!lifted(), "an OAuth sign-in clears it");

        manager.set_backfill_cap_lifted(true).unwrap();
        assert!(lifted());
        manager.clear_credentials();
        give_credentials("api_key", "k".into(), "i1".into()).unwrap();
        assert!(!lifted(), "a sign-out clears it");

        manager.set_backfill_cap_lifted(true).unwrap();
        manager.set_backfill_cap_lifted(false).unwrap();
        assert!(!lifted(), "putting it back needs no key check");
        manager.clear_credentials();
    }

    use super::*;
    use crate::governor::{Governor, NoopPolicy};
    use httpmock::prelude::*;
    use serde_json::json;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_detail_body_is_dated_by_its_start_and_nothing_else() {
        let expected = start_date_to_timestamp(Some("2026-05-01T07:00:00"));
        assert!(expected.is_some());
        assert_eq!(
            detail_body_date(
                r#"{"icu_intervals":[{"start_date_local":"x"}],"start_date_local":"2026-05-01T07:00:00.000"}"#
            ),
            expected
        );
        assert_eq!(detail_body_date(r#"{"id":"i1"}"#), None);
        assert_eq!(detail_body_date(r#"{"start_date_local":null}"#), None);
        assert_eq!(detail_body_date(r#"{"start_date_local":20260501}"#), None);
        assert_eq!(
            detail_body_date(r#"{"start_date_local":"not a date"}"#),
            None
        );
        assert_eq!(detail_body_date("not json"), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn clearing_the_sync_credential_leaves_the_garmin_key_held() {
        let _serial = crate::test_globals::serial_global_state();
        super::super::garmin_key::hold_garmin_key("kept-key");

        SyncManager::new().clear_credentials();
        let held = super::super::garmin_key::GARMIN_KEY.client().is_some();
        super::super::garmin_key::clear_garmin_key();

        assert!(held, "the Garmin key outlives the intervals.icu credential");
    }

    fn transport_to(base: String) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).unwrap()
    }

    /// Scenario: the athlete signs out part way through a time-stream pass
    /// over a long list. The transport in the job's hand was built before the
    /// spawn, so it still carries the token they signed out of.
    ///
    /// Expected behaviour: the walk stops at the next activity rather than
    /// fetching the rest of the list on a revoked credential.
    mod time_stream_walk {
        use super::*;
        use std::cell::RefCell;

        fn ids(n: usize) -> Vec<String> {
            (0..n).map(|i| format!("a{i}")).collect()
        }

        /// Yields to the executor once, so every future in a chunk is polled
        /// before any of them finishes.
        struct YieldOnce(bool);

        impl std::future::Future for YieldOnce {
            type Output = ();
            fn poll(
                mut self: std::pin::Pin<&mut Self>,
                cx: &mut std::task::Context<'_>,
            ) -> std::task::Poll<()> {
                if self.0 {
                    std::task::Poll::Ready(())
                } else {
                    self.0 = true;
                    cx.waker().wake_by_ref();
                    std::task::Poll::Pending
                }
            }
        }

        /// Scenario: the fetch answers but the write fails for one activity.
        ///
        /// Expected behaviour: the walk still stores the rest and ends failed,
        /// so the key backs off instead of releasing as done.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_failed_store_ends_the_walk_failed_after_the_rest_are_stored() {
            let stored = RefCell::new(Vec::new());

            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(3),
                || true,
                |_id| async { Ok(vec![0u32, 1]) },
                |activity_id, _| {
                    let failed = activity_id == "a1";
                    stored.borrow_mut().push(activity_id);
                    async move {
                        if failed {
                            Err(NetError::EngineClosed)
                        } else {
                            Ok(())
                        }
                    }
                },
            ));

            assert!(matches!(outcome, Err(NetError::EngineClosed)));
            assert_eq!(stored.into_inner(), ids(3));
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_chunk_is_in_flight_together_and_never_more_than_a_chunk() {
            let in_flight = std::cell::Cell::new(0usize);
            let peak = std::cell::Cell::new(0usize);
            let (in_flight, peak) = (&in_flight, &peak);
            let stored = RefCell::new(Vec::new());

            crate::runtime::block_on(drain_time_streams_with(
                ids(TIME_STREAM_CONCURRENCY * 2 + 3),
                || true,
                |_id| async move {
                    in_flight.set(in_flight.get() + 1);
                    peak.set(peak.get().max(in_flight.get()));
                    YieldOnce(false).await;
                    in_flight.set(in_flight.get() - 1);
                    Ok(vec![1u32])
                },
                |activity_id, _| {
                    stored.borrow_mut().push(activity_id);
                    async { Ok(()) }
                },
            ))
            .unwrap();

            assert_eq!(peak.get(), TIME_STREAM_CONCURRENCY);
            assert_eq!(stored.into_inner(), ids(TIME_STREAM_CONCURRENCY * 2 + 3));
        }

        /// The walk, with the sign-in read flipping false after `signed_in_for`
        /// activities. Answers what was fetched and what was stored.
        fn walk_signing_out_after(
            signed_in_for: usize,
        ) -> (Vec<String>, Vec<String>, Result<(), NetError>) {
            let fetched = RefCell::new(Vec::new());
            let stored = RefCell::new(Vec::new());
            let reads = RefCell::new(0usize);

            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(TIME_STREAM_CONCURRENCY * 3),
                || {
                    let mut n = reads.borrow_mut();
                    *n += 1;
                    *n <= signed_in_for
                },
                |activity_id| {
                    fetched.borrow_mut().push(activity_id);
                    async { Ok(vec![0u32, 1, 2]) }
                },
                |activity_id, _times| {
                    stored.borrow_mut().push(activity_id);
                    async { Ok(()) }
                },
            ));

            (fetched.into_inner(), stored.into_inner(), outcome)
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn stops_at_the_chunk_after_the_sign_out() {
            let (fetched, stored, _) = walk_signing_out_after(2);

            let two_chunks = ids(TIME_STREAM_CONCURRENCY * 2);
            assert_eq!(fetched, two_chunks);
            assert_eq!(stored, two_chunks);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn calls_a_sign_out_done_rather_than_failed() {
            // A failure backs the job key off, which would hold it against
            // whoever signs in next.
            assert!(walk_signing_out_after(2).2.is_ok());
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn fetches_nothing_at_all_when_the_sign_out_beat_the_first_read() {
            let (fetched, stored, outcome) = walk_signing_out_after(0);

            assert!(fetched.is_empty());
            assert!(stored.is_empty());
            assert!(outcome.is_ok());
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn walks_the_whole_list_while_the_athlete_stays_signed_in() {
            let (fetched, stored, outcome) = walk_signing_out_after(usize::MAX);

            assert_eq!(fetched.len(), TIME_STREAM_CONCURRENCY * 3);
            assert_eq!(stored.len(), TIME_STREAM_CONCURRENCY * 3);
            assert!(outcome.is_ok());
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn reads_the_flag_once_per_chunk_and_not_once_per_pass() {
            // Five chunks, five reads. A pass that read once could not
            // notice a sign-out at all.
            let reads = RefCell::new(0usize);
            crate::runtime::block_on(drain_time_streams_with(
                ids(TIME_STREAM_CONCURRENCY * 5),
                || {
                    *reads.borrow_mut() += 1;
                    true
                },
                |_id| async { Ok(vec![]) },
                |_id, _times| async { Ok(()) },
            ))
            .unwrap();

            assert_eq!(reads.into_inner(), 5);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_rejected_credential_stops_the_walk_and_says_so() {
            let fetched = RefCell::new(0usize);
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(TIME_STREAM_CONCURRENCY + 5),
                || true,
                |_id| {
                    *fetched.borrow_mut() += 1;
                    async { Err(NetError::Unauthorized) }
                },
                |_id, _times| async { Ok(()) },
            ));

            assert!(matches!(outcome, Err(NetError::Unauthorized)));
            assert_eq!(
                fetched.into_inner(),
                TIME_STREAM_CONCURRENCY,
                "the chunk after the refusal is not asked"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_store_that_failed_ends_the_walk_with_an_error_after_the_rest_are_tried() {
            let stored = RefCell::new(Vec::new());
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(3),
                || true,
                |_id| async { Ok(vec![1u32]) },
                |activity_id, _times| {
                    stored.borrow_mut().push(activity_id.clone());
                    async move {
                        if activity_id == "a1" {
                            Err(NetError::Storage("not persisted".into()))
                        } else {
                            Ok(())
                        }
                    }
                },
            ));

            assert!(matches!(outcome, Err(NetError::Storage(_))), "{outcome:?}");
            assert_eq!(
                stored.into_inner().len(),
                3,
                "one failed write stops no other"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn one_activity_without_a_stream_does_not_stop_the_rest() {
            let stored = RefCell::new(Vec::new());
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(3),
                || true,
                |activity_id| async move {
                    if activity_id == "a1" {
                        Err(NetError::Http {
                            status: 500,
                            body: String::new(),
                        })
                    } else {
                        Ok(vec![1u32])
                    }
                },
                |activity_id, _times| {
                    stored.borrow_mut().push(activity_id);
                    async { Ok(()) }
                },
            ));

            assert_eq!(
                stored.into_inner(),
                vec!["a0".to_string(), "a2".to_string()]
            );
            assert!(
                matches!(outcome, Err(NetError::Http { status: 500, .. })),
                "{outcome:?}"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_empty_answer_is_still_stored() {
            // The row records that the question was put, or the activity comes
            // back on every pass for the life of the install.
            let stored = RefCell::new(Vec::new());
            crate::runtime::block_on(drain_time_streams_with(
                ids(1),
                || true,
                |_id| async { Ok(vec![]) },
                |activity_id, times| {
                    stored.borrow_mut().push((activity_id, times));
                    async { Ok(()) }
                },
            ))
            .unwrap();

            assert_eq!(stored.into_inner(), vec![("a0".to_string(), vec![])]);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_refusal_stops_the_walk_after_its_chunk_and_is_returned() {
            let fetched = RefCell::new(Vec::new());
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(TIME_STREAM_CONCURRENCY * 2),
                || true,
                |activity_id| {
                    fetched.borrow_mut().push(activity_id);
                    async {
                        Err(NetError::Deferred {
                            until: chrono::DateTime::UNIX_EPOCH,
                        })
                    }
                },
                |_id, _times| async { Ok(()) },
            ));

            assert!(
                matches!(outcome, Err(NetError::Deferred { .. })),
                "{outcome:?}"
            );
            assert_eq!(
                fetched.into_inner().len(),
                TIME_STREAM_CONCURRENCY,
                "the chunk after the refusal is not asked"
            );
        }

        #[test]
        fn a_refusal_keeps_what_its_chunk_already_brought_back() {
            let stored = RefCell::new(Vec::new());
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(3),
                || true,
                |activity_id| async move {
                    if activity_id == "a1" {
                        Err(NetError::RateLimited)
                    } else {
                        Ok(vec![1u32])
                    }
                },
                |activity_id, _times| {
                    stored.borrow_mut().push(activity_id);
                    async { Ok(()) }
                },
            ));

            assert_eq!(
                stored.into_inner(),
                vec!["a0".to_string(), "a2".to_string()]
            );
            assert!(matches!(outcome, Err(NetError::RateLimited)), "{outcome:?}");
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_server_error_on_every_id_is_returned_and_stores_nothing() {
            let stored = RefCell::new(Vec::new());
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(TIME_STREAM_CONCURRENCY + 5),
                || true,
                |_id| async {
                    Err(NetError::Http {
                        status: 503,
                        body: String::new(),
                    })
                },
                |activity_id, _times| {
                    stored.borrow_mut().push(activity_id);
                    async { Ok(()) }
                },
            ));

            assert!(stored.into_inner().is_empty());
            assert!(
                matches!(outcome, Err(NetError::Http { status: 503, .. })),
                "{outcome:?}"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_not_found_on_one_id_is_skipped_and_the_pass_is_ok() {
            let stored = RefCell::new(Vec::new());
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(3),
                || true,
                |activity_id| async move {
                    if activity_id == "a1" {
                        Err(NetError::Http {
                            status: 404,
                            body: String::new(),
                        })
                    } else {
                        Ok(vec![1u32])
                    }
                },
                |activity_id, _times| {
                    stored.borrow_mut().push(activity_id);
                    async { Ok(()) }
                },
            ));

            assert_eq!(
                stored.into_inner(),
                vec!["a0".to_string(), "a2".to_string()]
            );
            assert!(outcome.is_ok(), "{outcome:?}");
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_store_that_persists_nothing_is_returned_and_not_done() {
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                ids(3),
                || true,
                |_id| async { Ok(vec![1u32]) },
                |activity_id, _times| async move {
                    if activity_id == "a1" {
                        Err(NetError::Storage("not persisted".to_string()))
                    } else {
                        Ok(())
                    }
                },
            ));

            assert!(matches!(outcome, Err(NetError::Storage(_))), "{outcome:?}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn fresh_service_is_idle() {
        let svc = SyncService::new();
        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        assert_eq!(s.in_flight, 0);
        assert!(s.last_error.is_none());
    }

    /// Scenario: the process-local key set `spawn_once` used to hold is gone,
    /// and every question it answered is answered by the attempt store.
    ///
    /// Expected behaviour: a key this generation holds is `Busy`, exactly as
    /// before. A key a dead process left claimed is free, which the `HashSet`
    /// could never say because a restart emptied it. And a key that keeps
    /// failing backs off instead of being re-admitted the instant it lands.
    mod leases {
        use super::*;
        use crate::governor::{AfterRefusal, Budget, GOVERNOR, Governor, NoopPolicy, RateBudget};
        use crate::persistence::attempts::{JobKey, attempt_backoff_ms};
        use crate::persistence::with_persistent_engine;
        use crate::test_globals::{init_global_engine, serial_global_state};
        use std::sync::atomic::{AtomicBool, AtomicI64};

        fn key() -> JobKey {
            JobKey::new("detail", &["a1"])
        }

        /// Wait for the spawned job to give its lease back. The release runs
        /// on the runtime rather than on this thread, so the only honest
        /// signal is the row itself.
        fn drain_spawned() {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
            loop {
                let settled = with_persistent_engine(|engine| {
                    engine
                        .job_attempt(&key())
                        .expect("read")
                        .is_none_or(|row| row.lease_gen == 0)
                })
                .expect("engine");
                if settled {
                    return;
                }
                assert!(
                    std::time::Instant::now() < deadline,
                    "the spawned job never released its lease"
                );
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }

        /// A claim taken without spawning anything, the way a job in flight
        /// holds one.
        fn hold(key: &JobKey, now: i64) {
            with_persistent_engine(|engine| engine.claim_job(key, now).expect("claim"))
                .expect("engine");
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_key_this_generation_holds_is_busy_and_a_missing_credential_is_not() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("leases.db");
            SYNC_SERVICE.clear_credentials();

            let refused = spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_000,
                |_i, _session| async { Ok::<(), NetError>(()) },
            );
            assert_eq!(
                refused,
                FfiStartOutcome::NotConfigured,
                "no credential is not a busy key"
            );
            assert!(!refused.is_retryable());

            let _creds = test_credentials();
            hold(&key(), 1_000);

            let busy = spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_001,
                |_i, _session| async { Ok::<(), NetError>(()) },
            );
            assert_eq!(
                busy,
                FfiStartOutcome::Busy,
                "a key already in flight is not a missing credential"
            );
            assert!(busy.is_retryable());
        }

        /// The whole reason the set moved onto the store. A fetch that was in
        /// flight when the app died left a claimed row behind, and the next
        /// launch has to see it as free. A `HashSet` a restart empties cannot
        /// tell that from a key nobody ever asked for.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_key_a_dead_process_left_claimed_is_free_after_a_restart() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("leases.db");
            let _creds = test_credentials();

            hold(&key(), 1_000);
            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    || 1_001,
                    |_i, _session| async { Ok::<(), NetError>(()) }
                ),
                FfiStartOutcome::Busy
            );

            with_persistent_engine(|engine| engine.mint_lease_generation().expect("mint"))
                .expect("engine");

            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    || 1_002,
                    |_i, _session| async { Ok::<(), NetError>(()) }
                ),
                FfiStartOutcome::Started,
                "a lease from a process that is gone stranded the key"
            );
        }

        /// The backoff is the store's, a pure function of the attempt count,
        /// so the ladder is read rather than spent. No `Instant` here.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_key_that_keeps_failing_waits_longer_each_time() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("leases.db");
            let _creds = test_credentials();

            let clock = Arc::new(AtomicI64::new(1_000));
            let mut waits = Vec::new();
            for _ in 0..3 {
                let tick = Arc::clone(&clock);
                assert_eq!(
                    spawn_once_at(
                        key(),
                        &GOVERNOR,
                        Intent::User,
                        move || tick.load(Ordering::SeqCst),
                        |_i, _session| async {
                            Err::<(), NetError>(NetError::Http {
                                status: 500,
                                body: "upstream".to_string(),
                            })
                        }
                    ),
                    FfiStartOutcome::Started
                );
                drain_spawned();

                let tick = Arc::clone(&clock);
                let held = spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    move || tick.load(Ordering::SeqCst),
                    |_i, _session| async { Ok::<(), NetError>(()) },
                );
                assert_eq!(
                    held,
                    FfiStartOutcome::Held,
                    "a key that just failed was re-admitted"
                );
                assert!(held.is_retryable());

                let row = with_persistent_engine(|engine| {
                    engine.job_attempt(&key()).expect("read").expect("a row")
                })
                .expect("engine");
                assert_eq!(
                    held.retry_at_ms,
                    Some(
                        (row.last_attempt_at.expect("failure time")
                            + attempt_backoff_ms(row.attempts - 1)) as f64
                    ),
                );
                waits.push(attempt_backoff_ms(row.attempts - 1));
                clock.fetch_add(attempt_backoff_ms(row.attempts - 1), Ordering::SeqCst);
            }

            assert_eq!(waits, vec![1_000, 2_000, 4_000]);
        }

        /// A transport failure is the network being absent, not the resource
        /// refusing, so it spends no backoff and the reconnect re-ask is
        /// admitted however many offline asks came before it.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_key_that_fails_for_want_of_a_network_is_admitted_again_at_once() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("leases.db");
            let _creds = test_credentials();

            for _ in 0..10 {
                assert_eq!(
                    spawn_once_at(
                        key(),
                        &GOVERNOR,
                        Intent::User,
                        || 1_000,
                        |_i, _session| async {
                            Err::<(), NetError>(NetError::Transport("offline".to_string()))
                        }
                    ),
                    FfiStartOutcome::Started,
                    "an offline failure grew a backoff"
                );
                drain_spawned();
            }

            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    || 1_000,
                    |_i, _session| async { Ok::<(), NetError>(()) }
                ),
                FfiStartOutcome::Started,
                "the reconnect re-ask was held"
            );
        }

        /// Scenario: a key failed once, so it carries one attempt and a backoff.
        /// Its next run is held back by the request budget.
        ///
        /// Expected behaviour: the deferral is no failure. The attempt count
        /// and the time it last failed stay as they were, so the budget holding
        /// work back never grows the key's backoff toward the hour it caps at.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn deferred_release_leaves_job_attempts_unchanged() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("leases.db");
            let _creds = test_credentials();

            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    || 1_000,
                    |_i, _session| async {
                        Err::<(), NetError>(NetError::Http {
                            status: 500,
                            body: "upstream".to_string(),
                        })
                    }
                ),
                FfiStartOutcome::Started
            );
            drain_spawned();
            let failed = with_persistent_engine(|engine| {
                engine.job_attempt(&key()).expect("read").expect("a row")
            })
            .expect("engine");
            assert_eq!(failed.attempts, 1);

            let after_backoff = 1_000 + attempt_backoff_ms(0);
            for _ in 0..3 {
                assert_eq!(
                    spawn_once_at(
                        key(),
                        &GOVERNOR,
                        Intent::User,
                        move || after_backoff,
                        |_i, _session| async {
                            Err::<(), NetError>(NetError::Deferred {
                                until: chrono::Utc::now() + chrono::TimeDelta::minutes(10),
                            })
                        }
                    ),
                    FfiStartOutcome::Started,
                    "a deferral grew the backoff"
                );
                drain_spawned();
            }
            let row = with_persistent_engine(|engine| {
                engine.job_attempt(&key()).expect("read").expect("a row")
            })
            .expect("engine");
            assert_eq!(row.attempts, failed.attempts);
            assert_eq!(row.last_attempt_at, failed.last_attempt_at);
            assert_eq!(row.lease_gen, 0, "the deferral gave the lease back");
        }

        /// `ReleaseGuard` held the key against a panicking job before the move
        /// and has to keep holding it, or the resource could never be asked
        /// for again.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_job_that_panics_gives_the_lease_back() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("leases.db");
            let _creds = test_credentials();

            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    || 1_000,
                    |_i, _session| async {
                        panic!("the job blew up");
                    }
                ),
                FfiStartOutcome::Started
            );
            drain_spawned();

            let row = with_persistent_engine(|engine| engine.job_attempt(&key()).expect("read"))
                .expect("engine");
            let row = row.expect("a panicking job still records its attempt");
            assert_eq!(
                row.lease_gen, 0,
                "a panic left the key leased, so nothing can ask for it again"
            );
            assert_eq!(
                row.attempts, 1,
                "a panic is a failed attempt, and backs off"
            );
        }

        /// Work that lands is forgotten, so the next ask is admitted rather
        /// than waiting behind a row nobody needs.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn work_that_lands_leaves_the_key_free() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("leases.db");
            let _creds = test_credentials();

            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    || 1_000,
                    |_i, _session| async { Ok::<(), NetError>(()) }
                ),
                FfiStartOutcome::Started
            );
            drain_spawned();

            assert!(
                with_persistent_engine(|engine| engine.job_attempt(&key()).expect("read"))
                    .expect("engine")
                    .is_none()
            );
            assert_eq!(
                spawn_once_at(
                    key(),
                    &GOVERNOR,
                    Intent::User,
                    || 1_001,
                    |_i, _session| async { Ok::<(), NetError>(()) }
                ),
                FfiStartOutcome::Started
            );
        }

        /// The engine is where the lease lives, so a start before it opens is
        /// early rather than refused for a reason that will not lift.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_start_before_the_engine_opens_is_not_ready() {
            let _serial = serial_global_state();
            crate::persistence::clear_persistent_engine();
            let _creds = test_credentials();

            let outcome = spawn_once_at(
                key(),
                &GOVERNOR,
                Intent::User,
                || 1_000,
                |_i, _session| async { Ok::<(), NetError>(()) },
            );
            assert_eq!(outcome, FfiStartOutcome::NotReady);
            assert!(outcome.is_retryable());
        }

        /// Scenario: a refusal put the request budget in a cooldown, and a
        /// section opens whose time streams it would defer.
        ///
        /// Expected behaviour: a backfill start answers held with the time the
        /// cooldown ends, takes no lease and runs no job, so the key is free for
        /// the reconnect that asks again. A user start inside the Retry-After is
        /// held to the same time, and goes once that time has passed. With no
        /// cooldown a backfill start still starts.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_cooldown_holds_a_backfill_start_before_it_takes_the_lease() {
            let _serial = serial_global_state();
            let _tmp = init_global_engine("leases.db");
            let _creds = test_credentials();

            let now = chrono::Utc::now();
            let clock = now.timestamp_millis();
            let governor =
                Governor::new(1000, Box::new(NoopPolicy)).with_budget(Budget::new(0), None, || 0.0);
            let refused = RateBudget {
                retry_after_secs: Some(600),
                ..Default::default()
            };
            let AfterRefusal::Cooldown { until } =
                governor.note_refusal(&refused, None, b"", false, now)
            else {
                panic!("a long Retry-After sets a cooldown");
            };

            let ran = Arc::new(AtomicBool::new(false));
            let flag = Arc::clone(&ran);
            let held = spawn_once_at(
                key(),
                &governor,
                Intent::Backfill,
                move || clock,
                move |_i, _session| async move {
                    flag.store(true, Ordering::SeqCst);
                    Ok::<(), NetError>(())
                },
            );
            assert_eq!(held.outcome, FfiStartOutcome::Held);
            assert_eq!(held.retry_at_ms, Some(until.timestamp_millis() as f64));
            assert!(!ran.load(Ordering::SeqCst), "a held start ran its job");
            assert!(
                with_persistent_engine(|engine| engine.job_attempt(&key()).expect("read"))
                    .expect("engine")
                    .is_none_or(|row| row.lease_gen == 0),
                "a held start took the lease"
            );

            let tapped = spawn_once_at(
                key(),
                &governor,
                Intent::User,
                move || clock,
                |_i, _session| async { Ok::<(), NetError>(()) },
            );
            assert_eq!(tapped.outcome, FfiStartOutcome::Held);
            assert_eq!(tapped.retry_at_ms, Some(until.timestamp_millis() as f64));

            let first_ms_after = (until + chrono::Duration::milliseconds(1)).timestamp_millis();
            assert_eq!(
                spawn_once_at(
                    key(),
                    &governor,
                    Intent::User,
                    move || first_ms_after,
                    |_i, _session| async { Ok::<(), NetError>(()) },
                ),
                FfiStartOutcome::Started,
                "a tapped screen was held after the Retry-After had passed"
            );
            drain_spawned();

            let open =
                Governor::new(1000, Box::new(NoopPolicy)).with_budget(Budget::new(0), None, || 0.0);
            assert_eq!(
                spawn_once_at(
                    key(),
                    &open,
                    Intent::Backfill,
                    move || clock,
                    |_i, _session| async { Ok::<(), NetError>(()) },
                ),
                FfiStartOutcome::Started,
                "a start with no cooldown was held"
            );
            drain_spawned();
        }

        /// `timestreams` was the one unbounded key: `activity_ids.join(",")`
        /// wrote every id into a `TEXT PRIMARY KEY`. Two lists that differ
        /// still have to differ as keys.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn two_time_stream_lists_take_two_keys() {
            let one: Vec<String> = (0..500).map(|i| format!("a{i}")).collect();
            let mut other = one.clone();
            other.push("a500".to_string());

            let first = JobKey::over("timestreams", &one);
            let second = JobKey::over("timestreams", &other);

            assert_ne!(first.as_str(), second.as_str());
            assert!(
                first.as_str().len() < 80 && second.as_str().len() < 80,
                "the key is the count and a hash, not the list"
            );
        }
    }

    fn counting_start() -> (
        Arc<std::sync::atomic::AtomicU32>,
        impl FnOnce() + Send + 'static,
    ) {
        let started = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let seen = Arc::clone(&started);
        (started, move || {
            seen.fetch_add(1, Ordering::SeqCst);
        })
    }

    fn signed_in_service() -> SyncService {
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        svc
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn interrupting_an_idle_service_hands_back_nothing() {
        let svc = signed_in_service();
        assert_eq!(svc.interrupt(), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_full_sync_interrupted_and_finished_is_started_again() {
        let svc = signed_in_service();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        let interrupted = svc.interrupt().expect("a run was in flight");
        assert_eq!(interrupted.request, SyncRequest::Full { force: false });
        svc.finish(SyncState::Idle, None, false);
        let (started, start) = counting_start();
        svc.resume_after_clear(interrupted, start);
        assert_eq!(started.load(Ordering::SeqCst), 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_resume_asked_while_the_run_winds_down_waits_for_its_finish() {
        let svc = signed_in_service();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        let interrupted = svc.interrupt().expect("a run was in flight");
        let (started, start) = counting_start();
        svc.resume_after_clear(interrupted, start);
        assert_eq!(
            started.load(Ordering::SeqCst),
            0,
            "the cancelled run still holds the slot"
        );
        svc.finish(SyncState::Idle, None, false);
        assert_eq!(started.load(Ordering::SeqCst), 1);
        svc.finish(SyncState::Idle, None, false);
        assert_eq!(started.load(Ordering::SeqCst), 1, "dispatched exactly once");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_sync_resumes_with_the_same_window() {
        let svc = signed_in_service();
        let window = SyncRequest::Window {
            oldest: "2026-01-01".into(),
            newest: "2026-01-31".into(),
        };
        svc.claim_slot_for(window.clone()).expect("claim");
        let interrupted = svc.interrupt().expect("a run was in flight");
        assert_eq!(interrupted.request, window);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sign_out_or_another_athlete_between_interrupt_and_resume_starts_nothing() {
        for second_athlete in [None, Some("i2")] {
            let svc = signed_in_service();
            svc.claim_slot_for(SyncRequest::Full { force: false })
                .expect("claim");
            let interrupted = svc.interrupt().expect("a run was in flight");
            match second_athlete {
                None => svc.clear_credentials(),
                Some(id) => svc.set_credentials(AuthKind::ApiKey, "other".into(), id.into()),
            }
            svc.finish(SyncState::Idle, None, false);
            let (started, start) = counting_start();
            svc.resume_after_clear(interrupted, start);
            assert_eq!(started.load(Ordering::SeqCst), 0);
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sign_out_while_a_resume_waits_cancels_it() {
        let svc = signed_in_service();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        let interrupted = svc.interrupt().expect("a run was in flight");
        let (started, start) = counting_start();
        svc.resume_after_clear(interrupted, start);
        svc.clear_credentials();
        svc.finish(SyncState::Idle, None, false);
        assert_eq!(started.load(Ordering::SeqCst), 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_park_stops_the_run_that_was_mid_step() {
        let svc = signed_in_service();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        assert!(!svc.is_cancelled());

        svc.park_auth_expired_now();
        assert!(
            svc.is_cancelled(),
            "a run holding the dead credential must not take another step"
        );

        svc.release_auth_park();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("a new sign-in starts a run");
        assert!(!svc.is_cancelled(), "the next run starts uncancelled");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_auth_park_between_interrupt_and_resume_starts_nothing() {
        let svc = signed_in_service();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        let interrupted = svc.interrupt().expect("a run was in flight");
        svc.park_auth_expired_now();
        let (started, start) = counting_start();
        svc.resume_after_clear(interrupted.clone(), start);
        assert_eq!(started.load(Ordering::SeqCst), 0);

        let svc = signed_in_service();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        let (started, start) = counting_start();
        svc.resume_after_clear(interrupted, start);
        svc.park_auth_expired_now();
        assert_eq!(
            started.load(Ordering::SeqCst),
            0,
            "a park drops a waiting resume"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn try_begin_is_exclusive() {
        let svc = SyncService::new();
        assert!(svc.try_begin());
        assert_eq!(svc.snapshot().state, SyncState::Syncing);
        // Second begin while running is rejected.
        assert!(!svc.try_begin());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_try_start_names_held_and_parked_slots() {
        let svc = SyncService::new();
        // No credential: refusing is correct and will stay correct.
        assert_eq!(
            svc.try_start().err(),
            Some(FfiStartOutcome::NotConfigured),
            "a missing credential is not a busy slot"
        );
        assert!(!FfiStartOutcome::NotConfigured.is_retryable());
        // The failed attempt must not leave the slot claimed.
        assert_eq!(svc.snapshot().state, SyncState::Idle);

        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        let (_transport, athlete) = svc
            .try_start()
            .expect("a configured start is accepted")
            .into_parts();
        assert_eq!(athlete, "i1");

        // Now the slot is held, which is the opposite situation and used to
        // reach the caller as the same `false`.
        assert_eq!(
            svc.try_start().err(),
            Some(FfiStartOutcome::Busy),
            "a held slot is not a missing credential"
        );
        assert!(FfiStartOutcome::Busy.is_retryable());

        svc.park_auth_expired_now();
        assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
        assert_eq!(svc.try_start().err(), Some(FfiStartOutcome::NotConfigured));
        assert!(!FfiStartOutcome::NotConfigured.is_retryable());
    }

    #[test]
    fn a_start_with_no_credential_records_no_sync_error() {
        let svc = SyncService::new();
        assert_eq!(svc.try_start().err(), Some(FfiStartOutcome::NotConfigured));
        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        assert_eq!(s.last_error, None);
        assert_eq!(s.last_error_reason, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_park_landing_during_a_start_never_answers_busy() {
        // Nothing here ever holds the slot past its own start: with no
        // credential every begun start ends at once. So the only honest
        // answers are NotConfigured, from the park or the missing credential,
        // and a Busy can only be the park read apart from the claim.
        let svc = Arc::new(SyncService::new());
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let parker = {
            let (svc, stop) = (Arc::clone(&svc), Arc::clone(&stop));
            std::thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    svc.park_auth_expired_now();
                    svc.release_auth_park();
                }
            })
        };
        let busy = (0..200_000)
            .filter(|_| svc.try_start().err() == Some(FfiStartOutcome::Busy))
            .count();
        stop.store(true, Ordering::Relaxed);
        parker.join().expect("parker");
        assert_eq!(busy, 0, "a park is a missing credential, never a held slot");
    }

    /// Scenario: a session with no intervals.icu credential is not offered the
    /// account search, because the search is answered by the intervals.icu
    /// session alone.
    #[test]
    fn the_account_search_is_offered_only_under_an_intervals_credential() {
        let svc = SyncService::new();
        assert!(!svc.remote_search_offered());
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.remote_search_offered());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn build_session_requires_credentials() {
        let svc = SyncService::new();
        assert!(svc.build_session().is_err());
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        let (_t, athlete) = svc.build_session().unwrap().into_parts();
        assert_eq!(athlete, "i1");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn signed_in_transport_draws_on_the_process_governor() {
        for kind in [AuthKind::OAuth, AuthKind::ApiKey] {
            let svc = SyncService::new();
            svc.set_credentials(kind, "secret".into(), "i7".into());
            let (t, _) = svc.build_session().unwrap().into_parts();
            assert!(
                Arc::ptr_eq(t.governor(), &crate::governor::GOVERNOR),
                "a {kind:?} transport must spend the one process request budget",
            );
        }
    }

    /// Answer every endpoint the profile slice fetches with `status`.
    fn mock_profile_slice(server: &MockServer, status: u16) {
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(status)
                .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/wellness");
            then.status(status).json_body(json!([]));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/events");
            then.status(status).json_body(json!([]));
        });
        // The oldest-date step hits the same path with a different window, so
        // one mock covers both activity pulls.
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(status).json_body(json!([]));
        });
    }

    /// Expected behaviour: the status names the step in flight, not the one
    /// that just landed, and names none once the run is over. `completed` and
    /// `total` count steps, so this is the only field that can say what the
    /// sync is actually fetching.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_status_names_the_step_in_flight() {
        let svc = SyncService::new();
        svc.begin_steps(SYNC_STEPS);
        assert_eq!(svc.snapshot().step, None, "no step has begun");

        svc.begin_step(FfiSyncStep::Athlete);
        assert_eq!(svc.snapshot().step, Some(FfiSyncStep::Athlete));

        svc.complete_step();
        assert_eq!(
            svc.snapshot().step,
            Some(FfiSyncStep::Athlete),
            "a landed step stands until the next one begins"
        );

        svc.begin_step(FfiSyncStep::Activities);
        assert_eq!(svc.snapshot().step, Some(FfiSyncStep::Activities));

        svc.finish(SyncState::Idle, None, true);
        assert_eq!(svc.snapshot().step, None, "nothing is running");
    }

    /// Every request the mock server answered, in the order it answered them,
    /// for the tests that care where a step sits rather than what it wrote.
    ///
    /// A static rather than a captured handle: `httpmock`'s custom matcher is
    /// a bare `fn` pointer, so it closes over nothing. Every test that reads
    /// it holds `serial_global_state`, which is what keeps two of them out of
    /// each other's log.
    static REQUEST_ORDER: Mutex<Vec<(String, Option<FfiSyncStep>)>> = Mutex::new(Vec::new());

    /// The step beside the name is read from the process-wide service, which
    /// is the only one a bare `fn` matcher can reach. A test driving a local
    /// service records `None` there and reads the names alone.
    fn note_request(step: &str) {
        REQUEST_ORDER
            .lock_recover()
            .push((step.to_string(), SYNC_SERVICE.snapshot().step));
    }

    fn taken_requests() -> Vec<(String, Option<FfiSyncStep>)> {
        std::mem::take(&mut *REQUEST_ORDER.lock_recover())
    }

    fn taken_request_order() -> Vec<String> {
        taken_requests().into_iter().map(|(name, _)| name).collect()
    }

    /// Note an activities request under the window it asked for, since the
    /// census and both window pulls share the one path.
    fn note_activities(req: &HttpMockRequest) -> bool {
        let oldest = req
            .query_params()
            .into_iter()
            .find(|(k, _)| k == "oldest")
            .map(|(_, v)| v)
            .unwrap_or_default();
        // The census spans all history and the windows never do, so the
        // sentinel date is what tells the two apart.
        let limit = req
            .query_params()
            .into_iter()
            .find(|(k, _)| k == "limit")
            .map(|(_, v)| v)
            .unwrap_or_default();
        if oldest == "2000-01-01" {
            note_request("census");
        } else if limit.is_empty() {
            note_request(&format!("activities {oldest}"));
        } else {
            note_request(&format!("activities {oldest} limit {limit}"));
        }
        true
    }

    fn note_athlete(_: &HttpMockRequest) -> bool {
        note_request("athlete");
        true
    }

    fn note_wellness(_: &HttpMockRequest) -> bool {
        note_request("wellness");
        true
    }

    /// The profile slice again, with every endpoint noting itself as it is
    /// answered. `matches` runs after the path matcher, so a mock only ever
    /// notes a request that was going to it.
    fn mock_ordered_profile_slice(server: &MockServer) {
        mock_ordered_profile_slice_with_activities(server, json!([]));
    }

    fn mock_ordered_profile_slice_with_activities(
        server: &MockServer,
        activities: serde_json::Value,
    ) {
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1").is_true(note_athlete);
            then.status(200)
                .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
        });
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/wellness")
                .is_true(note_wellness);
            then.status(200).json_body(json!([]));
        });
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .is_true(note_activities);
            then.status(200).json_body(activities);
        });
        // The bulk body endpoint answers ids it does not know with an empty
        // list, never a 404.
        server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/athlete/i1/activities/.+")
                .query_param("intervals", "true");
            then.status(200).json_body(json!([]));
        });
    }

    /// Scenario: a first launch. The census owes one run of days, so the plan
    /// collapses to a single window covering the whole span, and the step that
    /// lifts the standby is a request for the entire library. Five minutes in,
    /// a test handset was still on curves at 6 of 8 with no card on screen.
    ///
    /// Expected behaviour: the newest few are asked for on their own first,
    /// with a count rather than a date boundary, so the feed has cards after
    /// one round trip. The span behind it runs unchanged.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_newest_few_are_asked_for_before_the_span_they_sit_in() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_first_use.db");
        let today = chrono::Local::now().date_naive();
        // One run of consecutive owed days, which collapses to one window: the
        // fresh-install shape, where the head window is the whole library.
        let days: Vec<String> = (0..20)
            .map(|i| (today - chrono::Duration::days(i)).to_string())
            .collect();
        let oldest = days.last().expect("days").clone();
        let census: Vec<crate::net::types::ActivityCensusEntry> = days
            .iter()
            .enumerate()
            .map(|(i, date)| crate::net::types::ActivityCensusEntry {
                id: format!("a{i}"),
                start_date_local: Some(format!("{date}T08:30:00")),
                created: Some(format!("{date}T08:00:00Z")),
                icu_sync_date: Some(format!("{date}T09:00:00Z")),
                has_latlng: false,
                has_series: false,
            })
            .collect();
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");

        let server = MockServer::start();
        mock_ordered_profile_slice(&server);
        taken_requests();

        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(SYNC_SERVICE.try_begin(), "nothing else holds the sync slot");
        crate::runtime::block_on(perform_sync(
            &SYNC_SERVICE,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        SYNC_SERVICE.clear_credentials();

        let names = taken_request_order();
        assert_eq!(
            names.get(2).map(String::as_str),
            Some("census"),
            "the census follows the profile and wellness: {names:?}"
        );
        assert_eq!(
            names.get(3),
            Some(&format!("activities {oldest} limit {FIRST_USE_ACTIVITIES}")),
            "the newest few come before any window: {names:?}"
        );
        assert_eq!(
            names.get(4),
            Some(&format!("activities {oldest}")),
            "and the span behind them is unchanged: {names:?}"
        );
    }

    fn assert_first_use_across_windows(label: &str, offsets: &[i64]) {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_first_use_rest_days.db");
        let today = chrono::Local::now().date_naive();
        let days: Vec<String> = offsets
            .iter()
            .map(|offset| (today - chrono::Duration::days(*offset)).to_string())
            .collect();
        let oldest = days.last().expect("days").clone();
        let census: Vec<crate::net::types::ActivityCensusEntry> = days
            .iter()
            .enumerate()
            .map(|(i, date)| crate::net::types::ActivityCensusEntry {
                id: format!("r{i}"),
                start_date_local: Some(format!("{date}T08:30:00")),
                created: Some(format!("{date}T08:00:00Z")),
                icu_sync_date: Some(format!("{date}T09:00:00Z")),
                has_latlng: true,
                has_series: true,
            })
            .collect();
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");

        let server = MockServer::start();
        let newest: Vec<_> = days
            .iter()
            .take(FIRST_USE_ACTIVITIES as usize)
            .enumerate()
            .map(|(i, day)| {
                json!({"id": format!("r{i}"), "type": "Ride", "name": "Loop",
                       "start_date_local": format!("{day}T08:30:00"), "distance": 9000.0})
            })
            .collect();
        let first = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", oldest.clone())
                .query_param("newest", today.to_string())
                .query_param("limit", FIRST_USE_ACTIVITIES.to_string())
                .is_true(note_activities);
            then.status(200).json_body(json!(newest));
        });
        server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/activity/r\d/streams\.json$");
            let lat: Vec<f64> = (0..40).map(|i| 46.0 + i as f64 * 0.0005).collect();
            let lng: Vec<f64> = (0..40).map(|i| 7.0 + i as f64 * 0.0005).collect();
            let time: Vec<usize> = (0..40).collect();
            then.status(200).json_body(json!([
                {"type": "latlng", "data": lat, "data2": lng},
                {"type": "time", "data": time},
            ]));
        });
        let bodies: Vec<_> = (0..FIRST_USE_ACTIVITIES)
            .map(|i| {
                json!({"id": format!("r{i}"), "icu_athlete_id": "i1",
                       "start_date_local": format!("{}T08:30:00", days[0]),
                       "type": "Ride", "icu_intervals": []})
            })
            .collect();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities/r0,r1,r2,r3,r4")
                .query_param("intervals", "true");
            then.status(200).json_body(json!(bodies));
        });
        mock_ordered_profile_slice(&server);
        taken_requests();

        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(SYNC_SERVICE.try_begin());
        crate::runtime::block_on(perform_sync(
            &SYNC_SERVICE,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        SYNC_SERVICE.clear_credentials();

        first.assert_calls(1);
        let names = taken_request_order();
        assert_eq!(
            names.get(3),
            Some(&format!("activities {oldest} limit {FIRST_USE_ACTIVITIES}")),
            "{label}: first-use request crosses rest days: {names:?}"
        );
        for i in 0..FIRST_USE_ACTIVITIES {
            let id = format!("r{i}");
            crate::persistence::with_persistent_engine(|engine| {
                assert!(
                    engine.get_activity_body(&id).is_some(),
                    "{label}: {id} detail"
                );
                assert!(
                    engine
                        .get_stream_body(&id, DETAIL_STREAM_TYPES_KEY)
                        .expect("streams")
                        .is_some(),
                    "{label}: {id} streams"
                );
                assert!(engine.get_gps_track(&id).is_some(), "{label}: {id} track");
                assert!(
                    engine.get_interval_body(&id).expect("intervals").is_some(),
                    "{label}: {id} intervals"
                );
            })
            .expect("engine");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn first_use_readies_five_across_rest_days_and_single_day_heads() {
        // (label, activity offsets in days back from today)
        let cases: [(&str, &[i64]); 2] = [
            (
                "first_use_readies_five_across_rest_days",
                &[0, 1, 3, 4, 6, 9],
            ),
            (
                "first_use_readies_five_with_a_single_day_head",
                &[0, 2, 3, 5, 7, 9],
            ),
        ];
        for (label, offsets) in cases {
            assert_first_use_across_windows(label, offsets);
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn first_use_readies_five_with_a_collapsed_head() {
        let offsets: Vec<i64> = (0..31).map(|i| i * 2).collect();
        assert_first_use_across_windows("first_use_readies_five_with_a_collapsed_head", &offsets);
    }

    /// The five's bodies come before the window behind them and survive its
    /// list rows when the run completes.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_first_launch_readies_the_five_before_any_bulk_request() {
        let _guard = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("sync_first_use_bodies.db");
        let today = chrono::Local::now().date_naive();
        let days: Vec<String> = (0..20)
            .map(|i| (today - chrono::Duration::days(i)).to_string())
            .collect();
        let oldest = days.last().expect("days").clone();
        let census: Vec<crate::net::types::ActivityCensusEntry> = days
            .iter()
            .enumerate()
            .map(|(i, date)| crate::net::types::ActivityCensusEntry {
                id: format!("r{i}"),
                start_date_local: Some(format!("{date}T08:30:00")),
                created: Some(format!("{date}T08:00:00Z")),
                icu_sync_date: Some(format!("{date}T09:00:00Z")),
                has_latlng: false,
                has_series: false,
            })
            .collect();
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");

        let server = MockServer::start();
        let summary: Vec<serde_json::Value> = days
            .iter()
            .enumerate()
            .map(|(i, date)| {
                json!({"id": format!("r{i}"), "type": "Ride", "name": "Loop",
                       "start_date_local": format!("{date}T08:30:00"),
                       "icu_sync_date": format!("{date}T09:00:00Z")})
            })
            .collect();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", "2000-01-01")
                .query_param_exists("fields")
                .is_true(note_activities);
            then.status(200).json_body(json!(summary));
        });
        let landed: Vec<serde_json::Value> = (0..5)
            .map(|i| {
                json!({"id": format!("r{i}"), "type": "Ride", "name": "Loop",
                       "start_date_local": format!("{}T08:30:00", days[i]),
                       "distance": 9000.0})
            })
            .collect();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("limit", FIRST_USE_ACTIVITIES.to_string())
                .is_true(note_activities);
            then.status(200).json_body(json!(landed.clone()));
        });
        server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/activity/r\d/")
                .is_true(note_activity_body);
            then.status(200).json_body(json!([]));
        });
        server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/activity/r\d$")
                .is_true(note_activity_body);
            then.status(200).json_body(json!({
                "id": "r0",
                "icu_athlete_id": "i1",
                "start_date_local": format!("{}T08:30:00", days[0]),
            }));
        });
        let bodies: Vec<serde_json::Value> = (0..5)
            .map(|i| {
                json!({"id": format!("r{i}"), "icu_athlete_id": "i1",
                       "start_date_local": format!("{}T08:30:00", days[i]),
                       "icu_intervals": []})
            })
            .collect();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities/r0,r1,r2,r3,r4")
                .query_param("intervals", "true")
                .is_true(note_activity_body);
            then.status(200).json_body(json!(bodies));
        });
        mock_ordered_profile_slice_with_activities(&server, json!(landed));
        taken_requests();

        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(SYNC_SERVICE.try_begin());
        crate::runtime::block_on(perform_sync(
            &SYNC_SERVICE,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        SYNC_SERVICE.clear_credentials();

        let names = taken_request_order();
        let first_bulk = names
            .iter()
            .position(|n| *n == format!("activities {oldest}"))
            .expect("the window behind the first five still runs");
        let bodies: Vec<usize> = names
            .iter()
            .enumerate()
            .filter(|(_, n)| n.as_str() == "activity-body")
            .map(|(i, _)| i)
            .collect();
        let early_bodies: Vec<_> = bodies.iter().filter(|i| **i < first_bulk).collect();
        assert_eq!(
            early_bodies.len(),
            6,
            "one bulk request for the details and intervals, and the streams of each of five: {names:?}"
        );
        assert!(
            early_bodies.iter().all(|i| **i > 3),
            "after the newest rows, before the bulk window: {names:?}"
        );
        for id in ["r0", "r1", "r2", "r3", "r4"] {
            assert!(
                crate::persistence::with_persistent_engine(|engine| engine.get_interval_body(id))
                    .expect("engine")
                    .expect("read")
                    .is_some(),
                "{id} opens with its laps"
            );
            let raw =
                crate::persistence::with_persistent_engine(|engine| engine.get_activity_body(id))
                    .expect("engine")
                    .expect("detail body");
            assert!(raw.contains("icu_athlete_id"), "{id} opens with its detail");
        }
    }

    fn note_activity_body(_: &HttpMockRequest) -> bool {
        note_request("activity-body");
        true
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_census_write_failure_falls_back_to_fixed_window_in_perform_sync() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("census-write-failure.db");
        let today = chrono::Local::now().date_naive();
        let old = (today - chrono::Duration::days(20)).to_string();
        let new = (today - chrono::Duration::days(1)).to_string();
        let oldest = (today - chrono::Duration::days(ACTIVITY_DAYS)).to_string();
        crate::persistence::with_persistent_engine(|engine| {
            engine.record_activity_census(
                "i1",
                &[crate::net::types::ActivityCensusEntry {
                    id: "old".into(),
                    start_date_local: Some(format!("{old}T08:00:00")),
                    created: None,
                    icu_sync_date: Some("v1".into()),
                    has_latlng: false,
                    has_series: false,
                }],
            ).expect("census");
            engine
                .store_synced_activity_bodies(
                    "i1",
                    &[("old".into(), 0, "{}".into())],
                    &["old".into()],
                    vec![crate::ActivityMetrics {
                        activity_id: "old".into(),
                        ..Default::default()
                    }],
                )
                .unwrap();
            engine.db.execute_batch("CREATE TRIGGER reject_new_census BEFORE INSERT ON activity_census WHEN NEW.intervals_id = 'new' BEGIN SELECT RAISE(ABORT, 'census full'); END;").unwrap();
        })
        .unwrap();

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", "2000-01-01");
            then.status(200).json_body(json!([
                {"id": "old", "type": "Ride", "start_date_local": format!("{old}T08:00:00"), "icu_sync_date": "v1"},
                {"id": "new", "type": "Ride", "start_date_local": format!("{new}T08:00:00"), "icu_sync_date": "v1"}
            ]));
        });
        let whole = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", oldest.clone())
                .query_param("newest", today.to_string());
            then.status(200).json_body(json!([
                {"id": "new", "type": "Ride", "name": "New ride", "start_date_local": format!("{new}T08:00:00")}
            ]));
        });
        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(SYNC_SERVICE.try_begin());
        crate::runtime::block_on(perform_sync(
            &SYNC_SERVICE,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        SYNC_SERVICE.clear_credentials();

        whole.assert_calls(2);
        crate::persistence::with_persistent_engine(|engine| {
            assert!(engine.get_activity_body("new").is_some());
        })
        .unwrap();
    }

    /// The census and the two refetch windows of `upgraded_library`, ahead of
    /// the profile slice. The census agrees with what is stored, so any window
    /// asked for is the refetch.
    fn mock_field_refetch(server: &MockServer, recent: &str, old: &str, old_fails: bool) {
        let census: Vec<_> = [("recent", recent), ("old", old)]
            .into_iter()
            .map(|(id, day)| {
                json!({"id": id, "start_date_local": format!("{day}T08:00:00"), "icu_sync_date": "v1"})
            })
            .collect();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", "2000-01-01");
            then.status(200).json_body(json!(census));
        });
        if old_fails {
            server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/activities")
                    .query_param("oldest", old.to_string());
                then.status(500);
            });
        }
        let pages: Vec<_> = [("recent", recent), ("old", old)]
            .into_iter()
            .map(|(id, day)| {
                json!({"id": id, "type": "Ride", "name": "Refetched",
                       "start_date_local": format!("{day}T08:00:00"), "decoupling": 4.2})
            })
            .collect();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .is_true(super::sync_window_tests::asks_for_decoupling);
            then.status(200).json_body(json!(pages));
        });
        mock_ordered_profile_slice(server);
    }

    fn run_sync(server: &MockServer) {
        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(SYNC_SERVICE.try_begin());
        crate::runtime::block_on(perform_sync(
            &SYNC_SERVICE,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        SYNC_SERVICE.clear_credentials();
    }

    fn stored_decoupling(id: &str) -> Option<f64> {
        crate::persistence::with_persistent_engine(|engine| {
            let body = engine.get_activity_body(id).expect("stored");
            serde_json::from_str::<serde_json::Value>(&body).unwrap()["decoupling"].as_f64()
        })
        .unwrap()
    }

    fn field_stamp() -> Option<String> {
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .get_setting(crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS)
                .unwrap()
        })
        .unwrap()
    }

    /// Scenario: `decoupling` joined the list request, and an athlete upgrading
    /// with a library the census agrees with owed no window, so the Fitness card
    /// stayed empty for every ride they had not opened.
    ///
    /// Expected behaviour: the launch sync refetches every stored activity,
    /// records the field set, and the sync after asks for no window again.
    #[test]
    fn an_upgraded_library_gains_a_new_field_in_one_sync() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("fields-upgrade.db");
        let today = chrono::Local::now().date_naive();
        let recent = (today - chrono::Duration::days(3)).to_string();
        let old = (today - chrono::Duration::days(365)).to_string();
        super::sync_window_tests::upgraded_library(&recent, &old);
        let server = MockServer::start();
        mock_field_refetch(&server, &recent, &old, false);
        taken_requests();

        run_sync(&server);

        assert_eq!(stored_decoupling("recent"), Some(4.2));
        assert_eq!(stored_decoupling("old"), Some(4.2));
        assert_eq!(
            field_stamp(),
            Some(crate::net::intervals::wire::stored_activity_fields())
        );
        // The refetch did not move the census marks, so nothing reads as an
        // upstream change and nothing is owed.
        crate::persistence::with_persistent_engine(|engine| {
            assert_eq!(
                engine.owed_dates_in_window("i1", &old, &today.to_string()),
                Some(vec![])
            );
        })
        .unwrap();

        taken_requests();
        run_sync(&server);
        let windows: Vec<_> = taken_request_order()
            .into_iter()
            .filter(|name| name.starts_with("activities"))
            .collect();
        assert!(
            windows.is_empty(),
            "nothing is refetched twice: {windows:?}"
        );
    }

    /// Scenario: the refetch of the year-old window fails.
    ///
    /// Expected behaviour: the field set is not recorded, so the next sync asks
    /// again rather than leaving that body on the old set for good.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refetch_that_did_not_land_is_not_recorded() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("fields-refetch-fails.db");
        let today = chrono::Local::now().date_naive();
        let recent = (today - chrono::Duration::days(3)).to_string();
        let old = (today - chrono::Duration::days(365)).to_string();
        super::sync_window_tests::upgraded_library(&recent, &old);
        let server = MockServer::start();
        mock_field_refetch(&server, &recent, &old, true);

        run_sync(&server);

        assert_eq!(stored_decoupling("recent"), Some(4.2));
        assert_eq!(stored_decoupling("old"), None);
        assert_eq!(field_stamp(), None);
        let plan = crate::runtime::block_on(owed_activity_windows("i1", true));
        assert!(
            plan.windows
                .iter()
                .any(|w| w.range == (old.clone(), old.clone()))
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_no_store_sync_resumes_durable_detection_debt() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::seeded_global_engine();
        crate::test_globals::clear_detection_handle();
        // Decided rather than owed: the sync holds a credential, and detection
        // holds out any track whose elevation the download still owes.
        crate::persistence::with_persistent_engine(|e| {
            let decided: Vec<(String, u8)> = e
                .get_activity_ids()
                .into_iter()
                .map(|id| (id, crate::persistence::ELEVATION_STATE_UNAVAILABLE))
                .collect();
            e.record_elevation_state(&decided).expect("elevation state");
        })
        .expect("engine");
        let before = crate::persistence::with_persistent_engine(|e| e.get_activity_ids().len())
            .expect("engine");
        assert!(
            crate::persistence::with_persistent_engine(|e| e.detection_owed()).expect("engine")
        );

        let server = MockServer::start();
        mock_ordered_profile_slice(&server);
        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(SYNC_SERVICE.try_begin());
        crate::runtime::block_on(perform_sync(
            &SYNC_SERVICE,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        SYNC_SERVICE.clear_credentials();

        assert_eq!(
            crate::persistence::with_persistent_engine(|e| e.get_activity_ids().len())
                .expect("engine"),
            before,
            "the sync did not store an activity"
        );
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
        while crate::objects::detection::DetectionManager::new().last_outcome() != "complete"
            && std::time::Instant::now() < deadline
        {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(
            crate::objects::detection::DetectionManager::new().last_outcome(),
            "complete",
            "the Rust sync end must ask for owed detection without new stores"
        );
        crate::test_globals::drain_detection();
    }

    /// Scenario: an ordinary launch with one new ride. The owed plan is a
    /// single day, so a count-limited request would fetch the same rows the
    /// window is about to fetch.
    ///
    /// Expected behaviour: the first-use step asks for nothing, and the window
    /// runs as it always did.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_single_owed_day_costs_no_extra_request() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_first_use_warm.db");
        let today = chrono::Local::now().date_naive();
        let day = today.to_string();
        let census = vec![crate::net::types::ActivityCensusEntry {
            id: "a0".to_string(),
            start_date_local: Some(format!("{day}T08:30:00")),
            created: Some(format!("{day}T08:00:00Z")),
            icu_sync_date: Some(format!("{day}T09:00:00Z")),
            has_latlng: false,
            has_series: false,
        }];
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");

        let server = MockServer::start();
        mock_ordered_profile_slice(&server);
        taken_requests();

        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(SYNC_SERVICE.try_begin(), "nothing else holds the sync slot");
        crate::runtime::block_on(perform_sync(
            &SYNC_SERVICE,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        SYNC_SERVICE.clear_credentials();

        let names = taken_request_order();
        assert!(
            !names.iter().any(|name| name.contains("limit")),
            "no count-limited request for a one-day window: {names:?}"
        );
    }

    /// Scenario: a first launch. The feed's summary card draws the athlete's
    /// name, fitness and FTP from the profile, sport settings and wellness,
    /// and it stayed on its placeholders for the minutes the activity windows
    /// took because those three were fetched behind them.
    ///
    /// Expected behaviour: the profile and wellness go first, each one small
    /// request, then the census, the newest owed window and the rest of
    /// the library. The census stays ahead of the windows because it is what
    /// says which days are owed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_profile_slice_is_asked_for_before_any_activity() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_order.db");
        let today = chrono::Local::now().date_naive();
        let newest = today.to_string();
        let older = (today - chrono::Duration::days(10)).to_string();
        // Two owed days with a gap between them, so the plan has a head and a
        // remainder for the steps to straddle.
        let census: Vec<crate::net::types::ActivityCensusEntry> = [&newest, &older]
            .iter()
            .enumerate()
            .map(|(i, date)| crate::net::types::ActivityCensusEntry {
                id: format!("a{i}"),
                start_date_local: Some(format!("{date}T08:30:00")),
                created: Some(format!("{date}T08:00:00Z")),
                icu_sync_date: Some(format!("{date}T09:00:00Z")),
                has_latlng: false,
                has_series: false,
            })
            .collect();
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");

        let server = MockServer::start();
        mock_ordered_profile_slice(&server);
        taken_request_order();

        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));

        assert_eq!(
            taken_request_order(),
            vec![
                "athlete".to_string(),
                "wellness".to_string(),
                "census".to_string(),
                format!("activities {older} limit {FIRST_USE_ACTIVITIES}"),
                format!("activities {newest}"),
                format!("activities {older}"),
            ]
        );
    }

    /// Scenario: a first launch sits on the standby while the sync walks its
    /// endpoints, which is the run F20 was taken from and the run whose line
    /// said "0 of 7 activities".
    ///
    /// Expected behaviour: the status names the endpoint being fetched, at the
    /// moment it is being fetched. The step is read inside the mock's matcher,
    /// so this is the label an athlete would have been shown rather than a
    /// sample taken somewhere near it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_running_sync_names_the_step_it_is_fetching() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_step_order.db");
        let today = chrono::Local::now().date_naive();
        let newest = today.to_string();
        let older = (today - chrono::Duration::days(10)).to_string();
        // Two owed days with a gap between them, so the plan has a head and a
        // remainder and the two activity steps are told apart.
        let census: Vec<crate::net::types::ActivityCensusEntry> = [&newest, &older]
            .iter()
            .enumerate()
            .map(|(i, date)| crate::net::types::ActivityCensusEntry {
                id: format!("a{i}"),
                start_date_local: Some(format!("{date}T08:30:00")),
                created: Some(format!("{date}T08:00:00Z")),
                icu_sync_date: Some(format!("{date}T09:00:00Z")),
                has_latlng: false,
                has_series: false,
            })
            .collect();
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");

        let server = MockServer::start();
        mock_ordered_profile_slice(&server);
        taken_requests();

        // The process-wide service, because the matcher that reads the step is
        // a bare `fn` and can reach no other one.
        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(SYNC_SERVICE.try_begin(), "nothing else holds the sync slot");
        crate::runtime::block_on(perform_sync(
            &SYNC_SERVICE,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));

        assert_eq!(
            taken_requests(),
            vec![
                ("athlete".to_string(), Some(FfiSyncStep::Athlete)),
                ("wellness".to_string(), Some(FfiSyncStep::Wellness)),
                ("census".to_string(), Some(FfiSyncStep::Census)),
                (
                    format!("activities {older} limit {FIRST_USE_ACTIVITIES}"),
                    Some(FfiSyncStep::FirstActivities)
                ),
                (
                    format!("activities {newest}"),
                    Some(FfiSyncStep::Activities)
                ),
                (
                    format!("activities {older}"),
                    Some(FfiSyncStep::RemainingActivities)
                ),
            ]
        );
        assert_eq!(
            SYNC_SERVICE.snapshot().step,
            None,
            "the settled run names no step"
        );
        SYNC_SERVICE.clear_credentials();
    }

    /// Scenario: a first launch. Every reader of the `activities` channel was
    /// woken by the settle alone, which on a slow connection is the profile
    /// slice, the rest of the library, the curves and every owed interval body
    /// after the head window's rows are already in SQLite. So the feed held
    /// its standby and the preview fetch had not started.
    ///
    /// Expected behaviour: each activity step announces the rows it stored, so
    /// the head's cards and their previews start on that rather than on the
    /// settle. A step that stored nothing announces nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn each_activity_step_announces_its_rows_before_the_sync_settles() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_announce.db");
        let today = chrono::Local::now().date_naive();
        let newest = today.to_string();
        let older = (today - chrono::Duration::days(10)).to_string();
        let census: Vec<crate::net::types::ActivityCensusEntry> = [&newest, &older]
            .iter()
            .enumerate()
            .map(|(i, date)| crate::net::types::ActivityCensusEntry {
                id: format!("a{i}"),
                start_date_local: Some(format!("{date}T08:30:00")),
                created: Some(format!("{date}T08:00:00Z")),
                icu_sync_date: Some(format!("{date}T09:00:00Z")),
                has_latlng: false,
                has_series: false,
            })
            .collect();
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");

        let server = MockServer::start();
        // Before the profile slice, because the first mock a request matches
        // is the one that answers it and that slice holds a catch-all for the
        // activities path. Only the head day carries an activity: the
        // remainder window falls through to the empty page, so it stores
        // nothing and owes no announcement.
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", newest.clone())
                .query_param("newest", newest.clone());
            then.status(200).json_body(json!([
                {"id": "a0", "type": "Ride", "name": "Loop",
                 "start_date_local": format!("{newest}T08:30:00"), "distance": 9000.0}
            ]));
        });
        mock_profile_slice(&server, 200);

        let recorder = crate::objects::observer::recorder::Recorder::new();
        crate::objects::observer::set_observer(Some(recorder.clone()));

        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        crate::objects::observer::flush();
        crate::objects::observer::set_observer(None);

        let events = recorder.events();
        let stored = events.iter().position(|e| e == "activities_stored");
        let settled = events.iter().position(|e| e == "sync_settled");
        assert!(
            matches!((stored, settled), (Some(s), Some(t)) if s < t),
            "the head's rows land long before the settle, the events were: {events:?}"
        );
        assert_eq!(
            events.iter().filter(|e| *e == "activities_stored").count(),
            1,
            "the empty remainder window announces nothing: {events:?}"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn step_items_are_reported_for_the_running_step_and_cleared_between_steps() {
        let svc = SyncService::new();
        svc.begin_steps(3);
        svc.begin_step(FfiSyncStep::IntervalBodies);
        let s = svc.snapshot();
        assert_eq!((s.step_items_done, s.step_items_total), (0, 0));

        svc.set_step_items(4, 250);
        let s = svc.snapshot();
        assert_eq!((s.step_items_done, s.step_items_total), (4, 250));

        svc.complete_step();
        svc.begin_step(FfiSyncStep::RecordActivities);
        let s = svc.snapshot();
        assert_eq!(
            (s.step_items_done, s.step_items_total),
            (0, 0),
            "the next step does not inherit the last one's count"
        );

        svc.set_step_items(1, 2);
        svc.finish(SyncState::Idle, None, true);
        let s = svc.snapshot();
        assert_eq!((s.step_items_done, s.step_items_total), (0, 0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn successful_sync_returns_to_idle_completed() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        crate::persistence::with_persistent_engine(|e| {
            crate::persistence::library_sources::add(
                &e.db,
                crate::persistence::library_sources::FfiSourceKind::Intervals,
                None,
                Some("i1"),
                1,
            )
        })
        .unwrap()
        .unwrap();
        mock_profile_slice(&server, 200);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        assert_eq!(s.total, SYNC_STEPS);
        assert_eq!(s.completed, SYNC_STEPS);
        assert_eq!(s.in_flight, 0);
        assert!(s.last_error.is_none());
        let row = crate::persistence::with_persistent_engine(|e| {
            crate::persistence::library_sources::get(
                &e.db,
                crate::persistence::library_sources::FfiSourceKind::Intervals,
            )
        })
        .unwrap()
        .unwrap()
        .unwrap();
        assert!(row.last_success_at.is_some());
        assert_eq!(row.last_error, None);
    }

    /// Scenario: the profile write fails, the shape a busy connection or a
    /// constraint takes, here a table that is not there.
    ///
    /// Expected behaviour: the step fails with a storage reason. It used to
    /// count as complete, so the run reported success and every reader kept
    /// the previous athlete's profile, FTP and zones with nothing to say so.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_profile_write_fails_its_step() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute_batch("DROP TABLE athlete_profile")
                .expect("drop");
        })
        .expect("engine");
        let server = MockServer::start();
        mock_profile_slice(&server, 200);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        let s = svc.snapshot();
        assert_eq!(
            s.completed,
            SYNC_STEPS - 1,
            "the failed step is not counted"
        );
        assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::Storage));
        assert!(
            s.last_error
                .as_deref()
                .is_some_and(|e| e.contains("athlete profile store failed")),
            "the reason names the write: {:?}",
            s.last_error
        );
        assert!(
            s.last_error
                .as_deref()
                .is_some_and(|e| e.starts_with("Athlete: ")),
            "the failure names the step that ran: {:?}",
            s.last_error
        );
    }

    /// Scenario: the device is out of space when the profile lands. The
    /// write connection may grow the file by no further page, and the body
    /// needs several, so SQLite refuses it with SQLITE_FULL.
    ///
    /// Expected behaviour: the run reports a full device, which the banner
    /// names with a way to free space, rather than a file that could not be
    /// read.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_profile_write_on_a_full_disk_reports_storage_full() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        // Ahead of the slice's own profile mock, so this body is the one served.
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200).json_body(
                json!({"id": "i1", "name": "x".repeat(256 * 1024), "sportSettings": []}),
            );
        });
        mock_profile_slice(&server, 200);
        crate::persistence::with_persistent_engine(|engine| {
            let pages: i64 = engine
                .db
                .query_row("PRAGMA page_count", [], |row| row.get(0))
                .expect("page count");
            engine
                .db
                .query_row(&format!("PRAGMA max_page_count = {pages}"), [], |_| Ok(()))
                .expect("cap the file");
        })
        .expect("engine");
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .query_row("PRAGMA max_page_count = 4294967294", [], |_| Ok(()))
                .expect("uncap the file");
        })
        .expect("engine");
        let s = svc.snapshot();
        assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::StorageFull));
        assert!(
            s.last_error
                .as_deref()
                .is_some_and(|e| e.contains("athlete profile store failed")),
            "the message still names the write: {:?}",
            s.last_error
        );
    }

    /// Scenario: the library read fails under a sweep that derives its work
    /// from SQLite. Both sweeps read `activity_metrics`: the curves for the
    /// sports they cover, the intervals for the activities still owed a body.
    ///
    /// Expected behaviour: each reports a storage failure naming its own read.
    /// An empty list used to mean both "nothing to fetch" and "the read
    /// failed", so a sweep fetched nothing and the run still reported success.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_library_read_fails_the_sweep_that_needed_it() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute_batch("DROP TABLE activity_metrics")
                .expect("drop");
        })
        .expect("engine");
        let server = MockServer::start();
        mock_profile_slice(&server, 200);
        let transport = transport_to(server.base_url());

        let curves = crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| false,
        ));
        assert!(
            matches!(&curves, Err(e) if e.to_string().contains("curve plan read failed")),
            "the reason names the read: {curves:?}"
        );
        assert_eq!(
            curves
                .as_ref()
                .err()
                .map(SyncFailure::from)
                .map(|f| f.reason),
            Some(FfiSyncErrorReason::Storage)
        );

        let intervals = crate::runtime::block_on(sync_interval_bodies(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| false,
            &|_, _| {},
        ));
        assert!(
            matches!(&intervals, Err(e) if e.to_string().contains("interval queue read failed")),
            "the reason names the read: {intervals:?}"
        );
        assert_eq!(
            intervals
                .as_ref()
                .err()
                .map(SyncFailure::from)
                .map(|f| f.reason),
            Some(FfiSyncErrorReason::Storage)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn unauthorized_sync_moves_to_auth_expired() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        mock_profile_slice(&server, 401);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::AuthExpired);
        assert_eq!(s.completed, 0);
        assert_eq!(s.last_error.as_deref(), Some("unauthorized"));
    }

    /// Scenario: another path confirms the credential rejected while a run
    /// is between steps.
    ///
    /// Expected behaviour: the run sends nothing further, because the park
    /// says the credential is dead.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_parked_service_sends_no_further_step() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        let profile = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200)
                .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
        });
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        svc.park_auth_expired_now();
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        assert_eq!(profile.calls(), 0, "a parked run asked the server again");
        assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
    }

    /// Scenario: intervals.icu refuses the run's first request, and the
    /// transport's own retries on it run out.
    ///
    /// Expected behaviour: the refusal speaks for every step after it, so the
    /// run ends there, sends nothing further, the interval sweep included,
    /// and its status says when the work resumes.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_step_ends_the_run_and_sends_nothing_further() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_activity_metrics(vec![crate::types::ActivityMetrics {
                    activity_id: "a1".into(),
                    name: "a1".into(),
                    date: 1_700_000_000,
                    distance: 1000.0,
                    moving_time: 600,
                    elapsed_time: 600,
                    elevation_gain: 0.0,
                    avg_hr: None,
                    avg_power: None,
                    sport_type: "Ride".into(),
                    training_load: None,
                    ftp: None,
                    power_zone_times: None,
                    hr_zone_times: None,
                }])
                .expect("store metrics");
        })
        .expect("engine");
        let server = MockServer::start();
        let athlete = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(429).header("retry-after", "600");
        });
        let anything_else = server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!([]));
        });
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        let before = chrono::Utc::now();
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));

        // The profile is asked on the interactive lane, whose request budget
        // has no room to wait out the refusal, so it is sent once.
        athlete.assert_calls(1);
        assert_eq!(
            anything_else.calls(),
            0,
            "the run went on to later steps after a refusal"
        );
        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::RateLimited));
        let retry_at = s
            .retry_at_ms
            .expect("the status says when the work resumes");
        assert!(retry_at >= before.timestamp_millis() as f64, "{retry_at}");
    }

    /// Expected behaviour: a run whose first request the budget defers ends
    /// there, its status carrying the deferral's own time.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_deferred_step_ends_the_run_at_the_deferral() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        let athlete = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(429).header("retry-after", "600");
        });
        let anything_else = server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!([]));
        });
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            crate::governor::Budget::new(0),
            None,
            || 0.0,
        ));
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), gov.clone())
                .expect("transport");
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport,
            "i1".into(),
            false,
        ));

        athlete.assert_calls(1);
        anything_else.assert_calls(0);
        let until = gov
            .cooldown_until(chrono::Utc::now())
            .expect("the refusal set a cooldown");
        let s = svc.snapshot_at(&gov, chrono::Utc::now());
        assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::RateLimited));
        assert_eq!(s.retry_at_ms, Some(until.timestamp_millis() as f64));
    }

    /// Scenario: a cooldown is stored by another process, or set by a start
    /// that sent nothing, and no run of this service ever ended on a refusal.
    ///
    /// Expected behaviour: the status carries the cooldown's end, and carries
    /// nothing once it has lapsed or when only a retry time already past is
    /// left on the service.
    #[test]
    fn the_status_reads_the_cooldown_from_the_governor_not_from_a_run() {
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            crate::governor::Budget::new(0),
            None,
            || 0.0,
        );
        let now = chrono::Utc::now();
        let svc = SyncService::new();
        assert_eq!(svc.snapshot_at(&gov, now).retry_at_ms, None);

        let refused = crate::governor::RateBudget {
            retry_after_secs: Some(600),
            ..Default::default()
        };
        let crate::governor::AfterRefusal::Cooldown { until } =
            gov.note_refusal(&refused, None, b"", false, now)
        else {
            panic!("a long Retry-After sets a cooldown");
        };
        assert_eq!(
            svc.snapshot_at(&gov, now).retry_at_ms,
            Some(until.timestamp_millis() as f64),
            "no run ended on the refusal"
        );
        assert_eq!(svc.snapshot_at(&gov, until).retry_at_ms, None, "lapsed");

        let past = now - chrono::TimeDelta::minutes(5);
        svc.inner.lock().unwrap().retry_at = Some(past);
        assert_eq!(svc.snapshot_at(&gov, until).retry_at_ms, None, "past");
        let ahead = until + chrono::TimeDelta::minutes(1);
        svc.inner.lock().unwrap().retry_at = Some(ahead);
        assert_eq!(
            svc.snapshot_at(&gov, until).retry_at_ms,
            Some(ahead.timestamp_millis() as f64),
            "the short retry still ahead"
        );
    }

    /// Scenario: the install's own sync allowance is spent when a run starts,
    /// and intervals.icu has refused nothing.
    ///
    /// Expected behaviour: the run stops without sending and says nothing
    /// about intervals.icu pausing it, and a restart is held until the
    /// allowance frees rather than starting into the same deferral.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_deferral_by_the_install_allowance_ends_the_run_quietly_and_holds_the_restart() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        let athlete = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200)
                .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
        });
        let one = crate::governor::Allowance {
            per_fifteen_minutes: Some(1),
            per_day: None,
        };
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            crate::governor::Budget::with_allowances(crate::governor::BACKFILL_ALLOWANCE, one, 0),
            None,
            || 0.0,
        ));
        assert_eq!(
            gov.admit(crate::governor::Intent::Sync, chrono::Utc::now()),
            crate::governor::Admission::Admitted
        );
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), gov.clone())
                .expect("transport");
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport,
            "i1".into(),
            true,
        ));

        athlete.assert_calls(0);
        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        assert_eq!(s.last_error_reason, None, "{:?}", s.last_error);
        assert_eq!(s.last_error, None);
        assert_eq!(s.retry_at_ms, None, "the run read as a pause");

        let now = chrono::Utc::now();
        let until = gov
            .deferred_until(crate::governor::Intent::Sync, now)
            .expect("the allowance is still spent");
        let held = sync_hold(&gov, svc.deferred_until(), false, now, false)
            .expect("a restart inside the deferral is held");
        assert_eq!(held.outcome, FfiStartOutcome::Held);
        assert_eq!(held.retry_at_ms, Some(until.timestamp_millis() as f64));
    }

    /// Scenario: the last run stopped on the backfill's share while the sync's
    /// own small requests still have room.
    ///
    /// Expected behaviour: a foreground or a wake-up before the share frees is
    /// held, so it does not spend the sync's requests to reach the same
    /// deferral. A pull to refresh still goes, since the newest activities are
    /// the sync's own requests, and once the share frees nothing holds.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_restart_inside_the_last_runs_deferral_is_held_but_a_pull_goes() {
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            crate::governor::Budget::new(0),
            None,
            || 0.0,
        );
        let now = chrono::Utc::now();
        let until = now + chrono::TimeDelta::minutes(10);

        let held = sync_hold(&gov, Some(until), false, now, false).expect("the restart is held");
        assert_eq!(held.outcome, FfiStartOutcome::Held);
        assert_eq!(held.retry_at_ms, Some(until.timestamp_millis() as f64));
        assert_eq!(
            sync_hold(&gov, Some(until), true, now, false),
            None,
            "a pull was held"
        );
        assert_eq!(sync_hold(&gov, Some(until), false, until, false), None);
    }

    /// Scenario: the app comes to the foreground while a refusal's cooldown
    /// holds, and every foreground asks for a sync.
    ///
    /// Expected behaviour: the start answers held with the time the cooldown
    /// ends and sends nothing, so the one probe a user request may spend in
    /// the cooldown is still there for a tapped screen.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sync_inside_a_cooldown_is_held_and_spends_no_probe() {
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            crate::governor::Budget::new(0),
            None,
            || 1.0,
        );
        let now = chrono::Utc::now();
        assert_eq!(
            sync_hold(&gov, None, false, now, false),
            None,
            "nothing holds a fresh budget"
        );

        let refused = crate::governor::RateBudget {
            retry_after_secs: Some(600),
            ..Default::default()
        };
        let crate::governor::AfterRefusal::Cooldown { until } = gov.note_refusal(
            &refused,
            None,
            b"",
            false,
            now - chrono::TimeDelta::seconds(601),
        ) else {
            panic!("a long Retry-After sets a cooldown");
        };

        let held = sync_hold(&gov, None, true, now, false).expect("a cooldown holds the sync");
        assert_eq!(held.outcome, FfiStartOutcome::Held);
        assert_eq!(held.retry_at_ms, Some(until.timestamp_millis() as f64));
        assert_eq!(
            gov.admit(crate::governor::Intent::User, now),
            crate::governor::Admission::Probe,
            "the held sync spent the cooldown's probe"
        );
    }

    /// Scenario: the sync step is refused but the credential still works.
    ///
    /// Expected behaviour: one 401 is not evidence, so the confirmation on the
    /// profile answers 200 and the session stands. The step reports its own
    /// error, which is what a caller sees for any other failed step.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unconfirmed_401_leaves_the_session_standing() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        // The profile is the confirmation endpoint, so it answers, and the
        // step after it is the one that is refused.
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200)
                .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/wellness");
            then.status(401);
        });
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        let s = svc.snapshot();
        assert_eq!(
            s.state,
            SyncState::Idle,
            "a single 401 signed the athlete out with a working credential"
        );
        assert_eq!(s.completed, 1, "the profile step landed and still counts");
    }

    /// A credential the server rejects twice is dead, and only then.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_profile_confirms_a_rejected_credential() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(401);
        });
        assert!(crate::runtime::block_on(credential_is_rejected(
            &transport_to(server.base_url()),
            "i1"
        )));
    }

    /// A credential the profile answers is alive, whatever else refused it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_profile_that_answers_is_not_a_rejection() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200).json_body(json!({"id": "i1", "name": "x"}));
        });
        assert!(!crate::runtime::block_on(credential_is_rejected(
            &transport_to(server.base_url()),
            "i1"
        )));
    }

    /// A server that is broken says nothing about the credential, so it is not
    /// a confirmation either. Nor is a transport that never connects.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn only_a_second_401_confirms_a_rejection() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(500);
        });
        assert!(!crate::runtime::block_on(credential_is_rejected(
            &transport_to(server.base_url()),
            "i1"
        )));

        // A port nothing is listening on: the request fails before any status.
        assert!(!crate::runtime::block_on(credential_is_rejected(
            &transport_to("http://127.0.0.1:1".to_string()),
            "i1"
        )));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn server_error_records_error_but_returns_idle() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        mock_profile_slice(&server, 500);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        // Every step that reached the server failed. The four that did not
        // are the ones with nothing to ask for: the two sweeps that derive
        // their work from an empty library, the restored-record fetch, which
        // owes nothing on a library no backup was restored into, and the
        // remainder window, which a census that never landed leaves the head
        // step covering whole.
        assert_eq!(s.completed, 4);
        assert!(s.last_error.is_some());
        // Each failing step asks for the whole ladder, and the test spends
        // none of it.
        let ladder = std::time::Duration::from_millis(400 + 800 + 1600);
        let asked = crate::test_globals::recorded_pause();
        assert!(asked >= ladder, "asked for {asked:?}");
    }

    /// Scenario: the banner has to name the failure in the athlete's language,
    /// and a free string written by the engine cannot be translated.
    ///
    /// Expected behaviour: every terminal failure carries a reason from the
    /// closed set beside its message, and a clean settle carries none.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rejected_credential_settles_with_the_unauthorized_reason() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        mock_profile_slice(&server, 401);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        assert_eq!(
            svc.snapshot().last_error_reason,
            Some(FfiSyncErrorReason::Unauthorized)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_server_error_settles_with_the_server_reason() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        mock_profile_slice(&server, 500);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        assert_eq!(
            svc.snapshot().last_error_reason,
            Some(FfiSyncErrorReason::Server)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unreachable_host_settles_with_the_network_reason() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to("http://127.0.0.1:1".to_string()),
            "i1".into(),
            false,
        ));
        assert_eq!(
            svc.snapshot().last_error_reason,
            Some(FfiSyncErrorReason::Network)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn parking_on_a_rejected_credential_carries_the_reason() {
        let svc = SyncService::new();
        svc.finish(
            SyncState::AuthExpired,
            Some(SyncFailure::unauthorized()),
            false,
        );
        let s = svc.snapshot();
        assert_eq!(s.last_error.as_deref(), Some("unauthorized"));
        assert_eq!(s.last_error_reason, Some(FfiSyncErrorReason::Unauthorized));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn missing_credentials_settle_with_the_not_configured_reason() {
        let svc = SyncService::new();
        let reason = match svc.build_session() {
            Ok(_) => panic!("a service with no credentials built a transport"),
            Err(e) => e.reason,
        };
        assert_eq!(reason, FfiSyncErrorReason::NotConfigured);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_clean_settle_carries_no_reason() {
        let svc = SyncService::new();
        svc.finish(SyncState::Idle, None, true);
        assert_eq!(svc.snapshot().last_error_reason, None);
    }

    /// A reason that survives the second failure of a different kind: the
    /// status holds the last one, not the first.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_reason_moves_with_the_message() {
        let svc = SyncService::new();
        svc.finish(
            SyncState::AuthExpired,
            Some(SyncFailure::unauthorized()),
            false,
        );
        svc.finish(
            SyncState::Idle,
            Some(SyncFailure::from(&NetError::RateLimited)),
            false,
        );
        assert_eq!(
            svc.snapshot().last_error_reason,
            Some(FfiSyncErrorReason::RateLimited)
        );
    }

    /// Scenario: a sync builds its transport, with the bearer token baked in,
    /// before it spawns. The athlete then signs out, or a second athlete signs
    /// in on the same device, while that sync is still walking its steps.
    ///
    /// Expected behaviour: the run stops at the next step. It does not keep
    /// fetching on a credential nobody holds any more and it does not write
    /// the signed-out athlete's data into the new athlete's database.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sync_stops_when_the_credential_is_cleared_under_it() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        let hit = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200).json_body(json!({"id": "i1", "name": "x"}));
        });
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        let transport = transport_to(server.base_url());
        assert!(svc.try_begin());
        svc.clear_credentials();

        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport,
            "i1".into(),
            false,
        ));

        hit.assert_calls(0);
        assert_eq!(svc.snapshot().state, SyncState::Idle);
    }

    #[test]
    fn a_sync_stops_when_another_athlete_signs_in_under_it() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        let hit = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200).json_body(json!({"id": "i1", "name": "x"}));
        });
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        let transport = transport_to(server.base_url());
        assert!(svc.try_begin());
        svc.set_credentials(AuthKind::ApiKey, "other".into(), "i2".into());

        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport,
            "i1".into(),
            false,
        ));

        hit.assert_calls(0);
        assert_eq!(svc.snapshot().state, SyncState::Idle);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sync_for_the_athlete_who_is_still_signed_in_runs() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        mock_profile_slice(&server, 200);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        let transport = transport_to(server.base_url());
        assert!(svc.try_begin());

        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport,
            "i1".into(),
            false,
        ));

        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        assert!(s.completed > 0, "the run walked no steps");
    }

    /// Signing out has to stop the dispatch as well as fail the check, so a
    /// step already in flight is not followed by another one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn clearing_the_credential_cancels_a_running_sync() {
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        assert!(!svc.is_cancelled());

        svc.clear_credentials();

        assert!(svc.is_cancelled());
    }

    /// The check is on the athlete, not on whether any credential exists, so a
    /// service that never had one does not read as still authorised.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_service_with_no_credential_authorises_nobody() {
        let svc = SyncService::new();
        assert!(!svc.still_signed_in("i1"));
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.still_signed_in("i1"));
        assert!(!svc.still_signed_in("i2"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_failing_endpoint_does_not_cost_the_others() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        // Steps are independent, so a broken wellness response must not stop
        // the athlete profile and the activities from landing.
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200)
                .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/wellness");
            then.status(500);
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/events");
            then.status(200).json_body(json!([]));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200).json_body(json!([]));
        });

        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        assert_eq!(s.completed, SYNC_STEPS - 1);
        assert!(s.last_error.is_some());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn cancel_before_run_skips_work() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        svc.request_cancel();
        assert!(svc.is_cancelled());
        assert_eq!(svc.snapshot().state, SyncState::Paused);
        // A mock that would panic the assertion if hit is unnecessary: a cancelled
        // job finishes without dispatching. Point at an unroutable base; the job
        // must not touch it.
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to("http://127.0.0.1:1".into()),
            "i1".into(),
            false,
        ));
        assert_eq!(svc.snapshot().state, SyncState::Idle);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn set_and_clear_credentials_round_trip() {
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::OAuth, "tok".into(), "i9".into());
        assert!(svc.build_session().is_ok());
        svc.clear_credentials();
        assert!(svc.build_session().is_err());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn default_activity_sync_covers_ninety_days() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("default_activity_window.db");
        // The slider's own default is 90 days, so the sync that runs without
        // it must ask for the same window, not a year.
        let server = MockServer::start();
        let today = chrono::Local::now().date_naive();
        let oldest = (today - chrono::Duration::days(90)).to_string();
        let mock = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", oldest.as_str())
                .query_param("newest", today.to_string());
            then.status(200).json_body(json!([]));
        });

        let install = crate::persistence::engine_install();
        let transport = transport_to(server.base_url());
        crate::runtime::block_on(async {
            let windows = owed_activity_windows("i1", true).await.windows;
            sync_activity_windows(
                install,
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &windows,
                LIBRARY_HISTORY,
                &|| false,
            )
            .await
        })
        .expect("default sync");
        mock.assert();
    }

    /// Scenario: nothing announced wellness, so the three screens that read it
    /// were woken by the `activities` channel instead. That channel fires per
    /// synced page, measured five times in the first 4.5 s of a launch, and
    /// wellness is written once, so each of them re-read and re-parsed its whole
    /// window four times for nothing. A `1y` range is 365 bodies.
    ///
    /// Expected behaviour: one announcement, after the write, naming wellness.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_wellness_sync_announces_itself_once() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/wellness");
            then.status(200)
                .json_body(json!([{"id": "2026-03-01", "ctl": 50.0, "atl": 40.0}]));
        });
        let recorder = crate::objects::observer::recorder::Recorder::new();
        crate::objects::observer::set_observer(Some(recorder.clone()));

        crate::runtime::block_on(sync_wellness(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            chrono::Local::now().date_naive() - chrono::Duration::days(WELLNESS_REFRESH_DAYS),
            None,
        ))
        .expect("wellness sync");

        crate::objects::observer::flush();
        crate::objects::observer::set_observer(None);
        assert_eq!(
            recorder
                .events()
                .iter()
                .filter(|e| e.starts_with("body_stored:wellness"))
                .count(),
            1,
            "one announcement per sync, the events were: {:?}",
            recorder.events()
        );
    }

    /// A page the server answered with nothing stored nothing, so there is
    /// nothing to wake a reader for. An announcement on an empty page would
    /// re-read every range for no change, which is the cost being removed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_wellness_page_announces_nothing() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/wellness");
            then.status(200).json_body(json!([]));
        });
        let recorder = crate::objects::observer::recorder::Recorder::new();
        crate::objects::observer::set_observer(Some(recorder.clone()));

        crate::runtime::block_on(sync_wellness(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            chrono::Local::now().date_naive() - chrono::Duration::days(WELLNESS_REFRESH_DAYS),
            None,
        ))
        .expect("wellness sync");

        crate::objects::observer::flush();
        crate::objects::observer::set_observer(None);
        assert!(
            !recorder
                .events()
                .iter()
                .any(|e| e.starts_with("body_stored:wellness")),
            "the events were: {:?}",
            recorder.events()
        );
    }

    /// Scenario: the recorded run covers the year, and a day inside it has no
    /// stored row because upstream was empty for it when answered.
    ///
    /// Expected behaviour: an unforced sync asks the fortnight, a forced one
    /// asks from the first unstored day and records the run again.
    #[test]
    fn force_ignores_the_answered_wellness_run() {
        let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 30).unwrap();
        let year = today - chrono::Duration::days(WELLNESS_DAYS);
        let stored: BTreeSet<_> = year
            .iter_days()
            .skip(1)
            .take_while(|day| *day <= today)
            .collect();
        let answered = Some(AnsweredDays {
            from: year,
            through: today,
        });

        let (quiet, _) = wellness_request(&stored, answered, None, today, false);
        assert_eq!(quiet, today - chrono::Duration::days(WELLNESS_REFRESH_DAYS));

        let (forced, run) = wellness_request(&stored, answered, None, today, true);
        assert_eq!(forced, year);
        assert_eq!(
            run,
            AnsweredDays {
                from: year,
                through: today
            }
        );

        let gap = year + chrono::Duration::days(40);
        let mut holed: BTreeSet<_> = stored.iter().copied().filter(|d| *d != gap).collect();
        holed.insert(year);
        let (forced, _) = wellness_request(&holed, answered, None, today, true);
        assert_eq!(forced, gap);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn default_wellness_sync_still_covers_a_year() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("default_wellness_window.db");
        // Narrowing activities must not narrow wellness: the fitness plots
        // read a year and refetching on every range change is what the
        // wider window exists to avoid. With nothing stored, the year is
        // what the default sync asks.
        let server = MockServer::start();
        let today = chrono::Local::now().date_naive();
        let oldest = (today - chrono::Duration::days(365)).to_string();
        let mock = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/wellness")
                .query_param("oldest", oldest.as_str())
                .query_param("newest", today.to_string());
            then.status(200).json_body(json!([]));
        });

        crate::runtime::block_on(sync_wellness(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            wellness_oldest(&BTreeSet::new(), None, None, today),
            None,
        ))
        .expect("wellness sync");
        mock.assert();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_older_than_the_default_still_reaches_the_api() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("older_activity_window.db");
        // The 90-day default only sets where the sync starts. Everything
        // older arrives through the expansion path, so narrowing the default
        // must not be able to read as losing history.
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", "2019-01-01")
                .query_param("newest", "2019-12-31");
            then.status(200).json_body(json!([]));
        });

        crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2019-01-01",
            "2019-12-31",
            None,
            &|| false,
        ))
        .expect("expansion window");
        mock.assert();
    }

    /// The fitness plot marks an eFTP change, which intervals.icu reports per
    /// activity as the accepted rolling value and its delta. The estimate
    /// alone cannot stand in: two rides on one day report 168 and 93 W
    /// against a rolling 155.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_window_sync_asks_for_the_rolling_eftp_pair() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("rolling_eftp_window.db");
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .is_true(|req| {
                    let fields = req
                        .query_params()
                        .into_iter()
                        .find(|(k, _)| k == "fields")
                        .map(|(_, v)| v.split(',').map(str::to_string).collect::<Vec<_>>())
                        .unwrap_or_default();
                    fields.iter().any(|f| f == "icu_rolling_ftp")
                        && fields.iter().any(|f| f == "icu_rolling_ftp_delta")
                        && fields.iter().any(|f| f == "icu_pm_ftp_watts")
                });
            then.status(200).json_body(json!([]));
        });

        crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2026-01-01",
            "2026-01-31",
            None,
            &|| false,
        ))
        .expect("window");
        mock.assert();
    }

    #[test]
    fn activity_window_sync_stores_bodies_and_metrics() {
        // The window writes what it fetched, so it needs a library to write
        // into: without one the step now fails the run rather than reporting
        // a success that stored nothing.
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("window-sync.db");
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", "2025-01-01")
                .query_param("newest", "2025-01-31");
            then.status(200).json_body(json!([
                {"id": "a1", "type": "Ride", "name": "Loop",
                 "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0}
            ]));
        });

        crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2025-01-01",
            "2025-01-31",
            None,
            &|| false,
        ))
        .expect("window sync");
        mock.assert();
    }

    /// Scenario: the reconcile that matches a server record against the row
    /// the device already minted for it reads the `activities` table. A failed
    /// read used to answer with an empty map, which reads as "nothing claims
    /// this id" and stores the same ride again under the server's key.
    ///
    /// Expected behaviour: the page is not written at all, and the step fails
    /// so the next sync fetches it again.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_whose_id_reconcile_fails_stores_nothing() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("reconcile-fail.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute_batch("DROP TABLE activities")
                .expect("drop");
        });
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200).json_body(json!([
                {"id": "a1", "type": "Ride", "name": "Loop",
                 "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0}
            ]));
        });

        let outcome = crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2025-01-01",
            "2025-01-31",
            None,
            &|| false,
        ));

        assert!(
            outcome.is_err(),
            "a reconcile it never got is not a success"
        );
        let stored = crate::runtime::block_on(crate::persistence::with_persistent_engine_blocking(
            |engine| engine.get_activity_body("a1"),
        ))
        .flatten();
        assert!(
            stored.is_none(),
            "the page was written without its reconcile"
        );
    }

    /// Scenario: the activities that moved the accepted eFTP were found in
    /// TypeScript, by reading `icu_rolling_ftp_delta` off every parsed body in
    /// the window on every render of the fitness plot.
    ///
    /// Expected behaviour: the window stores the marker as it stores the
    /// metrics, and an activity that only produced an estimate is not one.
    #[test]
    fn a_window_stores_the_activities_that_moved_the_eftp() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("eftp-markers.db");
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200).json_body(json!([
                {"id": "moved", "type": "Ride", "name": "Hill repeats",
                 "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0,
                 "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 20.0},
                {"id": "run", "type": "Run", "name": "Track repeats",
                 "start_date_local": "2025-01-15T09:30:00",
                 "icu_rolling_ftp": 400.0, "icu_rolling_ftp_delta": 20.0},
                {"id": "row", "type": "Rowing", "name": "Lake intervals",
                 "start_date_local": "2025-01-15T10:30:00",
                 "icu_rolling_ftp": 300.0, "icu_rolling_ftp_delta": 10.0},
                {"id": "steady", "type": "Ride", "name": "Commute",
                 "start_date_local": "2025-01-16T08:30:00", "distance": 9000.0,
                 "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 0.0},
                {"id": "silent", "type": "Ride", "name": "Recovery",
                 "start_date_local": "2025-01-17T08:30:00", "distance": 9000.0},
                {"id": "half", "type": "Ride", "name": "Half a pair",
                 "start_date_local": "2025-01-18T08:30:00", "icu_rolling_ftp_delta": 5.0},
                {"id": "undated", "type": "Ride", "name": "No start time",
                 "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 9.0}
            ]));
        });

        crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2025-01-01",
            "2025-01-31",
            None,
            &|| false,
        ))
        .expect("window");

        crate::runtime::block_on(crate::persistence::with_persistent_engine_blocking(
            |engine| engine.set_eftp_change("run", 1_736_931_400, 400.0, 20.0, "Track repeats"),
        ))
        .expect("engine")
        .expect("old marker");

        let markers = crate::runtime::block_on(
            crate::persistence::with_persistent_engine_blocking(|engine| engine.eftp_changes()),
        )
        .unwrap_or_default();

        assert_eq!(
            markers
                .iter()
                .map(|m| m.activity_id.as_str())
                .collect::<Vec<_>>(),
            vec!["moved"],
            "only a non-zero delta on a dated activity with a rolling value is a change"
        );
        assert_eq!(markers[0].eftp, 367.0);
        assert_eq!(markers[0].delta, 20.0);
        assert_eq!(markers[0].activity_name, "Hill repeats");
    }

    /// Scenario: launch twice and scroll the feed to the same page. The first
    /// launch's process-local `Set` is gone, so the window is asked for again
    /// and a 30-day range already complete in SQLite is downloaded a second
    /// time.
    ///
    /// Expected behaviour: a stored window marks the census rows it wrote at
    /// the version it fetched, and the engine then answers that the window owes
    /// nothing. The mark is the server's id, because the row it is stored under
    /// may be a local key for an activity this device uploaded.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_window_marks_what_it_fetched_so_the_next_ask_owes_nothing() {
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("window-coverage.db");
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200).json_body(json!([
                {"id": "w1", "type": "Ride", "name": "Loop",
                 "start_date_local": "2025-01-15T08:30:00", "distance": 9000.0},
                {"id": "w2", "type": "Ride", "name": "Commute",
                 "start_date_local": "2025-01-16T08:30:00", "distance": 9000.0}
            ]));
        });
        let census = vec![
            crate::net::types::ActivityCensusEntry {
                id: "w1".into(),
                start_date_local: Some("2025-01-15T08:30:00".into()),
                created: Some("2025-01-15T08:00:00Z".into()),
                icu_sync_date: Some("2025-01-15T09:00:00Z".into()),
                has_latlng: false,
                has_series: false,
            },
            crate::net::types::ActivityCensusEntry {
                id: "w2".into(),
                start_date_local: Some("2025-01-16T08:30:00".into()),
                created: Some("2025-01-16T08:00:00Z".into()),
                icu_sync_date: Some("2025-01-16T09:00:00Z".into()),
                has_latlng: false,
                has_series: false,
            },
        ];
        crate::persistence::with_persistent_engine(move |engine| {
            engine
                .record_activity_census("i1", &census)
                .expect("census");
        })
        .expect("engine");

        // Before the window runs the census names two activities the device
        // does not hold, so the window owes the download.
        assert!(
            !crate::persistence::with_persistent_engine(|engine| {
                engine.window_is_covered("i1", "2025-01-01", "2025-01-31")
            })
            .expect("engine"),
            "a window whose activities are not stored owes the download"
        );

        crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2025-01-01",
            "2025-01-31",
            None,
            &|| false,
        ))
        .expect("window");

        assert!(
            crate::persistence::with_persistent_engine(|engine| {
                engine.window_is_covered("i1", "2025-01-01", "2025-01-31")
            })
            .expect("engine"),
            "the window that just stored both activities owes nothing"
        );
        // A neighbouring window is untouched: coverage is per date, not a flag
        // saying a sync has run.
        assert!(
            !crate::persistence::with_persistent_engine(|engine| {
                engine.window_is_covered("i2", "2025-01-01", "2025-01-31")
            })
            .expect("engine"),
            "another athlete's coverage is not this one's"
        );
    }

    /// Scenario: the launch sync asked for a fixed year on every run, whatever
    /// was already in SQLite, and the census that could have said otherwise was
    /// pulled a step later and thrown away.
    ///
    /// Expected behaviour: the window step asks the census what is still owed
    /// and fetches only that. An unchanged library asks for nothing, one new
    /// ride is a one-day window, and a census that cannot answer leaves the
    /// fixed window running.
    mod owed_windows_from_the_census {
        use super::*;

        fn day(offset: i64) -> String {
            (chrono::Local::now().date_naive() - chrono::Duration::days(offset)).to_string()
        }

        fn entry(id: &str, date: &str) -> crate::net::types::ActivityCensusEntry {
            crate::net::types::ActivityCensusEntry {
                id: id.into(),
                start_date_local: Some(format!("{date}T08:30:00")),
                created: Some(format!("{date}T08:00:00Z")),
                icu_sync_date: Some(format!("{date}T09:00:00Z")),
                has_latlng: false,
                has_series: false,
            }
        }

        /// The activity pull the way `perform_sync` runs it: the plan read
        /// from the census, then every window in it.
        fn sync_owed(server: &MockServer) -> Result<(), NetError> {
            let install = crate::persistence::engine_install();
            let transport = transport_to(server.base_url());
            crate::runtime::block_on(async {
                let windows = owed_activity_windows("i1", true).await.windows;
                sync_activity_windows(
                    install,
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &windows,
                    LIBRARY_HISTORY,
                    &|| false,
                )
                .await
            })
        }

        fn record(census: Vec<crate::net::types::ActivityCensusEntry>) {
            crate::persistence::with_persistent_engine(move |engine| {
                engine
                    .record_activity_census("i1", &census)
                    .expect("census");
            })
            .expect("engine");
        }

        /// Store one activity the way a window sync does, so the census row for
        /// it is marked fetched and its body is on disk.
        fn store(server: &MockServer, id: &str, date: &str) {
            let mut mock = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/activities")
                    .query_param("oldest", date.to_string())
                    .query_param("newest", date.to_string());
                then.status(200).json_body(json!([
                    {"id": id, "type": "Ride", "name": "Loop",
                     "start_date_local": format!("{date}T08:30:00"), "distance": 9000.0}
                ]));
            });
            crate::runtime::block_on(sync_activity_window(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(
                    transport_to(server.base_url()),
                    "i1",
                ),
                date,
                date,
                None,
                &|| false,
            ))
            .expect("the seeding window");
            mock.delete();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_library_the_census_agrees_with_asks_for_nothing() {
            let _guard = crate::test_globals::serial_global_state();
            let _tmp = crate::test_globals::init_global_engine("owed-none.db");
            let server = MockServer::start();
            let date = day(3);
            record(vec![entry("a1", &date)]);
            store(&server, "a1", &date);

            let any = server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/activities");
                then.status(200).json_body(json!([]));
            });

            sync_owed(&server).expect("the step");

            any.assert_calls(0);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_activity_the_device_does_not_hold_is_asked_for_by_its_own_day() {
            let _guard = crate::test_globals::serial_global_state();
            let _tmp = crate::test_globals::init_global_engine("owed-one.db");
            let server = MockServer::start();
            let held = day(9);
            let owed = day(4);
            record(vec![entry("a1", &held), entry("a2", &owed)]);
            store(&server, "a1", &held);

            let one_day = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/activities")
                    .query_param("oldest", owed.clone())
                    .query_param("newest", owed.clone());
                then.status(200).json_body(json!([
                    {"id": "a2", "type": "Ride", "name": "Loop",
                     "start_date_local": format!("{owed}T08:30:00"), "distance": 9000.0}
                ]));
            });
            let anything_else = server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/activities");
                then.status(200).json_body(json!([]));
            });

            sync_owed(&server).expect("the step");

            one_day.assert_calls(1);
            anything_else.assert_calls(0);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_version_that_moved_upstream_is_asked_for_again() {
            let _guard = crate::test_globals::serial_global_state();
            let _tmp = crate::test_globals::init_global_engine("owed-moved.db");
            let server = MockServer::start();
            let date = day(6);
            record(vec![entry("a1", &date)]);
            store(&server, "a1", &date);

            // The same activity, edited upstream: a later `icu_sync_date`
            // against the one the device came away with.
            let mut moved = entry("a1", &date);
            moved.icu_sync_date = Some(format!("{date}T18:00:00Z"));
            record(vec![moved]);

            let again = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/activities")
                    .query_param("oldest", date.clone())
                    .query_param("newest", date.clone());
                then.status(200).json_body(json!([]));
            });

            sync_owed(&server).expect("the step");

            again.assert_calls(1);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_census_that_cannot_answer_leaves_the_fixed_window_running() {
            let _guard = crate::test_globals::serial_global_state();
            let _tmp = crate::test_globals::init_global_engine("owed-no-census.db");
            let server = MockServer::start();

            let whole = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/activities")
                    .query_param("oldest", day(ACTIVITY_DAYS))
                    .query_param("newest", day(0));
                then.status(200).json_body(json!([]));
            });

            sync_owed(&server).expect("the step");

            whole.assert_calls(1);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn consecutive_days_are_one_window_and_a_gap_starts_another() {
            let windows = owed_windows(&[
                "2025-03-01".to_string(),
                "2025-03-02".to_string(),
                "2025-03-03".to_string(),
                "2025-03-09".to_string(),
            ]);

            assert_eq!(
                windows,
                vec![
                    ("2025-03-09".to_string(), "2025-03-09".to_string()),
                    ("2025-03-01".to_string(), "2025-03-03".to_string()),
                ]
            );
        }

        /// Scenario: a fresh install owes a run two months back and a run from
        /// yesterday. Expected behaviour: the recent run is asked for first,
        /// because the feed reads newest first and that is the end of the
        /// library the athlete watches fill.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_newest_run_is_asked_for_first() {
            let windows = owed_windows(&[
                "2025-03-01".to_string(),
                "2025-03-02".to_string(),
                "2025-05-09".to_string(),
            ]);

            assert_eq!(
                windows,
                vec![
                    ("2025-05-09".to_string(), "2025-05-09".to_string()),
                    ("2025-03-01".to_string(), "2025-03-02".to_string()),
                ]
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn nothing_owed_is_no_window_at_all() {
            assert!(owed_windows(&[]).is_empty());
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_month_boundary_is_still_one_run() {
            let windows = owed_windows(&["2025-01-31".to_string(), "2025-02-01".to_string()]);

            assert_eq!(
                windows,
                vec![("2025-01-31".to_string(), "2025-02-01".to_string())]
            );
        }

        /// A library holed through the year would be one request per hole, and
        /// the windows that replace them are capped rather than unbounded. The
        /// head comes first so the feed has cards before the rest lands.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_library_holed_everywhere_collapses_to_a_head_and_a_remainder() {
            let scattered: Vec<String> = (0..MAX_OWED_WINDOWS + 1)
                .map(|i| {
                    (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).expect("date")
                        + chrono::Duration::days(i as i64 * 3))
                    .to_string()
                })
                .collect();

            let windows = owed_windows(&scattered);

            assert_eq!(windows.len(), 2, "a head and the rest, not one span");
            let newest = scattered.last().expect("scattered");
            let head_start = &scattered[scattered.len() - HEAD_OWED_DAYS];
            assert_eq!(windows[0], (head_start.clone(), newest.clone()));
            assert_eq!(windows[1], (scattered[0].clone(), head_start.clone()));
        }

        /// The head is the newest owed days, whatever the calendar span they
        /// happen to cover: an athlete who rides daily gets ten days of it and
        /// one who rides monthly gets most of a year, and both get cards.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_head_is_counted_in_owed_days_and_not_in_calendar_days() {
            let sparse: Vec<String> = (0..MAX_OWED_WINDOWS + 1)
                .map(|i| {
                    (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).expect("date")
                        + chrono::Duration::days(i as i64 * 30))
                    .to_string()
                })
                .collect();

            let windows = owed_windows(&sparse);

            let head = &windows[0];
            let start = chrono::NaiveDate::parse_from_str(&head.0, "%Y-%m-%d").expect("start");
            let end = chrono::NaiveDate::parse_from_str(&head.1, "%Y-%m-%d").expect("end");
            assert_eq!((end - start).num_days(), 30 * (HEAD_OWED_DAYS as i64 - 1));
        }

        /// A library with fewer owed runs than the cap is already answered one
        /// run at a time, newest first, so it needs no head of its own.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_library_under_the_cap_is_left_run_by_run() {
            let few: Vec<String> = (0..5)
                .map(|i| {
                    (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).expect("date")
                        + chrono::Duration::days(i as i64 * 3))
                    .to_string()
                })
                .collect();

            let windows = owed_windows(&few);

            assert_eq!(windows.len(), 5);
            assert_eq!(windows[0], (few[4].clone(), few[4].clone()));
        }

        /// The smallest library that collapses still splits, because the head
        /// is smaller than the cap. The compile-time assertion beside the
        /// constants is what holds that; this is the behaviour it buys.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_smallest_collapsing_library_still_gets_a_head() {
            let just_over: Vec<String> = (0..MAX_OWED_WINDOWS + 1)
                .map(|i| {
                    (chrono::NaiveDate::from_ymd_opt(2025, 1, 1).expect("date")
                        + chrono::Duration::days(i as i64 * 3))
                    .to_string()
                })
                .collect();

            let windows = owed_windows(&just_over);

            assert_eq!(windows.len(), 2);
            assert_ne!(windows[0].0, windows[1].0, "the head is not the remainder");
        }
    }

    /// Expected behaviour: a cancel that lands before the job runs stops the
    /// request, not just the write. The state machine is already `Paused` by
    /// then, so a request that still goes out spends the athlete's data on a
    /// sync they stopped.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_cancelled_before_it_starts_never_asks_the_api() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("cancelled_before_window.db");
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200)
                .json_body(json!([{"id": "a1", "type": "Ride", "name": "Loop",
                                   "start_date_local": "2025-01-15T08:30:00"}]));
        });

        let outcome = crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2025-01-01",
            "2025-01-31",
            None,
            &|| true,
        ))
        .expect("a cancelled window is not an error");

        assert_eq!(outcome, WindowOutcome::Abandoned);
        mock.assert_calls(0);
    }

    /// Expected behaviour: the cancel is soft, so the request in flight is
    /// allowed to finish, but what it carried is not written. Writing it is
    /// what let the library keep filling after the UI said cancelled.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_cancelled_in_flight_stores_nothing_it_fetched() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("cancelled_in_flight_window.db");
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200)
                .json_body(json!([{"id": "a1", "type": "Ride", "name": "Loop",
                                   "start_date_local": "2025-01-15T08:30:00",
                                   "distance": 28400.0}]));
        });

        // False at the gate before the request, true at the gate before the
        // write: the cancel arrived while the page was in flight.
        let checks = std::sync::atomic::AtomicU32::new(0);
        let cancelled = || checks.fetch_add(1, std::sync::atomic::Ordering::Relaxed) > 0;

        let outcome = crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2025-01-01",
            "2025-01-31",
            None,
            &cancelled,
        ))
        .expect("a cancelled window is not an error");

        assert_eq!(outcome, WindowOutcome::Abandoned);
        mock.assert_calls(1);
        assert!(
            checks.load(std::sync::atomic::Ordering::Relaxed) >= 2,
            "the write ran without asking whether the job was still wanted"
        );
    }

    /// Expected behaviour: a cancelled job settles unsuccessfully, so the
    /// status does not claim the window landed while the state machine was
    /// moved to `Paused` by the cancel.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cancelled_window_job_does_not_settle_as_a_success() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("cancelled_job_window.db");
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        svc.request_cancel();

        // An unroutable base stands in for a mock that would fail the test if
        // it were hit: a cancelled job must not dispatch at all.
        crate::runtime::block_on(perform_window_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to("http://127.0.0.1:1".into()),
            "i1".into(),
            "2025-01-01",
            "2025-01-31",
        ));

        let s = svc.snapshot();
        assert_eq!(s.state, SyncState::Idle);
        assert_eq!(s.completed, 0, "a cancelled job completed a step");
        assert!(s.last_error.is_none(), "a cancel is not a failure");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn activity_without_a_start_time_is_skipped() {
        // A row with no start time cannot be windowed or ordered, and a
        // fabricated timestamp would sort it into the wrong week.
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("window-no-start.db");
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200)
                .json_body(json!([{"id": "a1", "type": "Ride"}]));
        });

        crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2025-01-01",
            "2025-01-31",
            None,
            &|| false,
        ))
        .expect("window sync tolerates the gap");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn start_date_parsing_handles_the_intervals_shapes() {
        assert_eq!(
            start_date_to_timestamp(Some("2025-01-15T08:30:00")),
            Some(1_736_929_800)
        );
        // Fractional seconds are trimmed rather than failing the row.
        assert_eq!(
            start_date_to_timestamp(Some("2025-01-15T08:30:00.000")),
            start_date_to_timestamp(Some("2025-01-15T08:30:00"))
        );
        assert_eq!(start_date_to_timestamp(None), None);
        assert_eq!(start_date_to_timestamp(Some("not a date")), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn auth_header_matches_the_held_scheme() {
        let svc = SyncService::new();
        assert!(svc.auth_header().is_none());
        assert!(svc.athlete_id().is_none());

        svc.set_credentials(AuthKind::OAuth, "tok".into(), "i9".into());
        assert_eq!(svc.auth_header().as_deref(), Some("Bearer tok"));
        assert_eq!(svc.athlete_id().as_deref(), Some("i9"));

        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i9".into());
        assert_eq!(
            svc.auth_header(),
            Some(governor::format_auth_header(AuthMethod::ApiKey("secret")))
        );

        svc.clear_credentials();
        assert!(svc.auth_header().is_none());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn auth_kind_parsing() {
        assert_eq!(AuthKind::parse("oauth"), Some(AuthKind::OAuth));
        assert_eq!(AuthKind::parse("API_KEY"), Some(AuthKind::ApiKey));
        assert_eq!(AuthKind::parse("nonsense"), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn auth_kind_names_the_scheme_its_secret_is_sent_under() {
        use governor::format_auth_header;
        assert_eq!(
            format_auth_header(AuthKind::OAuth.auth_method("tok-b")),
            "Bearer tok-b"
        );
        assert_eq!(
            format_auth_header(AuthKind::ApiKey.auth_method("key-b")),
            format_auth_header(AuthMethod::ApiKey("key-b"))
        );
        assert_eq!(
            format_auth_header(AuthKind::OAuth.auth_method("")),
            "Bearer "
        );
        assert_eq!(
            format_auth_header(AuthKind::ApiKey.auth_method("")),
            "Basic QVBJX0tFWTo="
        );
    }

    /// Scenario: a held credential reaches the network through the sync
    /// service's transport, and a candidate one through the detached check
    /// sign-in runs before anything is held.
    ///
    /// Expected behaviour: both send the same `Authorization` bytes for the
    /// same scheme and secret, and a mock that wants the other scheme refuses
    /// either door.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn both_credential_doors_send_the_same_header() {
        let _serial = crate::test_globals::serial_global_state();
        let cases = [
            (
                AuthKind::OAuth,
                "oauth",
                "tok-a",
                "Bearer tok-a".to_string(),
            ),
            (
                AuthKind::ApiKey,
                "api_key",
                "key-a",
                governor::format_auth_header(AuthMethod::ApiKey("key-a")),
            ),
        ];
        assert_eq!(cases[1].3, "Basic QVBJX0tFWTprZXktYQ==");

        for (kind, word, secret, wanted) in &cases {
            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/me")
                    .header("authorization", wanted.as_str());
                then.status(200).json_body(json!({"id": "i7"}));
            });

            let svc = SyncService::new();
            *svc.base_url.lock().unwrap() = server.base_url();
            svc.set_credentials(*kind, (*secret).into(), "i7".into());
            let (t, _) = svc.build_session().expect("a held credential").into_parts();
            let athlete =
                crate::runtime::block_on(endpoints::fetch_current_athlete(&t, Lane::Interactive))
                    .expect("the held credential's header");
            assert_eq!(athlete.id, "i7");

            let _base = test_base_url(server.base_url());
            let outcome = crate::runtime::block_on(validate_credentials_detached(
                (*word).into(),
                (*secret).into(),
            ));
            assert_eq!(outcome.kind, FfiCallKind::Ok, "{word}: {}", outcome.message);
            assert_eq!(outcome.id.as_deref(), Some("i7"));
        }

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/me")
                .header("authorization", "Bearer key-a");
            then.status(200).json_body(json!({"id": "i7"}));
        });
        let svc = SyncService::new();
        *svc.base_url.lock().unwrap() = server.base_url();
        svc.set_credentials(AuthKind::ApiKey, "key-a".into(), "i7".into());
        let (t, _) = svc.build_session().expect("a held credential").into_parts();
        assert!(
            crate::runtime::block_on(endpoints::fetch_current_athlete(&t, Lane::Interactive))
                .is_err()
        );
        let _base = test_base_url(server.base_url());
        let outcome = crate::runtime::block_on(validate_credentials_detached(
            "api_key".into(),
            "key-a".into(),
        ));
        assert_ne!(outcome.kind, FfiCallKind::Ok);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn try_begin_is_exclusive_under_contention() {
        // Race many threads on one service. The running slot is the lock that
        // stops two concurrent syncs, so exactly one caller may claim it.
        use std::sync::atomic::{AtomicU32, Ordering};
        let svc = Arc::new(SyncService::new());
        let winners = Arc::new(AtomicU32::new(0));
        let handles: Vec<_> = (0..16)
            .map(|_| {
                let svc = svc.clone();
                let winners = winners.clone();
                std::thread::spawn(move || {
                    if svc.try_begin() {
                        winners.fetch_add(1, Ordering::Relaxed);
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(winners.load(Ordering::Relaxed), 1);
        assert_eq!(svc.snapshot().state, SyncState::Syncing);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn begin_after_cancel_clears_cancel_flag() {
        // A soft-cancel must not persist into the next sync, or every future run
        // would bail immediately at the is_cancelled() gate.
        let svc = SyncService::new();
        assert!(svc.try_begin());
        svc.request_cancel();
        svc.finish(SyncState::Idle, None, false);
        assert!(
            svc.is_cancelled(),
            "the flag survives until the next begin consumes it"
        );
        assert!(svc.try_begin());
        assert!(
            !svc.is_cancelled(),
            "a fresh begin clears the prior cancellation"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn write_failures_carry_the_status_the_caller_branches_on() {
        // These five mappings decide whether a recording is retried, parked or
        // sent back for a permission upgrade.
        let unauthorized = FfiCallOutcome::from_error(&NetError::Unauthorized);
        assert_eq!(unauthorized.kind, FfiCallKind::Unauthorized);
        assert_eq!(unauthorized.status, Some(401));

        let limited = FfiCallOutcome::from_error(&NetError::RateLimited);
        assert_eq!(limited.kind, FfiCallKind::RateLimited);
        assert_eq!(limited.status, Some(429));

        let forbidden = FfiCallOutcome::from_error(&NetError::Http {
            status: 403,
            body: r#"{"error":"No permission"}"#.to_string(),
        });
        assert_eq!(forbidden.kind, FfiCallKind::Http);
        assert_eq!(forbidden.status, Some(403));
        assert_eq!(forbidden.detail.as_deref(), Some("No permission"));

        let offline = FfiCallOutcome::from_error(&NetError::Transport("dns".to_string()));
        assert_eq!(offline.kind, FfiCallKind::Network);
        assert_eq!(offline.status, None);

        // A missing file is local, not a connectivity problem: queuing it for a
        // network retry would wait forever on a file that will not appear.
        let missing = FfiCallOutcome::from_error(&NetError::Io("no such file".to_string()));
        assert_eq!(missing.kind, FfiCallKind::Internal);
        assert_eq!(missing.status, None);
    }

    #[test]
    fn a_deferral_names_the_time_its_refusal_lifts() {
        let until = chrono::Utc::now() + chrono::Duration::minutes(5);
        let deferred = FfiCallOutcome::from_error(&NetError::Deferred { until });
        assert_eq!(deferred.kind, FfiCallKind::RateLimited);
        assert_eq!(deferred.retry_at_ms, Some(until.timestamp_millis() as f64));
    }

    #[test]
    fn a_429_the_retries_ran_out_on_takes_the_cooldown_time() {
        let cooldown_ends = chrono::Utc::now() + chrono::Duration::minutes(2);
        let limited = with_refusal_lift(
            FfiCallOutcome::from_error(&NetError::RateLimited),
            cooldown_ends,
        );
        assert_eq!(limited.kind, FfiCallKind::RateLimited);
        assert_eq!(
            limited.retry_at_ms,
            Some(cooldown_ends.timestamp_millis() as f64)
        );

        // A deferral already carries its own time, which the cooldown does not replace.
        let until = chrono::Utc::now() + chrono::Duration::minutes(5);
        let deferred = with_refusal_lift(
            FfiCallOutcome::from_error(&NetError::Deferred { until }),
            cooldown_ends,
        );
        assert_eq!(deferred.retry_at_ms, Some(until.timestamp_millis() as f64));

        // A failure that is not a refusal names no time.
        let offline = with_refusal_lift(
            FfiCallOutcome::from_error(&NetError::Transport("dns".to_string())),
            cooldown_ends,
        );
        assert_eq!(offline.retry_at_ms, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_successful_write_reports_the_created_id() {
        let ok = FfiCallOutcome::ok(Some("i999".to_string()));
        assert_eq!(ok.kind, FfiCallKind::Ok);
        assert_eq!(ok.id.as_deref(), Some("i999"));
        assert!(ok.status.is_none());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn server_detail_prefers_the_message_the_server_wrote() {
        assert_eq!(
            server_detail(r#"{"message":"Bad request"}"#).as_deref(),
            Some("Bad request")
        );
        assert_eq!(
            server_detail(r#"{"error":"Invalid activity"}"#).as_deref(),
            Some("Invalid activity")
        );
        assert_eq!(
            server_detail("Internal error").as_deref(),
            Some("Internal error")
        );
        assert_eq!(server_detail("   ").as_deref(), None);
        // An error page is not a message worth showing.
        assert_eq!(server_detail(&"x".repeat(600)), None);
    }

    /// `FinishGuard` acts on the process-wide `SYNC_SERVICE`, so this test
    /// holds the shared test lock.
    #[test]
    fn a_panicking_sync_task_releases_the_running_slot() {
        let _serial = crate::test_globals::serial_global_state();
        assert!(SYNC_SERVICE.try_begin());
        assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::Syncing);

        let outcome = std::panic::catch_unwind(|| {
            let _guard = FinishGuard;
            panic!("perform_sync blew up");
        });
        assert!(outcome.is_err());

        let s = SYNC_SERVICE.snapshot();
        assert_eq!(
            s.state,
            SyncState::Idle,
            "a wedged slot never returns to idle"
        );
        assert_eq!(s.last_error.as_deref(), Some("sync task panicked"));
        assert!(
            SYNC_SERVICE.try_begin(),
            "every later sync for the session is refused without the guard"
        );
        SYNC_SERVICE.finish(SyncState::Idle, None, false);
    }

    /// Scenario: the sync's own step is refused and the confirmation agrees the
    /// credential is dead. Nothing latches, so a `sync_now` arriving before the
    /// sign-out lands starts a fresh run on the same dead credential.
    ///
    /// Expected behaviour: a confirmed rejection parks the service however it
    /// was found, and only a credential change releases it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_confirmed_401_from_the_sync_itself_latches_the_park() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        let server = MockServer::start();
        mock_profile_slice(&server, 401);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));

        assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
        assert!(
            !svc.try_begin(),
            "a rejected credential may not start another run"
        );
        svc.set_credentials(AuthKind::ApiKey, "fresh".into(), "i1".into());
        assert!(svc.try_begin(), "a new credential releases the park");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn auth_expired_recovers_on_next_begin() {
        // `perform_sync` reads the library for its curve sweep, so these
        // drive global engine state even with a local service.
        let _serial = crate::test_globals::serial_global_state();
        let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
        // After a 401 the service rests in authExpired and the park is latched.
        // Once TypeScript re-auths, the credential change releases it and
        // sync_now moves it back into syncing. The re-auth is what this test
        // was always describing; it used to be left implicit.
        let server = MockServer::start();
        mock_profile_slice(&server, 401);
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));
        assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
        svc.set_credentials(AuthKind::ApiKey, "fresh".into(), "i1".into());
        assert!(svc.try_begin());
        assert_eq!(svc.snapshot().state, SyncState::Syncing);
    }
}

/// The same fixtures are asserted in `src/__tests__/lib/startDateParity.test.ts`.
/// A change to either parser fails on both sides rather than drifting.
#[cfg(test)]
mod start_date_parity_tests {
    use super::start_date_to_timestamp;

    const FIXTURES: [(&str, i64); 5] = [
        ("2026-08-22T18:30:00", 1787423400),
        ("2026-01-01T00:00:00", 1767225600),
        ("2026-12-31T23:59:59", 1798761599),
        ("2026-06-15T12:00:00.000", 1781524800),
        ("2024-02-29T06:45:30", 1709189130),
    ];

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn matches_the_typescript_parser() {
        for (input, expected) in FIXTURES {
            assert_eq!(
                start_date_to_timestamp(Some(input)),
                Some(expected),
                "{input}"
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn rejects_missing_or_unparseable_input() {
        assert_eq!(start_date_to_timestamp(None), None);
        assert_eq!(start_date_to_timestamp(Some("")), None);
        assert_eq!(start_date_to_timestamp(Some("not a date")), None);
    }
}

/// An on-demand body lands on a Rust thread that cannot reach the listener map.
///
/// Scenario: an activity screen opens for the first time, asks for its
/// intervals, and the fetch succeeds. The observer is what wakes the query
/// that asked, and the count is the cold-start reconciliation behind it, so
/// these pin both to what actually reached SQLite.
#[cfg(test)]
mod body_count_tests {
    use super::*;
    use crate::objects::observer::{EngineObserver, set_observer};
    use crate::poison::Recover;
    use crate::test_globals::serial_global_state;
    use httpmock::prelude::*;
    use serde_json::json;
    use std::time::{Duration, Instant};
    use tempfile::TempDir;

    /// Records the bodies it is told about, as `kind:activity_id`.
    struct Bodies {
        seen: Mutex<Vec<String>>,
    }

    impl Bodies {
        fn record() -> Arc<Self> {
            let recorder = Arc::new(Self {
                seen: Mutex::new(Vec::new()),
            });
            set_observer(Some(recorder.clone()));
            recorder
        }

        fn seen(&self) -> Vec<String> {
            self.seen.lock_recover().clone()
        }

        /// Wait for an announcement, since the fetch settles on the runtime.
        fn reaches(&self, count: usize) -> bool {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                if self.seen().len() >= count {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            false
        }
    }

    impl EngineObserver for Bodies {
        fn remote_wrote(&self, _kind: String) {}
        fn sync_progress(&self) {}
        fn sync_settled(&self) {}
        fn activities_stored(&self) {}
        fn body_stored(&self, kind: String, activity_id: String) {
            self.seen
                .lock_recover()
                .push(format!("{kind}:{activity_id}"));
        }
        fn time_streams_stored(&self, _activity_ids: Vec<String>) {}
        fn gps_track_stored(&self, _activity_id: String) {}
        fn gps_tracks_mutated(&self, _activity_ids: Vec<String>) {}
        fn fit_parsed(&self, _activity_id: String) {}
        fn detection_applied(&self) {}
        fn groups_changed(&self) {}
        fn tiles_generated(&self) {}
        fn backfill_phase(&self, _phase: String) {}
        fn stream_backfill_phase(&self, _phase: String) {}
        fn preview_phase(&self, _phase: String) {}
        fn cutover_settled(&self) {}
        fn preview_finished(&self) {}
        fn recordings_changed(&self) {}
        fn upload_permission_refused(&self) {}
        fn request_budget_changed(&self) {}
    }

    fn init_global_engine() -> TempDir {
        crate::test_globals::init_global_engine("bodies.db")
    }

    /// Point the process-wide service at the mock server with a usable
    /// credential, so `spawn_once` builds a transport that reaches it.
    fn aim_service_at(server: &MockServer) {
        *SYNC_SERVICE.base_url.lock_recover() = server.base_url();
        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "k".into(), "i1".into());
    }

    fn restore_service() {
        SYNC_SERVICE.clear_credentials();
        *SYNC_SERVICE.base_url.lock_recover() = crate::net::LIVE_BASE_URL.to_string();
    }

    /// Wait for the spawned fetch to settle. The job runs on the shared
    /// runtime, so the count is the only thing to watch it by.
    fn count_reaches(target: u64) -> bool {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if bodies_stored() >= target {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    /// Give a settling fetch time to move the count when it should not, rather
    /// than reading it before the job has even started.
    fn count_stays_at(expected: u64) -> bool {
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            if bodies_stored() != expected {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        true
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_intervals_body_that_lands_moves_the_count() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET).path("/activity/a1/intervals");
            then.status(200)
                .json_body(json!({"icu_intervals": [{"type": "WORK"}]}));
        });
        aim_service_at(&server);

        let before = bodies_stored();
        assert!(
            SyncManager::new()
                .sync_activity_intervals("a1".into())
                .started()
        );
        assert!(
            count_reaches(before + 1),
            "the interval body reached SQLite but the count never moved"
        );
        mock.assert();
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_fetch_that_never_lands_leaves_the_count_alone() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/a2/intervals");
            then.status(500);
        });
        aim_service_at(&server);

        let before = bodies_stored();
        assert!(
            SyncManager::new()
                .sync_activity_intervals("a2".into())
                .started()
        );
        assert!(
            count_stays_at(before),
            "a failed fetch stored nothing, so there is nothing to wake a reader for"
        );
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_calendar_window_still_counts_as_a_landing() {
        // Replacing a window with no events is a change: an event cancelled
        // upstream disappears here, and the screen showing it has to be told.
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/events");
            then.status(200).json_body(json!([]));
        });
        aim_service_at(&server);

        let before = bodies_stored();
        assert!(
            SyncManager::new()
                .sync_calendar_events("2026-01-01".into(), "2026-01-31".into())
                .started()
        );
        assert!(
            count_reaches(before + 1),
            "the emptied window never announced itself"
        );
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_body_moves_the_count_again() {
        // One wake per landing. A count that only ever moves once leaves the
        // second screen on an empty chart.
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/b1/intervals");
            then.status(200).json_body(json!({"icu_intervals": []}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/activity/b2/intervals");
            then.status(200).json_body(json!({"icu_intervals": []}));
        });
        aim_service_at(&server);

        let before = bodies_stored();
        let manager = SyncManager::new();
        assert!(manager.sync_activity_intervals("b1".into()).started());
        assert!(count_reaches(before + 1), "the first body never counted");
        assert!(manager.sync_activity_intervals("b2".into()).started());
        assert!(count_reaches(before + 2), "the second body never counted");
        restore_service();
    }

    /// Scenario: the device has said it is offline and a screen asks for a
    /// body it has not downloaded.
    ///
    /// Expected behaviour: the start answers `Offline` without asking the
    /// network or taking the key, so the screen can say what will fix it
    /// rather than wait out a request that cannot land. The same start asked
    /// again once the connection is back runs.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_on_demand_fetch_while_offline_answers_offline_and_asks_nothing() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        let curve = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        aim_service_at(&server);
        crate::net::connectivity::set_online(false);

        let manager = SyncManager::new();
        let offline = manager.sync_power_curve("Ride".into(), 42.0);
        assert_eq!(offline, FfiStartOutcome::Offline);
        assert_eq!(
            manager.sync_activity_detail("a1".into()),
            FfiStartOutcome::Offline
        );
        assert_eq!(
            manager.sync_pace_curve("Run".into(), 42.0, false),
            FfiStartOutcome::Offline
        );
        let held = crate::persistence::with_persistent_engine(|engine| {
            engine
                .job_attempt(&JobKey::new("power", &["Ride", "42"]))
                .expect("read")
        })
        .expect("engine");
        assert!(held.is_none(), "an offline refusal took the key: {held:?}");
        curve.assert_calls(0);

        crate::net::connectivity::set_online(true);
        let before = bodies_stored();
        assert!(manager.sync_power_curve("Ride".into(), 42.0).started());
        assert!(
            count_reaches(before + 1),
            "the start made once the connection was back never landed"
        );
        restore_service();
    }

    /// Scenario: the device is offline, the budget is untouched and no
    /// cooldown holds.
    ///
    /// Expected behaviour: the default sync is refused `Offline`, for a pull
    /// to refresh as well, and the refusal carries no time to try again: the
    /// connection returning is what restarts it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sync_while_offline_is_refused_offline_before_the_governor() {
        let gov = crate::governor::Governor::new(1000, Box::new(crate::governor::NoopPolicy))
            .with_budget(crate::governor::Budget::new(0), None, || 0.0);
        let now = chrono::Utc::now();
        for force in [false, true] {
            let held = sync_hold(&gov, None, force, now, true).expect("offline holds the sync");
            assert_eq!(held.outcome, FfiStartOutcome::Offline);
            assert_eq!(held.retry_at_ms, None);
        }
        assert_eq!(sync_hold(&gov, None, false, now, false), None);
    }

    /// Scenario: the device is offline and the app is launched or returns to
    /// the foreground, which asks for the default sync and a window.
    ///
    /// Expected behaviour: both answer `Offline`, take no slot and send no
    /// request. The default sync stays owed, and the connection returning
    /// starts it once.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_default_sync_asked_while_offline_asks_nothing_and_starts_on_reconnect() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        let profile = server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!([]));
        });
        aim_service_at(&server);
        crate::net::connectivity::set_online(false);

        let manager = SyncManager::new();
        assert_eq!(
            manager.sync_now(false).expect("the start answers").outcome,
            FfiStartOutcome::Offline
        );
        assert_eq!(
            start_window_sync("2020-01-01".into(), "2020-01-31".into()),
            FfiStartOutcome::Offline
        );
        assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::Idle);
        profile.assert_calls(0);

        SYNC_SERVICE.foregrounded();
        assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::Idle);
        profile.assert_calls(0);

        crate::ffi::set_network_online(true, false);
        let started = (0..200).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(25));
            profile.calls() > 0
        });
        assert!(started, "the owed sync never started once online");
        restore_service();
    }

    /// Scenario: the device is offline and the athlete is signed out.
    ///
    /// Expected behaviour: the start answers `NotConfigured`. Coming back
    /// online would not make it run, signing in would, so that is the reason
    /// the screen is given.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_signed_out_start_while_offline_answers_not_configured() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        restore_service();
        crate::net::connectivity::set_online(false);

        assert_eq!(
            SyncManager::new().sync_power_curve("Ride".into(), 42.0),
            FfiStartOutcome::NotConfigured
        );
    }

    /// A restore lands while a page is in flight. The write finishes and
    /// stores a body fetched against the old library into the restored one,
    /// which is the detection apply's failing case with a sync in it.
    #[test]
    fn a_body_from_the_library_before_a_restore_is_not_stored() {
        let _guard = serial_global_state();
        let _first = init_global_engine();
        let started_against = crate::persistence::engine_install();

        let _second = init_global_engine();
        assert_ne!(crate::persistence::engine_install(), started_against);

        let before = bodies_stored();
        crate::runtime::block_on(store_body(
            started_against,
            "fixture",
            String::new(),
            |engine| engine.set_athlete_profile("{}"),
        ));

        assert_eq!(
            bodies_stored(),
            before,
            "a body fetched against the old library reached the restored one"
        );
    }

    /// The stamp must not refuse the run it belongs to.
    #[test]
    fn a_body_from_the_library_it_started_against_is_stored() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();

        let before = bodies_stored();
        crate::runtime::block_on(store_body(
            crate::persistence::engine_install(),
            "fixture",
            String::new(),
            |engine| engine.set_athlete_profile("{}"),
        ));

        assert!(bodies_stored() > before, "the write did not land");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_write_that_fails_does_not_count() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();

        let before = bodies_stored();
        crate::runtime::block_on(store_body(
            crate::persistence::engine_install(),
            "fixture",
            String::new(),
            |_engine| Err(rusqlite::Error::InvalidQuery),
        ));
        assert_eq!(
            bodies_stored(),
            before,
            "a store that failed left nothing for a reader to find"
        );
    }

    /// Scenario: the engine is destroyed while an on-demand fetch is in the
    /// air, so the bytes come back with nowhere to be written.
    ///
    /// Expected behaviour: the loss is counted and named. Both counts staying
    /// Scenario: Clear and Sync, or a restore, destroys the engine while a
    /// sync is running. Every remaining write was dropped, each step still
    /// answered `Ok`, and `finish` reported the run a success, so the health
    /// row stamped `lastSuccessAt` and told the athlete the library was fresh
    /// as of that moment.
    ///
    /// Expected behaviour: a step whose write found no engine fails the run,
    /// with a reason that names what happened rather than the catch-all.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_step_that_found_no_engine_fails_the_run() {
        let _guard = serial_global_state();
        *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

        let outcome = crate::runtime::block_on(store_body_or_fail(
            crate::persistence::engine_install(),
            "fixture",
            "no-engine".into(),
            |_engine| Ok(()),
        ));

        assert!(matches!(outcome, Err(NetError::EngineClosed)));
        let failure = SyncFailure::from(&NetError::EngineClosed);
        assert_eq!(failure.reason, FfiSyncErrorReason::EngineClosed);
        assert_eq!(failure.message, "the engine closed during the run");
    }

    /// The same for a step that writes through the engine directly rather
    /// than through `store_body`.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_direct_step_write_with_no_engine_fails_the_run_too() {
        let _guard = serial_global_state();
        *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

        let answered = crate::runtime::block_on(
            crate::persistence::with_persistent_engine_blocking(|_engine| ()),
        );

        assert!(
            answered.is_none(),
            "no engine answers, which is what the step maps to EngineClosed"
        );
    }

    /// A run that never lost its engine still reports success, or the fix
    /// would have turned every sync into a failure.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_step_with_an_engine_still_succeeds() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("engine-closed.db");

        let outcome = crate::runtime::block_on(store_body_or_fail(
            crate::persistence::engine_install(),
            "fixture",
            "present".into(),
            |_engine| Ok(()),
        ));

        assert!(outcome.is_ok());
    }

    /// A write that reached the engine and failed in SQL is a third outcome:
    /// not a closed engine, and not a success either. Counting it as one
    /// stamped `lastSuccessAt` on a run whose page never landed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sql_failure_fails_the_step_as_storage_and_not_as_a_closed_engine() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("engine-closed-sql.db");

        let outcome = crate::runtime::block_on(store_body_or_fail(
            crate::persistence::engine_install(),
            "fixture",
            "sql".into(),
            |_engine| Err(rusqlite::Error::ExecuteReturnedResults),
        ));

        let Err(NetError::Storage(message)) = outcome else {
            panic!("a failed write is a storage failure, got {outcome:?}");
        };
        assert!(
            message.contains("fixture"),
            "the failure has to name what did not land: {message}"
        );
    }

    /// The step reports it, so the run that carried it is not a success.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_store_is_not_counted_as_a_body_stored() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("store-fail-count.db");

        let before = bodies_stored();
        let _ = crate::runtime::block_on(store_body_or_fail(
            crate::persistence::engine_install(),
            "fixture",
            "sql".into(),
            |_engine| Err(rusqlite::Error::ExecuteReturnedResults),
        ));

        assert_eq!(bodies_stored(), before, "a failed write stored nothing");
    }

    /// still is what made a dropped body and a body nobody asked for look the
    /// same in a log.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_body_with_no_engine_is_counted_and_named() {
        let _guard = serial_global_state();
        crate::test_log::capturing();
        *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

        let stored_before = bodies_stored();
        let discarded_before = bodies_discarded();
        crate::runtime::block_on(store_body(
            crate::persistence::engine_install(),
            "fixture",
            "gone-body".into(),
            |_engine| Ok(()),
        ));

        assert_eq!(
            bodies_stored(),
            stored_before,
            "nothing landed, so nothing may wake a reader"
        );
        assert_eq!(
            bodies_discarded(),
            discarded_before + 1,
            "the fetch happened and the bytes are gone, so the loss has a count"
        );
        let said = crate::test_log::warnings_with("gone-body");
        assert_eq!(said.len(), 1, "one warning naming the body: {said:?}");
        assert!(
            said[0].contains("fixture"),
            "the warning has to carry the kind: {}",
            said[0]
        );
    }

    /// A time stream is the same loss on a second path, and the scrubber it
    /// feeds is what goes missing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_time_stream_with_no_engine_is_counted_and_named() {
        let _guard = serial_global_state();
        crate::test_log::capturing();
        *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

        let discarded_before = bodies_discarded();
        let stored = crate::runtime::block_on(store_time_stream(
            crate::persistence::engine_install(),
            "gone-stream".into(),
            vec![0, 1, 2],
        ));
        assert!(matches!(stored, Err(NetError::EngineClosed)));

        assert_eq!(
            bodies_discarded(),
            discarded_before + 1,
            "a stream fetched with nowhere to put it is a loss like any other"
        );
        assert_eq!(
            crate::test_log::warnings_with("gone-stream").len(),
            1,
            "one warning naming the stream"
        );
    }

    /// A failed write is not a discard: the engine was there and answered, and
    /// the SQL error is already logged where it happened.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_write_is_not_counted_as_a_discard() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();

        let before = bodies_discarded();
        crate::runtime::block_on(store_body(
            crate::persistence::engine_install(),
            "fixture",
            "sql-error".into(),
            |_engine| Err(rusqlite::Error::InvalidQuery),
        ));
        assert_eq!(
            bodies_discarded(),
            before,
            "the engine answered, so this is a write that failed and not a body with nowhere to go"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_landed_body_announces_its_kind_and_activity() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/e1/intervals");
            then.status(200).json_body(json!({"icu_intervals": []}));
        });
        aim_service_at(&server);
        let recorder = Bodies::record();

        assert!(
            SyncManager::new()
                .sync_activity_intervals("e1".into())
                .started()
        );
        assert!(
            recorder.reaches(1),
            "the body landed but nothing announced it"
        );
        assert_eq!(recorder.seen(), vec!["intervals:e1"]);

        crate::objects::observer::flush();
        set_observer(None);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_body_with_no_activity_announces_an_empty_id() {
        // A curve is keyed by sport and window, not by activity, so the
        // reader gets the kind and nothing to scope it to.
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        aim_service_at(&server);
        let recorder = Bodies::record();

        assert!(
            SyncManager::new()
                .sync_power_curve("Ride".into(), 42.0)
                .started()
        );
        assert!(
            recorder.reaches(1),
            "the curve landed but nothing announced it"
        );
        assert_eq!(recorder.seen(), vec!["power_curve:"]);

        crate::objects::observer::flush();
        set_observer(None);
        restore_service();
    }

    /// Scenario: a curve is fetched and the write is refused.
    ///
    /// Expected behaviour: the key is released as a failed attempt carrying the
    /// storage reason, not forgotten as a success.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_curve_whose_write_is_refused_releases_as_a_failed_attempt() {
        use crate::persistence::attempts::JobKey;
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        aim_service_at(&server);
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute_batch("DROP TABLE curve_bodies")
                .expect("drop");
        })
        .expect("engine");

        assert!(
            SyncManager::new()
                .sync_power_curve("Ride".into(), 42.0)
                .started()
        );
        let key = JobKey::new("power", &["Ride", "42"]);
        let deadline = Instant::now() + Duration::from_secs(10);
        let row = loop {
            let row =
                crate::persistence::with_persistent_engine(|e| e.job_attempt(&key).expect("read"))
                    .expect("engine");
            if let Some(row) = row.filter(|r| r.lease_gen == 0) {
                break Some(row);
            }
            if Instant::now() > deadline {
                break None;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        restore_service();

        let row = row.expect("a refused write left no attempt row behind");
        assert_eq!(row.attempts, 1);
        assert!(
            row.last_error
                .as_deref()
                .is_some_and(|e| e.contains("power_curve store failed")),
            "last_error was {:?}",
            row.last_error
        );
    }

    /// Scenario: interval bodies were fetched only by the detail screen, the
    /// first time it was opened, so an activity never opened online showed no
    /// lap table offline and nothing said the laps had simply never been
    /// downloaded.
    ///
    /// Expected behaviour: one sync step pulls the body of every activity that
    /// has none, and an activity already carrying one is not asked for again.
    mod interval_bodies {
        use super::*;
        use crate::governor::{Governor, NoopPolicy};
        use crate::persistence::with_persistent_engine;
        use crate::types::ActivityMetrics;

        fn transport_to(base: String) -> Transport {
            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
            Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
        }

        fn metric(id: &str) -> ActivityMetrics {
            ActivityMetrics {
                activity_id: id.to_string(),
                name: id.to_string(),
                date: 1_700_000_000,
                distance: 1000.0,
                moving_time: 600,
                elapsed_time: 600,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }
        }

        fn library_of(ids: &[&str]) {
            let metrics = ids.iter().map(|id| metric(id)).collect::<Vec<_>>();
            with_persistent_engine(move |engine| {
                engine.set_activity_metrics(metrics).expect("store metrics");
            })
            .expect("engine");
        }

        fn stored(id: &str) -> Option<String> {
            with_persistent_engine(|engine| engine.get_interval_body(id))
                .expect("engine")
                .expect("read")
        }

        fn never_cancelled() -> impl Fn() -> bool + Sync {
            || false
        }

        /// The bulk request for `ids` in either order, since rows sharing a
        /// date come out of the queue in no fixed order.
        fn bulk_for_both(when: httpmock::When) -> httpmock::When {
            when.method(GET)
                .path_matches(r"^/athlete/i1/activities/(a1,a2|a2,a1)$")
                .query_param("intervals", "true")
        }

        /// The sweep is a step of the run, not a helper nothing calls: before
        /// this, `perform_sync` had no interval step at all and the body
        /// arrived only when the detail screen asked for it.
        #[test]
        fn a_sync_leaves_no_activity_without_its_interval_body() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["a1"]);

            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/activities/a1")
                    .query_param("intervals", "true");
                then.status(200)
                    .json_body(json!([{"id": "a1", "icu_intervals": [{"type": "WORK"}]}]));
            });
            server.mock(|when, then| {
                when.method(GET);
                then.status(200).json_body(json!([]));
            });

            let svc = SyncService::new();
            svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
            assert!(svc.try_begin());
            crate::runtime::block_on(perform_sync(
                &svc,
                crate::persistence::engine_install(),
                transport_to(server.base_url()),
                "i1".into(),
                false,
            ));

            assert!(
                stored("a1").is_some(),
                "the run finished with an activity whose laps were never downloaded"
            );
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_activity_that_already_has_its_body_is_not_asked_for_again() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["a1", "a2"]);
            with_persistent_engine(|engine| {
                engine.set_interval_body("a1", r#"{"icu_intervals":[]}"#)
            })
            .expect("engine")
            .expect("seed");

            let server = MockServer::start();
            let only_a2 = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/activities/a2")
                    .query_param("intervals", "true");
                then.status(200)
                    .json_body(json!([{"id": "a2", "icu_intervals": []}]));
            });
            let anything_else = server.mock(|when, then| {
                when.method(GET);
                then.status(500);
            });

            let transport = transport_to(server.base_url());
            crate::runtime::block_on(sync_interval_bodies(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
                &|_, _| {},
            ))
            .expect("the sweep");

            only_a2.assert_calls(1);
            anything_else.assert_calls(0);
            assert_eq!(
                stored("a1").as_deref(),
                Some(r#"{"icu_intervals":[]}"#),
                "the stored body is left as it is, not refetched over"
            );
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_server_that_refuses_every_activity_is_an_answer_not_a_failed_sweep() {
            let single_path = r"^/activity/a\d/intervals$";
            for status in [404u16, 410, 422] {
                let _guard = serial_global_state();
                let _dir = init_global_engine();
                library_of(&["a1", "a2"]);

                let server = MockServer::start();
                let bulk = server.mock(|when, then| {
                    bulk_for_both(when);
                    then.status(200).json_body(json!([]));
                });
                let single = server.mock(|when, then| {
                    when.method(GET).path_matches(single_path);
                    then.status(status);
                });

                let transport = transport_to(server.base_url());
                let outcome = crate::runtime::block_on(sync_interval_bodies(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                    &|_, _| {},
                ));

                assert!(outcome.is_ok(), "{status} for an activity failed the sweep");
                bulk.assert_calls(1);
                single.assert_calls(2);
                assert_eq!(
                    stored("a1").as_deref(),
                    Some(NO_INTERVALS_BODY),
                    "{status}: an answered refusal leaves the queue"
                );

                crate::runtime::block_on(sync_interval_bodies(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                    &|_, _| {},
                ))
                .expect("the second sweep");
                bulk.assert_calls(1);
                single.assert_calls(2);
                restore_service();
            }
        }

        /// Fifty activities the bulk answer leaves for the single request, so
        /// the sweep walks them one at a time.
        fn fifty_owed_singly(server: &MockServer) -> Vec<String> {
            let ids: Vec<String> = (0..50).map(|i| format!("a{i:02}")).collect();
            library_of(&ids.iter().map(String::as_str).collect::<Vec<_>>());
            server.mock(|when, then| {
                when.method(GET)
                    .path_matches(r"^/athlete/i1/activities/")
                    .query_param("intervals", "true");
                then.status(200).json_body(json!([]));
            });
            ids
        }

        /// Scenario: intervals.icu refuses the first activity the sweep asks
        /// for, and the retries the transport spends on it run out.
        ///
        /// Expected behaviour: the refusal speaks for every request after it,
        /// so the sweep stops there and reports it, and no other activity is
        /// asked for.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_refusal_stops_the_sweep_at_the_activity_it_refused() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            let server = MockServer::start();
            fifty_owed_singly(&server);
            let single = server.mock(|when, then| {
                when.method(GET).path_matches(r"^/activity/a\d+/intervals$");
                then.status(429).header("retry-after", "600");
            });

            let transport = transport_to(server.base_url());
            let outcome = crate::runtime::block_on(sync_interval_bodies(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
                &|_, _| {},
            ));

            assert!(
                matches!(outcome, Err(NetError::RateLimited)),
                "the refusal was not reported: {outcome:?}"
            );
            assert_eq!(
                single.calls(),
                1 + crate::net::transport::MAX_RETRIES as usize,
                "the sweep went on past the activity that was refused"
            );
            restore_service();
        }

        /// Expected behaviour: a deferral from the budget stops the sweep the
        /// same way, after the one request that drew the cooldown.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_cooldown_stops_the_sweep_after_one_request() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            let server = MockServer::start();
            fifty_owed_singly(&server);
            let single = server.mock(|when, then| {
                when.method(GET).path_matches(r"^/activity/a\d+/intervals$");
                then.status(429).header("retry-after", "600");
            });
            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).with_budget(
                crate::governor::Budget::new(0),
                None,
                || 0.0,
            ));
            let transport =
                Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), gov)
                    .expect("transport");

            let outcome = crate::runtime::block_on(sync_interval_bodies(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
                &|_, _| {},
            ));

            assert!(
                matches!(outcome, Err(NetError::Deferred { .. })),
                "{outcome:?}"
            );
            assert_eq!(single.calls(), 1);
            restore_service();
        }

        /// Expected behaviour: a 404 is upstream answering about one activity,
        /// so with no cooldown every other activity is still asked for and one
        /// bad activity never wedges the queue.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_404_on_the_first_activity_still_asks_for_every_other() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            let server = MockServer::start();
            let ids = fifty_owed_singly(&server);
            let first = server.mock(|when, then| {
                when.method(GET)
                    .path(format!("/activity/{}/intervals", ids[0]));
                then.status(404);
            });
            let rest = server.mock(|when, then| {
                when.method(GET).path_matches(r"^/activity/a\d+/intervals$");
                then.status(200).json_body(json!({"icu_intervals": []}));
            });

            let transport = transport_to(server.base_url());
            crate::runtime::block_on(sync_interval_bodies(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
                &|_, _| {},
            ))
            .expect("the sweep");

            first.assert_calls(1);
            rest.assert_calls(ids.len() - 1);
            restore_service();
        }
    }

    /// Scenario: a first launch lands the newest five activities' rows and the
    /// athlete goes offline. Their detail body, streams and intervals were
    /// fetched only on open, so each opened with no charts, laps or track.
    ///
    /// Expected behaviour: the first-use step fetches the three bodies of each
    /// of the five before any other request, stores a successful empty body, ends
    /// the wait for a body the server answers 404 or 410 for, fails the step on
    /// any other error without skipping the rest, and leaves older activities
    /// to the bulk sweeps.
    mod first_use_readiness {
        use super::*;
        use crate::governor::{Governor, NoopPolicy};
        use crate::persistence::with_persistent_engine;
        use crate::types::ActivityMetrics;

        fn transport_to(base: String) -> Transport {
            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
            Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
        }

        /// `count` activities named `r0`, `r1`, ... with `r0` the newest.
        fn library_of(count: i64) {
            let metrics = (0..count)
                .map(|i| ActivityMetrics {
                    activity_id: format!("r{i}"),
                    name: format!("r{i}"),
                    date: 1_700_000_000 - i * 86_400,
                    distance: 1000.0,
                    moving_time: 600,
                    elapsed_time: 600,
                    elevation_gain: 0.0,
                    avg_hr: None,
                    avg_power: None,
                    sport_type: "Ride".to_string(),
                    training_load: None,
                    ftp: None,
                    power_zone_times: None,
                    hr_zone_times: None,
                })
                .collect::<Vec<_>>();
            with_persistent_engine(move |engine| {
                engine.set_activity_metrics(metrics).expect("store metrics");
            })
            .expect("engine");
        }

        fn run_step(server: &MockServer) -> Result<(), NetError> {
            crate::runtime::block_on(ready_newest_activities(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(
                    transport_to(server.base_url()),
                    "i1",
                ),
                &|| false,
            ))
        }

        fn has_intervals(id: &str) -> bool {
            with_persistent_engine(|engine| engine.get_interval_body(id))
                .expect("engine")
                .expect("read")
                .is_some()
        }

        fn has_streams(id: &str) -> bool {
            with_persistent_engine(|engine| engine.get_stream_body(id, DETAIL_STREAM_TYPES_KEY))
                .expect("engine")
                .expect("read")
                .is_some()
        }

        fn has_detail(id: &str) -> bool {
            with_persistent_engine(|engine| engine.get_activity_body(id))
                .expect("engine")
                .is_some_and(|body| body.contains("icu_athlete_id"))
        }

        /// The bulk answer for each run of the newest, `r0` first, every item
        /// in the detail form with an empty interval list.
        fn mock_bulk_bodies(server: &MockServer) {
            for count in 1..=FIRST_USE_ACTIVITIES as usize {
                let ids: Vec<String> = (0..count).map(|i| format!("r{i}")).collect();
                let items: Vec<_> = ids
                    .iter()
                    .map(|id| {
                        json!({"id": id, "icu_athlete_id": "i1",
                               "start_date_local": "2026-09-01T08:30:00",
                               "type": "Ride", "icu_intervals": []})
                    })
                    .collect();
                server.mock(|when, then| {
                    when.method(GET)
                        .path(format!("/athlete/i1/activities/{}", ids.join(",")))
                        .query_param("intervals", "true");
                    then.status(200).json_body(json!(items));
                });
            }
        }

        /// A bulk answer for `r0` and `r1` that leaves `r0` out, so `r0` is
        /// asked for one body at a time.
        fn mock_bulk_leaving_out_r0(server: &MockServer) {
            server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/activities/r0,r1")
                    .query_param("intervals", "true");
                then.status(200).json_body(json!([{
                    "id": "r1", "icu_athlete_id": "i1",
                    "start_date_local": "2026-09-01T08:30:00",
                    "type": "Ride", "icu_intervals": []
                }]));
            });
        }

        fn mock_all_bodies(server: &MockServer) {
            mock_bulk_bodies(server);
            server.mock(|when, then| {
                when.method(GET)
                    .path_matches(r"^/activity/r\d/streams\.json$");
                then.status(200).json_body(json!([]));
            });
            server.mock(|when, then| {
                when.method(GET).path_matches(r"^/activity/r\d/intervals$");
                then.status(200).json_body(json!({"icu_intervals": []}));
            });
            server.mock(|when, then| {
                when.method(GET).path_matches(r"^/activity/r\d$");
                then.status(200).json_body(json!({
                    "id": "r",
                    "icu_athlete_id": "i1",
                    "start_date_local": "2026-09-01T08:30:00",
                    "type": "Ride"
                }));
            });
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_newest_five_are_made_ready_and_older_ones_are_left() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(7);
            let server = MockServer::start();
            mock_all_bodies(&server);

            run_step(&server).expect("the step");

            for id in ["r0", "r1", "r2", "r3", "r4"] {
                assert!(has_detail(id), "{id} detail");
                assert!(has_streams(id), "{id} streams: an empty body is ready");
                assert!(has_intervals(id), "{id} intervals: an empty body is ready");
            }
            for id in ["r5", "r6"] {
                assert!(!has_intervals(id), "{id} is beyond the first five");
                assert!(!has_streams(id), "{id} is beyond the first five");
            }
            restore_service();
        }

        /// A streams body of `n` points along a line, with the time series.
        fn gps_streams(n: usize, offset: f64) -> serde_json::Value {
            let lat: Vec<f64> = (0..n).map(|i| 46.0 + offset + i as f64 * 0.0005).collect();
            let lng: Vec<f64> = (0..n).map(|i| 7.0 + offset + i as f64 * 0.0005).collect();
            let time: Vec<usize> = (0..n).collect();
            json!([
                {"type": "latlng", "data": lat, "data2": lng},
                {"type": "time", "data": time},
            ])
        }

        fn stored_track_len(id: &str) -> Option<usize> {
            with_persistent_engine(|engine| engine.get_gps_track(id))
                .expect("engine")
                .map(|points| points.len())
        }

        fn has_signature(id: &str) -> bool {
            with_persistent_engine(|engine| engine.get_signature(id))
                .expect("engine")
                .is_some()
        }

        /// Scenario: the newest five have GPS streams and the athlete goes
        /// offline once the step reports completion. The raw body cache holds
        /// 8 MiB and evicts its oldest entries, so the body is not where the
        /// coordinates can live.
        ///
        /// Expected behaviour: when the step returns, each of the five has a
        /// durable track, its time series and its route signature, with no bulk
        /// request made, and the tracks survive the raw body cache being
        /// overrun.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_newest_five_have_durable_tracks_when_the_step_completes() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(5);
            let server = MockServer::start();
            mock_bulk_bodies(&server);
            for i in 0..5 {
                let id = format!("r{i}");
                server.mock(|when, then| {
                    when.method(GET)
                        .path(format!("/activity/{id}/streams.json"));
                    then.status(200).json_body(gps_streams(40, i as f64 * 0.1));
                });
            }
            server.mock(|when, then| {
                when.method(GET).path_matches(r"^/activity/r\d/intervals$");
                then.status(200).json_body(json!({"icu_intervals": []}));
            });
            server.mock(|when, then| {
                when.method(GET).path_matches(r"^/activity/r\d$");
                then.status(200).json_body(json!({
                    "id": "r",
                    "icu_athlete_id": "i1",
                    "start_date_local": "2026-09-01T08:30:00",
                    "type": "Ride"
                }));
            });

            run_step(&server).expect("the step");

            let overrun = "x".repeat(9 * 1024 * 1024);
            with_persistent_engine(move |engine| {
                engine
                    .set_stream_body("filler", "watts", &format!("[\"{overrun}\"]"))
                    .expect("filler body");
            })
            .expect("engine");

            for id in ["r0", "r1", "r2", "r3", "r4"] {
                assert_eq!(stored_track_len(id), Some(40), "{id} track");
                assert!(has_signature(id), "{id} route signature");
                let missing = with_persistent_engine(|engine| {
                    engine.get_activities_missing_time_streams(&[id.to_string()])
                })
                .expect("engine");
                assert!(missing.is_empty(), "{id} time series");
            }
            restore_service();
        }

        /// Seed an activity with its detail, intervals and a cached full
        /// stream body, the state an interactive stream fetch or an earlier
        /// build leaves, with no durable track.
        fn seed_cached_bodies(id: &str, streams: &serde_json::Value) {
            let id = id.to_string();
            let streams = streams.to_string();
            with_persistent_engine(move |engine| {
                engine
                    .store_activity_detail_body(
                        &id,
                        1_700_000_000,
                        r#"{"id":"r","icu_athlete_id":"i1","type":"Ride"}"#,
                    )
                    .expect("detail");
                engine
                    .set_interval_body(&id, r#"{"icu_intervals":[]}"#)
                    .expect("intervals");
                engine
                    .set_stream_body(&id, DETAIL_STREAM_TYPES_KEY, &streams)
                    .expect("streams");
            })
            .expect("engine");
        }

        /// Scenario: the newest five hold a cached full stream body carrying
        /// GPS and time but no durable track, and no request can be made.
        ///
        /// Expected behaviour: the step ingests each cached body, so the track,
        /// time series and route signature exist and survive the raw body
        /// cache being overrun.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_cached_stream_body_without_a_track_is_ingested_offline() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(5);
            for i in 0..5 {
                seed_cached_bodies(&format!("r{i}"), &gps_streams(40, i as f64 * 0.1));
            }
            let offline = MockServer::start();
            let any = offline.mock(|when, then| {
                when.method(GET);
                then.status(500);
            });

            run_step(&offline).expect("nothing to fetch, only to ingest");
            any.assert_calls(0);

            let overrun = "x".repeat(9 * 1024 * 1024);
            with_persistent_engine(move |engine| {
                engine
                    .set_stream_body("filler", "watts", &format!("[\"{overrun}\"]"))
                    .expect("filler body");
            })
            .expect("engine");

            for id in ["r0", "r1", "r2", "r3", "r4"] {
                assert_eq!(stored_track_len(id), Some(40), "{id} track");
                assert!(has_signature(id), "{id} route signature");
                let missing = with_persistent_engine(|engine| {
                    engine.get_activities_missing_time_streams(&[id.to_string()])
                })
                .expect("engine");
                assert!(missing.is_empty(), "{id} time series");
            }
            restore_service();
        }

        /// Scenario: a cached body has no GPS, as an indoor ride's does.
        ///
        /// Expected behaviour: nothing is owed for it and no track is made.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_cached_stream_body_without_gps_owes_no_track() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(1);
            seed_cached_bodies("r0", &json!([{"type": "time", "data": [0, 1, 2]}]));

            let owed = with_persistent_engine(|engine| {
                engine.newest_activities_owing_bodies(5, DETAIL_STREAM_TYPES_KEY)
            })
            .expect("engine")
            .expect("read");

            assert!(owed.is_empty(), "{owed:?}");
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_second_pass_asks_for_nothing() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(2);
            let server = MockServer::start();
            mock_all_bodies(&server);
            run_step(&server).expect("first pass");

            let quiet = MockServer::start();
            let any = quiet.mock(|when, then| {
                when.method(GET);
                then.status(500);
            });
            run_step(&quiet).expect("a ready library owes nothing");
            any.assert_calls(0);
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_unavailable_stream_ends_its_wait_and_the_rest_still_land() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(2);
            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET).path("/activity/r0/streams.json");
                then.status(404);
            });
            server.mock(|when, then| {
                when.method(GET).path("/activity/r1/streams.json");
                then.status(410);
            });
            mock_all_bodies(&server);

            run_step(&server).expect("a permanent absence is not a failure");

            assert!(!has_streams("r0"));
            assert!(has_intervals("r0") && has_detail("r0"));
            assert!(has_intervals("r1") && has_detail("r1"));
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_transient_failure_fails_the_step_without_skipping_the_others() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(2);
            let server = MockServer::start();
            mock_bulk_leaving_out_r0(&server);
            server.mock(|when, then| {
                when.method(GET).path("/activity/r0/intervals");
                then.status(500);
            });
            mock_all_bodies(&server);

            let outcome = run_step(&server);

            assert!(outcome.is_err(), "a 500 is not a ready activity");
            assert!(!has_intervals("r0"));
            assert!(has_streams("r0") && has_detail("r0"));
            assert!(has_intervals("r1") && has_streams("r1") && has_detail("r1"));
            restore_service();
        }

        fn run_first_use_step(
            server: &MockServer,
            windows: &[ActivityWindow],
        ) -> Result<(), NetError> {
            crate::runtime::block_on(sync_newest_activities(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(
                    transport_to(server.base_url()),
                    "i1",
                ),
                windows,
                &|| false,
            ))
        }

        fn one_day_window() -> ActivityWindow {
            ActivityWindow {
                range: ("2026-09-01".to_string(), "2026-09-01".to_string()),
                eligible_ids: None,
            }
        }

        /// Scenario: a body failed on a transient error while the summary
        /// census advanced, so the next sync owes no summary window.
        ///
        /// Expected behaviour: the first-use step still brings the missing body
        /// in, whether the plan has no window or only a single day.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_body_owed_after_a_failure_is_fetched_when_no_window_is_owed() {
            for windows in [Vec::new(), vec![one_day_window()]] {
                let _guard = serial_global_state();
                let _dir = init_global_engine();
                library_of(2);
                let failing = MockServer::start();
                mock_bulk_leaving_out_r0(&failing);
                failing.mock(|when, then| {
                    when.method(GET).path("/activity/r0/intervals");
                    then.status(500);
                });
                mock_all_bodies(&failing);
                assert!(run_step(&failing).is_err());
                assert!(!has_intervals("r0"));

                let recovered = MockServer::start();
                mock_all_bodies(&recovered);
                run_first_use_step(&recovered, &windows).expect("the recovered pass");

                assert!(has_intervals("r0"), "the missing body is fetched");
                restore_service();
            }
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_unavailable_body_is_not_asked_for_again() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(1);
            let server = MockServer::start();
            let gone = server.mock(|when, then| {
                when.method(GET).path("/activity/r0/streams.json");
                then.status(404);
            });
            mock_all_bodies(&server);

            run_step(&server).expect("first pass");
            run_step(&server).expect("second pass");

            gone.assert_calls(1);
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_rejected_credential_stops_the_step() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(2);
            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET);
                then.status(401);
            });

            assert!(matches!(run_step(&server), Err(NetError::Unauthorized)));
            restore_service();
        }
    }

    /// Scenario: the curve is cached verbatim under `(kind, sport, days, gap)`
    /// and every screen fetched its own window the first time it was opened,
    /// so a range the athlete never visited online read as "No power data"
    /// offline. Best Efforts All-time is the clearest case: the all-time window
    /// is one nothing else ever asks for.
    ///
    /// Expected behaviour: one sync step fills the keys the screens read for
    /// every sport family present, including the Run gap variant.
    mod curves {
        use super::*;
        use crate::governor::{Governor, NoopPolicy};
        use crate::persistence::bodies::CurveKind;
        use crate::persistence::with_persistent_engine;
        use crate::types::ActivityMetrics;

        fn transport_to(base: String) -> Transport {
            let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
            Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
        }

        fn metric(id: &str, sport: &str) -> ActivityMetrics {
            ActivityMetrics {
                activity_id: id.to_string(),
                name: format!("{} {}", sport, id),
                date: 1_700_000_000,
                distance: 1000.0,
                moving_time: 600,
                elapsed_time: 600,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: sport.to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }
        }

        fn library_of(sports: &[&str]) {
            let metrics = sports
                .iter()
                .enumerate()
                .map(|(i, sport)| metric(&format!("a{i}"), sport))
                .collect::<Vec<_>>();
            with_persistent_engine(move |engine| {
                engine.set_activity_metrics(metrics).expect("store metrics");
            })
            .expect("engine");
        }

        fn stored(kind: CurveKind, sport: &str, days: i64, gap: bool) -> Option<String> {
            with_persistent_engine(|engine| engine.get_stored_curve(kind, sport, days, gap))
                .expect("engine")
                .expect("read")
                .map(|curve| curve.raw)
        }

        fn never_cancelled() -> impl Fn() -> bool + Sync {
            || false
        }

        #[test]
        fn a_synced_run_curve_records_one_snapshot_on_its_end_date() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Run"]);

            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/pace-curves.json")
                    .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
                then.status(200).json_body(json!({"list": [{
                    "id": "42d",
                    "end_date_local": "2026-08-20T18:30:00",
                    "days": 42,
                    "paceModels": [{"type": "CS", "criticalSpeed": 4.2,
                                    "dPrime": 180, "r2": 0.97}]
                }]}));
            });
            server.mock(|when, then| {
                when.method(GET);
                then.status(200).json_body(json!({"list": []}));
            });

            let transport = transport_to(server.base_url());
            for _ in 0..2 {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            }

            with_persistent_engine(|engine| {
                let (count, date, speed, d_prime, r2): (i64, i64, f64, f64, f64) = engine
                    .db
                    .query_row(
                        "SELECT COUNT(*), date, critical_speed, d_prime, r2
                         FROM pace_history WHERE sport_type = 'Run' AND window_days = 42",
                        [],
                        |row| {
                            Ok((
                                row.get(0)?,
                                row.get(1)?,
                                row.get(2)?,
                                row.get(3)?,
                                row.get(4)?,
                            ))
                        },
                    )
                    .expect("snapshot");
                assert_eq!(count, 1);
                assert_eq!(date, 1_787_184_000);
                assert_eq!((speed, d_prime, r2), (4.2, 180.0, 0.97));
                assert_eq!(engine.get_pace_trend("Run").latest_pace, Some(4.2));
            })
            .expect("engine");
            restore_service();
        }

        #[test]
        fn variant_sports_sync_canonical_pace_snapshots() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["TrailRun", "OpenWaterSwim"]);

            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/pace-curves.json")
                    .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
                then.status(200).json_body(json!({"list": [{
                    "id": "42d",
                    "end_date_local": "2026-08-20T18:30:00",
                    "days": 42,
                    "paceModels": [{"type": "CS", "criticalSpeed": 4.2,
                                    "dPrime": 180, "r2": 0.97}]
                }]}));
            });
            server.mock(|when, then| {
                when.method(GET);
                then.status(200).json_body(json!({"list": []}));
            });

            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(
                    transport_to(server.base_url()),
                    "i1",
                ),
                &never_cancelled(),
            ))
            .expect("variant sweep");

            with_persistent_engine(|engine| {
                for sport in ["Run", "Swim"] {
                    let count: i64 = engine
                        .db
                        .query_row(
                            "SELECT COUNT(*) FROM pace_history
                             WHERE sport_type = ?1 AND window_days = 42",
                            [sport],
                            |row| row.get(0),
                        )
                        .expect("snapshot count");
                    assert_eq!(count, 1, "{sport} variant must leave one snapshot");
                }
            })
            .expect("engine");
            restore_service();
        }

        fn day(text: &str) -> chrono::NaiveDate {
            chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").expect("date")
        }

        /// An activity of `sport` starting at noon local on `date`.
        fn on_day(id: &str, sport: &str, date: &str) -> ActivityMetrics {
            let mut row = metric(id, sport);
            row.date = start_date_to_timestamp(Some(&format!("{date}T12:00:00"))).expect("date");
            row
        }

        /// Every key and window stored as fetched on `fetched` (local), with the
        /// body's window ending that day, and no arrival newer than the fetch.
        fn engine_fetched_on(rows: Vec<ActivityMetrics>, fetched: &str) -> PersistentEngine {
            let mut engine = PersistentEngine::in_memory().expect("engine");
            engine.set_activity_metrics(rows).expect("metrics");
            for &key in CURVE_KEYS {
                for &days in CURVE_DAYS {
                    let body = json!({"list": [{
                        "days": days,
                        "start_date_local": format!("{fetched}T00:00:00"),
                        "end_date_local": format!("{fetched}T00:00:00"),
                    }]});
                    engine
                        .set_curve_body(key.kind, key.sport, days, key.gap, &body.to_string())
                        .expect("store curve");
                }
            }
            engine
        }

        fn due(engine: &PersistentEngine, today: &str) -> Vec<(&'static str, bool, i64)> {
            curve_requests_on(engine, day(today))
                .expect("plan")
                .iter()
                .map(|(key, days)| (key.sport, key.gap, *days))
                .collect()
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_activity_leaving_a_bounded_window_owes_that_window_only() {
            let engine = engine_fetched_on(
                vec![
                    on_day("old", "VirtualRide", "2026-09-24"),
                    on_day("new", "Ride", "2026-09-30"),
                ],
                "2026-10-01",
            );
            // The window ending on the 1st holds 09-24 (days = 7); the one
            // ending on the 2nd starts at 09-25.
            assert_eq!(due(&engine, "2026-10-01"), vec![]);
            assert_eq!(due(&engine, "2026-10-02"), vec![("Ride", false, 7)]);
            assert_eq!(due(&engine, "2026-10-03"), vec![("Ride", false, 7)]);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_window_with_no_activity_to_leave_owes_nothing() {
            // (label, activity day, day the family was fetched, day it is read)
            let cases = [
                (
                    "a_day_with_an_activity_does_not_reowe_the_all_time_window_the_next_day",
                    "2026-10-01",
                    "2026-10-01",
                    "2026-10-02",
                ),
                (
                    "a_rollover_that_moves_no_activity_across_an_edge_owes_nothing",
                    "2026-09-30",
                    "2026-10-01",
                    "2026-10-05",
                ),
                (
                    "a_family_with_no_activity_in_either_window_owes_nothing",
                    "2020-01-01",
                    "2026-10-01",
                    "2026-12-31",
                ),
            ];
            for (label, day, fetched, read_on) in cases {
                let engine = engine_fetched_on(vec![on_day("a", "Ride", day)], fetched);
                assert_eq!(due(&engine, read_on), vec![], "{label}");
            }
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_last_in_window_activity_leaving_owes_the_window() {
            let engine = engine_fetched_on(vec![on_day("a", "Ride", "2026-09-28")], "2026-10-01");
            assert_eq!(due(&engine, "2026-10-05"), vec![]);
            assert_eq!(due(&engine, "2026-10-06"), vec![("Ride", false, 7)]);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn several_crossings_over_an_offline_gap_owe_each_window_crossed() {
            let engine = engine_fetched_on(
                vec![
                    on_day("a", "Ride", "2026-09-20"),
                    on_day("b", "Ride", "2026-08-20"),
                ],
                "2026-10-01",
            );
            // By the 25th, 09-20 has left the 30-day window and 08-20 the
            // 42-day one, while 90 days still holds both.
            assert_eq!(
                due(&engine, "2026-10-25"),
                vec![("Ride", false, 30), ("Ride", false, 42)]
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_family_with_no_activity_in_either_window_owes_nothing() {
            let engine = engine_fetched_on(vec![on_day("a", "Ride", "2020-01-01")], "2026-10-01");
            assert_eq!(due(&engine, "2026-12-31"), vec![]);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn run_and_swim_variants_cross_on_their_own_keys() {
            let engine = engine_fetched_on(
                vec![
                    on_day("r", "TrailRun", "2026-09-24"),
                    on_day("s", "OpenWaterSwim", "2026-09-24"),
                ],
                "2026-10-01",
            );
            assert_eq!(
                due(&engine, "2026-10-02"),
                vec![("Run", false, 7), ("Run", true, 7), ("Swim", false, 7),]
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_body_window_end_decides_the_fetched_day_not_the_utc_fetch_stamp() {
            // The fetch stamp reads as 2026-10-01 in UTC, but the window the
            // server drew ended on the 30th local.
            let engine = engine_fetched_on(vec![on_day("a", "Ride", "2026-09-23")], "2026-09-30");
            engine
                .db
                .execute(
                    "UPDATE curve_bodies SET updated_at = ?1",
                    [start_date_to_timestamp(Some("2026-10-01T00:30:00")).expect("stamp")],
                )
                .expect("restamp");
            // Window ending 09-30 holds 09-23; ending 10-01 does not.
            assert_eq!(due(&engine, "2026-09-30"), vec![]);
            assert_eq!(due(&engine, "2026-10-01"), vec![("Ride", false, 7)]);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_listed_contributor_outside_the_local_slice_counts_as_an_edge_crossing() {
            let mut engine = PersistentEngine::in_memory().expect("engine");
            engine
                .set_activity_metrics(vec![on_day("local", "Ride", "2026-09-30")])
                .expect("metrics");
            let body = json!({
                "list": [{"days": 7, "end_date_local": "2026-10-01T00:00:00"}],
                "activities": {"far": {"id": "far", "start_date_local": "2026-09-25T08:00:00"}},
            });
            engine
                .set_curve_body(CurveKind::Power, "Ride", 7, false, &body.to_string())
                .expect("store");
            let others = |engine: &PersistentEngine, today| -> Vec<i64> {
                curve_requests_on(engine, day(today))
                    .expect("plan")
                    .iter()
                    .filter(|(key, days)| key.sport == "Ride" && *days == 7)
                    .map(|(_, days)| *days)
                    .collect()
            };
            assert_eq!(others(&engine, "2026-10-01"), Vec::<i64>::new());
            assert_eq!(others(&engine, "2026-10-02"), Vec::<i64>::new());
            assert_eq!(others(&engine, "2026-10-03"), vec![7]);
        }

        #[test]
        fn a_curve_never_fetched_is_always_requested() {
            let mut engine = PersistentEngine::in_memory().expect("engine");
            engine
                .set_activity_metrics(vec![on_day("a", "Ride", "2026-09-30")])
                .expect("metrics");
            assert_eq!(
                due(&engine, "2026-10-01")
                    .iter()
                    .filter(|(sport, ..)| *sport == "Ride")
                    .count(),
                CURVE_DAYS.len()
            );
        }

        #[test]
        fn test_sync_curves_refreshes_a_window_an_activity_left_and_then_settles() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            let today = chrono::Local::now().date_naive();
            let edge = (today - chrono::Duration::days(8)).to_string();
            let stored_edge = edge.clone();
            with_persistent_engine(move |engine| {
                engine
                    .set_activity_metrics(vec![on_day("edge", "Ride", &stored_edge)])
                    .expect("store metrics");
            })
            .expect("engine");

            let server = MockServer::start();
            let mut power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
            };

            sync().expect("first sweep");
            power.assert_calls(1);
            power.delete();

            // Two days later the 8-day-old activity has left the 7-day window
            // it was in at the fetch, and no other window moved.
            stored_so_far_ago(2 * 86_400);
            let mut failing = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride")
                    .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
                then.status(500);
            });
            sync().expect_err("the refresh fails");
            assert!(failing.calls() >= 1, "the 7-day refresh was attempted");
            failing.delete();

            let refreshed = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            sync().expect("the failed refresh is still owed");
            refreshed.assert_calls(1);
            sync().expect("settled");
            refreshed.assert_calls(1);
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn plain_and_variant_sports_plan_one_canonical_pace_curve_each() {
            let mut engine = PersistentEngine::in_memory().expect("engine");
            engine
                .set_activity_metrics(
                    ["Run", "TrailRun", "Swim", "OpenWaterSwim"]
                        .iter()
                        .enumerate()
                        .map(|(i, sport)| metric(&format!("a{i}"), sport))
                        .collect(),
                )
                .expect("metrics");
            let requests = curve_requests(&engine).expect("curve plan");
            for sport in ["Run", "Swim"] {
                assert_eq!(
                    requests
                        .iter()
                        .filter(|(key, days)| {
                            key.kind == CurveKind::Pace
                                && key.sport == sport
                                && *days == 42
                                && !key.gap
                        })
                        .count(),
                    1,
                    "{sport} family must have one canonical snapshot request"
                );
            }
        }

        #[test]
        fn every_window_the_screens_can_ask_for_is_fetched_for_every_sport() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Ride", "Swim"]);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/power-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });
            let pace = server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/pace-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });

            let transport = transport_to(server.base_url());
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");

            power.assert_calls(1);
            pace.assert_calls(1);

            assert!(
                stored(CurveKind::Power, "Ride", ALL_TIME_CURVE_DAYS, false).is_some(),
                "Best Efforts All-time is the window nothing else fetches"
            );
            assert!(stored(CurveKind::Pace, "Swim", 42, false).is_some());
            restore_service();
        }

        #[test]
        fn running_takes_the_gradient_adjusted_pace_as_a_row_of_its_own() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Run"]);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/power-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });
            let gap = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/pace-curves.json")
                    .query_param("gap", "true");
                then.status(200)
                    .json_body(json!({"list": [{"id": "42d", "distance": [400], "values": [90]}]}));
            });
            server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/pace-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });

            let transport = transport_to(server.base_url());
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");

            gap.assert_calls(1);
            power.assert_calls(0);
            assert!(
                stored(CurveKind::Pace, "Run", 42, true).is_some(),
                "the gap row is separate, and a switch flipped offline reads it"
            );
            assert!(stored(CurveKind::Pace, "Run", 42, false).is_some());
            restore_service();
        }

        #[test]
        fn test_sync_curves_fetches_ride_power_for_virtual_ride() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["VirtualRide", "GravelRide", "Walk", "WeightTraining"]);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let pace = server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/pace-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });

            let transport = transport_to(server.base_url());
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");

            power.assert_calls(1);
            pace.assert_calls(0);
            assert!(stored(CurveKind::Power, "Ride", ALL_TIME_CURVE_DAYS, false).is_some());
            restore_service();
        }

        /// Store an activity the way a page write does, metrics and body
        /// together, so its body's `updated_at` is when it arrived here.
        fn arrive(id: &str, sport: &str, date: i64) {
            let mut row = metric(id, sport);
            row.date = date;
            let id = id.to_string();
            with_persistent_engine(move |engine| {
                engine
                    .set_activity_metrics(vec![row])
                    .expect("store metrics");
                engine
                    .upsert_activity_bodies(&[(id, date, "{}".to_string())])
                    .expect("store body");
            })
            .expect("engine");
        }

        /// Move every stored curve's fetch and every stored body's arrival
        /// back, as if all of it happened that long before now. Answers the
        /// 42-day Ride power curve's fetch after the move.
        fn stored_so_far_ago(secs: i64) -> i64 {
            with_persistent_engine(move |engine| {
                for table in ["curve_bodies", "activity_bodies"] {
                    engine
                        .db
                        .execute(
                            &format!("UPDATE {table} SET updated_at = updated_at - ?1"),
                            [secs],
                        )
                        .expect("move back");
                }
                engine
                    .get_stored_curve(CurveKind::Power, "Ride", 42, false)
                    .expect("read curve")
                    .expect("stored curve")
                    .fetched_at as i64
            })
            .expect("engine")
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn test_sync_curves_waits_for_newer_family_activity() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive("old", "VirtualRide", 1_700_000_000);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);
            sync();
            power.assert_calls(1);

            let fetched_at = stored_so_far_ago(3600);
            sync();
            power.assert_calls(1);

            arrive("newer", "GravelRide", fetched_at + 1);
            sync();
            power.assert_calls(2);
            sync();
            power.assert_calls(2);
            restore_service();
        }

        fn ride_power_sweep_hits(retype_to: &str) -> usize {
            let _dir = init_global_engine();
            arrive("a", "Ride", 1_700_000_000);
            arrive("b", "Ride", 1_700_000_100);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/pace-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);
            stored_so_far_ago(60);
            arrive("b", retype_to, 1_700_000_100);
            sync();
            let hits = power.calls();
            restore_service();
            hits
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_activity_retyped_across_or_within_its_family_sweeps_the_power_curve_twice() {
            // (label, type the second activity is retyped to)
            let cases = [
                (
                    "an_activity_retyped_out_of_its_family_refetches_the_old_family",
                    "Run",
                ),
                (
                    "an_activity_retyped_within_its_family_adds_no_extra_sweep",
                    "VirtualRide",
                ),
            ];
            let _guard = serial_global_state();
            for (label, retype_to) in cases {
                assert_eq!(ride_power_sweep_hits(retype_to), 2, "{label}");
            }
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_upload_dated_before_the_last_sweep_refetches_its_family() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive("old", "VirtualRide", 1_700_000_000);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);

            // Started an hour before the last sweep, uploaded after it: a
            // late file, or any start within the offset of an athlete west of
            // UTC, whose local start time reads as earlier than the fetch.
            let fetched_at = stored_so_far_ago(60);
            sync();
            power.assert_calls(1);
            arrive("late", "Ride", fetched_at - 3600);
            sync();
            power.assert_calls(2);
            sync();
            power.assert_calls(2);
            restore_service();
        }

        #[test]
        fn a_reprocessed_activity_refetches_its_family() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive("ride", "Ride", 1_700_000_000);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);

            // Its `icu_sync_date` moved, so the page write stores the same
            // activity again under its old start time.
            stored_so_far_ago(60);
            sync();
            power.assert_calls(1);
            arrive("ride", "Ride", 1_700_000_000);
            sync();
            power.assert_calls(2);
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn opening_a_held_activity_online_refetches_no_curve() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive("ride", "Ride", 1_700_000_000);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);

            // The detail body replaces the list row, but nothing arrived: the
            // server's curves already counted this ride.
            stored_so_far_ago(60);
            with_persistent_engine(|engine| {
                engine
                    .store_activity_detail_body(
                        "ride",
                        1_700_000_000,
                        r#"{"id":"ride","type":"Ride"}"#,
                    )
                    .expect("store detail");
            })
            .expect("engine");
            sync();
            power.assert_calls(1);
            restore_service();
        }

        /// Store an activity the census can name, as the page write and the
        /// track write leave one: metrics, body and an `activities` row
        /// carrying its intervals.icu id.
        fn arrive_upstream(id: &str, sport: &str) {
            arrive(id, sport, 1_700_000_000);
            let (id, sport) = (id.to_string(), sport.to_string());
            with_persistent_engine(move |engine| {
                engine
                    .db
                    .execute(
                        "INSERT INTO activities
                         (id, intervals_id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                         VALUES (?1, ?1, ?2, 0, 0, 0, 0, 1700000000)",
                        rusqlite::params![id, sport],
                    )
                    .expect("store track row");
            })
            .expect("engine");
        }

        fn reconcile(census: &[&str]) -> Vec<String> {
            let census = census.iter().map(|id| id.to_string()).collect::<Vec<_>>();
            with_persistent_engine(move |engine| {
                engine.reconcile_against_census(&census, "2099-01-01")
            })
            .expect("engine")
        }

        /// Scenario: the athlete deletes a ride with a bogus power spike on
        /// intervals.icu. The census removes it here, but a removal only
        /// lowers the family's newest arrival, so the sweep kept the stored
        /// curve, spike and all, until another ride arrived.
        ///
        /// Expected behaviour: the removal refetches its own family's curves
        /// once, and leaves every other family's alone.
        #[test]
        fn an_activity_removed_upstream_refetches_its_family() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive_upstream("kept", "Ride");
            arrive_upstream("gone", "VirtualRide");
            arrive_upstream("run", "Run");

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let pace = server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/pace-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);
            pace.assert_calls(2);

            stored_so_far_ago(60);
            assert_eq!(reconcile(&["kept", "run"]), vec!["gone".to_string()]);
            sync();
            power.assert_calls(2);
            pace.assert_calls(2);
            sync();
            power.assert_calls(2);
            restore_service();
        }

        /// The family's last activity leaves upstream. The stored curve still
        /// draws its efforts, so the sweep asks the server once more, though
        /// the library now holds nothing of that sport.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn removing_a_familys_last_activity_refetches_its_curves() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive_upstream("gone", "Ride");
            arrive_upstream("run", "Run");

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/pace-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);

            stored_so_far_ago(60);
            assert_eq!(reconcile(&["run"]), vec!["gone".to_string()]);
            sync();
            power.assert_calls(2);
            sync();
            power.assert_calls(2);
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_census_that_removes_nothing_refetches_no_curve() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive_upstream("kept", "Ride");

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);

            stored_so_far_ago(60);
            assert!(reconcile(&["kept"]).is_empty());
            sync();
            power.assert_calls(1);
            restore_service();
        }

        /// Scenario: the athlete deletes an indoor ride on intervals.icu. It
        /// has no GPS, so no `activities` row, and the census never saw it:
        /// the family's curves kept its efforts for good.
        ///
        /// Expected behaviour: the census removes it and the sweep refetches
        /// its family once.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_trackless_activity_removed_upstream_refetches_its_family() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive_upstream("kept", "Ride");
            arrive("trainer", "VirtualRide", 1_700_000_000);

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);

            stored_so_far_ago(60);
            assert_eq!(reconcile(&["kept"]), vec!["trainer".to_string()]);
            sync();
            power.assert_calls(2);
            sync();
            power.assert_calls(2);
            restore_service();
        }

        /// The only ride a section was cut from leaves upstream. The row stays
        /// for the section, and the family's curves are refetched once all the
        /// same, not on every census that finds it gone again.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_departure_kept_for_its_section_refetches_its_family_once() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            arrive_upstream("gone", "Ride");
            arrive_upstream("kept", "Ride");
            with_persistent_engine(|engine| {
                engine
                    .db
                    .execute(
                        "INSERT INTO sections
                             (id, name, sport_type, section_type, polyline_blob,
                              distance_meters, visit_count, created_at, source_activity_id,
                              start_index, end_index, bounds_min_lat, bounds_max_lat,
                              bounds_min_lng, bounds_max_lng)
                         VALUES ('s1', 'Section 1', 'Ride', 'custom', x'', 1000.0, 1,
                                 datetime('now'), 'gone', 0, 0, 0, 0, 0, 0)",
                        [],
                    )
                    .expect("store section");
            })
            .expect("engine");

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride");
                then.status(200).json_body(json!({"list": []}));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
                .expect("the sweep");
            };

            sync();
            power.assert_calls(1);

            stored_so_far_ago(60);
            assert!(reconcile(&["kept"]).is_empty());
            sync();
            power.assert_calls(2);

            // The next census finds it gone again, after the refetch.
            stored_so_far_ago(60);
            with_persistent_engine(|engine| {
                engine
                    .db
                    .execute(
                        "UPDATE settings SET value = CAST(value AS INTEGER) - 60
                         WHERE key LIKE '__curve_removed_at:%'",
                        [],
                    )
                    .expect("move stamps back");
            })
            .expect("engine");
            assert!(reconcile(&["kept"]).is_empty());
            sync();
            power.assert_calls(2);
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_empty_library_asks_for_nothing() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();

            let server = MockServer::start();
            let any = server.mock(|when, then| {
                when.method(GET);
                then.status(200).json_body(json!({"list": []}));
            });

            let transport = transport_to(server.base_url());
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");

            any.assert_calls(0);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_cancelled_sweep_stops_rather_than_finishing_the_sports() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Ride"]);

            let server = MockServer::start();
            let any = server.mock(|when, then| {
                when.method(GET);
                then.status(200).json_body(json!({"list": []}));
            });

            let transport = transport_to(server.base_url());
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &|| true,
            ))
            .expect("the sweep");

            any.assert_calls(0);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_refused_credential_ends_the_sweep_rather_than_being_carried() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Ride"]);

            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET);
                then.status(401);
            });

            let transport = transport_to(server.base_url());
            let outcome = crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ));

            assert!(
                matches!(outcome, Err(NetError::Unauthorized)),
                "a dead credential is terminal, not one more failed window"
            );
        }

        /// A Ride answer to every window at once, ending `today`, as the server
        /// sends one: no entry for the week, which held no ride. One ride 20
        /// days back holds every point of the bounded windows, one 100 days
        /// back is listed but holds no point, and one in 2020 holds the
        /// all-time hour.
        fn every_window_but_the_week(today: chrono::NaiveDate) -> serde_json::Value {
            let ago = |days: i64| (today - chrono::Duration::days(days)).to_string();
            let mut list: Vec<serde_json::Value> = [30, 42, 90, 180, 365]
                .iter()
                .map(|&days| {
                    json!({
                        "id": format!("{days}d"),
                        "days": days + 1,
                        "start_date_local": format!("{}T00:00:00", ago(days)),
                        "end_date_local": format!("{today}T00:00:00"),
                        "secs": [5, 3600],
                        "values": [700, 250],
                        "activity_id": ["recent", "recent"],
                    })
                })
                .collect();
            list.push(json!({
                "id": "all",
                "days": 2000,
                "start_date_local": "1986-01-01",
                "end_date_local": format!("{today}T23:59:59"),
                "secs": [5, 3600],
                "values": [700, 280],
                "activity_id": ["recent", "old"],
            }));
            json!({
                "list": list,
                "activities": {
                    "recent": {"id": "recent", "start_date_local": format!("{}T09:00:00", ago(20))},
                    "spring": {"id": "spring", "start_date_local": format!("{}T09:00:00", ago(100))},
                    "old": {"id": "old", "start_date_local": "2020-03-01T09:00:00"},
                },
            })
        }

        fn listed(raw: &str) -> BTreeSet<String> {
            let body: serde_json::Value = serde_json::from_str(raw).expect("stored body");
            body["activities"]
                .as_object()
                .expect("activities")
                .keys()
                .cloned()
                .collect()
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_key_owing_every_window_asks_them_in_one_request_and_stores_each() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Ride"]);
            let today = chrono::Local::now().date_naive();

            let server = MockServer::start();
            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("type", "Ride")
                    .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
                then.status(200).json_body(every_window_but_the_week(today));
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
            };

            sync().expect("the sweep");
            power.assert_calls(1);

            for &days in CURVE_DAYS {
                assert!(
                    stored(CurveKind::Power, "Ride", days, false).is_some(),
                    "the {days}-day window is stored, not owed"
                );
            }
            assert_eq!(
                stored(CurveKind::Power, "Ride", 7, false).as_deref(),
                Some(r#"{"list":[],"activities":{}}"#),
                "a window the answer leaves out is what a lone request for it returns"
            );
            let month = stored(CurveKind::Power, "Ride", 30, false).expect("30 days");
            let month_body: serde_json::Value = serde_json::from_str(&month).expect("json");
            assert_eq!(month_body["list"].as_array().map(Vec::len), Some(1));
            assert_eq!(month_body["list"][0]["id"], "30d");
            assert_eq!(listed(&month), BTreeSet::from(["recent".to_string()]));
            assert_eq!(
                listed(&stored(CurveKind::Power, "Ride", 180, false).expect("180 days")),
                BTreeSet::from(["recent".to_string(), "spring".to_string()]),
                "a listed activity inside the window stays listed though it holds no point"
            );
            assert_eq!(
                listed(&stored(CurveKind::Power, "Ride", ALL_TIME_CURVE_DAYS, false).expect("all")),
                BTreeSet::from([
                    "old".to_string(),
                    "recent".to_string(),
                    "spring".to_string()
                ]),
            );

            sync().expect("settled");
            power.assert_calls(1);
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_failed_request_for_a_key_stores_none_of_its_windows_and_owes_them_all() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Ride"]);
            let today = chrono::Local::now().date_naive();

            let server = MockServer::start();
            let mut failing = server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/power-curves.json");
                then.status(500);
            });
            let transport = transport_to(server.base_url());
            let sync = || {
                crate::runtime::block_on(sync_curves(
                    crate::persistence::engine_install(),
                    &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                    &never_cancelled(),
                ))
            };

            sync().expect_err("a failed request is not a completed step");
            for &days in CURVE_DAYS {
                assert!(stored(CurveKind::Power, "Ride", days, false).is_none());
            }
            failing.delete();

            let power = server.mock(|when, then| {
                when.method(GET)
                    .path("/athlete/i1/power-curves.json")
                    .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
                then.status(200).json_body(every_window_but_the_week(today));
            });
            sync().expect("the retry");
            power.assert_calls(1);
            for &days in CURVE_DAYS {
                assert!(stored(CurveKind::Power, "Ride", days, false).is_some());
            }
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_answer_that_is_not_a_window_list_stores_nothing() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Ride"]);

            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/power-curves.json");
                then.status(200)
                    .json_body(json!({"list": [{"secs": [5], "values": [700]}]}));
            });
            let transport = transport_to(server.base_url());
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect_err("an entry naming no window cannot be filed under one");
            for &days in CURVE_DAYS {
                assert!(stored(CurveKind::Power, "Ride", days, false).is_none());
            }
            restore_service();
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn one_key_that_fails_does_not_cost_the_others_their_bodies() {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["Ride", "Swim"]);

            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/power-curves.json");
                then.status(500);
            });
            server.mock(|when, then| {
                when.method(GET).path("/athlete/i1/pace-curves.json");
                then.status(200).json_body(json!({"list": []}));
            });

            let transport = transport_to(server.base_url());
            let outcome = crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ));

            assert!(outcome.is_err(), "a failed key is not a completed step");
            assert!(
                stored(CurveKind::Pace, "Swim", 42, false).is_some(),
                "the key that landed is still on disk"
            );
            assert!(stored(CurveKind::Power, "Ride", 42, false).is_none());
            restore_service();
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_write_that_fails_announces_nothing() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let recorder = Bodies::record();

        crate::runtime::block_on(store_body(
            crate::persistence::engine_install(),
            "fixture",
            String::new(),
            |_engine| Err(rusqlite::Error::InvalidQuery),
        ));
        observer::flush();

        assert!(
            recorder.seen().is_empty(),
            "a store that failed left nothing for a woken reader to find"
        );
        crate::objects::observer::flush();
        set_observer(None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_landing_announces_once() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let recorder = Bodies::record();

        crate::runtime::block_on(store_body(
            crate::persistence::engine_install(),
            "fixture",
            "f1".into(),
            |_engine| Ok(()),
        ));
        crate::runtime::block_on(store_body(
            crate::persistence::engine_install(),
            "fixture",
            "f2".into(),
            |_engine| Ok(()),
        ));
        observer::flush();

        assert_eq!(recorder.seen(), vec!["fixture:f1", "fixture:f2"]);
        crate::objects::observer::flush();
        set_observer(None);
    }
}

/// Scenario: a write is refused with 401 and the foreign caller polls the
/// returned future itself, on a thread that is not a tokio context.
///
/// Expected behaviour: the confirmation reaches the profile, the session parks,
/// and the caller gets an `Unauthorized` outcome rather than a panic.
#[cfg(test)]
mod write_auth_tests {
    use super::*;
    use crate::poison::Recover;
    use crate::test_globals::serial_global_state;
    use httpmock::prelude::*;

    fn aim_service_at(server: &MockServer) {
        *SYNC_SERVICE.base_url.lock_recover() = server.base_url();
        SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "k".into(), "i1".into());
    }

    fn restore_service() {
        SYNC_SERVICE.clear_credentials();
        SYNC_SERVICE.finish(SyncState::Idle, None, false);
        *SYNC_SERVICE.base_url.lock_recover() = crate::net::LIVE_BASE_URL.to_string();
    }

    /// Run the call the way uniffi's foreign executor does: on a plain thread
    /// that polls the future itself with no tokio runtime entered, so anything
    /// reaching the reactor inline panics instead of working.
    fn off_the_runtime<F>(call: F) -> FfiCallOutcome
    where
        F: FnOnce() -> FfiCallOutcome + Send + 'static,
    {
        std::thread::spawn(call)
            .join()
            .expect("the write panicked instead of reporting the refusal")
    }

    /// Scenario: a sign-in lands between the app's owner check and the post,
    /// so the credential the engine holds belongs to a different athlete than
    /// the one the ride was recorded for.
    ///
    /// Expected behaviour: both posting calls refuse before any request leaves.
    #[test]
    fn a_post_for_another_athlete_is_refused_before_it_is_sent() {
        let _guard = serial_global_state();
        let server = MockServer::start();
        let any = server.mock(|when, then| {
            when.any_request();
            then.status(200).json_body(serde_json::json!({"id": "x"}));
        });
        aim_service_at(&server);

        let upload = futures::executor::block_on(send_activity_file(
            Some("i2".into()),
            "/nowhere.fit".into(),
            "ride.fit".into(),
            UploadFields {
                external_id: "ride".into(),
                ..Default::default()
            },
        ));
        let manual = futures::executor::block_on(send_manual_activity(
            Some("i2".into()),
            ManualActivityBody {
                activity_type: "Ride".into(),
                name: "Spin".into(),
                start_date_local: "2026-01-01T07:00:00".into(),
                elapsed_time: 3600,
                moving_time: None,
                distance: None,
                total_elevation_gain: None,
                average_heartrate: None,
                description: None,
                trainer: false,
                commute: false,
                external_id: None,
            },
        ));

        assert_eq!(upload.kind, FfiCallKind::OtherAthlete);
        assert_eq!(manual.kind, FfiCallKind::OtherAthlete);
        any.assert_calls(0);
        restore_service();
    }

    /// Scenario: the account changes between the upload and its follow-ups.
    /// Expected behaviour: the read-back and the effort for the other athlete's
    /// ride are refused before any request leaves.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_read_back_or_effort_for_another_athlete_is_refused_before_it_is_sent() {
        let _guard = serial_global_state();
        let server = MockServer::start();
        let any = server.mock(|when, then| {
            when.any_request();
            then.status(200).json_body(serde_json::json!({"id": "x"}));
        });
        aim_service_at(&server);

        let read = futures::executor::block_on(read_back_activity(Some("i2".into()), "a9".into()));
        let effort =
            futures::executor::block_on(send_activity_rpe(Some("i2".into()), "a9".into(), 7));

        assert_eq!(read.kind, FfiCallKind::OtherAthlete);
        assert_eq!(effort.kind, FfiCallKind::OtherAthlete);
        any.assert_calls(0);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_post_for_the_held_athlete_or_an_unstamped_ride_is_not_refused() {
        assert!(athlete_mismatch("i1", Some("i1")).is_none());
        assert!(athlete_mismatch("i1", None).is_none());
        assert!(athlete_mismatch("i1", Some("i2")).is_some());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_confirmed_refusal_parks_the_session_when_polled_off_the_runtime() {
        let _guard = serial_global_state();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/a9");
            then.status(401);
        });
        let profile = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(401);
        });
        aim_service_at(&server);

        let outcome =
            off_the_runtime(|| futures::executor::block_on(read_back_activity(None, "a9".into())));

        assert_eq!(outcome.kind, FfiCallKind::Unauthorized);
        profile.assert();
        assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::AuthExpired);
        restore_service();
    }

    /// Scenario: a token expires while a sync is running. An on-demand fetch
    /// confirms the 401 and parked the service by calling `finish`, which
    /// releases the running slot. A second sync then started on the dead
    /// token, and the first sync's own tail wrote `Idle` over `AuthExpired`,
    /// so the athlete was never told the session was gone.
    ///
    /// Expected behaviour: the park is a latch. It survives the running
    /// sync's own terminal transition, and nothing new begins behind it until
    /// a credential is set or cleared.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_park_survives_the_running_syncs_own_finish() {
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin(), "a sync is running");

        svc.park_auth_expired_now();
        assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
        assert!(
            !svc.try_begin(),
            "nothing new starts on a credential already rejected"
        );

        // The run that was already going reaches its own end and reports it.
        svc.finish(SyncState::Idle, None, true);
        assert_eq!(
            svc.snapshot().state,
            SyncState::AuthExpired,
            "the parked state is not overwritten by the tail of the run it interrupted"
        );
        assert_eq!(
            svc.snapshot().last_error_reason,
            Some(FfiSyncErrorReason::Unauthorized)
        );
        assert!(!svc.try_begin(), "still parked after the run ended");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_re_auth_releases_the_park_and_a_sign_out_does_too() {
        for sign_out in [false, true] {
            let svc = SyncService::new();
            svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
            assert!(svc.try_begin());
            svc.park_auth_expired_now();
            svc.finish(SyncState::Idle, None, true);
            assert!(!svc.try_begin());

            if sign_out {
                svc.clear_credentials();
            }
            svc.set_credentials(AuthKind::ApiKey, "fresh".into(), "i1".into());

            assert!(
                svc.try_begin(),
                "a credential the athlete just gave is not the one that was rejected"
            );
            assert_eq!(svc.snapshot().state, SyncState::Syncing);
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unconfirmed_refusal_leaves_the_session_standing() {
        let _guard = serial_global_state();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/a9");
            then.status(401);
        });
        let profile = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200).body("{}");
        });
        aim_service_at(&server);

        let outcome =
            off_the_runtime(|| futures::executor::block_on(read_back_activity(None, "a9".into())));

        assert_eq!(outcome.kind, FfiCallKind::Unauthorized);
        profile.assert();
        assert_ne!(SYNC_SERVICE.snapshot().state, SyncState::AuthExpired);
        restore_service();
    }
}

#[cfg(test)]
mod metrics_repair_tests {
    use super::*;
    use crate::test_globals::serial_global_state;
    use httpmock::prelude::*;
    use serde_json::json;

    fn transport_to(base: String) -> Transport {
        let governor = std::sync::Arc::new(crate::governor::Governor::new(
            1000,
            Box::new(crate::governor::NoopPolicy),
        ));
        Transport::with_governor(base, AuthMethod::ApiKey("k"), governor).unwrap()
    }

    #[test]
    fn a_detail_body_stores_metrics_with_preferred_power() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("detail_metrics.db");
        let body = json!({
            "id": "upstream-77",
            "name": "Indoor Ride",
            "type": "Ride",
            "start_date_local": "2026-01-02T08:00:00",
            "moving_time": 3600,
            "average_watts": 205,
            "icu_average_watts": 212
        })
        .to_string();

        let row = crate::persistence::with_persistent_engine(|engine| {
            engine
                .store_activity_detail_body("local-77", 1_767_340_800, &body)
                .expect("detail body");
            engine.activity_metrics.get("local-77").cloned()
        })
        .expect("engine")
        .expect("detail metrics");

        assert_eq!(row.avg_power, Some(212));
        assert_eq!(row.activity_id, "local-77");
    }

    /// Scenario: `sync_activity_window` writes the bodies and the metrics rows
    /// in one closure and only warns when the metrics write fails, so an
    /// activity can end up with a body and no metrics row. It is then absent
    /// from every aggregate that reads `activity_metrics`, which is the whole
    /// Health tab.
    ///
    /// Expected behaviour: the repair reads the bodies nothing holds metrics
    /// for and fills them from the stored payload, once per sync.
    #[test]
    fn a_body_stored_without_its_metrics_is_repaired_from_the_payload() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("metrics_repair.db");
        let raw = json!({
            "id": "i-77",
            "name": "Morning Ride",
            "type": "Ride",
            "start_date_local": "2026-01-02T08:00:00",
            "distance": 24_000.0,
            "moving_time": 3_600,
            "elapsed_time": 3_900,
            "total_elevation_gain": 310.0,
            "average_heartrate": 142.4,
            "icu_average_watts": 187.6,
            "icu_training_load": 62.0,
        })
        .to_string();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .upsert_activity_bodies(&[("a77".to_string(), 1_767_340_800, raw)])
                .expect("body");
        })
        .expect("engine");

        let filled = crate::runtime::block_on(repair_missing_activity_metrics(
            crate::persistence::engine_install(),
        ));

        assert_eq!(filled, 1, "the one body with no metrics row");
        let row = crate::persistence::with_persistent_engine(|engine| {
            engine.activity_metrics.get("a77").cloned()
        })
        .expect("engine")
        .expect("the repaired row");
        // Keyed by the row the body is stored under, not by the id inside the
        // payload: `sync_activity_window` remaps an uploaded activity's id to
        // the local key before it writes either table.
        assert_eq!(row.activity_id, "a77");
        assert_eq!(row.name, "Morning Ride");
        assert_eq!(row.date, 1_767_340_800);
        assert_eq!(row.moving_time, 3_600);
        assert_eq!(row.avg_hr, Some(142));
        assert_eq!(row.avg_power, Some(188));
        assert_eq!(row.training_load, Some(62.0));
    }

    /// A body that already has its metrics row is not rewritten. The repair
    /// runs on every sync, so a pass that rewrote the whole library would pay
    /// a full `activity_metrics` transaction each time.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_repair_leaves_a_body_that_already_has_its_metrics_alone() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("metrics_repair_noop.db");
        let raw = json!({
            "id": "a78",
            "name": "From the payload",
            "start_date_local": "2026-01-02T08:00:00",
        })
        .to_string();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .upsert_activity_bodies(&[("a78".to_string(), 1_767_340_800, raw)])
                .expect("body");
            engine
                .set_activity_metrics(vec![activity_metrics_row(
                    serde_json::from_value(json!({"id": "a78", "name": "Already stored"}))
                        .expect("record"),
                    1_767_340_800,
                )])
                .expect("metrics");
        })
        .expect("engine");

        let filled = crate::runtime::block_on(repair_missing_activity_metrics(
            crate::persistence::engine_install(),
        ));

        assert_eq!(filled, 0, "nothing is missing its metrics row");
        let row = crate::persistence::with_persistent_engine(|engine| {
            engine.activity_metrics.get("a78").cloned()
        })
        .expect("engine")
        .expect("the row it already had");
        assert_eq!(row.name, "Already stored");
    }

    /// A body that cannot be parsed back into a record is skipped and the rest
    /// of the sweep still lands. Failing the sweep on one unreadable payload
    /// would leave every other activity absent from the Health tab.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unreadable_body_does_not_cost_the_sweep_the_rest() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("metrics_repair_junk.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .upsert_activity_bodies(&[
                    ("a79".to_string(), 1_767_340_800, "not json".to_string()),
                    (
                        "a80".to_string(),
                        1_767_340_800,
                        json!({"id": "a80", "name": "Readable"}).to_string(),
                    ),
                ])
                .expect("bodies");
        })
        .expect("engine");

        let filled = crate::runtime::block_on(repair_missing_activity_metrics(
            crate::persistence::engine_install(),
        ));

        assert_eq!(filled, 1, "the readable one");
        let row = crate::persistence::with_persistent_engine(|engine| {
            engine.activity_metrics.get("a80").cloned()
        })
        .expect("engine")
        .expect("the readable row");
        assert_eq!(row.name, "Readable");
    }
    /// A page writes its bodies and metrics in one transaction, so a metrics
    /// failure fails the window and leaves no body without its row.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_page_whose_metrics_write_fails_stores_no_body() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("metrics_write_failure.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute_batch("DROP TABLE activity_metrics")
                .expect("drop the table the write needs");
        })
        .expect("engine");
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities");
            then.status(200).json_body(json!([
                {"id": "a81", "type": "Ride", "name": "Loop",
                 "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0}
            ]));
        });

        let outcome = crate::runtime::block_on(sync_activity_window(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            "2025-01-01",
            "2025-01-31",
            None,
            &|| false,
        ));

        assert!(outcome.is_err(), "the page must not report as stored");
        let body =
            crate::persistence::with_persistent_engine(|engine| engine.get_activity_body("a81"))
                .expect("engine");
        assert!(body.is_none(), "the body was written without its metrics");
    }

    /// The repair writes the metrics rows on their own, so a failure there
    /// has no transaction to roll back and only the counter says it happened.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_repair_metrics_write_is_counted_and_fills_nothing() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("metrics_repair_write_failure.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .upsert_activity_bodies(&[(
                    "a82".to_string(),
                    1_767_340_800,
                    json!({"id": "a82", "name": "Orphan"}).to_string(),
                )])
                .expect("body");
            engine
                .db
                .execute_batch(
                    "CREATE TRIGGER refuse_metrics BEFORE INSERT ON activity_metrics
                     BEGIN SELECT RAISE(ABORT, 'refused'); END",
                )
                .expect("make the write fail with the orphan still listed");
        })
        .expect("engine");
        let before = metrics_writes_failed();

        let filled = crate::runtime::block_on(repair_missing_activity_metrics(
            crate::persistence::engine_install(),
        ));

        assert_eq!(filled, 0);
        assert_eq!(metrics_writes_failed(), before + 1);
    }

    fn last_success_row() -> Option<String> {
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .get_setting(crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT)
                .expect("read")
        })
        .expect("engine")
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_clean_finish_stamps_the_time_and_the_status_carries_it() {
        let _guard = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("sync_last_success.db");
        let svc = SyncService::new();
        assert_eq!(svc.snapshot().last_success_at, None, "no row, no time");

        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        svc.finish(SyncState::Idle, None, true);
        let first = svc.snapshot().last_success_at.expect("stamped");
        assert_eq!(last_success_row().as_deref(), Some(first.as_str()));
        assert!(first.ends_with('Z') && first.len() == 24, "{first}");

        std::thread::sleep(std::time::Duration::from_millis(5));
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        svc.finish(SyncState::Idle, None, true);
        let second = svc.snapshot().last_success_at.expect("stamped");
        assert!(second > first, "{second} should follow {first}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_finish_that_is_not_clean_leaves_the_row_as_it_was() {
        let _guard = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("sync_last_success_unclean.db");
        let svc = SyncService::new();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        svc.finish(SyncState::Idle, None, true);
        let stamped = last_success_row().expect("stamped");
        std::thread::sleep(std::time::Duration::from_millis(5));

        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        svc.finish(
            SyncState::Idle,
            Some(SyncFailure::new(FfiSyncErrorReason::Network, "down")),
            false,
        );
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        svc.finish(SyncState::Idle, None, false);
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        svc.finish(
            SyncState::Idle,
            Some(SyncFailure::new(FfiSyncErrorReason::Network, "down")),
            true,
        );
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        svc.park_auth_expired_now();

        assert_eq!(last_success_row(), Some(stamped.clone()));
        assert_eq!(svc.snapshot().last_success_at, Some(stamped));
    }

    #[test]
    fn a_run_that_outlives_its_library_stamps_nothing_in_the_new_one() {
        let _guard = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("sync_last_success_wipe.db");
        let svc = SyncService::new();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        crate::persistence::invalidate_engine_install();
        svc.finish(SyncState::Idle, None, true);
        assert_eq!(last_success_row(), None);
        assert_eq!(svc.snapshot().last_success_at, None);
    }

    #[test]
    fn the_library_wipe_takes_the_time_with_it() {
        let _guard = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("sync_last_success_clear.db");
        let svc = SyncService::new();
        svc.claim_slot_for(SyncRequest::Full { force: false })
            .expect("claim");
        svc.finish(SyncState::Idle, None, true);
        assert!(svc.snapshot().last_success_at.is_some());

        crate::persistence::with_persistent_engine(|engine| engine.clear().expect("clear"))
            .expect("engine");
        assert_eq!(svc.snapshot().last_success_at, None);
    }
}

#[cfg(test)]
#[path = "tests/record_dependency_auth.rs"]
mod record_dependency_auth;

#[cfg(test)]
#[path = "tests/curve_window_split.rs"]
mod curve_window_split;

#[cfg(test)]
#[path = "tests/sync_writes_source.rs"]
mod sync_writes_source_tests;
