//! The link library as a Python module.
//!
//! Every call that waits on the phone releases the interpreter while it waits,
//! so a Python program runs other threads, and an `asyncio` loop runs these
//! calls in a worker thread. Answers cross as JSON text, which the package's
//! Python half reads into plain dicts and lists; the protocol, the pairing, the
//! local scan and the transfers that outlast a connection are all the Rust
//! library's.

use std::collections::BTreeSet;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use pyo3::create_exception;
use pyo3::exceptions::PyException;
use pyo3::prelude::*;
use serde_json::{Value, json};
use veloq_import::scan::{pack, scan};
use veloq_link::client::{Asks, Connection, Error, Hello, offered_addresses};
use veloq_link::driver::{Away, Driver, Options, Progress};
use veloq_link::endpoints::Endpoints;
use veloq_link::request::{Farewell, MIN_PROTOCOL_VERSION, PROTOCOL_VERSION};
use veloq_link::stun::Stun;
use veloq_link_client::atomic::write_atomic;
use veloq_link_client::flow::{
    Name, Reconnect, Settings, browse, pair_asking, pair_by_code, reconnect_kept,
};
use veloq_link_client::saved::Saved;
use veloq_link_client::ws::WsRelay;

create_exception!(
    _native,
    LinkError,
    PyException,
    "The phone refused, could not be reached, or sent what could not be read."
);

fn failed(error: impl std::fmt::Display) -> PyErr {
    LinkError::new_err(error.to_string())
}

/// How long one ask may take.
const WAIT: Duration = Duration::from_secs(20);

/// How long `Link.ask` waits for its reply in all, however often the link is
/// driven meanwhile. A reply that has not come by then is a timeout the caller
/// sees, not a wait with no end.
const ASK_DEADLINE: Duration = Duration::from_secs(90);

/// Wait for the reply to a queued call, a slice at a time, until `deadline`
/// passes. `lost` says the link can no longer answer.
fn await_reply<T, E: std::fmt::Display>(
    answer: &mpsc::Receiver<Result<T, E>>,
    deadline: Duration,
    lost: impl Fn() -> bool,
) -> Result<T, String> {
    let started = std::time::Instant::now();
    loop {
        match answer.recv_timeout(SERVE_SLICE) {
            Ok(answer) => return answer.map_err(|error| error.to_string()),
            Err(mpsc::RecvTimeoutError::Timeout) if !lost() => {
                if started.elapsed() >= deadline {
                    return Err(format!(
                        "no answer within {} seconds",
                        deadline.as_secs_f64()
                    ));
                }
            }
            Err(_) => return Err("an earlier call on this link panicked".into()),
        }
    }
}

/// A progress event as the Python half reads it.
fn event(progress: &Progress) -> Value {
    match progress {
        Progress::Sending { done, size } => {
            json!({ "event": "sending", "done": done, "size": size })
        }
        Progress::Building { rides, rides_done } => {
            json!({ "event": "building", "rides": rides, "ridesDone": rides_done })
        }
        Progress::Reading { written, bytes } => {
            json!({ "event": "reading", "written": written, "bytes": bytes })
        }
        Progress::Importing(status) => json!({ "event": "importing", "status": status }),
        Progress::Waiting { reason } => json!({
            "event": "waiting",
            "reason": match reason {
                Away::Background => "background",
                Away::Dropped => "dropped",
                Away::Silent => "silent",
                Away::Locked => "locked",
            },
        }),
        Progress::Resumed => json!({ "event": "resumed" }),
    }
}

fn hello_value(hello: &Hello) -> Value {
    json!({
        "protocol": hello.protocol,
        "app": hello.app,
        "device": hello.device,
        "methods": hello.methods,
        "direct": hello.direct.map(|address| address.to_string()),
    })
}

/// The Python callbacks a transfer reports to, and the first error one raised,
/// which the call raises once the transfer is over.
struct Callbacks {
    progress: Option<Py<PyAny>>,
    raised: Option<PyErr>,
    /// Set by `close`: the transfer reports and asks nothing more of Python,
    /// so it does not wait for the interpreter `close` holds.
    stop: Arc<AtomicBool>,
}

