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
        name_typed: None,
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

/// The failures the restore job holds, each reason with the keys under it.
fn restore_failures(
    engine: &PersistentEngine,
) -> Vec<(crate::persistence::job_failures::FfiJobFailureReason, Vec<String>)> {
    use crate::persistence::job_failures::{job_failure_activities, job_failures};
    use crate::persistence::job_runs::BackgroundJob::KeptFileRestore as Job;
    job_failures(&engine.db, Job)
        .unwrap()
        .into_iter()
        .map(|count| {
            let keys = job_failure_activities(&engine.db, Job, count.reason, None, 50)
                .unwrap()
                .into_iter()
                .map(|row| row.activity_id)
                .collect();
            (count.reason, keys)
        })
        .collect()
}

#[test]
fn an_original_that_cannot_be_read_is_filed_as_a_failure_until_it_is_stored() {
    use crate::persistence::job_failures::FfiJobFailureReason as Reason;
    let mut engine = PersistentEngine::in_memory().unwrap();
    let damaged = store(&mut engine, outdoor_ride().to_fit());
    lose_rows(&mut engine, &damaged);
    flip_a_byte_of_the_original(&engine, &damaged.key);

    rebuild_all(&mut engine, 5);

    assert_eq!(
        restore_failures(&engine),
        vec![(Reason::UnreadableFile, vec![damaged.key.clone()])]
    );
    // An original that does not read is not promised back by the loss report.
    assert_eq!(
        crate::persistence::sections::history::originals_owed_a_rebuild(&engine.db),
        0
    );
    // Met again, it is still one failure, not two.
    rebuild_all(&mut engine, 5);
    assert_eq!(restore_failures(&engine).len(), 1);
    // A file that decodes later clears it.
    keep_original(
        &engine.db,
        &damaged.key,
        SourceKind::Files,
        "fit",
        &damaged.fit,
        1,
    )
    .unwrap();
    let pass = rebuild_all(&mut engine, 5);
    assert_eq!(pass.rebuilt, vec![damaged.key]);
    assert!(restore_failures(&engine).is_empty());
}

#[test]
fn a_recording_with_no_file_on_disk_is_filed_as_not_found() {
    use crate::persistence::job_failures::FfiJobFailureReason as Reason;
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    crate::net::upload_recording::set_files_root(dir.path().to_str().unwrap());
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut gone = recording_for("rec-gone", "recordings/missing.fit", "No file");
    gone.id = "rec-gone".to_string();
    engine.insert_recording(&gone).unwrap();

    rebuild_all(&mut engine, 5);
    crate::net::upload_recording::set_files_root("");

    assert_eq!(
        restore_failures(&engine),
        vec![(Reason::NotFound, vec!["rec-gone".to_string()])]
    );
}

