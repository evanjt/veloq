//! The engine's side of the remote link: its certificate, which peers it
//! admits, and the connections it is serving.

use crate::poison::Recover;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use str0m::config::DtlsCert;

use super::DisconnectReason;
use super::direct::{DirectLink, DirectLinks, Listener};
use super::local_name::{LocalNames, Responder};
use super::pairing::{self, Invitation, Pairing, PairingRefusal, SpentSecrets};
use super::peer::{self, Gate, Peer, Refusal};
use super::scope::Scopes;
use crate::observer::{Announcement, notify};
use crate::persistence::linked_devices::LiveConnection;
use crate::persistence::seal::{OsRandom, PlatformKey, device_secret};
use crate::persistence::{link_endpoints, linked_devices, read_pool, settings_conn};
use veloq_link::endpoints::Endpoints;
use veloq_link::setup;

/// The connections being served, each under the fingerprint it presented.
static PEERS: Mutex<Vec<(Option<String>, Peer)>> = Mutex::new(Vec::new());

/// The fingerprints an answer is being built for, from before its disk and
/// network work until the answer is kept. A second offer under one of them is
/// refused before that work starts.
static SETTING_UP: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Holds one fingerprint in [`SETTING_UP`] until it is dropped.
struct SetupGuard(String);

impl SetupGuard {
    fn begin(fingerprint: &str) -> Result<Self, Refusal> {
        let mut setting = SETTING_UP.lock_recover();
        if setting.iter().any(|held| held == fingerprint) {
            return Err(Refusal::Busy);
        }
        setting.push(fingerprint.to_owned());
        Ok(Self(fingerprint.to_owned()))
    }
}

impl Drop for SetupGuard {
    fn drop(&mut self) {
        SETTING_UP.lock_recover().retain(|held| held != &self.0);
    }
}

/// One connection that is up.
struct Up {
    live: LiveConnection,
    /// The fingerprint it presented.
    fingerprint: String,
    /// Its history row, when one was opened.
    row: Option<i64>,
    /// The address the connection came from and the phone's end of it, kept so a link stored
    /// while the connection is already up can still open its history.
    from: Option<SocketAddr>,
    local: SocketAddr,
    route: super::Route,
}

/// The connections that are up, in the order they came up.
static CONNECTED: Mutex<Vec<Up>> = Mutex::new(Vec::new());

/// Set once this process has ended the rows a past process left open.
static STALE_CLOSED: AtomicBool = AtomicBool::new(false);

/// Whether the app is in front. A linked browser's write is answered only
/// while it is; reads are answered either way. False until the app says
/// otherwise: a process started by a quiet wake never comes to the front, so
/// its writes stay refused.
static IN_FRONT: AtomicBool = AtomicBool::new(false);

/// The direct listeners while they are open, one on each of the phone's usable
/// addresses, the one that routes to the internet first.
static DIRECT: Mutex<Vec<Listener>> = Mutex::new(Vec::new());

/// The salt the direct listeners announce, drawn when they open from nothing
/// and kept until they close, so each opening announces a tag no earlier one
/// shares.
static ANNOUNCE_SALT: Mutex<Option<[u8; veloq_link::discovery::SALT_BYTES]>> = Mutex::new(None);

/// Held for the whole of a [`direct_listen`] call, so two calls do not open
/// two sets of listeners. [`disconnect`] and [`set_in_front`] never take it.
static DIRECT_CALLS: Mutex<()> = Mutex::new(());

/// The one pairing in progress, from a scan until the next scan or a cancel.
static PAIRING: Mutex<Option<Pairing>> = Mutex::new(None);

/// The responder answering the phone's private network names, while the
/// direct listener is open and one could be bound.
static NAMES: Mutex<Option<Responder>> = Mutex::new(None);

/// Set by a scan until the responder has announced the pairing's name, so it
/// is announced once, when the scan opens it or the next time the responder
/// opens.
static ANNOUNCE_PAIRING: AtomicBool = AtomicBool::new(false);

pub(crate) fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() as i64)
}

/// What the athlete is told when the phone's identity cannot be opened and the
/// links made under it are gone.
pub const NEEDS_RELINK: &str = "this phone needs to be linked again";

/// Why no identity can be read or made yet: the platform has not handed over
/// the device secret in this process. Nothing is changed.
pub const NO_DEVICE_SECRET: &str = "the device secret is not available yet";

/// The stored form begins with this tag, then the certificate's length, the
/// certificate, and the private key sealed under the device secret. A stored
/// value without the tag is the older plain form: the certificate's length, the
/// certificate, then the private key as it was.
const IDENTITY_TAG: &[u8; 4] = b"VQI1";

/// The device secret the platform keeps, handed over at each native open.
static DEVICE_SECRET: Mutex<Option<PlatformKey>> = Mutex::new(None);

/// Hand the engine the 32-byte secret the platform keeps for this device.
///
/// # Errors
///
/// Fails unless `bytes` is 32 bytes long.
pub fn set_device_secret(bytes: &[u8]) -> Result<(), String> {
    let key = PlatformKey::from_slice(bytes).map_err(|error| error.to_string())?;
    *DEVICE_SECRET.lock_recover() = Some(key);
    Ok(())
}

/// The platform answered that it holds no secret for this device and made a
/// new one, `bytes`. The identity sealed under the old secret cannot be opened,
/// so it goes, and every link made under it with it: each computer is linked
/// again. Only a definite answer of no such key calls this; a timeout or a
/// locked store changes nothing.
///
/// # Errors
///
/// Fails unless `bytes` is 32 bytes long, or when the engine is not open.
pub fn replace_device_secret(bytes: &[u8]) -> Result<(), String> {
    let key = PlatformKey::from_slice(bytes).map_err(|error| error.to_string())?;
    // Answered by the next Linked devices read, which says so while the flag stands.
    settings_conn::with_settings_conn(linked_devices::reset_identity)
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    super::wake_registry::kick();
    *DEVICE_SECRET.lock_recover() = Some(key);
    Ok(())
}

fn device_secret() -> Result<PlatformKey, String> {
    DEVICE_SECRET
        .lock_recover()
        .clone()
        .ok_or_else(|| NO_DEVICE_SECRET.to_owned())
}

fn identity_aad(certificate: &[u8]) -> Vec<u8> {
    let mut aad = b"veloq-remote-identity".to_vec();
    aad.extend_from_slice(certificate);
    aad
}

fn encode(cert: &DtlsCert, secret: &PlatformKey) -> Result<Vec<u8>, String> {
    let sealed = device_secret::seal_with_device_secret(
        secret,
        &identity_aad(&cert.certificate),
        &cert.private_key,
        &mut OsRandom,
    )
    .map_err(|error| error.to_string())?;
    let mut bytes = IDENTITY_TAG.to_vec();
    bytes.extend_from_slice(&(cert.certificate.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&cert.certificate);
    bytes.extend_from_slice(&sealed);
    Ok(bytes)
}

/// What a stored identity holds: the certificate, and the sealed private key
/// when the form is the sealed one.
enum Stored<'a> {
    Sealed {
        certificate: &'a [u8],
        sealed_key: &'a [u8],
    },
    Plain,
}

fn parse(bytes: &[u8]) -> Stored<'_> {
    let Some(rest) = bytes.strip_prefix(IDENTITY_TAG) else {
        return Stored::Plain;
    };
    let Some((len, rest)) = rest.split_first_chunk::<4>() else {
        return Stored::Plain;
    };
    let len = u32::from_le_bytes(*len) as usize;
    if rest.len() <= len {
        return Stored::Plain;
    }
    let (certificate, sealed_key) = rest.split_at(len);
    Stored::Sealed {
        certificate,
        sealed_key,
    }
}

fn read_identity() -> Result<Option<Vec<u8>>, String> {
    read_pool::with_read_conn(linked_devices::identity)
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())
}

/// Make the certificate and keep it sealed. A plain identity from a build that
/// kept the key unsealed is replaced, with the links made under it, because
/// its old bytes cannot be taken back out of the file.
fn make_identity(replace_plain: bool) -> Result<Vec<u8>, String> {
    let secret = device_secret()?;
    super::install_crypto();
    let made = str0m::crypto::from_feature_flags()
        .dtls_provider
        .generate_certificate()
        .ok_or("could not make a certificate")?;
    let bytes = encode(&made, &secret)?;
    settings_conn::with_settings_conn(|conn| {
        if replace_plain {
            let _ = linked_devices::reset_identity(conn)?;
        }
        linked_devices::store_identity_if_absent(conn, &bytes)
    })
    .ok_or("engine not initialised")?
    .map_err(|error| error.to_string())?;
    read_identity()?.ok_or_else(|| "the kept certificate does not read back".into())
}

/// The stored identity, made when none is kept.
fn stored_identity() -> Result<Vec<u8>, String> {
    match read_identity()? {
        Some(bytes) if matches!(parse(&bytes), Stored::Sealed { .. }) => Ok(bytes),
        Some(_) => make_identity(true),
        None => make_identity(false),
    }
}

/// The phone's public certificate, which a browser pins. Made and kept on first
/// use so a browser that pinned it recognises the phone on every later
/// connection. Reading it needs no device secret once it is kept.
pub(crate) fn public_certificate() -> Result<Vec<u8>, String> {
    match parse(&stored_identity()?) {
        Stored::Sealed { certificate, .. } => Ok(certificate.to_vec()),
        Stored::Plain => Err("the kept certificate does not read back".into()),
    }
}

/// The phone's certificate with its private key, which only the device secret
/// opens. A key that does not open under the secret is [`NEEDS_RELINK`] and
/// nothing is changed: the platform alone says whether the secret is gone.
pub(crate) fn certificate() -> Result<DtlsCert, String> {
    let bytes = stored_identity()?;
    let Stored::Sealed {
        certificate,
        sealed_key,
    } = parse(&bytes)
    else {
        return Err("the kept certificate does not read back".into());
    };
    let secret = device_secret()?;
    let private_key =
        device_secret::open_with_device_secret(&secret, &identity_aad(certificate), sealed_key)
            .map_err(|_| NEEDS_RELINK.to_owned())?;
    Ok(DtlsCert {
        certificate: certificate.to_vec(),
        private_key: private_key.to_vec(),
    })
}

/// Every address a client may reach this phone at, the one the system sends
/// from towards the internet first. Nothing is sent.
fn local_addresses() -> Result<Vec<IpAddr>, String> {
    let usable = veloq_link::addresses::usable_addresses();
    if usable.is_empty() {
        return Err("no network address".into());
    }
    Ok(usable)
}

/// The reply to a write made while the app is not in front. The page matches
/// on this text to tell the athlete to unlock the phone.
pub const PHONE_LOCKED: &str = "phone locked";

/// Tell the engine whether the app is in front. Leaving the foreground closes
/// the direct listener whatever the app does next.
pub fn set_in_front(in_front: bool) {
    IN_FRONT.store(in_front, Ordering::Release);
    if !in_front {
        close_direct(Some(DisconnectReason::Background));
    }
}

/// Puts the foreground flag back to its cold-start value, which a test that
/// sets it leaves for the next one.
#[cfg(test)]
pub(crate) fn reset_in_front_for_test() {
    IN_FRONT.store(false, Ordering::Release);
}

/// Answer a request the phone's app has to answer: it waits for the app, which
/// asks the athlete where the request needs consent.
fn phone_answer(
    presented: &str,
    parsed: &serde_json::Value,
    kind: super::phone_ask::Kind,
) -> String {
    use super::phone_ask::{CONSENT_WAIT, Kind, QUICK_WAIT, ask};
    let id = parsed["id"].as_u64();
    let fail = |error: &str| serde_json::json!({ "id": parsed["id"], "error": error }).to_string();
    let Some(id) = id else {
        return fail("malformed request");
    };
    if !IN_FRONT.load(Ordering::Acquire) {
        return fail(PHONE_LOCKED);
    }
    let secret = match kind {
        Kind::ConnectKey => match super::protocol::garmin_key_of(parsed["params"].clone()) {
            Ok(key) => Some(key),
            Err(error) => return super::protocol::reply(id, Err(error)),
        },
        Kind::Disconnect | Kind::State => None,
    };
    let wait = if secret.is_some() {
        CONSENT_WAIT
    } else {
        QUICK_WAIT
    };
    let name = settings_conn::with_settings_conn(|conn| linked_devices::name_of(conn, presented))
        .and_then(Result::ok)
        .flatten()
        .unwrap_or_default();
    let answer = ask(kind, &name, secret, wait);
    if answer
        .as_ref()
        .is_ok_and(|answer| super::phone_ask::changed(kind, answer))
    {
        super::protocol::log_call(
            presented,
            parsed["method"].as_str().unwrap_or_default(),
            &parsed["params"],
        );
    }
    super::protocol::reply(id, answer)
}

pub(crate) struct EngineGate;

/// What a method needs of the device that asks: the scope it holds and
/// whether the app must be in front.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rule {
    needed: super::scope::Scope,
    front: bool,
}

/// The rule of the method named `name`. A method the table does not know needs
/// only read and is refused as unknown further on. A write and a request the
/// phone answers need the app in front; a change to the asking device's own
/// link does not.
fn rule_of(name: &str) -> Rule {
    let Some(row) = super::protocol::method(name) else {
        return Rule {
            needed: super::scope::Scope::Read,
            front: false,
        };
    };
    Rule {
        needed: row.scope,
        front: (row.is_write() && !super::protocol::is_link(name))
            || super::protocol::phone_kind(name).is_some(),
    }
}

/// The one decision on a request from a linked device: the reply text that
/// refuses it, none when it may be answered. `held` is what the device holds,
/// none when it is not linked.
fn admission(held: Option<super::scope::Scopes>, in_front: bool, rule: Rule) -> Option<String> {
    let refusal = super::scope::refusal_for(held, rule.needed);
    if refusal.is_some() {
        return refusal;
    }
    (rule.front && !in_front).then(|| PHONE_LOCKED.to_owned())
}

/// Judge a request from `presented` and give the reply that refuses it, none
/// when it may run. Every way of answering a request takes this decision.
fn admit(
    presented: &str,
    request: &str,
    parsed: &serde_json::Value,
    method: &str,
) -> Option<String> {
    let fail = |error: &str| serde_json::json!({ "id": parsed["id"], "error": error }).to_string();
    let held = if linked(presented) {
        let now = now();
        read_pool::with_read_conn(|conn| linked_devices::scope_of(conn, presented, now))
            .and_then(Result::ok)
            .flatten()
    } else {
        None
    };
    if held.is_none() {
        return Some(fail(super::scope::NOT_LINKED));
    }
    if let Some(stale) = super::protocol::stale_page(request) {
        return Some(stale);
    }
    admission(held, IN_FRONT.load(Ordering::Acquire), rule_of(method)).map(|error| fail(&error))
}

/// Whether `fingerprint` is a linked browser with a room secret, whose setup
/// therefore travels sealed.
fn holds_secret(browsers: &[(String, Option<Vec<u8>>)], fingerprint: &str) -> bool {
    browsers
        .iter()
        .any(|(browser, secret)| browser == fingerprint && secret.is_some())
}

impl Gate for EngineGate {
    fn is_pinned(&self, fingerprint: &str) -> bool {
        linked(fingerprint)
            || PAIRING
                .lock_recover()
                .as_ref()
                .is_some_and(|pairing| pairing.admits(fingerprint, now()))
    }

    fn requires_sealed(&self, fingerprint: &str) -> bool {
        let pairing_names_it = PAIRING.lock_recover().as_ref().is_some_and(|pairing| {
            pairing.names(fingerprint) && pairing.admits(fingerprint, now())
        });
        !pairing_names_it
            && read_pool::with_read_conn(|conn| linked_devices::room_keys(conn, now()))
                .and_then(Result::ok)
                .is_some_and(|browsers| holds_secret(&browsers, fingerprint))
    }

    fn answer(&self, presented: &str, local: &str, request: &str) -> String {
        let parsed: serde_json::Value = serde_json::from_str(request).unwrap_or_default();
        let method = parsed["method"].as_str().unwrap_or_default();
        if method.starts_with("pair.") {
            return pairing_answer(presented, local, &parsed);
        }
        if let Some(refusal) = admit(presented, request, &parsed, method) {
            return refusal;
        }
        if super::protocol::is_link(method) {
            return super::protocol::answer_link(presented, request);
        }
        if let Some(kind) = super::protocol::phone_kind(method) {
            return phone_answer(presented, &parsed, kind);
        }
        if super::protocol::is_write(method) {
            if super::protocol::is_spool(method) {
                return super::protocol::answer_spool(presented, request);
            }
            return match crate::error::with_engine(|engine| {
                super::protocol::answer_write(engine, presented, request)
            }) {
                Ok(answered) => answered.announce(),
                Err(error) => serde_json::json!({ "id": parsed["id"], "error": error.to_string() })
                    .to_string(),
            };
        }
        if method == "link.hello" {
            keep_client(presented, &parsed);
        }
        let athlete = crate::net::sync::signed_in_athlete_id();
        let connections = connections();
        let caller = super::protocol::Caller {
            browser: presented,
            athlete: athlete.as_deref(),
            connections: &connections,
            reach: super::protocol::Reach::Linked,
        };
        let answered = if method == "sync.changes" {
            // Settling a revision writes the feed's clock, which the read
            // pool's connections cannot.
            settings_conn::with_settings_conn(|conn| {
                super::protocol::answer_from(conn, &caller, request)
            })
        } else {
            read_pool::with_read_conn(|conn| super::protocol::answer_from(conn, &caller, request))
        };
        answered.unwrap_or_else(|| {
            serde_json::json!({ "id": null, "error": "engine not initialised" }).to_string()
        })
    }

