//! The pinned offline base: the ground an athlete's own regions need.
//!
//! An opportunistic store only ever holds what has already been browsed, so a
//! fresh install that syncs and then loses the radio has nothing to draw. This
//! fetches the low zooms around the athlete's own activity bounds once, pinned,
//! so eviction takes a stray pan long before it takes the world.
//!
//! What it does not do is decide what the ground is made of. The sources, their
//! templates and the zoom band are handed in, the way every other template here
//! is: the page knows which sources draw the basemap and Rust does not.

use std::collections::HashSet;
use std::future::Future;
use std::ops::RangeInclusive;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use super::{TileFetchError, TileFetcher, TileStore, notfound, throttle};
use crate::heatmap::raster::tiles_for_bounds;
use crate::persistence::read_pool::with_read_conn;
use crate::persistence::settings::setting_from;
use crate::poison::Recover;
use crate::remote::preferences::{FfiLinkMapPreferences, MAP_PREFERENCES_KEY, decode_maps};
use serde_json::Value;
use tracematch::Bounds;

/// The setting the offline budget and the keep-areas switch share.
const TILE_CACHE_KEY: &str = "veloq-tile-cache";

/// The zooms the ground pre-seed covers.
///
/// z0-1 ships in the app rather than being seeded per device, so it is outside
/// the store and outside this budget. The Natural Earth raster is not kept
/// above z6, and z2 belongs to the per-athlete set rather than a global one,
/// since a whole z2 level is 14 MB of vector against the handful of tiles one
/// athlete's bounds touch. That leaves z2 to z5: the world view, plus the
/// region around every activity.
pub const GROUND_ZOOMS: RangeInclusive<u8> = 2..=5;

/// What the ground pre-seed may spend, the top of the 1-10 MB the offline base
/// was scoped to.
///
/// Priced per tile and never per level: a whole z3 level is 18 MB, and the
/// tiles one athlete's bounds touch are a handful of it.
pub const GROUND_BUDGET_BYTES: u64 = 10 * 1024 * 1024;
pub const TERRAIN_ZOOMS: RangeInclusive<u8> = 8..=12;
/// The source the elevation tiles are stored under, as the style names it.
pub const TERRAIN_SOURCE: &str = "terrain";

/// The sources the 2D basemap draws its ground from, as the style names them.
///
/// Agreed with `LIBERTY_SOURCES` in `styles/liberty/sources.ts`, the way the
/// heatmap's and satellite's source names already are. The dark style draws the
/// vector source and the light style paints `ne2_shaded` under it below z7, so
/// seeding one of the two leaves the other theme on background colour.
const GROUND_SOURCES: [&str; 2] = ["openmaptiles", "ne2_shaded"];

/// One source the pre-seed covers, as the page named it.
#[derive(Debug, Clone)]
pub struct PreseedSource {
    /// The store's source directory, which is the style's own source key.
    pub name: String,
    /// A resolved `{z}/{x}/{y}` template, never a TileJSON url.
    pub template: String,
    /// What its tiles are filed under.
    pub ext: String,
    /// The zooms to take for this source. Per source rather than per pass, so
    /// a heavier source can stop shallower than the ground does.
    pub zooms: RangeInclusive<u8>,
}

/// One tile the pre-seed will take.
///
/// Carries its own url and extension so the pass that fetches it reads no
/// configuration of its own: the plan is the whole instruction.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedTile {
    pub source: String,
    pub z: u8,
    pub x: u32,
    pub y: u32,
    pub url: String,
    pub ext: String,
}

/// What one pass did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SeedOutcome {
    /// Tiles taken from the host and stored pinned.
    pub fetched: u32,
    /// Tiles the store already held, pinned where they lay.
    pub kept: u32,
    /// Tiles the host would not answer. The next pass asks again.
    pub failed: u32,
    /// What the seeded set costs on disk.
    pub bytes: u64,
    /// Whether the budget ended the pass before the plan did.
    pub stopped_at_budget: bool,
    /// Whether the athlete's cancel ended the pass at a tile boundary, leaving
    /// the rest of the plan unfetched.
    pub cancelled: bool,
}

