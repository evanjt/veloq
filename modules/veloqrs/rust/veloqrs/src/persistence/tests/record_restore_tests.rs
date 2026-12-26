use serde_json::json;
use tempfile::TempDir;
use tracematch::GpsPoint;

use super::PersistentEngine;
use crate::persistence::library_sources::{self as sources, FfiSourceKind};

fn ride() -> Vec<GpsPoint> {
    (0..80)
        .map(|i| GpsPoint {
            latitude: 46.2 + f64::from(i) * 0.000_09,
            longitude: 7.36 + f64::from(i) * 0.000_11,
            elevation: None,
        })
        .collect()
}

#[test]
fn test_restore_pin_waits_for_its_activity_and_then_places_on_local_ground() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("restore.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    let line = ride();
    let payload = json!({
        "version": 1,
        "entries": [{
            "table": "section_pins",
            "values": {"section_id": "foreign-id", "version": 7},
            "ground": {
                "rep_activity_id": "old-ride",
                "rep_start_index": 10,
                "rep_end_index": 40,
                "point_count": 80,
                "polyline_json": serde_json::to_string(&line[10..40]).unwrap()
            }
        }]
    });
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.unplaced, 1);
    assert_eq!(result.missing_activity_ids, ["old-ride"]);

    engine
        .add_activity("old-ride".to_string(), line, "Ride".to_string())
        .unwrap();
    engine.db.execute(
        "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters) VALUES ('local-id', 'auto', 'Ride', ?1, 1000)",
        [serde_json::to_string(&ride()[10..40]).unwrap()],
    ).unwrap();
    let result = engine.retry_record_restore().unwrap();
    assert_eq!(result.placed, 1);
    let pinned: (String, i64) = engine
        .db
        .query_row("SELECT section_id, version FROM section_pins", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .unwrap();
    assert_eq!(pinned, ("local-id".to_string(), 7));
    let stored = engine.get_gps_track("old-ride").unwrap();
    assert_eq!(version_line(&engine, "local-id", 7), stored[10..40]);
}

/// The line a stored version draws, rebuilt from its ride where it names one.
fn version_line(engine: &PersistentEngine, section_id: &str, version: i64) -> Vec<GpsPoint> {
    engine
        .section_geometry_polyline(section_id, version)
        .expect("the version draws a line")
}

#[test]
fn test_restore_forced_match_waits_for_its_ride_then_cuts_and_records_it() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("forced.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    let line = ride();
    let section_line = line[10..40].to_vec();
    let section_id = engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: section_line.clone(),
            distance_meters: tracematch::matching::calculate_route_distance(&section_line),
            name: Some("Hill".to_string()),
            source_activity_id: None,
            start_index: None,
            end_index: None,
        })
        .unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_forced_matches",
        "values": {"section_id": "foreign-id", "activity_id": "attached-ride",
            "forced_at": 1_700_000_000},
        "ground": {"polyline_json": serde_json::to_string(&section_line).unwrap()}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.placed, 0);
    assert_eq!(result.unplaced, 1);
    assert_eq!(result.missing_activity_ids, ["attached-ride"]);

    engine
        .add_activity("attached-ride".to_string(), line, "Ride".to_string())
        .unwrap();
    engine
        .db
        .execute(
            "DELETE FROM section_activities WHERE activity_id = 'attached-ride'",
            [],
        )
        .unwrap();
    let result = engine.retry_record_restore().unwrap();
    assert_eq!((result.placed, result.unplaced), (1, 0));
    let record: (String, i64) = engine
        .db
        .query_row(
            "SELECT section_id, forced_at FROM section_forced_matches
             WHERE activity_id = 'attached-ride'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(record, (section_id.clone(), 1_700_000_000));
    let rows: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_activities
             WHERE section_id = ?1 AND activity_id = 'attached-ride'",
            [&section_id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(rows > 0);
}

/// A backup from a newer Veloq carries rows of tables this build does not
/// declare. Each is skipped and counted, and the rows this build does carry
/// still place.
#[test]
fn test_rows_of_a_table_this_build_does_not_declare_are_counted_as_skipped() {
    let source = PersistentEngine::in_memory().unwrap();
    crate::persistence::week_plan::apply(
        &source.db,
        crate::persistence::week_plan::WeekPlanCommand::Add {
            draft: crate::persistence::week_plan::WeekPlanDraft {
                week: "2026-01-05".to_owned(),
                day: Some("2026-01-06".to_owned()),
                sport: "Run".to_owned(),
                text: "Hills".to_owned(),
                saved_workout_id: None,
                copied_from_activity_id: None,
                follow: None,
                ..Default::default()
            },
        },
        100,
    )
    .unwrap();
    let mut payload = serde_json::to_value(
        crate::persistence::record_backup::collect_record_payload(&source.db).unwrap(),
    )
    .unwrap();
    let entries = payload["entries"].as_array_mut().unwrap();
    for id in ["r1", "r2"] {
        entries.push(json!({"table": "planning_routines", "values": {"id": id}}));
    }

    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.placed, result.unknown_rows), (1, 2));
    let lines: i64 = fresh
        .db
        .query_row("SELECT COUNT(*) FROM week_plan_lines", [], |r| r.get(0))
        .unwrap();
    assert_eq!(lines, 1);
}

/// A table this build declares but does not carry is its own bookkeeping, so
/// a restore that meets one does not report it as a row it lost.
#[test]
fn test_rows_of_this_builds_own_bookkeeping_are_not_counted_as_skipped() {
    for table in ["identity_state", "schema_info"] {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let payload = json!({"version": 1, "entries": [{"table": table, "values": {"key": "k"}}]});
        let result = engine.restore_record_json(&payload.to_string()).unwrap();
        assert_eq!(result.unknown_rows, 0, "{table}");
    }
}

fn history_payload(section_id: &str, extra: Vec<serde_json::Value>) -> serde_json::Value {
    let line = serde_json::to_string(&ride()[10..40]).unwrap();
    let mut entries = vec![json!({
        "table": "section_history",
        "values": {"section_id": section_id, "at": "2025-01-01 00:00:00",
            "kind": "dissolved", "details": "{}"},
        "ground": {"polyline_json": line}
    })];
    entries.extend(extra);
    json!({"version": 1, "entries": entries})
}

fn history_rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT COUNT(*) FROM section_history", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn test_history_without_a_section_is_kept_until_detection_settles() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-wait.db").to_str().unwrap()).unwrap();
    let payload = history_payload("gone-id", vec![]);
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(
        (result.placed, result.unplaced, result.not_restored),
        (0, 1, 0)
    );
    assert_eq!(engine.retry_record_restore().unwrap().not_restored, 0);
    assert_eq!(pending_rows(&engine), 1);
}

#[test]
fn test_settled_detection_reports_history_with_no_section_as_not_restored() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-drop.db").to_str().unwrap()).unwrap();
    let payload = history_payload("gone-id", vec![]);
    engine.restore_record_json(&payload.to_string()).unwrap();
    let result = engine.settle_record_restore().unwrap();
    assert_eq!((result.unplaced, result.not_restored), (0, 1));
    assert_eq!(pending_rows(&engine), 0);
    assert_eq!(history_rows(&engine), 0);
    assert_eq!(engine.not_restored_history_count().unwrap(), 1);
    assert!(engine.unplaced_records().unwrap().is_empty());
    engine.settle_record_restore().unwrap();
    assert_eq!(engine.not_restored_history_count().unwrap(), 1);
}

#[test]
fn test_settled_detection_keeps_history_of_a_pinned_section_waiting() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-pinned.db").to_str().unwrap()).unwrap();
    let pin = json!({
        "table": "section_pins",
        "values": {"section_id": "pinned-id", "version": 1},
        "ground": {"rep_activity_id": "absent-ride", "rep_start_index": 0,
            "rep_end_index": 20, "point_count": null, "polyline_json": null}
    });
    let payload = history_payload("pinned-id", vec![pin]);
    engine.restore_record_json(&payload.to_string()).unwrap();
    let result = engine.settle_record_restore().unwrap();
    assert_eq!(result.not_restored, 0);
    assert_eq!(pending_rows(&engine), 2);
}

fn grounded_history(ride_id: &str, point_count: usize, line: Option<&[GpsPoint]>) -> String {
    json!({"version": 1, "entries": [{
        "table": "section_history",
        "values": {"section_id": "gone-id", "at": "2025-01-01 00:00:00",
            "kind": "dissolved", "details": "{}"},
        "ground": {"rep_activity_id": ride_id, "rep_start_index": 10,
            "rep_end_index": 40, "point_count": point_count,
            "polyline_json": line.map(|line| serde_json::to_string(line).unwrap())}
    }]})
    .to_string()
}

#[test]
fn test_history_with_no_ground_is_not_restored_at_once() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-bare.db").to_str().unwrap()).unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_history",
        "values": {"section_id": "gone-id", "at": "2025-01-01 00:00:00",
            "kind": "archived", "details": "{}"}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.unplaced, result.not_restored), (0, 1));
    assert_eq!(pending_rows(&engine), 0);
    assert!(engine.unplaced_records().unwrap().is_empty());
}

#[test]
fn test_history_whose_stored_ride_cannot_rebuild_its_ground_is_not_restored() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-recount.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("old-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let result = engine
        .restore_record_json(&grounded_history("old-ride", 95, None))
        .unwrap();
    assert_eq!((result.unplaced, result.not_restored), (0, 1));
    assert_eq!(pending_rows(&engine), 0);
}

#[test]
fn test_history_on_a_ride_detection_has_seen_with_no_section_is_not_restored() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-seen.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("old-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    engine
        .save_processed_activity_ids(&["old-ride".to_string()])
        .unwrap();
    let stored = engine.get_gps_track("old-ride").unwrap();
    let result = engine
        .restore_record_json(&grounded_history("old-ride", 80, Some(&stored[10..40])))
        .unwrap();
    assert_eq!((result.unplaced, result.not_restored), (0, 1));
    assert_eq!(pending_rows(&engine), 0);
    assert_eq!(history_rows(&engine), 0);
    assert!(engine.unplaced_records().unwrap().is_empty());
}

#[test]
fn test_history_on_a_ride_detection_has_not_seen_keeps_waiting() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-unseen.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("old-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let stored = engine.get_gps_track("old-ride").unwrap();
    let result = engine
        .restore_record_json(&grounded_history("old-ride", 80, Some(&stored[10..40])))
        .unwrap();
    assert_eq!((result.unplaced, result.not_restored), (1, 0));
    assert_eq!(engine.retry_record_restore().unwrap().not_restored, 0);
    assert_eq!(pending_rows(&engine), 1);
}

#[test]
fn test_history_on_a_ride_still_owed_keeps_waiting() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-owed.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    let result = engine
        .restore_record_json(&grounded_history("owed-ride", 80, None))
        .unwrap();
    assert_eq!((result.unplaced, result.not_restored), (1, 0));
    assert_eq!(engine.settle_record_restore().unwrap().not_restored, 0);
    assert_eq!(pending_rows(&engine), 1);
}

#[test]
fn test_history_with_a_carried_line_on_a_ride_still_owed_survives_a_detection_save() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-owed-line.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    engine
        .add_activity("other-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let stored = engine.get_gps_track("other-ride").unwrap();
    let result = engine
        .restore_record_json(&grounded_history("owed-ride", 80, Some(&stored[10..40])))
        .unwrap();
    assert_eq!((result.unplaced, result.not_restored), (1, 0));
    assert_eq!(engine.settle_record_restore().unwrap().not_restored, 0);
    assert_eq!(pending_rows(&engine), 1);
    assert_eq!(engine.not_restored_history_count().unwrap(), 0);
}

#[test]
fn test_history_on_a_ride_the_server_has_lost_is_not_restored() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-lost.db").to_str().unwrap()).unwrap();
    engine
        .restore_record_json(&grounded_history("lost-ride", 80, None))
        .unwrap();
    engine
        .mark_record_activity_unavailable("lost-ride")
        .unwrap();
    let result = engine.retry_record_restore().unwrap();
    assert_eq!((result.unplaced, result.not_restored), (0, 1));
    assert_eq!(pending_rows(&engine), 0);
}

#[test]
fn test_discarding_waiting_records_clears_them_and_releases_held_numbers() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("discard-waiting.db").to_str().unwrap()).unwrap();
    let payload = json!({"version": 1, "entries": [
        {"table": "section_history",
            "values": {"section_id": "gone-id", "at": "2025-01-01 00:00:00",
                "kind": "formed", "details": "{}"},
            "ground": {"rep_activity_id": "owed-ride", "rep_start_index": 10,
                "rep_end_index": 40, "point_count": 80, "polyline_json": null}},
        {"table": "section_numbers",
            "values": {"section_id": "gone-id", "number": 12, "section_type": "auto"},
            "ground": {"rep_activity_id": "owed-ride", "rep_start_index": 10,
                "rep_end_index": 40, "point_count": 80, "polyline_json": null}},
        {"table": "section_intents",
            "values": {"id": "far-climb", "kind": "named", "name": "Far climb",
                "sport_type": "Ride",
                "polyline_json": serde_json::to_string(&ride()[10..40]).unwrap()}}
    ]});
    engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(engine.unplaced_records().unwrap().len(), 2);
    let held = |engine: &PersistentEngine| -> i64 {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM section_numbers WHERE section_id LIKE 'restored:%'",
                [],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(held(&engine), 1);

    engine.discard_unplaced_records().unwrap();
    assert_eq!(pending_rows(&engine), 0);
    assert!(engine.unplaced_records().unwrap().is_empty());
    assert!(engine.owed_record_activities().unwrap().is_empty());
    assert_eq!(held(&engine), 0);
    engine.discard_unplaced_records().unwrap();
    assert_eq!(pending_rows(&engine), 0);
}

#[test]
fn test_restore_forced_match_with_no_ground_is_given_up() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("forced-bare.db").to_str().unwrap()).unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_forced_matches",
        "values": {"section_id": "gone-id", "activity_id": "attached-ride",
            "forced_at": 1_700_000_000}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.unplaced, result.not_restored), (0, 1));
    assert_eq!(pending_rows(&engine), 0);
    assert!(engine.unplaced_records().unwrap().is_empty());
}

#[test]
fn test_restore_forced_match_without_a_matching_section_stays_waiting() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("forced-none.db").to_str().unwrap()).unwrap();
    let line = ride();
    engine
        .add_activity(
            "attached-ride".to_string(),
            line.clone(),
            "Ride".to_string(),
        )
        .unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_forced_matches",
        "values": {"section_id": "foreign-id", "activity_id": "attached-ride",
            "forced_at": 1_700_000_000},
        "ground": {"polyline_json": serde_json::to_string(&line[10..40]).unwrap()}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.placed, result.unplaced), (0, 1));
    let kept: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM section_forced_matches", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(kept, 0);
}

#[test]
fn test_restore_pin_builds_durable_section_without_detection() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("pin-only.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("old-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let stored = engine.get_gps_track("old-ride").unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_pins", "values": {"section_id": "foreign-id", "version": 7},
        "ground": {"rep_activity_id": "old-ride", "rep_start_index": 10,
            "rep_end_index": 40, "point_count": 80,
            "polyline_json": serde_json::to_string(&stored[10..40]).unwrap()}
    }]});
    assert_eq!(
        engine
            .restore_record_json(&payload.to_string())
            .unwrap()
            .placed,
        1
    );
    let (id, kind, durable, version): (String, String, i64, i64) = engine
        .db
        .query_row(
            "SELECT s.id, s.section_type, s.is_user_defined, p.version
         FROM sections s JOIN section_pins p ON p.section_id = s.id",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_ne!(id, "foreign-id");
    assert_eq!((kind.as_str(), durable, version), ("auto", 1, 7));
    assert_eq!(engine.stored_section_polyline(&id).unwrap(), stored[10..40]);
    let (activity, start, end, blob): (String, u32, u32, Vec<u8>) = engine
        .db
        .query_row(
            "SELECT rep_activity_id, rep_start_index, rep_end_index, blob
         FROM section_geometry WHERE section_id = ? AND version = 7",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!((activity.as_str(), start, end), ("old-ride", 10, 40));
    assert!(
        blob.is_empty(),
        "a version its ride rebuilds holds the range alone, as the ledger stores it"
    );
    assert_eq!(version_line(&engine, &id, 7), stored[10..40]);
    assert_eq!(
        engine
            .restore_record_json(&payload.to_string())
            .unwrap()
            .unplaced,
        0
    );
    let section_count: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM sections", [], |r| r.get(0))
        .unwrap();
    assert_eq!(section_count, 1);
}

#[test]
fn test_restore_pin_on_a_stored_ride_that_no_longer_rebuilds_places_on_its_line() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("pin-recount.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("old-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let stored = engine.get_gps_track("old-ride").unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_pins", "values": {"section_id": "foreign-id", "version": 3},
        "ground": {"rep_activity_id": "old-ride", "rep_start_index": 10,
            "rep_end_index": 40, "point_count": 95,
            "polyline_json": serde_json::to_string(&stored[10..40]).unwrap()}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.placed, result.unplaced), (1, 0));
    let (id, version): (String, i64) = engine
        .db
        .query_row("SELECT section_id, version FROM section_pins", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap();
    assert_eq!(version, 3);
    assert_eq!(engine.stored_section_polyline(&id).unwrap(), stored[10..40]);
    let source: String = engine
        .db
        .query_row(
            "SELECT source FROM section_geometry WHERE section_id = ? AND version = 3",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(source, "orphaned");
}

#[test]
fn test_settled_section_number_with_a_stored_ride_and_no_section_is_released() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("number-settle.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("old-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let stored = engine.get_gps_track("old-ride").unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_numbers",
        "values": {"section_id": "gone-id", "number": 12, "section_type": "auto"},
        "ground": {"rep_activity_id": "old-ride", "rep_start_index": 10,
            "rep_end_index": 40, "point_count": 95,
            "polyline_json": serde_json::to_string(&stored[10..40]).unwrap()}
    }]});
    engine.restore_record_json(&payload.to_string()).unwrap();
    let held = |engine: &PersistentEngine| -> i64 {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM section_numbers WHERE section_id LIKE 'restored:%'",
                [],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!((pending_rows(&engine), held(&engine)), (1, 1));
    let result = engine.settle_record_restore().unwrap();
    assert_eq!(result.unplaced, 0);
    assert_eq!((pending_rows(&engine), held(&engine)), (0, 0));
}

