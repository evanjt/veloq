//! Scenario: a sport's zone bounds can come from the athlete, the sport
//! settings intervals.icu holds, or Veloq's defaults.
//!
//! Expected behaviour: the athlete's own answer first, the sport settings
//! next and the defaults last; a list that cannot be binned by is refused and
//! changes nothing; clearing hands the sport back to what answered before.

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::fitness::sport_settings::{ThresholdField, set_threshold_override};

fn with_sport_settings(engine: &PersistentEngine) {
    engine
        .set_sport_settings(
            r#"[{"types":["Ride"],"hr_zones":[120,140,155,170,185],"power_zones":[55,75,999]}]"#,
        )
        .unwrap();
}

fn bounds(engine: &PersistentEngine, sport: &str, kind: ZoneKind) -> ZoneBounds {
    zone_bounds(&engine.db, &SportSettings::read(&engine.db), sport, kind)
}

#[test]
fn the_athletes_bounds_answer_before_the_sport_settings_and_the_defaults() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(
        bounds(&engine, "Ride", ZoneKind::Power),
        ZoneBounds {
            upper: DEFAULT_POWER_ZONE_PERCENTS.to_vec(),
            source: FfiZoneSource::Default,
        }
    );

    with_sport_settings(&engine);
    assert_eq!(
        bounds(&engine, "Ride", ZoneKind::Power),
        ZoneBounds {
            upper: vec![55.0, 75.0, 999.0],
            source: FfiZoneSource::SportSettings,
        }
    );

    set_zones(
        &engine.db,
        "Ride",
        ZoneKind::Power,
        Some(&[50.0, 70.0, 85.0, 100.0, 115.0, 140.0]),
    )
    .unwrap();
    let mine = ZoneBounds {
        upper: vec![50.0, 70.0, 85.0, 100.0, 115.0, 140.0, 999.0],
        source: FfiZoneSource::Athlete,
    };
    assert_eq!(bounds(&engine, "Ride", ZoneKind::Power), mine);
    assert_eq!(
        bounds(&engine, "GravelRide", ZoneKind::Power),
        mine,
        "a sport of the same family shares the athlete's bounds"
    );
    assert_eq!(
        bounds(&engine, "Ride", ZoneKind::HeartRate).source,
        FfiZoneSource::SportSettings,
        "setting one kind leaves the other where it was"
    );

    set_zones(&engine.db, "Ride", ZoneKind::Power, None).unwrap();
    assert_eq!(
        bounds(&engine, "Ride", ZoneKind::Power).source,
        FfiZoneSource::SportSettings
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_list_that_cannot_be_binned_by_is_refused_and_changes_nothing() {
    let engine = PersistentEngine::in_memory().unwrap();
    set_zones(
        &engine.db,
        "Run",
        ZoneKind::HeartRate,
        Some(&[130.0, 150.0]),
    )
    .unwrap();
    for refused in [
        &[][..],
        &[150.0, 130.0][..],
        &[130.0, 130.0][..],
        &[0.0, 130.0][..],
        &[-5.0][..],
        &[f64::NAN][..],
        &[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0][..],
    ] {
        assert!(
            set_zones(&engine.db, "Run", ZoneKind::HeartRate, Some(refused)).is_err(),
            "{refused:?}"
        );
    }
    assert_eq!(
        bounds(&engine, "Run", ZoneKind::HeartRate).upper,
        vec![130.0, 150.0]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_backup_row_with_an_unknown_kind_or_bad_bounds_is_not_placed() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert!(!place_zone_row(&engine.db, "Ride", "cadence", "[80, 90]", 1).unwrap());
    assert!(!place_zone_row(&engine.db, "Ride", "power", "[90, 80]", 1).unwrap());
    assert!(!place_zone_row(&engine.db, "Ride", "power", "not json", 1).unwrap());
    assert!(place_zone_row(&engine.db, "Ride", "power", "[80, 90]", 1).unwrap());
    assert_eq!(
        bounds(&engine, "Ride", ZoneKind::Power).upper,
        vec![80.0, 90.0, POWER_ZONE_OPEN_TOP_PERCENT]
    );
}

#[test]
fn the_live_reader_bands_by_the_athletes_heart_rate_zones() {
    let engine = PersistentEngine::in_memory().unwrap();
    let live = |bpm| crate::persistence::screens::hr_zone_for_sport(&engine.db, "Ride", bpm);
    assert_eq!(
        live(168.0),
        None,
        "no sport settings and no maximum, so no zone"
    );

    set_zones(
        &engine.db,
        "Ride",
        ZoneKind::HeartRate,
        Some(&[110.0, 130.0, 150.0, 165.0, 180.0]),
    )
    .unwrap();
    assert_eq!(live(168.0), Some(5));
    assert_eq!(live(100.0), Some(1));
    assert_eq!(
        crate::persistence::screens::hr_zone_for_sport(&engine.db, "GravelRide", 168.0),
        Some(5),
        "a sport of the same family shares the athlete's zones"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_live_reader_bands_against_the_max_heart_rate_the_athlete_set() {
    let engine = PersistentEngine::in_memory().unwrap();
    let day = 86_400;
    let march = 1_773_000_000;
    set_threshold_override(
        &engine.db,
        "Ride",
        ThresholdField::MaxHr,
        Some(172.0),
        chrono::DateTime::from_timestamp(march, 0).map(|d| d.date_naive()),
    )
    .unwrap();
    set_threshold_override(
        &engine.db,
        "Ride",
        ThresholdField::MaxHr,
        Some(200.0),
        chrono::DateTime::from_timestamp(march + 60 * day, 0).map(|d| d.date_naive()),
    )
    .unwrap();
    let at = |bpm, when| crate::persistence::screens::hr_zone_at(&engine.db, "Ride", bpm, when);
    assert_eq!(at(165.0, march + day), Some(5), "165 is above 90 % of 172");
    assert_eq!(at(150.0, march + day), Some(4));
    assert_eq!(
        at(165.0, march + 61 * day),
        Some(4),
        "a figure set for a later date does not apply to an earlier day"
    );
    assert_eq!(
        crate::persistence::screens::hr_zone_for_sport(&engine.db, "Ride", 165.0),
        Some(4),
        "now is after the later figure"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn power_and_pace_bounds_the_athlete_sets_keep_the_open_top_zone() {
    let engine = PersistentEngine::in_memory().unwrap();
    let typed = [55.0, 76.0, 90.0, 105.0, 120.0, 150.0];
    let mut closed = typed.to_vec();
    closed.push(POWER_ZONE_OPEN_TOP_PERCENT);

    for kind in [ZoneKind::Power, ZoneKind::Pace] {
        set_zones(&engine.db, "Ride", kind, Some(&typed)).unwrap();
        assert_eq!(bounds(&engine, "Ride", kind).upper, closed);
        set_zones(&engine.db, "Ride", kind, Some(&closed)).unwrap();
        assert_eq!(
            bounds(&engine, "Ride", kind).upper,
            closed,
            "not added twice"
        );
    }

    set_zones(
        &engine.db,
        "Ride",
        ZoneKind::HeartRate,
        Some(&[120.0, 150.0]),
    )
    .unwrap();
    assert_eq!(
        bounds(&engine, "Ride", ZoneKind::HeartRate).upper,
        vec![120.0, 150.0],
        "heart rate has no open top"
    );

    engine
        .db
        .execute(
            "INSERT INTO zone_settings (sport_key, kind, bounds_json, set_at) VALUES ('Run', 'power', '[50,70]', 0)",
            [],
        )
        .unwrap();
    assert_eq!(
        bounds(&engine, "Run", ZoneKind::Power).upper,
        vec![50.0, 70.0, POWER_ZONE_OPEN_TOP_PERCENT],
        "a row stored without the top reads with it"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_default_power_and_pace_zones_are_these_percents() {
    let engine = PersistentEngine::in_memory().unwrap();
    let upper = |kind| bounds(&engine, "Run", kind).upper;
    assert_eq!(
        upper(ZoneKind::Power)[..6],
        [55.0, 75.0, 90.0, 105.0, 120.0, 150.0]
    );
    assert_eq!(
        upper(ZoneKind::Pace)[..6],
        [77.5, 87.7, 94.3, 100.0, 103.4, 111.5]
    );
}
