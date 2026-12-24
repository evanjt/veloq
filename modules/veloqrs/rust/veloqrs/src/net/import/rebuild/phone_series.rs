//! The series and clock of a phone recording saved before the save kept them.
//!
//! An earlier save stored a recording's track and body and nothing of its
//! samples, so a ride that never reached intervals.icu has no heart rate,
//! power or clock, and its section passes have no time. The recording's FIT
//! still holds them. A ride that holds no series is owed one read of that
//! file: the series and clock it decodes to are written as the phone's, on
//! the track the ride holds, when the file's track has as many points, or by
//! sample index when neither the ride nor the file has a track. The track, the body and every other part stay as they are. Each
//! ride is marked once read, so a file that cannot give them is read once.

use crate::persistence::activities::FileSeries;
use crate::persistence::{Origin, PersistentEngine};
use rusqlite::{Connection, params};

/// What one batch did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Batch {
    /// Rides that gained their series.
    pub added: Vec<String>,
    /// Files decoded, whether or not their series could be placed.
    pub decoded: u32,
    /// Rides read and left as they were.
    pub unchanged: u32,
    /// Rides a storage error left owed, which the next run meets again.
    pub failed: u32,
    /// The last key looked at, the cursor of the next batch.
    pub last: Option<String>,
}

/// One ride owed its read: its key and the FIT its recording names.
struct Owed {
    key: String,
    fit_path: String,
}

/// The recordings' rides after `after` that hold a body, no track another
/// source gave and no series, and have not been read, at most `limit`. A
/// ride with no track at all is an indoor session, owed its series by sample
/// index. A track another source gave indexes that source's samples, not the
/// phone's.
fn pending(conn: &Connection, after: &str, limit: usize) -> rusqlite::Result<Vec<Owed>> {
    conn.prepare_cached(
        "SELECT r.engine_activity_id, MIN(r.fit_path) FROM recordings r
         WHERE r.kind = 'fit' AND r.engine_activity_id > ?1
           AND EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = r.engine_activity_id)
           AND NOT EXISTS (SELECT 1 FROM activity_streams s
                           WHERE s.activity_id = r.engine_activity_id)
           AND NOT EXISTS (SELECT 1 FROM ride_parts p
                           WHERE p.activity_id = r.engine_activity_id
                             AND p.part = 'track' AND p.origin <> 'phone')
           AND NOT EXISTS (SELECT 1 FROM phone_series_checked c
                           WHERE c.activity_id = r.engine_activity_id)
         GROUP BY r.engine_activity_id
         ORDER BY r.engine_activity_id LIMIT ?2",
    )?
    .query_map(
        params![after, i64::try_from(limit).unwrap_or(i64::MAX)],
        |r| {
            Ok(Owed {
                key: r.get(0)?,
                fit_path: r.get(1)?,
            })
        },
    )?
    .collect()
}

/// Recordings whose ride is owed its read.
pub(crate) fn owed_count(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COUNT(DISTINCT r.engine_activity_id) FROM recordings r
         WHERE r.kind = 'fit' AND r.engine_activity_id IS NOT NULL
           AND EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = r.engine_activity_id)
           AND NOT EXISTS (SELECT 1 FROM activity_streams s
                           WHERE s.activity_id = r.engine_activity_id)
           AND NOT EXISTS (SELECT 1 FROM ride_parts p
                           WHERE p.activity_id = r.engine_activity_id
                             AND p.part = 'track' AND p.origin <> 'phone')
           AND NOT EXISTS (SELECT 1 FROM phone_series_checked c
                           WHERE c.activity_id = r.engine_activity_id)",
        [],
        |r| r.get(0),
    )
}

fn mark(conn: &Connection, key: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO phone_series_checked (activity_id) VALUES (?1)",
        [key],
    )?;
    Ok(())
}

enum Read {
    /// Neither the file on disk nor a kept original can be read now, and the
    /// documents directory is not known yet, so the file may yet be found.
    NotYet,
    /// No file and no kept original, or neither decodes.
    Unreadable,
    /// Decoded; whether the ride gained its series.
    Held(bool),
}

/// The bytes of the recording's FIT: the file on disk, or the original kept
/// when the file is gone. `None` with `true` while the documents directory is
/// not known, when the file may still be there.
fn fit_of(conn: &Connection, owed: &Owed) -> rusqlite::Result<(Option<Vec<u8>>, bool)> {
    let path = crate::net::upload_recording::recording_file(&owed.fit_path);
    if let Some(bytes) = path.as_ref().and_then(|path| std::fs::read(path).ok()) {
        return Ok((Some(bytes), false));
    }
    let kept = crate::persistence::originals::original_of(conn, &owed.key)?;
    let waiting = kept.is_none() && path.is_none() && !owed.fit_path.is_empty();
    Ok((kept, waiting))
}

/// Write the series and clock the recording's FIT holds onto the ride `owed`.
fn add_series(engine: &mut PersistentEngine, owed: &Owed) -> rusqlite::Result<Read> {
    let (bytes, waiting) = fit_of(&engine.db, owed)?;
    let Some(bytes) = bytes else {
        return Ok(if waiting {
            Read::NotYet
        } else {
            Read::Unreadable
        });
    };
    let Ok(prepared) = crate::net::garmin::ingest::prepare_file(&owed.key, &bytes) else {
        return Ok(Read::Unreadable);
    };
    let series = FileSeries {
        streams: &prepared.streams,
        clock: &prepared.clock,
        origin: Origin::PHONE,
    };
    let added = engine.store_file_series_on_track(&owed.key, prepared.coords.len(), &series)?;
    Ok(Read::Held(added))
}

/// Read the next batch of recordings after `after`.
pub(crate) fn phone_series_batch(
    engine: &mut PersistentEngine,
    after: &str,
    limit: usize,
) -> Batch {
    let mut out = Batch::default();
    let owed = pending(&engine.db, after, limit).unwrap_or_else(|e| {
        log::warn!("veloqrs: [phone series] the recordings were not listed: {e}");
        Vec::new()
    });
    for owed in owed {
        out.last = Some(owed.key.clone());
        match add_series(engine, &owed) {
            Ok(Read::Held(added)) => {
                out.decoded += 1;
                if added {
                    out.added.push(owed.key.clone());
                } else {
                    out.unchanged += 1;
                }
            }
            Ok(Read::Unreadable) => out.unchanged += 1,
            Ok(Read::NotYet) => {
                out.unchanged += 1;
                continue;
            }
            Err(e) => {
                log::warn!("veloqrs: [phone series] {} was not read: {e}", owed.key);
                out.failed += 1;
                continue;
            }
        }
        if let Err(e) = mark(&engine.db, &owed.key) {
            log::warn!("veloqrs: [phone series] {} was not marked: {e}", owed.key);
        }
    }
    out
}

/// Every batch from the start, summed.
#[cfg(test)]
pub(crate) fn phone_series_all(engine: &mut PersistentEngine, limit: usize) -> Batch {
    let mut total = Batch::default();
    let mut after = String::new();
    loop {
        let batch = phone_series_batch(engine, &after, limit);
        let Some(last) = batch.last else { break };
        total.added.extend(batch.added);
        total.decoded += batch.decoded;
        total.unchanged += batch.unchanged;
        total.failed += batch.failed;
        after = last;
    }
    total.last = Some(after).filter(|a| !a.is_empty());
    total
}
