//! Scenario: rides reach the library from different sources and the same ride
//! must not be stored twice.
//!
//! Expected behaviour: a file with the same device serial number and creation
//! time as a stored row is that row, whatever its start; a file without a
//! device match is the row that started within a minute with the same sport;
//! a start 61 s away, another sport, or two candidates is no single row.

use super::{Existing, RideIdentity, existing_ride_for, overlapping_lift_for, record};
use crate::persistence::PersistentEngine;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

fn body(engine: &PersistentEngine, key: &str, start: i64, sport: &str) {
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            rusqlite::params![key, start, format!(r#"{{"type":"{sport}"}}"#)],
        )
        .unwrap();
}

fn ride(start: i64, sport: &str) -> RideIdentity {
    RideIdentity {
        device_serial: None,
        created_unix: None,
        start_local: start,
        start_utc: None,
        sport: sport.to_string(),
        elapsed_secs: None,
    }
}

fn at_utc(mut identity: RideIdentity, utc: i64) -> RideIdentity {
    identity.start_utc = Some(utc);
    identity
}

/// A synced body: the wall clock in `date`, the UTC instant in `start_date`.
fn synced(engine: &PersistentEngine, key: &str, utc: i64, offset: i64, sport: &str) {
    let stamp = chrono::DateTime::from_timestamp(utc, 0)
        .unwrap()
        .format("%Y-%m-%dT%H:%M:%SZ");
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            rusqlite::params![
                key,
                utc + offset,
                format!(r#"{{"type":"{sport}","start_date":"{stamp}"}}"#)
            ],
        )
        .unwrap();
}

fn on_device(mut identity: RideIdentity, serial: u64, created: i64) -> RideIdentity {
    identity.device_serial = Some(serial);
    identity.created_unix = Some(created);
    identity
}

const START: i64 = 1_773_479_000;

#[test]
fn a_start_within_a_minute_with_the_same_sport_is_the_row() {
    let engine = engine();
    body(&engine, "i1", START, "Ride");

    for offset in [0, 60, -60] {
        assert_eq!(
            existing_ride_for(&engine.db, &ride(START + offset, "Ride")).unwrap(),
            Existing::One("i1".into()),
            "{offset} s away"
        );
    }
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 61, "Ride")).unwrap(),
        Existing::Nothing
    );
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START - 61, "Ride")).unwrap(),
        Existing::Nothing
    );
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START, "Run")).unwrap(),
        Existing::Nothing,
        "a sport of another family is another ride"
    );
}

#[test]
fn the_same_device_pair_is_the_row_whatever_the_start() {
    let engine = engine();
    body(&engine, "src-file-a", START, "Ride");
    body(&engine, "src-file-b", START + 10_000, "Ride");
    let held = on_device(ride(START, "Ride"), 3_912_345_678, 1_773_470_000);
    record(&engine.db, "src-file-a", &held).unwrap();

    let copy = on_device(ride(START + 5_000, "Run"), 3_912_345_678, 1_773_470_000);
    assert_eq!(
        existing_ride_for(&engine.db, &copy).unwrap(),
        Existing::One("src-file-a".into())
    );
    let other_creation = on_device(ride(START + 5_000, "Run"), 3_912_345_678, 1_773_470_001);
    assert_eq!(
        existing_ride_for(&engine.db, &other_creation).unwrap(),
        Existing::Nothing,
        "one half of the pair is not the pair"
    );
}

#[test]
fn a_file_without_a_device_match_falls_back_to_the_start() {
    let engine = engine();
    body(&engine, "src-file-a", START, "Ride");
    record(
        &engine.db,
        "src-file-a",
        &on_device(ride(START, "Ride"), 111, 222),
    )
    .unwrap();

    let re_encoded = on_device(ride(START + 3, "Ride"), 999, 888);
    assert_eq!(
        existing_ride_for(&engine.db, &re_encoded).unwrap(),
        Existing::One("src-file-a".into())
    );
}

#[test]
fn two_candidates_link_nothing() {
    let engine = engine();
    body(&engine, "i1", START, "Ride");
    body(&engine, "i2", START + 30, "Ride");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 10, "Ride")).unwrap(),
        Existing::Ambiguous(vec!["i1".into(), "i2".into()])
    );
}

