//! Scenario: a health platform's exercise session reaches the library beside
//! rides from files.
//!
//! Expected behaviour: a session and a file of the same ride, a few seconds
//! apart, are one ride in either arrival order; two sessions ten minutes apart
//! are two; a session with no route and no heart rate stores; a deletion takes
//! out the row the session made and nothing a file also holds.

use super::*;
use crate::fit::synthetic::outdoor_ride;
use crate::net::garmin::ingest::{Ingested, link_to_row, place_file, prepare_file, settle};
use crate::persistence::SourceKind;
use crate::persistence::origin::file_source_key;

const SOURCE: SourceKind = SourceKind::HealthConnect;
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
        ..HealthSession::default()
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
    let digest = crate::persistence::ride_sources::file_ref(fit);
    let file = crate::persistence::SourceKind::Files;
    if let Placed::Held(row) | Placed::Same(row) = place_file(engine, &prepared, file, &digest, &[])
    {
        return link_to_row(engine, &row, file, fit, &prepared, (file, digest.as_str())).unwrap();
    }
    settle(
        engine,
        &key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        fit,
        prepared,
    )
    .unwrap()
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
    assert!(crate::persistence::ride_sources::holds(&engine.db, SOURCE, "", "rec-1").unwrap());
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
            key: "src-health-connect-rec-1".into(),
            tracked: false,
            ambiguous: false,
        }
    );
    assert!(engine.has_stored_activity("src-health-connect-rec-1"));
}

/// Scenario: a session holds power and no route and no distance readings.
///
/// Expected behaviour: no distance series is stored, so a chart of the ride
/// runs on its clock.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_with_no_route_or_distance_stores_no_distance_series() {
    let mut engine = engine();
    let read = HealthSession {
        record_id: "rec-1".into(),
        kind: "BIKING".into(),
        start_unix: START,
        power: (0..30)
            .map(|i| HealthReading {
                start_ms: (START + i) * 1000,
                end_ms: None,
                value: 200.0,
            })
            .collect(),
        ..HealthSession::default()
    };
    let Stored::Row { key, .. } = store_session(&mut engine, SOURCE, &read).unwrap() else {
        panic!("a session held nothing before it arrives");
    };

    let kinds = engine.stored_stream_kinds(&key).unwrap();
    assert!(kinds.iter().any(|k| k == "watts"), "{kinds:?}");
    assert!(!kinds.iter().any(|k| k == "distance"), "{kinds:?}");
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

/// A session whose series arrive apart: two heart rates inside one second, a
/// location at a half second with its accuracies, and values that carry digits.
fn apart(record_id: &str, start_unix: i64) -> HealthSession {
    let ms = start_unix * 1000;
    HealthSession {
        record_id: record_id.into(),
        kind: "BIKING".into(),
        start_unix,
        end_unix: Some(start_unix + 30),
        utc_offset_secs: Some(7_200),
        end_utc_offset_secs: Some(3_600),
        writing_app: Some("com.example.recorder".into()),
        device: Some(HealthDevice {
            manufacturer: Some("Acme".into()),
            model: Some("R1".into()),
            kind: None,
        }),
        route: vec![
            HealthRoutePoint {
                time_ms: ms + 500,
                lat: 46.5,
                lon: 7.25,
                altitude: Some(500.0 + 0.1 + 0.2),
                horizontal_accuracy: Some(3.5),
                vertical_accuracy: Some(0.1 + 0.2),
                speed: Some(5.5),
                course: Some(91.25),
                ..HealthRoutePoint::default()
            },
            HealthRoutePoint {
                time_ms: ms + 2_000,
                lat: 46.5001,
                lon: 7.2501,
                speed: Some(5.0),
                ..HealthRoutePoint::default()
            },
        ],
        heart_rate: vec![
            HealthReading {
                start_ms: ms + 100,
                end_ms: Some(ms + 400),
                value: 120.0,
            },
            HealthReading {
                start_ms: ms + 700,
                end_ms: None,
                value: 0.1 + 0.2,
            },
        ],
        speed: vec![HealthReading {
            start_ms: ms + 2_000,
            end_ms: None,
            value: 6.0,
        }],
        cadence: vec![HealthCadenceReading {
            start_ms: ms,
            end_ms: Some(ms + 1_000),
            value: 80.0,
            record_type: Some("CyclingPedalingCadence".into()),
        }],
        distance: vec![
            HealthDistance {
                start_ms: ms,
                end_ms: ms + 1_000,
                metres: 4.0,
            },
            HealthDistance {
                start_ms: ms + 1_000,
                end_ms: ms + 2_500,
                metres: 3.0,
            },
        ],
        laps: vec![HealthLap {
            start_unix,
            elapsed_secs: 30.0,
            distance: None,
            start_ms: Some(ms),
            end_ms: Some(ms + 30_000),
        }],
        ..HealthSession::default()
    }
}

