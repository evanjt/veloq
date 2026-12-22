//! How the phone answers its private network names on the local network.
//!
//! A browser cannot search a network, but it resolves a `.local` host name
//! shaped as a UUID through multicast DNS. The phone answers the names
//! [`crate::pairing::link_host`] and [`crate::pairing::pairing_host`] derive
//! and no other, with the address of the interface the question came in on,
//! and states that the name holds no other record, so an asker that also wants
//! an IPv6 address stops waiting for one. A question for anything else gets
//! no bytes, so a stranger learns nothing about the phone by asking.
//!
//! An asker on port 5353 is a multicast DNS responder and gets the multicast
//! form: no question, the cache-flush bit set and the full lifetime. An asker
//! on another port is a plain resolver, such as the one a phone platform
//! carries, which takes a reply only when it repeats the question under its
//! id and carries class IN with no cache-flush bit.

use std::net::{IpAddr, Ipv4Addr};
#[cfg(feature = "sockets")]
use std::net::{SocketAddrV4, UdpSocket};

/// The multicast DNS port.
pub const MDNS_PORT: u16 = 5353;

/// The IPv4 multicast DNS group.
pub const MDNS_GROUP: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 251);

const TYPE_A: u16 = 1;
const TYPE_AAAA: u16 = 28;
const TYPE_NSEC: u16 = 47;
const TYPE_ANY: u16 = 255;
const CLASS_IN: u16 = 1;
/// Class IN with the cache-flush bit: this answer replaces any held before it.
const CLASS_IN_FLUSH: u16 = 0x8001;
/// The bit of a question's class asking for a unicast reply.
const UNICAST_BIT: u16 = 0x8000;
/// A reply from an authority.
const FLAGS_ANSWER: u16 = 0x8400;
/// The lifetime of a record in the multicast form, in seconds.
const TTL: u32 = 120;
/// The lifetime of a record a plain resolver is given, which holds no shared
/// cache that a later answer would flush.
const LEGACY_TTL: u32 = 10;

/// A reply to send, and where.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reply {
    pub bytes: Vec<u8>,
    /// True to send it to the asker alone, false to send it to the group.
    pub to_asker: bool,
}

/// A name in wire form: each label behind its length, then a zero.
fn wire_name(name: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(name.len() + 2);
    for label in name.trim_end_matches('.').split('.') {
        let len = u8::try_from(label.len())
            .ok()
            .filter(|len| (1..64).contains(len))?;
        out.push(len);
        out.extend_from_slice(label.as_bytes());
    }
    out.push(0);
    Some(out)
}

/// The name at `at` in lower case, following compression pointers, and the
/// offset just past it where it was written. None when it is malformed.
fn read_name(packet: &[u8], mut at: usize) -> Option<(String, usize)> {
    let mut labels: Vec<String> = Vec::new();
    let mut after = None;
    let mut hops = 0;
    loop {
        let len = usize::from(*packet.get(at)?);
        if len == 0 {
            at += 1;
            break;
        }
        if len & 0xC0 == 0xC0 {
            let low = usize::from(*packet.get(at + 1)?);
            after.get_or_insert(at + 2);
            at = ((len & 0x3F) << 8) | low;
            hops += 1;
            if hops > 16 {
                return None;
            }
            continue;
        }
        if len & 0xC0 != 0 {
            return None;
        }
        let label = packet.get(at + 1..at + 1 + len)?;
        labels.push(std::str::from_utf8(label).ok()?.to_ascii_lowercase());
        at += 1 + len;
    }
    Some((labels.join("."), after.unwrap_or(at)))
}

/// One resource record.
fn record(name: &[u8], kind: u16, data: &[u8], legacy: bool) -> Vec<u8> {
    let mut out = name.to_vec();
    out.extend_from_slice(&kind.to_be_bytes());
    out.extend_from_slice(&(if legacy { CLASS_IN } else { CLASS_IN_FLUSH }).to_be_bytes());
    out.extend_from_slice(&(if legacy { LEGACY_TTL } else { TTL }).to_be_bytes());
    // An address or a denial is a few bytes, far under the field's limit.
    out.extend_from_slice(&(data.len() as u16).to_be_bytes());
    out.extend_from_slice(data);
    out
}

