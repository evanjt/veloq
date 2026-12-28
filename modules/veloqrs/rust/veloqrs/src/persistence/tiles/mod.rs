//! Heatmap tile generation for PersistentEngine.
//!
//! Tile generation runs on a background thread with its own SQLite connection,
//! following the same pattern as section detection. The engine mutex is held
//! only briefly to extract metadata (db_path, tiles_path, activity bounds).

use super::attempts::{Claim, JobKey, Release, now_ms};
use super::codec::TrackRead;
use super::{PersistentEngine, TileGenerationHandle};
use crate::observer::Announcement;
use crate::persistence::sql::{FailedChunk, IN_LIST_CHUNK, TrackChunkEvent, read_track_chunks};
use crate::poison::{Recover, RecoverRw};
use log::info;
use rayon::prelude::*;
use rusqlite::Connection;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, RwLock, TryLockError};
use std::time::{Duration, Instant};
use tracematch::{Bounds, GpsPoint};

mod kept;
mod markers;
mod on_request;
pub(crate) mod pass;
mod test_hooks;

pub use self::kept::*;
pub(crate) use self::markers::*;
pub use self::on_request::*;
pub use self::pass::*;
use self::test_hooks::*;
#[cfg(any(test, feature = "synthetic"))]
pub use self::test_hooks::*;

/// Tile format version - increment when tile size, zoom range, or rendering changes.
/// Triggers automatic cache clear + regeneration on app upgrade.
pub(crate) const TILE_FORMAT_VERSION: &str = "13";

/// The bytes on disk the tiles drawn on request may hold. About 8,000 deep
/// tiles of one 4 KiB block each, which is on the order of a hundred distinct
/// views at the deepest zooms.
pub(crate) const DEEP_TILE_BUDGET: u64 = 32 * 1024 * 1024;

/// A smaller budget a test sets, so it can pass it without drawing 32 MiB.
#[cfg(any(test, feature = "synthetic"))]
static DEEP_TILE_BUDGET_OVERRIDE: AtomicU64 = AtomicU64::new(0);

/// Hold the tiles drawn on request under `bytes` rather than
/// [`DEEP_TILE_BUDGET`], or under it again with `None`.
#[cfg(any(test, feature = "synthetic"))]
#[doc(hidden)]
pub fn set_deep_tile_budget(bytes: Option<u64>) {
    DEEP_TILE_BUDGET_OVERRIDE.store(bytes.unwrap_or(0), Ordering::Release);
}

fn deep_tile_budget() -> u64 {
    #[cfg(any(test, feature = "synthetic"))]
    {
        let set = DEEP_TILE_BUDGET_OVERRIDE.load(Ordering::Acquire);
        if set > 0 {
            return set;
        }
    }
    DEEP_TILE_BUDGET
}

/// Counts the tiles of the first band as the workers finish them, and says
/// once when the last of them is on disk.
///
/// A source reload is the only thing that makes the map ask again for a tile
/// it was told was missing, so the screen's tiles are visible only from the
/// next announcement. Held back to the end of the pass, that is the length of
/// the whole sweep whatever the viewport holds; sent when the first band is
/// done, it is the length of that band.
struct FirstBandDrawn {
    remaining: AtomicU32,
}

impl FirstBandDrawn {
    /// Waits on `size` tiles. A band that is empty or is the whole pass has no
    /// early moment: the end of the pass announces it.
    fn new(size: usize, total: usize) -> Self {
        let waits = size > 0 && size < total;
        Self {
            remaining: AtomicU32::new(if waits { size as u32 } else { 0 }),
        }
    }

    /// True for exactly one call: the one that finishes the band.
    fn tile_done(&self, in_first_band: bool) -> bool {
        in_first_band
            && self
                .remaining
                .try_update(Ordering::AcqRel, Ordering::Acquire, |n| n.checked_sub(1))
                .is_ok_and(|before| before == 1)
    }
}

/// Every activity's track, placed on the map, plus the ones whose stored blob
/// did not decode.
struct LoadedTracks<T = crate::heatmap::raster::ProjectedTrack> {
    tracks: HashMap<String, Arc<T>>,
    corrupt: Vec<(String, String)>,
    /// Activities whose chunk could not be queried, so nothing says whether
    /// they hold a track. Unlike `corrupt`, a later read may well resolve them.
    unresolved: usize,
}

/// What one background tile run produced. `corrupt` is the number of
/// activities whose stored track did not decode, so the caller can tell a
/// complete tile set from one drawn over part of the library.
///
/// This is the one owner of whether the run's dirty marker may clear: see
/// [`TileGeneration::leaves_set_dirty`].
#[derive(Debug, Default, Clone)]
struct TileGeneration {
    generated: u32,
    corrupt: usize,
    /// The activities counted in `corrupt`.
    corrupt_ids: Vec<String>,
    /// Activities whose tracks could not be read this time, through no fault
    /// of the track itself.
    unresolved: usize,
    /// The database could not be opened, so nothing was read or drawn.
    database_failed: bool,
    /// Tiles the pass drew but could not save or mark.
    undrawn: u32,
    /// The athlete stopped it. The counts are what it managed, not what it
    /// owed, so nothing downstream may read a cancelled run as a finished one.
    cancelled: bool,
}

impl TileGeneration {
    /// A run that could not save a tile, open the database or read a chunk of
    /// tracks left ground undrawn that no later sweep will name, so the set
    /// stays dirty and the swept record stays with it. A cancelled run is
    /// the other reason, and an undecodable track is not one.
    fn leaves_set_dirty(&self) -> bool {
        self.cancelled || self.undrawn > 0 || self.unresolved > 0 || self.database_failed
    }
}

/// What the map's tile reader needs, readable without the engine lock.
///
/// The WebView's request interceptor runs on a background thread with no
/// JavaScript context and no business taking the engine's lock: a tile the map
/// is drawing would then queue behind whatever a sync is writing. It needs the
/// tiles directory to read a drawn tile, and to draw a deep one it has not got
/// it needs the database and every activity's bounds. A new value is
/// published whole whenever the path or the catalogue changes, so a reader
/// holding the old one can tell, by identity, that what it drew from moved.
static HEATMAP_SOURCE: RwLock<Option<Arc<HeatmapSource>>> = RwLock::new(None);

