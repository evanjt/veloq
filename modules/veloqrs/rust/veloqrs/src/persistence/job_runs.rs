//! Each background job's last run, and the runs before it: when each finished,
//! how it ended and what it handled and changed.
//!
//! The phases the jobs report while running are process-global and start at
//! idle on every launch, and the attempt store forgets a key once its work
//! lands, so neither can say what the last run did after a relaunch. This is
//! the one durable answer. `job_runs` holds one row per job, replaced on each
//! run. `job_run_log` holds the history, appended by the same write and
//! trimmed to the newest [`HISTORY_ROWS`] runs no older than [`HISTORY_DAYS`].
//! `job_run_items` holds what a history run touched, under its key, and goes
//! with the run when it is trimmed.
//!
//! The summary annotates the work, it is not the work. A write that fails is
//! logged and the job carries on as if it had landed. The exception is a run
//! that changes sections: its row is written in the transaction that writes
//! its changes, under its [`RunKey`], so the changes and the run land or fail
//! together.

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

/// A run's durable name: 16 hex characters minted when the run starts.
///
/// The history row of the run carries it, and so does every ledger row and
/// line version the run wrote. A row id cannot stand in for it: the history
/// gives a trimmed id again, a salvage carries the ledger and not the history,
/// and a VACUUM renumbers a line version's row id. A row written before keys
/// were kept carries none and reads as an unknown run.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct RunKey(String);

impl RunKey {
    /// A key no other run holds. The random draw falls back to the clock and a
    /// process counter, which two runs of one install never share either.
    pub(crate) fn mint() -> Self {
        let mut bytes = [0u8; 8];
        if getrandom::fill(&mut bytes).is_err() {
            static MINTED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            let count = MINTED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let clock = u64::try_from(super::attempts::now_ms()).unwrap_or_default();
            bytes = ((clock << 16) ^ count).to_be_bytes();
        }
        Self(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
    }

    /// The key a stored row holds.
    pub(crate) fn from_stored(key: String) -> Self {
        Self(key)
    }

    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

/// The `schema_info` key under which a transaction that writes a run's
/// changes holds the run's key, from its first ledger write until just before
/// it commits. The insert triggers of `section_history` and
/// `section_geometry` give each row inserted meanwhile that key, whichever
/// writer inserted it, so a row written in that transaction names the run and
/// a row written in any other names none. The triggers name the key as this
/// text.
const HELD_RUN_KEY: &str = "run_key_held";

/// Hold `key` for the ledger rows the transaction on `conn` writes from here.
pub(crate) fn hold_run_key(conn: &Connection, key: &RunKey) -> SqlResult<()> {
    super::schema_info::set(conn, HELD_RUN_KEY, key.as_str())
}

/// Stop holding a key, before the transaction that held it commits.
pub(crate) fn release_run_key(conn: &Connection) -> SqlResult<()> {
    super::schema_info::delete(conn, HELD_RUN_KEY)
}

/// Write `run` under `key` on `conn`, inside the caller's transaction, and
/// return the error rather than log it: the caller's changes and the run that
/// made them land or fail together. A second write under the same key is the
/// same run going on, so it replaces the counts and the end and keeps the
/// earliest start.
pub(crate) fn write_keyed_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    key: &RunKey,
) -> SqlResult<()> {
    write_run(conn, run, started_at, None, Some(key), None)
}

/// [`record_job_run`] for a run with a key: a second record under the same key
/// updates the one history row rather than adding another.
pub(crate) fn record_keyed_job_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    key: &RunKey,
) {
    record_run(conn, run, started_at, None, Some(key), None);
}

