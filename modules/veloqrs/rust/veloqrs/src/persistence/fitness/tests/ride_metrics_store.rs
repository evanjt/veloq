//! Scenario: Garmin originals are stored in a library that has no intervals.icu
//! account, so their rows carry no training load, FTP or zone times.
//!
//! Expected behaviour: the ride's streams and the athlete's thresholds give the
//! row its load, intensity, normalised power, zone seconds, efficiency factor
//! and decoupling, stored beside the server columns and marked as Veloq's. A
//! row intervals.icu numbers keep their numbers and the `intervals` mark, and a
//! ride with neither power nor heart rate gets nothing.

use crate::fit::synthetic::{Activity, Sample, SessionTotals, Thresholds, outdoor_ride};
use crate::net::garmin::ingest::{Kept, ingest_into, prepare_file, settle};
use crate::net::garmin::wire::ListedActivity;
use crate::persistence::fitness::sport_settings::{ThresholdField, set_threshold_override};
use crate::persistence::origin::garmin_source_key;
use crate::persistence::ride_parts::Part;
use crate::persistence::{Origin, PersistentEngine};
use serde_json::json;
use tempfile::TempDir;

const GARMIN_ID: i64 = 24_686_966_034;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

fn listed(id: i64) -> ListedActivity {
    serde_json::from_value(json!({
        "activityId": id,
        "activityName": "Long ride",
        "startTimeLocal": "2026-03-14 09:00:00",
        "startTimeGMT": "2026-03-14 07:00:00",
        "activityType": {"typeKey": "cycling"},
        "duration": 3600.0,
        "elapsedDuration": 3600.0,
        "distance": 1.0
    }))
    .unwrap()
}

fn sample(at: u32, tracked: bool, power: Option<u16>, heart_rate: Option<u8>) -> Sample {
    Sample {
        at,
        position: tracked.then(|| (46.5 + f64::from(at) * 0.00001, 7.25)),
        power,
        heart_rate,
        ..Sample::default()
    }
}

/// An hour of riding at 1 Hz.
fn hour(tracked: bool, power: Option<u16>, heart_rate: Option<u8>) -> Activity {
    let mut ride = outdoor_ride();
    ride.samples = (0..3600)
        .map(|at| sample(at, tracked, power, heart_rate))
        .collect();
    ride.totals = SessionTotals {
        elapsed_secs: Some(3600.0),
        timer_secs: Some(3600.0),
        ..SessionTotals::default()
    };
    ride
}

fn thresholds() -> Thresholds {
    Thresholds {
        ftp: Some(250),
        threshold_hr: Some(170),
        max_hr: Some(190),
        resting_hr: Some(50),
        ..Thresholds::default()
    }
}

fn store(engine: &mut PersistentEngine, ride: &Activity) -> String {
    ingest_into(engine, false, &listed(GARMIN_ID), &ride.to_fit()).expect("stored");
    garmin_source_key(GARMIN_ID)
}

fn sync_stub(engine: &mut PersistentEngine) {
    let raw = json!({
        "id": "i500",
        "start_date_local": "2026-03-14T09:00:00",
        "type": "Ride",
        "source": "GARMIN_CONNECT",
        "external_id": GARMIN_ID.to_string(),
        "_note": "not available via the API"
    })
    .to_string();
    let date = crate::net::sync::start_date_to_timestamp(Some("2026-03-14T09:00:00")).unwrap();
    let metrics = vec![crate::net::intervals::metrics_from_body(&raw, date, "i500").unwrap()];
    engine
        .store_synced_activity_bodies(
            "athlete",
            &[("i500".to_string(), date, raw)],
            &["i500".to_string()],
            metrics,
        )
        .expect("page stores");
}

fn row(
    engine: &PersistentEngine,
    key: &str,
) -> (Option<f64>, Option<f64>, Option<String>, f64, f64) {
    engine
        .db
        .query_row(
            "SELECT training_load, ftp,
                    (SELECT origin FROM ride_parts p
                     WHERE p.activity_id = m.activity_id AND p.part = 'figures'),
                    power_z4, hr_z4
             FROM activity_metrics m WHERE activity_id = ?",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .unwrap()
}

fn body(engine: &PersistentEngine, key: &str) -> serde_json::Value {
    serde_json::from_str(&engine.get_activity_body(key).expect("a body")).unwrap()
}

fn near(got: Option<f64>, want: f64) {
    let got = got.expect("a figure");
    assert!((got - want).abs() < 0.5, "{got} != {want}");
}

#[test]
fn an_hour_at_ftp_stored_without_an_account_gets_a_hundred_load_marked_as_veloqs() {
    for tracked in [true, false] {
        let (_dir, mut engine) = engine();
        let mut ride = hour(tracked, Some(250), Some(150));
        ride.thresholds = Some(thresholds());
        let key = store(&mut engine, &ride);

        let (load, ftp, source, power_z4, _) = row(&engine, &key);
        near(load, 100.0);
        assert_eq!(ftp, Some(250.0));
        assert_eq!(source.as_deref(), Some("veloq"), "tracked: {tracked}");
        assert_eq!(power_z4, 3600.0);
        near(engine.activity_metrics[&key].training_load, 100.0);

        let body = body(&engine, &key);
        near(body["icu_training_load"].as_f64(), 100.0);
        near(body["icu_intensity"].as_f64(), 100.0);
        near(body["icu_weighted_avg_watts"].as_f64(), 250.0);
        assert!(body.get("metrics_source").is_none());

        let record = crate::persistence::activities::activity_record(
            &key,
            &engine.get_activity_body(&key).unwrap(),
        )
        .unwrap();
        near(record.training_load, 100.0);
        near(record.intensity, 100.0);
        near(record.efficiency_factor, 250.0 / 150.0);
        near(record.decoupling, 0.0);
        let page = engine
            .feed_cards(&crate::FfiActivityBodiesQuery {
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
            })
            .unwrap();
        assert!(page.cards[0].computed_here);
        assert_eq!(page.cards[0].figures_origin, None);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_heart_rate_only_gets_a_heart_rate_load_and_no_intensity() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, None, Some(170));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);

    let (load, ftp, source, _, hr_z4) = row(&engine, &key);
    near(load, 100.0);
    assert_eq!(ftp, None, "no FTP was used");
    assert_eq!(source.as_deref(), Some("veloq"));
    assert_eq!(
        hr_z4, 3600.0,
        "170 bpm is in the fourth band of a 190 bpm max"
    );
    let body = body(&engine, &key);
    assert!(body.get("icu_intensity").is_none());
    assert!(body.get("icu_weighted_avg_watts").is_none());
}

