//! Scenario: a library from each release in the field, and a development library holding a lift
//! in review and a finished one from before a session kept the account it started under, the
//! name typed in its review, whether a stop ended it and a file its save owes, is opened by this
//! build.
//!
//! Expected behaviour: every release upgrades to this build. The development library keeps every
//! strength row, the lift in review is still the live one with its sets, and a new start saves it
//! with them.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::strength_live::StartFrom;
use veloqrs::persistence::strength_sessions::SessionKind;

const SCRIPT: &str = include_str!("../../src/migrations/m20261225_235504_lift_settle_state.sql");

const TABLES: [&str; 3] = [
    "strength_sessions",
    "strength_session_exercises",
    "strength_session_sets",
];

const NEW_COLUMNS: [&str; 4] = [
    "account_id",
    "draft_name",
    "end_proved",
    "unwritten_recording",
];

#[test]
fn every_release_upgrades_with_the_lift_columns() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        match release.library {
            Some(dump) => replay_library(&Connection::open(&path).unwrap(), dump),
            None => drop(seed_at_version(&path, release.user_version)),
        }

        drop(PersistentEngine::new(path.to_str().unwrap()).expect("open"));

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        let columns = columns_of(&conn, "strength_sessions");
        for column in NEW_COLUMNS {
            assert!(
                columns.iter().any(|c| c == column),
                "{}: {column}",
                release.name
            );
        }
    }
}

#[test]
fn a_lift_in_review_survives_the_upgrade_and_a_start_saves_it() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let before = {
        let conn = seed_at_version(&path, version_before(SCRIPT));
        conn.execute_batch(
            "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
                 VALUES ('past', 'finished', 'local-r1', 100, 500, 100),
                        ('review', 'live', NULL, 1000, 1400, 1000);
             INSERT INTO strength_session_exercises (session_id, position, exercise_category, exercise_name)
                 VALUES ('past', 0, 0, 1), ('review', 0, 0, 1);
             INSERT INTO strength_session_sets (session_id, exercise_position, set_index, reps, done, done_at)
                 VALUES ('past', 0, 0, 8, 1, 200),
                        ('review', 0, 0, 8, 1, 1100),
                        ('review', 0, 1, 8, 1, 1300);",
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
    let review = engine.live_strength_session().unwrap().unwrap();
    assert_eq!(
        (review.id.as_str(), review.ended_at),
        ("review", Some(1400))
    );

    engine
        .start_live_strength_session(&StartFrom::Blank, 50_000)
        .unwrap();

    let saved = engine.get_strength_session("review").unwrap().unwrap();
    assert_eq!(saved.kind, SessionKind::Finished);
    assert_eq!(saved.exercises[0].sets.iter().filter(|s| s.done).count(), 2);
}
