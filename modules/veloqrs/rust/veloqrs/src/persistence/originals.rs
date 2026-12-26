//! Where a ride's original bytes live.
//!
//! The decoded rows are lossy: the decoder reads some of a file's messages and
//! quantises what it keeps. A ride no connector can serve again (an imported
//! file, a recording, a library with no account) has no other copy of its
//! original, so the file is kept here, deflated, beside the rows decoded from
//! it. `ride_originals` holds one row per activity key and nothing else reads
//! or writes it.
//!
//! The body is inflated and checked against its `sha256` on every read, so a
//! damaged row answers `None` rather than a wrong file. A reader that meets one
//! notes the ride as owing its original in [`crate::persistence::part_repairs`],
//! and the repair pass writes the body back from a file that matches the row's
//! length and digest, through [`restore_original`]. A body that fails and that
//! nothing restores is marked lost in `lost_at` by [`settle_original`], so the
//! decoded rows stand as the record and every later read says so.

use std::io::{Read, Write};

use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::source_kind::SourceKind;
use crate::remote::digest::sha256;

/// Deflate level of the stored body.
const LEVEL: u32 = 9;

/// Deflate level of a columnar body deflated for a writer. On a measured FIT
/// file its stream is 5.4 % larger than at [`LEVEL`] and takes a third of the
/// time.
const EXPORT_LEVEL: u32 = 6;

#[cfg(test)]
thread_local! {
    static DEFLATE_CALLS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
    static VERIFIED_BODIES: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

/// Count one deflate pass on this thread. Every writer of a deflate stream in
/// the persistence layer calls it, so a test can pin the compression a read does.
#[cfg(test)]
pub(super) fn count_deflate() {
    DEFLATE_CALLS.with(|calls| calls.set(calls.get() + 1));
}

pub(crate) fn deflate(bytes: &[u8]) -> std::io::Result<Vec<u8>> {
    deflate_at(bytes, LEVEL)
}

fn deflate_at(bytes: &[u8], level: u32) -> std::io::Result<Vec<u8>> {
    #[cfg(test)]
    count_deflate();
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::new(level));
    encoder.write_all(bytes)?;
    encoder.finish()
}

/// The raw deflate stream a writer takes for a kept original, given the codec
/// its row holds, the body as stored and the file it verified to. A deflate
/// body already is that stream, so it is handed over as it is kept. A columnar
/// body is deflated once from the file it rebuilds.
fn export_stream(codec: &str, body: Vec<u8>, bytes: &[u8]) -> std::io::Result<Vec<u8>> {
    if codec == CODEC_DEFLATE {
        Ok(body)
    } else {
        deflate_at(bytes, EXPORT_LEVEL)
    }
}

/// The body is one raw deflate stream of the file.
const CODEC_DEFLATE: &str = "deflate";
/// The body is the container of [`super::fit_columns`].
const CODEC_COLUMNS: &str = "fit-columns";
/// The body is the container of [`super::health_columns`].
const CODEC_HEALTH_COLUMNS: &str = "health-columns";

/// The longest FIT file the columnar container is tried for. The tokens and the
/// columns built beside the file cost a multiple of it, so a longer file is kept
/// as deflate rather than risk the memory of a phone.
pub const MAX_COLUMNS_INPUT_BYTES: usize = 8 * 1024 * 1024;

/// The one writer of a body: the codec to record and the bytes to store for
/// `bytes` of `format`. A FIT file is stored as columns when the container
/// decodes to the same bytes and is smaller than the deflate stream, and as
/// deflate otherwise. A health session's text is stored the same way under its
/// own container.
fn encode_body(format: &str, bytes: &[u8]) -> std::io::Result<(&'static str, Vec<u8>)> {
    let deflated = deflate(bytes)?;
    if format == "fit" && !bytes.is_empty() && bytes.len() <= MAX_COLUMNS_INPUT_BYTES {
        let packed = super::fit_columns::encode(&veloq_import::fit_raw::RawFit::tokenise(bytes));
        if packed.len() < deflated.len()
            && super::fit_columns::decode(&packed).is_ok_and(|back| {
                back.len() == bytes.len() && sha256(&[back.as_slice()]) == sha256(&[bytes])
            })
        {
            return Ok((CODEC_COLUMNS, packed));
        }
    }
    if format == "health"
        && let Some(packed) = std::str::from_utf8(bytes)
            .ok()
            .and_then(super::health_columns::encode)
        && packed.len() < deflated.len()
        && super::health_columns::decode(&packed).is_ok_and(|back| {
            back.len() == bytes.len() && sha256(&[back.as_slice()]) == sha256(&[bytes])
        })
    {
        return Ok((CODEC_HEALTH_COLUMNS, packed));
    }
    Ok((CODEC_DEFLATE, deflated))
}

/// The file a body holds, `None` when it does not read under `codec`.
fn decode_body(codec: &str, body: &[u8], raw_len: i64) -> Option<Vec<u8>> {
    match codec {
        CODEC_DEFLATE => {
            let mut bytes = Vec::with_capacity(usize::try_from(raw_len).unwrap_or(0));
            DeflateDecoder::new(body).read_to_end(&mut bytes).ok()?;
            Some(bytes)
        }
        CODEC_COLUMNS => super::fit_columns::decode(body).ok(),
        CODEC_HEALTH_COLUMNS => super::health_columns::decode(body).ok(),
        _ => None,
    }
}

fn io_err(e: std::io::Error) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(e))
}

/// Keep `bytes` as the original of `key`, replacing the one before. `source`
/// names where the ride came from and `format` what the bytes are (`"fit"`).
/// The row is written whole, so a ride marked as having lost its original is
/// unmarked once its file is kept again. A ride the re-derive pass looked at
/// is owed to it again in the same transaction, since it now has a file to
/// derive from.
pub fn keep_original(
    conn: &Connection,
    key: &str,
    source: SourceKind,
    format: &str,
    bytes: &[u8],
    kept_at: i64,
) -> SqlResult<()> {
    let (codec, body) = encode_body(format, bytes).map_err(io_err)?;
    let digest = sha256(&[bytes]);
    let tx = super::WriteTxn::begin(conn)?;
    tx.execute(
        "INSERT OR REPLACE INTO ride_originals
            (activity_id, source, format, raw_len, sha256, body, kept_at, body_codec, lost_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL)",
        params![
            key,
            source,
            format,
            bytes.len() as i64,
            digest.as_slice(),
            body,
            kept_at,
            codec
        ],
    )?;
    super::ride_parts::owe_again(&tx, key)?;
    tx.commit()
}

/// Keep the file intervals.icu serves for `key` now as its original. A kept
/// original with other bytes is held beside it, so a replaced file loses none.
pub(crate) fn keep_served(
    conn: &Connection,
    key: &str,
    source: SourceKind,
    format: &str,
    bytes: &[u8],
    kept_at: i64,
) -> SqlResult<()> {
    if original_of(conn, key)?.is_some_and(|kept| kept != bytes) {
        move_original_to_extras(conn, key)?;
    }
    keep_original(conn, key, source, format, bytes, kept_at)
}

