//! Background section detection and application.

#[cfg(test)]
use crate::GpsPoint;
use crate::observer::Announcement;
use crate::persistence::codec;
use crate::persistence::schema_info;
use crate::{FrequentSection, SectionEvidenceCache};

mod evidence;
pub use evidence::*;

/// How often a running fold checkpoints its progress at most; the last
/// cluster always does.
const CHECKPOINT_EVERY: std::time::Duration = std::time::Duration::from_secs(2);

/// Whether this fold step has earned a checkpoint.
///
/// A checkpoint at 1,000 activities encodes about 13 MB in about 60 ms, and
/// the blob grows faster than per activity. What it records is the clusters
/// that are cut, so between two of them the bytes are the same and the clock
/// alone earns nothing: `done` has to have advanced. The last cluster
/// always earns one in a run that has lasted `CHECKPOINT_EVERY`, because it is
/// the one a killed run most wants to resume from. A shorter run owes none:
/// the final apply is about to write the same row, and a checkpoint taken
/// first writes it twice and moves the data the prepared replay was checked
/// against.
fn checkpoint_due(
    done: usize,
    total: usize,
    last_done: usize,
    since_last: std::time::Duration,
    run_elapsed: std::time::Duration,
) -> bool {
    if done <= last_done {
        return false;
    }
    if done >= total {
        return run_elapsed >= CHECKPOINT_EVERY;
    }
    since_last >= CHECKPOINT_EVERY
}
use rusqlite::{Connection, Result as SqlResult, params};
use std::collections::{HashMap, HashSet};
use std::ops::ControlFlow;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
#[cfg(test)]
use tracematch::{Bounds, RouteSignature};
use tracematch::{MatchConfig, RouteGroup};

use super::super::job_runs::{record_job_mark, record_keyed_job_run};
use super::super::regroup::{GroupSave, HeldCatalogue, recompute_and_save_groups};
#[cfg(test)]
use super::super::regroup::{pause_next_group_write, save_groups_to_db};
#[cfg(test)]
use super::super::route_identity::{RouteIdentity, read_group_generation};
use super::super::routes::load_groups_from_db;
use super::super::{
    CacheUpdate, CheckpointSlot, PersistentEngine, SectionDetectionHandle, SectionDetectionProgress,
};
use super::identity::{IdentityReplaySnapshot, ReplayApplied, SectionReplay};
use super::track_pool::CorruptTrack;

/// Share of unreadable rows above which a pool is treated as a read-path
/// failure rather than isolated row rot. Above the ceiling the detect is
/// abandoned and the catalogue is left as it stands, because a catalogue cut
/// over a fraction of the library is wrong rather than incomplete.
const MAX_CORRUPT_POOL_FRACTION: f64 = 0.10;

/// Fewest unreadable rows that can abandon a run. The fraction alone makes a
/// small library a cliff, where one bad blob in nine gives up on detection
/// permanently. A read-path failure takes the whole store with it and clears
/// both bars, so the floor costs nothing against the shape worth catching.
const MIN_CORRUPT_TO_ABANDON: usize = 8;

/// Detection worker threads spawned since process start. The single-flight
/// gates are the only thing keeping this to one live worker at a time, and a
/// count is the only way a test can see a worker that was spawned and then
/// orphaned by a losing start.
static DETECTION_WORKERS_STARTED: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);

/// Total detection worker threads spawned since process start.
pub fn detection_workers_started() -> u64 {
    DETECTION_WORKERS_STARTED.load(std::sync::atomic::Ordering::SeqCst)
}

/// Seconds an abandoned pool stays abandoned while its activity ids are
/// unchanged. The abort returns before `save_processed_activity_ids`, so
/// without a window every sync reloads and re-decodes the whole store to reach
/// the same verdict. Any new or removed activity changes the digest and
/// retries at once, so a repaired library is never held off by the window.
const ABANDON_RETRY_SECONDS: i64 = 6 * 3600;

/// The phase a run that was asked to stop leaves behind.
///
/// The poll reads the channel as gone for a cancel and for a worker that died,
/// and the two are not the same thing to report. This is what tells them apart,
/// and it is already the state a progress reader watches.
pub const PHASE_CANCELLED: &str = "cancelled";

/// `schema_info` key holding the pool an abandoned run gave up on.
const ABANDONED_POOL_KEY: &str = "detection_abandoned_pool";

/// Number of ids named individually in a log line or a durable record.
const CORRUPT_ID_LOG_CAP: usize = 20;

/// Whether a pool with this many unreadable rows may still be cut over. Both
/// bars must be cleared to abandon: enough unreadable rows to rule out
/// isolated rot, and enough of the store to rule out a catalogue worth cutting.
pub(crate) fn pool_is_usable(readable: usize, corrupt: usize) -> bool {
    let total = readable + corrupt;
    if total == 0 || corrupt < MIN_CORRUPT_TO_ABANDON {
        return true;
    }
    (corrupt as f64) / (total as f64) <= MAX_CORRUPT_POOL_FRACTION
}

/// Whether an empty pool may be applied as the catalogue. `narrowed` and
/// `held_back` pools read no rows by design, so they keep their answer.
/// `corrupt_read` is the unreadable rows the load itself returned, and
/// `rows_counted` is the table's row count read afterwards, `None` when that
/// read failed. An empty pool that read an unreadable row is never verified,
/// whatever the table holds once a repair has withdrawn it. The count only
/// checks rows the load never returned.
pub(crate) fn empty_pool_verified(
    narrowed: bool,
    held_back: bool,
    corrupt_read: usize,
    rows_counted: Option<i64>,
    readable: usize,
) -> bool {
    if narrowed || held_back {
        return true;
    }
    if corrupt_read > 0 {
        return false;
    }
    rows_counted.is_some_and(|rows| rows >= 0 && rows as usize == readable)
}

/// FNV-1a over the sorted activity ids. Fixed by its own arithmetic rather
/// than by the standard library, so the stored digest still names the same
/// pool after a toolchain change.
fn pool_digest(activity_ids: &[String]) -> u64 {
    let mut sorted: Vec<&str> = activity_ids.iter().map(|s| s.as_str()).collect();
    sorted.sort_unstable();
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mix = |byte: u8, hash: &mut u64| {
        *hash ^= byte as u64;
        *hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    };
    for id in sorted {
        for byte in id.as_bytes() {
            mix(*byte, &mut hash);
        }
        mix(0xff, &mut hash);
    }
    hash
}

/// The tracks the fold has to be given, or None to load the whole library.
///
/// None is the honest answer in three cases, and each of them is the safe one:
/// a cold cache, where every id is new and the plan is the pool anyway; a new
/// id whose metadata carries no bounds, where nothing can be routed for it; and
/// a plan that saves nothing, where narrowing costs a branch and buys a track.
///
/// The bucket key mirrors the fold's own: one pooled bucket under
/// `pool_sports`, which is the default, and the activity's own sport otherwise.
/// A sport the cache has never seen answers with no clusters, which is right:
/// its first activity routes into a cluster that does not exist yet.
fn plan_pool(
    activity_ids: &[String],
    folded: &HashSet<String>,
    cache: &SectionEvidenceCache,
    metadata: &HashMap<String, super::super::ActivityMetadata>,
    config: &tracematch::SectionConfig,
) -> Option<Vec<String>> {
    let new_ids: Vec<&String> = activity_ids
        .iter()
        .filter(|id| !folded.contains(*id))
        .collect();
    if new_ids.is_empty() || new_ids.len() == activity_ids.len() {
        return None;
    }

    // Grouped by bucket so each bucket's footprints are read once.
    type Footprints = HashMap<String, Vec<(String, (f64, f64, f64, f64))>>;
    let mut by_bucket: Footprints = HashMap::new();
    for id in new_ids {
        let m = metadata.get(id)?;
        let bucket = if config.pool_sports {
            tracematch::sections::POOLED_SPORT.to_string()
        } else {
            m.sport_type.clone()
        };
        by_bucket.entry(bucket).or_default().push((
            id.clone(),
            (
                m.bounds.min_lat,
                m.bounds.max_lat,
                m.bounds.min_lng,
                m.bounds.max_lng,
            ),
        ));
    }

    let mut wanted: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    for (bucket, new) in &by_bucket {
        wanted.extend(tracematch::sections::pool_for_fold(
            &cache.cluster_footprints(bucket),
            new,
        ));
    }

    // The plan can name an id the pool does not carry, from a cluster whose
    // member was deleted since it was folded. The load is keyed on the pool, so
    // the intersection is what can actually be read, and the order is the
    // pool's own, which the detector is given deterministically.
    let planned: Vec<String> = activity_ids
        .iter()
        .filter(|id| wanted.contains(*id))
        .cloned()
        .collect();
    (planned.len() < activity_ids.len()).then_some(planned)
}

/// True when this exact pool was abandoned recently enough that loading it
/// again can only reach the same verdict.
fn abandon_window_active(conn: &Connection, activity_ids: &[String]) -> bool {
    let stored: Option<String> = schema_info::get(conn, ABANDONED_POOL_KEY).ok().flatten();
    let Some(stored) = stored else {
        return false;
    };
    let Ok(record) = serde_json::from_str::<serde_json::Value>(&stored) else {
        return false;
    };
    let digest = record["pool_digest"].as_str().unwrap_or_default();
    let at = record["abandoned_at"].as_i64().unwrap_or(0);
    let age = chrono::Utc::now().timestamp() - at;
    digest == format!("{:016x}", pool_digest(activity_ids))
        && (0..ABANDON_RETRY_SECONDS).contains(&age)
}

/// Name the pool an abandoned run gave up on, so the next sync can tell it has
/// already been decoded and rejected.
fn record_abandoned_pool(conn: &Connection, install: u64, activity_ids: &[String]) {
    let value = serde_json::json!({
        "abandoned_at": chrono::Utc::now().timestamp(),
        "pool_digest": format!("{:016x}", pool_digest(activity_ids)),
        "pool_size": activity_ids.len(),
    })
    .to_string();
    if let Err(e) = worker_write(conn, install, || {
        schema_info::set(conn, ABANDONED_POOL_KEY, &value)?;
        Ok(())
    }) {
        log::error!("veloqrs: [pool integrity] abandon record failed: {}", e);
    }
}

/// Drop the abandon record once a pool is usable again.
fn clear_abandoned_pool(conn: &Connection, install: u64) {
    let _ = worker_write(conn, install, || {
        schema_info::delete(conn, ABANDONED_POOL_KEY)?;
        Ok(())
    });
}

/// Name every excluded track and its reason, capped so a corpus-wide read
/// failure cannot flood the log.
pub(crate) fn log_corrupt_tracks(context: &str, readable: usize, corrupt: &[CorruptTrack]) {
    if corrupt.is_empty() {
        return;
    }
    log::error!(
        "veloqrs: [{}] {} of {} stored tracks are unreadable and excluded from the pool",
        context,
        corrupt.len(),
        readable + corrupt.len()
    );
    for track in corrupt.iter().take(CORRUPT_ID_LOG_CAP) {
        log::error!(
            "veloqrs: [{}] activity {} unreadable: {}",
            context,
            track.activity_id,
            track.reason
        );
    }
    if corrupt.len() > CORRUPT_ID_LOG_CAP {
        log::error!(
            "veloqrs: [{}] {} further unreadable tracks not listed",
            context,
            corrupt.len() - CORRUPT_ID_LOG_CAP
        );
    }
}

/// The worker's regroup. A self-applying run has the engine adopt what it
/// committed straight away, not at the apply, and the engine lock does that as
/// this run takes it. A run that is cancelled, finds its pool unusable or fails
/// its section save never reloads groups at the apply, and the next foreground
/// regroup would otherwise remap against the catalogue this run replaced. It then mints an id already committed to other members and
/// carries the name saved on it there.
///
/// A run its caller applies leaves the adopt to that caller, which may be
/// waiting for the result with the engine lock held.
fn regroup_on_worker(
    conn: &Connection,
    install: u64,
    match_config: &MatchConfig,
    held: &HeldCatalogue<'_>,
    apply_on: ApplyOn,
) -> (Vec<RouteGroup>, GroupSave) {
    let (groups, save) = recompute_and_save_groups(conn, install, match_config, held);
    if save == GroupSave::Committed && apply_on == ApplyOn::Worker {
        super::super::with_persistent_engine_for(
            install,
            PersistentEngine::follow_committed_groups,
        );
    }
    (groups, save)
}

pub(crate) fn worker_write(
    conn: &Connection,
    install: u64,
    write: impl FnOnce() -> SqlResult<()>,
) -> SqlResult<()> {
    use super::super::guarded_write::{Guarded, Refused, guarded_txn};
    let moved = || super::super::engine_install() != install;
    match guarded_txn(conn, &moved, write) {
        Ok(()) => Ok(()),
        Err(Guarded::Refused(Refused::Suspended)) => Err(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_INTERRUPT),
            Some("the engine is suspended".to_string()),
        )),
        Err(Guarded::Refused(Refused::Moved)) => Err(rusqlite::Error::InvalidQuery),
        Err(Guarded::Sql(error) | Guarded::Failed(error)) => Err(error),
    }
}

