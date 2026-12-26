//! What redraws the heatmap after something deletes part of it.
//!
//! A sweep deletes the tiles an added, changed or removed activity reached and
//! marks the set dirty. Only a deep tile is drawn on demand, so a deleted tile
//! the pass draws answers 404 until a pass redraws it. These pin who starts that pass and
//! which tiles the sweep is allowed to take.
//!
//! The pass slot, the handle slot, the sweep registry and the global engine
//! are all process-wide, so every test here takes `serial_global_state`.

use super::*;
use crate::atomic_file::sweep_probe::{await_sweep, plant_stale_temp, walked_on};
use crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE;
use crate::persistence::with_persistent_engine;
use crate::poison::Recover;
use crate::test_globals::{init_global_engine, serial_global_state};
use std::time::{Duration, Instant};

fn sweeps_running() -> bool {
    !crate::persistence::TILE_SWEEPS.lock_recover().is_empty()
}

fn wait_for_sweeps() {
    let deadline = Instant::now() + Duration::from_secs(60);
    while sweeps_running() {
        assert!(Instant::now() < deadline, "a tile sweep never ended");
        std::thread::sleep(Duration::from_millis(2));
    }
}

/// Wait out every sweep and every pass, including the ones they start, and
/// answer how many passes ran.
fn settle() -> usize {
    let deadline = Instant::now() + Duration::from_secs(120);
    let mut passes = 0;
    loop {
        assert!(Instant::now() < deadline, "the heatmap work never settled");
        if sweeps_running() {
            std::thread::sleep(Duration::from_millis(2));
            continue;
        }
        let parked = TILE_GENERATION_HANDLE.lock_recover().take();
        if let Some(handle) = parked {
            handle.recv_blocking();
            passes += 1;
            continue;
        }
        if tile_pass_slot().is_some() || tile_pass_retry().is_some() {
            std::thread::sleep(Duration::from_millis(2));
            continue;
        }
        return passes;
    }
}

/// A straight line of points from one corner to another.
fn line(from: (f64, f64), to: (f64, f64), points: u32) -> Vec<GpsPoint> {
    (0..=points)
        .map(|i| {
            let t = f64::from(i) / f64::from(points);
            GpsPoint::new(from.0 + (to.0 - from.0) * t, from.1 + (to.1 - from.1) * t)
        })
        .collect()
}

fn tile_at(lat: f64, lon: f64, z: u8) -> (u8, u32, u32) {
    (
        z,
        crate::heatmap::raster::lon_to_tile_x(lon, z).floor() as u32,
        crate::heatmap::raster::lat_to_tile_y(lat, z).floor() as u32,
    )
}

fn png(base: &Path, (z, x, y): (u8, u32, u32)) -> PathBuf {
    base.join(z.to_string())
        .join(x.to_string())
        .join(format!("{y}.png"))
}

fn store_through_the_ffi(id: &str, track: &[GpsPoint]) {
    let coords: Vec<f64> = track
        .iter()
        .flat_map(|p| [p.latitude, p.longitude])
        .collect();
    crate::objects::activities::ActivityManager::new()
        .add(
            vec![id.to_string()],
            coords,
            vec![0],
            vec!["Ride".into()],
            vec![],
        )
        .expect("the batch is stored");
}

fn set_tiles_path(tiles: &Path) {
    with_persistent_engine(|e| e.set_heatmap_tiles_path(tiles.to_string_lossy().into_owned()))
        .expect("engine");
}

fn turn_the_heatmap_off() {
    with_persistent_engine(|e| e.clear_heatmap_tiles_path());
}

/// Two rides a few kilometres apart in Sion: the same tile at every low zoom,
/// different tiles at street level.
fn sion_east() -> Vec<GpsPoint> {
    line((46.23, 7.35), (46.23, 7.40), 60)
}

fn sion_west() -> Vec<GpsPoint> {
    line((46.25, 7.30), (46.25, 7.33), 40)
}

