//! Raster tile generation for activity heatmaps.
//!
//! Generates PNG tiles from GPS traces using web mercator projection.
//! Uses an intensity buffer with additive accumulation and a colour gradient
//! LUT to produce heatmap tiles with additive intensity.

use std::f64::consts::PI;
use std::path::{Path, PathBuf};
use tracematch::GpsPoint;

/// Tile size in pixels (512 for retina/2x quality on high-DPI mobile screens).
/// MapLibre tileSize stays 256 - it treats 512px images as @2x automatically.
pub const TILE_SIZE: u32 = 512;

/// Heatmap configuration
#[derive(Debug, Clone)]
pub struct HeatmapConfig {
    /// The shallowest zoom a tile is drawn at.
    pub min_zoom: u8,
    /// The deepest zoom the pass draws for the whole library. Deeper tiles are
    /// most of the tree, so they are drawn when the map asks for one.
    pub pass_max_zoom: u8,
    /// The deepest zoom a tile exists at, drawn by the pass or on request. A
    /// sweep clears every zoom up to here, so a changed track never leaves a
    /// deep tile drawn without it.
    pub max_zoom: u8,
}

impl HeatmapConfig {
    pub const DEFAULT: Self = Self {
        min_zoom: 1,
        pass_max_zoom: 14,
        max_zoom: 17,
    };
}

impl Default for HeatmapConfig {
    fn default() -> Self {
        Self::DEFAULT
    }
}

// ============================================================================
// Heat Steps and Palettes
// ============================================================================

/// The heat steps a tile pixel can hold, 1 for the fewest passes to this for
/// the most. Class 0 is no heat.
pub const HEAT_STEPS: u8 = 5;

/// The class of a pixel with no heat that touches heat, which the satellite
/// base paints as a halo and the other bases leave transparent.
pub const HALO_CLASS: u8 = HEAT_STEPS + 1;

/// The upper edge of each heat step but the last, on normalised intensity. A
/// value on an edge is in the step below it.
const STEP_EDGES: [f32; HEAT_STEPS as usize - 1] = [0.15, 0.35, 0.6, 0.85];

/// The heat step a normalised intensity falls in: 0 for none, else 1 to
/// [`HEAT_STEPS`].
fn heat_step(normalised: f32) -> u8 {
    if normalised <= 0.0 {
        return 0;
    }
    1 + STEP_EDGES.iter().filter(|&&edge| normalised > edge).count() as u8
}

/// How much accumulated ink a zoom takes to approach full heat. Deeper zooms
/// lay fewer passes over a pixel, so they saturate sooner.
fn exposure_for_zoom(zoom: u8) -> f32 {
    match zoom {
        0..=8 => 54.0,
        9..=11 => 42.0,
        12..=14 => 32.0,
        15..=16 => 24.0,
        _ => 18.0,
    }
}

/// A pixel's accumulated ink as heat from 0 to 1, through the zoom's exposure.
fn normalised_intensity(value: u16, exposure: f32) -> f32 {
    (1.0 - (-(value as f32) / exposure).exp()).clamp(0.0, 1.0)
}

/// Pre-computed `u16 intensity → heat step` table for a given exposure.
/// Replaces the per-pixel exp() and banding in the colour mapping loop.
fn build_step_lut(exposure: f32) -> Box<[u8; 65536]> {
    let v: Vec<u8> = (0..=u16::MAX)
        .map(|value| heat_step(normalised_intensity(value, exposure)))
        .collect();
    let slice: Box<[u8]> = v.into_boxed_slice();
    // Length is fixed at 65536 by construction; assert before the unchecked cast
    // so a future change to the Vec size fails loudly instead of becoming UB.
    assert_eq!(
        slice.len(),
        65536,
        "intensity LUT must be exactly 65536 bytes"
    );
    let ptr = Box::into_raw(slice) as *mut [u8; 65536];
    // SAFETY: `slice` was just asserted to be exactly 65536 bytes.
    unsafe { Box::from_raw(ptr) }
}

// One table per exposure band, each built from a zoom inside the band.
static STEP_LUT_Z0_8: std::sync::LazyLock<Box<[u8; 65536]>> =
    std::sync::LazyLock::new(|| build_step_lut(exposure_for_zoom(8)));
static STEP_LUT_Z9_11: std::sync::LazyLock<Box<[u8; 65536]>> =
    std::sync::LazyLock::new(|| build_step_lut(exposure_for_zoom(11)));
static STEP_LUT_Z12_14: std::sync::LazyLock<Box<[u8; 65536]>> =
    std::sync::LazyLock::new(|| build_step_lut(exposure_for_zoom(14)));
static STEP_LUT_Z15_16: std::sync::LazyLock<Box<[u8; 65536]>> =
    std::sync::LazyLock::new(|| build_step_lut(exposure_for_zoom(16)));
static STEP_LUT_Z17P: std::sync::LazyLock<Box<[u8; 65536]>> =
    std::sync::LazyLock::new(|| build_step_lut(exposure_for_zoom(17)));

/// Resolve the `u16 → heat step` table for a given zoom level, whose bands
/// are those of [`exposure_for_zoom`].
fn step_lut_for_zoom(zoom: u8) -> &'static [u8; 65536] {
    match zoom {
        0..=8 => &STEP_LUT_Z0_8,
        9..=11 => &STEP_LUT_Z9_11,
        12..=14 => &STEP_LUT_Z12_14,
        15..=16 => &STEP_LUT_Z15_16,
        _ => &STEP_LUT_Z17P,
    }
}

/// The base map a heatmap tile is served over, each painting the heat steps
/// in its own colours from the palettes the colour token file generates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HeatmapBase {
    Light,
    Dark,
    Satellite,
}

impl HeatmapBase {
    pub const ALL: [Self; 3] = [Self::Light, Self::Dark, Self::Satellite];

    /// The base's name as the map styles spell it.
    pub fn name(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
            Self::Satellite => "satellite",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|base| base.name() == name)
    }

    /// RGBA by pixel class: no heat, the heat steps, then the halo.
    fn palette(self) -> &'static [[u8; 4]; HALO_CLASS as usize + 1] {
        match self {
            Self::Light => &super::ramp::HEATMAP_LIGHT,
            Self::Dark => &super::ramp::HEATMAP_DARK,
            Self::Satellite => &super::ramp::HEATMAP_SATELLITE,
        }
    }

    /// The palette as PNG chunk payloads: PLTE's RGB triples and tRNS's
    /// alphas, one entry per class.
    fn png_chunks(self) -> &'static (Vec<u8>, Vec<u8>) {
        &PNG_PALETTES[self as usize]
    }
}

/// Each base's [`HeatmapBase::png_chunks`], built once rather than per tile.
static PNG_PALETTES: std::sync::LazyLock<[(Vec<u8>, Vec<u8>); 3]> =
    std::sync::LazyLock::new(|| {
        HeatmapBase::ALL.map(|base| {
            let table = base.palette();
            let rgb = table.iter().flat_map(|c| [c[0], c[1], c[2]]).collect();
            let alpha = table.iter().map(|c| c[3]).collect();
            (rgb, alpha)
        })
    });

/// The palette a tile is written to disk in. The tile set is drawn once and
/// served to every base through [`tile_for_base`], so any base would do.
const STORED_BASE: HeatmapBase = HeatmapBase::Dark;

/// Every pixel with no heat that touches heat on a side or a corner becomes
/// [`HALO_CLASS`]. Only heat marks the halo, so it is one pixel wide.
fn mark_halo(classes: &mut [u8], width: usize) {
    let height = classes.len() / width;
    for y in 0..height {
        for x in 0..width {
            if !(1..=HEAT_STEPS).contains(&classes[y * width + x]) {
                continue;
            }
            for ny in y.saturating_sub(1)..=(y + 1).min(height - 1) {
                for nx in x.saturating_sub(1)..=(x + 1).min(width - 1) {
                    let at = ny * width + nx;
                    if classes[at] == 0 {
                        classes[at] = HALO_CLASS;
                    }
                }
            }
        }
    }
}

const PNG_SIGNATURE: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];

/// A stored tile as served over `base`: its PLTE and tRNS chunks replaced by
/// that base's palette and every other byte as stored, so the compressed
/// pixels are copied rather than encoded again. `None` for bytes that are not
/// a whole PNG.
pub fn tile_for_base(png: &[u8], base: HeatmapBase) -> Option<Vec<u8>> {
    let mut rest = png.strip_prefix(&PNG_SIGNATURE)?;
    let (rgb, alpha) = base.png_chunks();
    let mut out = Vec::with_capacity(png.len());
    out.extend_from_slice(&PNG_SIGNATURE);
    while !rest.is_empty() {
        let length = u32::from_be_bytes(rest.get(..4)?.try_into().ok()?) as usize;
        let chunk = rest.get(..length.checked_add(12)?)?;
        match &chunk[4..8] {
            b"PLTE" => push_chunk(&mut out, b"PLTE", rgb),
            b"tRNS" => push_chunk(&mut out, b"tRNS", alpha),
            _ => out.extend_from_slice(chunk),
        }
        rest = &rest[chunk.len()..];
    }
    Some(out)
}