/// Whether a bounding box is a place.
///
/// An activity with no GPS carries the (0, 0, 0, 0) sentinel, which is open
/// ocean off West Africa: seeding it would spend the whole budget on water.
fn is_a_place(b: &Bounds) -> bool {
    !(b.min_lat == 0.0 && b.max_lat == 0.0 && b.min_lng == 0.0 && b.max_lng == 0.0)
}

/// Every tile the pre-seed would take, lowest zoom first and each tile once.
///
/// The order is the budget's. Cutting the tail costs the athlete detail around
/// their own regions, never the world view the map opens on.
///
/// Within a zoom the tiles are sorted rather than left in the order the bounds
/// arrived in. Bounds come out of a hash map, so an unsorted plan cut by the
/// budget would seed a different subset on every pass and refetch the ground it
/// dropped last time for ever.
pub fn plan_preseed(bounds: &[Bounds], sources: &[PreseedSource]) -> Vec<PlannedTile> {
    let places: Vec<&Bounds> = bounds.iter().filter(|b| is_a_place(b)).collect();
    let shallowest = sources.iter().map(|s| *s.zooms.start()).min().unwrap_or(1);
    let deepest = sources.iter().map(|s| *s.zooms.end()).max().unwrap_or(0);

    let mut planned = Vec::new();
    // Where this source's slice of this zoom starts, so it can be sorted
    // without disturbing the zooms already queued ahead of it.
    let mut level = 0usize;
    // Two activities in one valley reach the same z2 tile, and a library has
    // hundreds of them, so the whole plan is deduplicated rather than each
    // source's own slice.
    let mut seen: HashSet<(usize, u8, u32, u32)> = HashSet::new();
    for z in shallowest..=deepest {
        for (i, source) in sources.iter().enumerate() {
            if !source.zooms.contains(&z) {
                continue;
            }
            for place in &places {
                for (x, y) in tiles_for_bounds(
                    place.min_lat,
                    place.max_lat,
                    place.min_lng,
                    place.max_lng,
                    z,
                ) {
                    if !seen.insert((i, z, x, y)) {
                        continue;
                    }
                    planned.push(PlannedTile {
                        source: source.name.clone(),
                        z,
                        x,
                        y,
                        url: super::fill_template(&source.template, z, x, y),
                        ext: source.ext.clone(),
                    });
                }
            }
            planned[level..].sort_by_key(|t| (t.x, t.y));
            level = planned.len();
        }
    }
    planned
}

/// The longitude ranges inside `-180..=180` that a box from `west` to `east`
/// covers. A box over the antimeridian is two ranges, one at each edge of the
/// world, and one wider than the world is the whole of it.
fn lng_intervals(west: f64, east: f64) -> Vec<(f64, f64)> {
    if east - west >= 360.0 {
        vec![(-180.0, 180.0)]
    } else if east > 180.0 {
        vec![(west.max(-180.0), 180.0), (-180.0, east - 360.0)]
    } else if west < -180.0 {
        vec![(west + 360.0, 180.0), (-180.0, east.min(180.0))]
    } else {
        vec![(west, east)]
    }
}

/// Plan one ~5 km riding area at a time, in the caller's ranked order.
/// Earlier areas survive a byte budget cut before less visited ones.
pub fn plan_area_preseed(centres: &[(f64, f64)], source: &PreseedSource) -> Vec<PlannedTile> {
    let mut planned = Vec::new();
    let mut seen = HashSet::new();
    for &(lat, lng) in centres {
        if !lat.is_finite() || !lng.is_finite() {
            continue;
        }
        let half_lat = 2.5 / 111.0;
        let half_lng = 2.5 / (111.0 * lat.to_radians().cos().abs().max(0.01));
        for z in source.zooms.clone() {
            let mut tiles: Vec<(u32, u32)> = lng_intervals(lng - half_lng, lng + half_lng)
                .into_iter()
                .flat_map(|(west, east)| {
                    tiles_for_bounds(lat - half_lat, lat + half_lat, west, east, z)
                })
                .collect();
            tiles.sort_unstable();
            for (x, y) in tiles {
                if seen.insert((z, x, y)) {
                    planned.push(PlannedTile {
                        source: source.name.clone(),
                        z,
                        x,
                        y,
                        url: super::fill_template(&source.template, z, x, y),
                        ext: source.ext.clone(),
                    });
                }
            }
        }
    }
    planned
}

