//! The vitals a Garmin key serves, written into the wellness days.
//!
//! Expected behaviour: a day's resting heart rate, HRV, weight and sleep are
//! set and marked as Garmin's, steps, VO2max and body fat join its stored body
//! under the names an intervals.icu body uses, and nothing else of the day
//! moves: not the fitness series Veloq folded, not its mark, not the
//! self-report. A day intervals.icu served keeps what it served.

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
    vitals_source: Option<String>,
    raw: Option<String>,
}

fn read(engine: &PersistentEngine, date: &str) -> Day {
    engine
        .db
        .query_row(
            "SELECT ctl, atl, ramp_rate, source, hrv, resting_hr, weight, sleep_secs,
                    sleep_score, soreness, vitals_source, raw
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
                    vitals_source: r.get(10)?,
                    raw: r.get(11)?,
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
    engine
        .db
        .execute(
            "INSERT INTO wellness (date, ctl, atl, ramp_rate, source, soreness)
             VALUES (?1, 61.5, 72.25, 3.5, 'veloq', 2)",
            params![date],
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
    assert_eq!(
        day.soreness,
        Some(2),
        "self-report is not Garmin's to clear"
    );
    assert_eq!(day.hrv, Some(63.0));
    assert_eq!(day.resting_hr, Some(47.0));
    assert_eq!(day.weight, Some(71.5));
    assert_eq!(day.sleep_secs, Some(27_000));
    assert_eq!(day.sleep_score, Some(81.0));
    assert_eq!(day.vitals_source.as_deref(), Some("garmin"));
    let body = body(&day);
    assert_eq!(body["steps"], 9_120.0);
    assert_eq!(body["vo2max"], 56.0);
    assert_eq!(body["bodyFat"], 14.2);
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
        crate::persistence::fitness::curves_local::is_garmin_only(&engine.db).unwrap(),
        "Garmin's vitals are not intervals.icu wellness: the library still folds its own series"
    );
}

#[test]
fn a_stored_body_keeps_its_other_keys() {
    let (_dir, mut engine) = engine();
    engine
        .db
        .execute(
            "INSERT INTO wellness (date, ctl, source, raw)
             VALUES ('2025-03-04', 40.0, 'veloq', '{\"sportInfo\":[{\"type\":\"Ride\",\"load\":80,\"source\":\"veloq\"}]}')",
            [],
        )
        .unwrap();

    engine
        .store_garmin_vitals(&[garmin_day("2025-03-04")])
        .unwrap();

    let body = body(&read(&engine, "2025-03-04"));
    assert_eq!(body["sportInfo"][0]["load"], 80);
    assert_eq!(body["steps"], 9_120.0);
}

#[test]
fn a_day_intervals_icu_served_keeps_its_vitals() {
    let (_dir, mut engine) = engine();
    engine
        .upsert_wellness(&[WellnessRow {
            date: "2025-03-04".into(),
            ctl: Some(55.0),
            atl: Some(60.0),
            ramp_rate: Some(1.0),
            hrv: Some(40.0),
            resting_hr: Some(52.0),
            weight: Some(80.0),
            sleep_secs: Some(crate::WholeNumber(25_200)),
            sleep_score: Some(70.0),
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: Some("{\"id\":\"2025-03-04\",\"hrv\":40.0,\"steps\":5000}".into()),
        }])
        .unwrap();
    let before = read(&engine, "2025-03-04");

    let written = engine
        .store_garmin_vitals(&[garmin_day("2025-03-04"), garmin_day("2025-03-05")])
        .unwrap();

    assert_eq!(written, 1, "only the day intervals.icu did not serve");
    assert_eq!(read(&engine, "2025-03-04"), before);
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
    assert!(
        body(&day).get("steps").is_none(),
        "Garmin's day as it answers now"
    );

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
    assert_eq!((day.hrv, day.vitals_source), (Some(41.0), None));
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
