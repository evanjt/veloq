//! A WebRTC client of the link, for a program that is not the phone's own page.
//!
//! The client offers a data channel and the phone answers it, as the page does.
//! Setup has two ways in. By the relay, which this module leaves to its caller:
//! [`Connection::offer`] makes the offer text and [`Connection::accept_answer`]
//! takes the answer text, and the caller moves both. After the answer the two
//! talk directly, over the addresses of the client's sockets and the public one
//! a STUN server reports. Or with no relay at all, when the phone's address
//! is known: [`Connection::direct`] writes the phone's side itself from the
//! pairing secret and the two fingerprints, and the phone's listener answers
//! connectivity checks under the credentials both derive.
//!
//! Everything blocks the calling thread. [`Connection::ask_all`] sends up to
//! [`MAX_OUTSTANDING`] asks before it reads, because a lone ask costs a round
//! trip and asks in flight arrive a few milliseconds apart.
//!
//! Besides asks, a client sends binary messages, the inbound frames of an
//! import ([`Connection::send_binary`]), and reads replies of raw bytes, the
//! ranges `export.read` answers ([`Connection::ask_raw`]).

use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, SocketAddr};
use std::time::{Duration, Instant};

use serde_json::Value;
use str0m::change::{SdpAnswer, SdpPendingOffer};
use str0m::channel::ChannelId;
use str0m::config::DtlsCert;
use str0m::net::{Protocol, Receive};
use str0m::{Event, Input, Output, Rtc, RtcConfig};

use crate::addresses::{address_toward, usable_addresses};
use crate::endpoints::Endpoints;
use crate::frames::{Body, Reassembler};
use crate::pairing::{
    SECRET_BYTES, direct_credentials, direct_description, encode_secret, fingerprint_of,
    offered_fingerprint, pairing_credentials, spelled,
};
use crate::request::{
    Farewell, MAX_OUTSTANDING, PROTOCOL_VERSION, Reply, ask_have, hello_params, parse_reply,
};
use crate::sockets::{Arrival, Sockets};
use crate::stun::Stun;

/// An invitation to show the phone: the room it waits in, the one-time secret
/// and the text the QR code carries.
pub struct Invitation {
    pub room: String,
    pub secret: [u8; SECRET_BYTES],
    pub text: String,
}

/// A fresh invitation for `identity`, asking `scope` (always including `read`),
/// good for [`PAIRING_TTL_SECS`](crate::pairing::PAIRING_TTL_SECS) from `now`.
pub fn invite(identity: &Identity, now: i64, scope: &[&str]) -> Result<Invitation, Error> {
    invite_at(identity, now, scope, &Endpoints::default())
}

/// [`invite`] naming the relay and STUN server the phone is to use.
pub fn invite_at(
    identity: &Identity,
    now: i64,
    scope: &[&str],
    endpoints: &Endpoints,
) -> Result<Invitation, Error> {
    let mut secret = [0u8; SECRET_BYTES];
    let mut room = [0u8; 16];
    getrandom::fill(&mut secret)
        .and_then(|()| getrandom::fill(&mut room))
        .map_err(|error| Error::Setup(error.to_string()))?;
    let room = encode_secret(&room);
    let text = crate::invite::invitation_at(
        &room,
        &secret,
        &identity.fingerprint(),
        now,
        scope,
        endpoints,
    );
    Ok(Invitation { room, secret, text })
}

/// A fresh pairing code: [`CODE_CHARS`](crate::pairing::CODE_CHARS) characters
/// of [`CODE_ALPHABET`](crate::pairing::CODE_ALPHABET), which the phone's
/// keyboard can type.
pub fn new_code() -> Result<String, Error> {
    use crate::pairing::{CODE_ALPHABET, CODE_CHARS};
    let mut bytes = [0u8; CODE_CHARS];
    getrandom::fill(&mut bytes).map_err(|error| Error::Setup(error.to_string()))?;
    Ok(bytes
        .iter()
        .map(|byte| char::from(CODE_ALPHABET[usize::from(*byte) % CODE_ALPHABET.len()]))
        .collect())
}

/// A code in groups of four joined by hyphens, as the athlete reads it out.
pub fn spelled_code(code: &str) -> String {
    code.as_bytes()
        .chunks(4)
        .map(|group| String::from_utf8_lossy(group).into_owned())
        .collect::<Vec<_>>()
        .join("-")
}

/// The fingerprint a first direct pairing's answer names for the phone, whose
/// certificate the client cannot know before the handshake. The handshake does
/// not check it: the certificate presented is read back and bound by the proof.
const UNSEEN_PHONE: &str = "sha-256 00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00";

/// The label of the data channel the client opens.
pub const CHANNEL: &str = "veloq";

/// The longest one wait on the socket, so a stalled timer cannot hold the loop.
const POLL: Duration = Duration::from_millis(50);

