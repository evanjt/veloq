//! The invitation a client shows for the phone to scan.

use serde_json::json;

use crate::endpoints::Endpoints;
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
    invitation_at(room, secret, fingerprint, now, scope, &Endpoints::default())
}

/// [`invitation`] for a relay and STUN server of the client's choosing. Naming
/// either makes it the third version, which a phone that predates the choice
/// refuses rather than meeting the client at a relay it never joins. With
/// neither named it is the second version, which every phone since scopes reads.
pub fn invitation_at(
    room: &str,
    secret: &[u8; SECRET_BYTES],
    fingerprint: &str,
    now: i64,
    scope: &[&str],
    endpoints: &Endpoints,
) -> String {
    let mut text = json!({
        "v": if endpoints.is_default() { 2 } else { 3 },
        "room": room,
        "secret": encode_secret(secret),
        "fp": fingerprint,
        "exp": now + PAIRING_TTL_SECS,
        "kind": "computer",
        "scope": scope,
    });
    if let Some(relay) = &endpoints.relay {
        text["relay"] = relay.as_str().into();
    }
    if let Some(stun) = &endpoints.stun {
        text["stun"] = stun.as_str().into();
    }
    text.to_string()
}