#[test]
fn a_row_follows_its_body_and_goes_with_it() {
    let engine = engine();
    body(&engine, "i1", START, "Ride");
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET date = ?1, raw = '{\"type\":\"Run\"}' WHERE activity_id = 'i1'",
            [START + 7_200],
        )
        .unwrap();

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START, "Ride")).unwrap(),
        Existing::Nothing
    );
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 7_200, "Run")).unwrap(),
        Existing::One("i1".into())
    );

    engine
        .db
        .execute("DELETE FROM activity_bodies WHERE activity_id = 'i1'", [])
        .unwrap();
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 7_200, "Run")).unwrap(),
        Existing::Nothing
    );
}

#[test]
fn a_body_that_is_not_json_has_a_start_and_no_sport() {
    let engine = engine();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('odd', ?1, 'not json')",
            [START],
        )
        .expect("the body stores");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START, "Ride")).unwrap(),
        Existing::Nothing
    );
}

#[test]
fn a_file_in_utc_is_the_synced_ride_that_started_on_another_wall_clock() {
    let engine = engine();
    synced(&engine, "i1", START, 3_600, "Ride");

    // A file whose times end in `Z` has the UTC clock as its wall clock.
    let file = at_utc(ride(START, "Ride"), START);
    assert_eq!(
        existing_ride_for(&engine.db, &file).unwrap(),
        Existing::One("i1".into())
    );
    let later = at_utc(ride(START + 120, "Ride"), START + 120);
    assert_eq!(
        existing_ride_for(&engine.db, &later).unwrap(),
        Existing::Nothing,
        "two minutes apart in UTC are two rides"
    );
}

#[test]
fn equal_wall_clocks_on_different_utc_starts_are_two_rides() {
    let engine = engine();
    synced(&engine, "i1", START, 3_600, "Ride");

    let other_zone = at_utc(ride(START + 3_600, "Ride"), START + 7_200);
    assert_eq!(
        existing_ride_for(&engine.db, &other_zone).unwrap(),
        Existing::Nothing
    );
}

#[test]
fn a_synced_ride_finds_the_file_row_made_in_utc() {
    let engine = engine();
    synced(&engine, "src-file-a", START, 0, "Ride");

    let incoming = at_utc(ride(START + 3_600, "Ride"), START);
    assert_eq!(
        existing_ride_for(&engine.db, &incoming).unwrap(),
        Existing::One("src-file-a".into())
    );
}

#[test]
fn a_sport_of_other_matches_the_one_ride_that_started_then() {
    let engine = engine();
    body(&engine, "i1", START, "Ride");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 20, "Other")).unwrap(),
        Existing::One("i1".into())
    );
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 61, "Other")).unwrap(),
        Existing::Nothing
    );
    body(&engine, "i2", START + 30, "Run");
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 10, "Other")).unwrap(),
        Existing::Ambiguous(vec!["i1".into(), "i2".into()]),
        "two candidates link nothing"
    );
}

#[test]
fn a_stored_row_of_sport_other_is_found_by_a_named_sport() {
    let engine = engine();
    body(&engine, "src-file-a", START, "Other");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START, "Ride")).unwrap(),
        Existing::One("src-file-a".into())
    );
}

#[test]
fn an_exact_sport_wins_over_a_row_of_sport_other() {
    let engine = engine();
    body(&engine, "i1", START, "Ride");
    body(&engine, "i2", START + 5, "Other");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START, "Ride")).unwrap(),
        Existing::One("i1".into())
    );
}

