//! Scenario: Garmin originals are stored in a library that has no intervals.icu
//! account, so their rows carry no training load, FTP or zone times.
//!
//! Expected behaviour: the ride's streams and the zones and FTP a source gave
//! give the row its time in each zone, stored beside the server columns and
//! marked as Veloq's; no load, intensity, normalised power, efficiency or
//! decoupling is worked out, and no day gains fitness. A row intervals.icu
//! numbers keep their numbers and the `intervals` mark, and a ride with neither
//! power nor heart rate, or with no zones given, gets nothing.

use crate::fit::synthetic::{Activity, Sample, SessionTotals, Thresholds, outdoor_ride};
use crate::net::garmin::ingest::ingest_into;
use crate::net::garmin::wire::ListedActivity;
use crate::persistence::fitness::sport_settings::{ThresholdField, record_source_threshold};
use crate::persistence::library::sources::FfiSourceKind;
use crate::persistence::origin::garmin_source_key;
use crate::persistence::ride_parts::Part;
use crate::persistence::{Origin, PersistentEngine};
use serde_json::json;
use tempfile::TempDir;

const GARMIN_ID: i64 = 24_686_966_034;

/// `value` for `field` of `sport`, as the athlete's Garmin account gives it
/// from `at`.
fn garmin_figure(
    engine: &PersistentEngine,
    sport: &str,
    field: ThresholdField,
    value: f64,
    at: i64,
) {
    record_source_threshold(&engine.db, FfiSourceKind::Garmin, sport, field, value, at).unwrap();
}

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

/// What one row of `activity_metrics` holds for these tests.
struct Row {
    load: Option<f64>,
    ftp: Option<f64>,
    /// The origin of its zones part, if it has one.
    zones: Option<String>,
    /// Seconds in power zone 4.
    power_z4: Option<f64>,
    /// Seconds in heart rate zone 3.
    hr_z3: Option<f64>,
}

fn row(engine: &PersistentEngine, key: &str) -> Row {
    engine
        .db
        .query_row(
            "SELECT training_load, ftp,
                    (SELECT origin FROM ride_parts p
                     WHERE p.activity_id = m.activity_id AND p.part = 'zones'),
                    power_z4, hr_z3
             FROM activity_metrics m WHERE activity_id = ?",
            [key],
            |r| {
                Ok(Row {
                    load: r.get(0)?,
                    ftp: r.get(1)?,
                    zones: r.get(2)?,
                    power_z4: r.get(3)?,
                    hr_z3: r.get(4)?,
                })
            },
        )
        .unwrap()
}

fn body(engine: &PersistentEngine, key: &str) -> serde_json::Value {
    serde_json::from_str(&engine.get_activity_body(key).expect("a body")).unwrap()
}

/// Cycling zones as the sport settings list them: power edges at the default
/// percents, heart rate edges in bpm, so 250 W against an FTP of 250 is zone 4
/// and 150 bpm is zone 3.
fn set_ride_zones(engine: &PersistentEngine) {
    engine
        .set_sport_settings(
            r#"[{"types":["Ride"],"power_zones":[55,75,90,105,120,150,999],"hr_zones":[114,133,152,171,190]}]"#,
        )
        .unwrap();
}

fn figures_origin(engine: &PersistentEngine, key: &str) -> Option<Origin> {
    crate::persistence::ride_parts::origin_of(&engine.db, key, Part::Figures).unwrap()
}

