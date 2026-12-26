use super::*;

/// The lowest zoom a missing tile is drawn at when the map asks for it: the
/// first zoom the pass leaves undrawn.
///
/// Deep tiles are most of the tree and each holds only the tracks that pass
/// through it, so one is drawn in the time the map waits for it. A shallower
/// tile holds more of the library the higher it goes, so a miss there stays a
/// hole the pass fills.
pub const ON_REQUEST_MIN_ZOOM: u8 = ON_REQUEST_ZOOMS.0;

/// The zooms drawn on request, read off the one heatmap configuration.
pub(super) const ON_REQUEST_ZOOMS: (u8, u8) = {
    let config = crate::heatmap::raster::HeatmapConfig::DEFAULT;
    (config.pass_max_zoom + 1, config.max_zoom)
};

/// One heatmap tile's PNG bytes, or `None` when the athlete has the heatmap
/// off, the tracks could not be read, or the tile is shallower than
/// [`ON_REQUEST_MIN_ZOOM`] and the pass has not drawn it yet.
///
/// A tile drawn with no heat in it is answered
/// [`crate::heatmap::raster::blank_tile`], not `None`: the map covers a missing
/// tile with another zoom's, so a bare tile has to say so. That holds for a
/// pass-zoom tile the pass marked empty and for a deep tile drawn here with
/// nothing in it.
///
/// A deep tile no pass has drawn is drawn here, from the stored tracks whose
/// bounds reach it, and written for the next read. A miss is not a failure:
/// heatmap tiles are generated from local GPS rather than fetched, so "not
/// drawn yet" is the ordinary answer and the caller turns it into a 404.
pub fn heatmap_tile_bytes(z: u8, x: u32, y: u32) -> Option<Vec<u8>> {
    let wipes = TILE_WIPES.load(Ordering::Acquire);
    let source = heatmap_source()?;
    let base = Path::new(&source.dir);
    let deep = on_request_zooms().contains(&z);
    if let Some(drawn) = read_drawn_tile(base, z, x, y) {
        if deep {
            crate::persistence::deep_tiles::tile_read(base, on_request_zooms(), (z, x, y));
        }
        return Some(served_tile(drawn.as_deref()));
    }
    if !deep {
        // A PNG left empty by a power loss is a hole only a pass fills, and a
        // pass plans only marked ground, so mark this tile for the next one.
        let png = base
            .join(z.to_string())
            .join(x.to_string())
            .join(format!("{y}.png"));
        if std::fs::metadata(png).is_ok_and(|meta| meta.is_file() && meta.len() == 0) {
            mark_tiles_swept(
                &source.dir,
                &[crate::heatmap::raster::TileSpan::tile(z, x, y)],
            );
        }
        return None;
    }
    count_on_request(|c| c.misses += 1);
    // A second ask for a tile being drawn waits for that draw and reads what
    // it wrote, rather than drawing the same tile again beside it.
    let _flight = TileDraw::claim((None, (z, x, y)));
    if let Some(drawn) = read_drawn_tile(base, z, x, y) {
        crate::persistence::deep_tiles::tile_read(base, on_request_zooms(), (z, x, y));
        return Some(served_tile(drawn.as_deref()));
    }
    let png = draw_tile_on_request(&source, z, x, y)?;
    match keep_tile_drawn_on_request(&source, wipes, (z, x, y), png.as_deref()) {
        Kept::Written | Kept::NotWritten => Some(served_tile(png.as_deref())),
        Kept::Withdrawn => None,
    }
}

/// The bytes a drawn tile is answered with: its PNG, or [`blank_tile`] when
/// it was drawn with no heat in it. The one place that substitution is made.
pub(super) fn served_tile(tile: Option<&[u8]>) -> Vec<u8> {
    tile.unwrap_or_else(|| crate::heatmap::raster::blank_tile())
        .to_vec()
}

pub(super) fn on_request_zooms() -> std::ops::RangeInclusive<u8> {
    ON_REQUEST_ZOOMS.0..=ON_REQUEST_ZOOMS.1
}