/// Once the channel refuses a binary message for want of room, the sender
/// waits until no more than this is left unsent. The channel takes at most
/// 128 KiB unsent, str0m's default, so the refusal is the high mark and this
/// the low one, and an inbound frame always fits once it is reached.
pub const DRAIN_TO: usize = 64 * 1024;

/// Why a call on the link failed.
#[derive(Debug, Clone, PartialEq)]
pub enum Error {
    /// The offer could not be made, or the socket could not be bound.
    Setup(String),
    /// The answer could not be read, or does not name the certificate the
    /// client was told to expect.
    Answer(String),
    /// Nothing came back within the wait.
    TimedOut,
    /// The phone never joined the client at the relay.
    NeverJoined,
    /// The phone did not answer at the address a direct connection was tried
    /// at.
    Unreachable(SocketAddr),
    /// The phone answered, and no path between the two carried the connection.
    NoPath,
    /// The connection ended. The phone's reason when it gave one.
    Lost(Option<Farewell>),
    /// The phone does not speak a version this client speaks, and names its own
    /// range.
    Refused { min: u32, max: u32 },
    /// The phone answered the ask with an error.
    Remote(String),
    /// A frame could not be read, or the phone sent something unreadable.
    Unreadable(String),
    /// A file on this computer could not be read or written.
    File(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Setup(why) => write!(f, "could not set up the connection: {why}"),
            Self::Answer(why) => write!(f, "the phone's answer was refused: {why}"),
            Self::TimedOut => f.write_str("the phone did not answer in time: open Veloq on it"),
            Self::NeverJoined => f.write_str(
                "the phone never joined: open Veloq on it, and scan or type the code when this \
                 computer is not linked yet",
            ),
            Self::NoPath => f.write_str(
                "the phone answered, and no path to it opened: put both on the same network or \
                 the same VPN",
            ),
            Self::Unreachable(address) => write!(
                f,
                "the phone did not answer at {address}: open Veloq on it with direct \
                 connection switched on, on the same network"
            ),
            Self::Lost(Some(reason)) => f.write_str(reason.advice()),
            Self::Lost(None) => f.write_str("the connection was lost: open Veloq on the phone"),
            Self::Refused { min, max } => write!(
                f,
                "the phone speaks versions {min} to {max} of the link, this client does not: \
                 update Veloq or this client"
            ),
            Self::Remote(why) if why == crate::request::BUSY => {
                f.write_str("the phone has too many reads in flight: ask again")
            }
            Self::Remote(why) => write!(f, "the phone refused the read: {why}"),
            Self::Unreadable(why) => write!(f, "the phone sent what could not be read: {why}"),
            Self::File(why) => write!(f, "a file could not be read or written: {why}"),
        }
    }
}

impl std::error::Error for Error {}

/// The certificate a client presents. The phone pins its fingerprint when the
/// athlete accepts the pairing, so a client keeps it between runs.
#[derive(Clone)]
pub struct Identity {
    certificate: DtlsCert,
}

impl Identity {
    /// A new certificate.
    pub fn generate() -> Result<Self, Error> {
        crypto();
        let certificate = str0m::crypto::from_feature_flags()
            .dtls_provider
            .generate_certificate()
            .ok_or_else(|| Error::Setup("no certificate".into()))?;
        Ok(Self { certificate })
    }

    /// A certificate kept earlier, from the DER bytes [`Identity::to_der`] gave.
    pub fn from_der(certificate: Vec<u8>, private_key: Vec<u8>) -> Self {
        Self {
            certificate: DtlsCert {
                certificate,
                private_key,
            },
        }
    }

    /// The certificate and its private key as DER bytes, to keep.
    pub fn to_der(&self) -> (&[u8], &[u8]) {
        (&self.certificate.certificate, &self.certificate.private_key)
    }

    /// The fingerprint the phone pins.
    pub fn fingerprint(&self) -> String {
        fingerprint_of(&self.certificate.certificate)
    }
}

fn crypto() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| str0m::crypto::from_feature_flags().install_process_default());
}

/// The addresses a client names in an offer: every usable one, or the loopback
/// address when no network is up.
#[must_use]
pub fn offered_addresses() -> Vec<IpAddr> {
    let usable = usable_addresses();
    if usable.is_empty() {
        return vec![IpAddr::from([127, 0, 0, 1])];
    }
    usable
}

/// What the phone said about itself in `link.hello`.
#[derive(Debug, Clone, PartialEq)]
pub struct Hello {
    /// The version the two speak.
    pub protocol: u32,
    /// The phone's app version.
    pub app: String,
    /// The name of the phone, when it has one.
    pub device: Option<String>,
    /// The method names the phone answers.
    pub methods: Vec<String>,
    /// The address its direct listener is open at, when the answer names one.
    pub direct: Option<SocketAddr>,
    /// The other addresses the listener is open at, such as one on a VPN.
    pub direct_others: Vec<SocketAddr>,
}

