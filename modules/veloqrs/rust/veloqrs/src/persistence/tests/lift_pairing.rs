//! Scenario: a lift is recorded on the phone and on a watch, and the two are
//! paired or parted by hand.
//!
//! Expected behaviour: pairing gives one activity holding the phone's session
//! and sets; parting gives both back as they were, each with its own sets, and
//! a later sync of the same files does not pair them again.

use super::{PairingRefusal, lift_pairing_of, parted};
use crate::net::garmin::ingest::{Kept, prepare_file, store};
use crate::objects::activities::tests::strength_join::{
    START, finish_as, finish_on_phone, join, sets_under, store_watch_at, watch_fit_at,
};
use crate::persistence::ride_uploads::UploadTransition;
use crate::persistence::{PersistentEngine, SourceKind};
use rusqlite::params;

const PHONE: &str = "local-recording-r1";
const WATCH: &str = "src-garmin-9001";

fn library(dir: &std::path::Path) -> PersistentEngine {
    PersistentEngine::new(dir.join("library.db").to_str().unwrap()).unwrap()
}

/// Finish a lift on the phone at `start` and store its own row, as the save
/// does when no other row holds the workout.
fn phone_lift(engine: &mut PersistentEngine, dir: &std::path::Path, start: i64) {
    let fit = finish_on_phone(engine, dir, start);
    let prepared = prepare_file(PHONE, &fit).unwrap();
    store(
        engine,
        &prepared,
        &fit,
        Kept::Table {
            source: SourceKind::Phone,
        },
    )
    .unwrap();
}

fn rows(engine: &PersistentEngine) -> Vec<String> {
    engine
        .db
        .prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn session_key(engine: &PersistentEngine) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT activity_key FROM strength_sessions WHERE kind = 'finished'",
            [],
            |row| row.get(0),
        )
        .unwrap()
}

fn recording_key(engine: &PersistentEngine) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT engine_activity_id FROM recordings WHERE id = 'r1'",
            [],
            |row| row.get(0),
        )
        .unwrap()
}

#[test]
fn a_lift_paired_by_hand_is_one_activity_and_parts_back_into_two() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START, 60);
    phone_lift(&mut engine, dir.path(), START + 3_600);
    assert_eq!(
        rows(&engine),
        vec![PHONE, WATCH],
        "an hour apart is not paired by itself"
    );

    let offered = lift_pairing_of(&engine.db, PHONE)
        .unwrap()
        .expect("a phone lift");
    assert!(!offered.paired);
    let partners: Vec<&str> = offered
        .partners
        .iter()
        .map(|p| p.activity_id.as_str())
        .collect();
    assert_eq!(partners, vec![WATCH]);

    assert_eq!(engine.pair_lift(PHONE, WATCH).unwrap(), WATCH);
    assert_eq!(rows(&engine), vec![WATCH]);
    assert_eq!(session_key(&engine).as_deref(), Some(WATCH));
    assert_eq!(sets_under(&engine, WATCH), 4, "the athlete's own sets");
    assert_eq!(recording_key(&engine).as_deref(), Some(WATCH));
    let paired = lift_pairing_of(&engine.db, WATCH)
        .unwrap()
        .expect("a phone lift");
    assert!(paired.paired && paired.can_part);

    assert_eq!(engine.part_lift(WATCH).unwrap(), PHONE);
    assert_eq!(rows(&engine), vec![PHONE, WATCH]);
    assert_eq!(session_key(&engine).as_deref(), Some(PHONE));
    assert_eq!(sets_under(&engine, PHONE), 4);
    assert_eq!(
        sets_under(&engine, WATCH),
        3,
        "the watch's own sets are back"
    );
    assert_eq!(recording_key(&engine).as_deref(), Some(PHONE));
    assert!(parted(&engine.db, "r1").unwrap());

    store_watch_at(&mut engine, 9001, START, 60);
    assert_eq!(
        rows(&engine),
        vec![PHONE, WATCH],
        "a sync again keeps them apart"
    );

    engine.pair_lift(PHONE, WATCH).unwrap();
    assert!(
        !parted(&engine.db, "r1").unwrap(),
        "a pairing by hand clears the parting"
    );
}

#[test]
fn a_watch_file_that_joined_the_phone_lift_parts_under_its_own_key() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    store_watch_at(&mut engine, 9001, START, 600);
    assert_eq!(
        rows(&engine),
        vec![PHONE],
        "the watch's file joined the phone's lift"
    );
    assert_eq!(sets_under(&engine, PHONE), 4);

    assert_eq!(engine.part_lift(PHONE).unwrap(), WATCH);
    assert_eq!(rows(&engine), vec![PHONE, WATCH]);
    assert_eq!(sets_under(&engine, PHONE), 4);
    assert_eq!(sets_under(&engine, WATCH), 3);
    assert_eq!(session_key(&engine).as_deref(), Some(PHONE));

    store_watch_at(&mut engine, 9001, START, 600);
    store_watch_at(&mut engine, 9002, START + 60, 600);
    assert_eq!(
        rows(&engine),
        vec![PHONE, WATCH, "src-garmin-9002"],
        "a parted lift is paired with nothing by itself again"
    );
}

/// What a row holds of the watch's heart rate: the series, the body's average
/// and its calories.
fn watch_figures(engine: &PersistentEngine, key: &str) -> (bool, Option<f64>, Option<f64>) {
    let series: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM activity_streams WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap();
    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap();
    let body: serde_json::Value = serde_json::from_str(&raw).unwrap();
    (
        series > 0,
        body["average_heartrate"].as_f64(),
        body["calories"].as_f64(),
    )
}

/// Scenario: a watch's file with a heart rate joins the phone's lift by itself,
/// and the athlete parts them.
///
/// Expected behaviour: the phone's lift is back as it was, with no heart rate
/// series or average from the watch, and the watch's activity holds them, so no
/// reading is counted twice.
#[test]
fn parting_a_joined_watch_file_takes_its_heart_rate_off_the_phone_lift() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    let before = watch_figures(&engine, PHONE);
    store_watch_with_heart_rate(&mut engine, 9001, START, 600);
    assert_eq!(rows(&engine), vec![PHONE]);
    let joined = watch_figures(&engine, PHONE);
    assert!(joined.1.is_some(), "the join gave the lift a heart rate");

    engine.part_lift(PHONE).unwrap();

    let phone = watch_figures(&engine, PHONE);
    assert_eq!(phone, before, "the phone's lift holds none of the watch's");
    let watch = watch_figures(&engine, WATCH);
    assert!(watch.0, "the watch's activity holds the series");
    assert!(watch.1.is_some(), "the watch's activity holds the average");
}

#[test]
fn a_lift_that_is_not_a_pair_is_not_parted() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START);

    assert_eq!(engine.part_lift(PHONE), Err(PairingRefusal::NotPaired));
    assert_eq!(engine.part_lift(WATCH), Err(PairingRefusal::NotPaired));
    assert_eq!(
        engine.pair_lift(PHONE, WATCH),
        Err(PairingRefusal::NotPartner),
        "a row the library does not hold"
    );
}

#[test]
fn a_recording_of_another_day_is_not_offered() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START - 2 * 86_400, 60);
    phone_lift(&mut engine, dir.path(), START);

    let offered = lift_pairing_of(&engine.db, PHONE)
        .unwrap()
        .expect("a phone lift");
    assert!(offered.partners.is_empty());
    assert_eq!(
        engine.pair_lift(PHONE, WATCH),
        Err(PairingRefusal::NotPartner)
    );
    assert_eq!(
        lift_pairing_of(&engine.db, WATCH).unwrap(),
        None,
        "not a phone lift"
    );
}

fn sport_of(engine: &PersistentEngine, key: &str) -> String {
    engine
        .db
        .query_row(
            "SELECT sport_type FROM activity_metrics WHERE activity_id = ?1",
            [key],
            |row| row.get(0),
        )
        .unwrap()
}

/// Store a watch lift the way a watch files a cardio workout: its row carries
/// `sport`, whatever its file holds.
fn store_watch_filed_as(
    engine: &mut PersistentEngine,
    id: i64,
    start: i64,
    spacing: u32,
    sport: &str,
) {
    let key = store_watch_at(engine, id, start, spacing);
    for sql in [
        "UPDATE ride_identity SET sport = ?2 WHERE activity_id = ?1",
        "UPDATE activity_metrics SET sport_type = ?2 WHERE activity_id = ?1",
        "UPDATE activity_bodies SET raw = json_set(raw, '$.type', ?2) WHERE activity_id = ?1",
    ] {
        engine.db.execute(sql, params![key, sport]).unwrap();
    }
}

