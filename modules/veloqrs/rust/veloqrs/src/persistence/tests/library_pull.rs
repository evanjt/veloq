//! Scenario: one call asks every source the library has connected for what it
//! holds.
//!
//! Expected behaviour: the library's rows decide which pulls run, an engine
//! pull that does not start says why, and a phone store's read is owed to the
//! app.

use super::{FfiPullTrigger, FfiRefusedPull, pull_all};
use crate::net::garmin::{GarminClient, pull};
use crate::net::garmin_key::GARMIN_KEY;
use crate::net::governor::{Governor, NoopPolicy};
use crate::net::writer::{FfiWriterHolder, claim};
use crate::objects::activities::store_read_session;
use crate::persistence::SourceKind;
use crate::persistence::health_session::HealthSession;
use crate::persistence::library::sources::{FfiSourceKind, add, remove};
use crate::persistence::settings_keys;
use crate::persistence::start::{FfiStartOutcome, FfiStartResult};
use crate::persistence::{engine_install, with_persistent_engine};
use crate::push::confirm_pulled_ride_posted;
use crate::push::runs::owed_rides;
use crate::test_globals::{SerialGuard, init_global_engine, serial_global_state};
use httpmock::prelude::*;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tempfile::TempDir;

/// An open library with `kinds` connected and no credential held.
struct Library {
    _dir: TempDir,
    _serial: SerialGuard,
}

impl Library {
    /// Holds the serial lock the test took, for as long as the library lives.
    fn with(serial: SerialGuard, kinds: &[FfiSourceKind]) -> Self {
        let dir = init_global_engine("library_pull.db");
        GARMIN_KEY.clear();
        with_persistent_engine(|engine| {
            for kind in kinds {
                add(&engine.db, *kind, None, None, 100).expect("connect");
            }
        })
        .expect("engine");
        Self {
            _dir: dir,
            _serial: serial,
        }
    }
}

impl Drop for Library {
    fn drop(&mut self) {
        wait_for_garmin();
        GARMIN_KEY.clear();
    }
}

fn wait_for_garmin() {
    let until = Instant::now() + Duration::from_secs(10);
    while pull::is_active() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// A Garmin that takes `wait` to refuse the key, so a pass is still running
/// for that long.
fn slow_garmin(server: &MockServer, wait: Duration) -> httpmock::Mock<'_> {
    let refuses = server.mock(|when, then| {
        when.method(POST);
        then.status(401).delay(wait);
    });
    let governor = Governor::new(1000, Box::new(NoopPolicy))
        .with_garmin_gap(Duration::ZERO)
        .without_backoff_waits();
    GARMIN_KEY.hold(GarminClient::with_governor(
        server.base_url(),
        "invented-key",
        Arc::new(governor),
    ));
    refuses
}

