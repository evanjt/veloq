//! Scenario: a linked client reaches the phone's listener with no offer, over
//! loopback, using the link crate's client and the credentials both ends derive.
//!
//! Expected behaviour: only a check under a live link's credentials, from the
//! certificate that link pinned, becomes a connection; every other datagram is
//! met with silence.

use super::*;
use std::sync::atomic::{AtomicBool, AtomicUsize};
use str0m::change::SdpAnswer;
use veloq_link::client::{Connection, Error, Identity};
use veloq_link::pairing::{direct_credentials, direct_description, fingerprint_of};
use veloq_link::request::Farewell;

const SECRET: [u8; 32] = [7; 32];
const WAIT: Duration = Duration::from_secs(10);

/// The phone's side: a certificate, the clients it has linked under one
/// secret, and a count of what its gate was asked.
struct Phone {
    cert: DtlsCert,
    fingerprint: String,
    linked: Mutex<Vec<String>>,
    connected: AtomicUsize,
    /// The route each connection came up by.
    routes: Mutex<Vec<Route>>,
    answered: AtomicUsize,
    ended: Mutex<Vec<Option<DisconnectReason>>>,
}

impl Phone {
    fn new() -> Arc<Self> {
        crate::remote::install_crypto();
        let cert = str0m::crypto::from_feature_flags()
            .dtls_provider
            .generate_certificate()
            .expect("a certificate");
        Arc::new(Self {
            fingerprint: fingerprint_of(&cert.certificate),
            cert,
            linked: Mutex::new(Vec::new()),
            connected: AtomicUsize::new(0),
            routes: Mutex::new(Vec::new()),
            answered: AtomicUsize::new(0),
            ended: Mutex::new(Vec::new()),
        })
    }

    fn link(&self, client: &Identity) {
        self.linked.lock().unwrap().push(client.fingerprint());
    }

    fn unlink(&self, client: &Identity) {
        self.linked
            .lock()
            .unwrap()
            .retain(|linked| *linked != client.fingerprint());
    }

    fn listen(self: &Arc<Self>) -> Listener {
        self.listen_for(Duration::from_secs(15))
    }

    fn listen_for(self: &Arc<Self>, setup: Duration) -> Listener {
        Listener::open_on_ports(
            "127.0.0.1".parse().unwrap(),
            [0],
            self.cert.clone(),
            self.clone(),
            self.clone(),
            setup,
        )
        .expect("the listener binds")
    }
}

impl Gate for Phone {
    fn is_pinned(&self, fingerprint: &str) -> bool {
        self.linked.lock().unwrap().iter().any(|f| f == fingerprint)
    }

    fn answer(&self, _presented: &str, _local: &str, request: &str) -> String {
        self.answered.fetch_add(1, Ordering::SeqCst);
        let parsed: serde_json::Value = serde_json::from_str(request).unwrap_or_default();
        serde_json::json!({ "id": parsed["id"], "result": "read" }).to_string()
    }

    fn connected(&self, _: u32, _: &str, _: Option<SocketAddr>, _: SocketAddr, route: Route) {
        self.connected.fetch_add(1, Ordering::SeqCst);
        self.routes.lock().unwrap().push(route);
    }

    fn disconnected(&self, _: u32, _: &str, reason: Option<DisconnectReason>) {
        self.ended.lock().unwrap().push(reason);
    }

    fn changed(&self) -> Option<u64> {
        None
    }
}

impl DirectLinks for Phone {
    fn live(&self) -> Vec<DirectLink> {
        self.linked
            .lock()
            .unwrap()
            .iter()
            .map(|client| DirectLink {
                client: client.clone(),
                credentials: direct_credentials(&SECRET, client, &self.fingerprint),
                presented: None,
            })
            .collect()
    }
}

/// The description a client sets as the phone's answer, under the `mid` its own
/// offer named.
fn answer_for(offer: &str, description: &str) -> String {
    let offer: serde_json::Value = serde_json::from_str(offer).unwrap();
    let sdp = offer["sdp"].as_str().unwrap();
    let mid = sdp
        .lines()
        .find_map(|line| line.strip_prefix("a=mid:"))
        .unwrap()
        .trim();
    let description = description
        .replace("a=mid:0", &format!("a=mid:{mid}"))
        .replace("BUNDLE 0", &format!("BUNDLE {mid}"));
    let answer = SdpAnswer::from_sdp_string(&description).expect("a readable description");
    serde_json::to_string(&answer).unwrap()
}

/// A client offering and taking the description the phone's address and the
/// credentials give as the answer, with nothing travelling between.
fn dial(
    identity: &Identity,
    phone: &str,
    address: SocketAddr,
    secret: &[u8],
    wait: Duration,
) -> Result<Connection, Error> {
    let (mut connection, offer) =
        Connection::offer(identity, &["127.0.0.1".parse().unwrap()], None)?;
    let credentials = direct_credentials(secret, &identity.fingerprint(), phone);
    let description = direct_description(&credentials, phone, address);
    connection.accept_answer(&answer_for(&offer, &description), Some(phone))?;
    connection.open(wait)?;
    Ok(connection)
}

