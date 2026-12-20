//! The fixed elevation grid a pose is chosen on.
//!
//! The grid covers the route's box grown by [`MARGIN`] of its diagonal, at the
//! zoom where that box spans at most two tiles a side, capped at
//! [`MAX_GRID_ZOOM`]. It is built from the elevation tiles alone and never from
//! what a map has loaded, so one track always gives one grid.
//!
//! Positions are metres east and north of the middle of the track's box, on
//! the local Web Mercator scale there, and heights are drawn metres: the
//! ground times [`TERRAIN_EXAGGERATION`](super::TERRAIN_EXAGGERATION).

use std::cell::Cell;

/// The earth's circumference at the equator, in metres, as the map's
/// projection takes it.
const CIRCUMFERENCE: f64 = 40_075_016.686;

/// How far the grid reaches past the route's box, as a share of the box's
/// diagonal: ground that far out can stand between the eye and the line.
pub(crate) const MARGIN: f64 = 0.35;

/// The deepest zoom the grid is read at. Every terrain zoom the offline seed
/// keeps ends here (`TERRAIN_ZOOMS`), so a route inside seeded ground is
/// posed without the network.
pub(crate) const MAX_GRID_ZOOM: u8 = 12;

/// The edge of one elevation tile, in pixels.
const TILE_PIXELS: u32 = 256;

/// A height read outside the grid: below anything, so it hides nothing.
const OUTSIDE: f64 = -1e9;

/// Where a track sits on the Web Mercator plane, and the metres a unit of it
/// spans there.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Local {
    x0: f64,
    y0: f64,
    /// Metres per unit of the Mercator plane at the box's middle latitude.
    k: f64,
}

/// Web Mercator, both axes from 0 to 1, y running south.
fn mercator(lat: f64, lng: f64) -> (f64, f64) {
    let s = lat.to_radians().sin();
    (
        (lng + 180.0) / 360.0,
        0.5 - ((1.0 + s) / (1.0 - s)).ln() / (4.0 * std::f64::consts::PI),
    )
}

impl Local {
    /// The frame centred on the middle of the points' box, or none for no
    /// points.
    pub(crate) fn around(points: &[(f64, f64)]) -> Option<Self> {
        let (mut south, mut north, mut west, mut east) = (f64::MAX, f64::MIN, f64::MAX, f64::MIN);
        for &(lat, lng) in points {
            south = south.min(lat);
            north = north.max(lat);
            west = west.min(lng);
            east = east.max(lng);
        }
        if points.is_empty() {
            return None;
        }
        let (lat0, lng0) = (f64::midpoint(south, north), f64::midpoint(west, east));
        let (x0, y0) = mercator(lat0, lng0);
        Some(Self {
            x0,
            y0,
            k: CIRCUMFERENCE * lat0.to_radians().cos(),
        })
    }

    /// Metres east and north of the middle.
    pub(crate) fn en(&self, lat: f64, lng: f64) -> (f64, f64) {
        let (x, y) = mercator(lat, lng);
        ((x - self.x0) * self.k, -(y - self.y0) * self.k)
    }
}

/// Which tiles a grid reads and where its nodes sit, worked out from the
/// track alone.
#[derive(Debug, Clone)]
pub(crate) struct GridPlan {
    pub(crate) local: Local,
    pub(crate) z: u8,
    lo_e: f64,
    lo_n: f64,
    cell: f64,
    nx: usize,
    ny: usize,
    /// The first and last tile column and row the nodes read from.
    pub(crate) tiles_x: (u32, u32),
    pub(crate) tiles_y: (u32, u32),
}

impl GridPlan {
    /// The plan for a track in metres east and north of `local`'s middle.
    /// None for a track with no extent.
    pub(crate) fn for_track(local: Local, track: &[(f64, f64)]) -> Option<Self> {
        let (mut lo_e, mut lo_n, mut hi_e, mut hi_n) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for &(e, n) in track {
            lo_e = lo_e.min(e);
            lo_n = lo_n.min(n);
            hi_e = hi_e.max(e);
            hi_n = hi_n.max(n);
        }
        let margin = MARGIN * (hi_e - lo_e).hypot(hi_n - lo_n);
        if margin.is_nan() || margin <= 0.0 {
            return None;
        }
        let (lo_e, lo_n, hi_e, hi_n) = (lo_e - margin, lo_n - margin, hi_e + margin, hi_n + margin);
        let side = (hi_e - lo_e).max(hi_n - lo_n);
        let z = (local.k / side)
            .log2()
            .floor()
            .clamp(0.0, f64::from(MAX_GRID_ZOOM)) as u8;
        let tiles = f64::from(1u32 << z);
        let cell = local.k / (f64::from(TILE_PIXELS) * tiles);
        let nx = ((hi_e - lo_e) / cell).ceil() as usize + 1;
        let ny = ((hi_n - lo_n) / cell).ceil() as usize + 1;

        let size = f64::from(TILE_PIXELS) * tiles;
        let last = (1u32 << z) - 1;
        let tile_of =
            |pixel: f64| ((pixel / f64::from(TILE_PIXELS)).floor().max(0.0) as u32).min(last);
        let px = |e: f64| (local.x0 + e / local.k) * size;
        let py = |n: f64| (local.y0 - n / local.k) * size;
        let far_e = lo_e + (nx - 1) as f64 * cell;
        let far_n = lo_n + (ny - 1) as f64 * cell;
        Some(Self {
            local,
            z,
            lo_e,
            lo_n,
            cell,
            nx,
            ny,
            // Half a pixel either side: a node between two pixel centres reads both.
            tiles_x: (tile_of(px(lo_e) - 0.5), tile_of(px(far_e) + 0.5)),
            tiles_y: (tile_of(py(far_n) - 0.5), tile_of(py(lo_n) + 0.5)),
        })
    }

