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
        multisport: false,
        distance_m: None,
        zone_inferred: false,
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
fn a_phone_lift_never_pairs_with_a_row_holding_another_phone_lift() {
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
            &lift(at(18, 10), at(18, 45), "WeightTraining"),
            true
        )
        .unwrap(),
        Existing::Nothing,
        "two lifts the phone recorded stay two"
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

#[test]
fn rows_running_at_once_in_one_sport_family_are_one_outing() {
    let engine = engine();
    for key in ["copy_a", "copy_b", "later"] {
        body(&engine, key, 0, "Run");
    }
    let span = |key: &str, start: i64, elapsed: i64| {
        engine
            .db
            .execute(
                "UPDATE ride_identity SET start_local = ?2, start_utc = NULL, elapsed_secs = ?3
                 WHERE activity_id = ?1",
                rusqlite::params![key, start, elapsed],
            )
            .unwrap();
    };
    span("copy_a", 100_000, 3000);
    span("copy_b", 100_000, 3000);
    span("later", 200_000, 3000);
    let outings = super::outings_among(&engine.db, ["copy_a", "copy_b", "later", "unknown"]);
    assert_eq!(outings.key("copy_b"), outings.key("copy_a"));
    assert_ne!(outings.key("later"), outings.key("copy_a"));
    assert_eq!(outings.key("unknown"), "unknown");
}

fn multisport(mut identity: RideIdentity) -> RideIdentity {
    identity.multisport = true;
    identity
}

/// Scenario: a triathlon file typed `Other` arrives where a swim leg starts at
/// the same second, and then where another multisport row does.
///
/// Expected behaviour: it never matches the single-sport row, whatever that
/// row's sport, and a single-sport arrival never matches the multisport row.
/// It matches a multisport row at the same start.
#[test]
fn a_multisport_identity_matches_only_a_multisport_row() {
    let engine = engine();
    body(&engine, "swim", START, "Swim");
    body(&engine, "unnamed", START, "Other");

    for sport in ["Other", "Swim"] {
        assert_eq!(
            existing_ride_for(&engine.db, &multisport(ride(START, sport))).unwrap(),
            Existing::Nothing,
            "{sport}"
        );
    }

    body(&engine, "race", START + 5, "Other");
    record(&engine.db, "race", &multisport(ride(START + 5, "Other"))).unwrap();
    assert_eq!(
        existing_ride_for(&engine.db, &multisport(ride(START, "Other"))).unwrap(),
        Existing::One("race".into())
    );
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 5, "Other")).unwrap(),
        Existing::One("unnamed".into()),
        "a file that names no sport keeps the unnamed rule and skips the race row"
    );
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 5, "Swim")).unwrap(),
        Existing::One("swim".into())
    );
}

/// Scenario: a multisport file whose legs are stored singly.
///
/// Expected behaviour: the single-sport rows that start inside its span are
/// its legs; a row after the span, and a multisport row, are not.
#[test]
fn the_legs_of_a_multisport_ride_are_the_single_sport_rows_inside_its_span() {
    let engine = engine();
    body(&engine, "swim", START, "Swim");
    body(&engine, "run", START + 5_600, "Run");
    body(&engine, "later", START + 9_000, "Run");
    body(&engine, "race", START, "Other");
    record(&engine.db, "race", &multisport(ride(START, "Other"))).unwrap();
    let mut arrival = multisport(ride(START, "Other"));
    arrival.elapsed_secs = Some(7_000);

    assert_eq!(
        super::legs_within(&engine.db, &arrival).unwrap(),
        vec!["run".to_string(), "swim".to_string()]
    );
    arrival.multisport = false;
    assert!(super::legs_within(&engine.db, &arrival).unwrap().is_empty());
}

/// A stored leg: its sport, when it started, how long it lasted and, when its
/// source gave one, how far it went.
fn leg(
    engine: &PersistentEngine,
    key: &str,
    start: i64,
    sport: &str,
    secs: i64,
    metres: Option<f64>,
) {
    let mut raw = serde_json::json!({ "type": sport, "elapsed_time": secs });
    if let Some(metres) = metres {
        raw["distance"] = serde_json::json!(metres);
    }
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            rusqlite::params![key, start, raw.to_string()],
        )
        .unwrap();
}

