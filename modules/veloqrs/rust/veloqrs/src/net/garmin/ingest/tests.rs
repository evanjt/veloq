use super::file_figures::{FILE_FIGURES_KEY, carry_file_figures};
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

    let ingested = ingest_into(&mut engine, &listed(GARMIN_ID), &fit).expect("stored");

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

    ingest_into(&mut engine, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");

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

    ingest_into(&mut engine, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");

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

    ingest_into(&mut engine, &listed(GARMIN_ID), &outdoor_ride().to_fit()).expect("stored");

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

    let ingested = ingest_into(&mut engine, &listed(GARMIN_ID), &fit).expect("stored");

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
        let error = ingest_into(&mut engine, &listed(GARMIN_ID), &bad).unwrap_err();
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

    ingest_into(&mut engine, &listed(GARMIN_ID), &good).expect("the retry stores it");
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
    ingest_into(&mut engine, &listed(GARMIN_ID), &fit).expect("stored");
    let stored = engine.get_activity_body(&key);

    let mut other = outdoor_ride();
    other.totals.timer_secs = Some(5.0);
    let again = ingest_into(&mut engine, &listed(GARMIN_ID), &other.to_fit()).unwrap();

    assert_eq!(again, Ingested::AlreadyStored);
    assert_eq!(engine.get_activity_body(&key), stored);
    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(fit));
}

