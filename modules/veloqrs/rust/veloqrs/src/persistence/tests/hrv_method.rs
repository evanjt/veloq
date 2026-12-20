//! Scenario: a health platform writes HRV as RMSSD for most days while an
//! older day holds a figure on another scale, and an intervals.icu day may
//! already hold a value the platform must not replace.
//!
//! Expected behaviour: the trend and the correlations read the days of one
//! method, the one most days carry; a platform write fills only what a day
//! lacks; an intervals.icu HRV is RMSSD and takes the method of the HRV it
//! replaces with it.

use crate::persistence::PersistentEngine;
use crate::persistence::library_sources::FfiSourceKind;
use crate::persistence::wellness::{HealthPlatformDay, WellnessRow, pooled};

fn platform_day(date: &str, hrv: f64, method: &str) -> HealthPlatformDay {
    HealthPlatformDay {
        date: date.into(),
        hrv: Some(hrv),
        hrv_method: Some(method.into()),
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        steps: None,
    }
}

fn server_day(date: &str, hrv: Option<f64>) -> WellnessRow {
    WellnessRow {
        date: date.into(),
        ctl: Some(40.0),
        atl: Some(35.0),
        ramp_rate: None,
        hrv,
        resting_hr: Some(50.0),
        weight: Some(70.0),
        sleep_secs: Some(25_200.into()),
        sleep_score: None,
        soreness: None,
        fatigue: None,
        stress: None,
        mood: None,
        motivation: None,
        raw: None,
    }
}

fn method_of(engine: &PersistentEngine, date: &str) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT hrv_method FROM wellness WHERE date = ?",
            [date],
            |r| r.get(0),
        )
        .unwrap()
}

/// Six RMSSD mornings at 60 and one SDNN morning at 120 in the middle.
fn mixed_window() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut days: Vec<_> = (1..=7)
        .map(|d| platform_day(&format!("2026-03-0{d}"), 60.0, "rmssd"))
        .collect();
    days[3] = platform_day("2026-03-04", 120.0, "sdnn");
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &days,
        )
        .unwrap();
    engine
}

#[test]
fn the_trend_ignores_a_day_on_the_other_method() {
    let engine = mixed_window();
    let trend = engine
        .compute_hrv_trend_to(7, "2026-03-07")
        .unwrap()
        .expect("trend");
    assert_eq!(trend.data_points, 6);
    assert_eq!(trend.avg, 60.0);
}

#[test]
fn the_method_most_days_carry_is_the_one_read() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let days: Vec<_> = (1..=7)
        .map(|d| {
            let method = if d <= 2 { "rmssd" } else { "sdnn" };
            platform_day(&format!("2026-03-0{d}"), 40.0 + d as f64, method)
        })
        .collect();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &days,
        )
        .unwrap();
    let trend = engine
        .compute_hrv_trend_to(7, "2026-03-07")
        .unwrap()
        .expect("trend");
    assert_eq!(trend.data_points, 5);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn days_of_intervals_icu_are_read_together() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let rows: Vec<_> = (1..=6)
        .map(|d| server_day(&format!("2026-03-0{d}"), Some(55.0)))
        .collect();
    engine.upsert_wellness(&rows).unwrap();
    let trend = engine
        .compute_hrv_trend_to(7, "2026-03-07")
        .unwrap()
        .expect("trend");
    assert_eq!(trend.data_points, 6);
}

#[test]
fn the_correlation_days_carry_one_method_only() {
    let engine = mixed_window();
    let days =
        pooled::wellness_days_of_one_hrv_method(&engine.db, "2026-03-01", "2026-03-07").unwrap();
    let hrv: Vec<_> = days.iter().map(|d| d.hrv).collect();
    assert_eq!(hrv[3], None);
    assert_eq!(hrv.iter().flatten().count(), 6);
}

