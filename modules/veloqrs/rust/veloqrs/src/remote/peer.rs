//! One linked browser's connection: a WebRTC data channel the engine serves.
//!
//! The browser offers, the phone answers. An offer whose certificate is not
//! pinned is refused before any answer is made, and the certificate the
//! handshake presents is checked again once the connection is up, so no
//! request is read and no byte is answered for a peer that is not linked.

use crate::poison::Recover;
use std::collections::VecDeque;
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use super::asks::{Conn, Pool, Reply};
use super::protocol::Answer;
use super::protocol::{self, Incoming};
use super::stun::Stun;
use super::{DisconnectReason, Route};
use str0m::change::{SdpAnswer, SdpOffer};
use str0m::channel::ChannelId;
use str0m::config::DtlsCert;
use str0m::net::{Protocol, Receive};
use str0m::{Event, IceConnectionState, Input, Output, Rtc, RtcConfig};
use veloq_link::sockets::{Arrival, Sockets};

/// The longest the loop sleeps when str0m asks for no earlier wake. `Peer::stop`
/// ends a read at once with a datagram, so this only bounds a stuck timer.
const STOP_POLL: Duration = Duration::from_secs(5);

/// How long the loop sleeps at most while reply frames wait for room in a
/// channel's send buffer.
const DRAIN_POLL: Duration = Duration::from_millis(5);

/// The longest the loop spends getting a farewell out once it is stopped.
const FAREWELL_LIMIT: Duration = Duration::from_millis(300);

/// The longest between two looks at whether the library changed.
const CHANGE_POLL: Duration = Duration::from_secs(1);

/// How long an accepted offer may take to become an admitted connection. A
/// client that sends no connectivity check never connects, and without this
/// its thread and socket would be held until the app is backgrounded.
pub(super) const SETUP_LIMIT: Duration = Duration::from_secs(15);

/// The most bytes of messages the phone sends unasked (busy, refusals and
/// change events) that may wait in the outbox. A browser that sends asks and
/// never reads would otherwise grow them without bound, and past this the
/// connection ends. Worker replies are bounded separately, by the ask limit.
const MAX_UNASKED_BYTES: usize = 64 * 1024;

/// One message waiting in the outbox: its channel, the message, whether it is
/// the last of a worker's reply (the one whose leaving the queue releases the
/// ask it answers), and whether the phone sent it unasked.
type Frame = (ChannelId, super::protocol::Message, bool, bool);

/// Reply messages waiting for room in a channel's send buffer, oldest first.
struct Outbox {
    frames: VecDeque<Frame>,
    /// Replies that left the queue, written or dropped, since the connection
    /// last took the count with `take_released`.
    released: usize,
    /// The protocol version the page last asked in, which the messages the
    /// phone sends unasked (a change, a farewell, a refusal) are written in.
    wire: u32,
}

impl Default for Outbox {
    fn default() -> Self {
        Self {
            frames: VecDeque::new(),
            released: 0,
            wire: super::protocol::PROTOCOL_VERSION,
        }
    }
}

impl Outbox {
    /// Queue a worker's [`Answer`](super::protocol::Answer), text or raw bytes.
    fn push_answer(&mut self, channel: ChannelId, answer: &super::protocol::Answer, wire: u32) {
        self.push_messages(channel, answer.messages(wire));
    }

    /// Queue a refusal in the format of protocol `wire`. It answers no ask a
    /// worker took, so its leaving releases nothing. False when the unasked
    /// messages queued have reached [`MAX_UNASKED_BYTES`], and then nothing
    /// was queued.
    fn push_refusal(&mut self, channel: ChannelId, reply: &str, wire: u32) -> bool {
        self.push_unasked(channel, reply, wire)
    }

    /// The bytes of unasked messages still waiting for room in the channel.
    fn unasked_bytes(&self) -> usize {
        self.frames
            .iter()
            .filter(|(_, _, _, unasked)| *unasked)
            .map(|(_, message, _, _)| message.bytes.len())
            .sum()
    }

    fn push_unasked(&mut self, channel: ChannelId, text: &str, wire: u32) -> bool {
        if self.unasked_bytes() >= MAX_UNASKED_BYTES {
            return false;
        }
        for message in super::protocol::messages(text, wire) {
            self.frames.push_back((channel, message, false, true));
        }
        true
    }

