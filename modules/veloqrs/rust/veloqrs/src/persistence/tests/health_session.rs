//! Scenario: a health platform's exercise session reaches the library beside
//! rides from files.
//!
//! Expected behaviour: a session and a file of the same ride, a few seconds
//! apart, are one ride in either arrival order; two sessions ten minutes apart
//! are two; a session with no route and no heart rate stores; a deletion takes
//! out the row the session made and nothing a file also holds.

use super::*;
use crate::fit_synthetic::outdoor_ride;
use crate::net::garmin::ingest::{Ingested, link_to_row, prepare_file, same_ride, settle};
use crate::persistence::origin::file_source_key;

const SOURCE: &str = "health";
/// The synthetic ride's start, 07:00:00 UTC.
const START: i64 = 1_773_471_600;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

fn session(record_id: &str, start_unix: i64) -> HealthSession {
    HealthSession {
        record_id: record_id.into(),
        kind: "BIKING".into(),
        start_unix,
        end_unix: Some(start_unix + 30),
        utc_offset_secs: Some(7_200),
        samples: (0..30)
            .map(|i| HealthSample {
                unix: start_unix + i,
                lat: Some(46.5 + i as f64 * 0.0001),
                lon: Some(7.25 + i as f64 * 0.00005),
                altitude: Some(500.0 + i as f64 * 0.5),
                heart_rate: Some(120.0 + i as f64),
                power: Some(200.0),
                speed: Some(6.0),
                cadence: Some(80.0),
                distance: Some(i as f64 * 6.0),
            })
            .collect(),
        laps: Vec::new(),
    }
}

fn bare(record_id: &str, start_unix: i64) -> HealthSession {
    HealthSession {
        samples: Vec::new(),
        ..session(record_id, start_unix)
    }
}

/// What the import does with a file: link it to the row that holds its ride,
/// else store it.
fn import_file(engine: &mut PersistentEngine, fit: &[u8]) -> Ingested {
    let key = file_source_key(fit);
    let prepared = prepare_file(&key, fit);
    if let Existing::One(row) = same_ride(engine, &prepared) {
        let digest = crate::persistence::ride_sources::file_ref(fit);
        let known_as = (crate::persistence::ride_sources::FILE, digest.as_str());
        return link_to_row(engine, &row, "file", fit, &prepared, known_as).unwrap();
    }
    settle(engine, &key, Kept::Table { source: "file" }, fit, prepared).unwrap()
}

fn rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT COUNT(*) FROM activity_bodies", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn a_session_after_a_file_of_the_same_ride_is_one_ride() {
    let mut engine = engine();
    let fit = outdoor_ride().to_fit();
    import_file(&mut engine, &fit);
    let file_key = file_source_key(&fit);

    let stored = store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();

    assert_eq!(
        stored,
        Stored::Linked {
            to: file_key.clone()
        }
    );
    assert_eq!(rows(&engine), 1);
    assert!(crate::persistence::ride_sources::holds(&engine.db, SOURCE, "rec-1").unwrap());
}

#[test]
fn a_file_after_a_session_of_the_same_ride_is_one_ride() {
    let mut engine = engine();
    let stored = store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();
    let Stored::Row { key, .. } = stored else {
        panic!("a session held nothing before it arrives: {stored:?}");
    };

    let imported = import_file(&mut engine, &outdoor_ride().to_fit());

    assert_eq!(imported, Ingested::Linked { to: key });
    assert_eq!(rows(&engine), 1);
}

#[test]
fn two_sessions_ten_minutes_apart_are_two_rides() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();
    let second = store_session(&mut engine, SOURCE, &session("rec-2", START + 600)).unwrap();

    assert!(
        matches!(
            second,
            Stored::Row {
                ambiguous: false,
                ..
            }
        ),
        "{second:?}"
    );
    assert_eq!(rows(&engine), 2);
}

#[test]
fn a_session_with_no_route_and_no_heart_rate_stores() {
    let mut engine = engine();
    let stored = store_session(&mut engine, SOURCE, &bare("rec-1", START)).unwrap();

    assert_eq!(
        stored,
        Stored::Row {
            key: "src-health-rec-1".into(),
            tracked: false,
            ambiguous: false,
        }
    );
    assert!(engine.has_stored_activity("src-health-rec-1"));
}

