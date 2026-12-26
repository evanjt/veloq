//! How much of each activity's ground no earlier activity had covered.
//!
//! The ground of an activity is the set of z17 tiles its track touches, with
//! the tiles a segment crosses and none of the drawing halo (see
//! [`crate::heatmap::raster::tiles_touched_by_track`]). Its new ground is the share of
//! those tiles that no earlier activity touched, activities taken in start
//! order. The fraction is tile coverage against the activities held, not
//! metres of new road: the grid is fixed, so where a boundary falls decides
//! whether two nearby roads share a tile.
//!
//! `activity_new_ground` holds one row per dated activity with a stored
//! track, written by [`store`] from a pass over the whole library. An
//! activity's value depends on every activity before it, so the table is
//! rewritten whole when nothing is measured yet or a long list is owed, and
//! otherwise only for the activities with no row and the later ones their
//! ground reaches. What is owed is read from the tables: a
//! dated activity with a stored track and no row. A removal clears the table,
//! since the ground it alone covered is new to the activities after it, and
//! moves the engine's [`Validity`] generation, so a pass that measured before
//! the removal has its store refused and measures again. The removal also
//! asks for a pass, started once the engine lock is released.
//!
//! A track that does not decode, or holds no valid point, has a row of zero
//! tiles: it is measured and has no fraction, and it adds nothing to the
//! ground later activities are compared against.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::{Connection, Result as SqlResult, params};

use super::codec::TrackRead;
use super::with_persistent_engine_for;
use crate::GpsPoint;
use crate::heatmap::raster::tiles_touched_by_track;

/// The zoom whose tile is the cell of ground. A coarser cell moves the entirely
/// new activities into the mostly new ones.
pub(crate) const GROUND_ZOOM: u8 = 17;

static RUNNING: AtomicBool = AtomicBool::new(false);

/// A pass asked for while one was running, so the running thread goes round
/// again rather than the request being lost.
static AGAIN: AtomicBool = AtomicBool::new(false);

/// Passes started back to back while rows are still owed, so a track that lands
/// mid-pass is picked up without the pass looping for ever on one that cannot
/// be measured.
const MAX_ROUNDS: usize = 3;

/// One activity's ground: how many tiles it touches and how many of those no
/// earlier activity touched.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Novelty {
    pub tiles: u32,
    pub new_tiles: u32,
}

impl Novelty {
    /// What a row of zero tiles stands for: measured, nothing to compare.
    const NONE: Novelty = Novelty {
        tiles: 0,
        new_tiles: 0,
    };

    pub(crate) fn fraction(self) -> Option<f64> {
        (self.tiles > 0).then(|| f64::from(self.new_tiles) / f64::from(self.tiles))
    }
}

/// The ground covered by the activities measured so far.
#[derive(Default)]
pub(crate) struct Covered(HashSet<(u32, u32)>);

impl Covered {
    /// Measure the next activity against everything before it, then add its
    /// ground. `None` for a track that was not read, or that holds no valid
    /// point; it adds nothing.
    pub(crate) fn measure(&mut self, track: Option<&[GpsPoint]>) -> Option<Novelty> {
        let ground = tiles_touched_by_track(track?, GROUND_ZOOM);
        if ground.is_empty() {
            return None;
        }
        let new_tiles = ground.iter().filter(|tile| !self.0.contains(tile)).count();
        let tiles = ground.len();
        self.0.extend(ground);
        Some(Novelty {
            tiles: tiles as u32,
            new_tiles: new_tiles as u32,
        })
    }
}

const MEASURABLE: &str = "FROM activities a
     JOIN gps_tracks g ON g.activity_id = a.id
     WHERE a.start_date IS NOT NULL";

/// Every dated activity with a stored track, in start order, measured against
/// the ones before it. Tracks are decoded one at a time, so the library's
/// geometry is never held at once.
pub(crate) fn measure_library(conn: &Connection) -> SqlResult<Vec<(String, Novelty)>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT a.id, g.track_data {MEASURABLE} ORDER BY a.start_date, a.id"
    ))?;
    let mut rows = stmt.query([])?;
    let mut covered = Covered::default();
    let mut measured = Vec::new();
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let blob: Vec<u8> = row.get(1)?;
        let novelty = match TrackRead::of_row(conn, &id, &blob) {
            TrackRead::Present(points) => covered.measure(Some(&points)),
            _ => None,
        };
        measured.push((id, novelty.unwrap_or(Novelty::NONE)));
    }
    Ok(measured)
}