/// The address one of a hello answer's direct members names, when it holds a
/// valid one.
fn direct_address(direct: &Value) -> Option<SocketAddr> {
    let ip: IpAddr = direct["address"].as_str()?.parse().ok()?;
    let port = u16::try_from(direct["port"].as_u64()?).ok()?;
    Some(SocketAddr::new(ip, port))
}

/// The answer text a direct link sets: the phone's description under the
/// `mid` the offer named.
fn direct_answer(offer: &str, description: &str) -> Result<SdpAnswer, Error> {
    let offer: Value = serde_json::from_str(offer).map_err(|e| Error::Setup(e.to_string()))?;
    let mid = offer["sdp"]
        .as_str()
        .and_then(|sdp| sdp.lines().find_map(|line| line.strip_prefix("a=mid:")))
        .map(str::trim)
        .ok_or_else(|| Error::Setup("the offer names no mid".into()))?;
    let description = description
        .replace("a=mid:0", &format!("a=mid:{mid}"))
        .replace("BUNDLE 0", &format!("BUNDLE {mid}"));
    SdpAnswer::from_sdp_string(&description).map_err(|e| Error::Answer(e.to_string()))
}

/// A result with the [`result_digest`](crate::digest::result_digest) of the
/// text it arrived as, which a later ask names as the one held.
#[derive(Debug, Clone, PartialEq)]
pub struct Digested {
    pub value: Value,
    pub digest: String,
}

/// The reads a turn answered: each one's tag, with its result or the phone's
/// error.
pub type Answered<T> = Vec<(T, Result<Value, String>)>;

/// The reads for one connection: those waiting to be sent, and those sent and
/// not yet answered, of which there are never more than [`MAX_OUTSTANDING`].
/// Each carries a `tag` that says whose it is. [`Connection::turn`] moves them
/// along.
pub struct Asks<T> {
    queued: VecDeque<(T, String, Value)>,
    sent: Vec<(u32, T, Instant)>,
}

impl<T> Default for Asks<T> {
    fn default() -> Self {
        Self {
            queued: VecDeque::new(),
            sent: Vec::new(),
        }
    }
}

impl<T> Asks<T> {
    /// Queue one read behind the others.
    pub fn push(&mut self, tag: T, method: impl Into<String>, params: Value) {
        self.queued.push_back((tag, method.into(), params));
    }

    /// Whether no read is waiting or outstanding.
    pub fn is_empty(&self) -> bool {
        self.queued.is_empty() && self.sent.is_empty()
    }

    /// When the longest outstanding read was sent.
    pub fn oldest_sent(&self) -> Option<Instant> {
        self.sent.first().map(|(_, _, at)| *at)
    }

    /// Take out the reads that were sent, which only the connection they went
    /// on can answer. The queued ones stay.
    pub fn drop_sent(&mut self) -> Vec<T> {
        self.sent.drain(..).map(|(_, tag, _)| tag).collect()
    }

    /// Take out every read, sent or queued.
    pub fn drop_all(&mut self) -> Vec<T> {
        let mut tags = self.drop_sent();
        tags.extend(self.queued.drain(..).map(|(tag, _, _)| tag));
        tags
    }

    fn ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.sent.iter().map(|(id, _, _)| *id)
    }

    /// Send queued reads in order while there is room, `send` answering each
    /// one's id. A read that could not be sent stays at the head.
    fn send_queued(
        &mut self,
        mut send: impl FnMut(&str, &Value) -> Result<u32, Error>,
    ) -> Result<(), Error> {
        while self.sent.len() < MAX_OUTSTANDING {
            let Some((_, method, params)) = self.queued.front() else {
                break;
            };
            let id = send(method, params)?;
            if let Some((tag, _, _)) = self.queued.pop_front() {
                self.sent.push((id, tag, Instant::now()));
            }
        }
        Ok(())
    }

    /// Take out the sent reads `answer` has a reply for.
    fn take_answered<R>(&mut self, mut answer: impl FnMut(u32) -> Option<R>) -> Vec<(T, R)> {
        let mut answered = Vec::new();
        for (id, tag, at) in std::mem::take(&mut self.sent) {
            match answer(id) {
                Some(reply) => answered.push((tag, reply)),
                None => self.sent.push((id, tag, at)),
            }
        }
        answered
    }
}

