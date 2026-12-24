//! Pairing once, reconnecting without a QR, and reading the library.

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use serde_json::{Value, json};
use veloq_link::client::{Connection, Error, Hello, Identity, invite_at, new_code, spelled_code};
use veloq_link::discovery::Phone;
use veloq_link::driver::Connector;
use veloq_link::endpoints::Endpoints;
use veloq_link::pairing::{
    PAIRING_TTL_SECS, Role, code_room_and_secret, decode_unpadded, encode_proof, proof,
    proofs_match, room_for,
};
use veloq_link::request::Farewell;
use veloq_link::setup;
use veloq_link::stun::Stun;
use veloq_link::window::{fitness_screen_params, summary_params};

use crate::TOOL;
use crate::relay::Relay;
use crate::saved::Saved;

/// What a client calls itself on the phone's prompt.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Name {
    /// A name the caller gives in full, such as the Python binding's.
    Given(String),
    /// `{product} on {host}` for this computer, named by [`client_name`] from
    /// the certificate the run presents.
    OnThisComputer(&'static str),
}

impl From<&str> for Name {
    fn from(name: &str) -> Self {
        Self::Given(name.to_owned())
    }
}

impl From<String> for Name {
    fn from(name: String) -> Self {
        Self::Given(name)
    }
}

/// What a run needs to know about its machine and its patience.
pub struct Settings {
    /// The addresses of this computer an offer through the relay names, read
    /// at each offer so one made after the network changed names the new ones:
    /// [`offered_addresses`](veloq_link::client::offered_addresses) unless a
    /// caller has a reason to differ. A direct connection takes the one that
    /// routes to the phone's address instead.
    pub addresses: fn() -> Vec<IpAddr>,
    /// Resolves the STUN server named by [`Endpoints::stun_server`] to the
    /// address an offer asks. Called only by `meet`, the one path that makes an
    /// offer through the relay, so a run that connects directly never looks the
    /// name up: [`resolve_stun`] unless a caller has a reason to differ.
    pub resolve_stun: fn(&str) -> Option<Stun>,
    /// How long to wait for the phone to join and for a read to answer.
    pub wait: Duration,
    /// What to call this client on the phone's prompt, as [`Name`] says.
    pub name: Name,
    /// The version this client reports.
    pub version: String,
    /// An address the athlete gave for the phone's direct listener. It is tried
    /// in place of the one kept in the pairing.
    pub phone_address: Option<SocketAddr>,
    /// Never use the relay: a reconnect that cannot reach the phone's address
    /// fails there.
    pub direct_only: bool,
    /// How long a direct attempt goes on without hearing from the phone,
    /// [`DIRECT_WAIT`] unless a caller has a reason to differ.
    pub direct_wait: Duration,
    /// How long a browse for the phone on the local network gets when no kept
    /// address answers, before the relay is tried. Zero never browses.
    pub discover_wait: Duration,
    /// Looks the private network names of a link up on the local network and
    /// gives the listener addresses that answered within the wait:
    /// [`lookup_names`] unless a caller has a reason to differ.
    pub lookup: fn(&[String], Duration) -> Vec<SocketAddr>,
    /// The relay and STUN server this client chose, which the invitation carries
    /// to the phone. The caller points its relay at the same one.
    pub endpoints: Endpoints,
}

