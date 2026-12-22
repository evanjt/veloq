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

#[test]
fn altitude_jitter_on_a_steady_climb_is_not_summed_step_by_step() {
    let mut noisy = session("noisy", START);
    noisy.samples = (0..226)
        .map(|i| HealthSample {
            unix: START + i,
            lat: Some(46.5 + i as f64 * 0.00001),
            lon: Some(7.25),
            altitude: Some(500.0 + i as f64 * (10.0 / 225.0) + if i % 2 == 0 { 1.5 } else { -1.5 }),
            ..HealthSample::default()
        })
        .collect();
    noisy.end_unix = Some(START + 226);
    let ascent = activity_of(&noisy).totals.ascent.expect("altitude present");
    assert!((ascent - 10.0).abs() <= 1.0, "{ascent}");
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
            "SELECT raw FROM activity_bodies WHERE activity_id = 'src-health-connect-rec-1'",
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

/// Cut a section from the stored row `anchor`, with `members` as its visits.
fn seed_section(engine: &PersistentEngine, anchor: &str, members: &[&str]) {
    let track = engine.get_gps_track(anchor).expect("track");
    let blob = crate::persistence::codec::serialize_track_points(&track[5..=25]);
    engine
        .db
        .execute(
            "INSERT INTO sections
                 (id, name, sport_type, section_type, polyline_blob, distance_meters,
                  visit_count, created_at, source_activity_id, start_index, end_index,
                  bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES ('s1', 'Section 1', 'Ride', 'auto', ?1, 100.0, ?2, datetime('now'),
                     ?3, 5, 25, 0, 0, 0, 0)",
            rusqlite::params![blob, members.len() as u32, anchor],
        )
        .expect("seed section");
    for id in members {
        engine
            .db
            .execute(
                "INSERT INTO section_activities
                     (section_id, activity_id, start_index, end_index, distance_meters, excluded)
                 VALUES ('s1', ?1, 5, 25, 100.0, 0)",
                rusqlite::params![id],
            )
            .expect("seed member");
    }
}

fn stored_key(stored: Stored) -> String {
    let Stored::Row { key, .. } = stored else {
        panic!("a session held nothing before it arrives: {stored:?}");
    };
    key
}

#[test]
fn deleting_a_session_a_section_is_cut_from_moves_the_section_and_removes_the_row() {
    let mut engine = engine();
    let first = stored_key(store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap());
    let second =
        stored_key(store_session(&mut engine, SOURCE, &session("rec-2", START + 3_600)).unwrap());
    seed_section(&engine, &first, &[&first, &second]);

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Row
    );
    assert_eq!(rows(&engine), 1);
    let anchor: String = engine
        .db
        .query_row(
            "SELECT source_activity_id FROM sections WHERE id = 's1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(anchor, second);
}

#[test]
fn deleting_the_only_session_a_section_is_cut_from_keeps_the_row_and_lets_go() {
    let mut engine = engine();
    let key = stored_key(store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap());
    seed_section(&engine, &key, &[&key]);

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Kept
    );
    assert_eq!(rows(&engine), 1);
    assert!(!crate::persistence::ride_sources::holds(&engine.db, SOURCE, "", "rec-1").unwrap());
    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Nothing
    );
}

#[test]
fn a_type_maps_whatever_its_case_or_separators() {
    assert_eq!(sport_of("BIKING"), "Ride");
    assert_eq!(sport_of("Strength_Training"), "WeightTraining");
    assert_eq!(sport_of("running"), "Run");
    assert_eq!(sport_of(""), "Other");
}