    fn push_messages(&mut self, channel: ChannelId, messages: Vec<super::protocol::Message>) {
        if messages.is_empty() {
            self.released += 1;
        }
        let last = messages.len().saturating_sub(1);
        for (at, message) in messages.into_iter().enumerate() {
            self.frames.push_back((channel, message, at == last, false));
        }
    }

    /// Queue a message the phone sends unasked, in the format the page last
    /// asked in. It answers no ask, so its leaving releases nothing. False
    /// when the unasked messages queued have reached [`MAX_UNASKED_BYTES`],
    /// and then nothing was queued.
    fn push(&mut self, channel: ChannelId, text: &str) -> bool {
        self.push_unasked(channel, text, self.wire)
    }

    /// The replies that left the queue since the last call.
    fn take_released(&mut self) -> usize {
        std::mem::take(&mut self.released)
    }

    /// Forget every queued message, counting the replies among them.
    fn clear(&mut self) {
        self.released += self.frames.iter().filter(|(_, _, last, _)| *last).count();
        self.frames.clear();
    }

    fn is_empty(&self) -> bool {
        self.frames.is_empty()
    }

    /// The bytes of every message still waiting for room in the channel.
    #[cfg(test)]
    fn queued_bytes(&self) -> usize {
        self.frames
            .iter()
            .map(|(_, message, _, _)| message.bytes.len())
            .sum()
    }

    /// Forget the frames not yet written of the reply to ask `id`.
    fn drop_reply(&mut self, id: u64) {
        let Some(id) = super::protocol::frame_id(id) else {
            return;
        };
        let mut released = 0;
        self.frames.retain(|(_, message, last, _)| {
            let drop = super::protocol::reply_id(message) == Some(id);
            if drop && *last {
                released += 1;
            }
            !drop
        });
        self.released += released;
    }

    /// Write frames while the send buffer has room for the next one. A frame
    /// the buffer refuses stays at the head. Whether any frame was written,
    /// or an error when a channel is broken.
    fn flush(&mut self, rtc: &mut Rtc) -> Result<bool, ()> {
        let mut wrote = false;
        while let Some((id, message, last, _)) = self.frames.front() {
            let last = *last;
            let Some(mut channel) = rtc.channel(*id) else {
                self.released += usize::from(last);
                self.frames.pop_front();
                continue;
            };
            match channel.write(message.binary, &message.bytes) {
                Ok(true) => {
                    self.released += usize::from(last);
                    self.frames.pop_front();
                    wrote = true;
                }
                Ok(false) => break,
                Err(error) => {
                    log::warn!("remote link: a reply could not be written: {error}");
                    return Err(());
                }
            }
        }
        Ok(wrote)
    }
}

/// What one datagram read gave.
pub(super) enum Received {
    /// A datagram, now in the buffer, from `source` to the phone's `local`.
    Packet {
        source: SocketAddr,
        local: SocketAddr,
    },
    /// Nothing arrived within the wait.
    Idle,
    /// Nothing more will arrive.
    Ended,
}

/// Where a connection's datagrams come from and go. A relayed connection owns
/// a socket on each address it offered; a direct one reads what the listener
/// routes to it and sends through the listener's socket.
pub(super) trait Transport: Send + 'static {
    /// The address datagrams to this connection arrive at, the first of them
    /// when there are several.
    fn local(&self) -> SocketAddr;
    /// Send one datagram from the phone's address `from`.
    fn send(&self, contents: &[u8], from: SocketAddr, to: SocketAddr);
    /// Wait up to `wait` for a datagram, leaving it in `buf`.
    fn receive(&mut self, buf: &mut Vec<u8>, wait: Duration) -> Received;
}

impl Transport for Sockets {
    fn local(&self) -> SocketAddr {
        self.first()
    }

    fn send(&self, contents: &[u8], from: SocketAddr, to: SocketAddr) {
        Sockets::send(self, contents, from, to);
    }

    fn receive(&mut self, buf: &mut Vec<u8>, wait: Duration) -> Received {
        buf.resize(2000, 0);
        match Sockets::receive(self, buf, wait) {
            Arrival::Packet { len, source, local } => {
                buf.truncate(len);
                Received::Packet { source, local }
            }
            Arrival::Idle => Received::Idle,
            Arrival::Ended => Received::Ended,
        }
    }
}

