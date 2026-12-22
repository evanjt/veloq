//! A deep heatmap tile no pass has drawn, drawn when the map asks for it.
//!
//! The map reads tiles through `heatmap_tile_bytes` on the WebView
//! interceptor's thread, with no engine lock. At the deepest zooms a miss is
//! drawn there from the stored tracks whose bounds reach the tile and written
//! for the next read; a shallower miss stays a hole for the pass. Under a
//! filter every zoom is drawn on request, into memory and never into the set.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test heatmap_synthetic -- heatmap_tile_on_request::`

use std::fs;
use std::sync::{Mutex, MutexGuard};

use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::persistence::tiles::{
    KeptActivities, heatmap_tile_bytes, kept_heatmap_tile_bytes, present_kept, publish_kept,
};

/// The tiles directory the reader serves is process-wide, so these run one at
/// a time: two of them setting it at once would read each other's answer.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

fn serial() -> MutexGuard<'static, ()> {
    ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner())
}

fn engine(dir: &TempDir) -> PersistentEngine {
    PersistentEngine::new(dir.path().join("tiles.db").to_str().unwrap()).expect("engine")
}

const ON_TRACK: (f64, f64) = (45.0001, 6.005);

fn line(lat: f64, lng: f64) -> Vec<GpsPoint> {
    (0..200)
        .map(|k| GpsPoint::new(lat, lng + f64::from(k) * 0.0001))
        .collect()
}

fn tile_at((lat, lng): (f64, f64), z: u8) -> (u32, u32) {
    (
        veloqrs::heatmap::raster::lon_to_tile_x(lng, z).floor() as u32,
        veloqrs::heatmap::raster::lat_to_tile_y(lat, z).floor() as u32,
    )
}

fn tile_file(base: &std::path::Path, z: u8, x: u32, y: u32, ext: &str) -> std::path::PathBuf {
    base.join(z.to_string())
        .join(x.to_string())
        .join(format!("{y}.{ext}"))
}

fn pixels(png: &[u8]) -> Vec<u8> {
    image::load_from_memory(png)
        .expect("a PNG")
        .to_rgba8()
        .into_raw()
}

struct Library {
    _dir: TempDir,
    engine: PersistentEngine,
    /// The set a full pass drew over the same tracks.
    _drawn_by_pass: std::path::PathBuf,
    /// The set the map reads, which no pass has touched.
    served: std::path::PathBuf,
}

fn tracks() -> [(&'static str, Vec<GpsPoint>); 3] {
    [
        ("near-1", line(45.0, 6.0)),
        ("near-2", line(45.0003, 6.0)),
        ("far", line(45.4, 6.4)),
    ]
}

/// The tile as the pass draws one: every track whose walk at its zoom holds
/// it, stroked into one canvas.
fn drawn_as_the_pass_draws(z: u8, x: u32, y: u32) -> Vec<u8> {
    let placed: Vec<veloqrs::heatmap::raster::ProjectedTrack> = tracks()
        .iter()
        .map(|(_, track)| veloqrs::heatmap::raster::ProjectedTrack::new(track))
        .filter(|track| track.tiles_along(z).contains(&(x, y)))
        .collect();
    veloqrs::heatmap::raster::draw_heatmap_tile(z, x, y, &placed.iter().collect::<Vec<_>>())
        .expect("the tracks ink the tile")
}

/// Two tracks side by side and one 50 km away, a full pass over them in
/// one set, and a second set at the same format version that no pass has
/// drawn into.
fn library() -> Library {
    let dir = TempDir::new().unwrap();
    let mut engine = engine(&dir);
    for (id, track) in tracks() {
        engine
            .add_activity(id.into(), track, "Walk".into())
            .expect("stored");
    }

    let drawn_by_pass = dir.path().join("drawn-by-pass");
    fs::create_dir_all(&drawn_by_pass).unwrap();
    engine.set_heatmap_tiles_path(drawn_by_pass.to_str().unwrap().to_string());
    veloqrs::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE
        .lock()
        .unwrap()
        .take()
        .expect("a first open with activities starts a pass")
        .recv_blocking()
        .expect("the pass ran");

    let served = dir.path().join("served");
    fs::create_dir_all(&served).unwrap();
    fs::copy(
        drawn_by_pass.join("version.txt"),
        served.join("version.txt"),
    )
    .unwrap();
    engine.set_heatmap_tiles_path(served.to_str().unwrap().to_string());
    assert!(
        veloqrs::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE
            .lock()
            .unwrap()
            .take()
            .is_none(),
        "a clean set at the current version starts no pass"
    );
    Library {
        _dir: dir,
        engine,
        _drawn_by_pass: drawn_by_pass,
        served,
    }
}

#[test]
fn a_deep_tile_on_a_track_is_drawn_as_the_pass_draws_it_and_kept() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let lib = library();
    let (x, y) = tile_at(ON_TRACK, 16);
    let by_pass = drawn_as_the_pass_draws(16, x, y);

    let served = heatmap_tile_bytes(16, x, y).expect("the tile is drawn on request");

    assert_eq!(pixels(&served), pixels(&by_pass));
    assert_eq!(
        fs::read(tile_file(&lib.served, 16, x, y, "png")).ok(),
        Some(served),
        "the drawn tile is written, so the next ask reads it off disk"
    );
}

