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

static LIVE_ZONE_STEPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn count_live_zone_step() -> bool {
    LIVE_ZONE_STEPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    false
}

/// Store rides `from..from + count` as intervals.icu scored them, a day apart
/// and each older than the last, alternating road and indoor rides. The newest
/// names a maximum heart rate of 190 and the rest 186.
fn store_scored_rides(engine: &PersistentEngine, from: usize, count: usize) {
    let newest = chrono::Utc::now().timestamp() - 86_400;
    for n in from..from + count {
        let id = format!("i{}", 40_000 + n);
        let sport = if n % 2 == 0 { "Ride" } else { "VirtualRide" };
        let max_hr = if n == 0 { 190 } else { 186 };
        let raw = serde_json::json!({
            "id": id,
            "type": sport,
            "icu_training_load": 60,
            "icu_ftp": 250,
            "lthr": 168,
            "athlete_max_hr": max_hr,
        });
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
                rusqlite::params![id, newest - n as i64 * 86_400, raw.to_string()],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
                 VALUES (?1, 'figures', 'intervals', 0)",
                rusqlite::params![id],
            )
            .unwrap();
    }
}

/// Scenario: an athlete whose rides intervals.icu scored records with a heart
/// rate strap, and the recording screen bands each reading.
///
/// Expected behaviour: a reading costs the same SQLite steps with 60 scored
/// rides as with 180, so a long history does not slow the screen, and it is
/// banded by the newest scored ride's maximum.
#[test]
fn the_live_reader_costs_the_same_steps_however_many_rides_intervals_scored() {
    use std::sync::atomic::Ordering::SeqCst;
    let mut engine = PersistentEngine::in_memory().unwrap();
    let live = |db: &rusqlite::Connection| {
        crate::persistence::screens::hr_zone_for_sport(db, "Ride", 171.0)
    };
    let measured = |engine: &mut PersistentEngine| {
        // The first reading prepares the statements, which a recording pays once.
        let first = live(&engine.db);
        LIVE_ZONE_STEPS.store(0, SeqCst);
        engine
            .db
            .progress_handler(1, Some(count_live_zone_step))
            .unwrap();
        let answer = live(&engine.db);
        engine.db.progress_handler(1, None::<fn() -> bool>).unwrap();
        assert_eq!(answer, first);
        (LIVE_ZONE_STEPS.load(SeqCst), answer)
    };

    store_scored_rides(&engine, 0, 60);
    let (few_steps, few) = measured(&mut engine);
    store_scored_rides(&engine, 60, 120);
    let (many_steps, many) = measured(&mut engine);

    let max_hr = crate::persistence::screens::threshold_max_hr(
        &engine.db,
        "Ride",
        chrono::Utc::now().timestamp(),
    );
    assert_eq!(max_hr, Some(190.0), "the newest scored ride's maximum");
    assert!(few.is_some(), "a reading is banded against that maximum");
    assert_eq!(many, few);
    assert!(few_steps > 0, "the handler counted the reading");
    assert_eq!(
        many_steps, few_steps,
        "three times the scored rides must not cost a reading more steps"
    );
}
