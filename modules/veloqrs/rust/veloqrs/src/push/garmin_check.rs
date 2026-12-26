//! The Garmin check a background wake runs with no JavaScript: the light check
//! of what is new, then the entries the phone still owes the athlete.
//!
//! A Garmin-only library has no webhook to wake it, so the system's periodic
//! wake runs this from a worker or a task of its own. The check stores and
//! announces new rides as a pull does, which records each entry owed until the
//! caller confirms it posted it. The caller opens the engine and holds the key
//! first, as a push does, and keeps the token the answer names in the keychain
//! so the next wake pays no exchange. The token is never logged.

use crate::net::garmin::pull::{self, Checked, Halt, Refused};
use std::time::{Duration, Instant};

/// How the check ended, as the answer names it.
fn outcome(end: &Result<Result<Checked, Halt>, Refused>) -> &'static str {
    match end {
        Ok(Ok(_)) => "checked",
        Ok(Err(Halt::Paused { .. })) => "held",
        Ok(Err(Halt::KeyRejected)) => "keyRejected",
        Ok(Err(Halt::NoActivityAccess)) => "noActivityAccess",
        Ok(Err(Halt::Unreachable)) => "unreachable",
        Ok(Err(Halt::Unstorable)) => "unstorable",
        Ok(Err(Halt::Cancelled)) => "stopped",
        Err(Refused::NoKey) => "noKey",
        Err(Refused::Held(_)) => "busy",
        Err(Refused::Paused) => "paused",
    }
}

/// The experimental choice the background check runs behind until a week's
/// measurement of its cost lets it run for everyone.
pub(crate) const EXPERIMENTAL_FEATURE: &str = "garminBackgroundCheck";

/// Whether the library open now wants the background check: ride alerts are
/// on, which is the only thing the check is for, and the athlete chose it on
/// the experimental page. False with no engine open. The one reader of both
/// rows for the check and for the schedules that run it.
pub(crate) fn wanted() -> bool {
    crate::persistence::read_pool::with_read_conn(wanted_on).unwrap_or(false)
}

/// [`wanted`] over a connection the caller already holds.
pub(crate) fn wanted_on(conn: &rusqlite::Connection) -> bool {
    use crate::persistence::settings::{experimental_chosen, setting_from, settings_keys};
    let alerts = setting_from(conn, settings_keys::NOTIFICATION_PREFERENCES)
        .ok()
        .flatten();
    let experimental = setting_from(conn, settings_keys::EXPERIMENTAL)
        .ok()
        .flatten();
    super::handler_gate(alerts.as_deref()).is_some()
        && experimental_chosen(experimental.as_deref(), EXPERIMENTAL_FEATURE)
}

/// The answer of a check that sent nothing and read nothing owed.
fn quiet(outcome: &str) -> String {
    serde_json::json!({
        "outcome": outcome,
        "stored": 0,
        "holdUntil": null,
        "token": null,
        "owed": [],
        "notice": null,
    })
    .to_string()
}

/// Run the check for the library open now within `deadline`, starting from the
/// token the keychain kept when there is one, and answer as one JSON object:
///
/// `{"outcome", "stored", "holdUntil", "token", "owed": [{"key", "title", "body", "libraryId"}]}`
///
/// `holdUntil` is when Garmin may be asked again, in epoch milliseconds, when
/// it asked for a pause. `token` is the token to keep when it is not the one
/// handed in, else null. `owed` is every entry still owed, this check's and
/// any an earlier one left, each to be posted and confirmed. With no engine
/// open the outcome is `closed`, and when the check is not [`wanted`] it is
/// `off`; neither sends Garmin anything or reads what is owed.
pub(crate) fn check_json(kept_token: Option<&str>, deadline: Duration) -> String {
    if crate::error::with_reader(|_| ()).is_err() {
        return quiet("closed");
    }
    if !wanted() {
        return quiet("off");
    }
    let install = crate::persistence::engine_install();
    let end = pull::light_check_now(install, kept_token, Instant::now() + deadline);
    let named = outcome(&end.as_ref().map(|(end, _)| end.clone()).map_err(|r| *r));
    let (stored, hold_until, token) = match &end {
        Ok((check, client)) => (
            check.as_ref().map_or(0, |checked| checked.stored),
            match check {
                Err(Halt::Paused { until }) => Some(until.timestamp_millis()),
                _ => None,
            },
            client
                .held_token()
                .filter(|held| Some(held.as_str()) != kept_token),
        ),
        Err(_) => (0, None, None),
    };
    serde_json::json!({
        "outcome": named,
        "stored": stored,
        "holdUntil": hold_until,
        "token": token,
        "owed": owed(install),
        "notice": refusal_notice(&end),
    })
    .to_string()
}

/// Prefix of the key a refusal notice goes out under, followed by the digest of
/// the refused key, so the caller confirms it back as it does an owed entry.
const REFUSAL_KEY_PREFIX: &str = "garmin-key-refused:";

