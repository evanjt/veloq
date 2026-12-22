//! Each background job's last run, and the runs before it: when each finished,
//! how it ended and what it handled and changed.
//!
//! The phases the jobs report while running are process-global and start at
//! idle on every launch, and the attempt store forgets a key once its work
//! lands, so neither can say what the last run did after a relaunch. This is
//! the one durable answer. `job_runs` holds one row per job, replaced on each
//! run. `job_run_log` holds the history, appended by the same write and
//! trimmed to the newest [`HISTORY_ROWS`] runs no older than [`HISTORY_DAYS`].
//!
//! The summary annotates the work, it is not the work. A write that fails is
//! logged and the job carries on as if it had landed.

use rusqlite::{Connection, Result as SqlResult, params};

/// A job that records its last run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackgroundJob {
    Detection,
    ElevationBackfill,
    StreamBackfill,
    Cutover,
    PassRecount,
    LibraryCheck,
    PartRepair,
    TemperatureBackfill,
    /// The pass that writes again, from what the phone keeps, the parts of a
    /// ride stored under an older derivation version.
    PartRederive,
    /// The intervals.icu sync, the default pass or one date window.
    Sync,
    /// The download of the original files intervals.icu keeps.
    OriginalFiles,
    /// The pull of rides and their files from Garmin.
    GarminPull,
    /// An import of a collection of activity files.
    CollectionImport,
    /// A backup of the record, its packs or its wellness.
    Backup,
    /// The bulk download of every track a date range still owes.
    TrackDownload,
    /// The fetch again of a list of activities.
    ActivityRefetch,
    /// The drain of the recording upload queue.
    RecordingUpload,
    /// The pass that draws the heatmap tiles.
    HeatmapTiles,
    /// The pass that measures each activity's new ground.
    NewGround,
    /// The download of the offline base map around the athlete's rides.
    OfflineMap,
    /// The regroup of routes off the engine lock.
    RouteGrouping,
    /// The bulk export of the library's tracks to an archive.
    GpxExport,
}

impl BackgroundJob {
    pub(crate) const ALL: [Self; 22] = [
        Self::Detection,
        Self::ElevationBackfill,
        Self::StreamBackfill,
        Self::Cutover,
        Self::PassRecount,
        Self::LibraryCheck,
        Self::PartRepair,
        Self::TemperatureBackfill,
        Self::PartRederive,
        Self::Sync,
        Self::OriginalFiles,
        Self::GarminPull,
        Self::CollectionImport,
        Self::Backup,
        Self::TrackDownload,
        Self::ActivityRefetch,
        Self::RecordingUpload,
        Self::HeatmapTiles,
        Self::NewGround,
        Self::OfflineMap,
        Self::RouteGrouping,
        Self::GpxExport,
    ];

    /// The stored token, which is also the id the app names the job by.
    pub fn token(self) -> &'static str {
        match self {
            Self::Detection => "detection",
            Self::ElevationBackfill => "elevationBackfill",
            Self::StreamBackfill => "streamBackfill",
            Self::Cutover => "cutover",
            Self::PassRecount => "passRecount",
            Self::LibraryCheck => "libraryCheck",
            Self::PartRepair => "partRepair",
            Self::TemperatureBackfill => "temperatureBackfill",
            Self::PartRederive => "rederive",
            Self::Sync => "sync",
            Self::OriginalFiles => "originalFiles",
            Self::GarminPull => "garminPull",
            Self::CollectionImport => "collectionImport",
            Self::Backup => "backup",
            Self::TrackDownload => "trackDownload",
            Self::ActivityRefetch => "activityRefetch",
            Self::RecordingUpload => "recordingUpload",
            Self::HeatmapTiles => "heatmapTiles",
            Self::NewGround => "newGround",
            Self::OfflineMap => "offlineMap",
            Self::RouteGrouping => "routeGrouping",
            Self::GpxExport => "gpxExport",
        }
    }

    /// The job a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|job| job.token() == token)
    }
}

impl serde::Serialize for BackgroundJob {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.token())
    }
}