/// A record stating that the name holds an A record and no other type.
fn denial(name: &[u8], legacy: bool) -> Vec<u8> {
    let mut data = name.to_vec();
    // Window 0, one byte of bitmap, the bit of type 1 (A).
    data.extend_from_slice(&[0, 1, 0x40]);
    record(name, TYPE_NSEC, &data, legacy)
}

/// A message holding `question` when there is one, then the records.
fn message(
    id: u16,
    question: Option<&[u8]>,
    answers: &[Vec<u8>],
    additional: &[Vec<u8>],
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&id.to_be_bytes());
    out.extend_from_slice(&FLAGS_ANSWER.to_be_bytes());
    out.extend_from_slice(&u16::from(question.is_some()).to_be_bytes());
    out.extend_from_slice(&(answers.len() as u16).to_be_bytes());
    out.extend_from_slice(&0u16.to_be_bytes());
    out.extend_from_slice(&(additional.len() as u16).to_be_bytes());
    if let Some(question) = question {
        out.extend_from_slice(question);
    }
    for part in answers.iter().chain(additional) {
        out.extend_from_slice(part);
    }
    out
}

/// One question for an address: the name in lower case, its type and its
/// class as written, with the unicast bit.
struct Asked {
    name: String,
    kind: u16,
    class: u16,
}

/// The id of a well-formed query and its questions for an address (A, AAAA
/// or any type, class IN), in order. None for a response or a datagram that
/// is not a well-formed query.
fn address_questions(packet: &[u8]) -> Option<(u16, Vec<Asked>)> {
    if packet.len() < 12 || packet[2] & 0x80 != 0 || packet[2] & 0x78 != 0 {
        return None;
    }
    let id = u16::from_be_bytes([packet[0], packet[1]]);
    let count = u16::from_be_bytes([packet[4], packet[5]]);
    let mut asked = Vec::new();
    let mut at = 12;
    for _ in 0..count {
        let (name, after) = read_name(packet, at)?;
        let tail = packet.get(after..after + 4)?;
        at = after + 4;
        let kind = u16::from_be_bytes([tail[0], tail[1]]);
        let class = u16::from_be_bytes([tail[2], tail[3]]);
        if class & !UNICAST_BIT == CLASS_IN && matches!(kind, TYPE_A | TYPE_AAAA | TYPE_ANY) {
            asked.push(Asked { name, kind, class });
        }
    }
    Some((id, asked))
}

/// Whether `packet` is a query asking for any name's address, the only kind
/// [`answer`] may answer. The responder reads which names it answers only for
/// these, so the rest of the network's traffic costs it nothing.
pub fn asks_an_address(packet: &[u8]) -> bool {
    address_questions(packet).is_some_and(|(_, asked)| !asked.is_empty())
}

/// The reply to `packet` when it asks for the address of one of `names`:
/// `address`, with a record saying the name holds nothing else. An AAAA
/// question gets the denial as its answer. `multicast_asker` is whether it
/// came from the multicast DNS port, which selects the form of the reply. Any
/// other question, a response, or a datagram that is not a well-formed query
/// gets nothing. Only the first question naming one of `names` is answered.
pub fn answer(
    packet: &[u8],
    multicast_asker: bool,
    names: &[String],
    address: Ipv4Addr,
) -> Option<Reply> {
    let (id, asked) = address_questions(packet)?;
    let Asked { name, kind, class } = asked.into_iter().find(|asked| {
        names
            .iter()
            .any(|name| name.eq_ignore_ascii_case(&asked.name))
    })?;
    let name = wire_name(&name)?;
    let legacy = !multicast_asker;
    let a = record(&name, TYPE_A, &address.octets(), legacy);
    let none_else = denial(&name, legacy);
    let (answers, additional) = if kind == TYPE_AAAA {
        ([none_else], [a])
    } else {
        ([a], [none_else])
    };
    let bytes = if legacy {
        let mut repeated = name;
        repeated.extend_from_slice(&kind.to_be_bytes());
        repeated.extend_from_slice(&CLASS_IN.to_be_bytes());
        message(id, Some(&repeated), &answers, &additional)
    } else {
        message(0, None, &answers, &additional)
    };
    Some(Reply {
        bytes,
        to_asker: legacy || class & UNICAST_BIT != 0,
    })
}

