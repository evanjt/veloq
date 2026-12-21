//! Scenario: the background jobs each finish a run and say how it went, and
//! the app is closed and opened again before anyone looks.
//!
//! Expected behaviour: the screen read returns each job's last run with its
//! time, outcome and counts after the reopen, a second run of a job replaces
//! its first rather than adding a row, and a write that cannot land is logged
//! and leaves the caller running.

use super::{BackgroundJob, JobRun, RunOutcome, job_run_history, job_runs, record_job_run};
use crate::persistence::PersistentEngine;
use crate::persistence::screens::{catch_up_data_under, jobs_list_data};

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