#[cfg(test)]
#[path = "tests/route_name_mint.rs"]
mod route_name_mint_tests;

#[cfg(test)]
#[path = "tests/memory_engine_refusal.rs"]
mod memory_engine_refusal_tests;

#[cfg(test)]
#[path = "tests/worker_regroup.rs"]
mod worker_regroup_tests;

#[cfg(test)]
#[path = "tests/worker_match_rows.rs"]
mod worker_match_rows_tests;

#[cfg(test)]
#[path = "tests/representative_choice.rs"]
mod representative_choice_tests;

/// Phase reported by a handle that was refused because detection is
/// suspended. It is not one of the weighted run phases, so `get_percent`
/// reports the unknown-phase 50 rather than pretending to progress.
pub const DETECTION_PHASE_SUSPENDED: &str = "suspended";

/// Phase reported by a handle that was refused because the detector cutover
/// is still owed. Distinct from [`DETECTION_PHASE_SUSPENDED`] so the sections
/// page can say which of the two is holding detection, and weighted the same
/// way: neither is a run phase.
pub const DETECTION_PHASE_CUTOVER_OWED: &str = "cutover_owed";

/// Phase reported by a handle that was refused because the athlete has turned
/// section detection off. Distinct from the other two refusals: this one is a
/// choice, not a wait, so nothing should tell the athlete detection is paused.
pub const DETECTION_PHASE_DISABLED: &str = "disabled";

/// Phase reported by a handle refused because the engine is a memory
/// database, whose worker would open an empty second one.
pub const DETECTION_PHASE_MEMORY_ENGINE: &str = "memory_engine";

/// Whether a handle came back refused rather than running. A refused handle
/// has no worker behind it, so installing it in the shared slot would occupy
/// the slot with a run that never happened.
pub fn detection_was_refused(handle: &SectionDetectionHandle) -> bool {
    detection_refusal(handle).is_some()
}

/// Why the funnel refused, or none when the run is real.
///
/// The funnel already knows which of its three gates said no, and every caller
/// but this one threw that away: a library with route matching switched off
/// refused with the same word as one waiting out an elevation pass. The two
/// end differently and only one of them ever ends on its own.
pub fn detection_refusal(handle: &SectionDetectionHandle) -> Option<DetectionRefusal> {
    match handle.get_progress().0.as_str() {
        DETECTION_PHASE_DISABLED => Some(DetectionRefusal::SwitchedOff),
        DETECTION_PHASE_SUSPENDED => Some(DetectionRefusal::Suspended),
        DETECTION_PHASE_CUTOVER_OWED => Some(DetectionRefusal::CutoverOwed),
        DETECTION_PHASE_MEMORY_ENGINE => Some(DetectionRefusal::MemoryEngine),
        _ => None,
    }
}

/// Which gate the funnel refused at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DetectionRefusal {
    /// The athlete has route matching switched off. Waiting never lifts it.
    SwitchedOff,
    /// An elevation backfill holds the engine for the length of its pass.
    Suspended,
    /// The detector cutover has not run yet, and every detect waits for it.
    CutoverOwed,
    /// A write of the settings rows failed, so nothing was saved or changed.
    NotSaved,
    /// The engine is a memory database, which the worker could not open a
    /// second connection on.
    MemoryEngine,
}

/// Which thread applies a finished run.
///
/// The apply is a hot save plus an indicator recompute, hundreds of
/// milliseconds on a real library. A run that is polled from JavaScript
/// applies on its own worker, so the 500 ms tick that happens to observe
/// completion finds the sections already saved. A run whose caller blocks on
/// the result applies on that caller, which is the only thread that knows
/// which engine the result belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ApplyOn {
    Worker,
    Caller,
}

/// Apply a finished run on the thread that produced it, so the poll that
/// observes completion has no write to do on the thread that called it.
///
/// Two takes of the engine lock, the same split the poll used: a read queued
/// behind the hot save sees the new sections while the indicator recompute
/// runs on the second take.
///
/// False means the run is lost, because there is no engine to apply into, the
/// engine open is not the one the run started against, or the save failed. The result went into the attempt, so the poll behind this
/// reports the failure rather than saving the empty message that follows.
fn apply_on_worker(
    install: u64,
    sections: Vec<FrequentSection>,
    update: Option<CacheUpdate>,
    activity_ids: &[String],
    progress: &SectionDetectionProgress,
    regroup_owed: Option<bool>,
    groups_epoch_at_spawn: u64,
) -> bool {
    settle_on_worker(
        install,
        Some((sections, update)),
        activity_ids,
        progress,
        regroup_owed,
        groups_epoch_at_spawn,
    )
}

/// `apply_on_worker` for a detect with nothing new, which steps the debounce
/// zero times: the catalogue and the registry are left as they are and only
/// the processed ids are saved.
fn settle_idle_on_worker(
    install: u64,
    activity_ids: &[String],
    progress: &SectionDetectionProgress,
    groups_epoch_at_spawn: u64,
) -> bool {
    settle_on_worker(
        install,
        None,
        activity_ids,
        progress,
        Some(false),
        groups_epoch_at_spawn,
    )
}

/// The worker's settle, applying `batch` when there is one. `regroup_owed` is
/// `None` when the run left the grouping to a regroup already in flight.
fn settle_on_worker(
    install: u64,
    batch: Option<(Vec<FrequentSection>, Option<CacheUpdate>)>,
    activity_ids: &[String],
    progress: &SectionDetectionProgress,
    regroup_owed: Option<bool>,
    groups_epoch_at_spawn: u64,
) -> bool {
    // Before the encode and the replay: a checkpoint written after the replay
    // was prepared moves the data it was checked against, so it would be
    // refused its own replay. A checkpoint write that already holds the lock
    // finishes first and the final row replaces it, and one that arrives after
    // sees the seal and writes nothing.
    progress.seal_checkpoints();
    // Off the lock: a 1,000-activity cache is about 13 MB to encode and every
    // reader used to wait it out inside the apply.
    let batch = batch.map(|(sections, update)| {
        let encoded = encode_cache_for_apply(update.as_ref());
        let prepared = replay_off_lock(install, &sections, update.as_ref());
        (sections, update, encoded, prepared)
    });
    // The run's key, and what the worker measured of it. A run that applies
    // writes its history row in the transaction that writes its changes; an
    // idle one writes it on its own below.
    let run = DetectionRun {
        key: super::super::job_runs::RunKey::mint(),
        handled: activity_ids.len().try_into().unwrap_or(u32::MAX),
        unreadable: progress.pool().1,
        started_at: Some(progress.started_at),
    };
    // Stamped with the install the run started against. A cancel is
    // cooperative, so a worker past its last check still arrives here after a
    // restore, and the catalogue it computed from the old library would
    // otherwise be written into the new one. The save leaves the ranking
    // owed, so the lock's release ranks the catalogue on a connection of its
    // own before the finalize below takes the lock again.
    let saved = super::super::with_persistent_engine_for(install, |e| {
        let applied = batch.is_some();
        match batch {
            None => {}
            Some((sections, update, encoded, prepared)) => {
                let replay = prepared.and_then(|prepared| {
                    if prepared.is_current(e) {
                        REPLAYS_ADOPTED.fetch_add(1, Ordering::Relaxed);
                        Some((prepared.identity, prepared.applied))
                    } else {
                        REPLAYS_DISCARDED.fetch_add(1, Ordering::Relaxed);
                        log::info!(
                            "veloqrs: [SectionDetection] prepared replay discarded, \
                             replayed again under the lock"
                        );
                        None
                    }
                });
                if let Err(err) = e.apply_sections_save_with_cache_row_prepared(
                    sections,
                    update,
                    encoded,
                    replay,
                    Some(&run),
                ) {
                    log::error!(
                        "veloqrs: [SectionDetection] apply_sections_save failed on the worker: {}",
                        err
                    );
                    return false;
                }
            }
        }
        if let Err(err) = e.save_processed_activity_ids(activity_ids) {
            // Non-fatal: the sections WERE saved above. The consequence is
            // that the next sync re-detects these activities, which is wasted
            // work rather than data loss.
            log::warn!(
                "veloqrs: [SectionDetection] apply partially succeeded on the worker - \
                 sections saved but save_processed_activity_ids failed ({} ids): {}. \
                 Next sync will re-process these activities.",
                activity_ids.len(),
                err
            );
        }
        if !applied {
            record_applied_run(
                &e.db,
                run.handled,
                &super::identity::SectionChangeCounts::default(),
                run.unreadable,
                progress.started_at,
                true,
            );
        }
        true
    });

    if saved != Some(true) {
        if saved.is_none() {
            log::error!(
                "veloqrs: [SectionDetection] No engine of this run's own to apply into, \
                 the run is lost"
            );
        }
        return false;
    }

    // The write lock is released above before the finalize tail so any queued
    // reads see the saved sections during the indicator recompute.
    let path = super::super::with_persistent_engine_for(install, |e| {
        e.apply_sections_finalize_with_progress(Some(progress));
        // Reload groups from DB in case this thread recomputed and saved them.
        // A regroup refused over a newer write, or a store made while the run
        // was in flight, is still owed, so the flag survives the reload. A run
        // that found another regroup in flight decided nothing about the
        // grouping: that regroup settles the flag when it swaps, and setting
        // it here, after that swap, would leave it owed with nothing to
        // answer it.
        match regroup_owed {
            Some(owed) => e.adopt_run_groups(owed, groups_epoch_at_spawn),
            None => e.follow_committed_groups(),
        }
        e.db.path().map(str::to_owned)
    })
    .flatten();
    // The run moved the catalogue, so the retired map's ground pairs are
    // measured here, still off the JS thread, before any screen asks.
    if let Some(path) = path {
        super::retired_map::level_now(install, &path);
    }
    true
}

/// Prepared replays the apply adopted and replays it refused and ran again
/// under the lock, since process start. A refusal is the whole replay run a
/// second time while the engine is held, so the pair is the figure that says
/// whether preparing it off the lock pays.
static REPLAYS_ADOPTED: AtomicU64 = AtomicU64::new(0);
static REPLAYS_DISCARDED: AtomicU64 = AtomicU64::new(0);

/// `(adopted, discarded)` prepared replays since process start.
pub(crate) fn replay_outcomes() -> (u64, u64) {
    (
        REPLAYS_ADOPTED.load(Ordering::Relaxed),
        REPLAYS_DISCARDED.load(Ordering::Relaxed),
    )
}

/// What a replay prepared off the lock was checked against: the engine
/// connection's own write count, which moves on every row any statement on it
/// changes and on no read, and `data_version`, which moves when another
/// connection commits. Together they cover every write to a replay input,
/// whichever helper made it, where a counter of lock visits moved on reads too
/// and discarded a replay no write had touched.
pub(crate) struct PreparedReplay {
    generation: u64,
    data_version: i64,
    identity: super::identity::SectionIdentity,
    applied: ReplayApplied,
}

impl PreparedReplay {
    /// Whether nothing a replay reads has been written since it was prepared.
    pub(crate) fn is_current(&self, engine: &PersistentEngine) -> bool {
        let version = engine
            .db
            .query_row("PRAGMA data_version", [], |row| row.get::<_, i64>(0));
        engine.db.total_changes() == self.generation && version.ok() == Some(self.data_version)
    }
}

pub(crate) fn replay_off_lock(
    install: u64,
    sections: &[FrequentSection],
    update: Option<&CacheUpdate>,
) -> Option<PreparedReplay> {
    let (snapshot, path, generation, data_version) =
        super::super::with_persistent_engine_for(install, |engine| {
            let path = engine.db.path()?.to_owned();
            let data_version = engine
                .db
                .query_row("PRAGMA data_version", [], |row| row.get::<_, i64>(0))
                .ok()?;
            let pool = update.map(|u| &u.pool);
            engine.identity_restore_if_owed();
            let snapshot = match IdentityReplaySnapshot::capture(engine, pool) {
                Ok(snapshot) => snapshot,
                Err(error) => {
                    log::warn!("veloqrs: [detection] replay snapshot unreadable: {error}");
                    return None;
                }
            };
            Some((snapshot, path, engine.db.total_changes(), data_version))
        })
        .flatten()?;
    // Held across the whole replay: the connection below keeps a read mark on
    // the library until it closes, which a suspension has to wait for. The hold
    // is declared first so the connection drops before it.
    let _read = super::super::suspension::begin_read()?;
    let conn = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    if let Err(error) = conn.busy_timeout(std::time::Duration::from_secs(5)) {
        log::warn!("veloqrs: [detection] replay connection unavailable: {error}");
        return None;
    }
    let boundaries = update.map_or(&[][..], |cache| cache.boundaries.as_slice());
    let (identity, applied) =
        snapshot.replay(&conn, SectionReplay::whole(sections.to_vec()), boundaries);
    Some(PreparedReplay {
        generation,
        data_version,
        identity,
        applied,
    })
}

