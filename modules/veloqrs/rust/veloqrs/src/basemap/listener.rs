//! The loopback listener the Android map page fetches basemap tiles from.
//!
//! The WebView's request interceptor is synchronous, and so is the body it
//! hands back: a miss either holds an interceptor thread for its whole fetch or
//! answers a body whose `read()` blocks, and Chromium runs both on one small
//! pool that also delivers the tiles already in hand. Over a socket a miss is a
//! task on the engine's runtime waiting on the tile host, and holds no thread
//! of the WebView's or of ours.
//!
//! Three things keep it the page's alone and quick:
//!
//! - It binds 127.0.0.1 only, and every path starts with a random token drawn
//!   once per process. A request without it is answered 404 before the store
//!   is touched, so another app on the device cannot read the store through it.
//! - It listens on [`SHARDS`] ports. Chromium opens at most six HTTP/1.1
//!   connections per host and port, so one port put a pan's two dozen misses on
//!   the wire six at a time. MapLibre spreads a source's `tiles` by
//!   `(x + y) % n`, so one URL per port spreads them over every shard.
//! - CORS names the page's origin, which is a different origin from loopback.
//!
//! A frozen process can lose its sockets, so [`address`] probes its own ports
//! and binds again, on the same ports where it can, so a page already holding
//! the URLs keeps working.

use crate::poison::Recover;
use futures::FutureExt;
use std::future::Future;
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::pin::Pin;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Semaphore;
use tokio::task::JoinHandle;

use super::{NO_TILE, TileLookup, UPSTREAM_FAILED};

/// Ports the listener answers on. Four measured as removing the six-wide
/// connection queue on a handset's WebView for a 24-tile pan.
pub const SHARDS: usize = 4;

/// Connections held open across all shards at once: the six Chromium opens per
/// host and port on each shard, with room for a connection being replaced and
/// for the listener's own probe. A connection past it is closed unanswered.
pub const MAX_CONNECTIONS: usize = SHARDS * 8;

/// The origin every Android map page loads on, and the only one CORS admits.
pub const PAGE_ORIGIN: &str = "https://veloq.fit";

/// The longest request head read before the connection is dropped. A tile
/// request is one line and a handful of headers.
const MAX_HEAD: usize = 16 * 1024;

/// How long an idle connection is kept before it is closed. Chromium reuses a
/// connection across a pan and drops its own idle ones sooner than this.
const IDLE: Duration = Duration::from_secs(60);

/// How long a probe of one of our own ports may take before it counts as dead.
const PROBE_TIMEOUT: Duration = Duration::from_millis(250);

/// How often [`address`] may probe. A style build asks once per source, and
/// the sockets do not die between two of those.
const PROBE_INTERVAL: Duration = Duration::from_secs(2);

/// What the listener answers one tile with.
pub enum TileAnswer {
    /// The bytes are in hand.
    Ready(Vec<u8>),
    /// There is no tile, and this is the status the page is answered with.
    Refused(u16),
    /// The host is being asked; the bytes or the status follow.
    Pending(Pin<Box<dyn Future<Output = Result<Vec<u8>, u16>> + Send>>),
}

/// The listener's side of the store: one tile's answer, called off the runtime
/// workers because a hit reads the disk.
pub type Answerer = Arc<dyn Fn(&str, u8, u32, u32) -> TileAnswer + Send + Sync>;

/// The listener's side of the tile client: start opening the connection to a
/// source's tile host. Called on a runtime worker, so it starts the work and
/// returns rather than waiting on it.
pub type Warmer = Arc<dyn Fn(String) + Send + Sync>;

/// The ports and the token a page builds its tile URLs from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListenerAddress {
    pub ports: Vec<u16>,
    pub token: String,
}

/// One running listener: its accept loops, one per port.
pub struct TileListener {
    token: String,
    ports: Vec<u16>,
    /// The bound sockets, kept for the listener's life so a port stays taken
    /// while its accept loop is stopped.
    sockets: Vec<std::net::TcpListener>,
    accepts: Vec<JoinHandle<()>>,
    answer: Answerer,
    warm: Warmer,
    /// One permit per open connection, shared by every shard.
    slots: Arc<Semaphore>,
}

impl TileListener {
    /// Bind [`SHARDS`] ports on loopback and start answering on each.
    pub fn bind(token: String, answer: Answerer, warm: Warmer) -> std::io::Result<Self> {
        Self::bind_on(token, answer, warm, &[0; SHARDS])
    }