#[test]
fn test_restore_named_intent_reports_dormancy_until_ground_exists() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("names.db").to_str().unwrap()).unwrap();
    let line = serde_json::to_string(&ride()[10..40]).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO section_intents (id, kind, polyline_json, name, sport_type)
         VALUES ('local-name', 'named', ?1, 'Existing name', 'Ride')",
            [line.clone()],
        )
        .unwrap();
    let payload = json!({
        "version": 1,
        "entries": [{
            "table": "section_intents",
            "values": {"id": "foreign-id", "kind": "named", "name": "Morning climb",
                "sport_type": "Ride", "polyline_json": line}
        }]
    });
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.unplaced, 1);
    assert_eq!(engine.unplaced_records().unwrap().len(), 1);
    assert_eq!(
        engine.unplaced_records().unwrap()[0].name.as_deref(),
        Some("Morning climb")
    );
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES ('local-id', 'auto', 'Ride', ?1, 1000)",
            [serde_json::to_string(&ride()[10..40]).unwrap()],
        )
        .unwrap();
    assert!(engine.unplaced_records().unwrap().is_empty());
}

/// Scenario: a disabled or removed corridor was recorded while its section's
/// line would not decode, so the backup carries the intent with an empty line.
/// Expected behaviour: the intent restores under its section's own id and keeps suppressing; a
/// named intent with no line stays dropped, since it is matched by ground.
#[test]
fn test_restore_keeps_a_suppression_intent_recorded_with_an_empty_line() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("empty-line.db").to_str().unwrap()).unwrap();
    let payload = json!({"version": 1, "entries": [
        {"table": "section_intents",
         "values": {"id": "s-disabled", "kind": "disabled", "polyline_json": "[]"}},
        {"table": "section_intents",
         "values": {"id": "s-deleted", "kind": "deleted", "polyline_json": "[]"}},
        {"table": "section_intents",
         "values": {"id": "s-named", "kind": "named", "polyline_json": "[]"}}
    ]});
    engine.restore_record_json(&payload.to_string()).unwrap();
    let mut held: Vec<(String, String)> = engine
        .db
        .prepare("SELECT id, kind FROM section_intents ORDER BY id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    held.sort();
    assert_eq!(
        held,
        vec![
            ("s-deleted".to_string(), "deleted".to_string()),
            ("s-disabled".to_string(), "disabled".to_string()),
        ]
    );
}

/// Scenario: a backup holding removed, deleted and not-a-lift intents is
/// restored, then restored again from a backup the restore itself wrote.
/// Expected behaviour: each intent keeps the section id it names, one row per
/// id and kind however often it is restored, and a name stays prefixed.
#[test]
fn test_restore_keeps_section_keyed_intents_under_the_section_id() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("keyed.db").to_str().unwrap()).unwrap();
    let line = serde_json::to_string(&ride()[10..40]).unwrap();
    let payload = json!({"version": 1, "entries": [
        {"table": "section_intents",
         "values": {"id": "s-1", "kind": "disabled", "polyline_json": line}},
        {"table": "section_intents",
         "values": {"id": "s-1", "kind": "deleted", "polyline_json": line}},
        {"table": "section_intents",
         "values": {"id": "s-1", "kind": "lift", "polyline_json": line}},
        {"table": "section_intents",
         "values": {"id": "s-1", "kind": "named", "name": "Hill", "polyline_json": line}}
    ]})
    .to_string();
    engine.restore_record_json(&payload).unwrap();
    engine.restore_record_json(&payload).unwrap();
    let mut held: Vec<(String, String)> = engine
        .db
        .prepare("SELECT id, kind FROM section_intents")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    held.sort();
    assert_eq!(
        held,
        vec![
            ("ri_s-1".to_string(), "named".to_string()),
            ("s-1".to_string(), "deleted".to_string()),
            ("s-1".to_string(), "disabled".to_string()),
            ("s-1".to_string(), "lift".to_string()),
        ]
    );
}

/// Scenario: a hand-drawn section that was trimmed is restored, twice.
/// Expected behaviour: the undo line comes back with the section, so Reset
/// bounds is offered, and a second restore over the held section adds it too.
#[test]
fn test_restore_trimmed_custom_section_keeps_undo_geometry() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("custom-undo.db").to_str().unwrap()).unwrap();
    let original = serde_json::to_string(&ride()[10..40]).unwrap();
    let trimmed = ride()[15..35].to_vec();
    let payload = json!({"version": 1, "entries": [{
        "table": "sections",
        "values": {"id": "foreign-cut", "section_type": "custom", "sport_type": "Ride",
            "name": "My climb", "distance_meters": 1000, "original_polyline_json": original},
        "ground": {"rep_activity_id": "gone-ride", "rep_start_index": 15,
            "rep_end_index": 35, "point_count": 20,
            "polyline_json": serde_json::to_string(&trimmed).unwrap()}
    }]})
    .to_string();
    engine.restore_record_json(&payload).unwrap();
    engine
        .mark_record_activity_unavailable("gone-ride")
        .unwrap();
    engine.retry_record_restore().unwrap();
    let id: String = engine
        .db
        .query_row(
            "SELECT id FROM sections WHERE section_type = 'custom'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(engine.has_original_bounds(&id));

    engine
        .db
        .execute(
            "UPDATE sections SET original_polyline_blob = NULL WHERE id = ?",
            [&id],
        )
        .unwrap();
    engine.restore_record_json(&payload).unwrap();
    assert!(engine.has_original_bounds(&id), "a second restore fills it");
}

#[test]
fn test_restore_ledger_waits_outside_retired_sections_then_rekeys_by_ground() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("ledger.db").to_str().unwrap()).unwrap();
    let payload = json!({
        "version": 1,
        "entries": [{
            "table": "section_history",
            "values": {"section_id": "foreign-id", "at": "2025-01-01 00:00:00",
                "kind": "dissolved", "details": "{}", "geometry_version": 2},
            "ground": {"rep_activity_id": null, "rep_start_index": null,
                "rep_end_index": null, "point_count": null,
                "polyline_json": serde_json::to_string(&ride()[10..40]).unwrap()}
        }]
    });
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.unplaced, 1);
    let ghost_count: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM section_history", [], |r| r.get(0))
        .unwrap();
    assert_eq!(ghost_count, 0);
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES ('local-id', 'auto', 'Ride', ?1, 1000)",
            [serde_json::to_string(&ride()[10..40]).unwrap()],
        )
        .unwrap();
    assert_eq!(engine.retry_record_restore().unwrap().placed, 1);
    let local_id: String = engine
        .db
        .query_row("SELECT section_id FROM section_history", [], |r| r.get(0))
        .unwrap();
    assert_eq!(local_id, "local-id");
}

#[test]
fn test_restore_fetches_activities_named_by_a_placed_ledger_row() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("ledger-ids.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    engine
        .add_activity("recent".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let line = serde_json::to_string(&ride()[10..40]).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES ('local-id', 'auto', 'Ride', ?1, 1000)",
            [&line],
        )
        .unwrap();
    let details = json!({
        "pr_activity_id": "old-pr",
        "around": ["recent", "old-around"],
        "fork_around": ["old-fork"],
        "activity_ids": ["old-legacy", "old-pr"],
        "split_from": "foreign-section"
    })
    .to_string();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_history",
        "values": {"section_id": "foreign-section", "at": "2025-01-01 00:00:00",
            "kind": "recut", "details": details, "geometry_version": null},
        "ground": {"rep_activity_id": null, "rep_start_index": null,
            "rep_end_index": null, "point_count": null, "polyline_json": line}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.placed, 1);
    assert_eq!(result.unplaced, 0);
    assert_eq!(
        result.missing_activity_ids,
        ["old-around", "old-fork", "old-legacy", "old-pr"]
    );
}

#[test]
fn test_restore_pin_does_not_reuse_a_local_version_for_other_ground() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("versions.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("old-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let stored = engine.get_gps_track("old-ride").unwrap();
    let local_line = serde_json::to_string(&stored[10..40]).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES ('local-id', 'auto', 'Ride', ?1, 1000)",
            [local_line.clone()],
        )
        .unwrap();
    let other_blob = crate::persistence::codec::encode_polyline(&stored[40..70]);
    engine
        .db
        .execute(
            "INSERT INTO section_geometry (section_id, version, blob) VALUES ('local-id', 7, ?1)",
            [other_blob],
        )
        .unwrap();
    let payload = json!({
        "version": 1,
        "entries": [{
            "table": "section_pins", "values": {"section_id": "foreign-id", "version": 7},
            "ground": {"rep_activity_id": "old-ride", "rep_start_index": 10,
                "rep_end_index": 40, "point_count": 80, "polyline_json": local_line}
        }]
    });
    assert_eq!(
        engine
            .restore_record_json(&payload.to_string())
            .unwrap()
            .placed,
        1
    );
    let version: i64 = engine
        .db
        .query_row(
            "SELECT version FROM section_pins WHERE section_id = 'local-id'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(version_line(&engine, "local-id", version), stored[10..40]);
}

#[test]
fn test_restore_custom_cut_waits_for_source_then_uses_its_slice() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("cuts.db").to_str().unwrap()).unwrap();
    let payload = json!({
        "version": 1,
        "entries": [{
            "table": "sections",
            "values": {"id": "foreign-cut", "section_type": "custom", "sport_type": "Ride",
                "name": "My climb", "distance_meters": 1000},
            "ground": {"rep_activity_id": "old-ride", "rep_start_index": 10,
                "rep_end_index": 40, "point_count": 80, "polyline_json": null}
        }]
    });
    assert_eq!(
        engine
            .restore_record_json(&payload.to_string())
            .unwrap()
            .unplaced,
        1
    );
    engine
        .add_activity("old-ride".to_string(), ride(), "Ride".to_string())
        .unwrap();
    assert_eq!(engine.retry_record_restore().unwrap().placed, 1);
    let (id, start, end): (String, u32, u32) = engine
        .db
        .query_row(
            "SELECT id, start_index, end_index FROM sections WHERE section_type = 'custom'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_ne!(id, "foreign-cut");
    assert_eq!((start, end), (10, 39));
    assert_eq!(
        engine.stored_section_polyline(&id).unwrap(),
        engine.get_gps_track("old-ride").unwrap()[10..40]
    );
}

#[test]
fn test_restore_refuses_future_version_and_other_athlete_before_writing() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("guard.db").to_str().unwrap()).unwrap();
    engine.sign_in_for_test("athlete-one").unwrap();
    let rows = json!([{"table": "settings", "values": {"key": "units", "value": "miles"}}]);
    assert!(
        engine
            .restore_record_json(
                &json!({
                    "version": 2, "athlete_id": "athlete-one", "entries": rows
                })
                .to_string()
            )
            .is_err()
    );
    assert!(
        engine
            .restore_record_json(
                &json!({
                    "version": 1, "athlete_id": "athlete-two", "entries": rows
                })
                .to_string()
            )
            .is_err()
    );
    assert_eq!(engine.get_setting("units").unwrap(), None);
    assert!(engine.unplaced_records().unwrap().is_empty());
}

#[test]
fn test_restore_trimmed_auto_section_keeps_undo_geometry() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("trim.db").to_str().unwrap()).unwrap();
    let original = serde_json::to_string(&ride()[10..40]).unwrap();
    let trimmed = serde_json::to_string(&ride()[15..35]).unwrap();
    let payload = json!({
        "version": 1,
        "entries": [{
            "table": "sections",
            "values": {"id": "foreign-trim", "section_type": "auto", "sport_type": "Ride",
                "is_user_defined": 1, "original_polyline_json": original,
                "distance_meters": 700.0},
            "ground": {"rep_activity_id": null, "rep_start_index": null,
                "rep_end_index": null, "point_count": null, "polyline_json": trimmed}
        }]
    });
    assert_eq!(
        engine
            .restore_record_json(&payload.to_string())
            .unwrap()
            .placed,
        1
    );
    type Placed = (String, String, i64, Vec<u8>, Option<String>);
    let (id, kind, edited, undo, undo_json): Placed = engine
        .db
        .query_row(
            "SELECT id, section_type, is_user_defined, original_polyline_blob,
                    original_polyline_json FROM sections",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .unwrap();
    assert_ne!(id, "foreign-trim");
    assert_eq!((kind.as_str(), edited), ("auto", 1));
    assert_eq!(undo_json, None, "the undo line is stored as a blob");
    assert_eq!(
        crate::persistence::codec::deserialize_points(&undo).unwrap(),
        crate::persistence::codec::deserialize_points(
            &crate::persistence::codec::serialize_track_points(&ride()[10..40])
        )
        .unwrap()
    );
    assert!(engine.has_original_bounds(&id));
}

#[test]
fn test_restore_history_rekeys_colliding_geometry_version() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("history-version.db").to_str().unwrap()).unwrap();
    let line = serde_json::to_string(&ride()[10..40]).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES ('local-id', 'auto', 'Ride', ?1, 1000)",
            [line.clone()],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO section_geometry (section_id, version, blob) VALUES ('local-id', 7, ?1)",
            [crate::persistence::codec::encode_polyline(&ride()[40..70])],
        )
        .unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_history",
        "values": {"section_id": "foreign-id", "at": "2025-01-01 00:00:00",
            "kind": "recut", "details": "{}", "geometry_version": 7},
        "ground": {"rep_activity_id": null, "rep_start_index": null,
            "rep_end_index": null, "point_count": null, "polyline_json": line}
    }]});
    assert_eq!(
        engine
            .restore_record_json(&payload.to_string())
            .unwrap()
            .placed,
        1
    );
    let version: i64 = engine
        .db
        .query_row(
            "SELECT geometry_version FROM section_history WHERE section_id = 'local-id'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_ne!(version, 7);
    let blob: Vec<u8> = engine
        .db
        .query_row(
            "SELECT blob FROM section_geometry WHERE section_id = 'local-id' AND version = ?",
            [version],
            |r| r.get(0),
        )
        .unwrap();
    let expected: Vec<GpsPoint> =
        serde_json::from_str(&serde_json::to_string(&ride()[10..40]).unwrap()).unwrap();
    let canonical = crate::persistence::codec::decode_polyline(
        &crate::persistence::codec::encode_polyline(&expected),
    )
    .unwrap();
    assert_eq!(
        crate::persistence::codec::decode_polyline(&blob).unwrap(),
        canonical
    );
}

fn custom_cut(engine: &PersistentEngine) -> (String, u32, u32) {
    engine
        .db
        .query_row(
            "SELECT id, start_index, end_index FROM sections WHERE section_type = 'custom'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
}

#[test]
fn test_live_hand_cut_backed_up_restores_its_range_on_a_fresh_library() {
    let dir = TempDir::new().unwrap();
    let mut source = PersistentEngine::new(dir.path().join("source.db").to_str().unwrap()).unwrap();
    source
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let track = source.get_gps_track("ride-1").unwrap();
    source
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: track[10..41].to_vec(),
            distance_meters: 1000.0,
            name: Some("My climb".to_string()),
            source_activity_id: Some("ride-1".to_string()),
            start_index: Some(10),
            end_index: Some(40),
        })
        .unwrap();
    let payload = crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();

    let mut restored =
        PersistentEngine::new(dir.path().join("restored.db").to_str().unwrap()).unwrap();
    restored
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let result = restored
        .restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    assert_eq!(result.unplaced, 0);
    let (id, start, end) = custom_cut(&restored);
    assert_eq!((start, end), (10, 40));
    assert_eq!(
        restored.stored_section_polyline(&id).unwrap(),
        track[10..41]
    );
}