#[test]
fn a_platform_write_leaves_what_a_day_already_holds() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            server_day("2026-03-01", Some(70.0)),
            server_day("2026-03-02", None),
        ])
        .unwrap();
    let write = |date: &str| HealthPlatformDay {
        date: date.into(),
        hrv: Some(30.0),
        hrv_method: Some("rmssd".into()),
        resting_hr: Some(44.0),
        weight: Some(65.0),
        sleep_secs: Some(100.into()),
        steps: None,
    };
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[write("2026-03-01"), write("2026-03-02")],
        )
        .unwrap();

    let days = pooled::wellness_days(&engine.db, "2026-03-01", "2026-03-02").unwrap();
    assert_eq!(days[0].hrv, Some(70.0));
    assert_eq!(days[0].resting_hr, Some(50.0));
    assert_eq!(days[0].weight, Some(70.0));
    assert_eq!(days[0].sleep_secs, Some(25_200.0));
    assert_eq!(method_of(&engine, "2026-03-01").as_deref(), Some("rmssd"));
    assert_eq!(days[1].hrv, Some(30.0));
    assert_eq!(method_of(&engine, "2026-03-02").as_deref(), Some("rmssd"));
    assert_eq!(days[1].sleep_secs, Some(25_200.0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_platform_write_leaves_load_and_scores_empty() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-01", 60.0, "rmssd")],
        )
        .unwrap();
    let day = &pooled::wellness_days(&engine.db, "2026-03-01", "2026-03-01").unwrap()[0];
    assert_eq!((day.ctl, day.atl, day.sleep_score), (None, None, None));
    assert_eq!((day.soreness, day.mood), (None, None));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_server_write_replaces_the_method_with_the_hrv() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-01", 60.0, "sdnn")],
        )
        .unwrap();
    engine
        .upsert_wellness(&[server_day("2026-03-01", Some(48.0))])
        .unwrap();
    assert_eq!(method_of(&engine, "2026-03-01").as_deref(), Some("rmssd"));
}

#[test]
fn an_unrecognised_method_is_stored_as_unknown() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-01", 60.0, "RMSSD ")],
        )
        .unwrap();
    assert_eq!(method_of(&engine, "2026-03-01").as_deref(), Some("rmssd"));
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-02", 60.0, "ppg")],
        )
        .unwrap();
    assert_eq!(method_of(&engine, "2026-03-02"), None);
}

fn sleep_day(date: &str, secs: i64) -> HealthPlatformDay {
    HealthPlatformDay {
        date: date.into(),
        hrv: None,
        hrv_method: None,
        resting_hr: None,
        weight: None,
        sleep_secs: Some(secs.into()),
        steps: None,
    }
}

fn sleep_of(engine: &PersistentEngine, date: &str) -> Option<i64> {
    engine
        .db
        .query_row(
            "SELECT sleep_secs FROM wellness WHERE date = ?",
            [date],
            |r| r.get::<_, Option<f64>>(0),
        )
        .unwrap()
        .map(|s| s as i64)
}

#[test]
fn a_platform_sleep_total_is_replaced_by_the_platform_s_corrected_total() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[sleep_day("2026-03-01", 50_400)],
        )
        .unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[sleep_day("2026-03-01", 25_200)],
        )
        .unwrap();
    assert_eq!(sleep_of(&engine, "2026-03-01"), Some(25_200));
}

#[test]
fn an_intervals_icu_sleep_total_is_never_replaced_by_a_platform() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[server_day("2026-03-01", None)])
        .unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[sleep_day("2026-03-01", 10_000)],
        )
        .unwrap();
    assert_eq!(sleep_of(&engine, "2026-03-01"), Some(25_200));
}

#[test]
fn a_platform_total_replaced_by_intervals_icu_stays_intervals_icu() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[sleep_day("2026-03-01", 50_400)],
        )
        .unwrap();
    engine
        .upsert_wellness(&[server_day("2026-03-01", None)])
        .unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[sleep_day("2026-03-01", 10_000)],
        )
        .unwrap();
    assert_eq!(sleep_of(&engine, "2026-03-01"), Some(25_200));
}

fn hrv_from(engine: &PersistentEngine, date: &str) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT hrv_from FROM wellness WHERE date = ?",
            [date],
            |r| r.get(0),
        )
        .unwrap()
}

