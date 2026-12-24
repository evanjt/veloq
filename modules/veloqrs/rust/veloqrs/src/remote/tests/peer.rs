//! A browser stand-in offers over loopback UDP and asks over the data channel.

use super::super::protocol::{
    FRAME_BYTES, FRAME_GZIP, FRAME_HEADER_BYTES, FRAME_LAST, FRAME_VERSION,
};
use super::*;
use crate::poison::Recover;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, AtomicUsize};

use str0m::Candidate;
use str0m::change::SdpPendingOffer;

const ASK: &str = r#"{"id":1,"method":"feed.page","protocol":3}"#;

/// Answers every request with a fixed reply, pins a set the test controls,
/// and counts the connections it saw.
struct TestGate {
    pinned: Mutex<Vec<String>>,
    /// Pin checks to answer before every later one is refused, for a device
    /// removed while its connection comes up.
    allow_checks: Option<AtomicUsize>,
    sealed_only: bool,
    connected: AtomicUsize,
    /// The route each connection came up by.
    routes: Mutex<Vec<Route>>,
    disconnected: AtomicUsize,
    /// Calls of `answer` that returned.
    answered: AtomicUsize,
    /// The stamp `changed` reports.
    stamp: AtomicU64,
    /// Binary messages the peer passed on, with the fingerprint each came from.
    frames: Mutex<Vec<(String, Vec<u8>)>>,
    /// The connections the gate saw come up, by id, in order.
    opened: Mutex<Vec<u32>>,
    /// The connections the gate saw end, by id, with the reason each ended for.
    closed: Mutex<Vec<(u32, Option<DisconnectReason>)>>,
}

impl TestGate {
    fn pinning(fingerprint: Option<&str>) -> Arc<Self> {
        Arc::new(Self {
            pinned: Mutex::new(fingerprint.into_iter().map(String::from).collect()),
            allow_checks: None,
            sealed_only: false,
            connected: AtomicUsize::new(0),
            routes: Mutex::new(Vec::new()),
            disconnected: AtomicUsize::new(0),
            answered: AtomicUsize::new(0),
            stamp: AtomicU64::new(1),
            frames: Mutex::new(Vec::new()),
            opened: Mutex::new(Vec::new()),
            closed: Mutex::new(Vec::new()),
        })
    }
}

impl Gate for TestGate {
    fn is_pinned(&self, fingerprint: &str) -> bool {
        if let Some(left) = &self.allow_checks
            && left
                .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
                .is_err()
        {
            return false;
        }
        self.pinned.lock().unwrap().iter().any(|p| p == fingerprint)
    }
    fn requires_sealed(&self, _fingerprint: &str) -> bool {
        self.sealed_only
    }
    fn waits_on_phone(&self, request: &str) -> bool {
        serde_json::from_str::<serde_json::Value>(request)
            .is_ok_and(|ask| ask["method"] == "ask_phone")
    }
    fn answer(&self, _presented: &str, _local: &str, request: &str) -> String {
        let reply = self.reply(request);
        self.answered.fetch_add(1, Ordering::SeqCst);
        reply
    }
    fn connected(
        &self,
        id: u32,
        _fingerprint: &str,
        _from: Option<SocketAddr>,
        _local: SocketAddr,
        route: Route,
    ) {
        self.connected.fetch_add(1, Ordering::SeqCst);
        self.routes.lock().unwrap().push(route);
        self.opened.lock().unwrap().push(id);
    }
    fn disconnected(&self, id: u32, _fingerprint: &str, reason: Option<DisconnectReason>) {
        self.disconnected.fetch_add(1, Ordering::SeqCst);
        self.closed.lock().unwrap().push((id, reason));
    }
    fn changed(&self) -> Option<u64> {
        Some(self.stamp.load(Ordering::SeqCst))
    }
    fn frame(&self, presented: &str, bytes: &[u8]) {
        self.frames
            .lock()
            .unwrap()
            .push((presented.to_owned(), bytes.to_vec()));
    }
}

