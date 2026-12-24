//! The loopback listener the Android map page fetches basemap tiles from.
//!
//! The WebView's request interceptor is synchronous, and so is the body it
//! hands back: a miss either holds an interceptor thread for its whole fetch or
//! answers a body whose `read()` blocks, and Chromium runs both on one small
//! pool that also delivers the tiles already in hand. Over a socket a miss is a
//! task on the engine's runtime waiting on the tile host, and holds no thread
//! of the WebView's or of ours.
//!
//! Four things keep it the page's alone and quick:
//!
//! - It binds 127.0.0.1 only, and every path starts with a random token drawn
//!   once per process. A request without it is answered 404 before the store
//!   is touched, so another app on the device cannot read the store through it.
//! - It speaks TLS and nothing else, on one port, offering `h2` then
//!   `http/1.1`. The certificate is drawn once per process, held in memory
//!   only, and the WebView client accepts it by the SHA-256 of its DER, which
//!   the page never carries. One HTTP/2 connection carries a pan's two dozen
//!   misses at once, where plain HTTP/1.1 needed four ports to get past
//!   Chromium's six connections per host and port.
//! - CORS names the page's origin, which is a different origin from loopback.
//! - Connections are capped, and an idle one is closed.
//!
//! A frozen process can lose its socket, so [`address`] probes its own port
//! and binds again, on the same port where it can and with the same
//! certificate, so a page already holding the URL keeps working and the
//! WebView's remembered certificate decision still applies.

use crate::poison::Recover;
use bytes::Bytes;
use http_body_util::Full;
use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioExecutor, TokioIo};
use hyper_util::server::conn::auto;
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};
use std::convert::Infallible;
use std::future::Future;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;
use tokio::task::JoinHandle;
use tokio_rustls::TlsAcceptor;

use super::{NO_TILE, TileLookup, UPSTREAM_FAILED};

/// Connections held open at once: the page's HTTP/2 connection, with room for
/// a second while Chromium replaces one, for HTTP/1.1 clients and for the
/// listener's own probe. A connection past it is closed unanswered.
pub const MAX_CONNECTIONS: usize = 8;

/// The origin every Android map page loads on, and the only one CORS admits.
pub const PAGE_ORIGIN: &str = "https://veloq.fit";

/// How long an idle connection is kept before it is closed. Chromium reuses a
/// connection across a pan and drops its own idle ones sooner than this.
const IDLE: Duration = Duration::from_secs(60);

/// How long a client may take to finish its TLS handshake.
const HANDSHAKE: Duration = Duration::from_secs(10);

/// How long a probe of our own port may take before it counts as dead.
const PROBE_TIMEOUT: Duration = Duration::from_millis(250);

/// How often [`address`] may probe. A style build asks once per source, and
/// the socket does not die between two of those.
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

/// The port, the token and the certificate a page builds its tile URLs and
/// its trust from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListenerAddress {
    pub port: u16,
    pub token: String,
    /// Lowercase hex SHA-256 of the certificate's DER.
    pub fingerprint: String,
}

/// The key and self-signed certificate for 127.0.0.1, drawn once per process.
struct Identity {
    config: Arc<rustls::ServerConfig>,
    fingerprint: String,
}

static IDENTITY: LazyLock<Result<Identity, String>> = LazyLock::new(make_identity);

fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// Lowercase hex SHA-256 of a certificate's DER, the form the WebView client
/// compares.
fn fingerprint_of(der: &[u8]) -> String {
    crate::remote::digest::sha256(&[der])
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn make_identity() -> Result<Identity, String> {
    let fail = |what: &str, e: &dyn std::fmt::Display| format!("{what}: {e}");
    let key = rcgen::KeyPair::generate().map_err(|e| fail("no key for the tile listener", &e))?;
    let mut params = rcgen::CertificateParams::new(Vec::<String>::new())
        .map_err(|e| fail("no certificate for the tile listener", &e))?;
    params
        .subject_alt_names
        .push(rcgen::SanType::IpAddress(IpAddr::V4(Ipv4Addr::LOCALHOST)));
    let cert = params
        .self_signed(&key)
        .map_err(|e| fail("could not sign the tile listener certificate", &e))?;
    let der = cert.der().clone();
    let fingerprint = fingerprint_of(&der);
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.serialize_der()));
    let mut config = rustls::ServerConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .map_err(|e| fail("no TLS version for the tile listener", &e))?
        .with_no_client_auth()
        .with_single_cert(vec![der], key)
        .map_err(|e| fail("the tile listener key does not fit its certificate", &e))?;
    config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    Ok(Identity {
        config: Arc::new(config),
        fingerprint,
    })
}