/// Fetch and pin the plan, up to `budget` bytes.
///
/// A tile the store already holds is pinned where it lies rather than fetched
/// again: the pin is what the pass is for and the bytes are the same bytes. A
/// tile is priced only once it is in hand, so the budget is honoured by
/// dropping the tile that would break it rather than by storing it and
/// reporting the overshoot. The price is the body kept, compressed when the
/// host compressed it, which is what the store counts against its own budget.
pub async fn seed_preseed(
    store: &TileStore,
    fetcher: &TileFetcher,
    plan: &[PlannedTile],
    budget: u64,
) -> SeedOutcome {
    seed_preseed_until(store, fetcher, plan, budget, &AtomicBool::new(false)).await
}

/// [`seed_preseed`] that ends at the next tile once `stop` is set.
pub async fn seed_preseed_until(
    store: &TileStore,
    fetcher: &TileFetcher,
    plan: &[PlannedTile],
    budget: u64,
    stop: &AtomicBool,
) -> SeedOutcome {
    seed_preseed_with(store, plan, budget, stop, |url| fetcher.fetch_as_sent(url)).await
}

/// `seed_preseed` with the request handed in, so a test can stand in for the
/// host.
async fn seed_preseed_with<'a, F, Fut>(
    store: &TileStore,
    plan: &'a [PlannedTile],
    budget: u64,
    stop: &AtomicBool,
    mut fetch: F,
) -> SeedOutcome
where
    F: FnMut(&'a str) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, TileFetchError>>,
{
    let mut outcome = SeedOutcome::default();
    let generation = store.generation();
    // Sources whose host asked to be left alone during this pass. Kept for the
    // whole pass rather than read off the hold alone, because the hold lapses
    // in seconds and a long plan would then ask the same host again.
    let mut refused_sources: HashSet<&str> = HashSet::new();
    for tile in plan {
        if stop.load(Ordering::SeqCst) {
            outcome.cancelled = true;
            break;
        }
        if outcome.bytes >= budget {
            outcome.stopped_at_budget = true;
            break;
        }
        if let Some(bytes) = store.pin(&tile.source, tile.z, tile.x, tile.y) {
            if outcome.bytes + bytes > budget {
                outcome.stopped_at_budget = true;
                break;
            }
            outcome.kept += 1;
            outcome.bytes += bytes;
            continue;
        }
        // A host that has asked to be left alone, or ground it has said it
        // has not got, is not asked again. The tile counts as failed, so a
        // ranked pass keeps its old pins and the next pass asks again.
        if refused_sources.contains(tile.source.as_str())
            || throttle::holding(&tile.source, Instant::now()).is_some()
            || notfound::is_refused(&tile.source, tile.z, tile.x, tile.y)
        {
            outcome.failed += 1;
            continue;
        }
        let bytes = match fetch(&tile.url).await {
            Ok(bytes) => bytes,
            Err(e) => {
                match e {
                    TileFetchError::Rejected { status: 404 } => {
                        notfound::remember_refused(&tile.source, tile.z, tile.x, tile.y);
                    }
                    TileFetchError::Rejected {
                        status: status @ (429 | 503),
                    } => {
                        throttle::remember(&tile.source, status, Instant::now());
                        refused_sources.insert(&tile.source);
                    }
                    _ => {}
                }
                log::warn!(
                    "[basemap] pre-seed {} {}/{}/{} did not fetch: {}",
                    tile.source,
                    tile.z,
                    tile.x,
                    tile.y,
                    e
                );
                outcome.failed += 1;
                continue;
            }
        };
        if outcome.bytes + bytes.len() as u64 > budget {
            outcome.stopped_at_budget = true;
            break;
        }
        match store.put_in_generation(
            generation,
            &tile.source,
            tile.z,
            tile.x,
            tile.y,
            &tile.ext,
            &bytes,
            true,
        ) {
            Ok(true) => {
                outcome.fetched += 1;
                outcome.bytes += bytes.len() as u64;
            }
            // A clear ran mid-pass: the rest of the plan is the athlete's
            // ground that was just taken.
            Ok(false) => break,
            Err(e) => {
                log::warn!(
                    "[basemap] pre-seed {} {}/{}/{} did not store: {}",
                    tile.source,
                    tile.z,
                    tile.x,
                    tile.y,
                    e
                );
                outcome.failed += 1;
            }
        }
    }
    outcome
}

/// Refresh a ranked source's pins only after a successful pass. If the host
/// goes offline during a sync, its previous offline tiles stay protected.
pub async fn seed_ranked_preseed(
    store: &TileStore,
    fetcher: &TileFetcher,
    plan: &[PlannedTile],
    budget: u64,
    source: &str,
) -> SeedOutcome {
    seed_ranked_preseed_until(
        store,
        fetcher,
        plan,
        budget,
        source,
        &AtomicBool::new(false),
    )
    .await
}

/// [`seed_ranked_preseed`] that ends at the next tile once `stop` is set. A
/// pass that was stopped keeps the previous pins, as a failed one does.
pub async fn seed_ranked_preseed_until(
    store: &TileStore,
    fetcher: &TileFetcher,
    plan: &[PlannedTile],
    budget: u64,
    source: &str,
    stop: &AtomicBool,
) -> SeedOutcome {
    let outcome = seed_preseed_until(store, fetcher, plan, budget, stop).await;
    if outcome.failed == 0 && !outcome.cancelled && outcome.fetched + outcome.kept > 0 {
        store.unpin_source(source);
        let mut pinned = 0;
        for tile in plan {
            if pinned >= budget {
                break;
            }
            if let Some(bytes) = store.pin(source, tile.z, tile.x, tile.y) {
                if pinned + bytes > budget {
                    break;
                }
                pinned += bytes;
            }
        }
    }
    outcome
}

/// The ground sources the page has named a template for, resolved and ready.
///
/// Empty until a template has been handed over, which launch does before any
/// map page exists. The extension comes off the resolved template rather than
/// being stated here, so the vector source's dated snapshot path names it.
fn ground_sources() -> Vec<PreseedSource> {
    GROUND_SOURCES
        .iter()
        .filter_map(|name| {
            let template = super::resolve_template(name).ok()?;
            Some(PreseedSource {
                name: (*name).to_string(),
                ext: super::extension_of(&template),
                template,
                zooms: GROUND_ZOOMS,
            })
        })
        .collect()
}

/// Which background passes the athlete's choices allow.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct BackgroundPasses {
    pub ground: bool,
    pub terrain: bool,
}