/// The notice owed for a key Garmin refused, until the caller confirms it
/// posted. Nothing is recorded here: a notice the platform did not show stays
/// owed, and the next check offers it again. A different key is a new refusal.
/// `target` names where a tap goes: the Garmin connector.
fn refusal_notice(
    end: &Result<
        (
            Result<Checked, Halt>,
            std::sync::Arc<crate::net::garmin::GarminClient>,
        ),
        Refused,
    >,
) -> serde_json::Value {
    use crate::persistence::settings::{setting_from, settings_keys::GARMIN_REFUSAL_NOTICED};
    let Ok((Err(halt @ (Halt::KeyRejected | Halt::NoActivityAccess)), client)) = end else {
        return serde_json::Value::Null;
    };
    let fingerprint = client.key_fingerprint();
    let seen = crate::persistence::read_pool::with_read_conn(|conn| {
        setting_from(conn, GARMIN_REFUSAL_NOTICED)
    })
    .and_then(Result::ok)
    .flatten();
    if seen.as_deref() == Some(fingerprint.as_str()) {
        return serde_json::Value::Null;
    }
    serde_json::json!({
        "key": format!("{REFUSAL_KEY_PREFIX}{fingerprint}"),
        "title": if *halt == Halt::NoActivityAccess {
            "Garmin cannot read your activities"
        } else {
            "Garmin key needs replacing"
        },
        "body": if *halt == Halt::NoActivityAccess {
            "Garmin took your key but no longer lets it read your activities, so ride alerts have stopped. Tap to check the connection."
        } else {
            "Garmin refused your key, so ride alerts have stopped. Tap to connect a new one."
        },
        "target": "garminConnector",
        "libraryId": library_id(),
    })
}

/// Record that the refusal notice for the key with `fingerprint` was shown.
fn confirm_refusal_noticed(fingerprint: &str) {
    use crate::persistence::settings::settings_keys::GARMIN_REFUSAL_NOTICED;
    let recorded = crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_setting(GARMIN_REFUSAL_NOTICED, fingerprint)
            .is_ok()
    })
    .unwrap_or(false);
    if !recorded {
        log::warn!("[push] the Garmin refusal notice could not be recorded as shown");
    }
}

/// The id of the library open now, which a tap on an entry is checked against.
fn library_id() -> Option<String> {
    crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings::settings_keys::LIBRARY_ID,
        )
    })
    .and_then(Result::ok)
    .flatten()
}

/// Every entry still owed in the library at `install`, oldest first.
fn owed(install: u64) -> Vec<serde_json::Value> {
    let library_id = library_id();
    super::runs::owed_rides(install)
        .into_iter()
        .filter_map(|key| {
            let entry = super::recorded_entry(&key)?;
            Some(serde_json::json!({
                "key": key,
                "title": entry.title,
                "body": entry.body,
                "type": entry.kind,
                "replace": entry.replace,
                "libraryId": library_id,
            }))
        })
        .collect()
}

