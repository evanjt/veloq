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
