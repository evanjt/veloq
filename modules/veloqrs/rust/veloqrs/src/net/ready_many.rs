//! The one background job that fetches a list of activities again.
//!
//! The job readies each named activity in turn through the path a single
//! readying takes, [`ready_owed_activity`], so every request goes through the
//! governor under the interactive lane and an activity's recorded fault is
//! replaced or dropped by that path alone. It reads from the source and writes
//! only what the readying writes: the bodies, and the fault mark.
//!
//! One job runs at a time. Its figures are process-global and start empty on
//! every launch: they say what the running or last job did, and what is still
//! owed is read from the stored bodies as it always is.

use crate::net::source::Source;
use crate::net::sync::{park_auth_expired, ready_owed_activity};
use crate::net::transport::NetError;
use crate::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunOutcome, record_job_run_items,
};
use crate::poison::Recover;
use serde::Serialize;
use std::sync::{LazyLock, Mutex};

/// What the job has done so far, for `status.jobsList`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiReadyManyProgress {
    /// Whether the job is running now.
    pub running: bool,
    /// Activities readied, owing nothing afterwards.
    /// Unit: count.
    pub done: u32,
    /// Activities that still owe something after their turn.
    /// Unit: count.
    pub failed: u32,
    /// Activities whose turn has not come, or never will because the job
    /// stopped or the credential was refused.
    /// Unit: count.
    pub left: u32,
}

/// Why a job did not start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    /// A job is running; it has to end or be stopped first.
    AlreadyRunning,
    /// No activities were named.
    NothingAsked,
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::AlreadyRunning => f.write_str("a fetch of activities is already running"),
            Self::NothingAsked => f.write_str("no activities to fetch"),
        }
    }
}

#[derive(Default)]
struct Inner {
    progress: FfiReadyManyProgress,
    stop: bool,
    /// When the running job began, in epoch milliseconds.
    started_ms: i64,
    /// The activities a stopped job never reached, which Run now asks for again.
    kept: Vec<String>,
}

/// The job's figures and its stop switch.
#[derive(Default)]
pub(crate) struct ReadyMany {
    inner: Mutex<Inner>,
}

pub(crate) static READY_MANY: LazyLock<ReadyMany> = LazyLock::new(ReadyMany::default);

impl ReadyMany {
    /// Claim the one slot for `count` activities.
    pub(crate) fn begin(&self, count: usize) -> Result<(), Refused> {
        if count == 0 {
            return Err(Refused::NothingAsked);
        }
        let mut inner = self.inner.lock_recover();
        if inner.progress.running {
            return Err(Refused::AlreadyRunning);
        }
        *inner = Inner {
            progress: FfiReadyManyProgress {
                running: true,
                done: 0,
                failed: 0,
                left: u32::try_from(count).unwrap_or(u32::MAX),
            },
            stop: false,
            started_ms: crate::persistence::attempts::now_ms(),
            kept: Vec::new(),
        };
        Ok(())
    }

    /// Ask the running job to end before its next activity. A no-op when none
    /// runs.
    pub(crate) fn stop(&self) {
        let mut inner = self.inner.lock_recover();
        if inner.progress.running {
            inner.stop = true;
        }
    }

    /// The activities the last job left when it ended before their turn.
    pub(crate) fn kept(&self) -> Vec<String> {
        self.inner.lock_recover().kept.clone()
    }

    fn keep(&self, ids: &[String]) {
        self.inner.lock_recover().kept = ids.to_vec();
    }

    pub(crate) fn progress(&self) -> FfiReadyManyProgress {
        self.inner.lock_recover().progress
    }

    fn stop_requested(&self) -> bool {
        self.inner.lock_recover().stop
    }

    fn settle(&self, ready: bool) {
        let mut inner = self.inner.lock_recover();
        inner.progress.left = inner.progress.left.saturating_sub(1);
        if ready {
            inner.progress.done += 1;
        } else {
            inner.progress.failed += 1;
        }
    }

    /// Release the slot and record the run: stopped when activities were
    /// left, partial when any still owe something, complete otherwise.
    fn end(&self, install: u64, ended_because: FfiRunEnd, items: &[RunItem]) {
        let (progress, started_ms) = {
            let mut inner = self.inner.lock_recover();
            inner.progress.running = false;
            (inner.progress, inner.started_ms)
        };
        crate::persistence::with_persistent_engine_for(install, |engine| {
            record_end(&engine.db, progress, started_ms, ended_because, items);
        });
    }