/// Scenario: a library with no intervals.icu stores an hour at FTP from a file
/// that carries power, heart rate and every threshold, before and after the
/// sport settings list zones, and the owed work then runs.
///
/// Expected behaviour: no load, intensity, normalised power, efficiency or
/// decoupling is worked out, in the row, the body, the record or the feed;
/// the zone times appear only against the zones set; no day holds fitness.
#[test]
fn a_ride_stored_without_an_account_gets_no_load_and_no_fitness_day() {
    for zoned in [false, true] {
        let (_dir, mut engine) = engine();
        if zoned {
            set_ride_zones(&engine);
        }
        let mut ride = hour(true, Some(250), Some(150));
        ride.thresholds = Some(thresholds());
        let key = store(&mut engine, &ride);
        engine.clear_worked_out_figures().unwrap();
        let mut attempted = std::collections::HashSet::new();
        engine.backfill_zone_times_page(&mut attempted, 10).unwrap();

        let Row {
            load,
            zones,
            power_z4,
            hr_z3,
            ..
        } = row(&engine, &key);
        assert_eq!(load, None, "zoned: {zoned}");
        assert_eq!(engine.activity_metrics[&key].training_load, None);
        assert_eq!(figures_origin(&engine, &key), None);
        let body = body(&engine, &key);
        for key in [
            "icu_training_load",
            "icu_intensity",
            "icu_weighted_avg_watts",
            "icu_efficiency_factor",
            "decoupling",
        ] {
            assert!(body.get(key).is_none(), "{key} is worked out");
        }
        let record = crate::persistence::activities::activity_record(
            &key,
            &engine.get_activity_body(&key).unwrap(),
        )
        .unwrap();
        assert_eq!(
            (
                record.training_load,
                record.intensity,
                record.efficiency_factor,
                record.decoupling
            ),
            (None, None, None, None)
        );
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
        assert!(!page.cards[0].computed_here);

        if zoned {
            assert_eq!(zones.as_deref(), Some("veloq"));
            assert_eq!((power_z4, hr_z3), (Some(3600.0), Some(3600.0)));
        } else {
            assert_eq!(zones, None);
            assert!(power_z4.unwrap_or(0.0) == 0.0 && hr_z3.unwrap_or(0.0) == 0.0);
        }
        let fitness: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM wellness
                  WHERE ctl IS NOT NULL OR atl IS NOT NULL OR ramp_rate IS NOT NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(fitness, 0, "zoned: {zoned}");
    }
}

/// Scenario: a Garmin original and the empty stub intervals.icu holds for the
/// same ride are linked, in either order. A stub carries no figures.
///
/// Expected behaviour: intervals.icu serves nothing of the ride, so the phone
/// bins its zone times and labels them as Veloq's, and works out no load.
#[test]
fn a_garmin_activity_linked_to_an_intervals_stub_has_its_zones_binned_and_no_load() {
    for stub_first in [false, true] {
        let (_dir, mut engine) = engine();
        set_ride_zones(&engine);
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
        engine.settle_zone_times(&key).unwrap();

        let Row {
            load,
            zones,
            power_z4,
            ..
        } = row(&engine, &key);
        assert_eq!(load, None);
        assert_eq!(zones.as_deref(), Some("veloq"), "stub_first={stub_first}");
        assert_eq!(power_z4, Some(3600.0));
    }
}

#[test]
fn a_ride_with_an_intervals_body_keeps_its_numbers_and_gets_the_intervals_mark() {
    let (_dir, mut engine) = engine();
    set_ride_zones(&engine);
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
    crate::persistence::fitness::ride_metrics::take_served_figures(&engine.db, &key).unwrap();

    engine.settle_zone_times(&key).unwrap();

    let Row { load, zones, .. } = row(&engine, &key);
    assert_eq!(load, Some(77.0));
    assert_eq!(zones.as_deref(), Some("intervals"));
    assert_eq!(figures_origin(&engine, &key), Some(Origin::INTERVALS));
    assert_eq!(body(&engine, &key)["icu_training_load"], 77.0);
}

#[test]
fn a_metrics_write_keeps_the_zones_mark_the_stored_body_carries() {
    let (_dir, mut engine) = engine();
    set_ride_zones(&engine);
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    assert_eq!(row(&engine, &key).zones.as_deref(), Some("veloq"));

    let raw = engine.get_activity_body(&key).unwrap();
    let date = engine.activity_metrics[&key].date;
    let page = crate::net::intervals::metrics_from_body(&raw, date, &key).unwrap();
    engine.set_activity_metrics(vec![page]).unwrap();

    assert_eq!(row(&engine, &key).zones.as_deref(), Some("veloq"));
    let marked: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM ride_parts WHERE part = 'zones' AND origin = 'veloq'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(marked, 1, "the adoption strip finds the ride by its mark");
}