impl TestGate {
    fn reply(&self, request: &str) -> String {
        if let Ok(ask) = serde_json::from_str::<serde_json::Value>(request) {
            match ask["method"].as_str() {
                Some("sleep" | "ask_phone") => {
                    std::thread::sleep(Duration::from_millis(
                        ask["params"]["ms"].as_u64().unwrap(),
                    ));
                    return serde_json::json!({ "id": ask["id"], "result": "slept" }).to_string();
                }
                Some("echo") => {
                    return serde_json::json!({ "id": ask["id"], "result": "echoed" }).to_string();
                }
                Some("explode") => panic!("a read that panics"),
                _ => {}
            }
        }
        if let Ok(ask) = serde_json::from_str::<serde_json::Value>(request)
            && ask["method"] == "blob"
        {
            let size = ask["params"]["size"].as_u64().unwrap() as usize;
            let text = match ask["params"]["kind"].as_str() {
                Some("noise") => noise(size),
                _ => "0123456789".repeat(size / 10),
            };
            return serde_json::json!({ "id": ask["id"], "result": text }).to_string();
        }
        format!("answered {request}")
    }
}

/// Text that gzip cannot shrink much, so a reply of it stays large on the wire.
fn noise(size: usize) -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut state = 0x9E37_79B9u32;
    (0..size)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            char::from(ALPHABET[(state >> 8) as usize % ALPHABET.len()])
        })
        .collect()
}

fn certificate() -> DtlsCert {
    crate::remote::install_crypto();
    str0m::crypto::from_feature_flags()
        .dtls_provider
        .generate_certificate()
        .expect("certificate")
}

struct Browser {
    rtc: Rtc,
    socket: UdpSocket,
    pending: Option<SdpPendingOffer>,
    fingerprint: String,
    /// Replies that arrived as text messages, in the order they arrived.
    texts: Vec<String>,
    /// Binary messages sent once the channel opens, before any ask.
    uploads: Vec<Vec<u8>>,
    /// The channel the phone opened, once it has.
    channel: Option<ChannelId>,
}

impl Browser {
    fn new() -> (Self, String) {
        Self::with_certificate(certificate())
    }

    /// A browser presenting `cert`, so a second connection can be the same device.
    fn with_certificate(cert: DtlsCert) -> (Self, String) {
        crate::remote::install_crypto();
        let socket = UdpSocket::bind("127.0.0.1:0").unwrap();
        let mut rtc = RtcConfig::new().set_dtls_cert(cert).build(Instant::now());
        rtc.add_local_candidate(Candidate::host(socket.local_addr().unwrap(), "udp").unwrap());
        let mut change = rtc.sdp_api();
        change.add_channel("library".into());
        let (offer, pending) = change.apply().expect("an offer");
        let shown = rtc.direct_api().local_dtls_fingerprint().to_string();
        let (hash, hex) = shown.split_once(' ').unwrap();
        let fingerprint = normalise(hash, hex);
        let offer = serde_json::to_string(&offer).unwrap();
        (
            Self {
                rtc,
                socket,
                pending: Some(pending),
                fingerprint,
                texts: Vec::new(),
                uploads: Vec::new(),
                channel: None,
            },
            offer,
        )
    }

    fn take_answer(&mut self, answer: &str) {
        let answer: SdpAnswer = serde_json::from_str(answer).unwrap();
        self.rtc
            .sdp_api()
            .accept_answer(self.pending.take().unwrap(), answer)
            .unwrap();
    }

    /// Drive the connection until `until` is true or it ends. Sends `ask` once
    /// the channel opens, and returns every reply the channel carried.
    fn run(&mut self, ask: &str, until: Duration) -> (bool, Vec<Vec<u8>>) {
        self.run_asks(&[ask.to_string()], 1, until)
    }

    /// As `run`, sending every ask once the channel opens and stopping once
    /// `want` replies are complete, a reply being complete at its last frame.
    fn run_asks(&mut self, asks: &[String], want: usize, until: Duration) -> (bool, Vec<Vec<u8>>) {
        self.run_script(asks, &[], Duration::ZERO, want, until)
    }

