//! A WebRTC client of the link, for a program that is not the phone's own page.
//!
//! The client offers a data channel and the phone answers it, as the page does.
//! Setup travels by the relay, which this module leaves to its caller: it makes
//! the offer text and takes the answer text, and the caller moves both. After
//! the answer the two talk directly, over the host address of the client's
//! socket and the public one a STUN server reports.
//!
//! Everything blocks the calling thread. [`Connection::ask_all`] sends up to
//! [`MAX_OUTSTANDING`] asks before it reads, because a lone ask costs a round
//! trip and asks in flight arrive a few milliseconds apart.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::time::{Duration, Instant};

use serde_json::Value;
use str0m::change::{SdpAnswer, SdpPendingOffer};
use str0m::channel::ChannelId;
use str0m::config::DtlsCert;
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, Input, Output, Rtc, RtcConfig};

use crate::frames::{Body, Reassembler};
use crate::pairing::{SECRET_BYTES, encode_secret, fingerprint_of, offered_fingerprint};
use crate::request::{
    Farewell, MAX_OUTSTANDING, PROTOCOL_VERSION, Reply, ask, hello_params, parse_reply,
};
use crate::stun::{Stun, mapped_address};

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
    let mut secret = [0u8; SECRET_BYTES];
    let mut room = [0u8; 16];
    getrandom::fill(&mut secret)
        .and_then(|()| getrandom::fill(&mut room))
        .map_err(|error| Error::Setup(error.to_string()))?;
    let room = encode_secret(&room);
    let text = crate::invite::invitation(&room, &secret, &identity.fingerprint(), now, scope);
    Ok(Invitation { room, secret, text })
}

/// The label of the data channel the client opens.
pub const CHANNEL: &str = "veloq";