    fn waits_on_phone(&self, request: &str) -> bool {
        let parsed: serde_json::Value = serde_json::from_str(request).unwrap_or_default();
        parsed["method"]
            .as_str()
            .is_some_and(|method| super::protocol::phone_kind(method).is_some())
    }

    fn answer_bytes(&self, presented: &str, local: &str, request: &str) -> super::protocol::Answer {
        let parsed: serde_json::Value = serde_json::from_str(request).unwrap_or_default();
        let method = parsed["method"].as_str().unwrap_or_default();
        if super::protocol::is_spool_bytes(method) && !method.starts_with("pair.") {
            return match admit(presented, request, &parsed, method) {
                Some(refusal) => super::protocol::Answer::Text(refusal),
                None => super::protocol::answer_spool_bytes(presented, request),
            };
        }
        super::protocol::Answer::Text(self.answer(presented, local, request))
    }

    fn connected(
        &self,
        connection: u32,
        fingerprint: &str,
        from: Option<SocketAddr>,
        local: SocketAddr,
        route: super::Route,
    ) {
        let now = now();
        let mut row = None;
        let _ = settings_conn::with_settings_conn(|conn| {
            linked_devices::touch(conn, fingerprint, now)?;
            if !STALE_CLOSED.swap(true, Ordering::AcqRel) {
                linked_devices::close_open_connections(conn, now)?;
            }
            if let Some(from) = from {
                row = linked_devices::open_connection(
                    conn,
                    fingerprint,
                    from.ip(),
                    (!local.ip().is_unspecified()).then_some(local.ip()),
                    route,
                    now,
                )?;
            }
            Ok::<(), rusqlite::Error>(())
        });
        CONNECTED.lock_recover().push(Up {
            live: LiveConnection {
                id: connection,
                since: now as f64,
                remote_address: from.map(|from| from.ip().to_string()),
                route: route.word().to_owned(),
            },
            fingerprint: fingerprint.to_owned(),
            row,
            from,
            local,
            route,
        });
        notify(Announcement::RemoteConnectionsChanged);
        // The connection renewed the link, so its wake record lapses later.
        super::wake_registry::kick();
    }

    fn changed(&self) -> Option<u64> {
        database_stamp()
    }

    fn revision(&self) -> Option<u64> {
        read_pool::with_read_conn(crate::persistence::link_feed::next_revision)
            .and_then(Result::ok)
            .and_then(|revision| u64::try_from(revision).ok())
    }

    fn frame(&self, presented: &str, bytes: &[u8]) {
        // A browser unlinked while its import is open writes nothing more.
        if linked(presented) {
            super::import::frame(presented, bytes);
        }
    }

    fn disconnected(&self, connection: u32, fingerprint: &str, reason: Option<DisconnectReason>) {
        let (ended, still_up) = {
            let mut connected = CONNECTED.lock_recover();
            let ended = connected
                .iter()
                .position(|up| up.live.id == connection)
                .map(|at| connected.remove(at));
            (
                ended,
                connected.iter().any(|up| up.fingerprint == fingerprint),
            )
        };
        let now = now();
        if ended.is_some() && !still_up {
            let _ = settings_conn::with_settings_conn(|conn| {
                linked_devices::close_once(conn, fingerprint, now)
            });
        }
        if let Some(row) = ended.and_then(|up| up.row) {
            let _ = settings_conn::with_settings_conn(|conn| {
                linked_devices::close_connection(
                    conn,
                    row,
                    recorded_end(reason, IN_FRONT.load(Ordering::Acquire)),
                    now,
                )
            });
        }
        notify(Announcement::RemoteConnectionsChanged);
    }
}

/// The word the history keeps for a connection that has ended. Out of front a
/// connection lives only inside the window a wake was given, so one the phone
/// did not end reads as that window ending: the page's side may hang up first
/// when the system freezes the process before the phone's own deadline.
fn recorded_end(reason: Option<DisconnectReason>, in_front: bool) -> &'static str {
    match (reason, in_front) {
        (None, false) => end_reason(Some(DisconnectReason::WindowClosed)),
        _ => end_reason(reason),
    }
}

/// The word the history keeps for why a connection ended. A connection the
/// phone did not end is `closed`.
pub(super) fn end_reason(reason: Option<DisconnectReason>) -> &'static str {
    match reason {
        None => "closed",
        Some(DisconnectReason::Background) => "backgrounded",
        Some(DisconnectReason::SwitchedOff) => "switched_off",
        Some(DisconnectReason::Removed) => "removed",
        Some(DisconnectReason::Disconnected) => "disconnected",
        Some(DisconnectReason::Declined) => "refused",
        Some(DisconnectReason::WindowClosed) => "window_closed",
    }
}

/// Keep what the client at `fingerprint` said it is in its hello on its
/// open connection's row. A hello with no description keeps nothing.
fn keep_client(fingerprint: &str, request: &serde_json::Value) {
    if let Some(only_direct) = request["params"]["onlyDirect"].as_bool() {
        let _ = settings_conn::with_settings_conn(|conn| {
            linked_devices::set_only_direct(conn, fingerprint, only_direct)
        });
    }
    let Ok(client) = serde_json::from_value::<super::protocol::FfiLinkClient>(
        request["params"]["client"].clone(),
    ) else {
        return;
    };
    let Some(client) = super::client::describe(&client) else {
        return;
    };
    let Some(row) = CONNECTED
        .lock_recover()
        .iter()
        .rev()
        .filter(|up| up.fingerprint == fingerprint)
        .find_map(|up| up.row)
    else {
        return;
    };
    let _ =
        settings_conn::with_settings_conn(|conn| linked_devices::set_client(conn, row, &client));
}

/// The connection the library's stamp is read on: one of this module's own,
/// with the path it was opened for.
static STAMP: Mutex<Option<(String, rusqlite::Connection)>> = Mutex::new(None);

/// `PRAGMA data_version` on a read connection of the remote link's own. It
/// differs from the last reading whenever another connection committed, so a
/// write by the engine moves it. Nothing when no engine is installed or the
/// value cannot be read.
fn database_stamp() -> Option<u64> {
    let (_, path) = read_pool::binding()?;
    let mut held = STAMP.lock_recover();
    if held.as_ref().is_none_or(|(opened, _)| *opened != path) {
        *held = Some((path.clone(), read_pool::open_reader(&path).ok()?));
    }
    let (_, conn) = held.as_ref()?;
    let stamp: Result<i64, _> = conn.query_row("PRAGMA data_version", [], |row| row.get(0));
    match stamp {
        Ok(value) => Some(value as u64),
        Err(_) => {
            *held = None;
            None
        }
    }
}

/// Whether the live link at `fingerprint` is for one sitting; `None` when the
/// fingerprint holds no live link.
fn link_is_once(fingerprint: &str) -> Option<bool> {
    let now = now();
    read_pool::with_read_conn(|conn| linked_devices::is_once(conn, fingerprint, now))
        .and_then(Result::ok)
        .flatten()
}

fn linked(fingerprint: &str) -> bool {
    let now = now();
    read_pool::with_read_conn(|conn| linked_devices::is_pinned(conn, fingerprint, now))
        .and_then(Result::ok)
        .unwrap_or(false)
}

/// The key a spent pairing secret is recorded under: its SHA-256, so the
/// library never holds a secret itself.
fn spent_key(secret: &[u8; 32]) -> [u8; 32] {
    super::digest::sha256(&[&secret[..]])
}

/// The library's record of spent pairing secrets, written through the
/// settings connection. A secret whose record cannot be written is refused.
struct LibrarySpent<'a>(&'a rusqlite::Connection);

impl SpentSecrets for LibrarySpent<'_> {
    fn spend(&mut self, secret: &[u8; 32], expires_at: i64, now: i64) -> bool {
        linked_devices::spend_secret(self.0, &spent_key(secret), expires_at, now).unwrap_or(false)
    }
}

/// Stands in for the record on a method that spends no secret. A secret
/// offered to it is refused.
struct NothingSpent;

impl SpentSecrets for NothingSpent {
    fn spend(&mut self, _: &[u8; 32], _: i64, _: i64) -> bool {
        false
    }
}

fn pairing_answer(presented: &str, local: &str, request: &serde_json::Value) -> String {
    let id = request["id"].clone();
    let mut pairing = PAIRING.lock_recover();
    let Some(pairing) = pairing.as_mut().filter(|p| p.admits(presented, now())) else {
        // The pairing closes when the athlete accepts, so a browser polling
        // after that is answered from its link.
        if request["method"].as_str() == Some("pair.status") {
            // A link made for one sitting is told apart, so the page keeps
            // nothing of it.
            let answer = match link_is_once(presented) {
                Some(true) => Some("confirmed-once"),
                Some(false) => Some("confirmed"),
                None => None,
            };
            if let Some(answer) = answer {
                return serde_json::json!({ "id": id, "result": answer }).to_string();
            }
        }
        return serde_json::json!({ "id": id, "error": "no pairing open" }).to_string();
    };
    let method = request["method"].as_str().unwrap_or_default();
    let params = request["params"].clone();
    let answered = if method == "pair.prove" {
        settings_conn::with_settings_conn(|conn| {
            pairing.answer(
                presented,
                local,
                method,
                params,
                now(),
                &mut LibrarySpent(conn),
            )
        })
        .unwrap_or_else(|| Err("engine not initialised".into()))
    } else {
        pairing.answer(presented, local, method, params, now(), &mut NothingSpent)
    };
    match answered {
        Ok(result) => serde_json::json!({ "id": id, "result": result }),
        Err(error) => serde_json::json!({ "id": id, "error": error }),
    }
    .to_string()
}

/// An opened pairing: where the client waits, what its invitation says it is
/// and how it reaches the phone.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPairingRoom")]
pub struct PairingRoom {
    pub room: String,
    /// `browser` or `computer`.
    pub kind: String,
    /// The invitation gave the phone a certificate to present at its listener,
    /// so the client dials the listener before it waits in the room.
    pub direct: bool,
    /// The client never waits in the room, so the phone does not either.
    pub only_direct: bool,
}

/// Open a pairing from a scanned QR code, replacing any open one. Returns the
/// room the client waits in and its kind.
pub fn begin_pairing(qr: &str) -> Result<PairingRoom, PairingRefusal> {
    let invitation = Invitation::parse(qr, now())?;
    // An unreadable record refuses the secret: whether it was spent is unknown.
    let spent = read_pool::with_read_conn(|conn| {
        linked_devices::secret_spent(conn, &spent_key(&invitation.secret))
    })
    .and_then(Result::ok)
    .unwrap_or(true);
    if spent {
        return Err(PairingRefusal::Spent);
    }
    let opened = PairingRoom {
        room: invitation.room.clone(),
        kind: invitation.kind.clone(),
        direct: invitation.presented.is_some(),
        only_direct: invitation.only_direct,
    };
    *PAIRING.lock_recover() = Some(Pairing::new(invitation));
    ANNOUNCE_PAIRING.store(true, Ordering::Release);
    announce_pairing();
    Ok(opened)
}

/// Announce the open pairing's private name unasked, once after its scan,
/// when the responder is open.
fn announce_pairing() {
    let names = NAMES.lock_recover();
    let Some(responder) = names.as_ref() else {
        return;
    };
    if !ANNOUNCE_PAIRING.swap(false, Ordering::AcqRel) {
        return;
    }
    let name = PAIRING
        .lock_recover()
        .as_ref()
        .and_then(|pairing| pairing.private_name(now()));
    if let Some(name) = name {
        responder.announce(&name);
    }
}

/// The name of a proved browser waiting for the athlete's answer.
pub fn pairing_request() -> Option<String> {
    PAIRING
        .lock_recover()
        .as_ref()
        .and_then(|pairing| pairing.asking().map(str::to_owned))
}

/// What the athlete is asked while a proved client waits: its name, what kind
/// of client it says it is and the rights it asks for.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPairingAsk")]
pub struct PairingAsk {
    pub name: String,
    /// `browser` or `computer`.
    pub kind: String,
    /// The rights it asks for: `read`, and any of `edit` and `import`.
    pub scope: Vec<String>,
    /// The name of the linked device this pairing renews, a client that lost
    /// its link and is linked again in its place; none for a new device.
    pub renews: Option<String>,
    /// Whether the client can be linked for one sitting, because it said it
    /// holds that link in memory only. False for a client that did not say.
    pub once_able: bool,
}

/// The proved client waiting for the athlete's answer, with the rights it asks
/// and the linked device it renews.
pub fn pairing_ask() -> Option<PairingAsk> {
    let (ask, browser) = {
        let pairing = PAIRING.lock_recover();
        let pairing = pairing.as_ref()?;
        (pairing.ask()?, pairing.invitation.browser.clone())
    };
    let up = connections();
    let now = now();
    let renews = read_pool::with_read_conn(|conn| {
        linked_devices::renewal_for(
            conn,
            &browser,
            &ask.name,
            &ask.kind,
            ask.previous.as_deref(),
            &up,
            now,
        )
    })
    .and_then(Result::ok)
    .flatten()
    .map(|renewal| renewal.name);
    Some(PairingAsk {
        name: ask.name,
        kind: ask.kind,
        scope: ask.scope.words_owned(),
        renews,
        once_able: ask.once_able,
    })
}

/// The athlete's answer to the prompt, granting everything the client asked.
/// See [`confirm_pairing_granting`].
pub fn confirm_pairing(accept: bool) -> Result<bool, String> {
    confirm(accept, None, false, false)
}

/// The athlete's answer to the prompt, granting the rights in `granted` as far
/// as the client asked them. Accepting links the client; declining ends its
/// connection. Returns whether a client was linked. A word that is not a scope
/// is refused and the prompt stays open.
pub fn confirm_pairing_granting(accept: bool, granted: &[String]) -> Result<bool, String> {
    let granted = Scopes::parse(granted.iter().map(String::as_str))
        .ok_or_else(|| "not a scope".to_owned())?;
    confirm(accept, Some(granted), false, false)
}

/// Accept the proved client for one sitting, granting the rights in `granted`
/// as far as it asked them. The link ends when its connection has been closed
/// for a few minutes or a few hours after now, whichever comes first, and has
/// no wake. A client that did not say it can hold such a link is linked as
/// for [`confirm_pairing_granting`]. Returns whether a client was linked.
pub fn confirm_pairing_once(granted: &[String]) -> Result<bool, String> {
    let granted = Scopes::parse(granted.iter().map(String::as_str))
        .ok_or_else(|| "not a scope".to_owned())?;
    confirm(true, Some(granted), true, false)
}

/// Accept the proved client as a new device beside the one it would renew,
/// granting the rights in `granted` as far as it asked them. The link lasts
/// like any other, and the device the pairing would have renewed keeps its
/// certificate and secret. Returns whether a client was linked.
pub fn confirm_pairing_as_new(granted: &[String]) -> Result<bool, String> {
    let granted = Scopes::parse(granted.iter().map(String::as_str))
        .ok_or_else(|| "not a scope".to_owned())?;
    confirm(true, Some(granted), false, true)
}

fn confirm(
    accept: bool,
    granted: Option<Scopes>,
    once: bool,
    as_new: bool,
) -> Result<bool, String> {
    let up = connections();
    // Held until the link is stored: a client polling the status is told
    // `confirmed` only when its next request will be answered.
    let mut open = PAIRING.lock_recover();
    let Some(pairing) = open.as_mut() else {
        return Ok(false);
    };
    let browser = pairing.invitation.browser.clone();
    let secret = pairing.invitation.secret;
    let endpoints = invitation_endpoints(&pairing.invitation);
    let decision = match granted {
        Some(granted) => pairing.confirm_for(accept, granted, once),
        None => pairing.confirm(accept),
    };
    match decision {
        Some(linked) => {
            let now = now();
            let stored = settings_conn::with_settings_conn(|conn| {
                linked_devices::pair(
                    conn,
                    &linked_devices::Accepted {
                        name: &linked.name,
                        fingerprint: &linked.fingerprint,
                        room_secret: Some(&secret),
                        kind: &linked.kind,
                        scope: linked.scope,
                        previous: linked.previous.as_deref(),
                        connections: &up,
                        once: linked.once,
                        as_new,
                    },
                    now,
                )
            })
            .ok_or_else(|| "engine not initialised".to_owned())
            .and_then(|paired| paired.map_err(|error| error.to_string()));
            let kept = if stored.is_ok() {
                settings_conn::with_settings_conn(|conn| {
                    link_endpoints::set_of_link(conn, &linked.fingerprint, &endpoints)
                })
                .ok_or_else(|| "engine not initialised".to_owned())
                .and_then(|set| set.map_err(|error| error.to_string()))
            } else {
                Ok(())
            };
            if kept.is_ok() {
                *open = None;
            }
            drop(open);
            kept?;
            // The certificate a renewal replaced is no longer pinned: whatever
            // it still held on the phone goes with it.
            if let Some(replaced) = stored?.replaced {
                forget(&replaced);
                disconnect(Some(&replaced), DisconnectReason::Removed);
            }
            open_history_for_connections_up(&linked.fingerprint);
            super::wake_registry::kick();
            Ok(true)
        }
        None => {
            drop(open);
            if !accept {
                disconnect(Some(&browser), DisconnectReason::Declined);
            }
            Ok(false)
        }
    }
}

