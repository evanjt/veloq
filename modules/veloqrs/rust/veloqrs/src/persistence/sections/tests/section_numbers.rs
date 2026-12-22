//! A section with no name of its own is shown as its number behind the current
//! language's section word. The number is stored apart from the name, held by
//! every section from the moment its row appears, and unique by constraint.

use std::collections::{BTreeMap, HashMap};

use rusqlite::params;
use tracematch::{Direction, FrequentSection, GpsPoint, SectionPortion};

use crate::persistence::PersistentEngine;
use crate::persistence::sections::SectionNameError;
use crate::persistence::sections::numbers::{numbered_label, unnamed_labels, unnamed_labels_for};

fn track(offset: f64) -> Vec<GpsPoint> {
    (0..50)
        .map(|i| GpsPoint::new(46.0 + offset + i as f64 * 0.0005, 7.0))
        .collect()
}

fn detected(id: &str, members: usize) -> FrequentSection {
    let activity_ids: Vec<String> = (0..members).map(|i| format!("a{i}")).collect();
    FrequentSection {
        id: id.to_string(),
        name: None,
        sport_type: "Ride".to_string(),
        polyline: track(0.0),
        representative_activity_id: "a0".to_string(),
        representative_range: None,
        representative_reversed: false,
        activity_ids: activity_ids.clone(),
        activity_portions: activity_ids
            .iter()
            .map(|activity_id| SectionPortion {
                activity_id: activity_id.clone(),
                start_index: 0,
                end_index: 50,
                distance_meters: 2500.0,
                direction: Direction::Same,
            })
            .collect(),
        visit_count: members as u32,
        distance_meters: 2500.0,
        activity_traces: HashMap::new(),
        confidence: 0.8,
        observation_count: members as u32,
        average_spread: 10.0,
        point_density: vec![members as u32; 50],
        scale: Some("medium".to_string()),
        is_user_defined: false,
        stability: 1.0,
        version: 1,
        updated_at: None,
        created_at: None,
        elevation_gain_m: None,
        avg_grade_percent: None,
        enrichment: Default::default(),
        rank: None,
    }
}

fn engine_with_rides(rides: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    for i in 0..rides {
        engine
            .add_activity(format!("a{i}"), track(0.0), "Ride".to_string())
            .unwrap();
    }
    engine
}

/// Put `sections` in the auto catalogue the way a detection apply does.
fn detect(engine: &mut PersistentEngine, sections: Vec<FrequentSection>) {
    engine.sections.retain(|s| s.is_user_defined);
    engine
        .sections
        .extend(sections.into_iter().map(std::sync::Arc::new));
    engine.save_sections_with_events(&[]).unwrap();
}

fn insert_row(engine: &PersistentEngine, id: &str, section_type: &str, name: Option<&str>) {
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, is_user_defined)
             VALUES (?, ?, ?, 'Ride', '[]', 100.0, ?)",
            params![id, section_type, name, section_type == "custom"],
        )
        .unwrap();
}

fn numbers(engine: &PersistentEngine) -> BTreeMap<String, u32> {
    let mut stmt = engine
        .db
        .prepare("SELECT section_id, number FROM section_numbers")
        .unwrap();
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn the_store_refuses_a_second_section_on_one_number() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = engine_with_rides(0);
    insert_row(&engine, "s_a", "auto", None);
    insert_row(&engine, "s_b", "auto", None);
    assert_eq!(numbers(&engine).len(), 2);

    let duplicate = engine.db.execute(
        "UPDATE section_numbers SET number = 1 WHERE section_id = 's_b'",
        [],
    );
    assert!(duplicate.is_err(), "two sections took number 1");
    let zero = engine.db.execute(
        "INSERT INTO section_numbers (section_id, number) VALUES ('s_c', 0)",
        [],
    );
    assert!(zero.is_err(), "a section took number 0");
}

#[test]
fn a_rewrite_of_the_catalogue_keeps_each_number_and_never_reissues_a_dropped_one() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = engine_with_rides(3);
    detect(
        &mut engine,
        vec![detected("s_a", 3), detected("s_b", 2), detected("s_c", 1)],
    );
    let first = numbers(&engine);
    assert_eq!(first.len(), 3);

    detect(&mut engine, vec![detected("s_c", 3), detected("s_a", 1)]);
    assert_eq!(numbers(&engine).get("s_a"), first.get("s_a"));
    assert_eq!(numbers(&engine).get("s_c"), first.get("s_c"));
    assert_eq!(numbers(&engine).get("s_b"), first.get("s_b"));

    detect(
        &mut engine,
        vec![detected("s_c", 3), detected("s_a", 1), detected("s_d", 1)],
    );
    assert_eq!(numbers(&engine).get("s_d"), Some(&4));

    detect(
        &mut engine,
        vec![detected("s_a", 3), detected("s_b", 2), detected("s_c", 1)],
    );
    assert_eq!(
        numbers(&engine).get("s_b"),
        first.get("s_b"),
        "a dissolved section that is detected again comes back under its number"
    );
}

