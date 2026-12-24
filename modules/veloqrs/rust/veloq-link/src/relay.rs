//! A relay anyone can run.
//!
//! A relay joins the phone and a client long enough to swap the offer, the
//! answer and their ICE candidates, then forgets them. The rules are the ones
//! Veloq's own relay holds: two seats to a room, a newcomer displaces the
//! oldest, only setup messages pass, each at most [`MAX_MESSAGE_BYTES`], each
//! peer gets [`MAX_MESSAGES_PER_PEER`], and a room closes [`ROOM_TTL`] after its
//! first peer joined. Nothing is written anywhere. The server speaks plain
//! WebSocket at `/link/<room>`: put a TLS proxy in front of it for `wss`.
//!
//! [`Rooms`] is the rules with no sockets, and [`serve`] puts them on a
//! listener.

use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::Value;
use tungstenite::Message;
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::http::StatusCode;

use crate::is_room_id;

/// The phone and the client.
pub const MAX_PEERS: usize = 2;
pub const MAX_MESSAGE_BYTES: usize = 16 * 1024;
pub const MAX_MESSAGES_PER_PEER: usize = 256;
pub const ROOM_TTL: Duration = Duration::from_secs(10 * 60);
/// A seat that has pinged and then been quiet this long lost its path.
pub const SILENCE_LIMIT: Duration = Duration::from_secs(60);
pub const PING: &str = r#"{"type":"ping"}"#;
pub const PONG: &str = r#"{"type":"pong"}"#;
/// The path a room id is appended to.
pub const PATH: &str = "/link/";

const SETUP_TYPES: [&str; 4] = ["offer", "answer", "ice", "bye"];

/// Whether `message` is a connection setup message this relay forwards.
pub fn is_setup_message(message: &str) -> bool {
    if message.len() > MAX_MESSAGE_BYTES {
        return false;
    }
    match serde_json::from_str::<Value>(message) {
        Ok(Value::Object(fields)) => fields
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|kind| SETUP_TYPES.contains(&kind)),
        _ => false,
    }
}

/// What a seat is told.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Out {
    Text(String),
    /// The seat was displaced, over budget or the room expired.
    Close,
}

/// What became of a message a seat sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Forwarded,
    Dropped,
    Ponged,
    OverBudget,
}

/// What a relay reports about its rooms: never a room id, a message or an address.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Notice {
    /// A device took a seat.
    Joined,
    /// Both seats of a room are now held, so the two devices can connect.
    Met,
}

struct Seat {
    id: u64,
    tx: Sender<Out>,
    sent: usize,
    last_ping: Option<Instant>,
}

struct Room {
    opened: Instant,
    seats: Vec<Seat>,
}

/// Every open room. A room exists while it holds a seat.
#[derive(Default)]
pub struct Rooms {
    rooms: HashMap<String, Room>,
    next: u64,
}