/// Move the phone recording's original held under `from` to `to`, when `to`
/// holds no original of its own. A ride settled against another row's copy is
/// removed with its original, and the recording's file is not kept anywhere
/// else once its upload is confirmed. Returns whether it moved.
pub(crate) fn move_recording_original(conn: &Connection, from: &str, to: &str) -> SqlResult<bool> {
    let recorded: bool = conn
        .prepare_cached("SELECT 1 FROM ride_originals WHERE activity_id = ?1 AND source = ?2")?
        .exists(params![from, SourceKind::Phone])?;
    let held: bool = conn
        .prepare_cached("SELECT 1 FROM ride_originals WHERE activity_id = ?1")?
        .exists(params![to])?;
    if !recorded || held {
        return Ok(false);
    }
    let Some(bytes) = original_of(conn, from)? else {
        return Ok(false);
    };
    let kept_at = original_kept_at(conn, from)?.unwrap_or_default();
    keep_original(conn, to, SourceKind::Phone, "fit", &bytes, kept_at)?;
    Ok(true)
}

/// Move every file kept for the ride `from` to the ride `to`, inside the
/// caller's transaction, whatever source gave it. `from`'s original becomes
/// `to`'s when `to` keeps none, and is held beside it otherwise; the files held
/// beside `from` are held beside `to`. A file `to` already keeps is not kept
/// twice, and `to`'s own original stays its original. The rows under `from`
/// stay for its removal to take.
pub(crate) fn move_files(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    let became_original = conn.execute(
        "INSERT INTO ride_originals
            (activity_id, source, format, raw_len, sha256, body, kept_at, body_codec, lost_at)
         SELECT ?2, source, format, raw_len, sha256, body, kept_at, body_codec, lost_at
         FROM ride_originals WHERE activity_id = ?1
           AND NOT EXISTS (SELECT 1 FROM ride_originals WHERE activity_id = ?2)",
        params![from, to],
    )?;
    set_files_beside(conn, from, to)?;
    if became_original > 0 {
        super::ride_parts::owe_again(conn, to)?;
    }
    Ok(())
}

/// Hold every file kept for the ride `from` beside the ride `to`, inside the
/// caller's transaction, none of them as `to`'s original: a race that lies on
/// its first leg keeps its file there and names nothing of the leg. A file
/// `to` already keeps is not kept twice. The rows under `from` stay for its
/// removal to take.
pub(crate) fn set_files_beside(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    for table in ["ride_originals", "ride_original_extras"] {
        conn.execute(
            &format!(
                "INSERT OR IGNORE INTO ride_original_extras
                    (activity_id, sha256, source, format, raw_len, body, kept_at, body_codec)
                 SELECT ?2, f.sha256, f.source, f.format, f.raw_len, f.body, f.kept_at,
                        f.body_codec
                 FROM {table} f WHERE f.activity_id = ?1
                   AND NOT EXISTS (SELECT 1 FROM ride_originals o
                                   WHERE o.activity_id = ?2 AND o.sha256 = f.sha256)"
            ),
            params![from, to],
        )?;
    }
    Ok(())
}

/// Whether `offered` would replace `held` as a ride's original: it holds every
/// message and field of `held`, or more messages and fields than it. A file
/// with the bytes of `held`, or either one not FIT, never does. The fields are
/// counted from the raw tokens of each file, without decoding a value.
pub fn replaces(held: &[u8], offered: &[u8]) -> bool {
    if held == offered {
        return false;
    }
    let (Some(offered), Some(held)) = (
        veloq_import::fit_raw::field_census(offered),
        veloq_import::fit_raw::field_census(held),
    ) else {
        return false;
    };
    held.is_subset(&offered) || offered.len() > held.len()
}

/// Whether [`keep_fuller`] would make `bytes` the original of `key`: the ride
/// keeps an original, `bytes` is not already held beside it, and [`replaces`].
pub fn would_replace(conn: &Connection, key: &str, bytes: &[u8]) -> SqlResult<bool> {
    let digest = sha256(&[bytes]);
    let held_as_extra = conn
        .prepare_cached(
            "SELECT 1 FROM ride_original_extras WHERE activity_id = ?1 AND sha256 = ?2",
        )?
        .exists(params![key, digest.as_slice()])?;
    if held_as_extra {
        return Ok(false);
    }
    Ok(original_of(conn, key)?.is_some_and(|kept| replaces(&kept, bytes)))
}

/// Offer `bytes` as a file of the ride `key`, losing nothing the athlete gave.
///
/// A file with the bytes of one already held is not stored again. Every other
/// file is kept, because two files that differ in any byte can differ in a
/// value, and a file that is not FIT has no field set to compare. Which file is
/// the original is decided by the messages and fields of the two: a file that
/// holds every message and field of the original replaces it, and otherwise the
/// one with more messages and fields is the original. The file that is not the
/// original is held in `ride_original_extras` with its own format.
pub fn keep_fuller(
    conn: &Connection,
    key: &str,
    source: SourceKind,
    format: &str,
    bytes: &[u8],
    kept_at: i64,
) -> SqlResult<()> {
    let digest = sha256(&[bytes]);
    let held_as_extra = conn
        .prepare_cached(
            "SELECT 1 FROM ride_original_extras WHERE activity_id = ?1 AND sha256 = ?2",
        )?
        .exists(params![key, digest.as_slice()])?;
    let Some(kept) = original_of(conn, key)? else {
        return if held_as_extra {
            Ok(())
        } else {
            keep_original(conn, key, source, format, bytes, kept_at)
        };
    };
    if held_as_extra || kept == bytes {
        return Ok(());
    }
    if replaces(&kept, bytes) {
        move_original_to_extras(conn, key)?;
        keep_original(conn, key, source, format, bytes, kept_at)
    } else {
        set_aside(conn, key, source, format, bytes, kept_at)
    }
}

/// Keep `bytes` as `key`'s original, setting the one held aside.
pub(crate) fn replace_original(
    conn: &Connection,
    key: &str,
    source: SourceKind,
    format: &str,
    bytes: &[u8],
    kept_at: i64,
) -> SqlResult<()> {
    move_original_to_extras(conn, key)?;
    keep_original(conn, key, source, format, bytes, kept_at)
}

pub(crate) fn set_aside(
    conn: &Connection,
    key: &str,
    source: SourceKind,
    format: &str,
    bytes: &[u8],
    kept_at: i64,
) -> SqlResult<()> {
    let (codec, body) = encode_body(format, bytes).map_err(io_err)?;
    conn.execute(
        "INSERT OR IGNORE INTO ride_original_extras
            (activity_id, sha256, source, format, raw_len, body, kept_at, body_codec)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            key,
            sha256(&[bytes]).as_slice(),
            source,
            format,
            bytes.len() as i64,
            body,
            kept_at,
            codec
        ],
    )?;
    Ok(())
}