/// Scenario: the athlete deletes a duplicate ride. The removal sweeps its box
/// at every zoom, which at low zoom is the tile the rest of the library is
/// drawn in, and the store that would have started a pass never happens.
///
/// Expected behaviour: the sweep's end starts a pass, and the ground the other
/// ride still covers is drawn again.
#[test]
fn removing_an_activity_redraws_the_ground_its_sweep_took() {
    let _serial = serial_global_state();
    // A pass another test left parked is not this test's to count.
    settle();
    let tmp = init_global_engine("removal-redraw.db");
    let tiles = tmp.path().join("tiles");
    with_persistent_engine(|e| {
        e.add_activity("east".into(), sion_east(), "Ride".into())
            .expect("east stored");
        e.add_activity("west".into(), sion_west(), "Ride".into())
            .expect("west stored");
    })
    .expect("engine");
    set_tiles_path(&tiles);
    assert!(settle() > 0, "the stale set drew no first pass");
    let shared = tile_at(46.25, 7.31, 5);
    assert!(
        png(&tiles, shared).exists(),
        "the first pass drew no z5 tile"
    );

    crate::objects::activities::ActivityManager::new()
        .remove("east".into())
        .expect("east removed");
    let passes = settle();

    turn_the_heatmap_off();
    assert!(passes > 0, "the removal sweep started no pass");
    assert!(
        png(&tiles, shared).exists(),
        "the z5 tile the west ride still covers stayed deleted"
    );
}

/// Scenario: a plain file sits where one zoom's directory should be, so the
/// pass cannot save that zoom's tile.
///
/// Expected behaviour: the set stays dirty after the pass, and the next pass,
/// with the file gone, draws the tile and clears the mark.
#[test]
fn a_pass_that_could_not_save_a_tile_leaves_the_set_dirty_until_it_is_drawn() {
    let _serial = serial_global_state();
    settle();
    let tmp = init_global_engine("unsaved-tile.db");
    let tiles = tmp.path().join("tiles");
    with_persistent_engine(|e| {
        e.add_activity("east".into(), sion_east(), "Ride".into())
            .expect("east stored");
    })
    .expect("engine");
    std::fs::create_dir_all(&tiles).expect("tiles dir");
    std::fs::write(tiles.join("version.txt"), TILE_FORMAT_VERSION).expect("version");
    let tile = tile_at(46.23, 7.35, 5);
    let in_the_way = tiles.join(tile.0.to_string());
    std::fs::write(&in_the_way, b"not a directory").expect("blocker");
    write_dirty_marker(&tiles);

    set_tiles_path(&tiles);
    settle();
    let kept_dirty = tiles.join(DIRTY_MARKER).exists();
    std::fs::remove_file(&in_the_way).expect("blocker removed");
    set_tiles_path(&tiles);
    settle();
    turn_the_heatmap_off();

    assert!(kept_dirty, "a pass that lost a tile cleared the dirty mark");
    assert!(png(&tiles, tile).exists(), "the next pass did not draw it");
    assert!(!tiles.join(DIRTY_MARKER).exists());
}

/// Scenario: a power loss left a drawn pass-zoom tile with no bytes.
///
/// Expected behaviour: it is not served as a blank tile, and the next pass
/// draws it again.
#[test]
fn a_pass_zoom_tile_left_empty_is_not_served_and_is_drawn_by_the_next_pass() {
    let _serial = serial_global_state();
    settle();
    let tmp = init_global_engine("empty-tile.db");
    let tiles = tmp.path().join("tiles");
    with_persistent_engine(|e| {
        e.add_activity("east".into(), sion_east(), "Ride".into())
            .expect("east stored");
    })
    .expect("engine");
    set_tiles_path(&tiles);
    settle();
    let tile = tile_at(46.23, 7.35, 5);
    assert!(png(&tiles, tile).exists(), "the first pass drew no tile");
    std::fs::write(png(&tiles, tile), []).expect("emptied");

    let served = heatmap_tile_bytes(tile.0, tile.1, tile.2);
    set_tiles_path(&tiles);
    settle();
    turn_the_heatmap_off();

    assert_eq!(served, None, "an empty tile was served as drawn");
    let redrawn = std::fs::read(png(&tiles, tile)).expect("tile");
    assert!(!redrawn.is_empty(), "the next pass did not draw it again");
}