/// Append one PNG chunk: its length, type, payload and the CRC of the last two.
fn push_chunk(out: &mut Vec<u8>, kind: &[u8; 4], payload: &[u8]) {
    let mut crc = crc32fast::Hasher::new();
    crc.update(kind);
    crc.update(payload);
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(payload);
    out.extend_from_slice(&crc.finalize().to_be_bytes());
}

// ============================================================================
// Zoom-Dependent Line Width
// ============================================================================

/// Get line width for a zoom level (doubled for 512px tile size)
fn line_width_for_zoom(zoom: u8) -> f32 {
    match zoom {
        0..=6 => 6.0,
        7..=8 => 5.0,
        9..=10 => 4.0,
        11..=12 => 3.2,
        13..=14 => 2.6,
        15 => 2.1,
        16 => 1.7,
        _ => 1.4,
    }
}

/// Base intensity per line draw (higher at low zoom for visibility)
fn line_intensity_for_zoom(zoom: u8) -> f32 {
    match zoom {
        0..=8 => 18.0,
        9..=11 => 16.0,
        12..=14 => 14.0,
        15..=16 => 12.0,
        _ => 10.0,
    }
}

// Note: the exposure curve is baked into the tables `step_lut_for_zoom`
// selects, each built once with `build_step_lut`.

// ============================================================================
// Web Mercator Math
// ============================================================================

/// Tiles across the map at a zoom, which is what turns a world coordinate
/// into a tile coordinate. A power of two, so the scaling is exact.
#[inline]
fn zoom_scale(zoom: u8) -> f64 {
    2.0_f64.powi(zoom as i32)
}

/// Longitude as a world X coordinate, where the map spans 0 to 1.
#[inline]
fn lon_to_world_x(lon: f64) -> f64 {
    (lon + 180.0) / 360.0
}

/// Latitude as a world Y coordinate, where the map spans 0 to 1 from north.
#[inline]
fn lat_to_world_y(lat: f64) -> f64 {
    #[cfg(test)]
    work::projected();
    let lat_rad = lat.to_radians();
    (1.0 - (lat_rad.tan() + 1.0 / lat_rad.cos()).ln() / PI) / 2.0
}

/// Convert longitude to tile X coordinate at given zoom
#[inline]
pub fn lon_to_tile_x(lon: f64, zoom: u8) -> f64 {
    lon_to_world_x(lon) * zoom_scale(zoom)
}

/// Convert latitude to tile Y coordinate at given zoom
#[inline]
pub fn lat_to_tile_y(lat: f64, zoom: u8) -> f64 {
    lat_to_world_y(lat) * zoom_scale(zoom)
}

/// A track placed on the map once, as world coordinates.
///
/// A tile coordinate at any zoom is the world coordinate times a power of two,
/// which is exact, so a pass that plans a track at every zoom and draws it into
/// every tile it reaches scales these instead of projecting each point again.
/// Projecting is the costly part of placing a point, and doing it per zoom and
/// per tile made a low-zoom tile cost every point of every track under it.
///
/// A point that is not valid is held as NaN, which keeps the gap it leaves in
/// the line: a valid longitude always projects to a number.
pub struct ProjectedTrack {
    points: Vec<(f64, f64)>,
    /// The valid points' extent as `(min_x, max_x, min_y, max_y)`, if any.
    extent: Option<(f64, f64, f64, f64)>,
}

impl ProjectedTrack {
    pub fn new(track: &[GpsPoint]) -> Self {
        let points = track
            .iter()
            .map(|point| {
                if point.is_valid() {
                    (
                        lon_to_world_x(point.longitude),
                        lat_to_world_y(point.latitude),
                    )
                } else {
                    (f64::NAN, f64::NAN)
                }
            })
            .collect::<Vec<_>>();
        Self::placed(points)
    }

    fn placed(points: Vec<(f64, f64)>) -> Self {
        let extent = points
            .iter()
            .filter(|(x, _)| !x.is_nan())
            .fold(None, |extent, &(x, y)| {
                let (x0, x1, y0, y1) = extent.unwrap_or((x, x, y, y));
                Some((x0.min(x), x1.max(x), y0.min(y), y1.max(y)))
            });
        Self { points, extent }
    }

    pub fn is_empty(&self) -> bool {
        self.points.is_empty()
    }

    /// The points a stroke at `zoom` is drawn through, and no others: the rule
    /// [`stroke_tracks`] applies as it draws, applied once. The gap an invalid
    /// point leaves stays, and so does the last point of each run.
    ///
    /// Measured in whole-map pixels, where the stroke measures in its tile's
    /// own frame, so the two can only part over a point within rounding of
    /// [`MIN_STROKE_PIXELS`], by less than a pixel along the line.
    fn thinned(&self, zoom: u8) -> Self {
        let pixels = zoom_scale(zoom) * f64::from(TILE_SIZE);
        let nearest = f64::from(MIN_STROKE_PIXELS) / pixels;
        let mut points = Vec::new();
        let mut kept: Option<(f64, f64)> = None;
        let mut dropped: Option<(f64, f64)> = None;
        for &(x, y) in &self.points {
            if x.is_nan() {
                points.extend(dropped.take());
                if kept.take().is_some() {
                    points.push((f64::NAN, f64::NAN));
                }
                continue;
            }
            if let Some((kx, ky)) = kept {
                let (dx, dy) = (x - kx, y - ky);
                if dx * dx + dy * dy < nearest * nearest {
                    dropped = Some((x, y));
                    continue;
                }
            }
            dropped = None;
            kept = Some((x, y));
            points.push((x, y));
        }
        points.extend(dropped);
        points.shrink_to_fit();
        Self::placed(points)
    }

    /// The valid points' tile coordinates at a zoom, `None` for each invalid one.
    fn tile_coords(&self, zoom: u8) -> impl Iterator<Item = Option<(f64, f64)>> + '_ {
        let n = zoom_scale(zoom);
        self.points
            .iter()
            .map(move |&(x, y)| (!x.is_nan()).then_some((x * n, y * n)))
    }

    /// [`tiles_along_track`] for this track.
    pub fn tiles_along(&self, zoom: u8) -> std::collections::HashSet<(u32, u32)> {
        self.tiles(zoom, true)
    }

    /// The walk's set, read off the extent where that gives the same answer.
    fn tiles(&self, zoom: u8, halo: bool) -> std::collections::HashSet<(u32, u32)> {
        self.tiles_from_bounds(zoom, halo)
            .unwrap_or_else(|| walk_track_tiles(self, zoom, halo))
    }

    /// The tiles the walk would find, read off the track's extent alone, when
    /// that is possible: the track sits in one tile, and on at least one axis
    /// no point is close enough to an edge to reach a neighbour. A tile's
    /// coordinate is the world coordinate times a power of two, so the extent
    /// at a zoom is exactly the scaled extent, and the nearest point to an
    /// edge is the extreme one. With both axes near an edge only the walk can
    /// say whether one point is near both, which is what puts the corner tile
    /// in, so it is left to the walk.
    ///
    /// At low zoom nearly every ride sits in one tile, and every ride in the
    /// library reaches the ground any one ride sweeps, so this is what keeps a
    /// pass after one stored ride from walking every point of every ride.
    fn tiles_from_bounds(
        &self,
        zoom: u8,
        halo: bool,
    ) -> Option<std::collections::HashSet<(u32, u32)>> {
        let Some((x0, x1, y0, y1)) = self.extent else {
            return Some(std::collections::HashSet::new());
        };
        let n = zoom_scale(zoom);
        let (x0, x1, y0, y1) = (x0 * n, x1 * n, y0 * n, y1 * n);
        if ![x0, x1, y0, y1].iter().all(|v| v.is_finite()) {
            return None;
        }
        let (tx, ty) = (x0.floor(), y0.floor());
        let max_xy = (1i64 << zoom).max(1) as f64;
        if x1.floor() != tx
            || y1.floor() != ty
            || tx < 0.0
            || ty < 0.0
            || tx >= max_xy
            || ty >= max_xy
        {
            return None;
        }
        let offsets = |near: f64, far: f64| -> Vec<i64> {
            if !halo {
                return vec![0];
            }
            let lo = *halo_range(near).start();
            let hi = *halo_range(far).end();
            (lo..=hi).collect()
        };
        let dxs = offsets(x0 - tx, x1 - tx);
        let dys = offsets(y0 - ty, y1 - ty);
        if dxs.len() > 1 && dys.len() > 1 {
            return None;
        }
        let (tx, ty) = (tx as i64, ty as i64);
        let max_xy = max_xy as i64;
        let mut tiles = std::collections::HashSet::new();
        for dy in &dys {
            for dx in &dxs {
                let (x, y) = (tx + dx, ty + dy);
                if x >= 0 && y >= 0 && x < max_xy && y < max_xy {
                    tiles.insert((x as u32, y as u32));
                }
            }
        }
        Some(tiles)
    }
}