fn move_original_to_extras(conn: &Connection, key: &str) -> SqlResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO ride_original_extras
            (activity_id, sha256, source, format, raw_len, body, kept_at, body_codec)
         SELECT activity_id, sha256, source, format, raw_len, body, kept_at, body_codec
         FROM ride_originals WHERE activity_id = ?1",
        params![key],
    )?;
    Ok(())
}

/// The files held beside the original of `key`, inflated and checked against
/// their digests, oldest first. A damaged body is left out.
pub fn extra_originals_of(conn: &Connection, key: &str) -> SqlResult<Vec<Vec<u8>>> {
    Ok(extra_files_of(conn, key)?
        .into_iter()
        .map(|(_, bytes)| bytes)
        .collect())
}

/// The files held beside the original of `key`, each with its format, inflated
/// and checked against its digest, in the order [`extra_originals_of`] gives
/// them. A damaged body is left out.
pub fn extra_files_of(conn: &Connection, key: &str) -> SqlResult<Vec<(String, Vec<u8>)>> {
    Ok(extra_files_by_source_of(conn, key)?
        .into_iter()
        .map(|(_, format, bytes)| (format, bytes))
        .collect())
}

/// [`extra_files_of`] with the source each file came from, the word as kept,
/// first.
pub(crate) fn extra_files_by_source_of(
    conn: &Connection,
    key: &str,
) -> SqlResult<Vec<(String, String, Vec<u8>)>> {
    let mut statement = conn.prepare_cached(
        "SELECT source, format, raw_len, sha256, body, body_codec FROM ride_original_extras
         WHERE activity_id = ?1 ORDER BY kept_at, sha256",
    )?;
    let rows = statement
        .query_map(params![key], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, Vec<u8>>(3)?,
                r.get::<_, Vec<u8>>(4)?,
                r.get::<_, String>(5)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(source, format, raw_len, digest, body, codec)| {
            verified(key, raw_len, &digest, &body, &codec).map(|bytes| (source, format, bytes))
        })
        .collect())
}

/// The files held beside the original of `key` as stored, in the order
/// [`extra_originals_of`] gives them, each checked against its digest. A damaged
/// body is left out.
pub fn extra_stored_originals_of(conn: &Connection, key: &str) -> SqlResult<Vec<StoredOriginal>> {
    let mut statement = conn.prepare_cached(
        "SELECT source, raw_len, sha256, body, format, body_codec FROM ride_original_extras
         WHERE activity_id = ?1 ORDER BY kept_at, sha256",
    )?;
    let rows = statement
        .query_map(params![key], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, Vec<u8>>(2)?,
                r.get::<_, Vec<u8>>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(source, raw_len, digest, body, format, codec)| {
            let bytes = verified(key, raw_len, &digest, &body, &codec)?;
            Some(StoredOriginal {
                source,
                format,
                raw_len: bytes.len() as u64,
                crc32: crc32fast::hash(&bytes),
                body: export_stream(&codec, body, &bytes).ok()?,
            })
        })
        .collect())
}

/// A kept original as a writer takes it: a deflate stream of the file with what
/// a reader needs to check and place it. A body stored as deflate is handed
/// over as kept. A body stored as columns is deflated from the file it rebuilds,
/// so the stream inflates to the same file under either codec, though its bytes
/// differ.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredOriginal {
    /// Where the ride came from, the word as kept.
    pub source: String,
    /// What the file is: `fit`, `gpx`, `tcx` or `health`.
    pub format: String,
    /// The length of the file once inflated.
    pub raw_len: u64,
    /// CRC-32 of the inflated file.
    pub crc32: u32,
    /// The raw deflate stream of the file.
    pub body: Vec<u8>,
}

/// Read `body` under `codec` and hold it to the length and digest kept beside it.
fn verified(key: &str, raw_len: i64, digest: &[u8], body: &[u8], codec: &str) -> Option<Vec<u8>> {
    #[cfg(test)]
    VERIFIED_BODIES.with(|calls| calls.set(calls.get() + 1));
    let Some(bytes) = decode_body(codec, body, raw_len).filter(|bytes| {
        bytes.len() as i64 == raw_len && sha256(&[bytes.as_slice()]).as_slice() == digest
    }) else {
        log::warn!("veloqrs: [originals] The kept original of {key} does not match its digest");
        return None;
    };
    Some(bytes)
}

/// The kept row of an original: the length and digest it was kept with and
/// the stored body.
struct KeptRow {
    raw_len: i64,
    digest: Vec<u8>,
    body: Vec<u8>,
    codec: String,
    format: String,
    source: String,
}

impl KeptRow {
    fn verified(&self, key: &str) -> Option<Vec<u8>> {
        verified(key, self.raw_len, &self.digest, &self.body, &self.codec)
    }
}

fn kept_row(conn: &Connection, key: &str) -> SqlResult<Option<KeptRow>> {
    conn.prepare_cached(
        "SELECT raw_len, sha256, body, body_codec, format, source FROM ride_originals
         WHERE activity_id = ?1",
    )?
    .query_row(params![key], |r| {
        Ok(KeptRow {
            raw_len: r.get(0)?,
            digest: r.get(1)?,
            body: r.get(2)?,
            codec: r.get(3)?,
            format: r.get(4)?,
            source: r.get(5)?,
        })
    })
    .optional()
}

/// One activity's kept original, its row read once and its body held to its
/// digest at most once, so a screen read that asks several things of the file
/// checks it once.
pub(crate) struct KeptOriginal<'c> {
    conn: &'c Connection,
    key: &'c str,
    row: std::cell::OnceCell<SqlResult<Option<KeptRow>>>,
    bytes: std::cell::OnceCell<Option<Vec<u8>>>,
}

impl<'c> KeptOriginal<'c> {
    pub(crate) fn of(conn: &'c Connection, key: &'c str) -> Self {
        Self {
            conn,
            key,
            row: std::cell::OnceCell::new(),
            bytes: std::cell::OnceCell::new(),
        }
    }

    fn row(&self) -> Option<&KeptRow> {
        self.row
            .get_or_init(|| kept_row(self.conn, self.key))
            .as_ref()
            .ok()?
            .as_ref()
    }

    /// The format and source of the kept original, read without checking its body.
    pub(crate) fn format_and_source(&self) -> Option<(&str, SourceKind)> {
        let row = self.row()?;
        Some((row.format.as_str(), SourceKind::parse(&row.source)?))
    }

    /// The kept file once it matches its digest. A body that fails is noted
    /// for repair once.
    pub(crate) fn verified(&self) -> Option<&[u8]> {
        self.bytes
            .get_or_init(|| {
                let bytes = self.row()?.verified(self.key);
                if bytes.is_none() {
                    note_damaged(self.conn, self.key);
                }
                bytes
            })
            .as_deref()
    }

    /// An original is kept and its body does not read back to what was kept.
    pub(crate) fn unreadable(&self) -> bool {
        match self.row.get_or_init(|| kept_row(self.conn, self.key)) {
            Ok(None) => false,
            Ok(Some(_)) => self.verified().is_none(),
            Err(_) => self
                .conn
                .prepare_cached("SELECT 1 FROM ride_originals WHERE activity_id = ?1")
                .and_then(|mut statement| statement.exists(params![self.key]))
                .unwrap_or(false),
        }
    }
}

