//! The pairing rule as a pure function of the invitation, both certificates,
//! the proof, the time and the secrets already spent.

use super::*;
use crate::remote::scope::Scope;
use std::collections::HashSet;

const BROWSER: &str = "sha-256 AA:AA";
const PHONE: &str = "sha-256 BB:BB";
const NOW: i64 = 1_700_000_000;

fn invitation() -> Invitation {
    let qr = format!(
        r#"{{"v":1,"room":"room-0123456789abcdefghij","secret":"{}","fp":"SHA-256 aa:aa","exp":{}}}"#,
        encode_secret(&[7u8; 32]),
        NOW + 60
    );
    Invitation::parse(&qr, NOW).expect("a good invitation")
}

fn browser_proof(invitation: &Invitation, phone: &str) -> Vec<u8> {
    proof(
        &invitation.secret,
        Role::Browser,
        &invitation.browser,
        phone,
    )
    .to_vec()
}

#[test]
fn a_good_pairing_is_accepted_once() {
    let invitation = invitation();
    let mut spent = HashSet::new();
    let proof = browser_proof(&invitation, PHONE);
    assert_eq!(
        verify(&invitation, BROWSER, PHONE, &proof, NOW, &mut spent),
        Ok(())
    );
    assert_eq!(
        verify(&invitation, BROWSER, PHONE, &proof, NOW, &mut spent),
        Err(PairingRefusal::Spent)
    );
}

#[test]
fn an_expired_invitation_is_refused() {
    let invitation = invitation();
    let proof = browser_proof(&invitation, PHONE);
    assert_eq!(
        verify(
            &invitation,
            BROWSER,
            PHONE,
            &proof,
            NOW + 61,
            &mut HashSet::new()
        ),
        Err(PairingRefusal::Expired)
    );
}

#[test]
fn another_browser_presenting_the_secret_is_refused() {
    let invitation = invitation();
    let proof = browser_proof(&invitation, PHONE);
    assert_eq!(
        verify(
            &invitation,
            "sha-256 CC:CC",
            PHONE,
            &proof,
            NOW,
            &mut HashSet::new()
        ),
        Err(PairingRefusal::WrongBrowser)
    );
}

#[test]
fn a_proof_made_over_a_swapped_phone_certificate_is_refused() {
    let invitation = invitation();
    let proof = browser_proof(&invitation, "sha-256 DD:DD");
    assert_eq!(
        verify(
            &invitation,
            BROWSER,
            PHONE,
            &proof,
            NOW,
            &mut HashSet::new()
        ),
        Err(PairingRefusal::BadProof)
    );
}