#[test]
fn every_writer_takes_the_next_number_after_the_highest_issued_without_naming_one() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = engine_with_rides(0);
    insert_row(&engine, "s_1", "auto", None);
    insert_row(&engine, "s_2", "auto", None);
    insert_row(&engine, "s_3", "auto", None);
    insert_row(&engine, "split_child", "custom", None);
    insert_row(&engine, "merge_survivor", "custom", Some("Harbour climb"));
    engine
        .db
        .execute("DELETE FROM sections WHERE id = 's_2'", [])
        .unwrap();
    engine
        .db
        .execute("DELETE FROM section_numbers WHERE section_id = 's_2'", [])
        .unwrap();
    insert_row(&engine, "late", "auto", None);

    assert_eq!(
        numbers(&engine),
        BTreeMap::from([
            ("s_1".to_string(), 1),
            ("s_3".to_string(), 3),
            ("split_child".to_string(), 4),
            ("merge_survivor".to_string(), 5),
            ("late".to_string(), 6),
        ])
    );
}

/// Scenario: an earlier build stored a number past a `u32` on one unnamed
/// section, the way a restore used to place it.
///
/// Expected behaviour: that section shows no label, and each other unnamed
/// section keeps its own, on the list read and on the read by id.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_number_past_a_label_drops_only_its_own_label() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = engine_with_rides(0);
    insert_row(&engine, "high", "auto", None);
    insert_row(&engine, "first", "auto", None);
    insert_row(&engine, "second", "auto", None);
    engine
        .db
        .execute(
            "UPDATE section_numbers SET number = 4294967296 WHERE section_id = 'high'",
            [],
        )
        .unwrap();

    let word = crate::persistence::get_section_word();
    let ids = ["high", "first", "second"];
    for labels in [
        unnamed_labels(&engine.db),
        unnamed_labels_for(&engine.db, &ids),
    ] {
        assert!(!labels.contains_key("high"), "{labels:?}");
        assert_eq!(labels.get("first"), Some(&numbered_label(&word, 2)));
        assert_eq!(labels.get("second"), Some(&numbered_label(&word, 3)));
    }
}

/// Scenario: an earlier build stored a number past a `u32` on one section, and
/// an unnumbered section is left to number when the schema check runs.
///
/// Expected behaviour: the check numbers the unnumbered section and completes,
/// so the library still opens, and the stored number stays as it was.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_number_past_a_label_does_not_stop_the_schema_check() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = engine_with_rides(0);
    insert_row(&engine, "high", "auto", None);
    insert_row(&engine, "unnumbered", "auto", None);
    engine
        .db
        .execute(
            "UPDATE section_numbers SET number = 4294967296 WHERE section_id = 'high'",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "DELETE FROM section_numbers WHERE section_id = 'unnumbered'",
            [],
        )
        .unwrap();

    crate::persistence::sections::numbers::ensure_section_numbers(&engine.db, false)
        .expect("the schema check completes");
    let kept: i64 = engine
        .db
        .query_row(
            "SELECT number FROM section_numbers WHERE section_id = 'high'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(kept, 4294967296);
    let fresh: i64 = engine
        .db
        .query_row(
            "SELECT number FROM section_numbers WHERE section_id = 'unnumbered'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(fresh > 0 && fresh < 4294967296, "{fresh}");
}

#[test]
fn deleting_a_section_keeps_its_number_retired() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = engine_with_rides(0);
    insert_row(&engine, "mine", "custom", None);
    insert_row(&engine, "other", "custom", None);
    engine.load_sections().unwrap();

    engine.delete_section("mine").unwrap();
    assert_eq!(numbers(&engine).get("mine"), Some(&1));
    insert_row(&engine, "next", "custom", None);
    assert_eq!(numbers(&engine).get("next"), Some(&3));
}

#[test]
fn the_record_backup_carries_the_numbers_of_retired_sections() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = engine_with_rides(2);
    insert_row(&engine, "mine_a", "custom", None);
    insert_row(&engine, "mine_b", "custom", None);
    engine.merge_user_sections("mine_a", "mine_b").unwrap();

    let payload = crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    let carried: Vec<(String, i64)> = payload
        .entries
        .iter()
        .filter(|row| row.table == "section_numbers")
        .map(|row| {
            (
                row.values["section_id"].as_str().unwrap().to_string(),
                row.values["number"].as_i64().unwrap(),
            )
        })
        .collect();
    assert!(carried.contains(&("mine_b".to_string(), 2)), "{carried:?}");
}

#[test]
fn a_name_for_a_section_that_no_longer_exists_is_refused() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = engine_with_rides(0);

    assert_eq!(
        engine.set_section_name("gone", Some("Kiln track")),
        Err(SectionNameError::NotFound("gone".to_string()))
    );
}
