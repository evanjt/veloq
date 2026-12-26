use super::*;
use crate::persistence::job_registry::FfiJobControl;
use crate::persistence::job_runs::BackgroundJob;

/// Take the control on the job as the phone's own button does. It runs without the engine lock,
/// since some jobs take that lock to start.
pub(in crate::remote::protocol) fn jobs_command(
    browser: &str,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkJobCommandAsk = params(ask)?;
    let outcome: FfiLinkJobCommandAnswer = crate::error::with_reader(|conn| {
        crate::persistence::job_registry::run_command(conn, ask.job, ask.control)
    })
    .and_then(|outcome| outcome)
    .map_err(|error| error.to_string())?
    .into();
    if outcome.done {
        log_line(
            browser,
            "jobs.command",
            ask.job.token(),
            &job_command_summary(ask.job, ask.control),
        );
    }
    to_result(&outcome)
}

/// The command on one connection, apart from where the connection comes from.
#[cfg(test)]
pub(in crate::remote::protocol) fn job_command(
    conn: &rusqlite::Connection,
    ask: Value,
) -> Result<FfiLinkJobCommandAnswer, String> {
    let ask: FfiLinkJobCommandAsk = params(ask)?;
    crate::persistence::job_registry::run_command(conn, ask.job, ask.control)
        .map(Into::into)
        .map_err(|error| error.to_string())
}

/// The line the phone's list of linked changes shows: the job in the phone's words, then what was
/// asked of it.
pub(in crate::remote::protocol) fn job_command_summary(
    job: BackgroundJob,
    control: FfiJobControl,
) -> String {
    let did = match control {
        FfiJobControl::Pause => "paused",
        FfiJobControl::Resume => "resumed",
        FfiJobControl::RunNow => "started now",
        FfiJobControl::CancelRun => "run cancelled",
        FfiJobControl::CatchUpFaster => "catching up faster",
        FfiJobControl::SlowerPace => "back to the slower pace",
        FfiJobControl::DownloadMoreToday => "downloading more today",
        FfiJobControl::RetryFailed => "retrying the failed ones",
        FfiJobControl::OpenSource => "source page opened",
    };
    format!("{}: {did}", job_title(job))
}

/// The job's plain title, as the phone's jobs page words it. A new job has no arm until it has
/// its words.
fn job_title(job: BackgroundJob) -> &'static str {
    match job {
        BackgroundJob::Detection => "Finding sections",
        BackgroundJob::ElevationBackfill => "Downloading elevation",
        BackgroundJob::StreamBackfill => "Downloading activity data",
        BackgroundJob::Cutover => "Rebuilding sections",
        BackgroundJob::PassRecount => "Recounting section passes",
        BackgroundJob::LibraryCheck => "Checking the library file",
        BackgroundJob::PartRepair => "Repairing damaged activities",
        BackgroundJob::TemperatureBackfill => "Reading temperatures from kept files",
        BackgroundJob::PartRederive => "Updating stored activities",
        BackgroundJob::KeptFileRestore => "Restoring activities from kept files",
        BackgroundJob::Sync => "Syncing activities",
        BackgroundJob::OriginalFiles => "Downloading original files",
        BackgroundJob::GarminPull => "Garmin activities",
        BackgroundJob::CollectionImport => "Importing a collection",
        BackgroundJob::Backup => "Backup",
        BackgroundJob::TrackDownload => "Downloading tracks",
        BackgroundJob::ActivityRefetch => "Fetching activities again",
        BackgroundJob::RecordingUpload => "Uploading recordings",
        BackgroundJob::HeatmapTiles => "Drawing the heatmap",
        BackgroundJob::NewGround => "Measuring new ground",
        BackgroundJob::OfflineMap => "Downloading the offline map",
        BackgroundJob::RouteGrouping => "Grouping routes",
        BackgroundJob::GpxExport => "Exporting tracks",
        BackgroundJob::ActivityFigures => "Working out activity figures",
        BackgroundJob::LibraryCopy => "Copying your library",
        BackgroundJob::HealthRead => "Reading your health data",
        BackgroundJob::GarminSwap => "Updating files on intervals.icu",
        BackgroundJob::PlanExchange => "Exchanging plans with the calendar",
    }
}
