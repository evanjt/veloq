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
fn a_copy_naming_no_garmin_id_joins_the_original_whatever_its_length_or_sport_name() {
    let longer = served("i500", json!(null), "2026-03-14T09:00:00", 3_840);
    let renamed = served("i500", json!(null), "2026-03-14T09:00:00", 30)
        .replace("\"type\":\"Ride\"", "\"type\":\"VirtualRide\"");
    for (what, raw) in [("a longer copy", longer), ("a renamed sport", renamed)] {
        for order in BOTH {
            let at = format!("{what}, {order:?}");
            let (_dir, engine, key) = library(order, &[("i500", raw.clone())]);

            assert_one_row(&engine, &key, "i500", &at);
        }
    }
}

#[test]
fn a_copy_naming_another_garmin_id_stays_apart_whatever_its_length() {
    let page = [(
        "i500",
        served("i500", json!("99999999999"), "2026-03-14T09:00:00", 3_840),
    )];
    for order in BOTH {
        let at = format!("{order:?}");
        let (_dir, engine, key) = library(order, &page);

        assert_eq!(engine.intervals_id(&key), None, "{at}");
        assert!(engine.get_activity_body("i500").is_some(), "{at}");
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

/// Store `fit` as the ride the phone recorded under `key`, as a saved
/// recording is: its file kept under the phone and the phone named as a source.
fn store_phone_ride(engine: &mut PersistentEngine, key: &str, recording: &str, fit: &[u8]) {
    use crate::net::garmin::ingest::{Kept, prepare_file, store};
    let prepared = prepare_file(key, fit).expect("prepared");
    store(
        engine,
        &prepared,
        fit,
        Kept::Table {
            source: SourceKind::Phone,
        },
    )
    .expect("stored");
    crate::persistence::ride_sources::record(&engine.db, key, SourceKind::Phone, "", recording, 0)
        .unwrap();
}

/// Store `fit` as a file the athlete imported, as the import does.
fn store_file_ride(engine: &mut PersistentEngine, fit: &[u8]) -> String {
    use crate::net::garmin::ingest::{Kept, prepare_file, store};
    let key = crate::persistence::origin::file_source_key(fit);
    let prepared = prepare_file(&key, fit).expect("prepared");
    store(
        engine,
        &prepared,
        fit,
        Kept::Table {
            source: SourceKind::Files,
        },
    )
    .expect("stored");
    key
}

/// The same ride as the Garmin original, as a second device saw it: started
/// twenty seconds later and a few metres shorter.
fn second_device_ride() -> Vec<u8> {
    let mut ride = outdoor_ride();
    ride.start_unix += 20;
    ride.totals.distance = Some(170.0);
    ride.to_fit()
}

fn stored_rows(engine: &PersistentEngine) -> Vec<String> {
    let mut stmt = engine
        .db
        .prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
        .unwrap();
    stmt.query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn holders(engine: &PersistentEngine, key: &str) -> Vec<(SourceKind, String)> {
    let mut out: Vec<(SourceKind, String)> =
        crate::persistence::ride_sources::holders_of(&engine.db, key)
            .unwrap()
            .into_iter()
            .filter(|h| h.gone_at.is_none())
            .map(|h| (h.kind, h.upstream_ref))
            .collect();
    out.sort_by(|a, b| a.1.cmp(&b.1));
    out
}

/// Every file the row `key` keeps, its original and those held beside it.
fn kept_files(engine: &PersistentEngine, key: &str) -> Vec<Vec<u8>> {
    let mut files: Vec<Vec<u8>> = crate::persistence::originals::original_of(&engine.db, key)
        .unwrap()
        .into_iter()
        .collect();
    files.extend(crate::persistence::originals::extra_originals_of(&engine.db, key).unwrap());
    files
}

/// The page that lists the upload of the second device's ride.
fn upload_page() -> [(&'static str, String); 1] {
    [(
        "i900",
        served("i900", serde_json::Value::Null, "2026-03-14T09:00:20", 30),
    )]
}

/// Scenario: the phone records a ride and uploads it as i900, then the watch's
/// Garmin original of the same ride arrives, then a page lists i900.
///
/// Expected behaviour: one row holds the phone, i900 and Garmin, names i900
/// upstream and keeps the phone's file, and the page stores no second row.
#[test]
fn a_garmin_original_joining_an_uploaded_phone_ride_keeps_its_upload_and_its_phone() {
    let (dir, mut engine) = engine();
    let phone = second_device_ride();
    store_phone_ride(&mut engine, "local-recording-r1", "r1", &phone);
    assert!(engine.record_upload("local-recording-r1", "i900").unwrap());

    store_original(&dir, &mut engine, GARMIN_ID);

    let row = engine
        .activity_id_for_intervals_id("i900")
        .expect("a row holds i900");
    assert_eq!(engine.intervals_id(&row).as_deref(), Some("i900"));
    assert_eq!(stored_rows(&engine), vec![row.clone()]);
    assert_eq!(
        holders(&engine, &row),
        vec![
            (SourceKind::Garmin, GARMIN_ID.to_string()),
            (SourceKind::Intervals, "i900".to_string()),
            (SourceKind::Phone, "r1".to_string()),
        ]
    );
    assert!(
        kept_files(&engine, &row).contains(&phone),
        "the phone's file is kept"
    );
    assert!(
        crate::persistence::ride_sources::intervals_holder(&engine.db, "local-recording-r1")
            .unwrap()
            .is_none(),
        "a local key is never an intervals.icu id"
    );

    sync_page(&mut engine, &upload_page());

    assert_eq!(stored_rows(&engine), vec![row.clone()]);
    assert_eq!(engine.intervals_id(&row).as_deref(), Some("i900"));
}

/// Scenario: an imported file is uploaded as i900, then the Garmin original of
/// the same ride arrives.
///
/// Expected behaviour: one row names i900 and keeps the imported file.
#[test]
fn a_garmin_original_joining_an_uploaded_file_keeps_the_file() {
    let (dir, mut engine) = engine();
    let file = second_device_ride();
    let key = store_file_ride(&mut engine, &file);
    assert!(engine.record_upload(&key, "i900").unwrap());

    store_original(&dir, &mut engine, GARMIN_ID);

    let row = engine
        .activity_id_for_intervals_id("i900")
        .expect("a row holds i900");
    assert_eq!(engine.intervals_id(&row).as_deref(), Some("i900"));
    assert_eq!(stored_rows(&engine), vec![row.clone()]);
    assert!(
        kept_files(&engine, &row).contains(&file),
        "the imported file is kept"
    );
    assert!(
        holders(&engine, &row)
            .iter()
            .any(|(kind, _)| *kind == SourceKind::Files),
        "the file is still a source"
    );

    sync_page(&mut engine, &upload_page());

    assert_eq!(stored_rows(&engine), vec![row]);
}
