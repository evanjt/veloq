//! The single pooled transport for intervals.icu.
//!
//! Every request passes through the shared `Governor` (dispatch pace + policy
//! hook) and a unified retry loop that honours `Retry-After`. The auth header is
//! built once from the credential the transport holds - callers never pass an
//! `auth_header` per request.

use crate::net::governor::{
    self, Admission, AfterRefusal, AuthMethod, Dispatch, Governor, Lane, RateBudget,
};
use futures::StreamExt;
use reqwest::Client;
use serde::de::DeserializeOwned;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Retries for transient failures (429 / 5xx / transport). Matches the prior
/// axios client (`maxRetries = 3`).
pub(crate) const MAX_RETRIES: u32 = 3;

/// The most a response body may hold. Twice the FIT cap the import reads, so a
/// zipped original always fits, and a server that streams without end cannot
/// fill memory.
const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;

/// How long each lane may spend on one request, and how long the whole retry
/// loop may run for the lane a user is waiting on.
///
/// A total timeout on its own does nothing for the worst case, which is not a
/// dead network but a live one that accepts and then goes quiet: a captive
/// portal, hotel wifi, a black-holed DNS. There every attempt runs the full
/// ceiling, so the retries multiply it. Aeroplane mode fails in milliseconds by
/// comparison. So the interactive lane gets a short per-attempt ceiling and a
/// whole-request budget that stops it retrying into a wait nobody will sit
/// through, while backfill, which no one is watching, keeps the long ceiling
/// and the full retry budget.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LaneTimeouts {
    /// TCP connect ceiling, shared by both lanes. Without it a handshake that
    /// never completes burns a whole attempt.
    pub connect: Duration,
    /// Per-attempt ceiling for work a user is waiting on.
    pub interactive: Duration,
    /// Per-attempt ceiling for opportunistic backfill.
    pub backfill: Duration,
    /// Whole-request ceiling for the interactive lane, retries and backoff
    /// included.
    pub interactive_budget: Duration,
}

impl Default for LaneTimeouts {
    fn default() -> Self {
        Self {
            connect: Duration::from_secs(5),
            // Wide enough for a FIT file over a poor mobile connection, far
            // short of the two minutes the old 4 x 30s worst case cost.
            interactive: Duration::from_secs(8),
            backfill: Duration::from_secs(30),
            interactive_budget: Duration::from_secs(10),
        }
    }
}

impl LaneTimeouts {
    /// The ceiling for the attempt about to be dispatched. A budgeted lane
    /// never gets more than the budget has left, so the retries add up to the
    /// budget rather than multiplying the per-attempt ceiling.
    /// `spent` is how long the request has run, as the transport's clock
    /// reads it, so the remainder is a function of its inputs rather than of
    /// when it was asked.
    fn attempt(&self, lane: Lane, spent: Duration) -> Duration {
        match self.budget(lane) {
            None => self.backfill,
            Some(budget) => self.interactive.min(budget.saturating_sub(spent)),
        }
    }

    /// Whether an attempt given `timeout` was cut short by the budget rather
    /// than given the lane's full per-attempt ceiling.
    fn cut_by_budget(&self, lane: Lane, timeout: Duration) -> bool {
        self.budget(lane).is_some() && timeout < self.interactive
    }

    /// The whole-request ceiling for `lane`, if it has one.
    fn budget(&self, lane: Lane) -> Option<Duration> {
        match lane {
            Lane::Interactive => Some(self.interactive_budget),
            Lane::Backfill | Lane::Garmin => None,
        }
    }
}

/// A failed request, classified so the service can react (e.g. `Unauthorized`
/// drives the `authExpired` status).
#[derive(Debug)]
pub enum NetError {
    /// 401 - credentials rejected; the service emits `authExpired`.
    Unauthorized,
    /// 429 after exhausting retries.
    RateLimited,
    /// The request budget sent nothing, or a refusal set a cooldown: nothing
    /// is sent for this work before `until`. Not a failure of the work, which
    /// is still owed, and never a reason to back it off further.
    Deferred {
        until: chrono::DateTime<chrono::Utc>,
    },
    /// Any other non-success HTTP status.
    Http { status: u16, body: String },
    /// Network / timeout failure after retries.
    Transport(String),
    /// Body did not deserialize into the expected shape.
    Decode(String),
    /// A local file backing a request body could not be read. Not a network
    /// failure, so it must never be queued for a connectivity retry.
    Io(String),
    /// A local read the step depended on failed. Not a network failure and
    /// never worth a connectivity retry: what the step needed is in the
    /// database, and the page it fetched is not written without it.
    Storage(String),
    /// A local write the step depended on failed because the device has no
    /// space left. Not a network failure, and a retry fails the same way until
    /// space is freed, so the athlete is told to free it.
    StorageFull(String),
    /// The engine was gone when the step went to write what it had fetched.
    /// A restore or a clear-and-sync destroys it mid-run, and the bytes are
    /// then dropped. Not a network failure and never worth a retry: the
    /// library the run was writing into no longer exists.
    EngineClosed,
}

impl std::fmt::Display for NetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NetError::Unauthorized => write!(f, "unauthorized (401)"),
            NetError::RateLimited => write!(f, "rate limited (429) after retries"),
            NetError::Deferred { until } => {
                write!(f, "{DEFERRED_ERROR_PREFIX} until {}", until.to_rfc3339())
            }
            NetError::Http { status, body } => write!(f, "HTTP {}: {}", status, body),
            NetError::EngineClosed => write!(f, "the engine closed during the run"),
            NetError::Transport(e) => write!(f, "transport error: {}", e),
            NetError::Decode(e) => write!(f, "decode error: {}", e),
            NetError::Io(e) => write!(f, "file error: {}", e),
            NetError::Storage(e) => write!(f, "local read failed: {}", e),
            NetError::StorageFull(e) => write!(f, "device storage is full: {}", e),
        }
    }
}

/// How a deferral's text begins, for the callers that carry a failure as its
/// text and still have to tell a deferral from a failure.
pub const DEFERRED_ERROR_PREFIX: &str = "deferred by the request budget";

/// When a deferral carried as its text lifts, read back from what `Display`
/// wrote. `None` for any other text, or a deferral whose instant does not read.
pub fn deferred_until(text: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    let instant = text
        .strip_prefix(DEFERRED_ERROR_PREFIX)?
        .strip_prefix(" until ")?;
    chrono::DateTime::parse_from_rfc3339(instant)
        .ok()
        .map(|at| at.with_timezone(&chrono::Utc))
}

impl std::error::Error for NetError {}

impl NetError {
    /// A database failure behind a step, named by `context`. A full disk is
    /// told apart here, where the SQLite code is still in hand, because the
    /// message it becomes carries no code a later reader could trust.
    pub fn storage(context: impl std::fmt::Display, e: &rusqlite::Error) -> Self {
        let message = format!("{context}: {e}");
        if crate::persistence::is_disk_full(e) {
            NetError::StorageFull(message)
        } else {
            NetError::Storage(message)
        }
    }

    /// The request never reached the server or timed out, so the network is
    /// absent and the same request is as likely to work once it returns. A
    /// rate limit or a 5xx is the server answering, and is not this.
    pub fn is_network_absent(&self) -> bool {
        matches!(self, NetError::Transport(_))
    }

    /// intervals.icu or the request budget said not now: a deferral, or a
    /// 429 the retries ran out on. It speaks for every request behind it, so
    /// a walk over many stops at the first one rather than asking the rest,
    /// and nothing about the item asked for is wrong.
    pub fn is_refusal(&self) -> bool {
        matches!(self, NetError::Deferred { .. } | NetError::RateLimited)
    }

