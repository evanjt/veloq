use super::*;

/// Marker file written to the tiles directory when new data arrives.
/// Cleared after tile generation completes. Prevents redundant generation on app restart.
pub(crate) const DIRTY_MARKER: &str = ".dirty";

/// Number of unreadable activities named individually in the log.
pub(super) const CORRUPT_ID_LOG_CAP: usize = 20;

/// Ids whose stored track did not decode on the last run, kept beside the tile
/// version. A tile drawn while an activity was unreadable is short that
/// activity, and `tile_exists` would serve it forever, so the next run redraws
/// the tiles those activities reach whether or not they are readable again.
pub(super) const CORRUPT_RECORD: &str = "corrupt-activities.json";

/// Distinguishes two marks written inside the same clock tick.
pub(super) static DIRTY_TOKEN: AtomicU64 = AtomicU64::new(0);

/// The ground sweeps changed since the last complete pass, one span a line.
/// Present only while every mark since that pass was a sweep.
pub(super) const SWEPT_RECORD: &str = "swept-tiles";

/// Serialises every write to the dirty marker and the swept record, so a
/// sweep can tell whether the marker standing was its own kind of mark.
pub(super) static MARK_GATE: Mutex<()> = Mutex::new(());

pub(super) fn mark_gate() -> MutexGuard<'static, ()> {
    MARK_GATE.lock_recover()
}

/// The ground sweeps changed since the running pass claimed its slot, held in
/// memory because only that pass reads it. A pass plans its tiles from the
/// catalogue as it stood, so a tile it draws over this ground carries ink the
/// sweep has since taken away or lacks ink it has since added, and the redraw
/// skips a tile that exists. Written under [`MARK_GATE`].
pub(super) static SWEPT_DURING_PASS: Mutex<SweptGround> = Mutex::new(SweptGround::empty());

pub(super) fn swept_during_pass() -> MutexGuard<'static, SweptGround> {
    SWEPT_DURING_PASS.lock().unwrap_or_else(|e| e.into_inner())
}

/// Forget the ground swept before a pass takes its catalogue. Anything swept
/// earlier changed the catalogue first, so the snapshot already holds it.
pub(super) fn begin_sweep_log() {
    let _gate = mark_gate();
    *swept_during_pass() = SweptGround::empty();
}

/// Ids whose track did not decode on the last run. An absent or unreadable
/// record reads as none, which costs one redraw of nothing.
pub(super) fn read_corrupt_record(base: &Path) -> Vec<String> {
    std::fs::read_to_string(base.join(CORRUPT_RECORD))
        .ok()
        .and_then(|body| serde_json::from_str::<Vec<String>>(&body).ok())
        .unwrap_or_default()
}

/// Store the ids whose track did not decode on this run. A run with nothing
/// unreadable removes the record, so a repaired library stops paying for it.
pub(super) fn write_corrupt_record(base: &Path, ids: &[String]) {
    let path = base.join(CORRUPT_RECORD);
    if ids.is_empty() {
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => log::warn!("[heatmap] Failed to clear the corrupt record: {}", e),
        }
        return;
    }
    let mut sorted: Vec<&str> = ids.iter().map(|id| id.as_str()).collect();
    sorted.sort_unstable();
    match serde_json::to_string(&sorted) {
        Ok(body) => {
            if let Err(e) = std::fs::write(&path, body) {
                log::warn!("[heatmap] Failed to write the corrupt record: {}", e);
            }
        }
        Err(e) => log::warn!("[heatmap] Failed to encode the corrupt record: {}", e),
    }
}

/// Whether an activity's bounding box reaches a tile. Bounds are all an
/// unreadable activity leaves behind, so the swept track coverage is not
/// available and the box is the widest the redraw can be.
pub(super) fn bounds_reach_tile(bounds: &Bounds, z: u8, x: u32, y: u32) -> bool {
    let x0 = crate::heatmap::raster::lon_to_tile_x(bounds.min_lng, z).floor();
    let x1 = crate::heatmap::raster::lon_to_tile_x(bounds.max_lng, z).floor();
    // Tile y grows southwards, so the northern edge gives the lower index.
    let y0 = crate::heatmap::raster::lat_to_tile_y(bounds.max_lat, z).floor();
    let y1 = crate::heatmap::raster::lat_to_tile_y(bounds.min_lat, z).floor();
    let (x, y) = (x as f64, y as f64);
    x >= x0 && x <= x1 && y >= y0 && y <= y1
}

