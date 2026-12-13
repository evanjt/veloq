//! A record backup carries the figures the athlete set by hand, each with the
//! day it holds from, and a restore puts each back on its day. A backup made
//! before figures were dated carries them as one undated map, and a restore
//! moves that map's figures in to hold from the start of history.

use crate::persistence::PersistentEngine;
use crate::persistence::fitness::sport_settings::{
    ThresholdField, set_threshold_override, thresholds_for,
};
use crate::persistence::record_backup::collect_record_payload;
use crate::persistence::settings::settings_keys::THRESHOLD_OVERRIDES;

fn day(text: &str) -> chrono::NaiveDate {
    chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

fn at(text: &str) -> i64 {
    day(text)
        .and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp()
}

fn ftp(engine: &PersistentEngine, when: &str) -> Option<f64> {
    thresholds_for(&engine.db, "Ride", at(when))
        .ftp
        .map(|t| t.value)
}

#[test]
fn a_backup_restores_each_figure_on_the_day_it_holds_from() {
    let source = PersistentEngine::in_memory().unwrap();
    set_threshold_override(&source.db, "Ride", ThresholdField::Ftp, Some(220.0), None).unwrap();
    set_threshold_override(
        &source.db,
        "Ride",
        ThresholdField::Ftp,
        Some(250.0),
        Some(day("2026-01-01")),
    )
    .unwrap();
    set_threshold_override(
        &source.db,
        "Run",
        ThresholdField::WeightKg,
        Some(68.5),
        None,
    )
    .unwrap();
    let json = serde_json::to_string(&collect_record_payload(&source.db).unwrap()).unwrap();

    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&json).unwrap();
    assert_eq!(result.unplaced, 0);

    assert_eq!(ftp(&fresh, "2025-06-14"), Some(220.0));
    assert_eq!(ftp(&fresh, "2026-03-14"), Some(250.0));
    assert_eq!(
        thresholds_for(&fresh.db, "Ride", at("2026-03-14"))
            .weight_kg
            .map(|t| t.value),
        Some(68.5)
    );
}

#[test]
fn a_backup_from_before_the_dated_figures_restores_its_map_undated() {
    let source = PersistentEngine::in_memory().unwrap();
    source
        .db
        .execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)",
            [
                THRESHOLD_OVERRIDES,
                r#"{"Ride":{"ftp":240.0,"weight_kg":71.0}}"#,
            ],
        )
        .unwrap();
    let json = serde_json::to_string(&collect_record_payload(&source.db).unwrap()).unwrap();

    let mut fresh = PersistentEngine::in_memory().unwrap();
    fresh.restore_record_json(&json).unwrap();

    assert_eq!(ftp(&fresh, "2020-01-01"), Some(240.0));
    assert_eq!(ftp(&fresh, "2026-03-14"), Some(240.0));
    assert_eq!(
        thresholds_for(&fresh.db, "Run", at("2026-03-14"))
            .weight_kg
            .map(|t| t.value),
        Some(71.0),
        "a profile figure under a sport moves to the athlete"
    );
    assert_eq!(
        crate::persistence::settings::setting_from(&fresh.db, THRESHOLD_OVERRIDES).unwrap(),
        None
    );
}

#[test]
fn a_backup_restores_the_zones_the_athlete_set() {
    use crate::FfiZoneSource;
    use crate::persistence::fitness::sport_settings::SportSettings;
    use crate::persistence::fitness::zone_settings::{ZoneKind, set_zones, zone_bounds};
    let source = PersistentEngine::in_memory().unwrap();
    set_zones(
        &source.db,
        "Ride",
        ZoneKind::Power,
        Some(&[50.0, 70.0, 85.0, 100.0, 115.0, 140.0]),
    )
    .unwrap();
    set_zones(
        &source.db,
        "Run",
        ZoneKind::HeartRate,
        Some(&[130.0, 150.0, 165.0, 178.0]),
    )
    .unwrap();
    set_zones(
        &source.db,
        "Run",
        ZoneKind::Pace,
        Some(&[80.0, 90.0, 100.0, 999.0]),
    )
    .unwrap();
    let json = serde_json::to_string(&collect_record_payload(&source.db).unwrap()).unwrap();

    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&json).unwrap();
    assert_eq!(result.unplaced, 0);

    let settings = SportSettings::read(&fresh.db);
    let pace = zone_bounds(&fresh.db, &settings, "Run", ZoneKind::Pace);
    assert_eq!(pace.source, FfiZoneSource::Athlete);
    assert_eq!(pace.upper, vec![80.0, 90.0, 100.0, 999.0]);
    let power = zone_bounds(&fresh.db, &settings, "Ride", ZoneKind::Power);
    assert_eq!(power.source, FfiZoneSource::Athlete);
    assert_eq!(
        power.upper,
        vec![50.0, 70.0, 85.0, 100.0, 115.0, 140.0, 999.0]
    );
    let hr = zone_bounds(&fresh.db, &settings, "Run", ZoneKind::HeartRate);
    assert_eq!(hr.source, FfiZoneSource::Athlete);
    assert_eq!(hr.upper, vec![130.0, 150.0, 165.0, 178.0]);
    assert_eq!(
        zone_bounds(&fresh.db, &settings, "Run", ZoneKind::Power).source,
        FfiZoneSource::Default
    );
}
