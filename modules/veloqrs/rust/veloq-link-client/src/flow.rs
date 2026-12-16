//! Pairing once, reconnecting without a QR, and reading the library.

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use serde_json::{Value, json};
use veloq_link::client::{Connection, Error, Hello, Identity, invite_at, new_code, spelled_code};
use veloq_link::discovery::Phone;
use veloq_link::driver::Connector;
use veloq_link::endpoints::Endpoints;
use veloq_link::pairing::{
    PAIRING_TTL_SECS, Role, code_room, code_secret, decode_unpadded, encode_proof, proof,
    proofs_match, room_for,
};
use veloq_link::request::Farewell;
use veloq_link::stun::Stun;
use veloq_link::window::{fitness_screen_params, summary_params};

use crate::TOOL;
use crate::relay::Relay;
use crate::saved::Saved;

/// What a run needs to know about its machine and its patience.
pub struct Settings {
    /// The address the client's socket binds, one the phone can reach.
    pub bind: IpAddr,
    /// The server that reports the client's public address, when it resolves.
    pub stun: Option<Stun>,
    /// How long to wait for the phone to join and for a read to answer.
    pub wait: Duration,
    /// What to call this client on the phone's prompt.
    pub name: String,
    /// The version this client reports.
    pub version: String,
    /// An address the athlete gave for the phone's direct listener. It is tried
    /// in place of the one kept in the pairing.
    pub phone_address: Option<SocketAddr>,
    /// Never use the relay: a reconnect that cannot reach the phone's address
    /// fails there.
    pub direct_only: bool,
    /// How long a direct attempt gets to open and say hello before the relay
    /// is tried, [`DIRECT_WAIT`] unless a caller has a reason to differ.
    pub direct_wait: Duration,
    /// How long a browse for the phone on the local network gets when no kept
    /// address answers, before the relay is tried. Zero never browses.
    pub discover_wait: Duration,
    /// The relay and STUN server this client chose, which the invitation carries
    /// to the phone. The caller points its relay and `stun` at the same ones.
    pub endpoints: Endpoints,
}

const CHANNEL_WAIT: Duration = Duration::from_secs(15);
const RECONNECT_WAIT: Duration = Duration::from_secs(20);
/// How long a direct attempt gets to open and say hello before the relay is
/// tried.
pub const DIRECT_WAIT: Duration = Duration::from_secs(3);
/// How long a browse for the phone gets, [`Settings::discover_wait`] unless a
/// caller has a reason to differ.
pub const DISCOVER_WAIT: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(500);

/// Link this computer to the phone, asking only to read. `show` is handed the
/// invitation text to print as a QR code; the athlete scans it with Veloq and
/// accepts the prompt. Returns what to keep for reconnecting, and the open
/// connection.
pub fn pair(
    relay: &mut dyn Relay,
    settings: &Settings,
    now: i64,
    show: impl FnOnce(&str),
) -> Result<(Saved, Connection, Hello), Error> {
    pair_asking(relay, settings, now, &["read"], show)
}

/// [`pair`] asking `scope`, such as `["read", "import"]` for a client that
/// sends collections. The athlete may grant less than is asked.
///
/// With an address for the phone, set by the athlete, the pairing goes to the
/// phone's direct listener with no relay: once the athlete scans the code the
/// listener admits this client, so the client tries it until the invitation
/// expires, and [`Error::Unreachable`] names the address when it never answered.
/// With none, the relay carries the setup, unless `direct_only` is set, which
/// fails at once.
pub fn pair_asking(
    relay: &mut dyn Relay,
    settings: &Settings,
    now: i64,
    scope: &[&str],
    show: impl FnOnce(&str),
) -> Result<(Saved, Connection, Hello), Error> {
    let identity = Identity::generate()?;
    let invitation = invite_at(&identity, now, scope, &settings.endpoints)?;
    let wait = Duration::from_secs(PAIRING_TTL_SECS as u64);
    let connection = match settings.phone_address {
        Some(address) => {
            show(&invitation.text);
            pair_direct(settings, &identity, &invitation.secret, address, wait)?
        }
        None if settings.direct_only => {
            return Err(Error::Setup(
                "direct connection only, and no phone address is known: give the address \
                 Link a device shows on the phone"
                    .into(),
            ));
        }
        None => {
            show(&invitation.text);
            let (mut connection, offer) =
                Connection::offer(&identity, settings.bind, settings.stun)?;
            let answer = relay.exchange(&invitation.room, &offer, wait)?;
            connection.accept_answer(&answer, None)?;
            connection.open(CHANNEL_WAIT)?;
            connection
        }
    };
    prove(
        connection,
        identity,
        invitation.secret,
        None,
        settings,
        wait,
    )
}

