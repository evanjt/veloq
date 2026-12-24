//! Scenario: the jobs list reads every engine job in one row shape, from the
//! state each job keeps while it runs and the counts the library owes, rather
//! than the screen assembling rows from loose facts.
//!
//! Expected behaviour: each job has exactly one row, the state and the wait
//! follow what holds the job now, and the read runs the same statements on a
//! library of ten activities as on one of a thousand.

use crate::poison::Recover;
use std::sync::Mutex;

use super::{Counted, FfiJobGroup, FfiJobRow, FfiJobState, FfiJobWait, LiveJobs};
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
    assert_eq!(sorted, BackgroundJob::ALL.to_vec());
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
        (LibraryUpkeep, PartRepair),
        (LibraryUpkeep, PartRederive),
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
        FfiControlReason, FfiJobControl, FfiJobRow, FfiJobState, FfiJobWait, LiveJobs, OwedWork,
        PassNow, job_rows,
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
    fn the_original_files_download_offers_pause_and_reads_held_once_paused() {
        let owed = owing(|o| o.originals = 3);
        let rows = rows_of(&LiveJobs::resting(), &owed, &[]);
        assert!(offered(&rows, BackgroundJob::OriginalFiles).contains(&FfiJobControl::Pause));

        let paused = owing(|o| {
            o.originals = 3;
            o.originals_paused = true;
        });
        let rows = rows_of(&LiveJobs::resting(), &paused, &[]);
        let row = row_of(&rows, BackgroundJob::OriginalFiles);
        assert_eq!(row.state, FfiJobState::Held);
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
    fn the_offline_map_download_reads_running_and_offers_no_stop() {
        let live = LiveJobs {
            offline_map: true,
            ..LiveJobs::resting()
        };
        let row = row_of(&live, &OwedWork::none(), BackgroundJob::OfflineMap);
        assert_eq!(row.state, FfiJobState::Running);
        assert!(row.controls.is_empty());
    }
}

/// The engine's thread-spawning passes by thread name, each either a job in
/// the registry or named here as work that is not a job, with why. A pass
/// spawned under a name this list does not hold fails the test below, so the
/// next job cannot start outside the registry.
const THREAD_NAMES: &[(&str, Option<BackgroundJob>)] = &[
    ("veloq-elev", Some(BackgroundJob::ElevationBackfill)),
    ("veloq-upload", None), // one recording's foreground upload, inside the queue's row
    ("veloq-upsched", Some(BackgroundJob::RecordingUpload)),
    ("veloq-open", None),      // engine open
    ("garmin-swap", None),     // credential swap
    ("garmin-autoswap", None), // credential swap
    ("veloq-dayroll", None),   // one day's figures
    ("veloq-ridescore", None), // one ride's figures
    ("veloq-curvefigs", None), // derived figures behind a screen
    ("veloq-link-scan", None), // link scan of a file
    ("veloq-wakes", None),     // timer thread
    ("veloq-dem-seed", None),  // terrain beside the offline map
    ("veloq-seed", Some(BackgroundJob::OfflineMap)),
    ("veloq-scan", Some(BackgroundJob::CollectionImport)),
    ("veloq-import", Some(BackgroundJob::CollectionImport)),
    ("veloq-repair", Some(BackgroundJob::PartRepair)),
    ("veloq-cond", None), // section conditioning inside detection
    ("veloq-garmin", Some(BackgroundJob::GarminPull)),
    ("veloq-rederive", Some(BackgroundJob::PartRederive)),
    ("veloq-ground", Some(BackgroundJob::NewGround)),
    ("veloq-group", None), // a grouping preview, read only
    ("veloq-rebuild", Some(BackgroundJob::Cutover)),
    ("veloq-gps", Some(BackgroundJob::TrackDownload)),
    ("veloq-gps-fetch", Some(BackgroundJob::TrackDownload)),
    ("veloq-climb", None), // derived figures behind a screen
    ("veloq-temp", Some(BackgroundJob::TemperatureBackfill)),
    ("veloq-backup", Some(BackgroundJob::Backup)),
    ("veloq-export", Some(BackgroundJob::GpxExport)),
    ("veloq-clear", None), // the athlete's wipe
    ("veloq-du", None),    // a disk usage read
    ("veloq-cutover", Some(BackgroundJob::Cutover)),
    ("veloq-preview", None), // a preview, read only
    ("veloq-record", Some(BackgroundJob::Backup)),
    ("veloq-exp-hash", None), // a hash for the link
    ("veloq-ckpt", Some(BackgroundJob::Detection)),
    ("veloq-regroup", Some(BackgroundJob::RouteGrouping)),
    ("veloq-deeptiles", Some(BackgroundJob::HeatmapTiles)),
    ("veloq-tiles", Some(BackgroundJob::HeatmapTiles)),
    ("veloq-tileretry", Some(BackgroundJob::HeatmapTiles)),
    ("veloq-detect", Some(BackgroundJob::Detection)),
    ("veloq-save", Some(BackgroundJob::Detection)),
    ("veloq-echo", None), // detection's own helper read
    ("veloq-libcheck", Some(BackgroundJob::LibraryCheck)),
    ("veloq-libcheck2", Some(BackgroundJob::LibraryCheck)),
    ("veloq-lines", None), // derived lines behind a screen
    ("veloq-originals", Some(BackgroundJob::OriginalFiles)),
    ("veloq-reencode", Some(BackgroundJob::OriginalFiles)),
    ("veloq-gmn-orig", Some(BackgroundJob::OriginalFiles)),
    ("veloq-streams", Some(BackgroundJob::StreamBackfill)),
    ("veloq-resume", None),    // timer thread
    ("veloq-wake-res", None),  // timer thread
    ("veloq-ret-pairs", None), // a map read
    ("veloq-sweep", None),     // the sweep after an activity leaves
    ("veloq-spools", None),    // launch sweep of spools a killed process left
    ("veloq-carry", None),     // the catalogue copy after a rebuild, owed in schema_info
];

