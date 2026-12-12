//! The line each activity is drawn with when many are drawn together.
//!
//! The stored signature stops at 100 vertices, which on a long ride strays
//! from the track by tens of metres. A layer that draws the activities of a
//! filter needs a line that stays on the road, so this table holds the track
//! thinned to the whole-collection tolerance of `basemap::for_collection` with no cap,
//! encoded with [`codec::encode_polyline`]. [`write`] is the one writer of its
//! rows: a track stored through `store_gps_track` writes its line in the same
//! transaction, and [`backfill`] writes the lines a library already holds
//! tracks for. The rows are computed from the tracks and carry nothing else.

use std::collections::HashMap;

use rusqlite::{Connection, Result as SqlResult, params};

use crate::GpsPoint;
use crate::persistence::codec::{self, TrackRead};

/// The tracks one backfill transaction writes lines for. The write lock is held
/// for one batch at a time, so a sync commit waits for this many thinnings.
const BACKFILL_BATCH: usize = 50;

/// Write `id`'s line from its full track, replacing any held. A track that
/// leaves under two vertices after thinning stores an empty line, which marks
/// the track as settled so the backfill does not offer it again.
pub(crate) fn write(conn: &Connection, id: &str, points: &[GpsPoint]) -> SqlResult<()> {
    let line = crate::basemap::for_collection(points);
    let (polyline, vertices) = if line.len() >= 2 {
        (codec::encode_polyline(&line), line.len())
    } else {
        (Vec::new(), 0)
    };
    conn.prepare_cached(
        "INSERT OR REPLACE INTO activity_lines (activity_id, polyline, vertex_count)
         VALUES (?1, ?2, ?3)",
    )?
    .execute(params![id, polyline, vertices as i64])?;
    Ok(())
}

/// Write the lines of up to `limit` stored tracks that have none, from their
/// stored points. A track that cannot be read is marked settled with an empty
/// line. Answers how many lines were written, and none once every track has one.
pub(crate) fn backfill_batch(conn: &Connection, limit: usize) -> SqlResult<usize> {
    let ids: Vec<String> = conn
        .prepare(
            "SELECT t.activity_id FROM gps_tracks t
             LEFT JOIN activity_lines l ON l.activity_id = t.activity_id
             WHERE l.activity_id IS NULL
             LIMIT ?1",
        )?
        .query_map([limit as i64], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    if ids.is_empty() {
        return Ok(0);
    }
    // Immediate, so the write lock is waited for up front: a deferred transaction that reads
    // first and then writes fails at once when another writer commits in between.
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    for id in &ids {
        match codec::track_blob(&tx, id)?.map(|blob| TrackRead::of_row(&tx, id, &blob)) {
            Some(TrackRead::Present(points)) => write(&tx, id, &points)?,
            _ => write(&tx, id, &[])?,
        }
    }
    tx.commit()?;
    Ok(ids.len())
}

/// Write every missing line, one batch per transaction, and answer how many.
pub fn backfill(conn: &Connection) -> SqlResult<usize> {
    let mut written = 0;
    loop {
        let batch = backfill_batch(conn, BACKFILL_BATCH)?;
        if batch == 0 {
            return Ok(written);
        }
        written += batch;
    }
}

/// Write the lines the library owes, off the engine lock, a batch at a time on
/// the write connection the settings use, pausing between batches so a sync
/// commit is not queued behind the whole pass. A failed batch ends the pass:
/// the next open offers the same tracks again.
pub(crate) fn backfill_in_background() {
    let started = crate::threads::try_spawn_background("veloq-lines", || {
        loop {
            let batch = crate::persistence::settings_conn::with_settings_conn(|conn| {
                backfill_batch(conn, BACKFILL_BATCH)
            });
            match batch {
                Some(Ok(0)) | None => return,
                Some(Ok(_)) => std::thread::sleep(std::time::Duration::from_millis(20)),
                Some(Err(error)) => {
                    log::warn!("[activity_lines] backfill stopped: {error}");
                    return;
                }
            }
        }
    });
    if let Err(error) = started {
        log::warn!("[activity_lines] could not start the backfill: {error}");
    }
}

/// The stored lines of `ids` that have one, by id. An id with no row, or with
/// the empty line that marks a track yielding none, is absent.
pub(crate) fn lines_for(conn: &Connection, ids: &[String]) -> HashMap<String, Vec<GpsPoint>> {
    let mut lines = HashMap::with_capacity(ids.len());
    let Ok(mut stmt) = conn.prepare_cached(
        "SELECT polyline FROM activity_lines WHERE activity_id = ?1 AND vertex_count >= 2",
    ) else {
        return lines;
    };
    for id in ids {
        let blob = stmt.query_row([id], |row| row.get::<_, Vec<u8>>(0));
        if let Some(points) = blob.ok().and_then(|blob| codec::decode_polyline(&blob)) {
            lines.insert(id.clone(), points);
        }
    }
    lines
}