fn body_sport(engine: &PersistentEngine, key: &str) -> String {
    engine
        .db
        .query_row(
            "SELECT json_extract(raw, '$.type') FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |row| row.get(0),
        )
        .unwrap()
}

#[test]
fn a_workout_row_joined_by_hand_reads_as_weight_training_and_parts_back() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_filed_as(&mut engine, 9001, START, 60, "Workout");
    assert_eq!(sport_of(&engine, WATCH), "Workout");
    phone_lift(&mut engine, dir.path(), START + 3_600);

    engine.pair_lift(PHONE, WATCH).unwrap();
    assert_eq!(sport_of(&engine, WATCH), "WeightTraining");
    assert_eq!(body_sport(&engine, WATCH), "WeightTraining");
    assert!(
        engine.get_strength_activity_count().unwrap() == 1
            && engine
                .get_exercise_sets_in_range(0, i64::MAX)
                .unwrap()
                .len()
                == 4,
        "the strength reads count the sets"
    );
    let paired = lift_pairing_of(&engine.db, WATCH).unwrap().expect("a pair");
    assert!(paired.paired && paired.can_part);

    store_watch_filed_as(&mut engine, 9001, START, 60, "Workout");
    assert_eq!(
        sport_of(&engine, WATCH),
        "WeightTraining",
        "a sync of the source keeps the join's sport"
    );

    engine.part_lift(WATCH).unwrap();
    assert_eq!(sport_of(&engine, WATCH), "Workout");
    assert_eq!(body_sport(&engine, WATCH), "Workout");
    assert_eq!(sport_of(&engine, PHONE), "WeightTraining");
}

#[test]
fn a_workout_row_the_door_joins_reads_as_weight_training() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_filed_as(&mut engine, 9001, START, 600, "Workout");
    let fit = finish_on_phone(&engine, dir.path(), START + 180);
    assert_eq!(join(&mut engine, &fit).as_deref(), Some(WATCH));
    assert_eq!(sport_of(&engine, WATCH), "WeightTraining");
    let pairing = lift_pairing_of(&engine.db, WATCH).unwrap().expect("a pair");
    assert!(pairing.paired && pairing.can_part);
}

#[test]
fn an_athlete_set_sport_is_not_changed_by_a_join_or_a_parting() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_filed_as(&mut engine, 9001, START, 60, "Workout");
    phone_lift(&mut engine, dir.path(), START + 3_600);
    let edit = crate::persistence::activity::edits::ActivityEdit {
        sport: Some("Yoga".into()),
        ..Default::default()
    };
    engine.set_activity_edit(WATCH, &edit).unwrap();

    engine.pair_lift(PHONE, WATCH).unwrap();
    assert_eq!(sport_of(&engine, WATCH), "Yoga");
    engine.part_lift(WATCH).unwrap();
    assert_eq!(sport_of(&engine, WATCH), "Yoga");
}

#[test]
fn a_run_is_not_offered_to_a_phone_lift() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_filed_as(&mut engine, 9001, START - 3_600, 60, "Run");
    store_watch_filed_as(&mut engine, 9002, START - 1_800, 60, "Workout");
    phone_lift(&mut engine, dir.path(), START + 3_600);

    let offered = lift_pairing_of(&engine.db, PHONE)
        .unwrap()
        .expect("a phone lift");
    let partners: Vec<&str> = offered
        .partners
        .iter()
        .map(|p| p.activity_id.as_str())
        .collect();
    assert_eq!(partners, vec!["src-garmin-9002"]);
    assert_eq!(
        engine.pair_lift(PHONE, WATCH),
        Err(PairingRefusal::NotPartner)
    );
}

/// What intervals.icu calls the phone's own upload of `PHONE`.
const OWN_UPLOAD: &str = "i500";

/// The phone's lift `PHONE`, started at `start`, uploads at once and lands as
/// `OWN_UPLOAD`, the sync brings that copy back, the upload is confirmed and
/// the recording is deleted, as the upload sweep does.
fn upload_lands_and_recording_goes(engine: &mut PersistentEngine, start: i64) {
    for transition in [
        UploadTransition::Requeue,
        UploadTransition::Begin,
        UploadTransition::Uploaded {
            install: 0.0,
            upstream_ref: Some(OWN_UPLOAD.to_string()),
        },
    ] {
        engine.transition_recording("r1", &transition, 1).unwrap();
    }
    sync_copy(engine, OWN_UPLOAD, start, 600, None);
    assert!(engine.confirm_recording_upload("r1", 2).unwrap());
    engine
        .delete_recording("r1")
        .unwrap()
        .expect("the recording");
}

/// Store intervals.icu's copy `id` of a lift started at `start` and lasting
/// `elapsed` seconds through the sync, naming the Garmin id `garmin` if any.
fn sync_copy(
    engine: &mut PersistentEngine,
    id: &str,
    start: i64,
    elapsed: i64,
    garmin: Option<i64>,
) {
    sync_copy_filed_as(engine, id, start, elapsed, garmin, "WeightTraining");
}

/// As `sync_copy`, with intervals.icu serving the copy as `sport`.
fn sync_copy_filed_as(
    engine: &mut PersistentEngine,
    id: &str,
    start: i64,
    elapsed: i64,
    garmin: Option<i64>,
    sport: &str,
) {
    sync_copy_with(engine, id, start, elapsed, garmin, sport, &[]);
}

/// As `sync_copy_filed_as`, with the copy also carrying `extra` figures.
fn sync_copy_with(
    engine: &mut PersistentEngine,
    id: &str,
    start: i64,
    elapsed: i64,
    garmin: Option<i64>,
    sport: &str,
    extra: &[(&str, serde_json::Value)],
) {
    let stamp = chrono::DateTime::from_timestamp(start, 0).unwrap();
    let mut body = serde_json::json!({
        "id": id,
        "start_date_local": stamp.format("%Y-%m-%dT%H:%M:%S").to_string(),
        "start_date": stamp.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        "type": sport,
        "name": "Strength",
        "elapsed_time": elapsed,
        "moving_time": elapsed,
        "icu_training_load": 40,
    });
    for (key, value) in extra {
        body[*key] = value.clone();
    }
    if let Some(garmin) = garmin {
        body["source"] = "GARMIN_CONNECT".into();
        body["external_id"] = garmin.to_string().into();
    }
    let raw = body.to_string();
    let date =
        crate::net::sync::start_date_to_timestamp(body["start_date_local"].as_str()).unwrap();
    let metrics = vec![crate::net::intervals::metrics_from_body(&raw, date, id).unwrap()];
    engine
        .store_synced_activity_bodies(
            "athlete",
            &[(id.to_string(), date, raw)],
            &[id.to_string()],
            metrics,
        )
        .unwrap();
}

fn holders(engine: &PersistentEngine, key: &str) -> Vec<(String, String)> {
    engine
        .db
        .prepare("SELECT kind, upstream_ref FROM ride_sources WHERE activity_id = ?1 ORDER BY kind, upstream_ref")
        .unwrap()
        .query_map([key], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn loads(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT COUNT(*) FROM activity_metrics", [], |row| {
            row.get(0)
        })
        .unwrap()
}

fn holder(kind: &str, upstream: &str) -> (String, String) {
    (kind.to_string(), upstream.to_string())
}