    /// As `run_asks`, and `late` is sent once the channel has been open for
    /// `late_after`.
    fn run_script(
        &mut self,
        asks: &[String],
        late: &[String],
        late_after: Duration,
        want: usize,
        until: Duration,
    ) -> (bool, Vec<Vec<u8>>) {
        let mut complete = 0;
        let started = Instant::now();
        let mut opened = false;
        let mut open_at: Option<(ChannelId, Instant)> = None;
        let mut replies = Vec::new();
        let mut buf = vec![0u8; 2000];
        let local = self.socket.local_addr().unwrap();
        while started.elapsed() < until && self.rtc.is_alive() && complete < want {
            match self.rtc.poll_output().unwrap() {
                Output::Transmit(out) => {
                    let _ = self.socket.send_to(&out.contents, out.destination);
                }
                Output::Event(Event::ChannelOpen(id, _)) => {
                    opened = true;
                    self.channel = Some(id);
                    open_at = Some((id, Instant::now()));
                    for upload in &self.uploads {
                        self.rtc.channel(id).unwrap().write(true, upload).unwrap();
                    }
                    for ask in asks {
                        self.rtc
                            .channel(id)
                            .unwrap()
                            .write(false, ask.as_bytes())
                            .unwrap();
                    }
                }
                Output::Event(Event::ChannelData(data)) => {
                    if data.binary {
                        if data.data[1] & FRAME_LAST != 0 {
                            complete += 1;
                        }
                        replies.push(data.data);
                    } else {
                        complete += 1;
                        self.texts.push(String::from_utf8(data.data).unwrap());
                    }
                }
                Output::Event(_) => {}
                Output::Timeout(at) => {
                    if let Some((id, since)) = open_at
                        && !late.is_empty()
                        && since.elapsed() >= late_after
                    {
                        open_at = None;
                        for ask in late {
                            self.rtc
                                .channel(id)
                                .unwrap()
                                .write(false, ask.as_bytes())
                                .unwrap();
                        }
                    }
                    let wait = at
                        .saturating_duration_since(Instant::now())
                        .clamp(Duration::from_millis(1), Duration::from_millis(50));
                    self.socket.set_read_timeout(Some(wait)).unwrap();
                    buf.resize(2000, 0);
                    let input = match self.socket.recv_from(&mut buf) {
                        Ok((n, source)) => {
                            buf.truncate(n);
                            Input::Receive(
                                Instant::now(),
                                Receive {
                                    proto: Protocol::Udp,
                                    source,
                                    destination: local,
                                    contents: buf.as_slice().try_into().unwrap(),
                                },
                            )
                        }
                        Err(_) => Input::Timeout(Instant::now()),
                    };
                    if self.rtc.handle_input(input).is_err() {
                        break;
                    }
                }
            }
        }
        (opened, replies)
    }
}

#[path = "export_link.rs"]
mod export_link;

#[path = "link_client.rs"]
mod link_client;

fn loopback() -> IpAddr {
    "127.0.0.1".parse().unwrap()
}

/// Scenario: a pinned browser sends two binary messages and then a text ask.
/// Expected behaviour: the gate is handed both messages whole, in order, under
/// the browser's fingerprint, and the text ask is answered as before.
#[test]
fn binary_data_from_a_pinned_browser_reaches_the_gate_whole_and_in_order() {
    let (mut browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some(&browser.fingerprint));
    let (answer, peer) =
        accept(&offer, certificate(), &[loopback()], gate.clone(), None).expect("accepted");
    browser.take_answer(&answer);
    let first = vec![1u8; 16 * 1024 + 10];
    let second = vec![2u8; 700];
    browser.uploads = vec![first.clone(), second.clone()];

    let (opened, replies) = browser.run(ASK, Duration::from_secs(10));

    assert!(opened);
    assert_eq!(joined(&replies)[&0], format!("answered {ASK}"));
    let held = gate.frames.lock().unwrap().clone();
    assert_eq!(
        held,
        vec![
            (browser.fingerprint.clone(), first),
            (browser.fingerprint.clone(), second)
        ]
    );
    peer.stop(DisconnectReason::Disconnected);
}

#[test]
fn a_pinned_browser_gets_an_answer_over_the_channel() {
    let (mut browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some(&browser.fingerprint));
    let (answer, peer) =
        accept(&offer, certificate(), &[loopback()], gate.clone(), None).expect("accepted");
    browser.take_answer(&answer);

    let (opened, replies) = browser.run(ASK, Duration::from_secs(10));
    assert!(opened);
    assert_eq!(joined(&replies)[&0], format!("answered {ASK}"));
    assert_eq!(gate.connected.load(Ordering::SeqCst), 1);
    assert_eq!(*gate.routes.lock().unwrap(), [Route::Relay]);

    peer.stop(DisconnectReason::Disconnected);
    assert_eq!(gate.disconnected.load(Ordering::SeqCst), 1);
}

