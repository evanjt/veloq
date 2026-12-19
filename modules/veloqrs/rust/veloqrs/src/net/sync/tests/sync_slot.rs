//! Scenario: the launch sync holds the exclusive slot for minutes, and the feed
//! opens an older window while it runs. The window is refused as busy, and
//! that refusal is not a network failure, so no reconnect or foreground ever
//! arrives to ask again.
//!
//! Expected behaviour: the engine keeps the refused window owed and starts it
//! itself once the slot frees, with no second ask from the caller.

use super::*;
use httpmock::prelude::*;
use std::time::{Duration, Instant};

const OLDEST: &str = "2019-03-01";
const NEWEST: &str = "2019-03-31";

/// Wait for `done`, failing the test with `what` if it never holds.
fn eventually(what: &str, done: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < deadline, "{what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Let whatever the test started run to its end, so the process-wide slot is
/// free for the next test.
fn settle() {
    eventually("the sync never let go of the slot", || {
        SYNC_SERVICE.snapshot().state != SyncState::Syncing
    });
}

fn listing(server: &MockServer, status: u16) -> httpmock::Mock<'_> {
    server.mock(|when, then| {
        when.method(GET).path("/athlete/1/activities");
        then.status(status).json_body(serde_json::json!([]));
    })
}

#[test]
fn a_window_refused_while_the_slot_is_held_is_fetched_when_it_frees() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("owed-window.db");
    let server = MockServer::start();
    let window = listing(&server, 200);
    let _base = test_base_url(server.base_url());
    let _creds = test_credentials();

    test_hold_sync_slot();
    assert_eq!(
        start_window_sync(OLDEST.into(), NEWEST.into()),
        FfiStartOutcome::Busy
    );
    assert_eq!(window.calls(), 0, "nothing runs while the slot is held");

    SYNC_SERVICE.finish(SyncState::Idle, None, true);

    eventually("the refused window was never fetched", || {
        window.calls() > 0
    });
    settle();
}

/// The windows a test service was asked to start, in order.
type Started = Arc<Mutex<Vec<(String, String)>>>;

/// A service whose owed windows are recorded rather than fetched, and whose
/// record says which were started.
fn recording_service() -> (Arc<SyncService>, Started) {
    let started: Started = Arc::new(Mutex::new(Vec::new()));
    let record = Arc::clone(&started);
    let svc = SyncService::starting_windows_with(move |oldest, newest| {
        record.lock().unwrap().push((oldest, newest));
    });
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    (Arc::new(svc), started)
}

/// A service whose owed-window start takes the slot, as a real window does.
fn claiming_service() -> (Arc<SyncService>, Started) {
    let started: Started = Arc::new(Mutex::new(Vec::new()));
    let record = Arc::clone(&started);
    let svc: Arc<std::sync::OnceLock<Arc<SyncService>>> = Arc::new(std::sync::OnceLock::new());
    let handle = Arc::clone(&svc);
    let built = Arc::new(SyncService::starting_windows_with(move |oldest, newest| {
        record
            .lock()
            .unwrap()
            .push((oldest.clone(), newest.clone()));
        let svc = handle.get().expect("the service is built");
        svc.claim_slot_for(SyncRequest::Window { oldest, newest })
            .expect("the slot is free when an owed window starts");
    }));
    built.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    let _ = svc.set(Arc::clone(&built));
    (built, started)
}

fn window(oldest: &str, newest: &str) -> SyncRequest {
    SyncRequest::Window {
        oldest: oldest.into(),
        newest: newest.into(),
    }
}

