//! Scenario: a health platform writes wellness outside a sync.
//!
//! Expected behaviour: a write that changes a day announces wellness once, and
//! the same write again announces nothing, so the screens that read wellness
//! refresh exactly when it changed.

use super::FitnessManager;
use crate::observer::recorder::Recorder;
use crate::observer::{flush, set_observer};
use crate::persistence::wellness::HealthPlatformDay;
use crate::test_globals::{init_global_engine, serial_global_state};

fn night(hrv: f64) -> Vec<HealthPlatformDay> {
    vec![HealthPlatformDay {
        date: "2026-03-01".into(),
        hrv: Some(hrv),
        hrv_method: Some("rmssd".into()),
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        steps: None,
    }]
}

fn wellness_notices(recorder: &Recorder) -> usize {
    flush();
    recorder
        .events()
        .iter()
        .filter(|e| e.starts_with("body_stored:wellness"))
        .count()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_platform_write_announces_wellness_once_and_only_when_it_changed() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("wellness_announce.db");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));
    let manager = FitnessManager::new();

    manager
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            night(55.0),
        )
        .unwrap();
    assert_eq!(wellness_notices(&recorder), 1);

    manager
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            night(55.0),
        )
        .unwrap();
    assert_eq!(
        wellness_notices(&recorder),
        1,
        "an identical write is silent"
    );

    manager
        .upsert_health_platform_wellness(
            crate::persistence::library_sources::FfiSourceKind::AppleHealth,
            night(56.0),
        )
        .unwrap();
    assert_eq!(wellness_notices(&recorder), 2);
    set_observer(None);
}
