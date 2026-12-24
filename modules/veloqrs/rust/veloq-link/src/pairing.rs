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

/// The longest a link made for one sitting lasts from its pairing: four hours.
pub const ONCE_LIFETIME_SECS: i64 = 4 * 3600;

/// How long a link made for one sitting outlives its connection closing: five
/// minutes, so a dropped network does not end it.
pub const ONCE_GRACE_SECS: i64 = 300;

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

/// Argon2id memory cost, in KiB, of the key a code is stretched into.
const CODE_KDF_KIB: u32 = 32 * 1024;
/// Argon2id passes over that memory.
const CODE_KDF_PASSES: u32 = 3;
/// Argon2id lanes.
const CODE_KDF_LANES: u32 = 1;
/// The fixed salt of the code derivation, so the script and the phone reach
/// the same key from the same code.
const CODE_KDF_SALT: &[u8] = b"veloq link code";

/// The key a code stretches into. Each guess costs one Argon2id run of
/// [`CODE_KDF_KIB`] of memory, so a relay that holds the room id cannot test
/// the 2^60 codes with a cheap hash, whether in advance or while the athlete
/// types.
fn code_key(code: &str) -> [u8; 32] {
    #[cfg(test)]
    KEY_RUNS.with(|runs| runs.set(runs.get() + 1));
    use argon2::{Algorithm, Argon2, Params, Version};
    let params = Params::new(CODE_KDF_KIB, CODE_KDF_PASSES, CODE_KDF_LANES, Some(32))
        .expect("the cost constants are within Argon2's bounds");
    let mut key = [0u8; 32];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(code.as_bytes(), CODE_KDF_SALT, &mut key)
        .expect("a 32-byte output and a 15-byte salt are within Argon2's bounds");
    key
}