/// Scenario: a ride with a heart rate stream in a library with no account, no
/// file profile and no figure set.
///
/// Expected behaviour: the ride is scored by heart rate against Veloq's
/// estimates (its own peak as max, 0.87 of that as threshold, resting 60) and
/// binned into heart rate zones.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_heart_rate_ride_with_no_figure_anywhere_is_scored_against_the_estimates() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, None, Some(170));
    ride.totals.max_heart_rate = Some(170);
    let key = store(&mut engine, &ride);

    let (load, ftp, source, _, _) = row(&engine, &key);
    assert!(load.is_some_and(|l| l > 0.0), "no load: {load:?}");
    let binned: f64 = engine
        .db
        .query_row(
            "SELECT hr_z1 + hr_z2 + hr_z3 + hr_z4 + hr_z5 + hr_z6 + hr_z7
             FROM activity_metrics WHERE activity_id = ?",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(ftp, None);
    assert_eq!(source.as_deref(), Some("veloq"));
    assert_eq!(
        binned, 3600.0,
        "every second is binned into a heart rate zone"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_neither_power_nor_heart_rate_gets_no_figures_and_no_mark() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, None, None);
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);

    let (load, ftp, source, power_z4, _) = row(&engine, &key);
    assert_eq!((load, ftp, source, power_z4), (None, None, None, 0.0));
    assert!(body(&engine, &key).get("icu_training_load").is_none());
}

/// Scenario: a Garmin original and the empty stub intervals.icu holds for the
/// same ride are linked, in either order. A stub carries no figures.
///
/// Expected behaviour: intervals.icu serves nothing of the ride, so the phone
/// scores it and labels the figures as Veloq's.
#[test]
fn a_garmin_activity_linked_to_an_intervals_stub_is_scored_and_labelled_as_veloqs() {
    for stub_first in [false, true] {
        let (_dir, mut engine) = engine();
        let mut ride = hour(true, Some(250), Some(150));
        ride.thresholds = Some(thresholds());
        crate::persistence::library_sources::add(
            &engine.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
            None,
            None,
            1,
        )
        .unwrap();
        let key = if stub_first {
            sync_stub(&mut engine);
            store(&mut engine, &ride)
        } else {
            let key = store(&mut engine, &ride);
            sync_stub(&mut engine);
            key
        };
        assert_eq!(engine.intervals_id(&key).as_deref(), Some("i500"));

        assert!(
            !crate::persistence::ride_sources::served_figures(&engine.db, &key).unwrap(),
            "stub_first={stub_first}: a stub serves no figures"
        );
        engine.settle_ride_metrics(&key).unwrap();

        let (load, _, source, _, _) = row(&engine, &key);
        near(load, 100.0);
        assert_eq!(source.as_deref(), Some("veloq"), "stub_first={stub_first}");
    }
}

#[test]
fn a_ride_with_an_intervals_body_keeps_its_numbers_and_gets_the_intervals_mark() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    // intervals.icu then serves its own figures for the row.
    let mut served = body(&engine, &key);
    served["icu_training_load"] = json!(77.0);
    let date = engine.activity_metrics[&key].date;
    engine
        .upsert_activity_bodies_with_metrics(&[(key.clone(), date, served.to_string())])
        .unwrap();

    engine.settle_ride_metrics(&key).unwrap();

    let (load, _, source, _, _) = row(&engine, &key);
    assert_eq!(load, Some(77.0));
    assert_eq!(source.as_deref(), Some("intervals"));
    assert_eq!(body(&engine, &key)["icu_training_load"], 77.0);
}

