//! Scenario: a library lost the rows of rides read from files and kept only
//! their originals, as a quarantine that could not read the catalogue leaves
//! it.
//!
//! Expected behaviour: each original with no row is decoded again under its
//! key with the same start, distance, track and series; a second pass changes
//! nothing; an original that fails its digest is counted, not rebuilt, and
//! lets go of the sources that said its file was read.

use super::*;
use crate::fit::synthetic::{indoor_ride, outdoor_ride};
use crate::net::garmin::ingest::prepare_file;
use crate::persistence::SourceKind;
use crate::persistence::origin::file_source_key;
use crate::persistence::originals::keep_original;
use crate::persistence::ride_sources::{self, file_is_settled, file_ref};

#[derive(Debug, PartialEq)]
struct Facts {
    start: String,
    distance: f64,
    points: usize,
    kinds: Vec<String>,
}

struct Stored {
    key: String,
    fit: Vec<u8>,
    facts: Facts,
}

fn facts_of(engine: &PersistentEngine, key: &str) -> Facts {
    let body: serde_json::Value =
        serde_json::from_str(&engine.get_activity_body(key).unwrap()).unwrap();
    let mut kinds = engine.stored_stream_kinds(key).unwrap();
    kinds.sort();
    Facts {
        start: body["start_date_local"].as_str().unwrap().to_owned(),
        distance: body["distance"].as_f64().unwrap(),
        points: engine.get_gps_track(key).map_or(0, |t| t.len()),
        kinds,
    }
}

fn store(engine: &mut PersistentEngine, fit: Vec<u8>) -> Stored {
    let key = file_source_key(&fit);
    settle(
        engine,
        &key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        &fit,
        prepare_file(&key, &fit),
    )
    .expect("stored");
    let facts = facts_of(engine, &key);
    Stored { key, fit, facts }
}
/// What a quarantine that read no catalogue leaves: the original and the
/// sources recorded for it, and no row.
fn lose_rows(engine: &mut PersistentEngine, ride: &Stored) {
    engine.remove_activity(&ride.key).unwrap();
    keep_original(
        &engine.db,
        &ride.key,
        crate::persistence::SourceKind::Files,
        "fit",
        &ride.fit,
        1,
    )
    .unwrap();
    ride_sources::record(
        &engine.db,
        &ride.key,
        SourceKind::Files,
        "",
        &file_ref(&ride.fit),
        1,
    )
    .unwrap();
}

fn flip_a_byte_of_the_original(engine: &PersistentEngine, key: &str) {
    let mut body: Vec<u8> = engine
        .db
        .query_row(
            "SELECT body FROM ride_originals WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap();
    let middle = body.len() / 2;
    body[middle] ^= 0xff;
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?2 WHERE activity_id = ?1",
            rusqlite::params![key, body],
        )
        .unwrap();
}

#[test]
fn rides_with_only_their_originals_come_back_under_their_keys() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let outdoor = store(&mut engine, outdoor_ride().to_fit());
    let indoor = store(&mut engine, indoor_ride().to_fit());
    let damaged = store(&mut engine, {
        let mut ride = outdoor_ride();
        ride.start_unix += 86_400;
        ride.to_fit()
    });
    assert!(outdoor.facts.points > 0 && !outdoor.facts.kinds.is_empty());
    for ride in [&outdoor, &indoor, &damaged] {
        lose_rows(&mut engine, ride);
    }
    flip_a_byte_of_the_original(&engine, &damaged.key);
    let digest = file_ref(&damaged.fit);
    assert!(file_is_settled(&engine.db, &digest).unwrap());
    assert!(engine.get_activity_body(&outdoor.key).is_none());

    let first = rebuild_all(&mut engine, 2);

    let mut expected = vec![outdoor.key.clone(), indoor.key.clone()];
    expected.sort();
    let mut rebuilt = first.rebuilt.clone();
    rebuilt.sort();
    assert_eq!(rebuilt, expected);
    assert_eq!(first.failed, vec![damaged.key.clone()]);
    for ride in [&outdoor, &indoor] {
        assert_eq!(facts_of(&engine, &ride.key), ride.facts, "{}", ride.key);
    }
    assert!(engine.get_activity_body(&damaged.key).is_none());
    assert!(!file_is_settled(&engine.db, &digest).unwrap());

    let second = rebuild_all(&mut engine, 2);

    assert!(second.rebuilt.is_empty(), "{second:?}");
    assert_eq!(second.failed, vec![damaged.key.clone()]);
}