/// Scenario: intervals.icu holds no HRV for a day the health platform
/// measured, and a later refresh serves the day again, still without one.
/// Expected behaviour: the platform's HRV stays the day's HRV, with its method,
/// because each source keeps its own row and the refresh replaces only its own.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_intervals_icu_refresh_serving_no_hrv_keeps_the_platform_hrv() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[server_day("2026-03-01", None)])
        .unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-01", 38.5, "sdnn")],
        )
        .unwrap();

    engine
        .upsert_wellness(&[server_day("2026-03-01", None)])
        .unwrap();

    let day = &pooled::wellness_days(&engine.db, "2026-03-01", "2026-03-01").unwrap()[0];
    assert_eq!(day.hrv, Some(38.5), "the refresh erased the platform's HRV");
    assert_eq!(method_of(&engine, "2026-03-01").as_deref(), Some("sdnn"));
    assert_eq!(
        hrv_from(&engine, "2026-03-01").as_deref(),
        Some("apple_health")
    );
    assert_eq!(day.ctl, Some(40.0), "the served load still shows");
}

/// Scenario: a library holds intervals.icu HRV days beside Garmin HRV days.
/// Expected behaviour: each day names the source its own HRV came from, and
/// the Garmin day names no method; a day whose load Veloq computed says so.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_day_names_the_source_of_its_own_hrv() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[server_day("2026-03-01", Some(62.0))])
        .unwrap();
    engine
        .store_garmin_vitals(&[crate::net::garmin::wellness::GarminDay {
            date: "2026-03-02".into(),
            hrv: Some(48.0),
            ..Default::default()
        }])
        .unwrap();
    engine
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-03", 38.5, "sdnn")],
        )
        .unwrap();

    let days = pooled::wellness_days(&engine.db, "2026-03-01", "2026-03-03").unwrap();
    assert_eq!(days[0].hrv_source, Some(FfiSourceKind::Intervals));
    assert_eq!(days[0].hrv_method.as_deref(), Some("rmssd"));
    assert_eq!(days[0].load_source, Some(FfiSourceKind::Intervals));
    assert!(!days[0].load_computed);
    assert_eq!(days[1].hrv_source, Some(FfiSourceKind::Garmin));
    assert_eq!(days[1].hrv_method, None);
    assert_eq!(days[2].hrv_source, Some(FfiSourceKind::AppleHealth));
    assert_eq!(days[2].hrv_method.as_deref(), Some("sdnn"));
    assert_eq!(days[2].load_source, None);
}

fn connect_write(engine: &mut PersistentEngine, days: &[HealthPlatformDay]) {
    engine
        .upsert_health_platform_wellness(FfiSourceKind::HealthConnect, days)
        .unwrap();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_connect_day_outranks_an_apple_health_sdnn_day() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_health_platform_wellness(
            FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-01", 38.5, "sdnn")],
        )
        .unwrap();
    connect_write(&mut engine, &[platform_day("2026-03-01", 55.0, "rmssd")]);

    let day = &pooled::wellness_days(&engine.db, "2026-03-01", "2026-03-01").unwrap()[0];
    assert_eq!(day.hrv, Some(55.0));
    assert_eq!(day.hrv_method.as_deref(), Some("rmssd"));
    assert_eq!(day.hrv_source, Some(FfiSourceKind::HealthConnect));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn intervals_icu_and_health_connect_hrv_days_compare() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            server_day("2026-03-01", Some(62.0)),
            server_day("2026-03-02", Some(64.0)),
            server_day("2026-03-03", Some(61.0)),
        ])
        .unwrap();
    connect_write(
        &mut engine,
        &[
            platform_day("2026-03-04", 55.0, "rmssd"),
            platform_day("2026-03-05", 57.0, "rmssd"),
        ],
    );

    let days =
        pooled::wellness_days_of_one_hrv_method(&engine.db, "2026-03-01", "2026-03-05").unwrap();
    assert_eq!(days.iter().filter_map(|d| d.hrv).count(), 5);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn only_a_health_platform_writes_platform_wellness() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let days = [platform_day("2026-03-01", 55.0, "rmssd")];
    assert!(
        engine
            .upsert_health_platform_wellness(FfiSourceKind::Garmin, &days)
            .is_err()
    );
}