/// The athlete's choices, answered the same way to every pass.
///
/// The switch is on until it is turned off, so an install that never saw it
/// keeps its offline maps. The terrain pass also waits while 3D terrain is off
/// for every activity type, since its tiles would be fetched for no view.
pub(crate) fn allowed_passes(
    tile_cache: Option<&str>,
    maps: &FfiLinkMapPreferences,
) -> BackgroundPasses {
    let keep = keep_areas_on(tile_cache);
    BackgroundPasses {
        ground: keep,
        terrain: keep && terrain_in_use(maps),
    }
}

fn keep_areas_on(tile_cache: Option<&str>) -> bool {
    let Some(Value::Object(map)) = tile_cache.and_then(|text| serde_json::from_str(text).ok())
    else {
        return true;
    };
    map.get("keepAreas")
        .and_then(Value::as_bool)
        .unwrap_or(true)
}

/// Whether 3D terrain is on for the default or for any activity type.
fn terrain_in_use(maps: &FfiLinkMapPreferences) -> bool {
    maps.terrain_mode != "off"
        || maps.sports.iter().any(|sport| {
            sport
                .terrain_mode
                .as_deref()
                .is_some_and(|mode| mode != "off")
        })
}

/// The choices read on the calling pass's own thread. A read that fails allows
/// nothing, and the next trigger asks again.
fn read_allowance() -> Option<BackgroundPasses> {
    with_read_conn(|conn| {
        let tile_cache = setting_from(conn, TILE_CACHE_KEY).ok()?;
        let maps = setting_from(conn, MAP_PREFERENCES_KEY).ok()?;
        Some(allowed_passes(
            tile_cache.as_deref(),
            &decode_maps(maps.as_deref()),
        ))
    })
    .flatten()
}