#[test]
fn test_schema_12_hand_cut_converted_restores_its_range() {
    let dir = TempDir::new().unwrap();
    let legacy_path = dir.path().join("released.db");
    let record_path = dir.path().join("record.zip");
    let mut legacy = rusqlite::Connection::open(&legacy_path).unwrap();
    PersistentEngine::migrations()
        .to_version(&mut legacy, 12)
        .unwrap();
    let line = serde_json::to_string(&ride()[2..9]).unwrap();
    legacy
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                 distance_meters, source_activity_id, start_index, end_index)
             VALUES ('old-cut', 'custom', 'Hill', 'Ride', ?1, 100, 'ride-1', 2, 8)",
            [line],
        )
        .unwrap();
    drop(legacy);
    crate::persistence::record_backup::convert_legacy_database(
        legacy_path.to_str().unwrap(),
        record_path.to_str().unwrap(),
    )
    .unwrap();
    let payload =
        crate::persistence::record_backup::read_record_zip(record_path.to_str().unwrap()).unwrap();

    let mut restored =
        PersistentEngine::new(dir.path().join("restored.db").to_str().unwrap()).unwrap();
    restored
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let result = restored
        .restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    assert_eq!(result.unplaced, 0);
    let (id, start, end) = custom_cut(&restored);
    assert_eq!((start, end), (2, 8));
    assert_eq!(
        restored.stored_section_polyline(&id).unwrap(),
        restored.get_gps_track("ride-1").unwrap()[2..9]
    );
}

/// The entry `convertLegacyBackupToRecord` writes for a `.veloq` custom
/// section: a half-open triple with neither a point count nor a line.
fn legacy_json_cut(end: u32) -> String {
    json!({"version": 1, "athlete_id": null, "entries": [{
        "table": "sections",
        "values": {"name": "Hill", "sport_type": "Ride", "section_type": "custom",
            "source_activity_id": "ride-1", "start_index": 12, "end_index": end - 1},
        "ground": {"rep_activity_id": "ride-1", "rep_start_index": 12,
            "rep_end_index": end, "point_count": null, "polyline_json": null}
    }]})
    .to_string()
}

#[test]
fn test_legacy_json_cut_lands_once_its_ride_is_stored() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("veloq-json.db").to_str().unwrap()).unwrap();
    let payload = legacy_json_cut(49);
    assert_eq!(
        engine.restore_record_json(&payload).unwrap().unplaced,
        1,
        "the ride may still arrive by id"
    );

    engine
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    assert_eq!(engine.retry_record_restore().unwrap().unplaced, 0);
    let (id, start, end) = custom_cut(&engine);
    assert_eq!((start, end), (12, 48));
    assert_eq!(
        engine.stored_section_polyline(&id).unwrap(),
        engine.get_gps_track("ride-1").unwrap()[12..49]
    );

    assert_eq!(engine.restore_record_json(&payload).unwrap().unplaced, 0);
    let cuts: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE section_type = 'custom'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(cuts, 1, "a second import of the same file adds no cut");
}

#[test]
fn test_restored_cut_leaves_a_name_another_section_shows_unwritten() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("name-clash.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let existing = engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: ride()[60..70].to_vec(),
            distance_meters: 100.0,
            name: Some("Ridge".to_string()),
            source_activity_id: Some("ride-1".to_string()),
            start_index: Some(60),
            end_index: Some(69),
        })
        .unwrap();

    let payload = legacy_json_cut(49).replace("Hill", "Ridge");
    let result = engine.restore_record_json(&payload).unwrap();
    assert_eq!(result.unplaced, 0);

    let names: Vec<(String, Option<String>)> = engine
        .db
        .prepare("SELECT id, name FROM sections WHERE section_type = 'custom'")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert_eq!(
        names.len(),
        2,
        "the restored cut lands beside the existing one"
    );
    assert!(names.iter().any(|(id, _)| *id == existing));
    let ridge = names
        .iter()
        .filter(|(_, name)| name.as_deref() == Some("Ridge"))
        .count();
    assert_eq!(ridge, 1, "no two sections show one name");
    assert_eq!(result.names_not_restored, 1);
}

#[test]
fn test_legacy_json_cut_past_its_ride_stays_unplaced() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("veloq-json-range.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let result = engine.restore_record_json(&legacy_json_cut(81)).unwrap();
    assert_eq!(
        result.unplaced, 1,
        "a range the ride cannot hold names no line"
    );
    let cuts: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE section_type = 'custom'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(cuts, 0);
}

#[test]
fn test_hand_cut_whose_source_is_gone_lands_by_its_line() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("gone-cut.db").to_str().unwrap()).unwrap();
    let line = ride()[10..40].to_vec();
    let payload = json!({"version": 1, "entries": [{
        "table": "sections",
        "values": {"id": "foreign-cut", "section_type": "custom", "sport_type": "Ride",
            "name": "My climb", "distance_meters": 1000},
        "ground": {"rep_activity_id": "gone-ride", "rep_start_index": 10,
            "rep_end_index": 40, "point_count": 80,
            "polyline_json": serde_json::to_string(&line).unwrap()}
    }]});
    let waiting = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(waiting.unplaced, 1, "the source may still arrive");

    engine
        .mark_record_activity_unavailable("gone-ride")
        .unwrap();
    assert_eq!(engine.retry_record_restore().unwrap().unplaced, 0);
    let (id, source): (String, String) = engine
        .db
        .query_row(
            "SELECT id, source_activity_id FROM sections WHERE section_type = 'custom'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(source, "gone-ride");
    assert_eq!(
        engine.stored_section_polyline(&id).unwrap().len(),
        line.len()
    );
}

/// Scenario: a full restore places the record before the rides, and the
/// hand-cut's source is an imported file ride the pack has not stored yet.
///
/// Expected behaviour: the ride is not written off while the rides are owed,
/// so the cut waits and lands with its index range when the ride arrives;
/// once detection settles, a ride that never came lands the cut by its line.
fn imported_ride_cut_payload() -> String {
    let line = ride()[10..40].to_vec();
    json!({"version": 1, "entries": [{
        "table": "sections",
        "values": {"id": "foreign-cut", "section_type": "custom", "sport_type": "Ride",
            "name": "Bridge sprint", "distance_meters": 1000},
        "ground": {"rep_activity_id": "src-file-abc", "rep_start_index": 10,
            "rep_end_index": 40, "point_count": 80,
            "polyline_json": serde_json::to_string(&line).unwrap()}
    }]})
    .to_string()
}

fn unavailable_ids(engine: &PersistentEngine) -> Vec<String> {
    engine
        .get_setting(crate::persistence::record_restore::UNAVAILABLE_KEY)
        .unwrap()
        .map(|json| serde_json::from_str(&json).unwrap())
        .unwrap_or_default()
}

#[test]
fn test_hand_cut_on_an_imported_ride_waits_for_the_ride_and_keeps_its_range() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("imported-cut.db").to_str().unwrap()).unwrap();
    let waiting = engine
        .restore_record_json(&imported_ride_cut_payload())
        .unwrap();
    assert_eq!(waiting.unplaced, 1, "the pack may still store the ride");
    assert!(
        !unavailable_ids(&engine).contains(&"src-file-abc".to_string()),
        "a ride that is still owed is not written off"
    );

    engine
        .add_activity("src-file-abc".to_string(), ride(), "Ride".to_string())
        .unwrap();
    assert_eq!(engine.retry_record_restore().unwrap().unplaced, 0);
    let (source, start, end): (String, Option<i64>, Option<i64>) = engine
        .db
        .query_row(
            "SELECT source_activity_id, start_index, end_index FROM sections
             WHERE section_type = 'custom'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(source, "src-file-abc");
    assert_eq!((start, end), (Some(10), Some(39)));
}

#[test]
fn test_ledger_row_keeps_the_line_of_the_version_it_names() {
    let dir = TempDir::new().unwrap();
    let mut source =
        PersistentEngine::new(dir.path().join("ledger-version.db").to_str().unwrap()).unwrap();
    source
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let track = source.get_gps_track("ride-1").unwrap();
    let id = source
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: track[10..41].to_vec(),
            distance_meters: 1000.0,
            name: Some("My climb".to_string()),
            source_activity_id: Some("ride-1".to_string()),
            start_index: Some(10),
            end_index: Some(40),
        })
        .unwrap();
    let older = track[20..60].to_vec();
    source
        .db
        .execute(
            "INSERT INTO section_geometry (section_id, version, encoding, blob, milestone)
             VALUES (?1, 1, 1, ?2, 1)",
            rusqlite::params![&id, crate::persistence::codec::encode_polyline(&older)],
        )
        .unwrap();
    source
        .db
        .execute(
            "INSERT INTO section_history (section_id, at, kind, details, geometry_version)
             VALUES (?1, '2025-01-01 00:00:00', 'recut', '{}', 1)",
            [&id],
        )
        .unwrap();
    let payload = crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();
    let ledger = payload
        .entries
        .iter()
        .find(|row| {
            row.table == "section_history"
                && row.values.get("kind").and_then(|kind| kind.as_str()) == Some("recut")
        })
        .unwrap();
    use base64::Engine;
    let ground = ledger.ground.as_ref().unwrap();
    assert!(ground.rep_activity_id.is_none());
    assert!(ground.polyline_json.is_none());
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(ground.polyline_encoded.as_deref().unwrap())
        .unwrap();
    let carried = crate::persistence::codec::decode_polyline(&bytes).unwrap();
    assert_eq!(carried.len(), older.len());
}

/// A section re-cut so version 2 was pruned: stored versions 1 and 3, a ledger
/// row for each of 1, 2 and 3.
fn source_with_a_pruned_version(dir: &TempDir) -> (PersistentEngine, String) {
    let mut source = PersistentEngine::new(dir.path().join("pruned.db").to_str().unwrap()).unwrap();
    source
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let track = source.get_gps_track("ride-1").unwrap();
    let id = source
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: track[10..41].to_vec(),
            distance_meters: 1000.0,
            name: Some("My climb".to_string()),
            source_activity_id: Some("ride-1".to_string()),
            start_index: Some(10),
            end_index: Some(40),
        })
        .unwrap();
    for (version, range) in [(1, 20..60), (3, 15..50)] {
        source
            .db
            .execute(
                "INSERT INTO section_geometry (section_id, version, encoding, blob, milestone)
                 VALUES (?1, ?2, 1, ?3, 0)",
                rusqlite::params![
                    &id,
                    version,
                    crate::persistence::codec::encode_polyline(&track[range])
                ],
            )
            .unwrap();
    }
    for (version, at) in [
        (1, "2025-01-01 00:00:00"),
        (2, "2025-01-02 00:00:00"),
        (3, "2025-01-03 00:00:00"),
    ] {
        source
            .db
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details, geometry_version)
                 VALUES (?1, ?2, 'recut', '{}', ?3)",
                rusqlite::params![&id, at, version],
            )
            .unwrap();
    }
    (source, id)
}

#[test]
fn test_ledger_row_of_a_pruned_version_is_flagged_and_stores_no_line_on_restore() {
    let dir = TempDir::new().unwrap();
    let (source, _) = source_with_a_pruned_version(&dir);
    let payload = crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();
    let flagged: Vec<(i64, bool)> = payload
        .entries
        .iter()
        .filter(|row| row.table == "section_history")
        .filter_map(|row| {
            Some((
                row.values.get("geometry_version")?.as_i64()?,
                row.ground.as_ref()?.version_missing,
            ))
        })
        .collect();
    assert!(flagged.contains(&(1, false)));
    assert!(flagged.contains(&(2, true)));
    assert!(flagged.contains(&(3, false)));

    let mut restored =
        PersistentEngine::new(dir.path().join("restored.db").to_str().unwrap()).unwrap();
    restored
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    restored
        .restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    let stored_two: i64 = restored
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_geometry WHERE version = 2",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(stored_two, 0, "a pruned version is not stored again");
    let named_two: i64 = restored
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_history WHERE geometry_version = 2",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(named_two, 1, "its ledger row keeps the number");
    let section_id: String = restored
        .db
        .query_row(
            "SELECT section_id FROM section_history WHERE geometry_version = 2",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let next =
        crate::persistence::sections::history::next_geometry_version(&restored.db, &section_id)
            .unwrap();
    assert!(next > 3, "a new version is minted past every number named");
}

#[test]
fn test_a_record_without_the_flag_reads_a_row_as_a_stored_version() {
    let row = json!({
        "rep_activity_id": null, "rep_start_index": null, "rep_end_index": null,
        "point_count": null, "polyline_json": null
    });
    let ground: crate::persistence::record_backup::RecordGround =
        serde_json::from_value(row).unwrap();
    assert!(!ground.version_missing);
    assert!(
        !serde_json::to_string(&ground)
            .unwrap()
            .contains("version_missing")
    );
}

/// Scenario: the athlete hid a flight from the heatmap, backed up and
/// restored onto a new phone, whose sync has not stored that flight yet.
///
/// Expected behaviour: the hidden set travels in the record and comes back
/// whole, including an activity the new library does not hold yet, and
/// nothing is left waiting.
#[test]
fn test_the_hidden_heatmap_activities_survive_a_backup_and_restore() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let mut source =
        PersistentEngine::new(dir.path().join("hidden-source.db").to_str().unwrap()).unwrap();
    source
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    source.set_heatmap_hidden("ride-1", true).unwrap();
    source.set_heatmap_hidden("flight-9", true).unwrap();
    source.set_heatmap_hidden("ride-2", true).unwrap();
    source.set_heatmap_hidden("ride-2", false).unwrap();
    let payload = crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();

    let mut restored =
        PersistentEngine::new(dir.path().join("hidden-restored.db").to_str().unwrap()).unwrap();
    let json = serde_json::to_string(&payload).unwrap();
    let result = restored.restore_record_json(&json).unwrap();

    assert_eq!(result.unplaced, 0);
    assert_eq!(
        restored.heatmap_hidden_activity_ids(),
        vec!["flight-9".to_string(), "ride-1".to_string()]
    );
    let mut reopened =
        PersistentEngine::new(dir.path().join("hidden-restored.db").to_str().unwrap()).unwrap();
    reopened.load().unwrap();
    assert_eq!(
        reopened.heatmap_hidden_activity_ids(),
        restored.heatmap_hidden_activity_ids(),
        "the restored choice was not stored"
    );
}

/// An activity the athlete left alone under a job stays left alone in the
/// library a backup restores, with the version it was left at.
#[test]
fn test_an_activity_left_alone_survives_a_backup_and_restore() {
    use crate::persistence::job_runs::BackgroundJob;
    use crate::persistence::job_skips;
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let source =
        PersistentEngine::new(dir.path().join("skip-source.db").to_str().unwrap()).unwrap();
    source.withhold_stream_backfill("ride-7").unwrap();
    assert!(
        job_skips::leave_alone(&source.db, BackgroundJob::StreamBackfill, "ride-7", 5_000).unwrap()
    );
    let payload = crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();

    let mut restored =
        PersistentEngine::new(dir.path().join("skip-restored.db").to_str().unwrap()).unwrap();
    let json = serde_json::to_string(&payload).unwrap();
    let result = restored.restore_record_json(&json).unwrap();

    assert_eq!(result.unplaced, 0);
    assert_eq!(
        job_skips::left_alone_count(&restored.db, BackgroundJob::StreamBackfill).unwrap(),
        1
    );
    assert_eq!(
        job_skips::left_alone_count(&restored.db, BackgroundJob::ElevationBackfill).unwrap(),
        0
    );
}

fn watch_sets() -> Vec<crate::fit::FitExerciseSet> {
    (0..4)
        .map(|order| crate::fit::FitExerciseSet {
            set_order: order,
            exercise_category: 23,
            exercise_name: Some(2),
            set_type: 0,
            repetitions: Some(8),
            weight_kg: Some(40.0),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
            side: None,
        })
        .collect()
}

/// A library that holds a watch session's four sets, the athlete having
/// relabelled two of them, and the record it backs up.
fn corrected_watch_payload(dir: &TempDir) -> String {
    let source =
        PersistentEngine::new(dir.path().join("sets-source.db").to_str().unwrap()).unwrap();
    source
        .store_exercise_sets("watch-1", &watch_sets())
        .unwrap();
    crate::persistence::exercise_corrections::correct(&source.db, "watch-1", &[1, 2], 28, Some(3))
        .unwrap();
    let payload = crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();
    assert_eq!(
        payload
            .entries
            .iter()
            .filter(|row| row.table == "exercise_set_corrections")
            .count(),
        2
    );
    serde_json::to_string(&payload).unwrap()
}

