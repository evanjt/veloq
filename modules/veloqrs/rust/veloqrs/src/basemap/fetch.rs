//! Filling the tile store from third-party tile hosts.
//!
//! Deliberately not the intervals.icu governor. That lane is shaped around one
//! base URL, mandatory auth and intervals.icu's own rate headers, none of which
//! a tile host has. Sharing it would also spend the athlete's intervals.icu
//! budget on imagery, which is not what that budget is for.

use super::TileStore;
use super::encoding;
use crate::poison::Recover;
use futures::{Stream, StreamExt};
use reqwest::header::{ACCEPT_ENCODING, CONTENT_ENCODING};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Identifies the app to tile hosts, most of which ask for it in their terms.
const TILE_USER_AGENT: &str = concat!("veloq/", env!("CARGO_PKG_VERSION"), " (+https://veloq.fit)");

/// One tile request every this often while filling the store. Background work
/// on someone else's servers, so it is paced well under what a map pan asks
/// for interactively.
pub const FILL_PACE: Duration = Duration::from_millis(100);

/// The most a tile or glyph range may hold, on the wire and again once
/// decompressed: a stop for a host that streams without end, or sends a small
/// gzip that inflates to gigabytes.
pub const MAX_TILE_BYTES: usize = 4 * 1024 * 1024;

/// The most a TileJSON document may hold. It names a template, its zoom range
/// and its layers, which is a few KB.
pub const MAX_TILEJSON_BYTES: usize = 256 * 1024;

/// How long a connection to a tile host may sit idle and still carry the next
/// burst. Past this a burst opens a connection of its own. Against the same
/// tile host, a burst on a connection left idle for two minutes, kept open by
/// keep-alive pings, came back slower than the same burst on a connection
/// opened for it with its handshake included, while one idle for 30 s answered
/// as fast as a warm one.
pub const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(30);

/// The most the rest of a burst waits on its leader, from when the leader was
/// sent. A connect and a TLS handshake take 100 to 300 ms on a mobile network
/// and the request after them one round trip more, so a leader still
/// unanswered past this is a slow host rather than a cold connection, and the
/// rest go on the wire without it.
pub const LEADER_WAIT: Duration = Duration::from_secs(1);

/// A tile request never reached a tile.
#[derive(Debug, thiserror::Error)]
pub enum TileFetchError {
    #[error("tile host unreachable: {0}")]
    Unreachable(String),
    #[error("tile host answered {status}")]
    Rejected { status: u16 },
    #[error("tile host answered with an empty body")]
    Empty,
    #[error("tile host sent more than {cap} bytes")]
    TooLarge { cap: usize },
    #[error("tile host sent a body that does not decode: {0}")]
    Garbled(String),
    #[error("could not store the tile: {0}")]
    Store(String),
}

/// A `reqwest` client of its own, paced by itself.
#[derive(Debug)]
pub struct TileFetcher {
    /// Negotiates the protocol, for a host not yet heard from and for one that
    /// answers over HTTP/1.1.
    client: reqwest::Client,
    /// Speaks only HTTP/2, for a host known to. A burst on its cold pool shares
    /// the one connection the first request opens, where a client negotiating
    /// the protocol would open one per request.
    http2: reqwest::Client,
    pace: Duration,
    /// The earliest a request may start. Reserved under the lock and waited on
    /// outside it, so concurrent callers queue rather than all sleeping to the
    /// same instant and firing together.
    next_slot: Mutex<Option<Instant>>,
    /// What each host's last answer showed, by scheme, host and port.
    hosts: Mutex<HashMap<String, HostAnswer>>,
    /// One per host, held by the request that opens a cold pool's connection.
    leaders: Mutex<HashMap<String, Arc<Leader>>>,
}

/// The request a cold pool's burst waits on, for one host.
#[derive(Debug, Default)]
struct Leader {
    /// Held from when the leader is sent until it is answered or fails.
    turn: tokio::sync::Mutex<()>,
    /// When the current leader was sent.
    sent: Mutex<Option<Instant>>,
}

/// What a host's last answer showed about the connection it came on.
#[derive(Debug, Clone, Copy)]
struct HostAnswer {
    /// Answered over HTTP/1.1, where one connection carries one request at a
    /// time and a burst needs a connection per request whatever goes first.
    http1: bool,
    /// When it answered, on the clock the pool keeps its idle time by.
    at: tokio::time::Instant,
}