/// What a measurement found: the rows to write, whether they replace the table
/// or are written over it, and how many tracks were decoded to get them.
pub(crate) struct Measured {
    pub rows: Vec<(String, Novelty)>,
    pub replaces: bool,
    pub decoded: usize,
}

/// More affected activities than this are measured by the whole pass, which
/// decodes each track once however many of them share ground.
const PARTIAL_LIMIT: usize = 64;

/// Tile width at [`GROUND_ZOOM`] in degrees of longitude, the margin that
/// lets two tracks whose points lie in neighbouring tiles share one.
const TILE_DEGREES: f64 = 360.0 / (1u32 << GROUND_ZOOM) as f64;

/// An activity's place in start order, with the box its points lie in.
struct Placed {
    id: String,
    start: i64,
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
}

impl Placed {
    fn before(&self, other: &Placed) -> bool {
        (self.start, &self.id) < (other.start, &other.id)
    }

    /// Whether the two boxes, each widened by a tile, overlap. A track with a
    /// box that is not a number is treated as touching everything.
    fn touches(&self, other: &Placed) -> bool {
        let margin = TILE_DEGREES;
        let overlap = self.min_lat - margin <= other.max_lat + margin
            && other.min_lat - margin <= self.max_lat + margin
            && self.min_lng - margin <= other.max_lng + margin
            && other.min_lng - margin <= self.max_lng + margin;
        let known = [
            self.min_lat,
            self.max_lat,
            self.min_lng,
            self.max_lng,
            other.min_lat,
            other.max_lat,
            other.min_lng,
            other.max_lng,
        ]
        .iter()
        .all(|v| v.is_finite());
        overlap || !known
    }
}

fn placed_library(conn: &Connection) -> SqlResult<Vec<Placed>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT a.id, a.start_date, a.min_lat, a.max_lat, a.min_lng, a.max_lng {MEASURABLE}
         ORDER BY a.start_date, a.id"
    ))?;
    stmt.query_map([], |row| {
        Ok(Placed {
            id: row.get(0)?,
            start: row.get(1)?,
            min_lat: row.get(2)?,
            max_lat: row.get(3)?,
            min_lng: row.get(4)?,
            max_lng: row.get(5)?,
        })
    })?
    .collect()
}

fn ground_of(conn: &Connection, id: &str) -> SqlResult<HashSet<(u32, u32)>> {
    let blob: Vec<u8> = conn.query_row(
        "SELECT track_data FROM gps_tracks WHERE activity_id = ?",
        [id],
        |row| row.get(0),
    )?;
    Ok(match TrackRead::of_row(conn, id, &blob) {
        TrackRead::Present(points) => tiles_touched_by_track(&points, GROUND_ZOOM),
        _ => HashSet::new(),
    })
}