fn pair(oldest: &str, newest: &str) -> (String, String) {
    (oldest.to_string(), newest.to_string())
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_asked_twice_while_the_slot_is_held_starts_once_when_it_frees() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, started) = recording_service();
    svc.claim_slot().expect("the slot is free");

    for _ in 0..2 {
        assert_eq!(
            svc.try_start_for(window(OLDEST, NEWEST)).err(),
            Some(FfiStartOutcome::Busy)
        );
    }
    assert!(
        started.lock().unwrap().is_empty(),
        "nothing starts while the slot is held"
    );

    svc.finish(SyncState::Idle, None, true);
    assert_eq!(*started.lock().unwrap(), vec![pair(OLDEST, NEWEST)]);

    svc.finish(SyncState::Idle, None, true);
    assert_eq!(
        started.lock().unwrap().len(),
        1,
        "an owed window is started once"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn owed_windows_start_one_per_free_slot_in_the_order_they_were_asked() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, started) = claiming_service();
    svc.claim_slot().expect("the slot is free");
    let _ = svc.try_start_for(window("2019-03-01", "2019-03-31"));
    let _ = svc.try_start_for(window("2019-02-01", "2019-02-28"));

    svc.finish(
        SyncState::Idle,
        Some(SyncFailure::new(FfiSyncErrorReason::Network, "timed out")),
        false,
    );
    assert_eq!(
        *started.lock().unwrap(),
        vec![pair("2019-03-01", "2019-03-31")],
        "a failed run frees the slot too, and the first owed window takes it"
    );

    svc.finish(SyncState::Idle, None, true);
    assert_eq!(
        *started.lock().unwrap(),
        vec![
            pair("2019-03-01", "2019-03-31"),
            pair("2019-02-01", "2019-02-28")
        ]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_owed_window_that_does_not_take_the_slot_passes_to_the_next() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, started) = recording_service();
    svc.claim_slot().expect("the slot is free");
    let _ = svc.try_start_for(window("2019-03-01", "2019-03-31"));
    let _ = svc.try_start_for(window("2019-02-01", "2019-02-28"));

    svc.finish(SyncState::Idle, None, true);

    assert_eq!(
        *started.lock().unwrap(),
        vec![
            pair("2019-03-01", "2019-03-31"),
            pair("2019-02-01", "2019-02-28")
        ],
        "a window that landed meanwhile answers without running, and must not strand the rest"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_parked_credential_starts_no_owed_window() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, started) = recording_service();
    svc.claim_slot().expect("the slot is free");
    let _ = svc.try_start_for(window(OLDEST, NEWEST));

    svc.park_auth_expired_now();
    svc.finish(SyncState::Idle, None, false);

    assert!(started.lock().unwrap().is_empty());
}

#[test]
fn a_window_owed_to_an_athlete_who_signed_out_is_dropped() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, started) = recording_service();
    svc.claim_slot().expect("the slot is free");
    let _ = svc.try_start_for(window(OLDEST, NEWEST));

    svc.set_credentials(AuthKind::ApiKey, "other".into(), "i2".into());
    svc.finish(SyncState::Idle, None, true);
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, None, true);

    assert!(started.lock().unwrap().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_default_sync_refused_busy_is_not_kept_owed() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, started) = recording_service();
    svc.claim_slot().expect("the slot is free");
    assert_eq!(svc.claim_slot().err(), Some(FfiStartOutcome::Busy));

    svc.finish(SyncState::Idle, None, true);

    assert!(started.lock().unwrap().is_empty());
    assert_eq!(svc.snapshot().state, SyncState::Idle);
}

/// What a test service was asked to start, default runs and windows alike.
type Runs = Arc<Mutex<Vec<SyncRequest>>>;

/// A service whose owed runs are recorded rather than started, signed in as
/// `i1`.
fn recording_runs() -> (Arc<SyncService>, Runs) {
    let runs: Runs = Arc::new(Mutex::new(Vec::new()));
    let full = Arc::clone(&runs);
    let windows = Arc::clone(&runs);
    let svc = SyncService::starting_with(
        move |force, _| {
            full.lock().unwrap().push(SyncRequest::Full { force });
            FfiStartOutcome::Started
        },
        move |oldest, newest, _| {
            windows
                .lock()
                .unwrap()
                .push(SyncRequest::Window { oldest, newest });
            FfiStartOutcome::Started
        },
    );
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    (Arc::new(svc), runs)
}

fn full() -> SyncRequest {
    SyncRequest::Full { force: false }
}

fn failure(reason: FfiSyncErrorReason) -> Option<SyncFailure> {
    Some(SyncFailure::new(reason, "failed"))
}