/// Whether the connection a host last answered on is still in the pool: it
/// answered inside [`POOL_IDLE_TIMEOUT`]. The pool counts idle time from when
/// the body was read, which is after the answer, so this never says a
/// connection is open once the pool has let it go.
fn still_pooled(last: Option<HostAnswer>, now: tokio::time::Instant) -> bool {
    last.is_some_and(|answer| now.saturating_duration_since(answer.at) < POOL_IDLE_TIMEOUT)
}

/// Whether a request to a host goes alone before the rest of its burst: one
/// request first and the rest once it has answered, or once [`LEADER_WAIT`]
/// has passed.
///
/// Only for a host whose protocol is not known: never answered, or forgotten
/// after a send error. Until a connection has answered the client cannot know
/// the host speaks HTTP/2, so each request of a burst would open its own
/// connection and TLS handshake, and two dozen handshakes contend for the
/// radio where one would have carried them all. A host known to speak HTTP/2
/// goes through the client that shares one connect across a burst, so a
/// request sent alone there only spends a round trip the rest then wait on.
fn leads_burst(last: Option<HostAnswer>) -> bool {
    last.is_none()
}

/// The pool's key for a URL: scheme, host and port.
fn host_key(url: &str) -> String {
    match reqwest::Url::parse(url) {
        Ok(parsed) => format!(
            "{}://{}:{}",
            parsed.scheme(),
            parsed.host_str().unwrap_or_default(),
            parsed.port_or_known_default().unwrap_or_default()
        ),
        Err(_) => url.to_string(),
    }
}

/// The origin of a URL, `scheme://host:port/`, or `None` when it does not
/// parse as one, as a template naming its host by placeholder does not.
fn origin_of(url: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(url).ok()?;
    let origin = parsed.origin();
    origin
        .is_tuple()
        .then(|| format!("{}/", origin.ascii_serialization()))
}

impl TileFetcher {
    pub fn new(pace: Duration) -> Result<Self, String> {
        // gzip is asked for on every request and decompressed here rather than
        // by `reqwest`, so a tile can be kept as the host sent it. `reqwest`
        // would otherwise decompress before anything could see the body, and
        // a client that stopped asking would put half as many bytes again on
        // the wire with nothing counting them.
        let builder = || {
            reqwest::Client::builder()
                .user_agent(TILE_USER_AGENT)
                .timeout(Duration::from_secs(20))
                .no_gzip()
                .redirect(crate::net::client::https_only_policy())
                .https_only(crate::net::client::HTTPS_ONLY)
                .pool_idle_timeout(POOL_IDLE_TIMEOUT)
        };
        let (client, http2) = crate::runtime::in_context(|| {
            let client = builder()
                .build()
                .map_err(|e| format!("tile client: {}", e))?;
            let http2 = builder()
                .http2_prior_knowledge()
                .build()
                .map_err(|e| format!("tile client: {}", e))?;
            Ok::<_, String>((client, http2))
        })?;
        Ok(Self {
            client,
            http2,
            pace,
            next_slot: Mutex::new(None),
            hosts: Mutex::new(HashMap::new()),
            leaders: Mutex::new(HashMap::new()),
        })
    }

    /// The fetcher background fills use.
    pub fn for_fill() -> Result<Self, String> {
        Self::new(FILL_PACE)
    }

    /// One tile's bytes, decompressed. A non-success status, an unreachable
    /// host and an empty body are all failures: none of them is a tile, and
    /// storing any of them would serve a hole to the map for as long as it
    /// survived eviction.
    pub async fn fetch(&self, url: &str) -> Result<Vec<u8>, TileFetchError> {
        self.fetch_within(url, MAX_TILE_BYTES).await
    }

    /// A TileJSON document's bytes, decompressed, failing as
    /// [`fetch`](Self::fetch) does under the smaller cap a document takes.
    pub async fn fetch_tilejson(&self, url: &str) -> Result<Vec<u8>, TileFetchError> {
        self.fetch_within(url, MAX_TILEJSON_BYTES).await
    }

