use super::*;
use crate::fit_synthetic::outdoor_ride;
use crate::net::garmin::ingest::ingest_into;
use crate::net::garmin::wire::ListedActivity;
use crate::net::types::ActivityRecord;
use crate::persistence::PersistentEngine;
use crate::persistence::activities::pooled;
use crate::persistence::origin::garmin_source_key;
use crate::persistence::record_backup::RecordRow;
use crate::persistence::screens::pooled::activity_detail_data;
use serde_json::json;
use tempfile::TempDir;

const GARMIN_ID: i64 = 27_182_818_284;

fn library() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

fn listed() -> ListedActivity {
    serde_json::from_value(json!({
        "activityId": GARMIN_ID,
        "activityName": "Cycling",
        "startTimeLocal": "2026-03-14 09:00:00",
        "startTimeGMT": "2026-03-14 07:00:00",
        "activityType": {"typeKey": "cycling"},
        "duration": 99.0,
        "elapsedDuration": 99.0,
        "distance": 1.0
    }))
    .unwrap()
}

/// The watch's file of a ride, stored as the library's own row with no
/// source copy.
fn import_ride(engine: &mut PersistentEngine) -> String {
    ingest_into(engine, true, &listed(), &outdoor_ride().to_fit()).expect("stored");
    garmin_source_key(GARMIN_ID)
}

fn page_body(id: &str, name: &str) -> String {
    json!({
        "id": id,
        "start_date_local": "2026-03-14T09:00:00",
        "type": "Ride",
        "name": name,
        "moving_time": 28,
        "elapsed_time": 30,
        "distance": 171.5,
        "external_id": GARMIN_ID.to_string(),
        "source": "GARMIN_CONNECT",
    })
    .to_string()
}

fn sync_page(engine: &mut PersistentEngine, id: &str, raw: String) {
    let record: ActivityRecord = serde_json::from_str(&raw).unwrap();
    let date =
        crate::objects::sync::start_date_to_timestamp(record.start_date_local.as_deref()).unwrap();
    let metrics = crate::net::intervals::metrics_from_body(&raw, date, id).unwrap();
    engine
        .store_synced_activity_bodies(
            "athlete",
            &[(id.to_string(), date, raw)],
            &[id.to_string()],
            vec![metrics],
        )
        .expect("page stores");
}

/// Store `count` plain rides under `walk-0`, `walk-1`, and so on.
fn store_rides(engine: &mut PersistentEngine, count: usize) -> Vec<String> {
    let rows: Vec<(String, i64, String)> = (0..count)
        .map(|n| {
            let id = format!("walk-{n}");
            let raw = json!({"id": id, "name": format!("Walk {n}"), "type": "Walk"}).to_string();
            (id, 1_700_000_000 + n as i64 * 3_600, raw)
        })
        .collect();
    engine.upsert_activity_bodies_with_metrics(&rows).unwrap();
    rows.into_iter().map(|(id, _, _)| id).collect()
}

fn cards(engine: &PersistentEngine) -> Vec<crate::FfiFeedCard> {
    let query = crate::FfiActivityBodiesQuery {
        filters: Default::default(),
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: Vec::new(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
    };
    pooled::feed_card_page_with_key(&engine.db, &query, false)
        .expect("feed")
        .cards
}

fn card_labels(engine: &PersistentEngine, id: &str) -> Vec<String> {
    cards(engine)
        .into_iter()
        .find(|card| card.id == id)
        .unwrap_or_else(|| panic!("no card for {id}"))
        .labels
}

fn detail_labels(engine: &PersistentEngine, id: &str) -> Vec<String> {
    activity_detail_data(&engine.db, id, 2).labels
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| (*item).to_owned()).collect()
}

fn row_count(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT COUNT(*) FROM activity_labels", [], |r| r.get(0))
        .unwrap()
}

/// Scenario: the athlete labels 38 activities in one change, one of them a
/// watch file no source holds, then names an activity the library does not
/// hold in a second change.
///
/// Expected behaviour: every card and every detail read answers the label, the
/// library's list counts 38, the change answers the 38 ids it labelled, and the
/// second change is refused whole.
#[test]
fn a_label_set_on_many_activities_is_read_back_on_each() {
    let (_dir, mut engine) = library();
    let mut ids = store_rides(&mut engine, 37);
    ids.push(import_ride(&mut engine));

    let changes = engine
        .set_activity_labels(&ids, &strings(&["gravel"]), &[])
        .expect("labelled");

    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].label, "gravel");
    assert!(changes[0].added);
    let mut changed = changes[0].activity_ids.clone();
    changed.sort();
    let mut expected = ids.clone();
    expected.sort();
    assert_eq!(changed, expected);
    for id in &ids {
        assert_eq!(card_labels(&engine, id), strings(&["gravel"]), "{id}");
        assert_eq!(detail_labels(&engine, id), strings(&["gravel"]), "{id}");
    }
    assert_eq!(
        library_labels(&engine.db).unwrap(),
        vec![LibraryLabel {
            label: "gravel".into(),
            activity_count: 38
        }]
    );

    let mut with_unknown = vec![ids[0].clone(), "nowhere".to_owned()];
    with_unknown.push(ids[1].clone());
    assert!(
        engine
            .set_activity_labels(&with_unknown, &strings(&["commute"]), &strings(&["gravel"]))
            .is_err()
    );
    assert_eq!(detail_labels(&engine, &ids[0]), strings(&["gravel"]));
    assert_eq!(row_count(&engine), 38);
}