/// A track held for one zoom: the points its stroke is drawn through there and
/// the tiles it is drawn into.
///
/// A view asks for many tiles of one zoom over the same tracks, so what is the
/// same for each of them is worked out once. The tiles are the whole track's,
/// so a tile takes the same tracks from here as it takes from a pass.
pub struct ThinnedTrack {
    track: ProjectedTrack,
    /// In order, to be searched.
    tiles: Box<[(u32, u32)]>,
}

impl ThinnedTrack {
    pub fn new(track: &[GpsPoint], zoom: u8) -> Self {
        let whole = ProjectedTrack::new(track);
        let mut tiles: Vec<(u32, u32)> = whole.tiles_along(zoom).into_iter().collect();
        tiles.sort_unstable();
        Self {
            track: whole.thinned(zoom),
            tiles: tiles.into_boxed_slice(),
        }
    }

    /// The track, when a tile at its zoom is drawn with it.
    pub fn drawn_into(&self, x: u32, y: u32) -> Option<&ProjectedTrack> {
        self.tiles
            .binary_search(&(x, y))
            .is_ok()
            .then_some(&self.track)
    }

    /// The bytes it holds in memory.
    pub fn bytes(&self) -> usize {
        std::mem::size_of::<Self>()
            + std::mem::size_of_val(self.track.points.as_slice())
            + std::mem::size_of_val(&*self.tiles)
    }
}

/// The work this thread has done, so a test can count it rather than time it:
/// latitudes projected onto the map, which is the costly half of placing a
/// point, pixels a stroke measured its distance to, and the most GPS points a
/// load held decoded at once.
#[cfg(test)]
pub(crate) mod work {
    use std::cell::Cell;

    thread_local! {
        static PROJECTIONS: Cell<usize> = const { Cell::new(0) };
        static PIXELS: Cell<usize> = const { Cell::new(0) };
        static WALKS: Cell<usize> = const { Cell::new(0) };
        static PEAK_DECODED: Cell<usize> = const { Cell::new(0) };
        static BUFFERS: Cell<usize> = const { Cell::new(0) };
        static FIGURES: Cell<usize> = const { Cell::new(0) };
        static GROUP_ROWS: Cell<usize> = const { Cell::new(0) };
    }

    /// `rows` route group rows were decoded for a nearby read.
    pub(crate) fn group_rows_read(rows: usize) {
        GROUP_ROWS.with(|c| c.set(c.get() + rows));
    }

    /// A route's or a section's row figures were read.
    pub(crate) fn figures_read() {
        FIGURES.with(|c| c.set(c.get() + 1));
    }

    /// The figure reads since the last call.
    pub(crate) fn take_figure_reads() -> usize {
        FIGURES.with(|c| c.replace(0))
    }

    /// The load holds `points` decoded GPS points at once.
    pub(crate) fn held_decoded(points: usize) {
        PEAK_DECODED.with(|c| c.set(c.get().max(points)));
    }

    pub(crate) fn buffer_made() {
        BUFFERS.with(|c| c.set(c.get() + 1));
    }

    pub(crate) fn walked() {
        WALKS.with(|c| c.set(c.get() + 1));
    }

    pub(crate) fn projected() {
        PROJECTIONS.with(|c| c.set(c.get() + 1));
    }

    pub(crate) fn pixel_measured() {
        PIXELS.with(|c| c.set(c.get() + 1));
    }
}

/// Convert tile X coordinate to longitude
#[inline]
pub fn tile_x_to_lon(x: f64, zoom: u8) -> f64 {
    let n = 2.0_f64.powi(zoom as i32);
    x / n * 360.0 - 180.0
}

/// Convert tile Y coordinate to latitude
#[inline]
pub fn tile_y_to_lat(y: f64, zoom: u8) -> f64 {
    let n = 2.0_f64.powi(zoom as i32);
    let lat_rad = (PI * (1.0 - 2.0 * y / n)).sinh().atan();
    lat_rad.to_degrees()
}

/// Get the WGS84 bounds of a tile
#[cfg(test)]
pub fn tile_bounds(z: u8, x: u32, y: u32) -> TileBounds {
    TileBounds {
        min_lon: tile_x_to_lon(x as f64, z),
        max_lon: tile_x_to_lon((x + 1) as f64, z),
        max_lat: tile_y_to_lat(y as f64, z),
        min_lat: tile_y_to_lat((y + 1) as f64, z),
    }
}

/// Bounds of a tile in WGS84 coordinates
#[derive(Debug, Clone, Copy)]
pub struct TileBounds {
    pub min_lon: f64,
    pub max_lon: f64,
    pub min_lat: f64,
    pub max_lat: f64,
}

/// How far outside its own tile a point may sit and still be drawn into this
/// one, so a stroke that crosses the edge is continuous across the seam.
///
/// It is also the only reason a tile a point does not sit in gets scheduled at
/// all, so `tiles_along_track` measures the halo against this rather than
/// adding every neighbour.
pub const DRAW_MARGIN: f32 = 100.0;

/// A point's pixel coordinates in this tile's frame, however far outside it
/// the point lies. A segment is drawn from where its ends actually are, so
/// both have to be placed before either can be judged.
#[cfg(test)]
#[inline]
fn gps_to_pixel_unbounded(point: &GpsPoint, z: u8, tile_x: u32, tile_y: u32) -> (f32, f32) {
    tile_to_pixel(
        (
            lon_to_tile_x(point.longitude, z),
            lat_to_tile_y(point.latitude, z),
        ),
        tile_x,
        tile_y,
    )
}

/// A tile coordinate in this tile's pixel frame.
#[inline]
fn tile_to_pixel((global_x, global_y): (f64, f64), tile_x: u32, tile_y: u32) -> (f32, f32) {
    (
        ((global_x - tile_x as f64) * TILE_SIZE as f64) as f32,
        ((global_y - tile_y as f64) * TILE_SIZE as f64) as f32,
    )
}

/// Convert GPS point to pixel coordinates within a tile.
/// Returns None if the point is too far outside the tile.
#[cfg(test)]
#[inline]
pub fn gps_to_pixel(point: &GpsPoint, z: u8, tile_x: u32, tile_y: u32) -> Option<(f32, f32)> {
    let (px, py) = gps_to_pixel_unbounded(point, z, tile_x, tile_y);

    if px >= -DRAW_MARGIN
        && px < (TILE_SIZE as f32 + DRAW_MARGIN)
        && py >= -DRAW_MARGIN
        && py < (TILE_SIZE as f32 + DRAW_MARGIN)
    {
        Some((px, py))
    } else {
        None
    }
}

/// Which neighbouring tiles a point at fractional position `frac` within its
/// own tile can still be drawn into, as an offset range along one axis.
///
/// A point sitting in the middle of its tile reaches no neighbour: it is
/// `DRAW_MARGIN` pixels outside their bounds and `gps_to_pixel` refuses it. It
/// reaches the one before only in the first `DRAW_MARGIN` pixels of its own
/// tile, and the one after only in the last.
fn halo_range(frac: f64) -> std::ops::RangeInclusive<i64> {
    let margin = DRAW_MARGIN as f64 / TILE_SIZE as f64;
    let lo = if frac < margin { -1 } else { 0 };
    let hi = if frac > 1.0 - margin { 1 } else { 0 };
    lo..=hi
}

/// Sweep the polyline through tile space at a given zoom, returning every tile
/// a line segment crosses plus, for each point, the neighbours whose
/// `DRAW_MARGIN` that point falls inside, so an antialiased stroke bleeding
/// across a seam is still scheduled.
///
/// The halo is measured against the margin rather than being a flat one-tile
/// ring. A ring schedules all eight neighbours of every tile the track
/// touches, and the rasteriser then draws nothing into the ones no point can
/// reach, so an empty tile is written nowhere and the next pass schedules it
/// again for as long as the library exists.
///
/// Much tighter than `tiles_for_bounds`: a long point-to-point activity
/// enumerates ~O(segments) tiles instead of the full bbox rectangle.
pub fn tiles_along_track(points: &[GpsPoint], zoom: u8) -> std::collections::HashSet<(u32, u32)> {
    ProjectedTrack::new(points).tiles_along(zoom)
}

/// The tiles a track passes through at a given zoom and no more: every tile
/// holding a valid point and every tile a segment between two of them crosses,
/// with none of the drawing halo [`tiles_along_track`] adds. This is the
/// ground the track covers, where that set is the ground a stroke is drawn on.
pub fn tiles_touched_by_track(
    points: &[GpsPoint],
    zoom: u8,
) -> std::collections::HashSet<(u32, u32)> {
    ProjectedTrack::new(points).tiles(zoom, false)
}

