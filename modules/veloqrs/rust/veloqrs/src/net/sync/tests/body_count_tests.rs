use super::*;
use crate::observer::recorder::Recorder;
use crate::observer::set_observer;
use crate::poison::Recover;
use crate::test_globals::serial_global_state;
use httpmock::prelude::*;
use serde_json::json;
use std::time::{Duration, Instant};
use tempfile::TempDir;

fn init_global_engine() -> TempDir {
    crate::test_globals::init_global_engine("bodies.db")
}

/// Rides intervals.icu names by their own ids, so their fetches are asked for.
fn hold_rides(ids: &[&str]) {
    crate::persistence::with_persistent_engine(|engine| {
        for id in ids {
            crate::persistence::ride_sources::hold_for_test(&engine.db, id, id);
        }
    })
    .expect("engine");
}

/// The body announcements heard so far, as the recorder names them.
fn bodies_announced(recorder: &Recorder) -> Vec<String> {
    recorder
        .events()
        .into_iter()
        .filter(|event| event.starts_with("body_stored:"))
        .collect()
}

/// Point the process-wide service at the mock server with a usable
/// credential, so `spawn_once` builds a transport that reaches it.
fn aim_service_at(server: &MockServer) {
    *SYNC_SERVICE.base_url.lock_recover() = server.base_url();
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "k".into(), "i1".into());
}

fn restore_service() {
    SYNC_SERVICE.clear_credentials();
    *SYNC_SERVICE.base_url.lock_recover() = crate::net::LIVE_BASE_URL.to_string();
}

/// Wait for the spawned fetch to settle. The job runs on the shared
/// runtime, so the count is the only thing to watch it by.
fn count_reaches(target: u64) -> bool {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if bodies_stored() >= target {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

/// Give a settling fetch time to move the count when it should not, rather
/// than reading it before the job has even started.
fn count_stays_at(expected: u64) -> bool {
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        if bodies_stored() != expected {
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    true
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_intervals_body_that_lands_moves_the_count() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    hold_rides(&["a1"]);
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET).path("/activity/a1/intervals");
        then.status(200)
            .json_body(json!({"icu_intervals": [{"type": "WORK"}]}));
    });
    aim_service_at(&server);

    let before = bodies_stored();
    assert!(
        SyncManager::new()
            .sync_activity_intervals("a1".into())
            .started()
    );
    assert!(
        count_reaches(before + 1),
        "the interval body reached SQLite but the count never moved"
    );
    mock.assert();
    restore_service();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fetch_that_never_lands_leaves_the_count_alone() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a2/intervals");
        then.status(500);
    });
    aim_service_at(&server);

    let before = bodies_stored();
    assert!(
        SyncManager::new()
            .sync_activity_intervals("a2".into())
            .started()
    );
    assert!(
        count_stays_at(before),
        "a failed fetch stored nothing, so there is nothing to wake a reader for"
    );
    restore_service();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_calendar_window_still_counts_as_a_landing() {
    // Replacing a window with no events is a change: an event cancelled
    // upstream disappears here, and the screen showing it has to be told.
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/events");
        then.status(200).json_body(json!([]));
    });
    aim_service_at(&server);

    let before = bodies_stored();
    assert!(
        SyncManager::new()
            .sync_calendar_events("2026-01-01".into(), "2026-01-31".into())
            .started()
    );
    assert!(
        count_reaches(before + 1),
        "the emptied window never announced itself"
    );
    restore_service();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_body_moves_the_count_again() {
    // One wake per landing. A count that only ever moves once leaves the
    // second screen on an empty chart.
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    hold_rides(&["b1", "b2"]);
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/b1/intervals");
        then.status(200).json_body(json!({"icu_intervals": []}));
    });
    server.mock(|when, then| {
        when.method(GET).path("/activity/b2/intervals");
        then.status(200).json_body(json!({"icu_intervals": []}));
    });
    aim_service_at(&server);

    let before = bodies_stored();
    let manager = SyncManager::new();
    assert!(manager.sync_activity_intervals("b1".into()).started());
    assert!(count_reaches(before + 1), "the first body never counted");
    assert!(manager.sync_activity_intervals("b2".into()).started());
    assert!(count_reaches(before + 2), "the second body never counted");
    restore_service();
}

/// Scenario: the device has said it is offline and a screen asks for a
/// body it has not downloaded.
///
/// Expected behaviour: the start answers `Offline` without asking the
/// network or taking the key, so the screen can say what will fix it
/// rather than wait out a request that cannot land. The same start asked
/// again once the connection is back runs.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_on_demand_fetch_while_offline_answers_offline_and_asks_nothing() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    let server = MockServer::start();
    let curve = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/power-curves.json");
        then.status(200).json_body(json!({"list": []}));
    });
    aim_service_at(&server);
    crate::net::connectivity::set_online(false);

    let manager = SyncManager::new();
    let offline = manager.sync_power_curve("Ride".into(), 42.0);
    assert_eq!(offline, FfiStartOutcome::Offline);
    assert_eq!(
        manager.sync_activity_detail("a1".into()),
        FfiStartOutcome::Offline
    );
    assert_eq!(
        manager.sync_pace_curve("Run".into(), 42.0, false),
        FfiStartOutcome::Offline
    );
    let held = crate::persistence::with_persistent_engine(|engine| {
        engine
            .job_attempt(&JobKey::new("power", &["Ride", "42"]))
            .expect("read")
    })
    .expect("engine");
    assert!(held.is_none(), "an offline refusal took the key: {held:?}");
    curve.assert_calls(0);

    crate::net::connectivity::set_online(true);
    let before = bodies_stored();
    assert!(manager.sync_power_curve("Ride".into(), 42.0).started());
    assert!(
        count_reaches(before + 1),
        "the start made once the connection was back never landed"
    );
    restore_service();
}

/// Scenario: the device is offline, the budget is untouched and no
/// cooldown holds.
///
/// Expected behaviour: the default sync is refused `Offline`, for a pull
/// to refresh as well, and the refusal carries no time to try again: the
/// connection returning is what restarts it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sync_while_offline_is_refused_offline_before_the_governor() {
    let gov = crate::net::governor::Governor::new(1000, Box::new(crate::net::governor::NoopPolicy))
        .with_budget(crate::net::governor::Budget::new(0), None, || 0.0);
    let now = chrono::Utc::now();
    for force in [false, true] {
        let held = sync_hold(&gov, None, force, now, true).expect("offline holds the sync");
        assert_eq!(held.outcome, FfiStartOutcome::Offline);
        assert_eq!(held.retry_at_ms, None);
    }
    assert_eq!(sync_hold(&gov, None, false, now, false), None);
}

/// Scenario: the device is offline and the app is launched or returns to
/// the foreground, which asks for the default sync and a window.
///
/// Expected behaviour: both answer `Offline`, take no slot and send no
/// request. The default sync stays owed, and the connection returning
/// starts it once.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_default_sync_asked_while_offline_asks_nothing_and_starts_on_reconnect() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    let server = MockServer::start();
    let profile = server.mock(|when, then| {
        when.method(GET);
        then.status(200).json_body(json!([]));
    });
    aim_service_at(&server);
    crate::net::connectivity::set_online(false);

    let manager = SyncManager::new();
    assert_eq!(
        manager.sync_now(false).expect("the start answers").outcome,
        FfiStartOutcome::Offline
    );
    assert_eq!(
        start_window_sync("2020-01-01".into(), "2020-01-31".into()),
        FfiStartOutcome::Offline
    );
    assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::Idle);
    profile.assert_calls(0);

    SYNC_SERVICE.foregrounded();
    assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::Idle);
    profile.assert_calls(0);

    crate::ffi::set_network_online(true, false);
    let started = (0..200).any(|_| {
        std::thread::sleep(std::time::Duration::from_millis(25));
        profile.calls() > 0
    });
    assert!(started, "the owed sync never started once online");
    restore_service();
}

/// Scenario: the device is offline and the athlete is signed out.
///
/// Expected behaviour: the start answers `NotConfigured`. Coming back
/// online would not make it run, signing in would, so that is the reason
/// the screen is given.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_signed_out_start_while_offline_answers_not_configured() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    restore_service();
    crate::net::connectivity::set_online(false);

    assert_eq!(
        SyncManager::new().sync_power_curve("Ride".into(), 42.0),
        FfiStartOutcome::NotConfigured
    );
}