    /// Bind one listener per entry of `ports`, each on that port where it is
    /// free and on any port where it is not, or is zero.
    fn bind_on(
        token: String,
        answer: Answerer,
        warm: Warmer,
        ports: &[u16],
    ) -> std::io::Result<Self> {
        let _runtime = crate::runtime::ASYNC_RUNTIME.enter();
        // Built as it goes, so a port that will not bind drops this and stops
        // the loops already started on the others.
        let mut listener = Self {
            token,
            ports: Vec::with_capacity(ports.len()),
            sockets: Vec::with_capacity(ports.len()),
            accepts: Vec::with_capacity(ports.len()),
            answer,
            warm,
            slots: Arc::new(Semaphore::new(MAX_CONNECTIONS)),
        };
        for &wanted in ports {
            let socket = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, wanted))
                .or_else(|_| std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)))?;
            socket.set_nonblocking(true)?;
            listener.ports.push(socket.local_addr()?.port());
            listener.sockets.push(socket);
            let accept = listener.start_accept(listener.sockets.len() - 1)?;
            listener.accepts.push(accept);
        }
        Ok(listener)
    }

    /// Start an accept loop on a clone of the held socket at `index`.
    fn start_accept(&self, index: usize) -> std::io::Result<JoinHandle<()>> {
        let socket = tokio::net::TcpListener::from_std(self.sockets[index].try_clone()?)?;
        Ok(crate::runtime::spawn(accept_loop(
            socket,
            self.token.clone(),
            Arc::clone(&self.answer),
            Arc::clone(&self.warm),
            Arc::clone(&self.slots),
        )))
    }

    pub fn address(&self) -> ListenerAddress {
        ListenerAddress {
            ports: self.ports.clone(),
            token: self.token.clone(),
        }
    }

    /// Whether every port still accepts a connection.
    fn answers(&self) -> bool {
        self.accepts.iter().all(|accept| !accept.is_finished())
            && self.ports.iter().all(|&port| {
                let at = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
                TcpStream::connect_timeout(&at, PROBE_TIMEOUT).is_ok()
            })
    }

    /// Stop the accept loops and start them again with the same token on the
    /// same sockets, so the ports never leave this listener.
    fn rebind(mut self) -> std::io::Result<Self> {
        let _runtime = crate::runtime::ASYNC_RUNTIME.enter();
        for accept in &self.accepts {
            accept.abort();
        }
        let mut accepts = Vec::with_capacity(self.sockets.len());
        for index in 0..self.sockets.len() {
            accepts.push(self.start_accept(index)?);
        }
        self.accepts = accepts;
        Ok(self)
    }
}

impl Drop for TileListener {
    fn drop(&mut self) {
        for accept in &self.accepts {
            accept.abort();
        }
    }
}

/// The process's listener and when it was last probed.
static LISTENER: LazyLock<Mutex<Option<(TileListener, Instant)>>> =
    LazyLock::new(|| Mutex::new(None));

/// The listener's ports and token, binding it on the first call and binding
/// again when a probe finds a port that no longer answers.
pub fn address() -> Result<ListenerAddress, String> {
    let mut guard = LISTENER.lock_recover();
    let now = Instant::now();
    let listener = match guard.take() {
        None => TileListener::bind(new_token()?, Arc::new(store_answer), Arc::new(store_warm))
            .map_err(|e| format!("could not bind the tile listener: {e}"))?,
        Some((listener, probed)) if now.duration_since(probed) < PROBE_INTERVAL => listener,
        Some((listener, _)) if listener.answers() => listener,
        Some((listener, _)) => {
            log::warn!("[basemap] tile listener stopped answering, binding again");
            listener
                .rebind()
                .map_err(|e| format!("could not bind the tile listener again: {e}"))?
        }
    };
    let address = listener.address();
    *guard = Some((listener, now));
    Ok(address)
}