/// The replies a browser holds, each frame set joined and inflated as the
/// page does, keyed by request id. Every frame is checked against the limit.
fn joined(messages: &[Vec<u8>]) -> std::collections::BTreeMap<u32, String> {
    let mut parts: std::collections::HashMap<u32, (Vec<u8>, u32)> = Default::default();
    let mut done = std::collections::BTreeMap::new();
    for frame in messages {
        assert!(
            frame.len() <= FRAME_BYTES,
            "a frame of {} bytes",
            frame.len()
        );
        assert_eq!(frame[0], FRAME_VERSION);
        let id = u32::from_be_bytes(frame[2..6].try_into().unwrap());
        let seq = u32::from_be_bytes(frame[6..10].try_into().unwrap());
        let (body, next) = parts.entry(id).or_default();
        assert_eq!(seq, *next, "frames of {id} out of order");
        *next += 1;
        body.extend_from_slice(&frame[FRAME_HEADER_BYTES..]);
        if frame[1] & FRAME_LAST != 0 {
            let (body, _) = parts.remove(&id).unwrap();
            let text = if frame[1] & FRAME_GZIP != 0 {
                let mut text = String::new();
                std::io::Read::read_to_string(
                    &mut flate2::read::GzDecoder::new(&body[..]),
                    &mut text,
                )
                .unwrap();
                text
            } else {
                String::from_utf8(body).unwrap()
            };
            done.insert(id, text);
        }
    }
    done
}

fn blob(id: u64, size: usize, kind: &str) -> String {
    serde_json::json!({ "id": id, "method": "blob", "protocol": 3, "params": { "size": size, "kind": kind } })
        .to_string()
}

fn result_of(reply: &str) -> String {
    serde_json::from_str::<serde_json::Value>(reply).unwrap()["result"]
        .as_str()
        .unwrap()
        .to_string()
}

/// Scenario: a reply is larger than the data channel's send buffer even
/// gzipped. Expected behaviour: it arrives whole and byte for byte, in frames
/// none over the limit.
#[test]
fn a_reply_larger_than_the_send_buffer_arrives_whole() {
    let (mut browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some(&browser.fingerprint));
    let (answer, peer) =
        accept(&offer, certificate(), &[loopback()], gate, None).expect("accepted");
    browser.take_answer(&answer);

    let size = 300 * 1024;
    let (_opened, messages) =
        browser.run_asks(&[blob(1, size, "noise")], 1, Duration::from_secs(20));
    assert!(messages.len() > 8);
    let replies = joined(&messages);
    assert_eq!(result_of(&replies[&1]), noise(size));
    peer.stop(DisconnectReason::Disconnected);
}

#[test]
fn an_unpinned_browser_is_refused_before_any_answer() {
    let (_browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some("sha-256 00:11"));
    let refused = accept(&offer, certificate(), &[loopback()], gate.clone(), None);
    assert_eq!(refused.err(), Some(Refusal::NotPinned));
    assert_eq!(gate.connected.load(Ordering::SeqCst), 0);
}

#[test]
fn a_device_removed_while_it_connects_gets_no_byte() {
    let (mut browser, offer) = Browser::new();
    let gate = Arc::new(TestGate {
        pinned: Mutex::new(vec![browser.fingerprint.clone()]),
        allow_checks: Some(AtomicUsize::new(1)),
        sealed_only: false,
        connected: AtomicUsize::new(0),
        routes: Mutex::new(Vec::new()),
        disconnected: AtomicUsize::new(0),
        answered: AtomicUsize::new(0),
        stamp: AtomicU64::new(1),
        frames: Mutex::new(Vec::new()),
        opened: Mutex::new(Vec::new()),
        closed: Mutex::new(Vec::new()),
    });
    let (answer, peer) =
        accept(&offer, certificate(), &[loopback()], gate.clone(), None).expect("accepted");
    browser.take_answer(&answer);

    let (_opened, replies) = browser.run(ASK, Duration::from_millis(700));
    assert!(
        replies.is_empty(),
        "a removed device was answered: {replies:?}"
    );
    assert_eq!(gate.connected.load(Ordering::SeqCst), 0);
    peer.stop(DisconnectReason::Disconnected);
}

#[test]
fn a_malformed_offer_is_refused() {
    let gate = TestGate::pinning(None);
    assert!(matches!(
        accept("not json", certificate(), &[loopback()], gate, None),
        Err(Refusal::Malformed(_))
    ));
}

fn echo(id: u64) -> String {
    serde_json::json!({ "id": id, "method": "echo", "protocol": 3 }).to_string()
}

/// The worker threads are shared by every connection in the process, so a
/// test that counts on them being free holds this while it runs.
static WORKERS: Mutex<()> = Mutex::new(());