/// Scenario: a Garmin ride arrives with no upload switched on.
///
/// Expected behaviour: the file the watch wrote is kept under the Garmin source
/// byte for byte, and the FIT export hands that file out rather than a rebuilt
/// one.
#[test]
fn a_new_garmin_ride_keeps_the_watch_file_and_exports_it() {
    let (_dir, mut engine) = engine();
    let fit = outdoor_ride().to_fit();
    let key = garmin_source_key(GARMIN_ID);
    engine
        .set_setting(
            crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M,
            "0",
        )
        .unwrap();

    ingest_into(&mut engine, &listed(GARMIN_ID), &fit).expect("stored");

    assert_eq!(original_of(&engine.db, &key).unwrap(), Some(fit));
    let sources = crate::persistence::export::activity_export_sources(&engine.db, &key);
    assert_eq!(
        sources.fit_source,
        Some(crate::persistence::export::FitSource::Kept)
    );
    assert_eq!(
        sources.fit_kept_from,
        Some(crate::persistence::SourceKind::Garmin)
    );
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

mod triathlon {
    use super::*;
    use crate::fit::synthetic::{Leg, SessionTotals};
    use crate::persistence::SourceKind;
    use crate::persistence::origin::{file_digest, file_source_key_of_digest};
    use crate::persistence::ride_door::{self, Placed};

    const SWIM: u8 = 5;
    const BIKE: u8 = 2;
    const RUN: u8 = 1;

    /// The Garmin id of the race's parent, apart from every leg's.
    const PARENT_ID: i64 = GARMIN_ID + 100;

    /// The seconds between one leg's end and the next one's start.
    const TRANSITION_SECS: i64 = 100;

    /// A leg as its own recording: the sport, when it started after the race
    /// did, how long it lasted and how far it went.
    #[derive(Clone, Copy)]
    struct Part {
        sport: u8,
        word: &'static str,
        after: i64,
        secs: f64,
        metres: f64,
    }

    /// The legs of a race of `count` legs, each starting a transition after
    /// the one before ends: a swim, a ride and a run, then a ride and a run
    /// again.
    fn parts(count: usize) -> Vec<Part> {
        const KINDS: [(u8, &str, f64, f64); 5] = [
            (SWIM, "Swim", 1_800.0, 1_500.0),
            (BIKE, "Ride", 3_500.0, 40_000.0),
            (RUN, "Run", 1_700.0, 10_000.0),
            (BIKE, "Ride", 1_200.0, 12_000.0),
            (RUN, "Run", 900.0, 3_000.0),
        ];
        let mut after = 0;
        KINDS[..count]
            .iter()
            .map(|&(sport, word, secs, metres)| {
                let part = Part {
                    sport,
                    word,
                    after,
                    secs,
                    metres,
                };
                after += secs as i64 + TRANSITION_SECS;
                part
            })
            .collect()
    }

    fn total_metres(parts: &[Part]) -> f64 {
        parts.iter().map(|p| p.metres).sum()
    }

    fn leg_file(part: &Part) -> Vec<u8> {
        let mut ride = outdoor_ride();
        ride.start_unix += part.after;
        ride.sport = part.sport;
        ride.totals.distance = Some(part.metres);
        ride.totals.elapsed_secs = Some(part.secs);
        ride.totals.timer_secs = Some(part.secs);
        ride.to_fit()
    }

    /// The watch's one file for the whole race: a session per leg.
    fn race_file(parts: &[Part]) -> Vec<u8> {
        let mut ride = outdoor_ride();
        ride.sport = parts[0].sport;
        ride.totals.distance = Some(parts[0].metres);
        ride.totals.elapsed_secs = Some(parts[0].secs);
        ride.totals.timer_secs = Some(parts[0].secs);
        ride.legs = parts[1..]
            .iter()
            .map(|part| Leg {
                sport: part.sport,
                sub_sport: 0,
                totals: SessionTotals {
                    distance: Some(part.metres),
                    elapsed_secs: Some(part.secs),
                    timer_secs: Some(part.secs),
                    ..Default::default()
                },
            })
            .collect();
        ride.to_fit()
    }

    /// Where a leg comes from.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum LegsFrom {
        Garmin,
        Intervals,
    }

    /// Where the race comes from.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum RaceFrom {
        /// A file the athlete imports.
        File,
        /// The parent Garmin lists for the race.
        GarminParent,
    }

    /// The key a leg is stored under: the Garmin key or the intervals.icu id
    /// it arrived by.
    fn leg_key(from: LegsFrom, index: usize) -> String {
        match from {
            LegsFrom::Garmin => garmin_source_key(GARMIN_ID + index as i64),
            LegsFrom::Intervals => format!("i{index}"),
        }
    }

    /// The leg `index` of `parts` arrives: Garmin's through the ingest, an
    /// intervals.icu page's through the sync's store.
    fn arrive_leg(engine: &mut PersistentEngine, from: LegsFrom, parts: &[Part], index: usize) {
        let part = &parts[index];
        match from {
            LegsFrom::Garmin => {
                let id = GARMIN_ID + index as i64;
                let stored = ingest_into(engine, &listed(id), &leg_file(part)).expect("stored");
                assert_eq!(stored, Ingested::Stored { tracked: true }, "{}", part.word);
            }
            LegsFrom::Intervals => {
                let key = leg_key(from, index);
                let start = outdoor_ride().start_unix + part.after;
                let stamp = chrono::DateTime::from_timestamp(start, 0)
                    .unwrap()
                    .format("%Y-%m-%dT%H:%M:%SZ")
                    .to_string();
                let raw = json!({
                    "id": key,
                    "type": part.word,
                    "start_date": stamp,
                    "elapsed_time": part.secs,
                    "distance": part.metres
                })
                .to_string();
                let metrics = crate::ActivityMetrics {
                    activity_id: key.clone(),
                    date: start + 7_200,
                    sport_type: part.word.to_string(),
                    ..Default::default()
                };
                engine
                    .store_synced_activity_bodies(
                        "i1",
                        &[(key.clone(), start + 7_200, raw)],
                        std::slice::from_ref(&key),
                        vec![metrics],
                    )
                    .expect("synced");
            }
        }
    }

    /// The race arrives, placed and stored as its source's path places and
    /// stores it. Answers the key it would be stored under.
    fn arrive_race(engine: &mut PersistentEngine, from: RaceFrom, parts: &[Part]) -> String {
        let fit = race_file(parts);
        match from {
            RaceFrom::File => {
                let digest = file_digest(&fit);
                let key = file_source_key_of_digest(&digest);
                let prepared = prepare_file(&key, &fit);
                match place_file(engine, &prepared, SourceKind::Files, &digest, &[]) {
                    Placed::New { .. } => {
                        settle(
                            engine,
                            &key,
                            Kept::Table {
                                source: SourceKind::Files,
                            },
                            &fit,
                            prepared,
                        )
                        .expect("imported");
                        finish_batch(engine, std::slice::from_ref(&key));
                    }
                    Placed::Held(row)
                    | Placed::Declared(row)
                    | Placed::Same(row)
                    | Placed::Within(row) => {
                        link_to_row(
                            engine,
                            &row,
                            SourceKind::Files,
                            &fit,
                            &prepared,
                            (SourceKind::Files, digest.as_str()),
                        )
                        .expect("linked");
                    }
                }
                key
            }
            RaceFrom::GarminParent => {
                ingest_into(engine, &listed(PARENT_ID), &fit).expect("ingested");
                garmin_source_key(PARENT_ID)
            }
        }
    }

    /// The kind and reference the race's source holds it by.
    fn race_ref(from: RaceFrom, parts: &[Part]) -> (SourceKind, String) {
        match from {
            RaceFrom::File => (SourceKind::Files, file_digest(&race_file(parts))),
            RaceFrom::GarminParent => (SourceKind::Garmin, PARENT_ID.to_string()),
        }
    }

    /// Every stored row and the distance they sum to: the rows that count.
    fn counted(engine: &PersistentEngine) -> (Vec<String>, f64) {
        let rows: Vec<(String, f64)> = engine
            .db
            .prepare(
                "SELECT activity_id, COALESCE(json_extract(raw, '$.distance'), 0)
                 FROM activity_bodies ORDER BY activity_id",
            )
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let metres = rows.iter().map(|(_, m)| m).sum();
        (rows.into_iter().map(|(key, _)| key).collect(), metres)
    }

    fn sorted(mut keys: Vec<String>) -> Vec<String> {
        keys.sort();
        keys
    }

    /// Scenario: a triathlon's three legs and the race as one recording, in
    /// either order: the legs from Garmin or from an intervals.icu page, the
    /// race as an imported file or as the parent Garmin lists. The athlete
    /// named the race while it stood alone.
    ///
    /// Expected behaviour: the legs are the activities. Three rows count,
    /// summing to the race's 51,500 m, each leg keeping its type, distance and
    /// source. The race is no row: it is held on its first leg, which it gives
    /// nothing, its file kept beside that leg's and never as its original, and
    /// the name the athlete gave it moves to that leg. The race arriving a
    /// second time is held there and changes nothing.
    #[test]
    fn a_race_held_with_its_legs_counts_once_in_every_order() {
        let parts = parts(3);
        for legs_from in [LegsFrom::Garmin, LegsFrom::Intervals] {
            for race_from in [RaceFrom::File, RaceFrom::GarminParent] {
                for legs_first in [true, false] {
                    let case =
                        format!("{legs_from:?} legs, race {race_from:?}, legs first: {legs_first}");
                    let (_dir, mut engine) = engine();
                    let legs: Vec<String> =
                        (0..parts.len()).map(|i| leg_key(legs_from, i)).collect();
                    let race_key = if legs_first {
                        for i in 0..parts.len() {
                            arrive_leg(&mut engine, legs_from, &parts, i);
                        }
                        arrive_race(&mut engine, race_from, &parts)
                    } else {
                        let race_key = arrive_race(&mut engine, race_from, &parts);
                        assert!(
                            engine.has_stored_activity(&race_key),
                            "{case}: alone it is a row"
                        );
                        engine
                            .set_activity_edit(
                                &race_key,
                                &crate::persistence::activity::edits::ActivityEdit {
                                    name: Some("Lake triathlon".to_string()),
                                    ..Default::default()
                                },
                            )
                            .unwrap();
                        for i in 0..parts.len() {
                            arrive_leg(&mut engine, legs_from, &parts, i);
                        }
                        race_key
                    };

                    let (rows, metres) = counted(&engine);
                    assert_eq!(rows, sorted(legs.clone()), "{case}");
                    assert_eq!(metres, 51_500.0, "{case}");
                    for (key, part) in legs.iter().zip(&parts) {
                        let body = body_of_row(&engine, key);
                        assert_eq!(body["type"], part.word, "{case}");
                        assert_eq!(body["distance"], part.metres, "{case}");
                    }
                    let first = &legs[0];
                    let marked: Option<bool> = engine
                        .db
                        .query_row(
                            "SELECT multisport FROM ride_identity WHERE activity_id = ?1",
                            [first],
                            |r| r.get(0),
                        )
                        .unwrap();
                    assert_ne!(marked, Some(true), "{case}: the first leg is not the race");
                    let fit = race_file(&parts);
                    assert_ne!(
                        original_of(&engine.db, first).unwrap(),
                        Some(fit.clone()),
                        "{case}: the race file is not the leg's original"
                    );
                    if race_from == RaceFrom::File {
                        let beside: i64 = engine
                            .db
                            .query_row(
                                "SELECT COUNT(*) FROM ride_original_extras
                                 WHERE activity_id = ?1 AND raw_len = ?2",
                                rusqlite::params![first, fit.len() as i64],
                                |r| r.get(0),
                            )
                            .unwrap();
                        assert_eq!(beside, 1, "{case}: the race file is kept beside the leg");
                    }
                    let (kind, reference) = race_ref(race_from, &parts);
                    assert_eq!(
                        ride_door::held(&engine.db, kind, &reference).unwrap(),
                        Some(first.clone()),
                        "{case}: the race is held on its first leg"
                    );
                    if race_from == RaceFrom::GarminParent {
                        assert!(
                            crate::net::garmin::pull::held_garmin_ids(&engine.db)
                                .unwrap()
                                .contains(&PARENT_ID),
                            "{case}: the parent is not downloaded again"
                        );
                    }
                    if !legs_first {
                        let edits =
                            crate::persistence::activity::edits::of(&engine.db, first).unwrap();
                        assert_eq!(
                            edits.edited.name.as_deref(),
                            Some("Lake triathlon"),
                            "{case}: the race's name moves to its first leg"
                        );
                        assert_eq!(
                            crate::persistence::ride_sources::merged_into(&engine.db, &race_key)
                                .unwrap()
                                .as_ref(),
                            Some(first),
                            "{case}: the race's key opens its first leg"
                        );
                    }

                    let before = (counted(&engine), body_of_row(&engine, first));
                    arrive_race(&mut engine, race_from, &parts);
                    assert_eq!(
                        (counted(&engine), body_of_row(&engine, first)),
                        before,
                        "{case}: the race arriving again changes nothing"
                    );
                }
            }
        }
    }

    /// Scenario: races of two to five legs, the race arriving before every
    /// leg, between any two or after them all, the legs in their own order or
    /// the reverse, the race as a file and as Garmin's parent.
    ///
    /// Expected behaviour: whatever the order, the rows that count are the
    /// legs and sum to the race's distance.
    #[test]
    fn a_race_counts_once_for_any_leg_count_and_arrival_order() {
        for count in 2..=5 {
            let parts = parts(count);
            for race_from in [RaceFrom::File, RaceFrom::GarminParent] {
                for reversed in [false, true] {
                    for race_at in 0..=count {
                        let case = format!(
                            "{count} legs, race {race_from:?} after {race_at}, reversed: {reversed}"
                        );
                        let (_dir, mut engine) = engine();
                        let mut order: Vec<usize> = (0..count).collect();
                        if reversed {
                            order.reverse();
                        }
                        for (at, &index) in order.iter().enumerate() {
                            if at == race_at {
                                arrive_race(&mut engine, race_from, &parts);
                            }
                            arrive_leg(&mut engine, LegsFrom::Garmin, &parts, index);
                        }
                        if race_at == count {
                            arrive_race(&mut engine, race_from, &parts);
                        }

                        let (rows, metres) = counted(&engine);
                        let legs: Vec<String> =
                            (0..count).map(|i| leg_key(LegsFrom::Garmin, i)).collect();
                        assert_eq!(rows, sorted(legs), "{case}");
                        assert_eq!(metres, total_metres(&parts), "{case}");
                    }
                }
            }
        }
    }

    /// Scenario: a race whose legs the library holds only in part: the swim
    /// and the ride of a triathlon.
    ///
    /// Expected behaviour: the race is a row of its own, typed Other, with the
    /// held legs named as its rivals, since they do not cover it.
    #[test]
    fn a_race_its_held_legs_do_not_cover_stays_a_row() {
        let parts = parts(3);
        let (_dir, mut engine) = engine();
        arrive_leg(&mut engine, LegsFrom::Garmin, &parts, 0);
        arrive_leg(&mut engine, LegsFrom::Garmin, &parts, 1);
        let fit = race_file(&parts);
        let digest = file_digest(&fit);
        let key = file_source_key_of_digest(&digest);
        let prepared = prepare_file(&key, &fit);

        let placed = place_file(&engine, &prepared, SourceKind::Files, &digest, &[]);

        assert_eq!(
            placed,
            Placed::New {
                rivals: sorted(vec![
                    leg_key(LegsFrom::Garmin, 0),
                    leg_key(LegsFrom::Garmin, 1)
                ])
            }
        );
        arrive_race(&mut engine, RaceFrom::File, &parts);
        let body = body_of_row(&engine, &key);
        assert_eq!(body["type"], "Other");
        assert_eq!(body["distance"], 51_500.0);
    }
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
    ingest_into(&mut engine, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");
    ingest_into(
        &mut engine,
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

    let ingested = ingest_into(&mut engine, &listed(GARMIN_ID), &from_garmin).expect("linked");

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

/// The seconds the made-up ride of [`recording_of`] lasts.
const RIDE_SECS: u32 = 900;

/// The made-up ride's road speed at second `t` of it: three swells of unrelated
/// periods, so no stretch of it repeats another.
fn true_speed(t: u32) -> f64 {
    let t = f64::from(t);
    6.0 + 2.0 * (t * 0.05).sin() + 1.5 * (t * 0.131).sin() + (t * 0.37).sin()
}

fn true_heart_rate(t: u32) -> u8 {
    110 + ((t * 7 + t / 13) % 50) as u8
}

fn true_power(t: u32) -> u16 {
    150 + ((t * 11 + t / 7) % 120) as u16
}

/// One device's recording of the made-up ride at 1 Hz, laps every 300 s,
/// whose clock reads `clock_ahead` seconds ahead of the other device's. With
/// `sensors` it carries heart rate and power, as a watch with a strap and a
/// meter does; without them it is a phone's, with the track and speed alone.
fn recording_of(serial: u32, clock_ahead: i64, sensors: bool) -> crate::fit::synthetic::Activity {
    let mut ride = device_ride(serial);
    ride.start_unix += clock_ahead;
    ride.samples = (0..RIDE_SECS)
        .map(|t| crate::fit::synthetic::Sample {
            at: t,
            position: Some((46.5 + f64::from(t) * 0.0001, 7.25 + f64::from(t) * 0.00005)),
            altitude: Some(500.0),
            heart_rate: sensors.then(|| true_heart_rate(t)),
            cadence: None,
            distance: Some(f64::from(t) * 6.0),
            speed: Some(true_speed(t)),
            power: sensors.then(|| true_power(t)),
            temperature: None,
        })
        .collect();
    ride.laps = [0, 300, 600]
        .into_iter()
        .map(|start| crate::fit::synthetic::Lap {
            start,
            elapsed_secs: 300.0,
            ..Default::default()
        })
        .collect();
    ride.totals = crate::fit::synthetic::SessionTotals {
        elapsed_secs: Some(f64::from(RIDE_SECS)),
        timer_secs: Some(f64::from(RIDE_SECS)),
        distance: Some(5_394.0),
        avg_heart_rate: sensors.then_some(135),
        max_heart_rate: sensors.then_some(159),
        avg_power: sensors.then_some(210),
        max_power: sensors.then_some(269),
        ..Default::default()
    };
    ride
}

/// What a ride both recordings joined holds, read the same whichever came
/// first.
#[derive(Debug, PartialEq)]
struct Joined {
    track_origin: Option<crate::persistence::Origin>,
    heart_rate: Vec<Option<f64>>,
    power: Vec<Option<f64>>,
    laps: usize,
    distance: serde_json::Value,
    average_heartrate: serde_json::Value,
}

fn joined(engine: &PersistentEngine, row: &str) -> Joined {
    use crate::persistence::ride_parts::{self, Part};
    let streams = engine.load_activity_streams(row).unwrap();
    let series = |kind: &str| {
        stream(&streams, kind)
            .map(|s| s.data.clone())
            .unwrap_or_default()
    };
    let laps = engine
        .get_interval_body(row)
        .unwrap()
        .and_then(|body| crate::persistence::intervals::parse_activity_intervals(&body))
        .map_or(0, |body| body.intervals.len());
    let body = body_of_row(engine, row);
    Joined {
        track_origin: ride_parts::origin_of(&engine.db, row, Part::Track).unwrap(),
        heart_rate: series("heartrate"),
        power: series("watts"),
        laps,
        distance: body["distance"].clone(),
        average_heartrate: body["average_heartrate"].clone(),
    }
}

/// The ride the library holds once `first` is imported and `second` arrives
/// as Garmin's original.
fn imported_then_garmin(first: &[u8], second: &[u8]) -> (TempDir, PersistentEngine, String) {
    let (dir, mut engine) = engine();
    let row = import_file(&mut engine, first);
    let ingested = ingest_into(&mut engine, &listed(GARMIN_ID), second).expect("linked");
    assert_eq!(ingested, Ingested::Linked { to: row.clone() });
    (dir, engine, row)
}

/// Scenario: the athlete records a ride on the phone with no strap and on a
/// watch with heart rate and power, whose clock runs 7 s ahead of the phone's.
/// Either recording may reach the library first.
///
/// Expected behaviour: one ride, whichever came first, with the first's track,
/// the heart rate and power of each moment of the ride lined up by the series
/// both carry rather than by the clocks, the same laps and the same distance.
/// The filled reading names the recording it came from and the lag it was read
/// at, and nothing blends two readings of one thing.
#[test]
fn a_second_recording_fills_the_readings_the_first_lacks_in_either_order() {
    let phone = recording_of(5, 0, false).to_fit();
    let watch = recording_of(6, 7, true).to_fit();
    let truth = |of: fn(u32) -> f64| (0..RIDE_SECS).map(|t| Some(of(t))).collect::<Vec<_>>();

    let (_a, phone_first, phone_row) = imported_then_garmin(&phone, &watch);
    let (_b, watch_first, watch_row) = imported_then_garmin(&watch, &phone);
    let filled = joined(&phone_first, &phone_row);
    let held = joined(&watch_first, &watch_row);

    assert_eq!(
        filled.heart_rate,
        truth(|t| f64::from(true_heart_rate(t))),
        "the watch's heart rate is laid on the phone's track at the moment it was read"
    );
    assert_eq!(filled.power, truth(|t| f64::from(true_power(t))));
    assert_eq!(filled, held, "the ride reads the same in either order");
    assert_eq!(
        filled.track_origin,
        Some(crate::persistence::Origin::Source(
            crate::persistence::SourceKind::Files
        ))
    );
    assert_eq!(filled.laps, 3);
    assert_eq!(filled.distance.as_f64(), Some(5_394.0));
    assert_eq!(filled.average_heartrate.as_f64(), Some(135.0));

    let from_garmin = Some((
        crate::persistence::Origin::Source(crate::persistence::SourceKind::Garmin),
        7,
    ));
    for kind in ["heartrate", "watts"] {
        assert_eq!(
            ride_supply::filled_from(&phone_first.db, &phone_row, kind).unwrap(),
            from_garmin,
            "{kind} names the watch and the lag it was read at"
        );
        assert_eq!(
            ride_supply::filled_from(&watch_first.db, &watch_row, kind).unwrap(),
            None,
            "{kind} the ride's own recording gave names nothing"
        );
    }
    assert_eq!(
        ride_supply::filled_from(&phone_first.db, &phone_row, "velocity_smooth").unwrap(),
        None,
        "the phone's own speed is not replaced"
    );

    let detail = crate::persistence::screens::pooled::activity_detail_data_with_key(
        &phone_first.db,
        &phone_row,
        2,
        false,
    );
    let named: Vec<(
        &str,
        crate::persistence::library_sources::FfiSourceKind,
        f64,
    )> = detail
        .filled_series
        .iter()
        .map(|s| (s.kind.as_str(), s.source, s.lag_secs))
        .collect();
    let garmin = crate::persistence::library_sources::FfiSourceKind::Garmin;
    assert_eq!(
        named,
        vec![("heartrate", garmin, 7.0), ("watts", garmin, 7.0)],
        "the activity names the watch as the source of the filled charts"
    );
    let own = crate::persistence::screens::pooled::activity_detail_data_with_key(
        &watch_first.db,
        &watch_row,
        2,
        false,
    );
    assert!(own.filled_series.is_empty());
}

/// Scenario: the athlete records a ride on the phone with a chest strap, and
/// the watch's original, which carries no heart rate, arrives afterwards.
///
/// Expected behaviour: the ride keeps the phone's own heart rate, as it does
/// when the watch's file is stored first and the phone's joins it.
#[test]
fn a_phone_recording_keeps_its_heart_rate_when_a_file_without_one_joins() {
    let phone = recording_of(5, 0, true).to_fit();
    let watch = recording_of(6, 7, false).to_fit();
    let key = "local-recording-phone";
    let (_dir, mut engine) = engine();
    let prepared = prepare_file(key, &phone).expect("prepared");
    engine
        .try_save_file_activity(
            key,
            &prepared.coords,
            &prepared.body,
            &crate::persistence::activities::FileSeries {
                streams: &prepared.streams,
                clock: &prepared.clock,
                origin: crate::persistence::Origin::PHONE,
            },
        )
        .expect("the phone's save");

    let ingested = ingest_into(&mut engine, &listed(GARMIN_ID), &watch).expect("linked");

    assert_eq!(
        ingested,
        Ingested::Linked {
            to: key.to_string()
        }
    );
    let held = joined(&engine, key);
    assert_eq!(
        held.heart_rate,
        (0..RIDE_SECS)
            .map(|t| Some(f64::from(true_heart_rate(t))))
            .collect::<Vec<_>>(),
        "the phone's own heart rate stays on the ride"
    );
}

/// Scenario: a second recording carries heart rate, and nothing both
/// recordings carry varies enough to line the two up.
///
/// Expected behaviour: the ride keeps no heart rate rather than one laid by the
/// clocks alone.
#[test]
fn a_second_recording_with_nothing_to_line_up_by_fills_nothing() {
    let steady = |mut ride: crate::fit::synthetic::Activity| {
        for sample in &mut ride.samples {
            sample.speed = Some(6.0);
        }
        ride.to_fit()
    };
    let phone = steady(recording_of(5, 0, false));
    let watch = steady(recording_of(6, 7, true));

    let (_dir, engine, row) = imported_then_garmin(&phone, &watch);

    let streams = engine.load_activity_streams(&row).unwrap();
    assert!(stream(&streams, "heartrate").is_none());
    assert!(stream(&streams, "watts").is_none());
}

/// Scenario: intervals.icu serves a ride with no series. A file of it supplies
/// the series and its three laps, and then a second file with two laps of its
/// own arrives.
///
/// Expected behaviour: the ride keeps the first file's three laps, which
/// address the series it holds, and the second file's lap indices, which
/// address its own samples, are not laid over them.
#[test]
fn a_second_file_with_laps_keeps_the_first_files_laps() {
    let (_dir, mut engine) = engine();
    let first = recording_of(5, 0, false);
    let mut second = recording_of(6, 7, true);
    second.laps.truncate(2);
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('i9', ?1, '{\"type\":\"Ride\"}')",
            [first.start_unix + 7_200],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i9", "i9");
    ride_identity::record(
        &engine.db,
        "i9",
        &RideIdentity {
            elapsed_secs: Some(i64::from(RIDE_SECS)),
            ..prepare_file("src-file-first", &first.to_fit())
                .unwrap()
                .identity
        },
    )
    .unwrap();
    for (ride, source, upstream) in [
        (&first, crate::persistence::SourceKind::Files, "first"),
        (&second, crate::persistence::SourceKind::Garmin, "second"),
    ] {
        let fit = ride.to_fit();
        let prepared = prepare_file(&format!("src-file-{upstream}"), &fit);
        link_to_row(
            &mut engine,
            "i9",
            source,
            &fit,
            &prepared,
            (source, upstream),
        )
        .unwrap();
    }

    let laps = crate::persistence::intervals::parse_activity_intervals(
        &engine.get_interval_body("i9").unwrap().expect("laps"),
    )
    .unwrap();
    assert_eq!(laps.intervals.len(), 3);
    assert!(engine.file_track_check("i9").is_some_and(|c| c.supplied));
}

/// The outdoor ride lasting `secs`, on the same path and start as
/// [`outdoor_ride`], with totals that grow with its length.
fn outdoor_ride_of(secs: u32) -> crate::fit::synthetic::Activity {
    let mut ride = device_ride(5);
    ride.samples = (0..secs)
        .map(|i| crate::fit::synthetic::Sample {
            at: i,
            position: Some((46.5 + f64::from(i) * 0.0001, 7.25 + f64::from(i) * 0.00005)),
            altitude: Some(500.0 + f64::from(i) * 0.5),
            heart_rate: Some(120 + (i % 30) as u8),
            cadence: Some(80),
            distance: Some(f64::from(i) * 6.0),
            speed: Some(6.0),
            power: Some(200),
            temperature: None,
        })
        .collect();
    ride.totals.elapsed_secs = Some(f64::from(secs));
    ride.totals.timer_secs = Some(f64::from(secs));
    ride.totals.distance = Some(f64::from(secs) * 6.0);
    ride.totals.calories = Some((secs / 3) as u16);
    ride
}

fn import_file(engine: &mut PersistentEngine, fit: &[u8]) -> String {
    let key = crate::persistence::origin::file_source_key(fit);
    settle(
        engine,
        &key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        fit,
        prepare_file(&key, fit),
    )
    .expect("imported");
    key
}

/// Scenario: a recording was cut short, and the other source holds the whole
/// ride on the same path.
///
/// Expected behaviour: whichever arrived first, the row reads the full
/// distance, time, calories and track. Two files of similar length keep the
/// held figures.
#[test]
fn a_fuller_file_gives_a_cut_short_row_its_totals_and_track() {
    let short = outdoor_ride_of(30).to_fit();
    let long = outdoor_ride_of(600).to_fit();

    {
        let (_dir, mut engine) = engine();
        let row = import_file(&mut engine, &short);
        let ingested = ingest_into(&mut engine, &listed(GARMIN_ID), &long).expect("linked");
        assert_eq!(ingested, Ingested::Linked { to: row.clone() });
        let body = body_of_row(&engine, &row);
        assert_eq!(body["elapsed_time"], 600);
        assert_eq!(body["distance"], 3_600.0);
        assert_eq!(body["calories"].as_f64(), Some(200.0));
        assert_eq!(engine.get_gps_track(&row).map(|t| t.len()), Some(600));
    }

    let (_dir, mut engine) = engine();
    let row = import_file(&mut engine, &long);
    let ingested = ingest_into(&mut engine, &listed(GARMIN_ID), &short).expect("linked");
    assert_eq!(ingested, Ingested::Linked { to: row.clone() });
    let body = body_of_row(&engine, &row);
    assert_eq!(body["elapsed_time"], 600);
    assert_eq!(engine.get_gps_track(&row).map(|t| t.len()), Some(600));
}

#[test]
fn files_of_similar_length_keep_the_held_figures() {
    let held = outdoor_ride_of(600).to_fit();
    let other = outdoor_ride_of(640).to_fit();
    let (_dir, mut engine) = engine();
    let row = import_file(&mut engine, &held);
    ingest_into(&mut engine, &listed(GARMIN_ID), &other).expect("linked");
    let body = body_of_row(&engine, &row);
    assert_eq!(body["elapsed_time"], 600);
    assert_eq!(engine.get_gps_track(&row).map(|t| t.len()), Some(600));
}

/// Scenario: a row holds no series and none of the averages, and a file of the
/// same length arrives with the series and the figures measured from them.
///
/// Expected behaviour: the row reads the file's heart rate and calories, and
/// keeps the totals it held.
#[test]
fn a_file_that_supplies_the_series_fills_the_figures_the_row_lacks() {
    let mut bare = indoor_ride();
    bare.device = Some((1, 3_990));
    bare.serial = Some(7);
    for sample in &mut bare.samples {
        sample.heart_rate = None;
        sample.cadence = None;
        sample.power = None;
        sample.distance = None;
        sample.speed = None;
    }
    bare.totals.avg_heart_rate = None;
    bare.totals.max_heart_rate = None;
    bare.totals.avg_cadence = None;
    bare.totals.max_cadence = None;
    bare.totals.avg_power = None;
    bare.totals.max_power = None;
    bare.totals.calories = None;
    let (_dir, mut engine) = engine();
    let row = import_file(&mut engine, &bare.to_fit());
    assert!(
        body_of_row(&engine, &row)
            .get("average_heartrate")
            .is_none()
    );

    ingest_into(&mut engine, &listed(GARMIN_ID), &device_ride(5).to_fit()).expect("linked");

    let body = body_of_row(&engine, &row);
    assert_eq!(body["average_heartrate"].as_f64(), Some(135.0));
    assert_eq!(body["calories"].as_f64(), Some(11.0));
}

/// Scenario: the phone saved its own recording of a ride, a track and no
/// series, and the device's original of the same ride then arrives.
///
/// Expected behaviour: the row takes the original's heart rate and power
/// series, as it does when the original came first, and keeps the phone's body.
#[test]
fn a_device_original_fills_the_series_a_phone_recording_lacks() {
    let original = device_ride(5).to_fit();
    let (_scratch_dir, mut scratch) = engine();
    ingest_into(&mut scratch, &listed(GARMIN_ID), &original).expect("stored");
    let track = scratch
        .get_gps_track(&garmin_source_key(GARMIN_ID))
        .expect("a track");

    let (_dir, mut engine) = engine();
    let row = "local-recording-p1";
    let body = FfiActivityBody {
        activity_id: row.to_string(),
        date: 1_773_471_600.0,
        raw: json!({"id": row, "name": "Morning ride", "type": "Ride",
                    "start_date_local": "2026-03-14T09:00:00"})
        .to_string(),
    };
    engine
        .try_save_provisional_activity(row, &track, &body)
        .unwrap();
    let mut identity = prepare_file(row, &original).ok().unwrap().identity;
    identity.device_serial = None;
    identity.created_unix = None;
    identity.elapsed_secs = Some(30);
    crate::persistence::ride_identity::record(&engine.db, row, &identity).unwrap();
    assert!(engine.load_activity_streams(row).unwrap().is_empty());

    let ingested = ingest_into(&mut engine, &listed(GARMIN_ID), &original).expect("linked");

    assert_eq!(
        ingested,
        Ingested::Linked {
            to: row.to_string()
        }
    );
    let streams = engine.load_activity_streams(row).unwrap();
    assert!(stream(&streams, "heartrate").is_some(), "heart rate");
    assert!(stream(&streams, "watts").is_some(), "power");
    assert_eq!(body_of_row(&engine, row)["name"], "Morning ride");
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

    let ingested =
        ingest_into(&mut engine, &listed(GARMIN_ID), &device_ride(5).to_fit()).expect("linked");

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

    let ingested =
        ingest_into(&mut engine, &listed(GARMIN_ID), &device_ride(5).to_fit()).expect("stored");

    assert_eq!(ingested, Ingested::Stored { tracked: true });
}

mod watch_lift {
    use super::*;
    use crate::fit::strength::{SetKind, StrengthSession as WatchFile, WrittenSet};
    use crate::persistence::strength_live::{LiveEdit, PlanStep, StartFrom};
    use crate::persistence::strength_sessions::StrengthSession;
    use crate::strength::recording::{FinishRecording, StrengthFinish};
    use crate::strength::weight::WeightUnit;

    const START: i64 = 1_800_000_000;
    const WATCH_ID: i64 = 9_001;
    const ROW: &str = "local-recording-r1";
    /// The watch's activity began this long after the phone's lift.
    const LATER: i64 = 600;

    /// Begin a lift of three sets of goblet squats, 10 at 16 kg, and tick the
    /// first on the phone at `tick`.
    fn lift_with_first_set_heard(engine: &PersistentEngine, tick: i64) -> String {
        engine
            .start_live_strength_session(
                &StartFrom::Plan {
                    lines: vec![PlanStep::with_text("Goblet squat 16kg 3x10")],
                    paired_event_id: None,
                    line_id: None,
                },
                START,
            )
            .unwrap();
        engine
            .edit_live_strength_session(&LiveEdit::Begin, START)
            .unwrap();
        engine
            .edit_live_strength_session(
                &LiveEdit::CompleteSet {
                    exercise: 0,
                    set: 0,
                    done: None,
                },
                tick,
            )
            .unwrap();
        engine.live_strength_session().unwrap().unwrap().id
    }

    /// Finish the live lift as the recording `r1` and store the row its save
    /// writes.
    fn finish_on_phone(engine: &mut PersistentEngine, dir: &TempDir, now: i64) {
        let finished = engine
            .finish_strength_recording(&FinishRecording {
                recording_id: "r1",
                name: "Strength",
                athlete_id: None,
                now,
                rpe: None,
                keep_on_device: true,
                files_root: dir.path(),
                save_as_workout: false,
            })
            .unwrap();
        assert!(matches!(finished, StrengthFinish::Finished(_)));
        let body = FfiActivityBody {
            activity_id: ROW.to_string(),
            date: START as f64,
            raw: json!({"id": ROW, "name": "Strength", "type": "WeightTraining",
                        "start_date_local": "2027-01-15T08:00:00"})
            .to_string(),
        };
        engine
            .try_save_provisional_activity(ROW, &[], &body)
            .unwrap();
    }

    /// The watch's file: `active` sets of 40 s with a minute's rest between,
    /// from `LATER` seconds after the phone's start, each with the reps and
    /// weight Garmin guessed rather than the plan's.
    fn watch_file(active: u32, session_id: &str) -> Vec<u8> {
        watch_file_at(active, session_id, START + LATER)
    }

    fn watch_file_at(active: u32, session_id: &str, start_unix: i64) -> Vec<u8> {
        let mut sets = Vec::new();
        for i in 0..active {
            sets.push(WrittenSet {
                kind: SetKind::Active,
                category: Some(28),
                name: Some(1),
                repetitions: Some(12),
                weight_kg: Some(20.0),
                start_offset_secs: 100 * i,
                duration_secs: 40.0,
                side: None,
            });
            if i + 1 < active {
                sets.push(WrittenSet {
                    kind: SetKind::Rest,
                    category: None,
                    name: None,
                    repetitions: None,
                    weight_kg: None,
                    start_offset_secs: 100 * i + 40,
                    duration_secs: 60.0,
                    side: None,
                });
            }
        }
        WatchFile {
            start_unix,
            sets,
            heart_rate: Vec::new(),
            weight_unit: WeightUnit::Kilogram,
        }
        .to_fit_naming(session_id)
    }

    fn strength_listed() -> ListedActivity {
        strength_listed_at(START + LATER)
    }

    fn strength_listed_at(start_unix: i64) -> ListedActivity {
        let gmt = chrono::DateTime::from_timestamp(start_unix, 0)
            .unwrap()
            .format("%Y-%m-%d %H:%M:%S")
            .to_string();
        serde_json::from_value(json!({
            "activityId": WATCH_ID,
            "activityName": "Strength",
            "startTimeLocal": gmt,
            "startTimeGMT": gmt,
            "activityType": {"typeKey": "strength_training"},
        }))
        .unwrap()
    }

    /// A set as done, ended at, reps, weight and whether the watch's file
    /// gave it.
    type SetRead = (bool, Option<i64>, Option<u32>, Option<f64>, bool);

    fn sets_of(session: &StrengthSession) -> Vec<SetRead> {
        session.exercises[0]
            .sets
            .iter()
            .map(|set| {
                (
                    set.done,
                    set.done_at,
                    set.reps,
                    set.weight_kg,
                    set.from_watch_file,
                )
            })
            .collect()
    }

    fn library_sets(engine: &PersistentEngine, key: &str) -> i64 {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM exercise_sets WHERE activity_id = ?1",
                [key],
                |r| r.get(0),
            )
            .unwrap()
    }

    /// Scenario: a lift is followed on the phone and on a watch whose data
    /// field names the session. The watch's activity began ten minutes after
    /// the phone's lift. The phone heard the first press and missed the other
    /// two, then saved the lift, and the watch's file arrives from Garmin
    /// afterwards.
    ///
    /// Expected behaviour: the file joins the phone's row rather than being
    /// stored as a ride of its own. The set the phone heard keeps its time.
    /// The two it missed are done at the file's set ends with the plan's reps
    /// and weight, not Garmin's, marked as the watch file's, and the library
    /// holds all three.
    #[test]
    fn a_watch_file_naming_the_session_joins_it_and_fills_the_sets_the_phone_missed() {
        let (dir, mut engine) = engine();
        let heard_at = START + LATER + 41;
        let session_id = lift_with_first_set_heard(&engine, heard_at);
        finish_on_phone(&mut engine, &dir, START + LATER + 400);

        let ingested = ingest_into(&mut engine, &strength_listed(), &watch_file(3, &session_id))
            .expect("linked");

        assert_eq!(
            ingested,
            Ingested::Linked {
                to: ROW.to_string()
            }
        );
        assert!(!engine.has_stored_activity(&garmin_source_key(WATCH_ID)));
        let session = engine.get_strength_session(&session_id).unwrap().unwrap();
        assert_eq!(
            sets_of(&session),
            vec![
                (true, Some(heard_at), Some(10), Some(16.0), false),
                (true, Some(START + LATER + 140), Some(10), Some(16.0), true),
                (true, Some(START + LATER + 240), Some(10), Some(16.0), true),
            ]
        );
        assert_eq!(session.exercises[0].sets[1].duration_secs, Some(40.0));
        assert_eq!(library_sets(&engine, ROW), 3);
    }

    /// The body intervals.icu serves for the phone's lift: a load and a
    /// time, and no heart rate or calories, since the phone had no strap.
    fn served_lift_body() -> String {
        json!({"id": ROW, "name": "Strength", "type": "WeightTraining",
               "start_date_local": "2027-01-15T08:00:00",
               "moving_time": 3000, "icu_training_load": 55})
        .to_string()
    }

    fn watch_file_with_heart_rate(session_id: &str) -> Vec<u8> {
        let mut session = WatchFile {
            start_unix: START + LATER,
            sets: Vec::new(),
            heart_rate: (0..300u32)
                .step_by(10)
                .map(|offset_secs| crate::fit::strength::HeartRateSample {
                    offset_secs,
                    bpm: if offset_secs == 150 { 160 } else { 120 },
                })
                .collect(),
            weight_unit: WeightUnit::Kilogram,
        };
        session.sets.push(WrittenSet {
            kind: SetKind::Active,
            category: Some(28),
            name: Some(1),
            repetitions: Some(12),
            weight_kg: Some(20.0),
            start_offset_secs: 0,
            duration_secs: 40.0,
            side: None,
        });
        session.to_fit_naming(session_id)
    }

    fn held_body(engine: &PersistentEngine) -> serde_json::Value {
        serde_json::from_str(&engine.get_activity_body(ROW).unwrap()).unwrap()
    }

    /// Scenario: a lift recorded on the phone with no strap syncs back, so
    /// intervals.icu serves its body with a load and no heart rate. The
    /// watch's file, which has heart rate, then joins the row.
    ///
    /// Expected behaviour: the heart rate figures the served body lacks are
    /// filled from the file, the served load is untouched, and a later sync
    /// storing the served body again does not drop them.
    #[test]
    fn a_watch_file_joining_a_served_lift_fills_the_heart_rate_it_lacks_and_a_sync_keeps_it() {
        let (dir, mut engine) = engine();
        let session_id = lift_with_first_set_heard(&engine, START + LATER + 41);
        finish_on_phone(&mut engine, &dir, START + LATER + 400);
        engine
            .upsert_activity_bodies(&[(ROW.to_string(), START, served_lift_body())])
            .unwrap();

        ingest_into(
            &mut engine,
            &strength_listed(),
            &watch_file_with_heart_rate(&session_id),
        )
        .expect("linked");

        let body = held_body(&engine);
        assert!(body["average_heartrate"].as_f64().unwrap() > 120.0);
        assert_eq!(body["max_heartrate"].as_f64(), Some(160.0));
        assert_eq!(body["icu_training_load"].as_f64(), Some(55.0));
        assert_eq!(body["moving_time"].as_i64(), Some(3000));
        let filled = (
            body["average_heartrate"].clone(),
            body["max_heartrate"].clone(),
        );

        engine
            .upsert_activity_bodies(&[(ROW.to_string(), START, served_lift_body())])
            .unwrap();
        let again = held_body(&engine);
        assert_eq!(
            (
                again["average_heartrate"].clone(),
                again["max_heartrate"].clone()
            ),
            filled
        );
        assert_eq!(again["icu_training_load"].as_f64(), Some(55.0));

        engine
            .store_activity_detail_body(ROW, START, &served_lift_body())
            .unwrap();
        let detail = held_body(&engine);
        assert_eq!(detail["max_heartrate"].as_f64(), Some(160.0));
        assert_eq!(detail["icu_training_load"].as_f64(), Some(55.0));
    }

    /// Scenario: a watch file gave a served lift its heart rate, and a list
    /// page then stores the lift's body again with none, as the first page
    /// after the join does.
    ///
    /// Expected behaviour: the heart rate stays in the stored body and in the
    /// metrics row built from it.
    #[test]
    fn a_list_page_storing_a_served_lift_keeps_the_figures_a_file_gave() {
        let (dir, mut engine) = engine();
        let session_id = lift_with_first_set_heard(&engine, START + LATER + 41);
        finish_on_phone(&mut engine, &dir, START + LATER + 400);
        engine
            .upsert_activity_bodies(&[(ROW.to_string(), START, served_lift_body())])
            .unwrap();
        ingest_into(
            &mut engine,
            &strength_listed(),
            &watch_file_with_heart_rate(&session_id),
        )
        .expect("linked");
        let held = held_body(&engine);
        let average = held["average_heartrate"].clone();
        assert!(average.as_f64().unwrap() > 120.0);
        let avg_hr = |engine: &PersistentEngine| -> Option<u16> {
            engine
                .db
                .query_row(
                    "SELECT avg_hr FROM activity_metrics WHERE activity_id = ?1",
                    [ROW],
                    |row| row.get(0),
                )
                .unwrap()
        };
        let before = avg_hr(&engine);
        assert!(before.is_some());
        crate::persistence::ride_sources::record(
            &engine.db,
            ROW,
            crate::persistence::SourceKind::Intervals,
            "",
            ROW,
            1,
        )
        .unwrap();

        let list = served_lift_body();
        let metrics = vec![crate::net::intervals::metrics_from_body(&list, START, ROW).unwrap()];
        engine
            .store_synced_activity_bodies(
                "athlete",
                &[(ROW.to_string(), START, list)],
                &[ROW.to_string()],
                metrics,
            )
            .unwrap();

        let after = held_body(&engine);
        assert_eq!(after["average_heartrate"], average);
        assert_eq!(after["max_heartrate"].as_f64(), Some(160.0));
        assert_eq!(avg_hr(&engine), before);
    }

    /// Scenario: a served body carried a heart rate. The athlete removes it
    /// on intervals.icu and no file was ever joined to the ride.
    ///
    /// Expected behaviour: the next sync leaves the ride with no heart rate.
    #[test]
    fn a_figure_withdrawn_by_the_server_with_no_file_behind_it_is_dropped() {
        let (_dir, mut engine) = engine();
        let with_hr = json!({"id": ROW, "name": "Strength", "type": "WeightTraining",
               "start_date_local": "2027-01-15T08:00:00",
               "moving_time": 3000, "average_heartrate": 130, "max_heartrate": 170})
        .to_string();
        engine
            .upsert_activity_bodies(&[(ROW.to_string(), START, with_hr)])
            .unwrap();
        assert_eq!(held_body(&engine)["max_heartrate"].as_f64(), Some(170.0));

        engine
            .upsert_activity_bodies(&[(ROW.to_string(), START, served_lift_body())])
            .unwrap();

        let body = held_body(&engine);
        assert!(body.get("average_heartrate").is_none_or(|v| v.is_null()));
        assert!(body.get("max_heartrate").is_none_or(|v| v.is_null()));
    }

    /// Scenario: a ride holds a heart rate its watch file gave, stored before
    /// the file-figure marker existed, so the body lists no source for it. The
    /// ride's body is stamped as the file's. A sync then serves a body without
    /// the heart rate.
    ///
    /// Expected behaviour: the watch file's heart rate is still there.
    #[test]
    fn a_file_figure_stored_before_the_marker_survives_a_sync_without_it() {
        use crate::persistence::ride_parts::{self, Part};
        let (_dir, mut engine) = engine();
        let legacy = json!({"id": ROW, "name": "Strength", "type": "WeightTraining",
               "start_date_local": "2027-01-15T08:00:00",
               "moving_time": 3000, "average_heartrate": 130, "max_heartrate": 170})
        .to_string();
        engine
            .upsert_activity_bodies(&[(ROW.to_string(), START, legacy)])
            .unwrap();
        ride_parts::stamp_now(&engine.db, ROW, Part::Body, Origin::GARMIN).unwrap();

        engine
            .upsert_activity_bodies(&[(ROW.to_string(), START, served_lift_body())])
            .unwrap();

        let body = held_body(&engine);
        assert_eq!(body["max_heartrate"].as_f64(), Some(170.0));
        assert_eq!(body["average_heartrate"].as_f64(), Some(130.0));
        assert_eq!(body[FILE_FIGURES_KEY].as_array().map(Vec::len), Some(2));
    }

    /// Scenario: a body is served and nothing in the stored one came from a
    /// file, so there is nothing to carry.
    ///
    /// Expected behaviour: the served text is stored as it came, keys in the
    /// order the server sent them.
    #[test]
    fn a_served_body_with_nothing_to_carry_is_returned_byte_for_byte() {
        let served = r#"{"name":"Ride","id":"i1","average_heartrate":130,"type":"Ride"}"#;
        let stored = r#"{"id":"i1","type":"Ride"}"#;
        assert_eq!(carry_file_figures(stored, served), served);

        let withdrawn =
            r#"{"id":"i1","veloq_file_figures":["average_heartrate"],"average_heartrate":130}"#;
        assert_eq!(carry_file_figures(withdrawn, served), served);
    }

    /// Scenario: the served body itself carries the file-figure marker.
    ///
    /// Expected behaviour: the marker is stripped.
    #[test]
    fn a_marker_in_a_served_body_is_stripped() {
        let served = r#"{"id":"i1","veloq_file_figures":["max_heartrate"]}"#;
        let out: serde_json::Value =
            serde_json::from_str(&carry_file_figures("{}", served)).unwrap();
        assert!(out.get(FILE_FIGURES_KEY).is_none());
    }

    /// Scenario: the watch saved one set fewer than the plan holds, because
    /// the athlete stopped early, and the phone heard only the first.
    ///
    /// Expected behaviour: the second set is filled and the third stays
    /// undone.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_watch_file_with_fewer_sets_than_the_plan_fills_only_as_far_as_it_goes() {
        let (dir, mut engine) = engine();
        let heard_at = START + LATER + 41;
        let session_id = lift_with_first_set_heard(&engine, heard_at);
        finish_on_phone(&mut engine, &dir, START + LATER + 400);

        ingest_into(&mut engine, &strength_listed(), &watch_file(2, &session_id)).expect("linked");

        let session = engine.get_strength_session(&session_id).unwrap().unwrap();
        assert_eq!(
            sets_of(&session),
            vec![
                (true, Some(heard_at), Some(10), Some(16.0), false),
                (true, Some(START + LATER + 140), Some(10), Some(16.0), true),
                (false, None, Some(10), Some(16.0), false),
            ]
        );
        assert_eq!(library_sets(&engine, ROW), 2);
    }

    /// Scenario: the same watch file arrives a second time, from the next
    /// pull.
    ///
    /// Expected behaviour: it is already stored, and the sets stay as the
    /// first arrival left them.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_watch_file_arriving_again_changes_nothing() {
        let (dir, mut engine) = engine();
        let session_id = lift_with_first_set_heard(&engine, START + LATER + 41);
        finish_on_phone(&mut engine, &dir, START + LATER + 400);
        let fit = watch_file(3, &session_id);
        ingest_into(&mut engine, &strength_listed(), &fit).expect("linked");
        let first = engine.get_strength_session(&session_id).unwrap().unwrap();

        let again = ingest_into(&mut engine, &strength_listed(), &fit).expect("held");

        assert_eq!(again, Ingested::AlreadyStored);
        assert_eq!(
            engine.get_strength_session(&session_id).unwrap().unwrap(),
            first
        );
    }

    /// Scenario: a watch file names a session this library never held, such
    /// as one followed on another phone.
    ///
    /// Expected behaviour: it is stored as a ride of its own, as a file naming
    /// no session is.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_watch_file_naming_an_unknown_session_is_stored_as_its_own_ride() {
        let (dir, mut engine) = engine();
        lift_with_first_set_heard(&engine, START + LATER + 41);
        finish_on_phone(&mut engine, &dir, START + LATER + 400);

        let ingested = ingest_into(&mut engine, &strength_listed(), &watch_file(3, "elsewhere"))
            .expect("stored");

        assert_eq!(ingested, Ingested::Stored { tracked: false });
        assert!(engine.has_stored_activity(&garmin_source_key(WATCH_ID)));
    }
    /// Scenario: the phone followed a lift on Monday and left a set undone.
    /// The watch is used alone two days later and still writes Monday's
    /// session id into its file.
    ///
    /// Expected behaviour: the file is its own ride, and Monday's set stays
    /// undone.
    #[test]
    fn a_watch_file_naming_a_lift_two_days_old_is_its_own_ride() {
        let (dir, mut engine) = engine();
        let session_id = lift_with_first_set_heard(&engine, START + LATER + 41);
        finish_on_phone(&mut engine, &dir, START + LATER + 400);
        let later = START + 2 * 86_400;

        let ingested = ingest_into(
            &mut engine,
            &strength_listed_at(later),
            &watch_file_at(3, &session_id, later),
        )
        .expect("stored");

        assert_eq!(ingested, Ingested::Stored { tracked: false });
        assert!(engine.has_stored_activity(&garmin_source_key(WATCH_ID)));
        let session = engine.get_strength_session(&session_id).unwrap().unwrap();
        assert_eq!(
            sets_of(&session)
                .iter()
                .map(|set| set.0)
                .collect::<Vec<_>>(),
            vec![true, false, false]
        );
        assert_eq!(library_sets(&engine, ROW), 1);
    }

    /// Scenario: a watch file names the lift but ran three hours after it.
    ///
    /// Expected behaviour: it is its own activity and joins nothing.
    #[test]
    fn a_watch_file_naming_the_lift_that_ran_apart_from_it_is_its_own_activity() {
        let (dir, mut engine) = engine();
        let session_id = lift_with_first_set_heard(&engine, START + 41);
        finish_on_phone(&mut engine, &dir, START + 400);
        let later = START + 3 * 3600;

        let ingested = ingest_into(
            &mut engine,
            &strength_listed_at(later),
            &watch_file_at(3, &session_id, later),
        )
        .expect("stored");

        assert!(!matches!(ingested, Ingested::Linked { .. }), "{ingested:?}");
    }

    /// Scenario: the athlete saved the watch's activity, then started it again
    /// after the phone's lift began, so the file starts before the lift and
    /// runs into it.
    ///
    /// Expected behaviour: it still joins the lift's row.
    #[test]
    fn a_watch_file_starting_before_the_lift_and_running_into_it_still_joins_it() {
        let (dir, mut engine) = engine();
        let session_id = lift_with_first_set_heard(&engine, START + 41);
        finish_on_phone(&mut engine, &dir, START + 400);
        let earlier = START - 100;

        let ingested = ingest_into(
            &mut engine,
            &strength_listed_at(earlier),
            &watch_file_at(3, &session_id, earlier),
        )
        .expect("linked");

        assert_eq!(
            ingested,
            Ingested::Linked {
                to: ROW.to_string()
            }
        );
    }
}

