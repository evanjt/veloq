//! An unnamed route is shown as its number behind the current language's route
//! word. The number is stored apart from any name the athlete typed, so it
//! reads the same in every language and two routes never share one.

use std::collections::{BTreeSet, HashMap};

use rusqlite::params;

use super::{PersistentEngine, RouteGroup};
use crate::persistence::NAME_TRANSLATIONS;

fn group(id: &str, members: &[&str]) -> RouteGroup {
    RouteGroup {
        group_id: id.to_string(),
        representative_id: members[0].to_string(),
        activity_ids: members.iter().map(|member| member.to_string()).collect(),
        sport_type: "Ride".to_string(),
        bounds: None,
        custom_name: None,
        best_time: None,
        avg_time: None,
        best_pace: None,
        best_activity_id: None,
    }
}

/// Sets the process-wide route word and puts the default back on drop, so a
/// failing assertion cannot leave another test minting in the wrong language.
struct RouteWord;

impl RouteWord {
    fn set(word: &str) -> Self {
        NAME_TRANSLATIONS.write().unwrap().route_word = word.to_string();
        RouteWord
    }
}

impl Drop for RouteWord {
    fn drop(&mut self) {
        NAME_TRANSLATIONS.write().unwrap().route_word = "Route".to_string();
    }
}

fn save(engine: &mut PersistentEngine, groups: Vec<RouteGroup>) {
    engine.groups = groups;
    engine.route_identity_reseed();
    engine.save_groups().unwrap();
}

fn stored_numbers(engine: &PersistentEngine) -> HashMap<String, u32> {
    let mut stmt = engine
        .db
        .prepare("SELECT route_id, number FROM route_numbers")
        .unwrap();
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn the_store_refuses_two_routes_on_one_number() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let insert = "INSERT INTO route_numbers (route_id, number) VALUES (?, ?)";
    engine.db.execute(insert, params!["r_1", 7]).unwrap();
    assert!(engine.db.execute(insert, params!["r_2", 7]).is_err());
    assert!(engine.db.execute(insert, params!["r_3", 0]).is_err());
}

#[test]
fn a_regroup_that_splits_and_merges_leaves_no_two_routes_on_one_number() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    let _word = RouteWord::set("Route");
    save(
        &mut engine,
        vec![
            group("r_1", &["a", "b", "c", "d"]),
            group("r_2", &["e", "f"]),
            group("r_3", &["g"]),
        ],
    );
    assert_eq!(
        stored_numbers(&engine),
        HashMap::from([
            ("r_1".to_string(), 1),
            ("r_2".to_string(), 2),
            ("r_3".to_string(), 3)
        ])
    );

    // r_1 splits in two and r_3 is folded into r_2.
    engine.groups = vec![
        group("r_1", &["a", "b"]),
        group("r_4", &["c", "d"]),
        group("r_2", &["e", "f", "g"]),
    ];
    engine.save_groups().unwrap();

    let numbers = stored_numbers(&engine);
    assert_eq!(
        numbers.get("r_1"),
        Some(&1),
        "a surviving route was renumbered"
    );
    assert_eq!(
        numbers.get("r_2"),
        Some(&2),
        "a surviving route was renumbered"
    );
    assert_eq!(
        numbers.get("r_3"),
        Some(&3),
        "a dissolved route lost its number"
    );
    assert_eq!(numbers.get("r_4"), Some(&4));
    let distinct: BTreeSet<u32> = numbers.values().copied().collect();
    assert_eq!(distinct.len(), numbers.len(), "{numbers:?}");
}

#[test]
fn the_record_backup_carries_the_numbers_of_retired_routes() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    save(
        &mut engine,
        vec![group("r_a", &["a1"]), group("r_b", &["b1"])],
    );
    save(&mut engine, vec![group("r_a", &["a1"])]);

    let payload = crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    let carried: Vec<(String, i64)> = payload
        .entries
        .iter()
        .filter(|row| row.table == "route_numbers")
        .map(|row| {
            (
                row.values["route_id"].as_str().unwrap().to_string(),
                row.values["number"].as_i64().unwrap(),
            )
        })
        .collect();
    assert!(carried.contains(&("r_b".to_string(), 2)), "{carried:?}");
}
