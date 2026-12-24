//! History downloads, background jobs and download holds.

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

/// The jobs list: every engine job in one row shape and the day's request share.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobsListData {
    /// Every job the engine runs, one row each, in a fixed order.
    pub rows: Vec<crate::persistence::job_registry::FfiJobRow>,
    /// What the backfill has drawn of today's allowance and when it resets.
    /// `None` where the governor only paces.
    pub daily_limit: Option<crate::net::governor::FfiDailyLimit>,
    /// How much of the library at the staged cut has its elevation decided,
    /// while older activities are still joining. `None` once the counts are
    /// written, and for a library that never staged.
    pub staged_history: Option<FfiStagedHistory>,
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

/// The activity a job has in hand: its id, name and local start date, never a
/// path or a file name.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCurrentActivity {
    pub id: String,
    /// `None` when the library holds no name for it.
    pub name: Option<String>,
    /// The local start date as `YYYY-MM-DD`, `None` when it holds none.
    pub start_date: Option<String>,
}

/// How far a job's run in flight has come.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobProgress {
    /// Unit: count.
    pub done: u32,
    /// Unit: count.
    pub total: u32,
    /// Whole percent of `total` done, `None` when the job counts nothing.
    /// Unit: percent.
    pub percent: Option<u32>,
    /// When the run in flight started, `None` when the job does not say.
    /// Unit: epoch_millisecond.
    pub started_at: Option<crate::WholeNumber>,
    /// The activity in hand, `None` when the job works no one activity at a
    /// time.
    pub current: Option<FfiCurrentActivity>,
    /// Items done a minute over the run so far, `None` until the run has
    /// finished enough items to say.
    /// Unit: count_per_minute.
    pub rate_per_minute: Option<f64>,
    /// The engine's estimate of the time left, `None` under the same floor.
    /// Unit: second.
    pub seconds_left: Option<u32>,
}

/// What limits a job now.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobLimits {
    /// The day's request share used and when it resets, for a job that draws
    /// on it. `None` for a job that does not.
    pub daily_share: Option<crate::net::governor::FfiDailyLimit>,
    /// Requests of the share left today.
    /// Unit: count.
    pub share_left: Option<u32>,
    /// What holds the downloads now, `None` when nothing does.
    pub hold_cause: Option<FfiHoldCause>,
    /// When the hold ends.
    /// Unit: epoch_millisecond.
    pub hold_until_ms: Option<crate::WholeNumber>,
    /// The job this one waits behind, when it does.
    pub waits_behind: Option<crate::persistence::job_runs::BackgroundJob>,
}

/// One past run of a job, with how long it took.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobDetailRun {
    pub run: crate::persistence::job_runs::JobRunEntry,
    /// Finish less start, `None` when the start is not known.
    /// Unit: millisecond.
    pub duration_ms: Option<crate::WholeNumber>,
}

/// One past run, opened from its job's page: its record, how long it took and
/// the errors it left standing.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobRunDetail {
    /// Start, finish, outcome, counts, why it ended and what it left.
    pub run: crate::persistence::job_runs::JobRunEntry,
    /// Finish less start, `None` when the start is not known.
    /// Unit: millisecond.
    pub duration_ms: Option<crate::WholeNumber>,
    /// The errors the run wrote that still stand, each reason with its count
    /// of activities, largest first. A failure a later run cleared is gone.
    pub failures: Vec<crate::persistence::job_failures::FfiJobFailureCount>,
}

/// One job's page: its row, progress, limits and last runs.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobDetail {
    pub row: crate::persistence::job_registry::FfiJobRow,
    pub progress: FfiJobProgress,
    pub limits: FfiJobLimits,
    /// This job's runs, newest first, at most twenty.
    pub runs: Vec<FfiJobDetailRun>,
    /// The errors still standing, each reason with its count of activities,
    /// largest first. Empty when the job has no error standing or keeps none.
    pub failures: Vec<crate::persistence::job_failures::FfiJobFailureCount>,
    /// The bytes the owed series and originals still download, on the stream
    /// download's page. `None` for every other job.
    /// Unit: byte.
    pub owed_bytes: Option<crate::WholeNumber>,
    /// The Garmin pull's count, month and given-up rides, on the Garmin pull's
    /// page. `None` for every other job, and while no Garmin key is held.
    pub garmin_pull: Option<crate::FfiGarminPull>,
    /// The kept library rebuilds, newest first, on the library check's page.
    /// Empty for every other job.
    pub rebuilds: Vec<crate::persistence::library_rebuild::FfiLibraryRebuild>,
    /// Whether route matching is switched off, which holds the elevation
    /// download off. Read on the elevation download's page.
    pub route_matching_off: bool,
}
