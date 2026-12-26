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
use std::sync::atomic::AtomicBool;

use rusqlite::{Connection, Result as SqlResult, params};

use crate::GpsPoint;
use crate::persistence::activity_figures::{Part, Tally};
use crate::persistence::codec::{self, TrackRead};
use crate::persistence::start::FfiStartOutcome;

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

/// The stored tracks that have no line, as a `FROM` clause whose activity is
/// `t.activity_id`.
pub(crate) fn owed_from_sql() -> &'static str {
    "FROM gps_tracks t
     WHERE NOT EXISTS (SELECT 1 FROM activity_lines l WHERE l.activity_id = t.activity_id)"
}

/// Write the lines of up to `limit` stored tracks that have none, from their
/// stored points. A track that cannot be read is marked settled with an empty
/// line. Answers how many lines were written, and none once every track has one.
pub(crate) fn backfill_batch(conn: &Connection, limit: usize) -> SqlResult<usize> {
    backfill_batch_counted(conn, limit).map(|(taken, _)| taken)
}

/// [`backfill_batch`], and how many of the tracks it took were read.
fn backfill_batch_counted(conn: &Connection, limit: usize) -> SqlResult<(usize, usize)> {
    let ids: Vec<String> = conn
        .prepare(&format!(
            "SELECT t.activity_id {} LIMIT ?1",
            owed_from_sql()
        ))?
        .query_map([limit as i64], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    if ids.is_empty() {
        return Ok((0, 0));
    }
    // Immediate, so the write lock is waited for up front: a deferred transaction that reads
    // first and then writes fails at once when another writer commits in between.
    let tx = crate::persistence::WriteTxn::begin(conn)?;
    let mut read = 0;
    for id in &ids {
        match codec::track_blob(&tx, id)?.map(|blob| TrackRead::of_row(&tx, id, &blob)) {
            Some(TrackRead::Present(points)) => {
                write(&tx, id, &points)?;
                read += 1;
            }
            _ => write(&tx, id, &[])?,
        }
    }
    tx.commit()?;
    Ok((ids.len(), read))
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

static RUNNING: AtomicBool = AtomicBool::new(false);

/// Write the lines the library owes, off the engine lock, a batch at a time on
/// the write connection the settings use, pausing between batches so a sync
/// commit is not queued behind the whole pass. A failed batch ends the pass:
/// the next open offers the same tracks again. A track that does not read is
/// settled with no line and counted failed.
pub(crate) fn start_backfill() -> FfiStartOutcome {
    let owed = |conn: &Connection| -> SqlResult<bool> {
        conn.query_row(
            &format!("SELECT EXISTS (SELECT 1 {})", owed_from_sql()),
            [],
            |row| row.get(0),
        )
    };
    // A read that cannot answer yet leaves the pass to find out for itself.
    if let Ok(Ok(false)) = crate::error::with_reader(owed) {
        return FfiStartOutcome::NotOwed;
    }
    let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) else {
        return FfiStartOutcome::Busy;
    };
    let part = Part::begin();
    let started = crate::threads::try_spawn_background("veloq-lines", move || {
        let _slot = slot;
        part.set_out();
        run_pass();
    });
    match started {
        Ok(_) => FfiStartOutcome::Started,
        Err(error) => {
            log::warn!("[activity_lines] could not start the backfill: {error}");
            FfiStartOutcome::NotReady
        }
    }
}

fn run_pass() {
    use crate::persistence::settings_conn::with_settings_conn;
    let started_ms = crate::persistence::attempts::now_ms();
    let mut tally = Tally::default();
    loop {
        match with_settings_conn(|conn| backfill_batch_counted(conn, BACKFILL_BATCH)) {
            None => return,
            Some(Ok((0, _))) => break,
            Some(Ok((taken, read))) => {
                tally.page(taken, read);
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            Some(Err(error)) => {
                log::warn!("[activity_lines] backfill stopped: {error}");
                tally.error = Some(error.to_string());
                break;
            }
        }
    }
    with_settings_conn(|conn| tally.record(conn, started_ms));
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
