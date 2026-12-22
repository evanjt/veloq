//! Scenario: a lift is recorded on the phone and on a watch, and the two are
//! paired or parted by hand.
//!
//! Expected behaviour: pairing gives one activity holding the phone's session
//! and sets; parting gives both back as they were, each with its own sets, and
//! a later sync of the same files does not pair them again.

use super::{PairingRefusal, lift_pairing_of, parted};
use crate::net::garmin::ingest::{Kept, prepare_file, store};
use crate::objects::activities::tests::strength_join::{
    START, finish_on_phone, sets_under, store_watch_at,
};
use crate::persistence::{PersistentEngine, SourceKind};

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