/// A multisport arrival that started at `START`, lasted `secs` and went
/// `metres`, when it says.
fn race(secs: i64, metres: Option<f64>) -> RideIdentity {
    let mut identity = multisport(lasting(ride(START, "Other"), secs));
    identity.distance_m = metres;
    identity
}

/// Scenario: a triathlon's legs are stored singly, each with its distance,
/// and the watch's one file for the race arrives, its legs' distances summed.
///
/// Expected behaviour: the legs cover the race when their distances sum to
/// within 5 % of its own, and the leg that started first is named, whatever
/// its key; short of that, or with a leg missing, nothing covers it, and an
/// arrival that is not multisport is covered by nothing.
#[test]
fn the_legs_cover_a_race_when_their_distances_sum_to_its_own() {
    let engine = engine();
    leg(&engine, "z-swim", START, "Swim", 1_800, Some(1_500.0));
    leg(
        &engine,
        "a-ride",
        START + 1_900,
        "Ride",
        3_500,
        Some(40_000.0),
    );
    leg(
        &engine,
        "m-run",
        START + 5_500,
        "Run",
        1_700,
        Some(10_000.0),
    );
    leg(
        &engine,
        "after",
        START + 9_000,
        "Run",
        1_700,
        Some(10_000.0),
    );

    for (metres, covered) in [
        (51_500.0, true),
        (53_000.0, true),
        (50_000.0, true),
        (54_500.0, false),
        (48_500.0, false),
        (100_000.0, false),
    ] {
        assert_eq!(
            super::covering_first_leg(&engine.db, &race(7_000, Some(metres))).unwrap(),
            covered.then(|| "z-swim".to_string()),
            "a race of {metres} m"
        );
    }
    let mut single = race(7_000, Some(51_500.0));
    single.multisport = false;
    assert_eq!(
        super::covering_first_leg(&engine.db, &single).unwrap(),
        None
    );
    assert_eq!(
        super::covering_first_leg(&engine.db, &race(1_000, Some(51_500.0))).unwrap(),
        None,
        "a race too short to hold the later legs is covered by the swim alone, which falls short"
    );
}

/// Scenario: a triathlon's legs are stored singly, one of them with no
/// distance, or the race file says none.
///
/// Expected behaviour: the legs' elapsed times are summed against the race's
/// instead, within the same 5 %; a leg or race with neither is covered by
/// nothing.
#[test]
fn the_legs_cover_a_race_by_time_when_a_side_has_no_distance() {
    let bare = engine();
    let engine = engine();
    leg(&engine, "swim", START, "Swim", 1_800, None);
    leg(
        &engine,
        "ride",
        START + 1_900,
        "Ride",
        3_500,
        Some(40_000.0),
    );
    leg(&engine, "run", START + 5_500, "Run", 1_700, Some(10_000.0));

    for (secs, covered) in [(7_000, true), (7_300, true), (7_400, false)] {
        assert_eq!(
            super::covering_first_leg(&engine.db, &race(secs, Some(51_500.0))).unwrap(),
            covered.then(|| "swim".to_string()),
            "a race of {secs} s"
        );
    }

    leg(&bare, "swim", START, "Swim", 1_800, Some(1_500.0));
    leg(&bare, "ride", START + 1_900, "Ride", 3_500, Some(40_000.0));
    leg(&bare, "run", START + 5_500, "Run", 1_700, Some(10_000.0));
    assert_eq!(
        super::covering_first_leg(&bare.db, &race(7_000, None)).unwrap(),
        Some("swim".to_string()),
        "a race file with no distance is held to its time"
    );
    assert_eq!(
        super::covering_first_leg(&bare.db, &race(9_000, None)).unwrap(),
        None
    );
}