fn spawned_thread_names(dir: &std::path::Path, found: &mut std::collections::BTreeSet<String>) {
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            if path.file_name().is_some_and(|name| name != "tests") {
                spawned_thread_names(&path, found);
            }
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            let text = std::fs::read_to_string(&path).unwrap();
            for call in ["spawn_named(\"", "spawn_background(\""] {
                for (at, _) in text.match_indices(call) {
                    let rest = &text[at + call.len()..];
                    if let Some(end) = rest.find('"') {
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
    for (name, job) in THREAD_NAMES {
        if let Some(job) = job {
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
                &crate::persistence::sections::identity::SectionChangeCounts::default(),
                1,
                1_000,
                false,
            );
        },
        BackgroundJob::ElevationBackfill => |conn| {
            crate::net::elevation_backfill::record_run(
                conn,
                &crate::net::elevation_backfill::BackfillRun::Failed("transport error".into()),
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
                1_000,
            );
        },
        BackgroundJob::TemperatureBackfill => |conn| {
            crate::net::import::rebuild::temperature::record_run(conn, 3, 2, 1, 1_000);
        },
        BackgroundJob::PartRederive => |conn| {
            crate::net::import::rebuild::rederive::record_run(
                conn,
                true,
                &["i1".to_string()],
                &[],
                &[],
                1_000,
            );
        },
        BackgroundJob::Sync => |conn| {
            crate::net::sync::write_sync_end(
                conn,
                crate::net::sync::EndedSync {
                    started_ms: 1_000,
                    cause: crate::persistence::job_runs::SyncCause::Pull,
                    bodies_at_start: None,
                    bodies_changed: 2,
                    outcome: RunOutcome::Complete,
                    ended_because: FfiRunEnd::Finished,
                },
            );
        },
        BackgroundJob::OriginalFiles => |conn| {
            crate::net::original_backfill::record_run(
                conn,
                5,
                &crate::net::original_backfill::Applied { kept: 2, absent: 1 },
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
                },
            );
        },
        BackgroundJob::CollectionImport => |conn| {
            crate::net::import::record_import_run(
                conn,
                &Ok(crate::net::import::Progress::default()),
                Some(1_000),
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
                    crate::net::upload_recording::FfiUploadOutcome::Uploaded,
                    crate::net::upload_recording::FfiUploadOutcome::Network,
                ],
            );
        },
        BackgroundJob::HeatmapTiles => |conn| {
            crate::persistence::tiles::pass::record_tile_run(
                conn,
                1_000,
                crate::persistence::tiles::pass::TileRun {
                    planned: 40,
                    drawn: 40,
                    unreadable: 0,
                    undrawn: 0,
                    cancelled: false,
                },
            );
        },
        BackgroundJob::NewGround => |conn| {
            crate::persistence::new_ground::record_run(conn, 1_000, 7);
        },
        BackgroundJob::OfflineMap => |conn| {
            crate::basemap::preseed::record_ground_run(
                conn,
                1_000,
                12,
                &crate::basemap::preseed::SeedOutcome::default(),
            );
        },
        BackgroundJob::RouteGrouping => |conn| {
            crate::persistence::regroup::record_regroup_run(
                conn,
                &crate::persistence::regroup::GroupRun {
                    key: crate::persistence::job_runs::RunKey::mint(),
                    started_at: 1_000,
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
                Ok(12),
            );
        },
    }
}

/// Scenario: every background job comes to the end of a run.
///
/// Expected behaviour: each one leaves a run in its history saying why it
/// ended, so its page lists it and the run opens to its detail.
#[test]
fn every_job_records_a_run_at_its_end_with_why_it_ended() {
    use crate::persistence::job_runs::{job_run_history_of, job_runs};
    use crate::persistence::screens::job_run_data;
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
    }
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
        assert_eq!(stream.state, FfiJobState::Held);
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
        assert_eq!(stream.state, FfiJobState::Held);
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
        assert_eq!(stream.state, FfiJobState::Held);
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
        assert_eq!(stream.state, FfiJobState::Held);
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
        &crate::persistence::sections::identity::SectionChangeCounts::default(),
        0,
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