/// Scenario: the connection drops while a run is fetching, so the run settles
/// with a network failure and nothing it asked for landed. No later ask comes
/// from the screen that wanted it.
///
/// Expected behaviour: the engine keeps the run owed to the connection and
/// starts it again on the online edge, once, and not before.
#[test]
fn a_run_that_failed_on_the_network_starts_again_on_the_online_edge() {
    let _serial = crate::test_globals::serial_global_state();
    for request in [full(), window(OLDEST, NEWEST)] {
        let (svc, runs) = recording_runs();
        svc.claim_slot_for(request.clone())
            .expect("the slot is free");
        svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);
        assert!(
            runs.lock().unwrap().is_empty(),
            "a failed run waits for the connection rather than looping"
        );

        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, None, true);
        assert!(
            runs.lock().unwrap().is_empty(),
            "a freed slot is not what a network failure waits for"
        );

        svc.reconnected();
        assert_eq!(*runs.lock().unwrap(), vec![request.clone()]);

        svc.reconnected();
        assert_eq!(
            runs.lock().unwrap().len(),
            1,
            "an edge starts a failed run once"
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_that_settled_cleanly_or_was_cancelled_owes_the_edge_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot_for(window(OLDEST, NEWEST))
        .expect("the slot is free");
    svc.finish(SyncState::Idle, None, true);

    svc.claim_slot().expect("the slot is free");
    svc.request_cancel();
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);

    svc.reconnected();
    assert!(runs.lock().unwrap().is_empty());
}

/// A full disk, a missing credential or an unreadable file is not cured by
/// the connection coming back, so the edge does not spend a run on it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failure_no_connection_cures_is_not_started_on_the_edge() {
    let _serial = crate::test_globals::serial_global_state();
    for reason in [
        FfiSyncErrorReason::StorageFull,
        FfiSyncErrorReason::NotConfigured,
        FfiSyncErrorReason::Storage,
    ] {
        let (svc, runs) = recording_runs();
        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, failure(reason), false);
        svc.reconnected();
        assert!(runs.lock().unwrap().is_empty(), "{reason:?} was retried");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_parked_credential_starts_nothing_on_the_edge() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);

    svc.park_auth_expired_now();
    svc.reconnected();

    assert!(runs.lock().unwrap().is_empty());
}

#[test]
fn a_failed_run_owed_to_an_athlete_who_signed_out_is_dropped_on_the_edge() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot_for(window(OLDEST, NEWEST))
        .expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);

    svc.set_credentials(AuthKind::ApiKey, "other".into(), "i2".into());
    svc.reconnected();

    assert!(runs.lock().unwrap().is_empty());
}

/// An edge that arrives while another run holds the slot leaves the failed
/// run to that run's finish, as a refused window waits.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_run_whose_edge_finds_the_slot_held_starts_when_it_frees() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot_for(window(OLDEST, NEWEST))
        .expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Server), false);

    svc.claim_slot().expect("the slot is free");
    svc.reconnected();
    assert!(runs.lock().unwrap().is_empty());

    svc.finish(SyncState::Idle, None, true);
    assert_eq!(*runs.lock().unwrap(), vec![window(OLDEST, NEWEST)]);
}

/// Scenario: a window holds the slot when the default sync is asked for, or
/// the athlete signed out and back in as someone else while the first one's
/// sync was still running. Neither run covers what the refused default sync
/// would have fetched.
///
/// Expected behaviour: the refused default sync is kept owed and starts when
/// the slot frees, with no second ask from the caller.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_default_sync_refused_behind_a_window_starts_when_the_slot_frees() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot_for(window(OLDEST, NEWEST))
        .expect("the slot is free");
    assert_eq!(svc.claim_slot().err(), Some(FfiStartOutcome::Busy));
    assert_eq!(svc.claim_slot().err(), Some(FfiStartOutcome::Busy));

    svc.finish(SyncState::Idle, None, true);

    assert_eq!(*runs.lock().unwrap(), vec![full()]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_default_sync_refused_behind_another_athletes_run_starts_for_the_new_athlete() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");

    svc.clear_credentials();
    svc.set_credentials(AuthKind::ApiKey, "other".into(), "i2".into());
    assert_eq!(svc.claim_slot().err(), Some(FfiStartOutcome::Busy));

    svc.finish(SyncState::Idle, None, false);

    assert_eq!(*runs.lock().unwrap(), vec![full()]);
}