    /// A body decompressed, failing past `cap` bytes on the wire or once
    /// decompressed.
    async fn fetch_within(&self, url: &str, cap: usize) -> Result<Vec<u8>, TileFetchError> {
        let (sent, gzipped) = self.body(url, cap).await?;
        if !gzipped {
            return Ok(sent);
        }
        match encoding::gunzip_at_most(&sent, cap) {
            Ok(Some(body)) => Ok(body),
            Ok(None) => Err(TileFetchError::TooLarge { cap }),
            Err(e) => Err(TileFetchError::Garbled(e.to_string())),
        }
    }

    /// One tile's body as the host sent it: gzipped when the host gzipped it,
    /// which is how the store keeps it. Fails as [`fetch`](Self::fetch) does,
    /// and also on a body in an encoding never asked for, or labelled gzip and
    /// not a gzip stream, since nothing could decode either once kept.
    pub async fn fetch_as_sent(&self, url: &str) -> Result<Vec<u8>, TileFetchError> {
        self.body(url, MAX_TILE_BYTES).await.map(|(sent, _)| sent)
    }

    /// The body as sent, and whether the host gzipped it. A body past `cap`
    /// bytes fails, before any of it is read when the host declares its length.
    async fn body(&self, url: &str, cap: usize) -> Result<(Vec<u8>, bool), TileFetchError> {
        self.wait_for_slot().await;

        let host = host_key(url);
        if self.leads(&host) {
            let leader = self.leader(&host);
            match leader.turn.try_lock() {
                Ok(lead) => {
                    *leader.sent.lock_recover() = Some(Instant::now());
                    let response = self.send(&host, url).await;
                    drop(lead);
                    return answered_body(response?, cap).await;
                }
                // The rest of the burst waits for the leader to be answered
                // or to fail, and then goes together, or goes without it once
                // the leader has waited past a cold connection. A leader that
                // failed releases them all, so an outage is not met one
                // request at a time.
                Err(_) => {
                    let sent = *leader.sent.lock_recover();
                    let until = sent.unwrap_or_else(Instant::now) + LEADER_WAIT;
                    let _ = tokio::time::timeout_at(until.into(), leader.turn.lock()).await;
                }
            }
        }
        let response = self.send(&host, url).await?;
        answered_body(response, cap).await
    }

    /// Open a connection to the host a tile template names, ahead of the
    /// burst a pan is about to send, so the burst finds the handshake done.
    ///
    /// Nothing is sent when the host answered inside the pool's idle window,
    /// since its connection is still open. Otherwise one `HEAD` goes to the
    /// template's origin, through the client the next burst would use, which
    /// opens the connection without asking for a tile the pan may not need. On
    /// a host never heard from it takes the leader's turn, so a burst arriving
    /// during the handshake waits on it rather than opening connections of its
    /// own. The answer's status is ignored; a send error forgets the host, as
    /// it does for a tile.
    pub async fn warm(&self, template: &str) {
        let Some(origin) = origin_of(template) else {
            return;
        };
        let host = host_key(&origin);
        if still_pooled(self.answered(&host), tokio::time::Instant::now()) {
            return;
        }
        if !self.leads(&host) {
            let _ = self.send_as(reqwest::Method::HEAD, &host, &origin).await;
            return;
        }
        let leader = self.leader(&host);
        // A leader already on the wire is opening the connection this would.
        let Ok(lead) = leader.turn.try_lock() else {
            return;
        };
        *leader.sent.lock_recover() = Some(Instant::now());
        let _ = self.send_as(reqwest::Method::HEAD, &host, &origin).await;
        drop(lead);
    }

    /// Fetch one tile and store it as the host sent it. Returns the bytes
    /// stored.
    #[allow(clippy::too_many_arguments)]
    pub async fn fetch_into(
        &self,
        store: &TileStore,
        source: &str,
        z: u8,
        x: u32,
        y: u32,
        ext: &str,
        url: &str,
        pinned: bool,
    ) -> Result<u64, TileFetchError> {
        let bytes = self.fetch_as_sent(url).await?;
        store
            .put(source, z, x, y, ext, &bytes, pinned)
            .map_err(|e| TileFetchError::Store(e.to_string()))?;
        Ok(bytes.len() as u64)
    }

