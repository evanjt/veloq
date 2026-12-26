//! Scenario: the jobs list reads every engine job in one row shape, from the
//! state each job keeps while it runs and the counts the library owes, rather
//! than the screen assembling rows from loose facts.
//!
//! Expected behaviour: each job has exactly one row, the state and the wait
//! follow what holds the job now, and the read runs the same statements on a
//! library of ten activities as on one of a thousand.

use crate::poison::Recover;
use std::sync::Mutex;

use super::{
    Counted, FfiJobGroup, FfiJobNeeds, FfiJobRow, FfiJobState, FfiJobWait, LiveJobs, OwedWork,
};
use crate::persistence::PersistentEngine;
use crate::persistence::job_runs::BackgroundJob;
use crate::persistence::screens::jobs_list_data_under;

fn rows(engine: &PersistentEngine, live: &LiveJobs) -> Vec<FfiJobRow> {
    jobs_list_data_under(&engine.db, live)
        .expect("the jobs list answers")
        .rows
}

fn row(rows: &[FfiJobRow], job: BackgroundJob) -> &FfiJobRow {
    rows.iter()
        .find(|row| row.job == job)
        .unwrap_or_else(|| panic!("a row for {}", job.token()))
}

/// Stores `count` activities that each owe a stream series and a detect: a
/// track and the metrics the queue prices them by.
fn owe_streams(engine: &PersistentEngine, count: u32) {
    engine.db.execute_batch("BEGIN").unwrap();
    for i in 0..count {
        let id = format!("owed-{i}");
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?, 'Ride', 0, 0, 0, 0, strftime('%s', 'now') - 86400)",
                rusqlite::params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES (?, X'00', 10)",
                rusqlite::params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                     (activity_id, name, date, distance, moving_time, elapsed_time,
                      elevation_gain, sport_type)
                 VALUES (?, 'r', 0, 0, 600, 600, 0, 'Ride')",
                rusqlite::params![id],
            )
            .unwrap();
    }
    crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
    engine.db.execute_batch("COMMIT").unwrap();
}

fn hold(cause: crate::net::resume::HoldCause, until_ms: i64) -> crate::net::resume::DownloadsHold {
    crate::net::resume::DownloadsHold {
        until: chrono::DateTime::from_timestamp_millis(until_ms).unwrap(),
        cause,
    }
}

#[test]
fn every_job_in_the_registry_reads_exactly_one_row_in_its_order() {
    let engine = PersistentEngine::in_memory().unwrap();
    let rows = rows(&engine, &LiveJobs::resting());
    let jobs: Vec<BackgroundJob> = rows.iter().map(|row| row.job).collect();
    let mut sorted = jobs.clone();
    sorted.sort_by_key(|job| BackgroundJob::ALL.iter().position(|all| all == job));
    // A library with no health source shows no row for the health read, and
    // the swap job records runs but has no row until it is shown only to
    // athletes who chose Garmin writes.
    let listed: Vec<BackgroundJob> = BackgroundJob::ALL
        .into_iter()
        .filter(|job| *job != BackgroundJob::HealthRead && *job != BackgroundJob::GarminSwap
                && *job != BackgroundJob::PlanExchange)
        .collect();
    assert_eq!(sorted, listed);
    for token in ["originalFiles", "garminPull", "collectionImport", "backup"] {
        assert!(
            jobs.iter().any(|job| job.token() == token),
            "{token} has a row"
        );
    }
    for row in &rows {
        assert_eq!(row.state, FfiJobState::Idle, "{} rests", row.job.token());
        assert_eq!(row.waits_on, FfiJobWait::None);
        // A library never checked owes its first check, and nothing else is
        // owed on an empty one.
        let owed = u32::from(row.job == BackgroundJob::LibraryCheck);
        assert_eq!(
            (row.done, row.total, row.owed),
            (0, 0, owed),
            "{}",
            row.job.token()
        );
        assert!(row.last_run.is_none());
    }
}

#[test]
fn the_list_puts_every_job_in_one_group_in_the_listed_order() {
    use BackgroundJob::*;
    use FfiJobGroup::{
        BackupsAndExports, LibraryUpkeep, Maps, SectionsAndRoutes, SyncAndDownloads,
    };
    let engine = PersistentEngine::in_memory().unwrap();
    let rows = rows(&engine, &LiveJobs::resting());
    let listed: Vec<_> = rows.iter().map(|row| (row.group, row.job)).collect();
    let expected = vec![
        (SyncAndDownloads, Sync),
        (SyncAndDownloads, StreamBackfill),
        (SyncAndDownloads, ElevationBackfill),
        (SyncAndDownloads, TemperatureBackfill),
        (SyncAndDownloads, TrackDownload),
        (SyncAndDownloads, ActivityRefetch),
        (SyncAndDownloads, GarminPull),
        (SyncAndDownloads, OriginalFiles),
        (SectionsAndRoutes, Detection),
        (SectionsAndRoutes, Cutover),
        (SectionsAndRoutes, PassRecount),
        (SectionsAndRoutes, RouteGrouping),
        (SectionsAndRoutes, NewGround),
        (LibraryUpkeep, LibraryCheck),
        (LibraryUpkeep, LibraryCopy),
        (LibraryUpkeep, ActivityFigures),
        (LibraryUpkeep, PartRepair),
        (LibraryUpkeep, PartRederive),
        (LibraryUpkeep, KeptFileRestore),
        (LibraryUpkeep, CollectionImport),
        (LibraryUpkeep, RecordingUpload),
        (Maps, HeatmapTiles),
        (Maps, OfflineMap),
        (BackupsAndExports, Backup),
        (BackupsAndExports, GpxExport),
    ];
    assert_eq!(listed, expected);
}

#[test]
fn within_a_group_a_running_job_leads_its_group() {
    let engine = PersistentEngine::in_memory().unwrap();
    let live = LiveJobs {
        temperature: true,
        ..LiveJobs::resting()
    };
    let rows = rows(&engine, &live);
    let group: Vec<_> = rows
        .iter()
        .filter(|row| row.group == FfiJobGroup::SyncAndDownloads)
        .collect();
    assert_eq!(group[0].job, BackgroundJob::TemperatureBackfill);
    assert_eq!(group[0].state, FfiJobState::Running);
    assert_eq!(group[1].job, BackgroundJob::Sync);
    assert!(
        group[1..]
            .iter()
            .all(|row| row.state != FfiJobState::Running)
    );
}

/// Scenario: intervals.icu refused one activity's series, so it left the
/// queue and the page says nothing is left to do.
///
/// Expected behaviour: the activity data job offers Retry failed for that
/// series alone, and the command puts the series back in the queue. A library
/// with nothing withheld offers no retry.
#[test]
fn a_withheld_series_offers_retry_failed_and_the_command_owes_it_again() {
    use super::FfiJobControl;
    let engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, 1);
    let offers = |engine: &PersistentEngine| {
        row(
            &rows(engine, &LiveJobs::resting()),
            BackgroundJob::StreamBackfill,
        )
        .controls
        .iter()
        .any(|state| state.control == FfiJobControl::RetryFailed && state.enabled)
    };
    assert!(!offers(&engine), "nothing is withheld yet");

    engine.withhold_stream_backfill("owed-0").unwrap();
    let streams = row(
        &rows(&engine, &LiveJobs::resting()),
        BackgroundJob::StreamBackfill,
    )
    .owed;
    assert_eq!(streams, 0, "the withheld series left the queue");
    assert!(offers(&engine));
    let elevation = row(
        &rows(&engine, &LiveJobs::resting()),
        BackgroundJob::ElevationBackfill,
    )
    .controls
    .iter()
    .any(|state| state.control == FfiJobControl::RetryFailed);
    assert!(!elevation, "a button asks only for its own job");

    super::controls::release_given_up(&engine.db, BackgroundJob::StreamBackfill).unwrap();
    let streams = row(
        &rows(&engine, &LiveJobs::resting()),
        BackgroundJob::StreamBackfill,
    )
    .owed;
    assert_eq!(streams, 1, "the series is owed again");
    assert!(!offers(&engine));
}

/// Scenario: two series are given up and the athlete asks again for one row.
///
/// Expected behaviour: only that series is owed again, the other stays given up.
#[test]
fn a_row_retry_releases_that_series_alone() {
    let engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, 2);
    engine.withhold_stream_backfill("owed-0").unwrap();
    engine.withhold_stream_backfill("owed-1").unwrap();
    let count = || crate::persistence::streams::given_up_stream_count(&engine.db).unwrap();
    assert_eq!(count(), 2);
    crate::persistence::streams::release_withheld_stream_of(&engine.db, "owed-0").unwrap();
    assert_eq!(count(), 1, "the other series stays given up");
}

#[test]
fn detection_owed_rests_idle_and_reads_running_with_the_slot_held() {
    let engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, 3);

    let resting = rows(&engine, &LiveJobs::resting());
    let detection = row(&resting, BackgroundJob::Detection);
    assert_eq!(detection.state, FfiJobState::Idle);
    assert_eq!(detection.owed, 3);
    assert_eq!((detection.done, detection.total), (0, 0));

    let held = LiveJobs {
        detection: Some(Counted { done: 1, total: 3 }),
        ..LiveJobs::resting()
    };
    let running = rows(&engine, &held);
    let detection = row(&running, BackgroundJob::Detection);
    assert_eq!(detection.state, FfiJobState::Running);
    assert_eq!((detection.done, detection.total), (1, 3));
    assert_eq!(detection.waits_on, FfiJobWait::None);
}

#[test]
fn a_stream_download_held_reads_waiting_on_who_asked_until_the_hold_ends() {
    use crate::net::resume::HoldCause;
    let engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, 3);
    let until = 1_791_000_000_000;

    let budget = LiveJobs {
        hold: Some(hold(HoldCause::Budget, until)),
        ..LiveJobs::resting()
    };
    let rows_now = rows(&engine, &budget);
    let stream = row(&rows_now, BackgroundJob::StreamBackfill);
    assert_eq!(stream.state, FfiJobState::Waiting);
    assert_eq!(stream.waits_on, FfiJobWait::DailyShare);
    assert_eq!(stream.until_ms, Some(crate::WholeNumber(until)));
    assert_eq!(stream.owed, 3);

    let refused = LiveJobs {
        hold: Some(hold(HoldCause::Upstream, until)),
        stream: super::PassNow {
            phase: crate::ffi::FfiStreamBackfillPhase::Waiting,
            done: 0,
            total: 0,
            resumes_at_ms: Some(until),
        },
        ..LiveJobs::resting()
    };
    let rows_now = rows(&engine, &refused);
    let stream = row(&rows_now, BackgroundJob::StreamBackfill);
    assert_eq!(stream.state, FfiJobState::Waiting);
    assert_eq!(stream.waits_on, FfiJobWait::Upstream);
    assert_eq!(stream.until_ms, Some(crate::WholeNumber(until)));

    let pooled = LiveJobs {
        hold: Some(hold(HoldCause::Pool, until)),
        ..LiveJobs::resting()
    };
    let rows_now = rows(&engine, &pooled);
    assert_eq!(
        row(&rows_now, BackgroundJob::StreamBackfill).waits_on,
        FfiJobWait::SharedPool
    );
}

#[test]
fn a_paused_elevation_download_reads_paused_on_the_athlete() {
    let engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, 3);
    let paused = LiveJobs {
        elevation_paused: true,
        ..LiveJobs::resting()
    };
    let rows_now = rows(&engine, &paused);
    let elevation = row(&rows_now, BackgroundJob::ElevationBackfill);
    assert_eq!(elevation.state, FfiJobState::Paused);
    assert_eq!(elevation.waits_on, FfiJobWait::Athlete);
    assert_eq!(elevation.until_ms, None);
}

/// Stores one part of `ride` still below its current version, written from `origin`.
fn owe_part(engine: &PersistentEngine, ride: &str, part: &str, origin: &str) {
    engine
        .db
        .execute(
            "INSERT INTO ride_parts (activity_id, part, origin, stamped_at, derivation, looked)
             VALUES (?1, ?2, ?3, 0, 0, 0)",
            rusqlite::params![ride, part, origin],
        )
        .unwrap();
}

#[test]
fn the_stored_data_update_is_named_rederive() {
    assert_eq!(BackgroundJob::PartRederive.token(), "rederive");
}

#[test]
fn the_stored_data_update_counts_each_part_owed_and_reads_running_as_they_move() {
    use crate::persistence::ride_parts::mark_looked;
    let engine = PersistentEngine::in_memory().unwrap();
    owe_part(&engine, "rd-0", "track", "intervals");
    owe_part(&engine, "rd-0", "series", "intervals");
    owe_part(&engine, "rd-1", "track", "intervals");
    owe_part(&engine, "rd-2", "track", "intervals");
    owe_part(&engine, "rd-2", "laps", "intervals");

    let resting = rows(&engine, &LiveJobs::resting());
    let update = row(&resting, BackgroundJob::PartRederive);
    assert_eq!(update.state, FfiJobState::Idle);
    assert_eq!((update.done, update.total, update.owed), (0, 0, 5));

    let running = LiveJobs {
        rederive: Some(5),
        ..LiveJobs::resting()
    };
    let at_start = rows(&engine, &running);
    let update = row(&at_start, BackgroundJob::PartRederive);
    assert_eq!(update.state, FfiJobState::Running);
    assert_eq!((update.done, update.total, update.owed), (0, 5, 5));

    mark_looked(&engine.db, "rd-0").unwrap();
    let moved = rows(&engine, &running);
    let update = row(&moved, BackgroundJob::PartRederive);
    assert_eq!(update.state, FfiJobState::Running);
    assert_eq!((update.done, update.total, update.owed), (2, 5, 3));
}

#[test]
fn the_stored_data_update_waits_on_the_original_files_only_for_a_ride_that_needs_its_file() {
    let engine = PersistentEngine::in_memory().unwrap();
    owe_part(&engine, "rd-served", "series", "intervals");

    let served = rows(&engine, &LiveJobs::resting());
    let update = row(&served, BackgroundJob::PartRederive);
    assert_eq!(update.state, FfiJobState::Idle);
    assert_eq!(update.waits_on, FfiJobWait::None);
    assert_eq!(update.owed, 1);

    owe_part(&engine, "rd-file", "track", "files");
    let waiting = rows(&engine, &LiveJobs::resting());
    let update = row(&waiting, BackgroundJob::PartRederive);
    assert_eq!(update.state, FfiJobState::Waiting);
    assert_eq!(
        update.waits_on,
        FfiJobWait::AnotherJob {
            job: BackgroundJob::OriginalFiles
        }
    );
    assert_eq!(update.owed, 2);

    engine
        .db
        .execute(
            "INSERT INTO ride_originals
                (activity_id, source, format, raw_len, sha256, body, kept_at, body_codec, lost_at)
             VALUES ('rd-file', 'files', 'fit', 1, ?1, X'00', 1, 'deflate', NULL)",
            rusqlite::params![vec![0u8; 32]],
        )
        .unwrap();
    let kept = rows(&engine, &LiveJobs::resting());
    let update = row(&kept, BackgroundJob::PartRederive);
    assert_eq!(update.state, FfiJobState::Idle);
    assert_eq!(update.waits_on, FfiJobWait::None);
    assert_eq!(update.owed, 2);
}