    /// Ready each of `ids` in turn on the slot [`Self::begin`] claimed, and
    /// release the slot when done. `settled` is called after each activity.
    ///
    /// A refused credential ends the job with the rest left, and parks the
    /// session as every other readying does. So does a refusal to wait or a
    /// lost connection, which ends it as a server wait or offline.
    pub(crate) async fn run(
        &self,
        install: u64,
        source: &impl Source,
        ids: &[String],
        settled: &(dyn Fn() + Sync),
    ) {
        let mut ended_because = FfiRunEnd::Finished;
        // Each activity asked for started the run; the ones whose turn came
        // are named again as changed or failed.
        let mut items: Vec<RunItem> = ids
            .iter()
            .map(|id| RunItem::activity(RunItemRole::Trigger, id.as_str()))
            .collect();
        // Where the walk stood when it ended: what is behind it is kept.
        let mut kept_from = ids.len();
        for (index, id) in ids.iter().enumerate() {
            kept_from = index;
            if self.stop_requested() {
                ended_because = FfiRunEnd::Stopped;
                break;
            }
            // A source bound to a credential asks only while that account
            // stays signed in, as the walks over many records do.
            if source.credential_generation().is_some()
                && !crate::net::sync::still_signed_in(source.account())
            {
                ended_because = FfiRunEnd::error(
                    crate::persistence::job_failures::FfiJobFailureReason::SignInExpired,
                );
                break;
            }
            match ready_owed_activity(install, source, id).await {
                Ok(ready) => {
                    self.settle(ready);
                    let role = if ready {
                        RunItemRole::Changed
                    } else {
                        RunItemRole::Failed
                    };
                    items.push(RunItem::activity(role, id.as_str()));
                }
                Err(NetError::Unauthorized) => {
                    park_auth_expired(source).await;
                    ended_because = FfiRunEnd::error(
                        crate::persistence::job_failures::FfiJobFailureReason::SignInExpired,
                    );
                    break;
                }
                // A refusal or a lost connection speaks for every activity
                // behind this one, so the walk stops with them left rather
                // than counting each as failed.
                Err(e) if e.is_refusal() => {
                    ended_because = FfiRunEnd::ServerWait;
                    break;
                }
                Err(e) if e.is_connectivity() => {
                    ended_because = FfiRunEnd::Offline;
                    break;
                }
                Err(e) => {
                    log::warn!("[Sync] {id} could not be readied: {e}");
                    self.settle(false);
                    items.push(
                        RunItem::activity(RunItemRole::Failed, id.as_str())
                            .with_reason(FfiRunEnd::from_error_text(&e.to_string()).token()),
                    );
                }
            }
            settled();
            kept_from = index + 1;
        }
        self.keep(&ids[kept_from..]);
        self.end(install, ended_because, &items);
        settled();
    }
}

/// Record the run `progress` describes, with the activities it names in
/// `items`: stopped when activities were left, partial when any still owe
/// something, complete otherwise.
pub(crate) fn record_end(
    conn: &rusqlite::Connection,
    progress: FfiReadyManyProgress,
    started_ms: i64,
    ended_because: FfiRunEnd,
    items: &[RunItem],
) {
    let outcome = if progress.left > 0 {
        RunOutcome::Stopped
    } else if progress.failed > 0 {
        RunOutcome::Partial
    } else {
        RunOutcome::Complete
    };
    record_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::ActivityRefetch,
            finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
            outcome,
            handled: progress.done + progress.failed,
            added: 0,
            changed: progress.done,
            retired: 0,
            failed: progress.failed,
            ended_because: Some(ended_because),
            left: Some(progress.left + progress.failed),
        },
        Some(started_ms),
        items,
    );
}

/// Start the job for `ids` on the held credential. Answers at once.
pub(crate) fn start(ids: Vec<String>) -> Result<(), String> {
    let mut seen = std::collections::HashSet::new();
    let ids: Vec<String> = ids
        .into_iter()
        .filter(|id| seen.insert(id.clone()))
        .collect();
    let session = match crate::net::sync::current_session() {
        Some(Ok(session)) => session,
        Some(Err(message)) => return Err(message),
        None => return Err("no account is signed in".into()),
    };
    READY_MANY.begin(ids.len()).map_err(|e| e.to_string())?;
    let install = crate::persistence::engine_install();
    crate::runtime::ASYNC_RUNTIME.spawn(async move {
        READY_MANY
            .run(install, &session, &ids, &|| {
                crate::observer::notify(crate::observer::Announcement::SyncProgress);
            })
            .await;
        crate::observer::jobs_changed();
    });
    Ok(())
}

#[cfg(test)]
#[path = "tests/ready_many.rs"]
mod tests;
