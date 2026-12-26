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
use crate::persistence::job_failures::{FfiJobFailureCount, FfiJobFailureReason};
use crate::persistence::screens::{catch_up_data_under, job_run_data, jobs_list_data};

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
    let reason = crate::persistence::job_failures::reason_of(None, Some(error));
    engine
        .db
        .execute(
            "INSERT INTO activity_stream_backfill (activity_id, attempts, updated_at, failure)
             VALUES (?1, 1, ?2, ?3)",
            rusqlite::params![activity, at_ms / 1000, reason.token()],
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
                ..detection_run(finished_at, 1, 0, 1)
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

/// The originals' own day figure with nothing drawn, for a catch-up read that
/// has no originals owed.
const ORIGINALS_IDLE: (u32, u32) = (80, 0);

/// Scenario: only original files are owed and today's originals share is spent.
///
/// Expected behaviour: the days left follow the originals' own daily figure and
/// not the backfill's, and the pace line shows that figure, so a library owing
/// files for a week does not read two days.
#[test]
fn the_catch_up_days_follow_the_originals_own_pace_when_only_originals_are_owed() {
    use crate::net::governor::{Allowance, BACKFILL_ALLOWANCE};

    let engine = PersistentEngine::in_memory().unwrap();
    owe_streams(&engine, 4);
    engine.db.execute("DELETE FROM gps_tracks", []).unwrap();
    let backfill = Allowance {
        per_fifteen_minutes: None,
        per_day: BACKFILL_ALLOWANCE.per_day,
    };
    let data = catch_up_data_under(&engine.db, backfill, (backfill.per_day, 0), false, (2, 2))
        .unwrap()
        .expect("four originals are owed");
    assert_eq!(data.owed, 4);
    assert_eq!(data.per_day, Some(2));
    assert_eq!(data.days_left, Some(3), "none left today, then two a day");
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
        catch_up_data_under(&engine.db, slow, today, false, ORIGINALS_IDLE).unwrap(),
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

    let data = catch_up_data_under(&engine.db, slow, today, false, ORIGINALS_IDLE)
        .unwrap()
        .expect("three activities are still owed");
    assert_eq!((data.total, data.owed), (4, 3));
    assert_eq!(data.lossless_percent, 25);
    assert_eq!(data.per_day, Some(UPGRADE_CATCH_UP_PER_DAY));
    assert_eq!(data.days_left, None, "six requests fit in today's hundred");
    assert!(data.can_go_faster);
    assert!(data.bytes > 0.0, "owed downloads are priced");

    let drawn = catch_up_data_under(&engine.db, slow, (slow.per_day, 98), false, ORIGINALS_IDLE)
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
    let data = catch_up_data_under(
        &engine.db,
        faster,
        (faster.per_day, 0),
        true,
        ORIGINALS_IDLE,
    )
    .unwrap()
    .unwrap();
    assert!(!data.can_go_faster, "already at the install's own share");
    assert_eq!(data.per_day, Some(800));

    let lifted = Allowance {
        per_fifteen_minutes: Some(2_000),
        per_day: None,
    };
    let data = catch_up_data_under(&engine.db, lifted, (None, 0), false, ORIGINALS_IDLE)
        .unwrap()
        .unwrap();
    assert_eq!((data.per_day, data.days_left), (None, None));
    assert!(
        !data.can_go_faster,
        "a personal key's lifted cap is not slowed"
    );
}

/// Scenario: one run writes its history row three times under its key, as a
/// download's conditioning runs and a regroup's passes do, the second with
/// the earliest start and the last with the newest counts.
/// Expected behaviour: the history holds one row for the run, with the
/// earliest start and the last write's counts, finish and end.
#[test]
fn a_run_written_again_under_its_key_is_one_row_with_its_earliest_start() {
    use super::{RunKey, record_keyed_job_run, run_keys_of};
    let engine = PersistentEngine::in_memory().unwrap();
    let key = RunKey::mint();
    record_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_100_000, 4, 1, 0),
        Some(1_791_000_050_000),
        &key,
    );
    record_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_200_000, 6, 1, 1),
        Some(1_791_000_000_000),
        &key,
    );
    record_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_300_000, 9, 2, 1),
        None,
        &key,
    );
    let other = RunKey::mint();
    assert_ne!(other, key, "two runs never share a key");
    record_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_400_000, 1, 0, 0),
        None,
        &other,
    );

    assert_eq!(
        run_keys_of(&engine.db, BackgroundJob::Detection).unwrap(),
        vec![
            Some(key.as_str().to_string()),
            Some(other.as_str().to_string())
        ],
        "one row a run"
    );
    let history = job_run_history(&engine.db, 10).unwrap();
    let run = history
        .iter()
        .find(|entry| entry.finished_at == crate::WholeNumber(1_791_000_300_000))
        .expect("the run's row carries its last finish");
    assert_eq!(run.started_at, Some(crate::WholeNumber(1_791_000_000_000)));
    assert_eq!((run.handled, run.added, run.changed), (9, 2, 1));
}