/// An L: east along 46.20 from 7.30 to 7.40, then north along 7.40 to 46.30.
/// Its box is a square whose north-west quarter it never goes near.
fn l_ride() -> Vec<GpsPoint> {
    let mut track = line((46.20, 7.30), (46.20, 7.40), 80);
    track.extend(line((46.20, 7.40), (46.30, 7.40), 80).into_iter().skip(1));
    track
}

/// Scenario: a ride is re-uploaded with a GPS fix that removes a spike. The
/// sweep covered only the new bounds, so the spike's heat outside them was
/// never deleted and stayed on the map.
///
/// Expected behaviour: a changed track sweeps the ground of its old track as
/// well as its new one.
#[test]
fn a_changed_track_sweeps_the_ground_it_no_longer_covers() {
    let _serial = serial_global_state();
    let tmp = tempfile::TempDir::new().expect("tempdir");
    let tiles = tmp.path().join("tiles");
    let mut engine =
        PersistentEngine::new(tmp.path().join("spike.db").to_str().unwrap()).expect("engine");
    engine.set_heatmap_tiles_path(tiles.to_string_lossy().into_owned());
    let mut spiked = l_ride();
    spiked.extend(line((46.30, 7.40), (46.25, 7.50), 40).into_iter().skip(1));
    engine
        .add_activity("loop".into(), spiked, "Ride".into())
        .expect("stored with the spike");
    wait_for_sweeps();
    let spike = tile_at(46.26, 7.48, 14);
    crate::heatmap::raster::save_tile(&tiles, spike.0, spike.1, spike.2, b"spike heat")
        .expect("tile");

    let mutated = engine
        .add_activity("loop".into(), l_ride(), "Ride".into())
        .expect("stored without the spike");
    wait_for_sweeps();

    assert_eq!(mutated, vec!["loop".to_string()], "the fix is a mutation");
    assert!(
        !png(&tiles, spike).exists(),
        "the spike's heat outside the new track was left on the map"
    );
}

fn crossing() -> Vec<GpsPoint> {
    line((46.225, 7.371), (46.235, 7.371), 40)
}

/// The pixels of a tile as the pass draws it from `rides` alone.
fn drawn_from(rides: &[&[GpsPoint]], (z, x, y): (u8, u32, u32)) -> Vec<u8> {
    let placed: Vec<crate::heatmap::raster::ProjectedTrack> = rides
        .iter()
        .map(|ride| crate::heatmap::raster::ProjectedTrack::new(ride))
        .filter(|ride| ride.tiles_along(z).contains(&(x, y)))
        .collect();
    let refs: Vec<&crate::heatmap::raster::ProjectedTrack> = placed.iter().collect();
    pixels_of(
        &crate::heatmap::raster::draw_heatmap_tile(z, x, y, &refs).expect("the rides ink the tile"),
    )
}

fn pixels_of(png: &[u8]) -> Vec<u8> {
    image::load_from_memory(png).unwrap().to_rgba8().into_raw()
}

fn on_disk(base: &Path, tile: (u8, u32, u32)) -> Vec<u8> {
    pixels_of(&std::fs::read(png(base, tile)).expect("the tile is on disk"))
}

fn hide(id: &str, hidden: bool) {
    with_persistent_engine(|e| e.set_heatmap_hidden(id, hidden))
        .expect("engine")
        .expect("the choice is stored");
}

/// Scenario: a cold pass has planned its tiles from the library as it stood
/// when it began, and the athlete hides one ride before the pass draws.
///
/// Expected behaviour: the tile both rides cross is drawn from the ride that
/// is still shown, not from the plan the pass made before the hide.
#[test]
fn a_ride_hidden_while_a_pass_waits_is_not_inked_into_the_tiles_it_draws() {
    let _serial = serial_global_state();
    settle();
    let tmp = init_global_engine("hidden-during-pass.db");
    let tiles = tmp.path().join("tiles");
    store_through_the_ffi("east", &sion_east());
    store_through_the_ffi("crossing", &crossing());
    let hold = hold_next_tile_pass();
    set_tiles_path(&tiles);
    hold.wait_until_reached();
    hide("east", true);
    wait_for_sweeps();
    hold.release();
    settle();
    turn_the_heatmap_off();

    let low = tile_at(46.23, 7.371, 14);
    assert!(
        on_disk(&tiles, low) == drawn_from(&[&crossing()], low),
        "the pass drew the ride hidden while it waited"
    );
}