/// Scenario: a labelled ride's body is written again by a later page, then
/// the ride is removed and a sync stores it again.
///
/// Expected behaviour: the label is read after each.
#[test]
fn a_label_outlives_a_rewritten_body_and_a_removal() {
    let (_dir, mut engine) = library();
    sync_page(&mut engine, "i800", page_body("i800", "Morning Ride"));
    engine
        .set_activity_labels(&strings(&["i800"]), &strings(&["Gravel"]), &[])
        .unwrap();

    sync_page(&mut engine, "i800", page_body("i800", "Lunch Ride"));
    assert_eq!(card_labels(&engine, "i800"), strings(&["Gravel"]));

    engine.remove_activity("i800").unwrap();
    assert!(cards(&engine).is_empty(), "the ride is gone");
    sync_page(&mut engine, "i800", page_body("i800", "Lunch Ride"));

    assert_eq!(card_labels(&engine, "i800"), strings(&["Gravel"]));
    assert_eq!(detail_labels(&engine, "i800"), strings(&["Gravel"]));
}

/// Scenario: two rows hold one ride, each labelled differently, and one is
/// settled into the other; separately, a labelled page copy is settled into
/// the watch file that arrives after it.
///
/// Expected behaviour: the staying row carries both rows' labels in the order
/// they were added, a label both held is kept once, and the settled watch file carries the page copy's
/// label.
#[test]
fn a_settle_unions_the_labels_onto_the_row_that_stays() {
    let (_dir, mut engine) = library();
    let ids = store_rides(&mut engine, 2);
    engine
        .set_activity_labels(&ids[..1], &strings(&["gravel", "race"]), &[])
        .unwrap();
    engine
        .set_activity_labels(&ids[1..], &strings(&["commute", "Race"]), &[])
        .unwrap();

    rehome(&engine.db, &ids[0], &ids[1]).unwrap();

    assert_eq!(
        of(&engine.db, &ids[1]).unwrap(),
        strings(&["gravel", "commute", "race"])
    );
    assert!(of(&engine.db, &ids[0]).unwrap().is_empty());

    let (_other_dir, mut other) = library();
    sync_page(&mut other, "i800", page_body("i800", "Morning Ride"));
    other
        .set_activity_labels(&strings(&["i800"]), &strings(&["gravel"]), &[])
        .unwrap();
    import_ride(&mut other);
    let settled = cards(&other);
    assert_eq!(settled.len(), 1, "one ride after the settle");
    assert_eq!(settled[0].labels, strings(&["gravel"]));
}

/// Scenario: a record backup is taken of a library with labelled rides and
/// restored into a fresh one, with one carried row holding a label no build
/// could have written.
///
/// Expected behaviour: every label lands, in its spelling and order, and the
/// unreadable row is dropped without holding the rest.
#[test]
fn a_record_backup_carries_every_label() {
    let (_dir, mut engine) = library();
    sync_page(&mut engine, "i800", page_body("i800", "Morning Ride"));
    let ids = store_rides(&mut engine, 3);
    engine
        .set_activity_labels(&strings(&["i800"]), &strings(&["Gravel", "Club"]), &[])
        .unwrap();
    engine
        .set_activity_labels(&ids, &strings(&["Winter"]), &[])
        .unwrap();
    let mut payload =
        crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    let carried = payload
        .entries
        .iter()
        .filter(|row| row.table == "activity_labels")
        .count();
    assert_eq!(carried, 5);
    let mut broken = serde_json::Map::new();
    broken.insert("activity_id".into(), json!(ids[0]));
    broken.insert("label".into(), json!("x".repeat(MAX_LABEL_CHARS + 1)));
    broken.insert("label_key".into(), json!("x"));
    broken.insert("added_at".into(), json!(0));
    payload.entries.push(RecordRow {
        table: "activity_labels".into(),
        values: broken,
        ground: None,
    });
    let json = serde_json::to_string(&payload).unwrap();

    let (_fresh_dir, mut fresh) = library();
    fresh.restore_record_json(&json).expect("restored");
    sync_page(&mut fresh, "i800", page_body("i800", "Morning Ride"));
    store_rides(&mut fresh, 3);

    assert_eq!(card_labels(&fresh, "i800"), strings(&["Gravel", "Club"]));
    for id in &ids {
        assert_eq!(card_labels(&fresh, id), strings(&["Winter"]), "{id}");
    }
    assert_eq!(row_count(&fresh), 5);
}

