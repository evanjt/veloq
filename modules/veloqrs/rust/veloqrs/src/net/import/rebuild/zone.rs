//! The wall clock of a file ride stored before a zone was inferred.
//!
//! A GPX or TCX stamped in `Z`, and a FIT with no local timestamp, hold no
//! wall clock of their own. Before [`crate::persistence::ride_zone`] gave one
//! to such a file, its row was stored with the wall clock at its UTC start, so
//! outside UTC it sat on the wrong day. A row from a file whose wall clock is
//! its UTC start is owed one look at its kept original: when the file gives
//! no offset, the row's `date`, `start_date_local` and the inferred mark are
//! written as a new import would write them, and nothing else in the body.
//!
//! A file that gave an offset of zero is left as it is, and the row is marked
//! read in its body so the original is not decoded again. The listing an
//! import came with is not kept, so a row whose export index gave a zero
//! offset reads as a file with none and is given a guess. A body intervals.icu
//! served is not a file body and is never written, and a connector's rows are
//! left to the connector's own listing.

use crate::persistence::ride_parts::Part;
use crate::persistence::ride_zone::INFERRED_KEY;
use crate::persistence::{PersistentEngine, SourceKind};
use rusqlite::{Connection, params};

/// The body key marking a file whose own wall clock was read, so the original
/// is not decoded for it again.
const READ_KEY: &str = "veloq_zone_read";

/// The rows a file stored at its UTC start whose original has not been looked
/// at, from `FROM` on.
const OWED: &str = "FROM activity_bodies b
     JOIN ride_identity i ON i.activity_id = b.activity_id
     JOIN ride_originals o ON o.activity_id = b.activity_id
     WHERE o.source = ?1 AND o.format IN ('fit', 'gpx', 'tcx')
       AND i.start_utc IS NOT NULL AND i.start_local = i.start_utc
       AND json_valid(b.raw)
       AND json_extract(b.raw, ?2) IS NULL
       AND json_extract(b.raw, ?3) IS NULL
       AND NOT EXISTS (SELECT 1 FROM ride_parts p
                       WHERE p.activity_id = b.activity_id AND p.part = ?4)";

fn keys() -> (String, String) {
    (format!("$.{INFERRED_KEY}"), format!("$.{READ_KEY}"))
}

/// What one batch did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Batch {
    /// Rides whose wall clock was written.
    pub rezoned: Vec<String>,
    /// Rides whose file gave its own offset.
    pub read: u32,
    /// Rides a storage error or an unreadable original left owed.
    pub failed: u32,
    /// The last key looked at, the cursor of the next batch.
    pub last: Option<String>,
}

fn pending(conn: &Connection, after: &str, limit: usize) -> rusqlite::Result<Vec<String>> {
    let (inferred, read) = keys();
    conn.prepare_cached(&format!(
        "SELECT b.activity_id {OWED} AND b.activity_id > ?5 ORDER BY b.activity_id LIMIT ?6"
    ))?
    .query_map(
        params![
            SourceKind::Files,
            inferred,
            read,
            Part::ServerFigures.as_str(),
            after,
            i64::try_from(limit).unwrap_or(i64::MAX)
        ],
        |r| r.get(0),
    )?
    .collect()
}

/// Rides owed a look at their original.
pub(crate) fn owed_count(conn: &Connection) -> rusqlite::Result<i64> {
    let (inferred, read) = keys();
    conn.prepare_cached(&format!("SELECT COUNT(*) {OWED}"))?
        .query_row(
            params![
                SourceKind::Files,
                inferred,
                read,
                Part::ServerFigures.as_str()
            ],
            |r| r.get(0),
        )
}

enum Looked {
    Rezoned,
    Read,
    /// The original is unreadable; the repair pass meets it.
    Unreadable,
}

fn look(engine: &mut PersistentEngine, key: &str) -> rusqlite::Result<Looked> {
    let Some(prepared) = super::prepared_original(&engine.db, key)? else {
        return Ok(Looked::Unreadable);
    };
    let stored: (i64, String) = engine.db.query_row(
        "SELECT date, raw FROM activity_bodies WHERE activity_id = ?1",
        [key],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let (date, raw) = stored;
    let Ok(serde_json::Value::Object(mut body)) = serde_json::from_str(&raw) else {
        return Ok(Looked::Unreadable);
    };
    let rezone = prepared.identity.zone_inferred && date == prepared.start_unix;
    if rezone
        && let Ok(serde_json::Value::Object(decoded)) = serde_json::from_str(&prepared.body.raw)
    {
        for name in ["start_date_local", INFERRED_KEY] {
            if let Some(value) = decoded.get(name) {
                body.insert(name.into(), value.clone());
            }
        }
        engine.restore_stored_body(
            key,
            prepared.body.date as i64,
            &serde_json::Value::Object(body).to_string(),
            None,
        )?;
        return Ok(Looked::Rezoned);
    }
    body.insert(READ_KEY.into(), true.into());
    engine.restore_stored_body(
        key,
        date,
        &serde_json::Value::Object(body).to_string(),
        None,
    )?;
    Ok(Looked::Read)
}

/// Look at the next batch of rides after `after`.
pub(crate) fn zone_batch(engine: &mut PersistentEngine, after: &str, limit: usize) -> Batch {
    let mut out = Batch::default();
    let rides = pending(&engine.db, after, limit).unwrap_or_else(|e| {
        log::warn!("veloqrs: [zone] the rides were not listed: {e}");
        Vec::new()
    });
    for key in rides {
        out.last = Some(key.clone());
        match look(engine, &key) {
            Ok(Looked::Rezoned) => out.rezoned.push(key),
            Ok(Looked::Read) => out.read += 1,
            Ok(Looked::Unreadable) => out.failed += 1,
            Err(e) => {
                log::warn!("veloqrs: [zone] {key} was not read: {e}");
                out.failed += 1;
            }
        }
    }
    out
}

/// Every batch from the start, summed.
#[cfg(test)]
pub(crate) fn zone_all(engine: &mut PersistentEngine, limit: usize) -> Batch {
    let mut total = Batch::default();
    let mut after = String::new();
    loop {
        let batch = zone_batch(engine, &after, limit);
        let Some(last) = batch.last else { break };
        total.rezoned.extend(batch.rezoned);
        total.read += batch.read;
        total.failed += batch.failed;
        after = last;
    }
    total.last = Some(after).filter(|a| !a.is_empty());
    total
}