/// Give the connections already up under `fingerprint` the history they could not open when
/// they came up, because the link was not stored yet. Each takes its own start, address and
/// route, and the device is marked seen, so the list does not read "not connected yet" after a
/// session that began with the pairing.
fn open_history_for_connections_up(fingerprint: &str) {
    let waiting: Vec<(u32, i64, Option<SocketAddr>, SocketAddr, super::Route)> = CONNECTED
        .lock_recover()
        .iter()
        .filter(|up| up.fingerprint == fingerprint && up.row.is_none())
        .map(|up| {
            (
                up.live.id,
                up.live.since as i64,
                up.from,
                up.local,
                up.route,
            )
        })
        .collect();
    if waiting.is_empty() {
        return;
    }
    let now = now();
    let _ = settings_conn::with_settings_conn(|conn| linked_devices::touch(conn, fingerprint, now));
    for (id, since, from, local, route) in waiting {
        let Some(from) = from else {
            continue;
        };
        let row = settings_conn::with_settings_conn(|conn| {
            linked_devices::open_connection(
                conn,
                fingerprint,
                from.ip(),
                (!local.ip().is_unspecified()).then_some(local.ip()),
                route,
                since,
            )
        })
        .and_then(Result::ok)
        .flatten();
        if let Some(up) = CONNECTED
            .lock_recover()
            .iter_mut()
            .find(|up| up.live.id == id)
        {
            up.row = row;
        }
    }
}

/// Unlink the device with row `id` and end its connection, if it has one.
/// Written on the connection no engine lock stands in front of. Returns
/// whether a device was removed.
pub fn unlink(id: &str) -> Result<bool, crate::error::VeloqError> {
    use crate::error::{VeloqError, engine_refused};
    let (fingerprint, removed) = settings_conn::with_settings_conn(|conn| {
        let fingerprint = linked_devices::fingerprint_of(conn, id)?;
        linked_devices::remove(conn, id).map(|removed| (fingerprint, removed))
    })
    .ok_or_else(engine_refused)?
    .map_err(|error| VeloqError::database(error.to_string()))?;
    if let Some(fingerprint) = fingerprint {
        forget(&fingerprint);
        disconnect(Some(&fingerprint), DisconnectReason::Removed);
    }
    if removed {
        super::wake_registry::kick();
    }
    Ok(removed)
}

/// Remove the linked device that presented `fingerprint` and what it holds,
/// and leave its connection up, so the answer to the request that asked
/// reaches it. Returns whether a device was removed.
pub fn unlink_browser(fingerprint: &str) -> Result<bool, String> {
    let removed =
        settings_conn::with_settings_conn(|conn| match linked_devices::id_of(conn, fingerprint)? {
            Some(id) => {
                linked_devices::remove_by(conn, &id, linked_devices::RemovedBy::Itself, now())
            }
            None => Ok(false),
        })
        .ok_or_else(|| "engine not initialised".to_owned())?
        .map_err(|error| error.to_string())?;
    if removed {
        forget(fingerprint);
        super::wake_registry::kick();
    }
    Ok(removed)
}

/// End the connection of the device with row `id`, keeping its link. Returns
/// whether the device exists.
pub fn disconnect_device(id: &str) -> Result<bool, crate::error::VeloqError> {
    use crate::error::{VeloqError, engine_refused};
    let fingerprint =
        settings_conn::with_settings_conn(|conn| linked_devices::fingerprint_of(conn, id))
            .ok_or_else(engine_refused)?
            .map_err(|error| VeloqError::database(error.to_string()))?;
    let Some(fingerprint) = fingerprint else {
        return Ok(false);
    };
    disconnect(Some(&fingerprint), DisconnectReason::Disconnected);
    Ok(true)
}

/// Replace the rights the device with row `id` holds with `words`, `read`
/// always kept. A device that loses a right has its session ended and its
/// imports in progress dropped, as removal does, and may connect again holding
/// the narrower scope. Returns whether the device exists; a word that is not a
/// scope is refused and nothing changes.
pub fn set_device_scope(id: &str, words: &[String]) -> Result<bool, crate::error::VeloqError> {
    use crate::error::{VeloqError, engine_refused};
    let scope =
        Scopes::parse(words.iter().map(String::as_str)).ok_or_else(|| VeloqError::ParseError {
            msg: "not a scope".into(),
        })?;
    let (fingerprint, before) = settings_conn::with_settings_conn(|conn| {
        let before = linked_devices::set_scope(conn, id, scope)?;
        let fingerprint = linked_devices::fingerprint_of(conn, id)?;
        Ok::<_, rusqlite::Error>((fingerprint, before))
    })
    .ok_or_else(engine_refused)?
    .map_err(|error| VeloqError::database(error.to_string()))?;
    let (Some(fingerprint), Some(before)) = (fingerprint, before) else {
        return Ok(false);
    };
    if scope.narrows(before) {
        super::import::forget_browser(&fingerprint);
        disconnect(Some(&fingerprint), DisconnectReason::Disconnected);
    }
    Ok(true)
}

/// Give the device with row `id` a new name. Returns whether it exists.
pub fn rename_device(id: &str, name: &str) -> Result<bool, crate::error::VeloqError> {
    use crate::error::{VeloqError, engine_refused};
    settings_conn::with_settings_conn(|conn| linked_devices::rename(conn, id, name))
        .ok_or_else(engine_refused)?
        .map_err(|error| VeloqError::database(error.to_string()))
}

/// Close the open pairing when it is for `browser`, whatever its stage.
fn close_pairing_for(browser: &str) {
    let mut open = PAIRING.lock_recover();
    if open
        .as_ref()
        .is_some_and(|pairing| pairing.invitation.browser == browser)
    {
        *open = None;
    }
}

/// Drop what a browser holds on the phone beside its link row: a pairing open
/// for it and the imports it has in progress.
pub fn forget(browser: &str) {
    close_pairing_for(browser);
    super::import::forget_browser(browser);
    super::export::forget_device(browser);
}

/// Close the open pairing and end the connection it admitted, if not linked.
pub fn cancel_pairing() {
    let open = PAIRING.lock_recover().take();
    if let Some(pairing) = open
        && !linked(&pairing.invitation.browser)
    {
        disconnect(
            Some(&pairing.invitation.browser),
            DisconnectReason::Declined,
        );
    }
}

/// Sweep what a killed process left in the files root, on a worker thread, once
/// a foreground open of `db_path` has succeeded: the export spools this
/// process holds no record of, and the import spools nobody finished for a
/// day.
///
/// The push extension opens the same database in its own process and does not
/// reach this, so a spool a live app is building is never taken from another
/// process.
pub fn sweep_spools_at_launch(db_path: &str) {
    let Some(root) = std::path::Path::new(db_path)
        .parent()
        .map(std::path::Path::to_path_buf)
    else {
        return;
    };
    let _ = crate::threads::spawn_named("veloq-spools", move || {
        super::export::sweep_orphans(&root);
        super::import::sweep(&root, std::time::SystemTime::now());
    });
}

/// Delete the import and export spools nobody finished or read for a day. A
/// relayed offer and a direct connection both start it, so the day-old rule
/// covers every kind of client alike.
pub(super) fn sweep_stale_spools() {
    super::import::sweep_stale();
    super::export::sweep_stale();
}

/// The random values already opened from each linked pair's offers, by the
/// pair's room, so a copied sealed offer is refused.
static SETUP_SEEN: Mutex<Vec<(String, setup::Seen)>> = Mutex::new(Vec::new());

/// A sealed offer opened for one pair: the plain offer inside and the key the
/// answer is sealed under.
struct OpenedOffer {
    offer: String,
    answer_key: [u8; 32],
}

/// Open the sealed offer `text` that arrived in `room`, for the phone whose
/// fingerprint is `phone`. The room names the pair, so one key is tried and
/// nothing is resolved or opened before the seal has authenticated. The offer
/// inside must name the browser the room belongs to.
fn open_setup(
    browsers: &[(String, Option<Vec<u8>>)],
    phone: &str,
    room: &str,
    text: &str,
    now: i64,
    seen: &Mutex<Vec<(String, setup::Seen)>>,
) -> Result<OpenedOffer, Refusal> {
    let (browser, secret) = browsers
        .iter()
        .find_map(|(browser, secret)| {
            let secret = secret.as_ref()?;
            (pairing::room_for(secret, browser, phone) == room).then_some((browser, secret))
        })
        .ok_or(Refusal::NotPinned)?;
    let key = setup::setup_key(secret, browser, phone, setup::Sender::Browser);
    let offer = {
        let mut seen = seen.lock_recover();
        let at = match seen.iter().position(|(held, _)| held == room) {
            Some(at) => at,
            None => {
                seen.push((room.to_string(), setup::Seen::default()));
                seen.len() - 1
            }
        };
        setup::open(&key, "offer", text, now, &mut seen[at].1).map_err(|refusal| {
            Refusal::Malformed(format!("sealed offer not opened: {refusal:?}"))
        })?
    };
    let named = serde_json::from_str::<serde_json::Value>(&offer)
        .ok()
        .and_then(|value| value.get("sdp")?.as_str().map(peer::offered_fingerprint))
        .flatten();
    if named.as_deref() != Some(browser.as_str()) {
        return Err(Refusal::NotPinned);
    }
    Ok(OpenedOffer {
        offer,
        answer_key: setup::setup_key(secret, browser, phone, setup::Sender::Phone),
    })
}

/// The gate for an offer that arrived sealed and was opened: the seal is what
/// `requires_sealed` asks for, so it asks no more.
struct Opened<G>(Arc<G>);

impl<G: Gate> Gate for Opened<G> {
    fn is_pinned(&self, fingerprint: &str) -> bool {
        self.0.is_pinned(fingerprint)
    }
    fn requires_sealed(&self, _fingerprint: &str) -> bool {
        false
    }
    fn answer(&self, presented: &str, local: &str, request: &str) -> String {
        self.0.answer(presented, local, request)
    }
    fn answer_bytes(&self, presented: &str, local: &str, request: &str) -> super::protocol::Answer {
        self.0.answer_bytes(presented, local, request)
    }
    fn waits_on_phone(&self, request: &str) -> bool {
        self.0.waits_on_phone(request)
    }
    fn connected(
        &self,
        connection: u32,
        fingerprint: &str,
        from: Option<SocketAddr>,
        local: SocketAddr,
        route: super::Route,
    ) {
        self.0
            .connected(connection, fingerprint, from, local, route);
    }
    fn disconnected(&self, connection: u32, fingerprint: &str, reason: Option<DisconnectReason>) {
        self.0.disconnected(connection, fingerprint, reason);
    }
    fn changed(&self) -> Option<u64> {
        self.0.changed()
    }
    fn revision(&self) -> Option<u64> {
        self.0.revision()
    }
    fn frame(&self, presented: &str, bytes: &[u8]) {
        self.0.frame(presented, bytes);
    }
}

/// What a connection needs once its offer is admitted.
type Prepared = (DtlsCert, Vec<IpAddr>, Option<super::stun::Stun>);

/// Answer a linked browser's offer, which arrived in `room`, and serve it.
/// Returns the answer. A pair that holds a room secret sets up under a seal,
/// so its plain offer is refused, and a sealed offer is answered sealed.
pub fn accept_offer(room: &str, text: &str) -> Result<String, Refusal> {
    accept_offer_prepared(room, text, |offer| {
        sweep_stale_spools();
        let cert = certificate().map_err(Refusal::Engine)?;
        let addresses = local_addresses().map_err(Refusal::Network)?;
        let stun = super::stun::Stun::resolve_named(
            offered_endpoints(offer).stun_server(),
            addresses.iter().all(IpAddr::is_ipv6),
        );
        Ok((cert, addresses, stun))
    })
}

/// [`accept_offer`] with the work an admitted offer needs given, which is
/// handed the plain offer and runs only once the offer is admitted.
pub(crate) fn accept_offer_prepared(
    room: &str,
    text: &str,
    prepare: impl FnOnce(&str) -> Result<Prepared, Refusal>,
) -> Result<String, Refusal> {
    let answered = if setup::is_sealed(text) {
        (|| {
            let phone = pairing::fingerprint_of(&public_certificate().map_err(Refusal::Engine)?);
            let now = now();
            let browsers = read_pool::with_read_conn(|conn| linked_devices::room_keys(conn, now))
                .and_then(Result::ok)
                .unwrap_or_default();
            let opened = open_setup(&browsers, &phone, room, text, now, &SETUP_SEEN)?;
            let answer = accept_offer_with(
                &opened.offer,
                Arc::new(Opened(Arc::new(EngineGate))),
                || prepare(&opened.offer),
            )?;
            let mut nonce = [0u8; setup::NONCE_LEN];
            getrandom::fill(&mut nonce)
                .map_err(|error| Refusal::Engine(format!("no random value: {error}")))?;
            Ok(setup::seal(
                &opened.answer_key,
                "answer",
                &answer,
                now,
                nonce,
            ))
        })()
    } else {
        accept_offer_with(text, Arc::new(EngineGate), || prepare(text))
    };
    answered.inspect_err(|refusal| {
        if matches!(refusal, Refusal::NotPinned) {
            let now = now();
            let _ =
                settings_conn::with_settings_conn(|conn| linked_devices::count_refusal(conn, now));
        }
    })
}

/// What an invitation named, as the link made from it keeps it.
fn invitation_endpoints(invitation: &Invitation) -> Endpoints {
    Endpoints {
        relay: invitation.relay.clone(),
        stun: invitation.stun.clone(),
    }
}

/// The relay `room` is joined on. A room of the open pairing is on the relay
/// its invitation named, a room of a link on the relay that link was made at,
/// and either falls back to the phone's setting and then Veloq's own.
fn relay_of(
    room: &str,
    open: Option<(&str, &Endpoints)>,
    links: &[(String, Endpoints)],
    phone: &Endpoints,
) -> String {
    let own = open
        .filter(|(opened, _)| *opened == room)
        .map(|(_, endpoints)| endpoints)
        .or_else(|| {
            links
                .iter()
                .find(|(linked, _)| linked == room)
                .map(|(_, endpoints)| endpoints)
        });
    link_endpoints::effective(own.unwrap_or(&Endpoints::default()), phone)
        .relay_base()
        .to_owned()
}

/// The relay a room is joined on, the address its room id is appended to.
pub fn relay_for_room(room: &str) -> Result<String, String> {
    let now = now();
    let certificate = public_certificate()?;
    let (phone, browsers) = read_pool::with_read_conn(|conn| {
        let browsers = linked_devices::room_keys(conn, now)?;
        let phone = link_endpoints::phone(conn)?;
        let own = browsers
            .iter()
            .map(|(fingerprint, _)| link_endpoints::of_link(conn, fingerprint))
            .collect::<Result<Vec<_>, _>>()?;
        Ok::<_, rusqlite::Error>((phone, browsers.into_iter().zip(own).collect::<Vec<_>>()))
    })
    .ok_or("engine not initialised")?
    .map_err(|error| error.to_string())?;
    let keys: Vec<_> = browsers
        .iter()
        .map(|((fingerprint, secret), _)| (fingerprint.clone(), secret.clone()))
        .collect();
    let links: Vec<(String, Endpoints)> = keys
        .iter()
        .zip(&browsers)
        .filter_map(|((fingerprint, secret), (_, own))| {
            let room = rooms_for(&[(fingerprint.clone(), secret.clone())], &certificate)
                .into_iter()
                .next()?;
            Some((room, own.clone()))
        })
        .collect();
    let open = PAIRING.lock_recover();
    let open = open.as_ref().map(|pairing| {
        (
            pairing.invitation.room.as_str(),
            invitation_endpoints(&pairing.invitation),
        )
    });
    Ok(relay_of(
        room,
        open.as_ref().map(|(room, endpoints)| (*room, endpoints)),
        &links,
        &phone,
    ))
}