#[test]
fn a_body_with_no_start_date_has_no_utc_start() {
    let engine = engine();
    body(&engine, "i1", START, "Ride");
    let utc: Option<i64> = engine
        .db
        .query_row(
            "SELECT start_utc FROM ride_identity WHERE activity_id = 'i1'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(utc, None);
    synced(&engine, "i2", START, 3_600, "Ride");
    let utc: Option<i64> = engine
        .db
        .query_row(
            "SELECT start_utc FROM ride_identity WHERE activity_id = 'i2'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(utc, Some(START));
}

/// A stored body of `sport` that lasted `elapsed` seconds.
fn timed(engine: &PersistentEngine, key: &str, start: i64, sport: &str, elapsed: i64) {
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            rusqlite::params![
                key,
                start,
                format!(r#"{{"type":"{sport}","elapsed_time":{elapsed}}}"#)
            ],
        )
        .unwrap();
}

fn lasting(mut identity: RideIdentity, elapsed: i64) -> RideIdentity {
    identity.elapsed_secs = Some(elapsed);
    identity
}

#[test]
fn an_indoor_ride_named_differently_by_two_sources_is_one_ride() {
    let engine = engine();
    body(&engine, "i1", START, "VirtualRide");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 20, "Ride")).unwrap(),
        Existing::One("i1".into())
    );
}

#[test]
fn strength_named_differently_by_two_sources_is_one_ride() {
    let engine = engine();
    body(&engine, "i1", START, "Workout");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START, "WeightTraining")).unwrap(),
        Existing::One("i1".into())
    );
}

#[test]
fn a_sport_of_another_family_is_another_ride() {
    let engine = engine();
    body(&engine, "i1", START, "Run");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START, "Ride")).unwrap(),
        Existing::Nothing
    );
}

#[test]
fn the_elapsed_time_picks_between_two_rides_of_one_family() {
    let engine = engine();
    timed(&engine, "long", START, "VirtualRide", 3_600);
    timed(&engine, "short", START + 10, "VirtualRide", 1_800);

    assert_eq!(
        existing_ride_for(&engine.db, &lasting(ride(START + 5, "Ride"), 3_590)).unwrap(),
        Existing::One("long".into())
    );
    assert_eq!(
        existing_ride_for(&engine.db, &lasting(ride(START + 5, "Ride"), 1_795)).unwrap(),
        Existing::One("short".into())
    );
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 5, "Ride")).unwrap(),
        Existing::Ambiguous(vec!["long".into(), "short".into()]),
        "an arrival with no elapsed time is not narrowed"
    );
    assert_eq!(
        existing_ride_for(&engine.db, &lasting(ride(START + 5, "Ride"), 2_700)).unwrap(),
        Existing::Ambiguous(vec!["long".into(), "short".into()]),
        "an elapsed time near neither narrows to none"
    );
}

#[test]
fn two_rides_both_near_the_elapsed_time_stay_ambiguous() {
    let engine = engine();
    timed(&engine, "a", START, "VirtualRide", 3_600);
    timed(&engine, "b", START + 10, "VirtualRide", 3_610);

    assert_eq!(
        existing_ride_for(&engine.db, &lasting(ride(START + 5, "Ride"), 3_605)).unwrap(),
        Existing::Ambiguous(vec!["a".into(), "b".into()])
    );
}

#[test]
fn the_exact_sport_wins_over_the_same_family() {
    let engine = engine();
    body(&engine, "exact", START, "Ride");
    body(&engine, "family", START + 5, "VirtualRide");

    assert_eq!(
        existing_ride_for(&engine.db, &ride(START, "Ride")).unwrap(),
        Existing::One("exact".into())
    );
}

#[test]
fn a_row_keeps_the_elapsed_time_of_its_body() {
    let engine = engine();
    timed(&engine, "i1", START, "Ride", 1_234);
    body(&engine, "i2", START + 500, "Ride");
    let elapsed = |key: &str| -> Option<i64> {
        engine
            .db
            .query_row(
                "SELECT elapsed_secs FROM ride_identity WHERE activity_id = ?1",
                [key],
                |row| row.get(0),
            )
            .unwrap()
    };
    assert_eq!(elapsed("i1"), Some(1_234));
    assert_eq!(elapsed("i2"), None);
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = '{\"type\":\"Ride\",\"elapsed_time\":99}' WHERE activity_id = 'i1'",
            [],
        )
        .unwrap();
    assert_eq!(elapsed("i1"), Some(99));
}