/// The rows a store owes, reading as little of the library as it can. With
/// nothing measured, or a long list of activities to measure, that is the whole
/// pass. Otherwise it is the activities with no row and the later ones their
/// ground reaches, each measured against the earlier tracks whose boxes touch
/// it, so a new newest activity decodes its own track and its neighbours' and
/// no other. Every track is decoded once, and only the tracks of the activities
/// being measured are held.
pub(crate) fn measure_owed(conn: &Connection) -> SqlResult<Measured> {
    let whole = |conn: &Connection| -> SqlResult<Measured> {
        let rows = measure_library(conn)?;
        Ok(Measured {
            decoded: rows.len(),
            rows,
            replaces: true,
        })
    };
    let held: i64 = conn.query_row("SELECT COUNT(*) FROM activity_new_ground", [], |row| {
        row.get(0)
    })?;
    if held == 0 {
        return whole(conn);
    }
    let library = placed_library(conn)?;
    let mut owed_ids = HashSet::new();
    {
        let mut stmt = conn.prepare(&format!(
            "SELECT a.id {MEASURABLE}
               AND NOT EXISTS (SELECT 1 FROM activity_new_ground n WHERE n.activity_id = a.id)"
        ))?;
        for id in stmt.query_map([], |row| row.get::<_, String>(0))? {
            owed_ids.insert(id?);
        }
    }
    let owed: Vec<&Placed> = library
        .iter()
        .filter(|p| owed_ids.contains(&p.id))
        .collect();
    let affected: Vec<&Placed> = library
        .iter()
        .filter(|p| owed_ids.contains(&p.id) || owed.iter().any(|o| o.before(p) && o.touches(p)))
        .collect();
    if affected.len() > PARTIAL_LIMIT {
        return whole(conn);
    }

    // The ground of each affected activity, then what is left of it once the
    // earlier tracks have been taken off.
    let mut grounds = Vec::with_capacity(affected.len());
    let mut decoded = 0;
    for a in &affected {
        grounds.push(ground_of(conn, &a.id)?);
        decoded += 1;
    }
    let mut remaining = grounds.clone();
    for e in &library {
        let users: Vec<usize> = affected
            .iter()
            .enumerate()
            .filter(|(_, a)| e.before(a) && e.touches(a))
            .map(|(i, _)| i)
            .collect();
        if users.is_empty() {
            continue;
        }
        let held_at = affected.iter().position(|a| a.id == e.id);
        let fresh;
        let ground = match held_at {
            Some(i) => &grounds[i],
            None => {
                fresh = ground_of(conn, &e.id)?;
                decoded += 1;
                &fresh
            }
        };
        for i in users {
            remaining[i].retain(|tile| !ground.contains(tile));
        }
    }
    let rows = affected
        .iter()
        .zip(grounds.iter().zip(&remaining))
        .map(|(a, (ground, left))| {
            let tiles = ground.len();
            let novelty = if tiles == 0 {
                Novelty::NONE
            } else {
                Novelty {
                    tiles: tiles as u32,
                    new_tiles: left.len() as u32,
                }
            };
            (a.id.clone(), novelty)
        })
        .collect();
    Ok(Measured {
        rows,
        replaces: false,
        decoded,
    })
}

/// [`store`] for a measurement from [`measure_owed`]: a whole pass replaces the
/// table, a partial one is written over the rows it names. The generation check
/// is the same, so a measurement older than a removal is refused.
pub(crate) fn store_measured(
    conn: &Connection,
    validity: &Validity,
    measured_at: u64,
    measured: &Measured,
) -> SqlResult<bool> {
    if measured.replaces {
        return store(conn, validity, measured_at, &measured.rows);
    }
    if validity.generation != measured_at {
        return Ok(false);
    }
    super::climb_bests::in_connection_write_txn(conn, |conn| {
        let mut upsert = conn.prepare_cached(
            "INSERT INTO activity_new_ground (activity_id, tiles, new_tiles)
             SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM activities WHERE id = ?1)
             ON CONFLICT(activity_id) DO UPDATE SET
                 tiles = excluded.tiles, new_tiles = excluded.new_tiles",
        )?;
        for (id, novelty) in &measured.rows {
            upsert.execute(params![id, novelty.tiles, novelty.new_tiles])?;
        }
        Ok(true)
    })
}

/// How many times the engine's table was cleared, and whether a clear is
/// waiting for the engine lock to be released before a pass is started.
/// Both are read and written under the engine lock.
#[derive(Debug, Default)]
pub(crate) struct Validity {
    generation: u64,
    restart: bool,
}

impl Validity {
    /// Read before a measurement and handed back to [`store`] with it.
    pub(crate) fn generation(&self) -> u64 {
        self.generation
    }

    /// Whether a clear asked for a pass, forgetting the request.
    pub(crate) fn take_restart(&mut self) -> bool {
        std::mem::take(&mut self.restart)
    }
}

/// Replace the table with `measured`, taken when the generation was
/// `measured_at`. A measurement older than a clear counted the removed
/// activity's ground as covered, so it is refused and nothing is written:
/// `false` says to measure again. An activity removed since it was measured
/// with no clear between is skipped rather than failing the foreign key.
pub(crate) fn store(
    conn: &Connection,
    validity: &Validity,
    measured_at: u64,
    measured: &[(String, Novelty)],
) -> SqlResult<bool> {
    if validity.generation != measured_at {
        return Ok(false);
    }
    super::climb_bests::in_connection_write_txn(conn, |conn| {
        conn.execute("DELETE FROM activity_new_ground", [])?;
        let mut insert = conn.prepare_cached(
            "INSERT INTO activity_new_ground (activity_id, tiles, new_tiles)
             SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM activities WHERE id = ?1)",
        )?;
        for (id, novelty) in measured {
            insert.execute(params![id, novelty.tiles, novelty.new_tiles])?;
        }
        Ok(true)
    })
}