pub(super) struct HeatmapSource {
    pub(super) dir: String,
    pub(super) db_path: String,
    pub(super) bounds: Arc<rstar::RTree<super::ActivityBoundsEntry>>,
    /// The activities the athlete hid. The bounds are shared with readers that
    /// have no business with the choice, so a tile draw leaves these out
    /// itself.
    pub(super) hidden: Arc<HashSet<String>>,
}

pub(super) fn publish_heatmap_source(source: Option<HeatmapSource>) {
    let source = source.map(Arc::new);
    let mut held = HEATMAP_SOURCE.write_recover();
    *held = source.clone();
    // Under the same lock, so what is held in memory never answers for one
    // catalogue while the reader is handed another.
    kept::follow(source);
}

/// Serve the tiles under `dir` as the heatmap source, or none, for a test in
/// another module that reads a tile through the engine's own lookup.
#[cfg(test)]
pub(crate) fn serve_heatmap_dir_for_test(dir: Option<&Path>) {
    publish_heatmap_source(dir.map(|dir| HeatmapSource {
        dir: dir.to_string_lossy().into_owned(),
        db_path: String::new(),
        bounds: Arc::new(rstar::RTree::new()),
        hidden: Arc::new(HashSet::new()),
    }));
}

/// Publish `engine`'s own bounds and database as the heatmap source, for a
/// test in another module that reads what lies under a point.
#[cfg(test)]
pub(crate) fn serve_engine_for_test(engine: &super::PersistentEngine) {
    publish_heatmap_source(Some(HeatmapSource {
        dir: String::new(),
        db_path: engine.db_path.clone(),
        bounds: Arc::clone(&engine.spatial_index),
        hidden: Arc::clone(&engine.heatmap_hidden),
    }));
}

pub(super) fn heatmap_source() -> Option<Arc<HeatmapSource>> {
    match HEATMAP_SOURCE.read() {
        Ok(held) => held.clone(),
        Err(poisoned) => poisoned.into_inner().clone(),
    }
}

/// Where the athlete is looking, so the pass can draw that ground first.
///
/// Latitude, longitude and the zoom the camera is at. The pass otherwise
/// writes every zoom in full before the next one, so on a fresh install the
/// deepest tiles it draws of the viewport on screen are behind the whole
/// lower sweep. Set from the map when the camera settles and cleared when it
/// leaves, and read once per pass, so a camera that moves mid-pass changes
/// the next one rather than this one.
static TILE_PRIORITY: RwLock<Option<(f64, f64, u8)>> = RwLock::new(None);

/// Draw the ground around this point, at this zoom, before the rest.
pub fn set_tile_priority(latitude: f64, longitude: f64, zoom: u8) {
    let value =
        (latitude.is_finite() && longitude.is_finite()).then_some((latitude, longitude, zoom));
    match TILE_PRIORITY.write() {
        Ok(mut held) => *held = value,
        Err(poisoned) => *poisoned.into_inner() = value,
    }
}

/// Forget it: no screen is waiting on any particular ground.
pub fn clear_tile_priority() {
    match TILE_PRIORITY.write() {
        Ok(mut held) => *held = None,
        Err(poisoned) => *poisoned.into_inner() = None,
    }
}

fn tile_priority() -> Option<(f64, f64, u8)> {
    match TILE_PRIORITY.read() {
        Ok(held) => *held,
        Err(poisoned) => *poisoned.into_inner(),
    }
}

/// Tiles either side of the centre tile, at the zoom on screen, that count as
/// on screen. The heatmap is a 256-point raster, so a phone held upright shows
/// about two tiles across and four down: two each way covers it in either
/// orientation, from the centre the camera reports alone.
const PRIORITY_WINDOW_TILES: f64 = 2.0;

/// How late a tile may be drawn: 0 is the window on screen at the zoom it is
/// showing and one either side, 1 is the same window at another zoom, 2 is
/// everything else.
///
/// The window is the centre tile and [`PRIORITY_WINDOW_TILES`] round it at the
/// zoom shown, carried to every other zoom as the same ground. Three bands
/// and not a distance, because a distance orders tiles the athlete cannot see
/// as finely as the ones they can, and the point is only to get the screen
/// drawn first. A camera deeper than the pass draws counts as at the pass's
/// deepest zoom: the map draws its own zoom on request, and the pass's part
/// of the screen is the ground below it.
fn priority_rank(coord: (u8, u32, u32), priority: Option<(f64, f64, u8)>) -> u8 {
    let Some((lat, lon, zoom)) = priority else {
        return 0;
    };
    let zoom = zoom.min(crate::heatmap::raster::HeatmapConfig::DEFAULT.pass_max_zoom);
    let (z, x, y) = coord;
    // In world units, where the whole map is 0 to 1 each way, so tiles at any
    // zoom compare with the window drawn at the zoom shown.
    let shown = 2f64.powi(i32::from(zoom));
    let span = |centre: f64| {
        (
            (centre - PRIORITY_WINDOW_TILES) / shown,
            (centre + PRIORITY_WINDOW_TILES + 1.0) / shown,
        )
    };
    let (west, east) = span(crate::heatmap::raster::lon_to_tile_x(lon, zoom).floor());
    let (north, south) = span(crate::heatmap::raster::lat_to_tile_y(lat, zoom).floor());
    let tiles = 2f64.powi(i32::from(z));
    let (x, y) = (f64::from(x), f64::from(y));
    let covers = x / tiles < east
        && (x + 1.0) / tiles > west
        && y / tiles < south
        && (y + 1.0) / tiles > north;
    if !covers {
        return 2;
    }
    // One zoom either side: a double-tap lands on the next one, and drawing it
    // with the one on screen is what keeps the step sharp.
    if z.abs_diff(zoom) <= 1 { 0 } else { 1 }
}

/// The prefix of the folder a format change moves the old zoom folders into.
/// The leading dot keeps it apart from the zoom folders the map reads.
const RETIRED_PREFIX: &str = ".retired-";

/// Which thread each removal of the retired folders ran on, for the launch test.
#[cfg(test)]
static RETIRED_SWEEPS: Mutex<Vec<(PathBuf, std::thread::ThreadId)>> = Mutex::new(Vec::new());

