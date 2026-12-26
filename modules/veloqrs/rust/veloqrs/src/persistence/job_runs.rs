//! Each background job's last run, and the runs before it: when each finished,
//! how it ended and what it handled and changed.
//!
//! The phases the jobs report while running are process-global and start at
//! idle on every launch, and the attempt store forgets a key once its work
//! lands, so neither can say what the last run did after a relaunch. This is
//! the one durable answer. `job_runs` holds one row per job, replaced on each
//! run. `job_run_log` holds the history, appended by the same write and
//! trimmed per job: a run that changed something stays, and every other run
//! keeps the newest [`HISTORY_RUNS_PER_JOB`] of its job.
//! `job_run_items` holds what a history run touched, under its key, and goes
//! with the run when it is trimmed.
//!
//! The summary annotates the work, it is not the work. A write that fails is
//! logged and the job carries on as if it had landed. The exception is a run
//! that changes sections: its row is written in the transaction that writes
//! its changes, under its [`RunKey`], so the changes and the run land or fail
//! together.

use rusqlite::{Connection, Result as SqlResult, params};

use super::cutover;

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
    /// The passes that work out, from what is stored, each activity's best
    /// efforts, zone times, curve figures and map line.
    ActivityFigures,
    /// The copy of the catalogue a rebuilt library owes from the file it
    /// replaced.
    LibraryCopy,
    /// The pass that stores again, from the originals the phone kept, the
    /// activities whose rows are gone.
    KeptFileRestore,
    /// The app's read of a phone health store, counted by the engine.
    HealthRead,
    /// The swap of Garmin's file onto intervals.icu's, whether the athlete
    /// asked for one ride or the automatic pass took the new ones.
    GarminSwap,
}

impl BackgroundJob {
    pub(crate) const ALL: [Self; 27] = [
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
        Self::ActivityFigures,
        Self::LibraryCopy,
        Self::KeptFileRestore,
        Self::HealthRead,
        Self::GarminSwap,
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
            Self::ActivityFigures => "activityFigures",
            Self::LibraryCopy => "libraryCopy",
            Self::KeptFileRestore => "restoreFromFiles",
            Self::HealthRead => "healthRead",
            Self::GarminSwap => "garminSwap",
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
    /// The storage set aside for maps is full.
    StorageFull,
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
            Self::StorageFull => "storageFull".to_string(),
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
            "storageFull" => Self::StorageFull,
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

/// The runs one job keeps beyond those that changed something. Age is no rule:
/// the run behind a change from a year ago is still the answer to why.
pub const HISTORY_RUNS_PER_JOB: i64 = 100;

/// The jobs whose run that added, changed or removed something is kept for
/// good. Drawing tiles or a backup is no change to the library.
const CHANGING_JOBS: [BackgroundJob; 7] = [
    BackgroundJob::Sync,
    BackgroundJob::CollectionImport,
    BackgroundJob::GarminPull,
    BackgroundJob::TrackDownload,
    BackgroundJob::PartRepair,
    BackgroundJob::PartRederive,
    BackgroundJob::PassRecount,
];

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
    /// routeGrouping, gpxExport, activityFigures, libraryCopy, restoreFromFiles,
    /// healthRead or garminSwap.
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
    /// Whether the run recorded its counts. A route grouping run written
    /// before arrivals were kept holds zeros that mean nothing, so a screen
    /// must not read them as "no change". Every other job always counts.
    pub counts_recorded: bool,
    /// The counts are still owed to elevation, so the counts read as none
    /// until the run settles them.
    pub counts_owed: bool,
    /// The part of the job that ran, `None` for a job with one part and for a
    /// run written before parts were kept.
    pub part: Option<RunPart>,
    /// What the run wrote or fetched. `None` when not recorded.
    /// Unit: byte.
    pub bytes: Option<crate::WholeNumber>,
    /// Where the run's time went, in the order the run took the phases. Empty
    /// when not recorded.
    pub phases: Vec<RunPhase>,
}

/// The part of a job a run took, for a job that runs in parts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiRunPart")]
pub enum RunPart {
    /// The backup of the record.
    Record,
    /// The backup of the activities.
    Activities,
    /// The backup of the wellness rows.
    Wellness,
    /// The offline map's base ground.
    Ground,
    /// The offline map's terrain.
    Terrain,
}

impl RunPart {
    pub fn token(self) -> &'static str {
        match self {
            Self::Record => "record",
            Self::Activities => "activities",
            Self::Wellness => "wellness",
            Self::Ground => "ground",
            Self::Terrain => "terrain",
        }
    }