// The app keys its rows on the token, so the job crosses as it.
uniffi::custom_type!(BackgroundJob, String, {
    lower: |job| job.token().to_string(),
    try_lift: |token| match BackgroundJob::from_token(&token) {
        Some(job) => Ok(job),
        None => uniffi::deps::anyhow::bail!("{token} names no background job"),
    },
});

/// How a run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunOutcome {
    /// Everything it set out to do landed.
    Complete,
    /// It finished and left items a later run retries.
    Partial,
    /// It ended without finishing.
    Failed,
    /// The athlete held it until the app is next opened.
    Paused,
    /// The athlete stopped it.
    Stopped,
    /// intervals.icu refused it, or the request budget deferred it, and the
    /// engine resumes it when that lifts. Owed, not failed.
    Deferred,
}

impl RunOutcome {
    pub(crate) const ALL: [Self; 6] = [
        Self::Complete,
        Self::Partial,
        Self::Failed,
        Self::Paused,
        Self::Stopped,
        Self::Deferred,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::Complete => "complete",
            Self::Partial => "partial",
            Self::Failed => "failed",
            Self::Paused => "paused",
            Self::Stopped => "stopped",
            Self::Deferred => "deferred",
        }
    }

    /// The outcome a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|outcome| outcome.token() == token)
    }
}

impl serde::Serialize for RunOutcome {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.token())
    }
}

// The app reads the outcome by its token, so it crosses as it.
uniffi::custom_type!(RunOutcome, String, {
    lower: |outcome| outcome.token().to_string(),
    try_lift: |token| match RunOutcome::from_token(&token) {
        Some(outcome) => Ok(outcome),
        None => uniffi::deps::anyhow::bail!("{token} names no run outcome"),
    },
});

/// What started a sync.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncCause {
    /// The app opened its library.
    Launch,
    /// The app came back from the background.
    Foreground,
    /// The athlete asked: a pull to refresh, or a source just connected.
    Pull,
    /// A screen asked for a date window the library does not hold yet.
    Navigation,
    /// The engine started it itself: a refusal lifting, the connection coming
    /// back, a restore or a wipe ending, or a run the slot refused earlier.
    Schedule,
}

impl SyncCause {
    pub(crate) const ALL: [Self; 5] = [
        Self::Launch,
        Self::Foreground,
        Self::Pull,
        Self::Navigation,
        Self::Schedule,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::Launch => "launch",
            Self::Foreground => "foreground",
            Self::Pull => "pull",
            Self::Navigation => "navigation",
            Self::Schedule => "schedule",
        }
    }

    /// The cause a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|cause| cause.token() == token)
    }
}

impl serde::Serialize for SyncCause {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.token())
    }
}

// The app reads the cause by its token, so it crosses as it.
uniffi::custom_type!(SyncCause, String, {
    lower: |cause| cause.token().to_string(),
    try_lift: |token| match SyncCause::from_token(&token) {
        Some(cause) => Ok(cause),
        None => uniffi::deps::anyhow::bail!("{token} names no sync cause"),
    },
});

/// Why a run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRunEnd {
    /// It did everything it set out to do.
    Finished,
    /// The day's share of requests was spent, and the rest waits for it to reset.
    DayShareSpent,
    /// intervals.icu or another server asked it to wait.
    ServerWait,
    /// The device lost its connection.
    Offline,
    /// The athlete stopped or paused it.
    Stopped,
    /// The app left the foreground or closed while it ran.
    AppClosed,
    /// What is left cannot be reached: no file, no track, no stored source.
    OutOfReach,
    /// It failed, for the reason the failure reads as.
    Error {
        reason: super::job_failures::FfiJobFailureReason,
    },
}

impl FfiRunEnd {
    /// The stored token. An error is `error:` followed by its reason's token.
    pub fn token(self) -> String {
        match self {
            Self::Finished => "finished".to_string(),
            Self::DayShareSpent => "dayShareSpent".to_string(),
            Self::ServerWait => "serverWait".to_string(),
            Self::Offline => "offline".to_string(),
            Self::Stopped => "stopped".to_string(),
            Self::AppClosed => "appClosed".to_string(),
            Self::OutOfReach => "outOfReach".to_string(),
            Self::Error { reason } => format!("error:{}", reason.token()),
        }
    }