type Labelled = (u16, Option<u16>, Option<(u16, Option<u16>)>);

fn labels(engine: &PersistentEngine) -> Vec<Labelled> {
    engine
        .get_exercise_sets("watch-1")
        .unwrap()
        .iter()
        .map(|set| (set.exercise_category, set.exercise_name, set.corrected_from))
        .collect()
}

/// Scenario: the athlete relabelled two sets of a watch session, backed up
/// and restored onto a library that already holds the session's sets.
///
/// Expected behaviour: the two sets read as the athlete chose them, with
/// what the watch wrote beside them, and the usage counts follow.
#[test]
fn test_corrected_watch_sets_survive_a_restore_onto_the_stored_sets() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let json = corrected_watch_payload(&dir);
    let mut restored =
        PersistentEngine::new(dir.path().join("sets-restored.db").to_str().unwrap()).unwrap();
    restored
        .db
        .execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time,
              elevation_gain, sport_type)
             VALUES ('watch-1', 'Weights', 1_799_000_000, 0, 0, 0, 0, 'WeightTraining')",
            [],
        )
        .unwrap();
    restored
        .store_exercise_sets("watch-1", &watch_sets())
        .unwrap();

    let result = restored.restore_record_json(&json).unwrap();

    assert_eq!(result.unplaced, 0);
    let recorded = (23, Some(2), None);
    let chosen = (28, Some(3), Some((23, Some(2))));
    assert_eq!(labels(&restored), vec![recorded, chosen, chosen, recorded]);
    let ranked = crate::persistence::exercise_usage::ranked(&restored.db, 1_800_000_000)
        .unwrap()
        .into_iter()
        .map(|e| (e.category, e.name))
        .collect::<Vec<_>>();
    assert_eq!(
        ranked.len(),
        2,
        "both exercises are used, none of the old label alone"
    );
    assert!(ranked.contains(&(28, Some(3))));
    assert!(ranked.contains(&(23, Some(2))));
}

/// Scenario: the same record restored onto a new phone whose sync has not
/// stored the session yet.
///
/// Expected behaviour: the choice waits for the sets, and the parse that
/// stores them shows it.
#[test]
fn test_a_correction_restored_before_its_sets_is_applied_when_they_arrive() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let json = corrected_watch_payload(&dir);
    let mut restored =
        PersistentEngine::new(dir.path().join("sets-new.db").to_str().unwrap()).unwrap();

    let result = restored.restore_record_json(&json).unwrap();
    assert_eq!(result.unplaced, 0);
    assert!(restored.get_exercise_sets("watch-1").unwrap().is_empty());

    restored
        .store_exercise_sets("watch-1", &watch_sets())
        .unwrap();

    let recorded = (23, Some(2), None);
    let chosen = (28, Some(3), Some((23, Some(2))));
    assert_eq!(labels(&restored), vec![recorded, chosen, chosen, recorded]);
}

/// Expected behaviour: a correction the library already holds for a set is
/// not overwritten by the payload's.
#[test]
fn test_a_restore_keeps_the_correction_the_library_already_holds() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let json = corrected_watch_payload(&dir);
    let mut restored =
        PersistentEngine::new(dir.path().join("sets-held.db").to_str().unwrap()).unwrap();
    restored
        .store_exercise_sets("watch-1", &watch_sets())
        .unwrap();
    crate::persistence::exercise_corrections::correct(&restored.db, "watch-1", &[1], 0, Some(9))
        .unwrap();

    restored.restore_record_json(&json).unwrap();

    let read = labels(&restored);
    assert_eq!(read[1], (0, Some(9), Some((23, Some(2)))));
    assert_eq!(read[2], (28, Some(3), Some((23, Some(2)))));
}

/// Scenario: a finished lift holds one press the engine applied and one it
/// held, and a press names a lift the library no longer has. The library is
/// backed up and restored on a fresh engine.
///
/// Expected behaviour: both presses of the finished lift come back with their
/// outcomes and the press of the missing lift stays behind.
#[test]
fn test_the_watch_press_journal_of_a_finished_lift_survives_a_restore() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let source =
        PersistentEngine::new(dir.path().join("press-source.db").to_str().unwrap()).unwrap();
    source
        .db
        .execute(
            "INSERT INTO strength_sessions (id, kind, created_at) VALUES ('lift-a', 'finished', 1)",
            [],
        )
        .unwrap();
    for (session, seq, meaning, outcome) in [
        ("lift-a", 1, "end", "applied"),
        ("lift-a", 2, "carry", "held"),
        ("lift-gone", 1, "end", "applied"),
    ] {
        source
            .db
            .execute(
                "INSERT INTO strength_watch_press
                 (session_id, src, seq, at, meaning, message, outcome, received_at)
                 VALUES (?1, 'w1', ?2, 1800000000 + ?2, ?3, '{}', ?4, 1800000100)",
                rusqlite::params![session, seq, meaning, outcome],
            )
            .unwrap();
    }
    let json = serde_json::to_string(
        &crate::persistence::record_backup::collect_record_payload(&source.db).unwrap(),
    )
    .unwrap();
    let mut restored =
        PersistentEngine::new(dir.path().join("press-restored.db").to_str().unwrap()).unwrap();

    restored.restore_record_json(&json).unwrap();

    let rows: Vec<(String, u32, String)> = restored
        .db
        .prepare("SELECT session_id, seq, outcome FROM strength_watch_press ORDER BY no")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        rows,
        vec![
            ("lift-a".to_string(), 1, "applied".to_string()),
            ("lift-a".to_string(), 2, "held".to_string()),
        ]
    );
}

/// A library whose cutover retired `old-climb` over `ride-1`'s 10..40,
/// with its own registry and a tombstone for that id, backed up.
fn archived_state_payload(dir: &TempDir) -> serde_json::Value {
    let mut source =
        PersistentEngine::new(dir.path().join("archived-source.db").to_str().unwrap()).unwrap();
    source
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    crate::persistence::ride_sources::hold_for_test(&source.db, "ride-1", "ride-1");
    let track = source.get_gps_track("ride-1").unwrap();
    let version = crate::persistence::sections::history::record_archived_geometry_on(
        &source.db,
        "old-climb",
        &track[10..40],
        Some(("ride-1", 10, 40, false)),
    )
    .unwrap();
    source
        .append_section_history_at(
            "old-climb",
            crate::persistence::sections::KIND_ARCHIVED,
            Some("{\"token\":\"cutover-1\",\"name\":\"Old climb\",\"sport_type\":\"Ride\"}"),
            version,
            "2025-03-01 00:00:00",
        )
        .unwrap();
    source
        .db
        .execute(
            "INSERT INTO identity_state (key, blob) VALUES ('section_identity', X'01')",
            [],
        )
        .unwrap();
    let mut payload = serde_json::to_value(
        crate::persistence::record_backup::collect_record_payload(&source.db).unwrap(),
    )
    .unwrap();
    // A file written by another build may still carry the registry by its
    // old ids, with the tombstone that would block this library's mint.
    payload["entries"].as_array_mut().unwrap().push(json!({
        "table": "identity_state",
        "values": {"key": "section_identity", "tombstones": ["old-climb"]},
        "ground": null
    }));
    payload
}

fn ledger_ids(engine: &PersistentEngine) -> Vec<(String, String)> {
    let mut stmt = engine
        .db
        .prepare("SELECT section_id, kind FROM section_history ORDER BY id")
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn test_archived_state_restores_by_ground_and_pins_without_old_identity() {
    let dir = TempDir::new().unwrap();
    let payload = archived_state_payload(&dir);

    let mut restored =
        PersistentEngine::new(dir.path().join("archived-new.db").to_str().unwrap()).unwrap();
    restored
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    restored
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
             VALUES ('here-climb', 'auto', 'Ride', ?1, 1000)",
            [serde_json::to_string(&ride()[10..40]).unwrap()],
        )
        .unwrap();
    let result = restored.restore_record_json(&payload.to_string()).unwrap();

    assert_eq!(result.unplaced, 0);
    assert_eq!(
        ledger_ids(&restored),
        [("here-climb".to_string(), "archived".to_string())]
    );
    let version: i64 = restored
        .db
        .query_row(
            "SELECT geometry_version FROM section_history WHERE kind = 'archived'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(
        restored
            .pin_section_geometry("here-climb", version)
            .unwrap()
    );
    assert_eq!(restored.pinned_section_version("here-climb"), Some(version));
    let imported_identity: i64 = restored
        .db
        .query_row(
            "SELECT COUNT(*) FROM identity_state WHERE key = 'section_identity'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(imported_identity, 0);
    assert_eq!(pending_rows(&restored), 0);
    let next = crate::persistence::record_backup::collect_record_payload(&restored.db).unwrap();
    assert!(!next.entries.iter().any(|row| row.table == "identity_state"));
}

#[test]
fn test_archived_state_without_its_ground_stays_dormant_and_not_retired() {
    let dir = TempDir::new().unwrap();
    let payload = archived_state_payload(&dir);

    let mut restored =
        PersistentEngine::new(dir.path().join("archived-empty.db").to_str().unwrap()).unwrap();
    connect_source(&restored, "intervals", "");
    let result = restored.restore_record_json(&payload.to_string()).unwrap();

    assert_eq!(result.unplaced, 1);
    assert_eq!(result.missing_activity_ids, ["ride-1"]);
    assert!(ledger_ids(&restored).is_empty());
    assert!(restored.retired_sections().is_empty());
    assert_eq!(pending_rows(&restored), 1);
    let next = crate::persistence::record_backup::collect_record_payload(&restored.db).unwrap();
    assert!(next.entries.iter().any(|row| row.table == "section_history"
        && row.values.get("kind").and_then(|k| k.as_str()) == Some("archived")));
}

#[test]
fn test_archived_state_with_a_ride_and_no_section_rolls_back_into_a_live_section() {
    let dir = TempDir::new().unwrap();
    let payload = archived_state_payload(&dir);

    let mut restored =
        PersistentEngine::new(dir.path().join("archived-rollback.db").to_str().unwrap()).unwrap();
    restored
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let result = restored.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.unplaced, 1);
    assert_eq!(pending_rows(&restored), 1);

    let retired = restored.retired_sections();
    assert_eq!(retired.len(), 1);
    assert_eq!(retired[0].restorable_version, None);
    let (section_id, version) = (retired[0].section_id.clone(), retired[0].versions[0]);
    assert_eq!(
        restored
            .section_geometry_polyline(&section_id, version.0)
            .unwrap(),
        restored.get_gps_track("ride-1").unwrap()[10..40].to_vec()
    );

    restored
        .revert_section_to_version(&section_id, version.0)
        .unwrap();

    let (name, count): (Option<String>, i64) = restored
        .db
        .query_row(
            "SELECT name, (SELECT COUNT(*) FROM sections) FROM sections WHERE id = ?",
            [&section_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(name.as_deref(), Some("Old climb"));
    assert_eq!(count, 1);
    assert_eq!(
        restored.pinned_section_version(&section_id),
        Some(version.0)
    );
    assert_eq!(pending_rows(&restored), 0);
    assert!(restored.retired_sections().is_empty());
}

#[test]
fn test_archived_state_whose_ground_is_absent_is_not_offered_as_retired() {
    let dir = TempDir::new().unwrap();
    let payload = archived_state_payload(&dir);
    let mut restored =
        PersistentEngine::new(dir.path().join("archived-not-offered.db").to_str().unwrap())
            .unwrap();
    restored.restore_record_json(&payload.to_string()).unwrap();

    assert!(restored.retired_sections().is_empty());
    assert!(restored.revert_section_to_version("old-climb", 1).is_err());
    assert_eq!(pending_rows(&restored), 1);
}

#[test]
fn test_waiting_registry_row_from_an_earlier_build_is_neither_listed_nor_carried() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("waiting-identity.db").to_str().unwrap()).unwrap();
    store_raw(
        &engine,
        super::PENDING_KEY,
        &json!([{
            "table": "identity_state",
            "values": {"key": "section_identity", "tombstones": ["old-climb"]},
            "ground": null
        }]),
    );

    assert!(engine.unplaced_records().unwrap().is_empty());
    let result = engine.retry_record_restore().unwrap();
    assert_eq!((result.placed, result.unplaced), (0, 0));
    let next = crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    assert!(!next.entries.iter().any(|row| row.table == "identity_state"));
}

#[test]
fn test_line_only_pin_places_on_matching_ground() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("line-pin.db").to_str().unwrap()).unwrap();
    let line = serde_json::to_string(&ride()[10..40]).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
             VALUES ('local-id', 'auto', 'Ride', ?1, 1000)",
            [&line],
        )
        .unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_pins", "values": {"section_id": "foreign-id", "version": 3},
        "ground": {"rep_activity_id": null, "rep_start_index": null,
            "rep_end_index": null, "point_count": null, "polyline_json": line}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.placed, result.unplaced), (1, 0));
    let (version, source, blob): (i64, String, Vec<u8>) = engine
        .db
        .query_row(
            "SELECT g.version, g.source, g.blob FROM section_pins p
             JOIN section_geometry g ON g.section_id = p.section_id AND g.version = p.version
             WHERE p.section_id = 'local-id'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((version, source.as_str()), (3, "consensus"));
    let expected: Vec<GpsPoint> = serde_json::from_str(&line).unwrap();
    let stored = crate::persistence::codec::decode_polyline(&blob).unwrap();
    assert_eq!(stored.len(), expected.len());
}

#[test]
fn test_line_only_pin_without_ground_stays_dormant() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("line-pin-wait.db").to_str().unwrap()).unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_pins", "values": {"section_id": "foreign-id", "version": 3},
        "ground": {"rep_activity_id": null, "rep_start_index": null,
            "rep_end_index": null, "point_count": null,
            "polyline_json": serde_json::to_string(&ride()[10..40]).unwrap()}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.placed, result.unplaced), (0, 1));
    let sections: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM sections", [], |r| r.get(0))
        .unwrap();
    assert_eq!(sections, 0);
}

#[test]
fn test_repeated_import_keeps_one_dormant_row() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("repeat.db").to_str().unwrap()).unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "section_pins", "values": {"section_id": "foreign-id", "version": 7},
        "ground": {"rep_activity_id": "old-ride", "rep_start_index": 10,
            "rep_end_index": 40, "point_count": 80, "polyline_json": null}
    }]})
    .to_string();
    for _ in 0..3 {
        let result = engine.restore_record_json(&payload).unwrap();
        assert_eq!(result.unplaced, 1);
    }
    assert_eq!(engine.unplaced_records().unwrap().len(), 1);
    assert_eq!(engine.retry_record_restore().unwrap().unplaced, 1);
}

#[test]
fn test_route_name_and_exclusion_land_on_a_group_with_another_representative() {
    let dir = TempDir::new().unwrap();
    let source =
        PersistentEngine::new(dir.path().join("routes-source.db").to_str().unwrap()).unwrap();
    source
        .db
        .execute_batch(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('old-route', 'ride-a', '[\"ride-a\",\"ride-b\",\"ride-c\"]', 'Ride');
             INSERT INTO route_names (route_id, custom_name) VALUES ('old-route', 'Loop');
             INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
             VALUES ('old-route', 'ride-c', 90, 'same', 1);",
        )
        .unwrap();
    let payload = crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();

    let mut restored =
        PersistentEngine::new(dir.path().join("routes-restored.db").to_str().unwrap()).unwrap();
    restored
        .db
        .execute_batch(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('other-route', 'ride-x', '[\"ride-x\",\"ride-y\"]', 'Ride');
             INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('new-route', 'ride-b', '[\"ride-b\",\"ride-c\",\"ride-a\"]', 'Ride');
             INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES ('new-route', 'ride-c', 90, 'same');",
        )
        .unwrap();
    let result = restored
        .restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    assert_eq!(result.unplaced, 0);
    let name: String = restored
        .db
        .query_row(
            "SELECT custom_name FROM route_names WHERE route_id = 'new-route'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(name, "Loop");
    let excluded: i64 = restored
        .db
        .query_row(
            "SELECT excluded FROM activity_matches WHERE route_id = 'new-route'
             AND activity_id = 'ride-c'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(excluded, 1);
}

/// One lap exclusion row of a record, on the section a restored line draws
/// as `ride()[10..40]`. `kept` names the laps the activity kept on the old
/// phone, or is `None` for a record from before it named them.
fn lap_exclusion_row(start: u32, excluded: &[u32], kept: Option<&[u32]>) -> serde_json::Value {
    let mut values = json!({
        "section_id": "foreign-id", "activity_id": "ride-a",
        "start_index": start, "end_index": start + 20, "excluded": 1
    });
    if let Some(kept) = kept {
        values["laps_excluded"] = json!(excluded);
        values["laps_included"] = json!(kept);
    }
    json!({
        "table": "section_activities",
        "values": values,
        "ground": {
            "rep_activity_id": "ride-a", "rep_start_index": 10, "rep_end_index": 40,
            "point_count": 80,
            "polyline_json": serde_json::to_string(&ride()[10..40]).unwrap()
        }
    })
}

/// Give the restored library the record's ride, the section on its line and
/// one lap row per start, none excluded yet.
fn restored_laps(engine: &mut PersistentEngine, starts: &[u32]) {
    engine
        .add_activity("ride-a".to_string(), ride(), "Ride".to_string())
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
             VALUES ('local-id', 'auto', 'Ride', ?1, 1000)",
            [serde_json::to_string(&ride()[10..40]).unwrap()],
        )
        .unwrap();
    for &start in starts {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
                 VALUES ('local-id', 'ride-a', ?1, ?2, 0)",
                rusqlite::params![start, start + 20],
            )
            .unwrap();
    }
}