#[test]
fn a_recording_whose_file_is_on_disk_and_whose_ride_is_gone_is_rebuilt_from_the_file() {
    let _serial = crate::test_globals::serial_global_state();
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
    use crate::net::import::rebuild::rederive::{Batch, RUNNING, rederive_all};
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
            ]
        );
        let after = raw_of(&engine, &ride.key);
        for key in ["name", "description", "icu_rpe"] {
            assert_eq!(after[key], given[key], "{key}");
        }
        assert!(below_current(&engine.db, "", 10).unwrap().is_empty());
    }

    /// The decode is made before the write takes the library, and an original
    /// replaced in between is decoded again at the write, so the write is
    /// never made from the bytes that were read.
    #[test]
    fn a_kept_original_is_decoded_ahead_of_the_write_and_again_when_it_changed() {
        use crate::net::import::rebuild::rederive::{
            DECODED_AT_WRITE, batch_keys, decode_ahead, rederive_keys,
        };
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ride = store(&mut engine, outdoor_ride().to_fit());
        at_version_zero(&engine, &ride.key);
        engine
            .db
            .execute(
                "DELETE FROM activity_streams WHERE activity_id = ?1 AND kind = 'heartrate'",
                [&ride.key],
            )
            .unwrap();

        DECODED_AT_WRITE.with(|n| n.set(0));
        let keys = batch_keys(&engine.db, "", 5);
        let ahead = decode_ahead(&engine.db, &keys);
        let pass = rederive_keys(
            &mut engine,
            keys,
            ahead,
            &crate::persistence::job_runs::RunKey::mint(),
        );
        assert_eq!(pass.changed, vec![ride.key.clone()]);
        assert_eq!(DECODED_AT_WRITE.with(|n| n.get()), 0);
        assert!(series_of(&engine, &ride.key, "heartrate").is_some());

        at_version_zero(&engine, &ride.key);
        let keys = batch_keys(&engine.db, "", 5);
        let ahead = decode_ahead(&engine.db, &keys);
        engine
            .db
            .execute(
                "UPDATE ride_originals SET sha256 = zeroblob(32) WHERE activity_id = ?1",
                [&ride.key],
            )
            .unwrap();
        rederive_keys(
            &mut engine,
            keys,
            ahead,
            &crate::persistence::job_runs::RunKey::mint(),
        );
        assert_eq!(DECODED_AT_WRITE.with(|n| n.get()), 1);
    }

    /// The zone times Veloq binned, owed alone: the binning gives what is
    /// stored, so the ride's body is not written and the zones take the
    /// current version.
    #[test]
    fn zones_the_current_binning_gives_again_take_the_current_version() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .set_sport_settings(r#"[{"types":["Ride"],"hr_zones":[114,133,152,171,190]}]"#)
            .unwrap();
        let ride = store(&mut engine, outdoor_ride().to_fit());
        crate::net::garmin::ingest::finish_batch(&mut engine, std::slice::from_ref(&ride.key));
        let body = raw_of(&engine, &ride.key);
        engine
            .db
            .execute(
                "UPDATE ride_parts SET derivation = 0
                 WHERE activity_id = ?1 AND part = 'zones'",
                [&ride.key],
            )
            .unwrap();

        let pass = rederive_all(&mut engine, 5);

        assert_eq!(pass.decoded, 1);
        assert_eq!(raw_of(&engine, &ride.key), body);
        assert_eq!(
            versions(&engine, &ride.key),
            vec![
                (Part::Track, derivation::TRACK),
                (Part::Series, derivation::SERIES),
                (Part::Zones, derivation::ZONES),
            ]
        );
    }

    /// Scenario: a library pulled newest first lost the threshold rows that
    /// agreed with a neighbour, and the rides still hold their originals.
    ///
    /// Expected behaviour: the pass rebuilds the row each original states for
    /// its own day, so every past ride reads the figure its file gave.
    #[test]
    fn threshold_rows_lost_to_an_earlier_order_are_rebuilt_from_the_kept_originals() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .set_sport_settings(r#"[{"types":["Ride"],"hr_zones":[114,133,152,171,190]}]"#)
            .unwrap();
        let mut ride = outdoor_ride();
        ride.thresholds = Some(crate::fit::synthetic::Thresholds {
            max_hr: Some(188),
            ..Default::default()
        });
        let ride = store(&mut engine, ride.to_fit());
        crate::net::garmin::ingest::finish_batch(&mut engine, std::slice::from_ref(&ride.key));
        let rows = |engine: &PersistentEngine| -> i64 {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM athlete_thresholds WHERE field = 'max_hr'",
                    [],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!(rows(&engine), 1);
        engine
            .db
            .execute("DELETE FROM athlete_thresholds WHERE field = 'max_hr'", [])
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE ride_parts SET derivation = 0
                 WHERE activity_id = ?1 AND part = 'zones'",
                [&ride.key],
            )
            .unwrap();

        rederive_all(&mut engine, 5);

        assert_eq!(rows(&engine), 1);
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
        assert_eq!(first.left.len(), 1);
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
        assert_eq!(pass.failed, Vec::<String>::new());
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
        // The rides below are held by intervals.icu, which is owed their files
        // only while it is connected.
        crate::persistence::library_sources::add(
            &engine.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
            None,
            Some("i900100"),
            1,
        )
        .unwrap();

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
        assert_eq!(pass.failed, Vec::<String>::new());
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
        assert_eq!(raised.failed, Vec::<String>::new());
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

        fn gpx_with_jittering_altitude() -> Vec<u8> {
            let mut out = String::from(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" \
                 creator=\"fixture\" xmlns=\"http://www.topografix.com/GPX/1/1\">\n\
                 <trk><type>running</type><trkseg>\n",
            );
            for second in 0..226 {
                let altitude = 500.0
                    + second as f64 * (10.0 / 225.0)
                    + if second % 2 == 0 { 1.5 } else { -1.5 };
                out.push_str(&format!(
                    "<trkpt lat=\"{:.6}\" lon=\"6.500000\"><ele>{altitude:.2}</ele>\
                     <time>{}</time></trkpt>\n",
                    46.5 + second as f64 * 0.00001,
                    iso(START + second),
                ));
            }
            out.push_str("</trkseg></trk></gpx>\n");
            out.into_bytes()
        }

        #[test]
        fn a_gpx_ride_stored_with_summed_altitude_steps_is_counted_by_the_gain_rule() {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let key = store_gpx(&mut engine, &gpx_with_jittering_altitude());
            let mut body = raw_of(&engine, &key);
            body["total_elevation_gain"] = 337.0.into();
            let date: i64 = engine
                .db
                .query_row(
                    "SELECT date FROM activity_bodies WHERE activity_id = ?1",
                    [&key],
                    |r| r.get(0),
                )
                .unwrap();
            engine
                .restore_stored_body(&key, date, &body.to_string(), None)
                .unwrap();
            at_version_zero(&engine, &key);

            let pass = rederive_all(&mut engine, 5);

            assert!(pass.changed.contains(&key), "{pass:?}");
            let gain = raw_of(&engine, &key)["total_elevation_gain"]
                .as_f64()
                .expect("a gain");
            assert!((gain - 10.0).abs() <= 1.0, "{gain}");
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

        /// Scenario: a ride stored with its elapsed time as moving time is
        /// measured again by a pass started from the job, which keeps a run.
        ///
        /// Expected behaviour: each figure the pass writes names the run that
        /// wrote it, and that run is the one the job history records.
        #[test]
        fn a_measured_figure_names_the_run_that_measured_it() {
            use crate::persistence::job_runs::{BackgroundJob, run_keys_of};
            use crate::persistence::start::FfiStartOutcome;
            use crate::persistence::with_persistent_engine;

            let _serial = crate::test_globals::serial_global_state();
            let _dir = crate::test_globals::init_global_engine("rederive_measured_run.db");
            let key = with_persistent_engine(|engine| {
                let key = store_gpx(engine, &gpx_with_a_stop(true));
                as_stored_before(engine, &key);
                key
            })
            .unwrap();

            assert_eq!(
                crate::net::import::rebuild::start_rederive_pass(),
                FfiStartOutcome::Started
            );
            super::wait_until_idle();

            with_persistent_engine(|engine| {
                let runs = run_keys_of(&engine.db, BackgroundJob::PartRederive).unwrap();
                assert_eq!(runs.len(), 1, "{runs:?}");
                let figures: Vec<Option<String>> = {
                    let mut stmt = engine
                        .db
                        .prepare(
                            "SELECT run_key FROM activity_history
                             WHERE activity_id = ?1 AND details LIKE '%measured_again%'",
                        )
                        .unwrap();
                    stmt.query_map([&key], |row| row.get(0))
                        .unwrap()
                        .collect::<Result<_, _>>()
                        .unwrap()
                };
                assert!(!figures.is_empty(), "the pass measured no figure");
                assert!(runs[0].is_some(), "the run has no key");
                assert!(
                    figures.iter().all(|figure| *figure == runs[0]),
                    "figures {figures:?} against run {runs:?}"
                );
            })
            .unwrap();
        }
    }

    /// Scenario: rides read from GPX and TCX files were stored by a build that
    /// kept a fix at latitude 0, longitude 0 as a real one, or that dropped a
    /// TCX's own distance when one point lacked it. Their track and series are
    /// stamped with the version that build wrote.
    ///
    /// Expected behaviour: the pass reads the kept original again, stores the
    /// track without the placeholder fix and puts the distance the current
    /// decoder measures into the body and the metrics row. A file that gives
    /// no distance leaves the one the ride holds.
    mod distance {
        use super::*;
        use crate::GpsPoint;
        use crate::net::import::rebuild::prepare_kept;
        use crate::persistence::source_kind::Origin;

        /// The track and series version written by builds that kept a 0,0
        /// fix and dropped a TCX's distance at one gap.
        const BEFORE_THE_FIX: i64 = 2;

        const START: i64 = 1_700_000_000;

        fn iso(unix: i64) -> String {
            chrono::DateTime::from_timestamp(unix, 0)
                .unwrap()
                .format("%Y-%m-%dT%H:%M:%SZ")
                .to_string()
        }

        fn store_file(engine: &mut PersistentEngine, format: &str, bytes: &[u8]) -> String {
            let key = file_source_key(bytes);
            settle(
                engine,
                &key,
                Kept::Table {
                    source: SourceKind::Files,
                },
                bytes,
                prepare_kept(&key, format, bytes),
            )
            .expect("stored");
            key
        }

        /// Forty fixes 10 s apart heading north, the middle one written as
        /// 0,0 by a logger with no signal.
        fn gpx_with_a_placeholder_fix() -> Vec<u8> {
            let mut out = String::from(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" \
                 creator=\"fixture\" xmlns=\"http://www.topografix.com/GPX/1/1\" \
                 xmlns:gpxtpx=\"http://www.garmin.com/xmlschemas/TrackPointExtension/v1\">\n\
                 <trk><type>running</type><trkseg>\n",
            );
            for i in 0..40_i64 {
                let (lat, lon) = if i == 20 {
                    (0.0, 0.0)
                } else {
                    (47.37 + i as f64 * 0.000_3, 8.54)
                };
                out.push_str(&format!(
                    "<trkpt lat=\"{lat:.6}\" lon=\"{lon:.6}\"><time>{}</time><extensions>\
                     <gpxtpx:TrackPointExtension><gpxtpx:hr>140</gpxtpx:hr>\
                     </gpxtpx:TrackPointExtension></extensions></trkpt>\n",
                    iso(START + i * 10)
                ));
            }
            out.push_str("</trkseg></trk></gpx>\n");
            out.into_bytes()
        }

        /// An indoor session of 100 points 1 s apart with a cumulative
        /// distance growing 10 m a second, one middle point holding only its
        /// time and heart rate.
        fn indoor_tcx_with_a_gap() -> Vec<u8> {
            let mut out = String::from(
                "<?xml version=\"1.0\"?>\n<TrainingCenterDatabase \
                 xmlns=\"http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2\">\n\
                 <Activities><Activity Sport=\"Biking\"><Id>x</Id>\
                 <Lap StartTime=\"2023-11-14T22:13:20Z\"><Track>\n",
            );
            for i in 0..100_i64 {
                let distance = if i == 50 {
                    String::new()
                } else {
                    format!("<DistanceMeters>{}</DistanceMeters>", i * 10)
                };
                out.push_str(&format!(
                    "<Trackpoint><Time>{}</Time>{distance}\
                     <HeartRateBpm><Value>130</Value></HeartRateBpm></Trackpoint>\n",
                    iso(START + i)
                ));
            }
            out.push_str("</Track></Lap></Activity></Activities></TrainingCenterDatabase>\n");
            out.into_bytes()
        }

        /// A GPX of timed points with no position, whose distance an index
        /// gave.
        fn gpx_with_no_fix() -> Vec<u8> {
            let mut out = String::from(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" \
                 creator=\"fixture\" xmlns=\"http://www.topografix.com/GPX/1/1\" \
                 xmlns:gpxtpx=\"http://www.garmin.com/xmlschemas/TrackPointExtension/v1\">\n\
                 <trk><type>running</type><trkseg>\n",
            );
            for i in 0..40_i64 {
                out.push_str(&format!(
                    "<trkpt><time>{}</time><extensions><gpxtpx:TrackPointExtension>\
                     <gpxtpx:hr>150</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>\
                     </trkpt>\n",
                    iso(START + i * 10)
                ));
            }
            out.push_str("</trkseg></trk></gpx>\n");
            out.into_bytes()
        }

        /// What the earlier build left: `distance` in the body and the
        /// metrics row, none when it gave none, and the track and series
        /// stamped with its version.
        fn as_stored_before(engine: &mut PersistentEngine, key: &str, distance: Option<f64>) {
            let mut body = raw_of(engine, key);
            match distance {
                Some(metres) => body["distance"] = metres.into(),
                None => {
                    let fields = body.as_object_mut().expect("a body object");
                    fields.remove("distance");
                    fields.remove("average_speed");
                }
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
                    "UPDATE activity_metrics SET distance = ?2 WHERE activity_id = ?1",
                    rusqlite::params![key, distance.unwrap_or(0.0)],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "UPDATE ride_parts SET derivation = ?2, looked = ?2
                     WHERE activity_id = ?1 AND part IN ('track', 'series')",
                    rusqlite::params![key, BEFORE_THE_FIX],
                )
                .unwrap();
        }

        fn stored_distance(engine: &PersistentEngine, key: &str) -> f64 {
            engine
                .db
                .query_row(
                    "SELECT distance FROM activity_metrics WHERE activity_id = ?1",
                    [key],
                    |r| r.get(0),
                )
                .unwrap()
        }

        #[test]
        fn a_gpx_stored_with_a_placeholder_fix_loses_it_and_the_distance_it_added() {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let bytes = gpx_with_a_placeholder_fix();
            let key = store_file(&mut engine, "gpx", &bytes);
            let prepared = prepare_kept(&key, "gpx", &bytes).unwrap();
            let measured: serde_json::Value = serde_json::from_str(&prepared.body.raw).unwrap();
            let distance = measured["distance"].as_f64().expect("a measured distance");
            assert!(distance < 2_000.0, "{distance}");
            let mut kept_fix = prepared.coords.clone();
            kept_fix.insert(20, GpsPoint::new(0.0, 0.0));
            engine
                .rederive_stored_track(&key, &kept_fix, &[], Origin::from(SourceKind::Files))
                .unwrap();
            as_stored_before(&mut engine, &key, Some(distance + 10_670_000.0));

            let pass = rederive_all(&mut engine, 5);

            assert!(pass.changed.contains(&key), "{pass:?}");
            let track = engine.get_gps_track(&key).expect("a track");
            assert_eq!(track.len(), prepared.coords.len());
            assert!(
                !track
                    .iter()
                    .any(|p| p.latitude == 0.0 && p.longitude == 0.0),
                "the placeholder fix is still stored"
            );
            assert_eq!(raw_of(&engine, &key)["distance"].as_f64(), Some(distance));
            assert_eq!(stored_distance(&engine, &key), distance);
            assert_eq!(rederive_all(&mut engine, 5).decoded, 0);
        }

        #[test]
        fn an_indoor_tcx_stored_with_no_distance_gains_the_one_its_file_records() {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let key = store_file(&mut engine, "tcx", &indoor_tcx_with_a_gap());
            as_stored_before(&mut engine, &key, None);

            let pass = rederive_all(&mut engine, 5);

            assert!(pass.changed.contains(&key), "{pass:?}");
            assert_eq!(raw_of(&engine, &key)["distance"].as_f64(), Some(990.0));
            assert_eq!(stored_distance(&engine, &key), 990.0);
        }

        #[test]
        fn a_file_that_gives_no_distance_keeps_the_one_the_ride_holds() {
            let mut engine = PersistentEngine::in_memory().unwrap();
            let key = store_file(&mut engine, "gpx", &gpx_with_no_fix());
            as_stored_before(&mut engine, &key, Some(5_000.0));

            rederive_all(&mut engine, 5);

            assert_eq!(raw_of(&engine, &key)["distance"].as_f64(), Some(5_000.0));
            assert_eq!(stored_distance(&engine, &key), 5_000.0);
        }
    }
}