/// How an empty datagram reaches a connection's read, to end it at once.
#[derive(Clone)]
pub(super) enum Wake {
    /// An empty datagram to the connection's own socket.
    Socket(SocketAddr),
    /// An empty packet into the queue the connection reads.
    Queue(std::sync::mpsc::SyncSender<(Vec<u8>, SocketAddr)>),
}

/// What the connection asks of the engine. `answer` runs on a worker thread,
/// and several asks of one connection may be in it at once.
pub trait Gate: Send + Sync + 'static {
    /// Whether a peer presenting this certificate fingerprint may connect.
    fn is_pinned(&self, fingerprint: &str) -> bool;
    /// Whether the pair behind this fingerprint sets up under a seal, so a
    /// plain offer naming it is refused whatever it copies.
    fn requires_sealed(&self, _fingerprint: &str) -> bool {
        false
    }
    /// The answer to one request from a peer that may connect. `presented`
    /// is the certificate the peer's connection presented, `local` the
    /// phone's own.
    fn answer(&self, presented: &str, local: &str, request: &str) -> String;
    /// Whether answering this request waits on the phone's app, for as long as
    /// the athlete takes. Such an ask runs on a thread of its own, so it holds
    /// no worker the other reads need. A wrapper must forward it, so it has
    /// no default.
    fn waits_on_phone(&self, request: &str) -> bool;
    /// [`Gate::answer`] for a method whose answer may be raw bytes. The default
    /// answers with the text.
    fn answer_bytes(&self, presented: &str, local: &str, request: &str) -> Answer {
        Answer::Text(self.answer(presented, local, request))
    }
    /// A pinned peer's connection came up. `from` is the address the peer's
    /// packets arrive from, when one has arrived, `local` the phone's own
    /// socket address, and `route` how the connection was set up.
    fn connected(
        &self,
        connection: u32,
        fingerprint: &str,
        from: Option<SocketAddr>,
        local: SocketAddr,
        route: Route,
    );
    /// A pinned peer's connection ended. `reason` is why the phone ended it,
    /// none when the peer left or the connection failed.
    fn disconnected(&self, connection: u32, fingerprint: &str, reason: Option<DisconnectReason>);
    /// A stamp that differs from the last one when the library has changed,
    /// or nothing when it cannot be read.
    fn changed(&self) -> Option<u64>;
    /// The feed's revision the next `sync.changes` settles at, when the
    /// library keeps one.
    fn revision(&self) -> Option<u64> {
        None
    }
    /// One binary message from a pinned peer, which carries part of a
    /// collection on its way in. The default takes none.
    fn frame(&self, _presented: &str, _bytes: &[u8]) {}
}

/// Why an offer was not answered.
#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    Malformed(String),
    NotPinned,
    Network(String),
    /// The engine could not read or keep what the connection needs.
    Engine(String),
    /// A connection for this browser is already being set up, so this offer
    /// is refused before any of that work starts.
    Busy,
    /// A plain offer from a pair that sets up under a seal, which anyone who
    /// read an earlier offer could have copied.
    NotSealed,
}

/// How a connection is ended from outside its own thread: the flag its loop
/// reads, the reason the browser is told, and the wake that ends its read.
#[derive(Clone)]
pub(super) struct Ending {
    stop: Arc<AtomicBool>,
    reason: Arc<Mutex<Option<DisconnectReason>>>,
    wake: Wake,
}

impl Ending {
    /// Ask the connection to end with `reason` without waiting for its thread.
    /// The thread ends on its own, and the peer that holds it is dropped later.
    fn signal(&self, reason: DisconnectReason) {
        *self.reason.lock_recover() = Some(reason);
        self.stop.store(true, Ordering::Relaxed);
        self.wake();
    }

