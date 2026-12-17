//! Scenario: the Rust example client, on the shared link crate, pairs with the
//! phone's side of the link in process, reconnects without a QR, and reads the
//! library over the data channel.
//!
//! Expected behaviour: each read answers what the engine's own read answers for
//! the same ask, and a phone that leaves tells the client why.

use super::*;
use crate::persistence::PersistentEngine;
use crate::remote::direct::{DirectLink, DirectLinks, Listener};
use crate::remote::pairing::{Invitation, Pairing, Stage};
use crate::remote::protocol::answer;
use serde_json::{Value, json};
use std::collections::HashSet;
use veloq_link::client::{Connection, Error};
use veloq_link::endpoints::Endpoints;
use veloq_link::pairing::{direct_credentials, room_for};
use veloq_link::request::Farewell;
use veloq_link_client::flow::{Settings, pair, read_library, reconnect, reconnect_kept};
use veloq_link_client::relay::Relay;
use veloq_link_client::saved::Saved;

const FEED: &str = r#"{"limit":5}"#;
const NOW_WALL: i64 = 1_737_100_000;

/// The phone's side: an engine with two rides, the pairing a scanned invitation
/// opens, and the athlete accepting it the moment the client asks its status.
struct Phone {
    engine: Mutex<PersistentEngine>,
    pairing: Mutex<Option<Pairing>>,
    spent: Mutex<HashSet<[u8; 32]>>,
    pinned: Mutex<Vec<String>>,
    /// The address the phone's hello names as its direct listener, when set.
    hello_direct: Mutex<Option<SocketAddr>>,
    /// The phone's certificate fingerprint and the secret each linked client
    /// derives its direct credentials from, once the pairing has been kept.
    direct: Mutex<Option<(String, [u8; 32])>>,
}

impl Phone {
    fn new() -> Arc<Self> {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[
                (
                    "i1".into(),
                    1_736_940_000,
                    r#"{"id":"i1","type":"Ride","name":"Morning loop","moving_time":3600}"#.into(),
                ),
                (
                    "i2".into(),
                    1_737_040_000,
                    r#"{"id":"i2","type":"Run","name":"Track session","moving_time":1800}"#.into(),
                ),
            ])
            .expect("bodies");
        Arc::new(Self {
            engine: Mutex::new(engine),
            pairing: Mutex::new(None),
            spent: Mutex::new(HashSet::new()),
            pinned: Mutex::new(Vec::new()),
            hello_direct: Mutex::new(None),
            direct: Mutex::new(None),
        })
    }

    fn scan(&self, qr: &str) {
        let invitation = Invitation::parse(qr, now_utc()).expect("a readable invitation");
        *self.pairing.lock().unwrap() = Some(Pairing::new(invitation));
    }

    /// What the engine's own read answers for `request`.
    fn engine_reply(&self, request: &str) -> Value {
        let engine = self.engine.lock().unwrap();
        serde_json::from_str(&answer(&engine.db, request)).expect("a JSON reply")
    }
}

fn now_utc() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

impl Gate for Phone {
    fn is_pinned(&self, fingerprint: &str) -> bool {
        self.pinned.lock().unwrap().iter().any(|f| f == fingerprint)
            || self
                .pairing
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|pairing| pairing.admits(fingerprint, now_utc()))
    }

    fn answer(&self, presented: &str, local: &str, request: &str) -> String {
        let parsed: Value = serde_json::from_str(request).unwrap();
        let method = parsed["method"].as_str().unwrap_or_default();
        if method == "link.hello" {
            // The listener address the engine names is process-wide, so this
            // phone's hello names its own or none.
            let mut reply: Value =
                serde_json::from_str(&answer(&self.engine.lock().unwrap().db, request)).unwrap();
            let result = reply["result"].as_object_mut().expect("a hello result");
            match *self.hello_direct.lock().unwrap() {
                Some(address) => result.insert(
                    "direct".into(),
                    json!({ "address": address.ip().to_string(), "port": address.port() }),
                ),
                None => result.remove("direct"),
            };
            return reply.to_string();
        }
        if !method.starts_with("pair.") {
            return answer(&self.engine.lock().unwrap().db, request);
        }
        let mut held = self.pairing.lock().unwrap();
        let pairing = held.as_mut().expect("a scanned invitation");
        let reply = pairing.answer(
            presented,
            local,
            method,
            parsed["params"].clone(),
            now_utc(),
            &mut *self.spent.lock().unwrap(),
        );
        if method == "pair.status"
            && let Stage::AwaitingConfirm { .. } = pairing.stage
            && let Some(linked) = pairing.confirm(true)
        {
            self.pinned.lock().unwrap().push(linked.fingerprint);
        }
        match reply {
            Ok(result) => json!({ "id": parsed["id"], "result": result }),
            Err(error) => json!({ "id": parsed["id"], "error": error }),
        }
        .to_string()
    }

    fn connected(&self, _: u32, _: &str, _: Option<SocketAddr>, _: SocketAddr, _: Route) {}
    fn disconnected(&self, _: u32, _: &str, _: Option<DisconnectReason>) {}
    fn changed(&self) -> Option<u64> {
        None
    }
}