/// A restore lands while a page is in flight. The write finishes and
/// stores a body fetched against the old library into the restored one,
/// which is the detection apply's failing case with a sync in it.
#[test]
fn a_body_from_the_library_before_a_restore_is_not_stored() {
    let _guard = serial_global_state();
    let _first = init_global_engine();
    let started_against = crate::persistence::engine_install();

    let _second = init_global_engine();
    assert_ne!(crate::persistence::engine_install(), started_against);

    let before = bodies_stored();
    crate::runtime::block_on(store_body(
        started_against,
        "fixture",
        String::new(),
        |engine| engine.set_athlete_profile("{}"),
    ));

    assert_eq!(
        bodies_stored(),
        before,
        "a body fetched against the old library reached the restored one"
    );
}

/// The stamp must not refuse the run it belongs to.
#[test]
fn a_body_from_the_library_it_started_against_is_stored() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();

    let before = bodies_stored();
    crate::runtime::block_on(store_body(
        crate::persistence::engine_install(),
        "fixture",
        String::new(),
        |engine| engine.set_athlete_profile("{}"),
    ));

    assert!(bodies_stored() > before, "the write did not land");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_write_that_fails_does_not_count() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();

    let before = bodies_stored();
    crate::runtime::block_on(store_body(
        crate::persistence::engine_install(),
        "fixture",
        String::new(),
        |_engine| Err(rusqlite::Error::InvalidQuery),
    ));
    assert_eq!(
        bodies_stored(),
        before,
        "a store that failed left nothing for a reader to find"
    );
}

/// Scenario: the engine is destroyed while an on-demand fetch is in the
/// air, so the bytes come back with nowhere to be written.
///
/// Expected behaviour: the loss is counted and named. Both counts staying
/// Scenario: Clear and Sync, or a restore, destroys the engine while a
/// sync is running. Every remaining write was dropped, each step still
/// answered `Ok`, and `finish` reported the run a success, so the health
/// row stamped `lastSuccessAt` and told the athlete the library was fresh
/// as of that moment.
///
/// Expected behaviour: a step whose write found no engine fails the run,
/// with a reason that names what happened rather than the catch-all.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_step_that_found_no_engine_fails_the_run() {
    let _guard = serial_global_state();
    *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

    let outcome = crate::runtime::block_on(store_body_or_fail(
        crate::persistence::engine_install(),
        "fixture",
        "no-engine".into(),
        |_engine| Ok(()),
    ));

    assert!(matches!(outcome, Err(NetError::EngineClosed)));
    let failure = SyncFailure::from(&NetError::EngineClosed);
    assert_eq!(failure.reason, FfiSyncErrorReason::EngineClosed);
    assert_eq!(failure.message, "the engine closed during the run");
}

/// The same for a step that writes through the engine directly rather
/// than through `store_body`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_direct_step_write_with_no_engine_fails_the_run_too() {
    let _guard = serial_global_state();
    *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

    let answered = crate::runtime::block_on(crate::persistence::with_persistent_engine_blocking(
        |_engine| (),
    ));

    assert!(
        answered.is_none(),
        "no engine answers, which is what the step maps to EngineClosed"
    );
}

/// A run that never lost its engine still reports success, or the fix
/// would have turned every sync into a failure.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_step_with_an_engine_still_succeeds() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("engine-closed.db");

    let outcome = crate::runtime::block_on(store_body_or_fail(
        crate::persistence::engine_install(),
        "fixture",
        "present".into(),
        |_engine| Ok(()),
    ));

    assert!(outcome.is_ok());
}

/// A write that reached the engine and failed in SQL is a third outcome:
/// not a closed engine, and not a success either. Counting it as one
/// stamped `lastSuccessAt` on a run whose page never landed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sql_failure_fails_the_step_as_storage_and_not_as_a_closed_engine() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("engine-closed-sql.db");

    let outcome = crate::runtime::block_on(store_body_or_fail(
        crate::persistence::engine_install(),
        "fixture",
        "sql".into(),
        |_engine| Err(rusqlite::Error::ExecuteReturnedResults),
    ));

    let Err(NetError::Storage(message)) = outcome else {
        panic!("a failed write is a storage failure, got {outcome:?}");
    };
    assert!(
        message.contains("fixture"),
        "the failure has to name what did not land: {message}"
    );
}

/// The step reports it, so the run that carried it is not a success.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_store_is_not_counted_as_a_body_stored() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("store-fail-count.db");

    let before = bodies_stored();
    let _ = crate::runtime::block_on(store_body_or_fail(
        crate::persistence::engine_install(),
        "fixture",
        "sql".into(),
        |_engine| Err(rusqlite::Error::ExecuteReturnedResults),
    ));

    assert_eq!(bodies_stored(), before, "a failed write stored nothing");
}

/// still is what made a dropped body and a body nobody asked for look the
/// same in a log.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_body_with_no_engine_is_counted_and_named() {
    let _guard = serial_global_state();
    crate::test_log::capturing();
    *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

    let stored_before = bodies_stored();
    let discarded_before = bodies_discarded();
    crate::runtime::block_on(store_body(
        crate::persistence::engine_install(),
        "fixture",
        "gone-body".into(),
        |_engine| Ok(()),
    ));

    assert_eq!(
        bodies_stored(),
        stored_before,
        "nothing landed, so nothing may wake a reader"
    );
    assert_eq!(
        bodies_discarded(),
        discarded_before + 1,
        "the fetch happened and the bytes are gone, so the loss has a count"
    );
    let said = crate::test_log::warnings_with("gone-body");
    assert_eq!(said.len(), 1, "one warning naming the body: {said:?}");
    assert!(
        said[0].contains("fixture"),
        "the warning has to carry the kind: {}",
        said[0]
    );
}

/// A time stream is the same loss on a second path, and the scrubber it
/// feeds is what goes missing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_time_stream_with_no_engine_is_counted_and_named() {
    let _guard = serial_global_state();
    crate::test_log::capturing();
    *crate::persistence::PERSISTENT_ENGINE.lock_recover() = None;

    let discarded_before = bodies_discarded();
    let stored = crate::runtime::block_on(store_time_stream(
        crate::persistence::engine_install(),
        "gone-stream".into(),
        vec![0, 1, 2],
    ));
    assert!(matches!(stored, Err(NetError::EngineClosed)));

    assert_eq!(
        bodies_discarded(),
        discarded_before + 1,
        "a stream fetched with nowhere to put it is a loss like any other"
    );
    assert_eq!(
        crate::test_log::warnings_with("gone-stream").len(),
        1,
        "one warning naming the stream"
    );
}

/// A failed write is not a discard: the engine was there and answered, and
/// the SQL error is already logged where it happened.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_write_is_not_counted_as_a_discard() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();

    let before = bodies_discarded();
    crate::runtime::block_on(store_body(
        crate::persistence::engine_install(),
        "fixture",
        "sql-error".into(),
        |_engine| Err(rusqlite::Error::InvalidQuery),
    ));
    assert_eq!(
        bodies_discarded(),
        before,
        "the engine answered, so this is a write that failed and not a body with nowhere to go"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_landed_body_announces_its_kind_and_activity() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    hold_rides(&["e1"]);
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/e1/intervals");
        then.status(200).json_body(json!({"icu_intervals": []}));
    });
    aim_service_at(&server);
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    assert!(
        SyncManager::new()
            .sync_activity_intervals("e1".into())
            .started()
    );
    recorder.wait_for("body_stored:intervals:e1", 1);
    assert_eq!(
        bodies_announced(&recorder),
        vec!["body_stored:intervals:e1"]
    );

    crate::observer::flush();
    set_observer(None);
    restore_service();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_body_with_no_activity_announces_an_empty_id() {
    // A curve is keyed by sport and window, not by activity, so the
    // reader gets the kind and nothing to scope it to.
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/power-curves.json");
        then.status(200).json_body(json!({"list": []}));
    });
    aim_service_at(&server);
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    assert!(
        SyncManager::new()
            .sync_power_curve("Ride".into(), 42.0)
            .started()
    );
    recorder.wait_for("body_stored:power_curve:", 1);
    assert_eq!(
        bodies_announced(&recorder),
        vec!["body_stored:power_curve:"]
    );

    crate::observer::flush();
    set_observer(None);
    restore_service();
}

