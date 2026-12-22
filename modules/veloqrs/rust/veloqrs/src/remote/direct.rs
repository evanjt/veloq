//! The listener a linked client connects to with no offer.
//!
//! One UDP socket, bound to one of the phone's own addresses, answers connectivity
//! checks as an ICE-lite agent under credentials both ends derive from the
//! pairing secret. A check names the link it is for in its username fragment,
//! so the fragment selects the link, and the link's pinned certificate is the
//! only one the handshake accepts. A datagram that is not such a check from
//! a link that is live gets no reply and leaves no state.
//!
//! A check may also name the client of the pairing open now, which the link's
//! credentials derive from the invitation alone. When that client's invitation
//! carried a certificate for the phone to present, the handshake presents it,
//! since the client could name no other; the proofs still bind the phone's own.
//!
//! An admitted connection is served by the code a relayed one is: the
//! listener routes each datagram to the connection that holds its source
//! address, and the connection sends through the listener's socket.

use crate::poison::Recover;
use std::io::ErrorKind;
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use str0m::config::{DtlsCert, Fingerprint};
use str0m::ice::IceCreds;
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Input, Rtc, RtcConfig};

use super::DisconnectReason;
use super::Route;
use super::pairing::{DIRECT_PORT, DirectCredentials};
use super::peer::{Gate, Peer, Received, Terms, Transport, Wake};

/// The longest the listener waits on its socket, so a connection that ended
/// is dropped from its table within this time whatever arrives.
const LISTEN_POLL: Duration = Duration::from_millis(250);

/// The longest a connection sleeps with nothing to do, as a relayed one does.
const IDLE_POLL: Duration = Duration::from_secs(5);

/// The datagrams that may wait for one connection to read them. Past this the
/// newest is dropped, as a full socket buffer drops it.
const QUEUED_PACKETS: usize = 64;

/// How many ports from [`DIRECT_PORT`] the listener tries before it gives up.
const PORT_TRIES: u16 = 32;

/// The ports [`Listener::open`] tries. In the crate's own tests it is one the
/// system picks: each test runs in a process of its own, and a scan of the
/// shared range takes the port another test has just freed.
fn scanned_ports() -> Vec<u16> {
    if cfg!(test) {
        vec![0]
    } else {
        (0..=PORT_TRIES)
            .map(|offset| DIRECT_PORT + offset)
            .collect()
    }
}

/// The password an ICE-lite agent holds for the other side. It sends no
/// checks, so the value is never used.
const UNUSED_PASSWORD: &str = "unused-by-an-ice-lite-agent";

/// A link that a check may name: the client's pinned certificate fingerprint
/// and the credentials the two derived for it.
#[derive(Debug, Clone)]
pub struct DirectLink {
    pub client: String,
    pub credentials: DirectCredentials,
    /// The certificate the phone presents to this client in place of its own:
    /// the one a pairing client's invitation carried. None presents the
    /// phone's own.
    pub presented: Option<DtlsCert>,
}

/// The links a check may name, read when a check arrives so an unlinked or
/// lapsed client is a stranger at once.
pub trait DirectLinks: Send + Sync + 'static {
    fn live(&self) -> Vec<DirectLink>;
}

type Packet = (Vec<u8>, SocketAddr);

/// A connection the listener routes to.
struct Held {
    client: String,
    source: SocketAddr,
    /// The username fragment the client's checks name as their own.
    remote: String,
    packets: SyncSender<Packet>,
    peer: Peer,
}

type Table = Arc<Mutex<Vec<Held>>>;

/// What a direct connection reads and sends through.
struct Queued {
    socket: Arc<UdpSocket>,
    local: SocketAddr,
    packets: Receiver<Packet>,
    refused: Arc<AtomicBool>,
}

/// Whether a failed send says the system refused the app local network
/// access, as Android does at target 37 and later. Any other failure is a
/// lost network and says nothing about the permission.
fn is_refusal(error: &std::io::Error) -> bool {
    matches!(error.kind(), ErrorKind::PermissionDenied)
}