/// The addresses an offer's browser is met at: those of the open pairing when
/// the offer is its browser's, else of the link the offer's certificate is
/// pinned by, each beneath the phone's setting.
fn offered_endpoints(offer: &str) -> Endpoints {
    let fingerprint = serde_json::from_str::<serde_json::Value>(offer)
        .ok()
        .and_then(|value| value.get("sdp")?.as_str().map(peer::offered_fingerprint))
        .flatten();
    let pairing = fingerprint.as_deref().and_then(|fingerprint| {
        PAIRING
            .lock_recover()
            .as_ref()
            .filter(|pairing| pairing.invitation.browser == fingerprint)
            .map(|pairing| invitation_endpoints(&pairing.invitation))
    });
    read_pool::with_read_conn(|conn| {
        let phone = link_endpoints::phone(conn)?;
        let own = match (pairing, fingerprint.as_deref()) {
            (Some(own), _) => own,
            (None, Some(fingerprint)) => link_endpoints::of_link(conn, fingerprint)?,
            (None, None) => Endpoints::default(),
        };
        Ok::<_, rusqlite::Error>(link_endpoints::effective(&own, &phone))
    })
    .and_then(Result::ok)
    .unwrap_or_default()
}

/// Serve an offer from a pinned browser. `prepare` does the disk and network
/// work an answer needs, and runs only once the offer's browser is pinned.
pub(crate) fn accept_offer_with<G: Gate>(
    offer: &str,
    gate: Arc<G>,
    prepare: impl FnOnce() -> Result<(DtlsCert, Vec<IpAddr>, Option<super::stun::Stun>), Refusal>,
) -> Result<String, Refusal> {
    peer::check_pinned(offer, gate.as_ref())?;
    let fingerprint = serde_json::from_str::<serde_json::Value>(offer)
        .ok()
        .and_then(|value| value.get("sdp")?.as_str().map(peer::offered_fingerprint))
        .flatten();
    let _setup = fingerprint.as_deref().map(SetupGuard::begin).transpose()?;
    let (cert, addresses, stun) = prepare()?;
    let (answer, served) = peer::accept(offer, cert, &addresses, gate, stun)?;
    let replaced: Vec<Peer> = {
        let mut peers = PEERS.lock_recover();
        peers.retain(|(_, peer)| !peer.is_finished());
        let (old, keeping) =
            std::mem::take(&mut *peers)
                .into_iter()
                .partition(|(presented, peer)| {
                    fingerprint.is_some() && *presented == fingerprint && peer.is_pending()
                });
        *peers = keeping;
        peers.push((fingerprint, served));
        old.into_iter().map(|(_, peer)| peer).collect()
    };
    for peer in replaced {
        peer.stop(DisconnectReason::Disconnected);
    }
    Ok(answer)
}

/// The rooms the phone waits in while open, one for each linked browser that
/// is not set to connect only directly.
///
/// Links that have lapsed are removed first, and any connection of one is
/// ended as an unlink ends it, so a lapsed browser has no room and no
/// connection.
pub fn linked_rooms() -> Result<Vec<String>, String> {
    sweep_lapsed()?;
    let now = now();
    let browsers = read_pool::with_read_conn(|conn| linked_devices::relay_room_keys(conn, now))
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    if browsers.is_empty() {
        return Ok(Vec::new());
    }
    Ok(rooms_for(&browsers, &public_certificate()?))
}

/// The rooms of [`linked_rooms`] whose own device holds a connection to the
/// listener now, so the phone need not wait in them. A connection that met
/// in a room on the relay names none, and nor does a link with no room.
pub fn rooms_connected_directly() -> Result<Vec<String>, String> {
    let direct: Vec<String> = CONNECTED
        .lock_recover()
        .iter()
        .filter(|up| up.live.route == super::Route::Direct.word())
        .map(|up| up.fingerprint.clone())
        .collect();
    if direct.is_empty() {
        return Ok(Vec::new());
    }
    let now = now();
    let browsers = read_pool::with_read_conn(|conn| linked_devices::relay_room_keys(conn, now))
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    let held: Vec<_> = browsers
        .into_iter()
        .filter(|(browser, _)| direct.contains(browser))
        .collect();
    if held.is_empty() {
        return Ok(Vec::new());
    }
    Ok(rooms_for(&held, &public_certificate()?))
}

/// Keep whether the link `id` is reached only at the phone's address, as the
/// athlete chose it on the phone. False when no such link exists.
pub fn set_link_only_direct(id: &str, only_direct: bool) -> Result<bool, String> {
    settings_conn::with_settings_conn(|conn| match linked_devices::fingerprint_of(conn, id)? {
        Some(fingerprint) => linked_devices::set_only_direct(conn, &fingerprint, only_direct),
        None => Ok(false),
    })
    .ok_or("engine not initialised")?
    .map_err(|error| error.to_string())
}

/// Remove every link that has lapsed and end its connection with
/// [`DisconnectReason::Removed`], as [`unlink`] does. Returns the fingerprints
/// removed.
pub fn sweep_lapsed() -> Result<Vec<String>, String> {
    let now = now();
    let removed =
        settings_conn::with_settings_conn(|conn| linked_devices::remove_lapsed(conn, now))
            .ok_or("engine not initialised")?
            .map_err(|error| error.to_string())?;
    for fingerprint in &removed {
        forget(fingerprint);
        disconnect(Some(fingerprint), DisconnectReason::Removed);
    }
    if !removed.is_empty() {
        super::wake_registry::kick();
    }
    Ok(removed)
}

/// The room of each pinned browser that holds a pairing secret, for the phone
/// whose certificate is `certificate`. The one place the phone's side of a room is derived, from the
/// same certificate every answer presents. A browser with no secret has no room,
/// so it must pair again.
fn rooms_for(browsers: &[(String, Option<Vec<u8>>)], certificate: &[u8]) -> Vec<String> {
    let phone = pairing::fingerprint_of(certificate);
    browsers
        .iter()
        .filter_map(|(browser, secret)| {
            let secret = secret.as_ref()?;
            Some(pairing::room_for(secret, browser, &phone))
        })
        .collect()
}

/// What the phone registers with the link relay for one live link: the id
/// that names it, the key a wake proof is made under and when the link lapses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Wake {
    pub id: String,
    pub key: [u8; 32],
    /// Unix seconds at which the link lapses unless renewed.
    pub expires_at: i64,
}

/// A live link's room, wake and the browser's name, derived together so the
/// phone's side of all three comes from one place. A browser with no secret
/// has none.
pub(super) fn derive_links(
    browsers: &[linked_devices::LiveBrowser],
    certificate: &[u8],
) -> Vec<(String, Wake, String)> {
    let phone = pairing::fingerprint_of(certificate);
    browsers
        .iter()
        .filter_map(|live| {
            let (browser, renewed_at) = (&live.fingerprint, live.renewed_at);
            let secret = live.secret.as_ref().filter(|_| !live.once)?;
            let wake = Wake {
                id: pairing::wake_id(secret, browser, &phone),
                key: pairing::wake_key(secret, browser, &phone),
                expires_at: renewed_at.saturating_add(pairing::LINK_TTL_SECS),
            };
            Some((
                pairing::room_for(secret, browser, &phone),
                wake,
                live.name.clone(),
            ))
        })
        .collect()
}

/// The direct credentials of each pinned browser that holds a secret, for the
/// phone whose fingerprint is `phone`: the same set [`rooms_for`] gives rooms,
/// each under the credentials of every day the phone answers on UTC `today`.
fn direct_for(browsers: &[(String, Option<Vec<u8>>)], phone: &str, today: i64) -> Vec<DirectLink> {
    browsers
        .iter()
        .filter_map(|(browser, secret)| Some((browser, secret.as_ref()?)))
        .flat_map(|(browser, secret)| {
            pairing::direct_credentials_answered(secret, browser, phone, today).map(|credentials| {
                DirectLink {
                    client: browser.clone(),
                    credentials,
                    presented: None,
                }
            })
        })
        .collect()
}

fn live_links() -> Result<Vec<(String, Wake, String)>, String> {
    sweep_lapsed()?;
    let now = now();
    let browsers = read_pool::with_read_conn(|conn| linked_devices::live_secrets(conn, now))
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    if browsers.is_empty() {
        return Ok(Vec::new());
    }
    Ok(derive_links(&browsers, &public_certificate()?))
}

/// The wake of every live link that holds a pairing secret.
pub fn wakes() -> Result<Vec<Wake>, String> {
    Ok(live_links()?.into_iter().map(|(_, wake, _)| wake).collect())
}

/// The room of the live link whose wake id is `id`, none for an id no live
/// link derives. Every id is compared in constant time.
pub fn wake_room(id: &str) -> Result<Option<String>, String> {
    Ok(wake_link(id)?.map(|(room, _)| room))
}

/// The name of the linked browser whose wake id is `id`, none for an id no
/// live link derives.
pub fn wake_name(id: &str) -> Result<Option<String>, String> {
    Ok(wake_link(id)?.map(|(_, name)| name))
}

/// The room and the browser's name of the live link whose wake id is `id`.
/// Every id is compared in constant time.
fn wake_link(id: &str) -> Result<Option<(String, String)>, String> {
    use subtle::ConstantTimeEq;
    let mut found = None;
    for (room, wake, name) in live_links()? {
        if bool::from(wake.id.as_bytes().ct_eq(id.as_bytes())) {
            found = Some((room, name));
        }
    }
    Ok(found)
}

/// The links a check at the direct listener may name, read from the library
/// each time so an unlinked or lapsed browser is a stranger at once, and the
/// client of the pairing open now, so a first pairing needs no relay.
struct EngineLinks {
    phone: String,
}

impl DirectLinks for EngineLinks {
    fn live(&self) -> Vec<DirectLink> {
        let now = now();
        let mut links = read_pool::with_read_conn(|conn| linked_devices::room_keys(conn, now))
            .and_then(Result::ok)
            .map(|browsers| direct_for(&browsers, &self.phone, pairing::utc_day(now)))
            .unwrap_or_default();
        links.extend(
            PAIRING
                .lock_recover()
                .as_ref()
                .and_then(|pairing| pairing.direct_link(now)),
        );
        links
    }
}

/// The private names the phone answers: each live link's for the days it
/// answers, and the open pairing's, read from the library each time as the
/// links a check may name are.
impl LocalNames for EngineLinks {
    fn names(&self) -> Vec<String> {
        let now = now();
        let today = pairing::utc_day(now);
        let mut names: Vec<String> =
            read_pool::with_read_conn(|conn| linked_devices::room_keys(conn, now))
                .and_then(Result::ok)
                .unwrap_or_default()
                .iter()
                .filter_map(|(browser, secret)| Some((browser, secret.as_ref()?)))
                .flat_map(|(browser, secret)| {
                    pairing::link_hosts(secret, browser, &self.phone, today)
                })
                .collect();
        names.extend(
            PAIRING
                .lock_recover()
                .as_ref()
                .and_then(|pairing| pairing.private_name(now)),
        );
        names
    }
}

/// Open or close the direct listeners. Open binds one UDP socket to each of
/// this phone's usable addresses, and returns the one on the address that
/// routes to the internet. They open only while the app is in front, and a
/// call that finds them open at the same addresses changes nothing, so the app
/// may call it on every poll. An address the phone no longer has closes its
/// listener, ending the connections that one carried, and a new address opens
/// one. Closed ends every connection they carried and returns nothing.
pub fn direct_listen(open: bool) -> Option<SocketAddr> {
    direct_listen_on(open, local_addresses)
}

/// The setting that switches the direct listener, and the value that turns it
/// off. Unset reads as on, so an athlete who never chose has it.
const DIRECT_SETTING: &str = "link_direct";
const DIRECT_OFF: &str = "0";

/// Whether the direct listener has a reason to be open: the setting is not
/// off, and a link is live or a pairing is pending. Read from the library on
/// each call, so a link added or lapsed and a pairing started or ended change
/// the answer at the next call.
fn direct_wanted() -> bool {
    let off = read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(conn, DIRECT_SETTING)
    })
    .and_then(Result::ok)
    .flatten()
    .is_some_and(|value| value == DIRECT_OFF);
    if off {
        return false;
    }
    let Ok(cert) = certificate() else {
        return false;
    };
    let links = EngineLinks {
        phone: pairing::fingerprint_of(&cert.certificate),
    };
    !links.live().is_empty()
}

/// [`direct_listen`] with the addresses to bind given.
pub fn direct_listen_on(
    open: bool,
    addresses: impl FnOnce() -> Result<Vec<IpAddr>, String>,
) -> Option<SocketAddr> {
    let _calls = DIRECT_CALLS.lock_recover();
    let in_front = IN_FRONT.load(Ordering::Acquire);
    let wanted = if open && in_front && direct_wanted() {
        addresses().unwrap_or_default()
    } else {
        Vec::new()
    };
    if wanted.is_empty() {
        // A lost network is no one's choice either.
        close_direct(if !open {
            Some(DisconnectReason::SwitchedOff)
        } else if !in_front {
            Some(DisconnectReason::Background)
        } else if !direct_wanted() {
            Some(DisconnectReason::SwitchedOff)
        } else {
            None
        });
        return None;
    }
    let (gone, kept): (Vec<_>, Vec<_>) = {
        let mut held = DIRECT.lock_recover();
        let gone = held
            .extract_if(.., |listener| !wanted.contains(&listener.address().ip()))
            .collect();
        (gone, held.iter().map(Listener::address).collect())
    };
    // A moved or lost address is no one's choice to end a connection, so it
    // says nothing and the client dials again.
    for listener in gone {
        listener.close_silently();
    }
    let mut missing: Vec<IpAddr> = wanted
        .iter()
        .filter(|ip| !kept.iter().any(|at| at.ip() == **ip))
        .copied()
        .collect();
    if kept.is_empty() {
        // A listener that opens from nothing draws the salt its announcement
        // carries. Without one, nothing opens.
        match announce_salt() {
            Some(salt) => *ANNOUNCE_SALT.lock_recover() = Some(salt),
            None => missing.clear(),
        }
    }
    if !missing.is_empty()
        && let Ok(cert) = certificate()
    {
        open_listeners(&missing, kept.first().map(SocketAddr::port), &cert);
    }
    let bound = {
        let mut held = DIRECT.lock_recover();
        held.sort_by_key(|listener| wanted.iter().position(|ip| *ip == listener.address().ip()));
        held.iter().map(Listener::address).collect::<Vec<_>>()
    };
    let first = bound.first().copied();
    sync_names(&bound);
    super::protocol::set_direct_addresses(bound);
    if !IN_FRONT.load(Ordering::Acquire) {
        // The app left the foreground while the sockets were being opened.
        close_direct(Some(DisconnectReason::Background));
        return None;
    }
    first
}

/// A fresh salt for an opening of the direct listeners, or None when the system
/// will not draw one.
fn announce_salt() -> Option<[u8; veloq_link::discovery::SALT_BYTES]> {
    let mut salt = [0; veloq_link::discovery::SALT_BYTES];
    getrandom::fill(&mut salt).ok()?;
    Some(salt)
}

/// Open a listener on each of `missing` that can be bound, on the port
/// `beside` when it is free there, else the one the first of them takes.
fn open_listeners(missing: &[IpAddr], mut beside: Option<u16>, cert: &DtlsCert) {
    let links = Arc::new(EngineLinks {
        phone: pairing::fingerprint_of(&cert.certificate),
    });
    for ip in missing {
        let Ok(listener) = Listener::open(
            *ip,
            beside,
            cert.clone(),
            Arc::new(EngineGate),
            links.clone(),
            peer::SETUP_LIMIT,
        ) else {
            continue;
        };
        beside = beside.or(Some(listener.address().port()));
        DIRECT.lock_recover().push(listener);
    }
}

/// Keep the name responder open on the interfaces of the listeners `bound`,
/// opening it again when they changed, and announce a pairing scanned before
/// it opened. On Apple platforms the system's own responder answers the
/// names, since an app there may not hold a multicast socket of its own. A
/// responder that cannot be opened leaves the listeners as they are.
fn sync_names(bound: &[SocketAddr]) {
    if cfg!(target_vendor = "apple") {
        return;
    }
    let interfaces = super::local_name::interfaces_of(bound);
    {
        let mut names = NAMES.lock_recover();
        let current = names
            .as_ref()
            .is_some_and(|responder| responder.interfaces() == interfaces.as_slice());
        if !current {
            names.take();
            if interfaces.is_empty() {
                return;
            }
            let Ok(cert) = certificate() else {
                return;
            };
            let links = Arc::new(EngineLinks {
                phone: pairing::fingerprint_of(&cert.certificate),
            });
            *names = Responder::open(super::local_name::wanted_port(), interfaces, links).ok();
        }
    }
    announce_pairing();
}

/// The port the name responder is bound to, while it is open.
#[cfg(test)]
pub(crate) fn name_responder_port() -> Option<u16> {
    NAMES.lock_recover().as_ref().map(Responder::port)
}

/// Where the direct listener is open, while it is: the address that routes to
/// the internet when the phone has several.
pub fn direct_address() -> Option<SocketAddr> {
    DIRECT.lock_recover().first().map(Listener::address)
}

/// Every address a direct listener is open on, in the order the system listed
/// them. Empty while the listener is closed, so none is shown that does not
/// answer.
pub fn direct_addresses() -> Vec<SocketAddr> {
    DIRECT
        .lock_recover()
        .iter()
        .map(Listener::address)
        .collect()
}

/// Whether the system refused a send from an open direct listener, which is
/// what a denied local network permission looks like where the platform says so.
pub fn direct_refused() -> bool {
    DIRECT.lock_recover().iter().any(Listener::refused)
}

