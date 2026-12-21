//! One tile source that answers each tile from whichever provider covers it.
//!
//! The satellite style asks for imagery through two sources: the page names
//! one `z/x/y` and Rust decides which regional provider holds that tile. A
//! provider is a source of its own with its own template, memory cache and
//! refused ground, so a composite keeps no tiles itself. It only orders the
//! providers a tile may come from.
//!
//! A provider holds a tile when the tile's ground overlaps one of its boxes
//! and its zoom range includes the tile's zoom. A provider with no box holds
//! every position, which makes it the fallback. Candidates come back in the
//! order the page listed the members, so the page decides which provider
//! draws on top where two overlap.

use crate::poison::Recover;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

/// A geographic rectangle in degrees.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
pub struct GeoBox {
    pub west: f64,
    pub south: f64,
    pub east: f64,
    pub north: f64,
}

/// A body a provider answers, byte for byte, on ground it holds no imagery for.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct BlankTile {
    /// The body's length in bytes. A digest is computed only for a body of a
    /// declared length.
    pub length: u32,
    /// The body's SHA-256 as 64 lowercase hex digits.
    pub sha256: String,
}

/// One provider a composite may answer from.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct CompositeMember {
    /// The provider's own source name, which has a template registered.
    pub source: String,
    /// The shallowest tile zoom the provider is asked for.
    pub min_zoom: u8,
    /// The deepest tile zoom the provider serves.
    pub max_zoom: u8,
    /// The ground the provider covers. Empty means everywhere.
    pub boxes: Vec<GeoBox>,
    /// The bodies the provider answers where it has no imagery. A 200 with one
    /// of these bodies is no tile.
    pub blank_tiles: Vec<BlankTile>,
}

static COMPOSITES: LazyLock<Mutex<HashMap<String, Vec<CompositeMember>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// The blank bodies each provider source declares, by source name.
static BLANKS: LazyLock<Mutex<HashMap<String, Vec<BlankTile>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Whether `body` is one of the blank bodies `source` declares.
pub(crate) fn is_blank(source: &str, body: &[u8]) -> bool {
    let blanks = BLANKS.lock_recover();
    let Some(declared) = blanks.get(source) else {
        return false;
    };
    let mut digest = None;
    declared.iter().any(|blank| {
        if usize::try_from(blank.length) != Ok(body.len()) {
            return false;
        }
        let hex = digest.get_or_insert_with(|| hex_of(&crate::remote::digest::sha256(&[body])));
        hex.eq_ignore_ascii_case(&blank.sha256)
    })
}

fn hex_of(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::with_capacity(64), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

/// Record the providers one composite source chooses among, in priority order.
pub(crate) fn set(name: String, members: Vec<CompositeMember>) {
    {
        let mut blanks = BLANKS.lock_recover();
        for member in &members {
            blanks.insert(member.source.clone(), member.blank_tiles.clone());
        }
    }
    COMPOSITES.lock_recover().insert(name, members);
}

/// The members of a composite that hold every position, or `None` when `name`
/// is not a composite.
pub(crate) fn everywhere_of(name: &str) -> Option<Vec<String>> {
    let composites = COMPOSITES.lock_recover();
    composites.get(name).map(|members| {
        members
            .iter()
            .filter(|m| m.boxes.is_empty())
            .map(|m| m.source.clone())
            .collect()
    })
}

/// The providers of a composite that hold this tile, in priority order, or
/// `None` when `name` is not a composite.
pub(crate) fn candidates_of(name: &str, z: u8, x: u32, y: u32) -> Option<Vec<String>> {
    let composites = COMPOSITES.lock_recover();
    composites
        .get(name)
        .map(|members| candidates(members, z, x, y))
}

/// The members that hold this tile, in the order given.
pub fn candidates(members: &[CompositeMember], z: u8, x: u32, y: u32) -> Vec<String> {
    let tile = tile_box(z, x, y);
    members
        .iter()
        .filter(|m| z >= m.min_zoom && z <= m.max_zoom)
        .filter(|m| m.boxes.is_empty() || m.boxes.iter().any(|b| overlaps(b, &tile)))
        .map(|m| m.source.clone())
        .collect()
}

/// The composite whose regional members say where sharp imagery exists. Its
/// box-less member is the global layer, which answers everywhere and loses
/// detail past tile zoom 14.
const SATELLITE_COMPOSITE: &str = "satellite-global";

/// Whether any regional member has a box sharing ground with `bounds`. A
/// member with no box is the global layer and does not count.
pub fn imagery_sharp(bounds: &GeoBox, members: &[CompositeMember]) -> bool {
    members
        .iter()
        .any(|m| m.boxes.iter().any(|b| overlaps(b, bounds)))
}

/// [`imagery_sharp`] against the members of the composite `name`, or `None`
/// while that composite is not registered.
fn regional_imagery_covers_in(name: &str, bounds: &GeoBox) -> Option<bool> {
    COMPOSITES
        .lock_recover()
        .get(name)
        .map(|members| imagery_sharp(bounds, members))
}

/// Whether a regional orthophoto covers `bounds`, or `None` while the
/// satellite composite is not registered.
pub(crate) fn regional_imagery_covers(bounds: &GeoBox) -> Option<bool> {
    regional_imagery_covers_in(SATELLITE_COMPOSITE, bounds)
}

/// Half the side, in degrees, of the box a single point is widened to, because
/// rectangles that only touch share no ground and a point has no extent.
const POINT_HALF_SIDE: f64 = 1e-6;

/// Whether a regional orthophoto covers the point, or `None` while the
/// satellite composite is not registered.
pub(crate) fn regional_imagery_covers_point(lng: f64, lat: f64) -> Option<bool> {
    regional_imagery_covers(&point_box(lng, lat))
}

fn point_box(lng: f64, lat: f64) -> GeoBox {
    GeoBox {
        west: lng - POINT_HALF_SIDE,
        south: lat - POINT_HALF_SIDE,
        east: lng + POINT_HALF_SIDE,
        north: lat + POINT_HALF_SIDE,
    }
}

/// The edges of a web-mercator tile in EPSG:3857 metres, as
/// `[west, south, east, north]`, on the standard 256-pixel grid.
pub(crate) fn tile_bounds_metres(z: u8, x: u32, y: u32) -> [f64; 4] {
    /// Half the width of the projected world: pi times the earth's radius.
    const HALF_WORLD: f64 = std::f64::consts::PI * 6_378_137.0;
    let size = 2.0 * HALF_WORLD / f64::from(1u32 << z.min(31));
    let west = f64::from(x) * size - HALF_WORLD;
    let north = HALF_WORLD - f64::from(y) * size;
    [west, north - size, west + size, north]
}

/// The ground a web-mercator tile covers.
fn tile_box(z: u8, x: u32, y: u32) -> GeoBox {
    let n = f64::from(1u32 << z.min(31));
    let lng = |x: f64| x / n * 360.0 - 180.0;
    let lat = |y: f64| {
        (std::f64::consts::PI * (1.0 - 2.0 * y / n))
            .sinh()
            .atan()
            .to_degrees()
    };
    GeoBox {
        west: lng(f64::from(x)),
        east: lng(f64::from(x) + 1.0),
        north: lat(f64::from(y)),
        south: lat(f64::from(y) + 1.0),
    }
}

/// Whether two rectangles share ground. Rectangles that only touch do not.
fn overlaps(a: &GeoBox, b: &GeoBox) -> bool {
    a.west < b.east && b.west < a.east && a.south < b.north && b.south < a.north
}
