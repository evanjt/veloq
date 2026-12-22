//! The responder that answers the phone's private network names while its
//! direct listener is open.
//!
//! One UDP socket on the multicast DNS port, beside the system's own responder,
//! joined to the multicast group on each interface a listener is bound to. A
//! question for a name the phone answers now gets the address of the interface
//! it came in on; any other gets no bytes (`veloq_link::local_name`). The
//! names are read when a question arrives, so an unlinked or lapsed client's
//! name and a closed pairing's go unanswered at once.
//!
//! The responder is not the listener: a socket that cannot be bound, or a
//! network that drops multicast, leaves the listener open and the client goes
//! to the helper server.

use std::io::ErrorKind;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, UdpSocket};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use veloq_link::local_name::{
    MDNS_GROUP, MDNS_PORT, announcement, answer, asks_an_address, interface_for, send_to_group,
    shared_socket,
};

/// The longest the responder waits on its socket, so a close is seen within
/// this time whatever arrives.
const LISTEN_POLL: Duration = Duration::from_millis(250);

/// The names the phone answers now, read for each question.
pub trait LocalNames: Send + Sync + 'static {
    fn names(&self) -> Vec<String>;
}

/// An open responder. Dropping it closes the socket.
pub struct Responder {
    socket: Arc<UdpSocket>,
    port: u16,
    interfaces: Vec<(Ipv4Addr, Ipv4Addr)>,
    stop: Arc<AtomicBool>,
}

impl Responder {
    /// Bind `port` beside whatever holds it, join the multicast group on each
    /// of `interfaces` (an address and its netmask), and answer `names`.
    /// Port 0 is one the system picks.
    pub fn open(
        port: u16,
        interfaces: Vec<(Ipv4Addr, Ipv4Addr)>,
        names: Arc<dyn LocalNames>,
    ) -> std::io::Result<Self> {
        let socket = shared_socket(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, port))?;
        let port = socket.local_addr()?.port();
        // An interface that refuses the group still answers a plain resolver
        // that asks it directly.
        for (address, _) in &interfaces {
            let _ = socket.join_multicast_v4(&MDNS_GROUP, address);
        }
        let _ = socket.set_multicast_ttl_v4(255);
        socket.set_read_timeout(Some(LISTEN_POLL))?;
        let socket = Arc::new(socket);
        let stop = Arc::new(AtomicBool::new(false));
        {
            let (socket, stop, interfaces) =
                (Arc::clone(&socket), Arc::clone(&stop), interfaces.clone());
            std::thread::Builder::new()
                .name("remote-names".into())
                .spawn(move || listen(&socket, port, &interfaces, names.as_ref(), &stop))?;
        }
        Ok(Self {
            socket,
            port,
            interfaces,
            stop,
        })
    }

    /// The port the socket is bound to.
    pub fn port(&self) -> u16 {
        self.port
    }

    /// The interfaces it answers on, each an address and its netmask.
    pub fn interfaces(&self) -> &[(Ipv4Addr, Ipv4Addr)] {
        &self.interfaces
    }

    /// Tell the group on each interface, unasked, that `name` is at that
    /// interface's address. A send the network refuses is dropped: a client
    /// that missed it asks.
    pub fn announce(&self, name: &str) {
        for (address, _) in &self.interfaces {
            let Some(message) = announcement(name, *address) else {
                return;
            };
            let _ = send_to_group(&self.socket, *address, &message);
        }
    }
}

/// Closing answers nothing from then on. The thread is not waited for: it
/// sees the stop within [`LISTEN_POLL`] and drops the socket, and a close
/// made as the app leaves the front blocks nothing meanwhile. A second
/// responder may bind the port before then, since it is shared.
impl Drop for Responder {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

/// The responder's loop: read a question and answer it when it names a name
/// the phone answers now, until stopped.
fn listen(
    socket: &UdpSocket,
    port: u16,
    interfaces: &[(Ipv4Addr, Ipv4Addr)],
    names: &dyn LocalNames,
    stop: &AtomicBool,
) {
    let mut buf = vec![0u8; 9000];
    while !stop.load(Ordering::Acquire) {
        let (len, from) = match socket.recv_from(&mut buf) {
            Ok(read) => read,
            Err(error) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                continue;
            }
            Err(_) => break,
        };
        if stop.load(Ordering::Acquire) {
            break;
        }
        let SocketAddr::V4(asker) = from else {
            continue;
        };
        if !asks_an_address(&buf[..len]) {
            continue;
        }
        let Some(address) = interface_for(*asker.ip(), interfaces) else {
            continue;
        };
        let names = names.names();
        let Some(reply) = answer(&buf[..len], asker.port() == port, &names, address) else {
            continue;
        };
        if reply.to_asker {
            let _ = socket.send_to(&reply.bytes, from);
        } else {
            let _ = send_to_group(socket, address, &reply.bytes);
        }
    }
}

/// The port the responder asks for: the multicast DNS port. In the crate's own
/// tests it is one the system picks, since the machine running them holds the
/// real one.
pub fn wanted_port() -> u16 {
    if cfg!(test) { 0 } else { MDNS_PORT }
}

/// The IPv4 addresses among `listening`, with their netmasks, which the
/// responder answers on.
pub fn interfaces_of(listening: &[SocketAddr]) -> Vec<(Ipv4Addr, Ipv4Addr)> {
    let v4: Vec<Ipv4Addr> = listening
        .iter()
        .filter_map(|address| match address.ip() {
            IpAddr::V4(v4) => Some(v4),
            IpAddr::V6(_) => None,
        })
        .collect();
    veloq_link::addresses::with_netmasks(&v4)
}