/// Settle the counts and the end of a run already written under `key`, once
/// they are known later than its finish. `run.finished_at` and `started_at`
/// are the run's own, and the row keeps them: the later pass moves neither.
///
/// The history row is updated through its key. When trimming took it, the
/// row is written again with the original times, so the run reads once.
/// The job's last-run row is rewritten only while it is still this run's, a
/// later run having replaced it otherwise.
///
/// Never fails its caller, as [`record_job_run`].
pub(crate) fn settle_keyed_job_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    key: &RunKey,
) {
    let settled = conn
        .execute_batch("SAVEPOINT job_run_settle")
        .and_then(|()| settle_keyed_run(conn, run, started_at, key))
        .and_then(|()| conn.execute_batch("RELEASE job_run_settle"));
    if let Err(e) = settled {
        let _ = conn.execute_batch("ROLLBACK TO job_run_settle; RELEASE job_run_settle");
        log::warn!(
            "veloqrs: [job_runs] Could not settle the last {} run: {}",
            run.job.token(),
            e
        );
    }
}

fn settle_keyed_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    key: &RunKey,
) -> SqlResult<()> {
    let updated = conn
        .prepare_cached(
            "UPDATE job_run_log SET
                 outcome = ?2, handled = ?3, added = ?4, changed = ?5, retired = ?6,
                 failed = ?7, ended_because = ?8, items_left = ?9
             WHERE run_key = ?1",
        )?
        .execute(params![
            key.as_str(),
            run.outcome.token(),
            run.handled,
            run.added,
            run.changed,
            run.retired,
            run.failed,
            run.ended_because.map(FfiRunEnd::token),
            run.left,
        ])?;
    if updated == 0 {
        conn.prepare_cached(
            "INSERT INTO job_run_log
                 (job, started_at, finished_at, outcome, handled, added, changed, retired,
                  failed, cause, ended_because, items_left, run_key)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)",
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
            run.ended_because.map(FfiRunEnd::token),
            run.left,
            key.as_str(),
        ])?;
    }
    conn.prepare_cached(
        "UPDATE job_runs SET
             outcome = ?3, handled = ?4, added = ?5, changed = ?6, retired = ?7,
             failed = ?8, ended_because = ?9, items_left = ?10
         WHERE job = ?1 AND finished_at = ?2",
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
    Ok(())
}

/// The key of each history row of `job`, oldest first, `None` for a row
/// written before keys were kept.
#[cfg(test)]
pub(crate) fn run_keys_of(conn: &Connection, job: BackgroundJob) -> SqlResult<Vec<Option<String>>> {
    let mut stmt =
        conn.prepare_cached("SELECT run_key FROM job_run_log WHERE job = ?1 ORDER BY id")?;
    let keys = stmt.query_map([job.token()], |row| row.get(0))?;
    keys.collect()
}

/// Store `run` as its job's last run, replacing the one before, and add it to
/// the history with the epoch milliseconds it started at, `None` when the
/// start is not known.
///
/// Never fails its caller: a summary that cannot be written is logged, and the
/// job it describes has already done its work.
pub fn record_job_run(conn: &Connection, run: &JobRun, started_at: Option<i64>) {
    record_run(conn, run, started_at, None, None, None);
}

/// [`record_job_run`] for a run that names what it touched. The items are
/// written with the run, in its savepoint, under a key minted for it, and an
/// empty list records that it touched nothing. A run [`worth_a_row`] refuses
/// keeps no items, as it keeps no history row.
pub fn record_job_run_items(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    items: &[RunItem],
) {
    record_run(conn, run, started_at, None, None, Some(items));
}

/// Store `run` as its job's last run and add no row to the history: a run
/// that found nothing to do, which would otherwise push the runs that did
/// something out of the log.
pub fn record_job_mark(conn: &Connection, run: &JobRun) {
    if let Err(e) = write_mark(conn, run) {
        log::warn!(
            "veloqrs: [job_runs] Could not record the last {} run: {}",
            run.job.token(),
            e
        );
    }
}

/// Store a sync's run, with when it started and what started it.
pub fn record_sync_run(conn: &Connection, run: &JobRun, started_at: Option<i64>, cause: SyncCause) {
    record_run(conn, run, started_at, Some(cause), None, None);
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
fn record_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    cause: Option<SyncCause>,
    key: Option<&RunKey>,
    items: Option<&[RunItem]>,
) {
    let written = conn
        .execute_batch("SAVEPOINT job_run")
        .and_then(|()| write_run(conn, run, started_at, cause, key, items))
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

fn write_mark(conn: &Connection, run: &JobRun) -> SqlResult<()> {
    write_mark_counted(conn, run, None)
}

fn write_mark_counted(
    conn: &Connection,
    run: &JobRun,
    counts: Option<&RoleCounts>,
) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT OR REPLACE INTO job_runs
             (job, finished_at, outcome, handled, added, changed, retired, failed,
              ended_because, items_left, arrived, skipped)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
        counts.map(|counts| counts.arrived),
        counts.map(|counts| counts.skipped),
    ])?;
    Ok(())
}

