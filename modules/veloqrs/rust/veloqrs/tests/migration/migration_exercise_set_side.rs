//! Scenario: a library from each release in the field holds a watch session's
//! sets, stored before a set kept the side its file named, and is opened by
//! this build. The session's file is then parsed again with a left and a right
//! set.
//!
//! Expected behaviour: the upgrade keeps every set, each reading no side, and
//! the sides the parse stores read back on the next open.

use super::migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::fit::{FitExerciseSet, SetSide};

fn reopen(path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    engine
}

fn count(conn: &Connection) -> i64 {
    conn.query_row("SELECT count(*) FROM exercise_sets", [], |row| row.get(0))
        .expect("count the sets")
}

fn set_of(order: u32, side: Option<SetSide>) -> FitExerciseSet {
    FitExerciseSet {
        set_order: order,
        exercise_category: 23,
        exercise_name: Some(24),
        set_type: 0,
        repetitions: Some(8),
        weight_kg: Some(22.5),
        duration_secs: Some(30.0),
        start_time: Some(1_767_592_800 + 60 * i64::from(order)),
        corrected_from: None,
        side,
    }
}

fn sides(engine: &PersistentEngine, activity_id: &str) -> Vec<Option<SetSide>> {
    engine
        .get_exercise_sets(activity_id)
        .expect("read the sets")
        .iter()
        .map(|set| set.side)
        .collect()
}

fn upgrade_and_parse_again(path: &Path, release: &str) {
    let before = {
        let conn = Connection::open(path).unwrap();
        assert!(
            !columns_of(&conn, "exercise_sets").contains(&"side".to_string()),
            "{release}"
        );
        conn.execute(
            "INSERT INTO exercise_sets
                 (activity_id, set_order, exercise_category, exercise_name, set_type,
                  repetitions, weight_kg)
             VALUES ('one-arm-row', 0, 23, 24, 0, 8, 22.5),
                    ('one-arm-row', 1, 23, 24, 0, 8, 22.5)",
            [],
        )
        .unwrap();
        count(&conn)
    };

    let engine = reopen(path);
    {
        let conn = Connection::open(path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{release}");
        assert!(
            columns_of(&conn, "exercise_sets").contains(&"side".to_string()),
            "{release}"
        );
        assert_eq!(count(&conn), before, "{release}");
    }
    assert_eq!(sides(&engine, "one-arm-row"), [None, None], "{release}");

    engine
        .store_exercise_sets(
            "one-arm-row",
            &[
                set_of(0, Some(SetSide::Left)),
                set_of(1, Some(SetSide::Right)),
                set_of(2, None),
            ],
        )
        .unwrap();
    drop(engine);

    let engine = reopen(path);
    assert_eq!(
        sides(&engine, "one-arm-row"),
        [Some(SetSide::Left), Some(SetSide::Right), None],
        "{release}"
    );
}

#[test]
fn each_release_upgrades_with_every_set_kept_and_takes_the_side_a_parse_stores() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        match release.library {
            Some(library) => replay_library(&Connection::open(&path).unwrap(), library),
            None => drop(seed_at_version(&path, release.user_version)),
        }
        upgrade_and_parse_again(&path, release.name);
    }
}