impl DirectLinks for Phone {
    fn live(&self) -> Vec<DirectLink> {
        let pending = self
            .pairing
            .lock()
            .unwrap()
            .as_ref()
            .and_then(|pairing| pairing.direct_link(now_utc()));
        let Some((phone, secret)) = self.direct.lock().unwrap().clone() else {
            return pending.into_iter().collect();
        };
        self.pinned
            .lock()
            .unwrap()
            .iter()
            .map(|client| DirectLink {
                client: client.clone(),
                credentials: direct_credentials(&secret, client, &phone),
                presented: None,
            })
            .chain(pending)
            .collect()
    }
}

/// A relay that fails every exchange and counts the calls.
struct Down {
    calls: usize,
}

impl Relay for Down {
    fn exchange(&mut self, _: &str, _: &str, _: Duration) -> Result<String, Error> {
        self.calls += 1;
        Err(Error::TimedOut)
    }
}

/// The phone's listener, open on loopback for the pairing `saved` holds, under
/// the certificate the relay's phone presented.
fn listener_for(phone: &Arc<Phone>, relay: &InProcess, saved: &Saved) -> Listener {
    *phone.direct.lock().unwrap() = Some((saved.phone.clone(), saved.secret));
    Listener::open_on_ports(
        loopback(),
        [0],
        relay.certificate.clone(),
        phone.clone(),
        phone.clone(),
        Duration::from_secs(15),
    )
    .expect("the listener binds")
}

/// The relay's job done in process: the offer goes straight to the phone.
struct InProcess {
    phone: Arc<Phone>,
    /// The phone's own certificate, which stays the same across connections.
    certificate: DtlsCert,
    rooms: Vec<String>,
    peers: Vec<Peer>,
}

impl Relay for InProcess {
    fn exchange(&mut self, room: &str, offer: &str, _wait: Duration) -> Result<String, Error> {
        self.rooms.push(room.to_owned());
        let (answer, peer) = accept(
            offer,
            self.certificate.clone(),
            &[loopback()],
            self.phone.clone(),
            None,
        )
        .map_err(|refusal| Error::Setup(format!("{refusal:?}")))?;
        self.peers.push(peer);
        Ok(answer)
    }
}

fn in_process(phone: &Arc<Phone>) -> InProcess {
    InProcess {
        phone: phone.clone(),
        certificate: certificate(),
        rooms: Vec::new(),
        peers: Vec::new(),
    }
}

fn settings() -> Settings {
    Settings {
        addresses: || vec![loopback()],
        stun: None,
        wait: Duration::from_secs(10),
        name: "Example client".into(),
        version: "test".into(),
        phone_address: None,
        discover_wait: Duration::ZERO,
        direct_only: false,
        direct_wait: Duration::from_secs(3),
        endpoints: Endpoints::default(),
    }
}

fn paired() -> (Arc<Phone>, InProcess, veloq_link_client::saved::Saved) {
    let phone = Phone::new();
    let mut relay = in_process(&phone);
    let (saved, connection, hello) =
        pair(&mut relay, &settings(), now_utc(), |qr| phone.scan(qr)).expect("the client pairs");
    assert_eq!(hello.protocol, crate::remote::protocol::PROTOCOL_VERSION);
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    drop(connection);
    (phone, relay, saved)
}

#[test]
fn the_example_client_pairs_and_reads_the_page_the_engine_answers() {
    let phone = Phone::new();
    let mut relay = in_process(&phone);
    let (_, mut connection, _) =
        pair(&mut relay, &settings(), now_utc(), |qr| phone.scan(qr)).expect("the client pairs");

    let feed: Value = serde_json::from_str(FEED).unwrap();
    let library = read_library(&mut connection, &feed, NOW_WALL, Duration::from_secs(10))
        .expect("the library reads");

    let expected = phone.engine_reply(&format!(
        r#"{{"id":1,"method":"feed.page","params":{FEED}}}"#
    ));
    assert_eq!(library.page, expected["result"]);
    assert_eq!(library.page["cards"].as_array().unwrap().len(), 2);
    let newest = library.page["cards"][0]["id"].as_str().unwrap();
    let record = phone.engine_reply(&format!(
        r#"{{"id":2,"method":"activity.record","params":{{"id":"{newest}"}}}}"#
    ));
    assert_eq!(library.activity.as_ref(), Some(&record["result"]));
    assert!(library.fitness.is_object() && library.summary.is_object());
    for peer in relay.peers {
        peer.stop(DisconnectReason::Disconnected);
    }
}