impl Transport for Queued {
    fn local(&self) -> SocketAddr {
        self.local
    }

    fn send(&self, contents: &[u8], _from: SocketAddr, to: SocketAddr) {
        if let Err(error) = self.socket.send_to(contents, to)
            && is_refusal(&error)
        {
            self.refused.store(true, Ordering::Release);
        }
    }

    fn receive(&mut self, buf: &mut Vec<u8>, wait: Duration) -> Received {
        match self.packets.recv_timeout(wait) {
            Ok((datagram, source)) => {
                buf.clear();
                buf.extend_from_slice(&datagram);
                Received::Packet {
                    source,
                    local: self.local,
                }
            }
            Err(RecvTimeoutError::Timeout) => Received::Idle,
            Err(RecvTimeoutError::Disconnected) => Received::Ended,
        }
    }
}

/// The two halves of the USERNAME of a STUN binding request, or nothing when
/// the datagram is not one: the receiver's fragment, then the sender's.
pub(super) fn named_by_check(datagram: &[u8]) -> Option<(&str, &str)> {
    if datagram.len() < 20
        || datagram[..2] != [0x00, 0x01]
        || datagram[4..8] != [0x21, 0x12, 0xA4, 0x42]
    {
        return None;
    }
    let length = usize::from(u16::from_be_bytes([datagram[2], datagram[3]]));
    let mut rest = datagram.get(20..20 + length)?;
    while rest.len() >= 4 {
        let kind = u16::from_be_bytes([rest[0], rest[1]]);
        let size = usize::from(u16::from_be_bytes([rest[2], rest[3]]));
        let value = rest.get(4..4 + size)?;
        if kind == 0x0006 {
            return std::str::from_utf8(value).ok()?.split_once(':');
        }
        rest = rest.get(4 + size.div_ceil(4) * 4..)?;
    }
    None
}

/// What the listener thread holds.
struct Shared {
    socket: Arc<UdpSocket>,
    address: SocketAddr,
    cert: DtlsCert,
    gate: Arc<dyn Gate>,
    links: Arc<dyn DirectLinks>,
    setup: Duration,
    table: Table,
    refused: Arc<AtomicBool>,
}

impl Shared {
    /// A connection for a check that names a live link, or nothing.
    fn begin(&self, datagram: &[u8], source: SocketAddr, to: &str, from: &str) {
        let Some(link) = self
            .links
            .live()
            .into_iter()
            .find(|link| link.credentials.ufrag == to)
        else {
            return;
        };
        let Some(mut rtc) = self.fresh(&link, from) else {
            return;
        };
        let Ok(contents) = datagram.try_into() else {
            return;
        };
        let input = Input::Receive(
            Instant::now(),
            Receive {
                proto: Protocol::Udp,
                source,
                destination: self.address,
                contents,
            },
        );
        // The stack's own integrity check under the derived password decides
        // whether the datagram is taken.
        if !rtc.accepts(&input) || rtc.handle_input(input).is_err() {
            return;
        }
        // Only a check that opens a connection gets here: the connection's own
        // datagrams route to it, so the sweep runs once per connection.
        super::service::sweep_stale_spools();
        let (packets, queue) = sync_channel(QUEUED_PACKETS);
        let transport = Queued {
            socket: Arc::clone(&self.socket),
            local: self.address,
            packets: queue,
            refused: Arc::clone(&self.refused),
        };
        let terms = Terms {
            gate: Arc::clone(&self.gate),
            stun_server: None,
            poll: IDLE_POLL,
            setup: self.setup,
            first: Some(source),
            own: link
                .presented
                .is_some()
                .then(|| super::pairing::fingerprint_of(&self.cert.certificate)),
            route: Route::Direct,
        };
        let Ok(peer) = super::peer::spawn(rtc, transport, Wake::Queue(packets.clone()), terms)
        else {
            return;
        };
        let replaced: Vec<Peer> = {
            let mut table = self.table.lock_recover();
            let (old, keeping) = std::mem::take(&mut *table).into_iter().partition(|held| {
                held.source == source || (held.client == link.client && held.peer.is_pending())
            });
            *table = keeping;
            table.push(Held {
                client: link.client,
                source,
                remote: from.to_owned(),
                packets,
                peer,
            });
            old.into_iter().map(|held| held.peer).collect()
        };
        for peer in replaced {
            peer.stop(DisconnectReason::Disconnected);
        }
    }