/// Scenario: a curve is fetched and the write is refused.
///
/// Expected behaviour: the key is released as a failed attempt carrying the
/// storage reason, not forgotten as a success.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_curve_whose_write_is_refused_releases_as_a_failed_attempt() {
    use crate::persistence::attempts::JobKey;
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/power-curves.json");
        then.status(200).json_body(json!({"list": []}));
    });
    aim_service_at(&server);
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .execute_batch("DROP TABLE curve_bodies")
            .expect("drop");
    })
    .expect("engine");

    assert!(
        SyncManager::new()
            .sync_power_curve("Ride".into(), 42.0)
            .started()
    );
    let key = JobKey::new("power", &["Ride", "42"]);
    let deadline = Instant::now() + Duration::from_secs(10);
    let row = loop {
        let row =
            crate::persistence::with_persistent_engine(|e| e.job_attempt(&key).expect("read"))
                .expect("engine");
        if let Some(row) = row.filter(|r| r.lease_gen == 0) {
            break Some(row);
        }
        if Instant::now() > deadline {
            break None;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    restore_service();

    let row = row.expect("a refused write left no attempt row behind");
    assert_eq!(row.attempts, 1);
    assert!(
        row.last_error
            .as_deref()
            .is_some_and(|e| e.contains("power_curve store failed")),
        "last_error was {:?}",
        row.last_error
    );
}

/// Scenario: interval bodies were fetched only by the detail screen, the
/// first time it was opened, so an activity never opened online showed no
/// lap table offline and nothing said the laps had simply never been
/// downloaded.
///
/// Expected behaviour: one sync step pulls the body of every activity that
/// has none, and an activity already carrying one is not asked for again.
mod interval_bodies {
    use super::*;
    use crate::net::governor::{Governor, NoopPolicy};
    use crate::persistence::with_persistent_engine;
    use crate::types::ActivityMetrics;

    fn transport_to(base: String) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
    }

    fn metric(id: &str) -> ActivityMetrics {
        ActivityMetrics {
            activity_id: id.to_string(),
            name: id.to_string(),
            date: 1_700_000_000,
            distance: 1000.0,
            moving_time: 600,
            elapsed_time: 600,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: "Ride".to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }
    }

    fn library_of(ids: &[&str]) {
        let metrics = ids.iter().map(|id| metric(id)).collect::<Vec<_>>();
        with_persistent_engine(move |engine| {
            engine.set_activity_metrics(metrics).expect("store metrics");
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
    }

    fn stored(id: &str) -> Option<String> {
        with_persistent_engine(|engine| engine.get_interval_body(id))
            .expect("engine")
            .expect("read")
    }

    fn never_cancelled() -> impl Fn() -> bool + Sync {
        || false
    }

    /// The bulk request for `ids` in either order, since rows sharing a
    /// date come out of the queue in no fixed order.
    fn bulk_for_both(when: httpmock::When) -> httpmock::When {
        when.method(GET)
            .path_matches(r"^/athlete/i1/activities/(a1,a2|a2,a1)$")
            .query_param("intervals", "true")
    }

    /// The sweep is a step of the run, not a helper nothing calls: before
    /// this, `perform_sync` had no interval step at all and the body
    /// arrived only when the detail screen asked for it.
    #[test]
    fn a_sync_leaves_no_activity_without_its_interval_body() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["a1"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities/a1")
                .query_param("intervals", "true");
            then.status(200)
                .json_body(json!([{"id": "a1", "icu_intervals": [{"type": "WORK"}]}]));
        });
        server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!([]));
        });

        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));

        assert!(
            stored("a1").is_some(),
            "the run finished with an activity whose laps were never downloaded"
        );
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_that_already_has_its_body_is_not_asked_for_again() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["a1", "a2"]);
        with_persistent_engine(|engine| engine.set_interval_body("a1", r#"{"icu_intervals":[]}"#))
            .expect("engine")
            .expect("seed");

        let server = MockServer::start();
        let only_a2 = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities/a2")
                .query_param("intervals", "true");
            then.status(200)
                .json_body(json!([{"id": "a2", "icu_intervals": []}]));
        });
        let anything_else = server.mock(|when, then| {
            when.method(GET);
            then.status(500);
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_interval_bodies(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
            &|_, _| {},
        ))
        .expect("the sweep");

        only_a2.assert_calls(1);
        anything_else.assert_calls(0);
        assert_eq!(
            stored("a1").as_deref(),
            Some(r#"{"icu_intervals":[]}"#),
            "the stored body is left as it is, not refetched over"
        );
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_server_that_refuses_every_activity_is_an_answer_not_a_failed_sweep() {
        let single_path = r"^/activity/a\d/intervals$";
        for status in [404u16, 410, 422] {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(&["a1", "a2"]);

            let server = MockServer::start();
            let bulk = server.mock(|when, then| {
                bulk_for_both(when);
                then.status(200).json_body(json!([]));
            });
            let single = server.mock(|when, then| {
                when.method(GET).path_matches(single_path);
                then.status(status);
            });

            let transport = transport_to(server.base_url());
            let outcome = crate::runtime::block_on(sync_interval_bodies(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
                &|_, _| {},
            ));

            assert!(outcome.is_ok(), "{status} for an activity failed the sweep");
            bulk.assert_calls(1);
            single.assert_calls(2);
            assert_eq!(
                stored("a1").as_deref(),
                Some(NO_INTERVALS_BODY),
                "{status}: an answered refusal leaves the queue"
            );

            crate::runtime::block_on(sync_interval_bodies(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
                &|_, _| {},
            ))
            .expect("the second sweep");
            bulk.assert_calls(1);
            single.assert_calls(2);
            restore_service();
        }
    }

    /// Fifty activities the bulk answer leaves for the single request, so
    /// the sweep walks them one at a time.
    fn fifty_owed_singly(server: &MockServer) -> Vec<String> {
        let ids: Vec<String> = (0..50).map(|i| format!("a{i:02}")).collect();
        library_of(&ids.iter().map(String::as_str).collect::<Vec<_>>());
        server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/athlete/i1/activities/")
                .query_param("intervals", "true");
            then.status(200).json_body(json!([]));
        });
        ids
    }

    /// Scenario: intervals.icu refuses the first activity the sweep asks
    /// for, and the retries the transport spends on it run out.
    ///
    /// Expected behaviour: the refusal speaks for every request after it,
    /// so the sweep stops there and reports it, and no other activity is
    /// asked for.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refusal_stops_the_sweep_at_the_activity_it_refused() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        fifty_owed_singly(&server);
        let single = server.mock(|when, then| {
            when.method(GET).path_matches(r"^/activity/a\d+/intervals$");
            then.status(429).header("retry-after", "600");
        });

        let transport = transport_to(server.base_url());
        let outcome = crate::runtime::block_on(sync_interval_bodies(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
            &|_, _| {},
        ));

        assert!(
            matches!(outcome, Err(NetError::RateLimited)),
            "the refusal was not reported: {outcome:?}"
        );
        assert_eq!(
            single.calls(),
            1 + crate::net::transport::MAX_RETRIES as usize,
            "the sweep went on past the activity that was refused"
        );
        restore_service();
    }

    /// Expected behaviour: a deferral from the budget stops the sweep the
    /// same way, after the one request that drew the cooldown.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cooldown_stops_the_sweep_after_one_request() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        fifty_owed_singly(&server);
        let single = server.mock(|when, then| {
            when.method(GET).path_matches(r"^/activity/a\d+/intervals$");
            then.status(429).header("retry-after", "600");
        });
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            crate::net::governor::Budget::new(0),
            None,
            || 0.0,
        ));
        let transport = Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), gov)
            .expect("transport");

        let outcome = crate::runtime::block_on(sync_interval_bodies(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
            &|_, _| {},
        ));

        assert!(
            matches!(outcome, Err(NetError::Deferred { .. })),
            "{outcome:?}"
        );
        assert_eq!(single.calls(), 1);
        restore_service();
    }

    /// Expected behaviour: a 404 is upstream answering about one activity,
    /// so with no cooldown every other activity is still asked for and one
    /// bad activity never wedges the queue.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_404_on_the_first_activity_still_asks_for_every_other() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let server = MockServer::start();
        let ids = fifty_owed_singly(&server);
        let first = server.mock(|when, then| {
            when.method(GET)
                .path(format!("/activity/{}/intervals", ids[0]));
            then.status(404);
        });
        let rest = server.mock(|when, then| {
            when.method(GET).path_matches(r"^/activity/a\d+/intervals$");
            then.status(200).json_body(json!({"icu_intervals": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_interval_bodies(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
            &|_, _| {},
        ))
        .expect("the sweep");

        first.assert_calls(1);
        rest.assert_calls(ids.len() - 1);
        restore_service();
    }
}

/// Scenario: a first launch lands the newest five activities' rows and the
/// athlete goes offline. Their detail body, streams and intervals were
/// fetched only on open, so each opened with no charts, laps or track.
///
/// Expected behaviour: the first-use step fetches the three bodies of each
/// of the five before any other request, stores a successful empty body, ends
/// the wait for a body the server answers 404 or 410 for, fails the step on
/// any other error without skipping the rest, and leaves older activities
/// to the bulk sweeps.
mod first_use_readiness {
    use super::*;
    use crate::net::governor::{Governor, NoopPolicy};
    use crate::persistence::with_persistent_engine;
    use crate::types::ActivityMetrics;

    fn transport_to(base: String) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
    }

    /// `count` activities named `r0`, `r1`, ... with `r0` the newest.
    fn library_of(count: i64) {
        let metrics = (0..count)
            .map(|i| ActivityMetrics {
                activity_id: format!("r{i}"),
                name: format!("r{i}"),
                date: 1_700_000_000 - i * 86_400,
                distance: 1000.0,
                moving_time: 600,
                elapsed_time: 600,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            })
            .collect::<Vec<_>>();
        with_persistent_engine(move |engine| {
            engine.set_activity_metrics(metrics).expect("store metrics");
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
    }

    fn run_step(server: &MockServer) -> Result<(), NetError> {
        crate::runtime::block_on(ready_newest_activities(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            &|| false,
        ))
    }

    fn has_intervals(id: &str) -> bool {
        with_persistent_engine(|engine| engine.get_interval_body(id))
            .expect("engine")
            .expect("read")
            .is_some()
    }

    fn has_streams(id: &str) -> bool {
        with_persistent_engine(|engine| engine.get_stream_body(id, DETAIL_STREAM_TYPES_KEY))
            .expect("engine")
            .expect("read")
            .is_some()
    }

    fn has_detail(id: &str) -> bool {
        with_persistent_engine(|engine| engine.get_activity_body(id))
            .expect("engine")
            .is_some_and(|body| body.contains("icu_athlete_id"))
    }

    /// The bulk answer for each run of the newest, `r0` first, every item
    /// in the detail form with an empty interval list.
    fn mock_bulk_bodies(server: &MockServer) {
        for count in 1..=FIRST_USE_ACTIVITIES as usize {
            let ids: Vec<String> = (0..count).map(|i| format!("r{i}")).collect();
            let items: Vec<_> = ids
                .iter()
                .map(|id| {
                    json!({"id": id, "icu_athlete_id": "i1",
                           "start_date_local": "2026-09-01T08:30:00",
                           "type": "Ride", "icu_intervals": []})
                })
                .collect();
            server.mock(|when, then| {
                when.method(GET)
                    .path(format!("/athlete/i1/activities/{}", ids.join(",")))
                    .query_param("intervals", "true");
                then.status(200).json_body(json!(items));
            });
        }
    }

    /// A bulk answer for `r0` and `r1` that leaves `r0` out, so `r0` is
    /// asked for one body at a time.
    fn mock_bulk_leaving_out_r0(server: &MockServer) {
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities/r0,r1")
                .query_param("intervals", "true");
            then.status(200).json_body(json!([{
                "id": "r1", "icu_athlete_id": "i1",
                "start_date_local": "2026-09-01T08:30:00",
                "type": "Ride", "icu_intervals": []
            }]));
        });
    }

    fn mock_all_bodies(server: &MockServer) {
        mock_bulk_bodies(server);
        server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/activity/r\d/streams\.json$");
            then.status(200).json_body(json!([]));
        });
        server.mock(|when, then| {
            when.method(GET).path_matches(r"^/activity/r\d/intervals$");
            then.status(200).json_body(json!({"icu_intervals": []}));
        });
        server.mock(|when, then| {
            when.method(GET).path_matches(r"^/activity/r\d$");
            then.status(200).json_body(json!({
                "id": "r",
                "icu_athlete_id": "i1",
                "start_date_local": "2026-09-01T08:30:00",
                "type": "Ride"
            }));
        });
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_newest_five_are_made_ready_and_older_ones_are_left() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(7);
        let server = MockServer::start();
        mock_all_bodies(&server);

        run_step(&server).expect("the step");

        for id in ["r0", "r1", "r2", "r3", "r4"] {
            assert!(has_detail(id), "{id} detail");
            assert!(has_streams(id), "{id} streams: an empty body is ready");
            assert!(has_intervals(id), "{id} intervals: an empty body is ready");
        }
        for id in ["r5", "r6"] {
            assert!(!has_intervals(id), "{id} is beyond the first five");
            assert!(!has_streams(id), "{id} is beyond the first five");
        }
        restore_service();
    }

    /// A streams body of `n` points along a line, with the time series.
    fn gps_streams(n: usize, offset: f64) -> serde_json::Value {
        let lat: Vec<f64> = (0..n).map(|i| 46.0 + offset + i as f64 * 0.0005).collect();
        let lng: Vec<f64> = (0..n).map(|i| 7.0 + offset + i as f64 * 0.0005).collect();
        let time: Vec<usize> = (0..n).collect();
        json!([
            {"type": "latlng", "data": lat, "data2": lng},
            {"type": "time", "data": time},
        ])
    }

    fn stored_track_len(id: &str) -> Option<usize> {
        with_persistent_engine(|engine| engine.get_gps_track(id))
            .expect("engine")
            .map(|points| points.len())
    }

    fn has_signature(id: &str) -> bool {
        with_persistent_engine(|engine| engine.get_signature(id))
            .expect("engine")
            .is_some()
    }

    /// Scenario: the newest five have GPS streams and the athlete goes
    /// offline once the step reports completion. The raw body cache holds
    /// 8 MiB and evicts its oldest entries, so the body is not where the
    /// coordinates can live.
    ///
    /// Expected behaviour: when the step returns, each of the five has a
    /// durable track, its time series and its route signature, with no bulk
    /// request made, and the tracks survive the raw body cache being
    /// overrun.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_newest_five_have_durable_tracks_when_the_step_completes() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(5);
        let server = MockServer::start();
        mock_bulk_bodies(&server);
        for i in 0..5 {
            let id = format!("r{i}");
            server.mock(|when, then| {
                when.method(GET)
                    .path(format!("/activity/{id}/streams.json"));
                then.status(200).json_body(gps_streams(40, i as f64 * 0.1));
            });
        }
        server.mock(|when, then| {
            when.method(GET).path_matches(r"^/activity/r\d/intervals$");
            then.status(200).json_body(json!({"icu_intervals": []}));
        });
        server.mock(|when, then| {
            when.method(GET).path_matches(r"^/activity/r\d$");
            then.status(200).json_body(json!({
                "id": "r",
                "icu_athlete_id": "i1",
                "start_date_local": "2026-09-01T08:30:00",
                "type": "Ride"
            }));
        });

        run_step(&server).expect("the step");

        let overrun = "x".repeat(9 * 1024 * 1024);
        with_persistent_engine(move |engine| {
            engine
                .set_stream_body("filler", "watts", &format!("[\"{overrun}\"]"))
                .expect("filler body");
        })
        .expect("engine");

        for id in ["r0", "r1", "r2", "r3", "r4"] {
            assert_eq!(stored_track_len(id), Some(40), "{id} track");
            assert!(has_signature(id), "{id} route signature");
            let missing = with_persistent_engine(|engine| {
                engine.get_activities_missing_time_streams(&[id.to_string()])
            })
            .expect("engine");
            assert!(missing.is_empty(), "{id} time series");
        }
        restore_service();
    }

    /// Seed an activity with its detail, intervals and a cached full
    /// stream body, the state an interactive stream fetch or an earlier
    /// build leaves, with no durable track.
    fn seed_cached_bodies(id: &str, streams: &serde_json::Value) {
        let id = id.to_string();
        let streams = streams.to_string();
        with_persistent_engine(move |engine| {
            engine
                .store_activity_detail_body(
                    &id,
                    1_700_000_000,
                    r#"{"id":"r","icu_athlete_id":"i1","type":"Ride"}"#,
                )
                .expect("detail");
            engine
                .set_interval_body(&id, r#"{"icu_intervals":[]}"#)
                .expect("intervals");
            engine
                .set_stream_body(&id, DETAIL_STREAM_TYPES_KEY, &streams)
                .expect("streams");
        })
        .expect("engine");
    }

    /// Scenario: the newest five hold a cached full stream body carrying
    /// GPS and time but no durable track, and no request can be made.
    ///
    /// Expected behaviour: the step ingests each cached body, so the track,
    /// time series and route signature exist and survive the raw body
    /// cache being overrun.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cached_stream_body_without_a_track_is_ingested_offline() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(5);
        for i in 0..5 {
            seed_cached_bodies(&format!("r{i}"), &gps_streams(40, i as f64 * 0.1));
        }
        let offline = MockServer::start();
        let any = offline.mock(|when, then| {
            when.method(GET);
            then.status(500);
        });

        run_step(&offline).expect("nothing to fetch, only to ingest");
        any.assert_calls(0);

        let overrun = "x".repeat(9 * 1024 * 1024);
        with_persistent_engine(move |engine| {
            engine
                .set_stream_body("filler", "watts", &format!("[\"{overrun}\"]"))
                .expect("filler body");
        })
        .expect("engine");

        for id in ["r0", "r1", "r2", "r3", "r4"] {
            assert_eq!(stored_track_len(id), Some(40), "{id} track");
            assert!(has_signature(id), "{id} route signature");
            let missing = with_persistent_engine(|engine| {
                engine.get_activities_missing_time_streams(&[id.to_string()])
            })
            .expect("engine");
            assert!(missing.is_empty(), "{id} time series");
        }
        restore_service();
    }

    /// Scenario: a cached body has no GPS, as an indoor ride's does.
    ///
    /// Expected behaviour: nothing is owed for it and no track is made.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cached_stream_body_without_gps_owes_no_track() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(1);
        seed_cached_bodies("r0", &json!([{"type": "time", "data": [0, 1, 2]}]));

        let owed = with_persistent_engine(|engine| {
            engine.newest_activities_owing_bodies(5, DETAIL_STREAM_TYPES_KEY)
        })
        .expect("engine")
        .expect("read");

        assert!(owed.is_empty(), "{owed:?}");
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_pass_asks_for_nothing() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(2);
        let server = MockServer::start();
        mock_all_bodies(&server);
        run_step(&server).expect("first pass");

        let quiet = MockServer::start();
        let any = quiet.mock(|when, then| {
            when.method(GET);
            then.status(500);
        });
        run_step(&quiet).expect("a ready library owes nothing");
        any.assert_calls(0);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unavailable_stream_ends_its_wait_and_the_rest_still_land() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(2);
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/r0/streams.json");
            then.status(404);
        });
        server.mock(|when, then| {
            when.method(GET).path("/activity/r1/streams.json");
            then.status(410);
        });
        mock_all_bodies(&server);

        run_step(&server).expect("a permanent absence is not a failure");

        assert!(!has_streams("r0"));
        assert!(has_intervals("r0") && has_detail("r0"));
        assert!(has_intervals("r1") && has_detail("r1"));
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_transient_failure_fails_the_step_without_skipping_the_others() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(2);
        let server = MockServer::start();
        mock_bulk_leaving_out_r0(&server);
        server.mock(|when, then| {
            when.method(GET).path("/activity/r0/intervals");
            then.status(500);
        });
        mock_all_bodies(&server);

        let outcome = run_step(&server);

        assert!(outcome.is_err(), "a 500 is not a ready activity");
        assert!(!has_intervals("r0"));
        assert!(has_streams("r0") && has_detail("r0"));
        assert!(has_intervals("r1") && has_streams("r1") && has_detail("r1"));
        restore_service();
    }

    fn run_first_use_step(server: &MockServer, windows: &[ActivityWindow]) -> Result<(), NetError> {
        crate::runtime::block_on(sync_newest_activities(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            windows,
            &|| false,
        ))
    }

    fn one_day_window() -> ActivityWindow {
        ActivityWindow {
            range: ("2026-09-01".to_string(), "2026-09-01".to_string()),
            eligible_ids: None,
        }
    }

    /// Scenario: a body failed on a transient error while the summary
    /// census advanced, so the next sync owes no summary window.
    ///
    /// Expected behaviour: the first-use step still brings the missing body
    /// in, whether the plan has no window or only a single day.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_body_owed_after_a_failure_is_fetched_when_no_window_is_owed() {
        for windows in [Vec::new(), vec![one_day_window()]] {
            let _guard = serial_global_state();
            let _dir = init_global_engine();
            library_of(2);
            let failing = MockServer::start();
            mock_bulk_leaving_out_r0(&failing);
            failing.mock(|when, then| {
                when.method(GET).path("/activity/r0/intervals");
                then.status(500);
            });
            mock_all_bodies(&failing);
            assert!(run_step(&failing).is_err());
            assert!(!has_intervals("r0"));

            let recovered = MockServer::start();
            mock_all_bodies(&recovered);
            run_first_use_step(&recovered, &windows).expect("the recovered pass");

            assert!(has_intervals("r0"), "the missing body is fetched");
            restore_service();
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unavailable_body_is_not_asked_for_again() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(1);
        let server = MockServer::start();
        let gone = server.mock(|when, then| {
            when.method(GET).path("/activity/r0/streams.json");
            then.status(404);
        });
        mock_all_bodies(&server);

        run_step(&server).expect("first pass");
        run_step(&server).expect("second pass");

        gone.assert_calls(1);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rejected_credential_stops_the_step() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(2);
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET);
            then.status(401);
        });

        assert!(matches!(run_step(&server), Err(NetError::Unauthorized)));
        restore_service();
    }
}