fn fully_transparent(png: &[u8]) -> bool {
    pixels(png).as_chunks::<4>().0.iter().all(|px| px[3] == 0)
}

/// Scenario: a tile with no track through it is drawn empty, by the pass or by
/// a request. Expected behaviour: the map is answered a transparent tile, so it
/// does not stretch another zoom's tile over the bare ground. A pass-zoom tile
/// nothing has drawn is still answered as missing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_tile_drawn_empty_is_answered_transparent_and_an_undrawn_pass_tile_missing() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let lib = library();
    let far = (-33.0, 151.0);

    let (x, y) = tile_at(far, 8);
    veloqrs::heatmap::raster::mark_tile_empty(&lib.served, 8, x, y).expect("marked");
    let marked = heatmap_tile_bytes(8, x, y).expect("a tile marked empty is answered");
    assert!(fully_transparent(&marked), "z8 marked empty");

    let (x, y) = tile_at(far, 16);
    let drawn = heatmap_tile_bytes(16, x, y).expect("a deep tile drawn empty is answered");
    assert!(
        fully_transparent(&drawn),
        "z16 drawn on request with no track"
    );

    let (x, y) = tile_at(far, 9);
    assert!(
        heatmap_tile_bytes(9, x, y).is_none(),
        "a pass-zoom tile with no file and no marker is missing"
    );
}

fn keeping(ids: &[&str]) -> KeptActivities {
    KeptActivities::new(ids.iter().map(|id| id.to_string()))
}

/// The tile of a library holding only `track`, as a pass draws it.
fn drawn_from_only(track: &[GpsPoint], z: u8, x: u32, y: u32) -> Vec<u8> {
    veloqrs::heatmap::raster::generate_heatmap_tile(z, x, y, &[track])
        .expect("the track inks the tile")
}

/// Scenario: two activities overlap and the filter keeps one of them.
/// Expected behaviour: the tile is the one a library holding only that
/// activity has, at a zoom the pass draws and at one drawn on request.
#[test]
fn a_filtered_tile_is_the_tile_of_a_library_holding_only_the_kept_activity() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let _lib = library();
    let [(kept, track), (_, other), _] = tracks();
    for z in [8u8, 11, 16] {
        let (x, y) = tile_at(ON_TRACK, z);
        let both =
            veloqrs::heatmap::raster::generate_heatmap_tile(z, x, y, &[&track[..], &other[..]])
                .unwrap();
        let alone = pixels(&drawn_from_only(&track, z, x, y));
        assert_ne!(alone, pixels(&both), "z{z}: the two activities overlap");

        let served = kept_heatmap_tile_bytes(z, x, y, Some(&keeping(&[kept]))).expect("drawn");

        assert_eq!(pixels(&served), alone, "z{z}");
    }
}

