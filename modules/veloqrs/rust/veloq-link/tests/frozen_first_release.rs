//! Scenario: a computer holding the credentials and setup message the first
//! release that carries the link made, frozen in `frozen/first_release.json`,
//! reaches the phone built today.
//!
//! Expected behaviour: every credential and name the old client uses is one the
//! phone still answers on the day the client made it, and the sealed offer
//! still opens. A change to a derivation that breaks this must keep answering
//! the old one beside the new.

use serde_json::Value;
use veloq_link::pairing::{
    direct_credentials_answered, link_hosts, pairing_credentials, pairing_host, room_for,
};
use veloq_link::setup::{Seen, Sender, open, setup_key};

fn frozen() -> Value {
    serde_json::from_str(include_str!("frozen/first_release.json")).expect("the file is JSON")
}

fn text<'a>(value: &'a Value, path: &[&str]) -> &'a str {
    path.iter()
        .fold(value, |at, key| &at[*key])
        .as_str()
        .unwrap_or_else(|| panic!("{path:?} is text"))
}

fn secret(frozen: &Value) -> Vec<u8> {
    let hex = text(frozen, &["inputs", "secretHex"]);
    (0..hex.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&hex[at..at + 2], 16).expect("hex"))
        .collect()
}

#[test]
fn the_phone_still_answers_the_frozen_direct_credentials_on_the_day_they_were_made() {
    let frozen = frozen();
    let (browser, phone) = (
        text(&frozen, &["inputs", "browserFingerprint"]),
        text(&frozen, &["inputs", "phoneFingerprint"]),
    );
    let day = frozen["inputs"]["day"].as_i64().expect("a day");
    let answered = direct_credentials_answered(&secret(&frozen), browser, phone, day);
    let (ufrag, pwd) = (
        text(&frozen, &["outputs", "direct", "ufrag"]),
        text(&frozen, &["outputs", "direct", "pwd"]),
    );
    assert!(
        answered
            .iter()
            .any(|credentials| credentials.ufrag == ufrag && credentials.pwd == pwd),
        "the phone no longer admits the first release's direct credentials"
    );
}

#[test]
fn the_phone_still_answers_the_frozen_names_and_room_and_pairing_credentials() {
    let frozen = frozen();
    let secret = secret(&frozen);
    let (browser, phone) = (
        text(&frozen, &["inputs", "browserFingerprint"]),
        text(&frozen, &["inputs", "phoneFingerprint"]),
    );
    let day = frozen["inputs"]["day"].as_i64().expect("a day");
    assert!(
        link_hosts(&secret, browser, phone, day)
            .iter()
            .any(|name| name == text(&frozen, &["outputs", "names", "link"])),
        "the phone no longer answers the first release's private name"
    );
    assert_eq!(
        pairing_host(&secret, browser),
        text(&frozen, &["outputs", "names", "pairing"])
    );
    assert_eq!(
        room_for(&secret, browser, phone),
        text(&frozen, &["outputs", "room"])
    );
    let pairing = pairing_credentials(&secret, browser);
    assert_eq!(
        pairing.ufrag,
        text(&frozen, &["outputs", "pairing", "ufrag"])
    );
    assert_eq!(pairing.pwd, text(&frozen, &["outputs", "pairing", "pwd"]));
}

#[test]
fn the_phone_still_opens_the_frozen_sealed_offer() {
    let frozen = frozen();
    let (browser, phone) = (
        text(&frozen, &["inputs", "browserFingerprint"]),
        text(&frozen, &["inputs", "phoneFingerprint"]),
    );
    let key = setup_key(&secret(&frozen), browser, phone, Sender::Browser);
    let key_hex: String = key.iter().map(|byte| format!("{byte:02x}")).collect();
    assert_eq!(
        key_hex,
        text(&frozen, &["outputs", "setup", "browserKeyHex"])
    );
    let at = frozen["outputs"]["setup"]["at"].as_i64().expect("a time");
    let opened = open(
        &key,
        "offer",
        text(&frozen, &["outputs", "setup", "sealedOffer"]),
        at + 5,
        &mut Seen::default(),
    );
    assert_eq!(
        opened.as_deref(),
        Ok(text(&frozen, &["inputs", "setupOffer"]))
    );
}
