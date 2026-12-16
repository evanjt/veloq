//! Moving a section or a route to the id it was backed up under moves every
//! row that names it, so nothing is left pointing at the id it had here.

use rusqlite::params;

use super::{IdColumn, ROUTE_ID_COLUMNS, SECTION_ID_COLUMNS, named, rekey};
use crate::persistence::PersistentEngine;

fn listed(columns: &[IdColumn], table: &str, column: &str) -> bool {
    columns
        .iter()
        .any(|held| held.table == table && held.column == column)
}

/// A table added later that keys on a section or a route by the usual column
/// name is moved with it, or a restore leaves its rows on an id nothing holds.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_column_keyed_on_a_section_or_route_is_moved() {
    let engine = PersistentEngine::in_memory().unwrap();
    let tables: Vec<String> = engine
        .db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let mut missing = Vec::new();
    for table in tables {
        let columns: Vec<String> = engine
            .db
            .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for column in columns {
            let held = match column.as_str() {
                "section_id" => listed(SECTION_ID_COLUMNS, &table, &column),
                "route_id" => listed(ROUTE_ID_COLUMNS, &table, &column),
                _ => true,
            };
            if !held {
                missing.push(format!("{table}.{column}"));
            }
        }
    }
    assert!(missing.is_empty(), "not moved with its id: {missing:?}");
}

fn count(engine: &PersistentEngine, sql: &str, id: &str) -> i64 {
    engine.db.query_row(sql, [id], |row| row.get(0)).unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_moved_section_takes_its_traversals_number_pin_and_badges() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute_batch(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES ('ride-a', 'Ride', 0, 1, 0, 1);
             INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
                 VALUES ('s_here', 'auto', 'Ride', '[]', 900);
             INSERT INTO section_activities (section_id, activity_id, direction, start_index, end_index)
                 VALUES ('s_here', 'ride-a', 'same', 0, 9);
             INSERT INTO section_pins (section_id, version, created_at) VALUES ('s_here', 1, '2024-01-01');
             INSERT INTO section_history (section_id, at, kind) VALUES ('s_here', '2024-01-01', 'formed');",
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_indicators
                 (activity_id, indicator_type, target_id, target_name, direction, lap_time, trend,
                  computed_at)
             VALUES ('ride-a', 'section_pr', ?1, 'Climb', 'same', 100.0, 1, 0)",
            params!["s_here"],
        )
        .unwrap();
    let number = count(
        &engine,
        "SELECT number FROM section_numbers WHERE section_id = ?1",
        "s_here",
    );

    rekey(&engine.db, SECTION_ID_COLUMNS, "s_here", "s_kept").unwrap();

    assert!(!named(&engine.db, SECTION_ID_COLUMNS, "s_here").unwrap());
    for sql in [
        "SELECT COUNT(*) FROM sections WHERE id = ?1",
        "SELECT COUNT(*) FROM section_activities WHERE section_id = ?1",
        "SELECT COUNT(*) FROM section_pins WHERE section_id = ?1",
        "SELECT COUNT(*) FROM section_history WHERE section_id = ?1",
        "SELECT COUNT(*) FROM activity_indicators WHERE target_id = ?1",
    ] {
        assert_eq!(count(&engine, sql, "s_kept"), 1, "{sql}");
    }
    assert_eq!(
        count(
            &engine,
            "SELECT number FROM section_numbers WHERE section_id = ?1",
            "s_kept"
        ),
        number,
        "the section keeps its number"
    );
    assert_eq!(
        count(
            &engine,
            "SELECT activity_count FROM sections WHERE id = ?1",
            "s_kept"
        ),
        1,
        "the moved traversal still counts"
    );
}
