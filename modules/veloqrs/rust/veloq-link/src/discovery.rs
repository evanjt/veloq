//! How a phone announces the link on the local network, and how a client finds it.
//!
//! While the athlete links a device, the phone announces a DNS-SD service of
//! type [`SERVICE_TYPE`] on its direct listener's port, through the platform's
//! own service. Its TXT record holds the protocol version, a salt drawn when the
//! listener opened, and a tag of the phone's certificate fingerprint under that
//! salt. Nothing in it names the phone or the athlete, and no two openings of
//! the listener share a tag or a name, so a stranger on one network cannot join
//! the phone's announcements to one another. A phone found this way is a
//! candidate address only. The pairing code and the pinned fingerprint still
//! decide whom a client trusts.
//!
//! With the `discover` feature a client browses for the service with
//! [`browse`], so every program built on this crate finds phones the same way.

use crate::digest::hmac_sha256;
use crate::pairing::spelled;
use crate::request::PROTOCOL_VERSION;

/// The service a phone announces, as the platforms name a type.
pub const SERVICE_TYPE: &str = "_veloq._udp";

/// The TXT key holding the newest protocol version the phone speaks.
pub const PROTOCOL_KEY: &str = "v";

/// The TXT key holding the salt the tag is keyed with, in lower-case hex.
pub const SALT_KEY: &str = "s";

/// The TXT key holding the phone's fingerprint tag.
pub const FINGERPRINT_KEY: &str = "fp";

/// How many random bytes a salt holds. A phone draws one each time its listener
/// opens and announces it with the tag.
pub const SALT_BYTES: usize = 16;

/// How many bytes of the digest a tag keeps: enough to tell the phones on one
/// network apart, too few to stand for the fingerprint itself.
const TAG_BYTES: usize = 8;

/// The label a tag is written under, so the digest is not another hash of the
/// same fingerprint.
const TAG_LABEL: &[u8] = b"veloq link announcement";

/// `bytes` in lower-case hex.
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Whether `value` is `bytes` bytes written as lower-case hex.
fn is_hex(value: &str, bytes: usize) -> bool {
    value.len() == bytes * 2
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A salt in the form the announcement carries it.
pub fn salt_hex(salt: &[u8; SALT_BYTES]) -> String {
    hex(salt)
}

/// A short tag of a certificate fingerprint under `salt` (lower-case hex, as
/// [`salt_hex`] writes it), in lower-case hex. A client holding a pinned
/// fingerprint recognises its phone among those announced by comparing tags
/// under the salt each announcement carries. Spellings of one fingerprint give
/// one tag.
pub fn fingerprint_tag(salt: &str, fingerprint: &str) -> String {
    let fingerprint = spelled(fingerprint).unwrap_or_else(|| fingerprint.trim().to_string());
    hex(&hmac_sha256(salt.as_bytes(), &[TAG_LABEL, fingerprint.as_bytes()])[..TAG_BYTES])
}

/// What the phone hands the platform to announce.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Announcement {
    /// The instance name: the product and the first characters of the tag, so
    /// two phones on one network differ and neither names its owner.
    pub name: String,
    /// The direct listener's port.
    pub port: u16,
    /// The TXT record's entries, key and value.
    pub txt: Vec<(String, String)>,
}

/// The announcement for a phone whose certificate has `fingerprint`, listening
/// on `port`, under `salt`. The caller draws the salt when the listener opens and
/// keeps it for as long as the listener stays open.
pub fn announcement(fingerprint: &str, port: u16, salt: &[u8; SALT_BYTES]) -> Announcement {
    let salt = salt_hex(salt);
    let tag = fingerprint_tag(&salt, fingerprint);
    Announcement {
        name: format!("Veloq {}", &tag[..4]),
        port,
        txt: vec![
            (PROTOCOL_KEY.into(), PROTOCOL_VERSION.to_string()),
            (SALT_KEY.into(), salt),
            (FINGERPRINT_KEY.into(), tag),
        ],
    }
}

/// A phone found on the network.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Phone {
    /// The addresses it announced, IPv4 first.
    pub addresses: Vec<std::net::IpAddr>,
    /// Its direct listener's port.
    pub port: u16,
    /// The newest protocol version it speaks.
    pub protocol: u32,
    /// The salt its announcement carried, in lower-case hex.
    pub salt: String,
    /// Its fingerprint tag under that salt, as [`fingerprint_tag`] writes it.
    /// It changes each time the phone's listener opens.
    pub fingerprint: String,
}