    /// The end a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        if let Some(reason) = token.strip_prefix("error:") {
            return super::job_failures::FfiJobFailureReason::from_token(reason)
                .map(|reason| Self::Error { reason });
        }
        Some(match token {
            "finished" => Self::Finished,
            "dayShareSpent" => Self::DayShareSpent,
            "serverWait" => Self::ServerWait,
            "offline" => Self::Offline,
            "stopped" => Self::Stopped,
            "appClosed" => Self::AppClosed,
            "outOfReach" => Self::OutOfReach,
            _ => return None,
        })
    }

    /// The end of a run that failed for the reason `error` reads as.
    pub(crate) fn error(reason: super::job_failures::FfiJobFailureReason) -> Self {
        Self::Error { reason }
    }

    /// The end the text of a failed call reads as: an offline error is the
    /// connection, a refusal or a rate limit is the server's wait, anything
    /// else an error with its reason.
    pub(crate) fn from_error_text(text: &str) -> Self {
        use super::job_failures::{FfiJobFailureReason as R, reason_of};
        match reason_of(None, Some(text)) {
            R::Offline => Self::Offline,
            R::ServerRefused => Self::ServerWait,
            reason => Self::Error { reason },
        }
    }
}

/// The end a stored column holds: `None` for a row written before the engine
/// kept it, and for a token a newer build wrote.
fn run_end_of(token: Option<String>) -> Option<FfiRunEnd> {
    let token = token?;
    let end = FfiRunEnd::from_token(&token);
    if end.is_none() {
        log::warn!("veloqrs: [job_runs] A run ended by {token}, which this build does not know");
    }
    end
}

/// The most runs the history keeps.
pub const HISTORY_ROWS: i64 = 200;

/// The oldest run the history keeps, in days before the newest one written.
pub const HISTORY_DAYS: i64 = 90;

/// The runs one job's page lists, newest first.
pub const DETAIL_RUNS: u32 = 20;

/// One job's last run. A job leaves at zero the counts it has no measure of.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiJobRun")]
pub struct JobRun {
    /// detection, elevationBackfill, streamBackfill, cutover, passRecount,
    /// libraryCheck, partRepair, temperatureBackfill, rederive, sync,
    /// originalFiles, garminPull, collectionImport, backup, trackDownload,
    /// activityRefetch, recordingUpload, heatmapTiles, newGround, offlineMap,
    /// routeGrouping or gpxExport.
    pub job: BackgroundJob,
    /// When the run finished, in epoch milliseconds, from
    /// [`super::attempts::now_ms`].
    pub finished_at: crate::WholeNumber,
    /// complete, partial, failed, paused, stopped or deferred.
    pub outcome: RunOutcome,
    /// Items the run took on.
    /// Unit: count.
    pub handled: u32,
    /// Unit: count.
    pub added: u32,
    /// Unit: count.
    pub changed: u32,
    /// Unit: count.
    pub retired: u32,
    /// Unit: count.
    pub failed: u32,
    /// Why the run ended. `None` for a run written before the engine kept it.
    pub ended_because: Option<FfiRunEnd>,
    /// Items the run left owed for a later one. `None` when not known.
    /// Unit: count.
    pub left: Option<u32>,
}

/// One past run, as the history lists it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiJobRunEntry")]
pub struct JobRunEntry {
    /// The row's own id, unique within the history.
    pub id: crate::WholeNumber,
    pub job: BackgroundJob,
    /// When the run started, in epoch milliseconds. `None` for a job that
    /// does not say, and for a run an upgrade carried over.
    pub started_at: Option<crate::WholeNumber>,
    /// When the run finished, in epoch milliseconds.
    pub finished_at: crate::WholeNumber,
    pub outcome: RunOutcome,
    /// Unit: count.
    pub handled: u32,
    /// Unit: count.
    pub added: u32,
    /// Unit: count.
    pub changed: u32,
    /// Unit: count.
    pub retired: u32,
    /// Unit: count.
    pub failed: u32,
    /// What started a sync. `None` for every other job.
    pub cause: Option<SyncCause>,
    /// Why the run ended. `None` for a run written before the engine kept it.
    pub ended_because: Option<FfiRunEnd>,
    /// Items the run left owed for a later one. `None` when not known.
    /// Unit: count.
    pub left: Option<u32>,
}

