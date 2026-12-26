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
//! shared pool, or another job. `Paused` is the athlete's own pause, resumed from the job's
//! controls. `Held` is work that waits on something the athlete has to
//! replace, a refused key. At rest a job reads its last run: `Done` when
//! it finished, `Failed` when it did not, and `Idle` when it has never run or
//! its last run ended on a hold that has since lifted.

use crate::poison::Recover;
use rusqlite::Connection;

use super::job_now::JobMark;
use super::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome};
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

/// Which block of the jobs page a job belongs in, from what it asks of the
/// athlete and what it is doing now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobPlace {
    /// It cannot go on until the athlete acts.
    NeedsYou,
    /// In flight now.
    Running,
    /// Owed, and the engine starts it by itself.
    Waiting,
    /// Anything else: done, never run, paused or held without a request.
    Resting,
}

/// How many jobs sit in each upper block of the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobsHeadline {
    /// Unit: count.
    pub needs_you: u32,
    /// Unit: count.
    pub running: u32,
    /// Unit: count.
    pub waiting: u32,
}

impl FfiJobsHeadline {
    pub(crate) fn of(rows: &[FfiJobRow]) -> Self {
        let count = |wanted| {
            let n = rows.iter().filter(|row| row.place == wanted).count();
            u32::try_from(n).unwrap_or(u32::MAX)
        };
        Self {
            needs_you: count(FfiJobPlace::NeedsYou),
            running: count(FfiJobPlace::Running),
            waiting: count(FfiJobPlace::Waiting),
        }
    }
}

/// The heading a job is listed under.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobGroup {
    /// Jobs that pull the athlete's data in.
    SyncAndDownloads,
    /// Jobs that find and keep sections and routes.
    SectionsAndRoutes,
    /// Jobs that check and repair what is stored.
    LibraryUpkeep,
    /// Jobs that draw or fetch maps.
    Maps,
    /// Jobs that write the library out.
    BackupsAndExports,
}

/// The groups in listed order, each with its jobs in listed order.
const GROUPS: [(FfiJobGroup, &[BackgroundJob]); 5] = [
    (
        FfiJobGroup::SyncAndDownloads,
        &[
            BackgroundJob::Sync,
            BackgroundJob::StreamBackfill,
            BackgroundJob::ElevationBackfill,
            BackgroundJob::TemperatureBackfill,
            BackgroundJob::TrackDownload,
            BackgroundJob::ActivityRefetch,
            BackgroundJob::GarminPull,
            BackgroundJob::OriginalFiles,
            BackgroundJob::HealthRead,
        ],
    ),
    (
        FfiJobGroup::SectionsAndRoutes,
        &[
            BackgroundJob::Detection,
            BackgroundJob::Cutover,
            BackgroundJob::PassRecount,
            BackgroundJob::RouteGrouping,
            BackgroundJob::NewGround,
        ],
    ),
    (
        FfiJobGroup::LibraryUpkeep,
        &[
            BackgroundJob::LibraryCheck,
            BackgroundJob::LibraryCopy,
            BackgroundJob::ActivityFigures,
            BackgroundJob::PartRepair,
            BackgroundJob::PartRederive,
            BackgroundJob::KeptFileRestore,
            BackgroundJob::CollectionImport,
            BackgroundJob::RecordingUpload,
        ],
    ),
    (
        FfiJobGroup::Maps,
        &[BackgroundJob::HeatmapTiles, BackgroundJob::OfflineMap],
    ),
    (
        FfiJobGroup::BackupsAndExports,
        &[BackgroundJob::Backup, BackgroundJob::GpxExport],
    ),
];

/// The jobs listed under `group`, in listed order.
pub(crate) fn jobs_of(group: FfiJobGroup) -> &'static [BackgroundJob] {
    for (listed, jobs) in GROUPS {
        if listed == group {
            return jobs;
        }
    }
    &[]
}

/// Where a job sits within its group: running, then waiting, then the rest.
fn state_rank(state: FfiJobState) -> u8 {
    match state {
        FfiJobState::Running => 0,
        FfiJobState::Waiting => 1,
        _ => 2,
    }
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
    /// A run the athlete stopped is still owed, and the next launch runs it
    /// again.
    NextLaunch,
    /// A backup destination is still owed a copy, and the next sync, open or
    /// reconnect sends it again.
    NextTrigger,
}

