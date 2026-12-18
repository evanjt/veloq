// Worked examples of the tap's reach, printed from the owning function.
use super::*;

#[test]
fn docs_rules() {
    println!("RULE|tap-reach|latitude 47, zooms 11, 13, 15 and 17|{:?} m", [11u8, 13, 15, 17].map(|z| buffer_metres(47.0, z).round()));
    println!("RULE|ground-tile|one tile at zoom 17 at latitudes 0, 47 and 60|{:?} m", [0f64, 47.0, 60.0].map(|l| (metres_per_pixel(l, 17) * TILE_PX).round()));
}