/// Forget every value, because an activity left, or its track was replaced
/// with one on other ground, and the ones after it were measured against the
/// ground it had. Every write that replaces a stored track calls this inside its
/// transaction, since a replaced activity keeps its row and is not owed again.
/// A pass in flight has its store refused, and a new one is asked for. A clear
/// rolled back afterwards costs one measurement.
pub(crate) fn invalidate(conn: &Connection, validity: &mut Validity) -> SqlResult<()> {
    conn.execute("DELETE FROM activity_new_ground", [])?;
    validity.generation += 1;
    validity.restart = true;
    Ok(())
}

/// How many dated activities with a stored track hold no row.
pub(crate) fn owed_count(conn: &Connection) -> SqlResult<u64> {
    conn.query_row(
        &format!(
            "SELECT COUNT(*) {MEASURABLE}
               AND NOT EXISTS (SELECT 1 FROM activity_new_ground n WHERE n.activity_id = a.id)"
        ),
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as u64)
}

pub(crate) mod pooled {
    use rusqlite::Connection;

    use super::Novelty;

    /// The new ground of each of `activity_ids` that has a fraction.
    pub(crate) fn new_ground_of(
        conn: &Connection,
        activity_ids: &[String],
    ) -> Vec<crate::FfiActivityNewGround> {
        if activity_ids.is_empty() {
            return Vec::new();
        }
        let placeholders = crate::persistence::sql::question_marks(activity_ids.len());
        let sql = format!(
            "SELECT activity_id, tiles, new_tiles FROM activity_new_ground
             WHERE tiles > 0 AND activity_id IN ({placeholders})"
        );
        let read = || -> rusqlite::Result<Vec<crate::FfiActivityNewGround>> {
            let mut stmt = conn.prepare_cached(&sql)?;
            let rows = stmt.query_map(rusqlite::params_from_iter(activity_ids.iter()), |row| {
                let novelty = Novelty {
                    tiles: row.get(1)?,
                    new_tiles: row.get(2)?,
                };
                Ok(crate::FfiActivityNewGround {
                    activity_id: row.get(0)?,
                    fraction: novelty.fraction().unwrap_or(0.0),
                    tiles: novelty.tiles,
                    new_tiles: novelty.new_tiles,
                })
            })?;
            rows.collect()
        };
        read().unwrap_or_else(|e| {
            log::warn!("veloqrs: [new-ground] read failed: {e}");
            Vec::new()
        })
    }
}

/// Measure and store until nothing is owed, a few rounds at most. The library is
/// read through the pool and only the write takes the engine lock, so a sync or
/// a read waits for rows being inserted and not for the walk. A store refused
/// for a removal mid-walk measures again.
fn run_pass(install: u64) {
    let started_at = super::attempts::now_ms();
    let mut measured_ids: Vec<String> = Vec::new();
    // The pass is one run however many rounds it took, written before a
    // failure so the page ends on the failure.
    let flush = |ids: &mut Vec<String>| {
        if !ids.is_empty() {
            with_persistent_engine_for(install, |engine| {
                record_run(&engine.db, started_at, ids);
            });
            ids.clear();
        }
    };
    for _ in 0..MAX_ROUNDS {
        let Some(measured_at) =
            with_persistent_engine_for(install, |engine| engine.new_ground.generation())
        else {
            flush(&mut measured_ids);
            return;
        };
        let measured = match crate::error::with_reader(measure_owed) {
            Ok(Ok(measured)) => {
                log::debug!(
                    "veloqrs: [new-ground] measured {} activities from {} decoded tracks",
                    measured.rows.len(),
                    measured.decoded
                );
                measured
            }
            Ok(Err(error)) => {
                log::warn!("veloqrs: [new-ground] measure failed: {error}");
                flush(&mut measured_ids);
                with_persistent_engine_for(install, |engine| {
                    record_failed_run(&engine.db, started_at, &error.to_string());
                });
                return;
            }
            Err(_) => {
                flush(&mut measured_ids);
                return;
            }
        };
        match with_persistent_engine_for(install, |engine| {
            store_measured(&engine.db, &engine.new_ground, measured_at, &measured)
        }) {
            // The feed and the detail read the values with the highlights, and
            // the pass lands after they first read, so they are asked to read
            // again.
            Some(Ok(true)) => {
                measured_ids.extend(measured.rows.iter().map(|(id, _)| id.clone()));
                crate::observer::notify(crate::observer::Announcement::ActivitiesStored)
            }
            Some(Ok(false)) => continue,
            Some(Err(error)) => {
                log::warn!("veloqrs: [new-ground] store failed: {error}");
                flush(&mut measured_ids);
                with_persistent_engine_for(install, |engine| {
                    record_failed_run(&engine.db, started_at, &error.to_string());
                });
                return;
            }
            None => return,
        }
        match crate::error::with_reader(owed_count) {
            Ok(Ok(0)) | Err(_) => break,
            Ok(Ok(_)) => {}
            Ok(Err(_)) => break,
        }
    }
    flush(&mut measured_ids);
}