/// The laps of the restored activity as `(start_index, excluded)`.
fn restored_lap_states(engine: &PersistentEngine) -> Vec<(i64, i64)> {
    let mut statement = engine
        .db
        .prepare(
            "SELECT start_index, excluded FROM section_activities
             WHERE section_id = 'local-id' AND activity_id = 'ride-a' ORDER BY start_index",
        )
        .unwrap();
    statement
        .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))
        .unwrap()
        .map(|lap| lap.unwrap())
        .collect()
}

/// An excluded lap that a re-cut moved a few samples lands on the lap it was,
/// as a junction rebuild carries it, rather than waiting on the backup screen.
#[test]
fn test_restored_lap_exclusion_lands_on_the_lap_a_redraw_moved() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("restore.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    let payload = json!({
        "version": 1,
        "entries": [lap_exclusion_row(410, &[410], Some(&[2000]))]
    });
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.unplaced, 1);

    restored_laps(&mut engine, &[412, 2000]);
    let result = engine.retry_record_restore().unwrap();
    assert_eq!((result.placed, result.unplaced), (1, 0));
    assert_eq!(restored_lap_states(&engine), [(412, 1), (2000, 0)]);
}

/// A lone excluded lap is not carried onto the lap the athlete kept, however
/// far the lap it meant has moved.
#[test]
fn test_restored_lap_exclusion_does_not_land_on_a_lap_the_athlete_kept() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("restore.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    let payload = json!({
        "version": 1,
        "entries": [lap_exclusion_row(9000, &[9000], Some(&[3]))]
    });
    engine.restore_record_json(&payload.to_string()).unwrap();

    restored_laps(&mut engine, &[3]);
    let result = engine.retry_record_restore().unwrap();
    assert_eq!((result.placed, result.unplaced), (0, 1));
    assert_eq!(restored_lap_states(&engine), [(3, 0)]);
}

/// An activity every lap of which was excluded flags every lap it has on the
/// restored section, as the junction rebuild does.
#[test]
fn test_restored_exclusion_of_a_fully_excluded_activity_flags_every_lap() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("restore.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    let payload = json!({
        "version": 1,
        "entries": [lap_exclusion_row(410, &[410, 2000], Some(&[] as &[u32]))]
    });
    engine.restore_record_json(&payload.to_string()).unwrap();

    restored_laps(&mut engine, &[412, 2000]);
    let result = engine.retry_record_restore().unwrap();
    assert_eq!((result.placed, result.unplaced), (1, 0));
    assert_eq!(restored_lap_states(&engine), [(412, 1), (2000, 1)]);
}

/// A record from before it named the laps an activity kept places its lone
/// exclusion only within the fixed distance, and waits past it.
#[test]
fn test_restored_lap_exclusion_from_an_older_record_waits_past_the_limit() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("restore.db").to_str().unwrap()).unwrap();
    connect_source(&engine, "intervals", "");
    let payload = json!({
        "version": 1,
        "entries": [lap_exclusion_row(410, &[], None)]
    });
    engine.restore_record_json(&payload.to_string()).unwrap();

    restored_laps(&mut engine, &[2000]);
    let result = engine.retry_record_restore().unwrap();
    assert_eq!((result.placed, result.unplaced), (0, 1));
    assert_eq!(restored_lap_states(&engine), [(2000, 0)]);
}

#[test]
fn test_payload_read_from_a_zip_places_a_route_name_by_its_members() {
    use crate::persistence::record_backup::{
        RECORD_VERSION, RecordGround, RecordPayload, RecordRow,
    };
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("routes-payload.db").to_str().unwrap()).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('local-route', 'ride-b', '[\"ride-b\",\"ride-a\"]', 'Ride')",
            [],
        )
        .unwrap();
    let values = json!({"route_id": "old-route", "custom_name": "Harbour loop"});
    let payload = RecordPayload {
        version: RECORD_VERSION,
        rides: Default::default(),
        written_at: None,
        left_out: Vec::new(),
        shown_sections: None,
        library_rows: Vec::new(),
        backup_scopes: Vec::new(),
        device_name: None,
        install_id: None,
        athlete_id: None,
        entries: vec![RecordRow {
            table: "route_names".to_string(),
            values: values.as_object().unwrap().clone(),
            ground: Some(RecordGround {
                rep_activity_id: Some("ride-a".to_string()),
                rep_start_index: None,
                rep_end_index: None,
                rep_reversed: false,
                point_count: None,
                polyline_json: None,
                polyline_encoded: None,
                activity_ids: Some(vec!["ride-a".to_string(), "ride-b".to_string()]),
                milestone: None,
                version_created_at: None,
                version_missing: false,
            }),
        }],
        upstream_ids: Default::default(),
        merged_rides: Default::default(),
    };
    let result = engine.restore_record_payload(payload).unwrap();
    assert_eq!(result.unplaced, 0);
    let name: String = engine
        .db
        .query_row(
            "SELECT custom_name FROM route_names WHERE route_id = 'local-route'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(name, "Harbour loop");
}

#[test]
fn test_record_json_is_held_to_the_record_format_version() {
    use crate::persistence::record_backup::RECORD_VERSION;
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("version.db").to_str().unwrap()).unwrap();
    let rows = json!([{"table": "settings", "values": {"key": "units", "value": "miles"}}]);
    engine
        .restore_record_json(&json!({"version": RECORD_VERSION, "entries": rows}).to_string())
        .unwrap();
    assert_eq!(
        engine.get_setting("units").unwrap().as_deref(),
        Some("miles")
    );
    let newer = json!({"version": RECORD_VERSION + 1, "entries": []}).to_string();
    let error = engine.restore_record_json(&newer).unwrap_err();
    assert!(error.contains("newer than supported"), "{error}");
}

#[test]
fn test_route_name_waits_when_no_local_group_shares_a_member() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("routes-wait.db").to_str().unwrap()).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('other-route', 'ride-x', '[\"ride-x\"]', 'Ride')",
            [],
        )
        .unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "route_names", "values": {"route_id": "old-route", "custom_name": "Loop"},
        "ground": {"rep_activity_id": "ride-a", "rep_start_index": null,
            "rep_end_index": null, "point_count": null, "polyline_json": null,
            "activity_ids": ["ride-a", "ride-b"]}
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.unplaced, 1);
    let names: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM route_names", [], |r| r.get(0))
        .unwrap();
    assert_eq!(names, 0);
}

#[test]
fn legacy_route_name_places_by_the_ride_its_id_names_and_a_split_waits() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("legacy-route.db").to_str().unwrap()).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('local-route', 'ride-9', '[\"ride-9\",\"ride-17\"]', 'Ride')",
            [],
        )
        .unwrap();
    let payload = json!({"version": 1, "entries": [
        {"table": "route_names",
         "values": {"route_id": "ride-17", "custom_name": "Harbour loop"},
         "ground": {"rep_activity_id": "ride-17", "activity_ids": ["ride-17"],
            "rep_start_index": null, "rep_end_index": null, "point_count": null,
            "polyline_json": null}},
        {"table": "route_names",
         "values": {"route_id": "ride-17_split", "custom_name": "Back way"},
         "ground": null}
    ]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.placed, result.unplaced), (1, 1));
    let names: Vec<(String, String)> = engine
        .db
        .prepare("SELECT route_id, custom_name FROM route_names")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        names,
        [("local-route".to_string(), "Harbour loop".to_string())]
    );
}

#[test]
fn legacy_id_only_name_does_not_rename_unrelated_local_ground() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("legacy-name.db").to_str().unwrap()).unwrap();
    let line = serde_json::to_string(&ride()[10..40]).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES ('old-id', 'auto', 'Ride', ?1, 1000)",
            [line],
        )
        .unwrap();
    let payload = json!({"version": 1, "entries": [{
        "table": "legacy_section_name",
        "values": {"section_id": "old-id", "name": "Other library's name"},
        "ground": null
    }]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(result.unplaced, 1);
    let local_name: Option<String> = engine
        .db
        .query_row("SELECT name FROM sections WHERE id = 'old-id'", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(local_name, None);
}

#[test]
fn legacy_disabled_and_superseded_ids_stay_unplaced_and_listed() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("legacy-state.db").to_str().unwrap()).unwrap();
    let line = serde_json::to_string(&ride()[10..40]).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES ('old-id', 'auto', 'Ride', ?1, 1000)",
            [line],
        )
        .unwrap();
    let payload = json!({"version": 1, "entries": [
        {"table": "legacy_section_disabled", "values": {"section_id": "old-id"}, "ground": null},
        {"table": "legacy_section_disabled", "values": {"section_id": "absent-id"}, "ground": null},
        {"table": "legacy_section_superseded", "values": {"section_id": "old-id"}, "ground": null}
    ]});
    let result = engine.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!((result.placed, result.unplaced), (0, 3));
    let intents: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM section_intents", [], |row| row.get(0))
        .unwrap();
    assert_eq!(
        intents, 0,
        "an id from another library disabled local ground"
    );
    let mut kinds: Vec<String> = engine
        .unplaced_records()
        .unwrap()
        .into_iter()
        .map(|record| record.kind)
        .collect();
    kinds.sort();
    assert_eq!(
        kinds,
        [
            "legacy_section_disabled",
            "legacy_section_disabled",
            "legacy_section_superseded"
        ]
    );
    assert_eq!(engine.retry_record_restore().unwrap().unplaced, 3);
}

/// Storage refuses the restore's progress write, the write after a
/// preference has already landed inside the restore.
fn fail_progress_writes(engine: &PersistentEngine) {
    engine
        .db
        .execute_batch(
            "CREATE TEMP TRIGGER refuse_progress BEFORE INSERT ON settings
             WHEN NEW.key = '__record_restore_pending'
             BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END",
        )
        .unwrap();
}

fn paused(engine: &PersistentEngine) -> bool {
    engine
        .unplaced_records()
        .unwrap()
        .iter()
        .any(|record| record.reason == "import_paused")
}

/// An import of no entries, which carries whatever import is paused.
fn resume(engine: &mut PersistentEngine) -> Result<super::RestoreRecordResult, String> {
    engine.restore_record_json(r#"{"version": 1, "entries": []}"#)
}

fn pending_rows(engine: &PersistentEngine) -> usize {
    engine.pending_record_rows().unwrap().len()
}

fn import_with_dormant_name(unit: &str) -> serde_json::Value {
    json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "veloq-unit-preference", "value": unit}},
        {"table": "legacy_section_name", "values": {"section_id": "old", "name": "Col"}}
    ]})
}

/// Scenario: storage fills between an imported preference and the
/// restore's progress write, and the app is killed before anyone retries.
///
/// Expected behaviour: nothing of the import is half-applied, the import
/// is paused rather than lost, and the next launch resumes it from the
/// database alone, exactly once.
#[test]
fn test_failed_import_pauses_and_resumes_once_after_restart() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("paused.db");
    {
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        fail_progress_writes(&engine);
        let failed = engine.restore_record_json(&import_with_dormant_name("imperial").to_string());
        assert!(failed.is_err(), "the progress write was refused");
        assert_eq!(
            engine.get_setting("veloq-unit-preference").unwrap(),
            None,
            "the preference landed without its progress"
        );
        assert_eq!(pending_rows(&engine), 0);
        assert!(paused(&engine), "the import was lost rather than paused");
    }

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    assert!(
        paused(&engine),
        "the paused import did not survive a restart"
    );
    let resumed = resume(&mut engine).expect("the paused import to resume");
    assert_eq!((resumed.placed, resumed.unplaced), (1, 1));
    assert_eq!(
        engine
            .get_setting("veloq-unit-preference")
            .unwrap()
            .as_deref(),
        Some("imperial")
    );
    assert!(!paused(&engine));
    assert_eq!(pending_rows(&engine), 1);

    assert_eq!(resume(&mut engine).unwrap().placed, 0);
    assert_eq!(
        pending_rows(&engine),
        1,
        "a second resume added the record again"
    );
}

/// Scenario: storage stays full on the first retry, then frees up.
///
/// Expected behaviour: the failed retry keeps the import paused, and the
/// next one completes it.
#[test]
fn test_paused_import_stays_paused_until_a_retry_commits() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("retry.db").to_str().unwrap()).unwrap();
    fail_progress_writes(&engine);
    assert!(
        engine
            .restore_record_json(&import_with_dormant_name("imperial").to_string())
            .is_err()
    );
    assert!(resume(&mut engine).is_err());
    assert!(paused(&engine));
    assert_eq!(engine.get_setting("veloq-unit-preference").unwrap(), None);

    engine
        .db
        .execute_batch("DROP TRIGGER temp.refuse_progress")
        .unwrap();
    let resumed = resume(&mut engine).unwrap();
    assert_eq!(resumed.placed, 1);
    assert!(!paused(&engine));
}

fn hand_cut_payload() -> serde_json::Value {
    let line = ride()[10..41].to_vec();
    json!({"version": 1, "entries": [{
        "table": "sections",
        "values": {"id": "foreign-cut", "section_type": "custom", "sport_type": "Ride",
            "name": "My climb", "distance_meters": 1000},
        "ground": {"rep_activity_id": "ride-1", "rep_start_index": 10,
            "rep_end_index": 41, "point_count": 80,
            "polyline_json": serde_json::to_string(&line).unwrap()}
    }]})
}

fn stored_ids(engine: &PersistentEngine, sql: &str) -> std::collections::BTreeSet<String> {
    let mut stmt = engine.db.prepare(sql).unwrap();
    stmt.query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// The sections memory holds and the ones it hides, beside what SQLite holds.
fn assert_memory_matches_storage(engine: &PersistentEngine) {
    let in_memory: std::collections::BTreeSet<String> =
        engine.get_sections().iter().map(|s| s.id.clone()).collect();
    assert_eq!(
        in_memory,
        stored_ids(engine, "SELECT id FROM sections"),
        "memory holds a section the database does not"
    );
    let hidden: std::collections::BTreeSet<String> =
        engine.superseded_ids.iter().cloned().collect();
    assert_eq!(
        hidden,
        stored_ids(
            engine,
            "SELECT id FROM sections WHERE superseded_by IS NOT NULL"
        ),
        "memory hides a section the database does not"
    );
}

fn custom_sections_in_memory(engine: &PersistentEngine) -> usize {
    engine
        .get_sections()
        .iter()
        .filter(|s| s.id.starts_with("custom_"))
        .count()
}

/// Scenario: an import cuts a section on a stored ride, then storage
/// refuses the import's progress write, so the transaction rolls back.
///
/// Expected behaviour: the cut and the auto section it would have hidden
/// are back as SQLite holds them, and resuming the import leaves one cut.
#[test]
fn test_failed_import_leaves_no_section_in_memory_the_database_rolled_back() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("rolled-back.db").to_str().unwrap()).unwrap();
    engine
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let track = engine.get_gps_track("ride-1").unwrap();
    engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: track[10..41].to_vec(),
            distance_meters: 1000.0,
            name: None,
            source_activity_id: None,
            start_index: None,
            end_index: None,
        })
        .unwrap();
    fail_progress_writes(&engine);

    let failed = engine.restore_record_json(&hand_cut_payload().to_string());

    assert!(failed.is_err(), "the progress write was refused");
    assert!(paused(&engine));
    assert_eq!(custom_sections_in_memory(&engine), 0);
    assert_memory_matches_storage(&engine);

    engine
        .db
        .execute_batch("DROP TRIGGER refuse_progress")
        .unwrap();
    resume(&mut engine).expect("the paused import to resume");
    assert_eq!(custom_sections_in_memory(&engine), 1);
    assert_eq!(
        engine.superseded_ids.len(),
        1,
        "the cut hides the auto section"
    );
    assert_memory_matches_storage(&engine);
}