/// Scenario: Garmin serves an original whose device wrote an FTP, and an
/// imported file carries one too.
///
/// Expected behaviour: the Garmin original's figure is stored under Garmin and
/// is gone with `remove_source(Garmin)`. The file's figure stays, and removing
/// Files then clears it.
#[test]
fn a_garmin_originals_threshold_is_stored_under_garmin_and_leaves_with_it() {
    use crate::persistence::library_sources::{FfiSourceKind, remove_source};
    let (_dir, mut engine) = engine();
    let with_ftp = |ftp: u16, serial: u32| {
        let mut ride = device_ride(serial);
        ride.thresholds = Some(crate::fit::synthetic::Thresholds {
            ftp: Some(ftp),
            ..Default::default()
        });
        ride.to_fit()
    };
    ingest_into(&mut engine, &listed(GARMIN_ID), &with_ftp(260, 5)).expect("garmin");
    let sources = |engine: &PersistentEngine| -> Vec<(String, f64)> {
        engine
            .db
            .prepare("SELECT source, value FROM athlete_thresholds WHERE field = 'ftp'")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    assert_eq!(sources(&engine), vec![("garmin".to_string(), 260.0)]);

    let mut file = outdoor_ride();
    file.thresholds = Some(crate::fit::synthetic::Thresholds {
        ftp: Some(240),
        ..Default::default()
    });
    let file = file.to_fit();
    let file_key = crate::persistence::origin::file_source_key(&file);
    settle(
        &mut engine,
        &file_key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        &file,
        prepare_file(&file_key, &file),
    )
    .expect("file");
    assert_eq!(sources(&engine).len(), 2);

    remove_source(&engine.db, FfiSourceKind::Garmin, 0).unwrap();
    assert_eq!(sources(&engine), vec![("files".to_string(), 240.0)]);
    remove_source(&engine.db, FfiSourceKind::Files, 0).unwrap();
    assert!(sources(&engine).is_empty());
}

fn typed(id: i64, name: &str, type_key: &str) -> ListedActivity {
    serde_json::from_value(json!({
        "activityId": id,
        "activityName": name,
        "startTimeLocal": "2026-03-14 18:30:00",
        "startTimeGMT": "2026-03-14 17:30:00",
        "activityType": {"typeKey": type_key},
        "duration": 2700.0,
        "elapsedDuration": 2820.0,
        "distance": 0.0,
        "manualActivity": true
    }))
    .unwrap()
}

/// Scenario: an activity typed in on Garmin is listed with no original behind
/// it.
///
/// Expected behaviour: one row keyed by the Garmin id, named, typed and timed
/// from the list record, held by Garmin, and a second listing stores nothing.
#[test]
fn a_typed_activity_is_stored_from_its_list_record() {
    let (_dir, mut engine) = engine();
    let record = typed(GARMIN_ID, "Leg day", "strength_training");
    let key = garmin_source_key(GARMIN_ID);

    let stored = ingest_typed_into(&mut engine, &record).expect("stored");

    assert_eq!(stored, Ingested::Stored { tracked: false });
    let body = body_of_row(&engine, &key);
    assert_eq!(body["name"], "Leg day");
    assert_eq!(body["type"], "WeightTraining");
    assert_eq!(body["moving_time"], 2700);
    assert_eq!(body["elapsed_time"], 2820);
    assert_eq!(body["start_date"], "2026-03-14T17:30:00Z");
    assert_eq!(body["start_date_local"], "2026-03-14T18:30:00");
    assert!(
        crate::net::garmin::pull::held_garmin_ids(&engine.db)
            .unwrap()
            .contains(&GARMIN_ID)
    );
    assert_eq!(
        ingest_typed_into(&mut engine, &record).expect("again"),
        Ingested::AlreadyStored
    );
}

/// Scenario: a ride stored with a guessed wall clock, because its first
/// listing carried no local start, is listed again with its offset.
///
/// Expected behaviour: the wall clock, the stored date and the inferred mark
/// follow the listing, and a later listing with another offset leaves the
/// now-read clock alone.
#[test]
fn a_later_listing_rezones_a_row_whose_wall_clock_was_guessed() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);
    let _zone = crate::persistence::ride_zone::set_phone_zone(|_| 10 * 3_600);
    let mut first = typed(GARMIN_ID, "Gym", "strength_training");
    first.start_time_local = None;
    ingest_typed_into(&mut engine, &first).unwrap();
    let body = body_of_row(&engine, &key);
    assert_eq!(body["start_date_local"], "2026-03-15T03:30:00");
    assert_eq!(body[crate::persistence::ride_zone::INFERRED_KEY], true);

    let relisted = typed(GARMIN_ID, "Gym", "strength_training");
    assert_eq!(follow_listed_into(&mut engine, &[&relisted]), 1);

    let body = body_of_row(&engine, &key);
    assert_eq!(body["start_date_local"], "2026-03-14T18:30:00");
    assert!(
        body.get(crate::persistence::ride_zone::INFERRED_KEY)
            .is_none()
    );
    let date: i64 = engine
        .db
        .query_row(
            "SELECT date FROM activity_bodies WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(date, 1_773_509_400 + 3_600);

    let mut moved = typed(GARMIN_ID, "Gym", "strength_training");
    moved.start_time_local = Some("2026-03-14 23:00:00".into());
    assert_eq!(follow_listed_into(&mut engine, &[&moved]), 0);
    assert_eq!(
        body_of_row(&engine, &key)["start_date_local"],
        "2026-03-14T18:30:00"
    );
}

