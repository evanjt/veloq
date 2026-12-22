//! Scenario: the background jobs each finish a run and say how it went, and
//! the app is closed and opened again before anyone looks.
//!
//! Expected behaviour: the screen read returns each job's last run with its
//! time, outcome and counts after the reopen, a second run of a job replaces
//! its first rather than adding a row, and a write that cannot land is logged
//! and leaves the caller running.

use super::{
    BackgroundJob, FfiRunEnd, JobRun, RunOutcome, job_run_history, job_runs, record_job_run,
};
use crate::persistence::PersistentEngine;
use crate::persistence::attempts::{JobKey, Release};
use crate::persistence::job_failures::{FfiJobFailureCount, FfiJobFailureReason};
use crate::persistence::screens::{catch_up_data_under, job_run_data, jobs_list_data};
use crate::persistence::start::FfiStartOutcome;

fn detection_run(finished_at: i64, handled: u32, added: u32, changed: u32) -> JobRun {
    JobRun {
        job: BackgroundJob::Detection,
        finished_at: crate::WholeNumber(finished_at),
        outcome: RunOutcome::Complete,
        handled,
        added,
        changed,
        retired: 0,
        failed: 0,
        ended_because: Some(FfiRunEnd::Finished),
        left: Some(0),
    }
}

fn elevation_run() -> JobRun {
    JobRun {
        job: BackgroundJob::ElevationBackfill,
        finished_at: crate::WholeNumber(1_791_000_500_000),
        outcome: RunOutcome::Partial,
        handled: 12,
        added: 0,
        changed: 9,
        retired: 2,
        failed: 1,
        ended_because: Some(FfiRunEnd::OutOfReach),
        left: Some(1),
    }
}

/// The jobs list, which carries each job's last run on its row.
fn read(engine: &PersistentEngine) -> crate::FfiJobsListData {
    jobs_list_data(&engine.db).expect("the screen read answers")
}

/// The last run of each job that has one, as the list's rows carry them.
fn runs_of(data: &crate::FfiJobsListData) -> Vec<&JobRun> {
    data.rows
        .iter()
        .filter_map(|row| row.last_run.as_ref())
        .collect()
}

/// The run the app finds under `job`, the token it names the job by.
fn run_of<'a>(data: &'a crate::FfiJobsListData, job: &str) -> Option<&'a JobRun> {
    runs_of(data).into_iter().find(|run| run.job.token() == job)
}

#[test]
fn recorded_runs_survive_a_reopen_and_a_second_run_replaces_the_first() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("jobs.db");
    let path = path.to_str().unwrap();

    {
        let engine = PersistentEngine::new(path).unwrap();
        record_job_run(
            &engine.db,
            &detection_run(1_791_000_000_000, 77, 3, 1),
            None,
        );
        record_job_run(&engine.db, &elevation_run(), None);
    }

    let engine = PersistentEngine::new(path).unwrap();
    let data = read(&engine);
    assert_eq!(runs_of(&data).len(), 2, "one row per job that has run");

    let detection = run_of(&data, "detection").expect("the detection run");
    assert_eq!(detection.finished_at, crate::WholeNumber(1_791_000_000_000));
    assert_eq!(
        detection.outcome,
        crate::persistence::job_runs::RunOutcome::Complete
    );
    assert_eq!(
        (
            detection.handled,
            detection.added,
            detection.changed,
            detection.retired,
            detection.failed
        ),
        (77, 3, 1, 0, 0)
    );

    let elevation = run_of(&data, "elevationBackfill").expect("the elevation run");
    assert_eq!(elevation.finished_at, crate::WholeNumber(1_791_000_500_000));
    assert_eq!(
        elevation.outcome,
        crate::persistence::job_runs::RunOutcome::Partial
    );
    assert_eq!(
        (
            elevation.handled,
            elevation.added,
            elevation.changed,
            elevation.retired,
            elevation.failed
        ),
        (12, 0, 9, 2, 1)
    );

    record_job_run(&engine.db, &detection_run(1_791_000_900_000, 5, 0, 0), None);
    let data = read(&engine);
    assert_eq!(
        runs_of(&data).len(),
        2,
        "a second run replaces, it does not add"
    );
    let detection = run_of(&data, "detection").unwrap();
    assert_eq!(detection.finished_at, crate::WholeNumber(1_791_000_900_000));
    assert_eq!(
        (detection.handled, detection.added, detection.changed),
        (5, 0, 0)
    );
    assert!(run_of(&data, "elevationBackfill").is_some());
}