fn original_text(engine: &PersistentEngine, key: &str) -> Option<String> {
    crate::persistence::originals::original_of(&engine.db, key)
        .unwrap()
        .map(|bytes| String::from_utf8(bytes).unwrap())
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_join_puts_each_reading_on_its_second() {
    let samples = join(&apart("rec-1", START));
    let at = |offset: i64| samples.iter().find(|s| s.unix == START + offset).unwrap();

    assert_eq!(
        at(0).heart_rate,
        Some(0.1 + 0.2),
        "the later reading wins a second"
    );
    assert_eq!(at(0).lat, Some(46.5), "a half second floors");
    assert_eq!(at(0).cadence, Some(80.0));
    assert_eq!(
        at(0).speed,
        Some(5.5),
        "a location's speed where no series covers it"
    );
    assert_eq!(
        at(1).distance,
        Some(4.0),
        "a sum lands on the second it ends"
    );
    assert_eq!(at(2).distance, Some(7.0));
    assert_eq!(
        at(2).speed,
        Some(6.0),
        "a speed series beats a location's speed"
    );
    assert!(samples.windows(2).all(|pair| pair[0].unix < pair[1].unix));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_with_series_apart_keeps_its_text_as_the_original() {
    let mut engine = engine();
    let read = apart("rec-1", START);
    let Stored::Row { key, .. } = store_session(&mut engine, SOURCE, &read).unwrap() else {
        panic!("a session held nothing before it arrives");
    };

    let text = original_text(&engine, &key).expect("the session as read is kept");
    let back: HealthSession = serde_json::from_str(&text).unwrap();
    assert_eq!(back, read);
    let bits = |s: &HealthSession| {
        s.heart_rate
            .iter()
            .map(|r| r.value.to_bits())
            .collect::<Vec<_>>()
    };
    assert_eq!(bits(&back), bits(&read));
    let format: String = engine
        .db
        .query_row(
            "SELECT format FROM ride_originals WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(format, "health");
    assert_eq!(text, canonical_text(&read).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_with_series_apart_stores_the_joined_samples() {
    let mut engine = engine();
    let read = apart("rec-1", START);
    let Stored::Row { key, tracked, .. } = store_session(&mut engine, SOURCE, &read).unwrap()
    else {
        panic!("a session held nothing before it arrives");
    };
    assert!(tracked, "the route is stored as the ride's track");
    let joined = HealthSession {
        route: Vec::new(),
        heart_rate: Vec::new(),
        speed: Vec::new(),
        cadence: Vec::new(),
        distance: Vec::new(),
        samples: join(&read),
        ..read.clone()
    };
    let mut other = self::engine();
    store_session(&mut other, SOURCE, &joined).unwrap();

    let streams = |e: &PersistentEngine| -> String {
        e.db.query_row(
            "SELECT COUNT(*) || ':' || COALESCE(SUM(length(data)), 0) FROM activity_streams WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(streams(&engine), streams(&other));
    assert!(
        original_text(&other, &key).is_none(),
        "the joined shape keeps no original"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_same_session_stored_twice_keeps_one_original() {
    let mut engine = engine();
    let read = apart("rec-1", START);
    store_session(&mut engine, SOURCE, &read).unwrap();
    store_session(&mut engine, SOURCE, &read).unwrap();

    let held: i64 = engine
        .db
        .query_row(
            "SELECT (SELECT COUNT(*) FROM ride_originals) + (SELECT COUNT(*) FROM ride_original_extras)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(held, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_stored_joined_gains_its_original_when_read_again_with_series() {
    let mut engine = engine();
    let read = apart("rec-1", START);
    let joined = HealthSession {
        route: Vec::new(),
        heart_rate: Vec::new(),
        speed: Vec::new(),
        cadence: Vec::new(),
        distance: Vec::new(),
        samples: join(&read),
        ..read.clone()
    };
    let Stored::Row { key, .. } = store_session(&mut engine, SOURCE, &joined).unwrap() else {
        panic!("a session held nothing before it arrives");
    };
    assert!(original_text(&engine, &key).is_none());

    assert_eq!(
        store_session(&mut engine, SOURCE, &read).unwrap(),
        Stored::AlreadyHeld
    );

    assert_eq!(original_text(&engine, &key), canonical_text(&read));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_linked_into_a_file_ride_offers_its_text_beside_the_file() {
    let mut engine = engine();
    let fit = outdoor_ride().to_fit();
    import_file(&mut engine, &fit);
    let file_key = file_source_key(&fit);
    let read = apart("rec-1", START + 10);

    store_session(&mut engine, SOURCE, &read).unwrap();

    let extra: Option<String> = engine
        .db
        .query_row(
            "SELECT format FROM ride_original_extras WHERE activity_id = ?1",
            [&file_key],
            |r| r.get(0),
        )
        .ok();
    assert_eq!(extra.as_deref(), Some("health"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn deleting_a_session_removes_its_original() {
    let mut engine = engine();
    let Stored::Row { key, .. } =
        store_session(&mut engine, SOURCE, &apart("rec-1", START)).unwrap()
    else {
        panic!("a session held nothing before it arrives");
    };

    remove_session(&mut engine, SOURCE, "rec-1").unwrap();

    assert!(original_text(&engine, &key).is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_with_a_value_json_cannot_carry_keeps_no_original() {
    let mut engine = engine();
    let mut read = apart("rec-1", START);
    read.heart_rate[0].value = f64::NAN;
    let Stored::Row { key, .. } = store_session(&mut engine, SOURCE, &read).unwrap() else {
        panic!("a session held nothing before it arrives");
    };

    assert!(original_text(&engine, &key).is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_in_the_joined_shape_stores_a_row_and_no_original() {
    let mut engine = engine();
    let Stored::Row { key, .. } =
        store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap()
    else {
        panic!("a session held nothing before it arrives");
    };

    assert_eq!(rows(&engine), 1);
    assert!(original_text(&engine, &key).is_none());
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
            "SELECT raw FROM activity_bodies WHERE activity_id = 'src-health-connect-rec-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(raw.contains(r#""type":"Other""#), "{raw}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_lap_with_times_and_no_distance_gets_what_the_series_covered_across_it() {
    let session = apart("rec-lap", START);
    let ms = START * 1000;
    let mut halved = session.clone();
    halved.laps = vec![
        HealthLap {
            start_unix: START + 1,
            elapsed_secs: 29.0,
            distance: None,
            start_ms: Some(ms + 1_000),
            end_ms: Some(ms + 30_000),
        },
        HealthLap {
            start_unix: START,
            elapsed_secs: 1.0,
            distance: Some(99.0),
            start_ms: Some(ms),
            end_ms: Some(ms + 1_000),
        },
        HealthLap {
            start_unix: START,
            elapsed_secs: 30.0,
            distance: None,
            start_ms: None,
            end_ms: None,
        },
    ];

    let whole = activity_of(&session).laps;
    assert_eq!(whole[0].distance, Some(7.0));

    let laps = activity_of(&halved).laps;
    assert_eq!(laps[0].distance, Some(3.0));
    assert_eq!(laps[1].distance, Some(99.0));
    assert_eq!(laps[2].distance, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_location_with_a_negative_vertical_accuracy_gives_no_altitude() {
    let ms = START * 1000;
    let point = |time_ms, vertical_accuracy| HealthRoutePoint {
        time_ms,
        lat: 46.5,
        lon: 7.25,
        altitude: Some(500.0),
        vertical_accuracy,
        ..HealthRoutePoint::default()
    };
    let session = HealthSession {
        route: vec![
            point(ms, Some(-1.0)),
            point(ms + 1_000, Some(0.0)),
            point(ms + 2_000, None),
        ],
        ..HealthSession::default()
    };
    let altitudes: Vec<Option<f64>> = join(&session).iter().map(|s| s.altitude).collect();
    assert_eq!(altitudes, vec![None, Some(500.0), Some(500.0)]);
}

#[test]
fn the_type_start_and_series_are_the_rides() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();

    let raw: serde_json::Value = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = 'src-health-connect-rec-1'",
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
    assert!(!crate::persistence::ride_sources::holds(&engine.db, SOURCE, "", "rec-1").unwrap());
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_source_that_is_not_a_health_store_is_refused() {
    let mut engine = engine();
    for source in [
        SourceKind::Files,
        SourceKind::Garmin,
        SourceKind::Intervals,
        SourceKind::Phone,
    ] {
        assert!(store_session(&mut engine, source, &session("rec-1", START)).is_err());
        assert!(remove_session(&mut engine, source, "rec-1").is_err());
    }
    assert_eq!(rows(&engine), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_health_store_keys_its_sessions_by_the_word_keys_were_minted_with() {
    let mut engine = engine();
    let stored = store_session(
        &mut engine,
        SourceKind::AppleHealth,
        &session("rec-9", START),
    )
    .unwrap();
    assert!(
        matches!(&stored, Stored::Row { key, .. } if key == "src-apple-health-rec-9"),
        "{stored:?}"
    );
    assert_eq!(
        key_of(SourceKind::HealthConnect, "rec-1"),
        "src-health-connect-rec-1"
    );
    let kinds: Vec<String> = engine
        .db
        .prepare("SELECT kind FROM ride_sources WHERE upstream_ref = 'rec-9'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(kinds, vec!["apple_health".to_string()]);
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
    settle(
        engine,
        key,
        Kept::Nowhere {
            source: crate::persistence::SourceKind::Phone,
        },
        &fit,
        prepare_file(key, &fit),
    )
    .unwrap();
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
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
    assert_eq!(
        crate::persistence::screens::pooled::activity_detail_data(&engine.db, &key, 1).provenance,
        crate::persistence::SourceKind::HealthConnect,
        "the ride screen names the store that recorded it"
    );
}

/// Expected behaviour: a ride ten minutes from the recording is a ride of its
/// own, and a recording that intervals.icu already holds is not claimed by a
/// second ride of the same start.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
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

/// A Garmin original of the synthetic ride, pulled from Garmin's list.
fn garmin_original(engine: &mut PersistentEngine, garmin_id: i64) -> Ingested {
    let listed: crate::net::garmin::wire::ListedActivity =
        serde_json::from_value(serde_json::json!({
            "activityId": garmin_id,
            "activityName": "Lake loop",
            "startTimeLocal": "2026-03-14 09:00:00",
            "startTimeGMT": "2026-03-14 07:00:00",
            "activityType": {"typeKey": "cycling"},
        }))
        .unwrap();
    crate::net::garmin::ingest::ingest_into(engine, false, &listed, &outdoor_ride().to_fit())
        .unwrap()
}

/// Scenario: a health session, then the Garmin original of the same ride.
///
/// Expected behaviour: one row, the session's, holding both sources, so the
/// ride's load is counted once.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_original_after_a_session_of_the_same_ride_is_one_ride() {
    let mut engine = engine();
    let stored = store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();
    let Stored::Row { key, .. } = stored else {
        panic!("{stored:?}");
    };

    let ingested = garmin_original(&mut engine, 4_242);

    assert_eq!(ingested, Ingested::Linked { to: key.clone() });
    assert_eq!(keys(&engine), vec![key.clone()]);
    let held = holders(&engine, &key);
    assert!(held.contains(&(SOURCE.to_string(), "rec-1".to_string())));
    assert!(held.contains(&("garmin".to_string(), "4242".to_string())));
}

/// Scenario: a recording the phone made and has not uploaded, then the Garmin
/// original of the same ride.
///
/// Expected behaviour: one row, under the recording's key.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_original_after_an_unuploaded_recording_of_the_same_ride_is_one_ride() {
    let mut engine = engine();
    store_recording(&mut engine, "local-rec-1");

    let ingested = garmin_original(&mut engine, 4_243);

    assert_eq!(
        ingested,
        Ingested::Linked {
            to: "local-rec-1".into()
        }
    );
    assert_eq!(keys(&engine), vec!["local-rec-1".to_string()]);
    assert!(holders(&engine, "local-rec-1").contains(&("garmin".to_string(), "4243".to_string())));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_original_ten_minutes_from_a_session_is_a_ride_of_its_own() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START + 600)).unwrap();

    let ingested = garmin_original(&mut engine, 4_244);

    assert!(matches!(ingested, Ingested::Stored { .. }), "{ingested:?}");
    assert_eq!(
        keys(&engine),
        vec![
            "src-garmin-4244".to_string(),
            "src-health-connect-rec-1".to_string()
        ]
    );
}

fn heart_rate_curve(engine: &PersistentEngine, key: &str) -> Vec<f32> {
    let blob: Vec<u8> = engine
        .db
        .query_row(
            "SELECT points FROM activity_curves WHERE activity_id = ?1 AND kind = 'hr'",
            [key],
            |r| r.get(0),
        )
        .unwrap();
    crate::persistence::codec::deserialize(&blob).unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ten_second_session_gives_one_heart_rate_curve_however_it_is_worked_out() {
    let mut engine = engine();
    let mut sparse = session("rec-sparse", START);
    sparse.samples = (0..60)
        .map(|i| HealthSample {
            unix: START + i * 10,
            lat: Some(46.5 + i as f64 * 0.0001),
            lon: Some(7.25),
            altitude: Some(500.0 + i as f64),
            heart_rate: Some(120.0 + (i % 30) as f64),
            ..Default::default()
        })
        .collect();
    sparse.end_unix = Some(START + 600);
    let Stored::Row { key, .. } = store_session(&mut engine, SOURCE, &sparse).unwrap() else {
        panic!("the session did not store as a ride");
    };
    let at_store = heart_rate_curve(&engine, &key);
    let five_minutes = crate::persistence::fitness::curves_local::POWER_DURATIONS
        .iter()
        .position(|d| *d == 300)
        .unwrap();
    assert!(
        at_store[five_minutes] > 0.0,
        "ten-second readings hold a five-minute figure: {at_store:?}"
    );

    engine
        .db
        .execute("DELETE FROM activity_curves WHERE kind = 'hr'", [])
        .unwrap();
    crate::persistence::fitness::curves_local::summarise_streamed(&engine.db, &key).unwrap();

    assert_eq!(heart_rate_curve(&engine, &key), at_store);
}

/// A session whose series arrive apart, with a route long enough to draw.
fn routed(record_id: &str, start_unix: i64) -> HealthSession {
    let route = (0..30)
        .map(|i| HealthRoutePoint {
            time_ms: (start_unix + i) * 1000,
            lat: 46.5 + i as f64 * 0.0001,
            lon: 7.25 + i as f64 * 0.00005,
            ..HealthRoutePoint::default()
        })
        .collect();
    HealthSession {
        route,
        ..apart(record_id, start_unix)
    }
}

fn routeless(record_id: &str, start_unix: i64) -> HealthSession {
    HealthSession {
        route: Vec::new(),
        ..apart(record_id, start_unix)
    }
}

fn has_track(engine: &PersistentEngine, key: &str) -> bool {
    engine
        .db
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)",
            [key],
            |r| r.get(0),
        )
        .unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_stored_without_a_route_takes_it_on_a_later_read() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &routeless("rec-1", START)).unwrap();
    assert!(!has_track(&engine, &key));
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = json_set(raw, '$.name', 'Hill loop') WHERE activity_id = ?1",
            [&key],
        )
        .unwrap();
    crate::persistence::body_check::stamp(&engine.db, &key).unwrap();

    let again = store_session(&mut engine, SOURCE, &routed("rec-1", START)).unwrap();

    assert!(
        matches!(again, Stored::Row { tracked: true, .. }),
        "{again:?}"
    );
    assert!(has_track(&engine, &key));
    assert_eq!(rows(&engine), 1);
    let body: serde_json::Value =
        serde_json::from_str(&engine.get_activity_body(&key).unwrap()).unwrap();
    assert_eq!(body["name"], "Hill loop");
    assert!(
        body["stream_types"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s == "latlng"),
        "{body}"
    );
    assert!(
        original_text(&engine, &key).unwrap().contains("46.5029"),
        "the kept original carries the route"
    );
    assert_eq!(
        store_session(&mut engine, SOURCE, &routed("rec-1", START)).unwrap(),
        Stored::AlreadyHeld
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_route_is_not_added_to_a_ride_another_source_holds() {
    let mut engine = engine();
    let fit = outdoor_ride().to_fit();
    import_file(&mut engine, &fit);
    let file_key = file_source_key(&fit);
    let before: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM gps_tracks", [], |r| r.get(0))
        .unwrap();

    store_session(&mut engine, SOURCE, &routed("rec-1", START + 10)).unwrap();

    let after: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM gps_tracks", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after);
    assert!(engine.has_stored_activity(&file_key));
}