/// Link this computer by a typed code: `show` is handed the code, spelled in
/// groups of four, for the athlete to type in Veloq, Linked devices. A code
/// always pairs through the relay, since the phone cannot know this client's
/// certificate before it proves. `scope` is the rights asked, stated with the
/// proof, and the athlete may grant less.
pub fn pair_by_code(
    relay: &mut dyn Relay,
    settings: &Settings,
    scope: &[&str],
    show: impl FnOnce(&str),
) -> Result<(Saved, Connection, Hello), Error> {
    if settings.direct_only {
        return Err(Error::Setup(
            "direct connection only: a typed code pairs through the relay, pair by QR code \
             with the phone's address instead"
                .into(),
        ));
    }
    let identity = Identity::generate()?;
    let code = new_code()?;
    let wait = Duration::from_secs(PAIRING_TTL_SECS as u64);
    show(&spelled_code(&code));
    let (mut connection, offer) = Connection::offer(&identity, settings.bind, settings.stun)?;
    let answer = relay.exchange(&code_room(&code), &offer, wait)?;
    connection.accept_answer(&answer, None)?;
    connection.open(CHANNEL_WAIT)?;
    prove(
        connection,
        identity,
        code_secret(&code),
        Some(scope),
        settings,
        wait,
    )
}

/// Try the phone's direct listener at `address` until it admits this client
/// under the invitation's credentials, which it does from the moment the
/// athlete scans the code, or until `wait` has passed.
fn pair_direct(
    settings: &Settings,
    identity: &Identity,
    secret: &[u8],
    address: SocketAddr,
    wait: Duration,
) -> Result<Connection, Error> {
    let deadline = std::time::Instant::now() + wait;
    loop {
        let mut connection = Connection::direct_pairing(identity, secret, address, settings.bind)?;
        if connection.open(settings.direct_wait).is_ok() {
            return Ok(connection);
        }
        if std::time::Instant::now() >= deadline {
            return Err(Error::Unreachable(address));
        }
    }
}

/// Prove the invitation's secret over an open connection, check the phone's
/// proof over the certificate it presented, and wait for the athlete's answer.
fn prove(
    mut connection: Connection,
    identity: Identity,
    secret: [u8; 32],
    scope: Option<&[&str]>,
    settings: &Settings,
    wait: Duration,
) -> Result<(Saved, Connection, Hello), Error> {
    let phone = connection
        .phone()
        .ok_or_else(|| Error::Answer("no fingerprint".into()))?
        .to_owned();
    let mine = proof(&secret, Role::Browser, &identity.fingerprint(), &phone);
    let mut prove = json!({ "proof": encode_proof(&mine), "name": settings.name });
    if let Some(scope) = scope {
        prove["scope"] = json!(scope);
    }
    let reply = connection.ask_pairing("pair.prove", &prove, settings.wait)?;
    let theirs = proof(&secret, Role::Phone, &identity.fingerprint(), &phone);
    let given = reply["phoneProof"].as_str().and_then(decode_unpadded);
    if !given.is_some_and(|given| proofs_match(&theirs, &given)) {
        return Err(Error::Answer("the phone could not prove the secret".into()));
    }
    let deadline = std::time::Instant::now() + wait;
    loop {
        match connection
            .ask_pairing("pair.status", &Value::Null, settings.wait)?
            .as_str()
        {
            Some("confirmed") => break,
            Some("declined" | "refused") => return Err(Error::Lost(Some(Farewell::Declined))),
            _ if std::time::Instant::now() > deadline => return Err(Error::TimedOut),
            _ => std::thread::sleep(POLL),
        }
    }
    let hello = connection.hello(TOOL, &settings.version, settings.wait)?;
    let saved = Saved {
        identity,
        secret,
        phone,
        phone_addresses: hello.direct.into_iter().collect(),
    };
    Ok((saved, connection, hello))
}

