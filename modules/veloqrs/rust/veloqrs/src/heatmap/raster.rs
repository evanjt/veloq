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

    /// The group rows decoded since the last call.
    pub(crate) fn take_group_rows() -> usize {
        GROUP_ROWS.with(|c| c.replace(0))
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

    /// The most decoded points held at once since the last call.
    pub(crate) fn take_peak_decoded() -> usize {
        PEAK_DECODED.with(|c| c.replace(0))
    }

    pub(crate) fn buffer_made() {
        BUFFERS.with(|c| c.set(c.get() + 1));
    }

    /// The intensity buffers made since the last call.
    pub(crate) fn take_buffers_made() -> usize {
        BUFFERS.with(|c| c.replace(0))
    }

    pub(crate) fn walked() {
        WALKS.with(|c| c.set(c.get() + 1));
    }

    /// The track walks since the last call.
    pub(crate) fn take_walks() -> usize {
        WALKS.with(|c| c.replace(0))
    }

    pub(crate) fn projected() {
        PROJECTIONS.with(|c| c.set(c.get() + 1));
    }

    pub(crate) fn pixel_measured() {
        PIXELS.with(|c| c.set(c.get() + 1));
    }

    /// The projections since the last call.
    pub(crate) fn take_projections() -> usize {
        PROJECTIONS.with(|c| c.replace(0))
    }

    /// The pixels measured since the last call.
    pub(crate) fn take_pixels() -> usize {
        PIXELS.with(|c| c.replace(0))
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
                sweep_line_tiles(&mut tiles, &mut add, px, py, gx, gy);
            }
        }

        prev_valid = Some((gx, gy));
    }
    tiles
}