#[cfg(test)]
fn retired_sweep_thread(base: &Path) -> Option<std::thread::ThreadId> {
    RETIRED_SWEEPS
        .lock_recover()
        .iter()
        .rev()
        .find(|(held, _)| held == base)
        .map(|(_, thread)| *thread)
}

/// Moves the zoom folders of the old format under `base` into one retired
/// folder inside it, so no old tile is read from its usual path. A move within
/// the set is a rename, which is quick, where the delete is not. Returns false
/// when a folder could not be moved, so the caller leaves the version stale.
fn retire_tile_zooms(base: &Path) -> bool {
    let zooms: Vec<PathBuf> = match std::fs::read_dir(base) {
        Ok(entries) => entries
            .flatten()
            .filter(|entry| {
                entry.file_name().to_string_lossy().parse::<u8>().is_ok() && entry.path().is_dir()
            })
            .map(|entry| entry.path())
            .collect(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return true,
        Err(e) => {
            log::warn!("[heatmap] Could not list the tiles at {:?}: {}", base, e);
            return false;
        }
    };
    if zooms.is_empty() {
        return true;
    }
    let retired = base.join(format!("{RETIRED_PREFIX}{}", now_ms()));
    if let Err(e) = std::fs::create_dir_all(&retired) {
        log::warn!(
            "[heatmap] Could not make the retired tiles folder {:?}: {}",
            retired,
            e
        );
        return false;
    }
    for zoom in zooms {
        let Some(name) = zoom.file_name() else {
            continue;
        };
        if let Err(e) = std::fs::rename(&zoom, retired.join(name)) {
            log::warn!("[heatmap] Could not retire the tiles at {:?}: {}", zoom, e);
            return false;
        }
    }
    true
}

/// Removes the retired folders under `base` on a background thread.
fn remove_retired_tiles_detached(base: &Path) {
    let base = base.to_path_buf();
    crate::threads::spawn_background("veloq-retired", move || {
        remove_retired_tiles(&base);
    });
}

/// Removes every retired folder under `base`. One that cannot be removed stays
/// for the next launch, which sweeps it again.
fn remove_retired_tiles(base: &Path) -> usize {
    #[cfg(test)]
    RETIRED_SWEEPS
        .lock_recover()
        .push((base.to_path_buf(), std::thread::current().id()));
    let Ok(entries) = std::fs::read_dir(base) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if !entry
            .file_name()
            .to_string_lossy()
            .starts_with(RETIRED_PREFIX)
            || !path.is_dir()
        {
            continue;
        }
        match std::fs::remove_dir_all(&path) {
            Ok(()) => removed += 1,
            Err(e) => log::warn!(
                "[heatmap] Could not remove the retired tiles at {:?}: {}",
                path,
                e
            ),
        }
    }
    removed
}

impl PersistentEngine {
    /// Check whether heatmap tiles need (re)generation.
    /// Returns true if the dirty marker exists or no version file is present (first time / cache cleared).
    pub fn is_heatmap_dirty(&self) -> bool {
        let Some(ref path) = self.heatmap_tiles_path else {
            return false;
        };
        let base = Path::new(path);
        // No version file → first time or OS cleared cache → needs generation
        if !base.join("version.txt").exists() {
            return true;
        }
        // Dirty marker present → new data arrived since last generation
        base.join(DIRTY_MARKER).exists()
    }

    /// Mark heatmap tiles as needing regeneration.
    /// Writes a `.dirty` marker file in the tiles directory.
    pub fn mark_heatmap_dirty(&self) {
        let Some(ref path) = self.heatmap_tiles_path else {
            return;
        };
        write_dirty_marker(Path::new(path));
    }

    /// Set the filesystem path where heatmap tiles are stored.
    /// Called once from JS at engine init time.
    /// If the engine already has activities and tiles are stale, spawns background generation.
    pub fn set_heatmap_tiles_path(&mut self, path: String) {
        info!("[heatmap] Tiles path set to: {}", path);
        self.heatmap_tiles_path = Some(path.clone());
        self.publish_heatmap_source();
        crate::atomic_file::sweep_stale_temp_files_detached(Path::new(&path));

        // Check tile format version - clear stale tiles on upgrade
        let version_file = Path::new(&path).join("version.txt");
        let current_version = std::fs::read_to_string(&version_file).unwrap_or_default();
        if current_version.trim() != TILE_FORMAT_VERSION {
            info!(
                "[heatmap] Tile format changed ({:?} → {}), clearing stale tiles",
                current_version.trim(),
                TILE_FORMAT_VERSION
            );
            let retired = retire_tile_zooms(Path::new(&path));
            if let Err(e) = std::fs::create_dir_all(&path) {
                log::warn!(
                    "[heatmap] Failed to create tiles directory {:?}: {}",
                    path,
                    e
                );
            }
            // Stamp the version only once the old zooms are out of the way, so a
            // retire that failed is retried on the next launch rather than read as current.
            if retired && let Err(e) = std::fs::write(&version_file, TILE_FORMAT_VERSION) {
                log::warn!(
                    "[heatmap] Failed to write version file {:?}: {}",
                    version_file,
                    e
                );
            }
            // Format changed - mark dirty so generation runs
            self.mark_heatmap_dirty();
        }
        // The old tiles, and any left by a launch whose delete did not finish,
        // are removed off this thread.
        remove_retired_tiles_detached(Path::new(&path));

        // The deep tiles held are counted afresh from the tree, off the
        // caller, which is the JS thread at launch.
        super::deep_tiles::forget();
        let seeded = PathBuf::from(&path);
        crate::threads::spawn_background("veloq-deeptiles", move || {
            if heatmap_source().is_some_and(|source| Path::new(&source.dir) == seeded) {
                super::deep_tiles::seed(&seeded, on_request_zooms());
            }
        });

        // Only generate if tiles are stale (new data, format change, first time, or cache cleared).
        // Skips the expensive tile enumeration + file-existence checks on normal app restart.
        if !self.activity_metadata.is_empty() && self.is_heatmap_dirty() {
            info!("[heatmap] Tiles are stale - spawning background generation");
            self.start_tile_pass();
        } else if !self.activity_metadata.is_empty() {
            info!("[heatmap] Tiles are up to date - skipping generation");
        }
    }