/// What a job needs from the athlete before it can go on. A pause, a wait or
/// a stop the athlete asked for never sets it, so the mark does not turn red
/// for them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobNeeds {
    /// The last run failed, and asking again may help.
    Failed,
    /// The Garmin key was refused, so a new one has to be entered.
    NewGarminKey,
    /// The athlete withdrew the permission a health read goes through, so it
    /// is granted again on the source's page.
    GrantPermission,
}

/// What a run's count is a count of.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRunUnit {
    Activities,
    Sections,
    Routes,
    Tiles,
    Days,
    Files,
    Parts,
    Recordings,
}

/// The unit of each count a job's run keeps. `None` is a count the job does not
/// measure, which no screen draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobUnits {
    /// What the run took on.
    pub handled: Option<FfiRunUnit>,
    pub added: Option<FfiRunUnit>,
    pub changed: Option<FfiRunUnit>,
    pub retired: Option<FfiRunUnit>,
    pub failed: Option<FfiRunUnit>,
}

impl FfiJobUnits {
    const NONE: Self = Self {
        handled: None,
        added: None,
        changed: None,
        retired: None,
        failed: None,
    };
}

/// The units of a job's run counts. Exhaustive, so a job added without them
/// does not compile.
pub fn units_of(job: BackgroundJob) -> FfiJobUnits {
    use FfiRunUnit::{Activities, Files, Parts, Recordings, Routes, Sections, Tiles};
    let some = Some;
    let (handled, changed) = match job {
        BackgroundJob::Detection => (Activities, Sections),
        BackgroundJob::Cutover | BackgroundJob::PassRecount => (Sections, Sections),
        BackgroundJob::RouteGrouping => (Activities, Routes),
        BackgroundJob::PartRepair | BackgroundJob::LibraryCheck => (Parts, Parts),
        BackgroundJob::HeatmapTiles | BackgroundJob::OfflineMap => (Tiles, Tiles),
        BackgroundJob::Backup | BackgroundJob::OriginalFiles => (Files, Files),
        BackgroundJob::RecordingUpload => (Recordings, Recordings),
        BackgroundJob::Sync
        | BackgroundJob::StreamBackfill
        | BackgroundJob::ElevationBackfill
        | BackgroundJob::TemperatureBackfill
        | BackgroundJob::TrackDownload
        | BackgroundJob::ActivityRefetch
        | BackgroundJob::GarminPull
        | BackgroundJob::HealthRead
        | BackgroundJob::PartRederive
        | BackgroundJob::KeptFileRestore
        | BackgroundJob::CollectionImport
        | BackgroundJob::NewGround
        | BackgroundJob::GpxExport
        | BackgroundJob::ActivityFigures
        | BackgroundJob::LibraryCopy
        | BackgroundJob::GarminSwap => (Activities, Activities),
    };
    let base = FfiJobUnits {
        handled: some(handled),
        changed: some(changed),
        failed: some(changed),
        ..FfiJobUnits::NONE
    };
    match job {
        BackgroundJob::Sync
        | BackgroundJob::GarminPull
        | BackgroundJob::CollectionImport
        | BackgroundJob::HealthRead => {
            FfiJobUnits {
                added: some(changed),
                retired: some(changed),
                ..base
            }
        }
        BackgroundJob::Detection | BackgroundJob::RouteGrouping => FfiJobUnits {
            added: some(changed),
            retired: some(changed),
            failed: None,
            ..base
        },
        BackgroundJob::OriginalFiles => FfiJobUnits {
            added: some(Files),
            changed: None,
            ..base
        },
        BackgroundJob::Cutover | BackgroundJob::PassRecount | BackgroundJob::NewGround => {
            FfiJobUnits {
                failed: None,
                ..base
            }
        }
        // The check counts one run, not what it looked at.
        BackgroundJob::LibraryCheck => FfiJobUnits {
            handled: None,
            ..base
        },
        BackgroundJob::GpxExport => FfiJobUnits {
            changed: None,
            ..base
        },
        _ => base,
    }
}

/// The service a job gets its data from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobSource {
    IntervalsIcu,
    Garmin,
    /// The map tile server.
    MapTiles,
    /// The places the athlete keeps backups at.
    BackupPlaces,
    /// The job makes no request to any service.
    ThisDevice,
}

