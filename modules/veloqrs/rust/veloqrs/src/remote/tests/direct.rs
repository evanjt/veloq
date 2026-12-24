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
use veloq_link::pairing::{direct_credentials, direct_description, fingerprint_of, utc_day};
use veloq_link::request::Farewell;

const SECRET: [u8; 32] = [7; 32];
const WAIT: Duration = Duration::from_secs(10);
/// The UTC day the stand-in phone answers, 2023-11-14.
const DAY: i64 = 19_675;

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
    fn waits_on_phone(&self, _request: &str) -> bool {
        false
    }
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
                credentials: direct_credentials(&SECRET, client, &self.fingerprint, DAY),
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
    day: i64,
) -> Result<Connection, Error> {
    let (mut connection, offer) =
        Connection::offer(identity, &["127.0.0.1".parse().unwrap()], None)?;
    let credentials = direct_credentials(secret, &identity.fingerprint(), phone, day);
    let description = direct_description(&credentials, phone, address);
    connection.accept_answer(&answer_for(&offer, &description), Some(phone))?;
    connection.open(wait)?;
    Ok(connection)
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
        DAY,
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
    let credentials = direct_credentials(&SECRET, &client.fingerprint(), &phone.fingerprint, DAY);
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
    let mut connection = dial(&client, &phone.fingerprint, address, &SECRET, WAIT, DAY).unwrap();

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
    let mut connection = dial(&client, &phone.fingerprint, address, &SECRET, WAIT, DAY).unwrap();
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
    let mut kept = dial(&second, &phone.fingerprint, address, &SECRET, WAIT, DAY).unwrap();
    let mut ended = dial(&first, &phone.fingerprint, address, &SECRET, WAIT, DAY).unwrap();

    for peer in listener.take(Some(&first.fingerprint())) {
        peer.stop(DisconnectReason::Removed);
    }

    assert_eq!(read(&mut ended), Err(Error::Lost(Some(Farewell::Removed))));
    assert_eq!(read(&mut kept).unwrap(), "read");
    listener.close(DisconnectReason::Disconnected);
}

/// A binding request naming `to` and `from`, with whatever attributes follow.
#[test]
fn a_send_the_system_refuses_marks_the_listener_refused_and_a_lost_network_does_not() {
    let phone = Phone::new();
    let listener = phone.listen();
    assert!(!listener.refused());
    let (_, queue) = sync_channel(1);
    let queued = Queued {
        socket: Arc::new(UdpSocket::bind("127.0.0.1:0").unwrap()),
        local: listener.address(),
        packets: queue,
        refused: Arc::clone(&listener.refused),
    };
    // A datagram to a reachable address is not a refusal.
    queued.send(b"x", listener.address(), listener.address());
    assert!(!listener.refused());
    // Sending to the broadcast address with no broadcast option is refused
    // by the system with the error a denied permission gives.
    queued.send(
        b"x",
        listener.address(),
        "255.255.255.255:9".parse().unwrap(),
    );
    assert!(listener.refused());
}

#[test]
fn only_a_permission_error_is_a_refusal() {
    assert!(is_refusal(&ErrorKind::PermissionDenied.into()));
    assert!(!is_refusal(&ErrorKind::HostUnreachable.into()));
    assert!(!is_refusal(&ErrorKind::NetworkUnreachable.into()));
}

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

mod engine {
    //! The listener as the engine opens it: its own certificate, the links in
    //! its library, and its own gate.