/// Scenario: the global service, driven through the FFI's connectivity push.
/// A window whose server could not be reached fails, and the athlete's
/// screen asks nothing again.
///
/// Expected behaviour: the offline-to-online push starts the window again and
/// it is fetched.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pushed_online_edge_fetches_a_window_that_failed() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("reconnect-window.db");
    let _creds = test_credentials();
    crate::net::connectivity::reset();

    let unreachable = {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("a free port");
        let port = listener.local_addr().expect("an address").port();
        drop(listener);
        format!("http://127.0.0.1:{port}")
    };
    let base = test_base_url(unreachable);
    assert_eq!(
        start_window_sync(OLDEST.into(), NEWEST.into()),
        FfiStartOutcome::Started
    );
    settle();
    drop(base);

    let server = MockServer::start();
    let window = listing(&server, 200);
    let _base = test_base_url(server.base_url());

    crate::ffi::set_network_online(false, false);
    assert_eq!(window.calls(), 0, "nothing is asked while offline");
    crate::ffi::set_network_online(true, false);

    eventually("the failed window was never fetched again", || {
        window.calls() > 0
    });
    settle();
    crate::net::connectivity::reset();
}

/// Scenario: the athlete leaves the app and comes back to it later. Nothing
/// on screen asks for a sync: the return is a lifecycle fact, and deciding
/// what it starts is the service's.
///
/// Expected behaviour: a return starts the default sync, leaving the profile
/// to its age gate, and a second return while nothing settled starts it again
/// rather than being latched away.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_from_the_background_starts_the_default_sync() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();

    svc.foregrounded();
    assert_eq!(*runs.lock().unwrap(), vec![full()]);

    svc.foregrounded();
    assert_eq!(*runs.lock().unwrap(), vec![full(), full()]);
}

/// Scenario: the default sync is running for the signed-in athlete when the
/// athlete returns to the app.
///
/// Expected behaviour: the run in flight already fetches what the return asks
/// for, so nothing is owed behind it and its finish starts no second default
/// sync.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_during_a_default_sync_owes_nothing_behind_it() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");

    svc.foregrounded();
    svc.finish(SyncState::Idle, None, true);

    assert!(runs.lock().unwrap().is_empty());
}

/// Scenario: a window is running when the athlete returns to the app. A window
/// fetches only its own range, so the default sync is not covered by it.
///
/// Expected behaviour: the return owes the default sync, which starts when the
/// window's finish frees the slot.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_during_a_window_owes_the_default_sync_behind_it() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot_for(window(OLDEST, NEWEST))
        .expect("the slot is free");

    svc.foregrounded();
    assert!(
        runs.lock().unwrap().is_empty(),
        "held while the window runs"
    );

    svc.finish(SyncState::Idle, None, true);
    assert_eq!(*runs.lock().unwrap(), vec![full()]);
}

/// Scenario: a default sync failed on the network in the background and is
/// owed to the connection. The resume sleeper starts a new default sync before
/// any online edge, and the athlete returns while it runs.
///
/// Expected behaviour: the running default sync fetches what the failed one
/// left owed, so the return does not owe it a second time and the finish
/// starts nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_during_a_default_sync_drops_the_run_a_failure_left_owed() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);
    svc.claim_slot().expect("the slot is free");

    svc.foregrounded();
    svc.finish(SyncState::Idle, None, true);

    assert!(runs.lock().unwrap().is_empty());
}