/// Record that the run which started against `install` ended without applying,
/// so the last-run line shows the failure rather than the success before it.
/// `handled` and `failed` are the pool the run loaded and its unreadable rows,
/// zero for a run that returned before loading one.
pub(crate) fn record_failed_run(
    install: u64,
    started_at: Option<i64>,
    handled: u32,
    failed: u32,
    stopped: Option<Option<u32>>,
) {
    super::super::with_persistent_engine_for(install, |e| match stopped {
        Some(left) => record_stopped_run_in(&e.db, started_at, handled, failed, left),
        None => record_failed_run_in(&e.db, started_at, handled, failed),
    });
}

/// The run row of a detection the athlete stopped, which applied nothing: it
/// ended stopped, with the clusters it left undone when they are known.
pub(crate) fn record_stopped_run_in(
    conn: &Connection,
    started_at: Option<i64>,
    handled: u32,
    failed: u32,
    left: Option<u32>,
) {
    use super::super::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_job_run};
    record_job_run(
        conn,
        &JobRun {
            job: BackgroundJob::Detection,
            finished_at: crate::WholeNumber(super::super::attempts::now_ms()),
            outcome: RunOutcome::Stopped,
            handled,
            added: 0,
            changed: 0,
            retired: 0,
            failed,
            ended_because: Some(FfiRunEnd::Stopped),
            left,
        },
        started_at,
    );
}

/// [`record_failed_run`] on `conn`.
pub(crate) fn record_failed_run_in(
    conn: &Connection,
    started_at: Option<i64>,
    handled: u32,
    failed: u32,
) {
    use super::super::job_failures::FfiJobFailureReason;
    use super::super::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_job_run};
    record_job_run(
        conn,
        &JobRun {
            job: BackgroundJob::Detection,
            finished_at: crate::WholeNumber(super::super::attempts::now_ms()),
            outcome: RunOutcome::Failed,
            handled,
            added: 0,
            changed: 0,
            retired: 0,
            failed,
            ended_because: Some(FfiRunEnd::error(FfiJobFailureReason::Other)),
            left: None,
        },
        started_at,
    );
}

/// Record the run that applied its sections: `handled` activities, the
/// section changes it made and the activities whose tracks did not read,
/// which a later run tries again. An `idle` run found nothing new, so it
/// leaves its last-run mark and no history row.
pub(crate) fn record_applied_run(
    conn: &Connection,
    handled: u32,
    counts: &super::identity::SectionChangeCounts,
    unreadable: u32,
    started_at: i64,
    idle: bool,
) {
    let run = DetectionRun {
        key: super::super::job_runs::RunKey::mint(),
        handled,
        unreadable,
        started_at: Some(started_at),
    };
    if idle {
        record_job_mark(conn, &run.job_run(counts));
    } else {
        record_keyed_job_run(conn, &run.job_run(counts), run.started_at, &run.key);
    }
}

/// A detection run whose catalogue save writes its history row: its key and
/// what the caller measured of it. The section changes it made are counted
/// from the save's own events, so the row and the changes cannot disagree.
pub(crate) struct DetectionRun {
    pub(crate) key: super::super::job_runs::RunKey,
    /// The activities the run took on.
    pub(crate) handled: u32,
    /// The activities whose tracks did not read, which a later run retries.
    pub(crate) unreadable: u32,
    /// When the run started, in epoch milliseconds.
    pub(crate) started_at: Option<i64>,
}

impl DetectionRun {
    /// A detect applied in one call, which measures nothing of its pool: it
    /// starts now and handles what its save counts.
    pub(crate) fn applied_now() -> Self {
        Self {
            key: super::super::job_runs::RunKey::mint(),
            handled: 0,
            unreadable: 0,
            started_at: Some(super::super::attempts::now_ms()),
        }
    }

    /// The history row of the run, with the section changes it made.
    pub(crate) fn job_run(
        &self,
        counts: &super::identity::SectionChangeCounts,
    ) -> super::super::job_runs::JobRun {
        use super::super::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome};
        let unreadable = self.unreadable;
        JobRun {
            job: BackgroundJob::Detection,
            finished_at: crate::WholeNumber(super::super::attempts::now_ms()),
            outcome: if unreadable > 0 {
                RunOutcome::Partial
            } else {
                RunOutcome::Complete
            },
            handled: self.handled,
            added: counts.added,
            changed: counts.changed,
            retired: counts.retired,
            failed: unreadable,
            ended_because: Some(if unreadable > 0 {
                FfiRunEnd::OutOfReach
            } else {
                FfiRunEnd::Finished
            }),
            left: Some(unreadable),
        }
    }
}

/// The start time of each activity dated from 2000 on: of `ids` alone when
/// given, of every activity otherwise.
fn start_epochs_of(conn: &Connection, ids: Option<&Vec<String>>) -> HashMap<String, i64> {
    const FLOOR: &str = "start_date >= 946684800";
    let mut start_epochs = HashMap::new();
    match ids {
        Some(ids) => {
            let Ok(mut stmt) = conn.prepare_cached(&format!(
                "SELECT start_date FROM activities WHERE id = ?1 AND {FLOOR}"
            )) else {
                return start_epochs;
            };
            for id in ids {
                if let Ok(epoch) = stmt.query_row([id], |row| row.get::<_, i64>(0)) {
                    start_epochs.insert(id.clone(), epoch);
                }
            }
        }
        None => {
            if let Ok(mut stmt) = conn.prepare(&format!(
                "SELECT id, start_date FROM activities WHERE {FLOOR}"
            )) && let Ok(rows) = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            }) {
                start_epochs.extend(rows.flatten());
            }
        }
    }
    start_epochs
}

/// Rank the catalogue the apply just saved without holding the engine lock
/// while the tracks are read and measured.
///
/// The plan is the section lines only. The tracks are read on a connection of
/// this thread's own, and the lock is taken again for the score write alone.
/// Between the apply and that write the new sections carry no score, which
/// every reader already handles as it does for a section from before ranking
/// existed. A failure leaves the scores as they were and is logged: ranking
/// is an annotation of the saved catalogue, never a reason to lose it.
pub(crate) fn rank_off_lock(install: u64) {
    let Some((plan, path)) = super::super::with_persistent_engine_for(install, |e| {
        // The plan is taken after any save that left a ranking owed, so this
        // ranking is that one too.
        e.take_rank_owed();
        let path = e.db.path().map(str::to_owned)?;
        Some((e.rank_plan()?, path))
    })
    .flatten() else {
        return;
    };
    let ranked = plan
        .compute_beside(&path)
        .map_err(|e| log::warn!("veloqrs: [detection] ranking skipped: {}", e))
        .ok();
    let Some(ranked) = ranked else {
        return;
    };
    super::super::with_persistent_engine_for(install, |e| {
        if let Err(err) = e.write_rank(ranked) {
            log::warn!("veloqrs: [detection] ranking not written: {}", err);
        }
    });
}

/// Copies a detection worker made of the evidence cache, read by
/// [`PersistentEngine::evidence_cache_copies`].
static EVIDENCE_CACHE_COPIES: AtomicU64 = AtomicU64::new(0);

/// The worker's own evidence cache to fold into. When the stored row holds the
/// cache, the spawn released the engine's handle, so the worker moves it out.
/// Otherwise the engine still shares the handle and the worker copies it, on
/// its own thread and never on the thread that asked for the run.
fn owned_evidence_cache(shared: Arc<SectionEvidenceCache>) -> SectionEvidenceCache {
    Arc::try_unwrap(shared).unwrap_or_else(|shared| {
        EVIDENCE_CACHE_COPIES.fetch_add(1, Ordering::Relaxed);
        SectionEvidenceCache::clone(&shared)
    })
}

/// Announces the end of a detection run to the observer, whatever the run's
/// outcome, once the senders it holds are gone. The poll behind the notice
/// then reads a result or a dead worker rather than "running". A run that
/// ends without announcing leaves the bar frozen where it stood: `Died` is
/// only ever visible to a drain, and the screens no longer tick one.
///
/// It holds the senders rather than relying on being declared before them.
/// A sender the worker closure captures belongs to the closure environment,
/// and the environment drops after every body local, so a guard written as
/// the first local drops *first*, not last: the notice went out with the
/// channel still connected, the follower's one poll read `Running`, and the
/// handle stayed installed until relaunch. Holding them makes the order
/// structural, so no later edit can put it back.
struct DetectionEnded<S> {
    senders: Option<S>,
    completion_slot: Option<Arc<CheckpointSlot>>,
}

impl<S> DetectionEnded<S> {
    fn holding(senders: S) -> Self {
        Self {
            senders: Some(senders),
            completion_slot: None,
        }
    }

    fn settling(mut self, slot: Option<Arc<CheckpointSlot>>) -> Self {
        self.completion_slot = slot;
        self
    }

    /// The senders, for as long as the run is still going.
    fn senders(&self) -> &S {
        self.senders
            .as_ref()
            .expect("senders are taken only by drop")
    }
}

impl<S> Drop for DetectionEnded<S> {
    fn drop(&mut self) {
        drop(self.senders.take());
        if let Some(slot) = self.completion_slot.take() {
            slot.mark_worker_finished();
        }
        crate::observer::notify(Announcement::DetectionApplied);
        crate::push::repost_after_detection(crate::persistence::engine_install());
    }
}

impl PersistentEngine {
    /// A handle for a run that never started: no worker, both senders dropped.
    ///
    /// The first poll reads `WorkerPoll::Died`, which the FFI poll reports as
    /// "error". A refusal is therefore visible to the caller and distinct from
    /// a run that completed and changed nothing, which reports "complete".
    fn refused_detection_handle(phase: &str) -> SectionDetectionHandle {
        let (tx, rx) = mpsc::channel();
        let (cache_tx, cache_rx) = mpsc::channel::<CacheUpdate>();
        drop(tx);
        drop(cache_tx);
        let progress = SectionDetectionProgress::new();
        progress.set_phase(phase, 0);
        SectionDetectionHandle {
            receiver: rx,
            final_update: std::sync::Mutex::new(None),
            cache_receiver: cache_rx,
            checkpoint: Arc::new(CheckpointSlot::default()),
            progress,
            worker_applied: None,
            // No worker to ask, so the flag is here to satisfy the shape.
            cancel: Arc::new(AtomicBool::new(false)),
            run_groups: Default::default(),
        }
    }

    /// Stored tracks that do not yet carry elevation, ie. the size of the
    /// remaining backfill plus the tracks upstream can never fill.
    pub fn elevation_backfill_outstanding(&self) -> u64 {
        self.elevation_state_counts()
            .map(|counts| counts.not_fetched())
            .unwrap_or(0)
    }

    /// True when every stored track has been asked about its elevation and
    /// answered, so lift rescue reads the same way for every track in the pool.
    ///
    /// Detection does NOT gate on this. A library that has simply never been
    /// backfilled reads as non-uniform, and refusing it would leave a user who
    /// never updates with no sections at all. The gate is the suspension
    /// guard a backfill holds; this is the query a backfill uses to decide
    /// whether it has work, and a diagnostic for everyone else.
    pub fn library_uniformly_elevated(&self) -> bool {
        self.elevation_backfill_outstanding() == 0
    }

    /// Start section detection in a background thread.
    ///
    /// Returns a handle that can be polled for completion and progress.
    ///
    /// Detection always covers every activity, so the catalogue is a pure
    /// function of the activity set plus config.
    ///
    /// Note: This method is designed to be non-blocking on the calling thread.
    /// All heavy operations (groups loading, track loading, detection) happen
    /// in the background thread to keep the UI responsive.
    pub fn detect_sections_background(&mut self) -> SectionDetectionHandle {
        self.detect_sections_background_applying(ApplyOn::Caller)
    }

    /// The funnel every detection arm passes through, so the suspension gate
    /// sits here rather than at each caller. `apply_on` says which thread
    /// applies the result: a run installed in the shared slot and polled from
    /// JavaScript takes [`ApplyOn::Worker`], everything that blocks on the
    /// result takes [`ApplyOn::Caller`].
    pub(crate) fn detect_sections_background_applying(
        &mut self,
        apply_on: ApplyOn,
    ) -> SectionDetectionHandle {
        // The switch is the honest opt-out, so it holds every arm rather
        // than only the screens that used to read it in TypeScript. First,
        // because a library that wants no detection wants no cutover detect
        // either, and the check is one settings row.
        if !self.detection_enabled() {
            log::info!("veloqrs: [SectionDetection] Refused: detection is switched off");
            return Self::refused_detection_handle(DETECTION_PHASE_DISABLED);
        }
        if super::conditioning::detection_suspended() {
            log::info!(
                "veloqrs: [SectionDetection] Refused: detection is suspended for a backfill"
            );
            return Self::refused_detection_handle(DETECTION_PHASE_SUSPENDED);
        }
        // Every apply stamps this build's detector on the catalogue, so
        // a detect that beats the cutover retires the migration over a
        // catalogue nothing has captured. Refuse until the cutover has run.
        // `..._unchecked` is how the cutover's own cold detect gets past.
        if self.cutover_is_owed() {
            log::info!("veloqrs: [SectionDetection] Refused: a detector cutover is owed");
            return Self::refused_detection_handle(DETECTION_PHASE_CUTOVER_OWED);
        }
        self.detect_sections_background_unchecked_applying(apply_on)
    }

