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
    /// How many jobs need the athlete, run and wait.
    pub headline: crate::persistence::job_registry::FfiJobsHeadline,
    /// The newest runs that added, changed or removed something, at most
    /// three, newest first.
    pub recent: Vec<crate::persistence::job_runs::JobRunEntry>,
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

/// One past run, opened from its job's page: its record, how long it took,
/// what it touched by name and what failed.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobRunDetail {
    /// Start, finish, outcome, counts, why it ended and what it left.
    pub run: crate::persistence::job_runs::JobRunEntry,
    /// The unit of each count the run keeps.
    pub units: crate::persistence::job_registry::FfiJobUnits,
    /// Finish less start, `None` when the start is not known.
    /// Unit: millisecond.
    pub duration_ms: Option<crate::WholeNumber>,
    /// What failed, each reason with its count of items, largest first. A run
    /// that kept what it touched reads its own failed items, which a later
    /// success does not clear. An older run reads the errors written inside
    /// its time that still stand.
    pub failures: Vec<crate::persistence::job_failures::FfiJobFailureCount>,
    /// Whether the run kept what it touched. A run from before items were kept
    /// lists no group and says so.
    pub items_recorded: bool,
    /// What the run touched, a group per role and kind, in the order the page
    /// shows them. A group carries its true total and its first rows.
    pub groups: Vec<FfiRunGroup>,
}

/// What a run did with the things in one group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRunRole {
    /// They arrived to start the run.
    Trigger,
    Added,
    /// Changed. A ledger group of sections or routes lists every change the
    /// run made, a forming and a retirement included.
    Changed,
    Removed,
    Failed,
    /// The run passed over them, each for the reason it gives.
    Skipped,
}

/// What kind of thing a group holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRunThing {
    Activity,
    Section,
    Route,
    /// A file, by its name.
    File,
    /// A recording made on the phone.
    Recording,
    /// A month, as `YYYY-MM`.
    Month,
    /// An import of a collection.
    Import,
    /// An index the library keeps.
    Index,
}

/// One group of what a run touched.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRunGroup {
    pub role: FfiRunRole,
    pub thing: FfiRunThing,
    /// Every row the group holds, beyond the ones carried.
    /// Unit: count.
    pub total: u32,
    /// The first rows, at most fifty. The rest come a page at a time from the
    /// run's rows read.
    pub rows: Vec<FfiRunRow>,
}

/// One thing a run touched.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRunRow {
    /// The id the run named: an activity's key, a section's or a route's id,
    /// a file's name.
    pub id: String,
    /// The id it opens under now, the one a merge moved it to. `None` when the
    /// library no longer holds it or the thing has no page, and the row is
    /// plain text.
    pub opens: Option<String>,
    /// The library's name for it, else the name the run kept. `None` when
    /// neither holds one.
    pub name: Option<String>,
    /// The part of the thing the row is about, empty for the whole of it.
    pub detail: String,
    /// Why it failed or was skipped. `None` on any other row, and for a reason
    /// this build does not know.
    pub reason: Option<crate::persistence::job_runs::FfiRunEnd>,
    /// The ledger row of a section change, as the section's history reads it.
    pub section_change: Option<crate::persistence::sections::history::ActivityLedgerChange>,
    /// What happened to a route: formed, joined, left, split, absorbed,
    /// reference_moved, merged or dissolved.
    pub route_change: Option<String>,
}

/// Where a page of a job's runs starts: the oldest run the page before
/// listed.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRunCursor {
    /// When that run finished.
    /// Unit: epoch_millisecond.
    pub finished_at: crate::WholeNumber,
    /// Its id in the history.
    pub id: crate::WholeNumber,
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
    /// The last library check: when, what it found and the indexes it rebuilt,
    /// on the library check's page. `None` for every other job and before the
    /// first check.
    pub library_check: Option<crate::persistence::library_check::FfiLibraryCheckReport>,
    /// Whether route matching is switched off, which holds the elevation
    /// download off. Read on the elevation download's page.
    pub route_matching_off: bool,
    /// Each backup destination with when it last took a copy and whether it is
    /// owed one, by id in id order, on the backup's page. Empty for every
    /// other job.
    pub backup_destinations: Vec<crate::persistence::backup_destinations::FfiBackupJobDestination>,
    /// The service the job gets its data from.
    pub source: crate::persistence::job_registry::FfiJobSource,
    /// Whether the job's requests carry the weather the service holds for
    /// each activity. The weather is never looked up by position or time.
    pub brings_weather: bool,
    /// Whether a failed activity of this job can be left alone.
    pub leaves_alone: bool,
    /// How many activities the athlete left alone under this job.
    /// Unit: count.
    pub left_alone: u32,
}