/// Scenario: the same failed default sync is owed to the connection, and the
/// default sync that replaced it is running when the online edge arrives.
///
/// Expected behaviour: the edge does not move the owed default sync onto the
/// slot, because the run in flight already fetches it, so the finish starts
/// nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_online_edge_during_a_default_sync_drops_the_run_a_failure_left_owed() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);
    svc.claim_slot().expect("the slot is free");

    svc.reconnected();
    svc.finish(SyncState::Idle, None, true);

    assert!(runs.lock().unwrap().is_empty());
}

/// A run that settled with an error is asked again by the next return, which
/// is the retry the service holds now rather than a screen's hook.
#[test]
fn a_return_after_a_failed_sync_starts_it_again() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Server), false);

    svc.foregrounded();

    assert_eq!(*runs.lock().unwrap(), vec![full()]);
}

/// Scenario: a window failed on the network while the phone never read as
/// offline, so no online edge is coming. The athlete returns to the app.
///
/// Expected behaviour: the return starts the failed window as well as the
/// default sync, and a later online edge does not start either a second time.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_starts_the_window_that_failed_while_online() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot_for(window(OLDEST, NEWEST))
        .expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);

    svc.foregrounded();
    assert_eq!(*runs.lock().unwrap(), vec![window(OLDEST, NEWEST), full()]);

    svc.reconnected();
    assert_eq!(runs.lock().unwrap().len(), 2, "the edge repeated a run");
}

/// A default sync that failed is owed to the connection too, and the return
/// that starts it must not leave a second copy for the next edge.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_after_a_failed_default_sync_leaves_nothing_for_the_edge() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);

    svc.foregrounded();
    svc.reconnected();

    assert_eq!(*runs.lock().unwrap(), vec![full()]);
}

/// Scenario: the one short-wait retry was spent while the app was in the
/// background, on a failure and the failure its retry met, and no clean run
/// followed. The athlete returns, and the return's own sync fails as well,
/// on a radio still reconnecting.
///
/// Expected behaviour: the return is a fresh attempt, so the failure it meets
/// is chased by one retry before the banner draws, as a first failure is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_rearms_the_one_retry() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);
    svc.retry_transient_failure();
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);
    assert_eq!(svc.snapshot().retry_at_ms, None, "the retry is spent");

    svc.foregrounded();
    assert!(
        !runs.lock().unwrap().is_empty(),
        "the return started nothing"
    );
    svc.claim_slot().expect("the slot is free");
    svc.finish(SyncState::Idle, failure(FfiSyncErrorReason::Network), false);

    assert!(
        svc.snapshot().retry_at_ms.is_some(),
        "the failure the return met was not chased"
    );
}

/// Scenario: a run failed on the network in the background and its retry
/// failed too, so the failure stands with no retry pending. The athlete
/// returns, and the sync the return asks for is held, so nothing claims the
/// slot and nothing would clear the failure.
///
/// Expected behaviour: a failure the return asks again is not current, so the
/// return drops it. The fresh attempt's own finish decides the banner.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_drops_the_transient_failure_it_asks_again() {
    let _serial = crate::test_globals::serial_global_state();
    for reason in [FfiSyncErrorReason::Network, FfiSyncErrorReason::Server] {
        let (svc, runs) = recording_runs();
        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, failure(reason), false);
        svc.retry_transient_failure();
        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, failure(reason), false);
        assert!(svc.snapshot().last_error.is_some(), "{reason:?}");

        svc.foregrounded();

        let after = svc.snapshot();
        assert_eq!(after.last_error, None, "{reason:?}: the failure stood");
        assert_eq!(after.last_error_reason, None, "{reason:?}");
        assert!(
            !runs.lock().unwrap().is_empty(),
            "{reason:?}: nothing asked"
        );
    }
}

/// A failure the connection cannot cure is not asked again by the return, so
/// it stands until the sync the return starts settles.
#[test]
fn a_return_leaves_a_storage_failure_standing() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, _runs) = recording_runs();
    svc.claim_slot().expect("the slot is free");
    svc.finish(
        SyncState::Idle,
        failure(FfiSyncErrorReason::StorageFull),
        false,
    );

    svc.foregrounded();

    assert_eq!(
        svc.snapshot().last_error_reason,
        Some(FfiSyncErrorReason::StorageFull)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_while_the_credential_is_parked_starts_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.park_auth_expired_now();

    svc.foregrounded();

    assert!(runs.lock().unwrap().is_empty());
}

