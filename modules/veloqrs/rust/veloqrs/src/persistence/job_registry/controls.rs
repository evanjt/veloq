//! What the athlete can do to a job now, served on its row.
//!
//! One function, [`controls_of`], decides which controls a job offers in its
//! state and which of them it can take now, and [`check_command`] answers a
//! command from the same row, so the page and the command never disagree. A
//! control the job does not offer in this state is absent from the row. One it
//! offers and cannot take now is listed with its reason.

use super::{Facts, FfiJobRow, FfiJobState, Status};
use crate::persistence::job_runs::BackgroundJob;

/// One thing the athlete can ask of a job.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobControl {
    /// Stop asking until the athlete resumes.
    Pause,
    /// Lift the athlete's pause or stop and go on.
    Resume,
    /// Start the job, or ask again, now.
    RunNow,
    /// End the run in flight at its next boundary.
    CancelRun,
    /// Draw an upgrade's catch-up at the install's own daily share.
    CatchUpFaster,
    /// Ask again for what the job gave up on.
    RetryFailed,
}

/// Why a control cannot be taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiControlReason {
    /// A hold keeps the job from asking until this time.
    HeldUntil { until_ms: crate::WholeNumber },
    /// The library owes the job nothing.
    NothingOwed,
    /// The job is running now.
    AlreadyRunning,
    /// The device is offline.
    Offline,
    /// The job must not be stopped.
    NotStoppable,
    /// The job does not offer this control in its state.
    NotOffered,
}

/// A control a job offers, and whether it can be taken now.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobControlState {
    pub control: FfiJobControl,
    pub enabled: bool,
    /// Why it cannot be taken, when `enabled` is false.
    pub reason: Option<FfiControlReason>,
}

/// What a command did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobCommandOutcome {
    Done,
    Refused { reason: FfiControlReason },
}

/// Jobs that must not be stopped.
pub(super) fn not_stoppable(job: BackgroundJob) -> bool {
    matches!(
        job,
        BackgroundJob::PassRecount
            | BackgroundJob::LibraryCheck
            | BackgroundJob::NewGround
            | BackgroundJob::RouteGrouping
    )
}

fn pausable(job: BackgroundJob) -> bool {
    matches!(
        job,
        BackgroundJob::ElevationBackfill
            | BackgroundJob::StreamBackfill
            | BackgroundJob::OriginalFiles
            | BackgroundJob::PartRederive
    )
}

fn cancellable(job: BackgroundJob) -> bool {
    matches!(
        job,
        BackgroundJob::Detection
            | BackgroundJob::Cutover
            | BackgroundJob::Sync
            | BackgroundJob::CollectionImport
            | BackgroundJob::Backup
            | BackgroundJob::TrackDownload
            | BackgroundJob::ActivityRefetch
            | BackgroundJob::HeatmapTiles
            | BackgroundJob::GpxExport
    )
}

fn can_run_now(job: BackgroundJob) -> bool {
    matches!(
        job,
        BackgroundJob::Detection
            | BackgroundJob::ElevationBackfill
            | BackgroundJob::StreamBackfill
            | BackgroundJob::OriginalFiles
            | BackgroundJob::LibraryCheck
            | BackgroundJob::PartRepair
            | BackgroundJob::TemperatureBackfill
            | BackgroundJob::Sync
            | BackgroundJob::GarminPull
            | BackgroundJob::RecordingUpload
    )
}

/// Jobs that ask intervals.icu, so they wait on the network and its holds.
fn downloads(job: BackgroundJob) -> bool {
    matches!(
        job,
        BackgroundJob::ElevationBackfill
            | BackgroundJob::StreamBackfill
            | BackgroundJob::OriginalFiles
    )
}

fn owes_work(job: BackgroundJob, f: &Facts<'_>) -> Option<u64> {
    match job {
        BackgroundJob::Detection => Some(f.owed.detection),
        BackgroundJob::ElevationBackfill => Some(f.owed.elevation),
        BackgroundJob::StreamBackfill => Some(f.owed.series),
        BackgroundJob::OriginalFiles => Some(f.owed.originals),
        BackgroundJob::LibraryCheck => Some(u64::from(f.owed.library_check)),
        BackgroundJob::PartRepair => Some(f.owed.part_repairs),
        BackgroundJob::TemperatureBackfill => Some(f.owed.temperature),
        BackgroundJob::PartRederive => Some(f.owed.rederive),
        BackgroundJob::RecordingUpload => Some(f.owed.pending_uploads),
        _ => None,
    }
}

