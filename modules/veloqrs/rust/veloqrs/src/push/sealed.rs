//! Opening the activity push the worker sealed for this install.
//!
//! The worker seals the event under the push key the phone registered, as
//! `{ "v": 1, "sealed": <base64 of nonce, ciphertext and tag> }`, with the
//! fixed associated data below. The Android worker, the iPhone extension and
//! the JavaScript task all open it here, so the format has one reader.
//!
//! Once this install has opened a sealed push, a plain activity push is
//! refused: anyone holding the push token and the athlete id can send one. A
//! new registration takes plain pushes again until the next sealed one opens,
//! because the worker's rows are eventually consistent and may be rolled back,
//! and refusing for good would leave the phone silent.

use crate::persistence::seal::open_aead;
use crate::persistence::settings::settings_keys::PUSH_SEALED_OPENED;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const ASSOCIATED_DATA: &[u8] = b"veloq push";
const FORMAT: u64 = 1;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;
const KEY_LEN: usize = 32;

/// The events a plain push is refused for once a sealed one has opened: the
/// ones the native handlers fetch and announce.
const ACTIVITY_EVENTS: [&str; 2] = ["ACTIVITY_UPLOADED", "ACTIVITY_ANALYZED"];

/// The event a sealed push carried.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct SealedEvent {
    pub event_type: String,
    pub athlete_id: String,
    pub activity_id: Option<String>,
    pub sent_at: String,
}

impl SealedEvent {
    /// The event as the plain push's fields, which every reader already takes.
    pub fn fields_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
}

/// What one push is to this install.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PushReading {
    /// A sealed push that opened under the install's key.
    Opened(SealedEvent),
    /// A plain push the install still takes.
    Plain,
    /// A sealed push that does not open, or a plain activity push once a
    /// sealed one has opened. Nothing is fetched or routed for it.
    Refused,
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

/// The push key as the phone stores it, 64 hex characters, as bytes.
fn key_from_hex(hex: &str) -> Option<[u8; KEY_LEN]> {
    let hex = hex.trim().as_bytes();
    if hex.len() != KEY_LEN * 2 {
        return None;
    }
    let mut key = [0_u8; KEY_LEN];
    let (pairs, _) = hex.as_chunks::<2>();
    for (byte, pair) in key.iter_mut().zip(pairs) {
        let text = std::str::from_utf8(pair).ok()?;
        *byte = u8::from_str_radix(text, 16).ok()?;
    }
    Some(key)
}

fn is_activity_event(data: &Value) -> bool {
    data.get("event_type")
        .and_then(Value::as_str)
        .is_some_and(|event| ACTIVITY_EVENTS.contains(&event))
}

/// Reads the push `data` object under the install's push key, in hex, given
/// whether this install has opened a sealed push before.
pub fn read_push(key_hex: Option<&str>, data: &Value, sealed_opened: bool) -> PushReading {
    let key = key_hex.and_then(key_from_hex);
    let opened = match key {
        Some(key) => open_sealed(&key, data),
        None if data.get("sealed").is_some() => Err(OpenError::Refused),
        None => Err(OpenError::NotSealed),
    };
    match opened {
        Ok(event) => PushReading::Opened(event),
        Err(OpenError::Refused) => PushReading::Refused,
        Err(OpenError::NotSealed) if sealed_opened && is_activity_event(data) => {
            PushReading::Refused
        }
        Err(OpenError::NotSealed) => PushReading::Plain,
    }
}

/// Whether this install has opened a sealed push since its last registration.
/// False when the engine is not open, so a plain push is then taken.
fn sealed_opened() -> bool {
    crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(conn, PUSH_SEALED_OPENED)
    })
    .and_then(Result::ok)
    .flatten()
    .is_some()
}

/// Whether a push of this kind is acted on: a sealed one always, and is
/// remembered; a plain one only while no sealed one has opened since the last
/// registration. For a handler that opened the push before the engine was open.
pub fn admit(sealed: bool) -> bool {
    if !sealed {
        return !sealed_opened();
    }
    if !sealed_opened() {
        let kept = crate::persistence::with_persistent_engine(|engine| {
            engine.set_setting(PUSH_SEALED_OPENED, "1")
        });
        if !matches!(kept, Some(Ok(()))) {
            log::warn!("[push] the sealed push could not be remembered");
        }
    }
    true
}

/// [`read_push`] against what this install has opened, remembering a sealed
/// push that opens.
pub fn admit_push(key_hex: Option<&str>, data: &Value) -> PushReading {
    let reading = read_push(key_hex, data, sealed_opened());
    if matches!(reading, PushReading::Opened(_)) {
        admit(true);
    }
    reading
}

/// A new push registration: plain pushes are taken again until the next
/// sealed one opens.
pub fn registered() {
    let cleared = crate::persistence::with_persistent_engine(|engine| {
        engine.delete_setting(PUSH_SEALED_OPENED)
    });
    if matches!(cleared, Some(Err(_))) {
        log::warn!("[push] the sealed push mark could not be cleared");
    }
}

/// [`admit_push`] for a caller holding JSON: the opened event in the plain
/// shape, the plain payload as given, or `None` for a refused push.
pub fn admit_push_json(key_hex: Option<&str>, data_json: &str) -> Option<String> {
    let data: Value = serde_json::from_str(data_json).ok()?;
    match admit_push(key_hex, &data) {
        PushReading::Opened(event) => Some(event.fields_json()),
        PushReading::Plain => Some(data_json.to_string()),
        PushReading::Refused => None,
    }
}