    pub fn from_token(token: &str) -> Option<Self> {
        Some(match token {
            "record" => Self::Record,
            "activities" => Self::Activities,
            "wellness" => Self::Wellness,
            "ground" => Self::Ground,
            "terrain" => Self::Terrain,
            _ => return None,
        })
    }
}

/// The phases a run may name. A token outside this list is dropped, so a run
/// never stores free text.
pub const PHASE_TOKENS: [&str; 8] = [
    "signatures",
    "grouping",
    "matching",
    "writing",
    "detection",
    "refinement",
    "naming",
    "rebuild",
];

/// One phase of a run and the time it took.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiRunPhase")]
pub struct RunPhase {
    /// One of [`PHASE_TOKENS`].
    pub phase: String,
    /// Unit: millisecond.
    pub millis: u32,
}

impl RunPhase {
    fn from_text(text: Option<&str>) -> Vec<Self> {
        text.into_iter()
            .flat_map(|text| text.split(','))
            .filter_map(|pair| {
                let (phase, millis) = pair.split_once(':')?;
                PHASE_TOKENS.contains(&phase).then_some(())?;
                Some(Self {
                    phase: phase.to_string(),
                    millis: millis.parse().ok()?,
                })
            })
            .take(PHASE_TOKENS.len())
            .collect()
    }
}

/// What a run says beyond its counts: which part of its job ran, how large it
/// was and where its time went. Each is `None` or empty when the job has no
/// measure of it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RunDetail {
    pub part: Option<RunPart>,
    pub bytes: Option<u64>,
    /// Phase tokens from [`PHASE_TOKENS`] with milliseconds. Others are dropped.
    pub phases: Vec<(&'static str, u64)>,
}

impl RunDetail {
    pub fn part(part: RunPart) -> Self {
        Self {
            part: Some(part),
            ..Self::default()
        }
    }

    pub fn with_bytes(mut self, bytes: u64) -> Self {
        self.bytes = Some(bytes);
        self
    }

    pub fn with_phase(mut self, phase: &'static str, millis: u128) -> Self {
        self.phases
            .push((phase, u64::try_from(millis).unwrap_or(u64::MAX)));
        self
    }

    /// The stored form, `None` when no known phase was named.
    fn phases_text(&self) -> Option<String> {
        let text = self
            .phases
            .iter()
            .filter(|(phase, _)| PHASE_TOKENS.contains(phase))
            .take(PHASE_TOKENS.len())
            .map(|(phase, millis)| format!("{phase}:{}", (*millis).min(u64::from(u32::MAX))))
            .collect::<Vec<_>>()
            .join(",");
        (!text.is_empty()).then_some(text)
    }
}

