//! History downloads, background jobs and download holds.

use super::*;

/// What widening the library's start to an earlier date would download.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiHistoryRangeEstimate {
    pub count: u32,
    /// True when only per-year counts were known and the figure is prorated.
    pub approximate: bool,
    /// Whole days the backfill's daily allowance takes to draw `count`, after
    /// what today has already drawn, when that is more than one day. `None`
    /// when the range fits in what is left of today, or no daily cap holds.
    /// Unit: day.
    pub days: Option<u32>,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiYearCount {
    /// Unit: year.
    pub year: u32,
    /// Unit: count.
    pub count: u32,
}

/// What the background jobs have done, run now and still owe, read once each
/// time a job settles or activities land. `running` is what is in flight at
/// the read; the progress of each item stays on the routes status poll, which
/// ticks.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBackgroundJobsData {
    /// The last run of each job that has run on this install, sync included.
    pub runs: Vec<crate::persistence::job_runs::JobRun>,
    /// Every job and sync in flight at the read, sync first.
    pub running: Vec<FfiRunningJob>,
    /// The newest past runs, newest first, sync included.
    pub history: Vec<crate::persistence::job_runs::JobRunEntry>,
    /// Stored activities no detect has seen. `None` when it cannot be counted,
    /// which must not read as nothing left to do.
    /// Unit: count.
    pub detection_awaiting: Option<u32>,
    /// Whether a section rebuild is still owed.
    pub cutover_owed: bool,
    /// Whole days the stream backfill's daily allowance takes to draw what it
    /// owes, when that is more than one day. `None` when the queue fits in a
    /// day, is empty, or cannot be counted.
    /// Unit: day.
    pub stream_days_to_finish: Option<u32>,
    /// The activities the backfill draws in one budget day, the figure
    /// `stream_days_to_finish` counts against. `None` when it has no daily cap.
    /// Unit: count.
    pub backfill_day_share: Option<u32>,
    /// The Garmin pull, `None` while no Garmin key is held.
    pub garmin_pull: Option<FfiGarminPull>,
    /// When the elevation and stream downloads may next be asked again, in
    /// epoch milliseconds, while a refusal's cooldown or the request budget
    /// holds them. `None` when nothing holds them.
    /// Unit: epoch_millisecond.
    pub downloads_held_until_ms: Option<f64>,
    /// Who asked for that wait. `None` when nothing holds them.
    pub downloads_held_cause: Option<FfiHoldCause>,
    /// What the backfill has drawn of today's allowance and when it resets.
    /// `None` where the governor only paces.
    pub daily_limit: Option<crate::net::governor::FfiDailyLimit>,
    /// Whether the one-time pass recount is running on its own thread now.
    pub pass_recount_running: bool,
    /// The fetch-again job over a list of activities: running now, or how it
    /// ended, with what is done, failed and left. `None` until one has run
    /// since launch.
    pub ready_many: Option<crate::net::ready_many::FfiReadyManyProgress>,
    /// How much of the library at the staged cut has its elevation decided,
    /// while older activities are still joining. `None` once the counts are
    /// written, and for a library that never staged.
    pub staged_history: Option<FfiStagedHistory>,
}

/// The jobs list: every engine job in one row shape, the day's request share
/// and the newest past runs.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobsListData {
    /// Every job the engine runs, one row each, in a fixed order.
    pub rows: Vec<crate::persistence::job_registry::FfiJobRow>,
    /// What the backfill has drawn of today's allowance and when it resets.
    /// `None` where the governor only paces.
    pub daily_limit: Option<crate::net::governor::FfiDailyLimit>,
    /// The newest past runs, newest first, sync included.
    pub history: Vec<crate::persistence::job_runs::JobRunEntry>,
}

/// A job or sync in flight, with what it reports of itself.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRunningJob {
    pub job: crate::persistence::job_runs::BackgroundJob,
    /// The phase or step the job is on, by its token, or `None` for a job
    /// that names none.
    pub phase: Option<String>,
    /// What the run has done of `total`.
    /// Unit: count.
    pub done: u32,
    /// What the run set out to do, zero when it does not say.
    /// Unit: count.
    pub total: u32,
    /// What started a sync. `None` for every other job.
    pub cause: Option<crate::persistence::job_runs::SyncCause>,
    /// When the run started, in epoch milliseconds, when the job says.
    pub started_at: Option<crate::WholeNumber>,
}

/// The library at a staged cut, as tracks with a decided elevation out of all
/// the tracks the download can ask about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStagedHistory {
    /// Unit: count.
    pub done: u32,
    /// Unit: count.
    pub total: u32,
    /// The whole days the tracks still owed take on the daily backfill share,
    /// or `None` when they fit in one day.
    /// Unit: day.
    pub days_to_finish: Option<u32>,
}

/// Who asked for a hold on the downloads, named in the order the engine
/// decides it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiHoldCause {
    /// intervals.icu asked for the wait, through a refusal's cooldown.
    Upstream,
    /// The shared intervals.icu pool is low, so the backfill yields to
    /// everyone's sync until it recovers.
    Pool,
    /// This install's own share of its request budget.
    Budget,
}

impl From<crate::net::resume::HoldCause> for FfiHoldCause {
    fn from(cause: crate::net::resume::HoldCause) -> Self {
        match cause {
            crate::net::resume::HoldCause::Upstream => Self::Upstream,
            crate::net::resume::HoldCause::Pool => Self::Pool,
            crate::net::resume::HoldCause::Budget => Self::Budget,
        }
    }
}

/// What Retry now did.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRetryNow {
    /// Both downloads were restarted.
    pub started: bool,
    /// When the hold that refused the restart lifts, epoch milliseconds.
    pub held_until_ms: Option<f64>,
    /// Who asked for that hold. `None` when nothing refused the restart.
    pub held_cause: Option<FfiHoldCause>,
}
