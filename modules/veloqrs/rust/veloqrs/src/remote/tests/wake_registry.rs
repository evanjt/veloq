//! The registry against a relay that records what it was sent, over a real
//! library: what goes out for live links, renewals, unlinks, lapses, a cleared
//! token and a relay that does not answer.

use super::*;
use crate::persistence::linked_devices;
use crate::remote::pairing;
use std::cell::RefCell;
use std::collections::VecDeque;
use veloq_link::pairing::LINK_TTL_SECS;

const TOKEN_A: &str = "ExponentPushToken[harbour-lantern]";
const TOKEN_B: &str = "ExponentPushToken[quarry-kettle]";
const LAPTOP: &str = "sha-256 AA:BB";
const TABLET: &str = "sha-256 CC:DD";
const PAIRED: i64 = 1_900_000_000;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Call {
    Register {
        id: String,
        key: [u8; 32],
        token: String,
        platform: LinkWakePlatform,
        expires: i64,
    },
    Remove {
        id: String,
        key: [u8; 32],
    },
}

/// A relay that records each request and answers from a script, `Done` once
/// the script runs out.
#[derive(Default)]
struct Relay {
    calls: RefCell<Vec<Call>>,
    answers: RefCell<VecDeque<Answer>>,
}

impl Relay {
    fn answering(answers: &[Answer]) -> Self {
        Self {
            calls: RefCell::default(),
            answers: RefCell::new(answers.iter().copied().collect()),
        }
    }

    fn answer(&self) -> Answer {
        self.answers
            .borrow_mut()
            .pop_front()
            .unwrap_or(Answer::Done)
    }

    fn take(&self) -> Vec<Call> {
        std::mem::take(&mut *self.calls.borrow_mut())
    }
}

impl WakeRelay for Relay {
    fn register(&self, id: &str, registration: &Registration<'_>) -> Answer {
        self.calls.borrow_mut().push(Call::Register {
            id: id.to_owned(),
            key: *registration.key,
            token: registration.token.to_owned(),
            platform: registration.platform,
            expires: registration.expires,
        });
        self.answer()
    }

    fn remove(&self, id: &str, key: &[u8; 32]) -> Answer {
        self.calls.borrow_mut().push(Call::Remove {
            id: id.to_owned(),
            key: *key,
        });
        self.answer()
    }
}

/// A library with the laptop and the tablet linked at [`PAIRED`], each with
/// its own secret, and no token handed over yet.
fn library() -> tempfile::TempDir {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("wakes.db");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_str().unwrap().to_string()
        )
    );
    crate::error::with_engine(|engine| {
        linked_devices::add(&engine.db, "Laptop", LAPTOP, Some(&[5; 32]), PAIRED).unwrap();
        linked_devices::add(&engine.db, "Tablet", TABLET, Some(&[6; 32]), PAIRED).unwrap();
    })
    .unwrap();
    reset_token();
    dir
}

/// The wake id and key the phone derives for `browser` with `secret`.
fn wake_of(browser: &str, secret: [u8; 32]) -> (String, [u8; 32]) {
    let phone = pairing::fingerprint_of(&super::super::service::certificate().unwrap().certificate);
    (
        pairing::wake_id(&secret, browser, &phone),
        pairing::wake_key(&secret, browser, &phone),
    )
}

fn register(browser: &str, secret: [u8; 32], token: &str, renewed_at: i64) -> Call {
    let (id, key) = wake_of(browser, secret);
    Call::Register {
        id,
        key,
        token: token.to_owned(),
        platform: LinkWakePlatform::Android,
        expires: renewed_at + LINK_TTL_SECS,
    }
}

fn remove(browser: &str, secret: [u8; 32]) -> Call {
    let (id, key) = wake_of(browser, secret);
    Call::Remove { id, key }
}

fn held() -> Vec<link_wakes::Held> {
    crate::error::with_engine(|engine| link_wakes::held(&engine.db).unwrap()).unwrap()
}

fn row_id(fingerprint: &str) -> String {
    crate::error::with_engine(|engine| {
        linked_devices::id_of(&engine.db, fingerprint)
            .unwrap()
            .unwrap()
    })
    .unwrap()
}

fn sorted(mut calls: Vec<Call>) -> Vec<Call> {
    calls.sort_by_key(|call| format!("{call:?}"));
    calls
}

