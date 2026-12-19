//! Every engine job and what each is doing now, in one row shape.
//!
//! Each job in [`BackgroundJob::ALL`] has one status function, chosen by an
//! exhaustive match in [`status_of`], so a job added without one does not
//! compile. A status function reads two things and nothing else: the state the
//! job keeps in this process while it runs ([`LiveJobs`]) and what the library
//! owes it ([`OwedWork`]), which is counted, never listed. The last run comes
//! from [`super::job_runs`].
//!
//! The states read as follows. `Running` is work in flight now. `Waiting` is
//! work the engine starts again by itself once the wait ends: the network, the
//! day's share of the request budget, a wait intervals.icu asked for, the
//! shared pool, or another job. `Paused` is the athlete's pause, which lifts
//! on the next open. `Held` is work the athlete has to release by lifting a
//! stop. At rest a job reads its last run: `Done` when
//! it finished, `Failed` when it did not, and `Idle` when it has never run or
//! its last run ended on a hold that has since lifted.

use rusqlite::Connection;

use super::job_runs::{BackgroundJob, JobRun, RunOutcome};
use crate::ffi::{FfiCutoverPhase, FfiElevationBackfillPhase, FfiStreamBackfillPhase};
use crate::net::resume::{DownloadsHold, HoldCause};
use crate::net::stream_backfill::SeriesPermission;

/// Where a job stands now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobState {
    /// In flight now.
    Running,
    /// Owed, and the engine starts it again once `waits_on` ends.
    Waiting,
    /// The athlete paused it; it resumes on the next open.
    Paused,
    /// The last run finished, and nothing holds the job.
    Done,
    /// The last run ended without finishing.
    Failed,
    /// Owed, and held until the athlete releases it.
    Held,
    /// Never run, or resting after a hold that has lifted.
    Idle,
}

/// What a job waits on while it rests.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobWait {
    None,
    /// The device is offline.
    Network,
    /// This install's share of its request budget for the day is spent.
    DailyShare,
    /// intervals.icu asked for the wait.
    Upstream,
    /// The shared intervals.icu pool is low, so the job yields to every sync.
    SharedPool,
    /// Another job has to finish first.
    AnotherJob {
        job: BackgroundJob,
    },
    /// The athlete paused or stopped it.
    Athlete,
}

/// One job as the jobs list shows it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobRow {
    pub job: BackgroundJob,
    pub state: FfiJobState,
    /// What the run in flight has done of `total`, zero when the job counts
    /// nothing.
    /// Unit: count.
    pub done: u32,
    /// What the run in flight set out to do, zero when the job counts nothing.
    /// Unit: count.
    pub total: u32,
    /// What waits for the job while it rests.
    /// Unit: count.
    pub owed: u32,
    pub waits_on: FfiJobWait,
    /// When the wait ends, in epoch milliseconds, when it has an end.
    /// Unit: epoch_millisecond.
    pub until_ms: Option<crate::WholeNumber>,
    /// The last run this install recorded, `None` before the first.
    pub last_run: Option<JobRun>,
}

/// A count of work done against a total.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct Counted {
    pub(crate) done: u32,
    pub(crate) total: u32,
}

/// A download pass as it reports itself: its phase, its counts and when a
/// waiting pass resumes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct PassNow<P> {
    pub(crate) phase: P,
    pub(crate) done: u32,
    pub(crate) total: u32,
    pub(crate) resumes_at_ms: Option<i64>,
}

/// The state every job keeps in this process, read at one moment.
#[derive(Debug, Clone)]
pub(crate) struct LiveJobs {
    pub(crate) sync: Option<Counted>,
    /// The detection slot's counts while a run holds it.
    pub(crate) detection: Option<Counted>,
    pub(crate) cutover_running: bool,
    pub(crate) cutover_phase: FfiCutoverPhase,
    pub(crate) elevation: PassNow<FfiElevationBackfillPhase>,
    pub(crate) elevation_paused: bool,
    pub(crate) stream: PassNow<FfiStreamBackfillPhase>,
    pub(crate) pass_recount: bool,
    pub(crate) part_repair: bool,
    pub(crate) temperature: bool,
    pub(crate) rederive: bool,
    pub(crate) originals: bool,
    /// The Garmin pull, `None` while no Garmin key is held.
    pub(crate) garmin: Option<crate::FfiGarminPull>,
    pub(crate) import: Option<crate::net::import::Snapshot>,
    pub(crate) backup: bool,
    /// What holds the elevation and stream downloads, and until when.
    pub(crate) hold: Option<DownloadsHold>,
    pub(crate) offline: bool,
    pub(crate) daily_limit: Option<crate::net::governor::FfiDailyLimit>,
}