/// Store `run` as its job's last run, replacing the one before, and add it to
/// the history with the epoch milliseconds it started at, `None` when the
/// start is not known.
///
/// Never fails its caller: a summary that cannot be written is logged, and the
/// job it describes has already done its work.
pub fn record_job_run(conn: &Connection, run: &JobRun, started_at: Option<i64>) {
    record_run(conn, run, started_at, None);
}

/// Store a sync's run, with when it started and what started it.
pub fn record_sync_run(conn: &Connection, run: &JobRun, started_at: Option<i64>, cause: SyncCause) {
    record_run(conn, run, started_at, Some(cause));
}

/// Whether `run` is worth a row in the history. A sync that added nothing,
/// changed nothing and did not fail is the common case of every foreground,
/// and listing each of them would bury the runs that did something.
fn worth_a_row(run: &JobRun) -> bool {
    run.job != BackgroundJob::Sync
        || run.added > 0
        || run.changed > 0
        || run.failed > 0
        || run.outcome == RunOutcome::Failed
}

/// The one write of a run: the last-run row and, when it is worth one, the
/// history row, under one savepoint so the two never disagree.
fn record_run(conn: &Connection, run: &JobRun, started_at: Option<i64>, cause: Option<SyncCause>) {
    let written = conn
        .execute_batch("SAVEPOINT job_run")
        .and_then(|()| write_run(conn, run, started_at, cause))
        .and_then(|()| conn.execute_batch("RELEASE job_run"));
    if let Err(e) = written {
        let _ = conn.execute_batch("ROLLBACK TO job_run; RELEASE job_run");
        log::warn!(
            "veloqrs: [job_runs] Could not record the last {} run: {}",
            run.job.token(),
            e
        );
    }
}

fn write_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    cause: Option<SyncCause>,
) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT OR REPLACE INTO job_runs
             (job, finished_at, outcome, handled, added, changed, retired, failed,
              ended_because, items_left)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )?
    .execute(params![
        run.job.token(),
        run.finished_at,
        run.outcome.token(),
        run.handled,
        run.added,
        run.changed,
        run.retired,
        run.failed,
        run.ended_because.map(FfiRunEnd::token),
        run.left,
    ])?;
    if !worth_a_row(run) {
        return Ok(());
    }
    conn.prepare_cached(
        "INSERT INTO job_run_log
             (job, started_at, finished_at, outcome, handled, added, changed, retired, failed,
              cause, ended_because, items_left)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )?
    .execute(params![
        run.job.token(),
        started_at,
        run.finished_at,
        run.outcome.token(),
        run.handled,
        run.added,
        run.changed,
        run.retired,
        run.failed,
        cause.map(SyncCause::token),
        run.ended_because.map(FfiRunEnd::token),
        run.left,
    ])?;
    let oldest_kept = run.finished_at.0 - HISTORY_DAYS * 86_400_000;
    conn.prepare_cached(
        "DELETE FROM job_run_log
         WHERE finished_at < ?1
            OR id NOT IN (SELECT id FROM job_run_log
                          ORDER BY finished_at DESC, id DESC LIMIT ?2)",
    )?
    .execute(params![oldest_kept, HISTORY_ROWS])?;
    Ok(())
}

/// The newest `limit` runs of the history, newest first. A row whose job,
/// outcome or cause this build does not know, written by a newer one, is
/// logged and left out.
pub fn job_run_history(conn: &Connection, limit: u32) -> SqlResult<Vec<JobRunEntry>> {
    history_of(conn, None, limit)
}

