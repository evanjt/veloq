//! Scenario: a sport's zone bounds can come from the athlete, the sport
//! settings intervals.icu holds, or Veloq's defaults.
//!
//! Expected behaviour: the athlete's own answer first, the sport settings
//! next and the defaults last; a list that cannot be binned by is refused and
//! changes nothing; clearing hands the sport back to what answered before.

use super::*;
use crate::persistence::PersistentEngine;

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