/// Scenario: a held Garmin activity is renamed and retyped on Garmin, and the
/// athlete had already renamed it in Veloq.
///
/// Expected behaviour: the sport follows Garmin, the athlete's name stays, and
/// listing it again with nothing new changes nothing. An activity the library
/// does not hold is left alone.
#[test]
fn a_listing_renames_a_held_activity_unless_the_athlete_did() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);
    ingest_typed_into(&mut engine, &typed(GARMIN_ID, "Gym", "strength_training")).unwrap();
    let other = GARMIN_ID + 1;
    ingest_typed_into(&mut engine, &typed(other, "Gym", "strength_training")).unwrap();
    engine
        .set_activity_edit(
            &key,
            &crate::persistence::activity_edits::ActivityEdit {
                name: Some("My lift".into()),
                ..Default::default()
            },
        )
        .unwrap();

    let renamed = typed(GARMIN_ID, "Pool session", "lap_swimming");
    let unheld = typed(other + 1, "Walk", "walking");
    let followed = follow_listed_into(&mut engine, &[&renamed, &unheld]);

    assert_eq!(followed, 1);
    let body = body_of_row(&engine, &key);
    assert_eq!(body["name"], "My lift");
    assert_eq!(body["type"], "Swim");
    let metrics = crate::persistence::activities::pooled::metrics_of(&engine.db, &key).unwrap();
    assert_eq!(
        (metrics.name.as_str(), metrics.sport_type.as_str()),
        ("My lift", "Swim")
    );
    assert_eq!(follow_listed_into(&mut engine, &[&renamed]), 0, "unchanged");

    let clear = crate::persistence::activity_edits::ActivityEdit::default();
    engine.set_activity_edit(&key, &clear).unwrap();
    assert_eq!(body_of_row(&engine, &key)["name"], "Pool session");
    assert_eq!(
        body_of_row(&engine, &garmin_source_key(other))["name"],
        "Gym"
    );
}