    /// Admit a forced run before clearing the processed set it will rebuild.
    pub(crate) fn force_detect_sections_background_applying(
        &mut self,
    ) -> Result<SectionDetectionHandle, DetectionRefusal> {
        if !self.detection_enabled() {
            return Err(DetectionRefusal::SwitchedOff);
        }
        if super::conditioning::detection_suspended() {
            return Err(DetectionRefusal::Suspended);
        }
        if self.cutover_is_owed() {
            return Err(DetectionRefusal::CutoverOwed);
        }
        if self.worker_db_path("detection").is_err() {
            return Err(DetectionRefusal::MemoryEngine);
        }
        self.clear_processed_activity_ids();
        Ok(self.detect_sections_background_unchecked_applying(ApplyOn::Worker))
    }

    /// The run behind [`detect_sections_background`], after its admission
    /// gates have passed. The backfill's final re-cut also uses this while it
    /// holds detection suspended for every other caller.
    pub(crate) fn detect_sections_background_unchecked(&mut self) -> SectionDetectionHandle {
        self.detect_sections_background_unchecked_applying(ApplyOn::Caller)
    }

    /// [`detect_sections_background_unchecked`] with the choice of which
    /// thread applies the result.
    pub(crate) fn detect_sections_background_unchecked_applying(
        &mut self,
        apply_on: ApplyOn,
    ) -> SectionDetectionHandle {
        if let Err(reason) = self.worker_db_path("detection") {
            log::error!("veloqrs: [SectionDetection] Refused: {reason}");
            return Self::refused_detection_handle(DETECTION_PHASE_MEMORY_ENGINE);
        }
        // A clear owed from an earlier failed DELETE is settled here, before
        // the processed set is read: this is the one place the stale set would
        // otherwise short-circuit a detect the config change asked for.
        self.retry_pending_processed_clear();

        let (tx, rx) = mpsc::channel();
        // Out-of-band channel for the evidence-cache update. Left unsent by
        // the short-circuit, so the caller's `take_cache` returns None and the
        // engine cache is untouched.
        let (cache_tx, cache_rx) = mpsc::channel::<CacheUpdate>();
        // Mid-fold checkpoints go here rather than down the channel, so a run
        // nobody polls holds one copy of the catalogue and not one per two
        // seconds of fold.
        let checkpoint_slot = Arc::new(CheckpointSlot::default());
        let worker_checkpoint = Arc::clone(&checkpoint_slot);
        // Present only for a self-applying run, and set once its own apply
        // has landed. The poll reads it to tell a result it must save from a
        // run that has already saved itself.
        let worker_applied = match apply_on {
            ApplyOn::Worker => Some(Arc::new(AtomicBool::new(false))),
            ApplyOn::Caller => None,
        };
        // Which library this run belongs to. Captured here, on the thread that
        // holds the engine, so a restore installing another database under the
        // worker cannot be mistaken for this one: the path is the same file
        // name either way.
        let install_at_spawn = super::super::engine_install();

        // Create shared progress tracker
        let progress = SectionDetectionProgress::new();
        let progress_clone = progress.clone();

        let groups_epoch_at_spawn = self.groups_dirty_epoch;

        // Short-circuit: no new activities and no cluster owing a recompute
        // means nothing to detect, and no evidence for the debounce. The
        // debounce counts arrivals, so this detect steps it zero times: the
        // visible catalogue, the pending ledger and the registry stay as the
        // last ingest left them, and a dissolve that ingest began converges on
        // the arrivals of the next one rather than on idle syncs. Only the
        // processed ids are saved. A blocking caller still receives a batch to
        // hand to the apply, the last raw one or, in a fresh process, the
        // visible catalogue, and the apply recognises it and steps nothing.
        // A registry that owes its view to the saved catalogue, as a restore
        // leaves it, is not short-circuited: the run is what writes that view.
        //
        // Every caller holds the engine lock here, so the test reads the
        // engine in place and copies nothing first. The cache's debt is read
        // from its row's count while the cache is still unrestored, so an echo
        // never pays the cache's decode either.
        let pool = self.detect_pool_ids();
        let nothing_new = pool
            .iter()
            .all(|id| self.processed_activity_ids.contains(id));
        if nothing_new
            && self.sections.iter().any(|s| !s.is_user_defined)
            && self.evidence_cache_debt() == 0
            && !self.section_identity_owes_apply()
        {
            log::info!(
                "veloqrs: [SectionDetection] No new activities, skipping detection ({} already processed)",
                self.processed_activity_ids.len()
            );
            let all_ids = pool;
            // No detection ran, so the evidence cache is unchanged: `cache_tx` is
            // dropped unsent, `take_cache` returns None, and the caller leaves the
            // engine cache as-is.
            match &worker_applied {
                // A self-applying run saves the processed ids on a thread of
                // its own, so neither the ask nor the poll behind it pays for
                // the write.
                Some(flag) => {
                    self.idle_batch = None;
                    let flag = Arc::clone(flag);
                    let echo_progress = progress.clone();
                    let completion_slot = Arc::clone(&checkpoint_slot);
                    #[cfg(test)]
                    let worker_guard = crate::test_globals::detection_worker_started();
                    crate::threads::spawn_background("veloq-save", move || {
                        #[cfg(test)]
                        let _worker_guard = worker_guard.running();
                        // The guard holds the sender, so the notice lands
                        // once the outcome is readable.
                        let ended = DetectionEnded::holding(tx).settling(Some(completion_slot));
                        echo_progress.set_phase("saving", 1);
                        if settle_idle_on_worker(
                            install_at_spawn,
                            &all_ids,
                            &echo_progress,
                            groups_epoch_at_spawn,
                        ) {
                            flag.store(true, Ordering::SeqCst);
                        }
                        ended.senders().send((Vec::new(), Vec::new())).ok();
                    });
                    return SectionDetectionHandle {
                        receiver: rx,
                        final_update: std::sync::Mutex::new(None),
                        cache_receiver: cache_rx,
                        checkpoint: checkpoint_slot,
                        progress,
                        worker_applied,
                        cancel: Arc::new(AtomicBool::new(false)),
                        run_groups: Default::default(),
                    };
                }
                // The owned copy the caller receives is made on a thread of
                // its own, never on the one that asked for the detect.
                None => {
                    let echo: Arc<[FrequentSection]> = match &self.raw_sections {
                        Some(raw) => Arc::clone(raw),
                        None => self
                            .sections
                            .iter()
                            .filter(|s| !s.is_user_defined)
                            .map(|s| FrequentSection::clone(s))
                            .collect(),
                    };
                    self.idle_batch = Some(Arc::clone(&echo));
                    crate::threads::spawn_background("veloq-echo", move || {
                        tx.send((echo.to_vec(), all_ids)).ok();
                    });
                }
            }
            return SectionDetectionHandle {
                receiver: rx,
                final_update: std::sync::Mutex::new(None),
                cache_receiver: cache_rx,
                checkpoint: Arc::new(CheckpointSlot::default()),
                progress,
                worker_applied,
                // The echo is one send and already under way; there is no
                // stage boundary to stop it at.
                cancel: Arc::new(AtomicBool::new(false)),
                run_groups: Default::default(),
            };
        }

        // This detect has evidence to offer, so a batch an earlier idle one
        // handed out and nobody applied is no longer the next apply's.
        self.idle_batch = None;

        let db_path = self.db_path.clone();
        let section_config = self.section_config.clone();

        // The incremental folds new activities into a per-cluster evidence
        // cache. The worker takes the engine's cache and its folded-id shadow
        // as shared handles and makes its own copy to fold into, on its own
        // thread. It ships the copy back via `cache_tx`; the cache-aware apply
        // stores it only if the save succeeds, so `self`'s cache can never
        // advance past the applied catalogue.
        let (cache_at_spawn, folded_at_spawn) = self.shared_evidence_cache();

        // Capture whether groups need recomputation. Instead of blocking the
        // calling thread (which freezes the JS progress bar), we pass this
        // flag to the background thread and let it recompute from DB.
        let needs_group_recompute = self.groups_dirty;
        let match_config = self.match_config.clone();
        let current_groups = self.groups.clone();
        let group_generation = self.group_generation;
        let moved_tracks: HashSet<String> = self.moved_tracks.keys().cloned().collect();
        let reach = Arc::clone(&self.spatial_index);

        // The sport of every activity, keyed by its id.
        let sport_map: HashMap<String, String> = self
            .activity_metadata
            .iter()
            .map(|(id, m)| (id.clone(), m.sport_type.clone()))
            .collect();
        let activity_ids = self.detect_pool_ids();
        let held_out_at_spawn: HashSet<String> = {
            let pooled: HashSet<&String> = activity_ids.iter().collect();
            self.activity_metadata
                .keys()
                .filter(|id| !pooled.contains(id))
                .cloned()
                .collect()
        };

        // The catalogue this detect re-derives from. It seeds the Unified
        // incremental (its add/dissolve diff is computed against this prior
        // catalogue). Only the auto catalogue belongs here: `self.sections`
        // also carries the durable user-defined sections (custom + accepted)
        // for the matcher, but the incremental converges the AUTO batch and
        // must not treat a custom section as an auto prior. The engine's own
        // payloads are shared here and copied on the worker, not under the lock.
        let existing_at_spawn: Vec<Arc<FrequentSection>> = self
            .sections
            .iter()
            .filter(|s| !s.is_user_defined)
            .cloned()
            .collect();

        // Pinned sections hold their drawn line: the fold freezes them and
        // withholds any fresh cut sharing their corridor. Read here, on the
        // engine, so the worker takes the durable intent as an explicit input.
        let pinned_ids = self.pinned_section_ids();

        // What the fold will actually read, asked before anything is read.
        //
        // Phase one routes on the new ids, phase two recomputes only a dirty
        // cluster and reads only its own members, and phase three tolerates a
        // missing id. So a track outside every touched cluster is loaded and
        // decoded for nothing, which at a real library's size is most of them
        // on a sync that stores one activity.
        //
        // The plan is a superset by construction and the bbox comes from the
        // metadata rather than the track, so it can never be short: that would
        // panic a recompute rather than answer worse. An empty plan, a cold
        // cache or a non-Unified path all fall back to the whole pool.
        let ids_to_load = plan_pool(
            &activity_ids,
            &folded_at_spawn,
            &cache_at_spawn,
            &self.activity_metadata,
            &section_config,
        )
        .unwrap_or_else(|| activity_ids.clone());
        let narrowed_pool = ids_to_load.len() < activity_ids.len();
        // A run that will fold takes the engine's handle to the cache, so the
        // worker holds the only one and moves it rather than copying it. The
        // stored row holds this cache, so a run that aborts before its fold
        // leaves the engine to restore from the row on its next read.
        if !ids_to_load.is_empty() && self.evidence_row_current {
            self.mark_evidence_cache_unrestored();
        }
        // Every track is held back for its elevation, so the pool is empty by
        // choice and not because the store lost a row. `detect_pool_ids` only
        // returns nothing from a library with metadata when every track is owed.
        let held_back = activity_ids.is_empty() && !self.activity_metadata.is_empty();
        // A narrowed pool that loads nothing echoes the last batch, which the
        // worker copies out of this shared handle only if it gets that far.
        let raw_at_spawn = if narrowed_pool {
            self.raw_sections.clone()
        } else {
            None
        };
        if narrowed_pool {
            log::info!(
                "veloqrs: [SectionDetection] pool narrowed to {} of {} tracks by the clusters the new ids touch",
                ids_to_load.len(),
                activity_ids.len()
            );
        }
        progress.set_phase("loading", ids_to_load.len() as u32);

        // Clone activity_ids for the background thread (to persist as processed after detection)
        let all_activity_ids = activity_ids.clone();

        let applied_flag = worker_applied.clone();

        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_worker = Arc::clone(&cancel);
        let run_groups: Arc<std::sync::OnceLock<(bool, u64)>> = Arc::default();
        let worker_run_groups = Arc::clone(&run_groups);

        let completion_slot = applied_flag.as_ref().map(|_| Arc::clone(&checkpoint_slot));
        // Taken here, under the engine lock that captured the flag, and held
        // until the run ends, so a regroup scheduled meanwhile leaves the
        // question of what is still owed to this run's apply.
        let regroup_claim = if needs_group_recompute {
            super::super::regroup::claim_regroup(&self.db_path)
        } else {
            None
        };
        DETECTION_WORKERS_STARTED.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        #[cfg(test)]
        let worker_guard = crate::test_globals::detection_worker_started();
        crate::threads::spawn_background("veloq-detect", move || {
            #[cfg(test)]
            let _worker_guard = worker_guard.running();
            // The guard holds both senders, so whether the run applied,
            // aborted or panicked the notice lands after the outcome the poll
            // behind it will read.
            let ended = DetectionEnded::holding((tx, cache_tx)).settling(completion_slot);
            log::info!(
                "veloqrs: [SectionDetection] Background thread started with {} activity IDs",
                ids_to_load.len()
            );
            // Copied at once and let go, so an edit the engine makes meanwhile
            // copies no section it would otherwise edit in place.
            let existing_sections: Vec<FrequentSection> = existing_at_spawn
                .iter()
                .map(|s| FrequentSection::clone(s))
                .collect();
            drop(existing_at_spawn);

            let conn = match Connection::open(&db_path) {
                Ok(c) => {
                    let _ = c.busy_timeout(std::time::Duration::from_secs(5));
                    let _ = crate::persistence::apply_write_pragmas(&c);
                    c
                }
                Err(e) => {
                    log::warn!("veloqrs: [SectionDetection] Failed to open DB: {:?}", e);
                    return;
                }
            };

            // A pool already decoded and rejected is not decoded again until it
            // changes or the window lapses, so an unreadable store costs one
            // full load per window rather than one per sync. The run still ends
            // without a result, so the poll reports the same abort.
            if abandon_window_active(&conn, &activity_ids) {
                log::error!(
                    "veloqrs: [SectionDetection] Abandoning detection: this pool of {} activities was already found unreadable within the last {} hours. The catalogue is left unchanged.",
                    activity_ids.len(),
                    ABANDON_RETRY_SECONDS / 3600
                );
                progress_clone.set_phase("aborted", 0);
                return;
            }

            // Between stages, never inside one. Returning without sending is
            // the abort shape this worker already uses: the poll reads the
            // channel as gone, clears the handle, and the slot is free for the
            // next run.
            if cancel_worker.load(Ordering::SeqCst) {
                log::info!("veloqrs: [SectionDetection] Cancelled before the groups were built");
                progress_clone.set_phase(PHASE_CANCELLED, 0);
                return;
            }

            let (groups, regroup_owed) = if regroup_claim.is_some() {
                log::info!(
                    "veloqrs: [SectionDetection] Recomputing route groups on background thread..."
                );
                let (groups, save) = regroup_on_worker(
                    &conn,
                    install_at_spawn,
                    &match_config,
                    &HeldCatalogue {
                        groups: &current_groups,
                        generation: group_generation,
                        moved_tracks: &moved_tracks,
                        reach: &reach,
                    },
                    apply_on,
                );
                (groups, Some(save.owes_regroup()))
            } else if needs_group_recompute {
                log::info!(
                    "veloqrs: [SectionDetection] A regroup is already in flight, leaving the grouping to it"
                );
                (load_groups_from_db(&conn), None)
            } else {
                (load_groups_from_db(&conn), Some(false))
            };
            // Before any result is sent, so a caller that applies the result
            // reads what this regroup decided once it has received it. A run
            // that left the grouping to another regroup records nothing, and
            // the caller keeps the flag that regroup settles.
            if let Some(owed) = regroup_owed {
                let _ = worker_run_groups.set((owed, groups_epoch_at_spawn));
            }
            log::info!(
                "veloqrs: [SectionDetection] {} groups ready (recomputed={})",
                groups.len(),
                needs_group_recompute
            );

            if cancel_worker.load(Ordering::SeqCst) {
                log::info!("veloqrs: [SectionDetection] Cancelled before the track load");
                progress_clone.set_phase(PHASE_CANCELLED, 0);
                return;
            }

            progress_clone.set_phase("loading", ids_to_load.len() as u32);

            // The detector consumes full-resolution tracks and borrows each
            // one directly, so every track must be resident at once. Chunking
            // caps the transient spike, the resident set is inherent to the
            // all-pairs algorithm, and downsampling on load would change
            // detection output. `track_pool::load_tracks_chunked` is the one
            // loader; the preview cuts over a pool built the same way, and it
            // used to be a second copy of this loop that had already diverged
            // on what it reported about a corrupt row.
            const MEMORY_WARN_THRESHOLD: usize = 800;

            if ids_to_load.len() > MEMORY_WARN_THRESHOLD {
                log::warn!(
                    "veloqrs: [SectionDetection] Loading {} full-resolution tracks for detection - all must stay resident simultaneously (all-pairs algorithm). Peak memory may be high (~{}MB est.); chunked load bounds only the transient spike, not the resident set.",
                    ids_to_load.len(),
                    // Rough estimate: ~64KB resident per track at ~1k points.
                    ids_to_load.len() * 64 / 1024,
                );
            }

            let pool = match super::track_pool::load_tracks_chunked(
                &conn,
                &ids_to_load,
                &progress_clone,
                &cancel_worker,
            ) {
                Ok(pool) => pool,
                Err(super::track_pool::TrackLoadError::Cancelled) => {
                    log::info!("veloqrs: [SectionDetection] Cancelled during the track load");
                    progress_clone.set_phase(PHASE_CANCELLED, 0);
                    return;
                }
                Err(super::track_pool::TrackLoadError::ReadFailed) => {
                    log::error!("veloqrs: [SectionDetection] Track pool read failed");
                    progress_clone.set_phase("aborted", 0);
                    return;
                }
            };

            let corrupt_tracks = pool.corrupt;
            let tracks = pool.tracks;

            // Activity start times for the occasion support floor: ground
            // visited only within one stay is a trip, not repetition. Dates
            // before 2000 are treated as unknown (each its own occasion),
            // mirroring how anonymised exports are handled corpus-side. Read
            // here beside the tracks, on the worker's own connection, and for
            // the tracks the fold reads when the pool is narrowed.
            let start_epochs = start_epochs_of(&conn, narrowed_pool.then_some(&ids_to_load));

            log::info!(
                "veloqrs: [SectionDetection] Loaded {} tracks ({} empty/missing, {} unreadable) from {} activity IDs",
                tracks.len(),
                pool.empty,
                corrupt_tracks.len(),
                ids_to_load.len()
            );

            // The pool is the corpus the catalogue is cut over, so an
            // unreadable row is never absorbed quietly. It is named in the log
            // and recorded in schema_info, and past both bars the run is
            // abandoned rather than allowed to re-cut every section against a
            // corpus smaller than the user's library. Dropping `tx` unsent
            // leaves the poll reporting Died, which clears the handle and
            // leaves the stored catalogue exactly as it stands.
            let library_readable = activity_ids.len() - corrupt_tracks.len();
            // A pool held back whole for its elevation reads no rows. The count
            // below covers the whole table, which still holds the owed rows, so
            // it cannot equal what the pool read and is not a check on it.
            let empty_verified = if tracks.is_empty() {
                let rows_counted = conn
                    .query_row("SELECT COUNT(*) FROM gps_tracks", [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .ok();
                empty_pool_verified(
                    narrowed_pool,
                    held_back,
                    corrupt_tracks.len(),
                    rows_counted,
                    pool.readable,
                )
            } else {
                true
            };
            let usable = pool_is_usable(library_readable, corrupt_tracks.len()) && empty_verified;
            log_corrupt_tracks("SectionDetection", library_readable, &corrupt_tracks);
            progress_clone.set_pool(activity_ids.len(), corrupt_tracks.len());

            if !usable {
                if tracks.is_empty() {
                    log::error!(
                        "veloqrs: [SectionDetection] Abandoning detection: the empty track pool could not be verified against stored rows. The catalogue is left unchanged."
                    );
                } else {
                    log::error!(
                        "veloqrs: [SectionDetection] Abandoning detection: {} of {} stored tracks are unreadable, past both the {} row floor and the {:.0}% ceiling. The catalogue is left unchanged.",
                        corrupt_tracks.len(),
                        activity_ids.len(),
                        MIN_CORRUPT_TO_ABANDON,
                        MAX_CORRUPT_POOL_FRACTION * 100.0
                    );
                }
                record_abandoned_pool(&conn, install_at_spawn, &activity_ids);
                progress_clone.set_phase("aborted", 0);
                return;
            }
            clear_abandoned_pool(&conn, install_at_spawn);

            if tracks.is_empty() {
                log::info!("veloqrs: [SectionDetection] No tracks loaded, skipping detection");
                // A held-back pool keeps the stored catalogue, as a narrowed
                // pool that loads nothing does: the owed tracks were never
                // judged, so nothing says the catalogue should go.
                let sections = match (narrowed_pool || held_back, raw_at_spawn) {
                    (false, _) => Vec::new(),
                    (true, Some(raw)) => raw.to_vec(),
                    (true, None) => existing_sections,
                };
                match &applied_flag {
                    Some(flag) => {
                        progress_clone.set_phase("saving", 1);
                        if apply_on_worker(
                            install_at_spawn,
                            sections,
                            None,
                            &all_activity_ids,
                            &progress_clone,
                            regroup_owed,
                            groups_epoch_at_spawn,
                        ) {
                            flag.store(true, Ordering::SeqCst);
                        }
                    }
                    None => {
                        progress_clone.set_phase("complete", 0);
                        ended.senders().0.send((sections, all_activity_ids)).ok();
                        return;
                    }
                }
                ended.senders().0.send((Vec::new(), all_activity_ids)).ok();
                return;
            }

            let total_points: usize = tracks.iter().map(|(_, t)| t.len()).sum();
            log::info!(
                "veloqrs: [SectionDetection] Total GPS points: {}, avg per track: {}",
                total_points,
                total_points / tracks.len().max(1)
            );

            progress_clone.set_phase("analyzing", 0);

            // The per-point time offsets the lift veto reads. Held here so
            // the borrowed view below outlives the fold, and positional to
            // `tracks` so an activity with no stored stream, or one whose
            // stream does not index its points, simply reads as untimed.
            // Four bytes a point beside the pool's sixteen, on a resident
            // set the loader already warns about above.
            let Ok(seconds) = super::track_pool::load_seconds_chunked(&conn, &tracks) else {
                log::info!("veloqrs: [SectionDetection] Suspended during the time-stream load");
                progress_clone.set_phase(PHASE_CANCELLED, 0);
                return;
            };
            let timed = seconds.iter().filter(|s| !s.is_empty()).count();
            let seconds_view = super::track_pool::seconds_view(&seconds);
            log::info!(
                "veloqrs: [SectionDetection] {} of {} pool tracks carry a time stream the veto can read",
                timed,
                tracks.len()
            );

            {
                // The order-free CACHED incremental. It folds only the
                // activities not yet in the evidence cache and recomputes just the
                // cluster(s) they touch, reusing every untouched cluster verbatim,
                // so a multi-cluster sync is O(touched-cluster) not O(pool). The
                // result is identical to the batch by construction (each cluster
                // is an order-free pure function of its set).
                //
                // The new-id set is derived from the cache's own folded shadow,
                // NOT from `processed_activity_ids`: `pool − folded_at_spawn`. On a
                // cold cache (fresh engine, restart, or any invalidation) that is
                // the whole pool, so the fold seeds every cluster = the full batch;
                // on a warm cache it is just the genuinely new activities. This is
                // what makes a restart self-heal (the DB holds the catalogue; the
                // cache rebuilds) without ever double-routing an already-folded id.
                let new_ids_for_cache: Vec<String> = tracks
                    .iter()
                    .map(|(id, _)| id.clone())
                    .filter(|id| !folded_at_spawn.contains(id))
                    .collect();
                let new_id_refs: Vec<&str> = new_ids_for_cache.iter().map(|s| s.as_str()).collect();

                log::info!(
                    "veloqrs: [SectionDetection] Unified cached incremental: {} new of {} pool tracks against {} existing sections ({} folded in cache)",
                    new_id_refs.len(),
                    tracks.len(),
                    existing_sections.len(),
                    folded_at_spawn.len(),
                );

                let mut cache = owned_evidence_cache(cache_at_spawn);
                // The cache will fold everything it did before plus the new pool
                // ids just routed (each present in the pool, so actually folded).
                // Keeping this shadow set in step with the returned cache is what
                // lets the next detect compute `pool − folded` correctly.
                let mut folded_after = Arc::unwrap_or_clone(folded_at_spawn);
                folded_after.extend(new_ids_for_cache.iter().cloned());
                // A checkpoint after each cut cluster, throttled: the poller
                // persists the newest one, so a killed run resumes from
                // there instead of from the last completed detect.
                let run_started = std::time::Instant::now();
                let mut last_checkpoint = run_started;
                let mut last_done = 0usize;
                // A cancel is read here, at each cluster boundary: the fold
                // stops after putting one unthrottled checkpoint, so the slot
                // holds the point it stopped at and a retry resumes from it.
                let mut observe = |done: usize, total: usize, cache: &SectionEvidenceCache| {
                    progress_clone.set_progress(done, total);
                    let cancelled = cancel_worker.load(Ordering::SeqCst);
                    if !cancelled
                        && !checkpoint_due(
                            done,
                            total,
                            last_done,
                            last_checkpoint.elapsed(),
                            run_started.elapsed(),
                        )
                    {
                        return ControlFlow::Continue(());
                    }
                    last_checkpoint = std::time::Instant::now();
                    last_done = done;
                    worker_checkpoint.put(CacheUpdate {
                        cache: cache.checkpoint(),
                        folded_ids: folded_after.clone(),
                        pool: HashSet::new(),
                        held_out: HashSet::new(),
                        checkpoint: true,
                        boundaries: Vec::new(),
                    });
                    if cancelled {
                        ControlFlow::Break(())
                    } else {
                        ControlFlow::Continue(())
                    }
                };
                let fold = match tracematch::detect_fold(
                    &mut cache,
                    &existing_sections,
                    &tracematch::DetectInput::new(&tracks, &sport_map)
                        .with_seconds(&seconds_view)
                        .with_start_epochs(&start_epochs),
                    &new_id_refs,
                    &section_config,
                    &tracematch::SectionUpdatePolicy {
                        pinned_ids,
                        freeze_all_geometry: false,
                    },
                    Some(&mut observe),
                ) {
                    Ok(fold) => fold,
                    Err(stopped) => {
                        // Nothing is sent and nothing is applied, the shape
                        // of the earlier cancel checks: the stored catalogue
                        // stays as it was.
                        log::info!(
                            "veloqrs: [SectionDetection] Cancelled during the fold, after {} of {} clusters",
                            stopped.done,
                            stopped.total
                        );
                        progress_clone.set_phase(PHASE_CANCELLED, stopped.total as u32);
                        progress_clone.set_progress(stopped.done, stopped.total);
                        return;
                    }
                };
                let sections_to_send = fold.catalogue;

                log::info!(
                    "veloqrs: [SectionDetection] Unified cached incremental complete: {} sections",
                    sections_to_send.len()
                );

                // The fold is the last reader of the pool and its time
                // streams. Held across the apply below they sit resident
                // beside everything the apply loads for itself, so the run
                // peaks at two full passes of the library rather than one.
                drop(seconds_view);
                drop(seconds);
                drop(tracks);

                let update = CacheUpdate {
                    cache,
                    folded_ids: folded_after,
                    pool: activity_ids.iter().cloned().collect(),
                    held_out: held_out_at_spawn,
                    checkpoint: false,
                    boundaries: fold.boundaries,
                };

                // No consensus seed here. The accumulator is read only by
                // `sections::incremental`, which the unified arm never calls,
                // so seeding it rebuilds an R-tree and rescans every member
                // track per section for a value nothing consumes.

                progress_clone.set_phase("saving", 1);
                match &applied_flag {
                    // A self-applying run saves its own result here, on this
                    // thread, and only then reports finished. The cache goes
                    // straight into the apply rather than out on `cache_tx`:
                    // nobody downstream takes it, and the poll behind this
                    // has nothing left to adopt.
                    Some(flag) => {
                        if apply_on_worker(
                            install_at_spawn,
                            sections_to_send,
                            Some(update),
                            &all_activity_ids,
                            &progress_clone,
                            regroup_owed,
                            groups_epoch_at_spawn,
                        ) {
                            flag.store(true, Ordering::SeqCst);
                        }
                        ended.senders().0.send((Vec::new(), Vec::new())).ok();
                    }
                    // Ship the cache update BEFORE the main result. `recv`/`poll_state`
                    // on the main channel is the caller's signal to `take_cache`, so
                    // sending the cache first guarantees it is present by then.
                    None => {
                        ended.senders().1.send(update).ok();
                        ended
                            .senders()
                            .0
                            .send((sections_to_send, all_activity_ids))
                            .ok();
                    }
                }
            }
        });

        SectionDetectionHandle {
            receiver: rx,
            final_update: std::sync::Mutex::new(None),
            cache_receiver: cache_rx,
            checkpoint: checkpoint_slot,
            progress,
            worker_applied,
            cancel,
            run_groups,
        }
    }

    /// Hot path of apply_sections: replace in-memory sections, persist
    /// them to SQLite, clear the relevant LRU caches. Returns as soon as
    /// the new section set is durably saved and queryable from in-memory
    /// reads. Does NOT do the cross-sport merge or the indicator
    /// recompute - those are the deferred tail
    /// (`apply_sections_finalize`) so callers that want the UI interactive
    /// can return after `_save` and do the tail on a background thread.
    ///
    /// If `save_sections_over` fails the prior in-memory state is restored -
    /// the rollback contract is unchanged from the monolithic
    /// `apply_sections`.
    pub fn apply_sections_save(&mut self, sections: Vec<FrequentSection>) -> SqlResult<()> {
        self.apply_sections_save_prepared(sections, None, Some(&DetectionRun::applied_now()))
            .map(|_| ())
    }

    /// The save. The ranking reads every pass, date and track, so it does not
    /// run on the engine's connection (`rank_after_write`): under the library
    /// lock the saved sections carry the scores they had, or none, until the
    /// lock's release ranks them.
    ///
    /// `run` is the detection run the save belongs to, whose history row it
    /// writes in the transaction that writes the changes. `None` for a save
    /// that records its run elsewhere or is no run's: a rebuild, a restore.
    fn apply_sections_save_prepared(
        &mut self,
        sections: Vec<FrequentSection>,
        prepared: Option<(super::identity::SectionIdentity, ReplayApplied)>,
        run: Option<&DetectionRun>,
    ) -> SqlResult<super::identity::SectionChangeCounts> {
        self.identity_restore_if_owed();
        // A detected section with no portions at all is a producer bug, not an
        // input to handle: the detector cannot draw a line nobody traversed.
        // The unpooled case below is the ordinary one and stays a silent drop.
        // Release keeps that drop rather than panicking across the UniFFI
        // boundary, so this catches an upstream regression in debug only.
        // A pinned section is the exception: a pin freezes existence, so the
        // fold carries it with whatever portions it still has, none included.
        // The batch an idle detect handed out has no arrival behind it, so it
        // is a replay of no step: nothing moves and nothing is written.
        if prepared.is_none() && self.take_idle_batch(&sections) {
            let counts = super::identity::SectionChangeCounts::default();
            if let Some(run) = run {
                record_keyed_job_run(&self.db, &run.job_run(&counts), run.started_at, &run.key);
            }
            return Ok(counts);
        }
        let pinned: std::collections::HashSet<String> =
            self.pinned_section_ids().into_iter().collect();
        debug_assert!(
            !sections.iter().any(|s| !s.is_user_defined
                && s.activity_portions.is_empty()
                && !pinned.contains(&s.id)),
            "apply_sections_save was handed a section with no portions"
        );
        // Remap the raw detection batch through the assign-once identity +
        // hysteresis registry into the id-stable, churn-damped VISIBLE catalogue
        // the app renders. Run on a clone of the registry so a failed save never
        // advances identity past what is durable in the DB; commit it only on Ok.
        // With an ingest open the clone is the registry the ingest began on.
        let (trial_identity, applied) = match prepared {
            Some(prepared) => prepared,
            None => {
                let mut identity = self.identity.replay_origin();
                let applied = self
                    .section_identity_apply_into(&mut identity, SectionReplay::whole(sections))?;
                (identity, applied)
            }
        };
        let ReplayApplied {
            mut visible,
            events,
            raw: raw_for_convergence,
        } = applied;
        let counts = super::identity::SectionChangeCounts::from_events(&events);
        // A section whose every portion belongs to an activity the pool no
        // longer holds gets zero junction rows, so no trigger fires and it renders
        // as "0 visits" over an empty detail screen. Keep it out of the visible
        // catalogue. The registry row stays, so the hysteresis still dissolves the
        // ground on its own schedule and its grave can re-emerge under the old id.
        visible.retain(|section| {
            let any_pooled = !section.is_user_defined
                && section
                    .activity_portions
                    .iter()
                    .any(|p| self.activity_metadata.contains_key(&p.activity_id));
            match drop_reason(
                section.is_user_defined || pinned.contains(&section.id),
                section.activity_portions.len(),
                any_pooled,
            ) {
                Some(why) => {
                    log::warn!(
                        "veloqrs: [apply_sections_save] dropping section {} - {}",
                        section.id,
                        why,
                    );
                    false
                }
                None => true,
            }
        });
        // The identity layer owns only the auto catalogue. Carry the durable
        // user-defined sections (custom + accepted) already held in memory across
        // the apply so get_sections() keeps mirroring the full visible catalogue -
        // the in-memory matcher must keep seeing custom sections after a detect.
        // save_sections_over skips them (durable rows), so this touches only the view.
        for s in &self.sections {
            if s.is_user_defined && !visible.iter().any(|v| v.id == s.id) {
                visible.push(s.clone());
            }
        }
        let old_sections = std::mem::replace(&mut self.sections, visible);
        // Make the trial registry live BEFORE the save: `save_sections_over` writes its
        // blob inside the same transaction as the catalogue, so the two
        // commit atomically and a crash cannot leave the registry ahead of the DB.
        let old_identity = std::mem::replace(&mut self.identity, trial_identity);
        let keyed = run.map(|run| super::catalogue::CatalogueRun {
            key: &run.key,
            run: run.job_run(&counts),
            started_at: run.started_at,
        });
        match self.save_sections_over(&events, &old_sections, keyed.as_ref()) {
            Ok(()) => {
                // The prior catalogue and registry hold the payloads the new
                // ones carried over, so they go before any edit below, which
                // would otherwise copy each section it touches.
                drop(old_sections);
                drop(old_identity);
                if let Some(raw) = raw_for_convergence {
                    self.raw_sections = Some(Arc::from(raw));
                }
                self.sections_dirty = false;
                // Clear activity_traces to prevent memory leak. These GPS
                // traces were used for consensus computation but aren't
                // persisted; shrink_to_fit() releases the bucket
                // allocation too.
                let traced: Vec<usize> = self
                    .sections
                    .iter()
                    .enumerate()
                    .filter(|(_, s)| s.activity_traces.capacity() > 0)
                    .map(|(idx, _)| idx)
                    .collect();
                self.edit_sections(traced, |_, section| {
                    section.activity_traces.clear();
                    section.activity_traces.shrink_to_fit();
                });
                self.section_cache.clear();
                self.invalidate_perf_cache();
                // A traversal counts only once its coverage is known, so the
                // rows just written are measured before the save returns. The
                // counts the save leaves are the ones a reopen reads.
                let _ = self.backfill_section_coverage();
                self.rank_after_write();
                if let Err(e) = self.settle_record_restore() {
                    log::warn!("veloqrs: [detection] record restore retry paused: {}", e);
                }
                Ok(counts)
            }
            Err(e) => {
                // The transaction rolled back both the catalogue and the blob;
                // roll the in-memory registry back to match.
                self.sections = old_sections;
                self.identity = old_identity;
                Err(e)
            }
        }
    }

    /// Write what the section registry shows as the saved catalogue, with no
    /// detect and no arrival: the replay steps nothing and fires no event.
    /// A restore that put a backed-up registry in place of this library's
    /// calls it, so the library shows the backed-up catalogue at once.
    pub(crate) fn apply_section_registry_view(&mut self) -> SqlResult<()> {
        self.identity_restore_if_owed();
        let mut identity = self.identity.replay_origin();
        let applied =
            self.section_identity_apply_into(&mut identity, SectionReplay::<()>::new(Vec::new()))?;
        self.apply_sections_save_prepared(Vec::new(), Some((identity, applied)), None)?;
        self.apply_sections_finalize();
        Ok(())
    }

    /// Whether `sections` is the batch the last idle detect handed out,
    /// forgetting that batch either way: it answers one apply.
    fn take_idle_batch(&mut self, sections: &[FrequentSection]) -> bool {
        self.idle_batch.take().is_some_and(|idle| {
            idle.len() == sections.len() && idle.iter().zip(sections).all(|(a, b)| a.id == b.id)
        })
    }

    /// Cache-aware hot save: `apply_sections_save`, then advance the
    /// evidence cache iff the save succeeded. `update` is the worker's
    /// `CacheUpdate`, or None for the no-new-activities short-circuit.
    /// With no update, the cache stays as-is.
    ///
    /// The consistency contract: the cache must never get ahead of the applied
    /// catalogue. On success the returned cache exactly reflects the sections
    /// just persisted, so it is adopted wholesale. On failure `apply_sections_save`
    /// has already rolled the in-memory sections back to the prior state, so the
    /// cache is dropped (`invalidate_evidence_cache`) and the next detect
    /// cold-rebatches from the real DB state rather than from a catalogue that was
    /// never durably saved.
    pub fn apply_sections_save_with_cache(
        &mut self,
        sections: Vec<FrequentSection>,
        update: Option<CacheUpdate>,
    ) -> SqlResult<()> {
        self.apply_sections_save_with_cache_row(sections, update, None)
    }

    /// The same save, with the cache blob already encoded.
    ///
    /// The encode is the expensive half, about 13 MB and 60 ms at 1,000
    /// activities, and it ran here under the write lock while every reader
    /// waited it out. `encode_cache_for_apply` pays it on the worker before the
    /// lock is taken and hands the row in, so what is left under the lock is the
    /// save, the in-memory adoption and one `INSERT`. That is the shape the
    /// checkpoint path has used since it was measured.
    ///
    /// `encoded` is `None` for the harness path, which has no worker to encode
    /// on, and for a run with no cache to persist. A `None` beside a `Some`
    /// update falls back to encoding here, so the contract is unchanged and only
    /// the cost moves.
    pub fn apply_sections_save_with_cache_row(
        &mut self,
        sections: Vec<FrequentSection>,
        update: Option<CacheUpdate>,
        encoded: Option<EvidenceRow>,
    ) -> SqlResult<()> {
        self.apply_sections_save_with_cache_row_prepared(sections, update, encoded, None, None)
            .map(|_| ())
    }

    /// The same save over a replay already taken off the lock, when there is
    /// one.
    fn apply_sections_save_with_cache_row_prepared(
        &mut self,
        sections: Vec<FrequentSection>,
        update: Option<CacheUpdate>,
        encoded: Option<EvidenceRow>,
        prepared: Option<(super::identity::SectionIdentity, ReplayApplied)>,
        run: Option<&DetectionRun>,
    ) -> SqlResult<super::identity::SectionChangeCounts> {
        // A checkpoint is a mid-fold snapshot, never the record of what was
        // persisted: adopting one as the final cache silently poisons the next
        // detect. The callers drain to the real update, so reaching here with
        // one is a bug in the caller, not a state to tolerate.
        debug_assert!(
            !update.as_ref().is_some_and(|u| u.checkpoint),
            "apply_sections_save_with_cache adopted a mid-fold checkpoint as the final cache"
        );
        self.boundary_records = update
            .as_ref()
            .map(|u| u.boundaries.clone())
            .unwrap_or_default();
        self.apply_pool = update.as_ref().map(|u| u.pool.clone());
        self.apply_held_out = update.as_ref().map(|u| u.held_out.clone());
        let saved = self.apply_sections_save_prepared(sections, prepared, run);
        self.apply_pool = None;
        self.apply_held_out = None;
        self.boundary_records.clear();
        match saved {
            Ok(counts) => {
                if let Some(u) = update {
                    // A ride is taken in by the first run applied over it, and
                    // the processed set names every ride an earlier run took
                    // in. The cache's folded set cannot stand in for it: the
                    // engine hands the cache to the worker for the run, which
                    // leaves its own set empty, and a checkpoint folds rides no
                    // run applied.
                    let mut taken_in: Vec<String> = u
                        .pool
                        .iter()
                        .filter(|id| !self.processed_activity_ids.contains(*id))
                        .cloned()
                        .collect();
                    taken_in.sort();
                    let joined_user = self.attach_new_rides_to_user_sections(&taken_in);
                    let joined_removed = self.attach_new_rides_to_removed_sections(&taken_in);
                    // The attach rewrites the rows of every ride it joins, and a
                    // rewritten row carries no coverage until it is measured. A
                    // visit count reads coverage, and the indicator pass that
                    // follows this apply reads visit counts, so the rows are
                    // measured here, as the attach tier does.
                    if joined_user > 0 || joined_removed > 0 {
                        self.backfill_section_coverage();
                    }
                    self.section_evidence_cache = Arc::new(u.cache);
                    self.cache_folded_ids = Arc::new(u.folded_ids);
                    self.evidence_cache_restored = true;
                    match encoded {
                        // An empty fold has nothing to file, and the row that
                        // is there describes a cache this apply just replaced.
                        _ if self.cache_folded_ids.is_empty() => {
                            self.clear_persisted_evidence_cache()
                        }
                        Some(row) => {
                            // Encoded before the lock, so a config that moved
                            // since files the row under a digest a restore
                            // would refuse.
                            let current = row.digest == self.evidence_config_digest();
                            self.evidence_row_current = self.write_evidence_row(&row) && current;
                        }
                        None => self.persist_evidence_cache(),
                    }
                }
                Ok(counts)
            }
            Err(e) => {
                self.invalidate_evidence_cache();
                Err(e)
            }
        }
    }

    /// Cache-aware equivalent of `apply_sections`: the hot save-with-cache
    /// followed by the deferred finalize tail, under one engine lock. The
    /// cutover's detect and the harness ingest take it; a detection worker
    /// splits the two halves across separate engine locks instead.
    ///
    /// The run regrouped and committed on its own connection, and the apply
    /// adopts that commit, as the worker's own apply does. The shared engine's
    /// lock take follows it anyway, but an engine opened on its own has no lock
    /// take to do it: left on the groups it held at spawn, its next run
    /// regroups the whole pool from nothing and has its write refused as stale.
    /// The grouping stays owed, since the result does not say whether a store
    /// landed while the run went.
    pub fn apply_sections_with_cache(
        &mut self,
        sections: Vec<FrequentSection>,
        update: Option<CacheUpdate>,
    ) -> SqlResult<()> {
        self.apply_sections_save_with_cache(sections, update)?;
        self.follow_committed_groups();
        self.apply_sections_finalize();
        Ok(())
    }

    /// Deferred tail of apply_sections: activity-indicator recompute. It is
    /// best-effort (errors are logged, not returned) because it doesn't affect
    /// the ability to query the just-saved sections, it only refines derived
    /// state. Safe to invoke on a background thread after
    /// `apply_sections_save` returns.
    pub fn apply_sections_finalize(&mut self) {
        self.apply_sections_finalize_with_progress(None);
    }

    /// Variant that emits phase markers to the supplied progress tracker
    /// so the UI can show "still recomputing indicators" instead of a
    /// frozen-looking 100% bar.
    pub fn apply_sections_finalize_with_progress(
        &mut self,
        progress: Option<&super::super::SectionDetectionProgress>,
    ) {
        if let Some(p) = progress {
            p.set_phase("recomputing_indicators", 1);
        }
        if let Err(e) = self.recompute_owed_indicators() {
            log::warn!(
                "veloqrs: [apply_sections_finalize] Indicator recomputation failed: {}",
                e
            );
        }
        self.fill_cutover_counts();
        if let Some(p) = progress {
            p.increment();
            p.set_phase("complete", 1);
            p.increment();
        }
    }

    /// Apply completed section detection results synchronously: hot save
    /// path followed by the deferred tail. Runs both stages in one call on the
    /// calling thread. Callers that want to keep the UI responsive during the tail should use `apply_sections_save` followed by
    /// `apply_sections_finalize` on a background thread.
    pub fn apply_sections(&mut self, sections: Vec<FrequentSection>) -> SqlResult<()> {
        self.apply_sections_save(sections)?;
        self.follow_committed_groups();
        self.apply_sections_finalize();
        Ok(())
    }
}

impl PersistentEngine {
    /// Write the evidence cache and its folded-id shadow beside the config
    /// digest they were folded under.
    ///
    /// Best effort. The cache is a re-derivable shortcut, so a write that
    /// fails costs one cold rebatch on the next open and nothing else. It is
    /// never allowed to fail an apply that already saved its catalogue.
    ///
    /// Cost scales worse than the pool, so it is quoted at a size rather than
    /// per activity. Measured on the lifecycle corpus, the named body is 301 KB
    /// at 24 activities, 2.0 MB at 120 and 7.6 MB at 480, and the deflated row
    /// written is 79 KB, 435 KB and 1.5 MB, which is 3.3, 3.6 and 3.1 KB each.
    /// Before the row was deflated its write took 0.7 to 0.9 ms at 24, 5.3 to
    /// 8.6 at 120 and 25.7 to 28.8 at 480, in release on a desktop. The apply
    /// already runs off the main thread, and the alternative it buys back is a
    /// whole cold rebatch.
    ///
    /// `benches/evidence_cache_write_cost.rs` takes the write figures and
    /// `benches/evidence_cache_decode_cost.rs` the sizes and first-read cost.
    pub(crate) fn persist_evidence_cache(&mut self) {
        self.ensure_evidence_cache_restored();
        if self.cache_folded_ids.is_empty() {
            self.clear_persisted_evidence_cache();
            return;
        }
        let cache = Arc::clone(&self.section_evidence_cache);
        let folded = Arc::clone(&self.cache_folded_ids);
        self.evidence_row_current = self.persist_evidence_blob(&cache, &folded);
    }

    /// Persist a mid-fold checkpoint in place of the last completed cache.
    /// The in-memory cache is untouched: the run that sent it still owns
    /// the catalogue until it applies. If the process dies first, the next
    /// launch restores this and the next detect cuts only what is left.
    pub fn persist_evidence_checkpoint(&mut self, update: &CacheUpdate) {
        if update.folded_ids.is_empty() {
            return;
        }
        self.persist_evidence_blob(&update.cache, &update.folded_ids);
    }

    /// Clusters the cache still owes a cut, a restored checkpoint's debt.
    pub fn evidence_cache_dirty_clusters(&mut self) -> usize {
        self.evidence_cache_debt()
    }

    /// Whether a pooled activity (see [`Self::detect_pool_ids`]) or a restored
    /// checkpoint still needs
    /// detection, or the section registry holds a view the saved catalogue
    /// does not show yet.
    pub fn detection_owed(&mut self) -> bool {
        self.detect_pool_ids()
            .iter()
            .any(|id| !self.processed_activity_ids.contains(id))
            || self.evidence_cache_debt() > 0
            || self.section_identity_owes_apply()
    }

    /// Returns whether the row now holds `cache`.
    fn persist_evidence_blob(
        &mut self,
        cache: &SectionEvidenceCache,
        folded_ids: &HashSet<String>,
    ) -> bool {
        let digest = super::section_config_digest(&self.section_config);
        match encode_evidence_row(cache, folded_ids, digest) {
            Some(row) => self.write_evidence_row(&row),
            None => false,
        }
    }

    /// The digest the cache would be filed under right now.
    ///
    /// Exposed so a caller can read it under a short lock, encode the blob off
    /// the lock, and come back only for the write.
    pub fn evidence_config_digest(&self) -> String {
        super::section_config_digest(&self.section_config)
    }

    /// Drop the in-memory evidence cache when the stored row holds it, so the
    /// next read restores it from there. Returns whether anything was dropped.
    ///
    /// A cache the row does not hold is kept: a failed write, a checkpoint
    /// written over it, or a fold newer than the row would cost a cold
    /// rebatch to rebuild, against a decode for one the row does hold.
    /// Measured after one detect at 1,181 activities, the cache held 42.7 MB
    /// in memory and its row 15.0 MB.
    pub fn release_evidence_cache(&mut self) -> bool {
        if !self.evidence_cache_restored
            || !self.evidence_row_current
            || self.cache_folded_ids.is_empty()
        {
            return false;
        }
        self.mark_evidence_cache_unrestored();
        true
    }

    pub(crate) fn mark_evidence_cache_unrestored(&mut self) {
        self.forget_evidence_cache_in_memory();
        self.evidence_cache_restored = false;
    }

    fn ensure_evidence_cache_restored(&mut self) {
        if !self.evidence_cache_restored {
            self.restore_evidence_cache();
        }
    }

    pub(crate) fn evidence_cache(&mut self) -> (&SectionEvidenceCache, &HashSet<String>) {
        self.ensure_evidence_cache_restored();
        (&*self.section_evidence_cache, &*self.cache_folded_ids)
    }

    /// The evidence cache and its folded-id shadow as handles a detection
    /// worker can hold while the engine keeps reading them. Taking one copies
    /// nothing; the worker copies the cache when it folds.
    #[doc(hidden)]
    pub fn shared_evidence_cache(&mut self) -> (Arc<SectionEvidenceCache>, Arc<HashSet<String>>) {
        self.ensure_evidence_cache_restored();
        (
            Arc::clone(&self.section_evidence_cache),
            Arc::clone(&self.cache_folded_ids),
        )
    }

    /// How many times a detection worker has copied the evidence cache to
    /// fold into, process-wide, so a test can tell a run that copied it from
    /// one that only shared it.
    #[doc(hidden)]
    pub fn evidence_cache_copies() -> u64 {
        EVIDENCE_CACHE_COPIES.load(Ordering::Relaxed)
    }

    /// Every activity id, sorted by the activities primary key so the
    /// detector reads its pool in a deterministic order.
    fn sorted_activity_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.activity_metadata.keys().cloned().collect();
        ids.sort();
        ids
    }

    /// The activities a detect reads: every one with metadata, less the
    /// tracks whose elevation is still owed while the download can run.
    ///
    /// A pool that mixes tracks with elevation and tracks without lets a flat
    /// track veto a real climb, and the section that results takes a durable
    /// id. A track held out is never marked processed, so the detect that
    /// follows its elevation folds it. With no credential the download cannot
    /// run, so nothing is owed and the pool is the whole library, as it is
    /// for a track no queue will ever ask about. The one owner of this
    /// choice, for the detect, its idle test and the cutover's unprocessed
    /// check alike.
    pub(crate) fn detect_pool_ids(&self) -> Vec<String> {
        let mut ids = self.sorted_activity_ids();
        if !crate::net::sync::credentials_held() {
            return ids;
        }
        match crate::net::elevation_backfill::pooled_elevation_owed_ids(&self.db) {
            Ok(owed) if !owed.is_empty() => ids.retain(|id| !owed.contains(id)),
            Ok(_) => {}
            Err(err) => log::warn!(
                "veloqrs: [SectionDetection] elevation queue unreadable, pooling every track: {}",
                err
            ),
        }
        ids
    }

    fn evidence_cache_debt(&mut self) -> usize {
        if self.evidence_cache_restored {
            return self.section_evidence_cache.dirty_clusters();
        }
        let row: Option<(String, Option<i64>)> = self
            .db
            .query_row(
                "SELECT config_digest, dirty_clusters FROM evidence_cache WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .ok();
        match row {
            None => {
                self.evidence_cache_restored = true;
                0
            }
            Some((digest, _)) if digest != super::section_config_digest(&self.section_config) => {
                self.clear_persisted_evidence_cache();
                self.evidence_cache_restored = true;
                0
            }
            Some((_, Some(count))) => usize::try_from(count).unwrap_or(0),
            Some((_, None)) => self.evidence_cache().0.dirty_clusters(),
        }
    }
}

/// Why a detected section cannot enter the visible catalogue, or `None` if
/// it can. `exempt` is a section the catalogue keeps whatever its support: a
/// hand-drawn one, or one the athlete pinned. Both causes leave it with no junction rows and a "0 visits" card,
/// but they are different faults wanting different investigations: no
/// portions at all is the detector emitting nothing to traverse, unpooled
/// members are ordinary churn as activities leave the pool. One message for
/// both hid the first behind the second.
fn drop_reason(exempt: bool, portions: usize, any_pooled: bool) -> Option<&'static str> {
    if exempt {
        return None;
    }
    if portions == 0 {
        return Some("it has no portions to traverse");
    }
    if !any_pooled {
        return Some("none of its portions belong to a pooled activity");
    }
    None
}

#[cfg(test)]
#[path = "tests/detection_install.rs"]
mod detection_install_tests;

#[cfg(test)]
mod tests {
    use super::*;

