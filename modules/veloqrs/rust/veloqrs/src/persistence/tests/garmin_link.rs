//! Scenario: a Garmin original and the intervals.icu activity that holds the
//! same ride reach the library in either order, as a stub or served in full.
//!
//! Expected behaviour: one row whichever arrives first. It keeps the original's
//! track, takes intervals.icu's id, takes intervals.icu's body when it is
//! served and keeps its own when it is a stub. More than one candidate naming
//! the id links nothing, and a linked row is never offered to the upload. A
//! copy naming another Garmin id is never linked, whatever its start, sport and
//! length, and one naming none is linked by the same ride.

use super::*;
use crate::fit::synthetic::outdoor_ride;
use crate::net::garmin::ingest::ingest_into;
use crate::net::garmin::wire::ListedActivity;
use crate::persistence::activity_held_back;
use crate::persistence::origin::garmin_source_key;
use serde_json::json;
use tempfile::TempDir;

const GARMIN_ID: i64 = 24_686_966_034;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

fn listed(id: i64) -> ListedActivity {
    serde_json::from_value(json!({
        "activityId": id,
        "activityName": "Lake loop",
        "startTimeLocal": "2026-03-14 09:00:00",
        "startTimeGMT": "2026-03-14 07:00:00",
        "activityType": {"typeKey": "cycling"},
        "duration": 99.0,
        "elapsedDuration": 99.0,
        "distance": 1.0
    }))
    .unwrap()
}

/// The original of `id`: a thirty second ride starting at 09:00 local.
fn store_original(_dir: &TempDir, engine: &mut PersistentEngine, id: i64) -> String {
    let key = garmin_source_key(id);
    ingest_into(engine, true, &listed(id), &outdoor_ride().to_fit()).expect("stored");
    key
}

fn served(id: &str, external: serde_json::Value, start: &str, elapsed: i64) -> String {
    let mut body = json!({
        "id": id,
        "start_date_local": start,
        "type": "Ride",
        "name": "Morning ride",
        "moving_time": 28,
        "elapsed_time": elapsed,
        "distance": 171.5,
        "icu_training_load": 61.0,
    });
    if !external.is_null() {
        body["external_id"] = external;
        body["source"] = json!("GARMIN_CONNECT");
    }
    body.to_string()
}

fn stub(id: &str, external: &str) -> String {
    json!({
        "id": id,
        "start_date_local": "2026-03-14T09:00:00",
        "type": "Ride",
        "source": "GARMIN_CONNECT",
        "external_id": external,
        "_note": "not available via the API"
    })
    .to_string()
}

fn sync_page(engine: &mut PersistentEngine, page: &[(&str, String)]) {
    let rows: Vec<(String, i64, String)> = page
        .iter()
        .map(|(id, raw)| {
            let record: ActivityRecord = serde_json::from_str(raw).unwrap();
            let date =
                crate::net::sync::start_date_to_timestamp(record.start_date_local.as_deref())
                    .unwrap();
            (id.to_string(), date, raw.clone())
        })
        .collect();
    let ids: Vec<String> = page.iter().map(|(id, _)| id.to_string()).collect();
    let metrics = rows
        .iter()
        .map(|(id, date, raw)| crate::net::intervals::metrics_from_body(raw, *date, id).unwrap())
        .collect();
    engine
        .store_synced_activity_bodies("athlete", &rows, &ids, metrics)
        .expect("page stores");
}

#[derive(Clone, Copy, Debug)]
enum Arrives {
    OriginalFirst,
    CopyFirst,
}

const BOTH: [Arrives; 2] = [Arrives::OriginalFirst, Arrives::CopyFirst];

/// The library after the original and `page` have both arrived, in `order`.
fn library(order: Arrives, page: &[(&str, String)]) -> (TempDir, PersistentEngine, String) {
    let (dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);
    match order {
        Arrives::OriginalFirst => {
            store_original(&dir, &mut engine, GARMIN_ID);
            sync_page(&mut engine, page);
        }
        Arrives::CopyFirst => {
            sync_page(&mut engine, page);
            store_original(&dir, &mut engine, GARMIN_ID);
        }
    }
    (dir, engine, key)
}

fn body_of(engine: &PersistentEngine, key: &str) -> serde_json::Value {
    serde_json::from_str(&engine.get_activity_body(key).expect("a stored body")).unwrap()
}

fn assert_one_row(engine: &PersistentEngine, key: &str, intervals_id: &str, at: &str) {
    assert_eq!(
        engine.intervals_id(key).as_deref(),
        Some(intervals_id),
        "{at}"
    );
    assert_eq!(
        engine.activity_id_for_intervals_id(intervals_id).as_deref(),
        Some(key),
        "{at}"
    );
    if intervals_id != key {
        assert!(
            engine.get_activity_body(intervals_id).is_none(),
            "{at}: a second row"
        );
    }
    assert_eq!(
        engine.get_gps_track(key).expect("the track").len(),
        30,
        "{at}"
    );
    assert!(
        originals_to_offer(&engine.db).unwrap().is_empty(),
        "{at}: offered"
    );
    assert_eq!(
        unresolved_candidates(&engine.db, key).unwrap(),
        None,
        "{at}"
    );
}