/// Scenario: a run's counts are known only after it finished, and are written
/// to its row through its key.
/// Expected behaviour: the history holds one row for the run with the start and
/// finish it had, the new counts, and the job's last-run row says the same.
#[test]
fn a_run_settled_through_its_key_keeps_its_start_and_finish() {
    use super::{RunKey, record_keyed_job_run, settle_keyed_job_run};
    let engine = PersistentEngine::in_memory().unwrap();
    let key = RunKey::mint();
    record_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_100_000, 0, 0, 0),
        Some(1_791_000_000_000),
        &key,
    );

    settle_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_100_000, 7, 2, 3),
        Some(1_791_000_000_000),
        &key,
    );

    let history = job_run_history(&engine.db, 10).unwrap();
    let [run] = history.as_slice() else {
        panic!("the run reads once, not {} times", history.len());
    };
    assert_eq!(run.started_at, Some(crate::WholeNumber(1_791_000_000_000)));
    assert_eq!(run.finished_at, crate::WholeNumber(1_791_000_100_000));
    assert_eq!((run.handled, run.added, run.changed), (7, 2, 3));
    let last = job_runs(&engine.db).unwrap().remove(0);
    assert_eq!((last.handled, last.added, last.changed), (7, 2, 3));
}

/// Scenario: a later run of the job replaced the last-run row before the
/// earlier run's counts were settled.
/// Expected behaviour: the earlier run's history row takes the counts and the
/// last-run row stays the later run's.
#[test]
fn settling_an_earlier_run_leaves_the_last_run_row_of_a_later_one() {
    use super::{RunKey, record_keyed_job_run, settle_keyed_job_run};
    let engine = PersistentEngine::in_memory().unwrap();
    let key = RunKey::mint();
    record_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_100_000, 0, 0, 0),
        Some(1_791_000_000_000),
        &key,
    );
    record_job_run(
        &engine.db,
        &detection_run(1_791_000_900_000, 1, 1, 0),
        Some(1_791_000_800_000),
    );

    settle_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_100_000, 7, 2, 3),
        Some(1_791_000_000_000),
        &key,
    );

    let history = job_run_history(&engine.db, 10).unwrap();
    assert_eq!(history.len(), 2);
    let earlier = history
        .iter()
        .find(|entry| entry.finished_at == crate::WholeNumber(1_791_000_100_000))
        .unwrap();
    assert_eq!((earlier.handled, earlier.added), (7, 2));
    let last = job_runs(&engine.db).unwrap().remove(0);
    assert_eq!(last.finished_at, crate::WholeNumber(1_791_000_900_000));
    assert_eq!((last.handled, last.added), (1, 1));
}

/// Scenario: trimming took the run's history row before its counts were
/// settled.
/// Expected behaviour: one row is written, with the run's original times.
#[test]
fn settling_a_trimmed_run_writes_one_row_with_its_original_times() {
    use super::{RunKey, record_keyed_job_run, settle_keyed_job_run};
    let engine = PersistentEngine::in_memory().unwrap();
    let key = RunKey::mint();
    record_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_100_000, 0, 0, 0),
        Some(1_791_000_000_000),
        &key,
    );
    engine.db.execute("DELETE FROM job_run_log", []).unwrap();

    settle_keyed_job_run(
        &engine.db,
        &detection_run(1_791_000_100_000, 7, 2, 3),
        Some(1_791_000_000_000),
        &key,
    );

    let history = job_run_history(&engine.db, 10).unwrap();
    let [run] = history.as_slice() else {
        panic!("one row, not {}", history.len());
    };
    assert_eq!(run.started_at, Some(crate::WholeNumber(1_791_000_000_000)));
    assert_eq!(run.finished_at, crate::WholeNumber(1_791_000_100_000));
    assert_eq!(run.handled, 7);
}

/// A section cut on a line running north, each member passing the whole of it.
fn cut_through(members: &[&str]) -> tracematch::FrequentSection {
    use tracematch::{Direction, GpsPoint, SectionPortion};
    let line: Vec<GpsPoint> = (0..40)
        .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.000_1, 7.0))
        .collect();
    let distance = tracematch::matching::calculate_route_distance(&line);
    let end = (line.len() - 1) as u32;
    tracematch::FrequentSection {
        id: "raw".to_string(),
        name: None,
        sport_type: "Ride".to_string(),
        distance_meters: distance,
        point_density: vec![members.len() as u32; line.len()],
        representative_activity_id: members[0].to_string(),
        representative_range: Some((0, end)),
        representative_reversed: false,
        polyline: line,
        activity_ids: members.iter().map(|m| m.to_string()).collect(),
        visit_count: members.len() as u32,
        activity_portions: members
            .iter()
            .map(|m| SectionPortion {
                activity_id: m.to_string(),
                start_index: 0,
                end_index: end,
                distance_meters: distance,
                direction: Direction::Same,
            })
            .collect(),
        activity_traces: std::collections::HashMap::new(),
        confidence: 0.9,
        observation_count: members.len() as u32,
        average_spread: 4.0,
        scale: None,
        is_user_defined: false,
        stability: 1.0,
        elevation_gain_m: None,
        avg_grade_percent: None,
        version: 0,
        updated_at: None,
        created_at: None,
        enrichment: Default::default(),
        rank: None,
    }
}

/// The rows `table` holds.
fn count(engine: &PersistentEngine, table: &str) -> i64 {
    engine
        .db
        .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .unwrap()
}