/// Scenario: an imported file is scored on the phone, and intervals.icu later
/// serves a load for the ride.
///
/// Expected behaviour: the figures and zones are known as Veloq's until the
/// served load is settled on the row, and as intervals.icu's from then on.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_imported_rides_figures_name_who_scored_them() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let file = ride.to_fit();
    let key = crate::persistence::origin::file_source_key(&file);
    settle(
        &mut engine,
        &key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        &file,
        prepare_file(&key, &file),
    )
    .expect("imported");
    let origins = |engine: &PersistentEngine| -> Vec<(String, String)> {
        engine
            .db
            .prepare(
                "SELECT part, origin FROM ride_parts
                 WHERE activity_id = ?1 AND part IN ('figures', 'series', 'zones') ORDER BY part",
            )
            .unwrap()
            .query_map([&key], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let named = |figures: &str| {
        vec![
            ("figures".to_string(), figures.to_string()),
            ("series".to_string(), "files".to_string()),
            ("zones".to_string(), figures.to_string()),
        ]
    };

    engine.settle_ride_metrics(&key).unwrap();
    assert_eq!(origins(&engine), named("veloq"));

    let mut served = body(&engine, &key);
    served["icu_training_load"] = json!(77.0);
    let date = engine.activity_metrics[&key].date;
    engine
        .upsert_activity_bodies(&[(key.clone(), date, served.to_string())])
        .unwrap();
    engine.settle_ride_metrics(&key).unwrap();
    assert_eq!(origins(&engine), named("intervals"));
}

#[test]
fn a_metrics_write_keeps_the_mark_the_stored_body_carries() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    assert_eq!(row(&engine, &key).2.as_deref(), Some("veloq"));

    let raw = engine.get_activity_body(&key).unwrap();
    let date = engine.activity_metrics[&key].date;
    let page = crate::net::intervals::metrics_from_body(&raw, date, &key).unwrap();
    engine.set_activity_metrics(vec![page]).unwrap();

    assert_eq!(row(&engine, &key).2.as_deref(), Some("veloq"));
    let marked: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM ride_parts WHERE part = 'figures' AND origin = 'veloq'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(marked, 1, "the adoption strip finds the ride by its mark");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_served_body_with_a_load_reads_as_intervals_and_a_bare_one_as_nobodys() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    let mut served = body(&engine, &key);
    let date = engine.activity_metrics[&key].date;
    let write = |engine: &mut PersistentEngine, served: &serde_json::Value| {
        engine
            .upsert_activity_bodies_with_metrics(&[(key.clone(), date, served.to_string())])
            .unwrap();
        row(engine, &key).2
    };
    assert_eq!(write(&mut engine, &served).as_deref(), Some("intervals"));
    served.as_object_mut().unwrap().remove("icu_training_load");
    assert_eq!(write(&mut engine, &served), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn settling_a_scored_ride_again_changes_nothing() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    let before = (row(&engine, &key), body(&engine, &key));

    engine.settle_ride_metrics(&key).unwrap();

    assert_eq!((row(&engine, &key), body(&engine, &key)), before);
}

#[test]
fn the_backfill_scores_a_stored_ride_once_the_athlete_has_set_the_threshold() {
    let (_dir, mut engine) = engine();
    let ride = hour(true, Some(250), Some(150));
    let key = store(&mut engine, &ride);
    let unjudged = row(&engine, &key);
    assert_eq!(
        (unjudged.0, unjudged.1),
        (None, None),
        "no FTP is known yet"
    );

    set_threshold_override(&engine.db, "Ride", ThresholdField::Ftp, Some(250.0), None).unwrap();
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        1
    );

    let (load, ftp, source, _, _) = row(&engine, &key);
    near(load, 100.0);
    assert_eq!(ftp, Some(250.0));
    assert_eq!(source.as_deref(), Some("veloq"));
    // Nothing is owed on a second pass, and a ride the thresholds still cannot
    // score is not written again.
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        0
    );
}

/// Scenario: a library with no account or file profile holds a ride with power
/// and a daily eFTP of 250 from before it, and no figure set anywhere.
///
/// Expected behaviour: the backfill scores the ride against the estimate, and
/// marks the body's FTP as an estimate.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_no_figure_set_is_scored_against_the_stored_eftp_and_marked_as_estimated() {
    let (_dir, mut engine) = engine();
    let ride = hour(true, Some(250), Some(150));
    let key = store(&mut engine, &ride);
    assert_eq!(row(&engine, &key).0, None, "no FTP is known yet");

    engine
        .db
        .execute(
            "INSERT INTO wellness (date, raw) VALUES ('2026-03-01', ?)",
            [r#"{"sportInfo":[{"type":"Ride","eftp":250}]}"#],
        )
        .unwrap();
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        1
    );

    let (load, ftp, source, _, _) = row(&engine, &key);
    near(load, 100.0);
    assert_eq!(ftp, Some(250.0));
    assert_eq!(source.as_deref(), Some("veloq"));
    assert_eq!(body(&engine, &key)["veloq_ftp_basis"], "estimate");
}