/// What the set holds for a tile: `Some(Some(bytes))` drawn with heat,
/// `Some(None)` drawn and empty, `None` never drawn.
pub(super) fn read_drawn_tile(base: &Path, z: u8, x: u32, y: u32) -> Option<Option<Vec<u8>>> {
    let path = base
        .join(z.to_string())
        .join(x.to_string())
        .join(format!("{}.png", y));
    // Only the empty marker means bare. A PNG with no bytes is what a power
    // loss leaves of a tile, so it is never drawn, and a deep tile is drawn
    // again on this request.
    if let Some(bytes) = std::fs::read(path).ok().filter(|bytes| !bytes.is_empty()) {
        return Some(Some(bytes));
    }
    crate::heatmap::raster::tile_exists(base, z, x, y).then_some(None)
}

/// Draw one tile from the tracks that reach it, as the pass draws it.
/// `Some(None)` when no heat falls in it, `None` when the tracks could not be
/// read.
pub(super) fn draw_tile_on_request(
    source: &HeatmapSource,
    z: u8,
    x: u32,
    y: u32,
) -> Option<Option<Vec<u8>>> {
    let reaching = activities_reaching_tile(&source.bounds, &source.hidden, None, (z, x, y));
    count_on_request(|c| c.tracks_loaded += reaching.len());
    let tracks = if reaching.is_empty() {
        LoadedTracksById::new()
    } else {
        with_track_reader(&source.db_path, |conn| {
            bulk_load_tracks(conn, &reaching, FailedChunk::Abort).map(|loaded| loaded.tracks)
        })??
    };
    // The pass gives a tile the tracks whose walk at its zoom holds it, and
    // the same set here keeps the two draws of one tile the same picture.
    let drawn: Vec<&crate::heatmap::raster::ProjectedTrack> = tracks
        .values()
        .filter(|track| !track.is_empty() && track.tiles_along(z).contains(&(x, y)))
        .map(|track| track.as_ref())
        .collect();
    #[cfg(any(test, feature = "synthetic"))]
    {
        let held = TILE_DRAW_HOLD.lock_recover().take();
        if let Some((reached, release)) = held {
            let _ = reached.send(());
            let _ = release.recv();
        }
    }
    count_on_request(|c| c.draws += 1);
    Some(crate::heatmap::raster::draw_heatmap_tile(z, x, y, &drawn))
}

/// The activities whose bounds can put ink in a tile: the tile is inside the
/// box's tile range with the one-tile halo a point's stroke can bleed into.
/// The hidden ones are left out, and with a `kept` set so is every activity
/// not in it.
pub(super) fn activities_reaching_tile(
    index: &rstar::RTree<crate::persistence::ActivityBoundsEntry>,
    hidden: &HashSet<String>,
    kept: Option<&HashSet<String>>,
    (z, x, y): TileKey,
) -> Vec<(String, Bounds)> {
    // The tile and every neighbour, which is the widest a reach can be, read
    // off the index; the exact reach is tested on what that returns.
    let west = crate::heatmap::raster::tile_x_to_lon(f64::from(x.saturating_sub(1)), z);
    let east = crate::heatmap::raster::tile_x_to_lon(f64::from(x) + 2.0, z);
    let north = crate::heatmap::raster::tile_y_to_lat(f64::from(y.saturating_sub(1)), z);
    let south = crate::heatmap::raster::tile_y_to_lat(f64::from(y) + 2.0, z);
    let around = rstar::AABB::from_corners([west, south], [east, north]);
    index
        .locate_in_envelope_intersecting(&around)
        .filter(|entry| !hidden.contains(&entry.activity_id))
        .filter(|entry| kept.is_none_or(|kept| kept.contains(&entry.activity_id)))
        .filter(|entry| {
            let b = &entry.bounds;
            let reach = crate::heatmap::raster::reach_range_for_bounds(
                b.min_lat, b.max_lat, b.min_lng, b.max_lng, z,
            );
            x >= reach.x0 && x <= reach.x1 && y >= reach.y0 && y <= reach.y1
        })
        .map(|entry| (entry.activity_id.clone(), entry.bounds))
        .collect()
}

