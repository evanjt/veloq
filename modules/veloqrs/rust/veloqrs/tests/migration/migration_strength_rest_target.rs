//! Scenario: a library holding a live workout mid-rest and a finished one, from
//! before a running rest kept its own length, is opened by this build.
//!
//! Expected behaviour: the upgrade keeps every strength row and reads no rest
//! target, so the running rest ends at its planned length.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::strength::weight::WeightUnit;

const SCRIPT: &str = include_str!("../../src/migrations/m20261216_122707_strength_rest_target.sql");

const TABLES: [&str; 5] = [
    "strength_sessions",
    "strength_session_exercises",
    "strength_session_sets",
    "strength_session_groups",
    "strength_session_rests",
];

#[test]
fn an_upgrade_keeps_every_strength_row_and_reads_no_rest_target() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let before = {
        let conn = seed_at_version(&path, version_before(SCRIPT));
        conn.execute_batch(
            "INSERT INTO strength_sessions
                 (id, kind, started_at, created_at, current_exercise, current_set, rest_started_at)
                 VALUES ('now', 'live', 900, 900, 0, 1, 1000);
             INSERT INTO strength_sessions (id, kind, started_at, ended_at, created_at)
                 VALUES ('past', 'finished', 100, 500, 100);
             INSERT INTO strength_session_exercises
                 (session_id, position, exercise_category, exercise_name, rest_secs)
                 VALUES ('now', 0, 0, 1, 90), ('past', 0, 0, 1, 90);
             INSERT INTO strength_session_sets
                 (session_id, exercise_position, set_index, reps, done, done_at)
                 VALUES ('now', 0, 0, 10, 1, 1000), ('now', 0, 1, 10, 0, NULL),
                        ('past', 0, 0, 8, 1, 200);
             INSERT INTO strength_session_groups (session_id, group_no, rest_secs)
                 VALUES ('past', 1, 60);
             INSERT INTO strength_session_rests (session_id, seq, started_at, duration_secs)
                 VALUES ('past', 0, 200, 60);",
        )
        .unwrap();
        TABLES.map(|table| row_count(&conn, table))
    };

    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(TABLES.map(|table| row_count(&conn, table)), before);

    let live = engine.live_strength_session().unwrap().unwrap();
    assert_eq!(live.rest_target_secs, None);
    assert_eq!(
        live.focus_state(WeightUnit::Kilogram, &Default::default())
            .rest_ends_at,
        Some(1090)
    );
    let past = engine.get_strength_session("past").unwrap().unwrap();
    assert_eq!(past.rest_target_secs, None);
}