fn write_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    cause: Option<SyncCause>,
    key: Option<&RunKey>,
    items: Option<&[RunItem]>,
) -> SqlResult<()> {
    let kept = items.map(kept_items);
    let counts = kept.as_ref().map(|(counts, _)| counts);
    write_mark_counted(conn, run, counts)?;
    if !worth_a_row(run) && key.is_none() {
        return Ok(());
    }
    // A run that names its items needs a key to hold them under.
    let minted;
    let key = match (key, &kept) {
        (Some(key), _) => Some(key),
        (None, Some(_)) => {
            minted = RunKey::mint();
            Some(&minted)
        }
        (None, None) => None,
    };
    // One row per key: a run that writes again is the same run going on, so
    // the newest counts and end stand and the earliest start is kept.
    conn.prepare_cached(
        "INSERT INTO job_run_log
             (job, started_at, finished_at, outcome, handled, added, changed, retired, failed,
              cause, ended_because, items_left, run_key, arrived, skipped)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_key) DO UPDATE SET
             started_at = COALESCE(MIN(job_run_log.started_at, excluded.started_at),
                                   job_run_log.started_at, excluded.started_at),
             finished_at = excluded.finished_at,
             outcome = excluded.outcome,
             handled = excluded.handled,
             added = excluded.added,
             changed = excluded.changed,
             retired = excluded.retired,
             failed = excluded.failed,
             cause = excluded.cause,
             ended_because = excluded.ended_because,
             items_left = excluded.items_left,
             arrived = COALESCE(excluded.arrived, job_run_log.arrived),
             skipped = COALESCE(excluded.skipped, job_run_log.skipped)",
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
        key.map(RunKey::as_str),
        counts.map(|counts| counts.arrived),
        counts.map(|counts| counts.skipped),
    ])?;
    if let (Some(key), Some((_, rows))) = (key, &kept) {
        write_items(conn, key, rows)?;
    }
    let oldest_kept = run.finished_at.0 - HISTORY_DAYS * 86_400_000;
    // A run's items go with its history row, so the trimmed rows are named
    // before they are deleted.
    conn.prepare_cached(
        "DELETE FROM job_run_items
         WHERE run_key IN (SELECT run_key FROM job_run_log
                           WHERE run_key IS NOT NULL
                             AND (finished_at < ?1
                                  OR id NOT IN (SELECT id FROM job_run_log
                                                ORDER BY finished_at DESC, id DESC
                                                LIMIT ?2)))",
    )?
    .execute(params![oldest_kept, HISTORY_ROWS])?;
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

/// The most items a run keeps for each role. Its counts stay the true totals.
pub const ITEMS_PER_ROLE: usize = 500;

/// What a run did with one item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum RunItemRole {
    /// It arrived to start the run, as a notice of a new activity does.
    Trigger,
    Added,
    Changed,
    Removed,
    Failed,
    /// The run passed over it, for the reason it gives.
    Skipped,
}

impl RunItemRole {
    pub(crate) const ALL: [Self; 6] = [
        Self::Trigger,
        Self::Added,
        Self::Changed,
        Self::Removed,
        Self::Failed,
        Self::Skipped,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::Trigger => "trigger",
            Self::Added => "added",
            Self::Changed => "changed",
            Self::Removed => "removed",
            Self::Failed => "failed",
            Self::Skipped => "skipped",
        }
    }

    /// The role a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|role| role.token() == token)
    }
}

/// What kind of thing a run touched.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum RunItemKind {
    /// A stored activity, by its key.
    Activity,
    Section,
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

