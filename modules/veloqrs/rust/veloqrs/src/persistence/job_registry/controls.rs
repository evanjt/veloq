//! What the athlete can do to a job now, served on its row.
//!
//! One function, [`controls_of`], decides which controls a job offers in its
//! state and which of them it can take now, and [`check_command`] answers a
//! command from the same row, so the page and the command never disagree. A
//! control the job does not offer in this state is absent from the row. One it
//! offers and cannot take now is listed with its reason.

use super::{Facts, FfiJobRow, FfiJobState, FfiJobWait, Status};
use crate::net::resume::DownloadsHold;
use crate::net::stream_backfill::SeriesPermission;
use crate::persistence::job_runs::BackgroundJob;

/// One thing the athlete can ask of a job.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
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
    /// Return an upgrade's catch-up to the slower pace.
    SlowerPace,
    /// Let original files use what is left of today's requests, past their
    /// own tenth, for this budget day only.
    DownloadMoreToday,
    /// Ask again for what the job gave up on.
    RetryFailed,
    /// Open the page of the source the job pulls from, where a refused key is
    /// replaced.
    OpenSource,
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
    /// Another stage holds the work back, and the job starts once it ends.
    WaitsBehind,
    /// Route matching is switched off in Settings.
    RouteMatchingOff,
    /// There is no signed-in account to ask with.
    SignedOut,
}

/// A control a job offers, and whether it can be taken now.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobControlState {
    pub control: FfiJobControl,
    pub enabled: bool,
    /// Why it cannot be taken, when `enabled` is false.
    pub reason: Option<FfiControlReason>,
    /// How many more requests the control would use today, where it says.
    /// Unit: count.
    pub count: Option<u32>,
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
            | BackgroundJob::LibraryCopy
            | BackgroundJob::KeptFileRestore
            | BackgroundJob::PlanExchange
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
            | BackgroundJob::GarminPull
            | BackgroundJob::PartRepair
            | BackgroundJob::TemperatureBackfill
            | BackgroundJob::RecordingUpload
            | BackgroundJob::OfflineMap
            | BackgroundJob::HealthRead
    )
}

fn can_run_now(job: BackgroundJob) -> bool {
    matches!(
        job,
        BackgroundJob::Detection
            | BackgroundJob::Cutover
            | BackgroundJob::OfflineMap
            | BackgroundJob::ElevationBackfill
            | BackgroundJob::StreamBackfill
            | BackgroundJob::OriginalFiles
            | BackgroundJob::LibraryCheck
            | BackgroundJob::PartRepair
            | BackgroundJob::TemperatureBackfill
            | BackgroundJob::KeptFileRestore
            | BackgroundJob::Sync
            | BackgroundJob::GarminPull
            | BackgroundJob::RecordingUpload
            | BackgroundJob::ActivityFigures
            | BackgroundJob::HeatmapTiles
            | BackgroundJob::RouteGrouping
            | BackgroundJob::ActivityRefetch
            | BackgroundJob::HealthRead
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
        BackgroundJob::Cutover => Some(u64::from(f.owed.cutover)),
        BackgroundJob::ElevationBackfill => Some(f.owed.elevation),
        BackgroundJob::StreamBackfill => Some(f.owed.series),
        BackgroundJob::OriginalFiles => Some(f.owed.originals),
        BackgroundJob::LibraryCheck => Some(u64::from(f.owed.library_check)),
        BackgroundJob::PartRepair => Some(f.owed.part_repairs),
        BackgroundJob::TemperatureBackfill => Some(f.owed.temperature),
        BackgroundJob::PartRederive => Some(f.owed.rederive),
        BackgroundJob::KeptFileRestore => Some(f.owed.kept_file_restore),
        BackgroundJob::RecordingUpload => Some(f.owed.pending_uploads),
        BackgroundJob::ActivityFigures => Some(f.owed.activity_figures),
        BackgroundJob::ActivityRefetch => Some(u64::from(f.live.refetch_left)),
        _ => None,
    }
}

