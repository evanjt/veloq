use super::*;
use crate::fit::synthetic::{indoor_ride, outdoor_ride};
use crate::persistence::origin::{ActivityOrigin, origin_of};
use crate::persistence::originals::{original_of, originals_bytes};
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

/// Scenario: a head unit writes a session peak power of 912 W, and intervals.icu
/// has served no pMax for the ride.
///
/// Expected behaviour: the body keeps the device's peak under
/// `device_max_power` and writes no `icu_pm_p_max`, and the feed card shows the
/// device's peak.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_original_keeps_its_session_peak_power_as_the_device_peak() {
    let (_dir, mut engine) = engine();
    let mut ride = outdoor_ride();
    ride.totals.max_power = Some(912);
    let key = garmin_source_key(GARMIN_ID);

    ingest_into(&mut engine, true, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");

    let body = body_of_row(&engine, &key);
    assert_eq!(body["device_max_power"], 912.0);
    assert!(body.get("icu_pm_p_max").is_none());
    let query = crate::FfiActivityBodiesQuery {
        filters: Default::default(),
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: Vec::new(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
    };
    let cards = engine.feed_cards(&query).expect("feed").cards;
    let card = cards.iter().find(|c| c.id == key).expect("the ride's card");
    assert_eq!(card.max_power, Some(912.0));
}

/// Scenario: intervals.icu's Garmin import is left on, the default, so Garmin
/// holds the original and nothing is uploaded from the phone.
///
/// Expected behaviour: the row, its track and its streams are stored, and no
/// original is written.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_original_is_not_kept_on_the_phone_by_default() {
    let (dir, mut engine) = engine();
    let fit = outdoor_ride().to_fit();
    let key = garmin_source_key(GARMIN_ID);

    ingest_into(&mut engine, false, &listed(GARMIN_ID), &fit).expect("stored");

    assert!(!kept_at(&dir, &key).exists(), "no file is kept");
    assert_eq!(original_of(&engine.db, &key).unwrap(), None);
    assert_eq!(originals_bytes(&engine.db).unwrap(), 0);
    assert!(engine.has_stored_activity(&key));
    assert_eq!(
        engine.get_gps_track(&key).expect("a stored track").len(),
        30
    );
    assert!(!engine.load_activity_streams(&key).unwrap().is_empty());
    assert!(engine.get_activity_body(&key).is_some());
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

/// Scenario: the next census or queue pass runs with a Garmin original stored.
///
/// Expected behaviour: the row is not a census candidate, so a sync does not
/// reconcile it away for being absent from intervals.icu, and no queue that
/// asks intervals.icu for bodies, streams or elevation names it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_original_is_named_by_no_upstream_queue() {
    let (_dir, mut engine) = engine();
    for (id, fit) in [
        (GARMIN_ID, outdoor_ride().to_fit()),
        (GARMIN_ID + 1, indoor_ride().to_fit()),
    ] {
        ingest_into(&mut engine, true, &listed(id), &fit).expect("stored");
    }

    let keys = [
        garmin_source_key(GARMIN_ID),
        garmin_source_key(GARMIN_ID + 1),
    ];
    let candidates = engine.census_candidates("2030-01-01");
    let missing_streams = engine.activities_missing_streams(10).unwrap();
    let missing_intervals = engine.activities_missing_interval_bodies().unwrap();
    for key in &keys {
        assert!(!candidates.iter().any(|(id, _)| id == key), "census {key}");
        assert!(
            !missing_streams.iter().any(|gap| &gap.activity_id == key),
            "streams {key}"
        );
        assert!(!missing_intervals.contains(key), "intervals {key}");
    }
    assert_eq!(
        crate::net::elevation_backfill::pooled_elevation_backfill_remaining(&engine.db).unwrap(),
        0
    );
    let reconciled = engine.reconcile_against_census(&["i1".to_string()], "2030-01-01");
    assert!(reconciled.is_empty(), "{reconciled:?}");
    assert!(keys.iter().all(|key| engine.has_stored_activity(key)));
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_row_body_names_the_device_the_file_was_recorded_with() {
    let mut activity = parse_fit_activity(&outdoor_ride().to_fit()).unwrap();
    activity.device = Some("Forerunner 255".into());
    let named: serde_json::Value =
        serde_json::from_str(&body_of("src-file-a", "Ride", &activity, None, &[]).raw).unwrap();
    assert_eq!(named["device_name"], "Forerunner 255");

    activity.device = None;
    let bare: serde_json::Value =
        serde_json::from_str(&body_of("src-file-a", "Ride", &activity, None, &[]).raw).unwrap();
    assert!(bare.get("device_name").is_none());
}

/// Scenario: a file whose list entry carries a figure the file lacks.
///
/// Expected behaviour: the list entry fills what the file does not say, the
/// file wins where it does, and a figure neither has is left out of the body
/// rather than written as zero.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_list_entry_fills_only_what_the_file_does_not_say() {
    let mut ride = outdoor_ride();
    ride.totals.timer_secs = None;
    ride.totals.ascent = None;
    ride.totals.calories = None;
    let prepared = prepare(&listed(GARMIN_ID), &ride.to_fit()).unwrap();

    let body: serde_json::Value = serde_json::from_str(&prepared.body.raw).unwrap();
    assert_eq!(body["moving_time"], 99);
    assert_eq!(body["elapsed_time"], 30);
    assert!(body.get("total_elevation_gain").is_none());
    assert!(body.get("calories").is_none());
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

fn every_file_under(dir: &std::path::Path, into: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            every_file_under(&path, into);
        } else {
            into.push(path);
        }
    }
}

