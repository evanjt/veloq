//! A transfer that outlasts a connection.
//!
//! The phone runs an import or an export only with Veloq in front. Leaving the
//! front ends every connection with a farewell, and while the app is away a
//! write is refused `phone locked`. A [`Driver`] treats those as the phone
//! being away rather than as a failure: it reports [`Progress::Waiting`],
//! reconnects through its [`Connector`] with a growing delay, and carries the
//! transfer on from where the phone says it stopped.
//!
//! An import resumes from the offset `import.begin` answers for the same
//! digest, and is followed by its import id through the phone's scan, the
//! athlete's confirmation of its preview and the job that stores it. An export resumes from the bytes already written, once
//! `export.status` names the same id and digest; the digest is hashed across
//! the resume and checked over the whole archive at the end.

use std::fs::File;
use std::io::Write;
use std::path::Path;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::client::{Connection, Error};
use crate::digest::Sha256Stream;
use crate::request::{EXPORT_READ_BYTES, Farewell};
use crate::transfer::{
    ExportProgress, Exported, Imported, Span, confirm_import, file_error, held_digests, hex,
    import_id, import_preview, import_settled, read_export_in, ready_export, send_archive,
    sha256_of, whole,
};

/// The answer a locked phone gives a write; the page matches on the same text.
pub const PHONE_LOCKED: &str = "phone locked";

/// Opens a connection to the paired phone: the pairing identity, the phone's
/// addresses (direct, then relay) and the relay stay with the implementor, so
/// the driver repeats none of them. The connection it returns has said hello.
pub trait Connector {
    fn connect(&mut self) -> Result<Connection, Error>;

    /// Told of the error that ended a transfer or a read for good, so an
    /// implementor that keeps something of the link can act on its end.
    fn ended(&mut self, _error: &Error) {}
}

/// A connector lent to a driver, so the caller keeps it, and the pairing it
/// holds, once the transfer ends.
impl<C: Connector + ?Sized> Connector for &mut C {
    fn connect(&mut self) -> Result<Connection, Error> {
        (**self).connect()
    }

    fn ended(&mut self, error: &Error) {
        (**self).ended(error);
    }
}

/// Why the phone is away.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Away {
    /// The app left the front and ended the connection.
    Background,
    /// The connection dropped with no farewell.
    Dropped,
    /// The phone did not answer, or could not be reached.
    Silent,
    /// The connection is up and the phone refuses writes.
    Locked,
}

impl Away {
    /// The phone being away, from the error that showed it, or none when the
    /// error ends the transfer.
    #[must_use]
    pub fn of(error: &Error) -> Option<Self> {
        match error {
            Error::Lost(Some(Farewell::Background)) => Some(Self::Background),
            Error::Lost(None) => Some(Self::Dropped),
            Error::TimedOut | Error::NeverJoined | Error::Unreachable(_) | Error::NoPath => {
                Some(Self::Silent)
            }
            Error::Remote(why) if why == PHONE_LOCKED => Some(Self::Locked),
            _ => None,
        }
    }
}

/// What a transfer reports as it goes.
#[derive(Debug, Clone, PartialEq)]
pub enum Progress {
    /// `done` of `size` bytes of the archive are on the phone.
    Sending { done: u64, size: u64 },
    /// The phone is writing the export.
    Building { rides: u32, rides_done: u32 },
    /// `written` of `bytes` of the export are here.
    Reading { written: u64, bytes: u64 },
    /// The phone's `import.status` while it scans or stores the archive.
    Importing(Value),
    /// The phone is away; the driver is retrying.
    Waiting { reason: Away },
    /// The first progress after a wait.
    Resumed,
}

/// How a driver waits and reads.
#[derive(Debug, Clone, Copy)]
pub struct Options {
    /// How long one ask or send may take.
    pub wait: Duration,
    /// The delay after the first failed attempt to reach the phone.
    pub retry_first: Duration,
    /// The delay the retries grow to, doubling each time.
    pub retry_last: Duration,
    /// How long between two asks of a status while the phone works.
    pub status_poll: Duration,
    /// The most an export read asks for.
    pub range: u64,
    /// The longest one unbroken wait for the phone, or none to wait for ever.
    pub limit: Option<Duration>,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            wait: Duration::from_secs(20),
            retry_first: Duration::from_secs(2),
            retry_last: Duration::from_secs(30),
            status_poll: Duration::from_millis(200),
            range: EXPORT_READ_BYTES,
            limit: None,
        }
    }
}

/// What an import came to.
#[derive(Debug, Clone, PartialEq)]
pub struct Driven {
    pub imported: Imported,
    /// The phone's last `import.status`, once the import is no longer running.
    /// An import the athlete did not confirm ends at its scan.
    pub status: Value,
    /// The scan's preview, as `import.preview` answered it.
    pub preview: Value,
    /// Whether the athlete confirmed the preview, so the rides were stored.
    pub confirmed: bool,
}

/// Runs transfers to the end across connections.
pub struct Driver<C: Connector> {
    connector: C,
    options: Options,
    connection: Option<Connection>,
}