#[test]
fn detection_owed_behind_a_rebuild_waits_on_that_job() {
    let engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, 2);
    let rebuilding = LiveJobs {
        cutover_running: true,
        ..LiveJobs::resting()
    };
    let rows_now = rows(&engine, &rebuilding);
    let detection = row(&rows_now, BackgroundJob::Detection);
    assert_eq!(detection.state, FfiJobState::Waiting);
    assert_eq!(
        detection.waits_on,
        FfiJobWait::AnotherJob {
            job: BackgroundJob::Cutover
        }
    );
    assert_eq!(
        row(&rows_now, BackgroundJob::Cutover).state,
        FfiJobState::Running
    );
}

#[test]
fn a_finished_run_rests_done_and_a_failed_one_rests_failed() {
    use crate::persistence::job_runs::{JobRun, RunOutcome, record_job_run};
    let engine = PersistentEngine::in_memory().unwrap();
    let run = |job, outcome| JobRun {
        job,
        finished_at: crate::WholeNumber(1_791_000_000_000),
        outcome,
        handled: 4,
        added: 1,
        changed: 0,
        retired: 0,
        failed: 0,
        ended_because: None,
        left: None,
    };
    record_job_run(
        &engine.db,
        &run(BackgroundJob::PartRepair, RunOutcome::Complete),
        None,
    );
    record_job_run(
        &engine.db,
        &run(BackgroundJob::TemperatureBackfill, RunOutcome::Failed),
        None,
    );
    let rows_now = rows(&engine, &LiveJobs::resting());
    let repair = row(&rows_now, BackgroundJob::PartRepair);
    assert_eq!(repair.state, FfiJobState::Done);
    assert_eq!(
        repair.last_run.as_ref().map(|run| run.handled),
        Some(4),
        "the last run rides on the row"
    );
    assert_eq!(
        row(&rows_now, BackgroundJob::TemperatureBackfill).state,
        FfiJobState::Failed
    );
}

#[test]
fn the_headline_counts_what_needs_the_athlete_what_runs_and_what_waits() {
    use super::FfiJobPlace;
    use crate::persistence::job_runs::{JobRun, RunOutcome, record_job_run};
    let engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, 2);
    record_job_run(
        &engine.db,
        &JobRun {
            job: BackgroundJob::TemperatureBackfill,
            finished_at: crate::WholeNumber(1_791_000_000_000),
            outcome: RunOutcome::Failed,
            handled: 0,
            added: 0,
            changed: 0,
            retired: 0,
            failed: 1,
            ended_because: None,
            left: None,
        },
        None,
    );
    let rebuilding = LiveJobs {
        cutover_running: true,
        ..LiveJobs::resting()
    };
    let data = jobs_list_data_under(&engine.db, &rebuilding).unwrap();
    let place = |job| row(&data.rows, job).place;
    assert_eq!(
        place(BackgroundJob::TemperatureBackfill),
        FfiJobPlace::NeedsYou
    );
    assert_eq!(place(BackgroundJob::Cutover), FfiJobPlace::Running);
    assert_eq!(place(BackgroundJob::Detection), FfiJobPlace::Waiting);
    assert_eq!(place(BackgroundJob::GpxExport), FfiJobPlace::Resting);
    let of = |wanted| data.rows.iter().filter(|row| row.place == wanted).count() as u32;
    assert_eq!(data.headline.needs_you, 1);
    assert_eq!(data.headline.running, 1);
    assert_eq!(data.headline.waiting, of(FfiJobPlace::Waiting));
    assert!(data.headline.waiting >= 1);
}

#[test]
fn recent_runs_are_the_newest_three_that_added_changed_or_removed_something() {
    use crate::persistence::job_runs::{JobRun, RunOutcome, record_job_run};
    let engine = PersistentEngine::in_memory().unwrap();
    let run = |job, at: i64, added| JobRun {
        job,
        finished_at: crate::WholeNumber(at),
        outcome: RunOutcome::Complete,
        handled: 5,
        added,
        changed: 0,
        retired: 0,
        failed: 0,
        ended_because: None,
        left: None,
    };
    for (job, at, added) in [
        (BackgroundJob::Sync, 1_791_000_001_000, 1),
        (BackgroundJob::Detection, 1_791_000_002_000, 0),
        (BackgroundJob::PartRepair, 1_791_000_003_000, 2),
        (BackgroundJob::RouteGrouping, 1_791_000_004_000, 3),
        (BackgroundJob::Backup, 1_791_000_005_000, 4),
    ] {
        record_job_run(&engine.db, &run(job, at, added), None);
    }
    let data = jobs_list_data_under(&engine.db, &LiveJobs::resting()).unwrap();
    let jobs: Vec<BackgroundJob> = data.recent.iter().map(|entry| entry.job).collect();
    assert_eq!(
        jobs,
        [
            BackgroundJob::Backup,
            BackgroundJob::RouteGrouping,
            BackgroundJob::PartRepair
        ]
    );
}

#[test]
fn only_a_failed_run_or_a_refused_garmin_key_needs_the_athlete() {
    use crate::persistence::job_runs::{JobRun, RunOutcome, record_job_run};
    let engine = PersistentEngine::in_memory().unwrap();
    let run = |job, outcome| JobRun {
        job,
        finished_at: crate::WholeNumber(1_791_000_000_000),
        outcome,
        handled: 0,
        added: 0,
        changed: 0,
        retired: 0,
        failed: 0,
        ended_because: Some(crate::persistence::job_runs::FfiRunEnd::Stopped),
        left: None,
    };
    record_job_run(
        &engine.db,
        &run(BackgroundJob::GpxExport, RunOutcome::Stopped),
        None,
    );
    record_job_run(
        &engine.db,
        &run(BackgroundJob::TemperatureBackfill, RunOutcome::Failed),
        None,
    );
    let rows_now = rows(&engine, &LiveJobs::resting());
    assert_eq!(row(&rows_now, BackgroundJob::GpxExport).needs, None);
    assert_eq!(
        row(&rows_now, BackgroundJob::TemperatureBackfill).needs,
        Some(FfiJobNeeds::Failed)
    );
    assert_eq!(row(&rows_now, BackgroundJob::PartRepair).needs, None);
}

/// Scenario: the phone wrote the record archive, so the run finished, and then
/// a destination did not take its copy.
///
/// Expected behaviour: a permanent failure reads failed and names the
/// destination at once; a failure that passes on its own reads waiting for
/// its first three days and failed after, as the backup page tells it.
mod backup_destinations {
    use super::{BackgroundJob, FfiJobNeeds, FfiJobState, LiveJobs, row, rows};
    use crate::persistence::PersistentEngine;
    use crate::persistence::job_runs::{JobRun, RunOutcome, record_job_run};

    const NOW: i64 = 1_791_000_000_000;
    const DAY: i64 = 24 * 60 * 60 * 1000;

    /// A library whose last backup wrote its archive and finished.
    fn finished_archive() -> PersistentEngine {
        let engine = PersistentEngine::in_memory().unwrap();
        record_job_run(
            &engine.db,
            &JobRun {
                job: BackgroundJob::Backup,
                finished_at: crate::WholeNumber(NOW - DAY),
                outcome: RunOutcome::Complete,
                handled: 1,
                added: 0,
                changed: 1,
                retired: 0,
                failed: 0,
                ended_because: None,
                left: Some(0),
            },
            None,
        );
        engine
    }

    /// The failures row as the app has always written it.
    fn store_failures(engine: &PersistentEngine, json: &str) {
        crate::persistence::settings::set_settings_on(
            &engine.db,
            &[("__last_backup_failure".to_string(), json.to_string())],
        )
        .unwrap();
    }

    fn live() -> LiveJobs {
        LiveJobs {
            now_ms: NOW,
            ..LiveJobs::resting()
        }
    }

    #[test]
    fn a_permanent_failure_at_one_destination_reads_failed_and_names_it() {
        let engine = finished_archive();
        store_failures(
            &engine,
            &format!(r#"{{"webdav":{{"kind":"auth","status":401,"at":{NOW},"since":{NOW}}}}}"#),
        );
        let rows = rows(&engine, &live());
        let backup = row(&rows, BackgroundJob::Backup);
        assert_eq!(backup.state, FfiJobState::Failed);
        assert_eq!(backup.needs, Some(FfiJobNeeds::Failed));
        assert_eq!(backup.failed_destinations, vec!["webdav".to_string()]);
    }

    #[test]
    fn a_passing_failure_under_three_days_old_reads_waiting() {
        let engine = finished_archive();
        let since = NOW - 2 * DAY;
        store_failures(
            &engine,
            &format!(
                r#"{{"webdav":{{"kind":"transport","status":null,"at":{NOW},"since":{since}}}}}"#
            ),
        );
        let rows = rows(&engine, &live());
        let backup = row(&rows, BackgroundJob::Backup);
        assert_eq!(backup.state, FfiJobState::Waiting);
        assert_eq!(backup.needs, None, "one night offline is never red");
        assert_eq!(backup.owed, 1, "one copy is still to send");
        assert!(backup.failed_destinations.is_empty());
    }

    #[test]
    fn a_passing_failure_three_days_old_reads_failed() {
        let engine = finished_archive();
        let since = NOW - 3 * DAY;
        store_failures(
            &engine,
            &format!(
                r#"{{"googleDrive":{{"kind":"server","status":503,"at":{NOW},"since":{since}}}}}"#
            ),
        );
        let backup = row(&rows(&engine, &live()), BackgroundJob::Backup).clone();
        assert_eq!(backup.state, FfiJobState::Failed);
        assert_eq!(backup.failed_destinations, vec!["googleDrive".to_string()]);
    }

    #[test]
    fn a_copy_owed_with_no_failure_reads_waiting_and_offline_waits_on_the_network() {
        let engine = finished_archive();
        crate::persistence::settings::set_settings_on(
            &engine.db,
            &[(
                "__backup_owed_carriers".to_string(),
                r#"["folder"]"#.to_string(),
            )],
        )
        .unwrap();
        let backup = row(&rows(&engine, &live()), BackgroundJob::Backup).clone();
        assert_eq!(backup.state, FfiJobState::Waiting);
        assert_eq!(backup.owed, 1);
        assert_eq!(backup.waits_on, super::FfiJobWait::NextTrigger);
        let offline = LiveJobs {
            offline: true,
            ..live()
        };
        let backup = row(&rows(&engine, &offline), BackgroundJob::Backup).clone();
        assert_eq!(backup.waits_on, super::FfiJobWait::Network);
    }

    #[test]
    fn an_objects_failure_names_its_destination_once() {
        let engine = finished_archive();
        store_failures(
            &engine,
            &format!(
                r#"{{"webdav":{{"kind":"quota","status":507,"at":{NOW}}},"webdav:objects":{{"kind":"packs_held","status":null,"at":{NOW}}}}}"#
            ),
        );
        let backup = row(&rows(&engine, &live()), BackgroundJob::Backup).clone();
        assert_eq!(backup.state, FfiJobState::Failed);
        assert_eq!(backup.failed_destinations, vec!["webdav".to_string()]);
    }

    #[test]
    fn the_page_lists_a_sent_and_an_owed_destination_in_id_order() {
        use crate::persistence::screens::job_detail_data_under;
        let engine = finished_archive();
        let since = NOW - 2 * DAY;
        crate::persistence::settings::set_settings_on(
            &engine.db,
            &[
                (
                    "__last_backup_by_destination".to_string(),
                    format!(r#"{{"icloud":{{"at":{}}}}}"#, NOW - 1000),
                ),
                (
                    "__backup_owed_carriers".to_string(),
                    r#"["webdav"]"#.to_string(),
                ),
            ],
        )
        .unwrap();
        store_failures(
            &engine,
            &format!(
                r#"{{"webdav":{{"kind":"transport","status":null,"at":{NOW},"since":{since}}}}}"#
            ),
        );
        let detail = job_detail_data_under(&engine.db, BackgroundJob::Backup, &live()).unwrap();
        let ids: Vec<&str> = detail.backup_destinations.iter().map(|d| d.id.as_str()).collect();
        assert_eq!(ids, ["icloud", "webdav"]);
        let icloud = &detail.backup_destinations[0];
        assert_eq!(icloud.sent_at_ms.map(|w| w.0), Some(NOW - 1000));
        assert!(!icloud.owed);
        assert!(icloud.failure.is_none());
        let webdav = &detail.backup_destinations[1];
        assert!(webdav.owed);
        assert_eq!(webdav.owed_since_ms.map(|w| w.0), Some(since));
        let failure = webdav.failure.as_ref().unwrap();
        assert_eq!(
            failure.kind,
            crate::persistence::backup_destinations::FfiBackupFailureKind::Transport
        );
        assert!(!failure.told, "a night or two offline is not told");
        let other = job_detail_data_under(&engine.db, BackgroundJob::Detection, &live()).unwrap();
        assert!(other.backup_destinations.is_empty());
    }

    #[test]
    fn nothing_on_record_reads_the_finished_run() {
        let engine = finished_archive();
        let backup = row(&rows(&engine, &live()), BackgroundJob::Backup).clone();
        assert_eq!(backup.state, FfiJobState::Done);
        assert!(backup.failed_destinations.is_empty());
    }
}

static STATEMENTS: Mutex<usize> = Mutex::new(0);

fn count(_sql: &str) {
    *STATEMENTS.lock_recover() += 1;
}

fn statements_for(activities: u32) -> usize {
    let mut engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, activities);
    *STATEMENTS.lock_recover() = 0;
    crate::test_trace::trace_statements!(engine.db, count);
    let data = jobs_list_data_under(&engine.db, &LiveJobs::resting()).unwrap();
    crate::test_trace::untrace(&mut engine.db);
    assert_eq!(
        row(&data.rows, BackgroundJob::Detection).owed,
        activities,
        "the read counted the library it was given"
    );
    *STATEMENTS.lock_recover()
}

#[test]
fn the_read_runs_the_same_statements_whatever_the_library_size() {
    let small = statements_for(10);
    let large = statements_for(1_000);
    assert!(small > 0, "the trace saw the read");
    assert_eq!(small, large, "no statement runs per activity");
}

mod controls {
    //! Scenario: the athlete's controls on a job are served on its row, and one
    //! command refuses what the row does not offer.
    //!
    //! Expected behaviour: a job offers the controls that fit its state, a job
    //! that must not stop offers no pause or cancel and refuses both, a download
    //! held by the request budget refuses run now with the hold's time, and the
    //! faster catch-up is offered only while the slower pace holds.

    use super::super::controls::check_command;
    use super::super::{
        Counted, FfiControlReason, FfiJobControl, FfiJobRow, FfiJobState, FfiJobWait, LiveJobs,
        OwedWork, PassNow, job_rows,
    };
    use super::hold;
    use crate::ffi::{FfiElevationBackfillPhase, FfiStreamBackfillPhase};
    use crate::net::resume::HoldCause;
    use crate::persistence::job_runs::{BackgroundJob, JobRun, RunOutcome};

    const UNTIL: i64 = 1_791_000_000_000;

    fn rows_of(live: &LiveJobs, owed: &OwedWork, runs: &[JobRun]) -> Vec<FfiJobRow> {
        job_rows(live, owed, runs)
    }

