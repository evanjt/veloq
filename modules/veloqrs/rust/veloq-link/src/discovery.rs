//! How a phone announces the link on the local network, and how a client finds it.
//!
//! While the athlete links a device, the phone announces a DNS-SD service of
//! type [`SERVICE_TYPE`] on its direct listener's port, through the platform's
//! own service. Its TXT record holds the protocol version and a short tag of
//! the phone's certificate fingerprint, and nothing else: no name and nothing
//! about the athlete. A phone found this way is a candidate address only. The
//! pairing code and the pinned fingerprint still decide whom a client trusts.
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

/// The TXT key holding the phone's fingerprint tag.
pub const FINGERPRINT_KEY: &str = "fp";

/// How many bytes of the digest a tag keeps: enough to tell the phones on one
/// network apart, too few to stand for the fingerprint itself.
const TAG_BYTES: usize = 8;

/// A short tag of a certificate fingerprint, in lower-case hex. A client holding
/// a pinned fingerprint recognises its phone among those announced by comparing
/// tags. Spellings of one fingerprint give one tag.
pub fn fingerprint_tag(fingerprint: &str) -> String {
    let fingerprint = spelled(fingerprint).unwrap_or_else(|| fingerprint.trim().to_string());
    hmac_sha256(b"veloq link announcement", &[fingerprint.as_bytes()])[..TAG_BYTES]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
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
/// on `port`.
pub fn announcement(fingerprint: &str, port: u16) -> Announcement {
    let tag = fingerprint_tag(fingerprint);
    Announcement {
        name: format!("Veloq {}", &tag[..4]),
        port,
        txt: vec![
            (PROTOCOL_KEY.into(), PROTOCOL_VERSION.to_string()),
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
    /// Its fingerprint tag, as [`fingerprint_tag`] writes it.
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
        self.fingerprint == fingerprint_tag(fingerprint)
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
    let fingerprint = txt(FINGERPRINT_KEY)?;
    let well_formed = fingerprint.len() == TAG_BYTES * 2
        && fingerprint
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !well_formed || port == 0 {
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

    #[test]
    fn the_announcement_carries_only_the_version_and_the_tag() {
        let announced = announcement(FINGERPRINT, 47_000);
        assert_eq!(announced.port, 47_000);
        let keys: Vec<&str> = announced.txt.iter().map(|(key, _)| key.as_str()).collect();
        assert_eq!(keys, [PROTOCOL_KEY, FINGERPRINT_KEY]);
        assert_eq!(announced.txt[0].1, PROTOCOL_VERSION.to_string());
        assert_eq!(announced.txt[1].1, fingerprint_tag(FINGERPRINT));
        assert!(!announced.txt[1].1.contains("AB:CD"));
        assert!(announced.name.starts_with("Veloq "));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tag_reads_the_same_for_any_spelling_of_one_fingerprint() {
        let lower = FINGERPRINT.to_ascii_lowercase();
        assert_eq!(fingerprint_tag(&lower), fingerprint_tag(FINGERPRINT));
        assert_eq!(fingerprint_tag(FINGERPRINT).len(), 16);
        assert_ne!(
            fingerprint_tag(FINGERPRINT),
            fingerprint_tag(&FINGERPRINT.replace("AB:CD", "AB:CE"))
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_service_without_a_well_formed_tag_or_address_is_not_a_phone() {
        let ip: std::net::IpAddr = "192.0.2.10".parse().unwrap();
        let txt = |version: &'static str, tag: &'static str| {
            move |key: &str| match key {
                PROTOCOL_KEY => Some(version.to_string()),
                FINGERPRINT_KEY => Some(tag.to_string()),
                _ => None,
            }
        };
        assert!(phone_from(txt("4", "0123456789abcdef"), [ip], 47_000).is_some());
        assert!(phone_from(txt("x", "0123456789abcdef"), [ip], 47_000).is_none());
        assert!(phone_from(txt("4", "0123"), [ip], 47_000).is_none());
        assert!(phone_from(txt("4", "0123456789ABCDEF"), [ip], 47_000).is_none());
        assert!(phone_from(txt("4", "0123456789abcdef"), [], 47_000).is_none());
        assert!(phone_from(txt("4", "0123456789abcdef"), [ip], 0).is_none());
    }

    #[cfg(feature = "discover")]
    #[test]
    fn browse_finds_an_announced_phone_with_its_port_and_tag() {
        use mdns_sd::{IfKind, ServiceDaemon, ServiceInfo};
        use std::time::{Duration, Instant};

        let announced = announcement(FINGERPRINT, 47_123);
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
        assert_eq!(phone.fingerprint, fingerprint_tag(FINGERPRINT));
        assert_eq!(
            phone.address(),
            Some("127.0.0.1:47123".parse().expect("address"))
        );
    }
}