/// Which entries the full log lists. Each is applied in the log's statement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLogFilter {
    All,
    /// Section changes, and the runs of the jobs that find sections.
    Sections,
    /// Route changes, and the runs of the job that groups routes.
    Routes,
    /// Activity changes, browser edits, the activities a push announced, and
    /// the runs of the jobs that store activities.
    Activities,
    /// The runs of the jobs that download, and the Garmin checks.
    Downloads,
    /// The runs of the backups and exports, and each restore.
    Backups,
    /// Every entry that failed: a failed run, a refused check, a rebuild.
    Problems,
}

/// What one entry of the full log is, and where it was read from. The order
/// is the order entries of one time are listed in, newest source first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLogSource {
    /// A run of a background job or the sync, with the changes it made.
    Run,
    /// A change to a section that no run on the log made.
    Section,
    /// A change to a route that no run on the log made.
    Route,
    /// A change to an activity that no run on the log made.
    Activity,
    /// A change a linked browser made.
    RemoteWrite,
    /// A native push run, which announces a new activity.
    Push,
    /// A background check of Garmin for new activities.
    GarminCheck,
    /// A rebuild of the library file.
    Rebuild,
    /// An upgrade, a restore or a clear of derived data.
    Library,
    /// A card the insights list showed or left out, and the rule that left it out.
    Insight,
}

/// What the full log lists: one filter, one job's runs when `job` is set,
/// and whether entries that changed nothing are shown.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLogQuery {
    pub filter: FfiLogFilter,
    /// Only this job's runs. `None` lists every source.
    pub job: Option<crate::persistence::job_runs::BackgroundJob>,
    /// Whether runs that changed nothing and quiet changes are listed.
    pub show_quiet: bool,
}

/// Where a page of the full log starts: the last entry the page before
/// listed.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLogCursor {
    /// When that entry happened.
    /// Unit: epoch_millisecond.
    pub at: crate::WholeNumber,
    pub source: FfiLogSource,
    /// Its row id in its source.
    /// Unit: identifier.
    pub id: crate::WholeNumber,
}

/// One entry of the full log.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLogEntry {
    pub source: FfiLogSource,
    /// Its row id in its source. A run's is the id its page opens under.
    /// Unit: identifier.
    pub id: crate::WholeNumber,
    /// When it happened: a run's finish, a change's time, a check's end.
    /// Unit: epoch_millisecond.
    pub at: crate::WholeNumber,
    /// The run, on a run's entry. `None` on every other entry.
    pub run: Option<crate::persistence::job_runs::JobRunEntry>,
    /// The units of the run's counts, on a run's entry.
    pub units: Option<crate::persistence::job_registry::FfiJobUnits>,
    /// What happened, as the source states it: a ledger kind (formed, recut,
    /// joined, figure_changed and the like), a push outcome, a Garmin check's
    /// outcome, a rebuild's cause, upgrade, restore or clear, or a browser
    /// write's method. On a run's entry, the kind of its first change, empty
    /// when it changed no section or route.
    pub kind: String,
    /// The section, route or activity the entry opens. `None` when the
    /// library no longer holds it, or the entry opens no such page.
    pub opens: Option<String>,
    /// The name of what the entry is about: the section, route or activity,
    /// and on a run's entry its first section or route changed. `None` when
    /// no name is held.
    pub name: Option<String>,
    /// The sections a run changed.
    /// Unit: count.
    pub sections: u32,
    /// The routes a run changed.
    /// Unit: count.
    pub routes: u32,
    /// The activity changes a run wrote, or the new rides a Garmin check
    /// found.
    /// Unit: count.
    pub activities: u32,
    /// Whether the entry failed: a failed run or one with failures, a failed
    /// push, a refused or failed check, a rebuild.
    pub problem: bool,
    /// Whether the entry changed nothing, or is a change the athlete is told
    /// of only on asking.
    pub quiet: bool,
    /// The schema version an upgrade started from.
    /// Unit: index.
    pub from_version: Option<u32>,
    /// The schema version an upgrade reached.
    /// Unit: index.
    pub to_version: Option<u32>,
    /// What a browser write said it did, or a rebuild's message. `None`
    /// elsewhere.
    pub detail: Option<String>,
}

/// One page of the full log, newest first.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLogPage {
    /// Fifty entries at most.
    pub entries: Vec<FfiLogEntry>,
    /// Where the next page starts. `None` once the log holds no more.
    pub next: Option<FfiLogCursor>,
    /// When the oldest entry any source holds happened, which is when the
    /// log begins. `None` while it holds nothing.
    /// Unit: epoch_millisecond.
    pub begins_at: Option<crate::WholeNumber>,
}