/// A client's connection to one phone.
pub struct Connection {
    rtc: Rtc,
    sockets: Sockets,
    /// When the phone was last heard from.
    heard: Option<Instant>,
    pending: Option<SdpPendingOffer>,
    channel: Option<ChannelId>,
    frames: Reassembler,
    protocol: u32,
    next_id: u32,
    answers: HashMap<u32, Result<Value, String>>,
    /// The replies of raw bytes, by the ask they answer.
    raw: HashMap<u32, Vec<u8>>,
    /// The digest of the result text each answered ask carried.
    digests: HashMap<u32, String>,
    /// The asks the phone answered `same`.
    sames: std::collections::HashSet<u32>,
    /// The results this client holds, by method and arguments, with the digest
    /// of the text each arrived as.
    held: HashMap<String, (String, Value)>,
    /// How many asks the phone has answered `same`.
    same_count: usize,
    refused: Option<(u32, u32)>,
    changed: bool,
    farewell: Option<Option<Farewell>>,
    phone: Option<String>,
}

/// Dropping a connection closes it: the phone is told, so it ends its side at
/// once instead of waiting for the client to fall silent.
impl Drop for Connection {
    fn drop(&mut self) {
        if !self.rtc.is_alive() || self.rtc.close().is_err() {
            return;
        }
        while let Ok(Output::Transmit(out)) = self.rtc.poll_output() {
            self.sockets
                .send(&out.contents, out.source, out.destination);
        }
    }
}

impl Connection {
    /// Make an offer presenting `identity`, naming each of `addresses`, from a
    /// socket on each. With `stun`, the public address that server reports is
    /// offered beside them. Returns the connection and the offer text to send
    /// the phone.
    pub fn offer(
        identity: &Identity,
        addresses: &[IpAddr],
        stun: Option<Stun>,
    ) -> Result<(Self, String), Error> {
        Self::offer_checking(identity, addresses, stun, true)
    }

    /// [`Connection::offer`], with the phone's certificate checked against the
    /// answer's fingerprint during the handshake when `check` is set.
    fn offer_checking(
        identity: &Identity,
        addresses: &[IpAddr],
        stun: Option<Stun>,
        check: bool,
    ) -> Result<(Self, String), Error> {
        crypto();
        let setup = |error: &dyn std::fmt::Display| Error::Setup(error.to_string());
        let sockets = Sockets::open(addresses, stun).map_err(|e| setup(&e))?;
        let mut rtc = RtcConfig::new()
            .set_dtls_cert(identity.certificate.clone())
            .set_fingerprint_verification(check)
            .build(Instant::now());
        sockets.offer_in(&mut rtc).map_err(Error::Setup)?;
        let mut change = rtc.sdp_api();
        change.add_channel(CHANNEL.into());
        let (offer, pending) = change
            .apply()
            .ok_or_else(|| Error::Setup("no offer".into()))?;
        let offer = serde_json::to_string(&offer).map_err(|e| setup(&e))?;
        let connection = Self {
            rtc,
            sockets,
            heard: None,
            pending: Some(pending),
            channel: None,
            frames: Reassembler::default(),
            protocol: PROTOCOL_VERSION,
            next_id: 0,
            answers: HashMap::new(),
            raw: HashMap::new(),
            digests: HashMap::new(),
            sames: std::collections::HashSet::new(),
            held: HashMap::new(),
            same_count: 0,
            refused: None,
            changed: false,
            farewell: None,
            phone: None,
        };
        Ok((connection, offer))
    }

    /// An offer from the one address of this machine that routes to `address`,
    /// which is unreachable when none does.
    fn offer_toward(
        identity: &Identity,
        address: SocketAddr,
        check: bool,
    ) -> Result<(Self, String), Error> {
        let from = address_toward(address).map_err(|_| Error::Unreachable(address))?;
        Self::offer_checking(identity, &[from], None, check)
    }

    /// A connection to the phone listening at `address`, with no relay and no
    /// STUN server: the offer is made as [`Connection::offer`] makes it and
    /// answered at once with the description both ends derive from `secret`,
    /// this client's fingerprint and `phone`'s. The caller then calls
    /// [`Connection::open`], [`Connection::hello`] and the asks as on a relayed
    /// connection. The phone's certificate is expected to be `phone`. The
    /// socket is on the address of this machine that routes to `address`.
    pub fn direct(
        identity: &Identity,
        secret: &[u8],
        phone: &str,
        address: SocketAddr,
    ) -> Result<Self, Error> {
        let (mut connection, offer) = Self::offer_toward(identity, address, true)?;
        let credentials = direct_credentials(secret, &identity.fingerprint(), phone);
        let description = direct_description(&credentials, phone, address);
        connection.take_answer(direct_answer(&offer, &description)?, Some(phone))?;
        Ok(connection)
    }

