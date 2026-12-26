//! Repairing a ride's stored track, series, body or kept original that failed
//! its check.
//!
//! The readers note what they could not decode in
//! [`crate::persistence::part_repairs`]; this pass works that set, one part at
//! a time, down a fixed order of places that can still hold it:
//!
//! 1. The kept original, when it passes its digest and the ride's stored parts
//!    were read from it, decoded through the same preparation the rebuild
//!    from originals runs.
//! 2. The newest sealed pack that holds the ride, when one is offered: the
//!    engine keeps no pack, so [`packs_owed_repair`] names the packs for the
//!    caller to fetch from a carrier, and [`repair_from_pack`] works the
//!    ladder for the rides a fetched one holds, lost parts included. A kept
//!    original starts here, since it is what the first rung reads, and is
//!    written back from the pack's file only when that file has the length
//!    and digest the original was kept with.
//! 3. The source, when it serves the part again. A kept original is
//!    downloaded again from Garmin when the ride came from it; any other part: the damaged rows go, and the
//!    download that fills a ride with no track or no series is owed again.
//! 4. Nowhere: the ride is marked as having lost the part, and the pass does
//!    not try it again until a pack holding it is offered. Its screen says the
//!    part could not be read.
//!
//! The pass checks each part again before it acts, so a part that has been
//! replaced or removed since it was noted owes nothing. It never runs inside a
//! reader: a reader notes, and this runs on a thread of its own.

use crate::net::garmin::redownload::{Live, OriginalSource, Redownloaded, redownload_original};
use crate::persistence::PersistentEngine;
use crate::persistence::codec::{self, TrackRead};
use crate::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemKind, RunItemRole, RunOutcome,
    record_job_run_items,
};
use crate::persistence::part_repairs::{self, Part};
use crate::persistence::seal::Dek;
use crate::persistence::seal::pack_restore::PackedCopy;
use rusqlite::{Connection, OptionalExtension, params};

/// Where one owed part ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Repaired {
    /// The part decodes again, or is gone: nothing was done.
    Whole,
    /// Rebuilt from the kept original.
    FromOriginal,
    /// Written back from a sealed pack the caller fetched.
    FromPack,
    /// Let go, so the source fills it again.
    FromSource,
    /// A kept original downloaded again from its source.
    Redownloaded,
    /// Nothing holds it; the ride is marked as having lost it.
    Lost,
    /// The source could not be reached; the part stays owed for the next pass.
    Owed,
}

impl Repaired {
    /// Where the good copy came from, as a run item's reason. `None` for a
    /// part that needed nothing.
    fn origin(self) -> Option<&'static str> {
        match self {
            Self::Whole => None,
            Self::FromOriginal => Some("fromOriginal"),
            Self::FromPack => Some("fromPack"),
            Self::FromSource => Some("fromSource"),
            Self::Redownloaded => Some("redownloaded"),
            Self::Lost => Some("lost"),
            Self::Owed => Some("owed"),
        }
    }

    fn role(self) -> RunItemRole {
        match self {
            Self::Whole | Self::FromOriginal | Self::FromPack | Self::Redownloaded => {
                RunItemRole::Changed
            }
            Self::FromSource => RunItemRole::Skipped,
            Self::Lost | Self::Owed => RunItemRole::Failed,
        }
    }
}

/// What a pass did, the counts its run row carries.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Pass {
    /// Owed parts looked at.
    pub handled: u32,
    /// Parts that read again with no repair.
    pub whole: u32,
    pub from_original: u32,
    pub from_pack: u32,
    pub from_source: u32,
    pub redownloaded: u32,
    pub lost: u32,
    /// Parts a storage error or an unreachable source left owed, which the
    /// next pass meets again.
    pub failed: u32,
    /// The athlete cancelled the pass, so what it left is owed again.
    pub stopped: bool,
}

impl Pass {
    /// Whether any part was rewritten, let go or marked lost. A part that
    /// read again with nothing done, or that a storage error left owed, wrote
    /// nothing a screen reads.
    fn repaired(&self) -> bool {
        self.from_original + self.from_pack + self.from_source + self.redownloaded + self.lost > 0
    }

    fn count(&mut self, outcome: Repaired) {
        self.handled += 1;
        match outcome {
            Repaired::Whole => self.whole += 1,
            Repaired::FromOriginal => self.from_original += 1,
            Repaired::FromPack => self.from_pack += 1,
            Repaired::FromSource => self.from_source += 1,
            Repaired::Redownloaded => self.redownloaded += 1,
            Repaired::Lost => self.lost += 1,
            Repaired::Owed => self.failed += 1,
        }
    }