    /// An ICE-lite connection under the link's derived credentials, expecting
    /// the link's pinned certificate, presenting the link's certificate or the
    /// phone's own, and sending the first handshake message.
    fn fresh(&self, link: &DirectLink, remote: &str) -> Option<Rtc> {
        super::install_crypto();
        let pin: Fingerprint = link.client.parse().ok()?;
        let mut rtc = RtcConfig::new()
            .set_dtls_cert(link.presented.clone().unwrap_or_else(|| self.cert.clone()))
            .set_ice_lite(true)
            .set_local_ice_credentials(IceCreds {
                ufrag: link.credentials.ufrag.clone(),
                pass: link.credentials.pwd.clone(),
            })
            .build(Instant::now());
        rtc.add_local_candidate(Candidate::host(self.address, "udp").ok()?);
        let mut api = rtc.direct_api();
        api.set_remote_ice_credentials(IceCreds {
            ufrag: remote.to_owned(),
            pass: UNUSED_PASSWORD.to_owned(),
        });
        api.set_remote_fingerprint(pin);
        api.set_ice_controlling(false);
        api.start_dtls(true).ok()?;
        api.start_sctp(true);
        Some(rtc)
    }

    /// Hand one datagram to the connection that holds its source, or begin a
    /// connection when it is a check naming a live link. Anything else is
    /// dropped without a reply.
    fn route(&self, datagram: &[u8], source: SocketAddr) {
        let named = named_by_check(datagram);
        {
            let mut table = self.table.lock_recover();
            table.retain(|held| !held.peer.is_finished());
            // A check naming a username fragment other than the connection's
            // is a client that started again from the same address.
            let held = table.iter().find(|held| {
                held.source == source && named.is_none_or(|(_, from)| from == held.remote)
            });
            if let Some(held) = held {
                let _ = held.packets.try_send((datagram.to_vec(), source));
                return;
            }
        }
        if let Some((to, from)) = named {
            self.begin(datagram, source, to, from);
        }
    }
}