fn refused(kind: FfiSourceKind, start: FfiStartOutcome) -> FfiRefusedPull {
    FfiRefusedPull {
        kind,
        start: start.into(),
        held_by: None,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_files_library_pulls_nothing() {
    let _library = Library::with(
        serial_global_state(),
        &[FfiSourceKind::Files, FfiSourceKind::Phone],
    );

    let pulled = pull_all(engine_install(), FfiPullTrigger::Launch).unwrap();

    assert!(pulled.started.is_empty());
    assert!(pulled.owed.is_empty());
    assert!(pulled.refused.is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn garmin_starts_and_health_connect_is_owed_without_intervals() {
    let _library = Library::with(
        serial_global_state(),
        &[FfiSourceKind::Garmin, FfiSourceKind::HealthConnect],
    );
    let server = MockServer::start();
    slow_garmin(&server, Duration::ZERO);

    let pulled = pull_all(engine_install(), FfiPullTrigger::Launch).unwrap();

    assert_eq!(pulled.started, [FfiSourceKind::Garmin]);
    assert_eq!(pulled.owed, [FfiSourceKind::HealthConnect]);
    assert!(pulled.refused.is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removed_source_is_not_pulled() {
    let _library = Library::with(
        serial_global_state(),
        &[FfiSourceKind::Garmin, FfiSourceKind::AppleHealth],
    );
    let server = MockServer::start();
    let asked = slow_garmin(&server, Duration::ZERO);
    with_persistent_engine(|engine| {
        remove(&engine.db, FfiSourceKind::Garmin, 200).unwrap();
        remove(&engine.db, FfiSourceKind::AppleHealth, 200).unwrap();
    })
    .unwrap();

    let pulled = pull_all(engine_install(), FfiPullTrigger::Refresh).unwrap();

    assert!(pulled.started.is_empty());
    assert!(pulled.owed.is_empty());
    assert!(pulled.refused.is_empty());
    assert!(!pull::is_active());
    assert_eq!(asked.calls(), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn garmin_is_refused_naming_the_import_that_holds_the_library() {
    let _library = Library::with(serial_global_state(), &[FfiSourceKind::Garmin]);
    let server = MockServer::start();
    slow_garmin(&server, Duration::ZERO);
    let import = claim(FfiWriterHolder::Import).expect("free");

    let pulled = pull_all(engine_install(), FfiPullTrigger::Refresh).unwrap();

    assert!(pulled.started.is_empty());
    assert_eq!(
        pulled.refused,
        [FfiRefusedPull {
            kind: FfiSourceKind::Garmin,
            start: FfiStartOutcome::Busy.into(),
            held_by: Some(FfiWriterHolder::Import),
        }]
    );
    drop(import);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_calls_in_a_row_start_one_pull() {
    let _library = Library::with(serial_global_state(), &[FfiSourceKind::Garmin]);
    let server = MockServer::start();
    let asked = slow_garmin(&server, Duration::from_secs(1));

    let first = pull_all(engine_install(), FfiPullTrigger::Launch).unwrap();
    let second = pull_all(engine_install(), FfiPullTrigger::Refresh).unwrap();

    assert_eq!(first.started, [FfiSourceKind::Garmin]);
    assert!(second.started.is_empty());
    assert_eq!(
        second.refused,
        [FfiRefusedPull {
            kind: FfiSourceKind::Garmin,
            start: FfiStartOutcome::Busy.into(),
            held_by: Some(FfiWriterHolder::GarminPull),
        }]
    );
    wait_for_garmin();
    assert_eq!(asked.calls(), 1);
}

/// Expected behaviour: a source with no credential is refused on its own and
/// keeps no other source from being pulled.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_source_with_no_credential_is_refused_and_the_others_still_run() {
    let _library = Library::with(
        serial_global_state(),
        &[FfiSourceKind::Intervals, FfiSourceKind::Garmin],
    );
    let server = MockServer::start();
    slow_garmin(&server, Duration::ZERO);

    let pulled = pull_all(engine_install(), FfiPullTrigger::Wipe).unwrap();

    assert_eq!(pulled.started, [FfiSourceKind::Garmin]);
    assert_eq!(
        pulled.refused,
        [refused(
            FfiSourceKind::Intervals,
            FfiStartOutcome::NotConfigured
        )]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_source_with_no_key_is_not_configured() {
    let _library = Library::with(serial_global_state(), &[FfiSourceKind::Garmin]);

    let pulled = pull_all(engine_install(), FfiPullTrigger::Connected).unwrap();

    assert_eq!(
        pulled.refused,
        [refused(
            FfiSourceKind::Garmin,
            FfiStartOutcome::NotConfigured
        )]
    );
}

/// Scenario: a run stopped on the sync's own allowance, which frees in ten
/// minutes.
///
/// Expected behaviour: a launch is held until then with the time in its
/// refusal, and a refresh runs.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refresh_runs_past_the_allowance_a_launch_waits_for() {
    use crate::net::sync::{
        SYNC_SERVICE, SyncState, test_base_url, test_credentials, test_defer_sync_until,
    };

    let _library = Library::with(serial_global_state(), &[FfiSourceKind::Intervals]);
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET);
        then.status(200).body("[]");
    });
    let _base = test_base_url(server.base_url());
    let _credentials = test_credentials();
    let frees = chrono::Utc::now() + chrono::Duration::minutes(10);
    test_defer_sync_until(Some(frees));

    let launch = pull_all(engine_install(), FfiPullTrigger::Launch).unwrap();
    let refresh = pull_all(engine_install(), FfiPullTrigger::Refresh).unwrap();

    test_defer_sync_until(None);
    let until = Instant::now() + Duration::from_secs(10);
    while SYNC_SERVICE.snapshot().state == SyncState::Syncing && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(
        launch.refused,
        [FfiRefusedPull {
            kind: FfiSourceKind::Intervals,
            start: FfiStartResult::backing_off(frees.timestamp_millis()),
            held_by: None,
        }]
    );
    assert_eq!(refresh.started, [FfiSourceKind::Intervals]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_closed_library_is_an_error_and_not_an_empty_answer() {
    let _serial = serial_global_state();

    assert!(pull_all(engine_install(), FfiPullTrigger::Launch).is_err());
}

/// A library with a phone store and a Garmin, notifications on, after a pull
/// under `trigger`. The Garmin key is held afterwards, so no pass runs and the
/// library still has a source that notifies.
fn library_after_pull(
    serial: SerialGuard,
    trigger: FfiPullTrigger,
    server: &MockServer,
) -> Library {
    let library = Library::with(
        serial,
        &[FfiSourceKind::Garmin, FfiSourceKind::HealthConnect],
    );
    with_persistent_engine(|engine| {
        engine
            .set_setting(
                settings_keys::NOTIFICATION_PREFERENCES,
                r#"{"enabled":true}"#,
            )
            .expect("the preferences");
    })
    .expect("engine");
    pull_all(engine_install(), trigger).unwrap();
    slow_garmin(server, Duration::ZERO);
    library
}

/// Store a session starting `age` seconds ago, waiting for any announcement,
/// and answer the rides the app has been asked to present.
fn rides_announced_after_reading(record_id: &str, age: i64) -> Vec<String> {
    let session = HealthSession {
        record_id: record_id.into(),
        kind: "BIKING".into(),
        start_unix: chrono::Utc::now().timestamp() - age,
        ..HealthSession::default()
    };
    let (_, announcing) = store_read_session(SourceKind::HealthConnect, &session).unwrap();
    if let Some(announcing) = announcing {
        announcing.join().expect("the announcement");
    }
    owed_rides(engine_install())
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_session_read_at_launch_is_announced() {
    let server = MockServer::start();
    let _library = library_after_pull(serial_global_state(), FfiPullTrigger::Launch, &server);

    let announced = rides_announced_after_reading("morning", 3_600);

    assert_eq!(announced, ["src-health-connect-morning"]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_session_read_in_the_foreground_is_announced() {
    let server = MockServer::start();
    let _library = library_after_pull(serial_global_state(), FfiPullTrigger::Foreground, &server);

    assert_eq!(rides_announced_after_reading("morning", 3_600).len(), 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_session_read_in_a_background_pull_is_announced() {
    let server = MockServer::start();
    let _library = library_after_pull(serial_global_state(), FfiPullTrigger::Background, &server);

    assert_eq!(rides_announced_after_reading("morning", 3_600).len(), 1);
}

/// Scenario: the system wakes the app in the background and it pulls a
/// library with Garmin connected.
///
/// Expected behaviour: Garmin is asked for the last two days once, and for no
/// wellness, no older window and no history.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_background_pull_asks_garmin_for_two_days_and_nothing_else() {
    let _library = Library::with(serial_global_state(), &[FfiSourceKind::Garmin]);
    let server = MockServer::start();
    let today = chrono::Local::now().date_naive();
    let yesterday = today - chrono::Duration::days(1);
    server.mock(|when, then| {
        when.method(POST);
        then.status(200).body(token_for_a_day());
    });
    let two_days = server.mock(|when, then| {
        when.method(GET)
            .path("/activitylist-service/activities/search/activities")
            .query_param("startDate", yesterday.format("%Y-%m-%d").to_string())
            .query_param("endDate", today.format("%Y-%m-%d").to_string());
        then.status(200).body("[]");
    });
    let anything_else = server.mock(|when, then| {
        when.method(GET);
        then.status(200).body("[]");
    });
    GARMIN_KEY.hold(GarminClient::with_governor(
        server.base_url(),
        "invented-key",
        Arc::new(
            Governor::new(1000, Box::new(NoopPolicy))
                .with_garmin_gap(Duration::ZERO)
                .without_backoff_waits(),
        ),
    ));

    let pulled = pull_all(engine_install(), FfiPullTrigger::Background).unwrap();
    wait_for_garmin();

    assert_eq!(pulled.started, [FfiSourceKind::Garmin]);
    two_days.assert_calls(1);
    anything_else.assert_calls(0);
}

/// A Garmin token that expires a day from now.
fn token_for_a_day() -> String {
    use base64::Engine;
    let b64 = |v: serde_json::Value| {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string())
    };
    let exp = (chrono::Utc::now() + chrono::Duration::hours(24)).timestamp();
    format!(
        "{}.{}.sig",
        b64(serde_json::json!({"alg": "RS256"})),
        b64(serde_json::json!({"exp": exp}))
    )
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_read_on_a_refresh_is_not_announced() {
    let server = MockServer::start();
    let _library = library_after_pull(serial_global_state(), FfiPullTrigger::Refresh, &server);

    assert!(rides_announced_after_reading("morning", 3_600).is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_read_again_is_not_announced_again() {
    let server = MockServer::start();
    let _library = library_after_pull(serial_global_state(), FfiPullTrigger::Launch, &server);
    rides_announced_after_reading("morning", 3_600);
    confirm_pulled_ride_posted(
        engine_install(),
        "src-health-connect-morning",
        "Shown title",
        "Shown body",
    );

    assert!(rides_announced_after_reading("morning", 3_600).is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_old_session_read_at_launch_is_not_announced() {
    let server = MockServer::start();
    let _library = library_after_pull(serial_global_state(), FfiPullTrigger::Launch, &server);

    assert!(rides_announced_after_reading("last-month", 30 * 86_400).is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_that_cannot_notify_announces_no_session() {
    let server = MockServer::start();
    let _library = library_after_pull(serial_global_state(), FfiPullTrigger::Launch, &server);
    GARMIN_KEY.clear();

    assert!(rides_announced_after_reading("morning", 3_600).is_empty());
}