    /// Send one request and note what its answer showed about the host. Only
    /// headers are awaited, so a burst waiting on a leader is released before
    /// the leader's body has been read. A request that fails forgets the
    /// host's last answer, since the connection it went on may be closed.
    async fn send(&self, host: &str, url: &str) -> Result<reqwest::Response, TileFetchError> {
        self.send_as(reqwest::Method::GET, host, url).await
    }

    async fn send_as(
        &self,
        method: reqwest::Method,
        host: &str,
        url: &str,
    ) -> Result<reqwest::Response, TileFetchError> {
        let client = match self.answered(host) {
            Some(HostAnswer { http1: false, .. }) => &self.http2,
            _ => &self.client,
        };
        let sent = client
            .request(method, url)
            .header(ACCEPT_ENCODING, "gzip")
            .send()
            .await;
        let mut hosts = self.hosts.lock_recover();
        match sent {
            Ok(response) => {
                let answer = HostAnswer {
                    http1: response.version() <= reqwest::Version::HTTP_11,
                    at: tokio::time::Instant::now(),
                };
                hosts.insert(host.to_string(), answer);
                Ok(response)
            }
            Err(e) => {
                hosts.remove(host);
                Err(TileFetchError::Unreachable(e.to_string()))
            }
        }
    }

    fn leads(&self, host: &str) -> bool {
        leads_burst(self.answered(host))
    }

    fn answered(&self, host: &str) -> Option<HostAnswer> {
        self.hosts.lock_recover().get(host).copied()
    }

    fn leader(&self, host: &str) -> Arc<Leader> {
        Arc::clone(
            self.leaders
                .lock_recover()
                .entry(host.to_string())
                .or_default(),
        )
    }

    async fn wait_for_slot(&self) {
        if self.pace.is_zero() {
            return;
        }
        let wait = {
            let mut next = self.next_slot.lock_recover();
            let now = Instant::now();
            let slot = match *next {
                Some(at) if at > now => at,
                _ => now,
            };
            *next = Some(slot + self.pace);
            slot.saturating_duration_since(now)
        };
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
    }
}

/// The body of an answered request, as [`TileFetcher::body`] returns it.
async fn answered_body(
    response: reqwest::Response,
    cap: usize,
) -> Result<(Vec<u8>, bool), TileFetchError> {
    let status = response.status();
    if !status.is_success() {
        return Err(TileFetchError::Rejected {
            status: status.as_u16(),
        });
    }

    let gzipped = match response.headers().get(CONTENT_ENCODING) {
        None => false,
        Some(value) => match value.to_str().map(str::trim) {
            Ok(v) if v.eq_ignore_ascii_case("gzip") => true,
            Ok(v) if v.eq_ignore_ascii_case("identity") || v.is_empty() => false,
            _ => {
                return Err(TileFetchError::Garbled(format!(
                    "content-encoding {:?} was never asked for",
                    value
                )));
            }
        },
    };

    if declared_past_cap(response.content_length(), cap) {
        return Err(TileFetchError::TooLarge { cap });
    }
    let bytes = read_capped(response.bytes_stream(), cap).await?;
    if bytes.is_empty() {
        return Err(TileFetchError::Empty);
    }
    if gzipped && !encoding::is_gzip(&bytes) {
        return Err(TileFetchError::Garbled(
            "labelled gzip but not a gzip stream".to_string(),
        ));
    }
    Ok((bytes, gzipped))
}

/// Whether a declared `Content-Length` is already past `cap`.
fn declared_past_cap(declared: Option<u64>, cap: usize) -> bool {
    declared.is_some_and(|len| len > cap as u64)
}

/// A body read chunk by chunk, stopping at the first chunk that takes it past
/// `cap` bytes. A declared length is not trusted to bound it: a host can omit
/// it, or send more than it declared.
async fn read_capped<S, B, E>(mut stream: S, cap: usize) -> Result<Vec<u8>, TileFetchError>
where
    S: Stream<Item = Result<B, E>> + Unpin,
    B: AsRef<[u8]>,
    E: std::fmt::Display,
{
    let mut body = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| TileFetchError::Unreachable(e.to_string()))?;
        let chunk = chunk.as_ref();
        if body.len() + chunk.len() > cap {
            return Err(TileFetchError::TooLarge { cap });
        }
        body.extend_from_slice(chunk);
    }
    Ok(body)
}
