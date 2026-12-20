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

/// Scenario: rides whose parts were written before derivation versions were
/// recorded, so every part reads version 0, and the phone keeps what they
/// were derived from: a kept original, or series served in the exact form.
///
/// Expected behaviour: each part the phone can derive again is written by the
/// current code and reads the current version; a part with nothing to derive
/// it from is left byte for byte and looked at once a version; no server is
/// asked anything.
mod rederive {
    use super::*;
    use crate::net::import::rebuild::rederive::{
        Batch, RUNNING, pause_pass, rederive_all, rederive_batch, resume_pass,
    };
    use crate::net::types::StreamDto;
    use crate::persistence::codec;
    use crate::persistence::derivation;
    use crate::persistence::ride_parts::{Part, below_current, origins_of};

    fn at_version_zero(engine: &PersistentEngine, key: &str) {
        engine
            .db
            .execute(
                "UPDATE ride_parts SET derivation = 0 WHERE activity_id = ?1",
                [key],
            )
            .unwrap();
        assert!(
            origins_of(&engine.db, key)
                .unwrap()
                .iter()
                .all(|p| p.derivation == 0)
        );
    }

    fn versions(engine: &PersistentEngine, key: &str) -> Vec<(Part, i64)> {
        origins_of(&engine.db, key)
            .unwrap()
            .into_iter()
            .map(|p| (p.part, p.derivation))
            .collect()
    }

    fn at_current(engine: &PersistentEngine, key: &str) -> Vec<(Part, i64)> {
        origins_of(&engine.db, key)
            .unwrap()
            .into_iter()
            .map(|p| (p.part, derivation::current(p.part)))
            .collect()
    }

    fn looked(engine: &PersistentEngine, key: &str) -> Vec<(String, i64)> {
        engine
            .db
            .prepare("SELECT part, looked FROM ride_parts WHERE activity_id = ?1 ORDER BY part")
            .unwrap()
            .query_map([key], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    fn stream_rows(engine: &PersistentEngine, key: &str) -> Vec<(String, Vec<u8>)> {
        engine
            .db
            .prepare("SELECT kind, data FROM activity_streams WHERE activity_id = ?1 ORDER BY kind")
            .unwrap()
            .query_map([key], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    fn series_of(engine: &PersistentEngine, key: &str, kind: &str) -> Option<Vec<Option<f64>>> {
        engine
            .load_activity_streams(key)
            .unwrap()
            .into_iter()
            .find(|s| s.kind == kind)
            .map(|s| s.data)
    }

    fn bits(values: &[Option<f64>]) -> Vec<Option<u64>> {
        values.iter().map(|v| v.map(f64::to_bits)).collect()
    }

    fn series(kind: &str, data: &[Option<f64>]) -> StreamDto {
        StreamDto {
            kind: kind.to_string(),
            data: data.to_vec(),
            data2: None,
            lists: None,
        }
    }

    /// Series of a ride with no track as intervals.icu serves them, samples
    /// no fixed scale holds among them.
    fn served(engine: &PersistentEngine, key: &str) -> Vec<StreamDto> {
        let streams = vec![
            series("time", &[Some(0.0), Some(1.0), Some(2.0), Some(3.0)]),
            series("watts", &[Some(212.0), None, Some(230.0), Some(198.0)]),
            series(
                "velocity_smooth",
                &[
                    Some(0.1 + 0.2),
                    Some(8.123_456_7),
                    Some(f64::from(7.3_f32)),
                    None,
                ],
            ),
            series("temp", &[Some(18.25), Some(18.5), Some(-0.001), Some(1e-9)]),
        ];
        engine.store_trackless_streams(key, &streams).unwrap();
        streams
    }

    /// The unchecked frame a series was stored in before the exact form, at
    /// its kind's fixed scale.
    fn store_rounded(engine: &PersistentEngine, key: &str, kind: &str, values: &[Option<f64>]) {
        let checked = codec::encode_series(values, codec::series_scale(kind));
        let mut rounded = checked[..checked.len() - 4].to_vec();
        rounded[0] = 0xC1;
        assert!(!codec::series_blob_is_exact(&rounded));
        assert!(codec::decode_series(&rounded).is_some());
        engine
            .db
            .execute(
                "UPDATE activity_streams SET data = ?3 WHERE activity_id = ?1 AND kind = ?2",
                rusqlite::params![key, kind, rounded],
            )
            .unwrap();
    }

    fn set_given(engine: &mut PersistentEngine, key: &str) -> serde_json::Value {
        let mut body = raw_of(engine, key);
        body["name"] = "Hill repeats".into();
        body["description"] = "Rode the loop twice".into();
        body["icu_rpe"] = 7.into();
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
        raw_of(engine, key)
    }

    #[test]
    fn a_ride_read_from_its_original_gets_every_part_back_at_the_current_version() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ride = store(&mut engine, outdoor_ride().to_fit());
        let heartrate = series_of(&engine, &ride.key, "heartrate").expect("the file's heart rate");
        let given = set_given(&mut engine, &ride.key);
        at_version_zero(&engine, &ride.key);
        engine
            .db
            .execute(
                "DELETE FROM activity_streams WHERE activity_id = ?1 AND kind = 'heartrate'",
                [&ride.key],
            )
            .unwrap();
        assert!(series_of(&engine, &ride.key, "heartrate").is_none());

        let pass = rederive_all(&mut engine, 5);

        assert_eq!(pass.changed, vec![ride.key.clone()]);
        assert_eq!(pass.decoded, 1);
        assert_eq!(series_of(&engine, &ride.key, "heartrate"), Some(heartrate));
        assert_eq!(facts_of(&engine, &ride.key), ride.facts);
        assert_eq!(
            versions(&engine, &ride.key),
            vec![
                (Part::Track, derivation::TRACK),
                (Part::Series, derivation::SERIES),
                (Part::Figures, derivation::FIGURES),
                (Part::Zones, derivation::ZONES),
            ]
        );
        let after = raw_of(&engine, &ride.key);
        for key in ["name", "description", "icu_rpe"] {
            assert_eq!(after[key], given[key], "{key}");
        }
        assert!(below_current(&engine.db, "", 10).unwrap().is_empty());
    }

    /// The figures and zones Veloq scored, owed alone: the scoring gives what
    /// is stored, so the ride's body is not written and the figures take the
    /// current version.
    #[test]
    fn figures_the_current_scoring_gives_again_take_the_current_version() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ride = store(&mut engine, outdoor_ride().to_fit());
        crate::net::garmin::ingest::finish_batch(&mut engine, std::slice::from_ref(&ride.key));
        let body = raw_of(&engine, &ride.key);
        engine
            .db
            .execute(
                "UPDATE ride_parts SET derivation = 0
                 WHERE activity_id = ?1 AND part IN ('figures', 'zones')",
                [&ride.key],
            )
            .unwrap();

        let pass = rederive_all(&mut engine, 5);

        assert_eq!(pass.decoded, 0);
        assert_eq!(raw_of(&engine, &ride.key), body);
        assert_eq!(
            versions(&engine, &ride.key),
            vec![
                (Part::Track, derivation::TRACK),
                (Part::Series, derivation::SERIES),
                (Part::Figures, derivation::FIGURES),
                (Part::Zones, derivation::ZONES),
            ]
        );
    }

    #[test]
    fn a_served_ride_with_no_original_reads_back_bit_for_bit_at_the_current_version() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let key = "i-served-exact";
        let streams = served(&engine, key);
        let before = stream_rows(&engine, key);
        at_version_zero(&engine, key);

        let pass = rederive_all(&mut engine, 5);

        assert_eq!(pass.changed, vec![key.to_string()]);
        assert_eq!(pass.decoded, 0);
        for stream in &streams {
            let stored = series_of(&engine, key, &stream.kind).expect("stored");
            let wanted: Vec<_> = stream
                .data
                .iter()
                .map(|v| v.filter(|x| x.is_finite()))
                .collect();
            assert_eq!(bits(&stored), bits(&wanted), "{}", stream.kind);
        }
        assert_eq!(stream_rows(&engine, key), before);
        assert_eq!(
            versions(&engine, key),
            vec![(Part::Series, derivation::SERIES)]
        );
    }

    #[test]
    fn a_rounded_series_with_nothing_to_derive_it_from_is_left_and_looked_at_once() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let key = "i-served-rounded";
        served(&engine, key);
        store_rounded(
            &engine,
            key,
            "temp",
            &[Some(18.3), Some(18.5), Some(0.0), Some(0.0)],
        );
        let before = stream_rows(&engine, key);
        at_version_zero(&engine, key);

        let first = rederive_all(&mut engine, 5);
        let second = rederive_all(&mut engine, 5);

        assert!(first.changed.is_empty(), "{first:?}");
        assert_eq!(first.left, 1);
        assert_eq!(stream_rows(&engine, key), before);
        assert_eq!(versions(&engine, key), vec![(Part::Series, 0)]);
        assert_eq!(
            looked(&engine, key),
            vec![("series".to_string(), derivation::SERIES)]
        );
        assert_eq!(second, Batch::default());
        assert_eq!(second.decoded, 0);
    }

