//! Opening the activity push the worker sealed for this install.
//!
//! The worker seals the event under the push key the phone registered, as
//! `{ "v": 1, "sealed": <base64 of nonce, ciphertext and tag> }`, with the
//! fixed associated data below. The Android worker, the iPhone extension and
//! the JavaScript task all open it here, so the format has one reader.

use crate::persistence::seal::open_aead;
use base64::Engine;
use serde::Deserialize;
use serde_json::Value;

const ASSOCIATED_DATA: &[u8] = b"veloq push";
const FORMAT: u64 = 1;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;

/// The event a sealed push carried.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct SealedEvent {
    pub event_type: String,
    pub athlete_id: String,
    pub activity_id: Option<String>,
    pub sent_at: String,
}

/// Why a payload gave no event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenError {
    /// The payload has no sealed field: a plain push, or a different shape.
    NotSealed,
    /// A sealed field that is damaged, from another key or from a later format.
    Refused,
}

/// Opens the push `data` object under the install's 32-byte push key.
pub fn open_sealed(key: &[u8], data: &Value) -> Result<SealedEvent, OpenError> {
    let Some(sealed) = data.get("sealed").and_then(Value::as_str) else {
        return Err(OpenError::NotSealed);
    };
    if data.get("v").and_then(Value::as_u64) != Some(FORMAT) {
        return Err(OpenError::Refused);
    }
    let key: &[u8; 32] = key.try_into().map_err(|_| OpenError::Refused)?;
    let raw = base64::engine::general_purpose::STANDARD
        .decode(sealed)
        .map_err(|_| OpenError::Refused)?;
    if raw.len() < NONCE_LEN + TAG_LEN {
        return Err(OpenError::Refused);
    }
    let (nonce, body) = raw.split_at(NONCE_LEN);
    let nonce: &[u8; NONCE_LEN] = nonce.try_into().map_err(|_| OpenError::Refused)?;
    let message = open_aead(key, nonce, ASSOCIATED_DATA, body).map_err(|_| OpenError::Refused)?;
    serde_json::from_slice(&message).map_err(|_| OpenError::Refused)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Produced by the worker's scheme with a fixed nonce, so the worker and the
    /// engine are held to the same bytes.
    const VECTOR: &str = "AAECAwQFBgcICQoLW3ljKCt5EQcwVinsW6AM4+a3PB2XISDM/xWH0SCDSOAAmS+s9Ggei5TVrlhKSJlUHI9PekCMSxzvvTrfC88STCGLVPicF23stisDewD7NqnfPN8ZdS86evjqE+DYSP1ThESB1r4oFv5MoZbEl484W1J4mJQxNFw4rQXplZbRaA==";
    const KEY: [u8; 32] = [0xab; 32];

    fn data(sealed: &str) -> Value {
        json!({ "v": 1, "sealed": sealed })
    }

    #[test]
    fn opens_the_vector_the_worker_scheme_produces() {
        let event = open_sealed(&KEY, &data(VECTOR)).unwrap();
        assert_eq!(event.event_type, "ACTIVITY_UPLOADED");
        assert_eq!(event.athlete_id, "i101");
        assert_eq!(event.activity_id.as_deref(), Some("a-1"));
        assert_eq!(event.sent_at, "2026-12-22T10:00:00.000Z");
    }

    #[test]
    fn refuses_a_changed_byte_anywhere() {
        let raw = base64::engine::general_purpose::STANDARD
            .decode(VECTOR)
            .unwrap();
        for at in [0, NONCE_LEN, raw.len() / 2, raw.len() - 1] {
            let mut damaged = raw.clone();
            damaged[at] ^= 1;
            let text = base64::engine::general_purpose::STANDARD.encode(damaged);
            assert_eq!(
                open_sealed(&KEY, &data(&text)),
                Err(OpenError::Refused),
                "byte {at}"
            );
        }
    }

    #[test]
    fn refuses_another_installs_key_and_a_short_key() {
        assert_eq!(
            open_sealed(&[0xcd; 32], &data(VECTOR)),
            Err(OpenError::Refused)
        );
        assert_eq!(
            open_sealed(&KEY[..16], &data(VECTOR)),
            Err(OpenError::Refused)
        );
    }

    #[test]
    fn refuses_a_truncated_or_unreadable_field_and_a_later_format() {
        assert_eq!(open_sealed(&KEY, &data("")), Err(OpenError::Refused));
        assert_eq!(
            open_sealed(&KEY, &data("not base64!")),
            Err(OpenError::Refused)
        );
        assert_eq!(
            open_sealed(&KEY, &data(&VECTOR[..40])),
            Err(OpenError::Refused)
        );
        let later = json!({ "v": 2, "sealed": VECTOR });
        assert_eq!(open_sealed(&KEY, &later), Err(OpenError::Refused));
    }

    #[test]
    fn a_plain_payload_is_not_sealed() {
        let plain = json!({ "event_type": "ACTIVITY_UPLOADED", "athlete_id": "i101", "activity_id": "a-1" });
        assert_eq!(open_sealed(&KEY, &plain), Err(OpenError::NotSealed));
    }
}
