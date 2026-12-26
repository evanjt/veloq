//! What the elevation and stream passes share: the single-run slot, the
//! observable phase, the last-run record and the batched fetch. Each pass
//! keeps its own queue, reduce and store steps.

use crate::observer::Announcement;
use crate::persistence::attempts::now_ms;
use crate::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunOutcome, record_job_run_items,
};
use crate::poison::Recover;
use crate::threads::JobSlot;
use std::collections::HashMap;
use std::future::Future;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU32};

/// Activities fetched per batch. Small enough that a kill loses little and a
/// stop lands quickly, large enough that the store step amortises over a batch.
pub(crate) const BATCH: usize = 20;

/// Requests in flight at once. Under the governor's shared pace, so the pace is
/// the limiter rather than this number.
pub(crate) const FETCH_CONCURRENCY: usize = 6;

/// The phases the two passes' shared code settles on or reads.
pub(crate) trait PassPhase: Copy + PartialEq + Send + 'static {
    /// Upstream or the budget said not now.
    const WAITING: Self;
    /// The pass could not proceed.
    const FAILED: Self;
    /// The pass reached the end of its queue.
    const COMPLETE: Self;
    fn name(self) -> &'static str;
}

macro_rules! pass_phase {
    ($phase:ty) => {
        impl PassPhase for $phase {
            const WAITING: Self = Self::Waiting;
            const FAILED: Self = Self::Failed;
            const COMPLETE: Self = Self::Complete;
            fn name(self) -> &'static str {
                <$phase>::name(self)
            }
        }
    };
}

pass_phase!(crate::ffi::FfiElevationBackfillPhase);
pass_phase!(crate::ffi::FfiStreamBackfillPhase);

/// The state both passes expose: the slot, the counts and the phase.
pub(crate) struct PassState<P> {
    pub running: AtomicBool,
    pub completed: AtomicU32,
    pub total: AtomicU32,
    pub failed: AtomicU32,
    /// The phase, and when a waiting one resumes in epoch milliseconds, under
    /// one lock so no reader sees a resume time beside another phase.
    pub phase: Mutex<(P, Option<i64>)>,
    announce: fn(String) -> Announcement,
}

impl<P: PassPhase> PassState<P> {
    pub(crate) const fn new(idle: P, announce: fn(String) -> Announcement) -> Self {
        Self {
            running: AtomicBool::new(false),
            completed: AtomicU32::new(0),
            total: AtomicU32::new(0),
            failed: AtomicU32::new(0),
            phase: Mutex::new((idle, None)),
            announce,
        }
    }

    /// Claim the slot, or `None` when a pass already holds it.
    pub(crate) fn claim(&'static self) -> Option<JobSlot> {
        JobSlot::claim(&self.running)
    }

    pub(crate) fn set_phase(&self, phase: P) {
        self.set_phase_resuming(phase, None);
    }

    /// Settle on the waiting phase, resuming at `at`.
    pub(crate) fn set_waiting(&self, at: chrono::DateTime<chrono::Utc>) {
        self.set_phase_resuming(P::WAITING, Some(at.timestamp_millis()));
    }

    pub(crate) fn set_phase_resuming(&self, phase: P, resumes_at_ms: Option<i64>) {
        *self.phase.lock_recover() = (phase, resumes_at_ms);
        // The guard above is a temporary of the statement it is in, so the
        // announcement is made with the phase lock already released.
        crate::observer::notify((self.announce)(phase.name().to_string()));
    }

    pub(crate) fn phase(&self) -> (P, Option<i64>) {
        *self.phase.lock_recover()
    }
}