fn offered(control: FfiJobControl) -> FfiJobControlState {
    FfiJobControlState {
        control,
        enabled: true,
        reason: None,
    }
}

fn refused(control: FfiJobControl, reason: FfiControlReason) -> FfiJobControlState {
    FfiJobControlState {
        control,
        enabled: false,
        reason: Some(reason),
    }
}

/// Why `job` cannot be asked to start now, if it cannot.
fn run_now_refusal(job: BackgroundJob, f: &Facts<'_>) -> Option<FfiControlReason> {
    if owes_work(job, f) == Some(0) {
        return Some(FfiControlReason::NothingOwed);
    }
    let network = downloads(job)
        || matches!(
            job,
            BackgroundJob::Sync | BackgroundJob::GarminPull | BackgroundJob::RecordingUpload
        );
    if network && f.live.offline {
        return Some(FfiControlReason::Offline);
    }
    if downloads(job)
        && let Some(hold) = f.live.hold
    {
        return Some(FfiControlReason::HeldUntil {
            until_ms: crate::WholeNumber(hold.until.timestamp_millis()),
        });
    }
    None
}

/// Whether the Garmin pull has rides given up and no pass is paused or running
/// to walk them again, so there is a retry to offer.
fn garmin_has_given_up_rides(f: &Facts<'_>) -> bool {
    f.live.garmin.as_ref().is_some_and(|pull| {
        pull.given_up > 0
            && !matches!(
                pull.phase,
                crate::FfiGarminPullPhase::Running | crate::FfiGarminPullPhase::Paused
            )
    })
}

/// The controls `job` offers in the state `status` reads.
pub(super) fn controls_of(
    job: BackgroundJob,
    f: &Facts<'_>,
    status: &Status,
) -> Vec<FfiJobControlState> {
    let running = status.state == FfiJobState::Running;
    let stopped = matches!(status.state, FfiJobState::Paused | FfiJobState::Held);
    let mut out = Vec::new();
    if pausable(job) {
        out.push(offered(if stopped {
            FfiJobControl::Resume
        } else {
            FfiJobControl::Pause
        }));
    }
    if cancellable(job) && running {
        out.push(offered(FfiJobControl::CancelRun));
    }
    if can_run_now(job) && !running && !stopped {
        out.push(match run_now_refusal(job, f) {
            Some(reason) => refused(FfiJobControl::RunNow, reason),
            None => offered(FfiJobControl::RunNow),
        });
    }
    if matches!(
        job,
        BackgroundJob::ElevationBackfill | BackgroundJob::StreamBackfill
    ) && f.live.catch_up_offered
    {
        out.push(offered(FfiJobControl::CatchUpFaster));
    }
    if job == BackgroundJob::GarminPull && !running && garmin_has_given_up_rides(f) {
        out.push(offered(FfiJobControl::RetryFailed));
    }
    out
}

/// Whether `control` may be taken on `job` as its row stands, or why not. The
/// command reads this before it calls anything, so a refusal sends nothing.
pub(crate) fn check_command(
    rows: &[FfiJobRow],
    job: BackgroundJob,
    control: FfiJobControl,
) -> Result<(), FfiControlReason> {
    let Some(row) = rows.iter().find(|row| row.job == job) else {
        return Err(FfiControlReason::NotOffered);
    };
    match row.controls.iter().find(|state| state.control == control) {
        Some(state) if state.enabled => Ok(()),
        Some(state) => Err(state.reason.unwrap_or(FfiControlReason::NotOffered)),
        None if row.not_stoppable
            && matches!(control, FfiJobControl::Pause | FfiJobControl::CancelRun) =>
        {
            Err(FfiControlReason::NotStoppable)
        }
        None if control == FfiJobControl::RunNow && row.state == FfiJobState::Running => {
            Err(FfiControlReason::AlreadyRunning)
        }
        None => Err(FfiControlReason::NotOffered),
    }
}

/// Take `control` on `job`, after reading its row: refused with the row's
/// reason, or handed to the job's own function. Every stop stays cooperative,
/// at the boundary the job already uses, and the call only sets a flag or
/// starts a thread.
pub(crate) fn run_command(
    conn: &rusqlite::Connection,
    job: BackgroundJob,
    control: FfiJobControl,
) -> Result<FfiJobCommandOutcome, crate::error::VeloqError> {
    let database = |error: rusqlite::Error| crate::error::VeloqError::database(error.to_string());
    let live = super::LiveJobs::now(conn);
    let owed = super::OwedWork::read(conn, &live).map_err(database)?;
    let runs = crate::persistence::job_runs::job_runs(conn).map_err(database)?;
    let rows = super::job_rows(&live, &owed, &runs);
    if let Err(reason) = check_command(&rows, job, control) {
        return Ok(FfiJobCommandOutcome::Refused { reason });
    }
    Ok(perform(conn, job, control))
}

