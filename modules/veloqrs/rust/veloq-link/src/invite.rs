//! The invitation a client shows for the phone to scan.

use serde_json::json;

use crate::pairing::{PAIRING_TTL_SECS, SECRET_BYTES, encode_secret};

/// The text the QR code carries, for a computer asking `scope` (always
/// including `read`). It is the second invitation version, which a phone that
/// predates scopes refuses rather than granting a right unasked.
pub fn invitation(
    room: &str,
    secret: &[u8; SECRET_BYTES],
    fingerprint: &str,
    now: i64,
    scope: &[&str],
) -> String {
    json!({
        "v": 2,
        "room": room,
        "secret": encode_secret(secret),
        "fp": fingerprint,
        "exp": now + PAIRING_TTL_SECS,
        "kind": "computer",
        "scope": scope,
    })
    .to_string()
}
