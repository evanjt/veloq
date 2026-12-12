//! # Persistent Route Engine
//!
//! Memory-efficient route engine that stores data in SQLite with tiered loading.
//!
//! ## Memory Tiers
//!
//! 1. **Always loaded**:
//!    - Activity IDs, sport types, bounds
//!    - In-memory R-tree spatial index
//!
//! 2. **LRU cached**, each bounded by entry count:
//!    - Route signatures (200 entries)
//!    - Sections (50 entries)
//!    - Time streams (200 entries)
//!    - Section performances (`PERF_CACHE_ENTRIES`, 64 entries)
//!
//! 3. **On-demand** (0 memory baseline):
//!    - Full GPS tracks (only loaded for section detection)
//!
//! 4. **Persisted results**:
//!    - Computed route groups, held in a `Vec` rather than a cache
//!    - Detected sections

use crate::poison::Recover;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, OnceLock, RwLock};

#[cfg(test)]
use crate::GpsPoint;
use crate::objects::error::VeloqError;
use crate::sections::SectionSummary;
use crate::{
    ActivityMatchInfo, ActivityMetrics, Bounds, FrequentSection, MatchConfig, RouteGroup,
    RouteSignature, SectionConfig, SectionEvidenceCache, SectionPerformanceResult,
};
use lru::LruCache;
use rstar::{AABB, RTree, RTreeObject};
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use std::sync::LazyLock;

/// How many section performance results the engine keeps warm.
///
/// The insights bundle asks about every section travelled in the recent window,
/// once for the record loop and again through the per-sport ranked lists. On the
/// athlete's own library, 152 sections, that working set is 23 and the whole
/// bundle computes each of them exactly once. At eight entries nothing of it
/// survives to the next call, so reopening the tab recomputed all 23; the cache
/// was sized for hopping between a few section screens, not for a bundle.
///
/// Sixty-four covers the measured working set nearly threefold. A result
/// serialises to about 8 KB, so a full cache is around 500 KB, against 1.2 MB
/// for the whole library's worth.
const PERF_CACHE_ENTRIES: std::num::NonZeroUsize = match std::num::NonZeroUsize::new(64) {
    Some(n) => n,
    None => unreachable!(),
};

pub(crate) mod activity;
pub(crate) use activity as activities;
pub mod attempts;
pub(crate) mod climb_bests;
pub(crate) mod feed_match;
pub(crate) mod name_fold;
pub(crate) mod origin;
pub use activity::{
    DerivedClear, ELEVATION_SOURCE_CORRECTED, ELEVATION_SOURCE_DEVICE, ELEVATION_SOURCE_RECORDED,
    ELEVATION_SOURCE_UNKNOWN, ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNAVAILABLE,
    ELEVATION_STATE_UNKNOWN, ELEVATION_STATE_UNREACHABLE, ELEVATION_STATE_WITHHELD,
    ElevationSeries, ElevationStateCounts, ReopenedTracks, SourceSettled, TRACK_FAILURE_LIMIT,
    TrackRefusalKind, elevation_source_of, mint_local_activity_id,
};
pub use activity::{held_back as activity_held_back, sync_failures as activity_sync_failures};
pub(crate) mod adoption;
/// On-disk blob format. Public so diagnostics that open a database file
/// directly decode it the same way the engine wrote it.
pub mod codec;
pub mod cutover;
pub(crate) mod deep_tiles;
pub(crate) mod empty_reason;
pub(crate) mod export;
pub(crate) mod file_lock;
pub mod file_track_checks;
pub use file_track_checks::FileTrackCheck;
pub(crate) mod archive_import;
pub mod body_check;
pub(crate) mod garmin_link;
pub mod library;
pub use library::check as library_check;
pub(crate) use library::export as library_export;
pub mod originals;
pub(crate) mod part_repairs;
pub use export::{ExportPrivacyPreview, GeoJsonFeature, SuggestedHome, write_geojson_feature};
pub(crate) mod fitness;
pub mod import_runs;
pub(crate) mod indicators;
pub mod job_runs;
pub use library::sources as library_sources;
pub mod link;
pub(crate) use link::endpoints as link_endpoints;
pub use link::{devices as linked_devices, feed as link_feed, wakes as link_wakes};
pub mod memory;
pub mod open_run;
pub use activity::{edits as activity_edits, labels as activity_labels, lines as activity_lines};
pub(crate) use memory::release_connection_memory;
pub(crate) mod health_session;
pub(crate) mod line_simplify;
#[cfg(feature = "lock-trace")]
pub(crate) mod lock_trace;
pub(crate) mod nearby_routes;
pub(crate) mod new_ground;
pub(crate) mod read_cache;
pub mod read_pool;
pub(crate) mod record_backup;
pub(crate) mod record_restore;
pub mod recordings;
pub(crate) mod records;
pub mod ride_identity;
pub mod ride_sources;
pub mod saved_views;
pub mod seal;
pub(crate) mod under_point;
pub use recordings::FfiRecordingEntry;
#[doc(hidden)]
pub use records::complete_traversal_clause;
mod pre_upgrade_copy;
#[doc(hidden)]
pub mod regroup;
mod routes_screen;
pub(crate) use routes_screen::pooled_routes_screen_data;
use routes_screen::routes_screen_data;
#[cfg(test)]
use routes_screen::{
    PooledGroupPage, PooledSectionPage, paged_group_page, paged_section_page,
    pooled_route_group_page, pooled_route_section_page, walked_group_page, walked_section_page,
};
pub mod route_grouping_preview;
mod route_identity;
pub(crate) mod route_lines;
pub(crate) mod routes;
mod schema;
pub(crate) mod schema_info;
pub(crate) mod sql;
pub use record_backup::RecordScope;
pub use schema::SUPPORTED_SCHEMA_VERSION;
pub(crate) mod screen_layout;
pub(crate) mod screens;
pub mod sections;
pub(crate) mod summary_card_choice;
pub(crate) mod threshold_history;
pub use routes::RouteNameError;
pub use sections::SectionNameError;
pub use sections::conditioning::{DetectionSuspendGuard, detection_suspended, suspend_detection};
pub mod settings;
pub(crate) mod settings_conn;
pub mod streams;
pub(crate) mod suspension;
pub use bodies::BodiesOwed;
pub use streams::StreamGap;
pub mod tables;
pub use settings::settings_keys;
pub mod bodies;
pub mod calendar;
pub mod curves;
pub(crate) mod exercise_corrections;
pub mod exercise_usage;
pub mod intervals;
pub(crate) mod strength;
pub use strength::{FitIntake, FitOutcome};
pub use strength::{live as strength_live, sessions as strength_sessions};
pub(crate) use strength::{saved as strength_saved, signature as strength_signature};
pub mod tiles;
pub mod wellness;

// ============================================================================
// Name Translation Support
// ============================================================================

/// Translations for auto-generated route/section names.
/// Set by TypeScript with i18n values.
pub(crate) struct NameTranslations {
    pub(crate) route_word: String,
    pub(crate) section_word: String,
}

impl Default for NameTranslations {
    fn default() -> Self {
        Self {
            route_word: "Route".to_string(),
            section_word: "Section".to_string(),
        }
    }
}

/// Global storage for name translations, set from TypeScript.
pub(crate) static NAME_TRANSLATIONS: LazyLock<RwLock<NameTranslations>> =
    LazyLock::new(|| RwLock::new(NameTranslations::default()));

/// Get the current route word for name generation.
fn get_route_word() -> String {
    NAME_TRANSLATIONS
        .read()
        .map(|t| t.route_word.clone())
        .unwrap_or_else(|_| "Route".to_string())
}

/// Get the current section word for name generation.
fn get_section_word() -> String {
    NAME_TRANSLATIONS
        .read()
        .map(|t| t.section_word.clone())
        .unwrap_or_else(|_| "Section".to_string())
}

/// Great-circle distance in metres, for callers holding loose coordinates
/// rather than points. The formula is tracematch's, which is the one the
/// detector cuts with.
pub(crate) fn haversine_distance_meters(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    let point = |latitude, longitude| crate::GpsPoint {
        latitude,
        longitude,
        elevation: None,
    };
    tracematch::geo_utils::haversine_distance(&point(lat1, lng1), &point(lat2, lng2))
}

/// The distance the Nearby order sorts by, handed to the row so the list prints
/// the figure it was ordered on. `None` without a position or without bounds.
fn nearby_distance_meters(
    bounds: Option<&crate::Bounds>,
    user_lat: f64,
    user_lng: f64,
) -> Option<f64> {
    if !user_lat.is_finite() || !user_lng.is_finite() {
        return None;
    }
    bounds.map(|b| bounds_center_distance_meters(Some(b), user_lat, user_lng))
}

fn bounds_center_distance_meters(
    bounds: Option<&crate::Bounds>,
    user_lat: f64,
    user_lng: f64,
) -> f64 {
    let Some(bounds) = bounds else {
        return f64::INFINITY;
    };

    let center_lat = (bounds.min_lat + bounds.max_lat) / 2.0;
    let center_lng = (bounds.min_lng + bounds.max_lng) / 2.0;

    haversine_distance_meters(user_lat, user_lng, center_lat, center_lng)
}

#[derive(Debug, Clone)]
pub struct ActivityMetadata {
    pub id: String,
    pub sport_type: String,
    pub bounds: Bounds,
    /// Where the ride began, from the signature's own stored start point.
    ///
    /// The map draws a marker per activity and wants the start, not the middle
    /// of the bounding box. Holding it here is what lets the map screen answer
    /// with it: the page used to place every marker on its bounds centre, then
    /// move all of them once the signatures finished loading, which is two
    /// uploads and two cluster indexes per mount. `None` for an activity with
    /// no signature yet, where the bounds centre is still the best guess.
    pub start_point: Option<(f64, f64)>,
}

/// Bounds wrapper for R-tree spatial indexing.
#[derive(Debug, Clone)]
pub struct ActivityBoundsEntry {
    pub activity_id: String,
    pub bounds: Bounds,
}

impl RTreeObject for ActivityBoundsEntry {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        AABB::from_corners(
            [self.bounds.min_lng, self.bounds.min_lat],
            [self.bounds.max_lng, self.bounds.max_lat],
        )
    }
}

/// Lightweight group metadata for list views.
/// Used to avoid loading full group data with activity ID arrays when only summary info is needed.

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
pub struct GroupSummary {
    /// Unique group ID
    pub group_id: String,
    /// Representative activity ID
    pub representative_id: String,
    /// Number of activities in this group
    pub activity_count: u32,
    /// Custom name (user-defined, None if not set)
    pub custom_name: Option<String>,
    /// Bounding box for map display
    pub bounds: Option<crate::Bounds>,
    /// All sport types present in this group's activities
    pub sport_types: Vec<String>,
    /// The representative activity's distance in metres, 0 when it has no
    /// metrics row. The routes list shows the same figure.
    pub distance_meters: f64,
}

/// Complete activity data for map display.
/// Contains both spatial bounds and metadata for filtering and display.

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct MapActivityComplete {
    /// Activity ID
    pub activity_id: String,
    /// Sport type ("Run", "Ride", etc.)
    pub sport_type: String,
    /// Whether the sport is recorded in a simulated world, so its track is not
    /// where the athlete rides.
    pub is_virtual: bool,
    /// Bounding box for map display
    #[serde(with = "crate::remote::bounds")]
    pub bounds: crate::Bounds,
    /// Where the ride began, for the marker. `None` leaves the caller the
    /// bounds centre, which is where every marker used to start out before the
    /// signatures finished loading and moved it.
    /// Unit: degree.
    pub start_lat: Option<f64>,
    /// Unit: degree.
    pub start_lng: Option<f64>,
    /// Start date as Unix timestamp (seconds since epoch)
    /// Unit: epoch_second.
    pub date: f64,
    /// Activity name
    pub name: String,
    /// Total distance in meters
    /// Unit: metre.
    pub distance: f64,
    /// Total duration in seconds (moving time)
    /// Unit: second.
    pub duration: u32,
}

/// Progress state for section detection, shared between threads.

#[derive(Debug, Clone)]
pub struct SectionDetectionProgress {
    /// Current phase: "loading", "analyzing", "saving", "diffing"
    /// (preview only), "complete"
    pub phase: Arc<std::sync::Mutex<String>>,
    /// Number of items completed in current phase
    pub completed: Arc<AtomicU32>,
    /// Total items in current phase
    pub total: Arc<AtomicU32>,
    /// Stored tracks the run's load could not decode. Written once by the
    /// worker right after the load; the run row's `failed` reads it.
    pub unreadable: Arc<AtomicU32>,
    /// Activities in the pool the run loaded, zero until it has loaded one.
    pub pool_size: Arc<AtomicU32>,
    /// Raised by the worker just before its final apply takes the engine lock.
    /// A mid-fold checkpoint still on its way to the evidence row is dropped
    /// from then on, so it can never overwrite the final row.
    pub checkpoints_sealed: Arc<AtomicBool>,
}

