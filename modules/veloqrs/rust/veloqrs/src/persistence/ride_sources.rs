//! The upstreams a ride is known by.
//!
//! A ride's key names one source, but a ride can be read from several: a file
//! linked into a synced row, a Garmin original linked into a file's row. Each
//! source is a row here, keyed by what the source calls it, so a pull asks
//! whether a source is held without reading the key of the row that took it.
//! `ride_sources` is the one owner of that fact.

use rusqlite::{Connection, Result as SqlResult, params};
use std::collections::HashSet;

use crate::remote::digest::sha256;

pub const GARMIN: &str = "garmin";
pub const INTERVALS: &str = "intervals";
pub const FILE: &str = "file";

/// The reference a file is known by: the hex SHA-256 of its bytes.
pub fn file_ref(bytes: &[u8]) -> String {
    use std::fmt::Write;
    sha256(&[bytes]).iter().fold(String::new(), |mut hex, b| {
        let _ = write!(hex, "{b:02x}");
        hex
    })
}

/// Note that `activity_id` holds the source `kind` calls `upstream_ref`. A
/// source already held keeps the row it first named.
pub fn record(
    conn: &Connection,
    activity_id: &str,
    kind: &str,
    upstream_ref: &str,
    now: i64,
) -> SqlResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES (?1, ?2, ?3, ?4)",
        params![activity_id, kind, upstream_ref, now],
    )?;
    Ok(())
}

/// Whether the library holds a ride from the source `kind` calls `upstream_ref`.
pub fn holds(conn: &Connection, kind: &str, upstream_ref: &str) -> SqlResult<bool> {
    conn.prepare_cached("SELECT 1 FROM ride_sources WHERE kind = ?1 AND upstream_ref = ?2")?
        .exists(params![kind, upstream_ref])
}

/// Every reference of one kind the library holds.
pub fn refs_of(conn: &Connection, kind: &str) -> SqlResult<HashSet<String>> {
    conn.prepare_cached("SELECT upstream_ref FROM ride_sources WHERE kind = ?1")?
        .query_map(params![kind], |row| row.get(0))?
        .collect()
}

/// Whether a file of this digest need not be read again: its source is held and
/// the row that took it is not waiting on the file for its track. A row whose
/// check says the file did not supply its track reads the file again, since an
/// interval body that arrives later can make it fit.
pub fn file_is_settled(conn: &Connection, digest: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM ride_sources s
         WHERE s.kind = ?1 AND s.upstream_ref = ?2
           AND NOT EXISTS (SELECT 1 FROM file_track_checks c
                           WHERE c.activity_id = s.activity_id AND c.supplied = 0)",
    )?
    .exists(params![FILE, digest])
}

/// The row a file of this digest was read into, when the file need not be read
/// again. It is the same test as [`file_is_settled`], and names the row.
pub fn settled_file_row(conn: &Connection, digest: &str) -> SqlResult<Option<String>> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(
        "SELECT s.activity_id FROM ride_sources s
         WHERE s.kind = ?1 AND s.upstream_ref = ?2
           AND NOT EXISTS (SELECT 1 FROM file_track_checks c
                           WHERE c.activity_id = s.activity_id AND c.supplied = 0)
         LIMIT 1",
    )?
    .query_row(params![FILE, digest], |row| row.get(0))
    .optional()
}
