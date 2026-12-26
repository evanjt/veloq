//! Garmin's Personal API: a key the athlete pastes is exchanged for a token
//! that lives a day, the token lists activities by date and downloads the
//! original FIT of one.
//!
//! The client draws on the process governor, in its own [`Lane`], so Garmin
//! traffic is paced with the intervals.icu traffic and never beside it. The
//! key and the token are never logged or printed.

pub mod account;

pub mod checks;

pub mod endpoints;

pub mod ingest;

pub mod presence;

pub mod pull;

pub mod redownload;

pub mod wellness;

pub mod wire;

use crate::net::governor::{self, AuthMethod, Dispatch, Governor, Lane};
use crate::net::transport::{NetError, Transport};
use crate::poison::Recover;
use base64::Engine;
use chrono::{DateTime, Duration, TimeZone, Utc};
use std::sync::{Arc, Mutex};
use wire::ListedActivity;

/// How long before its expiry a token is renewed, so one never expires on the
/// way to a request.
const RENEW_BEFORE_EXPIRY: Duration = Duration::minutes(5);

/// What Garmin said about one activity it was asked for by id.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Presence {
    Present,
    Gone,
}

/// Why a Garmin call did not answer.
#[derive(Debug)]
pub enum GarminError {
    /// Garmin answered the key with a 400: it is not a key.
    KeyMalformed,
    /// Garmin rejected the key, or rejected a token it had just issued. The
    /// connector is parked until the athlete pastes a new key; retrying
    /// changes nothing.
    KeyRejected,
    Net(NetError),
}

impl std::fmt::Display for GarminError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            GarminError::KeyMalformed => write!(f, "the Garmin key is malformed (400)"),
            GarminError::KeyRejected => write!(f, "the Garmin key was rejected"),
            GarminError::Net(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for GarminError {}

impl From<NetError> for GarminError {
    fn from(e: NetError) -> Self {
        GarminError::Net(e)
    }
}

struct CachedToken {
    token: String,
    expires_at: DateTime<Utc>,
}

/// One athlete's Garmin Personal key and the token it was last exchanged for.
pub struct GarminClient {
    base_url: String,
    /// False only for a test client against a local mock.
    https_only: bool,
    key: String,
    governor: Arc<Governor>,
    cached: Mutex<Option<CachedToken>>,
    /// Token exchanges attempted since the client was built.
    exchanges: std::sync::atomic::AtomicU32,
    /// The request being made, for a refusal to name.
    request: Mutex<checks::RequestKind>,
}

impl std::fmt::Debug for GarminClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GarminClient")
            .field("base_url", &self.base_url)
            .finish_non_exhaustive()
    }
}

impl GarminClient {
    /// A client on the process governor.
    pub fn new(key: impl Into<String>) -> Self {
        Self::build(
            endpoints::BASE_URL.into(),
            true,
            key.into(),
            governor::GOVERNOR.clone(),
        )
    }

    /// A client on a specific governor and root, for tests against a local
    /// mock. Production builds only [`GarminClient::new`], so a release build
    /// cannot point the key at another host.
    #[cfg(test)]
    pub(crate) fn with_governor(
        base_url: impl Into<String>,
        key: impl Into<String>,
        governor: Arc<Governor>,
    ) -> Self {
        Self::build(base_url.into(), false, key.into(), governor)
    }

    fn build(base_url: String, https_only: bool, key: String, governor: Arc<Governor>) -> Self {
        Self {
            base_url,
            https_only,
            key,
            governor,
            cached: Mutex::new(None),
            exchanges: std::sync::atomic::AtomicU32::new(0),
            request: Mutex::new(checks::RequestKind::List),
        }
    }

    /// What the client has sent and been refused, and how many tokens it has
    /// exchanged, for a run to read before and after.
    pub(crate) fn tally(&self) -> checks::Tally {
        let lane = self.governor.garmin_tally();
        checks::Tally {
            sent: lane.sent,
            refused: lane.refused,
            last_refusal: lane.last_refusal,
            exchanges: self.exchanges.load(std::sync::atomic::Ordering::SeqCst),
            request: *self.request.lock_recover(),
        }
    }