/// Mark the tile set as needing regeneration. Each mark carries its own token
/// so a run can tell the mark it started on from one that arrived while it was
/// working.
pub(super) fn write_dirty_marker(base: &Path) {
    if let Err(e) = try_write_dirty_marker(base) {
        log::warn!("[heatmap] {}", e);
    }
}

pub(super) fn try_write_dirty_marker(base: &Path) -> Result<(), String> {
    let _gate = mark_gate();
    // A mark that is not a sweep may stand for ground no sweep named, so the
    // record of swept ground no longer says what is owed.
    remove_swept_record(base);
    write_marker_unlocked(base)
}

pub(super) fn remove_swept_record(base: &Path) {
    if let Err(e) = std::fs::remove_file(base.join(SWEPT_RECORD))
        && e.kind() != std::io::ErrorKind::NotFound
    {
        log::warn!("[heatmap] Failed to clear the swept record: {}", e);
    }
}

pub(super) fn write_marker_unlocked(base: &Path) -> Result<(), String> {
    std::fs::create_dir_all(base).map_err(|e| {
        format!(
            "Could not create heatmap tiles directory at {} for dirty marker: {}",
            base.display(),
            e
        )
    })?;
    let token = DIRTY_TOKEN.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    std::fs::write(base.join(DIRTY_MARKER), format!("{}-{}", nanos, token)).map_err(|e| {
        format!(
            "Could not mark heatmap tiles at {} dirty: {}",
            base.display(),
            e
        )
    })
}

/// Mark the set dirty for ground a sweep deleted, and record that ground so the
/// pass that follows plans only it.
///
/// The record exists only while every mark since the last complete pass was a
/// sweep. A set already dirty with no record was marked for some other reason
/// (a cold start, a wipe, a format change), and stays owed in full.
pub(crate) fn mark_tiles_swept(tiles_path: &str, spans: &[crate::heatmap::raster::TileSpan]) {
    let base = Path::new(tiles_path);
    let _gate = mark_gate();
    {
        let mut during = swept_during_pass();
        for s in spans {
            during.push(*s);
        }
    }
    let record = base.join(SWEPT_RECORD);
    let owed_in_full = base.join(DIRTY_MARKER).exists() && !record.exists();
    if !owed_in_full && !spans.is_empty() {
        use std::io::Write;
        let mut lines = String::new();
        for s in spans {
            lines.push_str(&format!("{} {} {} {} {}\n", s.z, s.x0, s.x1, s.y0, s.y1));
        }
        let written = std::fs::create_dir_all(base)
            .and_then(|()| {
                std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&record)
            })
            .and_then(|mut f| f.write_all(lines.as_bytes()));
        if let Err(e) = written {
            // Without the record the pass plans in full, which is slower and
            // never wrong.
            log::warn!("[heatmap] Failed to record the swept ground: {}", e);
            remove_swept_record(base);
        }
    }
    if let Err(e) = write_marker_unlocked(base) {
        log::warn!("[heatmap] {}", e);
    }
}

/// The ground sweeps changed since the last complete pass.
#[derive(Debug, Default)]
pub(crate) struct SweptGround {
    tiles: BTreeMap<u8, BTreeSet<(u32, u32)>>,
    boxes: Vec<crate::heatmap::raster::TileSpan>,
}

impl SweptGround {
    const fn empty() -> Self {
        Self {
            tiles: BTreeMap::new(),
            boxes: Vec::new(),
        }
    }

    fn push(&mut self, span: crate::heatmap::raster::TileSpan) {
        if span.x0 == span.x1 && span.y0 == span.y1 {
            self.tiles
                .entry(span.z)
                .or_default()
                .insert((span.x0, span.y0));
        } else {
            self.boxes.push(span);
        }
    }

    fn is_empty(&self) -> bool {
        self.tiles.is_empty() && self.boxes.is_empty()
    }

    pub(super) fn read(base: &Path) -> Option<Self> {
        let body = std::fs::read_to_string(base.join(SWEPT_RECORD)).ok()?;
        let mut ground = Self::default();
        for line in body.lines() {
            let n: Vec<u32> = line.split(' ').filter_map(|v| v.parse().ok()).collect();
            let [z, x0, x1, y0, y1] = n[..] else {
                // A torn line means the record cannot be trusted.
                return None;
            };
            let span = crate::heatmap::raster::TileSpan {
                z: z as u8,
                x0,
                x1,
                y0,
                y1,
            };
            ground.push(span);
        }
        Some(ground)
    }