impl SectionDetectionProgress {
    pub fn new() -> Self {
        Self {
            phase: Arc::new(std::sync::Mutex::new("loading".to_string())),
            completed: Arc::new(AtomicU32::new(0)),
            total: Arc::new(AtomicU32::new(0)),
            unreadable: Arc::new(AtomicU32::new(0)),
            pool_size: Arc::new(AtomicU32::new(0)),
            checkpoints_sealed: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Stop this run's checkpoints from reaching the evidence row.
    pub fn seal_checkpoints(&self) {
        self.checkpoints_sealed.store(true, Ordering::SeqCst);
    }

    /// Whether the final apply has begun, so a checkpoint is stale.
    pub fn checkpoints_are_sealed(&self) -> bool {
        self.checkpoints_sealed.load(Ordering::SeqCst)
    }

    /// Record what the load found: the pool's size and how many of its rows
    /// would not decode.
    pub fn set_pool(&self, pool_size: usize, unreadable: usize) {
        self.pool_size
            .store(pool_size.min(u32::MAX as usize) as u32, Ordering::SeqCst);
        self.unreadable
            .store(unreadable.min(u32::MAX as usize) as u32, Ordering::SeqCst);
    }

    /// The pool size and unreadable count the load recorded.
    pub fn pool(&self) -> (u32, u32) {
        (
            self.pool_size.load(Ordering::SeqCst),
            self.unreadable.load(Ordering::SeqCst),
        )
    }

    pub fn set_phase(&self, phase: &str, total: u32) {
        *self.phase.lock_recover() = phase.to_string();
        self.completed.store(0, Ordering::SeqCst);
        self.total.store(total, Ordering::SeqCst);
    }

    pub fn increment(&self) {
        self.completed.fetch_add(1, Ordering::SeqCst);
    }

    pub fn set_progress(&self, completed: usize, total: usize) {
        self.total
            .store(total.min(u32::MAX as usize) as u32, Ordering::SeqCst);
        self.completed
            .store(completed.min(u32::MAX as usize) as u32, Ordering::SeqCst);
    }

    pub fn get_phase(&self) -> String {
        self.phase.lock_recover().clone()
    }

    pub fn get_completed(&self) -> u32 {
        self.completed.load(Ordering::SeqCst)
    }

    pub fn get_total(&self) -> u32 {
        self.total.load(Ordering::SeqCst)
    }

    /// Phase-weighted overall percent (0–100).
    ///
    /// The fold occupies the share between loading and saving.
    pub fn get_percent(&self) -> u32 {
        let phase = self.get_phase();
        let completed = self.get_completed();
        let total = self.get_total();
        let fraction = if total > 0 {
            (completed as f64 / total as f64).min(1.0)
        } else {
            0.0
        };

        let (accumulated, weight) = match phase.as_str() {
            "loading" => (0.0, 0.04),
            "analyzing" => (0.04, 0.81),
            "saving" => (0.85, 0.08),
            "recomputing_indicators" => (0.93, 0.04),
            // Preview only: the detect is already done and the catalogues are
            // being compared, so the bar sits near the end rather than falling
            // through to the unknown-phase 50.
            "diffing" => (0.97, 0.03),
            "complete" => (1.0, 0.0),
            _ => return 50,
        };
        let pct = (accumulated + weight * fraction) * 100.0;
        (pct.round() as u32).min(100)
    }
}

impl Default for SectionDetectionProgress {
    fn default() -> Self {
        Self::new()
    }
}

/// The Unified detector's evidence cache after a fold, plus the id set it now
/// reflects. Carried out-of-band from the section result so the plain
/// section result type needs no channel change. The cache-aware apply stores it on the
/// engine only after `apply_sections` succeeds, so the cache can never get
/// ahead of the applied catalogue.
pub struct CacheUpdate {
    /// The per-(sport, cluster) evidence after routing this fold's new
    /// activities. Becomes the engine's `section_evidence_cache` on success.
    pub cache: SectionEvidenceCache,
    /// The activity ids the cache now folds, an engine-side shadow of the
    /// cache's per-cluster membership (tracematch does not expose it). Becomes
    /// `cache_folded_ids` on success and drives the next detect's new-id set.
    pub folded_ids: HashSet<String>,
    /// A mid-fold snapshot (memos and grids stripped, dirty clusters
    /// marked), persisted while the run is polled so a killed run resumes
    /// from it. Never applied as a result.
    pub checkpoint: bool,
    /// Boundary records of the clusters this detect recomputed. A fork
    /// record names the activities its branch collected, which the ledger
    /// attaches to a change at that join as what was around it.
    pub boundaries: Vec<tracematch::BoundaryRecord>,
}

/// The newest mid-fold checkpoint, and only the newest.
///
/// A checkpoint is a clone of the whole catalogue plus the folded-id set of the
/// entire pool. Sent down the result channel they queued one every two seconds
/// for the length of a run nobody polls, which on a cold `force_redetect` is
/// hundreds of copies held until the apply frees the lot. Only the newest is
/// ever wanted: an older one describes less of the same fold. So the worker
/// overwrites rather than appends, and the memory is one checkpoint whether or
/// not anything is polling. Its two state bits handshake worker completion
/// with slot installation, in either order.
#[derive(Default)]
pub struct CheckpointSlot(
    std::sync::Mutex<Option<CacheUpdate>>,
    AtomicU8,
    AtomicU64,
    AtomicBool,
    AtomicU64,
);

impl CheckpointSlot {
    /// Replace whatever is held. Never blocks the fold for a reader.
    pub fn put(&self, update: CacheUpdate) {
        *self.0.lock_recover() = Some(update);
    }

    /// Take the held checkpoint, leaving the slot empty.
    pub fn take(&self) -> Option<CacheUpdate> {
        self.0.lock_recover().take()
    }

    /// Record that this worker owns the shared detection slot.
    pub fn mark_installed(self: &Arc<Self>, install: u64) {
        self.2.store(install, Ordering::Release);
        if self.1.fetch_or(1, Ordering::SeqCst) & 2 != 0 {
            crate::objects::detection::settle_finished_worker(self);
        }
    }

    /// The engine installation that owns this run.
    pub fn install(&self) -> u64 {
        self.2.load(Ordering::Acquire)
    }

    /// Mark this run as the owner of the detection attempt key.
    pub fn mark_detect_claimed(&self) {
        self.3.store(true, Ordering::Release);
    }

    /// Whether this run may settle the detection attempt key.
    pub fn detect_claimed(&self) -> bool {
        self.3.load(Ordering::Acquire)
    }

    /// Identity of the detection run holding this slot.
    pub fn run_id(&self) -> u64 {
        self.4.load(Ordering::Acquire)
    }

    pub(crate) fn mark_run_id(&self, run_id: u64) {
        self.4.store(run_id, Ordering::Release);
    }

    /// Release a self-applying run after its result channel has closed.
    pub fn mark_worker_finished(self: &Arc<Self>) {
        if self.1.fetch_or(2, Ordering::SeqCst) & 1 != 0 {
            crate::objects::detection::settle_finished_worker(self);
        }
    }
}
mod handles;
pub use handles::*;

// ============================================================================
// Persistent Route Engine
// ============================================================================

/// Memory-efficient route engine with SQLite persistence.
///
/// Only loads lightweight metadata into memory. Signatures are LRU cached,
/// and GPS tracks are loaded on-demand only when needed for section detection.
pub struct PersistentEngine {
    /// Database connection
    pub(crate) db: Connection,

    /// Database path (for spawning background threads)
    db_path: String,

    /// Whether the new-ground table was cleared since a pass measured it.
    pub(crate) new_ground: new_ground::Validity,

    /// Tier 1: Always in memory (lightweight ~80 bytes per activity)
    pub(crate) activity_metadata: HashMap<String, ActivityMetadata>,

    /// In-memory R-tree for fast viewport queries. Shared, so the heatmap's
    /// on-request draw can read it with no engine lock: it is replaced whole
    /// through `set_spatial_index`, never edited in place.
    spatial_index: Arc<RTree<ActivityBoundsEntry>>,

    /// The activities the athlete hid from the heatmap, read from
    /// `heatmap_hidden_activities`. Shared for the same reason as the index,
    /// and replaced whole through `set_heatmap_hidden`.
    pub(crate) heatmap_hidden: Arc<HashSet<String>>,

    /// Tier 2: LRU cached signatures (200 max = ~2MB)
    /// `Arc` avoids cloning the full `RouteSignature` (points vec + metadata)
    /// on every cache hit - callers that only read through a reference pay
    /// nothing, and callers that need ownership clone once instead of twice.
    signature_cache: LruCache<String, Arc<RouteSignature>>,

    /// Tier 2: LRU cached sections for single-item lookups (50 max = ~5MB)
    section_cache: LruCache<String, FrequentSection>,

    /// Cached route groups (loaded from DB). Their `group_id` is a stable
    /// assign-once id carried by `route_identity`, not the churning Union-Find root.
    groups: Vec<RouteGroup>,

    /// Assign-once route identity registry. Owns the stable route id over time
    /// and carries it (plus the representative) onto the recomputed group by
    /// member overlap. Restored from its persisted blob on open, or reseeded
    /// from the loaded groups when there is none.
    route_identity: route_identity::RouteIdentity,

    /// Per-activity match info: route_id -> Vec<ActivityMatchInfo>
    activity_matches: HashMap<String, Vec<ActivityMatchInfo>>,

    /// Activity metrics for performance calculations
    pub(crate) activity_metrics: HashMap<String, ActivityMetrics>,

    /// Tier 2: LRU cached time streams for section performance calculations
    /// (activity_id -> cumulative times at each GPS point). Bounded so a large
    /// activity history doesn't grow this cache without limit; misses reload
    /// from the `time_streams` SQLite table.
    time_streams: LruCache<String, Vec<u32>>,

    /// Cached sections (loaded from DB). This is the identity-stable,
    /// hysteresis-DAMPED visible catalogue the app renders, not the raw detection
    /// batch, `sections::SectionIdentity` remaps ids and debounces churn between
    /// the worker's raw catalogue and this field.
    sections: Vec<Arc<FrequentSection>>,

    /// Sections a custom section has replaced. They stay in `sections` because
    /// supersession only hides: the ground is still a detection prior, and
    /// dropping it would re-mint it under a new id on the next detect. Held in
    /// memory so the memory-only views can hide them without touching `self.db`.
    superseded_ids: std::collections::HashSet<String>,

    /// Named-corridor resolution: display name per visible section plus the
    /// full corridor listing. A pure function of DB state, refreshed lazily
    /// behind `named_overlay_stamp`, the connection's `total_changes()`
    /// counter at last compute, so any write through this connection
    /// invalidates it and no mutation site needs remembering. The refresh
    /// queries `self.db` and so runs under the engine lock like every other db
    /// method. The `RwLock` here is the engine's own, over the map and not
    /// over the engine, and it stays.
    pub(crate) named_overlay: std::sync::RwLock<sections::NamedOverlay>,
    pub(crate) named_overlay_stamp: std::sync::atomic::AtomicI64,

    /// Assign-once section identity registry + hysteresis debounce. Owns the
    /// stable opaque id over time and damps the non-monotone batch into the
    /// visible `sections` above. Restored from its persisted blob on open, or
    /// reseeded from the loaded sections when there is none.
    identity: sections::SectionIdentity,

    /// The last RAW detection catalogue applied, before the identity + hysteresis
    /// remap. `sections` is the DAMPED view the app renders; this is the
    /// convergence truth (order-free, tracks the batch every step) the parity
    /// gates compare against. The two DIFFER by design: the damped view can hold a
    /// section a debounced dissolve has not yet retired, so it lags the raw batch
    /// by up to `k` steps. In-memory only. `None` until a detect has applied in
    /// this process: an applied EMPTY batch is a known answer, not an absence,
    /// so the two must stay distinguishable.
    raw_sections: Option<Arc<[FrequentSection]>>,
    /// The batch a detect with nothing new handed its caller, until an apply
    /// takes it. Such a detect has no evidence, so applying that batch steps
    /// nothing: the debounce counts arrivals, and an idle sync is none.
    idle_batch: Option<Arc<[FrequentSection]>>,

    /// Activities that have been through section detection (persisted in SQLite)
    processed_activity_ids: HashSet<String>,

    /// In-memory per-(sport, cluster) evidence for the incremental
    /// detector. Holds each cluster's last catalogue so a sync recomputes only
    /// the cluster(s) a new activity touches (O(touched-cluster), not O(pool)).
    /// Persisted in `evidence_cache` beside the config digest it was folded
    /// under, so a restart resumes warm; an unreadable or stale row leaves the
    /// engine cold, which is what every engine did before the row existed.
    /// Moves in lockstep with `cache_folded_ids`.
    section_evidence_cache: Arc<SectionEvidenceCache>,
    /// The boundary records of the detect being applied, held only for the
    /// duration of one apply so the event emitter can read them.
    boundary_records: Vec<tracematch::BoundaryRecord>,

    /// The activity ids `section_evidence_cache` has folded, an engine-side
    /// shadow of the cache's per-cluster membership (tracematch does not expose
    /// it). Drives which ids a detect routes as "new": `pool − cache_folded_ids`.
    /// Empty ⇒ the cache is cold ⇒ the next detect cold-rebatches every cluster.
    /// Cleared together with the cache at every invalidation point so the two can
    /// never disagree, and persisted in the same row for the same reason.
    cache_folded_ids: Arc<HashSet<String>>,
    evidence_cache_restored: bool,
    /// Whether the stored `evidence_cache` row is the cache held in memory,
    /// so dropping the in-memory copy loses nothing a restore cannot read
    /// back. Set only where the cache is written whole and the write took, or
    /// read back from the row; every other write, clear or fold leaves it
    /// false, and a release keeps the cache then.
    evidence_row_current: bool,
    evidence_cache_decodes: u64,

    /// A `clear_processed_activity_ids` whose DELETE failed, usually a
    /// `SQLITE_BUSY` outliving the 5 s timeout. The config that provoked the
    /// clear is already persisted, so the processed set now disagrees with the
    /// base detection would re-derive under. The next detect retries the clear
    /// before it reads the set.
    pending_processed_clear: bool,

    /// Dirty tracking
    pub(crate) groups_dirty: bool,
    /// Counts every time the grouping was marked stale. A run compares it with
    /// the value it captured at spawn to tell a store made while it ran from the
    /// stale flag it was started to clear.
    pub(crate) groups_dirty_epoch: u64,
    /// Each grouped activity whose stored track was replaced since a regroup
    /// last committed, with the epoch the replacement marked the grouping stale
    /// at. A regroup measures the routes holding one again, and a commit made
    /// from a snapshot at epoch `e` settles every entry at or below `e`.
    pub(crate) moved_tracks: HashMap<String, u64>,
    /// The committed route catalogue `groups` was read from or written as. A
    /// background regroup captures it at spawn and commits only over that one.
    pub(crate) group_generation: u64,

    /// The route word the in-memory groups' shown names were composed in.
    pub(crate) route_names_word: String,
    sections_dirty: bool,

    /// Configuration
    pub(crate) match_config: MatchConfig,
    pub(crate) section_config: SectionConfig,

    /// Path for heatmap tile output (set from JS at init)
    pub(crate) heatmap_tiles_path: Option<String>,

    /// LRU cache for get_section_performances, keyed by section id (+ sport
    /// filter). A section detail load calls it twice for the same section (buckets
    /// and calendar); navigating between a handful of sections keeps them all warm
    /// where the old single entry evicted on every hop.
    ///
    /// Sized for a whole insights bundle rather than a handful of screens, so
    /// reopening the tab is free. See [`PERF_CACHE_ENTRIES`].
    perf_cache: LruCache<String, SectionPerformanceResult>,

    /// Full computations of `get_section_performances_filtered`, cache hits
    /// excluded. Exposed so a test can tell a skipped section from a computed
    /// one without timing it.
    perf_computations: u64,

    /// The external-write token this engine's tiers already speak for.
    ///
    /// Zero until the first `load`, which is correct: an engine that has just
    /// read the file speaks for whatever the file said, and a handler that
    /// wrote before the app launched has its rows in that read already.
    seen_external_write_token: u64,
    pass_recount: Option<std::thread::JoinHandle<sections::pass_rule::PassRecountReport>>,
}

/// The pragmas a connection that writes has to set for itself.
///
/// `journal_mode` is a property of the database file, so one connection
/// converts it for every other. `synchronous` is a property of the connection,
/// and a background writer that skips it goes on paying the full fsync pair
/// WAL was taken to avoid, on its own thread, invisibly. NORMAL under WAL
/// risks losing the last commits to a power cut, never a corrupt file, which
/// is the trade this database makes.
///
/// `journal_size_limit` is per connection too. Without it a reset WAL is
/// reused from the start and never shrinks, so the largest transaction any
/// writer ever made sets the `-wal` size for good. With it the writer that
/// restarts the log truncates it to the limit.
pub(crate) fn apply_write_pragmas(conn: &Connection) -> SqlResult<()> {
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    conn.query_row("PRAGMA journal_size_limit = 4194304", [], |_| Ok(()))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum EngineOpenMode {
    Foreground,
    Push,
}

thread_local! {
    /// The savepoints this thread has open inside a write transaction it did
    /// not begin through [`begin_write_txn`], innermost last.
    static WRITE_SAVEPOINTS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// Begin a write transaction, or a savepoint when the connection is already
/// inside one, which is how a batch's rows commit together while each write
/// keeps its own all-or-nothing scope.
pub(crate) fn begin_write_txn(conn: &Connection) -> SqlResult<()> {
    if conn.is_autocommit() {
        return conn.execute_batch("BEGIN IMMEDIATE");
    }
    let depth = WRITE_SAVEPOINTS.with(std::cell::Cell::get) + 1;
    conn.execute_batch(&format!("SAVEPOINT veloq_write_{depth}"))?;
    WRITE_SAVEPOINTS.with(|d| d.set(depth));
    Ok(())
}

/// Commit what [`begin_write_txn`] began, rolling it back if SQLite leaves it
/// open. A savepoint is released into the transaction around it.
pub(crate) fn commit_write_txn(conn: &Connection) -> SqlResult<()> {
    let depth = WRITE_SAVEPOINTS.with(std::cell::Cell::get);
    if depth > 0 {
        let released = conn.execute_batch(&format!("RELEASE SAVEPOINT veloq_write_{depth}"));
        if released.is_err() {
            rollback_write_txn(conn);
        } else {
            WRITE_SAVEPOINTS.with(|d| d.set(depth - 1));
        }
        return released;
    }
    if let Err(error) = conn.execute_batch("COMMIT") {
        let _ = conn.execute_batch("ROLLBACK");
        return Err(error);
    }
    Ok(())
}

/// Undo what [`begin_write_txn`] began.
pub(crate) fn rollback_write_txn(conn: &Connection) {
    let depth = WRITE_SAVEPOINTS.with(std::cell::Cell::get);
    if depth == 0 {
        let _ = conn.execute_batch("ROLLBACK");
        return;
    }
    let _ = conn.execute_batch(&format!(
        "ROLLBACK TO SAVEPOINT veloq_write_{depth}; RELEASE SAVEPOINT veloq_write_{depth}"
    ));
    WRITE_SAVEPOINTS.with(|d| d.set(depth - 1));
}

/// Run `work` as a write transaction, or a savepoint inside the one already
/// open: every write inside it joins that transaction and it commits when
/// `work` returns `Ok`. A failure rolls back what `work` wrote.
pub(crate) fn in_write_txn<T>(
    conn: &Connection,
    work: impl FnOnce() -> SqlResult<T>,
) -> SqlResult<T> {
    begin_write_txn(conn)?;
    match work() {
        Ok(value) => {
            commit_write_txn(conn)?;
            Ok(value)
        }
        Err(error) => {
            rollback_write_txn(conn);
            Err(error)
        }
    }
}

static GROUPS_DIRTY_FOR_READERS: AtomicBool = AtomicBool::new(false);
static SECTIONS_DIRTY_FOR_READERS: AtomicBool = AtomicBool::new(false);
static SIGNATURE_CACHE_LEN_FOR_READERS: AtomicU32 = AtomicU32::new(0);

/// Copy the facts that live only in engine memory to where a pooled reader
/// can see them. Called each time the write lock is let go, so a reader sees
/// them as of the last write that finished.
fn publish_for_readers(engine: &PersistentEngine) {
    GROUPS_DIRTY_FOR_READERS.store(engine.groups_dirty, Ordering::Release);
    SECTIONS_DIRTY_FOR_READERS.store(engine.sections_dirty, Ordering::Release);
    SIGNATURE_CACHE_LEN_FOR_READERS.store(engine.signature_cache.len() as u32, Ordering::Release);
}

pub(crate) fn groups_dirty_for_readers() -> bool {
    GROUPS_DIRTY_FOR_READERS.load(Ordering::Acquire)
}

/// How long the engine's opening connection waits on a lock another
/// connection holds before the open reports busy.
pub const OPEN_BUSY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// The opening wait in milliseconds, process-wide. Only a test lowers it.
static OPEN_BUSY_TIMEOUT_MS: AtomicU64 = AtomicU64::new(OPEN_BUSY_TIMEOUT.as_millis() as u64);

/// The wait the next engine open uses.
pub fn open_busy_timeout() -> std::time::Duration {
    std::time::Duration::from_millis(OPEN_BUSY_TIMEOUT_MS.load(Ordering::Relaxed))
}

/// Shorten the opening wait, for a test whose lock is held for good until the
/// open has failed. Returns what it was, so the test can put it back.
pub fn set_open_busy_timeout(wait: std::time::Duration) -> std::time::Duration {
    let ms = u64::try_from(wait.as_millis()).unwrap_or(u64::MAX);
    std::time::Duration::from_millis(OPEN_BUSY_TIMEOUT_MS.swap(ms, Ordering::Relaxed))
}

impl PersistentEngine {
    pub(crate) fn set_groups_dirty(&mut self, dirty: bool) {
        self.groups_dirty = dirty;
        if dirty {
            self.groups_dirty_epoch += 1;
        }
    }
    /// Run one editor's whole write inside a transaction, rolling back if any
    /// step of it fails.
    ///
    /// The section editors took no transaction at all: `trim_section` updated
    /// `sections`, deleted the junction rows, then re-matched, and an error in
    /// the re-match left the section holding its new polyline with zero
    /// traversals. A `Transaction` cannot be used here because it borrows the
    /// connection for as long as it lives and every editor needs `&mut self`
    /// while it runs, so the statements are issued directly and this holds the
    /// arms.
    pub(crate) fn in_write_txn<T>(
        &mut self,
        work: impl FnOnce(&mut Self) -> Result<T, String>,
    ) -> Result<T, String> {
        let nested = !self.db.is_autocommit();
        self.db
            .execute_batch(if nested {
                "SAVEPOINT veloq_nested_write"
            } else {
                "BEGIN IMMEDIATE"
            })
            .map_err(|e| format!("Failed to open the write transaction: {}", e))?;
        match work(self) {
            Ok(value) => {
                if nested {
                    if let Err(error) = self
                        .db
                        .execute_batch("RELEASE SAVEPOINT veloq_nested_write")
                    {
                        let _ = self.db.execute_batch(
                            "ROLLBACK TO SAVEPOINT veloq_nested_write; RELEASE SAVEPOINT veloq_nested_write",
                        );
                        return Err(format!("Failed to commit: {}", error));
                    }
                } else {
                    self.refresh_section_rank_inputs();
                    commit_write_txn(&self.db).map_err(|e| format!("Failed to commit: {}", e))?;
                }
                Ok(value)
            }
            Err(e) => {
                let _ = self.db.execute_batch(if nested {
                    "ROLLBACK TO SAVEPOINT veloq_nested_write; RELEASE SAVEPOINT veloq_nested_write"
                } else {
                    "ROLLBACK"
                });
                Err(e)
            }
        }
    }

    /// Bring the stored ranking inputs up to the traversals a write just
    /// changed. A failure leaves the sections marked, and a read recomputes
    /// those itself, so it costs speed and never a wrong answer.
    pub(crate) fn refresh_section_rank_inputs(&self) {
        if let Err(e) = sections::ranking::pooled::refresh_rank_inputs(&self.db) {
            log::warn!("veloqrs: [RankedSections] refreshing the stored inputs failed: {e}");
        }
    }

    pub(crate) fn invalidate_perf_cache(&mut self) {
        self.perf_cache.clear();
    }

    /// Empty every LRU on the engine.
    ///
    /// Each is keyed by an id and filled on a miss, so emptying one costs the
    /// next read its recompute and nothing else. Used where the tiers behind
    /// them have been reloaded and an entry may describe rows that are gone.
    pub(crate) fn clear_memory_caches(&mut self) {
        self.signature_cache.clear();
        self.section_cache.clear();
        self.time_streams.clear();
        self.perf_cache.clear();
    }

    /// How many section performance results have been computed in full.
    #[doc(hidden)]
    pub fn performance_computations(&self) -> u64 {
        self.perf_computations + fitness::performances::pooled::computations() as u64
    }

    pub(crate) fn note_performance_computation(&mut self) {
        self.perf_computations += 1;
    }

    /// How many activity ids the evidence cache has folded. Zero means the
    /// next detect cold-rebatches every cluster. Exposed so a test can tell a
    /// warm restart from a cold one without timing it.
    #[doc(hidden)]
    pub fn evidence_cache_folded_count(&mut self) -> usize {
        self.evidence_cache().1.len()
    }

    #[doc(hidden)]
    pub fn evidence_cache_decode_count(&self) -> u64 {
        self.evidence_cache_decodes
    }

    /// Drop the Unified evidence cache (and its folded-id shadow) so the next
    /// detect cold-rebatches every cluster from the current DB state. Called at
    /// every point the detection base changes out from under the cache: config
    /// change, activity mutation/removal, and the section-clearing paths. The
    /// cache holds no queryable member ids and cannot surgically drop one
    /// activity's cluster, so any such change clears the whole cache; the next
    /// detect rebuilds it from the real pool. Clearing the two fields together
    /// is what stops the cache from ever disagreeing with the applied catalogue.
    pub(crate) fn invalidate_evidence_cache(&mut self) {
        self.forget_evidence_cache_in_memory();
        self.clear_persisted_evidence_cache();
    }

    /// Empty the evidence tiers after their persisted row has been deleted.
    pub(crate) fn forget_evidence_cache_in_memory(&mut self) {
        self.section_evidence_cache = Arc::new(SectionEvidenceCache::new());
        self.cache_folded_ids = Arc::default();
        self.evidence_cache_restored = true;
        self.evidence_row_current = false;
    }

    // ========================================================================
    // Initialisation
    // ========================================================================

    /// Create a new persistent engine with the given database path.
    pub fn new(db_path: &str) -> SqlResult<Self> {
        Self::open(db_path, EngineOpenMode::Foreground)
    }

    /// Open a push handler's connection without changing foreground launch state.
    pub fn new_for_push(db_path: &str) -> SqlResult<Self> {
        Self::open(db_path, EngineOpenMode::Push)
    }

    fn open(db_path: &str, mode: EngineOpenMode) -> SqlResult<Self> {
        // Before any FFI call can reach a `par_iter`, since the pool takes its
        // names when it is built and cannot be renamed after.
        crate::threads::name_cpu_pool();

        let mut db = Connection::open(db_path)?;
        // A test engine starts from a database migrated once per run. The
        // schema pass below still runs and finds nothing to apply.
        #[cfg(any(test, feature = "synthetic"))]
        if db_path == ":memory:" {
            schema::template::load_into(&mut db);
        }
        // Background threads (detection, backfill, tiles) open their own
        // connections. Without a busy timeout their writes make this
        // connection's queries fail SQLITE_BUSY immediately, which surfaces
        // as intermittent empty reads in the app during sync.
        db.busy_timeout(open_busy_timeout())?;
        // The mode belongs to the file, so converting it here converts it for
        // every connection that opens it afterwards, this launch or any later
        // one. An existing rollback database is converted in place on the open
        // that follows the upgrade.
        db.pragma_update_and_check(None, "journal_mode", "WAL", |_| Ok(()))?;
        apply_write_pragmas(&db)?;
        Self::init_schema(&mut db)?;
        settings::mint_library_id(&db)?;

        let engine = Self {
            db,
            db_path: db_path.to_string(),
            new_ground: new_ground::Validity::default(),
            activity_metadata: HashMap::new(),
            spatial_index: Arc::new(RTree::new()),
            heatmap_hidden: Arc::new(HashSet::new()),
            signature_cache: LruCache::new(std::num::NonZeroUsize::new(200).unwrap()),
            section_cache: LruCache::new(std::num::NonZeroUsize::new(50).unwrap()),
            groups: Vec::new(),
            route_identity: route_identity::RouteIdentity::default(),
            activity_matches: HashMap::new(),
            activity_metrics: HashMap::new(),
            time_streams: LruCache::new(std::num::NonZeroUsize::new(200).unwrap()),
            sections: Vec::new(),
            superseded_ids: HashSet::new(),
            named_overlay: std::sync::RwLock::new(sections::NamedOverlay::default()),
            named_overlay_stamp: std::sync::atomic::AtomicI64::new(-1),
            identity: sections::SectionIdentity::default(),
            raw_sections: None,
            idle_batch: None,
            processed_activity_ids: HashSet::new(),
            section_evidence_cache: Arc::new(SectionEvidenceCache::new()),
            boundary_records: Vec::new(),
            cache_folded_ids: Arc::default(),
            evidence_cache_restored: true,
            evidence_row_current: false,
            evidence_cache_decodes: 0,
            pending_processed_clear: false,
            groups_dirty: false,
            groups_dirty_epoch: 0,
            moved_tracks: HashMap::new(),
            group_generation: 0,
            route_names_word: String::new(),
            sections_dirty: false,
            match_config: MatchConfig::default(),
            section_config: SectionConfig::default(),
            heatmap_tiles_path: None,
            perf_cache: LruCache::new(PERF_CACHE_ENTRIES),
            perf_computations: 0,
            seen_external_write_token: 0,
            pass_recount: None,
        };

        // A ride is marked `uploading` before its request goes out, so a kill
        // strands the row where neither retry path looks. This is the one
        // moment per launch where nothing can be in flight.
        if mode == EngineOpenMode::Foreground {
            if let Err(e) = engine.release_stranded_uploads(attempts::now_ms()) {
                log::warn!(
                    "veloqrs: [PersistentEngine] could not release stranded uploads: {}",
                    e
                );
            }

            // Before anything can read a badge, and once. The version is a build
            // constant, so the open is the only moment it can have moved.
            engine.recompute_indicators_if_stale();
            engine.stamp_pass_rule_on_empty_library();
        }

        if let Err(e) = fitness::scrub_stored_profile_api_key(&engine.db) {
            log::warn!(
                "veloqrs: [PersistentEngine] could not scrub the stored athlete profile: {}",
                e
            );
        }

        Ok(engine)
    }

    /// Migration passes this process has run: opens that found migrations to apply.
    #[cfg(any(test, feature = "synthetic"))]
    #[doc(hidden)]
    pub fn migration_passes_run() -> usize {
        schema::template::MIGRATION_PASSES.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Create an in-memory database (for testing).
    pub fn in_memory() -> SqlResult<Self> {
        Self::new(":memory:")
    }

    /// The token the file carries, or zero when no handler has written one.
    ///
    /// Read off the engine's own connection, so it sees whatever another
    /// process has already committed.
    pub fn external_write_token(&self) -> u64 {
        self.get_setting(crate::persistence::settings::settings_keys::EXTERNAL_WRITE_TOKEN)
            .ok()
            .flatten()
            .and_then(|value| value.parse().ok())
            .unwrap_or(0)
    }

    /// Say that this process wrote rows another engine may be holding stale
    /// copies of.
    ///
    /// One statement, so two handlers cannot lose each other's bump. The
    /// `INSERT` seeds the row at one on an install that has never had a push,
    /// which is every install before this ships.
    pub fn note_external_write(&mut self) -> SqlResult<()> {
        let bumped: String = self.db.query_row(
            "INSERT INTO settings (key, value, updated_at) VALUES (?, '1', strftime('%s', 'now'))
             ON CONFLICT(key) DO UPDATE SET
                value = CAST(CAST(value AS INTEGER) + 1 AS TEXT),
                updated_at = excluded.updated_at
             RETURNING value",
            rusqlite::params![crate::persistence::settings::settings_keys::EXTERNAL_WRITE_TOKEN],
            |row| row.get(0),
        )?;
        // This engine's own write, so its tiers already carry the rows and it
        // owes itself no reload. On Android the handler runs in the app's
        // process against this very engine, and without this every push would
        // cost the foreground a reload for rows it had already taken. Only
        // when the bump landed directly on what was seen: any other value
        // means another process wrote in between, and its rows are still owed.
        if bumped.parse::<u64>().ok() == self.seen_external_write_token.checked_add(1) {
            self.seen_external_write_token += 1;
        }
        Ok(())
    }

    /// Record one native push run, and trim the table to the newest `kept`.
    ///
    /// The insert and the trim are one statement pair rather than a trigger:
    /// a trigger on insert fires again on its own delete, and the table is
    /// written by a push handler whose whole budget is a few seconds.
    ///
    /// `posted` is the title and body the run put in the tray, and `None` for a
    /// run that put nothing there.
    pub fn record_push_run(
        &mut self,
        activity_id: &str,
        outcome: &str,
        detail: Option<&str>,
        posted: Option<(&str, &str)>,
        kept: i64,
    ) -> SqlResult<()> {
        let tx = self.db.transaction()?;
        tx.execute(
            "INSERT INTO push_runs (ts, activity_id, outcome, detail, posted_title, posted_body)
             VALUES (strftime('%s', 'now'), ?, ?, ?, ?, ?)",
            rusqlite::params![
                activity_id,
                outcome,
                detail,
                posted.map(|p| p.0),
                posted.map(|p| p.1)
            ],
        )?;
        tx.execute(
            "DELETE FROM push_runs WHERE id NOT IN
                 (SELECT id FROM push_runs ORDER BY ts DESC, id DESC LIMIT ?)",
            rusqlite::params![kept],
        )?;
        tx.commit()
    }

    /// The outcome, title and body of the newest kept run that put an entry in
    /// the tray for `activity_id`, or `None` when no kept run did.
    pub fn last_posted_push(
        &self,
        activity_id: &str,
    ) -> SqlResult<Option<(String, String, String)>> {
        use rusqlite::OptionalExtension;
        self.db
            .query_row(
                "SELECT outcome, posted_title, posted_body FROM push_runs
                 WHERE activity_id = ? AND posted_title IS NOT NULL
                 ORDER BY ts DESC, id DESC LIMIT 1",
                [activity_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    ))
                },
            )
            .optional()
    }

    /// Whether a kept run put an entry in the tray for another row of the same
    /// Garmin ride as `activity_id`: the `src-garmin-` row of its original,
    /// or an intervals.icu activity whose `external_id` names the same Garmin
    /// id. The ride is announced once however many rows and routes it reached
    /// the phone by.
    pub fn ride_announced_elsewhere(&self, activity_id: &str) -> SqlResult<bool> {
        use crate::persistence::origin::{
            garmin_id_named, garmin_id_of_source_key, garmin_source_key,
        };
        use rusqlite::OptionalExtension;
        let named = |id: &str| -> SqlResult<Option<i64>> {
            let fields: Option<(Option<String>, Option<String>)> = self
                .db
                .query_row(
                    "SELECT json_extract(raw, '$.source'),
                            CAST(json_extract(raw, '$.external_id') AS TEXT)
                     FROM activity_bodies WHERE activity_id = ?1 AND json_valid(raw)",
                    [id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            Ok(fields.and_then(|(source, external)| {
                garmin_id_named(source.as_deref(), external.as_deref())
            }))
        };
        let garmin_id = match garmin_id_of_source_key(activity_id) {
            Some(id) => Some(id),
            None => named(activity_id)?,
        };
        let Some(garmin_id) = garmin_id else {
            return Ok(false);
        };
        let key = garmin_source_key(garmin_id);
        let mut rows = self.db.prepare(
            "SELECT DISTINCT activity_id FROM push_runs
             WHERE posted_title IS NOT NULL AND outcome <> 'owed' AND activity_id <> ?1",
        )?;
        let announced = rows
            .query_map([activity_id], |row| row.get::<_, String>(0))?
            .collect::<SqlResult<Vec<_>>>()?;
        for other in announced {
            if other == key || named(&other)? == Some(garmin_id) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Take whatever another process wrote since this engine last looked, and
    /// say whether there was anything to take.
    ///
    /// The comparison is the whole point: a foreground that reloaded on every
    /// resume would pay `load_sections` for nothing on the common resume, and
    /// one that reloaded on a flag would lose a push that landed between the
    /// read and the clear.
    pub fn take_external_writes(&mut self) -> bool {
        let token = self.external_write_token();
        if token == self.seen_external_write_token {
            return false;
        }
        if let Err(e) = self.reload_external_writes() {
            log::warn!("veloqrs: [PersistentEngine] reload after an external write: {e}");
        }
        // Advanced whether or not every loader succeeded: a failed loader is
        // logged and retried on the next push rather than on every resume from
        // here to the end of the process.
        self.seen_external_write_token = token;
        true
    }

    /// Re-read the tiers another process can have changed, and nothing else.
    ///
    /// A push handler fetches a body, stores a track, writes the metrics row
    /// and indexes the activity against the catalogue. On Android it does that
    /// through this same engine and the tiers are consistent; on iOS the
    /// notification service extension is a second process against the same
    /// file, so a foreground engine that was alive throughout holds tiers that
    /// predate every one of those rows and nothing says so.
    ///
    /// Deliberately not `load`. Measured on the host in a debug engine binary
    /// against a copy of the test handset's 29.2 MB library, so read the ratios and not
    /// the milliseconds: the
    /// five loaders here are 23.9 ms of `load`'s 39.8 ms, of which
    /// `load_sections` alone is 22.3 ms, and the memory saving is 0.7 MB of
    /// 7.7, which is not the reason. The reason is that `load` is not a
    /// read: after the loaders it checks the cutover token, reseeds and
    /// persists two identity registries, and runs an `UPDATE` over the whole
    /// activities table. Doing that on every push would reseed identity and
    /// write under the engine lock for rows that did not move.
    ///
    /// The three settings loaders are left out for the same reason they cost
    /// nothing: a handler writes no config, so re-reading it would only risk
    /// overwriting a slider the athlete moved while the push was in flight.
    ///
    /// A loader that fails is logged and the rest still run, the way `load`
    /// treats them, because a half-refreshed tier is nearer the truth than a
    /// stale one. The evidence cache is restored last and only when all five
    /// succeeded, since it is keyed on the catalogue they just replaced.
    pub fn reload_external_writes(&mut self) -> SqlResult<()> {
        let metadata = self.load_metadata();
        let groups = self.load_groups_with_registry();
        let outcomes = [
            ("metadata", metadata),
            ("groups", groups),
            ("sections", self.load_sections()),
            ("processed_activity_ids", self.load_processed_activity_ids()),
            ("activity_metrics", self.load_activity_metrics()),
        ];
        let mut first_error: Option<rusqlite::Error> = None;
        for (name, result) in outcomes {
            if let Err(e) = result {
                log::error!("veloqrs: [PersistentEngine] reload: {} failed: {}", name, e);
                if first_error.is_none() {
                    first_error = Some(e);
                }
            }
        }
        // Every read behind the ladder and the screens is computed from the
        // tiers just replaced, so a cache kept across them answers for rows
        // that are gone.
        self.clear_memory_caches();
        if first_error.is_none() {
            self.mark_evidence_cache_unrestored();
        }
        match first_error {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    /// Load all metadata and groups from the database.
    ///
    /// Each loader runs independently: one failing (a bad row, a transient
    /// SQLITE_BUSY) must not abort the rest, or the engine comes up with an
    /// arbitrarily truncated view of the data. Corruption errors propagate
    /// so the caller can quarantine the file.
    pub fn load(&mut self) -> SqlResult<()> {
        self.load_in_mode(EngineOpenMode::Foreground)
    }

    /// `load` for a push handler's engine. The metadata backfill and the
    /// identity registry write are repairs the next foreground open makes, and
    /// a push has a few seconds and no need of either.
    pub fn load_for_push(&mut self) -> SqlResult<()> {
        self.load_in_mode(EngineOpenMode::Push)
    }

    fn load_in_mode(&mut self, mode: EngineOpenMode) -> SqlResult<()> {
        // Read before any loader: a write that lands during the load may be
        // missed by a loader that already ran, so it must stay owed.
        let token_before_load = self.external_write_token();
        // Before the groups: whether they stand is a question about the rule
        // they were made under, and the rule is what this loads.
        let match_strictness = self.load_match_strictness_from_settings();
        let outcomes = [
            ("metadata", self.load_metadata()),
            ("heatmap_hidden", self.load_heatmap_hidden()),
            ("groups", self.load_groups()),
            ("sections", self.load_sections()),
            ("processed_activity_ids", self.load_processed_activity_ids()),
            ("activity_metrics", self.load_activity_metrics()),
            ("match_strictness", match_strictness),
            ("section_config", self.load_section_config_from_settings()),
        ];
        let mut first_error: Option<rusqlite::Error> = None;
        for (name, result) in outcomes {
            if let Err(e) = result {
                log::error!("veloqrs: [PersistentEngine] load: {} failed: {}", name, e);
                if first_error.is_none() {
                    first_error = Some(e);
                }
            }
        }
        let loaded_whole = first_error.is_none();
        if mode == EngineOpenMode::Foreground {
            self.refresh_section_rank_inputs();
            // After the groups load, which numbers any route that has no
            // number yet. A library upgraded with stored groups has no layer.
            if let Err(e) = route_lines::ensure_current(&self.db) {
                log::warn!("veloqrs: [PersistentEngine] route line layer: {}", e);
            }
        }
        // The tiers speak for the file as it stood before the first loader.
        self.seen_external_write_token = token_before_load;
        if let Some(e) = first_error
            && is_corruption_error(&e)
        {
            return Err(e);
        }

        // The config is loaded before the cache's first read checks its digest.
        if loaded_whole {
            self.mark_evidence_cache_unrestored();
        }

        // Read the cutover token and set the pending flag. Nothing slow.
        self.check_cutover_state();

        // Prefer the persisted registry blob (exact debounce + tombstone
        // state). Failing that, seed the identity registry from the sections
        // just loaded so an existing install adopts its current ids as stable
        // seeds. The evidence cache stays cold (the next detect cold-rebatches),
        // but identity is preserved: a resync carries the seeded ids onto their
        // surviving ground rather than re-deriving them. Must run after both
        // `sections` and `metadata` load so it sees the managed catalogue and
        // the activity set.
        // A reseed off a truncated `sections` (a loader error this function
        // deliberately continues past) stays in memory, so the next open reseeds
        // from the whole catalogue instead of restoring the truncation.
        if !self.section_identity_restore() {
            self.section_identity_reseed();
            if loaded_whole && mode == EngineOpenMode::Foreground {
                self.section_identity_persist();
            }
        }

        // Same for routes: restore the persisted registry (mint counter +
        // seniority), else adopt the loaded group_ids as stable seeds. Must run
        // after `groups` load.
        if !self.route_identity_restore() {
            self.route_identity_reseed();
        }

        // Repair for libraries written before the activity write filled these
        // itself. The fitness import remains authoritative.
        let backfilled = if mode == EngineOpenMode::Foreground {
            self.fill_activity_metadata_from_metrics(None).unwrap_or(0)
        } else {
            0
        };
        if backfilled > 0 {
            log::info!(
                "veloqrs: [PersistentEngine] Backfilled activity metadata for {} activities",
                backfilled
            );
        }

        // If activities exist but none are marked as processed (migration cleared the table),
        // mark sections as dirty so re-detection runs with the updated algorithm.
        if !self.activity_metadata.is_empty() && self.processed_activity_ids.is_empty() {
            log::info!(
                "veloqrs: [PersistentEngine] {} activities but no processed IDs - marking sections dirty for re-detection",
                self.activity_metadata.len()
            );
            self.sections_dirty = true;
        }

        // Warm the named-corridor overlay so memory-only listings (which may not
        // refresh it themselves) start correct rather than empty. One EXISTS
        // probe when no names exist.
        self.ensure_named_overlay();

        // Once per open, after the config and sections load, and not while the
        // cutover still owes a re-cut: that re-cut replaces the auto rows, and
        // the recount runs on the open after it.
        if mode == EngineOpenMode::Foreground && loaded_whole && !self.cutover_is_owed() {
            self.recount_passes_if_stale();
            library_check::start_if_due(&self.db, &self.db_path);
        }

        // Indicators are not populated here: the version pass runs once in
        // `PersistentEngine::new`, and `get_activity_indicators` only reads.

        Ok(())
    }

    // ========================================================================
    // Configuration
    // ========================================================================

    /// Read-only access to the active `match_config.min_match_percentage`.
    /// Exposed so integration tests can verify persisted strictness without
    /// needing crate-private access to the whole `MatchConfig`.
    #[doc(hidden)]
    pub fn match_config_min_match_percentage(&self) -> f64 {
        self.match_config.min_match_percentage
    }

    /// Read-only access to the active `match_config.endpoint_threshold`.
    #[doc(hidden)]
    pub fn match_config_endpoint_threshold(&self) -> f64 {
        self.match_config.endpoint_threshold
    }

    /// Read-only accessors for `section_config` fields. Mirror the
    /// MatchConfig getters above so integration tests can verify
    /// persisted SectionConfig without crate-private access.
    pub fn get_section_config(&self) -> SectionConfig {
        self.section_config.clone()
    }

    #[doc(hidden)]
    pub fn section_config_proximity_threshold(&self) -> f64 {
        self.section_config.proximity_threshold
    }
    #[doc(hidden)]
    pub fn section_config_min_section_length(&self) -> f64 {
        self.section_config.min_section_length
    }
    #[doc(hidden)]
    pub fn section_config_min_activities(&self) -> u32 {
        self.section_config.min_activities
    }

    /// Set section configuration.
    ///
    /// Refused with `CutoverOwed` while the detector cutover is owed: the flip
    /// resets the config to the defaults, so a value written now would be
    /// reported as saved and then replaced.
    pub fn set_section_config(
        &mut self,
        config: SectionConfig,
    ) -> Result<(), sections::DetectionRefusal> {
        // A config identical to the active one is a NO-OP. The TS init path
        // re-sends the persisted config on every launch (GlobalDataSync applies
        // the strictness preset whenever detectionStrictness != 60), so without
        // this guard every launch would clear the processed set and force a full
        // re-detect for any user who has ever moved the strictness slider. Only a
        // GENUINE change runs the re-analysis tail below. Equality is exact, but
        // the config round-trips through the settings table as the same f64/u32
        // strings, so a re-sent config compares equal.
        if config == self.section_config {
            return Ok(());
        }
        if self.section_config_held() {
            return Err(sections::DetectionRefusal::CutoverOwed);
        }

        // Persist the chosen detection params alongside MatchConfig strictness
        // so a fresh engine load reflects the same choices without a TS
        // round-trip. The three slider keys and the whole-config blob (which
        // makes the TS launch re-apply a true no-op, see the
        // SECTION_CONFIG_JSON key doc) go in one transaction, and the config
        // is adopted only after it commits, so memory and disk never differ.
        let blob = serde_json::to_string(&config).map_err(|e| {
            log::warn!("veloqrs: [set_section_config] failed to serialise config blob: {e}");
            sections::DetectionRefusal::NotSaved
        })?;
        let rows = [
            (
                settings_keys::SECTION_PROXIMITY_THRESHOLD.to_string(),
                config.proximity_threshold.to_string(),
            ),
            (
                settings_keys::SECTION_MIN_LENGTH.to_string(),
                config.min_section_length.to_string(),
            ),
            (
                settings_keys::SECTION_MIN_ACTIVITIES.to_string(),
                config.min_activities.to_string(),
            ),
            (settings_keys::SECTION_CONFIG_JSON.to_string(), blob),
        ];
        self.set_settings(&rows).map_err(|e| {
            log::warn!("veloqrs: [set_section_config] failed to persist config: {e}");
            sections::DetectionRefusal::NotSaved
        })?;

        self.adopt_section_config(config);
        Ok(())
    }

    /// Put a section config that differs from the one in force into effect,
    /// for every path that changes it: the setter and a restored record.
    pub(crate) fn adopt_section_config(&mut self, config: SectionConfig) {
        self.section_config = config;
        // A config change alters what detection would find, so the
        // whole library must be re-analysed. The processed set is insert-only and
        // would otherwise short-circuit the next detect on the seen activities;
        // clearing it forces a full re-detect under the new config.
        self.clear_processed_activity_ids();
        self.sections_dirty = true;
        // A config change invalidates the debounce, not the identities: the
        // registry is rebuilt from the catalogue so ids carry, and the next fold
        // applies the new params' answer in one step.
        self.section_identity_reseed_decisive();
    }

    // ========================================================================
    // Debug Utilities
    // ========================================================================

    /// Clone an activity N times for scale testing.
    /// Copies activity metadata and metrics with synthetic IDs.
    /// Copies all section_activities entries for the source activity.
    /// Does NOT copy GPS tracks (saves memory).
    /// Returns the number of clones created.
    pub fn debug_clone_activity(&mut self, source_id: &str, count: u32) -> u32 {
        let mut created = 0u32;

        // Check source exists in metadata
        let source_meta = match self.activity_metadata.get(source_id) {
            Some(m) => m.clone(),
            None => return 0,
        };

        // Get source metrics if available
        let source_metrics = self.activity_metrics.get(source_id).cloned();

        // Get section_activities entries for source
        // section id, direction, start, end, distance, lap time, lap pace
        type EntryRow = (
            String,
            String,
            i32,
            i32,
            f64,
            Option<f64>,
            Option<f64>,
            Option<f64>,
        );
        let section_entries: Vec<EntryRow> = self
            .db
            .prepare(
                "SELECT section_id, direction, start_index, end_index, distance_meters, lap_time, lap_pace,
                        projected_m
                 FROM section_activities WHERE activity_id = ?",
            )
            .and_then(|mut stmt| {
                stmt.query_map([source_id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i32>(2)?,
                        row.get::<_, i32>(3)?,
                        row.get::<_, f64>(4)?,
                        row.get::<_, Option<f64>>(5)?,
                        row.get::<_, Option<f64>>(6)?,
                        row.get::<_, Option<f64>>(7)?,
                    ))
                })
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
            })
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: debug_clone_activity section query failed: {e:?}");
                Vec::new()
            });

        // Written through the one metrics writer after the loop, so the clones
        // reach the heatmap and their activity rows as a synced row does.
        let mut clone_metrics: Vec<ActivityMetrics> = Vec::new();

        // Use epoch millis to ensure unique IDs across invocations
        let batch_ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);

        for n in 0..count {
            let clone_id = format!("{}_clone_{}_{}", source_id, batch_ts, n);

            // Skip if clone already exists
            if self.activity_metadata.contains_key(&clone_id) {
                continue;
            }

            // Insert activity record; without it the clone doesn't exist, so
            // skip the dependent inserts rather than counting a phantom clone.
            if let Err(e) = self.db.execute(
                "INSERT OR IGNORE INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?, ?, ?, ?, ?, ?)",
                rusqlite::params![
                    clone_id,
                    source_meta.sport_type,
                    source_meta.bounds.min_lat,
                    source_meta.bounds.max_lat,
                    source_meta.bounds.min_lng,
                    source_meta.bounds.max_lng,
                ],
            ) {
                log::warn!("veloqrs: debug_clone_activity activity insert failed: {e:?}");
                continue;
            }

            if let Some(ref metrics) = source_metrics {
                clone_metrics.push(ActivityMetrics {
                    activity_id: clone_id.clone(),
                    ..metrics.clone()
                });
            }

            // Copy section_activities entries including cached performance
            for (
                section_id,
                direction,
                start_idx,
                end_idx,
                distance,
                lap_time,
                lap_pace,
                projected_m,
            ) in &section_entries
            {
                if let Err(e) = self.db.execute(
                    "INSERT OR IGNORE INTO section_activities
                     (section_id, activity_id, direction, start_index, end_index, distance_meters,
                      lap_time, lap_pace, projected_m)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    rusqlite::params![
                        section_id,
                        clone_id,
                        direction,
                        start_idx,
                        end_idx,
                        distance,
                        lap_time,
                        lap_pace,
                        projected_m
                    ],
                ) {
                    log::warn!("veloqrs: debug_clone_activity section insert failed: {e:?}");
                }
            }

            // Add to in-memory metadata
            self.activity_metadata.insert(
                clone_id.clone(),
                ActivityMetadata {
                    id: clone_id,
                    sport_type: source_meta.sport_type.clone(),
                    bounds: source_meta.bounds,
                    start_point: source_meta.start_point,
                },
            );

            created += 1;
        }

        if let Err(e) = self.set_activity_metrics(clone_metrics) {
            log::warn!("veloqrs: debug_clone_activity metrics write failed: {e:?}");
        }

        // Rebuild spatial index if we added any clones
        if created > 0 {
            self.rebuild_spatial_index();
        }

        created
    }

    // ========================================================================
    // Statistics
    // ========================================================================

    /// Get engine statistics.
    pub fn stats(&self) -> Result<PersistentEngineStats, VeloqError> {
        let mut stats = pooled_stats(&self.db)?;
        stats.activity_count = self.activity_metadata.len() as u32;
        stats.signature_cache_size = self.signature_cache.len() as u32;
        stats.group_count = self.groups.len() as u32;
        stats.section_count = self.sections.len() as u32;
        stats.groups_dirty = self.groups_dirty;
        stats.sections_dirty = self.sections_dirty;
        Ok(stats)
    }

    /// The routes screen read on the engine's own connection, which sees its
    /// own writes and its own `groups_dirty`. The assembly is the pooled one
    /// the export takes, so a test through here runs what production runs.
    pub fn get_routes_screen_data(
        &self,
        query: crate::FfiRoutesScreenQuery,
    ) -> crate::FfiRoutesScreenData {
        routes_screen_data(&self.db, query, self.groups_dirty)
    }
}

/// Engine statistics from committed rows, and from the values published each
/// time the write lock was let go for the two flags and the cache length that
/// exist only in memory. The counts are the rows the engine's catalogues load
/// from, so they equal its own while no write is in flight.
///
/// A count that cannot be read is an error. Zero would be a library that is
/// empty, and the callers act on that: a restore guard, a first-run screen.
pub(crate) fn pooled_stats(conn: &Connection) -> Result<PersistentEngineStats, VeloqError> {
    let count = |sql: &str| -> Result<u32, VeloqError> {
        conn.query_row(sql, [], |row| row.get(0))
            .map_err(|e| VeloqError::database(e.to_string()))
    };
    let (oldest_date, newest_date): (Option<i64>, Option<i64>) = conn
        .query_row(
            "SELECT MIN(date), MAX(date) FROM activity_metrics",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| VeloqError::database(e.to_string()))?;
    Ok(PersistentEngineStats {
        activity_count: count("SELECT COUNT(*) FROM activities")?,
        library_count: count("SELECT COUNT(*) FROM activity_metrics")?,
        signature_cache_size: SIGNATURE_CACHE_LEN_FOR_READERS.load(Ordering::Acquire),
        group_count: count("SELECT COUNT(*) FROM route_groups")?,
        section_count: count("SELECT COUNT(*) FROM sections")?,
        groups_dirty: groups_dirty_for_readers(),
        sections_dirty: SECTIONS_DIRTY_FOR_READERS.load(Ordering::Acquire),
        gps_track_count: count("SELECT COUNT(*) FROM gps_tracks")?,
        oldest_date: oldest_date.map(|v| v as f64),
        newest_date: newest_date.map(|v| v as f64),
        activity_window_oldest: held_window_oldest(conn),
        sqlite_heap_bytes: memory::sqlite_heap_bytes() as f64,
        satellite_cache_bytes: crate::basemap::store()
            .map_or(0, |store| store.satellite_cache_bytes()) as f64,
    })
}

/// The held window for the athlete the library is stored for. With no athlete
/// the window is the default one, as a legacy fallback read off the stored
/// bodies would name a library nobody has signed in to.
fn held_window_oldest(conn: &Connection) -> String {
    activities::pooled::activity_window_oldest(conn, &stored_athlete_id(conn))
}

/// [`held_window_oldest`] with the default window measured back from `today`.
pub(crate) fn held_window_oldest_on(conn: &Connection, today: chrono::NaiveDate) -> String {
    activities::pooled::activity_window_oldest_on(conn, &stored_athlete_id(conn), today)
}

/// The athlete the library is stored for, empty when none is.
pub(crate) fn stored_athlete_id(conn: &Connection) -> String {
    let athlete: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![settings_keys::ATHLETE_ID],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten();
    athlete.unwrap_or_default()
}

/// Statistics for the persistent engine.

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct PersistentEngineStats {
    /// Activities with a mirrored GPS-backed row.
    pub activity_count: u32,
    /// Activities in the library, with or without GPS: what the athlete holds.
    pub library_count: u32,
    pub signature_cache_size: u32,
    pub group_count: u32,
    pub section_count: u32,
    pub groups_dirty: bool,
    pub sections_dirty: bool,
    pub gps_track_count: u32,
    /// Oldest activity date (Unix timestamp in seconds), or None if no activities
    pub oldest_date: Option<f64>,
    /// Newest activity date (Unix timestamp in seconds), or None if no activities
    pub newest_date: Option<f64>,
    /// The oldest date the athlete has asked the device to hold, as `YYYY-MM-DD`.
    /// Unlike `oldest_date` it leaves out activities kept only because a
    /// section or record names them.
    pub activity_window_oldest: String,
    /// Bytes SQLite holds on the heap across every connection in the process,
    /// page caches included.
    pub sqlite_heap_bytes: f64,
    /// Bytes of satellite imagery held in memory, zero before a map has set
    /// the tile path.
    pub satellite_cache_bytes: f64,
}

// ============================================================================
// Global Singleton for FFI
// ============================================================================

/// Global persistent engine instance.
///
/// This singleton allows FFI calls to access a shared persistent engine
/// without passing state back and forth across the FFI boundary.
///
/// A `Mutex`, not an `RwLock`: nothing holds a shared `&PersistentEngine` any
/// more. Every caller that reaches the engine gets `&mut` under this lock, and
/// a read that only needs SQLite goes to `read_pool::with_read_conn`, which
/// opens against the same database, takes no engine lock at all, and so
/// neither waits on the writer nor shares a connection with it. That path sees
/// committed rows only, never the engine's in-memory tier and never a write
/// still in flight.
///
/// That is also why `PersistentEngine` needs no `unsafe impl Sync`. It holds a
/// `rusqlite::Connection`, which is `Send + !Sync`, and the impl existed only
/// so a read guard could hand out `&PersistentEngine` across threads. With no
/// such guard the compiler carries the invariant a hand-written lint used to:
/// a shared borrow of the engine will not compile.
pub static PERSISTENT_ENGINE: LazyLock<Mutex<Option<PersistentEngine>>> =
    LazyLock::new(|| Mutex::new(None));

/// Serialises lifecycle decisions with init, including a push that arrives
/// while a restore has closed the engine.
static ENGINE_LIFECYCLE: Mutex<()> = Mutex::new(());
static RESTORE_CLOSING: AtomicBool = AtomicBool::new(false);
/// Set when a restore closes the engine, and taken by the next open: the file
/// that open reads is another library, whose change feed carries an epoch
/// that no copy made from this one can tell apart from its own.
static EPOCH_OWED: AtomicBool = AtomicBool::new(false);

pub fn close_for_restore() {
    let _lifecycle = ENGINE_LIFECYCLE.lock_recover();
    RESTORE_CLOSING.store(true, Ordering::Release);
    EPOCH_OWED.store(true, Ordering::Release);
    let mut engine = PERSISTENT_ENGINE.lock_recover();
    *engine = None;
    ENGINE_INSTALL.fetch_add(1, Ordering::AcqRel);
    drop(engine);
    read_pool::close();
}

/// Which install of the process-wide engine is open, counted from one.
///
/// A cancel is cooperative, so a worker already past its last check reaches
/// its write whatever `destroy` did, and `with_persistent_engine` hands it
/// whichever database is open by then. A restore is the case that hurts: the
/// file at the same path is a different library, so the path cannot tell them
/// apart, and the lease generation cannot either because it lives in the file
/// and a restored backup carries its own.
///
/// This counter lives in the process. It is bumped every time a database is
/// installed below, so a worker that captured it at spawn and hands it back
/// through [`with_persistent_engine_for`] is refused the moment the engine it
/// started against is no longer the one open.
static ENGINE_INSTALL: AtomicU64 = AtomicU64::new(0);

// Every engine-lock visit may mutate memory, so a replay only adopts a
// snapshot when no other visit happened before its save.
static ENGINE_ACCESS_EPOCH: AtomicU64 = AtomicU64::new(0);

/// Which engine-lock visit is under way, so two calls can tell whether they
/// ran inside the same hold.
pub(crate) fn engine_access_epoch() -> u64 {
    ENGINE_ACCESS_EPOCH.load(Ordering::Acquire)
}

/// The install a worker starting now belongs to. Zero before the first open,
/// which no install ever equals, so a stamp taken before one is refused.
pub fn engine_install() -> u64 {
    ENGINE_INSTALL.load(Ordering::Acquire)
}

/// Invalidate work captured before an account wipe starts.
pub fn invalidate_engine_install() {
    {
        let _lifecycle = ENGINE_LIFECYCLE.lock_recover();
        let _guard = PERSISTENT_ENGINE.lock_recover();
        ENGINE_INSTALL.fetch_add(1, Ordering::AcqRel);
    }
    #[cfg(test)]
    run_after_invalidate();
}

/// Work a test starts once the install has moved and both locks are free,
/// which for a clear is the window between its retire and its wipe.
#[cfg(test)]
type AfterInvalidate = Box<dyn FnOnce() + Send>;

#[cfg(test)]
pub(crate) static AFTER_INVALIDATE: Mutex<Option<AfterInvalidate>> = Mutex::new(None);

/// Work a test runs once a clear's wipe has committed and before the install
/// moves, with the wipe's locks still held.
#[cfg(test)]
pub(crate) static AFTER_WIPE: Mutex<Option<AfterInvalidate>> = Mutex::new(None);

#[cfg(test)]
fn run_after_invalidate() {
    run_hook(&AFTER_INVALIDATE);
}

#[cfg(test)]
fn run_hook(slot: &Mutex<Option<AfterInvalidate>>) {
    let hook = slot.lock_recover().take();
    if let Some(hook) = hook {
        hook();
    }
}

/// Run a clear's wipe for a job that started against `install`, and move the
/// install before the write lock is released.
///
/// The clear retired the running jobs when it began, but a detection started
/// between that retire and this lock captures the install the retire left
/// open, together with a snapshot of the catalogue about to go, and its save
/// would pass the install check after the wipe. Moving the install again
/// inside the same hold refuses that run. The lifecycle lock is held across
/// the wipe's commit and the move, so a worker's check and commit in
/// `worker_write` lands wholly before the wipe or is refused after it.
pub(crate) fn wipe_with_persistent_engine_for<F, R>(install: u64, f: F) -> Option<R>
where
    F: FnOnce(&mut PersistentEngine) -> R,
{
    let _lifecycle = ENGINE_LIFECYCLE.lock_recover();
    with_persistent_engine_for(install, |engine| {
        let result = f(engine);
        #[cfg(test)]
        run_hook(&AFTER_WIPE);
        ENGINE_INSTALL.fetch_add(1, Ordering::AcqRel);
        result
    })
}

/// Put the memory tiers back in step with SQLite after a panic under the write
/// lock.
///
/// A transaction opened as raw `BEGIN IMMEDIATE` or `SAVEPOINT` is not
/// dropped by an unwind, so the connection comes back still inside it, holding
/// the write lock and the half-written rows. It is rolled back first, so the
/// reload reads committed state and the engine commits again. `activity_metadata`,
/// the spatial index, `groups`, `sections`, the identity registries and the six
/// LRUs do not go with the rollback, so a panic between a memory write and its
/// row write leaves the two disagreeing and every later read through the
/// recovered lock serves a catalogue the database does not hold.
///
/// This is the load `initWithPath` runs, about 130 ms on a 490-activity
/// library, paid once by whoever takes the lock next rather than by the call
/// that panicked. Chosen over reordering the memory and row writes at every
/// mutation site, which is many more places to keep right.
fn reload_after_poison(engine: &mut PersistentEngine) {
    log::warn!("veloqrs: [Engine] write lock was poisoned; reloading the memory tiers from SQLite");
    if !engine.db.is_autocommit() {
        log::warn!("veloqrs: [Engine] rolling back the transaction the panic left open");
        if let Err(e) = engine.db.execute_batch("ROLLBACK") {
            log::error!(
                "veloqrs: [Engine] could not roll back the transaction left open by a poison: {:?}",
                e
            );
        }
    }
    if let Err(e) = engine.load() {
        log::error!(
            "veloqrs: [Engine] could not reload the memory tiers after a poison: {:?}",
            e
        );
    }
    // The loaders refill what they own; nothing refills a cache, so each is
    // emptied and warms again from the reloaded tiers.
    engine.clear_memory_caches();
}

/// Close the process-wide engine, so a test can exercise the path a caller
/// takes before init has run. Every fixture that opens one takes
/// `serial_global_state` first, so this cannot land under another test.
#[cfg(test)]
pub(crate) fn clear_persistent_engine() {
    *PERSISTENT_ENGINE.lock_recover() = None;
    RESTORE_CLOSING.store(false, Ordering::Release);
    read_pool::close();
}

/// Acquire the **write** lock on the global persistent engine.
///
/// For a mutation (`add_*`, `set_*`, `save_*`, `clear_*`, `apply_*`,
/// `remove_*`, `detect_*`) and for a read that needs engine memory: the
/// in-memory tiers, the configs, or a lookup that fills an engine LRU. A read
/// of committed rows alone goes to `read_pool::with_read_conn`, which the
/// export layer reaches as `with_reader`, and takes no engine lock.
#[track_caller]
pub fn with_persistent_engine<F, R>(f: F) -> Option<R>
where
    F: FnOnce(&mut PersistentEngine) -> R,
{
    with_persistent_engine_at(std::panic::Location::caller(), f)
}

/// The write-lock take itself, keyed by the call site that asked for it.
///
/// `caller` is only read by the `lock-trace` feature, which times the wait
/// and the hold per site so the lock can be measured rather than argued about.
pub fn with_persistent_engine_at<F, R>(
    caller: &'static std::panic::Location<'static>,
    f: F,
) -> Option<R>
where
    F: FnOnce(&mut PersistentEngine) -> R,
{
    #[cfg(not(feature = "lock-trace"))]
    let _ = caller;
    // Before the lock, so a write refused for a suspension never waits on it.
    let _write = suspension::begin_write()?;
    #[cfg(feature = "lock-trace")]
    let mut timing = lock_trace::Timing::begin(caller);
    // Poison recovery: builds unwind on panic, and refusing a poisoned lock
    // here would disable the engine for the rest of the session. The data is
    // taken back, and the tiers the panic left ahead of SQLite are reloaded
    // once per panic, by the first caller through.
    let mut guard = match PERSISTENT_ENGINE.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            let mut guard = poisoned.into_inner();
            if let Some(engine) = guard.as_mut() {
                reload_after_poison(engine);
            }
            PERSISTENT_ENGINE.clear_poison();
            guard
        }
    };
    #[cfg(feature = "lock-trace")]
    timing.acquired();
    let outcome = guard.as_mut().map(|engine| {
        ENGINE_ACCESS_EPOCH.fetch_add(1, Ordering::AcqRel);
        follow_group_commit_off_engine(engine);
        let result = f(engine);
        publish_for_readers(engine);
        (result, engine.new_ground.take_restart())
    });
    drop(guard);
    outcome.map(|(result, restart)| {
        // After the lock is released, so the pass reads the committed removal
        // and does not wait on the hold that made it.
        if restart {
            new_ground::start_pass();
        }
        result
    })
}

/// The one point the engine catches up with a route group write the
/// background regroup committed on its own connection, before the caller reads
/// memory. Every reader of the in-memory catalogue sits behind the lock, so
/// none of them needs a check of its own.
fn follow_group_commit_off_engine(engine: &mut PersistentEngine) {
    if route_identity::take_group_commit_off_engine() {
        engine.follow_committed_groups();
    }
}

/// `with_persistent_engine` for a job that started against one install.
///
/// `install` is what [`engine_install`] answered when the job began. A run
/// that outlived its library, which is what a restore or a Clear and Sync
/// mid-detection leaves, is refused here rather than writing a catalogue
/// computed from the old database into the new one. `None` is the same answer
/// a closed engine gives, so a caller already handling that handles this.
#[track_caller]
pub fn with_persistent_engine_for<F, R>(install: u64, f: F) -> Option<R>
where
    F: FnOnce(&mut PersistentEngine) -> R,
{
    let caller = std::panic::Location::caller();
    with_persistent_engine_at(caller, |engine| {
        // Read under the lock the install is written under, so the answer
        // belongs to the engine this closure was handed.
        let open = ENGINE_INSTALL.load(Ordering::Acquire);
        if open != install {
            log::warn!(
                "veloqrs: [Engine] discarding work from install {} against install {}",
                install,
                open
            );
            return None;
        }
        Some(f(engine))
    })
    .flatten()
}

/// Run a best-effort mutation only when the original engine is immediately available.
pub(crate) fn try_with_persistent_engine_for<F, R>(install: u64, f: F) -> Option<R>
where
    F: FnOnce(&mut PersistentEngine) -> R,
{
    let _write = suspension::try_begin_write()?;
    let mut guard = match PERSISTENT_ENGINE.try_lock() {
        Ok(guard) => guard,
        Err(std::sync::TryLockError::WouldBlock) => return None,
        Err(std::sync::TryLockError::Poisoned(poisoned)) => {
            let mut guard = poisoned.into_inner();
            if let Some(engine) = guard.as_mut() {
                reload_after_poison(engine);
            }
            PERSISTENT_ENGINE.clear_poison();
            guard
        }
    };
    if ENGINE_INSTALL.load(Ordering::Acquire) != install {
        return None;
    }
    guard.as_mut().map(|engine| {
        ENGINE_ACCESS_EPOCH.fetch_add(1, Ordering::AcqRel);
        follow_group_commit_off_engine(engine);
        let result = f(engine);
        publish_for_readers(engine);
        result
    })
}

/// `with_persistent_engine` for async callers, off the async workers.
///
/// The engine lock is a blocking `Mutex` and the closure runs SQLite, so taking
/// it directly from an `async fn` parks one of the runtime's worker threads for
/// the whole transaction. There are only eight (`runtime.rs`), and a sync pass
/// takes this lock once per page, so enough concurrent passes starve the pool
/// and unrelated network work stops being polled. `spawn_blocking` moves the
/// wait onto the pool tokio keeps for exactly this.
///
/// The closure is `'static`, so callers hand it owned data rather than a
/// borrow of a local.
///
/// A plain `fn` returning the future rather than an `async fn`, so
/// `#[track_caller]` names the awaiting site and not this function.
#[track_caller]
pub fn with_persistent_engine_blocking<F, R>(f: F) -> impl std::future::Future<Output = Option<R>>
where
    F: FnOnce(&mut PersistentEngine) -> R + Send + 'static,
    R: Send + 'static,
{
    let caller = std::panic::Location::caller();
    async move {
        match crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || with_persistent_engine_at(caller, f))
            .await
        {
            Ok(result) => result,
            // The blocking task itself panicked, or the runtime is shutting down.
            // Either way the write did not happen; the caller's other work should
            // not be cancelled with it.
            Err(e) => {
                log::warn!("[Engine] blocking engine call failed: {e}");
                None
            }
        }
    }
}

/// `with_persistent_engine_blocking` for a worker that belongs to one install.
///
/// The async sync passes are the same hazard as the detection apply: a page
/// fetched against one library must not be written into the database a restore
/// installed while the request was in flight. `None` is the same answer a
/// closed engine gives, so a caller already handling that handles this.
#[track_caller]
pub fn with_persistent_engine_blocking_for<F, R>(
    install: u64,
    f: F,
) -> impl std::future::Future<Output = Option<R>>
where
    F: FnOnce(&mut PersistentEngine) -> R + Send + 'static,
    R: Send + 'static,
{
    let caller = std::panic::Location::caller();
    async move {
        match crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                with_persistent_engine_at(caller, |engine| {
                    // Read under the lock the install is written under, so the
                    // answer belongs to the engine this closure was handed.
                    let open = ENGINE_INSTALL.load(Ordering::Acquire);
                    if open != install {
                        log::warn!(
                            "veloqrs: [Engine] discarding work from install {} against install {}",
                            install,
                            open
                        );
                        return None;
                    }
                    Some(f(engine))
                })
                .flatten()
            })
            .await
        {
            Ok(result) => result,
            Err(e) => {
                log::warn!("[Engine] blocking engine call failed: {e}");
                None
            }
        }
    }
}

