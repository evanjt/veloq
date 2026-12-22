//! The link's test vectors: fixed inputs and the bytes the engine derives
//! from them, for a client in another language to check its own derivations
//! against.

use veloq_link::pairing::{
    code_room, code_secret, link_host, normalised_code, pairing_credentials, pairing_host, utc_day,
};
use veloq_link::pairing_certificate::PairingKey;
use veloq_link::setup::{Sender, seal, setup_key};

use super::pairing::{
    DIRECT_PORT, LINK_TTL_SECS, Role, WAKE_SKEW_SECS, WakeKind, direct_credentials,
    direct_description, fingerprint_of, lapsed, proof, room_for, wake_id, wake_key, wake_proof,
};
use super::protocol::{GZIP_OVER, frames};
use serde_json::json;

const BROWSER_FINGERPRINT: &str = "sha-256 AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA";
const PHONE_FINGERPRINT: &str = "sha-256 BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB";
/// A result as a reply carries it: field order and escapes are the engine's.
const RESULT_TEXT: &str =
    r#"{"cards":[{"id":"i1","name":"Morning loop \u00e9"}],"matchedCount":1}"#;
const CODE: &str = "K7QX-M2PD-W4HN";
const SHORT_REPLY: &str = r#"{"id":7,"ok":true,"result":"short"}"#;
/// Not a certificate, only bytes to hash: the fingerprint is a hash of any.
const WAKE_AT: i64 = 1_700_000_000;
/// The setup messages' plain bodies, made at [`WAKE_AT`] under a fixed random
/// value each. The offer names the browser's fingerprint, the answer the phone's.
const SETUP_OFFER: &str = r#"{"type":"offer","sdp":"v=0\r\na=fingerprint:sha-256 AA:AA\r\n"}"#;
const SETUP_ANSWER: &str = r#"{"type":"answer","sdp":"v=0\r\na=fingerprint:sha-256 BB:BB\r\n"}"#;
const SETUP_OFFER_NONCE: [u8; veloq_link::setup::NONCE_LEN] = [1; veloq_link::setup::NONCE_LEN];
const SETUP_ANSWER_NONCE: [u8; veloq_link::setup::NONCE_LEN] = [2; veloq_link::setup::NONCE_LEN];
const CERTIFICATE: [u8; 16] = *b"vectors-cert-der";
/// A pairing key as an invitation's `dtls` field carries it: the scalar
/// `5a` repeated, its public point, and one signature it made over the
/// certificate body. A signature is not deterministic, so it is kept.
const PAIRING_KEY: &str = "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5af68b1de0f5ce686192f4bd0fd34163863f2e89d385f8bcfb85979533a57ac9b04f022ab6b096c8bf42804d8e67d38b3f88866980cc903f68fde9d2e143d9326717fd0d3b426480794d77ff4e6ef055e546c484dbac9477d4098c119e96cb7387f9cdc4c07cafd68a3697bebacb455ef4996ee72be9e7d01322f60a6768ca0727";

/// The vectors' pairing key.
pub fn pairing_key() -> PairingKey {
    let bytes: Vec<u8> = (0..PAIRING_KEY.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&PAIRING_KEY[at..at + 2], 16).expect("the key is hex"))
        .collect();
    PairingKey::from_bytes(&bytes).expect("the key is 160 bytes")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A reply over [`GZIP_OVER`], so its frames carry a gzip stream.
fn long_reply() -> String {
    format!(
        r#"{{"id":9,"ok":true,"result":"{}"}}"#,
        "a".repeat(GZIP_OVER + 1000)
    )
}

/// The UTC day the day-bound derivations are made for: the day of
/// [`WAKE_AT`], 2023-11-14.
const DAY: i64 = 19_675;

/// Wall-clock seconds and the UTC day each falls in: the first and last second
/// of the first day, the first of the second, and a second inside [`DAY`].
const DAY_CASES: [i64; 4] = [0, 86_399, 86_400, WAKE_AT];

/// Link lifetime cases: when a link was last renewed, when it is read, and
/// whether it has lapsed by then. The ends are the last second a link holds and
/// the first it does not.
const LAPSE_CASES: [(i64, i64); 5] = [
    (1_000_000, 1_000_000),
    (1_000_000, 1_000_000 + 29 * 86_400),
    (1_000_000, 1_000_000 + LINK_TTL_SECS),
    (1_000_000, 1_000_000 + LINK_TTL_SECS + 1),
    (1_000_000, 1_000_000 + 60 * 86_400),
];