    /// Whether upstream answered that it holds nothing for the one item asked
    /// about: a 404, 410 or 422. That is an answer and not a failure, so the
    /// caller stores it as empty rather than leaving the item owed.
    pub fn is_absent_answer(&self) -> bool {
        matches!(self, NetError::Http { status, .. } if matches!(status, 404 | 410 | 422))
    }

    /// What this failure says about the one item a download pass asked for.
    /// Every pass over a queue of items reads its failures through this, so
    /// they count, withhold and release them alike.
    pub fn failed_ask(&self) -> FailedAsk {
        if self.is_refusal() || matches!(self, NetError::Unauthorized) {
            FailedAsk::Walk
        } else if matches!(self, NetError::Http { status: 403, .. }) {
            FailedAsk::Withheld
        } else if self.is_connectivity() {
            FailedAsk::Unreachable
        } else {
            FailedAsk::Answered
        }
    }

    /// The connection is gone or the server failed, so the next request will
    /// fare no better: the request never reached the server or timed out, or
    /// the server answered 5xx. A 404, a rate limit, a rejected credential or
    /// a body that will not parse is upstream answering about one request,
    /// and is not this.
    pub fn is_connectivity(&self) -> bool {
        match self {
            NetError::Transport(_) => true,
            NetError::Http { status, .. } => *status >= 500,
            _ => false,
        }
    }
}

/// What a failed ask says about the one item it asked for, from
/// [`NetError::failed_ask`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailedAsk {
    /// A refusal or a rejected credential. It speaks for every request behind
    /// it, so the item stays owed and nothing is counted against it.
    Walk,
    /// A 403, which is what a block on the item's data looks like. It waits
    /// for a new version or the athlete's Try again, and never retires.
    Withheld,
    /// The connection or the server failed. It counts against the item only
    /// while the link is known to work, and it is never an answer: Try again
    /// asks for an item it retired.
    Unreachable,
    /// Upstream replied about this item, with a 404 or a body that will not
    /// parse. It counts, and not counting it would wedge a queue derived in
    /// the same order every pass.
    Answered,
}

/// Pooled HTTP transport bound to one base URL and one credential.
///
/// Cloning shares the pool: `Client` is a handle and the governor is an `Arc`,
/// so a clone is the same connections and the same rate limit, not a second
/// one. Cheap enough to hand a copy to a caller that outlives the original.
#[derive(Clone)]
pub struct Transport {
    client: Client,
    base_url: String,
    auth_header: String,
    governor: Arc<Governor>,
    timeouts: LaneTimeouts,
    /// Time since an arbitrary fixed point. The request budget is measured
    /// against it, so a test can drive the budget without waiting it out.
    clock: Clock,
}

/// A monotonic reading as the time elapsed since some fixed point.
type Clock = Arc<dyn Fn() -> Duration + Send + Sync>;

fn process_clock() -> Clock {
    static EPOCH: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    let epoch = *EPOCH.get_or_init(Instant::now);
    Arc::new(move || epoch.elapsed())
}

/// One client for the whole process, so a spawned job reuses the connection the
/// last one opened.
///
/// A transport used to be built per job and each built its own client, so the
/// pool settings below did nothing across jobs: the pool went with the
/// transport and every on-demand fetch paid a TCP connect and a TLS handshake,
/// 100 to 300 ms on mobile, before the request a screen was waiting on. The
/// credential is not the client's, so one pool serves every athlete and every
/// lane; the governor is shared the same way.
///
/// `Client` is a handle, so the clone is the same pool rather than a copy of it.
static SHARED_CLIENT: std::sync::OnceLock<Result<Client, String>> = std::sync::OnceLock::new();

fn shared_client() -> Result<Client, String> {
    SHARED_CLIENT
        .get_or_init(|| build_client(LaneTimeouts::default()))
        .clone()
}

fn build_client(timeouts: LaneTimeouts) -> Result<Client, String> {
    crate::runtime::in_context(|| build_client_entered(timeouts))
}

fn build_client_entered(timeouts: LaneTimeouts) -> Result<Client, String> {
    Client::builder()
        // Sends `Accept-Encoding: gzip` and decodes the body transparently.
        .gzip(true)
        .pool_max_idle_per_host(16)
        .pool_idle_timeout(Duration::from_secs(60))
        .tcp_keepalive(Duration::from_secs(30))
        .connect_timeout(timeouts.connect)
        // The floor for a request that names no lane ceiling of its own.
        .timeout(timeouts.backfill)
        .redirect(crate::net::client::same_host_policy())
        .https_only(crate::net::client::HTTPS_ONLY)
        .build()
        .map_err(|e| format!("failed to build HTTP client: {}", e))
}

/// One client for Garmin, which follows no redirect and speaks HTTPS only.
static GARMIN_CLIENT: std::sync::OnceLock<Result<Client, String>> = std::sync::OnceLock::new();

fn build_credential_client(https_only: bool) -> Result<Client, String> {
    crate::runtime::in_context(|| build_credential_client_entered(https_only))
}

fn build_credential_client_entered(https_only: bool) -> Result<Client, String> {
    Client::builder()
        .gzip(true)
        .pool_max_idle_per_host(4)
        .pool_idle_timeout(Duration::from_secs(60))
        .connect_timeout(LaneTimeouts::default().connect)
        .timeout(LaneTimeouts::default().backfill)
        // A credential goes to the host it was built for and nowhere else, so
        // a redirect answer is an error rather than a second request.
        .redirect(crate::net::client::no_redirect())
        .https_only(https_only)
        .build()
        .map_err(|e| format!("failed to build HTTP client: {}", e))
}

impl Transport {
    /// Build a transport for a credential that must reach one host only: no
    /// redirect is followed, and with `https_only` no plain-HTTP request is
    /// sent. `https_only` is false only for tests against a local mock.
    pub(crate) fn credentialed(
        base_url: impl Into<String>,
        auth: AuthMethod<'_>,
        governor: Arc<Governor>,
        https_only: bool,
    ) -> Result<Self, String> {
        let client = if https_only {
            GARMIN_CLIENT
                .get_or_init(|| build_credential_client(true))
                .clone()?
        } else {
            build_credential_client(false)?
        };
        Ok(Self {
            client,
            base_url: base_url.into(),
            auth_header: governor::format_auth_header(auth),
            governor,
            timeouts: LaneTimeouts::default(),
            clock: process_clock(),
        })
    }

    /// Build a transport on the shared process governor.
    pub fn new(base_url: impl Into<String>, auth: AuthMethod<'_>) -> Result<Self, String> {
        Self::with_governor(base_url, auth, governor::GOVERNOR.clone())
    }

    /// Build a transport on a specific governor, for tests that want an
    /// isolated, fast-paced limiter. Production code builds through `new`:
    /// the process governor carries the request budget, so a second governor
    /// is a second budget that spends past the allowance and goes uncounted.
    pub fn with_governor(
        base_url: impl Into<String>,
        auth: AuthMethod<'_>,
        governor: Arc<Governor>,
    ) -> Result<Self, String> {
        Self::with_timeouts(base_url, auth, governor, LaneTimeouts::default())
    }

    /// Build a transport with explicit lane timeouts.
    ///
    /// The client is shared for the default timeouts, which is every caller in
    /// the app: only tests pass their own, and those build one of their own so
    /// a test's short ceilings never reach a real request.
    pub fn with_timeouts(
        base_url: impl Into<String>,
        auth: AuthMethod<'_>,
        governor: Arc<Governor>,
        timeouts: LaneTimeouts,
    ) -> Result<Self, String> {
        let client = if timeouts == LaneTimeouts::default() {
            shared_client()?
        } else {
            build_client(timeouts)?
        };
        Ok(Self {
            client,
            base_url: base_url.into(),
            auth_header: governor::format_auth_header(auth),
            governor,
            timeouts,
            clock: process_clock(),
        })
    }