impl LiveJobs {
    /// Nothing running, waiting or paused, as a fresh process starts.
    #[cfg(test)]
    pub(crate) fn resting() -> Self {
        Self {
            sync: None,
            detection: None,
            cutover_running: false,
            cutover_phase: FfiCutoverPhase::Idle,
            elevation: PassNow {
                phase: FfiElevationBackfillPhase::Idle,
                done: 0,
                total: 0,
                resumes_at_ms: None,
            },
            elevation_paused: false,
            stream: PassNow {
                phase: FfiStreamBackfillPhase::Idle,
                done: 0,
                total: 0,
                resumes_at_ms: None,
            },
            pass_recount: false,
            part_repair: false,
            temperature: false,
            rederive: false,
            originals: false,
            garmin: None,
            import: None,
            backup: false,
            hold: None,
            offline: false,
            daily_limit: None,
        }
    }

    /// Every job's state in this process now. `conn` names the library the
    /// pass recount guards and holds the Garmin pull's checkpoints.
    pub(crate) fn now(conn: &Connection) -> Self {
        let elevation = crate::net::elevation_backfill::backfill_progress();
        let stream = crate::net::stream_backfill::stream_backfill_progress();
        Self {
            sync: crate::net::sync::SYNC_SERVICE
                .running_sync()
                .map(|sync| Counted {
                    done: sync.completed,
                    total: sync.total,
                }),
            detection: crate::objects::DetectionManager::new()
                .get_progress()
                .ok()
                .flatten()
                .map(|progress| Counted {
                    done: progress.completed,
                    total: progress.total,
                }),
            cutover_running: crate::persistence::cutover::cutover_running(),
            cutover_phase: crate::persistence::cutover::cutover_phase(),
            elevation: PassNow {
                phase: elevation.phase,
                done: elevation.completed,
                total: elevation.total,
                resumes_at_ms: elevation.resumes_at_ms,
            },
            elevation_paused: crate::net::elevation_backfill::elevation_backfill_paused(),
            stream: PassNow {
                phase: stream.phase,
                done: stream.completed,
                total: stream.total,
                resumes_at_ms: stream.resumes_at_ms,
            },
            pass_recount: conn
                .path()
                .is_some_and(crate::persistence::sections::pass_rule::pass_recount_running),
            part_repair: crate::net::import::repair::running(),
            temperature: crate::net::import::rebuild::temperature::running(),
            rederive: crate::net::import::rebuild::rederive::running(),
            originals: crate::net::original_backfill::running(),
            garmin: crate::net::garmin::pull::screen_read(conn),
            import: crate::net::import::published(),
            backup: crate::objects::backup_running(),
            hold: crate::net::resume::downloads_hold(),
            offline: crate::net::connectivity::is_offline(),
            daily_limit: crate::net::governor::daily_limit(),
        }
    }
}

/// What the library owes each job, counted from one connection.
#[derive(Debug, Clone)]
pub(crate) struct OwedWork {
    detection: u64,
    cutover: bool,
    staged_history: Option<(u32, u32)>,
    elevation: u64,
    series: u64,
    originals: u64,
    series_permission: SeriesPermission,
    library_check: bool,
    part_repairs: u64,
    temperature: u64,
    rederive: u64,
    /// The running import's entries read, from its run's own counts.
    import_seen: Option<Counted>,
}