/// A pinned browser and the connection serving it, with the workers held.
fn linked() -> (
    Browser,
    Arc<TestGate>,
    Peer,
    std::sync::MutexGuard<'static, ()>,
) {
    let held = WORKERS.lock_recover();
    let (mut browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some(&browser.fingerprint));
    let (answer, peer) =
        accept(&offer, certificate(), &[loopback()], gate.clone(), None).expect("accepted");
    browser.take_answer(&answer);
    (browser, gate, peer, held)
}

/// A channel id, which str0m hands out only for a channel it opened.
fn some_channel() -> ChannelId {
    let mut rtc = RtcConfig::new().build(Instant::now());
    let mut change = rtc.sdp_api();
    let id = change.add_channel("library".into());
    let _ = change.apply();
    id
}

fn ask_phone(id: u64, ms: u64) -> String {
    serde_json::json!({ "id": id, "method": "ask_phone", "protocol": 3, "params": { "ms": ms } })
        .to_string()
}

/// Scenario: more asks wait on the phone's app than the pool has workers.
/// Expected behaviour: a plain read of another connection is still answered
/// within a second, because an ask that waits on the app holds no worker.
#[test]
fn asks_waiting_on_the_phone_leave_the_workers_free() {
    let _held = WORKERS.lock_recover();
    let gate = TestGate::pinning(None);
    let (waiting, _waiting_replies) = Conn::new(gate.clone(), "presented", "local");
    let (reading, replies) = Conn::new(gate, "other", "local");
    let pool = Pool::shared().expect("a pool");
    let channel = some_channel();
    for id in 1..=3u64 {
        assert!(waiting.submit(&pool, channel, Some(id), &ask_phone(id, 3000)));
    }
    assert!(reading.submit(&pool, channel, Some(9), &echo(9)));
    let reply = replies
        .recv_timeout(Duration::from_secs(1))
        .expect("the plain read is answered while the phone is asked");
    assert!(matches!(reply.1, Answer::Text(ref text) if text.contains("echoed")));
    waiting.close();
    reading.close();
}

/// Scenario: a browser asks for large replies and never reads them, so every
/// reply waits in the phone's send queue. Expected behaviour: asks whose
/// replies are still unsent count as outstanding, so the seventeenth is
/// refused, and one is admitted again once a reply's last frame is written.
#[test]
fn an_ask_whose_reply_is_unsent_still_counts_as_outstanding() {
    let _held = WORKERS.lock_recover();
    let gate = TestGate::pinning(None);
    let (asks, replies) = Conn::new(gate, "presented", "local");
    let pool = Pool::shared().expect("a pool");
    let channel = some_channel();
    for id in 1..=16u64 {
        assert!(asks.submit(&pool, channel, Some(id), &echo(id)));
    }
    let mut held = Vec::new();
    while held.len() < 16 {
        held.push(
            replies
                .recv_timeout(Duration::from_secs(10))
                .expect("a reply"),
        );
    }
    assert!(
        !asks.submit(&pool, channel, Some(17), &echo(17)),
        "sixteen replies are waiting to be written"
    );
    asks.release(1);
    assert!(asks.submit(&pool, channel, Some(17), &echo(17)));
    asks.close();
}