/// The longest one wait on the socket, so a stalled timer cannot hold the loop.
const POLL: Duration = Duration::from_millis(50);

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
    /// The connection ended. The phone's reason when it gave one.
    Lost(Option<Farewell>),
    /// The phone does not speak a version this client speaks, and names its own
    /// range.
    Refused { min: u32, max: u32 },
    /// The phone answered the ask with an error.
    Remote(String),
    /// A frame could not be read, or the phone sent something unreadable.
    Unreadable(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Setup(why) => write!(f, "could not set up the connection: {why}"),
            Self::Answer(why) => write!(f, "the phone's answer was refused: {why}"),
            Self::TimedOut => f.write_str("the phone did not answer in time: open Veloq on it"),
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

/// The address of this machine that routes toward the internet, which the
/// phone can reach when the two share a network. The loopback address when no
/// route is up.
pub fn local_address() -> IpAddr {
    let route = UdpSocket::bind("0.0.0.0:0").and_then(|socket| {
        socket.connect("192.0.2.1:9")?;
        socket.local_addr()
    });
    route.map_or(IpAddr::from([127, 0, 0, 1]), |address| address.ip())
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
}

/// A client's connection to one phone.
pub struct Connection {
    rtc: Rtc,
    socket: UdpSocket,
    local: SocketAddr,
    pending: Option<SdpPendingOffer>,
    channel: Option<ChannelId>,
    frames: Reassembler,
    protocol: u32,
    next_id: u32,
    answers: HashMap<u32, Result<Value, String>>,
    refused: Option<(u32, u32)>,
    changed: bool,
    farewell: Option<Option<Farewell>>,
    phone: Option<String>,
}

impl Connection {
    /// Make an offer presenting `identity`, from a socket bound on `bind`. With
    /// `stun`, the public address that server reports is offered beside the
    /// local one. Returns the connection and the offer text to send the phone.
    pub fn offer(
        identity: &Identity,
        bind: IpAddr,
        stun: Option<Stun>,
    ) -> Result<(Self, String), Error> {
        crypto();
        let setup = |error: &dyn std::fmt::Display| Error::Setup(error.to_string());
        let socket = UdpSocket::bind(SocketAddr::new(bind, 0)).map_err(|e| setup(&e))?;
        let local = socket.local_addr().map_err(|e| setup(&e))?;
        let mut rtc = RtcConfig::new()
            .set_dtls_cert(identity.certificate.clone())
            .build(Instant::now());
        rtc.add_local_candidate(Candidate::host(local, "udp").map_err(|e| setup(&e))?);
        if let Some(stun) = stun
            && let Some(public) = mapped_address(&socket, stun)
            && let Ok(reflexive) = Candidate::server_reflexive(public, local, "udp")
        {
            rtc.add_local_candidate(reflexive);
        }
        let mut change = rtc.sdp_api();
        change.add_channel(CHANNEL.into());
        let (offer, pending) = change
            .apply()
            .ok_or_else(|| Error::Setup("no offer".into()))?;
        let offer = serde_json::to_string(&offer).map_err(|e| setup(&e))?;
        let connection = Self {
            rtc,
            socket,
            local,
            pending: Some(pending),
            channel: None,
            frames: Reassembler::default(),
            protocol: PROTOCOL_VERSION,
            next_id: 0,
            answers: HashMap::new(),
            refused: None,
            changed: false,
            farewell: None,
            phone: None,
        };
        Ok((connection, offer))
    }

    /// Take the phone's answer. With `expected`, an answer that names another
    /// certificate than the one this client paired with is refused. Returns the
    /// phone's fingerprint.
    pub fn accept_answer(&mut self, answer: &str, expected: Option<&str>) -> Result<String, Error> {
        let answer: SdpAnswer =
            serde_json::from_str(answer).map_err(|e| Error::Answer(e.to_string()))?;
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

    /// Wait for the data channel to open.
    pub fn open(&mut self, wait: Duration) -> Result<(), Error> {
        self.pump(Instant::now() + wait, |this| this.channel.is_some())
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
        })
    }

    /// One read, answered in the version the hello agreed.
    pub fn ask(&mut self, method: &str, params: &Value, wait: Duration) -> Result<Value, Error> {
        self.ask_with(method, params, wait, true)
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
        let mut ids = Vec::with_capacity(asks.len());
        let mut sent = 0;
        while ids.len() < asks.len() || ids.iter().any(|id| !self.answers.contains_key(id)) {
            self.refusal()?;
            let waiting = ids
                .iter()
                .filter(|id| !self.answers.contains_key(*id))
                .count();
            if sent < asks.len() && waiting < MAX_OUTSTANDING {
                let (method, params) = &asks[sent];
                ids.push(self.send(method, params, true)?);
                sent += 1;
                continue;
            }
            let before = self.answers.len();
            self.pump(deadline, |this| {
                this.answers.len() > before || this.refused.is_some()
            })?;
        }
        ids.iter()
            .map(|id| {
                self.refusal()?;
                Ok(self.answers.remove(id).expect("every id answered"))
            })
            .collect()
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
        let channel = self.channel.ok_or(Error::Lost(self.farewell()))?;
        self.next_id += 1;
        let id = self.next_id;
        let mut text = ask(id, method, params, self.protocol);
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
    fn pump(&mut self, deadline: Instant, done: impl Fn(&Self) -> bool) -> Result<(), Error> {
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
                    let _ = self.socket.send_to(&out.contents, out.destination);
                }
                Output::Event(event) => self.take(event)?,
                Output::Timeout(at) => {
                    let wait = at
                        .saturating_duration_since(Instant::now())
                        .clamp(Duration::from_millis(1), POLL);
                    self.socket
                        .set_read_timeout(Some(wait))
                        .map_err(|e| Error::Setup(e.to_string()))?;
                    buffer.resize(2000, 0);
                    let input = match self.socket.recv_from(&mut buffer) {
                        Ok((n, source)) => {
                            buffer.truncate(n);
                            Input::Receive(
                                Instant::now(),
                                Receive {
                                    proto: Protocol::Udp,
                                    source,
                                    destination: self.local,
                                    contents: buffer.as_slice().try_into().map_err(
                                        |e: str0m::error::NetError| {
                                            Error::Unreadable(e.to_string())
                                        },
                                    )?,
                                },
                            )
                        }
                        Err(_) => Input::Timeout(Instant::now()),
                    };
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
                Ok(Some((_, Body::Raw(_))) | None) => {}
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
            Some(Reply::Answer { id, result }) => {
                self.answers.insert(framed_id.unwrap_or(id), Ok(result));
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
