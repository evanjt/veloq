use super::*;
use crate::net::sync::{test_base_url, test_credentials};
use crate::persistence::attempts::{Claim, JobKey, now_ms};
use crate::test_globals::serial_global_state;
use crate::widget_snapshot::FfiWidgetContext;
use httpmock::prelude::*;
use serde_json::json;

const SHORT: Duration = Duration::from_secs(5);

fn day(days_ago: i64) -> String {
    (chrono::Local::now().date_naive() - chrono::Duration::days(days_ago)).to_string()
}

fn store_context() {
    let ctx = FfiWidgetContext {
        locale: "en".to_string(),
        is_metric: true,
        strings: [(
            "time.asOfLastSync".to_string(),
            "As of last sync".to_string(),
        )]
        .into(),
        ..FfiWidgetContext::default()
    };
    crate::persistence::with_persistent_engine(|engine| engine.set_widget_context(&ctx))
        .expect("the engine")
        .expect("the write");
}

/// The connected intervals.icu account a library holds wellness through.
fn connect_intervals() {
    crate::persistence::with_persistent_engine(|engine| {
        crate::persistence::library_sources::add(
            &engine.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
            Some(crate::persistence::library_sources::FfiSourceScheme::ApiKey),
            Some("i4242"),
            100,
        )
        .expect("the source");
    })
    .expect("the engine");
}

/// The wellness row a foreground sync left behind: three days old.
fn store_stale_wellness() {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .upsert_wellness(&[crate::persistence::wellness::WellnessRow {
                date: day(3),
                ctl: Some(50.0),
                atl: Some(40.0),
                ramp_rate: None,
                hrv: None,
                resting_hr: None,
                weight: None,
                sleep_secs: None,
                sleep_score: None,
                soreness: None,
                fatigue: None,
                stress: None,
                mood: None,
                motivation: None,
                raw: None,
            }])
            .expect("the stored row");
    })
    .expect("the engine");
}

/// The moment the last clean sync finished, as the app records it.
const LAST_SYNC: &str = "2026-10-05T07:30:00.000Z";
const LAST_SYNC_SECONDS: i64 = 1_791_185_400;

fn store_last_sync() {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_setting(
                crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT,
                LAST_SYNC,
            )
            .expect("the stored sync time");
    })
    .expect("the engine");
}

fn snapshot_of(refresh: &WidgetRefresh) -> serde_json::Value {
    serde_json::from_str(&refresh.snapshot_json).expect("a snapshot a widget can read")
}

fn fitness_of(refresh: &WidgetRefresh) -> f64 {
    let snapshot: serde_json::Value =
        serde_json::from_str(&refresh.snapshot_json).expect("a snapshot a widget can read");
    snapshot["metrics"]["fitness"]["value"]
        .as_f64()
        .expect("a fitness value")
}

fn refresh(deadline: Duration) -> Option<WidgetRefresh> {
    refresh_open_engine(deadline)
}

/// Scenario: the last foreground sync was three days ago and the wellness feed
/// has rows since. The app is killed and a refresh runs.
///
/// Expected behaviour: the refresh asks for the 14-day window and the snapshot
/// carries the pulled rows, not the three-day-old ones.
#[test]
fn the_snapshot_carries_the_rows_the_refresh_pulled() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_refresh_pull.db");
    connect_intervals();
    let _creds = test_credentials();
    store_context();
    store_stale_wellness();
    let server = MockServer::start();
    let _base = test_base_url(server.base_url());
    let window = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/1/wellness")
            .query_param("oldest", day(WELLNESS_REFRESH_DAYS))
            .query_param("newest", day(0));
        then.status(200).json_body(json!([
            {"id": day(1), "ctl": 70.0, "atl": 55.0},
            {"id": day(0), "ctl": 72.0, "atl": 58.0},
        ]));
    });

    let refreshed = refresh(SHORT).expect("a snapshot");

    window.assert();
    assert_eq!(refreshed.status, PullStatus::Pulled);
    assert_eq!(fitness_of(&refreshed), 72.0);
    crate::persistence::clear_persistent_engine();
}

