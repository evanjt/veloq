use super::*;
use crate::fit::synthetic::{indoor_ride, outdoor_ride};
use crate::persistence::origin::{ActivityOrigin, origin_of};
use crate::persistence::originals::original_of;
use serde_json::json;
use std::path::PathBuf;
use tempfile::TempDir;

const GARMIN_ID: i64 = 18_342_901_776;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

fn listed(id: i64) -> ListedActivity {
    serde_json::from_value(json!({
        "activityId": id,
        "activityName": "Lake loop",
        "startTimeLocal": "2026-03-14 09:00:00",
        "startTimeGMT": "2026-03-14 07:00:00",
        "activityType": {"typeKey": "cycling"},
        "duration": 99.0,
        "elapsedDuration": 99.0,
        "distance": 1.0
    }))
    .unwrap()
}

fn kept_at(dir: &TempDir, key: &str) -> PathBuf {
    dir.path().join("recordings").join(format!("{key}.fit"))
}

fn body_of_row(engine: &PersistentEngine, key: &str) -> serde_json::Value {
    serde_json::from_str(&engine.get_activity_body(key).expect("a stored body")).unwrap()
}

fn stream<'a>(streams: &'a [StreamDto], kind: &str) -> Option<&'a StreamDto> {
    streams.iter().find(|s| s.kind == kind)
}

/// Scenario: intervals.icu stops serving a Garmin ride, and the original the
/// athlete's own key downloads is all that is left of it.
///
/// Expected behaviour: a `src-garmin-` row with the ride's track, its heart
/// rate and power at the length of the track and its clock, its totals, and,
/// with the original kept for upload, the original on disk beside the
/// recordings.
#[test]
fn an_outdoor_original_becomes_a_complete_activity() {
    let (dir, mut engine) = engine();
    let fit = outdoor_ride().to_fit();
    let key = garmin_source_key(GARMIN_ID);

    let ingested = ingest_into(&mut engine, true, &listed(GARMIN_ID), &fit).expect("stored");

    assert_eq!(ingested, Ingested::Stored { tracked: true });
    assert_eq!(key, "src-garmin-18342901776");
    assert_eq!(origin_of(&key), ActivityOrigin::Source);
    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(fit));
    assert!(!kept_at(&dir, &key).exists(), "no file is written");

    let track = engine.get_gps_track(&key).expect("a stored track");
    assert_eq!(track.len(), 30);
    assert!((track[10].latitude - 46.501).abs() < 1e-5);
    assert!(track[10].elevation.is_some_and(|e| (e - 505.0).abs() < 0.5));
    assert!(
        engine
            .get_activities_missing_time_streams(std::slice::from_ref(&key))
            .is_empty(),
        "the clock is stored"
    );
    let streams = engine.load_activity_streams(&key).unwrap();
    let heart_rate = stream(&streams, "heartrate").expect("heart rate");
    let power = stream(&streams, "watts").expect("power");
    assert_eq!(heart_rate.data.len(), track.len());
    assert_eq!(power.data.len(), track.len());
    assert_eq!(heart_rate.data[3], Some(123.0));
    assert_eq!(power.data[29], Some(229.0));

    let body = body_of_row(&engine, &key);
    assert_eq!(body["id"], key);
    assert_eq!(body["name"], "Lake loop");
    assert_eq!(body["type"], "Ride");
    assert_eq!(body["start_date_local"], "2026-03-14T09:00:00");
    assert_eq!(body["moving_time"], 28);
    assert_eq!(body["elapsed_time"], 30);
    assert_eq!(body["distance"], 174.0);
    assert_eq!(body["total_elevation_gain"], 15.0);
    assert_eq!(body["average_heartrate"], 135.0);
    assert_eq!(body["icu_average_watts"], 214.0);
    let metrics = &engine.activity_metrics[&key];
    assert_eq!(metrics.moving_time, 28);
    assert_eq!(metrics.elapsed_time, 30);
    assert_eq!(metrics.avg_hr, Some(135));
    assert_eq!(metrics.avg_power, Some(214));
    assert_eq!(metrics.sport_type, "Ride");
    assert_eq!(metrics.date, 1_773_471_600 + 7_200);
}

