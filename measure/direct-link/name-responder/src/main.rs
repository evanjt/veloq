//! Answer one chosen `.local` name on port 5353, and nothing else.
//!
//!     name-responder <name.local> <address> [interface address]
//!
//! An A question for the name gets the address, with a record saying no other
//! type exists. An AAAA question gets only that denial. Every other question
//! gets no bytes. The socket binds 5353 beside whatever already holds it.
//! Each question and reply is printed with a millisecond clock.

use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::time::Instant;

use socket2::{Domain, Protocol, Socket, Type};

const GROUP: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 251);
const PORT: u16 = 5353;
const TYPE_A: u16 = 1;
const TYPE_AAAA: u16 = 28;
const TYPE_NSEC: u16 = 47;
const TYPE_ANY: u16 = 255;
const CLASS_IN_FLUSH: u16 = 0x8001;
const TTL: u32 = 120;

fn encode_name(name: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for label in name.trim_end_matches('.').split('.') {
        out.push(u8::try_from(label.len()).expect("label under 64 bytes"));
        out.extend_from_slice(label.as_bytes());
    }
    out.push(0);
    out
}

/// Read a name at `at`, following compression pointers. Returns the name in
/// lower case and the offset after it in the original run.
fn read_name(packet: &[u8], mut at: usize) -> Option<(String, usize)> {
    let mut labels = Vec::new();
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
        let label = packet.get(at + 1..at + 1 + len)?;
        labels.push(String::from_utf8_lossy(label).to_ascii_lowercase());
        at += 1 + len;
    }
    Some((labels.join("."), after.unwrap_or(at)))
}

/// One record. A plain resolver gets class IN with no cache-flush bit and a
/// short life, since it holds no shared cache to flush.
fn record(name: &[u8], kind: u16, data: &[u8], legacy: bool) -> Vec<u8> {
    let mut out = name.to_vec();
    out.extend_from_slice(&kind.to_be_bytes());
    out.extend_from_slice(&(if legacy { 1 } else { CLASS_IN_FLUSH }).to_be_bytes());
    out.extend_from_slice(&(if legacy { 10 } else { TTL }).to_be_bytes());
    out.extend_from_slice(&u16::try_from(data.len()).expect("short record").to_be_bytes());
    out.extend_from_slice(data);
    out
}

/// A record saying the name holds an A record and no other type.
fn denial(name: &[u8], legacy: bool) -> Vec<u8> {
    let mut data = name.to_vec();
    data.extend_from_slice(&[0, 1, 0x40]);
    record(name, TYPE_NSEC, &data, legacy)
}

/// A reply. `question` is repeated only for a client that asked from another
/// port than 5353, which matches the reply to its question as a plain resolver.
fn reply(id: u16, question: Option<&[u8]>, answers: &[Vec<u8>], additional: &[Vec<u8>]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&id.to_be_bytes());
    out.extend_from_slice(&0x8400u16.to_be_bytes());
    out.extend_from_slice(&u16::from(question.is_some()).to_be_bytes());
    out.extend_from_slice(&u16::try_from(answers.len()).expect("few records").to_be_bytes());
    out.extend_from_slice(&0u16.to_be_bytes());
    out.extend_from_slice(&u16::try_from(additional.len()).expect("few records").to_be_bytes());
    if let Some(question) = question {
        out.extend_from_slice(question);
    }
    for part in answers.iter().chain(additional) {
        out.extend_from_slice(part);
    }
    out
}

fn main() {
    let mut args = std::env::args().skip(1);
    let usage = "name-responder <name.local> <address> [interface address]";
    let name = args.next().expect(usage).to_ascii_lowercase();
    let address: Ipv4Addr = args.next().expect(usage).parse().expect("an IPv4 address");
    let interface: Ipv4Addr = args
        .next()
        .map_or(Ipv4Addr::UNSPECIFIED, |text| text.parse().expect("an IPv4 address"));
    let wire_name = encode_name(&name);
    let started = Instant::now();

    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).expect("socket");
    socket.set_reuse_address(true).expect("reuse address");
    socket.set_reuse_port(true).expect("reuse port");
    socket
        .bind(&SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, PORT)).into())
        .expect("bind 5353");
    socket.join_multicast_v4(&GROUP, &interface).expect("join the group");
    socket.set_multicast_if_v4(&interface).expect("outgoing interface");
    socket.set_multicast_loop_v4(true).expect("loop");
    socket.set_multicast_ttl_v4(255).expect("ttl");
    let socket: std::net::UdpSocket = socket.into();
    println!("bound 0.0.0.0:{PORT} on {interface}, answering {name} with {address}");

    let mut buffer = [0u8; 9000];
    loop {
        let (len, from) = socket.recv_from(&mut buffer).expect("recv");
        let packet = &buffer[..len];
        if len < 12 || packet[2] & 0x80 != 0 {
            continue;
        }
        let id = u16::from_be_bytes([packet[0], packet[1]]);
        let questions = u16::from_be_bytes([packet[4], packet[5]]);
        let mut at = 12;
        for _ in 0..questions {
            let Some((asked, after)) = read_name(packet, at) else { break };
            let Some(tail) = packet.get(after..after + 4) else { break };
            let kind = u16::from_be_bytes([tail[0], tail[1]]);
            let unicast = tail[2] & 0x80 != 0;
            at = after + 4;
            if asked != name {
                continue;
            }
            let legacy = from.port() != PORT;
            let mut echoed = wire_name.clone();
            echoed.extend_from_slice(&kind.to_be_bytes());
            echoed.extend_from_slice(&1u16.to_be_bytes());
            let question = legacy.then_some(echoed.as_slice());
            let id = if legacy { id } else { 0 };
            let a = record(&wire_name, TYPE_A, &address.octets(), legacy);
            let no_other = denial(&wire_name, legacy);
            let message = match kind {
                TYPE_A | TYPE_ANY => reply(id, question, &[a], &[no_other]),
                TYPE_AAAA => reply(id, question, &[no_other], &[a]),
                _ => continue,
            };
            let to = if legacy || unicast {
                from
            } else {
                SocketAddr::V4(SocketAddrV4::new(GROUP, PORT))
            };
            let sent = socket.send_to(&message, to);
            println!(
                "{:>8} ms  type {kind} from {from}  ->  {to} {}",
                started.elapsed().as_millis(),
                if sent.is_ok() { "sent" } else { "send refused" }
            );
        }
    }
}