#[test]
fn a_session_read_twice_is_stored_once() {
    let mut engine = engine();
    let first = session("rec-1", START);
    store_session(&mut engine, SOURCE, &first).unwrap();

    assert_eq!(
        store_session(&mut engine, SOURCE, &first).unwrap(),
        Stored::AlreadyHeld
    );
    assert_eq!(rows(&engine), 1);
}

#[test]
fn a_session_with_two_candidate_rows_is_stored_and_counted_as_ambiguous() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();
    store_session(&mut engine, SOURCE, &session("rec-2", START + 100)).unwrap();
    let third = store_session(&mut engine, SOURCE, &session("rec-3", START + 50)).unwrap();

    assert!(
        matches!(
            third,
            Stored::Row {
                ambiguous: true,
                ..
            }
        ),
        "{third:?}"
    );
}

#[test]
fn an_unmapped_type_is_stored_as_a_generic_activity() {
    let mut engine = engine();
    let mut odd = session("rec-1", START);
    odd.kind = "BADMINTON_ON_STILTS".into();
    store_session(&mut engine, SOURCE, &odd).unwrap();

    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = 'src-health-rec-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(raw.contains(r#""type":"Other""#), "{raw}");
}

#[test]
fn the_type_start_and_series_are_the_rides() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();

    let raw: serde_json::Value = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = 'src-health-rec-1'",
            [],
            |r| r.get::<_, String>(0),
        )
        .map(|text| serde_json::from_str(&text).unwrap())
        .unwrap();
    assert_eq!(raw["type"], "Ride");
    assert_eq!(raw["start_date"], "2026-03-14T07:00:00Z");
    assert_eq!(raw["start_date_local"], "2026-03-14T09:00:00");
    assert_eq!(raw["elapsed_time"], 30);
    assert!(raw["average_heartrate"].as_f64().unwrap() > 120.0);
}

#[test]
fn deleting_a_session_removes_its_row() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Row
    );
    assert_eq!(rows(&engine), 0);
    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Nothing
    );
}

#[test]
fn deleting_a_session_a_file_also_holds_keeps_the_ride() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();
    import_file(&mut engine, &outdoor_ride().to_fit());

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Unlinked
    );
    assert_eq!(rows(&engine), 1);
    assert!(!crate::persistence::ride_sources::holds(&engine.db, SOURCE, "rec-1").unwrap());
}

#[test]
fn deleting_a_session_linked_into_a_file_ride_keeps_the_ride() {
    let mut engine = engine();
    import_file(&mut engine, &outdoor_ride().to_fit());
    store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Unlinked
    );
    assert_eq!(rows(&engine), 1);
}

#[test]
fn a_source_the_engine_already_uses_is_refused() {
    let mut engine = engine();
    for source in ["file", "garmin", "", "Health Connect"] {
        assert!(store_session(&mut engine, source, &session("rec-1", START)).is_err());
    }
    assert_eq!(rows(&engine), 0);
}

#[test]
fn a_type_maps_whatever_its_case_or_separators() {
    assert_eq!(sport_of("BIKING"), "Ride");
    assert_eq!(sport_of("Strength_Training"), "WeightTraining");
    assert_eq!(sport_of("running"), "Run");
    assert_eq!(sport_of(""), "Other");
}

/// One page of a synced ride of the synthetic ride's start, shifted by
/// `offset` seconds.
fn sync_ride(engine: &mut PersistentEngine, id: &str, offset: i64) {
    let local = START + 7_200 + offset;
    let stamp = |unix: i64| {
        chrono::DateTime::from_timestamp(unix, 0)
            .unwrap()
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string()
    };
    let raw = serde_json::json!({
        "id": id,
        "type": "Ride",
        "name": "Synced ride",
        "start_date_local": stamp(local),
        "start_date": format!("{}Z", stamp(START + offset)),
        "moving_time": 28,
        "elapsed_time": 30,
        "distance": 171.5,
        "icu_training_load": 61.0,
    })
    .to_string();
    let metrics = crate::net::intervals::metrics_from_body(&raw, local, id).unwrap();
    engine
        .store_synced_activity_bodies(
            "athlete",
            &[(id.to_string(), local, raw)],
            &[id.to_string()],
            vec![metrics],
        )
        .unwrap();
}

