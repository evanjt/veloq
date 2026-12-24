//! Scenario: a health platform writes HRV as RMSSD for most days while an
//! older day holds a figure on another scale, and an intervals.icu day may
//! already hold a value the platform must not replace.
//!
//! Expected behaviour: the trend and the correlations read the days of one
//! method, the one most days carry; a platform write fills only what a day
//! lacks; an intervals.icu HRV is RMSSD and takes the method of the HRV it
//! replaces with it.

use crate::persistence::PersistentEngine;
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

/// Scenario: intervals.icu is connected and first in the order, while every
/// HRV day in the window came from a health platform.
///
/// Expected behaviour: the trend names the platform that gave the days, not
/// the first connected source.
#[test]
fn the_trend_names_the_sources_of_the_days_it_used() {
    use crate::persistence::library_sources::FfiSourceKind;
    let mut engine = PersistentEngine::in_memory().unwrap();
    crate::persistence::library::sources::add(
        &engine.db,
        FfiSourceKind::Intervals,
        Some(crate::persistence::library::sources::FfiSourceScheme::PersonalKey),
        None,
        100,
    )
    .unwrap();
    let days: Vec<_> = (1..=7)
        .map(|d| platform_day(&format!("2026-03-0{d}"), 60.0, "rmssd"))
        .collect();
    engine
        .upsert_health_platform_wellness(FfiSourceKind::AppleHealth, &days)
        .unwrap();
    let trend = engine
        .compute_hrv_trend_to(7, "2026-03-07")
        .unwrap()
        .expect("trend");
    assert_eq!(trend.sources, vec![FfiSourceKind::AppleHealth]);
    assert_eq!(trend.method.as_deref(), Some("rmssd"));
}

#[test]
fn the_summary_names_the_source_of_the_latest_hrv() {
    use crate::persistence::library_sources::FfiSourceKind;
    let mut engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(engine.wellness_summary().hrv_source, None);

    engine
        .upsert_health_platform_wellness(
            FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-01", 40.0, "sdnn")],
        )
        .unwrap();
    assert_eq!(
        engine.wellness_summary().hrv_source,
        Some(FfiSourceKind::AppleHealth)
    );

    // A newer day with no HRV leaves the newest reading's source standing.
    engine
        .upsert_wellness(&[server_day("2026-03-02", None)])
        .unwrap();
    assert_eq!(
        engine.wellness_summary().hrv_source,
        Some(FfiSourceKind::AppleHealth)
    );

    engine
        .upsert_wellness(&[server_day("2026-03-03", Some(60.0))])
        .unwrap();
    assert_eq!(
        engine.wellness_summary().hrv_source,
        Some(FfiSourceKind::Intervals)
    );
}

/// Scenario: thirty RMSSD days from one source, then days from a source that
/// names no method, which the athlete moved to.
///
/// Expected behaviour: the summary shows the newest HRV, not an older one the
/// longer history outvotes it for, and draws no arrow while no earlier day of
/// its method stands inside the baseline window. Once earlier days of the new
/// method stand there, the baseline is one of them.
#[test]
fn the_summary_shows_the_newest_hrv_after_a_change_of_method() {
    use crate::persistence::library_sources::FfiSourceKind;
    let mut engine = PersistentEngine::in_memory().unwrap();
    let old: Vec<_> = (1..=30)
        .map(|d| platform_day(&format!("2026-03-{d:02}"), 60.0, "rmssd"))
        .collect();
    engine
        .upsert_health_platform_wellness(FfiSourceKind::AppleHealth, &old)
        .unwrap();
    engine
        .upsert_health_platform_wellness(
            FfiSourceKind::AppleHealth,
            &[platform_day("2026-03-31", 80.0, "unknown")],
        )
        .unwrap();
    assert_eq!(method_of(&engine, "2026-03-31"), None);

    let summary = engine.wellness_summary();
    assert_eq!(summary.hrv, Some(80.0));
    assert_eq!(summary.hrv_trend, None);
    assert_eq!(summary.hrv_previous, None);
    assert_eq!(summary.hrv_basis.map(|b| b.population), Some(0));

    let more: Vec<_> = ["2026-04-01", "2026-04-02", "2026-04-03"]
        .iter()
        .map(|d| platform_day(d, 90.0, "unknown"))
        .collect();
    engine
        .upsert_health_platform_wellness(FfiSourceKind::AppleHealth, &more)
        .unwrap();
    let summary = engine.wellness_summary();
    assert_eq!(summary.hrv, Some(90.0));
    assert_eq!(summary.hrv_previous, Some(90.0));
    assert_eq!(summary.hrv_basis.map(|b| b.population), Some(3));
}

/// Scenario: a sync wrote loads for three days after the last vitals, and
/// then for a week more, so the newest row carries none of them.
///
/// Expected behaviour: each vital names the day it was read from, so a surface
/// can say "yesterday", and a vital more than three days behind the newest row
/// is withheld rather than shown as if it were today's.
#[test]
fn a_vital_names_its_day_and_is_withheld_when_too_old() {
    let epoch = |d: &str| crate::persistence::wellness::date_epoch(d);
    let mut engine = PersistentEngine::in_memory().unwrap();
    let loads_only = |date: &str| WellnessRow {
        hrv: None,
        resting_hr: None,
        weight: None,
        ..server_day(date, None)
    };
    engine
        .upsert_wellness(&[
            server_day("2026-03-01", Some(60.0)),
            loads_only("2026-03-02"),
            loads_only("2026-03-04"),
        ])
        .unwrap();

    let summary = engine.wellness_summary();
    assert_eq!(summary.hrv, Some(60.0), "three days behind still shows");
    assert_eq!(summary.hrv_date, Some(epoch("2026-03-01")));
    assert_eq!(summary.rhr_date, Some(epoch("2026-03-01")));
    assert_eq!(summary.weight_date, Some(epoch("2026-03-01")));

    engine.upsert_wellness(&[loads_only("2026-03-05")]).unwrap();
    let summary = engine.wellness_summary();
    assert_eq!(summary.hrv, None, "four days behind is withheld");
    assert_eq!(summary.rhr, None);
    assert_eq!(summary.weight, None);
    assert_eq!(summary.hrv_date, None);
    assert_eq!(summary.rhr_date, None);
    assert_eq!(summary.weight_date, None);
    assert_eq!(summary.hrv_trend, None);
    assert_eq!(summary.hrv_previous, None);
}