/// SQLite error codes that mean the file itself is unusable, as opposed
/// to a transient I/O or logic error.
pub(crate) fn is_corruption_error(e: &rusqlite::Error) -> bool {
    matches!(
        e.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseCorrupt) | Some(rusqlite::ErrorCode::NotADatabase)
    )
}

/// Whether the file at this path can be a SQLite database at all.
///
/// Every SQLite database opens with the 16 bytes `SQLite format 3\0`. Absent
/// and zero-length without a populated WAL are new: SQLite creates the file on
/// open and writes the header on the first write. A zero-length main file with
/// a populated WAL is damaged, since a fresh database cannot have written a
/// log before its first page. Other bytes with the wrong header are not a
/// database, whatever a log beside them could rebuild.
///
/// The check exists because inferring corruption from a failed open stops
/// working under WAL: SQLite rebuilds the schema out of a healthy log beside a
/// ruined main file, the open succeeds, the load returns cleanly, and the
/// athlete's library reads as zero activities with nothing said. Sixteen bytes
/// cost nothing against a launch budget of 200 ms, and an unreadable file is
/// treated as new rather than corrupt so a permissions failure still takes the
/// open path that reports it. An intact header does not prove its later pages
/// are sound. Damage there reaches the open and load paths instead.
pub(crate) fn file_can_be_a_database(path: &str) -> bool {
    use std::io::Read;
    const HEADER: &[u8; 16] = b"SQLite format 3\0";

    let mut file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(_) => return true,
    };
    let mut head = [0u8; 16];
    let mut read = 0;
    while read < head.len() {
        match file.read(&mut head[read..]) {
            Ok(0) => break,
            Ok(n) => read += n,
            Err(_) => return true,
        }
    }
    if read == 0 {
        return std::fs::metadata(format!("{path}-wal"))
            .map(|meta| meta.len() == 0)
            .unwrap_or(true);
    }
    read == head.len() && &head == HEADER
}