    fn add(&mut self, other: Pass) {
        self.handled += other.handled;
        self.whole += other.whole;
        self.from_original += other.from_original;
        self.from_pack += other.from_pack;
        self.from_source += other.from_source;
        self.redownloaded += other.redownloaded;
        self.lost += other.lost;
        self.failed += other.failed;
        self.stopped |= other.stopped;
    }

    /// The run row: what was rebuilt or restored is changed, what was let go to its source
    /// is skipped, and a lost part or one left owed by an error is failed.
    fn run(&self, finished_at: i64) -> JobRun {
        JobRun {
            job: BackgroundJob::PartRepair,
            finished_at: crate::WholeNumber(finished_at),
            outcome: if self.stopped {
                RunOutcome::Stopped
            } else if self.failed == 0 {
                RunOutcome::Complete
            } else {
                RunOutcome::Partial
            },
            handled: self.handled,
            added: 0,
            changed: self.from_original + self.from_pack + self.redownloaded,
            retired: 0,
            failed: self.lost + self.failed,
            ended_because: Some(if self.stopped {
                FfiRunEnd::Stopped
            } else if self.failed > 0 {
                FfiRunEnd::error(crate::persistence::job_failures::FfiJobFailureReason::Other)
            } else if self.lost > 0 {
                FfiRunEnd::OutOfReach
            } else {
                FfiRunEnd::Finished
            }),
            // A lost part is marked, not owed; a storage error leaves its
            // part for the next pass.
            left: Some(self.failed),
        }
    }
}

/// Whether the ride's stored track and series were read from its kept
/// original: a file, Garmin, the phone or a health store still holds the ride,
/// and the original it keeps came from the source `ride_parts` names for the
/// track or the series, so a copy kept beside parts another source gave is
/// never what they are rebuilt from. A ride with neither stamped is read as
/// before stamps: such a source holds it and an original is kept. A synced row
/// whose file's track stood in for the download holds the file's.
pub(crate) fn parts_from_original(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    use crate::persistence::SourceKind;
    let kinds = params![
        id,
        SourceKind::Files,
        SourceKind::Garmin,
        SourceKind::Phone,
        SourceKind::HealthConnect,
        SourceKind::AppleHealth
    ];
    let (stamped, from_original): (bool, bool) = conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM ride_parts p
                             WHERE p.activity_id = ?1 AND p.part IN ('track', 'series')),
                    EXISTS (SELECT 1 FROM ride_parts p
                            JOIN ride_originals o ON o.activity_id = p.activity_id
                                                  AND o.source = p.origin
                            JOIN ride_sources rs ON rs.activity_id = p.activity_id
                                                 AND rs.kind = o.source
                             WHERE p.activity_id = ?1 AND p.part IN ('track', 'series')
                               AND rs.gone_at IS NULL
                               AND rs.kind IN (?2, ?3, ?4, ?5, ?6))",
        )?
        .query_row(kinds, |row| Ok((row.get(0)?, row.get(1)?)))?;
    let from_original = if stamped {
        from_original
    } else {
        conn.prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM ride_sources rs
                             WHERE rs.activity_id = ?1 AND rs.gone_at IS NULL
                               AND rs.kind IN (?2, ?3, ?4, ?5, ?6))
                AND EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = ?1)",
        )?
        .query_row(kinds, |row| row.get(0))?
    };
    if from_original {
        return Ok(true);
    }
    Ok(conn
        .prepare_cached("SELECT supplied FROM file_track_checks WHERE activity_id = ?1")?
        .query_row(params![id], |row| row.get::<_, bool>(0))
        .optional()?
        .unwrap_or(false))
}

/// The first rung: rebuild the part from the kept original. False when there
/// is no original that verifies, its parts are not the ride's, it does not
/// decode, or it holds no such part.
fn from_original(engine: &mut PersistentEngine, id: &str, part: &Part) -> rusqlite::Result<bool> {
    if !parts_from_original(&engine.db, id)? {
        return Ok(false);
    }
    let Some(prepared) = super::rebuild::prepared_original(&engine.db, id)? else {
        return Ok(false);
    };
    match part {
        Part::Body => {
            // What the file decodes to is never the body intervals.icu served.
            engine.restore_stored_body(
                id,
                prepared.body.date as i64,
                &prepared.body.raw,
                Some(false),
            )?;
            Ok(true)
        }
        Part::Track => {
            if prepared.coords.is_empty() {
                return Ok(false);
            }
            engine.restore_stored_track(id, &prepared.coords, None)?;
            Ok(true)
        }
        Part::Series(kind) => {
            let Some(series) = prepared.streams.iter().find(|s| s.kind == *kind) else {
                return Ok(false);
            };
            engine.restore_stored_series(id, series)
        }
        Part::Original => Ok(false),
    }
}

