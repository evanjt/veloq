use super::*;
use crate::poison::Recover;
use crate::test_globals::serial_global_state;
use httpmock::prelude::*;

fn aim_service_at(server: &MockServer) {
    *SYNC_SERVICE.base_url.lock_recover() = server.base_url();
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "k".into(), "i1".into());
}

fn restore_service() {
    SYNC_SERVICE.clear_credentials();
    SYNC_SERVICE.finish(SyncState::Idle, None, false);
    *SYNC_SERVICE.base_url.lock_recover() = crate::net::LIVE_BASE_URL.to_string();
}

/// Run the call the way uniffi's foreign executor does: on a plain thread
/// that polls the future itself with no tokio runtime entered, so anything
/// reaching the reactor inline panics instead of working.
fn off_the_runtime<F>(call: F) -> FfiCallOutcome
where
    F: FnOnce() -> FfiCallOutcome + Send + 'static,
{
    std::thread::spawn(call)
        .join()
        .expect("the write panicked instead of reporting the refusal")
}

/// Scenario: a sign-in lands between the app's owner check and the post,
/// so the credential the engine holds belongs to a different athlete than
/// the one the ride was recorded for.
///
/// Expected behaviour: both posting calls refuse before any request leaves.
#[test]
fn a_post_for_another_athlete_is_refused_before_it_is_sent() {
    let _guard = serial_global_state();
    let server = MockServer::start();
    let any = server.mock(|when, then| {
        when.any_request();
        then.status(200).json_body(serde_json::json!({"id": "x"}));
    });
    aim_service_at(&server);

    let upload = futures::executor::block_on(send_activity_file(
        Some("i2".into()),
        "/nowhere.fit".into(),
        "ride.fit".into(),
        UploadFields {
            external_id: "ride".into(),
            ..Default::default()
        },
    ));
    let manual = futures::executor::block_on(send_manual_activity(
        Some("i2".into()),
        ManualActivityBody {
            activity_type: "Ride".into(),
            name: "Spin".into(),
            start_date_local: "2026-01-01T07:00:00".into(),
            elapsed_time: 3600,
            moving_time: None,
            distance: None,
            total_elevation_gain: None,
            average_heartrate: None,
            description: None,
            trainer: false,
            commute: false,
            external_id: None,
        },
    ));

    assert_eq!(upload.kind, FfiCallKind::OtherAthlete);
    assert_eq!(manual.kind, FfiCallKind::OtherAthlete);
    any.assert_calls(0);
    restore_service();
}

/// Scenario: the account changes between the upload and its follow-ups.
/// Expected behaviour: the read-back and the effort for the other athlete's
/// ride are refused before any request leaves.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_read_back_or_effort_for_another_athlete_is_refused_before_it_is_sent() {
    let _guard = serial_global_state();
    let server = MockServer::start();
    let any = server.mock(|when, then| {
        when.any_request();
        then.status(200).json_body(serde_json::json!({"id": "x"}));
    });
    aim_service_at(&server);

    let read = futures::executor::block_on(read_back_activity(Some("i2".into()), "a9".into()));
    let effort = futures::executor::block_on(send_activity_rpe(Some("i2".into()), "a9".into(), 7));

    assert_eq!(read.kind, FfiCallKind::OtherAthlete);
    assert_eq!(effort.kind, FfiCallKind::OtherAthlete);
    any.assert_calls(0);
    restore_service();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_post_for_the_held_athlete_or_an_unstamped_ride_is_not_refused() {
    assert!(athlete_mismatch("i1", Some("i1")).is_none());
    assert!(athlete_mismatch("i1", None).is_none());
    assert!(athlete_mismatch("i1", Some("i2")).is_some());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_confirmed_refusal_parks_the_session_when_polled_off_the_runtime() {
    let _guard = serial_global_state();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a9");
        then.status(401);
    });
    let profile = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(401);
    });
    aim_service_at(&server);

    let outcome =
        off_the_runtime(|| futures::executor::block_on(read_back_activity(None, "a9".into())));

    assert_eq!(outcome.kind, FfiCallKind::Unauthorized);
    profile.assert();
    assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::AuthExpired);
    restore_service();
}

/// Scenario: a token expires while a sync is running. An on-demand fetch
/// confirms the 401 and parked the service by calling `finish`, which
/// releases the running slot. A second sync then started on the dead
/// token, and the first sync's own tail wrote `Idle` over `AuthExpired`,
/// so the athlete was never told the session was gone.
///
/// Expected behaviour: the park is a latch. It survives the running
/// sync's own terminal transition, and nothing new begins behind it until
/// a credential is set or cleared.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_park_survives_the_running_syncs_own_finish() {
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin(), "a sync is running");

    svc.park_auth_expired_now();
    assert_eq!(svc.snapshot().state, SyncState::AuthExpired);
    assert!(
        !svc.try_begin(),
        "nothing new starts on a credential already rejected"
    );

    // The run that was already going reaches its own end and reports it.
    svc.finish(SyncState::Idle, None, true);
    assert_eq!(
        svc.snapshot().state,
        SyncState::AuthExpired,
        "the parked state is not overwritten by the tail of the run it interrupted"
    );
    assert_eq!(
        svc.snapshot().last_error_reason,
        Some(FfiSyncErrorReason::Unauthorized)
    );
    assert!(!svc.try_begin(), "still parked after the run ended");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_re_auth_releases_the_park_and_a_sign_out_does_too() {
    for sign_out in [false, true] {
        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        svc.park_auth_expired_now();
        svc.finish(SyncState::Idle, None, true);
        assert!(!svc.try_begin());

        if sign_out {
            svc.clear_credentials();
        }
        svc.set_credentials(AuthKind::ApiKey, "fresh".into(), "i1".into());

        assert!(
            svc.try_begin(),
            "a credential the athlete just gave is not the one that was rejected"
        );
        assert_eq!(svc.snapshot().state, SyncState::Syncing);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unconfirmed_refusal_leaves_the_session_standing() {
    let _guard = serial_global_state();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a9");
        then.status(401);
    });
    let profile = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200).body("{}");
    });
    aim_service_at(&server);

    let outcome =
        off_the_runtime(|| futures::executor::block_on(read_back_activity(None, "a9".into())));

    assert_eq!(outcome.kind, FfiCallKind::Unauthorized);
    profile.assert();
    assert_ne!(SYNC_SERVICE.snapshot().state, SyncState::AuthExpired);
    restore_service();
}
