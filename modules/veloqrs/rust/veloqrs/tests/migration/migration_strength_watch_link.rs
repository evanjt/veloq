//! Scenario: a library holding a live lift, written before a watch could
//! follow one, is opened by this build, and a watch joins the lift.
//!
//! Expected behaviour: the lift is kept where it was, the watch is sent its
//! plan, and its first press ticks the set once even when it is sent again
//! after the library is opened again.

use super::migration_support::*;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn reopen(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    engine
}

const PRESS: &str =
    r#"{"k":"ev","v":1,"id":"lift","q":1,"p":1,"t":1800000040,"e":0,"s":0,"m":"end"}"#;

#[test]
fn a_live_lift_from_before_the_watch_link_is_followed_by_a_watch() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261222_064500_strength_watch_link.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO strength_sessions (id, kind, started_at, created_at, current_exercise, current_set)
             VALUES ('lift', 'live', 1800000000, 1800000000, 0, 0);
         INSERT INTO strength_session_exercises (session_id, position, exercise_category, exercise_name, rest_secs)
             VALUES ('lift', 0, 23, 2, 90);
         INSERT INTO strength_session_sets (session_id, exercise_position, set_index, reps, weight_kg)
             VALUES ('lift', 0, 0, 8, 40.0), ('lift', 0, 1, 8, 40.0);",
    )
    .unwrap();
    drop(seed);

    let engine = reopen(&path);
    let joined = engine.watch_join(1_800_000_010).expect("join");
    assert_eq!(joined[0]["sets"].as_array().map(Vec::len), Some(2));
    assert!(engine.watch_message(PRESS).expect("press").changed);
    drop(engine);

    let engine = reopen(&path);
    let again = engine.watch_message(PRESS).expect("press again");
    assert!(!again.changed);
    let session = engine.live_strength_session().unwrap().expect("live");
    let done: Vec<bool> = session.exercises[0].sets.iter().map(|s| s.done).collect();
    assert_eq!(done, vec![true, false]);
}