#[test]
fn the_backfill_bins_a_stored_ride_once_a_source_gives_zones() {
    let (_dir, mut engine) = engine();
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    assert_eq!(row(&engine, &key).zones, None, "no zones are given yet");

    set_ride_zones(&engine);
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine.backfill_zone_times_page(&mut attempted, 10).unwrap(),
        1
    );

    let Row {
        load,
        ftp,
        zones,
        power_z4,
        ..
    } = row(&engine, &key);
    assert_eq!(load, None);
    assert_eq!(ftp, Some(250.0));
    assert_eq!(zones.as_deref(), Some("veloq"));
    assert_eq!(power_z4, Some(3600.0));
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine.backfill_zone_times_page(&mut attempted, 10).unwrap(),
        0,
        "nothing is owed on a second pass"
    );
}

/// Scenario: Garmin gave an FTP of 220 and then 250 from the first of 2026,
/// and the library holds an hour at 250 W from either side of that day.
///
/// Expected behaviour: each ride is binned against the figure in force on its
/// own date: 114 % of 220 is zone 5, 100 % of 250 is zone 4.
#[test]
fn each_ride_is_binned_against_the_ftp_in_force_on_its_date() {
    let (_dir, mut engine) = engine();
    set_ride_zones(&engine);
    let on = |id: i64, day: &str, start_unix: i64| {
        let mut listing = listed(id);
        listing.start_time_local = Some(format!("{day} 09:00:00"));
        listing.start_time_gmt = Some(format!("{day} 07:00:00"));
        let mut ride = hour(true, Some(250), Some(150));
        ride.start_unix = start_unix;
        (listing, ride)
    };
    garmin_figure(&engine, "Ride", ThresholdField::Ftp, 220.0, 0);
    garmin_figure(&engine, "Ride", ThresholdField::Ftp, 250.0, 1_767_225_600);

    let mut keys = Vec::new();
    for (id, day, start) in [
        (GARMIN_ID, "2025-06-14", 1_749_884_400),
        (GARMIN_ID + 1, "2026-03-14", 1_773_471_600),
    ] {
        let (listing, ride) = on(id, day, start);
        ingest_into(&mut engine, false, &listing, &ride.to_fit()).expect("stored");
        keys.push(garmin_source_key(id));
    }

    let zone_5 = |key: &str| -> Option<f64> {
        engine
            .db
            .query_row(
                "SELECT power_z5 FROM activity_metrics WHERE activity_id = ?",
                [key],
                |r| r.get(0),
            )
            .unwrap()
    };
    let Row {
        load: older_load,
        ftp: older_ftp,
        ..
    } = row(&engine, &keys[0]);
    assert_eq!((older_load, older_ftp), (None, Some(220.0)));
    assert_eq!(zone_5(&keys[0]), Some(3600.0));
    let Row {
        load: newer_load,
        ftp: newer_ftp,
        power_z4: newer_z4,
        ..
    } = row(&engine, &keys[1]);
    assert_eq!((newer_load, newer_ftp), (None, Some(250.0)));
    assert_eq!(newer_z4, Some(3600.0));
}