/// Scenario: a browser asks sixteen large reads and never reads a reply, so
/// the outbox's channel never drains. Expected behaviour: every reply waits in
/// the outbox and none is released, the seventeenth ask is refused so it is
/// answered busy, and the outbox holds no more than sixteen replies' bytes.
#[test]
fn an_outbox_behind_a_channel_that_never_drains_stays_within_sixteen_replies() {
    const SIZE: usize = 256 * 1024;
    let _held = WORKERS.lock_recover();
    let gate = TestGate::pinning(None);
    let (asks, replies) = Conn::new(gate, "presented", "local");
    let admitted = Admitted {
        fingerprint: "presented".into(),
        asks: Arc::clone(&asks),
        replies,
    };
    let pool = Pool::shared().expect("a pool");
    let channel = some_channel();
    let mut outbox = Outbox::default();
    for id in 1..=16u64 {
        assert!(asks.submit(&pool, channel, Some(id), &blob(id, SIZE, "noise")));
    }
    let queued = |outbox: &Outbox| outbox.frames.iter().filter(|(_, _, last, _)| *last).count();
    for _ in 0..4000 {
        if queued(&outbox) == 16 {
            break;
        }
        admitted.collect(&mut outbox);
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(queued(&outbox), 16, "replies never came");
    assert_eq!(outbox.take_released(), 0, "nothing was written");

    assert!(
        !asks.submit(&pool, channel, Some(17), &blob(17, SIZE, "noise")),
        "the seventeenth ask is refused while sixteen replies are unsent"
    );
    outbox.push(channel, &protocol::busy(Some(17)));
    let busy = outbox.frames.back().expect("a busy reply");
    assert!(String::from_utf8_lossy(&busy.1.bytes).contains("\"error\":\"busy\""));

    let cap = 16 * (SIZE + 4 * FRAME_BYTES);
    assert!(
        outbox.queued_bytes() >= 16 * SIZE / 2,
        "the replies are queued whole"
    );
    assert!(
        outbox.queued_bytes() < cap,
        "{} bytes queued",
        outbox.queued_bytes()
    );
    asks.close();
}

/// Scenario: replies sit in the outbox and the browser withdraws one.
/// Expected behaviour: the outbox reports each reply it drops unwritten, so
/// the connection stops counting that ask, and a message the phone sends
/// unasked is never reported.
#[test]
fn the_outbox_reports_each_reply_it_drops_unwritten() {
    let channel = some_channel();
    let mut outbox = Outbox::default();
    outbox.push_answer(channel, &Answer::Text(echo_reply(1)), 3);
    outbox.push_answer(channel, &Answer::Text(echo_reply(2)), 3);
    outbox.push(channel, &announcement(7, None));
    outbox.drop_reply(1);
    assert_eq!(outbox.take_released(), 1);
    assert_eq!(outbox.take_released(), 0);
}

/// Scenario: a browser sends a request the phone refuses, then withdraws it
/// while the refusal is still queued. Expected behaviour: no worker took the
/// ask, so no ask slot is released by the refusal leaving the queue.
#[test]
fn a_refusal_dropped_unwritten_releases_no_ask_slot() {
    let channel = some_channel();
    let mut outbox = Outbox::default();
    assert!(outbox.push_refusal(
        channel,
        &protocol::refused(5),
        protocol::MIN_PROTOCOL_VERSION
    ));
    outbox.drop_reply(5);
    assert_eq!(outbox.take_released(), 0);
    assert!(outbox.push_refusal(
        channel,
        &protocol::refused(6),
        protocol::MIN_PROTOCOL_VERSION
    ));
    outbox.clear();
    assert_eq!(outbox.take_released(), 0);
}

/// Scenario: a browser sends asks past the limit and never reads. Expected
/// behaviour: the busy frames queued stay under a fixed cap and the push that
/// would pass it reports overflow, so the connection can end.
#[test]
fn busy_frames_behind_a_channel_that_never_drains_report_overflow() {
    let channel = some_channel();
    let mut outbox = Outbox::default();
    let mut overflowed = false;
    for id in 0..200_000u64 {
        if !outbox.push(channel, &protocol::busy(Some(id))) {
            overflowed = true;
            break;
        }
    }
    assert!(overflowed, "the queue grew without bound");
    assert!(
        outbox.queued_bytes() <= 1024 * 1024,
        "{}",
        outbox.queued_bytes()
    );
}

/// Scenario: refusals queue without being read. Expected behaviour: they
/// share the cap with busy frames.
#[test]
fn refusals_behind_a_channel_that_never_drains_report_overflow() {
    let channel = some_channel();
    let mut outbox = Outbox::default();
    let mut overflowed = false;
    for id in 0..200_000u64 {
        let refused = protocol::refused(id);
        if !outbox.push_refusal(channel, &refused, protocol::MIN_PROTOCOL_VERSION) {
            overflowed = true;
            break;
        }
    }
    assert!(overflowed, "the queue grew without bound");
    assert!(
        outbox.queued_bytes() <= 1024 * 1024,
        "{}",
        outbox.queued_bytes()
    );
}

fn echo_reply(id: u64) -> String {
    serde_json::json!({ "id": id, "result": "echoed" }).to_string()
}

/// Scenario: a change event is queued under id 0, the id events share, and
/// the browser cancels id 0. Expected behaviour: no ask holds id 0, so the
/// cancel drops nothing and the queued event still goes out.
#[test]
fn a_cancel_for_id_zero_drops_no_event() {
    let channel = some_channel();
    let mut outbox = Outbox::default();
    outbox.push(channel, &announcement(7, None));
    outbox.drop_reply(0);
    assert_eq!(outbox.frames.len(), 1);
    assert_eq!(outbox.take_released(), 0);
}

/// Scenario: a read panics on a worker. Expected behaviour: that ask is
/// answered with an error and the connection answers the next one.
#[test]
fn a_read_that_panics_is_an_error_and_the_connection_survives() {
    let (mut browser, _gate, peer, _held) = linked();

    let explode = serde_json::json!({ "id": 1, "method": "explode", "protocol": 3 }).to_string();
    let (_opened, messages) = browser.run_script(
        &[explode],
        &[echo(2)],
        Duration::from_millis(300),
        2,
        Duration::from_secs(10),
    );
    let replies = joined(&messages);
    assert!(replies[&1].contains("\"error\""), "{}", replies[&1]);
    assert!(replies[&2].contains("echoed"));
    peer.stop(DisconnectReason::Disconnected);
}

/// Scenario: a client offers with no candidates and never sends a check.
/// Expected behaviour: the peer ends once the setup deadline passes.
#[test]
fn an_offer_that_never_connects_ends_at_the_setup_deadline() {
    let (_browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some(&_browser.fingerprint));
    let (_answer, peer) = accept_polling(
        &offer,
        certificate(),
        &[loopback()],
        gate,
        None,
        Duration::from_secs(3600),
        Duration::from_millis(300),
    )
    .expect("accepted");
    assert!(peer.is_pending());
    let until = Instant::now() + Duration::from_secs(5);
    while !peer.is_finished() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(peer.is_finished());
}

#[test]
fn an_unpinned_offer_is_refused_before_any_network_or_disk_work() {
    let (_browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some("sha-256 00:11"));
    let prepared = AtomicUsize::new(0);
    let refused = crate::remote::service::accept_offer_with(&offer, gate, || {
        prepared.fetch_add(1, Ordering::Relaxed);
        Err(Refusal::Network("not reached".into()))
    });
    assert_eq!(refused.err(), Some(Refusal::NotPinned));
    assert_eq!(prepared.load(Ordering::Relaxed), 0);
}

#[test]
fn a_plain_offer_copying_a_sealed_pairs_fingerprint_is_refused_before_any_work() {
    let (browser, offer) = Browser::new();
    let gate = Arc::new(TestGate {
        sealed_only: true,
        ..Arc::into_inner(TestGate::pinning(Some(&browser.fingerprint))).unwrap()
    });
    let prepared = AtomicUsize::new(0);
    let refused = crate::remote::service::accept_offer_with(&offer, gate, || {
        prepared.fetch_add(1, Ordering::Relaxed);
        Err(Refusal::Network("not reached".into()))
    });
    assert_eq!(refused.err(), Some(Refusal::NotSealed));
    assert_eq!(prepared.load(Ordering::Relaxed), 0);
}

#[test]
fn a_pinned_offer_runs_the_preparation_once() {
    let (browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some(&browser.fingerprint));
    let prepared = AtomicUsize::new(0);
    let refused = crate::remote::service::accept_offer_with(&offer, gate, || {
        prepared.fetch_add(1, Ordering::Relaxed);
        Err(Refusal::Network("stop here".into()))
    });
    assert_eq!(refused.err(), Some(Refusal::Network("stop here".into())));
    assert_eq!(prepared.load(Ordering::Relaxed), 1);
}

#[test]
fn a_second_setup_for_a_browser_is_refused_before_its_preparation() {
    let (browser, offer) = Browser::new();
    let gate = TestGate::pinning(Some(&browser.fingerprint));
    let prepared = AtomicUsize::new(0);
    let mut second = None;
    let first = crate::remote::service::accept_offer_with(&offer, gate.clone(), || {
        prepared.fetch_add(1, Ordering::Relaxed);
        second = Some(crate::remote::service::accept_offer_with(
            &offer,
            gate.clone(),
            || {
                prepared.fetch_add(1, Ordering::Relaxed);
                Err(Refusal::Network("not reached".into()))
            },
        ));
        Err(Refusal::Network("stop here".into()))
    });
    assert_eq!(second.map(|answer| answer.err()), Some(Some(Refusal::Busy)));
    assert_eq!(first.err(), Some(Refusal::Network("stop here".into())));
    assert_eq!(prepared.load(Ordering::Relaxed), 1);

    let after = crate::remote::service::accept_offer_with(&offer, gate, || {
        prepared.fetch_add(1, Ordering::Relaxed);
        Err(Refusal::Network("stop here".into()))
    });
    assert_eq!(after.err(), Some(Refusal::Network("stop here".into())));
    assert_eq!(prepared.load(Ordering::Relaxed), 2);
}

#[test]
fn a_lapsed_browsers_offer_is_refused_as_not_pinned() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("lapsed_offer.db");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_str().unwrap().to_string()
        )
    );
    let (browser, offer) = Browser::new();
    let now = crate::remote::service::now();
    crate::error::with_engine(|engine| {
        crate::persistence::linked_devices::add(
            &engine.db,
            "Laptop",
            &browser.fingerprint,
            Some(b"secret"),
            now - veloq_link::pairing::LINK_TTL_SECS - 1,
        )
        .unwrap();
    })
    .unwrap();

    let refused = crate::remote::service::accept_offer("room", &offer);

    assert_eq!(refused.err(), Some(Refusal::NotPinned));
}