/// Connect to the phone paired earlier, with no QR. See [`reconnect_kept`],
/// which this runs on a copy of the pairing, so what it learns is not kept.
pub fn reconnect(
    relay: &mut dyn Relay,
    settings: &Settings,
    saved: &Saved,
) -> Result<(Connection, Hello), Error> {
    let mut copy = saved.clone();
    reconnect_kept(relay, settings, &mut copy, &mut browse)
}

/// Connect to the phone paired earlier, with no QR, and keep every address
/// that worked in `saved`. This is the one order of attempts:
///
/// 1. the address the athlete set, else the kept addresses, all dialled
///    together with no relay;
/// 2. when none opens and `discover_wait` is set, `find` browses the local
///    network and the phones whose tag matches the pinned fingerprint are
///    dialled the same way, those addresses not already tried;
/// 3. the relay, unless `direct_only` is set, which fails with
///    [`Error::Unreachable`] instead.
///
/// A found phone is only a candidate address: the pinned certificate and the
/// derived credentials decide whether the connection opens. A phone that is not
/// in the foreground does not join its room, so a relayed wait ends in
/// [`Error::TimedOut`].
pub fn reconnect_kept(
    relay: &mut dyn Relay,
    settings: &Settings,
    saved: &mut Saved,
    find: &mut dyn FnMut(Duration) -> Vec<Phone>,
) -> Result<(Connection, Hello), Error> {
    let mut tried: Vec<SocketAddr> = match settings.phone_address {
        Some(address) => vec![address],
        None => saved.phone_addresses.clone(),
    };
    if let Some(opened) = dial_together(settings, saved, &tried) {
        return Ok(opened);
    }
    if settings.phone_address.is_none() && !settings.discover_wait.is_zero() {
        let mut found = found_addresses(&find(settings.discover_wait), &saved.phone);
        found.retain(|address| !tried.contains(address));
        if let Some(opened) = dial_together(settings, saved, &found) {
            return Ok(opened);
        }
        tried.extend(found);
    }
    if settings.direct_only {
        return Err(match tried.first() {
            Some(address) => Error::Unreachable(*address),
            None => Error::Setup(
                "direct connection only, and no phone address is known: set VELOQ_LINK_PHONE \
                 or connect once through the relay"
                    .into(),
            ),
        });
    }
    let room = room_for(&saved.secret, &saved.identity.fingerprint(), &saved.phone);
    let (mut connection, offer) = Connection::offer(&saved.identity, settings.bind, settings.stun)?;
    let answer = relay.exchange(&room, &offer, RECONNECT_WAIT)?;
    connection.accept_answer(&answer, Some(&saved.phone))?;
    connection.open(CHANNEL_WAIT)?;
    let hello = connection.hello(TOOL, &settings.version, settings.wait)?;
    saved.keep(&hello);
    Ok((connection, hello))
}

/// The addresses of the phones among `phones` whose tag is the pinned
/// `fingerprint`'s, in the order they were announced.
fn found_addresses(phones: &[Phone], fingerprint: &str) -> Vec<SocketAddr> {
    phones
        .iter()
        .filter(|phone| phone.is(fingerprint))
        .flat_map(|phone| {
            phone
                .addresses
                .iter()
                .map(|ip| SocketAddr::new(*ip, phone.port))
        })
        .collect()
}