/// Scenario: a Garmin ride's head unit has a temperature sensor, and the
/// original is the only copy of the ride.
///
/// Expected behaviour: the readings are stored as a `temp` series at the
/// length of the track, and the body's `average_temp` is the session's figure.
#[test]
fn a_garmin_original_keeps_its_temperature_as_a_series_and_an_average() {
    let (_dir, mut engine) = engine();
    let mut ride = outdoor_ride();
    for (i, sample) in ride.samples.iter_mut().enumerate() {
        sample.temperature = Some(18.0 + (i % 3) as f64);
    }
    ride.totals.avg_temperature = Some(19.0);
    let key = garmin_source_key(GARMIN_ID);

    ingest_into(&mut engine, true, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");

    let streams = engine.load_activity_streams(&key).unwrap();
    let temp = stream(&streams, "temp").expect("temperature");
    assert_eq!(temp.data.len(), 30);
    assert_eq!(temp.data[..3], [Some(18.0), Some(19.0), Some(20.0)]);
    let body = body_of_row(&engine, &key);
    assert_eq!(body["average_temp"], 19.0);
    assert!(
        body["stream_types"]
            .as_array()
            .unwrap()
            .iter()
            .any(|kind| kind == "temp")
    );
}

/// Scenario: a head unit writes readings for the first three seconds and no
/// session average.
///
/// Expected behaviour: the body's `average_temp` is the mean of the readings
/// the file holds.
#[test]
fn a_garmin_original_with_no_session_average_stores_the_mean_of_its_readings() {
    let (_dir, mut engine) = engine();
    let mut ride = outdoor_ride();
    for (sample, celsius) in ride.samples.iter_mut().zip([18.0, 19.0, 21.0]) {
        sample.temperature = Some(celsius);
    }
    let key = garmin_source_key(GARMIN_ID);

    ingest_into(&mut engine, true, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");

    let average = body_of_row(&engine, &key)["average_temp"].as_f64().unwrap();
    assert!((average - 58.0 / 3.0).abs() < 1e-9, "{average}");
}

/// Scenario: a head unit with no temperature sensor.
///
/// Expected behaviour: no `temp` series is stored, and the body carries no
/// `average_temp`.
#[test]
fn a_garmin_original_with_no_temperature_stores_neither_series_nor_average() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);

    ingest_into(
        &mut engine,
        true,
        &listed(GARMIN_ID),
        &outdoor_ride().to_fit(),
    )
    .expect("stored");

    let streams = engine.load_activity_streams(&key).unwrap();
    assert!(stream(&streams, "temp").is_none());
    let body = body_of_row(&engine, &key);
    assert!(body.get("average_temp").is_none());
    assert!(
        !body["stream_types"]
            .as_array()
            .unwrap()
            .iter()
            .any(|kind| kind == "temp")
    );
}

/// Scenario: a trainer ride has no fix.
///
/// Expected behaviour: the streams are stored in the file's own samples with
/// their `time`, and the activity has no track.
#[test]
fn an_indoor_original_keeps_its_streams_and_has_no_track() {
    let (_dir, mut engine) = engine();
    let fit = indoor_ride().to_fit();
    let key = garmin_source_key(GARMIN_ID);

    let ingested = ingest_into(&mut engine, true, &listed(GARMIN_ID), &fit).expect("stored");

    assert_eq!(ingested, Ingested::Stored { tracked: false });
    assert!(engine.get_gps_track(&key).is_none());
    let streams = engine.load_activity_streams(&key).unwrap();
    let time = stream(&streams, "time").expect("time");
    assert_eq!(time.data.len(), 30);
    for kind in [
        "heartrate",
        "watts",
        "cadence",
        "distance",
        "velocity_smooth",
    ] {
        assert_eq!(stream(&streams, kind).expect(kind).data.len(), 30, "{kind}");
    }
    assert!(stream(&streams, "latlng").is_none());
    assert!(stream(&streams, "altitude").is_none());
    assert!(engine.has_stored_activity(&key));
    assert_eq!(engine.activity_metrics[&key].avg_power, Some(214));
}

