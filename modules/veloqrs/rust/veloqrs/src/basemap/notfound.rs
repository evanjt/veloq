//! What a tile host has already said it has not got.
//!
//! Every regional satellite source is a rectangle over a country whose shape is
//! not a rectangle, so a viewport near a border asks one of them for ground it
//! does not serve and gets a 404 per tile. Nothing remembered that, so a pan
//! back over the same ground paid for it again, and a zoom in paid four times
//! over: one minute over the Valais cost 247 requests that could never have
//! returned a tile.
//!
//! A 404 is remembered per tile and read for that tile and everything under it.
//! Under, not over: a source with no imagery at a tile has none at any of its
//! children, while the parent covers ground the refusal said nothing about.
//! Only 404 is remembered. A 5xx or a timeout is the host having a bad minute
//! and must be asked again.

use crate::poison::Recover;
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};

/// How many refusals one source keeps. Reached only by panning a border for a
/// long time, and a 404 is cheap enough that forgetting the rest is better than
/// growing without bound. Full means stop adding rather than clear: what is
/// already there is what the map has been asking for.
const PER_SOURCE_CAP: usize = 4096;

/// A tile's `(z, x, y)`.
type TileKey = (u8, u32, u32);

static REFUSED: LazyLock<Mutex<HashMap<String, HashSet<TileKey>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Remember that this source's host answered 404 for this tile.
pub(crate) fn remember_refused(source: &str, z: u8, x: u32, y: u32) {
    let mut refused = REFUSED.lock_recover();
    let tiles = refused.entry(source.to_string()).or_default();
    if tiles.len() < PER_SOURCE_CAP {
        tiles.insert((z, x, y));
    }
}

/// Whether this tile, or any tile it sits under, has already been refused.
pub(crate) fn is_refused(source: &str, z: u8, x: u32, y: u32) -> bool {
    let refused = REFUSED.lock_recover();
    let Some(tiles) = refused.get(source) else {
        return false;
    };
    (0..=z).any(|up| {
        let shift = z - up;
        tiles.contains(&(up, x >> shift, y >> shift))
    })
}
