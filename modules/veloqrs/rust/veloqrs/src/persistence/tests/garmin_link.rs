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
use crate::persistence::screens::pooled::activity_detail_data;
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stub_links_the_same_way_and_leaves_the_original_as_it_was() {
    for order in BOTH {
        let at = format!("{order:?}");
        let page = [("i500", stub("i500", "24686966034"))];
        let (_dir, mut engine, key) = library(order, &page);

        assert_one_row(&engine, &key, "i500", &at);
        let body = body_of(&engine, &key);
        assert_eq!(body["name"], "Lake loop", "{at}");
        assert_eq!(body["distance"], 174.0, "{at}");
        assert!(body.get("_note").is_none(), "{at}: the stub's body");
        assert!(
            activity_held_back::of(&engine.db, &key).unwrap().is_some(),
            "{at}: the row keeps the stub's mark"
        );
        assert!(
            activity_held_back::of(&engine.db, "i500")
                .unwrap()
                .is_none(),
            "{at}"
        );

        sync_page(&mut engine, &page);
        let again = body_of(&engine, &key);
        assert_eq!(again["distance"], 174.0, "{at}: a second sync of the stub");
        assert_one_row(&engine, &key, "i500", &at);
    }
}

/// Scenario: a Garmin original is linked to the intervals.icu activity that
/// holds the same ride, and the athlete opens that activity.
///
/// Expected behaviour: the activity screen read says the ride is filled from
/// the Garmin file on this phone, and an activity intervals.icu holds alone
/// reads as intervals.icu's own.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_linked_original_reads_as_filled_from_the_phone_and_an_upstream_ride_as_intervals() {
    for order in BOTH {
        let at = format!("{order:?}");
        let page = [(
            "i500",
            served("i500", json!("24686966034"), "2026-03-14T09:00:00", 30),
        )];
        let (_dir, engine, key) = library(order, &page);

        assert_eq!(
            activity_detail_data(&engine.db, &key, 1).provenance,
            crate::persistence::SourceKind::Garmin,
            "{at}"
        );
    }

    let (_dir, mut engine) = engine();
    let page = [(
        "i900",
        served("i900", json!(null), "2026-05-01T07:00:00", 30),
    )];
    sync_page(&mut engine, &page);
    assert_eq!(
        activity_detail_data(&engine.db, "i900", 1).provenance,
        crate::persistence::SourceKind::Intervals
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_form_an_upload_writes_names_the_garmin_id_too() {
    for order in BOTH {
        let page = [(
            "i500",
            served(
                "i500",
                json!("garmin:24686966034"),
                "2026-03-14T09:00:00",
                30,
            ),
        )];
        let (_dir, engine, key) = library(order, &page);
        assert_one_row(&engine, &key, "i500", &format!("{order:?}"));
    }
}

/// Scenario: intervals.icu holds the ride from another device, so its copy
/// names no Garmin id and is not a Garmin import, and that device may have
/// recorded a few seconds more.
///
/// Expected behaviour: the copy of the same start and sport is the ride,
/// whatever its length, and the two are one row under the original's key in
/// either order.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_copy_naming_no_garmin_id_joins_the_original_of_the_same_ride() {
    let cases = [
        (
            "the same length",
            served("i500", json!(null), "2026-03-14T09:00:00", 30),
        ),
        (
            "a length a fifth longer",
            served("i500", json!(null), "2026-03-14T09:00:00", 36),
        ),
    ];
    for order in BOTH {
        for (name, raw) in &cases {
            let at = format!("{order:?}, {name}");
            let (_dir, engine, key) = library(order, &[("i500", raw.clone())]);

            assert_one_row(&engine, &key, "i500", &at);
        }
    }
}

/// Expected behaviour: a copy naming another Garmin id is another ride, however
/// close its start, and stays a row of its own in either order.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_copy_naming_another_garmin_id_at_the_same_start_is_a_ride_of_its_own() {
    for order in BOTH {
        let at = format!("{order:?}");
        let page = [(
            "i500",
            served("i500", json!("24686966099"), "2026-03-14T09:00:00", 30),
        )];
        let (_dir, engine, key) = library(order, &page);

        assert_eq!(engine.intervals_id(&key), None, "{at}");
        assert!(engine.get_activity_body("i500").is_some(), "{at}");
    }
}