/// An open listener. Dropping it closes the socket and ends the connections
/// it carried.
pub struct Listener {
    address: SocketAddr,
    table: Table,
    stop: Arc<AtomicBool>,
    reason: Arc<Mutex<Option<DisconnectReason>>>,
    refused: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Listener {
    /// Bind a socket to `ip` on [`DIRECT_PORT`], or the next free port, and
    /// listen on it. A listener `beside` one already open tries that one's port
    /// first, since the phone announces one port for all its addresses. `setup`
    /// is how long a connection may take to be admitted.
    pub fn open(
        ip: IpAddr,
        beside: Option<u16>,
        cert: DtlsCert,
        gate: Arc<dyn Gate>,
        links: Arc<dyn DirectLinks>,
        setup: Duration,
    ) -> std::io::Result<Self> {
        let ports = beside.into_iter().chain(scanned_ports());
        Self::open_on_ports(ip, ports, cert, gate, links, setup)
    }

    /// Bind a socket to `ip` on the first of `ports` that is free, and listen
    /// on it. Port 0 is a port the system picks outside the range that
    /// [`open`](Self::open) scans from [`DIRECT_PORT`], so no scan can take it.
    pub(super) fn open_on_ports(
        ip: IpAddr,
        ports: impl IntoIterator<Item = u16>,
        cert: DtlsCert,
        gate: Arc<dyn Gate>,
        links: Arc<dyn DirectLinks>,
        setup: Duration,
    ) -> std::io::Result<Self> {
        let mut bound = None;
        for port in ports {
            match UdpSocket::bind(SocketAddr::new(ip, port)) {
                Ok(socket) => {
                    bound = Some(socket);
                    break;
                }
                Err(error) if error.kind() == ErrorKind::AddrInUse => {}
                Err(error) => return Err(error),
            }
        }
        let socket = bound.ok_or_else(|| {
            std::io::Error::new(ErrorKind::AddrInUse, "no free port for the direct listener")
        })?;
        socket.set_read_timeout(Some(LISTEN_POLL))?;
        let address = socket.local_addr()?;
        let table: Table = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let reason = Arc::new(Mutex::new(Some(DisconnectReason::Disconnected)));
        let refused = Arc::new(AtomicBool::new(false));
        let shared = Shared {
            socket: Arc::new(socket),
            address,
            cert,
            gate,
            links,
            setup,
            table: Arc::clone(&table),
            refused: Arc::clone(&refused),
        };
        let flag = Arc::clone(&stop);
        let said = Arc::clone(&reason);
        let thread = std::thread::Builder::new()
            .name("remote-direct".into())
            .spawn(move || listen(&shared, &flag, &said))?;
        Ok(Self {
            address,
            table,
            stop,
            reason,
            refused,
            thread: Some(thread),
        })
    }

    /// The address the socket is bound to.
    pub fn address(&self) -> SocketAddr {
        self.address
    }

    /// Whether a send from this listener was refused by the system, which is
    /// what a denied local network permission looks like.
    pub fn refused(&self) -> bool {
        self.refused.load(Ordering::Acquire)
    }

    /// Close the socket and end every connection it carried, telling each
    /// client `reason` first. The port is free when this returns.
    pub fn close(self, reason: DisconnectReason) {
        *self.reason.lock_recover() = Some(reason);
    }

    /// [`Listener::close`] saying nothing to the clients, which find their
    /// connections lost and may dial again.
    pub fn close_silently(self) {
        *self.reason.lock_recover() = None;
    }

    /// Take out the connection `id`, for the caller to stop.
    pub(super) fn take_connection(&self, id: u32) -> Option<Peer> {
        let mut table = self.table.lock_recover();
        let at = table.iter().position(|held| held.peer.id() == id)?;
        Some(table.remove(at).peer)
    }

    /// Take out the connections of the client at `fingerprint`, or every one,
    /// for the caller to stop.
    pub(super) fn take(&self, fingerprint: Option<&str>) -> Vec<Peer> {
        let mut table = self.table.lock_recover();
        let (taken, keeping) = std::mem::take(&mut *table)
            .into_iter()
            .partition(|held| fingerprint.is_none_or(|fingerprint| held.client == fingerprint));
        *table = keeping;
        taken.into_iter().map(|held| held.peer).collect()
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        // An empty datagram ends the listener's read now; the loop drops it.
        if let Ok(waker) = UdpSocket::bind(SocketAddr::new(
            if self.address.is_ipv4() {
                IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED)
            } else {
                IpAddr::V6(std::net::Ipv6Addr::UNSPECIFIED)
            },
            0,
        )) {
            let _ = waker.send_to(&[], self.address);
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The listener's loop: read a datagram, route it, and drop connections that
/// have ended. On the way out every connection still held is ended with the
/// reason the listener was closed for.
fn listen(shared: &Shared, stop: &AtomicBool, reason: &Mutex<Option<DisconnectReason>>) {
    let mut buf = vec![0u8; 2000];
    while !stop.load(Ordering::Acquire) {
        match shared.socket.recv_from(&mut buf) {
            Ok((0, _)) => {}
            Ok((n, source)) => shared.route(&buf[..n], source),
            Err(error) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                shared
                    .table
                    .lock_recover()
                    .retain(|held| !held.peer.is_finished());
            }
            Err(_) => break,
        }
    }
    let reason = *reason.lock_recover();
    let ending: Vec<Held> = std::mem::take(&mut *shared.table.lock_recover());
    for held in ending {
        match reason {
            Some(reason) => held.peer.stop(reason),
            None => held.peer.stop_silently(),
        }
    }
}

#[cfg(test)]
#[path = "tests/direct.rs"]
mod tests;