/// Scenario: the curve is cached verbatim under `(kind, sport, days, gap)`
/// and every screen fetched its own window the first time it was opened,
/// so a range the athlete never visited online read as "No power data"
/// offline. Best Efforts All-time is the clearest case: the all-time window
/// is one nothing else ever asks for.
///
/// Expected behaviour: one sync step fills the keys the screens read for
/// every sport family present, including the Run gap variant.
mod curves {
    use super::*;
    use crate::net::governor::{Governor, NoopPolicy};
    use crate::persistence::bodies::CurveKind;
    use crate::persistence::with_persistent_engine;
    use crate::types::ActivityMetrics;

    fn transport_to(base: String) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
    }

    fn metric(id: &str, sport: &str) -> ActivityMetrics {
        ActivityMetrics {
            activity_id: id.to_string(),
            name: format!("{} {}", sport, id),
            date: 1_700_000_000,
            distance: 1000.0,
            moving_time: 600,
            elapsed_time: 600,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: sport.to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }
    }

    fn library_of(sports: &[&str]) {
        let metrics = sports
            .iter()
            .enumerate()
            .map(|(i, sport)| metric(&format!("a{i}"), sport))
            .collect::<Vec<_>>();
        with_persistent_engine(move |engine| {
            engine.set_activity_metrics(metrics).expect("store metrics");
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
    }

    fn stored(kind: CurveKind, sport: &str, days: i64, gap: bool) -> Option<String> {
        with_persistent_engine(|engine| engine.get_stored_curve(kind, sport, days, gap))
            .expect("engine")
            .expect("read")
            .map(|curve| curve.raw)
    }

    fn never_cancelled() -> impl Fn() -> bool + Sync {
        || false
    }

    #[test]
    fn a_synced_run_curve_records_one_snapshot_on_its_end_date() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Run"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/pace-curves.json")
                .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
            then.status(200).json_body(json!({"list": [{
                "id": "42d",
                "end_date_local": "2026-08-20T18:30:00",
                "days": 42,
                "paceModels": [{"type": "CS", "criticalSpeed": 4.2,
                                "dPrime": 180, "r2": 0.97}]
            }]}));
        });
        server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        for _ in 0..2 {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        }

        with_persistent_engine(|engine| {
            let (count, date, speed, d_prime, r2): (i64, i64, f64, f64, f64) = engine
                .db
                .query_row(
                    "SELECT COUNT(*), date, critical_speed, d_prime, r2
                     FROM pace_history WHERE sport_type = 'Run' AND window_days = 42",
                    [],
                    |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                        ))
                    },
                )
                .expect("snapshot");
            assert_eq!(count, 1);
            assert_eq!(date, 1_787_184_000);
            assert_eq!((speed, d_prime, r2), (4.2, 180.0, 0.97));
            assert_eq!(engine.get_pace_trend("Run").latest_pace, Some(4.2));
        })
        .expect("engine");
        restore_service();
    }

    #[test]
    fn variant_sports_sync_canonical_pace_snapshots() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["TrailRun", "OpenWaterSwim"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/pace-curves.json")
                .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
            then.status(200).json_body(json!({"list": [{
                "id": "42d",
                "end_date_local": "2026-08-20T18:30:00",
                "days": 42,
                "paceModels": [{"type": "CS", "criticalSpeed": 4.2,
                                "dPrime": 180, "r2": 0.97}]
            }]}));
        });
        server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!({"list": []}));
        });

        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            &never_cancelled(),
        ))
        .expect("variant sweep");

        with_persistent_engine(|engine| {
            for sport in ["Run", "Swim"] {
                let count: i64 = engine
                    .db
                    .query_row(
                        "SELECT COUNT(*) FROM pace_history
                         WHERE sport_type = ?1 AND window_days = 42",
                        [sport],
                        |row| row.get(0),
                    )
                    .expect("snapshot count");
                assert_eq!(count, 1, "{sport} variant must leave one snapshot");
            }
        })
        .expect("engine");
        restore_service();
    }

    fn day(text: &str) -> chrono::NaiveDate {
        chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").expect("date")
    }

    /// An activity of `sport` starting at noon local on `date`.
    fn on_day(id: &str, sport: &str, date: &str) -> ActivityMetrics {
        let mut row = metric(id, sport);
        row.date = start_date_to_timestamp(Some(&format!("{date}T12:00:00"))).expect("date");
        row
    }

    /// Every key and window stored as fetched on `fetched` (local), with the
    /// body's window ending that day, and no arrival newer than the fetch.
    fn engine_fetched_on(rows: Vec<ActivityMetrics>, fetched: &str) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine.set_activity_metrics(rows).expect("metrics");
        for &key in CURVE_KEYS {
            for &days in CURVE_DAYS {
                let body = json!({"list": [{
                    "days": days,
                    "start_date_local": format!("{fetched}T00:00:00"),
                    "end_date_local": format!("{fetched}T00:00:00"),
                }]});
                engine
                    .set_curve_body(key.kind, key.sport, days, key.gap, &body.to_string())
                    .expect("store curve");
            }
        }
        engine
    }

    fn due(engine: &PersistentEngine, today: &str) -> Vec<(&'static str, bool, i64)> {
        curve_requests_on(engine, day(today))
            .expect("plan")
            .iter()
            .map(|(key, days)| (key.sport, key.gap, *days))
            .collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_leaving_a_bounded_window_owes_that_window_only() {
        let engine = engine_fetched_on(
            vec![
                on_day("old", "VirtualRide", "2026-09-24"),
                on_day("new", "Ride", "2026-09-30"),
            ],
            "2026-10-01",
        );
        // The window ending on the 1st holds 09-24 (days = 7); the one
        // ending on the 2nd starts at 09-25.
        assert_eq!(due(&engine, "2026-10-01"), vec![]);
        assert_eq!(due(&engine, "2026-10-02"), vec![("Ride", false, 7)]);
        assert_eq!(due(&engine, "2026-10-03"), vec![("Ride", false, 7)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_with_no_activity_to_leave_owes_nothing() {
        // (label, activity day, day the family was fetched, day it is read)
        let cases = [
            (
                "a_day_with_an_activity_does_not_reowe_the_all_time_window_the_next_day",
                "2026-10-01",
                "2026-10-01",
                "2026-10-02",
            ),
            (
                "a_rollover_that_moves_no_activity_across_an_edge_owes_nothing",
                "2026-09-30",
                "2026-10-01",
                "2026-10-05",
            ),
            (
                "a_family_with_no_activity_in_either_window_owes_nothing",
                "2020-01-01",
                "2026-10-01",
                "2026-12-31",
            ),
        ];
        for (label, day, fetched, read_on) in cases {
            let engine = engine_fetched_on(vec![on_day("a", "Ride", day)], fetched);
            assert_eq!(due(&engine, read_on), vec![], "{label}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_last_in_window_activity_leaving_owes_the_window() {
        let engine = engine_fetched_on(vec![on_day("a", "Ride", "2026-09-28")], "2026-10-01");
        assert_eq!(due(&engine, "2026-10-05"), vec![]);
        assert_eq!(due(&engine, "2026-10-06"), vec![("Ride", false, 7)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn several_crossings_over_an_offline_gap_owe_each_window_crossed() {
        let engine = engine_fetched_on(
            vec![
                on_day("a", "Ride", "2026-09-20"),
                on_day("b", "Ride", "2026-08-20"),
            ],
            "2026-10-01",
        );
        // By the 25th, 09-20 has left the 30-day window and 08-20 the
        // 42-day one, while 90 days still holds both.
        assert_eq!(
            due(&engine, "2026-10-25"),
            vec![("Ride", false, 30), ("Ride", false, 42)]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_family_with_no_activity_in_either_window_owes_nothing() {
        let engine = engine_fetched_on(vec![on_day("a", "Ride", "2020-01-01")], "2026-10-01");
        assert_eq!(due(&engine, "2026-12-31"), vec![]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn run_and_swim_variants_cross_on_their_own_keys() {
        let engine = engine_fetched_on(
            vec![
                on_day("r", "TrailRun", "2026-09-24"),
                on_day("s", "OpenWaterSwim", "2026-09-24"),
            ],
            "2026-10-01",
        );
        assert_eq!(
            due(&engine, "2026-10-02"),
            vec![("Run", false, 7), ("Run", true, 7), ("Swim", false, 7),]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_body_window_end_decides_the_fetched_day_not_the_utc_fetch_stamp() {
        // The fetch stamp reads as 2026-10-01 in UTC, but the window the
        // server drew ended on the 30th local.
        let engine = engine_fetched_on(vec![on_day("a", "Ride", "2026-09-23")], "2026-09-30");
        engine
            .db
            .execute(
                "UPDATE curve_bodies SET updated_at = ?1",
                [start_date_to_timestamp(Some("2026-10-01T00:30:00")).expect("stamp")],
            )
            .expect("restamp");
        // Window ending 09-30 holds 09-23; ending 10-01 does not.
        assert_eq!(due(&engine, "2026-09-30"), vec![]);
        assert_eq!(due(&engine, "2026-10-01"), vec![("Ride", false, 7)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_listed_contributor_outside_the_local_slice_counts_as_an_edge_crossing() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .set_activity_metrics(vec![on_day("local", "Ride", "2026-09-30")])
            .expect("metrics");
        let body = json!({
            "list": [{"days": 7, "end_date_local": "2026-10-01T00:00:00"}],
            "activities": {"far": {"id": "far", "start_date_local": "2026-09-25T08:00:00"}},
        });
        engine
            .set_curve_body(CurveKind::Power, "Ride", 7, false, &body.to_string())
            .expect("store");
        let others = |engine: &PersistentEngine, today| -> Vec<i64> {
            curve_requests_on(engine, day(today))
                .expect("plan")
                .iter()
                .filter(|(key, days)| key.sport == "Ride" && *days == 7)
                .map(|(_, days)| *days)
                .collect()
        };
        assert_eq!(others(&engine, "2026-10-01"), Vec::<i64>::new());
        assert_eq!(others(&engine, "2026-10-02"), Vec::<i64>::new());
        assert_eq!(others(&engine, "2026-10-03"), vec![7]);
    }

    #[test]
    fn a_curve_never_fetched_is_always_requested() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .set_activity_metrics(vec![on_day("a", "Ride", "2026-09-30")])
            .expect("metrics");
        assert_eq!(
            due(&engine, "2026-10-01")
                .iter()
                .filter(|(sport, ..)| *sport == "Ride")
                .count(),
            CURVE_DAYS.len()
        );
    }

    #[test]
    fn test_sync_curves_refreshes_a_window_an_activity_left_and_then_settles() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let today = chrono::Local::now().date_naive();
        let edge = (today - chrono::Duration::days(8)).to_string();
        let stored_edge = edge.clone();
        with_persistent_engine(move |engine| {
            engine
                .set_activity_metrics(vec![on_day("edge", "Ride", &stored_edge)])
                .expect("store metrics");
        })
        .expect("engine");

        let server = MockServer::start();
        let mut power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
        };

        sync().expect("first sweep");
        power.assert_calls(1);
        power.delete();

        // Two days later the 8-day-old activity has left the 7-day window
        // it was in at the fetch, and no other window moved.
        stored_so_far_ago(2 * 86_400);
        let mut failing = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride")
                .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
            then.status(500);
        });
        sync().expect_err("the refresh fails");
        assert!(failing.calls() >= 1, "the 7-day refresh was attempted");
        failing.delete();

        let refreshed = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        sync().expect("the failed refresh is still owed");
        refreshed.assert_calls(1);
        sync().expect("settled");
        refreshed.assert_calls(1);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn plain_and_variant_sports_plan_one_canonical_pace_curve_each() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .set_activity_metrics(
                ["Run", "TrailRun", "Swim", "OpenWaterSwim"]
                    .iter()
                    .enumerate()
                    .map(|(i, sport)| metric(&format!("a{i}"), sport))
                    .collect(),
            )
            .expect("metrics");
        let requests = curve_requests(&engine).expect("curve plan");
        for sport in ["Run", "Swim"] {
            assert_eq!(
                requests
                    .iter()
                    .filter(|(key, days)| {
                        key.kind == CurveKind::Pace && key.sport == sport && *days == 42 && !key.gap
                    })
                    .count(),
                1,
                "{sport} family must have one canonical snapshot request"
            );
        }
    }

    #[test]
    fn every_window_the_screens_can_ask_for_is_fetched_for_every_sport() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Ride", "Swim"]);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        let pace = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ))
        .expect("the sweep");

        power.assert_calls(1);
        pace.assert_calls(1);

        assert!(
            stored(CurveKind::Power, "Ride", ALL_TIME_CURVE_DAYS, false).is_some(),
            "Best Efforts All-time is the window nothing else fetches"
        );
        assert!(stored(CurveKind::Pace, "Swim", 42, false).is_some());
        restore_service();
    }

    #[test]
    fn running_takes_the_gradient_adjusted_pace_as_a_row_of_its_own() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Run"]);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        let gap = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/pace-curves.json")
                .query_param("gap", "true");
            then.status(200)
                .json_body(json!({"list": [{"id": "42d", "distance": [400], "values": [90]}]}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ))
        .expect("the sweep");

        gap.assert_calls(1);
        power.assert_calls(0);
        assert!(
            stored(CurveKind::Pace, "Run", 42, true).is_some(),
            "the gap row is separate, and a switch flipped offline reads it"
        );
        assert!(stored(CurveKind::Pace, "Run", 42, false).is_some());
        restore_service();
    }

    #[test]
    fn test_sync_curves_fetches_ride_power_for_virtual_ride() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["VirtualRide", "GravelRide", "Walk", "WeightTraining"]);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let pace = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ))
        .expect("the sweep");

        power.assert_calls(1);
        pace.assert_calls(0);
        assert!(stored(CurveKind::Power, "Ride", ALL_TIME_CURVE_DAYS, false).is_some());
        restore_service();
    }

    /// Store an activity the way a page write does, metrics and body
    /// together, so its body's `updated_at` is when it arrived here.
    fn arrive(id: &str, sport: &str, date: i64) {
        let mut row = metric(id, sport);
        row.date = date;
        let id = id.to_string();
        with_persistent_engine(move |engine| {
            engine
                .set_activity_metrics(vec![row])
                .expect("store metrics");
            engine
                .upsert_activity_bodies(&[(id, date, "{}".to_string())])
                .expect("store body");
        })
        .expect("engine");
    }

    /// Move every stored curve's fetch and every stored body's arrival
    /// back, as if all of it happened that long before now. Answers the
    /// 42-day Ride power curve's fetch after the move.
    fn stored_so_far_ago(secs: i64) -> i64 {
        with_persistent_engine(move |engine| {
            for table in ["curve_bodies", "activity_bodies"] {
                engine
                    .db
                    .execute(
                        &format!("UPDATE {table} SET updated_at = updated_at - ?1"),
                        [secs],
                    )
                    .expect("move back");
            }
            engine
                .get_stored_curve(CurveKind::Power, "Ride", 42, false)
                .expect("read curve")
                .expect("stored curve")
                .fetched_at as i64
        })
        .expect("engine")
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_sync_curves_waits_for_newer_family_activity() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive("old", "VirtualRide", 1_700_000_000);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);
        sync();
        power.assert_calls(1);

        let fetched_at = stored_so_far_ago(3600);
        sync();
        power.assert_calls(1);

        arrive("newer", "GravelRide", fetched_at + 1);
        sync();
        power.assert_calls(2);
        sync();
        power.assert_calls(2);
        restore_service();
    }

    fn ride_power_sweep_hits(retype_to: &str) -> usize {
        let _dir = init_global_engine();
        arrive("a", "Ride", 1_700_000_000);
        arrive("b", "Ride", 1_700_000_100);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);
        stored_so_far_ago(60);
        arrive("b", retype_to, 1_700_000_100);
        sync();
        let hits = power.calls();
        restore_service();
        hits
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_retyped_across_or_within_its_family_sweeps_the_power_curve_twice() {
        // (label, type the second activity is retyped to)
        let cases = [
            (
                "an_activity_retyped_out_of_its_family_refetches_the_old_family",
                "Run",
            ),
            (
                "an_activity_retyped_within_its_family_adds_no_extra_sweep",
                "VirtualRide",
            ),
        ];
        let _guard = serial_global_state();
        for (label, retype_to) in cases {
            assert_eq!(ride_power_sweep_hits(retype_to), 2, "{label}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_upload_dated_before_the_last_sweep_refetches_its_family() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive("old", "VirtualRide", 1_700_000_000);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);

        // Started an hour before the last sweep, uploaded after it: a
        // late file, or any start within the offset of an athlete west of
        // UTC, whose local start time reads as earlier than the fetch.
        let fetched_at = stored_so_far_ago(60);
        sync();
        power.assert_calls(1);
        arrive("late", "Ride", fetched_at - 3600);
        sync();
        power.assert_calls(2);
        sync();
        power.assert_calls(2);
        restore_service();
    }

    #[test]
    fn a_reprocessed_activity_refetches_its_family() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive("ride", "Ride", 1_700_000_000);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);

        // Its `icu_sync_date` moved, so the page write stores the same
        // activity again under its old start time.
        stored_so_far_ago(60);
        sync();
        power.assert_calls(1);
        arrive("ride", "Ride", 1_700_000_000);
        sync();
        power.assert_calls(2);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn opening_a_held_activity_online_refetches_no_curve() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive("ride", "Ride", 1_700_000_000);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);

        // The detail body replaces the list row, but nothing arrived: the
        // server's curves already counted this ride.
        stored_so_far_ago(60);
        with_persistent_engine(|engine| {
            engine
                .store_activity_detail_body("ride", 1_700_000_000, r#"{"id":"ride","type":"Ride"}"#)
                .expect("store detail");
        })
        .expect("engine");
        sync();
        power.assert_calls(1);
        restore_service();
    }

    /// Store an activity the census can name, as the page write and the
    /// track write leave one: metrics, body and an `activities` row
    /// carrying its intervals.icu id.
    fn arrive_upstream(id: &str, sport: &str) {
        arrive(id, sport, 1_700_000_000);
        let (id, sport) = (id.to_string(), sport.to_string());
        with_persistent_engine(move |engine| {
            crate::persistence::library_sources::add(
                &engine.db,
                crate::persistence::library_sources::FfiSourceKind::Intervals,
                None,
                None,
                1,
            )
            .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO activities
                     (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                     VALUES (?1, ?2, 0, 0, 0, 0, 1700000000)",
                    rusqlite::params![id, sport],
                )
                .expect("store track row");
            crate::persistence::ride_sources::link_intervals(&engine.db, &id, &id, 0)
                .expect("link");
        })
        .expect("engine");
    }

    fn reconcile(census: &[&str]) -> Vec<String> {
        let census = census.iter().map(|id| id.to_string()).collect::<Vec<_>>();
        with_persistent_engine(move |engine| engine.reconcile_against_census(&census, "2099-01-01"))
            .expect("engine")
    }

    /// Scenario: the athlete deletes a ride with a bogus power spike on
    /// intervals.icu. The census removes it here, but a removal only
    /// lowers the family's newest arrival, so the sweep kept the stored
    /// curve, spike and all, until another ride arrived.
    ///
    /// Expected behaviour: the removal refetches its own family's curves
    /// once, and leaves every other family's alone.
    #[test]
    fn an_activity_removed_upstream_refetches_its_family() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive_upstream("kept", "Ride");
        arrive_upstream("gone", "VirtualRide");
        arrive_upstream("run", "Run");

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let pace = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);
        pace.assert_calls(2);

        stored_so_far_ago(60);
        assert_eq!(reconcile(&["kept", "run"]), vec!["gone".to_string()]);
        sync();
        power.assert_calls(2);
        pace.assert_calls(2);
        sync();
        power.assert_calls(2);
        restore_service();
    }

    /// The family's last activity leaves upstream. The stored curve still
    /// draws its efforts, so the sweep asks the server once more, though
    /// the library now holds nothing of that sport.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_a_familys_last_activity_refetches_its_curves() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive_upstream("gone", "Ride");
        arrive_upstream("run", "Run");

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);

        stored_so_far_ago(60);
        assert_eq!(reconcile(&["run"]), vec!["gone".to_string()]);
        sync();
        power.assert_calls(2);
        sync();
        power.assert_calls(2);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_census_that_removes_nothing_refetches_no_curve() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive_upstream("kept", "Ride");

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);

        stored_so_far_ago(60);
        assert!(reconcile(&["kept"]).is_empty());
        sync();
        power.assert_calls(1);
        restore_service();
    }

    /// Scenario: the athlete deletes an indoor ride on intervals.icu. It
    /// has no GPS, so no `activities` row, and the census never saw it:
    /// the family's curves kept its efforts for good.
    ///
    /// Expected behaviour: the census removes it and the sweep refetches
    /// its family once.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_trackless_activity_removed_upstream_refetches_its_family() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive_upstream("kept", "Ride");
        arrive("trainer", "VirtualRide", 1_700_000_000);
        with_persistent_engine(|engine| {
            crate::persistence::ride_sources::record(
                &engine.db,
                "trainer",
                crate::persistence::ride_sources::INTERVALS,
                "",
                "trainer",
                1,
            )
            .expect("holder");
        })
        .expect("engine");

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);

        stored_so_far_ago(60);
        assert_eq!(reconcile(&["kept"]), vec!["trainer".to_string()]);
        sync();
        power.assert_calls(2);
        sync();
        power.assert_calls(2);
        restore_service();
    }

    /// The only ride a section was cut from leaves upstream. The row stays
    /// for the section, and the family's curves are refetched once all the
    /// same, not on every census that finds it gone again.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_departure_kept_for_its_section_refetches_its_family_once() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive_upstream("gone", "Ride");
        arrive_upstream("kept", "Ride");
        with_persistent_engine(|engine| {
            engine
                .db
                .execute(
                    "INSERT INTO sections
                         (id, name, sport_type, section_type, polyline_blob,
                          distance_meters, visit_count, created_at, source_activity_id,
                          start_index, end_index, bounds_min_lat, bounds_max_lat,
                          bounds_min_lng, bounds_max_lng)
                     VALUES ('s1', 'Section 1', 'Ride', 'custom', x'', 1000.0, 1,
                             datetime('now'), 'gone', 0, 0, 0, 0, 0, 0)",
                    [],
                )
                .expect("store section");
        })
        .expect("engine");

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);

        stored_so_far_ago(60);
        assert!(reconcile(&["kept"]).is_empty());
        sync();
        power.assert_calls(2);

        // The next census finds it gone again, after the refetch.
        stored_so_far_ago(60);
        with_persistent_engine(|engine| {
            engine
                .db
                .execute(
                    "UPDATE settings SET value = CAST(value AS INTEGER) - 60
                     WHERE key LIKE '__curve_removed_at:%'",
                    [],
                )
                .expect("move stamps back");
        })
        .expect("engine");
        assert!(reconcile(&["kept"]).is_empty());
        sync();
        power.assert_calls(2);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_library_asks_for_nothing() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();

        let server = MockServer::start();
        let any = server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ))
        .expect("the sweep");

        any.assert_calls(0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cancelled_sweep_stops_rather_than_finishing_the_sports() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Ride"]);

        let server = MockServer::start();
        let any = server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| true,
        ))
        .expect("the sweep");

        any.assert_calls(0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_credential_ends_the_sweep_rather_than_being_carried() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Ride"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET);
            then.status(401);
        });

        let transport = transport_to(server.base_url());
        let outcome = crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ));

        assert!(
            matches!(outcome, Err(NetError::Unauthorized)),
            "a dead credential is terminal, not one more failed window"
        );
    }

    /// A Ride answer to every window at once, ending `today`, as the server
    /// sends one: no entry for the week, which held no ride. One ride 20
    /// days back holds every point of the bounded windows, one 100 days
    /// back is listed but holds no point, and one in 2020 holds the
    /// all-time hour.
    fn every_window_but_the_week(today: chrono::NaiveDate) -> serde_json::Value {
        let ago = |days: i64| (today - chrono::Duration::days(days)).to_string();
        let mut list: Vec<serde_json::Value> = [30, 42, 90, 180, 365]
            .iter()
            .map(|&days| {
                json!({
                    "id": format!("{days}d"),
                    "days": days + 1,
                    "start_date_local": format!("{}T00:00:00", ago(days)),
                    "end_date_local": format!("{today}T00:00:00"),
                    "secs": [5, 3600],
                    "values": [700, 250],
                    "activity_id": ["recent", "recent"],
                })
            })
            .collect();
        list.push(json!({
            "id": "all",
            "days": 2000,
            "start_date_local": "1986-01-01",
            "end_date_local": format!("{today}T23:59:59"),
            "secs": [5, 3600],
            "values": [700, 280],
            "activity_id": ["recent", "old"],
        }));
        json!({
            "list": list,
            "activities": {
                "recent": {"id": "recent", "start_date_local": format!("{}T09:00:00", ago(20))},
                "spring": {"id": "spring", "start_date_local": format!("{}T09:00:00", ago(100))},
                "old": {"id": "old", "start_date_local": "2020-03-01T09:00:00"},
            },
        })
    }

    fn listed(raw: &str) -> BTreeSet<String> {
        let body: serde_json::Value = serde_json::from_str(raw).expect("stored body");
        body["activities"]
            .as_object()
            .expect("activities")
            .keys()
            .cloned()
            .collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_key_owing_every_window_asks_them_in_one_request_and_stores_each() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Ride"]);
        let today = chrono::Local::now().date_naive();

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride")
                .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
            then.status(200).json_body(every_window_but_the_week(today));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
        };

        sync().expect("the sweep");
        power.assert_calls(1);

        for &days in CURVE_DAYS {
            assert!(
                stored(CurveKind::Power, "Ride", days, false).is_some(),
                "the {days}-day window is stored, not owed"
            );
        }
        assert_eq!(
            stored(CurveKind::Power, "Ride", 7, false).as_deref(),
            Some(r#"{"list":[],"activities":{}}"#),
            "a window the answer leaves out is what a lone request for it returns"
        );
        let month = stored(CurveKind::Power, "Ride", 30, false).expect("30 days");
        let month_body: serde_json::Value = serde_json::from_str(&month).expect("json");
        assert_eq!(month_body["list"].as_array().map(Vec::len), Some(1));
        assert_eq!(month_body["list"][0]["id"], "30d");
        assert_eq!(listed(&month), BTreeSet::from(["recent".to_string()]));
        assert_eq!(
            listed(&stored(CurveKind::Power, "Ride", 180, false).expect("180 days")),
            BTreeSet::from(["recent".to_string(), "spring".to_string()]),
            "a listed activity inside the window stays listed though it holds no point"
        );
        assert_eq!(
            listed(&stored(CurveKind::Power, "Ride", ALL_TIME_CURVE_DAYS, false).expect("all")),
            BTreeSet::from([
                "old".to_string(),
                "recent".to_string(),
                "spring".to_string()
            ]),
        );

        sync().expect("settled");
        power.assert_calls(1);
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_request_for_a_key_stores_none_of_its_windows_and_owes_them_all() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Ride"]);
        let today = chrono::Local::now().date_naive();

        let server = MockServer::start();
        let mut failing = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(500);
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
        };

        sync().expect_err("a failed request is not a completed step");
        for &days in CURVE_DAYS {
            assert!(stored(CurveKind::Power, "Ride", days, false).is_none());
        }
        failing.delete();

        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
            then.status(200).json_body(every_window_but_the_week(today));
        });
        sync().expect("the retry");
        power.assert_calls(1);
        for &days in CURVE_DAYS {
            assert!(stored(CurveKind::Power, "Ride", days, false).is_some());
        }
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_answer_that_is_not_a_window_list_stores_nothing() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Ride"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(200)
                .json_body(json!({"list": [{"secs": [5], "values": [700]}]}));
        });
        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ))
        .expect_err("an entry naming no window cannot be filed under one");
        for &days in CURVE_DAYS {
            assert!(stored(CurveKind::Power, "Ride", days, false).is_none());
        }
        restore_service();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_key_that_fails_does_not_cost_the_others_their_bodies() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Ride", "Swim"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(500);
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        let outcome = crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ));

        assert!(outcome.is_err(), "a failed key is not a completed step");
        assert!(
            stored(CurveKind::Pace, "Swim", 42, false).is_some(),
            "the key that landed is still on disk"
        );
        assert!(stored(CurveKind::Power, "Ride", 42, false).is_none());
        restore_service();
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_write_that_fails_announces_nothing() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    crate::runtime::block_on(store_body(
        crate::persistence::engine_install(),
        "fixture",
        String::new(),
        |_engine| Err(rusqlite::Error::InvalidQuery),
    ));
    observer::flush();

    assert!(
        bodies_announced(&recorder).is_empty(),
        "a store that failed left nothing for a woken reader to find"
    );
    crate::observer::flush();
    set_observer(None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_landing_announces_once() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    crate::runtime::block_on(store_body(
        crate::persistence::engine_install(),
        "fixture",
        "f1".into(),
        |_engine| Ok(()),
    ));
    crate::runtime::block_on(store_body(
        crate::persistence::engine_install(),
        "fixture",
        "f2".into(),
        |_engine| Ok(()),
    ));
    observer::flush();

    assert_eq!(
        bodies_announced(&recorder),
        vec!["body_stored:fixture:f1", "body_stored:fixture:f2"]
    );
    crate::observer::flush();
    set_observer(None);
}