/// Reads a push the app's task was handed, or a tapped entry's payload, under
/// the install's push key in hex: the opened event in the plain push's shape,
/// the plain payload as given, or `None` when it is refused. A sealed push that
/// opens refuses plain activity pushes from then on, until [`push_registered`].
#[uniffi::export]
pub fn open_push(key_hex: Option<String>, data_json: String) -> Option<String> {
    admit_push_json(key_hex.as_deref(), &data_json)
}

/// The app registered for pushes again, with its credential: plain activity
/// pushes are taken until the next sealed one opens.
#[uniffi::export]
pub fn push_registered() {
    registered();
}

/// Opens a sealed push for a handler with no engine open yet: the event in
/// the plain shape, or `None` when the payload is not sealed or does not open.
/// The handler then calls [`admit`] with `true` once the engine is open.
pub fn open_sealed_json(key_hex: &str, data_json: &str) -> Option<String> {
    let data: Value = serde_json::from_str(data_json).ok()?;
    let key = key_from_hex(key_hex)?;
    open_sealed(&key, &data)
        .ok()
        .map(|event| event.fields_json())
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

    const KEY_HEX: &str = "abababababababababababababababababababababababababababababababab";

    fn plain(event_type: &str) -> Value {
        json!({ "event_type": event_type, "athlete_id": "i101", "activity_id": "a-1" })
    }

    #[test]
    fn reads_a_sealed_push_under_the_key_as_the_phone_stores_it() {
        let PushReading::Opened(event) = read_push(Some(KEY_HEX), &data(VECTOR), false) else {
            panic!("the vector opens under the stored key");
        };
        assert_eq!(event.activity_id.as_deref(), Some("a-1"));
        let upper = KEY_HEX.to_ascii_uppercase();
        assert!(matches!(
            read_push(Some(&upper), &data(VECTOR), true),
            PushReading::Opened(_)
        ));
    }

    #[test]
    fn a_sealed_push_with_no_key_or_an_unreadable_key_is_refused() {
        assert_eq!(read_push(None, &data(VECTOR), false), PushReading::Refused);
        assert_eq!(
            read_push(Some(&KEY_HEX[..62]), &data(VECTOR), false),
            PushReading::Refused
        );
        let not_hex = format!("zz{}", &KEY_HEX[2..]);
        assert_eq!(
            read_push(Some(&not_hex), &data(VECTOR), false),
            PushReading::Refused
        );
    }

    #[test]
    fn a_plain_activity_push_is_refused_only_once_a_sealed_one_opened() {
        for event in ["ACTIVITY_UPLOADED", "ACTIVITY_ANALYZED"] {
            assert_eq!(
                read_push(Some(KEY_HEX), &plain(event), false),
                PushReading::Plain
            );
            assert_eq!(
                read_push(Some(KEY_HEX), &plain(event), true),
                PushReading::Refused
            );
            assert_eq!(read_push(None, &plain(event), true), PushReading::Refused);
        }
        // Only activity events are sealed for a keyed install's activity path;
        // a link wake and an event with no activity behind it are kept.
        let wake = json!({ "event_type": "LINK_WAKE", "wake": "w-1" });
        assert_eq!(read_push(Some(KEY_HEX), &wake, true), PushReading::Plain);
        assert_eq!(
            read_push(Some(KEY_HEX), &plain("WELLNESS_UPDATED"), true),
            PushReading::Plain
        );
    }

    #[test]
    fn the_opened_event_reads_back_in_the_plain_shape() {
        let PushReading::Opened(event) = read_push(Some(KEY_HEX), &data(VECTOR), false) else {
            panic!("the vector opens");
        };
        let fields: Value = serde_json::from_str(&event.fields_json()).unwrap();
        assert_eq!(fields["event_type"], "ACTIVITY_UPLOADED");
        assert_eq!(fields["athlete_id"], "i101");
        assert_eq!(fields["activity_id"], "a-1");
    }

    #[test]
    fn a_sealed_push_opened_refuses_plain_ones_until_the_next_registration() {
        let _serial = crate::test_globals::serial_global_state();
        let _engine = crate::test_globals::init_global_engine("sealed.db");

        assert!(admit(false), "a plain push is taken before any sealed one");
        assert!(matches!(
            admit_push(Some(KEY_HEX), &plain("ACTIVITY_UPLOADED")),
            PushReading::Plain
        ));
        assert!(matches!(
            admit_push(Some(KEY_HEX), &data(VECTOR)),
            PushReading::Opened(_)
        ));
        assert!(!admit(false), "a plain push after a sealed one is refused");
        assert_eq!(
            admit_push(Some(KEY_HEX), &plain("ACTIVITY_ANALYZED")),
            PushReading::Refused
        );
        assert!(admit(true), "a sealed push is always taken");

        registered();
        assert!(admit(false), "a new registration takes plain pushes again");
        assert!(admit(true));
        assert!(!admit(false), "the next sealed push refuses them again");
    }

    #[test]
    fn a_closed_engine_takes_plain_pushes() {
        let _serial = crate::test_globals::serial_global_state();
        assert!(admit(true));
        assert!(admit(false));
    }

    #[test]
    fn a_plain_payload_is_not_sealed() {
        let plain = json!({ "event_type": "ACTIVITY_UPLOADED", "athlete_id": "i101", "activity_id": "a-1" });
        assert_eq!(open_sealed(&KEY, &plain), Err(OpenError::NotSealed));
    }
}
