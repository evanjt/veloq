//! Archives over the link: a collection sent to the phone, and the library
//! read back.
//!
//! An import is named by the SHA-256 of its bytes. `import.begin` answers how
//! many bytes of that archive the phone already holds, so a send cut short by
//! a dropped link is resumed by sending the same file again: only the rest
//! crosses, and the frames count from 0 again under the new import id.
//!
//! An export is written on the phone first, then read in ranges of at most
//! [`EXPORT_READ_BYTES`], each answered as raw frames. The bytes read are
//! checked against the digest `export.status` named before the spool is let go.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::time::Duration;

use serde_json::{Value, json};

use crate::client::{Connection, Error};
use crate::digest::Sha256Stream;
use crate::frames::{IMPORT_PAYLOAD_BYTES, import_frame};
use crate::request::EXPORT_READ_BYTES;

/// How long between two asks of `export.status` while the export builds.
pub(crate) const STATUS_POLL: Duration = Duration::from_millis(200);

/// The most of a file read at once while hashing it.
const HASH_SLICE_BYTES: usize = 1024 * 1024;

/// The lowercase hex of a digest, the spelling the phone names digests in.
pub fn hex(digest: &[u8; 32]) -> String {
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(crate) fn file_error(error: &std::io::Error) -> Error {
    Error::File(error.to_string())
}

/// The lowercase hex SHA-256 of everything `reader` holds, and its length.
pub fn sha256_of(reader: &mut impl Read) -> Result<(String, u64), Error> {
    let mut stream = Sha256Stream::new();
    let mut slice = vec![0u8; HASH_SLICE_BYTES];
    let mut length = 0u64;
    loop {
        let read = reader.read(&mut slice).map_err(|e| file_error(&e))?;
        if read == 0 {
            return Ok((hex(&stream.finish()), length));
        }
        stream.update(&slice[..read]);
        length += read as u64;
    }
}

/// A whole number of bytes from a field the phone sends as a number.
pub(crate) fn whole(value: &Value, name: &str) -> Result<u64, Error> {
    value
        .as_f64()
        .filter(|n| n.fract() == 0.0 && (0.0..9_007_199_254_740_992.0).contains(n))
        .map(|n| n as u64)
        .ok_or_else(|| Error::Unreadable(format!("{name} is not a whole number")))
}

pub(crate) fn import_id(value: &Value, name: &str) -> Result<u32, Error> {
    value
        .as_u64()
        .and_then(|id| u32::try_from(id).ok())
        .ok_or_else(|| Error::Unreadable(format!("{name} is not an id")))
}

/// The most digests one `import.check` takes.
pub const CHECK_BATCH: usize = 1000;

/// The digests among `digests` the phone already holds, asked before any byte
/// is sent so a file it has read never crosses the link. Asked in batches of
/// [`CHECK_BATCH`].
pub fn held_digests(
    connection: &mut Connection,
    digests: &[String],
    wait: Duration,
) -> Result<std::collections::BTreeSet<String>, Error> {
    let mut held = std::collections::BTreeSet::new();
    for batch in digests.chunks(CHECK_BATCH) {
        let answer = connection.ask("import.check", &json!({ "sha256s": batch }), wait)?;
        let files = answer["files"]
            .as_array()
            .ok_or_else(|| Error::Unreadable("import.check names no files".into()))?;
        for file in files {
            if file["held"] == true
                && let Some(digest) = file["sha256"].as_str()
            {
                held.insert(digest.to_owned());
            }
        }
    }
    Ok(held)
}

/// Begin the import of an archive of `size` bytes whose digest is `sha256`,
/// and send `reader`'s bytes from the offset the phone answers as inbound
/// frames. `progress` is told the bytes the phone holds and the size, once
/// before the first frame and after each. Returns the import id, for
/// `import.commit`, and the offset the send began at.
pub fn send_archive<R: Read + Seek>(
    connection: &mut Connection,
    name: &str,
    size: u64,
    sha256: &str,
    reader: &mut R,
    wait: Duration,
    mut progress: impl FnMut(u64, u64),
) -> Result<(u32, u64), Error> {
    let begun = connection.ask(
        "import.begin",
        &json!({ "name": name, "size": size, "sha256": sha256 }),
        wait,
    )?;
    let id = import_id(&begun["importId"], "importId")?;
    let offset = whole(&begun["offset"], "offset")?;
    if offset > size {
        return Err(Error::Unreadable(
            "the phone holds more of the archive than it has".into(),
        ));
    }
    reader
        .seek(SeekFrom::Start(offset))
        .map_err(|e| file_error(&e))?;
    progress(offset, size);
    let mut payload = vec![0u8; IMPORT_PAYLOAD_BYTES];
    let (mut sent, mut seq) = (offset, 0u32);
    while sent < size {
        let take = (size - sent).min(IMPORT_PAYLOAD_BYTES as u64) as usize;
        reader
            .read_exact(&mut payload[..take])
            .map_err(|e| file_error(&e))?;
        connection.send_binary(&import_frame(id, seq, &payload[..take]), wait)?;
        sent += take as u64;
        seq += 1;
        progress(sent, size);
    }
    Ok((id, offset))
}

/// What [`import_file`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Imported {
    pub import_id: u32,
    /// The bytes the phone already held when the send began, 0 for a new one.
    pub resumed_from: u64,
    /// The scan and the job the archive was handed to, which `import.status`
    /// follows under the import id.
    pub job_id: u32,
}