/// Whether a pass is running. One at a time: two would fetch the same tiles
/// twice and race each other onto one sidecar.
static GROUND_PASS: PassSlot = PassSlot::new();
static TERRAIN_RUNNING: AtomicBool = AtomicBool::new(false);
/// The athlete's cancel of each pass, read between tiles. Each pass clears its
/// own when it starts, so a cancel never outlives the run it was meant for.
static GROUND_CANCEL: AtomicBool = AtomicBool::new(false);
static TERRAIN_CANCEL: AtomicBool = AtomicBool::new(false);

/// Ask the ground and terrain passes running now to end at their next tile.
/// Answers whether either was running.
pub(crate) fn cancel_offline_map() -> bool {
    let ground = ground_pass_running();
    let terrain = TERRAIN_RUNNING.load(Ordering::SeqCst);
    if ground {
        GROUND_CANCEL.store(true, Ordering::SeqCst);
    }
    if terrain {
        TERRAIN_CANCEL.store(true, Ordering::SeqCst);
    }
    ground || terrain
}

/// The one-at-a-time slot of a pass, and whether a trigger arrived while it
/// was taken. A trigger that finds the slot taken may be the segment change
/// that made the running pass's plan stale, so it is remembered and the
/// holder runs once more rather than the trigger being dropped.
struct PassSlot {
    state: Mutex<(bool, bool)>,
}

impl PassSlot {
    const fn new() -> Self {
        Self {
            state: Mutex::new((false, false)),
        }
    }

    /// Take the slot, answering `true`. When it is taken, remember a rerun and
    /// answer `false`.
    fn begin(&self) -> bool {
        let mut state = self.state.lock_recover();
        if state.0 {
            state.1 = true;
            false
        } else {
            state.0 = true;
            true
        }
    }

    /// The holder's pass ended. Answers `true`, keeping the slot, when a
    /// trigger arrived meanwhile, and frees it otherwise.
    fn rerun_or_release(&self) -> bool {
        let mut state = self.state.lock_recover();
        if state.1 {
            state.1 = false;
            true
        } else {
            state.0 = false;
            false
        }
    }

    /// Free the slot and forget any pending rerun, for a holder that ended
    /// abnormally.
    fn release(&self) {
        *self.state.lock_recover() = (false, false);
    }
}

/// Whether a ground pre-seed holds its slot now.
pub(crate) fn ground_pass_running() -> bool {
    GROUND_PASS.state.lock_recover().0
}

/// Frees the slot however the pass ends, a panic included.
struct RunningGuard;

impl Drop for RunningGuard {
    fn drop(&mut self) {
        GROUND_PASS.release();
        crate::observer::jobs_changed();
    }
}

struct TerrainRunningGuard;

impl Drop for TerrainRunningGuard {
    fn drop(&mut self) {
        TERRAIN_RUNNING.store(false, Ordering::SeqCst);
    }
}