fn served_under(source: &str, z: u8, x: u32, y: u32) -> Vec<u8> {
    match veloqrs::basemap::lookup_tile(source, z, x, y) {
        veloqrs::basemap::TileLookup::Ready(bytes) => bytes,
        _ => panic!("{source} z{z}: no tile"),
    }
}

/// Scenario: the screen read publishes the activities its filter keeps.
/// Expected behaviour: two filters keeping the same activities share a token,
/// different sets differ, and a set that keeps every activity the heatmap
/// draws has none and holds no filter.
#[test]
fn a_kept_set_is_named_by_what_it_holds_and_keeping_everything_has_no_name() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let _lib = library();
    let ids = |names: &[&str]| names.iter().map(|id| id.to_string()).collect::<Vec<_>>();

    let first = publish_kept(ids(&["near-1"]), true).expect("a narrowed set has a token");
    let again = publish_kept(ids(&["near-1"]), true).expect("a narrowed set has a token");
    let other = publish_kept(ids(&["near-2", "near-1"]), true).expect("a narrowed set has a token");
    assert_eq!(first, again);
    assert_ne!(first, other);
    assert!(present_kept().is_some());

    assert_eq!(publish_kept(ids(&["near-1", "near-2", "far"]), true), None);
    assert!(present_kept().is_none());
}

/// Scenario: the Map tab's switch turns the filter off for the heatmap, so the
/// screen read holds the whole library's heat.
/// Expected behaviour: a read that does not carry the filter into the heatmap
/// names no token and holds no filter, so a tap under a point lists what the
/// whole heatmap shows rather than the filter's kept set.
#[test]
fn a_filter_that_does_not_reach_the_heatmap_is_neither_named_nor_held() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let _lib = library();
    let ids = |names: &[&str]| names.iter().map(|id| id.to_string()).collect::<Vec<_>>();

    publish_kept(ids(&["near-1"]), true).expect("a narrowed set has a token");
    assert!(present_kept().is_some());

    assert_eq!(publish_kept(ids(&["near-1"]), false), None);
    assert!(present_kept().is_none());
}

/// Scenario: a tile is asked under a token the map no longer holds, after a
/// slider moved on to another filter.
/// Expected behaviour: the answer is the present filter's tile, a source with
/// no token is the whole library's, and a name with a malformed token is no
/// heatmap source.
#[test]
fn a_tile_asked_under_an_old_token_is_drawn_from_the_present_filter() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let mut lib = library();
    lib.engine
        .set_heatmap_tiles_path(lib.served.to_str().unwrap().to_string());
    let [(_, first), (_, second), _] = tracks();
    let (z, (x, y)) = (16u8, tile_at(ON_TRACK, 16));
    let old = publish_kept(vec!["near-1".to_string()], true).expect("token");
    let present = publish_kept(vec!["near-2".to_string()], true).expect("token");
    assert_ne!(old, present);

    let under_old = served_under(&format!("heatmap-light-{old}"), z, x, y);

    let base = veloqrs::heatmap::raster::HeatmapBase::Light;
    let only_second =
        veloqrs::heatmap::raster::tile_for_base(&drawn_from_only(&second, z, x, y), base);
    let only_first =
        veloqrs::heatmap::raster::tile_for_base(&drawn_from_only(&first, z, x, y), base);
    assert_eq!(Some(under_old.clone()), only_second);
    assert_ne!(only_first, only_second);
    let whole = served_under("heatmap-light", z, x, y);
    assert_ne!(whole, under_old);
    assert!(matches!(
        veloqrs::basemap::lookup_tile("heatmap-light-zz", z, x, y),
        veloqrs::basemap::TileLookup::Refused(404)
    ));
    publish_kept(vec!["near-1".into(), "near-2".into(), "far".into()], true);
}