/// Whether SQLite refused a write because the device has no space left.
///
/// SQLite reports a write that failed with no space left on the device as
/// SQLITE_FULL, the same code a connection capped by `max_page_count` gets, so
/// this one code covers both.
pub(crate) fn is_disk_full(e: &rusqlite::Error) -> bool {
    e.sqlite_error_code() == Some(rusqlite::ErrorCode::DiskFull)
}

/// What a transient open failure waits for before the same file can open.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TransientOpenFailure {
    /// Contention, a momentary memory shortage or a WAL locking race, which
    /// a retry can clear.
    Retry,
    /// Storage or permissions have to change before opening again.
    StorageUnavailable,
}

/// Classifies SQLite failures that leave a healthy library on disk. They must
/// not quarantine it.
pub(crate) fn transient_open_failure(e: &rusqlite::Error) -> Option<TransientOpenFailure> {
    use rusqlite::ErrorCode;
    match e.sqlite_error_code()? {
        ErrorCode::DatabaseBusy
        | ErrorCode::DatabaseLocked
        | ErrorCode::OutOfMemory
        | ErrorCode::FileLockingProtocolFailed => Some(TransientOpenFailure::Retry),
        ErrorCode::CannotOpen
        | ErrorCode::DiskFull
        | ErrorCode::SystemIoFailure
        | ErrorCode::ReadOnly => Some(TransientOpenFailure::StorageUnavailable),
        _ => None,
    }
}