impl Callbacks {
    fn report(&mut self, progress: &Progress) {
        let Some(callback) = &self.progress else {
            return;
        };
        if self.raised.is_some() || self.stop.load(Ordering::SeqCst) {
            return;
        }
        let text = event(progress).to_string();
        if let Err(error) = Python::attach(|py| callback.call1(py, (text,)).map(drop)) {
            self.raised = Some(error);
        }
    }

    fn finish<T>(self, outcome: Result<T, Error>) -> PyResult<T> {
        if let Some(error) = self.raised {
            return Err(error);
        }
        outcome.map_err(failed)
    }
}

/// Where one ask's result goes: its JSON text, or why there is none.
type Waiting = mpsc::Sender<Result<String, String>>;

/// One call to `ask` not yet taken by the thread that drives the link.
struct Call {
    method: String,
    params: Value,
    reply: Waiting,
    /// Set by `ask` when its wait ends, so a call nobody waits for is never
    /// sent to the phone.
    withdrawn: Arc<AtomicBool>,
}

struct Opened {
    link: Reconnect<WsRelay>,
    hello: Hello,
    /// The asks on the open connection, and those waiting for a place on it.
    asks: Asks<Waiting>,
    /// The athlete ended the connection on the phone, so this link dials no
    /// more; the caller connects again with a new one.
    ended: bool,
}

/// Whether the phone said the athlete ended the connection.
fn disconnected<T>(answer: &Result<T, Error>) -> bool {
    matches!(answer, Err(Error::Lost(Some(Farewell::Disconnected))))
}

/// What the athlete or the environment chose for how to reach the phone.
struct Reach {
    address: Option<SocketAddr>,
    relay: Option<String>,
    stun: Option<String>,
    direct_only: bool,
    name: String,
}

/// Whether the phone is on this computer: the address the athlete gave decides,
/// else any kept address that is on loopback, since a dead address kept ahead
/// of it says nothing about where the phone is.
fn on_this_computer(address: Option<SocketAddr>, kept: &[SocketAddr]) -> bool {
    match address {
        Some(address) => address.ip().is_loopback(),
        None => kept.iter().any(|address| address.ip().is_loopback()),
    }
}

/// How to reach the phone, from what was chosen and the addresses a pairing
/// kept. The STUN server is named here and resolved only by a relayed offer.
fn settings(reach: &Reach, kept: &[SocketAddr]) -> Result<Settings, String> {
    let env = Endpoints::from_env().map_err(|e| e.to_string())?;
    let endpoints = Endpoints::checked(
        reach.relay.as_deref().or(env.relay.as_deref()),
        reach.stun.as_deref().or(env.stun.as_deref()),
    )
    .map_err(|e| e.to_string())?;
    let loopback = on_this_computer(reach.address, kept);
    // A phone on this computer answers on loopback, where no STUN server is
    // needed or reachable.
    let (addresses, resolve_stun): (fn() -> Vec<IpAddr>, fn(&str) -> Option<Stun>) = if loopback {
        (|| vec![IpAddr::from([127, 0, 0, 1])], |_| None)
    } else {
        (offered_addresses, veloq_link_client::flow::resolve_stun)
    };
    Ok(Settings {
        addresses,
        resolve_stun,
        wait: WAIT,
        name: Name::Given(reach.name.clone()),
        version: env!("CARGO_PKG_VERSION").into(),
        phone_address: reach.address,
        direct_only: reach.direct_only,
        direct_wait: veloq_link_client::flow::DIRECT_WAIT,
        discover_wait: veloq_link_client::flow::DISCOVER_WAIT,
        lookup: veloq_link_client::flow::lookup_names,
        endpoints,
    })
}