/// Scenario: phone recordings saved by a build that stored a recording's
/// track and no series, whose FIT files are still on the phone.
///
/// Expected behaviour: a ride that holds a track and no series gains the
/// series and clock its FIT holds, stamped as the phone's, on the track it
/// already has; a ride with any series, a file whose track has another number
/// of points and a file that cannot be read change nothing; every ride is
/// read once.
mod phone_series {
    use super::*;
    use crate::net::import::rebuild::phone_series::phone_series_all;
    use crate::persistence::Origin;
    use crate::persistence::ride_parts::{Part, origin_of};
    use rusqlite::OptionalExtension;

    const KEY: &str = "local-recording-a";
    const FILE: &str = "recordings/ride.fit";

    /// A library holding what the earlier save stored for a recording of
    /// `fit` under `KEY`: the body and the file's track as points, with
    /// `drop_points` points left off its end, and the recording that names
    /// the file at `FILE` under `root`.
    fn saved_before_the_series(
        root: &std::path::Path,
        fit: &[u8],
        drop_points: usize,
    ) -> PersistentEngine {
        std::fs::create_dir_all(root.join("recordings")).unwrap();
        std::fs::write(root.join(FILE), fit).unwrap();
        crate::net::upload_recording::set_files_root(root.to_str().unwrap());
        let mut engine = PersistentEngine::in_memory().unwrap();
        let recording = crate::fit::parse::parse_fit_recording(fit).unwrap();
        let kept = recording.track.len() - drop_points;
        let points: Vec<crate::GpsPoint> = recording.track[..kept]
            .iter()
            .map(|p| crate::GpsPoint::new(p.latitude, p.longitude))
            .collect();
        let body = prepare_file(KEY, fit).unwrap().body;
        engine
            .save_provisional_activity(KEY, points, &body)
            .unwrap();
        engine
            .insert_recording(&recording_for(KEY, FILE, "Commute"))
            .unwrap();
        engine
    }