    fn row_of(rows: &[FfiJobRow], job: BackgroundJob) -> &FfiJobRow {
        rows.iter().find(|row| row.job == job).unwrap()
    }

    fn offered(rows: &[FfiJobRow], job: BackgroundJob) -> Vec<FfiJobControl> {
        row_of(rows, job)
            .controls
            .iter()
            .map(|state| state.control)
            .collect()
    }

    fn owing(set: impl FnOnce(&mut OwedWork)) -> OwedWork {
        let mut owed = OwedWork::none();
        set(&mut owed);
        owed
    }

    #[test]
    fn a_running_elevation_download_offers_pause_and_a_paused_one_offers_resume() {
        let owed = owing(|o| o.elevation = 5);
        let running = LiveJobs {
            elevation: PassNow {
                phase: FfiElevationBackfillPhase::Fetching,
                done: 1,
                total: 5,
                resumes_at_ms: None,
            },
            ..LiveJobs::resting()
        };
        let rows = rows_of(&running, &owed, &[]);
        let controls = offered(&rows, BackgroundJob::ElevationBackfill);
        assert!(controls.contains(&FfiJobControl::Pause));
        assert!(!controls.contains(&FfiJobControl::Resume));
        assert!(!controls.contains(&FfiJobControl::RunNow));
        assert_eq!(
            check_command(
                &rows,
                BackgroundJob::ElevationBackfill,
                FfiJobControl::Pause
            ),
            Ok(())
        );

        let paused = LiveJobs {
            elevation_paused: true,
            ..LiveJobs::resting()
        };
        let rows = rows_of(&paused, &owed, &[]);
        let row = row_of(&rows, BackgroundJob::ElevationBackfill);
        assert_eq!(row.state, FfiJobState::Paused);
        assert_eq!(row.waits_on, FfiJobWait::Athlete);
        let controls = offered(&rows, BackgroundJob::ElevationBackfill);
        assert!(controls.contains(&FfiJobControl::Resume));
        assert!(!controls.contains(&FfiJobControl::Pause));
        assert_eq!(
            check_command(
                &rows,
                BackgroundJob::ElevationBackfill,
                FfiJobControl::Pause
            ),
            Err(FfiControlReason::NotOffered)
        );
    }

    #[test]
    fn the_original_files_download_offers_pause_and_reads_paused_once_paused() {
        let owed = owing(|o| o.originals = 3);
        let rows = rows_of(&LiveJobs::resting(), &owed, &[]);
        assert!(offered(&rows, BackgroundJob::OriginalFiles).contains(&FfiJobControl::Pause));

        let paused = owing(|o| {
            o.originals = 3;
            o.originals_paused = true;
        });
        let rows = rows_of(&LiveJobs::resting(), &paused, &[]);
        let row = row_of(&rows, BackgroundJob::OriginalFiles);
        assert_eq!(row.state, FfiJobState::Paused);
        assert_eq!(row.waits_on, FfiJobWait::Athlete);
        let controls = offered(&rows, BackgroundJob::OriginalFiles);
        assert!(controls.contains(&FfiJobControl::Resume));
        assert!(!controls.contains(&FfiJobControl::Pause));
    }

    #[test]
    fn the_original_files_download_waits_for_the_reset_once_its_own_tenth_is_spent() {
        use crate::net::resume::{DownloadsHold, HoldCause};
        use crate::persistence::PersistentEngine;
        use crate::persistence::screens::job_detail_data_under;
        let reset = chrono::Utc::now() + chrono::Duration::hours(6);
        let reset_ms = crate::WholeNumber(reset.timestamp_millis());
        let spent = || LiveJobs {
            originals_hold: Some(DownloadsHold {
                until: reset,
                cause: HoldCause::Budget,
            }),
            ..LiveJobs::resting()
        };
        let owed = owing(|o| o.originals = 40);
        let rows = rows_of(&spent(), &owed, &[]);
        let row = row_of(&rows, BackgroundJob::OriginalFiles);
        assert_eq!(row.state, FfiJobState::Waiting);
        assert_eq!(row.waits_on, FfiJobWait::DailyShare);
        assert_eq!(row.until_ms, Some(reset_ms));
        assert_eq!(
            check_command(&rows, BackgroundJob::OriginalFiles, FfiJobControl::RunNow),
            Err(FfiControlReason::HeldUntil { until_ms: reset_ms })
        );

        let engine = PersistentEngine::in_memory().unwrap();
        let detail =
            job_detail_data_under(&engine.db, BackgroundJob::OriginalFiles, &spent()).unwrap();
        assert_eq!(detail.limits.hold_until_ms, Some(reset_ms));
        assert_eq!(detail.limits.hold_cause, Some(crate::FfiHoldCause::Budget));
    }

    #[test]
    fn run_now_on_the_original_files_names_the_hold_only_when_one_holds_them() {
        use super::super::FfiJobCommandOutcome::{Done, Refused};
        use super::super::controls::originals_run_now_outcome;
        use crate::net::resume::{DownloadsHold, HoldCause};
        let reset = chrono::Utc::now() + chrono::Duration::hours(6);
        let held = DownloadsHold {
            until: reset,
            cause: HoldCause::Budget,
        };
        let reset_ms = crate::WholeNumber(reset.timestamp_millis());
        assert_eq!(originals_run_now_outcome(true, None), Done);
        assert_eq!(originals_run_now_outcome(true, Some(held)), Done);
        assert_eq!(
            originals_run_now_outcome(false, Some(held)),
            Refused {
                reason: FfiControlReason::HeldUntil { until_ms: reset_ms }
            }
        );
        assert_eq!(
            originals_run_now_outcome(false, None),
            Refused {
                reason: FfiControlReason::NotOffered
            }
        );
    }

    #[test]
    fn cancelling_a_running_rebuild_leaves_it_owed_and_waiting_for_the_next_launch() {
        let owed = owing(|o| o.cutover = true);
        let running = LiveJobs {
            cutover_running: true,
            ..LiveJobs::resting()
        };
        let rows = rows_of(&running, &owed, &[]);
        assert_eq!(
            check_command(&rows, BackgroundJob::Cutover, FfiJobControl::CancelRun),
            Ok(())
        );

        let stopped = JobRun {
            job: BackgroundJob::Cutover,
            finished_at: crate::WholeNumber(UNTIL),
            outcome: RunOutcome::Stopped,
            handled: 0,
            added: 0,
            changed: 0,
            retired: 0,
            failed: 0,
            ended_because: None,
            left: None,
        };
        let rows = rows_of(&LiveJobs::resting(), &owed, &[stopped]);
        let row = row_of(&rows, BackgroundJob::Cutover);
        assert_eq!(row.state, FfiJobState::Waiting);
        assert_eq!(row.waits_on, FfiJobWait::NextLaunch);
        assert_eq!(row.owed, 1);
        assert!(!offered(&rows, BackgroundJob::Cutover).contains(&FfiJobControl::CancelRun));
    }

    #[test]
    fn the_pass_recount_and_the_library_check_offer_no_stop_and_refuse_it() {
        let rows = rows_of(&LiveJobs::resting(), &OwedWork::none(), &[]);
        for job in [BackgroundJob::PassRecount, BackgroundJob::LibraryCheck] {
            assert!(row_of(&rows, job).not_stoppable, "{}", job.token());
            let controls = offered(&rows, job);
            assert!(!controls.contains(&FfiJobControl::Pause));
            assert!(!controls.contains(&FfiJobControl::CancelRun));
            for control in [FfiJobControl::Pause, FfiJobControl::CancelRun] {
                assert_eq!(
                    check_command(&rows, job, control),
                    Err(FfiControlReason::NotStoppable),
                    "{} {control:?}",
                    job.token()
                );
            }
        }
        let recount = LiveJobs {
            pass_recount: true,
            ..LiveJobs::resting()
        };
        let rows = rows_of(&recount, &OwedWork::none(), &[]);
        assert_eq!(
            check_command(&rows, BackgroundJob::PassRecount, FfiJobControl::CancelRun),
            Err(FfiControlReason::NotStoppable)
        );
    }

    #[test]
    fn run_now_on_a_download_held_by_the_request_budget_is_refused_with_the_hold() {
        let owed = owing(|o| o.series = 4);
        let live = LiveJobs {
            hold: Some(hold(HoldCause::Budget, UNTIL)),
            ..LiveJobs::resting()
        };
        let rows = rows_of(&live, &owed, &[]);
        assert_eq!(
            check_command(&rows, BackgroundJob::StreamBackfill, FfiJobControl::RunNow),
            Err(FfiControlReason::HeldUntil {
                until_ms: crate::WholeNumber(UNTIL)
            })
        );
        let run_now = row_of(&rows, BackgroundJob::StreamBackfill)
            .controls
            .iter()
            .find(|state| state.control == FfiJobControl::RunNow)
            .expect("run now is listed, disabled");
        assert!(!run_now.enabled);
    }

    #[test]
    fn run_now_on_the_library_check_is_offered_with_no_check_due_and_reads_running_from_its_slot() {
        let rows = rows_of(&LiveJobs::resting(), &OwedWork::none(), &[]);
        assert_eq!(
            check_command(&rows, BackgroundJob::LibraryCheck, FfiJobControl::RunNow),
            Ok(())
        );
        let live = LiveJobs {
            library_check: true,
            ..LiveJobs::resting()
        };
        let rows = rows_of(&live, &OwedWork::none(), &[]);
        assert_eq!(
            row_of(&rows, BackgroundJob::LibraryCheck).state,
            FfiJobState::Running
        );
        assert_eq!(
            check_command(&rows, BackgroundJob::LibraryCheck, FfiJobControl::RunNow),
            Err(FfiControlReason::AlreadyRunning)
        );
    }

    #[test]
    fn run_now_with_nothing_owed_or_offline_is_refused_for_that_reason() {
        let rows = rows_of(&LiveJobs::resting(), &OwedWork::none(), &[]);
        assert_eq!(
            check_command(
                &rows,
                BackgroundJob::ElevationBackfill,
                FfiJobControl::RunNow
            ),
            Err(FfiControlReason::NothingOwed)
        );
        let owed = owing(|o| o.series = 2);
        let offline = LiveJobs {
            offline: true,
            ..LiveJobs::resting()
        };
        let rows = rows_of(&offline, &owed, &[]);
        assert_eq!(
            check_command(&rows, BackgroundJob::StreamBackfill, FfiJobControl::RunNow),
            Err(FfiControlReason::Offline)
        );
    }

    #[test]
    fn run_now_on_a_job_in_flight_is_refused_as_already_running() {
        let live = LiveJobs {
            stream: PassNow {
                phase: FfiStreamBackfillPhase::Fetching,
                done: 0,
                total: 4,
                resumes_at_ms: None,
            },
            ..LiveJobs::resting()
        };
        let rows = rows_of(&live, &owing(|o| o.series = 4), &[]);
        assert_eq!(
            check_command(&rows, BackgroundJob::StreamBackfill, FfiJobControl::RunNow),
            Err(FfiControlReason::AlreadyRunning)
        );
    }

    fn run_now_reason(live: &LiveJobs, owed: &OwedWork, job: BackgroundJob) -> FfiControlReason {
        let rows = rows_of(live, owed, &[]);
        let state = row_of(&rows, job)
            .controls
            .iter()
            .find(|state| state.control == FfiJobControl::RunNow)
            .expect("run now is listed");
        assert!(!state.enabled, "{job:?} must list run now disabled");
        let reason = state.reason.expect("a disabled control names its reason");
        assert_eq!(
            check_command(&rows, job, FfiJobControl::RunNow),
            Err(reason)
        );
        reason
    }

    #[test]
    fn run_now_foresees_a_rebuild_owed_route_matching_off_and_a_spent_originals_share() {
        let rebuilding = owing(|o| {
            o.detection = 3;
            o.cutover = true;
        });
        assert_eq!(
            run_now_reason(&LiveJobs::resting(), &rebuilding, BackgroundJob::Detection),
            FfiControlReason::WaitsBehind
        );

        let off = LiveJobs {
            route_matching_off: true,
            ..LiveJobs::resting()
        };
        assert_eq!(
            run_now_reason(&off, &owing(|o| o.detection = 3), BackgroundJob::Detection),
            FfiControlReason::RouteMatchingOff
        );
        assert_eq!(
            run_now_reason(
                &off,
                &owing(|o| o.elevation = 3),
                BackgroundJob::ElevationBackfill
            ),
            FfiControlReason::RouteMatchingOff
        );

        let deferred = owing(|o| {
            o.series = 900;
            o.elevation = 4;
        });
        assert_eq!(
            run_now_reason(
                &LiveJobs::resting(),
                &deferred,
                BackgroundJob::StreamBackfill
            ),
            FfiControlReason::WaitsBehind
        );

        let spent = LiveJobs {
            originals_hold: Some(hold(HoldCause::Budget, UNTIL)),
            ..LiveJobs::resting()
        };
        assert_eq!(
            run_now_reason(
                &spent,
                &owing(|o| o.originals = 2),
                BackgroundJob::OriginalFiles
            ),
            FfiControlReason::HeldUntil {
                until_ms: crate::WholeNumber(UNTIL)
            }
        );
    }

    #[test]
    fn a_start_the_engine_refused_is_never_reported_as_done() {
        use super::super::FfiJobCommandOutcome::{Done, Refused};
        use super::super::controls::outcome_of;
        use crate::persistence::start::{FfiStartOutcome as Start, FfiStartResult};
        let reason = FfiControlReason::SignedOut;
        let of = |outcome: Start| outcome_of(outcome.into(), reason);
        assert_eq!(of(Start::Started), Done);
        assert_eq!(
            of(Start::Busy),
            Refused {
                reason: FfiControlReason::AlreadyRunning
            }
        );
        assert_eq!(of(Start::NotConfigured), Refused { reason });
        assert_eq!(
            of(Start::NotOwed),
            Refused {
                reason: FfiControlReason::NothingOwed
            }
        );
        assert_eq!(
            of(Start::Offline),
            Refused {
                reason: FfiControlReason::Offline
            }
        );
        assert_eq!(
            of(Start::Held),
            Refused {
                reason: FfiControlReason::WaitsBehind
            }
        );
        for other in [Start::NotReady, Start::Failed] {
            assert_eq!(
                of(other),
                Refused {
                    reason: FfiControlReason::NotOffered
                }
            );
        }
        assert_eq!(
            outcome_of(FfiStartResult::backing_off(UNTIL), reason),
            Refused {
                reason: FfiControlReason::HeldUntil {
                    until_ms: crate::WholeNumber(UNTIL)
                }
            }
        );
    }

    #[test]
    fn catching_up_faster_is_offered_only_while_the_slower_pace_holds() {
        let owed = owing(|o| {
            o.series = 4;
            o.elevation = 4;
        });
        let slower = LiveJobs {
            catch_up_offered: true,
            ..LiveJobs::resting()
        };
        let rows = rows_of(&slower, &owed, &[]);
        for job in [
            BackgroundJob::ElevationBackfill,
            BackgroundJob::StreamBackfill,
        ] {
            assert!(offered(&rows, job).contains(&FfiJobControl::CatchUpFaster));
            assert_eq!(
                check_command(&rows, job, FfiJobControl::CatchUpFaster),
                Ok(())
            );
        }

        let rows = rows_of(&LiveJobs::resting(), &owed, &[]);
        for job in [
            BackgroundJob::ElevationBackfill,
            BackgroundJob::StreamBackfill,
        ] {
            assert!(!offered(&rows, job).contains(&FfiJobControl::CatchUpFaster));
            assert_eq!(
                check_command(&rows, job, FfiJobControl::CatchUpFaster),
                Err(FfiControlReason::NotOffered)
            );
        }
    }

