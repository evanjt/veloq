//! Scenario: a library from before the jobs kept their last run is opened by
//! this build, once from the schema a released build shipped and once from the
//! one just before the table arrived. Then a library from the 0.4.0 release,
//! holding two jobs' last runs, is opened by the build that keeps a history.
//!
//! Expected behaviour: the upgrade leaves an empty table behind, so the read
//! answers no runs rather than an error, and a run recorded after it reads back
//! as the last run and in the history. The released library keeps both last
//! runs and starts its history with them. Every released library, and one
//! from just before a run kept why it ended, keeps every run it held, reads
//! the end and the remainder of each as not known, and records both for the
//! next run.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunOutcome, job_run_history,
    job_run_items, job_runs, record_job_run, record_job_run_items,
};

fn upgrade_from(version: u32) {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, version));
    assert!(!tables_at(&Connection::open(&path).unwrap()).contains(&"job_runs".to_string()));

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert!(
        job_runs(&conn)
            .expect("the upgraded file answers")
            .is_empty(),
        "an upgrade from v{version} reads no runs"
    );
    assert!(
        job_run_history(&conn, 50)
            .expect("the upgraded file answers")
            .is_empty(),
        "an upgrade from v{version} starts with no history"
    );

    record_job_run(
        &conn,
        &JobRun {
            job: BackgroundJob::Cutover,
            finished_at: veloqrs::WholeNumber(1_791_000_000_000),
            outcome: RunOutcome::Stopped,
            handled: 4,
            added: 0,
            changed: 0,
            retired: 0,
            failed: 0,
            ended_because: Some(FfiRunEnd::Stopped),
            left: Some(4),
        },
        None,
    );
    let runs = job_runs(&conn).unwrap();
    assert_eq!(runs.len(), 1);
    assert_eq!(
        (runs[0].job.token(), runs[0].outcome.token()),
        ("cutover", "stopped")
    );
    let history = job_run_history(&conn, 50).unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].job, BackgroundJob::Cutover);
}

#[test]
fn an_upgrade_from_the_released_schema_reads_no_runs() {
    upgrade_from(12);
}

#[test]
fn an_upgrade_from_the_schema_before_the_table_reads_no_runs() {
    upgrade_from(61);
}

fn release_040() -> &'static Release {
    RELEASES
        .iter()
        .find(|release| release.user_version == 79)
        .expect("the 0.4.0 release")
}

#[test]
fn a_released_library_keeps_its_last_runs_and_starts_its_history_with_them() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    replay_library(&conn, release_040().library.expect("a library fixture"));
    conn.execute_batch(
        "DELETE FROM job_runs;
         INSERT INTO job_runs (job, finished_at, outcome, handled, added, changed, retired, failed)
         VALUES ('detection', 1791000000000, 'complete', 40, 3, 1, 0, 0),
                ('elevationBackfill', 1791000500000, 'partial', 12, 0, 9, 2, 1);",
    )
    .unwrap();
    let before = stored_last_runs(&conn);
    assert_eq!(before.len(), 2);
    drop(conn);

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(last_run_counts(&conn), before, "the last runs are kept");
    let history: Vec<_> = job_run_history(&conn, 50)
        .unwrap()
        .into_iter()
        .map(|entry| {
            (
                entry.job,
                entry.finished_at.0,
                entry.outcome,
                (
                    entry.handled,
                    entry.added,
                    entry.changed,
                    entry.retired,
                    entry.failed,
                ),
                entry.started_at,
                entry.cause,
            )
        })
        .collect();
    assert_eq!(
        history,
        vec![
            (
                BackgroundJob::ElevationBackfill,
                1_791_000_500_000,
                RunOutcome::Partial,
                (12, 0, 9, 2, 1),
                None,
                None,
            ),
            (
                BackgroundJob::Detection,
                1_791_000_000_000,
                RunOutcome::Complete,
                (40, 3, 1, 0, 0),
                None,
                None,
            ),
        ]
    );
}

/// A run that spent the day's share, recorded after an upgrade.
fn record_share_spent(conn: &Connection) {
    record_job_run(
        conn,
        &JobRun {
            job: BackgroundJob::StreamBackfill,
            finished_at: veloqrs::WholeNumber(1_792_000_000_000),
            outcome: RunOutcome::Deferred,
            handled: 60,
            added: 0,
            changed: 60,
            retired: 0,
            failed: 0,
            ended_because: Some(FfiRunEnd::DayShareSpent),
            left: Some(40),
        },
        Some(1_791_999_900_000),
    );
}

