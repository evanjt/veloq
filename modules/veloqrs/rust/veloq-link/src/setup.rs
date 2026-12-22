//! Sealed setup messages for a pair that is already linked.
//!
//! A reconnecting browser and phone share the pairing secret and both
//! fingerprints, which the relay never sees. Each direction takes its own key
//! from them, and the offer and the answer travel as
//! `{"type":"offer","sealed":"..."}` so the relay carries neither the
//! addresses nor the fingerprints they name. Inside the seal are the time and
//! a random value, so a stale message or a repeat is refused before the phone
//! resolves a name, opens a socket or starts a thread.

use std::collections::VecDeque;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

use crate::pairing::direct_mac;

pub const NONCE_LEN: usize = 12;

/// How far a message's time may sit from the opener's clock: a day, so a
/// computer or phone with a wrong clock by hours is still answered.
pub const WINDOW_SECS: i64 = 86_400;

/// The most random values one pair's cache keeps.
const SEEN_LIMIT: usize = 512;

/// Which end made a message, which picks the key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sender {
    Browser,
    Phone,
}

/// Why a sealed message was not opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Not a sealed message of the kind asked for.
    Malformed,
    /// It did not authenticate: a changed byte, the wrong key or the wrong kind.
    Forged,
    /// Its time is further from the opener's clock than the window.
    Stale,
    /// Its random value was already used.
    Repeat,
}

/// The key one direction of a pair seals under: an HMAC under the pairing
/// secret behind a label of its own, over both fingerprints.
pub fn setup_key(secret: &[u8], browser: &str, phone: &str, sender: Sender) -> [u8; 32] {
    let label: &[u8] = match sender {
        Sender::Browser => b"veloq link setup browser",
        Sender::Phone => b"veloq link setup phone",
    };
    direct_mac(secret, label, browser, phone)
}

/// The random values already opened for one pair, kept for the window.
#[derive(Debug, Default)]
pub struct Seen {
    used: VecDeque<([u8; NONCE_LEN], i64)>,
}

impl Seen {
    fn admit(&mut self, nonce: [u8; NONCE_LEN], at: i64, now: i64) -> bool {
        self.used
            .retain(|(_, seen)| (now - seen).abs() <= WINDOW_SECS);
        if self.used.iter().any(|(used, _)| *used == nonce) {
            return false;
        }
        if self.used.len() >= SEEN_LIMIT {
            self.used.pop_front();
        }
        self.used.push_back((nonce, at));
        true
    }
}

fn seal_bytes(key: &[u8; 32], nonce: &[u8; NONCE_LEN], aad: &[u8], message: &[u8]) -> Vec<u8> {
    #[cfg(target_vendor = "apple")]
    {
        crate::aes_gcm::encrypt(key, nonce, aad, message).unwrap_or_default()
    }
    #[cfg(not(target_vendor = "apple"))]
    {
        use aes_gcm::aead::{Aead, Payload};
        use aes_gcm::{Aes256Gcm, Key, KeyInit};
        Aes256Gcm::new(&Key::<Aes256Gcm>::from(*key))
            .encrypt(&(*nonce).into(), Payload { msg: message, aad })
            .unwrap_or_default()
    }
}

fn open_bytes(
    key: &[u8; 32],
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    sealed: &[u8],
) -> Option<Vec<u8>> {
    #[cfg(target_vendor = "apple")]
    {
        crate::aes_gcm::decrypt(key, nonce, aad, sealed).ok()
    }
    #[cfg(not(target_vendor = "apple"))]
    {
        use aes_gcm::aead::{Aead, Payload};
        use aes_gcm::{Aes256Gcm, Key, KeyInit};
        Aes256Gcm::new(&Key::<Aes256Gcm>::from(*key))
            .decrypt(&(*nonce).into(), Payload { msg: sealed, aad })
            .ok()
    }
}

/// The relay's text for a setup message of `kind` (`offer` or `answer`).
/// `body` is the plain message, `at` Unix seconds and `nonce` 12 random bytes
/// never used under this key before. The seal covers `at` and `body`, and
/// `kind` is authenticated beside them.
pub fn seal(key: &[u8; 32], kind: &str, body: &str, at: i64, nonce: [u8; NONCE_LEN]) -> String {
    let inner = serde_json::json!({ "at": at, "body": body }).to_string();
    let mut bytes = nonce.to_vec();
    bytes.extend(seal_bytes(key, &nonce, kind.as_bytes(), inner.as_bytes()));
    serde_json::json!({ "type": kind, "sealed": URL_SAFE_NO_PAD.encode(bytes) }).to_string()
}

/// Whether `text` is a sealed setup message of any kind.
pub fn is_sealed(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .is_some_and(|value| value.get("sealed").is_some())
}