/// Scenario: the server refuses the credential during a refresh.
///
/// Expected behaviour: the snapshot is still composed, from the stored rows,
/// and the status says the credential expired.
#[test]
fn an_expired_credential_composes_from_the_stored_rows_and_says_so() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_refresh_expired.db");
    connect_intervals();
    let _creds = test_credentials();
    store_context();
    store_stale_wellness();
    let server = MockServer::start();
    let _base = test_base_url(server.base_url());
    server.mock(|when, then| {
        when.method(GET).path("/athlete/1/wellness");
        then.status(401);
    });

    let refreshed = refresh(SHORT).expect("a snapshot");

    assert_eq!(refreshed.status, PullStatus::Expired);
    assert_eq!(fitness_of(&refreshed), 50.0);
    crate::persistence::clear_persistent_engine();
}

#[test]
fn a_server_failure_composes_from_the_stored_rows_and_says_it_failed() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_refresh_failed.db");
    connect_intervals();
    let _creds = test_credentials();
    store_context();
    store_stale_wellness();
    let server = MockServer::start();
    let _base = test_base_url(server.base_url());
    server.mock(|when, then| {
        when.method(GET).path("/athlete/1/wellness");
        then.status(400).body("no");
    });

    let refreshed = refresh(SHORT).expect("a snapshot");

    assert_eq!(refreshed.status, PullStatus::Failed);
    assert_eq!(fitness_of(&refreshed), 50.0);
    crate::persistence::clear_persistent_engine();
}

/// Scenario: the server refuses the credential, so the widget is redrawn from
/// rows the last sync stored.
///
/// Expected behaviour: the snapshot names the moment of that sync and carries
/// the app's own words for it, so the widget does not read as current.
#[test]
fn a_snapshot_the_pull_did_not_refresh_says_the_data_is_as_of_the_last_sync() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_refresh_as_of.db");
    let _creds = test_credentials();
    store_context();
    store_stale_wellness();
    store_last_sync();
    let server = MockServer::start();
    let _base = test_base_url(server.base_url());
    server.mock(|when, then| {
        when.method(GET).path("/athlete/1/wellness");
        then.status(401);
    });

    let refreshed = refresh(SHORT).expect("a snapshot");

    let snapshot = snapshot_of(&refreshed);
    assert_eq!(snapshot["dataAsOf"], LAST_SYNC_SECONDS);
    assert_eq!(snapshot["display"]["dataAsOfLabel"], "As of last sync");
    crate::persistence::clear_persistent_engine();
}

/// A lease a killed earlier process left behind, then a cold refresh with
/// `credential`, then the app's own open. Answers what the app's first claim
/// on that key gets.
fn claim_after_a_cold_refresh(name: &str, credential: NativeCredential<'_>) -> Claim {
    let _guard = serial_global_state();
    crate::persistence::clear_persistent_engine();
    let tmp = tempfile::TempDir::new().expect("tempdir");
    let db_path = tmp.path().join(name);
    let db_path = db_path.to_str().expect("a path").to_string();
    let key = JobKey::new("sync", &["athlete-9"]);
    {
        let killed = crate::PersistentEngine::new(&db_path).expect("the earlier process");
        killed.mint_lease_generation().expect("its generation");
        assert_eq!(
            killed.claim_job(&key, now_ms()).expect("its claim"),
            Claim::Taken
        );
    }

    refresh_snapshot_within(&db_path, credential, SHORT);
    let opened = crate::persistence::persistent_engine_ffi::open_if_closed(db_path, true);
    assert_eq!(opened, Some(false), "the refresh left the engine open");

    let claim = crate::persistence::with_persistent_engine(|engine| {
        engine.claim_job(&key, now_ms()).expect("the claim")
    })
    .expect("the engine");
    crate::persistence::clear_persistent_engine();
    claim
}

/// Scenario: the system runs the background refresh in the app's own process,
/// the keychain answers, and the athlete then opens the app in that process.
///
/// Expected behaviour: the open the refresh made freed the lease the killed
/// process held, so the app's first claim on it is taken.
#[test]
fn a_refresh_with_a_keychain_credential_frees_the_leases_a_killed_process_left() {
    let claim = claim_after_a_cold_refresh(
        "widget_refresh_keychain_lease.db",
        NativeCredential::Keychain {
            access_token: None,
            api_key: Some("k"),
            athlete_id: Some("9"),
        },
    );

    assert_eq!(claim, Claim::Taken);
}