impl OwedWork {
    /// Count what is owed. Every statement returns one row whatever the size
    /// of the library, and the running import's counts are read only while
    /// one runs.
    pub(crate) fn read(conn: &Connection, live: &LiveJobs) -> rusqlite::Result<Self> {
        let whole = |n: i64| u64::try_from(n).unwrap_or(0);
        let series = crate::persistence::streams::pooled::backfill_remaining(
            conn,
            crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT,
        )? as u64;
        let originals = crate::persistence::originals::originals_owed_count(conn)?;
        let import_seen = match live.import.as_ref() {
            Some(snapshot) if import_in_flight(snapshot) => match snapshot.progress.run_id {
                Some(run_id) => {
                    crate::persistence::import_runs::run(conn, run_id)?.map(|run| Counted {
                        done: run.counts.seen(),
                        total: run.total_entries.unwrap_or(0),
                    })
                }
                None => None,
            },
            _ => None,
        };
        Ok(Self {
            detection: crate::persistence::sections::pooled::activities_awaiting_detection(conn)?,
            cutover: crate::persistence::cutover::pooled::cutover_is_owed(conn),
            staged_history: crate::persistence::cutover::pooled::staged_history(conn),
            elevation: crate::net::elevation_backfill::pooled_elevation_backfill_remaining(conn)?,
            series,
            originals,
            series_permission: crate::net::stream_backfill::series_permission(
                crate::net::stream_backfill::autostart_held(conn)?,
            ),
            library_check: crate::persistence::library_check::check_due(
                conn,
                crate::persistence::attempts::now_ms(),
            ),
            part_repairs: whole(crate::persistence::part_repairs::owed_count(conn)?),
            temperature: whole(crate::net::import::rebuild::temperature::owed_count(conn)?),
            rederive: whole(crate::persistence::ride_parts::below_current_count(conn)?),
            import_seen,
        })
    }
}

fn import_in_flight(snapshot: &crate::net::import::Snapshot) -> bool {
    use crate::net::import::State;
    matches!(snapshot.state, State::Running | State::Scanning)
}

/// What a status function says of its job, before the last run is added.
struct Status {
    state: FfiJobState,
    counted: Counted,
    owed: u64,
    waits_on: FfiJobWait,
    until_ms: Option<i64>,
}

impl Status {
    fn at(state: FfiJobState, owed: u64) -> Self {
        Self {
            state,
            counted: Counted::default(),
            owed,
            waits_on: FfiJobWait::None,
            until_ms: None,
        }
    }

    fn running(counted: Counted, owed: u64) -> Self {
        Self {
            counted,
            ..Self::at(FfiJobState::Running, owed)
        }
    }

    fn waiting(owed: u64, (waits_on, until_ms): (FfiJobWait, Option<i64>)) -> Self {
        Self {
            waits_on,
            until_ms,
            ..Self::at(FfiJobState::Waiting, owed)
        }
    }

    fn on_athlete(state: FfiJobState, owed: u64) -> Self {
        Self {
            waits_on: FfiJobWait::Athlete,
            ..Self::at(state, owed)
        }
    }
}

/// What a status function reads.
struct Facts<'a> {
    live: &'a LiveJobs,
    owed: &'a OwedWork,
    last: Option<&'a JobRun>,
}

impl Facts<'_> {
    /// The job at rest, read from how its last run ended.
    fn resting(&self, owed: u64) -> Status {
        let state = match self.last.map(|run| run.outcome) {
            Some(RunOutcome::Complete | RunOutcome::Partial) => FfiJobState::Done,
            Some(RunOutcome::Failed) => FfiJobState::Failed,
            // A pause lifts on the next open, a stop that still holds is read
            // from its own record, and a deferral resumes once its hold lifts,
            // which the live state says.
            Some(RunOutcome::Paused | RunOutcome::Stopped | RunOutcome::Deferred) | None => {
                FfiJobState::Idle
            }
        };
        Status::at(state, owed)
    }

    /// What keeps a network job with work owed from starting: the network,
    /// then a hold on the downloads.
    fn network_wait(&self) -> Option<(FfiJobWait, Option<i64>)> {
        if self.live.offline {
            return Some((FfiJobWait::Network, None));
        }
        self.live.hold.map(hold_wait)
    }

    /// A download pass's own waiting phase: the hold that keeps it, else a
    /// wait intervals.icu asked for until the pass's resume time.
    fn pass_wait(&self, resumes_at_ms: Option<i64>) -> (FfiJobWait, Option<i64>) {
        self.live
            .hold
            .map_or((FfiJobWait::Upstream, resumes_at_ms), hold_wait)
    }
}