/// Every count of every last run, in job order, read from the columns every
/// release's table has, so a library not yet upgraded reads too.
fn stored_last_runs(conn: &Connection) -> Vec<(String, i64, String, [u32; 5])> {
    let mut stmt = conn
        .prepare(
            "SELECT job, finished_at, outcome, handled, added, changed, retired, failed
             FROM job_runs ORDER BY job",
        )
        .unwrap();
    stmt.query_map([], |row| {
        Ok((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            [
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
                row.get(6)?,
                row.get(7)?,
            ],
        ))
    })
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

/// Every count of every last run, in job order.
fn last_run_counts(conn: &Connection) -> Vec<(String, i64, String, [u32; 5])> {
    job_runs(conn)
        .unwrap()
        .into_iter()
        .map(|run| {
            (
                run.job.token().to_string(),
                run.finished_at.0,
                run.outcome.token().to_string(),
                [run.handled, run.added, run.changed, run.retired, run.failed],
            )
        })
        .collect()
}

#[test]
fn every_released_library_keeps_its_runs_and_reads_their_end_as_not_known() {
    for release in RELEASES {
        let _serial = super::serial_state();
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let conn = match release.library {
            Some(dump) => {
                let conn = open_seed(&path);
                replay_library(&conn, dump);
                conn
            }
            None => seed_at_version(&path, release.user_version),
        };
        let had_table = tables_at(&conn).contains(&"job_runs".to_string());
        if had_table {
            conn.execute_batch(
                "DELETE FROM job_runs;
                 INSERT INTO job_runs
                     (job, finished_at, outcome, handled, added, changed, retired, failed)
                 VALUES ('detection', 1791000000000, 'complete', 40, 3, 1, 0, 0),
                        ('streamBackfill', 1791000300000, 'partial', 9, 0, 7, 0, 2),
                        ('cutover', 1791000500000, 'stopped', 4, 0, 0, 0, 0);",
            )
            .unwrap();
        }
        let before = row_count(&conn, "job_runs");
        drop(conn);

        drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        assert_eq!(
            row_count(&conn, "job_runs"),
            Some(before.unwrap_or(0)),
            "{} keeps every last run",
            release.name
        );
        let runs = job_runs(&conn).unwrap();
        if had_table {
            assert_eq!(
                last_run_counts(&conn),
                vec![
                    (
                        "cutover".to_string(),
                        1_791_000_500_000,
                        "stopped".to_string(),
                        [4, 0, 0, 0, 0]
                    ),
                    (
                        "detection".to_string(),
                        1_791_000_000_000,
                        "complete".to_string(),
                        [40, 3, 1, 0, 0]
                    ),
                    (
                        "streamBackfill".to_string(),
                        1_791_000_300_000,
                        "partial".to_string(),
                        [9, 0, 7, 0, 2]
                    ),
                ],
                "{} keeps each run's counts",
                release.name
            );
        }
        for run in &runs {
            assert_eq!(
                (run.ended_because, run.left),
                (None, None),
                "{}: a run from before reads its end as not known",
                release.name
            );
        }
        for entry in job_run_history(&conn, 50).unwrap() {
            assert_eq!((entry.ended_because, entry.left), (None, None));
            assert_eq!(
                job_run_items(&conn, entry.id.0).unwrap(),
                None,
                "{}: a run from before reads its items as not recorded",
                release.name
            );
        }

        record_share_spent(&conn);
        let newest = job_run_history(&conn, 1).unwrap().remove(0);
        assert_eq!(
            (newest.job, newest.ended_because, newest.left),
            (
                BackgroundJob::StreamBackfill,
                Some(FfiRunEnd::DayShareSpent),
                Some(40)
            ),
            "{}",
            release.name
        );

        record_job_run_items(
            &conn,
            &JobRun {
                job: BackgroundJob::PartRederive,
                finished_at: veloqrs::WholeNumber(1_792_000_100_000),
                outcome: RunOutcome::Complete,
                handled: 1,
                added: 0,
                changed: 1,
                retired: 0,
                failed: 0,
                ended_because: Some(FfiRunEnd::Finished),
                left: Some(0),
            },
            None,
            &[RunItem::activity(RunItemRole::Changed, "i1")],
        );
        let newest = job_run_history(&conn, 1).unwrap().remove(0);
        let items = job_run_items(&conn, newest.id.0)
            .unwrap()
            .expect("a run after the upgrade keeps its items");
        let changed: Vec<_> = items.items.iter().map(|item| item.id.as_str()).collect();
        assert_eq!(changed, ["i1"], "{}", release.name);
    }
}

#[test]
fn a_history_from_before_a_run_kept_its_end_keeps_every_run() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261222_071000_job_run_end.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO job_runs (job, finished_at, outcome, handled, added, changed, retired, failed)
         VALUES ('passRecount', 1791000900000, 'partial', 30, 0, 30, 0, 0);
         INSERT INTO job_run_log
             (job, started_at, finished_at, outcome, handled, added, changed, retired, failed, cause)
         VALUES ('sync', 1791000000000, 1791000060000, 'complete', 5, 2, 0, 0, 0, 'pull'),
                ('passRecount', 1791000800000, 1791000900000, 'partial', 30, 0, 30, 0, 0, NULL);",
    )
    .unwrap();
    drop(seed);

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let history: Vec<_> = job_run_history(&conn, 50)
        .unwrap()
        .into_iter()
        .map(|entry| (entry.job, entry.handled, entry.ended_because, entry.left))
        .collect();
    assert_eq!(
        history,
        vec![
            (BackgroundJob::PassRecount, 30, None, None),
            (BackgroundJob::Sync, 5, None, None),
        ]
    );
    assert_eq!(job_runs(&conn).unwrap().len(), 1);
}