#[test]
fn the_changed_event_carries_the_feed_revision_beside_the_generation() {
    let event: serde_json::Value = serde_json::from_str(&announcement(7, Some(12))).unwrap();
    assert_eq!(event["generation"], 7);
    assert_eq!(event["revision"], 12);
    let bare: serde_json::Value = serde_json::from_str(&announcement(7, None)).unwrap();
    assert!(bare.get("revision").is_none());
}

/// A browser presenting `identity`, pinned on `gate`, with its connection
/// up and answered once.
fn connected_tab(gate: &Arc<TestGate>, identity: DtlsCert) -> (Browser, Peer) {
    let (mut browser, offer) = Browser::with_certificate(identity);
    gate.pinned
        .lock()
        .unwrap()
        .push(browser.fingerprint.clone());
    let (answer, peer) =
        accept(&offer, certificate(), &[loopback()], gate.clone(), None).expect("accepted");
    browser.take_answer(&answer);
    let (opened, _) = browser.run(ASK, Duration::from_secs(10));
    assert!(opened);
    (browser, peer)
}

fn wait_for_closed(gate: &TestGate, count: usize) {
    let until = Instant::now() + Duration::from_secs(10);
    while gate.closed.lock().unwrap().len() < count && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Scenario: one linked device's browser tabs share its certificate, and the
/// device brings up one tab more than the cap allows, while another device is
/// connected too. Expected behaviour: the tab past the cap ends the device's
/// oldest connection with `Disconnected`, the device keeps the cap's worth of
/// connections, and the other device's connection is not ended.
#[test]
fn a_device_past_the_cap_ends_its_oldest_connection() {
    let gate = TestGate::pinning(None);
    let device = certificate();
    let mut tabs = Vec::new();
    for _ in 0..MAX_ESTABLISHED {
        tabs.push(connected_tab(&gate, device.clone()));
    }
    let oldest = tabs[0].1.id();
    let fingerprint = tabs[0].0.fingerprint.clone();

    tabs.push(connected_tab(&gate, device.clone()));
    wait_for_closed(&gate, 1);
    assert_eq!(
        *gate.closed.lock().unwrap(),
        [(oldest, Some(DisconnectReason::Disconnected))]
    );
    assert_eq!(established_for(&fingerprint), MAX_ESTABLISHED);

    let (other, other_peer) = connected_tab(&gate, certificate());
    assert_eq!(established_for(&other.fingerprint), 1);
    assert_eq!(gate.closed.lock().unwrap().len(), 1);

    for (_, peer) in tabs {
        peer.stop(DisconnectReason::Disconnected);
    }
    other_peer.stop(DisconnectReason::Disconnected);
}

/// Scenario: a device connects exactly the cap, a second device connects while
/// it is there, and the first device connects one more. Expected behaviour:
/// nothing ends at the cap, the connection past it ends the device's oldest
/// connection only, and the second device's connection is kept.
#[test]
fn admitting_past_the_cap_ends_only_the_oldest_of_that_device() {
    let entry = |id: u32, fingerprint: &str| Established {
        id,
        fingerprint: fingerprint.to_owned(),
        ending: Ending {
            stop: Arc::new(AtomicBool::new(false)),
            reason: Arc::new(Mutex::new(None)),
            wake: Wake::Socket(SocketAddr::from(([127, 0, 0, 1], 9))),
        },
    };
    let mut held = Vec::new();
    for id in 1..=MAX_ESTABLISHED as u32 {
        assert!(admit_into(&mut held, entry(id, "device-a")).is_empty());
    }
    assert!(admit_into(&mut held, entry(10, "device-b")).is_empty());

    let ended = admit_into(&mut held, entry(11, "device-a"));

    assert_eq!(ended.len(), 1);
    let ids: Vec<u32> = held.iter().map(|entry| entry.id).collect();
    assert_eq!(ids, [2, 3, 4, 10, 11]);
}