/// Scenario: a triathlon file was stored as a row of its own before its legs,
/// and the legs then arrive one at a time.
///
/// Expected behaviour: the stored race is covered only once its last leg is
/// held, and then names its first leg.
#[test]
fn a_stored_race_is_covered_once_its_last_leg_lands() {
    let engine = engine();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('race', ?1, ?2)",
            rusqlite::params![
                START,
                r#"{"type":"Other","elapsed_time":7000,"distance":51500.0}"#
            ],
        )
        .unwrap();
    record(&engine.db, "race", &race(7_000, Some(51_500.0))).unwrap();

    leg(&engine, "swim", START, "Swim", 1_800, Some(1_500.0));
    leg(
        &engine,
        "ride",
        START + 1_900,
        "Ride",
        3_500,
        Some(40_000.0),
    );
    assert!(super::covered_races(&engine.db).unwrap().is_empty());
    leg(&engine, "run", START + 5_500, "Run", 1_700, Some(10_000.0));
    assert_eq!(
        super::covered_races(&engine.db).unwrap(),
        vec![("race".to_string(), "swim".to_string())]
    );
}

/// Scenario: a library stored before the mark existed holds a triathlon file
/// and a plain ride file, each kept as an original and typed `Other` and `Ride`.
///
/// Expected behaviour: the pass marks the triathlon only, reads each row once,
/// and the marked row then matches a multisport arrival and no other.
#[test]
fn a_stored_multisport_original_is_marked_once() {
    use crate::fit::synthetic::{Leg, outdoor_ride};
    use crate::persistence::{SourceKind, originals::keep_original};

    let engine = engine();
    let mut race = outdoor_ride();
    race.legs.push(Leg {
        sport: 1,
        sub_sport: 0,
        totals: race.totals.clone(),
    });
    body(&engine, "race", START, "Other");
    body(&engine, "plain", START + 3_600, "Other");
    for (key, fit) in [("race", race.to_fit()), ("plain", outdoor_ride().to_fit())] {
        keep_original(&engine.db, key, SourceKind::Files, "fit", &fit, 5).unwrap();
    }

    assert_eq!(super::mark_multisport_originals(&engine.db).unwrap(), 1);
    assert_eq!(super::mark_multisport_originals(&engine.db).unwrap(), 0);
    assert_eq!(
        existing_ride_for(&engine.db, &multisport(ride(START, "Other"))).unwrap(),
        Existing::One("race".into())
    );
    assert_eq!(
        existing_ride_for(&engine.db, &ride(START + 3_600, "Other")).unwrap(),
        Existing::One("plain".into())
    );
}

/// Scenario: a restore wrote the rows of a triathlon file, a plain ride file and
/// a ride with no file, each with no mark, and put the files back.
///
/// Expected behaviour: settling marks the triathlon and unmarks the other two,
/// and a row already marked keeps its mark.
#[test]
fn a_restored_row_is_marked_from_its_original_or_unmarked() {
    use crate::fit::synthetic::{Leg, outdoor_ride};
    use crate::persistence::{SourceKind, originals::keep_original};

    let engine = engine();
    let mut race = outdoor_ride();
    race.legs.push(Leg {
        sport: 1,
        sub_sport: 0,
        totals: race.totals.clone(),
    });
    body(&engine, "race", START, "Other");
    body(&engine, "plain", START + 3_600, "Other");
    body(&engine, "bare", START + 7_200, "Ride");
    body(&engine, "set", START + 10_800, "Other");
    keep_original(
        &engine.db,
        "race",
        SourceKind::Files,
        "fit",
        &race.to_fit(),
        5,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "plain",
        SourceKind::Files,
        "fit",
        &outdoor_ride().to_fit(),
        5,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "set",
        SourceKind::Files,
        "fit",
        &race.to_fit(),
        5,
    )
    .unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_identity SET multisport = 0 WHERE activity_id = 'set'",
            [],
        )
        .unwrap();

    for key in ["race", "plain", "bare", "set"] {
        super::settle_multisport(&engine.db, key).unwrap();
    }
    let marks: Vec<(String, Option<i64>)> = engine
        .db
        .prepare("SELECT activity_id, multisport FROM ride_identity ORDER BY activity_id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        marks,
        vec![
            ("bare".into(), Some(0)),
            ("plain".into(), Some(0)),
            ("race".into(), Some(1)),
            ("set".into(), Some(0)),
        ]
    );
}