#[cfg(test)]
thread_local! {
    /// How many times this thread has stretched a code, for the tests that
    /// hold the derivation to one run per code.
    static KEY_RUNS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The room a code names, from the stretched key, so the script and the phone
/// meet without either holding a QR payload.
pub fn code_room(code: &str) -> String {
    room_of(&code_key(code))
}

/// The secret a code stands for, which both sides prove they hold.
pub fn code_secret(code: &str) -> [u8; SECRET_BYTES] {
    secret_of(&code_key(code))
}

/// The room and the secret a code names, from one stretch of its key: each
/// stretch is the slow part, so a caller that needs both takes them here.
pub fn code_room_and_secret(code: &str) -> (String, [u8; SECRET_BYTES]) {
    let key = code_key(code);
    (room_of(&key), secret_of(&key))
}

fn room_of(key: &[u8; 32]) -> String {
    URL_SAFE_NO_PAD.encode(hmac_sha256(key, &[b"room"]))
}

fn secret_of(key: &[u8; 32]) -> [u8; SECRET_BYTES] {
    hmac_sha256(key, &[b"secret"])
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

pub(crate) fn direct_mac(secret: &[u8], label: &[u8], browser: &str, phone: &str) -> [u8; 32] {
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

/// The seconds in a day.
const DAY_SECS: i64 = 86_400;

/// The UTC day `unix_secs` falls in, counted from 1970-01-01. A direct link's
/// username fragment and its private name change with it, so neither follows
/// a pair from one network to the next for long.
pub fn utc_day(unix_secs: i64) -> i64 {
    unix_secs.div_euclid(DAY_SECS)
}

/// The days the phone answers on `today`: yesterday, today and tomorrow, so a
/// client whose clock sits up to a day either side of the phone's is still
/// answered, and one further out is not.
pub fn answered_days(today: i64) -> [i64; 3] {
    [today - 1, today, today + 1]
}

/// An HMAC under the pairing secret over a label, then `day` in decimal and
/// both fingerprints, each behind its length.
fn daily_mac(secret: &[u8], label: &[u8], browser: &str, phone: &str, day: i64) -> [u8; 32] {
    let day = day.to_string();
    hmac_sha256(
        secret,
        &[
            label,
            &length_prefix(day.as_bytes()),
            day.as_bytes(),
            &length_prefix(browser.as_bytes()),
            browser.as_bytes(),
            &length_prefix(phone.as_bytes()),
            phone.as_bytes(),
        ],
    )
}

/// The credentials a direct link checks connectivity under on UTC `day`: an
/// HMAC under the pairing secret for each, behind a label of its own, so
/// neither the room nor the secret can be computed from the fragment that
/// travels in clear. The fragment also covers the day, so it names the link
/// for one day only; the password, which never travels, does not.
pub fn direct_credentials(
    secret: &[u8],
    browser: &str,
    phone: &str,
    day: i64,
) -> DirectCredentials {
    let ufrag = daily_mac(secret, b"veloq link direct ufrag day", browser, phone, day);
    let pwd = direct_mac(secret, b"veloq link direct pwd", browser, phone);
    DirectCredentials {
        ufrag: hex(&ufrag[..8]),
        pwd: hex(&pwd),
    }
}

/// The credentials the phone's listener admits for one link on `today`: those
/// of each of [`answered_days`].
pub fn direct_credentials_answered(
    secret: &[u8],
    browser: &str,
    phone: &str,
    today: i64,
) -> [DirectCredentials; 3] {
    answered_days(today).map(|day| direct_credentials(secret, browser, phone, day))
}

/// A host name made from a digest: its first 16 bytes written as a version 4
/// UUID, under `.local`. Browsers resolve a `.local` host candidate only when
/// its name has this shape.
fn uuid_host(digest: &[u8; 32]) -> String {
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    format!(
        "{}-{}-{}-{}-{}.local",
        hex(&bytes[..4]),
        hex(&bytes[4..6]),
        hex(&bytes[6..8]),
        hex(&bytes[8..10]),
        hex(&bytes[10..])
    )
}

/// The private network name a linked client asks for on UTC `day`, which only
/// the phone answers: an HMAC of the day and both fingerprints under the
/// pairing secret, behind a label of its own, shaped as a UUID host. Only the
/// two that hold the secret can work it out, and it changes every day.
pub fn link_host(secret: &[u8], browser: &str, phone: &str, day: i64) -> String {
    uuid_host(&daily_mac(secret, b"veloq link name", browser, phone, day))
}

/// The names the phone answers for one link on `today`: those of each of
/// [`answered_days`].
pub fn link_hosts(secret: &[u8], browser: &str, phone: &str, today: i64) -> [String; 3] {
    answered_days(today).map(|day| link_host(secret, browser, phone, day))
}

/// The private network name the client of an invitation asks for while it
/// pairs: an HMAC of its fingerprint under the invitation's secret, behind a
/// label of its own, shaped as a UUID host. The phone's certificate is not
/// known to the client yet, so it is not covered; the invitation lasts minutes,
/// so no day is either.
pub fn pairing_host(secret: &[u8], browser: &str) -> String {
    uuid_host(&hmac_sha256(
        secret,
        &[
            b"veloq link pairing name",
            &length_prefix(browser.as_bytes()),
            browser.as_bytes(),
        ],
    ))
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

    /// What the room was before the derivation was made costly: one HMAC under
    /// a fixed key, which a relay holding the room id can run over every code
    /// in advance.
    fn cheap_room(code: &str) -> String {
        URL_SAFE_NO_PAD.encode(hmac_sha256(b"veloq link code", &[b"room", code.as_bytes()]))
    }

    #[test]
    fn a_code_is_not_recoverable_from_its_room_by_one_hash_per_guess() {
        for guess in ["K7QXM2PDW4HN", "AAAAAAAAAAAA", "K7QXM2PDW4HP"] {
            assert_ne!(code_room(guess), cheap_room(guess));
        }
        let secret = hmac_sha256(b"veloq link code", &[b"secret", b"K7QXM2PDW4HN"]);
        assert_ne!(code_secret("K7QXM2PDW4HN"), secret);
    }

    #[test]
    fn a_code_names_one_room_and_one_secret_apart_from_each_other() {
        let code = "K7QXM2PDW4HN";
        assert_eq!(code_room(code), code_room(code));
        assert_eq!(code_secret(code), code_secret(code));
        assert_ne!(code_room(code), code_room("K7QXM2PDW4HP"));
        assert_ne!(code_secret(code), code_secret("K7QXM2PDW4HP"));
        assert_ne!(code_room(code), URL_SAFE_NO_PAD.encode(code_secret(code)));
    }

    #[test]
    fn a_code_costs_one_stretch_for_its_room_and_its_secret() {
        let code = "K7QXM2PDW4HN";
        let before = KEY_RUNS.with(|runs| runs.get());
        let (room, secret) = code_room_and_secret(code);
        assert_eq!(KEY_RUNS.with(|runs| runs.get()) - before, 1);
        assert_eq!(room, code_room(code));
        assert_eq!(secret, code_secret(code));
    }

    /// A UTC day: 2023-11-14.
    const TODAY: i64 = 19_675;

    #[test]
    fn the_direct_password_of_fixed_inputs_is_the_known_answer() {
        let credentials = direct_credentials(&[7u8; 32], BROWSER, PHONE, TODAY);
        assert_eq!(
            credentials.pwd,
            "e6a33c52552ce4364bc807e2c3cdeaaeb2f40db2f6b239bc4b04d6e9a518a41c"
        );
    }

    #[test]
    fn the_direct_fragment_changes_each_day_and_the_fixed_one_is_gone() {
        let today = direct_credentials(&[7u8; 32], BROWSER, PHONE, TODAY);
        let tomorrow = direct_credentials(&[7u8; 32], BROWSER, PHONE, TODAY + 1);
        assert_ne!(today.ufrag, tomorrow.ufrag);
        assert_eq!(today.pwd, tomorrow.pwd);
        for day in [TODAY - 1, TODAY, TODAY + 1] {
            assert_ne!(
                direct_credentials(&[7u8; 32], BROWSER, PHONE, day).ufrag,
                "7959c24e78617ef9",
                "the fragment a link used before it carried a day"
            );
        }
    }

    #[test]
    fn a_utc_day_starts_at_midnight_utc_and_counts_back_before_the_epoch() {
        assert_eq!(utc_day(0), 0);
        assert_eq!(utc_day(86_399), 0);
        assert_eq!(utc_day(86_400), 1);
        assert_eq!(utc_day(-1), -1);
        assert_eq!(utc_day(1_700_000_000), TODAY);
    }

    /// Whether `host` is a version 4 UUID in lower case followed by `.local`.
    fn is_uuid_host(host: &str) -> bool {
        let Some(uuid) = host.strip_suffix(".local") else {
            return false;
        };
        let groups: Vec<&str> = uuid.split('-').collect();
        groups.iter().map(|group| group.len()).eq([8, 4, 4, 4, 12])
            && uuid
                .bytes()
                .all(|b| b == b'-' || b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            && groups[2].starts_with('4')
            && matches!(groups[3].as_bytes()[0], b'8' | b'9' | b'a' | b'b')
    }

    #[test]
    fn the_names_are_version_4_uuids_under_local() {
        assert!(is_uuid_host(&link_host(&[7u8; 32], BROWSER, PHONE, TODAY)));
        assert!(is_uuid_host(&pairing_host(&[7u8; 32], BROWSER)));
        for seed in 0..64u8 {
            assert!(is_uuid_host(&link_host(&[seed; 32], BROWSER, PHONE, TODAY)));
            assert!(is_uuid_host(&pairing_host(&[seed; 32], BROWSER)));
        }
    }

    #[test]
    fn the_link_name_changes_each_day_and_with_each_input() {
        let today = link_host(&[7u8; 32], BROWSER, PHONE, TODAY);
        assert_eq!(today, link_host(&[7u8; 32], BROWSER, PHONE, TODAY));
        assert_ne!(today, link_host(&[7u8; 32], BROWSER, PHONE, TODAY + 1));
        assert_ne!(today, link_host(&[8u8; 32], BROWSER, PHONE, TODAY));
        assert_ne!(
            today,
            link_host(&[7u8; 32], &BROWSER.replace("AA", "CC"), PHONE, TODAY)
        );
        assert_ne!(
            today,
            link_host(&[7u8; 32], BROWSER, &PHONE.replace("BB", "CC"), TODAY)
        );
    }

    #[test]
    fn the_pairing_name_differs_from_the_link_name_and_names_the_invitation() {
        let pairing = pairing_host(&[7u8; 32], BROWSER);
        assert_ne!(pairing, link_host(&[7u8; 32], BROWSER, PHONE, TODAY));
        assert_ne!(pairing, pairing_host(&[8u8; 32], BROWSER));
        assert_ne!(
            pairing,
            pairing_host(&[7u8; 32], &BROWSER.replace("AA", "CC"))
        );
    }

    #[test]
    fn a_link_is_named_for_yesterday_today_and_tomorrow_only() {
        let names = link_hosts(&[7u8; 32], BROWSER, PHONE, TODAY);
        for day in [TODAY - 1, TODAY, TODAY + 1] {
            assert!(names.contains(&link_host(&[7u8; 32], BROWSER, PHONE, day)));
        }
        for day in [TODAY - 2, TODAY + 2] {
            assert!(!names.contains(&link_host(&[7u8; 32], BROWSER, PHONE, day)));
        }
    }

    #[test]
    fn the_direct_credentials_answered_cover_the_same_three_days() {
        let answered = direct_credentials_answered(&[7u8; 32], BROWSER, PHONE, TODAY);
        for day in [TODAY - 1, TODAY, TODAY + 1] {
            assert!(answered.contains(&direct_credentials(&[7u8; 32], BROWSER, PHONE, day)));
        }
        for day in [TODAY - 2, TODAY + 2] {
            assert!(!answered.contains(&direct_credentials(&[7u8; 32], BROWSER, PHONE, day)));
        }
    }

    #[test]
    fn the_pairing_credentials_name_the_invitation_and_differ_from_the_links() {
        let pairing = pairing_credentials(&[7u8; 32], BROWSER);
        let link = direct_credentials(&[7u8; 32], BROWSER, PHONE, TODAY);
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
        let first = direct_credentials(&[7u8; 32], BROWSER, PHONE, TODAY);
        let second = direct_credentials(&[7u8; 32], &other, PHONE, TODAY);
        assert_ne!(first.ufrag, second.ufrag);
        assert_ne!(first.pwd, second.pwd);
    }

    #[test]
    fn the_description_names_the_phone_certificate_and_waits_as_ice_lite() {
        let credentials = direct_credentials(&[7u8; 32], BROWSER, PHONE, TODAY);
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
        let credentials = direct_credentials(&[7u8; 32], BROWSER, PHONE, TODAY);
        assert_eq!(credentials.ufrag.len(), 16);
        assert_eq!(credentials.pwd.len(), 64);
        for text in [&credentials.ufrag, &credentials.pwd] {
            assert!(
                text.bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            );
        }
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
}