    #[test]
    fn download_more_today_is_offered_with_files_owed_and_refused_with_the_reset_when_no_room() {
        use crate::net::governor::OriginalsDay;
        let reset = chrono::DateTime::from_timestamp(1_800_000_000, 0).unwrap();
        let owed = owing(|o| o.originals = 200);
        let with = |left_of_share, room| LiveJobs {
            originals_day: Some(OriginalsDay {
                left_of_share,
                room,
                asked: false,
                next_reset: reset,
            }),
            ..LiveJobs::resting()
        };
        let rows = rows_of(&with(0, 340), &owed, &[]);
        assert_eq!(
            check_command(
                &rows,
                BackgroundJob::OriginalFiles,
                FfiJobControl::DownloadMoreToday
            ),
            Ok(())
        );
        let row = rows
            .iter()
            .find(|r| r.job == BackgroundJob::OriginalFiles)
            .unwrap();
        let state = row
            .controls
            .iter()
            .find(|c| c.control == FfiJobControl::DownloadMoreToday)
            .unwrap();
        assert_eq!(state.count, Some(200));

        let rows = rows_of(&with(0, 0), &owed, &[]);
        assert_eq!(
            check_command(
                &rows,
                BackgroundJob::OriginalFiles,
                FfiJobControl::DownloadMoreToday
            ),
            Err(FfiControlReason::HeldUntil {
                until_ms: crate::WholeNumber(reset.timestamp_millis())
            })
        );

        let rows = rows_of(&with(300, 340), &owed, &[]);
        assert_eq!(
            check_command(
                &rows,
                BackgroundJob::OriginalFiles,
                FfiJobControl::DownloadMoreToday
            ),
            Err(FfiControlReason::NotOffered)
        );
    }

    #[test]
    fn the_backup_offers_cancel_only_while_it_runs_and_never_run_now() {
        let rows = rows_of(&LiveJobs::resting(), &OwedWork::none(), &[]);
        assert!(offered(&rows, BackgroundJob::Backup).is_empty());
        let running = LiveJobs {
            backup: true,
            ..LiveJobs::resting()
        };
        let rows = rows_of(&running, &OwedWork::none(), &[]);
        assert_eq!(
            offered(&rows, BackgroundJob::Backup),
            vec![FfiJobControl::CancelRun]
        );
    }

    /// A job's own running flag held, and the counts that go with it.
    fn running_alone(job: BackgroundJob) -> LiveJobs {
        let live = LiveJobs::resting();
        let counted = Counted { done: 1, total: 4 };
        match job {
            BackgroundJob::Sync => LiveJobs {
                sync: Some(counted),
                ..live
            },
            BackgroundJob::Detection => LiveJobs {
                detection: Some(counted),
                ..live
            },
            BackgroundJob::Cutover => LiveJobs {
                cutover_running: true,
                ..live
            },
            BackgroundJob::PassRecount => LiveJobs {
                pass_recount: true,
                ..live
            },
            BackgroundJob::PartRepair => LiveJobs {
                part_repair: true,
                ..live
            },
            BackgroundJob::TemperatureBackfill => LiveJobs {
                temperature: true,
                ..live
            },
            BackgroundJob::KeptFileRestore => LiveJobs {
                kept_file_restore: true,
                ..live
            },
            BackgroundJob::HealthRead => LiveJobs {
                health_read: Some(counted),
                ..live
            },
            BackgroundJob::GarminSwap => LiveJobs {
                swap: Some(crate::net::garmin_auto_swap::SwapNow {
                    on: true,
                    running: true,
                    stopped: false,
                }),
                ..live
            },
            BackgroundJob::PlanExchange => LiveJobs {
                plan_exchange: true,
                ..live
            },
            BackgroundJob::PartRederive => LiveJobs {
                rederive: Some(4),
                ..live
            },
            BackgroundJob::OriginalFiles => LiveJobs {
                originals: true,
                ..live
            },
            BackgroundJob::CollectionImport => LiveJobs {
                import: None,
                ..live
            },
            BackgroundJob::Backup => LiveJobs {
                backup: true,
                ..live
            },
            BackgroundJob::TrackDownload => LiveJobs {
                track_download: Some(counted),
                ..live
            },
            BackgroundJob::ActivityRefetch => LiveJobs {
                refetch: Some(counted),
                ..live
            },
            BackgroundJob::RecordingUpload => LiveJobs {
                upload_draining: true,
                ..live
            },
            BackgroundJob::HeatmapTiles => LiveJobs {
                heatmap_tiles: true,
                ..live
            },
            BackgroundJob::NewGround => LiveJobs {
                new_ground: true,
                ..live
            },
            BackgroundJob::OfflineMap => LiveJobs {
                offline_map: true,
                ..live
            },
            BackgroundJob::RouteGrouping => LiveJobs {
                route_grouping: true,
                ..live
            },
            BackgroundJob::GpxExport => LiveJobs {
                gpx_export: Some(counted),
                ..live
            },
            _ => live,
        }
    }

    #[test]
    fn a_running_job_offers_pause_or_cancel_or_carries_the_reason_it_cannot_be_stopped() {
        // These need more than a flag to read running, or are read by their
        // own tests: the downloads, the import, the Garmin pull, the library
        // check, which never runs on a row, and the figures and library copy.
        let own = [
            BackgroundJob::ElevationBackfill,
            BackgroundJob::StreamBackfill,
            BackgroundJob::CollectionImport,
            BackgroundJob::GarminPull,
            BackgroundJob::LibraryCheck,
            BackgroundJob::ActivityFigures,
            BackgroundJob::LibraryCopy,
        ];
        for job in BackgroundJob::ALL
            .into_iter()
            .filter(|job| !own.contains(job))
        {
            let rows = rows_of(&running_alone(job), &OwedWork::none(), &[]);
            let row = row_of(&rows, job);
            assert_eq!(row.state, FfiJobState::Running, "{}", job.token());
            let stops = offered(&rows, job)
                .iter()
                .any(|control| matches!(control, FfiJobControl::Pause | FfiJobControl::CancelRun));
            assert!(
                stops || row.not_stoppable,
                "{} offers no stop and gives no reason",
                job.token()
            );
            assert!(!(stops && row.not_stoppable), "{}", job.token());
        }
    }

    #[test]
    fn the_stored_data_update_offers_pause_and_resume_and_never_run_now_or_catch_up() {
        let owed = owing(|o| o.rederive = 3);
        let resting = rows_of(&LiveJobs::resting(), &owed, &[]);
        let controls = offered(&resting, BackgroundJob::PartRederive);
        assert_eq!(controls, vec![FfiJobControl::Pause]);
        assert_eq!(
            check_command(&resting, BackgroundJob::PartRederive, FfiJobControl::RunNow),
            Err(FfiControlReason::NotOffered)
        );

        let budget = LiveJobs {
            hold: Some(hold(HoldCause::Budget, UNTIL)),
            ..LiveJobs::resting()
        };
        let held = rows_of(&budget, &owed, &[]);
        let row = row_of(&held, BackgroundJob::PartRederive);
        assert_ne!(row.waits_on, FfiJobWait::DailyShare);
        assert_eq!(row.until_ms, None);

        let running = LiveJobs {
            rederive: Some(5),
            ..LiveJobs::resting()
        };
        let rows = rows_of(&running, &owed, &[]);
        assert_eq!(
            offered(&rows, BackgroundJob::PartRederive),
            vec![FfiJobControl::Pause]
        );

        let paused = LiveJobs {
            rederive_paused: true,
            ..LiveJobs::resting()
        };
        let rows = rows_of(&paused, &owed, &[]);
        let row = row_of(&rows, BackgroundJob::PartRederive);
        assert_eq!(row.state, FfiJobState::Paused);
        assert_eq!(row.waits_on, FfiJobWait::Athlete);
        assert_eq!(
            offered(&rows, BackgroundJob::PartRederive),
            vec![FfiJobControl::Resume]
        );
    }

    fn garmin_live(
        phase: crate::FfiGarminPullPhase,
        halt: Option<crate::FfiGarminHalt>,
    ) -> LiveJobs {
        LiveJobs {
            garmin: Some(crate::FfiGarminPull {
                phase,
                resume_at: None,
                halt,
                stored: 0,
                reached_month: None,
                backfill_done: false,
                given_up: 0,
            }),
            ..LiveJobs::resting()
        }
    }

    #[test]
    fn a_running_garmin_pull_offers_pause_and_cancel_run() {
        let live = garmin_live(crate::FfiGarminPullPhase::Running, None);
        let rows = rows_of(&live, &owing(|_| {}), &[]);
        let controls = offered(&rows, BackgroundJob::GarminPull);
        assert!(controls.contains(&FfiJobControl::Pause));
        assert!(controls.contains(&FfiJobControl::CancelRun));
    }

    #[test]
    fn a_paused_garmin_pull_reads_paused_and_offers_resume_alone() {
        let live = garmin_live(crate::FfiGarminPullPhase::Idle, None);
        let rows = rows_of(&live, &owing(|o| o.garmin_paused = true), &[]);
        assert_eq!(
            row_of(&rows, BackgroundJob::GarminPull).state,
            FfiJobState::Paused
        );
        assert_eq!(
            offered(&rows, BackgroundJob::GarminPull),
            vec![FfiJobControl::Resume]
        );
    }

    #[test]
    fn a_refused_garmin_key_offers_its_source_page_and_no_resume() {
        let live = garmin_live(
            crate::FfiGarminPullPhase::Stopped,
            Some(crate::FfiGarminHalt::KeyRejected),
        );
        let rows = rows_of(&live, &owing(|_| {}), &[]);
        assert_eq!(
            row_of(&rows, BackgroundJob::GarminPull).state,
            FfiJobState::Held
        );
        assert_eq!(
            offered(&rows, BackgroundJob::GarminPull),
            vec![FfiJobControl::OpenSource]
        );
    }

    #[test]
    fn a_garmin_pull_offers_retry_only_while_rides_are_given_up_and_no_pass_is_paused() {
        let garmin = |phase, given_up| LiveJobs {
            garmin: Some(crate::FfiGarminPull {
                phase,
                resume_at: None,
                halt: None,
                stored: 0,
                reached_month: None,
                backfill_done: false,
                given_up,
            }),
            ..LiveJobs::resting()
        };
        let owed = owing(|_| {});
        let none_given_up = rows_of(&garmin(crate::FfiGarminPullPhase::Idle, 0), &owed, &[]);
        assert!(
            !offered(&none_given_up, BackgroundJob::GarminPull)
                .contains(&FfiJobControl::RetryFailed)
        );
        let given_up = rows_of(&garmin(crate::FfiGarminPullPhase::Idle, 2), &owed, &[]);
        assert!(
            offered(&given_up, BackgroundJob::GarminPull).contains(&FfiJobControl::RetryFailed)
        );
        let paused = rows_of(&garmin(crate::FfiGarminPullPhase::Paused, 2), &owed, &[]);
        assert!(!offered(&paused, BackgroundJob::GarminPull).contains(&FfiJobControl::RetryFailed));
    }
}

mod detail {
    use super::*;
    use crate::net::governor::FfiDailyLimit;
    use crate::net::resume::HoldCause;
    use crate::persistence::job_now::JobMark;
    use crate::persistence::job_runs::{JobRun, RunOutcome, record_job_run};
    use crate::persistence::screens::job_detail_data_under;

    const NOW_MS: i64 = 1_791_000_000_000;

    fn streaming(done: u32, total: u32) -> LiveJobs {
        let mut live = LiveJobs::resting();
        live.now_ms = NOW_MS;
        live.stream.phase = crate::ffi::FfiStreamBackfillPhase::Fetching;
        live.stream.done = done;
        live.stream.total = total;
        live
    }

    fn store_activity(engine: &PersistentEngine, id: &str, name: &str, date: &str) {
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                     (activity_id, name, date, distance, moving_time, elapsed_time,
                      elevation_gain, sport_type)
                 VALUES (?1, ?2, strftime('%s', ?3), 0, 600, 600, 0, 'Ride')",
                rusqlite::params![id, name, date],
            )
            .unwrap();
    }

    #[test]
    fn a_download_in_flight_reads_its_rate_time_left_and_the_activity_in_hand() {
        let engine = PersistentEngine::in_memory().unwrap();
        store_activity(&engine, "a-17", "Lunch loop", "2026-11-02");
        let mut live = streaming(40, 200);
        live.marks.push(JobMark {
            job: BackgroundJob::StreamBackfill,
            started_ms: NOW_MS - 120_000,
            current: Some("a-17".to_string()),
        });
        let detail =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        let progress = detail.progress;
        assert_eq!(progress.percent, Some(20));
        assert_eq!(progress.rate_per_minute, Some(20.0));
        assert_eq!(progress.seconds_left, Some(480));
        assert_eq!(
            progress.started_at,
            Some(crate::WholeNumber(NOW_MS - 120_000))
        );
        let current = progress.current.expect("the activity in hand");
        assert_eq!(current.id, "a-17");
        assert_eq!(current.name.as_deref(), Some("Lunch loop"));
        assert_eq!(current.start_date.as_deref(), Some("2026-11-02"));
    }