impl RunItemKind {
    pub(crate) const ALL: [Self; 7] = [
        Self::Activity,
        Self::Section,
        Self::File,
        Self::Recording,
        Self::Month,
        Self::Import,
        Self::Index,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::Activity => "activity",
            Self::Section => "section",
            Self::File => "file",
            Self::Recording => "recording",
            Self::Month => "month",
            Self::Import => "import",
            Self::Index => "index",
        }
    }

    /// The kind a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.token() == token)
    }
}

/// One item a run touched, as the run names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunItem {
    pub role: RunItemRole,
    pub kind: RunItemKind,
    /// The item's own id: an activity's key, a file's name.
    pub id: String,
    /// The part of the item the row is about, empty for the whole item, so one
    /// activity can appear once for each part a run repaired.
    pub detail: String,
    /// What the item was called when the run touched it, shown only when the
    /// library no longer opens it.
    pub label: Option<String>,
    /// Why it failed or was skipped, as the token of a run's end
    /// ([`FfiRunEnd::token`]), so the app words it in the athlete's language.
    pub reason: Option<String>,
}

impl RunItem {
    pub fn new(role: RunItemRole, kind: RunItemKind, id: impl Into<String>) -> Self {
        Self {
            role,
            kind,
            id: id.into(),
            detail: String::new(),
            label: None,
            reason: None,
        }
    }

    pub fn activity(role: RunItemRole, id: impl Into<String>) -> Self {
        Self::new(role, RunItemKind::Activity, id)
    }

    #[must_use]
    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = detail.into();
        self
    }

    #[must_use]
    pub fn with_label(mut self, label: impl Into<String>) -> Self {
        self.label = Some(label.into());
        self
    }

    #[must_use]
    pub fn with_reason(mut self, reason: impl Into<String>) -> Self {
        self.reason = Some(reason.into());
        self
    }

    /// Whether a ledger already holds this change under the run's key. The
    /// section ledger keeps every section a run added, changed or removed, so
    /// a second copy here could only disagree with it.
    fn ledger_holds(&self) -> bool {
        self.kind == RunItemKind::Section
            && matches!(
                self.role,
                RunItemRole::Added | RunItemRole::Changed | RunItemRole::Removed
            )
    }
}

/// The counts a run's items give for the roles `JobRun` has no count of.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct RoleCounts {
    arrived: u32,
    skipped: u32,
}

/// The items a run keeps, each once, with no change a ledger holds and at most
/// [`ITEMS_PER_ROLE`] of a role, and the counts of every distinct item before
/// the cap.
fn kept_items(items: &[RunItem]) -> (RoleCounts, Vec<&RunItem>) {
    let mut seen = std::collections::HashSet::new();
    let mut per_role = std::collections::HashMap::<RunItemRole, usize>::new();
    let mut counts = RoleCounts::default();
    let mut kept = Vec::new();
    for item in items {
        if item.ledger_holds()
            || !seen.insert((item.role, item.kind, item.id.as_str(), item.detail.as_str()))
        {
            continue;
        }
        match item.role {
            RunItemRole::Trigger => counts.arrived = counts.arrived.saturating_add(1),
            RunItemRole::Skipped => counts.skipped = counts.skipped.saturating_add(1),
            _ => {}
        }
        let held = per_role.entry(item.role).or_default();
        if *held < ITEMS_PER_ROLE {
            *held += 1;
            kept.push(item);
        }
    }
    (counts, kept)
}

/// Replace the items held under `key` with `items`: a run written again under
/// its key is the same run going on, and its newest list stands.
fn write_items(conn: &Connection, key: &RunKey, items: &[&RunItem]) -> SqlResult<()> {
    conn.prepare_cached("DELETE FROM job_run_items WHERE run_key = ?1")?
        .execute([key.as_str()])?;
    let mut insert = conn.prepare_cached(
        "INSERT INTO job_run_items (run_key, role, item_kind, item_id, detail, label, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )?;
    for item in items {
        insert.execute(params![
            key.as_str(),
            item.role.token(),
            item.kind.token(),
            item.id,
            item.detail,
            item.label,
            item.reason,
        ])?;
    }
    Ok(())
}

/// Drop every past run's item naming the activity `id`, inside the caller's
/// removal: a run's list keeps nothing the athlete has let go.
pub(crate) fn forget_activity_items(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.prepare_cached("DELETE FROM job_run_items WHERE item_kind = ?1 AND item_id = ?2")?
        .execute(params![RunItemKind::Activity.token(), id])?;
    Ok(())
}

/// One item of a past run, as the reader resolves it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunItemRead {
    pub role: RunItemRole,
    pub kind: RunItemKind,
    /// The id the run named.
    pub id: String,
    pub detail: String,
    /// The key the item opens under now, the one a merge moved it to, `None`
    /// when the library no longer holds it.
    pub opens: Option<String>,
    /// The library's name for it, else the label the run kept.
    pub name: Option<String>,
    pub reason: Option<String>,
}