fn offered(control: FfiJobControl) -> FfiJobControlState {
    FfiJobControlState {
        control,
        enabled: true,
        reason: None,
        count: None,
    }
}

fn refused(control: FfiJobControl, reason: FfiControlReason) -> FfiJobControlState {
    FfiJobControlState {
        control,
        enabled: false,
        reason: Some(reason),
        count: None,
    }
}

/// Why `job` cannot be asked to start now, if it cannot.
fn run_now_refusal(job: BackgroundJob, f: &Facts<'_>) -> Option<FfiControlReason> {
    // The library check runs whether or not one is due.
    if owes_work(job, f) == Some(0) && job != BackgroundJob::LibraryCheck {
        return Some(FfiControlReason::NothingOwed);
    }
    let network = downloads(job)
        || matches!(
            job,
            BackgroundJob::Sync
                | BackgroundJob::GarminPull
                | BackgroundJob::RecordingUpload
                | BackgroundJob::ActivityRefetch
                | BackgroundJob::OfflineMap
        );
    if job == BackgroundJob::GarminSwap && f.live.offline {
        return Some(FfiControlReason::Offline);
    }
    if network && f.live.offline {
        return Some(FfiControlReason::Offline);
    }
    if let Some(hold) = f.live.hold_of(job) {
        return Some(FfiControlReason::HeldUntil {
            until_ms: crate::WholeNumber(hold.until.timestamp_millis()),
        });
    }
    waits_for_another_stage(job, f)
}

/// The refusal a start would answer from the library's own state: route
/// matching off, or a stage that must end first.
fn waits_for_another_stage(job: BackgroundJob, f: &Facts<'_>) -> Option<FfiControlReason> {
    use crate::net::stream_backfill::STREAM_CONSENT_THRESHOLD;
    match job {
        BackgroundJob::Sync
        | BackgroundJob::Detection
        | BackgroundJob::ElevationBackfill
        | BackgroundJob::StreamBackfill
        | BackgroundJob::OriginalFiles
        | BackgroundJob::ActivityFigures
            if f.copy_holds() =>
        {
            Some(FfiControlReason::WaitsBehind)
        }
        BackgroundJob::Detection | BackgroundJob::Cutover | BackgroundJob::ElevationBackfill
            if f.live.route_matching_off =>
        {
            Some(FfiControlReason::RouteMatchingOff)
        }
        BackgroundJob::RouteGrouping if f.live.regroup_waits => Some(FfiControlReason::WaitsBehind),
        BackgroundJob::Detection if f.owed.cutover => Some(FfiControlReason::WaitsBehind),
        BackgroundJob::OriginalFiles if f.owed.series_permission != SeriesPermission::Granted => {
            Some(FfiControlReason::WaitsBehind)
        }
        BackgroundJob::StreamBackfill
            if !f.live.route_matching_off
                && (f.owed.cutover
                    || (f.owed.elevation > 0
                        && f.owed.series > u64::from(STREAM_CONSENT_THRESHOLD))) =>
        {
            Some(FfiControlReason::WaitsBehind)
        }
        _ => None,
    }
}

/// What a start's answer means as a command's, so a refusal is never reported
/// as done. `switch_off` names the reason a switch the athlete holds gives, and
/// is `SignedOut` for the jobs that ask with a credential.
pub(crate) fn outcome_of(
    result: crate::persistence::start::FfiStartResult,
    switch_off: FfiControlReason,
) -> FfiJobCommandOutcome {
    use crate::persistence::start::FfiStartOutcome as Start;
    let refused = |reason| FfiJobCommandOutcome::Refused { reason };
    match result.outcome {
        Start::Started => FfiJobCommandOutcome::Done,
        Start::Busy => refused(FfiControlReason::AlreadyRunning),
        Start::Held => match result.retry_at_ms {
            Some(until) => refused(FfiControlReason::HeldUntil {
                until_ms: crate::WholeNumber(until as i64),
            }),
            None => refused(FfiControlReason::WaitsBehind),
        },
        Start::NotConfigured => refused(switch_off),
        Start::NotOwed => refused(FfiControlReason::NothingOwed),
        Start::Offline => refused(FfiControlReason::Offline),
        Start::NotReady | Start::Failed => refused(FfiControlReason::NotOffered),
    }
}