    #[test]
    fn a_run_too_young_to_have_a_pace_states_no_rate_or_time_left() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut live = streaming(3, 200);
        live.marks.push(JobMark {
            job: BackgroundJob::StreamBackfill,
            started_ms: NOW_MS - 120_000,
            current: None,
        });
        let early = job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live)
            .unwrap()
            .progress;
        assert_eq!((early.rate_per_minute, early.seconds_left), (None, None));

        let mut live = streaming(40, 200);
        live.marks.push(JobMark {
            job: BackgroundJob::StreamBackfill,
            started_ms: NOW_MS - 10_000,
            current: None,
        });
        let brief = job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live)
            .unwrap()
            .progress;
        assert_eq!((brief.rate_per_minute, brief.seconds_left), (None, None));
    }

    #[test]
    fn a_download_owing_more_than_the_share_left_is_timed_by_the_share() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut live = streaming(100, 1_000);
        live.marks.push(JobMark {
            job: BackgroundJob::StreamBackfill,
            started_ms: NOW_MS - 600_000,
            current: None,
        });
        live.daily_limit = Some(FfiDailyLimit {
            used: 700,
            per_day: 800,
            resets_at_ms: (NOW_MS + 3_600_000) as f64,
        });
        let detail =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        // 900 owed against 100 left today: an hour to the reset, then two more
        // days (800 and 100) of which the second is the last.
        assert_eq!(detail.progress.seconds_left, Some(3_600 + 86_400));
        assert_eq!(detail.limits.share_left, Some(100));
    }

    #[test]
    fn a_download_held_by_the_budget_reads_the_share_and_no_pace() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut live = LiveJobs::resting();
        live.now_ms = NOW_MS;
        live.stream.phase = crate::ffi::FfiStreamBackfillPhase::Waiting;
        live.hold = Some(hold(HoldCause::Budget, NOW_MS + 5_400_000));
        live.daily_limit = Some(FfiDailyLimit {
            used: 800,
            per_day: 800,
            resets_at_ms: (NOW_MS + 5_400_000) as f64,
        });
        let detail =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        assert_eq!(detail.row.state, FfiJobState::Waiting);
        assert_eq!(detail.progress.rate_per_minute, None);
        assert_eq!(detail.progress.seconds_left, None);
        assert_eq!(detail.progress.current, None);
        assert_eq!(detail.limits.share_left, Some(0));
        assert_eq!(
            detail.limits.daily_share.map(|limit| limit.per_day),
            Some(800)
        );
        assert_eq!(detail.limits.hold_cause, Some(crate::FfiHoldCause::Budget));
        assert_eq!(
            detail.limits.hold_until_ms,
            Some(crate::WholeNumber(NOW_MS + 5_400_000))
        );
    }

    #[test]
    fn a_job_that_draws_no_share_reads_no_share_fields() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut live = LiveJobs::resting();
        live.daily_limit = Some(FfiDailyLimit {
            used: 10,
            per_day: 800,
            resets_at_ms: NOW_MS as f64,
        });
        live.hold = Some(hold(HoldCause::Budget, NOW_MS));
        let limits = job_detail_data_under(&engine.db, BackgroundJob::Detection, &live)
            .unwrap()
            .limits;
        assert_eq!(limits.daily_share, None);
        assert_eq!(limits.share_left, None);
        assert_eq!(limits.hold_cause, None);
        assert_eq!(limits.hold_until_ms, None);
    }

    #[test]
    fn a_job_waiting_on_another_names_it() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut live = LiveJobs::resting();
        live.cutover_running = true;
        owe_streams(&engine, 2);
        let limits = job_detail_data_under(&engine.db, BackgroundJob::Detection, &live)
            .unwrap()
            .limits;
        assert_eq!(limits.waits_behind, Some(BackgroundJob::Cutover));
    }

    #[test]
    fn a_job_lists_its_own_runs_newest_first_with_a_duration_only_when_it_started_known() {
        let engine = PersistentEngine::in_memory().unwrap();
        let run = |job, finished_at| JobRun {
            job,
            finished_at: crate::WholeNumber(finished_at),
            outcome: RunOutcome::Complete,
            handled: 3,
            added: 1,
            changed: 1,
            retired: 0,
            failed: 0,
            ended_because: None,
            left: None,
        };
        let repair = BackgroundJob::PartRepair;
        record_job_run(&engine.db, &run(repair, NOW_MS - 3_000_000), None);
        record_job_run(
            &engine.db,
            &run(repair, NOW_MS - 2_000_000),
            Some(NOW_MS - 2_090_000),
        );
        record_job_run(
            &engine.db,
            &run(repair, NOW_MS - 1_000_000),
            Some(NOW_MS - 1_030_000),
        );
        record_job_run(
            &engine.db,
            &run(BackgroundJob::TemperatureBackfill, NOW_MS),
            Some(NOW_MS - 5),
        );
        let runs = job_detail_data_under(&engine.db, repair, &LiveJobs::resting())
            .unwrap()
            .runs;
        let durations: Vec<Option<i64>> = runs
            .iter()
            .map(|run| run.duration_ms.map(|ms| ms.0))
            .collect();
        assert_eq!(durations, vec![Some(30_000), Some(90_000), None]);
        assert!(runs.iter().all(|run| run.run.job == repair));
        assert_eq!(runs[0].run.handled, 3);
    }

    #[test]
    fn the_read_runs_the_same_statements_whatever_the_library_size() {
        fn statements(activities: u32) -> usize {
            let mut engine = PersistentEngine::in_memory().unwrap();
            owe_streams(&engine, activities);
            let mut live = streaming(40, 200);
            live.marks.push(JobMark {
                job: BackgroundJob::StreamBackfill,
                started_ms: NOW_MS - 120_000,
                current: Some("owed-3".to_string()),
            });
            *STATEMENTS.lock_recover() = 0;
            crate::test_trace::trace_statements!(engine.db, count);
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
            crate::test_trace::untrace(&mut engine.db);
            *STATEMENTS.lock_recover()
        }
        let small = statements(10);
        assert!(small > 0, "the trace saw the read");
        assert_eq!(small, statements(1_000));
    }

    static SEEN_SQL: Mutex<Vec<String>> = Mutex::new(Vec::new());

    fn remember(sql: &str) {
        SEEN_SQL.lock_recover().push(sql.to_string());
    }

    #[test]
    fn a_running_stream_download_page_prices_nothing_and_scales_the_price_it_was_given() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        owe_streams(&engine, 10);
        let mut live = streaming(40, 200);
        live.stream_priced_bytes = 1_000_000;
        SEEN_SQL.lock_recover().clear();
        crate::test_trace::trace_statements!(engine.db, remember);
        let first =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        // A commit between two reads, as a running download makes.
        engine
            .db
            .execute(
                "INSERT INTO settings (key, value) VALUES ('tick', '1')
                 ON CONFLICT(key) DO UPDATE SET value = value || '1'",
                [],
            )
            .unwrap();
        let second =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        crate::test_trace::untrace(&mut engine.db);
        let seen = SEEN_SQL.lock_recover().clone();
        assert!(
            !seen.iter().any(|sql| sql.contains("stream_types")),
            "the page priced the queue: {seen:?}"
        );
        // 160 of 200 left, so four fifths of the price held at the start.
        assert_eq!(first.owed_bytes, Some(crate::WholeNumber(800_000)));
        assert_eq!(second.owed_bytes, first.owed_bytes);
    }

    #[test]
    fn a_stream_download_page_with_no_pass_running_prices_the_queue_on_open() {
        let engine = PersistentEngine::in_memory().unwrap();
        owe_streams(&engine, 10);
        let mut live = LiveJobs::resting();
        live.stream_priced_bytes = 1;
        let page = job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        assert!(
            page.owed_bytes.is_some_and(|bytes| bytes.0 > 1),
            "owed bytes: {:?}",
            page.owed_bytes
        );
    }

    #[test]
    fn the_stream_download_page_states_the_bytes_still_owed() {
        let engine = PersistentEngine::in_memory().unwrap();
        owe_streams(&engine, 10);
        let owed =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &streaming(0, 0))
                .unwrap()
                .owed_bytes;
        assert!(
            owed.is_some_and(|bytes| bytes.0 > 0),
            "owed bytes: {owed:?}"
        );

        let rested =
            job_detail_data_under(&engine.db, BackgroundJob::Detection, &LiveJobs::resting())
                .unwrap();
        assert_eq!(rested.owed_bytes, None);
    }

    #[test]
    fn the_garmin_pull_page_states_the_stored_count_the_month_and_the_given_up_rides() {
        let engine = PersistentEngine::in_memory().unwrap();
        let mut live = LiveJobs::resting();
        live.garmin = Some(crate::FfiGarminPull {
            phase: crate::FfiGarminPullPhase::Idle,
            resume_at: None,
            halt: None,
            stored: 812,
            reached_month: Some("2026-03".to_string()),
            backfill_done: false,
            given_up: 2,
        });
        let pull = job_detail_data_under(&engine.db, BackgroundJob::GarminPull, &live)
            .unwrap()
            .garmin_pull
            .expect("the Garmin pull's state on its own page");
        assert_eq!(pull.stored, 812);
        assert_eq!(pull.reached_month.as_deref(), Some("2026-03"));
        assert_eq!(pull.given_up, 2);

        let other =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        assert_eq!(other.garmin_pull, None);
    }

    #[test]
    fn a_jobs_page_names_the_service_it_gets_its_data_from() {
        use crate::persistence::job_registry::FfiJobSource::{Garmin, IntervalsIcu, ThisDevice};

        let engine = PersistentEngine::in_memory().unwrap();
        let live = LiveJobs::resting();
        let page = |job| job_detail_data_under(&engine.db, job, &live).unwrap();

        let sync = page(BackgroundJob::Sync);
        assert_eq!(sync.source, IntervalsIcu);
        assert!(sync.brings_weather);

        let temperature = page(BackgroundJob::TemperatureBackfill);
        assert_eq!(temperature.source, ThisDevice);
        assert!(!temperature.brings_weather);

        let garmin = page(BackgroundJob::GarminPull);
        assert_eq!(garmin.source, Garmin);
        assert!(!garmin.brings_weather);

        for job in BackgroundJob::ALL {
            let detail = page(job);
            assert_eq!(detail.source, crate::persistence::job_registry::source_of(job));
            assert!(
                !detail.brings_weather || detail.source == IntervalsIcu,
                "{job:?} brings weather from a service that holds none"
            );
        }
    }

    #[test]
    fn the_library_check_page_names_each_kept_rebuild_and_what_it_lost() {
        use crate::persistence::library_rebuild::{FfiRebuildCause, RebuildFacts, record};
        use crate::persistence::sections::SalvageCounts;

        let engine = PersistentEngine::in_memory().unwrap();
        let live = LiveJobs::resting();
        let none = job_detail_data_under(&engine.db, BackgroundJob::LibraryCheck, &live).unwrap();
        assert!(none.rebuilds.is_empty());

        let mut salvaged = SalvageCounts::default();
        salvaged.unread.sections = 2;
        record(
            &engine.db,
            &RebuildFacts::bare(FfiRebuildCause::DamageFound),
            "/nonexistent/library.quarantined",
            &salvaged,
        );
        let page = job_detail_data_under(&engine.db, BackgroundJob::LibraryCheck, &live).unwrap();
        assert_eq!(page.rebuilds.len(), 1);
        assert_eq!(page.rebuilds[0].salvaged.sections_unread, 2);

        let other =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        assert!(other.rebuilds.is_empty());
    }

    #[test]
    fn the_library_check_page_names_what_the_last_check_found_and_repaired() {
        use crate::persistence::library_check::FfiLibraryCheckVerdict as Verdict;
        use crate::persistence::schema_info;

        let engine = PersistentEngine::in_memory().unwrap();
        let live = LiveJobs::resting();
        let page = |job| job_detail_data_under(&engine.db, job, &live).unwrap();
        assert_eq!(page(BackgroundJob::LibraryCheck).library_check, None);

        schema_info::set(&engine.db, "library_check_at", "1791000000000").unwrap();
        schema_info::set(&engine.db, "library_repaired_indexes", "idx_a\nidx_b").unwrap();
        let found = page(BackgroundJob::LibraryCheck).library_check.unwrap();
        assert_eq!(found.checked_at.0, 1_791_000_000_000);
        assert_eq!(found.verdict, Verdict::IndexRebuilt);
        assert_eq!(found.repaired, ["idx_a", "idx_b"]);

        schema_info::set(&engine.db, "library_not_run_at", "1791000100000").unwrap();
        let found = page(BackgroundJob::LibraryCheck).library_check.unwrap();
        assert_eq!(found.verdict, Verdict::CouldNotRun);

        assert_eq!(page(BackgroundJob::StreamBackfill).library_check, None);
    }

    #[test]
    fn the_elevation_page_says_route_matching_is_off_when_detection_is() {
        let engine = PersistentEngine::in_memory().unwrap();
        let live = LiveJobs::resting();
        let on =
            job_detail_data_under(&engine.db, BackgroundJob::ElevationBackfill, &live).unwrap();
        assert!(!on.route_matching_off);

        engine.set_setting("__detection_enabled", "0").unwrap();
        let off =
            job_detail_data_under(&engine.db, BackgroundJob::ElevationBackfill, &live).unwrap();
        assert!(off.route_matching_off);

        let other =
            job_detail_data_under(&engine.db, BackgroundJob::StreamBackfill, &live).unwrap();
        assert!(!other.route_matching_off);
    }
}

mod passes {
    //! Scenario: the passes that run on threads of their own (the track
    //! download, the refetch, the recording uploads, the heatmap tiles, the new
    //! ground, the offline map, the route grouping and the export) read in the
    //! same row shape as every other job.
    //!
    //! Expected behaviour: each reads running while its pass holds its slot,
    //! offers a stop only where one already exists and is safe, and an upload
    //! queue with the connection down reads waiting on the network with what
    //! is pending as owed.

    use super::super::{
        Counted, FfiJobControl, FfiJobRow, FfiJobState, FfiJobWait, LiveJobs, OwedWork, job_rows,
    };
    use crate::persistence::job_runs::BackgroundJob;

    fn row_of(live: &LiveJobs, owed: &OwedWork, job: BackgroundJob) -> FfiJobRow {
        job_rows(live, owed, &[])
            .into_iter()
            .find(|row| row.job == job)
            .unwrap()
    }

    fn controls(row: &FfiJobRow) -> Vec<FfiJobControl> {
        row.controls.iter().map(|state| state.control).collect()
    }

    #[test]
    fn two_recordings_pending_with_the_connection_down_read_waiting_on_the_network() {
        let live = LiveJobs {
            offline: true,
            ..LiveJobs::resting()
        };
        let mut owed = OwedWork::none();
        owed.pending_uploads = 2;
        let row = row_of(&live, &owed, BackgroundJob::RecordingUpload);
        assert_eq!(row.state, FfiJobState::Waiting);
        assert_eq!(row.owed, 2);
        assert_eq!(row.waits_on, FfiJobWait::Network);
    }

    #[test]
    fn the_upload_queue_offers_run_now_while_recordings_are_pending_and_refuses_when_none_are() {
        let mut owed = OwedWork::none();
        owed.pending_uploads = 1;
        let row = row_of(&LiveJobs::resting(), &owed, BackgroundJob::RecordingUpload);
        assert_eq!(row.state, FfiJobState::Idle);
        assert_eq!(controls(&row), vec![FfiJobControl::RunNow]);
        assert!(row.controls[0].enabled);

        let row = row_of(
            &LiveJobs::resting(),
            &OwedWork::none(),
            BackgroundJob::RecordingUpload,
        );
        assert!(!row.controls[0].enabled);
    }

    #[test]
    fn an_idle_tile_pass_offers_run_now_and_a_running_one_does_not() {
        let row = row_of(
            &LiveJobs::resting(),
            &OwedWork::none(),
            BackgroundJob::HeatmapTiles,
        );
        assert_eq!(controls(&row), vec![FfiJobControl::RunNow]);
        assert!(row.controls[0].enabled);
    }

    #[test]
    fn a_running_tile_pass_reads_running_and_offers_cancel() {
        let live = LiveJobs {
            heatmap_tiles: true,
            ..LiveJobs::resting()
        };
        let row = row_of(&live, &OwedWork::none(), BackgroundJob::HeatmapTiles);
        assert_eq!(row.state, FfiJobState::Running);
        assert_eq!(controls(&row), vec![FfiJobControl::CancelRun]);
    }

    #[test]
    fn a_running_track_download_reads_its_counts_and_offers_cancel() {
        let live = LiveJobs {
            track_download: Some(Counted { done: 3, total: 10 }),
            ..LiveJobs::resting()
        };
        let row = row_of(&live, &OwedWork::none(), BackgroundJob::TrackDownload);
        assert_eq!(
            (row.state, row.done, row.total),
            (FfiJobState::Running, 3, 10)
        );
        assert_eq!(controls(&row), vec![FfiJobControl::CancelRun]);
    }