#[test]
fn a_client_keeping_a_read_sends_have_and_reads_same_until_it_moves() {
    let (phone, mut relay, saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let (mut connection, _) = reconnect(&mut relay, &settings(), &saved).unwrap();
    let feed: Value = serde_json::from_str(FEED).unwrap();
    let wait = Duration::from_secs(10);

    let first = connection.ask_held("feed.page", &feed, wait).unwrap();
    assert_eq!(connection.same_answers(), 0);
    let second = connection.ask_held("feed.page", &feed, wait).unwrap();
    assert_eq!(connection.same_answers(), 1);
    assert_eq!(second, first);

    phone
        .engine
        .lock()
        .unwrap()
        .upsert_activity_bodies(&[(
            "i3".into(),
            1_737_140_000,
            r#"{"id":"i3","type":"Ride","name":"Late loop","moving_time":900}"#.into(),
        )])
        .unwrap();
    let third = connection.ask_held("feed.page", &feed, wait).unwrap();
    assert_eq!(connection.same_answers(), 1);
    assert_eq!(third["matchedCount"], 3);
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_paired_client_reconnects_in_the_room_its_secret_names_with_no_invitation() {
    let (phone, mut relay, saved) = paired();
    let invitation_room = relay.rooms[0].clone();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));

    let (mut connection, hello) =
        reconnect(&mut relay, &settings(), &saved).expect("the client reconnects");

    let room = room_for(&saved.secret, &saved.identity.fingerprint(), &saved.phone);
    assert_eq!(relay.rooms, vec![invitation_room, room]);
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    let feed: Value = serde_json::from_str(FEED).unwrap();
    let page = connection
        .ask("feed.page", &feed, Duration::from_secs(10))
        .unwrap();
    let expected = phone.engine_reply(&format!(
        r#"{{"id":1,"method":"feed.page","params":{FEED}}}"#
    ));
    assert_eq!(page, expected["result"]);
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
}

