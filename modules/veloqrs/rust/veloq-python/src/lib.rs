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
use std::sync::Mutex;
use std::time::Duration;

use pyo3::create_exception;
use pyo3::exceptions::PyException;
use pyo3::prelude::*;
use serde_json::{Value, json};
use veloq_import::scan::{pack, scan};
use veloq_link::client::{Connection, Error, Hello, local_address};
use veloq_link::driver::{Away, Driver, Options, Progress};
use veloq_link::endpoints::Endpoints;
use veloq_link::request::{MIN_PROTOCOL_VERSION, PROTOCOL_VERSION};
use veloq_link::stun::Stun;
use veloq_link_example::flow::{
    Reconnect, Settings, browse, pair_asking, pair_by_code, reconnect_kept,
};
use veloq_link_example::saved::Saved;
use veloq_link_example::ws::WsRelay;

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
}

impl Callbacks {
    fn report(&mut self, progress: &Progress) {
        let Some(callback) = &self.progress else {
            return;
        };
        if self.raised.is_some() {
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

struct Opened {
    link: Reconnect<WsRelay>,
    hello: Hello,
}

/// What the athlete or the environment chose for how to reach the phone.
struct Reach {
    address: Option<SocketAddr>,
    relay: Option<String>,
    stun: Option<String>,
    direct_only: bool,
    name: String,
}

/// How to reach the phone, from what was chosen and the address a pairing
/// kept. Resolving the STUN server waits on the network.
fn settings(reach: &Reach, kept: Option<SocketAddr>) -> Result<Settings, String> {
    let env = Endpoints::from_env().map_err(|e| e.to_string())?;
    let endpoints = Endpoints::checked(
        reach.relay.as_deref().or(env.relay.as_deref()),
        reach.stun.as_deref().or(env.stun.as_deref()),
    )
    .map_err(|e| e.to_string())?;
    let loopback = reach
        .address
        .or(kept)
        .is_some_and(|address| address.ip().is_loopback());
    // A phone on this computer answers on loopback, where no STUN server is
    // needed or reachable.
    let (bind, stun) = if loopback {
        (IpAddr::from([127, 0, 0, 1]), None)
    } else {
        (
            local_address(),
            Stun::resolve_named(endpoints.stun_server(), false),
        )
    };
    Ok(Settings {
        bind,
        stun,
        wait: WAIT,
        name: reach.name.clone(),
        version: env!("CARGO_PKG_VERSION").into(),
        phone_address: reach.address,
        direct_only: reach.direct_only,
        direct_wait: veloq_link_example::flow::DIRECT_WAIT,
        discover_wait: veloq_link_example::flow::DISCOVER_WAIT,
        endpoints,
    })
}

/// An open link to a paired phone, which reconnects by itself when the phone
/// comes back after leaving the front.
#[pyclass(module = "veloq_link._native")]
struct Link {
    inner: Mutex<Option<Opened>>,
}

impl Link {
    /// Run `step` on the open link, failing once it is closed.
    fn with<T>(&self, step: impl FnOnce(&mut Opened) -> T) -> PyResult<T> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| failed("an earlier call on this link panicked"))?;
        let opened = inner.as_mut().ok_or_else(|| failed("the link is closed"))?;
        Ok(step(opened))
    }
}

/// The open connection, opening one when the last was lost.
fn connection(opened: &mut Opened) -> Result<Connection, Error> {
    use veloq_link::driver::Connector;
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
    fn hello(&self) -> PyResult<String> {
        self.with(|opened| hello_value(&opened.hello).to_string())
    }

    /// Ask one method with `params`, JSON text, and answer the phone's result
    /// as JSON text. A lost connection is opened again on the next ask.
    fn ask(&self, py: Python<'_>, method: String, params: String) -> PyResult<String> {
        let params: Value = serde_json::from_str(&params).map_err(failed)?;
        py.detach(|| {
            self.with(|opened| {
                let mut open = connection(opened)?;
                let answer = open.ask(&method, &params, WAIT);
                if !matches!(answer, Err(Error::Lost(_))) {
                    opened.link.open = Some(open);
                }
                answer
            })
        })?
        .map(|answer| answer.to_string())
        .map_err(failed)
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
        };
        let outcome = py.detach(|| {
            self.with(|opened| import_paths(opened, &paths, &confirm, &mut callbacks, options))
        })?;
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
        };
        let outcome = py.detach(|| {
            self.with(|opened| {
                let mut out = std::fs::File::create(&path)
                    .map(std::io::BufWriter::new)
                    .map_err(|e| Error::File(e.to_string()))?;
                let mut driver = Driver::new(&mut opened.link, driver_options);
                let exported = driver.export(&asked, &mut out, |p| callbacks.report(&p));
                opened.link.open = driver.into_connection();
                let exported = exported?;
                std::io::Write::flush(&mut out).map_err(|e| Error::File(e.to_string()))?;
                Ok(json!({
                    "path": path,
                    "exportId": exported.export_id,
                    "bytes": exported.bytes,
                    "sha256": exported.sha256,
                    "rides": exported.rides,
                }))
            })
        })?;
        callbacks.finish(outcome).map(|summary| summary.to_string())
    }

    /// Close the connection. A later call reconnects.
    fn close(&self) -> PyResult<()> {
        self.with(|opened| opened.link.open = None)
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
    let driven = driver.import(
        &path,
        |preview| {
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

/// Open the phone: reconnect from the pairing kept at `state`, or pair first
/// when none is kept. `show` is called with `("qr", text)` or
/// `("code", spelled)` for the athlete, once, before the pairing waits.
#[pyfunction]
#[pyo3(signature = (state, name, by, scope, show, address=None, relay=None, stun=None, direct_only=false))]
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
        let saved = Saved::load(&state)?;
        let settings = settings(
            &reach,
            saved
                .as_ref()
                .and_then(|saved| saved.phone_addresses.first().copied()),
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
                        .map_err(|e| e.to_string())?;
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
                    "code" => pair_by_code(&mut relay, &settings, |code| call_show("code", code)),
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
                })
            }
        }
    });
    if let Some(error) = shown {
        return Err(error);
    }
    Ok(Link {
        inner: Mutex::new(Some(opened.map_err(failed)?)),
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
    veloq_link_example::qr::render(text).map_err(failed)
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