/// Scenario: a detection save forms a section from two rides, and the write of
/// its run's history row, which comes after the section and its ledger rows,
/// fails.
/// Expected behaviour: the save fails whole. No section, no ledger row, no
/// line version and no run is left, so no change outlives the run that made
/// it. With the refusal lifted the same save leaves the section, its rows and
/// the run, and every row names the run.
#[test]
fn a_catalogue_save_that_fails_after_its_changes_leaves_neither_a_change_nor_a_run() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("runs.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let rides = ["ride-a", "ride-b"];
    for (day, id) in rides.iter().enumerate() {
        engine
            .add_activity((*id).into(), cut_through(&rides).polyline, "Ride".into())
            .unwrap();
        engine
            .update_activity_metadata(
                id,
                Some(1_767_225_600 + day as i64 * 86_400),
                None,
                None,
                None,
            )
            .unwrap();
    }
    engine
        .db
        .execute_batch(
            "CREATE TEMP TRIGGER refuse_runs BEFORE INSERT ON job_run_log
             BEGIN SELECT RAISE(ABORT, 'the run cannot be written'); END;",
        )
        .unwrap();

    let refused = engine.apply_sections(vec![cut_through(&rides)]);
    assert!(refused.is_err(), "the save fails with its run");
    assert_eq!(count(&engine, "sections"), 0, "no section stands");
    assert_eq!(count(&engine, "section_history"), 0, "no change is told");
    assert_eq!(count(&engine, "section_geometry"), 0, "no line is kept");
    assert_eq!(count(&engine, "job_run_log"), 0, "no run is listed");
    assert!(engine.get_sections().is_empty(), "memory holds no section");

    engine
        .db
        .execute_batch("DROP TRIGGER temp.refuse_runs")
        .unwrap();
    engine.apply_sections(vec![cut_through(&rides)]).unwrap();
    assert_eq!(count(&engine, "sections"), 1);
    let runs = super::run_keys_of(&engine.db, BackgroundJob::Detection).unwrap();
    let [Some(run)] = runs.as_slice() else {
        panic!("one detection run with a key, got {runs:?}");
    };
    let unnamed: i64 = engine
        .db
        .query_row(
            "SELECT (SELECT COUNT(*) FROM section_history WHERE run_key IS NOT ?1)
                  + (SELECT COUNT(*) FROM section_geometry WHERE run_key IS NOT ?1)",
            [run],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(unnamed, 0, "every row the save wrote names its run");
    assert!(count(&engine, "section_history") > 0, "the forming is told");
    assert_eq!(
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM schema_info WHERE key = 'run_key_held'",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
        0,
        "the key is not held past the save"
    );
}

/// Scenario: a download of tracks ends and records itself from the counts the
/// run kept, since the queue has forgotten the run by the time it is asked.
///
/// Expected behaviour: a run whose tracks all landed reads complete with
/// nothing failed, a cancelled one reads stopped with what it never reached
/// left, and a settled one that gave up on a track reads it as failed.
#[test]
fn a_download_run_records_the_counts_it_kept() {
    use crate::net::gps_pass::{PassEnd, RunTally, record_download_run};

    let dir = tempfile::tempdir().unwrap();
    let engine = PersistentEngine::new(dir.path().join("downloads.db").to_str().unwrap()).unwrap();
    let recorded = |total, tally, end| {
        record_download_run(&engine.db, 1_000, total, tally, end);
        let data = read(&engine);
        let run = run_of(&data, "trackDownload")
            .expect("the download run")
            .clone();
        (
            run.outcome,
            run.added,
            run.failed,
            run.left,
            run.ended_because,
        )
    };

    let landed = RunTally {
        landed: 3,
        failed: 0,
        owed: 0,
        ..Default::default()
    };
    assert_eq!(
        recorded(3, landed, PassEnd::Settled),
        (
            RunOutcome::Complete,
            3,
            0,
            Some(0),
            Some(FfiRunEnd::Finished)
        )
    );

    let cut = RunTally {
        landed: 1,
        failed: 0,
        owed: 0,
        ..Default::default()
    };
    assert_eq!(
        recorded(3, cut, PassEnd::Cancelled),
        (RunOutcome::Stopped, 1, 0, Some(2), Some(FfiRunEnd::Stopped))
    );

    let gave_up = RunTally {
        landed: 2,
        failed: 1,
        owed: 0,
        ..Default::default()
    };
    assert_eq!(
        recorded(3, gave_up, PassEnd::Settled),
        (
            RunOutcome::Partial,
            2,
            1,
            Some(0),
            Some(FfiRunEnd::OutOfReach)
        )
    );

    let backing_off = RunTally {
        landed: 2,
        failed: 0,
        owed: 1,
        ..Default::default()
    };
    assert_eq!(
        recorded(3, backing_off, PassEnd::Settled),
        (
            RunOutcome::Partial,
            2,
            0,
            Some(1),
            Some(FfiRunEnd::Finished)
        ),
        "a track backing off is left, not failed"
    );
}

/// The ids of the newest `job` run's items, by role.
fn named_items(engine: &PersistentEngine, job: BackgroundJob) -> Option<super::RunItems> {
    let newest = super::job_run_history_of(&engine.db, job, 1)
        .unwrap()
        .into_iter()
        .next()?;
    super::job_run_items(&engine.db, newest.id.0).unwrap()
}

fn ids_of(items: &super::RunItems, role: super::RunItemRole) -> Vec<&str> {
    items
        .items
        .iter()
        .filter(|item| item.role == role)
        .map(|item| item.id.as_str())
        .collect()
}

#[test]
fn a_rederive_run_names_the_activities_it_changed_and_failed() {
    use super::RunItemRole;
    let engine = PersistentEngine::in_memory().unwrap();
    crate::net::import::rebuild::rederive::record_run(
        &engine.db,
        &crate::persistence::job_runs::RunKey::mint(),
        false,
        &["a".to_string(), "b".to_string()],
        &[],
        &["c".to_string()],
        1_791_000_000_000,
    );

    let items = named_items(&engine, BackgroundJob::PartRederive).expect("the run kept its items");
    assert_eq!(ids_of(&items, RunItemRole::Changed), ["a", "b"]);
    assert_eq!(ids_of(&items, RunItemRole::Failed), ["c"]);
    assert_eq!((items.arrived, items.skipped), (0, 0));
}

#[test]
fn a_run_keeps_500_items_of_a_role_and_still_counts_all_of_them() {
    use super::{ITEMS_PER_ROLE, RunItem, RunItemRole, record_job_run_items};
    let engine = PersistentEngine::in_memory().unwrap();
    let mut items: Vec<RunItem> = (0..600)
        .map(|n| RunItem::activity(RunItemRole::Changed, format!("i{n:03}")))
        .collect();
    items.extend((0..600).map(|n| RunItem::activity(RunItemRole::Skipped, format!("i{n:03}"))));
    record_job_run_items(
        &engine.db,
        &detection_run(1_791_000_000_000, 600, 0, 600),
        None,
        &items,
    );

    let kept = named_items(&engine, BackgroundJob::Detection).expect("the run kept its items");
    assert_eq!(ids_of(&kept, RunItemRole::Changed).len(), ITEMS_PER_ROLE);
    assert_eq!(ids_of(&kept, RunItemRole::Skipped).len(), ITEMS_PER_ROLE);
    let entry = job_run_history(&engine.db, 1).unwrap().remove(0);
    assert_eq!(entry.changed, 600, "the count is the run's, not the list's");
    assert_eq!(kept.skipped, 600);
    let detail = job_run_data(&engine.db, entry.id)
        .unwrap()
        .expect("the run");
    let skipped = detail
        .groups
        .iter()
        .find(|group| group.role == crate::FfiRunRole::Skipped)
        .expect("the run lists what it passed over");
    assert_eq!(
        (skipped.total, skipped.rows.len()),
        (600, 50),
        "the page says how many were passed over and carries the first fifty"
    );
}

#[test]
fn trimming_a_run_from_the_history_removes_its_items() {
    use super::{HISTORY_RUNS_PER_JOB, RunItem, RunItemRole, record_job_run_items};
    let engine = PersistentEngine::in_memory().unwrap();
    let first = 1_791_000_000_000;
    for n in 0..=HISTORY_RUNS_PER_JOB {
        record_job_run_items(
            &engine.db,
            &detection_run(first + n * 1_000, 1, 0, 1),
            None,
            &[RunItem::activity(RunItemRole::Changed, format!("i{n:03}"))],
        );
    }

    assert_eq!(
        job_run_history(&engine.db, 500).unwrap().len(),
        HISTORY_RUNS_PER_JOB as usize
    );
    let left: Vec<String> = engine
        .db
        .prepare("SELECT item_id FROM job_run_items ORDER BY item_id LIMIT 1")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(left, ["i001"], "the trimmed run's items went with it");
}

fn job_run(job: BackgroundJob, finished_at: i64, added: u32, changed: u32) -> JobRun {
    JobRun {
        job,
        ..detection_run(finished_at, 1, added, changed)
    }
}

fn history_rows_of(engine: &PersistentEngine, job: BackgroundJob) -> i64 {
    engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM job_run_log WHERE job = ?1",
            [job.token()],
            |row| row.get(0),
        )
        .unwrap()
}

