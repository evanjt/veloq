//! A push for a ride intervals.icu will not serve completes it from the
//! athlete's Garmin original before the notification is built.
//!
//! The handler fetches the ride's detail, meets the stub, downloads the
//! original with the athlete's own key, stores it as the linked Garmin row and
//! builds the sentence from that row. Every Garmin failure leaves the push as
//! it was without a key, and nothing is asked of Garmin for a ride
//! intervals.icu serves.

use super::*;
use crate::garmin_fake::{FakeGarmin, token_expiring};
use crate::net::garmin::GarminClient;
use crate::net::garmin_key::GARMIN_KEY;
use crate::net::governor::{Governor, NoopPolicy};
use crate::persistence::origin::garmin_source_key;
use crate::test_globals::serial_global_state;
use httpmock::prelude::*;
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;

const ATHLETE: &str = "i1";
const TOKEN_SIGNATURE: &str = "c2lnLTlkMWU3YzQ";
const KEY_TEXT: &str = "pasted-garmin-key-4f9c";
const GARMIN_RIDE: i64 = 24_686_966_034;

/// The process-wide state a test here changes, put back when it ends.
struct Held {
    _library: tempfile::TempDir,
}

impl Drop for Held {
    fn drop(&mut self) {
        GARMIN_KEY.clear();
        crate::net::upload_recording::set_files_root("");
        set_step_limit(None);
        crate::net::sync::clear_test_credentials();
    }
}

fn library() -> Held {
    let tmp = crate::test_globals::init_global_engine("garmin-push.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine.sign_in_for_test(ATHLETE).expect("the owner");
        engine
            .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
            .expect("the preferences");
        engine
            .set_notification_templates("en-AU", &super::tests::bundle())
            .expect("the strings");
    })
    .expect("the engine");
    crate::net::sync::clear_test_credentials();
    crate::net::sync::set_credentials_from_native("api_key", "icu-key", ATHLETE)
        .expect("the credential");
    crate::net::upload_recording::set_files_root(&tmp.path().to_string_lossy());
    GARMIN_KEY.clear();
    Held { _library: tmp }
}

/// A token that expires in 2100, so the same string is issued every time and
/// a test can look for it.
fn token() -> String {
    token_expiring(4_102_444_800, TOKEN_SIGNATURE)
}

/// The activity as intervals.icu answers for one it holds and will not serve.
fn stub(id: &str, garmin_id: i64) -> String {
    json!({
        "id": id,
        "start_date_local": "2026-03-14T09:00:00",
        "type": "Ride",
        "source": "GARMIN_CONNECT",
        "external_id": garmin_id.to_string(),
        "_note": "not available via the API"
    })
    .to_string()
}

/// The same activity served in full.
fn served(id: &str, garmin_id: i64) -> String {
    json!({
        "id": id,
        "icu_athlete_id": ATHLETE,
        "name": "Morning ride",
        "start_date_local": "2026-03-14T09:00:00",
        "type": "Ride",
        "source": "GARMIN_CONNECT",
        "external_id": garmin_id.to_string(),
        "moving_time": 28,
        "elapsed_time": 30,
        "distance": 171.5,
        "icu_sync_date": "2026-03-14T09:05:00Z",
    })
    .to_string()
}

fn serve_detail<'a>(server: &'a MockServer, id: &str, body: String) -> httpmock::Mock<'a> {
    let path = format!("/activity/{id}");
    server.mock(move |when, then| {
        when.method(GET).path(path);
        then.status(200).body(body);
    })
}

/// No activity here has streams or intervals behind it.
fn serve_nothing_else(server: &MockServer) {
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/activity/[^/]+/(streams\.json|intervals)$");
        then.status(404);
    });
}

struct GarminServer {
    fake: FakeGarmin,
}

impl std::ops::Deref for GarminServer {
    type Target = FakeGarmin;
    fn deref(&self) -> &FakeGarmin {
        &self.fake
    }
}

