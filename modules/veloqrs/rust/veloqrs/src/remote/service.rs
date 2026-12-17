//! The engine's side of the remote link: its certificate, which peers it
//! admits, and the connections it is serving.

use crate::poison::Recover;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use str0m::config::DtlsCert;

use super::DisconnectReason;
use super::direct::{DirectLink, DirectLinks, Listener};
use super::pairing::{self, Invitation, Pairing, PairingRefusal, SpentSecrets};
use super::peer::{self, Gate, Peer, Refusal};
use super::scope::Scopes;
use crate::observer::{Announcement, notify};
use crate::persistence::linked_devices::LiveConnection;
use crate::persistence::{link_endpoints, linked_devices, read_pool, settings_conn};
use veloq_link::endpoints::Endpoints;

/// The connections being served, each under the fingerprint it presented.
static PEERS: Mutex<Vec<(Option<String>, Peer)>> = Mutex::new(Vec::new());

/// One connection that is up.
struct Up {
    live: LiveConnection,
    /// The fingerprint it presented.
    fingerprint: String,
    /// Its history row, when one was opened.
    row: Option<i64>,
}

/// The connections that are up, in the order they came up.
static CONNECTED: Mutex<Vec<Up>> = Mutex::new(Vec::new());

/// Set once this process has ended the rows a past process left open.
static STALE_CLOSED: AtomicBool = AtomicBool::new(false);

/// Whether the app is in front. A linked browser's write is answered only
/// while it is; reads are answered either way. True until the app says
/// otherwise, so a build with no app around it behaves as before.
static IN_FRONT: AtomicBool = AtomicBool::new(true);

/// The direct listeners while they are open, one on each of the phone's usable
/// addresses, the one that routes to the internet first.
static DIRECT: Mutex<Vec<Listener>> = Mutex::new(Vec::new());

/// Held for the whole of a [`direct_listen`] call, so two calls do not open
/// two sets of listeners. [`disconnect`] and [`set_in_front`] never take it.
static DIRECT_CALLS: Mutex<()> = Mutex::new(());

/// The one pairing in progress, from a scan until the next scan or a cancel.
static PAIRING: Mutex<Option<Pairing>> = Mutex::new(None);

pub(crate) fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() as i64)
}

/// The stored certificate as the bytes `remote_identity` keeps: the
/// certificate's length, the certificate, then the private key.
fn encode(cert: &DtlsCert) -> Vec<u8> {
    let mut bytes = (cert.certificate.len() as u32).to_le_bytes().to_vec();
    bytes.extend_from_slice(&cert.certificate);
    bytes.extend_from_slice(&cert.private_key);
    bytes
}

fn decode(bytes: &[u8]) -> Option<DtlsCert> {
    let (len, rest) = bytes.split_first_chunk::<4>()?;
    let len = u32::from_le_bytes(*len) as usize;
    (rest.len() > len).then(|| DtlsCert {
        certificate: rest[..len].to_vec(),
        private_key: rest[len..].to_vec(),
    })
}

/// The phone's certificate, made and kept on first use so a browser that
/// pinned it recognises the phone on every later connection.
pub(crate) fn certificate() -> Result<DtlsCert, String> {
    let stored = read_pool::with_read_conn(linked_devices::identity)
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    if let Some(cert) = stored.as_deref().and_then(decode) {
        return Ok(cert);
    }
    super::install_crypto();
    let made = str0m::crypto::from_feature_flags()
        .dtls_provider
        .generate_certificate()
        .ok_or("could not make a certificate")?;
    settings_conn::with_settings_conn(|conn| {
        linked_devices::store_identity_if_absent(conn, &encode(&made))
    })
    .ok_or("engine not initialised")?
    .map_err(|error| error.to_string())?;
    let kept = read_pool::with_read_conn(linked_devices::identity)
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    kept.as_deref()
        .and_then(decode)
        .ok_or_else(|| "the kept certificate does not read back".into())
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
    super::protocol::reply(id, ask(kind, &name, secret, wait))
}

pub(crate) struct EngineGate;