/// An open link to a paired phone, which reconnects by itself when the phone
/// comes back after leaving the front.
#[pyclass(module = "veloq._native")]
struct Link {
    inner: Arc<Mutex<Option<Opened>>>,
    /// Calls queued here, not on `inner`, so that a new ask is never held
    /// behind the one the link is being driven for.
    calls: Arc<Mutex<Vec<Call>>>,
    /// Set while `close` waits for the lock a transfer holds, which tells the
    /// transfer to end.
    stopping: Arc<AtomicBool>,
}

/// How long the idle service holds the link for one turn.
const SERVE_SLICE: Duration = Duration::from_millis(20);

/// Whether a connection is put back after an ask. One that was lost, or that
/// timed out and so may be dead, is dropped and the next ask dials again.
fn keeps<T>(answer: &Result<T, Error>) -> bool {
    !matches!(answer, Err(Error::Lost(_) | Error::TimedOut))
}

/// Tell every one of `waiting` that `error` ended its ask.
fn fail(waiting: Vec<Waiting>, error: &Error) {
    for reply in waiting {
        let _ = reply.send(Err(error.to_string()));
    }
}

/// Move the queued calls onto the link's asks, in the order they were made.
fn take_calls(calls: &Mutex<Vec<Call>>, asks: &mut Asks<Waiting>) {
    if let Ok(mut calls) = calls.lock() {
        for call in calls.drain(..) {
            if call.withdrawn.load(Ordering::SeqCst) {
                continue;
            }
            asks.push(call.reply, call.method, call.params);
        }
    }
}

/// Send what the link has room for and hand out what the phone answered,
/// waiting no longer than one slice. A lost connection is opened again for the
/// asks not yet sent on it.
fn drive(opened: &mut Opened) {
    let mut open = match connection(opened) {
        Ok(open) => open,
        Err(error) => return fail(opened.asks.drop_all(), &error),
    };
    let outcome = open
        .turn(&mut opened.asks, SERVE_SLICE)
        .and_then(|answered| {
            for (reply, answer) in answered {
                let answer = answer
                    .map(|value| value.to_string())
                    .map_err(|e| Error::Remote(e).to_string());
                let _ = reply.send(answer);
            }
            match opened.asks.oldest_sent() {
                Some(sent) if sent.elapsed() >= WAIT => Err(Error::TimedOut),
                _ => Ok(()),
            }
        });
    opened.ended |= disconnected(&outcome);
    if keeps(&outcome) {
        opened.link.open = Some(open);
    }
    let Err(error) = outcome else {
        return;
    };
    let mut ended = opened.asks.drop_sent();
    // With nothing in flight to blame, or a connection still good, the queued
    // asks would meet the same error again.
    if ended.is_empty() || keeps::<()>(&Err(error.clone())) {
        ended.extend(opened.asks.drop_all());
    }
    fail(ended, &error);
}

/// Drive the link while asks are queued or outstanding, and otherwise answer
/// the phone, for as long as `inner` is alive, so an open link that no one is
/// asking on is not ended by the phone's timeout. A connection that ends
/// meanwhile is dropped, and the next ask opens a new one.
fn serve(inner: &std::sync::Weak<Mutex<Option<Opened>>>, calls: &Mutex<Vec<Call>>) {
    while let Some(inner) = inner.upgrade() {
        let served = match inner.lock() {
            Ok(mut guard) => match guard.as_mut() {
                Some(opened) => {
                    take_calls(calls, &mut opened.asks);
                    if !opened.asks.is_empty() {
                        drive(opened);
                        true
                    } else {
                        match opened.link.open.as_mut() {
                            Some(open) => {
                                let served = open.serve(SERVE_SLICE);
                                if served.is_err() {
                                    opened.ended |= disconnected(&served);
                                    opened.link.open = None;
                                }
                                true
                            }
                            None => false,
                        }
                    }
                }
                None => false,
            },
            Err(_) => return,
        };
        drop(inner);
        if served {
            std::thread::yield_now();
        } else {
            std::thread::sleep(SERVE_SLICE);
        }
    }
}

