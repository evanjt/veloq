//! What the phone and a client both derive when they pair and reconnect.
//!
//! The client shows an invitation holding a room id, a one-time secret, its own
//! certificate fingerprint and an expiry. Each side proves it holds the secret
//! with an HMAC over both certificate fingerprints, so a relay that swapped
//! either certificate cannot make a proof that verifies. The bytes hashed never
//! change: the page, the phone and every example client repeat them.

use std::net::SocketAddr;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use subtle::ConstantTimeEq;

use crate::digest::{hmac_sha256, sha256};

/// The longest an invitation lasts, whatever the QR code says.
pub const PAIRING_TTL_SECS: i64 = 120;

/// How long a link lasts after its last connection: 30 days. Every connection
/// renews it, and a link not renewed within this time lapses and is removed.
pub const LINK_TTL_SECS: i64 = 30 * 86_400;

/// The oldest renewal a link may hold at `now` and still be linked: a link
/// renewed before this lapsed, one renewed at it or after has not. The one
/// place the lifetime is applied, so a stored comparison and [`lapsed`] agree.
pub fn lapse_cutoff(now: i64) -> i64 {
    now.saturating_sub(LINK_TTL_SECS)
}

/// Whether a link last renewed at `renewed_at` (Unix seconds) has lapsed at
/// `now`: more than [`LINK_TTL_SECS`] have passed.
pub fn lapsed(renewed_at: i64, now: i64) -> bool {
    renewed_at < lapse_cutoff(now)
}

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

/// The characters a pairing code is written in: no `0`, `1`, `I` or `O`, which
/// read as one another.
pub const CODE_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// How many characters a pairing code has.
pub const CODE_CHARS: usize = 12;

/// A pairing code as the bytes the derivations hash: upper case, with spaces
/// and dashes dropped. None when it is not exactly [`CODE_CHARS`] characters
/// of [`CODE_ALPHABET`].
pub fn normalised_code(typed: &str) -> Option<String> {
    let code: String = typed
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    (code.len() == CODE_CHARS && code.bytes().all(|b| CODE_ALPHABET.contains(&b))).then_some(code)
}

/// The room a code names: an HMAC of the code under a fixed label, so the
/// script and the phone meet without either holding a QR payload.
pub fn code_room(code: &str) -> String {
    URL_SAFE_NO_PAD.encode(hmac_sha256(b"veloq link code", &[b"room", code.as_bytes()]))
}

/// The secret a code stands for, which both sides prove they hold.
pub fn code_secret(code: &str) -> [u8; SECRET_BYTES] {
    hmac_sha256(b"veloq link code", &[b"secret", code.as_bytes()])
}

/// The port the phone asks for first when it answers a direct link: below the
/// range either phone platform hands to outgoing sockets, and not one a
/// registered service uses.
pub const DIRECT_PORT: u16 = 29170;

/// The ICE username fragment and password of a direct link, both lower-case
/// hex, which is within what an ICE credential allows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirectCredentials {
    pub ufrag: String,
    pub pwd: String,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn direct_mac(secret: &[u8], label: &[u8], browser: &str, phone: &str) -> [u8; 32] {
    hmac_sha256(
        secret,
        &[
            label,
            &length_prefix(browser.as_bytes()),
            browser.as_bytes(),
            &length_prefix(phone.as_bytes()),
            phone.as_bytes(),
        ],
    )
}

/// The credentials a direct link checks connectivity under: an HMAC of both
/// fingerprints under the pairing secret for each, behind a label of its own,
/// so neither the room nor the secret can be computed from the fragment that
/// travels in clear.
pub fn direct_credentials(secret: &[u8], browser: &str, phone: &str) -> DirectCredentials {
    let ufrag = direct_mac(secret, b"veloq link direct ufrag", browser, phone);
    let pwd = direct_mac(secret, b"veloq link direct pwd", browser, phone);
    DirectCredentials {
        ufrag: hex(&ufrag[..8]),
        pwd: hex(&pwd),
    }
}

/// The credentials a first pairing checks connectivity under at the phone's
/// direct listener. The client does not know the phone's certificate until the
/// handshake shows it, so they are an HMAC of the client's fingerprint alone
/// under the invitation's secret, each behind a label of its own: the fragment
/// travels in clear and names the invitation, the password stays with the two
/// that hold the secret. The proof that follows binds the certificate the
/// handshake showed.
pub fn pairing_credentials(secret: &[u8], browser: &str) -> DirectCredentials {
    let mac = |label: &[u8]| {
        hmac_sha256(
            secret,
            &[
                label,
                &length_prefix(browser.as_bytes()),
                browser.as_bytes(),
            ],
        )
    };
    DirectCredentials {
        ufrag: hex(&mac(b"veloq link pairing ufrag")[..8]),
        pwd: hex(&mac(b"veloq link pairing pwd")),
    }
}

/// How far a wake proof's `at` may sit from the verifier's clock, in seconds.
pub const WAKE_SKEW_SECS: i64 = 120;