/// Scenario: a lift uploaded from the phone at once, its upload confirmed and
/// its recording deleted, then the watch's copy of it, started three minutes
/// earlier, arriving from Garmin or through intervals.icu.
///
/// Expected behaviour: the uploaded lift alone is not a pair, and the watch's
/// copy joins its row by the overlap of the two, so the library holds one
/// activity under both holders, which parts back into two.
#[test]
fn a_lift_uploaded_from_the_phone_pairs_with_the_watch_copy_that_arrives_later() {
    enum Arrives {
        ByGarminKey,
        ThroughIntervals,
    }
    for arrives in [Arrives::ByGarminKey, Arrives::ThroughIntervals] {
        let dir = tempfile::tempdir().unwrap();
        let mut engine = library(dir.path());
        phone_lift(&mut engine, dir.path(), START + 180);
        upload_lands_and_recording_goes(&mut engine, START + 180);
        assert_eq!(rows(&engine), vec![PHONE]);
        let alone = lift_pairing_of(&engine.db, PHONE)
            .unwrap()
            .expect("a phone lift");
        assert!(
            !alone.paired,
            "its own upload is not a recording from elsewhere"
        );

        let watch = match arrives {
            Arrives::ByGarminKey => {
                store_watch_at(&mut engine, 9001, START, 600);
                holder("garmin", "9001")
            }
            Arrives::ThroughIntervals => {
                sync_copy(&mut engine, "i600", START, 1_230, Some(9001));
                holder("intervals", "i600")
            }
        };

        assert_eq!(rows(&engine), vec![PHONE], "one activity, counted once");
        let held = holders(&engine, PHONE);
        for expected in [
            holder("phone", "r1"),
            holder("intervals", OWN_UPLOAD),
            watch.clone(),
        ] {
            assert!(
                held.contains(&expected),
                "{expected:?} holds the lift: {held:?}"
            );
        }
        assert_eq!(sets_under(&engine, PHONE), 4, "the athlete's own sets");
        sync_copy(&mut engine, OWN_UPLOAD, START + 180, 600, None);
        if matches!(arrives, Arrives::ThroughIntervals) {
            sync_copy(&mut engine, "i600", START, 1_230, Some(9001));
        }
        assert_eq!(rows(&engine), vec![PHONE], "a later sync keeps them one");
        assert_eq!(loads(&engine), 1, "one load");
        let paired = lift_pairing_of(&engine.db, PHONE)
            .unwrap()
            .expect("a phone lift");
        assert!(paired.paired);
        let copies = match arrives {
            Arrives::ByGarminKey => 1,
            Arrives::ThroughIntervals => 2,
        };
        assert_eq!(
            paired.intervals_copies, copies,
            "intervals.icu holds the upload, and the watch's copy when it came through it"
        );
    }
}

/// What was set aside for the watch's side of the lift recorded as `r1`.
fn set_aside(engine: &PersistentEngine) -> Option<Vec<u8>> {
    engine
        .db
        .query_row(
            "SELECT partner_sets FROM lift_pairs WHERE recording_id = 'r1'",
            [],
            |row| row.get(0),
        )
        .ok()
        .flatten()
}

/// Scenario: a lift is recorded on the phone and the watch's file of it
/// arrives, once before the phone saves and once after.
///
/// Expected behaviour: either way the watch's own sets are set aside for
/// parting, so the order the two reach the library in changes nothing.
#[test]
fn the_watchs_sets_are_set_aside_whichever_side_arrives_first() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    let fit = finish_on_phone(&engine, dir.path(), START + 60);
    let prepared = prepare_file(PHONE, &fit).unwrap();
    store(
        &mut engine,
        &prepared,
        &fit,
        Kept::Table {
            source: SourceKind::Phone,
        },
    )
    .unwrap();
    assert!(set_aside(&engine).is_none(), "nothing to set aside yet");

    store_watch_at(&mut engine, 9001, START, 60);

    assert_eq!(rows(&engine), vec![PHONE], "one activity");
    assert!(set_aside(&engine).is_some(), "the phone saved first");

    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START, 60);
    let fit = finish_on_phone(&engine, dir.path(), START + 60);
    assert!(join(&mut engine, &fit).is_some());

    assert!(set_aside(&engine).is_some(), "the watch's file came first");
}

/// Scenario: an uploaded lift joined by the watch's intervals.icu copy, which
/// carries the heart rate, calories and load the phone's upload lacks, and
/// then a sync that lists the phone's own upload again.
///
/// Expected behaviour: the watch's copy is the one holder intervals.icu is
/// asked about for the lift's detail, streams and intervals, and the phone
/// upload's body does not replace its figures.
#[test]
fn a_lift_held_by_two_copies_is_asked_for_and_shows_the_watch_copy() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        None,
        1,
    )
    .unwrap();
    phone_lift(&mut engine, dir.path(), START + 180);
    upload_lands_and_recording_goes(&mut engine, START + 180);
    sync_copy_with(
        &mut engine,
        "i600",
        START,
        1_230,
        Some(9001),
        "WeightTraining",
        &[
            ("average_heartrate", 128.into()),
            ("calories", 310.into()),
            ("icu_training_load", 40.into()),
        ],
    );
    assert_eq!(rows(&engine), vec![PHONE]);
    let asked = |engine: &PersistentEngine| {
        crate::persistence::ride_sources::named_upstream(&engine.db, PHONE)
    };
    assert_eq!(asked(&engine).as_deref(), Some("i600"), "the watch's copy");

    sync_copy(&mut engine, OWN_UPLOAD, START + 180, 600, None);
    assert_eq!(asked(&engine).as_deref(), Some("i600"), "after a re-sync");
    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [PHONE],
            |row| row.get(0),
        )
        .unwrap();
    let body: serde_json::Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(body["average_heartrate"], 128, "{raw}");
    assert_eq!(body["calories"], 310, "{raw}");
    assert_eq!(body["icu_training_load"], 40, "{raw}");
}

/// Scenario: an uploaded lift joined by the watch's intervals.icu copy, so the
/// page says intervals.icu holds it twice, and the athlete deletes one of the
/// two copies there. The census that follows names only the other id.
///
/// Expected behaviour: the copy the census does not name departs, the lift
/// stays on the id that is named, and the page counts one copy, whichever of
/// the two was deleted.
#[test]
fn a_copy_deleted_at_intervals_stops_counting_once_the_census_misses_it() {
    for (deleted, kept) in [("i600", OWN_UPLOAD), (OWN_UPLOAD, "i600")] {
        let dir = tempfile::tempdir().unwrap();
        let mut engine = library(dir.path());
        crate::persistence::library_sources::add(
            &engine.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
            None,
            None,
            1,
        )
        .unwrap();
        phone_lift(&mut engine, dir.path(), START + 180);
        upload_lands_and_recording_goes(&mut engine, START + 180);
        sync_copy(&mut engine, "i600", START, 1_230, Some(9001));
        let held = lift_pairing_of(&engine.db, PHONE).unwrap().expect("a lift");
        assert!(held.paired);
        assert_eq!(held.intervals_copies, 2, "both copies, before the delete");

        let removed = engine.reconcile_against_census(&[kept.to_string()], "2099-01-01");

        assert!(removed.is_empty(), "{deleted}: the lift stays: {removed:?}");
        assert_eq!(rows(&engine), vec![PHONE], "{deleted}");
        let after = lift_pairing_of(&engine.db, PHONE).unwrap().expect("a lift");
        assert_eq!(after.intervals_copies, 1, "{deleted} was deleted");
        assert!(
            crate::persistence::ride_sources::holders_of(&engine.db, PHONE)
                .unwrap()
                .iter()
                .any(|h| h.upstream_ref == deleted && h.gone_at.is_some()),
            "{deleted} is stamped gone"
        );
    }
}

/// Scenario: a lift saved on the phone, then intervals.icu's copy of the
/// watch's session, filed as Workout, syncing in over it.
///
/// Expected behaviour: the copy joins the phone's row, which keeps reading as
/// a lift, so the strength reads count its sets, and parting gives the watch's
/// row back as Workout.
#[test]
fn a_workout_copy_syncing_over_a_phone_lift_leaves_it_a_lift() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    sync_copy_filed_as(&mut engine, "i600", START, 1_230, Some(9001), "Workout");

    assert_eq!(rows(&engine), vec![PHONE], "one activity");
    assert_eq!(sport_of(&engine, PHONE), "WeightTraining");
    assert_eq!(body_sport(&engine, PHONE), "WeightTraining");
    assert_eq!(engine.get_strength_activity_count().unwrap(), 1);
    assert_eq!(
        engine
            .get_exercise_sets_in_range(0, i64::MAX)
            .unwrap()
            .len(),
        4,
        "the strength reads count the sets"
    );

    sync_copy_filed_as(&mut engine, "i600", START, 1_230, Some(9001), "Workout");
    assert_eq!(sport_of(&engine, PHONE), "WeightTraining", "a later sync");
}