impl Gate for EngineGate {
    fn is_pinned(&self, fingerprint: &str) -> bool {
        linked(fingerprint)
            || PAIRING
                .lock_recover()
                .as_ref()
                .is_some_and(|pairing| pairing.admits(fingerprint, now()))
    }

    fn answer(&self, presented: &str, local: &str, request: &str) -> String {
        let parsed: serde_json::Value = serde_json::from_str(request).unwrap_or_default();
        let method = parsed["method"].as_str().unwrap_or_default();
        if method.starts_with("pair.") {
            return pairing_answer(presented, local, &parsed);
        }
        if !linked(presented) {
            return serde_json::json!({ "id": parsed["id"], "error": super::scope::NOT_LINKED })
                .to_string();
        }
        if let Some(stale) = super::protocol::stale_page(request) {
            return stale;
        }
        if super::scope::required(method) != super::scope::Scope::Read {
            let now = now();
            let held =
                read_pool::with_read_conn(|conn| linked_devices::scope_of(conn, presented, now))
                    .and_then(Result::ok)
                    .flatten();
            if let Some(refusal) = super::scope::refusal(held, method) {
                return serde_json::json!({ "id": parsed["id"], "error": refusal }).to_string();
            }
        }
        if super::protocol::is_link(method) {
            return super::protocol::answer_link(presented, request);
        }
        if let Some(kind) = super::protocol::phone_kind(method) {
            return phone_answer(presented, &parsed, kind);
        }
        if super::protocol::is_write(method) {
            if !IN_FRONT.load(Ordering::Acquire) {
                return serde_json::json!({ "id": parsed["id"], "error": PHONE_LOCKED })
                    .to_string();
            }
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

    fn answer_bytes(&self, presented: &str, local: &str, request: &str) -> super::protocol::Answer {
        let parsed: serde_json::Value = serde_json::from_str(request).unwrap_or_default();
        let method = parsed["method"].as_str().unwrap_or_default();
        if linked(presented)
            && IN_FRONT.load(Ordering::Acquire)
            && super::protocol::is_spool_bytes(method)
        {
            return super::protocol::answer_spool_bytes(presented, request);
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

    fn disconnected(&self, connection: u32, _: &str, reason: Option<DisconnectReason>) {
        let ended = {
            let mut connected = CONNECTED.lock_recover();
            connected
                .iter()
                .position(|up| up.live.id == connection)
                .map(|at| connected.remove(at))
        };
        if let Some(row) = ended.and_then(|up| up.row) {
            let now = now();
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
        if request["method"].as_str() == Some("pair.status") && linked(presented) {
            return serde_json::json!({ "id": id, "result": "confirmed" }).to_string();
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

/// An opened pairing: where the client waits and what its invitation says it is.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPairingRoom")]
pub struct PairingRoom {
    pub room: String,
    /// `browser` or `computer`.
    pub kind: String,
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
    };
    *PAIRING.lock_recover() = Some(Pairing::new(invitation));
    Ok(opened)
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
    })
}

/// The athlete's answer to the prompt, granting everything the client asked.
/// See [`confirm_pairing_granting`].
pub fn confirm_pairing(accept: bool) -> Result<bool, String> {
    confirm(accept, None)
}

/// The athlete's answer to the prompt, granting the rights in `granted` as far
/// as the client asked them. Accepting links the client; declining ends its
/// connection. Returns whether a client was linked. A word that is not a scope
/// is refused and the prompt stays open.
pub fn confirm_pairing_granting(accept: bool, granted: &[String]) -> Result<bool, String> {
    let granted = Scopes::parse(granted.iter().map(String::as_str))
        .ok_or_else(|| "not a scope".to_owned())?;
    confirm(accept, Some(granted))
}

fn confirm(accept: bool, granted: Option<Scopes>) -> Result<bool, String> {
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
        Some(granted) => pairing.confirm_granting(accept, granted),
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
            Some(id) => linked_devices::remove(conn, &id),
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

/// Answer a linked browser's offer and serve it. Returns the answer.
pub fn accept_offer(offer: &str) -> Result<String, Refusal> {
    accept_offer_with(offer, Arc::new(EngineGate), || {
        super::import::sweep_stale();
        super::export::sweep_stale();
        let cert = certificate().map_err(Refusal::Engine)?;
        let addresses = local_addresses().map_err(Refusal::Network)?;
        let stun = super::stun::Stun::resolve_named(
            offered_endpoints(offer).stun_server(),
            addresses.iter().all(IpAddr::is_ipv6),
        );
        Ok((cert, addresses, stun))
    })
    .inspect_err(|refusal| {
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
    let certificate = certificate()?.certificate;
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

/// The rooms the phone waits in while open, one for each linked browser.
///
/// Links that have lapsed are removed first, and any connection of one is
/// ended as an unlink ends it, so a lapsed browser has no room and no
/// connection.
pub fn linked_rooms() -> Result<Vec<String>, String> {
    sweep_lapsed()?;
    let now = now();
    let browsers = read_pool::with_read_conn(|conn| linked_devices::room_keys(conn, now))
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    if browsers.is_empty() {
        return Ok(Vec::new());
    }
    Ok(rooms_for(&browsers, &certificate()?.certificate))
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
            let secret = live.secret.as_ref()?;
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
/// phone whose fingerprint is `phone`: the same set [`rooms_for`] gives rooms.
fn direct_for(browsers: &[(String, Option<Vec<u8>>)], phone: &str) -> Vec<DirectLink> {
    browsers
        .iter()
        .filter_map(|(browser, secret)| {
            let secret = secret.as_ref()?;
            Some(DirectLink {
                client: browser.clone(),
                credentials: pairing::direct_credentials(secret, browser, phone),
                presented: None,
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
    Ok(derive_links(&browsers, &certificate()?.certificate))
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
            .map(|browsers| direct_for(&browsers, &self.phone))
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
    let missing: Vec<IpAddr> = wanted
        .iter()
        .filter(|ip| !kept.iter().any(|at| at.ip() == **ip))
        .copied()
        .collect();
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
    super::protocol::set_direct_addresses(bound);
    if !IN_FRONT.load(Ordering::Acquire) {
        // The app left the foreground while the sockets were being opened.
        close_direct(Some(DisconnectReason::Background));
        return None;
    }
    first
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

/// Where the direct listener is open, while it is: the address that routes to
/// the internet when the phone has several.
pub fn direct_address() -> Option<SocketAddr> {
    DIRECT.lock_recover().first().map(Listener::address)
}

/// What the phone announces on the local network while the direct listener is
/// open: the listener's port and the phone's fingerprint tag, nothing else.
/// None while it is closed, so nothing is announced that no listener answers.
pub fn direct_announcement() -> Option<veloq_link::discovery::Announcement> {
    let port = direct_address()?.port();
    let cert = certificate().ok()?;
    Some(veloq_link::discovery::announcement(
        &pairing::fingerprint_of(&cert.certificate),
        port,
    ))
}

/// Close every direct listener, telling every client they carried `reason`,
/// when there is one. The ports are free when this returns.
fn close_direct(reason: Option<DisconnectReason>) {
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_way_a_connection_ends_has_a_word_and_an_unforced_end_is_closed() {
        assert_eq!(end_reason(None), "closed");
        assert_eq!(
            end_reason(Some(DisconnectReason::Background)),
            "backgrounded"
        );
        assert_eq!(end_reason(Some(DisconnectReason::Removed)), "removed");
        assert_eq!(end_reason(Some(DisconnectReason::Declined)), "refused");
        assert_eq!(
            end_reason(Some(DisconnectReason::WindowClosed)),
            "window_closed"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_connection_the_page_ends_out_of_front_reads_as_the_window_ending() {
        assert_eq!(recorded_end(None, false), "window_closed");
        assert_eq!(recorded_end(None, true), "closed");
        assert_eq!(
            recorded_end(Some(DisconnectReason::Disconnected), false),
            "disconnected"
        );
        assert_eq!(
            recorded_end(Some(DisconnectReason::Background), false),
            "backgrounded"
        );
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
            },
        );
        let reply = page.join().expect("the page's ask ends");
        set_in_front(was_in_front);
        let reply: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(reply["id"], 4);
        assert_eq!(reply["result"]["status"], "connected");
        assert!(!reply.to_string().contains(key));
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
    fn a_kept_certificate_reads_back_whole() {
        let cert = DtlsCert {
            certificate: vec![1, 2, 3],
            private_key: vec![9, 8],
        };
        let back = decode(&encode(&cert)).expect("decodes");
        assert_eq!(back.certificate, cert.certificate);
        assert_eq!(back.private_key, cert.private_key);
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_linked_room_is_the_one_the_page_derives_from_the_answer() {
        crate::remote::install_crypto();
        let cert = str0m::crypto::from_feature_flags()
            .dtls_provider
            .generate_certificate()
            .expect("a certificate");
        let kept = decode(&encode(&cert)).expect("decodes");
        let browser = "sha-256 AA:BB:CC";

        let mut rtc = str0m::RtcConfig::new()
            .set_dtls_cert(kept.clone())
            .build(std::time::Instant::now());
        let shown = rtc.direct_api().local_dtls_fingerprint().to_string();
        let answered = peer::offered_fingerprint(&format!("a=fingerprint:{shown}\r\n"))
            .expect("the answer names a fingerprint");

        assert_eq!(
            rooms_for(&[(browser.into(), Some(vec![5; 32]))], &kept.certificate),
            vec![pairing::room_for(&[5; 32], browser, &answered)]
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
                },
                linked_devices::LiveBrowser {
                    fingerprint: "sha-256 CC:DD".into(),
                    secret: Some(vec![5; 32]),
                    renewed_at: 100,
                    name: "Two".into(),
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

        let refused = EngineGate.answer("sha-256 FF:FF", "local", rename);
        assert!(refused.contains("not linked"), "{refused}");
        assert_eq!(name().as_deref(), Some("Climb 1"));

        let done = EngineGate.answer("sha-256 AA:BB", "local", rename);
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_write_waits_for_the_app_to_be_in_front_and_a_read_does_not() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("front.db");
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
        let feed = r#"{"id":2,"method":"feed.page","params":{"offset":0,"limit":5,"needle":""}}"#;
        let name = || {
            crate::error::with_engine(|engine| {
                crate::persistence::sections::naming::pooled::all_section_names(&engine.db)
                    .remove("s_a")
            })
            .unwrap()
        };

        set_in_front(false);
        let locked = EngineGate.answer("sha-256 AA:BB", "local", rename);
        let read = EngineGate.answer("sha-256 AA:BB", "local", feed);
        set_in_front(true);
        assert!(locked.contains(r#""error":"phone locked""#), "{locked}");
        assert_eq!(name().as_deref(), Some("Climb 1"));
        assert!(!read.contains("phone locked"), "{read}");
        assert!(read.contains("result"), "{read}");

        let done = EngineGate.answer("sha-256 AA:BB", "local", rename);
        assert!(done.contains(r#""ok":true"#), "{done}");
        assert_eq!(name().as_deref(), Some("Col"));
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_linked_browser_unlinks_itself_and_leaves_the_others() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("unlink-self.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let phone = "sha-256 BB:BB";
        let (leaving, staying) = ("sha-256 AA:AA", "sha-256 DD:DD");
        let leaving_id = link_by_pairing(leaving, phone, 31);
        let staying_id = settings_conn::with_settings_conn(|conn| {
            linked_devices::add(conn, "Desk", staying, None, now()).unwrap()
        })
        .unwrap();
        let devices_of = || {
            crate::error::with_engine(|engine| {
                linked_devices::list(&engine.db, &[], now()).unwrap()
            })
            .unwrap()
        };
        assert_eq!(devices_of().len(), 2);

        let ask = |browser: &str, id: u32| {
            let request =
                serde_json::json!({ "id": id, "method": "link.unlink", "params": {} }).to_string();
            let answer = EngineGate.answer(browser, phone, &request);
            serde_json::from_str::<serde_json::Value>(&answer).unwrap()
        };
        let answered = ask(leaving, 40);
        assert!(answered["error"].is_null(), "{answered}");
        assert_eq!(answered["result"]["ok"], true, "{answered}");

        let left: Vec<String> = devices_of().into_iter().map(|device| device.id).collect();
        assert_eq!(left, std::slice::from_ref(&staying_id));
        assert!(!left.contains(&leaving_id));
        assert!(linked(staying));
        assert!(!linked(leaving));

        let again = ask(leaving, 41);
        assert_eq!(again["error"], crate::remote::scope::NOT_LINKED, "{again}");
        assert_eq!(devices_of().len(), 1);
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_read_only_device_is_refused_the_garmin_key_writes_but_may_ask_the_state() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("garmin-read-only.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (browser, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let id = link_by_pairing(browser, phone, 15);
        assert!(set_device_scope(&id, &[]).unwrap());

        let was_in_front = IN_FRONT.load(Ordering::Acquire);
        set_in_front(true);
        let key = "tkn-4444444444-cccccc";
        let connect = EngineGate.answer(
            browser,
            phone,
            &serde_json::json!({
                "id": 8, "method": "garmin.connectKey", "params": { "key": key }
            })
            .to_string(),
        );
        let disconnect = EngineGate.answer(
            browser,
            phone,
            &serde_json::json!({ "id": 9, "method": "garmin.disconnect", "params": {} })
                .to_string(),
        );
        let state_request = serde_json::json!({
            "id": 10, "method": "garmin.state", "params": {}
        })
        .to_string();
        let state_page =
            std::thread::spawn(move || EngineGate.answer(browser, phone, &state_request));
        let shown = loop {
            if let Some(shown) = crate::remote::phone_ask::request() {
                break Some(shown);
            }
            if state_page.is_finished() {
                break None;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        };
        let Some(shown) = shown else {
            panic!(
                "the state read was not asked of the phone: {:?}",
                state_page.join()
            );
        };
        assert_eq!(shown.kind, "state");
        crate::remote::phone_ask::answer(
            shown.id,
            crate::remote::phone_ask::FfiLinkGarminAnswer {
                status: "off".to_owned(),
                account: None,
                pull: None,
            },
        );
        let state = state_page.join().expect("the state read ends");
        set_in_front(was_in_front);

        assert!(
            connect.contains("not permitted: this device has no edit scope"),
            "{connect}"
        );
        assert!(!connect.contains(key), "{connect}");
        assert!(
            disconnect.contains("not permitted: this device has no edit scope"),
            "{disconnect}"
        );
        assert!(!state.contains("not permitted"), "{state}");
        let state: serde_json::Value = serde_json::from_str(&state).unwrap();
        assert_eq!(state["result"]["status"], "off");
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

    #[test]
    fn a_removed_browser_is_shut_out_and_its_import_is_dropped() {
        let _serial = crate::test_globals::serial_global_state();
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_device_narrowed_mid_import_loses_its_spool_and_cannot_write_to_it() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("narrowed.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let (browser, phone) = ("sha-256 AA:AA", "sha-256 BB:BB");
        let id = link_by_pairing(browser, phone, 15);
        let archive = [3u8; 20];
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

        assert!(
            set_device_scope(&id, &["edit".into(), "import".into(), "delete".into()]).unwrap(),
            "the device still exists"
        );
        assert_eq!(std::fs::metadata(&spool).unwrap().len(), 10);

        assert!(set_device_scope(&id, &["read".into()]).unwrap());

        assert!(EngineGate.is_pinned(browser), "narrowing keeps the link");
        assert!(!spool.exists());
        EngineGate.frame(browser, &inbound_frame(import, 1, &archive[10..]));
        assert!(!spool.exists());
        let commit = EngineGate.answer(
            browser,
            phone,
            &request(
                3,
                "import.commit",
                serde_json::json!({ "importId": import }),
            ),
        );
        assert!(
            commit.contains("not permitted: this device has no import scope"),
            "{commit}"
        );
    }

    #[test]
    fn a_frame_from_a_browser_unlinked_under_an_open_import_is_not_written() {
        let _serial = crate::test_globals::serial_global_state();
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

    #[test]
    fn a_truncated_certificate_is_not_read() {
        assert!(decode(&[5, 0, 0, 0, 1, 2]).is_none());
        assert!(decode(&[1, 0]).is_none());
    }
}

#[cfg(test)]
#[path = "tests/link_transfer.rs"]
mod link_transfer;