/// The one walk behind both sets. `halo` adds, for each point, the
/// neighbours its drawing margin reaches.
fn walk_track_tiles(
    track: &ProjectedTrack,
    zoom: u8,
    halo: bool,
) -> std::collections::HashSet<(u32, u32)> {
    #[cfg(test)]
    work::walked();
    let max_xy: i64 = (1i64 << zoom).max(1);
    let mut tiles: std::collections::HashSet<(u32, u32)> = std::collections::HashSet::new();

    // Consecutive points mostly land in the tile just added, and the set
    // already holds it, so that one is not hashed again.
    let mut last: Option<(i64, i64)> = None;
    let mut add = |tiles: &mut std::collections::HashSet<(u32, u32)>, tx: i64, ty: i64| {
        if last == Some((tx, ty)) {
            return;
        }
        last = Some((tx, ty));
        if tx >= 0 && ty >= 0 && tx < max_xy && ty < max_xy {
            tiles.insert((tx as u32, ty as u32));
        }
    };

    let mut prev_valid: Option<(f64, f64)> = None;
    for point in track.tile_coords(zoom) {
        let Some((gx, gy)) = point else {
            prev_valid = None;
            continue;
        };
        let tx = gx.floor() as i64;
        let ty = gy.floor() as i64;
        if halo {
            for dy in halo_range(gy - ty as f64) {
                for dx in halo_range(gx - tx as f64) {
                    add(&mut tiles, tx + dx, ty + dy);
                }
            }
        } else {
            add(&mut tiles, tx, ty);
        }

        if let Some((px, py)) = prev_valid {
            // The plan and the rasteriser have to agree on which segments are
            // ground. A segment past the cap draws nothing, so scheduling the
            // tiles under it would only write empty markers along a line
            // nobody rode.
            let span = f64::from(max_drawn_segment_tiles(zoom));
            if (gx - px).abs() <= span && (gy - py).abs() <= span {
                let margin = if halo {
                    f64::from(DRAW_MARGIN) / f64::from(TILE_SIZE)
                } else {
                    0.0
                };
                sweep_line_tiles(&mut tiles, &mut add, (px, py), (gx, gy), margin, max_xy);
            }
        }

        prev_valid = Some((gx, gy));
    }
    tiles
}

/// Every tile the segment from (x0,y0) to (x1,y1) reaches, in fractional tile
/// space, calling `add` for each; `add` handles out-of-bounds.
///
/// Column by column: for each tile column the segment's span within that
/// column, widened by `margin` tiles on every side, gives the range of rows it
/// reaches. With no margin that is exactly the tiles the line enters; with the
/// drawing margin it is the tiles whose edge the stroke can bleed across,
/// which is what the per-point halo gives a fix.
fn sweep_line_tiles<F>(
    tiles: &mut std::collections::HashSet<(u32, u32)>,
    add: &mut F,
    (x0, y0): (f64, f64),
    (x1, y1): (f64, f64),
    margin: f64,
    max_xy: i64,
) where
    F: FnMut(&mut std::collections::HashSet<(u32, u32)>, i64, i64),
{
    let (xa, ya, xb, yb) = if x0 <= x1 {
        (x0, y0, x1, y1)
    } else {
        (x1, y1, x0, y0)
    };
    let dx = xb - xa;
    let y_at = |x: f64| {
        if dx <= f64::EPSILON {
            ya
        } else {
            ya + (yb - ya) * ((x - xa) / dx)
        }
    };
    let first = ((xa - margin).floor() as i64).max(0);
    let last = ((xb + margin).floor() as i64).min(max_xy - 1);
    for col in first..=last {
        let from = xa.max(col as f64 - margin);
        let to = xb.min((col + 1) as f64 + margin);
        let (y_from, y_to) = if dx <= f64::EPSILON {
            (ya.min(yb), ya.max(yb))
        } else {
            let (p, q) = (y_at(from), y_at(to));
            (p.min(q), p.max(q))
        };
        let row_first = ((y_from - margin).floor() as i64).max(0);
        let row_last = ((y_to + margin).floor() as i64).min(max_xy - 1);
        for row in row_first..=row_last {
            add(tiles, col, row);
        }
    }
}

/// The x and y bounds of a box at one zoom, as `(x_min, x_max, y_min, y_max)`.
///
/// Shared by the enumeration and by the invalidation sweep, which intersects a
/// directory listing with this rather than walking the rectangle. Two readings
/// of "which tiles does this box cover" would drift, and a sweep that deleted
/// a different set from the one the renderer draws is the failure nobody sees
/// until ground stays stale.
fn tile_range_for_bounds(
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
    zoom: u8,
) -> (u32, u32, u32, u32) {
    // The projection is undefined past the Mercator latitude limit, and the
    // world has exactly 2^z columns and rows, so a box at or past an edge ends
    // on the last tile rather than planning one the host does not have.
    let last = (1u32 << zoom) - 1;
    let tile_x = |lng: f64| (lon_to_tile_x(lng, zoom).floor() as u32).min(last);
    let tile_y = |lat: f64| {
        (lat_to_tile_y(lat.clamp(-MERCATOR_MAX_LAT, MERCATOR_MAX_LAT), zoom).floor() as u32)
            .min(last)
    };
    (
        tile_x(min_lng),
        tile_x(max_lng),
        // Y is inverted: the northern edge is the smaller row.
        tile_y(max_lat),
        tile_y(min_lat),
    )
}

/// The latitude where the Web Mercator square ends.
const MERCATOR_MAX_LAT: f64 = 85.051_128_779_806_6;

/// A rectangle of tiles at one zoom, inclusive on every edge. A single tile is
/// a span with equal edges.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TileSpan {
    pub z: u8,
    pub x0: u32,
    pub x1: u32,
    pub y0: u32,
    pub y1: u32,
}

impl TileSpan {
    pub fn tile(z: u8, x: u32, y: u32) -> Self {
        Self {
            z,
            x0: x,
            x1: x,
            y0: y,
            y1: y,
        }
    }
}

/// The tiles [`invalidate_tiles_along_track`] takes for a track, as spans, so
/// a sweep can say which ground it changed.
pub fn track_spans(track: &[GpsPoint], min_zoom: u8, max_zoom: u8) -> Vec<TileSpan> {
    let track = ProjectedTrack::new(track);
    let mut spans = Vec::new();
    for z in min_zoom..=max_zoom {
        spans.extend(
            track
                .tiles_along(z)
                .into_iter()
                .map(|(x, y)| TileSpan::tile(z, x, y)),
        );
    }
    spans
}

/// The tile reach of a box at every zoom, one span each, which is the ground
/// [`invalidate_tiles_in_bounds`] takes for it.
pub fn bounds_spans(
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
    min_zoom: u8,
    max_zoom: u8,
) -> Vec<TileSpan> {
    (min_zoom..=max_zoom)
        .map(|z| reach_range_for_bounds(min_lat, max_lat, min_lng, max_lng, z))
        .collect()
}

/// The tiles a track inside this box can be drawn into at one zoom: the box's
/// own range and the one-tile halo `tiles_along_track` adds around each point.
pub fn reach_range_for_bounds(
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
    zoom: u8,
) -> TileSpan {
    let (x0, x1, y0, y1) = tile_range_for_bounds(min_lat, max_lat, min_lng, max_lng, zoom);
    TileSpan {
        z: zoom,
        x0: x0.saturating_sub(1),
        x1: x1.saturating_add(1).min((1u32 << zoom) - 1),
        y0: y0.saturating_sub(1),
        y1: y1.saturating_add(1).min((1u32 << zoom) - 1),
    }
}

/// Enumerate tile coordinates for a bounding box at a given zoom level
pub fn tiles_for_bounds(
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
    zoom: u8,
) -> Vec<(u32, u32)> {
    let (x_min, x_max, y_min, y_max) =
        tile_range_for_bounds(min_lat, max_lat, min_lng, max_lng, zoom);

    let mut tiles = Vec::new();
    for x in x_min..=x_max {
        for y in y_min..=y_max {
            tiles.push((x, y));
        }
    }
    tiles
}

// ============================================================================
// Intensity Buffer Line Rasterisation
// ============================================================================

/// Intensity buffer for accumulating line draws before colour mapping
pub struct IntensityBuffer {
    data: Vec<u16>,
    width: u32,
    height: u32,
}

impl IntensityBuffer {
    fn new(width: u32, height: u32) -> Self {
        #[cfg(test)]
        work::buffer_made();
        Self {
            data: vec![0u16; (width * height) as usize],
            width,
            height,
        }
    }

