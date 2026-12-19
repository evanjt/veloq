//! Scenario: a ride arrives from one source while the library holds rows from
//! others.
//!
//! Expected behaviour: a reference already held decides first, then a
//! reference the arrival names for another source, then the ride's identity,
//! where a row holding another id of an exclusive kind is another ride; two
//! candidates place the ride nowhere and are returned.

use super::{Arrival, Placed, RideRef, find, place};
use crate::persistence::ride_identity::RideIdentity;
use crate::persistence::ride_sources;
use crate::persistence::{PersistentEngine, SourceKind};

const FILE: SourceKind = SourceKind::Files;
const GARMIN: SourceKind = SourceKind::Garmin;
const INTERVALS: SourceKind = SourceKind::Intervals;

const START: i64 = 1_773_479_000;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

/// A stored row of sport Ride starting at `start` on the wall clock, holding
/// the source `kind` calls `upstream_ref`.
fn row(engine: &PersistentEngine, key: &str, start: i64, kind: SourceKind, upstream_ref: &str) {
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            rusqlite::params![key, start, r#"{"type":"Ride"}"#],
        )
        .unwrap();
    ride_sources::record(&engine.db, key, kind, "", upstream_ref, 1).unwrap();
}

fn ride(start: i64) -> RideIdentity {
    RideIdentity {
        device_serial: None,
        created_unix: None,
        start_local: start,
        start_utc: None,
        sport: "Ride".to_string(),
        elapsed_secs: None,
    }
}

fn arriving<'a>(
    kind: SourceKind,
    upstream_ref: &'a str,
    identity: &'a RideIdentity,
) -> Arrival<'a> {
    Arrival {
        kind,
        upstream_ref,
        declared: &[],
        identity: Some(identity),
    }
}

/// Expected behaviour: a Garmin original at the start of a row that already
/// holds another Garmin id is a ride of its own.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_row_holding_another_garmin_id_is_not_matched_by_a_garmin_arrival() {
    let engine = engine();
    row(&engine, "src-file-aa", START, GARMIN, "111");
    let identity = ride(START + 5);

    let placed = place(&engine.db, &arriving(GARMIN, "222", &identity)).unwrap();

    assert_eq!(placed, Placed::New { rivals: Vec::new() });
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_copy_naming_another_garmin_id_is_not_matched_by_a_garmin_arrival() {
    let engine = engine();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('i7', ?1, ?2)",
            rusqlite::params![
                START,
                r#"{"type":"Ride","source":"GARMIN_CONNECT","external_id":"111"}"#
            ],
        )
        .unwrap();
    let identity = ride(START);

    assert_eq!(
        place(&engine.db, &arriving(GARMIN, "222", &identity)).unwrap(),
        Placed::New { rivals: Vec::new() }
    );
    assert_eq!(
        place(&engine.db, &arriving(FILE, "bb", &identity)).unwrap(),
        Placed::Same("i7".into())
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_file_of_a_ride_whose_row_holds_a_file_is_matched() {
    let engine = engine();
    row(&engine, "src-file-aa", START, FILE, "aa");
    let identity = ride(START + 20);

    let placed = place(&engine.db, &arriving(FILE, "bb", &identity)).unwrap();

    assert_eq!(placed, Placed::Same("src-file-aa".into()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_candidate_rows_place_the_ride_nowhere_and_are_returned() {
    let engine = engine();
    row(&engine, "src-file-aa", START, FILE, "aa");
    row(
        &engine,
        "src-health-connect-r1",
        START + 30,
        SourceKind::HealthConnect,
        "r1",
    );
    let identity = ride(START + 10);

    let placed = place(&engine.db, &arriving(GARMIN, "333", &identity)).unwrap();

    assert_eq!(
        placed,
        Placed::New {
            rivals: vec!["src-file-aa".into(), "src-health-connect-r1".into()]
        }
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_reference_already_held_is_held_whatever_the_identity_says() {
    let engine = engine();
    row(&engine, "src-file-aa", START, GARMIN, "444");
    row(&engine, "src-file-bb", START + 7_200, FILE, "bb");
    let elsewhere = ride(START + 7_200);

    let placed = place(&engine.db, &arriving(GARMIN, "444", &elsewhere)).unwrap();

    assert_eq!(placed, Placed::Held("src-file-aa".into()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_declared_reference_decides_before_the_identity() {
    let engine = engine();
    row(&engine, "i55", START + 3_600, INTERVALS, "i55");
    row(&engine, "src-file-aa", START, FILE, "aa");
    let identity = ride(START);
    let declared = [(INTERVALS, "i55".to_string())];

    let placed = place(
        &engine.db,
        &Arrival {
            declared: &declared,
            ..arriving(GARMIN, "555", &identity)
        },
    )
    .unwrap();

    assert_eq!(placed, Placed::Declared("i55".into()));
}

/// Scenario: a backup written before every table spelled a source one way
/// names a ride by a file holder `file`, a recording's holder and one of a
/// source this build does not know.
///
/// Expected behaviour: the two it knows read as their kinds, find the stored
/// ride and are written back with the stored words; the unknown one is left
/// out and the rest of the backup still reads.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_backed_up_reference_reads_older_source_words_and_leaves_out_an_unknown_one() {
    let engine = engine();
    row(&engine, "ride-a", START, FILE, "c0ffee");
    let reference: RideRef = serde_json::from_value(serde_json::json!({
        "holders": [
            {"kind": "sundial", "account_ref": "", "upstream_ref": "s-1"},
            {"kind": "file", "account_ref": "", "upstream_ref": "c0ffee"},
            {"kind": "health-connect", "account_ref": "", "upstream_ref": "hc-1"},
        ],
    }))
    .expect("the reference reads");

    let kinds: Vec<SourceKind> = reference.holders.iter().map(|h| h.kind).collect();
    assert_eq!(kinds, vec![FILE, SourceKind::HealthConnect]);
    assert_eq!(
        find(&engine.db, &reference).unwrap(),
        Placed::Held("ride-a".to_string())
    );
    let written = serde_json::to_value(&reference).unwrap();
    assert_eq!(written["holders"][0]["kind"], "files");
    assert_eq!(written["holders"][1]["kind"], "health_connect");
}

/// Expected behaviour: a reference whose every holder is unknown is placed by
/// its start and sport.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_reference_with_no_known_holder_is_placed_by_its_identity() {
    let engine = engine();
    row(&engine, "ride-a", START, FILE, "c0ffee");
    let reference = RideRef {
        start_local: Some(START),
        sport: Some("Ride".to_string()),
        ..RideRef::default()
    };
    assert_eq!(
        find(&engine.db, &reference).unwrap(),
        Placed::Same("ride-a".to_string())
    );
}