impl Rooms {
    /// Seat a peer in `room`, displacing the oldest seat when it is full, and
    /// tell both peers once there are two. Returns the seat's id.
    pub fn join(&mut self, room: &str, tx: Sender<Out>, now: Instant) -> u64 {
        self.next += 1;
        let id = self.next;
        let held = self.rooms.entry(room.to_owned()).or_insert_with(|| Room {
            opened: now,
            seats: Vec::new(),
        });
        while held.seats.len() >= MAX_PEERS {
            let _ = held.seats.remove(0).tx.send(Out::Close);
        }
        held.seats.push(Seat {
            id,
            tx,
            sent: 0,
            last_ping: None,
        });
        if held.seats.len() == MAX_PEERS {
            for seat in &held.seats {
                let _ = seat.tx.send(Out::Text(r#"{"type":"peer"}"#.into()));
            }
        }
        id
    }

    /// [`Rooms::join`], also returning what it reports: the seat taken, and
    /// the meeting when this seat completes the room's two.
    pub fn join_reporting(
        &mut self,
        room: &str,
        tx: Sender<Out>,
        now: Instant,
    ) -> (u64, Vec<Notice>) {
        let before = self.seats(room);
        let id = self.join(room, tx, now);
        let mut notices = vec![Notice::Joined];
        if before < MAX_PEERS && self.seats(room) == MAX_PEERS {
            notices.push(Notice::Met);
        }
        (id, notices)
    }

    fn seats(&self, room: &str) -> usize {
        self.rooms.get(room).map_or(0, |held| held.seats.len())
    }

    /// Pass a message from seat `id` on to the others in its room.
    pub fn message(&mut self, room: &str, id: u64, text: &str, now: Instant) -> Outcome {
        let Some(held) = self.rooms.get_mut(room) else {
            return Outcome::Dropped;
        };
        let Some(me) = held.seats.iter().position(|seat| seat.id == id) else {
            return Outcome::Dropped;
        };
        if text == PING {
            held.seats[me].last_ping = Some(now);
            let _ = held.seats[me].tx.send(Out::Text(PONG.into()));
            return Outcome::Ponged;
        }
        if held.seats[me].sent >= MAX_MESSAGES_PER_PEER {
            return Outcome::OverBudget;
        }
        if !is_setup_message(text) {
            return Outcome::Dropped;
        }
        held.seats[me].sent += 1;
        for (index, seat) in held.seats.iter().enumerate() {
            if index != me {
                let _ = seat.tx.send(Out::Text(text.to_owned()));
            }
        }
        Outcome::Forwarded
    }

    /// Whether the seat should still be held: it exists, its room is within
    /// [`ROOM_TTL`] and it has not gone quiet after pinging.
    pub fn holds(&self, room: &str, id: u64, now: Instant) -> bool {
        self.rooms.get(room).is_some_and(|held| {
            now.duration_since(held.opened) < ROOM_TTL
                && held.seats.iter().any(|seat| {
                    seat.id == id
                        && seat
                            .last_ping
                            .is_none_or(|ping| now.duration_since(ping) <= SILENCE_LIMIT)
                })
        })
    }

    /// Free seat `id`, and the room with its last seat.
    pub fn leave(&mut self, room: &str, id: u64) {
        if let Some(held) = self.rooms.get_mut(room) {
            held.seats.retain(|seat| seat.id != id);
            if held.seats.is_empty() {
                self.rooms.remove(room);
            }
        }
    }

    pub fn open_rooms(&self) -> usize {
        self.rooms.len()
    }
}

/// A running relay.
pub struct Server {
    pub address: SocketAddr,
    stop: Arc<AtomicBool>,
}

impl Server {
    /// Stop accepting. Connections already open finish on their own.
    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop();
    }
}

/// What a relay tells its operator as devices come and go.
pub type Observer = Arc<dyn Fn(Notice) + Send + Sync>;

/// The certificate chain and key a relay serves `wss` with.
#[derive(Clone)]
pub struct Tls(Arc<rustls::ServerConfig>);

impl Tls {
    /// Read a PEM certificate chain and a PEM private key. The error names what is wrong.
    pub fn from_pem(cert: &[u8], key: &[u8]) -> Result<Tls, String> {
        use rustls_pki_types::pem::PemObject;
        use rustls_pki_types::{CertificateDer, PrivateKeyDer};
        let chain = CertificateDer::pem_slice_iter(cert)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("the certificate file is not PEM certificates: {e}"))?;
        if chain.is_empty() {
            return Err("the certificate file holds no certificate".to_owned());
        }
        let key = PrivateKeyDer::from_pem_slice(key)
            .map_err(|e| format!("the key file is not a PEM private key: {e}"))?;
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(chain, key)
        .map_err(|e| format!("the certificate and key do not go together: {e}"))?;
        Ok(Tls(Arc::new(config)))
    }
}

/// A connection a room is served over, which can bound how long one read waits.
trait Wire: Read + Write {
    fn set_slice(&self, slice: Duration) -> std::io::Result<()>;
}