fn identity() -> Result<&'static Identity, String> {
    IDENTITY.as_ref().map_err(Clone::clone)
}

/// The SHA-256 of the certificate the listener serves, which the WebView
/// client pins. Draws the certificate if nothing has asked yet.
pub fn fingerprint() -> Result<String, String> {
    identity().map(|identity| identity.fingerprint.clone())
}

/// One running listener: its accept loop on one port.
pub struct TileListener {
    token: String,
    port: u16,
    /// The bound socket, kept for the listener's life so the port stays taken
    /// while its accept loop is stopped.
    socket: std::net::TcpListener,
    accept: JoinHandle<()>,
    answer: Answerer,
    warm: Warmer,
    /// One permit per open connection.
    slots: Arc<Semaphore>,
    tls: TlsAcceptor,
    fingerprint: String,
}

impl TileListener {
    /// Bind a port on loopback and start answering on it.
    pub fn bind(token: String, answer: Answerer, warm: Warmer) -> std::io::Result<Self> {
        Self::bind_on(token, answer, warm, 0)
    }

    /// Bind `port` where it is free and any port where it is not, or is zero.
    fn bind_on(token: String, answer: Answerer, warm: Warmer, port: u16) -> std::io::Result<Self> {
        let _runtime = crate::runtime::ASYNC_RUNTIME.enter();
        let identity = identity().map_err(std::io::Error::other)?;
        let socket = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, port))
            .or_else(|_| std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)))?;
        socket.set_nonblocking(true)?;
        let tls = TlsAcceptor::from(Arc::clone(&identity.config));
        let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
        let accept = Self::start_accept(&socket, &token, &answer, &warm, &slots, &tls)?;
        Ok(Self {
            token,
            port: socket.local_addr()?.port(),
            socket,
            accept,
            answer,
            warm,
            slots,
            tls,
            fingerprint: identity.fingerprint.clone(),
        })
    }

    /// Start an accept loop on a clone of the held socket.
    fn start_accept(
        socket: &std::net::TcpListener,
        token: &str,
        answer: &Answerer,
        warm: &Warmer,
        slots: &Arc<Semaphore>,
        tls: &TlsAcceptor,
    ) -> std::io::Result<JoinHandle<()>> {
        let socket = tokio::net::TcpListener::from_std(socket.try_clone()?)?;
        Ok(crate::runtime::spawn(accept_loop(
            socket,
            token.into(),
            Arc::clone(answer),
            Arc::clone(warm),
            Arc::clone(slots),
            tls.clone(),
        )))
    }

    pub fn address(&self) -> ListenerAddress {
        ListenerAddress {
            port: self.port,
            token: self.token.clone(),
            fingerprint: self.fingerprint.clone(),
        }
    }

    /// Whether the port still accepts a connection.
    fn answers(&self) -> bool {
        let at = SocketAddr::from((Ipv4Addr::LOCALHOST, self.port));
        !self.accept.is_finished() && TcpStream::connect_timeout(&at, PROBE_TIMEOUT).is_ok()
    }

    /// Stop the accept loop and start it again with the same token, the same
    /// certificate and the same socket, so the port never leaves this listener.
    fn rebind(mut self) -> std::io::Result<Self> {
        let _runtime = crate::runtime::ASYNC_RUNTIME.enter();
        self.accept.abort();
        self.accept = Self::start_accept(
            &self.socket,
            &self.token,
            &self.answer,
            &self.warm,
            &self.slots,
            &self.tls,
        )?;
        Ok(self)
    }
}