/// Scenario: a cold pass has planned its tiles, and a ride crossing the same
/// ground is stored before it draws.
///
/// Expected behaviour: the shared tile is drawn from both rides.
#[test]
fn a_ride_stored_while_a_pass_waits_is_inked_into_the_tiles_it_shares() {
    let _serial = serial_global_state();
    settle();
    let tmp = init_global_engine("stored-during-pass.db");
    let tiles = tmp.path().join("tiles");
    store_through_the_ffi("east", &sion_east());
    let hold = hold_next_tile_pass();
    set_tiles_path(&tiles);
    hold.wait_until_reached();
    store_through_the_ffi("crossing", &crossing());
    wait_for_sweeps();
    hold.release();
    settle();
    turn_the_heatmap_off();

    let low = tile_at(46.23, 7.371, 14);
    assert!(
        on_disk(&tiles, low) == drawn_from(&[&sion_east(), &crossing()], low),
        "the tile the stored ride crosses was drawn without it"
    );
}

/// Scenario: the athlete launches with a heatmap tree at the current format
/// that holds a temp file a killed process left two hours ago, beside a tile
/// it must keep.
///
/// Expected behaviour: the sweep runs off the calling thread, and removes the
/// stale temp file while the tile stays.
#[test]
fn launch_sweeps_stale_heatmap_temp_files_off_the_calling_thread() {
    let _serial = serial_global_state();
    settle();
    let tmp = init_global_engine("heatmap-launch-sweep.db");
    let tiles = tmp.path().join("tiles");
    std::fs::create_dir_all(&tiles).unwrap();
    std::fs::write(tiles.join("version.txt"), TILE_FORMAT_VERSION).unwrap();
    let temp = plant_stale_temp(&tiles, "12/2100/1400.png");
    let tile = tiles.join("12/2100/1400.png");

    set_tiles_path(&tiles);
    await_sweep(&tiles);
    turn_the_heatmap_off();

    assert_ne!(
        walked_on(&tiles),
        Some(std::thread::current().id()),
        "the sweep ran on the calling thread"
    );
    assert!(!temp.exists(), "the stale temp file was not swept");
    assert_eq!(std::fs::read(&tile).unwrap(), b"tile");
}

/// Scenario: the athlete launches after a tile format change, and the set holds
/// an old-format tile at the path the map reads.
///
/// Expected behaviour: once the set is open that path holds no tile, so none is
/// served, and the old tiles are deleted by a sweep off the calling thread.
#[test]
fn a_format_change_stops_serving_old_tiles_and_deletes_them_off_the_calling_thread() {
    let _serial = serial_global_state();
    settle();
    let tmp = init_global_engine("format-change-retire.db");
    let tiles = tmp.path().join("tiles");
    let old = png(&tiles, (9, 300, 200));
    std::fs::create_dir_all(old.parent().unwrap()).unwrap();
    std::fs::write(&old, b"old format").unwrap();
    std::fs::write(tiles.join("version.txt"), "0").unwrap();

    set_tiles_path(&tiles);
    let served_after_open = old.exists();
    wait_for_retired_removal(&tiles);
    let swept_on = retired_sweep_thread(&tiles);
    turn_the_heatmap_off();

    assert!(
        !served_after_open,
        "an old-format tile was still at the path the map reads"
    );
    assert!(
        matches!(swept_on, Some(thread) if thread != std::thread::current().id()),
        "the old tiles were deleted on the calling thread, or never by a sweep"
    );
    assert!(!old.exists(), "the old tile was not deleted");
}

/// Wait until no retired folder is left under `tiles`.
fn wait_for_retired_removal(tiles: &Path) {
    let deadline = Instant::now() + Duration::from_secs(60);
    while std::fs::read_dir(tiles)
        .unwrap()
        .flatten()
        .any(|entry| entry.file_name().to_string_lossy().starts_with(RETIRED_PREFIX))
    {
        assert!(Instant::now() < deadline, "the retired tiles were never removed");
        std::thread::sleep(Duration::from_millis(2));
    }
}