impl Link {
    /// Run `step` on the open link, failing once it is closed.
    ///
    /// The lock is taken with the interpreter released, since a transfer holds
    /// it while it waits for the interpreter at its next callback.
    fn with<T: Send>(
        &self,
        py: Python<'_>,
        step: impl FnOnce(&mut Opened) -> T + Send,
    ) -> PyResult<T> {
        py.detach(|| {
            let mut inner = self
                .inner
                .lock()
                .map_err(|_| failed("an earlier call on this link panicked"))?;
            let opened = inner.as_mut().ok_or_else(|| failed("the link is closed"))?;
            Ok(step(opened))
        })
    }
}

/// Finish the asks already taken before a transfer has the link to itself,
/// since a transfer may open another connection, which cannot answer them.
fn settle(opened: &mut Opened) {
    while !opened.asks.is_empty() {
        drive(opened);
    }
}

/// The refusal of a link whose connection the phone ended.
fn still_up(opened: &Opened) -> Result<(), Error> {
    if opened.ended {
        return Err(Error::Lost(Some(Farewell::Disconnected)));
    }
    Ok(())
}

/// The open connection, opening one when the last was lost, unless the phone
/// ended it.
fn connection(opened: &mut Opened) -> Result<Connection, Error> {
    use veloq_link::driver::Connector;
    still_up(opened)?;
    opened.link.connect()
}

fn options(wait_limit: Option<f64>) -> PyResult<Options> {
    let limit = wait_limit
        .map(|seconds| {
            Duration::try_from_secs_f64(seconds).map_err(|_| failed("wait_limit is not a duration"))
        })
        .transpose()?;
    Ok(Options {
        limit,
        ..Options::default()
    })
}

#[pymethods]
impl Link {
    /// The phone's answer to the hello: its version, its methods and its
    /// direct address, as JSON text.
    fn hello(&self, py: Python<'_>) -> PyResult<String> {
        self.with(py, |opened| hello_value(&opened.hello).to_string())
    }

    /// Ask one method with `params`, JSON text, and answer the phone's result
    /// as JSON text. Calls from several threads are outstanding together, up to
    /// the link's limit. A lost connection is opened again on the next ask.
    fn ask(&self, py: Python<'_>, method: String, params: String) -> PyResult<String> {
        let params: Value = serde_json::from_str(&params).map_err(failed)?;
        let (reply, answer) = mpsc::channel();
        let withdrawn = Arc::new(AtomicBool::new(false));
        self.calls
            .lock()
            .map_err(|_| failed("an earlier call on this link panicked"))?
            .push(Call {
                method,
                params,
                reply,
                withdrawn: Arc::clone(&withdrawn),
            });
        let inner = &self.inner;
        let reply = py.detach(move || await_reply(&answer, ASK_DEADLINE, || inner.is_poisoned()));
        withdrawn.store(true, Ordering::SeqCst);
        reply.map_err(failed)
    }

    /// Scan `paths` here, send the phone only the rides it does not hold, show
    /// its preview to `confirm` and store them when it answers true. Waits for
    /// the phone whenever it leaves the front. Answers a summary as JSON text.
    #[pyo3(signature = (paths, confirm, progress=None, wait_limit=None))]
    fn import_paths(
        &self,
        py: Python<'_>,
        paths: Vec<PathBuf>,
        confirm: Py<PyAny>,
        progress: Option<Py<PyAny>>,
        wait_limit: Option<f64>,
    ) -> PyResult<String> {
        let options = options(wait_limit)?;
        let mut callbacks = Callbacks {
            progress,
            raised: None,
            stop: Arc::clone(&self.stopping),
        };
        let outcome = {
            self.with(py, |opened| {
                settle(opened);
                still_up(opened)?;
                let outcome = import_paths(opened, &paths, &confirm, &mut callbacks, options);
                opened.ended |= disconnected(&outcome);
                outcome
            })
        }?;
        callbacks.finish(outcome).map(|summary| summary.to_string())
    }

