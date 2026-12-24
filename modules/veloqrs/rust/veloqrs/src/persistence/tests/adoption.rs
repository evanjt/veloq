//! Scenario: a library that binned its rides' zone times on the phone meets an
//! intervals.icu account, and the first sync links some of its Garmin rides to
//! intervals.icu's copies.
//!
//! Expected behaviour: a ride intervals.icu serves shows intervals.icu's
//! numbers; a ride it does not serve keeps Veloq's zone times and no load; what
//! intervals.icu served is never touched; a stub intervals.icu answers for a
//! ride never replaces the ride's own body, whichever source holds it; a
//! library with no intervals.icu is left as it is.

use crate::fit::synthetic::{Activity, Sample, SessionTotals, Thresholds, outdoor_ride};
use crate::net::garmin::ingest::{Kept, ingest_into, prepare_file, settle};
use crate::net::garmin::wire::ListedActivity;
use crate::persistence::health_session::{HealthReading, HealthSession, Stored, store_session};
use crate::persistence::origin::{file_source_key, garmin_source_key};
use crate::persistence::{PersistentEngine, SourceKind};
use serde_json::{Value, json};
use tempfile::TempDir;

const DAY: i64 = 86_400;
const RIDES: [i64; 3] = [24_686_966_001, 24_686_966_002, 24_686_966_003];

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

/// An hour at the athlete's threshold power, `days` after the base ride.
fn hour_at_ftp(days: i64) -> Activity {
    let mut ride = outdoor_ride();
    ride.start_unix += days * DAY;
    ride.samples = (0..3600)
        .map(|at| Sample {
            at,
            position: Some((46.5 + f64::from(at) * 0.00001, 7.25)),
            power: Some(250),
            heart_rate: Some(150),
            ..Sample::default()
        })
        .collect();
    ride.totals = SessionTotals {
        elapsed_secs: Some(3600.0),
        timer_secs: Some(3600.0),
        ..SessionTotals::default()
    };
    ride.thresholds = Some(Thresholds {
        ftp: Some(250),
        threshold_hr: Some(170),
        max_hr: Some(190),
        resting_hr: Some(50),
        ..Thresholds::default()
    });
    ride
}