    /// Start a pass over the catalogue as it stands and park its handle where
    /// the poll and the progress read it. Every pass the engine starts comes
    /// through here, and a thread that holds no engine asks through
    /// [`request_tile_pass`].
    ///
    /// Answers whether one started. A refusal while a pass runs costs nothing:
    /// whatever asked marked the set first, and the running pass sees the mark
    /// move and runs again when it ends.
    pub fn start_tile_pass(&self) -> bool {
        let Some(handle) = self.generate_tiles_background() else {
            return false;
        };
        *super::persistent_engine_ffi::TILE_GENERATION_HANDLE.lock_recover() = Some(handle);
        // The sync status carries the pass from here, and the screens that
        // render it read again on this rather than polling an idle engine.
        crate::observer::notify(Announcement::SyncProgress);
        true
    }

    /// Spawn background tile generation. Extracts metadata while holding &self
    /// (microseconds), then releases. The heavy work runs on a separate thread
    /// with its own SQLite connection.
    ///
    /// Returns None if no tiles path is configured, no activities exist, or a
    /// pass is already running. The engine spawns one at load when the set is
    /// stale, the sync when it stores tracks and each sweep when it ends, so
    /// they overlap on the ordinary shape of a cold launch that then syncs.
    /// Callers go through [`Self::start_tile_pass`] or [`request_tile_pass`],
    /// which park the handle.
    pub fn generate_tiles_background(&self) -> Option<TileGenerationHandle> {
        let requested = Instant::now();
        let tiles_path = self.heatmap_tiles_path.clone()?;
        let db_path = match self.worker_db_path("tile pass") {
            Ok(path) => path,
            Err(reason) => {
                log::error!("[heatmap] Not started: {reason}");
                return None;
            }
        };

        if self.activity_metadata.is_empty() {
            return None;
        }

        let cancel = super::CancelToken::new();
        let Some(pass) = TilePassGuard::claim(self, &cancel) else {
            info!("[heatmap] A tile pass is already running - not starting another");
            return None;
        };

        begin_sweep_log();

        // Extract all activity (id, bounds) pairs from in-memory metadata.
        // The background thread uses IDs to bulk-load GPS tracks and bounds
        // for an early tile/bounds intersection filter.
        // A hidden activity is left out here, so the pass never plans a tile
        // for ground only it covers.
        let activities: Vec<(String, Bounds)> = self
            .activity_metadata
            .iter()
            .filter(|(id, _)| !self.heatmap_hidden.contains(*id))
            .map(|(id, m)| (id.clone(), m.bounds))
            .collect();

        let (tx, rx) = mpsc::channel();
        let generated_counter = Arc::new(AtomicU32::new(0));
        let total_counter = Arc::new(AtomicU32::new(0));
        let gen_clone = generated_counter.clone();
        let total_clone = total_counter.clone();
        let worker_cancel = cancel.clone();
        let elapsed_nanos = Arc::new(AtomicU64::new(0));
        let worker_elapsed = elapsed_nanos.clone();

        // Captured before the pass so a sweep that marks the set dirty while
        // it runs is not cleared by it.
        let (started_on, swept) = read_dirty_state(Path::new(&tiles_path));
        // The engine this pass drew for, so the pass that follows it is asked
        // of the same one and not of a library signed in since.
        let install = super::engine_install();

        let started_at = crate::persistence::attempts::now_ms();
        crate::threads::spawn_background("veloq-tiles", move || {
            let mut remarked = false;
            let cancelled;
            let corrupt;
            let corrupt_ids;
            let unreadable_now;
            let undrawn;
            let ran_from = started_on.clone();
            let generated = {
                // The slot is held for the generation itself, and released
                // structurally, so a panic anywhere in the pass still frees it.
                let _pass = pass;
                let run = background_generate_tiles(
                    &db_path,
                    &tiles_path,
                    &activities,
                    &gen_clone,
                    &total_clone,
                    &worker_cancel,
                    swept.as_ref(),
                );
                // The pass ran, so the marker clears. Holding it for an
                // unreadable activity would re-run the whole pass at every
                // launch for as long as the row stays bad. The redraw the
                // incomplete tiles need is carried by the corrupt record
                // instead, which is scoped to the tiles those activities reach.
                //
                // A cancelled pass is the exception, and it must be: it left
                // ground undrawn on purpose, so clearing the marker would make
                // the heatmap permanently half-drawn.
                // Nor does a run that could not save a tile, open the database or
                // read a chunk of tracks: the tiles it owes are on no record
                // another pass would plan from.
                cancelled = run.cancelled;
                corrupt = run.corrupt;
                corrupt_ids = run.corrupt_ids.clone();
                unreadable_now = run.corrupt + run.unresolved;
                undrawn = run.undrawn;
                if run.cancelled {
                    info!(
                        "[heatmap] Pass cancelled after {} tiles, the set stays dirty",
                        run.generated
                    );
                } else if run.leaves_set_dirty() {
                    log::error!(
                        "[heatmap] Pass left {} tiles unsaved and {} activities unresolved, the set stays dirty",
                        run.undrawn,
                        run.unresolved
                    );
                } else {
                    remarked = clear_dirty_marker(&tiles_path, started_on);
                }
                if run.corrupt > 0 {
                    log::error!(
                        "[heatmap] Tile set is incomplete: {} activities were unreadable. The tiles they reach are redrawn on the next run.",
                        run.corrupt
                    );
                }
                run.generated
            };
            let _ = super::with_persistent_engine_for(install, |engine| {
                pass::record_tile_run(
                    &engine.db,
                    started_at,
                    pass::TileRun {
                        planned: total_clone.load(Ordering::SeqCst),
                        drawn: generated,
                        unreadable: u32::try_from(unreadable_now).unwrap_or(u32::MAX),
                        unreadable_ids: corrupt_ids,
                        undrawn,
                        cancelled,
                    },
                );
            });
            // Stored before the follow-up request and the count, so whoever
            // reads the count finds it, and before any wait on the receiver.
            worker_elapsed.store(
                u64::try_from(requested.elapsed().as_nanos()).unwrap_or(u64::MAX),
                Ordering::SeqCst,
            );
            // Something was stored, swept or removed while this pass worked,
            // and it planned from the library before that. The pass asked for
            // then was refused, so this is the one that asks again, from the
            // catalogue as it is now. Asked before the count is sent, so a
            // caller that waits out this pass finds the next one already in
            // the handle slot rather than an idle engine.
            // Decided again here, with the slot free: a mark written after the
            // end-of-run check had its own request refused by the slot.
            if follow_up_pass_owed(&tiles_path, &ran_from, remarked, cancelled) {
                info!("[heatmap] The set changed during the pass, drawing it again");
                request_tile_pass(&tiles_path, install);
            }
            // The slot is free before the count is sent, so a caller that
            // blocks on the receiver and then asks for another pass is not
            // refused by the one it just waited out.
            tx.send(generated).ok();
            // The worker owns no engine lock, so the announcement is safe to
            // make from here. A screen waiting on the pass hears it instead of
            // draining this receiver on a timer.
            crate::observer::notify(Announcement::TilesGenerated);
        });

        Some(TileGenerationHandle {
            receiver: rx,
            generated: generated_counter,
            total: total_counter,
            elapsed_nanos,
            cancel,
        })
    }