    use std::thread;

    /// Scenario: a detection is running when the athlete restores a backup.
    /// `destroy` cancels cooperatively, so a worker already past its last
    /// check reaches its apply anyway, and `with_persistent_engine` hands it
    /// whichever database is open by then. The restored file sits at the same
    /// path, so nothing in the worker could tell the two libraries apart.
    ///
    /// Expected behaviour: the apply is stamped with the install it started
    /// against and writes nothing into a later one.
    mod stale_applies {
        use super::*;
        use crate::persistence::{engine_install, with_persistent_engine};
        use crate::test_globals::{init_global_engine, serial_global_state};

        fn engine_groups_epoch() -> u64 {
            with_persistent_engine(|e| e.groups_dirty_epoch).expect("an engine")
        }

        fn groups_dirty() -> bool {
            with_persistent_engine(|e| e.groups_are_dirty()).expect("an engine")
        }

        fn store_activity(id: &str) {
            with_persistent_engine(|e| {
                e.add_activity(
                    id.to_string(),
                    vec![
                        crate::GpsPoint::new(51.5, -0.1),
                        crate::GpsPoint::new(51.51, -0.11),
                    ],
                    "Ride".to_string(),
                )
                .unwrap();
            })
            .expect("an engine");
        }

        fn mark_groups_clean() {
            with_persistent_engine(|e| e.groups_dirty = false).expect("an engine");
        }