fn perform(
    conn: &rusqlite::Connection,
    job: BackgroundJob,
    control: FfiJobControl,
) -> FfiJobCommandOutcome {
    use crate::net::{elevation_backfill as elevation, original_backfill as originals};
    use crate::net::{governor::GOVERNOR, stream_backfill as stream};
    use FfiJobControl::{CancelRun, CatchUpFaster, Pause, Resume, RetryFailed, RunNow};
    let install = crate::persistence::engine_install();
    match (job, control) {
        (BackgroundJob::ElevationBackfill, Pause) => elevation::pause_elevation_backfill(),
        (BackgroundJob::ElevationBackfill, Resume) => {
            elevation::resume_elevation_backfill();
        }
        (BackgroundJob::StreamBackfill, Pause) => stream::stop_stream_backfill(),
        (BackgroundJob::StreamBackfill, Resume) => {
            stream::consent_stream_backfill();
        }
        (BackgroundJob::OriginalFiles, Pause) => originals::pause_originals(),
        (BackgroundJob::OriginalFiles, Resume) => {
            originals::resume_originals();
        }
        (BackgroundJob::ElevationBackfill | BackgroundJob::StreamBackfill, RunNow) => {
            if let crate::net::resume::RetryNow::Held(hold) =
                crate::net::resume::retry_downloads_now()
            {
                return FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::HeldUntil {
                        until_ms: crate::WholeNumber(hold.until.timestamp_millis()),
                    },
                };
            }
        }
        (BackgroundJob::OriginalFiles, RunNow) => {
            originals::autostart_original_backfill();
        }
        (BackgroundJob::ElevationBackfill | BackgroundJob::StreamBackfill, CatchUpFaster) => {
            GOVERNOR.set_catch_up_faster(GOVERNOR.now(), true);
        }
        (BackgroundJob::Detection, RunNow) => {
            let _ = crate::objects::DetectionManager::new().start();
        }
        (BackgroundJob::Detection, CancelRun) => {
            crate::objects::DetectionManager::new().cancel();
        }
        (BackgroundJob::Cutover, CancelRun) => crate::persistence::cutover::cancel_cutover(),
        (BackgroundJob::Sync, RunNow) => {
            crate::net::sync::start_full_sync(true);
        }
        (BackgroundJob::Sync, CancelRun) => crate::net::sync::SYNC_SERVICE.request_cancel(),
        (BackgroundJob::LibraryCheck, RunNow) => {
            if let Some(path) = conn.path() {
                crate::persistence::library::check::start_now(path);
            }
        }
        (BackgroundJob::PartRepair, RunNow) => {
            crate::net::import::repair::start_pass();
        }
        (BackgroundJob::TemperatureBackfill, RunNow) => {
            crate::net::import::rebuild::start_temperature_backfill();
        }
        (BackgroundJob::PartRederive, Pause) => {
            crate::net::import::rebuild::rederive::pause_pass();
        }
        (BackgroundJob::PartRederive, Resume) => {
            crate::net::import::rebuild::rederive::resume_pass();
        }
        (BackgroundJob::GarminPull, RunNow) => {
            let _ = crate::net::garmin::pull::pull_now(install);
        }
        (BackgroundJob::GarminPull, RetryFailed) => {
            crate::net::garmin::pull::retry_given_up(install);
        }
        (BackgroundJob::CollectionImport, CancelRun) => crate::net::import::cancel(),
        (BackgroundJob::Backup, CancelRun) => {
            crate::objects::cancel_running_backup();
        }
        (BackgroundJob::TrackDownload, CancelRun) => {
            crate::net::gps_pass::cancel_running();
        }
        (BackgroundJob::ActivityRefetch, CancelRun) => {
            crate::net::ready_many::READY_MANY.stop();
        }
        (BackgroundJob::HeatmapTiles, CancelRun) => {
            crate::persistence::tiles::cancel_tile_pass();
        }
        (BackgroundJob::GpxExport, CancelRun) => {
            crate::objects::cancel_bulk_export();
        }
        (BackgroundJob::RecordingUpload, RunNow) => crate::net::upload_schedule::start_or_wake(),
        _ => {
            return FfiJobCommandOutcome::Refused {
                reason: FfiControlReason::NotOffered,
            };
        }
    }
    FfiJobCommandOutcome::Done
}