#[test]
fn a_client_holding_the_listeners_address_reconnects_with_a_relay_that_fails_and_reads() {
    let (phone, mut relay, mut saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let listener = listener_for(&phone, &relay, &saved);
    saved.phone_addresses = vec![listener.address()];
    let mut down = Down { calls: 0 };

    let (mut connection, hello) =
        reconnect(&mut down, &settings(), &saved).expect("the client reaches the listener");

    assert_eq!(down.calls, 0);
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    let feed: Value = serde_json::from_str(FEED).unwrap();
    let page = connection
        .ask("feed.page", &feed, Duration::from_secs(10))
        .unwrap();
    let expected = phone.engine_reply(&format!(
        r#"{{"id":1,"method":"feed.page","params":{FEED}}}"#
    ));
    assert_eq!(page, expected["result"]);
    listener.close(DisconnectReason::Disconnected);
}

/// Scenario: a client that was never paired is given the address of the
/// phone's listener, shows its invitation, and the relay is down.
/// Expected behaviour: the first pairing completes over the listener with no
/// relay call, keeps the certificate the phone presented, and the client reads
/// the page the engine answers.
#[test]
fn a_fresh_client_given_the_listeners_address_pairs_with_the_relay_down_and_reads() {
    let phone = Phone::new();
    let certificate = certificate();
    let listener = Listener::open_on_ports(
        loopback(),
        [0],
        certificate.clone(),
        phone.clone(),
        phone.clone(),
        Duration::from_secs(15),
    )
    .expect("the listener binds");
    let mut down = Down { calls: 0 };
    let direct = Settings {
        phone_address: Some(listener.address()),
        ..settings()
    };

    let (saved, mut connection, hello) = pair(&mut down, &direct, now_utc(), |qr| phone.scan(qr))
        .expect("the client pairs over the listener");

    assert_eq!(down.calls, 0);
    assert_eq!(
        saved.phone,
        veloq_link::pairing::fingerprint_of(&certificate.certificate)
    );
    assert_eq!(
        phone.pinned.lock().unwrap().as_slice(),
        [saved.identity.fingerprint()]
    );
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    let feed: Value = serde_json::from_str(FEED).unwrap();
    let page = connection
        .ask("feed.page", &feed, Duration::from_secs(10))
        .unwrap();
    let expected = phone.engine_reply(&format!(
        r#"{{"id":1,"method":"feed.page","params":{FEED}}}"#
    ));
    assert_eq!(page, expected["result"]);
    listener.close(DisconnectReason::Disconnected);
}

/// The address of a path to `phone` that delivers every datagram `carries`
/// takes `one_way` after it was sent, in both directions. Each client address
/// keeps a socket of its own towards the phone, as a translating router does.
fn path_to(phone: SocketAddr, one_way: Duration, carries: fn(&[u8]) -> bool) -> SocketAddr {
    use std::net::UdpSocket;
    type Late = (std::time::Instant, Vec<u8>, Arc<UdpSocket>, SocketAddr);
    let front = Arc::new(UdpSocket::bind((loopback(), 0)).unwrap());
    let address = front.local_addr().unwrap();
    let (send, late) = std::sync::mpsc::channel::<Late>();
    std::thread::spawn(move || {
        for (due, datagram, from, to) in late {
            std::thread::sleep(due.saturating_duration_since(std::time::Instant::now()));
            let _ = from.send_to(&datagram, to);
        }
    });
    std::thread::spawn(move || {
        let mut behind: std::collections::HashMap<SocketAddr, Arc<UdpSocket>> =
            std::collections::HashMap::new();
        let mut buffer = vec![0u8; 2000];
        while let Ok((n, client)) = front.recv_from(&mut buffer) {
            let towards = behind.entry(client).or_insert_with(|| {
                let socket = Arc::new(UdpSocket::bind((loopback(), 0)).unwrap());
                let (back, front, send) = (socket.clone(), front.clone(), send.clone());
                std::thread::spawn(move || {
                    let mut buffer = vec![0u8; 2000];
                    while let Ok((n, _)) = back.recv_from(&mut buffer) {
                        if carries(&buffer[..n]) {
                            let due = std::time::Instant::now() + one_way;
                            let _ = send.send((due, buffer[..n].to_vec(), front.clone(), client));
                        }
                    }
                });
                socket
            });
            if carries(&buffer[..n]) {
                let due = std::time::Instant::now() + one_way;
                let _ = send.send((due, buffer[..n].to_vec(), towards.clone(), phone));
            }
        }
    });
    address
}

/// Scenario: the path to the phone's listener takes 330 ms each way, so setting
/// up the channel takes longer than an attempt waits for a phone that is silent.
/// Expected behaviour: the attempt goes on while the phone is heard from, and
/// the first pairing completes over it and reads.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_direct_pairing_completes_over_a_path_that_delays_every_packet() {
    let phone = Phone::new();
    let listener = Listener::open_on_ports(
        loopback(),
        [0],
        certificate(),
        phone.clone(),
        phone.clone(),
        Duration::from_secs(15),
    )
    .expect("the listener binds");
    let mut down = Down { calls: 0 };
    let slow = Settings {
        phone_address: Some(path_to(
            listener.address(),
            Duration::from_millis(330),
            |_| true,
        )),
        ..settings()
    };

    let (_, mut connection, _) = pair(&mut down, &slow, now_utc(), |qr| phone.scan(qr))
        .expect("the client pairs over the slow path");

    let feed: Value = serde_json::from_str(FEED).unwrap();
    let page = connection
        .ask("feed.page", &feed, Duration::from_secs(10))
        .unwrap();
    assert_eq!(page["cards"].as_array().unwrap().len(), 2);
    listener.close(DisconnectReason::Disconnected);
}