impl GarminServer {
    fn start() -> Self {
        Self {
            fake: FakeGarmin::start(),
        }
    }

    fn token(&self) -> httpmock::Mock<'_> {
        self.exchanges_key(KEY_TEXT, token())
    }

    fn original(&self, garmin_id: i64) -> httpmock::Mock<'_> {
        self.serves_fit(garmin_id, &crate::fit::synthetic::outdoor_ride().to_fit())
    }

    /// Hold a client on this server, as the handler's session setup holds the
    /// key the keychain gave it.
    fn hold_key(&self) {
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        GARMIN_KEY.hold(GarminClient::with_governor(
            self.server.base_url(),
            KEY_TEXT,
            governor,
        ));
    }
}

/// The instant the Garmin rides, dated March 2026, are read against.
fn garmin_now() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-03-14T12:00:00Z")
        .expect("a fixed instant")
        .with_timezone(&Utc)
}

/// One push for `id`, in the library it started in: the sentence, or why there
/// is none.
fn push(id: &str) -> Result<Entry, Quiet> {
    activity_push_run(
        crate::persistence::engine_install(),
        id,
        ATHLETE,
        &test_gate(false, false),
        garmin_now(),
        &mut runs::RunTimes::default(),
    )
    .expect("the push ran")
    .expect("the library was not the one the push started in")
    .run
    .answer
}

fn track_len(key: &str) -> usize {
    crate::persistence::with_persistent_engine(|engine| {
        engine.get_gps_track(key).map_or(0, |t| t.len())
    })
    .expect("the engine")
}

fn body_named(key: &str) -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| engine.get_activity_body(key))
        .expect("the engine")
}

fn claimed_by(intervals_id: &str) -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| {
        engine.activity_id_for_intervals_id(intervals_id)
    })
    .expect("the engine")
}

fn name_of(key: &str) -> Option<String> {
    let raw = body_named(key)?;
    serde_json::from_str::<serde_json::Value>(&raw)
        .ok()?
        .get("name")?
        .as_str()
        .map(str::to_string)
}

/// Scenario: intervals.icu answers the push's fetch with a stub for a Garmin
/// ride, and the athlete's Garmin key is held.
///
/// Expected behaviour: the original is downloaded once, stored as the Garmin
/// row with its track, linked to the intervals.icu id so it is the one row for
/// the ride, and the sentence is built from that row. No second body is kept
/// under the intervals.icu id.
#[test]
fn a_stub_with_a_key_held_is_completed_from_the_original() {
    let _guard = serial_global_state();
    let held = library();
    let icu = MockServer::start();
    let _base = crate::net::sync::test_base_url(icu.base_url());
    serve_detail(&icu, "i900", stub("i900", GARMIN_RIDE));
    serve_nothing_else(&icu);
    let garmin = GarminServer::start();
    let exchange = garmin.token();
    let download = garmin.original(GARMIN_RIDE);
    garmin.hold_key();

    let run = push("i900");

    let key = garmin_source_key(GARMIN_RIDE);
    exchange.assert_calls(1);
    download.assert_calls(1);
    assert_eq!(track_len(&key), 30, "the original's track is stored");
    assert_eq!(claimed_by("i900").as_deref(), Some(key.as_str()));
    assert_eq!(
        body_named("i900"),
        None,
        "the ride is one row, not the Garmin row and a stub beside it"
    );
    let quiet = run.expect_err("a lone ride has no sentence to announce");
    assert_eq!(
        quiet.outcome,
        PushRunOutcome::NothingWorthPosting,
        "the ladder ran on the stored original and found nothing, not a missing ride"
    );
    assert_eq!(
        quiet.activity_name.as_deref(),
        name_of(&key).as_deref(),
        "the entry names the ride the original made"
    );
    assert!(quiet.activity_name.is_some());
    drop(held);
}

