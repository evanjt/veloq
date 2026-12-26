use super::*;

/// The sync's own requests paced as backfill: the census, the newest five and
/// their bodies, the window at the head of the feed and wellness. The budget
/// gives them the sync's small allowance and holds them through a cooldown.
pub(super) const SYNC_REQUEST: Dispatch = Dispatch::new(Lane::Backfill, Intent::Sync);

/// The profile slice and the calendar: paced as interactive, since the feed's
/// summary card waits on them, and budgeted as the sync.
pub(super) const PROFILE_SLICE: Dispatch = Dispatch::new(Lane::Interactive, Intent::Sync);

/// The library behind the head window, which nobody is waiting on.
pub(super) const LIBRARY_HISTORY: Dispatch = Dispatch::new(Lane::Backfill, Intent::Backfill);

/// A window the athlete asked for, by scrolling the feed or widening the range.
pub(super) const ASKED_WINDOW: Dispatch = Dispatch::new(Lane::Backfill, Intent::User);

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
    pub(super) fn parse(method: &str) -> Option<AuthKind> {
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
pub(super) struct Credentials {
    pub(super) method: AuthKind,
    pub(super) secret: String,
    pub(super) athlete_id: String,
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
    pub tracks: Option<crate::net::track_stage::FfiTrackStage>,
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
    /// The athlete withdrew a permission the source reads through, on the
    /// phone's own settings. Granting it again is the fix, not a retry.
    PermissionWithdrawn = 10,
}

impl FfiSyncErrorReason {
    /// Every reason, in wire order.
    pub const ALL: [Self; 10] = [
        Self::Unauthorized,
        Self::RateLimited,
        Self::Server,
        Self::Network,
        Self::Storage,
        Self::NotConfigured,
        Self::Internal,
        Self::EngineClosed,
        Self::StorageFull,
        Self::PermissionWithdrawn,
    ];

    /// Whether the credential is what failed: refused, or not there.
    pub(crate) const fn is_credential(self) -> bool {
        matches!(self, Self::Unauthorized | Self::NotConfigured)
    }

    /// The word a source's row stores.
    pub const fn as_word(self) -> &'static str {
        match self {
            Self::Unauthorized => "unauthorized",
            Self::RateLimited => "rate_limited",
            Self::Server => "server",
            Self::Network => "network",
            Self::Storage => "storage",
            Self::NotConfigured => "not_configured",
            Self::Internal => "internal",
            Self::EngineClosed => "engine_closed",
            Self::StorageFull => "storage_full",
            Self::PermissionWithdrawn => "permission_withdrawn",
        }
    }

    /// The reason a stored word names. Any other text, such as a message an
    /// earlier build stored, reads as `Internal`.
    pub fn from_word(word: &str) -> Self {
        Self::ALL
            .into_iter()
            .find(|reason| reason.as_word() == word)
            .unwrap_or(Self::Internal)
    }
}

/// Whether a run that just ended is waiting to be asked again: a retry time
/// or a deferral still ahead, or the governor's cooldown. A paused run is not
/// a failure, so it stamps no error on its source.
pub(super) fn run_is_paused(
    retry_at: Option<chrono::DateTime<chrono::Utc>>,
    deferred_until: Option<chrono::DateTime<chrono::Utc>>,
    cooldown: Option<chrono::DateTime<chrono::Utc>>,
    now: chrono::DateTime<chrono::Utc>,
) -> bool {
    retry_at.is_some_and(|at| at > now)
        || deferred_until.is_some_and(|at| at > now)
        || cooldown.is_some_and(|at| at > now)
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
    /// The calendar beyond that window: the index of all time, and every span
    /// of it that changed.
    CalendarHistory = 12,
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

/// How ending the athlete's intervals.icu link ended.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiDisconnectApp {
    /// The server ended the link, or answered that the token was already dead.
    Ended,
    /// The session holds no OAuth token, so nothing was sent: an API key is
    /// the athlete's own key and no application link.
    NoOAuthToken,
    /// The call did not end the link. The held credential is unchanged.
    Failed {
        reason: FfiSyncErrorReason,
        message: String,
    },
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
    pub(super) fn ok(id: Option<String>) -> Self {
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
    pub(super) fn internal(message: impl Into<String>) -> Self {
        FfiCallOutcome {
            kind: FfiCallKind::Internal,
            id: None,
            status: None,
            detail: None,
            retry_at_ms: None,
            message: message.into(),
        }
    }

    pub(super) fn from_error(e: &NetError) -> Self {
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
pub(super) fn with_refusal_lift(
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
pub(super) const MAX_DETAIL_LEN: usize = 500;

/// The user-facing part of an error body: a `message` or `error` field if the
/// body is JSON, otherwise the body itself when it is short enough to read.
pub(super) fn server_detail(body: &str) -> Option<String> {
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