/// A pass that answers whether it started, with nothing more to say.
fn started_or(started: bool, otherwise: FfiControlReason) -> FfiJobCommandOutcome {
    if started {
        FfiJobCommandOutcome::Done
    } else {
        FfiJobCommandOutcome::Refused { reason: otherwise }
    }
}

/// Run now on the original files, from whether a pass started and the hold on
/// them. Only the original files' own hold names a reason: a refusal with no
/// hold (a pass running, offline, nothing to ask for) stays not offered, so a
/// false answer is never read as a hold that is not there.
pub(crate) fn originals_run_now_outcome(
    started: bool,
    hold: Option<DownloadsHold>,
) -> FfiJobCommandOutcome {
    if started {
        return FfiJobCommandOutcome::Done;
    }
    match hold {
        Some(hold) => FfiJobCommandOutcome::Refused {
            reason: FfiControlReason::HeldUntil {
                until_ms: crate::WholeNumber(hold.until.timestamp_millis()),
            },
        },
        None => FfiJobCommandOutcome::Refused {
            reason: FfiControlReason::NotOffered,
        },
    }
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

/// What `job`, one of the downloads, gave up on or was refused, which Retry
/// failed asks for again. What it simply has nothing extra for is not counted.
fn downloads_given_up(job: BackgroundJob, f: &Facts<'_>) -> u64 {
    match job {
        BackgroundJob::ElevationBackfill => f.owed.given_up.elevation,
        BackgroundJob::StreamBackfill => f.owed.given_up.series,
        BackgroundJob::OriginalFiles => f.owed.given_up.originals,
        BackgroundJob::TrackDownload => f.owed.given_up.tracks,
        _ => 0,
    }
}

/// Why a retry cannot ask now, if it cannot: Run now's refusals for the network
/// and a hold, without its "nothing owed", which is the case a retry is for.
fn retry_refusal(job: BackgroundJob, f: &Facts<'_>) -> Option<FfiControlReason> {
    if f.live.offline {
        return Some(FfiControlReason::Offline);
    }
    f.live.hold_of(job).map(|hold| FfiControlReason::HeldUntil {
        until_ms: crate::WholeNumber(hold.until.timestamp_millis()),
    })
}

/// Put back what `job` gave up on, so its next pass owes it again. Each store
/// is released for its own job alone.
pub(crate) fn release_given_up(
    conn: &rusqlite::Connection,
    job: BackgroundJob,
) -> rusqlite::Result<u64> {
    use crate::persistence::PersistentEngine;
    match job {
        BackgroundJob::ElevationBackfill => PersistentEngine::release_withheld_elevation_on(conn),
        BackgroundJob::StreamBackfill => {
            crate::persistence::streams::release_withheld_streams_on(conn)
        }
        BackgroundJob::OriginalFiles => {
            crate::persistence::originals::release_withheld_originals(conn)
        }
        _ => Ok(0),
    }
}

/// The control that lets original files use what is left of today's requests:
/// offered when more files are owed than their own tenth has left, and refused
/// with the reset time when the day has no room.
fn download_more_today(f: &Facts<'_>) -> Option<FfiJobControlState> {
    let day = f.live.originals_day?;
    let owed = u32::try_from(f.owed.originals).unwrap_or(u32::MAX);
    if owed <= day.left_of_share {
        return None;
    }
    let control = FfiJobControl::DownloadMoreToday;
    if day.room == 0 {
        return Some(refused(
            control,
            FfiControlReason::HeldUntil {
                until_ms: crate::WholeNumber(day.next_reset.timestamp_millis()),
            },
        ));
    }
    Some(FfiJobControlState {
        count: Some(owed.min(day.room)),
        ..offered(control)
    })
}

/// Ask again for one row `job` gave up on, after the same read of the job's
/// row that the job-level Retry makes, so offline and a hold refuse it alike.
/// `id` is the activity the row names.
pub(crate) fn run_row_retry(
    conn: &rusqlite::Connection,
    job: BackgroundJob,
    id: &str,
) -> Result<FfiJobCommandOutcome, crate::error::VeloqError> {
    use crate::net::{elevation_backfill as elevation, original_backfill as originals};
    use crate::net::stream_backfill as stream;
    let database = |error: rusqlite::Error| crate::error::VeloqError::database(error.to_string());
    let live = super::LiveJobs::now(conn);
    let owed = super::OwedWork::read_for(conn, &live, job).map_err(database)?;
    let runs = crate::persistence::job_runs::job_runs(conn).map_err(database)?;
    let rows = super::job_rows(&live, &owed, &runs);
    if let Err(reason) = check_command(&rows, job, FfiJobControl::RetryFailed) {
        return Ok(FfiJobCommandOutcome::Refused { reason });
    }
    let released = match job {
        BackgroundJob::ElevationBackfill => {
            crate::persistence::PersistentEngine::release_withheld_elevation_of(conn, id)
        }
        BackgroundJob::StreamBackfill => {
            crate::persistence::streams::release_withheld_stream_of(conn, id)
        }
        BackgroundJob::OriginalFiles => {
            crate::persistence::originals::release_withheld_original_of(conn, id)
        }
        BackgroundJob::TrackDownload => {
            let reopened = crate::persistence::with_persistent_engine(|e| {
                e.reopen_given_up_tracks_of(Some(id))
            });
            if let Some(Ok(Some(days))) = reopened {
                crate::net::gps_pass::request(crate::net::gps_pass::PassRange {
                    oldest: days.oldest,
                    newest: days.newest,
                    head: Vec::new(),
                });
            }
            return Ok(FfiJobCommandOutcome::Done);
        }
        _ => {
            return Ok(FfiJobCommandOutcome::Refused {
                reason: FfiControlReason::NotOffered,
            });
        }
    };
    if let Err(error) = released {
        log::warn!("[Jobs] releasing one row of {} failed: {error}", job.token());
        return Ok(FfiJobCommandOutcome::Refused {
            reason: FfiControlReason::NotOffered,
        });
    }
    match job {
        BackgroundJob::ElevationBackfill => {
            elevation::start_owed_work();
        }
        BackgroundJob::StreamBackfill => {
            stream::autostart_stream_backfill();
        }
        _ => {
            originals::autostart_original_backfill();
        }
    }
    Ok(FfiJobCommandOutcome::Done)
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
    if job == BackgroundJob::GarminPull {
        // A refused key reads held too, and has nothing to resume: it is
        // replaced on the source's page.
        if status.state == FfiJobState::Paused {
            out.push(offered(FfiJobControl::Resume));
        } else if running || status.waits_on == FfiJobWait::Upstream {
            out.push(offered(FfiJobControl::Pause));
        }
        if status.state == FfiJobState::Held {
            out.push(offered(FfiJobControl::OpenSource));
        }
    }
    if job == BackgroundJob::HealthRead && !running && super::permission_withdrawn(f.last) {
        // The permission is granted again on the source's page.
        out.push(offered(FfiJobControl::OpenSource));
    }
    if job == BackgroundJob::GarminSwap && f.live.swap.is_some() {
        // Pause and Resume are the switch, so a swap held by an outcome
        // resumes the same way a paused one does.
        if stopped {
            out.push(offered(FfiJobControl::Resume));
        } else {
            out.push(offered(FfiJobControl::Pause));
            if !running {
                out.push(match run_now_refusal(job, f) {
                    Some(reason) => refused(FfiJobControl::RunNow, reason),
                    None => offered(FfiJobControl::RunNow),
                });
            }
        }
    }
    if pausable(job) {
        if stopped {
            out.push(offered(FfiJobControl::Resume));
        } else if running || owes_work(job, f).is_some_and(|owed| owed > 0) {
            out.push(offered(FfiJobControl::Pause));
        }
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
    if matches!(
        job,
        BackgroundJob::ElevationBackfill | BackgroundJob::StreamBackfill
    ) && f.live.slower_pace_offered
    {
        out.push(offered(FfiJobControl::SlowerPace));
    }
    if job == BackgroundJob::OriginalFiles && !stopped {
        out.extend(download_more_today(f));
    }
    if job == BackgroundJob::GarminPull && !running && garmin_has_given_up_rides(f) {
        out.push(offered(FfiJobControl::RetryFailed));
    }
    if downloads_given_up(job, f) > 0 && !running {
        out.push(match retry_refusal(job, f) {
            Some(reason) => refused(FfiJobControl::RetryFailed, reason),
            None => offered(FfiJobControl::RetryFailed),
        });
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
    let owed = super::OwedWork::read_for(conn, &live, job).map_err(database)?;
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
    use FfiJobControl::{
        CancelRun, CatchUpFaster, DownloadMoreToday, Pause, Resume, RetryFailed, RunNow,
        SlowerPace,
    };
    let install = crate::persistence::engine_install();
    match (job, control) {
        (BackgroundJob::ElevationBackfill, Pause) => elevation::pause_elevation_backfill(),
        (BackgroundJob::ElevationBackfill, Resume) => {
            elevation::resume_elevation_backfill();
        }
        (BackgroundJob::StreamBackfill, Pause) => stream::stop_stream_backfill_on(conn),
        (BackgroundJob::StreamBackfill, Resume) => {
            let result: crate::persistence::start::FfiStartResult =
                stream::consent_stream_backfill().into();
            // The hold is lifted either way; a start that waits behind another
            // stage is the pass queued, not the resume refused.
            if result.outcome == crate::persistence::start::FfiStartOutcome::Held
                && result.retry_at_ms.is_none()
            {
                return FfiJobCommandOutcome::Done;
            }
            return outcome_of(result, FfiControlReason::NotOffered);
        }
        (BackgroundJob::OriginalFiles, Pause) => originals::pause_originals_on(conn),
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
            let started = originals::autostart_original_backfill();
            return originals_run_now_outcome(started, crate::net::resume::original_files_hold());
        }
        (BackgroundJob::OriginalFiles, DownloadMoreToday) => {
            GOVERNOR.ask_originals_more(GOVERNOR.now());
            let started = originals::autostart_original_backfill();
            return originals_run_now_outcome(started, crate::net::resume::original_files_hold());
        }
        (BackgroundJob::ElevationBackfill | BackgroundJob::StreamBackfill, CatchUpFaster) => {
            GOVERNOR.set_catch_up_faster(GOVERNOR.now(), true);
        }
        (BackgroundJob::ElevationBackfill | BackgroundJob::StreamBackfill, SlowerPace) => {
            GOVERNOR.set_catch_up_faster(GOVERNOR.now(), false);
        }
        (BackgroundJob::Detection, RunNow) => {
            return match crate::objects::DetectionManager::new().start() {
                Ok(result) => outcome_of(result, FfiControlReason::RouteMatchingOff),
                Err(_) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::NotOffered,
                },
            };
        }
        (BackgroundJob::Detection, CancelRun) => {
            crate::objects::DetectionManager::new().cancel();
        }
        (BackgroundJob::Cutover, RunNow) => {
            // A cancelled cutover is still owed, and only a launch would
            // otherwise start it again.
            return outcome_of(
                crate::persistence::cutover::start_cutover().into(),
                FfiControlReason::RouteMatchingOff,
            );
        }
        (BackgroundJob::OfflineMap, RunNow) => {
            return started_or(
                crate::basemap::run_ground_now(),
                FfiControlReason::NothingOwed,
            );
        }
        (BackgroundJob::Cutover, CancelRun) => crate::persistence::cutover::cancel_cutover(),
        (BackgroundJob::Sync, RunNow) => {
            return outcome_of(
                crate::net::sync::start_full_sync(true),
                FfiControlReason::SignedOut,
            );
        }
        (BackgroundJob::Sync, CancelRun) => crate::net::sync::SYNC_SERVICE.request_cancel(),
        (BackgroundJob::LibraryCheck, RunNow) => match conn.path() {
            Some(path) if path != ":memory:" => {
                if !crate::persistence::library::check::start_now(path) {
                    return FfiJobCommandOutcome::Refused {
                        reason: FfiControlReason::AlreadyRunning,
                    };
                }
            }
            _ => {
                return FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::NotOffered,
                };
            }
        },
        (BackgroundJob::PartRepair, RunNow) => {
            return outcome_of(
                crate::net::import::repair::start_pass().into(),
                FfiControlReason::SignedOut,
            );
        }
        (BackgroundJob::TemperatureBackfill, RunNow) => {
            return outcome_of(
                crate::net::import::rebuild::start_temperature_backfill().into(),
                FfiControlReason::NotOffered,
            );
        }
        (BackgroundJob::ActivityFigures, RunNow) => {
            return outcome_of(
                crate::persistence::activity_figures::start_all().into(),
                FfiControlReason::NotOffered,
            );
        }
        (BackgroundJob::KeptFileRestore, RunNow) => {
            return outcome_of(
                crate::net::import::rebuild::start_backfill().into(),
                FfiControlReason::NotOffered,
            );
        }
        (BackgroundJob::PartRederive, Pause) => {
            crate::net::import::rebuild::rederive::pause_pass_on(conn);
        }
        (BackgroundJob::PartRederive, Resume) => {
            crate::net::import::rebuild::rederive::resume_pass_on(conn);
        }
        (BackgroundJob::GarminPull, RunNow) => {
            return match crate::net::garmin::pull::pull_now(install) {
                Ok(()) => FfiJobCommandOutcome::Done,
                Err(crate::net::garmin::pull::Refused::NoKey) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::SignedOut,
                },
                Err(crate::net::garmin::pull::Refused::Held(_)) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::AlreadyRunning,
                },
                Err(crate::net::garmin::pull::Refused::Paused) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::NotOffered,
                },
            };
        }
        (BackgroundJob::GarminPull, Pause) => crate::net::garmin::pull::pause(conn),
        (BackgroundJob::GarminPull, Resume) => {
            return match crate::net::garmin::pull::resume(conn, install) {
                Ok(()) | Err(crate::net::garmin::pull::Refused::Held(_)) => {
                    FfiJobCommandOutcome::Done
                }
                Err(_) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::SignedOut,
                },
            };
        }
        (BackgroundJob::GarminPull, CancelRun) => crate::net::garmin::pull::stop(),
        (BackgroundJob::GarminSwap, Pause) => crate::net::garmin_auto_swap::pause_on(conn),
        (BackgroundJob::GarminSwap, Resume) => {
            crate::net::garmin_auto_swap::resume_on(conn);
            crate::net::garmin_auto_swap::start(install);
        }
        (BackgroundJob::GarminSwap, RunNow) => {
            use crate::net::garmin_auto_swap::{NotStarted, run_now};
            return match run_now(install) {
                Ok(()) => FfiJobCommandOutcome::Done,
                Err(NotStarted::NoKey) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::SignedOut,
                },
                Err(NotStarted::Running) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::AlreadyRunning,
                },
                Err(NotStarted::Off) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::NotOffered,
                },
            };
        }
        (
            BackgroundJob::ElevationBackfill
            | BackgroundJob::StreamBackfill
            | BackgroundJob::OriginalFiles,
            RetryFailed,
        ) => {
            if let Err(error) = release_given_up(conn, job) {
                log::warn!("[Jobs] releasing {} failed: {error}", job.token());
                return FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::NotOffered,
                };
            }
            match job {
                BackgroundJob::ElevationBackfill => {
                    elevation::start_owed_work();
                }
                BackgroundJob::StreamBackfill => {
                    stream::autostart_stream_backfill();
                }
                _ => {
                    originals::autostart_original_backfill();
                }
            }
        }
        (BackgroundJob::TrackDownload, RetryFailed) => {
            let reopened =
                crate::persistence::with_persistent_engine(|e| e.reopen_given_up_tracks());
            if let Some(Ok(Some(days))) = reopened {
                crate::net::gps_pass::request(crate::net::gps_pass::PassRange {
                    oldest: days.oldest,
                    newest: days.newest,
                    head: Vec::new(),
                });
            }
        }
        (BackgroundJob::GarminPull, RetryFailed) => {
            return started_or(
                crate::net::garmin::pull::retry_given_up(install),
                FfiControlReason::SignedOut,
            );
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
        (BackgroundJob::HeatmapTiles, RunNow) => {
            use crate::persistence::tiles::pass::TileRunNow;
            return match crate::persistence::tiles::pass::run_now(install) {
                TileRunNow::Started => FfiJobCommandOutcome::Done,
                TileRunNow::NothingOwed => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::NothingOwed,
                },
                TileRunNow::Off | TileRunNow::Unavailable => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::NotOffered,
                },
            };
        }
        (BackgroundJob::RouteGrouping, RunNow) => {
            let scheduled = crate::persistence::with_persistent_engine(|engine| {
                engine.schedule_regroup()
            })
            .flatten();
            return match scheduled {
                Some(regroup) => {
                    regroup.start();
                    FfiJobCommandOutcome::Done
                }
                None => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::NothingOwed,
                },
            };
        }
        (BackgroundJob::ActivityRefetch, RunNow) => {
            let kept = crate::net::ready_many::READY_MANY.kept();
            return match crate::net::ready_many::start(kept) {
                Ok(()) => FfiJobCommandOutcome::Done,
                Err(_) => FfiJobCommandOutcome::Refused {
                    reason: FfiControlReason::SignedOut,
                },
            };
        }
        (BackgroundJob::HeatmapTiles, CancelRun) => {
            crate::persistence::tiles::cancel_tile_pass();
        }
        (BackgroundJob::GpxExport, CancelRun) => {
            crate::objects::cancel_bulk_export();
        }
        (BackgroundJob::RecordingUpload, RunNow) => crate::net::upload_schedule::run_now(),
        (BackgroundJob::RecordingUpload, CancelRun) => {
            crate::net::upload_schedule::cancel();
        }
        (BackgroundJob::PartRepair, CancelRun) => {
            crate::net::import::repair::cancel();
        }
        (BackgroundJob::TemperatureBackfill, CancelRun) => {
            crate::net::import::rebuild::temperature::cancel();
        }
        // Only the app can ask the platform, so the engine queues the request
        // and the app takes it.
        (BackgroundJob::HealthRead, RunNow) => {
            crate::persistence::library_sources::PLATFORM_READS
                .ask(crate::persistence::library_sources::FfiHealthReadRequest::Run);
        }
        (BackgroundJob::HealthRead, CancelRun) => {
            crate::persistence::library_sources::PLATFORM_READS
                .ask(crate::persistence::library_sources::FfiHealthReadRequest::Cancel);
        }
        (BackgroundJob::OfflineMap, CancelRun) => {
            crate::basemap::cancel_offline_map();
        }
        _ => {
            return FfiJobCommandOutcome::Refused {
                reason: FfiControlReason::NotOffered,
            };
        }
    }
    FfiJobCommandOutcome::Done
}