/// A byte count as the integer column holds it.
fn stored_bytes(bytes: u64) -> i64 {
    i64::try_from(bytes).unwrap_or(i64::MAX)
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

/// The key the transaction on `conn` holds for its ledger rows, if any.
pub(crate) fn held_run_key(conn: &Connection) -> SqlResult<Option<String>> {
    super::schema_info::get(conn, HELD_RUN_KEY)
}

/// Stop holding a key, before the transaction that held it commits.
pub(crate) fn release_run_key(conn: &Connection) -> SqlResult<()> {
    super::schema_info::delete(conn, HELD_RUN_KEY)
}

/// Write `run` under `key` on `conn`, inside the caller's transaction, and
/// return the error rather than log it: the caller's changes and the run that
/// made them land or fail together. A second write under the same key is the
/// same run going on, so it replaces the counts, the end and the items, and
/// keeps the earliest start. `items` is `None` for a run that names none.
pub(crate) fn write_keyed_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    key: &RunKey,
    items: Option<&[RunItem]>,
    detail: Option<&RunDetail>,
) -> SqlResult<()> {
    write_run(conn, run, started_at, None, Some(key), items, detail)
}

/// [`record_job_run`] for a run with a key: a second record under the same key
/// updates the one history row rather than adding another.
pub(crate) fn record_keyed_job_run(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    key: &RunKey,
) {
    record_run(conn, run, started_at, None, Some(key), None, None);
}

/// [`record_keyed_job_run`] for a run that also says which part ran, how large
/// it was and where its time went.
pub(crate) fn record_keyed_job_run_detail(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    key: &RunKey,
    detail: &RunDetail,
) {
    record_run(conn, run, started_at, None, Some(key), None, Some(detail));
}

/// [`record_job_run`] for a run that also says which part ran, how large it was
/// and where its time went.
pub fn record_job_run_detail(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    detail: &RunDetail,
) {
    record_run(conn, run, started_at, None, None, None, Some(detail));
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
    record_run(conn, run, started_at, None, None, None, None);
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
    record_run(conn, run, started_at, None, None, Some(items), None);
}

/// [`record_job_run_items`] for a run that also says which part ran, how large
/// it was and where its time went.
pub fn record_job_run_full(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    items: &[RunItem],
    detail: &RunDetail,
) {
    record_run(conn, run, started_at, None, None, Some(items), Some(detail));
}

/// [`record_job_run_items`] under `key`, which the run minted when it started,
/// so the rows it wrote while running name the row this records.
pub(crate) fn record_keyed_job_run_items(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    key: &RunKey,
    items: &[RunItem],
) {
    record_run(conn, run, started_at, None, Some(key), Some(items), None);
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
    record_run(conn, run, started_at, Some(cause), None, None, None);
}

/// [`record_sync_run`] for a run that names what it touched, under the key
/// its removals were written with.
pub fn record_sync_run_items(
    conn: &Connection,
    run: &JobRun,
    started_at: Option<i64>,
    cause: SyncCause,
    key: &RunKey,
    items: &[RunItem],
) {
    record_run(conn, run, started_at, Some(cause), Some(key), Some(items), None);
}

/// Whether `run` is worth a row in the history. A pass that added nothing,
/// changed nothing and did not fail is the common case of every foreground,
/// and listing each of them would bury the runs that did something. A map pass
/// that fetched nothing is as idle as one that touched nothing.
fn worth_a_row(run: &JobRun) -> bool {
    let idle_kind = matches!(
        run.job,
        BackgroundJob::Sync
            | BackgroundJob::Detection
            | BackgroundJob::RouteGrouping
            | BackgroundJob::OfflineMap
    );
    let moved = if run.job == BackgroundJob::OfflineMap {
        run.added > 0
    } else {
        run.added > 0 || run.changed > 0 || run.retired > 0
    };
    // A stop is something the athlete did, so it stays in the history.
    let stopped = run.job == BackgroundJob::Detection && run.outcome == RunOutcome::Stopped;
    !idle_kind || moved || stopped || run.failed > 0 || run.outcome == RunOutcome::Failed
}

/// Whether a run written under `key` has nothing to say: a regroup that
/// moved no route, so no route history row holds its key, and no row of it was
/// written before.
fn idle_regroup(conn: &Connection, run: &JobRun, key: &RunKey) -> SqlResult<bool> {
    if run.job != BackgroundJob::RouteGrouping || worth_a_row(run) {
        return Ok(false);
    }
    conn.query_row(
        "SELECT NOT EXISTS (SELECT 1 FROM route_history WHERE run_key = ?1)
            AND NOT EXISTS (SELECT 1 FROM job_run_log WHERE run_key = ?1)",
        [key.as_str()],
        |row| row.get(0),
    )
}