#[test]
fn an_activity_naming_the_garmin_id_and_the_original_become_one_row_in_either_order() {
    for order in BOTH {
        let at = format!("{order:?}");
        let page = [(
            "i500",
            served("i500", json!("24686966034"), "2026-03-14T09:00:00", 30),
        )];
        let (_dir, engine, key) = library(order, &page);

        assert_one_row(&engine, &key, "i500", &at);
        let body = body_of(&engine, &key);
        assert_eq!(
            body["distance"], 171.5,
            "{at}: intervals.icu's number fills in"
        );
        assert_eq!(body["icu_training_load"], 61.0, "{at}");
        assert!(
            activity_held_back::of(&engine.db, &key).unwrap().is_none(),
            "{at}"
        );
    }
}

#[test]
fn two_candidates_naming_the_garmin_id_link_nothing_and_leave_the_original_marked() {
    let page = [
        (
            "i500",
            served("i500", json!("24686966034"), "2026-03-14T09:00:30", 30),
        ),
        (
            "i501",
            served("i501", json!("24686966034"), "2026-03-14T09:01:00", 30),
        ),
    ];
    for order in BOTH {
        let at = format!("{order:?}");
        let (_dir, engine, key) = library(order, &page);

        assert_eq!(engine.intervals_id(&key), None, "{at}");
        assert!(engine.get_activity_body("i500").is_some(), "{at}");
        assert!(engine.get_activity_body("i501").is_some(), "{at}");
        assert_eq!(
            unresolved_candidates(&engine.db, &key).unwrap(),
            Some(2),
            "{at}"
        );
        assert!(
            originals_to_offer(&engine.db).unwrap().is_empty(),
            "{at}: an ambiguous original is not offered"
        );
    }
}

#[test]
fn a_linked_original_is_never_reconciled_away_when_its_activity_leaves_intervals() {
    for order in BOTH {
        let page = [("i500", stub("i500", "24686966034"))];
        let (_dir, mut engine, key) = library(order, &page);
        assert_eq!(engine.intervals_id(&key).as_deref(), Some("i500"));

        let candidates = engine.census_candidates("2030-01-01");
        assert!(
            !candidates.iter().any(|(id, _)| id == &key),
            "{order:?}: {candidates:?}"
        );
        let removed = engine.reconcile_against_census(&["i1".to_string()], "2030-01-01");
        assert!(removed.is_empty(), "{order:?}: {removed:?}");
        assert!(engine.has_stored_activity(&key), "{order:?}");
    }
}

/// Scenario: a section is cut from the server copy, the ride that replaces it
/// holds the same track, and a later step of the absorb fails.
///
/// Expected behaviour: the rollback leaves the database naming the copy, and
/// the in-memory section names the copy too.
#[test]
fn a_failed_absorb_leaves_memory_naming_the_copy_the_database_names() {
    use tracematch::GpsPoint;
    let (_dir, mut engine) = engine();
    let line: Vec<GpsPoint> = (0..40)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.000_1,
            longitude: 7.0,
            elevation: None,
        })
        .collect();
    for id in ["kept", "copy"] {
        engine
            .add_activity(id.into(), line.clone(), "Ride".into())
            .expect("stored");
    }
    let bounds = tracematch::geo_utils::compute_bounds(&line[0..12]);
    engine
        .db
        .execute(
            "INSERT INTO sections
                 (id, section_type, name, sport_type, polyline_blob, distance_meters,
                  representative_activity_id, rep_start_index, rep_end_index,
                  geometry_source, created_at, is_user_defined,
                  bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES ('s1', 'auto', 'Lake', 'Ride', ?, 120.0, 'copy', 0, 12, 'exact',
                     '2026-01-01T00:00:00Z', 0, ?, ?, ?, ?)",
            params![
                crate::persistence::codec::serialize_track_points(&line[0..12]),
                bounds.min_lat,
                bounds.max_lat,
                bounds.min_lng,
                bounds.max_lng,
            ],
        )
        .expect("section");
    for id in ["kept", "copy"] {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters)
                 VALUES ('s1', ?, 'same', 0, 12, 120.0)",
                params![id],
            )
            .expect("member");
    }
    assert!(engine.get_section_by_id("s1").is_some());
    engine
        .db
        .execute_batch(
            "CREATE TRIGGER refuse_removal BEFORE DELETE ON gps_tracks
             WHEN old.activity_id = 'copy'
             BEGIN SELECT RAISE(ABORT, 'refused'); END;",
        )
        .unwrap();

    let outcome = engine.absorb_server_copy("kept", "copy", "i900", None);
    assert!(outcome.is_err(), "{outcome:?}");

    let stored: String = engine
        .db
        .query_row(
            "SELECT representative_activity_id FROM sections WHERE id = 's1'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(stored, "copy");
    let in_memory = engine
        .get_sections()
        .iter()
        .find(|s| s.id == "s1")
        .expect("section in memory");
    assert_eq!(in_memory.representative_activity_id, "copy");
}