/// A session as a reader sends it, each series apart: a route, power and, when
/// `heart_rate` is set, heart rate.
fn read_session(record_id: &str, route: bool, heart_rate: bool) -> HealthSession {
    let at = |i: i64| (START + i) * 1_000;
    HealthSession {
        record_id: record_id.into(),
        kind: "BIKING".into(),
        start_unix: START,
        end_unix: Some(START + 30),
        utc_offset_secs: Some(7_200),
        route: if route {
            (0..30)
                .map(|i| HealthRoutePoint {
                    time_ms: at(i),
                    lat: 46.5 + i as f64 * 0.0001,
                    lon: 7.25 + i as f64 * 0.00005,
                    altitude: Some(500.0),
                    ..HealthRoutePoint::default()
                })
                .collect()
        } else {
            Vec::new()
        },
        power: (0..30)
            .map(|i| HealthReading {
                start_ms: at(i),
                end_ms: None,
                value: 200.0,
            })
            .collect(),
        heart_rate: if heart_rate {
            (0..30)
                .map(|i| HealthReading {
                    start_ms: at(i),
                    end_ms: None,
                    value: 140.0,
                })
                .collect()
        } else {
            Vec::new()
        },
        ..HealthSession::default()
    }
}

fn stream_kinds(engine: &PersistentEngine, key: &str) -> BTreeSet<String> {
    let mut query = engine
        .db
        .prepare("SELECT kind FROM activity_streams WHERE activity_id = ?1")
        .unwrap();
    query
        .query_map([key], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn average_heart_rate(engine: &PersistentEngine, key: &str) -> Option<f64> {
    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap();
    serde_json::from_str::<serde_json::Value>(&raw).unwrap()["average_heartrate"].as_f64()
}

/// Scenario: a session was stored while its heart rate could not be read, and a
/// later read hands the same session over with it.
///
/// Expected behaviour: the held row gains the heart rate series and the body
/// its average, keeping the power it held, and nothing else is stored.
#[test]
fn a_session_read_again_with_heart_rate_fills_the_held_row() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", true, false)).unwrap();
    assert!(!stream_kinds(&engine, &key).contains("heartrate"));
    assert_eq!(average_heart_rate(&engine, &key), None);

    let again = store_session(&mut engine, SOURCE, &read_session("rec-1", true, true)).unwrap();

    assert_eq!(
        again,
        Stored::Row {
            key: key.clone(),
            tracked: true,
            ambiguous: false,
        }
    );
    let kinds = stream_kinds(&engine, &key);
    assert!(kinds.contains("heartrate"), "{kinds:?}");
    assert!(kinds.contains("watts"), "{kinds:?}");
    assert_eq!(average_heart_rate(&engine, &key), Some(140.0));
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
    assert_eq!(rows(&engine), 1);
}

/// Scenario: an indoor session, with no route, stored without heart rate and
/// read again with it.
///
/// Expected behaviour: the row, indexed on its own samples, gains the series.
#[test]
fn a_session_with_no_route_read_again_with_heart_rate_fills_the_held_row() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", false, false)).unwrap();

    let again = store_session(&mut engine, SOURCE, &read_session("rec-1", false, true)).unwrap();

    assert!(
        matches!(again, Stored::Row { tracked: false, .. }),
        "{again:?}"
    );
    assert!(stream_kinds(&engine, &key).contains("heartrate"));
    assert_eq!(average_heart_rate(&engine, &key), Some(140.0));
}

/// Scenario: a session stored with heart rate is read again after the heart rate
/// read was taken away.
///
/// Expected behaviour: the held row keeps the series it has; a read that holds
/// less never takes a series away.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_read_again_with_less_keeps_what_the_row_holds() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", true, true)).unwrap();

    assert_eq!(
        store_session(&mut engine, SOURCE, &read_session("rec-1", true, false)).unwrap(),
        Stored::AlreadyHeld
    );
    assert!(stream_kinds(&engine, &key).contains("heartrate"));
    assert_eq!(average_heart_rate(&engine, &key), Some(140.0));
}

/// Scenario: a ride stored with its route is read again with heart rate but
/// without the route, whose read was taken away.
///
/// Expected behaviour: series indexed on no track cannot stand beside the held
/// track, so the row is left as it is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_read_again_without_its_route_leaves_the_tracked_row() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", true, false)).unwrap();
    let before = stream_kinds(&engine, &key);

    assert_eq!(
        store_session(&mut engine, SOURCE, &read_session("rec-1", false, true)).unwrap(),
        Stored::AlreadyHeld
    );
    assert_eq!(stream_kinds(&engine, &key), before);
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
}