/// Scenario: a rebuild and a detection that changed a section, then a year
/// of offline map runs that fetched tiles.
///
/// Expected behaviour: both change runs still read back, and the map job
/// holds only its newest 100.
#[test]
fn a_run_that_changed_something_outlives_300_map_runs_and_400_days() {
    use super::{HISTORY_RUNS_PER_JOB, RunKey, record_keyed_job_run};
    let engine = PersistentEngine::in_memory().unwrap();
    let day = 86_400_000;
    let start = 1_791_000_000_000;
    record_job_run(
        &engine.db,
        &job_run(BackgroundJob::PartRederive, start, 0, 5),
        None,
    );
    let key = RunKey::mint();
    engine
        .db
        .execute(
            "INSERT INTO section_history (section_id, kind, run_key) VALUES ('s1', 'formed', ?1)",
            [key.as_str()],
        )
        .unwrap();
    record_keyed_job_run(
        &engine.db,
        &job_run(BackgroundJob::Detection, start + 1_000, 1, 0),
        None,
        &key,
    );
    for n in 0..300 {
        record_job_run(
            &engine.db,
            &job_run(
                BackgroundJob::OfflineMap,
                start + 2_000 + n * 400 * day / 300,
                4,
                0,
            ),
            None,
        );
    }

    assert_eq!(history_rows_of(&engine, BackgroundJob::PartRederive), 1);
    assert_eq!(history_rows_of(&engine, BackgroundJob::Detection), 1);
    assert_eq!(
        history_rows_of(&engine, BackgroundJob::OfflineMap),
        HISTORY_RUNS_PER_JOB
    );
}

