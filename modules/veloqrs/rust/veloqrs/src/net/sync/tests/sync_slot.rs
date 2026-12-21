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

fn window(oldest: &str, newest: &str) -> SyncRequest {
    SyncRequest::Window {
        oldest: oldest.into(),
        newest: newest.into(),
    }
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