    fn series_of(engine: &PersistentEngine, kind: &str) -> Option<Vec<Option<f64>>> {
        engine
            .load_activity_streams(KEY)
            .unwrap()
            .into_iter()
            .find(|s| s.kind == kind)
            .map(|s| s.data)
    }

    fn clock_points(engine: &PersistentEngine) -> Option<i64> {
        engine
            .db
            .query_row(
                "SELECT point_count FROM time_streams WHERE activity_id = ?1",
                [KEY],
                |r| r.get(0),
            )
            .optional()
            .unwrap()
    }

    /// The heart rate a ride stores when it is saved from `fit` with its
    /// series, as an import stores a file.
    fn decoded_heart_rate(fit: &[u8]) -> Vec<Option<f64>> {
        let prepared = prepare_file(KEY, fit).unwrap();
        let mut reference = PersistentEngine::in_memory().unwrap();
        reference
            .save_file_activity(
                KEY,
                &prepared.coords,
                &prepared.body,
                &crate::persistence::activities::FileSeries {
                    streams: &prepared.streams,
                    clock: &prepared.clock,
                    origin: Origin::PHONE,
                },
            )
            .unwrap();
        series_of(&reference, "heartrate").expect("the file holds heart rate")
    }

    #[test]
    fn a_recording_saved_with_no_series_gains_the_series_and_clock_its_fit_holds() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let fit = outdoor_ride().to_fit();
        let mut engine = saved_before_the_series(dir.path(), &fit, 0);
        let track = format!("{:?}", engine.get_gps_track(KEY));
        let points = engine.get_gps_track(KEY).unwrap().len();
        assert!(engine.stored_stream_kinds(KEY).unwrap().is_empty());
        assert_eq!(clock_points(&engine), None);