impl Wire for TcpStream {
    fn set_slice(&self, slice: Duration) -> std::io::Result<()> {
        self.set_read_timeout(Some(slice))
    }
}

impl Wire for rustls::StreamOwned<rustls::ServerConnection, TcpStream> {
    fn set_slice(&self, slice: Duration) -> std::io::Result<()> {
        self.sock.set_read_timeout(Some(slice))
    }
}

/// Serve rooms on `listener` from background threads.
pub fn serve(listener: TcpListener) -> std::io::Result<Server> {
    serve_observed(listener, Arc::new(|_| {}))
}

/// [`serve`], reporting each seat taken and each meeting to `observe`.
pub fn serve_observed(listener: TcpListener, observe: Observer) -> std::io::Result<Server> {
    serve_with(listener, observe, None)
}

/// [`serve_observed`], over TLS when given a certificate.
pub fn serve_with(
    listener: TcpListener,
    observe: Observer,
    tls: Option<Tls>,
) -> std::io::Result<Server> {
    let address = listener.local_addr()?;
    listener.set_nonblocking(true)?;
    let stop = Arc::new(AtomicBool::new(false));
    let rooms = Arc::new(Mutex::new(Rooms::default()));
    let flag = stop.clone();
    std::thread::Builder::new()
        .name("relay-accept".into())
        .spawn(move || {
            while !flag.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let Ok(stream) = accepted(stream) else {
                            continue;
                        };
                        let rooms = rooms.clone();
                        let observe = observe.clone();
                        let tls = tls.clone();
                        let _ = std::thread::Builder::new().name("relay-peer".into()).spawn(
                            move || match tls {
                                None => seat(stream, &rooms, &observe),
                                Some(Tls(config)) => {
                                    let Ok(connection) = rustls::ServerConnection::new(config)
                                    else {
                                        return;
                                    };
                                    let stream = rustls::StreamOwned::new(connection, stream);
                                    seat(stream, &rooms, &observe);
                                }
                            },
                        );
                    }
                    Err(error) if error.kind() == ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(20));
                    }
                    Err(_) => std::thread::sleep(Duration::from_millis(100)),
                }
            }
        })?;
    Ok(Server { address, stop })
}

/// Run until the process ends, for the `relay` command.
pub fn serve_forever(listener: TcpListener) -> std::io::Result<()> {
    serve_forever_observed(listener, Arc::new(|_| {}))
}

/// [`serve_forever`], reporting to `observe`.
pub fn serve_forever_observed(listener: TcpListener, observe: Observer) -> std::io::Result<()> {
    serve_forever_with(listener, observe, None)
}

/// [`serve_forever_observed`], over TLS when given a certificate.
pub fn serve_forever_with(
    listener: TcpListener,
    observe: Observer,
    tls: Option<Tls>,
) -> std::io::Result<()> {
    let _server = serve_with(listener, observe, tls)?;
    loop {
        std::thread::park();
    }
}

fn refuse(status: StatusCode) -> ErrorResponse {
    let mut response = ErrorResponse::new(None);
    *response.status_mut() = status;
    response
}

/// A connection taken from the listener, set to block. The listener is
/// non-blocking so the accept loop can see `stop`, and on macOS and Windows an
/// accepted socket inherits that mode, which fails a TLS handshake and spins
/// a seated peer's read loop; Linux does not inherit it.
fn accepted(stream: TcpStream) -> std::io::Result<TcpStream> {
    stream.set_nonblocking(false)?;
    Ok(stream)
}

const SLICE: Duration = Duration::from_millis(50);