    /// An empty datagram ends the thread's read now; the loop drops it.
    fn wake(&self) {
        match &self.wake {
            Wake::Socket(address) => {
                if let Ok(waker) = UdpSocket::bind(SocketAddr::new(
                    if address.is_ipv4() {
                        IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED)
                    } else {
                        IpAddr::V6(std::net::Ipv6Addr::UNSPECIFIED)
                    },
                    0,
                )) {
                    let _ = waker.send_to(&[], address);
                }
            }
            Wake::Queue(queue) => {
                let _ = queue.try_send((Vec::new(), SocketAddr::from(([0, 0, 0, 0], 0))));
            }
        }
    }
}

/// A served connection. Dropping it leaves the thread running until the peer
/// leaves; `stop` ends it now.
pub struct Peer {
    /// Names this connection to the gate and to whoever ends it.
    id: u32,
    ending: Ending,
    /// Set once the connection is admitted. Before that it is a pending setup.
    up: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

/// The address a datagram sent to a socket bound to `bound` reaches: an
/// unspecified bound address is reached through the loopback of its family.
fn wake_address(bound: SocketAddr) -> SocketAddr {
    let ip = match bound.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::V4(std::net::Ipv4Addr::LOCALHOST),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::V6(std::net::Ipv6Addr::LOCALHOST),
        ip => ip,
    };
    SocketAddr::new(ip, bound.port())
}

/// The id of the next connection, unique for the life of the process.
static NEXT_ID: AtomicU32 = AtomicU32::new(1);

fn next_id() -> u32 {
    NEXT_ID.fetch_add(1, Ordering::Relaxed)
}

impl Peer {
    /// The id the gate was told when this connection came up.
    pub fn id(&self) -> u32 {
        self.id
    }

    /// End the connection and wait for its thread. The browser is told
    /// `reason` on the open channel first, within a bounded time.
    pub fn stop(self, reason: DisconnectReason) {
        *self.ending.reason.lock_recover() = Some(reason);
        self.end();
    }

    /// End the connection and wait for its thread, saying nothing to the
    /// client, which finds the connection lost and may dial again.
    pub fn stop_silently(self) {
        self.end();
    }

    fn end(mut self) {
        self.ending.stop.store(true, Ordering::Relaxed);
        self.ending.wake();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }

    /// A connection that only waits to be stopped, for tests of what the
    /// service does with the connections it holds.
    #[cfg(test)]
    pub(crate) fn idle() -> Peer {
        Self::idle_observed().0
    }

    /// [`Peer::idle`] with the reason it is stopped with, once it is.
    #[cfg(test)]
    pub(crate) fn idle_observed() -> (Peer, Arc<Mutex<Option<DisconnectReason>>>) {
        let stop = Arc::new(AtomicBool::new(false));
        let thread = {
            let stop = Arc::clone(&stop);
            std::thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    std::thread::sleep(std::time::Duration::from_millis(2));
                }
            })
        };
        let reason = Arc::new(Mutex::new(None));
        let peer = Peer {
            id: next_id(),
            ending: Ending {
                stop,
                reason: Arc::clone(&reason),
                wake: Wake::Socket(SocketAddr::from(([127, 0, 0, 1], 9))),
            },
            up: Arc::new(AtomicBool::new(true)),
            thread: Some(thread),
        };
        (peer, reason)
    }

    /// Whether the connection is still being set up.
    pub fn is_pending(&self) -> bool {
        !self.up.load(Ordering::Relaxed)
    }

    /// Whether the connection has ended.
    pub fn is_finished(&self) -> bool {
        self.thread
            .as_ref()
            .is_none_or(|thread| thread.is_finished())
    }
}

pub use veloq_link::pairing::offered_fingerprint;

/// A fingerprint's hash name and hex in the one spelling pins are kept under.
fn normalise(hash: &str, hex: &str) -> String {
    veloq_link::pairing::spelled(&format!("{hash} {hex}")).unwrap_or_default()
}

/// Parse an offer and refuse it unless the browser that made it is pinned.
/// Does no network or disk work, so an offer from a stranger costs nothing.
pub fn check_pinned(offer: &str, gate: &dyn Gate) -> Result<SdpOffer, Refusal> {
    super::install_crypto();
    let offer: SdpOffer =
        serde_json::from_str(offer).map_err(|error| Refusal::Malformed(error.to_string()))?;
    let offered = offered_fingerprint(&offer.to_sdp_string()).ok_or(Refusal::NotPinned)?;
    if !gate.is_pinned(&offered) {
        return Err(Refusal::NotPinned);
    }
    if gate.requires_sealed(&offered) {
        return Err(Refusal::NotSealed);
    }
    Ok(offer)
}

