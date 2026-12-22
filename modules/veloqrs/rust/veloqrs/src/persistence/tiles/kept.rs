//! Heatmap tiles of the activities a filter keeps, drawn on request.
//!
//! The stored set is the whole library's and a filter never writes to it. A
//! filtered tile is drawn at any zoom from the kept tracks, and held in memory
//! with the tracks it was drawn from, each under a byte cap. Both belong to one
//! published [`HeatmapSource`] and go when the next one is published.
//!
//! A view is many tiles over the same tracks, so a track is read once, thinned
//! to the zoom and held for the tiles after it. It is held apart from any
//! filter, so a filter that changes reads only the tracks it adds.

use super::*;
use lru::LruCache;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::LazyLock;

/// The bytes the filtered tiles held in memory may take.
const KEPT_TILE_CAP: usize = 8 * 1024 * 1024;

/// The bytes the thinned tracks held in memory may take.
const KEPT_TRACK_CAP: usize = 16 * 1024 * 1024;

/// The tracks a filtered draw holds at once. A tile over the home streets is
/// drawn from most of the library, which is more than the cap holds, so it is
/// drawn a chunk at a time.
const KEPT_TRACK_CHUNK: usize = 64;

/// What one entry costs beside its value: its key and its place in the map.
const ENTRY_BYTES: usize = 128;

/// The activities a filter keeps.
#[derive(Debug, Clone)]
pub struct KeptActivities {
    ids: Arc<HashSet<String>>,
    token: u64,
}

impl KeptActivities {
    pub fn new(ids: impl IntoIterator<Item = String>) -> Self {
        let ids: HashSet<String> = ids.into_iter().collect();
        let mut ordered: Vec<&str> = ids.iter().map(String::as_str).collect();
        ordered.sort_unstable();
        let mut hasher = DefaultHasher::new();
        ordered.hash(&mut hasher);
        Self {
            ids: Arc::new(ids),
            token: hasher.finish(),
        }
    }

    /// Names the set by what it holds, so two filters keeping the same
    /// activities share their tiles. The same within a run of the app, not from
    /// one build to another.
    pub fn token(&self) -> u64 {
        self.token
    }

    /// Whether `activity_id` is one the filter keeps.
    pub fn keeps(&self, activity_id: &str) -> bool {
        self.ids.contains(activity_id)
    }

    /// Whether the heatmap under this filter is the whole library's.
    fn keeps_all_of(&self, source: &HeatmapSource) -> bool {
        // The counts settle most filters without walking the library.
        self.ids.len() + source.hidden.len() >= source.bounds.size()
            && source.bounds.iter().all(|entry| {
                self.ids.contains(&entry.activity_id) || source.hidden.contains(&entry.activity_id)
            })
    }
}

/// The filter the Map tab's last screen read kept, which a tile request
/// carrying a token and a tap on the heatmap answer from. A token only names a
/// picture to the map, so a request with an old one is served the present
/// filter's tile rather than the old one's.
static PRESENT_KEPT: Mutex<Option<KeptActivities>> = Mutex::new(None);

/// Hold the activities a filter keeps as the present filter and answer the
/// token that names it in a heatmap source, or `None` when the heatmap under
/// it is the whole library's (no filter is then held) or no heatmap is served.
///
/// `follows` is whether the filter reaches the heatmap at all. Off, nothing is
/// held and no token is named, whatever the filter keeps, so the heat and a tap
/// under it are the whole library's.
pub fn publish_kept(ids: impl IntoIterator<Item = String>, follows: bool) -> Option<String> {
    if !follows {
        *PRESENT_KEPT.lock_recover() = None;
        return None;
    }
    let kept = KeptActivities::new(ids);
    let all = heatmap_source().is_none_or(|source| kept.keeps_all_of(&source));
    let mut present = PRESENT_KEPT.lock_recover();
    if all {
        *present = None;
        return None;
    }
    let token = format!("{:x}", kept.token());
    *present = Some(kept);
    Some(token)
}