/// Scenario: a Garmin activity is linked to the copy intervals.icu serves, and
/// the athlete renames it there. Garmin's list still carries its own name.
///
/// Expected behaviour: the listing changes neither the name nor the sport,
/// since intervals.icu gave the body.
#[test]
fn a_listing_leaves_alone_a_body_intervals_serves() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);
    ingest_typed_into(&mut engine, &typed(GARMIN_ID, "Lunch Run", "running")).unwrap();
    let mut raw = body_of_row(&engine, &key);
    let sport = raw["type"].clone();
    raw["name"] = "Threshold 3x10".into();
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = ?2 WHERE activity_id = ?1",
            rusqlite::params![key, raw.to_string()],
        )
        .unwrap();
    crate::persistence::body_check::stamp(&engine.db, &key).unwrap();
    crate::persistence::ride_parts::stamp(
        &engine.db,
        &key,
        crate::persistence::ride_parts::Part::Body,
        crate::persistence::source_kind::Origin::Source(crate::persistence::SourceKind::Intervals),
        1_700_000_000,
    )
    .unwrap();

    let relisted = typed(GARMIN_ID, "Lunch Run", "cycling");
    assert_eq!(follow_listed_into(&mut engine, &[&relisted]), 0);

    let body = body_of_row(&engine, &key);
    assert_eq!(body["name"], "Threshold 3x10");
    assert_eq!(body["type"], sport);
}