/// What the phone announces on the local network while the direct listener is
/// open: the listener's port, the salt drawn when it opened and the phone's
/// fingerprint tag under that salt, nothing else. None while it is closed, so
/// nothing is announced that no listener answers.
pub fn direct_announcement() -> Option<veloq_link::discovery::Announcement> {
    let port = direct_address()?.port();
    let cert = certificate().ok()?;
    let salt = (*ANNOUNCE_SALT.lock_recover())?;
    Some(veloq_link::discovery::announcement(
        &pairing::fingerprint_of(&cert.certificate),
        port,
        &salt,
    ))
}

/// The private names the phone answers while the direct listener is open,
/// each with the address of every IPv4 listener, which is where the name
/// resolves. Apple's system responder answers for these in place of the
/// engine's own, so the app registers exactly this list. Empty while the
/// listener is closed, so no name outlives the listener that answers it.
pub fn direct_names() -> Vec<(String, IpAddr)> {
    let addresses: Vec<IpAddr> = DIRECT
        .lock_recover()
        .iter()
        .map(|listener| listener.address().ip())
        .filter(IpAddr::is_ipv4)
        .collect();
    if addresses.is_empty() {
        return Vec::new();
    }
    let Ok(cert) = certificate() else {
        return Vec::new();
    };
    let links = EngineLinks {
        phone: pairing::fingerprint_of(&cert.certificate),
    };
    let mut listed: Vec<(String, IpAddr)> = links
        .names()
        .into_iter()
        .flat_map(|name| {
            addresses
                .iter()
                .map(move |address| (name.clone(), *address))
        })
        .collect();
    listed.sort();
    listed.dedup();
    listed
}

/// Close every direct listener, telling every client they carried `reason`,
/// when there is one. The ports are free when this returns.
fn close_direct(reason: Option<DisconnectReason>) {
    NAMES.lock_recover().take();
    let held = std::mem::take(&mut *DIRECT.lock_recover());
    super::protocol::set_direct_addresses(Vec::new());
    for listener in held {
        match reason {
            Some(reason) => listener.close(reason),
            None => listener.close_silently(),
        }
    }
}

/// End every connection, or only those of one fingerprint, telling each
/// browser why first.
pub fn disconnect(fingerprint: Option<&str>, reason: DisconnectReason) {
    let ending: Vec<Peer> = {
        let mut peers = PEERS.lock_recover();
        let (ending, keeping) =
            std::mem::take(&mut *peers)
                .into_iter()
                .partition(|(presented, _)| {
                    fingerprint.is_none() || presented.as_deref() == fingerprint
                });
        *peers = keeping;
        ending.into_iter().map(|(_, peer)| peer).collect()
    };
    for peer in ending {
        peer.stop(reason);
    }
    if fingerprint.is_none() {
        close_direct(Some(reason));
        return;
    }
    let direct: Vec<Peer> = DIRECT
        .lock_recover()
        .iter()
        .flat_map(|listener| listener.take(fingerprint))
        .collect();
    for peer in direct {
        peer.stop(reason);
    }
}

/// End the one connection `id`, keeping the device's link and any other
/// connection it holds. Returns whether a connection had that id.
pub fn disconnect_connection(id: u32) -> bool {
    let held = {
        let mut peers = PEERS.lock_recover();
        peers
            .iter()
            .position(|(_, peer)| peer.id() == id)
            .map(|at| peers.remove(at).1)
    };
    let held = held.or_else(|| {
        DIRECT
            .lock_recover()
            .iter()
            .find_map(|listener| listener.take_connection(id))
    });
    let found = held.is_some();
    if let Some(peer) = held {
        peer.stop(DisconnectReason::Disconnected);
    }
    found
}

/// A client that is connected now.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiConnectedClient")]
pub struct ConnectedClient {
    /// The name it is listed under, empty while it has no link to name it.
    pub name: String,
    /// `browser` or `computer`, empty while it has no link to say.
    pub kind: String,
}

/// Who is connected now, each client once however many connections it holds,
/// in the order they came up.
pub fn connected_clients() -> Vec<ConnectedClient> {
    let mut fingerprints: Vec<String> = Vec::new();
    for (fingerprint, _) in connections() {
        if !fingerprints.contains(&fingerprint) {
            fingerprints.push(fingerprint);
        }
    }
    if fingerprints.is_empty() {
        return Vec::new();
    }
    let named = read_pool::with_read_conn(|conn| {
        fingerprints
            .iter()
            .map(|fingerprint| linked_devices::name_and_kind_of(conn, fingerprint))
            .collect::<rusqlite::Result<Vec<_>>>()
    })
    .and_then(Result::ok)
    .unwrap_or_default();
    let mut named = named.into_iter();
    fingerprints
        .iter()
        .map(|_| {
            let (name, kind) = named.next().flatten().unwrap_or_default();
            ConnectedClient { name, kind }
        })
        .collect()
}

/// How long after a linked device last wrote an import spool or asked about,
/// built or read an export the phone still counts a transfer as under way.
/// It covers the page's retry backoff of at most 30 s and a relay rejoin.
pub const TRANSFER_GRACE: std::time::Duration = std::time::Duration::from_secs(120);

/// When a linked device last touched an import or export spool.
#[derive(Default)]
pub struct Activity {
    touched: Option<std::time::Instant>,
}

impl Activity {
    pub const fn new() -> Self {
        Self { touched: None }
    }

    pub fn touch_at(&mut self, now: std::time::Instant) {
        self.touched = Some(now);
    }

    /// Whether the last touch is no older than [`TRANSFER_GRACE`] at `now`.
    pub fn within_grace(&self, now: std::time::Instant) -> bool {
        self.touched
            .is_some_and(|at| now.saturating_duration_since(at) <= TRANSFER_GRACE)
    }
}

static TRANSFERS: Mutex<Activity> = Mutex::new(Activity::new());

/// Record that a linked device's import or export was just used.
pub(super) fn touch_transfer() {
    TRANSFERS.lock_recover().touch_at(std::time::Instant::now());
}

/// Whether a transfer is under way: the import job is running, or a linked
/// device used an import or export spool within [`TRANSFER_GRACE`]. A dropped
/// link does not end it, because the page resumes where it stopped.
pub fn transfer_under_way() -> bool {
    use crate::net::import::State;
    TRANSFERS
        .lock_recover()
        .within_grace(std::time::Instant::now())
        || crate::net::import::progress_now().state == State::Running
}

/// Every connection that is up, with the Unix seconds it came up.
pub fn connections() -> Vec<(String, i64)> {
    CONNECTED
        .lock_recover()
        .iter()
        .map(|up| (up.fingerprint.clone(), up.live.since as i64))
        .collect()
}