/// Send the archive at `path` (a zip, a FIT, a gzipped FIT, a GPX or a TCX)
/// and commit it, which hands it to the phone's scan and stores nothing. The
/// rides are stored by [`confirm_import`] once the athlete has read the scan's
/// preview. A second call with the same file after a dropped link sends only
/// what the phone lacks. `progress` is as [`send_archive`] tells it.
pub fn import_file(
    connection: &mut Connection,
    path: &Path,
    wait: Duration,
    progress: impl FnMut(u64, u64),
) -> Result<Imported, Error> {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| Error::File(format!("{} names no file", path.display())))?;
    let mut file = File::open(path).map_err(|e| file_error(&e))?;
    let (sha256, size) = sha256_of(&mut file)?;
    let (import_id, resumed_from) =
        send_archive(connection, &name, size, &sha256, &mut file, wait, progress)?;
    let committed = connection.ask("import.commit", &json!({ "importId": import_id }), wait)?;
    Ok(Imported {
        import_id,
        resumed_from,
        job_id: self::import_id(&committed["jobId"], "jobId")?,
    })
}

/// The phone's `import.status` for import `import_id`.
pub fn import_status(
    connection: &mut Connection,
    import_id: u32,
    wait: Duration,
) -> Result<Value, Error> {
    connection.ask("import.status", &json!({ "importId": import_id }), wait)
}

/// The scan of import `import_id` as `import.preview` answers it: its entries
/// counted by class and the first page of the rides it would store. Null until
/// the import has been scanned.
pub fn import_preview(
    connection: &mut Connection,
    import_id: u32,
    wait: Duration,
) -> Result<Value, Error> {
    let answer = connection.ask(
        "import.preview",
        &json!({ "importId": import_id, "kind": "new", "offset": 0, "limit": 100 }),
        wait,
    )?;
    Ok(answer["preview"].clone())
}

/// Store what the scan of import `import_id` found, after the athlete
/// confirmed its preview.
pub fn confirm_import(
    connection: &mut Connection,
    import_id: u32,
    wait: Duration,
) -> Result<(), Error> {
    connection
        .ask("import.confirm", &json!({ "importId": import_id }), wait)
        .map(drop)
}

/// Wait for import `import_id` to leave the states the phone works through on
/// its own (receiving, scanning, running), asking every `poll`, and answer the
/// status it reached. `report` is told each status on the way.
pub fn import_settled(
    connection: &mut Connection,
    import_id: u32,
    wait: Duration,
    poll: Duration,
    mut report: impl FnMut(&Value),
) -> Result<Value, Error> {
    loop {
        let status = import_status(connection, import_id, wait)?;
        if !matches!(
            status["state"].as_str(),
            Some("receiving" | "scanning" | "running")
        ) {
            return Ok(status);
        }
        report(&status);
        std::thread::sleep(poll);
    }
}

/// How far an export has got.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExportProgress {
    /// The phone is writing it.
    Building { rides_done: u32, rides: u32 },
    /// It is being read: `read` of `bytes`.
    Reading { read: u64, bytes: u64 },
}

/// What [`export`] read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Exported {
    pub export_id: String,
    pub bytes: u64,
    /// The lowercase hex SHA-256 of the archive, checked against the bytes read.
    pub sha256: String,
    pub rides: u32,
}