/// The filter [`publish_kept`] last held, `None` while the heatmap is whole.
pub fn present_kept() -> Option<KeptActivities> {
    PRESENT_KEPT.lock_recover().clone()
}

/// One heatmap tile's PNG bytes, drawn from the kept activities alone.
///
/// With no filter, or one that keeps every activity the heatmap draws, this is
/// [`heatmap_tile_bytes`]. Under any other a tile with no kept heat in it is a
/// transparent PNG rather than `None`, which the map would cover with another
/// zoom's tile. `None` is left for the heatmap being off, a tile outside the
/// heatmap's zooms, and tracks that could not be read, which the next ask
/// tries again.
///
/// It waits on draws made by other threads, so never call it from a worker of
/// the pool they place their tracks on.
pub fn kept_heatmap_tile_bytes(
    z: u8,
    x: u32,
    y: u32,
    kept: Option<&KeptActivities>,
) -> Option<Vec<u8>> {
    let Some(kept) = kept else {
        return heatmap_tile_bytes(z, x, y);
    };
    let source = heatmap_source()?;
    if kept.keeps_all_of(&source) {
        return heatmap_tile_bytes(z, x, y);
    }
    let config = crate::heatmap::raster::HeatmapConfig::DEFAULT;
    if !(config.min_zoom..=config.max_zoom).contains(&z) || x >= 1 << z || y >= 1 << z {
        return None;
    }
    let key = (kept.token, (z, x, y));
    if let Some(tile) = held_tile(&source, &key) {
        return Some(served_tile(tile.as_deref()));
    }
    count_on_request(|c| c.misses += 1);
    let _flight = TileDraw::claim((Some(kept.token), (z, x, y)));
    if let Some(tile) = held_tile(&source, &key) {
        return Some(served_tile(tile.as_deref()));
    }
    let tile: KeptTile = draw_kept_tile(&source, kept, (z, x, y))?.map(Arc::from);
    // Turned off, or another library opened, while it was drawn.
    if heatmap_source()?.db_path != source.db_path {
        return None;
    }
    let bytes = served_tile(tile.as_deref());
    let mut heat = KEPT_HEAT.lock_recover();
    if heat.is_of(&source) {
        let draw = heat.next_draw();
        let size = tile.as_ref().map_or(0, |png| png.len());
        heat.tiles.hold(key, tile, size, draw, kept_tile_cap());
    }
    Some(bytes)
}

/// Draw one tile from the kept tracks that reach it. `Some(None)` when no heat
/// falls in it, `None` when the tracks could not be read.
fn draw_kept_tile(
    source: &Arc<HeatmapSource>,
    kept: &KeptActivities,
    (z, x, y): TileKey,
) -> Option<Option<Vec<u8>>> {
    let mut reaching =
        activities_reaching_tile(&source.bounds, &source.hidden, Some(&kept.ids), (z, x, y));
    count_on_request(|c| c.draws += 1);
    if reaching.is_empty() {
        return Some(None);
    }
    // In one order for every tile, so tiles drawn side by side want the same
    // tracks at the same time and one read serves them all.
    reaching.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    let draw = KEPT_HEAT.lock_recover().next_draw();
    let mut canvas = crate::heatmap::raster::TileCanvas::new();
    for chunk in reaching.chunks(KEPT_TRACK_CHUNK) {
        let tracks = thinned_tracks(source, z, draw, chunk)?;
        let drawn: Vec<&crate::heatmap::raster::ProjectedTrack> = tracks
            .iter()
            .filter_map(|track| track.as_ref()?.drawn_into(x, y))
            .collect();
        canvas.stroke(z, x, y, &drawn);
    }
    Some(canvas.finish(z))
}

/// A filtered tile's PNG, `None` when it holds no heat.
type KeptTile = Option<Arc<[u8]>>;