#[test]
fn a_wrong_proof_spends_the_secret() {
    let invitation = invitation();
    let mut spent = HashSet::new();
    assert_eq!(
        verify(&invitation, BROWSER, PHONE, &[0u8; 32], NOW, &mut spent),
        Err(PairingRefusal::BadProof)
    );
    let good = browser_proof(&invitation, PHONE);
    assert_eq!(
        verify(&invitation, BROWSER, PHONE, &good, NOW, &mut spent),
        Err(PairingRefusal::Spent)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_truncated_or_padded_proof_is_refused() {
    let invitation = invitation();
    let good = browser_proof(&invitation, PHONE);
    let mut padded = good.clone();
    padded.push(0);
    for given in [&good[..31], &padded[..], &[][..]] {
        assert_eq!(
            verify(&invitation, BROWSER, PHONE, given, NOW, &mut HashSet::new()),
            Err(PairingRefusal::BadProof)
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_phone_proof_differs_from_the_browser_proof() {
    let invitation = invitation();
    let browser = proof(&invitation.secret, Role::Browser, BROWSER, PHONE);
    let phone = proof(&invitation.secret, Role::Phone, BROWSER, PHONE);
    assert_ne!(browser, phone);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_invitation_lasting_past_the_cap_is_cut_to_it() {
    let qr = format!(
        r#"{{"v":1,"room":"room-0123456789abcdefghij","secret":"{}","fp":"sha-256 AA:AA","exp":{}}}"#,
        encode_secret(&[7u8; 32]),
        NOW + 86_400
    );
    let invitation = Invitation::parse(&qr, NOW).unwrap();
    assert_eq!(invitation.expires_at, NOW + PAIRING_TTL_SECS);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn malformed_and_stale_invitations_are_refused() {
    assert_eq!(
        Invitation::parse("nope", NOW).err(),
        Some(PairingRefusal::Malformed)
    );
    let short = format!(
        r#"{{"v":1,"room":"room-0123456789abcdefghij","secret":"{}","fp":"sha-256 AA:AA","exp":{}}}"#,
        encode_secret(&[7u8; 8]),
        NOW + 60
    );
    assert_eq!(
        Invitation::parse(&short, NOW).err(),
        Some(PairingRefusal::Malformed)
    );
    let stale = format!(
        r#"{{"v":1,"room":"room-0123456789abcdefghij","secret":"{}","fp":"sha-256 AA:AA","exp":{}}}"#,
        encode_secret(&[7u8; 32]),
        NOW - 1
    );
    assert_eq!(
        Invitation::parse(&stale, NOW).err(),
        Some(PairingRefusal::Expired)
    );
}

fn prove_params(invitation: &Invitation, phone: &str, name: &str) -> serde_json::Value {
    serde_json::json!({
        "proof": encode_secret(&browser_proof(invitation, phone)),
        "name": name,
    })
}

#[test]
fn a_proved_browser_is_linked_only_once_the_athlete_accepts() {
    let mut pairing = Pairing::new(invitation());
    let mut spent = HashSet::new();
    assert!(pairing.admits(BROWSER, NOW));
    assert!(!pairing.admits("sha-256 CC:CC", NOW));

    let params = prove_params(&pairing.invitation, PHONE, " Firefox on Linux ");
    let reply = pairing
        .answer(BROWSER, PHONE, "pair.prove", params, NOW, &mut spent)
        .expect("proved");
    let expected = proof(&pairing.invitation.secret, Role::Phone, BROWSER, PHONE);
    assert_eq!(reply["phoneProof"], encode_secret(&expected));
    assert_eq!(pairing.asking(), Some("Firefox on Linux"));
    assert_eq!(
        pairing.answer(
            BROWSER,
            PHONE,
            "pair.status",
            serde_json::Value::Null,
            NOW,
            &mut spent
        ),
        Ok(serde_json::json!("waiting"))
    );

    assert_eq!(
        pairing.confirm(true),
        Some(Linked {
            name: "Firefox on Linux".to_owned(),
            fingerprint: BROWSER.to_owned(),
            kind: "browser".to_owned(),
            scope: Scopes::WITHOUT_DELETE,
            previous: None,
        })
    );
    assert_eq!(pairing.confirm(true), None);
    assert_eq!(
        pairing.answer(
            BROWSER,
            PHONE,
            "pair.status",
            serde_json::Value::Null,
            NOW,
            &mut spent
        ),
        Ok(serde_json::json!("confirmed"))
    );
}

#[test]
fn the_certificate_a_browser_held_before_reaches_the_ask_and_the_link() {
    let mut pairing = Pairing::new(invitation());
    let mut spent = HashSet::new();
    let mut params = prove_params(&pairing.invitation, PHONE, "Kite");
    params["previous"] = serde_json::json!("SHA-256 dd:01");
    pairing
        .answer(BROWSER, PHONE, "pair.prove", params, NOW, &mut spent)
        .expect("proved");
    assert_eq!(
        pairing.ask().and_then(|ask| ask.previous).as_deref(),
        Some("sha-256 DD:01")
    );
    let linked = pairing.confirm(true).expect("linked");
    assert_eq!(linked.previous.as_deref(), Some("sha-256 DD:01"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_previous_certificate_that_is_not_a_fingerprint_is_ignored() {
    let mut pairing = Pairing::new(invitation());
    let mut spent = HashSet::new();
    let mut params = prove_params(&pairing.invitation, PHONE, "Kite");
    params["previous"] = serde_json::json!("unspelled");
    pairing
        .answer(BROWSER, PHONE, "pair.prove", params, NOW, &mut spent)
        .expect("proved");
    assert_eq!(pairing.confirm(true).expect("linked").previous, None);
}

#[test]
fn a_declined_browser_is_not_linked_and_is_shut_out() {
    let mut pairing = Pairing::new(invitation());
    let mut spent = HashSet::new();
    let params = prove_params(&pairing.invitation, PHONE, "");
    pairing
        .answer(BROWSER, PHONE, "pair.prove", params, NOW, &mut spent)
        .unwrap();
    assert_eq!(pairing.asking(), Some("Browser"));
    assert_eq!(pairing.confirm(false), None);
    assert!(!pairing.admits(BROWSER, NOW));
}

#[test]
fn nothing_is_asked_or_linked_before_a_proof() {
    let mut pairing = Pairing::new(invitation());
    assert_eq!(pairing.asking(), None);
    assert_eq!(pairing.confirm(true), None);
    assert!(!pairing.admits(BROWSER, NOW + PAIRING_TTL_SECS + 1));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_proof_closes_the_pairing() {
    let mut pairing = Pairing::new(invitation());
    let mut spent = HashSet::new();
    let params = serde_json::json!({ "proof": encode_secret(&[0u8; 32]) });
    assert!(
        pairing
            .answer(BROWSER, PHONE, "pair.prove", params, NOW, &mut spent)
            .is_err()
    );
    assert_eq!(pairing.stage, Stage::Refused(PairingRefusal::BadProof));
    assert!(!pairing.admits(BROWSER, NOW));
    assert_eq!(pairing.confirm(true), None);
}

const ROOM_SECRET: [u8; 32] = [9; 32];

#[test]
fn a_linked_pair_meets_in_a_room_the_relay_takes() {
    let room = room_for(&ROOM_SECRET, BROWSER, PHONE);
    assert!(crate::remote::is_room_id(&room), "{room}");
    assert_eq!(room, room_for(&ROOM_SECRET, BROWSER, PHONE));
}

#[test]
fn each_linked_browser_has_its_own_room() {
    let room = room_for(&ROOM_SECRET, BROWSER, PHONE);
    assert_ne!(room, room_for(&ROOM_SECRET, "sha-256 CC:CC", PHONE));
    assert_ne!(room, room_for(&ROOM_SECRET, BROWSER, "sha-256 CC:CC"));
    assert_ne!(room, room_for(&ROOM_SECRET, PHONE, BROWSER));
}

#[test]
fn a_room_cannot_be_computed_from_the_fingerprints_alone() {
    let room = room_for(&ROOM_SECRET, BROWSER, PHONE);
    assert_ne!(room, room_for(&[8; 32], BROWSER, PHONE));
}

#[test]
fn the_room_pins_the_derivation_the_web_page_repeats() {
    // The page computes the same ids with SubtleCrypto, so the bytes hashed are fixed.
    assert_eq!(
        room_for(&ROOM_SECRET, BROWSER, PHONE),
        "Taj32Mw-49FizxFKWRTJzY3saP8aUCeOkTovlalofhA"
    );
}

const VECTORS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/examples/link/vectors.json");

fn unhex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).expect("hex"))
        .collect()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn vectors() -> serde_json::Value {
    let text = std::fs::read_to_string(VECTORS)
        .unwrap_or_else(|error| panic!("{VECTORS} is not readable: {error}"));
    serde_json::from_str(&text).expect("the vectors are JSON")
}

#[test]
fn every_output_in_the_vectors_is_what_the_engine_derives_from_its_inputs() {
    let vectors = vectors();
    let text = |section: &str, key: &str| -> String {
        vectors[section][key]
            .as_str()
            .unwrap_or_else(|| panic!("{section}.{key} is a string"))
            .to_owned()
    };
    let browser = text("inputs", "browserFingerprint");
    let phone = text("inputs", "phoneFingerprint");
    let secret: [u8; 32] = unhex(&text("inputs", "secretHex"))
        .try_into()
        .expect("a 32-byte secret");

    assert_eq!(text("outputs", "room"), room_for(&secret, &browser, &phone));
    assert_eq!(
        text("outputs", "browserProof"),
        hex(&proof(&secret, Role::Browser, &browser, &phone))
    );
    assert_eq!(
        text("outputs", "phoneProof"),
        hex(&proof(&secret, Role::Phone, &browser, &phone))
    );
    assert_eq!(
        text("outputs", "fingerprint"),
        fingerprint_of(&unhex(&text("inputs", "certificateHex")))
    );

    for (reply, frames) in [("shortReply", "shortFrames"), ("longReply", "longFrames")] {
        let expected: Vec<String> = vectors["outputs"][frames]
            .as_array()
            .unwrap_or_else(|| panic!("outputs.{frames} is a list"))
            .iter()
            .map(|frame| frame.as_str().expect("hex").to_owned())
            .collect();
        let actual: Vec<String> = crate::remote::protocol::frames(&text("inputs", reply))
            .iter()
            .map(|frame| hex(frame))
            .collect();
        assert_eq!(expected, actual, "{frames}");
    }
}

#[test]
fn the_long_reply_is_over_the_gzip_threshold_and_the_short_one_is_not() {
    let vectors = vectors();
    let long = vectors["inputs"]["longReply"].as_str().expect("text");
    let short = vectors["inputs"]["shortReply"].as_str().expect("text");
    assert!(long.len() > crate::remote::protocol::GZIP_OVER);
    assert!(short.len() <= crate::remote::protocol::GZIP_OVER);
}

#[test]
fn the_committed_vectors_are_the_rendered_ones() {
    let rendered = crate::remote::vectors::vectors_json();
    let kept = std::fs::read_to_string(VECTORS).unwrap_or_default();
    assert!(
        kept == rendered,
        "examples/link/vectors.json is out of date; it should read:\n{rendered}"
    );
}

fn invitation_with(fields: &str) -> Result<Invitation, PairingRefusal> {
    let qr = format!(
        r#"{{"room":"room-0123456789abcdefghij","secret":"{}","fp":"sha-256 AA:AA","exp":{}{fields}}}"#,
        encode_secret(&[7u8; 32]),
        NOW + 60
    );
    Invitation::parse(&qr, NOW)
}

#[test]
fn a_first_version_invitation_is_a_browser_asking_what_a_browser_had() {
    let invitation = invitation_with(r#","v":1"#).unwrap();
    assert_eq!(invitation.kind, "browser");
    assert_eq!(invitation.scope.words(), ["read", "edit", "import"]);
    assert!(!invitation.scope.allows(Scope::Delete));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_or_third_version_invitation_may_ask_delete() {
    for version in [2, 3] {
        let invitation = invitation_with(&format!(
            r#","v":{version},"kind":"browser","scope":["edit","import","delete"]"#
        ))
        .unwrap();
        assert_eq!(
            invitation.scope.words(),
            ["read", "edit", "import", "delete"]
        );
    }
}

#[test]
fn delete_is_answered_only_to_a_client_the_athlete_granted_it() {
    let asked = r#","v":2,"kind":"browser","scope":["delete"]"#;
    let mut without = proved_pairing(asked);
    let linked = without
        .confirm_granting(true, Scopes::READ_ONLY)
        .expect("linked");
    assert!(!linked.scope.allows(Scope::Delete));
    assert!(crate::remote::scope::refusal(Some(linked.scope), "section.delete").is_some());

    let mut with = proved_pairing(asked);
    let linked = with
        .confirm_granting(true, Scopes::parse(["delete"]).unwrap())
        .expect("linked");
    assert_eq!(
        crate::remote::scope::refusal(Some(linked.scope), "section.delete"),
        None
    );
}

#[test]
fn a_second_version_invitation_carries_the_kind_and_the_scope_it_asks() {
    let invitation =
        invitation_with(r#","v":2,"kind":"computer","scope":["edit","import"]"#).unwrap();
    assert_eq!(invitation.kind, "computer");
    assert_eq!(invitation.scope.words(), ["read", "edit", "import"]);
}

#[test]
fn a_second_version_invitation_that_names_no_scope_asks_to_read() {
    let invitation = invitation_with(r#","v":2"#).unwrap();
    assert_eq!(invitation.kind, "browser");
    assert_eq!(invitation.scope, Scopes::READ_ONLY);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_invitation_asking_what_no_client_may_hold_is_refused() {
    for fields in [
        r#","v":2,"scope":["edit","admin"]"#,
        r#","v":2,"kind":"phone""#,
        r#","v":4"#,
        r#","v":1,"kind":"computer""#,
    ] {
        assert_eq!(
            invitation_with(fields).err(),
            Some(PairingRefusal::Malformed),
            "{fields}"
        );
    }
}

fn proved_pairing(fields: &str) -> Pairing {
    let mut pairing = Pairing::new(invitation_with(fields).unwrap());
    let params = prove_params(&pairing.invitation, PHONE, "Analysis script");
    pairing
        .answer(
            BROWSER,
            PHONE,
            "pair.prove",
            params,
            NOW,
            &mut HashSet::new(),
        )
        .expect("proved");
    pairing
}

#[test]
fn the_athlete_is_asked_the_kind_and_scope_the_client_named() {
    let pairing = proved_pairing(r#","v":2,"kind":"computer","scope":["edit","import"]"#);
    let ask = pairing.ask().expect("a proved client is waiting");
    assert_eq!(ask.name, "Analysis script");
    assert_eq!(ask.kind, "computer");
    assert_eq!(ask.scope.words(), ["read", "edit", "import"]);
}

#[test]
fn the_athlete_grants_what_was_asked_or_less_never_more() {
    let mut narrowed = proved_pairing(r#","v":2,"kind":"computer","scope":["edit","import"]"#);
    let linked = narrowed
        .confirm_granting(true, Scopes::parse(["edit", "delete"]).unwrap())
        .expect("linked");
    assert_eq!(linked.scope.words(), ["read", "edit"]);
    assert_eq!(linked.kind, "computer");

    let mut refused = proved_pairing(r#","v":2,"scope":["edit"]"#);
    let linked = refused
        .confirm_granting(true, Scopes::READ_ONLY)
        .expect("linked");
    assert_eq!(linked.scope, Scopes::READ_ONLY);

    let mut declined = proved_pairing(r#","v":2,"scope":["edit"]"#);
    assert_eq!(declined.confirm_granting(false, Scopes::LEGACY), None);
}

#[test]
fn accepting_without_narrowing_grants_everything_asked() {
    let mut pairing = proved_pairing(r#","v":2,"scope":["edit"]"#);
    let linked = pairing.confirm(true).expect("linked");
    assert_eq!(linked.scope.words(), ["read", "edit"]);
}

const CODE: &str = "K7QX-M2PD-W4HN";

fn code_pairing() -> Pairing {
    Pairing::new(Invitation::parse(CODE, NOW).expect("a typed code opens an invitation"))
}

fn script_prove(
    pairing: &mut Pairing,
    presented: &str,
    now: i64,
) -> Result<serde_json::Value, String> {
    let secret = veloq_link::pairing::code_secret("K7QXM2PDW4HN");
    let params = serde_json::json!({
        "proof": encode_secret(&proof(&secret, Role::Browser, presented, PHONE)),
        "name": "analysis.py",
    });
    pairing.answer(
        presented,
        PHONE,
        "pair.prove",
        params,
        now,
        &mut HashSet::new(),
    )
}

#[test]
fn a_typed_code_asks_a_computer_for_read_only_in_the_room_the_code_names() {
    let invitation = Invitation::parse(" k7qx m2pd-w4hn ", NOW).expect("spelling is forgiven");
    assert_eq!(invitation.kind, "computer");
    assert_eq!(invitation.scope, Scopes::parse(["read"]).unwrap());
    assert_eq!(
        invitation.room,
        veloq_link::pairing::code_room("K7QXM2PDW4HN")
    );
    assert!(crate::remote::is_room_id(&invitation.room));
    assert_eq!(invitation.expires_at, NOW + PAIRING_TTL_SECS);
}

#[test]
fn a_text_that_is_neither_an_invitation_nor_a_code_is_refused() {
    for text in [
        "",
        "K7QX-M2PD",
        "K7QX-M2PD-W4HN-X",
        "K7QX-M2PD-W4H0",
        "K7QX-M2PD-W4H!",
    ] {
        assert_eq!(
            Invitation::parse(text, NOW).err(),
            Some(PairingRefusal::Malformed),
            "{text:?}"
        );
    }
}

#[test]
fn an_allowed_code_pins_the_script_once_with_read_only() {
    let mut pairing = code_pairing();
    assert!(pairing.admits(BROWSER, NOW));
    script_prove(&mut pairing, BROWSER, NOW).expect("the code's holder proves");
    assert_eq!(pairing.asking(), Some("analysis.py"));
    assert!(
        !pairing.admits("sha-256 CC:CC", NOW),
        "only the connection that proved"
    );
    let linked = pairing.confirm(true).expect("linked");
    assert_eq!(linked.fingerprint, BROWSER);
    assert_eq!(linked.kind, "computer");
    assert_eq!(linked.scope, Scopes::parse(["read"]).unwrap());
    assert_eq!(
        pairing.confirm(true),
        None,
        "the second answer pins nothing"
    );
}

#[test]
fn a_denied_code_pins_nothing_and_shuts_the_script_out() {
    let mut pairing = code_pairing();
    script_prove(&mut pairing, BROWSER, NOW).expect("proved");
    assert_eq!(pairing.confirm(false), None);
    assert_eq!(pairing.stage, Stage::Declined);
    assert!(!pairing.admits(BROWSER, NOW));
}

#[test]
fn an_expired_code_is_refused_and_pins_nothing() {
    let mut pairing = code_pairing();
    let late = NOW + PAIRING_TTL_SECS + 1;
    assert!(!pairing.admits(BROWSER, late));
    assert!(script_prove(&mut pairing, BROWSER, late).is_err());
    assert_eq!(pairing.stage, Stage::Refused(PairingRefusal::Expired));
    assert_eq!(pairing.confirm(true), None);
}

#[test]
fn a_connection_that_does_not_know_the_code_is_refused_and_closes_the_pairing() {
    let mut pairing = code_pairing();
    let params = serde_json::json!({ "proof": encode_secret(&[0u8; 32]), "name": "x" });
    assert!(
        pairing
            .answer(
                BROWSER,
                PHONE,
                "pair.prove",
                params,
                NOW,
                &mut HashSet::new()
            )
            .is_err()
    );
    assert_eq!(pairing.stage, Stage::Refused(PairingRefusal::BadProof));
    assert_eq!(pairing.confirm(true), None);
    assert!(!pairing.admits(BROWSER, NOW));
}

fn endpoint_qr(version: u32, extra: &str) -> String {
    format!(
        r#"{{"v":{version},"room":"room-0123456789abcdefghij","secret":"{}","fp":"SHA-256 aa:aa","exp":{},"kind":"computer","scope":["read"]{extra}}}"#,
        encode_secret(&[7u8; 32]),
        NOW + 60
    )
}

#[test]
fn a_third_version_invitation_carries_its_relay_and_stun_server() {
    let qr = endpoint_qr(
        3,
        r#","relay":"wss://relay.example.org/link/","stun":"203.0.113.9:3478""#,
    );
    let read = Invitation::parse(&qr, NOW).expect("a good invitation");
    assert_eq!(read.relay.as_deref(), Some("wss://relay.example.org/link/"));
    assert_eq!(read.stun.as_deref(), Some("203.0.113.9:3478"));
}

#[test]
fn an_invitation_naming_an_address_that_is_not_one_is_refused() {
    for extra in [
        r#","relay":"https://relay.example.org/link/""#,
        r#","relay":"wss://relay.example.org/link""#,
        r#","stun":"stun.example.org""#,
    ] {
        assert_eq!(
            Invitation::parse(&endpoint_qr(3, extra), NOW),
            Err(PairingRefusal::Malformed),
            "{extra}"
        );
    }
}

#[test]
fn an_invitation_of_an_earlier_version_may_name_a_relay_too() {
    let qr = endpoint_qr(2, r#","relay":"wss://relay.example.org/link/""#);
    let read = Invitation::parse(&qr, NOW).expect("a good invitation");
    assert_eq!(read.relay.as_deref(), Some("wss://relay.example.org/link/"));
}

/// The vectors' pairing key as an invitation's `dtls` field carries it.
fn dtls_field() -> String {
    format!(
        r#","v":1,"dtls":"{}""#,
        encode_secret(&crate::remote::vectors::pairing_key().to_bytes())
    )
}

/// Scenario: an invitation names a certificate for the phone to present while
/// its client pairs at the listener, and the client proves over that
/// certificate, the only one its handshake showed.
/// Expected behaviour: the proof is accepted, the phone's own proof is over its
/// own certificate, and the answer names that certificate so the client can
/// verify it and keep it.
#[test]
fn a_proof_over_the_presented_certificate_is_answered_with_the_phones_own() {
    let invitation = invitation_with(&dtls_field()).expect("a good invitation");
    let presented = crate::remote::vectors::pairing_key().fingerprint();
    let mut pairing = Pairing::new(invitation.clone());
    let mut spent = HashSet::new();
    let mine = proof(
        &invitation.secret,
        Role::Browser,
        &invitation.browser,
        &presented,
    );
    let params = serde_json::json!({ "proof": encode_secret(&mine), "name": "Laptop" });

    let reply = pairing
        .answer(BROWSER, PHONE, "pair.prove", params, NOW, &mut spent)
        .expect("the proof over the presented certificate verifies");

    let own = proof(&invitation.secret, Role::Phone, &invitation.browser, PHONE);
    assert_eq!(reply["phoneProof"], encode_secret(&own));
    assert_eq!(reply["phone"], PHONE);
}

/// Scenario: an invitation that names no certificate, and a proof made over
/// one anyway.
/// Expected behaviour: refused, since the phone presented only its own.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_proof_over_a_certificate_the_invitation_did_not_name_is_refused() {
    let invitation = invitation();
    let presented = crate::remote::vectors::pairing_key().fingerprint();
    let mine = proof(
        &invitation.secret,
        Role::Browser,
        &invitation.browser,
        &presented,
    );
    assert_eq!(
        verify(&invitation, BROWSER, PHONE, &mine, NOW, &mut HashSet::new()),
        Err(PairingRefusal::BadProof)
    );
}

/// Scenario: a `dtls` field that is not 160 bytes of base64url.
/// Expected behaviour: the invitation is refused as malformed rather than
/// opening a pairing the listener cannot present for.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_dtls_field_of_the_wrong_length_or_alphabet_is_malformed() {
    let short = encode_secret(&[1u8; 159]);
    for dtls in [short.as_str(), "not base64!"] {
        assert_eq!(
            invitation_with(&format!(r#","v":1,"dtls":"{dtls}""#)).err(),
            Some(PairingRefusal::Malformed)
        );
    }
    let read = invitation_with(&dtls_field()).unwrap();
    assert_eq!(read.presented, Some(crate::remote::vectors::pairing_key()));
}

/// Prove `pairing` as a client that states `scope`.
fn prove_asking(pairing: &mut Pairing, scope: &[&str]) -> Result<serde_json::Value, String> {
    let secret = pairing.invitation.secret;
    let params = serde_json::json!({
        "proof": encode_secret(&proof(&secret, Role::Browser, BROWSER, PHONE)),
        "name": "analysis.py",
        "scope": scope,
    });
    pairing.answer(
        BROWSER,
        PHONE,
        "pair.prove",
        params,
        NOW,
        &mut HashSet::new(),
    )
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_typed_code_client_may_ask_delete_and_no_unknown_right() {
    let mut asking = code_pairing();
    prove_asking(&mut asking, &["delete"]).expect("proved");
    assert_eq!(
        asking.ask().expect("asked").scope.words(),
        ["read", "delete"]
    );

    let mut unknown = code_pairing();
    prove_asking(&mut unknown, &["admin"]).expect_err("refused");
    assert_eq!(unknown.stage, Stage::Refused(PairingRefusal::Malformed));
    assert_eq!(unknown.confirm(true), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_scanned_invitation_is_not_widened_by_what_the_proof_states() {
    let mut pairing = Pairing::new(invitation_with(r#","v":2"#).unwrap());
    prove_asking(&mut pairing, &["edit", "import"]).expect("proved");
    assert_eq!(pairing.ask().expect("asked").scope, Scopes::READ_ONLY);
}