/// Scenario: an idle detection, an idle regroup and a map pass that fetched
/// nothing finish.
///
/// Expected behaviour: none adds a history row, and each moves its job's
/// last-run row.
#[test]
fn an_idle_run_moves_the_last_run_row_and_adds_no_history_row() {
    let engine = PersistentEngine::in_memory().unwrap();
    for (n, job) in [
        BackgroundJob::Detection,
        BackgroundJob::RouteGrouping,
        BackgroundJob::OfflineMap,
    ]
    .into_iter()
    .enumerate()
    {
        let at = 1_791_000_000_000 + n as i64;
        record_job_run(&engine.db, &job_run(job, at, 0, 0), None);

        assert_eq!(history_rows_of(&engine, job), 0, "{job:?} is idle");
        let data = read(&engine);
        let last = run_of(&data, job.token()).expect("the last run moved");
        assert_eq!(last.finished_at, crate::WholeNumber(at));
    }
}

#[test]
fn a_run_that_recorded_no_items_reads_as_not_recorded() {
    let engine = PersistentEngine::in_memory().unwrap();
    record_job_run(&engine.db, &elevation_run(), None);
    assert_eq!(named_items(&engine, BackgroundJob::ElevationBackfill), None);
}

#[test]
fn a_section_change_the_ledger_holds_is_never_an_item() {
    use super::{RunItem, RunItemKind, RunItemRole, record_job_run_items};
    let engine = PersistentEngine::in_memory().unwrap();
    record_job_run_items(
        &engine.db,
        &detection_run(1_791_000_000_000, 2, 1, 0),
        None,
        &[
            RunItem::new(RunItemRole::Added, RunItemKind::Section, "s1"),
            RunItem::new(RunItemRole::Failed, RunItemKind::Section, "s2"),
        ],
    );
    let items = named_items(&engine, BackgroundJob::Detection).unwrap();
    assert_eq!(ids_of(&items, RunItemRole::Added), Vec::<&str>::new());
    assert_eq!(ids_of(&items, RunItemRole::Failed), ["s2"]);
}

#[test]
fn a_merged_activity_opens_under_its_kept_key_and_a_gone_one_reads_its_label() {
    use super::{RunItem, RunItemRole, record_job_run_items};
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('kept', 1791000000, '{}')",
            [],
        )
        .unwrap();
    crate::persistence::ride_sources::record_merge(&engine.db, "joined", "kept").unwrap();
    record_job_run_items(
        &engine.db,
        &detection_run(1_791_000_000_000, 2, 0, 2),
        None,
        &[
            RunItem::activity(RunItemRole::Changed, "joined").with_label("Morning loop"),
            RunItem::activity(RunItemRole::Changed, "gone").with_label("Evening swim"),
        ],
    );

    let items = named_items(&engine, BackgroundJob::Detection).unwrap();
    let read: Vec<_> = items
        .items
        .iter()
        .map(|item| {
            (
                item.id.as_str(),
                item.opens.as_deref(),
                item.name.as_deref(),
            )
        })
        .collect();
    assert_eq!(
        read,
        [
            ("gone", None, Some("Evening swim")),
            ("joined", Some("kept"), Some("Morning loop")),
        ]
    );
}

#[test]
fn removing_an_activity_drops_the_items_that_name_it_and_a_sign_out_drops_the_rest() {
    use super::{RunItem, RunItemRole, record_job_run_items};
    let mut engine = PersistentEngine::in_memory().unwrap();
    record_job_run_items(
        &engine.db,
        &detection_run(1_791_000_000_000, 2, 0, 2),
        None,
        &[
            RunItem::activity(RunItemRole::Changed, "a"),
            RunItem::activity(RunItemRole::Changed, "b"),
        ],
    );
    engine.remove_activity("a").unwrap();
    let items = named_items(&engine, BackgroundJob::Detection).unwrap();
    assert_eq!(ids_of(&items, RunItemRole::Changed), ["b"]);

    engine.clear().unwrap();
    assert_eq!(count(&engine, "job_run_items"), 0);
}

/// Scenario: the pass rule moved and two sections are recounted, one of which
/// holds a row from the old rule.
///
/// Expected behaviour: the run handled both, changed only the one whose rows
/// moved, and names it with its pass counts before and after.
#[test]
fn a_recount_names_only_the_sections_whose_rows_moved() {
    use super::RunItemRole;
    use tracematch::GpsPoint;
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    let line = |lng: f64| -> Vec<GpsPoint> {
        (0..200)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.0001, lng))
            .collect()
    };
    let ride = |lng: f64| -> Vec<GpsPoint> {
        (-40..240)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.0001, lng))
            .collect()
    };
    let mut ids = Vec::new();
    for (name, lng) in [("west", 7.3), ("east", 7.6)] {
        let polyline = line(lng);
        let id = engine
            .create_section(crate::sections::CreateSectionParams {
                sport_type: "Ride".into(),
                polyline: polyline.clone(),
                distance_meters: tracematch::matching::calculate_route_distance(&polyline),
                name: Some(name.into()),
                source_activity_id: None,
                start_index: None,
                end_index: None,
            })
            .unwrap();
        engine
            .add_activity(format!("ride-{name}"), ride(lng), "Ride".into())
            .unwrap();
        engine
            .match_activities_to_section(&id, &polyline, "Ride")
            .unwrap();
        ids.push(id);
    }
    engine
        .db
        .execute(
            "UPDATE section_activities SET end_index = end_index + 7 WHERE section_id = ?",
            [&ids[0]],
        )
        .unwrap();

    let report = engine.recount_every_section(crate::persistence::engine_install());
    crate::persistence::sections::pass_rule::record_pass_recount(&engine.db, &report, 1_000);

    let last = job_runs(&engine.db).unwrap();
    let run = last
        .iter()
        .find(|run| run.job == BackgroundJob::PassRecount)
        .expect("the recount recorded its run");
    assert_eq!((run.handled, run.changed, run.failed), (2, 1, 0));
    let items = named_items(&engine, BackgroundJob::PassRecount).expect("the run kept its items");
    assert_eq!(ids_of(&items, RunItemRole::Changed), [ids[0].as_str()]);
    assert_eq!(items.items[0].detail, "1 -> 1");
}