    /// Disable heatmap tile generation by clearing the tiles path.
    /// Prevents regeneration on next sync.
    pub fn clear_heatmap_tiles_path(&mut self) {
        info!("[heatmap] Tiles path cleared - generation disabled");
        self.heatmap_tiles_path = None;
        publish_heatmap_source(None);
        super::deep_tiles::forget();
    }

    /// Hand the map's tile reader the tiles path, the database and the
    /// catalogue's bounds as they stand. An engine with the heatmap off
    /// publishes nothing, so a second engine opened on a copy of the library
    /// cannot point the reader at the copy.
    pub(super) fn publish_heatmap_source(&self) {
        let Some(dir) = self.heatmap_tiles_path.clone() else {
            return;
        };
        publish_heatmap_source(Some(HeatmapSource {
            dir,
            db_path: self.db_path.clone(),
            bounds: Arc::clone(&self.spatial_index),
            hidden: Arc::clone(&self.heatmap_hidden),
        }));
    }

    /// Read the hidden set from `heatmap_hidden_activities`.
    pub(super) fn load_heatmap_hidden(&mut self) -> rusqlite::Result<()> {
        let mut statement = self
            .db
            .prepare("SELECT activity_id FROM heatmap_hidden_activities")?;
        let hidden = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<HashSet<_>>>()?;
        drop(statement);
        self.heatmap_hidden = Arc::new(hidden);
        self.publish_heatmap_source();
        Ok(())
    }

    /// Hide an activity from the heatmap, or show it again.
    ///
    /// The one-id form of [`Self::set_heatmap_hidden_many`].
    pub fn set_heatmap_hidden(&mut self, activity_id: &str, hidden: bool) -> rusqlite::Result<()> {
        self.set_heatmap_hidden_many(&[activity_id.to_string()], hidden)
    }

    /// Hide activities from the heatmap, or show them again, as one change.
    ///
    /// The choice is stored first, in one transaction, so a failure part-way
    /// leaves every id as it was. Then both tile paths see it: the pass reads
    /// the set when it collects activities, and the on-request draw reads the
    /// copy the source carries, which is published once for the whole call.
    /// The tiles the bounds of every activity that changed reach are swept in
    /// one sweep, which redraws them without the activities, or with them
    /// again. The activities stay in every list, statistic and section.
    ///
    /// An id the library does not hold is stored all the same: a sync that
    /// removes an activity and stores it again must not lose the choice. An
    /// id already in the state asked for changes nothing and sweeps nothing.
    pub fn set_heatmap_hidden_many(
        &mut self,
        activity_ids: &[String],
        hidden: bool,
    ) -> rusqlite::Result<()> {
        self.set_heatmap_hidden_at(activity_ids, hidden, None)
    }

    /// [`Self::set_heatmap_hidden_many`] with the time a hidden choice was made.
    /// A restore passes the time the record holds, so the choice keeps its
    /// date; `None` stamps the time now.
    pub(crate) fn set_heatmap_hidden_at(
        &mut self,
        activity_ids: &[String],
        hidden: bool,
        hidden_at: Option<i64>,
    ) -> rusqlite::Result<()> {
        let mut seen = HashSet::new();
        let changing: Vec<&String> = activity_ids
            .iter()
            .filter(|id| self.heatmap_hidden.contains(id.as_str()) != hidden)
            .filter(|id| seen.insert(id.as_str()))
            .collect();
        if changing.is_empty() {
            return Ok(());
        }
        super::climb_bests::in_connection_write_txn(&self.db, |conn| {
            let mut statement = conn.prepare_cached(if hidden {
                "INSERT OR IGNORE INTO heatmap_hidden_activities (activity_id, hidden_at)
                 VALUES (?1, COALESCE(?2, CAST(strftime('%s', 'now') AS INTEGER)))"
            } else {
                "DELETE FROM heatmap_hidden_activities WHERE activity_id = ?1"
            })?;
            for id in &changing {
                if hidden {
                    statement.execute(rusqlite::params![id.as_str(), hidden_at])?;
                } else {
                    statement.execute([id.as_str()])?;
                }
            }
            Ok(())
        })?;
        let mut set = (*self.heatmap_hidden).clone();
        for id in &changing {
            if hidden {
                set.insert((*id).clone());
            } else {
                set.remove(id.as_str());
            }
        }
        self.heatmap_hidden = Arc::new(set);
        self.publish_heatmap_source();
        let bounds: Vec<Bounds> = changing
            .iter()
            .filter_map(|id| self.activity_metadata.get(id.as_str()).map(|m| m.bounds))
            .collect();
        self.sweep_tiles_for(bounds, "heatmap visibility");
        Ok(())
    }

    /// The ids of the hidden activities, in order.
    pub fn heatmap_hidden_activity_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.heatmap_hidden.iter().cloned().collect();
        ids.sort_unstable();
        ids
    }

    /// The tiles path in force, or `None` when the athlete has the heatmap off.
    pub fn heatmap_tiles_path(&self) -> Option<&str> {
        self.heatmap_tiles_path.as_deref()
    }
}

