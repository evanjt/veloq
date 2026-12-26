//! Every action the athlete takes on a section, and every removal of a ride a
//! section held, leaves one history row with its kind, actor and ride. An
//! edit that is refused leaves none, and a deleted section stays on the
//! retired list.
//!
//! Scenario: three detected sections on separate ground, each with one ride.
//! Expected behaviour: each action in the table adds exactly the rows it names.

use super::bulk_acceptance::engine_holding;
use super::registry_admit_one::{LNG, SPACING_DEG, line};
use crate::persistence::PersistentEngine;
use crate::sections::CreateSectionParams;
use serde_json::Value;

type Row = (String, Option<String>, Value);

fn rows(engine: &PersistentEngine) -> Vec<(String, Row)> {
    let mut stmt = engine
        .db
        .prepare("SELECT section_id, kind, actor, details FROM section_history ORDER BY id")
        .unwrap();
    stmt.query_map([], |row| {
        let details: Option<String> = row.get(3)?;
        Ok((
            row.get::<_, String>(0)?,
            (
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                details
                    .and_then(|d| serde_json::from_str(&d).ok())
                    .unwrap_or(Value::Null),
            ),
        ))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

/// The rows `act` adds, as (section, kind, actor).
fn added(
    engine: &mut PersistentEngine,
    act: impl FnOnce(&mut PersistentEngine),
) -> Vec<(String, String, String)> {
    let before = rows(engine).len();
    act(engine);
    rows(engine)
        .into_iter()
        .skip(before)
        .map(|(id, (kind, actor, _))| (id, kind, actor.unwrap_or_default()))
        .collect()
}

fn row(section: &str, kind: &str, actor: &str) -> (String, String, String) {
    (section.into(), kind.into(), actor.into())
}

#[test]
fn each_athlete_action_on_a_section_leaves_one_row() {
    let (mut engine, ids) = engine_holding(3);
    let (a, b) = (ids[0].clone(), ids[1].clone());

    assert_eq!(
        added(&mut engine, |e| {
            e.exclude_activity_from_section(&a, "ride-0").unwrap()
        }),
        vec![row(&a, "excluded", "athlete")]
    );
    assert_eq!(
        added(&mut engine, |e| {
            e.include_activity_in_section(&a, "ride-0").unwrap()
        }),
        vec![row(&a, "included", "athlete")]
    );
    assert_eq!(
        added(&mut engine, |e| {
            e.set_sections_enabled(&[a.clone(), b.clone()], false)
                .unwrap()
        }),
        vec![row(&a, "hidden", "athlete"), row(&b, "hidden", "athlete")]
    );
    assert_eq!(
        added(&mut engine, |e| {
            e.set_sections_enabled(&[a.clone()], true).unwrap()
        }),
        vec![row(&a, "shown", "athlete")]
    );
    engine.accept_sections(&[a.clone()]).unwrap();
    assert_eq!(
        added(&mut engine, |e| e.unaccept_sections(&[a.clone()]).unwrap()),
        vec![row(&a, "unaccepted", "athlete")]
    );
    let version = engine
        .record_section_geometry(&a, &line(LNG + SPACING_DEG), true, None)
        .unwrap();
    assert!(engine.pin_section_geometry(&a, version).unwrap());
    assert_eq!(
        added(&mut engine, |e| e.unpin_section_by_athlete(&a).unwrap()),
        vec![row(&a, "unpinned", "athlete")]
    );
    assert!(
        added(&mut engine, |e| e.unpin_section_by_athlete(&a).unwrap()).is_empty(),
        "an unpin with no pin changes nothing"
    );
}

#[test]
fn a_refused_exclusion_leaves_no_row() {
    let (mut engine, ids) = engine_holding(2);

    let rows = added(&mut engine, |e| {
        assert!(e.exclude_activity_from_section(&ids[0], "ride-1").is_err());
        assert!(
            e.set_sections_enabled(&[ids[0].clone(), "nope".into()], false)
                .is_err()
        );
    });

    assert!(rows.is_empty(), "{rows:?}");
}

#[test]
fn a_drawn_section_attached_ride_and_delete_are_told() {
    let (mut engine, ids) = engine_holding(1);
    engine
        .add_activity("extra".into(), line(LNG + SPACING_DEG), "Ride".into())
        .unwrap();

    assert_eq!(
        added(&mut engine, |e| {
            assert!(e.rematch_activity_to_section("extra", &ids[0]).unwrap())
        }),
        vec![row(&ids[0], "attached", "athlete")]
    );

    let mut drawn = String::new();
    let rows = added(&mut engine, |e| {
        drawn = e
            .create_section(CreateSectionParams {
                sport_type: "Ride".into(),
                polyline: line(LNG + 9.0 * SPACING_DEG),
                distance_meters: 1_000.0,
                name: None,
                source_activity_id: None,
                start_index: None,
                end_index: None,
            })
            .unwrap()
    });
    assert_eq!(rows, vec![row(&drawn, "drawn", "athlete")]);

    let rows = added(&mut engine, |e| e.delete_section(&drawn).unwrap());
    assert!(
        rows.contains(&row(&drawn, "dissolved", "athlete")),
        "{rows:?}"
    );
    assert!(
        engine
            .retired_sections()
            .iter()
            .any(|retired| retired.section_id == drawn)
    );
}

#[test]
fn removing_a_ride_tells_each_section_it_was_in_with_who_removed_it() {
    let (mut engine, ids) = engine_holding(2);

    let removed = added(&mut engine, |e| e.remove_activity("ride-0").unwrap());
    assert_eq!(removed, vec![row(&ids[0], "activity_removed", "athlete")]);
    let told = rows(&engine);
    let (_, (_, _, details)) = told.last().unwrap();
    assert_eq!(details["left"], serde_json::json!(["ride-0"]));
    assert_eq!(details["left_count"], 1);

    let rows = added(&mut engine, |e| {
        e.remove_departed_activity("ride-1").unwrap();
    });
    assert_eq!(rows, vec![row(&ids[1], "activity_removed", "source")]);
}

fn route_rows(engine: &PersistentEngine) -> Vec<(String, String, Option<String>, Value)> {
    let mut stmt = engine
        .db
        .prepare("SELECT route_id, kind, actor, details FROM route_history WHERE run_key IS NULL ORDER BY id")
        .unwrap();
    stmt.query_map([], |row| {
        let details: Option<String> = row.get(3)?;
        Ok((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            details
                .and_then(|d| serde_json::from_str(&d).ok())
                .unwrap_or(Value::Null),
        ))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

#[test]
fn each_athlete_action_on_a_route_leaves_one_row_with_its_before_and_after() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    for id in ["r1", "r2", "r3"] {
        engine
            .add_activity(id.into(), line(LNG), "Ride".into())
            .unwrap();
    }
    let route = engine.get_groups()[0].group_id.clone();
    let told = |engine: &PersistentEngine| {
        route_rows(engine)
            .into_iter()
            .filter(|(id, kind, ..)| *id == route && kind != "formed" && kind != "joined")
            .map(|(_, kind, actor, details)| (kind, actor.unwrap_or_default(), details))
            .collect::<Vec<_>>()
    };
    let start = told(&engine).len();

    engine.set_route_name(&route, Some("Lake loop")).unwrap();
    engine.set_route_name(&route, None).unwrap();
    engine.exclude_activity_from_route(&route, "r2").unwrap();
    engine.include_activity_in_route(&route, "r2").unwrap();
    engine.set_route_representative(&route, "r3").unwrap();
    engine.reset_route_representative(&route).unwrap();
    assert!(
        engine
            .exclude_activity_from_route(&route, "nobody")
            .is_err()
    );

    let rows = told(&engine);
    let kinds: Vec<&str> = rows[start..].iter().map(|(k, ..)| k.as_str()).collect();
    assert_eq!(
        kinds,
        [
            "renamed",
            "renamed",
            "excluded",
            "included",
            "reference_set",
            "reference_reset"
        ]
    );
    assert!(rows[start..].iter().all(|(_, actor, _)| actor == "athlete"));
    assert_eq!(rows[start].2["name"]["after"], "Lake loop");
    assert_eq!(rows[start + 1].2["name"]["before"], "Lake loop");
    assert_eq!(
        rows[start + 2].2["activities_out"],
        serde_json::json!(["r2"])
    );
    assert_eq!(
        rows[start + 3].2["activities_in"],
        serde_json::json!(["r2"])
    );
    assert_eq!(rows[start + 4].2["reference"]["after"], "r3");
    assert_eq!(rows[start + 5].2["reference"]["before"], "r3");
}