    /// Every tile the grid reads, row by row.
    pub(crate) fn tiles(&self) -> Vec<(u32, u32)> {
        (self.tiles_y.0..=self.tiles_y.1)
            .flat_map(|y| (self.tiles_x.0..=self.tiles_x.1).map(move |x| (x, y)))
            .collect()
    }

    /// The grid, from the heights of [`tiles`](Self::tiles) in that order,
    /// each [`TILE_PIXELS`] square, in ground metres. Each node is read
    /// bilinearly between the pixel centres around it.
    pub(crate) fn build(&self, tiles: &[Vec<f64>]) -> Option<Grid> {
        let columns = (self.tiles_x.1 - self.tiles_x.0 + 1) as usize;
        let rows = (self.tiles_y.1 - self.tiles_y.0 + 1) as usize;
        let edge = TILE_PIXELS as usize;
        if tiles.len() != columns * rows || tiles.iter().any(|t| t.len() != edge * edge) {
            return None;
        }
        let (width, height) = (columns * edge, rows * edge);
        let pixel = |c: usize, r: usize| {
            let tile = &tiles[(r / edge) * columns + c / edge];
            tile[(r % edge) * edge + c % edge]
        };
        let size = f64::from(TILE_PIXELS) * f64::from(1u32 << self.z);
        let left = f64::from(self.tiles_x.0 * TILE_PIXELS);
        let top = f64::from(self.tiles_y.0 * TILE_PIXELS);
        let exaggeration = super::TERRAIN_EXAGGERATION;
        let mut heights = Vec::with_capacity(self.nx * self.ny);
        for j in 0..self.ny {
            let n = self.lo_n + j as f64 * self.cell;
            let r = ((self.local.y0 - n / self.local.k) * size - top - 0.5)
                .clamp(0.0, height as f64 - 1.001);
            for i in 0..self.nx {
                let e = self.lo_e + i as f64 * self.cell;
                let c = ((self.local.x0 + e / self.local.k) * size - left - 0.5)
                    .clamp(0.0, width as f64 - 1.001);
                let (ci, ri) = (c as usize, r as usize);
                let (u, v) = (c - ci as f64, r - ri as f64);
                let ground = (pixel(ci, ri) * (1.0 - u) + pixel(ci + 1, ri) * u) * (1.0 - v)
                    + (pixel(ci, ri + 1) * (1.0 - u) + pixel(ci + 1, ri + 1) * u) * v;
                heights.push(ground * exaggeration);
            }
        }
        Some(Grid::from_heights(
            self.lo_e, self.lo_n, self.cell, self.nx, self.ny, heights,
        ))
    }
}

/// Ground heights in ground metres from one terrarium tile, row by row, or
/// none when the bytes are not a [`TILE_PIXELS`] square RGB image.
pub(crate) fn terrarium_heights(png_bytes: &[u8]) -> Option<Vec<f64>> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(png_bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let mut buffer = vec![0u8; reader.output_buffer_size()?];
    let frame = reader.next_frame(&mut buffer).ok()?;
    if frame.width != TILE_PIXELS || frame.height != TILE_PIXELS {
        return None;
    }
    let channels = match frame.color_type {
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        _ => return None,
    };
    Some(
        buffer[..frame.buffer_size()]
            .chunks_exact(channels)
            .map(|p| f64::from(p[0]) * 256.0 + f64::from(p[1]) + f64::from(p[2]) / 256.0 - 32_768.0)
            .collect(),
    )
}

/// Drawn heights on a square lattice, read bilinearly.
#[derive(Debug)]
pub(crate) struct Grid {
    lo_e: f64,
    lo_n: f64,
    cell: f64,
    nx: usize,
    ny: usize,
    /// Row by row from the south, `ny` rows of `nx`.
    heights: Vec<f64>,
    /// The highest drawn height: above it nothing can hide a line.
    pub(crate) top: f64,
    reads: Cell<u64>,
}

impl Grid {
    /// A grid whose node `(i, j)` sits `i` cells east and `j` cells north of
    /// `(lo_e, lo_n)` and holds `heights[j * nx + i]`.
    pub(crate) fn from_heights(
        lo_e: f64,
        lo_n: f64,
        cell: f64,
        nx: usize,
        ny: usize,
        heights: Vec<f64>,
    ) -> Self {
        assert_eq!(heights.len(), nx * ny, "one height per node");
        let top = heights.iter().copied().fold(f64::MIN, f64::max);
        Self {
            lo_e,
            lo_n,
            cell,
            nx,
            ny,
            heights,
            top,
            reads: Cell::new(0),
        }
    }

    /// The drawn height at a position, between the four nodes around it, or
    /// far below anything outside the grid.
    pub(crate) fn ground(&self, e: f64, n: f64) -> f64 {
        self.reads.set(self.reads.get() + 1);
        let c = (e - self.lo_e) / self.cell;
        let r = (n - self.lo_n) / self.cell;
        let (last_c, last_r) = ((self.nx - 1) as f64, (self.ny - 1) as f64);
        if !(c >= 0.0 && r >= 0.0 && c < last_c && r < last_r) {
            return OUTSIDE;
        }
        let (i, j) = (c as usize, r as usize);
        let (u, v) = (c - i as f64, r - j as f64);
        let at = |i: usize, j: usize| self.heights[j * self.nx + i];
        (at(i, j) * (1.0 - u) + at(i + 1, j) * u) * (1.0 - v)
            + (at(i, j + 1) * (1.0 - u) + at(i + 1, j + 1) * u) * v
    }

    /// The heights read since the grid was made.
    pub(crate) fn reads(&self) -> u64 {
        self.reads.get()
    }
}