/// Scenario: an original is stored, then Garmin lists it under a plainer type
/// than the file's sub-sport gave.
///
/// Expected behaviour: the stored sport stays until Garmin's own type for the
/// activity changes.
#[test]
fn a_listing_that_names_the_same_type_keeps_the_files_sport() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);
    ingest_into(&mut engine, &listed(GARMIN_ID), &outdoor_ride().to_fit()).unwrap();
    let before = body_of_row(&engine, &key)["type"].clone();

    assert_eq!(follow_listed_into(&mut engine, &[&listed(GARMIN_ID)]), 0);
    assert_eq!(body_of_row(&engine, &key)["type"], before);

    let mut retyped = listed(GARMIN_ID);
    retyped.activity_type = Some(super::super::wire::ActivityType {
        type_key: "running".into(),
    });
    super::reset_finished_batches();
    assert_eq!(follow_listed_into(&mut engine, &[&retyped]), 1);
    assert_eq!(body_of_row(&engine, &key)["type"], "Run");
    assert_eq!(
        super::finished_batches(),
        1,
        "a followed sport change works the zone times and bests out again"
    );
}

/// Scenario: a held Garmin row is stored as Other, although Garmin's list has
/// always named it HIIT, because the file's sport was unread when it was
/// stored. The list still says the same type, so nothing has changed on its
/// side. A multisport race is stored as Other on purpose.
///
/// Expected behaviour: the next listing that carries the row types it as the
/// sport the list names, and its metrics row follows. Listing it again changes
/// nothing. A multisport race stays Other.
#[test]
fn a_listing_corrects_a_row_stored_as_other_to_the_sport_it_names() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);
    let race_key = garmin_source_key(GARMIN_ID + 1);
    let circuit = typed(GARMIN_ID, "Circuit", "hiit");
    let mut race = typed(GARMIN_ID + 1, "Race", "hiit");
    race.start_time_local = Some("2026-03-15 18:30:00".into());
    race.start_time_gmt = Some("2026-03-15 17:30:00".into());
    ingest_typed_into(&mut engine, &circuit).unwrap();
    ingest_typed_into(&mut engine, &race).unwrap();
    for id in [key.as_str(), race_key.as_str()] {
        engine
            .db
            .execute(
                "UPDATE activity_bodies SET raw = json_set(raw, '$.type', 'Other')
                 WHERE activity_id = ?1",
                [id],
            )
            .unwrap();
        crate::persistence::body_check::stamp(&engine.db, id).unwrap();
    }
    engine
        .db
        .execute(
            "UPDATE ride_identity SET multisport = 1 WHERE activity_id = ?1",
            [race_key.as_str()],
        )
        .unwrap();
    assert!(crate::persistence::ride_identity::marked_multisport(&engine.db, &race_key).unwrap());

    let followed = follow_listed_into(&mut engine, &[&circuit, &race]);

    assert_eq!(followed, 1, "only the single-sport row is corrected");
    assert_eq!(
        body_of_row(&engine, &key)["type"],
        "HighIntensityIntervalTraining"
    );
    let metrics = crate::persistence::activities::pooled::metrics_of(&engine.db, &key).unwrap();
    assert_eq!(metrics.sport_type, "HighIntensityIntervalTraining");
    assert_eq!(body_of_row(&engine, &race_key)["type"], "Other");
    assert_eq!(follow_listed_into(&mut engine, &[&circuit]), 0, "settled");
}