    /// The governor this transport draws on.
    pub(crate) fn governor(&self) -> &Arc<Governor> {
        &self.governor
    }

    /// When the work `e` refused may be asked for again, or `None` when `e`
    /// is not a refusal. A deferral carries its own time; a 429 the retries
    /// ran out on waits for the cooldown it left, or the first rung of the
    /// cooldown ladder when it left none.
    pub fn refusal_lifts_at(
        &self,
        e: &NetError,
        now: chrono::DateTime<chrono::Utc>,
    ) -> Option<chrono::DateTime<chrono::Utc>> {
        match e {
            NetError::Deferred { until } => Some(*until),
            NetError::RateLimited => Some(self.governor.refusal_lifts_at(now)),
            _ => None,
        }
    }

    /// When a walk stopped by refusals may resume: the latest deferral time it
    /// saw, and when a 429 was among them, no earlier than the cooldown it
    /// left. A walk that names neither waits the first rung of the ladder.
    pub fn refusals_lift_at(
        &self,
        deferred_until: Option<chrono::DateTime<chrono::Utc>>,
        rate_limited: bool,
        now: chrono::DateTime<chrono::Utc>,
    ) -> chrono::DateTime<chrono::Utc> {
        let limited =
            (rate_limited || deferred_until.is_none()).then(|| self.governor.refusal_lifts_at(now));
        deferred_until
            .into_iter()
            .chain(limited)
            .max()
            .unwrap_or(now)
    }

    /// Until when a refusal from intervals.icu holds every request at `now`,
    /// or `None` when none does. A deferral outside one is the install's own
    /// allowance, not intervals.icu.
    pub fn cooldown_until(
        &self,
        now: chrono::DateTime<chrono::Utc>,
    ) -> Option<chrono::DateTime<chrono::Utc>> {
        self.governor.cooldown_until(now)
    }

    /// The request URL for a path. A test build refuses a host beyond
    /// loopback here, before a socket opens, since every request of the
    /// transport is built through this one function.
    fn url(&self, path: &str) -> Result<String, NetError> {
        let url = format!("{}{}", self.base_url, path);
        #[cfg(test)]
        refuse_beyond_loopback(&url)?;
        Ok(url)
    }

    /// GET a path and deserialize the JSON body into `T`.
    pub async fn get_json<T: DeserializeOwned>(
        &self,
        path: &str,
        query: &[(&str, &str)],
        dispatch: impl Into<Dispatch>,
    ) -> Result<T, NetError> {
        let body = self.get_bytes(path, query, dispatch).await?;
        serde_json::from_slice::<T>(&body).map_err(|e| NetError::Decode(e.to_string()))
    }