/// The point count of the ride's stored track row, `None` when it has none.
fn stored_points(conn: &Connection, id: &str) -> rusqlite::Result<Option<i64>> {
    conn.prepare_cached("SELECT point_count FROM gps_tracks WHERE activity_id = ?1")?
        .query_row(params![id], |row| row.get(0))
        .optional()
}

/// The second rung: write the part back from what a sealed pack holds for the
/// ride. False when no pack was offered, the pack's part does not decode, or
/// the pack's track is not the one the ride's rows address now: the stored
/// series index its points, so a pack whose track has another length, or
/// none where the ride has one, would misplace them. A kept original is
/// written back only from a file of the pack with the length and digest its
/// row was kept with. Only the damaged part is written.
fn from_pack(
    engine: &mut PersistentEngine,
    id: &str,
    part: &Part,
    offered: Option<&PackedCopy>,
) -> rusqlite::Result<bool> {
    if let Part::Original = part {
        let files = offered.into_iter().flat_map(|copy| &copy.originals);
        return crate::persistence::originals::restore_original(
            &engine.db,
            id,
            files.map(Vec::as_slice),
        );
    }
    let Some(rows) = offered.and_then(|copy| copy.rows.as_ref()) else {
        return Ok(false);
    };
    if let Part::Body = part {
        let Some(body) = rows
            .body
            .as_ref()
            .filter(|body| serde_json::from_str::<serde_json::Value>(&body.raw).is_ok())
        else {
            return Ok(false);
        };
        let served = crate::persistence::seal::ride_bytes::body_served(rows);
        engine.restore_stored_body(id, body.date, &body.raw, served)?;
        return Ok(true);
    }
    if rows.track.as_ref().map(|track| track.point_count) != stored_points(&engine.db, id)? {
        return Ok(false);
    }
    match part {
        Part::Body | Part::Original => Ok(false),
        Part::Track => {
            let Some(track) = &rows.track else {
                return Ok(false);
            };
            let TrackRead::Present(points) = TrackRead::from_blob(&track.track_data) else {
                return Ok(false);
            };
            if points.is_empty() {
                return Ok(false);
            }
            engine.restore_stored_track(id, &points, u8::try_from(track.elevation_source).ok())?;
            Ok(true)
        }
        Part::Series(kind) => {
            let Some(data) = rows
                .streams
                .iter()
                .find(|row| row.kind == *kind)
                .and_then(|row| codec::decode_series(&row.data))
            else {
                return Ok(false);
            };
            engine.restore_stored_series(
                id,
                &crate::net::types::StreamDto {
                    kind: kind.clone(),
                    data,
                    data2: None,
                    lists: None,
                },
            )
        }
    }
}

/// The third rung: let the damaged rows go when the source sends them again,
/// so the ride is owed its download. A track takes its series with it, since
/// they address its points; a series takes the ride's other series, since the
/// download fills a ride that holds none.
fn from_source(engine: &mut PersistentEngine, id: &str, part: &Part) -> rusqlite::Result<bool> {
    if let Part::Original = part {
        return Ok(false);
    }
    if let Part::Body = part {
        return engine.withdraw_body(id);
    }
    if !crate::persistence::streams::source_refills(&engine.db, id)? {
        return Ok(false);
    }
    match part {
        Part::Body => unreachable!("a body is withdrawn above"),
        Part::Track => engine.withdraw_track(id)?,
        Part::Series(_) => engine.withdraw_series(id)?,
        Part::Original => unreachable!("an original is downloaded, not withdrawn"),
    }
    Ok(true)
}

/// What the fourth rung for a kept original did.
enum Download {
    Done,
    /// The source does not serve it, or says it holds none.
    Gone,
    /// The download could not be made; the source may still hold the file.
    Unreachable,
}

