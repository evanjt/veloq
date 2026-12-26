//! Scenario: the athlete taps to check one Garmin activity.
//!
//! Expected behaviour: a served activity is stamped checked and live, a 404
//! stamps it checked and gone, and a refusal or a lost connection changes
//! nothing. The activity row stays in every case.

use super::{CheckedGarmin, check_garmin_holder};
use crate::net::garmin::GarminClient;
use crate::net::governor::{Governor, NoopPolicy};
use crate::persistence::{PersistentEngine, SourceKind};
use httpmock::prelude::*;
use serde_json::json;
use std::sync::Arc;

const TOKEN_PATH: &str = "/personalapitoken-service/personal-api/personal-api-key/token";
const ACTIVITY_PATH: &str = "/activity-service/activity/4242";

fn client(base: String) -> GarminClient {
    let gov = Arc::new(
        Governor::new(1000, Box::new(NoopPolicy)).with_garmin_gap(std::time::Duration::ZERO),
    );
    GarminClient::with_governor(base, "pasted-key", gov)
}

fn token() -> String {
    use base64::Engine;
    let b64 = |v: serde_json::Value| {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string())
    };
    let exp = chrono::Utc::now().timestamp() + 3600;
    format!(
        "{}.{}.sig",
        b64(json!({"alg": "RS256"})),
        b64(json!({"iat": exp - 86_400, "exp": exp}))
    )
}

/// A ride held by Garmin, stamped gone first when `gone`.
fn held(gone: bool) -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    crate::persistence::ride_sources::record(
        &engine.db,
        "src-garmin-4242",
        SourceKind::Garmin,
        "a1",
        "4242",
        1,
    )
    .unwrap();
    if gone {
        crate::persistence::ride_sources::depart(&engine.db, SourceKind::Garmin, "a1", "4242", 5)
            .unwrap();
    }
    engine
}

fn row(engine: &PersistentEngine) -> (Option<i64>, Option<i64>, i64) {
    engine
        .db
        .query_row(
            "SELECT checked_at, gone_at, (SELECT COUNT(*) FROM ride_sources) FROM ride_sources
             WHERE upstream_ref = '4242'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
}

fn check(server: &MockServer, engine: &PersistentEngine) -> CheckedGarmin {
    crate::runtime::block_on(check_garmin_holder(
        &engine.db,
        &client(server.base_url()),
        "a1",
        4242,
        100,
    ))
    .unwrap()
}

fn with_token(server: &MockServer) {
    server.mock(|when, then| {
        when.method(POST).path(TOKEN_PATH);
        then.status(200).body(token());
    });
}

#[test]
fn a_served_activity_is_stamped_checked_and_live() {
    let server = MockServer::start();
    with_token(&server);
    server.mock(|when, then| {
        when.method(GET).path(ACTIVITY_PATH);
        then.status(200).json_body(json!({"activityId": 4242}));
    });
    let engine = held(true);
    assert_eq!(check(&server, &engine), CheckedGarmin::Present);
    assert_eq!(row(&engine), (Some(100), None, 1));
}

#[test]
fn a_404_stamps_checked_and_gone_and_keeps_the_row() {
    let server = MockServer::start();
    with_token(&server);
    server.mock(|when, then| {
        when.method(GET).path(ACTIVITY_PATH);
        then.status(404);
    });
    let engine = held(false);
    assert_eq!(check(&server, &engine), CheckedGarmin::Gone);
    assert_eq!(row(&engine), (Some(100), Some(100), 1));
}

#[test]
fn a_refused_key_changes_nothing() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(POST).path(TOKEN_PATH);
        then.status(401);
    });
    let engine = held(false);
    assert_eq!(check(&server, &engine), CheckedGarmin::KeyRefused);
    assert_eq!(row(&engine), (None, None, 1));
}

#[test]
fn a_forbidden_answer_changes_nothing() {
    let server = MockServer::start();
    with_token(&server);
    server.mock(|when, then| {
        when.method(GET).path(ACTIVITY_PATH);
        then.status(403);
    });
    let engine = held(false);
    assert_eq!(check(&server, &engine), CheckedGarmin::KeyRefused);
    assert_eq!(row(&engine), (None, None, 1));
}

#[test]
fn an_unreachable_garmin_changes_nothing() {
    // Port 1 refuses a connection, and a closed mock's port may be reused by a
    // parallel test's server.
    let base = "http://127.0.0.1:1".to_string();
    let engine = held(false);
    let found = crate::runtime::block_on(check_garmin_holder(
        &engine.db,
        &client(base),
        "a1",
        4242,
        100,
    ))
    .unwrap();
    assert!(matches!(found, CheckedGarmin::Unavailable(_)), "{found:?}");
    assert_eq!(row(&engine), (None, None, 1));
}
