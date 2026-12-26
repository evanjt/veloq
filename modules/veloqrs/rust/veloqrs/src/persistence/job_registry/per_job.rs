//! The one status function of each job, reading the facts every row shares.

use super::*;

pub(super) type StatusFn = fn(&Facts<'_>) -> Status;

/// The one status function of each job.
pub(super) fn status_of(job: BackgroundJob) -> StatusFn {
    match job {
        BackgroundJob::Detection => detection,
        BackgroundJob::ElevationBackfill => elevation,
        BackgroundJob::StreamBackfill => stream,
        BackgroundJob::Cutover => cutover,
        BackgroundJob::PassRecount => pass_recount,
        BackgroundJob::LibraryCheck => library_check,
        BackgroundJob::PartRepair => part_repair,
        BackgroundJob::TemperatureBackfill => temperature,
        BackgroundJob::PartRederive => part_rederive,
        BackgroundJob::KeptFileRestore => kept_file_restore,
        BackgroundJob::Sync => sync,
        BackgroundJob::OriginalFiles => original_files,
        BackgroundJob::GarminPull => garmin_pull,
        BackgroundJob::CollectionImport => collection_import,
        BackgroundJob::Backup => backup,
        BackgroundJob::TrackDownload => track_download,
        BackgroundJob::ActivityRefetch => activity_refetch,
        BackgroundJob::RecordingUpload => recording_upload,
        BackgroundJob::HeatmapTiles => heatmap_tiles,
        BackgroundJob::NewGround => new_ground,
        BackgroundJob::OfflineMap => offline_map,
        BackgroundJob::RouteGrouping => route_grouping,
        BackgroundJob::GpxExport => gpx_export,
        BackgroundJob::ActivityFigures => activity_figures,
        BackgroundJob::LibraryCopy => library_copy,
        BackgroundJob::HealthRead => health_read,
        BackgroundJob::GarminSwap => garmin_swap,
        BackgroundJob::PlanExchange => plan_exchange,
    }
}

/// Detection waits behind the rebuild, which holds it while running or owed.
fn detection(f: &Facts<'_>) -> Status {
    let owed = f.owed.detection;
    if let Some(slot) = f.live.detection {
        return Status::running(slot, owed);
    }
    if owed > 0 && f.copy_holds() {
        return Facts::copy_wait(owed);
    }
    if owed > 0 && (f.live.cutover_running || f.owed.cutover) {
        return Status::waiting(
            owed,
            (
                FfiJobWait::AnotherJob {
                    job: BackgroundJob::Cutover,
                },
                None,
            ),
        );
    }
    f.resting(owed)
}

fn elevation(f: &Facts<'_>) -> Status {
    let pass = f.live.elevation;
    let owed = f.owed.elevation;
    match pass.phase {
        FfiElevationBackfillPhase::Fetching => {
            return Status::running(
                Counted {
                    done: pass.done,
                    total: pass.total,
                },
                owed,
            );
        }
        _ if f.live.elevation_paused => return Status::on_athlete(FfiJobState::Paused, owed),
        FfiElevationBackfillPhase::Waiting => {
            return Status::waiting(owed, f.pass_wait(pass.resumes_at_ms));
        }
        _ => {}
    }
    if owed > 0 && f.copy_holds() {
        return Facts::copy_wait(owed);
    }
    if owed > 0
        && let Some(wait) = f.network_wait()
    {
        return Status::waiting(owed, wait);
    }
    match pass.phase {
        FfiElevationBackfillPhase::Failed => Status::at(FfiJobState::Failed, owed),
        FfiElevationBackfillPhase::Complete | FfiElevationBackfillPhase::Partial => {
            Status::at(FfiJobState::Done, owed)
        }
        _ => f.resting(owed),
    }
}

fn stream(f: &Facts<'_>) -> Status {
    let pass = f.live.stream;
    let owed = f.owed.series;
    match pass.phase {
        FfiStreamBackfillPhase::Fetching => {
            return Status::running(
                Counted {
                    done: pass.done,
                    total: pass.total,
                },
                owed,
            );
        }
        FfiStreamBackfillPhase::Stopped => {
            return Status::on_athlete(FfiJobState::Paused, owed);
        }
        _ => {}
    }
    // A stored hold reads held with nothing owed too, or the row would offer
    // no Resume for a stop that still stands. It is read before a wait, since
    // a stop made while the download waits is the athlete's and outlasts it.
    if f.owed.series_permission != SeriesPermission::Granted {
        return Status::on_athlete(FfiJobState::Paused, owed);
    }
    if matches!(
        pass.phase,
        FfiStreamBackfillPhase::Waiting | FfiStreamBackfillPhase::Deferred
    ) {
        return Status::waiting(owed, f.pass_wait(pass.resumes_at_ms));
    }
    if owed > 0 && f.copy_holds() {
        return Facts::copy_wait(owed);
    }
    if owed > 0
        && let Some(wait) = f.network_wait()
    {
        return Status::waiting(owed, wait);
    }
    match pass.phase {
        FfiStreamBackfillPhase::Failed => Status::at(FfiJobState::Failed, owed),
        FfiStreamBackfillPhase::Complete | FfiStreamBackfillPhase::Partial => {
            Status::at(FfiJobState::Done, owed)
        }
        _ => f.resting(owed),
    }
}

/// The rebuild is one unit of work. While the library at a staged cut is still
/// joining, its counts are the tracks with a decided elevation.
fn cutover(f: &Facts<'_>) -> Status {
    let owed = u64::from(f.owed.cutover);
    let staged = f
        .owed
        .staged_history
        .map(|(done, total)| Counted { done, total })
        .unwrap_or_default();
    if f.live.cutover_running {
        return Status::running(staged, owed);
    }
    let state = match f.live.cutover_phase {
        FfiCutoverPhase::Failed | FfiCutoverPhase::FailedAfterApply => {
            Status::at(FfiJobState::Failed, owed)
        }
        FfiCutoverPhase::Complete => Status::at(FfiJobState::Done, owed),
        // A run the athlete stopped is still owed, and the next launch runs it
        // again, so it reads waiting and not done.
        _ if owed > 0 && f.last.is_some_and(|run| run.outcome == RunOutcome::Stopped) => {
            Status::waiting(owed, (FfiJobWait::NextLaunch, None))
        }
        _ => f.resting(owed),
    };
    Status {
        counted: staged,
        ..state
    }
}

/// The recount runs once after an upgrade and owes nothing afterwards.
fn pass_recount(f: &Facts<'_>) -> Status {
    if f.live.pass_recount {
        return Status::running(Counted::default(), 0);
    }
    f.resting(0)
}

/// The check runs on a connection of its own after launch, and owes one when
/// it is due.
fn library_check(f: &Facts<'_>) -> Status {
    let owed = u64::from(f.owed.library_check);
    if f.live.library_check {
        return Status::running(Counted::default(), owed);
    }
    f.resting(owed)
}

fn part_repair(f: &Facts<'_>) -> Status {
    let owed = f.owed.part_repairs;
    if f.live.part_repair {
        return Status::running(Counted::default(), owed);
    }
    f.resting(owed)
}

/// The restore stores activities again from the files the phone kept, so it
/// makes no request and carries no share or hold.
fn kept_file_restore(f: &Facts<'_>) -> Status {
    let owed = f.owed.kept_file_restore;
    if f.live.kept_file_restore {
        return Status::running(Counted::default(), owed);
    }
    f.resting(owed)
}

fn temperature(f: &Facts<'_>) -> Status {
    let owed = f.owed.temperature;
    if f.live.temperature {
        return Status::running(Counted::default(), owed);
    }
    f.resting(owed)
}

/// The pass writes parts again from what the phone keeps, so it makes no
/// request and carries no share or hold. It counts the parts it has brought
/// current against the parts it set out to, and waits on the original files
/// download while a ride it needs has no original yet.
fn part_rederive(f: &Facts<'_>) -> Status {
    let owed = f.owed.rederive;
    if let Some(total) = f.live.rederive {
        let done = u64::from(total).saturating_sub(owed);
        return Status::running(
            Counted {
                done: u32::try_from(done).unwrap_or(u32::MAX),
                total,
            },
            owed,
        );
    }
    if f.live.rederive_paused || f.owed.rederive_paused {
        return Status::on_athlete(FfiJobState::Paused, owed);
    }
    if f.owed.rederive_awaiting_originals > 0 {
        return Status::waiting(
            owed,
            (
                FfiJobWait::AnotherJob {
                    job: BackgroundJob::OriginalFiles,
                },
                None,
            ),
        );
    }
    f.resting(owed)
}

fn sync(f: &Facts<'_>) -> Status {
    if let Some(running) = f.live.sync {
        return Status::running(running, 0);
    }
    if f.copy_holds() {
        return Facts::copy_wait(0);
    }
    if f.live.offline {
        return Status::waiting(0, (FfiJobWait::Network, None));
    }
    f.resting(0)
}

/// The originals pass goes after the stream pass has finished with the
/// connection, and the athlete's stop holds it as it holds the stream pass.
fn original_files(f: &Facts<'_>) -> Status {
    let owed = f.owed.originals;
    if f.live.originals {
        return Status::running(Counted::default(), owed);
    }
    if f.owed.originals_paused {
        return Status::on_athlete(FfiJobState::Paused, owed);
    }
    if owed == 0 {
        return f.resting(owed);
    }
    if f.copy_holds() {
        return Facts::copy_wait(owed);
    }
    // The series download's stop is not this download's own pause: it waits on
    // that download, which is where the athlete lifts it.
    if f.owed.series_permission != SeriesPermission::Granted {
        return Status::waiting(
            owed,
            (
                FfiJobWait::AnotherJob {
                    job: BackgroundJob::StreamBackfill,
                },
                None,
            ),
        );
    }
    if let Some(wait) = f.network_wait_under(f.live.hold_of(BackgroundJob::OriginalFiles)) {
        return Status::waiting(owed, wait);
    }
    if f.live.stream.phase == FfiStreamBackfillPhase::Fetching {
        return Status::waiting(
            owed,
            (
                FfiJobWait::AnotherJob {
                    job: BackgroundJob::StreamBackfill,
                },
                None,
            ),
        );
    }
    f.resting(owed)
}

/// The pull counts what it stored but not what it has left, so it carries no
/// counts. No key held, it is not the athlete's job and rests.
fn garmin_pull(f: &Facts<'_>) -> Status {
    use crate::{FfiGarminHalt, FfiGarminPullPhase};
    let Some(pull) = f.live.garmin.as_ref() else {
        return f.resting(0);
    };
    // The athlete's pause outlasts the pass it stopped, and a pass still
    // winding down reads running until it lets go.
    if f.owed.garmin_paused && pull.phase != FfiGarminPullPhase::Running {
        return Status::on_athlete(FfiJobState::Paused, 0);
    }
    match pull.phase {
        FfiGarminPullPhase::Running => Status::running(Counted::default(), 0),
        FfiGarminPullPhase::Paused => Status::waiting(
            0,
            (
                FfiJobWait::Upstream,
                pull.resume_at.map(|crate::WholeNumber(ms)| ms),
            ),
        ),
        FfiGarminPullPhase::Done => Status::at(FfiJobState::Done, 0),
        FfiGarminPullPhase::Stopped => match pull.halt {
            Some(FfiGarminHalt::KeyRejected | FfiGarminHalt::NoActivityAccess) => {
                Status::on_athlete(FfiJobState::Held, 0)
            }
            Some(FfiGarminHalt::Unreachable) if f.live.offline => {
                Status::waiting(0, (FfiJobWait::Network, None))
            }
            _ => Status::at(FfiJobState::Failed, 0),
        },
        FfiGarminPullPhase::Idle if f.live.offline => {
            Status::waiting(0, (FfiJobWait::Network, None))
        }
        FfiGarminPullPhase::Idle => f.resting(0),
    }
}

fn collection_import(f: &Facts<'_>) -> Status {
    use crate::net::import::{Halt, State};
    let Some(snapshot) = f.live.import.as_ref() else {
        return f.resting(0);
    };
    match &snapshot.state {
        State::Running | State::Scanning => Status::running(
            f.owed.import_seen.unwrap_or(Counted {
                done: snapshot.progress.seen,
                total: snapshot.progress.total.unwrap_or(0),
            }),
            0,
        ),
        State::Done => Status::at(FfiJobState::Done, 0),
        State::Stopped(Halt::Cancelled) => f.resting(0),
        State::Stopped(Halt::Unreadable(_) | Halt::Unstorable | Halt::Storage) => {
            Status::at(FfiJobState::Failed, 0)
        }
        State::Idle => f.resting(0),
    }
}

/// The backup is started by the app on its schedule. It runs while the
/// archive is written or an upload to a destination is in flight. At rest a
/// failure the athlete is told of reads failed, as the backup page tells it,
/// and a copy still owed reads waiting, so one night offline is never red.
fn backup(f: &Facts<'_>) -> Status {
    if f.live.backup {
        let (objects, _) = crate::persistence::backup_destinations::sent_this_run();
        return Status::running(
            Counted {
                done: objects,
                total: 0,
            },
            0,
        );
    }
    if !told_backup_destinations(f).is_empty() {
        return Status::at(FfiJobState::Failed, 0);
    }
    let owed = backup_copies_owed(f);
    if owed > 0 {
        let wait = if f.live.offline {
            FfiJobWait::Network
        } else {
            FfiJobWait::NextTrigger
        };
        return Status::waiting(owed, (wait, None));
    }
    f.resting(0)
}

/// The destinations whose failure the athlete is told of now, each once. An
/// objects slot names its destination.
pub(super) fn told_backup_destinations(f: &Facts<'_>) -> Vec<String> {
    use crate::persistence::backup_destinations::{destination_of, told};
    let named: std::collections::BTreeSet<&str> = f
        .owed
        .backup_failures
        .iter()
        .filter(|(_, failure)| told(failure, f.live.now_ms))
        .map(|(slot, _)| destination_of(slot))
        .collect();
    named.into_iter().map(str::to_string).collect()
}

/// The destinations still owed a copy: the ones the last run left owed, and
/// the ones failing for a reason that passes, each once.
fn backup_copies_owed(f: &Facts<'_>) -> u64 {
    use crate::persistence::backup_destinations::destination_of;
    let mut owed: std::collections::BTreeSet<&str> =
        f.owed.backup_owed.iter().map(String::as_str).collect();
    owed.extend(
        f.owed
            .backup_failures
            .iter()
            .filter(|(_, failure)| !failure.kind.permanent())
            .map(|(slot, _)| destination_of(slot)),
    );
    owed.len() as u64
}

/// The bulk download is owed to the connection or the request budget after a
/// pass is lost to either, and starts itself when that lifts.
fn track_download(f: &Facts<'_>) -> Status {
    if let Some(running) = f.live.track_download {
        return Status::running(running, 0);
    }
    if let Some(wait) = f.live.track_wait {
        return Status::waiting(1, wait);
    }
    f.resting(0)
}

fn activity_refetch(f: &Facts<'_>) -> Status {
    match f.live.refetch {
        Some(counted) => Status::running(counted, 0),
        None => f.resting(u64::from(f.live.refetch_left)),
    }
}

/// The upload worker drains what is pending, and with the device offline the
/// pending recordings wait for the connection.
fn recording_upload(f: &Facts<'_>) -> Status {
    let owed = f.owed.pending_uploads;
    if f.live.upload_draining {
        return Status::running(Counted::default(), owed);
    }
    if owed > 0 && f.live.offline {
        return Status::waiting(owed, (FfiJobWait::Network, None));
    }
    f.resting(owed)
}

fn heatmap_tiles(f: &Facts<'_>) -> Status {
    if f.live.heatmap_tiles {
        return Status::running(Counted::default(), 0);
    }
    f.resting(0)
}

/// The pass rewrites the table whole, so it keeps no counts.
fn new_ground(f: &Facts<'_>) -> Status {
    let owed = f.owed.new_ground;
    if f.live.new_ground {
        return Status::running(Counted::default(), owed);
    }
    f.resting(owed)
}

fn offline_map(f: &Facts<'_>) -> Status {
    if f.live.offline_map {
        return Status::running(Counted::default(), 0);
    }
    f.resting(0)
}

fn route_grouping(f: &Facts<'_>) -> Status {
    if f.live.route_grouping {
        return Status::running(Counted::default(), 0);
    }
    if f.live.regroup_waits {
        return Status::waiting(
            1,
            (
                FfiJobWait::AnotherJob {
                    job: BackgroundJob::Cutover,
                },
                None,
            ),
        );
    }
    f.resting(0)
}

/// Four parts work the figures out, each in a slot of its own, and the job
/// runs while any of them does. It counts the activities worked out against
/// those it set out to, which grows when more arrive while it runs.
fn activity_figures(f: &Facts<'_>) -> Status {
    let owed = f.owed.activity_figures;
    if let Some(set_out) = f.live.activity_figures {
        let total = u64::from(set_out).max(owed);
        let whole = |n: u64| u32::try_from(n).unwrap_or(u32::MAX);
        return Status::running(
            Counted {
                done: whole(total - owed),
                total: whole(total),
            },
            owed,
        );
    }
    if owed > 0 && f.copy_holds() {
        return Facts::copy_wait(owed);
    }
    f.resting(owed)
}

/// The copy runs once, after a rebuild, and owes one until it ends.
fn library_copy(f: &Facts<'_>) -> Status {
    let owed = u64::from(f.owed.library_copy);
    if f.live.library_copy {
        return Status::running(Counted::default(), owed);
    }
    f.resting(owed)
}

/// The app's read of a phone health store. It runs while the app reads, and
/// the athlete asks for the next one.
fn health_read(f: &Facts<'_>) -> Status {
    match f.live.health_read {
        Some(counted) => Status::running(counted, 0),
        None => f.resting(0),
    }
}

/// The automatic Garmin swap: running a pass, paused by the athlete's switch,
/// held after an outcome switched it off, or resting on its last run.
fn garmin_swap(f: &Facts<'_>) -> Status {
    match &f.live.swap {
        Some(swap) if swap.running => Status::running(Counted::default(), 0),
        Some(swap) if !swap.on && swap.stopped => Status::at(FfiJobState::Held, 0),
        Some(swap) if !swap.on => Status::at(FfiJobState::Paused, 0),
        _ => f.resting(0),
    }
}

/// A plan exchange pass sends what the plan owes the calendar and keeps no
/// count of its own while it runs.
fn plan_exchange(f: &Facts<'_>) -> Status {
    if f.live.plan_exchange {
        return Status::running(Counted::default(), 0);
    }
    f.resting(0)
}

fn gpx_export(f: &Facts<'_>) -> Status {
    match f.live.gpx_export {
        Some(counted) => Status::running(counted, 0),
        None => f.resting(0),
    }
}