/// How long a connection the phone has answered gets to open.
pub const CHANNEL_WAIT: Duration = Duration::from_secs(15);
const RECONNECT_WAIT: Duration = Duration::from_secs(20);
/// How long a direct attempt goes on without hearing from the phone before it
/// is given up. One that hears from it goes on for [`CHANNEL_WAIT`] at most,
/// which is also how long the phone holds a connection that is being set up.
pub const DIRECT_WAIT: Duration = Duration::from_secs(3);
/// How long a browse for the phone gets, [`Settings::discover_wait`] unless a
/// caller has a reason to differ.
pub const DISCOVER_WAIT: Duration = Duration::from_secs(2);
/// How long a first pairing keeps looking for the phone by the pairing name
/// before the relay is tried, which is the time the athlete has to scan the
/// code. A pairing that never uses the relay keeps looking until the
/// invitation expires.
pub const PAIRING_LOOKUP_WAIT: Duration = Duration::from_secs(20);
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
/// expires. [`Error::Unreachable`] names the address when it never answered,
/// and [`Error::NoPath`] says it answered and the connection never opened.
/// With none, and a `discover_wait` that is not zero, the client looks for the
/// phone by the invitation's private name for as long as the athlete has to
/// scan the code, or for the whole invitation under `direct_only`, and dials
/// each address that answers. Then the relay carries the setup, unless
/// `direct_only` is set, which fails.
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
        None if settings.direct_only && settings.discover_wait.is_zero() => {
            return Err(Error::Setup(
                "direct connection only, and no phone address is known: give the address \
                 Link a device shows on the phone"
                    .into(),
            ));
        }
        None => {
            show(&invitation.text);
            let name =
                veloq_link::pairing::pairing_host(&invitation.secret, &identity.fingerprint());
            let found = if settings.discover_wait.is_zero() {
                None
            } else {
                let look = if settings.direct_only {
                    wait
                } else {
                    PAIRING_LOOKUP_WAIT.min(wait)
                };
                pair_by_name(settings, &identity, &invitation.secret, &name, look)
            };
            match found {
                Some(connection) => connection,
                None if settings.direct_only => {
                    return Err(Error::Setup(
                        "direct connection only, and no phone answered on the network: give \
                         the address Link a device shows on the phone"
                            .into(),
                    ));
                }
                None => meet(
                    relay,
                    settings,
                    &identity,
                    &invitation.room,
                    None,
                    None,
                    wait,
                )?,
            }
        }
    };
    let (mut saved, connection, hello) = prove(
        connection,
        identity,
        invitation.secret,
        None,
        settings,
        wait,
    )?;
    saved.scope = asked(scope);
    Ok((saved, connection, hello))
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
    let (room, secret) = code_room_and_secret(&code);
    let connection = meet(
        relay,
        settings,
        &identity,
        &room,
        None,
        None,
        wait,
    )?;
    let (mut saved, connection, hello) = prove(
        connection,
        identity,
        secret,
        Some(scope),
        settings,
        wait,
    )?;
    saved.scope = asked(scope);
    Ok((saved, connection, hello))
}

/// The rights in `scope`, as the pairing keeps them.
fn asked(scope: &[&str]) -> Vec<String> {
    scope.iter().map(|word| (*word).to_owned()).collect()
}

/// Seal `offer` for a phone this client is linked to, under the key of the
/// browser's direction of the pair, with the time now and a random value.
fn seal_offer(link: &Link<'_>, offer: &str) -> Result<String, Error> {
    let mut nonce = [0u8; setup::NONCE_LEN];
    getrandom::fill(&mut nonce).map_err(|error| Error::Setup(error.to_string()))?;
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() as i64);
    Ok(setup::seal(
        &link.key(setup::Sender::Browser),
        "offer",
        offer,
        at,
        nonce,
    ))
}

/// Open the phone's sealed answer to an offer this client sealed. A plain
/// answer is refused: the phone answers a sealed offer sealed, so a plain one
/// did not come from it.
fn open_answer(link: &Link<'_>, answer: &str) -> Result<String, Error> {
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() as i64);
    setup::open(
        &link.key(setup::Sender::Phone),
        "answer",
        answer,
        at,
        &mut setup::Seen::default(),
    )
    .map_err(|refusal| {
        Error::Answer(format!(
            "the answer was not sealed by the phone: {refusal:?}"
        ))
    })
}

/// The pair a reconnecting client sets up under a seal: its pairing secret,
/// its own certificate fingerprint and the phone's.
struct Link<'a> {
    secret: &'a [u8],
    browser: String,
    phone: &'a str,
}

impl Link<'_> {
    fn key(&self, sender: setup::Sender) -> [u8; 32] {
        setup::setup_key(self.secret, &self.browser, self.phone, sender)
    }
}