    /// Additively accumulate intensity at a pixel
    #[inline]
    fn add(&mut self, x: i32, y: i32, value: u16) {
        if x < 0 || y < 0 || x >= self.width as i32 || y >= self.height as i32 {
            return;
        }
        let idx = (y as u32 * self.width + x as u32) as usize;
        self.data[idx] = self.data[idx].saturating_add(value);
    }

    /// Additively accumulate a fractional intensity at a pixel
    #[inline]
    fn add_f(&mut self, x: i32, y: i32, brightness: f32, base_intensity: f32) {
        let value = (base_intensity * brightness.clamp(0.0, 1.0)).round() as u16;
        if value > 0 {
            self.add(x, y, value);
        }
    }

    #[inline]
    fn get(&self, x: u32, y: u32) -> u16 {
        self.data[(y * self.width + x) as usize]
    }

    /// Check if the buffer has any non-zero values
    fn is_empty(&self) -> bool {
        self.data.iter().all(|&v| v == 0)
    }

    /// Take every pixel's ink off, so the buffer can be drawn in again.
    fn clear(&mut self) {
        self.data.fill(0);
    }
}

#[inline]
fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    if edge0 >= edge1 {
        return if x >= edge1 { 1.0 } else { 0.0 };
    }
    let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn distance_to_segment(px: f32, py: f32, x0: f32, y0: f32, x1: f32, y1: f32) -> f32 {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let len_sq = dx * dx + dy * dy;

    if len_sq <= 0.0001 {
        let ddx = px - x0;
        let ddy = py - y0;
        return (ddx * ddx + ddy * ddy).sqrt();
    }

    let t = (((px - x0) * dx + (py - y0) * dy) / len_sq).clamp(0.0, 1.0);
    let proj_x = x0 + dx * t;
    let proj_y = y0 + dy * t;
    let ddx = px - proj_x;
    let ddy = py - proj_y;
    (ddx * ddx + ddy * ddy).sqrt()
}

fn draw_disc_intensity(buf: &mut IntensityBuffer, cx: f32, cy: f32, radius: f32, intensity: f32) {
    let aa = 1.0;
    let outer = radius + aa;
    let min_x = (cx - outer).floor().max(0.0) as i32;
    let max_x = (cx + outer).ceil().min(buf.width as f32 - 1.0) as i32;
    let min_y = (cy - outer).floor().max(0.0) as i32;
    let max_y = (cy + outer).ceil().min(buf.height as f32 - 1.0) as i32;

    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let px = x as f32 + 0.5;
            let py = y as f32 + 0.5;
            let dx = px - cx;
            let dy = py - cy;
            let dist = (dx * dx + dy * dy).sqrt();
            let coverage = 1.0 - smoothstep(radius, outer, dist);
            buf.add_f(x, y, coverage, intensity);
        }
    }
}

/// How far the stroke's ink can land either side of the line's centre.
/// `draw_line_intensity` derives the same figure; this is the version the
/// caller needs before deciding whether to call it at all.
fn stroke_reach(width: f32) -> f32 {
    (width * 0.5).max(0.75) + 1.0
}

/// Longest segment, in tiles at the highest zoom, that is drawn as covered
/// ground.
///
/// Two reasons and they point the same way. A straight line across a gap this
/// wide is invented rather than recorded: at the highest zoom a tile is around
/// 200 m, so this is a fix six kilometres from the one before it, which is a
/// glitch and not a dropout. And a segment is rasterised per tile it crosses,
/// so a fix that jumps across the world would otherwise put a full-tile
/// distance pass into every one of the hundred thousand tiles the sweep walks.
const MAX_DRAWN_SEGMENT_TILES: f32 = 32.0;

/// The highest zoom, where [`MAX_DRAWN_SEGMENT_TILES`] is measured.
const CAP_ZOOM: u8 = 17;

/// The shortest cap, in tiles, at any zoom: sixteen pixels. Below the zoom
/// where the ground cap falls under this, a pixel is wider than the cap and
/// every stroke would be refused.
const MIN_DRAWN_SEGMENT_TILES: f32 = 16.0 / TILE_SIZE as f32;

/// The cap on a drawn segment at `zoom`, in tiles.
///
/// The cap is a ground distance, so a jump is drawn at every zoom or at none.
/// A tile is a power of two of the world, so the same distance is
/// `MAX_DRAWN_SEGMENT_TILES * 2^(zoom - 17)` tiles at this zoom, whatever the
/// latitude. The walk and the rasteriser both read it, so the tiles a pass
/// schedules are the tiles that draw.
fn max_drawn_segment_tiles(zoom: u8) -> f32 {
    let ground = MAX_DRAWN_SEGMENT_TILES * 2.0_f32.powi(i32::from(zoom) - i32::from(CAP_ZOOM));
    ground.max(MIN_DRAWN_SEGMENT_TILES)
}

/// Whether a segment's ink can land inside this tile at all.
///
/// The bounding box is the cheap half of what `draw_line_intensity` would
/// work out anyway, and it is what lets a segment be drawn from where its ends
/// really are instead of only when both of them sit near this tile. A tile the
/// track crosses in the middle of a long segment is heat the athlete earned,
/// and dropping it leaves a hole that reads as ground never covered.
fn segment_reaches_tile(zoom: u8, (x0, y0, x1, y1): (f32, f32, f32, f32), reach: f32) -> bool {
    let span = max_drawn_segment_tiles(zoom) * TILE_SIZE as f32;
    if (x1 - x0).abs() > span || (y1 - y0).abs() > span {
        return false;
    }
    let edge = TILE_SIZE as f32;
    x0.max(x1) + reach >= 0.0
        && x0.min(x1) - reach < edge
        && y0.max(y1) + reach >= 0.0
        && y0.min(y1) - reach < edge
}

/// Draw a line as a filled, antialiased stroke with round caps.
fn draw_line_intensity(
    buf: &mut IntensityBuffer,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    width: f32,
    intensity: f32,
) {
    let radius = (width * 0.5).max(0.75);
    let aa = 1.0;
    let outer = radius + aa;
    let dx = x1 - x0;
    let dy = y1 - y0;

    if dx.abs() < 0.001 && dy.abs() < 0.001 {
        draw_disc_intensity(buf, x0, y0, radius, intensity);
        return;
    }

    let (min_x, max_x, min_y, max_y) = stroke_box(buf, (x0, y0, x1, y1), outer);

    // A pixel takes ink only within `outer` of the line through the segment,
    // and on each row those pixels are one run either side of where the line
    // crosses it. Walking that run rather than the whole box keeps a diagonal
    // stroke's cost to its length times its width instead of its length
    // squared.
    let len = (dx * dx + dy * dy).sqrt();
    let crosses_rows = dy.abs() >= 1.0;
    let half_run = outer * len / dy.abs() + RUN_SLACK;

    for y in min_y..=max_y {
        let (run_min_x, run_max_x) = if crosses_rows {
            let at = x0 + (y as f32 + 0.5 - y0) * dx / dy;
            (
                ((at - half_run - 0.5).ceil() as i32).max(min_x),
                ((at + half_run - 0.5).floor() as i32).min(max_x),
            )
        } else {
            (min_x, max_x)
        };
        for x in run_min_x..=run_max_x {
            ink_pixel(buf, x, y, (x0, y0, x1, y1), radius, outer, intensity);
        }
    }
}

/// How far past `outer` a stroke's row run reaches, in pixels.
///
/// Rounding moves where a run's ends land by around a hundredth of a pixel,
/// so reaching a tenth further keeps every pixel within `outer` in the run.
/// A pixel left out is beyond `outer`, where a stroke lays no ink.
const RUN_SLACK: f32 = 0.1;

/// The pixels a stroke's ink can reach, as `(min_x, max_x, min_y, max_y)`.
fn stroke_box(
    buf: &IntensityBuffer,
    (x0, y0, x1, y1): (f32, f32, f32, f32),
    outer: f32,
) -> (i32, i32, i32, i32) {
    (
        (x0.min(x1) - outer).floor().max(0.0) as i32,
        (x0.max(x1) + outer).ceil().min(buf.width as f32 - 1.0) as i32,
        (y0.min(y1) - outer).floor().max(0.0) as i32,
        (y0.max(y1) + outer).ceil().min(buf.height as f32 - 1.0) as i32,
    )
}

/// One pixel's share of a stroke, by its distance from the segment.
#[inline]
fn ink_pixel(
    buf: &mut IntensityBuffer,
    x: i32,
    y: i32,
    (x0, y0, x1, y1): (f32, f32, f32, f32),
    radius: f32,
    outer: f32,
    intensity: f32,
) {
    #[cfg(test)]
    work::pixel_measured();
    let px = x as f32 + 0.5;
    let py = y as f32 + 0.5;
    let dist = distance_to_segment(px, py, x0, y0, x1, y1);
    let coverage = 1.0 - smoothstep(radius, outer, dist);
    buf.add_f(x, y, coverage, intensity);
}

