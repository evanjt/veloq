//! Scenario: a library holding a finished strength session, from before a live
//! session kept the week plan line it was started from, is opened by this build.
//!
//! Expected behaviour: the upgrade keeps every strength row and reads no line
//! for them, and a session started from a plan afterwards keeps its line
//! through a reopen.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::strength_live::{PlanStep, StartFrom};

const SCRIPT: &str =
    include_str!("../../src/migrations/m20261223_093517_strength_session_line.sql");

const TABLES: [&str; 3] = [
    "strength_sessions",
    "strength_session_exercises",
    "strength_session_sets",
];

#[test]
fn an_upgrade_keeps_every_strength_row_and_a_line_started_session_keeps_its_line() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let before = {
        let conn = seed_at_version(&path, version_before(SCRIPT));
        conn.execute_batch(
            "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
                 VALUES ('past', 'finished', 'local-r1', 100, 500, 100);
             INSERT INTO strength_session_exercises (session_id, position, exercise_category, exercise_name)
                 VALUES ('past', 0, 0, 1);
             INSERT INTO strength_session_sets (session_id, exercise_position, set_index, reps, done, done_at)
                 VALUES ('past', 0, 0, 8, 1, 200);",
        )
        .unwrap();
        TABLES.map(|table| row_count(&conn, table))
    };

    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    {
        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version());
        assert_eq!(TABLES.map(|table| row_count(&conn, table)), before);
    }
    let past = engine.get_strength_session("past").unwrap().unwrap();
    assert_eq!(past.line_id, None);

    engine
        .start_live_strength_session(
            &StartFrom::Plan {
                lines: vec![PlanStep::with_text("Goblet squat 16kg 3x10")],
                paired_event_id: None,
                line_id: Some("plan-1".to_string()),
            },
            5_000,
        )
        .unwrap();
    drop(engine);

    let live = PersistentEngine::new(path.to_str().unwrap())
        .expect("reopen")
        .live_strength_session()
        .unwrap()
        .unwrap();
    assert_eq!(live.line_id.as_deref(), Some("plan-1"));
}