/// The fourth rung for a kept original: download it again from its source.
/// `Gone` when the ride's source does not serve originals or refuses the
/// download, which is logged, and `Unreachable` when the download could not be
/// made at all, so the part stays owed.
fn downloaded_again(
    engine: &mut PersistentEngine,
    id: &str,
    source: &dyn OriginalSource,
    now: i64,
) -> rusqlite::Result<Download> {
    match redownload_original(&engine.db, id, source, now)? {
        Redownloaded::Downloaded => Ok(Download::Done),
        Redownloaded::Refused(reason) => {
            log::warn!("veloqrs: [repair] the original of {id} was not downloaded again: {reason}");
            Ok(Download::Gone)
        }
        Redownloaded::Unavailable(reason) => {
            log::warn!("veloqrs: [repair] the original of {id} could not be reached: {reason}");
            Ok(Download::Unreachable)
        }
        Redownloaded::Intact | Redownloaded::NotServed => Ok(Download::Gone),
    }
}

/// Work one owed part down the ladder, with the ride's rows from a fetched
/// pack when one was offered.
fn repair_one(
    engine: &mut PersistentEngine,
    id: &str,
    part: &Part,
    now: i64,
    offered: Option<&PackedCopy>,
    source: &dyn OriginalSource,
) -> rusqlite::Result<Repaired> {
    let outcome = if !part_repairs::fails_check(&engine.db, id, part)? {
        Repaired::Whole
    } else if from_original(engine, id, part)? {
        Repaired::FromOriginal
    } else if from_pack(engine, id, part, offered)? {
        Repaired::FromPack
    } else if from_source(engine, id, part)? {
        Repaired::FromSource
    } else {
        match matches!(part, Part::Original)
            .then(|| downloaded_again(engine, id, source, now))
            .transpose()?
        {
            Some(Download::Done) => Repaired::Redownloaded,
            Some(Download::Unreachable) => Repaired::Owed,
            Some(Download::Gone) | None => Repaired::Lost,
        }
    };
    match outcome {
        Repaired::Lost => {
            part_repairs::mark_lost(&engine.db, id, part, now)?;
            part_repairs::clear_stamp_of_absent(&engine.db, id, part)?;
        }
        Repaired::Owed => {}
        _ => part_repairs::settle(&engine.db, id, part)?,
    }
    Ok(outcome)
}

/// Fold one part's outcome into `pass`, logging a storage error.
fn tally(
    pass: &mut Pass,
    items: &mut Vec<RunItem>,
    id: &str,
    part: &Part,
    outcome: rusqlite::Result<Repaired>,
) {
    match outcome {
        Ok(outcome) => {
            pass.count(outcome);
            if let Some(origin) = outcome.origin() {
                items.push(part_item(outcome.role(), id, part, origin));
            }
        }
        Err(e) => {
            items.push(part_item(
                RunItemRole::Failed,
                id,
                part,
                Repaired::Owed.origin().unwrap_or_default(),
            ));
            log::warn!(
                "veloqrs: [repair] {} of {id} not repaired: {e}",
                part.token()
            );
            pass.handled += 1;
            pass.failed += 1;
        }
    }
}

fn part_item(role: RunItemRole, id: &str, part: &Part, origin: &str) -> RunItem {
    RunItem::new(role, RunItemKind::Activity, id)
        .with_detail(part.token())
        .with_reason(origin)
}

/// The sealed packs to fetch for the rides with a part owed a repair, marked
/// lost, or noted by a reader: the newest pack holding each, by the name a
/// carrier holds it under, newest month first. Empty when nothing is owed or
/// no pack holds an owed ride.
///
/// # Errors
///
/// Fails when the owed set or the library's record of its packs cannot be
/// read.
pub fn packs_owed_repair(conn: &Connection) -> Result<Vec<String>, String> {
    let rides = part_repairs::rides_owing(conn).map_err(|e| e.to_string())?;
    crate::persistence::seal::pack_restore::packs_holding(conn, &rides)
}

/// Work the owed and lost parts of every ride a fetched sealed pack holds down
/// the ladder, with the pack's rows offered, and record the run.
///
/// # Errors
///
/// Fails, writing nothing, when the bytes are not a pack this build reads or
/// the key does not authenticate them.
pub fn repair_from_pack(
    engine: &mut PersistentEngine,
    bytes: &[u8],
    dek: &Dek,
) -> Result<Pass, String> {
    repair_from_pack_with(engine, bytes, dek, &Live)
}