/// Scenario: a ride with power was scored against an estimated FTP of 300,
/// then the athlete sets FTP 250 from the start of history. A second ride was
/// scored against a hand-set 240, and a later dated figure does not cover it.
///
/// Expected behaviour: a pass that includes estimates scores the first ride
/// again against 250 and drops the estimate mark. A second pass rewrites
/// nothing, and the ride scored against a set figure keeps its load.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_scored_against_an_estimate_is_scored_again_when_the_athlete_sets_the_figure() {
    let (_dir, mut engine) = engine();
    let key = store(&mut engine, &hour(true, Some(250), Some(150)));
    engine
        .db
        .execute(
            "INSERT INTO wellness (date, raw) VALUES ('2026-03-01', ?)",
            [r#"{"sportInfo":[{"type":"Ride","eftp":300}]}"#],
        )
        .unwrap();
    let mut attempted = std::collections::HashSet::new();
    engine
        .backfill_ride_metrics_page(&mut attempted, 10)
        .unwrap();
    let (load, ftp, ..) = row(&engine, &key);
    near(load, 100.0 * (250.0_f64 / 300.0).powi(2));
    assert_eq!(ftp, Some(300.0));
    assert_eq!(body(&engine, &key)["veloq_ftp_basis"], "estimate");

    let mut other_listing = listed(GARMIN_ID + 1);
    other_listing.start_time_local = Some("2026-05-15 09:00:00".into());
    other_listing.start_time_gmt = Some("2026-05-15 07:00:00".into());
    let mut set_ride = hour(true, Some(250), Some(150));
    set_ride.start_unix = 1_778_828_400;
    set_threshold_override(
        &engine.db,
        "Ride",
        ThresholdField::Ftp,
        Some(240.0),
        Some(chrono::NaiveDate::from_ymd_opt(2026, 5, 1).unwrap()),
    )
    .unwrap();
    ingest_into(&mut engine, false, &other_listing, &set_ride.to_fit()).expect("stored");
    let set_key = garmin_source_key(GARMIN_ID + 1);
    let set_before = (row(&engine, &set_key), body(&engine, &set_key));
    assert_eq!(set_before.0.1, Some(240.0));

    set_threshold_override(&engine.db, "Ride", ThresholdField::Ftp, Some(250.0), None).unwrap();
    let mut attempted = std::collections::HashSet::new();
    engine
        .backfill_ride_metrics_page_with(&mut attempted, 10, true)
        .unwrap();
    let (load, ftp, source, ..) = row(&engine, &key);
    near(load, 100.0);
    assert_eq!(ftp, Some(250.0));
    assert_eq!(source.as_deref(), Some("veloq"));
    assert!(body(&engine, &key).get("veloq_ftp_basis").is_none());
    near(engine.activity_metrics[&key].training_load, 100.0);
    assert_eq!(
        (row(&engine, &set_key), body(&engine, &set_key)),
        set_before
    );

    let settled = (row(&engine, &key), body(&engine, &key));
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page_with(&mut attempted, 10, true)
            .unwrap(),
        0,
        "nothing is owed once the mark is gone"
    );
    assert_eq!((row(&engine, &key), body(&engine, &key)), settled);
}

/// Scenario: the athlete held an FTP of 220 and set 250 from the first of
/// 2026, and the library holds a ride from either side of that day.
///
/// Expected behaviour: each ride is scored against the figure in force on its
/// own date, so the later figure leaves the older ride's load where it was.
#[test]
fn each_ride_is_scored_against_the_ftp_in_force_on_its_date() {
    let (_dir, mut engine) = engine();
    let on = |id: i64, day: &str, start_unix: i64| {
        let mut listing = listed(id);
        listing.start_time_local = Some(format!("{day} 09:00:00"));
        listing.start_time_gmt = Some(format!("{day} 07:00:00"));
        let mut ride = hour(true, Some(250), Some(150));
        ride.start_unix = start_unix;
        (listing, ride)
    };
    let date = |text: &str| chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap();
    set_threshold_override(&engine.db, "Ride", ThresholdField::Ftp, Some(220.0), None).unwrap();
    set_threshold_override(
        &engine.db,
        "Ride",
        ThresholdField::Ftp,
        Some(250.0),
        Some(date("2026-01-01")),
    )
    .unwrap();

    let mut keys = Vec::new();
    for (id, day, start) in [
        (GARMIN_ID, "2025-06-14", 1_749_884_400),
        (GARMIN_ID + 1, "2026-03-14", 1_773_471_600),
    ] {
        let (listing, ride) = on(id, day, start);
        ingest_into(&mut engine, false, &listing, &ride.to_fit()).expect("stored");
        keys.push(garmin_source_key(id));
    }

    let (older_load, older_ftp, ..) = row(&engine, &keys[0]);
    assert_eq!(older_ftp, Some(220.0));
    near(older_load, 100.0 * (250.0_f64 / 220.0).powi(2));
    let (newer_load, newer_ftp, ..) = row(&engine, &keys[1]);
    assert_eq!(newer_ftp, Some(250.0));
    near(newer_load, 100.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_backfill_leaves_a_ride_without_streams_alone() {
    let (_dir, mut engine) = engine();
    let mut empty = hour(true, None, None);
    empty.thresholds = Some(thresholds());
    store(&mut engine, &empty);
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        0
    );
}

/// Scenario: the phone recorded two rides in a library with no account. One is
/// still waiting for its upload, and the other has been answered by one, so it
/// now carries an intervals.icu id.
///
/// Expected behaviour: the backfill scores the recording that is still waiting
/// as it scores a Garmin original, marked as Veloq's, and a second pass scores
/// nothing. The answered recording is not owed and keeps no figures.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_backfill_scores_an_unuploaded_recording_as_it_scores_an_import() {
    let (_dir, mut engine) = engine();
    let pending = "local-0000000000000001";
    let uploaded = "local-0000000000000002";
    for key in [pending, uploaded] {
        let fit = hour(true, Some(250), Some(150)).to_fit();
        settle(
            &mut engine,
            key,
            Kept::Nowhere {
                source: crate::persistence::SourceKind::Phone,
            },
            &fit,
            prepare_file(key, &fit),
        )
        .unwrap();
    }
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        None,
        0,
    )
    .unwrap();
    engine.record_upload(uploaded, "i900000001").unwrap();
    set_threshold_override(&engine.db, "Ride", ThresholdField::Ftp, Some(250.0), None).unwrap();

    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        1
    );

    let (load, ftp, source, _, _) = row(&engine, pending);
    near(load, 100.0);
    assert_eq!(ftp, Some(250.0));
    assert_eq!(source.as_deref(), Some("veloq"));
    assert_eq!(row(&engine, uploaded).0, None);

    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        0
    );
}

