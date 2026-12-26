//! Background section detection and application.

#[cfg(test)]
use crate::GpsPoint;
use crate::observer::Announcement;
use crate::persistence::codec;
use crate::persistence::schema_info;
use crate::{FrequentSection, SectionEvidenceCache};

mod apply;
mod background;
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

use super::super::job_runs::{record_job_mark, record_keyed_job_run, record_keyed_job_run_detail};
#[cfg(test)]
use super::super::regroup::recompute_and_save_groups;
use super::super::regroup::{GroupSave, HeldCatalogue, recompute_and_save_groups_for_detection};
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
/// The fold reads the new ids, the clusters they route into, and every
/// cluster that already owes a cut, as one a removal leaves. So the plan is
/// those, and a detect with nothing new still plans when a cluster owes one.
///
/// None is the honest answer in four cases, and each of them is the safe one:
/// a cold cache, where every id is new and the plan is the pool anyway; nothing
/// new and nothing owed, where there is nothing to plan from; a new id whose
/// metadata carries no bounds, where nothing can be routed for it; and a plan
/// that saves nothing, where narrowing costs a branch and buys a track.
///
/// The bucket key mirrors the fold's own: one pooled bucket under
/// `pool_sports`, which is the default, and the activity's own sport otherwise.
/// A sport the cache has never seen answers with no clusters, which is right:
/// its first activity routes into a cluster that does not exist yet.
pub(super) fn plan_pool(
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
    // A cluster a removal emptied owes a cut with no member to read, so the
    // debt is counted by cluster, not by the members it names.
    let owes_cut = cache.dirty_clusters() > 0;
    if new_ids.len() == activity_ids.len() || (new_ids.is_empty() && !owes_cut) {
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

    let mut wanted: std::collections::BTreeSet<String> =
        cache.dirty_member_ids().into_iter().collect();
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
    key: &super::super::job_runs::RunKey,
) -> (Vec<RouteGroup>, GroupSave) {
    let (groups, save) =
        recompute_and_save_groups_for_detection(conn, install, match_config, held, key);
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
    let moved =
        || install != super::super::HELD_ENGINE && super::super::engine_install() != install;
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
    let prepare_started = std::time::Instant::now();
    let batch = batch.map(|(sections, update)| {
        let encoded = encode_cache_for_apply(update.as_ref());
        let prepared = replay_off_lock(install, &sections, update.as_ref());
        (sections, update, encoded, prepared)
    });
    progress.note_phase("writing", prepare_started.elapsed().as_millis());
    // The run's key, and what the worker measured of it. A run that applies
    // writes its history row in the transaction that writes its changes; an
    // idle one writes it on its own below.
    let run = DetectionRun {
        key: super::super::job_runs::RunKey::from_stored(progress.run_key.clone()),
        handled: activity_ids.len().try_into().unwrap_or(u32::MAX),
        unreadable: progress.unreadable_ids(),
        started_at: Some(progress.started_at),
        phases: progress.phases(),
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
                run.unreadable.clone(),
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

/// Record a run that wrote no catalogue, so changed no section: `handled`
/// activities compared and `unreadable` whose tracks did not read, which a
/// later run tries again. An `idle` run found nothing new, so it leaves its
/// last-run mark and no history row.
pub(crate) fn record_applied_run(
    conn: &Connection,
    handled: u32,
    unreadable: Vec<String>,
    started_at: i64,
    idle: bool,
) {
    let run = DetectionRun {
        key: super::super::job_runs::RunKey::mint(),
        handled,
        unreadable,
        started_at: Some(started_at),
        phases: Vec::new(),
    };
    let job = run.job_run(&super::identity::SectionChangeCounts::default());
    if idle {
        record_job_mark(conn, &job);
    } else {
        record_keyed_job_run(conn, &job, run.started_at, &run.key);
    }
}

/// A detection run whose catalogue save writes its history row: its key and
/// what the caller measured of it. The section changes it made are counted
/// by the save from the ledger rows that carry the run's key, so the row and
/// the changes cannot disagree.
pub(crate) struct DetectionRun {
    pub(crate) key: super::super::job_runs::RunKey,
    /// The activities the run compared: its whole pool.
    pub(crate) handled: u32,
    /// The activities whose tracks did not read, which a later run retries.
    pub(crate) unreadable: Vec<String>,
    /// When the run started, in epoch milliseconds.
    pub(crate) started_at: Option<i64>,
    /// Where the run's time went, tokens from `PHASE_TOKENS`.
    pub(crate) phases: Vec<(&'static str, u64)>,
}

impl DetectionRun {
    /// What the run says beyond its counts: where its time went.
    pub(crate) fn detail(&self) -> super::super::job_runs::RunDetail {
        super::super::job_runs::RunDetail {
            phases: self.phases.clone(),
            ..Default::default()
        }
    }

    /// A detect applied in one call, which measures nothing of its pool: it
    /// starts now and handles what its save counts.
    pub(crate) fn applied_now() -> Self {
        Self {
            key: super::super::job_runs::RunKey::mint(),
            handled: 0,
            unreadable: Vec::new(),
            started_at: Some(super::super::attempts::now_ms()),
            phases: Vec::new(),
        }
    }

    /// The activities whose tracks did not read.
    pub(crate) fn failed(&self) -> u32 {
        self.unreadable.len().try_into().unwrap_or(u32::MAX)
    }

    /// What the run names: the activities that arrived to start it and those
    /// whose tracks did not read.
    pub(crate) fn items(
        &self,
        arrived: &std::collections::BTreeSet<String>,
    ) -> Vec<super::super::job_runs::RunItem> {
        use super::super::job_runs::{FfiRunEnd, RunItem, RunItemRole};
        let triggers = arrived
            .iter()
            .map(|id| RunItem::activity(RunItemRole::Trigger, id.as_str()));
        let failed = self.unreadable.iter().map(|id| {
            RunItem::activity(RunItemRole::Failed, id.as_str())
                .with_reason(FfiRunEnd::OutOfReach.token())
        });
        triggers.chain(failed).collect()
    }

    /// The history row of the run, with the section changes it made.
    pub(crate) fn job_run(
        &self,
        counts: &super::identity::SectionChangeCounts,
    ) -> super::super::job_runs::JobRun {
        use super::super::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome};
        let unreadable = self.failed();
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
        let pool = self.detect_pool_ids();
        pool.iter()
            .any(|id| !self.processed_activity_ids.contains(id))
            || self.evidence_debt_due(&pool)
            || self.section_identity_owes_apply()
    }

    /// Whether the cache's debt should start a detect now. A cluster a
    /// replaced track was taken out of is paid by the detect that folds the
    /// track again, so while that track is held out of `pool` for its
    /// elevation the debt waits for it, rather than cutting the ground
    /// without it first and again once it joins.
    fn evidence_debt_due(&mut self, pool: &[String]) -> bool {
        if self.evidence_cache_debt() == 0 {
            return false;
        }
        let pooled: HashSet<&String> = pool.iter().collect();
        let library = &self.activity_metadata;
        self.cache_returns_owed
            .retain(|id| library.contains_key(id) && !pooled.contains(id));
        self.cache_returns_owed.is_empty()
    }

    /// Returns whether the row now holds `cache`.
    pub(super) fn persist_evidence_blob(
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