/// The service each job reaches. Exhaustive, so a job added without one does
/// not compile.
pub fn source_of(job: BackgroundJob) -> FfiJobSource {
    match job {
        BackgroundJob::Sync
        | BackgroundJob::OriginalFiles
        | BackgroundJob::StreamBackfill
        | BackgroundJob::ElevationBackfill
        | BackgroundJob::TrackDownload
        | BackgroundJob::ActivityRefetch
        | BackgroundJob::RecordingUpload => FfiJobSource::IntervalsIcu,
        BackgroundJob::GarminPull | BackgroundJob::GarminSwap => FfiJobSource::Garmin,
        BackgroundJob::OfflineMap => FfiJobSource::MapTiles,
        BackgroundJob::Backup => FfiJobSource::BackupPlaces,
        BackgroundJob::Detection
        | BackgroundJob::Cutover
        | BackgroundJob::PassRecount
        | BackgroundJob::LibraryCheck
        | BackgroundJob::PartRepair
        | BackgroundJob::TemperatureBackfill
        | BackgroundJob::PartRederive
        | BackgroundJob::CollectionImport
        | BackgroundJob::HeatmapTiles
        | BackgroundJob::NewGround
        | BackgroundJob::RouteGrouping
        | BackgroundJob::GpxExport
        | BackgroundJob::ActivityFigures
        | BackgroundJob::LibraryCopy
        | BackgroundJob::KeptFileRestore
        | BackgroundJob::HealthRead => FfiJobSource::ThisDevice,
    }
}

/// Whether the job's requests to its service carry the weather it holds for
/// each activity: the list ask and the full streams ask do, the track and
/// elevation-only asks do not. Exhaustive, so a job added without an answer
/// does not compile.
pub fn brings_weather(job: BackgroundJob) -> bool {
    match job {
        BackgroundJob::Sync
        | BackgroundJob::StreamBackfill
        | BackgroundJob::ElevationBackfill
        | BackgroundJob::ActivityRefetch => true,
        BackgroundJob::OriginalFiles
        | BackgroundJob::TrackDownload
        | BackgroundJob::RecordingUpload
        | BackgroundJob::GarminPull
        | BackgroundJob::OfflineMap
        | BackgroundJob::Backup
        | BackgroundJob::Detection
        | BackgroundJob::Cutover
        | BackgroundJob::PassRecount
        | BackgroundJob::LibraryCheck
        | BackgroundJob::PartRepair
        | BackgroundJob::TemperatureBackfill
        | BackgroundJob::PartRederive
        | BackgroundJob::CollectionImport
        | BackgroundJob::HeatmapTiles
        | BackgroundJob::NewGround
        | BackgroundJob::RouteGrouping
        | BackgroundJob::GpxExport
        | BackgroundJob::ActivityFigures
        | BackgroundJob::LibraryCopy
        | BackgroundJob::KeptFileRestore
        | BackgroundJob::HealthRead
        | BackgroundJob::GarminSwap => false,
    }
}