        let pass = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root("");

        assert_eq!(pass.added, vec![KEY.to_string()]);
        assert_eq!(
            series_of(&engine, "heartrate"),
            Some(decoded_heart_rate(&fit))
        );
        assert_eq!(clock_points(&engine), Some(points as i64));
        assert_eq!(
            origin_of(&engine.db, KEY, Part::Series).unwrap(),
            Some(Origin::PHONE)
        );
        assert_eq!(format!("{:?}", engine.get_gps_track(KEY)), track);
        let again = phone_series_all(&mut engine, 5);
        assert_eq!(again.last, None, "each ride is read once");
    }

    #[test]
    fn an_indoor_recording_saved_with_no_series_gains_it_by_sample_index() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let fit = indoor_ride().to_fit();
        let mut engine = saved_before_the_series(dir.path(), &fit, 0);
        assert!(engine.get_gps_track(KEY).is_none());
        assert!(engine.stored_stream_kinds(KEY).unwrap().is_empty());

        let pass = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root("");

        assert_eq!(pass.added, vec![KEY.to_string()]);
        assert_eq!(
            series_of(&engine, "heartrate"),
            Some(decoded_heart_rate(&fit))
        );
        assert_eq!(
            origin_of(&engine.db, KEY, Part::Series).unwrap(),
            Some(Origin::PHONE)
        );
        let again = phone_series_all(&mut engine, 5);
        assert_eq!(again.last, None, "each ride is read once");
    }

    #[test]
    fn the_kept_original_stands_in_for_a_file_gone_from_disk() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let fit = outdoor_ride().to_fit();
        let mut engine = saved_before_the_series(dir.path(), &fit, 0);
        std::fs::remove_file(dir.path().join(FILE)).unwrap();

        let pass = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root("");

        assert_eq!(pass.added, vec![KEY.to_string()]);
        assert_eq!(
            series_of(&engine, "heartrate"),
            Some(decoded_heart_rate(&fit))
        );
    }

    #[test]
    fn a_ride_holding_a_series_keeps_it() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let fit = outdoor_ride().to_fit();
        let mut engine = saved_before_the_series(dir.path(), &fit, 0);
        let points = engine.get_gps_track(KEY).unwrap().len();
        let watts = crate::net::types::StreamDto {
            kind: "watts".to_string(),
            data: vec![Some(200.0); points],
            data2: None,
            lists: None,
        };
        engine.restore_stored_series(KEY, &watts).unwrap();

        let pass = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root("");

        assert!(pass.added.is_empty());
        assert_eq!(pass.decoded, 0);
        assert_eq!(engine.stored_stream_kinds(KEY).unwrap(), vec!["watts"]);
        assert_eq!(clock_points(&engine), None);
    }

    #[test]
    fn a_track_another_source_gave_takes_no_series_from_the_phone() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let fit = outdoor_ride().to_fit();
        let mut engine = saved_before_the_series(dir.path(), &fit, 0);
        crate::persistence::ride_parts::stamp_now(
            &engine.db,
            KEY,
            Part::Track,
            Origin::Source(SourceKind::Garmin),
        )
        .unwrap();

        let pass = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root("");

        assert_eq!(pass.last, None);
        assert!(engine.stored_stream_kinds(KEY).unwrap().is_empty());
        assert_eq!(clock_points(&engine), None);
    }

    #[test]
    fn a_file_whose_track_has_another_length_writes_nothing_and_is_read_once() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let fit = outdoor_ride().to_fit();
        let mut engine = saved_before_the_series(dir.path(), &fit, 1);

        let first = phone_series_all(&mut engine, 5);
        let second = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root("");

        assert!(first.added.is_empty());
        assert_eq!(first.decoded, 1);
        assert!(engine.stored_stream_kinds(KEY).unwrap().is_empty());
        assert_eq!(clock_points(&engine), None);
        assert_eq!(second.last, None);
    }

    #[test]
    fn a_ride_with_no_file_to_read_is_looked_at_once_and_changes_nothing() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let fit = outdoor_ride().to_fit();
        let mut engine = saved_before_the_series(dir.path(), &fit, 0);
        std::fs::remove_file(dir.path().join(FILE)).unwrap();
        engine
            .db
            .execute("DELETE FROM ride_originals WHERE activity_id = ?1", [KEY])
            .unwrap();

        let first = phone_series_all(&mut engine, 5);
        let second = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root("");

        assert!(first.added.is_empty());
        assert_eq!(first.last.as_deref(), Some(KEY));
        assert!(engine.stored_stream_kinds(KEY).unwrap().is_empty());
        assert_eq!(second.last, None);
    }

    #[test]
    fn a_ride_whose_file_cannot_be_found_yet_is_owed_again() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let fit = outdoor_ride().to_fit();
        let mut engine = saved_before_the_series(dir.path(), &fit, 0);
        engine
            .db
            .execute("DELETE FROM ride_originals WHERE activity_id = ?1", [KEY])
            .unwrap();
        crate::net::upload_recording::set_files_root("");

        let first = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root(dir.path().to_str().unwrap());
        let second = phone_series_all(&mut engine, 5);
        crate::net::upload_recording::set_files_root("");

        assert!(first.added.is_empty());
        assert_eq!(second.added, vec![KEY.to_string()]);
    }
}