// ============================================================================
// Internal helpers used by UniFFI Object implementations
// ============================================================================

pub mod persistent_engine_ffi;

mod overlap;
pub(crate) use overlap::OverlapIndex;
pub use overlap::compute_polyline_overlap;

// ============================================================================
// Tests
// ============================================================================

#[cfg(test)]
#[path = "tests/garmin_only_library.rs"]
mod garmin_only_library_tests;

#[cfg(test)]
#[path = "tests/engine_template.rs"]
mod engine_template_tests;

#[cfg(test)]
#[path = "tests/library_id.rs"]
mod library_id_tests;

#[cfg(test)]
#[path = "tests/held_upstream_ids.rs"]
mod held_upstream_ids_tests;

#[cfg(test)]
#[path = "tests/backfill_activity_metadata.rs"]
mod backfill_activity_metadata_tests;

#[cfg(test)]
#[path = "tests/screen_read_statements.rs"]
mod screen_read_statements;

#[cfg(test)]
#[path = "tests/section_summaries_read_work.rs"]
mod section_summaries_read_work;

#[cfg(test)]
#[path = "tests/section_route_ids_work.rs"]
mod section_route_ids_work;

#[cfg(test)]
#[path = "tests/routes_list_paging.rs"]
mod routes_list_paging;

#[cfg(test)]
#[path = "tests/regroup_hold.rs"]
mod regroup_hold;

#[cfg(test)]
#[path = "tests/section_config_write.rs"]
mod section_config_write;

#[cfg(test)]
#[path = "tests/stale_pr_record_effort.rs"]
mod stale_pr_record_effort;

#[cfg(test)]
#[path = "tests/route_row_preview.rs"]
mod route_row_preview;

#[cfg(test)]
#[path = "tests/preview_elevation.rs"]
mod preview_elevation;

#[cfg(test)]
#[path = "tests/activity_lines.rs"]
mod activity_lines_tests;

#[cfg(test)]
#[path = "tests/routes_screen_best_time.rs"]
mod routes_screen_best_time;

#[cfg(test)]
#[path = "tests/nearby_routes.rs"]
mod nearby_routes_tests;

#[cfg(test)]
#[cfg(test)]
#[path = "tests/nearby_routes_cost.rs"]
mod nearby_routes_cost;

#[cfg(test)]
#[path = "tests/under_point.rs"]
mod under_point_tests;

#[cfg(test)]
#[path = "tests/production_index_plans.rs"]
mod production_index_plans;

#[cfg(test)]
#[path = "tests/blocking_engine.rs"]
mod blocking_engine;

#[cfg(test)]
#[path = "tests/library_export.rs"]
pub(crate) mod library_export_tests;

#[cfg(test)]
#[path = "tests/archive_import.rs"]
mod archive_import_tests;

#[cfg(test)]
mod tests {
    #[test]
    fn the_open_wait_is_five_seconds_until_a_test_shortens_it_and_puts_it_back() {
        assert_eq!(open_busy_timeout(), std::time::Duration::from_secs(5));
        let before = set_open_busy_timeout(std::time::Duration::from_millis(50));
        assert_eq!(before, std::time::Duration::from_secs(5));
        assert_eq!(open_busy_timeout(), std::time::Duration::from_millis(50));
        set_open_busy_timeout(before);
        assert_eq!(open_busy_timeout(), std::time::Duration::from_secs(5));
    }

    use super::*;
    use crate::Direction;