/// Scenario: the athlete types a label that differs from one the library
/// holds only by case and spacing.
///
/// Expected behaviour: it is the same label, in the spelling held first.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_label_typed_again_takes_the_spelling_held() {
    let (_dir, mut engine) = library();
    let ids = store_rides(&mut engine, 2);
    engine
        .set_activity_labels(&ids[..1], &strings(&["Gravel"]), &[])
        .unwrap();
    let changes = engine
        .set_activity_labels(&ids, &strings(&[" gravel "]), &[])
        .unwrap();

    assert_eq!(changes[0].label, "Gravel");
    assert_eq!(changes[0].activity_ids, vec![ids[1].clone()]);
    assert_eq!(of(&engine.db, &ids[1]).unwrap(), strings(&["Gravel"]));
    assert_eq!(row_count(&engine), 2);
    assert_eq!(
        checked("  Long\t\tgravel   day ").unwrap(),
        Checked {
            text: "Long gravel day".into(),
            key: "long gravel day".into()
        }
    );
}

/// A label out of its bounds is refused, and so is a change that would put a
/// 21st label on an activity, which then changes no activity at all.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_label_out_of_bounds_is_refused() {
    assert!(checked(&"x".repeat(MAX_LABEL_CHARS + 1)).is_err());
    assert!(checked(&"x".repeat(MAX_LABEL_CHARS)).is_ok());
    assert!(checked("").is_err());
    assert!(checked("   ").is_err());
    assert!(checked("bell\u{7}").is_err());

    let (_dir, mut engine) = library();
    let ids = store_rides(&mut engine, 2);
    let twenty: Vec<String> = (0..MAX_LABELS_PER_ACTIVITY)
        .map(|n| format!("label {n}"))
        .collect();
    engine.set_activity_labels(&ids[..1], &twenty, &[]).unwrap();

    assert!(
        engine
            .set_activity_labels(&ids, &strings(&["one more"]), &[])
            .is_err()
    );
    assert!(of(&engine.db, &ids[1]).unwrap().is_empty());
    assert!(
        engine
            .set_activity_labels(&ids, &strings(&["label 0"]), &[])
            .is_ok(),
        "a label the activity already carries is no new one"
    );
    assert!(
        engine
            .set_activity_labels(&ids, &strings(&["both"]), &strings(&["Both"]))
            .is_err(),
        "one label added and removed in one change"
    );
}

/// Scenario: the athlete renames a label onto one some of its activities
/// already carry, and later removes a label.
///
/// Expected behaviour: the rename leaves one row per activity in the existing
/// spelling and answers the ids it changed; the removal answers exactly the
/// ids that carried the label; a change that removes answers what it cleared.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rename_merges_and_a_removal_answers_what_it_cleared() {
    let (_dir, mut engine) = library();
    let ids = store_rides(&mut engine, 4);
    engine
        .set_activity_labels(&ids[..2], &strings(&["Gravl"]), &[])
        .unwrap();
    engine
        .set_activity_labels(&ids[1..3], &strings(&["Gravel"]), &[])
        .unwrap();

    let mut renamed = engine.rename_label("gravl", "gravel").unwrap();
    renamed.sort();
    assert_eq!(renamed, ids[..2].to_vec());
    assert_eq!(row_count(&engine), 3);
    for id in &ids[..3] {
        assert_eq!(of(&engine.db, id).unwrap(), strings(&["Gravel"]), "{id}");
    }
    assert_eq!(
        library_labels(&engine.db).unwrap(),
        vec![LibraryLabel {
            label: "Gravel".into(),
            activity_count: 3
        }]
    );

    let respelt = engine.rename_label("gravel", "GRAVEL").unwrap();
    assert_eq!(respelt.len(), 3);
    assert_eq!(of(&engine.db, &ids[0]).unwrap(), strings(&["GRAVEL"]));

    let mut cleared = engine.remove_label("Gravel").unwrap();
    cleared.sort();
    assert_eq!(cleared, ids[..3].to_vec());
    assert_eq!(row_count(&engine), 0);
    assert!(engine.remove_label("gravel").unwrap().is_empty());

    engine
        .set_activity_labels(&ids[..2], &strings(&["hills"]), &[])
        .unwrap();
    let changes = engine
        .set_activity_labels(&ids, &[], &strings(&["Hills"]))
        .unwrap();
    assert_eq!(changes[0].label, "hills");
    assert!(!changes[0].added);
    let mut removed = changes[0].activity_ids.clone();
    removed.sort();
    assert_eq!(removed, ids[..2].to_vec());
}