/// Scenario: a GPX stamped in UTC was stored before a zone was inferred for a
/// file that gives none, so its row sits at its UTC start; the athlete's phone
/// is ten hours ahead. A FIT whose file gives an offset of zero sits beside it.
///
/// Expected behaviour: the GPX row's wall clock moves ten hours on and is
/// marked inferred; the FIT row is untouched; a second pass decodes neither
/// original again; a ride a server body replaced is never written.
mod zone_repair {
    use super::*;
    use crate::net::import::rebuild::zone::zone_all;
    use crate::persistence::ride_zone::{INFERRED_KEY, set_phone_zone};

    const START: i64 = 1_780_866_000;

    fn gpx_bytes() -> Vec<u8> {
        let mut out = String::from(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" creator=\"test\" \
             xmlns=\"http://www.topografix.com/GPX/1/1\"><trk><type>running</type><trkseg>\n",
        );
        for i in 0..10 {
            let time = chrono::DateTime::from_timestamp(START + i, 0)
                .unwrap()
                .format("%Y-%m-%dT%H:%M:%SZ");
            out.push_str(&format!(
                "<trkpt lat=\"{:.6}\" lon=\"7.000000\"><ele>500</ele><time>{time}</time></trkpt>\n",
                46.0 + i as f64 * 0.0001
            ));
        }
        out.push_str("</trkseg></trk></gpx>\n");
        out.into_bytes()
    }