    use super::*;
    use crate::persistence::linked_devices;
    use crate::remote::service::{
        certificate, direct_address, direct_addresses, direct_announcement, direct_listen_on,
        direct_names, direct_refused, disconnect, now, rooms_connected_directly, set_in_front,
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
        let mut connection = dial(&client, &phone, address, &SECRET, WAIT, utc_day(now()))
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

    /// Scenario: the phone listens on two addresses, as it does over a VPN.
    /// Expected behaviour: the read returns both, in the order the system
    /// listed them, and none once the listener closes.
    #[test]
    fn every_address_the_listeners_hold_is_returned() {
        let _serial = crate::test_globals::serial_global_state();
        fn two() -> Result<Vec<IpAddr>, String> {
            Ok(vec![
                "127.0.0.1".parse().unwrap(),
                "127.0.0.2".parse().unwrap(),
            ])
        }
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        // The listeners open only while a linked device is held.
        let _library = library(&dir, &[&client]);
        let first = direct_listen_on(true, two).expect("the listeners open");
        let held = direct_addresses();
        assert_eq!(held.len(), 2, "both listeners are shown");
        assert_eq!(held[0], first);
        assert_eq!(held[1].ip(), "127.0.0.2".parse::<IpAddr>().unwrap());
        direct_listen_on(false, two);
        assert!(direct_addresses().is_empty());
    }

    /// Scenario: a direct client begins a connection while the registry holds an
    /// export spool, and an import spool, that nobody has touched for a day.
    /// Expected behaviour: the connection starts the day-old sweep, so both
    /// spools are gone, as a relayed offer would leave them.
    #[test]
    fn a_direct_connection_sweeps_day_old_export_and_import_spools() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _ids) = library(&dir, &[&client]);
        let stale = std::time::SystemTime::now()
            - crate::remote::import::STALE_AFTER
            - Duration::from_secs(3600);
        let export =
            crate::remote::export::hold_building_for_test(dir.path(), &client.fingerprint());
        let import = dir
            .path()
            .join(crate::remote::import::IMPORTS)
            .join("stale.zip");
        std::fs::create_dir_all(import.parent().unwrap()).unwrap();
        std::fs::write(&import, b"partial").unwrap();
        for file in [&export, &import] {
            std::fs::File::options()
                .write(true)
                .open(file)
                .unwrap()
                .set_modified(stale)
                .unwrap();
        }

        let address = direct_listen_on(true, loopback).expect("the listener opens");
        let _connection = dial(&client, &phone, address, &SECRET, WAIT, utc_day(now()))
            .expect("the client connects with no offer passed to accept_offer");

        assert!(!export.exists(), "the day-old export spool is swept");
        assert!(!import.exists(), "the day-old import spool is swept");
        direct_listen_on(false, loopback);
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