/// Record a pass whose measure or store failed as the job's last run, with the
/// activities still owed as what it left, `None` when the count cannot be read.
/// Without it the page goes on showing the last success. A pass whose library
/// was wiped or replaced under it is not recorded: the caller finds no engine.
pub(crate) fn record_failed_run(conn: &Connection, started_at: i64, error: &str) {
    use super::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_job_run};
    record_job_run(
        conn,
        &JobRun {
            job: BackgroundJob::NewGround,
            finished_at: crate::WholeNumber(super::attempts::now_ms()),
            outcome: RunOutcome::Failed,
            handled: 0,
            added: 0,
            changed: 0,
            retired: 0,
            failed: 0,
            ended_because: Some(FfiRunEnd::from_error_text(error)),
            left: owed_count(conn)
                .ok()
                .map(|owed| u32::try_from(owed).unwrap_or(u32::MAX)),
        },
        Some(started_at),
    );
}

/// Record a pass that stored the measurement of the activities `measured` as
/// the job's last run, naming each.
pub(crate) fn record_run(conn: &Connection, started_at: i64, measured: &[String]) {
    use super::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunOutcome, record_job_run_items,
    };
    let items: Vec<RunItem> = measured
        .iter()
        .map(|id| RunItem::activity(RunItemRole::Changed, id.as_str()))
        .collect();
    let handled = u32::try_from(measured.len()).unwrap_or(u32::MAX);
    record_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::NewGround,
            finished_at: crate::WholeNumber(super::attempts::now_ms()),
            outcome: RunOutcome::Complete,
            handled,
            added: 0,
            changed: handled,
            retired: 0,
            failed: 0,
            ended_because: Some(FfiRunEnd::Finished),
            left: Some(0),
        },
        Some(started_at),
        &items,
    );
}

/// Start a pass on a thread of its own when rows are owed. The count reads
/// through the pool, so an empty queue costs one query and no thread, and it is
/// safe to ask whenever a track lands, an activity leaves or the library opens.
/// Asked while a pass runs, that pass goes round again once it ends.
pub fn start_pass() {
    if !owed() {
        return;
    }
    // Before the claim: a running pass reads it after clearing its own claim,
    // so a request refused the claim is never missed.
    AGAIN.store(true, Ordering::SeqCst);
    let Some(mut slot) = claim() else {
        return;
    };
    crate::threads::spawn_named("veloq-ground", move || {
        loop {
            AGAIN.store(false, Ordering::SeqCst);
            if owed() {
                run_pass(super::engine_install());
            }
            drop(slot);
            if !AGAIN.load(Ordering::SeqCst) {
                return;
            }
            let Some(next) = claim() else {
                return;
            };
            slot = next;
        }
    });
}

/// Whether a pass is measuring the library now.
pub(crate) fn running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

fn owed() -> bool {
    matches!(crate::error::with_reader(owed_count), Ok(Ok(count)) if count > 0)
}

fn claim() -> Option<crate::threads::JobSlot> {
    crate::threads::JobSlot::claim(&RUNNING)
}

#[cfg(test)]
#[path = "tests/new_ground.rs"]
mod tests;