    /// Store `bytes` as a file, then put the row back as an earlier build wrote
    /// it: the wall clock at the UTC start, with no mark.
    fn stored_the_old_way(engine: &mut PersistentEngine, format: &str, bytes: &[u8]) -> String {
        let key = file_source_key(bytes);
        let prepared = prepare_kept(&key, format, bytes);
        settle(
            engine,
            &key,
            Kept::Table {
                source: SourceKind::Files,
            },
            bytes,
            prepared,
        )
        .expect("stored");
        let mut raw = raw_of(engine, &key);
        let utc = raw["start_date"]
            .as_str()
            .unwrap()
            .trim_end_matches('Z')
            .to_string();
        let start = chrono::NaiveDateTime::parse_from_str(&utc, "%Y-%m-%dT%H:%M:%S")
            .unwrap()
            .and_utc()
            .timestamp();
        raw["start_date_local"] = utc.into();
        raw.as_object_mut().unwrap().remove(INFERRED_KEY);
        engine
            .restore_stored_body(&key, start, &raw.to_string(), None)
            .unwrap();
        key
    }

    fn start_of(engine: &PersistentEngine, key: &str) -> (i64, String) {
        let date: i64 = engine
            .db
            .query_row(
                "SELECT date FROM activity_bodies WHERE activity_id = ?1",
                [key],
                |r| r.get(0),
            )
            .unwrap();
        let local = raw_of(engine, key)["start_date_local"]
            .as_str()
            .unwrap()
            .to_string();
        (date, local)
    }