    /// A first pairing with the phone listening at `address`, with no relay:
    /// the invitation showing `secret` has been scanned, and the phone's
    /// listener admits checks under the credentials both derive from it and
    /// this client's fingerprint. The phone's certificate is not known yet, so
    /// the handshake takes whichever it presents and [`Connection::phone`]
    /// names it once [`Connection::open`] returns. Nothing about it is trusted
    /// until the phone's proof over that fingerprint verifies, so the caller
    /// proves the pairing before any other ask.
    pub fn direct_pairing(
        identity: &Identity,
        secret: &[u8],
        address: SocketAddr,
    ) -> Result<Self, Error> {
        let (mut connection, offer) = Self::offer_toward(identity, address, false)?;
        let credentials = pairing_credentials(secret, &identity.fingerprint());
        let description = direct_description(&credentials, UNSEEN_PHONE, address);
        connection.take_answer(direct_answer(&offer, &description)?, None)?;
        connection.phone = None;
        Ok(connection)
    }

    /// The phone's certificate fingerprint, in the spelling pins use: the one
    /// its answer named, or for a [`Connection::direct_pairing`] the one its
    /// handshake presented, once the channel is open.
    pub fn phone(&self) -> Option<&str> {
        self.phone.as_deref()
    }

    /// Take the phone's answer. With `expected`, an answer that names another
    /// certificate than the one this client paired with is refused. Returns the
    /// phone's fingerprint.
    pub fn accept_answer(&mut self, answer: &str, expected: Option<&str>) -> Result<String, Error> {
        let answer: SdpAnswer =
            serde_json::from_str(answer).map_err(|e| Error::Answer(e.to_string()))?;
        self.take_answer(answer, expected)
    }

    fn take_answer(&mut self, answer: SdpAnswer, expected: Option<&str>) -> Result<String, Error> {
        let phone = offered_fingerprint(&answer.to_sdp_string())
            .ok_or_else(|| Error::Answer("no fingerprint".into()))?;
        if expected.is_some_and(|expected| expected != phone) {
            return Err(Error::Answer("another phone answered".into()));
        }
        let pending = self
            .pending
            .take()
            .ok_or_else(|| Error::Answer("already answered".into()))?;
        self.rtc
            .sdp_api()
            .accept_answer(pending, answer)
            .map_err(|e| Error::Answer(e.to_string()))?;
        self.phone = Some(phone.clone());
        Ok(phone)
    }

    /// Wait for the data channel to open, for `limit` at most and for no longer
    /// than `quiet` without hearing from the phone, so a slow path is given the
    /// time it needs and a silent one is not. Fails with [`Error::NoPath`] when
    /// the phone was heard from, and with [`Error::TimedOut`] when it never was.
    pub fn open_while_heard(&mut self, quiet: Duration, limit: Duration) -> Result<(), Error> {
        let begun = Instant::now();
        loop {
            let deadline = (self.heard.unwrap_or(begun) + quiet).min(begun + limit);
            match self.open_by(deadline) {
                Err(Error::TimedOut) if self.heard.is_none() => return Err(Error::TimedOut),
                Err(Error::TimedOut) => {
                    let now = Instant::now();
                    let silent = self.heard.is_some_and(|heard| now >= heard + quiet);
                    if silent || now >= begun + limit {
                        return Err(Error::NoPath);
                    }
                }
                other => return other,
            }
        }
    }

    /// Wait for the data channel to open.
    pub fn open(&mut self, wait: Duration) -> Result<(), Error> {
        self.open_by(Instant::now() + wait)
    }

    fn open_by(&mut self, deadline: Instant) -> Result<(), Error> {
        self.pump(deadline, |this| this.channel.is_some())?;
        if self.phone.is_none() {
            self.phone = self
                .rtc
                .direct_api()
                .remote_dtls_fingerprint()
                .and_then(|presented| spelled(&presented.to_string()));
        }
        Ok(())
    }

    /// Answer the phone for `wait` with nothing asked, so an idle connection
    /// keeps its connectivity checks and is not ended by the phone's timeout.
    /// Fails with [`Error::Lost`] once the connection has ended.
    pub fn serve(&mut self, wait: Duration) -> Result<(), Error> {
        match self.pump(Instant::now() + wait, |_| false) {
            Err(Error::TimedOut) => Ok(()),
            other => other,
        }
    }

    /// The reason the phone gave for ending the connection, once it has.
    pub fn farewell(&self) -> Option<Farewell> {
        self.farewell.flatten()
    }

    /// Whether the phone said the library changed since the last call.
    pub fn take_changed(&mut self) -> bool {
        std::mem::take(&mut self.changed)
    }