/// Scenario: the stub's Garmin original names a ride the library already holds
/// under another key, so the ingest links to that row and stores none of its own.
///
/// Expected behaviour: the push completes on the row that holds the ride, so
/// its name and its tap belong to a stored activity, never the absent Garmin
/// key. An original stored as its own row completes on the Garmin key.
#[test]
fn an_original_that_joins_a_held_ride_completes_on_that_ride() {
    use crate::net::garmin::ingest::Ingested;
    let original = garmin_source_key(GARMIN_RIDE);
    assert_eq!(
        super::garmin::completed_key(
            Ingested::Linked {
                to: "src-file-held".into()
            },
            original.clone()
        ),
        "src-file-held"
    );
    for stored in [
        Ingested::Stored { tracked: true },
        Ingested::Stored { tracked: false },
        Ingested::AlreadyStored,
    ] {
        assert_eq!(
            super::garmin::completed_key(stored, original.clone()),
            original
        );
    }
}

/// Scenario: the same push, and then the files and records the handler leaves
/// behind are read as bytes.
///
/// Expected behaviour: neither the key nor the token is in the database file,
/// its journal, anything kept beside it, or the reason a run records.
#[test]
fn a_push_leaves_neither_the_key_nor_the_token_on_disk() {
    let _guard = serial_global_state();
    let held = library();
    let icu = MockServer::start();
    let _base = crate::net::sync::test_base_url(icu.base_url());
    serve_detail(&icu, "i900", stub("i900", GARMIN_RIDE));
    serve_nothing_else(&icu);
    let garmin = GarminServer::start();
    garmin.token();
    garmin.original(GARMIN_RIDE);
    garmin.hold_key();
    let issued = token();

    let _ = push("i900");
    runs::record_for(
        crate::persistence::engine_install(),
        "i900",
        PushRunOutcome::Posted,
        None,
        &runs::RunTimes::default(),
    );

    let mut scanned = 0;
    let mut pending = vec![held._library.path().to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(dir).expect("a directory") {
            let path = entry.expect("an entry").path();
            if path.is_dir() {
                pending.push(path);
                continue;
            }
            let bytes = std::fs::read(&path).expect("a file");
            scanned += 1;
            for secret in [KEY_TEXT, TOKEN_SIGNATURE, issued.as_str()] {
                assert!(
                    !bytes.windows(secret.len()).any(|w| w == secret.as_bytes()),
                    "{} holds a Garmin secret",
                    path.display()
                );
            }
        }
    }
    assert!(scanned > 1, "the database and the kept original were read");
    for recorded in runs::recent() {
        let detail = recorded.detail.unwrap_or_default();
        assert!(!detail.contains(KEY_TEXT), "{detail}");
    }
    drop(held);
}

/// Scenario: Garmin answers 429 for the original.
///
/// Expected behaviour: the push still ends with the stub stored as without a key,
/// and the ride is left for the next sync.
#[test]
fn a_refused_download_leaves_the_push_as_it_was_without_a_key() {
    let _guard = serial_global_state();
    let held = library();
    let icu = MockServer::start();
    let _base = crate::net::sync::test_base_url(icu.base_url());
    serve_detail(&icu, "i900", stub("i900", GARMIN_RIDE));
    serve_nothing_else(&icu);
    let garmin = GarminServer::start();
    garmin.token();
    garmin.server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/download-service/files/activity/\d+$");
        then.status(429).header("retry-after", "30");
    });
    garmin.hold_key();
    set_step_limit(Some(Duration::from_millis(1500)));

    let run = push("i900");

    assert!(run.is_err(), "no sentence, so the plain entry is posted");
    assert!(body_named("i900").is_some(), "the stub is stored as before");
    assert_eq!(track_len(&garmin_source_key(GARMIN_RIDE)), 0);
    drop(held);
}

