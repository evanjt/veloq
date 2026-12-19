//! Scenario: a library from before the jobs kept their last run is opened by
//! this build, once from the schema a released build shipped and once from the
//! one just before the table arrived. Then a library from the 0.4.0 release,
//! holding two jobs' last runs, is opened by the build that keeps a history.
//!
//! Expected behaviour: the upgrade leaves an empty table behind, so the read
//! answers no runs rather than an error, and a run recorded after it reads back
//! as the last run and in the history. The released library keeps both last
//! runs and starts its history with them.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::job_runs::{
    BackgroundJob, JobRun, RunOutcome, job_run_history, job_runs, record_job_run,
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
    let before = job_runs(&conn).unwrap();
    assert_eq!(before.len(), 2);
    drop(conn);

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(job_runs(&conn).unwrap(), before, "the last runs are kept");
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