/// A track thinned to a zoom, `None` for an activity with none to read.
type KeptTrack = Option<Arc<crate::heatmap::raster::ThinnedTrack>>;

/// One read of missing tracks at a time, so a tile that wants what another is
/// reading finds it held rather than reading it again.
static KEPT_TRACK_READ: Mutex<()> = Mutex::new(());

/// The activities' tracks thinned to `z`, from memory where they are held and
/// read where they are not. `None` when they could not be read.
fn thinned_tracks(
    source: &Arc<HeatmapSource>,
    z: u8,
    draw: u64,
    activities: &[(String, Bounds)],
) -> Option<Vec<KeptTrack>> {
    let held = held_tracks(source, z, draw, activities);
    if held.iter().all(Option::is_some) {
        return Some(held.into_iter().flatten().collect());
    }
    let _reading = KEPT_TRACK_READ.lock_recover();
    let held = held_tracks(source, z, draw, activities);
    let missing: Vec<(String, Bounds)> = activities
        .iter()
        .zip(&held)
        .filter(|(_, held)| held.is_none())
        .map(|(activity, _)| activity.clone())
        .collect();
    let mut read = HashMap::new();
    if !missing.is_empty() {
        count_on_request(|c| c.tracks_loaded += missing.len());
        // A failed query ends the draw: a tile short of its tracks would be
        // held as the whole one.
        read = with_track_reader(&source.db_path, |conn| {
            load_tracks_in_chunks(
                conn,
                &missing,
                KEPT_TRACK_CHUNK,
                FailedChunk::Abort,
                |track| crate::heatmap::raster::ThinnedTrack::new(track, z),
            )
        })??
        .tracks;
    }
    let mut heat = KEPT_HEAT.lock_recover();
    let keep = heat.is_of(source);
    Some(
        activities
            .iter()
            .zip(held)
            .map(|((id, _), held)| {
                held.unwrap_or_else(|| {
                    let track = read.remove(id);
                    if keep {
                        let size = track.as_ref().map_or(0, |track| track.bytes());
                        heat.tracks.hold(
                            (z, id.clone()),
                            track.clone(),
                            size,
                            draw,
                            kept_track_cap(),
                        );
                    }
                    track
                })
            })
            .collect(),
    )
}

/// What is held for each activity at `z`, `None` where nothing is.
fn held_tracks(
    source: &Arc<HeatmapSource>,
    z: u8,
    draw: u64,
    activities: &[(String, Bounds)],
) -> Vec<Option<KeptTrack>> {
    let mut heat = KEPT_HEAT.lock_recover();
    if !heat.is_of(source) {
        return vec![None; activities.len()];
    }
    activities
        .iter()
        .map(|(id, _)| heat.tracks.get(&(z, id.clone()), draw))
        .collect()
}

fn held_tile(source: &Arc<HeatmapSource>, key: &(u64, TileKey)) -> Option<KeptTile> {
    let mut heat = KEPT_HEAT.lock_recover();
    if !heat.is_of(source) {
        return None;
    }
    let draw = heat.next_draw();
    heat.tiles.get(key, draw)
}

/// The filtered tiles and thinned tracks held in memory.
struct KeptHeat {
    /// What everything held was drawn from. A draw from any other source reads
    /// nothing here and leaves nothing.
    source: Option<Arc<HeatmapSource>>,
    tiles: ByteCapped<(u64, TileKey), KeptTile>,
    tracks: ByteCapped<(u8, String), KeptTrack>,
    draws: u64,
}

static KEPT_HEAT: LazyLock<Mutex<KeptHeat>> = LazyLock::new(|| Mutex::new(KeptHeat::of(None)));

impl KeptHeat {
    fn of(source: Option<Arc<HeatmapSource>>) -> Self {
        Self {
            source,
            tiles: ByteCapped::new(),
            tracks: ByteCapped::new(),
            draws: 0,
        }
    }