/// The newest `limit` runs of one job, newest first, with the same
/// treatment of rows this build does not know.
pub fn job_run_history_of(
    conn: &Connection,
    job: BackgroundJob,
    limit: u32,
) -> SqlResult<Vec<JobRunEntry>> {
    history_of(conn, Some(job), limit)
}

fn history_of(
    conn: &Connection,
    job: Option<BackgroundJob>,
    limit: u32,
) -> SqlResult<Vec<JobRunEntry>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {ENTRY_COLUMNS}
         FROM job_run_log WHERE ?1 IS NULL OR job = ?1
         ORDER BY finished_at DESC, id DESC LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![job.map(BackgroundJob::token), limit], entry_of)?;
    rows.filter_map(Result::transpose).collect()
}

/// One run of the history by its id, `None` when the history no longer holds
/// it or this build does not know its job or outcome.
pub fn job_run_entry(conn: &Connection, id: i64) -> SqlResult<Option<JobRunEntry>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {ENTRY_COLUMNS} FROM job_run_log WHERE id = ?1"
    ))?;
    let mut rows = stmt.query_map([id], entry_of)?;
    Ok(rows.next().transpose()?.flatten())
}

/// The columns [`entry_of`] reads, in its order.
const ENTRY_COLUMNS: &str = "id, job, started_at, finished_at, outcome, handled, added, changed, \
                             retired, failed, cause, ended_because, items_left";

/// A history row, `None` when this build does not know its job, outcome or
/// cause, written by a newer one.
fn entry_of(row: &rusqlite::Row<'_>) -> SqlResult<Option<JobRunEntry>> {
    let job: String = row.get(1)?;
    let outcome: String = row.get(4)?;
    let cause: Option<String> = row.get(10)?;
    let known_cause = cause.as_deref().map(SyncCause::from_token);
    let (Some(job), Some(outcome), None | Some(Some(_))) = (
        BackgroundJob::from_token(&job),
        RunOutcome::from_token(&outcome),
        known_cause,
    ) else {
        log::warn!("veloqrs: [job_runs] Skipping a logged {job} run ending {outcome} ({cause:?})");
        return Ok(None);
    };
    Ok(Some(JobRunEntry {
        id: row.get(0)?,
        job,
        started_at: row.get(2)?,
        finished_at: row.get(3)?,
        outcome,
        handled: row.get(5)?,
        added: row.get(6)?,
        changed: row.get(7)?,
        retired: row.get(8)?,
        failed: row.get(9)?,
        cause: known_cause.flatten(),
        ended_because: run_end_of(row.get(11)?),
        left: row.get(12)?,
    }))
}

/// Every job's last run, in job order. A job that has never run on this
/// install has no row, and a row whose job or outcome this build does not know,
/// written by a newer one, is logged and left out.
pub fn job_runs(conn: &Connection) -> SqlResult<Vec<JobRun>> {
    let mut stmt = conn.prepare_cached(
        "SELECT job, finished_at, outcome, handled, added, changed, retired, failed,
                ended_because, items_left
         FROM job_runs ORDER BY job",
    )?;
    let rows = stmt.query_map([], |row| {
        let job: String = row.get(0)?;
        let outcome: String = row.get(2)?;
        let (Some(job), Some(outcome)) = (
            BackgroundJob::from_token(&job),
            RunOutcome::from_token(&outcome),
        ) else {
            log::warn!("veloqrs: [job_runs] Skipping a {job} run ending {outcome}");
            return Ok(None);
        };
        Ok(Some(JobRun {
            job,
            finished_at: row.get(1)?,
            outcome,
            handled: row.get(3)?,
            added: row.get(4)?,
            changed: row.get(5)?,
            retired: row.get(6)?,
            failed: row.get(7)?,
            ended_because: run_end_of(row.get(8)?),
            left: row.get(9)?,
        }))
    })?;
    rows.filter_map(Result::transpose).collect()
}

#[cfg(test)]
#[path = "tests/job_runs.rs"]
mod tests;