/// Scenario: an uploaded lift, its recording deleted, and a watch copy from
/// intervals.icu that does not overlap it enough to be paired by itself.
///
/// Expected behaviour: the copy is offered by hand, pairs into one activity
/// keeping both intervals.icu ids, and parts back with the phone's own upload
/// leaving with the phone.
#[test]
fn an_uploaded_lift_is_offered_an_intervals_copy_the_door_left_apart() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 3_600);
    upload_lands_and_recording_goes(&mut engine, START + 3_600);
    sync_copy(&mut engine, "i600", START, 600, None);
    assert_eq!(rows(&engine), vec!["i600", PHONE]);

    let offered = lift_pairing_of(&engine.db, PHONE)
        .unwrap()
        .expect("a phone lift");
    assert!(!offered.paired);
    let partners: Vec<&str> = offered
        .partners
        .iter()
        .map(|p| p.activity_id.as_str())
        .collect();
    assert_eq!(partners, vec!["i600"]);

    assert_eq!(engine.pair_lift(PHONE, "i600").unwrap(), "i600");
    assert_eq!(rows(&engine), vec!["i600"]);
    let held = holders(&engine, "i600");
    for expected in [holder("intervals", OWN_UPLOAD), holder("intervals", "i600")] {
        assert!(
            held.contains(&expected),
            "{expected:?} holds the pair: {held:?}"
        );
    }
    let paired = lift_pairing_of(&engine.db, "i600")
        .unwrap()
        .expect("a phone lift");
    assert!(paired.paired && paired.can_part);

    assert_eq!(engine.part_lift("i600").unwrap(), PHONE);
    assert_eq!(rows(&engine), vec!["i600", PHONE]);
    assert!(holders(&engine, PHONE).contains(&holder("intervals", OWN_UPLOAD)));
    assert!(!holders(&engine, "i600").contains(&holder("intervals", OWN_UPLOAD)));
    let parted_lift = lift_pairing_of(&engine.db, PHONE)
        .unwrap()
        .expect("a phone lift");
    assert!(!parted_lift.paired, "its own upload left with it");
}

fn set_weight(
    set_order: u32,
    weight_kg: f64,
) -> crate::persistence::strength_sessions::RecordedSetEdit {
    crate::persistence::strength_sessions::RecordedSetEdit::Values {
        set_order,
        reps: Some(10),
        weight_kg: Some(weight_kg),
        duration_secs: None,
        side: None,
    }
}

/// Scenario: a watch's file joined a lift recorded on the phone and is its
/// original, and the athlete corrects a weight.
///
/// Expected behaviour: the original stays the watch's bytes and the phone's
/// own file, held beside it, carries the new weight.
#[test]
fn a_correction_on_a_paired_lift_keeps_the_watchs_file_as_the_original() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    store_watch_at(&mut engine, 9001, START, 600);
    let source = crate::persistence::originals::stored_original_of(&engine.db, PHONE)
        .unwrap()
        .expect("an original")
        .source;
    assert_ne!(source, SourceKind::Phone.as_str(), "the watch's file leads");
    let watch_file = crate::persistence::originals::original_of(&engine.db, PHONE)
        .unwrap()
        .expect("the watch's file is kept");

    engine
        .edit_recorded_strength_set(PHONE, &set_weight(0, 62.5), dir.path())
        .unwrap();

    assert_eq!(
        crate::persistence::originals::original_of(&engine.db, PHONE).unwrap(),
        Some(watch_file),
        "the watch's file stays the original"
    );
    let own: Vec<_> = crate::persistence::originals::extra_files_by_source_of(&engine.db, PHONE)
        .unwrap()
        .into_iter()
        .filter(|(source, _, _)| source == SourceKind::Phone.as_str())
        .collect();
    assert_eq!(own.len(), 1, "one phone file beside the original");
    let weights: Vec<Option<f64>> = crate::fit::parse::parse_fit_strength_sets(&own[0].2)
        .unwrap()
        .iter()
        .filter(|s| s.set_type == 0)
        .map(|s| s.weight_kg)
        .collect();
    assert_eq!(weights[0], Some(62.5));

    engine
        .edit_recorded_strength_set(PHONE, &set_weight(0, 65.0), dir.path())
        .unwrap();
    let again = crate::persistence::originals::extra_files_by_source_of(&engine.db, PHONE)
        .unwrap()
        .into_iter()
        .filter(|(source, _, _)| source == SourceKind::Phone.as_str())
        .count();
    assert_eq!(again, 1, "the phone's file is refreshed, not piled up");
}

/// Scenario: a lift's row takes the id of a copy another source holds, as a
/// Garmin link or a restore does, and the athlete then corrects a set.
///
/// Expected behaviour: the session does not claim that id and nothing is
/// owed to intervals.icu.
#[test]
fn a_session_does_not_take_the_id_of_a_copy_it_did_not_upload() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START);
    crate::persistence::ride_rows::move_athlete_rows(&mut engine, PHONE, "i900").unwrap();

    let session = engine
        .finished_strength_session_for("i900")
        .unwrap()
        .expect("the session followed the row");
    assert_eq!(session.intervals_id, None);
    let owes = engine
        .edit_recorded_strength_set("i900", &set_weight(0, 62.5), dir.path())
        .unwrap();
    assert!(!owes);
    assert!(
        engine
            .owed_strength_file_replacements("", i64::MAX)
            .unwrap()
            .is_empty()
    );
}

/// Scenario: a session holds an id no upload of its own landed as.
///
/// Expected behaviour: it owes nothing, and one whose own upload landed as
/// that id owes its file.
#[test]
fn only_an_id_the_sessions_own_upload_landed_as_owes_a_replacement() {
    use crate::persistence::ride_uploads::{self, INTERVALS, RideUpload, UploadKey};
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START);
    engine
        .db
        .execute(
            "UPDATE strength_sessions SET intervals_id = 'i900' WHERE kind = 'finished'",
            [],
        )
        .unwrap();
    assert!(
        !engine
            .edit_recorded_strength_set(PHONE, &set_weight(0, 62.5), dir.path())
            .unwrap()
    );
    assert!(
        engine
            .owed_strength_file_replacements("", i64::MAX)
            .unwrap()
            .is_empty()
    );

    let key = UploadKey::new(PHONE, INTERVALS, "");
    ride_uploads::open(&engine.db, &RideUpload::new(&key, "pending")).unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_uploads SET state = 'uploaded', upstream_ref = 'i900'
             WHERE activity_id = ?1",
            [PHONE],
        )
        .unwrap();
    assert!(
        engine
            .edit_recorded_strength_set(PHONE, &set_weight(0, 65.0), dir.path())
            .unwrap()
    );
    assert_eq!(
        engine
            .owed_strength_file_replacements("", i64::MAX)
            .unwrap()
            .len(),
        1
    );
}

/// A watch lift of three 40 kg sets with a heart rate reading every ten
/// seconds, stored as the Garmin original `id`.
fn store_watch_with_heart_rate(engine: &mut PersistentEngine, id: i64, start: i64, spacing: u32) {
    use crate::fit::strength::{
        HeartRateSample, SetKind, StrengthSession as WatchSession, WrittenSet,
    };
    let sets = (0..3)
        .map(|i| WrittenSet {
            kind: SetKind::Active,
            category: Some(28),
            name: Some(1),
            repetitions: Some(10),
            weight_kg: Some(40.0),
            start_offset_secs: spacing * i,
            duration_secs: 30.0,
            side: None,
        })
        .collect();
    let fit = WatchSession {
        start_unix: start,
        sets,
        heart_rate: (0..60)
            .map(|i| HeartRateSample {
                offset_secs: i * 10,
                bpm: 120 + (i % 20) as u8,
            })
            .collect(),
        weight_unit: crate::strength::weight::WeightUnit::Kilogram,
    }
    .to_fit();
    let gmt = chrono::DateTime::from_timestamp(start, 0)
        .unwrap()
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    let listed: crate::net::garmin::wire::ListedActivity =
        serde_json::from_value(serde_json::json!({
            "activityId": id,
            "activityName": "Strength",
            "startTimeLocal": gmt,
            "startTimeGMT": gmt,
            "activityType": {"typeKey": "strength_training"},
        }))
        .unwrap();
    crate::net::garmin::ingest::ingest_into(engine, &listed, &fit).unwrap();
}

/// The file an export of the lift `key` hands out.
fn shared_file(engine: &PersistentEngine, key: &str) -> Vec<u8> {
    let crate::persistence::export::ActivityFit::Ready(file) =
        crate::persistence::export::activity_fit_file_from(&engine.db, key).unwrap()
    else {
        panic!("the lift has a file");
    };
    file.content
}

/// The watch's kept file of the lift `key`, as it is shared, with the phone's sets in place of
/// its own.
fn watch_file_with_phone_sets(engine: &PersistentEngine, key: &str) -> Vec<u8> {
    let original = crate::persistence::originals::original_of(&engine.db, key)
        .unwrap()
        .expect("the watch's file is kept");
    let watch = veloq_import::fit_raw::without_personal_data(&original).unwrap();
    let phone = crate::persistence::export::activity_strength(&engine.db, key)
        .unwrap()
        .expect("the phone's sets");
    crate::fit::strength::with_phone_sets(&watch, &phone).expect("the watch's file takes them")
}