/// The status of export `export_id` once it is ready, asked until it is
/// ready or failed.
pub fn ready_export(
    connection: &mut Connection,
    export_id: &str,
    wait: Duration,
    mut progress: impl FnMut(ExportProgress),
) -> Result<Value, Error> {
    loop {
        let status = connection.ask("export.status", &json!({ "exportId": export_id }), wait)?;
        let count = |key: &str| status[key].as_u64().map_or(0, |n| n as u32);
        match status["state"].as_str() {
            Some("ready") => return Ok(status),
            Some("failed") => {
                let why = status["error"].as_str().unwrap_or("the export failed");
                return Err(Error::Remote(why.to_owned()));
            }
            _ => progress(ExportProgress::Building {
                rides_done: count("ridesDone"),
                rides: count("rides"),
            }),
        }
        std::thread::sleep(STATUS_POLL);
    }
}

/// Read export `export_id` from byte `offset` to `bytes`, its length, into
/// `out`, in ranges of at most [`EXPORT_READ_BYTES`]. A read cut short by a
/// dropped link goes on from the count of bytes already written. Returns the
/// bytes written.
pub fn read_export(
    connection: &mut Connection,
    export_id: &str,
    offset: u64,
    bytes: u64,
    out: &mut impl Write,
    wait: Duration,
    progress: impl FnMut(ExportProgress),
) -> Result<u64, Error> {
    let span = Span {
        offset,
        bytes,
        range: EXPORT_READ_BYTES,
    };
    read_export_in(connection, export_id, span, out, wait, progress)
}

/// Which bytes of an export to read, and in how large ranges.
#[derive(Debug, Clone, Copy)]
pub struct Span {
    /// The first byte to read.
    pub offset: u64,
    /// The length of the export, where the read ends.
    pub bytes: u64,
    /// The most each read asks for, clamped to 1 and [`EXPORT_READ_BYTES`].
    pub range: u64,
}

/// [`read_export`] over a [`Span`].
pub fn read_export_in(
    connection: &mut Connection,
    export_id: &str,
    span: Span,
    out: &mut impl Write,
    wait: Duration,
    mut progress: impl FnMut(ExportProgress),
) -> Result<u64, Error> {
    let Span { offset, bytes, .. } = span;
    let range = span.range.clamp(1, EXPORT_READ_BYTES);
    let mut read = offset;
    while read < bytes {
        let length = (bytes - read).min(range);
        let got = connection.ask_raw(
            "export.read",
            &json!({ "exportId": export_id, "offset": read, "length": length }),
            wait,
        )?;
        if got.is_empty() || got.len() as u64 > length {
            return Err(Error::Unreadable(format!(
                "a read of {length} bytes answered {}",
                got.len()
            )));
        }
        out.write_all(&got).map_err(|e| file_error(&e))?;
        read += got.len() as u64;
        progress(ExportProgress::Reading { read, bytes });
    }
    Ok(read - offset)
}

/// A writer that hashes what passes through it.
struct Hashing<'a, W: Write> {
    out: &'a mut W,
    stream: Sha256Stream,
}

impl<W: Write> Write for Hashing<'_, W> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        let written = self.out.write(bytes)?;
        self.stream.update(&bytes[..written]);
        Ok(written)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.out.flush()
    }
}

/// Export the library with the `export.begin` options `options` into `out`:
/// begin, wait until it is ready, read it whole, check it against the digest
/// the phone named and let the phone delete its spool.
pub fn export(
    connection: &mut Connection,
    options: &Value,
    out: &mut impl Write,
    wait: Duration,
    mut progress: impl FnMut(ExportProgress),
) -> Result<Exported, Error> {
    let begun = connection.ask("export.begin", options, wait)?;
    let export_id = begun["exportId"]
        .as_str()
        .ok_or_else(|| Error::Unreadable("exportId is not text".into()))?
        .to_owned();
    let status = ready_export(connection, &export_id, wait, &mut progress)?;
    let bytes = whole(&status["bytes"], "bytes")?;
    let named = status["sha256"]
        .as_str()
        .ok_or_else(|| Error::Unreadable("a ready export names no sha256".into()))?
        .to_owned();
    let mut hashing = Hashing {
        out,
        stream: Sha256Stream::new(),
    };
    read_export(
        connection,
        &export_id,
        0,
        bytes,
        &mut hashing,
        wait,
        &mut progress,
    )?;
    let sha256 = hex(&hashing.stream.finish());
    if sha256 != named {
        return Err(Error::Unreadable(
            "the export did not arrive intact: its digest differs".into(),
        ));
    }
    connection.ask("export.done", &json!({ "exportId": export_id }), wait)?;
    Ok(Exported {
        export_id,
        bytes,
        sha256,
        rides: status["rides"].as_u64().map_or(0, |n| n as u32),
    })
}