    #[test]
    fn a_file_with_no_offset_takes_the_phones_clock_and_is_read_once() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let gpx = stored_the_old_way(&mut engine, "gpx", &gpx_bytes());
        let mut zoned = outdoor_ride();
        zoned.start_unix = START + 86_400;
        zoned.utc_offset_secs = 0;
        let fit = stored_the_old_way(&mut engine, "fit", &zoned.to_fit());
        let _zone = set_phone_zone(|_| 10 * 3_600);

        let first = zone_all(&mut engine, 1);

        assert_eq!(first.rezoned, vec![gpx.clone()], "{first:?}");
        assert_eq!(first.read, 1, "{first:?}");
        let (date, local) = start_of(&engine, &gpx);
        assert_eq!(date, START + 10 * 3_600);
        assert_eq!(local, "2026-06-08T07:00:00");
        assert_eq!(raw_of(&engine, &gpx)[INFERRED_KEY], true);
        let identity: i64 = engine
            .db
            .query_row(
                "SELECT start_local - start_utc FROM ride_identity WHERE activity_id = ?1",
                [&gpx],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(identity, 10 * 3_600);
        let (fit_date, _) = start_of(&engine, &fit);
        assert_eq!(fit_date, zoned.start_unix, "a file's own zero is a zone");
        assert!(raw_of(&engine, &fit).get(INFERRED_KEY).is_none());

        for key in [&gpx, &fit] {
            engine
                .db
                .execute(
                    "UPDATE ride_originals SET body = x'00' WHERE activity_id = ?1",
                    [key],
                )
                .unwrap();
        }
        let second = zone_all(&mut engine, 1);
        assert_eq!(second.last, None, "settled rows are not read again");
        assert_eq!(start_of(&engine, &gpx).0, START + 10 * 3_600);
    }

    #[test]
    fn a_body_the_server_served_is_not_a_file_body() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let gpx = stored_the_old_way(&mut engine, "gpx", &gpx_bytes());
        crate::persistence::ride_parts::stamp_now(
            &engine.db,
            &gpx,
            crate::persistence::ride_parts::Part::ServerFigures,
            crate::persistence::Origin::INTERVALS,
        )
        .unwrap();
        let _zone = set_phone_zone(|_| 10 * 3_600);

        let pass = zone_all(&mut engine, 5);

        assert_eq!(pass.last, None);
        assert_eq!(start_of(&engine, &gpx).0, START);
    }
}
