use super::*;
use crate::test_globals::serial_global_state;
use httpmock::prelude::*;
use serde_json::json;

fn transport_to(base: String) -> Transport {
    let governor = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    Transport::with_governor(base, AuthMethod::ApiKey("k"), governor).unwrap()
}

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

/// A body that already has its metrics row is not rewritten. The repair
/// runs on every sync, so a pass that rewrote the whole library would pay
/// a full `activity_metrics` transaction each time.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_repair_leaves_a_body_that_already_has_its_metrics_alone() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("metrics_repair_noop.db");
    let raw = json!({
        "id": "a78",
        "name": "From the payload",
        "start_date_local": "2026-01-02T08:00:00",
    })
    .to_string();
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .upsert_activity_bodies(&[("a78".to_string(), 1_767_340_800, raw)])
            .expect("body");
        engine
            .set_activity_metrics(vec![activity_metrics_row(
                serde_json::from_value(json!({"id": "a78", "name": "Already stored"}))
                    .expect("record"),
                1_767_340_800,
            )])
            .expect("metrics");
    })
    .expect("engine");

    let filled = crate::runtime::block_on(repair_missing_activity_metrics(
        crate::persistence::engine_install(),
    ));

    assert_eq!(filled, 0, "nothing is missing its metrics row");
    let row = crate::persistence::with_persistent_engine(|engine| {
        engine.activity_metrics.get("a78").cloned()
    })
    .expect("engine")
    .expect("the row it already had");
    assert_eq!(row.name, "Already stored");
}

/// A body that cannot be parsed back into a record is skipped and the rest
/// of the sweep still lands. Failing the sweep on one unreadable payload
/// would leave every other activity absent from the Health tab.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unreadable_body_does_not_cost_the_sweep_the_rest() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("metrics_repair_junk.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .upsert_activity_bodies(&[
                ("a79".to_string(), 1_767_340_800, "not json".to_string()),
                (
                    "a80".to_string(),
                    1_767_340_800,
                    json!({"id": "a80", "name": "Readable"}).to_string(),
                ),
            ])
            .expect("bodies");
    })
    .expect("engine");

    let filled = crate::runtime::block_on(repair_missing_activity_metrics(
        crate::persistence::engine_install(),
    ));

    assert_eq!(filled, 1, "the readable one");
    let row = crate::persistence::with_persistent_engine(|engine| {
        engine.activity_metrics.get("a80").cloned()
    })
    .expect("engine")
    .expect("the readable row");
    assert_eq!(row.name, "Readable");
}
/// A page writes its bodies and metrics in one transaction, so a metrics
/// failure fails the window and leaves no body without its row.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_page_whose_metrics_write_fails_stores_no_body() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("metrics_write_failure.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .execute_batch("DROP TABLE activity_metrics")
            .expect("drop the table the write needs");
    })
    .expect("engine");
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([
            {"id": "a81", "type": "Ride", "name": "Loop",
             "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0}
        ]));
    });

    let outcome = crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| false,
    ));

    assert!(outcome.is_err(), "the page must not report as stored");
    let body = crate::persistence::with_persistent_engine(|engine| engine.get_activity_body("a81"))
        .expect("engine");
    assert!(body.is_none(), "the body was written without its metrics");
}

/// The repair writes the metrics rows on their own, so a failure there
/// has no transaction to roll back and only the counter says it happened.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_repair_metrics_write_is_counted_and_fills_nothing() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("metrics_repair_write_failure.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .upsert_activity_bodies(&[(
                "a82".to_string(),
                1_767_340_800,
                json!({"id": "a82", "name": "Orphan"}).to_string(),
            )])
            .expect("body");
        engine
            .db
            .execute_batch(
                "CREATE TRIGGER refuse_metrics BEFORE INSERT ON activity_metrics
                 BEGIN SELECT RAISE(ABORT, 'refused'); END",
            )
            .expect("make the write fail with the orphan still listed");
    })
    .expect("engine");
    let before = metrics_writes_failed();

    let filled = crate::runtime::block_on(repair_missing_activity_metrics(
        crate::persistence::engine_install(),
    ));

    assert_eq!(filled, 0);
    assert_eq!(metrics_writes_failed(), before + 1);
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clean_finish_stamps_the_time_and_the_status_carries_it() {
    let _guard = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("sync_last_success.db");
    let svc = SyncService::new();
    assert_eq!(svc.snapshot().last_success_at, None, "no row, no time");

    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    svc.finish(SyncState::Idle, None, true);
    let first = svc.snapshot().last_success_at.expect("stamped");
    assert_eq!(last_success_row().as_deref(), Some(first.as_str()));
    assert!(first.ends_with('Z') && first.len() == 24, "{first}");

    std::thread::sleep(std::time::Duration::from_millis(5));
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    svc.finish(SyncState::Idle, None, true);
    let second = svc.snapshot().last_success_at.expect("stamped");
    assert!(second > first, "{second} should follow {first}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_finish_that_is_not_clean_leaves_the_row_as_it_was() {
    let _guard = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("sync_last_success_unclean.db");
    let svc = SyncService::new();
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    svc.finish(SyncState::Idle, None, true);
    let stamped = last_success_row().expect("stamped");
    std::thread::sleep(std::time::Duration::from_millis(5));

    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    svc.finish(
        SyncState::Idle,
        Some(SyncFailure::new(FfiSyncErrorReason::Network, "down")),
        false,
    );
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    svc.finish(SyncState::Idle, None, false);
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    svc.finish(
        SyncState::Idle,
        Some(SyncFailure::new(FfiSyncErrorReason::Network, "down")),
        true,
    );
    svc.claim_slot_for(SyncRequest::Full { force: false })
        .expect("claim");
    svc.park_auth_expired_now();

    assert_eq!(last_success_row(), Some(stamped.clone()));
    assert_eq!(svc.snapshot().last_success_at, Some(stamped));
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
