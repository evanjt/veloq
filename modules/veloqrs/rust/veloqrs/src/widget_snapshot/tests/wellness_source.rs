//! The snapshot's wellness figures follow the library's wellness source: a
//! library no source serves wellness for carries no HRV, RHR or weight, and
//! still carries the fitness and form its own loads give. One with a connected
//! intervals.icu account carries all of them.

use super::super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, add};
use crate::persistence::wellness::WellnessRow;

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