impl Drop for TileListener {
    fn drop(&mut self) {
        self.accept.abort();
    }
}

/// The process's listener and when it was last probed.
static LISTENER: LazyLock<Mutex<Option<(TileListener, Instant)>>> =
    LazyLock::new(|| Mutex::new(None));

/// The listener's port, token and certificate fingerprint, binding it on the
/// first call and binding again when a probe finds the port no longer answers.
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
    tls: TlsAcceptor,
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
                    tls.clone(),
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

/// When a connection last had a request open or finished one.
struct Activity {
    open: AtomicUsize,
    last: Mutex<Instant>,
}

/// One request open on a connection, counted until it is dropped, whether it
/// finished or its stream was reset and the future was cancelled.
struct OpenRequest<'a>(&'a Activity);

impl Drop for OpenRequest<'_> {
    fn drop(&mut self) {
        self.0.touch();
        self.0.open.fetch_sub(1, Ordering::AcqRel);
    }
}

impl Activity {
    fn begin(&self) -> OpenRequest<'_> {
        self.open.fetch_add(1, Ordering::AcqRel);
        OpenRequest(self)
    }

    fn touch(&self) {
        *self.last.lock_recover() = Instant::now();
    }

    /// How long until the connection has been idle for [`IDLE`], or none when
    /// it already has and no request is open.
    fn until_idle(&self) -> Option<Duration> {
        if self.open.load(Ordering::Acquire) > 0 {
            return Some(IDLE);
        }
        IDLE.checked_sub(self.last.lock_recover().elapsed())
            .filter(|left| !left.is_zero())
    }
}