fn holds(haystack: &[u8], needle: &str) -> bool {
    haystack
        .windows(needle.len())
        .any(|w| w == needle.as_bytes())
}

/// Scenario: the athlete connects a key, three activities are listed and one
/// original is stored in a library on disk.
///
/// Expected behaviour: neither the key nor the token it was exchanged for is in
/// the database, its `-wal` and `-shm`, or any file beside them, and neither is
/// in the text of a failure.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn neither_the_key_nor_the_token_reaches_a_file_or_a_failure_text() {
    use crate::net::garmin::GarminClient;
    use crate::net::governor::{Governor, NoopPolicy};
    use base64::Engine as _;
    use httpmock::prelude::*;
    use std::sync::Arc;

    const KEY: &str = "invented-key-7f3a91c2";
    let b64 = |v: serde_json::Value| {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string())
    };
    let exp = (chrono::Utc::now() + chrono::Duration::hours(24)).timestamp();
    let token = format!(
        "{}.{}.invented-sig-5d1e",
        b64(json!({"alg": "RS256"})),
        b64(json!({"exp": exp}))
    );

    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(POST)
            .header("authorization", format!("ApiKey {KEY}"));
        then.status(200).body(&token);
    });
    server.mock(|when, then| {
        when.method(GET).path_includes("/activitylist-service/");
        then.status(200).json_body(json!([
            {"activityId": GARMIN_ID, "startTimeLocal": "2026-03-14 09:00:00",
             "startTimeGMT": "2026-03-14 07:00:00", "activityType": {"typeKey": "cycling"},
             "duration": 99.0, "elapsedDuration": 99.0, "distance": 1.0},
            {"activityId": GARMIN_ID + 1}, {"activityId": GARMIN_ID + 2}
        ]));
    });
    let fit = outdoor_ride().to_fit();
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    std::io::Write::write_all(
        &mut {
            writer
                .start_file("a.fit", zip::write::SimpleFileOptions::default())
                .unwrap();
            &mut writer
        },
        &fit,
    )
    .unwrap();
    let archive = writer.finish().unwrap().into_inner();
    server.mock(|when, then| {
        when.method(GET).path_includes("/download-service/");
        then.status(200).body(archive);
    });

    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
    let client = GarminClient::with_governor(server.base_url(), KEY, gov);
    let dispatch = crate::net::governor::Dispatch::from(crate::net::governor::Lane::Garmin);
    let listed =
        crate::runtime::block_on(client.list_activities("2026-03-01", "2026-03-31", dispatch))
            .unwrap();
    assert_eq!(listed.len(), 3);
    let original = crate::runtime::block_on(client.download_original(GARMIN_ID, dispatch))
        .unwrap()
        .expect("the fixture archive holds a FIT");

    let (dir, mut engine) = engine();
    ingest_into(&mut engine, true, &listed[0], &original).expect("stored");

    let mut files = Vec::new();
    every_file_under(dir.path(), &mut files);
    assert!(files.iter().any(|f| f.ends_with("routes.db")));
    for file in files {
        let bytes = std::fs::read(&file).unwrap();
        assert!(!holds(&bytes, KEY), "key in {file:?}");
        assert!(!holds(&bytes, &token), "token in {file:?}");
    }

    let refused = GarminClient::with_governor(
        server.base_url(),
        "other-invented-key",
        Arc::new(Governor::new(1000, Box::new(NoopPolicy))),
    );
    let err = crate::runtime::block_on(refused.check_key(dispatch)).unwrap_err();
    let text = format!("{err} {err:?}");
    assert!(
        !text.contains("other-invented-key") && !text.contains(&token),
        "{text}"
    );
}