/// Seven in the morning UTC on `day`, in Unix seconds.
fn morning(day: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(7, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

/// A ride intervals.icu scored on `day` against `ftp`, stored as a sync
/// stores it.
fn served_ride(engine: &mut PersistentEngine, id: &str, day: &str, ftp: f64) {
    let local = format!("{day}T09:00:00");
    let raw = json!({
        "id": id,
        "start_date_local": local,
        "type": "Ride",
        "icu_training_load": 60,
        "icu_ftp": ftp,
    })
    .to_string();
    let date = crate::net::sync::start_date_to_timestamp(Some(local.as_str())).unwrap();
    let metrics = vec![crate::net::intervals::metrics_from_body(&raw, date, id).unwrap()];
    engine
        .store_synced_activity_bodies(
            "athlete",
            &[(id.to_string(), date, raw)],
            &[id.to_string()],
            metrics,
        )
        .expect("page stores");
}

/// Scenario: intervals.icu's sport settings give FTP 290 today, and the rides
/// it scored give 250 from 2024-06-01 and 270 from 2025-01-10. Garmin gave
/// 230 on 2023-03-14. Three watch rides intervals.icu does not hold, each an
/// hour at 230 W, fall on 2023-03-14, 2024-09-14 and 2025-06-14.
///
/// Expected behaviour: the 2023 ride is earlier than any figure intervals.icu
/// can vouch for, so Garmin's 230 answers and the hour is zone 4 (100 %). The
/// 2024 ride takes 250 from the newest ride intervals.icu scored before it,
/// and the 2025 ride, after the newest, the sport settings' 290: 79 % is
/// zone 3.
#[test]
fn a_ride_before_intervals_icu_holds_any_figure_is_binned_against_the_dated_figure() {
    let (_dir, mut engine) = engine();
    engine
        .set_sport_settings(
            r#"[{"types":["Ride"],"ftp":290,"power_zones":[55,75,90,105,120,150,999]}]"#,
        )
        .unwrap();
    served_ride(&mut engine, "i701", "2024-06-01", 250.0);
    served_ride(&mut engine, "i702", "2025-01-10", 270.0);
    garmin_figure(
        &engine,
        "Ride",
        ThresholdField::Ftp,
        230.0,
        morning("2023-03-14") - 7 * 3600,
    );

    let mut keys = Vec::new();
    for (id, day) in [
        (GARMIN_ID, "2023-03-14"),
        (GARMIN_ID + 1, "2024-09-14"),
        (GARMIN_ID + 2, "2025-06-14"),
    ] {
        let mut listing = listed(id);
        listing.start_time_local = Some(format!("{day} 09:00:00"));
        listing.start_time_gmt = Some(format!("{day} 07:00:00"));
        let mut ride = hour(true, Some(230), None);
        ride.start_unix = morning(day);
        ingest_into(&mut engine, false, &listing, &ride.to_fit()).expect("stored");
        keys.push(garmin_source_key(id));
    }

    let zones = |key: &str| -> (Option<f64>, Option<f64>, Option<f64>) {
        engine
            .db
            .query_row(
                "SELECT ftp, power_z3, power_z4 FROM activity_metrics WHERE activity_id = ?",
                [key],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
    };
    let (ftp, _, z4) = zones(&keys[0]);
    assert_eq!((ftp, z4), (Some(230.0), Some(3600.0)));
    assert_eq!(zones(&keys[1]).0, Some(250.0));
    let (ftp, z3, _) = zones(&keys[2]);
    assert_eq!((ftp, z3), (Some(290.0), Some(3600.0)));
}

/// Scenario: a library holds a stored ride and the athlete has set zones since.
///
/// Expected behaviour: the owed work started at open bins the ride on its own
/// thread with no credential, and asking again once nothing is owed starts
/// nothing.
#[test]
fn the_owed_work_at_open_bins_stored_rides_without_a_credential() {
    use crate::persistence::fitness::ride_metrics::start_backfill;
    use crate::persistence::start::FfiStartOutcome;
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ride_metrics_backfill.db");
    let key = with_persistent_engine(|engine| {
        let mut ride = hour(true, Some(250), Some(150));
        ride.thresholds = Some(thresholds());
        let key = store(engine, &ride);
        set_ride_zones(engine);
        key
    })
    .unwrap();

    crate::net::elevation_backfill::start_owed_work();

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while with_persistent_engine(|engine| row(engine, &key).zones)
        .unwrap()
        .as_deref()
        != Some("veloq")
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
    assert_eq!(
        with_persistent_engine(|engine| row(engine, &key).load).unwrap(),
        None
    );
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
fn no_lap_of_a_ride_with_an_ftp_carries_a_load_or_intensity() {
    let (_dir, mut engine) = engine();
    set_ride_zones(&engine);
    let mut ride = hour(true, Some(250), Some(150));
    three_laps(&mut ride);
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);

    let laps = laps(&engine, &key);
    assert_eq!(laps.len(), 3);
    for lap in &laps {
        assert!(lap.get("icu_training_load").is_none());
        assert!(lap.get("icu_intensity").is_none());
    }
}

/// Scenario: the sport settings list power zones with upper edges at 50, 70,
/// 85, 100, 115 and 140 % of FTP, and the library stores an hour ridden at 88 %
/// of FTP.
///
/// Expected behaviour: the hour is binned into the listed zone 4; with no zones
/// listed it is binned nowhere.
#[test]
fn a_ride_is_binned_into_the_power_zones_the_sport_settings_list() {
    let zone_seconds = |engine: &PersistentEngine, key: &str| -> (Option<f64>, Option<f64>) {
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

    let (_dir, mut unset) = engine();
    let key = store(&mut unset, &ride);
    let (z3, z4) = zone_seconds(&unset, &key);
    assert_eq!((z3.unwrap_or(0.0), z4.unwrap_or(0.0)), (0.0, 0.0));

    let (_dir, mut engine) = engine();
    engine
        .set_sport_settings(r#"[{"types":["Ride"],"power_zones":[50,70,85,100,115,140,999]}]"#)
        .unwrap();
    let key = store(&mut engine, &ride);
    assert_eq!(zone_seconds(&engine, &key), (Some(0.0), Some(3600.0)));
}

/// Scenario: the sport settings list heart rate zones in bpm for cycling, and a
/// ride holds an hour at 150 bpm.
///
/// Expected behaviour: the hour is binned by the listed bpm edges, into the
/// zone whose upper edge is the first at or above 150.
#[test]
fn a_ride_is_binned_into_the_heart_rate_zones_the_sport_settings_list() {
    let (_dir, mut engine) = engine();
    engine
        .set_sport_settings(r#"[{"types":["Ride"],"hr_zones":[110,130,150,165,180]}]"#)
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
/// Expected behaviour: the unserved ride with streams has its zones binned on
/// the phone and marked Veloq's and carries no load, the served ride keeps the
/// server's figure, nothing is owed afterwards, and the watch ride with no
/// streams carries no load either.
#[test]
fn an_unserved_ride_has_its_zones_binned_in_a_library_that_also_holds_intervals_rides() {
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

    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let binned = store(&mut engine, &ride);
    let bare_id = GARMIN_ID + 1;
    ingest_into(
        &mut engine,
        false,
        &listed(bare_id),
        &hour(true, None, None).to_fit(),
    )
    .expect("stored");
    let bare = garmin_source_key(bare_id);
    assert_eq!(row(&engine, &binned).zones, None, "no zones are given yet");

    set_ride_zones(&engine);
    assert_eq!(owed_count(&engine.db).unwrap(), 1);
    let mut attempted = std::collections::HashSet::new();
    assert_eq!(
        engine.backfill_zone_times_page(&mut attempted, 10).unwrap(),
        1
    );

    let Row {
        load,
        zones,
        power_z4,
        ..
    } = row(&engine, &binned);
    assert_eq!(load, None);
    assert_eq!(zones.as_deref(), Some("veloq"));
    assert_eq!(power_z4, Some(3600.0));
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
    assert_eq!(row(&engine, &bare).load, None);
    assert_eq!(owed_count(&engine.db).unwrap(), 0);
}

/// Scenario: a ride's zone times were binned under an older zones version and
/// stored wrong.
///
/// Expected behaviour: the re-derive pass bins it again, so the stored zone
/// times are the ones the current binning gives, and the zones take the
/// current version.
#[test]
fn a_ride_binned_under_an_older_zones_version_is_binned_again() {
    let (_dir, mut engine) = engine();
    set_ride_zones(&engine);
    let mut ride = hour(true, Some(250), Some(150));
    ride.thresholds = Some(thresholds());
    let key = store(&mut engine, &ride);
    let current = body(&engine, &key)["icu_zone_times"].clone();

    let mut stale = body(&engine, &key);
    stale["icu_zone_times"] = json!([{"id": "Z1", "secs": 3600}]);
    let date: i64 = engine
        .db
        .query_row(
            "SELECT date FROM activity_bodies WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    engine
        .restore_stored_body(&key, date, &stale.to_string(), None)
        .unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_parts SET derivation = 0
             WHERE activity_id = ?1 AND part = 'zones'",
            [&key],
        )
        .unwrap();

    crate::net::import::rebuild::rederive::rederive_all(&mut engine, 5);
    assert_eq!(body(&engine, &key)["icu_zone_times"], current);
    assert!(
        crate::persistence::ride_parts::below_current(&engine.db, "", 10)
            .unwrap()
            .is_empty()
    );
}