#[test]
fn a_detection_run_recorded_with_its_start_reads_back_with_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    let started = 1_790_999_940_000;
    record_job_run(
        &engine.db,
        &detection_run(1_791_000_000_000, 77, 3, 1),
        Some(started),
    );
    let history = job_run_history(&engine.db, 10).expect("the history read answers");
    let [entry] = history.as_slice() else {
        panic!("one run, one history row, got {}", history.len());
    };
    assert_eq!(entry.job, BackgroundJob::Detection);
    assert_eq!(entry.started_at, Some(crate::WholeNumber(started)));
    assert_eq!(entry.finished_at, crate::WholeNumber(1_791_000_000_000));
}

#[test]
fn a_sign_out_takes_the_last_runs_with_the_library() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    record_job_run(&engine.db, &elevation_run(), None);
    assert_eq!(job_runs(&engine.db).unwrap().len(), 1);

    engine.clear().unwrap();
    assert!(
        job_runs(&engine.db).unwrap().is_empty(),
        "the next athlete to sign in does not inherit the last runs of a library that is gone"
    );
}

/// A stream series for `activity` that failed with `error` at `at_ms`.
fn fail_series(engine: &PersistentEngine, activity: &str, error: &str, at_ms: i64) {
    let key = JobKey::new("streams", &[activity, "watts"]);
    engine.claim_job(&key, at_ms - 1).unwrap();
    engine
        .release_job(
            &key,
            Release::failed(FfiStartOutcome::Started, Some(error)),
            at_ms,
        )
        .unwrap();
}

#[test]
fn a_run_that_spent_the_day_share_reads_back_why_it_ended_what_it_left_and_its_errors() {
    let engine = PersistentEngine::in_memory().unwrap();
    let started = 1_791_000_000_000;
    let finished = started + 90_000;
    fail_series(
        &engine,
        "before",
        "transport error: timed out",
        started - 5_000,
    );
    fail_series(
        &engine,
        "in-1",
        "transport error: timed out",
        started + 10_000,
    );
    fail_series(
        &engine,
        "in-2",
        "transport error: timed out",
        started + 20_000,
    );
    fail_series(&engine, "in-3", "decode error at byte 4", started + 30_000);
    fail_series(&engine, "after", "decode error at byte 4", finished + 5_000);
    record_job_run(
        &engine.db,
        &JobRun {
            job: BackgroundJob::StreamBackfill,
            finished_at: crate::WholeNumber(finished),
            outcome: RunOutcome::Deferred,
            handled: 63,
            added: 0,
            changed: 60,
            retired: 0,
            failed: 3,
            ended_because: Some(FfiRunEnd::DayShareSpent),
            left: Some(40),
        },
        Some(started),
    );
    let id = job_run_history(&engine.db, 1).unwrap()[0].id;

    let detail = job_run_data(&engine.db, id)
        .expect("the run read answers")
        .expect("the history holds the run");
    assert_eq!(detail.run.job, BackgroundJob::StreamBackfill);
    assert_eq!(detail.run.ended_because, Some(FfiRunEnd::DayShareSpent));
    assert_eq!(detail.run.left, Some(40));
    assert_eq!(detail.run.started_at, Some(crate::WholeNumber(started)));
    assert_eq!(detail.run.finished_at, crate::WholeNumber(finished));
    assert_eq!(detail.duration_ms, Some(crate::WholeNumber(90_000)));
    assert_eq!(
        (detail.run.handled, detail.run.changed, detail.run.failed),
        (63, 60, 3)
    );
    assert_eq!(
        detail.failures,
        vec![
            FfiJobFailureCount {
                reason: FfiJobFailureReason::Offline,
                activities: 2,
            },
            FfiJobFailureCount {
                reason: FfiJobFailureReason::UnreadableFile,
                activities: 1,
            },
        ],
        "the errors of the run's own window, by reason, and none from before or after it"
    );

    assert_eq!(
        job_run_data(&engine.db, crate::WholeNumber(id.0 + 1)).unwrap(),
        None,
        "an id the history does not hold reads as no run"
    );
}