/// Scenario: a download is cut short or corrupted in transit.
///
/// Expected behaviour: nothing of the ride is stored, no file is kept, the
/// failure is recorded against the Garmin key, and the same id stored from a
/// good download clears it. A pull that finds the key absent asks again.
#[test]
fn a_corrupt_original_stores_nothing_and_is_recorded_as_failed() {
    let (_dir, mut engine) = engine();
    let good = outdoor_ride().to_fit();
    let key = garmin_source_key(GARMIN_ID);
    let mut corrupt = good.clone();
    let last = corrupt.len() - 1;
    corrupt[last] ^= 0xFF;

    for bad in [corrupt, good[..good.len() / 2].to_vec(), Vec::new()] {
        let error = ingest_into(&mut engine, true, &listed(GARMIN_ID), &bad).unwrap_err();
        assert!(matches!(error, IngestError::Fit(_)), "{error}");
        assert!(!engine.has_stored_activity(&key));
        assert!(engine.get_activity_body(&key).is_none());
        assert!(engine.get_gps_track(&key).is_none());
        assert!(engine.load_activity_streams(&key).unwrap().is_empty());
        assert_eq!(original_of(&engine.db, &key).unwrap(), None);
        let failure = crate::persistence::activity_sync_failures::of(&engine.db, &key)
            .unwrap()
            .expect("the failure is recorded under the Garmin key");
        assert!(
            failure.message.contains("did not decode"),
            "{}",
            failure.message
        );
    }

    ingest_into(&mut engine, true, &listed(GARMIN_ID), &good).expect("the retry stores it");
    assert!(engine.has_stored_activity(&key));
    assert!(
        crate::persistence::activity_sync_failures::of(&engine.db, &key)
            .unwrap()
            .is_none(),
        "a clean store clears the failure"
    );
}

/// Scenario: a pull meets an activity it has already stored.
///
/// Expected behaviour: nothing is written a second time, the kept original is not
/// replaced, and the answer says so.
#[test]
fn storing_an_original_twice_changes_nothing() {
    let (_dir, mut engine) = engine();
    let fit = outdoor_ride().to_fit();
    let key = garmin_source_key(GARMIN_ID);
    ingest_into(&mut engine, true, &listed(GARMIN_ID), &fit).expect("stored");
    let stored = engine.get_activity_body(&key);

    let mut other = outdoor_ride();
    other.totals.timer_secs = Some(5.0);
    let again = ingest_into(&mut engine, true, &listed(GARMIN_ID), &other.to_fit()).unwrap();

    assert_eq!(again, Ingested::AlreadyStored);
    assert_eq!(engine.get_activity_body(&key), stored);
    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(fit));
}

/// Scenario: the row cannot be stored after the original was written.
///
/// Expected behaviour: the original is taken back out, so a failed ingest
/// keeps neither half.
#[test]
fn a_row_that_fails_to_store_takes_its_original_back_out() {
    let (_dir, mut engine) = engine();
    let fit = outdoor_ride().to_fit();
    let key = garmin_source_key(GARMIN_ID);
    let mut prepared = prepare(&listed(GARMIN_ID), &fit).unwrap();
    prepared.body.activity_id = "another-key".to_string();

    let outcome = store(
        &mut engine,
        &prepared,
        &fit,
        Kept::Table {
            source: crate::persistence::SourceKind::Garmin,
        },
    );

    assert!(
        matches!(outcome, Err(IngestError::Storage(_))),
        "{outcome:?}"
    );
    assert_eq!(original_of(&engine.db, &prepared.key).unwrap(), None);
    assert!(!engine.has_stored_activity(&key));
}

/// Scenario: a multisport original holds a swim session and a run session.
///
/// Expected behaviour: one row typed Other, with the distance of both legs.
#[test]
fn a_multisport_original_is_typed_other_with_every_leg_totalled() {
    let mut file = outdoor_ride();
    file.sport = 5;
    file.totals.distance = Some(1500.0);
    file.legs = vec![crate::fit::synthetic::Leg {
        sport: 1,
        sub_sport: 0,
        totals: crate::fit::synthetic::SessionTotals {
            distance: Some(10_000.0),
            ..Default::default()
        },
    }];
    let prepared = prepare(&listed(GARMIN_ID), &file.to_fit()).unwrap();

    let body: serde_json::Value = serde_json::from_str(&prepared.body.raw).unwrap();
    assert_eq!(body["distance"], 11_500.0);
    assert_eq!(body["type"], "Other");
}