    fn is_of(&self, source: &Arc<HeatmapSource>) -> bool {
        self.source
            .as_ref()
            .is_some_and(|held| Arc::ptr_eq(held, source))
    }

    /// Draws are numbered in the order they start.
    fn next_draw(&mut self) -> u64 {
        self.draws += 1;
        self.draws
    }
}

/// Drop everything held and hold for `source` from here. Called by the one
/// publish of the heatmap source and nothing else.
pub(super) fn follow(source: Option<Arc<HeatmapSource>>) {
    *KEPT_HEAT.lock_recover() = KeptHeat::of(source);
}

/// Give the memory back. Each tile is drawn again on its next ask.
pub(crate) fn release_kept_heat() {
    let mut heat = KEPT_HEAT.lock_recover();
    heat.tiles = ByteCapped::new();
    heat.tracks = ByteCapped::new();
}

/// Values held under a byte cap, the one used longest ago the first to go.
///
/// What a draw has used is never removed to make room for more of the same
/// draw, and a value with no room left is not held. The tiles of a view each
/// walk the same tracks in the same order, so when those are more than the cap
/// holds, removing the oldest would remove each one just before the next tile
/// wants it and nothing held would ever be read.
struct ByteCapped<K: Hash + Eq, V> {
    held: LruCache<K, Held<V>>,
    bytes: usize,
}

struct Held<V> {
    value: V,
    bytes: usize,
    /// The last draw that used it.
    draw: u64,
}

impl<K: Hash + Eq, V: Clone> ByteCapped<K, V> {
    fn new() -> Self {
        Self {
            held: LruCache::unbounded(),
            bytes: 0,
        }
    }

    fn get(&mut self, key: &K, draw: u64) -> Option<V> {
        let held = self.held.get_mut(key)?;
        held.draw = held.draw.max(draw);
        Some(held.value.clone())
    }

    fn hold(&mut self, key: K, value: V, size: usize, draw: u64, cap: usize) {
        let bytes = size + ENTRY_BYTES;
        if bytes > cap {
            return;
        }
        while self.bytes + bytes > cap {
            if self.held.peek_lru().is_none_or(|(_, old)| old.draw >= draw) {
                return;
            }
            if let Some((_, old)) = self.held.pop_lru() {
                self.bytes -= old.bytes;
            }
        }
        self.bytes += bytes;
        if let Some(old) = self.held.put(key, Held { value, bytes, draw }) {
            self.bytes -= old.bytes;
        }
    }
}

/// Smaller caps a test sets, tiles then tracks, so it can pass them without
/// drawing megabytes.
#[cfg(any(test, feature = "synthetic"))]
static KEPT_HEAT_CAPS: Mutex<Option<(usize, usize)>> = Mutex::new(None);

/// Hold the filtered tiles and their tracks under these bytes, or under the
/// production caps again with `None`.
#[cfg(any(test, feature = "synthetic"))]
#[doc(hidden)]
pub fn set_kept_heat_caps(caps: Option<(usize, usize)>) {
    *KEPT_HEAT_CAPS.lock_recover() = caps;
}

/// The bytes the filtered tiles and their tracks hold in memory.
#[cfg(any(test, feature = "synthetic"))]
#[doc(hidden)]
pub fn kept_heat_bytes() -> (usize, usize) {
    let heat = KEPT_HEAT.lock_recover();
    (heat.tiles.bytes, heat.tracks.bytes)
}

fn kept_tile_cap() -> usize {
    #[cfg(any(test, feature = "synthetic"))]
    if let Some((tiles, _)) = *KEPT_HEAT_CAPS.lock_recover() {
        return tiles;
    }
    KEPT_TILE_CAP
}

fn kept_track_cap() -> usize {
    #[cfg(any(test, feature = "synthetic"))]
    if let Some((_, tracks)) = *KEPT_HEAT_CAPS.lock_recover() {
        return tracks;
    }
    KEPT_TRACK_CAP
}