/// SQL that is true of a row of `job_run_log` kept for good: one a history
/// table names by its key, or a run of a changing job that moved something.
fn kept_for_good_sql() -> String {
    let jobs = CHANGING_JOBS
        .iter()
        .map(|job| format!("'{}'", job.token()))
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "(job_run_log.run_key IS NOT NULL
          AND (EXISTS (SELECT 1 FROM section_history WHERE run_key = job_run_log.run_key)
               OR EXISTS (SELECT 1 FROM route_history WHERE run_key = job_run_log.run_key)
               OR EXISTS (SELECT 1 FROM activity_history WHERE run_key = job_run_log.run_key)))
         OR (job_run_log.job IN ({jobs})
             AND (job_run_log.added > 0 OR job_run_log.changed > 0 OR job_run_log.retired > 0))"
    )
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
    detail: Option<&RunDetail>,
) {
    let written = conn
        .execute_batch("SAVEPOINT job_run")
        .and_then(|()| write_run(conn, run, started_at, cause, key, items, detail))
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
    write_mark_counted(conn, run, None, None)
}

fn write_mark_counted(
    conn: &Connection,
    run: &JobRun,
    counts: Option<&RoleCounts>,
    detail: Option<&RunDetail>,
) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT OR REPLACE INTO job_runs
             (job, finished_at, outcome, handled, added, changed, retired, failed,
              ended_because, items_left, arrived, skipped, part, bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
        detail.and_then(|d| d.part).map(RunPart::token),
        detail.and_then(|d| d.bytes).map(stored_bytes),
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
    detail: Option<&RunDetail>,
) -> SqlResult<()> {
    let kept = items.map(|items| kept_items(items, run.job));
    let counts = kept.as_ref().map(|(counts, _)| counts);
    write_mark_counted(conn, run, counts, detail)?;
    if !worth_a_row(run) && key.is_none() {
        return Ok(());
    }
    if let Some(key) = key
        && idle_regroup(conn, run, key)?
    {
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
              cause, ended_because, items_left, run_key, arrived, skipped,
              part, bytes, phases)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
             skipped = COALESCE(excluded.skipped, job_run_log.skipped),
             part = COALESCE(excluded.part, job_run_log.part),
             bytes = COALESCE(excluded.bytes, job_run_log.bytes),
             phases = COALESCE(excluded.phases, job_run_log.phases)",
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
        detail.and_then(|d| d.part).map(RunPart::token),
        detail.and_then(|d| d.bytes).map(stored_bytes),
        detail.and_then(RunDetail::phases_text),
    ])?;
    if let (Some(key), Some((_, rows))) = (key, &kept) {
        write_items(conn, key, rows)?;
    }
    // Only the job just written is trimmed, and a run kept for good never
    // counts against its 100. A run's items go with its history row, so the
    // trimmed rows are named before they are deleted.
    let spared = kept_for_good_sql();
    let trimmed = format!(
        "FROM job_run_log
         WHERE job = ?1
           AND id NOT IN (SELECT id FROM job_run_log WHERE job = ?1
                          ORDER BY finished_at DESC, id DESC LIMIT ?2)
           AND NOT ({spared})"
    );
    conn.prepare_cached(&format!(
        "DELETE FROM job_run_items
         WHERE run_key IN (SELECT run_key {trimmed} AND run_key IS NOT NULL)"
    ))?
    .execute(params![run.job.token(), HISTORY_RUNS_PER_JOB])?;
    conn.prepare_cached(&format!("DELETE {trimmed}"))?
        .execute(params![run.job.token(), HISTORY_RUNS_PER_JOB])?;
    Ok(())
}

