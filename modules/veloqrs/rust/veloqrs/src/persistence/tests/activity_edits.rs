use super::*;
use crate::fit_synthetic::outdoor_ride;
use crate::net::garmin::ingest::ingest_into;
use crate::net::garmin::wire::ListedActivity;
use crate::net::types::ActivityRecord;
use crate::persistence::PersistentEngine;
use crate::persistence::activities::pooled;
use crate::persistence::origin::garmin_source_key;
use serde_json::json;
use tempfile::TempDir;

const GARMIN_ID: i64 = 31_415_926_535;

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

/// The watch's file of the ride, stored as the library's own row.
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
        "description": "from the head unit",
        "icu_rpe": 4,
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

fn feed(engine: &PersistentEngine) -> Vec<crate::FfiFeedCard> {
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

fn renamed(name: &str) -> ActivityEdit {
    ActivityEdit {
        name: Some(name.to_string()),
        ..ActivityEdit::default()
    }
}

/// Scenario: a watch-only ride is named by its sport. The athlete renames it,
/// and intervals.icu later sends its copy of the same ride with its own name.
///
/// Expected behaviour: the feed card, the detail record, the metrics row and
/// the copy in memory all keep the athlete's name, and the page's other
/// figures still land.
#[test]
fn a_renamed_ride_keeps_its_name_when_a_synced_page_claims_it() {
    let (_dir, mut engine) = library();
    let key = import_ride(&mut engine);
    engine
        .set_activity_edit(&key, &renamed("Lake loop after work"))
        .expect("renamed");

    sync_page(&mut engine, "i700", page_body("i700", "Morning Ride"));

    let cards = feed(&engine);
    assert_eq!(cards.len(), 1, "one ride, claimed by the page");
    assert_eq!(cards[0].name, "Lake loop after work");
    let record = pooled::activity_record(&engine.db, &key)
        .unwrap()
        .expect("record");
    assert_eq!(record.name.as_deref(), Some("Lake loop after work"));
    assert_eq!(
        record.description.as_deref(),
        Some("from the head unit"),
        "the page's own fields land"
    );
    assert_eq!(
        pooled::metrics_of(&engine.db, &key).expect("metrics").name,
        "Lake loop after work"
    );
    assert_eq!(engine.activity_metrics[&key].name, "Lake loop after work");
}

/// Scenario: intervals.icu's copy arrives first and the athlete renames it.
/// The watch's file of the same ride arrives later, and the library settles
/// the two into one row.
///
/// Expected behaviour: the one row left carries the athlete's name.
#[test]
fn a_rename_follows_the_ride_when_its_copy_is_settled_into_the_watch_file() {
    let (_dir, mut engine) = library();
    sync_page(&mut engine, "i700", page_body("i700", "Morning Ride"));
    engine
        .set_activity_edit("i700", &renamed("Lake loop after work"))
        .expect("renamed");

    import_ride(&mut engine);

    let cards = feed(&engine);
    assert_eq!(cards.len(), 1, "one ride after the settle");
    assert_eq!(cards[0].name, "Lake loop after work");
    assert_eq!(
        pooled::metrics_of(&engine.db, &cards[0].id)
            .expect("metrics")
            .name,
        "Lake loop after work"
    );
}

/// Scenario: two rows hold one ride, the athlete edited the one that goes,
/// and the library settles them into the other.
///
/// Expected behaviour: the edit moves onto the row that stays, its body and
/// metrics show it, and clearing it there gives back that row's own source
/// values; an edit the staying row already holds wins.
#[test]
fn a_settle_moves_the_edit_onto_the_row_that_stays() {
    let (_dir, mut engine) = library();
    engine
        .upsert_activity_bodies_with_metrics(&[
            (
                "going".into(),
                1_700_000_000,
                r#"{"id":"going","name":"Copy","type":"Ride"}"#.into(),
            ),
            (
                "staying".into(),
                1_700_000_000,
                r#"{"id":"staying","name":"Original","type":"Ride"}"#.into(),
            ),
            (
                "other".into(),
                1_700_000_100,
                r#"{"id":"other","name":"Other","type":"Ride"}"#.into(),
            ),
        ])
        .unwrap();
    engine.set_activity_edit("going", &renamed("Mine")).unwrap();

    rehome(&engine.db, "going", "staying").unwrap();

    let staying = of(&engine.db, "staying").unwrap();
    assert_eq!(staying.edited.name.as_deref(), Some("Mine"));
    assert_eq!(staying.source.name.as_deref(), Some("Original"));
    assert_eq!(
        pooled::metrics_of(&engine.db, "staying").unwrap().name,
        "Mine"
    );
    assert_eq!(
        of(&engine.db, "going").unwrap().edited,
        ActivityEdit::default()
    );
    engine
        .set_activity_edit("staying", &ActivityEdit::default())
        .unwrap();
    assert_eq!(
        pooled::metrics_of(&engine.db, "staying").unwrap().name,
        "Original"
    );

    engine
        .set_activity_edit("going", &renamed("Theirs"))
        .unwrap();
    engine.set_activity_edit("other", &renamed("Kept")).unwrap();
    rehome(&engine.db, "going", "other").unwrap();
    assert_eq!(
        of(&engine.db, "other").unwrap().edited.name.as_deref(),
        Some("Kept")
    );
}

/// Scenario: the athlete set a sport, a description and an effort, a later
/// page changed the ride's name upstream, and the athlete then cleared the
/// name.
///
/// Expected behaviour: each edited field survives the page, and the cleared
/// name reads as the page's latest one at once, with no fetch.
#[test]
fn a_cleared_field_reads_as_the_sources_latest_value() {
    let (_dir, mut engine) = library();
    let key = import_ride(&mut engine);
    sync_page(&mut engine, "i700", page_body("i700", "Morning Ride"));
    let edit = ActivityEdit {
        name: Some("Commute".into()),
        sport: Some("GravelRide".into()),
        description: Some(String::new()),
        rpe: Some(8),
    };
    engine.set_activity_edit(&key, &edit).expect("edited");

    sync_page(&mut engine, "i700", page_body("i700", "Lunch Ride"));
    let record = pooled::activity_record(&engine.db, &key).unwrap().unwrap();
    assert_eq!(record.name.as_deref(), Some("Commute"));
    assert_eq!(record.sport_type.as_deref(), Some("GravelRide"));
    assert_eq!(record.description.as_deref(), Some(""));
    assert_eq!(feed(&engine)[0].effort, Some(8.0));
    assert_eq!(
        pooled::metrics_of(&engine.db, &key).unwrap().sport_type,
        "GravelRide"
    );

    engine
        .set_activity_edit(
            &key,
            &ActivityEdit {
                name: None,
                ..edit.clone()
            },
        )
        .expect("name cleared");

    assert_eq!(feed(&engine)[0].name, "Lunch Ride");
    assert_eq!(
        pooled::metrics_of(&engine.db, &key).unwrap().name,
        "Lunch Ride"
    );
    let edits = of(&engine.db, &key).unwrap();
    assert_eq!(edits.edited.name, None);
    assert_eq!(edits.source.name.as_deref(), Some("Lunch Ride"));
    assert_eq!(edits.source.sport.as_deref(), Some("Ride"));
    assert_eq!(edits.source.rpe, Some(4));
}

/// Scenario: the athlete clears every field they set.
///
/// Expected behaviour: the body, the metrics row and the sport the ride is
/// matched on are the source's again, and no edit row is left.
#[test]
fn clearing_every_field_puts_the_source_back_and_leaves_no_row() {
    let (_dir, mut engine) = library();
    let key = import_ride(&mut engine);
    sync_page(&mut engine, "i700", page_body("i700", "Morning Ride"));
    let before = engine.get_activity_body(&key).unwrap();
    engine
        .set_activity_edit(
            &key,
            &ActivityEdit {
                name: Some("Commute".into()),
                sport: Some("Run".into()),
                description: Some("legs".into()),
                rpe: Some(9),
            },
        )
        .unwrap();
    let identity_sport: Option<String> = engine
        .db
        .query_row(
            "SELECT sport FROM ride_identity WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        identity_sport.as_deref(),
        Some("Ride"),
        "matched on the source's sport"
    );

    engine
        .set_activity_edit(&key, &ActivityEdit::default())
        .unwrap();

    let after: serde_json::Value =
        serde_json::from_str(&engine.get_activity_body(&key).unwrap()).unwrap();
    let before: serde_json::Value = serde_json::from_str(&before).unwrap();
    for field in ["name", "type", "description", "icu_rpe"] {
        assert_eq!(after[field], before[field], "{field}");
    }
    let metrics = pooled::metrics_of(&engine.db, &key).unwrap();
    assert_eq!(
        (metrics.name.as_str(), metrics.sport_type.as_str()),
        ("Morning Ride", "Ride")
    );
    let rows: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM activity_edits", [], |r| r.get(0))
        .unwrap();
    assert_eq!(rows, 0);
}

/// Scenario: a record backup is taken of a library with an edited ride and
/// restored into a fresh one, which then syncs the ride from intervals.icu.
///
/// Expected behaviour: the restored library shows the athlete's name.
#[test]
fn a_record_backup_carries_the_edit_to_a_fresh_library() {
    let (_dir, mut engine) = library();
    sync_page(&mut engine, "i700", page_body("i700", "Morning Ride"));
    engine
        .set_activity_edit("i700", &renamed("Col du Lac"))
        .unwrap();
    let payload = crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    let json = serde_json::to_string(&payload).unwrap();

    let (_fresh_dir, mut fresh) = library();
    fresh.restore_record_json(&json).expect("restored");
    sync_page(&mut fresh, "i700", page_body("i700", "Morning Ride"));

    assert_eq!(feed(&fresh)[0].name, "Col du Lac");
}

/// An edit is refused outside what a field holds.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_edit_out_of_range_is_refused() {
    assert!(
        checked(&ActivityEdit {
            rpe: Some(11),
            ..Default::default()
        })
        .is_err()
    );
    assert!(
        checked(&ActivityEdit {
            rpe: Some(0),
            ..Default::default()
        })
        .is_err()
    );
    assert!(
        checked(&ActivityEdit {
            sport: Some("Ride; DROP".into()),
            ..Default::default()
        })
        .is_err()
    );
    assert!(
        checked(&ActivityEdit {
            name: Some("x".repeat(MAX_NAME_CHARS + 1)),
            ..Default::default()
        })
        .is_err()
    );
    assert_eq!(
        checked(&renamed("  ")).unwrap(),
        ActivityEdit::default(),
        "a blank name is the source's"
    );
}