/// What one past run touched.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunItems {
    /// Items that arrived to start the run.
    /// Unit: count.
    pub arrived: u32,
    /// Items the run passed over.
    /// Unit: count.
    pub skipped: u32,
    /// The kept items, by role, kind and id.
    pub items: Vec<RunItemRead>,
}

/// What the run with history id `entry_id` touched. `None` when the history no
/// longer holds the run or it recorded no items, every run from before items
/// were kept included. An item this build does not know, written by a newer
/// one, is left out.
pub fn job_run_items(conn: &Connection, entry_id: i64) -> SqlResult<Option<RunItems>> {
    use rusqlite::OptionalExtension;
    let found: Option<(Option<String>, Option<u32>, Option<u32>)> = conn
        .prepare_cached("SELECT run_key, arrived, skipped FROM job_run_log WHERE id = ?1")?
        .query_row([entry_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .optional()?;
    let Some((Some(key), Some(arrived), Some(skipped))) = found else {
        return Ok(None);
    };
    let mut stmt = conn.prepare_cached(
        "SELECT role, item_kind, item_id, detail, label, reason
         FROM job_run_items WHERE run_key = ?1
         ORDER BY role, item_kind, item_id, detail",
    )?;
    let stored = stmt
        .query_map([key], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let mut items = Vec::with_capacity(stored.len());
    for (role, kind, id, detail, label, reason) in stored {
        let (Some(role), Some(kind)) = (
            RunItemRole::from_token(&role),
            RunItemKind::from_token(&kind),
        ) else {
            log::warn!("veloqrs: [job_runs] Skipping a run item {role} {kind}");
            continue;
        };
        let (opens, name) = match kind {
            RunItemKind::Activity => match opened_activity(conn, &id)? {
                Some((key, name)) => (Some(key), name.or(label)),
                None => (None, label),
            },
            _ => (None, label),
        };
        items.push(RunItemRead {
            role,
            kind,
            id,
            detail,
            opens,
            name,
            reason,
        });
    }
    items.sort_by(|a, b| {
        (a.role, a.kind, &a.id, &a.detail).cmp(&(b.role, b.kind, &b.id, &b.detail))
    });
    Ok(Some(RunItems {
        arrived,
        skipped,
        items,
    }))
}

/// The key an activity opens under and the library's name for it, `None`
/// when nothing is stored under the id or the key a merge moved it to.
fn opened_activity(conn: &Connection, id: &str) -> SqlResult<Option<(String, Option<String>)>> {
    use rusqlite::OptionalExtension;
    let held = |key: &str| -> SqlResult<bool> {
        conn.prepare_cached("SELECT 1 FROM activity_bodies WHERE activity_id = ?1")?
            .query_row([key], |_| Ok(()))
            .optional()
            .map(|found| found.is_some())
    };
    let key = if held(id)? {
        id.to_string()
    } else {
        let key = super::ride_sources::stored_key(conn, id)?;
        if key == id || !held(&key)? {
            return Ok(None);
        }
        key
    };
    let name: Option<String> = conn
        .prepare_cached("SELECT name FROM activity_metrics WHERE activity_id = ?1")?
        .query_row([&key], |row| row.get(0))
        .optional()?
        .flatten();
    Ok(Some((key, name.filter(|name| !name.is_empty()))))
}

#[cfg(test)]
#[path = "tests/job_runs.rs"]
mod tests;