    #[test]
    fn a_track_download_the_connection_cost_waits_on_the_network() {
        let live = LiveJobs {
            track_wait: Some((FfiJobWait::Network, None)),
            ..LiveJobs::resting()
        };
        let row = row_of(&live, &OwedWork::none(), BackgroundJob::TrackDownload);
        assert_eq!(row.state, FfiJobState::Waiting);
        assert_eq!(row.waits_on, FfiJobWait::Network);
    }

    #[test]
    fn a_running_refetch_and_export_offer_cancel() {
        let live = LiveJobs {
            refetch: Some(Counted { done: 1, total: 4 }),
            gpx_export: Some(Counted { done: 5, total: 9 }),
            ..LiveJobs::resting()
        };
        for job in [BackgroundJob::ActivityRefetch, BackgroundJob::GpxExport] {
            let row = row_of(&live, &OwedWork::none(), job);
            assert_eq!(row.state, FfiJobState::Running, "{}", job.token());
            assert_eq!(controls(&row), vec![FfiJobControl::CancelRun]);
        }
    }

    #[test]
    fn a_stopped_refetch_rests_owing_the_activities_it_left() {
        let live = LiveJobs {
            refetch_left: 2,
            ..LiveJobs::resting()
        };
        let row = row_of(&live, &OwedWork::none(), BackgroundJob::ActivityRefetch);
        assert_eq!(row.state, FfiJobState::Idle);
        assert_eq!(row.owed, 2);
    }

    #[test]
    fn the_new_ground_and_regroup_passes_rewrite_a_table_whole_so_they_are_not_stoppable() {
        let live = LiveJobs {
            new_ground: true,
            route_grouping: true,
            ..LiveJobs::resting()
        };
        let mut owed = OwedWork::none();
        owed.new_ground = 7;
        for job in [BackgroundJob::NewGround, BackgroundJob::RouteGrouping] {
            let row = row_of(&live, &owed, job);
            assert_eq!(row.state, FfiJobState::Running, "{}", job.token());
            assert!(row.not_stoppable);
            assert!(row.controls.is_empty());
        }
        let row = row_of(&live, &owed, BackgroundJob::NewGround);
        assert_eq!(row.owed, 7);
    }

    #[test]
    fn the_offline_map_download_reads_running_and_offers_cancel() {
        let live = LiveJobs {
            offline_map: true,
            ..LiveJobs::resting()
        };
        let row = row_of(&live, &OwedWork::none(), BackgroundJob::OfflineMap);
        assert_eq!(row.state, FfiJobState::Running);
        assert_eq!(controls(&row), vec![FfiJobControl::CancelRun]);
    }

    #[test]
    fn while_the_library_copy_runs_the_sync_detection_downloads_and_figures_wait_on_it_by_name() {
        use BackgroundJob::*;
        let live = LiveJobs {
            library_copy: true,
            ..LiveJobs::resting()
        };
        let mut owed = OwedWork::none();
        owed.library_copy = true;
        owed.detection = 2;
        owed.elevation = 2;
        owed.series = 2;
        owed.originals = 2;
        owed.activity_figures = 2;
        for job in [
            Sync,
            Detection,
            ElevationBackfill,
            StreamBackfill,
            OriginalFiles,
            ActivityFigures,
        ] {
            let row = row_of(&live, &owed, job);
            assert_eq!(row.state, FfiJobState::Waiting, "{}", job.token());
            assert_eq!(
                row.waits_on,
                FfiJobWait::AnotherJob { job: LibraryCopy },
                "{}",
                job.token()
            );
        }
        let copy = row_of(&live, &owed, LibraryCopy);
        assert_eq!((copy.state, copy.owed), (FfiJobState::Running, 1));
        assert!(copy.not_stoppable);
        assert!(copy.controls.is_empty());
    }

    #[test]
    fn the_figures_count_what_they_have_worked_out_of_what_they_set_out_to_and_offer_run_now() {
        let mut owed = OwedWork::none();
        owed.activity_figures = 690;
        let live = LiveJobs {
            activity_figures: Some(900),
            ..LiveJobs::resting()
        };
        let running = row_of(&live, &owed, BackgroundJob::ActivityFigures);
        assert_eq!(
            (running.state, running.done, running.total, running.owed),
            (FfiJobState::Running, 210, 900, 690)
        );
        assert!(!running.not_stoppable);
        let resting = row_of(&LiveJobs::resting(), &owed, BackgroundJob::ActivityFigures);
        assert_eq!(resting.state, FfiJobState::Idle);
        assert_eq!(controls(&resting), vec![FfiJobControl::RunNow]);
        assert!(resting.controls[0].enabled);
        let none_owed = row_of(
            &LiveJobs::resting(),
            &OwedWork::none(),
            BackgroundJob::ActivityFigures,
        );
        assert!(!none_owed.controls[0].enabled);
    }
}

mod activity_figures {
    //! Scenario: a library stored before its best efforts were kept, as an
    //! update or a restore leaves it, opens.
    //!
    //! Expected behaviour: the figures job owes each such activity once, and
    //! the pass that works them out records one run of what it took on.

    use super::*;
    use crate::GpsPoint;
    use crate::persistence::job_runs::{RunOutcome, job_run_history_of};

    /// Rides whose track and time stream agree, with the best efforts their
    /// writes gave them dropped.
    fn owe_best_efforts(engine: &mut PersistentEngine, ids: &[&str]) {
        for id in ids {
            let points: Vec<GpsPoint> = (0..120u32)
                .map(|t| {
                    GpsPoint::with_elevation(
                        46.0,
                        7.0 + f64::from(t) * 0.00003,
                        100.0 + f64::from(t) * 0.5,
                    )
                })
                .collect();
            engine
                .add_activities_batch(vec![(id.to_string(), points, "Ride".to_string())])
                .unwrap();
            let times: Vec<u32> = (0..120).collect();
            engine.store_time_streams_flat(&[id.to_string()], &times, &[0]);
        }
        engine
            .db
            .execute("DELETE FROM activity_climb_bests", [])
            .unwrap();
    }

    #[test]
    fn three_rides_owed_best_efforts_owe_three_and_their_pass_records_one_run_of_three() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        owe_best_efforts(&mut engine, &["hill-a", "hill-b", "hill-c"]);
        let before = rows(&engine, &LiveJobs::resting());
        let figures = row(&before, BackgroundJob::ActivityFigures);
        assert_eq!(figures.group, FfiJobGroup::LibraryUpkeep);
        assert_eq!((figures.state, figures.owed), (FfiJobState::Idle, 3));

        crate::persistence::climb_bests::run_pass_in(&mut engine);

        let runs = job_run_history_of(&engine.db, BackgroundJob::ActivityFigures, 10).unwrap();
        assert_eq!(runs.len(), 1);
        let run = &runs[0];
        assert_eq!(
            (run.handled, run.changed, run.failed, run.outcome),
            (3, 3, 0, RunOutcome::Complete)
        );
        let after = rows(&engine, &LiveJobs::resting());
        let figures = row(&after, BackgroundJob::ActivityFigures);
        assert_eq!((figures.state, figures.owed), (FfiJobState::Done, 0));
    }
}

/// What a thread the engine spawns is.
#[derive(Debug, Clone, Copy)]
enum Thread {
    /// A registered job's own pass.
    Job(BackgroundJob),
    /// Part of a registered job's work, inside that job's row.
    HelperOf(BackgroundJob),
    /// Waits for a moment, then starts or resumes other work.
    Timer,
    /// Works out something the athlete is looking at, and stores nothing.
    Preview,
    /// Clears what something that ended left behind.
    Sweep,
    /// One call its caller waits for, moved off the caller's thread.
    Read,
}

/// The engine's thread-spawning passes by thread name. A pass spawned under a
/// name this list does not hold fails the test below, so the next job cannot
/// start outside the registry.
const THREAD_NAMES: &[(&str, Thread)] = &[
    ("veloq-elev", Thread::Job(BackgroundJob::ElevationBackfill)),
    (
        "veloq-upload",
        Thread::HelperOf(BackgroundJob::RecordingUpload),
    ),
    ("veloq-upsched", Thread::Job(BackgroundJob::RecordingUpload)),
    ("veloq-open", Thread::Read),
    ("garmin-swap", Thread::Read),
    ("garmin-autoswap", Thread::HelperOf(BackgroundJob::Sync)),
    (
        "veloq-dayroll",
        Thread::HelperOf(BackgroundJob::ActivityFigures),
    ),
    (
        "veloq-ridescore",
        Thread::Job(BackgroundJob::ActivityFigures),
    ),
    (
        "veloq-curvefigs",
        Thread::Job(BackgroundJob::ActivityFigures),
    ),
    ("veloq-link-scan", Thread::Read),
    ("veloq-wakes", Thread::Timer),
    (
        "veloq-dem-seed",
        Thread::HelperOf(BackgroundJob::OfflineMap),
    ),
    ("veloq-seed", Thread::Job(BackgroundJob::OfflineMap)),
    ("veloq-scan", Thread::Job(BackgroundJob::CollectionImport)),
    ("veloq-import", Thread::Job(BackgroundJob::CollectionImport)),
    ("veloq-repair", Thread::Job(BackgroundJob::PartRepair)),
    ("veloq-cond", Thread::HelperOf(BackgroundJob::Detection)),
    ("veloq-garmin", Thread::Job(BackgroundJob::GarminPull)),
    ("veloq-rederive", Thread::Job(BackgroundJob::PartRederive)),
    ("veloq-ground", Thread::Job(BackgroundJob::NewGround)),
    ("veloq-group", Thread::Preview),
    ("veloq-rebuild", Thread::Job(BackgroundJob::KeptFileRestore)),
    ("veloq-gps", Thread::Job(BackgroundJob::TrackDownload)),
    ("veloq-gps-fetch", Thread::Job(BackgroundJob::TrackDownload)),
    ("veloq-climb", Thread::Job(BackgroundJob::ActivityFigures)),
    (
        "veloq-temp",
        Thread::Job(BackgroundJob::TemperatureBackfill),
    ),
    ("veloq-backup", Thread::Job(BackgroundJob::Backup)),
    ("veloq-export", Thread::Job(BackgroundJob::GpxExport)),
    ("veloq-clear", Thread::Sweep),
    ("veloq-du", Thread::Read),
    ("veloq-cutover", Thread::Job(BackgroundJob::Cutover)),
    ("veloq-preview", Thread::Preview),
    ("veloq-record", Thread::Job(BackgroundJob::Backup)),
    ("veloq-exp-hash", Thread::Read),
    ("veloq-ckpt", Thread::Job(BackgroundJob::Detection)),
    ("veloq-regroup", Thread::Job(BackgroundJob::RouteGrouping)),
    ("veloq-deeptiles", Thread::Job(BackgroundJob::HeatmapTiles)),
    ("veloq-tiles", Thread::Job(BackgroundJob::HeatmapTiles)),
    ("veloq-tileretry", Thread::Job(BackgroundJob::HeatmapTiles)),
    ("veloq-detect", Thread::Job(BackgroundJob::Detection)),
    ("veloq-save", Thread::Job(BackgroundJob::Detection)),
    ("veloq-echo", Thread::HelperOf(BackgroundJob::Detection)),
    ("veloq-libcheck", Thread::Job(BackgroundJob::LibraryCheck)),
    ("veloq-libcheck2", Thread::Job(BackgroundJob::LibraryCheck)),
    ("veloq-lines", Thread::Job(BackgroundJob::ActivityFigures)),
    ("veloq-originals", Thread::Job(BackgroundJob::OriginalFiles)),
    ("veloq-reencode", Thread::Job(BackgroundJob::OriginalFiles)),
    ("veloq-gmn-orig", Thread::Job(BackgroundJob::OriginalFiles)),
    ("veloq-streams", Thread::Job(BackgroundJob::StreamBackfill)),
    ("veloq-resume", Thread::Timer),
    ("veloq-wake-res", Thread::Timer),
    ("veloq-ret-pairs", Thread::Read),
    ("veloq-sweep", Thread::Sweep),
    ("veloq-spools", Thread::Sweep),
    ("veloq-carry", Thread::Job(BackgroundJob::LibraryCopy)),
    ("veloq-recount", Thread::Job(BackgroundJob::PassRecount)),
    ("plan-exchange", Thread::Job(BackgroundJob::PlanExchange)),
    ("plan-exch-wait", Thread::Timer),
    ("veloq-owed", Thread::Timer),
    ("veloq-retired", Thread::Sweep),
    (
        "veloq-ledgernr",
        Thread::HelperOf(BackgroundJob::Detection),
    ),
];

/// The process state each job's own threads set while they run, as the
/// jobs list reads it.
fn while_running(job: BackgroundJob) -> LiveJobs {
    use crate::ffi::{FfiElevationBackfillPhase, FfiStreamBackfillPhase};
    let mut live = LiveJobs::resting();
    let counted = Some(Counted { done: 1, total: 2 });
    match job {
        BackgroundJob::ElevationBackfill => {
            live.elevation.phase = FfiElevationBackfillPhase::Fetching;
        }
        BackgroundJob::StreamBackfill => live.stream.phase = FfiStreamBackfillPhase::Fetching,
        BackgroundJob::RecordingUpload => live.upload_draining = true,
        BackgroundJob::ActivityFigures => live.activity_figures = Some(2),
        BackgroundJob::OfflineMap => live.offline_map = true,
        BackgroundJob::CollectionImport => {
            live.import = Some(crate::net::import::Snapshot {
                state: crate::net::import::State::Running,
                ..crate::net::import::Snapshot::default()
            });
        }
        BackgroundJob::PartRepair => live.part_repair = true,
        BackgroundJob::GarminPull => {
            live.garmin = Some(crate::FfiGarminPull {
                phase: crate::FfiGarminPullPhase::Running,
                resume_at: None,
                halt: None,
                stored: 0,
                reached_month: None,
                backfill_done: false,
                given_up: 0,
            });
        }
        BackgroundJob::PartRederive => live.rederive = Some(2),
        BackgroundJob::NewGround => live.new_ground = true,
        BackgroundJob::Cutover => live.cutover_running = true,
        BackgroundJob::TrackDownload => live.track_download = counted,
        BackgroundJob::TemperatureBackfill => live.temperature = true,
        BackgroundJob::KeptFileRestore => live.kept_file_restore = true,
        BackgroundJob::Backup => live.backup = true,
        BackgroundJob::GpxExport => live.gpx_export = counted,
        BackgroundJob::Detection => live.detection = counted,
        BackgroundJob::RouteGrouping => live.route_grouping = true,
        BackgroundJob::HeatmapTiles => live.heatmap_tiles = true,
        BackgroundJob::LibraryCheck => live.library_check = true,
        BackgroundJob::OriginalFiles => live.originals = true,
        BackgroundJob::LibraryCopy => live.library_copy = true,
        BackgroundJob::GarminSwap => {
            live.swap = Some(crate::net::garmin_auto_swap::SwapNow {
                on: true,
                running: true,
                stopped: false,
            });
        }
        BackgroundJob::PlanExchange => live.plan_exchange = true,
        BackgroundJob::PassRecount => live.pass_recount = true,
        BackgroundJob::Sync => live.sync = counted,
        BackgroundJob::ActivityRefetch => live.refetch = counted,
        BackgroundJob::HealthRead => live.health_read = counted,
    }
    live
}