/// Scenario: a ride read from a health store keeps the session as its
/// original and its rows are lost.
///
/// Expected behaviour: the rebuild reads the kept session as a session, not as
/// a FIT file, and stores the rows again under the same key.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_kept_health_session_rebuilds_its_rows() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let key = "health-hc-rebuild";
    let session = br#"{"recordId":"rebuild","kind":"Running","startUnix":1700000000,
        "samples":[{"unix":1700000000,"lat":46.5,"lon":6.6,"heartRate":120},
                   {"unix":1700000060,"lat":46.501,"lon":6.601,"heartRate":130}]}"#;
    keep_original(
        &engine.db,
        key,
        crate::persistence::SourceKind::HealthConnect,
        "health",
        session,
        1,
    )
    .unwrap();
    assert!(engine.get_activity_body(key).is_none());

    let rebuilt = rebuild_all(&mut engine, 5);

    assert_eq!(rebuilt.rebuilt, vec![key.to_string()]);
    assert!(rebuilt.failed.is_empty(), "{rebuilt:?}");
    assert!(engine.get_activity_body(key).is_some());
}

fn recording_for(
    key: &str,
    fit_path: &str,
    name: &str,
) -> crate::persistence::recordings::FfiRecordingEntry {
    crate::persistence::recordings::FfiRecordingEntry {
        id: format!("rec-{key}"),
        kind: "fit".to_string(),
        fit_path: fit_path.to_string(),
        streams_path: None,
        activity_type: "Ride".to_string(),
        name: name.to_string(),
        start_time: 0.0,
        duration_seconds: 0.0,
        distance_meters: 0.0,
        elevation_gain: None,
        avg_heartrate: None,
        paired_event_id: None,
        created_at: 0.0,
        upload_status: "localOnly".to_string(),
        retry_count: 0,
        last_attempt_at: None,
        last_error: None,
        engine_activity_id: Some(key.to_string()),
        athlete_id: None,
        notes: Some("Rode the loop twice".to_string()),
        rpe: Some(7),
        uploads: Vec::new(),
    }
}

fn raw_of(engine: &PersistentEngine, key: &str) -> serde_json::Value {
    serde_json::from_str(&engine.get_activity_body(key).unwrap()).unwrap()
}

#[test]
fn a_rebuilt_ride_keeps_the_name_notes_and_effort_its_recording_holds() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let ride = store(&mut engine, outdoor_ride().to_fit());
    engine
        .insert_recording(&recording_for(&ride.key, "", "Hill repeats"))
        .unwrap();
    lose_rows(&mut engine, &ride);

    let pass = rebuild_all(&mut engine, 5);

    assert_eq!(pass.rebuilt, vec![ride.key.clone()]);
    let raw = raw_of(&engine, &ride.key);
    assert_eq!(raw["name"], "Hill repeats");
    assert_eq!(raw["description"], "Rode the loop twice");
    assert_eq!(raw["icu_rpe"], 7);
}

#[test]
fn a_recording_whose_file_is_on_disk_and_whose_ride_is_gone_is_rebuilt_from_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let fit = outdoor_ride().to_fit();
    let key = format!("rec-ride-{}", fit.len());
    std::fs::create_dir_all(dir.path().join("recordings")).unwrap();
    std::fs::write(dir.path().join("recordings/ride.fit"), &fit).unwrap();
    crate::net::upload_recording::set_files_root(dir.path().to_str().unwrap());
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .insert_recording(&recording_for(&key, "recordings/ride.fit", "Commute"))
        .unwrap();
    let mut gone = recording_for("rec-gone", "recordings/missing.fit", "No file");
    gone.id = "rec-gone".to_string();
    engine.insert_recording(&gone).unwrap();

    let pass = rebuild_all(&mut engine, 5);
    crate::net::upload_recording::set_files_root("");

    assert_eq!(pass.rebuilt, vec![key.clone()]);
    assert!(pass.failed.is_empty(), "{pass:?}");
    assert_eq!(raw_of(&engine, &key)["name"], "Commute");
    assert!(original_of(&engine.db, &key).unwrap().is_some());
    assert!(engine.get_activity_body("rec-gone").is_none());
}