/// Seed DEM around ranked riding areas, spending at most 40% of the live pool.
pub fn seed_terrain_background(centres: Vec<(f64, f64)>) {
    if centres.is_empty() || super::store().is_none() {
        return;
    }
    if TERRAIN_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    TERRAIN_CANCEL.store(false, Ordering::SeqCst);
    crate::threads::spawn_named("veloq-dem-seed", move || {
        let _running = TerrainRunningGuard;
        let Some(allowed) = read_allowance() else {
            log::warn!("[basemap] DEM pre-seed could not read the map settings, so it waits");
            return;
        };
        if !allowed.terrain {
            log::info!("[basemap] DEM pre-seed is off: 3D terrain or keeping areas is off");
            return;
        }
        let Some(store) = super::store() else { return };
        let started_at = crate::persistence::attempts::now_ms();
        let install = crate::persistence::engine_install();
        let Some(pool_budget) = store.budget() else {
            return;
        };
        let Ok(template) = super::resolve_template(TERRAIN_SOURCE) else {
            return;
        };
        let source = PreseedSource {
            name: TERRAIN_SOURCE.into(),
            ext: super::extension_of(&template),
            template,
            zooms: TERRAIN_ZOOMS,
        };
        let plan = plan_area_preseed(&centres, &source);
        let Ok(fetcher) = TileFetcher::for_fill() else {
            return;
        };
        let outcome = crate::runtime::block_on(seed_ranked_preseed_until(
            &store,
            &fetcher,
            &plan,
            pool_budget * 2 / 5,
            TERRAIN_SOURCE,
            &TERRAIN_CANCEL,
        ));
        log::info!(
            "[basemap] DEM pre-seed over {} tiles: {} fetched, {} kept, {} failed, {} bytes{}",
            plan.len(),
            outcome.fetched,
            outcome.kept,
            outcome.failed,
            outcome.bytes,
            if outcome.stopped_at_budget {
                ", stopped at the budget"
            } else {
                ""
            }
        );
        let planned = u32::try_from(plan.len()).unwrap_or(u32::MAX);
        let _ = crate::persistence::with_persistent_engine_for(install, |engine| {
            record_map_run(
                &engine.db,
                started_at,
                planned,
                &outcome,
                crate::persistence::job_runs::RunPart::Terrain,
            );
        });
        let _ = store.flush();
        if let Err(e) = store.enforce_budget() {
            log::warn!("[basemap] DEM pre-seed could not bring the store under its budget: {e}");
        }
    });
}

/// Whether the pre-seed pins this source as part of the ground.
pub(super) fn is_ground_source(source: &str) -> bool {
    GROUND_SOURCES.contains(&source)
}

/// Seed the ground around every activity's bounds, on a thread of its own.
///
/// The one way the pass starts, so its triggers cannot drift apart. A sync
/// that stored a track starts it, because that is what moves an athlete's
/// bounds. A segment change that demoted pinned ground starts it too, because
/// otherwise nothing fetches the new segment's copies until the athlete next
/// rides, and the demoted ones are evicted as opportunistic meanwhile.
///
/// The bounds are read on the pass's own thread from a pooled connection, so
/// neither the caller nor the pass waits on the engine lock. Paced well under
/// what a map pan asks for, since it is background work on someone else's
/// servers.
pub fn start_ground_preseed() {
    start_ground();
}

/// Run the ground pass at the athlete's ask. Answers whether a pass started:
/// not when no store is open, keeping areas is off, or a pass already runs, so
/// the ask never queues a second one behind it.
pub(crate) fn run_ground_now() -> bool {
    if super::store().is_none() || ground_pass_running() {
        return false;
    }
    if !read_allowance().is_some_and(|allowed| allowed.ground) {
        return false;
    }
    start_ground()
}

/// Whether a ground pass holds its slot after this call. A trigger that finds
/// the slot taken remembers a rerun and answers `false`.
fn start_ground() -> bool {
    if super::store().is_none() {
        return false;
    }
    if !GROUND_PASS.begin() {
        log::info!("[basemap] A ground pre-seed is already running - it runs once more after");
        return false;
    }
    GROUND_CANCEL.store(false, Ordering::SeqCst);
    crate::threads::spawn_named("veloq-seed", move || {
        let _running = RunningGuard;
        loop {
            run_ground_pass();
            // A cancel ends the pass for good: the trigger that was waiting
            // is the one the athlete just stopped.
            if GROUND_CANCEL.load(Ordering::SeqCst) {
                break;
            }
            if !GROUND_PASS.rerun_or_release() {
                break;
            }
        }
    });
    true
}

