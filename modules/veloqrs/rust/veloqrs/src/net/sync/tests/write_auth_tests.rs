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
        ManualEntry {
            sport: "Ride".into(),
            name: "Spin".into(),
            start_local: "2026-01-01T07:00:00".into(),
            elapsed_s: 3600,
            moving_s: None,
            distance_m: None,
            elevation_gain_m: None,
            avg_heartrate_bpm: None,
            description: None,
            trainer: false,
            commute: false,
            external_ref: "ride".into(),
        },
    ));

    assert_eq!(upload.kind, FfiCallKind::OtherAthlete);
    assert_eq!(manual.kind, FfiCallKind::OtherAthlete);
    any.assert_calls(0);
    restore_service();
}

fn held_link_answer(server: &MockServer, kind: AuthKind) -> FfiDisconnectApp {
    *SYNC_SERVICE.base_url.lock_recover() = server.base_url();
    SYNC_SERVICE.set_credentials(kind, "tok".into(), "i1".into());
    futures::executor::block_on(disconnect_held_app())
}

/// Expected behaviour: an OAuth session sends the one DELETE and answers
/// ended, and the credential is still held for the caller to forget.
#[test]
fn an_oauth_session_ends_the_link() {
    let _guard = serial_global_state();
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(DELETE)
            .path("/disconnect-app")
            .header("Authorization", "Bearer tok");
        then.status(200);
    });

    let answer = held_link_answer(&server, AuthKind::OAuth);

    assert_eq!(answer, FfiDisconnectApp::Ended);
    mock.assert_calls(1);
    assert_eq!(SYNC_SERVICE.held_kind(), Some(AuthKind::OAuth));
    restore_service();
}

/// Expected behaviour: an API key is the athlete's own key, so nothing is sent.
#[test]
fn an_api_key_session_sends_nothing() {
    let _guard = serial_global_state();
    let server = MockServer::start();
    let any = server.mock(|when, then| {
        when.any_request();
        then.status(200);
    });

    let answer = held_link_answer(&server, AuthKind::ApiKey);

    assert_eq!(answer, FfiDisconnectApp::NoOAuthToken);
    any.assert_calls(0);
    restore_service();
}

/// Expected behaviour: with no credential at all nothing is sent either.
#[test]
fn a_session_with_no_credential_sends_nothing() {
    let _guard = serial_global_state();
    let server = MockServer::start();
    let any = server.mock(|when, then| {
        when.any_request();
        then.status(200);
    });
    *SYNC_SERVICE.base_url.lock_recover() = server.base_url();
    SYNC_SERVICE.clear_credentials();

    let answer = futures::executor::block_on(disconnect_held_app());

    assert_eq!(answer, FfiDisconnectApp::NoOAuthToken);
    any.assert_calls(0);
    restore_service();
}

/// Expected behaviour: a 401 means the token is already dead, so the link is
/// ended and the session is not parked as signed out.
#[test]
fn a_dead_token_counts_as_ended_and_parks_nothing() {
    let _guard = serial_global_state();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(DELETE).path("/disconnect-app");
        then.status(401);
    });

    let answer = held_link_answer(&server, AuthKind::OAuth);

    assert_eq!(answer, FfiDisconnectApp::Ended);
    assert!(!SYNC_SERVICE.is_parked());
    assert_eq!(SYNC_SERVICE.held_kind(), Some(AuthKind::OAuth));
    restore_service();
}

/// Expected behaviour: a refused connection is a failure and the held
/// credential is unchanged.
#[test]
fn an_unreachable_server_fails_and_keeps_the_credential() {
    let _guard = serial_global_state();
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", closed.local_addr().unwrap());
    drop(closed);
    *SYNC_SERVICE.base_url.lock_recover() = base;
    SYNC_SERVICE.set_credentials(AuthKind::OAuth, "tok".into(), "i1".into());

    let answer = futures::executor::block_on(disconnect_held_app());

    assert!(matches!(
        answer,
        FfiDisconnectApp::Failed {
            reason: FfiSyncErrorReason::Network,
            ..
        }
    ));
    assert_eq!(SYNC_SERVICE.held_kind(), Some(AuthKind::OAuth));
    restore_service();
}