/// Record the athlete's pause of a job in its stored setting `key`. The hold
/// is stored in any state, running or not, so a pause pressed while a job
/// waits or rests still holds across launches until the athlete resumes.
pub(crate) fn store_hold(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<()> {
    crate::persistence::settings::set_settings_on(conn, &[(key.to_string(), "held".to_string())])
        .map(|_| ())
}

/// Lift the athlete's pause stored in `key`.
pub(crate) fn lift_hold(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<()> {
    crate::persistence::settings::delete_setting_on(conn, key)
}

/// Whether the athlete's pause is stored in `key`.
pub(crate) fn hold_stored(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<bool> {
    Ok(crate::persistence::settings::setting_from(conn, key)?.is_some())
}

/// Store the hold through the engine in use, logging `what` when it cannot be
/// written, since the next launch would then start the job again.
pub(crate) fn store_hold_in_engine(key: &str, what: &str) {
    let recorded = crate::error::with_engine(|e| store_hold(&e.db, key));
    if !matches!(recorded, Ok(Ok(()))) {
        log::warn!("[{what}] the pause could not be recorded, so the next launch may start again");
    }
}

/// What a pass that ran to its end did, in the last-run record's terms.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Ran {
    pub handled: u32,
    pub added: u32,
    pub changed: u32,
    pub retired: u32,
    pub failed: u32,
}

/// How a pass ended, for the record.
pub(crate) enum Ended {
    /// Another pass held the slot, so there is nothing to record.
    Refused,
    /// The pass could not proceed, and why.
    Failed(FfiRunEnd),
    Finished(Ran),
}

/// Why a pass that settled on waiting stopped: the connection, this install's
/// own share of the day, or a wait the server or the shared pool asked for.
pub(crate) fn waiting_end() -> FfiRunEnd {
    if crate::net::connectivity::is_offline() {
        return FfiRunEnd::Offline;
    }
    wait_cause(crate::net::resume::downloads_hold())
}

/// Why a pass that was refused stopped. A 429 is the server's own wait, and a
/// deferral says this install's day share only while that is what holds.
pub(crate) fn refused_end(rate_limited: bool) -> FfiRunEnd {
    if rate_limited {
        return FfiRunEnd::ServerWait;
    }
    wait_cause(crate::net::resume::original_files_hold())
}

fn wait_cause(hold: Option<crate::net::resume::DownloadsHold>) -> FfiRunEnd {
    match hold {
        Some(hold) if hold.cause == crate::net::resume::HoldCause::Budget => {
            FfiRunEnd::DayShareSpent
        }
        _ => FfiRunEnd::ServerWait,
    }
}

/// How a finished pass reads in the last-run summary. A pass that walked its
/// whole queue but left items for the next one is partial, not complete.
/// `interrupted` is the pass's own phase for a stop the athlete asked for,
/// and the outcome it reads as.
pub(crate) fn run_outcome<P: PassPhase>(
    phase: P,
    failed: u32,
    interrupted: (P, RunOutcome),
) -> RunOutcome {
    if phase == interrupted.0 {
        interrupted.1
    } else if phase == P::WAITING {
        RunOutcome::Deferred
    } else if phase == P::FAILED {
        RunOutcome::Failed
    } else if phase == P::COMPLETE && failed == 0 {
        RunOutcome::Complete
    } else {
        RunOutcome::Partial
    }
}

/// The last-run summary, from the phase the pass settled on.
pub(crate) fn summary<P: PassPhase>(
    job: BackgroundJob,
    ended: &Ended,
    phase: P,
    interrupted: (P, RunOutcome),
    finished_at_ms: i64,
) -> Option<JobRun> {
    let (outcome, ran, ended_because, left) = match ended {
        Ended::Refused => return None,
        Ended::Failed(end) => (RunOutcome::Failed, Ran::default(), *end, None),
        Ended::Finished(ran) => {
            let end = if phase == interrupted.0 {
                FfiRunEnd::Stopped
            } else if phase == P::WAITING {
                waiting_end()
            } else if phase == P::FAILED {
                FfiRunEnd::error(crate::persistence::job_failures::FfiJobFailureReason::Other)
            } else {
                FfiRunEnd::Finished
            };
            // What it neither stored nor retired is still owed, failures
            // included, which a later pass asks for again.
            let left = ran
                .handled
                .saturating_sub(ran.changed.saturating_add(ran.retired));
            (
                run_outcome(phase, ran.failed, interrupted),
                *ran,
                end,
                Some(left),
            )
        }
    };
    Some(JobRun {
        job,
        finished_at: crate::WholeNumber(finished_at_ms),
        outcome,
        handled: ran.handled,
        added: ran.added,
        changed: ran.changed,
        retired: ran.retired,
        failed: ran.failed,
        ended_because: Some(ended_because),
        left,
    })
}

/// The pass's one exit: the last-run summary is written here, so no early
/// return can skip it.
pub(crate) fn record_run<P: PassPhase>(
    conn: &rusqlite::Connection,
    job: BackgroundJob,
    started_at: i64,
    ended: &Ended,
    phase: P,
    interrupted: (P, RunOutcome),
    items: &[RunItem],
) {
    if let Some(run) = summary(job, ended, phase, interrupted, now_ms()) {
        record_job_run_items(conn, &run, Some(started_at), items);
    }
}

/// Fetch one batch, bounded to [`FETCH_CONCURRENCY`] requests in flight.
///
/// Each item is a local key and what the ask needs beside it. The ask is
/// given the id a connected intervals.icu holder names the activity by, which
/// `upstream` maps from the local key. A key no connected holder names is not
/// asked, and has no result: the ride is not owed an answer while its holder
/// is gone. Results stay keyed by the local key.
pub(crate) async fn fetch_batch<X, T, F, Fut>(
    items: impl IntoIterator<Item = (String, X)>,
    upstream: &HashMap<String, String>,
    ask: F,
) -> Vec<(String, T)>
where
    F: Fn(String, X) -> Fut,
    Fut: Future<Output = T>,
{
    use futures::stream::{self, StreamExt};

    let ask = &ask;
    let named: Vec<(String, String, X)> = items
        .into_iter()
        .filter_map(|(key, extra)| {
            let named = upstream.get(&key)?.clone();
            Some((key, named, extra))
        })
        .collect();
    stream::iter(named)
        .map(|(key, named, extra)| async move { (key, ask(named, extra).await) })
        .buffer_unordered(FETCH_CONCURRENCY)
        .collect()
        .await
}