/// Meet the phone in `room` at the relay and open the connection. Fails with
/// [`Error::NeverJoined`] when no phone answers there within `wait`, and with
/// [`Error::NoPath`] when one does and the two cannot reach each other. With
/// `linked`, the pairing secret and the phone's fingerprint, the offer goes
/// sealed and only a sealed answer is taken.
fn meet(
    relay: &mut dyn Relay,
    settings: &Settings,
    identity: &Identity,
    room: &str,
    phone: Option<&str>,
    linked: Option<&[u8]>,
    wait: Duration,
) -> Result<Connection, Error> {
    let pair = linked.zip(phone).map(|(secret, phone)| Link {
        secret,
        browser: identity.fingerprint(),
        phone,
    });
    let stun = (settings.resolve_stun)(settings.endpoints.stun_server());
    let (mut connection, offer) = Connection::offer(identity, &(settings.addresses)(), stun)?;
    let instead = |step: Error| {
        move |error: Error| match error {
            Error::TimedOut => step,
            other => other,
        }
    };
    let sent = match &pair {
        Some(pair) => seal_offer(pair, &offer)?,
        None => offer,
    };
    let answer = relay
        .exchange(room, &sent, wait)
        .map_err(instead(Error::NeverJoined))?;
    let answer = match &pair {
        Some(pair) => open_answer(pair, &answer)?,
        None => answer,
    };
    connection.accept_answer(&answer, phone)?;
    connection
        .open(CHANNEL_WAIT)
        .map_err(instead(Error::NoPath))?;
    Ok(connection)
}

/// Try the phone's direct listener at `address` until it admits this client
/// under the invitation's credentials, which it does from the moment the
/// athlete scans the code, or until `wait` has passed. An attempt the phone
/// answers goes on while it is heard from.
fn pair_direct(
    settings: &Settings,
    identity: &Identity,
    secret: &[u8],
    address: SocketAddr,
    wait: Duration,
) -> Result<Connection, Error> {
    let deadline = std::time::Instant::now() + wait;
    let mut answered = false;
    loop {
        let mut connection = Connection::direct_pairing(identity, secret, address)?;
        match connection.open_while_heard(settings.direct_wait, CHANNEL_WAIT) {
            Ok(()) => return Ok(connection),
            Err(Error::TimedOut) => {}
            Err(Error::NoPath) => answered = true,
            // Ended before its time, so the next attempt does not follow at once.
            Err(_) => std::thread::sleep(POLL),
        }
        if std::time::Instant::now() >= deadline {
            return Err(if answered {
                Error::NoPath
            } else {
                Error::Unreachable(address)
            });
        }
    }
}