// ============================================================================
// Gaussian Blur
// ============================================================================

/// Apply a 3x3 Gaussian blur to the intensity buffer, writing every pixel of
/// `out`, which is the same size. Used at lower zoom levels to soften the
/// heatmap.
fn gaussian_blur_3x3(buf: &IntensityBuffer, out: &mut IntensityBuffer) {
    // 3x3 Gaussian kernel (sum = 16, use bit shift for speed)
    let kernel: [[u16; 3]; 3] = [[1, 2, 1], [2, 4, 2], [1, 2, 1]];

    let w = buf.width as i32;
    let h = buf.height as i32;

    for y in 0..h {
        for x in 0..w {
            let mut sum: u32 = 0;
            for ky in 0..3i32 {
                for kx in 0..3i32 {
                    let sx = (x + kx - 1).clamp(0, w - 1) as u32;
                    let sy = (y + ky - 1).clamp(0, h - 1) as u32;
                    sum += buf.get(sx, sy) as u32 * kernel[ky as usize][kx as usize] as u32;
                }
            }
            out.data[(y as u32 * buf.width + x as u32) as usize] =
                ((sum >> 4).min(u16::MAX as u32)) as u16;
        }
    }
}

// ============================================================================
// Tile Generation
// ============================================================================

/// A point closer than this, in pixels, to the last one drawn from adds no
/// ground the stroke between them did not already cover, so it is not drawn.
/// Without it a recording's sample rate sets a pixel's brightness and the cost
/// of a low-zoom tile scales with every point that falls in it.
const MIN_STROKE_PIXELS: f32 = 1.0;

/// End a run of valid points: draw to the last point dropped since the last
/// stroke, if any, and clear the run. Returns the strokes drawn.
fn close_run(
    buf: &mut IntensityBuffer,
    zoom: u8,
    kept: &mut Option<(f32, f32)>,
    dropped: &mut Option<(f32, f32)>,
    reach: f32,
    (width, intensity): (f32, f32),
) -> usize {
    let mut drawn = 0;
    if let (Some((kx, ky)), Some((px, py))) = (*kept, *dropped)
        && segment_reaches_tile(zoom, (kx, ky, px, py), reach)
    {
        draw_line_intensity(buf, kx, ky, px, py, width, intensity);
        drawn = 1;
    }
    *kept = None;
    *dropped = None;
    drawn
}

/// Draw each track into the buffer and return how many strokes that took.
fn stroke_tracks(
    buf: &mut IntensityBuffer,
    z: u8,
    x: u32,
    y: u32,
    tracks: &[&ProjectedTrack],
) -> usize {
    let line_width = line_width_for_zoom(z);
    let width_intensity = (line_width, line_intensity_for_zoom(z));
    let reach = stroke_reach(line_width);
    let mut strokes = 0;

    for track in tracks {
        // The last point kept, and the latest point dropped for sitting within
        // half a pixel of it. The dropped one is drawn to when the run ends, so
        // a track still reaches its true end.
        let mut kept: Option<(f32, f32)> = None;
        let mut dropped: Option<(f32, f32)> = None;

        for point in track.tile_coords(z) {
            let Some(point) = point else {
                strokes += close_run(buf, z, &mut kept, &mut dropped, reach, width_intensity);
                continue;
            };

            let (px, py) = tile_to_pixel(point, x, y);
            let Some((kx, ky)) = kept else {
                kept = Some((px, py));
                continue;
            };
            let (dx, dy) = (px - kx, py - ky);
            if dx * dx + dy * dy < MIN_STROKE_PIXELS * MIN_STROKE_PIXELS {
                dropped = Some((px, py));
                continue;
            }
            dropped = None;
            if segment_reaches_tile(z, (kx, ky, px, py), reach) {
                let (width, intensity) = width_intensity;
                draw_line_intensity(buf, kx, ky, px, py, width, intensity);
                strokes += 1;
            }
            kept = Some((px, py));
        }
        strokes += close_run(buf, z, &mut kept, &mut dropped, reach, width_intensity);
    }
    strokes
}

/// The buffers a tile is drawn in, kept from one tile to the next.
///
/// A pass draws a tile on every worker of the pool at once, so buffers made
/// fresh for each tile are made thousands of times a pass and held once per
/// worker. A worker that keeps one canvas for its run of tiles makes them
/// once. Ink is cleared before every tile, so nothing one tile laid down shows
/// through in the next.
pub struct TileCanvas {
    ink: IntensityBuffer,
    /// Made the first time this canvas draws a zoom that is blurred.
    blurred: Option<IntensityBuffer>,
}

impl TileCanvas {
    pub fn new() -> Self {
        Self {
            ink: IntensityBuffer::new(TILE_SIZE, TILE_SIZE),
            blurred: None,
        }
    }

    /// Add these tracks' ink to the tile being drawn. Ink only adds up, so a
    /// tile drawn a few tracks at a time is the tile drawn with all of them.
    pub fn stroke(&mut self, z: u8, x: u32, y: u32, tracks: &[&ProjectedTrack]) {
        stroke_tracks(&mut self.ink, z, x, y, tracks);
    }

    /// The drawn tile's PNG bytes, or `None` when no ink fell in it.
    pub fn finish(&mut self, z: u8) -> Option<Vec<u8>> {
        // Skip empty tiles entirely
        if self.ink.is_empty() {
            return None;
        }

        // Apply Gaussian blur only at lower zoom levels where density matters more than street detail.
        let buf = if z <= 9 {
            let blurred = self
                .blurred
                .get_or_insert_with(|| IntensityBuffer::new(TILE_SIZE, TILE_SIZE));
            gaussian_blur_3x3(&self.ink, blurred);
            &*blurred
        } else {
            &self.ink
        };

        // Each pixel becomes its heat step, through the zoom's u16 intensity ->
        // step table. Step 0 is no heat, which is where an unpainted pixel's zero
        // intensity lands, and the halo is marked round the steps after.
        let step_lut = step_lut_for_zoom(z);
        let mut classes: Vec<u8> = buf.data.iter().map(|&v| step_lut[v as usize]).collect();
        mark_halo(&mut classes, TILE_SIZE as usize);

        Some(encode_indexed_png(&classes))
    }
}

/// A tile with no heat in it, transparent all over.
///
/// The map is told a missing tile is missing and stretches another zoom's tile
/// over it. This is what it is given where the ground is known to be bare.
pub fn blank_tile() -> &'static [u8] {
    static BLANK: std::sync::LazyLock<Vec<u8>> =
        std::sync::LazyLock::new(|| encode_indexed_png(&[0; (TILE_SIZE * TILE_SIZE) as usize]));
    &BLANK
}

impl Default for TileCanvas {
    fn default() -> Self {
        Self::new()
    }
}

/// Generate a single heatmap tile from GPS tracks.
/// Returns PNG bytes, or None if the tile contains no data.
///
/// Accepts anything that yields a `&[GpsPoint]` per track so callers can pass
/// `Vec<Vec<GpsPoint>>`, `Vec<&[GpsPoint]>`, or `Vec<Arc<Vec<GpsPoint>>>`
/// without deep-cloning.
pub fn generate_heatmap_tile<T: AsRef<[GpsPoint]>>(
    z: u8,
    x: u32,
    y: u32,
    tracks: &[T],
) -> Option<Vec<u8>> {
    let projected: Vec<ProjectedTrack> = tracks
        .iter()
        .map(|track| ProjectedTrack::new(track.as_ref()))
        .collect();
    let projected: Vec<&ProjectedTrack> = projected.iter().collect();
    draw_heatmap_tile(z, x, y, &projected)
}

/// [`generate_heatmap_tile`] for tracks already placed on the map.
pub fn draw_heatmap_tile(z: u8, x: u32, y: u32, tracks: &[&ProjectedTrack]) -> Option<Vec<u8>> {
    draw_heatmap_tile_on(&mut TileCanvas::new(), z, x, y, tracks)
}

/// [`draw_heatmap_tile`] in a canvas the caller keeps between tiles.
///
/// The tracks are stroked one after another on the calling worker. A pass
/// already has every worker drawing a tile of its own, and splitting one
/// tile's tracks across the pool as well cost a fresh buffer per split.
pub fn draw_heatmap_tile_on(
    canvas: &mut TileCanvas,
    z: u8,
    x: u32,
    y: u32,
    tracks: &[&ProjectedTrack],
) -> Option<Vec<u8>> {
    canvas.ink.clear();
    canvas.stroke(z, x, y, tracks);
    canvas.finish(z)
}