/// Scenario: a file that states no offset from UTC, with a list entry whose
/// two start times are two hours apart.
///
/// Expected behaviour: the body is dated on the wall clock the list entry
/// implies, and a list entry missing either time gives no offset.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_list_entry_dates_a_file_that_states_no_offset() {
    let mut ride = outdoor_ride();
    ride.utc_offset_secs = 0;
    let entry = listed(GARMIN_ID);
    let fit = ride.to_fit();
    let activity = parse_fit_activity(&fit).unwrap();

    let prepared = prepare(&entry, &fit).unwrap();

    let body: serde_json::Value = serde_json::from_str(&prepared.body.raw).unwrap();
    let local = chrono::DateTime::from_timestamp(
        activity.start_unix + activity.utc_offset_secs.unwrap_or(7_200),
        0,
    )
    .unwrap()
    .naive_utc()
    .format("%Y-%m-%dT%H:%M:%S")
    .to_string();
    assert_eq!(body["start_date_local"], local);

    assert_eq!(listed_offset(&entry), Some(7_200));
    let mut no_gmt = entry.clone();
    no_gmt.start_time_gmt = None;
    assert_eq!(listed_offset(&no_gmt), None);
    let mut garbled = entry;
    garbled.start_time_local = Some("yesterday".to_string());
    assert_eq!(listed_offset(&garbled), None);
}

/// Expected behaviour: every refusal reads as a sentence that names its cause.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_refusal_to_store_an_original_says_why() {
    let reasons = [
        IngestError::Storage("locked".to_string()).to_string(),
        IngestError::EngineClosed.to_string(),
    ];
    assert!(reasons[0].contains("locked"));
    assert_eq!(reasons[1], "the engine closed");
}

/// Scenario: a Garmin-only library ingests a ride whose file carries the
/// athlete's thresholds, then the same ride again with a lower FTP.
///
/// Expected behaviour: the library answers the file's figures for the ride's
/// sport and date, a file with none changes nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_ingested_originals_thresholds_are_answered_for_its_sport_and_date() {
    let (_dir, mut engine) = engine();
    let mut ride = outdoor_ride();
    ride.thresholds = Some(crate::fit::synthetic::Thresholds {
        ftp: Some(251),
        threshold_hr: Some(177),
        ..Default::default()
    });
    ingest_into(&mut engine, false, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");

    let after = ride.start_unix + 3_600;
    let found =
        crate::persistence::fitness::sport_settings::thresholds_for(&engine.db, "Ride", after);
    assert_eq!(found.ftp.map(|t| t.value), Some(251.0));
    assert_eq!(found.threshold_hr.map(|t| t.value), Some(177.0));

    let plain = outdoor_ride();
    ingest_into(&mut engine, false, &listed(GARMIN_ID + 1), &plain.to_fit()).expect("stored");
    let still =
        crate::persistence::fitness::sport_settings::thresholds_for(&engine.db, "Ride", after);
    assert_eq!(still.ftp.map(|t| t.value), Some(251.0));
}

/// Scenario: a ride recorded at UTC-8 carries its FTP record. Activity dates are
/// stored as the wall clock stamped as UTC, and the record was dated by the true
/// instant, eight hours after the ride's own date, so the ride's own figure was
/// excluded from its own date.
///
/// Expected behaviour: the record is dated by the ride's wall-clock start.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_files_thresholds_are_dated_by_the_wall_clock_start_west_of_greenwich() {
    let mut ride = outdoor_ride();
    ride.utc_offset_secs = -8 * 3_600;
    let prepared = prepare(&listed(GARMIN_ID), &ride.to_fit()).unwrap();

    assert_eq!(prepared.start_wall, ride.start_unix - 8 * 3_600);
    assert_eq!(prepared.start_wall, prepared.body.date as i64);
}

/// Scenario: a Garmin-only library ingests a ride with a track and a power
/// stream, whose clock lives in the track's own time stream.
///
/// Expected behaviour: the library's all-time power curve is written from the
/// ride's power, marked as worked out on the phone, and names the ride at the
/// durations it reached and none beyond its length.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_ingested_ride_with_power_draws_the_librarys_power_curve() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);

    ingest_into(
        &mut engine,
        false,
        &listed(GARMIN_ID),
        &outdoor_ride().to_fit(),
    )
    .expect("stored");

    let stored = engine
        .get_stored_curve(
            crate::persistence::bodies::CurveKind::Power,
            "Ride",
            crate::net::offline_prefetch::ALL_TIME_CURVE_DAYS,
            false,
        )
        .unwrap()
        .expect("the all-time curve is written");
    let curve = crate::persistence::curves::parse_power_curve(&stored.raw, "Ride", 0).unwrap();
    assert_eq!(curve.source, "veloq");
    let five = curve.secs.iter().position(|s| *s == 5.0).unwrap();
    assert!(curve.watts[five] > 0.0);
    assert_eq!(curve.activity_ids.as_ref().unwrap()[five], key);
    assert!(
        curve.secs.iter().all(|s| *s <= 30.0),
        "the ride is 30 s long: {:?}",
        curve.secs
    );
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