#[test]
fn every_job_a_thread_runs_for_reads_running_while_its_thread_does() {
    let owed = OwedWork::none();
    for (name, thread) in THREAD_NAMES {
        if let Thread::Job(job) = thread {
            let row = super::job_rows(&while_running(*job), &owed, &[])
                .into_iter()
                .find(|row| row.job == *job)
                .expect("every job has a row");
            assert_eq!(row.state, FfiJobState::Running, "{name}");
        }
    }
}

fn spawned_thread_names(dir: &std::path::Path, found: &mut std::collections::BTreeSet<String>) {
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            if path.file_name().is_some_and(|name| name != "tests") {
                spawned_thread_names(&path, found);
            }
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            let text = std::fs::read_to_string(&path).unwrap();
            for call in ["spawn_named(", "spawn_background("] {
                for (at, _) in text.match_indices(call) {
                    // The name is the first argument, which a formatted call
                    // puts on the next line.
                    let rest = text[at + call.len()..].trim_start();
                    if let Some(rest) = rest.strip_prefix('"')
                        && let Some(end) = rest.find('"')
                    {
                        found.insert(rest[..end].to_string());
                    }
                }
            }
        }
    }
}

#[test]
fn every_thread_the_engine_spawns_is_a_registered_job_or_named_as_not_one() {
    let mut found = std::collections::BTreeSet::new();
    spawned_thread_names(
        &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut found,
    );
    found.retain(|name| !name.starts_with("veloq-test"));
    let known: std::collections::BTreeSet<String> = THREAD_NAMES
        .iter()
        .map(|(name, _)| (*name).to_string())
        .collect();
    let unlisted: Vec<_> = found.difference(&known).collect();
    assert!(unlisted.is_empty(), "threads with no entry: {unlisted:?}");
    for (name, thread) in THREAD_NAMES {
        if let Thread::Job(job) | Thread::HelperOf(job) = thread {
            assert!(BackgroundJob::ALL.contains(job), "{name}");
        }
    }
}

#[test]
fn the_original_files_job_reads_running_while_any_one_of_its_parts_does() {
    use std::sync::atomic::{AtomicBool, Ordering};
    for (intervals, garmin, reencode) in [
        (true, false, false),
        (false, true, false),
        (false, false, true),
    ] {
        let parts = [
            AtomicBool::new(intervals),
            AtomicBool::new(garmin),
            AtomicBool::new(reencode),
        ];
        let refs: Vec<&AtomicBool> = parts.iter().collect();
        assert!(
            crate::net::original_backfill::any_running(&refs),
            "{intervals} {garmin} {reencode}"
        );
        parts.iter().for_each(|p| p.store(false, Ordering::SeqCst));
        assert!(!crate::net::original_backfill::any_running(&refs));
    }
}

mod failed_activities {
    use super::*;
    use crate::persistence::job_failures::FfiJobFailureReason;

    fn fail_series(engine: &PersistentEngine, id: &str) {
        engine
            .record_stream_backfill_failure(id, FfiJobFailureReason::Offline.token())
            .unwrap();
    }

    #[test]
    fn a_job_row_counts_the_activities_it_has_an_error_for_and_others_read_zero() {
        let engine = PersistentEngine::in_memory().unwrap();
        let live = LiveJobs::resting();
        assert!(
            rows(&engine, &live)
                .iter()
                .all(|row| row.failed_activities == 0)
        );
        for id in ["f1", "f2", "f3"] {
            fail_series(&engine, id);
        }
        let rows = rows(&engine, &live);
        assert_eq!(
            row(&rows, BackgroundJob::StreamBackfill).failed_activities,
            3
        );
        assert_eq!(row(&rows, BackgroundJob::Detection).failed_activities, 0);
    }
}

mod owed_counts_held_between_commits {
    use super::*;
    use crate::persistence::job_registry::OwedWork;
    use crate::persistence::{read_cache, read_pool};

    fn list_on_pool() -> crate::FfiJobsListData {
        read_pool::with_read_conn(|conn| jobs_list_data_under(conn, &LiveJobs::resting()))
            .expect("the pool is bound")
            .expect("the jobs list answers")
    }

    /// Scenario: the jobs list is read on a one-second tick while a job runs,
    /// and every read counts the library's owed work.
    ///
    /// Expected behaviour: a read with no commit since the last runs no owed
    /// count, and the next read after a commit sees what the commit changed.
    #[test]
    fn a_read_with_no_commit_between_runs_no_count_and_a_commit_is_seen() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("owed.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        read_pool::bind(&engine.db_path);

        let first = list_on_pool();
        let after_first = OwedWork::counts_taken();
        let second = list_on_pool();

        assert_eq!(OwedWork::counts_taken(), after_first, "the tick recounted");
        assert_eq!(first.rows.len(), second.rows.len());

        owe_streams(&engine, 3);
        let third = list_on_pool();

        assert_eq!(
            OwedWork::counts_taken(),
            after_first + 1,
            "a commit was missed"
        );
        let owed =
            |data: &crate::FfiJobsListData| row(&data.rows, BackgroundJob::StreamBackfill).owed;
        assert_eq!(owed(&third), owed(&first) + 3);

        read_cache::close();
        read_pool::close();
    }
}

/// Each job's end path, the function its run calls once it is over, run on
/// `conn` with an ending that job can reach. The match is exhaustive, so a job
/// added to the registry without an end path does not compile.
fn end_path(job: BackgroundJob) -> fn(&rusqlite::Connection) {
    use crate::persistence::job_runs::{FfiRunEnd, RunOutcome};
    match job {
        BackgroundJob::Detection => |conn| {
            crate::persistence::sections::detection::record_applied_run(
                conn,
                3,
                vec!["unreadable-ride".into()],
                1_000,
                false,
            );
        },
        BackgroundJob::ElevationBackfill => |conn| {
            let mut outcome = crate::net::elevation_backfill::BackfillOutcome::default();
            outcome.queued = 4;
            outcome.elevate(vec!["a".to_string()]);
            outcome.retire("b");
            outcome.withhold("c");
            outcome.fail(vec!["d".to_string()]);
            crate::net::elevation_backfill::record_run(
                conn,
                &crate::net::elevation_backfill::BackfillRun::Finished(outcome),
                1_000,
            );
        },
        BackgroundJob::StreamBackfill => |conn| {
            crate::net::stream_backfill::record_run(
                conn,
                &crate::net::stream_backfill::StreamBackfillRun::Failed("http 503".into()),
                1_000,
            );
        },
        BackgroundJob::Cutover => |conn| {
            crate::persistence::cutover::record_cutover_run(
                conn,
                RunOutcome::Stopped,
                None,
                Some(1_000),
            );
        },
        BackgroundJob::PassRecount => |conn| {
            crate::persistence::sections::pass_rule::record_pass_recount(
                conn,
                &crate::persistence::sections::pass_rule::PassRecountReport {
                    thread: std::thread::current().id(),
                    sections: 4,
                    complete: true,
                    unreadable: 1,
                    changed: vec![crate::persistence::sections::pass_rule::RecountedSection {
                        id: "s1".to_string(),
                        before: 2,
                        after: 3,
                    }],
                    failed: Vec::new(),
                },
                1_000,
            );
        },
        BackgroundJob::LibraryCheck => |conn| {
            crate::persistence::library::check::run_check(conn, "");
        },
        BackgroundJob::PartRepair => |conn| {
            crate::net::import::repair::finish(
                conn,
                &crate::net::import::repair::Pass {
                    handled: 2,
                    lost: 1,
                    ..Default::default()
                },
                &[crate::persistence::job_runs::RunItem::activity(
                    crate::persistence::job_runs::RunItemRole::Failed,
                    "i1",
                )],
                1_000,
            );
        },
        BackgroundJob::TemperatureBackfill => |conn| {
            crate::net::import::rebuild::temperature::record_run(
                conn,
                3,
                &["i1".to_string(), "i2".to_string()],
                &["i3".to_string()],
                1_000,
                false,
            );
        },
        BackgroundJob::PartRederive => |conn| {
            crate::net::import::rebuild::rederive::record_run(
                conn,
                &crate::persistence::job_runs::RunKey::mint(),
                true,
                &["i1".to_string()],
                &[],
                &[],
                1_000,
            );
        },
        BackgroundJob::KeptFileRestore => |conn| {
            crate::net::import::rebuild::record_run(
                conn,
                &["i1".to_string(), "i2".to_string()],
                &["i3".to_string()],
                0,
                1_000,
            );
        },
        BackgroundJob::Sync => |conn| {
            crate::net::sync::write_sync_end(
                conn,
                crate::net::sync::EndedSync {
                    started_ms: 1_000,
                    cause: crate::persistence::job_runs::SyncCause::Pull,
                    ledger: crate::net::sync::SyncLedger {
                        changed: vec!["i1".to_string(), "i2".to_string()],
                        ..Default::default()
                    },
                    outcome: RunOutcome::Complete,
                    ended_because: FfiRunEnd::Finished,
                },
            );
        },
        BackgroundJob::OriginalFiles => |conn| {
            crate::net::original_backfill::record_run(
                conn,
                5,
                &{
                    let mut applied = crate::net::original_backfill::Applied::default();
                    applied.keep("i1");
                    applied.keep("i2");
                    applied.find_absent("i3");
                    applied
                },
                Some((RunOutcome::Deferred, FfiRunEnd::DayShareSpent)),
                1_000,
            );
        },
        BackgroundJob::GarminPull => |conn| {
            let progress = |stored| crate::net::garmin::pull::Progress {
                stored,
                reached: None,
                backfill_done: false,
                given_up: 0,
            };
            crate::net::garmin::pull::record_pull_run(
                conn,
                &crate::net::garmin::pull::PullRun {
                    started_at: 1_000,
                    before: progress(4),
                    after: progress(9),
                    end: Err(crate::net::garmin::pull::Halt::Unreachable),
                    stored_keys: Vec::new(),
                    given_up: Vec::new(),
                    held: Vec::new(),
                    left: 0,
                },
            );
        },
        BackgroundJob::CollectionImport => |conn| {
            crate::net::import::record_import_run(
                conn,
                &Ok(crate::net::import::Progress::default()),
                Some(1_000),
                None,
            );
        },
        BackgroundJob::Backup => |conn| {
            crate::persistence::export::record_archive_run(
                conn,
                BackgroundJob::Backup,
                1_000,
                Err(crate::persistence::export::JOB_CANCELLED),
            );
        },
        BackgroundJob::TrackDownload => |conn| {
            crate::net::gps_pass::record_download_run(
                conn,
                1_000,
                6,
                crate::net::gps_pass::RunTally {
                    landed: 2,
                    failed: 0,
                    owed: 4,
                    landed_ids: vec!["i1".into(), "i2".into()],
                    owed_ids: vec!["i3".into(), "i4".into(), "i5".into(), "i6".into()],
                    ..Default::default()
                },
                crate::net::gps_pass::PassEnd::NetworkLost,
            );
        },
        BackgroundJob::ActivityRefetch => |conn| {
            crate::net::ready_many::record_end(
                conn,
                crate::net::ready_many::FfiReadyManyProgress {
                    running: false,
                    done: 2,
                    failed: 0,
                    left: 3,
                },
                1_000,
                FfiRunEnd::Stopped,
                &[],
            );
        },
        BackgroundJob::RecordingUpload => |conn| {
            crate::net::upload_recording::record_drain_run(
                conn,
                1_000,
                &[
                    (
                        "r1".to_string(),
                        crate::net::upload_recording::FfiUploadOutcome::Uploaded,
                    ),
                    (
                        "r2".to_string(),
                        crate::net::upload_recording::FfiUploadOutcome::Network,
                    ),
                ],
                false,
            );
        },
        BackgroundJob::HeatmapTiles => |conn| {
            crate::persistence::tiles::pass::record_tile_run(
                conn,
                1_000,
                crate::persistence::tiles::pass::TileRun {
                    planned: 40,
                    drawn: 40,
                    unreadable: 1,
                    unreadable_ids: vec!["i1".to_string()],
                    undrawn: 0,
                    cancelled: false,
                },
            );
        },
        BackgroundJob::NewGround => |conn| {
            crate::persistence::new_ground::record_run(
                conn,
                1_000,
                &["i1".to_string(), "i2".to_string()],
            );
        },
        BackgroundJob::OfflineMap => |conn| {
            crate::basemap::preseed::record_map_run(
                conn,
                1_000,
                12,
                &crate::basemap::preseed::SeedOutcome {
                    fetched: 3,
                    ..Default::default()
                },
                crate::persistence::job_runs::RunPart::Ground,
            );
        },
        BackgroundJob::RouteGrouping => |conn| {
            let key = crate::persistence::job_runs::RunKey::mint();
            // A regroup that moved no route leaves no row, so this one retires a route.
            conn.execute(
                "INSERT INTO route_history (route_id, kind, run_key) VALUES ('r1', 'dissolved', ?1)",
                [key.as_str()],
            )
            .unwrap();
            crate::persistence::regroup::record_regroup_run(
                conn,
                &crate::persistence::regroup::GroupRun {
                    key,
                    started_at: 1_000,
                    phases: Default::default(),
                },
                crate::persistence::regroup::GroupSave::Committed,
                5,
            );
        },
        BackgroundJob::GpxExport => |conn| {
            crate::persistence::export::record_archive_run(
                conn,
                BackgroundJob::GpxExport,
                1_000,
                Ok(crate::persistence::export::ArchiveWritten {
                    items: 12,
                    ..Default::default()
                }),
            );
        },
        BackgroundJob::ActivityFigures => |conn| {
            crate::persistence::activity_figures::Tally {
                handled: 3,
                changed: 2,
                failed: 1,
                error: None,
            }
            .record(conn, 1_000);
        },
        BackgroundJob::LibraryCopy => |conn| {
            crate::persistence::library::carry::record_copy_run(conn, 3, 1, false, 1_000);
        },
        BackgroundJob::HealthRead => |conn| {
            use crate::persistence::library_sources::{FfiSourceKind, PlatformReads};
            let reads = PlatformReads::new();
            reads.begin(FfiSourceKind::HealthConnect).unwrap();
            reads
                .finish(
                    conn,
                    FfiSourceKind::HealthConnect,
                    Some(crate::net::sync::FfiSyncErrorReason::Internal),
                    None,
                    1,
                )
                .unwrap();
        },
        BackgroundJob::GarminSwap => |conn| {
            let (run, items) = crate::net::garmin_swap::swap_run(
                crate::net::garmin_swap::SwapHow::Asked,
                &[("i1".into(), crate::net::garmin_swap::FfiSwapOutcome::InDoubt)],
                1_000,
            )
            .unwrap();
            crate::persistence::job_runs::record_job_run_items(conn, &run, Some(900), &items);
        },
        BackgroundJob::PlanExchange => |conn| {
            let run = crate::net::sync::plan_exchange::exchange_run(
                &crate::net::sync::plan_exchange::Ended::Done,
                &crate::net::sync::plan_exchange::Counts::default(),
                1_000,
            )
            .unwrap();
            crate::persistence::job_runs::record_job_run_items(conn, &run, Some(900), &[]);
        },
    }
}