/// Answer a browser's offer and serve the connection on its own thread, on a
/// socket at each of `addresses`, all of which the answer names. Returns the answer as the JSON a browser sets as
/// its remote description. With `stun`, the phone first learns its public
/// address from that server and offers it beside the local ones; a server that
/// does not answer leaves the local addresses alone.
pub fn accept(
    offer: &str,
    cert: DtlsCert,
    addresses: &[IpAddr],
    gate: Arc<dyn Gate>,
    stun: Option<Stun>,
) -> Result<(String, Peer), Refusal> {
    accept_polling(offer, cert, addresses, gate, stun, STOP_POLL, SETUP_LIMIT)
}

/// `accept` with the longest idle sleep the loop takes given.
fn accept_polling(
    offer: &str,
    cert: DtlsCert,
    addresses: &[IpAddr],
    gate: Arc<dyn Gate>,
    stun: Option<Stun>,
    poll: Duration,
    setup: Duration,
) -> Result<(String, Peer), Refusal> {
    let offer = check_pinned(offer, gate.as_ref())?;

    let sockets =
        Sockets::open(addresses, stun).map_err(|error| Refusal::Network(error.to_string()))?;
    let mut rtc = RtcConfig::new().set_dtls_cert(cert).build(Instant::now());
    sockets.offer_in(&mut rtc).map_err(Refusal::Network)?;
    let answer: SdpAnswer = rtc
        .sdp_api()
        .accept_offer(offer)
        .map_err(|error| Refusal::Malformed(error.to_string()))?;
    let answer =
        serde_json::to_string(&answer).map_err(|error| Refusal::Malformed(error.to_string()))?;

    let wake = Wake::Socket(wake_address(sockets.first()));
    let terms = Terms {
        gate,
        stun_server: stun.map(|s| s.server),
        poll,
        setup,
        first: None,
        own: None,
        route: Route::Relay,
    };
    let served = spawn(rtc, sockets, wake, terms)?;
    Ok((answer, served))
}

/// The phone's own certificate fingerprint, in the spelling pins are kept in.
fn local_fingerprint(rtc: &mut Rtc) -> String {
    let shown = rtc.direct_api().local_dtls_fingerprint().to_string();
    let (hash, hex) = shown.split_once(' ').unwrap_or((&shown, ""));
    normalise(hash, hex)
}

/// What a served connection is held to.
pub(super) struct Terms {
    pub gate: Arc<dyn Gate>,
    /// A server whose datagrams are not the peer's.
    pub stun_server: Option<SocketAddr>,
    /// The longest idle sleep of the loop.
    pub poll: Duration,
    /// How long the connection may take to be admitted.
    pub setup: Duration,
    /// The address the datagram that began the connection came from, when the
    /// caller has already handed that datagram to the connection.
    pub first: Option<SocketAddr>,
    /// The phone's own certificate fingerprint, when the connection presents
    /// another: the pairing proofs bind the phone's own, whatever the
    /// handshake showed. None reads it from the connection.
    pub own: Option<String>,
    /// How the connection was set up, which the history keeps.
    pub route: Route,
}

/// Serve `rtc` over `transport` on a thread of its own.
pub(super) fn spawn<T: Transport>(
    mut rtc: Rtc,
    transport: T,
    wake: Wake,
    terms: Terms,
) -> Result<Peer, Refusal> {
    let Terms {
        gate,
        stun_server,
        poll,
        setup,
        first,
        own,
        route,
    } = terms;
    let local_fingerprint = own.unwrap_or_else(|| local_fingerprint(&mut rtc));
    let pool = Pool::shared().map_err(|error| Refusal::Network(error.to_string()))?;
    let ending = Ending {
        stop: Arc::new(AtomicBool::new(false)),
        reason: Arc::new(Mutex::new(None)),
        wake,
    };
    let up = Arc::new(AtomicBool::new(false));
    let came_up = Arc::clone(&up);
    let id = next_id();
    let thread_ending = ending.clone();
    let thread = std::thread::Builder::new()
        .name("remote-peer".into())
        .spawn(move || {
            let _registered = Registration(id);
            serve(
                id,
                rtc,
                transport,
                gate,
                &pool,
                &local_fingerprint,
                &thread_ending,
                stun_server,
                poll,
                setup,
                &came_up,
                first,
                route,
            )
        })
        .map_err(|error| Refusal::Network(error.to_string()))?;
    Ok(Peer {
        id,
        ending,
        up,
        thread: Some(thread),
    })
}