/// Note that the kept original of `key`, read through `conn`, failed its check.
fn note_damaged(conn: &Connection, key: &str) {
    crate::persistence::part_repairs::note(
        conn,
        key,
        &crate::persistence::part_repairs::Part::Original,
    );
}

/// The original of `key`, inflated. `None` when none is kept, or when the
/// stored body no longer inflates to the bytes that were kept, and then the
/// ride owes its original a repair.
pub fn original_of(conn: &Connection, key: &str) -> SqlResult<Option<Vec<u8>>> {
    let Some(row) = kept_row(conn, key)? else {
        return Ok(None);
    };
    let bytes = row.verified(key);
    if bytes.is_none() {
        note_damaged(conn, key);
    }
    Ok(bytes)
}

/// The original of `key`, inflated, with the format its row names, from one
/// read of the row. `None` under the same conditions as [`original_of`].
pub fn original_with_format_of(
    conn: &Connection,
    key: &str,
) -> SqlResult<Option<(String, Vec<u8>)>> {
    let Some(row) = kept_row(conn, key)? else {
        return Ok(None);
    };
    let bytes = row.verified(key);
    if bytes.is_none() {
        note_damaged(conn, key);
    }
    Ok(bytes.map(|bytes| (row.format, bytes)))
}

/// The format of the original of `key`, once its body is read back and matches
/// the digest kept with it, without compressing it again. `None` under the same
/// conditions as [`stored_original_of`].
pub fn original_format_of(conn: &Connection, key: &str) -> SqlResult<Option<String>> {
    Ok(original_with_format_of(conn, key)?.map(|(format, _)| format))
}

/// The original of `key` as stored, checked against its digest. `None` when
/// none is kept or the stored body does not match what was kept, and then the
/// ride owes its original a repair.
pub fn stored_original_of(conn: &Connection, key: &str) -> SqlResult<Option<StoredOriginal>> {
    let row = conn
        .prepare_cached(
            "SELECT source, raw_len, sha256, format, body, body_codec FROM ride_originals WHERE activity_id = ?1",
        )?
        .query_row(params![key], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, Vec<u8>>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Vec<u8>>(4)?,
                r.get::<_, String>(5)?,
            ))
        })
        .optional()?;
    let Some((source, raw_len, digest, format, body, codec)) = row else {
        return Ok(None);
    };
    let Some(bytes) = verified(key, raw_len, &digest, &body, &codec) else {
        note_damaged(conn, key);
        return Ok(None);
    };
    let body = export_stream(&codec, body, &bytes).map_err(io_err)?;
    Ok(Some(StoredOriginal {
        source,
        format,
        raw_len: bytes.len() as u64,
        crc32: crc32fast::hash(&bytes),
        body,
    }))
}

/// When the original of `key` was kept, `None` when none is.
pub fn original_kept_at(conn: &Connection, key: &str) -> SqlResult<Option<i64>> {
    conn.prepare_cached("SELECT kept_at FROM ride_originals WHERE activity_id = ?1")?
        .query_row(params![key], |r| r.get(0))
        .optional()
}

/// Whether an original is kept for `key` and its stored body fails the check
/// against its digest, so nothing can serve it as the file it was. The check is
/// the one [`original_of`] makes, and nothing is compressed to make it: a detail
/// read asks this on every open.
pub fn original_unreadable(conn: &Connection, key: &str) -> bool {
    KeptOriginal::of(conn, key).unreadable()
}

/// The beat intervals of the `hrv` messages of the kept original of `key`, in
/// seconds, `None` for a slot the device left unset. Empty when no original is
/// kept, it is not a FIT file or its body does not read, and then the ride owes
/// its original a repair.
///
/// A columnar body is read in place, its frame's checksum being the check. A
/// deflate body is inflated once and checked against its digest, then read from
/// its tokens. Neither is compressed again to answer.
pub fn hrv_beat_intervals_of(conn: &Connection, key: &str) -> SqlResult<Vec<Option<f64>>> {
    let Some(row) = kept_row(conn, key)? else {
        return Ok(Vec::new());
    };
    if row.format != "fit" {
        return Ok(Vec::new());
    }
    match row.codec.as_str() {
        CODEC_COLUMNS => Ok(match super::fit_columns::hrv_beat_intervals(&row.body) {
            Ok(beats) => beats,
            Err(_) => {
                note_damaged(conn, key);
                Vec::new()
            }
        }),
        CODEC_DEFLATE => match row.verified(key) {
            Some(bytes) => Ok(super::fit_columns::hrv_beat_intervals_of_tokens(
                &veloq_import::fit_raw::RawFit::tokenise(&bytes),
            )),
            None => {
                note_damaged(conn, key);
                Ok(Vec::new())
            }
        },
        _ => Ok(Vec::new()),
    }
}

/// What the kept original of a ride reads as.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OriginalState {
    /// No original is kept for the ride.
    Absent,
    /// The kept body inflates to the bytes that were kept.
    Intact,
    /// The kept body fails its digest and nothing restored it, since the Unix
    /// second the first read found it.
    Lost { since: i64 },
}

