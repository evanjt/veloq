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

use crate::remote::digest::sha256;

/// Deflate level of the stored body.
const LEVEL: u32 = 9;

pub(crate) fn deflate(bytes: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::new(LEVEL));
    encoder.write_all(bytes)?;
    encoder.finish()
}

/// Keep `bytes` as the original of `key`, replacing the one before. `source`
/// names where the ride came from and `format` what the bytes are (`"fit"`).
/// The row is written whole, so a ride marked as having lost its original is
/// unmarked once its file is kept again.
pub fn keep_original(
    conn: &Connection,
    key: &str,
    source: &str,
    format: &str,
    bytes: &[u8],
    kept_at: i64,
) -> SqlResult<()> {
    let body = deflate(bytes).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let digest = sha256(&[bytes]);
    conn.execute(
        "INSERT OR REPLACE INTO ride_originals
            (activity_id, source, format, raw_len, sha256, body, kept_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            key,
            source,
            format,
            bytes.len() as i64,
            digest.as_slice(),
            body,
            kept_at
        ],
    )?;
    Ok(())
}

/// Offer `bytes` as a file of the ride `key`, losing nothing the athlete gave.
///
/// A file with the bytes of one already held is not stored again. A file whose
/// messages and fields the original already holds is not stored. A file that
/// holds every message and field of the original replaces it. Otherwise each
/// holds something the other lacks: the one with more messages and fields is
/// the original and the other is held in `ride_original_extras`.
pub fn keep_fuller(
    conn: &Connection,
    key: &str,
    source: &str,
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
    let Ok(offered) = crate::fit::message_fields(bytes) else {
        return Ok(());
    };
    let Ok(held) = crate::fit::message_fields(&kept) else {
        return set_aside(conn, key, source, format, bytes, kept_at);
    };
    if offered.is_subset(&held) {
        return Ok(());
    }
    if held.is_subset(&offered) {
        return keep_original(conn, key, source, format, bytes, kept_at);
    }
    if offered.len() > held.len() {
        move_original_to_extras(conn, key)?;
        keep_original(conn, key, source, format, bytes, kept_at)
    } else {
        set_aside(conn, key, source, format, bytes, kept_at)
    }
}

pub(crate) fn set_aside(
    conn: &Connection,
    key: &str,
    source: &str,
    format: &str,
    bytes: &[u8],
    kept_at: i64,
) -> SqlResult<()> {
    let body = deflate(bytes).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    conn.execute(
        "INSERT OR IGNORE INTO ride_original_extras
            (activity_id, sha256, source, format, raw_len, body, kept_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            key,
            sha256(&[bytes]).as_slice(),
            source,
            format,
            bytes.len() as i64,
            body,
            kept_at
        ],
    )?;
    Ok(())
}

fn move_original_to_extras(conn: &Connection, key: &str) -> SqlResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO ride_original_extras
            (activity_id, sha256, source, format, raw_len, body, kept_at)
         SELECT activity_id, sha256, source, format, raw_len, body, kept_at
         FROM ride_originals WHERE activity_id = ?1",
        params![key],
    )?;
    Ok(())
}

/// The files held beside the original of `key`, inflated and checked against
/// their digests, oldest first. A damaged body is left out.
pub fn extra_originals_of(conn: &Connection, key: &str) -> SqlResult<Vec<Vec<u8>>> {
    let mut statement = conn.prepare_cached(
        "SELECT raw_len, sha256, body FROM ride_original_extras
         WHERE activity_id = ?1 ORDER BY kept_at, sha256",
    )?;
    let rows = statement
        .query_map(params![key], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Vec<u8>>(1)?,
                r.get::<_, Vec<u8>>(2)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(raw_len, digest, body)| verified(key, raw_len, &digest, &body))
        .collect())
}

/// The files held beside the original of `key` as stored, in the order
/// [`extra_originals_of`] gives them, each checked against its digest. A damaged
/// body is left out.
pub fn extra_stored_originals_of(conn: &Connection, key: &str) -> SqlResult<Vec<StoredOriginal>> {
    let mut statement = conn.prepare_cached(
        "SELECT source, raw_len, sha256, body, format FROM ride_original_extras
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
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(source, raw_len, digest, body, format)| {
            let bytes = verified(key, raw_len, &digest, &body)?;
            Some(StoredOriginal {
                source,
                format,
                raw_len: bytes.len() as u64,
                crc32: crc32fast::hash(&bytes),
                body,
            })
        })
        .collect())
}