    /// GET a path and return the raw response bytes (e.g. a FIT file).
    pub async fn get_bytes(
        &self,
        path: &str,
        query: &[(&str, &str)],
        dispatch: impl Into<Dispatch>,
    ) -> Result<Vec<u8>, NetError> {
        let dispatch = dispatch.into();
        let lane = dispatch.lane;
        let url = self.url(path)?;
        let mut attempt = 0u32;
        let started = (self.clock)();
        // What the last attempt failed with, returned as it stands when the
        // governor's wait for the next slot leaves no budget to send it in, or
        // too little for the retry to finish.
        let mut last: Option<NetError> = None;
        loop {
            // Single shared choke point: the budget, then the pace.
            let (probe, generation) = match self.governor.acquire_stamped(dispatch).await {
                (Admission::Deferred { until }, _) => return Err(NetError::Deferred { until }),
                (admission, generation) => (admission == Admission::Probe, generation),
            };
            let timeout = self.timeouts.attempt(lane, self.spent(started));
            if timeout.is_zero() {
                return Err(last.unwrap_or_else(budget_spent));
            }

            let send = self
                .client
                .get(&url)
                .header("Authorization", &self.auth_header)
                .query(query)
                .timeout(timeout)
                .send()
                .await;

            match send {
                Ok(resp) => {
                    let status = resp.status();
                    let budget = parse_budget(resp.headers());

                    if status.is_success() {
                        self.note_success(lane, &budget, generation);
                        // The elevation pass's own ask cannot vouch for itself.
                        if lane != Lane::Garmin && !path.ends_with("/streams.json") {
                            crate::net::connectivity::note_link_proof();
                        }
                        return match read_body(resp, MAX_BODY_BYTES).await {
                            Ok((body, true)) => Ok(body),
                            Ok((_, false)) => Err(NetError::Decode(format!(
                                "the answer is larger than {MAX_BODY_BYTES} bytes"
                            ))),
                            Err(e) => Err(NetError::Transport(e.to_string())),
                        };
                    }
                    if status == reqwest::StatusCode::UNAUTHORIZED {
                        return Err(NetError::Unauthorized);
                    }
                    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
                        if let AfterRefusal::Cooldown { until } =
                            self.note_refusal(lane, resp, &budget, probe).await
                        {
                            return Err(NetError::Deferred { until });
                        }
                        attempt += 1;
                        let wait = governor::decide_backoff(
                            budget.retry_after_secs,
                            attempt,
                            true,
                            self.governor.jitter(),
                        );
                        if attempt > MAX_RETRIES || !self.retry_fits(lane, started, wait) {
                            return Err(NetError::RateLimited);
                        }
                        last = Some(NetError::RateLimited);
                        self.governor.backoff_pause(wait).await;
                        continue;
                    }
                    let code = status.as_u16();
                    let body = answer_text(resp).await;
                    let failed = NetError::Http { status: code, body };
                    if status.is_server_error() && attempt < MAX_RETRIES {
                        let wait = governor::decide_backoff(
                            None,
                            attempt + 1,
                            false,
                            self.governor.jitter(),
                        );
                        if self.retry_fits(lane, started, wait) {
                            attempt += 1;
                            last = Some(failed);
                            self.governor.backoff_pause(wait).await;
                            continue;
                        }
                    }
                    return Err(failed);
                }
                Err(e) => {
                    attempt += 1;
                    let wait =
                        governor::decide_backoff(None, attempt, false, self.governor.jitter());
                    if attempt > MAX_RETRIES || !self.retry_fits(lane, started, wait) {
                        // A retry sent with only what the budget had left, and
                        // timed out in it, says nothing new about the server,
                        // so the answer worth reporting is the one it retried.
                        let cut_short = self.timeouts.cut_by_budget(lane, timeout);
                        return Err(match last {
                            Some(prev) if cut_short && e.is_timeout() => prev,
                            _ => NetError::Transport(e.to_string()),
                        });
                    }
                    last = Some(NetError::Transport(e.to_string()));
                    self.governor.backoff_pause(wait).await;
                }
            }
        }
    }

    /// POST a JSON body and return the raw response bytes.
    ///
    /// Write retry policy, deliberately narrower than the GET path: only a 429
    /// is retried. A POST that creates an activity may already have been applied
    /// when a 5xx or a dropped connection comes back, so retrying it here risks
    /// a duplicate activity. Those surface to the caller instead, and the upload
    /// queue looks for the activity on the server before it sends again. A 429
    /// is the one safe retry, because the server rejected the request outright.
    pub async fn post_json(
        &self,
        path: &str,
        body: &serde_json::Value,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Vec<u8>, NetError> {
        self.write_json(reqwest::Method::POST, path, Some(body), dispatch.into())
            .await
    }

    /// POST with no body and return the raw response bytes, under the same
    /// write retry policy as `post_json`.
    pub async fn post_empty(
        &self,
        path: &str,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Vec<u8>, NetError> {
        self.write_json(reqwest::Method::POST, path, None, dispatch.into())
            .await
    }

    /// PUT a JSON body and return the raw response bytes, under the same
    /// write retry policy as `post_json`.
    pub async fn put_json(
        &self,
        path: &str,
        body: &serde_json::Value,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Vec<u8>, NetError> {
        self.write_json(reqwest::Method::PUT, path, Some(body), dispatch.into())
            .await
    }

    /// DELETE with no body, returning the raw response bytes, under the same
    /// write retry policy as `post_json`.
    pub async fn delete(
        &self,
        path: &str,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Vec<u8>, NetError> {
        self.write_json(reqwest::Method::DELETE, path, None, dispatch.into())
            .await
    }

    async fn write_json(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&serde_json::Value>,
        dispatch: Dispatch,
    ) -> Result<Vec<u8>, NetError> {
        let lane = dispatch.lane;
        let url = self.url(path)?;
        let mut attempt = 0u32;
        let started = (self.clock)();
        loop {
            // Same single choke point as the reads: writes share the budget
            // and the pace.
            let (probe, generation) = match self.governor.acquire_stamped(dispatch).await {
                (Admission::Deferred { until }, _) => return Err(NetError::Deferred { until }),
                (admission, generation) => (admission == Admission::Probe, generation),
            };
            let timeout = self.timeouts.attempt(lane, self.spent(started));
            if timeout.is_zero() {
                // Only a 429 is ever retried here, so a retry that finds the
                // budget spent reports the 429 it was retrying.
                return Err(if attempt == 0 {
                    budget_spent()
                } else {
                    NetError::RateLimited
                });
            }
            let mut req = self
                .client
                .request(method.clone(), &url)
                .header("Authorization", &self.auth_header)
                .timeout(timeout);
            if let Some(body) = body {
                req = req.json(body);
            }
            let send = req.send().await;
            if attempt > 0
                && self.timeouts.cut_by_budget(lane, timeout)
                && send.as_ref().is_err_and(|e| e.is_timeout())
            {
                // The retry ran in what the budget had left and did not finish
                // in it, so it reports the 429 it was retrying, as a retry the
                // budget left no time for at all does above.
                return Err(NetError::RateLimited);
            }
            match self
                .settle_write(lane, send, attempt, probe, generation)
                .await
            {
                WriteStep::Done(result) => return result,
                WriteStep::Backoff(wait) => {
                    if !self.retry_fits(lane, started, wait) {
                        return Err(NetError::RateLimited);
                    }
                    attempt += 1;
                    self.governor.backoff_pause(wait).await;
                }
            }
        }
    }

    /// POST a multipart body whose file part streams straight off the device
    /// filesystem, so a large FIT never lands in memory as bytes.
    ///
    /// `fields` are the plain text parts, in the order the server should see
    /// them. Same write retry policy as `post_json`: 429 only, inside the same
    /// whole-request budget. `timeout` replaces the lane's per-attempt ceiling,
    /// since a large file needs longer to send than a JSON body. The budget
    /// bounds the retries, never the first attempt, so an upload queued behind
    /// other traffic is still sent.
    pub async fn post_multipart(
        &self,
        path: &str,
        file: &FilePart<'_>,
        fields: &[(&str, String)],
        query: &[(&str, &str)],
        dispatch: impl Into<Dispatch>,
        timeout: Duration,
    ) -> Result<Vec<u8>, NetError> {
        let dispatch = dispatch.into();
        let lane = dispatch.lane;
        let url = self.url(path)?;
        let mut attempt = 0u32;
        let started = (self.clock)();
        loop {
            let (probe, generation) = match self.governor.acquire_stamped(dispatch).await {
                (Admission::Deferred { until }, _) => return Err(NetError::Deferred { until }),
                (admission, generation) => (admission == Admission::Probe, generation),
            };
            if attempt > 0 && self.timeouts.attempt(lane, self.spent(started)).is_zero() {
                return Err(NetError::RateLimited);
            }
            // Rebuilt every attempt: a streamed body cannot be replayed.
            let mut form = reqwest::multipart::Form::new()
                .part(file.field.to_string(), streamed_file_part(file).await?);
            for (name, value) in fields {
                form = form.text((*name).to_string(), value.clone());
            }
            let req = self
                .client
                .post(&url)
                .header("Authorization", &self.auth_header)
                .query(query)
                .timeout(timeout)
                .multipart(form);
            match self
                .settle_write(lane, req.send().await, attempt, probe, generation)
                .await
            {
                WriteStep::Done(result) => return result,
                WriteStep::Backoff(wait) => {
                    if !self.retry_fits(lane, started, wait) {
                        return Err(NetError::RateLimited);
                    }
                    attempt += 1;
                    self.governor.backoff_pause(wait).await;
                }
            }
        }
    }

    /// Whether the backoff still leaves the lane's whole-request budget with
    /// time to dispatch again. A server that fails fast keeps every retry; a
    /// socket that hangs spends the budget on the first attempt and gets none.
    /// Backfill has no budget and always retries.
    fn retry_fits(&self, lane: Lane, started: Duration, wait: Duration) -> bool {
        match self.timeouts.budget(lane) {
            None => true,
            Some(budget) => self.spent(started) + wait < budget,
        }
    }

    /// How long the request that began at `started` has run.
    fn spent(&self, started: Duration) -> Duration {
        (self.clock)().saturating_sub(started)
    }

    /// Hand a success to the governor, and resume at once whatever waited on
    /// a cooldown it ended.
    fn note_success(&self, lane: Lane, budget: &RateBudget, generation: u64) {
        // Garmin's answers say nothing about intervals.icu's cooldown.
        if lane == Lane::Garmin {
            self.governor.note_garmin_success();
            return;
        }
        if let Some(line) = first_pair_record(budget) {
            log::info!("veloqrs: [transport] {line}");
        }
        if self
            .governor
            .note_success_under(budget, self.governor.now(), generation)
        {
            crate::net::resume::cooldown_cleared();
        }
    }

    /// Hand a 429 to the governor, whose budget classifies it and decides
    /// between an inline retry and a cooldown, and log the whole response,
    /// since the shape of the application's refusal is known only from what
    /// reaches here. `probe` is whether the refused request was a cooldown's
    /// probe.
    async fn note_refusal(
        &self,
        lane: Lane,
        resp: reqwest::Response,
        budget: &RateBudget,
        probe: bool,
    ) -> AfterRefusal {
        let status = resp.status().as_u16();
        let headers = resp.headers().clone();
        let body = answer_bytes(resp).await;
        if lane == Lane::Garmin {
            // Garmin's refusal holds Garmin's lane and nothing of
            // intervals.icu's budget.
            let until = self
                .governor
                .note_garmin_refusal(budget.retry_after_secs, self.governor.now());
            return AfterRefusal::Cooldown { until };
        }
        let via = headers.get("via").and_then(|v| v.to_str().ok());
        let after = self
            .governor
            .note_refusal(budget, via, &body, probe, self.governor.now());
        log::warn!(
            "veloqrs: [transport] refused, {after:?}: {}",
            refusal_record(status, &headers, &body)
        );
        after
    }

    /// Classify a write response under the write retry policy.
    async fn settle_write(
        &self,
        lane: Lane,
        send: Result<reqwest::Response, reqwest::Error>,
        attempt: u32,
        probe: bool,
        generation: u64,
    ) -> WriteStep {
        let resp = match send {
            Ok(resp) => resp,
            Err(e) => return WriteStep::Done(Err(NetError::Transport(e.to_string()))),
        };
        let status = resp.status();
        let budget = parse_budget(resp.headers());

        if status.is_success() {
            self.note_success(lane, &budget, generation);
            // The status says the server applied the write. A body that breaks
            // off after it loses only the answer's detail, and reporting a
            // transport failure would have the caller send the write again.
            let body = match read_body(resp, MAX_BODY_BYTES).await {
                Ok((bytes, true)) => bytes,
                Ok((_, false)) => {
                    log::warn!(
                        "veloqrs: [transport] a write landed but its answer is past the cap"
                    );
                    Vec::new()
                }
                Err(e) => {
                    log::warn!("veloqrs: [transport] a write landed but its answer broke off: {e}");
                    Vec::new()
                }
            };
            return WriteStep::Done(Ok(body));
        }
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return WriteStep::Done(Err(NetError::Unauthorized));
        }
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            if let AfterRefusal::Cooldown { until } =
                self.note_refusal(lane, resp, &budget, probe).await
            {
                return WriteStep::Done(Err(NetError::Deferred { until }));
            }
            if attempt >= MAX_RETRIES {
                return WriteStep::Done(Err(NetError::RateLimited));
            }
            return WriteStep::Backoff(governor::decide_backoff(
                budget.retry_after_secs,
                attempt + 1,
                true,
                self.governor.jitter(),
            ));
        }
        let code = status.as_u16();
        let body = answer_text(resp).await;
        WriteStep::Done(Err(NetError::Http { status: code, body }))
    }
}

/// The error for a request whose governor wait used up its lane's budget
/// before anything was sent.
/// Refuses a URL whose host is not loopback. Tests run against local fakes and
/// never reach a real server.
#[cfg(test)]
fn refuse_beyond_loopback(url: &str) -> Result<(), NetError> {
    let host = reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_matches(['[', ']']).to_string()));
    let loopback = host.as_deref().is_some_and(|h| {
        h == "localhost"
            || h.parse::<std::net::IpAddr>()
                .is_ok_and(|ip| ip.is_loopback())
    });
    if loopback {
        Ok(())
    } else {
        Err(NetError::Transport(format!(
            "a test may not open a connection beyond loopback: {url}"
        )))
    }
}

