use super::*;

pub(super) struct SyncInner {
    pub(super) state: SyncState,
    pub(super) in_flight: u32,
    pub(super) completed: u32,
    pub(super) total: u32,
    pub(super) step_items_done: u32,
    pub(super) step_items_total: u32,
    pub(super) step: Option<FfiSyncStep>,
    pub(super) last_error: Option<String>,
    pub(super) last_error_reason: Option<FfiSyncErrorReason>,
    /// When the last run's refusal lifts, if it ended on one that no governor
    /// cooldown holds, and the short wait after a first transient failure.
    /// A cooldown is read from the governor, never copied here.
    pub(super) retry_at: Option<chrono::DateTime<chrono::Utc>>,
    /// When the install's own allowance frees, if the last run stopped on it.
    /// Not a refusal: nothing is shown for it, and a restart waits for it.
    pub(super) deferred_until: Option<chrono::DateTime<chrono::Utc>>,
    /// The install the running job claimed its slot against, so a clean finish
    /// stamps the library it ran for and never one that replaced it.
    pub(super) install: Option<u64>,
    /// What holds the exclusive slot, or `None` when it is free. The one
    /// answer to whether a sync is running, and to what it was asked to do,
    /// so an interrupt can hand it back.
    pub(super) running: Option<SyncRequest>,
    /// The athlete the running job was started for, so a default sync asked
    /// for by another athlete is not mistaken for one the run covers.
    pub(super) running_for: Option<String>,
    pub(super) cancel: bool,
    /// A deliberate stop: a cancel, a clear or a sign-out. A park raises
    /// `cancel` too, but it is not a stop, so Garmin still follows it.
    pub(super) stopped: bool,
    /// The last run token handed out, so no two claims share one.
    pub(super) run_seq: u64,
    /// The token of the run holding the slot, 0 when none does. A run's
    /// terminal transition counts only while its token is this one.
    pub(super) run_token: u64,
    /// A credential the profile confirmed as rejected. Set by the park and
    /// cleared only by a credential change, so the running sync's own
    /// terminal transition cannot write `Idle` over it and nothing new
    /// begins on the dead token.
    pub(super) auth_expired: bool,
    /// A restart waiting for the interrupted run to settle.
    pub(super) resume: Option<PendingResume>,
    /// Runs refused because the slot was held, in the order they were asked
    /// for. Started by the engine as the slot frees, since a refusal that is
    /// not a network failure is retried by no edge the caller sees.
    pub(super) owed: Vec<OwedRun>,
    /// Runs that failed in a way the connection coming back can cure. Moved
    /// onto `owed` on the online edge and not before, so a run that keeps
    /// failing costs one attempt per edge rather than a loop.
    pub(super) owed_to_reconnect: Vec<OwedRun>,
    /// Whether a short-wait retry was already scheduled since the last clean
    /// run, so a failure that repeats it is shown rather than chased again.
    pub(super) transient_retried: bool,
    /// What started the run holding the slot.
    pub(super) run_cause: SyncCause,
    /// When the run holding the slot claimed it, in epoch milliseconds. `None`
    /// once it has ended, and for a claim that started nothing, so only a run
    /// that was attempted is recorded.
    pub(super) run_started_ms: Option<i64>,
    /// The activity bodies the library held as the running job began, so its
    /// end can say how many it added.
    pub(super) run_bodies_at_start: Option<u64>,
    /// The stored bodies the running job has replaced with a different body.
    pub(super) run_bodies_changed: u64,
}

impl SyncInner {
    /// Keep `run` owed to the slot, once.
    pub(super) fn owe(&mut self, run: OwedRun) {
        owe_into(&mut self.owed, run);
    }

    /// Keep `run` owed to the slot, once, unless the run in flight already
    /// fetches what it asks for.
    pub(super) fn owe_unless_covered(&mut self, run: OwedRun) {
        if !self.running_covers(&run.request, &run.athlete_id) {
            self.owe(run);
        }
    }

    /// Whether the run in flight already fetches what `request` for
    /// `athlete_id` would. Only a default sync is covered, and only by a
    /// default sync for the same athlete, which fetches what it would have. A
    /// window fetches its own range alone, so it is never covered.
    pub(super) fn running_covers(&self, request: &SyncRequest, athlete_id: &str) -> bool {
        matches!(request, SyncRequest::Full { .. })
            && matches!(self.running, Some(SyncRequest::Full { .. }))
            && self.running_for.as_deref() == Some(athlete_id)
    }
}

/// Add `run` to `queue` unless it is there already. A default sync already
/// owed for the same athlete takes the force of either ask.
pub(super) fn owe_into(queue: &mut Vec<OwedRun>, run: OwedRun) {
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
    if !queue
        .iter()
        .any(|owed| owed.athlete_id == run.athlete_id && owed.request == run.request)
    {
        queue.push(run);
    }
}

/// A run the engine still owes, whose athlete asked for it and what asked. Two
/// owed runs are the same run when the athlete and the request match, whatever
/// asked for each.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct OwedRun {
    pub(super) athlete_id: String,
    pub(super) request: SyncRequest,
    pub(super) cause: SyncCause,
}

/// Whether the connection coming back can cure a run that failed this way.
///
/// The server not reached, an answer it could not use, a pause it asked for,
/// and a 401 the profile check did not confirm are all worth one more run
/// once the connection returns. A missing credential, a full disk, an
/// unreadable file, a closed engine and a panic are not: nothing about the
/// network changed them, and a closed engine's clear restarts its own run.
pub(super) fn reconnect_cures(reason: FfiSyncErrorReason) -> bool {
    matches!(
        reason,
        FfiSyncErrorReason::Network
            | FfiSyncErrorReason::Server
            | FfiSyncErrorReason::RateLimited
            | FfiSyncErrorReason::Unauthorized
    )
}

/// How long a first transient failure waits before its one retry.
pub(super) const TRANSIENT_RETRY_WAIT: chrono::Duration = chrono::Duration::seconds(5);

/// Whether one short wait can cure a run that failed this way: the server not
/// reached or an answer it could not use. A pause the server asked for has its
/// own time, and a 401 is not shown as a pending retry.
pub(super) fn short_wait_cures(reason: FfiSyncErrorReason) -> bool {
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
    pub(super) athlete_id: String,
}

pub(super) struct PendingResume {
    pub(super) athlete_id: String,
    pub(super) start: Box<dyn FnOnce() + Send>,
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
            stopped: false,
            run_seq: 0,
            run_token: 0,
            auth_expired: false,
            resume: None,
            owed: Vec::new(),
            owed_to_reconnect: Vec::new(),
            transient_retried: false,
            run_cause: SyncCause::Schedule,
            run_started_ms: None,
            run_bodies_at_start: None,
            run_bodies_changed: 0,
        }
    }
}