/// The message the phone sends to the group unasked: `name` is at `address`
/// and holds nothing else. None for a name that cannot be written.
pub fn announcement(name: &str, address: Ipv4Addr) -> Option<Vec<u8>> {
    let name = wire_name(&name.to_ascii_lowercase())?;
    Some(message(
        0,
        None,
        &[record(&name, TYPE_A, &address.octets(), false)],
        &[denial(&name, false)],
    ))
}

/// The question a client sends for the address of `name`, under `id`, as a
/// plain resolver asks it: class IN with no unicast bit, so the reply repeats
/// the question under the id. None for a name that cannot be written.
pub fn question(id: u16, name: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    out.extend_from_slice(&id.to_be_bytes());
    out.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    out.extend_from_slice(&wire_name(name)?);
    out.extend_from_slice(&TYPE_A.to_be_bytes());
    out.extend_from_slice(&CLASS_IN.to_be_bytes());
    Some(out)
}

/// The IPv4 addresses a reply gives for one of `names`. A datagram that is not
/// a response, one under another id than `id` and than zero, or one that is
/// malformed, gives none. A multicast reply carries id zero
/// and no question, so it is taken by the names its records carry.
pub fn addresses_in(packet: &[u8], id: u16, names: &[String]) -> Vec<IpAddr> {
    let Some(found) = records_in(packet, id) else {
        return Vec::new();
    };
    found
        .into_iter()
        .filter(|(name, kind, _, data)| {
            *kind == TYPE_A
                && data.len() == 4
                && names.iter().any(|wanted| wanted.eq_ignore_ascii_case(name))
        })
        .map(|(_, _, _, data)| IpAddr::V4(Ipv4Addr::new(data[0], data[1], data[2], data[3])))
        .collect()
}

/// A record read from a reply: name, type, class and data.
type Found = (String, u16, u16, Vec<u8>);

/// The records of a response that answers question `id`: its own id, or the
/// multicast form with id zero. None when the datagram is not one.
fn records_in(packet: &[u8], id: u16) -> Option<Vec<Found>> {
    if packet.len() < 12 || packet[2] & 0x80 == 0 {
        return None;
    }
    let sent = u16::from_be_bytes([packet[0], packet[1]]);
    if sent != id && sent != 0 {
        return None;
    }
    let count = |at: usize| usize::from(u16::from_be_bytes([packet[at], packet[at + 1]]));
    let (questions, records) = (count(4), count(6) + count(8) + count(10));
    let mut at = 12;
    for _ in 0..questions {
        let (_, after) = read_name(packet, at)?;
        at = after + 4;
    }
    let mut out = Vec::new();
    for _ in 0..records {
        let (name, after) = read_name(packet, at)?;
        let head = packet.get(after..after + 10)?;
        let kind = u16::from_be_bytes([head[0], head[1]]);
        let class = u16::from_be_bytes([head[2], head[3]]);
        let len = usize::from(u16::from_be_bytes([head[8], head[9]]));
        let data = packet.get(after + 10..after + 10 + len)?;
        out.push((name, kind, class & !UNICAST_BIT, data.to_vec()));
        at = after + 10 + len;
    }
    Some(out)
}