pub(crate) fn repair_from_pack_with(
    engine: &mut PersistentEngine,
    bytes: &[u8],
    dek: &Dek,
    source: &dyn OriginalSource,
) -> Result<Pass, String> {
    let started_at = crate::persistence::attempts::now_ms();
    let rides = crate::persistence::seal::pack_restore::packed_rides(bytes, dek)?;
    let now = chrono::Utc::now().timestamp();
    if let Err(e) = part_repairs::take_notes(&engine.db, now) {
        log::warn!("veloqrs: [repair] the noted parts were not written: {e}");
    }
    let mut pass = Pass::default();
    let mut items = Vec::new();
    for (id, rows) in &rides {
        let parts = part_repairs::parts_of(&engine.db, id).map_err(|e| e.to_string())?;
        for part in &parts {
            let outcome = repair_one(engine, id, part, now, Some(rows), source);
            tally(&mut pass, &mut items, id, part, outcome);
        }
    }
    finish(&engine.db, &pass, &items, started_at);
    Ok(pass)
}

/// Parts per engine hold, so a library with many owed does not hold the
/// engine for the whole pass.
const BATCH: usize = 25;

/// Bodies given their check per engine hold.
const FILL_BATCH: usize = 200;

/// One batch's work and where the next starts.
struct Batch {
    pass: Pass,
    items: Vec<RunItem>,
    /// The last part looked at, the cursor of the next batch. `None` when
    /// nothing was after the cursor.
    last: Option<(String, Part)>,
    /// Parts newly written into the owed set from the readers' notes.
    noted: usize,
}

/// Write the notes taken since the last batch, then work the owed parts after
/// `after`, at most `limit`.
fn repair_batch(
    engine: &mut PersistentEngine,
    after: Option<&(String, Part)>,
    limit: usize,
    source: &dyn OriginalSource,
) -> Batch {
    let now = chrono::Utc::now().timestamp();
    if let Err(e) = part_repairs::settle_mended_losses(&engine.db) {
        log::warn!("veloqrs: [repair] the mended parts were not settled: {e}");
    }
    let noted = part_repairs::take_notes(&engine.db, now).unwrap_or_else(|e| {
        log::warn!("veloqrs: [repair] the noted parts were not written: {e}");
        0
    });
    let owed = part_repairs::owed_after(&engine.db, after, limit).unwrap_or_else(|e| {
        log::warn!("veloqrs: [repair] the owed parts were not listed: {e}");
        Vec::new()
    });
    let mut pass = Pass::default();
    let mut items = Vec::new();
    for (id, part) in &owed {
        let outcome = repair_one(engine, id, part, now, None, source);
        tally(&mut pass, &mut items, id, part, outcome);
    }
    Batch {
        pass,
        items,
        last: owed.last().cloned(),
        noted,
    }
}

/// Walks the owed set in batches. A part noted behind the cursor while the
/// walk ran sends it round once more from the start; a part that failed is
/// not, so a storage error that persists cannot keep it walking.
#[derive(Default)]
struct Walk {
    total: Pass,
    items: Vec<RunItem>,
    after: Option<(String, Part)>,
    noted_behind: bool,
}

impl Walk {
    /// Fold in a batch; false once the walk is done.
    fn next(&mut self, batch: Batch) -> bool {
        self.total.add(batch.pass);
        self.items.extend(batch.items);
        if self.after.is_some() && batch.noted > 0 {
            self.noted_behind = true;
        }
        match batch.last {
            Some(last) => {
                self.after = Some(last);
                true
            }
            None if self.noted_behind => {
                self.after = None;
                self.noted_behind = false;
                true
            }
            None => false,
        }
    }
}

/// Record the run, when it looked at anything.
pub(crate) fn finish(conn: &Connection, pass: &Pass, items: &[RunItem], started_at: i64) {
    if pass.handled > 0 || pass.stopped {
        record_job_run_items(
            conn,
            &pass.run(crate::persistence::attempts::now_ms()),
            Some(started_at),
            items,
        );
    }
}

/// Every batch from the start under one hold of the engine, and its run row.
#[cfg(test)]
pub(crate) fn repair_all(engine: &mut PersistentEngine, limit: usize) -> Pass {
    repair_all_from(engine, limit, &NoSource)
}

/// [`repair_all`] with `source` serving the originals.
#[cfg(test)]
pub(crate) fn repair_all_from(
    engine: &mut PersistentEngine,
    limit: usize,
    source: &dyn OriginalSource,
) -> Pass {
    let started_at = crate::persistence::attempts::now_ms();
    let mut walk = Walk::default();
    while walk.next(repair_batch(engine, walk.after.as_ref(), limit, source)) {}
    finish(&engine.db, &walk.total, &walk.items, started_at);
    walk.total
}

