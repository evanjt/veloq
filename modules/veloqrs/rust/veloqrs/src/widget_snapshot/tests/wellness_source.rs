//! The snapshot's wellness figures follow the library's wellness source: a
//! library no source serves wellness for carries no HRV, RHR or weight, and
//! still carries the fitness and form its own loads give. One with a connected
//! intervals.icu account carries all of them.

use super::super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::fitness::fitness_series::refresh;
use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, add};
use crate::persistence::wellness::WellnessRow;
use rusqlite::params;

const DAY: i64 = 86_400;

/// 2024-12-20 10:00 on the wall clock.
const NOW: i64 = 1_734_688_800;

const CLOCK: Clock = Clock {
    now_seconds: NOW,
    now_wall_seconds: NOW,
};

fn context() -> FfiWidgetContext {
    FfiWidgetContext {
        locale: "en-GB".to_string(),
        is_metric: true,
        ..FfiWidgetContext::default()
    }
}

fn engine_with_a_wellness_day() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .upsert_wellness(&[WellnessRow {
            date: "2024-12-20".to_string(),
            ctl: Some(50.0),
            atl: Some(60.0),
            ramp_rate: None,
            hrv: Some(62.0),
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
        .expect("the wellness");
    engine
}

fn snapshot(engine: &PersistentEngine) -> serde_json::Value {
    serde_json::from_str(&snapshot_json(&engine.db, &context(), CLOCK)).expect("a snapshot")
}

fn is_blank(metric: &serde_json::Value) -> bool {
    metric["value"].as_f64().unwrap_or(0.0) == 0.0
}

/// A wellness day with the given fitness and HRV, and nothing else.
fn wellness_day(date: &str, ctl: Option<f64>, hrv: Option<f64>) -> WellnessRow {
    WellnessRow {
        date: date.to_string(),
        ctl,
        atl: None,
        ramp_rate: None,
        hrv,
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
    }
}

/// One ride's load, as the activities import writes it.
fn ride(engine: &PersistentEngine, id: &str, at: i64, load: f64) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?1, 0, 0)",
            params![id, at],
        )
        .expect("the ride");
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type,
                                           training_load)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, 'Ride', ?3)",
            params![id, at, load],
        )
        .expect("the load");
}

/// Scenario: a library whose only source is files holds a ride Veloq folded
/// into its fitness series.
///
/// Expected behaviour: the snapshot carries the fitness and form the fold
/// holds, which the library's own loads give without a wellness source.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_files_library_carries_the_fitness_and_form_it_folded() {
    let engine = PersistentEngine::in_memory().expect("engine");
    add(&engine.db, FfiSourceKind::Files, None, None, 100).expect("files source");
    ride(&engine, "src-yesterday", NOW - DAY, 120.0);
    refresh(&engine.db, "2024-12-20").expect("the fold");

    let out = snapshot(&engine);

    assert!(!is_blank(&out["metrics"]["fitness"]), "{out}");
    assert!(!is_blank(&out["metrics"]["form"]), "{out}");
}

/// Scenario: a files library with no ride to fold holds a wellness day that
/// carries HRV and no fitness, stored while a source served it.
///
/// Expected behaviour: the snapshot carries the HRV reading the held day
/// gives, and no fitness, form or series for them, since the day holds none.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_files_library_shows_the_hrv_of_a_held_wellness_day_and_no_fitness() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add(&engine.db, FfiSourceKind::Files, None, None, 100).expect("files source");
    engine
        .upsert_wellness(&[wellness_day("2024-12-20", None, Some(62.0))])
        .expect("the wellness");

    let out = snapshot(&engine);

    assert!(!is_blank(&out["metrics"]["hrv"]), "hrv: {out}");
    for metric in ["fitness", "form"] {
        assert!(is_blank(&out["metrics"][metric]), "{metric}: {out}");
        assert!(
            out["sparklines"][metric]
                .as_array()
                .is_none_or(|series| series.is_empty()),
            "{metric} series"
        );
    }
}

/// Scenario: a files library with no wellness day and no ride.
///
/// Expected behaviour: the snapshot is the empty library's.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_files_library_with_no_wellness_day_carries_no_wellness_figures() {
    let engine = PersistentEngine::in_memory().expect("engine");
    add(&engine.db, FfiSourceKind::Files, None, None, 100).expect("files source");

    let out = snapshot(&engine);

    for metric in ["fitness", "form", "hrv"] {
        assert!(is_blank(&out["metrics"][metric]), "{metric}: {out}");
    }
    assert_eq!(out["emptyLibrary"], true);
}

/// Scenario: the same wellness day under a connected intervals.icu account.
///
/// Expected behaviour: the figures are on the snapshot.
#[test]
fn a_library_with_an_intervals_source_carries_its_wellness_figures() {
    let engine = engine_with_a_wellness_day();
    add(
        &engine.db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::ApiKey),
        Some("i4242"),
        100,
    )
    .expect("intervals source");

    let out = snapshot(&engine);

    assert!(!is_blank(&out["metrics"]["fitness"]), "{out}");
    assert!(!is_blank(&out["metrics"]["hrv"]), "{out}");
    assert_eq!(out["emptyLibrary"], false);
}