/// Of the phone's `interfaces`, each an address and its netmask, the address
/// of the one whose network holds `asker`: the interface a question from
/// `asker` came in on. None when no interface's network holds it.
pub fn interface_for(asker: Ipv4Addr, interfaces: &[(Ipv4Addr, Ipv4Addr)]) -> Option<Ipv4Addr> {
    let asker = asker.to_bits();
    interfaces
        .iter()
        .find(|(address, mask)| address.to_bits() & mask.to_bits() == asker & mask.to_bits())
        .map(|(address, _)| *address)
}

/// A UDP socket bound to `address` beside any other that holds it, as the
/// system's own multicast DNS responder holds port 5353: both share the port
/// and each hears every multicast question.
#[cfg(feature = "sockets")]
pub fn shared_socket(address: SocketAddrV4) -> std::io::Result<UdpSocket> {
    use socket2::{Domain, Protocol, Socket, Type};
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    socket.set_reuse_address(true)?;
    #[cfg(unix)]
    socket.set_reuse_port(true)?;
    socket.bind(&address.into())?;
    Ok(socket.into())
}

/// Send `message` to the multicast DNS group out of the interface at
/// `interface`.
#[cfg(feature = "sockets")]
pub fn send_to_group(
    socket: &UdpSocket,
    interface: Ipv4Addr,
    message: &[u8],
) -> std::io::Result<()> {
    socket2::SockRef::from(socket).set_multicast_if_v4(&interface)?;
    socket.send_to(message, SocketAddrV4::new(MDNS_GROUP, MDNS_PORT))?;
    Ok(())
}