fn recorded(engine: &PersistentEngine, id: &str, engine_key: Option<&str>, start_ms: i64) {
    engine
        .db
        .execute(
            "INSERT INTO recordings (id, fit_path, activity_type, name, start_time,
                 duration_seconds, distance_meters, created_at, engine_activity_id)
             VALUES (?1, '', 'Ride', 'r', ?2, 3600, 20000.0, ?2, ?3)",
            rusqlite::params![id, start_ms, engine_key],
        )
        .unwrap();
}

fn utc_of(engine: &PersistentEngine, key: &str) -> Option<i64> {
    engine
        .db
        .query_row(
            "SELECT start_utc FROM ride_identity WHERE activity_id = ?1",
            [key],
            |row| row.get(0),
        )
        .unwrap()
}

/// Scenario: a library holds phone recordings saved before the body carried a
/// `start_date`, one under its provisional key and one under an engine key,
/// beside a synced row, a row no recording names and a recording whose row
/// already has a UTC start.
///
/// Expected behaviour: the pass gives each recorded row the recording's start
/// as a UTC instant, leaves every other row as it was, and a second pass
/// changes nothing.
#[test]
fn a_phone_recorded_row_takes_its_utc_start_from_its_recording() {
    let engine = engine();
    body(&engine, "local-recording-r1", START + 7_200, "Ride");
    body(&engine, "i77", START + 7_200, "Ride");
    body(&engine, "other", START, "Ride");
    synced(&engine, "dated", START, 3_600, "Ride");
    recorded(&engine, "r1", None, START * 1_000);
    recorded(&engine, "r2", Some("i77"), (START + 5) * 1_000);
    recorded(&engine, "r3", Some("dated"), (START + 99) * 1_000);

    assert_eq!(super::backfill_recording_starts(&engine.db).unwrap(), 2);
    assert_eq!(utc_of(&engine, "local-recording-r1"), Some(START));
    assert_eq!(utc_of(&engine, "i77"), Some(START + 5));
    assert_eq!(utc_of(&engine, "other"), None);
    assert_eq!(utc_of(&engine, "dated"), Some(START));
    assert_eq!(super::backfill_recording_starts(&engine.db).unwrap(), 0);
}

/// Scenario: a row with no UTC start holds a 45 minute ride at 07:00, and an arrival
/// of the same length whose zone is known starts eleven hours later on its own clock.
///
/// Expected behaviour: the arrival names no rival, since its own wall clock is the one
/// to compare. An arrival stamped in UTC, whose zone is open, still names the row
/// when the gap is a whole number of hours.
#[test]
fn an_arrival_with_a_known_zone_has_no_zoned_rivals() {
    let engine = engine();
    timed(&engine, "held", START, "Ride", 2_700);
    let utc_arrival = lasting(
        at_utc(ride(START + 11 * 3_600, "Ride"), START + 11 * 3_600),
        2_700,
    );
    assert_eq!(
        super::zoned_rivals(&engine.db, &utc_arrival).unwrap(),
        vec!["held".to_string()]
    );
    let zoned_arrival = lasting(
        at_utc(ride(START + 18 * 3_600, "Ride"), START + 11 * 3_600),
        2_700,
    );
    assert!(
        super::zoned_rivals(&engine.db, &zoned_arrival)
            .unwrap()
            .is_empty()
    );
}

/// Scenario: a row with no UTC start holds a 45 minute ride at 07:00, and an arrival of the
/// same length stamped in UTC eleven hours later has had its wall clock guessed from the
/// phone's zone, ten hours ahead.
///
/// Expected behaviour: the guess does not close the zone, so the row is still named as a
/// rival. The same arrival whose source gave that wall clock names none.
#[test]
fn an_arrival_whose_zone_was_guessed_still_has_zoned_rivals() {
    let engine = engine();
    timed(&engine, "held", START, "Ride", 2_700);
    let guessed = RideIdentity {
        zone_inferred: true,
        ..lasting(
            at_utc(ride(START + 21 * 3_600, "Ride"), START + 11 * 3_600),
            2_700,
        )
    };
    assert_eq!(
        super::zoned_rivals(&engine.db, &guessed).unwrap(),
        vec!["held".to_string()]
    );
    let given = RideIdentity {
        zone_inferred: false,
        ..guessed
    };
    assert!(super::zoned_rivals(&engine.db, &given).unwrap().is_empty());
}
