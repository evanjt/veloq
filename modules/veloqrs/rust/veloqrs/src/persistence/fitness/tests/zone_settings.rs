//! Scenario: a sport's zone bounds come from the sport settings intervals.icu
//! holds, or Veloq's defaults. An earlier build kept bounds the athlete typed.
//!
//! Expected behaviour: the sport settings answer first and the defaults last;
//! a stored row of the athlete's is kept and answers nothing.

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
    zone_bounds(&SportSettings::read(&engine.db), sport, kind)
}

fn place_athletes(engine: &PersistentEngine, kind: &str, upper: &str) {
    assert!(place_zone_row(&engine.db, "Ride", kind, upper, 0).unwrap());
}

#[test]
fn a_stored_row_of_the_athletes_answers_after_the_sport_settings_and_the_defaults() {
    let engine = PersistentEngine::in_memory().unwrap();
    place_athletes(&engine, "power", "[50,70,85,100,115,140]");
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
    assert_eq!(
        bounds(&engine, "GravelRide", ZoneKind::Power).source,
        FfiZoneSource::Default,
        "a sport the sport settings do not list takes the defaults"
    );
    let kept: i64 = engine
        .db
        .query_row("SELECT count(*) FROM zone_settings", [], |row| row.get(0))
        .unwrap();
    assert_eq!(kept, 1, "the stored row is kept as written");
}

#[test]
fn the_live_reader_does_not_band_by_a_stored_row_of_the_athletes() {
    let engine = PersistentEngine::in_memory().unwrap();
    place_athletes(&engine, "hr", "[110,130,150,165,180]");
    let live = |bpm| crate::persistence::screens::hr_zone_for_sport(&engine.db, "Ride", bpm);
    assert_eq!(
        live(168.0),
        None,
        "no sport settings and no maximum, so no zone"
    );

    with_sport_settings(&engine);
    assert_eq!(live(168.0), Some(4));
    assert_eq!(live(100.0), Some(1));
}