/// Established connections one linked device may hold at once. Its browser
/// tabs share its certificate, so a few are allowed.
pub(crate) const MAX_ESTABLISHED: usize = 4;

/// An admitted connection, held until its thread ends.
struct Established {
    id: u32,
    fingerprint: String,
    ending: Ending,
}

/// The admitted connections, oldest first, from the relayed link and every
/// direct listener alike, since both are served by [`serve`].
static ESTABLISHED: Mutex<Vec<Established>> = Mutex::new(Vec::new());

/// Record connection `id` of `fingerprint` as admitted, and end the oldest
/// connections of that fingerprint beyond [`MAX_ESTABLISHED`] with
/// `Disconnected`. Called when a connection comes up, so a connection still
/// being set up cannot end one that works.
fn admit(id: u32, fingerprint: &str, ending: Ending) {
    let ended = admit_into(
        &mut ESTABLISHED.lock_recover(),
        Established {
            id,
            fingerprint: fingerprint.to_owned(),
            ending,
        },
    );
    for ending in ended {
        ending.signal(DisconnectReason::Disconnected);
    }
}

/// Add `next` to `held` and take out the oldest entries of its fingerprint
/// that exceed the cap, returning how each ended.
fn admit_into(held: &mut Vec<Established>, next: Established) -> Vec<Ending> {
    let fingerprint = next.fingerprint.clone();
    held.push(next);
    let over = held
        .iter()
        .filter(|entry| entry.fingerprint == fingerprint)
        .count()
        .saturating_sub(MAX_ESTABLISHED);
    held.extract_if(.., |entry| entry.fingerprint == fingerprint)
        .take(over)
        .map(|entry| entry.ending)
        .collect()
}

/// Forget connection `id` once its thread has ended.
fn release(id: u32) {
    ESTABLISHED.lock_recover().retain(|entry| entry.id != id);
}

/// Holds a connection's place in [`ESTABLISHED`] for as long as its thread
/// runs, so a panic on the thread releases it too.
struct Registration(u32);

impl Drop for Registration {
    fn drop(&mut self) {
        release(self.0);
    }
}

/// Established connections of `fingerprint`, for the tests of the cap.
#[cfg(test)]
pub(crate) fn established_for(fingerprint: &str) -> usize {
    ESTABLISHED
        .lock_recover()
        .iter()
        .filter(|entry| entry.fingerprint == fingerprint)
        .count()
}

/// A peer whose certificate was pinned when the connection came up.
struct Admitted {
    fingerprint: String,
    asks: Arc<Conn>,
    replies: Receiver<Reply>,
}

impl Admitted {
    /// Move the replies the workers have made into the outbox.
    fn collect(&self, outbox: &mut Outbox) {
        while let Ok((channel, reply, wire)) = self.replies.try_recv() {
            outbox.push_answer(channel, &reply, wire);
        }
        self.asks.release(outbox.take_released());
    }

    /// Tell the connection which replies have left the outbox.
    fn settle(&self, outbox: &mut Outbox) {
        self.asks.release(outbox.take_released());
    }
}