/// One job as the jobs list shows it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobRow {
    pub job: BackgroundJob,
    /// The unit of each count the job's runs keep.
    pub units: FfiJobUnits,
    /// The heading the job is listed under.
    pub group: FfiJobGroup,
    pub state: FfiJobState,
    /// The block of the page the job is drawn in.
    pub place: FfiJobPlace,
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
    /// What the athlete has to do for the job to go on, `None` while nothing
    /// is asked of them.
    pub needs: Option<FfiJobNeeds>,
    /// When the wait ends, in epoch milliseconds, when it has an end.
    /// Unit: epoch_millisecond.
    pub until_ms: Option<crate::WholeNumber>,
    /// The last run this install recorded, `None` before the first.
    pub last_run: Option<JobRun>,
    /// What the athlete can do to the job now. A control the job does not offer
    /// in this state is absent; one it offers and cannot take now is listed
    /// with its reason.
    pub controls: Vec<FfiJobControlState>,
    /// The job must not be stopped, so it offers no pause or cancel and refuses
    /// both: the pass recount rewrites every section's passes under one rule,
    /// the library check is read only and short, and the library copy holds
    /// the sync and the jobs that would fetch what it brings across.
    pub not_stoppable: bool,
    /// The job keeps off the jobs mark, since nothing in the app waits on it.
    /// A job that needs the athlete still shows there.
    pub quiet: bool,
    /// The activities this job has a standing error for, each counted once
    /// whatever its reason, zero when it has none or keeps no error store.
    /// Unit: count.
    pub failed_activities: u32,
    /// The backup destinations whose failure the athlete is told of, by id in
    /// id order, each once. Empty for every other job.
    pub failed_destinations: Vec<String>,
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
    /// What the running stream pass priced its whole queue at when it began,
    /// in bytes, so its page scales that price by what is left instead of
    /// pricing the queue again. Zero while no pass has priced one.
    pub(crate) stream_priced_bytes: u64,
    pub(crate) pass_recount: bool,
    /// A library check is in flight.
    pub(crate) library_check: bool,
    /// The activities the figures job set out to work out, `None` while no
    /// part of it runs.
    pub(crate) activity_figures: Option<u32>,
    /// The catalogue copy is running on its thread.
    pub(crate) library_copy: bool,
    pub(crate) part_repair: bool,
    pub(crate) temperature: bool,
    /// The restore of activities from kept files, which runs on the rebuild's thread.
    pub(crate) kept_file_restore: bool,
    /// The parts the re-derive pass set out to bring current, `None` while it
    /// does not run.
    pub(crate) rederive: Option<u32>,
    /// The athlete paused the re-derive pass in this process.
    pub(crate) rederive_paused: bool,
    pub(crate) originals: bool,
    /// The Garmin pull, `None` while no Garmin key is held.
    pub(crate) garmin: Option<crate::FfiGarminPull>,
    pub(crate) import: Option<crate::net::import::Snapshot>,
    pub(crate) backup: bool,
    /// The bulk track download's counts while a pass downloads.
    pub(crate) track_download: Option<Counted>,
    /// What keeps an owed track download from starting.
    pub(crate) track_wait: Option<(FfiJobWait, Option<i64>)>,
    /// The fetch-again job's counts while it runs.
    pub(crate) refetch: Option<Counted>,
    /// The activities the last fetch-again job left when it ended before its
    /// turn came to them.
    pub(crate) refetch_left: u32,
    /// The upload worker is draining the queue.
    pub(crate) upload_draining: bool,
    pub(crate) heatmap_tiles: bool,
    pub(crate) new_ground: bool,
    pub(crate) offline_map: bool,
    pub(crate) route_grouping: bool,
    /// An owed regroup waits behind the cutover rather than running.
    pub(crate) regroup_waits: bool,
    /// The bulk export's counts while it runs.
    pub(crate) gpx_export: Option<Counted>,
    /// The app is reading a phone health store, with the sessions it has handled.
    pub(crate) health_read: Option<Counted>,
    /// What holds the elevation and stream downloads, and until when.
    pub(crate) hold: Option<DownloadsHold>,
    /// What holds the original files, which adds their own tenth of the day.
    pub(crate) originals_hold: Option<DownloadsHold>,
    pub(crate) offline: bool,
    /// The athlete switched route matching off, so detection and the elevation
    /// backfill that feeds it do not run.
    pub(crate) route_matching_off: bool,
    pub(crate) daily_limit: Option<crate::net::governor::FfiDailyLimit>,
    /// The original files' own day figure, a tenth of the backfill's.
    pub(crate) originals_limit: Option<crate::net::governor::FfiDailyLimit>,
    /// The slower pace of an upgrade's catch-up holds, so the athlete can ask
    /// for the faster one.
    pub(crate) catch_up_offered: bool,
    /// The faster pace is on while an upgrade day is stored, so the athlete
    /// can return to the slower one.
    pub(crate) slower_pace_offered: bool,
    /// What the original files have left of today, for the control that asks
    /// for more of it.
    pub(crate) originals_day: Option<crate::net::governor::OriginalsDay>,
    /// The moment this snapshot was read, in epoch milliseconds.
    pub(crate) now_ms: i64,
    /// When each running job started and the activity it has in hand.
    pub(crate) marks: Vec<JobMark>,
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
            stream_priced_bytes: 0,
            pass_recount: false,
            library_check: false,
            activity_figures: None,
            library_copy: false,
            part_repair: false,
            temperature: false,
            kept_file_restore: false,
            rederive: None,
            rederive_paused: false,
            originals: false,
            garmin: None,
            import: None,
            backup: false,
            track_download: None,
            track_wait: None,
            refetch: None,
            refetch_left: 0,
            upload_draining: false,
            heatmap_tiles: false,
            new_ground: false,
            offline_map: false,
            route_grouping: false,
            regroup_waits: false,
            gpx_export: None,
            health_read: None,
            hold: None,
            originals_hold: None,
            offline: false,
            route_matching_off: false,
            daily_limit: None,
            originals_limit: None,
            catch_up_offered: false,
            slower_pace_offered: false,
            originals_day: None,
            now_ms: 0,
            marks: Vec::new(),
        }
    }

    /// Every job's state in this process now. `conn` names the library the
    /// pass recount guards and holds the Garmin pull's checkpoints.
    pub(crate) fn now(conn: &Connection) -> Self {
        let elevation = crate::net::elevation_backfill::backfill_progress();
        let stream = crate::net::stream_backfill::stream_backfill_progress();
        let running_sync = crate::net::sync::SYNC_SERVICE.running_sync();
        let mut marks = crate::persistence::job_now::all();
        for (job, started_ms) in [
            (
                BackgroundJob::Sync,
                running_sync.as_ref().and_then(|sync| sync.started_ms),
            ),
            (
                BackgroundJob::Detection,
                crate::objects::detection::run_started_at(),
            ),
        ] {
            if let Some(started_ms) = started_ms {
                marks.push(JobMark {
                    job,
                    started_ms,
                    current: None,
                });
            }
        }
        Self {
            now_ms: crate::persistence::attempts::now_ms(),
            marks,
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
            stream_priced_bytes: stream.estimate_bytes,
            pass_recount: conn
                .path()
                .is_some_and(crate::persistence::sections::pass_rule::pass_recount_running),
            library_check: crate::persistence::library::check::running(),
            activity_figures: crate::persistence::activity_figures::running(),
            library_copy: crate::persistence::library::carry::running(),
            part_repair: crate::net::import::repair::running(),
            temperature: crate::net::import::rebuild::temperature::running(),
            kept_file_restore: crate::net::import::rebuild::running(),
            rederive: crate::net::import::rebuild::rederive::running_total(),
            rederive_paused: crate::net::import::rebuild::rederive::paused_on(conn),
            originals: crate::net::original_backfill::running()
                || crate::net::garmin::redownload::running(),
            garmin: crate::net::garmin::pull::screen_read(conn),
            import: crate::net::import::published(),
            backup: crate::objects::backup_running()
                || crate::persistence::backup_destinations::uploading(),
            track_download: crate::net::gps_pass::running_download()
                .map(|(done, total)| Counted { done, total }),
            track_wait: crate::net::gps_pass::waiting().map(|wait| match wait {
                crate::net::gps_pass::PassWait::Connection => (FfiJobWait::Network, None),
                crate::net::gps_pass::PassWait::Budget { until_ms } => {
                    (FfiJobWait::DailyShare, until_ms)
                }
            }),
            refetch: Some(crate::net::ready_many::READY_MANY.progress())
                .filter(|progress| progress.running)
                .map(|progress| Counted {
                    done: progress.done + progress.failed,
                    total: progress.done + progress.failed + progress.left,
                }),
            refetch_left: Some(crate::net::ready_many::READY_MANY.progress())
                .filter(|progress| !progress.running)
                .map_or(0, |progress| progress.left),
            upload_draining: crate::net::upload_schedule::draining(),
            heatmap_tiles: crate::persistence::tiles::tile_pass_running(),
            new_ground: crate::persistence::new_ground::running(),
            offline_map: crate::basemap::ground_pass_running(),
            route_grouping: crate::persistence::regroup::any_regroup_in_flight(),
            regroup_waits: crate::persistence::empty_reason::regroup_hold(
                conn,
                crate::persistence::groups_dirty_for_readers(),
            )
            .is_some(),
            gpx_export: crate::objects::bulk_export_now()
                .map(|(done, total)| Counted { done, total }),
            health_read: crate::persistence::library_sources::PLATFORM_READS
                .counted()
                .map(|(done, total)| Counted { done, total }),
            hold: crate::net::resume::downloads_hold(),
            originals_hold: crate::net::resume::original_files_hold(),
            offline: crate::net::connectivity::is_offline(),
            route_matching_off: !crate::persistence::settings::detection_enabled_from(conn),
            daily_limit: crate::net::governor::daily_limit(),
            originals_limit: crate::net::governor::originals_daily_limit(),
            catch_up_offered: crate::net::governor::catch_up_pace_holds(),
            slower_pace_offered: crate::net::governor::catch_up_slower_offered(),
            originals_day: crate::net::governor::originals_day(),
        }
    }
}