/// End the passes that a map setting just written no longer allows, at their
/// next tile. Called after any write of the tile cache or map preferences.
pub(crate) fn end_passes_no_longer_allowed() {
    let Some(allowed) = read_allowance() else {
        return;
    };
    if !allowed.ground && ground_pass_running() {
        GROUND_CANCEL.store(true, Ordering::SeqCst);
    }
    if !allowed.terrain && TERRAIN_RUNNING.load(Ordering::SeqCst) {
        TERRAIN_CANCEL.store(true, Ordering::SeqCst);
    }
}

/// Whether `key` is a setting that decides what the passes may do.
pub(crate) fn is_pass_setting(key: &str) -> bool {
    key == TILE_CACHE_KEY || key == MAP_PREFERENCES_KEY
}

/// One ground pass: plan from the activity bounds, fetch, pin.
fn run_ground_pass() {
    let Some(allowed) = read_allowance() else {
        log::warn!("[basemap] pre-seed could not read the map settings, so it waits");
        return;
    };
    if !allowed.ground {
        log::info!("[basemap] Ground pre-seed is off: the athlete has stopped keeping map areas");
        return;
    }
    let Some(store) = super::store() else { return };
    let started_at = crate::persistence::attempts::now_ms();
    let install = crate::persistence::engine_install();
    let bounds = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::activities::pooled::activity_bounds(conn)
    });
    let bounds = match bounds {
        Some(Ok(bounds)) => bounds,
        Some(Err(e)) => {
            log::warn!("[basemap] pre-seed could not read the activity bounds: {e}");
            return;
        }
        None => return,
    };
    if bounds.is_empty() {
        return;
    }
    let sources = ground_sources();
    if sources.is_empty() {
        log::info!("[basemap] No ground template has been handed over, nothing to pre-seed");
        return;
    }
    let fetcher = match TileFetcher::for_fill() {
        Ok(fetcher) => fetcher,
        Err(e) => {
            log::warn!("[basemap] pre-seed has no tile client: {e}");
            return;
        }
    };
    let plan = plan_preseed(&bounds, &sources);
    let outcome = crate::runtime::block_on(seed_preseed_until(
        &store,
        &fetcher,
        &plan,
        GROUND_BUDGET_BYTES,
        &GROUND_CANCEL,
    ));
    log::info!(
        "[basemap] Ground pre-seed over {} tiles: {} fetched, {} kept, {} failed, {} bytes{}",
        plan.len(),
        outcome.fetched,
        outcome.kept,
        outcome.failed,
        outcome.bytes,
        if outcome.stopped_at_budget {
            ", stopped at the budget"
        } else {
            ""
        }
    );
    let planned = u32::try_from(plan.len()).unwrap_or(u32::MAX);
    let _ = crate::persistence::with_persistent_engine_for(install, |engine| {
        record_map_run(
            &engine.db,
            started_at,
            planned,
            &outcome,
            crate::persistence::job_runs::RunPart::Ground,
        );
    });
    // The pass pins as it goes, so the sidecars are already on disk. This
    // is for the read stamps the pins did not carry.
    let _ = store.flush();
    // Every put already holds the ceiling. A pin of a tile already held
    // stores nothing, so the pass ends by checking it once more.
    if let Err(e) = store.enforce_budget() {
        log::warn!("[basemap] pre-seed could not bring the store under its budget: {e}");
    }
}