/// Bresenham-style supercover: walk integer tile coords from (x0,y0) to
/// (x1,y1) in fractional-tile space and call `add` at each step.
/// `add` handles out-of-bounds; the caller adds each point's margin halo.
fn sweep_line_tiles<F>(
    tiles: &mut std::collections::HashSet<(u32, u32)>,
    add: &mut F,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
) where
    F: FnMut(&mut std::collections::HashSet<(u32, u32)>, i64, i64),
{
    let ix0 = x0.floor() as i64;
    let iy0 = y0.floor() as i64;
    let ix1 = x1.floor() as i64;
    let iy1 = y1.floor() as i64;

    let dx = (ix1 - ix0).abs();
    let dy = -(iy1 - iy0).abs();
    let sx: i64 = if ix0 < ix1 { 1 } else { -1 };
    let sy: i64 = if iy0 < iy1 { 1 } else { -1 };
    let mut err = dx + dy;
    let mut x = ix0;
    let mut y = iy0;
    // Cap iterations to defend against pathologically long jumps (e.g. a
    // GPS glitch across the globe). 2^17 * 2 is larger than any real ride
    // touches.
    let limit = 400_000i64;
    let mut steps = 0i64;
    loop {
        add(tiles, x, y);
        if x == ix1 && y == iy1 {
            break;
        }
        let e2 = 2 * err;
        if e2 >= dy {
            err += dy;
            x += sx;
        }
        if e2 <= dx {
            err += dx;
            y += sy;
        }
        steps += 1;
        if steps > limit {
            break;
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
pub fn tile_exists(base_path: &Path, z: u8, x: u32, y: u32) -> bool {
    tile_path(base_path, z, x, y, "png").exists()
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
    use image::{ImageBuffer, Rgba, RgbaImage};
    use std::io::Cursor;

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

    /// An empty marker goes through the same install, and leaves only itself.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_marker_leaves_no_temp_file() {
        let tmp = tempfile::tempdir().expect("tempdir");
        mark_tile_empty(tmp.path(), 12, 1, 1).expect("marker");

        let left: Vec<_> = std::fs::read_dir(tmp.path().join("12").join("1"))
            .expect("column")
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(left, vec!["1.empty".to_string()]);
        assert!(tile_exists(tmp.path(), 12, 1, 1));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_tile_bounds() {
        let bounds = tile_bounds(0, 0, 0);
        assert!((bounds.min_lon - (-180.0)).abs() < 0.001);
        assert!((bounds.max_lon - 180.0).abs() < 0.001);

        let bounds = tile_bounds(10, 512, 512);
        assert!(bounds.min_lon < bounds.max_lon);
        assert!(bounds.min_lat < bounds.max_lat);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_lon_lat_to_tile() {
        let lon = -0.1278;
        let lat = 51.5074;
        let zoom = 10;
        let tx = lon_to_tile_x(lon, zoom);
        let ty = lat_to_tile_y(lat, zoom);
        assert!(tx > 0.0 && tx < 1024.0);
        assert!(ty > 0.0 && ty < 1024.0);
    }

    /// A straight path of `length_m` metres due east from a fixed start,
    /// sampled every `step_m` metres.
    fn east_path(length_m: f64, step_m: f64) -> Vec<GpsPoint> {
        let lat = 47.0_f64;
        let deg_per_m = 1.0 / (111_320.0 * lat.to_radians().cos());
        let n = (length_m / step_m).round() as usize;
        (0..=n)
            .map(|i| GpsPoint::new(lat, 7.0 + i as f64 * step_m * deg_per_m))
            .collect()
    }

    fn strokes_into_covered_tiles(zoom: u8, path: &[GpsPoint]) -> (usize, u16) {
        let mut strokes = 0;
        let mut peak = 0;
        let first = lon_to_tile_x(path[0].longitude, zoom).floor() as u32;
        let last = lon_to_tile_x(path[path.len() - 1].longitude, zoom).floor() as u32;
        let ty = lat_to_tile_y(path[0].latitude, zoom).floor() as u32;
        for tx in first..=last {
            let mut buf = IntensityBuffer::new(TILE_SIZE, TILE_SIZE);
            strokes += stroke_tracks(&mut buf, zoom, tx, ty, &[&ProjectedTrack::new(path)]);
            peak = peak.max(buf.data.iter().copied().max().unwrap_or(0));
        }
        (strokes, peak)
    }

    /// Scenario: one ground track recorded every 3 m and again every 30 m.
    ///
    /// Expected behaviour: both draw about the same brightness at every zoom,
    /// and the dense recording costs strokes by the pixels it crosses, not by
    /// the samples it holds.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tile_draws_ground_by_pixels_crossed_not_by_samples_recorded() {
        for zoom in [8u8, 12] {
            let dense = east_path(10_000.0, 3.0);
            let sparse = east_path(10_000.0, 30.0);
            let (dense_strokes, dense_peak) = strokes_into_covered_tiles(zoom, &dense);
            let (_, sparse_peak) = strokes_into_covered_tiles(zoom, &sparse);

            let metres_per_px = 40_075_016.0 * 47.0_f64.to_radians().cos()
                / (TILE_SIZE as f64 * (1u64 << zoom) as f64);
            let pixels_crossed = 10_000.0 / metres_per_px;
            assert!(
                (dense_strokes as f64) <= 1.5 * pixels_crossed + 16.0,
                "z{zoom}: {dense_strokes} strokes for {pixels_crossed:.0} pixels"
            );
            assert!(
                dense_peak as f64 <= sparse_peak as f64 * 2.0 + 1.0
                    && sparse_peak as f64 <= dense_peak as f64 * 2.0 + 1.0,
                "z{zoom}: dense peak {dense_peak}, sparse peak {sparse_peak}"
            );
        }
    }

    /// Expected behaviour: thinning keeps the last point of a track and the
    /// ground on either side of an invalid fix.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn thinning_keeps_the_last_point_and_the_ground_after_a_gap() {
        let zoom = 8;
        let mut path = east_path(20_000.0, 1.0);
        let tail = path.split_off(10_000);
        let mut gapped = path.clone();
        gapped.push(GpsPoint::new(f64::NAN, f64::NAN));
        gapped.extend(tail.iter().cloned());
        let tx = lon_to_tile_x(tail.last().unwrap().longitude, zoom).floor() as u32;
        let ty = lat_to_tile_y(path[0].latitude, zoom).floor() as u32;
        let end = gps_to_pixel_unbounded(tail.last().unwrap(), zoom, tx, ty);
        let mut buf = IntensityBuffer::new(TILE_SIZE, TILE_SIZE);
        stroke_tracks(&mut buf, zoom, tx, ty, &[&ProjectedTrack::new(&gapped)]);
        let (ex, ey) = (end.0.floor() as i32, end.1.floor() as i32);
        let lit = (ex - 1..=ex)
            .any(|x| x >= 0 && (x as u32) < TILE_SIZE && buf.get(x as u32, ey as u32) > 0);
        assert!(lit, "the track's last point at {end:?} was thinned away");
    }

    /// Scenario: one long diagonal segment, the shape a street-level tile is
    /// drawn from when fixes are tens of pixels apart.
    ///
    /// Expected behaviour: the stroke measures the pixels along its length and
    /// across its width, not every pixel of the square the segment spans.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stroke_measures_its_length_times_its_width_not_its_box() {
        for (width, (x0, y0), (x1, y1)) in [
            (1.4, (10.3, 20.7), (410.9, 380.2)),
            (6.0, (500.1, 4.4), (12.6, 490.8)),
            (3.2, (40.0, 100.5), (470.0, 160.25)),
        ] {
            let (dx, dy): (f32, f32) = (x1 - x0, y1 - y0);
            let length = (dx * dx + dy * dy).sqrt();
            let across = 2.0 * (stroke_reach(width) + 2.0);
            let mut buf = IntensityBuffer::new(TILE_SIZE, TILE_SIZE);
            work::take_pixels();
            draw_line_intensity(&mut buf, x0, y0, x1, y1, width, 10.0);
            let measured = work::take_pixels() as f32;
            assert!(
                measured <= 1.5 * (length + across) * across,
                "{measured} pixels for a {length:.0} px stroke {width} px wide"
            );
            assert!(!buf.is_empty());
        }
    }

    /// A track about a kilometre long centred on `(lat, lon)`, east to west.
    fn short_track(lat: f64, lon: f64) -> Vec<GpsPoint> {
        (0..=100)
            .map(|i| GpsPoint::new(lat, lon + (f64::from(i) - 50.0) * 0.000_14))
            .collect()
    }

    /// Scenario: short rides at a spot a third of the way across its tile at
    /// every zoom, so no point is near a tile edge until street level.
    ///
    /// Expected behaviour: the planner reads such a ride's tiles off its
    /// bounds at those zooms rather than walking every point.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_track_inside_one_tile_is_not_walked() {
        // World X and Y of a third: lon -60, and the latitude whose Mercator
        // Y is a third.
        let lat = (PI / 3.0).sinh().atan().to_degrees();
        work::take_walks();
        for k in 0..20 {
            let track = ProjectedTrack::new(&short_track(lat + f64::from(k) * 0.000_5, -60.0));
            for z in 1..=10 {
                assert_eq!(track.tiles_along(z).len(), 1, "z{z}");
            }
        }
        assert_eq!(work::take_walks(), 0);
    }

    /// Expected behaviour: wherever the planner reads a track's tiles off its
    /// bounds, it reads the set the walk gives, halo included, near an edge,
    /// on a corner, across a seam and with gaps.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tiles_read_off_bounds_are_the_tiles_walked() {
        let third = (PI / 3.0).sinh().atan().to_degrees();
        let mut tracks = vec![
            short_track(third, -60.0),
            // Sion: beside a meridian seam at the lowest zooms.
            short_track(46.23, 7.35),
            // Hugging the equator and the prime meridian, a corner at every zoom.
            short_track(0.000_3, 0.000_3),
            short_track(-0.000_3, 0.0),
            // A long ride that crosses seams.
            line_track(46.0, 6.0, 47.0, 8.0, 400),
        ];
        let mut gapped = short_track(46.23, 7.35);
        gapped.insert(30, GpsPoint::new(f64::NAN, 7.0));
        gapped.push(GpsPoint::new(91.0, 0.0));
        tracks.push(gapped);
        tracks.push(vec![GpsPoint::new(f64::NAN, f64::NAN)]);
        tracks.push(Vec::new());

        let mut read = 0;
        for track in &tracks {
            let projected = ProjectedTrack::new(track);
            for z in 0..=17 {
                for halo in [true, false] {
                    let walked = walk_track_tiles(&projected, z, halo);
                    if let Some(from_bounds) = projected.tiles_from_bounds(z, halo) {
                        read += 1;
                        assert_eq!(from_bounds, walked, "z{z} halo {halo}");
                    }
                }
            }
        }
        assert!(read > 50, "only {read} sets were read off bounds");
    }

    /// Scenario: a fix 20 km from the one before it, at 47 degrees.
    ///
    /// Expected behaviour: the walk schedules the tiles between the two fixes
    /// at every street zoom or at none, and the rasteriser draws the segment
    /// at the same zooms.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_jump_is_refused_at_every_street_zoom_alike() {
        let jump = [GpsPoint::new(47.0, 7.0), GpsPoint::new(47.0, 7.2635)];
        let track = ProjectedTrack::new(&jump);
        let mut drawn_at = Vec::new();
        for z in [12u8, 14, 15, 16, 17] {
            let walked = walk_track_tiles(&track, z, false);
            let between = walked.len() > 2;
            let (tx, ty) = {
                let (gx, gy) = track.tile_coords(z).flatten().next().unwrap();
                (gx.floor() as u32, gy.floor() as u32)
            };
            let mut buf = IntensityBuffer::new(TILE_SIZE, TILE_SIZE);
            let strokes = stroke_tracks(&mut buf, z, tx, ty, &[&track]);
            drawn_at.push((z, between, strokes > 0));
        }
        let street: Vec<_> = drawn_at.iter().filter(|(z, _, _)| *z >= 14).collect();
        assert!(
            street
                .iter()
                .all(|e| (e.1, e.2) == (street[0].1, street[0].2)),
            "{drawn_at:?}"
        );
        assert!(street.iter().all(|e| !e.1 && !e.2), "{drawn_at:?}");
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

    fn line_track(lat0: f64, lon0: f64, lat1: f64, lon1: f64, points: u32) -> Vec<GpsPoint> {
        (0..=points)
            .map(|i| {
                let t = f64::from(i) / f64::from(points);
                GpsPoint::new(lat0 + (lat1 - lat0) * t, lon0 + (lon1 - lon0) * t)
            })
            .collect()
    }

    /// Expected behaviour: a stroke drawn along its row runs lays exactly the
    /// ink it would by measuring every pixel of its box, at every zoom's width
    /// and intensity, for short and long segments at every angle, including
    /// the longest a tile draws and ones that start far outside the tile.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stroke_drawn_by_rows_matches_its_whole_box() {
        let mut state = 0x2545_f491_4f6c_dd1du64;
        let mut next = move || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) as f32 / (1u64 << 53) as f32
        };
        let reach = MAX_DRAWN_SEGMENT_TILES * TILE_SIZE as f32;
        for case in 0..6_000 {
            let zoom = (case % 18) as u8;
            let (width, intensity) = (line_width_for_zoom(zoom), line_intensity_for_zoom(zoom));
            let spread = match case % 4 {
                0 => 4.0,
                1 => 60.0,
                2 => 700.0,
                _ => reach,
            };
            let x0 = next() * 700.0 - 100.0;
            let y0 = next() * 700.0 - 100.0;
            let x1 = x0 + (next() - 0.5) * spread;
            let y1 = y0 + (next() - 0.5) * spread * if case % 7 == 0 { 0.002 } else { 1.0 };

            let mut rows = IntensityBuffer::new(TILE_SIZE, TILE_SIZE);
            draw_line_intensity(&mut rows, x0, y0, x1, y1, width, intensity);

            let mut whole = IntensityBuffer::new(TILE_SIZE, TILE_SIZE);
            let radius = (width * 0.5).max(0.75);
            let outer = radius + 1.0;
            if (x1 - x0).abs() < 0.001 && (y1 - y0).abs() < 0.001 {
                continue;
            }
            let (min_x, max_x, min_y, max_y) = stroke_box(&whole, (x0, y0, x1, y1), outer);
            for y in min_y..=max_y {
                for x in min_x..=max_x {
                    ink_pixel(&mut whole, x, y, (x0, y0, x1, y1), radius, outer, intensity);
                }
            }
            assert!(
                rows.data == whole.data,
                "case {case}: ({x0}, {y0}) to ({x1}, {y1}) at z{zoom}"
            );
        }
    }

    /// Scenario: a wandering track recorded every two metres, with fixes lost
    /// in the middle, at its start and at its end.
    ///
    /// Expected behaviour: thinned to a zoom it is drawn into the same tiles,
    /// each the same picture, from fewer points where a pixel is wider than
    /// the gap between them.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_thinned_track_draws_the_tiles_the_whole_track_draws() {
        let mut track: Vec<GpsPoint> = (0..4_000)
            .map(|k| {
                let t = f64::from(k);
                GpsPoint::new(
                    47.37 + t * 0.000_012 + (t * 0.01).sin() * 0.002,
                    8.55 + (t * 0.004).sin() * 0.02,
                )
            })
            .collect();
        for lost in [0..3, 1_500..1_520, 1_521..1_530, 3_998..4_000] {
            track[lost].fill(GpsPoint::new(f64::NAN, f64::NAN));
        }
        let whole = ProjectedTrack::new(&track);

        for z in [1, 8, 11, 14, 17] {
            let thinned = ThinnedTrack::new(&track, z);
            let tiles = whole.tiles_along(z);
            assert_eq!(thinned.tiles.len(), tiles.len(), "z{z}");
            for &(x, y) in &tiles {
                let drawn = thinned.drawn_into(x, y).expect("the tile is the track's");
                assert!(
                    draw_heatmap_tile(z, x, y, &[drawn]) == draw_heatmap_tile(z, x, y, &[&whole]),
                    "z{z}/{x}/{y}"
                );
            }
            assert!(thinned.track.points.len() <= whole.points.len());
        }
        assert!(ThinnedTrack::new(&track, 11).bytes() * 5 < track.len() * 16);
        assert!(ThinnedTrack::new(&[], 11).drawn_into(0, 0).is_none());
    }

    /// Scenario: one worker draws a hundred tiles in a row, dense and blurred
    /// ones among them, each crossed by more tracks than a pool would once
    /// have split it into.
    ///
    /// Expected behaviour: the worker's canvas makes its two buffers once,
    /// the ink and the blur, rather than fresh ones for every tile.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_worker_makes_its_buffers_once_for_a_run_of_tiles() {
        let (lat, lng) = (47.37, 8.55);
        let tracks: Vec<ProjectedTrack> = corridors(120, lat, lng, 8_000.0)
            .iter()
            .map(|t| ProjectedTrack::new(t))
            .collect();
        let tracks: Vec<&ProjectedTrack> = tracks.iter().collect();

        work::take_buffers_made();
        let mut canvas = TileCanvas::new();
        let mut drawn = 0;
        for i in 0..100 {
            let z = [9, 12, 14, 8][i % 4];
            let x = lon_to_tile_x(lng, z).floor() as u32;
            let y = lat_to_tile_y(lat, z).floor() as u32;
            drawn += usize::from(draw_heatmap_tile_on(&mut canvas, z, x, y, &tracks).is_some());
        }

        assert_eq!(drawn, 100);
        assert!(work::take_buffers_made() <= 2);
    }

    /// Forty rides crossing one point at every angle, each reaching
    /// `half_span` degrees out, so the tile holds faint edges, a saturated
    /// centre and every shade between.
    fn crossing_rides(lat: f64, lon: f64, half_span: f64) -> Vec<Vec<GpsPoint>> {
        (0..40)
            .map(|k| {
                let a = f64::from(k) * PI / 40.0;
                let (dy, dx) = (half_span * a.sin(), half_span * a.cos());
                line_track(lat - dy, lon - dx, lat + dy, lon + dx, 2_000)
            })
            .collect()
    }

    /// The tile as it was encoded when every pixel was written out as RGBA:
    /// the colour of each pixel, and the PNG of that image.
    fn rgba_reference(z: u8, x: u32, y: u32, tracks: &[&ProjectedTrack]) -> (Vec<u8>, usize) {
        let mut ink = IntensityBuffer::new(TILE_SIZE, TILE_SIZE);
        stroke_tracks(&mut ink, z, x, y, tracks);
        let buf = if z <= 9 {
            let mut blurred = IntensityBuffer::new(TILE_SIZE, TILE_SIZE);
            gaussian_blur_3x3(&ink, &mut blurred);
            blurred
        } else {
            ink
        };
        let step_lut = step_lut_for_zoom(z);
        let mut classes: Vec<u8> = buf.data.iter().map(|&v| step_lut[v as usize]).collect();
        mark_halo(&mut classes, TILE_SIZE as usize);
        let palette = STORED_BASE.palette();
        let mut img: RgbaImage = ImageBuffer::new(TILE_SIZE, TILE_SIZE);
        for y_px in 0..TILE_SIZE {
            for x_px in 0..TILE_SIZE {
                let class = classes[(y_px * TILE_SIZE + x_px) as usize];
                img.put_pixel(x_px, y_px, Rgba(palette[class as usize]));
            }
        }
        let mut png = Vec::new();
        img.write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        (img.into_raw(), png.len())
    }

    /// Scenario: every heatmap pixel is one of the palette's few classes, yet
    /// each was written out as four bytes of RGBA.
    ///
    /// Expected behaviour: the tile is an indexed PNG over the palette,
    /// decodes to exactly the colours the RGBA tile held, and takes at most a
    /// third of its bytes, at a blurred low zoom and a sharp street zoom.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tile_is_an_indexed_png_with_the_pixels_of_its_rgba_encoding() {
        let (lat, lon) = (-41.29, 174.78);
        for (zoom, half_span) in [(8u8, 0.6), (16, 0.004)] {
            let rides = crossing_rides(lat, lon, half_span);
            let projected: Vec<ProjectedTrack> =
                rides.iter().map(|r| ProjectedTrack::new(r)).collect();
            let tracks: Vec<&ProjectedTrack> = projected.iter().collect();
            let tx = lon_to_tile_x(lon, zoom).floor() as u32;
            let ty = lat_to_tile_y(lat, zoom).floor() as u32;

            let png = draw_heatmap_tile(zoom, tx, ty, &tracks).expect("tile drawn");
            let (rgba, rgba_png_len) = rgba_reference(zoom, tx, ty, &tracks);

            // IHDR's colour type sits at byte 25: signature 8, chunk length 4,
            // chunk type 4, width 4, height 4, bit depth 1.
            assert_eq!(png[25], 3, "z{zoom}: colour type is not indexed");
            let decoded = image::load_from_memory_with_format(&png, image::ImageFormat::Png)
                .unwrap()
                .into_rgba8();
            assert_eq!(decoded.dimensions(), (TILE_SIZE, TILE_SIZE));
            assert!(decoded.into_raw() == rgba, "z{zoom}: decoded pixels differ");
            let painted = rgba.as_chunks::<4>().0.iter().filter(|p| p[3] > 0).count();
            assert!(painted > 5_000, "z{zoom}: only {painted} pixels painted");
            assert!(
                png.len() * 3 <= rgba_png_len,
                "z{zoom}: {} bytes indexed against {rgba_png_len} as RGBA",
                png.len()
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_gps_to_pixel() {
        let point = GpsPoint::new(51.5074, -0.1278);
        let zoom = 10;
        let tx = lon_to_tile_x(-0.1278, zoom).floor() as u32;
        let ty = lat_to_tile_y(51.5074, zoom).floor() as u32;
        let pixel = gps_to_pixel(&point, zoom, tx, ty);
        assert!(pixel.is_some());
        let (px, py) = pixel.unwrap();
        assert!(px >= 0.0 && px < TILE_SIZE as f32);
        assert!(py >= 0.0 && py < TILE_SIZE as f32);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_generate_heatmap_tile() {
        let track = vec![
            GpsPoint::new(51.5074, -0.1278),
            GpsPoint::new(51.5080, -0.1290),
            GpsPoint::new(51.5090, -0.1300),
        ];
        let zoom = 12;
        let tx = lon_to_tile_x(-0.1278, zoom).floor() as u32;
        let ty = lat_to_tile_y(51.5074, zoom).floor() as u32;
        let result = generate_heatmap_tile(zoom, tx, ty, &[track]);
        assert!(result.is_some());
        let png_data = result.unwrap();
        assert!(!png_data.is_empty());
        // PNG magic bytes
        assert_eq!(&png_data[0..4], &[0x89, 0x50, 0x4E, 0x47]);
    }

    /// A straight track of 10 m steps, `length_m` long and centred on the point.
    fn corridor(lat: f64, lng: f64, length_m: f64, bearing_deg: f64) -> Vec<GpsPoint> {
        let n = (length_m / 10.0).ceil() as usize;
        let br = bearing_deg.to_radians();
        let d_lat = 10.0 * br.cos() / 111_320.0;
        let d_lng = 10.0 * br.sin() / (111_320.0 * lat.to_radians().cos());
        let half = n as f64 / 2.0;
        (0..n)
            .map(|i| {
                let k = i as f64 - half;
                GpsPoint::new(lat + d_lat * k, lng + d_lng * k)
            })
            .collect()
    }

    /// `count` corridors over the same ground, each turned and shifted a little.
    fn corridors(count: usize, lat: f64, lng: f64, length_m: f64) -> Vec<Vec<GpsPoint>> {
        (0..count)
            .map(|i| {
                let i = i as f64;
                let bearing = 45.0 + i * (360.0 / count as f64) * 0.05;
                corridor(
                    lat + i * 0.000_02 - count as f64 * 0.000_01,
                    lng + i * 0.000_03 - count as f64 * 0.000_015,
                    length_m,
                    bearing,
                )
            })
            .collect()
    }

    /// Rides back and forth over the same few hundred metres often enough
    /// that the middle pixels take more ink than a pixel holds.
    fn saturating_rides(lat: f64, lng: f64) -> Vec<Vec<GpsPoint>> {
        (0..150)
            .map(|k| {
                let k = f64::from(k);
                (0..800)
                    .map(|i| {
                        let leg = f64::from(i % 40);
                        let along = if (i / 40) % 2 == 0 { leg } else { 40.0 - leg };
                        GpsPoint::new(lat, lng + along * 0.000_2 + k * 0.000_001)
                    })
                    .collect()
            })
            .collect()
    }

    /// FNV-1a over a tile's decoded pixels, or `None` for a tile not drawn.
    fn pixel_digest(png: Option<Vec<u8>>) -> Option<u64> {
        let png = png?;
        let pixels = image::load_from_memory(&png).unwrap().to_rgba8();
        Some(
            pixels
                .as_raw()
                .iter()
                .fold(0xcbf2_9ce4_8422_2325u64, |h, &b| {
                    (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
                }),
        )
    }

    /// Scenario: one worker draws a run of tiles back to back, dense and
    /// sparse, blurred and sharp, saturated and empty, the way a pass hands
    /// them out.
    ///
    /// Expected behaviour: every tile decodes to exactly the pixels it did when
    /// each tile was drawn in buffers of its own, so nothing one tile laid down
    /// shows through in the next.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tiles_drawn_back_to_back_keep_their_pixels() {
        let (lat, lng) = (47.37, 8.55);
        let at = |z: u8| {
            (
                z,
                lon_to_tile_x(lng, z).floor() as u32,
                lat_to_tile_y(lat, z).floor() as u32,
            )
        };
        let place = |tracks: &[Vec<GpsPoint>]| -> Vec<ProjectedTrack> {
            tracks.iter().map(|t| ProjectedTrack::new(t)).collect()
        };
        let saturating = place(&saturating_rides(lat, lng));
        let sparse = place(&[corridor(lat, lng, 20_000.0, 30.0)]);
        let home = place(&corridors(60, lat, lng, 8_000.0));
        let medium = place(&corridors(10, lat, lng, 1_500.0));
        let block = place(&corridors(50, lat, lng, 250.0));

        let run: [(&[ProjectedTrack], _); 8] = [
            (&saturating, at(12)),
            (&sparse, at(8)),
            (&block, at(17)),
            (&saturating, (12, 0, 0)),
            (&home, at(9)),
            (&medium, at(14)),
            (&sparse, at(8)),
            (&saturating, at(12)),
        ];
        let mut canvas = TileCanvas::new();
        let digests: Vec<Option<u64>> = run
            .iter()
            .map(|(tracks, (z, x, y))| {
                let tracks: Vec<&ProjectedTrack> = tracks.iter().collect();
                pixel_digest(draw_heatmap_tile_on(&mut canvas, *z, *x, *y, &tracks))
            })
            .collect();

        // The same tiles, each drawn in buffers of its own.
        let drawn_alone: Vec<Option<u64>> = run
            .iter()
            .map(|(tracks, (z, x, y))| {
                let tracks: Vec<&ProjectedTrack> = tracks.iter().collect();
                pixel_digest(draw_heatmap_tile_on(
                    &mut TileCanvas::new(),
                    *z,
                    *x,
                    *y,
                    &tracks,
                ))
            })
            .collect();
        assert_eq!(drawn_alone.iter().filter(|d| d.is_none()).count(), 1);
        assert_eq!(digests, drawn_alone);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_empty_tile_returns_none() {
        // Tile far from the track
        let track = vec![
            GpsPoint::new(51.5074, -0.1278),
            GpsPoint::new(51.5080, -0.1290),
        ];
        let result = generate_heatmap_tile(12, 0, 0, &[track]);
        assert!(result.is_none());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_tiles_for_bounds() {
        let tiles = tiles_for_bounds(51.0, 52.0, -1.0, 0.0, 10);
        assert!(!tiles.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tiles_for_bounds_stay_inside_the_world_at_the_antimeridian() {
        let tiles = tiles_for_bounds(-1.0, 1.0, 179.99, 180.0, 1);
        assert!(!tiles.is_empty());
        assert!(tiles.iter().all(|&(x, y)| x < 2 && y < 2), "{tiles:?}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tiles_for_bounds_stay_inside_the_world_in_the_far_south() {
        let tiles = tiles_for_bounds(-89.0, -88.0, 0.0, 1.0, 3);
        assert!(!tiles.is_empty());
        assert!(tiles.iter().all(|&(x, y)| x < 8 && y < 8), "{tiles:?}");
        let north = tiles_for_bounds(88.0, 89.99, 0.0, 1.0, 3);
        assert!(!north.is_empty());
        assert!(north.iter().all(|&(_, y)| y < 8), "{north:?}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reach_range_padding_stays_inside_the_world() {
        let span = reach_range_for_bounds(-89.0, -88.0, 179.0, 180.0, 3);
        assert_eq!((span.x1, span.y1), (7, 7));
        assert_eq!(span.x0, 6);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tiles_along_track_includes_every_point_tile() {
        let track = vec![
            GpsPoint::new(51.5074, -0.1278),
            GpsPoint::new(51.5080, -0.1290),
            GpsPoint::new(51.5090, -0.1300),
        ];
        let zoom = 14;
        let swept = tiles_along_track(&track, zoom);
        for p in &track {
            let tx = lon_to_tile_x(p.longitude, zoom).floor() as u32;
            let ty = lat_to_tile_y(p.latitude, zoom).floor() as u32;
            assert!(
                swept.contains(&(tx, ty)),
                "sweep missed point's own tile ({tx},{ty})"
            );
        }
    }

    /// A point at a known fractional position inside tile (x, y) at `zoom`.
    fn point_at(zoom: u8, x: u32, y: u32, frac_x: f64, frac_y: f64) -> GpsPoint {
        GpsPoint::new(
            tile_y_to_lat(y as f64 + frac_y, zoom),
            tile_x_to_lon(x as f64 + frac_x, zoom),
        )
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_point_in_the_middle_of_its_tile_schedules_no_neighbour() {
        let zoom = 14;
        let track = vec![point_at(zoom, 8_000, 5_500, 0.5, 0.5)];
        assert_eq!(
            tiles_along_track(&track, zoom),
            std::collections::HashSet::from([(8_000, 5_500)]),
            "a neighbour is 512 px away and the draw margin is {DRAW_MARGIN}, \
             so nothing of this point can reach one"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_point_inside_the_margin_schedules_across_that_seam_only() {
        let zoom = 14;
        // Just inside the last DRAW_MARGIN pixels of its tile on x, and clear
        // of both seams on y.
        let inset = DRAW_MARGIN as f64 / TILE_SIZE as f64 / 2.0;
        let track = vec![point_at(zoom, 8_000, 5_500, 1.0 - inset, 0.5)];
        assert_eq!(
            tiles_along_track(&track, zoom),
            std::collections::HashSet::from([(8_000, 5_500), (8_001, 5_500)]),
            "the stroke bleeds across the x seam and no other"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_corner_point_schedules_the_three_tiles_it_can_bleed_into() {
        let zoom = 14;
        let inset = DRAW_MARGIN as f64 / TILE_SIZE as f64 / 2.0;
        let track = vec![point_at(zoom, 8_000, 5_500, inset, inset)];
        assert_eq!(
            tiles_along_track(&track, zoom),
            std::collections::HashSet::from([
                (8_000, 5_500),
                (7_999, 5_500),
                (8_000, 5_499),
                (7_999, 5_499),
            ]),
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_scheduled_tile_a_point_reaches_accepts_that_point() {
        let zoom = 14;
        let inset = DRAW_MARGIN as f64 / TILE_SIZE as f64 / 2.0;
        for (fx, fy) in [(0.5, 0.5), (1.0 - inset, 0.5), (inset, inset), (0.5, inset)] {
            let point = point_at(zoom, 8_000, 5_500, fx, fy);
            for (x, y) in tiles_along_track(&[point], zoom) {
                assert!(
                    gps_to_pixel(&point, zoom, x, y).is_some(),
                    "scheduled ({x},{y}) for a point at ({fx},{fy}) the rasteriser refuses"
                );
            }
        }
    }

    /// Scenario: consecutive fixes more than a tile apart, which is any GPS
    /// dropout at the heatmap's higher zooms. Expected behaviour: the ground
    /// between them is drawn, and so is the ground each fix sits on.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_segment_longer_than_a_tile_draws_in_every_tile_it_crosses() {
        let zoom = 14;
        let track = vec![
            point_at(zoom, 8_000, 5_500, 0.5, 0.5),
            point_at(zoom, 8_002, 5_500, 0.5, 0.5),
        ];
        for x in 8_000..=8_002 {
            assert!(
                generate_heatmap_tile(zoom, x, 5_500, &[track.as_slice()]).is_some(),
                "tile ({x},5500) is on a segment the sweep scheduled and drew nothing"
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_fix_that_jumps_across_the_world_is_not_drawn_as_ground() {
        let zoom = 14;
        let track = vec![
            point_at(zoom, 8_000, 5_500, 0.5, 0.5),
            point_at(zoom, 100, 5_500, 0.5, 0.5),
        ];
        assert!(
            generate_heatmap_tile(zoom, 4_000, 5_500, &[track.as_slice()]).is_none(),
            "a straight line across a glitch is invented ground, not recorded ground"
        );
        let scheduled = tiles_along_track(&track, zoom);
        assert!(
            !scheduled.contains(&(4_000, 5_500)),
            "the plan schedules a tile the rasteriser will not draw"
        );
        assert!(
            scheduled.contains(&(8_000, 5_500)) && scheduled.contains(&(100, 5_500)),
            "both fixes are still real ground"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_segment_that_misses_the_tile_entirely_still_draws_nothing() {
        let zoom = 14;
        let track = vec![
            point_at(zoom, 8_000, 5_500, 0.5, 0.5),
            point_at(zoom, 8_002, 5_500, 0.5, 0.5),
        ];
        assert!(
            generate_heatmap_tile(zoom, 8_001, 5_510, &[track.as_slice()]).is_none(),
            "ten tiles south of the segment is not ground it covers"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_track_of_one_point_draws_nothing_on_its_own() {
        let zoom = 14;
        let track = vec![point_at(zoom, 8_000, 5_500, 0.5, 0.5)];
        assert!(
            generate_heatmap_tile(zoom, 8_000, 5_500, &[track.as_slice()]).is_none(),
            "a single fix is not a stretch of ground and has never been drawn as one"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tile_that_rendered_empty_is_not_scheduled_again() {
        let dir = tempfile::tempdir().expect("tempdir");
        let base = dir.path();
        assert!(!tile_exists(base, 14, 8_000, 5_500));
        mark_tile_empty(base, 14, 8_000, 5_500).expect("marker");
        assert!(
            tile_exists(base, 14, 8_000, 5_500),
            "a tile drawn and found empty has been drawn"
        );
        assert!(
            !base.join("14").join("8000").join("5500.png").exists(),
            "the marker is not served as a tile"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn invalidating_ground_takes_the_empty_markers_with_it() {
        let dir = tempfile::tempdir().expect("tempdir");
        let base = dir.path();
        let (lat, lng) = (46.5, 7.5);
        let x = lon_to_tile_x(lng, 14).floor() as u32;
        let y = lat_to_tile_y(lat, 14).floor() as u32;
        mark_tile_empty(base, 14, x, y).expect("marker");
        let deleted = invalidate_tiles_in_bounds(
            base,
            lat - 0.01,
            lat + 0.01,
            lng - 0.01,
            lng + 0.01,
            14,
            14,
        );
        assert!(deleted >= 1, "the marker is a tile for invalidation");
        assert!(
            !tile_exists(base, 14, x, y),
            "a marker left behind claims ground that was asked to be redrawn is drawn"
        );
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
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_tile_holding_both_a_png_and_a_marker_counts_once() {
            let dir = tempfile::tempdir().expect("tempdir");
            let base = dir.path();
            let (x, y) = inside();
            save_tile(base, Z, x, y, b"drawn").expect("png");
            mark_tile_empty(base, Z, x, y).expect("marker");

            assert_eq!(sweep(base), 1, "one tile went, not two files");
            assert!(!tile_exists(base, Z, x, y));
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tiles_along_track_is_tight_vs_bbox() {
        // A long point-to-point track (several km of span each axis) should
        // enumerate far fewer tiles than its bbox at high zoom.
        let mut track = Vec::new();
        for i in 0..500 {
            let lat = 47.37 + (i as f64) * 0.0005;
            let lng = 8.55 + (i as f64) * 0.0007;
            track.push(GpsPoint::new(lat, lng));
        }
        let zoom = 17;
        let swept = tiles_along_track(&track, zoom);
        let bbox = tiles_for_bounds(
            track
                .iter()
                .map(|p| p.latitude)
                .fold(f64::INFINITY, f64::min),
            track
                .iter()
                .map(|p| p.latitude)
                .fold(f64::NEG_INFINITY, f64::max),
            track
                .iter()
                .map(|p| p.longitude)
                .fold(f64::INFINITY, f64::min),
            track
                .iter()
                .map(|p| p.longitude)
                .fold(f64::NEG_INFINITY, f64::max),
            zoom,
        );
        // Diagonal track: bbox counts every tile in a rectangle; sweep only
        // counts the diagonal strip plus halo.
        assert!(
            swept.len() * 2 < bbox.len(),
            "sweep did not beat bbox: swept={} bbox={}",
            swept.len(),
            bbox.len()
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tiles_along_track_handles_invalid_points() {
        let track = vec![
            GpsPoint::new(51.5074, -0.1278),
            GpsPoint::new(f64::NAN, f64::NAN),
            GpsPoint::new(51.5080, -0.1290),
        ];
        // Should not panic, should still include the two valid points' tiles.
        let swept = tiles_along_track(&track, 14);
        assert!(!swept.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tiles_along_track_segment_includes_between_tiles() {
        // Two points 5 tiles apart at z14; the diagonal between them should
        // enumerate the intermediate tiles.
        let zoom = 14;
        let p0 = GpsPoint::new(51.5074, -0.1278);
        let p1 = GpsPoint::new(51.5074 + 0.0020, -0.1278 + 0.0020);
        let swept = tiles_along_track(&[p0, p1], zoom);
        // Expect at least 3 distinct tile coords (segment length > 1 tile).
        assert!(swept.len() >= 3, "segment sweep too small: {}", swept.len());
    }

    /// Scenario: the heat steps are bands on normalised intensity, and each
    /// zoom reaches that value through an exposure of its own.
    ///
    /// Expected behaviour: a band's upper edge belongs to it and anything past
    /// the edge to the next step, at every zoom, and no heat is no step.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn heat_steps_band_normalised_intensity_the_same_at_every_zoom() {
        assert_eq!(heat_step(0.0), 0);
        assert_eq!(heat_step(0.001), 1);
        assert_eq!(heat_step(0.15), 1);
        assert_eq!(heat_step(0.16), 2);
        assert_eq!(heat_step(0.35), 2);
        assert_eq!(heat_step(0.36), 3);
        assert_eq!(heat_step(0.6), 3);
        assert_eq!(heat_step(0.61), 4);
        assert_eq!(heat_step(0.85), 4);
        assert_eq!(heat_step(0.86), 5);
        assert_eq!(heat_step(1.0), 5);

        for zoom in 0..=HeatmapConfig::DEFAULT.max_zoom + 1 {
            let exposure = exposure_for_zoom(zoom);
            let table = step_lut_for_zoom(zoom);
            assert_eq!(table[0], 0, "z{zoom}: no ink drew a step");
            for value in 1..=u16::MAX {
                let normalised = normalised_intensity(value, exposure);
                assert_eq!(
                    table[value as usize],
                    heat_step(normalised),
                    "z{zoom}: intensity {value} at {normalised} is in the wrong step"
                );
            }
            let first = (1..=u16::MAX).find(|&v| table[v as usize] == 2).unwrap();
            assert!(normalised_intensity(first - 1, exposure) <= 0.15);
            assert!(normalised_intensity(first, exposure) > 0.15);
        }
    }

    /// The class plane of a tile as stored, one byte a pixel, and its palette.
    fn classes_of(png: &[u8]) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
        let mut decoder = png::Decoder::new(Cursor::new(png));
        decoder.set_transformations(png::Transformations::IDENTITY);
        let mut reader = decoder.read_info().unwrap();
        let mut plane = vec![0u8; reader.output_buffer_size().unwrap()];
        reader.next_frame(&mut plane).unwrap();
        let info = reader.info();
        let palette = info.palette.as_deref().unwrap().to_vec();
        let alpha = info.trns.as_deref().unwrap().to_vec();
        (plane, palette, alpha)
    }

    /// Every chunk of a PNG as `(type, payload)`, in order.
    fn chunks_of(png: &[u8]) -> Vec<([u8; 4], Vec<u8>)> {
        let mut rest = &png[8..];
        let mut out = Vec::new();
        while !rest.is_empty() {
            let len = u32::from_be_bytes(rest[..4].try_into().unwrap()) as usize;
            out.push((rest[4..8].try_into().unwrap(), rest[8..8 + len].to_vec()));
            rest = &rest[12 + len..];
        }
        out
    }

    fn street_tile() -> Vec<u8> {
        let (lat, lon, zoom) = (-41.29, 174.78, 16u8);
        let rides = crossing_rides(lat, lon, 0.004);
        let projected: Vec<ProjectedTrack> = rides.iter().map(|r| ProjectedTrack::new(r)).collect();
        let tracks: Vec<&ProjectedTrack> = projected.iter().collect();
        let tx = lon_to_tile_x(lon, zoom).floor() as u32;
        let ty = lat_to_tile_y(lat, zoom).floor() as u32;
        draw_heatmap_tile(zoom, tx, ty, &tracks).expect("tile drawn")
    }

    /// Scenario: one tile set on disk serves the light, dark and satellite
    /// maps, each in its own heat steps.
    ///
    /// Expected behaviour: the tile served for a base carries that base's
    /// palette and transparency, and every other chunk, the compressed pixels
    /// above all, is the stored tile's byte for byte. Serving the base the
    /// tile was stored in returns the stored bytes.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tile_served_for_a_base_swaps_only_its_palette() {
        let stored = street_tile();
        let stored_chunks = chunks_of(&stored);
        for base in HeatmapBase::ALL {
            let served = tile_for_base(&stored, base).expect("a stored tile is a PNG");
            let served_chunks = chunks_of(&served);
            assert_eq!(served_chunks.len(), stored_chunks.len(), "{base:?}");
            for ((kind, payload), (stored_kind, stored_payload)) in
                served_chunks.iter().zip(&stored_chunks)
            {
                assert_eq!(kind, stored_kind, "{base:?}: chunks moved");
                if kind != b"PLTE" && kind != b"tRNS" {
                    assert!(payload == stored_payload, "{base:?}: {kind:?} changed");
                }
            }
            let (plane, palette, alpha) = classes_of(&served);
            let (stored_plane, _, _) = classes_of(&stored);
            assert!(plane == stored_plane, "{base:?}: the class plane moved");
            let table = base.palette();
            let want_rgb: Vec<u8> = table.iter().flat_map(|c| [c[0], c[1], c[2]]).collect();
            let want_alpha: Vec<u8> = table.iter().map(|c| c[3]).collect();
            assert_eq!(palette, want_rgb, "{base:?}");
            assert_eq!(alpha, want_alpha, "{base:?}");
        }
        assert!(tile_for_base(&stored, STORED_BASE).unwrap() == stored);
        assert_ne!(
            HeatmapBase::Satellite.palette(),
            STORED_BASE.palette(),
            "the swap is not exercised"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn bytes_that_are_not_a_png_are_not_served() {
        assert!(tile_for_base(b"", HeatmapBase::Light).is_none());
        assert!(tile_for_base(b"not a png at all", HeatmapBase::Dark).is_none());
        let stored = street_tile();
        let cut = &stored[..stored.len() - 5];
        assert!(tile_for_base(cut, HeatmapBase::Satellite).is_none());
    }

    /// Scenario: satellite imagery under a trail is any colour, so the
    /// satellite base outlines its heat with a one pixel halo.
    ///
    /// Expected behaviour: a pixel is halo exactly when it has no heat and
    /// touches heat on a side or a corner, so every trail is ringed and no
    /// halo stands apart from one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_halo_rings_heat_by_one_pixel_and_nothing_else() {
        let (plane, _, _) = classes_of(&street_tile());
        let size = TILE_SIZE as i64;
        let heat = |x: i64, y: i64| {
            (0..size).contains(&x)
                && (0..size).contains(&y)
                && (1..=HEAT_STEPS).contains(&plane[(y * size + x) as usize])
        };
        let (mut halo, mut inked) = (0, 0);
        for y in 0..size {
            for x in 0..size {
                let class = plane[(y * size + x) as usize];
                assert!(class <= HALO_CLASS, "class {class} at {x},{y}");
                let beside = (-1..=1)
                    .flat_map(|dy| (-1..=1).map(move |dx| (dx, dy)))
                    .any(|(dx, dy)| (dx, dy) != (0, 0) && heat(x + dx, y + dy));
                match class {
                    0 => assert!(!beside, "no halo at {x},{y}, beside heat"),
                    HALO_CLASS => {
                        assert!(beside, "halo at {x},{y}, away from heat");
                        halo += 1;
                    }
                    _ => inked += 1,
                }
            }
        }
        assert!(inked > 5_000 && halo > 1_000, "{inked} inked, {halo} halo");
    }

    fn channel_luminance(c: u8) -> f32 {
        let c = c as f32 / 255.0;
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    }

    fn luminance(c: [u8; 4]) -> f32 {
        0.2126 * channel_luminance(c[0])
            + 0.7152 * channel_luminance(c[1])
            + 0.0722 * channel_luminance(c[2])
    }

    /// Scenario: the heat steps are opaque and keyed by base: the light map
    /// runs light to dark, the dark and satellite maps dark to light, and
    /// only satellite paints the halo.
    ///
    /// Expected behaviour: no heat is transparent, every step is opaque and
    /// further along its base's direction than the one before, and the halo
    /// is opaque on satellite and transparent on the other two.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn each_base_palette_runs_its_heat_steps_opaque_in_its_direction() {
        for base in HeatmapBase::ALL {
            let table = base.palette();
            assert_eq!(table.len(), usize::from(HALO_CLASS) + 1);
            assert_eq!(table[0][3], 0, "{base:?}: no heat is drawn");
            let steps = &table[1..=usize::from(HEAT_STEPS)];
            assert!(steps.iter().all(|c| c[3] == 255), "{base:?}: {steps:?}");
            for pair in steps.windows(2) {
                let (fewer, more) = (luminance(pair[0]), luminance(pair[1]));
                match base {
                    HeatmapBase::Light => assert!(more < fewer, "{base:?}: {steps:?}"),
                    _ => assert!(more > fewer, "{base:?}: {steps:?}"),
                }
            }
            let halo = table[usize::from(HALO_CLASS)][3];
            match base {
                HeatmapBase::Satellite => assert_eq!(halo, 255),
                _ => assert_eq!(halo, 0, "{base:?} paints a halo"),
            }
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_additive_accumulation() {
        let mut buf = IntensityBuffer::new(10, 10);
        buf.add(5, 5, 100);
        buf.add(5, 5, 100);
        assert_eq!(buf.get(5, 5), 200);
        buf.add(5, 5, u16::MAX);
        assert_eq!(buf.get(5, 5), u16::MAX);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_thick_line_rasterisation_produces_solid_center() {
        let mut buf = IntensityBuffer::new(32, 32);
        draw_line_intensity(&mut buf, 4.0, 16.0, 28.0, 16.0, 6.0, 24.0);

        for x in 6..27 {
            assert!(buf.get(x, 16) > 0, "expected solid stroke center at x={x}");
        }
        assert!(buf.get(16, 14) > 0);
        assert!(buf.get(16, 18) > 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn zooms_twelve_to_fourteen_take_an_exposure_of_thirty_two() {
        // 32 units of ink at an exposure of 32 is 1 - 1/e of full heat.
        for zoom in 12..=14 {
            let heat = normalised_intensity(32, exposure_for_zoom(zoom));
            assert!((heat - 0.632_120_6).abs() < 1e-5, "zoom {zoom}: {heat}");
        }
    }
}