/// Whether the athlete hid this activity from the heatmap, as committed.
pub fn is_heatmap_hidden(conn: &Connection, activity_id: &str) -> bool {
    conn.query_row(
        "SELECT 1 FROM heatmap_hidden_activities WHERE activity_id = ?1",
        [activity_id],
        |_| Ok(()),
    )
    .is_ok()
}

/// The hidden activities the library holds, the newest first, for the list
/// that shows each again. A hidden id the library does not hold has no name to
/// show and is left out; its choice stands for when the activity arrives.
pub fn heatmap_hidden_listing(conn: &Connection) -> Vec<crate::FfiHeatmapHiddenActivity> {
    let Ok(mut statement) = conn.prepare(
        "SELECT h.activity_id, m.name, m.sport_type, m.date
         FROM heatmap_hidden_activities h
         JOIN activity_metrics m ON m.activity_id = h.activity_id
         ORDER BY m.date DESC, h.activity_id",
    ) else {
        return Vec::new();
    };
    statement
        .query_map([], |row| {
            Ok(crate::FfiHeatmapHiddenActivity {
                activity_id: row.get(0)?,
                name: row.get(1)?,
                sport_type: row.get(2)?,
                date: row.get::<_, i64>(3)? as f64,
            })
        })
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

type LoadedTracksById = HashMap<String, Arc<crate::heatmap::raster::ProjectedTrack>>;
type TileKey = (u8, u32, u32);
type Tracks = Vec<Arc<crate::heatmap::raster::ProjectedTrack>>;

/// Which tracks reach which tiles, and how many tracks were swept to find out,
/// counted once per track and zoom.
///
/// With `swept` it plans only the ground sweeps changed: a track is swept at a
/// zoom only when its reach holds a swept tile, and only swept tiles are kept,
/// each with every track that reaches it, since all of those are swept too.
fn plan_tiles(
    activities: &[(String, Bounds)],
    tracks_by_id: &LoadedTracksById,
    config: &crate::heatmap::raster::HeatmapConfig,
    swept: Option<&SweptGround>,
) -> (HashMap<TileKey, Tracks>, usize) {
    let mut tile_tracks: HashMap<TileKey, Tracks> = HashMap::new();
    let mut sweeps = 0usize;
    for (id, bounds) in activities {
        let Some(track) = tracks_by_id.get(id) else {
            continue;
        };
        if track.is_empty() {
            continue;
        }
        for z in config.min_zoom..=config.pass_max_zoom {
            if let Some(ground) = swept {
                let reach = crate::heatmap::raster::reach_range_for_bounds(
                    bounds.min_lat,
                    bounds.max_lat,
                    bounds.min_lng,
                    bounds.max_lng,
                    z,
                );
                if !ground.reaches(&reach) {
                    continue;
                }
            }
            sweeps += 1;
            for coord in track.tiles_along(z) {
                if swept.is_some_and(|ground| !ground.holds(z, coord.0, coord.1)) {
                    continue;
                }
                tile_tracks
                    .entry((z, coord.0, coord.1))
                    .or_default()
                    .push(Arc::clone(track));
            }
        }
    }
    (tile_tracks, sweeps)
}

/// Generate heatmap tiles on a background thread.
/// Opens its own SQLite connection - does NOT touch PERSISTENT_ENGINE.
///
/// Pipeline (rewritten for Tier 1.1/1.3):
/// 1. Bulk-load every activity's GPS track and place it on the map once.
/// 2. Iterate activities × zooms, using polyline-swept tile enumeration to
///    build a `(z,x,y) → [Arc<track>]` map.
/// 3. Filter out tiles that already exist on disk (incremental safeguard).
/// 4. Parallel-generate each tile (rayon) + write PNG.
///
/// Strictly better than the old per-tile loop: GPS tracks are deserialized
/// once instead of once-per-tile, empty bbox tiles are never enumerated, and
/// the slow rasterisation+PNG encode parallelises across cores.
fn background_generate_tiles(
    db_path: &str,
    tiles_path: &str,
    activities: &[(String, Bounds)],
    generated_counter: &AtomicU32,
    total_counter: &AtomicU32,
    cancel: &super::CancelToken,
    swept: Option<&SweptGround>,
) -> TileGeneration {
    let start = std::time::Instant::now();
    let base = Path::new(tiles_path);
    let config = crate::heatmap::raster::HeatmapConfig::default();
    // Taken at the start, so a pass that returns before drawing drops it and
    // the waiting test hears that rather than hanging.
    #[cfg(any(test, feature = "synthetic"))]
    let (hold, hold_in_tile) = match TILE_PASS_HOLD.lock_recover().take() {
        Some((hold, HoldPoint::BeforeDrawing)) => (Some(hold), Mutex::new(None)),
        Some((hold, HoldPoint::InTile)) => (None, Mutex::new(Some(hold))),
        None => (None, Mutex::new(None)),
    };

    if activities.is_empty() {
        return TileGeneration::default();
    }

    // Open own SQLite connection (same pattern as section detection).
    let conn = match crate::persistence::library_file::open_library(
        db_path,
        crate::persistence::library_file::Access::Create,
    ) {
        Ok(c) => {
            let _ = crate::persistence::apply_write_pragmas(&c);
            c
        }
        Err(e) => {
            log::error!("[heatmap] Failed to open database: {}", e);
            return TileGeneration {
                database_failed: true,
                ..TileGeneration::default()
            };
        }
    };

    // --- Phase 1: bulk-load all GPS tracks into an Arc cache ----------------
    let previously_corrupt = read_corrupt_record(base);
    let load_started = std::time::Instant::now();
    let Some(LoadedTracks {
        tracks: tracks_by_id,
        corrupt,
        unresolved,
    }) = bulk_load_tracks(&conn, activities, FailedChunk::Mark)
    else {
        // Refused while the engine is suspended: nothing is written, so the
        // set stays dirty for the next pass.
        return TileGeneration {
            cancelled: true,
            ..TileGeneration::default()
        };
    };
    let load_ms = load_started.elapsed().as_millis();

    // Only a repaired track needs its ground redrawn. A track still unreadable
    // contributed nothing to the tiles that exist, which therefore still hold
    // the heat it laid down while it was readable, and redrawing without it
    // would drop that heat rather than restore it.
    let unreadable_now: HashSet<&str> = corrupt.iter().map(|(id, _)| id.as_str()).collect();
    let stale_ids: HashSet<&str> = previously_corrupt
        .iter()
        .map(|id| id.as_str())
        .filter(|id| !unreadable_now.contains(id))
        .collect();
    let stale_bounds: Vec<&Bounds> = activities
        .iter()
        .filter(|(id, _)| stale_ids.contains(id.as_str()))
        .map(|(_, bounds)| bounds)
        .collect();

    for (id, reason) in corrupt.iter().take(CORRUPT_ID_LOG_CAP) {
        log::error!(
            "[heatmap] activity {} omitted from the tile set, track unreadable: {}",
            id,
            reason
        );
    }
    if corrupt.len() > CORRUPT_ID_LOG_CAP {
        log::error!(
            "[heatmap] {} further activities omitted, tracks unreadable",
            corrupt.len() - CORRUPT_ID_LOG_CAP
        );
    }
    if !corrupt.is_empty() {
        log::error!(
            "[heatmap] {} of {} activities missing from the tile set: the heatmap is incomplete",
            corrupt.len(),
            activities.len()
        );
    }

    // The first safe point: the load is the longest stretch that cannot be
    // interrupted, and nothing has been written yet, so stopping here leaves
    // the tile set exactly as the pass found it.
    if cancel.is_cancelled() {
        return TileGeneration {
            cancelled: true,
            ..TileGeneration::default()
        };
    }

    // --- Phase 2: build (z,x,y) → [Arc<track>] via polyline sweep ------------
    let plan_started = std::time::Instant::now();
    // Unreadable tracks owe a redraw of ground no sweep recorded.
    let swept = swept.filter(|_| previously_corrupt.is_empty());
    let (tile_tracks, _) = plan_tiles(activities, &tracks_by_id, &config, swept);
    let plan_ms = plan_started.elapsed().as_millis();

    // --- Phase 3: filter existing, sort for deterministic progress ----------
    // A tile an unreadable activity reaches is redrawn even when it exists,
    // because what is on disk was drawn while that activity was missing.
    let mut redrawn = 0u32;
    let mut pending: Vec<(TileKey, Tracks)> = tile_tracks
        .into_iter()
        .filter(|(coord, _)| {
            if !crate::heatmap::raster::tile_exists(base, coord.0, coord.1, coord.2) {
                return true;
            }
            let stale = stale_bounds
                .iter()
                .any(|bounds| bounds_reach_tile(bounds, coord.0, coord.1, coord.2));
            if stale {
                redrawn += 1;
            }
            stale
        })
        .collect();
    if redrawn > 0 {
        info!(
            "[heatmap] Redrawing {} existing tiles reached by {} repaired activities",
            redrawn,
            stale_bounds.len()
        );
    }
    // The viewport first, then the rest by zoom. Deterministic either way,
    // which keeps progress reporting stable across runs: otherwise HashMap
    // iteration order shuffles `processed_counter` deltas.
    let priority = tile_priority();
    pending.sort_unstable_by_key(|(coord, _)| {
        (priority_rank(*coord, priority), coord.0, coord.1, coord.2)
    });

    let total = pending.len() as u32;
    total_counter.store(total, Ordering::SeqCst);
    // The screen's tiles sort first, so they are the leading run of rank 0.
    // Without a camera every tile is rank 0 and there is no band to speak of.
    let first_band = if priority.is_some() {
        pending.partition_point(|(coord, _)| priority_rank(*coord, priority) == 0)
    } else {
        0
    };
    let first_band_drawn = FirstBandDrawn::new(first_band, pending.len());

    if total == 0 {
        write_corrupt_record(
            base,
            &corrupt.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>(),
        );
        info!(
            "[heatmap] Background: nothing to generate (load={}ms plan={}ms)",
            load_ms, plan_ms
        );
        return TileGeneration {
            corrupt: corrupt.len(),
            corrupt_ids: corrupt.iter().map(|(id, _)| id.clone()).collect(),
            unresolved,
            ..TileGeneration::default()
        };
    }

    info!(
        "[heatmap] Background: generating {} tiles for {} activities z{}-{} (load={}ms plan={}ms)",
        total,
        activities.len(),
        config.min_zoom,
        config.pass_max_zoom,
        load_ms,
        plan_ms,
    );

    #[cfg(any(test, feature = "synthetic"))]
    if let Some((reached, release)) = hold {
        let _ = reached.send(());
        let _ = release.recv();
    }

    // --- Phase 4: parallel rasterise + save ---------------------------------
    // Each worker owns its own refs; the placed tracks are shared through their
    // Arc rather than cloned across threads. No SQLite connection inside workers.
    // Each run of tiles a worker takes is drawn in one canvas, so its buffers are
    // made per run rather than per tile, and freed when the pass ends.
    let generated = AtomicU32::new(0);
    let undrawn = AtomicU32::new(0);
    let processed = AtomicU32::new(0);

    pending.par_iter().enumerate().for_each_init(
        crate::heatmap::raster::TileCanvas::new,
        |canvas, (index, (coord, arcs))| {
            // Per tile, not per batch: a tile is tens of milliseconds and a whole
            // pass is minutes, so this is where a cancel actually lands. A tile
            // already written stays written, which is correct: the marker below
            // is what tells the next pass the rest is still owed.
            if cancel.is_cancelled() {
                return;
            }
            // Each rayon worker leaves the gap while the athlete is touching
            // the screen, which gives the cores back to the thread drawing it.
            crate::net::pacing::pause();
            if cancel.is_cancelled() {
                return;
            }
            #[cfg(any(test, feature = "synthetic"))]
            {
                let held = hold_in_tile.lock_recover().take();
                if let Some((reached, release)) = held {
                    let _ = reached.send(());
                    let _ = release.recv();
                }
            }
            let tracks: Vec<&crate::heatmap::raster::ProjectedTrack> =
                arcs.iter().map(|a| a.as_ref()).collect();
            match crate::heatmap::raster::draw_heatmap_tile_on(
                canvas, coord.0, coord.1, coord.2, &tracks,
            ) {
                Some(png_data) => {
                    if crate::heatmap::raster::save_tile(base, coord.0, coord.1, coord.2, &png_data)
                        .is_ok()
                    {
                        generated.fetch_add(1, Ordering::Relaxed);
                    } else {
                        undrawn.fetch_add(1, Ordering::Relaxed);
                    }
                }
                // Nothing reached this tile. Say so on disk, or the existence
                // check cannot tell it from ground that has never been drawn and
                // schedules it again on every pass for as long as the library
                // exists. It is not counted as generated: nothing was drawn.
                None => {
                    if crate::heatmap::raster::mark_tile_empty(base, coord.0, coord.1, coord.2)
                        .is_err()
                    {
                        undrawn.fetch_add(1, Ordering::Relaxed);
                    }
                }
            }
            let done = processed.fetch_add(1, Ordering::Relaxed) + 1;
            generated_counter.store(done, Ordering::SeqCst);
            if first_band_drawn.tile_done(index < first_band) {
                crate::observer::notify(Announcement::TilesGenerated);
            }
        },
    );

    let generated = generated.load(Ordering::SeqCst);

    drop_tiles_swept_since_planning(base, &pending);

    // A cancelled pass records nothing and leaves the previous record standing,
    // for the reason the comment below gives: the record claims the tiles it
    // guards are drawn, and a stopped pass did not draw them.
    if cancel.is_cancelled() {
        info!(
            "[heatmap] Background: cancelled after {} tiles / {} scheduled, {}ms",
            generated,
            total,
            start.elapsed().as_millis()
        );
        return TileGeneration {
            generated,
            corrupt: corrupt.len(),
            corrupt_ids: corrupt.iter().map(|(id, _)| id.clone()).collect(),
            unresolved,
            cancelled: true,
            ..TileGeneration::default()
        };
    }

    // Recorded only once the tiles it guards are on disk. A run killed before
    // this point leaves the previous record standing, so the next run still
    // knows which ground is owed a redraw.
    write_corrupt_record(
        base,
        &corrupt.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>(),
    );

    info!(
        "[heatmap] Background: generated {} tiles / {} scheduled, total wall time {}ms",
        generated,
        total,
        start.elapsed().as_millis()
    );
    TileGeneration {
        generated,
        corrupt: corrupt.len(),
        corrupt_ids: corrupt.iter().map(|(id, _)| id.clone()).collect(),
        unresolved,
        undrawn: undrawn.load(Ordering::SeqCst),
        ..TileGeneration::default()
    }
}

/// Bulk-load every activity's GPS track in chunked `IN (...)` queries.
/// Returns a map from activity_id to its track placed on the map, and the ids whose
/// stored track did not decode. Each chunk is placed before the next is read, so
/// the decoded points held at once are one chunk's rather than the library's. An unreadable track is omitted rather than
/// mapped to an empty one: the map must not claim to hold a track it could
/// not read.
fn bulk_load_tracks(
    conn: &Connection,
    activities: &[(String, Bounds)],
    failure: FailedChunk,
) -> Option<LoadedTracks> {
    load_tracks_in_chunks(
        conn,
        activities,
        IN_LIST_CHUNK,
        failure,
        crate::heatmap::raster::ProjectedTrack::new,
    )
}

/// [`bulk_load_tracks`] a chunk of `chunk_len` at a time, each track held as
/// `place` makes it. `None` when the read was refused, or failed under
/// [`FailedChunk::Abort`].
fn load_tracks_in_chunks<T: Send + Sync>(
    conn: &Connection,
    activities: &[(String, Bounds)],
    chunk_len: usize,
    failure: FailedChunk,
    place: impl Fn(&[GpsPoint]) -> T + Sync,
) -> Option<LoadedTracks<T>> {
    let mut tracks: HashMap<String, Arc<T>> = HashMap::with_capacity(activities.len());
    let mut corrupt: Vec<(String, String)> = Vec::new();
    let mut decoded: Vec<(String, Vec<GpsPoint>)> = Vec::with_capacity(chunk_len);
    let ids: Vec<&str> = activities.iter().map(|(id, _)| id.as_str()).collect();

    let read = read_track_chunks(
        conn,
        &ids,
        chunk_len,
        failure,
        "heatmap",
        // One hold per chunk: the statement's read mark ends with the chunk,
        // so a suspension waits for one chunk and the next waits for the
        // resume. A refusal ends the load and with it the pass.
        || super::suspension::begin_read().ok_or(()),
        |event| {
            match event {
                TrackChunkEvent::Row { activity_id, blob } => {
                    // A blob of the wrong type is this row's own and lasting
                    // fault, so it is a corrupt track and not a failed read.
                    let blob = match blob {
                        Ok(blob) => blob,
                        Err(e) => {
                            corrupt.push((activity_id, format!("track blob unreadable: {e}")));
                            return Ok(());
                        }
                    };
                    match TrackRead::of_row(conn, &activity_id, &blob) {
                        TrackRead::Present(track) => decoded.push((activity_id, track)),
                        TrackRead::Missing => {}
                        TrackRead::Corrupt(reason) => corrupt.push((activity_id, reason)),
                    }
                }
                TrackChunkEvent::ChunkDone => {
                    let chunk = std::mem::take(&mut decoded);
                    #[cfg(test)]
                    crate::heatmap::raster::work::held_decoded(
                        chunk.iter().map(|(_, track)| track.len()).sum(),
                    );
                    // Placed on the map once here, so neither the plan nor the
                    // draw projects a point again. The decoded points are
                    // dropped as each track is placed.
                    tracks.par_extend(
                        chunk
                            .into_par_iter()
                            .map(|(id, track)| (id, Arc::new(place(&track)))),
                    );
                }
            }
            Ok(())
        },
    );
    let marked = read.ok()?;
    let unresolved = marked.iter().map(|chunk| chunk.ids.len()).sum();
    Some(LoadedTracks {
        tracks,
        corrupt,
        unresolved,
    })
}

#[cfg(test)]
#[path = "../tests/heatmap_redraw.rs"]
mod heatmap_redraw_tests;

#[cfg(test)]
#[path = "../tests/tiles_inline.rs"]
mod tests;