impl Phone {
    /// The address to try first, IPv4 where the phone announced one.
    pub fn address(&self) -> Option<std::net::SocketAddr> {
        self.addresses
            .first()
            .map(|ip| std::net::SocketAddr::new(*ip, self.port))
    }

    /// Whether this is the phone whose certificate has `fingerprint`.
    pub fn is(&self, fingerprint: &str) -> bool {
        self.fingerprint == fingerprint_tag(&self.salt, fingerprint)
    }
}

/// A phone read from an announcement's TXT entries and addresses. An entry
/// missing or malformed means the service is not a phone this crate speaks to.
pub fn phone_from(
    txt: impl Fn(&str) -> Option<String>,
    addresses: impl IntoIterator<Item = std::net::IpAddr>,
    port: u16,
) -> Option<Phone> {
    let protocol = txt(PROTOCOL_KEY)?.trim().parse().ok()?;
    let salt = txt(SALT_KEY)?;
    let fingerprint = txt(FINGERPRINT_KEY)?;
    if !is_hex(&salt, SALT_BYTES) || !is_hex(&fingerprint, TAG_BYTES) || port == 0 {
        return None;
    }
    let mut addresses: Vec<_> = addresses.into_iter().collect();
    addresses.sort_by_key(|ip| (ip.is_ipv6(), *ip));
    addresses.dedup();
    if addresses.is_empty() {
        return None;
    }
    Some(Phone {
        addresses,
        port,
        protocol,
        salt,
        fingerprint,
    })
}

#[cfg(feature = "discover")]
pub use browse::{browse, browse_with};

#[cfg(feature = "discover")]
mod browse {
    use std::collections::HashMap;
    use std::time::{Duration, Instant};

    use mdns_sd::{ServiceDaemon, ServiceEvent};

    use super::{Phone, SERVICE_TYPE, phone_from};

    /// The service type with the domain multicast DNS answers under.
    pub(super) fn type_domain() -> String {
        format!("{SERVICE_TYPE}.local.")
    }

    /// Every phone that announced itself within `wait`, browsing on every
    /// network interface but the loopback.
    pub fn browse(wait: Duration) -> Result<Vec<Phone>, String> {
        let daemon = ServiceDaemon::new().map_err(|error| error.to_string())?;
        browse_with(&daemon, wait)
    }