/// The phone's four 16 kg sets, and whether the file holds a heart rate reading.
fn shared_file_reads(engine: &PersistentEngine, key: &str) -> (Vec<Option<f64>>, bool) {
    let file = shared_file(engine, key);
    let weights = crate::fit::parse::parse_fit_strength_sets(&file)
        .unwrap()
        .iter()
        .filter(|s| s.set_type == 0)
        .map(|s| s.weight_kg)
        .collect();
    let heart_rate = crate::fit::parse_fit_activity(&file)
        .unwrap()
        .samples
        .iter()
        .any(|s| s.heart_rate.is_some());
    (weights, heart_rate)
}

/// Scenario: the athlete logs weights on the phone while the watch records heart rate and its
/// own guessed sets, and the two are one activity, joined at once or by hand.
///
/// Expected behaviour: the shared file is the watch's own file with the phone's sets in place
/// of its own, so it holds the watch's heart rate, laps and device messages as the watch wrote
/// them, and the watch's original stays as it was.
#[test]
fn the_shared_file_of_a_paired_lift_holds_the_phones_sets_and_the_watchs_heart_rate() {
    let phone_weights = vec![Some(16.0); 4];

    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    store_watch_with_heart_rate(&mut engine, 9001, START, 600);
    assert_eq!(rows(&engine), vec![PHONE]);
    assert_eq!(
        shared_file_reads(&engine, PHONE),
        (phone_weights.clone(), true)
    );
    assert_eq!(
        shared_file(&engine, PHONE),
        watch_file_with_phone_sets(&engine, PHONE)
    );
    let original = crate::persistence::originals::original_of(&engine.db, PHONE)
        .unwrap()
        .expect("the watch's file is kept");
    assert_eq!(
        crate::fit::parse::parse_fit_strength_sets(&original)
            .unwrap()
            .len(),
        3
    );

    engine
        .edit_recorded_strength_set(PHONE, &set_weight(0, 62.5), dir.path())
        .unwrap();
    let (weights, heart_rate) = shared_file_reads(&engine, PHONE);
    assert_eq!(weights[0], Some(62.5));
    assert_eq!(weights.len(), 4);
    assert!(heart_rate);
    assert_eq!(
        shared_file(&engine, PHONE),
        watch_file_with_phone_sets(&engine, PHONE)
    );

    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_with_heart_rate(&mut engine, 9001, START, 60);
    phone_lift(&mut engine, dir.path(), START + 3_600);
    engine.pair_lift(PHONE, WATCH).unwrap();
    assert_eq!(rows(&engine), vec![WATCH]);
    assert_eq!(shared_file_reads(&engine, WATCH), (phone_weights, true));
    assert_eq!(
        shared_file(&engine, WATCH),
        watch_file_with_phone_sets(&engine, WATCH)
    );
}

/// Scenario: the athlete exports the whole library holding a lift the phone and the watch both
/// recorded.
///
/// Expected behaviour: the ride's `activity.fit` is the watch's whole file, personal data
/// included since the archive is the athlete's own, with the phone's sets in place of its own,
/// and the watch's file is beside it as it was kept.
#[test]
fn the_library_export_of_a_paired_lift_is_the_watchs_file_with_the_phones_sets() {
    use crate::persistence::library_export_tests::{all, export, read};
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    store_watch_with_heart_rate(&mut engine, 9001, START, 600);
    let original = crate::persistence::originals::original_of(&engine.db, PHONE)
        .unwrap()
        .expect("the watch's file is kept");
    let phone = crate::persistence::export::activity_strength(&engine.db, PHONE)
        .unwrap()
        .expect("the phone's sets");

    let path = export(&engine, dir.path(), "all.zip", all());
    let built = read(&path, &format!("rides/{PHONE}/activity.fit"));
    assert_eq!(
        Some(built),
        crate::fit::strength::with_phone_sets(&original, &phone)
    );
    assert_eq!(
        read(&path, &format!("rides/{PHONE}/original.fit")),
        original
    );
}

/// Scenario: the athlete named, rated and labelled the phone's lift, planned
/// it on a week line, then paired it with the watch's.
///
/// Expected behaviour: the paired row carries the name, the effort, the label
/// and the plan line's record.
#[test]
fn what_the_athlete_wrote_on_the_phone_lift_follows_the_pair() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START, 60);
    phone_lift(&mut engine, dir.path(), START + 3_600);
    engine
        .set_activity_edit(
            PHONE,
            &crate::persistence::activity::edits::ActivityEdit {
                name: Some("Heavy squats".into()),
                rpe: Some(7),
                ..Default::default()
            },
        )
        .unwrap();
    engine
        .set_activity_labels(&[PHONE.to_string()], &["legs".to_string()], &[])
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO week_plan_lines (id, week_start, day, sport, text, position)
             VALUES ('l1', '2026-01-05', '2026-01-06', 'WeightTraining', 'Squats', 0)",
            [],
        )
        .unwrap();
    crate::persistence::week_plan::apply(
        &engine.db,
        crate::persistence::week_plan::WeekPlanCommand::Record {
            id: "l1".into(),
            activity_id: PHONE.into(),
        },
        1,
    )
    .unwrap();

    engine.pair_lift(PHONE, WATCH).unwrap();

    let edited = crate::persistence::activity::edits::of(&engine.db, WATCH)
        .unwrap()
        .edited;
    assert_eq!(edited.name.as_deref(), Some("Heavy squats"));
    assert_eq!(edited.rpe, Some(7));
    let labels: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM activity_labels WHERE activity_id = ?1",
            [WATCH],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(labels, 1);
    let recorded: Option<String> = engine
        .db
        .query_row(
            "SELECT activity_id FROM plan_pairs WHERE owner = 'athlete' AND entry = 'l1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(recorded.as_deref(), Some(WATCH));

    engine.part_lift(WATCH).unwrap();

    let own = crate::persistence::activity::edits::of(&engine.db, PHONE)
        .unwrap()
        .edited;
    assert_eq!(own.name.as_deref(), Some("Heavy squats"));
    assert_eq!(own.rpe, Some(7));
    let kept = crate::persistence::activity::edits::of(&engine.db, WATCH)
        .unwrap()
        .edited;
    assert_eq!(kept.name, None);
    assert_eq!(kept.rpe, None);
    let labels_of = |key: &str| -> i64 {
        engine
            .db
            .query_row(
                "SELECT count(*) FROM activity_labels WHERE activity_id = ?1",
                [key],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(labels_of(PHONE), 1);
    assert_eq!(labels_of(WATCH), 0);
    let recorded: Option<String> = engine
        .db
        .query_row(
            "SELECT activity_id FROM plan_pairs WHERE owner = 'athlete' AND entry = 'l1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(recorded.as_deref(), Some(PHONE));
}

/// Scenario: the athlete finishes a lift, rates the effort 9 and writes notes,
/// which are saved with the recording and not as an edit, pairs it with the
/// watch's recording, then parts them.
///
/// Expected behaviour: the paired row shows the notes and the effort, and the
/// parted phone lift has both back while the watch's row has neither.
#[test]
fn the_notes_and_effort_saved_with_the_phone_lift_follow_the_pair_and_come_back() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START, 60);
    phone_lift(&mut engine, dir.path(), START + 3_600);
    engine
        .db
        .execute(
            "UPDATE recordings SET notes = ' Felt strong ', rpe = 9 WHERE id = 'r1'",
            [],
        )
        .unwrap();

    engine.pair_lift(PHONE, WATCH).unwrap();

    let paired = crate::persistence::activity::edits::of(&engine.db, WATCH)
        .unwrap()
        .edited;
    assert_eq!(paired.description.as_deref(), Some("Felt strong"));
    assert_eq!(paired.rpe, Some(9));

    engine.part_lift(WATCH).unwrap();

    let own = crate::persistence::activity::edits::of(&engine.db, PHONE).unwrap();
    assert_eq!(own.edited.description.as_deref(), Some("Felt strong"));
    assert_eq!(own.edited.rpe, Some(9));
    let body: (Option<String>, Option<i64>) = engine
        .db
        .query_row(
            "SELECT json_extract(raw, '$.description'), json_extract(raw, '$.icu_rpe')
             FROM activity_bodies WHERE activity_id = ?1",
            [PHONE],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!(body, (Some("Felt strong".to_string()), Some(9)));
    let kept = crate::persistence::activity::edits::of(&engine.db, WATCH)
        .unwrap()
        .edited;
    assert_eq!(kept.description, None);
    assert_eq!(kept.rpe, None);
}

/// Scenario: an alert or an open page names the phone lift's key, and the
/// athlete pairs the lift with the watch's recording, then parts them.
///
/// Expected behaviour: while paired the phone's key reads as the row it joined,
/// and once parted it is its own key again.
#[test]
fn the_phone_key_follows_the_pair_and_is_its_own_again_once_parted() {
    use crate::persistence::ride_sources::stored_key;
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START, 60);
    phone_lift(&mut engine, dir.path(), START + 3_600);
    assert_eq!(stored_key(&engine.db, PHONE).unwrap(), PHONE);

    engine.pair_lift(PHONE, WATCH).unwrap();
    assert_eq!(stored_key(&engine.db, PHONE).unwrap(), WATCH);

    engine.part_lift(WATCH).unwrap();
    assert_eq!(stored_key(&engine.db, PHONE).unwrap(), PHONE);
    assert_eq!(stored_key(&engine.db, WATCH).unwrap(), WATCH);
}

fn exercises_of(engine: &PersistentEngine, key: &str) -> Vec<(u16, Option<u16>)> {
    engine
        .get_exercise_sets(key)
        .unwrap()
        .iter()
        .map(|set| (set.exercise_category, set.exercise_name))
        .collect()
}

/// Scenario: the athlete corrects a set of a watch's lift to an exercise the
/// phone's lift does not have at that set, then pairs the phone's lift with the
/// watch's.
///
/// Expected behaviour: the paired row shows the phone's exercises, and parting
/// gives the watch's correction back.
#[test]
fn a_correction_on_the_watch_copy_does_not_reach_the_phone_sets_paired_with_it() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START, 60);
    phone_lift(&mut engine, dir.path(), START + 3_600);
    let phone = exercises_of(&engine, PHONE);
    let watch = exercises_of(&engine, WATCH);
    let chosen = (0, Some(1));
    assert_ne!(phone[1], chosen);
    assert_ne!(watch[1], chosen);

    crate::persistence::exercise_corrections::correct(&engine.db, WATCH, &[1], chosen.0, chosen.1)
        .unwrap();
    engine.pair_lift(PHONE, WATCH).unwrap();

    assert_eq!(exercises_of(&engine, WATCH), phone);

    engine.part_lift(WATCH).unwrap();

    assert_eq!(exercises_of(&engine, WATCH)[1], chosen);
    assert_eq!(
        engine.get_exercise_sets(WATCH).unwrap()[1].corrected_from,
        Some(watch[1])
    );
}