/// Record that the caller posted the owed entry for `key` with this title and
/// body, so neither a later check nor the app posts it again.
pub(crate) fn confirm_posted(key: &str, title: &str, body: &str) {
    if let Some(fingerprint) = key.strip_prefix(REFUSAL_KEY_PREFIX) {
        confirm_refusal_noticed(fingerprint);
        return;
    }
    super::confirm_pulled_ride_posted(crate::persistence::engine_install(), key, title, body);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::garmin::GarminClient;
    use crate::net::garmin_key::GARMIN_KEY;
    use crate::net::governor::{Governor, NoopPolicy};
    use crate::persistence::settings::settings_keys;
    use base64::Engine;
    use httpmock::prelude::*;
    use serde_json::{Value, json};
    use std::io::Write;
    use std::sync::Arc;

    const TOKEN_PATH: &str = "/personalapitoken-service/personal-api/personal-api-key/token";
    const LIST_PATH: &str = "/activitylist-service/activities/search/activities";

    fn token() -> String {
        let b64 = |v: Value| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string());
        let exp = (chrono::Utc::now() + chrono::Duration::hours(24)).timestamp();
        format!(
            "{}.{}.sig",
            b64(json!({"alg": "RS256"})),
            b64(json!({"exp": exp}))
        )
    }

    fn zipped(bytes: &[u8]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        writer
            .start_file("ride.fit", zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(bytes).unwrap();
        writer.finish().unwrap().into_inner()
    }

    fn hold_key_on(server: &MockServer) {
        GARMIN_KEY.hold(GarminClient::with_governor(
            server.base_url(),
            "invented-key",
            Arc::new(
                Governor::new(1000, Box::new(NoopPolicy))
                    .with_garmin_gap(std::time::Duration::ZERO)
                    .without_backoff_waits(),
            ),
        ));
    }

    const CHOSEN: &str = r#"{"features":{"garminBackgroundCheck":true}}"#;

    fn checked(kept: Option<&str>) -> Value {
        serde_json::from_str(&check_json(kept, Duration::from_secs(20))).expect("json")
    }

    /// Scenario: a background wake finds a Garmin ride from an hour ago with
    /// notifications on, posts the entry it answers, and wakes again.
    ///
    /// Expected behaviour: the first answer names the ride's entry owed, and the
    /// token to keep; once the entry is confirmed, the next answer owes
    /// nothing, and a check handed the kept token exchanges no key.
    #[test]
    fn a_background_check_owes_the_new_ride_until_its_entry_is_confirmed() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("garmin-check.db");
        crate::persistence::with_persistent_engine(|engine| {
            crate::persistence::library::sources::add(
                &engine.db,
                crate::persistence::library::sources::FfiSourceKind::Garmin,
                None,
                None,
                100,
            )
            .expect("the source");
            engine
                .set_setting(
                    settings_keys::NOTIFICATION_PREFERENCES,
                    r#"{"enabled":true}"#,
                )
                .expect("the preferences");
            engine
                .set_setting(settings_keys::EXPERIMENTAL, CHOSEN)
                .expect("the switch");
        })
        .expect("the engine");
        let fit = crate::fit::synthetic::outdoor_ride().to_fit();
        let started = (chrono::Utc::now() - chrono::Duration::hours(1))
            .format("%Y-%m-%d %H:%M:%S")
            .to_string();
        let server = MockServer::start();
        let kept = token();
        let exchange = server.mock(|when, then| {
            when.method(POST).path(TOKEN_PATH);
            then.status(200).body(&kept);
        });
        server.mock(|when, then| {
            when.method(GET).path(LIST_PATH);
            then.status(200).json_body(json!([{
                "activityId": 7001,
                "activityName": "Hill Loop",
                "startTimeLocal": started,
                "startTimeGMT": started,
                "activityType": {"typeKey": "cycling"}
            }]));
        });
        server.mock(|when, then| {
            when.method(GET)
                .path("/download-service/files/activity/7001");
            then.status(200).body(zipped(&fit));
        });
        GARMIN_KEY.clear();
        hold_key_on(&server);

        let first = checked(None);

        assert_eq!(first["outcome"], "checked", "{first}");
        assert_eq!(first["token"], Value::String(kept.clone()));
        let owed = first["owed"].as_array().expect("owed");
        assert_eq!(owed.len(), 1, "{first}");
        assert_eq!(owed[0]["key"], "src-garmin-7001");
        assert!(
            owed[0]["type"].is_string(),
            "an owed entry names its kind, which picks its channel: {first}"
        );
        assert_eq!(owed[0]["replace"], false, "a first post: {first}");
        assert!(
            owed[0]["libraryId"]
                .as_str()
                .is_some_and(|id| !id.is_empty()),
            "an owed entry names its library: {first}"
        );
        let title = owed[0]["title"].as_str().expect("a title");
        let body = owed[0]["body"].as_str().expect("a body");

        confirm_posted("src-garmin-7001", title, body);
        GARMIN_KEY.clear();
        hold_key_on(&server);
        let second = checked(Some(&kept));

        assert_eq!(second["outcome"], "checked", "{second}");
        assert_eq!(second["owed"], json!([]));
        assert_eq!(
            second["token"],
            Value::Null,
            "the kept token is still the one"
        );
        exchange.assert_calls(1);
        GARMIN_KEY.clear();
    }

    /// Scenario: Garmin refuses the athlete's key during background wakes.
    ///
    /// Expected behaviour: the first refusal of a key owes one notice that
    /// targets the Garmin connector, a second check of the same key owes none,
    /// and a different refused key owes one again.
    #[test]
    fn a_refused_key_owes_one_notice() {
        let _serial = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("garmin-refused.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting(
                    settings_keys::NOTIFICATION_PREFERENCES,
                    r#"{"enabled":true}"#,
                )
                .expect("the preferences");
            engine
                .set_setting(settings_keys::EXPERIMENTAL, CHOSEN)
                .expect("the switch");
        })
        .expect("the engine");
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(POST).path(TOKEN_PATH);
            then.status(401);
        });
        let hold = |key: &str| {
            GARMIN_KEY.clear();
            GARMIN_KEY.hold(GarminClient::with_governor(
                server.base_url(),
                key,
                Arc::new(
                    Governor::new(1000, Box::new(NoopPolicy))
                        .with_garmin_gap(std::time::Duration::ZERO)
                        .without_backoff_waits(),
                ),
            ));
        };

        hold("invented-key");
        let first = checked(None);
        assert_eq!(first["outcome"], "keyRejected", "{first}");
        assert_eq!(first["notice"]["target"], "garminConnector", "{first}");
        assert!(
            first["notice"]["title"]
                .as_str()
                .is_some_and(|t| !t.is_empty())
        );

        hold("invented-key");
        let unconfirmed = checked(None);
        assert_eq!(
            unconfirmed["notice"]["target"], "garminConnector",
            "a notice the platform did not confirm is owed again: {unconfirmed}"
        );
        confirm_posted(
            unconfirmed["notice"]["key"].as_str().expect("the key"),
            "Garmin key needs replacing",
            "",
        );

        hold("invented-key");
        let second = checked(None);
        assert_eq!(second["outcome"], "keyRejected", "{second}");
        assert_eq!(second["notice"], Value::Null, "{second}");

        hold("another-invented-key");
        let third = checked(None);
        assert_eq!(third["notice"]["target"], "garminConnector", "{third}");
        GARMIN_KEY.clear();
    }
}