#[test]
fn the_quarantine_report_counts_the_rides_the_pass_stores() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let first = store(&mut engine, outdoor_ride().to_fit());
    let second = store(&mut engine, indoor_ride().to_fit());
    let third = store(&mut engine, {
        let mut ride = outdoor_ride();
        ride.start_unix += 86_400;
        ride.to_fit()
    });
    for ride in [&first, &second, &third] {
        lose_rows(&mut engine, ride);
    }
    // One ride keeps its catalogue row, so the carry counts it already.
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES (?1, 'Ride', 0, 0, 0, 0)",
            [&third.key],
        )
        .unwrap();

    let reported = crate::persistence::sections::history::originals_owed_a_rebuild(&engine.db);
    let stored = rebuild_all(&mut engine, 5).rebuilt.len();

    assert_eq!(reported, 2);
    assert_eq!(stored, 3);
}

/// Waits until a pass started on the global engine has returned.
fn wait_until_idle(running: &std::sync::atomic::AtomicBool) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while running.load(std::sync::atomic::Ordering::SeqCst) {
        assert!(
            std::time::Instant::now() < deadline,
            "the pass never finished"
        );
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// Scenario: a ride whose rows are lost while its original is kept, opened with
/// the screens listening for the engine to say what moved.
///
/// Expected behaviour: the pass announces that activities were stored once it
/// has rebuilt the ride, and asking again with nothing owed starts nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_rebuild_pass_announces_the_rides_it_rebuilt() {
    use crate::observer::{recorder::Recorder, set_observer};
    use crate::persistence::start::FfiStartOutcome;
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("rebuild_announce.db");
    with_persistent_engine(|engine| {
        let ride = store(engine, outdoor_ride().to_fit());
        lose_rows(engine, &ride);
    })
    .unwrap();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    assert_eq!(start_backfill(), FfiStartOutcome::Started);
    wait_until_idle(&super::RUNNING);
    assert_eq!(recorder.count("activities_stored"), 1);

    assert_eq!(start_backfill(), FfiStartOutcome::NotOwed);
    assert_eq!(recorder.count("activities_stored"), 1);
    set_observer(None);
}

/// Scenario: rides read from files before the decoder kept temperature, whose
/// originals carry it.
///
/// Expected behaviour: the pass adds the `temp` series, names it in
/// `stream_types` and sets `average_temp` when the body has none, leaving the
/// other series and the track as they were; a body that already has an
/// average keeps it; a ride whose file holds no temperature is looked at once.
mod temperature {
    use super::*;
    use crate::net::import::rebuild::temperature::temperature_all;

    fn warm_ride(start_offset: i64) -> Vec<u8> {
        let mut ride = outdoor_ride();
        ride.start_unix += start_offset;
        for (i, sample) in ride.samples.iter_mut().enumerate() {
            sample.temperature = Some(18.0 + (i % 3) as f64);
        }
        ride.totals.avg_temperature = Some(19.0);
        ride.to_fit()
    }

    /// The rows of a ride imported before the decoder kept temperature.
    fn forget_temperature(engine: &mut PersistentEngine, key: &str) {
        engine
            .db
            .execute(
                "DELETE FROM activity_streams WHERE activity_id = ?1 AND kind = 'temp'",
                [key],
            )
            .unwrap();
        let mut body = raw_of(engine, key);
        body.as_object_mut().unwrap().remove("average_temp");
        body["stream_types"]
            .as_array_mut()
            .unwrap()
            .retain(|kind| kind != "temp");
        set_body(engine, key, &body);
    }

    fn set_body(engine: &mut PersistentEngine, key: &str, body: &serde_json::Value) {
        let date: i64 = engine
            .db
            .query_row(
                "SELECT date FROM activity_bodies WHERE activity_id = ?1",
                [key],
                |r| r.get(0),
            )
            .unwrap();
        engine
            .restore_stored_body(key, date, &body.to_string(), None)
            .unwrap();
    }

    fn series_without_temperature(engine: &PersistentEngine, key: &str) -> String {
        let streams: Vec<_> = engine
            .load_activity_streams(key)
            .unwrap()
            .into_iter()
            .filter(|s| s.kind != "temp")
            .collect();
        assert!(streams.iter().any(|s| s.kind == "heartrate"));
        serde_json::to_string(&streams).unwrap()
    }

    fn track_of(engine: &PersistentEngine, key: &str) -> String {
        format!("{:?}", engine.get_gps_track(key))
    }