/// Answer requests on one connection, over HTTP/2 or HTTP/1.1 as the client
/// chose by ALPN, until the page closes it or leaves it idle.
async fn serve_connection(
    _slot: tokio::sync::OwnedSemaphorePermit,
    stream: tokio::net::TcpStream,
    tls: TlsAcceptor,
    token: Arc<str>,
    answer: Answerer,
    warm: Warmer,
) {
    // A client that is not speaking TLS, such as a plain HTTP request to the
    // port, fails here and is dropped without an answer.
    let Ok(Ok(stream)) = tokio::time::timeout(HANDSHAKE, tls.accept(stream)).await else {
        return;
    };
    let activity = Arc::new(Activity {
        open: AtomicUsize::new(0),
        last: Mutex::new(Instant::now()),
    });
    let seen = Arc::clone(&activity);
    let service = service_fn(move |request: Request<Incoming>| {
        let (token, answer, warm, activity) = (
            Arc::clone(&token),
            Arc::clone(&answer),
            Arc::clone(&warm),
            Arc::clone(&seen),
        );
        async move {
            let _open = activity.begin();
            let response = respond(&request, &token, &answer, &warm).await;
            Ok::<_, Infallible>(response)
        }
    });
    let builder = auto::Builder::new(TokioExecutor::new());
    let connection = builder.serve_connection(TokioIo::new(stream), service);
    let mut connection = std::pin::pin!(connection);
    loop {
        let Some(left) = activity.until_idle() else {
            connection.as_mut().graceful_shutdown();
            let _ = connection.await;
            return;
        };
        let wait = Box::pin(tokio::time::sleep(left));
        match futures::future::select(connection.as_mut(), wait).await {
            futures::future::Either::Left(_) => return,
            futures::future::Either::Right(_) => {}
        }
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

async fn respond(
    request: &Request<Incoming>,
    token: &str,
    answer: &Answerer,
    warm: &Warmer,
) -> Response<Full<Bytes>> {
    let asked = match tile_path(request.uri().path(), token) {
        Ok(asked) => asked,
        Err(status) => return reply(status, "application/octet-stream", Vec::new()),
    };
    match *request.method() {
        Method::GET => {}
        // The page's fetches are simple requests and send none, but a
        // preflight answered is cheaper than a tile that never loads.
        Method::OPTIONS => return reply(204, "application/octet-stream", Vec::new()),
        _ => return reply(405, "application/octet-stream", Vec::new()),
    }
    let tile = match asked {
        PagePath::Tile(tile) => tile,
        // Answered before the warm has done anything: the page ignores the
        // answer, and the burst it is about to send is what waits on the warm.
        PagePath::Warm(source) => {
            warm(source.to_string());
            return reply(204, "application/octet-stream", Vec::new());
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
        // The fetch is the lookup every other tile waits on, so it runs on the
        // engine's runtime: a reset stream drops only this wait, and the fetch
        // still finishes for the tiles behind it. A panic in it is a 502.
        Ok(TileAnswer::Pending(fetch)) => crate::runtime::spawn(fetch)
            .await
            .unwrap_or(Err(UPSTREAM_FAILED)),
        Err(_) => Err(UPSTREAM_FAILED),
    };
    match result {
        Ok(bytes) if !bytes.is_empty() => reply(200, mime, bytes),
        Ok(_) => reply(NO_TILE, "application/octet-stream", Vec::new()),
        Err(status) => reply(status, "application/octet-stream", Vec::new()),
    }
}

fn reply(status: u16, mime: &'static str, body: Vec<u8>) -> Response<Full<Bytes>> {
    Response::builder()
        .status(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY))
        .header("content-type", mime)
        .header("access-control-allow-origin", PAGE_ORIGIN)
        .header("access-control-allow-methods", "GET")
        .header("cache-control", "no-store")
        .body(Full::new(Bytes::from(body)))
        .unwrap_or_else(|_| Response::new(Full::new(Bytes::new())))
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

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::SignatureScheme;
    use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerifier};
    use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream as AsyncStream;

    /// Accepts the one certificate whose SHA-256 is `pinned`, as the WebView's
    /// client does, and nothing else.
    #[derive(Debug)]
    struct Pin {
        pinned: String,
    }

    impl ServerCertVerifier for Pin {
        fn verify_server_cert(
            &self,
            end_entity: &CertificateDer<'_>,
            _: &[CertificateDer<'_>],
            _: &ServerName<'_>,
            _: &[u8],
            _: UnixTime,
        ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
            if fingerprint_of(end_entity) == self.pinned {
                Ok(rustls::client::danger::ServerCertVerified::assertion())
            } else {
                Err(rustls::Error::General(
                    "certificate is not the pinned one".into(),
                ))
            }
        }

        fn verify_tls12_signature(
            &self,
            message: &[u8],
            cert: &CertificateDer<'_>,
            dss: &rustls::DigitallySignedStruct,
        ) -> Result<HandshakeSignatureValid, rustls::Error> {
            rustls::crypto::verify_tls12_signature(
                message,
                cert,
                dss,
                &provider().signature_verification_algorithms,
            )
        }

        fn verify_tls13_signature(
            &self,
            message: &[u8],
            cert: &CertificateDer<'_>,
            dss: &rustls::DigitallySignedStruct,
        ) -> Result<HandshakeSignatureValid, rustls::Error> {
            rustls::crypto::verify_tls13_signature(
                message,
                cert,
                dss,
                &provider().signature_verification_algorithms,
            )
        }

        fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
            provider()
                .signature_verification_algorithms
                .supported_schemes()
        }
    }

    fn client_config(pinned: &str, alpn: &[&[u8]]) -> Arc<rustls::ClientConfig> {
        let mut config = rustls::ClientConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .unwrap()
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(Pin {
                pinned: pinned.to_string(),
            }))
            .with_no_client_auth();
        config.alpn_protocols = alpn.iter().map(|p| p.to_vec()).collect();
        Arc::new(config)
    }

    fn answerer(in_flight: Arc<tokio::sync::Barrier>) -> Answerer {
        Arc::new(move |source, _, _, _| match source {
            "stored" => TileAnswer::Ready(vec![7, 7, 7]),
            // Every request waits for the others, so the answer only comes if
            // the connection carries them all at once.
            "burst" => {
                let barrier = Arc::clone(&in_flight);
                TileAnswer::Pending(Box::pin(async move {
                    barrier.wait().await;
                    Ok(vec![9])
                }))
            }
            _ => TileAnswer::Refused(NO_TILE),
        })
    }

    /// An answerer whose "gated" source waits on `gate`, then sets `finished`.
    fn gated_answerer(
        gate: Arc<tokio::sync::Notify>,
        finished: Arc<std::sync::atomic::AtomicBool>,
    ) -> Answerer {
        Arc::new(move |source, _, _, _| match source {
            "gated" => {
                let (gate, finished) = (Arc::clone(&gate), Arc::clone(&finished));
                TileAnswer::Pending(Box::pin(async move {
                    gate.notified().await;
                    finished.store(true, Ordering::Release);
                    Ok(vec![1])
                }))
            }
            _ => TileAnswer::Refused(NO_TILE),
        })
    }

    fn start(burst: usize) -> TileListener {
        let barrier = Arc::new(tokio::sync::Barrier::new(burst));
        TileListener::bind_on("tok".to_string(), answerer(barrier), Arc::new(|_| {}), 0)
            .expect("bind")
    }

    async fn tls(
        address: &ListenerAddress,
        config: Arc<rustls::ClientConfig>,
    ) -> std::io::Result<tokio_rustls::client::TlsStream<AsyncStream>> {
        let tcp = AsyncStream::connect((Ipv4Addr::LOCALHOST, address.port)).await?;
        let name = ServerName::try_from("127.0.0.1").unwrap();
        tokio_rustls::TlsConnector::from(config)
            .connect(name, tcp)
            .await
    }

    async fn get(send: &mut h2::client::SendRequest<bytes::Bytes>, path: String) -> (u16, Vec<u8>) {
        let request = http::Request::get(format!("https://127.0.0.1{path}"))
            .body(())
            .unwrap();
        let (response, _) = send.send_request(request, true).unwrap();
        let response = response.await.unwrap();
        let status = response.status().as_u16();
        let mut body = response.into_body();
        let mut bytes = Vec::new();
        while let Some(chunk) = body.data().await {
            let chunk = chunk.unwrap();
            let _ = body.flow_control().release_capacity(chunk.len());
            bytes.extend_from_slice(&chunk);
        }
        (status, bytes)
    }

    async fn h2_client(address: &ListenerAddress) -> h2::client::SendRequest<bytes::Bytes> {
        let stream = tls(address, client_config(&address.fingerprint, &[b"h2"]))
            .await
            .expect("handshake");
        assert_eq!(stream.get_ref().1.alpn_protocol(), Some(&b"h2"[..]));
        let (send, connection) = h2::client::handshake(stream).await.expect("h2");
        tokio::spawn(connection);
        send.ready().await.expect("ready")
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_pinned_h2_client_gets_a_stored_tile() {
        let listener = start(1);
        let address = listener.address();
        let mut send = h2_client(&address).await;
        let (status, body) = get(&mut send, "/tok/stored/3/1/2.png".into()).await;
        assert_eq!((status, body), (200, vec![7, 7, 7]));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn two_dozen_requests_in_flight_share_one_connection() {
        let listener = start(24);
        let address = listener.address();
        let send = h2_client(&address).await;
        let answers = futures::future::join_all((0..24).map(|i| {
            let mut send = send.clone();
            async move { get(&mut send, format!("/tok/burst/5/{i}/0.pbf")).await }
        }));
        let answers = tokio::time::timeout(Duration::from_secs(10), answers)
            .await
            .expect("all 24 answered while all 24 were open");
        assert!(
            answers
                .iter()
                .all(|(status, body)| *status == 200 && body == &[9])
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_path_without_the_token_is_404() {
        let listener = start(1);
        let address = listener.address();
        let mut send = h2_client(&address).await;
        let (status, body) = get(&mut send, "/other/stored/3/1/2.png".into()).await;
        assert_eq!((status, body.len()), (404, 0));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_client_holding_http_1_1_is_still_answered() {
        let listener = start(1);
        let address = listener.address();
        let mut stream = tls(
            &address,
            client_config(&address.fingerprint, &[b"http/1.1"]),
        )
        .await
        .expect("handshake");
        assert_eq!(stream.get_ref().1.alpn_protocol(), Some(&b"http/1.1"[..]));
        let request =
            "GET /tok/stored/3/1/2.png HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut answer = Vec::new();
        let _ = stream.read_to_end(&mut answer).await;
        let text = String::from_utf8_lossy(&answer);
        assert!(text.starts_with("HTTP/1.1 200"), "{text}");
        assert!(
            text.contains("access-control-allow-origin: https://veloq.fit"),
            "{text}"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_plain_http_request_gets_no_tile() {
        let listener = start(1);
        let address = listener.address();
        let mut tcp = AsyncStream::connect((Ipv4Addr::LOCALHOST, address.port))
            .await
            .unwrap();
        tcp.write_all(b"GET /tok/stored/3/1/2.png HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .await
            .unwrap();
        let mut answer = Vec::new();
        let _ = tokio::time::timeout(Duration::from_secs(5), tcp.read_to_end(&mut answer)).await;
        assert!(!answer.windows(3).any(|w| w == [7, 7, 7]));
        assert!(!String::from_utf8_lossy(&answer).contains("200"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn another_certificate_is_not_accepted() {
        let listener = start(1);
        let address = listener.address();
        let wrong = "0".repeat(64);
        assert!(
            tls(&address, client_config(&wrong, &[b"h2"]))
                .await
                .is_err()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_rebind_keeps_the_certificate_and_the_port() {
        let listener = start(1);
        let before = listener.address();
        let listener = listener.rebind().expect("rebind");
        assert_eq!(listener.address(), before);
        let mut send = h2_client(&before).await;
        let (status, _) = get(&mut send, "/tok/stored/3/1/2.png".into()).await;
        assert_eq!(status, 200);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn connections_past_the_cap_are_closed_unanswered() {
        let listener = start(1);
        let address = listener.address();
        let mut open = Vec::new();
        for _ in 0..MAX_CONNECTIONS {
            let tcp = AsyncStream::connect((Ipv4Addr::LOCALHOST, address.port))
                .await
                .unwrap();
            open.push(tcp);
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
        let config = client_config(&address.fingerprint, &[b"h2"]);
        let over = tokio::time::timeout(Duration::from_secs(5), tls(&address, config)).await;
        assert!(matches!(over, Ok(Err(_)) | Err(_)));
        drop(open);
    }

    /// Scenario: the renderer aborts the tile that was leading a shared lookup
    /// and the stream is reset before the lookup has finished.
    ///
    /// Expected behaviour: the lookup still runs to its end, so the others
    /// waiting on it are answered rather than refused.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_reset_stream_does_not_stop_the_fetch_it_started() {
        let gate = Arc::new(tokio::sync::Notify::new());
        let finished = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let listener = TileListener::bind_on(
            "tok".to_string(),
            gated_answerer(Arc::clone(&gate), Arc::clone(&finished)),
            Arc::new(|_| {}),
            0,
        )
        .expect("bind");
        let address = listener.address();
        let mut send = h2_client(&address).await;
        let request = http::Request::get("https://127.0.0.1/tok/gated/5/1/1.pbf")
            .body(())
            .unwrap();
        let (response, mut stream) = send.send_request(request, true).unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        stream.send_reset(h2::Reason::CANCEL);
        drop(response);
        tokio::time::sleep(Duration::from_millis(200)).await;
        gate.notify_one();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !finished.load(Ordering::Acquire) && Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(finished.load(Ordering::Acquire), "the fetch was dropped");
    }

    /// Scenario: a request is open and its stream is reset.
    ///
    /// Expected behaviour: the connection's open-request count goes back to
    /// zero, so the idle close can still run.
    #[test]
    fn a_dropped_request_lowers_the_open_count() {
        let activity = Activity {
            open: AtomicUsize::new(0),
            last: Mutex::new(Instant::now()),
        };
        {
            let _open = activity.begin();
            assert_eq!(activity.open.load(Ordering::Acquire), 1);
        }
        assert_eq!(activity.open.load(Ordering::Acquire), 0);
    }
}