/// A client that has sent its first check and then stops, so its setup stays
/// pending on the phone. Dropping the returned socket ends it.
fn abandoned_setup(phone: &Phone, client: &Identity, listener: &Listener) -> UdpSocket {
    let (certificate, private_key) = client.to_der();
    let cert = DtlsCert {
        certificate: certificate.to_vec(),
        private_key: private_key.to_vec(),
    };
    let socket = UdpSocket::bind("127.0.0.1:0").unwrap();
    let mut rtc = str0m::RtcConfig::new()
        .set_dtls_cert(cert)
        .build(Instant::now());
    rtc.add_local_candidate(str0m::Candidate::host(socket.local_addr().unwrap(), "udp").unwrap());
    let mut change = rtc.sdp_api();
    change.add_channel("veloq".into());
    let (offer, pending) = change.apply().expect("an offer");
    let credentials = direct_credentials(&SECRET, &client.fingerprint(), &phone.fingerprint);
    let description = direct_description(&credentials, &phone.fingerprint, listener.address());
    let answer = answer_for(&serde_json::to_string(&offer).unwrap(), &description);
    rtc.sdp_api()
        .accept_answer(pending, serde_json::from_str(&answer).unwrap())
        .unwrap();
    let mut ticks = 0;
    loop {
        match rtc.poll_output().unwrap() {
            str0m::Output::Transmit(check) => {
                socket.send_to(&check.contents, check.destination).unwrap();
                break;
            }
            str0m::Output::Timeout(_) => {
                ticks += 1;
                assert!(ticks < 100, "the client sent no check");
                std::thread::sleep(Duration::from_millis(5));
                rtc.handle_input(Input::Timeout(Instant::now())).unwrap();
            }
            str0m::Output::Event(_) => {}
        }
    }
    let until = Instant::now() + Duration::from_secs(2);
    while listener.table.lock().unwrap().is_empty() {
        assert!(
            Instant::now() < until,
            "the phone held no setup for the check"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    socket
}

fn read(connection: &mut Connection) -> Result<serde_json::Value, Error> {
    connection.ask("feed.page", &serde_json::json!({}), WAIT)
}

#[test]
fn a_linked_client_connects_to_the_open_listener_with_no_offer_and_reads() {
    let phone = Phone::new();
    let client = Identity::generate().unwrap();
    phone.link(&client);
    let listener = phone.listen();

    let mut connection = dial(
        &client,
        &phone.fingerprint,
        listener.address(),
        &SECRET,
        WAIT,
    )
    .expect("the client connects with no offer passed to the phone");

    assert_eq!(read(&mut connection).unwrap(), "read");
    assert_eq!(phone.connected.load(Ordering::SeqCst), 1);
    assert_eq!(*phone.routes.lock().unwrap(), [Route::Direct]);
    assert_eq!(phone.answered.load(Ordering::SeqCst), 1);
    listener.close(DisconnectReason::Disconnected);
}

#[test]
fn the_right_secret_with_another_certificate_opens_no_channel_and_asks_nothing() {
    let phone = Phone::new();
    let client = Identity::generate().unwrap();
    let impostor = Identity::generate().unwrap();
    phone.link(&client);
    let listener = phone.listen();

    // The impostor knows the secret and the linked client's fingerprint, so it
    // derives that link's credentials, and presents a certificate of its own.
    let (mut connection, offer) =
        Connection::offer(&impostor, &["127.0.0.1".parse().unwrap()], None).unwrap();
    let credentials = direct_credentials(&SECRET, &client.fingerprint(), &phone.fingerprint);
    let description = direct_description(&credentials, &phone.fingerprint, listener.address());
    connection
        .accept_answer(&answer_for(&offer, &description), Some(&phone.fingerprint))
        .unwrap();
    let opened = connection.open(Duration::from_millis(400));

    assert!(opened.is_err(), "no channel opens for another certificate");
    assert_eq!(phone.answered.load(Ordering::SeqCst), 0);
    assert_eq!(phone.connected.load(Ordering::SeqCst), 0);
    listener.close(DisconnectReason::Disconnected);
}

#[test]
fn closing_ends_the_connection_with_the_reason_and_frees_the_port() {
    let phone = Phone::new();
    let client = Identity::generate().unwrap();
    phone.link(&client);
    let listener = phone.listen();
    let address = listener.address();
    let mut connection = dial(&client, &phone.fingerprint, address, &SECRET, WAIT).unwrap();

    listener.close(DisconnectReason::Background);

    UdpSocket::bind(address).expect("the port binds again once the listener is closed");
    assert_eq!(
        read(&mut connection),
        Err(Error::Lost(Some(Farewell::Background)))
    );
    assert_eq!(
        *phone.ended.lock().unwrap(),
        vec![Some(DisconnectReason::Background)]
    );
}

#[test]
fn closing_frees_the_port_while_another_socket_keeps_taking_the_direct_range() {
    let _serial = crate::test_globals::serial_global_state();
    let phone = Phone::new();
    let client = Identity::generate().unwrap();
    phone.link(&client);
    let listener = phone.listen();
    let address = listener.address();
    let mut connection = dial(&client, &phone.fingerprint, address, &SECRET, WAIT).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let racer = {
        let stop = Arc::clone(&stop);
        std::thread::spawn(move || {
            let mut held = None;
            while held.is_none() && !stop.load(Ordering::Acquire) {
                held = UdpSocket::bind(("127.0.0.1", DIRECT_PORT)).ok();
            }
            while !stop.load(Ordering::Acquire) {
                std::thread::yield_now();
            }
            held
        })
    };

    listener.close(DisconnectReason::Background);

    let rebound = UdpSocket::bind(address);
    stop.store(true, Ordering::Release);
    racer.join().unwrap();
    rebound.expect("the port binds again once the listener is closed");
    assert_eq!(
        read(&mut connection),
        Err(Error::Lost(Some(Farewell::Background)))
    );
}

#[test]
fn taking_a_clients_connections_ends_only_that_client() {
    let phone = Phone::new();
    let (first, second) = (Identity::generate().unwrap(), Identity::generate().unwrap());
    phone.link(&first);
    phone.link(&second);
    let listener = phone.listen();
    let address = listener.address();
    let mut kept = dial(&second, &phone.fingerprint, address, &SECRET, WAIT).unwrap();
    let mut ended = dial(&first, &phone.fingerprint, address, &SECRET, WAIT).unwrap();

    for peer in listener.take(Some(&first.fingerprint())) {
        peer.stop(DisconnectReason::Removed);
    }

    assert_eq!(read(&mut ended), Err(Error::Lost(Some(Farewell::Removed))));
    assert_eq!(read(&mut kept).unwrap(), "read");
    listener.close(DisconnectReason::Disconnected);
}

/// A binding request naming `to` and `from`, with whatever attributes follow.
fn check(to: &str, from: &str, rest: &[u8]) -> Vec<u8> {
    let name = format!("{to}:{from}");
    let mut body = vec![0x00, 0x06];
    body.extend_from_slice(&(name.len() as u16).to_be_bytes());
    body.extend_from_slice(name.as_bytes());
    body.resize(body.len().div_ceil(4) * 4, 0);
    body.extend_from_slice(rest);
    let mut datagram = vec![0x00, 0x01];
    datagram.extend_from_slice(&(body.len() as u16).to_be_bytes());
    datagram.extend_from_slice(&[0x21, 0x12, 0xA4, 0x42]);
    datagram.extend_from_slice(&[9; 12]);
    datagram.extend_from_slice(&body);
    datagram
}

#[test]
fn a_binding_request_names_its_two_fragments() {
    let datagram = check("phonefrag", "clientfrag", &[]);
    assert_eq!(named_by_check(&datagram), Some(("phonefrag", "clientfrag")));
    assert_eq!(named_by_check(&datagram[..19]), None);
    assert_eq!(named_by_check(&[]), None);
    let mut data = datagram.clone();
    data[0] = 0x01;
    assert_eq!(named_by_check(&data), None, "only a request names a link");
    let mut cookie = datagram;
    cookie[4] = 0;
    assert_eq!(named_by_check(&cookie), None);
}

/// Whether anything comes back within `wait` of `datagram` sent from `sender`.
fn replies_to(sender: &UdpSocket, address: SocketAddr, datagram: &[u8], wait: Duration) -> bool {
    sender.set_read_timeout(Some(wait)).unwrap();
    sender.send_to(datagram, address).unwrap();
    sender.recv_from(&mut [0u8; 2000]).is_ok()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stranger_datagram_of_each_kind_gets_no_reply() {
    let phone = Phone::new();
    let client = Identity::generate().unwrap();
    phone.link(&client);
    let listener = phone.listen();
    let ufrag = direct_credentials(&SECRET, &client.fingerprint(), &phone.fingerprint).ufrag;
    let integrity = [0x00, 0x08, 0x00, 0x14].iter().chain(&[5u8; 20]).copied();
    let cases: Vec<(&str, Vec<u8>)> = vec![
        ("empty", Vec::new()),
        (
            "random bytes",
            (0..200u32).map(|n| (n * 7 % 251) as u8).collect(),
        ),
        ("no username", {
            let mut bare = check("x", "y", &[]);
            bare.truncate(20);
            bare[2..4].copy_from_slice(&[0, 0]);
            bare
        }),
        ("another username", check("someoneelse", "abcd", &[])),
        ("right username, no integrity", check(&ufrag, "abcd", &[])),
        (
            "right username, wrong integrity",
            check(&ufrag, "abcd", &integrity.collect::<Vec<u8>>()),
        ),
        ("handshake shape", {
            let mut hello = vec![22, 254, 253];
            hello.extend_from_slice(&[3; 120]);
            hello
        }),
    ];

    let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
    for (name, datagram) in cases {
        assert!(
            !replies_to(
                &sender,
                listener.address(),
                &datagram,
                Duration::from_millis(400)
            ),
            "{name} got a reply"
        );
    }
    assert!(listener.take(None).is_empty(), "no state was kept");
    listener.close(DisconnectReason::Disconnected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_check_under_an_unlinked_clients_credentials_gets_no_connection() {
    let phone = Phone::new();
    let client = Identity::generate().unwrap();
    phone.link(&client);
    let listener = phone.listen();
    phone.unlink(&client);

    let opened = dial(
        &client,
        &phone.fingerprint,
        listener.address(),
        &SECRET,
        Duration::from_secs(3),
    );

    assert!(
        opened.is_err(),
        "a client that is no longer linked is a stranger"
    );
    assert_eq!(phone.connected.load(Ordering::SeqCst), 0);
    assert!(listener.take(None).is_empty());
    listener.close(DisconnectReason::Disconnected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_check_from_one_link_replaces_its_pending_setup() {
    let phone = Phone::new();
    let client = Identity::generate().unwrap();
    phone.link(&client);
    let listener = phone.listen();
    let _abandoned = abandoned_setup(&phone, &client, &listener);
    assert!(listener.table.lock().unwrap()[0].peer.is_pending());

    let mut second = dial(
        &client,
        &phone.fingerprint,
        listener.address(),
        &SECRET,
        WAIT,
    )
    .unwrap();

    assert_eq!(read(&mut second).unwrap(), "read");
    assert_eq!(
        phone.connected.load(Ordering::SeqCst),
        1,
        "the replaced setup never came up"
    );
    assert_eq!(listener.table.lock().unwrap().len(), 1);
    listener.close(DisconnectReason::Disconnected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_setup_that_never_completes_ends_at_the_setup_deadline() {
    let phone = Phone::new();
    let client = Identity::generate().unwrap();
    phone.link(&client);
    let listener = phone.listen_for(Duration::from_millis(500));
    let abandoned = abandoned_setup(&phone, &client, &listener);
    drop(abandoned);

    let until = Instant::now() + Duration::from_secs(5);
    while !listener.table.lock().unwrap().is_empty() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(50));
    }

    assert!(listener.table.lock().unwrap().is_empty());
    listener.close(DisconnectReason::Disconnected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_links_are_up_together_and_each_reads() {
    let phone = Phone::new();
    let (first, second) = (Identity::generate().unwrap(), Identity::generate().unwrap());
    phone.link(&first);
    phone.link(&second);
    let listener = phone.listen();

    let mut one = dial(
        &first,
        &phone.fingerprint,
        listener.address(),
        &SECRET,
        WAIT,
    )
    .unwrap();
    let mut two = dial(
        &second,
        &phone.fingerprint,
        listener.address(),
        &SECRET,
        WAIT,
    )
    .unwrap();

    assert_eq!(read(&mut one).unwrap(), "read");
    assert_eq!(read(&mut two).unwrap(), "read");
    assert_eq!(phone.connected.load(Ordering::SeqCst), 2);
    listener.close(DisconnectReason::Disconnected);
}

mod engine {
    //! The listener as the engine opens it: its own certificate, the links in
    //! its library, and its own gate.

    use super::*;
    use crate::persistence::linked_devices;
    use crate::remote::service::{
        certificate, direct_address, direct_announcement, direct_listen_on, disconnect, now,
        set_in_front,
    };
    use serde_json::{Value, json};
    use veloq_link::request::hello_params;

    fn loopback() -> Result<Vec<IpAddr>, String> {
        Ok(vec!["127.0.0.1".parse().unwrap()])
    }

    /// A fresh library with the clients linked under the shared secret, and the
    /// app in front. Returns the phone's fingerprint and each client's row id.
    fn library(dir: &tempfile::TempDir, clients: &[&Identity]) -> (String, Vec<String>) {
        let path = dir.path().join("direct.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        set_in_front(true);
        let ids = crate::error::with_engine(|engine| {
            clients
                .iter()
                .map(|client| {
                    linked_devices::add(
                        &engine.db,
                        "Laptop",
                        &client.fingerprint(),
                        Some(&SECRET),
                        now(),
                    )
                    .unwrap()
                })
                .collect()
        })
        .unwrap();
        let phone = fingerprint_of(&certificate().unwrap().certificate);
        (phone, ids)
    }

    fn feed(connection: &mut Connection) -> bool {
        connection
            .ask("feed.filterBounds", &json!({}), WAIT)
            .is_ok()
    }

    #[test]
    fn a_linked_client_reaches_the_engines_listener_and_the_hello_names_its_address() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, ids) = library(&dir, &[&client]);

        let address = direct_listen_on(true, loopback).expect("the listener opens");
        let mut connection = dial(&client, &phone, address, &SECRET, WAIT)
            .expect("the client connects with no offer passed to accept_offer");
        let hello = connection
            .ask_pairing("link.hello", &hello_params("test", "1"), WAIT)
            .expect("the hello answers");

        assert_eq!(hello["direct"]["address"], "127.0.0.1");
        assert_eq!(hello["direct"]["port"], address.port());
        assert_eq!(direct_address(), Some(address));
        let written = crate::error::with_engine(|engine| {
            linked_devices::recent_connections(&engine.db, &ids[0], 5).unwrap()
        })
        .unwrap();
        assert_eq!(
            written.len(),
            1,
            "the connection is written to the link's history"
        );
        assert_eq!(written[0].remote_address, "127.0.0.1");
        assert!(feed(&mut connection));
        direct_listen_on(false, loopback);
        assert_eq!(direct_address(), None);
    }

    fn set_direct_setting(value: &str) {
        crate::error::with_engine(|engine| {
            engine.set_setting("link_direct", value).unwrap();
        })
        .unwrap();
    }

    /// Scenario: a fresh install, the app in front, the setting never written.
    /// Expected behaviour: with no link and no pairing nothing is bound or
    /// announced; a pairing opens the listener and the last link going closes it.
    #[test]
    fn an_unset_setting_opens_the_listener_only_while_a_link_is_live_or_a_pairing_is_pending() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (_, ids) = library(&dir, &[]);

        assert_eq!(direct_listen_on(true, loopback), None);
        assert_eq!(direct_address(), None);
        assert_eq!(direct_announcement(), None);

        scanned(&client);
        assert!(direct_listen_on(true, loopback).is_some());
        assert!(direct_announcement().is_some());
        crate::remote::service::cancel_pairing();
        assert_eq!(direct_listen_on(true, loopback), None);
        assert_eq!(direct_announcement(), None);

        let linked = crate::error::with_engine(|engine| {
            linked_devices::add(
                &engine.db,
                "Laptop",
                &client.fingerprint(),
                Some(&SECRET),
                now(),
            )
            .unwrap()
        })
        .unwrap();
        assert!(direct_listen_on(true, loopback).is_some());
        crate::error::with_engine(|engine| {
            linked_devices::remove(&engine.db, &linked).unwrap();
        })
        .unwrap();
        assert_eq!(direct_listen_on(true, loopback), None);
        assert_eq!(direct_address(), None);
        drop(ids);
    }

    #[test]
    fn an_explicit_off_keeps_the_listener_closed_with_a_live_link() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        library(&dir, &[&client]);
        set_direct_setting("0");

        assert_eq!(direct_listen_on(true, loopback), None);
        assert_eq!(direct_address(), None);
        set_direct_setting("1");
        assert!(direct_listen_on(true, loopback).is_some());
        direct_listen_on(false, loopback);
    }

    #[test]
    fn the_announcement_names_the_open_listeners_port_and_the_phones_tag() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&client]);
        assert_eq!(
            direct_announcement(),
            None,
            "nothing is announced while closed"
        );

        let address = direct_listen_on(true, loopback).expect("the listener opens");
        let announced = direct_announcement().expect("an open listener is announced");

        assert_eq!(
            announced,
            veloq_link::discovery::announcement(&phone, address.port())
        );
        direct_listen_on(false, loopback);
        assert_eq!(direct_announcement(), None, "closing ends the announcement");
    }

    /// Open the listener, connect a client, run `close`, and expect the client
    /// told `farewell`, the port free and no address named.
    fn closed_by(close: impl FnOnce(), farewell: Farewell) {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&client]);
        let address = direct_listen_on(true, loopback).expect("the listener opens");
        let mut connection = dial(&client, &phone, address, &SECRET, WAIT).unwrap();
        // Tests run one to a process, so a listener in the shared range would
        // lose its freed port to another's scan.
        assert!(
            !(DIRECT_PORT..=DIRECT_PORT + PORT_TRIES).contains(&address.port()),
            "a test's listener takes a port no scan can take, not {address}"
        );

        close();

        UdpSocket::bind(address).expect("the port binds again from the test");
        assert_eq!(direct_address(), None);
        assert_eq!(
            feed_error(&mut connection),
            Some(Error::Lost(Some(farewell)))
        );
        set_in_front(true);
    }

    fn feed_error(connection: &mut Connection) -> Option<Error> {
        connection.ask("feed.filterBounds", &json!({}), WAIT).err()
    }

    #[test]
    fn switching_the_listener_off_ends_its_connections_and_frees_the_port() {
        closed_by(
            || {
                assert_eq!(direct_listen_on(false, loopback), None);
            },
            Farewell::SwitchedOff,
        );
    }

    #[test]
    fn the_app_leaving_the_front_closes_the_listener_in_the_engine() {
        closed_by(|| set_in_front(false), Farewell::Background);
    }

    #[test]
    fn ending_every_connection_closes_the_listener_too() {
        closed_by(
            || disconnect(None, DisconnectReason::Disconnected),
            Farewell::Disconnected,
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_listener_does_not_open_while_the_app_is_behind() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        library(&dir, &[&client]);
        set_in_front(false);

        assert_eq!(direct_listen_on(true, loopback), None);
        assert_eq!(direct_address(), None);
        set_in_front(true);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn opening_again_at_the_same_address_changes_nothing_and_a_new_address_rebinds() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&client]);
        let first = direct_listen_on(true, loopback).expect("opens");
        let mut connection = dial(&client, &phone, first, &SECRET, WAIT).unwrap();

        assert_eq!(direct_listen_on(true, loopback), Some(first));
        assert!(
            feed(&mut connection),
            "an unchanged address keeps the connection"
        );

        let moved = direct_listen_on(true, || Ok(vec!["127.0.0.2".parse().unwrap()]))
            .expect("opens at the new address");

        assert_eq!(moved.ip(), "127.0.0.2".parse::<IpAddr>().unwrap());
        assert_eq!(direct_address(), Some(moved));
        UdpSocket::bind(first).expect("the old port is free");
        // A move is not the athlete ending the connection, so the client is
        // told nothing that would stop it dialling again.
        assert!(!matches!(
            feed_error(&mut connection),
            None | Some(Error::Lost(Some(_)))
        ));
        direct_listen_on(false, loopback);
    }

    /// Scenario: the phone is on a VPN beside its network, and the VPN goes down
    /// while a client is connected on the network.
    /// Expected behaviour: a client reaches the phone at either address, on the
    /// one port announced, and losing the VPN leaves the other connection up.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_listener_answers_at_every_address_and_losing_one_keeps_the_others() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&client]);
        let (network, vpn): (IpAddr, IpAddr) = ([127, 0, 0, 1].into(), [127, 0, 0, 2].into());

        let first = direct_listen_on(true, || Ok(vec![network, vpn])).expect("opens");
        assert_eq!(first.ip(), network);
        let over_vpn = SocketAddr::new(vpn, first.port());
        let mut by_network = Connection::direct(&client, &SECRET, &phone, first).unwrap();
        by_network.open(WAIT).unwrap();
        let mut by_vpn = Connection::direct(&client, &SECRET, &phone, over_vpn).unwrap();
        by_vpn.open(WAIT).unwrap();
        assert!(feed(&mut by_network) && feed(&mut by_vpn));
        let hello = by_network.hello("test", "1", WAIT).unwrap();
        assert_eq!(hello.direct, Some(first));
        assert_eq!(hello.direct_others, [over_vpn]);

        assert_eq!(direct_listen_on(true, || Ok(vec![network])), Some(first));
        assert!(feed(&mut by_network), "the network's connection stays up");
        // Losing an address is not the athlete ending the connection, so the
        // client is told nothing that would stop it dialling again.
        assert!(!matches!(
            feed_error(&mut by_vpn),
            None | Some(Error::Lost(Some(_)))
        ));
        UdpSocket::bind(over_vpn).expect("the port on the lost address is free");

        assert_eq!(
            direct_listen_on(true, || Ok(vec![vpn, network])),
            Some(over_vpn),
            "the address named first is the one that routes to the internet"
        );
        assert!(feed(&mut by_network));
        direct_listen_on(false, loopback);
        assert_eq!(direct_address(), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_relayed_and_a_direct_connection_of_two_links_are_up_together_and_each_reads() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let (direct, relayed) = (Identity::generate().unwrap(), Identity::generate().unwrap());
        let (phone, _) = library(&dir, &[&direct, &relayed]);
        let address = direct_listen_on(true, loopback).expect("opens");
        let mut by_direct = dial(&direct, &phone, address, &SECRET, WAIT).unwrap();

        let (mut by_relay, offer) =
            Connection::offer(&relayed, &["127.0.0.1".parse().unwrap()], None).unwrap();
        let answer = crate::remote::service::accept_offer_with(
            &offer,
            Arc::new(crate::remote::service::EngineGate),
            || {
                Ok((
                    certificate().unwrap(),
                    vec!["127.0.0.1".parse().unwrap()],
                    None,
                ))
            },
        )
        .expect("the offer is answered");
        by_relay.accept_answer(&answer, Some(&phone)).unwrap();
        by_relay.open(WAIT).unwrap();

        assert!(feed(&mut by_direct));
        assert!(feed(&mut by_relay));
        crate::error::with_engine(|engine| {
            engine
                .db
                .execute(
                    "UPDATE linked_devices SET name = 'Orchard script', kind = 'computer'
                     WHERE fingerprint = ?1",
                    [direct.fingerprint()],
                )
                .unwrap();
        })
        .unwrap();
        let mut connected: Vec<_> = crate::remote::service::connected_clients()
            .into_iter()
            .map(|client| (client.name, client.kind))
            .collect();
        connected.sort();
        assert_eq!(
            connected,
            [
                ("Laptop".to_owned(), "browser".to_owned()),
                ("Orchard script".to_owned(), "computer".to_owned()),
            ]
        );
        disconnect(None, DisconnectReason::Disconnected);
    }

    /// Scenario: one linked device holds two connections and closes them one at
    /// a time, the last by being dropped.
    /// Expected behaviour: the phone counts the device once, and stops counting
    /// it as soon as it has closed, well inside the silence timeout.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_client_that_closes_is_no_longer_counted_without_the_timeout() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&client]);
        let address = direct_listen_on(true, loopback).expect("opens");
        let mut first = dial(&client, &phone, address, &SECRET, WAIT).unwrap();
        let mut second = dial(&client, &phone, address, &SECRET, WAIT).unwrap();
        assert!(feed(&mut first));
        assert!(feed(&mut second));
        assert_eq!(crate::remote::service::connections().len(), 2);
        assert_eq!(crate::remote::service::connected_clients().len(), 1);

        let settles_at = |count: usize| {
            let deadline = Instant::now() + Duration::from_secs(3);
            while crate::remote::service::connections().len() != count {
                assert!(Instant::now() < deadline, "still counted after closing");
                std::thread::sleep(Duration::from_millis(20));
            }
        };
        drop(first);
        settles_at(1);
        assert_eq!(crate::remote::service::connected_clients().len(), 1);
        drop(second);
        settles_at(0);
        assert!(crate::remote::service::connected_clients().is_empty());
        direct_listen_on(false, loopback);
    }

    /// Scenario: one linked device holds two connections, and the phone ends
    /// one of them by its id.
    /// Expected behaviour: the screen read answers both, the other stays up,
    /// the ended one is told the phone disconnected it, and an id no
    /// connection holds ends nothing.
    #[test]
    fn one_of_a_devices_two_connections_is_ended_by_its_id() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&client]);
        let address = direct_listen_on(true, loopback).expect("opens");
        let mut first = dial(&client, &phone, address, &SECRET, WAIT).unwrap();
        assert!(feed(&mut first));
        let (mut second, offer) =
            Connection::offer(&client, &["127.0.0.1".parse().unwrap()], None).unwrap();
        let answer = crate::remote::service::accept_offer_with(
            &offer,
            Arc::new(crate::remote::service::EngineGate),
            || {
                Ok((
                    certificate().unwrap(),
                    vec!["127.0.0.1".parse().unwrap()],
                    None,
                ))
            },
        )
        .expect("the offer is answered");
        second.accept_answer(&answer, Some(&phone)).unwrap();
        second.open(WAIT).unwrap();
        assert!(feed(&mut second));

        let live = || {
            crate::error::with_engine(|engine| {
                crate::persistence::linked_devices::screen(
                    &engine.db,
                    &crate::remote::service::live_connections(),
                    now(),
                    0,
                    0,
                )
                .unwrap()
            })
            .unwrap()
            .browsers
            .remove(0)
            .live
        };
        let both = live();
        assert_eq!(both.len(), 2);
        assert_ne!(both[0].id, both[1].id);
        let routes: Vec<_> = both.iter().map(|c| c.route.as_str()).collect();
        assert_eq!(routes, ["direct", "relay"]);
        assert!(both.iter().all(|c| c.since > 0.0));
        assert_eq!(both[0].remote_address.as_deref(), Some("127.0.0.1"));

        let unknown = both[0].id.max(both[1].id) + 1000;
        assert!(!crate::remote::service::disconnect_connection(unknown));
        assert_eq!(live().len(), 2);

        assert!(crate::remote::service::disconnect_connection(both[0].id));
        let deadline = Instant::now() + Duration::from_secs(3);
        while live().len() != 1 {
            assert!(Instant::now() < deadline, "still counted after ending");
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(live()[0].id, both[1].id);
        assert!(feed(&mut second));
        assert!(matches!(
            first.ask("feed.page", &json!({ "limit": 1 }), WAIT),
            Err(veloq_link::client::Error::Lost(Some(
                veloq_link::request::Farewell::Disconnected
            )))
        ));

        assert!(crate::remote::service::disconnect_connection(both[1].id));
        let deadline = Instant::now() + Duration::from_secs(3);
        while !live().is_empty() {
            assert!(Instant::now() < deadline, "still counted after ending");
            std::thread::sleep(Duration::from_millis(20));
        }
        direct_listen_on(false, loopback);
    }

    /// The invitation `client` shows, scanned by the engine, and its secret.
    fn scanned(client: &Identity) -> [u8; 32] {
        let invitation = veloq_link::client::invite(client, now(), &["read"]).unwrap();
        crate::remote::service::begin_pairing(&invitation.text).expect("the scan opens a pairing");
        invitation.secret
    }

    fn prove(connection: &mut Connection, client: &Identity, secret: &[u8; 32]) -> Value {
        use veloq_link::pairing::{Role, encode_proof, proof};
        let phone = connection
            .phone()
            .expect("the handshake named the phone")
            .to_owned();
        let mine = proof(secret, Role::Browser, &client.fingerprint(), &phone);
        connection
            .ask_pairing(
                "pair.prove",
                &json!({ "proof": encode_proof(&mine), "name": "Laptop" }),
                WAIT,
            )
            .expect("the proof is answered")
    }

    /// Scenario: a client that has never been linked shows its invitation, the
    /// phone scans it with its direct listener open, and no relay exists.
    /// Expected behaviour: the listener admits the client under the
    /// invitation's credentials, the handshake shows the phone's own
    /// certificate, the proofs verify both ways, and once the athlete accepts
    /// the client reads the feed and is linked.
    #[test]
    fn a_fresh_client_pairs_through_the_engines_listener_with_no_relay_and_reads() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[]);
        let secret = scanned(&client);
        let address = direct_listen_on(true, loopback).expect("the listener opens");

        let mut connection = Connection::direct_pairing(&client, &secret, address).unwrap();
        connection
            .open(WAIT)
            .expect("the listener admits the scanned invitation");
        assert_eq!(connection.phone(), Some(phone.as_str()));
        let proved = prove(&mut connection, &client, &secret);
        let expected = veloq_link::pairing::proof(
            &secret,
            veloq_link::pairing::Role::Phone,
            &client.fingerprint(),
            &phone,
        );
        assert_eq!(
            proved["phoneProof"],
            veloq_link::pairing::encode_proof(&expected)
        );
        assert!(crate::remote::service::confirm_pairing(true).unwrap());

        assert!(feed(&mut connection), "the paired client reads");
        let linked = crate::error::with_engine(|engine| {
            linked_devices::room_keys(&engine.db, now()).unwrap()
        })
        .unwrap();
        assert_eq!(linked.len(), 1);
        assert_eq!(linked[0].0, client.fingerprint());
        direct_listen_on(false, loopback);
    }

    /// Scenario: a client that cannot learn the phone's certificate before its
    /// handshake names one in its invitation, the phone scans it, and the
    /// client dials the listener holding the handshake to that name. Once the
    /// athlete accepts, it reconnects as a linked client holding the handshake
    /// to the phone's own certificate.
    /// Expected behaviour: the pairing handshake presents the invitation's
    /// certificate, a proof over it verifies, the answer names the phone's own
    /// certificate and proves over it, and the reconnect is shown the phone's
    /// own.
    #[test]
    fn the_listener_presents_the_invitations_certificate_while_pairing_and_its_own_once_linked() {
        use veloq_link::pairing::{Role, encode_proof, encode_secret, pairing_credentials, proof};
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[]);
        let key = crate::remote::vectors::pairing_key();
        let presented = key.fingerprint();
        let invitation = veloq_link::client::invite(&client, now(), &["read"]).unwrap();
        let mut text: Value = serde_json::from_str(&invitation.text).unwrap();
        text["dtls"] = encode_secret(&key.to_bytes()).into();
        crate::remote::service::begin_pairing(&text.to_string()).expect("the scan opens a pairing");
        let address = direct_listen_on(true, loopback).expect("the listener opens");
        let secret = invitation.secret;

        let (mut connection, offer) =
            Connection::offer(&client, &["127.0.0.1".parse().unwrap()], None).unwrap();
        let credentials = pairing_credentials(&secret, &client.fingerprint());
        let description = direct_description(&credentials, &presented, address);
        connection
            .accept_answer(&answer_for(&offer, &description), Some(&presented))
            .unwrap();
        connection
            .open(WAIT)
            .expect("the handshake presents the invitation's certificate");
        assert_eq!(connection.phone(), Some(presented.as_str()));
        let mine = proof(&secret, Role::Browser, &client.fingerprint(), &presented);
        let proved = connection
            .ask_pairing(
                "pair.prove",
                &json!({ "proof": encode_proof(&mine), "name": "Laptop" }),
                WAIT,
            )
            .expect("the proof over the presented certificate is answered");
        assert_eq!(proved["phone"], phone.as_str());
        let theirs = proof(&secret, Role::Phone, &client.fingerprint(), &phone);
        assert_eq!(proved["phoneProof"], encode_proof(&theirs));
        assert!(crate::remote::service::confirm_pairing(true).unwrap());
        assert!(feed(&mut connection), "the paired client reads");
        drop(connection);

        let mut linked = dial(&client, &phone, address, &secret, WAIT)
            .expect("a linked client is shown the phone's own certificate");
        assert!(feed(&mut linked), "the linked client reads");
        direct_listen_on(false, loopback);
    }

    /// Scenario: the pairing a scan opened is cancelled before the client
    /// reaches the listener, or the client shows a code no scan opened.
    /// Expected behaviour: the listener is silent to both.
    #[test]
    fn an_invitation_no_open_pairing_holds_is_a_stranger_to_the_listener() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let (cancelled, unscanned) = (Identity::generate().unwrap(), Identity::generate().unwrap());
        library(&dir, &[]);
        let secret = scanned(&cancelled);
        let address = direct_listen_on(true, loopback).expect("the listener opens");
        crate::remote::service::cancel_pairing();
        let never = veloq_link::client::invite(&unscanned, now(), &["read"]).unwrap();

        for (client, secret) in [(&cancelled, secret), (&unscanned, never.secret)] {
            let mut connection = Connection::direct_pairing(client, &secret, address).unwrap();
            assert!(connection.open(Duration::from_millis(300)).is_err());
        }
        assert!(crate::remote::service::connected_clients().is_empty());
        direct_listen_on(false, loopback);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_lapsed_link_is_a_stranger_to_the_listener() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let live = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&live]);
        crate::error::with_engine(|engine| {
            let lapsed = now() - veloq_link::pairing::LINK_TTL_SECS - 1;
            linked_devices::add(
                &engine.db,
                "Laptop",
                &client.fingerprint(),
                Some(&SECRET),
                lapsed,
            )
            .unwrap();
        })
        .unwrap();
        let address = direct_listen_on(true, loopback).expect("opens");

        let opened = dial(&client, &phone, address, &SECRET, Duration::from_secs(3));

        assert!(opened.is_err());
        assert!(crate::remote::service::connected_clients().is_empty());
        direct_listen_on(false, loopback);
        let _ = Value::Null;
    }
}