    /// Export the library with the `export.begin` options `options`, JSON
    /// text, into the file at `path`, checked against the phone's digest. Waits
    /// for the phone whenever it leaves the front. Answers JSON text.
    #[pyo3(signature = (path, options, progress=None, wait_limit=None))]
    fn export(
        &self,
        py: Python<'_>,
        path: PathBuf,
        options: String,
        progress: Option<Py<PyAny>>,
        wait_limit: Option<f64>,
    ) -> PyResult<String> {
        let asked: Value = serde_json::from_str(&options).map_err(failed)?;
        let driver_options = self::options(wait_limit)?;
        let mut callbacks = Callbacks {
            progress,
            raised: None,
            stop: Arc::clone(&self.stopping),
        };
        let outcome = {
            self.with(py, |opened| {
                settle(opened);
                still_up(opened)?;
                let exported = write_atomic(
                    &path,
                    |out| -> Result<_, Error> {
                        let mut driver = Driver::new(&mut opened.link, driver_options);
                        let exported = driver.export(&asked, out, |p| callbacks.report(&p));
                        opened.link.open = driver.into_connection();
                        opened.ended |= disconnected(&exported);
                        Ok(exported?)
                    },
                    |e| Error::File(e.to_string()),
                )?;
                Ok(json!({
                    "path": path,
                    "exportId": exported.export_id,
                    "bytes": exported.bytes,
                    "sha256": exported.sha256,
                    "rides": exported.rides,
                }))
            })
        }?;
        callbacks.finish(outcome).map(|summary| summary.to_string())
    }

    /// Whether a connection to the phone is open now. False between a loss
    /// and the next ask, which opens a new one.
    fn is_open(&self, py: Python<'_>) -> PyResult<bool> {
        self.with(py, |opened| opened.link.open.is_some())
    }

    /// Close the connection, ending the asks still waiting on it. A later call
    /// reconnects.
    ///
    /// A transfer running meanwhile is told to stop first, so close does not
    /// wait out an import that is itself waiting on the interpreter.
    fn close(&self, py: Python<'_>) -> PyResult<()> {
        self.stopping.store(true, Ordering::SeqCst);
        let stopping = Arc::clone(&self.stopping);
        self.with(py, |opened| {
            stopping.store(false, Ordering::SeqCst);
            opened.link.open = None;
            take_calls(&self.calls, &mut opened.asks);
            fail(opened.asks.drop_all(), &Error::Lost(None));
        })
    }
}

fn import_paths(
    opened: &mut Opened,
    paths: &[PathBuf],
    confirm: &Py<PyAny>,
    callbacks: &mut Callbacks,
    options: Options,
) -> Result<Value, Error> {
    let scanned = scan(paths).map_err(|e| Error::File(e.0))?;
    let digests = scanned.digests();
    let mut driver = Driver::new(&mut opened.link, options);
    let held = if digests.is_empty() {
        BTreeSet::new()
    } else {
        match driver.held(&digests, |p| callbacks.report(&p)) {
            Ok(held) => held,
            Err(error) => {
                opened.link.open = driver.into_connection();
                return Err(error);
            }
        }
    };
    let unreadable: Vec<Value> = scanned
        .unreadable
        .iter()
        .map(|(name, reason)| json!({ "name": name, "reason": reason }))
        .collect();
    let mut summary = json!({
        "files": digests.len(),
        "held": held.len(),
        "sent": 0,
        "skipped": scanned.skipped,
        "unreadable": unreadable,
        "confirmed": false,
        "preview": null,
        "status": null,
    });
    let archive = tempfile::Builder::new()
        .prefix("veloq-import-")
        .suffix(".zip")
        .tempdir()
        .map_err(|e| Error::File(e.to_string()))?;
    let path = archive.path().join("collection.zip");
    let packed = pack(paths, &scanned, &held, &path).map_err(|e| Error::File(e.0))?;
    if packed.files == 0 {
        opened.link.open = driver.into_connection();
        return Ok(summary);
    }
    let mut raised = None;
    let stop = Arc::clone(&callbacks.stop);
    let driven = driver.import(
        &path,
        |preview| {
            if stop.load(Ordering::SeqCst) {
                return false;
            }
            let text = preview.to_string();
            Python::attach(|py| {
                confirm
                    .call1(py, (text,))
                    .and_then(|answer| answer.extract::<bool>(py))
            })
            .unwrap_or_else(|error| {
                raised = Some(error);
                false
            })
        },
        |p| callbacks.report(&p),
    );
    opened.link.open = driver.into_connection();
    if let Some(error) = raised
        && callbacks.raised.is_none()
    {
        callbacks.raised = Some(error);
    }
    let driven = driven?;
    summary["sent"] = json!(packed.files);
    summary["importId"] = json!(driven.imported.import_id);
    summary["confirmed"] = json!(driven.confirmed);
    summary["preview"] = driven.preview;
    summary["status"] = driven.status;
    Ok(summary)
}