/// A token nobody outside the process can guess: 128 bits from the kernel.
fn new_token() -> Result<String, String> {
    use std::io::Read;
    let mut bytes = [0u8; 16];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut random| random.read_exact(&mut bytes))
        .map_err(|e| format!("no randomness for the tile listener token: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// The store's answer, the same one the interceptor and the scheme handler get.
fn store_answer(source: &str, z: u8, x: u32, y: u32) -> TileAnswer {
    match super::lookup_tile(source, z, x, y) {
        TileLookup::Ready(bytes) => TileAnswer::Ready(bytes),
        TileLookup::Refused(status) => TileAnswer::Refused(status),
        TileLookup::Miss(miss) => TileAnswer::Pending(Box::pin(miss.fetch())),
    }
}

/// The tile client's warm for a source, left running on the runtime.
fn store_warm(source: String) {
    crate::runtime::spawn(super::warm_source(source));
}

async fn accept_loop(
    socket: tokio::net::TcpListener,
    token: String,
    answer: Answerer,
    warm: Warmer,
    slots: Arc<Semaphore>,
) {
    let token: Arc<str> = token.into();
    loop {
        match socket.accept().await {
            Ok((stream, _)) => {
                let Ok(slot) = Arc::clone(&slots).try_acquire_owned() else {
                    continue;
                };
                let _ = stream.set_nodelay(true);
                tokio::spawn(serve_connection(
                    slot,
                    stream,
                    Arc::clone(&token),
                    Arc::clone(&answer),
                    Arc::clone(&warm),
                ));
            }
            Err(e) => {
                // Out of descriptors, most likely. Waiting lets connections
                // close rather than spinning on the same refusal.
                log::warn!("[basemap] tile listener could not accept: {}", e);
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }
    }
}

/// Answer requests on one connection until the page closes it, asks for it to
/// be closed, or leaves it idle.
async fn serve_connection(
    _slot: tokio::sync::OwnedSemaphorePermit,
    mut stream: tokio::net::TcpStream,
    token: Arc<str>,
    answer: Answerer,
    warm: Warmer,
) {
    let mut buffer = Vec::with_capacity(1024);
    let mut chunk = [0u8; 2048];
    loop {
        let head_end = loop {
            if let Some(at) = find_head_end(&buffer) {
                break at;
            }
            if buffer.len() > MAX_HEAD {
                return;
            }
            match tokio::time::timeout(IDLE, stream.read(&mut chunk)).await {
                Ok(Ok(0)) | Ok(Err(_)) | Err(_) => return,
                Ok(Ok(n)) => buffer.extend_from_slice(&chunk[..n]),
            }
        };
        let head: Vec<u8> = buffer.drain(..head_end).collect();
        let request = Request::parse(&head);
        let close = request.as_ref().is_none_or(|r| r.close);
        let response = match request {
            Some(request) => respond(&request, &token, &answer, &warm).await,
            None => Response::empty(400),
        };
        if stream.write_all(&response.encode(close)).await.is_err() {
            return;
        }
        if close {
            let _ = stream.shutdown().await;
            return;
        }
    }
}

fn find_head_end(buffer: &[u8]) -> Option<usize> {
    buffer
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|at| at + 4)
}

/// The parts of a request head the listener reads.
#[derive(Debug, PartialEq, Eq)]
struct Request {
    method: String,
    path: String,
    /// The page asked for the connection to end, or spoke HTTP/1.0, or sent a
    /// body this listener does not read.
    close: bool,
}

impl Request {
    fn parse(head: &[u8]) -> Option<Self> {
        let head = std::str::from_utf8(head).ok()?;
        let mut lines = head.split("\r\n");
        let mut start = lines.next()?.split(' ');
        let (method, path, version) = (start.next()?, start.next()?, start.next()?);
        if start.next().is_some() || !version.starts_with("HTTP/1.") {
            return None;
        }
        let mut close = version == "HTTP/1.0";
        for line in lines {
            let Some((name, value)) = line.split_once(':') else {
                continue;
            };
            let (name, value) = (name.trim(), value.trim());
            if name.eq_ignore_ascii_case("connection") && value.eq_ignore_ascii_case("close") {
                close = true;
            }
            let has_body = (name.eq_ignore_ascii_case("content-length") && value != "0")
                || name.eq_ignore_ascii_case("transfer-encoding");
            if has_body {
                close = true;
            }
        }
        Some(Self {
            method: method.to_string(),
            path: path.to_string(),
            close,
        })
    }
}

/// One tile path, `/<token>/<source>/<z>/<x>/<y>.<ext>`, after the token.
#[derive(Debug, PartialEq, Eq)]
struct TilePath<'a> {
    source: &'a str,
    z: u8,
    x: u32,
    y: u32,
    extension: &'a str,
}

/// What a request path asks the listener for.
#[derive(Debug, PartialEq, Eq)]
enum PagePath<'a> {
    Tile(TilePath<'a>),
    /// `/<token>/<source>/warm`: open the connection to the source's tile
    /// host, because a pan is starting.
    Warm(&'a str),
}

/// Split a request path into a tile or a warm, or `Err` with the status it is
/// answered with: 404 for a wrong or missing token, 400 for a path that is
/// neither.
fn tile_path<'a>(path: &'a str, token: &str) -> Result<PagePath<'a>, u16> {
    let path = path.split(['?', '#']).next().unwrap_or(path);
    let rest = path.strip_prefix('/').ok_or(NO_TILE)?;
    let (given, rest) = rest.split_once('/').ok_or(NO_TILE)?;
    if !same_token(given, token) {
        return Err(NO_TILE);
    }
    let parts: Vec<&str> = rest.split('/').collect();
    if let [source, "warm"] = parts.as_slice() {
        return if source.is_empty() {
            Err(400)
        } else {
            Ok(PagePath::Warm(source))
        };
    }
    let [source, z, x, file] = parts.as_slice() else {
        return Err(400);
    };
    let (y, extension) = file.split_once('.').unwrap_or((file, ""));
    let parse =
        || -> Option<(u8, u32, u32)> { Some((z.parse().ok()?, x.parse().ok()?, y.parse().ok()?)) };
    let (z, x, y) = parse().ok_or(400u16)?;
    if source.is_empty() {
        return Err(400);
    }
    Ok(PagePath::Tile(TilePath {
        source,
        z,
        x,
        y,
        extension,
    }))
}