/// The progress callback, and what the driver knows about the wait in progress.
struct Sink<'a> {
    report: &'a mut dyn FnMut(Progress),
    waiting_since: Option<Instant>,
    delay: Option<Duration>,
}

impl Sink<'_> {
    fn emit(&mut self, event: Progress) {
        if self.waiting_since.take().is_some() {
            self.delay = None;
            (self.report)(Progress::Resumed);
        }
        (self.report)(event);
    }
}

impl<C: Connector> Driver<C> {
    pub fn new(connector: C, options: Options) -> Self {
        Self {
            connector,
            options,
            connection: None,
        }
    }

    /// The connection the last transfer ended on, still open, for the reads a
    /// caller asks next.
    pub fn into_connection(self) -> Option<Connection> {
        self.connection
    }

    /// The digests among `digests` the phone already holds, asked across a
    /// wait for the phone like any transfer.
    pub fn held(
        &mut self,
        digests: &[String],
        mut report: impl FnMut(Progress),
    ) -> Result<std::collections::BTreeSet<String>, Error> {
        let wait = self.options.wait;
        self.run(&mut report, |connection, _| {
            held_digests(connection, digests, wait)
        })
    }

    /// Send the archive at `path` and commit it, follow the phone's scan, and
    /// show its preview to `confirm`. The rides are stored only when `confirm`
    /// answers true, and the import is then followed until it is no longer
    /// running; otherwise it is cancelled and nothing is stored.
    pub fn import(
        &mut self,
        path: &Path,
        mut confirm: impl FnMut(&Value) -> bool,
        mut report: impl FnMut(Progress),
    ) -> Result<Driven, Error> {
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .ok_or_else(|| Error::File(format!("{} names no file", path.display())))?;
        let mut file = File::open(path).map_err(|e| file_error(&e))?;
        let (sha256, size) = sha256_of(&mut file)?;
        let wait = self.options.wait;
        let poll = self.options.status_poll;
        let mut committed: Option<Imported> = None;
        let mut decided: Option<(Value, bool)> = None;
        self.run(&mut report, |connection, sink| {
            let imported = if let Some(imported) = &committed {
                imported.clone()
            } else {
                {
                    let (id, resumed_from) = send_archive(
                        connection,
                        &name,
                        size,
                        &sha256,
                        &mut file,
                        wait,
                        |done, size| {
                            sink.emit(Progress::Sending { done, size });
                        },
                    )?;
                    let answer =
                        connection.ask("import.commit", &json!({ "importId": id }), wait)?;
                    let imported = Imported {
                        import_id: id,
                        resumed_from,
                        job_id: import_id(&answer["jobId"], "jobId")?,
                    };
                    committed = Some(imported.clone());
                    imported
                }
            };
            let id = imported.import_id;
            loop {
                let status = import_settled(connection, id, wait, poll, |status| {
                    sink.emit(Progress::Importing(status.clone()));
                })?;
                if status["state"] != "scanned" {
                    let (preview, confirmed) = decided.clone().unwrap_or((Value::Null, false));
                    return Ok(Driven {
                        imported,
                        status,
                        preview,
                        confirmed,
                    });
                }
                if decided.is_none() {
                    let preview = import_preview(connection, id, wait)?;
                    decided = Some((preview.clone(), confirm(&preview)));
                }
                let Some((preview, confirmed)) = decided.clone() else {
                    continue;
                };
                if !confirmed {
                    connection.ask("import.cancel", &json!({ "importId": id }), wait)?;
                    return Ok(Driven {
                        imported,
                        status,
                        preview,
                        confirmed,
                    });
                }
                confirm_import(connection, id, wait)?;
            }
        })
    }

    /// Export the library with the `export.begin` options `options` into `out`,
    /// reading it whole and checking it against the digest the phone named.
    /// Bytes already written stay written across a wait, and are not read again.
    pub fn export(
        &mut self,
        options: &Value,
        out: &mut impl Write,
        mut report: impl FnMut(Progress),
    ) -> Result<Exported, Error> {
        let wait = self.options.wait;
        let range = self.options.range;
        let mut pull = Pull::default();
        self.run(&mut report, |connection, sink| {
            let id = if let Some(id) = &pull.id {
                id.clone()
            } else {
                {
                    let begun = connection.ask("export.begin", options, wait)?;
                    let id = begun["exportId"]
                        .as_str()
                        .ok_or_else(|| Error::Unreadable("exportId is not text".into()))?
                        .to_owned();
                    pull.id = Some(id.clone());
                    id
                }
            };
            let mut building = |event: ExportProgress| {
                if let ExportProgress::Building { rides_done, rides } = event {
                    sink.emit(Progress::Building { rides, rides_done });
                }
            };
            let status = ready_export(connection, &id, wait, &mut building)?;
            let bytes = whole(&status["bytes"], "bytes")?;
            let named = status["sha256"]
                .as_str()
                .ok_or_else(|| Error::Unreadable("a ready export names no sha256".into()))?;
            match &pull.named {
                Some((held_bytes, held)) if *held_bytes != bytes || held != named => {
                    return Err(Error::Unreadable(
                        "the phone holds a different archive than the one being read".into(),
                    ));
                }
                Some(_) => {}
                None => pull.named = Some((bytes, named.to_owned())),
            }
            pull.rides = status["rides"].as_u64().map_or(0, |n| n as u32);
            if !pull.verified {
                let mut hashing = Hashing {
                    out: &mut *out,
                    pull: &mut pull.progress,
                };
                let span = Span {
                    offset: hashing.pull.written,
                    bytes,
                    range,
                };
                read_export_in(connection, &id, span, &mut hashing, wait, |event| {
                    if let ExportProgress::Reading { read, bytes } = event {
                        sink.emit(Progress::Reading {
                            written: read,
                            bytes,
                        });
                    }
                })?;
                let stream = std::mem::take(&mut pull.progress.stream);
                if hex(&stream.finish()) != named {
                    return Err(Error::Unreadable(
                        "the export did not arrive intact: its digest differs".into(),
                    ));
                }
                pull.verified = true;
            }
            connection.ask("export.done", &json!({ "exportId": id }), wait)?;
            Ok(Exported {
                export_id: id,
                bytes,
                sha256: named.to_owned(),
                rides: pull.rides,
            })
        })
    }