#[allow(clippy::too_many_arguments)]
fn serve<T: Transport>(
    id: u32,
    mut rtc: Rtc,
    mut transport: T,
    gate: Arc<dyn Gate>,
    pool: &Pool,
    fingerprint: &str,
    ending: &Ending,
    stun_server: Option<SocketAddr>,
    poll: Duration,
    setup: Duration,
    up: &AtomicBool,
    first: Option<SocketAddr>,
    route: Route,
) {
    let begun = Instant::now();
    let mut admitted: Option<Admitted> = None;
    let mut outbox = Outbox::default();
    let mut stamp: Option<u64> = None;
    let mut channel: Option<ChannelId> = None;
    let mut looked = Instant::now();
    let mut buf = vec![0u8; 2000];
    let mut last_source = first;
    let mut local = transport.local();
    while rtc.is_alive() && !ending.stop.load(Ordering::Relaxed) {
        if admitted.is_some() {
            up.store(true, Ordering::Relaxed);
        } else if begun.elapsed() >= setup {
            break;
        }
        let deadline = match rtc.poll_output() {
            Ok(Output::Timeout(at)) => {
                if let Some(admitted) = &admitted {
                    admitted.collect(&mut outbox);
                }
                let flushed = outbox.flush(&mut rtc);
                if let Some(admitted) = &admitted {
                    admitted.settle(&mut outbox);
                }
                match flushed {
                    Err(()) => break,
                    Ok(true) => continue,
                    Ok(false) => at,
                }
            }
            Ok(Output::Transmit(out)) => {
                transport.send(&out.contents, out.source, out.destination);
                continue;
            }
            Ok(Output::Event(event)) => {
                if let Event::ChannelOpen(id, _) = &event {
                    channel = Some(*id);
                }
                let was_admitted = admitted.is_some();
                if !on_event(
                    id,
                    &mut rtc,
                    event,
                    &gate,
                    pool,
                    fingerprint,
                    (last_source, local, route),
                    &mut admitted,
                    &mut outbox,
                ) {
                    break;
                }
                if !was_admitted && let Some(admitted) = &admitted {
                    admit(id, &admitted.fingerprint, ending.clone());
                }
                if admitted.is_some() && stamp.is_none() {
                    stamp = gate.changed();
                    looked = Instant::now();
                }
                continue;
            }
            Err(_) => break,
        };
        if admitted.is_some() && looked.elapsed() >= CHANGE_POLL {
            looked = Instant::now();
            if let Some(now) = gate.changed() {
                if stamp.is_some_and(|seen| seen != now)
                    && let Some(channel) = channel
                {
                    outbox.push(channel, &announcement(now, gate.revision()));
                }
                stamp = Some(now);
            }
        }
        let mut wait = deadline.saturating_duration_since(Instant::now()).min(poll);
        if admitted.is_none() {
            wait = wait.min(setup.saturating_sub(begun.elapsed()));
        }
        if admitted.is_some() {
            // The library is looked at about once a second however long the
            // idle poll is, so a change reaches the browser on time.
            wait = wait.min(CHANGE_POLL.saturating_sub(looked.elapsed()));
        }
        if !outbox.is_empty() || admitted.as_ref().is_some_and(|a| a.asks.busy()) {
            wait = wait.min(DRAIN_POLL);
        }
        if wait.is_zero() {
            if rtc.handle_input(Input::Timeout(Instant::now())).is_err() {
                break;
            }
            continue;
        }
        let input = match transport.receive(&mut buf, wait) {
            Received::Packet {
                source,
                local: arrived_at,
            } => {
                if buf.is_empty() || Some(source) == stun_server {
                    continue;
                }
                let Ok(contents) = buf.as_slice().try_into() else {
                    continue;
                };
                last_source = Some(source);
                local = arrived_at;
                Input::Receive(
                    Instant::now(),
                    Receive {
                        proto: Protocol::Udp,
                        source,
                        destination: local,
                        contents,
                    },
                )
            }
            Received::Idle => Input::Timeout(Instant::now()),
            Received::Ended => break,
        };
        if rtc.handle_input(input).is_err() {
            break;
        }
    }
    let reason = *ending.reason.lock_recover();
    if let Some(reason) = reason
        && let Some(channel) = channel
        && rtc.is_alive()
    {
        say_farewell(&mut rtc, &transport, &mut outbox, channel, reason);
    }
    rtc.disconnect();
    if let Some(admitted) = admitted {
        admitted.asks.close();
        gate.disconnected(id, &admitted.fingerprint, reason);
    }
}

/// The unsolicited frame that tells a browser why the phone is leaving. It
/// goes under request id 0, as the change announcement does.
fn farewell(reason: DisconnectReason) -> String {
    serde_json::json!({ "event": "farewell", "reason": reason }).to_string()
}