#[test]
fn each_live_link_is_registered_once_and_nothing_unchanged_is_sent_again() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::default();
    let now = PAIRED + 60;

    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, now).unwrap();
    assert_eq!(
        sorted(relay.take()),
        sorted(vec![
            register(LAPTOP, [5; 32], TOKEN_A, PAIRED),
            register(TABLET, [6; 32], TOKEN_A, PAIRED),
        ])
    );

    reconcile_with(&relay, now).unwrap();
    assert_eq!(relay.take(), vec![], "nothing changed, nothing is sent");

    // A restart hands the same token over again and finds every record sent.
    reset_token();
    reconcile_with(&relay, now).unwrap();
    assert_eq!(
        relay.take(),
        vec![],
        "an unknown token neither registers nor removes"
    );
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, now).unwrap();
    assert_eq!(relay.take(), vec![], "a restart sends nothing unchanged");

    set_token(Some(TOKEN_B), LinkWakePlatform::Android);
    reconcile_with(&relay, now).unwrap();
    assert_eq!(
        sorted(relay.take()),
        sorted(vec![
            register(LAPTOP, [5; 32], TOKEN_B, PAIRED),
            register(TABLET, [6; 32], TOKEN_B, PAIRED),
        ]),
        "a new token is registered for every link"
    );
}

#[test]
fn a_registration_carries_the_key_token_platform_and_expiry_and_nothing_else() {
    let key = [0xab; 32];
    let body = register_body(&Registration {
        key: &key,
        token: TOKEN_A,
        platform: LinkWakePlatform::Ios,
        expires: PAIRED,
    });
    let mut fields: Vec<&str> = body
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    fields.sort_unstable();
    assert_eq!(fields, ["expires", "key", "platform", "token"]);
    assert_eq!(body["key"], "ab".repeat(32));
    assert_eq!(body["platform"], "ios");
    assert_eq!(body["expires"], PAIRED);
    assert_eq!(
        remove_body(&key),
        serde_json::json!({ "key": "ab".repeat(32) })
    );
}

#[test]
fn a_connection_that_renews_one_link_re_registers_that_link_only() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::default();
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    relay.take();

    let renewed = PAIRED + 86_400;
    crate::error::with_engine(|engine| {
        linked_devices::touch(&engine.db, TABLET, renewed).unwrap();
    })
    .unwrap();
    reconcile_with(&relay, renewed).unwrap();
    assert_eq!(
        relay.take(),
        vec![register(TABLET, [6; 32], TOKEN_A, renewed)]
    );
}

#[test]
fn an_unlink_asks_for_a_reconcile_and_the_reconcile_removes_its_record() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::default();
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    let now = crate::remote::service::now();
    crate::error::with_engine(|engine| {
        linked_devices::touch(&engine.db, LAPTOP, now).unwrap();
        linked_devices::touch(&engine.db, TABLET, now).unwrap();
    })
    .unwrap();
    reconcile_with(&relay, now).unwrap();
    relay.take();

    let before = kicks();
    assert!(crate::remote::service::unlink(&row_id(LAPTOP)).unwrap());
    assert!(kicks() > before, "an unlink asks for a reconcile");
    reconcile_with(&relay, now).unwrap();
    assert_eq!(relay.take(), vec![remove(LAPTOP, [5; 32])]);
    assert_eq!(held().len(), 1, "only the tablet's record is held");

    reconcile_with(&relay, now).unwrap();
    assert_eq!(relay.take(), vec![]);
}

