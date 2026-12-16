//! The vitals a Garmin key serves, stored as Garmin's own wellness days.
//!
//! Expected behaviour: a day's resting heart rate, HRV, weight, sleep, steps,
//! VO2max and body fat are kept as Garmin gave them, and the day shows each
//! group from the first source that holds it: what intervals.icu served ahead
//! of Garmin, Garmin ahead of a health platform, and the fitness series Veloq
//! folded where no source gives a load. Garmin's figures never enter the
//! served body.

use super::*;
use crate::net::garmin::wellness::GarminDay;
use crate::persistence::PersistentEngine;
use rusqlite::params;
use tempfile::TempDir;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let engine =
        PersistentEngine::new(dir.path().join("wellness_vitals.db").to_str().unwrap()).unwrap();
    (dir, engine)
}

fn garmin_day(date: &str) -> GarminDay {
    GarminDay {
        date: date.to_string(),
        resting_hr: Some(47.0),
        hrv: Some(63.0),
        sleep_secs: Some(27_000.0),
        sleep_score: Some(81.0),
        weight_kg: Some(71.5),
        body_fat: Some(14.2),
        vo2max: Some(56.0),
        steps: Some(9_120.0),
    }
}

#[derive(Debug, PartialEq)]
struct Day {
    ctl: Option<f64>,
    atl: Option<f64>,
    ramp_rate: Option<f64>,
    source: Option<String>,
    hrv: Option<f64>,
    resting_hr: Option<f64>,
    weight: Option<f64>,
    sleep_secs: Option<i64>,
    sleep_score: Option<f64>,
    soreness: Option<i32>,
    raw: Option<String>,
    steps: Option<f64>,
    vo2max: Option<f64>,
    body_fat: Option<f64>,
}

fn read(engine: &PersistentEngine, date: &str) -> Day {
    engine
        .db
        .query_row(
            "SELECT ctl, atl, ramp_rate, source, hrv, resting_hr, weight, sleep_secs,
                    sleep_score, soreness, raw, steps, vo2max, body_fat
               FROM wellness WHERE date = ?1",
            params![date],
            |r| {
                Ok(Day {
                    ctl: r.get(0)?,
                    atl: r.get(1)?,
                    ramp_rate: r.get(2)?,
                    source: r.get(3)?,
                    hrv: r.get(4)?,
                    resting_hr: r.get(5)?,
                    weight: r.get(6)?,
                    sleep_secs: r.get(7)?,
                    sleep_score: r.get(8)?,
                    soreness: r.get(9)?,
                    raw: r.get(10)?,
                    steps: r.get(11)?,
                    vo2max: r.get(12)?,
                    body_fat: r.get(13)?,
                })
            },
        )
        .unwrap()
}

fn body(day: &Day) -> serde_json::Value {
    serde_json::from_str(day.raw.as_deref().expect("a body")).unwrap()
}

/// A day the fitness series Veloq folds has written, as it writes one.
fn folded_day(engine: &PersistentEngine, date: &str) {
    crate::persistence::wellness_store::write_computed_days(
        &engine.db,
        &[(
            date.to_string(),
            crate::persistence::wellness_store::Computed::Load {
                ctl: 61.5,
                atl: 72.25,
                ramp_rate: 3.5,
            },
        )],
    )
    .unwrap();
}

#[test]
fn the_vitals_fill_a_folded_day_and_leave_its_fitness_series_and_mark() {
    let (_dir, mut engine) = engine();
    folded_day(&engine, "2025-03-04");

    let written = engine
        .store_garmin_vitals(&[garmin_day("2025-03-04")])
        .unwrap();

    assert_eq!(written, 1);
    let day = read(&engine, "2025-03-04");
    assert_eq!(
        (day.ctl, day.atl, day.ramp_rate, day.source.as_deref()),
        (Some(61.5), Some(72.25), Some(3.5), Some("veloq")),
        "the fitness series and its mark are the engine's own"
    );
    assert_eq!(day.hrv, Some(63.0));
    assert_eq!(day.resting_hr, Some(47.0));
    assert_eq!(day.weight, Some(71.5));
    assert_eq!(day.sleep_secs, Some(27_000));
    assert_eq!(day.sleep_score, Some(81.0));
    assert_eq!(
        (day.steps, day.vo2max, day.body_fat),
        (Some(9_120.0), Some(56.0), Some(14.2))
    );
    assert_eq!(day.raw, None, "Garmin's figures are not a served body");
}