/// Scenario: a library holds a stored ride and the athlete has set an FTP since.
///
/// Expected behaviour: the owed work started at open scores the ride on its own
/// thread with no credential, and asking again once nothing is owed starts
/// nothing.
#[test]
fn the_owed_work_at_open_scores_stored_rides_without_a_credential() {
    use crate::persistence::fitness::ride_metrics::start_backfill;
    use crate::persistence::start::FfiStartOutcome;
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ride_metrics_backfill.db");
    let key = with_persistent_engine(|engine| {
        let key = store(engine, &hour(true, Some(250), Some(150)));
        set_threshold_override(&engine.db, "Ride", ThresholdField::Ftp, Some(250.0), None).unwrap();
        key
    })
    .unwrap();

    crate::net::elevation_backfill::start_owed_work();

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while with_persistent_engine(|engine| row(engine, &key).2)
        .unwrap()
        .as_deref()
        != Some("veloq")
        || with_persistent_engine(|engine| row(engine, &key).0)
            .unwrap()
            .is_none()
    {
        assert!(
            std::time::Instant::now() < deadline,
            "the pass never finished"
        );
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    while start_backfill() == FfiStartOutcome::Busy {
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert_eq!(start_backfill(), FfiStartOutcome::NotOwed);
}

/// Scenario: a run with a speed stream and no heart rate, too short for its
/// own pace curve to fit a critical speed, in a library that holds no
/// threshold pace.
///
/// Expected behaviour: it is not scored until the athlete sets one.
#[test]
fn a_run_with_speed_only_is_scored_once_the_athlete_sets_a_threshold_pace() {
    const SECS: usize = 400;
    let (_dir, mut engine) = engine();
    let mut run = hour(true, None, None);
    run.sport = 1;
    run.sub_sport = 0;
    run.samples.truncate(SECS);
    run.totals.elapsed_secs = Some(SECS as f64);
    run.totals.timer_secs = Some(SECS as f64);
    for s in &mut run.samples {
        s.speed = Some(3.5);
    }
    let mut listing = listed(GARMIN_ID);
    listing.activity_type = serde_json::from_value(json!({"typeKey": "running"})).unwrap();
    ingest_into(&mut engine, false, &listing, &run.to_fit()).expect("stored");
    let key = garmin_source_key(GARMIN_ID);
    assert_eq!(row(&engine, &key).0, None, "no threshold pace is known yet");

    set_threshold_override(
        &engine.db,
        "Run",
        ThresholdField::ThresholdPace,
        Some(3.5),
        None,
    )
    .unwrap();
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        1
    );

    let (load, _, source, _, _) = row(&engine, &key);
    near(load, 100.0 * SECS as f64 / 3600.0);
    assert_eq!(source.as_deref(), Some("veloq"));
    assert_eq!(body(&engine, &key).get("icu_intensity"), None);
}

/// Scenario: a run with a speed stream and no heart rate sits in a library
/// that holds no threshold pace anywhere, and its own stored pace curve fits a
/// critical speed of 3.5 m/s.
///
/// Expected behaviour: it is scored by pace against that estimate as it is
/// stored, since its figures are kept as its streams are written.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_with_speed_only_is_scored_against_the_critical_speed_when_no_pace_is_set() {
    let (_dir, mut engine) = engine();
    let mut run = hour(true, None, None);
    run.sport = 1;
    run.sub_sport = 0;
    for s in &mut run.samples {
        s.speed = Some(3.5);
    }
    let mut listing = listed(GARMIN_ID);
    listing.activity_type = serde_json::from_value(json!({"typeKey": "running"})).unwrap();
    ingest_into(&mut engine, false, &listing, &run.to_fit()).expect("stored");
    let key = garmin_source_key(GARMIN_ID);

    let (load, _, source, _, _) = row(&engine, &key);
    near(load, 100.0);
    assert_eq!(source.as_deref(), Some("veloq"));
}