/// Scenario: a Garmin-only ride whose file closes three laps, and one that
/// closes none.
///
/// Expected behaviour: the first stores an interval body of three laps marked
/// as the app's own, the second stores none.
#[test]
fn a_ride_with_laps_stores_them_as_its_interval_body() {
    let (dir, mut engine) = engine();
    let mut ride = outdoor_ride();
    ride.laps = [0, 10, 20]
        .iter()
        .map(|&start| crate::fit::synthetic::Lap {
            start,
            elapsed_secs: 10.0,
            ..Default::default()
        })
        .collect();
    ingest_into(&mut engine, false, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");
    ingest_into(
        &mut engine,
        false,
        &listed(GARMIN_ID + 1),
        &outdoor_ride().to_fit(),
    )
    .expect("stored");

    let reader = rusqlite::Connection::open(dir.path().join("routes.db")).unwrap();
    let laps =
        crate::persistence::intervals::activity_intervals(&reader, &garmin_source_key(GARMIN_ID))
            .unwrap()
            .expect("a body for the ride with laps");
    assert_eq!(laps.intervals.len(), 3);
    let no_laps = garmin_source_key(GARMIN_ID + 1);
    assert_eq!(
        crate::persistence::bodies::pooled::interval_body(&reader, &no_laps).unwrap(),
        None,
        "a ride that closes no lap stores no body"
    );
    let read = crate::persistence::intervals::activity_intervals(&reader, &no_laps)
        .unwrap()
        .expect("a ride no upstream names reads as having no laps");
    assert!(read.intervals.is_empty());
}

fn device_ride(serial: u32) -> crate::fit::synthetic::Activity {
    let mut ride = outdoor_ride();
    ride.device = Some((1, 3_990));
    ride.serial = Some(serial);
    ride.time_created = Some(1_773_470_000 + i64::from(serial));
    ride
}

/// Scenario: a ride was imported from a file, and Garmin then serves its
/// original, written by the device with another serial number and the same
/// session start.
///
/// Expected behaviour: no `src-garmin-` row is stored, the call reports the
/// file's row, and the file's row keeps its decoded rows and takes the Garmin
/// original as its own when that one holds a message the file's lacks.
#[test]
fn a_garmin_original_of_an_imported_ride_links_to_the_file_row() {
    let (_dir, mut engine) = engine();
    let imported = outdoor_ride().to_fit();
    let file_key = crate::persistence::origin::file_source_key(&imported);
    settle(
        &mut engine,
        &file_key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        &imported,
        prepare_file(&file_key, &imported),
    )
    .expect("imported");
    let mut from_garmin = device_ride(5);
    from_garmin.laps = vec![crate::fit::synthetic::Lap {
        start: 0,
        elapsed_secs: 30.0,
        ..Default::default()
    }];
    let from_garmin = from_garmin.to_fit();

    let ingested =
        ingest_into(&mut engine, false, &listed(GARMIN_ID), &from_garmin).expect("linked");

    assert_eq!(
        ingested,
        Ingested::Linked {
            to: file_key.clone()
        }
    );
    assert!(
        engine
            .get_activity_body(&garmin_source_key(GARMIN_ID))
            .is_none(),
        "no second row"
    );
    assert!(engine.get_activity_body(&file_key).is_some());
    assert_eq!(
        original_of(&engine.db, &file_key).unwrap(),
        Some(from_garmin),
        "the fuller file is the row's original"
    );
}

/// Scenario: Garmin's original of a ride linked into an imported file's row.
///
/// Expected behaviour: the library holds that Garmin id as complete, so a
/// later pass over the same days does not download it again.
#[test]
fn a_garmin_ride_linked_into_a_file_row_is_held() {
    let (_dir, mut engine) = engine();
    let imported = outdoor_ride().to_fit();
    let file_key = crate::persistence::origin::file_source_key(&imported);
    settle(
        &mut engine,
        &file_key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        &imported,
        prepare_file(&file_key, &imported),
    )
    .expect("imported");

    let ingested = ingest_into(
        &mut engine,
        false,
        &listed(GARMIN_ID),
        &device_ride(5).to_fit(),
    )
    .expect("linked");

    assert_eq!(ingested, Ingested::Linked { to: file_key });
    let held = crate::net::garmin::pull::held_garmin_ids(&engine.db).unwrap();
    assert!(held.contains(&GARMIN_ID));
}

/// Scenario: intervals.icu has already synced the ride, and Garmin serves its
/// original with the same start.
///
/// Expected behaviour: the original is stored as a `src-garmin-` row as it was,
/// since a row of intervals.icu's is joined to it by Garmin's id and by nothing
/// else.
#[test]
fn a_garmin_original_of_a_synced_ride_is_still_stored() {
    let (_dir, mut engine) = engine();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('i9', ?1, '{\"type\":\"Ride\"}')",
            [outdoor_ride().start_unix + 7_200],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i9", "i9");

    let ingested = ingest_into(
        &mut engine,
        false,
        &listed(GARMIN_ID),
        &device_ride(5).to_fit(),
    )
    .expect("stored");

    assert_eq!(ingested, Ingested::Stored { tracked: true });
}