/// What a wake asks of the phone. The kind is covered by the proof, so whoever
/// relays a wake request cannot change it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WakeKind {
    /// Join the room without showing anything.
    Quiet,
    /// Show a notification.
    Visible,
}

impl WakeKind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Quiet => "quiet",
            Self::Visible => "visible",
        }
    }
}

/// The name of a link to the helper server, which rides in the push: an HMAC
/// of both fingerprints under the pairing secret behind a label of its own,
/// URL-safe base64. Neither the room nor the secret can be computed from it.
pub fn wake_id(secret: &[u8], browser: &str, phone: &str) -> String {
    URL_SAFE_NO_PAD.encode(direct_mac(secret, b"veloq link wake id", browser, phone))
}

/// The key the phone gives the helper server when it registers a wake, and the
/// browser never sends.
pub fn wake_key(secret: &[u8], browser: &str, phone: &str) -> [u8; 32] {
    direct_mac(secret, b"veloq link wake key", browser, phone)
}

/// The proof a browser makes that it is linked: an HMAC under the wake key over
/// the label `veloq link wake`, the id, `at` (Unix seconds, decimal) and the
/// kind, each behind its length.
pub fn wake_proof(key: &[u8; 32], id: &str, at: i64, kind: WakeKind) -> [u8; 32] {
    let at = at.to_string();
    hmac_sha256(
        key,
        &[
            &length_prefix(b"veloq link wake"),
            b"veloq link wake",
            &length_prefix(id.as_bytes()),
            id.as_bytes(),
            &length_prefix(at.as_bytes()),
            at.as_bytes(),
            &length_prefix(kind.label().as_bytes()),
            kind.label().as_bytes(),
        ],
    )
}