#[test]
fn a_removal_that_fails_is_sent_again_until_it_is_answered() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::answering(&[Answer::Done, Answer::Done, Answer::Failed, Answer::Failed]);
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    relay.take();

    crate::error::with_engine(|engine| {
        engine
            .db
            .execute(
                "DELETE FROM linked_devices WHERE fingerprint = ?1",
                [LAPTOP],
            )
            .unwrap();
    })
    .unwrap();
    for _ in 0..3 {
        reconcile_with(&relay, PAIRED + 60).unwrap();
        assert_eq!(relay.take(), vec![remove(LAPTOP, [5; 32])]);
    }
    reconcile_with(&relay, PAIRED + 60).unwrap();
    assert_eq!(
        relay.take(),
        vec![],
        "an answered removal is not sent again"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removal_the_relay_does_not_hold_counts_as_done() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::answering(&[Answer::Done, Answer::Done, Answer::Absent, Answer::Absent]);
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    relay.take();

    set_token(None, LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    assert_eq!(relay.take().len(), 2);
    assert!(held().is_empty());
}

#[test]
fn clearing_the_token_removes_every_record() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::default();
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    relay.take();

    set_token(Some("  "), LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    assert_eq!(
        sorted(relay.take()),
        sorted(vec![remove(LAPTOP, [5; 32]), remove(TABLET, [6; 32])]),
        "a blank token is no token"
    );
    assert!(held().is_empty());
    reconcile_with(&relay, PAIRED + 60).unwrap();
    assert_eq!(relay.take(), vec![]);
}

#[test]
fn a_lapsed_link_has_its_record_removed_and_the_sweep_asks_for_it() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::default();
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    relay.take();

    let later = PAIRED + LINK_TTL_SECS - 10;
    crate::error::with_engine(|engine| {
        linked_devices::touch(&engine.db, TABLET, later).unwrap();
    })
    .unwrap();
    let lapsed = PAIRED + LINK_TTL_SECS + 1;
    reconcile_with(&relay, lapsed).unwrap();
    assert_eq!(
        sorted(relay.take()),
        sorted(vec![
            remove(LAPTOP, [5; 32]),
            register(TABLET, [6; 32], TOKEN_A, later),
        ])
    );

    // The sweep runs on the real clock, so both links are aged past it.
    let old = crate::remote::service::now() - LINK_TTL_SECS - 1;
    crate::error::with_engine(|engine| {
        engine
            .db
            .execute("UPDATE linked_devices SET renewed_at = ?1", [old])
            .unwrap();
    })
    .unwrap();
    let before = kicks();
    assert_eq!(crate::remote::service::sweep_lapsed().unwrap().len(), 2);
    assert!(
        kicks() > before,
        "a sweep that removed a link asks for a reconcile"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_registration_whose_answer_was_lost_is_sent_again_and_still_removed() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::answering(&[Answer::Failed, Answer::Failed]);
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    assert_eq!(relay.take().len(), 2);
    assert!(
        held().iter().all(|record| record.token_digest.is_none()),
        "an unanswered registration is held as on its way"
    );

    reconcile_with(&relay, PAIRED + 60).unwrap();
    assert_eq!(
        relay.take().len(),
        2,
        "an unanswered registration is sent again"
    );

    crate::error::with_engine(|engine| {
        engine.db.execute("DELETE FROM linked_devices", []).unwrap();
    })
    .unwrap();
    reset_token();
    reconcile_with(&relay, PAIRED + 60).unwrap();
    assert_eq!(
        sorted(relay.take()),
        sorted(vec![remove(LAPTOP, [5; 32]), remove(TABLET, [6; 32])]),
        "a record the relay may hold is removed with its link, token or not"
    );
}

#[test]
fn a_wipe_keeps_the_owed_removals_and_asks_for_a_reconcile() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = library();
    let relay = Relay::default();
    set_token(Some(TOKEN_A), LinkWakePlatform::Android);
    reconcile_with(&relay, PAIRED + 60).unwrap();
    relay.take();

    let before = kicks();
    crate::persistence::clear_all_background(None)
        .wait()
        .unwrap();
    assert!(kicks() > before, "a wipe asks for a reconcile");
    assert_eq!(
        held().len(),
        2,
        "a sign-out keeps what the relay still holds"
    );
    reconcile_with(&relay, PAIRED + 60).unwrap();
    assert_eq!(
        sorted(relay.take()),
        sorted(vec![remove(LAPTOP, [5; 32]), remove(TABLET, [6; 32])])
    );
}

/// The registry's thread owns no runtime, and building the relay's client
/// there must not need one.
#[test]
fn relay_builds_on_a_thread_with_no_runtime_entered() {
    let built = std::thread::spawn(|| HttpRelay::new().client.is_some())
        .join()
        .expect("building the relay must not panic");
    assert!(built);
}

/// Sending is the other half of the thread's body: the request's timeout is
/// armed when the request is created, so a plain thread with no runtime
/// entered must be able to send, and an unreachable relay is a failed answer.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn relay_sends_on_a_thread_with_no_runtime_entered() {
    let answer = std::thread::spawn(|| {
        let mut relay = HttpRelay::new();
        relay.base = "https://127.0.0.1:1/link/wake/".to_owned();
        relay.remove("some-id", &[7; 32])
    })
    .join()
    .expect("sending to the relay must not panic");
    assert_eq!(answer, Answer::Failed);
}