fn budget_spent() -> NetError {
    NetError::Transport("the request budget ran out waiting for a dispatch slot".to_string())
}

/// What a write response asks the caller to do next.
enum WriteStep {
    Done(Result<Vec<u8>, NetError>),
    Backoff(Duration),
}

/// A file part sourced from a path on the device rather than from memory.
pub struct FilePart<'a> {
    /// Multipart field name the server expects.
    pub field: &'a str,
    /// Where the file sits on the device. A `file://` URI is accepted, since
    /// that is the form the app's storage layer hands around.
    pub path: &'a str,
    /// The filename recorded against the upload.
    pub filename: &'a str,
}

/// Open a file part and wrap it as a length-known stream. The length keeps the
/// request on `Content-Length` rather than chunked encoding.
async fn streamed_file_part(file: &FilePart<'_>) -> Result<reqwest::multipart::Part, NetError> {
    let path = strip_file_scheme(file.path);
    let handle = tokio::fs::File::open(path)
        .await
        .map_err(|e| NetError::Io(format!("cannot open {}: {}", path, e)))?;
    let len = handle
        .metadata()
        .await
        .map_err(|e| NetError::Io(format!("cannot size {}: {}", path, e)))?
        .len();
    let body = reqwest::Body::wrap_stream(tokio_util::io::ReaderStream::new(handle));
    reqwest::multipart::Part::stream_with_length(body, len)
        .file_name(file.filename.to_string())
        .mime_str("application/octet-stream")
        .map_err(|e| NetError::Io(e.to_string()))
}

/// Drop a `file://` scheme so an app storage URI opens as a filesystem path.
/// No percent-decoding: the paths that reach here are generated ids under the
/// app's own document directory, never user-typed text.
pub(crate) fn strip_file_scheme(path: &str) -> &str {
    path.strip_prefix("file://").unwrap_or(path)
}

/// The first `limit` bytes of a body, and whether the body ended within them.
/// Reads stop at `limit`, so a body with no end holds no more than that.
async fn read_body(
    resp: reqwest::Response,
    limit: usize,
) -> Result<(Vec<u8>, bool), reqwest::Error> {
    let mut body = Vec::new();
    let mut chunks = resp.bytes_stream();
    while let Some(chunk) = chunks.next().await {
        let chunk = chunk?;
        let room = limit - body.len();
        if chunk.len() > room {
            body.extend_from_slice(&chunk[..room]);
            return Ok((body, false));
        }
        body.extend_from_slice(&chunk);
    }
    Ok((body, true))
}

/// A refusal's body for the log and the error, cut short at the cap. A body
/// that breaks off leaves none, as the answer did before the cap.
async fn answer_bytes(resp: reqwest::Response) -> Vec<u8> {
    read_body(resp, MAX_BODY_BYTES)
        .await
        .map(|(bytes, _)| bytes)
        .unwrap_or_default()
}

async fn answer_text(resp: reqwest::Response) -> String {
    String::from_utf8_lossy(&answer_bytes(resp).await).into_owned()
}

/// `Retry-After` and the `X-RateLimit-*` pair, whichever a response carries.
fn parse_budget(headers: &reqwest::header::HeaderMap) -> RateBudget {
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    governor::parse_rate_headers(
        header("retry-after"),
        header("x-ratelimit-limit"),
        header("x-ratelimit-remaining"),
    )
}

/// How much of a refused response's body is logged.
const REFUSAL_BODY_LOG_BYTES: usize = 200;

/// One log line describing a refused response: the status, every header and
/// the start of the body. A cookie's value is withheld.
fn refusal_record(status: u16, headers: &reqwest::header::HeaderMap, body: &[u8]) -> String {
    let headers = headers
        .iter()
        .map(|(name, value)| {
            let value = if name == reqwest::header::SET_COOKIE {
                "<withheld>".into()
            } else {
                String::from_utf8_lossy(value.as_bytes())
            };
            format!("{name}: {value}")
        })
        .collect::<Vec<_>>()
        .join("; ");
    let body = String::from_utf8_lossy(&body[..body.len().min(REFUSAL_BODY_LOG_BYTES)]);
    format!("status {status}, headers [{headers}], body {body:?}")
}

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

/// Whether the pair's first arrival, and its first absence, are logged.
struct PairLogged {
    arrived: AtomicBool,
    absent: AtomicBool,
}

static PAIR_LOGGED: PairLogged = PairLogged {
    arrived: AtomicBool::new(false),
    absent: AtomicBool::new(false),
};

/// The line to log for a success's budget pair, once per process for each of
/// its two outcomes: the first response that carries the pair, with its
/// figures, and the first that carries none. One shared log then settles
/// whether the pair arrives at all.
fn first_pair_record(budget: &RateBudget) -> Option<String> {
    pair_record(&PAIR_LOGGED, budget)
}

