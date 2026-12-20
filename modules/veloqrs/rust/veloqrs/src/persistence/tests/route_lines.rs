//! Scenario: a library's routes are regrouped, one route's representative is
//! chosen by hand, and the catalogue is wiped, each through the writer the app
//! uses.
//!
//! Expected behaviour: the layer read holds a line for exactly the committed
//! routes of two or more activities, each its representative's encoded
//! signature, and holds nothing once the groups it was built from are gone.

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::schema::old_library;
use crate::{GpsPoint, RouteGroup};

fn track(latitude: f64) -> Vec<GpsPoint> {
    (0..200)
        .map(|index| GpsPoint::new(latitude + f64::from(index) * 0.00001, 7.0))
        .collect()
}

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

fn library(engine: &mut PersistentEngine) {
    for (id, latitude) in [
        ("a", 46.0),
        ("b", 46.0),
        ("c", 47.0),
        ("d", 47.001),
        ("e", 48.0),
        ("f", 48.0),
        ("g", 49.0),
    ] {
        engine
            .add_activity(id.into(), track(latitude), "Ride".into())
            .unwrap();
    }
}

fn save(engine: &mut PersistentEngine, groups: Vec<RouteGroup>) {
    engine.groups = groups;
    engine.route_identity_reseed();
    engine.save_groups().unwrap();
}

fn three_routes_regrouped_to_two(engine: &mut PersistentEngine) {
    library(engine);
    save(
        engine,
        vec![
            group("r_1", &["a", "b"]),
            group("r_2", &["c", "d"]),
            group("r_3", &["e", "f"]),
        ],
    );
    save(
        engine,
        vec![
            group("r_1", &["a", "b"]),
            group("r_2", &["c", "d", "e", "f"]),
            group("r_4", &["g"]),
        ],
    );
}

fn encoded_signature(conn: &Connection, activity_id: &str) -> Vec<u8> {
    let signature = crate::persistence::activities::pooled::signature(conn, activity_id)
        .expect("stored signature");
    crate::persistence::codec::encode_polyline(&signature.points)
}

fn route_ids(lines: &[RouteLine]) -> Vec<&str> {
    lines.iter().map(|line| line.route_id.as_str()).collect()
}