/// An hour of swimming at 1 Hz, the FIT sport number for swimming.
fn swim(heart_rate: Option<u8>, speed: f64) -> Activity {
    let mut swim = hour(true, None, heart_rate);
    swim.sport = 5;
    swim.sub_sport = 0;
    for s in &mut swim.samples {
        s.speed = Some(speed);
    }
    swim
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_swim_with_speed_only_is_scored_once_the_athlete_sets_a_swim_threshold_pace() {
    let (_dir, mut engine) = engine();
    let swim = swim(None, 3.5);
    ingest_into(&mut engine, false, &listed(GARMIN_ID), &swim.to_fit()).expect("stored");
    let key = garmin_source_key(GARMIN_ID);
    assert_eq!(
        row(&engine, &key).0,
        None,
        "no swim threshold pace is known yet"
    );

    set_threshold_override(
        &engine.db,
        "Swim",
        ThresholdField::ThresholdPace,
        Some(3.5),
        None,
    )
    .unwrap();
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        1
    );

    let (load, _, source, _, _) = row(&engine, &key);
    near(load, 100.0);
    assert_eq!(source.as_deref(), Some("veloq"));
    assert_eq!(body(&engine, &key).get("icu_intensity"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_swim_with_heart_rate_is_scored_by_heart_rate_even_with_a_swim_threshold_pace_set() {
    let (_dir, mut engine) = engine();
    set_threshold_override(
        &engine.db,
        "Swim",
        ThresholdField::ThresholdPace,
        Some(3.5),
        None,
    )
    .unwrap();
    let mut swim = swim(Some(170), 2.0);
    swim.thresholds = Some(thresholds());
    let key = store(&mut engine, &swim);

    // At threshold heart rate the load is a hundred. Speed 2.0 m/s against a
    // 3.5 m/s threshold would be about 33 by pace.
    near(row(&engine, &key).0, 100.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_swim_with_no_set_threshold_pace_gets_no_load_from_a_run_pace() {
    let (_dir, mut engine) = engine();
    set_threshold_override(
        &engine.db,
        "Run",
        ThresholdField::ThresholdPace,
        Some(3.5),
        None,
    )
    .unwrap();
    let key = store(&mut engine, &swim(None, 3.5));

    assert_eq!(row(&engine, &key).0, None);
    assert!(body(&engine, &key).get("icu_training_load").is_none());
}

fn three_laps(ride: &mut Activity) {
    ride.laps = [0u32, 1200, 2400]
        .into_iter()
        .map(|start| crate::fit::synthetic::Lap {
            start,
            elapsed_secs: 1200.0,
            timer_secs: Some(1200.0),
            ..Default::default()
        })
        .collect();
}

fn laps(engine: &PersistentEngine, key: &str) -> Vec<serde_json::Value> {
    let raw = engine.get_interval_body(key).unwrap().expect("a lap body");
    serde_json::from_str::<serde_json::Value>(&raw).unwrap()["icu_intervals"]
        .as_array()
        .unwrap()
        .clone()
}

#[test]
fn each_lap_of_a_ride_with_an_ftp_carries_a_load_and_intensity_that_sum_to_the_rides() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    three_laps(&mut ride);
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);

    let laps = laps(&engine, &key);
    assert_eq!(laps.len(), 3);
    let mut total = 0.0;
    for lap in &laps {
        near(lap["icu_intensity"].as_f64(), 100.0);
        total += lap["icu_training_load"].as_f64().expect("a lap load");
    }
    let ride_load = body(&engine, &key)["icu_training_load"].as_f64().unwrap();
    assert!((total - ride_load).abs() < 1.0, "{total} vs {ride_load}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn laps_of_a_ride_with_no_thresholds_carry_no_load() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    three_laps(&mut ride);
    let key = store(&mut engine, &ride);

    let laps = laps(&engine, &key);
    assert_eq!(laps.len(), 3);
    for lap in &laps {
        assert!(lap.get("icu_training_load").is_none());
        assert!(lap.get("icu_intensity").is_none());
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_lap_with_heart_rate_only_carries_a_load_and_no_intensity() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, None, Some(170));
    three_laps(&mut ride);
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);

    for lap in laps(&engine, &key) {
        assert!(lap["icu_training_load"].as_f64().unwrap() > 0.0);
        assert!(lap.get("icu_intensity").is_none());
    }
}

/// Scenario: a library with no intervals.icu account sets its own power zones,
/// with upper edges at 50, 70, 85, 100, 115 and 140 % of FTP, and stores an
/// hour ridden at 88 % of FTP.
///
/// Expected behaviour: the hour is binned into the athlete's zone 4, where the
/// default bands would put it in zone 3.
#[test]
fn a_ride_is_binned_into_the_power_zones_the_athlete_set() {
    use crate::persistence::fitness::zone_settings::{ZoneKind, set_zones};
    let zone_seconds = |engine: &PersistentEngine, key: &str| -> (f64, f64) {
        engine
            .db
            .query_row(
                "SELECT power_z3, power_z4 FROM activity_metrics WHERE activity_id = ?",
                [key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
    };
    let mut ride = hour(true, Some(220), Some(150));
    ride.thresholds = Some(thresholds());

    let (_dir, mut defaults) = engine();
    let key = store(&mut defaults, &ride);
    assert_eq!(zone_seconds(&defaults, &key), (3600.0, 0.0));

    let (_dir, mut engine) = engine();
    set_zones(
        &engine.db,
        "Ride",
        ZoneKind::Power,
        Some(&[50.0, 70.0, 85.0, 100.0, 115.0, 140.0]),
    )
    .unwrap();
    let key = store(&mut engine, &ride);
    assert_eq!(zone_seconds(&engine, &key), (0.0, 3600.0));
}

/// Scenario: the athlete sets heart rate zones in bpm for cycling, and a ride
/// holds an hour at 150 bpm.
///
/// Expected behaviour: the hour is binned by the athlete's bpm edges, into the
/// zone whose upper edge is the first at or above 150.
#[test]
fn a_ride_is_binned_into_the_heart_rate_zones_the_athlete_set() {
    use crate::persistence::fitness::zone_settings::{ZoneKind, set_zones};
    let (_dir, mut engine) = engine();
    set_zones(
        &engine.db,
        "Ride",
        ZoneKind::HeartRate,
        Some(&[110.0, 130.0, 150.0, 165.0, 180.0]),
    )
    .unwrap();
    let mut ride = hour(true, Some(220), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    let (z3, z4): (f64, f64) = engine
        .db
        .query_row(
            "SELECT hr_z3, hr_z4 FROM activity_metrics WHERE activity_id = ?",
            [&key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((z3, z4), (3600.0, 0.0));
}

/// Scenario: a library holds one ride intervals.icu serves with its own load,
/// a watch ride with power streams that it does not serve, and a watch ride
/// with no streams at all.
///
/// Expected behaviour: the unserved ride with streams is scored on the phone
/// and marked Veloq's, the served ride keeps the server's figure, nothing is
/// owed afterwards, and only the ride with no streams stays outside the
/// figures.
#[test]
fn an_unserved_ride_is_scored_in_a_library_that_also_holds_intervals_rides() {
    use crate::persistence::fitness::curves_local::imports_outside_server_figures;
    use crate::persistence::fitness::ride_metrics::owed_count;

    let (_dir, mut engine) = engine();
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng,
                                     max_lng, start_date, name, distance_meters, duration_secs)
             VALUES ('i1', 'Ride', 0, 0, 0, 0, 1700000000, 'Served', 0, 0)",
            [],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i1", "i1");
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type,
                                           training_load)
             VALUES ('i1', 'Served', 1700000000, 0, 0, 0, 0, 'Ride', 77.0)",
            [],
        )
        .unwrap();

    crate::persistence::ride_parts::stamp(&engine.db, "i1", Part::Figures, Origin::INTERVALS, 0)
        .unwrap();

    let scored = store(&mut engine, &hour(true, Some(250), Some(150)));
    let bare_id = GARMIN_ID + 1;
    ingest_into(
        &mut engine,
        false,
        &listed(bare_id),
        &hour(true, None, None).to_fit(),
    )
    .expect("stored");
    let bare = garmin_source_key(bare_id);
    assert_eq!(row(&engine, &scored).0, None, "no FTP is known yet");
    assert_eq!(imports_outside_server_figures(&engine.db).unwrap(), 2);

    set_threshold_override(&engine.db, "Ride", ThresholdField::Ftp, Some(250.0), None).unwrap();
    assert_eq!(owed_count(&engine.db).unwrap(), 1);
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine
            .backfill_ride_metrics_page(&mut attempted, 10)
            .unwrap(),
        1
    );

    let (load, _, source, power_z4, _) = row(&engine, &scored);
    near(load, 100.0);
    assert_eq!(source.as_deref(), Some("veloq"));
    assert_eq!(power_z4, 3600.0);
    let served: (Option<f64>, Option<String>) = engine
        .db
        .query_row(
            "SELECT training_load,
                    (SELECT origin FROM ride_parts p
                     WHERE p.activity_id = m.activity_id AND p.part = 'figures')
             FROM activity_metrics m WHERE activity_id = 'i1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(served, (Some(77.0), Some("intervals".to_string())));
    assert_eq!(row(&engine, &bare).0, None);
    assert_eq!(owed_count(&engine.db).unwrap(), 0);
    assert_eq!(imports_outside_server_figures(&engine.db).unwrap(), 1);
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

/// Scenario: a stored ride whose threshold is set after it is stored, opened
/// with the screens listening for the engine to say what moved.
///
/// Expected behaviour: the pass announces that activities were stored once it
/// has scored the ride, and asking again with nothing owed starts nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ride_pass_announces_the_rides_it_scored() {
    use crate::observer::{recorder::Recorder, set_observer};
    use crate::persistence::fitness::ride_metrics::start_backfill;
    use crate::persistence::start::FfiStartOutcome;
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ride_metrics_announce.db");
    with_persistent_engine(|engine| {
        store(engine, &hour(true, Some(250), Some(150)));
        set_threshold_override(&engine.db, "Ride", ThresholdField::Ftp, Some(250.0), None).unwrap();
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

/// Scenario: a stored ride with no threshold anywhere, so the pass tries it and
/// has no figure to score.
///
/// Expected behaviour: the pass scores nothing and announces nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_pass_that_scores_nothing_announces_nothing() {
    use crate::observer::{recorder::Recorder, set_observer};
    use crate::persistence::fitness::ride_metrics::start_backfill;
    use crate::persistence::start::FfiStartOutcome;
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ride_metrics_silent.db");
    with_persistent_engine(|engine| {
        store(engine, &hour(true, None, Some(150)));
    })
    .unwrap();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    assert_eq!(start_backfill(), FfiStartOutcome::Started);
    wait_until_idle(&super::RUNNING);
    assert_eq!(recorder.count("activities_stored"), 0);
    set_observer(None);
}

/// Scenario: a ride stored with no account holds an hour at 185 bpm and 220 W,
/// scored under the default zones.
///
/// Expected behaviour: the body carries the edges the times were binned
/// against, so the ride screen draws the same bands: every scored second is
/// drawn, in as many bands as there are stored slots, and the power chart has
/// bands. Both edge keys are cleared with the times.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_scored_ride_stores_the_zone_edges_its_times_were_binned_against() {
    use crate::persistence::screens::{activity_hr_zones_from, activity_power_zones};
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(220), Some(185));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);

    let stored = body(&engine, &key);
    let slots = stored["icu_hr_zone_times"].as_array().unwrap().len();
    let hr = activity_hr_zones_from(&engine.db, &key);
    assert_eq!(hr.len(), slots);
    assert_eq!(hr.iter().map(|b| b.seconds).sum::<f64>(), 3600.0);
    assert_eq!(hr.last().map(|b| b.seconds), Some(3600.0));

    let raw = engine.get_activity_body(&key);
    let power = activity_power_zones(raw.as_deref()).expect("power bands");
    assert_eq!(power.iter().map(|b| b.seconds).sum::<f64>(), 3600.0);
    assert_eq!(power[2].seconds, 3600.0);

    // Both keys are cleared with the times, by a re-score and by adoption.
    for key in ["icu_hr_zones", "icu_power_zones"] {
        assert!(super::BODY_KEYS.contains(&key), "{key}");
    }
}

/// Scenario: intervals.icu's body for a ride arrives carrying a key that once
/// named who scored it.
///
/// Expected behaviour: the figures are intervals.icu's.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_served_body_with_a_stray_mark_key_reads_as_intervals() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    let mut served = body(&engine, &key);
    served["icu_training_load"] = json!(77.0);
    served["metrics_source"] = json!("veloq");
    let date = engine.activity_metrics[&key].date;

    engine
        .upsert_activity_bodies_with_metrics(&[(key.clone(), date, served.to_string())])
        .unwrap();

    assert_eq!(figures_origin(&engine, &key), Some(Origin::INTERVALS));
}

/// Scenario: a library holding a ride the phone scored before who scored it
/// moved to the parts table.
///
/// Expected behaviour: after the open the ride is still owed no scoring, its
/// load counts as Veloq's share, and neither the row nor the body carries the
/// old mark.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_upgrade_keeps_a_ride_the_phone_scored_as_veloqs() {
    use rusqlite_migration::{M, Migrations};
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let scripts = PersistentEngine::migration_scripts();
    let parts_table = include_str!("../../../migrations/m20261216_054331_ride_parts.sql");
    let upto = scripts.iter().position(|s| *s == parts_table).unwrap();
    {
        let mut conn = rusqlite::Connection::open(&path).unwrap();
        Migrations::new(scripts[..upto].iter().copied().map(M::up).collect())
            .to_latest(&mut conn)
            .unwrap();
        conn.execute_batch(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES ('src-file-a', 'Ride', 0, 0, 0, 0, 1700000000, 'a', 0, 0);
             INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type,
                                           training_load, metrics_source)
             VALUES ('src-file-a', 'a', 1700000000, 0, 0, 0, 0, 'Ride', 60.0, 'veloq');
             INSERT INTO activity_bodies (activity_id, date, raw)
             VALUES ('src-file-a', 1700000000,
                     '{\"icu_training_load\":60.0,\"metrics_source\":\"veloq\"}');
             INSERT INTO activity_streams (activity_id, kind, data, sample_count, updated_at)
             VALUES ('src-file-a', 'heartrate', x'00', 1, 0);",
        )
        .unwrap();
    }

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    // A day intervals.icu served, so the ride counts as a share of its figures.
    engine
        .upsert_wellness(&[crate::persistence::wellness::WellnessRow {
            date: "2023-11-14".to_owned(),
            ctl: Some(50.0),
            atl: Some(40.0),
            ramp_rate: Some(0.0),
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: None,
        }])
        .unwrap();

    assert_eq!(figures_origin(&engine, "src-file-a"), Some(Origin::Veloq));
    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(&engine.db).unwrap(),
        0
    );
    assert_eq!(
        crate::persistence::fitness::fitness_series::rides_in_share(&engine.db).unwrap(),
        1
    );
    assert!(body(&engine, "src-file-a").get("metrics_source").is_none());
    let columns: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM pragma_table_info('activity_metrics')
             WHERE name = 'metrics_source'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(columns, 0);
}

fn figures_origin(engine: &PersistentEngine, key: &str) -> Option<Origin> {
    crate::persistence::ride_parts::origin_of(&engine.db, key, Part::Figures).unwrap()
}