/// A file of the synthetic ride, stored as the import stores it, with the
/// Garmin original of `garmin_id` arriving after it and joining its row.
fn file_row_holding_the_original(engine: &mut PersistentEngine, garmin_id: i64) -> String {
    use crate::net::garmin::ingest::{Kept, prepare_file, settle};
    use crate::persistence::origin::file_source_key;
    let fit = outdoor_ride().to_fit();
    let key = file_source_key(&fit);
    settle(
        engine,
        &key,
        Kept::Nowhere {
            source: crate::persistence::SourceKind::Files,
        },
        &fit,
        prepare_file(&key, &fit),
    )
    .expect("file stored");
    ingest_into(engine, false, &listed(garmin_id), &fit).expect("original placed");
    key
}

fn stored_keys(engine: &PersistentEngine) -> Vec<String> {
    let mut stmt = engine
        .db
        .prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
        .unwrap();
    stmt.query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// Scenario: a file of the ride is stored and the Garmin original joins its
/// row, then intervals.icu's copy names that Garmin id with a start minutes
/// from the file's.
///
/// Expected behaviour: the id decides, so the copy joins the file row however
/// far its start is, and a copy naming another id does not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_copy_naming_the_garmin_id_a_file_row_holds_joins_that_row() {
    let (_dir, mut engine) = engine();
    let row = file_row_holding_the_original(&mut engine, GARMIN_ID);
    assert_eq!(
        stored_keys(&engine),
        vec![row.clone()],
        "the original joined"
    );

    sync_page(
        &mut engine,
        &[(
            "i500",
            served("i500", json!("24686966034"), "2026-03-14T09:05:00", 30),
        )],
    );

    assert_eq!(stored_keys(&engine), vec![row.clone()]);
    assert_eq!(engine.intervals_id(&row).as_deref(), Some("i500"));
    assert_eq!(
        engine.activity_id_for_intervals_id("i500").as_deref(),
        Some(row.as_str())
    );

    sync_page(
        &mut engine,
        &[(
            "i501",
            served("i501", json!("24686966099"), "2026-03-14T09:00:00", 30),
        )],
    );
    assert_eq!(
        stored_keys(&engine),
        vec!["i501".to_string(), row.clone()],
        "another Garmin id is another ride"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_of_another_start_sport_or_garmin_id_is_not_linked() {
    let cases = [
        (
            "a start 3 minutes later",
            served("i500", json!(null), "2026-03-14T09:03:00", 30),
        ),
        (
            "another Garmin ride at the same time",
            served("i500", json!("24686966099"), "2026-03-14T09:00:00", 30),
        ),
        (
            "another sport",
            served("i500", json!(null), "2026-03-14T09:00:00", 30).replace("Ride", "Run"),
        ),
    ];
    for order in BOTH {
        for (name, raw) in &cases {
            let at = format!("{order:?}, {name}");
            let (_dir, engine, key) = library(order, &[("i500", raw.clone())]);

            assert_eq!(engine.intervals_id(&key), None, "{at}");
            assert!(
                engine.get_activity_body("i500").is_some(),
                "{at}: the copy stays"
            );
            assert_eq!(
                originals_to_offer(&engine.db).unwrap(),
                vec![key.clone()],
                "{at}"
            );
            assert_eq!(
                unresolved_candidates(&engine.db, &key).unwrap(),
                None,
                "{at}"
            );
        }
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_original_nothing_holds_is_offered_and_a_linked_one_is_not() {
    let (dir, mut engine) = engine();
    let linked = store_original(&dir, &mut engine, GARMIN_ID);
    let unlinked = store_original(&dir, &mut engine, GARMIN_ID + 7);
    sync_page(&mut engine, &[("i500", stub("i500", "24686966034"))]);

    assert_eq!(engine.intervals_id(&linked).as_deref(), Some("i500"));
    assert_eq!(originals_to_offer(&engine.db).unwrap(), vec![unlinked]);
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_candidate_naming_the_id_is_the_match_and_a_second_naming_it_is_ambiguous() {
    let candidate = |id: &str, names: Option<i64>| Candidate {
        upstream_id: id.to_string(),
        key: None,
        names,
        holds: Vec::new(),
    };

    let by_id = [candidate("i1", None), candidate("i2", Some(7))];
    assert_eq!(resolve(7, &by_id), Matched::One("i2".into()));

    let twice = [candidate("i1", Some(7)), candidate("i2", Some(7))];
    assert_eq!(
        resolve(7, &twice),
        Matched::Ambiguous(vec!["i1".into(), "i2".into()])
    );

    let other = [candidate("i1", Some(8))];
    assert_eq!(resolve(7, &other), Matched::Nothing, "another ride's id");

    let unnamed = [candidate("i1", None)];
    assert_eq!(
        resolve(7, &unnamed),
        Matched::Nothing,
        "the same start, sport and length without the id"
    );

    let one_listed_twice = [candidate("i1", Some(7)), candidate("i1", Some(7))];
    assert_eq!(resolve(7, &one_listed_twice), Matched::One("i1".into()));
}

/// Scenario: a Garmin original no intervals.icu activity holds, the athlete's
/// upload switch on, and a sync that has completed. The Garmin update is not
/// chosen in the experimental row: absent, switched off, or switched on under a
/// master switch that is off.
/// Expected behaviour: nothing is offered for upload until the row names the
/// Garmin update on, and then the original is offered.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_original_is_offered_for_upload_only_once_the_garmin_update_is_chosen() {
    let (dir, mut engine) = engine();
    let key = store_original(&dir, &mut engine, GARMIN_ID);
    engine.set_setting("veloq-garmin-upload", "true").unwrap();
    engine
        .set_setting(
            crate::persistence::settings::settings_keys::SYNC_LAST_SUCCESS_AT,
            "2026-03-14T10:00:00Z",
        )
        .unwrap();

    assert!(engine.garmin_uploads_owed().unwrap().is_empty(), "no row");
    for row in [
        r#"{"features":{"garminUpdate":false}}"#,
        r#"{"enabled":false,"features":{"garminUpdate":true}}"#,
    ] {
        engine.set_setting("veloq-experimental", row).unwrap();
        assert!(engine.garmin_uploads_owed().unwrap().is_empty(), "{row}");
    }

    engine
        .set_setting(
            "veloq-experimental",
            r#"{"features":{"garminUpdate":true}}"#,
        )
        .unwrap();
    let owed: Vec<String> = engine
        .garmin_uploads_owed()
        .unwrap()
        .into_iter()
        .map(|offer| offer.key)
        .collect();
    assert_eq!(owed, vec![key]);
}

/// Scenario: a Garmin original is pulled while the athlete's upload switch and
/// the Garmin update choice vary.
/// Expected behaviour: it is kept for upload only when the switch is on and the
/// Garmin update is chosen, so an upload never writes under an unchosen update.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pulled_original_is_kept_for_upload_only_when_the_switch_is_on_and_the_update_chosen() {
    let (_dir, engine) = engine();
    let kept = |engine: &PersistentEngine| keeps_originals_for_upload(&engine.db).unwrap();

    assert!(!kept(&engine), "no rows");
    engine.set_setting("veloq-garmin-upload", "true").unwrap();
    assert!(!kept(&engine), "switch on, update not chosen");
    engine
        .set_setting(
            "veloq-experimental",
            r#"{"enabled":false,"features":{"garminUpdate":true}}"#,
        )
        .unwrap();
    assert!(!kept(&engine), "update chosen under a master that is off");
    engine
        .set_setting(
            "veloq-experimental",
            r#"{"features":{"garminUpdate":true}}"#,
        )
        .unwrap();
    assert!(kept(&engine), "switch on and update chosen");
    engine.set_setting("veloq-garmin-upload", "false").unwrap();
    assert!(!kept(&engine), "switch off");
}

const FILENAME_FORM: &str = "rider@example.com_123456789012.fit";

fn filename_copy(id: &str, start: &str) -> (String, String) {
    (id.to_string(), served(id, json!(FILENAME_FORM), start, 30))
}

/// Scenario: intervals.icu imported the ride from Garmin and wrote the import's
/// file name where the Garmin id would be, so the copy names no Garmin id.
///
/// Expected behaviour: the copy starting seconds from the original with the
/// same sport is the ride, and the two are one row in either order.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_import_naming_no_id_is_the_ride_when_start_and_sport_agree() {
    for order in BOTH {
        let at = format!("{order:?}");
        let (id, raw) = filename_copy("i500", "2026-03-14T09:00:20");
        let (_dir, engine, key) = library(order, &[("i500", raw)]);
        assert_eq!(id, "i500");

        assert_one_row(&engine, &key, "i500", &at);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_linked_filename_form_original_is_not_owed_to_the_upload() {
    for order in BOTH {
        let (_dir, engine, key) = library(
            order,
            &[("i500", filename_copy("i500", "2026-03-14T09:00:20").1)],
        );
        engine.set_setting("veloq-garmin-upload", "true").unwrap();
        engine
            .set_setting(
                "veloq-experimental",
                r#"{"features":{"garminUpdate":true}}"#,
            )
            .unwrap();
        engine
            .set_setting(
                crate::persistence::settings::settings_keys::SYNC_LAST_SUCCESS_AT,
                "2026-03-14T10:00:00Z",
            )
            .unwrap();
        assert_eq!(engine.intervals_id(&key).as_deref(), Some("i500"));
        assert!(
            engine.garmin_uploads_owed().unwrap().is_empty(),
            "{order:?}"
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_filename_form_copy_far_from_the_start_or_of_another_sport_is_not_the_ride() {
    let cases = [
        (
            "3 minutes later",
            filename_copy("i500", "2026-03-14T09:03:00").1,
        ),
        (
            "another sport",
            filename_copy("i500", "2026-03-14T09:00:20")
                .1
                .replace("Ride", "Run"),
        ),
    ];
    for order in BOTH {
        for (name, raw) in &cases {
            let at = format!("{order:?}, {name}");
            let (_dir, engine, key) = library(order, &[("i500", raw.clone())]);
            assert_eq!(engine.intervals_id(&key), None, "{at}");
            assert!(engine.get_activity_body("i500").is_some(), "{at}");
        }
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_filename_form_copies_in_the_tolerance_link_nothing_and_mark_the_original() {
    let page = [
        filename_copy("i500", "2026-03-14T09:00:20"),
        filename_copy("i501", "2026-03-14T09:00:40"),
    ];
    let page: Vec<(&str, String)> = page
        .iter()
        .map(|(id, raw)| (id.as_str(), raw.clone()))
        .collect();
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
        assert!(originals_to_offer(&engine.db).unwrap().is_empty(), "{at}");
    }
}

/// Scenario: a library holds both rows of one ride, as it was left before the
/// ride rule covered Garmin originals.
///
/// Expected behaviour: the repair pass merges the pair into one row that keeps
/// the original's track, and a second run changes nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_repair_pass_merges_a_pair_a_library_already_holds() {
    let (dir, mut engine) = engine();
    let key = store_original(&dir, &mut engine, GARMIN_ID);
    sync_page(
        &mut engine,
        &[(
            "i500",
            served("i500", json!("24686966099"), "2026-03-14T09:00:20", 30),
        )],
    );
    assert_eq!(engine.intervals_id(&key), None);
    engine
        .db
        .execute(
            "UPDATE activity_bodies
             SET raw = json_set(raw, '$.type', 'Ride', '$.source', 'GARMIN_CONNECT',
                                '$.external_id', ?1)
             WHERE activity_id = 'i500'",
            params![FILENAME_FORM],
        )
        .unwrap();

    assert_eq!(engine.link_unlinked_garmin_originals().unwrap(), 1);
    assert_one_row(&engine, &key, "i500", "after the repair");
    assert_eq!(engine.link_unlinked_garmin_originals().unwrap(), 0);
}

/// A file of the synthetic ride, stored under its key, with its Garmin
/// original kept under that row and held by it as an ingest joining the two
/// would leave them.
fn file_row_with_its_garmin_original(engine: &mut PersistentEngine, garmin_id: i64) -> String {
    use crate::net::garmin::ingest::{Kept, prepare_file, settle};
    use crate::persistence::origin::file_source_key;
    use crate::persistence::originals::keep_original;
    use crate::persistence::ride_sources::record;
    let fit = outdoor_ride().to_fit();
    let key = file_source_key(&fit);
    settle(
        engine,
        &key,
        Kept::Nowhere {
            source: crate::persistence::SourceKind::Files,
        },
        &fit,
        prepare_file(&key, &fit),
    )
    .expect("file stored");
    keep_original(
        &engine.db,
        &key,
        crate::persistence::SourceKind::Garmin,
        "fit",
        &fit,
        1,
    )
    .expect("original kept");
    record(
        &engine.db,
        &key,
        crate::persistence::SourceKind::Garmin,
        "",
        &garmin_id.to_string(),
        1,
    )
    .expect("holder noted");
    key
}

/// Scenario: the Garmin original of a ride is kept under a file's row, and no
/// intervals.icu activity holds it yet.
///
/// Expected behaviour: the row is the unlinked original of its Garmin id, so
/// the upload is offered it under that id as a Garmin row is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_original_held_by_a_file_row_is_unlinked_under_its_garmin_id() {
    let (_dir, mut engine) = engine();
    let row = file_row_with_its_garmin_original(&mut engine, GARMIN_ID);
    assert_eq!(
        crate::persistence::ride_sources::garmin_id_of(&engine.db, &row),
        Some(GARMIN_ID),
        "the file's row holds the Garmin id"
    );

    let unlinked = unlinked_originals(&engine.db).unwrap();
    let named: Vec<(&str, i64)> = unlinked
        .iter()
        .map(|u| (u.key.as_str(), u.garmin_id))
        .collect();
    assert_eq!(named, vec![(row.as_str(), GARMIN_ID)]);
    assert_eq!(originals_to_offer(&engine.db).unwrap(), vec![row]);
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