fn hold_wait(hold: DownloadsHold) -> (FfiJobWait, Option<i64>) {
    let wait = match hold.cause {
        HoldCause::Upstream => FfiJobWait::Upstream,
        HoldCause::Pool => FfiJobWait::SharedPool,
        HoldCause::Budget => FfiJobWait::DailyShare,
    };
    (wait, Some(hold.until.timestamp_millis()))
}

type StatusFn = fn(&Facts<'_>) -> Status;

/// The one status function of each job.
fn status_of(job: BackgroundJob) -> StatusFn {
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
        BackgroundJob::Sync => sync,
        BackgroundJob::OriginalFiles => original_files,
        BackgroundJob::GarminPull => garmin_pull,
        BackgroundJob::CollectionImport => collection_import,
        BackgroundJob::Backup => backup,
    }
}

/// Detection waits behind the rebuild, which holds it while running or owed.
fn detection(f: &Facts<'_>) -> Status {
    let owed = f.owed.detection;
    if let Some(slot) = f.live.detection {
        return Status::running(slot, owed);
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
        FfiStreamBackfillPhase::Waiting | FfiStreamBackfillPhase::Deferred => {
            return Status::waiting(owed, f.pass_wait(pass.resumes_at_ms));
        }
        FfiStreamBackfillPhase::AwaitingConsent | FfiStreamBackfillPhase::Stopped => {
            return Status::on_athlete(FfiJobState::Held, owed);
        }
        _ => {}
    }
    if owed > 0 && f.owed.series_permission != SeriesPermission::Granted {
        return Status::on_athlete(FfiJobState::Held, owed);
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
    f.resting(u64::from(f.owed.library_check))
}

fn part_repair(f: &Facts<'_>) -> Status {
    let owed = f.owed.part_repairs;
    if f.live.part_repair {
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

fn part_rederive(f: &Facts<'_>) -> Status {
    let owed = f.owed.rederive;
    if f.live.rederive {
        return Status::running(Counted::default(), owed);
    }
    f.resting(owed)
}

fn sync(f: &Facts<'_>) -> Status {
    if let Some(running) = f.live.sync {
        return Status::running(running, 0);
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
    if owed == 0 {
        return f.resting(owed);
    }
    if f.owed.series_permission != SeriesPermission::Granted {
        return Status::on_athlete(FfiJobState::Held, owed);
    }
    if let Some(wait) = f.network_wait() {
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
            Some(FfiGarminHalt::KeyRejected) => Status::on_athlete(FfiJobState::Held, 0),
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
        State::Stopped(Halt::Unreadable(_) | Halt::Unstorable) => {
            Status::at(FfiJobState::Failed, 0)
        }
        State::Idle => f.resting(0),
    }
}

/// The backup is started by the app on its schedule, so the engine knows only
/// whether one holds its slot.
fn backup(f: &Facts<'_>) -> Status {
    if f.live.backup {
        return Status::running(Counted::default(), 0);
    }
    f.resting(0)
}

/// Every job's row, in [`BackgroundJob::ALL`] order.
pub(crate) fn job_rows(live: &LiveJobs, owed: &OwedWork, runs: &[JobRun]) -> Vec<FfiJobRow> {
    BackgroundJob::ALL
        .into_iter()
        .map(|job| {
            let last = runs.iter().find(|run| run.job == job);
            let status = status_of(job)(&Facts { live, owed, last });
            FfiJobRow {
                job,
                state: status.state,
                done: status.counted.done,
                total: status.counted.total,
                owed: u32::try_from(status.owed).unwrap_or(u32::MAX),
                waits_on: status.waits_on,
                until_ms: status.until_ms.map(crate::WholeNumber),
                last_run: last.cloned(),
            }
        })
        .collect()
}

#[cfg(test)]
#[path = "tests/job_registry.rs"]
mod tests;