/// Scenario: the athlete corrects a set of a watch's lift to the exercise the
/// phone's lift has at that set, then pairs them.
///
/// Expected behaviour: the correction is kept through the pairing, so parting
/// gives it back.
#[test]
fn a_correction_to_the_phone_exercise_survives_pairing_and_parting() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START, 60);
    phone_lift(&mut engine, dir.path(), START + 3_600);
    let phone = exercises_of(&engine, PHONE);
    let watch = exercises_of(&engine, WATCH);
    let (category, name) = phone[1];
    assert_ne!(watch[1], phone[1]);

    crate::persistence::exercise_corrections::correct(&engine.db, WATCH, &[1], category, name)
        .unwrap();
    engine.pair_lift(PHONE, WATCH).unwrap();
    engine.part_lift(WATCH).unwrap();

    assert_eq!(exercises_of(&engine, WATCH)[1], phone[1]);
    assert_eq!(
        engine.get_exercise_sets(WATCH).unwrap()[1].corrected_from,
        Some(watch[1])
    );
}

/// Scenario: the athlete took a lap out of a section and an attempt out of a
/// route, and chose a route's reference, all on the row that goes.
///
/// Expected behaviour: the row that stays holds each exclusion and the
/// reference, so the next detection still honours them.
#[test]
fn a_merge_carries_the_exclusions_and_the_chosen_reference() {
    let dir = tempfile::tempdir().unwrap();
    let engine = library(dir.path());
    let db = &engine.db;
    db.execute_batch("PRAGMA foreign_keys = OFF").unwrap();
    db.execute(
        "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
            distance_meters, is_user_defined, version, created_at,
            bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
         VALUES ('s0', 'auto', 'Hill', 'Ride', '[]', 400.0, 0, 1,
            '2026-01-01T00:00:00Z', 0, 1, 0, 1)",
        [],
    )
    .unwrap();
    db.execute_batch(
        "INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
             VALUES ('s0', 'going', 1, 5, 1), ('s0', 'going', 8, 9, 0);
         INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
             VALUES ('s0', 'staying', 1, 5, 0), ('s0', 'staying', 8, 9, 0);
         INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
             VALUES ('r_1', 'going', 90.0, 'same', 1), ('r_2', 'going', 90.0, 'same', 0);
         INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, representative_chosen)
             VALUES ('r_1', 'going', '[\"going\"]', 'Ride', 1),
                    ('r_3', 'going', '[\"going\"]', 'Ride', 0);",
    )
    .unwrap();

    crate::persistence::ride_rows::move_record_rows(db, "going", "staying").unwrap();

    let excluded = |table: &str, id: &str| -> i64 {
        db.query_row(
            &format!("SELECT count(*) FROM {table} WHERE activity_id = ?1 AND excluded = 1"),
            [id],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(excluded("section_activities", "staying"), 1);
    assert_eq!(excluded("activity_matches", "staying"), 1);
    let reference = |route: &str| -> String {
        db.query_row(
            "SELECT representative_id FROM route_groups WHERE id = ?1",
            [route],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(reference("r_1"), "staying", "the athlete's pick follows");
    assert_eq!(
        reference("r_3"),
        "going",
        "a derived pick is re-cut, not moved"
    );
}

/// Scenario: a phone recording crosses a section at three laps and the athlete
/// excluded the second, then the recording merges with a copy whose laps sit
/// a step later. A second recording excluded only one of its two laps and
/// merges onto a copy with no laps on the section yet.
///
/// Expected behaviour: only the staying lap nearest the excluded one is
/// excluded, and a partial exclusion with no laps to land on marks nothing, so
/// the section never reads the whole ride as excluded.
#[test]
fn a_merge_carries_one_excluded_lap_not_the_whole_ride() {
    let dir = tempfile::tempdir().unwrap();
    let engine = library(dir.path());
    let db = &engine.db;
    db.execute_batch("PRAGMA foreign_keys = OFF").unwrap();
    db.execute_batch(
        "INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
             VALUES ('s0', 'going', 10, 15, 0), ('s0', 'going', 100, 105, 1),
                    ('s0', 'going', 200, 205, 0),
                    ('s0', 'staying', 11, 16, 0), ('s0', 'staying', 101, 106, 0),
                    ('s0', 'staying', 201, 206, 0),
                    ('s1', 'going', 10, 15, 1), ('s1', 'going', 100, 105, 0);",
    )
    .unwrap();

    crate::persistence::ride_rows::move_record_rows(db, "going", "staying").unwrap();

    let excluded_of = |section: &str| -> Vec<i64> {
        let mut stmt = db
            .prepare(
                "SELECT start_index FROM section_activities
                 WHERE section_id = ?1 AND activity_id = 'staying' AND excluded = 1
                 ORDER BY start_index",
            )
            .unwrap();
        stmt.query_map([section], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    assert_eq!(excluded_of("s0"), vec![101]);
    assert!(excluded_of("s1").is_empty());
}

fn store_health_lift(engine: &mut PersistentEngine, record_id: &str, start: i64) -> String {
    use crate::persistence::health_session::{HealthReading, HealthSession, key_of, store_session};
    let session = HealthSession {
        heart_rate: (0..30)
            .map(|i| HealthReading {
                start_ms: (start + i * 20) * 1_000,
                end_ms: None,
                value: 110.0 + i as f64,
            })
            .collect(),
        record_id: record_id.into(),
        kind: "strengthtraining".into(),
        start_unix: start,
        end_unix: Some(start + 600),
        ..HealthSession::default()
    };
    store_session(engine, SourceKind::HealthConnect, &session).unwrap();
    key_of(SourceKind::HealthConnect, record_id)
}

fn original_format(engine: &PersistentEngine, key: &str) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT format FROM ride_originals WHERE activity_id = ?1",
            params![key],
            |row| row.get(0),
        )
        .ok()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_copy_that_joined_the_phone_lift_parts_under_its_own_key() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    let health = store_health_lift(&mut engine, "hc-1", START);
    assert_eq!(
        rows(&engine),
        vec![PHONE],
        "the health copy joined the lift"
    );
    assert!(
        lift_pairing_of(&engine.db, PHONE)
            .unwrap()
            .unwrap()
            .can_part
    );

    assert_eq!(engine.part_lift(PHONE).unwrap(), health);
    assert_eq!(rows(&engine), vec![PHONE.to_string(), health.clone()]);
    assert_eq!(sets_under(&engine, PHONE), 4, "the phone keeps its sets");
    assert_eq!(original_format(&engine, &health).as_deref(), Some("health"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_phone_lift_parted_from_a_health_row_leaves_the_original_as_health() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    let health = store_health_lift(&mut engine, "hc-1", START);
    phone_lift(&mut engine, dir.path(), START + 3_600);
    engine.pair_lift(PHONE, &health).unwrap();

    assert_eq!(engine.part_lift(&health).unwrap(), PHONE);
    assert_eq!(original_format(&engine, &health).as_deref(), Some("health"));
    assert_eq!(rows(&engine), vec![PHONE.to_string(), health.clone()]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_row_held_by_a_health_copy_and_a_watch_file_parts_cleanly() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    let health = store_health_lift(&mut engine, "hc-1", START);
    store_watch_at(&mut engine, 9001, START, 600);
    assert_eq!(rows(&engine), vec![PHONE], "both copies joined the lift");

    let left = engine.part_lift(PHONE).unwrap();
    assert!(left == health || left == WATCH, "a holder left: {left}");
    assert_eq!(sets_under(&engine, PHONE), 4);
    let format = original_format(&engine, &left).unwrap();
    assert_eq!(format, if left == health { "health" } else { "fit" });
    let mut kept: Vec<String> =
        crate::persistence::originals::kept_formatted_files_of(&engine.db, &left)
            .unwrap()
            .into_iter()
            .map(|(_, format, _)| format)
            .collect();
    kept.sort();
    assert_eq!(
        kept,
        vec!["fit".to_string(), "health".to_string()],
        "both files left with the row that claims both sources"
    );
}

#[test]
fn a_parted_phone_lift_is_not_named_again_by_the_watch_file_imported_by_hand() {
    use crate::net::garmin::ingest::place_file;
    use crate::persistence::ride_door::Placed;

    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    store_watch_at(&mut engine, 9001, START, 600);
    engine.part_lift(PHONE).unwrap();

    let fit = watch_fit_at(START, 600);
    let key = crate::persistence::origin::file_source_key(&fit);
    let prepared = prepare_file(&key, &fit);
    let placed = place_file(&engine, &prepared, SourceKind::Files, &key, &[]);
    assert!(
        !matches!(&placed, Placed::Same(row) if row == PHONE),
        "the parted phone lift must not take the file again: {placed:?}"
    );
}

/// Scenario: a watch lift syncs as `i123` and a health session joins it, then
/// the phone's lift joins it while its own upload is still owed, so the join
/// closes that upload under `i123` although nothing was sent. The athlete
/// parts the pair, and the next page brings `i123` again.
///
/// Expected behaviour: the id intervals.icu gave the staying row stays with
/// it, so the next page changes nothing: two rows, the health file kept under
/// `i123`, and `i123` still held by the row keyed `i123`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn parting_a_join_that_closed_the_phone_upload_leaves_the_staying_rows_own_id_with_it() {
    use crate::persistence::ride_uploads::{self, INTERVALS, RideUpload, UploadKey};

    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    sync_copy(&mut engine, "i123", START, 600, None);
    let health = store_health_lift(&mut engine, "hc-1", START);
    assert_eq!(rows(&engine), vec!["i123"], "the health copy joined");
    phone_lift(&mut engine, dir.path(), START + 180);
    let key = UploadKey::new(PHONE, INTERVALS, "");
    ride_uploads::open(&engine.db, &RideUpload::new(&key, "pending")).unwrap();
    engine.pair_lift(PHONE, "i123").unwrap();
    assert_eq!(rows(&engine), vec!["i123"], "the phone lift joined");

    engine.part_lift("i123").unwrap();
    let two = rows(&engine);
    assert_eq!(two.len(), 2, "two activities after parting: {two:?}");
    sync_copy(&mut engine, "i123", START, 600, None);

    assert_eq!(rows(&engine), two, "the next page leaves both rows");
    assert!(
        holders(&engine, "i123").contains(&holder("intervals", "i123")),
        "the row keyed i123 still holds i123: {:?}",
        holders(&engine, "i123")
    );
    assert!(
        !holders(&engine, PHONE).contains(&holder("intervals", "i123")),
        "the phone's row does not take it"
    );
    assert_eq!(
        original_format(&engine, "i123").as_deref(),
        Some("health"),
        "the kept file stays under i123 ({health})"
    );
}

fn kept_of(engine: &PersistentEngine, key: &str) -> Vec<(String, String, usize)> {
    let mut kept: Vec<_> = crate::persistence::originals::kept_formatted_files_of(&engine.db, key)
        .unwrap()
        .into_iter()
        .map(|(kind, format, bytes)| (kind.to_string(), format, bytes.len()))
        .collect();
    kept.sort();
    kept
}

#[test]
fn a_parting_whose_leaving_row_cannot_be_stored_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift(&mut engine, dir.path(), START + 180);
    store_watch_at(&mut engine, 9001, START, 600);
    assert_eq!(rows(&engine), vec![PHONE], "the watch's file joined");
    let sources = holders(&engine, PHONE);
    let kept = kept_of(&engine, PHONE);
    let recording = recording_key(&engine);
    assert!(!kept.is_empty());

    engine
        .db
        .execute_batch(
            "CREATE TRIGGER refuse_leaving_body BEFORE INSERT ON activity_bodies
             WHEN NEW.activity_id = 'src-garmin-9001'
             BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
        )
        .unwrap();

    assert!(matches!(
        engine.part_lift(PHONE),
        Err(PairingRefusal::Storage(_))
    ));
    assert_eq!(rows(&engine), vec![PHONE]);
    assert_eq!(holders(&engine, PHONE), sources, "both sources stay");
    assert_eq!(kept_of(&engine, PHONE), kept, "both kept files stay");
    assert_eq!(recording_key(&engine), recording);
    assert!(
        lift_pairing_of(&engine.db, PHONE)
            .unwrap()
            .unwrap()
            .can_part,
        "the pair is whole"
    );
    assert!(!engine.has_stored_activity(WATCH));
    assert!(engine.get_activity_body(WATCH).is_none());

    engine
        .db
        .execute_batch("DROP TRIGGER refuse_leaving_body")
        .unwrap();
    assert_eq!(engine.part_lift(PHONE).unwrap(), WATCH, "it can part after");
}

/// Scenario: intervals.icu's copy `i600` of a lift is synced, then the phone's
/// own lift, whose upload is still pending, joins it by hand.
///
/// Expected behaviour: nothing was sent, so `i600` is the watch's copy and not
/// the phone's upload. The page reads paired and can part, and parting gives
/// the phone's lift back and leaves `i600` with its own row.
#[test]
fn a_phone_lift_with_a_pending_upload_that_joins_a_synced_copy_reads_paired_and_parts() {
    use crate::persistence::ride_uploads::{self, INTERVALS, RideUpload, UploadKey};

    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    sync_copy(&mut engine, "i600", START, 600, None);
    phone_lift(&mut engine, dir.path(), START + 60);
    let key = UploadKey::new(PHONE, INTERVALS, "");
    ride_uploads::open(&engine.db, &RideUpload::new(&key, "pending")).unwrap();
    engine.pair_lift(PHONE, "i600").unwrap();
    assert_eq!(rows(&engine), vec!["i600"], "the phone lift joined");

    let page = lift_pairing_of(&engine.db, "i600").unwrap().unwrap();
    assert!(page.paired, "the join reads as a pair");
    assert!(page.can_part, "and can be parted");
    assert!(
        crate::persistence::lift_pairing::own_lift_upload(&engine.db, "i600")
            .unwrap()
            .is_none(),
        "the closed upload is not the phone's landed one"
    );
    assert!(
        !ride_uploads::landed_as(&engine.db, "i600", "i600").unwrap(),
        "no upload of the phone's landed as i600"
    );

    engine.part_lift("i600").unwrap();
    let two = rows(&engine);
    assert_eq!(two.len(), 2, "two activities after parting: {two:?}");
    assert!(
        holders(&engine, "i600").contains(&holder("intervals", "i600")),
        "i600 keeps its own source: {:?}",
        holders(&engine, "i600")
    );
}

fn history_of(
    engine: &PersistentEngine,
    key: &str,
    event: &str,
) -> Vec<super::super::activity::history::HistoryRow> {
    crate::persistence::activities::pooled::changes_of(&engine.db, key)
        .unwrap()
        .into_iter()
        .filter(|row| row.change.event == event)
        .collect()
}

/// Scenario: a phone lift is paired with the watch copy by hand, then parted.
///
/// Expected behaviour: the pair leaves one dated joined row under the key that
/// stays, naming the key that went and its source, and no removal row. The
/// parting leaves one dated separated row under each key, each naming the other.
#[test]
fn pairing_and_parting_a_lift_leave_dated_history_rows_and_no_removal() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    store_watch_at(&mut engine, 9001, START, 60);
    phone_lift(&mut engine, dir.path(), START + 3_600);

    engine.pair_lift(PHONE, WATCH).unwrap();
    let joined = history_of(&engine, WATCH, "joined");
    assert_eq!(joined.len(), 1, "{joined:?}");
    assert_eq!(joined[0].change.other_activity_id.as_deref(), Some(PHONE));
    assert_eq!(joined[0].change.source.as_deref(), Some("phone"));
    assert!(!joined[0].at.is_empty());
    assert!(history_of(&engine, PHONE, "removed").is_empty());

    engine.part_lift(WATCH).unwrap();
    for (key, other) in [(WATCH, PHONE), (PHONE, WATCH)] {
        let parted = history_of(&engine, key, "separated");
        assert_eq!(parted.len(), 1, "{key}: {parted:?}");
        assert_eq!(parted[0].change.other_activity_id.as_deref(), Some(other));
        assert!(!parted[0].at.is_empty());
    }
    assert!(history_of(&engine, PHONE, "removed").is_empty());
}

/// Finish a lift on the phone as `recording_id` and store its own row.
fn phone_lift_as(
    engine: &mut PersistentEngine,
    dir: &std::path::Path,
    start: i64,
    recording_id: &str,
) {
    let fit = finish_as(engine, dir, start, recording_id);
    let key = format!("local-recording-{recording_id}");
    let prepared = prepare_file(&key, &fit).unwrap();
    store(
        engine,
        &prepared,
        &fit,
        Kept::Table {
            source: SourceKind::Phone,
        },
    )
    .unwrap();
}

/// Scenario: two lifts are recorded on the phone half an hour apart, and one
/// watch activity runs across both of them.
///
/// Expected behaviour: neither phone lift is merged into the other or
/// dropped; each keeps its own session and its four sets.
#[test]
fn two_phone_lifts_inside_one_watch_activity_stay_two() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    phone_lift_as(&mut engine, dir.path(), START, "r1");
    phone_lift_as(&mut engine, dir.path(), START + 1_800, "r2");
    store_watch_at(&mut engine, 9001, START, 1_000);

    let sessions: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM strength_sessions WHERE kind = 'finished'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(sessions, 2);
    let keys: Vec<String> = engine
        .db
        .prepare("SELECT activity_key FROM strength_sessions WHERE kind = 'finished' ORDER BY activity_key")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(keys.len(), 2);
    assert_ne!(keys[0], keys[1], "each lift keeps its own row");
    let sets: Vec<i64> = keys.iter().map(|k| sets_under(&engine, k)).collect();
    assert_eq!(sets, vec![4, 4]);
}

/// Scenario: a watch activity is stored first, then two phone lifts inside it
/// finish and are saved.
///
/// Expected behaviour: at most one lift joins the watch row. The other keeps
/// its own row and all its sets, so no lift's sets are lost to the join.
#[test]
fn a_second_phone_lift_inside_a_watch_activity_keeps_its_own_row() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    let watch_row = store_watch_at(&mut engine, 9001, START, 1_000);
    let first = finish_as(&engine, dir.path(), START + 20, "r1");
    let joined = join(&mut engine, &first);
    assert_eq!(joined.as_deref(), Some(watch_row.as_str()));
    phone_lift_as(&mut engine, dir.path(), START + 1_800, "r2");

    assert_eq!(sets_under(&engine, &watch_row), 4, "the first lift's sets");
    assert_eq!(sets_under(&engine, "local-recording-r2"), 4);
    let held: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM strength_sessions
             WHERE kind = 'finished' AND activity_key = ?1",
            [&watch_row],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(held, 1, "one session per row");
}

/// Scenario: a four-set lift is followed on the phone, which hears the first
/// set only, and two watch files naming it arrive, the first holding the next
/// two sets and the second holding the last.
///
/// Expected behaviour: each file fills the sets it overlaps and no more. The
/// set the phone heard is never changed, and every set ends done.
#[test]
fn several_watch_files_each_fill_the_sets_they_overlap() {
    use crate::fit::strength::{SetKind, StrengthSession as WatchSession, WrittenSet};
    use crate::persistence::strength_live::{LiveEdit, PlanStep, StartFrom};

    let dir = tempfile::tempdir().unwrap();
    let mut engine = library(dir.path());
    engine
        .start_live_strength_session(
            &StartFrom::Plan {
                lines: vec![PlanStep::with_text("Goblet squat 16kg 4x10")],
                paired_event_id: None,
                line_id: None,
            },
            START,
        )
        .unwrap();
    engine
        .edit_live_strength_session(&LiveEdit::Begin, START)
        .unwrap();
    engine
        .edit_live_strength_session(
            &LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
            START + 100,
        )
        .unwrap();
    let session_id = engine.live_strength_session().unwrap().unwrap().id;
    let file = |start: i64, offsets: &[u32]| {
        let sets = offsets
            .iter()
            .map(|&offset| WrittenSet {
                kind: SetKind::Active,
                category: Some(28),
                name: Some(1),
                repetitions: Some(10),
                weight_kg: Some(16.0),
                start_offset_secs: offset,
                duration_secs: 30.0,
                side: None,
            })
            .collect();
        WatchSession {
            start_unix: start,
            sets,
            heart_rate: Vec::new(),
            weight_unit: crate::strength::weight::WeightUnit::Kilogram,
        }
        .to_fit_naming(&session_id)
    };
    let finished = engine
        .finish_strength_recording(&crate::strength::recording::FinishRecording {
            recording_id: "r1",
            name: "Strength",
            athlete_id: None,
            now: START + 700,
            rpe: None,
            keep_on_device: false,
            files_root: dir.path(),
            save_as_workout: false,
        })
        .unwrap();
    assert!(matches!(
        finished,
        crate::strength::recording::StrengthFinish::Finished(_)
    ));
    let phone_fit = std::fs::read(dir.path().join("recordings/r1.fit")).unwrap();
    let key = phone_key(&mut engine, &phone_fit);
    let ingest = |engine: &mut PersistentEngine, id: i64, start: i64, fit: &[u8]| {
        let gmt = chrono::DateTime::from_timestamp(start, 0)
            .unwrap()
            .format("%Y-%m-%d %H:%M:%S")
            .to_string();
        let listed: crate::net::garmin::wire::ListedActivity =
            serde_json::from_value(serde_json::json!({
                "activityId": id,
                "activityName": "Strength",
                "startTimeLocal": gmt,
                "startTimeGMT": gmt,
                "activityType": {"typeKey": "strength_training"},
            }))
            .unwrap();
        crate::net::garmin::ingest::ingest_into(engine, &listed, fit).unwrap();
    };
    let state = |engine: &PersistentEngine, key: &str| -> Vec<(bool, bool)> {
        let id = engine
            .db
            .query_row(
                "SELECT id FROM strength_sessions WHERE kind = 'finished' AND activity_key = ?1",
                [key],
                |row| row.get::<_, String>(0),
            )
            .unwrap();
        engine.get_strength_session(&id).unwrap().unwrap().exercises[0]
            .sets
            .iter()
            .map(|set| (set.done, set.from_watch_file))
            .collect()
    };
    let before = state(&engine, &key);
    ingest(
        &mut engine,
        9002,
        START + 200,
        &file(START + 200, &[0, 100]),
    );
    let mid = state(&engine, &key);
    ingest(&mut engine, 9003, START + 500, &file(START + 500, &[0]));
    let after = state(&engine, &key);
    assert_eq!(
        before,
        vec![
            (true, false),
            (false, false),
            (false, false),
            (false, false)
        ]
    );
    assert_eq!(
        mid,
        vec![(true, false), (true, true), (true, true), (false, false)]
    );
    assert_eq!(
        after,
        vec![(true, false), (true, true), (true, true), (true, true)]
    );
}

/// Save the phone's finished lift as its own row and answer the row's key.
fn phone_key(engine: &mut PersistentEngine, fit: &[u8]) -> String {
    let prepared = prepare_file(PHONE, fit).unwrap();
    store(
        engine,
        &prepared,
        fit,
        Kept::Table {
            source: SourceKind::Phone,
        },
    )
    .unwrap();
    PHONE.to_string()
}