/// The text of `examples/link/vectors.json`.
pub fn vectors_json() -> String {
    let secret = [7u8; 32];
    let code = normalised_code(CODE).expect("the vector code is well formed");
    let long = long_reply();
    let direct = direct_credentials(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT, DAY);
    let pairing = pairing_credentials(&secret, BROWSER_FINGERPRINT);
    let presented = pairing_key().certificate();
    let address = std::net::SocketAddr::from(([192, 0, 2, 10], DIRECT_PORT));
    let browser_key = setup_key(
        &secret,
        BROWSER_FINGERPRINT,
        PHONE_FINGERPRINT,
        Sender::Browser,
    );
    let phone_key = setup_key(
        &secret,
        BROWSER_FINGERPRINT,
        PHONE_FINGERPRINT,
        Sender::Phone,
    );
    let frames_hex =
        |reply: &str| -> Vec<String> { frames(reply).iter().map(|frame| hex(frame)).collect() };
    let mut text = serde_json::to_string_pretty(&json!({
        "note": "Outputs are hex except room, fingerprint and the sealed messages, which are the \
                 relay's text. Sealing under a fixed random value is deterministic, so a client \
                 compares its sealed text to setup.sealedOffer and setup.sealedAnswer byte for \
                 byte, and opens both. A gzip stream differs between \
                 libraries, so a client compares longFrames by joining the frame bodies, \
                 gunzipping them and comparing the text to inputs.longReply.",
        "inputs": {
            "browserFingerprint": BROWSER_FINGERPRINT,
            "phoneFingerprint": PHONE_FINGERPRINT,
            "secretHex": hex(&secret),
            "certificateHex": hex(&CERTIFICATE),
            "code": CODE,
            "resultText": RESULT_TEXT,
            "shortReply": SHORT_REPLY,
            "longReply": long,
            "pairingKeyHex": PAIRING_KEY,
            "day": DAY,
            "setupOffer": SETUP_OFFER,
            "setupAnswer": SETUP_ANSWER,
            "setupOfferNonceHex": hex(&SETUP_OFFER_NONCE),
            "setupAnswerNonceHex": hex(&SETUP_ANSWER_NONCE),
        },
        "outputs": {
            "codeRoom": code_room(&code),
            "codeSecret": hex(&code_secret(&code)),
            "room": room_for(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT),
            "browserProof": hex(&proof(&secret, Role::Browser, BROWSER_FINGERPRINT, PHONE_FINGERPRINT)),
            "phoneProof": hex(&proof(&secret, Role::Phone, BROWSER_FINGERPRINT, PHONE_FINGERPRINT)),
            "wake": {
                "id": wake_id(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT),
                "keyHex": hex(&wake_key(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT)),
                "at": WAKE_AT,
                "quietProofHex": hex(&wake_proof(&wake_key(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT), &wake_id(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT), WAKE_AT, WakeKind::Quiet)),
                "visibleProofHex": hex(&wake_proof(&wake_key(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT), &wake_id(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT), WAKE_AT, WakeKind::Visible)),
                "skewSecs": WAKE_SKEW_SECS,
            },
            "direct": {
                "ufrag": direct.ufrag,
                "pwd": direct.pwd,
                "description": direct_description(&direct, PHONE_FINGERPRINT, address),
            },
            "pairing": {
                "ufrag": pairing.ufrag,
                "pwd": pairing.pwd,
                "certificateHex": hex(&presented.certificate),
                "fingerprint": fingerprint_of(&presented.certificate),
            },
            "names": {
                "link": link_host(&secret, BROWSER_FINGERPRINT, PHONE_FINGERPRINT, DAY),
                "pairing": pairing_host(&secret, BROWSER_FINGERPRINT),
            },
            "setup": {
                "at": WAKE_AT,
                "windowSecs": veloq_link::setup::WINDOW_SECS,
                "browserKeyHex": hex(&browser_key),
                "phoneKeyHex": hex(&phone_key),
                "sealedOffer": seal(&browser_key, "offer", SETUP_OFFER, WAKE_AT, SETUP_OFFER_NONCE),
                "sealedAnswer": seal(&phone_key, "answer", SETUP_ANSWER, WAKE_AT, SETUP_ANSWER_NONCE),
            },
            "utcDays": DAY_CASES
                .iter()
                .map(|&at| json!({ "at": at, "day": utc_day(at) }))
                .collect::<Vec<_>>(),
            "fingerprint": fingerprint_of(&CERTIFICATE),
            "resultDigest": veloq_link::digest::result_digest(RESULT_TEXT),
            "shortFrames": frames_hex(SHORT_REPLY),
            "longFrames": frames_hex(&long),
            "linkTtlSecs": LINK_TTL_SECS,
            "linkLapses": LAPSE_CASES
                .iter()
                .map(|&(renewed_at, now)| json!({
                    "renewedAt": renewed_at,
                    "now": now,
                    "lapsed": lapsed(renewed_at, now),
                }))
                .collect::<Vec<_>>(),
        },
    }))
    .expect("a table of strings serialises");
    text.push('\n');
    text
}