/// Scenario: Garmin rows stored as Other hold the type key Garmin gave, and no
/// listing carries them again. One is a multisport race and one has the
/// athlete's own sport over it.
///
/// Expected behaviour: the repair types the plain row as its key names, with
/// its metrics, leaves the race Other and the athlete's sport over the other,
/// and a second run changes nothing.
#[test]
fn the_repair_types_stored_other_rows_without_a_listing() {
    let (_dir, mut engine) = engine();
    let plain = garmin_source_key(GARMIN_ID);
    let race = garmin_source_key(GARMIN_ID + 1);
    let edited = garmin_source_key(GARMIN_ID + 2);
    for (offset, day) in [(0, 14), (1, 15), (2, 16)] {
        let mut listed = typed(GARMIN_ID + offset, "Circuit", "hiit");
        listed.start_time_local = Some(format!("2026-03-{day} 18:30:00"));
        listed.start_time_gmt = Some(format!("2026-03-{day} 17:30:00"));
        ingest_typed_into(&mut engine, &listed).unwrap();
    }
    for id in [&plain, &race, &edited] {
        engine
            .db
            .execute(
                "UPDATE activity_bodies SET raw = json_set(raw, '$.type', 'Other')
                 WHERE activity_id = ?1",
                [id.as_str()],
            )
            .unwrap();
        crate::persistence::body_check::stamp(&engine.db, id).unwrap();
    }
    engine
        .db
        .execute(
            "UPDATE ride_identity SET multisport = 1 WHERE activity_id = ?1",
            [race.as_str()],
        )
        .unwrap();
    engine
        .set_activity_edit(
            &edited,
            &crate::persistence::activity_edits::ActivityEdit {
                sport: Some("Ride".into()),
                ..Default::default()
            },
        )
        .unwrap();

    assert_eq!(engine.repair_other_garmin_rows().unwrap(), 2);

    assert_eq!(
        body_of_row(&engine, &plain)["type"],
        "HighIntensityIntervalTraining"
    );
    let metrics = crate::persistence::activities::pooled::metrics_of(&engine.db, &plain).unwrap();
    assert_eq!(metrics.sport_type, "HighIntensityIntervalTraining");
    assert_eq!(body_of_row(&engine, &race)["type"], "Other");
    assert_eq!(body_of_row(&engine, &edited)["type"], "Ride");
    assert_eq!(engine.repair_other_garmin_rows().unwrap(), 0, "settled");
}