/// A lift this phone recorded: a body of `sport` lasting `elapsed` seconds,
/// held by a phone recording.
fn phone_lift(engine: &PersistentEngine, key: &str, start: i64, elapsed: i64) {
    timed(engine, key, start, "WeightTraining", elapsed);
    held_by_phone(engine, key, key);
}

fn held_by_phone(engine: &PersistentEngine, key: &str, recording: &str) {
    crate::persistence::ride_sources::record(
        &engine.db,
        key,
        crate::persistence::SourceKind::Phone,
        "",
        recording,
        0,
    )
    .unwrap();
}

/// 18:00 on the day the lift tests run.
const SIX_PM: i64 = 1_773_511_200;

const fn at(hours: i64, minutes: i64) -> i64 {
    SIX_PM + (hours - 18) * 3_600 + minutes * 60
}

fn lift(from: i64, to: i64, sport: &str) -> RideIdentity {
    lasting(ride(from, sport), to - from)
}

#[test]
fn a_watch_lift_started_before_the_phone_is_the_phone_lift_it_overlaps() {
    let engine = engine();
    phone_lift(
        &engine,
        "local-recording-r1",
        at(18, 3),
        at(18, 50) - at(18, 3),
    );
    let watch = lift(at(18, 0), at(18, 51), "WeightTraining");

    assert_eq!(
        existing_ride_for(&engine.db, &watch).unwrap(),
        Existing::Nothing,
        "three minutes apart is outside the start rule"
    );
    assert_eq!(
        overlapping_lift_for(&engine.db, &watch, false).unwrap(),
        Existing::One("local-recording-r1".into())
    );
    assert_eq!(
        overlapping_lift_for(&engine.db, &lift(at(18, 0), at(18, 51), "Workout"), false).unwrap(),
        Existing::One("local-recording-r1".into()),
        "a cardio workout the watch named is a lift too"
    );
}

#[test]
fn a_lift_that_overlaps_by_less_than_half_the_shorter_stays_apart() {
    let engine = engine();
    phone_lift(
        &engine,
        "local-recording-r1",
        at(18, 3),
        at(18, 50) - at(18, 3),
    );

    assert_eq!(
        overlapping_lift_for(
            &engine.db,
            &lift(at(18, 49), at(19, 40), "WeightTraining"),
            false
        )
        .unwrap(),
        Existing::Nothing
    );
}

#[test]
fn two_lifts_that_overlap_link_nothing() {
    let engine = engine();
    phone_lift(
        &engine,
        "local-recording-r1",
        at(18, 3),
        at(18, 50) - at(18, 3),
    );
    phone_lift(
        &engine,
        "local-recording-r2",
        at(18, 10),
        at(18, 45) - at(18, 10),
    );

    assert_eq!(
        overlapping_lift_for(
            &engine.db,
            &lift(at(18, 0), at(18, 51), "WeightTraining"),
            false
        )
        .unwrap(),
        Existing::Ambiguous(vec![
            "local-recording-r1".into(),
            "local-recording-r2".into()
        ])
    );
}

#[test]
fn an_overlap_pairs_only_when_one_side_is_a_phone_lift() {
    let engine = engine();
    timed(
        &engine,
        "src-garmin-9",
        at(18, 3),
        "WeightTraining",
        at(18, 50) - at(18, 3),
    );
    let watch = lift(at(18, 0), at(18, 51), "WeightTraining");

    assert_eq!(
        overlapping_lift_for(&engine.db, &watch, false).unwrap(),
        Existing::Nothing,
        "two rows from elsewhere keep the start rule"
    );
    assert_eq!(
        overlapping_lift_for(&engine.db, &watch, true).unwrap(),
        Existing::One("src-garmin-9".into()),
        "a phone lift arriving pairs with the row it overlaps"
    );
}

#[test]
fn an_endurance_ride_keeps_the_start_rule() {
    let engine = engine();
    timed(&engine, "i1", at(18, 3), "Ride", at(18, 50) - at(18, 3));
    held_by_phone(&engine, "i1", "r9");

    assert_eq!(
        overlapping_lift_for(&engine.db, &lift(at(18, 0), at(18, 51), "Ride"), true).unwrap(),
        Existing::Nothing
    );
}