/// Demo mode and a signed-out install hold no credential, so there is no
/// athlete to sync for.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_return_with_no_credential_starts_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let (svc, runs) = recording_runs();
    svc.clear_credentials();

    svc.foregrounded();

    assert!(runs.lock().unwrap().is_empty());
}

/// Scenario: the global service, driven through the FFI's connectivity push
/// as the network provider makes it on a return from the background.
///
/// Expected behaviour: the push that says it is a return starts a sync that
/// reaches the server, and the same push without the return, the provider's
/// quarter-hour re-read, starts nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pushed_foreground_return_starts_a_sync() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("foreground-sync.db");
    let _creds = test_credentials();
    crate::net::connectivity::reset();
    let server = MockServer::start();
    let any = server.mock(|when, then| {
        when.method(GET);
        then.status(200).json_body(serde_json::json!([]));
    });
    let _base = test_base_url(server.base_url());

    crate::ffi::set_network_online(true, false);
    assert_eq!(
        SYNC_SERVICE.snapshot().state,
        SyncState::Idle,
        "a re-read that is not a return starts nothing"
    );
    assert_eq!(any.calls(), 0);

    crate::ffi::set_network_online(true, true);
    eventually("the return never reached the server", || any.calls() > 0);
    settle();
    crate::net::connectivity::reset();
}

/// Scenario: a run fails on the network while the phone never reads as
/// offline, so no online edge and no return to the foreground follows.
///
/// Expected behaviour: the first such failure is chased by one retry after a
/// short wait, announced as a pending retry so the banner holds back. The
/// retry starts the run again without an edge. A second failure in a row is
/// not chased: it leaves no retry pending and the banner shows.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_first_transient_failure_is_retried_once_without_an_edge() {
    let _serial = crate::test_globals::serial_global_state();
    for reason in [FfiSyncErrorReason::Network, FfiSyncErrorReason::Server] {
        let (svc, runs) = recording_runs();
        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, failure(reason), false);
        let first = svc.snapshot();
        assert!(first.retry_at_ms.is_some(), "{reason:?}: no retry pending");
        assert!(
            runs.lock().unwrap().is_empty(),
            "the retry waits its backoff"
        );

        svc.retry_transient_failure();
        assert_eq!(*runs.lock().unwrap(), vec![full()], "{reason:?}");

        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, failure(reason), false);
        assert_eq!(
            svc.snapshot().retry_at_ms,
            None,
            "{reason:?}: a repeated failure was chased again"
        );

        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, None, true);
        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, failure(reason), false);
        assert!(
            svc.snapshot().retry_at_ms.is_some(),
            "{reason:?}: a success did not rearm the retry"
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failure_no_short_wait_cures_leaves_no_retry_pending() {
    let _serial = crate::test_globals::serial_global_state();
    for reason in [
        FfiSyncErrorReason::StorageFull,
        FfiSyncErrorReason::Unauthorized,
    ] {
        let (svc, _runs) = recording_runs();
        svc.claim_slot().expect("the slot is free");
        svc.finish(SyncState::Idle, failure(reason), false);
        assert_eq!(svc.snapshot().retry_at_ms, None, "{reason:?}");
    }
}

fn service_signed_in_as(server: &MockServer, secret: &str) -> SyncService {
    let svc = SyncService::new();
    *svc.base_url.lock().unwrap() = server.base_url();
    svc.set_credentials(AuthKind::ApiKey, secret.into(), "i1".into());
    svc
}

/// Scenario: a request built on a token that a later sign-in replaced is
/// refused, and the refusal is confirmed on the same old token.
///
/// Expected behaviour: the new credential is not parked and the slot is free.
#[test]
fn a_rejection_on_a_replaced_token_leaves_the_new_credential_standing() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(401);
    });
    let svc = service_signed_in_as(&server, "old");
    let stale = svc.build_session().unwrap();
    svc.set_credentials(AuthKind::ApiKey, "new".into(), "i1".into());

    crate::runtime::block_on(svc.park_if_rejected(&stale));

    assert_ne!(svc.snapshot().state, SyncState::AuthExpired);
    assert!(svc.claim_slot().is_ok());
}