    fn sqlite_failure(code: std::os::raw::c_int) -> rusqlite::Error {
        rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(code), None)
    }

    /// Out of memory and a WAL locking protocol failure clear on a later
    /// launch, so they ask for a retry rather than quarantining the library.
    #[test]
    fn out_of_memory_and_locking_protocol_failures_are_retried() {
        for code in [rusqlite::ffi::SQLITE_NOMEM, rusqlite::ffi::SQLITE_PROTOCOL] {
            let e = sqlite_failure(code);
            assert_eq!(
                transient_open_failure(&e),
                Some(TransientOpenFailure::Retry),
                "code {code}"
            );
        }
    }

    #[test]
    fn corrupt_and_foreign_files_still_quarantine() {
        for code in [rusqlite::ffi::SQLITE_CORRUPT, rusqlite::ffi::SQLITE_NOTADB] {
            assert_eq!(
                transient_open_failure(&sqlite_failure(code)),
                None,
                "code {code}"
            );
        }
        let uncoded = rusqlite::Error::InvalidParameterName("x".into());
        assert_eq!(transient_open_failure(&uncoded), None);
    }

    #[test]
    fn storage_failures_wait_for_storage_and_contention_retries() {
        for code in [
            rusqlite::ffi::SQLITE_CANTOPEN,
            rusqlite::ffi::SQLITE_FULL,
            rusqlite::ffi::SQLITE_IOERR,
            rusqlite::ffi::SQLITE_READONLY,
        ] {
            assert_eq!(
                transient_open_failure(&sqlite_failure(code)),
                Some(TransientOpenFailure::StorageUnavailable),
                "code {code}"
            );
        }
        for code in [rusqlite::ffi::SQLITE_BUSY, rusqlite::ffi::SQLITE_LOCKED] {
            assert_eq!(
                transient_open_failure(&sqlite_failure(code)),
                Some(TransientOpenFailure::Retry),
                "code {code}"
            );
        }
    }

    /// A handle whose worker sent nothing and then died, the shape a panic
    /// inside the fold leaves behind.
    fn handle_with_a_dead_worker() -> SectionDetectionHandle {
        let (tx, rx) = mpsc::channel();
        let (cache_tx, cache_rx) = mpsc::channel::<CacheUpdate>();
        drop(tx);
        drop(cache_tx);
        SectionDetectionHandle {
            receiver: rx,
            final_update: std::sync::Mutex::new(None),
            cache_receiver: cache_rx,
            checkpoint: Arc::new(CheckpointSlot::default()),
            progress: SectionDetectionProgress::new(),
            worker_applied: None,
            cancel: Arc::new(AtomicBool::new(false)),
            run_groups: Default::default(),
        }
    }

    /// A worker that panics inside the fold drops its sender without sending,
    /// which reads on the main channel exactly like a run with nothing to
    /// report. The catalogue from the previous detect then stands, and on a
    /// device that is a sync that looks finished and leaves the section list
    /// silently stale.
    #[test]
    fn a_dead_detection_worker_is_not_a_run_that_found_nothing() {
        let (state, cache) = handle_with_a_dead_worker().recv_state_with_cache();

        assert!(
            matches!(state, WorkerPoll::Died),
            "a dead worker must not read as a detect that found nothing"
        );
        assert!(cache.is_none());
    }

    /// `poll_state` has reported a dead worker since the failover work, and the
    /// blocking read is the one that did not.
    #[test]
    fn the_blocking_read_agrees_with_the_poll_about_a_dead_worker() {
        let handle = handle_with_a_dead_worker();

        assert!(matches!(handle.poll_state(), WorkerPoll::Died));
        assert!(matches!(handle.recv_state_with_cache().0, WorkerPoll::Died));
    }

    /// A worker that hangs rather than dies never closes its channel, so the
    /// unbounded read waits for the life of the process. The cutover reads this
    /// holding `CUTOVER_RUNNING`, so every later launch was refused its cutover
    /// until the app was killed.
    #[test]
    fn a_hung_worker_gives_the_read_back_instead_of_keeping_it() {
        let (handle, _tx, _cache_tx) = SectionDetectionHandle::worker_that_never_answers();

        // A read that kept waiting would never return, since the worker never
        // answers and never closes.
        let (state, cache) = crate::test_globals::returns_within(
            std::time::Duration::from_secs(60),
            "the bounded read of a hung worker",
            move || handle.recv_state_with_cache_within(Some(std::time::Duration::from_millis(50))),
        );

        assert!(
            matches!(state, WorkerPoll::Running),
            "a worker still holding its sender is running, not dead"
        );
        assert!(cache.is_none());
    }

    /// A bounded read must still tell a hang from a death, because the cutover
    /// treats them the same way but the log should not.
    #[test]
    fn a_bounded_read_still_calls_a_dead_worker_dead() {
        let (state, _) = handle_with_a_dead_worker()
            .recv_state_with_cache_within(Some(std::time::Duration::from_secs(30)));

        assert!(
            matches!(state, WorkerPoll::Died),
            "a closed channel is a death, however long the ceiling is"
        );
    }

    /// And a worker that answers inside the ceiling is read normally, without
    /// waiting the ceiling out.
    #[test]
    fn a_bounded_read_takes_an_answer_that_arrives_in_time() {
        let (handle, tx, _cache_tx) = SectionDetectionHandle::worker_that_never_answers();
        tx.send((Vec::new(), vec!["a1".to_string()])).expect("send");

        // The ceiling is an hour, so a read that waited it out before taking
        // the answer would outlast the guard.
        let (state, _) = crate::test_globals::returns_within(
            std::time::Duration::from_secs(60),
            "the bounded read of an answer already sent",
            move || handle.recv_state_with_cache_within(Some(std::time::Duration::from_secs(3600))),
        );

        match state {
            WorkerPoll::Ready((_, processed)) => assert_eq!(processed, vec!["a1".to_string()]),
            _ => panic!("the answer that was sent was not read back"),
        }
    }

    fn sample_coords() -> Vec<GpsPoint> {
        (0..50)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect()
    }

    /// Every SQLite database opens with `SQLite format 3\0`. Absent and empty
    /// are both a fresh install, and a file with bytes and the wrong header is
    /// not a database whatever a log beside it could rebuild from.
    #[test]
    fn a_file_with_no_sqlite_header_is_not_a_database() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("routes.db");
        let as_str = path.to_string_lossy().into_owned();

        assert!(file_can_be_a_database(&as_str), "absent is new, not broken");

        std::fs::write(&path, b"").unwrap();
        assert!(file_can_be_a_database(&as_str), "empty is new, not broken");

        std::fs::write(&path, b"this is not a database").unwrap();
        assert!(!file_can_be_a_database(&as_str));

        std::fs::write(&path, b"SQLite").unwrap();
        assert!(
            !file_can_be_a_database(&as_str),
            "a truncated header is not a header"
        );

        std::fs::write(&path, b"SQLite format 3\0and then some pages").unwrap();
        assert!(file_can_be_a_database(&as_str));
    }

    #[test]
    fn a_real_database_carries_the_header() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("routes.db");
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch("CREATE TABLE t (id INTEGER PRIMARY KEY)")
            .unwrap();
        drop(conn);

        assert!(file_can_be_a_database(&path.to_string_lossy()));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_add_activity() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity("test-1".to_string(), sample_coords(), "cycling".to_string())
            .unwrap();

        assert_eq!(engine.activity_count(), 1);
        assert!(engine.has_activity("test-1"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_signature_caching() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity("test-1".to_string(), sample_coords(), "cycling".to_string())
            .unwrap();

        // First access - loads from DB (but was cached on add)
        let sig1 = engine.get_signature("test-1");
        assert!(sig1.is_some());

        // Second access - from cache
        let sig2 = engine.get_signature("test-1");
        assert!(sig2.is_some());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_viewport_query() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity("test-1".to_string(), sample_coords(), "cycling".to_string())
            .unwrap();

        let results = engine.query_viewport(&Bounds {
            min_lat: 51.5,
            max_lat: 51.6,
            min_lng: -0.2,
            max_lng: -0.1,
        });
        assert_eq!(results.len(), 1);

        let results = engine.query_viewport(&Bounds {
            min_lat: 40.0,
            max_lat: 41.0,
            min_lng: -75.0,
            max_lng: -74.0,
        });
        assert!(results.is_empty());
    }

    #[test]
    fn test_persistence() {
        // A per-test directory: a fixed /tmp path collides with any other
        // cargo test process on the machine and flakes inside migrations.
        let dir = tempfile::TempDir::new().unwrap();
        let temp_path = dir.path().join("route_engine.db");
        let temp_path = temp_path.to_str().unwrap();

        // Create and add data
        {
            let mut engine = PersistentEngine::new(temp_path).unwrap();
            engine.clear().unwrap();
            engine
                .add_activity("test-1".to_string(), sample_coords(), "cycling".to_string())
                .unwrap();
        }

        // Reload and verify
        {
            let mut engine = PersistentEngine::new(temp_path).unwrap();
            engine.load().unwrap();
            assert_eq!(engine.activity_count(), 1);
            assert!(engine.has_activity("test-1"));
        }
    }

    #[test]
    fn push_load_leaves_the_backfill_and_identity_write_to_the_foreground() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("push_load.db");
        let path = path.to_str().unwrap();
        {
            let mut engine = PersistentEngine::new(path).unwrap();
            engine
                .add_activity("a1".to_string(), sample_coords(), "cycling".to_string())
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                         elapsed_time, elevation_gain, sport_type)
                     VALUES ('a1', 'n', 0, 1, 1, 1, 0, 'Ride')",
                    [],
                )
                .unwrap();
            engine
                .db
                .execute("UPDATE activities SET name = NULL WHERE id = 'a1'", [])
                .unwrap();
            engine.db.execute("DELETE FROM identity_state", []).unwrap();
        }
        let named = |engine: &PersistentEngine| -> bool {
            engine
                .db
                .query_row(
                    "SELECT name IS NOT NULL FROM activities WHERE id = 'a1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap()
        };
        let identity_rows = |engine: &PersistentEngine| -> i64 {
            engine
                .db
                .query_row("SELECT COUNT(*) FROM identity_state", [], |r| r.get(0))
                .unwrap()
        };

        let mut push = PersistentEngine::new_for_push(path).unwrap();
        push.load_for_push().unwrap();
        assert!(!named(&push));
        assert_eq!(identity_rows(&push), 0);
        drop(push);

        let mut foreground = PersistentEngine::new(path).unwrap();
        foreground.load().unwrap();
        assert!(named(&foreground));
        assert!(identity_rows(&foreground) > 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_grouping() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // Add two identical activities
        engine
            .add_activity("test-1".to_string(), sample_coords(), "cycling".to_string())
            .unwrap();
        engine
            .add_activity("test-2".to_string(), sample_coords(), "cycling".to_string())
            .unwrap();

        let groups = engine.get_groups();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].activity_ids.len(), 2);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_remove_activity() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity("test-1".to_string(), sample_coords(), "cycling".to_string())
            .unwrap();
        engine
            .add_activity("test-2".to_string(), sample_coords(), "cycling".to_string())
            .unwrap();

        engine.remove_activity("test-1").unwrap();

        assert_eq!(engine.activity_count(), 1);
        assert!(!engine.has_activity("test-1"));
        assert!(engine.has_activity("test-2"));
    }

    // ==========================================================================
    // Set Section Reference Tests (TDD for issue: custom sections don't work)
    // ==========================================================================

    /// Helper: Create a minimal FrequentSection for testing
    fn create_test_frequent_section(
        id: &str,
        representative_activity_id: &str,
        activity_ids: Vec<String>,
        polyline: Vec<GpsPoint>,
    ) -> FrequentSection {
        FrequentSection {
            id: id.to_string(),
            name: Some(format!("Test Section {}", id)),
            sport_type: "cycling".to_string(),
            polyline,
            representative_activity_id: representative_activity_id.to_string(),
            representative_range: None,
            representative_reversed: false,
            activity_ids: activity_ids.clone(),
            activity_portions: activity_ids
                .iter()
                .map(|aid| crate::SectionPortion {
                    activity_id: aid.clone(),
                    start_index: 0,
                    // Half-open, and the whole fifty-point track: the shape a
                    // portion carries when the ride ends on the section.
                    end_index: 50,
                    distance_meters: 5000.0,
                    direction: Direction::Same,
                })
                .collect(),
            visit_count: activity_ids.len() as u32,
            distance_meters: 5000.0,
            activity_traces: std::collections::HashMap::new(),
            confidence: 0.8,
            observation_count: activity_ids.len() as u32,
            average_spread: 10.0,
            point_density: vec![activity_ids.len() as u32; 50],
            scale: Some(tracematch::sections::ScaleName::Medium),
            is_user_defined: false,
            stability: 0.0,
            elevation_gain_m: None,
            avg_grade_percent: None,
            version: 1,
            updated_at: None,
            created_at: Some("2026-01-28T00:00:00Z".to_string()),
            enrichment: Default::default(),
            rank: None,
        }
    }

    /// Test: set_section_reference works for auto-detected (FrequentSection) sections
    #[test]
    fn test_set_section_reference_autodetected_section() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // Add two activities with the same route
        let coords = sample_coords();
        engine
            .add_activity(
                "activity-1".to_string(),
                coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();
        engine
            .add_activity(
                "activity-2".to_string(),
                coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();

        // Create and apply a FrequentSection with activity-1 as the representative
        let section = create_test_frequent_section(
            "sec_cycling_1",
            "activity-1",
            vec!["activity-1".to_string(), "activity-2".to_string()],
            coords.clone(),
        );
        engine.apply_sections(vec![section]).unwrap();
        // The registry assigns a stable opaque id; look it up (was "sec_cycling_1").
        let sid = engine.get_sections()[0].id.clone();

        // Verify initial state (from DATABASE, not in-memory cache)
        let db_section = engine.get_section(&sid).expect("Section should exist");
        assert_eq!(
            db_section.representative_activity_id,
            Some("activity-1".to_string())
        );
        assert!(!db_section.is_user_defined);

        // Set activity-2 as the new reference
        let result = engine.set_section_reference(&sid, "activity-2");
        assert!(
            result.is_ok(),
            "set_section_reference should succeed for auto-detected sections"
        );

        // Verify the reference was changed (from DATABASE)
        let db_section = engine.get_section(&sid).expect("Section should exist");
        assert_eq!(
            db_section.representative_activity_id,
            Some("activity-2".to_string())
        );
        assert!(db_section.is_user_defined);
    }

    // ==========================================================================
    // Bug Fix Tests (TDD)
    // ==========================================================================

    /// Bug 1: Setting reference on auto section should extract the section-matching portion,
    /// NOT use the entire activity track.
    ///
    /// The bug was that set_section_reference used `track.clone()` for auto sections,
    /// which replaced the short section polyline with the entire activity track (200 points
    /// instead of ~50).
    ///
    /// The fix extracts only the portion of the new activity that spatially overlaps with
    /// the section, preserving approximately the same geographic extent.
    #[test]
    fn test_set_section_reference_extracts_matching_portion_for_auto_section() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // Create a SHORT section polyline (50 points, ~5km)
        let section_coords: Vec<GpsPoint> = (0..50)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect();

        // Create a LONGER activity track (200 points, ~20km) that contains the section
        let long_activity_coords: Vec<GpsPoint> = (0..200)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect();

        // Add activities
        engine
            .add_activity(
                "activity-short".to_string(),
                section_coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();
        engine
            .add_activity(
                "activity-long".to_string(),
                long_activity_coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();

        // Create auto-detected section with the SHORT polyline
        let section = create_test_frequent_section(
            "sec_cycling_auto",
            "activity-short",
            vec!["activity-short".to_string(), "activity-long".to_string()],
            section_coords.clone(),
        );
        engine.apply_sections(vec![section]).unwrap();
        // Registry-assigned stable id (was "sec_cycling_auto").
        let sid = engine.get_sections()[0].id.clone();

        // Verify initial state from DATABASE (not in-memory cache)
        let db_section = engine
            .get_section(&sid)
            .expect("Section should exist in DB");
        assert_eq!(
            db_section.polyline.len(),
            50,
            "Initial section should have 50 points"
        );
        let initial_distance = compute_test_polyline_distance(&db_section.polyline);

        // Set the LONG activity as the new reference
        let result = engine.set_section_reference(&sid, "activity-long");
        assert!(result.is_ok());

        // CRITICAL ASSERTION: Read from DATABASE after update
        let db_section = engine
            .get_section(&sid)
            .expect("Section should exist in DB");

        // Polyline should be approximately the same length (NOT the full 200 points)
        // Allow some variance since spatial extraction may include slightly more/fewer points
        assert!(
            db_section.polyline.len() < 100,
            "BUG: Polyline was corrupted with entire activity track! \
             Expected ~50 points but got {}. Should extract only the section-matching portion.",
            db_section.polyline.len()
        );

        // Distance should be approximately the same (not 4x larger)
        let new_distance = compute_test_polyline_distance(&db_section.polyline);
        let distance_ratio = new_distance / initial_distance;
        assert!(
            distance_ratio > 0.8 && distance_ratio < 1.2,
            "BUG: Distance changed significantly from {} to {}! \
             Expected approximately the same distance after setting new reference.",
            initial_distance,
            new_distance
        );

        // Representative should be updated
        assert_eq!(
            db_section.representative_activity_id,
            Some("activity-long".to_string()),
            "Representative activity should be updated"
        );
    }

    /// Scenario: a section's line runs west to east and a ride that covers the
    /// same road east to west is set as its reference.
    ///
    /// Expected behaviour: the line keeps its orientation, so it still starts
    /// at the western end, and the row names the ride's range as read backwards.
    fn reversed_reference_sections() -> (PersistentEngine, String, String) {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let forward: Vec<GpsPoint> = (0..50)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect();
        let back: Vec<GpsPoint> = forward.iter().rev().cloned().collect();
        engine
            .add_activity(
                "ride-out".to_string(),
                forward.clone(),
                "cycling".to_string(),
            )
            .unwrap();
        engine
            .add_activity("ride-back".to_string(), back, "cycling".to_string())
            .unwrap();
        let section = create_test_frequent_section(
            "sec_cycling_reversed",
            "ride-out",
            vec!["ride-out".to_string(), "ride-back".to_string()],
            forward,
        );
        engine.apply_sections(vec![section]).unwrap();
        let sid = engine.get_sections()[0].id.clone();
        (engine, sid, "ride-back".to_string())
    }

    fn assert_line_keeps_orientation(engine: &PersistentEngine, sid: &str) {
        let section = engine.get_section(sid).unwrap();
        let first = &section.polyline[0];
        assert!(
            (first.latitude - 51.5074).abs() < 1e-3,
            "the line must still start at its original end, started at {}",
            first.latitude
        );
        assert!(section.representative_reversed, "the range reads backwards");
    }

    #[test]
    fn test_set_section_reference_keeps_line_direction_for_auto_section() {
        let (mut engine, sid, ride) = reversed_reference_sections();
        engine.set_section_reference(&sid, &ride).unwrap();
        assert_line_keeps_orientation(&engine, &sid);
    }

    #[test]
    fn test_set_section_reference_keeps_line_direction_for_custom_section() {
        let (mut engine, sid, ride) = reversed_reference_sections();
        engine
            .db
            .execute(
                "UPDATE sections SET section_type = 'custom' WHERE id = ?",
                rusqlite::params![sid],
            )
            .unwrap();
        engine.set_section_reference(&sid, &ride).unwrap();
        assert_line_keeps_orientation(&engine, &sid);
    }

    /// Bug 2: Reset reference should clear is_user_defined flag.
    ///
    /// NOTE: Fully regenerating the consensus polyline would require access to activity traces
    /// which are not stored in the database. For now, reset_section_reference only clears the
    /// is_user_defined flag. This is acceptable if Bug 1 is fixed (polyline won't be corrupted).
    #[test]
    fn test_reset_section_reference_clears_user_defined_flag() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // Create two activities with slightly different but overlapping routes
        let coords_1: Vec<GpsPoint> = (0..50)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect();
        let coords_2: Vec<GpsPoint> = (0..50)
            .map(|i| {
                GpsPoint::new(
                    51.5074 + i as f64 * 0.001 + 0.0001,
                    -0.1278 + i as f64 * 0.0005,
                )
            })
            .collect();

        engine
            .add_activity(
                "activity-1".to_string(),
                coords_1.clone(),
                "cycling".to_string(),
            )
            .unwrap();
        engine
            .add_activity(
                "activity-2".to_string(),
                coords_2.clone(),
                "cycling".to_string(),
            )
            .unwrap();

        // Create auto-detected section with consensus polyline from both activities
        let consensus_polyline: Vec<GpsPoint> = (0..50)
            .map(|i| {
                // Consensus should be average of both routes
                GpsPoint::new(
                    51.5074 + i as f64 * 0.001 + 0.00005, // midpoint
                    -0.1278 + i as f64 * 0.0005,
                )
            })
            .collect();

        let section = create_test_frequent_section(
            "sec_cycling_consensus",
            "activity-1",
            vec!["activity-1".to_string(), "activity-2".to_string()],
            consensus_polyline.clone(),
        );
        engine.apply_sections(vec![section]).unwrap();
        // Registry-assigned stable id (was "sec_cycling_consensus").
        let sid = engine.get_sections()[0].id.clone();

        // Set reference to activity-1 (marks as user_defined)
        engine.set_section_reference(&sid, "activity-1").unwrap();

        // Verify it's now user-defined (from DATABASE)
        let db_section = engine.get_section(&sid).expect("Section should exist");
        assert!(
            db_section.is_user_defined,
            "Section should be user-defined after set_section_reference"
        );

        // Now reset the reference
        let result = engine.reset_section_reference(&sid);
        assert!(result.is_ok());

        // CRITICAL ASSERTION: After reset, read from DATABASE
        let db_section = engine.get_section(&sid).expect("Section should exist");

        // Should not be user-defined anymore
        assert!(
            !db_section.is_user_defined,
            "BUG: Section should not be user-defined after reset"
        );
    }

    /// Bug 4: Activity traces should be cleared after section save to prevent memory leak.
    /// The bug was that activity_traces in FrequentSection accumulated GPS data and was never cleared.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_activity_traces_cleared_after_section_save() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // Create activities with GPS tracks
        let coords: Vec<GpsPoint> = (0..1000)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.0001, -0.1278 + i as f64 * 0.00005))
            .collect();

        for i in 0..10 {
            engine
                .add_activity(
                    format!("activity-{}", i),
                    coords.clone(),
                    "cycling".to_string(),
                )
                .unwrap();
        }

        // Create section with activity traces populated
        let mut section = create_test_frequent_section(
            "sec_memory_test",
            "activity-0",
            (0..10).map(|i| format!("activity-{}", i)).collect(),
            coords[0..50].to_vec(),
        );

        // Simulate what happens during section detection - traces get populated
        for i in 0..10 {
            section.activity_traces.insert(
                format!("activity-{}", i),
                coords.clone(), // 1000 points each
            );
        }

        // Apply sections (this saves to DB)
        engine.apply_sections(vec![section]).unwrap();

        // CRITICAL ASSERTION: After save, activity_traces should be cleared from in-memory sections
        // to prevent memory leak
        let in_memory_section_traces_empty =
            engine.sections.iter().all(|s| s.activity_traces.is_empty());
        assert!(
            in_memory_section_traces_empty,
            "BUG: Memory leak! activity_traces should be cleared after save. \
             These GPS traces are no longer needed and should be cleared."
        );
    }

    /// Data integrity test: After set_section_reference, stored distance should match polyline.
    /// This verifies that when we extract the matching portion, the distance field is correctly
    /// updated to match the new polyline.
    #[test]
    fn test_section_distance_matches_polyline() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // Create section polyline
        let coords: Vec<GpsPoint> = (0..50)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect();

        // Longer activity
        let long_coords: Vec<GpsPoint> = (0..200)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect();

        engine
            .add_activity(
                "activity-short".to_string(),
                coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();
        engine
            .add_activity(
                "activity-long".to_string(),
                long_coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();

        // Create section with CORRECT distance matching the polyline
        let mut section = create_test_frequent_section(
            "sec_integrity",
            "activity-short",
            vec!["activity-short".to_string(), "activity-long".to_string()],
            coords.clone(),
        );
        // Fix the distance to match the actual polyline
        section.distance_meters = compute_test_polyline_distance(&coords);
        engine.apply_sections(vec![section]).unwrap();
        // Registry-assigned stable id (was "sec_integrity").
        let sid = engine.get_sections()[0].id.clone();

        // Get initial state from DB
        let db_section_before = engine.get_section(&sid).expect("Section should exist");
        let initial_distance = db_section_before.distance_meters;

        // Set reference to the longer activity
        engine.set_section_reference(&sid, "activity-long").unwrap();

        // Read from DATABASE after update
        let db_section = engine.get_section(&sid).expect("Section should exist");

        // Distance should be approximately the same (within 20% since we're extracting matching portion)
        let distance_ratio = db_section.distance_meters / initial_distance;
        assert!(
            distance_ratio > 0.8 && distance_ratio < 1.2,
            "Distance changed too much. Before: {}, After: {}",
            initial_distance,
            db_section.distance_meters
        );

        // CRITICAL: Verify stored distance matches computed distance from polyline (data integrity)
        let computed_distance = compute_test_polyline_distance(&db_section.polyline);
        let integrity_diff = (db_section.distance_meters - computed_distance).abs();
        assert!(
            integrity_diff < 10.0, // Allow 10m tolerance
            "Stored distance ({}) doesn't match polyline distance ({})! Data integrity issue.",
            db_section.distance_meters,
            computed_distance
        );
    }

    /// Helper function to compute distance for tests
    fn compute_test_polyline_distance(points: &[GpsPoint]) -> f64 {
        if points.len() < 2 {
            return 0.0;
        }
        points
            .windows(2)
            .map(|w| {
                let dlat = (w[1].latitude - w[0].latitude).to_radians();
                let dlon = (w[1].longitude - w[0].longitude).to_radians();
                let a = (dlat / 2.0).sin().powi(2)
                    + w[0].latitude.to_radians().cos()
                        * w[1].latitude.to_radians().cos()
                        * (dlon / 2.0).sin().powi(2);
                6_371_000.0 * 2.0 * a.sqrt().asin()
            })
            .sum()
    }

    /// Test that set_section_reference re-matches activities against the new polyline.
    /// Activities that no longer overlap should be removed from the junction table.
    #[test]
    fn test_set_section_reference_rematches_activities() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // Create section polyline in a specific area
        let section_coords: Vec<GpsPoint> = (0..50)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect();

        // Activity 1: overlaps with section (same area)
        let activity1_coords: Vec<GpsPoint> = (0..60)
            .map(|i| GpsPoint::new(51.5074 + i as f64 * 0.001, -0.1278 + i as f64 * 0.0005))
            .collect();

        // Activity 2: overlaps with section (same area)
        let activity2_coords: Vec<GpsPoint> = (0..55)
            .map(|i| {
                GpsPoint::new(
                    51.5074 + i as f64 * 0.001,
                    -0.1278 + i as f64 * 0.0005 + 0.0001,
                )
            })
            .collect();

        // Activity 3: does NOT overlap (different area entirely)
        let activity3_coords: Vec<GpsPoint> = (0..50)
            .map(|i| GpsPoint::new(52.5 + i as f64 * 0.001, 0.0 + i as f64 * 0.0005))
            .collect();

        // Add activities
        engine
            .add_activity(
                "activity-1".to_string(),
                activity1_coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();
        engine
            .add_activity(
                "activity-2".to_string(),
                activity2_coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();
        engine
            .add_activity(
                "activity-3".to_string(),
                activity3_coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();

        // Create section with all 3 activities (even though activity-3 doesn't actually overlap)
        let section = create_test_frequent_section(
            "sec_rematch_test",
            "activity-1",
            vec![
                "activity-1".to_string(),
                "activity-2".to_string(),
                "activity-3".to_string(),
            ],
            section_coords.clone(),
        );
        engine.apply_sections(vec![section]).unwrap();
        // Registry-assigned stable id (was "sec_rematch_test").
        let sid = engine.get_sections()[0].id.clone();

        // Verify initial state: all 3 activities are associated
        let db_section = engine.get_section(&sid).expect("Section should exist");
        assert_eq!(
            db_section.activity_ids.len(),
            3,
            "Initial section should have 3 activities"
        );

        // Set activity-1 as reference (this triggers re-matching)
        engine.set_section_reference(&sid, "activity-1").unwrap();

        // After re-matching, only activities 1 and 2 should remain (they overlap)
        // Activity 3 should be removed (it's in a completely different area)
        let db_section = engine.get_section(&sid).expect("Section should exist");

        // Activity-3 should have been removed (doesn't overlap)
        assert!(
            !db_section.activity_ids.contains(&"activity-3".to_string()),
            "Activity-3 should be removed after re-matching (doesn't overlap with section)"
        );

        // Activities 1 and 2 should still be present
        assert!(
            db_section.activity_ids.contains(&"activity-1".to_string()),
            "Activity-1 should still be present after re-matching"
        );
        assert!(
            db_section.activity_ids.contains(&"activity-2".to_string()),
            "Activity-2 should still be present after re-matching"
        );
    }

    /// Regression: a freshly-detected section must have non-NULL `lap_time`/`lap_pace`
    /// in `section_activities` immediately after `apply_sections()` - no lazy
    /// backfill trip on the first `get_section_performances()` call.
    ///
    /// `save_sections_with_events()` runs the lap backfill, which times each portion
    /// between the section's gates from the stored track and stream. A stream
    /// that arrives after detection is timed when it lands.
    #[test]
    fn test_lap_time_populated_by_apply_sections() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // Two activities sharing the same route.
        let coords = sample_coords();
        engine
            .add_activity(
                "activity-1".to_string(),
                coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();
        engine
            .add_activity(
                "activity-2".to_string(),
                coords.clone(),
                "cycling".to_string(),
            )
            .unwrap();

        // Seed time streams for both activities: 0s..49s at 1s cadence.
        // 50 points means indices 0..=49 are all valid.
        let times: Vec<u32> = (0..50u32).collect();
        let all_times: Vec<u32> = times.iter().chain(times.iter()).copied().collect();
        let offsets: Vec<u32> = vec![0, times.len() as u32];
        engine.set_time_streams_flat(
            &["activity-1".to_string(), "activity-2".to_string()],
            &all_times,
            &offsets,
        );

        // Apply a section spanning the full track (index 0..49).
        let section = create_test_frequent_section(
            "sec_lap_time",
            "activity-1",
            vec!["activity-1".to_string(), "activity-2".to_string()],
            coords,
        );
        engine
            .apply_sections(vec![section])
            .expect("apply_sections");
        // Registry-assigned stable id (was "sec_lap_time").
        let sid = engine.get_sections()[0].id.clone();

        // Read back junction rows directly - do NOT call `get_section_performances`
        // (that path would mask a lap the save left untimed).
        let rows: Vec<(String, Option<f64>, Option<f64>)> = engine
            .db
            .prepare(
                "SELECT activity_id, lap_time, lap_pace
                 FROM section_activities WHERE section_id = ?
                 ORDER BY activity_id",
            )
            .and_then(|mut stmt| {
                stmt.query_map([&sid], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<f64>>(1)?,
                        row.get::<_, Option<f64>>(2)?,
                    ))
                })
                .map(|iter| iter.filter_map(|r| r.ok()).collect())
            })
            .expect("read junction rows");

        assert_eq!(rows.len(), 2, "expected one junction row per portion");
        let section_length: f64 = engine
            .db
            .query_row(
                "SELECT distance_meters FROM sections WHERE id = ?",
                [&sid],
                |row| row.get(0),
            )
            .unwrap();
        for (activity_id, lap_time, lap_pace) in &rows {
            assert!(
                lap_time.is_some(),
                "lap_time should be populated during save_sections_with_events for {}",
                activity_id
            );
            assert!(
                lap_pace.is_some(),
                "lap_pace should be populated during save_sections_with_events for {}",
                activity_id
            );
            // Points 0 to 49 on a 1-second-cadence stream = 49s.
            assert!(
                (lap_time.unwrap() - 49.0).abs() < 0.001,
                "expected lap_time ≈ 49s for {}, got {:?}",
                activity_id,
                lap_time
            );
            // The section's length over the time.
            assert!(
                (lap_pace.unwrap() - (section_length / 49.0)).abs() < 0.001,
                "expected lap_pace ≈ section length/time for {}, got {:?}",
                activity_id,
                lap_pace
            );
        }
    }

    /// A pass timed over its own indices, which every kind of pass shares
    /// before its gates are looked for.
    fn indexed(
        times: Option<&[u32]>,
        track_len: usize,
        start_index: u32,
        end_index: u32,
        distance_meters: f64,
    ) -> (Option<f64>, Option<f64>) {
        use super::sections::lap_timing::{PassSpan, time_pass};
        let track = vec![GpsPoint::new(46.0, 7.0); track_len];
        let timed = time_pass(
            times,
            Some(&track),
            None,
            &PassSpan {
                direction: "partial",
                start_index,
                end_index,
                distance_meters,
            },
        );
        (timed.time, timed.pace)
    }

    /// Scenario: `fetch_time_stream` has reduced `time` through the `latlng`
    /// mask since 2026-08-16, so a stream stored since then is positional to
    /// the stored track. Every released 0.3.x stored the raw series, which
    /// keeps the samples the coordinate mask drops and is longer than the
    /// track by the number of unfixed ones. On the July export that is 587 of
    /// 733 activities, and the lap times read off them are wrong: 728 laps off
    /// by more than 2 s, p95 22 s, worst 1,043 s.
    ///
    /// Expected behaviour: the same length rule the detector's stream loader
    /// and the scrubber's body builder already apply. A stream whose length
    /// disagrees with its track is not in the track's index space, so it
    /// cannot time a traversal at all.
    #[test]
    fn a_stream_that_is_not_the_track_length_times_nothing() {
        let times: Vec<u32> = vec![0, 10, 20, 30, 40];

        assert_eq!(
            indexed(Some(&times), 5, 0, 3, 90.0).0,
            Some(20.0),
            "a stream the length of its track times the traversal"
        );
        assert_eq!(
            indexed(Some(&times), 4, 0, 3, 90.0),
            (None, None),
            "one sample longer than the track is the pre-mask shape"
        );
        assert_eq!(
            indexed(Some(&times), 6, 0, 3, 90.0),
            (None, None),
            "and shorter is no better"
        );
    }

    /// Regression: a pass handles the zero-span and missing-stream edge cases by
    /// returning `(None, None)` - never panics on out-of-bounds indices.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_time_pass_edge_cases() {
        // No stream available.
        assert_eq!(indexed(None, 3, 0, 2, 100.0), (None, None));

        // Zero-duration traversal: `1..1` holds no points at all.
        let times: Vec<u32> = vec![10, 20, 30];
        assert_eq!(indexed(Some(&times), 3, 1, 1, 100.0), (None, None));

        // Out of bounds end_index.
        assert_eq!(indexed(Some(&times), 3, 0, 99, 100.0), (None, None));

        // `0..2` is the points at 0 and 1, so 10s; 100m/10s = 10 m/s.
        let (lap_time, lap_pace) = indexed(Some(&times), 3, 0, 2, 100.0);
        assert_eq!(lap_time, Some(10.0));
        assert_eq!(lap_pace, Some(10.0));
    }

    /// `section_activities.end_index` is the half-open end every writer stores,
    /// so a portion that runs to the last point of its activity carries
    /// `end_index == point_count` and has to be timed, not dropped.
    #[test]
    fn lap_time_reads_the_half_open_end() {
        let times: Vec<u32> = vec![0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
        let n = times.len();

        // Ends on the last point: `0..10` on a ten-point track.
        assert_eq!(
            indexed(Some(&times), n, 0, n as u32, 90.0),
            (Some(9.0), Some(10.0))
        );

        // Ends one short of it, and is a second shorter for it.
        assert_eq!(indexed(Some(&times), n, 0, n as u32 - 1, 90.0).0, Some(8.0));

        // A single-point portion spans no time.
        assert_eq!(indexed(Some(&times), n, 4, 5, 90.0), (None, None));

        // The placeholder row `create_section` writes, before a rescan fills it.
        assert_eq!(indexed(Some(&times), n, 0, 0, 0.0), (None, None));

        // One past the end of the track is not a lap, however long the stream is.
        assert_eq!(
            indexed(Some(&times), n, 0, n as u32 + 1, 90.0),
            (None, None)
        );

        // A start beyond the stream is not a lap either.
        assert_eq!(indexed(Some(&times), n, 20, 25, 90.0), (None, None));
    }
}