fn layer_of(conn: &Connection) -> Option<Vec<RouteLine>> {
    pooled::layer(conn).unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_regroup_leaves_a_line_for_each_route_it_kept() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    three_routes_regrouped_to_two(&mut engine);

    let lines = layer_of(&engine.db).expect("a current layer");
    assert_eq!(route_ids(&lines), ["r_1", "r_2"]);
    assert_eq!(lines[0].polyline, encoded_signature(&engine.db, "a"));
    assert_eq!(lines[1].polyline, encoded_signature(&engine.db, "c"));
    assert!(lines.iter().all(|line| line.number.is_some()));
    let route_count: i64 = engine
        .db
        .query_row("SELECT route_count FROM route_line_layer", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(route_count, 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_representative_choice_changes_only_its_own_line() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    three_routes_regrouped_to_two(&mut engine);
    let before = layer_of(&engine.db).expect("a current layer");

    engine.set_route_representative("r_2", "d").unwrap();

    let after = layer_of(&engine.db).expect("a current layer after the choice");
    assert_eq!(route_ids(&after), ["r_1", "r_2"]);
    assert_eq!(after[0], before[0]);
    assert_eq!(after[1].polyline, encoded_signature(&engine.db, "d"));
    assert_ne!(after[1].polyline, before[1].polyline);
    assert_eq!(after[1].number, before[1].number);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clearing_routes_and_sections_leaves_no_lines() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    three_routes_regrouped_to_two(&mut engine);
    assert!(layer_of(&engine.db).is_some());

    engine.clear_routes_and_sections().unwrap();

    assert_eq!(layer_of(&engine.db), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clearing_derived_data_leaves_no_lines() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    three_routes_regrouped_to_two(&mut engine);
    assert!(layer_of(&engine.db).is_some());

    engine.clear_derived().unwrap();

    assert_eq!(layer_of(&engine.db), None);
}

#[test]
fn clearing_the_library_leaves_no_lines() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    three_routes_regrouped_to_two(&mut engine);
    assert!(layer_of(&engine.db).is_some());

    engine.clear().unwrap();

    assert_eq!(layer_of(&engine.db), None);
    let rows: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM route_line_layer", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(rows, 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_layer_from_an_older_generation_reads_as_none() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    three_routes_regrouped_to_two(&mut engine);
    assert!(layer_of(&engine.db).is_some());

    engine
        .db
        .execute(
            "UPDATE route_line_layer SET generation = generation - 1",
            [],
        )
        .unwrap();

    assert_eq!(layer_of(&engine.db), None);
}

#[test]
fn a_stale_layer_is_rebuilt_on_the_foreground_load() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let path = path.to_str().unwrap();
    {
        let mut engine = PersistentEngine::new(path).unwrap();
        three_routes_regrouped_to_two(&mut engine);
        engine
            .db
            .execute(
                "UPDATE route_line_layer SET generation = generation - 1, layer = x''",
                [],
            )
            .unwrap();
    }

    let mut engine = PersistentEngine::new(path).unwrap();
    engine.load().unwrap();

    let lines = layer_of(&engine.db).expect("the load rebuilt the layer");
    assert_eq!(route_ids(&lines), ["r_1", "r_2"]);
}

/// The schema before the layer, which every library this build opens comes
/// through on its way to the table.
const SCHEMA_BEFORE_THE_LAYER: usize = 57;

#[test]
fn a_library_upgraded_with_stored_groups_reads_its_lines_after_the_load() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let current = dir.path().join("current.db");
    {
        let mut engine = PersistentEngine::new(current.to_str().unwrap()).unwrap();
        library(&mut engine);
    }
    let path = dir.path().join("upgraded.db");
    {
        let old = old_library::create_at_schema(&path, SCHEMA_BEFORE_THE_LAYER);
        old_library::carry_rows_from(&old, &current);
        old.execute_batch(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
             VALUES ('r_1', 'a', '[\"a\",\"b\"]', 'Ride', 2),
                    ('r_2', 'c', '[\"c\"]', 'Ride', 1);
             INSERT INTO route_numbers (route_id, number) VALUES ('r_1', 1), ('r_2', 2);",
        )
        .unwrap();
    }
    let path = path.to_str().unwrap();

    let mut engine = PersistentEngine::new(path).unwrap();
    engine.load().unwrap();

    let lines = layer_of(&engine.db).expect("the load built the layer");
    assert_eq!(
        lines,
        vec![RouteLine {
            route_id: "r_1".to_string(),
            number: Some(1),
            representative_id: "a".to_string(),
            polyline: encoded_signature(&engine.db, "a"),
        }]
    );
}

fn line_of(route_id: &str, number: Option<u32>, points: &[GpsPoint]) -> RouteLine {
    RouteLine {
        route_id: route_id.to_string(),
        number,
        representative_id: String::new(),
        polyline: crate::persistence::codec::encode_polyline(points),
    }
}

fn answered(conn: &Connection) -> serde_json::Value {
    let text = crate::basemap::route_lines_collection(conn).expect("the layer reads");
    serde_json::from_str(&text).expect("the answer is JSON")
}

fn answered_ids(answer: &serde_json::Value) -> Vec<String> {
    answer["features"]
        .as_array()
        .expect("features")
        .iter()
        .map(|feature| feature["properties"]["id"].as_str().unwrap().to_string())
        .collect()
}