    /// [`browse`] on a daemon the caller set up, which is shut down after.
    pub fn browse_with(daemon: &ServiceDaemon, wait: Duration) -> Result<Vec<Phone>, String> {
        let events = daemon
            .browse(&type_domain())
            .map_err(|error| error.to_string())?;
        let deadline = Instant::now() + wait;
        let mut found: HashMap<String, Phone> = HashMap::new();
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            match events.recv_timeout(left) {
                Ok(ServiceEvent::ServiceResolved(service)) => {
                    let phone = phone_from(
                        |key| {
                            service
                                .txt_properties
                                .get_property_val_str(key)
                                .map(str::to_string)
                        },
                        service.addresses.iter().map(|ip| ip.to_ip_addr()),
                        service.port,
                    );
                    match phone {
                        Some(phone) => found.insert(service.fullname.clone(), phone),
                        None => found.remove(&service.fullname),
                    };
                }
                Ok(ServiceEvent::ServiceRemoved(_, fullname)) => {
                    found.remove(&fullname);
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        let _ = daemon.stop_browse(&type_domain());
        let _ = daemon.shutdown();
        let mut phones: Vec<Phone> = found.into_values().collect();
        phones.sort_by(|a, b| a.fingerprint.cmp(&b.fingerprint));
        Ok(phones)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FINGERPRINT: &str = "sha-256 AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89";
    const SALT: [u8; SALT_BYTES] = [0x17; SALT_BYTES];
    const OTHER_SALT: [u8; SALT_BYTES] = [0xe9; SALT_BYTES];

    /// The phone a client reads from `announced`, as a browse would.
    fn read_back(announced: &Announcement) -> Option<Phone> {
        phone_from(
            |key| {
                announced
                    .txt
                    .iter()
                    .find(|(k, _)| k == key)
                    .map(|(_, value)| value.clone())
            },
            ["127.0.0.1".parse().expect("address")],
            announced.port,
        )
    }

    #[test]
    fn the_announcement_carries_only_the_version_the_salt_and_the_tag() {
        let announced = announcement(FINGERPRINT, 47_000, &SALT);
        assert_eq!(announced.port, 47_000);
        let keys: Vec<&str> = announced.txt.iter().map(|(key, _)| key.as_str()).collect();
        assert_eq!(keys, [PROTOCOL_KEY, SALT_KEY, FINGERPRINT_KEY]);
        assert_eq!(announced.txt[0].1, PROTOCOL_VERSION.to_string());
        assert_eq!(announced.txt[1].1, salt_hex(&SALT));
        assert_eq!(
            announced.txt[2].1,
            fingerprint_tag(&salt_hex(&SALT), FINGERPRINT)
        );
        assert!(!announced.txt[2].1.contains("AB:CD"));
        assert!(announced.name.starts_with("Veloq "));
    }

    #[test]
    fn two_announcements_for_one_certificate_share_neither_a_value_nor_a_name() {
        let first = announcement(FINGERPRINT, 47_000, &SALT);
        let second = announcement(FINGERPRINT, 47_000, &OTHER_SALT);
        assert_ne!(first.txt[1..], second.txt[1..]);
        assert_ne!(first.name, second.name);
        for announced in [&first, &second] {
            let phone = read_back(announced).expect("a phone");
            assert!(
                phone.is(FINGERPRINT),
                "a client holding the fingerprint finds it"
            );
        }
    }

    #[test]
    fn a_stranger_without_the_fingerprint_matches_neither_announcement() {
        let announced = announcement(FINGERPRINT, 47_000, &SALT);
        let phone = read_back(&announced).expect("a phone");
        assert!(!phone.is("sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF"));
    }

    #[test]
    fn a_service_without_a_well_formed_salt_or_tag_is_no_phone() {
        let announced = announcement(FINGERPRINT, 47_000, &SALT);
        let mut missing_salt = announced.txt.clone();
        missing_salt.retain(|(key, _)| key != SALT_KEY);
        let lookup = |entries: &[(String, String)]| {
            let entries = entries.to_vec();
            move |key: &str| {
                entries
                    .iter()
                    .find(|(k, _)| k == key)
                    .map(|(_, value)| value.clone())
            }
        };
        let address = ["127.0.0.1".parse().expect("address")];
        assert!(phone_from(lookup(&missing_salt), address, 47_000).is_none());

        let mut short_salt = announced.txt.clone();
        short_salt[1].1.pop();
        assert!(phone_from(lookup(&short_salt), address, 47_000).is_none());

        let mut upper_salt = announced.txt.clone();
        upper_salt[1].1 = "AB".repeat(SALT_BYTES);
        assert!(phone_from(lookup(&upper_salt), address, 47_000).is_none());

        assert!(phone_from(lookup(&announced.txt), address, 47_000).is_some());
    }

    #[cfg(feature = "discover")]
    #[test]
    fn browse_finds_an_announced_phone_with_its_port_and_tag() {
        use mdns_sd::{IfKind, ServiceDaemon, ServiceInfo};
        use std::time::{Duration, Instant};

        let announced = announcement(FINGERPRINT, 47_123, &SALT);
        let responder = ServiceDaemon::new().expect("responder");
        responder
            .enable_interface(IfKind::LoopbackV4)
            .expect("loopback");
        let properties: Vec<(&str, &str)> = announced
            .txt
            .iter()
            .map(|(key, value)| (key.as_str(), value.as_str()))
            .collect();
        let service = ServiceInfo::new(
            &browse::type_domain(),
            &announced.name,
            "veloq-test-phone.local.",
            "127.0.0.1",
            announced.port,
            &properties[..],
        )
        .expect("service");
        responder.register(service).expect("register");

        let browser = ServiceDaemon::new().expect("browser");
        browser
            .enable_interface(IfKind::LoopbackV4)
            .expect("loopback");
        let started = Instant::now();
        let phones = browse_with(&browser, Duration::from_secs(2)).expect("browse");
        assert!(started.elapsed() < Duration::from_millis(2_500));
        let _ = responder.shutdown();

        let phone = phones
            .iter()
            .find(|phone| phone.is(FINGERPRINT))
            .expect("the announced phone is found");
        assert_eq!(phone.port, 47_123);
        assert_eq!(phone.protocol, PROTOCOL_VERSION);
        assert_eq!(phone.salt, salt_hex(&SALT));
        assert_eq!(
            phone.fingerprint,
            fingerprint_tag(&salt_hex(&SALT), FINGERPRINT)
        );
        assert_eq!(
            phone.address(),
            Some("127.0.0.1:47123".parse().expect("address"))
        );
    }
}