/// Encode a tile of pixel classes as an 8-bit indexed PNG in the
/// [`STORED_BASE`] palette, one byte a pixel, so serving it to another base
/// swaps the palette and leaves the pixels alone.
pub(crate) fn encode_indexed_png(indices: &[u8]) -> Vec<u8> {
    let (rgb, alpha) = STORED_BASE.png_chunks();
    let mut png_data = Vec::new();
    let mut encoder = png::Encoder::new(&mut png_data, TILE_SIZE, TILE_SIZE);
    encoder.set_color(png::ColorType::Indexed);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_palette(rgb.as_slice());
    encoder.set_trns(alpha.as_slice());
    // Row filters predict a pixel from its neighbours' values, which for
    // palette indices are labels rather than quantities. Measured on dense
    // fixture tiles from z6 to z17, no filter came out 22% smaller than
    // adaptive filtering at a third of its encode time, and the next deflate
    // level saved a further 1% at nine times the time.
    encoder.set_compression(png::Compression::Balanced);
    encoder.set_filter(png::Filter::NoFilter);
    let mut writer = encoder.write_header().expect("PNG header encoding failed");
    writer
        .write_image_data(indices)
        .expect("PNG encoding failed");
    writer.finish().expect("PNG encoding failed");
    png_data
}

fn tile_path(base_path: &Path, z: u8, x: u32, y: u32, extension: &str) -> PathBuf {
    base_path
        .join(z.to_string())
        .join(x.to_string())
        .join(format!("{}.{}", y, extension))
}

fn write_tile_file(
    base_path: &Path,
    z: u8,
    x: u32,
    y: u32,
    extension: &str,
    bytes: &[u8],
) -> std::io::Result<()> {
    std::fs::create_dir_all(base_path.join(z.to_string()).join(x.to_string()))?;
    // Through a rename: the plan skips a tile that exists, so a kill mid-write
    // that left a short file would be served as drawn until the ground changed.
    crate::atomic_file::write_atomically(&tile_path(base_path, z, x, y, extension), bytes)
}

/// Save a tile PNG to disk at the standard z/x/y.png path
pub fn save_tile(base_path: &Path, z: u8, x: u32, y: u32, png_data: &[u8]) -> std::io::Result<()> {
    write_tile_file(base_path, z, x, y, "png", png_data)
}

/// Record that a tile was rasterised and came out with nothing in it.
///
/// A tile the sweep schedules but no stroke reaches produces no PNG, so
/// nothing on disk distinguishes it from a tile that has never been drawn and
/// every later pass schedules it again. The marker is what the existence check
/// reads; the map never asks for it, so it is not served.
pub fn mark_tile_empty(base_path: &Path, z: u8, x: u32, y: u32) -> std::io::Result<()> {
    write_tile_file(base_path, z, x, y, EMPTY_MARKER_EXT, &[])
}

/// Delete a tile and its empty marker, answering whether either existed.
pub fn remove_tile(base_path: &Path, z: u8, x: u32, y: u32) -> bool {
    let png = std::fs::remove_file(tile_path(base_path, z, x, y, "png")).is_ok();
    let empty = std::fs::remove_file(tile_path(base_path, z, x, y, EMPTY_MARKER_EXT)).is_ok();
    png || empty
}

/// The extension of the marker `mark_tile_empty` writes.
pub const EMPTY_MARKER_EXT: &str = "empty";

/// Whether this tile has already been drawn, whether it came out with heat in
/// it or empty.
///
/// Only the empty marker means bare: a PNG with no bytes in it is what a power
/// loss leaves of a tile written without a flush, and is not drawn.
pub fn tile_exists(base_path: &Path, z: u8, x: u32, y: u32) -> bool {
    std::fs::metadata(tile_path(base_path, z, x, y, "png"))
        .is_ok_and(|meta| meta.is_file() && meta.len() > 0)
        || tile_path(base_path, z, x, y, EMPTY_MARKER_EXT).exists()
}

/// Delete tile files within a bounding box across all zoom levels.
///
/// Enumerated from the disk rather than from the box: each zoom's directory is
/// read and what is in it is intersected with the box's tile range. The box is
/// the ride's extent, so probing it tile by tile costs the ride's area whether
/// or not anything was ever drawn there, and a touring day's box is 883,001
/// tiles over the default zoom span. Measured, a long ride's box over a cache
/// 1.6 per cent dense takes 450 ms probed and 9 ms listed, and listing wins at
/// every density, including a full one, because the probe's cost does not
/// depend on density at all.
pub fn invalidate_tiles_in_bounds(
    base_path: &Path,
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
    min_zoom: u8,
    max_zoom: u8,
) -> u32 {
    let mut deleted = 0u32;
    for z in min_zoom..=max_zoom {
        // The halo tile a stroke bleeds into is ground the box's activities drew.
        let TileSpan {
            x0: x_min,
            x1: x_max,
            y0: y_min,
            y1: y_max,
            ..
        } = reach_range_for_bounds(min_lat, max_lat, min_lng, max_lng, z);
        // A zoom nothing was ever drawn at has no directory, which is one
        // failed open instead of the whole rectangle.
        let Ok(columns) = std::fs::read_dir(base_path.join(z.to_string())) else {
            continue;
        };
        for column in columns.flatten() {
            let Ok(x) = column.file_name().to_string_lossy().parse::<u32>() else {
                continue;
            };
            if x < x_min || x > x_max {
                continue;
            }
            let Ok(rows) = std::fs::read_dir(column.path()) else {
                continue;
            };
            // A tile can hold a PNG and an empty marker at once, and it is one
            // tile either way. Counting files would report ground twice.
            let mut gone: std::collections::HashSet<u32> = std::collections::HashSet::new();
            for row in rows.flatten() {
                let name = row.file_name();
                let name = name.to_string_lossy();
                let Some((stem, extension)) = name.rsplit_once('.') else {
                    continue;
                };
                if extension != "png" && extension != EMPTY_MARKER_EXT {
                    continue;
                }
                let Ok(y) = stem.parse::<u32>() else {
                    continue;
                };
                if y < y_min || y > y_max {
                    continue;
                }
                // The marker has to go with the tile. Left behind it claims the
                // ground is drawn, and the redraw the invalidation asked for is
                // then skipped for ever.
                if std::fs::remove_file(row.path()).is_ok() && gone.insert(y) {
                    deleted += 1;
                }
            }
        }
    }
    deleted
}

/// Delete the tiles a track reaches, at every zoom from `min_zoom` to
/// `max_zoom`, answering how many tiles went.
///
/// The set is [`tiles_along_track`]'s, which is the set a pass draws the track
/// into, so a store takes exactly the ground its track changed and the rest of
/// its box keeps the heat it has.
pub fn invalidate_tiles_along_track(
    base_path: &Path,
    track: &[GpsPoint],
    min_zoom: u8,
    max_zoom: u8,
) -> u32 {
    let track = ProjectedTrack::new(track);
    let mut deleted = 0u32;
    for z in min_zoom..=max_zoom {
        for (x, y) in track.tiles_along(z) {
            // The marker has to go with the tile, or it claims the ground is
            // drawn and the redraw is skipped. One tile either way.
            let png = std::fs::remove_file(tile_path(base_path, z, x, y, "png")).is_ok();
            let empty =
                std::fs::remove_file(tile_path(base_path, z, x, y, EMPTY_MARKER_EXT)).is_ok();
            if png || empty {
                deleted += 1;
            }
        }
    }
    deleted
}

/// Clear all heatmap tiles from disk, answering how many zoom levels went.
///
/// Every zoom level is attempted, so one that cannot be removed does not keep
/// the rest on disk. The error names what could not be removed: a set that
/// cannot be listed or emptied is still there for the map to serve.
pub fn clear_all_tiles(base_path: &Path) -> Result<u32, String> {
    if !base_path.exists() {
        return Ok(0);
    }
    let entries = std::fs::read_dir(base_path).map_err(|e| {
        format!(
            "Could not list the heatmap tiles at {}: {}",
            base_path.display(),
            e
        )
    })?;
    let mut deleted = 0u32;
    let mut failed = Vec::new();
    for entry in entries {
        let path = match entry {
            Ok(entry) => entry.path(),
            Err(e) => {
                failed.push(format!("{}: {}", base_path.display(), e));
                continue;
            }
        };
        if !path.is_dir() {
            continue;
        }
        match std::fs::remove_dir_all(&path) {
            Ok(()) => deleted += 1,
            Err(e) => failed.push(format!("{}: {}", path.display(), e)),
        }
    }
    if failed.is_empty() {
        Ok(deleted)
    } else {
        Err(format!(
            "Could not remove heatmap tiles: {}",
            failed.join("; ")
        ))
    }
}