/// Scenario: a cut waiting for its ride is retried once the ride lands,
/// and storage refuses the retry's progress write.
///
/// Expected behaviour: the retry rolls back and memory holds no cut.
#[test]
fn test_failed_retry_leaves_no_section_in_memory_the_database_rolled_back() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("retry-rolled-back.db").to_str().unwrap()).unwrap();
    let waiting = engine
        .restore_record_json(&hand_cut_payload().to_string())
        .unwrap();
    assert_eq!(waiting.unplaced, 1, "the cut waits for its ride");
    engine
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    fail_progress_writes(&engine);

    assert!(engine.retry_record_restore().is_err());

    assert_eq!(custom_sections_in_memory(&engine), 0);
    assert_memory_matches_storage(&engine);
}

/// Scenario: a record made under other detection and grouping settings is
/// restored into a running engine.
///
/// Expected behaviour: the engine adopts the restored settings at once, as
/// a change through the settings screen would, so the library is
/// re-detected and regrouped under them rather than under the old ones.
#[test]
fn test_restored_detection_and_matching_settings_reach_the_running_engine() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("config.db").to_str().unwrap()).unwrap();
    engine
        .save_processed_activity_ids(&["walk-a".to_string(), "walk-b".to_string()])
        .unwrap();
    engine.set_groups_dirty(false);
    let old_match = engine.match_config.clone();
    let restored_section = tracematch::SectionConfig {
        min_activities: 5,
        ..engine.get_section_config()
    };
    let restored_pct = old_match.min_match_percentage + 7.0;
    let record = json!({"version": 1, "entries": [
        {"table": "settings", "values": {
            "key": "__section_config_json",
            "value": serde_json::to_string(&restored_section).unwrap()}},
        {"table": "settings", "values": {
            "key": "__match_min_match_pct", "value": restored_pct.to_string()}}
    ]});
    engine.restore_record_json(&record.to_string()).unwrap();

    assert_eq!(engine.get_section_config().min_activities, 5);
    assert!(engine.processed_activity_ids.is_empty());
    let stored: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM processed_activities", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(stored, 0);
    assert!(engine.sections_dirty);
    assert_eq!(engine.match_config.min_match_percentage, restored_pct);
    assert_eq!(
        engine.match_config.endpoint_threshold,
        old_match.endpoint_threshold
    );
    assert!(engine.groups_are_dirty());
    assert!(super::super::routes::groups_match_rule_changed(
        &engine.db,
        &engine.match_config
    ));
}

/// Expected behaviour: a record carrying the settings already in force
/// leaves the processed set and the grouping alone.
#[test]
fn test_restored_settings_equal_to_the_running_ones_change_nothing() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("same.db").to_str().unwrap()).unwrap();
    engine
        .save_processed_activity_ids(&["walk-a".to_string()])
        .unwrap();
    engine.set_groups_dirty(false);
    let held = engine.get_section_config();
    let pct = engine.match_config.min_match_percentage;
    let record = json!({"version": 1, "entries": [
        {"table": "settings", "values": {
            "key": "__section_config_json",
            "value": serde_json::to_string(&held).unwrap()}},
        {"table": "settings", "values": {
            "key": "__match_min_match_pct", "value": pct.to_string()}}
    ]});
    engine.restore_record_json(&record.to_string()).unwrap();

    assert_eq!(engine.processed_activity_ids.len(), 1);
    assert!(!engine.groups_are_dirty());
}

#[test]
fn test_restore_places_the_automatic_backup_switch() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("switch.db").to_str().unwrap()).unwrap();
    let record = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "__auto_backup_enabled", "value": "1"}}
    ]});
    engine.restore_record_json(&record.to_string()).unwrap();
    assert_eq!(
        engine
            .get_setting("__auto_backup_enabled")
            .unwrap()
            .as_deref(),
        Some("1")
    );
}

#[test]
fn test_restore_places_the_backup_destination_switches_left_off() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("destinations.db").to_str().unwrap()).unwrap();
    let record = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "__backup_icloud_enabled", "value": "0"}},
        {"table": "settings", "values": {"key": "__backup_folder_off", "value": "1"}}
    ]});
    engine.restore_record_json(&record.to_string()).unwrap();
    assert_eq!(
        engine
            .get_setting("__backup_icloud_enabled")
            .unwrap()
            .as_deref(),
        Some("0")
    );
    assert_eq!(
        engine
            .get_setting("__backup_folder_off")
            .unwrap()
            .as_deref(),
        Some("1")
    );
}

fn engine_with_home(dir: &TempDir) -> PersistentEngine {
    let engine = PersistentEngine::new(dir.path().join("home.db").to_str().unwrap()).unwrap();
    for (key, value) in [
        ("__export_home_lat", "-33.8688"),
        ("__export_home_lng", "151.2093"),
        ("__export_privacy_radius_m", "500"),
    ] {
        engine.set_setting(key, value).unwrap();
    }
    engine
}

/// Scenario: a phone with an export privacy home restores a record written
/// for a shared folder, which left the home out.
///
/// Expected behaviour: the phone's old home does not stand in for the one
/// the file left out, so export privacy is unset, the radius is the file's,
/// and the result says the home has to be set again.
#[test]
fn test_restore_of_a_record_that_left_the_home_out_unsets_it_and_says_so() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine_with_home(&dir);
    let record = json!({"version": 1,
    "left_out": ["__export_home_lat", "__export_home_lng"],
    "entries": [
        {"table": "settings", "values": {"key": "__export_privacy_radius_m", "value": "250"}}
    ]});

    let result = engine.restore_record_json(&record.to_string()).unwrap();

    assert!(result.export_home_left_out);
    assert_eq!(engine.get_setting("__export_home_lat").unwrap(), None);
    assert_eq!(engine.get_setting("__export_home_lng").unwrap(), None);
    assert_eq!(
        engine
            .get_setting("__export_privacy_radius_m")
            .unwrap()
            .as_deref(),
        Some("250")
    );
}

/// Scenario: a record written by a library that backed up activities and
/// wellness is restored on a phone whose own choice for both is off.
///
/// Expected behaviour: the result names the scopes the record had that this
/// phone does not send, and the phone's choice is left as it was.
#[test]
fn test_restore_reports_the_scopes_the_old_library_backed_up_and_this_phone_does_not() {
    use crate::persistence::seal::scope_choice::{ACTIVITY_SCOPE_KEY, WELLNESS_SCOPE_KEY};
    use crate::persistence::tables::BackupScope;
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("scopes.db").to_str().unwrap()).unwrap();
    engine.set_setting(ACTIVITY_SCOPE_KEY, "0").unwrap();
    engine.set_setting(WELLNESS_SCOPE_KEY, "0").unwrap();
    let wide = json!({"version": 1, "backup_scopes": ["activity", "wellness"], "entries": []});

    let result = engine.restore_record_json(&wide.to_string()).unwrap();

    assert_eq!(
        result.wider_scopes,
        vec![BackupScope::Activity, BackupScope::Wellness]
    );
    assert_eq!(
        engine.get_setting(ACTIVITY_SCOPE_KEY).unwrap().as_deref(),
        Some("0")
    );
    assert_eq!(
        engine.get_setting(WELLNESS_SCOPE_KEY).unwrap().as_deref(),
        Some("0")
    );

    engine.set_setting(ACTIVITY_SCOPE_KEY, "1").unwrap();
    let result = engine.restore_record_json(&wide.to_string()).unwrap();
    assert_eq!(result.wider_scopes, vec![BackupScope::Wellness]);

    let narrow = json!({"version": 1, "backup_scopes": [], "entries": []});
    let result = engine.restore_record_json(&narrow.to_string()).unwrap();
    assert!(result.wider_scopes.is_empty());
    let older = json!({"version": 1, "entries": []});
    let result = engine.restore_record_json(&older.to_string()).unwrap();
    assert!(result.wider_scopes.is_empty());
}

/// Scenario: the same phone restores a record that carries its home, and
/// one written before any home was set, which leaves nothing out.
///
/// Expected behaviour: the carried home is placed, and neither restore
/// asks for the home to be set again.
#[test]
fn test_restore_of_a_record_that_left_nothing_out_asks_for_no_home() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine_with_home(&dir);
    let carried = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "__export_home_lat", "value": "46.2044"}},
        {"table": "settings", "values": {"key": "__export_home_lng", "value": "6.1432"}}
    ]});
    let result = engine.restore_record_json(&carried.to_string()).unwrap();
    // The file's coordinates are never placed. The phone holds a home, so
    // there is nothing to ask.
    assert!(!result.export_home_left_out);
    assert_eq!(
        engine.get_setting("__export_home_lat").unwrap().as_deref(),
        Some("-33.8688")
    );

    let homeless = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "units", "value": "metric"}}
    ]});
    let result = engine.restore_record_json(&homeless.to_string()).unwrap();
    assert!(!result.export_home_left_out);
    assert_eq!(
        engine.get_setting("__export_home_lng").unwrap().as_deref(),
        Some("151.2093")
    );
}

/// Scenario: a crafted record names settings it left out that a backup
/// never carries, this install's write token among them.
///
/// Expected behaviour: a left-out name unsets only a setting a backup
/// carries, so the file cannot clear this library's own state.
#[test]
fn test_restore_unsets_only_left_out_settings_a_backup_carries() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine_with_home(&dir);
    engine
        .set_setting("__external_write_token", "t0ken")
        .unwrap();
    let record = json!({"version": 1,
        "left_out": ["__external_write_token", "__athlete_id"],
        "entries": []});

    let result = engine.restore_record_json(&record.to_string()).unwrap();

    assert!(!result.export_home_left_out);
    assert_eq!(
        engine
            .get_setting("__external_write_token")
            .unwrap()
            .as_deref(),
        Some("t0ken")
    );
    assert_eq!(
        engine.get_setting("__export_home_lat").unwrap().as_deref(),
        Some("-33.8688")
    );
}

/// Scenario: an import paused holding a home is followed by a record that
/// left the home out.
///
/// Expected behaviour: the later file stands, as it does for every setting
/// both name, so the paused home is not placed and the home is unset.
#[test]
fn test_restore_after_a_paused_home_lets_the_later_record_leave_it_out() {
    let dir = TempDir::new().unwrap();
    let mut engine = engine_with_home(&dir);
    let paused = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "__export_home_lat", "value": "46.2044"}},
        {"table": "settings", "values": {"key": "__export_home_lng", "value": "6.1432"}}
    ]});
    engine
        .set_setting(super::PAUSED_IMPORT_KEY, &paused.to_string())
        .unwrap();
    let record = json!({"version": 1,
    "left_out": ["__export_home_lat", "__export_home_lng"],
    "entries": [
        {"table": "settings", "values": {"key": "units", "value": "metric"}}
    ]});

    let result = engine.restore_record_json(&record.to_string()).unwrap();

    assert!(result.export_home_left_out);
    assert_eq!(engine.get_setting("__export_home_lat").unwrap(), None);
    assert_eq!(engine.get_setting("__export_home_lng").unwrap(), None);
}

/// Scenario: a record zip the writer never produced names internal
/// settings, among them another install's write token.
///
/// Expected behaviour: only the settings a backup carries are written, so
/// the restore cannot hand this library a credential it never issued or
/// move bookkeeping into a state this library never reached.
#[test]
fn test_restore_writes_only_the_settings_a_backup_carries() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("crafted.db").to_str().unwrap()).unwrap();
    let record = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "units", "value": "imperial"}},
        {"table": "settings", "values": {"key": "__external_write_token", "value": "t0ken"}},
        {"table": "settings", "values": {"key": "__detector_cutover", "value": "local-only"}},
        {"table": "settings", "values": {"key": "__activity_window_oldest:i1", "value": "2020-01-01"}}
    ]});
    let result = engine.restore_record_json(&record.to_string()).unwrap();
    assert_eq!(result.unplaced, 0);
    assert!(!paused(&engine));
    let setting = |key: &str| engine.get_setting(key).unwrap();
    assert_eq!(setting("units").as_deref(), Some("imperial"));
    assert_eq!(setting("__external_write_token"), None);
    assert_eq!(setting("__detector_cutover"), None);
    assert_eq!(
        setting("__activity_window_oldest:i1").as_deref(),
        Some("2020-01-01")
    );
}

/// Scenario: a backup taken on an install holding the upload grant is
/// restored on one signed in without it.
///
/// Expected behaviour: the grant belongs to this install's token, so the
/// restore leaves the current value as it was.
#[test]
fn test_restore_keeps_this_install_upload_grant() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("grant.db").to_str().unwrap()).unwrap();
    engine
        .set_setting("veloq-upload-permission", r#"{"hasWritePermission":false}"#)
        .unwrap();
    let record = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "units", "value": "imperial"}},
        {"table": "settings", "values": {
            "key": "veloq-upload-permission",
            "value": r#"{"hasWritePermission":true}"#
        }}
    ]});
    let result = engine.restore_record_json(&record.to_string()).unwrap();
    assert_eq!(result.unplaced, 0);
    assert!(!paused(&engine));
    assert_eq!(
        engine.get_setting("units").unwrap().as_deref(),
        Some("imperial")
    );
    assert_eq!(
        engine
            .get_setting("veloq-upload-permission")
            .unwrap()
            .as_deref(),
        Some(r#"{"hasWritePermission":false}"#)
    );
}

/// Scenario: an older backup carrying its library's last sync, the
/// server's counts and its prompt state is restored into a library that
/// holds its own.
///
/// Expected behaviour: the library keeps every one of its own values, and
/// a key it lacks is not placed from the file.
#[test]
fn test_restore_keeps_this_library_sync_and_prompt_state() {
    use crate::net::sync::{ACTIVITY_YEAR_COUNTS_KEY, OLDEST_ACTIVITY_DATE_KEY};
    use crate::persistence::settings::settings_keys::SYNC_LAST_SUCCESS_AT;
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("synced.db").to_str().unwrap()).unwrap();
    engine
        .set_setting(SYNC_LAST_SUCCESS_AT, "2026-03-04T22:05:00Z")
        .unwrap();
    let record = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "units", "value": "imperial"}},
        {"table": "settings", "values": {"key": SYNC_LAST_SUCCESS_AT, "value": "2026-03-04T21:42:52Z"}},
        {"table": "settings", "values": {"key": OLDEST_ACTIVITY_DATE_KEY, "value": "2015-01-01"}},
        {"table": "settings", "values": {"key": ACTIVITY_YEAR_COUNTS_KEY, "value": "{\"2015\":3}"}},
        {"table": "settings", "values": {"key": "veloq-terrain-override-cleanup-done", "value": "true"}},
        {"table": "settings", "values": {"key": "veloq-whats-new-seen", "value": "{}"}},
        {"table": "settings", "values": {"key": "veloq-support-store", "value": "{}"}},
        {"table": "settings", "values": {"key": "veloq-usage", "value": "{}"}}
    ]});
    let result = engine.restore_record_json(&record.to_string()).unwrap();
    assert_eq!(result.unplaced, 0);
    assert!(!paused(&engine));
    let setting = |key: &str| engine.get_setting(key).unwrap();
    assert_eq!(setting("units").as_deref(), Some("imperial"));
    assert_eq!(
        setting(SYNC_LAST_SUCCESS_AT).as_deref(),
        Some("2026-03-04T22:05:00Z")
    );
    for key in [
        OLDEST_ACTIVITY_DATE_KEY,
        ACTIVITY_YEAR_COUNTS_KEY,
        "veloq-terrain-override-cleanup-done",
        "veloq-whats-new-seen",
        "veloq-support-store",
        "veloq-usage",
    ] {
        assert_eq!(setting(key), None, "{key} was placed from the file");
    }
}

/// Scenario: an import is paused, and the athlete picks another file.
///
/// Expected behaviour: the new import carries the paused records with it,
/// so neither file's records are dropped, and its own values win.
#[test]
fn test_new_import_carries_a_paused_one() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("carry.db").to_str().unwrap()).unwrap();
    fail_progress_writes(&engine);
    let first = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "veloq-theme-preference", "value": "dark"}},
        {"table": "settings", "values": {"key": "veloq-unit-preference", "value": "imperial"}}
    ]});
    assert!(engine.restore_record_json(&first.to_string()).is_err());
    engine
        .db
        .execute_batch("DROP TRIGGER temp.refuse_progress")
        .unwrap();

    let second = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "veloq-unit-preference", "value": "metric"}}
    ]});
    engine.restore_record_json(&second.to_string()).unwrap();
    assert_eq!(
        engine
            .get_setting("veloq-theme-preference")
            .unwrap()
            .as_deref(),
        Some("dark")
    );
    assert_eq!(
        engine
            .get_setting("veloq-unit-preference")
            .unwrap()
            .as_deref(),
        Some("metric")
    );
    assert!(!paused(&engine));
}