/// What a reconnect that failed says. A phone that removed this computer is
/// told apart here, because pairing again is a call of this package, which the
/// shared wording of the removal does not name.
fn reconnect_error(error: &Error) -> String {
    match error {
        Error::Lost(Some(Farewell::Removed)) => REMOVED_HERE.into(),
        Error::NeverJoined | Error::TimedOut | Error::Unreachable(_) => {
            format!("{error}; if the phone removed this computer, call connect(pair=True) to pair it again")
        }
        other => other.to_string(),
    }
}

/// The removal as this package words it, with the call that pairs again.
const REMOVED_HERE: &str =
    "This device was removed in Veloq: call connect(pair=True) to pair it again.";

/// Open the phone: reconnect from the pairing kept at `state`, or pair first
/// when none is kept or `pair` asks for a new one, which replaces the kept
/// pairing once it succeeds. `show` is called with `("qr", text)` or
/// `("code", spelled)` for the athlete, once, before the pairing waits.
#[pyfunction]
#[pyo3(signature = (state, name, by, scope, show, address=None, relay=None, stun=None, direct_only=false, pair=false))]
#[allow(clippy::too_many_arguments)]
fn open(
    py: Python<'_>,
    state: PathBuf,
    name: String,
    by: String,
    scope: Vec<String>,
    show: Py<PyAny>,
    address: Option<String>,
    relay: Option<String>,
    stun: Option<String>,
    direct_only: bool,
    pair: bool,
) -> PyResult<Link> {
    let address = address
        .map(|text| {
            text.parse::<SocketAddr>()
                .map_err(|_| failed(format!("not an address and port: {text}")))
        })
        .transpose()?;
    let reach = Reach {
        address,
        relay,
        stun,
        direct_only,
        name,
    };
    let mut shown: Option<PyErr> = None;
    let opened = py.detach(|| -> Result<Opened, String> {
        let saved = if pair { None } else { Saved::load(&state)? };
        let settings = settings(
            &reach,
            saved
                .as_ref()
                .map_or(&[], |saved| saved.phone_addresses.as_slice()),
        )?;
        let mut relay = WsRelay {
            base: settings.endpoints.relay_base().into(),
        };
        let mut call_show = |kind: &str, text: &str| {
            if let Err(error) = Python::attach(|py| show.call1(py, (kind, text)).map(drop)) {
                shown = Some(error);
            }
        };
        match saved {
            Some(mut saved) => {
                let before = saved.phone_addresses.clone();
                let (connection, hello) =
                    reconnect_kept(&mut relay, &settings, &mut saved, &mut browse)
                        .map_err(|e| reconnect_error(&e))?;
                if saved.phone_addresses != before {
                    saved.save(&state)?;
                }
                Ok(Opened {
                    link: Reconnect {
                        relay,
                        settings,
                        saved,
                        open: Some(connection),
                    },
                    hello,
                    asks: Asks::default(),
                    ended: false,
                })
            }
            None => {
                let paired = match by.as_str() {
                    "qr" => {
                        let scope: Vec<&str> = scope.iter().map(String::as_str).collect();
                        pair_asking(&mut relay, &settings, now(), &scope, |text| {
                            call_show("qr", text);
                        })
                    }
                    "code" => {
                        let scope: Vec<&str> = scope.iter().map(String::as_str).collect();
                        pair_by_code(&mut relay, &settings, &scope, |code| {
                            call_show("code", code);
                        })
                    }
                    other => return Err(format!("pair by qr or code, not {other}")),
                };
                let (saved, connection, hello) = paired.map_err(|e| e.to_string())?;
                saved.save(&state)?;
                Ok(Opened {
                    link: Reconnect {
                        relay,
                        settings,
                        saved,
                        open: Some(connection),
                    },
                    hello,
                    asks: Asks::default(),
                    ended: false,
                })
            }
        }
    });
    if let Some(error) = shown {
        return Err(error);
    }
    let inner = Arc::new(Mutex::new(Some(opened.map_err(failed)?)));
    let weak = Arc::downgrade(&inner);
    let calls = Arc::new(Mutex::new(Vec::new()));
    let queued = Arc::clone(&calls);
    std::thread::spawn(move || serve(&weak, &queued));
    Ok(Link {
        inner,
        calls,
        stopping: Arc::new(AtomicBool::new(false)),
    })
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

/// The phones announcing the link on this network within `wait` seconds, as
/// JSON text: each one's addresses, port, protocol and fingerprint tag.
#[pyfunction]
fn discover(py: Python<'_>, wait: f64) -> PyResult<String> {
    let wait = Duration::try_from_secs_f64(wait).map_err(|_| failed("wait is not a duration"))?;
    let phones = py
        .detach(|| veloq_link::discovery::browse(wait))
        .map_err(failed)?;
    let listed: Vec<Value> = phones
        .iter()
        .map(|phone| {
            json!({
                "addresses": phone.addresses.iter().map(ToString::to_string).collect::<Vec<_>>(),
                "port": phone.port,
                "address": phone.address().map(|address| address.to_string()),
                "protocol": phone.protocol,
                "fingerprint": phone.fingerprint,
            })
        })
        .collect();
    Ok(Value::from(listed).to_string())
}

/// The oldest and the newest protocol version the library speaks.
#[pyfunction]
fn protocol_range() -> (u32, u32) {
    (MIN_PROTOCOL_VERSION, PROTOCOL_VERSION)
}

/// `text` as a QR code drawn in block characters for a terminal.
#[pyfunction]
fn render_qr(text: &str) -> PyResult<String> {
    veloq_link_client::qr::render(text).map_err(failed)
}

#[pymodule]
fn _native(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add("LinkError", module.py().get_type::<LinkError>())?;
    module.add_class::<Link>()?;
    module.add_function(wrap_pyfunction!(open, module)?)?;
    module.add_function(wrap_pyfunction!(discover, module)?)?;
    module.add_function(wrap_pyfunction!(protocol_range, module)?)?;
    module.add_function(wrap_pyfunction!(render_qr, module)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn address(text: &str) -> SocketAddr {
        text.parse().unwrap()
    }

    /// Scenario: a reconnect finds the phone has removed this computer. Expected
    /// behaviour: the error names the call that pairs again. Any other failure
    /// keeps the link's own wording.
    #[test]
    fn a_removed_reconnect_names_the_call_that_pairs_again() {
        let removed = reconnect_error(&Error::Lost(Some(Farewell::Removed)));
        assert!(removed.contains("connect(pair=True)"), "{removed}");
        assert_eq!(
            reconnect_error(&Error::Lost(Some(Farewell::Disconnected))),
            Error::Lost(Some(Farewell::Disconnected)).to_string()
        );
        assert_eq!(
            reconnect_error(&Error::NoPath),
            Error::NoPath.to_string()
        );
    }

    /// Scenario: a reconnect gets no answer, which a phone that removed this
    /// computer and a phone that is away both look like. Expected behaviour: the
    /// error keeps the link's wording and offers connect(pair=True).
    #[test]
    fn an_unanswered_reconnect_offers_to_pair_again() {
        let address: SocketAddr = "192.0.2.1:9".parse().unwrap();
        for error in [Error::NeverJoined, Error::TimedOut, Error::Unreachable(address)] {
            let said = reconnect_error(&error);
            assert!(said.starts_with(&error.to_string()), "{said}");
            assert!(said.contains("connect(pair=True)"), "{said}");
        }
    }

    /// Scenario: the phone never answers a queued call. Expected behaviour: the
    /// wait ends with a link error inside its deadline.
    #[test]
    fn a_reply_that_never_comes_times_out_within_the_deadline() {
        let (_reply, answer) = mpsc::channel::<Result<Value, String>>();
        let started = std::time::Instant::now();
        let outcome = await_reply(&answer, Duration::from_millis(100), || false);
        assert!(started.elapsed() < Duration::from_secs(2));
        let message = outcome.unwrap_err();
        assert!(message.contains("no answer"), "{message}");
    }

    #[test]
    fn a_reply_that_comes_is_returned() {
        let (reply, answer) = mpsc::channel::<Result<Value, String>>();
        reply.send(Ok(Value::Null)).unwrap();
        assert_eq!(
            await_reply(&answer, Duration::from_secs(5), || false).unwrap(),
            Value::Null
        );
    }

    #[test]
    fn a_poisoned_link_ends_the_wait() {
        let (_reply, answer) = mpsc::channel::<Result<Value, String>>();
        let outcome = await_reply(&answer, Duration::from_secs(5), || true);
        assert!(outcome.unwrap_err().contains("panicked"));
    }

    #[test]
    fn a_kept_loopback_address_behind_a_dead_one_decides_loopback() {
        let kept = [address("192.0.2.1:9"), address("127.0.0.1:29170")];
        assert!(on_this_computer(None, &kept));
    }

    #[test]
    fn kept_addresses_on_the_network_are_not_on_this_computer() {
        assert!(!on_this_computer(
            None,
            &[address("192.0.2.1:9"), address("192.0.2.20:29170")]
        ));
    }

    #[test]
    fn the_address_given_decides_over_the_kept_ones() {
        assert!(!on_this_computer(
            Some(address("192.0.2.20:29170")),
            &[address("127.0.0.1:29170")]
        ));
        assert!(on_this_computer(
            Some(address("127.0.0.1:29170")),
            &[address("192.0.2.1:9")]
        ));
    }

    #[test]
    fn no_address_given_or_kept_is_not_on_this_computer() {
        assert!(!on_this_computer(None, &[]));
    }

    /// Scenario: an ask on a connection the phone stopped answering ends in a
    /// timeout. Expected behaviour: that connection is dropped, as a lost one
    /// is, so the next ask dials again; an answered or refused ask keeps it.
    #[test]
    fn a_connection_that_timed_out_or_was_lost_is_not_kept() {
        assert!(!keeps::<Value>(&Err(Error::TimedOut)));
        assert!(!keeps::<Value>(&Err(Error::Lost(None))));
        assert!(keeps::<Value>(&Ok(Value::Null)));
        assert!(keeps::<Value>(&Err(Error::Remote("no such method".into()))));
    }

    /// Scenario: a call waited for 90 seconds, gave up, and was withdrawn while
    /// an import held the link. Expected behaviour: when the transfer ends and
    /// the queue is taken, that call is not sent; one still waited for is.
    #[test]
    fn a_call_whose_wait_has_ended_is_not_taken_onto_the_asks() {
        let (gone, _gone_answer) = mpsc::channel();
        let (kept, _kept_answer) = mpsc::channel();
        let withdrawn = Arc::new(AtomicBool::new(false));
        let calls = Mutex::new(vec![
            Call {
                method: "sections.rename".into(),
                params: json!({}),
                reply: gone,
                withdrawn: Arc::clone(&withdrawn),
            },
            Call {
                method: "activities.list".into(),
                params: json!({}),
                reply: kept,
                withdrawn: Arc::new(AtomicBool::new(false)),
            },
        ]);
        withdrawn.store(true, Ordering::SeqCst);
        let mut asks = Asks::default();
        take_calls(&calls, &mut asks);
        assert!(calls.lock().unwrap().is_empty());
        assert_eq!(asks.drop_all().len(), 1);
    }
}
