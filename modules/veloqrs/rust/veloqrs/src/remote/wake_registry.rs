//! The phone's registrations with the link relay, one per live link's wake.
//!
//! The relay can push a wake to this phone only for a link it holds a record
//! of: the wake id, the wake key a proof is checked under, the push token and
//! when the record lapses. This module keeps those records in step with the
//! live links and the token the app last handed over. It is the one place the
//! phone talks to the relay's wake routes.
//!
//! [`kick`] asks for a reconcile on the registry's own thread and returns at
//! once, so pairing, unlinking and a connection never wait on the network. A
//! reconcile registers every live link whose record differs from what was last
//! sent and removes every record no live link derives any more. What was sent
//! is kept in `link_wakes`, so a removal owed while offline is sent at the next
//! reconcile and a restart sends nothing unchanged. A refused or unreachable
//! relay leaves every link working as before.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex};

use super::service::{Wake, now};
use crate::persistence::{link_wakes, linked_devices, settings_conn};
use crate::poison::Recover;

/// The relay's wake routes, one record under each wake id.
const RELAY_WAKE_URL: &str = "https://auth.veloq.fit/link/wake/";

/// How long one request to the relay may take.
const RELAY_TIMEOUT_SECS: u64 = 20;

/// The platform a push token belongs to, which decides the push the relay sends.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum LinkWakePlatform {
    Ios,
    Android,
}

impl LinkWakePlatform {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Ios => "ios",
            Self::Android => "android",
        }
    }
}

/// The push token as the app last handed it over in this process.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Token {
    /// Not handed over yet. Nothing is registered and no live link's record
    /// is removed, so a restart does not clear what the relay holds before
    /// the app has said anything.
    Unknown,
    /// The link's switch is off or no token can be had: every record goes.
    Cleared,
    Set {
        token: String,
        platform: LinkWakePlatform,
    },
}

static TOKEN: Mutex<Token> = Mutex::new(Token::Unknown);

/// Held for the whole of a reconcile, so two never interleave their writes.
static RECONCILING: Mutex<()> = Mutex::new(());

/// Whether a reconcile is owed, and the signal that wakes the registry's thread.
static OWED: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

/// How many reconciles have been asked for, so a test can see that an action
/// asked for one without a thread reaching the network.
static KICKS: AtomicUsize = AtomicUsize::new(0);

/// One registration as the relay receives it: the key, the token, its
/// platform and when the record lapses. Nothing else about the link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Registration<'a> {
    pub key: &'a [u8; 32],
    pub token: &'a str,
    pub platform: LinkWakePlatform,
    pub expires: i64,
}

/// How the relay answered one request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Answer {
    /// Accepted.
    Done,
    /// The relay holds no such record, or does not serve the route at all.
    Absent,
    /// Refused, or not answered.
    Failed,
}

/// The relay's wake routes, behind a trait so a test answers for it.
pub(crate) trait WakeRelay {
    fn register(&self, id: &str, registration: &Registration<'_>) -> Answer;
    fn remove(&self, id: &str, key: &[u8; 32]) -> Answer;
}

/// Hand over the push token a wake is sent to, or none when the link's switch
/// is off or no token can be had, and reconcile. Returns at once.
pub fn set_token(token: Option<&str>, platform: LinkWakePlatform) {
    let next = match token.map(str::trim) {
        Some(token) if !token.is_empty() => Token::Set {
            token: token.to_owned(),
            platform,
        },
        _ => Token::Cleared,
    };
    *TOKEN.lock_recover() = next;
    kick();
}

/// Ask for a reconcile on the registry's thread. Never blocks on the network.
pub fn kick() {
    KICKS.fetch_add(1, Ordering::AcqRel);
    if cfg!(test) {
        // A unit test drives `reconcile_with` itself and never reaches the relay.
        return;
    }
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        crate::threads::spawn_named("veloq-wakes", || {
            let relay = HttpRelay::new();
            loop {
                {
                    let (owed, signal) = &OWED;
                    let mut owed = owed.lock_recover();
                    while !*owed {
                        owed = signal.wait(owed).unwrap_or_else(|e| e.into_inner());
                    }
                    *owed = false;
                }
                // A background reconcile that panics is retried on the next kick
                // and never takes the process down.
                match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    reconcile_with(&relay, now())
                })) {
                    Ok(Ok(())) => {}
                    Ok(Err(error)) => {
                        log::warn!("veloqrs: [link wakes] reconcile failed: {error}");
                    }
                    Err(_) => log::warn!("veloqrs: [link wakes] reconcile panicked"),
                }
            }
        });
    });
    let (owed, signal) = &OWED;
    *owed.lock_recover() = true;
    signal.notify_one();
}

/// How many reconciles have been asked for in this process.
#[cfg(test)]
pub(crate) fn kicks() -> usize {
    KICKS.load(Ordering::Acquire)
}

/// What a token is remembered by: a digest of the token and its platform.
fn token_digest(token: &str, platform: LinkWakePlatform) -> [u8; 32] {
    super::digest::sha256(&[
        b"veloq link wake token",
        &(token.len() as u32).to_be_bytes(),
        token.as_bytes(),
        platform.as_str().as_bytes(),
    ])
}