/// Look for the phone by the private name of the pairing, again and again for
/// `look`, since the phone answers it only once the athlete has scanned the
/// code, and open the connection to the first address that admits this
/// client. None when no address did within `look`.
fn pair_by_name(
    settings: &Settings,
    identity: &Identity,
    secret: &[u8],
    name: &str,
    look: Duration,
) -> Option<Connection> {
    let deadline = std::time::Instant::now() + look;
    loop {
        let found = (settings.lookup)(&[name.to_owned()], settings.discover_wait);
        for address in found {
            if let Ok(connection) =
                pair_direct(settings, identity, secret, address, settings.direct_wait)
            {
                return Some(connection);
            }
        }
        if std::time::Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(POLL);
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
    let name = match &settings.name {
        Name::Given(name) => name.clone(),
        Name::OnThisComputer(product) => {
            client_name(product, host_name().as_deref(), &identity.fingerprint())
        }
    };
    let mut prove = json!({ "proof": encode_proof(&mine), "name": name });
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
    let mut saved = Saved {
        identity,
        secret,
        phone,
        phone_addresses: Vec::new(),
        scope: Vec::new(),
    };
    saved.keep(&hello);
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
/// 2. when none opens and `discover_wait` is set, the private names of the
///    link for the days the phone answers are looked up on the local network
///    and the addresses that answer are dialled the same way; then `find`
///    browses the local network and the phones whose tag matches the pinned fingerprint are
///    dialled the same way, those addresses not already tried;
/// 3. the relay, unless `direct_only` is set, which fails with
///    [`Error::Unreachable`], or with what went wrong at an address that
///    answered, instead.
///
/// A found phone is only a candidate address: the pinned certificate and the
/// derived credentials decide whether the connection opens. A phone that is not
/// in the foreground does not join its room, so a relayed wait ends in
/// [`Error::NeverJoined`].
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
    let mut answered = match dial_together(settings, saved, &tried) {
        Ok(opened) => return Ok(opened),
        Err(answered) => answered,
    };
    if settings.phone_address.is_none() && !settings.discover_wait.is_zero() {
        let day = veloq_link::pairing::utc_day(wall_clock());
        let names = veloq_link::pairing::link_hosts(
            &saved.secret,
            &saved.identity.fingerprint(),
            &saved.phone,
            day,
        );
        let mut named = (settings.lookup)(&names, settings.discover_wait);
        named.retain(|address| !tried.contains(address));
        match dial_together(settings, saved, &named) {
            Ok(opened) => return Ok(opened),
            Err(also) => answered = answered.or(also),
        }
        tried.extend(named);
        let mut found = found_addresses(&find(settings.discover_wait), &saved.phone);
        found.retain(|address| !tried.contains(address));
        match dial_together(settings, saved, &found) {
            Ok(opened) => return Ok(opened),
            Err(also) => answered = answered.or(also),
        }
        tried.extend(found);
    }
    if settings.direct_only {
        return Err(answered.unwrap_or_else(|| match tried.first() {
            Some(address) => Error::Unreachable(*address),
            None => Error::Setup(
                "direct connection only, and no phone address is known: set VELOQ_LINK_PHONE \
                 or connect once through the relay"
                    .into(),
            ),
        }));
    }
    let room = room_for(&saved.secret, &saved.identity.fingerprint(), &saved.phone);
    let mut connection = meet(
        relay,
        settings,
        &saved.identity,
        &room,
        Some(&saved.phone),
        Some(&saved.secret),
        RECONNECT_WAIT,
    )?;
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

/// Dial every address at once, each from the address of this computer that
/// routes to it, and take the first that opens and says hello, kept at the
/// front of `saved`. Otherwise what went wrong at an address that answered, or
/// none when every one stayed silent for `direct_wait`.
fn dial_together(
    settings: &Settings,
    saved: &mut Saved,
    addresses: &[SocketAddr],
) -> Result<(Connection, Hello), Option<Error>> {
    let (send, receive) = std::sync::mpsc::channel();
    for address in addresses {
        let (send, address) = (send.clone(), *address);
        let (identity, secret, phone) = (saved.identity.clone(), saved.secret, saved.phone.clone());
        let (quiet, wait, version) = (
            settings.direct_wait,
            settings.wait,
            settings.version.clone(),
        );
        std::thread::spawn(move || {
            let opened =
                reconnect_direct(&identity, &secret, &phone, address, quiet, wait, &version);
            let _ = send.send((address, opened));
        });
    }
    drop(send);
    let mut answered = None;
    for (address, opened) in receive {
        match opened {
            Ok((connection, hello)) => {
                // The address that worked goes in front, so the cap never drops it.
                saved.keep(&hello);
                saved.remember(address);
                return Ok((connection, hello));
            }
            Err(Error::Unreachable(_)) => {}
            Err(error) => answered = Some(error),
        }
    }
    Err(answered)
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

/// The STUN server `name` (`host:port`) resolved to an IPv4 address, waiting
/// at most [`veloq_link::stun::RESOLVE_WAIT`] for the name to resolve.
pub fn resolve_stun(name: &str) -> Option<Stun> {
    Stun::resolve_named(name, false)
}

/// The listener addresses of the phone that answer `names` on the local
/// network within `wait`, each at the port the phone asks for first.
pub fn lookup_names(names: &[String], wait: Duration) -> Vec<SocketAddr> {
    veloq_link::local_name::resolve(names, wait)
        .into_iter()
        .map(|ip| SocketAddr::new(ip, veloq_link::pairing::DIRECT_PORT))
        .collect()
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

/// The client's clock in wall-clock seconds.
fn wall_clock() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| {
            i64::try_from(since.as_secs()).unwrap_or(i64::MAX)
        })
}

fn reconnect_direct(
    identity: &Identity,
    secret: &[u8],
    phone: &str,
    address: SocketAddr,
    quiet: Duration,
    wait: Duration,
    version: &str,
) -> Result<(Connection, Hello), Error> {
    let day = veloq_link::pairing::utc_day(wall_clock());
    let mut connection = Connection::direct(identity, secret, phone, address, day)?;
    connection
        .open_while_heard(quiet, CHANNEL_WAIT)
        .map_err(|error| match error {
            Error::TimedOut => Error::Unreachable(address),
            other => other,
        })?;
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

/// This computer's host name: the `HOSTNAME` or `COMPUTERNAME` variable when one
/// is set, which overrides the system's name, else the name the system gives.
/// None when neither reads, or both are blank.
pub fn host_name() -> Option<String> {
    ["HOSTNAME", "COMPUTERNAME"]
        .iter()
        .find_map(|var| {
            std::env::var(var)
                .ok()
                .filter(|value| !value.trim().is_empty())
        })
        .or_else(system_host_name)
}

#[cfg(unix)]
fn system_host_name() -> Option<String> {
    rustix::system::uname()
        .nodename()
        .to_str()
        .ok()
        .map(str::to_owned)
}

/// Windows sets `COMPUTERNAME`, which [`host_name`] reads before this is asked.
#[cfg(not(unix))]
fn system_host_name() -> Option<String> {
    None
}

/// The name this computer gives the phone: `{product} on {host}`, with the host
/// from [`host_name`]. With no host name, `{product} on a computer` and the
/// first eight hex digits of the certificate's fingerprint, so two computers
/// that read no host name get different names unless the eight digits collide.
pub fn client_name(product: &str, host: Option<&str>, fingerprint: &str) -> String {
    match host.map(str::trim).filter(|host| !host.is_empty()) {
        Some(host) => format!("{product} on {host}"),
        None => format!("{product} on a computer {}", fingerprint_tag(fingerprint)),
    }
}

/// The first eight hex digits of a `sha-256 AB:CD:…` fingerprint, lowercase.
fn fingerprint_tag(fingerprint: &str) -> String {
    let digest = fingerprint.split_whitespace().last().unwrap_or(fingerprint);
    digest
        .chars()
        .filter(char::is_ascii_hexdigit)
        .take(8)
        .collect::<String>()
        .to_ascii_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_computer_with_a_host_name_is_named_by_it() {
        let identity = Identity::generate().unwrap();
        assert_eq!(
            client_name("veloq", Some("bench"), &identity.fingerprint()),
            "veloq on bench"
        );
    }

    #[test]
    fn a_blank_host_name_is_no_host_name() {
        let identity = Identity::generate().unwrap();
        let name = client_name("veloq", Some("  "), &identity.fingerprint());
        assert_ne!(name, "veloq on   ");
        assert!(name.starts_with("veloq on a computer "));
    }

    #[test]
    fn a_computer_with_no_host_name_is_not_named_a_generic_computer() {
        let identity = Identity::generate().unwrap();
        let name = client_name("veloq", None, &identity.fingerprint());
        assert_ne!(name, "veloq on a computer");
        assert!(name.starts_with("veloq on a computer "));
    }

    #[test]
    fn two_identities_with_no_host_name_get_two_names() {
        let first = Identity::generate().unwrap();
        let second = Identity::generate().unwrap();
        assert_ne!(
            client_name("veloq", None, &first.fingerprint()),
            client_name("veloq", None, &second.fingerprint())
        );
    }

    #[test]
    fn one_identity_with_no_host_name_keeps_its_name() {
        let identity = Identity::generate().unwrap();
        assert_eq!(
            client_name("veloq", None, &identity.fingerprint()),
            client_name("veloq", None, &identity.fingerprint())
        );
    }
}