/// Hold the lost mark of `key` to what its kept original reads as now.
///
/// This is the one writer of the mark. A body that fails its digest is marked
/// from `at`, unless it is marked already, when the first time stands; a body
/// that reads whole is unmarked. The damaged row is kept either way: it is the
/// record that the ride had an original, and dropping it would make the ride
/// read as one that never had one. Keeping the file again through
/// [`keep_original`] writes a fresh row, so the mark goes with the old body.
///
/// A caller runs whatever restore it has before this, so a ride marked here is
/// one nothing restored.
pub fn settle_original(conn: &Connection, key: &str, at: i64) -> SqlResult<OriginalState> {
    let row = conn
        .prepare_cached(
            "SELECT raw_len, sha256, body, lost_at, body_codec FROM ride_originals
             WHERE activity_id = ?1",
        )?
        .query_row(params![key], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Vec<u8>>(1)?,
                r.get::<_, Vec<u8>>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .optional()?;
    let Some((raw_len, digest, body, lost_at, codec)) = row else {
        return Ok(OriginalState::Absent);
    };
    if verified(key, raw_len, &digest, &body, &codec).is_some() {
        if lost_at.is_some() {
            conn.execute(
                "UPDATE ride_originals SET lost_at = NULL WHERE activity_id = ?1",
                params![key],
            )?;
        }
        return Ok(OriginalState::Intact);
    }
    if let Some(since) = lost_at {
        return Ok(OriginalState::Lost { since });
    }
    conn.execute(
        "UPDATE ride_originals SET lost_at = ?2 WHERE activity_id = ?1",
        params![key, at],
    )?;
    log::warn!("veloqrs: [originals] The original of {key} is lost; its rows are the record");
    Ok(OriginalState::Lost { since: at })
}

/// Settle the rides a read found with an unreadable original, and every ride
/// already marked, so one whose body came back by any writer is unmarked too.
/// Answers the keys still marked, in key order.
pub fn settle_lost_originals(conn: &Connection, found: &[&str], at: i64) -> SqlResult<Vec<String>> {
    let mut keys: std::collections::BTreeSet<String> =
        found.iter().map(|key| (*key).to_string()).collect();
    keys.extend(lost_originals(conn)?.into_iter().map(|(key, _)| key));
    let mut lost = Vec::new();
    for key in keys {
        if let OriginalState::Lost { .. } = settle_original(conn, &key, at)? {
            lost.push(key);
        }
    }
    Ok(lost)
}

/// [`settle_lost_originals`] for a run that read the library on a thread of
/// its own and found the keys `found` unreadable, held as a write so a
/// suspension waits for it. The run's own output is written by then, so a mark
/// that cannot be written is logged under `run` and fails nothing.
pub(crate) fn settle_after_run(conn: &Connection, found: &[String], run: &str) {
    let found: Vec<&str> = found.iter().map(String::as_str).collect();
    let settled = super::suspension::begin_write()
        .ok_or_else(|| "refused while the engine is suspended".to_string())
        .and_then(|_write| {
            settle_lost_originals(conn, &found, chrono::Utc::now().timestamp())
                .map_err(|e| e.to_string())
        });
    if let Err(e) = settled {
        log::warn!("veloqrs: [{run}] Lost originals not marked: {e}");
    }
}

/// When the original of `key` was found lost, as the mark holds it. `None`
/// for a ride with no original, or one whose original has not been found
/// failing.
pub fn original_lost_since(conn: &Connection, key: &str) -> SqlResult<Option<i64>> {
    Ok(conn
        .prepare_cached("SELECT lost_at FROM ride_originals WHERE activity_id = ?1")?
        .query_row(params![key], |r| r.get::<_, Option<i64>>(0))
        .optional()?
        .flatten())
}

/// Every ride marked as having lost its original, with when it was found, in
/// key order.
pub fn lost_originals(conn: &Connection) -> SqlResult<Vec<(String, i64)>> {
    conn.prepare_cached(
        "SELECT activity_id, lost_at FROM ride_originals
         WHERE lost_at IS NOT NULL ORDER BY activity_id",
    )?
    .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
    .collect()
}

/// Whether a kept original of `key` fails its check. A ride with none kept has
/// nothing to fail.
pub(crate) fn fails_check(conn: &Connection, key: &str) -> SqlResult<bool> {
    Ok(kept_row(conn, key)?.is_some_and(|row| row.verified(key).is_none()))
}

/// Write the kept original of `key` back from the first of `files` whose length
/// and `sha256` are the ones its row was kept with, so the row reads as the
/// file it was. Its source, format and time kept stay as they are. False, and
/// nothing written, when no original is kept or none of `files` is that file.
pub(crate) fn restore_original<'a>(
    conn: &Connection,
    key: &str,
    files: impl IntoIterator<Item = &'a [u8]>,
) -> SqlResult<bool> {
    let Some(row) = kept_row(conn, key)? else {
        return Ok(false);
    };
    let Some(file) = files.into_iter().find(|file| {
        file.len() as i64 == row.raw_len && sha256(&[file]).as_slice() == row.digest.as_slice()
    }) else {
        return Ok(false);
    };
    let (codec, body) = encode_body(&row.format, file).map_err(io_err)?;
    conn.prepare_cached(
        "UPDATE ride_originals SET body = ?2, body_codec = ?4, lost_at = NULL
         WHERE activity_id = ?1 AND sha256 = ?3",
    )?
    .execute(params![key, body, row.digest, codec])?;
    Ok(true)
}

/// A kept file: the source it was kept under, the format it was stored as, and
/// its bytes.
pub(crate) type KeptFile = (SourceKind, String, Vec<u8>);

/// The kept files of `key` with the source and stored format of each, the
/// original first and then those held beside it. A file whose source word does
/// not parse is left out.
pub(crate) fn kept_formatted_files_of(conn: &Connection, key: &str) -> SqlResult<Vec<KeptFile>> {
    let mut files = Vec::new();
    if let Some((format, bytes)) = original_with_format_of(conn, key)? {
        let main: Option<String> = conn
            .prepare_cached("SELECT source FROM ride_originals WHERE activity_id = ?1")?
            .query_row(params![key], |row| row.get(0))
            .optional()?;
        if let Some(kind) = main.as_deref().and_then(SourceKind::parse_any) {
            files.push((kind, format, bytes));
        }
    }
    for (word, format, bytes) in extra_files_by_source_of(conn, key)? {
        if let Some(kind) = SourceKind::parse_any(&word) {
            files.push((kind, format, bytes));
        }
    }
    Ok(files)
}

/// The kept files of `key` with the source each was kept under, the original
/// first and then those held beside it. A file whose source word does not parse
/// is left out.
pub(crate) fn kept_files_of(conn: &Connection, key: &str) -> SqlResult<Vec<(SourceKind, Vec<u8>)>> {
    Ok(kept_formatted_files_of(conn, key)?
        .into_iter()
        .map(|(kind, _, bytes)| (kind, bytes))
        .collect())
}

/// The kept file of `key` from `source`, the original first, or `None` when no
/// file from there is kept or its body is damaged.
pub(crate) fn original_from(
    conn: &Connection,
    key: &str,
    source: SourceKind,
) -> SqlResult<Option<Vec<u8>>> {
    Ok(kept_files_of(conn, key)?
        .into_iter()
        .find(|(kind, _)| *kind == source)
        .map(|(_, bytes)| bytes))
}

/// Remove the kept files of `key` whose source `leaves`, and keep the rest
/// again. A file that stays takes the original's place when the original goes,
/// through [`keep_fuller`], so a file held beside a removed original is
/// promoted rather than lost. Runs in the caller's write transaction.
pub(crate) fn release_kept_files(
    conn: &Connection,
    key: &str,
    leaves: impl Fn(SourceKind) -> bool,
) -> SqlResult<()> {
    let staying: Vec<KeptFile> = kept_formatted_files_of(conn, key)?
        .into_iter()
        .filter(|(kind, ..)| !leaves(*kind))
        .collect();
    let kept_at = original_kept_at(conn, key)?.unwrap_or_default();
    conn.execute(
        "DELETE FROM ride_originals WHERE activity_id = ?1",
        params![key],
    )?;
    conn.execute(
        "DELETE FROM ride_original_extras WHERE activity_id = ?1",
        params![key],
    )?;
    for (kind, format, bytes) in staying {
        keep_fuller(conn, key, kind, &format, &bytes, kept_at)?;
    }
    Ok(())
}

/// Drop the original of `key` and the files held beside it, if any are kept.
pub fn drop_original(conn: &Connection, key: &str) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM ride_original_extras WHERE activity_id = ?1",
        params![key],
    )?;
    conn.execute(
        "DELETE FROM ride_originals WHERE activity_id = ?1",
        params![key],
    )?;
    Ok(())
}