/// The (section, kind) of each row in the run's section group, with its total.
fn listed_sections(detail: &crate::FfiJobRunDetail) -> (u32, Vec<(String, String)>) {
    let group = detail
        .groups
        .iter()
        .find(|group| {
            (group.role, group.thing) == (crate::FfiRunRole::Changed, crate::FfiRunThing::Section)
        })
        .expect("the run lists the sections it changed");
    let rows = group
        .rows
        .iter()
        .map(|row| {
            let change = row.section_change.as_ref().expect("a ledger change");
            (change.section_id.clone(), change.kind.clone())
        })
        .collect();
    (group.total, rows)
}

/// Scenario: one detection run forms a section, re-cuts another and dissolves a
/// third, and in the same second the athlete re-cuts a fourth by hand.
///
/// Expected behaviour: the run's page lists exactly the three changes the run
/// made, by the key its transaction held, and not the athlete's edit, which a
/// read by the run's time would take for one of its own.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_detection_run_lists_the_sections_it_changed_and_not_an_edit_in_the_same_second() {
    use super::{RunKey, hold_run_key, release_run_key, write_keyed_run};
    use crate::persistence::sections::changes::{Actor, ChangeDraft, write_change_on};
    let engine = PersistentEngine::in_memory().unwrap();
    let at = "2026-12-01 14:02:00";
    let finished = 1_796_133_720_000;
    let key = RunKey::mint();
    hold_run_key(&engine.db, &key).unwrap();
    for (section, kind) in [
        ("hill-climb", "formed"),
        ("river-path", "recut"),
        ("old-bridge", "dissolved"),
    ] {
        write_change_on(
            &engine.db,
            ChangeDraft::new(section, kind, Actor::Detector).at(Some(at)),
        )
        .unwrap();
    }
    write_keyed_run(
        &engine.db,
        &JobRun {
            retired: 1,
            ..detection_run(finished, 3, 1, 1)
        },
        Some(finished - 41_000),
        &key,
        Some(&[]),
        None,
    )
    .unwrap();
    release_run_key(&engine.db).unwrap();
    write_change_on(
        &engine.db,
        ChangeDraft::new("lake-loop", "recut", Actor::Athlete).at(Some(at)),
    )
    .unwrap();

    let id = job_run_history(&engine.db, 1).unwrap()[0].id;
    let detail = job_run_data(&engine.db, id).unwrap().expect("the run");
    assert!(detail.items_recorded);
    let (total, rows) = listed_sections(&detail);
    assert_eq!(total, 3);
    assert_eq!(
        rows,
        [
            ("hill-climb".to_string(), "formed".to_string()),
            ("river-path".to_string(), "recut".to_string()),
            ("old-bridge".to_string(), "dissolved".to_string()),
        ],
        "the run's own changes, in the order it made them, and not the hand edit"
    );
}

/// Scenario: a track download fails on one ride, and a later attempt lands it,
/// which releases the ride's key in the attempt store as done.
///
/// Expected behaviour: the run that failed still names the ride under its
/// failures, with the reason it failed for, because the run reads its own
/// items and not the attempt store's errors still standing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_item_is_still_named_after_its_key_is_released_as_done() {
    use super::{RunItem, RunItemRole, record_job_run_items};
    use crate::persistence::attempts::{JobKey, Release};
    let engine = PersistentEngine::in_memory().unwrap();
    let started = 1_791_000_000_000;
    let finished = started + 60_000;
    let key = JobKey::new("gps_track", &["ride-x"]);
    let error = "transport error: timed out";
    engine.claim_job(&key, started + 1_000).unwrap();
    engine
        .release_job(
            &key,
            Release::failed(
                crate::persistence::start::FfiStartOutcome::Offline,
                Some(error),
            ),
            started + 2_000,
        )
        .unwrap();
    record_job_run_items(
        &engine.db,
        &JobRun {
            job: BackgroundJob::TrackDownload,
            finished_at: crate::WholeNumber(finished),
            outcome: RunOutcome::Partial,
            handled: 2,
            added: 1,
            changed: 0,
            retired: 0,
            failed: 1,
            ended_because: Some(FfiRunEnd::Finished),
            left: Some(0),
        },
        Some(started),
        &[RunItem::activity(RunItemRole::Failed, "ride-x")
            .with_label("Morning loop")
            .with_reason(FfiRunEnd::from_error_text(error).token())],
    );
    let id = job_run_history(&engine.db, 1).unwrap()[0].id;
    engine
        .release_job(&key, Release::Done, finished + 60_000)
        .unwrap();

    let detail = job_run_data(&engine.db, id).unwrap().expect("the run");
    assert_eq!(
        detail.failures,
        vec![FfiJobFailureCount {
            reason: FfiJobFailureReason::Offline,
            activities: 1,
        }]
    );
    let failed = detail
        .groups
        .iter()
        .find(|group| group.role == crate::FfiRunRole::Failed)
        .expect("the run lists what failed");
    let named: Vec<_> = failed
        .rows
        .iter()
        .map(|row| (row.id.as_str(), row.name.as_deref(), row.reason))
        .collect();
    assert_eq!(
        named,
        [("ride-x", Some("Morning loop"), Some(FfiRunEnd::Offline))]
    );
}

