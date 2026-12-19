//! When each running job started and which activity it has in hand.
//!
//! The one owner of that pair for every pass in this process. A pass takes a
//! [`JobScope`] when it starts, names the activity it is on with
//! [`set_current`], and the scope's drop removes the mark however the pass
//! ends, so a pass that panics or returns early leaves nothing behind. The job
//! detail read takes the marks of every running job in one snapshot.

use super::job_runs::BackgroundJob;
use crate::poison::Recover;
use std::sync::Mutex;

/// What a running job reports of its own run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct JobMark {
    pub(crate) job: BackgroundJob,
    /// When the run started, in epoch milliseconds.
    pub(crate) started_ms: i64,
    /// The id of the activity the run is on, when it works one at a time.
    pub(crate) current: Option<String>,
}

static MARKS: Mutex<Vec<JobMark>> = Mutex::new(Vec::new());

/// Holds a job's mark for as long as its run lasts.
#[derive(Debug)]
pub(crate) struct JobScope(BackgroundJob);

impl Drop for JobScope {
    fn drop(&mut self) {
        MARKS.lock_recover().retain(|mark| mark.job != self.0);
    }
}

/// Mark `job` as started now.
pub(crate) fn begin(job: BackgroundJob) -> JobScope {
    begin_at(job, crate::persistence::attempts::now_ms())
}

/// Mark `job` as started at `started_ms`, replacing a mark an earlier run left.
pub(crate) fn begin_at(job: BackgroundJob, started_ms: i64) -> JobScope {
    let mut marks = MARKS.lock_recover();
    marks.retain(|mark| mark.job != job);
    marks.push(JobMark {
        job,
        started_ms,
        current: None,
    });
    JobScope(job)
}

/// Name the activity `job` has in hand. Nothing happens when the job has no
/// mark, so a pass run outside its scope in a test records nothing.
pub(crate) fn set_current(job: BackgroundJob, activity_id: &str) {
    if let Some(mark) = MARKS.lock_recover().iter_mut().find(|m| m.job == job) {
        mark.current = Some(activity_id.to_string());
    }
}

/// Every running job's mark, in one snapshot.
pub(crate) fn all() -> Vec<JobMark> {
    MARKS.lock_recover().clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mark_names_the_run_and_leaves_with_its_scope() {
        let job = BackgroundJob::Backup;
        {
            let _scope = begin_at(job, 1_000);
            set_current(job, "a-1");
            let mark = all().into_iter().find(|mark| mark.job == job);
            assert_eq!(
                mark,
                Some(JobMark {
                    job,
                    started_ms: 1_000,
                    current: Some("a-1".to_string()),
                })
            );
        }
        assert!(all().iter().all(|mark| mark.job != job));
        set_current(job, "a-2");
        assert!(
            all().iter().all(|mark| mark.job != job),
            "a name set outside a run records nothing"
        );
    }
}