/// The bytes the kept originals take on disk, for the storage screen.
pub fn originals_bytes(conn: &Connection) -> SqlResult<i64> {
    conn.query_row(
        "SELECT COALESCE((SELECT SUM(length(body)) FROM ride_originals), 0)
              + COALESCE((SELECT SUM(length(body)) FROM ride_original_extras), 0)",
        [],
        |r| r.get(0),
    )
}

/// An activity the library holds no original for and intervals.icu may serve
/// one of.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwedOriginal {
    pub activity_id: String,
    /// The id the activity has at intervals.icu, which names the request.
    pub upstream_id: String,
}

/// The activities that can owe an original: named by a connected intervals.icu
/// holder and not a demo ride. The owed queue and the count of what it is
/// measured against both read these rows. A holder under an account the library
/// has replaced is departed, so its ride is not asked of the new account.
macro_rules! linked_from_sql {
    () => {
        concat!(
            " FROM activities a
          WHERE ",
            crate::persistence::ride_sources::named_upstream_exists_sql!("a.id"),
            "
            AND a.id NOT LIKE 'demo-%'"
        )
    };
}

/// The answers about one activity's file, other than a refusal, after which it
/// leaves the queue until its version moves or the athlete asks again.
macro_rules! original_attempt_limit {
    () => {
        "3"
    };
}

/// The owed queue's `FROM` and `WHERE`, shared by [`originals_owed`] and
/// [`originals_owed_count`] so the list and its count read the same rows.
macro_rules! owed_from_sql {
    () => {
        concat!(
            linked_from_sql!(),
            "
            AND NOT EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = a.id)
            AND NOT EXISTS (SELECT 1 FROM original_absent n WHERE n.activity_id = a.id)
            AND NOT EXISTS (SELECT 1 FROM original_backfill b
                             WHERE b.activity_id = a.id
                               AND (b.withheld = 1 OR b.attempts >= ",
            original_attempt_limit!(),
            "))
            AND NOT ",
            crate::persistence::job_skips::left_alone_sql!("originalFiles", "a.id")
        )
    };
}

/// The version the census names now for the activity bound to `?1`, under
/// either of its ids. NULL when the census holds no row for it.
const ORIGINAL_CENSUS_VERSION: &str = concat!(
    "(SELECT c.icu_sync_date FROM activity_census c
      WHERE (c.intervals_id = ?1 OR ",
    crate::persistence::ride_sources::intervals_names_sql!("?1", "c.intervals_id"),
    ")
      LIMIT 1)"
);

/// Record that intervals.icu refused the file of `key` with a 403. That is a
/// block on the data, not an answer about the file, so it never counts as an
/// ask: the activity waits for a new version or for the athlete's Try again.
pub(crate) fn withhold_original(conn: &Connection, key: &str, at: i64) -> SqlResult<()> {
    conn.execute(
        &format!(
            "INSERT INTO original_backfill (activity_id, withheld, settled_version, updated_at)
             VALUES (?1, 1, {ORIGINAL_CENSUS_VERSION}, ?2)
             ON CONFLICT(activity_id) DO UPDATE SET
                withheld = 1,
                settled_version = excluded.settled_version,
                updated_at = excluded.updated_at"
        ),
        params![key, at],
    )?;
    Ok(())
}

/// Count one ask for the file of `key` that settled nothing for a cause of that
/// activity's own: an error about it, or a file that would not store. The queue
/// is read newest first every pass, so without a count one such file is asked
/// for ahead of every older one forever.
pub(crate) fn count_original_attempt(conn: &Connection, key: &str, at: i64) -> SqlResult<()> {
    conn.execute(
        &format!(
            "INSERT INTO original_backfill (activity_id, attempts, settled_version, updated_at)
             VALUES (?1, 1, {ORIGINAL_CENSUS_VERSION}, ?2)
             ON CONFLICT(activity_id) DO UPDATE SET
                attempts = attempts + 1,
                settled_version = excluded.settled_version,
                updated_at = excluded.updated_at"
        ),
        params![key, at],
    )?;
    Ok(())
}

/// Ask again for every file refused or counted out, on the athlete's request.
pub(crate) fn release_withheld_originals(conn: &Connection) -> SqlResult<u64> {
    Ok(conn.execute("DELETE FROM original_backfill", [])? as u64)
}

/// [`release_withheld_originals`] for one activity's file.
pub(crate) fn release_withheld_original_of(conn: &Connection, activity_id: &str) -> SqlResult<u64> {
    Ok(conn.execute(
        "DELETE FROM original_backfill WHERE activity_id = ?1",
        [activity_id],
    )? as u64)
}

/// How many files were refused or counted out, which Retry failed asks for again.
pub(crate) fn given_up_originals_count(conn: &Connection) -> SqlResult<u64> {
    let count: i64 = conn.query_row(
        concat!(
            "SELECT COUNT(*) FROM original_backfill WHERE withheld = 1 OR attempts >= ",
            original_attempt_limit!()
        ),
        [],
        |row| row.get(0),
    )?;
    Ok(count.max(0) as u64)
}

/// Put back in the queue every refused or counted-out file whose activity the
/// census now names at another version. Run by each census write.
pub(crate) fn reopen_changed_originals_on(conn: &Connection) -> SqlResult<u64> {
    const NOW: &str = concat!(
        "(SELECT c.icu_sync_date FROM activity_census c
          WHERE (c.intervals_id = original_backfill.activity_id OR ",
        crate::persistence::ride_sources::intervals_names_sql!(
            "original_backfill.activity_id",
            "c.intervals_id"
        ),
        ")
          LIMIT 1)"
    );
    let reopened = conn.execute(
        &format!(
            "DELETE FROM original_backfill
              WHERE settled_version IS NOT NULL
                AND {NOW} IS NOT NULL
                AND {NOW} IS NOT settled_version"
        ),
        [],
    )?;
    Ok(reopened as u64)
}

/// The activities a connected intervals.icu holder names that hold no original
/// and have not been found to have none upstream, newest first. A demo ride has
/// no upstream copy, and a ride whose file a connector or an import already kept
/// is not asked for again.
pub fn originals_owed(conn: &Connection) -> SqlResult<Vec<OwedOriginal>> {
    let mut statement = conn.prepare_cached(concat!(
        "SELECT a.id, ",
        crate::persistence::ride_sources::named_upstream_sql!("a.id"),
        owed_from_sql!(),
        " ORDER BY a.start_date DESC, a.id"
    ))?;
    statement
        .query_map([], |r| {
            Ok(OwedOriginal {
                activity_id: r.get(0)?,
                upstream_id: r.get(1)?,
            })
        })?
        .collect()
}

/// How many activities [`originals_owed`] lists, counted over the same rows
/// without building the list.
pub fn originals_owed_count(conn: &Connection) -> SqlResult<u64> {
    let count: i64 = conn
        .prepare_cached(concat!("SELECT COUNT(*)", owed_from_sql!()))?
        .query_row([], |r| r.get(0))?;
    Ok(count.max(0) as u64)
}

/// How many activities could owe an original: every one a connected intervals.icu
/// holder names that is not a demo ride, whether or not its file has arrived.
pub fn originals_linked_count(conn: &Connection) -> SqlResult<u64> {
    let count: i64 = conn
        .prepare_cached(concat!("SELECT COUNT(*)", linked_from_sql!()))?
        .query_row([], |r| r.get(0))?;
    Ok(count.max(0) as u64)
}

/// An activity Garmin holds and the library keeps no original for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwedGarminOriginal {
    pub activity_id: String,
    /// Garmin's id for the activity, which names the request.
    pub garmin_id: i64,
}