    fn making(&self, kind: checks::RequestKind) {
        *self.request.lock_recover() = kind;
    }

    #[cfg(test)]
    pub(crate) fn governor(&self) -> &Arc<Governor> {
        &self.governor
    }

    fn transport(&self, auth: AuthMethod<'_>) -> Result<Transport, NetError> {
        Transport::credentialed(
            self.base_url.clone(),
            auth,
            self.governor.clone(),
            self.https_only,
        )
        .map_err(NetError::Transport)
    }

    fn cached_token(&self) -> Option<String> {
        let now = self.governor.now();
        let cached = self.cached.lock_recover();
        cached
            .as_ref()
            .filter(|c| c.expires_at - RENEW_BEFORE_EXPIRY > now)
            .map(|c| c.token.clone())
    }

    /// Take a token an earlier process exchanged and the keychain kept, so a
    /// background check pays no exchange. Refused when it carries no expiry
    /// or expires inside the renewal margin; a token the client already holds
    /// is replaced only by one that lives longer. Says whether it was taken.
    pub fn adopt_token(&self, token: &str) -> bool {
        let Some(expires_at) = token_expiry(token) else {
            return false;
        };
        if expires_at - RENEW_BEFORE_EXPIRY <= self.governor.now() {
            return false;
        }
        let mut cached = self.cached.lock_recover();
        if cached.as_ref().is_some_and(|c| c.expires_at >= expires_at) {
            return false;
        }
        *cached = Some(CachedToken {
            token: token.to_string(),
            expires_at,
        });
        true
    }

    /// The token the client holds and will use, for the caller to keep in the
    /// keychain. `None` when it holds none or the one it holds is due renewal.
    pub fn held_token(&self) -> Option<String> {
        self.cached_token()
    }

    /// A digest of the key, so a caller can tell keys apart without holding one.
    pub fn key_fingerprint(&self) -> String {
        veloq_link::digest::sha256(&[self.key.as_bytes()])
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }

    fn forget_token(&self) {
        *self.cached.lock_recover() = None;
    }

    /// Exchange the key for a token and keep it.
    async fn exchange(&self, dispatch: Dispatch) -> Result<String, GarminError> {
        self.exchanges
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let before = std::mem::replace(
            &mut *self.request.lock_recover(),
            checks::RequestKind::TokenExchange,
        );
        let exchanged = self.exchange_token(dispatch).await;
        self.making(before);
        exchanged
    }

    async fn exchange_token(&self, dispatch: Dispatch) -> Result<String, GarminError> {
        let t = self.transport(AuthMethod::GarminKey(&self.key))?;
        let token = match endpoints::fetch_token(&t, dispatch).await {
            Ok(token) => token,
            Err(NetError::Unauthorized) => return Err(GarminError::KeyRejected),
            Err(NetError::Http { status: 400, .. }) => return Err(GarminError::KeyMalformed),
            Err(e) => return Err(e.into()),
        };
        let expires_at = token_expiry(&token).ok_or_else(|| {
            GarminError::Net(NetError::Decode("the token carries no expiry".into()))
        })?;
        *self.cached.lock_recover() = Some(CachedToken {
            token: token.clone(),
            expires_at,
        });
        Ok(token)
    }

    /// Run `request` with a valid token. A 401 on a cached token renews it and
    /// asks once more; a 401 on a token just issued means the key is rejected.
    async fn with_token<T, F, Fut>(&self, dispatch: Dispatch, request: F) -> Result<T, GarminError>
    where
        F: Fn(Transport) -> Fut,
        Fut: std::future::Future<Output = Result<T, NetError>>,
    {
        let (token, fresh) = match self.cached_token() {
            Some(token) => (token, false),
            None => (self.exchange(dispatch).await?, true),
        };
        let t = self.transport(AuthMethod::Bearer(&token))?;
        match request(t).await {
            Err(NetError::Unauthorized) if fresh => Err(GarminError::KeyRejected),
            Err(NetError::Unauthorized) => {
                self.forget_token();
                let token = self.exchange(dispatch).await?;
                let t = self.transport(AuthMethod::Bearer(&token))?;
                match request(t).await {
                    Err(NetError::Unauthorized) => Err(GarminError::KeyRejected),
                    other => other.map_err(Into::into),
                }
            }
            other => other.map_err(Into::into),
        }
    }