impl LiveJobs {
    /// The mark of `job`'s run in flight, when it keeps one.
    pub(crate) fn mark(&self, job: BackgroundJob) -> Option<&JobMark> {
        self.marks.iter().find(|mark| mark.job == job)
    }

    /// The hold that keeps `job` from its downloads: the original files' own
    /// tenth of the day, or the backfill's hold for the elevation and stream
    /// downloads. None for a job that draws on neither.
    pub(crate) fn hold_of(&self, job: BackgroundJob) -> Option<DownloadsHold> {
        match job {
            BackgroundJob::OriginalFiles => self.originals_hold,
            BackgroundJob::ElevationBackfill | BackgroundJob::StreamBackfill => self.hold,
            _ => None,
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
    /// The athlete paused the original files download, apart from the series
    /// download's stop.
    originals_paused: bool,
    /// The athlete's stored pause of the re-derive pass, which outlasts the process.
    rederive_paused: bool,
    /// The athlete paused the Garmin pull.
    garmin_paused: bool,
    series_permission: SeriesPermission,
    library_check: bool,
    part_repairs: u64,
    temperature: u64,
    /// Activities the restore from kept files can still store.
    kept_file_restore: u64,
    rederive: u64,
    /// Rides owing a re-derivation whose kept original is still to arrive.
    rederive_awaiting_originals: u64,
    /// The running import's entries read, from its run's own counts.
    import_seen: Option<Counted>,
    /// Recordings waiting for an upload.
    pending_uploads: u64,
    /// Activities with a track and no new ground figure.
    new_ground: u64,
    /// Activities still missing a best effort, zone time, curve figure or line.
    activity_figures: u64,
    /// A rebuilt library still owes the copy of its catalogue.
    library_copy: bool,
    /// Each job's standing failures, for the jobs that have any.
    failed: Vec<(BackgroundJob, u32)>,
    /// What each download gave up on and Retry failed asks for again.
    given_up: GivenUp,
    /// What each backup destination last failed with, by slot, the failures
    /// that pass on their own included. Whether one is told is read against
    /// the clock when the row is made.
    backup_failures: Vec<(String, crate::persistence::backup_destinations::Failure)>,
    /// The destinations still owed the last record.
    backup_owed: std::collections::BTreeSet<String>,
}

/// The work the downloads gave up on, by job, so a retry is offered to the job
/// that would ask again and to no other.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct GivenUp {
    elevation: u64,
    series: u64,
    originals: u64,
    tracks: u64,
}

/// The counts last taken and the database stamp they were taken under. The
/// jobs list is read on a one-second tick while a job runs, and between two
/// commits the library owes the same work, so the tick takes none of them
/// again until a commit moves the stamp.
static HELD_OWED: std::sync::Mutex<Option<(u64, OwedWork)>> = std::sync::Mutex::new(None);

#[cfg(test)]
thread_local! {
    static COUNTS_TAKEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl OwedWork {
    /// Nothing owed and nothing held.
    #[cfg(test)]
    pub(crate) fn none() -> Self {
        Self {
            detection: 0,
            cutover: false,
            staged_history: None,
            elevation: 0,
            series: 0,
            originals: 0,
            originals_paused: false,
            rederive_paused: false,
            garmin_paused: false,
            series_permission: SeriesPermission::Granted,
            library_check: false,
            part_repairs: 0,
            temperature: 0,
            kept_file_restore: 0,
            rederive: 0,
            rederive_awaiting_originals: 0,
            import_seen: None,
            pending_uploads: 0,
            new_ground: 0,
            activity_figures: 0,
            library_copy: false,
            failed: Vec::new(),
            given_up: GivenUp::default(),
            backup_failures: Vec::new(),
            backup_owed: std::collections::BTreeSet::new(),
        }
    }

    /// Count what is owed. Every statement returns one row whatever the size
    /// of the library, and the running import's counts are read only while
    /// one runs.
    pub(crate) fn read(conn: &Connection, live: &LiveJobs) -> rusqlite::Result<Self> {
        // A running import's counts come from its run's own rows and move
        // with it, so a read while one runs is never held.
        let import_running = live.import.as_ref().is_some_and(import_in_flight);
        let stamp = if import_running {
            None
        } else {
            crate::persistence::read_cache::stamp(conn)
        };
        let Some(stamp) = stamp else {
            return Self::count(conn, live);
        };
        let held = HELD_OWED.lock_recover().clone();
        if let Some((held_stamp, mut owed)) = held
            && held_stamp == stamp
        {
            // Due by the clock rather than by a commit, so it is asked again.
            owed.library_check = crate::persistence::library_check::check_due(
                conn,
                crate::persistence::attempts::now_ms(),
            );
            return Ok(owed);
        }
        let owed = Self::count(conn, live)?;
        *HELD_OWED.lock_recover() = Some((stamp, owed.clone()));
        Ok(owed)
    }

    #[cfg(test)]
    pub(crate) fn counts_taken() -> usize {
        COUNTS_TAKEN.with(std::cell::Cell::get)
    }

    fn count(conn: &Connection, live: &LiveJobs) -> rusqlite::Result<Self> {
        #[cfg(test)]
        COUNTS_TAKEN.with(|taken| taken.set(taken.get() + 1));
        let whole = |n: i64| u64::try_from(n).unwrap_or(0);
        let series = crate::persistence::streams::pooled::backfill_remaining(
            conn,
            crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT,
        )? as u64;
        let originals = crate::persistence::originals::originals_owed_count(conn)?
            + crate::persistence::originals::garmin_originals_owed_count(conn)?;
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
        let mut failed = Vec::new();
        for job in BackgroundJob::ALL {
            let count = crate::persistence::job_failures::failed_activities(conn, job)?;
            if count > 0 {
                failed.push((job, count));
            }
        }
        Ok(Self {
            failed,
            backup_failures: crate::persistence::backup_destinations::failures(conn)?
                .into_iter()
                .collect(),
            backup_owed: crate::persistence::backup_destinations::owed_destinations(conn)?,
            detection: crate::persistence::sections::pooled::activities_awaiting_detection(conn)?,
            cutover: crate::persistence::cutover::pooled::cutover_is_owed(conn),
            staged_history: crate::persistence::cutover::pooled::staged_history(conn),
            elevation: crate::net::elevation_backfill::pooled_elevation_backfill_remaining(conn)?,
            series,
            originals,
            originals_paused: crate::net::original_backfill::originals_paused(conn)?,
            rederive_paused: crate::net::import::rebuild::rederive::paused_on(conn),
            garmin_paused: crate::net::garmin::pull::paused_on(conn),
            series_permission: crate::net::stream_backfill::series_permission(
                crate::net::stream_backfill::autostart_held(conn)?,
            ),
            library_check: crate::persistence::library_check::check_due(
                conn,
                crate::persistence::attempts::now_ms(),
            ),
            part_repairs: whole(crate::persistence::part_repairs::owed_count(conn)?),
            temperature: whole(crate::net::import::rebuild::temperature::owed_count(conn)?),
            kept_file_restore: whole(crate::net::import::rebuild::restore_owed_count(conn)?),
            rederive: whole(crate::persistence::ride_parts::below_current_count(conn)?),
            rederive_awaiting_originals: whole(
                crate::persistence::ride_parts::awaiting_original_count(conn)?,
            ),
            import_seen,
            pending_uploads: u64::from(crate::persistence::recordings::pooled::pending_count(
                conn,
            )?),
            new_ground: crate::persistence::new_ground::owed_count(conn)?,
            given_up: GivenUp {
                elevation: crate::persistence::PersistentEngine::withheld_elevation_count(conn)?,
                series: crate::persistence::streams::given_up_stream_count(conn)?,
                originals: crate::persistence::originals::given_up_originals_count(conn)?,
                tracks: crate::persistence::PersistentEngine::given_up_track_count(conn)?,
            },
            activity_figures: crate::persistence::activity_figures::owed_count(conn)?,
            library_copy: crate::persistence::library::carry::is_owed(conn),
        })
    }
}

pub(crate) fn import_in_flight(snapshot: &crate::net::import::Snapshot) -> bool {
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

    /// Whether the catalogue copy holds the sync, detection, the downloads and
    /// the figures, which would fetch or derive what it is about to bring
    /// across.
    fn copy_holds(&self) -> bool {
        self.live.library_copy || self.owed.library_copy
    }

    /// The wait on the catalogue copy.
    fn copy_wait(owed: u64) -> Status {
        Status::waiting(
            owed,
            (
                FfiJobWait::AnotherJob {
                    job: BackgroundJob::LibraryCopy,
                },
                None,
            ),
        )
    }

    /// What keeps a network job with work owed from starting: the network,
    /// then a hold on the downloads.
    fn network_wait(&self) -> Option<(FfiJobWait, Option<i64>)> {
        self.network_wait_under(self.live.hold)
    }

    /// The same wait under the hold that applies to this job.
    fn network_wait_under(&self, hold: Option<DownloadsHold>) -> Option<(FfiJobWait, Option<i64>)> {
        if self.live.offline {
            return Some((FfiJobWait::Network, None));
        }
        hold.map(hold_wait)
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
        BackgroundJob::GarminSwap => |f| f.resting(0),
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
fn told_backup_destinations(f: &Facts<'_>) -> Vec<String> {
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

fn gpx_export(f: &Facts<'_>) -> Status {
    match f.live.gpx_export {
        Some(counted) => Status::running(counted, 0),
        None => f.resting(0),
    }
}

/// Every job's row, grouped in listed order. Within a group a running job
/// leads, then a waiting one, then the rest in the listed order.
pub(crate) fn job_rows(live: &LiveJobs, owed: &OwedWork, runs: &[JobRun]) -> Vec<FfiJobRow> {
    GROUPS
        .iter()
        .flat_map(|&(group, jobs)| {
            let mut rows: Vec<FfiJobRow> = jobs
                .iter()
                .map(|&job| job_row(group, job, live, owed, runs))
                .collect();
            rows.sort_by_key(|row| state_rank(row.state));
            rows
        })
        .collect()
}

/// Whether the job's last run ended because a permission was withdrawn.
pub(super) fn permission_withdrawn(last: Option<&JobRun>) -> bool {
    use crate::persistence::job_failures::FfiJobFailureReason as Failure;
    last.is_some_and(|run| {
        run.ended_because
            == Some(FfiRunEnd::Error {
                reason: Failure::PermissionWithdrawn,
            })
    })
}

fn job_row(
    group: FfiJobGroup,
    job: BackgroundJob,
    live: &LiveJobs,
    owed: &OwedWork,
    runs: &[JobRun],
) -> FfiJobRow {
    let last = runs.iter().find(|run| run.job == job);
    let facts = Facts { live, owed, last };
    let status = status_of(job)(&facts);
    let needs = match (job, status.state) {
        (BackgroundJob::HealthRead, state)
            if state != FfiJobState::Running && permission_withdrawn(last) =>
        {
            Some(FfiJobNeeds::GrantPermission)
        }
        (_, FfiJobState::Failed) => Some(FfiJobNeeds::Failed),
        // The pull holds only when the key is refused.
        (BackgroundJob::GarminPull, FfiJobState::Held) => Some(FfiJobNeeds::NewGarminKey),
        _ => None,
    };
    let place = match status.state {
        _ if needs.is_some() => FfiJobPlace::NeedsYou,
        FfiJobState::Running => FfiJobPlace::Running,
        FfiJobState::Waiting => FfiJobPlace::Waiting,
        _ => FfiJobPlace::Resting,
    };
    FfiJobRow {
        place,
        controls: controls::controls_of(job, &facts, &status),
        units: units_of(job),
        not_stoppable: controls::not_stoppable(job),
        quiet: job == BackgroundJob::OriginalFiles,
        job,
        group,
        state: status.state,
        done: status.counted.done,
        total: status.counted.total,
        owed: u32::try_from(status.owed).unwrap_or(u32::MAX),
        waits_on: status.waits_on,
        needs,
        until_ms: status.until_ms.map(crate::WholeNumber),
        last_run: last.cloned(),
        failed_activities: owed
            .failed
            .iter()
            .find(|(failed, _)| *failed == job)
            .map_or(0, |(_, count)| *count),
        failed_destinations: match (job, status.state) {
            (BackgroundJob::Backup, FfiJobState::Failed) => told_backup_destinations(&facts),
            _ => Vec::new(),
        },
    }
}

mod controls;
pub(crate) use controls::{run_command, run_row_retry};
pub use controls::{FfiControlReason, FfiJobCommandOutcome, FfiJobControl, FfiJobControlState};

#[cfg(test)]
#[path = "tests/job_registry.rs"]
mod tests;