/// The wake of every live link in `browsers`. A browser with no secret has none.
fn wakes_of(browsers: &[linked_devices::LiveBrowser]) -> Result<Vec<Wake>, String> {
    if browsers.iter().all(|browser| browser.secret.is_none()) {
        return Ok(Vec::new());
    }
    let certificate = super::service::certificate()?;
    Ok(
        super::service::derive_links(browsers, &certificate.certificate)
            .into_iter()
            .map(|(_, wake, _)| wake)
            .collect(),
    )
}

fn write(f: impl FnOnce(&rusqlite::Connection) -> rusqlite::Result<()>) -> Result<(), String> {
    settings_conn::with_settings_conn(f)
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())
}

/// Bring the relay's records in step with the live links at `now` and the
/// token in force, through `relay`. Every record no live link derives is
/// removed, and with a token every live link whose record differs from what
/// was last sent is registered. A request that fails is left owed for the
/// next reconcile.
pub(crate) fn reconcile_with(relay: &dyn WakeRelay, now: i64) -> Result<(), String> {
    let _one = RECONCILING.lock_recover();
    let token = TOKEN.lock_recover().clone();
    // Read on the connection that writes the registrations. No lapse sweep
    // runs here: a lapsed link is simply not live, so its record is removed.
    let (held, browsers) = settings_conn::with_settings_conn(|conn| {
        let held = link_wakes::held(conn)?;
        if held.is_empty() && !matches!(token, Token::Set { .. }) {
            return Ok((held, Vec::new()));
        }
        Ok::<_, rusqlite::Error>((held, linked_devices::live_secrets(conn, now)?))
    })
    .ok_or("engine not initialised")?
    .map_err(|error| error.to_string())?;
    let wakes = wakes_of(&browsers)?;

    for record in &held {
        let derived = wakes.iter().any(|wake| wake.id == record.id);
        if derived && token != Token::Cleared {
            continue;
        }
        match relay.remove(&record.id, &record.key) {
            Answer::Done | Answer::Absent => write(|conn| link_wakes::removed(conn, &record.id))?,
            Answer::Failed => {}
        }
    }

    let Token::Set { token, platform } = token else {
        return Ok(());
    };
    let digest = token_digest(&token, platform);
    for wake in &wakes {
        let unchanged = held.iter().any(|record| {
            record.id == wake.id
                && record.key == wake.key
                && record.expires_at == wake.expires_at
                && record.token_digest == Some(digest)
        });
        if unchanged {
            continue;
        }
        write(|conn| link_wakes::sending(conn, &wake.id, &wake.key, wake.expires_at))?;
        let registration = Registration {
            key: &wake.key,
            token: &token,
            platform,
            expires: wake.expires_at,
        };
        if relay.register(&wake.id, &registration) == Answer::Done {
            write(|conn| link_wakes::sent(conn, &wake.id, &digest))?;
        }
    }
    Ok(())
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

/// The relay over HTTPS.
struct HttpRelay {
    client: Option<reqwest::Client>,
    base: String,
}

impl HttpRelay {
    fn new() -> Self {
        let client = crate::runtime::in_context(|| {
            reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(RELAY_TIMEOUT_SECS))
                .https_only(true)
                .redirect(crate::net::client::no_redirect())
                .build()
                .ok()
        });
        Self {
            client,
            base: RELAY_WAKE_URL.to_owned(),
        }
    }

    fn send(&self, method: reqwest::Method, id: &str, body: serde_json::Value) -> Answer {
        let Some(client) = &self.client else {
            return Answer::Failed;
        };
        // The request arms its timeout when it is created, so it is created
        // inside the runtime's own block and never on this plain thread.
        let request = async {
            client
                .request(method, format!("{}{id}", self.base))
                .json(&body)
                .send()
                .await
        };
        match crate::runtime::block_on(request) {
            Ok(response) if response.status().is_success() => Answer::Done,
            Ok(response) if response.status() == reqwest::StatusCode::NOT_FOUND => Answer::Absent,
            _ => Answer::Failed,
        }
    }
}

/// What a registration sends: the wake key, the push token, its platform and
/// when the record lapses, and nothing about the link or the athlete.
pub(crate) fn register_body(registration: &Registration<'_>) -> serde_json::Value {
    serde_json::json!({
        "key": hex(registration.key),
        "token": registration.token,
        "platform": registration.platform.as_str(),
        "expires": registration.expires,
    })
}

/// What a removal sends: the wake key, which the relay checks before it removes.
pub(crate) fn remove_body(key: &[u8; 32]) -> serde_json::Value {
    serde_json::json!({ "key": hex(key) })
}

impl WakeRelay for HttpRelay {
    fn register(&self, id: &str, registration: &Registration<'_>) -> Answer {
        self.send(reqwest::Method::PUT, id, register_body(registration))
    }

    fn remove(&self, id: &str, key: &[u8; 32]) -> Answer {
        self.send(reqwest::Method::DELETE, id, remove_body(key))
    }
}

#[cfg(test)]
pub(crate) fn reset_token() {
    *TOKEN.lock_recover() = Token::Unknown;
}

#[cfg(test)]
#[path = "tests/wake_registry.rs"]
mod tests;