        /// Scenario: an activity is stored while a detection run is in flight.
        /// Expected behaviour: the apply leaves the grouping owed, so the
        /// follow-up run regroups it instead of loading the old groups.
        #[test]
        fn an_activity_stored_during_a_run_is_still_owed_a_regroup_after_the_apply() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("detection_apply_store.db");
            mark_groups_clean();
            let epoch_at_spawn = engine_groups_epoch();

            store_activity("stored-during-run");
            assert!(groups_dirty());

            let applied = apply_on_worker(
                engine_install(),
                Vec::new(),
                None,
                &["a1".to_string()],
                &SectionDetectionProgress::new(),
                Some(false),
                epoch_at_spawn,
            );

            assert!(applied);
            assert!(groups_dirty(), "the store made during the run was cleared");
        }

        #[test]
        fn a_regroup_the_run_could_not_commit_stays_owed_after_the_apply() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("detection_apply_owed.db");
            mark_groups_clean();

            let applied = apply_on_worker(
                engine_install(),
                Vec::new(),
                None,
                &["a1".to_string()],
                &SectionDetectionProgress::new(),
                Some(true),
                engine_groups_epoch(),
            );

            assert!(applied);
            assert!(groups_dirty());
        }

        fn processed() -> Vec<String> {
            with_persistent_engine(|e| {
                e.processed_activity_ids
                    .iter()
                    .cloned()
                    .collect::<Vec<String>>()
            })
            .expect("an engine")
        }