/// Scenario: every background job comes to the end of a run.
///
/// Expected behaviour: each one leaves a run in its history saying why it
/// ended, so its page lists it and the run opens to its detail.
#[test]
fn every_job_records_a_run_at_its_end_with_why_it_ended() {
    use crate::persistence::job_runs::{RunItemRole, job_run_history_of, job_runs};
    use crate::persistence::screens::job_run_data;
    let mut unnamed = Vec::new();
    for job in BackgroundJob::ALL {
        let engine = PersistentEngine::in_memory().unwrap();
        end_path(job)(&engine.db);
        let last = job_runs(&engine.db).unwrap();
        let [last] = last.as_slice() else {
            panic!("{} left {} last runs", job.token(), last.len());
        };
        assert_eq!(last.job, job);
        assert!(
            last.ended_because.is_some(),
            "{} says why its run ended",
            job.token()
        );
        let history = job_run_history_of(&engine.db, job, 5).unwrap();
        let [entry] = history.as_slice() else {
            panic!("{} logged {} runs", job.token(), history.len());
        };
        let detail = job_run_data(&engine.db, entry.id)
            .unwrap()
            .unwrap_or_else(|| panic!("{}'s run opens to its detail", job.token()));
        assert_eq!(detail.run.ended_because, last.ended_because);

        let named = crate::persistence::job_runs::job_run_items(&engine.db, entry.id.0)
            .unwrap()
            .map(|items| items.items)
            .unwrap_or_default();
        let held = |role| named.iter().filter(|item| item.role == role).count();
        if job == BackgroundJob::ElevationBackfill {
            assert_eq!(
                held(RunItemRole::Skipped),
                2,
                "unavailable and withheld are named"
            );
        }
        for (role, count) in [
            (RunItemRole::Added, entry.added),
            (RunItemRole::Changed, entry.changed),
            (RunItemRole::Failed, entry.failed),
        ] {
            if count > 0 && held(role) == 0 {
                unnamed.push(format!("{} {role:?}", job.token()));
            }
        }
    }
    // Counts of things a run has no id for: tiles drawn, bodies stored, files
    // exported, and the sections, rides and failures of runs whose item lists
    // are a separate piece of work.
    let counts_things_with_no_id = [
        "detection Failed",
        "sync Changed",
        "garminPull Added",
        "activityRefetch Changed",
        "heatmapTiles Added",
        "offlineMap Added",
        "gpxExport Changed",
        "activityFigures Changed",
        "activityFigures Failed",
        "libraryCopy Changed",
        "libraryCopy Failed",
    ];
    unnamed.retain(|count| !counts_things_with_no_id.contains(&count.as_str()));
    assert_eq!(unnamed, Vec::<String>::new());
}

mod holds {
    //! Scenario: the athlete presses Pause or Resume on a download in a state
    //! the job is not running in.
    //!
    //! Expected behaviour: a pause is stored in any state and the row then
    //! offers Resume, a download held only by the series stop names that
    //! download and offers no Resume of its own, and the stored data update's
    //! pause is stored so a launch does not start it again.

    use super::super::controls::FfiJobCommandOutcome;
    use super::super::{
        FfiJobControl, FfiJobRow, FfiJobState, FfiJobWait, LiveJobs, OwedWork, job_rows,
    };
    use super::{owe_part, owe_streams};
    use crate::net::stream_backfill::STREAM_HOLD_KEY;
    use crate::persistence::PersistentEngine;
    use crate::persistence::job_runs::BackgroundJob;

    fn controls(rows: &[FfiJobRow], job: BackgroundJob) -> Vec<FfiJobControl> {
        super::row(rows, job)
            .controls
            .iter()
            .map(|state| state.control)
            .collect()
    }

    #[test]
    fn pausing_the_series_download_while_nothing_runs_stores_the_hold_and_offers_resume() {
        let engine = PersistentEngine::in_memory().unwrap();
        owe_streams(&engine, 3);
        let before = super::rows(&engine, &LiveJobs::resting());
        assert!(controls(&before, BackgroundJob::StreamBackfill).contains(&FfiJobControl::Pause));

        let outcome = super::super::run_command(
            &engine.db,
            BackgroundJob::StreamBackfill,
            FfiJobControl::Pause,
        )
        .unwrap();
        assert_eq!(outcome, FfiJobCommandOutcome::Done);

        assert!(crate::net::stream_backfill::autostart_held(&engine.db).unwrap());
        let after = super::rows(&engine, &LiveJobs::resting());
        let stream = super::row(&after, BackgroundJob::StreamBackfill);
        assert_eq!(stream.state, FfiJobState::Paused);
        assert_eq!(
            controls(&after, BackgroundJob::StreamBackfill),
            vec![FfiJobControl::Resume]
        );
    }

    #[test]
    fn a_waiting_series_download_with_a_stored_hold_reads_held_and_offers_resume() {
        let mut owed = OwedWork::none();
        owed.series = 3;
        owed.series_permission = crate::net::stream_backfill::SeriesPermission::Held;
        let mut live = LiveJobs::resting();
        live.stream.phase = crate::ffi::FfiStreamBackfillPhase::Waiting;
        live.stream.resumes_at_ms = Some(1_791_000_000_000 + 5_400_000);
        let rows = job_rows(&live, &owed, &[]);
        let stream = super::row(&rows, BackgroundJob::StreamBackfill);
        assert_eq!(stream.state, FfiJobState::Paused);
        assert_eq!(
            controls(&rows, BackgroundJob::StreamBackfill),
            vec![FfiJobControl::Resume]
        );
    }

    #[test]
    fn a_series_hold_with_no_series_owed_still_offers_resume() {
        let engine = PersistentEngine::in_memory().unwrap();
        crate::net::backfill_pass::store_hold(&engine.db, STREAM_HOLD_KEY).unwrap();
        let rows = super::rows(&engine, &LiveJobs::resting());
        let stream = super::row(&rows, BackgroundJob::StreamBackfill);
        assert_eq!(stream.state, FfiJobState::Paused);
        assert_eq!(
            controls(&rows, BackgroundJob::StreamBackfill),
            vec![FfiJobControl::Resume]
        );
    }

    #[test]
    fn nothing_owed_offers_no_pause() {
        let engine = PersistentEngine::in_memory().unwrap();
        let rows = super::rows(&engine, &LiveJobs::resting());
        for job in [
            BackgroundJob::StreamBackfill,
            BackgroundJob::OriginalFiles,
            BackgroundJob::ElevationBackfill,
            BackgroundJob::PartRederive,
        ] {
            assert!(
                !controls(&rows, job).contains(&FfiJobControl::Pause),
                "{} owes nothing",
                job.token()
            );
        }
    }

    #[test]
    fn originals_held_only_by_the_series_stop_wait_on_that_download_and_offer_no_resume() {
        let mut owed = OwedWork::none();
        owed.originals = 3;
        owed.series_permission = crate::net::stream_backfill::SeriesPermission::Held;
        let rows = job_rows(&LiveJobs::resting(), &owed, &[]);
        let originals = super::row(&rows, BackgroundJob::OriginalFiles);
        assert_eq!(originals.state, FfiJobState::Waiting);
        assert_eq!(
            originals.waits_on,
            FfiJobWait::AnotherJob {
                job: BackgroundJob::StreamBackfill
            }
        );
        assert!(!controls(&rows, BackgroundJob::OriginalFiles).contains(&FfiJobControl::Resume));
        let stream = super::row(&rows, BackgroundJob::StreamBackfill);
        assert_eq!(stream.state, FfiJobState::Paused);
        assert!(controls(&rows, BackgroundJob::StreamBackfill).contains(&FfiJobControl::Resume));
    }

    #[test]
    fn pausing_the_stored_data_update_holds_it_after_the_process_flag_is_gone() {
        use crate::net::import::rebuild::rederive;
        use crate::persistence::start::FfiStartOutcome;
        let engine = PersistentEngine::in_memory().unwrap();
        owe_part(&engine, "rd-owed", "series", "intervals");
        assert_eq!(rederive::start_gate(&engine.db), None);

        let outcome = super::super::run_command(
            &engine.db,
            BackgroundJob::PartRederive,
            FfiJobControl::Pause,
        )
        .unwrap();
        assert_eq!(outcome, FfiJobCommandOutcome::Done);

        rederive::clear_pause_flag_for_test();
        assert_eq!(
            rederive::start_gate(&engine.db),
            Some(FfiStartOutcome::Held)
        );
        let rows = super::rows(&engine, &LiveJobs::resting());
        assert_eq!(
            super::row(&rows, BackgroundJob::PartRederive).state,
            FfiJobState::Paused
        );
        assert_eq!(
            controls(&rows, BackgroundJob::PartRederive),
            vec![FfiJobControl::Resume]
        );
    }
}

/// Scenario: the athlete stops a detection, and a new ground pass fails.
///
/// Expected behaviour: each leaves one run in its job's history and as its
/// last run, so the page stops showing the success before it. The stopped
/// detection reads stopped and says what it left when the fold counted it, and
/// the failed pass reads failed with what it owed, or nothing when the count
/// cannot be read.
#[test]
fn a_stopped_detection_and_a_failed_new_ground_pass_each_leave_one_run() {
    use crate::persistence::job_runs::{FfiRunEnd, RunOutcome, job_run_history_of, job_runs};
    use crate::persistence::sections::detection::record_stopped_run_in;
    use crate::persistence::sections::detection_slot::FailedRun;

    let engine = PersistentEngine::in_memory().unwrap();
    crate::persistence::sections::detection::record_applied_run(
        &engine.db,
        4,
        Vec::new(),
        1_000,
        false,
    );
    assert_eq!(FailedRun::stopped_of(None).stopped, Some(None));
    record_stopped_run_in(&engine.db, Some(2_000), 4, 0, Some(3));

    let history = job_run_history_of(&engine.db, BackgroundJob::Detection, 10).unwrap();
    let stopped = history
        .iter()
        .find(|entry| entry.outcome == RunOutcome::Stopped)
        .expect("the stop is in the history");
    assert_eq!(stopped.ended_because, Some(FfiRunEnd::Stopped));
    assert_eq!(stopped.left, Some(3));
    let last = job_runs(&engine.db)
        .unwrap()
        .into_iter()
        .find(|run| run.job == BackgroundJob::Detection)
        .unwrap();
    assert_eq!(last.outcome, RunOutcome::Stopped);

    engine
        .db
        .execute("DROP TABLE activity_new_ground", [])
        .unwrap();
    crate::persistence::new_ground::record_failed_run(&engine.db, 3_000, "no such table");
    let ground = job_run_history_of(&engine.db, BackgroundJob::NewGround, 10).unwrap();
    let [failed] = ground.as_slice() else {
        panic!("one failed run, not {}", ground.len());
    };
    assert_eq!(failed.outcome, RunOutcome::Failed);
    assert_eq!(failed.left, None, "the owed count cannot be read");
    let last = job_runs(&engine.db)
        .unwrap()
        .into_iter()
        .find(|run| run.job == BackgroundJob::NewGround)
        .unwrap();
    assert_eq!(last.outcome, RunOutcome::Failed);
}

mod units {
    use super::super::{FfiRunUnit, units_of};
    use crate::persistence::job_runs::BackgroundJob;

    #[test]
    fn every_job_names_the_unit_of_what_its_run_counts() {
        use FfiRunUnit::{Activities, Files, Parts, Sections, Tiles};
        let cases = [
            (BackgroundJob::HeatmapTiles, Some(Tiles), Some(Tiles)),
            (BackgroundJob::OfflineMap, Some(Tiles), Some(Tiles)),
            (BackgroundJob::Detection, Some(Activities), Some(Sections)),
            (BackgroundJob::Cutover, Some(Sections), Some(Sections)),
            (BackgroundJob::Backup, Some(Files), Some(Files)),
            (BackgroundJob::PartRepair, Some(Parts), Some(Parts)),
            // The check does not count what it looked at.
            (BackgroundJob::LibraryCheck, None, Some(Parts)),
            (BackgroundJob::Sync, Some(Activities), Some(Activities)),
        ];
        for (job, handled, changed) in cases {
            let units = units_of(job);
            assert_eq!(units.handled, handled, "{} handled", job.token());
            assert_eq!(units.changed, changed, "{} changed", job.token());
        }
    }

    #[test]
    fn every_job_measures_something() {
        for job in BackgroundJob::ALL {
            let u = units_of(job);
            assert!(
                [u.handled, u.added, u.changed, u.retired, u.failed]
                    .iter()
                    .any(Option::is_some),
                "{} measures nothing",
                job.token()
            );
        }
    }
}

mod health_read {
    use super::*;
    use crate::FfiHealthSessionOutcome as Outcome;
    use crate::persistence::job_runs::{RunOutcome, job_run_history_of};
    use crate::persistence::library_sources::{FfiSourceKind, PlatformReads};

    fn stored(key: &str) -> Outcome {
        Outcome::Stored {
            key: key.to_string(),
            ambiguous: false,
        }
    }

    #[test]
    fn a_read_is_one_run_that_counts_what_its_stored_pages_added() {
        let engine = PersistentEngine::in_memory().unwrap();
        let reads = PlatformReads::new();
        let kind = FfiSourceKind::HealthConnect;
        reads.begin(kind).unwrap();
        reads.note_outcomes(kind, &[stored("a"), stored("b"), Outcome::AlreadyHeld]);
        reads.finish(&engine.db, kind, None, None, 1_790_000_000).unwrap();

        let runs = job_run_history_of(&engine.db, BackgroundJob::HealthRead, 10).unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].outcome, RunOutcome::Complete);
        assert_eq!((runs[0].handled, runs[0].added), (3, 2));
        assert_eq!((runs[0].changed, runs[0].retired), (0, 0));
    }

    #[test]
    fn a_read_that_failed_after_storing_is_partial_with_its_reason() {
        use crate::net::sync::FfiSyncErrorReason;
        let engine = PersistentEngine::in_memory().unwrap();
        let reads = PlatformReads::new();
        let kind = FfiSourceKind::AppleHealth;
        reads.begin(kind).unwrap();
        reads.note_outcomes(kind, &[stored("a")]);
        reads.note_removed(kind, 1);
        reads
            .finish(&engine.db, kind, Some(FfiSyncErrorReason::Storage), None, 1_790_000_000)
            .unwrap();

        let runs = job_run_history_of(&engine.db, BackgroundJob::HealthRead, 10).unwrap();
        assert_eq!(runs[0].outcome, RunOutcome::Partial);
        assert_eq!((runs[0].added, runs[0].retired), (1, 1));
        assert!(runs[0].ended_because.is_some());
    }

    #[test]
    fn a_read_is_listed_only_while_a_health_source_is_connected() {
        let engine = PersistentEngine::in_memory().unwrap();
        let none = rows(&engine, &LiveJobs::resting());
        assert!(none.iter().all(|r| r.job != BackgroundJob::HealthRead));
        engine
            .db
            .execute(
                "INSERT INTO library_sources (kind, enabled, added_at) VALUES ('health_connect', 1, 1)",
                [],
            )
            .unwrap();
        let some = rows(&engine, &LiveJobs::resting());
        let row = row(&some, BackgroundJob::HealthRead);
        assert_eq!(row.group, FfiJobGroup::SyncAndDownloads);
    }
}
