//! What the phone and a client both derive when they pair and reconnect.
//!
//! The client shows an invitation holding a room id, a one-time secret, its own
//! certificate fingerprint and an expiry. Each side proves it holds the secret
//! with an HMAC over both certificate fingerprints, so a relay that swapped
//! either certificate cannot make a proof that verifies. The bytes hashed never
//! change: the page, the phone and every example client repeat them.

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use subtle::ConstantTimeEq;

use crate::digest::{hmac_sha256, sha256};

/// The longest an invitation lasts, whatever the QR code says.
pub const PAIRING_TTL_SECS: i64 = 120;

/// The length of a pairing secret.
pub const SECRET_BYTES: usize = 32;

/// Which side a proof is made by, so one side's proof never verifies as the
/// other's.
#[derive(Debug, Clone, Copy)]
pub enum Role {
    /// The client that showed the invitation.
    Browser,
    Phone,
}

/// A field's length as the four big-endian bytes that prefix it.
pub fn length_prefix(field: &[u8]) -> [u8; 4] {
    (field.len() as u32).to_be_bytes()
}

/// The proof one side sends: an HMAC under the secret over its role and both
/// certificate fingerprints, each field behind its length.
pub fn proof(secret: &[u8; SECRET_BYTES], role: Role, browser: &str, phone: &str) -> [u8; 32] {
    let role: &[u8] = match role {
        Role::Browser => b"browser",
        Role::Phone => b"phone",
    };
    hmac_sha256(
        secret,
        &[
            &length_prefix(role),
            role,
            &length_prefix(browser.as_bytes()),
            browser.as_bytes(),
            &length_prefix(phone.as_bytes()),
            phone.as_bytes(),
        ],
    )
}

/// Whether `given` is the proof `expected`, compared in constant time.
pub fn proofs_match(expected: &[u8], given: &[u8]) -> bool {
    bool::from(expected.ct_eq(given))
}

/// The room a linked client and the phone meet in to reconnect: an HMAC of
/// both fingerprints under the secret they shared at pairing, each field
/// behind its length. Fingerprints travel in every offer and answer, so the
/// secret is what keeps a room id from being computed by a third party.
pub fn room_for(secret: &[u8], browser: &str, phone: &str) -> String {
    let digest = hmac_sha256(
        secret,
        &[
            b"veloq link room",
            &length_prefix(browser.as_bytes()),
            browser.as_bytes(),
            &length_prefix(phone.as_bytes()),
            phone.as_bytes(),
        ],
    );
    URL_SAFE_NO_PAD.encode(digest)
}

/// A certificate's fingerprint in the spelling pins use, from its DER bytes.
pub fn fingerprint_of(certificate: &[u8]) -> String {
    let hex: Vec<String> = sha256(&[certificate])
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect();
    format!("sha-256 {}", hex.join(":"))
}

/// The secret as a QR code carries it.
pub fn encode_secret(secret: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(secret)
}

/// A proof as it travels in `pair.prove` and its answer.
pub fn encode_proof(proof: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(proof)
}

/// The bytes of a proof or secret written by [`encode_proof`] or
/// [`encode_secret`].
pub fn decode_unpadded(text: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(text.as_bytes()).ok()
}

/// A fingerprint in the one spelling pins are kept under: the hash name in
/// lower case, the hex in upper.
pub fn spelled(fingerprint: &str) -> Option<String> {
    let (hash, hex) = fingerprint.trim().split_once(' ')?;
    Some(format!(
        "{} {}",
        hash.to_ascii_lowercase(),
        hex.trim().to_ascii_uppercase()
    ))
}

/// The `sha-256 AB:CD:…` fingerprint an SDP announces, in the pins' spelling.
pub fn offered_fingerprint(sdp: &str) -> Option<String> {
    sdp.lines().find_map(|line| {
        let value = line.trim().strip_prefix("a=fingerprint:")?;
        spelled(value)
    })
}