/// A source that serves nothing.
#[cfg(test)]
struct NoSource;

#[cfg(test)]
impl OriginalSource for NoSource {
    fn original(&self, _garmin_id: i64) -> Result<Option<Vec<u8>>, String> {
        Err("no source".into())
    }
}

static RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whether a repair pass is working the owed parts now.
pub(crate) fn running() -> bool {
    RUNNING.load(std::sync::atomic::Ordering::SeqCst)
}

/// The athlete asked the running pass to stop at its next batch.
static CANCEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Ask the running pass to stop after the batch in hand. Answers whether one
/// was running; a pass that starts later is not stopped by it.
pub(crate) fn cancel() -> bool {
    let running = running();
    if running {
        CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    running
}

fn cancelled() -> bool {
    CANCEL.load(std::sync::atomic::Ordering::SeqCst)
}

/// The install the app has started its owed work on, `u64::MAX` before it
/// has. A reader's note starts the pass only on that install, so a library
/// opened for anything short of the app's own start, a test's or a scratch
/// one, never has a pass run under it by a read.
static ARMED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(u64::MAX);

/// Work the owed parts on a thread of its own, a batch at a time, and let a
/// reader's note start it from now on. An empty set with no notes waiting
/// costs one query and no thread, so it is safe to ask at every open.
pub fn start_pass() -> crate::persistence::start::FfiStartOutcome {
    ARMED.store(
        crate::persistence::engine_install(),
        std::sync::atomic::Ordering::SeqCst,
    );
    spawn_pass()
}

fn spawn_pass() -> crate::persistence::start::FfiStartOutcome {
    use crate::persistence::start::FfiStartOutcome;
    let owed = crate::error::with_reader(|conn| {
        Ok::<_, rusqlite::Error>(
            part_repairs::owed_count(conn)? > 0
                || part_repairs::has_notes(conn)
                || crate::persistence::body_check::any_unchecked(conn)?,
        )
    });
    match owed {
        Ok(Ok(false)) => return FfiStartOutcome::NotOwed,
        Ok(Ok(true)) => {}
        _ => return FfiStartOutcome::NotReady,
    }
    let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) else {
        return FfiStartOutcome::Busy;
    };
    CANCEL.store(false, std::sync::atomic::Ordering::SeqCst);
    let install = crate::persistence::engine_install();
    crate::threads::spawn_named("veloq-repair", move || {
        let _mark = crate::persistence::job_now::begin(
            crate::persistence::job_runs::BackgroundJob::PartRepair,
        );
        let started_at = crate::persistence::attempts::now_ms();
        let mut walk = Walk::default();
        while let Some(Ok(filled)) =
            crate::persistence::with_persistent_engine_for(install, |engine| {
                crate::persistence::body_check::fill_unchecked(&engine.db, FILL_BATCH)
            })
        {
            if filled < FILL_BATCH || cancelled() {
                break;
            }
            crate::persistence::yield_to_waiters();
        }
        while let Some(batch) = crate::persistence::with_persistent_engine_for(install, |engine| {
            repair_batch(engine, walk.after.as_ref(), BATCH, &Live)
        }) {
            if !walk.next(batch) {
                break;
            }
            if cancelled() {
                walk.total.stopped = true;
                break;
            }
            crate::persistence::yield_to_waiters();
        }
        crate::persistence::with_persistent_engine_for(install, |engine| {
            finish(&engine.db, &walk.total, &walk.items, started_at);
        });
        if walk.total.repaired() {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
        // Released here and not at the end: the follow-up below claims it again.
        drop(slot);
        // A note taken after the last batch wrote its notes found the pass
        // running and started nothing, so it is picked up here.
        let noted = crate::error::with_reader(|conn| {
            Ok::<_, rusqlite::Error>(part_repairs::has_notes(conn))
        });
        if matches!(noted, Ok(Ok(true)))
            && !walk.total.stopped
            && crate::persistence::engine_install() == install
        {
            spawn_pass();
        }
    });
    FfiStartOutcome::Started
}

/// A reader has just noted a part: work it off the reader's thread, once the
/// app has started its owed work on this library.
pub(crate) fn start_after_note() {
    if ARMED.load(std::sync::atomic::Ordering::SeqCst) == crate::persistence::engine_install() {
        spawn_pass();
    }
}

#[cfg(test)]
#[path = "repair/tests.rs"]
mod tests;