    /// A ride with no fix whose distance the file records to the centimetre.
    fn ride_in_hundredths() -> Vec<u8> {
        let mut ride = indoor_ride();
        for (i, sample) in ride.samples.iter_mut().enumerate() {
            sample.distance = Some(f64::from(u32::try_from(i).unwrap()) * 3.53 + 0.34);
        }
        ride.to_fit()
    }

    /// A ride intervals.icu served the series of, the first `records` of the
    /// file's records, with the file it holds for the ride kept as its original.
    fn served_from(
        engine: &PersistentEngine,
        key: &str,
        fit: &[u8],
        records: usize,
    ) -> Vec<StreamDto> {
        let file = prepare_file(key, fit).unwrap().streams;
        let served: Vec<StreamDto> = file
            .iter()
            .map(|s| series(&s.kind, &s.data[..records]))
            .collect();
        engine.store_trackless_streams(key, &served).unwrap();
        crate::persistence::originals::keep_served(
            &engine.db,
            key,
            SourceKind::Intervals,
            "fit",
            fit,
            1,
        )
        .unwrap();
        file
    }

    fn file_series<'a>(file: &'a [StreamDto], kind: &str) -> &'a [Option<f64>] {
        &file.iter().find(|s| s.kind == kind).expect(kind).data
    }

    fn row_of(engine: &PersistentEngine, key: &str, kind: &str) -> Vec<u8> {
        stream_rows(engine, key)
            .into_iter()
            .find(|(k, _)| k == kind)
            .expect(kind)
            .1
    }

    /// Scenario: a ride stored from intervals.icu with every series rounded
    /// to its kind's scale, before the exact form, whose file the server now
    /// gave. Its
    /// distance is the file's rounded to tenths; its smoothed speed is the
    /// server's own; its heart rate differs from the file at one sample, as a
    /// correction made on the server would.
    ///
    /// Expected behaviour: the distance reads the file's centimetres in the
    /// exact form, the speed and the heart rate are left byte for byte, and
    /// the series stay below the current version, since the heart rate was
    /// left.
    #[test]
    fn a_rounded_served_series_the_file_holds_reads_at_the_files_precision() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let key = "i-rounded-with-file";
        let fit = ride_in_hundredths();
        let file = served_from(&engine, key, &fit, 30);
        let distance = file_series(&file, "distance").to_vec();
        assert_eq!(distance[3], Some(10.93));
        let mut heartrate = file_series(&file, "heartrate").to_vec();
        heartrate[7] = heartrate[7].map(|bpm| bpm + 1.0);
        store_rounded(&engine, key, "distance", &distance);
        store_rounded(
            &engine,
            key,
            "velocity_smooth",
            file_series(&file, "velocity_smooth"),
        );
        store_rounded(&engine, key, "heartrate", &heartrate);
        assert_eq!(series_of(&engine, key, "distance").unwrap()[3], Some(10.9));
        let speed = row_of(&engine, key, "velocity_smooth");
        let heart = row_of(&engine, key, "heartrate");
        at_version_zero(&engine, key);

        let pass = rederive_all(&mut engine, 5);

        assert_eq!(pass.changed, vec![key.to_string()]);
        assert_eq!(pass.decoded, 1);
        assert_eq!(pass.server_series, 1);
        assert_eq!(pass.counts_differ, 0);
        assert!(codec::series_blob_is_exact(&row_of(
            &engine, key, "distance"
        )));
        assert_eq!(
            bits(&series_of(&engine, key, "distance").unwrap()),
            bits(&distance)
        );
        assert_eq!(row_of(&engine, key, "velocity_smooth"), speed);
        assert_eq!(row_of(&engine, key, "heartrate"), heart);
        assert_eq!(versions(&engine, key), vec![(Part::Series, 0)]);
        assert_eq!(rederive_all(&mut engine, 5).decoded, 0);
    }

    /// Scenario: the file of a served ride holds one record more than the
    /// server's series.
    ///
    /// Expected behaviour: no series changes, the ride records the file's
    /// count beside the server's, and a second run decodes nothing.
    #[test]
    fn a_file_with_another_record_count_changes_no_series_and_is_decoded_once() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let key = "i-rounded-count-differs";
        let fit = ride_in_hundredths();
        let file = served_from(&engine, key, &fit, 29);
        store_rounded(
            &engine,
            key,
            "distance",
            &file_series(&file, "distance")[..29],
        );
        let before = stream_rows(&engine, key);
        at_version_zero(&engine, key);

        let first = rederive_all(&mut engine, 5);
        let second = rederive_all(&mut engine, 5);

        assert!(first.changed.is_empty(), "{first:?}");
        assert_eq!(first.decoded, 1);
        assert_eq!(first.counts_differ, 1);
        assert_eq!(stream_rows(&engine, key), before);
        let check = engine.file_track_check(key).expect("the check is recorded");
        assert_eq!((check.file_records, check.server_records), (30, Some(29)));
        assert!(!check.supplied);
        assert_eq!(versions(&engine, key), vec![(Part::Series, 0)]);
        assert_eq!(second.decoded, 0);
        assert_eq!(second.last, None);
    }

    /// Scenario: the pass looks at a rounded served ride before the backfill
    /// has brought its file, then the file is kept.
    ///
    /// Expected behaviour: keeping the file makes the ride owed again, and the
    /// next pass re-derives it from the file.
    #[test]
    fn a_ride_looked_at_before_its_file_is_kept_is_owed_again_once_it_is() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let key = "i-rounded-file-later";
        let fit = ride_in_hundredths();
        let file = prepare_file(key, &fit).unwrap().streams;
        engine.store_trackless_streams(key, &file).unwrap();
        let distance = file_series(&file, "distance").to_vec();
        store_rounded(&engine, key, "distance", &distance);
        at_version_zero(&engine, key);
        let before = rederive_all(&mut engine, 5);
        assert!(before.changed.is_empty(), "{before:?}");
        assert!(below_current(&engine.db, "", 10).unwrap().is_empty());

        crate::persistence::originals::keep_served(
            &engine.db,
            key,
            SourceKind::Intervals,
            "fit",
            &fit,
            1,
        )
        .unwrap();

        assert_eq!(
            below_current(&engine.db, "", 10).unwrap(),
            vec![key.to_string()]
        );
        let after = rederive_all(&mut engine, 5);
        assert_eq!(after.changed, vec![key.to_string()]);
        assert_eq!(
            bits(&series_of(&engine, key, "distance").unwrap()),
            bits(&distance)
        );
        assert_eq!(
            versions(&engine, key),
            vec![(Part::Series, derivation::SERIES)]
        );
    }

    /// Scenario: a served ride whose only rounded series are one the file
    /// gives and one only the server computes.
    ///
    /// Expected behaviour: the file's series is written and the series take
    /// the current version.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_whose_rounded_series_are_all_settled_takes_the_current_version() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let key = "i-rounded-all-settled";
        let fit = ride_in_hundredths();
        let file = served_from(&engine, key, &fit, 30);
        store_rounded(&engine, key, "distance", file_series(&file, "distance"));
        store_rounded(
            &engine,
            key,
            "velocity_smooth",
            file_series(&file, "velocity_smooth"),
        );
        let speed = row_of(&engine, key, "velocity_smooth");
        at_version_zero(&engine, key);

        let pass = rederive_all(&mut engine, 5);

        assert_eq!(pass.changed, vec![key.to_string()]);
        assert_eq!(row_of(&engine, key, "velocity_smooth"), speed);
        assert!(codec::series_blob_is_exact(&row_of(
            &engine, key, "distance"
        )));
        assert_eq!(
            versions(&engine, key),
            vec![(Part::Series, derivation::SERIES)]
        );
    }

    /// Scenario: a served ride with its distance rounded, whose file records
    /// no distance, as a route file of points and times does not.
    ///
    /// Expected behaviour: the distance stays as stored, and since the file
    /// cannot give it, the series take the current version.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_with_no_distance_leaves_the_distance_as_stored() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let key = "i-rounded-no-distance";
        let mut ride = indoor_ride();
        for sample in &mut ride.samples {
            sample.distance = None;
        }
        let fit = ride.to_fit();
        let file = served_from(&engine, key, &fit, 30);
        assert!(file.iter().all(|s| s.kind != "distance"));
        let distance: Vec<Option<f64>> = (0..30u32).map(|i| Some(f64::from(i) * 3.53)).collect();
        engine
            .store_trackless_streams(key, &[series("distance", &distance)])
            .unwrap();
        store_rounded(&engine, key, "distance", &distance);
        let stored = row_of(&engine, key, "distance");
        at_version_zero(&engine, key);

        let pass = rederive_all(&mut engine, 5);

        assert_eq!(pass.decoded, 1);
        assert_eq!(row_of(&engine, key, "distance"), stored);
        assert_eq!(
            versions(&engine, key),
            vec![(Part::Series, derivation::SERIES)]
        );
    }

    /// Scenario: a served ride with a track, its distance rounded, and the
    /// file the server holds for it.
    ///
    /// Expected behaviour: the series are compared in the track's index, and
    /// the distance reads the file's values there.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tracked_rides_series_are_compared_in_the_tracks_index() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let mut ride = outdoor_ride();
        for (i, sample) in ride.samples.iter_mut().enumerate() {
            sample.distance = Some(f64::from(u32::try_from(i).unwrap()) * 3.53 + 0.34);
        }
        let fit = ride.to_fit();
        let key = store(&mut engine, fit.clone()).key;
        let prepared = prepare_file(&key, &fit).unwrap();
        assert!(!prepared.coords.is_empty());
        engine
            .db
            .execute("DELETE FROM ride_sources WHERE activity_id = ?1", [&key])
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE ride_parts SET origin = 'intervals'
                 WHERE activity_id = ?1 AND part IN ('track', 'series')",
                [&key],
            )
            .unwrap();
        crate::persistence::originals::keep_served(
            &engine.db,
            &key,
            SourceKind::Intervals,
            "fit",
            &fit,
            1,
        )
        .unwrap();
        let distance = file_series(&prepared.streams, "distance").to_vec();
        store_rounded(&engine, &key, "distance", &distance);
        at_version_zero(&engine, &key);

        let pass = rederive_all(&mut engine, 5);

        assert_eq!(pass.changed, vec![key.clone()]);
        assert_eq!(
            bits(&series_of(&engine, &key, "distance").unwrap()),
            bits(&distance)
        );
    }

    /// The library 0.4.0 left, upgraded, then given a ride imported from a
    /// file with its original kept.
    #[test]
    fn the_0_4_0_library_keeps_every_row_through_the_upgrade_and_the_pass() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let tables: Vec<String> = {
            let seed = rusqlite::Connection::open(&path).unwrap();
            seed.execute_batch(include_str!("../../../../tests/fixtures/v79_library.sql"))
                .unwrap();
            seed.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap()
        };
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let count = |engine: &PersistentEngine, table: &str| -> i64 {
            engine
                .db
                .query_row(&format!("SELECT COUNT(*) FROM \"{table}\""), [], |r| {
                    r.get(0)
                })
                .unwrap_or(0)
        };
        let ride = store(&mut engine, outdoor_ride().to_fit());
        at_version_zero(&engine, &ride.key);
        engine
            .db
            .execute(
                "DELETE FROM activity_streams WHERE activity_id = ?1 AND kind = 'heartrate'",
                [&ride.key],
            )
            .unwrap();
        let held: Vec<(String, i64)> = tables
            .iter()
            .map(|t| (t.clone(), count(&engine, t)))
            .collect();
        let library_rows = |engine: &PersistentEngine| -> Vec<(String, Vec<u8>)> {
            let mut rows = Vec::new();
            for sql in [
                "SELECT activity_id || ' ' || kind, data FROM activity_streams
                 WHERE activity_id LIKE 'lib-%' ORDER BY 1",
                "SELECT activity_id, track_data FROM gps_tracks WHERE activity_id LIKE 'lib-%' ORDER BY 1",
                "SELECT activity_id, CAST(raw AS BLOB) FROM activity_bodies
                 WHERE activity_id LIKE 'lib-%' ORDER BY 1",
            ] {
                rows.extend(
                    engine
                        .db
                        .prepare(sql)
                        .unwrap()
                        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                        .unwrap()
                        .map(Result::unwrap),
                );
            }
            rows
        };
        let library = library_rows(&engine);
        assert!(library.len() > 8, "{}", library.len());

        let pass = rederive_all(&mut engine, 2);

        assert_eq!(pass.changed, vec![ride.key.clone()]);
        assert_eq!(pass.failed, 0);
        assert_eq!(facts_of(&engine, &ride.key), ride.facts);
        assert_eq!(versions(&engine, &ride.key), at_current(&engine, &ride.key));
        assert_eq!(library_rows(&engine), library);
        for (table, before) in held {
            assert!(count(&engine, &table) >= before, "{table} lost rows");
        }
        drop(engine);
        crate::persistence::read_cache::close();
    }

    /// Scenario: the 0.4.0 library holds a served ride with rounded
    /// `distance` and `velocity_smooth`, a served ride the server holds no
    /// file for, and an imported ride with rows and no kept original. This
    /// build opens it, runs the originals backfill against a mock server, then
    /// the re-derive pass.
    ///
    /// Expected behaviour: every row and the athlete's fields are kept; the
    /// backfill asks `/activity/{id}/file` once for each served ride and never
    /// again; the re-derive pass makes no request; the served ride's distance
    /// reads at the file's precision and its smoothed speed is untouched; a
    /// second open owes nothing; and parts owed again after a version rise are
    /// looked at with the server still receiving nothing.
    #[test]
    fn the_0_4_0_library_is_asked_for_its_files_once_and_rederived_with_no_request() {
        use crate::net::original_backfill::{apply_batch, fetch_batch};
        use crate::persistence::originals::originals_owed;
        use httpmock::prelude::*;

        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let tables: Vec<String> = {
            let seed = rusqlite::Connection::open(&path).unwrap();
            seed.execute_batch(include_str!("../../../../tests/fixtures/v79_library.sql"))
                .unwrap();
            seed.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap()
        };
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();

        let fit = ride_in_hundredths();
        let (served_key, fileless_key) = ("i-served-with-file", "i-served-no-file");
        let given = |name: &str| {
            serde_json::json!({"name": name, "description": "Rode the loop", "icu_rpe": 6})
                .to_string()
        };
        let mut distance = Vec::new();
        for (key, start) in [
            (served_key, 1_762_000_000_i64),
            (fileless_key, 1_762_100_000),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO activities
                        (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date)
                     VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?2)",
                    rusqlite::params![key, start],
                )
                .unwrap();
            ride_sources::record(&engine.db, key, SourceKind::Intervals, "", key, start).unwrap();
            let file = prepare_file(key, &fit).unwrap().streams;
            let kept: Vec<StreamDto> = ["time", "distance", "velocity_smooth"]
                .into_iter()
                .map(|kind| series(kind, &file_series(&file, kind)[..30]))
                .collect();
            engine.store_trackless_streams(key, &kept).unwrap();
            engine
                .restore_stored_body(key, start, &given(key), None)
                .unwrap();
            if key == served_key {
                distance = file_series(&file, "distance").to_vec();
            }
            store_rounded(&engine, key, "distance", file_series(&file, "distance"));
            store_rounded(
                &engine,
                key,
                "velocity_smooth",
                file_series(&file, "velocity_smooth"),
            );
            at_version_zero(&engine, key);
        }
        let imported = store(&mut engine, outdoor_ride().to_fit());
        engine
            .db
            .execute(
                "DELETE FROM ride_originals WHERE activity_id = ?1",
                [&imported.key],
            )
            .unwrap();
        at_version_zero(&engine, &imported.key);
        assert_eq!(
            originals_owed(&engine.db)
                .unwrap()
                .into_iter()
                .map(|owed| owed.activity_id)
                .collect::<std::collections::BTreeSet<_>>(),
            [
                served_key,
                fileless_key,
                "lib-ride-1",
                "lib-ride-2",
                "lib-ride-3",
                "lib-run-1"
            ]
            .into_iter()
            .map(String::from)
            .collect(),
            "only the served rides are owed a file"
        );

        let count = |engine: &PersistentEngine, table: &str| -> i64 {
            engine
                .db
                .query_row(&format!("SELECT COUNT(*) FROM \"{table}\""), [], |r| {
                    r.get(0)
                })
                .unwrap_or(0)
        };
        let held: Vec<(String, i64)> = tables
            .iter()
            .map(|t| (t.clone(), count(&engine, t)))
            .collect();
        let bodies = |engine: &PersistentEngine| -> Vec<(String, String)> {
            engine
                .db
                .prepare("SELECT activity_id, raw FROM activity_bodies ORDER BY 1")
                .unwrap()
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        };
        let athlete_fields = bodies(&engine);
        let speed = row_of(&engine, served_key, "velocity_smooth");
        let fileless_rows = stream_rows(&engine, fileless_key);
        let imported_rows = stream_rows(&engine, &imported.key);

        let server = MockServer::start();
        let sent = fit.clone();
        let served_file = server.mock(|when, then| {
            when.method(GET)
                .path(format!("/activity/{served_key}/file"));
            then.status(200).body(sent);
        });
        let no_file = server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/activity/(i-served-no-file|lib-[a-z0-9-]+)/file$");
            then.status(404);
        });
        let anything_else = server.mock(|_, then| {
            then.status(500);
        });
        let gov = std::sync::Arc::new(crate::net::governor::Governor::new(
            1000,
            Box::new(crate::net::governor::NoopPolicy),
        ));
        let session = crate::net::live_source(
            crate::net::transport::Transport::with_governor(
                server.base_url(),
                crate::net::governor::AuthMethod::ApiKey("k"),
                gov,
            )
            .unwrap(),
            String::new(),
        );
        let backfill = |engine: &PersistentEngine| {
            let queue = originals_owed(&engine.db).unwrap();
            let results = crate::runtime::block_on(fetch_batch(&session, &queue));
            apply_batch(&engine.db, &results, 7).unwrap()
        };

        let first = backfill(&engine);
        assert_eq!(first.kept, 1);
        assert_eq!(first.absent, 5);
        assert_eq!(backfill(&engine), Default::default());
        served_file.assert_calls(1);
        no_file.assert_calls(5);

        let pass = rederive_all(&mut engine, 2);

        served_file.assert_calls(1);
        no_file.assert_calls(5);
        anything_else.assert_calls(0);
        assert_eq!(pass.failed, 0);
        assert!(pass.changed.contains(&served_key.to_string()), "{pass:?}");
        assert!(
            !pass.changed.contains(&fileless_key.to_string()),
            "{pass:?}"
        );
        assert!(codec::series_blob_is_exact(&row_of(
            &engine, served_key, "distance"
        )));
        assert_eq!(
            bits(&series_of(&engine, served_key, "distance").unwrap()),
            bits(&distance)
        );
        assert_eq!(row_of(&engine, served_key, "velocity_smooth"), speed);
        assert_eq!(stream_rows(&engine, fileless_key), fileless_rows);
        assert_eq!(stream_rows(&engine, &imported.key), imported_rows);
        assert_eq!(facts_of(&engine, &imported.key), imported.facts);
        assert_eq!(bodies(&engine), athlete_fields);
        for (table, before) in &held {
            assert!(count(&engine, table) >= *before, "{table} lost rows");
        }
        assert_eq!(
            versions(&engine, served_key),
            vec![(Part::Series, derivation::SERIES)]
        );
        for key in [fileless_key, imported.key.as_str()] {
            assert!(
                looked(&engine, key)
                    .iter()
                    .all(|(_, version)| *version == derivation::SERIES),
                "{key} is marked as looked at"
            );
        }
        assert!(
            engine.file_track_check(fileless_key).is_none(),
            "the fileless ride is never decoded"
        );

        drop(engine);
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let stored = stream_rows(&engine, served_key);
        assert!(originals_owed(&engine.db).unwrap().is_empty());
        let reopened = rederive_all(&mut engine, 2);
        assert_eq!(reopened, Batch::default());
        assert_eq!(reopened.decoded, 0);
        assert_eq!(stream_rows(&engine, served_key), stored);

        // A version rise leaves every stored part below the current version
        // and not yet looked at under it, which is this state.
        engine
            .db
            .execute("UPDATE ride_parts SET derivation = 0, looked = 0", [])
            .unwrap();
        let raised = rederive_all(&mut engine, 2);
        assert!(raised.last.is_some(), "the rides are met again");
        assert_eq!(raised.failed, 0);
        assert_eq!(raised.decoded, 1, "{raised:?}");
        assert_eq!(row_of(&engine, served_key, "velocity_smooth"), speed);
        assert_eq!(bodies(&engine), athlete_fields);
        served_file.assert_calls(1);
        no_file.assert_calls(5);
        anything_else.assert_calls(0);
        assert_eq!(rederive_all(&mut engine, 2), Batch::default());
        drop(engine);
        crate::persistence::read_cache::close();
    }

    /// Waits until a pass started on the global engine has returned.
    fn wait_until_idle() {
        super::wait_until_idle(&RUNNING);
    }

    /// The server the engine is pointed at, answering anything it is asked.
    #[test]
    fn the_pass_asks_the_server_nothing_and_records_its_run() {
        use crate::persistence::job_runs::{BackgroundJob, job_runs};
        use crate::persistence::start::FfiStartOutcome;
        use crate::persistence::with_persistent_engine;
        use httpmock::prelude::*;

        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("rederive_offline.db");
        let server = MockServer::start();
        let anything = server.mock(|_, then| {
            then.status(200).body("{}");
        });
        let _base = crate::net::sync::test_base_url(server.base_url());
        let _credentials = crate::net::sync::test_credentials();
        let keys = with_persistent_engine(|engine| {
            let ride = store(engine, outdoor_ride().to_fit());
            at_version_zero(engine, &ride.key);
            served(engine, "i-served-offline");
            at_version_zero(engine, "i-served-offline");
            served(engine, "i-served-rounded-offline");
            store_rounded(engine, "i-served-rounded-offline", "watts", &[Some(1.0); 4]);
            at_version_zero(engine, "i-served-rounded-offline");
            let fit = ride_in_hundredths();
            let file = served_from(engine, "i-rounded-file-offline", &fit, 30);
            store_rounded(
                engine,
                "i-rounded-file-offline",
                "distance",
                file_series(&file, "distance"),
            );
            at_version_zero(engine, "i-rounded-file-offline");
            vec![ride.key]
        })
        .unwrap();

        assert_eq!(
            super::super::start_rederive_pass(),
            FfiStartOutcome::Started
        );
        wait_until_idle();

        assert_eq!(anything.calls(), 0);
        let run = with_persistent_engine(|engine| {
            job_runs(&engine.db)
                .unwrap()
                .into_iter()
                .find(|run| run.job == BackgroundJob::PartRederive)
        })
        .unwrap()
        .expect("a run row");
        assert_eq!((run.handled, run.changed, run.failed), (4, 3, 0));
        with_persistent_engine(|engine| {
            assert_eq!(versions(engine, &keys[0]), at_current(engine, &keys[0]));
        })
        .unwrap();
        assert_eq!(
            super::super::start_rederive_pass(),
            FfiStartOutcome::NotOwed
        );
    }

    /// Scenario: the kept original of a ride owed a re-derivation fails its
    /// digest.
    ///
    /// Expected behaviour: nothing of the ride is written, the original stays
    /// where the repair pass meets it, and the next run decodes nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_original_that_fails_its_digest_is_left_for_the_repair_pass() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ride = store(&mut engine, outdoor_ride().to_fit());
        at_version_zero(&engine, &ride.key);
        flip_a_byte_of_the_original(&engine, &ride.key);
        let rows = stream_rows(&engine, &ride.key);
        let body = raw_of(&engine, &ride.key);

        let first = rederive_all(&mut engine, 5);
        let second = rederive_all(&mut engine, 5);

        assert_eq!(first.decoded, 1);
        assert!(first.changed.is_empty(), "{first:?}");
        assert_eq!(stream_rows(&engine, &ride.key), rows);
        assert_eq!(raw_of(&engine, &ride.key), body);
        assert!(versions(&engine, &ride.key).iter().all(|(_, v)| *v == 0));
        let kept: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM ride_originals WHERE activity_id = ?1",
                [&ride.key],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kept, 1, "the original stays for the repair pass");
        assert_eq!(second.decoded, 0);
        assert_eq!(second.last, None);
    }

    /// Scenario: a pass is stopped after its first batch.
    ///
    /// Expected behaviour: the next batch starts after the cursor and works the
    /// rest, and a run from the start meets nothing it already wrote.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pass_stopped_after_one_batch_resumes_from_its_cursor() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let keys = ["i-cursor-a", "i-cursor-b", "i-cursor-c"];
        for key in keys {
            served(&engine, key);
            at_version_zero(&engine, key);
        }

        let first = rederive_batch(&mut engine, "", 1);
        let rest = rederive_batch(&mut engine, first.last.as_deref().unwrap(), 10);

        assert_eq!(first.changed, vec![keys[0].to_string()]);
        assert_eq!(rest.changed, vec![keys[1].to_string(), keys[2].to_string()]);
        assert_eq!(rederive_all(&mut engine, 10).last, None);
    }

    /// Scenario: the pass is asked to start while one is running.
    ///
    /// Expected behaviour: the second start answers busy and starts nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_start_while_one_runs_answers_busy() {
        use crate::persistence::start::FfiStartOutcome;
        use std::sync::atomic::Ordering;

        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("rederive_busy.db");
        crate::persistence::with_persistent_engine(|engine| {
            served(engine, "i-busy");
            at_version_zero(engine, "i-busy");
        })
        .unwrap();
        RUNNING.store(true, Ordering::SeqCst);

        let outcome = super::super::start_rederive_pass();
        RUNNING.store(false, Ordering::SeqCst);

        assert_eq!(outcome, FfiStartOutcome::Busy);
        let owed = crate::persistence::with_persistent_engine(|engine| {
            below_current(&engine.db, "", 10).unwrap()
        })
        .unwrap();
        assert_eq!(owed, vec!["i-busy".to_string()]);
    }

    /// Scenario: the athlete pauses the pass, and a start comes while it is paused.
    ///
    /// Expected behaviour: the start answers held and writes nothing, and a
    /// resume lists the ride, writes it and records the run as complete.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_paused_pass_starts_nothing_until_it_is_resumed() {
        use crate::persistence::job_runs::{BackgroundJob, RunOutcome, job_runs};
        use crate::persistence::start::FfiStartOutcome;

        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("rederive_paused.db");
        let key = crate::persistence::with_persistent_engine(|engine| {
            served(engine, "i-paused");
            at_version_zero(engine, "i-paused");
            "i-paused".to_string()
        })
        .unwrap();

        pause_pass();
        assert_eq!(super::super::start_rederive_pass(), FfiStartOutcome::Held);
        let owed = crate::persistence::with_persistent_engine(|engine| {
            below_current(&engine.db, "", 10).unwrap()
        })
        .unwrap();
        assert_eq!(owed, vec![key.clone()]);

        assert_eq!(resume_pass(), FfiStartOutcome::Started);
        wait_until_idle();
        let owed = crate::persistence::with_persistent_engine(|engine| {
            below_current(&engine.db, "", 10).unwrap()
        })
        .unwrap();
        assert!(owed.is_empty());
        let run = crate::persistence::with_persistent_engine(|engine| {
            job_runs(&engine.db)
                .unwrap()
                .into_iter()
                .find(|run| run.job == BackgroundJob::PartRederive)
        })
        .unwrap()
        .expect("a run row");
        assert_eq!(run.outcome, RunOutcome::Complete);
    }

    /// Scenario: a ride of the sample library holds series.
    ///
    /// Expected behaviour: it has no part rows, so the pass never lists it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_of_the_sample_library_is_never_listed() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        served(&engine, "demo-test-0");

        assert!(below_current(&engine.db, "", 10).unwrap().is_empty());
        assert_eq!(rederive_all(&mut engine, 5).last, None);
    }
    /// Scenario: a ride read from a GPX file or a health session was stored by
    /// a build that gave it its elapsed time as moving time, and its parts are
    /// owed again.
    ///
    /// Expected behaviour: the pass measures the moving time from the kept
    /// original into the body and the metrics row, with the average speed
    /// over it, and keeps what the athlete gave. A ride whose original has
    /// nothing to measure from is left with no moving time.
    mod moving_time {
        use super::*;
        use crate::net::import::rebuild::prepare_kept;
        use crate::persistence::health_session::{
            HealthReading, HealthRoutePoint, HealthSession, Stored as SessionStored, store_session,
        };

        const START: i64 = 1_700_000_000;
        const HOUR: i64 = 3_600;

        fn stopped(second: i64) -> bool {
            (1_500..2_100).contains(&second)
        }

        /// The latitude at `second` of an hour at 3 m/s northwards with ten
        /// minutes stood still in the middle.
        fn latitude_at(second: i64) -> f64 {
            let moved = (0..second).step_by(10).filter(|s| !stopped(*s)).count();
            46.5 + moved as f64 * 0.000_270
        }

        fn iso(unix: i64) -> String {
            chrono::DateTime::from_timestamp(unix, 0)
                .unwrap()
                .format("%Y-%m-%dT%H:%M:%SZ")
                .to_string()
        }

        fn gpx_with_a_stop(positions: bool) -> Vec<u8> {
            let mut out = String::from(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" \
                 creator=\"fixture\" xmlns=\"http://www.topografix.com/GPX/1/1\" \
                 xmlns:gpxtpx=\"http://www.garmin.com/xmlschemas/TrackPointExtension/v1\">\n\
                 <trk><type>running</type><trkseg>\n",
            );
            for second in (0..=HOUR).step_by(10) {
                let place = if positions {
                    format!(" lat=\"{:.6}\" lon=\"6.500000\"", latitude_at(second))
                } else {
                    String::new()
                };
                out.push_str(&format!(
                    "<trkpt{place}><time>{}</time><extensions><gpxtpx:TrackPointExtension>\
                     <gpxtpx:hr>140</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>\
                     </trkpt>\n",
                    iso(START + second)
                ));
            }
            out.push_str("</trkseg></trk></gpx>\n");
            out.into_bytes()
        }

        fn store_gpx(engine: &mut PersistentEngine, bytes: &[u8]) -> String {
            let key = file_source_key(bytes);
            settle(
                engine,
                &key,
                Kept::Table {
                    source: SourceKind::Files,
                },
                bytes,
                prepare_kept(&key, "gpx", bytes),
            )
            .expect("stored");
            key
        }

        fn session_with_a_stop() -> HealthSession {
            HealthSession {
                record_id: "stop-in-the-middle".into(),
                kind: "RUNNING".into(),
                start_unix: START,
                end_unix: Some(START + HOUR),
                route: (0..=HOUR)
                    .step_by(10)
                    .map(|second| HealthRoutePoint {
                        time_ms: (START + second) * 1_000,
                        lat: latitude_at(second),
                        lon: 6.5,
                        ..HealthRoutePoint::default()
                    })
                    .collect(),
                heart_rate: (0..=HOUR)
                    .step_by(10)
                    .map(|second| HealthReading {
                        start_ms: (START + second) * 1_000,
                        end_ms: None,
                        value: 140.0,
                    })
                    .collect(),
                ..HealthSession::default()
            }
        }

        fn store_health(engine: &mut PersistentEngine) -> String {
            match store_session(engine, SourceKind::HealthConnect, &session_with_a_stop()) {
                Ok(SessionStored::Row { key, .. }) => key,
                other => panic!("the session was not stored as a row: {other:?}"),
            }
        }

        /// What a build that gave the ride its elapsed time as moving time
        /// left in the body and the metrics row.
        fn as_stored_before(engine: &mut PersistentEngine, key: &str) {
            let mut body = raw_of(engine, key);
            let elapsed = body["elapsed_time"].as_i64().expect("an elapsed time");
            body["moving_time"] = elapsed.into();
            if let Some(distance) = body["distance"].as_f64() {
                body["average_speed"] = (distance / elapsed as f64).into();
            }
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
            engine
                .db
                .execute(
                    "UPDATE activity_metrics SET moving_time = ?2 WHERE activity_id = ?1",
                    rusqlite::params![key, elapsed],
                )
                .unwrap();
            at_version_zero(engine, key);
        }

        fn stored_moving_time(engine: &PersistentEngine, key: &str) -> i64 {
            engine
                .db
                .query_row(
                    "SELECT moving_time FROM activity_metrics WHERE activity_id = ?1",
                    [key],
                    |r| r.get(0),
                )
                .unwrap()
        }

        fn measured_from_the_original(engine: &PersistentEngine, key: &str) -> i64 {
            let prepared = crate::net::import::rebuild::prepared_original(&engine.db, key)
                .unwrap()
                .expect("the original reads");
            let body: serde_json::Value = serde_json::from_str(&prepared.body.raw).unwrap();
            body["moving_time"]
                .as_i64()
                .expect("a measured moving time")
        }

        fn assert_measured(engine: &PersistentEngine, key: &str) {
            let measured = measured_from_the_original(engine, key);
            assert!((measured - 3_000).abs() <= 20, "{measured}");
            let body = raw_of(engine, key);
            assert_eq!(body["moving_time"].as_i64(), Some(measured));
            assert_eq!(body["elapsed_time"].as_i64(), Some(HOUR));
            let distance = body["distance"].as_f64().expect("a distance");
            assert_eq!(
                body["average_speed"].as_f64(),
                Some(distance / measured as f64)
            );
            assert_eq!(stored_moving_time(engine, key), measured);
        }

        #[test]
        fn a_gpx_ride_stored_with_its_elapsed_time_is_measured_from_its_original() {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let key = store_gpx(&mut engine, &gpx_with_a_stop(true));
            let given = set_given(&mut engine, &key);
            as_stored_before(&mut engine, &key);
            assert_eq!(stored_moving_time(&engine, &key), HOUR);

            let pass = rederive_all(&mut engine, 5);

            assert!(pass.changed.contains(&key), "{pass:?}");
            assert_measured(&engine, &key);
            let after = raw_of(&engine, &key);
            for field in ["name", "description", "icu_rpe"] {
                assert_eq!(after[field], given[field], "{field}");
            }
            assert_eq!(rederive_all(&mut engine, 5).decoded, 0);
        }

        #[test]
        fn a_health_session_stored_with_its_elapsed_time_is_measured_from_its_original() {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let key = store_health(&mut engine);
            as_stored_before(&mut engine, &key);
            assert_eq!(stored_moving_time(&engine, &key), HOUR);

            let pass = rederive_all(&mut engine, 5);

            assert!(pass.changed.contains(&key), "{pass:?}");
            assert_measured(&engine, &key);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_gpx_ride_with_nothing_to_measure_from_has_no_moving_time() {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let key = store_gpx(&mut engine, &gpx_with_a_stop(false));
            as_stored_before(&mut engine, &key);
            assert_eq!(stored_moving_time(&engine, &key), HOUR);

            rederive_all(&mut engine, 5);

            let body = raw_of(&engine, &key);
            assert!(body.get("moving_time").is_none(), "{body}");
            assert!(body.get("average_speed").is_none(), "{body}");
            assert_eq!(body["elapsed_time"].as_i64(), Some(HOUR));
            assert_eq!(stored_moving_time(&engine, &key), 0);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_body_intervals_icu_served_keeps_its_moving_time() {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let key = store_gpx(&mut engine, &gpx_with_a_stop(true));
            as_stored_before(&mut engine, &key);
            let body = raw_of(&engine, &key);
            let date: i64 = engine
                .db
                .query_row(
                    "SELECT date FROM activity_bodies WHERE activity_id = ?1",
                    [&key],
                    |r| r.get(0),
                )
                .unwrap();
            engine
                .restore_stored_body(&key, date, &body.to_string(), Some(true))
                .unwrap();

            rederive_all(&mut engine, 5);

            assert_eq!(raw_of(&engine, &key)["moving_time"].as_i64(), Some(HOUR));
            assert_eq!(stored_moving_time(&engine, &key), HOUR);
        }
    }
}
