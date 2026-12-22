//! Scenario: a library holding a finished strength session, from before a set
//! could be filled from a watch's file, is opened by this build.
//!
//! Expected behaviour: every set is kept as it was, done or not, and none
//! reads as filled from a watch's file.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str = include_str!("../../src/migrations/m20261222_084303_watch_file_sets.sql");

#[test]
fn an_upgrade_keeps_every_set_and_marks_none_as_the_watch_files() {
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
                 VALUES ('lift', 0, 0, 10, 16.0, 1, 1000),
                        ('lift', 0, 1, 10, 16.0, 0, NULL);",
        )
        .unwrap();
    }

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    let session = engine.get_strength_session("lift").unwrap().expect("kept");
    drop(engine);

    let sets = &session.exercises[0].sets;
    assert_eq!(
        sets.iter()
            .map(|s| (s.done, s.done_at, s.reps, s.weight_kg, s.from_watch_file))
            .collect::<Vec<_>>(),
        vec![
            (true, Some(1000), Some(10), Some(16.0), false),
            (false, None, Some(10), Some(16.0), false),
        ]
    );
    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
}
