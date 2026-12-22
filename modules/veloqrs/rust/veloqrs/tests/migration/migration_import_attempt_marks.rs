//! Scenario: a library holding a run left running, written before runs kept
//! attempt marks, is opened by this build.
//!
//! Expected behaviour: the run is kept with its checkpoint and reads no
//! attempts, so its first resume reads its next entry as any run does.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

#[test]
fn a_run_written_before_attempt_marks_reads_none() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261222_024436_import_attempt_marks.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO import_runs
             (id, origin, collection_digest, state, path, stored, next_entry, started_at)
         VALUES (6, 'picker', 'feed06', 'running', '/collection', 3, 3, 1700000000);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let marks: (i64, Option<i64>, i64, i64, i64) = conn
        .query_row(
            "SELECT walk_starts, attempt_entry, attempts, next_entry, stored
             FROM import_runs WHERE id = 6",
            [],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .unwrap();
    assert_eq!(marks, (0, None, 0, 3, 3));
}