    /// Whether Garmin accepts the key: exchanges it, whatever the cache holds.
    pub async fn check_key(&self, dispatch: impl Into<Dispatch>) -> Result<(), GarminError> {
        self.exchange(dispatch.into()).await.map(|_| ())
    }

    /// Whether the key can read the account's activities: asks for one page of
    /// at most one activity in the last day, and ignores what it holds.
    pub async fn check_activity_access(
        &self,
        dispatch: impl Into<Dispatch>,
    ) -> Result<(), GarminError> {
        let dispatch = dispatch.into();
        let today = chrono::Local::now()
            .date_naive()
            .format("%Y-%m-%d")
            .to_string();
        let day = today.as_str();
        self.with_token(dispatch, |t| async move {
            endpoints::fetch_activity_page(&t, 0, 1, day, day, dispatch).await
        })
        .await
        .map(|_| ())
    }

    /// The name Garmin gives the account the key belongs to, `None` when its
    /// settings name none.
    pub async fn display_name(
        &self,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Option<String>, GarminError> {
        let dispatch = dispatch.into();
        let settings = self
            .with_token(dispatch, |t| async move {
                endpoints::fetch_user_settings(&t, dispatch).await
            })
            .await?;
        Ok(account::display_name_in(&settings))
    }

    /// The id Garmin keeps for the account the key belongs to, `None` when
    /// neither the token nor the account settings carry one. It is read from
    /// the token's claims when they name the account, and only otherwise from
    /// the settings, which costs a request.
    pub async fn account_id(
        &self,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Option<String>, GarminError> {
        let dispatch = dispatch.into();
        let token = match self.cached_token() {
            Some(token) => token,
            None => self.exchange(dispatch).await?,
        };
        if let Some(id) = token_claims(&token)
            .as_ref()
            .and_then(account::account_id_in)
        {
            return Ok(Some(id));
        }
        let settings = self
            .with_token(dispatch, |t| async move {
                endpoints::fetch_user_settings(&t, dispatch).await
            })
            .await?;
        Ok(account::account_id_in(&settings))
    }

    /// Every activity from `start_date` to `end_date` (local days, inclusive),
    /// paged until a page comes back short.
    pub async fn list_activities(
        &self,
        start_date: &str,
        end_date: &str,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Vec<ListedActivity>, GarminError> {
        let dispatch = dispatch.into();
        let mut all = Vec::new();
        // Entries the pages held, which index the next page. An entry that did
        // not read is counted here and is not in `all`.
        let mut listed_so_far = 0;
        loop {
            self.making(checks::RequestKind::List);
            let start = listed_so_far;
            let page = self
                .with_token(dispatch, |t| async move {
                    endpoints::fetch_activity_page(
                        &t,
                        start,
                        endpoints::PAGE_SIZE,
                        start_date,
                        end_date,
                        dispatch,
                    )
                    .await
                })
                .await?;
            let full = page.held >= endpoints::PAGE_SIZE;
            listed_so_far += page.held;
            all.extend(page.listed);
            if !full {
                return Ok(all);
            }
        }
    }

    /// Every wellness day from `start` to `end` (inclusive `YYYY-MM-DD`), the
    /// five answers folded into one record a day. The five fetches run one after
    /// another; pacing belongs to the caller.
    ///
    /// An answer that fails lastingly (a 403 or a 5xx, say) does not discard the
    /// others: the days the rest gave are kept and the answer names the kinds
    /// that failed, which the caller still owes. A pause, a rejected key or a
    /// lost connection ends the step with the error, as nothing more can be
    /// asked.
    pub async fn wellness_days(
        &self,
        start: &str,
        end: &str,
        dispatch: impl Into<Dispatch>,
    ) -> Result<wellness::WellnessAnswer, GarminError> {
        let dispatch = dispatch.into();
        let (start, end) = (start.to_string(), end.to_string());
        let (s, e) = (start.as_str(), end.as_str());
        let mut failed: Vec<&'static str> = Vec::new();
        let summaries = kept_or_owed(
            "summaries",
            self.with_token(dispatch, |t| async move {
                endpoints::fetch_daily_summaries(&t, s, e, dispatch).await
            })
            .await,
            &mut failed,
        )?;
        let hrv = kept_or_owed(
            "hrv",
            self.with_token(dispatch, |t| async move {
                endpoints::fetch_hrv(&t, s, e, dispatch).await
            })
            .await,
            &mut failed,
        )?;
        let sleep = kept_or_owed(
            "sleep",
            self.with_token(dispatch, |t| async move {
                endpoints::fetch_sleep(&t, s, e, dispatch).await
            })
            .await,
            &mut failed,
        )?;
        let weight = kept_or_owed(
            "weight",
            self.with_token(dispatch, |t| async move {
                endpoints::fetch_weight(&t, s, e, dispatch).await
            })
            .await,
            &mut failed,
        )?;
        let maxmet = kept_or_owed(
            "maxmet",
            self.with_token(dispatch, |t| async move {
                endpoints::fetch_maxmet(&t, s, e, dispatch).await
            })
            .await,
            &mut failed,
        )?;
        Ok(wellness::WellnessAnswer {
            days: wellness::fold_days(&summaries, &hrv, &sleep, &weight, &maxmet),
            failed,
        })
    }

    /// Whether Garmin still serves one activity: a 404 is `Gone`, a fact about
    /// the activity. Any other failure is an error and says nothing about it.
    pub async fn check_activity(
        &self,
        activity_id: i64,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Presence, GarminError> {
        let dispatch = dispatch.into();
        self.making(checks::RequestKind::Activity);
        let answer = self
            .with_token(dispatch, |t| async move {
                endpoints::fetch_activity_exists(&t, activity_id, dispatch).await
            })
            .await;
        match answer {
            Ok(()) => Ok(Presence::Present),
            Err(GarminError::Net(NetError::Http { status: 404, .. })) => Ok(Presence::Gone),
            Err(e) => Err(e),
        }
    }

    /// The original FIT of one activity, or `None` when Garmin holds none in
    /// that form: the answer is a fact about the ride, not a failed download.
    pub async fn download_original(
        &self,
        activity_id: i64,
        dispatch: impl Into<Dispatch>,
    ) -> Result<Option<Vec<u8>>, GarminError> {
        let dispatch = dispatch.into();
        self.making(checks::RequestKind::Download);
        self.with_token(dispatch, |t| async move {
            endpoints::fetch_original_fit(&t, activity_id, dispatch).await
        })
        .await
    }
}

/// One wellness answer: what it gave, or nothing with `kind` added to `failed`
/// when it failed in a way that leaves the other answers worth asking. An
/// error that ends the pass ([`pull::ends_pass`]) is returned.
fn kept_or_owed<T>(
    kind: &'static str,
    answer: Result<Vec<T>, GarminError>,
    failed: &mut Vec<&'static str>,
) -> Result<Vec<T>, GarminError> {
    match answer {
        Ok(days) => Ok(days),
        Err(e) if pull::ends_pass(&e) => Err(e),
        Err(e) => {
            log::warn!("veloqrs: [garmin] the {kind} wellness answer failed: {e}");
            failed.push(kind);
            Ok(Vec::new())
        }
    }
}

/// The dispatch a Garmin pass draws with: the Garmin lane, and the intent the
/// lane alone states.
pub fn dispatch() -> Dispatch {
    Lane::Garmin.into()
}

/// The claims of a JWT, unverified: the token came from Garmin's own endpoint
/// over TLS, and nothing here trusts it for more than reading its fields.
fn token_claims(token: &str) -> Option<serde_json::Value> {
    let payload = token.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload.trim_end_matches('='))
        .ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// The `exp` claim of a JWT, as a time.
fn token_expiry(token: &str) -> Option<DateTime<Utc>> {
    let claims = token_claims(token)?;
    Utc.timestamp_opt(claims.get("exp")?.as_i64()?, 0).single()
}

#[cfg(test)]
mod tests;