/// The newest `limit` runs of the history, newest first. A row whose job,
/// outcome or cause this build does not know, written by a newer one, is
/// logged and left out.
pub fn job_run_history(conn: &Connection, limit: u32) -> SqlResult<Vec<JobRunEntry>> {
    history_of(conn, None, limit)
}

/// The newest `limit` runs that added, changed or removed something, newest
/// first, with the treatment of unknown rows [`job_run_history`] has.
pub fn job_run_history_that_changed(conn: &Connection, limit: u32) -> SqlResult<Vec<JobRunEntry>> {
    let owed = cutover::counts_owed_run_key(conn)?;
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {ENTRY_COLUMNS}
         FROM job_run_log WHERE added + changed + retired > 0
         ORDER BY finished_at DESC, id DESC LIMIT ?1"
    ))?;
    let rows = stmt.query_map(params![limit], |row| entry_of(row, owed.as_deref()))?;
    rows.filter_map(Result::transpose).collect()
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
    let owed = cutover::counts_owed_run_key(conn)?;
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {ENTRY_COLUMNS}
         FROM job_run_log WHERE ?1 IS NULL OR job = ?1
         ORDER BY finished_at DESC, id DESC LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![job.map(BackgroundJob::token), limit], |row| {
        entry_of(row, owed.as_deref())
    })?;
    rows.filter_map(Result::transpose).collect()
}

/// The runs of one job older than `before`, newest first, `limit` of them, in
/// the order [`job_run_history_of`] lists them, so the pages follow on.
pub fn job_run_history_before(
    conn: &Connection,
    job: BackgroundJob,
    before: &crate::FfiRunCursor,
    limit: u32,
) -> SqlResult<Vec<JobRunEntry>> {
    let owed = cutover::counts_owed_run_key(conn)?;
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {ENTRY_COLUMNS}
         FROM job_run_log WHERE job = ?1 AND (finished_at, id) < (?2, ?3)
         ORDER BY finished_at DESC, id DESC LIMIT ?4"
    ))?;
    let rows = stmt.query_map(
        params![job.token(), before.finished_at, before.id, limit],
        |row| entry_of(row, owed.as_deref()),
    )?;
    rows.filter_map(Result::transpose).collect()
}

/// One run of the history by its id, `None` when the history no longer holds
/// it or this build does not know its job or outcome.
pub fn job_run_entry(conn: &Connection, id: i64) -> SqlResult<Option<JobRunEntry>> {
    let owed = cutover::counts_owed_run_key(conn)?;
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {ENTRY_COLUMNS} FROM job_run_log WHERE id = ?1"
    ))?;
    let mut rows = stmt.query_map([id], |row| entry_of(row, owed.as_deref()))?;
    Ok(rows.next().transpose()?.flatten())
}

/// The columns [`entry_of`] reads, in its order.
const ENTRY_COLUMNS: &str = "id, job, started_at, finished_at, outcome, handled, added, changed, \
                             retired, failed, cause, ended_because, items_left, arrived IS NOT NULL, \
                             run_key, part, bytes, phases";