/// Scenario: the Garmin row is linked to the intervals.icu activity, and a
/// push arrives for it after intervals.icu has begun serving it.
///
/// Expected behaviour: the served body replaces the row's body, as the sync's
/// copy would, and nothing is stored under the intervals.icu id beside it.
#[test]
fn a_served_push_for_a_linked_row_is_stored_on_that_row() {
    let _guard = serial_global_state();
    let held = library();
    let icu = MockServer::start();
    let _base = crate::net::sync::test_base_url(icu.base_url());
    let mut detail = serve_detail(&icu, "i900", stub("i900", GARMIN_RIDE));
    serve_nothing_else(&icu);
    let garmin = GarminServer::start();
    garmin.token();
    garmin.original(GARMIN_RIDE);
    garmin.hold_key();
    let _ = push("i900");
    let key = garmin_source_key(GARMIN_RIDE);
    detail.delete();
    serve_detail(&icu, "i900", served("i900", GARMIN_RIDE));

    let _ = push("i900");

    assert_eq!(name_of(&key).as_deref(), Some("Morning ride"));
    assert_eq!(body_named("i900"), None, "no second body under the id");
    assert_eq!(claimed_by("i900").as_deref(), Some(key.as_str()));
    drop(held);
}

/// Scenario: the Garmin original is stored, linked to the intervals.icu
/// activity and announced, and the app presented its entry. The webhook for
/// the intervals.icu id then arrives with the stub.
///
/// Expected behaviour: the run settles under the row that holds the ride, so
/// it finds the entry the tray already holds and withholds it, and its answer
/// names that row as the tap target.
#[test]
fn a_webhook_after_the_announced_original_posts_nothing() {
    let _guard = serial_global_state();
    let held = library();
    let install = crate::persistence::engine_install();
    let icu = MockServer::start();
    let _base = crate::net::sync::test_base_url(icu.base_url());
    serve_detail(&icu, "i900", stub("i900", GARMIN_RIDE));
    serve_nothing_else(&icu);
    let garmin = GarminServer::start();
    garmin.token();
    garmin.original(GARMIN_RIDE);
    garmin.hold_key();
    let _ = push("i900");
    let key = garmin_source_key(GARMIN_RIDE);
    assert_eq!(claimed_by("i900").as_deref(), Some(key.as_str()));
    let name = name_of(&key).unwrap_or_default();
    assert!(crate::push::announce_pulled_ride(
        install,
        &key,
        &name,
        crate::push::Arrival {
            path: crate::push::claims::ClaimPath::GarminPull,
            settled: None,
        }
    ));
    let shown = crate::push::recorded_entry(&key).expect("the pulled entry");
    crate::push::confirm_pulled_ride_posted(install, &key, &shown.title, &shown.body);

    let answer: serde_json::Value = serde_json::from_str(
        &activity_push_json_at("i900", ATHLETE, garmin_now())
            .expect("an answer")
            .expect("an entry"),
    )
    .expect("json");

    assert_eq!(answer["repeat"], true, "{answer}");
    assert_eq!(answer["key"], key.as_str(), "{answer}");
    let posted: i64 = crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM push_runs WHERE posted_title IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .expect("the count")
    })
    .expect("the engine");
    assert_eq!(posted, 1, "the ride alerted once");
    drop(held);
}