/// Scenario: a run rewrites one ride's distance in the transaction that holds
/// its key, and in another transaction a second ride's distance changes outside
/// any run.
///
/// Expected behaviour: the run's page lists the first ride with the figure
/// that changed, and not the second.
#[test]
fn a_run_lists_the_activity_whose_figure_it_changed_and_not_one_changed_outside_it() {
    use super::{RunKey, hold_run_key, release_run_key, write_keyed_run};
    use crate::persistence::activity::history::{Cause, note_figure_changes};
    let engine = PersistentEngine::in_memory().unwrap();
    let key = RunKey::mint();
    let (was, now) = (r#"{"distance":10000.0}"#, r#"{"distance":12000.0}"#);
    hold_run_key(&engine.db, &key).unwrap();
    note_figure_changes(&engine.db, "ride-in", was, now, Cause::Measured, None).unwrap();
    write_keyed_run(
        &engine.db,
        &detection_run(1_796_133_720_000, 1, 0, 1),
        Some(1_796_133_700_000),
        &key,
        Some(&[]),
        None,
    )
    .unwrap();
    release_run_key(&engine.db).unwrap();
    note_figure_changes(&engine.db, "ride-out", was, now, Cause::Measured, None).unwrap();

    let id = job_run_history(&engine.db, 1).unwrap()[0].id;
    let detail = job_run_data(&engine.db, id).unwrap().expect("the run");
    let group = detail
        .groups
        .iter()
        .find(|group| {
            (group.role, group.thing) == (crate::FfiRunRole::Changed, crate::FfiRunThing::Activity)
        })
        .expect("the run lists the activities it changed");
    let rows: Vec<(&str, &str)> = group
        .rows
        .iter()
        .map(|row| (row.id.as_str(), row.detail.as_str()))
        .collect();
    assert_eq!(group.total, 1);
    assert_eq!(rows, [("ride-in", "distance")]);
}

/// Scenario: a Garmin pull stores one ride and gives up on another, and a later
/// pull stores the ride it gave up on.
///
/// Expected behaviour: the first run's page names the stored ride as added and
/// the given-up ride as failed with its reason, and still does once the later
/// pull has stored that ride.
#[test]
fn a_garmin_pull_names_its_stored_and_given_up_rides_after_a_later_pull_stores_one() {
    use crate::net::garmin::pull::{Progress, PullRun, record_pull_run};
    use crate::persistence::origin::garmin_source_key;
    let engine = PersistentEngine::in_memory().unwrap();
    let progress = |stored, given_up| Progress {
        stored,
        reached: None,
        backfill_done: false,
        given_up,
    };
    record_pull_run(
        &engine.db,
        &PullRun {
            started_at: 1_000,
            before: progress(0, 0),
            after: progress(1, 1),
            end: Ok(()),
            stored_keys: vec![garmin_source_key(101)],
            given_up: vec![202],
            held: Vec::new(),
            left: 0,
        },
    );
    record_pull_run(
        &engine.db,
        &PullRun {
            started_at: 5_000,
            before: progress(1, 1),
            after: progress(2, 0),
            end: Ok(()),
            stored_keys: vec![garmin_source_key(202)],
            given_up: Vec::new(),
            held: Vec::new(),
            left: 0,
        },
    );

    let runs = job_run_history(&engine.db, 2).unwrap();
    let first = runs
        .iter()
        .find(|run| run.started_at.map(|s| s.0) == Some(1_000));
    let detail = job_run_data(&engine.db, first.expect("first run").id)
        .unwrap()
        .expect("the run");
    assert!(detail.items_recorded);
    let listed = |role| -> Vec<String> {
        detail
            .groups
            .iter()
            .filter(|group| group.role == role)
            .flat_map(|group| group.rows.iter().map(|row| row.id.clone()))
            .collect()
    };
    assert_eq!(listed(crate::FfiRunRole::Added), [garmin_source_key(101)]);
    assert_eq!(listed(crate::FfiRunRole::Failed), [garmin_source_key(202)]);
    assert_eq!(detail.failures.len(), 1);
    assert_eq!(detail.failures[0].reason, FfiJobFailureReason::Other);
}

/// Scenario: an export leaves one activity's unreadable original out.
/// Expected behaviour: the run ends partial, counts that activity as failed,
/// names it, and keeps the bytes it wrote.
#[test]
fn an_export_with_an_unreadable_original_ends_partial_and_names_the_activity() {
    use super::{RunItemRole, job_run_items};
    use crate::persistence::export::{ArchiveWritten, record_archive_run};
    use crate::persistence::library_export::UnreadableOriginal;
    let engine = PersistentEngine::in_memory().unwrap();
    record_archive_run(
        &engine.db,
        BackgroundJob::GpxExport,
        1_000,
        Ok(ArchiveWritten {
            items: 5,
            part: None,
            bytes: Some(4_096),
            unreadable: vec![UnreadableOriginal {
                key: "i1".into(),
                source: "intervals".into(),
                start: 1.0,
            }],
        }),
    );
    let history = job_run_history(&engine.db, 10).unwrap();
    let [entry] = history.as_slice() else {
        panic!("one run, one row");
    };
    assert_eq!(entry.outcome, RunOutcome::Partial);
    assert_eq!((entry.failed, entry.changed), (1, 5));
    assert_eq!(entry.bytes, Some(crate::WholeNumber(4_096)));
    let items = job_run_items(&engine.db, entry.id.0).unwrap().unwrap();
    let failed: Vec<&str> = items
        .items
        .iter()
        .filter(|item| item.role == RunItemRole::Failed)
        .map(|item| item.id.as_str())
        .collect();
    assert_eq!(failed, ["i1"]);
}

/// Scenario: an activities backup and a wellness backup each finish.
/// Expected behaviour: each run names its part and its bytes, and a run that
/// failed keeps no bytes.
#[test]
fn a_backup_run_names_its_part_and_its_bytes() {
    use super::RunPart;
    use crate::persistence::export::{ArchiveWritten, record_archive_run};
    let engine = PersistentEngine::in_memory().unwrap();
    record_archive_run(
        &engine.db,
        BackgroundJob::Backup,
        1_000,
        Ok(ArchiveWritten {
            items: 2,
            part: Some(RunPart::Activities),
            bytes: Some(12_000_000),
            unreadable: Vec::new(),
        }),
    );
    record_archive_run(
        &engine.db,
        BackgroundJob::Backup,
        2_000,
        Err("The destination refused the file"),
    );
    let history = job_run_history(&engine.db, 10).unwrap();
    let [failed, finished] = history.as_slice() else {
        panic!("two runs, two rows");
    };
    assert_eq!(finished.part, Some(RunPart::Activities));
    assert_eq!((finished.bytes, finished.changed), (Some(crate::WholeNumber(12_000_000)), 2));
    assert_eq!(finished.outcome, RunOutcome::Complete);
    assert_eq!((failed.part, failed.bytes), (None, None));
}

/// Scenario: a regroup run names the time its phases took, and a run written
/// without detail reads as not recorded.
/// Expected behaviour: the phases read back in order, sum to no more than the
/// run's duration, and an unknown token or a ninth phase is not stored.
#[test]
fn a_runs_phases_read_back_and_sum_to_no_more_than_its_duration() {
    use super::RunDetail;
    use crate::persistence::regroup::{GroupRun, GroupSave, record_regroup_run};
    let engine = PersistentEngine::in_memory().unwrap();
    let started = crate::persistence::attempts::now_ms() - 10_000;
    let run = GroupRun {
        key: super::RunKey::mint(),
        started_at: started,
        phases: Default::default(),
    };
    run.note_phase("signatures", 300);
    run.note_phase("grouping", 400);
    // A regroup that moved no route leaves no row, so this one retires a route.
    engine
        .db
        .execute(
            "INSERT INTO route_history (route_id, kind, run_key) VALUES ('r1', 'dissolved', ?1)",
            [run.key.as_str()],
        )
        .unwrap();
    record_regroup_run(&engine.db, &run, GroupSave::Committed, 3);
    // A detection that changed nothing leaves no row, so this one adds a section.
    record_job_run(&engine.db, &detection_run(1_791_000_000_000, 1, 1, 0), None);
    let crowded = RunDetail {
        phases: vec![("signatures", 1), ("nonsense", 2)]
            .into_iter()
            .chain(std::iter::repeat_n(("writing", 1), 9))
            .collect(),
        ..RunDetail::default()
    };
    super::record_job_run_detail(
        &engine.db,
        &elevation_run(),
        Some(1_790_999_000_000),
        &crowded,
    );

    let history = job_run_history(&engine.db, 10).unwrap();
    let regroup = history
        .iter()
        .find(|e| e.job == BackgroundJob::RouteGrouping)
        .expect("the regroup run");
    let named: Vec<(&str, u32)> = regroup
        .phases
        .iter()
        .map(|p| (p.phase.as_str(), p.millis))
        .collect();
    assert_eq!(named, [("signatures", 300), ("grouping", 400)]);
    let spent: i64 = regroup.phases.iter().map(|p| i64::from(p.millis)).sum();
    assert!(spent <= regroup.finished_at.0 - regroup.started_at.unwrap().0);

    let old = history
        .iter()
        .find(|e| e.job == BackgroundJob::Detection)
        .unwrap();
    assert_eq!((old.part, old.bytes, old.phases.len()), (None, None, 0));

    let capped = history
        .iter()
        .find(|e| e.job == BackgroundJob::ElevationBackfill)
        .unwrap();
    assert_eq!(capped.phases.len(), 8);
    assert!(capped.phases.iter().all(|p| p.phase != "nonsense"));
}