/// Scenario: the phone answers connectivity checks at its address and nothing
/// after them arrives, and then a phone that answers nothing at all.
/// Expected behaviour: the first ends at its limit saying no path opened, the
/// second as silence after the quiet wait, however far off its limit is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_attempt_the_phone_answered_ends_as_no_path_and_a_silent_one_as_silence() {
    let phone = Phone::new();
    let listener = Listener::open_on_ports(
        loopback(),
        [0],
        certificate(),
        phone.clone(),
        phone.clone(),
        Duration::from_secs(15),
    )
    .expect("the listener binds");
    let identity = veloq_link::client::Identity::generate().unwrap();
    let invitation = veloq_link::client::invite(&identity, now_utc(), &["read"]).unwrap();
    phone.scan(&invitation.text);
    let quiet = Duration::from_millis(600);
    let ended = |address, limit| {
        Connection::direct_pairing(&identity, &invitation.secret, address)
            .unwrap()
            .open_while_heard(quiet, limit)
    };

    let checks_only = path_to(listener.address(), Duration::ZERO, |datagram| {
        datagram.first().is_some_and(|byte| *byte < 4)
    });
    assert_eq!(
        ended(checks_only, Duration::from_millis(1_500)),
        Err(Error::NoPath)
    );

    let silent = std::net::UdpSocket::bind((loopback(), 0)).unwrap();
    assert_eq!(
        ended(silent.local_addr().unwrap(), Duration::from_secs(3_600)),
        Err(Error::TimedOut)
    );
    listener.close(DisconnectReason::Disconnected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pairing_no_phone_joins_says_so() {
    let mut down = Down { calls: 0 };
    let failure = pair(&mut down, &settings(), now_utc(), |_| {})
        .err()
        .expect("no phone joined");
    assert_eq!(failure, Error::NeverJoined);
}

/// Scenario: a computer and a phone that each hold two addresses, as with a VPN
/// up beside the network.
/// Expected behaviour: the offer names both of the computer's and the answer
/// both of the phone's, and the connection opens.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_offer_and_its_answer_name_both_addresses_of_each_machine() {
    let (phone, mut relay, saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let both: [IpAddr; 2] = [[127, 0, 0, 1].into(), [127, 0, 0, 2].into()];
    let named = |text: &str| {
        let message: Value = serde_json::from_str(text).unwrap();
        let mut hosts: Vec<IpAddr> = message["sdp"]
            .as_str()
            .unwrap()
            .lines()
            .filter(|line| line.starts_with("a=candidate:") && line.contains("typ host"))
            .map(|line| line.split(' ').nth(4).unwrap().parse().unwrap())
            .collect();
        hosts.sort();
        hosts.dedup();
        hosts
    };

    let (mut connection, offer) = Connection::offer(&saved.identity, &both, None).unwrap();
    let (answer, peer) =
        accept(&offer, relay.certificate.clone(), &both, phone, None).expect("the phone answers");

    assert_eq!(named(&offer), both);
    assert_eq!(named(&answer), both);
    connection
        .accept_answer(&answer, Some(&saved.phone))
        .unwrap();
    connection
        .open(Duration::from_secs(10))
        .expect("a path opens");
    peer.stop(DisconnectReason::Disconnected);
}

/// Scenario: a never-paired client is set to connect directly only and has no
/// address for the phone.
/// Expected behaviour: the pairing fails at once, saying an address is needed,
/// and the relay is never called.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_direct_only_pairing_with_no_address_fails_before_the_relay() {
    let phone = Phone::new();
    let mut down = Down { calls: 0 };
    let only = Settings {
        direct_only: true,
        ..settings()
    };
    let mut shown = false;

    let failure = pair(&mut down, &only, now_utc(), |_| shown = true)
        .err()
        .expect("no address is known");

    assert!(matches!(failure, Error::Setup(_)), "{failure}");
    assert!(!shown, "no invitation is shown that cannot be answered");
    assert_eq!(down.calls, 0);
    drop(phone);
}