/// Scenario: the webhook announced the ride under its intervals.icu id, and the
/// Garmin original later absorbs that row.
///
/// Expected behaviour: the announcement, its claims and its runs follow the ride
/// to the key that stays, the earliest post time is kept, and the ride reads as
/// announced under the new key, so no second alert is posted for it.
#[test]
fn an_announcement_follows_the_ride_to_the_key_that_stays() {
    let engine = crate::persistence::PersistentEngine::in_memory().expect("an engine");
    let key = garmin_source_key(GARMIN_RIDE);
    for (id, at) in [("i900", 1_000), (key.as_str(), 2_000)] {
        engine
            .db
            .execute(
                "INSERT INTO push_runs (ts, activity_id, outcome, posted_title, posted_body)
                 VALUES (?2, ?1, 'posted', 'Title', 'Body')",
                rusqlite::params![id, at],
            )
            .expect("a run");
        engine
            .db
            .execute(
                "INSERT INTO push_claims (ts, activity_id, path, outcome, placement, rung, title, body)
                 VALUES (?2, ?1, 'webhook', 'posted', 'post', 'none', 'Title', 'Body')",
                rusqlite::params![id, at],
            )
            .expect("a claim");
    }
    engine
        .db
        .execute(
            "INSERT INTO push_announced (activity_id, first_posted_at, title, body, outcome)
             VALUES ('i900', 1000, 'Title', 'Body', 'posted'), (?1, 2000, 'Later', 'Body', 'posted')",
            [&key],
        )
        .expect("the announcements");

    crate::persistence::ride_rows::move_record_rows(&engine.db, "i900", &key).expect("the move");

    let count = |table: &str, id: &str| -> i64 {
        engine
            .db
            .query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE activity_id = ?1"),
                [id],
                |row| row.get(0),
            )
            .expect("a count")
    };
    for table in ["push_announced", "push_claims", "push_runs"] {
        assert_eq!(count(table, "i900"), 0, "{table} left under the old key");
    }
    assert_eq!(count("push_claims", &key), 2);
    assert_eq!(count("push_runs", &key), 2);
    let (first, title): (i64, String) = engine
        .db
        .query_row(
            "SELECT first_posted_at, title FROM push_announced WHERE activity_id = ?1",
            [&key],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("the announcement");
    assert_eq!(first, 1000, "the earliest post time is kept");
    assert_eq!(title, "Later", "the staying row's entry stands");
}

/// Scenario: only the old key was announced when the original absorbs it.
///
/// Expected behaviour: the announcement is found under the key that stays.
#[test]
fn a_lone_announcement_is_found_under_the_key_that_stays() {
    let engine = crate::persistence::PersistentEngine::in_memory().expect("an engine");
    let key = garmin_source_key(GARMIN_RIDE);
    engine
        .db
        .execute(
            "INSERT INTO push_announced (activity_id, first_posted_at, title, body, outcome)
             VALUES ('i900', 1000, 'Title', 'Body', 'posted')",
            [],
        )
        .expect("the announcement");

    crate::persistence::ride_rows::move_record_rows(&engine.db, "i900", &key).expect("the move");

    let held = engine.last_posted_push(&key).expect("a read");
    assert_eq!(held.map(|h| h.1), Some("Title".to_string()));
    assert_eq!(engine.last_posted_push("i900").expect("a read"), None);
}

/// Scenario: a stub of a Garmin ride from March is completed from its original
/// on a push that runs in September, when the ride is no longer news.
///
/// Expected behaviour: the original is linked to the stub as it is for a recent
/// ride, and the run is recorded as not news, so nothing is announced.
#[test]
fn a_stub_of_an_old_garmin_ride_is_linked_and_not_announced() {
    let _guard = serial_global_state();
    let held = library();
    let icu = MockServer::start();
    let _base = crate::net::sync::test_base_url(icu.base_url());
    let _detail = serve_detail(&icu, "i900", stub("i900", GARMIN_RIDE));
    serve_nothing_else(&icu);
    let garmin = GarminServer::start();
    garmin.token();
    garmin.original(GARMIN_RIDE);
    garmin.hold_key();

    let pushed = activity_push_run(
        crate::persistence::engine_install(),
        "i900",
        ATHLETE,
        &test_gate(false, false),
        test_now(),
        &mut runs::RunTimes::default(),
    )
    .expect("the push ran")
    .expect("the library it started in");

    assert_eq!(
        pushed.run.answer.err().map(|quiet| quiet.outcome),
        Some(PushRunOutcome::NotNews)
    );
    let key = garmin_source_key(GARMIN_RIDE);
    assert_eq!(pushed.key, key);
    assert_eq!(claimed_by("i900").as_deref(), Some(key.as_str()));
    drop(held);
}
