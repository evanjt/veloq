use super::*;
use crate::test_globals::serial_global_state;
use serde_json::json;

#[test]
fn a_detail_body_stores_metrics_with_preferred_power() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("detail_metrics.db");
    let body = json!({
        "id": "upstream-77",
        "name": "Indoor Ride",
        "type": "Ride",
        "start_date_local": "2026-01-02T08:00:00",
        "moving_time": 3600,
        "average_watts": 205,
        "icu_average_watts": 212
    })
    .to_string();

    let row = crate::persistence::with_persistent_engine(|engine| {
        engine
            .store_activity_detail_body("local-77", 1_767_340_800, &body)
            .expect("detail body");
        engine.activity_metrics.get("local-77").cloned()
    })
    .expect("engine")
    .expect("detail metrics");

    assert_eq!(row.avg_power, Some(212));
    assert_eq!(row.activity_id, "local-77");
}

/// Scenario: `sync_activity_window` writes the bodies and the metrics rows
/// in one closure and only warns when the metrics write fails, so an
/// activity can end up with a body and no metrics row. It is then absent
/// from every aggregate that reads `activity_metrics`, which is the whole
/// Health tab.
///
/// Expected behaviour: the repair reads the bodies nothing holds metrics
/// for and fills them from the stored payload, once per sync.
#[test]
fn a_body_stored_without_its_metrics_is_repaired_from_the_payload() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("metrics_repair.db");
    let raw = json!({
        "id": "i-77",
        "name": "Morning Ride",
        "type": "Ride",
        "start_date_local": "2026-01-02T08:00:00",
        "distance": 24_000.0,
        "moving_time": 3_600,
        "elapsed_time": 3_900,
        "total_elevation_gain": 310.0,
        "average_heartrate": 142.4,
        "icu_average_watts": 187.6,
        "icu_training_load": 62.0,
    })
    .to_string();
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .upsert_activity_bodies(&[("a77".to_string(), 1_767_340_800, raw)])
            .expect("body");
    })
    .expect("engine");

    let filled = crate::runtime::block_on(repair_missing_activity_metrics(
        crate::persistence::engine_install(),
    ));

    assert_eq!(filled, 1, "the one body with no metrics row");
    let row = crate::persistence::with_persistent_engine(|engine| {
        engine.activity_metrics.get("a77").cloned()
    })
    .expect("engine")
    .expect("the repaired row");
    // Keyed by the row the body is stored under, not by the id inside the
    // payload: `sync_activity_window` remaps an uploaded activity's id to
    // the local key before it writes either table.
    assert_eq!(row.activity_id, "a77");
    assert_eq!(row.name, "Morning Ride");
    assert_eq!(row.date, 1_767_340_800);
    assert_eq!(row.moving_time, 3_600);
    assert_eq!(row.avg_hr, Some(142));
    assert_eq!(row.avg_power, Some(188));
    assert_eq!(row.training_load, Some(62.0));
}

fn last_success_row() -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .get_setting(crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT)
            .expect("read")
    })
    .expect("engine")
}

#[test]
fn a_run_that_outlives_its_library_stamps_nothing_in_the_new_one() {
    let _guard = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("sync_last_success_wipe.db");
    let svc = SyncService::new();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    crate::persistence::invalidate_engine_install();
    svc.finish(SyncState::Idle, None, true);
    assert_eq!(last_success_row(), None);
    assert_eq!(svc.snapshot().last_success_at, None);
}

#[test]
fn the_library_wipe_takes_the_time_with_it() {
    let _guard = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("sync_last_success_clear.db");
    let svc = SyncService::new();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    svc.finish(SyncState::Idle, None, true);
    assert!(svc.snapshot().last_success_at.is_some());

    crate::persistence::with_persistent_engine(|engine| engine.clear().expect("clear"))
        .expect("engine");
    assert_eq!(svc.snapshot().last_success_at, None);
}