/// Record a pass over `planned` tiles, of the ground or the terrain. Tiles
/// past the byte budget are out of the storage set aside for maps, and the run
/// keeps the bytes it stored. A tile the host would not answer is left for the
/// next pass, which asks again.
pub(crate) fn record_map_run(
    conn: &rusqlite::Connection,
    started_at: i64,
    planned: u32,
    outcome: &SeedOutcome,
    part: crate::persistence::job_runs::RunPart,
) {
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunDetail, RunOutcome, record_job_run_detail,
    };
    let ended_because = if outcome.cancelled {
        FfiRunEnd::Stopped
    } else if outcome.failed > 0 && crate::net::connectivity::is_offline() {
        FfiRunEnd::Offline
    } else if outcome.stopped_at_budget {
        FfiRunEnd::StorageFull
    } else {
        FfiRunEnd::Finished
    };
    let run_outcome = if outcome.cancelled {
        RunOutcome::Stopped
    } else if outcome.failed == 0 && !outcome.stopped_at_budget {
        RunOutcome::Complete
    } else {
        RunOutcome::Partial
    };
    record_job_run_detail(
        conn,
        &JobRun {
            job: BackgroundJob::OfflineMap,
            finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
            outcome: run_outcome,
            handled: planned,
            added: outcome.fetched,
            changed: outcome.kept,
            retired: 0,
            failed: outcome.failed,
            ended_because: Some(ended_because),
            left: Some(outcome.failed),
        },
        Some(started_at),
        &RunDetail::part(part).with_bytes(outcome.bytes),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote::preferences::decode_maps;

    #[test]
    fn the_athletes_switch_and_3d_terrain_decide_which_background_passes_run() {
        let smart = decode_maps(None);
        let terrain_off = decode_maps(Some(r#"{"defaultStyle":"light","terrain3DMode":"off"}"#));
        let one_ride_on = decode_maps(Some(
            r#"{"defaultStyle":"light","terrain3DMode":"off","terrain3DModeByType":{"Ride":"always"}}"#,
        ));
        let both = BackgroundPasses {
            ground: true,
            terrain: true,
        };
        let ground_only = BackgroundPasses {
            ground: true,
            terrain: false,
        };
        let neither = BackgroundPasses {
            ground: false,
            terrain: false,
        };
        let cases = [
            (None, &smart, both),
            (Some(r#"{"budgetMb":500}"#), &smart, both),
            (Some(r#"{"keepAreas":true}"#), &terrain_off, ground_only),
            (Some(r#"{"keepAreas":true}"#), &one_ride_on, both),
            (Some(r#"{"keepAreas":false}"#), &smart, neither),
            (Some(r#"{"keepAreas":false}"#), &one_ride_on, neither),
            (Some("not json"), &terrain_off, ground_only),
        ];
        for (tile_cache, maps, expected) in cases {
            assert_eq!(allowed_passes(tile_cache, maps), expected, "{tile_cache:?}");
        }
    }

    #[test]
    fn a_trigger_during_a_pass_is_run_once_after_it_not_dropped() {
        let slot = PassSlot::new();
        assert!(slot.begin());
        assert!(!slot.begin());
        assert!(!slot.begin());
        assert!(slot.rerun_or_release(), "one rerun for the triggers met");
        assert!(!slot.rerun_or_release(), "the rerun met none");
        assert!(slot.begin(), "the slot is free again");
    }

    #[test]
    fn a_pass_that_ended_abnormally_leaves_no_rerun_behind() {
        let slot = PassSlot::new();
        assert!(slot.begin());
        assert!(!slot.begin());
        slot.release();
        assert!(slot.begin());
        assert!(!slot.rerun_or_release());
    }

    /// Scenario: a pass stops at its byte budget with tiles stored.
    /// Expected behaviour: the run keeps its bytes and its part, and ends on
    /// the full storage rather than an unreachable item.
    #[test]
    fn a_pass_stopped_at_its_budget_keeps_its_bytes_and_ends_storage_full() {
        use crate::persistence::PersistentEngine;
        use crate::persistence::job_runs::{FfiRunEnd, RunOutcome, RunPart, job_run_history};
        let engine = PersistentEngine::in_memory().unwrap();
        let outcome = SeedOutcome {
            fetched: 40,
            kept: 2,
            failed: 0,
            bytes: 9_000_000,
            stopped_at_budget: true,
            cancelled: false,
        };
        record_map_run(&engine.db, 1_000, 90, &outcome, RunPart::Terrain);
        let history = job_run_history(&engine.db, 5).unwrap();
        let [entry] = history.as_slice() else {
            panic!("one run, one row");
        };
        assert_eq!(entry.part, Some(RunPart::Terrain));
        assert_eq!(entry.bytes, Some(crate::WholeNumber(9_000_000)));
        assert_eq!(entry.outcome, RunOutcome::Partial);
        assert_eq!(entry.ended_because, Some(FfiRunEnd::StorageFull));
    }
}