/// The remote description a client sets for a direct link: the phone as an
/// ICE-lite agent at `address` under `credentials`, sending the first DTLS
/// message (`a=setup:active`). A client whose offer names a `mid` other than
/// 0 substitutes its own.
pub fn direct_description(
    credentials: &DirectCredentials,
    phone_fingerprint: &str,
    address: SocketAddr,
) -> String {
    let family = if address.is_ipv4() { "IP4" } else { "IP6" };
    let ip = address.ip();
    let port = address.port();
    [
        "v=0".to_string(),
        "o=- 1 2 IN IP4 127.0.0.1".to_string(),
        "s=-".to_string(),
        "t=0 0".to_string(),
        "a=ice-lite".to_string(),
        "a=group:BUNDLE 0".to_string(),
        "m=application 9 UDP/DTLS/SCTP webrtc-datachannel".to_string(),
        format!("c=IN {family} {ip}"),
        "a=mid:0".to_string(),
        format!("a=ice-ufrag:{}", credentials.ufrag),
        format!("a=ice-pwd:{}", credentials.pwd),
        format!("a=fingerprint:{phone_fingerprint}"),
        "a=setup:active".to_string(),
        "a=sctp-port:5000".to_string(),
        "a=max-message-size:262144".to_string(),
        format!("a=candidate:1 1 udp 2130706431 {ip} {port} typ host"),
        "a=end-of-candidates".to_string(),
    ]
    .iter()
    .map(|line| format!("{line}\r\n"))
    .collect()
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

#[cfg(test)]
mod tests {
    use super::*;

    const BROWSER: &str = "sha-256 AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA";
    const PHONE: &str = "sha-256 BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB";

    fn address() -> SocketAddr {
        SocketAddr::from(([192, 0, 2, 10], DIRECT_PORT))
    }

    #[test]
    fn the_direct_credentials_of_fixed_inputs_are_the_known_answers() {
        let credentials = direct_credentials(&[7u8; 32], BROWSER, PHONE);
        assert_eq!(credentials.ufrag, "7959c24e78617ef9");
        assert_eq!(
            credentials.pwd,
            "e6a33c52552ce4364bc807e2c3cdeaaeb2f40db2f6b239bc4b04d6e9a518a41c"
        );
    }

    #[test]
    fn the_pairing_credentials_name_the_invitation_and_differ_from_the_links() {
        let pairing = pairing_credentials(&[7u8; 32], BROWSER);
        let link = direct_credentials(&[7u8; 32], BROWSER, PHONE);
        assert_eq!(pairing.ufrag.len(), 16);
        assert_eq!(pairing.pwd.len(), 64);
        assert_ne!(pairing.ufrag, link.ufrag);
        assert_ne!(pairing.pwd, link.pwd);
        assert_eq!(pairing, pairing_credentials(&[7u8; 32], BROWSER));
        let other = pairing_credentials(&[8u8; 32], BROWSER);
        assert_ne!(pairing.ufrag, other.ufrag);
        assert_ne!(pairing.pwd, other.pwd);
        assert_ne!(
            pairing.ufrag,
            pairing_credentials(&[7u8; 32], &BROWSER.replace("AA", "CC")).ufrag
        );
    }

    #[test]
    fn another_browser_fingerprint_gives_another_fragment() {
        let other = BROWSER.replace("AA", "CC");
        let first = direct_credentials(&[7u8; 32], BROWSER, PHONE);
        let second = direct_credentials(&[7u8; 32], &other, PHONE);
        assert_ne!(first.ufrag, second.ufrag);
        assert_ne!(first.pwd, second.pwd);
    }

    #[test]
    fn the_description_names_the_phone_certificate_and_waits_as_ice_lite() {
        let credentials = direct_credentials(&[7u8; 32], BROWSER, PHONE);
        let sdp = direct_description(&credentials, PHONE, address());
        assert_eq!(offered_fingerprint(&sdp).as_deref(), Some(PHONE));
        assert!(sdp.contains("a=ice-lite\r\n"));
        assert!(sdp.contains("a=setup:active\r\n"));
        assert!(sdp.contains(&format!("a=ice-ufrag:{}\r\n", credentials.ufrag)));
        assert!(sdp.contains(&format!("a=ice-pwd:{}\r\n", credentials.pwd)));
        assert!(sdp.contains(&format!(
            "a=candidate:1 1 udp 2130706431 192.0.2.10 {DIRECT_PORT} typ host\r\n"
        )));
        assert!(sdp.ends_with("a=end-of-candidates\r\n"));
    }

    #[test]
    fn the_credentials_use_only_characters_an_ice_credential_allows() {
        let credentials = direct_credentials(&[7u8; 32], BROWSER, PHONE);
        assert_eq!(credentials.ufrag.len(), 16);
        assert_eq!(credentials.pwd.len(), 64);
        for text in [&credentials.ufrag, &credentials.pwd] {
            assert!(
                text.bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            );
        }
    }

    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn swapping_the_fingerprints_and_the_room_change_the_values() {
        let secret = [7u8; 32];
        let forward = direct_credentials(&secret, BROWSER, PHONE);
        let swapped = direct_credentials(&secret, PHONE, BROWSER);
        assert_ne!(forward.ufrag, swapped.ufrag);
        assert_ne!(forward.pwd, swapped.pwd);
        let room = room_for(&secret, BROWSER, PHONE);
        assert_ne!(forward.ufrag, forward.pwd);
        assert!(!forward.pwd.contains(&forward.ufrag));
        assert_ne!(room, forward.ufrag);
        assert_ne!(room, forward.pwd);
    }

    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn an_ipv6_address_writes_an_ip6_connection_line() {
        let credentials = direct_credentials(&[7u8; 32], BROWSER, PHONE);
        let address: SocketAddr = format!("[2001:db8::1]:{DIRECT_PORT}").parse().unwrap();
        let sdp = direct_description(&credentials, PHONE, address);
        assert!(sdp.contains("c=IN IP6 2001:db8::1\r\n"));
        assert!(sdp.contains(&format!("2001:db8::1 {DIRECT_PORT} typ host")));
    }

    const DAY: i64 = 86_400;

    #[test]
    fn a_link_lasts_thirty_days_from_its_last_renewal() {
        assert_eq!(LINK_TTL_SECS, 30 * DAY);
        let renewed = 1_000_000;
        assert!(!lapsed(renewed, renewed));
        assert!(!lapsed(renewed, renewed + 29 * DAY));
        assert!(!lapsed(renewed, renewed + 30 * DAY));
        assert!(lapsed(renewed, renewed + 30 * DAY + 1));
    }

    #[test]
    fn the_cutoff_is_the_oldest_renewal_that_has_not_lapsed() {
        let now = 5_000_000;
        assert!(!lapsed(lapse_cutoff(now), now));
        assert!(lapsed(lapse_cutoff(now) - 1, now));
    }

    #[test]
    fn a_renewal_in_the_future_has_not_lapsed() {
        assert!(!lapsed(2_000_000, 1_000_000));
    }

    #[test]
    fn a_wake_proof_for_one_kind_does_not_verify_as_the_other() {
        let key = wake_key(&[7u8; 32], BROWSER, PHONE);
        let id = wake_id(&[7u8; 32], BROWSER, PHONE);
        let quiet = wake_proof(&key, &id, 1_000, WakeKind::Quiet);
        let visible = wake_proof(&key, &id, 1_000, WakeKind::Visible);
        assert_ne!(quiet, visible);
        assert_ne!(quiet, wake_proof(&key, &id, 1_001, WakeKind::Quiet));
        assert_ne!(quiet, wake_proof(&key, "other", 1_000, WakeKind::Quiet));
    }

    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn the_wake_id_key_and_room_of_one_link_all_differ_and_follow_the_fingerprints() {
        let secret = [7u8; 32];
        let id = wake_id(&secret, BROWSER, PHONE);
        let key = wake_key(&secret, BROWSER, PHONE);
        let room = room_for(&secret, BROWSER, PHONE);
        assert_ne!(id, room);
        assert_ne!(URL_SAFE_NO_PAD.encode(key), id);
        assert_ne!(URL_SAFE_NO_PAD.encode(key), room);
        assert_ne!(id, wake_id(&secret, PHONE, BROWSER));
        assert_ne!(key, wake_key(&secret, PHONE, BROWSER));
        assert_ne!(id, wake_id(&[8u8; 32], BROWSER, PHONE));
        assert_eq!(id.len(), 43);
    }
}