#[test]
fn direct_only_with_no_listener_open_fails_naming_the_address_and_never_calls_the_relay() {
    let (_phone, mut relay, mut saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let silent = std::net::UdpSocket::bind(loopback().to_string() + ":0").unwrap();
    let address = silent.local_addr().unwrap();
    saved.phone_addresses = vec![address];
    let mut down = Down { calls: 0 };
    let only = Settings {
        direct_only: true,
        direct_wait: Duration::from_millis(300),
        ..settings()
    };

    let failure = reconnect(&mut down, &only, &saved)
        .err()
        .expect("no phone answers");

    assert_eq!(failure, Error::Unreachable(address));
    assert!(failure.to_string().contains(&address.to_string()));
    assert_eq!(down.calls, 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_address_a_hello_names_is_kept_in_the_pairing() {
    let phone = Phone::new();
    let address: SocketAddr = "192.0.2.9:29170".parse().unwrap();
    *phone.hello_direct.lock().unwrap() = Some(address);
    let mut relay = in_process(&phone);
    let (mut saved, connection, hello) =
        pair(&mut relay, &settings(), now_utc(), |qr| phone.scan(qr)).expect("the client pairs");
    assert_eq!(hello.direct, Some(address));
    assert_eq!(saved.phone_addresses, [address]);
    drop(connection);

    let other: SocketAddr = "192.0.2.20:29171".parse().unwrap();
    let mut named = hello.clone();
    named.direct = Some(other);
    assert!(saved.keep(&named));
    assert_eq!(saved.phone_addresses, [other, address]);
    assert!(!saved.keep(&named));
    let vpn: SocketAddr = "203.0.113.4:29171".parse().unwrap();
    named.direct_others = vec![vpn];
    assert!(saved.keep(&named));
    assert_eq!(saved.phone_addresses, [other, vpn, address]);
    assert!(!saved.keep(&named), "the same hello again changes nothing");
    named.direct_others.clear();
    named.direct = None;
    assert!(
        !saved.keep(&named),
        "a hello naming none keeps what was kept"
    );
    assert_eq!(saved.phone_addresses, [other, vpn, address]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_kept_address_that_no_longer_answers_falls_back_to_the_relay() {
    let (_phone, mut relay, mut saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let silent = std::net::UdpSocket::bind(loopback().to_string() + ":0").unwrap();
    saved.phone_addresses = vec![silent.local_addr().unwrap()];

    let (_, hello) = reconnect(&mut relay, &settings(), &saved).expect("the relay answers");

    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    assert_eq!(relay.rooms.len(), 2);
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_configured_phone_address_overrides_the_kept_one() {
    let (phone, mut relay, mut saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let listener = listener_for(&phone, &relay, &saved);
    let silent = std::net::UdpSocket::bind(loopback().to_string() + ":0").unwrap();
    saved.phone_addresses = vec![silent.local_addr().unwrap()];
    let set = Settings {
        phone_address: Some(listener.address()),
        direct_only: true,
        ..settings()
    };
    let mut down = Down { calls: 0 };

    let (_, hello) = reconnect(&mut down, &set, &saved).expect("the configured address answers");

    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    assert_eq!(down.calls, 0);
    listener.close(DisconnectReason::Disconnected);
}

/// Scenario: the client's offered addresses are a network address this computer
/// does not hold, and the phone's listener is on loopback. The address is first
/// given, then only kept in the pairing.
/// Expected behaviour: a direct attempt binds the address that routes to loopback,
/// so the phone answers with no relay call in either case.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_loopback_listener_answers_when_the_offered_address_is_not_held() {
    let (phone, mut relay, mut saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let listener = listener_for(&phone, &relay, &saved);
    let mut down = Down { calls: 0 };

    let given = Settings {
        addresses: || vec!["192.0.2.1".parse().unwrap()],
        phone_address: Some(listener.address()),
        ..settings()
    };
    let (_, hello) = reconnect(&mut down, &given, &saved).expect("the given address answers");
    assert!(hello.methods.iter().any(|name| name == "feed.page"));

    saved.phone_addresses = vec![listener.address()];
    let kept = Settings {
        addresses: || vec!["192.0.2.1".parse().unwrap()],
        ..settings()
    };
    let (_, hello) = reconnect(&mut down, &kept, &saved).expect("the kept address answers");
    assert!(hello.methods.iter().any(|name| name == "feed.page"));

    assert_eq!(down.calls, 0);
    listener.close(DisconnectReason::Disconnected);
}

/// Scenario: a never-paired client's offered addresses are a network address this
/// computer does not hold, and it is given the phone's loopback listener.
/// Expected behaviour: the pairing completes over the listener with no relay
/// call, and the phone pins the client.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fresh_client_pairs_over_a_loopback_listener_when_the_offered_address_is_not_held() {
    let phone = Phone::new();
    let certificate = certificate();
    let listener = Listener::open_on_ports(
        loopback(),
        [0],
        certificate.clone(),
        phone.clone(),
        phone.clone(),
        Duration::from_secs(15),
    )
    .expect("the listener binds");
    let mut down = Down { calls: 0 };
    let direct = Settings {
        addresses: || vec!["192.0.2.1".parse().unwrap()],
        phone_address: Some(listener.address()),
        ..settings()
    };

    let (saved, connection, hello) = pair(&mut down, &direct, now_utc(), |qr| phone.scan(qr))
        .expect("the client pairs over the listener");

    assert_eq!(down.calls, 0);
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    assert_eq!(
        phone.pinned.lock().unwrap().as_slice(),
        [saved.identity.fingerprint()]
    );
    drop(connection);
    listener.close(DisconnectReason::Disconnected);
}

fn announced(fingerprint: &str, address: SocketAddr) -> veloq_link::discovery::Phone {
    veloq_link::discovery::Phone {
        addresses: vec![address.ip()],
        port: address.port(),
        protocol: crate::remote::protocol::PROTOCOL_VERSION,
        fingerprint: veloq_link::discovery::fingerprint_tag(fingerprint),
    }
}

fn looking() -> Settings {
    Settings {
        direct_wait: Duration::from_millis(300),
        discover_wait: Duration::from_secs(1),
        ..settings()
    }
}

/// Scenario: the kept address is dead and the phone announces itself on the
/// network under the pinned fingerprint.
/// Expected behaviour: the connection opens at the announced address with no
/// relay call, and that address is kept first, ahead of the dead one.
#[test]
fn a_dead_kept_address_and_a_phone_found_by_browse_connect_with_no_relay_call() {
    let (phone, mut relay, mut saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let listener = listener_for(&phone, &relay, &saved);
    let silent = std::net::UdpSocket::bind(loopback().to_string() + ":0").unwrap();
    let dead = silent.local_addr().unwrap();
    saved.phone_addresses = vec![dead];
    let mut down = Down { calls: 0 };
    let found = announced(&saved.phone, listener.address());

    let (_, hello) = reconnect_kept(&mut down, &looking(), &mut saved, &mut |_| {
        vec![found.clone()]
    })
    .expect("the announced phone answers");

    assert_eq!(down.calls, 0);
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    assert_eq!(saved.phone_addresses, [listener.address(), dead]);
    listener.close(DisconnectReason::Disconnected);
}

/// Scenario: browse finds a phone whose tag is not the pinned fingerprint's.
/// Expected behaviour: it is never dialled, and the relay is called once.
#[test]
fn a_phone_found_by_browse_under_another_fingerprint_is_never_dialled() {
    let (_phone, mut relay, mut saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let stranger = std::net::UdpSocket::bind(loopback().to_string() + ":0").unwrap();
    stranger.set_nonblocking(true).unwrap();
    let found = announced("sha-256 00:11", stranger.local_addr().unwrap());
    let mut down = Down { calls: 0 };

    let failure = reconnect_kept(&mut down, &looking(), &mut saved, &mut |_| {
        vec![found.clone()]
    })
    .err()
    .expect("only the relay is left, and it is down");

    assert_eq!(failure, Error::NeverJoined);
    assert_eq!(down.calls, 1);
    let mut buffer = [0_u8; 64];
    let heard = stranger.recv_from(&mut buffer).err().map(|e| e.kind());
    assert_eq!(heard, Some(std::io::ErrorKind::WouldBlock));
}

#[test]
fn with_every_local_address_dead_the_relay_is_called_once_and_direct_only_never_calls_it() {
    let (_phone, mut relay, mut saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let silent = std::net::UdpSocket::bind(loopback().to_string() + ":0").unwrap();
    saved.phone_addresses = vec![silent.local_addr().unwrap()];
    let mut down = Down { calls: 0 };

    let _ = reconnect_kept(&mut down, &looking(), &mut saved, &mut |_| Vec::new());
    assert_eq!(down.calls, 1);

    let only = Settings {
        direct_only: true,
        ..looking()
    };
    let _ = reconnect_kept(&mut down, &only, &mut saved, &mut |_| Vec::new());
    assert_eq!(down.calls, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn kept_addresses_are_newest_first_capped_at_five_and_an_old_pairing_file_still_reads() {
    let (_phone, _relay, mut saved) = paired();
    let addresses: Vec<SocketAddr> = (1..=7)
        .map(|n| format!("192.0.2.{n}:29170").parse().unwrap())
        .collect();
    for address in &addresses {
        assert!(saved.remember(*address));
    }
    assert!(!saved.remember(addresses[6]));
    let newest_first: Vec<SocketAddr> = addresses.iter().rev().take(5).copied().collect();
    assert_eq!(saved.phone_addresses, newest_first);
    assert!(saved.remember(addresses[4]));
    assert_eq!(saved.phone_addresses[0], addresses[4]);
    assert_eq!(saved.phone_addresses.len(), 5);

    let dir = std::env::temp_dir().join(format!("veloq-saved-{}", std::process::id()));
    let path = dir.join("pairing.json");
    saved.save(&path).unwrap();
    let again = Saved::load(&path).unwrap().unwrap();
    assert_eq!(again.phone_addresses, saved.phone_addresses);

    let mut old: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    old.as_object_mut().unwrap().remove("phoneAddresses");
    old["phoneAddress"] = json!("198.51.100.4:29170");
    std::fs::write(&path, old.to_string()).unwrap();
    let upgraded = Saved::load(&path).unwrap().unwrap();
    assert_eq!(
        upgraded.phone_addresses,
        ["198.51.100.4:29170".parse::<SocketAddr>().unwrap()]
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn more_asks_than_the_phone_allows_in_flight_all_answer() {
    let (_phone, mut relay, saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let (mut connection, _) = reconnect(&mut relay, &settings(), &saved).unwrap();

    let asks: Vec<(&str, Value)> = (0..40).map(|_| ("feed.filterBounds", json!({}))).collect();
    let answers = connection
        .ask_all(&asks, Duration::from_secs(20))
        .expect("sent");

    assert_eq!(answers.len(), 40);
    assert!(answers.iter().all(|answer| answer.is_ok()), "{answers:?}");
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_phone_that_ends_the_connection_tells_the_client_why() {
    let (_phone, mut relay, saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let (mut connection, _) = reconnect(&mut relay, &settings(), &saved).unwrap();

    relay
        .peers
        .pop()
        .unwrap()
        .stop(DisconnectReason::Background);
    let lost = connection.ask("feed.filterBounds", &json!({}), Duration::from_secs(10));

    assert_eq!(lost, Err(Error::Lost(Some(Farewell::Background))));
}

/// The phone's side of a relay it was told about: it joins the room the
/// invitation names at the relay the invitation names, answers the offer that
/// arrives and keeps the connection open.
fn phone_at_invited_relay(phone: &Arc<Phone>, qr: &str) -> std::thread::JoinHandle<Peer> {
    let invitation = Invitation::parse(qr, now_utc()).expect("a readable invitation");
    let relay = invitation.relay.expect("the invitation names a relay");
    let url = format!("{relay}{}", invitation.room);
    let phone = phone.clone();
    std::thread::spawn(move || {
        let (mut socket, _) = tungstenite::connect(url).expect("the phone reaches the relay");
        loop {
            let text = socket
                .read()
                .expect("the relay stays open")
                .into_text()
                .unwrap();
            let message: Value = serde_json::from_str(text.as_str()).unwrap();
            if message["type"] != "offer" {
                continue;
            }
            let (answer, peer) = accept(
                text.as_str(),
                certificate(),
                &[loopback()],
                phone.clone(),
                None,
            )
            .expect("the phone answers");
            socket.send(tungstenite::Message::text(answer)).unwrap();
            return peer;
        }
    })
}

/// Scenario: an athlete runs a relay of their own on loopback and the client
/// names it. The invitation carries its address to the phone.
/// Expected behaviour: the phone joins that relay, not the default, and the
/// client pairs and reads the page the engine answers.
#[test]
fn a_client_and_a_phone_link_through_a_relay_the_invitation_names() {
    let relay = veloq_link::relay::serve(std::net::TcpListener::bind("127.0.0.1:0").unwrap())
        .expect("the relay serves");
    let base = format!("ws://{}{}", relay.address, veloq_link::relay::PATH);
    let endpoints = Endpoints::checked(Some(&base), None).unwrap();
    let phone = Phone::new();
    let joined = Mutex::new(None);
    let mut route = veloq_link_client::ws::WsRelay {
        base: endpoints.relay_base().to_owned(),
    };
    let settings = Settings {
        endpoints: endpoints.clone(),
        ..settings()
    };

    let (_, mut connection, _) = pair(&mut route, &settings, now_utc(), |qr| {
        let parsed: Value = serde_json::from_str(qr).unwrap();
        assert_eq!(parsed["v"], 3);
        assert_eq!(parsed["relay"], base.as_str());
        phone.scan(qr);
        *joined.lock().unwrap() = Some(phone_at_invited_relay(&phone, qr));
    })
    .expect("the client pairs through its own relay");

    let feed: Value = serde_json::from_str(FEED).unwrap();
    let library = read_library(&mut connection, &feed, NOW_WALL, Duration::from_secs(10))
        .expect("the library reads");
    let expected = phone.engine_reply(&format!(
        r#"{{"id":1,"method":"feed.page","params":{FEED}}}"#
    ));
    assert_eq!(library.page, expected["result"]);
    joined
        .lock()
        .unwrap()
        .take()
        .unwrap()
        .join()
        .unwrap()
        .stop(DisconnectReason::Disconnected);
}

#[test]
fn an_invitation_naming_no_endpoints_is_the_second_version_and_names_neither() {
    let identity = veloq_link::client::Identity::generate().unwrap();
    let text = veloq_link::client::invite(&identity, now_utc(), &["read"])
        .unwrap()
        .text;
    let parsed: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(parsed["v"], 2);
    assert!(parsed.get("relay").is_none() && parsed.get("stun").is_none());
    let invitation = Invitation::parse(&text, now_utc()).unwrap();
    assert_eq!((invitation.relay, invitation.stun), (None, None));
}

/// A relay that answers is told apart from a port nothing listens on and from
/// one that accepts and then says nothing, which the limit ends.
#[test]
fn a_relay_probe_reports_answered_only_for_a_relay_that_takes_the_socket() {
    let listen = || std::net::TcpListener::bind("127.0.0.1:0").expect("a loopback port");
    let relay = veloq_link::relay::serve(listen()).expect("a relay");
    let silent = listen();
    let closed = listen().local_addr().unwrap();
    let probe = |address: SocketAddr| {
        crate::runtime::ASYNC_RUNTIME.block_on(crate::remote::relay_probe::answers(
            &format!("ws://{address}/link/"),
            Duration::from_millis(500),
        ))
    };

    assert!(probe(relay.address));
    assert!(!probe(silent.local_addr().unwrap()));
    assert!(!probe(closed));
}