/// Send the farewell on the open channel, for no longer than
/// `FAREWELL_LIMIT`. Replies still queued are dropped first: the connection
/// is ending, and a browser mid-way through a large reply would otherwise wait
/// behind it and be cut off as it would be without a reason.
fn say_farewell(
    rtc: &mut Rtc,
    transport: &impl Transport,
    outbox: &mut Outbox,
    channel: ChannelId,
    reason: DisconnectReason,
) {
    outbox.clear();
    outbox.push(channel, &farewell(reason));
    let until = Instant::now() + FAREWELL_LIMIT;
    while Instant::now() < until {
        if outbox.flush(rtc).is_err() {
            break;
        }
        match rtc.poll_output() {
            Ok(Output::Transmit(out)) => {
                transport.send(&out.contents, out.source, out.destination);
            }
            Ok(Output::Event(_)) => {}
            Ok(Output::Timeout(_)) if !outbox.is_empty() => {
                if rtc.handle_input(Input::Timeout(Instant::now())).is_err() {
                    break;
                }
            }
            Ok(Output::Timeout(_)) | Err(_) => break,
        }
    }
}

/// The unsolicited frame that tells a browser the library changed. It goes
/// under request id 0, which no request uses.
fn announcement(generation: u64, revision: Option<u64>) -> String {
    let mut event = serde_json::json!({ "event": "changed", "generation": generation });
    if let Some(revision) = revision {
        event["revision"] = revision.into();
    }
    event.to_string()
}

/// Act on one event. False ends the connection.
#[allow(clippy::too_many_arguments)]
fn on_event(
    id: u32,
    rtc: &mut Rtc,
    event: Event,
    gate: &Arc<dyn Gate>,
    pool: &Pool,
    local: &str,
    link: (Option<SocketAddr>, SocketAddr, Route),
    admitted: &mut Option<Admitted>,
    outbox: &mut Outbox,
) -> bool {
    match event {
        Event::Connected => {
            let presented = rtc
                .direct_api()
                .remote_dtls_fingerprint()
                .map(|fingerprint| {
                    let shown = fingerprint.to_string();
                    let (hash, hex) = shown.split_once(' ').unwrap_or((&shown, ""));
                    normalise(hash, hex)
                });
            match presented {
                Some(fingerprint) if gate.is_pinned(&fingerprint) => {
                    gate.connected(id, &fingerprint, link.0, link.1, link.2);
                    let (asks, replies) = Conn::new(Arc::clone(gate), &fingerprint, local);
                    *admitted = Some(Admitted {
                        fingerprint,
                        asks,
                        replies,
                    });
                    true
                }
                _ => false,
            }
        }
        Event::ChannelData(data) => {
            let Some(admitted) = admitted.as_ref() else {
                return true;
            };
            if data.binary {
                gate.frame(&admitted.fingerprint, &data.data);
                return true;
            }
            let Ok(request) = std::str::from_utf8(&data.data) else {
                return true;
            };
            match protocol::incoming(request) {
                Incoming::Cancel(id) => {
                    admitted.asks.cancel(id);
                    // A reply made just before the cancel is not sent.
                    admitted.collect(outbox);
                    outbox.drop_reply(id);
                    admitted.settle(outbox);
                }
                Incoming::Ask(id) => {
                    if let Some(refused) = protocol::refusal(request) {
                        return outbox.push_refusal(
                            data.id,
                            &refused,
                            protocol::MIN_PROTOCOL_VERSION,
                        );
                    }
                    outbox.wire = protocol::wire_of(request);
                    if !admitted.asks.submit(pool, data.id, id, request)
                        && !outbox.push(data.id, &protocol::busy(id))
                    {
                        return false;
                    }
                }
                Incoming::Refuse(id) => {
                    // A frame cannot hold this id, so the refusal is the one text reply.
                    outbox.wire = protocol::wire_of(request);
                    return outbox.push_refusal(
                        data.id,
                        &protocol::refused(id),
                        protocol::MIN_PROTOCOL_VERSION,
                    );
                }
                Incoming::Ignore => {}
            }
            true
        }
        Event::IceConnectionStateChange(IceConnectionState::Disconnected) => false,
        // The other end closed the connection.
        Event::Closed => false,
        _ => true,
    }
}

#[cfg(test)]
#[path = "tests/peer.rs"]
mod tests;
