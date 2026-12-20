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
    KeptActivities, heatmap_tile_bytes, kept_heat_bytes, kept_heatmap_tile_bytes, present_kept,
    publish_kept, set_kept_heat_caps, take_on_request_counts,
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
const OFF_EVERY_TRACK: (f64, f64) = (45.2, 6.2);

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
    drawn_by_pass: std::path::PathBuf,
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
        drawn_by_pass,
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_deep_tile_off_every_track_reads_as_nothing_and_is_marked_empty() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let lib = library();
    let (x, y) = tile_at(OFF_EVERY_TRACK, 16);

    assert!(heatmap_tile_bytes(16, x, y).is_none());
    assert!(
        tile_file(&lib.served, 16, x, y, "empty").exists(),
        "an empty tile is recorded, so the pass and the next ask skip it"
    );
    assert!(!tile_file(&lib.served, 16, x, y, "png").exists());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn with_the_heatmap_off_a_deep_tile_is_neither_drawn_nor_written() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let mut lib = library();
    let (x, y) = tile_at(ON_TRACK, 16);
    lib.engine.clear_heatmap_tiles_path();

    assert!(heatmap_tile_bytes(16, x, y).is_none());
    assert!(!tile_file(&lib.served, 16, x, y, "png").exists());
    assert!(!tile_file(&lib.served, 16, x, y, "empty").exists());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_missing_tile_below_the_deep_zooms_is_left_to_the_pass() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let lib = library();
    let (x, y) = tile_at(ON_TRACK, 10);
    assert!(
        tile_file(&lib.drawn_by_pass, 10, x, y, "png").exists(),
        "the pass draws this tile"
    );

    assert!(heatmap_tile_bytes(10, x, y).is_none());
    assert!(!tile_file(&lib.served, 10, x, y, "png").exists());
    assert!(!tile_file(&lib.served, 10, x, y, "empty").exists());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_deep_zoom_is_drawn_on_request() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let _lib = library();
    for z in [15u8, 17] {
        let (x, y) = tile_at(ON_TRACK, z);
        let by_pass = drawn_as_the_pass_draws(z, x, y);
        let served = heatmap_tile_bytes(z, x, y).expect("drawn on request");
        assert_eq!(pixels(&served), pixels(&by_pass), "z{z}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn only_the_tracks_whose_bounds_reach_the_tile_are_read() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let _lib = library();
    let (x, y) = tile_at(ON_TRACK, 16);
    take_on_request_counts();

    heatmap_tile_bytes(16, x, y).expect("drawn on request");

    let counts = take_on_request_counts();
    assert_eq!(counts.draws, 1);
    assert_eq!(
        counts.tracks_loaded, 2,
        "the two tracks under the tile are read, the one 50 km away is not"
    );

    heatmap_tile_bytes(16, x, y).expect("read off disk");
    assert_eq!(
        take_on_request_counts().draws,
        0,
        "a tile drawn once is read, not drawn again"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_asks_for_one_tile_draw_it_once() {
    use std::time::{Duration, Instant};
    use veloqrs::persistence::tiles::hold_next_tile_draw;
    let _serial_state = super::serial_state();
    let _serial = serial();
    let _lib = library();
    let (x, y) = tile_at(ON_TRACK, 16);
    take_on_request_counts();

    let hold = hold_next_tile_draw();
    let first = std::thread::spawn(move || heatmap_tile_bytes(16, x, y));
    hold.wait_until_reached();
    let second = std::thread::spawn(move || heatmap_tile_bytes(16, x, y));
    let deadline = Instant::now() + Duration::from_secs(10);
    let (mut misses, mut draws) = (0, 0);
    while misses < 2 {
        assert!(Instant::now() < deadline, "the second ask never arrived");
        std::thread::sleep(Duration::from_millis(5));
        let counts = take_on_request_counts();
        misses += counts.misses;
        draws += counts.draws;
    }
    hold.release();

    let first = first.join().unwrap().expect("drawn");
    let second = second.join().unwrap().expect("drawn");
    draws += take_on_request_counts().draws;
    assert_eq!(first, second);
    assert_eq!(
        draws, 1,
        "the second ask waits for the first draw and reads it"
    );
}

/// The bytes the deep zooms hold on disk: each file's allocated blocks, or
/// its length where the file system reports none for a small file.
fn deep_bytes_on_disk(base: &std::path::Path) -> u64 {
    use std::os::unix::fs::MetadataExt;
    let mut total = 0;
    for z in 15u8..=17 {
        let Ok(columns) = fs::read_dir(base.join(z.to_string())) else {
            continue;
        };
        for column in columns.flatten() {
            for row in fs::read_dir(column.path()).unwrap().flatten() {
                let meta = row.metadata().unwrap();
                total += (meta.blocks() * 512).max(meta.len());
            }
        }
    }
    total
}

/// Puts the production budget back however the test ends.
struct DeepTileBudget;

impl DeepTileBudget {
    fn set(bytes: u64) -> Self {
        veloqrs::persistence::tiles::set_deep_tile_budget(Some(bytes));
        DeepTileBudget
    }
}

impl Drop for DeepTileBudget {
    fn drop(&mut self) {
        veloqrs::persistence::tiles::set_deep_tile_budget(None);
    }
}

/// Every deep tile the tracks put ink in, in a fixed order.
fn deep_tiles_with_heat() -> Vec<(u8, u32, u32)> {
    let mut tiles: Vec<(u8, u32, u32)> = tracks()
        .iter()
        .flat_map(|(_, track)| {
            let placed = veloqrs::heatmap::raster::ProjectedTrack::new(track);
            (15u8..=17)
                .flat_map(|z| {
                    placed
                        .tiles_along(z)
                        .into_iter()
                        .map(move |(x, y)| (z, x, y))
                })
                .collect::<Vec<_>>()
        })
        .collect();
    tiles.sort_unstable();
    tiles.dedup();
    tiles
}

fn held(base: &std::path::Path, (z, x, y): (u8, u32, u32)) -> bool {
    tile_file(base, z, x, y, "png").exists() || tile_file(base, z, x, y, "empty").exists()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_deep_tiles_held_stay_under_the_budget_with_the_least_recently_read_removed() {
    const BUDGET: u64 = 64 * 1024;
    let _serial_state = super::serial_state();
    let _serial = serial();
    let mut lib = library();
    let _budget = DeepTileBudget::set(BUDGET);
    let deep = deep_tiles_with_heat();
    let (oldest, kept_by_reading) = (deep[0], deep[1]);

    let first = heatmap_tile_bytes(oldest.0, oldest.1, oldest.2);
    heatmap_tile_bytes(kept_by_reading.0, kept_by_reading.1, kept_by_reading.2);
    for &(z, x, y) in &deep[2..] {
        heatmap_tile_bytes(z, x, y);
        assert!(
            deep_bytes_on_disk(&lib.served) <= BUDGET,
            "z{z}/{x}/{y} took the deep tiles past the budget: {} bytes",
            deep_bytes_on_disk(&lib.served)
        );
        assert!(held(&lib.served, (z, x, y)), "the tile just served is kept");
        assert!(
            held(&lib.served, kept_by_reading),
            "a tile read after every draw is never the least recently read"
        );
        heatmap_tile_bytes(kept_by_reading.0, kept_by_reading.1, kept_by_reading.2);
    }
    assert!(
        !held(&lib.served, oldest),
        "the tile read longest ago is the first to go"
    );

    let again = heatmap_tile_bytes(oldest.0, oldest.1, oldest.2);
    assert_eq!(
        again.as_deref().map(pixels),
        first.as_deref().map(pixels),
        "an evicted tile is drawn again as it was"
    );
    assert!(deep_bytes_on_disk(&lib.served) <= BUDGET);

    // Opened again, the index is seeded from the tiles on disk, so a smaller
    // budget is enforced on the first draw after it.
    const SMALLER: u64 = 32 * 1024;
    let _smaller = DeepTileBudget::set(SMALLER);
    lib.engine
        .set_heatmap_tiles_path(lib.served.to_str().unwrap().to_string());
    let missing = *deep
        .iter()
        .find(|&&tile| !held(&lib.served, tile))
        .expect("the budget removed some tile");
    heatmap_tile_bytes(missing.0, missing.1, missing.2);
    assert!(held(&lib.served, missing));
    assert!(
        deep_bytes_on_disk(&lib.served) <= SMALLER,
        "the tiles held before the restart count against the budget: {} bytes",
        deep_bytes_on_disk(&lib.served)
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

/// The fifteen tiles a phone shows round a point, three across and five down.
fn view_round(point: (f64, f64), z: u8) -> Vec<(u32, u32)> {
    let (x, y) = tile_at(point, z);
    (0..15).map(|i| (x - 1 + i % 3, y - 2 + i / 3)).collect()
}

fn files_under(base: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut files = Vec::new();
    for entry in fs::read_dir(base).unwrap().flatten() {
        if entry.path().is_dir() {
            files.extend(files_under(&entry.path()));
        } else {
            files.push(entry.path());
        }
    }
    files.sort();
    files
}

/// Puts the production caps back however the test ends.
struct KeptHeatCaps;

impl KeptHeatCaps {
    fn set(tiles: usize, tracks: usize) -> Self {
        set_kept_heat_caps(Some((tiles, tracks)));
        KeptHeatCaps
    }
}

impl Drop for KeptHeatCaps {
    fn drop(&mut self) {
        set_kept_heat_caps(None);
    }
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_tiles_of_a_filtered_view_read_each_track_once() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let _lib = library();
    let kept = keeping(&["near-1", "near-2"]);
    let view = view_round(ON_TRACK, 14);
    take_on_request_counts();

    std::thread::scope(|scope| {
        for &(x, y) in &view {
            let kept = &kept;
            scope.spawn(move || kept_heatmap_tile_bytes(14, x, y, Some(kept)).expect("drawn"));
        }
    });
    let counts = take_on_request_counts();
    assert_eq!(counts.draws, 15);
    assert_eq!(counts.tracks_loaded, 2, "each kept track is read once");

    for &(x, y) in &view {
        kept_heatmap_tile_bytes(14, x, y, Some(&kept)).expect("held");
    }
    assert_eq!(take_on_request_counts().draws, 0, "a held tile is served");

    let (x, y) = tile_at(ON_TRACK, 14);
    kept_heatmap_tile_bytes(14, x, y, Some(&keeping(&["near-2"]))).expect("drawn");
    let counts = take_on_request_counts();
    assert_eq!(
        (counts.draws, counts.tracks_loaded),
        (1, 0),
        "another filter draws its own tile from the tracks already held"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn filtered_tiles_and_their_tracks_stay_under_their_caps() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let _lib = library();
    let kept = keeping(&["near-1", "near-2"]);
    let view = view_round(ON_TRACK, 16);
    let ask = |(x, y): (u32, u32)| kept_heatmap_tile_bytes(16, x, y, Some(&kept)).expect("drawn");
    let first = ask(view[6]);
    let (one_tile, two_tracks) = kept_heat_bytes();
    assert!(one_tile > 0 && two_tracks > 0);

    // Room for every tile of the view and for one track of the two.
    let track_cap = two_tracks * 3 / 4;
    let caps = KeptHeatCaps::set(usize::MAX, track_cap);
    let (x, y) = tile_at(ON_TRACK, 15);
    take_on_request_counts();
    kept_heatmap_tile_bytes(15, x, y, Some(&kept)).expect("drawn");
    assert!(kept_heat_bytes().1 <= track_cap);
    kept_heatmap_tile_bytes(15, x, y - 1, Some(&kept)).expect("drawn");
    assert_eq!(
        take_on_request_counts().tracks_loaded,
        3,
        "the track that fits is read once, the one that does not for each tile"
    );
    drop(caps);

    let cap = one_tile * 3;
    let _caps = KeptHeatCaps::set(cap, usize::MAX);
    for &tile in &view {
        ask(tile);
        assert!(kept_heat_bytes().0 <= cap, "{:?}", kept_heat_bytes());
    }
    take_on_request_counts();
    ask(view[14]);
    assert_eq!(take_on_request_counts().draws, 0, "the newest tile is held");
    assert_eq!(ask(view[6]), first, "an evicted tile is drawn as it was");
    assert_eq!(take_on_request_counts().draws, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_changed_track_is_drawn_again_under_the_filter() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let mut lib = library();
    let kept = keeping(&["near-1"]);
    let (x, y) = tile_at(ON_TRACK, 16);
    let before = kept_heatmap_tile_bytes(16, x, y, Some(&kept)).expect("drawn");

    let moved = line(45.0002, 6.0);
    lib.engine
        .add_activity("near-1".into(), moved.clone(), "Walk".into())
        .expect("stored");

    assert_eq!(
        kept_heat_bytes(),
        (0, 0),
        "nothing of the old track is held"
    );
    let after = kept_heatmap_tile_bytes(16, x, y, Some(&kept)).expect("drawn again");
    assert_ne!(pixels(&after), pixels(&before));
    assert_eq!(pixels(&after), pixels(&drawn_from_only(&moved, 16, x, y)));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_hidden_activity_the_filter_keeps_stays_off_the_heatmap() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let mut lib = library();
    let kept = keeping(&["near-1", "near-2"]);
    let (x, y) = tile_at(ON_TRACK, 11);
    lib.engine.set_heatmap_hidden("near-2", true).unwrap();

    let served = kept_heatmap_tile_bytes(11, x, y, Some(&kept)).expect("drawn");

    let [(_, track), ..] = tracks();
    assert_eq!(pixels(&served), pixels(&drawn_from_only(&track, 11, x, y)));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_filtered_tile_with_nothing_kept_in_it_is_transparent() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let lib = library();
    let (x, y) = tile_at(ON_TRACK, 16);
    let before = files_under(&lib.served);

    for kept in [keeping(&["far"]), keeping(&[])] {
        for _ in 0..2 {
            let served = kept_heatmap_tile_bytes(16, x, y, Some(&kept)).expect("a tile");
            for base in veloqrs::heatmap::raster::HeatmapBase::ALL {
                let painted = veloqrs::heatmap::raster::tile_for_base(&served, base).unwrap();
                assert!(pixels(&painted).chunks(4).all(|rgba| rgba[3] == 0));
            }
        }
    }
    kept_heatmap_tile_bytes(16, x, y, Some(&keeping(&["near-1"]))).expect("drawn");

    assert_eq!(
        files_under(&lib.served),
        before,
        "no filtered tile is kept on disk"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_filter_that_leaves_nothing_out_serves_the_stored_set() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let mut lib = library();
    let everything = keeping(&["near-1", "near-2", "far", "not in the library"]);
    let (x, y) = tile_at(ON_TRACK, 10);
    assert!(kept_heatmap_tile_bytes(10, x, y, None).is_none());
    assert!(kept_heatmap_tile_bytes(10, x, y, Some(&everything)).is_none());

    let (x, y) = tile_at(ON_TRACK, 16);
    let served = kept_heatmap_tile_bytes(16, x, y, Some(&everything)).expect("drawn");
    assert_eq!(
        fs::read(tile_file(&lib.served, 16, x, y, "png")).ok(),
        Some(served)
    );
    assert_eq!(kept_heat_bytes(), (0, 0));

    lib.engine.clear_heatmap_tiles_path();
    let some = keeping(&["near-1"]);
    assert!(
        kept_heatmap_tile_bytes(16, x, y, Some(&some)).is_none(),
        "with the heatmap off a filter draws nothing"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_filter_is_named_by_the_activities_it_keeps() {
    assert_eq!(
        keeping(&["near-1", "far"]).token(),
        keeping(&["far", "near-1", "far"]).token()
    );
    assert_ne!(keeping(&["ab", "c"]).token(), keeping(&["a", "bc"]).token());
    assert_ne!(keeping(&[]).token(), keeping(&["far"]).token());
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

    let first = publish_kept(ids(&["near-1"])).expect("a narrowed set has a token");
    let again = publish_kept(ids(&["near-1"])).expect("a narrowed set has a token");
    let other = publish_kept(ids(&["near-2", "near-1"])).expect("a narrowed set has a token");
    assert_eq!(first, again);
    assert_ne!(first, other);
    assert!(present_kept().is_some());

    assert_eq!(publish_kept(ids(&["near-1", "near-2", "far"])), None);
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
    let old = publish_kept(vec!["near-1".to_string()]).expect("token");
    let present = publish_kept(vec!["near-2".to_string()]).expect("token");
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
    publish_kept(vec!["near-1".into(), "near-2".into(), "far".into()]);
}
