use super::*;
use crate::{FfiGarminPull, FfiGarminPullPhase};
use std::thread;

const KEY: &str = "tkn-0123456789-abcdef";

fn answer_of(status: &str, account: Option<&str>) -> FfiLinkGarminAnswer {
    FfiLinkGarminAnswer {
        status: status.to_owned(),
        account: account.map(str::to_owned),
        pull: None,
        removal: None,
        replaced: None,
    }
}

fn next_request() -> FfiPhoneAsk {
    for _ in 0..500 {
        if let Some(ask) = request() {
            return ask;
        }
        thread::sleep(Duration::from_millis(5));
    }
    panic!("no request reached the board");
}

fn asked(
    kind: Kind,
    secret: Option<&str>,
    wait: Duration,
) -> thread::JoinHandle<Result<Value, String>> {
    let secret = secret.map(str::to_owned);
    thread::spawn(move || ask(kind, "Laptop", secret, wait))
}

#[test]
fn a_key_reaches_the_app_once_and_the_browser_hears_only_the_status() {
    let _turn = crate::test_globals::serial_global_state();
    let browser = asked(Kind::ConnectKey, Some(KEY), CONSENT_WAIT);
    let shown = next_request();
    assert_eq!(shown.kind, "connectKey");
    assert_eq!(shown.browser, "Laptop");
    assert!(
        !format!("{shown:?}").contains(KEY),
        "the request shown carries no key"
    );
    assert_eq!(take_secret(shown.id).as_deref(), Some(KEY));
    assert_eq!(take_secret(shown.id), None, "the key is taken once");
    assert!(answer(shown.id, answer_of("connected", Some("Sam R"))));
    let reply = browser.join().expect("the ask ends").expect("an answer");
    assert_eq!(reply["status"], "connected");
    assert_eq!(reply["account"], "Sam R");
    assert!(!reply.to_string().contains(KEY));
}

#[test]
fn a_state_answer_carries_the_pull_its_phase_and_counts() {
    let _turn = crate::test_globals::serial_global_state();
    let browser = asked(Kind::State, None, CONSENT_WAIT);
    let shown = next_request();
    let pull = FfiGarminPull {
        phase: FfiGarminPullPhase::Running,
        resume_at: None,
        halt: None,
        stored: 12,
        reached_month: Some("2025-03".to_owned()),
        backfill_done: false,
        given_up: 2,
    };
    assert!(answer(
        shown.id,
        FfiLinkGarminAnswer {
            pull: Some(pull),
            removal: None,
            ..answer_of("connected", Some("Sam R"))
        },
    ));
    let reply = browser.join().expect("the ask ends").expect("an answer");
    assert_eq!(reply["pull"]["phase"], "running");
    assert_eq!(reply["pull"]["stored"], 12);
    assert_eq!(reply["pull"]["reachedMonth"], "2025-03");
    assert_eq!(reply["pull"]["givenUp"], 2);
}

#[test]
fn a_state_answer_without_a_pull_says_so_with_null() {
    let _turn = crate::test_globals::serial_global_state();
    let browser = asked(Kind::State, None, CONSENT_WAIT);
    let shown = next_request();
    assert!(answer(shown.id, answer_of("off", None)));
    let reply = browser.join().expect("the ask ends").expect("an answer");
    assert!(reply["pull"].is_null());
}

#[test]
fn a_request_is_shown_once() {
    let _turn = crate::test_globals::serial_global_state();
    let browser = asked(Kind::State, None, CONSENT_WAIT);
    let shown = next_request();
    assert_eq!(request(), None, "a second poll finds nothing new");
    answer(shown.id, answer_of("off", None));
    browser.join().expect("the ask ends").expect("an answer");
}

#[test]
fn a_refusal_keeps_nothing_and_says_so() {
    let _turn = crate::test_globals::serial_global_state();
    let browser = asked(Kind::ConnectKey, Some(KEY), CONSENT_WAIT);
    let shown = next_request();
    assert!(answer(shown.id, answer_of("refused", None)));
    assert_eq!(
        take_secret(shown.id),
        None,
        "a refused key is gone from the board"
    );
    let reply = browser.join().expect("the ask ends").expect("an answer");
    assert_eq!(reply["status"], "refused");
}

#[test]
fn a_phone_that_never_answers_ends_the_request_and_drops_the_key() {
    let _turn = crate::test_globals::serial_global_state();
    let outcome = ask(
        Kind::ConnectKey,
        "Laptop",
        Some(KEY.to_owned()),
        Duration::from_millis(40),
    );
    assert_eq!(outcome, Err(NO_ANSWER.to_owned()));
    assert_eq!(request(), None);
}

#[test]
fn an_answer_that_repeats_the_key_is_not_sent() {
    let _turn = crate::test_globals::serial_global_state();
    let browser = asked(Kind::ConnectKey, Some(KEY), CONSENT_WAIT);
    let shown = next_request();
    answer(shown.id, answer_of("connected", Some(KEY)));
    let outcome = browser.join().expect("the ask ends");
    let error = outcome.expect_err("the answer carried the key");
    assert!(!error.contains(KEY));
}

#[test]
fn an_unknown_status_or_an_ended_request_is_not_answered() {
    let _turn = crate::test_globals::serial_global_state();
    assert!(!answer(u32::MAX, answer_of("connected", None)));
    let browser = asked(Kind::State, None, CONSENT_WAIT);
    let shown = next_request();
    assert!(!answer(shown.id, answer_of("fine", None)));
    assert!(answer(shown.id, answer_of("off", None)));
    browser.join().expect("the ask ends").expect("an answer");
    assert!(
        !answer(shown.id, answer_of("off", None)),
        "the request has ended"
    );
}

#[test]
fn a_request_is_open_until_it_is_answered_or_its_wait_passes() {
    let _turn = crate::test_globals::serial_global_state();
    assert!(!is_open(u32::MAX), "an id nobody holds is not open");
    let browser = asked(Kind::State, None, CONSENT_WAIT);
    let shown = next_request();
    assert!(is_open(shown.id));
    answer(shown.id, answer_of("off", None));
    assert!(!is_open(shown.id), "an answered request is no longer open");
    browser.join().expect("the ask ends").expect("an answer");

    let lapsing = asked(Kind::ConnectKey, Some(KEY), Duration::from_millis(150));
    let shown = next_request();
    assert!(is_open(shown.id));
    let _ = lapsing.join().expect("the ask ends");
    assert!(!is_open(shown.id), "a lapsed request is no longer open");
}

#[test]
fn the_consent_wait_outlasts_the_quick_wait_and_ends_before_the_pages_sixty_seconds() {
    assert_eq!(CONSENT_WAIT, Duration::from_secs(58));
    assert!(CONSENT_WAIT > QUICK_WAIT);
}