#[test]
fn every_end_a_run_records_reads_back_the_same() {
    let engine = PersistentEngine::in_memory().unwrap();
    let ends = [
        FfiRunEnd::Finished,
        FfiRunEnd::DayShareSpent,
        FfiRunEnd::ServerWait,
        FfiRunEnd::Offline,
        FfiRunEnd::Stopped,
        FfiRunEnd::AppClosed,
        FfiRunEnd::OutOfReach,
    ]
    .into_iter()
    .chain(
        FfiJobFailureReason::ALL
            .into_iter()
            .map(|reason| FfiRunEnd::Error { reason }),
    );
    for (i, end) in ends.enumerate() {
        let finished_at = 1_791_000_000_000 + i as i64 * 1_000;
        record_job_run(
            &engine.db,
            &JobRun {
                ended_because: Some(end),
                left: Some(i as u32),
                ..detection_run(finished_at, 1, 0, 0)
            },
            Some(finished_at - 500),
        );
        let entry = job_run_history(&engine.db, 1).unwrap().remove(0);
        assert_eq!(
            (entry.ended_because, entry.left),
            (Some(end), Some(i as u32))
        );
        let last = job_runs(&engine.db).unwrap().remove(0);
        assert_eq!((last.ended_because, last.left), (Some(end), Some(i as u32)));
    }
}

/// The link's schema writes why a run ended in the shape serde gives it: a
/// plain end as its name, a failure as an object holding its reason.
#[test]
fn why_a_run_ended_reaches_the_link_in_the_shape_its_schema_declares() {
    assert_eq!(
        serde_json::to_value(FfiRunEnd::DayShareSpent).unwrap(),
        serde_json::json!("dayShareSpent")
    );
    assert_eq!(
        serde_json::to_value(FfiRunEnd::OutOfReach).unwrap(),
        serde_json::json!("outOfReach")
    );
    assert_eq!(
        serde_json::to_value(FfiRunEnd::Error {
            reason: FfiJobFailureReason::UnreadableFile
        })
        .unwrap(),
        serde_json::json!({ "error": { "reason": "unreadableFile" } })
    );
}

/// Stores `count` activities that each owe a stream series: a track and the
/// metrics the queue prices them by.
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

/// Scenario: the backup page asks what an upgrade's catch-up still owes.
///
/// Expected behaviour: a library with nothing owed has no catch-up section, a
/// library owing downloads reports the share still to come, and the days follow
/// the pace it is given: a day's worth fits today and more takes whole days.
#[test]
fn the_catch_up_read_is_absent_with_nothing_owed_and_counts_what_is_owed() {
    use crate::net::governor::{Allowance, UPGRADE_CATCH_UP_PER_DAY};

    let slow = Allowance {
        per_fifteen_minutes: None,
        per_day: Some(UPGRADE_CATCH_UP_PER_DAY),
    };
    let today = (slow.per_day, 0);
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(
        catch_up_data_under(&engine.db, slow, today, false).unwrap(),
        None
    );

    owe_streams(&engine, 4);
    let held = crate::persistence::originals::keep_original(
        &engine.db,
        "owed-0",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &[1, 2, 3],
        1,
    );
    assert!(held.is_ok());
    engine
        .db
        .execute("DELETE FROM gps_tracks WHERE activity_id = 'owed-0'", [])
        .unwrap();

    let data = catch_up_data_under(&engine.db, slow, today, false)
        .unwrap()
        .expect("three activities are still owed");
    assert_eq!((data.total, data.owed), (4, 3));
    assert_eq!(data.lossless_percent, 25);
    assert_eq!(data.per_day, Some(UPGRADE_CATCH_UP_PER_DAY));
    assert_eq!(data.days_left, None, "six requests fit in today's hundred");
    assert!(data.can_go_faster);
    assert!(data.bytes > 0.0, "owed downloads are priced");

    let drawn = catch_up_data_under(&engine.db, slow, (slow.per_day, 98), false)
        .unwrap()
        .unwrap();
    assert_eq!(
        drawn.days_left,
        Some(2),
        "two requests left today, four more after"
    );

    let faster = Allowance {
        per_day: Some(800),
        ..slow
    };
    let data = catch_up_data_under(&engine.db, faster, (faster.per_day, 0), true)
        .unwrap()
        .unwrap();
    assert!(!data.can_go_faster, "already at the install's own share");
    assert_eq!(data.per_day, Some(800));

    let lifted = Allowance {
        per_fifteen_minutes: Some(2_000),
        per_day: None,
    };
    let data = catch_up_data_under(&engine.db, lifted, (None, 0), false)
        .unwrap()
        .unwrap();
    assert_eq!((data.per_day, data.days_left), (None, None));
    assert!(
        !data.can_go_faster,
        "a personal key's lifted cap is not slowed"
    );
}