/// Expected behaviour: a file refused for its format or its owner is
/// refused before the first write, and leaves no paused import behind.
#[test]
fn test_refused_import_is_not_paused() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("refused.db").to_str().unwrap()).unwrap();
    engine.sign_in_for_test("athlete-1").unwrap();
    for payload in [
        "{not json".to_string(),
        json!({"version": 2, "entries": []}).to_string(),
        json!({"version": 1, "athlete_id": "athlete-2", "entries": []}).to_string(),
    ] {
        assert!(engine.restore_record_json(&payload).is_err());
        assert!(!paused(&engine), "refused payload paused: {payload}");
    }
}

/// Expected behaviour: a library wipe takes a paused import with it, as it
/// takes the records already waiting, so the next athlete inherits none.
#[test]
fn test_library_wipe_drops_a_paused_import() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("wipe.db").to_str().unwrap()).unwrap();
    fail_progress_writes(&engine);
    assert!(
        engine
            .restore_record_json(&import_with_dormant_name("imperial").to_string())
            .is_err()
    );
    engine
        .db
        .execute_batch("DROP TRIGGER temp.refuse_progress")
        .unwrap();
    engine.clear().unwrap();
    assert!(!paused(&engine));
    assert_eq!(resume(&mut engine).unwrap().placed, 0);
    assert_eq!(engine.get_setting("veloq-unit-preference").unwrap(), None);
}

fn unreadable_intent() -> serde_json::Value {
    json!({"table": "section_intents",
           "values": {"id": "x", "kind": "named", "polyline_json": "not json"}})
}

/// A readable intent whose kind the schema does not allow, as a later
/// build adding a kind under the same record version would write.
fn unknown_kind_intent() -> serde_json::Value {
    json!({"table": "section_intents",
           "values": {"id": "x", "kind": "hidden",
                      "polyline_json": serde_json::to_string(&ride()[..2]).unwrap()}})
}

/// An auto section the athlete edited, whose saved undo line is unreadable.
fn unreadable_original() -> serde_json::Value {
    json!({"table": "sections",
           "values": {"id": "s", "section_type": "auto", "sport_type": "Ride",
                      "original_polyline_json": "not json"},
           "ground": {"polyline_json": serde_json::to_string(&ride()[..30]).unwrap()}})
}

/// Expected behaviour: every kind the content check lets through is one
/// the table accepts, so the check and the schema cannot drift apart.
#[test]
fn test_every_allowed_intent_kind_is_stored() {
    let dir = TempDir::new().unwrap();
    let engine = PersistentEngine::new(dir.path().join("kinds.db").to_str().unwrap()).unwrap();
    for kind in super::sections::SECTION_INTENT_KINDS {
        engine
            .db
            .execute(
                "INSERT INTO section_intents (id, kind) VALUES ('k', ?1)",
                [kind],
            )
            .unwrap_or_else(|e| panic!("the table refused kind {kind}: {e}"));
    }
}

/// Store a paused import or waiting rows the way an earlier build could,
/// carrying a row that fails on content.
fn store_raw(engine: &PersistentEngine, key: &str, value: &serde_json::Value) {
    engine.set_setting(key, &value.to_string()).unwrap();
}

/// Scenario: a hand-edited or damaged file carries one row whose line does
/// not parse.
///
/// Expected behaviour: the file is refused before any write and nothing is
/// paused, so the next file imports as if it had never been picked.
#[test]
fn test_unreadable_row_is_refused_before_it_pauses() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("content.db").to_str().unwrap()).unwrap();
    for bad in [
        unreadable_intent(),
        unreadable_original(),
        unknown_kind_intent(),
    ] {
        let payload = json!({"version": 1, "entries": [
            {"table": "settings", "values": {"key": "veloq-theme-preference", "value": "dark"}},
            bad
        ]});
        assert!(engine.restore_record_json(&payload.to_string()).is_err());
        assert!(!paused(&engine), "a content failure paused: {payload}");
        assert_eq!(
            engine.get_setting("veloq-theme-preference").unwrap(),
            None,
            "a refused file wrote a row"
        );
    }

    let valid = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "veloq-unit-preference", "value": "imperial"}}
    ]});
    let result = engine.restore_record_json(&valid.to_string()).unwrap();
    assert_eq!(result.placed, 1);
    assert_eq!(
        engine
            .get_setting("veloq-unit-preference")
            .unwrap()
            .as_deref(),
        Some("imperial")
    );
}

/// Scenario: an earlier build paused an import carrying a row that can
/// never be placed.
///
/// Expected behaviour: resuming places what can be read and drops the
/// unreadable row, so the import is no longer paused and the next file
/// imports.
#[test]
fn test_paused_unreadable_row_no_longer_blocks_later_imports() {
    let dir = TempDir::new().unwrap();
    let mut engine = PersistentEngine::new(dir.path().join("stuck.db").to_str().unwrap()).unwrap();
    store_raw(
        &engine,
        super::PAUSED_IMPORT_KEY,
        &json!({"version": 1, "entries": [
            unreadable_intent(),
            {"table": "settings", "values": {"key": "veloq-theme-preference", "value": "dark"}}
        ]}),
    );
    let resumed = resume(&mut engine).expect("resume past the unreadable row");
    assert_eq!(resumed.placed, 1);
    assert!(!paused(&engine));
    assert_eq!(
        engine
            .get_setting("veloq-theme-preference")
            .unwrap()
            .as_deref(),
        Some("dark")
    );

    store_raw(
        &engine,
        super::PAUSED_IMPORT_KEY,
        &json!({"version": 1, "entries": [unreadable_original()]}),
    );
    let next = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "veloq-unit-preference", "value": "imperial"}}
    ]});
    engine
        .restore_record_json(&next.to_string())
        .expect("a new file imports past a paused unreadable row");
    assert!(!paused(&engine));
    assert_eq!(
        engine
            .get_setting("veloq-unit-preference")
            .unwrap()
            .as_deref(),
        Some("imperial")
    );

    store_raw(
        &engine,
        super::PAUSED_IMPORT_KEY,
        &json!({"version": 1, "entries": [unknown_kind_intent()]}),
    );
    let after = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "veloq-theme-preference", "value": "light"}}
    ]});
    engine
        .restore_record_json(&after.to_string())
        .expect("a new file imports past a paused intent of an unknown kind");
    assert!(!paused(&engine));
    assert_eq!(
        engine
            .get_setting("veloq-theme-preference")
            .unwrap()
            .as_deref(),
        Some("light")
    );
}

/// Scenario: a waiting row an earlier build stored fails on content once
/// its ground arrives.
///
/// Expected behaviour: neither the retry nor a later import is blocked by
/// it, and the row is not kept waiting for ever.
#[test]
fn test_waiting_unreadable_row_blocks_neither_retry_nor_import() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("waiting.db").to_str().unwrap()).unwrap();
    store_raw(&engine, super::PENDING_KEY, &json!([unreadable_original()]));
    engine
        .retry_record_restore()
        .expect("retry past the unreadable row");
    assert_eq!(pending_rows(&engine), 0);

    store_raw(&engine, super::PENDING_KEY, &json!([unreadable_intent()]));
    let next = json!({"version": 1, "entries": [
        {"table": "settings", "values": {"key": "veloq-unit-preference", "value": "imperial"}}
    ]});
    engine
        .restore_record_json(&next.to_string())
        .expect("an import past a waiting unreadable row");
    assert!(!paused(&engine));
    assert_eq!(pending_rows(&engine), 0);
}

/// Scenario: an import is paused, and the athlete would rather not have it
/// than wait for it.
///
/// Expected behaviour: Discard removes the paused import and nothing else,
/// so none of its rows land on a later resume, and records already waiting
/// keep waiting.
#[test]
fn test_discarded_paused_import_changes_nothing_else() {
    let dir = TempDir::new().unwrap();
    let mut engine =
        PersistentEngine::new(dir.path().join("discard.db").to_str().unwrap()).unwrap();
    engine
        .restore_record_json(
            &json!({"version": 1, "entries": [
                {"table": "legacy_section_name", "values": {"section_id": "old", "name": "Col"}}
            ]})
            .to_string(),
        )
        .unwrap();
    assert_eq!(pending_rows(&engine), 1);
    store_raw(
        &engine,
        super::PAUSED_IMPORT_KEY,
        &import_with_dormant_name("imperial"),
    );
    assert!(paused(&engine));

    engine.discard_paused_import().unwrap();
    assert!(!paused(&engine));
    assert_eq!(
        pending_rows(&engine),
        1,
        "the discard took a waiting record"
    );
    assert_eq!(resume(&mut engine).unwrap().placed, 0);
    assert_eq!(engine.get_setting("veloq-unit-preference").unwrap(), None);

    engine
        .discard_paused_import()
        .expect("a discard with nothing paused is a no-op");
}

/// The library a released 0.3.8 build wrote, as a `.veloqdb` copy of it.
const RELEASED_V12: &str = include_str!("../../../tests/fixtures/v12_demo.sql");

fn query_strings(engine: &PersistentEngine, sql: &str) -> Vec<String> {
    engine
        .db
        .prepare(sql)
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Scenario: an athlete moving off 0.3.8 installs fresh, syncs, then
/// imports the database backup the old build wrote.
/// Expected behaviour: the map and language settings and the route names
/// come back, nothing is left waiting, and a route that arrives later
/// shows a label no restored route already shows.
#[test]
fn test_released_v12_database_converted_restores_onto_a_fresh_synced_library() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let legacy_path = dir.path().join("released.veloqdb");
    let legacy = rusqlite::Connection::open(&legacy_path).unwrap();
    legacy.execute_batch(RELEASED_V12).unwrap();
    drop(legacy);
    let record_path = dir.path().join("record.zip");
    crate::persistence::record_backup::convert_legacy_database(
        legacy_path.to_str().unwrap(),
        record_path.to_str().unwrap(),
    )
    .unwrap();
    let payload =
        crate::persistence::record_backup::read_record_zip(record_path.to_str().unwrap()).unwrap();
    let carried = |table: &str| payload.entries.iter().filter(|e| e.table == table).count();
    assert_eq!(carried("route_names"), 45);
    assert_eq!(carried("section_numbers"), 42);
    let settings: Vec<&str> = payload
        .entries
        .iter()
        .filter(|e| e.table == "settings")
        .filter_map(|e| e.values["key"].as_str())
        .collect();
    assert!(settings.contains(&"veloq-map-preferences"), "{settings:?}");
    assert!(
        settings.contains(&"veloq-language-preference"),
        "{settings:?}"
    );
    assert!(!settings.contains(&"__settings_migrated"), "{settings:?}");

    let source = PersistentEngine::new(legacy_path.to_str().unwrap()).unwrap();
    let activities: Vec<(String, String, Option<i64>)> = source
        .db
        .prepare("SELECT id, sport_type, start_date FROM activities ORDER BY id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let mut fresh = PersistentEngine::new(dir.path().join("fresh.db").to_str().unwrap()).unwrap();
    for (id, sport, start) in &activities {
        let track = source.get_gps_track(id).unwrap();
        fresh
            .add_activity(id.clone(), track, sport.clone())
            .unwrap();
        fresh
            .update_activity_metadata(id, *start, None, None, None)
            .unwrap();
    }
    let (sections, _) = fresh.detect_sections_background().recv().unwrap();
    fresh.apply_sections(sections).unwrap();

    let restored = fresh.restore_record_payload(payload).unwrap();
    assert!(restored.missing_activity_ids.is_empty(), "{restored:?}");
    assert_eq!(fresh.settle_record_restore().unwrap().unplaced, 0);

    for key in ["veloq-map-preferences", "veloq-language-preference"] {
        let sql = format!("SELECT value FROM settings WHERE key = '{key}'");
        assert_eq!(query_strings(&fresh, &sql), query_strings(&source, &sql));
    }
    let source_names = query_strings(&source, "SELECT custom_name FROM route_names");
    let fresh_names = query_strings(&fresh, "SELECT custom_name FROM route_names");
    assert!(!fresh_names.is_empty());
    for name in &fresh_names {
        assert!(source_names.contains(name), "{name} is not a 0.3.8 name");
    }
    assert_eq!(
        fresh_names.len() as u32 + fresh.not_restored_name_count().unwrap(),
        45,
        "every carried route name is either on a route or reported not restored"
    );

    let far: Vec<GpsPoint> = ride()
        .into_iter()
        .map(|p| GpsPoint {
            latitude: p.latitude - 10.0,
            ..p
        })
        .collect();
    fresh
        .add_activity("ride-after-import".to_string(), far, "Ride".to_string())
        .unwrap();
    let new_route = fresh
        .get_groups()
        .iter()
        .find(|g| g.activity_ids.iter().any(|id| id == "ride-after-import"))
        .expect("the new ride forms a route")
        .group_id
        .clone();
    let shown = fresh.get_all_route_names();
    let label = &shown[&new_route];
    let clashes: Vec<&String> = shown
        .iter()
        .filter(|(id, shown)| **id != new_route && *shown == label)
        .map(|(id, _)| id)
        .collect();
    assert!(clashes.is_empty(), "{label} is shown by {clashes:?} too");
}

fn record_naming(account: &str) -> String {
    json!({
        "version": 1, "athlete_id": account,
        "entries": [{"table": "settings", "values": {"key": "units", "value": "miles"}}]
    })
    .to_string()
}

#[test]
fn test_restore_refuses_an_account_the_library_never_held() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine.sign_in_for_test("i2").unwrap();
    let error = engine
        .restore_record_json(&record_naming("i1"))
        .unwrap_err();
    assert_eq!(error, "Record belongs to another athlete");
    assert_eq!(engine.get_setting("units").unwrap(), None);
}