#[test]
fn a_day_with_no_row_is_inserted_and_the_folded_series_still_fills_it() {
    let (_dir, mut engine) = engine();

    engine
        .store_garmin_vitals(&[garmin_day("2025-03-04")])
        .unwrap();

    let day = read(&engine, "2025-03-04");
    assert_eq!(day.hrv, Some(63.0));
    assert_eq!((day.ctl, day.source), (None, None));
    assert!(
        crate::persistence::fitness::curves_local::holds_no_server_figures(&engine.db).unwrap(),
        "Garmin's vitals are not intervals.icu wellness: the library still folds its own series"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn garmins_figures_stay_out_of_the_body_veloqs_eftp_sits_in() {
    let (_dir, mut engine) = engine();
    crate::persistence::wellness_store::write_computed_days(
        &engine.db,
        &[(
            "2025-03-04".to_string(),
            crate::persistence::wellness_store::Computed::Eftp(251.0),
        )],
    )
    .unwrap();

    engine
        .store_garmin_vitals(&[garmin_day("2025-03-04")])
        .unwrap();

    let day = read(&engine, "2025-03-04");
    let body = body(&day);
    assert_eq!(body["sportInfo"][0]["eftp"], 251.0);
    assert!(body.get("steps").is_none(), "{body}");
    assert_eq!(day.steps, Some(9_120.0));
}

fn served_day(date: &str, hrv: Option<f64>, raw: Option<&str>) -> WellnessRow {
    WellnessRow {
        date: date.into(),
        ctl: Some(55.0),
        atl: Some(60.0),
        ramp_rate: Some(1.0),
        hrv,
        resting_hr: Some(52.0),
        weight: Some(80.0),
        sleep_secs: Some(crate::WholeNumber(25_200)),
        sleep_score: Some(70.0),
        soreness: Some(1),
        fatigue: None,
        stress: None,
        mood: None,
        motivation: None,
        raw: raw.map(str::to_string),
    }
}

#[test]
fn a_day_intervals_icu_served_keeps_its_vitals() {
    let (_dir, mut engine) = engine();
    engine
        .upsert_wellness(&[served_day(
            "2025-03-04",
            Some(40.0),
            Some("{\"id\":\"2025-03-04\",\"hrv\":40.0,\"steps\":5000}"),
        )])
        .unwrap();
    let before = read(&engine, "2025-03-04");

    engine
        .store_garmin_vitals(&[garmin_day("2025-03-04"), garmin_day("2025-03-05")])
        .unwrap();

    let after = read(&engine, "2025-03-04");
    assert_eq!(
        Day {
            vo2max: before.vo2max,
            body_fat: before.body_fat,
            ..after
        },
        before,
        "every group intervals.icu served shows as served"
    );
    let after = read(&engine, "2025-03-04");
    assert_eq!(
        after.steps,
        Some(5_000.0),
        "intervals.icu's steps come first"
    );
    assert_eq!(
        (after.vo2max, after.body_fat),
        (Some(56.0), Some(14.2)),
        "a figure intervals.icu did not serve comes from Garmin"
    );
    assert_eq!(read(&engine, "2025-03-05").hrv, Some(63.0));
}

#[test]
fn a_day_garmin_filled_is_filled_again_and_intervals_icu_takes_it_over() {
    let (_dir, mut engine) = engine();
    engine
        .store_garmin_vitals(&[garmin_day("2025-03-04")])
        .unwrap();
    let mut later = garmin_day("2025-03-04");
    later.hrv = Some(66.0);
    later.steps = None;

    engine.store_garmin_vitals(&[later]).unwrap();
    let day = read(&engine, "2025-03-04");
    assert_eq!(day.hrv, Some(66.0));
    assert_eq!(day.steps, None, "Garmin's day as it answers now");

    engine
        .upsert_wellness(&[WellnessRow {
            date: "2025-03-04".into(),
            ctl: None,
            atl: None,
            ramp_rate: None,
            hrv: Some(41.0),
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
    let day = read(&engine, "2025-03-04");
    assert_eq!(day.hrv, Some(41.0));
    assert_eq!(
        day.resting_hr,
        Some(47.0),
        "Garmin still gives what intervals.icu does not"
    );
}

#[test]
fn a_day_garmin_filled_is_not_a_day_the_intervals_icu_sync_holds() {
    let (_dir, mut engine) = engine();
    engine
        .store_garmin_vitals(&[garmin_day("2025-03-04")])
        .unwrap();

    let held = pooled::dates_between(&engine.db, "2025-03-01", "2025-03-31").unwrap();

    assert!(
        held.is_empty(),
        "a connected intervals.icu account is asked for the day: {held:?}"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn non_finite_figures_and_an_empty_batch_write_nothing() {
    let (_dir, mut engine) = engine();
    assert_eq!(engine.store_garmin_vitals(&[]).unwrap(), 0);
    let mut odd = garmin_day("2025-03-04");
    odd.hrv = Some(f64::NAN);
    odd.weight_kg = Some(f64::INFINITY);

    engine.store_garmin_vitals(&[odd]).unwrap();

    let day = read(&engine, "2025-03-04");
    assert_eq!((day.hrv, day.weight), (None, None));
    assert_eq!(day.resting_hr, Some(47.0));
}

/// Scenario: a health platform measured a day's HRV as SDNN, then a Garmin key
/// serves its own HRV for the same day.
/// Expected behaviour: the day shows Garmin's HRV, which names no method, and
/// never the platform's SDNN under Garmin's figure.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn garmin_over_an_sdnn_day_never_resolves_sdnn() {
    let (_dir, mut engine) = engine();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[HealthPlatformDay {
                date: "2025-03-04".into(),
                hrv: Some(41.0),
                hrv_method: Some("sdnn".into()),
                resting_hr: None,
                weight: None,
                sleep_secs: None,
            }],
        )
        .unwrap();

    engine
        .store_garmin_vitals(&[garmin_day("2025-03-04")])
        .unwrap();

    let (hrv, method): (Option<f64>, Option<String>) = engine
        .db
        .query_row(
            "SELECT hrv, hrv_method FROM wellness WHERE date = '2025-03-04'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(hrv, Some(63.0));
    assert_eq!(method, None, "Garmin's HRV under the platform's method");
}