/// A history row, `None` when this build does not know its job, outcome or
/// cause, written by a newer one. `owed` is the key of the run whose counts
/// wait on elevation, if any; the row's run key is read only then.
pub(crate) fn entry_of(
    row: &rusqlite::Row<'_>,
    owed: Option<&str>,
) -> SqlResult<Option<JobRunEntry>> {
    let counts_owed = match owed {
        Some(key) => row.get::<_, Option<String>>(14)?.as_deref() == Some(key),
        None => false,
    };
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
        counts_recorded: row.get::<_, bool>(13)? || job != BackgroundJob::RouteGrouping,
        counts_owed,
        part: row
            .get::<_, Option<String>>(15)?
            .and_then(|token| RunPart::from_token(&token)),
        bytes: row.get(16)?,
        phases: RunPhase::from_text(row.get::<_, Option<String>>(17)?.as_deref()),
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
    /// a second copy here could only disagree with it. The recount rewrites
    /// a section's rows and writes nothing to that ledger, so its sections
    /// are named here.
    fn ledger_holds(&self, job: BackgroundJob) -> bool {
        job != BackgroundJob::PassRecount
            && self.kind == RunItemKind::Section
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
fn kept_items(items: &[RunItem], job: BackgroundJob) -> (RoleCounts, Vec<&RunItem>) {
    let mut seen = std::collections::HashSet::new();
    let mut per_role = std::collections::HashMap::<RunItemRole, usize>::new();
    let mut counts = RoleCounts::default();
    let mut kept = Vec::new();
    for item in items {
        if item.ledger_holds(job)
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

impl RunItemRole {
    /// The role as the app reads a group by.
    pub(crate) fn ffi(self) -> crate::FfiRunRole {
        match self {
            Self::Trigger => crate::FfiRunRole::Trigger,
            Self::Added => crate::FfiRunRole::Added,
            Self::Changed => crate::FfiRunRole::Changed,
            Self::Removed => crate::FfiRunRole::Removed,
            Self::Failed => crate::FfiRunRole::Failed,
            Self::Skipped => crate::FfiRunRole::Skipped,
        }
    }

    pub(crate) fn of_ffi(role: crate::FfiRunRole) -> Self {
        match role {
            crate::FfiRunRole::Trigger => Self::Trigger,
            crate::FfiRunRole::Added => Self::Added,
            crate::FfiRunRole::Changed => Self::Changed,
            crate::FfiRunRole::Removed => Self::Removed,
            crate::FfiRunRole::Failed => Self::Failed,
            crate::FfiRunRole::Skipped => Self::Skipped,
        }
    }
}

impl RunItemKind {
    /// The kind as the app reads a group by.
    pub(crate) fn ffi(self) -> crate::FfiRunThing {
        match self {
            Self::Activity => crate::FfiRunThing::Activity,
            Self::Section => crate::FfiRunThing::Section,
            Self::File => crate::FfiRunThing::File,
            Self::Recording => crate::FfiRunThing::Recording,
            Self::Month => crate::FfiRunThing::Month,
            Self::Import => crate::FfiRunThing::Import,
            Self::Index => crate::FfiRunThing::Index,
        }
    }

    /// The kind the items table holds a thing under, `None` for a route,
    /// which only its ledger names.
    pub(crate) fn of_ffi(thing: crate::FfiRunThing) -> Option<Self> {
        Some(match thing {
            crate::FfiRunThing::Activity => Self::Activity,
            crate::FfiRunThing::Section => Self::Section,
            crate::FfiRunThing::File => Self::File,
            crate::FfiRunThing::Recording => Self::Recording,
            crate::FfiRunThing::Month => Self::Month,
            crate::FfiRunThing::Import => Self::Import,
            crate::FfiRunThing::Index => Self::Index,
            crate::FfiRunThing::Route => return None,
        })
    }
}

/// A run that kept what it touched: its key, and how many items arrived to
/// start it and how many it passed over, counted before the list was capped.
pub(crate) struct RecordedRun {
    pub(crate) key: String,
    pub(crate) arrived: u32,
    pub(crate) skipped: u32,
}

/// The history run `entry_id` when it kept what it touched, `None` for a run
/// that did not, every run from before items were kept included.
pub(crate) fn recorded_run(conn: &Connection, entry_id: i64) -> SqlResult<Option<RecordedRun>> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(
        "SELECT run_key, arrived, skipped FROM job_run_log
         WHERE id = ?1 AND run_key IS NOT NULL AND arrived IS NOT NULL",
    )?
    .query_row([entry_id], |row| {
        Ok(RecordedRun {
            key: row.get(0)?,
            arrived: row.get(1)?,
            skipped: row.get::<_, Option<u32>>(2)?.unwrap_or_default(),
        })
    })
    .optional()
}

/// How many items the run under `key` keeps of each role and kind, in role
/// then kind order. A role and kind this build does not know is left out.
pub(crate) fn run_item_counts(
    conn: &Connection,
    key: &str,
) -> SqlResult<Vec<(RunItemRole, RunItemKind, u32)>> {
    let mut stmt = conn.prepare_cached(
        "SELECT role, item_kind, COUNT(*) FROM job_run_items
         WHERE run_key = ?1 GROUP BY role, item_kind",
    )?;
    let rows = stmt.query_map([key], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, u32>(2)?,
        ))
    })?;
    let mut counts = Vec::new();
    for row in rows {
        let (role, kind, count) = row?;
        if let (Some(role), Some(kind)) = (
            RunItemRole::from_token(&role),
            RunItemKind::from_token(&kind),
        ) {
            counts.push((role, kind, count));
        }
    }
    counts.sort();
    Ok(counts)
}