/// A kept original as it is stored: the deflated body with what a reader needs
/// to check and place it, so a writer can copy the body without compressing it
/// again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredOriginal {
    /// Where the ride came from, as kept.
    pub source: String,
    /// What the file is: `fit`, `gpx` or `tcx`.
    pub format: String,
    /// The length of the file once inflated.
    pub raw_len: u64,
    /// CRC-32 of the inflated file.
    pub crc32: u32,
    /// The raw deflate stream, as stored.
    pub body: Vec<u8>,
}

/// Inflate `body` and hold it to the length and digest kept beside it.
fn verified(key: &str, raw_len: i64, digest: &[u8], body: &[u8]) -> Option<Vec<u8>> {
    let mut bytes = Vec::with_capacity(usize::try_from(raw_len).unwrap_or(0));
    if DeflateDecoder::new(body).read_to_end(&mut bytes).is_err()
        || bytes.len() as i64 != raw_len
        || sha256(&[bytes.as_slice()]).as_slice() != digest
    {
        log::warn!("veloqrs: [originals] The kept original of {key} does not match its digest");
        return None;
    }
    Some(bytes)
}

/// The kept row of an original: the length and digest it was kept with and
/// the stored body.
struct KeptRow {
    raw_len: i64,
    digest: Vec<u8>,
    body: Vec<u8>,
}

impl KeptRow {
    fn verified(&self, key: &str) -> Option<Vec<u8>> {
        verified(key, self.raw_len, &self.digest, &self.body)
    }
}

fn kept_row(conn: &Connection, key: &str) -> SqlResult<Option<KeptRow>> {
    conn.prepare_cached("SELECT raw_len, sha256, body FROM ride_originals WHERE activity_id = ?1")?
        .query_row(params![key], |r| {
            Ok(KeptRow {
                raw_len: r.get(0)?,
                digest: r.get(1)?,
                body: r.get(2)?,
            })
        })
        .optional()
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

/// The original of `key` as stored, checked against its digest. `None` when
/// none is kept or the stored body does not match what was kept, and then the
/// ride owes its original a repair.
pub fn stored_original_of(conn: &Connection, key: &str) -> SqlResult<Option<StoredOriginal>> {
    let row = conn
        .prepare_cached(
            "SELECT source, raw_len, sha256, body, format FROM ride_originals WHERE activity_id = ?1",
        )?
        .query_row(params![key], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, Vec<u8>>(2)?,
                r.get::<_, Vec<u8>>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .optional()?;
    let Some((source, raw_len, digest, body, format)) = row else {
        return Ok(None);
    };
    let Some(bytes) = verified(key, raw_len, &digest, &body) else {
        note_damaged(conn, key);
        return Ok(None);
    };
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
/// against its digest, so nothing can serve it as the file it was.
pub fn original_unreadable(conn: &Connection, key: &str) -> bool {
    let kept = conn
        .prepare_cached("SELECT 1 FROM ride_originals WHERE activity_id = ?1")
        .and_then(|mut statement| statement.exists(params![key]))
        .unwrap_or(false);
    kept && !matches!(stored_original_of(conn, key), Ok(Some(_)))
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
            "SELECT raw_len, sha256, body, lost_at FROM ride_originals WHERE activity_id = ?1",
        )?
        .query_row(params![key], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Vec<u8>>(1)?,
                r.get::<_, Vec<u8>>(2)?,
                r.get::<_, Option<i64>>(3)?,
            ))
        })
        .optional()?;
    let Some((raw_len, digest, body, lost_at)) = row else {
        return Ok(OriginalState::Absent);
    };
    if verified(key, raw_len, &digest, &body).is_some() {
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
    let body = deflate(file).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    conn.prepare_cached(
        "UPDATE ride_originals SET body = ?2, lost_at = NULL
         WHERE activity_id = ?1 AND sha256 = ?3",
    )?
    .execute(params![key, body, row.digest])?;
    Ok(true)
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

#[cfg(test)]
#[path = "tests/originals.rs"]
mod tests;