fn seat<S: Wire>(stream: S, rooms: &Mutex<Rooms>, observe: &Observer) {
    let mut room = String::new();
    // The handshake callback's error type is the library's, and it is large.
    #[allow(clippy::result_large_err)]
    let admit =
        |request: &Request, response: Response| match request.uri().path().strip_prefix(PATH) {
            Some(id) if is_room_id(id) => {
                room = id.to_owned();
                Ok(response)
            }
            _ => Err(refuse(StatusCode::NOT_FOUND)),
        };
    let Ok(mut socket) = tungstenite::accept_hdr(stream, admit) else {
        return;
    };
    if socket.get_ref().set_slice(SLICE).is_err() {
        return;
    }
    let (tx, inbox): (Sender<Out>, Receiver<Out>) = mpsc::channel();
    let (id, notices) = rooms
        .lock()
        .unwrap()
        .join_reporting(&room, tx, Instant::now());
    for notice in notices {
        observe(notice);
    }
    'peer: loop {
        loop {
            match inbox.try_recv() {
                Ok(Out::Text(text)) => {
                    if socket.send(Message::text(text)).is_err() {
                        break 'peer;
                    }
                }
                Ok(Out::Close) => break 'peer,
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => break 'peer,
            }
        }
        if !rooms.lock().unwrap().holds(&room, id, Instant::now()) {
            break;
        }
        match socket.read() {
            Ok(Message::Text(text)) => {
                let outcome =
                    rooms
                        .lock()
                        .unwrap()
                        .message(&room, id, text.as_str(), Instant::now());
                if outcome == Outcome::OverBudget {
                    break;
                }
            }
            Ok(Message::Close(_)) => break,
            Ok(_) => {}
            Err(tungstenite::Error::Io(error))
                if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
    }
    rooms.lock().unwrap().leave(&room, id);
    let _ = socket.close(None);
    let _ = socket.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROOM: &str = "room-0123456789abcdefghij";

    #[test]
    fn rules_match_the_shared_rules_file() {
        let rules: Value =
            serde_json::from_str(include_str!("../../veloqrs/examples/link/relay-rules.json"))
                .unwrap();
        let text = |key: &str| rules[key].as_str().unwrap().to_string();
        let number = |key: &str| rules[key].as_u64().unwrap();
        assert_eq!(PING, text("ping"));
        assert_eq!(PONG, text("pong"));
        assert_eq!(SILENCE_LIMIT.as_millis() as u64, number("silenceLimitMs"));
        assert_eq!(MAX_PEERS as u64, number("maxPeers"));
        assert_eq!(MAX_MESSAGE_BYTES as u64, number("maxMessageBytes"));
        assert_eq!(MAX_MESSAGES_PER_PEER as u64, number("maxMessagesPerPeer"));
        assert_eq!(ROOM_TTL.as_millis() as u64, number("roomTtlMs"));
        let id = |n: u64| "a".repeat(n as usize);
        assert!(!is_room_id(&id(number("roomIdMinLength") - 1)));
        assert!(is_room_id(&id(number("roomIdMinLength"))));
        assert!(is_room_id(&id(number("roomIdMaxLength"))));
        assert!(!is_room_id(&id(number("roomIdMaxLength") + 1)));
    }

    #[test]
    fn an_accepted_stream_blocks_for_its_read_timeout() {
        use std::io::Read;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (taken, _) = listener.accept().unwrap();
        // What macOS and Windows hand back from a non-blocking listener.
        taken.set_nonblocking(true).unwrap();
        let mut taken = accepted(taken).unwrap();
        taken.set_slice(SLICE).unwrap();
        let started = Instant::now();
        let mut byte = [0u8; 1];
        let error = taken.read(&mut byte).unwrap_err();
        assert!(matches!(
            error.kind(),
            ErrorKind::WouldBlock | ErrorKind::TimedOut
        ));
        assert!(started.elapsed() >= SLICE - Duration::from_millis(10));
        drop(client);
    }

    fn peer() -> (Sender<Out>, Receiver<Out>) {
        mpsc::channel()
    }

    #[test]
    fn two_peers_are_told_once_and_setup_messages_cross() {
        let mut rooms = Rooms::default();
        let now = Instant::now();
        let ((a_tx, a), (b_tx, b)) = (peer(), peer());
        let first = rooms.join(ROOM, a_tx, now);
        assert!(a.try_recv().is_err());
        rooms.join(ROOM, b_tx, now);
        let peer_notice = Out::Text(r#"{"type":"peer"}"#.into());
        assert_eq!(a.try_recv(), Ok(peer_notice.clone()));
        assert_eq!(b.try_recv(), Ok(peer_notice));

        let offer = r#"{"type":"offer","sdp":"x"}"#;
        assert_eq!(rooms.message(ROOM, first, offer, now), Outcome::Forwarded);
        assert_eq!(b.try_recv(), Ok(Out::Text(offer.into())));
        assert!(a.try_recv().is_err());
    }

    #[test]
    fn anything_but_a_setup_message_is_kept_out() {
        let mut rooms = Rooms::default();
        let now = Instant::now();
        let ((a_tx, _a), (b_tx, b)) = (peer(), peer());
        let first = rooms.join(ROOM, a_tx, now);
        rooms.join(ROOM, b_tx, now);
        b.try_recv().unwrap();
        for text in [
            r#"{"type":"peer"}"#,
            r#"{"type":"chat"}"#,
            "not json",
            "[1]",
            &format!(
                r#"{{"type":"ice","pad":"{}"}}"#,
                "x".repeat(MAX_MESSAGE_BYTES)
            ),
        ] {
            assert_eq!(
                rooms.message(ROOM, first, text, now),
                Outcome::Dropped,
                "{text}"
            );
        }
        assert!(b.try_recv().is_err());
    }

    #[test]
    fn a_third_peer_displaces_the_oldest_and_a_spent_budget_stops_a_peer() {
        let mut rooms = Rooms::default();
        let now = Instant::now();
        let ((a_tx, a), (b_tx, _b), (c_tx, _c)) = (peer(), peer(), peer());
        let first = rooms.join(ROOM, a_tx, now);
        let second = rooms.join(ROOM, b_tx, now);
        rooms.join(ROOM, c_tx, now);
        assert!(std::iter::from_fn(|| a.try_recv().ok()).any(|out| out == Out::Close));
        assert!(!rooms.holds(ROOM, first, now) || rooms.holds(ROOM, second, now));

        let ice = r#"{"type":"ice"}"#;
        for _ in 0..MAX_MESSAGES_PER_PEER {
            assert_eq!(rooms.message(ROOM, second, ice, now), Outcome::Forwarded);
        }
        assert_eq!(rooms.message(ROOM, second, ice, now), Outcome::OverBudget);
    }

    #[test]
    fn a_room_expires_and_a_quiet_pinger_is_dropped_and_the_last_leaver_frees_the_room() {
        let mut rooms = Rooms::default();
        let now = Instant::now();
        let (tx, _rx) = peer();
        let id = rooms.join(ROOM, tx, now);
        assert_eq!(rooms.message(ROOM, id, PING, now), Outcome::Ponged);
        assert!(rooms.holds(ROOM, id, now + SILENCE_LIMIT));
        assert!(!rooms.holds(ROOM, id, now + SILENCE_LIMIT + Duration::from_secs(1)));
        assert!(!rooms.holds(ROOM, id, now + ROOM_TTL));
        rooms.leave(ROOM, id);
        assert_eq!(rooms.open_rooms(), 0);
    }

    #[test]
    fn each_seat_is_announced_and_the_seat_that_completes_two_is_the_meeting() {
        let mut rooms = Rooms::default();
        let now = Instant::now();
        let ((a_tx, _a), (b_tx, _b), (c_tx, _c)) = (peer(), peer(), peer());
        let (_, first) = rooms.join_reporting(ROOM, a_tx, now);
        assert_eq!(first, vec![Notice::Joined]);
        let (_, second) = rooms.join_reporting(ROOM, b_tx, now);
        assert_eq!(second, vec![Notice::Joined, Notice::Met]);
        let (_, third) = rooms.join_reporting(ROOM, c_tx, now);
        assert_eq!(third, vec![Notice::Joined]);
    }
}