/// Scenario: a row stored as Other is corrected from its Garmin list, and the
/// athlete had already set its sport in Veloq.
///
/// Expected behaviour: the source's sport follows the list, and the athlete's
/// sport stays over it, in the row and its metrics.
#[test]
fn a_correction_leaves_the_athletes_own_sport_over_it() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);
    let circuit = typed(GARMIN_ID, "Circuit", "hiit");
    ingest_typed_into(&mut engine, &circuit).unwrap();
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = json_set(raw, '$.type', 'Other')
             WHERE activity_id = ?1",
            [key.as_str()],
        )
        .unwrap();
    crate::persistence::body_check::stamp(&engine.db, &key).unwrap();
    engine
        .set_activity_edit(
            &key,
            &crate::persistence::activity_edits::ActivityEdit {
                sport: Some("Ride".into()),
                ..Default::default()
            },
        )
        .unwrap();

    assert_eq!(follow_listed_into(&mut engine, &[&circuit]), 1);

    let edits = crate::persistence::activity_edits::of(&engine.db, &key).unwrap();
    assert_eq!(
        edits.source.sport.as_deref(),
        Some("HighIntensityIntervalTraining")
    );
    assert_eq!(body_of_row(&engine, &key)["type"], "Ride");
    let metrics = crate::persistence::activities::pooled::metrics_of(&engine.db, &key).unwrap();
    assert_eq!(metrics.sport_type, "Ride");
}

/// Scenario: Garmin's list renames an activity without changing its type.
///
/// Expected behaviour: nothing is worked out again, since no zone or best
/// depends on the name.
#[test]
fn a_followed_rename_does_not_settle_the_zones() {
    let (_dir, mut engine) = engine();
    let key = garmin_source_key(GARMIN_ID);
    ingest_typed_into(&mut engine, &typed(GARMIN_ID, "Gym", "strength_training")).unwrap();
    super::reset_finished_batches();

    let renamed = typed(GARMIN_ID, "Heavy day", "strength_training");
    assert_eq!(follow_listed_into(&mut engine, &[&renamed]), 1);

    assert_eq!(body_of_row(&engine, &key)["name"], "Heavy day");
    assert_eq!(super::finished_batches(), 0);
}

fn gym_session(record_id: &str) -> crate::persistence::health_session::HealthSession {
    let start = 1_773_509_400;
    crate::persistence::health_session::HealthSession {
        record_id: record_id.into(),
        kind: "strength_training".into(),
        start_unix: start,
        end_unix: Some(start + 2820),
        utc_offset_secs: Some(3600),
        ..Default::default()
    }
}

/// Scenario: a gym session arrives from the health store, and the same session
/// is listed as typed in on Garmin, with the same start, sport and length.
///
/// Expected behaviour: Garmin is recorded as a holder of the one row, so the
/// library knows Garmin holds it, and the session leaving the health store
/// takes its name off the row and keeps the ride, which Garmin still holds.
#[test]
fn a_typed_activity_matching_a_held_row_is_recorded_as_held_by_garmin() {
    use crate::persistence::health_session::{Removed, Stored, remove_session, store_session};
    let (_dir, mut engine) = engine();
    let health = crate::persistence::SourceKind::HealthConnect;
    let Stored::Row { key: row, .. } =
        store_session(&mut engine, health, &gym_session("rec-1")).expect("session")
    else {
        panic!("the session was not stored as a row");
    };

    let linked = ingest_typed_into(
        &mut engine,
        &typed(GARMIN_ID, "Leg day", "strength_training"),
    )
    .expect("typed");

    assert_eq!(linked, Ingested::Linked { to: row.clone() });
    assert!(
        crate::net::garmin::pull::held_garmin_ids(&engine.db)
            .unwrap()
            .contains(&GARMIN_ID),
        "Garmin's id is held"
    );
    assert_eq!(
        ingest_typed_into(
            &mut engine,
            &typed(GARMIN_ID, "Leg day", "strength_training")
        )
        .expect("again"),
        Ingested::AlreadyStored,
        "the next listing places it as held"
    );
    assert_eq!(
        remove_session(&mut engine, health, "rec-1").expect("removed"),
        Removed::Unlinked
    );
    assert!(engine.has_stored_activity(&row), "Garmin still holds it");
}