/// Every connection that is up, each under the fingerprint it presented, in
/// the order they came up.
pub fn live_connections() -> Vec<(String, LiveConnection)> {
    CONNECTED
        .lock_recover()
        .iter()
        .map(|up| (up.fingerprint.clone(), up.live.clone()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    /// Scenario: an offer arrived sealed, so its connection is served through
    /// the opened wrapper. Expected behaviour: a request that waits on the
    /// phone's app still runs on a thread of its own, as it does unsealed.
    #[test]
    fn an_opened_gate_forwards_the_wait_on_the_phone() {
        struct Waiting;
        impl Gate for Waiting {
            fn is_pinned(&self, _: &str) -> bool {
                true
            }
            fn answer(&self, _: &str, _: &str, _: &str) -> String {
                String::new()
            }
            fn waits_on_phone(&self, request: &str) -> bool {
                request.contains("waits")
            }
            fn connected(
                &self,
                _: u32,
                _: &str,
                _: Option<SocketAddr>,
                _: SocketAddr,
                _: crate::remote::Route,
            ) {
            }
            fn disconnected(&self, _: u32, _: &str, _: Option<DisconnectReason>) {}
            fn changed(&self) -> Option<u64> {
                None
            }
            fn revision(&self) -> Option<u64> {
                None
            }
            fn frame(&self, _: &str, _: &[u8]) {}
        }
        let opened = Opened(Arc::new(Waiting));
        assert!(opened.waits_on_phone("waits"));
        assert!(!opened.waits_on_phone("reads"));
    }

    const SETUP_BROWSER: &str = "sha-256 AA:AA";
    const SETUP_PHONE: &str = "sha-256 BB:BB";

    fn setup_offer(fingerprint: &str) -> String {
        serde_json::json!({
            "type": "offer",
            "sdp": format!("v=0\r\na=fingerprint:{fingerprint}\r\n"),
        })
        .to_string()
    }

    type RoomKeys = Vec<(String, Option<Vec<u8>>)>;

    fn setup_pair() -> (RoomKeys, String) {
        let secret = vec![9u8; 32];
        let room = pairing::room_for(&secret, SETUP_BROWSER, SETUP_PHONE);
        (vec![(SETUP_BROWSER.to_string(), Some(secret))], room)
    }

    fn browser_seal(body: &str, nonce: u8) -> String {
        let key = setup::setup_key(
            &[9u8; 32],
            SETUP_BROWSER,
            SETUP_PHONE,
            setup::Sender::Browser,
        );
        setup::seal(&key, "offer", body, 1_000, [nonce; setup::NONCE_LEN])
    }

    #[test]
    fn a_sealed_offer_opens_once_in_its_pairs_room_and_names_the_answer_key() {
        let (browsers, room) = setup_pair();
        let seen = Mutex::new(Vec::new());
        let carried = browser_seal(&setup_offer(SETUP_BROWSER), 1);
        let opened = open_setup(&browsers, SETUP_PHONE, &room, &carried, 1_010, &seen).unwrap();
        assert_eq!(opened.offer, setup_offer(SETUP_BROWSER));
        assert_eq!(
            opened.answer_key,
            setup::setup_key(&[9u8; 32], SETUP_BROWSER, SETUP_PHONE, setup::Sender::Phone)
        );
        assert!(matches!(
            open_setup(&browsers, SETUP_PHONE, &room, &carried, 1_010, &seen),
            Err(Refusal::Malformed(_))
        ));
    }

    #[test]
    fn a_sealed_offer_is_refused_in_another_room_under_the_phones_key_or_naming_another_browser() {
        let (browsers, room) = setup_pair();
        let seen = Mutex::new(Vec::new());
        let carried = browser_seal(&setup_offer(SETUP_BROWSER), 2);
        assert!(matches!(
            open_setup(&browsers, SETUP_PHONE, "other-room", &carried, 1_000, &seen),
            Err(Refusal::NotPinned)
        ));
        let phone_key =
            setup::setup_key(&[9u8; 32], SETUP_BROWSER, SETUP_PHONE, setup::Sender::Phone);
        let wrong_direction = setup::seal(
            &phone_key,
            "offer",
            &setup_offer(SETUP_BROWSER),
            1_000,
            [3; setup::NONCE_LEN],
        );
        assert!(matches!(
            open_setup(
                &browsers,
                SETUP_PHONE,
                &room,
                &wrong_direction,
                1_000,
                &seen
            ),
            Err(Refusal::Malformed(_))
        ));
        let other = browser_seal(&setup_offer("sha-256 CC:CC"), 4);
        assert!(matches!(
            open_setup(&browsers, SETUP_PHONE, &room, &other, 1_000, &seen),
            Err(Refusal::NotPinned)
        ));
        let late = browser_seal(&setup_offer(SETUP_BROWSER), 5);
        assert!(matches!(
            open_setup(
                &browsers,
                SETUP_PHONE,
                &room,
                &late,
                1_000 + setup::WINDOW_SECS + 1,
                &seen
            ),
            Err(Refusal::Malformed(_))
        ));
    }

    #[test]
    fn only_a_linked_browser_holding_a_room_secret_must_set_up_sealed() {
        let browsers = vec![
            ("sha-256 AA:AA".to_string(), Some(vec![1u8; 32])),
            ("sha-256 BB:BB".to_string(), None),
        ];
        assert!(holds_secret(&browsers, "sha-256 AA:AA"));
        assert!(!holds_secret(&browsers, "sha-256 BB:BB"));
        assert!(!holds_secret(&browsers, "sha-256 CC:CC"));
    }

    #[test]
    fn a_plain_offer_for_a_linked_pair_is_refused_through_accept_offer() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("sealed-required.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        crate::remote::install_crypto();
        let cert = str0m::crypto::from_feature_flags()
            .dtls_provider
            .generate_certificate()
            .unwrap();
        let mut rtc = str0m::RtcConfig::new()
            .set_dtls_cert(cert)
            .build(Instant::now());
        let mut change = rtc.sdp_api();
        change.add_channel("library".into());
        let (offer, _pending) = change.apply().unwrap();
        let shown = rtc.direct_api().local_dtls_fingerprint().to_string();
        let browser = pairing::spelled(&shown).unwrap();
        let offer = serde_json::to_string(&offer).unwrap();
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Laptop", &browser, Some(&[9; 32]), now()).unwrap();
        })
        .unwrap();
        assert_eq!(
            accept_offer("any-room", &offer).err(),
            Some(Refusal::NotSealed)
        );
    }

    #[test]
    fn a_transfer_lasts_the_grace_period_after_the_last_touch_with_no_client() {
        let mut activity = Activity::new();
        let start = Instant::now();
        assert!(!activity.within_grace(start));
        activity.touch_at(start);
        assert!(activity.within_grace(start));
        assert!(activity.within_grace(start + Duration::from_secs(119)));
        assert!(!activity.within_grace(start + Duration::from_secs(121)));
        activity.touch_at(start + Duration::from_secs(121));
        assert!(activity.within_grace(start + Duration::from_secs(200)));
    }

    #[test]
    fn an_import_frame_or_an_export_ask_marks_a_transfer_under_way() {
        let _ = crate::remote::import::frame("device-a", &[0]);
        assert!(transfer_under_way());
    }

    #[test]
    fn a_pasted_key_waits_for_the_phone_and_the_page_hears_only_the_status() {
        let _serial = crate::test_globals::serial_global_state();
        let key = "tkn-9876543210-zyxwvu";
        let request = serde_json::json!({
            "id": 4, "method": "garmin.connectKey", "params": { "key": key }
        });
        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        set_in_front(true);
        let page = std::thread::spawn(move || {
            phone_answer(
                "sha-256 AA:AA",
                &request,
                crate::remote::phone_ask::Kind::ConnectKey,
            )
        });
        let shown = loop {
            if let Some(shown) = crate::remote::phone_ask::request() {
                break shown;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        };
        assert_eq!(shown.kind, "connectKey");
        assert_eq!(
            crate::remote::phone_ask::take_secret(shown.id).as_deref(),
            Some(key)
        );
        crate::remote::phone_ask::answer(
            shown.id,
            crate::remote::phone_ask::FfiLinkGarminAnswer {
                status: "connected".to_owned(),
                account: Some("Sam R".to_owned()),
                pull: None,
                removal: None,
                replaced: None,
            },
        );
        let reply = page.join().expect("the page's ask ends");
        set_in_front(was_in_front);
        let reply: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(reply["id"], 4);
        assert_eq!(reply["result"]["status"], "connected");
        assert!(!reply.to_string().contains(key));
    }

    /// Scenario: a linked computer asks to connect or disconnect Garmin and the phone answers
    /// with each status the app can give.
    /// Expected behaviour: the computer's changes list one line only when the answer says the
    /// change was made, and a state the phone could not read lists nothing.
    #[test]
    fn a_garmin_ask_is_listed_only_when_the_answer_says_it_changed_something() {
        use crate::remote::phone_ask::{FfiLinkGarminAnswer, Kind};
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("garmin-log.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (browser, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let device = link_by_pairing(browser, phone, 12);
        let written = || {
            crate::error::with_engine(|engine| {
                linked_devices::recent_writes(&engine.db, &device, 500)
                    .unwrap()
                    .len()
            })
            .unwrap()
        };
        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        set_in_front(true);
        let answered = |kind: Kind, method: &str, status: &str| {
            let before = written();
            let request = serde_json::json!({
                "id": 4, "method": method, "params": { "key": "tkn-9876543210-zyxwvu" }
            });
            let page = std::thread::spawn(move || phone_answer(browser, &request, kind));
            let shown = loop {
                if let Some(shown) = crate::remote::phone_ask::request() {
                    break shown;
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            };
            crate::remote::phone_ask::take_secret(shown.id);
            crate::remote::phone_ask::answer(
                shown.id,
                FfiLinkGarminAnswer {
                    status: status.to_owned(),
                    account: None,
                    pull: None,
                    removal: None,
                    replaced: None,
                },
            );
            page.join().expect("the page's ask ends");
            written() - before
        };
        let connects = [
            ("connected", 1),
            ("refused", 0),
            ("rejected", 0),
            ("malformed", 0),
            ("unreachable", 0),
            ("noActivityAccess", 0),
            ("notKept", 0),
        ];
        let disconnects = [
            ("off", 1),
            ("keyNeeded", 1),
            ("connected", 0),
            ("unread", 0),
        ];
        let mut wrong = Vec::new();
        for (status, lines) in connects {
            let got = answered(Kind::ConnectKey, "garmin.connectKey", status);
            if got != lines {
                wrong.push(format!(
                    "connect answered {status} wrote {got}, wants {lines}"
                ));
            }
        }
        for (status, lines) in disconnects {
            let got = answered(Kind::Disconnect, "garmin.disconnect", status);
            if got != lines {
                wrong.push(format!(
                    "disconnect answered {status} wrote {got}, wants {lines}"
                ));
            }
        }
        set_in_front(was_in_front);
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[test]
    fn a_key_sent_while_the_phone_is_locked_waits_for_nothing_and_is_not_kept() {
        let _serial = crate::test_globals::serial_global_state();
        let key = "tkn-1111111111-aaaaaa";
        let request = serde_json::json!({
            "id": 5, "method": "garmin.connectKey", "params": { "key": key }
        });
        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        set_in_front(false);
        let reply = phone_answer(
            "sha-256 AA:AA",
            &request,
            crate::remote::phone_ask::Kind::ConnectKey,
        );
        set_in_front(was_in_front);
        let reply: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(reply["error"], PHONE_LOCKED);
        assert_eq!(crate::remote::phone_ask::request(), None);
        assert!(!reply.to_string().contains(key));
    }

    #[test]
    fn a_malformed_key_ask_fails_without_repeating_what_was_sent() {
        let _serial = crate::test_globals::serial_global_state();
        let request = serde_json::json!({
            "id": 6, "method": "garmin.connectKey", "params": { "key": 7, "extra": "tkn-2222" }
        });
        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        set_in_front(true);
        let reply = phone_answer(
            "sha-256 AA:AA",
            &request,
            crate::remote::phone_ask::Kind::ConnectKey,
        );
        set_in_front(was_in_front);
        assert!(reply.contains("bad params"));
        assert!(!reply.contains("tkn-2222"));
        assert_eq!(crate::remote::phone_ask::request(), None);
    }

    #[test]
    fn ending_one_fingerprint_leaves_another_connection_up() {
        let _serial = crate::test_globals::serial_global_state();
        let (a, b) = ("sha-256 AA:AA", "sha-256 BB:BB");
        {
            let mut peers = PEERS.lock_recover();
            peers.clear();
            peers.push((Some(a.to_owned()), Peer::idle()));
            peers.push((Some(b.to_owned()), Peer::idle()));
        }

        disconnect(Some("sha-256 CC:CC"), DisconnectReason::Disconnected);
        assert_eq!(
            PEERS.lock_recover().len(),
            2,
            "an unknown fingerprint ends nothing"
        );

        disconnect(Some(a), DisconnectReason::Disconnected);
        let mut peers = PEERS.lock_recover();
        let left: Vec<_> = peers.iter().map(|(f, _)| f.clone()).collect();
        assert_eq!(left, vec![Some(b.to_owned())]);
        assert!(!peers[0].1.is_finished(), "the other peer is still up");
        for (_, peer) in std::mem::take(&mut *peers) {
            peer.stop(DisconnectReason::Disconnected);
        }
    }

    #[test]
    fn disconnecting_a_device_by_id_ends_only_its_connection_and_keeps_its_link() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("disconnect.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (a, b) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let id = crate::error::with_engine(|engine| {
            let id = linked_devices::add(&engine.db, "Laptop", a, None, now()).unwrap();
            linked_devices::add(&engine.db, "Tablet", b, None, now()).unwrap();
            id
        })
        .unwrap();
        {
            let mut peers = PEERS.lock_recover();
            peers.clear();
            peers.push((Some(a.to_owned()), Peer::idle()));
            peers.push((Some(b.to_owned()), Peer::idle()));
        }

        assert!(disconnect_device(&id).unwrap());
        assert!(!disconnect_device("999").unwrap());
        assert!(!disconnect_device("not a number").unwrap());

        let mut peers = PEERS.lock_recover();
        let left: Vec<_> = peers.iter().map(|(f, _)| f.clone()).collect();
        assert_eq!(left, vec![Some(b.to_owned())]);
        assert!(!peers[0].1.is_finished());
        for (_, peer) in std::mem::take(&mut *peers) {
            peer.stop(DisconnectReason::Disconnected);
        }
        drop(peers);
        let still_linked = crate::error::with_engine(|engine| {
            linked_devices::is_pinned(&engine.db, a, now()).unwrap()
        })
        .unwrap();
        assert!(still_linked);
    }

    #[test]
    fn a_lapsed_link_is_swept_and_its_open_connection_ended_as_removed() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("lapse.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (old, recent) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let lifetime = veloq_link::pairing::LINK_TTL_SECS;
        crate::error::with_engine(|engine| {
            let lapsed = now() - lifetime - 1;
            linked_devices::add(&engine.db, "Laptop", old, Some(b"one"), lapsed).unwrap();
            linked_devices::add(&engine.db, "Tablet", recent, Some(b"two"), now()).unwrap();
            for (item, gone_at) in [
                ("stale-mark", now() - lifetime - 3_600),
                ("recent-mark", now() - lifetime + 3_600),
            ] {
                engine
                    .db
                    .execute(
                        "INSERT INTO link_marks (domain, item, revision, gone, gone_at)
                         VALUES ('activities', ?1, 1, 1, ?2)",
                        rusqlite::params![item, gone_at],
                    )
                    .unwrap();
            }
        })
        .unwrap();
        let (up, up_reason) = Peer::idle_observed();
        {
            let mut peers = PEERS.lock_recover();
            peers.clear();
            peers.push((Some(old.to_owned()), up));
            peers.push((Some(recent.to_owned()), Peer::idle()));
        }

        assert!(!EngineGate.is_pinned(old), "a lapsed link is not pinned");
        assert_eq!(
            linked_rooms().unwrap().len(),
            1,
            "only the live link has a room"
        );
        let marks = crate::error::with_engine(|engine| {
            engine
                .db
                .prepare("SELECT item FROM link_marks WHERE gone = 1 ORDER BY item")
                .unwrap()
                .query_map([], |row| row.get::<_, String>(0))
                .unwrap()
                .map(Result::unwrap)
                .collect::<Vec<_>>()
        })
        .unwrap();
        assert_eq!(
            marks,
            ["recent-mark"],
            "a removal mark older than the link lifetime is swept with the lapsed links"
        );

        assert_eq!(*up_reason.lock_recover(), Some(DisconnectReason::Removed));
        let mut peers = PEERS.lock_recover();
        let left: Vec<_> = peers.iter().map(|(f, _)| f.clone()).collect();
        assert_eq!(left, vec![Some(recent.to_owned())]);
        for (_, peer) in std::mem::take(&mut *peers) {
            peer.stop(DisconnectReason::Disconnected);
        }
        drop(peers);
        assert!(EngineGate.is_pinned(recent));
        let rows = crate::error::with_engine(|engine| {
            linked_devices::list(&engine.db, &[], now()).unwrap().len()
        })
        .unwrap();
        assert_eq!(rows, 1, "the lapsed row is deleted");
    }

    #[test]
    fn renaming_a_device_by_id_changes_its_name_and_only_its_name() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("rename.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (id, other) = crate::error::with_engine(|engine| {
            (
                linked_devices::add(&engine.db, "Laptop", "sha-256 AA:AA", None, now()).unwrap(),
                linked_devices::add(&engine.db, "Tablet", "sha-256 BB:BB", None, now()).unwrap(),
            )
        })
        .unwrap();

        assert!(rename_device(&id, "  Desk  ").unwrap());
        assert!(!rename_device("999", "Ghost").unwrap());
        assert!(
            !rename_device(&other, "   ").unwrap(),
            "a blank name is refused"
        );

        let names = crate::error::with_engine(|engine| {
            linked_devices::list(&engine.db, &[], now())
                .unwrap()
                .into_iter()
                .map(|d| (d.id, d.name))
                .collect::<Vec<_>>()
        })
        .unwrap();
        assert!(names.contains(&(id, "Desk".to_owned())));
        assert!(names.contains(&(other, "Tablet".to_owned())));
    }

    #[test]
    fn the_phone_fingerprint_is_the_one_its_connections_present() {
        crate::remote::install_crypto();
        let cert = str0m::crypto::from_feature_flags()
            .dtls_provider
            .generate_certificate()
            .expect("a certificate");
        let ours = pairing::fingerprint_of(&cert.certificate);
        let mut rtc = str0m::RtcConfig::new()
            .set_dtls_cert(cert)
            .build(std::time::Instant::now());
        let shown = rtc.direct_api().local_dtls_fingerprint().to_string();
        let (hash, hex) = shown.split_once(' ').expect("hash and hex");
        assert_eq!(
            ours,
            format!("{} {}", hash.to_ascii_lowercase(), hex.to_ascii_uppercase())
        );
    }

    #[test]
    fn a_browser_linked_without_a_secret_is_offered_no_room() {
        let cert = [1u8, 2, 3];
        let phone = pairing::fingerprint_of(&cert);
        let rooms = rooms_for(
            &[
                ("sha-256 AA:BB".into(), None),
                ("sha-256 CC:DD".into(), Some(vec![5; 32])),
            ],
            &cert,
        );
        assert_eq!(
            rooms,
            vec![pairing::room_for(&[5; 32], "sha-256 CC:DD", &phone)]
        );
    }

    #[test]
    fn a_link_made_for_one_sitting_has_no_wake() {
        let links = derive_links(
            &[linked_devices::LiveBrowser {
                fingerprint: "sha-256 EE:FF".into(),
                secret: Some(vec![7; 32]),
                renewed_at: 100,
                name: "Borrowed".into(),
                once: true,
            }],
            &[1u8, 2, 3],
        );
        assert!(links.is_empty());
    }

    #[test]
    fn a_wake_is_derived_with_the_room_and_only_for_a_browser_with_a_secret() {
        let cert = [1u8, 2, 3];
        let phone = pairing::fingerprint_of(&cert);
        let links = derive_links(
            &[
                linked_devices::LiveBrowser {
                    fingerprint: "sha-256 AA:BB".into(),
                    secret: None,
                    renewed_at: 100,
                    name: "One".into(),
                    once: false,
                },
                linked_devices::LiveBrowser {
                    fingerprint: "sha-256 CC:DD".into(),
                    secret: Some(vec![5; 32]),
                    renewed_at: 100,
                    name: "Two".into(),
                    once: false,
                },
            ],
            &cert,
        );
        assert_eq!(links.len(), 1);
        let (room, wake, name) = &links[0];
        assert_eq!(name, "Two");
        assert_eq!(*room, pairing::room_for(&[5; 32], "sha-256 CC:DD", &phone));
        assert_eq!(wake.id, pairing::wake_id(&[5; 32], "sha-256 CC:DD", &phone));
        assert_eq!(
            wake.key,
            pairing::wake_key(&[5; 32], "sha-256 CC:DD", &phone)
        );
        assert_eq!(wake.expires_at, 100 + pairing::LINK_TTL_SECS);
    }

    #[test]
    fn a_wake_id_names_the_room_of_a_live_link_until_it_is_removed_or_lapses() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("wake.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let phone = pairing::fingerprint_of(&certificate().unwrap().certificate);
        let live = "sha-256 AA:BB";
        let other = "sha-256 CC:DD";
        let lapsed = "sha-256 EE:FF";
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Live", live, Some(&[5; 32]), now()).unwrap();
            linked_devices::add(
                &engine.db,
                "Lapsed",
                lapsed,
                Some(&[6; 32]),
                now() - pairing::LINK_TTL_SECS - 10,
            )
            .unwrap();
        })
        .unwrap();

        let id = pairing::wake_id(&[5; 32], live, &phone);
        assert_eq!(
            wake_room(&id).unwrap(),
            Some(pairing::room_for(&[5; 32], live, &phone))
        );
        assert_eq!(wakes().unwrap().len(), 1);
        assert_eq!(
            wake_room(&pairing::wake_id(&[9; 32], live, &phone)).unwrap(),
            None
        );
        assert_eq!(
            wake_room(&pairing::wake_id(&[5; 32], other, &phone)).unwrap(),
            None
        );
        assert_eq!(
            wake_room(&pairing::wake_id(&[6; 32], lapsed, &phone)).unwrap(),
            None
        );

        crate::error::with_engine(|engine| {
            engine
                .db
                .execute("DELETE FROM linked_devices WHERE fingerprint = ?1", [live])
                .unwrap();
        })
        .unwrap();
        assert_eq!(wake_room(&id).unwrap(), None);
    }

    #[test]
    fn a_wake_id_names_the_browser_of_its_own_link_among_several() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("wake-name.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let phone = pairing::fingerprint_of(&certificate().unwrap().certificate);
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Studio", "sha-256 AA:BB", Some(&[5; 32]), now())
                .unwrap();
            linked_devices::add(&engine.db, "Laptop", "sha-256 CC:DD", Some(&[6; 32]), now())
                .unwrap();
        })
        .unwrap();

        let first = pairing::wake_id(&[5; 32], "sha-256 AA:BB", &phone);
        let second = pairing::wake_id(&[6; 32], "sha-256 CC:DD", &phone);
        assert_eq!(wake_name(&first).unwrap(), Some("Studio".to_string()));
        assert_eq!(wake_name(&second).unwrap(), Some("Laptop".to_string()));
        assert_eq!(
            wake_name(&pairing::wake_id(&[9; 32], "sha-256 AA:BB", &phone)).unwrap(),
            None
        );
    }

    /// Scenario: a method is added with a scope or a front requirement and one
    /// entry point serves it with fewer checks than the other.
    /// Expected behaviour: every method row, and a made-up raw row needing edit,
    /// is refused the same way whoever the caller is and whichever way the
    /// request arrives.
    #[test]
    fn every_method_is_refused_by_the_one_admission_for_an_unlinked_read_only_or_backgrounded_device()
     {
        use super::super::scope::{NOT_LINKED, Scope, Scopes};
        let mut rules: Vec<(String, Rule)> = super::super::protocol::METHODS
            .iter()
            .filter(|row| !row.name.starts_with("pair."))
            .map(|row| (row.name.to_owned(), rule_of(row.name)))
            .collect();
        rules.push((
            "made.up.raw".to_owned(),
            Rule {
                needed: Scope::Edit,
                front: true,
            },
        ));
        for (name, rule) in &rules {
            let full = Some(Scopes::LEGACY);
            assert_eq!(
                admission(None, true, *rule).as_deref(),
                Some(NOT_LINKED),
                "{name}"
            );
            assert_eq!(
                admission(None, false, *rule).as_deref(),
                Some(NOT_LINKED),
                "{name}"
            );
            let read_only = admission(Some(Scopes::READ_ONLY), true, *rule);
            assert_eq!(
                read_only.is_some(),
                rule.needed != Scope::Read,
                "{name}: {read_only:?}"
            );
            let backgrounded = admission(full, false, *rule);
            assert_eq!(
                backgrounded.as_deref(),
                rule.front.then_some(PHONE_LOCKED),
                "{name}"
            );
            assert_eq!(admission(full, true, *rule), None, "{name}");
        }
        let mut read_writes: Vec<&str> = super::super::protocol::METHODS
            .iter()
            .filter(|row| row.is_write() && row.scope == Scope::Read)
            .map(|row| row.name)
            .collect();
        read_writes.sort_unstable();
        assert_eq!(
            read_writes,
            [
                "export.begin",
                "export.done",
                "export.read",
                "export.status",
                "link.unlink"
            ],
            "a write that needs only read is named here on purpose"
        );
        let unlink = rule_of("link.unlink");
        assert!(!unlink.front && unlink.needed == Scope::Read);
        assert!(rule_of("export.read").front && rule_of("export.read").needed == Scope::Read);
        assert!(rule_of("garmin.connectKey").front);
        assert!(!rule_of("feed.page").front);
    }

    /// Expected behaviour: a read-only device is refused a delete method and a
    /// backgrounded phone refuses a raw reply, by `answer_bytes` as by `answer`.
    #[test]
    fn the_raw_entry_point_refuses_what_the_text_entry_point_refuses() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("raw.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        crate::error::with_engine(|engine| {
            let id =
                linked_devices::add(&engine.db, "Laptop", "sha-256 AA:BB", None, now()).unwrap();
            linked_devices::set_scope(&engine.db, &id, super::super::scope::Scopes::READ_ONLY)
                .unwrap();
        })
        .unwrap();
        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        set_in_front(true);
        for method in super::super::protocol::METHODS {
            // An unlink removes the device the next entry point is judged as.
            if method.name.starts_with("pair.") || method.name == "link.unlink" {
                continue;
            }
            let request =
                serde_json::json!({ "id": 1, "method": method.name, "params": {} }).to_string();
            for who in ["sha-256 AA:BB", "sha-256 FF:FF"] {
                let text = EngineGate.answer(who, "local", &request);
                let bytes = match EngineGate.answer_bytes(who, "local", &request) {
                    super::super::protocol::Answer::Text(text) => text,
                    super::super::protocol::Answer::Raw { .. } => continue,
                };
                let refused = |reply: &str| {
                    let reply: serde_json::Value = serde_json::from_str(reply).unwrap();
                    reply["error"].as_str().is_some_and(|error| {
                        error.starts_with("not permitted") || error == "not linked"
                    })
                };
                assert_eq!(refused(&text), refused(&bytes), "{} by {who}", method.name);
            }
        }
        set_in_front(was_in_front);
    }

    #[test]
    fn only_a_linked_browser_renames_a_section_through_the_gate() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("gate.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        crate::error::with_engine(|engine| {
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES ('s_a', 'auto', 'Climb 1', 'Ride', '[[46.2,7.3],[46.21,7.3]]',
                        400.0, 0, 1, '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                    [],
                )
                .unwrap();
            linked_devices::add(&engine.db, "Laptop", "sha-256 AA:BB", None, now()).unwrap();
        })
        .unwrap();
        let rename = r#"{"id":1,"method":"section.rename","params":{"id":"s_a","name":"Col"}}"#;
        let name = || {
            crate::error::with_engine(|engine| {
                crate::persistence::sections::naming::pooled::all_section_names(&engine.db)
                    .remove("s_a")
            })
            .unwrap()
        };

        // This process has never been told the app is in front, as a quiet wake
        // starts it: the write is refused while the read is still answered.
        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        let locked = EngineGate.answer("sha-256 AA:BB", "local", rename);
        assert!(locked.contains(PHONE_LOCKED), "{locked}");
        assert_eq!(name().as_deref(), Some("Climb 1"));
        let feed = EngineGate.answer(
            "sha-256 AA:BB",
            "local",
            r#"{"id":2,"method":"feed.page","params":{}}"#,
        );
        let feed: serde_json::Value = serde_json::from_str(&feed).unwrap();
        assert!(feed["error"].is_null(), "{feed}");

        set_in_front(true);
        let refused = EngineGate.answer("sha-256 FF:FF", "local", rename);
        assert!(refused.contains("not linked"), "{refused}");
        assert_eq!(name().as_deref(), Some("Climb 1"));

        let done = EngineGate.answer("sha-256 AA:BB", "local", rename);
        set_in_front(was_in_front);
        assert!(done.contains(r#""ok":true"#), "{done}");
        assert_eq!(name().as_deref(), Some("Col"));
    }

    /// Scenario: a linked browser still holds a Connect page from before the
    /// export options lost their `originals` field, and starts an export.
    /// Expected behaviour: the gate answers that the page is older than the
    /// phone and names the phone's build, and no export is begun.
    #[test]
    fn a_page_older_than_the_phone_is_told_to_reload_through_the_gate() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("stale.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Laptop", "sha-256 AA:BB", None, now()).unwrap();
        })
        .unwrap();
        let old_export = r#"{"id":4,"method":"export.begin","protocol":3,"params":{"since":null,"originals":true}}"#;
        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        set_in_front(true);
        let reply = EngineGate.answer("sha-256 AA:BB", "local", old_export);
        set_in_front(was_in_front);
        let reply: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(reply["id"], 4);
        assert_eq!(reply["reload"], true, "{reply}");
        assert_eq!(reply["app"], env!("CARGO_PKG_VERSION"));
        assert!(
            !reply["error"]
                .as_str()
                .unwrap_or_default()
                .contains("bad params"),
            "{reply}"
        );
    }

    fn invitation_qr(browser: &str, secret: [u8; 32]) -> String {
        serde_json::json!({
            "v": 1,
            "room": "remote-spent-room-0000000000",
            "secret": pairing::encode_secret(&secret),
            "fp": browser,
            "exp": now() + 100,
        })
        .to_string()
    }

    fn prove_request(browser: &str, phone: &str, secret: [u8; 32]) -> String {
        use base64::Engine as _;
        let proof = pairing::proof(&secret, pairing::Role::Browser, browser, phone);
        serde_json::json!({
            "id": 1,
            "method": "pair.prove",
            "params": {
                "proof": base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(proof),
                "name": "Tablet",
            },
        })
        .to_string()
    }

    /// Scenario: a pairing secret is spent, the process restarts inside the
    /// invitation's two minutes, and the same QR code is scanned again.
    /// Expected behaviour: the restarted engine refuses the spent secret, and
    /// a fresh invitation still opens a pairing.
    #[test]
    fn a_secret_spent_before_a_restart_is_refused_after_it() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("restart.db").to_str().unwrap().to_string();
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.clone()
            )
        );

        let browser = "sha-256 AA:BB:CC:21";
        let phone = "sha-256 DD:EE:FF:21";
        let spent = invitation_qr(browser, [4u8; 32]);
        begin_pairing(&spent).expect("the first scan opens a pairing");
        let proved = EngineGate.answer(browser, phone, &prove_request(browser, phone, [4u8; 32]));
        assert!(proved.contains("phoneProof"), "{proved}");
        let held_as_secret: i64 = crate::error::with_engine(|engine| {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM remote_spent WHERE digest = ?1",
                    [&[4u8; 32][..]],
                    |row| row.get(0),
                )
                .unwrap()
        })
        .unwrap();
        assert_eq!(
            held_as_secret, 0,
            "the library must not hold the secret itself"
        );

        // The process goes: its open pairing is dropped, and the library is
        // opened again from its file.
        *PAIRING.lock_recover() = None;
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path
            )
        );

        assert_eq!(begin_pairing(&spent), Err(PairingRefusal::Spent));
        assert!(begin_pairing(&invitation_qr(browser, [5u8; 32])).is_ok());
    }

    fn zip_of_one_ride() -> Vec<u8> {
        use std::io::Write;
        let mut out = std::io::Cursor::new(Vec::new());
        let mut writer = zip::ZipWriter::new(&mut out);
        writer
            .start_file("ride.fit", zip::write::SimpleFileOptions::default())
            .unwrap();
        writer
            .write_all(&crate::fit::synthetic::outdoor_ride().to_fit())
            .unwrap();
        writer.finish().unwrap();
        out.into_inner()
    }

    fn inbound_frame(id: u32, seq: u32, payload: &[u8]) -> Vec<u8> {
        veloq_link::frames::import_frame(id, seq, payload)
    }

    fn result_of(reply: &str) -> serde_json::Value {
        let parsed: serde_json::Value = serde_json::from_str(reply).unwrap();
        assert!(parsed.get("error").is_none(), "{reply}");
        parsed["result"].clone()
    }

    #[test]
    fn a_linked_browser_sends_a_zip_in_frames_and_the_import_job_stores_its_ride_once_confirmed() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("import.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Laptop", "sha-256 AA:BB", None, now()).unwrap();
            linked_devices::add(&engine.db, "Tablet", "sha-256 CC:DD", None, now()).unwrap();
        })
        .unwrap();
        let archive = zip_of_one_ride();
        let digest: String = super::super::digest::sha256(&[&archive])
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let ask = |browser: &str, id: u32, method: &str, params: serde_json::Value| {
            let request =
                serde_json::json!({ "id": id, "method": method, "params": params }).to_string();
            EngineGate.answer(browser, "local", &request)
        };
        let begin = serde_json::json!({
            "name": "rides.zip", "size": archive.len(), "sha256": digest,
        });

        let unlinked = ask("sha-256 FF:FF", 1, "import.begin", begin.clone());
        assert!(unlinked.contains("not linked"), "{unlinked}");

        set_in_front(false);
        let locked = ask("sha-256 AA:BB", 1, "import.begin", begin.clone());
        set_in_front(true);
        assert!(locked.contains(PHONE_LOCKED), "{locked}");

        let begun = result_of(&ask("sha-256 AA:BB", 2, "import.begin", begin));
        let id = begun["importId"].as_u64().unwrap() as u32;
        assert_eq!(begun["offset"].as_f64(), Some(0.0));

        let stranger = EngineGate;
        let half = archive.len() / 2;
        stranger.frame(
            "sha-256 CC:DD",
            &inbound_frame(id, 0, &archive[..half.min(16384)]),
        );
        for (seq, piece) in archive.chunks(16 * 1024).enumerate() {
            EngineGate.frame("sha-256 AA:BB", &inbound_frame(id, seq as u32, piece));
        }

        let committed = result_of(&ask(
            "sha-256 AA:BB",
            3,
            "import.commit",
            serde_json::json!({ "importId": id }),
        ));
        assert_eq!(committed["jobId"], id);

        let status = || {
            result_of(&ask(
                "sha-256 AA:BB",
                4,
                "import.status",
                serde_json::json!({ "importId": id }),
            ))
        };
        let until = |state: &str| {
            let mut seen = status();
            for _ in 0..500 {
                if seen["state"] == state {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
                seen = status();
            }
            seen
        };
        let scanned = until("scanned");
        assert_eq!(scanned["state"], "scanned", "{scanned}");
        result_of(&ask(
            "sha-256 AA:BB",
            5,
            "import.confirm",
            serde_json::json!({ "importId": id }),
        ));
        let seen = until("done");
        assert_eq!(seen["state"], "done", "{seen}");
        assert_eq!(seen["stored"], 1, "{seen}");
        assert_eq!(seen["failed"], 0, "{seen}");
    }

    fn pairing_qr(browser: &str, secret: u8) -> String {
        format!(
            r#"{{"v":1,"room":"room-0123456789abcdefghij","secret":"{}","fp":"{}","exp":{}}}"#,
            pairing::encode_secret(&[secret; 32]),
            browser,
            now() + 60
        )
    }

    /// Scan, prove and accept a pairing for `browser` under the invitation
    /// secret `secret`, which is then linked as a row of `linked_devices`.
    /// Each test uses its own secret, since a spent one is refused.
    fn link_by_pairing(browser: &str, phone: &str, secret: u8) -> String {
        begin_pairing(&pairing_qr(browser, secret)).expect("a pairing opens");
        let proof = pairing::proof(&[secret; 32], pairing::Role::Browser, browser, phone);
        let proved = EngineGate.answer(
            browser,
            phone,
            &serde_json::json!({
                "id": 1,
                "method": "pair.prove",
                "params": { "proof": pairing::encode_secret(&proof), "name": "Laptop" },
            })
            .to_string(),
        );
        assert!(proved.contains("phoneProof"), "{proved}");
        assert_eq!(pairing_request().as_deref(), Some("Laptop"));
        assert_eq!(confirm_pairing(true), Ok(true));
        let id =
            crate::error::with_engine(|engine| linked_devices::id_of(&engine.db, browser).unwrap())
                .unwrap();
        id.expect("the accepted browser is stored")
    }

    fn status_of(browser: &str, phone: &str) -> String {
        EngineGate.answer(
            browser,
            phone,
            r#"{"id":5,"method":"pair.status","params":null}"#,
        )
    }

    /// Scenario: the athlete accepts while the library's writer is busy, and
    /// the client polls the status before the link is stored.
    /// Expected behaviour: it is not told `confirmed` until a hello would be
    /// answered.
    #[test]
    fn a_client_is_told_confirmed_only_once_its_link_is_stored() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("confirm.db").to_str().unwrap().to_string();
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path
            )
        );
        let browser = "sha-256 CC:DD";
        begin_pairing(&pairing_qr(browser, 61)).expect("a pairing opens");
        let proof = pairing::proof(&[61; 32], pairing::Role::Browser, browser, "local");
        let prove = serde_json::json!({
            "id": 1,
            "method": "pair.prove",
            "params": { "proof": pairing::encode_secret(&proof), "name": "Laptop" },
        });
        let proved = EngineGate.answer(browser, "local", &prove.to_string());
        assert!(proved.contains("phoneProof"), "{proved}");

        let (writing, held) = std::sync::mpsc::channel();
        let (release, released) = std::sync::mpsc::channel::<()>();
        let writer = std::thread::spawn(move || {
            settings_conn::with_settings_conn(|_| {
                writing.send(()).unwrap();
                let _ = released.recv();
            })
        });
        held.recv().unwrap();
        let athlete = std::thread::spawn(|| confirm_pairing(true));
        // Long enough for the answer to be taken and to meet the busy writer.
        std::thread::sleep(Duration::from_millis(200));
        let (told, heard) = std::sync::mpsc::channel();
        let client = std::thread::spawn(move || {
            let status = status_of(browser, "local");
            told.send((status, linked(browser))).unwrap();
        });
        let early = heard.recv_timeout(Duration::from_millis(200)).ok();

        release.send(()).unwrap();
        writer.join().unwrap();
        assert_eq!(athlete.join().unwrap(), Ok(true));
        let (status, stored) = early.unwrap_or_else(|| heard.recv().unwrap());
        client.join().unwrap();
        assert!(
            !status.contains("confirmed") || stored,
            "told before the link was stored: {status}"
        );
        assert!(status_of(browser, "local").contains("confirmed"));
    }

    #[test]
    fn a_client_narrowed_at_pairing_is_refused_what_the_athlete_left_off() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("narrowed.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (client, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let qr = format!(
            r#"{{"v":2,"kind":"computer","scope":["edit","import"],"room":"room-0123456789abcdefghij","secret":"{}","fp":"{}","exp":{}}}"#,
            pairing::encode_secret(&[21; 32]),
            client,
            now() + 60
        );
        begin_pairing(&qr).expect("a pairing opens");
        let proof = pairing::proof(&[21; 32], pairing::Role::Browser, client, phone);
        let proved = EngineGate.answer(
            client,
            phone,
            &serde_json::json!({
                "id": 1,
                "method": "pair.prove",
                "params": { "proof": pairing::encode_secret(&proof), "name": "Script" },
            })
            .to_string(),
        );
        assert!(proved.contains("phoneProof"), "{proved}");
        let ask = pairing_ask().expect("the athlete is asked");
        assert_eq!(ask.kind, "computer");
        assert_eq!(ask.scope, ["read", "edit", "import"]);

        let refused = confirm_pairing_granting(true, &["admin".to_owned()]);
        assert_eq!(refused, Err("not a scope".to_owned()));
        assert!(pairing_ask().is_some(), "the prompt stays open");
        assert_eq!(
            confirm_pairing_granting(true, &["edit".to_owned()]),
            Ok(true)
        );

        let ask = |id: u32, method: &str, params: serde_json::Value| {
            let request =
                serde_json::json!({ "id": id, "method": method, "params": params }).to_string();
            EngineGate.answer(client, phone, &request)
        };
        let import = ask(2, "import.begin", serde_json::json!({}));
        assert!(
            import.contains("not permitted: this device has no import scope"),
            "{import}"
        );
        let delete = ask(3, "section.delete", serde_json::json!({ "id": "s" }));
        assert!(
            delete.contains("not permitted: this device has no delete scope"),
            "{delete}"
        );
        let edit = ask(
            4,
            "section.rename",
            serde_json::json!({ "id": "s", "name": "Col" }),
        );
        assert!(!edit.contains("not permitted"), "{edit}");
        let read = ask(5, "settings.get", serde_json::json!({}));
        assert!(!read.contains("not permitted"), "{read}");
    }

    #[test]
    fn an_unlink_from_an_unlinked_browser_is_refused_and_removes_nothing() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("unlink-stranger.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (member, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        link_by_pairing(member, phone, 33);
        let request = serde_json::json!({ "id": 7, "method": "link.unlink", "params": {} });
        let reply = EngineGate.answer("sha-256 CC:CC", phone, &request.to_string());
        let reply: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(reply["error"], crate::remote::scope::NOT_LINKED, "{reply}");
        assert!(linked(member));
        let logged: i64 = crate::error::with_engine(|engine| {
            engine
                .db
                .query_row("SELECT COUNT(*) FROM remote_writes", [], |row| row.get(0))
                .unwrap()
        })
        .unwrap();
        assert_eq!(logged, 0);
    }

    #[test]
    fn a_garmin_key_from_an_unlinked_browser_is_refused_before_the_phone_is_asked() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("garmin-unlinked.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (stranger, phone) = ("sha-256 CC:CC", "sha-256 BB:BB");
        let key = "tkn-3333333333-bbbbbb";
        let request = serde_json::json!({
            "id": 7, "method": "garmin.connectKey", "params": { "key": key }
        });
        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        set_in_front(true);
        let reply = EngineGate.answer(stranger, phone, &request.to_string());
        set_in_front(was_in_front);
        let reply: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(reply["error"], crate::remote::scope::NOT_LINKED, "{reply}");
        assert!(!reply.to_string().contains(key), "{reply}");
        assert_eq!(crate::remote::phone_ask::request(), None);
    }

    fn prove_by_code(code: &str, script: &str, phone: &str) -> String {
        let secret = veloq_link::pairing::code_secret(code);
        let proof = pairing::proof(&secret, pairing::Role::Browser, script, phone);
        EngineGate.answer(
            script,
            phone,
            &serde_json::json!({
                "id": 1,
                "method": "pair.prove",
                "params": { "proof": pairing::encode_secret(&proof), "name": "analysis.py" },
            })
            .to_string(),
        )
    }

    /// Scenario: a script's code is typed on the phone and the athlete allows
    /// one script and denies another.
    /// Expected behaviour: the allowed one is pinned read-only and is let in
    /// with no further prompt, the denied one has no row and no way in, and a
    /// code is good once.
    #[test]
    fn a_code_pins_a_script_only_when_the_athlete_allows_it() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("code.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let phone = "sha-256 BB:BB";
        let (allowed, denied) = ("sha-256 AA:01", "sha-256 AA:02");

        begin_pairing("ABCD-EFGH-JKLM").expect("a code opens a pairing");
        assert!(
            EngineGate.is_pinned(allowed),
            "the code's room admits its first connection"
        );
        assert!(prove_by_code("ABCDEFGHJKLM", allowed, phone).contains("phoneProof"));
        assert!(
            !linked(allowed),
            "nothing is pinned before the athlete answers"
        );
        let ask = pairing_ask().expect("the athlete is asked");
        assert_eq!(
            (ask.kind.as_str(), ask.scope),
            ("computer", vec!["read".to_owned()])
        );
        assert_eq!(confirm_pairing(true), Ok(true));
        assert!(linked(allowed));
        assert!(pairing_ask().is_none(), "reconnecting asks nothing");
        assert_eq!(
            begin_pairing("ABCD-EFGH-JKLM"),
            Err(PairingRefusal::Spent),
            "a code is good once"
        );

        begin_pairing("NPQR-STUV-WXYZ").expect("a second code opens a pairing");
        assert!(prove_by_code("NPQRSTUVWXYZ", denied, phone).contains("phoneProof"));
        assert_eq!(confirm_pairing(false), Ok(false));
        assert!(!linked(denied));
        assert!(!EngineGate.is_pinned(denied));
        let rows =
            crate::error::with_engine(|engine| linked_devices::id_of(&engine.db, denied).unwrap())
                .unwrap();
        assert_eq!(rows, None, "a denied script leaves no row");
    }

    #[test]
    fn a_browser_that_polls_after_the_athlete_accepts_reads_confirmed() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("confirmed.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (browser, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");

        link_by_pairing(browser, phone, 11);

        assert!(status_of(browser, phone).contains(r#""result":"confirmed""#));
        assert!(EngineGate.is_pinned(browser));
        assert!(!EngineGate.is_pinned("sha-256 CC:CC"));
        let proved_again = EngineGate.answer(
            browser,
            phone,
            r#"{"id":6,"method":"pair.prove","params":{"proof":"AAAA","name":""}}"#,
        );
        assert!(proved_again.contains("no pairing open"), "{proved_again}");
    }

    /// Scenario: a computer's connection comes up for a pairing, before any link is stored, and
    /// the athlete accepts while it stays up.
    /// Expected behaviour: that session is listed with its address, route and client, and the
    /// device reads as seen, rather than "not connected yet".
    #[test]
    fn a_session_that_began_with_the_pairing_is_recorded_when_the_link_is_stored() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("first-session.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (browser, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let from: SocketAddr = "198.51.100.7:50000".parse().unwrap();
        let local: SocketAddr = "203.0.113.5:4433".parse().unwrap();
        EngineGate.connected(
            9_001,
            browser,
            Some(from),
            local,
            crate::remote::Route::Relay,
        );

        let id = link_by_pairing(browser, phone, 13);
        let hello = EngineGate.answer(
            browser,
            phone,
            r#"{"id":2,"method":"link.hello","params":{"client":{"kind":"tool","tool":"veloq-cli","toolVersion":"1.0"}}}"#,
        );
        assert!(!hello.contains("\"error\""), "{hello}");
        EngineGate.disconnected(9_001, browser, None);

        let (shown, kept) = crate::error::with_engine(|engine| {
            (
                linked_devices::list(&engine.db, &[], now() + 1).unwrap(),
                linked_devices::recent_connections(&engine.db, &id, 10).unwrap(),
            )
        })
        .unwrap();
        assert!(
            shown[0].last_seen_at.is_some(),
            "the list reads the device as seen"
        );
        assert_eq!(kept.len(), 1, "{kept:?}");
        assert_eq!(kept[0].remote_address, "198.51.100.7");
        assert_eq!(kept[0].route.as_deref(), Some("relay"));
        assert!(kept[0].ended_at.is_some());
        assert_eq!(
            kept[0].client.as_ref().map(|client| client.kind.as_str()),
            Some("tool")
        );
    }

    #[test]
    fn a_browser_linked_for_one_sitting_polls_confirmed_once() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("confirmed-once.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (browser, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        begin_pairing(&pairing_qr(browser, 21)).expect("a pairing opens");
        let proof = pairing::proof(&[21; 32], pairing::Role::Browser, browser, phone);
        let proved = EngineGate.answer(
            browser,
            phone,
            &serde_json::json!({
                "id": 1,
                "method": "pair.prove",
                "params": { "proof": pairing::encode_secret(&proof), "name": "Hotel computer", "once": true },
            })
            .to_string(),
        );
        assert!(proved.contains("phoneProof"), "{proved}");

        assert_eq!(confirm_pairing_once(&[]), Ok(true));

        let answer = status_of(browser, phone);
        assert!(answer.contains(r#""result":"confirmed-once""#), "{answer}");
        assert!(
            !status_of("sha-256 CC:CC", phone).contains("confirmed"),
            "a stranger is told nothing"
        );
    }

    #[test]
    fn a_removed_browser_is_shut_out_and_its_import_is_dropped() {
        let _serial = crate::test_globals::serial_global_state();
        set_in_front(true);
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("removed.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (browser, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let id = link_by_pairing(browser, phone, 12);
        begin_pairing(&pairing_qr(browser, 14)).expect("a second pairing opens");
        let archive = [1u8; 20];
        let digest: String = super::super::digest::sha256(&[&archive])
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let request = |id: u32, method: &str, params: serde_json::Value| {
            serde_json::json!({ "id": id, "method": method, "params": params }).to_string()
        };
        let begun = result_of(&EngineGate.answer(
            browser,
            phone,
            &request(
                2,
                "import.begin",
                serde_json::json!({ "name": "rides.fit", "size": archive.len(), "sha256": digest }),
            ),
        ));
        let import = begun["importId"].as_u64().unwrap() as u32;
        EngineGate.frame(browser, &inbound_frame(import, 0, &archive[..10]));
        let spool = dir.path().join("imports").join(format!("{digest}.part"));
        assert_eq!(std::fs::metadata(&spool).unwrap().len(), 10);

        assert!(unlink(&id).unwrap());

        assert!(!EngineGate.is_pinned(browser));
        assert!(status_of(browser, phone).contains("no pairing open"));
        assert!(pairing_request().is_none());
        assert!(!spool.exists());
        EngineGate.frame(browser, &inbound_frame(import, 1, &archive[10..]));
        let commit = EngineGate.answer(
            browser,
            phone,
            &request(
                3,
                "import.commit",
                serde_json::json!({ "importId": import }),
            ),
        );
        assert!(commit.contains("not linked"), "{commit}");
        assert!(!spool.exists());
    }

    #[test]
    fn a_frame_from_a_browser_unlinked_under_an_open_import_is_not_written() {
        let _serial = crate::test_globals::serial_global_state();
        set_in_front(true);
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("unlinked.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (browser, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let id = link_by_pairing(browser, phone, 13);
        let archive = [2u8; 20];
        let digest: String = super::super::digest::sha256(&[&archive])
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let begun = result_of(
            &EngineGate.answer(
                browser,
                phone,
                &serde_json::json!({
                    "id": 2,
                    "method": "import.begin",
                    "params": { "name": "rides.fit", "size": archive.len(), "sha256": digest },
                })
                .to_string(),
            ),
        );
        let import = begun["importId"].as_u64().unwrap() as u32;
        let spool = dir.path().join("imports").join(format!("{digest}.part"));

        crate::error::with_engine(|engine| {
            linked_devices::remove(&engine.db, &id).unwrap();
        })
        .unwrap();
        EngineGate.frame(browser, &inbound_frame(import, 0, &archive[..10]));

        assert_eq!(std::fs::metadata(&spool).unwrap().len(), 0);
    }

    const PHONE_RELAY: &str = "wss://phone.example.org/link/";
    const CLIENT_RELAY: &str = "wss://client.example.net/rooms/";

    fn named(relay: &str) -> Endpoints {
        Endpoints::checked(Some(relay), None).unwrap()
    }

    #[test]
    fn a_room_is_joined_on_the_relay_its_pairing_or_link_used_before_the_phones_own() {
        let phone = named(PHONE_RELAY);
        let open = named(CLIENT_RELAY);
        let links = [
            ("link-own".to_owned(), named(CLIENT_RELAY)),
            ("link-plain".to_owned(), Endpoints::default()),
        ];
        let at = |room| relay_of(room, Some(("pairing", &open)), &links, &phone);
        assert_eq!(at("pairing"), CLIENT_RELAY);
        assert_eq!(at("link-own"), CLIENT_RELAY);
        assert_eq!(at("link-plain"), PHONE_RELAY);
        assert_eq!(at("unknown"), PHONE_RELAY);
        assert_eq!(
            relay_of("link-plain", None, &links, &Endpoints::default()),
            veloq_link::RELAY
        );
    }

    #[test]
    fn a_phone_set_to_a_relay_joins_it_for_an_invitation_and_a_link_keeps_the_one_it_was_made_at() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("relays.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let set_phone = |relay: Option<&str>| {
            let endpoints = Endpoints::checked(relay, None).unwrap();
            settings_conn::with_settings_conn(|conn| link_endpoints::set_phone(conn, &endpoints))
                .unwrap()
                .unwrap();
        };
        let room = "room-0123456789abcdefghij";
        let (client, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let invitation = |version: u8, secret: u8, extra: &str| {
            format!(
                r#"{{"v":{version},"kind":"computer","scope":["read"],"room":"{room}","secret":"{}","fp":"{client}","exp":{}{extra}}}"#,
                pairing::encode_secret(&[secret; 32]),
                now() + 60
            )
        };
        let accept = |qr: &str, secret: u8| {
            begin_pairing(qr).expect("a pairing opens");
            let proof = pairing::proof(&[secret; 32], pairing::Role::Browser, client, phone);
            let proved = EngineGate.answer(
                client,
                phone,
                &serde_json::json!({
                    "id": 1,
                    "method": "pair.prove",
                    "params": { "proof": pairing::encode_secret(&proof), "name": "Script" },
                })
                .to_string(),
            );
            assert!(proved.contains("phoneProof"), "{proved}");
            assert_eq!(confirm_pairing(true), Ok(true));
        };

        set_phone(Some(PHONE_RELAY));
        begin_pairing(&invitation(2, 31, "")).unwrap();
        assert_eq!(relay_for_room(room).unwrap(), PHONE_RELAY);
        let named_at = format!(r#","relay":"{CLIENT_RELAY}""#);
        begin_pairing(&invitation(3, 32, &named_at)).unwrap();
        assert_eq!(relay_for_room(room).unwrap(), CLIENT_RELAY);

        accept(&invitation(3, 33, &named_at), 33);
        let linked = linked_rooms().unwrap();
        assert_eq!(linked.len(), 1);
        set_phone(Some("wss://moved.example.org/link/"));
        assert_eq!(relay_for_room(&linked[0]).unwrap(), CLIENT_RELAY);

        accept(&invitation(2, 34, ""), 34);
        assert_eq!(
            relay_for_room(&linked_rooms().unwrap()[0]).unwrap(),
            "wss://moved.example.org/link/"
        );
    }

    fn open_engine(name: &str) -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join(name);
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        (dir, path)
    }

    fn forget_secret() {
        *DEVICE_SECRET.lock_recover() = None;
    }

    fn raw_files(path: &std::path::Path) -> Vec<u8> {
        let mut bytes = Vec::new();
        for suffix in ["", "-wal"] {
            let mut file = path.as_os_str().to_owned();
            file.push(suffix);
            bytes.extend(std::fs::read(file).unwrap_or_default());
        }
        bytes
    }

    fn appears(haystack: &[u8], needle: &[u8]) -> bool {
        haystack.windows(needle.len()).any(|w| w == needle)
    }

    #[test]
    fn the_private_key_and_a_pairing_secret_stay_out_of_the_library_files() {
        let _serial = crate::test_globals::serial_global_state();
        let (_dir, path) = open_engine("sealed-identity.db");
        set_device_secret(&[7; 32]).unwrap();
        let cert = certificate().unwrap();
        assert!(cert.private_key.len() >= 16);
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Studio", "sha-256 AA:BB", Some(&[5; 32]), now())
                .unwrap();
        })
        .unwrap();

        let raw = raw_files(&path);
        assert!(appears(&raw, &cert.certificate));
        assert!(!appears(&raw, &cert.private_key));
        assert_eq!(certificate().unwrap().private_key, cert.private_key);
    }

    #[test]
    fn a_missing_secret_changes_nothing_and_the_public_certificate_still_reads() {
        let _serial = crate::test_globals::serial_global_state();
        let (_dir, _path) = open_engine("no-secret.db");
        set_device_secret(&[7; 32]).unwrap();
        let cert = certificate().unwrap();
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Studio", "sha-256 AA:BB", Some(&[5; 32]), now())
                .unwrap();
        })
        .unwrap();

        forget_secret();
        assert_eq!(public_certificate().unwrap(), cert.certificate);
        assert_eq!(certificate().unwrap_err(), NO_DEVICE_SECRET);
        set_device_secret(&[8; 32]).unwrap();
        assert_eq!(certificate().unwrap_err(), NEEDS_RELINK);
        let kept = crate::error::with_engine(|engine| {
            linked_devices::list(&engine.db, &[], now()).unwrap().len()
        })
        .unwrap();
        assert_eq!(kept, 1);

        replace_device_secret(&[8; 32]).unwrap();
        let kept = crate::error::with_engine(|engine| {
            linked_devices::list(&engine.db, &[], now()).unwrap().len()
        })
        .unwrap();
        assert_eq!(kept, 0);
        assert_ne!(public_certificate().unwrap(), cert.certificate);
        assert!(certificate().is_ok());
    }

    #[test]
    fn a_replaced_device_secret_says_the_phone_needs_linking_again_until_the_next_link() {
        let _serial = crate::test_globals::serial_global_state();
        let (_dir, _path) = open_engine("relink-notice.db");
        set_device_secret(&[7; 32]).unwrap();
        let _ = certificate().unwrap();
        let read = || {
            crate::error::with_engine(|engine| {
                linked_devices::screen(&engine.db, &[], now(), 0, 0)
                    .unwrap()
                    .needs_relink
            })
            .unwrap()
        };
        assert!(!read());
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Studio", "sha-256 AA:BB", Some(&[5; 32]), now())
                .unwrap();
        })
        .unwrap();
        assert!(!read());

        replace_device_secret(&[8; 32]).unwrap();
        assert!(read(), "a live link was dropped and nothing said so");

        crate::error::with_engine(|engine| {
            linked_devices::pair(
                &engine.db,
                &linked_devices::Accepted {
                    name: "Studio",
                    fingerprint: "sha-256 AA:CC",
                    room_secret: Some(&[5; 32]),
                    kind: "browser",
                    scope: crate::remote::scope::Scopes::LEGACY,
                    previous: None,
                    connections: &[],
                    once: false,
                    as_new: false,
                },
                now(),
            )
            .unwrap();
        })
        .unwrap();
        assert!(!read(), "the next link clears the notice");
    }

    #[test]
    fn replacing_a_secret_over_a_library_with_no_links_says_nothing() {
        let _serial = crate::test_globals::serial_global_state();
        let (_dir, _path) = open_engine("relink-none.db");
        set_device_secret(&[7; 32]).unwrap();
        replace_device_secret(&[8; 32]).unwrap();
        let said = crate::error::with_engine(|engine| {
            linked_devices::screen(&engine.db, &[], now(), 0, 0)
                .unwrap()
                .needs_relink
        })
        .unwrap();
        assert!(!said);
    }

    #[test]
    fn a_plain_identity_from_a_development_build_is_replaced_with_its_links() {
        let _serial = crate::test_globals::serial_global_state();
        let (_dir, path) = open_engine("plain-identity.db");
        set_device_secret(&[7; 32]).unwrap();
        let old = DtlsCert {
            certificate: vec![1, 2, 3, 4],
            private_key: b"plain-private-key-bytes".to_vec(),
        };
        let mut plain = (old.certificate.len() as u32).to_le_bytes().to_vec();
        plain.extend_from_slice(&old.certificate);
        plain.extend_from_slice(&old.private_key);
        crate::error::with_engine(|engine| {
            linked_devices::store_identity_if_absent(&engine.db, &plain).unwrap();
            linked_devices::add(&engine.db, "Studio", "sha-256 AA:BB", Some(&[5; 32]), now())
                .unwrap();
        })
        .unwrap();

        let cert = certificate().unwrap();
        assert_ne!(cert.certificate, old.certificate);
        let kept = crate::error::with_engine(|engine| {
            linked_devices::list(&engine.db, &[], now()).unwrap().len()
        })
        .unwrap();
        assert_eq!(kept, 0);
        assert!(!appears(&raw_files(&path), &cert.private_key));
    }

    #[test]
    fn a_device_secret_of_the_wrong_length_is_refused() {
        assert!(set_device_secret(&[1; 31]).is_err());
        assert!(replace_device_secret(&[1; 33]).is_err());
    }
}

#[cfg(test)]
#[path = "tests/link_transfer.rs"]
mod link_transfer;