#[cfg(test)]
mod haversine_parity_tests {
    use super::haversine_distance_meters;

    /// Shared with `src/__tests__/lib/haversineParity.test.ts`. Both sides assert
    /// the same fixtures, so a change to either formula or radius fails here and
    /// there rather than drifting into two screens showing different numbers.
    const FIXTURES: &[(f64, f64, f64, f64, f64)] = &[
        (46.2044, 6.1432, 46.5197, 6.6323, 51_359.28),
        (46.2276, 7.3597, 46.2276, 7.3597, 0.0),
        (-37.8136, 144.9631, -33.8688, 151.2093, 713_428.47),
        (0.0, 0.0, 0.0, 1.0, 111_195.08),
        (0.0, 0.0, 1.0, 0.0, 111_195.08),
    ];

    #[test]
    fn distances_match_the_typescript_fixtures() {
        for &(lat1, lng1, lat2, lng2, expected) in FIXTURES {
            let actual = haversine_distance_meters(lat1, lng1, lat2, lng2);
            assert!(
                (actual - expected).abs() < 0.05,
                "({lat1}, {lng1}) to ({lat2}, {lng2}): expected {expected}, got {actual}"
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn uses_the_iugg_mean_radius() {
        let half_great_circle = haversine_distance_meters(0.0, 0.0, 0.0, 180.0);
        assert!((half_great_circle - 20_015_114.44).abs() < 0.5);
    }

    /// The crate holds one great-circle formula, tracematch's, and the helper
    /// here is the lat/lng signature over it. Two bodies agreeing today is
    /// what a parity test papers over; one body cannot drift at all.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_helper_is_tracematchs_formula_exactly() {
        for &(lat1, lng1, lat2, lng2, _) in FIXTURES {
            let point = |lat, lng| tracematch::GpsPoint {
                latitude: lat,
                longitude: lng,
                elevation: None,
            };
            assert_eq!(
                haversine_distance_meters(lat1, lng1, lat2, lng2),
                tracematch::geo_utils::haversine_distance(&point(lat1, lng1), &point(lat2, lng2)),
                "({lat1}, {lng1}) to ({lat2}, {lng2}) took a different formula"
            );
        }
    }

    /// `geo` reaches this crate through tracematch, which owns the formula.
    /// A direct dependency is how a second copy gets written next time.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn veloqrs_does_not_depend_on_geo_directly() {
        let manifest = include_str!("../../Cargo.toml");
        let declared = manifest
            .lines()
            .map(str::trim)
            .any(|line| line.starts_with("geo ") || line.starts_with("geo="));
        assert!(!declared, "veloqrs/Cargo.toml still declares `geo`");
    }
}

#[cfg(test)]
mod polyline_overlap_latitude_tests {
    use super::compute_polyline_overlap;

