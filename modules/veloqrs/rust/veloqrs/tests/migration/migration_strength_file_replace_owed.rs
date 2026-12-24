//! Scenario: a library holding a lift recorded on the phone whose upload
//! landed, written before a correction could owe intervals.icu a new file, is
//! opened by this build, and the athlete corrects one of its sets.
//!
//! Expected behaviour: the upgrade keeps the lift and owes nothing for it,
//! and the correction owes one replacement, a file carrying the corrected set.

use super::migration_support::*;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::strength_sessions::RecordedSetEdit;

const SCRIPT: &str =
    include_str!("../../src/migrations/m20261222_074524_strength_file_replace_owed.sql");

#[test]
fn an_upgraded_landed_lift_owes_a_replacement_only_once_corrected() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(&path, version_before(SCRIPT));
    seed.execute_batch(
        "INSERT INTO strength_sessions
             (id, kind, activity_key, intervals_id, started_at, ended_at, created_at)
             VALUES ('lift', 'finished', 'i5', 'i5', 1800000000, 1800000600, 1800000000);
         INSERT INTO strength_session_exercises
             (session_id, position, exercise_category, exercise_name)
             VALUES ('lift', 0, 0, 1);
         INSERT INTO strength_session_sets
             (session_id, exercise_position, set_index, reps, weight_kg, done, done_at)
             VALUES ('lift', 0, 0, 8, 21.0, 1, 1800000100),
                    ('lift', 0, 1, 8, 21.0, 1, 1800000200);
         INSERT INTO ride_uploads (activity_id, target, state, upstream_ref)
             VALUES ('i5', 'intervals', 'uploaded', 'i5');",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    assert!(
        engine
            .owed_strength_file_replacements("", i64::MAX)
            .unwrap()
            .is_empty()
    );
    assert_eq!(engine.project_recorded_sessions().unwrap(), 1);
    assert_eq!(
        engine.strength_description_sent("lift").unwrap(),
        None,
        "an upgraded lift has no description kept, so none is rewritten"
    );

    engine
        .edit_recorded_strength_set(
            "i5",
            &RecordedSetEdit::Values {
                set_order: 1,
                reps: Some(6),
                weight_kg: Some(18.5),
                duration_secs: None,
                side: None,
            },
            dir.path(),
        )
        .unwrap();

    let owed = engine
        .owed_strength_file_replacements("", i64::MAX)
        .unwrap();
    assert_eq!(owed.len(), 1);
    assert_eq!(owed[0].intervals_id, "i5");
    let session = engine.get_strength_session("lift").unwrap().unwrap();
    let sets: Vec<_> = session.exercises[0]
        .sets
        .iter()
        .map(|s| (s.reps, s.weight_kg))
        .collect();
    assert_eq!(sets, vec![(Some(8), Some(21.0)), (Some(6), Some(18.5))]);
    let rows = engine.get_exercise_sets("i5").unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(
        (rows[1].repetitions, rows[1].weight_kg),
        (Some(6), Some(18.5))
    );
}