        #[test]
        fn an_apply_from_the_library_before_a_restore_writes_nothing() {
            let _serial = serial_global_state();
            let _first = init_global_engine("detection_apply_first.db");
            let started_against = engine_install();

            // The restore: the old engine goes, another database opens.
            let _second = init_global_engine("detection_apply_second.db");
            assert_ne!(engine_install(), started_against);

            let applied = apply_on_worker(
                started_against,
                Vec::new(),
                None,
                &["a1".to_string()],
                &SectionDetectionProgress::new(),
                Some(false),
                engine_groups_epoch(),
            );

            assert!(
                !applied,
                "the run is lost, not applied into the new library"
            );
            assert!(
                processed().is_empty(),
                "a catalogue computed from the old library reached the restored one"
            );
        }

        #[test]
        fn an_apply_into_the_library_it_started_against_still_lands() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("detection_apply_same.db");

            let applied = apply_on_worker(
                engine_install(),
                Vec::new(),
                None,
                &["a1".to_string()],
                &SectionDetectionProgress::new(),
                Some(false),
                engine_groups_epoch(),
            );

            assert!(applied, "the stamp must not refuse the run it belongs to");
            assert_eq!(processed(), vec!["a1".to_string()]);
        }
    }

    use crate::observer::recorder::Recorder;
    use crate::observer::set_observer;
    use crate::persistence::route_identity::restore_identity;
    use crate::test_globals::serial_global_state;

    /// A worker that panics sends nothing, and `Died` is only ever visible to
    /// a drain the screens no longer tick. The guard is what makes that
    /// panic reach them, so it has to outlive the unwind.
    #[test]
    fn a_worker_that_panics_still_announces_its_end() {
        let _guard = serial_global_state();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        let (tx, _rx) = std::sync::mpsc::channel::<()>();
        let worker = thread::spawn(move || {
            let _ended = DetectionEnded::holding(tx);
            panic!("the detector fell over");
        });
        assert!(worker.join().is_err(), "the worker panicked");
        // The notice is queued and delivered on the announce thread, so the
        // join says the run ended and nothing yet says the observer heard.
        // Without this the assertion races the delivery and loses it under
        // load, which fails a merge battery for a branch that touched nothing
        // near here. It still fails when the notice never lands: the drain
        // returns as soon as the queue is empty either way.
        crate::observer::flush();

        assert_eq!(
            recorder.events(),
            vec!["detection_applied"],
            "a dead worker still ends the run on screen"
        );
        crate::observer::flush();
        set_observer(None);
    }

    fn group(id: &str, members: &[&str]) -> RouteGroup {
        RouteGroup {
            group_id: id.to_string(),
            representative_id: members[0].to_string(),
            activity_ids: members.iter().map(|s| s.to_string()).collect(),
            sport_type: "Ride".to_string(),
            bounds: None,
            custom_name: None,
            best_time: None,
            avg_time: None,
            best_pace: None,
            best_activity_id: None,
        }
    }

    /// Two well-separated tracks, so the grouping returns two groups whose ids
    /// are the Union-Find roots the members happen to produce, not the stable ids.
    fn store_signatures(engine: &PersistentEngine) {
        for (id, base_lat) in [("a1", 40.0_f64), ("a2", 40.0), ("b1", 50.0)] {
            engine
                .db
                .execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                     VALUES (?, 'Ride', ?, ?, 10.0, 10.0)",
                    params![id, base_lat, base_lat + 0.04],
                )
                .unwrap();
            let points: Vec<GpsPoint> = (0..40)
                .map(|i| GpsPoint::new(base_lat + i as f64 * 0.001, 10.0))
                .collect();
            let sig = RouteSignature {
                activity_id: id.to_string(),
                start_point: points[0],
                end_point: *points.last().unwrap(),
                bounds: Bounds::from_points(&points).unwrap(),
                center: Bounds::from_points(&points).unwrap().center(),
                total_distance: 4000.0,
                points,
            };
            engine.store_signature(id, &sig).unwrap();
        }
    }

    fn names(conn: &Connection) -> HashMap<String, String> {
        let mut stmt = conn
            .prepare("SELECT route_id, custom_name FROM route_names")
            .unwrap();
        let rows = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap();
        rows.filter_map(|r| r.ok()).collect()
    }

    /// The background writer is handed the same catalogue back under fresh
    /// Union-Find root ids, which is what the grouping emits. It must carry the
    /// stable ids, so the user's route name stays attached, rather than persist
    /// the roots raw and orphan it.
    #[test]
    fn background_save_carries_stable_ids_and_names() {
        let _serial = crate::test_globals::serial_global_state();
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine.groups = vec![group("r_1", &["a1", "a2"]), group("r_2", &["b1"])];
        engine.route_identity_reseed();
        store_signatures(&engine);
        engine.save_groups().unwrap();
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO route_names (route_id, custom_name) VALUES (?, ?)",
                params!["r_1", "Morning loop"],
            )
            .unwrap();

        let prior = engine.groups.clone();
        recompute_and_save_groups(
            &engine.db,
            crate::persistence::engine_install(),
            &MatchConfig::default(),
            &crate::persistence::regroup::HeldCatalogue {
                groups: &prior,
                generation: engine.group_generation,
                moved_tracks: &HashSet::new(),
                reach: &engine.spatial_index,
            },
        );

        let saved: HashSet<String> = {
            let mut stmt = engine.db.prepare("SELECT id FROM route_groups").unwrap();
            let rows = stmt.query_map([], |row| row.get::<_, String>(0)).unwrap();
            rows.filter_map(|r| r.ok()).collect()
        };
        assert_eq!(
            saved,
            ["r_1".to_string(), "r_2".to_string()].into_iter().collect(),
            "the background writer must persist the stable ids, not the UF roots"
        );
        assert_eq!(
            names(&engine.db).get("r_1").map(String::as_str),
            Some("Morning loop"),
            "the user's name must still be keyed to a live route"
        );
        assert!(
            restore_identity(&engine.db).is_some(),
            "the registry must commit with the groups it describes"
        );
    }

    fn evidence_rows(engine: &PersistentEngine) -> i64 {
        engine
            .db
            .query_row("SELECT COUNT(*) FROM evidence_cache", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn a_cache_written_under_another_detector_revision_is_rejected() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let current = codec::serialize_named(&SectionEvidenceCache::new()).unwrap();
        let previous = super::super::section_config_digest_at(
            &engine.section_config,
            super::super::DETECTOR_REVISION + 1,
        );
        engine
            .db
            .execute(
                "INSERT INTO evidence_cache (id, config_digest, folded_ids, cache, updated_at)
                 VALUES (1, ?1, ?2, ?3, 0)",
                params![
                    previous,
                    codec::tag_blob(
                        EVIDENCE_CACHE_BLOB_VERSION,
                        codec::serialize_gps_composite(&vec!["a1".to_string()]).unwrap(),
                    ),
                    codec::tag_blob(EVIDENCE_CACHE_BLOB_VERSION, current)
                ],
            )
            .unwrap();

        assert!(!engine.restore_evidence_cache());
        assert!(engine.cache_folded_ids.is_empty());
        assert_eq!(evidence_rows(&engine), 0);
    }

    #[test]
    fn checkpoint_is_not_owed_for_the_last_cluster_of_a_short_run() {
        use std::time::Duration;
        let short = CHECKPOINT_EVERY - Duration::from_millis(1);
        // A run that cuts its only cluster inside the interval writes its
        // evidence once, in the apply.
        assert!(!checkpoint_due(1, 1, 0, short, short));
        // A run that has lasted the interval keeps the last-cluster checkpoint
        // even when the previous one was just taken.
        assert!(checkpoint_due(
            9,
            9,
            8,
            Duration::from_millis(10),
            CHECKPOINT_EVERY
        ));
        // The throttle for the middle of a run is unchanged, and no progress
        // earns nothing.
        assert!(!checkpoint_due(3, 9, 2, short, CHECKPOINT_EVERY * 5));
        assert!(checkpoint_due(3, 9, 2, CHECKPOINT_EVERY, CHECKPOINT_EVERY));
        assert!(!checkpoint_due(9, 9, 9, CHECKPOINT_EVERY, CHECKPOINT_EVERY));
    }
}
