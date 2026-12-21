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