/// A recording the phone made and has not uploaded.
fn store_recording(engine: &mut PersistentEngine, key: &str) {
    let fit = outdoor_ride().to_fit();
    settle(engine, key, Kept::Nowhere, &fit, prepare_file(key, &fit)).unwrap();
}

fn keys(engine: &PersistentEngine) -> Vec<String> {
    let mut stmt = engine
        .db
        .prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
        .unwrap();
    stmt.query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn holders(engine: &PersistentEngine, key: &str) -> Vec<(String, String)> {
    let mut stmt = engine
        .db
        .prepare("SELECT kind, upstream_ref FROM ride_sources WHERE activity_id = ?1 ORDER BY kind")
        .unwrap();
    stmt.query_map([key], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// Scenario: a recording the phone made and has not uploaded, then the sync
/// brings the same ride from intervals.icu.
///
/// Expected behaviour: the recording's row takes the server id and is the only
/// row of the ride.
#[test]
fn a_synced_ride_claims_the_unuploaded_recording_of_the_same_ride() {
    let mut engine = engine();
    store_recording(&mut engine, "local-rec-1");

    sync_ride(&mut engine, "i900", 5);

    assert_eq!(keys(&engine), vec!["local-rec-1".to_string()]);
    assert_eq!(engine.intervals_id("local-rec-1").as_deref(), Some("i900"));
    assert!(
        holders(&engine, "local-rec-1").contains(&("intervals".to_string(), "i900".to_string()))
    );
}

/// Scenario: a health session, then the same ride from intervals.icu.
///
/// Expected behaviour: one row, which keeps the session's holder and gains the
/// server's.
#[test]
fn a_synced_ride_claims_the_health_session_of_the_same_ride() {
    let mut engine = engine();
    let stored = store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();
    let Stored::Row { key, .. } = stored else {
        panic!("{stored:?}");
    };

    sync_ride(&mut engine, "i901", 0);

    assert_eq!(keys(&engine), vec![key.clone()]);
    assert_eq!(engine.intervals_id(&key).as_deref(), Some("i901"));
    let held = holders(&engine, &key);
    assert!(held.contains(&(SOURCE.to_string(), "rec-1".to_string())));
    assert!(held.contains(&("intervals".to_string(), "i901".to_string())));
}

/// Expected behaviour: a ride ten minutes from the recording is a ride of its
/// own, and a recording that intervals.icu already holds is not claimed by a
/// second ride of the same start.
#[test]
fn a_synced_ride_ten_minutes_away_leaves_the_recording_alone() {
    let mut engine = engine();
    store_recording(&mut engine, "local-rec-1");

    sync_ride(&mut engine, "i902", 600);

    assert_eq!(
        keys(&engine),
        vec!["i902".to_string(), "local-rec-1".to_string()]
    );
    assert_eq!(engine.intervals_id("local-rec-1"), None);
}

#[test]
fn a_recording_already_holding_a_server_id_is_not_claimed_again() {
    let mut engine = engine();
    store_recording(&mut engine, "local-rec-1");
    sync_ride(&mut engine, "i903", 0);

    sync_ride(&mut engine, "i904", 0);

    assert_eq!(
        keys(&engine),
        vec!["i904".to_string(), "local-rec-1".to_string()]
    );
    assert_eq!(engine.intervals_id("local-rec-1").as_deref(), Some("i903"));
}

/// Expected behaviour: two unuploaded recordings of one start are ambiguous, so
/// the synced ride is stored on its own.
#[test]
fn a_synced_ride_matching_two_recordings_is_stored_on_its_own() {
    let mut engine = engine();
    store_recording(&mut engine, "local-rec-1");
    store_recording(&mut engine, "local-rec-2");

    sync_ride(&mut engine, "i905", 0);

    assert!(
        keys(&engine).contains(&"i905".to_string()),
        "{:?}",
        keys(&engine)
    );
    assert_eq!(engine.intervals_id("local-rec-1"), None);
    assert_eq!(engine.intervals_id("local-rec-2"), None);
}