/// A library holding a session recorded on the phone with its sets and strap
/// heart rate, a saved workout, a hand-set FTP and a hand-set weight.
fn strength_library(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("strength-source.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine
        .db
        .execute_batch(
            "INSERT INTO strength_sessions (id, kind, name, started_at, ended_at, created_at)
                 VALUES ('squats', 'finished', 'Squats', 1700000000, 1700001800, 1700000000);
             INSERT INTO strength_session_exercises (session_id, position, exercise_category, exercise_name)
                 VALUES ('squats', 0, 28, 3);
             INSERT INTO strength_session_sets (session_id, exercise_position, set_index, reps, weight_kg, done)
                 VALUES ('squats', 0, 0, 10, 60.5, 1), ('squats', 0, 1, 8, 62.25, 1);
             INSERT INTO strength_session_heart_rate (session_id, at, bpm)
                 VALUES ('squats', 1700000010, 101), ('squats', 1700000011, 104),
                        ('squats', 1700000013, 99);
             INSERT INTO strength_sessions (id, kind, name, created_at)
                 VALUES ('plan', 'saved', 'Leg plan', 1699000000);
             INSERT INTO strength_session_exercises (session_id, position, exercise_category)
                 VALUES ('plan', 0, 28);
             INSERT INTO strength_session_sets (session_id, exercise_position, set_index, planned_reps)
                 VALUES ('plan', 0, 0, 12);",
        )
        .unwrap();
    use crate::persistence::fitness::sport_settings::place_threshold_row;
    place_threshold_row(
        &engine.db,
        "athlete",
        "Ride",
        "ftp",
        265.0,
        None,
        1_700_000_000,
    )
    .unwrap();
    place_threshold_row(
        &engine.db,
        "athlete",
        "__athlete",
        "weight_kg",
        71.5,
        None,
        1_700_000_000,
    )
    .unwrap();
    engine
}

fn session_rows(db: &rusqlite::Connection) -> Vec<String> {
    let mut out = Vec::new();
    for (table, order) in [
        ("strength_sessions", "id"),
        ("strength_session_exercises", "session_id, position"),
        (
            "strength_session_sets",
            "session_id, exercise_position, set_index",
        ),
        ("strength_session_heart_rate", "session_id, at"),
    ] {
        let sql = format!("SELECT * FROM {table} ORDER BY {order}");
        let mut statement = db.prepare(&sql).unwrap();
        let width = statement.column_count();
        let rows = statement
            .query_map([], |row| {
                (0..width)
                    .map(|i| {
                        row.get::<_, rusqlite::types::Value>(i)
                            .map(|v| format!("{v:?}"))
                    })
                    .collect::<rusqlite::Result<Vec<_>>>()
            })
            .unwrap();
        for row in rows {
            out.push(format!("{table}: {}", row.unwrap().join(", ")));
        }
    }
    out
}

/// Scenario: the automatic record and the pack run of the same library are
/// restored on a fresh engine.
///
/// Expected behaviour: the recorded session comes back with every set and
/// heart rate reading in order, beside the saved workout.
#[test]
fn a_record_and_pack_run_restored_give_back_the_recorded_session_whole() {
    use crate::persistence::record_backup::{RecordScope, collect_record_payload_for};
    use crate::persistence::seal::activity::read_activity;
    use crate::persistence::seal::pack::activity_name;
    use crate::persistence::seal::tests::{Counter, cheap_sealing};
    let dir = TempDir::new().unwrap();
    let source = strength_library(&dir);
    let sealing = cheap_sealing(b"secret");
    let staging = dir.path().join("staging");
    std::fs::create_dir(&staging).unwrap();
    let run = crate::persistence::seal::pack_run::run_pack_backup(
        &source.db,
        &staging,
        &sealing,
        &mut Counter(7),
        &|| None,
        &[],
    )
    .unwrap();
    let name = activity_name(&sealing.key_id);
    assert!(
        run.staged.iter().any(|object| object.name == name),
        "the pack run staged no activity object: {:?}",
        run.staged
    );
    let manifest = crate::persistence::seal::pack::read_manifest(
        &std::fs::read(staging.join(crate::persistence::seal::pack::manifest_name(
            &sealing.key_id,
        )))
        .unwrap(),
        &sealing.dek,
    )
    .unwrap();
    assert_eq!(
        manifest
            .activity
            .as_ref()
            .map(|object| object.name.as_str()),
        Some(name.as_str()),
        "the manifest does not list the activity object"
    );

    let record = collect_record_payload_for(&source.db, RecordScope::Automatic).unwrap();
    let path = dir.path().join("restored.db");
    let mut restored = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    restored.restore_record_payload(record).unwrap();
    let activity =
        read_activity(&std::fs::read(staging.join(&name)).unwrap(), &sealing.dek).unwrap();
    restored.restore_activity_payload(activity).unwrap();

    assert_eq!(session_rows(&restored.db), session_rows(&source.db));
}

/// Scenario: a library holding no ride keeps the planned workouts and a curve
/// intervals.icu served, and a pack run seals it; the carrier's activity object
/// is restored on a fresh engine.
///
/// Expected behaviour: the object carries those rows, and the restore gives
/// them back as they were stored, a float, a NULL and an empty string included.
#[test]
fn a_pack_runs_activity_object_restores_the_library_wide_mirror_rows() {
    use crate::persistence::seal::activity::read_activity;
    use crate::persistence::seal::pack::activity_name;
    use crate::persistence::seal::tests::{Counter, cheap_sealing};
    let dir = TempDir::new().unwrap();
    let source = PersistentEngine::new(dir.path().join("source.db").to_str().unwrap()).unwrap();
    source
        .db
        .execute_batch(
            "INSERT INTO calendar_event_bodies (event_id, date, raw, updated_at)
                 VALUES ('ev-1', 1700000000, '', NULL), ('ev-2', 1700086400, '{}', 1700000123.25);
             INSERT INTO curve_bodies (kind, sport, days, gap, raw, updated_at)
                 VALUES ('power', 'Ride', 42, 0, '{\"watts\":[401.5]}', 1700000456.75);",
        )
        .unwrap();
    // The library's reader fills every row it holds, as an upgrade does.
    crate::persistence::calendar_store::refill_stale(
        &source.db,
        crate::persistence::calendar_store::READER_VERSION,
        10,
    )
    .unwrap();
    let sealing = cheap_sealing(b"secret");
    let staging = dir.path().join("staging");
    std::fs::create_dir(&staging).unwrap();
    crate::persistence::seal::pack_run::run_pack_backup(
        &source.db,
        &staging,
        &sealing,
        &mut Counter(7),
        &|| None,
        &[],
    )
    .unwrap();

    let activity = read_activity(
        &std::fs::read(staging.join(activity_name(&sealing.key_id))).unwrap(),
        &sealing.dek,
    )
    .unwrap();
    let path = dir.path().join("restored.db");
    let mut restored = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    restored.restore_activity_payload(activity).unwrap();

    let rows = |db: &rusqlite::Connection, sql: &str| -> Vec<Vec<rusqlite::types::Value>> {
        let mut statement = db.prepare(sql).unwrap();
        let width = statement.column_count();
        statement
            .query_map([], |r| (0..width).map(|i| r.get(i)).collect())
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    };
    for sql in [
        "SELECT * FROM calendar_event_bodies ORDER BY event_id",
        "SELECT * FROM curve_bodies ORDER BY kind",
    ] {
        let held = rows(&source.db, sql);
        assert!(!held.is_empty(), "{sql}");
        assert_eq!(rows(&restored.db, sql), held, "{sql}");
    }
}

const MANUAL_BODY: &str =
    r#"{"type":"Ride","name":"Gym","start_date_local":"2023-11-14T22:13:20","elapsed_time":1800}"#;

fn measured_recordings(dir: &TempDir) -> PersistentEngine {
    let body = dir.path().join("m1.manual.json");
    std::fs::write(&body, MANUAL_BODY).unwrap();
    let engine =
        PersistentEngine::new(dir.path().join("recordings-source.db").to_str().unwrap()).unwrap();
    for (id, kind, streams, avg_heartrate, notes) in [
        ("phone-1", "fit", None, Some(148.0), "Cold start"),
        (
            "m1",
            "manual",
            Some(body.to_string_lossy().into_owned()),
            None,
            "Indoors",
        ),
    ] {
        engine
            .insert_recording(&crate::persistence::recordings::FfiRecordingEntry {
                id: id.to_string(),
                kind: kind.to_string(),
                fit_path: if kind == "fit" {
                    format!("/disk/{id}.fit")
                } else {
                    String::new()
                },
                streams_path: streams,
                activity_type: "Ride".to_string(),
                name: format!("Name of {id}"),
                start_time: 1_700_000_000_000.0,
                duration_seconds: 3600.0,
                distance_meters: 20_000.0,
                elevation_gain: Some(120.0),
                avg_heartrate,
                paired_event_id: None,
                created_at: 1_700_000_100_000.0,
                upload_status: "localOnly".to_string(),
                retry_count: 0,
                last_attempt_at: None,
                last_error: None,
                engine_activity_id: None,
                athlete_id: Some("athlete-1".to_string()),
                notes: Some(notes.to_string()),
                rpe: Some(6),
                name_typed: None,
                uploads: Vec::new(),
            })
            .unwrap();
    }
    engine
}

fn connect_source(engine: &PersistentEngine, kind: &str, account: &str) {
    engine
        .db
        .execute(
            "INSERT INTO library_sources (kind, account_ref, enabled, added_at)
             VALUES (?1, ?2, 1, 0)
             ON CONFLICT(kind) DO UPDATE SET account_ref = excluded.account_ref, enabled = 1",
            rusqlite::params![kind, account],
        )
        .unwrap();
}

fn library_of(dir: &TempDir, intervals: Option<&str>, garmin: Option<&str>) -> PersistentEngine {
    let engine = PersistentEngine::new(dir.path().join("owner.db").to_str().unwrap()).unwrap();
    for (kind, account) in [
        (FfiSourceKind::Intervals, intervals),
        (FfiSourceKind::Garmin, garmin),
    ] {
        if account.is_some() {
            sources::add(&engine.db, kind, None, account, 1).unwrap();
        }
    }
    engine
}

/// Scenario: a library signed in as intervals.icu `a1` and Garmin `g1` packs
/// its activity object, and that object is restored into a library signed in
/// as `a2` and the same Garmin account `g1`.
///
/// Expected behaviour: the object is taken, because the Garmin account it
/// names is the library's own.
#[test]
fn test_activity_object_takes_a_backup_sharing_the_garmin_account() {
    use crate::persistence::seal::activity::activity_rows;
    let written = TempDir::new().unwrap();
    let source = measured_recordings(&written);
    connect_source(&source, "intervals", "a1");
    connect_source(&source, "garmin", "g1");
    let activity = activity_rows(&source.db).unwrap().unwrap();
    let dir = TempDir::new().unwrap();
    let mut engine = library_of(&dir, Some("a2"), Some("g1"));
    engine.restore_activity_payload(activity).unwrap();
}

/// Scenario: the same activity object, restored into a library signed in as
/// another Garmin account.
///
/// Expected behaviour: the object is refused whole, as a record of another
/// athlete is.
#[test]
fn test_activity_object_refuses_another_garmin_account() {
    use crate::persistence::seal::activity::activity_rows;
    let written = TempDir::new().unwrap();
    let source = measured_recordings(&written);
    connect_source(&source, "intervals", "a1");
    connect_source(&source, "garmin", "g1");
    let activity = activity_rows(&source.db).unwrap().unwrap();
    let dir = TempDir::new().unwrap();
    let mut engine = library_of(&dir, None, Some("g2"));
    let error = engine.restore_activity_payload(activity).unwrap_err();
    assert_eq!(error, "Record belongs to another athlete");
}

/// Scenario: a backup taken while a workout is live holds the session as live
/// with two sets done; the workout is then finished, and the backup is
/// restored into the same library.
///
/// Expected behaviour: the library keeps its finished session whole, no live
/// session appears, and every set the finished copy holds stays done.
#[test]
fn test_restoring_a_mid_workout_backup_keeps_the_finished_session() {
    use crate::persistence::record_backup::collect_activity_payload;
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute_batch(
            "INSERT INTO strength_sessions (id, kind, name, started_at, created_at)
                 VALUES ('lift', 'live', 'Lift', 1700000000, 1700000000);
             INSERT INTO strength_session_exercises (session_id, position, exercise_category)
                 VALUES ('lift', 0, 28);
             INSERT INTO strength_session_sets (session_id, exercise_position, set_index, reps, done)
                 VALUES ('lift', 0, 0, 10, 1), ('lift', 0, 1, 10, 1),
                        ('lift', 0, 2, 0, 0), ('lift', 0, 3, 0, 0);",
        )
        .unwrap();
    let backup = collect_activity_payload(&engine.db).unwrap();
    engine
        .db
        .execute_batch(
            "UPDATE strength_session_sets SET reps = 10, done = 1 WHERE session_id = 'lift';
             UPDATE strength_sessions SET kind = 'finished', ended_at = 1700001800,
                 activity_key = 'act-1' WHERE id = 'lift';",
        )
        .unwrap();

    engine.restore_activity_payload(backup).unwrap();

    assert!(engine.live_strength_session().unwrap().is_none());
    let (kind, key): (String, Option<String>) = engine
        .db
        .query_row(
            "SELECT kind, activity_key FROM strength_sessions WHERE id = 'lift'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!((kind.as_str(), key.as_deref()), ("finished", Some("act-1")));
    let done: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM strength_session_sets WHERE session_id = 'lift' AND done = 1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(done, 4);
}

/// Scenario: a saved workout of three exercises is backed up, then edited down
/// to two, and the backup is restored into the same library.
///
/// Expected behaviour: the workout is one whole version, the edited one, with
/// no exercise or set of the backed-up copy mixed in.
#[test]
fn test_restoring_over_an_edited_saved_workout_keeps_one_whole_version() {
    use crate::persistence::record_backup::{RecordScope, collect_record_payload_for};
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute_batch(
            "INSERT INTO strength_sessions (id, kind, name, created_at)
                 VALUES ('plan', 'saved', 'Legs', 1699000000);
             INSERT INTO strength_session_exercises (session_id, position, exercise_category)
                 VALUES ('plan', 0, 28), ('plan', 1, 29), ('plan', 2, 30);
             INSERT INTO strength_session_sets (session_id, exercise_position, set_index, planned_reps)
                 VALUES ('plan', 0, 0, 12), ('plan', 1, 0, 8), ('plan', 2, 0, 6);",
        )
        .unwrap();
    let backup = collect_record_payload_for(&engine.db, RecordScope::Automatic).unwrap();
    engine
        .db
        .execute_batch(
            "DELETE FROM strength_session_sets WHERE session_id = 'plan' AND exercise_position = 2;
             DELETE FROM strength_session_exercises WHERE session_id = 'plan' AND position = 2;
             UPDATE strength_session_sets SET planned_reps = 15
                 WHERE session_id = 'plan' AND exercise_position = 0;",
        )
        .unwrap();

    engine.restore_record_payload(backup).unwrap();

    let sets: Vec<(i64, i64)> = engine
        .db
        .prepare(
            "SELECT exercise_position, planned_reps FROM strength_session_sets
             WHERE session_id = 'plan' ORDER BY exercise_position",
        )
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(sets, vec![(0, 15), (1, 8)]);
    let exercises: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM strength_session_exercises WHERE session_id = 'plan'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(exercises, 2);
}

/// Each ledger row of `section_id` dated before this year, oldest first: its
/// kind, quiet mark, actor, batch, version and the version before it.
type LedgerMarks = (
    String,
    bool,
    Option<String>,
    Option<String>,
    Option<i64>,
    Option<i64>,
);

fn ledger_marks(engine: &PersistentEngine) -> Vec<LedgerMarks> {
    engine
        .db
        .prepare(
            "SELECT kind, quiet, actor, batch, geometry_version, before_version
             FROM section_history WHERE at < '2026' ORDER BY at, id",
        )
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

/// Scenario: a library holds a told re-cut, a quiet re-cut after it and an
/// athlete's rename, and is backed up and restored twice into a library that
/// numbers the section's versions its own way.
/// Expected behaviour: every row reads with its quiet mark, actor and batch,
/// the quiet row names the restored told row's version as the one before it,
/// and the second restore adds nothing.
#[test]
fn test_quiet_rows_and_athlete_edits_read_the_same_after_a_restore() {
    quiet_rows_and_athlete_edits_read_the_same_after_a_restore("2025-01-02 00:00:00");
}

/// Scenario: as above, with the quiet re-cut written in the same second as the
/// told one, as one detector pass writes them.
/// Expected behaviour: the quiet row still names the told row's version.
#[test]
fn test_a_quiet_row_written_in_the_told_rows_second_names_it_after_a_restore() {
    quiet_rows_and_athlete_edits_read_the_same_after_a_restore("2025-01-01 00:00:00");
}

fn quiet_rows_and_athlete_edits_read_the_same_after_a_restore(quiet_at: &str) {
    let dir = TempDir::new().unwrap();
    let mut source = PersistentEngine::new(dir.path().join("marks.db").to_str().unwrap()).unwrap();
    source
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    let track = source.get_gps_track("ride-1").unwrap();
    let id = source
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: track[10..41].to_vec(),
            distance_meters: 1000.0,
            name: Some("Marked climb".to_string()),
            source_activity_id: Some("ride-1".to_string()),
            start_index: Some(10),
            end_index: Some(40),
        })
        .unwrap();
    for (version, range) in [(7, 20..60), (8, 15..50)] {
        source
            .db
            .execute(
                "INSERT INTO section_geometry (section_id, version, encoding, blob, milestone)
                 VALUES (?1, ?2, 1, ?3, 1)",
                rusqlite::params![
                    &id,
                    version,
                    crate::persistence::codec::encode_polyline(&track[range])
                ],
            )
            .unwrap();
    }
    for (at, kind, details, version, quiet, actor, batch, before) in [
        (
            "2025-01-01 00:00:00",
            "recut",
            "{}",
            Some(7),
            false,
            "detector",
            Some("arrival"),
            None,
        ),
        (
            quiet_at,
            "recut",
            "{\"q\":1}",
            Some(8),
            true,
            "detector",
            Some("arrival"),
            Some(7),
        ),
        (
            "2025-01-03 00:00:00",
            "renamed",
            "{\"from\":\"a\",\"to\":\"b\"}",
            None,
            false,
            "athlete",
            None,
            None,
        ),
    ] {
        source
            .db
            .execute(
                "INSERT INTO section_history
                     (section_id, at, kind, details, geometry_version, quiet, actor, batch,
                      before_version)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                rusqlite::params![&id, at, kind, details, version, quiet, actor, batch, before],
            )
            .unwrap();
    }
    let payload = serde_json::to_string(
        &crate::persistence::record_backup::collect_record_payload(&source.db).unwrap(),
    )
    .unwrap();

    let mut restored =
        PersistentEngine::new(dir.path().join("marks-restored.db").to_str().unwrap()).unwrap();
    restored
        .add_activity("ride-1".to_string(), ride(), "Ride".to_string())
        .unwrap();
    restored.restore_record_json(&payload).unwrap();
    let marks = ledger_marks(&restored);
    let told_version = marks[0].4;
    assert!(
        told_version.is_some(),
        "the told row keeps a version: {marks:?}"
    );
    let read: Vec<_> = marks
        .iter()
        .map(|(kind, quiet, actor, batch, _, before)| {
            (
                kind.as_str(),
                *quiet,
                actor.as_deref(),
                batch.as_deref(),
                *before,
            )
        })
        .collect();
    assert_eq!(
        read,
        [
            ("recut", false, Some("detector"), Some("arrival"), None),
            (
                "recut",
                true,
                Some("detector"),
                Some("arrival"),
                told_version
            ),
            ("renamed", false, Some("athlete"), None, None),
        ]
    );

    restored.restore_record_json(&payload).unwrap();
    assert_eq!(
        ledger_marks(&restored),
        marks,
        "a second restore adds nothing"
    );
}