/// Open a message made by [`seal`] and return its plain body. Refuses a stale
/// message and a repeat, and records the random value only once the message
/// has authenticated and is in the window.
pub fn open(
    key: &[u8; 32],
    kind: &str,
    text: &str,
    now: i64,
    seen: &mut Seen,
) -> Result<String, Refusal> {
    let value: serde_json::Value = serde_json::from_str(text).map_err(|_| Refusal::Malformed)?;
    if value.get("type").and_then(|v| v.as_str()) != Some(kind) {
        return Err(Refusal::Malformed);
    }
    let sealed = value
        .get("sealed")
        .and_then(|v| v.as_str())
        .ok_or(Refusal::Malformed)?;
    let bytes = URL_SAFE_NO_PAD
        .decode(sealed)
        .map_err(|_| Refusal::Malformed)?;
    if bytes.len() <= NONCE_LEN {
        return Err(Refusal::Malformed);
    }
    let (nonce, body) = bytes.split_at(NONCE_LEN);
    let nonce: [u8; NONCE_LEN] = nonce.try_into().map_err(|_| Refusal::Malformed)?;
    let inner = open_bytes(key, &nonce, kind.as_bytes(), body).ok_or(Refusal::Forged)?;
    let inner: serde_json::Value = serde_json::from_slice(&inner).map_err(|_| Refusal::Forged)?;
    let at = inner
        .get("at")
        .and_then(|v| v.as_i64())
        .ok_or(Refusal::Forged)?;
    let body = inner
        .get("body")
        .and_then(|v| v.as_str())
        .ok_or(Refusal::Forged)?;
    if (now - at).abs() > WINDOW_SECS {
        return Err(Refusal::Stale);
    }
    if !seen.admit(nonce, at, now) {
        return Err(Refusal::Repeat);
    }
    Ok(body.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const BROWSER: &str = "sha-256 AA:AA";
    const PHONE: &str = "sha-256 BB:BB";
    const ANSWER: &str = r#"{"sdp":"a=candidate:1 1 udp 1 203.0.113.9 5000 typ host\r\na=fingerprint:sha-256 BB:BB"}"#;

    fn keys() -> ([u8; 32], [u8; 32]) {
        let secret = [7u8; 32];
        (
            setup_key(&secret, BROWSER, PHONE, Sender::Browser),
            setup_key(&secret, BROWSER, PHONE, Sender::Phone),
        )
    }

    #[test]
    fn a_sealed_answer_hides_the_address_and_opens_once_at_the_other_end() {
        let (_, phone_key) = keys();
        let carried = seal(&phone_key, "answer", ANSWER, 1_000, [1; NONCE_LEN]);
        assert!(!carried.contains("203.0.113.9"));
        assert!(!carried.contains("BB:BB"));
        assert!(!carried.contains("candidate"));
        let mut seen = Seen::default();
        assert_eq!(
            open(&phone_key, "answer", &carried, 1_010, &mut seen).as_deref(),
            Ok(ANSWER)
        );
        assert_eq!(
            open(&phone_key, "answer", &carried, 1_010, &mut seen),
            Err(Refusal::Repeat)
        );
    }

    #[test]
    fn a_changed_byte_the_wrong_direction_or_the_wrong_kind_is_refused() {
        let (browser_key, phone_key) = keys();
        let carried = seal(&phone_key, "answer", ANSWER, 1_000, [2; NONCE_LEN]);
        let mut value: serde_json::Value = serde_json::from_str(&carried).unwrap();
        let mut sealed = value["sealed"].as_str().unwrap().to_string();
        let last = sealed.pop().unwrap();
        sealed.push(if last == 'A' { 'B' } else { 'A' });
        value["sealed"] = sealed.into();
        let mut seen = Seen::default();
        assert_eq!(
            open(&phone_key, "answer", &value.to_string(), 1_000, &mut seen),
            Err(Refusal::Forged)
        );
        assert_eq!(
            open(&browser_key, "answer", &carried, 1_000, &mut seen),
            Err(Refusal::Forged)
        );
        let relabelled = carried.replace("\"answer\"", "\"offer\"");
        assert_eq!(
            open(&phone_key, "offer", &relabelled, 1_000, &mut seen),
            Err(Refusal::Forged)
        );
        assert_eq!(
            open(&phone_key, "answer", &carried, 1_000, &mut seen).as_deref(),
            Ok(ANSWER)
        );
    }

    #[test]
    fn a_stale_time_is_refused_and_does_not_use_up_the_random_value() {
        let (_, phone_key) = keys();
        let carried = seal(&phone_key, "answer", ANSWER, 1_000, [3; NONCE_LEN]);
        let mut seen = Seen::default();
        assert_eq!(
            open(
                &phone_key,
                "answer",
                &carried,
                1_000 + WINDOW_SECS + 1,
                &mut seen
            ),
            Err(Refusal::Stale)
        );
        assert!(
            open(
                &phone_key,
                "answer",
                &carried,
                1_000 + WINDOW_SECS,
                &mut seen
            )
            .is_ok()
        );
    }

    #[test]
    fn a_plain_offer_is_not_a_sealed_one() {
        assert!(!is_sealed(r#"{"type":"offer","sdp":"v=0"}"#));
        let (browser_key, _) = keys();
        assert!(is_sealed(&seal(
            &browser_key,
            "offer",
            "{}",
            1,
            [4; NONCE_LEN]
        )));
    }
}