/// The `FROM` and `WHERE` of the Garmin queue, shared by
/// [`garmin_originals_owed`] and [`garmin_originals_owed_count`]. A ride a
/// connected intervals.icu holder names is that pass's to ask for first, and is
/// Garmin's once intervals.icu has answered it holds no file, so neither source
/// is asked twice for one ride and the watch's file is kept when the other has
/// none. A ride held only under a departed account is Garmin's at once, because
/// intervals.icu cannot be asked for it. Garmin's own refusal is its own mark,
/// so it never hides the ride from the intervals.icu queue.
macro_rules! garmin_owed_from_sql {
    () => {
        concat!(
            " FROM ride_sources g
              JOIN activities a ON a.id = g.activity_id
              WHERE g.kind = 'garmin' AND g.gone_at IS NULL
                AND g.upstream_ref GLOB '[1-9]*' AND g.upstream_ref NOT GLOB '*[^0-9]*'
                AND (NOT ",
            crate::persistence::ride_sources::named_upstream_exists_sql!("a.id"),
            "
                     OR EXISTS (SELECT 1 FROM original_absent n WHERE n.activity_id = a.id))
                AND NOT EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = a.id)
                AND NOT EXISTS (SELECT 1 FROM garmin_original_absent n WHERE n.activity_id = a.id)
                AND NOT ",
            crate::persistence::job_skips::left_alone_sql!("originalFiles", "a.id")
        )
    };
}

/// The stored activities Garmin holds that keep no original and that Garmin has
/// not refused to serve, newest first.
pub fn garmin_originals_owed(conn: &Connection) -> SqlResult<Vec<OwedGarminOriginal>> {
    let mut statement = conn.prepare_cached(concat!(
        "SELECT a.id, g.upstream_ref",
        garmin_owed_from_sql!(),
        " ORDER BY a.start_date DESC, a.id"
    ))?;
    let rows = statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let mut owed = Vec::new();
    for row in rows {
        let (activity_id, upstream) = row?;
        if let Ok(garmin_id) = upstream.parse::<i64>() {
            owed.push(OwedGarminOriginal {
                activity_id,
                garmin_id,
            });
        }
    }
    Ok(owed)
}

/// How many activities [`garmin_originals_owed`] lists.
pub fn garmin_originals_owed_count(conn: &Connection) -> SqlResult<u64> {
    let count: i64 = conn
        .prepare_cached(concat!("SELECT COUNT(*)", garmin_owed_from_sql!()))?
        .query_row([], |r| r.get(0))?;
    Ok(count.max(0) as u64)
}

/// Record that Garmin holds no file for `key`, so it is not asked again. A ride
/// no connected intervals.icu holder names also gets the shared mark, which says
/// no source has a file for it; a ride intervals.icu names keeps only Garmin's
/// own mark, so the intervals.icu pass is still owed its answer.
pub fn mark_garmin_original_absent(conn: &Connection, key: &str, checked_at: i64) -> SqlResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO garmin_original_absent (activity_id, checked_at) VALUES (?1, ?2)",
        params![key, checked_at],
    )?;
    conn.execute(
        concat!(
            "INSERT OR IGNORE INTO original_absent (activity_id, checked_at)
             SELECT ?1, ?2 WHERE NOT ",
            crate::persistence::ride_sources::named_upstream_exists_sql!("?1")
        ),
        params![key, checked_at],
    )?;
    Ok(())
}

/// Record that intervals.icu holds no file for `key`, so it is not asked again.
pub fn mark_original_absent(conn: &Connection, key: &str, checked_at: i64) -> SqlResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO original_absent (activity_id, checked_at) VALUES (?1, ?2)",
        params![key, checked_at],
    )?;
    Ok(())
}

/// Forget that intervals.icu holds no file for `key`, because a live intervals.icu
/// holder has named the ride again and that holder is to be asked afresh. Called
/// when a holder is written or revived; the mark's other removals are the ride's
/// own removal and the library wipe.
pub fn clear_original_absent(conn: &Connection, key: &str) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM original_absent WHERE activity_id = ?1",
        params![key],
    )?;
    Ok(())
}

/// Forget the intervals.icu no-file marks of every ride whose holder under
/// `account` the library stamped gone, for when that account is connected again
/// and those holders are live. A mark written before the ride left the account
/// says nothing about the ride under the account it returns to.
pub(crate) fn clear_original_absent_of_departed(conn: &Connection, account: &str) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM original_absent WHERE activity_id IN (
             SELECT activity_id FROM ride_sources
              WHERE kind = 'intervals' AND account_ref = ?1 AND gone_at IS NOT NULL)",
        params![account],
    )?;
    Ok(())
}

/// What one [`reencode_deflate_originals`] pass did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReencodePass {
    /// Bodies stored as columns by this pass.
    pub converted: usize,
    /// The key to pass as `after` to continue, `None` when no key follows the
    /// ones this pass looked at.
    pub next: Option<String>,
}

/// The setting that records the codec version the re-encode walk last finished
/// at. Once a walk has reached the end, a deflate FIT body that did not shrink
/// as columns is what the same codec keeps, so the next walk has nothing to do.
/// A restore or import clears it, since it can bring a body kept under an older
/// codec.
pub(crate) const REENCODE_STAMP_KEY: &str = "__reencode_codec_version";

fn reencode_version() -> String {
    super::fit_columns::VERSION.to_string()
}

/// A deflate FIT body the walk may convert, read under the engine's lock.
pub(crate) struct DeflateRow {
    table: &'static str,
    key: String,
    digest: Vec<u8>,
    raw_len: i64,
    body: Vec<u8>,
}

/// A body the walk stored as columns, encoded off the engine's lock and ready to
/// write.
pub(crate) struct Converted {
    table: &'static str,
    key: String,
    digest: Vec<u8>,
    codec: &'static str,
    packed: Vec<u8>,
}

/// One batch of the walk: the rows it read and the key to continue from.
pub(crate) struct ReencodeBatch {
    rows: Vec<DeflateRow>,
    next: Option<String>,
}