/// A read-only connection to `db_path`: the pool's when it is bound to that
/// database, else one of the draw's own.
pub(in crate::persistence) fn with_track_reader<R>(
    db_path: &str,
    f: impl FnOnce(&Connection) -> R,
) -> Option<R> {
    if crate::persistence::read_pool::binding().is_some_and(|(_, bound)| bound == db_path) {
        return crate::persistence::read_pool::with_read_conn(f);
    }
    match crate::persistence::read_pool::open_reader(db_path) {
        Ok(conn) => Some(f(&conn)),
        Err(e) => {
            log::warn!("[heatmap] Could not open the tracks to draw a tile: {e}");
            None
        }
    }
}

/// What became of a tile drawn on request.
pub(super) enum Kept {
    Written,
    /// The catalogue moved while it was drawn, so it may be short a track or
    /// hold a removed one. It is shown, and drawn again on the next ask.
    NotWritten,
    /// The heatmap was turned off, moved or wiped while it was drawn.
    Withdrawn,
}

/// Write a tile drawn on request, unless what it was drawn from is gone.
///
/// Under the wipe gate, so a wipe cannot start between the check and the
/// write, and against the wipe count, so one that ran during the draw is seen
/// though it has ended. A sweep runs after the catalogue it changes is
/// published, so a write made before that publish is swept with the rest.
pub(super) fn keep_tile_drawn_on_request(
    drawn_from: &Arc<HeatmapSource>,
    wipes: u64,
    (z, x, y): TileKey,
    png: Option<&[u8]>,
) -> Kept {
    let _gate = match TILE_WIPE_GATE.try_read() {
        Ok(gate) => gate,
        Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
        Err(TryLockError::WouldBlock) => return Kept::Withdrawn,
    };
    if TILE_WIPES.load(Ordering::Acquire) != wipes {
        return Kept::Withdrawn;
    }
    let Some(now) = heatmap_source() else {
        return Kept::Withdrawn;
    };
    if now.dir != drawn_from.dir {
        return Kept::Withdrawn;
    }
    if !Arc::ptr_eq(&now, drawn_from) {
        return Kept::NotWritten;
    }
    let base = Path::new(&drawn_from.dir);
    let written = match png {
        Some(png) => crate::heatmap::raster::save_tile(base, z, x, y, png),
        None => crate::heatmap::raster::mark_tile_empty(base, z, x, y),
    };
    match written {
        Ok(()) => {
            // Under the wipe gate, so an eviction never runs beside a clear.
            crate::persistence::deep_tiles::tile_drawn(
                base,
                on_request_zooms(),
                (z, x, y),
                deep_tile_budget(),
            );
            Kept::Written
        }
        Err(e) => {
            log::warn!("[heatmap] Could not keep the tile drawn on request: {e}");
            Kept::NotWritten
        }
    }
}

/// A tile and the filter it is drawn under, `None` for the whole library.
pub(super) type DrawKey = (Option<u64>, TileKey);

/// The tiles being drawn on request, one draw each.
pub(super) static TILE_DRAWS: Mutex<BTreeSet<DrawKey>> = Mutex::new(BTreeSet::new());

/// Signalled when a draw in [`TILE_DRAWS`] ends.
pub(super) static TILE_DRAW_ENDED: Condvar = Condvar::new();

/// The one draw of a tile under way, held until it is written or given up.
pub(super) struct TileDraw(DrawKey);

impl TileDraw {
    /// Wait out a draw of `key` already under way, then take it.
    pub(super) fn claim(key: DrawKey) -> Self {
        let held = TILE_DRAWS.lock_recover();
        let mut held = TILE_DRAW_ENDED
            .wait_while(held, |drawing| drawing.contains(&key))
            .unwrap_or_else(|e| e.into_inner());
        held.insert(key);
        TileDraw(key)
    }
}

impl Drop for TileDraw {
    fn drop(&mut self) {
        TILE_DRAWS.lock_recover().remove(&self.0);
        TILE_DRAW_ENDED.notify_all();
    }
}

/// What the on-request draw did, so a test can count it rather than time it.
/// Counted only in the test lanes.
#[doc(hidden)]
#[derive(Debug, Default, Clone, Copy)]
pub struct OnRequestCounts {
    /// Asks for a tile that was not held.
    pub misses: usize,
    /// Tiles drawn.
    pub draws: usize,
    /// Tracks read from the database to draw them.
    pub tracks_loaded: usize,
}
