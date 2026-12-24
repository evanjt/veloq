//! Scenario: a library holding a finished import, written before a run kept
//! the days of wellness its export held, is opened by this build.
//!
//! Expected behaviour: the run is kept with its counts, and reads zero days of
//! wellness until a later import notes its own.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::import_runs;

#[test]
fn a_run_written_before_the_wellness_count_reads_zero_days() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261221_022244_import_wellness_days.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO import_runs
             (id, origin, collection_digest, state, path, stored, held, started_at, ended_at)
         VALUES (4, 'picker', 'feed04', 'done', '/collection', 3, 1, 1700000000, 1700000300);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let run = import_runs::run(&conn, 4)
        .unwrap()
        .expect("the run is kept");
    assert_eq!((run.counts.stored, run.counts.held), (3, 1));
    assert_eq!(run.wellness_days, 0);

    import_runs::set_wellness_days(&conn, 4, 730).unwrap();
    let run = import_runs::run(&conn, 4).unwrap().unwrap();
    assert_eq!(run.wellness_days, 730);
}

/// Scenario: a library holding a finished import that stored 730 days of
/// wellness, and a scanned import waiting on its preview that found 90, both
/// written before a run kept the days found apart from the days stored, is
/// opened by this build.
///
/// Expected behaviour: each run found the days it held, so the finished run
/// reads 730 found and 730 stored and the previewed one 90 found, and neither
/// reads as a partial read of its files.
#[test]
fn a_run_written_before_the_found_count_found_the_days_it_holds() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261222_212609_import_wellness_found.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO import_runs
             (id, origin, collection_digest, state, path, stored, started_at, ended_at,
              wellness_days)
         VALUES (5, 'picker', 'feed05', 'done', '/export', 2, 1700000000, 1700000300, 730);
         INSERT INTO import_runs
             (id, origin, collection_digest, state, path, started_at, scanned_at, wellness_days)
         VALUES (6, 'picker', 'feed06', 'previewed', '/later', 1700001000, 1700001100, 90);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let done = import_runs::run(&conn, 5)
        .unwrap()
        .expect("the finished run");
    assert_eq!(
        (
            done.wellness_found,
            done.wellness_days,
            done.wellness_unread
        ),
        (730, 730, false)
    );
    let previewed = import_runs::run(&conn, 6)
        .unwrap()
        .expect("the scanned run");
    assert_eq!(
        (previewed.wellness_found, previewed.wellness_unread),
        (90, false)
    );
}
