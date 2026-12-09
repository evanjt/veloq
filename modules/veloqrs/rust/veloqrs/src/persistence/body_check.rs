//! The check on a stored activity body: the one owner of that fact.
//!
//! `activity_bodies.raw` is JSON text, and a changed digit in it still parses,
//! so damage reads as another distance, load or heart rate with no error.
//! `raw_crc` holds the CRC-32 of the bytes of `raw`. Every writer of `raw`
//! calls [`stamp`] once the row is written, so the check always follows the
//! text it covers, and the body read goes through [`read`], which refuses a
//! body whose check does not match and notes the ride for the repair pass.
//! A row with no check, written before the column and not yet filled, reads
//! as stored.

use super::part_repairs::{self, Part};
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

/// The check of a body's text.
#[must_use]
pub fn crc_of(raw: &str) -> i64 {
    i64::from(crc32fast::hash(raw.as_bytes()))
}

/// Whether a body's text matches its stored check. A row with no check is
/// not refused.
#[must_use]
pub fn holds(raw: &str, crc: Option<i64>) -> bool {
    crc.is_none_or(|stored| stored == crc_of(raw))
}

/// Set the check of the body stored under `activity_id` to match its text.
/// Called by every writer after it writes `raw`, whatever the writer did to it.
///
/// # Errors
///
/// Fails when the row cannot be read or updated.
pub fn stamp(conn: &Connection, activity_id: &str) -> SqlResult<()> {
    let raw: Option<String> = conn
        .prepare_cached("SELECT raw FROM activity_bodies WHERE activity_id = ?1")?
        .query_row(params![activity_id], |row| row.get(0))
        .optional()?;
    if let Some(raw) = raw {
        conn.prepare_cached("UPDATE activity_bodies SET raw_crc = ?2 WHERE activity_id = ?1")?
            .execute(params![activity_id, crc_of(&raw)])?;
    }
    Ok(())
}

/// The body under `activity_id`, `None` when there is none or its check does
/// not match its text. A refused body is noted as a damaged part of the ride.
///
/// # Errors
///
/// Fails when the read itself fails.
pub fn read(conn: &Connection, activity_id: &str) -> SqlResult<Option<String>> {
    let row: Option<(String, Option<i64>)> = conn
        .prepare_cached("SELECT raw, raw_crc FROM activity_bodies WHERE activity_id = ?1")?
        .query_row(params![activity_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    Ok(row.and_then(|(raw, crc)| accept(conn, activity_id, raw, crc)))
}

/// `raw` when it matches `crc`, else `None` with the ride noted.
pub(crate) fn accept(
    conn: &Connection,
    activity_id: &str,
    raw: String,
    crc: Option<i64>,
) -> Option<String> {
    if holds(&raw, crc) {
        Some(raw)
    } else {
        part_repairs::note(conn, activity_id, &Part::Body);
        None
    }
}

/// Whether the stored body of `id` is refused by its check.
pub(crate) fn fails(conn: &Connection, id: &str) -> SqlResult<bool> {
    let row: Option<(String, Option<i64>)> = conn
        .prepare_cached("SELECT raw, raw_crc FROM activity_bodies WHERE activity_id = ?1")?
        .query_row(params![id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    Ok(row.is_some_and(|(raw, crc)| !holds(&raw, crc)))
}

/// Whether any body has no check yet.
pub(crate) fn any_unchecked(conn: &Connection) -> SqlResult<bool> {
    conn.prepare_cached("SELECT EXISTS (SELECT 1 FROM activity_bodies WHERE raw_crc IS NULL)")?
        .query_row([], |row| row.get(0))
}

/// Give at most `limit` bodies with no check theirs, and answer how many it
/// filled. A body that was damaged before this runs takes the check of its
/// damaged text: nothing says what it held.
///
/// # Errors
///
/// Fails when a row cannot be read or updated.
pub fn fill_unchecked(conn: &Connection, limit: usize) -> SqlResult<usize> {
    let rows: Vec<(String, String)> = conn
        .prepare_cached(
            "SELECT activity_id, raw FROM activity_bodies WHERE raw_crc IS NULL
             ORDER BY activity_id LIMIT ?1",
        )?
        .query_map(params![i64::try_from(limit).unwrap_or(i64::MAX)], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?
        .collect::<SqlResult<_>>()?;
    let mut update =
        conn.prepare_cached("UPDATE activity_bodies SET raw_crc = ?2 WHERE activity_id = ?1")?;
    for (id, raw) in &rows {
        update.execute(params![id, crc_of(raw)])?;
    }
    Ok(rows.len())
}