/// Ask the local network for the addresses of `names` and collect the answers
/// that arrive within `wait`, stopping at the first. The question goes out of every IPv4 interface
/// that is up and not loopback, from a socket of its own, so the reply comes
/// back to it as the plain resolver's form. A name nothing answers gives
/// nothing: the phone says nothing for a name it does not hold.
#[cfg(feature = "sockets")]
pub fn resolve(names: &[String], wait: std::time::Duration) -> Vec<IpAddr> {
    use std::time::Instant;
    let Ok(socket) = UdpSocket::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, 0)) else {
        return Vec::new();
    };
    let interfaces: Vec<Ipv4Addr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|held| match held.addr {
            if_addrs::IfAddr::V4(v4) if !v4.ip.is_loopback() => Some(v4.ip),
            _ => None,
        })
        .collect();
    for (id, name) in (1u16..).zip(names) {
        let Some(asked) = question(id, name) else {
            continue;
        };
        for interface in &interfaces {
            let _ = send_to_group(&socket, *interface, &asked);
        }
    }
    let deadline = Instant::now() + wait;
    let mut found: Vec<IpAddr> = Vec::new();
    let mut buffer = [0u8; 1500];
    while let Some(left) = deadline.checked_duration_since(Instant::now()) {
        if socket
            .set_read_timeout(Some(left.max(std::time::Duration::from_millis(1))))
            .is_err()
        {
            break;
        }
        let Ok((length, _)) = socket.recv_from(&mut buffer) else {
            break;
        };
        if !found.is_empty() {
            break;
        }
        for id in (1u16..).take(names.len()) {
            for address in addresses_in(&buffer[..length], id, names) {
                if !found.contains(&address) {
                    found.push(address);
                }
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pairing::{link_host, link_hosts, pairing_host};

    const BROWSER: &str = "sha-256 AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA";
    const PHONE: &str = "sha-256 BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB";
    const SECRET: [u8; 32] = [7u8; 32];
    const TODAY: i64 = 19_675;
    const ADDRESS: Ipv4Addr = Ipv4Addr::new(192, 0, 2, 10);

    /// A query for `name` of `kind`, under `id`, asking a unicast reply when
    /// `unicast` is set.
    fn query(id: u16, name: &str, kind: u16, unicast: bool) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&id.to_be_bytes());
        out.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
        out.extend_from_slice(&wire_name(name).unwrap());
        out.extend_from_slice(&kind.to_be_bytes());
        out.extend_from_slice(&(CLASS_IN | if unicast { UNICAST_BIT } else { 0 }).to_be_bytes());
        out
    }

    /// The names the phone answers while one link is live and one invitation
    /// is open.
    fn names() -> Vec<String> {
        let mut names = link_hosts(&SECRET, BROWSER, PHONE, TODAY).to_vec();
        names.push(pairing_host(&SECRET, BROWSER));
        names
    }

    /// A question as a reply repeats it: name, type and class.
    type Question = (String, u16, u16);

    /// A record: name, type, class, lifetime and data.
    type Record = (String, u16, u16, u32, Vec<u8>);

    /// A reply's id, the question it repeats and its records.
    fn records(reply: &[u8]) -> (u16, Option<Question>, Vec<Record>) {
        let id = u16::from_be_bytes([reply[0], reply[1]]);
        assert_eq!(u16::from_be_bytes([reply[2], reply[3]]), FLAGS_ANSWER);
        let questions = u16::from_be_bytes([reply[4], reply[5]]);
        let count =
            u16::from_be_bytes([reply[6], reply[7]]) + u16::from_be_bytes([reply[10], reply[11]]);
        let mut at = 12;
        let mut question = None;
        for _ in 0..questions {
            let (name, after) = read_name(reply, at).unwrap();
            let kind = u16::from_be_bytes([reply[after], reply[after + 1]]);
            let class = u16::from_be_bytes([reply[after + 2], reply[after + 3]]);
            question = Some((name, kind, class));
            at = after + 4;
        }
        let mut out = Vec::new();
        for _ in 0..count {
            let (name, after) = read_name(reply, at).unwrap();
            let field = |offset: usize| {
                u16::from_be_bytes([reply[after + offset], reply[after + offset + 1]])
            };
            let ttl = u32::from_be_bytes(reply[after + 4..after + 8].try_into().unwrap());
            let len = usize::from(field(8));
            out.push((
                name,
                field(0),
                field(2),
                ttl,
                reply[after + 10..after + 10 + len].to_vec(),
            ));
            at = after + 10 + len;
        }
        assert_eq!(at, reply.len(), "no bytes after the last record");
        (id, question, out)
    }

    #[test]
    fn a_question_for_a_name_is_answered_with_its_address_and_no_other_name_is() {
        let names = names();
        let asked = question(9, &names[1]).unwrap();
        let reply = answer(&asked, false, &names, ADDRESS).unwrap();
        assert_eq!(
            addresses_in(&reply.bytes, 9, &names),
            vec![IpAddr::V4(ADDRESS)]
        );
        // A reply under another id, or for a name not asked, is not taken.
        assert!(addresses_in(&reply.bytes, 8, &names).is_empty());
        assert!(addresses_in(&reply.bytes, 9, &names[..1]).is_empty());
        let multicast = answer(&asked, true, &names, ADDRESS).unwrap();
        assert_eq!(
            addresses_in(&multicast.bytes, 9, &names),
            vec![IpAddr::V4(ADDRESS)]
        );
        assert!(addresses_in(&asked, 9, &names).is_empty());
        assert!(addresses_in(&[1, 2, 3], 9, &names).is_empty());
    }

    #[test]
    fn a_question_for_anything_but_the_live_names_gets_no_bytes() {
        let live = names();
        let unanswered = [
            ("another name", "veloq.local".to_owned(), live.clone()),
            (
                "yesterday's yesterday",
                link_host(&SECRET, BROWSER, PHONE, TODAY - 2),
                live.clone(),
            ),
            (
                "the day after tomorrow",
                link_host(&SECRET, BROWSER, PHONE, TODAY + 2),
                live.clone(),
            ),
            (
                "another link's name",
                link_host(&[8u8; 32], BROWSER, PHONE, TODAY),
                live.clone(),
            ),
            (
                "today's name with the listener closed",
                link_host(&SECRET, BROWSER, PHONE, TODAY),
                Vec::new(),
            ),
            (
                "the pairing name with the listener closed",
                pairing_host(&SECRET, BROWSER),
                Vec::new(),
            ),
        ];
        for (case, name, names) in unanswered {
            for kind in [TYPE_A, TYPE_AAAA, TYPE_ANY] {
                for multicast_asker in [true, false] {
                    assert_eq!(
                        answer(
                            &query(9, &name, kind, false),
                            multicast_asker,
                            &names,
                            ADDRESS
                        ),
                        None,
                        "{case}, type {kind}, multicast asker {multicast_asker}"
                    );
                }
            }
        }
    }

    #[test]
    fn a_question_of_another_type_or_class_gets_no_bytes() {
        let name = pairing_host(&SECRET, BROWSER);
        for kind in [12, 16, 33, TYPE_NSEC] {
            assert_eq!(
                answer(&query(9, &name, kind, false), true, &names(), ADDRESS),
                None
            );
        }
        let mut chaos = query(9, &name, TYPE_A, false);
        let at = chaos.len() - 2;
        chaos[at..].copy_from_slice(&3u16.to_be_bytes());
        assert_eq!(answer(&chaos, true, &names(), ADDRESS), None);
    }

    #[test]
    fn a_response_or_a_short_datagram_gets_no_bytes() {
        let name = pairing_host(&SECRET, BROWSER);
        let mut response = query(9, &name, TYPE_A, false);
        response[2] |= 0x80;
        assert_eq!(answer(&response, true, &names(), ADDRESS), None);
        assert_eq!(answer(&[0; 11], true, &names(), ADDRESS), None);
        let whole = query(9, &name, TYPE_A, false);
        for len in 12..whole.len() {
            assert_eq!(
                answer(&whole[..len], true, &names(), ADDRESS),
                None,
                "cut at {len}"
            );
        }
    }

    #[test]
    fn only_a_query_for_an_address_is_read_further() {
        let name = pairing_host(&SECRET, BROWSER);
        for kind in [TYPE_A, TYPE_AAAA, TYPE_ANY] {
            assert!(asks_an_address(&query(9, &name, kind, false)));
            assert!(asks_an_address(&query(9, "printer.local", kind, true)));
        }
        assert!(!asks_an_address(&query(9, "_veloq._udp.local", 12, false)));
        let mut response = query(9, &name, TYPE_A, false);
        response[2] |= 0x80;
        assert!(!asks_an_address(&response));
        assert!(!asks_an_address(&[0; 11]));
    }

    #[test]
    fn each_live_name_is_answered_in_any_case_of_its_letters() {
        for name in names() {
            for asked in [name.clone(), name.to_ascii_uppercase()] {
                let reply = answer(&query(9, &asked, TYPE_A, false), true, &names(), ADDRESS)
                    .unwrap_or_else(|| panic!("{asked} is answered"));
                let (_, _, records) = records(&reply.bytes);
                assert_eq!(records[0].0, name);
                assert_eq!(records[0].4, ADDRESS.octets());
            }
        }
    }

    #[test]
    fn an_asker_on_the_multicast_port_gets_the_multicast_form() {
        let name = link_host(&SECRET, BROWSER, PHONE, TODAY);
        let reply = answer(&query(9, &name, TYPE_A, false), true, &names(), ADDRESS).unwrap();
        assert!(!reply.to_asker, "sent to the group");
        let (id, question, records) = records(&reply.bytes);
        assert_eq!(id, 0);
        assert_eq!(question, None);
        assert_eq!(
            records,
            vec![
                (
                    name.clone(),
                    TYPE_A,
                    CLASS_IN_FLUSH,
                    TTL,
                    ADDRESS.octets().to_vec()
                ),
                (
                    name.clone(),
                    TYPE_NSEC,
                    CLASS_IN_FLUSH,
                    TTL,
                    [wire_name(&name).unwrap(), vec![0, 1, 0x40]].concat()
                ),
            ]
        );
    }

    #[test]
    fn an_asker_on_the_multicast_port_asking_a_unicast_reply_gets_it_alone() {
        let name = link_host(&SECRET, BROWSER, PHONE, TODAY);
        let reply = answer(&query(9, &name, TYPE_A, true), true, &names(), ADDRESS).unwrap();
        assert!(reply.to_asker);
        assert_eq!(records(&reply.bytes).1, None);
    }

    #[test]
    fn a_plain_resolver_gets_its_question_back_under_its_id_with_no_cache_flush() {
        let name = pairing_host(&SECRET, BROWSER);
        for unicast in [false, true] {
            let reply = answer(
                &query(0x1234, &name, TYPE_A, unicast),
                false,
                &names(),
                ADDRESS,
            )
            .unwrap();
            assert!(reply.to_asker, "a plain resolver is answered alone");
            let (id, question, records) = records(&reply.bytes);
            assert_eq!(id, 0x1234);
            assert_eq!(question, Some((name.clone(), TYPE_A, CLASS_IN)));
            assert_eq!(
                records[0],
                (
                    name.clone(),
                    TYPE_A,
                    CLASS_IN,
                    LEGACY_TTL,
                    ADDRESS.octets().to_vec()
                )
            );
            assert_eq!(records[1].1, TYPE_NSEC);
            assert_eq!(records[1].2, CLASS_IN);
        }
    }

    #[test]
    fn an_ipv6_question_is_answered_with_the_denial_first() {
        let name = pairing_host(&SECRET, BROWSER);
        for multicast_asker in [true, false] {
            let reply = answer(
                &query(9, &name, TYPE_AAAA, false),
                multicast_asker,
                &names(),
                ADDRESS,
            )
            .unwrap();
            let (_, _, records) = records(&reply.bytes);
            assert_eq!(records.len(), 2);
            assert_eq!(records[0].1, TYPE_NSEC);
            assert_eq!(records[0].4[records[0].4.len() - 3..], [0, 1, 0x40]);
            assert_eq!(records[1].1, TYPE_A);
            assert!(!records.iter().any(|record| record.1 == TYPE_AAAA));
        }
    }

    #[test]
    fn the_announcement_names_the_address_and_denies_the_rest() {
        let name = pairing_host(&SECRET, BROWSER);
        let (id, question, records) = records(&announcement(&name, ADDRESS).unwrap());
        assert_eq!(id, 0);
        assert_eq!(question, None);
        assert_eq!(
            records[0],
            (
                name.clone(),
                TYPE_A,
                CLASS_IN_FLUSH,
                TTL,
                ADDRESS.octets().to_vec()
            )
        );
        assert_eq!(records[1].1, TYPE_NSEC);
    }

    #[test]
    fn the_address_named_is_the_interface_whose_network_holds_the_asker() {
        let mask = Ipv4Addr::new(255, 255, 255, 0);
        let interfaces = [
            (Ipv4Addr::new(198, 51, 100, 7), mask),
            (ADDRESS, mask),
            (Ipv4Addr::LOCALHOST, Ipv4Addr::new(255, 0, 0, 0)),
        ];
        assert_eq!(
            interface_for(Ipv4Addr::new(192, 0, 2, 200), &interfaces),
            Some(ADDRESS)
        );
        assert_eq!(
            interface_for(Ipv4Addr::new(198, 51, 100, 1), &interfaces),
            Some(Ipv4Addr::new(198, 51, 100, 7))
        );
        assert_eq!(
            interface_for(Ipv4Addr::LOCALHOST, &interfaces),
            Some(Ipv4Addr::LOCALHOST)
        );
        assert_eq!(
            interface_for(Ipv4Addr::new(203, 0, 113, 5), &interfaces),
            None
        );
        assert_eq!(interface_for(Ipv4Addr::new(192, 0, 2, 200), &[]), None);
    }
}
