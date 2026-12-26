//! Scenario: a library holding a finished strength session, from before the
//! athlete's corrections were marked, is opened by this build.
//!
//! Expected behaviour: the session and its sets are kept, and none reads as
//! corrected, so a watch's file can still fill it.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str =
    include_str!("../../src/migrations/m20261225_215053_strength_sets_corrected.sql");

#[test]
fn an_upgrade_keeps_every_lift_and_marks_none_as_corrected() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(&path, version_before(SCRIPT));
        conn.execute_batch(
            "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
                 VALUES ('lift', 'finished', 'local-recording-r1', 900, 1500, 900);
             INSERT INTO strength_session_exercises (session_id, position, exercise_category, exercise_name)
                 VALUES ('lift', 0, 28, 1);
             INSERT INTO strength_session_sets
                 (session_id, exercise_position, set_index, reps, weight_kg, done, done_at)
                 VALUES ('lift', 0, 0, 10, 16.0, 1, 1000);",
        )
        .unwrap();
    }

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    let session = engine.get_strength_session("lift").unwrap().expect("kept");
    drop(engine);

    assert_eq!(session.exercises[0].sets.len(), 1);
    let conn = Connection::open(&path).unwrap();
    let corrected: i64 = conn
        .query_row(
            "SELECT sets_corrected FROM strength_sessions WHERE id = 'lift'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(corrected, 0);
    assert_eq!(user_version(&conn), latest_version());
}
