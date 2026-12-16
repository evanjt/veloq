use super::*;
use crate::fit::synthetic::outdoor_ride;
use crate::net::garmin::ingest::ingest_into;
use crate::net::garmin::wire::ListedActivity;
use crate::net::types::ActivityRecord;
use crate::persistence::PersistentEngine;
use crate::persistence::activities::pooled;
use crate::persistence::origin::garmin_source_key;
use crate::persistence::record_backup::collect_record_payload;
use crate::persistence::seal::pack::manifest_name;
use crate::persistence::seal::pack_restore::{import_pack, read_pack_offer};
use crate::persistence::seal::pack_run::run_pack_backup;
use crate::persistence::seal::tests::{Counter, cheap_sealing};
use rusqlite::Connection;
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
        crate::net::sync::start_date_to_timestamp(record.start_date_local.as_deref()).unwrap();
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

/// The edit row of one activity, every column in the order `edit_row` reads.
fn edit_row(conn: &Connection, activity_id: &str) -> Vec<rusqlite::types::Value> {
    conn.query_row(
        "SELECT name, sport, description, rpe, edited_at,
                source_name, source_sport, source_description, source_rpe
         FROM activity_edits WHERE activity_id = ?1",
        [activity_id],
        |row| {
            (0..9)
                .map(|column| row.get::<_, rusqlite::types::Value>(column))
                .collect::<rusqlite::Result<Vec<_>>>()
        },
    )
    .unwrap()
}

/// Scenario: intervals.icu says a ride is named 'Lake loop' and is a Ride. The
/// athlete renames it 'Morning lap' and sets it to a Run. The library is backed
/// up as a record and sealed into a pack, and a fresh library restores the
/// record first and then the pack.
///
/// Expected behaviour: the restored edit row holds what the source last said in
/// every column, clearing the name shows the source's name, and the ride is
/// matched on the source's sport.
#[test]
fn a_full_restore_keeps_what_the_source_last_said_for_an_edited_ride() {
    let (_dir, mut source) = library();
    sync_page(&mut source, "i700", page_body("i700", "Lake loop"));
    source
        .set_activity_edit(
            "i700",
            &ActivityEdit {
                name: Some("Morning lap".into()),
                sport: Some("Run".into()),
                description: Some("legs".into()),
                rpe: Some(9),
            },
        )
        .unwrap();
    let source_row = edit_row(&source.db, "i700");

    let record = collect_record_payload(&source.db).unwrap();
    let record = serde_json::to_string(&record).unwrap();
    let sealed = TempDir::new().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_pack_backup(
        &source.db,
        sealed.path(),
        &sealing,
        &mut Counter(40),
        &|| None,
    )
    .unwrap();
    let manifest = std::fs::read(sealed.path().join(manifest_name(&sealing.key_id))).unwrap();
    let offer = read_pack_offer(&manifest, &sealing.dek).unwrap();
    let pack = std::fs::read(sealed.path().join(&offer.packs[0].name)).unwrap();

    let (_fresh_dir, mut fresh) = library();
    fresh.restore_record_json(&record).expect("record restored");
    assert_eq!(
        import_pack(&fresh.db, &pack, &sealing.dek).unwrap().stored,
        1
    );

    assert_eq!(edit_row(&fresh.db, "i700"), source_row);
    let identity_sport: Option<String> = fresh
        .db
        .query_row(
            "SELECT sport FROM ride_identity WHERE activity_id = 'i700'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(identity_sport.as_deref(), Some("Ride"));

    sync_page(&mut fresh, "i700", page_body("i700", "Lake loop"));
    let identity_after_sync: Option<String> = fresh
        .db
        .query_row(
            "SELECT sport FROM ride_identity WHERE activity_id = 'i700'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(identity_after_sync.as_deref(), Some("Ride"));

    fresh
        .set_activity_edit(
            "i700",
            &ActivityEdit {
                name: None,
                sport: Some("Run".into()),
                description: Some("legs".into()),
                rpe: Some(9),
            },
        )
        .expect("name cleared");
    let body: serde_json::Value =
        serde_json::from_str(&fresh.get_activity_body("i700").unwrap()).unwrap();
    assert_eq!(body["name"], "Lake loop");
}

/// Scenario: a record written before the source columns existed places an edit
/// that carries no source values, and the ride's body is already stored.
///
/// Expected behaviour: the row takes the source's values from the stored body.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_placed_edit_without_source_values_reads_them_from_the_stored_body() {
    let (_dir, mut engine) = library();
    sync_page(&mut engine, "i700", page_body("i700", "Morning Ride"));

    place(
        &engine.db,
        "i700",
        &renamed("Commute"),
        &ActivityEdit::default(),
        1,
    )
    .unwrap();

    let edits = of(&engine.db, "i700").unwrap();
    assert_eq!(edits.source.name.as_deref(), Some("Morning Ride"));
    assert_eq!(edits.source.sport.as_deref(), Some("Ride"));
    assert_eq!(edits.source.rpe, Some(4));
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
