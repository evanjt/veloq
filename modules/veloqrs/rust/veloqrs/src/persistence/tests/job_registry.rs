//! Scenario: the jobs list reads every engine job in one row shape, from the
//! state each job keeps while it runs and the counts the library owes, rather
//! than the screen assembling rows from loose facts.
//!
//! Expected behaviour: each job has exactly one row, the state and the wait
//! follow what holds the job now, and the read runs the same statements on a
//! library of ten activities as on one of a thousand.

use crate::poison::Recover;
use std::sync::Mutex;

use super::{Counted, FfiJobRow, FfiJobState, FfiJobWait, LiveJobs};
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
    assert_eq!(jobs, BackgroundJob::ALL.to_vec());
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