/// Read the deflate FIT bodies of up to `limit` activities whose key sorts after
/// `after`, in both original tables. Reads only: the encode happens after the
/// lock is released.
pub(crate) fn read_reencode_batch(
    conn: &Connection,
    after: &str,
    limit: usize,
) -> SqlResult<ReencodeBatch> {
    let keys = conn
        .prepare_cached(
            "SELECT activity_id FROM (
                 SELECT activity_id FROM ride_originals
                  WHERE body_codec = 'deflate' AND format = 'fit' AND activity_id > ?1
                 UNION
                 SELECT activity_id FROM ride_original_extras
                  WHERE body_codec = 'deflate' AND format = 'fit' AND activity_id > ?1)
              ORDER BY activity_id LIMIT ?2",
        )?
        .query_map(params![after, limit as i64], |r| r.get::<_, String>(0))?
        .collect::<SqlResult<Vec<_>>>()?;
    let mut rows = Vec::new();
    for key in &keys {
        rows.extend(read_reencode_rows(conn, "ride_originals", key)?);
        rows.extend(read_reencode_rows(conn, "ride_original_extras", key)?);
    }
    let next = if keys.len() == limit {
        keys.last().cloned()
    } else {
        None
    };
    Ok(ReencodeBatch { rows, next })
}

fn read_reencode_rows(
    conn: &Connection,
    table: &'static str,
    key: &str,
) -> SqlResult<Vec<DeflateRow>> {
    conn.prepare_cached(&format!(
        "SELECT sha256, raw_len, body FROM {table}
          WHERE activity_id = ?1 AND body_codec = 'deflate' AND format = 'fit'"
    ))?
    .query_map(params![key], |r| {
        Ok(DeflateRow {
            table,
            key: key.to_owned(),
            digest: r.get(0)?,
            raw_len: r.get(1)?,
            body: r.get(2)?,
        })
    })?
    .collect()
}

/// Verify a row against its digest and encode its file as columns. `None` when
/// the row fails its check or does not shrink as columns, so it stays as it is.
/// Takes no connection, so it runs off the engine's lock.
pub(crate) fn encode_reencode_row(row: DeflateRow) -> Option<Converted> {
    let bytes = verified(&row.key, row.raw_len, &row.digest, &row.body, CODEC_DEFLATE)?;
    let (codec, packed) = encode_body("fit", &bytes).ok()?;
    (codec == CODEC_COLUMNS).then_some(Converted {
        table: row.table,
        key: row.key,
        digest: row.digest,
        codec,
        packed,
    })
}

/// Write the converted bodies, each only where its row is still the deflate
/// body that was encoded. Answers how many rows were replaced.
pub(crate) fn store_reencoded(conn: &Connection, converted: &[Converted]) -> SqlResult<usize> {
    let mut stored = 0;
    for item in converted {
        stored += conn.execute(
            &format!(
                "UPDATE {} SET body = ?1, body_codec = ?2
                  WHERE activity_id = ?3 AND sha256 = ?4 AND body_codec = 'deflate'",
                item.table
            ),
            params![item.packed, item.codec, item.key, item.digest],
        )?;
    }
    Ok(stored)
}

/// Whether the walk has already finished at the current codec version.
pub(crate) fn reencode_stamped(conn: &Connection) -> SqlResult<bool> {
    Ok(
        crate::persistence::settings::setting_from(conn, REENCODE_STAMP_KEY)?
            .is_some_and(|stamp| stamp == reencode_version()),
    )
}

/// Record that the walk finished at the current codec version.
pub(crate) fn stamp_reencode(conn: &Connection) -> SqlResult<()> {
    crate::persistence::settings::set_settings_on(
        conn,
        &[(REENCODE_STAMP_KEY.to_owned(), reencode_version())],
    )
    .map(drop)
}

/// Forget the walk's finish, so the next walk looks at every deflate body again.
pub(crate) fn clear_reencode_stamp(conn: &Connection) -> SqlResult<()> {
    crate::persistence::settings::delete_setting_on(conn, REENCODE_STAMP_KEY)
}

/// Holds the engine for one call: runs the closure on its connection, and answers
/// `false` when the engine is closed or the work was superseded.
pub type ReencodeHold<'a> = dyn FnMut(&mut dyn FnMut(&Connection)) -> bool + 'a;

/// Re-encode the deflate FIT bodies as columns, in batches of `limit`. Each read
/// and each write takes the engine through `hold`; the encode between them holds
/// nothing, so the engine serves other callers meanwhile. A body is replaced only
/// when it matches its length and digest and its columns decode to the same bytes.
/// A body that fails its check, or does not shrink as columns, is left as it is.
///
/// The walk stamps the codec version when it reaches the end, and a walk that
/// finds the stamp does nothing. `stop` is read between batches. Answers whether
/// the walk reached the end.
pub fn reencode_walk(hold: &mut ReencodeHold<'_>, limit: usize, stop: &dyn Fn() -> bool) -> bool {
    let mut stamped = false;
    if !hold(&mut |conn| stamped = reencode_stamped(conn).unwrap_or(false)) {
        return false;
    }
    if stamped {
        return true;
    }
    let mut after = String::new();
    loop {
        let mut batch = None;
        if !hold(&mut |conn| batch = Some(read_reencode_batch(conn, &after, limit))) {
            return false;
        }
        let Some(Ok(batch)) = batch else {
            return false;
        };
        let converted: Vec<Converted> = batch
            .rows
            .into_iter()
            .filter_map(encode_reencode_row)
            .collect();
        let mut failed = false;
        if !hold(&mut |conn| {
            if let Err(e) = store_reencoded(conn, &converted) {
                log::warn!("[Originals] storing re-encoded bodies failed: {e}");
                failed = true;
            }
        }) {
            return false;
        }
        if failed {
            return false;
        }
        match batch.next {
            Some(next) => after = next,
            None => {
                let mut stamp_failed = false;
                if !hold(&mut |conn| {
                    stamp_failed = stamp_reencode(conn).is_err();
                }) {
                    return false;
                }
                return !stamp_failed;
            }
        }
        if stop() {
            return false;
        }
    }
}

/// One batch of the walk over one connection, for the tests: reads, encodes and
/// writes under the connection the caller holds.
#[cfg(test)]
pub fn reencode_deflate_originals(
    conn: &Connection,
    after: &str,
    limit: usize,
) -> SqlResult<ReencodePass> {
    let batch = read_reencode_batch(conn, after, limit)?;
    let converted: Vec<Converted> = batch
        .rows
        .into_iter()
        .filter_map(encode_reencode_row)
        .collect();
    let converted = store_reencoded(conn, &converted)?;
    Ok(ReencodePass {
        converted,
        next: batch.next,
    })
}

/// What a file's own bytes say it is: `fit`, `gpx` or `tcx`, and `bin` for
/// anything else.
pub fn format_of(bytes: &[u8]) -> &'static str {
    if bytes.len() >= 12 && &bytes[8..12] == b".FIT" {
        return "fit";
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]);
    if head.contains("<gpx") {
        "gpx"
    } else if head.contains("<TrainingCenterDatabase") {
        "tcx"
    } else {
        "bin"
    }
}

#[cfg(test)]
#[path = "tests/originals.rs"]
mod tests;