    /// Say hello as a tool named `tool`, and speak the version the two share.
    pub fn hello(&mut self, tool: &str, version: &str, wait: Duration) -> Result<Hello, Error> {
        let result = self.ask_with("link.hello", &hello_params(tool, version), wait, false)?;
        let word = |key: &str| result[key].as_str().map(str::to_owned);
        let protocol = result["protocol"].as_u64().map(|p| p as u32);
        self.protocol = protocol.unwrap_or(PROTOCOL_VERSION);
        Ok(Hello {
            protocol: self.protocol,
            app: word("app").unwrap_or_default(),
            device: word("device"),
            methods: result["methods"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|name| name.as_str().map(str::to_owned))
                .collect(),
            direct: direct_address(&result["direct"]),
            direct_others: result["directOthers"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(direct_address)
                .collect(),
        })
    }

    /// One read, answered in the version the hello agreed.
    pub fn ask(&mut self, method: &str, params: &Value, wait: Duration) -> Result<Value, Error> {
        self.ask_with(method, params, wait, true)
    }

    /// An ask whose answer is raw bytes, such as `export.read`. An ask the
    /// phone answers in text is its error, or [`Error::Unreadable`] when the
    /// text is a result.
    pub fn ask_raw(
        &mut self,
        method: &str,
        params: &Value,
        wait: Duration,
    ) -> Result<Vec<u8>, Error> {
        let id = self.send(method, params, true)?;
        self.pump(Instant::now() + wait, |this| {
            this.raw.contains_key(&id) || this.answers.contains_key(&id) || this.refused.is_some()
        })?;
        self.refusal()?;
        if let Some(bytes) = self.raw.remove(&id) {
            return Ok(bytes);
        }
        self.digests.remove(&id);
        self.sames.remove(&id);
        match self.answers.remove(&id).expect("answered") {
            Err(error) => Err(Error::Remote(error)),
            Ok(_) => Err(Error::Unreadable(format!(
                "{method} answered text where bytes were expected"
            ))),
        }
    }

    /// Send one binary message, an inbound frame of an import. When the
    /// channel has no room for it the connection is driven until no more than
    /// [`DRAIN_TO`] is left unsent, as long as `wait` allows, and it is sent
    /// then. Returns once the channel has taken it; the phone reads binary
    /// messages and asks in the order they were sent.
    pub fn send_binary(&mut self, message: &[u8], wait: Duration) -> Result<(), Error> {
        let deadline = Instant::now() + wait;
        loop {
            let channel = self.channel.ok_or(Error::Lost(self.farewell()))?;
            let lost = Error::Lost(self.farewell());
            let taken = self
                .rtc
                .channel(channel)
                .ok_or(lost)?
                .write(true, message)
                .map_err(|e| Error::Unreadable(e.to_string()))?;
            if taken {
                return Ok(());
            }
            if self.unsent() <= DRAIN_TO {
                return Err(Error::Setup(format!(
                    "a message of {} bytes is more than the channel takes",
                    message.len()
                )));
            }
            self.pump(deadline, |this| this.unsent() <= DRAIN_TO)?;
        }
    }

    /// The bytes written to the channel and not yet sent.
    fn unsent(&mut self) -> usize {
        self.channel
            .and_then(|channel| self.rtc.channel(channel))
            .map_or(0, |mut channel| channel.buffered_amount())
    }

    /// A read the client keeps. It sends the digest of the result it holds for
    /// the same method and arguments as `have`, and a phone that finds its
    /// answer unchanged replies `same`, which this returns as the held result.
    pub fn ask_held(
        &mut self,
        method: &str,
        params: &Value,
        wait: Duration,
    ) -> Result<Value, Error> {
        let key = format!("{method} {params}");
        let have = self.held.get(&key).map(|(digest, _)| digest.clone());
        match self.ask_unless(method, params, have.as_deref(), wait)? {
            Some(Digested { value, digest }) => {
                if !digest.is_empty() {
                    self.held.insert(key, (digest, value.clone()));
                }
                Ok(value)
            }
            None => self
                .held
                .get(&key)
                .map(|(_, value)| value.clone())
                .ok_or_else(|| Error::Unreadable("same answered with nothing held".into())),
        }
    }

    /// A read whose result the caller keeps itself, `have` being the digest of
    /// the one it holds. None when the phone's answer is still that one, which
    /// is then not sent.
    pub fn ask_unless(
        &mut self,
        method: &str,
        params: &Value,
        have: Option<&str>,
        wait: Duration,
    ) -> Result<Option<Digested>, Error> {
        let id = self.send_have(method, params, true, have)?;
        self.pump(Instant::now() + wait, |this| {
            this.answers.contains_key(&id) || this.refused.is_some()
        })?;
        self.refusal()?;
        let answer = self.answers.remove(&id).expect("answered");
        let digest = self.digests.remove(&id).unwrap_or_default();
        if self.sames.remove(&id) {
            return Ok(None);
        }
        let value = answer.map_err(Error::Remote)?;
        Ok(Some(Digested { value, digest }))
    }

    /// How many asks the phone answered `same`, with no result sent.
    pub fn same_answers(&self) -> usize {
        self.same_count
    }

    /// A pairing method, which the phone answers before the hello in the
    /// oldest format, as one text message.
    pub fn ask_pairing(
        &mut self,
        method: &str,
        params: &Value,
        wait: Duration,
    ) -> Result<Value, Error> {
        self.ask_with(method, params, wait, false)
    }

    /// Several reads at once: up to [`MAX_OUTSTANDING`] are sent before the
    /// first reply is read, and the rest follow as replies free a place. The
    /// results come back in the order of `asks`.
    pub fn ask_all(
        &mut self,
        asks: &[(&str, Value)],
        wait: Duration,
    ) -> Result<Vec<Result<Value, String>>, Error> {
        let deadline = Instant::now() + wait;
        let mut queue = Asks::default();
        for (at, (method, params)) in asks.iter().enumerate() {
            queue.push(at, *method, params.clone());
        }
        let mut results = vec![None; asks.len()];
        while !queue.is_empty() {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(Error::TimedOut);
            }
            for (at, result) in self.turn(&mut queue, left)? {
                results[at] = Some(result);
            }
        }
        Ok(results
            .into_iter()
            .map(|result| result.expect("every ask answered"))
            .collect())
    }

