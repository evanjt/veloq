//! What the elevation and stream passes share: the single-run slot, the
//! observable phase, the last-run record and the batched fetch. Each pass
//! keeps its own queue, reduce and store steps.

use crate::observer::Announcement;
use crate::persistence::attempts::now_ms;
use crate::persistence::job_runs::{BackgroundJob, JobRun, RunOutcome, record_job_run};
use crate::persistence::with_persistent_engine_for;
use crate::poison::Recover;
use std::collections::HashMap;
use std::future::Future;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

/// Activities fetched per batch. Small enough that a kill loses little and a
/// stop lands quickly, large enough that the store step amortises over a batch.
pub(crate) const BATCH: usize = 20;

/// Requests in flight at once. Under the governor's shared pace, so the pace is
/// the limiter rather than this number.
pub(crate) const FETCH_CONCURRENCY: usize = 6;

/// The phase every pass settles on when upstream or the budget said not now.
pub(crate) const PHASE_WAITING: &str = "waiting";
/// The phase of a pass that could not proceed.
pub(crate) const PHASE_FAILED: &str = "failed";
/// The phase of a pass that reached the end of its queue.
pub(crate) const PHASE_COMPLETE: &str = "complete";

/// The state both passes expose: the slot, the counts and the phase.
pub(crate) struct PassState {
    pub running: AtomicBool,
    pub completed: AtomicU32,
    pub total: AtomicU32,
    pub failed: AtomicU32,
    /// The phase, and when a waiting one resumes in epoch milliseconds, under
    /// one lock so no reader sees a resume time beside another phase.
    pub phase: Mutex<(&'static str, Option<i64>)>,
    announce: fn(String) -> Announcement,
}

impl PassState {
    pub(crate) const fn new(idle: &'static str, announce: fn(String) -> Announcement) -> Self {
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
    pub(crate) fn claim(&'static self) -> Option<RunGuard> {
        self.running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| RunGuard(&self.running))
    }

    pub(crate) fn set_phase(&self, phase: &'static str) {
        self.set_phase_resuming(phase, None);
    }

    /// Settle on the waiting phase, resuming at `at`.
    pub(crate) fn set_waiting(&self, at: chrono::DateTime<chrono::Utc>) {
        self.set_phase_resuming(PHASE_WAITING, Some(at.timestamp_millis()));
    }

    pub(crate) fn set_phase_resuming(&self, phase: &'static str, resumes_at_ms: Option<i64>) {
        *self.phase.lock_recover() = (phase, resumes_at_ms);
        // The guard above is a temporary of the statement it is in, so the
        // announcement is made with the phase lock already released.
        crate::observer::notify((self.announce)(phase.to_string()));
    }

    pub(crate) fn phase(&self) -> (&'static str, Option<i64>) {
        *self.phase.lock_recover()
    }
}

/// Holds the single-run slot. Release is structural, so a panic or an early
/// return cannot leave the pass permanently unstartable.
pub(crate) struct RunGuard(&'static AtomicBool);

impl Drop for RunGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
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
    /// The pass could not proceed.
    Failed,
    Finished(Ran),
}

/// How a finished pass reads in the last-run summary. A pass that walked its
/// whole queue but left items for the next one is partial, not complete.
/// `interrupted` is the pass's own phase for a stop the athlete asked for,
/// and the outcome it reads as.
pub(crate) fn run_outcome(phase: &str, failed: u32, interrupted: (&str, RunOutcome)) -> RunOutcome {
    match phase {
        p if p == interrupted.0 => interrupted.1,
        PHASE_WAITING => RunOutcome::Deferred,
        PHASE_FAILED => RunOutcome::Failed,
        PHASE_COMPLETE if failed == 0 => RunOutcome::Complete,
        _ => RunOutcome::Partial,
    }
}

/// The last-run summary, from the phase the pass settled on.
pub(crate) fn summary(
    job: BackgroundJob,
    ended: &Ended,
    phase: &str,
    interrupted: (&str, RunOutcome),
    finished_at_ms: i64,
) -> Option<JobRun> {
    let (outcome, ran) = match ended {
        Ended::Refused => return None,
        Ended::Failed => (RunOutcome::Failed, Ran::default()),
        Ended::Finished(ran) => (run_outcome(phase, ran.failed, interrupted), *ran),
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
    })
}

/// The pass's one exit: the last-run summary is written here, so no early
/// return can skip it.
pub(crate) fn record_run(
    install: u64,
    job: BackgroundJob,
    ended: &Ended,
    phase: &str,
    interrupted: (&str, RunOutcome),
) {
    if let Some(run) = summary(job, ended, phase, interrupted, now_ms()) {
        let _ = with_persistent_engine_for(install, |engine| record_job_run(&engine.db, &run));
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

#[cfg(test)]
#[path = "tests/backfill_pass.rs"]
mod tests;