/// The run's items of one role and kind, by id, `limit` of them after the
/// first `offset`, each named and opened as the library holds it now. An
/// activity, a section or a recording the library no longer holds reads its
/// kept label and opens nothing. A month, a file, an import and an index have
/// no page.
/// The activities a run changed: its kept items, each with the figures its
/// history rows say changed, then the activities only those rows name. The
/// parameters are those of the plain read, whose first three it ignores past
/// the key.
const CHANGED_ACTIVITY_ROWS: &str = "
    WITH figures AS (
        SELECT activity_id, group_concat(field, ', ') AS fields FROM (
            SELECT DISTINCT activity_id, field FROM activity_history
            WHERE run_key = ?1 AND event = 'figure_changed' AND field IS NOT NULL
            ORDER BY activity_id, field)
        GROUP BY activity_id)
    SELECT item_id, CASE WHEN detail = '' THEN COALESCE(fields, '') ELSE detail END,
           label, reason
    FROM (
        SELECT i.item_id, i.detail, i.label, i.reason, f.fields
        FROM job_run_items i LEFT JOIN figures f ON f.activity_id = i.item_id
        WHERE i.run_key = ?1 AND i.role = ?2 AND i.item_kind = ?3
        UNION ALL
        SELECT f.activity_id, '', NULL, NULL, f.fields FROM figures f
        WHERE NOT EXISTS (SELECT 1 FROM job_run_items i
                          WHERE i.run_key = ?1 AND i.role = ?2 AND i.item_kind = ?3
                            AND i.item_id = f.activity_id))
    ORDER BY item_id, detail LIMIT ?4 OFFSET ?5";

/// How many activities only the run's figure rows name, past its kept items.
pub(crate) fn run_figure_only_count(conn: &Connection, key: &str) -> SqlResult<u32> {
    conn.prepare_cached(
        "SELECT COUNT(DISTINCT h.activity_id) FROM activity_history h
         WHERE h.run_key = ?1 AND h.event = 'figure_changed'
           AND NOT EXISTS (SELECT 1 FROM job_run_items i
                           WHERE i.run_key = ?1 AND i.role = 'changed'
                             AND i.item_kind = 'activity' AND i.item_id = h.activity_id)",
    )?
    .query_row([key], |row| row.get(0))
}