fn pair_record(logged: &PairLogged, budget: &RateBudget) -> Option<String> {
    match budget.remaining {
        Some(left) => (!logged.arrived.swap(true, Relaxed)).then(|| {
            format!(
                "first budget pair seen, remaining {} in 15 minutes and {} today, limit {}",
                left.fifteen_minutes,
                left.daily,
                budget.limit.map_or_else(
                    || "not sent".to_string(),
                    |l| format!("{} and {}", l.fifteen_minutes, l.daily)
                ),
            )
        }),
        None => (!logged.absent.swap(true, Relaxed))
            .then(|| "first success without a budget pair".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::governor::NoopPolicy;
    use chrono::{DateTime, Utc};
    use httpmock::prelude::*;
    use serde_json::json;

    fn fast_transport(base: String, auth: AuthMethod<'_>) -> Transport {
        // A throwaway 1000 req/s governor keeps request-path tests fast and
        // isolated from the shared 8 req/s process governor.
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, auth, gov).unwrap()
    }

    #[test]
    fn a_request_to_a_public_host_is_refused_before_a_socket_opens() {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let t =
            Transport::with_governor("https://example.com", AuthMethod::ApiKey("k"), gov).unwrap();
        let res = crate::runtime::block_on(t.get_bytes("/x", &[], Lane::Interactive));
        match res {
            Err(NetError::Transport(m)) => assert!(m.contains("beyond loopback"), "{m}"),
            other => panic!("expected the loopback refusal, got {other:?}"),
        }
        for ok in ["http://127.0.0.1:9", "http://localhost:9", "http://[::1]:9"] {
            assert!(refuse_beyond_loopback(ok).is_ok(), "{ok}");
        }
    }

    #[test]
    fn a_transport_built_with_new_shares_the_process_governor() {
        // Port 9 is discard and nothing listens there; building sends nothing.
        let a = Transport::new("http://127.0.0.1:9", AuthMethod::ApiKey("secret")).unwrap();
        let b = Transport::new("http://127.0.0.1:9", AuthMethod::Bearer("tok")).unwrap();
        assert!(Arc::ptr_eq(a.governor(), &governor::GOVERNOR));
        assert!(Arc::ptr_eq(b.governor(), &governor::GOVERNOR));
        assert!(Arc::ptr_eq(a.governor(), b.governor()));
    }

    #[test]
    fn retries_429_then_gives_up_and_honours_retry_after() {
        let server = MockServer::start();
        // Retry-After: 0 keeps the test fast while still exercising the header path.
        let mock = server.mock(|when, then| {
            when.method(GET).path("/x");
            then.status(429).header("retry-after", "0");
        });
        let t = fast_transport(server.base_url(), AuthMethod::ApiKey("k"));
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/x", &[], Lane::Backfill));
        assert!(matches!(res, Err(NetError::RateLimited)));
        // 1 initial dispatch + MAX_RETRIES retries.
        assert_eq!(mock.calls(), (MAX_RETRIES + 1) as usize);
    }

    fn budgeted(base: String) -> (Transport, Arc<Governor>) {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            governor::Budget::new(0),
            None,
            || 0.0,
        ));
        let t = Transport::with_governor(base, AuthMethod::ApiKey("k"), gov.clone()).unwrap();
        (t, gov)
    }

    /// Expected behaviour: a refusal through the application with a long
    /// `Retry-After` is not retried inline. It sets the cooldown for the whole
    /// of it, the request reports a deferral rather than a failure, and the
    /// next backfill request sends nothing at all.
    #[test]
    fn a_long_retry_after_sets_the_cooldown_and_sends_nothing_more() {
        let server = MockServer::start();
        let quota = server.mock(|when, then| {
            when.method(GET).path("/quota");
            then.status(429)
                .header("retry-after", "600")
                .header("via", "1.1 Caddy")
                .body("{\"status\":429}");
        });
        let (t, gov) = budgeted(server.base_url());
        let before = chrono::Utc::now();

        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/quota", &[], Lane::Backfill));
        let Err(NetError::Deferred { until }) = res else {
            panic!("expected a deferral, got {res:?}");
        };
        assert!(until >= before + chrono::TimeDelta::seconds(600), "{until}");
        assert!(until <= chrono::Utc::now() + chrono::TimeDelta::seconds(600));
        assert_eq!(quota.calls(), 1, "a long Retry-After was retried inline");

        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/quota", &[], Lane::Backfill));
        assert!(matches!(res, Err(NetError::Deferred { until: u }) if u == until));
        let res = crate::runtime::block_on(t.post_json(
            "/quota",
            &json!({}),
            governor::Dispatch::new(Lane::Interactive, governor::Intent::Sync),
        ));
        assert!(matches!(res, Err(NetError::Deferred { .. })));
        assert_eq!(quota.calls(), 1, "a deferred request was sent");
        assert_eq!(
            gov.budget_snapshot(chrono::Utc::now())
                .unwrap()
                .cooldown_until,
            Some(until)
        );
    }

    fn budgeted_at(
        base: String,
        clock: fn() -> DateTime<Utc>,
        jitter: fn() -> f64,
    ) -> (Transport, Arc<Governor>) {
        let gov = Arc::new(
            Governor::new(1000, Box::new(NoopPolicy))
                .with_budget(governor::Budget::new(0), None, jitter)
                .with_clock(clock),
        );
        let t = Transport::with_governor(base, AuthMethod::ApiKey("k"), gov.clone()).unwrap();
        (t, gov)
    }

    fn utc(rfc3339: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(rfc3339)
            .unwrap()
            .with_timezone(&Utc)
    }

    /// Put the transport into a cooldown, move the clock past the
    /// `Retry-After` it carried with `after_the_ask`, then send a user request
    /// as its probe and have it refused with `probe_retry_after` as its
    /// `Retry-After`, or none. Returns the deferral the probe reports.
    fn refuse_the_probe(
        server: &MockServer,
        t: &Transport,
        probe_retry_after: Option<&str>,
        after_the_ask: impl Fn(),
    ) -> DateTime<Utc> {
        server.mock(|when, then| {
            when.method(GET).path("/quota");
            then.status(429)
                .header("retry-after", "60")
                .header("via", "1.1 Caddy");
        });
        let probe = server.mock(|when, then| {
            when.method(GET).path("/probe");
            match probe_retry_after {
                Some(secs) => {
                    then.status(429).header("retry-after", secs);
                }
                None => {
                    then.status(429);
                }
            }
        });
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/quota", &[], Lane::Backfill));
        assert!(matches!(res, Err(NetError::Deferred { .. })));

        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/probe", &[], Lane::Interactive));
        assert!(matches!(res, Err(NetError::Deferred { .. })), "{res:?}");
        assert_eq!(probe.calls(), 0, "a probe was sent inside the Retry-After");
        after_the_ask();

        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/probe", &[], Lane::Interactive));
        let Err(NetError::Deferred { until }) = res else {
            panic!("expected a deferral, got {res:?}");
        };
        assert_eq!(probe.calls(), 1, "the probe was retried inline");

        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/probe", &[], Lane::Interactive));
        assert!(matches!(res, Err(NetError::Deferred { .. })));
        assert_eq!(probe.calls(), 1, "a request inside the hold was sent");
        until
    }

    /// Expected behaviour: inside a cooldown a user request waits out the
    /// `Retry-After`, then goes as the one probe, is not retried inline when
    /// refused, and its refusal with no `Retry-After` holds every intent until
    /// the next midnight; a probe that answers ends the cooldown.
    #[test]
    fn a_probe_is_sent_once_and_its_headerless_refusal_holds_until_midnight() {
        static NOW: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
        fn clock() -> DateTime<Utc> {
            DateTime::from_timestamp(NOW.load(std::sync::atomic::Ordering::SeqCst), 0).unwrap()
        }
        let set = |at: &str| NOW.store(utc(at).timestamp(), std::sync::atomic::Ordering::SeqCst);
        set("2026-03-04T10:00:00Z");
        let server = MockServer::start();
        let (t, gov) = budgeted_at(server.base_url(), clock, || 1.0);
        let until = refuse_the_probe(&server, &t, None, || set("2026-03-04T10:01:00Z"));
        assert_eq!(until, utc("2026-03-05T00:00:00Z"));

        gov.note_success(&RateBudget::default(), gov.now());
        let ok = server.mock(|when, then| {
            when.method(GET).path("/ok");
            then.status(200).json_body(json!({}));
        });
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/ok", &[], Lane::Backfill));
        assert!(res.is_ok(), "{res:?}");
        assert_eq!(ok.calls(), 1);
    }

    /// Scenario: the probe after a cooldown is refused with a `Retry-After` of
    /// 480 seconds.
    /// Expected behaviour: that `Retry-After` sets the hold, which ends 480
    /// seconds after the probe, and the next request after it goes.
    #[test]
    fn a_probe_refused_with_its_own_retry_after_holds_for_that_long() {
        static NOW: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
        fn clock() -> DateTime<Utc> {
            DateTime::from_timestamp(NOW.load(std::sync::atomic::Ordering::SeqCst), 0).unwrap()
        }
        let set = |at: &str| NOW.store(utc(at).timestamp(), std::sync::atomic::Ordering::SeqCst);
        set("2026-03-04T10:00:00Z");
        let server = MockServer::start();
        let (t, _gov) = budgeted_at(server.base_url(), clock, || 0.0);
        let until = refuse_the_probe(&server, &t, Some("480"), || set("2026-03-04T10:01:00Z"));
        assert_eq!(until, utc("2026-03-04T10:09:00Z"));

        let ok = server.mock(|when, then| {
            when.method(GET).path("/ok");
            then.status(200).json_body(json!({}));
        });
        set("2026-03-04T10:08:59Z");
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/ok", &[], Lane::Backfill));
        assert!(matches!(res, Err(NetError::Deferred { .. })), "{res:?}");
        assert_eq!(ok.calls(), 0, "a request inside the hold was sent");

        set("2026-03-04T10:09:00Z");
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/ok", &[], Lane::Backfill));
        assert!(res.is_ok(), "{res:?}");
        assert_eq!(ok.calls(), 1);
    }

    /// Expected behaviour: the pair a success carries reaches the shared
    /// governor's snapshot, and a success without one leaves it unseen.
    #[test]
    fn the_pair_a_success_carries_reaches_the_snapshot() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/low");
            then.status(200)
                .header("x-ratelimit-limit", "2500,8000")
                .header("x-ratelimit-remaining", "300,100")
                .json_body(json!({}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/bare");
            then.status(200).json_body(json!({}));
        });
        let (bare, bare_gov) = budgeted(server.base_url());
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(bare.get_json("/bare", &[], Lane::Interactive));
        assert!(res.is_ok());
        let seen = bare_gov.budget_snapshot(chrono::Utc::now()).unwrap();
        assert_eq!(seen.pool, None);
        let (t, gov) = budgeted(server.base_url());
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/low", &[], Lane::Interactive));
        assert!(res.is_ok());
        let seen = gov.budget_snapshot(chrono::Utc::now()).unwrap();
        let pool = seen.pool.expect("the pair");
        assert_eq!(pool.remaining.daily, 100);
        assert_eq!(pool.limit.daily, 8_000);
        assert!(seen.pool_hold_until.is_some());
    }

    /// Expected behaviour: each outcome is logged once per process, the
    /// first time only.
    #[test]
    fn the_first_arrival_of_the_pair_and_of_its_absence_is_logged_once() {
        let with = RateBudget {
            remaining: Some(governor::RateWindows {
                fifteen_minutes: 300,
                daily: 100,
            }),
            ..RateBudget::default()
        };
        let logged = PairLogged {
            arrived: AtomicBool::new(false),
            absent: AtomicBool::new(false),
        };
        let first = pair_record(&logged, &with).expect("first pair is logged");
        assert!(first.contains("300") && first.contains("100"), "{first}");
        assert_eq!(pair_record(&logged, &with), None);
        assert!(pair_record(&logged, &RateBudget::default()).is_some());
        assert_eq!(pair_record(&logged, &RateBudget::default()), None);
    }

    /// Expected behaviour: a success whose budget pair is low holds the
    /// backfill on the governor the transport shares, and sends nothing for
    /// it, while a user request still goes.
    #[test]
    fn a_low_budget_figure_holds_the_backfill_and_not_the_user() {
        let server = MockServer::start();
        let low = server.mock(|when, then| {
            when.method(GET).path("/low");
            then.status(200)
                .header("x-ratelimit-limit", "2500,8000")
                .header("x-ratelimit-remaining", "300,6000")
                .json_body(json!({}));
        });
        let (t, _gov) = budgeted(server.base_url());
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/low", &[], Lane::Interactive));
        assert!(res.is_ok());
        let now = chrono::Utc::now();
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/low", &[], Lane::Backfill));
        let Err(NetError::Deferred { until }) = res else {
            panic!("expected a deferral, got {res:?}");
        };
        assert!(until > now && until <= chrono::Utc::now() + chrono::TimeDelta::minutes(15));
        assert_eq!(low.calls(), 1);
        let res: Result<serde_json::Value, _> =
            crate::runtime::block_on(t.get_json("/low", &[], Lane::Interactive));
        assert!(res.is_ok());
        assert_eq!(low.calls(), 2);
    }

    #[test]
    fn each_dispatch_passes_through_the_governor() {
        let _clock = crate::test_globals::real_clock();
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET).path("/p");
            then.status(200).json_body(json!({"ok": true}));
        });
        // A deliberately slow 4 req/s governor (250ms/slot): the second request
        // can only fire after waiting a slot, which proves the transport acquires
        // the shared governor before dispatch rather than sending immediately.
        let gov = Arc::new(Governor::new(4, Box::new(NoopPolicy)));
        let t = Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), gov).unwrap();
        let start = std::time::Instant::now();
        let _: serde_json::Value =
            crate::runtime::block_on(t.get_json("/p", &[], Lane::Interactive)).unwrap();
        let _: serde_json::Value =
            crate::runtime::block_on(t.get_json("/p", &[], Lane::Interactive)).unwrap();
        assert!(
            start.elapsed() >= Duration::from_millis(240),
            "second dispatch was not paced by the governor: {:?}",
            start.elapsed()
        );
        assert_eq!(mock.calls(), 2);
    }

    /// A FIT file on disk, plus the handle that keeps it alive for the test.
    fn staged_fit() -> (tempfile::NamedTempFile, String) {
        use std::io::Write;
        let mut f = tempfile::NamedTempFile::new().unwrap();
        f.write_all(&[0x0e, 0x20, 0x00, 0x00, 0x2e, 0x46, 0x49, 0x54])
            .unwrap();
        f.flush().unwrap();
        let path = f.path().to_string_lossy().into_owned();
        (f, path)
    }

    fn upload_parts() -> Vec<(&'static str, String)> {
        vec![
            ("name", "Bern loop".to_string()),
            ("paired_event_id", "4321".to_string()),
            ("device_name", "Veloq".to_string()),
        ]
    }

    #[test]
    fn multipart_streams_the_file_and_names_every_part() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(POST)
                .path("/athlete/i1/activities")
                .header(
                    "authorization",
                    governor::format_auth_header(AuthMethod::ApiKey("k")),
                )
                // The field names intervals.icu expects. A rename here silently
                // loses the activity, so each part is asserted by name.
                .body_includes("name=\"file\"")
                .body_includes("filename=\"Morning Ride.fit\"")
                .body_includes("name=\"name\"")
                .body_includes("Bern loop")
                .body_includes("name=\"paired_event_id\"")
                .body_includes("4321")
                .body_includes("name=\"device_name\"")
                .body_includes("Veloq")
                // The streamed bytes arrive intact.
                .body_includes(".FIT");
            then.status(200).json_body(json!({"id": "i999"}));
        });

        let (_file, path) = staged_fit();
        let t = fast_transport(server.base_url(), AuthMethod::ApiKey("k"));
        let part = FilePart {
            field: "file",
            path: &path,
            filename: "Morning Ride.fit",
        };
        let body = crate::runtime::block_on(t.post_multipart(
            "/athlete/i1/activities",
            &part,
            &upload_parts(),
            &[],
            Lane::Interactive,
            Duration::from_secs(60),
        ))
        .unwrap();
        mock.assert();
        assert!(String::from_utf8_lossy(&body).contains("i999"));
    }

    #[test]
    fn multipart_429_honours_retry_after_then_gives_up() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(POST).path("/athlete/i1/activities");
            then.status(429).header("retry-after", "0");
        });

        let (_file, path) = staged_fit();
        let t = fast_transport(server.base_url(), AuthMethod::ApiKey("k"));
        let part = FilePart {
            field: "file",
            path: &path,
            filename: "ride.fit",
        };
        let res = crate::runtime::block_on(t.post_multipart(
            "/athlete/i1/activities",
            &part,
            &upload_parts(),
            &[],
            Lane::Backfill,
            Duration::from_secs(60),
        ));
        assert!(matches!(res, Err(NetError::RateLimited)));
        // A 429 was refused outright, so re-sending cannot duplicate anything.
        assert_eq!(mock.calls(), (MAX_RETRIES + 1) as usize);
    }

    #[test]
    fn multipart_5xx_is_not_retried() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(POST).path("/athlete/i1/activities");
            then.status(503);
        });

        let (_file, path) = staged_fit();
        let t = fast_transport(server.base_url(), AuthMethod::ApiKey("k"));
        let part = FilePart {
            field: "file",
            path: &path,
            filename: "ride.fit",
        };
        let res = crate::runtime::block_on(t.post_multipart(
            "/athlete/i1/activities",
            &part,
            &[],
            &[],
            Lane::Interactive,
            Duration::from_secs(60),
        ));
        assert!(matches!(res, Err(NetError::Http { status: 503, .. })));
        // The server may have applied the write before failing, so a blind
        // resend could double-post. One dispatch, then surface.
        assert_eq!(mock.calls(), 1);
    }

    #[test]
    fn post_json_sends_the_body_and_returns_the_response() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(POST)
                .path("/athlete/i1/activities")
                .header("authorization", "Bearer tok")
                .json_body(json!({"name": "Yoga", "trainer": false}));
            then.status(200).json_body(json!({"id": "i77"}));
        });
        let t = fast_transport(server.base_url(), AuthMethod::Bearer("tok"));
        let body = crate::runtime::block_on(t.post_json(
            "/athlete/i1/activities",
            &json!({"name": "Yoga", "trainer": false}),
            Lane::Interactive,
        ))
        .unwrap();
        mock.assert();
        assert!(String::from_utf8_lossy(&body).contains("i77"));
    }

    /// Scenario: the server answers a create with 200 and a length it never
    /// delivers, the connection closing partway through the body.
    /// Expected behaviour: the write is reported landed with an empty answer,
    /// once, rather than as a transport failure the caller would send again.
    #[test]
    fn a_write_whose_answer_breaks_off_after_a_200_is_landed() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counter = hits.clone();
        crate::threads::spawn_named("veloq-test-fake", move || {
            for mut stream in listener.incoming().flatten() {
                counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request);
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\
                      Content-Length: 400\r\n\r\n{\"id\":\"i7",
                );
                let _ = stream.flush();
            }
        });
        let t = transport_to(addr, brisk_timeouts());

        let res = crate::runtime::block_on(t.post_json(
            "/athlete/i1/activities/manual",
            &json!({}),
            Lane::Interactive,
        ));

        assert!(matches!(&res, Ok(body) if body.is_empty()), "{res:?}");
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    /// One byte past the response cap, which no honest answer reaches.
    const OVER_THE_CAP: usize = 64 * 1024 * 1024 + 1;

    /// A fake server that answers its first request with `status` and a body
    /// of `len` bytes, sent until the client stops reading.
    fn fake_answer(status: &'static str, len: usize) -> std::net::SocketAddr {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        crate::threads::spawn_named("veloq-test-fake", move || {
            if let Some(mut stream) = listener.incoming().flatten().next() {
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request);
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n"
                );
                let chunk = vec![b'a'; 64 * 1024];
                let mut sent = 0;
                while sent < len {
                    let n = chunk.len().min(len - sent);
                    if stream.write_all(&chunk[..n]).is_err() {
                        break;
                    }
                    sent += n;
                }
            }
        });
        addr
    }

    /// Scenario: a read is answered with a body one byte past the response cap.
    /// Expected behaviour: the read fails and holds no more than the cap.
    #[test]
    fn a_read_answer_past_the_cap_is_refused() {
        let addr = fake_answer("200 OK", OVER_THE_CAP);
        let t = fast_transport(format!("http://{addr}"), AuthMethod::ApiKey("k"));

        let res =
            crate::runtime::block_on(t.get_bytes("/athlete/i1/streams", &[], Lane::Interactive))
                .map(|b| b.len());

        assert!(matches!(res, Err(NetError::Decode(_))), "{res:?}");
    }

    /// Scenario: a create is answered with 200 and a body one byte past the
    /// response cap.
    /// Expected behaviour: the write is reported landed with an empty answer,
    /// once, so the caller does not send it again.
    #[test]
    fn a_write_whose_answer_passes_the_cap_is_landed() {
        let addr = fake_answer("200 OK", OVER_THE_CAP);
        let t = fast_transport(format!("http://{addr}"), AuthMethod::ApiKey("k"));

        let res = crate::runtime::block_on(t.post_json(
            "/athlete/i1/activities/manual",
            &json!({}),
            Lane::Interactive,
        ))
        .map(|b| b.len());

        assert!(matches!(res, Ok(0)), "{res:?}");
    }

    /// Scenario: a refusal is answered with a body one byte past the response
    /// cap.
    /// Expected behaviour: the refusal is reported with its body cut short at
    /// the cap, not replaced by a new error.
    #[test]
    fn an_error_answer_past_the_cap_is_cut_short() {
        let addr = fake_answer("400 Bad Request", OVER_THE_CAP);
        let t = fast_transport(format!("http://{addr}"), AuthMethod::ApiKey("k"));

        let res =
            crate::runtime::block_on(t.get_bytes("/athlete/i1/streams", &[], Lane::Interactive))
                .map(|b| b.len());

        assert!(
            matches!(&res, Err(NetError::Http { status: 400, body }) if body.len() == OVER_THE_CAP - 1),
            "{res:?}"
        );
    }

    fn brisk_timeouts() -> LaneTimeouts {
        LaneTimeouts {
            connect: Duration::from_millis(200),
            interactive: Duration::from_millis(300),
            backfill: Duration::from_millis(300),
            interactive_budget: Duration::from_millis(400),
        }
    }

    fn transport_to(addr: std::net::SocketAddr, timeouts: LaneTimeouts) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_timeouts(
            format!("http://{}", addr),
            AuthMethod::ApiKey("k"),
            gov,
            timeouts,
        )
        .unwrap()
    }
}