// ============================================================================
// Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    /// Scenario: a pass redraws a tile the map is reading. Written in place,
    /// the file is truncated before the new bytes land, so a reader, or a
    /// process killed between the two, is left with a short tile.
    ///
    /// Expected behaviour: the redraw installs a new file and a reader holding
    /// the old one reads it whole.
    #[cfg(unix)]
    #[test]
    fn a_redraw_installs_a_new_file_rather_than_rewriting_the_one_a_reader_holds() {
        use std::io::Read;
        let tmp = tempfile::tempdir().expect("tempdir");
        let base = tmp.path();
        save_tile(base, 12, 1, 1, b"the first draw, whole").expect("first draw");
        let mut held =
            std::fs::File::open(tile_path(base, 12, 1, 1, "png")).expect("reader opens it");

        save_tile(base, 12, 1, 1, b"redrawn").expect("redraw");

        let mut read = Vec::new();
        held.read_to_end(&mut read).expect("read");
        assert_eq!(read, b"the first draw, whole", "the reader saw the rewrite");
        assert_eq!(
            std::fs::read(tile_path(base, 12, 1, 1, "png")).expect("tile"),
            b"redrawn"
        );
        let left: Vec<_> = std::fs::read_dir(base.join("12").join("1"))
            .expect("column")
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            left,
            vec!["1.png".to_string()],
            "a temp file was left behind"
        );
    }

    /// A temp file a killed write left behind is not a drawn tile, so the
    /// next pass draws that tile rather than skipping it.
    #[test]
    fn a_leftover_temp_file_is_not_a_drawn_tile() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let column = tmp.path().join("12").join("1");
        std::fs::create_dir_all(&column).expect("column");
        std::fs::write(column.join("1.png.0.tmp"), b"half a PNG").expect("temp");
        std::fs::write(column.join("1.empty.1.tmp"), b"").expect("temp");

        assert!(!tile_exists(tmp.path(), 12, 1, 1));
    }

    /// Expected behaviour: the cap is one ground distance, halving with each zoom out
    /// until a sixteen-pixel floor takes over.
    #[test]
    fn the_drawn_segment_cap_scales_with_zoom() {
        assert_eq!(max_drawn_segment_tiles(17), 32.0);
        assert_eq!(max_drawn_segment_tiles(14), 4.0);
        assert_eq!(max_drawn_segment_tiles(9), 0.125);
        assert_eq!(max_drawn_segment_tiles(0), 16.0 / TILE_SIZE as f32);
    }

    fn track_through(zoom: u8, fixes: &[(f64, f64)]) -> ProjectedTrack {
        let n = zoom_scale(zoom);
        ProjectedTrack::placed(fixes.iter().map(|&(x, y)| (x / n, y / n)).collect())
    }

    /// Scenario: two fixes a tile apart, each sitting at the far corner of its
    /// tile, so the line between them spends half its length in the tile beside.
    ///
    /// Expected behaviour: that tile is planned, because the line is ink in it.
    #[test]
    fn a_tile_the_line_crosses_between_two_fixes_is_planned() {
        let track = track_through(17, &[(100.99, 50.01), (101.01, 51.01)]);
        let tiles = track.tiles_along(17);
        assert!(tiles.contains(&(101, 50)), "{tiles:?}");
        assert!(tiles.contains(&(100, 50)));
        assert!(tiles.contains(&(101, 51)));
        assert!(!tiles.contains(&(103, 52)));
    }

    /// Scenario: random pairs of fixes up to the drawn-segment cap apart.
    ///
    /// Expected behaviour: every tile the rasteriser puts ink in is a planned
    /// tile, and the plan stays far smaller than the pair's bounding box.
    #[test]
    fn every_tile_the_rasteriser_inks_is_planned() {
        let mut state: u64 = 0x2545_F491_4F6C_DD1D;
        let mut next = move || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) as f64 / (1u64 << 53) as f64
        };
        let mut canvas = TileCanvas::new();
        for trial in 0..48 {
            let zoom = 12 + (trial % 6) as u8;
            let span = f64::from(max_drawn_segment_tiles(zoom)).min(6.0);
            let (x0, y0) = (500.0 + next() * 3.0, 500.0 + next() * 3.0);
            let x1 = x0 + (next() * 2.0 - 1.0) * span;
            let y1 = y0 + (next() * 2.0 - 1.0) * span;
            let track = track_through(zoom, &[(x0, y0), (x1, y1)]);
            let planned = track.tiles_along(zoom);
            let (lo_x, hi_x) = (x0.min(x1).floor() as u32 - 1, x0.max(x1).floor() as u32 + 1);
            let (lo_y, hi_y) = (y0.min(y1).floor() as u32 - 1, y0.max(y1).floor() as u32 + 1);
            for tx in lo_x..=hi_x {
                for ty in lo_y..=hi_y {
                    let inked = draw_heatmap_tile_on(&mut canvas, zoom, tx, ty, &[&track]);
                    assert!(
                        inked.is_none() || planned.contains(&(tx, ty)),
                        "z{zoom} ({tx}, {ty}) is inked and not planned: ({x0}, {y0}) to ({x1}, {y1})"
                    );
                }
            }
        }
    }

    /// The contract the enumeration is swapped under: what the sweep deletes,
    /// what it leaves, and what it counts. Each of these passes against a
    /// rectangle walk as well, which is the point of them.
    mod invalidation_contract {
        use super::*;

        const Z: u8 = 14;
        const BOX: (f64, f64, f64, f64) = (46.49, 46.51, 7.49, 7.51);

        fn sweep(base: &Path) -> u32 {
            invalidate_tiles_in_bounds(base, BOX.0, BOX.1, BOX.2, BOX.3, Z, Z)
        }

        fn inside() -> (u32, u32) {
            (
                lon_to_tile_x(7.50, Z).floor() as u32,
                lat_to_tile_y(46.50, Z).floor() as u32,
            )
        }

        #[test]
        fn ground_outside_the_box_is_left_alone() {
            let dir = tempfile::tempdir().expect("tempdir");
            let base = dir.path();
            let (x, y) = inside();
            save_tile(base, Z, x, y, b"in").expect("inside");
            // Far enough out in both axes that no rounding puts it in the box.
            save_tile(base, Z, x + 50, y, b"east").expect("east");
            save_tile(base, Z, x, y + 50, b"south").expect("south");

            assert_eq!(sweep(base), 1);
            assert!(!tile_exists(base, Z, x, y));
            assert!(tile_exists(base, Z, x + 50, y), "east of the box");
            assert!(tile_exists(base, Z, x, y + 50), "south of the box");
        }

        #[test]
        fn the_tile_a_stroke_bleeds_into_past_the_box_edge_goes_too() {
            let dir = tempfile::tempdir().expect("tempdir");
            let base = dir.path();
            let (min_x, _, min_y, _) = tile_range_for_bounds(BOX.0, BOX.1, BOX.2, BOX.3, Z);
            save_tile(base, Z, min_x - 1, min_y - 1, b"halo").expect("halo");
            save_tile(base, Z, min_x - 2, min_y, b"beyond").expect("beyond");

            assert_eq!(sweep(base), 1);
            assert!(!tile_exists(base, Z, min_x - 1, min_y - 1), "halo tile");
            assert!(tile_exists(base, Z, min_x - 2, min_y), "two tiles out");
        }

        #[test]
        fn the_ground_a_sweep_marks_includes_the_halo() {
            let span = bounds_spans(BOX.0, BOX.1, BOX.2, BOX.3, Z, Z)[0];
            let (x0, x1, y0, y1) = tile_range_for_bounds(BOX.0, BOX.1, BOX.2, BOX.3, Z);
            assert_eq!(
                (span.x0, span.x1, span.y0, span.y1),
                (x0 - 1, x1 + 1, y0 - 1, y1 + 1)
            );
        }

        #[test]
        fn a_zoom_with_nothing_on_disk_deletes_nothing() {
            let dir = tempfile::tempdir().expect("tempdir");
            assert_eq!(
                invalidate_tiles_in_bounds(dir.path(), BOX.0, BOX.1, BOX.2, BOX.3, 1, 17),
                0
            );
        }

        #[test]
        fn an_entry_that_is_not_a_tile_number_is_left_where_it_is() {
            let dir = tempfile::tempdir().expect("tempdir");
            let base = dir.path();
            let (x, y) = inside();
            save_tile(base, Z, x, y, b"drawn").expect("png");

            // A read_dir enumeration sees these and the rectangle walk never
            // could, so they are only a hazard for the one that replaces it.
            let zoom_dir = base.join(Z.to_string());
            std::fs::write(zoom_dir.join("notes.txt"), b"x").expect("stray file");
            std::fs::create_dir_all(zoom_dir.join("scratch")).expect("stray dir");
            let x_dir = zoom_dir.join(x.to_string());
            std::fs::write(x_dir.join("README"), b"x").expect("extensionless");
            std::fs::write(x_dir.join("y.png"), b"x").expect("unparseable stem");

            assert_eq!(sweep(base), 1);
            assert!(zoom_dir.join("notes.txt").exists());
            assert!(zoom_dir.join("scratch").exists());
            assert!(x_dir.join("README").exists());
            assert!(x_dir.join("y.png").exists());
        }
    }
}