    /// Scenario: a linked laptop and an open listener on one address.
    /// Expected behaviour: each of the link's three private names is listed with
    /// the listener's address, and none is listed once the listener closes.
    #[test]
    fn the_announced_names_are_the_live_links_names_at_the_listeners_address() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, ids) = library(&dir, &[&client]);
        assert_eq!(direct_names(), Vec::new(), "no names while closed");
        assert!(!direct_refused(), "nothing is refused while closed");

        let address = direct_listen_on(true, loopback).expect("the listener opens");
        assert!(
            !direct_refused(),
            "a listener nothing was refused is not refused"
        );
        let mut expected: Vec<_> =
            veloq_link::pairing::link_hosts(&SECRET, &client.fingerprint(), &phone, utc_day(now()))
                .into_iter()
                .map(|name| (name, address.ip()))
                .collect();
        expected.sort();
        let mut listed = direct_names();
        listed.sort();

        assert_eq!(listed, expected);
        direct_listen_on(false, loopback);
        assert_eq!(direct_names(), Vec::new(), "closing withdraws every name");
        drop(ids);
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

        assert_eq!(announced.port, address.port());
        let found = read_back(&announced, address);
        assert!(
            found.is(&phone),
            "a client holding the fingerprint finds the phone"
        );
        direct_listen_on(false, loopback);
        assert_eq!(direct_announcement(), None, "closing ends the announcement");
    }

    #[test]
    fn each_opening_of_the_listener_announces_a_fresh_salt() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&client]);

        direct_listen_on(true, loopback).expect("the listener opens");
        let first = direct_announcement().expect("an open listener is announced");
        assert_eq!(
            direct_announcement(),
            Some(first.clone()),
            "one opening announces the same salt each time"
        );
        direct_listen_on(false, loopback);

        let reopened = direct_listen_on(true, loopback).expect("the listener reopens");
        let second = direct_announcement().expect("an open listener is announced");
        assert_ne!(first.txt, second.txt, "a reopened listener shares no tag");
        assert_ne!(first.name, second.name, "nor a name");
        assert!(read_back(&second, reopened).is(&phone));
        direct_listen_on(false, loopback);
    }

    /// The phone a client reads from `announced` when it browses at `address`.
    fn read_back(
        announced: &veloq_link::discovery::Announcement,
        address: SocketAddr,
    ) -> veloq_link::discovery::Phone {
        veloq_link::discovery::phone_from(
            |key| {
                announced
                    .txt
                    .iter()
                    .find(|(k, _)| k == key)
                    .map(|(_, value)| value.clone())
            },
            [address.ip()],
            address.port(),
        )
        .expect("the announcement reads as a phone")
    }

    /// Open the listener, connect a client, run `close`, and expect the client
    /// told `farewell`, the port free and no address named.
    fn closed_by(close: impl FnOnce(), farewell: Farewell) {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let client = Identity::generate().unwrap();
        let (phone, _) = library(&dir, &[&client]);
        let address = direct_listen_on(true, loopback).expect("the listener opens");
        let mut connection = dial(&client, &phone, address, &SECRET, WAIT, utc_day(now())).unwrap();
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
        let mut first = dial(&client, &phone, address, &SECRET, WAIT, utc_day(now())).unwrap();
        assert!(feed(&mut first));
        let (mut second, offer) =
            Connection::offer(&client, &["127.0.0.1".parse().unwrap()], None).unwrap();
        let browser = client.fingerprint();
        let sealed = veloq_link::setup::seal(
            &veloq_link::setup::setup_key(
                &SECRET,
                &browser,
                &phone,
                veloq_link::setup::Sender::Browser,
            ),
            "offer",
            &offer,
            now(),
            [9; veloq_link::setup::NONCE_LEN],
        );
        let room = crate::remote::pairing::room_for(&SECRET, &browser, &phone);
        let answer = crate::remote::service::accept_offer_prepared(&room, &sealed, |_| {
            Ok((
                certificate().unwrap(),
                vec!["127.0.0.1".parse().unwrap()],
                None,
            ))
        })
        .expect("the offer is answered");
        let answer = veloq_link::setup::open(
            &veloq_link::setup::setup_key(
                &SECRET,
                &browser,
                &phone,
                veloq_link::setup::Sender::Phone,
            ),
            "answer",
            &answer,
            now(),
            &mut veloq_link::setup::Seen::default(),
        )
        .expect("the answer is sealed");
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
        assert_eq!(rooms_connected_directly().unwrap(), [room.clone()]);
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
        assert!(
            rooms_connected_directly().unwrap().is_empty(),
            "a relayed connection names no room"
        );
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

    /// Scenario: two clients are linked and only one of them dials the
    /// listener.
    /// Expected behaviour: the read names that client's room alone, the same
    /// room the phone would wait in for it, and none once its connection ends.
    #[test]
    fn only_the_room_of_a_client_connected_to_the_listener_is_named() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let (near, far) = (Identity::generate().unwrap(), Identity::generate().unwrap());
        let (phone, _) = library(&dir, &[&near, &far]);
        let address = direct_listen_on(true, loopback).expect("opens");
        assert!(rooms_connected_directly().unwrap().is_empty());

        let mut connection = dial(&near, &phone, address, &SECRET, WAIT, utc_day(now())).unwrap();
        assert!(feed(&mut connection));
        let room = crate::remote::pairing::room_for(&SECRET, &near.fingerprint(), &phone);
        assert_eq!(rooms_connected_directly().unwrap(), [room.clone()]);
        let linked = crate::remote::service::linked_rooms().unwrap();
        assert_eq!(linked.len(), 2);
        assert!(
            linked.contains(&room),
            "the room named is one the phone waits in"
        );

        let id = crate::remote::service::live_connections()[0].1.id;
        assert!(crate::remote::service::disconnect_connection(id));
        let deadline = Instant::now() + Duration::from_secs(3);
        while !rooms_connected_directly().unwrap().is_empty() {
            assert!(Instant::now() < deadline, "still named after ending");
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

        let mut linked = dial(&client, &phone, address, &secret, WAIT, utc_day(now()))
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

    // The engine opens no responder of its own on Apple platforms.
    #[cfg(not(target_vendor = "apple"))]
    mod private_names {
        //! The phone's private network names, asked on loopback of the
        //! responder the engine opens beside its listener.

        use super::*;
        use crate::remote::service::name_responder_port;
        use std::net::UdpSocket;
        use veloq_link::pairing::{link_host, pairing_host};

        const TYPE_A: u16 = 1;
        const TYPE_AAAA: u16 = 28;
        const TYPE_NSEC: u16 = 47;
        const QUERY_ID: u16 = 0x5a5a;
        const LOOPBACK: [u8; 4] = [127, 0, 0, 1];

        /// A query for `name` of `kind`, asking a unicast reply when `unicast`.
        fn query(name: &str, kind: u16, unicast: bool) -> Vec<u8> {
            let mut out = QUERY_ID.to_be_bytes().to_vec();
            out.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
            for label in name.split('.') {
                out.push(label.len() as u8);
                out.extend_from_slice(label.as_bytes());
            }
            out.push(0);
            out.extend_from_slice(&kind.to_be_bytes());
            out.extend_from_slice(&(if unicast { 0x8001u16 } else { 1 }).to_be_bytes());
            out
        }

        /// The offset just past the uncompressed name at `at`.
        fn past_name(reply: &[u8], mut at: usize) -> usize {
            while reply[at] != 0 {
                assert_eq!(reply[at] & 0xC0, 0, "the reply writes names whole");
                at += 1 + usize::from(reply[at]);
            }
            at + 1
        }

        /// A record's type, class and data.
        type Record = (u16, u16, Vec<u8>);

        /// A reply's id, its question count, and its records.
        fn read_reply(reply: &[u8]) -> (u16, u16, Vec<Record>) {
            let field = |at: usize| u16::from_be_bytes([reply[at], reply[at + 1]]);
            let questions = field(4);
            let count = field(6) + field(8) + field(10);
            let mut at = 12;
            for _ in 0..questions {
                at = past_name(reply, at) + 4;
            }
            let mut records = Vec::new();
            for _ in 0..count {
                at = past_name(reply, at);
                let len = usize::from(field(at + 8));
                records.push((
                    field(at),
                    field(at + 2),
                    reply[at + 10..at + 10 + len].to_vec(),
                ));
                at += 10 + len;
            }
            assert_eq!(at, reply.len());
            (field(0), questions, records)
        }

        /// What `socket` hears within a short wait after asking `port` for
        /// `name`, none when nothing comes back.
        fn ask(
            socket: &UdpSocket,
            port: u16,
            name: &str,
            kind: u16,
            unicast: bool,
        ) -> Option<Vec<u8>> {
            socket
                .set_read_timeout(Some(Duration::from_millis(500)))
                .unwrap();
            socket
                .send_to(&query(name, kind, unicast), ("127.0.0.1", port))
                .unwrap();
            let mut buf = [0u8; 1500];
            socket.recv(&mut buf).ok().map(|len| buf[..len].to_vec())
        }

        /// A plain resolver: a socket on a port of its own.
        fn plain_resolver() -> UdpSocket {
            UdpSocket::bind("127.0.0.1:0").unwrap()
        }

        /// A multicast DNS responder: a socket on the port the responder
        /// holds, beside it, as one on port 5353 sits beside the system's. It
        /// is bound to another loopback address than the one it asks, so its
        /// question reaches the responder rather than itself.
        fn responder_beside(port: u16) -> UdpSocket {
            veloq_link::local_name::shared_socket(std::net::SocketAddrV4::new(
                std::net::Ipv4Addr::new(127, 0, 0, 2),
                port,
            ))
            .unwrap()
        }

        /// Scenario: a client shows its invitation, the phone scans it and
        /// opens its listener, and the client asks the network for the
        /// pairing's private name, as a plain resolver and as a multicast DNS
        /// responder, then once more after the listener closed.
        /// Expected behaviour: each asker gets the listener's address and a
        /// record saying the name holds nothing else, in the form it reads;
        /// an IPv6 question gets the denial and no address; a name not live
        /// gets nothing; with the listener closed nothing answers.
        #[test]
        fn after_a_scan_the_pairing_name_is_answered_with_the_listeners_address() {
            let _serial = crate::test_globals::serial_global_state();
            let dir = tempfile::TempDir::new().unwrap();
            let client = Identity::generate().unwrap();
            library(&dir, &[]);
            let secret = scanned(&client);
            direct_listen_on(true, loopback).expect("the listener opens");
            let port = name_responder_port().expect("the responder opens with the listener");
            let name = pairing_host(&secret, &client.fingerprint());
            let plain = plain_resolver();

            let reply =
                ask(&plain, port, &name, TYPE_A, false).expect("a plain resolver is answered");
            let (id, questions, records) = read_reply(&reply);
            assert_eq!(
                (id, questions),
                (QUERY_ID, 1),
                "the question comes back under its id"
            );
            assert_eq!(records[0], (TYPE_A, 1, LOOPBACK.to_vec()));
            assert_eq!((records[1].0, records[1].1), (TYPE_NSEC, 1));

            let reply =
                ask(&plain, port, &name, TYPE_AAAA, false).expect("an IPv6 question is answered");
            let (_, _, records) = read_reply(&reply);
            assert_eq!(records[0].0, TYPE_NSEC, "the denial answers it");
            assert!(records.iter().all(|record| record.0 != TYPE_AAAA));

            let beside = responder_beside(port);
            let reply = ask(&beside, port, &name, TYPE_A, true).expect("a responder is answered");
            let (id, questions, records) = read_reply(&reply);
            assert_eq!(
                (id, questions),
                (0, 0),
                "the multicast form repeats nothing"
            );
            assert_eq!(records[0], (TYPE_A, 0x8001, LOOPBACK.to_vec()));
            assert_eq!((records[1].0, records[1].1), (TYPE_NSEC, 0x8001));

            let stranger = pairing_host(&secret, &Identity::generate().unwrap().fingerprint());
            assert_eq!(ask(&plain, port, &stranger, TYPE_A, false), None);
            assert_eq!(ask(&plain, port, "veloq.local", TYPE_A, false), None);

            crate::remote::service::cancel_pairing();
            assert_eq!(direct_listen_on(true, loopback), None);
            assert_eq!(
                name_responder_port(),
                None,
                "the responder closes with the listener"
            );
            assert_eq!(ask(&plain, port, &name, TYPE_A, false), None);
        }

        /// Scenario: a linked client asks for its link's private name with
        /// the listener open, for each day from the day before yesterday to
        /// the day after tomorrow, as a computer whose clock is out would.
        /// Expected behaviour: yesterday's, today's and tomorrow's names are
        /// answered with the listener's address, and the two further out get
        /// nothing, so a client that far out falls back to the helper server.
        #[test]
        fn a_linked_clients_name_is_answered_for_three_days_only() {
            let _serial = crate::test_globals::serial_global_state();
            let dir = tempfile::TempDir::new().unwrap();
            let client = Identity::generate().unwrap();
            let (phone, _) = library(&dir, &[&client]);
            direct_listen_on(true, loopback).expect("the listener opens");
            let port = name_responder_port().expect("the responder opens with the listener");
            let plain = plain_resolver();
            let today = utc_day(now());

            for (offset, answered) in [(-2, false), (-1, true), (0, true), (1, true), (2, false)] {
                let name = link_host(&SECRET, &client.fingerprint(), &phone, today + offset);
                let reply = ask(&plain, port, &name, TYPE_A, false);
                assert_eq!(reply.is_some(), answered, "day {offset:+}");
                if let Some(reply) = reply {
                    assert_eq!(read_reply(&reply).2[0], (TYPE_A, 1, LOOPBACK.to_vec()));
                }
            }
            direct_listen_on(false, loopback);
            assert_eq!(name_responder_port(), None);
        }
    }
}
