//! Scenario: the background jobs each finish a run and say how it went, and
//! the app is closed and opened again before anyone looks.
//!
//! Expected behaviour: the screen read returns each job's last run with its
//! time, outcome and counts after the reopen, a second run of a job replaces
//! its first rather than adding a row, and a write that cannot land is logged
//! and leaves the caller running.

use super::{BackgroundJob, JobRun, RunOutcome, job_run_history, job_runs, record_job_run};
use crate::persistence::PersistentEngine;
use crate::persistence::job_registry::FfiJobState;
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

/// What waits for `job` on the jobs list.
fn owed_of(engine: &PersistentEngine, job: BackgroundJob) -> u32 {
    read(engine)
        .rows
        .iter()
        .find(|row| row.job == job)
        .expect("the list has a row for every job")
        .owed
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fresh_library_has_no_runs_and_nothing_owed() {
    let engine = PersistentEngine::in_memory().unwrap();
    let data = read(&engine);
    assert!(runs_of(&data).is_empty());
    assert_eq!(owed_of(&engine, BackgroundJob::Detection), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_read_carries_the_activities_detection_has_not_seen() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .add_activities_batch(vec![
            (
                "ride-a".to_string(),
                vec![
                    crate::GpsPoint::new(46.0, 7.0),
                    crate::GpsPoint::new(46.001, 7.0),
                ],
                "Ride".to_string(),
            ),
            (
                "ride-b".to_string(),
                vec![
                    crate::GpsPoint::new(46.0, 7.1),
                    crate::GpsPoint::new(46.001, 7.1),
                ],
                "Ride".to_string(),
            ),
        ])
        .unwrap();
    assert_eq!(owed_of(&engine, BackgroundJob::Detection), 2);

    engine
        .save_processed_activity_ids(&["ride-a".to_string()])
        .unwrap();
    assert_eq!(owed_of(&engine, BackgroundJob::Detection), 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_job_and_outcome_round_trips_through_its_token() {
    let engine = PersistentEngine::in_memory().unwrap();
    let jobs = [
        (BackgroundJob::Detection, "detection"),
        (BackgroundJob::ElevationBackfill, "elevationBackfill"),
        (BackgroundJob::StreamBackfill, "streamBackfill"),
        (BackgroundJob::Cutover, "cutover"),
    ];
    let outcomes = [
        (RunOutcome::Complete, "complete"),
        (RunOutcome::Partial, "partial"),
        (RunOutcome::Failed, "failed"),
        (RunOutcome::Paused, "paused"),
    ];
    for ((job, _), (outcome, _)) in jobs.iter().zip(outcomes.iter()) {
        record_job_run(
            &engine.db,
            &JobRun {
                job: *job,
                finished_at: crate::WholeNumber(1),
                outcome: *outcome,
                handled: 0,
                added: 0,
                changed: 0,
                retired: 0,
                failed: 0,
            },
            None,
        );
    }
    let stored = job_runs(&engine.db).unwrap();
    assert_eq!(
        stored.len(),
        4,
        "the table never holds more than one row per job"
    );
    let data = read(&engine);
    for ((_, job), (_, outcome)) in jobs.iter().zip(outcomes.iter()) {
        assert_eq!(run_of(&data, job).unwrap().outcome.token(), *outcome);
    }

    record_job_run(
        &engine.db,
        &JobRun {
            outcome: RunOutcome::Stopped,
            ..detection_run(2, 0, 0, 0)
        },
        None,
    );
    assert_eq!(
        run_of(&read(&engine), "detection").unwrap().outcome,
        RunOutcome::Stopped
    );
}

/// Scenario: a newer build recorded a run under a job or an outcome this build
/// has no name for, and the athlete went back to this build.
///
/// Expected behaviour: the read leaves that row out and still answers with
/// every run it can name, rather than failing the whole screen.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_this_build_cannot_name_is_left_out_of_the_read() {
    let engine = PersistentEngine::in_memory().unwrap();
    record_job_run(&engine.db, &elevation_run(), None);
    for (job, outcome) in [("detection", "abandoned"), ("rebalance", "complete")] {
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO job_runs
                     (job, finished_at, outcome, handled, added, changed, retired, failed)
                 VALUES (?, 1, ?, 0, 0, 0, 0, 0)",
                rusqlite::params![job, outcome],
            )
            .unwrap();
    }

    let runs = job_runs(&engine.db).expect("the read answers");

    assert_eq!(runs, vec![elevation_run()]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_token_names_its_own_job_and_outcome() {
    for job in BackgroundJob::ALL {
        assert_eq!(BackgroundJob::from_token(job.token()), Some(job));
    }
    for outcome in RunOutcome::ALL {
        assert_eq!(RunOutcome::from_token(outcome.token()), Some(outcome));
    }
    assert_eq!(BackgroundJob::from_token("Detection"), None);
    assert_eq!(RunOutcome::from_token(""), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_write_that_cannot_land_leaves_the_job_running() {
    // A connection with no schema at all: the insert fails on the missing
    // table, and the caller is a job that must carry on regardless.
    let bare = rusqlite::Connection::open_in_memory().unwrap();
    record_job_run(&bare, &elevation_run(), None);
    assert!(job_runs(&bare).is_err());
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

/// Scenario: the range confirm needs the days a widened range takes before any
/// download is queued, so the read carries the daily share itself.
///
/// Expected behaviour: the share is the backfill allowance's daily cap, on an empty library too.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_jobs_list_says_a_pass_recount_is_running_only_while_its_guard_is_held() {
    let recounting = |engine: &PersistentEngine| {
        crate::persistence::screens::jobs_list_data(&engine.db)
            .unwrap()
            .rows
            .iter()
            .any(|row| row.job == BackgroundJob::PassRecount && row.state == FfiJobState::Running)
    };
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("recount.db");
    let path = path.to_str().unwrap();
    let engine = PersistentEngine::new(path).unwrap();
    assert!(!recounting(&engine));

    let running = crate::persistence::sections::pass_rule::RecountRunning::begin(path);
    assert!(recounting(&engine));

    let other = tempfile::tempdir().unwrap();
    let other_path = other.path().join("other.db");
    let other_engine = PersistentEngine::new(other_path.to_str().unwrap()).unwrap();
    assert!(
        !recounting(&other_engine),
        "another library's recount is not this one's"
    );

    drop(running);
    assert!(!recounting(&engine));
}

fn staged(engine: &PersistentEngine) -> Option<crate::FfiStagedHistory> {
    crate::persistence::screens::jobs_list_data(&engine.db)
        .unwrap()
        .staged_history
}

fn seed_track(engine: &PersistentEngine, id: &str, state: u8) {
    engine
        .db
        .execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES (?1, 'Ride', 0, 0, 0, 0, 1)",
            [id],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
             VALUES (?1, X'00', 0, ?2)",
            rusqlite::params![id, i64::from(state)],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

fn store_diff(engine: &PersistentEngine, payload: &str) {
    engine
        .set_setting(crate::persistence::cutover::CUTOVER_DIFF_KEY, payload)
        .unwrap();
}

/// Scenario: a cut was promoted over the newest slice, its diff carries no
/// counts yet and some tracks still wait for elevation.
///
/// Expected behaviour: the read reports the decided tracks out of all the
/// tracks the download can ask about, and nothing once the counts are written
/// or the queue is empty.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_staged_cut_reports_the_history_still_joining() {
    use crate::persistence::{ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNKNOWN};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("staged.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();

    assert_eq!(staged(&engine), None, "no cut, no progress");

    seed_track(&engine, "a1", ELEVATION_STATE_FETCHED);
    seed_track(&engine, "a2", ELEVATION_STATE_FETCHED);
    seed_track(&engine, "a3", ELEVATION_STATE_UNKNOWN);
    seed_track(&engine, "a4", ELEVATION_STATE_UNKNOWN);
    seed_track(&engine, "demo-1", ELEVATION_STATE_UNKNOWN);

    store_diff(&engine, r#"{"token":"t","counts":null}"#);
    assert_eq!(
        staged(&engine),
        Some(crate::FfiStagedHistory {
            done: 2,
            total: 4,
            days_to_finish: None
        })
    );

    store_diff(&engine, r#"{"token":"t"}"#);
    assert_eq!(
        staged(&engine),
        Some(crate::FfiStagedHistory {
            done: 2,
            total: 4,
            days_to_finish: None
        }),
        "an absent counts key reads as owed too"
    );

    store_diff(
        &engine,
        r#"{"token":"t","counts":{"current":1,"new":0,"changed":0,"gone":0}}"#,
    );
    assert_eq!(staged(&engine), None, "counts written");

    store_diff(&engine, r#"{"token":"t","counts":null}"#);
    engine
        .db
        .execute("UPDATE gps_tracks SET elevation_state = 1", [])
        .unwrap();
    assert_eq!(staged(&engine), None, "nothing owed");
}

/// Scenario: a staged cut with more tracks owed than one day's backfill share.
///
/// Expected behaviour: the staged history names the whole days the queue takes
/// on the daily share, and none when the queue fits in a day.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_staged_cut_names_the_days_its_history_needs() {
    use crate::persistence::{ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNKNOWN};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("staged_days.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    store_diff(&engine, r#"{"token":"t","counts":null}"#);

    seed_track(&engine, "ready", ELEVATION_STATE_FETCHED);
    let share = crate::net::governor::BACKFILL_ALLOWANCE.per_day.unwrap();
    for n in 0..=share {
        seed_track(&engine, &format!("owed-{n}"), ELEVATION_STATE_UNKNOWN);
    }
    let staged = staged(&engine).unwrap();
    assert_eq!(staged.done, 1);
    assert_eq!(staged.total, share + 2);
    assert_eq!(staged.days_to_finish, Some(2));
}

/// Scenario: the upgrade day's share of 1,500 is in force and the athlete
/// widens the range by 1,501 activities.
///
/// Expected behaviour: the range's day count is two, counted against the
/// day's 1,500, and a day with 1,000 drawn counts three.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_upgrade_day_share_is_what_the_read_and_the_range_count_against() {
    use crate::net::governor::{Allowance, UPGRADE_DAY_BACKFILL_SHARE};
    use crate::persistence::screens::history_range_estimate_under;

    let engine = PersistentEngine::in_memory().unwrap();
    let allowance = Allowance {
        per_fifteen_minutes: None,
        per_day: Some(800),
    };
    let today = (Some(UPGRADE_DAY_BACKFILL_SHARE), 0);
    engine
        .set_setting(
            crate::net::sync::ACTIVITY_YEAR_COUNTS_KEY,
            r#"{"2025":1501}"#,
        )
        .unwrap();
    let range =
        history_range_estimate_under(&engine.db, "2025-01-01", "2026-01-01", allowance, today)
            .unwrap();
    assert_eq!(range.count, 1_501);
    assert_eq!(range.days, Some(2));
    let drawn = history_range_estimate_under(
        &engine.db,
        "2025-01-01",
        "2026-01-01",
        allowance,
        (Some(1_500), 1_000),
    )
    .unwrap();
    assert_eq!(drawn.days, Some(3));
}

fn logged_ids(engine: &PersistentEngine) -> Vec<i64> {
    let mut stmt = engine
        .db
        .prepare("SELECT finished_at FROM job_run_log ORDER BY finished_at")
        .unwrap();
    stmt.query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_history_keeps_the_newest_runs_and_drops_the_oldest() {
    use super::HISTORY_ROWS;
    let engine = PersistentEngine::in_memory().unwrap();
    let start = 1_791_000_000_000;
    for n in 0..=HISTORY_ROWS {
        record_job_run(&engine.db, &detection_run(start + n * 1_000, 1, 0, 0), None);
    }
    let kept = logged_ids(&engine);
    assert_eq!(kept.len() as i64, HISTORY_ROWS);
    assert_eq!(kept.first(), Some(&(start + 1_000)), "the first run went");
    assert_eq!(kept.last(), Some(&(start + HISTORY_ROWS * 1_000)));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_history_drops_a_run_older_than_its_window() {
    use super::HISTORY_DAYS;
    let engine = PersistentEngine::in_memory().unwrap();
    let now = 1_791_000_000_000;
    let day = 86_400_000;
    record_job_run(
        &engine.db,
        &detection_run(now - (HISTORY_DAYS + 1) * day, 1, 0, 0),
        None,
    );
    record_job_run(
        &engine.db,
        &detection_run(now - (HISTORY_DAYS - 1) * day, 1, 0, 0),
        None,
    );
    record_job_run(&engine.db, &detection_run(now, 1, 0, 0), None);
    assert_eq!(
        logged_ids(&engine),
        vec![now - (HISTORY_DAYS - 1) * day, now],
        "the run past the window is gone, the one inside it stays"
    );
}

/// Scenario: a newer build logged a run under a job, an outcome or a cause
/// this build has no name for.
///
/// Expected behaviour: the history leaves that row out and lists the rest.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_logged_run_this_build_cannot_name_is_left_out_of_the_history() {
    let engine = PersistentEngine::in_memory().unwrap();
    record_job_run(&engine.db, &elevation_run(), None);
    for (job, outcome, cause) in [
        ("rebalance", "complete", None),
        ("detection", "abandoned", None),
        ("sync", "complete", Some("carrier pigeon")),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO job_run_log (job, finished_at, outcome, added, cause)
                 VALUES (?, 1, ?, 1, ?)",
                rusqlite::params![job, outcome, cause],
            )
            .unwrap();
    }
    let history = super::job_run_history(&engine.db, 50).expect("the read answers");
    let jobs: Vec<_> = history.iter().map(|entry| entry.job).collect();
    assert_eq!(jobs, vec![BackgroundJob::ElevationBackfill]);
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