    fn temp_of(engine: &PersistentEngine, key: &str) -> Option<Vec<Option<f64>>> {
        engine
            .load_activity_streams(key)
            .unwrap()
            .into_iter()
            .find(|s| s.kind == "temp")
            .map(|s| s.data)
    }

    #[test]
    fn a_stored_ride_gains_the_temperature_its_original_holds() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ride = store(&mut engine, warm_ride(0));
        let whole = temp_of(&engine, &ride.key).expect("decoded with temperature");
        let series = series_without_temperature(&engine, &ride.key);
        let track = track_of(&engine, &ride.key);
        let before = raw_of(&engine, &ride.key);
        forget_temperature(&mut engine, &ride.key);
        assert!(temp_of(&engine, &ride.key).is_none());

        let pass = temperature_all(&mut engine, 5);

        assert_eq!(pass.added, vec![ride.key.clone()]);
        assert_eq!(temp_of(&engine, &ride.key), Some(whole));
        assert_eq!(series_without_temperature(&engine, &ride.key), series);
        assert_eq!(track_of(&engine, &ride.key), track);
        let after = raw_of(&engine, &ride.key);
        assert_eq!(after["average_temp"], 19.0);
        assert!(
            after["stream_types"]
                .as_array()
                .unwrap()
                .iter()
                .any(|kind| kind == "temp")
        );
        let mut expected = before;
        expected["stream_types"] = after["stream_types"].clone();
        assert_eq!(after, expected);
    }

    #[test]
    fn a_body_that_has_an_average_keeps_it() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ride = store(&mut engine, warm_ride(0));
        forget_temperature(&mut engine, &ride.key);
        let mut body = raw_of(&engine, &ride.key);
        body["average_temp"] = 21.into();
        set_body(&mut engine, &ride.key, &body);

        temperature_all(&mut engine, 5);

        assert!(temp_of(&engine, &ride.key).is_some());
        assert_eq!(raw_of(&engine, &ride.key)["average_temp"], 21);
    }

    #[test]
    fn a_file_with_no_temperature_is_decoded_once() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ride = store(&mut engine, outdoor_ride().to_fit());
        let before = raw_of(&engine, &ride.key);

        let first = temperature_all(&mut engine, 5);
        let second = temperature_all(&mut engine, 5);

        assert_eq!(first.decoded, 1);
        assert!(first.added.is_empty());
        assert_eq!(second.decoded, 0);
        assert_eq!(second.last, None);
        assert_eq!(raw_of(&engine, &ride.key), before);
        assert!(temp_of(&engine, &ride.key).is_none());
    }

    #[test]
    fn a_ride_with_its_temperature_is_not_decoded() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        store(&mut engine, warm_ride(0));

        let pass = temperature_all(&mut engine, 5);

        assert_eq!(pass.decoded, 0);
        assert!(pass.added.is_empty());
    }

    #[test]
    fn a_ride_whose_parts_did_not_come_from_its_original_is_left_alone() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let held = store(&mut engine, warm_ride(0));
        forget_temperature(&mut engine, &held.key);
        engine
            .db
            .execute(
                "DELETE FROM ride_sources WHERE activity_id = ?1",
                [&held.key],
            )
            .unwrap();
        let kept_none = store(&mut engine, warm_ride(86_400));
        forget_temperature(&mut engine, &kept_none.key);
        engine
            .db
            .execute(
                "DELETE FROM ride_originals WHERE activity_id = ?1",
                [&kept_none.key],
            )
            .unwrap();

        let pass = temperature_all(&mut engine, 5);

        assert_eq!(pass.decoded, 0);
        assert!(temp_of(&engine, &held.key).is_none());
        assert!(temp_of(&engine, &kept_none.key).is_none());
        assert!(raw_of(&engine, &held.key).get("average_temp").is_none());
    }

    #[test]
    fn an_original_that_fails_its_digest_is_marked_and_changes_nothing() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ride = store(&mut engine, warm_ride(0));
        forget_temperature(&mut engine, &ride.key);
        flip_a_byte_of_the_original(&engine, &ride.key);
        let before = raw_of(&engine, &ride.key);

        let first = temperature_all(&mut engine, 5);
        let second = temperature_all(&mut engine, 5);

        assert!(first.added.is_empty());
        assert_eq!(second.last, None);
        assert_eq!(raw_of(&engine, &ride.key), before);
        assert!(temp_of(&engine, &ride.key).is_none());
    }
}