    pub(crate) fn holds(&self, z: u8, x: u32, y: u32) -> bool {
        self.tiles.get(&z).is_some_and(|t| t.contains(&(x, y)))
            || self
                .boxes
                .iter()
                .any(|b| b.z == z && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1)
    }

    /// Whether any swept tile at `range.z` lies inside the range.
    pub(super) fn reaches(&self, range: &crate::heatmap::raster::TileSpan) -> bool {
        let in_tiles = self.tiles.get(&range.z).is_some_and(|t| {
            t.range((range.x0, 0)..=(range.x1, u32::MAX))
                .any(|&(_, y)| y >= range.y0 && y <= range.y1)
        });
        in_tiles
            || self.boxes.iter().any(|b| {
                b.z == range.z
                    && b.x0 <= range.x1
                    && b.x1 >= range.x0
                    && b.y0 <= range.y1
                    && b.y1 >= range.y0
            })
    }
}

/// The standing mark and the swept record, read together so a sweep cannot land
/// between them.
pub(crate) fn read_dirty_state(base: &Path) -> (Option<String>, Option<SweptGround>) {
    let _gate = mark_gate();
    let token = read_dirty_token(base);
    let swept = token.as_ref().and_then(|_| SweptGround::read(base));
    (token, swept)
}

/// The token of the mark currently standing, or None when the set is clean.
pub(super) fn read_dirty_token(base: &Path) -> Option<String> {
    std::fs::read_to_string(base.join(DIRTY_MARKER)).ok()
}

/// Remove the dirty marker after a successful generation run, but only the
/// mark that run started on. A sweep that deletes tiles marks the set dirty,
/// and clearing that mark would strand the ground it deleted, and at low zoom
/// one activity's bounds cover the whole library, which is how the pyramid
/// emptied below z12.
///
/// Answers whether a mark arrived during the run, which is the set changing
/// under a pass that planned before it: that ground is owed another pass.
pub(super) fn clear_dirty_marker(tiles_path: &str, started_on: Option<String>) -> bool {
    let base = Path::new(tiles_path);
    let _gate = mark_gate();
    let standing = read_dirty_token(base);
    if standing.is_none() {
        return false;
    }
    if standing != started_on {
        info!("[heatmap] Set was re-marked during the run, leaving it dirty");
        return true;
    }
    if let Err(e) = std::fs::remove_file(base.join(DIRTY_MARKER))
        && e.kind() != std::io::ErrorKind::NotFound
    {
        log::warn!("[heatmap] Failed to clear dirty marker: {}", e);
    }
    remove_swept_record(base);
    false
}

/// Whether a finished pass owes another, asked once its slot is free.
///
/// A mark written after the run's own check but before the slot was released
/// finds its pass request refused, so the request is made again from here,
/// when it can start. A cancelled pass is not asked for again, and a mark the
/// run started on that could not be removed would only make the pass spin.
pub(super) fn follow_up_pass_owed(
    tiles_path: &str,
    started_on: &Option<String>,
    remarked: bool,
    cancelled: bool,
) -> bool {
    if cancelled {
        return false;
    }
    if remarked {
        return true;
    }
    let _gate = mark_gate();
    match read_dirty_token(Path::new(tiles_path)) {
        Some(standing) => Some(&standing) != started_on.as_ref(),
        None => false,
    }
}

/// Delete the tiles this pass drew over ground a sweep changed after the pass
/// planned. The sweep's own delete may have run before the pass wrote the tile,
/// and the sweep's mark has moved the dirty marker, so the pass that follows
/// draws the missing tiles from the catalogue as it now stands.
pub(super) fn drop_tiles_swept_since_planning(base: &Path, pending: &[(TileKey, Tracks)]) {
    let _gate = mark_gate();
    let swept = swept_during_pass();
    if swept.is_empty() {
        return;
    }
    let mut dropped = 0u32;
    for ((z, x, y), _) in pending {
        if swept.holds(*z, *x, *y) && crate::heatmap::raster::remove_tile(base, *z, *x, *y) {
            dropped += 1;
        }
    }
    if dropped > 0 {
        info!(
            "[heatmap] Dropped {} tiles drawn over ground swept during the pass",
            dropped
        );
    }
}