fn answered_positions(feature: &serde_json::Value) -> Vec<(f64, f64)> {
    feature["geometry"]["coordinates"]
        .as_array()
        .expect("positions")
        .iter()
        .map(|position| {
            (
                position[0].as_f64().expect("lng"),
                position[1].as_f64().expect("lat"),
            )
        })
        .collect()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_geo_answer_draws_each_route_with_a_line_in_layer_order() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let generation = read_group_generation(&engine.db).unwrap();
    // A non-finite pair cannot reach the layer, the codec writes it as zero,
    // so the finite guard is pinned on the writer in `basemap::geo`.
    let long = track(46.0);
    let single = vec![GpsPoint::new(47.0, 7.0)];
    let other = track(48.123_456_7);
    write_layer(
        &engine.db,
        generation,
        &[
            line_of("r_1", Some(1), &long),
            line_of("r_2", Some(2), &single),
            line_of("r_3", None, &other),
        ],
    )
    .unwrap();

    let answer = answered(&engine.db);

    assert_eq!(answered_ids(&answer), ["r_1", "r_3"]);
    let features = answer["features"].as_array().expect("features");
    assert_eq!(features[0]["id"], "r_1");
    assert_eq!(features[0]["properties"]["number"], 1);
    assert_eq!(features[1]["properties"]["number"], serde_json::Value::Null);
    for (feature, points) in [(&features[0], &long), (&features[1], &other)] {
        let stored = crate::persistence::codec::decode_polyline(
            &crate::persistence::codec::encode_polyline(points),
        )
        .expect("decodes");
        let drawn = answered_positions(feature);
        assert_eq!(drawn.len(), stored.len());
        for ((lng, lat), point) in drawn.iter().zip(&stored) {
            assert!(
                (lng - point.longitude).abs() < 1e-6,
                "{lng} {}",
                point.longitude
            );
            assert!(
                (lat - point.latitude).abs() < 1e-6,
                "{lat} {}",
                point.latitude
            );
        }
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_geo_answer_follows_a_regroup_and_is_empty_for_a_stale_layer() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    library(&mut engine);
    save(
        &mut engine,
        vec![group("r_1", &["a", "b"]), group("r_2", &["c", "d"])],
    );
    assert_eq!(answered_ids(&answered(&engine.db)), ["r_1", "r_2"]);

    save(
        &mut engine,
        vec![group("r_2", &["c", "d"]), group("r_3", &["e", "f"])],
    );
    assert_eq!(answered_ids(&answered(&engine.db)), ["r_2", "r_3"]);

    engine
        .db
        .execute(
            "UPDATE route_line_layer SET generation = generation - 1",
            [],
        )
        .unwrap();
    assert_eq!(
        crate::basemap::route_lines_collection(&engine.db).unwrap(),
        r#"{"type":"FeatureCollection","features":[]}"#
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_geo_answer_is_empty_with_no_layer() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();

    assert_eq!(
        crate::basemap::route_lines_collection(&engine.db).unwrap(),
        r#"{"type":"FeatureCollection","features":[]}"#
    );
}

fn ride(latitude: f64, east: f64) -> Vec<GpsPoint> {
    (0..200)
        .map(|index| GpsPoint::new(latitude + f64::from(index) * 0.0001, 7.0 + east))
        .collect()
}

/// Scenario: a regroup patches the layer rather than drawing it again, and a
/// route's representative had its track replaced since its line was drawn.
///
/// Expected behaviour: the patched layer is the layer a rebuild draws, the
/// moved representative's line drawn from its new signature.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_regroup_redraws_the_line_of_a_representative_whose_track_moved() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    for (id, latitude, east) in [
        ("a", 46.0, 0.0),
        ("b", 46.0, 0.00002),
        ("c", 46.0, 0.00004),
        ("d", 47.0, 0.0),
        ("e", 47.0, 0.00002),
    ] {
        engine
            .add_activity(id.into(), ride(latitude, east), "Ride".into())
            .unwrap();
    }
    engine.get_groups();
    let route = engine
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "a"))
        .expect("a route holds a")
        .clone();
    let before = layer_of(&engine.db).expect("a current layer");

    engine
        .add_activity(
            route.representative_id.clone(),
            ride(46.0, 0.00003),
            "Ride".into(),
        )
        .unwrap();
    engine
        .add_activity("f".into(), ride(48.0, 0.0), "Ride".into())
        .unwrap();
    engine.get_groups();

    let patched = layer_of(&engine.db).expect("a current layer after the regroup");
    let representative = &engine
        .groups
        .iter()
        .find(|group| group.group_id == route.group_id)
        .expect("the route survives")
        .representative_id;
    let line = patched
        .iter()
        .find(|line| line.route_id == route.group_id)
        .expect("the route keeps its line");
    assert_eq!(line.polyline, encoded_signature(&engine.db, representative));
    assert_ne!(
        Some(line),
        before.iter().find(|line| line.route_id == route.group_id)
    );
    rebuild(&engine.db).unwrap();
    assert_eq!(Some(patched), layer_of(&engine.db));
}