/// Cycling power zones as the sport settings list them, at the default
/// percents.
fn set_ride_zones(engine: &PersistentEngine) {
    engine
        .set_sport_settings(r#"[{"types":["Ride"],"power_zones":[55,75,90,105,120,150,999]}]"#)
        .unwrap();
}

/// A library of three Garmin rides on three days, each with its zone times
/// binned by Veloq against the zones the sport settings list.
fn garmin_only_library() -> (TempDir, PersistentEngine) {
    let (dir, mut engine) = engine();
    set_ride_zones(&engine);
    for (day, id) in RIDES.iter().enumerate() {
        ingest_into(
            &mut engine,
            false,
            &listed(*id),
            &hour_at_ftp(day as i64).to_fit(),
        )
        .expect("stored");
    }
    (dir, engine)
}

fn start_of(engine: &PersistentEngine, id: i64) -> String {
    let body: Value =
        serde_json::from_str(&engine.get_activity_body(&garmin_source_key(id)).unwrap()).unwrap();
    body["start_date_local"].as_str().unwrap().to_owned()
}

/// What intervals.icu serves for a ride it imported from Garmin.
fn served(engine: &PersistentEngine, upstream: &str, garmin_id: i64) -> String {
    json!({
        "id": upstream,
        "start_date_local": start_of(engine, garmin_id),
        "type": "Ride",
        "name": "Long ride",
        "moving_time": 3600,
        "elapsed_time": 3600,
        "distance": 40_000.0,
        "icu_training_load": 61.0,
        "icu_ftp": 240,
        "source": "GARMIN_CONNECT",
        "external_id": garmin_id.to_string(),
    })
    .to_string()
}

fn sync_page(engine: &mut PersistentEngine, page: &[(String, String)]) {
    engine
        .db
        .execute(
            "INSERT OR IGNORE INTO library_sources (kind, enabled, added_at)
             VALUES ('intervals', 1, 0)",
            [],
        )
        .unwrap();
    let rows: Vec<(String, i64, String)> = page
        .iter()
        .map(|(id, raw)| {
            let record: crate::net::intervals::wire::ActivityRecord =
                serde_json::from_str(raw).unwrap();
            let date =
                crate::net::sync::start_date_to_timestamp(record.start_date_local.as_deref())
                    .unwrap();
            (id.clone(), date, raw.clone())
        })
        .collect();
    let ids: Vec<String> = page.iter().map(|(id, _)| id.clone()).collect();
    let metrics = rows
        .iter()
        .map(|(id, date, raw)| crate::net::intervals::metrics_from_body(raw, *date, id).unwrap())
        .collect();
    engine
        .store_synced_activity_bodies("athlete", &rows, &ids, metrics)
        .expect("page stores");
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

#[derive(Debug, PartialEq)]
struct Figures {
    load: Option<f64>,
    /// Whose zone times the ride holds.
    mark: Option<String>,
    power_z4: Option<f64>,
}

fn figures(engine: &PersistentEngine, key: &str) -> Figures {
    engine
        .db
        .query_row(
            "SELECT training_load,
                    (SELECT origin FROM ride_parts p
                     WHERE p.activity_id = m.activity_id AND p.part = 'zones'),
                    power_z4
             FROM activity_metrics m WHERE activity_id = ?",
            [key],
            |r| {
                Ok(Figures {
                    load: r.get(0)?,
                    mark: r.get(1)?,
                    power_z4: r.get(2)?,
                })
            },
        )
        .unwrap()
}

fn body_of(engine: &PersistentEngine, key: &str) -> Value {
    serde_json::from_str(&engine.get_activity_body(key).expect("a body")).unwrap()
}

fn count(engine: &PersistentEngine, sql: &str) -> i64 {
    engine.db.query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn an_unserved_ride_keeps_veloqs_zone_times_after_a_sync_that_serves_another() {
    let (_dir, mut engine) = garmin_only_library();
    let third = garmin_source_key(RIDES[2]);
    let before = figures(&engine, &third);
    let page = [("i501".to_owned(), served(&engine, "i501", RIDES[0]))];
    sync_page(&mut engine, &page);

    let after = figures(&engine, &third);
    assert_eq!(after.load, None);
    assert_eq!(after.mark.as_deref(), Some("veloq"));
    assert_eq!(after.power_z4, before.power_z4);
    assert_eq!(after.power_z4, Some(3600.0));
}

#[test]
fn a_library_with_no_intervals_activity_keeps_every_zone_time() {
    let (_dir, engine) = garmin_only_library();

    let dropped = engine.drop_veloq_figures().unwrap();

    assert!(dropped.is_empty());
    for id in RIDES {
        assert_eq!(
            figures(&engine, &garmin_source_key(id)).mark.as_deref(),
            Some("veloq")
        );
    }
}

#[test]
fn a_second_page_drops_nothing_more() {
    let (_dir, mut engine) = garmin_only_library();
    let page = [("i501".to_owned(), served(&engine, "i501", RIDES[0]))];
    sync_page(&mut engine, &page);
    let third = garmin_source_key(RIDES[2]);
    let before = body_of(&engine, &third);
    let curves = count(&engine, "SELECT COUNT(*) FROM activity_curves");

    sync_page(&mut engine, &page);

    assert_eq!(body_of(&engine, &third), before);
    assert!(engine.drop_veloq_figures().unwrap().is_empty());
    assert_eq!(
        count(&engine, "SELECT COUNT(*) FROM activity_curves"),
        curves
    );
}

/// The row a ride is held under, by the source that stored it first.
#[derive(Debug, Clone, Copy)]
enum Source {
    Garmin,
    File,
    Phone,
    Health,
}

/// Store the hour ride as `source` holds it, and answer the key of its row.
fn own_ride(engine: &mut PersistentEngine, source: Source) -> String {
    let ride = hour_at_ftp(0);
    let fit = ride.to_fit();
    match source {
        Source::Garmin => {
            ingest_into(engine, false, &listed(RIDES[0]), &fit).expect("stored");
            garmin_source_key(RIDES[0])
        }
        Source::File => stored_as(engine, SourceKind::Files, &file_source_key(&fit), &fit),
        Source::Phone => stored_as(engine, SourceKind::Phone, "local-hour-ride", &fit),
        Source::Health => {
            let session = HealthSession {
                record_id: "hour-ride".into(),
                kind: "BIKING".into(),
                start_unix: ride.start_unix,
                end_unix: Some(ride.start_unix + 3600),
                utc_offset_secs: Some(0),
                power: vec![HealthReading {
                    start_ms: 0,
                    end_ms: Some(3_600_000),
                    value: 250.0,
                }],
                ..HealthSession::default()
            };
            match store_session(engine, SourceKind::HealthConnect, &session).expect("stored") {
                Stored::Row { key, .. } => key,
                other => panic!("a new session stores its own row: {other:?}"),
            }
        }
    }
}

fn stored_as(engine: &mut PersistentEngine, source: SourceKind, key: &str, fit: &[u8]) -> String {
    settle(
        engine,
        key,
        Kept::Table { source },
        fit,
        prepare_file(key, fit),
    )
    .expect("stored");
    key.to_owned()
}

/// What intervals.icu answers for `upstream` when it holds the ride at `key`
/// and serves nothing of it: a stub with the start and no figures.
fn stub_of(engine: &PersistentEngine, source: Source, upstream: &str, key: &str) -> String {
    let mut stub = json!({
        "id": upstream,
        "start_date_local": body_of(engine, key)["start_date_local"],
        "type": "Ride",
        "_note": "not available via the API"
    });
    if let Source::Garmin = source {
        stub["source"] = json!("GARMIN_CONNECT");
        stub["external_id"] = json!(RIDES[0].to_string());
    }
    stub.to_string()
}

#[test]
fn a_ride_intervals_holds_as_a_stub_keeps_veloqs_zone_times_and_its_own_body() {
    let cases = [
        (Source::Garmin, false),
        (Source::Garmin, true),
        (Source::File, false),
        (Source::File, true),
        (Source::Phone, false),
        (Source::Phone, true),
        (Source::Health, false),
        (Source::Health, true),
    ];
    for source in [Source::Garmin, Source::File, Source::Phone, Source::Health] {
        let (_dir, mut engine) = engine();
        set_ride_zones(&engine);
        let key = own_ride(&mut engine, source);
        let date: i64 = engine
            .db
            .query_row(
                "SELECT date FROM activity_bodies WHERE activity_id = ?1",
                [&key],
                |r| r.get(0),
            )
            .unwrap();
        let before_body = body_of(&engine, &key);
        let before = figures(&engine, &key);
        let stub = stub_of(&engine, source, "i501", &key);

        engine
            .store_activity_detail_body(&key, date, &stub)
            .expect("stored");

        let case = format!("{source:?}, detail fetch");
        assert_eq!(
            body_of(&engine, &key),
            before_body,
            "{case}: the stub does not replace the ride's own body"
        );
        assert_eq!(
            figures(&engine, &key),
            before,
            "{case}: a stub serves no figures, so Veloq's zone times stand and no load"
        );
        assert!(
            crate::persistence::activity_held_back::of(&engine.db, &key)
                .unwrap()
                .is_some(),
            "{case}: the hold is recorded"
        );
    }
    for (source, claimed) in cases {
        let (_dir, mut engine) = engine();
        set_ride_zones(&engine);
        let key = own_ride(&mut engine, source);
        if claimed {
            crate::persistence::ride_sources::hold_for_test(&engine.db, &key, "i501");
        }
        let case = format!("{source:?}, claimed: {claimed}");
        let before_body = body_of(&engine, &key);
        let before = figures(&engine, &key);

        let stub = stub_of(&engine, source, "i501", &key);
        sync_page(&mut engine, &[("i501".to_owned(), stub)]);

        assert_eq!(
            engine.intervals_id(&key).as_deref(),
            Some("i501"),
            "{case}: the stub's ride is held under its key"
        );
        assert!(
            crate::persistence::activity_held_back::of(&engine.db, &key)
                .unwrap()
                .is_some(),
            "{case}: the hold is recorded"
        );
        assert_eq!(
            body_of(&engine, &key),
            before_body,
            "{case}: the stub does not replace the ride's own body"
        );
        assert_eq!(
            figures(&engine, &key),
            before,
            "{case}: a stub serves no figures, so Veloq's zone times stand and no load"
        );
    }
}

fn wellness_day(date: &str, hrv: f64) -> crate::persistence::wellness::WellnessRow {
    crate::persistence::wellness::WellnessRow {
        date: date.to_owned(),
        ctl: None,
        atl: None,
        ramp_rate: None,
        hrv: Some(hrv),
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
    }
}

#[test]
fn a_wellness_page_with_no_activity_keeps_every_rides_zone_times() {
    let (_dir, mut engine) = garmin_only_library();

    engine
        .upsert_wellness(&[wellness_day("2025-12-01", 55.0)])
        .unwrap();

    for id in RIDES {
        assert_eq!(
            figures(&engine, &garmin_source_key(id)).mark.as_deref(),
            Some("veloq"),
            "no ride is served, so none loses its zone times"
        );
    }
    assert!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE hrv IS NOT NULL"
        ) >= 1
    );
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE ctl IS NOT NULL OR atl IS NOT NULL"
        ),
        0,
        "no day gains a load the page did not serve"
    );
}