/// Compare the token without stopping at the first byte that differs.
fn same_token(given: &str, token: &str) -> bool {
    given.len() == token.len()
        && given
            .bytes()
            .zip(token.bytes())
            .fold(0u8, |differ, (a, b)| differ | (a ^ b))
            == 0
}

async fn respond(request: &Request, token: &str, answer: &Answerer, warm: &Warmer) -> Response {
    let asked = match tile_path(&request.path, token) {
        Ok(asked) => asked,
        Err(status) => return Response::empty(status),
    };
    match request.method.as_str() {
        "GET" => {}
        // The page's fetches are simple requests and send none, but a
        // preflight answered is cheaper than a tile that never loads.
        "OPTIONS" => return Response::empty(204),
        _ => return Response::empty(405),
    }
    let tile = match asked {
        PagePath::Tile(tile) => tile,
        // Answered before the warm has done anything: the page ignores the
        // answer, and the burst it is about to send is what waits on the warm.
        PagePath::Warm(source) => {
            warm(source.to_string());
            return Response::empty(204);
        }
    };

    let mime = mime_for(tile.extension);
    let (source, z, x, y) = (tile.source.to_string(), tile.z, tile.x, tile.y);
    let answer = Arc::clone(answer);
    // A hit reads the disk, and the first read of a source loads its sidecar,
    // so the lookup runs on the blocking pool rather than on a worker that
    // the misses' fetches are waiting on.
    let looked_up = tokio::task::spawn_blocking(move || answer(&source, z, x, y)).await;
    let result = match looked_up {
        Ok(TileAnswer::Ready(bytes)) => Ok(bytes),
        Ok(TileAnswer::Refused(status)) => Err(status),
        Ok(TileAnswer::Pending(fetch)) => std::panic::AssertUnwindSafe(fetch)
            .catch_unwind()
            .await
            .unwrap_or(Err(UPSTREAM_FAILED)),
        Err(_) => Err(UPSTREAM_FAILED),
    };
    match result {
        Ok(bytes) if !bytes.is_empty() => Response {
            status: 200,
            mime,
            body: bytes,
        },
        Ok(_) => Response::empty(NO_TILE),
        Err(status) => Response::empty(status),
    }
}

struct Response {
    status: u16,
    mime: &'static str,
    body: Vec<u8>,
}

impl Response {
    fn empty(status: u16) -> Self {
        Self {
            status,
            mime: "application/octet-stream",
            body: Vec::new(),
        }
    }

    fn encode(&self, close: bool) -> Vec<u8> {
        let head = format!(
            "HTTP/1.1 {} {}\r\n\
             Content-Type: {}\r\n\
             Content-Length: {}\r\n\
             Access-Control-Allow-Origin: {}\r\n\
             Access-Control-Allow-Methods: GET\r\n\
             Cache-Control: no-store\r\n\
             Connection: {}\r\n\r\n",
            self.status,
            reason_for(self.status),
            self.mime,
            self.body.len(),
            PAGE_ORIGIN,
            if close { "close" } else { "keep-alive" },
        );
        let mut out = Vec::with_capacity(head.len() + self.body.len());
        out.extend_from_slice(head.as_bytes());
        out.extend_from_slice(&self.body);
        out
    }
}

/// What the bytes are, from the extension the page asked for, as the
/// interceptor types them: never from the source name, and imagery when the
/// template named no extension.
fn mime_for(extension: &str) -> &'static str {
    match extension.to_ascii_lowercase().as_str() {
        "pbf" | "mvt" => "application/x-protobuf",
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "image/jpeg",
    }
}

fn reason_for(status: u16) -> &'static str {
    match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Tile Path",
        404 => "No Tile",
        405 => "Method Not Allowed",
        429 => "Too Many Requests",
        503 => "Service Unavailable",
        _ => "Bad Gateway",
    }
}