pub(crate) fn run_item_rows(
    conn: &Connection,
    key: &str,
    role: RunItemRole,
    kind: RunItemKind,
    offset: u32,
    limit: u32,
) -> SqlResult<Vec<crate::FfiRunRow>> {
    use rusqlite::OptionalExtension;
    // The activities a run changed also carry the figures its history rows
    // name, and an activity only those rows name is listed too.
    let sql = if (role, kind) == (RunItemRole::Changed, RunItemKind::Activity) {
        CHANGED_ACTIVITY_ROWS
    } else {
        "SELECT item_id, detail, label, reason FROM job_run_items
         WHERE run_key = ?1 AND role = ?2 AND item_kind = ?3
         ORDER BY item_id, detail LIMIT ?4 OFFSET ?5"
    };
    let stored: Vec<(String, String, Option<String>, Option<String>)> = conn
        .prepare_cached(sql)?
        .query_map(
            params![key, role.token(), kind.token(), limit, offset],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )?
        .collect::<SqlResult<_>>()?;
    let section_names = if kind == RunItemKind::Section {
        let ids: Vec<&str> = stored.iter().map(|row| row.0.as_str()).collect();
        super::sections::named::pooled::overlay_names_for(conn, &ids)
    } else {
        std::collections::BTreeMap::new()
    };
    let mut rows = Vec::with_capacity(stored.len());
    for (id, detail, label, reason) in stored {
        let (opens, name) = match kind {
            RunItemKind::Activity => match opened_activity(conn, &id)? {
                Some((key, name)) => (Some(key), name.or(label)),
                None => (None, label),
            },
            RunItemKind::Section => {
                let held: Option<(String, Option<String>)> = conn
                    .prepare_cached("SELECT section_type, name FROM sections WHERE id = ?1")?
                    .query_row([&id], |row| Ok((row.get(0)?, row.get(1)?)))
                    .optional()?;
                match held {
                    Some((section_type, name)) => {
                        let overlay = section_names.get(&id).cloned();
                        let name = if section_type == "auto" {
                            overlay.or(name)
                        } else {
                            name.or(overlay)
                        };
                        (Some(id.clone()), name.or(label))
                    }
                    None => (None, label),
                }
            }
            RunItemKind::Recording => {
                let held: Option<String> = conn
                    .prepare_cached("SELECT name FROM recordings WHERE id = ?1")?
                    .query_row([&id], |row| row.get(0))
                    .optional()?;
                match held {
                    Some(name) => (
                        Some(id.clone()),
                        Some(name).filter(|name| !name.is_empty()).or(label),
                    ),
                    None => (None, label),
                }
            }
            _ => (None, label),
        };
        rows.push(crate::FfiRunRow {
            id,
            opens,
            name,
            detail,
            reason: reason.as_deref().and_then(FfiRunEnd::from_token),
            section_change: None,
            route_change: None,
        });
    }
    Ok(rows)
}

/// The run's failed items under `key`, each reason with how many items it
/// names, largest first. An item failed for a reason that is no error of its
/// own, such as giving up after its tries, reads as another cause.
pub(crate) fn run_failures(
    conn: &Connection,
    key: &str,
) -> SqlResult<Vec<super::job_failures::FfiJobFailureCount>> {
    use super::job_failures::{FfiJobFailureCount, FfiJobFailureReason as R};
    let mut stmt = conn.prepare_cached(
        "SELECT reason, COUNT(DISTINCT item_kind || ':' || item_id) FROM job_run_items
         WHERE run_key = ?1 AND role = ?2 GROUP BY reason",
    )?;
    let rows = stmt.query_map(params![key, RunItemRole::Failed.token()], |row| {
        Ok((row.get::<_, Option<String>>(0)?, row.get::<_, u32>(1)?))
    })?;
    let mut by_reason = std::collections::BTreeMap::<R, u32>::new();
    for row in rows {
        let (token, count) = row?;
        let reason = match token.as_deref().and_then(FfiRunEnd::from_token) {
            Some(FfiRunEnd::Error { reason }) => reason,
            Some(FfiRunEnd::Offline) => R::Offline,
            Some(FfiRunEnd::ServerWait) => R::ServerRefused,
            _ => R::Other,
        };
        *by_reason.entry(reason).or_default() += count;
    }
    let mut failures: Vec<FfiJobFailureCount> = by_reason
        .into_iter()
        .map(|(reason, activities)| FfiJobFailureCount { reason, activities })
        .collect();
    failures.sort_by(|a, b| {
        b.activities
            .cmp(&a.activities)
            .then(a.reason.cmp(&b.reason))
    });
    Ok(failures)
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