    /// A degree of longitude is about 111 km at the equator and about 62 km at
    /// 56 N. Padding the search envelope equally on both axes therefore reaches
    /// too little east-west at high latitude, and points inside the threshold
    /// are never handed to the haversine check.
    #[test]
    fn east_west_overlap_is_found_at_nordic_latitudes() {
        // Two north-south lines separated EAST-WEST by 45 m, inside the 50 m
        // threshold. At 55.7 N that is 7.17e-4 degrees of longitude, wider than
        // the 6.76e-4 degrees a latitude-blind envelope reaches, so the old
        // envelope missed every point and the haversine never ran.
        let lat: f64 = 55.7;
        let offset_deg = 45.0 / (111_320.0 * lat.to_radians().cos());

        let a: Vec<f64> = (0..20)
            .flat_map(|i| vec![lat + i as f64 * 0.0005, 12.5])
            .collect();
        let b: Vec<f64> = (0..20)
            .flat_map(|i| vec![lat + i as f64 * 0.0005, 12.5 + offset_deg])
            .collect();

        let overlap = compute_polyline_overlap(a, b, 50.0).unwrap();
        assert!(
            overlap > 0.9,
            "expected the lines to overlap at latitude {lat}, got {overlap}"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_same_geometry_overlaps_at_the_equator() {
        // Unchanged by the fix: at the equator the two paddings coincide.
        let offset_deg = 45.0 / 111_320.0;
        let a: Vec<f64> = (0..20).flat_map(|i| vec![i as f64 * 0.0005, 0.0]).collect();
        let b: Vec<f64> = (0..20)
            .flat_map(|i| vec![i as f64 * 0.0005, offset_deg])
            .collect();

        assert!(compute_polyline_overlap(a, b, 50.0).unwrap() > 0.9);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn distant_lines_do_not_overlap() {
        let a: Vec<f64> = (0..20)
            .flat_map(|i| vec![55.7, 12.5 + i as f64 * 0.0005])
            .collect();
        let b: Vec<f64> = (0..20)
            .flat_map(|i| vec![55.9, 12.5 + i as f64 * 0.0005])
            .collect();

        assert_eq!(compute_polyline_overlap(a, b, 50.0).unwrap(), 0.0);
    }
}

/// Scenario: a caller hands the engine a flat coordinate array that is not a
/// whole number of points.
///
/// Expected behaviour: the call is refused. `chunks_exact(2)` drops an odd
/// trailing value without a word, so the overlap was computed over one point
/// fewer than the caller sent and the answer looked like a real one.
#[cfg(test)]
mod polyline_overlap_input_tests {
    use super::compute_polyline_overlap;

    fn line(points: usize) -> Vec<f64> {
        (0..points)
            .flat_map(|i| vec![55.7 + i as f64 * 0.0005, 12.5])
            .collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_odd_first_line_is_refused() {
        let mut a = line(20);
        a.push(55.8);
        let err = compute_polyline_overlap(a, line(20), 50.0).unwrap_err();
        assert!(err.to_string().contains("coords_a"), "got {err}");
        assert!(err.to_string().contains("41"), "got {err}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_odd_second_line_is_refused() {
        let mut b = line(20);
        b.push(55.8);
        let err = compute_polyline_overlap(line(20), b, 50.0).unwrap_err();
        assert!(err.to_string().contains("coords_b"), "got {err}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_line_is_no_overlap_rather_than_an_error() {
        assert_eq!(
            compute_polyline_overlap(Vec::new(), line(20), 50.0).unwrap(),
            0.0
        );
        assert_eq!(
            compute_polyline_overlap(line(20), Vec::new(), 50.0).unwrap(),
            0.0
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_single_stray_value_is_refused_rather_than_read_as_empty() {
        let err = compute_polyline_overlap(vec![55.7], line(20), 50.0).unwrap_err();
        assert!(err.to_string().contains("coords_a"), "got {err}");
    }
}

/// Counting commits is how a writer proves it holds one transaction rather
/// than one autocommit per row, which under the engine lock is one fsync the
/// JavaScript thread waits out.
#[cfg(test)]
pub(crate) mod commit_counter {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::PersistentEngine;

    pub(crate) fn watch(engine: &mut PersistentEngine) -> Arc<AtomicUsize> {
        let commits = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&commits);
        engine
            .db
            .commit_hook(Some(move || {
                seen.fetch_add(1, Ordering::SeqCst);
                false
            }))
            .unwrap();
        commits
    }

    pub(crate) fn count(commits: &Arc<AtomicUsize>) -> usize {
        commits.load(Ordering::SeqCst)
    }
}

#[cfg(test)]
mod detection_progress_percent {
    use super::SectionDetectionProgress;

    /// Every phase a run can enter has to carry a weight. The `_` arm returns
    /// 50 on purpose, for the refusal phases that are not a position in a run
    /// (`suspended`, `cutover_owed`), so a run phase that falls through there
    /// reads as half done wherever it actually is.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_run_phase_carries_a_weight_of_its_own() {
        let progress = SectionDetectionProgress::new();
        let run_phases = [
            "loading",
            "analyzing",
            "saving",
            "recomputing_indicators",
            "diffing",
            "complete",
        ];

        let mut last = 0;
        for phase in run_phases {
            progress.set_phase(phase, 0);
            let percent = progress.get_percent();
            assert_ne!(
                percent, 50,
                "'{phase}' fell through to the unknown-phase sentinel"
            );
            assert!(
                percent >= last,
                "'{phase}' reads {percent}, behind the phase before it at {last}"
            );
            last = percent;
        }
        assert_eq!(last, 100, "the run ends at 100");
    }

    /// The refusal phases keep the sentinel: they are not a position in a run
    /// and must not pretend to be one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_phase_that_is_not_a_run_phase_still_reads_fifty() {
        let progress = SectionDetectionProgress::new();
        for phase in ["suspended", "cutover_owed", "aborted"] {
            progress.set_phase(phase, 0);
            assert_eq!(progress.get_percent(), 50, "'{phase}' is not a run phase");
        }
    }
}

#[cfg(test)]
mod write_pragma_tests {
    /// `PRAGMA synchronous` reads back as an integer: 0 OFF, 1 NORMAL, 2 FULL.
    /// The default is FULL, so a writer that never sets it pays two fsyncs a
    /// commit on whichever thread asked.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn write_pragmas_put_a_connection_on_normal_synchronous() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        assert_eq!(
            conn.query_row("PRAGMA synchronous", [], |r| r.get::<_, i32>(0))
                .unwrap(),
            2
        );

        super::apply_write_pragmas(&conn).unwrap();

        assert_eq!(
            conn.query_row("PRAGMA synchronous", [], |r| r.get::<_, i32>(0))
                .unwrap(),
            1
        );
    }

    /// SQLite reuses a reset WAL from the start and leaves the file at its high
    /// water mark unless the connection sets a size limit, so one large
    /// transaction would hold its bytes on disk for the rest of the install.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_reset_wal_is_truncated_after_one_large_transaction() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("probe.db");
        let wal = dir.path().join("probe.db-wal");
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.pragma_update(None, "journal_mode", "WAL").unwrap();
        super::apply_write_pragmas(&conn).unwrap();
        conn.execute_batch("CREATE TABLE blobs (id INTEGER PRIMARY KEY, body BLOB)")
            .unwrap();

        conn.execute(
            "INSERT INTO blobs (body) VALUES (zeroblob(?1))",
            [10 * 1024 * 1024],
        )
        .unwrap();
        conn.execute("INSERT INTO blobs (body) VALUES (x'01')", [])
            .unwrap();
        conn.query_row("PRAGMA wal_checkpoint(PASSIVE)", [], |_| Ok(()))
            .unwrap();
        conn.execute("INSERT INTO blobs (body) VALUES (x'02')", [])
            .unwrap();

        let page_size: i64 = conn
            .query_row("PRAGMA page_size", [], |r| r.get(0))
            .unwrap();
        let one_frame = page_size + 24;
        let wal_len = std::fs::metadata(&wal).unwrap().len();
        assert!(
            wal_len <= 4 * 1024 * 1024 + one_frame as u64,
            "the -wal stayed at {wal_len} bytes after a checkpoint and a reset"
        );
    }
}

/// An auto section the athlete can see: not disabled and not superseded. The
/// two review counters and the hide filters both turn on this.
/// What a reload would cost, measured rather than argued.
///
/// A reload has to pick up what another process wrote, and the choice is
/// between a full `load()` and a targeted reload of the tiers a push actually
/// invalidates. `load()` is the only loader there has ever been, and it pulls
/// every section's whole polyline, which is the notification extension's
/// memory risk and which on a resume is a launch-sized cost paid on every
/// push.
///
/// The loaders are `pub(super)`, so this lives in the crate rather than in a
/// bench. Nothing asserts, it prints a table, and it is `#[ignore]`d because
/// it needs a real library:
///
///     VELOQ_DEVICE_DB=/tmp/routes.db \
///       cargo test -p veloqrs --lib --release -- --ignored --nocapture reload_cost
///
/// **Memory needs one process per shape.** Within one process the allocator
/// grows for the first shape and every later one reuses what it freed, so the
/// deltas read as zero and the comparison is a lie. `VELOQ_RELOAD_SHAPE` runs
/// a single shape and reports the process's own peak, `VmHWM`:
///
///     for s in full groups metrics metadata evidence; do
///       VELOQ_RELOAD_SHAPE=$s VELOQ_DEVICE_DB=/tmp/routes.db \
///         cargo test -p veloqrs --lib --release -- --ignored --nocapture reload_cost
///     done
///
/// On the test handset, which is where the numbers belong, because the engine budgets
/// are that handset's frame:
///
///     cargo test -p veloqrs --lib --release --no-run --target aarch64-linux-android
///     adb push <the binary> /data/local/tmp/
///     adb shell "cd /data/local/tmp && TMPDIR=/data/local/tmp \
///       VELOQ_DEVICE_DB=/data/local/tmp/routes.db VELOQ_RELOAD_SHAPE=full \
///       ./veloqrs-<hash> --ignored --nocapture reload_cost"
#[cfg(test)]
mod reload_cost {
    use super::*;
    use std::path::PathBuf;
    use std::time::Instant;

    /// This process's peak resident bytes, or 0 where `/proc` is not there.
    ///
    /// The high-water mark rather than the current size, because an allocator
    /// that has already grown hides what a load cost. It is a whole-process
    /// figure, so it is only a measure of one shape when the process ran one.
    fn peak_resident_bytes() -> u64 {
        let Ok(status) = std::fs::read_to_string("/proc/self/status") else {
            return 0;
        };
        for line in status.lines() {
            let Some(rest) = line.strip_prefix("VmHWM:") else {
                continue;
            };
            let kb: u64 = rest
                .split_whitespace()
                .next()
                .and_then(|f| f.parse().ok())
                .unwrap_or(0);
            return kb * 1024;
        }
        0
    }

    /// A copy of the athlete's library, sidecars included, so it is never
    /// migrated or written in place. The library runs under WAL, so the main
    /// file alone leaves out every commit since the last checkpoint and reads
    /// as a smaller library rather than a broken copy.
    fn corpus() -> Option<(tempfile::TempDir, PathBuf)> {
        let Ok(named) = std::env::var("VELOQ_DEVICE_DB") else {
            eprintln!("skipped: no VELOQ_DEVICE_DB, so there is no library to measure");
            return None;
        };
        let src = PathBuf::from(&named);
        if !src.exists() {
            eprintln!("skipped: VELOQ_DEVICE_DB={named} does not exist");
            return None;
        }
        let dir = tempfile::TempDir::new().expect("tempdir");
        let dst = dir.path().join("routes.db");
        std::fs::copy(&src, &dst).expect("copy the library");
        for suffix in ["-wal", "-shm"] {
            let from = PathBuf::from(format!("{}{suffix}", src.display()));
            if from.exists() {
                std::fs::copy(&from, dir.path().join(format!("routes.db{suffix}")))
                    .expect("copy the sidecar");
            }
        }
        Some((dir, dst))
    }

    fn open(path: &std::path::Path) -> PersistentEngine {
        PersistentEngine::new(path.to_str().expect("utf-8")).expect("open")
    }

    fn ms(at: Instant) -> f64 {
        at.elapsed().as_secs_f64() * 1000.0
    }

    /// One shape, one process, so `VmHWM` speaks for it.
    fn run_one_shape(path: &std::path::Path, shape: &str) {
        let at = Instant::now();
        let mut engine = open(path);
        let open_ms = ms(at);
        let at = Instant::now();
        match shape {
            "full" => engine.load().expect("load"),
            "groups" => {
                engine.load_groups().expect("groups");
                engine.load_sections().expect("sections");
            }
            "metrics" => {
                engine.load_groups().expect("groups");
                engine.load_sections().expect("sections");
                engine.load_activity_metrics().expect("metrics");
            }
            "metadata" => engine.load_metadata().expect("metadata"),
            "evidence" => {
                engine.load().expect("load");
                let restored = engine.restore_evidence_cache();
                println!("[reload]   evidence cache restored={restored}");
            }
            other => panic!("unknown VELOQ_RELOAD_SHAPE={other}"),
        }
        let load_ms = ms(at);
        println!(
            "[reload] shape={shape:<9} open={open_ms:7.1}ms load={load_ms:7.1}ms peak_rss={:6.1}MB",
            peak_resident_bytes() as f64 / (1024.0 * 1024.0)
        );
    }

    /// Every loader `load()` runs, in its order, timed on one engine.
    ///
    /// Timing is not confounded the way memory is, so this stays one process:
    /// each loader runs once against a cold tier, which is what a reload would
    /// meet.
    fn run_breakdown(path: &std::path::Path) {
        let mut engine = open(path);
        type Loader = fn(&mut PersistentEngine) -> SqlResult<()>;
        let loaders: [(&str, Loader); 7] = [
            ("metadata", |e| e.load_metadata()),
            ("groups", |e| e.load_groups()),
            ("sections", |e| e.load_sections()),
            ("processed_activity_ids", |e| {
                e.load_processed_activity_ids()
            }),
            ("activity_metrics", |e| e.load_activity_metrics()),
            ("match_strictness", |e| {
                e.load_match_strictness_from_settings()
            }),
            ("section_config", |e| e.load_section_config_from_settings()),
        ];
        let mut total = 0.0;
        for (name, loader) in loaders {
            let at = Instant::now();
            loader(&mut engine).unwrap_or_else(|e| panic!("{name}: {e}"));
            let each = ms(at);
            total += each;
            println!("[reload]   {name:<24} {each:7.1}ms");
        }
        let at = Instant::now();
        let restored = engine.restore_evidence_cache();
        println!(
            "[reload]   {:<24} {:7.1}ms restored={restored}",
            "restore_evidence_cache",
            ms(at)
        );
        println!("[reload]   {:<24} {total:7.1}ms", "seven loaders");
    }

    #[test]
    #[ignore = "a reload timing against a real library, run by hand"]
    fn reload_cost_against_a_real_library() {
        let Some((_dir, path)) = corpus() else { return };
        let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        println!("[reload] library {:.1}MB", bytes as f64 / (1024.0 * 1024.0));

        match std::env::var("VELOQ_RELOAD_SHAPE") {
            Ok(shape) => run_one_shape(&path, &shape),
            Err(_) => run_breakdown(&path),
        }
    }
}

#[cfg(test)]
#[path = "tests/write_txn.rs"]
mod write_txn_tests;

#[cfg(test)]
mod nearby_distance_tests {
    use super::nearby_distance_meters;
    use crate::Bounds;

    fn square(min: f64, max: f64) -> Bounds {
        Bounds {
            min_lat: min,
            max_lat: max,
            min_lng: min,
            max_lng: max,
        }
    }

    #[test]
    fn a_row_with_bounds_reads_its_centre_distance_from_the_position() {
        let bounds = square(10.0, 12.0);
        let at_centre = nearby_distance_meters(Some(&bounds), 11.0, 11.0);
        assert_eq!(at_centre, Some(0.0));
        let apart = nearby_distance_meters(Some(&bounds), 11.0, 12.0).unwrap();
        assert!((apart - 109_000.0).abs() < 2_000.0, "{apart}");
    }

    #[test]
    fn no_position_or_no_bounds_carries_no_distance() {
        let bounds = square(10.0, 12.0);
        assert_eq!(nearby_distance_meters(Some(&bounds), f64::NAN, 11.0), None);
        assert_eq!(nearby_distance_meters(Some(&bounds), 11.0, f64::NAN), None);
        assert_eq!(nearby_distance_meters(None, 11.0, 11.0), None);
    }
}