/// Dial every address at once and take the first that opens and says hello,
/// kept at the front of `saved`. None when no address answers within
/// `direct_wait`.
fn dial_together(
    settings: &Settings,
    saved: &mut Saved,
    addresses: &[SocketAddr],
) -> Option<(Connection, Hello)> {
    let (send, receive) = std::sync::mpsc::channel();
    for address in addresses {
        let (send, address) = (send.clone(), *address);
        let (identity, secret, phone) = (saved.identity.clone(), saved.secret, saved.phone.clone());
        let (bind, wait, version) = (
            settings.bind,
            settings.direct_wait,
            settings.version.clone(),
        );
        std::thread::spawn(move || {
            let opened =
                reconnect_direct(&identity, &secret, &phone, address, bind, wait, &version);
            let _ = send.send((address, opened));
        });
    }
    drop(send);
    let (address, (connection, hello)) = receive
        .iter()
        .find_map(|(address, opened)| opened.ok().map(|opened| (address, opened)))?;
    saved.remember(address);
    saved.keep(&hello);
    Some((connection, hello))
}

/// The phones announcing the link on this network within `wait`, when this
/// build can browse.
#[cfg(feature = "discover")]
pub fn browse(wait: Duration) -> Vec<Phone> {
    veloq_link::discovery::browse(wait).unwrap_or_default()
}

#[cfg(not(feature = "discover"))]
pub fn browse(_: Duration) -> Vec<Phone> {
    Vec::new()
}

/// A [`Connector`] that reaches the phone paired earlier by [`reconnect`], so
/// a transfer driver carries an import or an export across the phone leaving
/// the front. The first connection it hands out is one already open, when it
/// was given one.
pub struct Reconnect<R: Relay> {
    pub relay: R,
    pub settings: Settings,
    pub saved: Saved,
    pub open: Option<Connection>,
}

impl<R: Relay> Connector for Reconnect<R> {
    fn connect(&mut self) -> Result<Connection, Error> {
        if let Some(connection) = self.open.take() {
            return Ok(connection);
        }
        reconnect_kept(
            &mut self.relay,
            &self.settings,
            &mut self.saved,
            &mut browse,
        )
        .map(|(connection, _)| connection)
    }
}

fn reconnect_direct(
    identity: &Identity,
    secret: &[u8],
    phone: &str,
    address: SocketAddr,
    bind: IpAddr,
    wait: Duration,
    version: &str,
) -> Result<(Connection, Hello), Error> {
    let mut connection = Connection::direct(identity, secret, phone, address, bind)?;
    connection.open(wait)?;
    let hello = connection.hello(TOOL, version, wait)?;
    Ok((connection, hello))
}

/// What a first look at the library reads.
pub struct Library {
    /// `feed.page`: the activities the ask names.
    pub page: Value,
    /// `feed.summary`: this week against last.
    pub summary: Value,
    /// `fitness.screen`: fitness, fatigue and form.
    pub fitness: Value,
    /// `activity.record` for the first activity of the page, when it has one.
    pub activity: Option<Value>,
}

/// Read the page of activities `feed` asks for, the summary and the fitness
/// screen in one batch, then the newest activity of the page. `now_wall` is the
/// client's clock in wall-clock seconds.
pub fn read_library(
    connection: &mut Connection,
    feed: &Value,
    now_wall: i64,
    wait: Duration,
) -> Result<Library, Error> {
    let asks = [
        ("feed.page", feed.clone()),
        ("feed.summary", summary_params(now_wall)),
        ("fitness.screen", fitness_screen_params(now_wall)),
    ];
    let mut read = connection.ask_all(&asks, wait)?.into_iter();
    let mut next = || {
        read.next()
            .expect("one result for each ask")
            .map_err(Error::Remote)
    };
    let (page, summary, fitness) = (next()?, next()?, next()?);
    let activity = match page["cards"][0]["id"].as_str() {
        Some(id) => Some(connection.ask("activity.record", &json!({ "id": id }), wait)?),
        None => None,
    };
    Ok(Library {
        page,
        summary,
        fitness,
        activity,
    })
}