    /// Ask the phone one read, waiting for it when it is away as a transfer
    /// does, so a read before or between transfers needs no loop of its own.
    ///
    /// # Errors
    ///
    /// The phone's refusal, a farewell that ends the link, or
    /// [`Error::TimedOut`] once the wait limit passes.
    pub fn ask(
        &mut self,
        method: &str,
        params: &Value,
        mut report: impl FnMut(Progress),
    ) -> Result<Value, Error> {
        let wait = self.options.wait;
        self.run(&mut report, |connection, _| {
            connection.ask(method, params, wait)
        })
    }

    /// [`Driver::ask`] for a method that answers raw bytes.
    pub fn ask_raw(
        &mut self,
        method: &str,
        params: &Value,
        mut report: impl FnMut(Progress),
    ) -> Result<Vec<u8>, Error> {
        let wait = self.options.wait;
        self.run(&mut report, |connection, _| {
            connection.ask_raw(method, params, wait)
        })
    }

    /// Run `step` on a connection until it finishes, waiting for the phone
    /// whenever it is away. The connection is kept for the next step.
    fn run<T>(
        &mut self,
        report: &mut dyn FnMut(Progress),
        mut step: impl FnMut(&mut Connection, &mut Sink<'_>) -> Result<T, Error>,
    ) -> Result<T, Error> {
        let mut sink = Sink {
            report,
            waiting_since: None,
            delay: None,
        };
        loop {
            let outcome = match self.connection.take() {
                Some(connection) => Ok(connection),
                None => self.connector.connect(),
            };
            let away = match outcome {
                Ok(mut connection) => match step(&mut connection, &mut sink) {
                    Ok(done) => {
                        self.connection = Some(connection);
                        return Ok(done);
                    }
                    Err(error) => {
                        let away = self.away(error)?;
                        if away == Away::Locked {
                            self.connection = Some(connection);
                        }
                        away
                    }
                },
                Err(error) => self.away(error)?,
            };
            self.wait_out(&mut sink, away)?;
        }
    }

    /// How the phone is away, or the error back once the connector has heard
    /// that it ends the step.
    fn away(&mut self, error: Error) -> Result<Away, Error> {
        Away::of(&error).ok_or_else(|| {
            self.connector.ended(&error);
            error
        })
    }

    fn wait_out(&self, sink: &mut Sink<'_>, away: Away) -> Result<(), Error> {
        let since = match sink.waiting_since {
            Some(since) => since,
            None => {
                let now = Instant::now();
                sink.waiting_since = Some(now);
                (sink.report)(Progress::Waiting { reason: away });
                now
            }
        };
        if self
            .options
            .limit
            .is_some_and(|limit| since.elapsed() >= limit)
        {
            return Err(Error::TimedOut);
        }
        let delay = sink.delay.unwrap_or(self.options.retry_first);
        std::thread::sleep(delay);
        sink.delay = Some((delay * 2).min(self.options.retry_last));
        Ok(())
    }
}

#[derive(Default)]
struct Pull {
    id: Option<String>,
    /// The length and digest the phone named, which a resume must meet again.
    named: Option<(u64, String)>,
    progress: Written,
    verified: bool,
    rides: u32,
}

/// What has been written to the output so far, and its running digest.
#[derive(Default)]
struct Written {
    written: u64,
    stream: Sha256Stream,
}

/// A writer that hashes and counts what passes through it.
struct Hashing<'a, W: Write> {
    out: &'a mut W,
    pull: &'a mut Written,
}

impl<W: Write> Write for Hashing<'_, W> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        let taken = self.out.write(bytes)?;
        self.pull.stream.update(&bytes[..taken]);
        self.pull.written += taken as u64;
        Ok(taken)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.out.flush()
    }
}