    /// Send as many of `asks` as there is room for, then drive the connection
    /// until one sent is answered or `wait` passes, and hand back the answered
    /// ones in the order they were sent. On an error the unanswered asks stay
    /// in `asks`, for the caller to drop or to send on another connection.
    pub fn turn<T>(&mut self, asks: &mut Asks<T>, wait: Duration) -> Result<Answered<T>, Error> {
        asks.send_queued(|method, params| self.send(method, params, true))?;
        let pumped = self.pump(Instant::now() + wait, |this| {
            this.refused.is_some() || asks.ids().any(|id| this.answers.contains_key(&id))
        });
        match pumped {
            Ok(()) | Err(Error::TimedOut) => {}
            Err(error) => return Err(error),
        }
        self.refusal()?;
        Ok(asks.take_answered(|id| {
            let answer = self.answers.remove(&id)?;
            self.digests.remove(&id);
            self.sames.remove(&id);
            Some(answer)
        }))
    }

    fn ask_with(
        &mut self,
        method: &str,
        params: &Value,
        wait: Duration,
        versioned: bool,
    ) -> Result<Value, Error> {
        let id = self.send(method, params, versioned)?;
        self.pump(Instant::now() + wait, |this| {
            this.answers.contains_key(&id) || this.refused.is_some()
        })?;
        self.refusal()?;
        self.answers
            .remove(&id)
            .expect("answered")
            .map_err(Error::Remote)
    }

    fn refusal(&self) -> Result<(), Error> {
        match self.refused {
            Some((min, max)) => Err(Error::Refused { min, max }),
            None => Ok(()),
        }
    }

    fn send(&mut self, method: &str, params: &Value, versioned: bool) -> Result<u32, Error> {
        self.send_have(method, params, versioned, None)
    }

    fn send_have(
        &mut self,
        method: &str,
        params: &Value,
        versioned: bool,
        have: Option<&str>,
    ) -> Result<u32, Error> {
        let channel = self.channel.ok_or(Error::Lost(self.farewell()))?;
        self.next_id += 1;
        let id = self.next_id;
        let mut text = ask_have(id, method, params, self.protocol, have);
        if !versioned {
            let mut value: Value = serde_json::from_str(&text).expect("an ask is JSON");
            value
                .as_object_mut()
                .expect("an ask is an object")
                .remove("protocol");
            text = value.to_string();
        }
        let lost = Error::Lost(self.farewell());
        self.rtc
            .channel(channel)
            .ok_or(lost)?
            .write(false, text.as_bytes())
            .map_err(|e| Error::Unreadable(e.to_string()))?;
        Ok(id)
    }

    /// Drive the connection until `done` holds, the connection ends or
    /// `deadline` passes.
    fn pump(
        &mut self,
        deadline: Instant,
        mut done: impl FnMut(&mut Self) -> bool,
    ) -> Result<(), Error> {
        let mut buffer = vec![0u8; 2000];
        while !done(self) {
            if self.farewell.is_some() || !self.rtc.is_alive() {
                return Err(Error::Lost(self.farewell()));
            }
            if Instant::now() >= deadline {
                return Err(Error::TimedOut);
            }
            match self
                .rtc
                .poll_output()
                .map_err(|e| Error::Unreadable(e.to_string()))?
            {
                Output::Transmit(out) => {
                    self.sockets
                        .send(&out.contents, out.source, out.destination);
                }
                Output::Event(event) => self.take(event)?,
                Output::Timeout(at) => {
                    let wait = at
                        .saturating_duration_since(Instant::now())
                        .clamp(Duration::from_millis(1), POLL);
                    buffer.resize(2000, 0);
                    let input = match self.sockets.receive(&mut buffer, wait) {
                        Arrival::Packet { len, source, local } => {
                            buffer.truncate(len);
                            Input::Receive(
                                Instant::now(),
                                Receive {
                                    proto: Protocol::Udp,
                                    source,
                                    destination: local,
                                    contents: buffer.as_slice().try_into().map_err(
                                        |e: str0m::error::NetError| {
                                            Error::Unreadable(e.to_string())
                                        },
                                    )?,
                                },
                            )
                        }
                        Arrival::Idle => Input::Timeout(Instant::now()),
                        Arrival::Ended => return Err(Error::Lost(None)),
                    };
                    if matches!(input, Input::Receive(..)) && self.rtc.accepts(&input) {
                        self.heard = Some(Instant::now());
                    }
                    self.rtc
                        .handle_input(input)
                        .map_err(|e| Error::Unreadable(e.to_string()))?;
                }
            }
        }
        Ok(())
    }