#[test]
fn a_rejection_on_the_held_token_still_parks() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(401);
    });
    let svc = service_signed_in_as(&server, "held");
    let session = svc.build_session().unwrap();

    crate::runtime::block_on(svc.park_if_rejected(&session));

    assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
    assert_eq!(svc.claim_slot(), Err(FfiStartOutcome::NotConfigured));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rejection_on_a_cleared_token_does_not_park() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(401);
    });
    let svc = service_signed_in_as(&server, "old");
    let stale = svc.build_session().unwrap();
    svc.clear_credentials();

    crate::runtime::block_on(svc.park_if_rejected(&stale));

    assert_ne!(svc.snapshot().state, SyncState::AuthExpired);
}

/// Scenario: a run is parked, the athlete signs in again and a new run claims
/// the slot, then the first run's task reaches its own finish.
///
/// Expected behaviour: the new run keeps the slot.
#[test]
fn a_parked_runs_late_finish_leaves_the_next_runs_slot_held() {
    let server = MockServer::start();
    let svc = service_signed_in_as(&server, "old");
    let first = svc.try_start().expect("first run claims the slot");
    svc.park_auth_expired_now();
    svc.set_credentials(AuthKind::ApiKey, "new".into(), "i1".into());
    let second = svc.try_start().expect("second run claims the slot");

    svc.finish_run(&first, SyncState::Idle, None, true);

    assert_eq!(svc.snapshot().state, SyncState::Syncing);
    assert_eq!(svc.claim_slot(), Err(FfiStartOutcome::Busy));

    svc.finish_run(&second, SyncState::Idle, None, true);
    assert_eq!(svc.snapshot().state, SyncState::Idle);
    assert!(svc.claim_slot().is_ok());
}

/// Scenario: a run ends on a refusal that sets a time to ask again.
///
/// Expected behaviour: it is paused and stamps no error on its source; a time
/// already past, or none, is a failure that is stamped.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_with_a_pending_time_is_paused_and_one_without_is_not() {
    let now = chrono::Utc::now();
    let ahead = Some(now + chrono::Duration::seconds(30));
    let behind = Some(now - chrono::Duration::seconds(30));

    assert!(run_is_paused(ahead, None, None, now));
    assert!(run_is_paused(None, ahead, None, now));
    assert!(run_is_paused(None, None, ahead, now));
    assert!(!run_is_paused(None, None, None, now));
    assert!(!run_is_paused(behind, behind, behind, now));
}

/// Scenario: a return to the foreground and a screen's window both find the
/// slot held by a sync the engine started itself.
///
/// Expected behaviour: each owed run starts once the slot frees, carrying what
/// asked for it, so the history says why each ran.
#[test]
fn an_owed_run_starts_with_the_cause_that_asked_for_it() {
    let causes: Arc<Mutex<Vec<SyncCause>>> = Arc::new(Mutex::new(Vec::new()));
    let full = Arc::clone(&causes);
    let windows = Arc::clone(&causes);
    let svc = SyncService::starting_with(
        move |_, cause| {
            full.lock().unwrap().push(cause);
            FfiStartOutcome::Started
        },
        move |_, _, cause| {
            windows.lock().unwrap().push(cause);
            FfiStartOutcome::Started
        },
    );
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    svc.claim_slot_for(window("2019-01-01", "2019-01-31"))
        .expect("the slot was free");

    svc.foregrounded();
    assert_eq!(
        svc.claim_run_for(window(OLDEST, NEWEST), SyncCause::Navigation),
        Err(FfiStartOutcome::Busy)
    );
    assert!(
        causes.lock().unwrap().is_empty(),
        "nothing starts while held"
    );

    svc.finish(SyncState::Idle, None, true);

    assert_eq!(
        *causes.lock().unwrap(),
        vec![SyncCause::Foreground, SyncCause::Navigation]
    );
}