    fn take(&mut self, event: Event) -> Result<(), Error> {
        match event {
            Event::ChannelOpen(id, _) => self.channel = Some(id),
            Event::ChannelData(data) if data.binary => match self.frames.push(&data.data) {
                Ok(Some((id, Body::Text(text)))) => self.read(&text, Some(id)),
                Ok(Some((id, Body::Raw(bytes)))) => {
                    self.raw.insert(id, bytes);
                }
                Ok(None) => {}
                Err(error) => return Err(Error::Unreadable(format!("{error:?}"))),
            },
            Event::ChannelData(data) => {
                let text = String::from_utf8_lossy(&data.data).into_owned();
                self.read(&text, None);
            }
            _ => {}
        }
        Ok(())
    }

    fn read(&mut self, text: &str, framed_id: Option<u32>) {
        match parse_reply(text) {
            Some(Reply::Answer { id, result, digest }) => {
                let id = framed_id.unwrap_or(id);
                self.digests.insert(id, digest);
                self.answers.insert(id, Ok(result));
            }
            Some(Reply::Same { id }) => {
                let id = framed_id.unwrap_or(id);
                self.sames.insert(id);
                self.same_count += 1;
                self.answers.insert(id, Ok(Value::Null));
            }
            Some(Reply::Error { id, error }) => {
                self.answers.insert(framed_id.unwrap_or(id), Err(error));
            }
            Some(Reply::Refused { min, max }) => self.refused = Some((min, max)),
            Some(Reply::Farewell(reason)) => self.farewell = Some(reason),
            Some(Reply::Changed) => self.changed = true,
            None => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::{Asks, MAX_OUTSTANDING, new_code, spelled_code};
    use crate::pairing::{CODE_ALPHABET, CODE_CHARS, normalised_code};

    /// Scenario: more reads are queued than a connection may have outstanding,
    /// and a later one is answered first. Expected behaviour: only the limit is
    /// sent, each reply frees one place for the next in order, and a lost
    /// connection takes the sent reads and leaves the queued ones.
    #[test]
    fn reads_past_the_outstanding_limit_wait_for_a_reply_to_free_a_place() {
        let mut asks = Asks::default();
        for at in 0..MAX_OUTSTANDING + 3 {
            asks.push(at, "feed.page", Value::Null);
        }
        let mut next_id = 0;
        let mut send = |asks: &mut Asks<usize>| {
            let before = next_id;
            asks.send_queued(|_, _| {
                next_id += 1;
                Ok(next_id)
            })
            .unwrap();
            next_id - before
        };
        assert_eq!(send(&mut asks) as usize, MAX_OUTSTANDING);
        assert_eq!(send(&mut asks), 0);

        let answered = asks.take_answered(|id| (id == 5).then_some(()));
        assert_eq!(answered, [(4, ())]);
        assert_eq!(send(&mut asks), 1);

        assert_eq!(asks.drop_sent().len(), MAX_OUTSTANDING);
        assert!(!asks.is_empty());
        assert_eq!(send(&mut asks), 2);
        assert_eq!(asks.drop_all().len(), 2);
        assert!(asks.is_empty());
    }

    /// Scenario: a fresh code, spelled for the athlete and typed back.
    /// Expected behaviour: it holds only characters the phone's keyboard types,
    /// and the phone reads the spelled form back as the same code.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_new_code_spelled_in_fours_reads_back_as_itself() {
        let code = new_code().unwrap();
        assert_eq!(code.len(), CODE_CHARS);
        assert!(
            code.bytes().all(|byte| CODE_ALPHABET.contains(&byte)),
            "{code}"
        );
        let spelled = spelled_code(&code);
        assert_eq!(
            spelled.split('-').map(str::len).collect::<Vec<_>>(),
            [4, 4, 4]
        );
        assert_eq!(normalised_code(&spelled), Some(code));
    }
}
