use super::*;

/// Twenty short rides in each of two towns 50 km apart.
fn two_towns() -> (Vec<(String, Bounds)>, LoadedTracksById) {
    let mut activities = Vec::new();
    let mut tracks = HashMap::new();
    for (town, lat, lng) in [("a", 46.23, 7.35), ("b", 46.68, 7.35)] {
        for i in 0..20 {
            let off = f64::from(i) * 0.0004;
            let track: Vec<GpsPoint> = (0..30)
                .map(|k| GpsPoint::new(lat + off, lng + f64::from(k) * 0.001))
                .collect();
            let id = format!("{town}{i}");
            activities.push((id.clone(), Bounds::from_points(&track).unwrap()));
            tracks.insert(
                id,
                Arc::new(crate::heatmap::raster::ProjectedTrack::new(&track)),
            );
        }
    }
    (activities, tracks)
}

fn ground_of(track: &[GpsPoint], config: &crate::heatmap::raster::HeatmapConfig) -> SweptGround {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().to_string_lossy().into_owned();
    mark_tiles_swept(
        &path,
        &crate::heatmap::raster::track_spans(track, config.min_zoom, config.max_zoom),
    );
    SweptGround::read(dir.path()).expect("the sweep left a record")
}

/// Scenario: the app is suspended before a track load starts, on a thread
/// that is not the engine's own.
/// Expected behaviour: the load is refused whole, so no read mark is taken
/// on the library, and it reads again once the engine resumes.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_track_load_is_refused_while_suspended() {
    use crate::persistence::suspension::{
        entered_background, prepare_for_suspension, resume_after_suspension,
    };
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("tiles-suspension.db");
    let (activities, _) = two_towns();
    let load = |activities: Vec<(String, Bounds)>| {
        std::thread::spawn(move || {
            let conn = Connection::open_in_memory().unwrap();
            conn.execute(
                "CREATE TABLE gps_tracks (activity_id TEXT PRIMARY KEY, track_data BLOB NOT NULL)",
                [],
            )
            .unwrap();
            bulk_load_tracks(&conn, &activities).is_some()
        })
        .join()
        .unwrap()
    };

    entered_background();
    assert!(prepare_for_suspension(std::time::Duration::from_secs(5)));
    let while_suspended = load(activities.clone());
    resume_after_suspension();
    let after_resume = load(activities);

    assert!(
        !while_suspended,
        "a load asked for while suspended is refused"
    );
    assert!(after_resume, "the load reads again after the resume");
}

/// Scenario: a library is read in three chunks, one row of it unreadable.
///
/// Expected behaviour: the load never holds more decoded points than the
/// largest chunk carries, since each chunk is placed on the map and its
/// points dropped before the next is read, and every track is placed as
/// its stored points place it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_load_holds_one_chunk_of_decoded_points_at_a_time() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute(
        "CREATE TABLE gps_tracks (activity_id TEXT PRIMARY KEY, track_data BLOB NOT NULL)",
        [],
    )
    .unwrap();
    let mut activities = Vec::new();
    let mut stored = HashMap::new();
    for i in 0..7u32 {
        let track: Vec<GpsPoint> = (0..20 + 15 * i)
            .map(|k| GpsPoint::new(46.2 + f64::from(i) * 0.01, 7.3 + f64::from(k) * 0.0005))
            .collect();
        let blob = super::super::codec::serialize_track_points(&track);
        let id = format!("ride-{i}");
        conn.execute(
            "INSERT INTO gps_tracks (activity_id, track_data) VALUES (?1, ?2)",
            rusqlite::params![id, blob],
        )
        .unwrap();
        activities.push((id.clone(), Bounds::from_points(&track).unwrap()));
        stored.insert(id, TrackRead::from_blob(&blob).points().to_vec());
    }
    conn.execute(
        "INSERT INTO gps_tracks (activity_id, track_data) VALUES ('broken', ?1)",
        [vec![0xffu8; 9]],
    )
    .unwrap();
    activities.insert(4, ("broken".into(), activities[3].1));

    crate::heatmap::raster::work::take_peak_decoded();
    let loaded = load_tracks_in_chunks(
        &conn,
        &activities,
        3,
        FailedChunk::Skip,
        crate::heatmap::raster::ProjectedTrack::new,
    )
    .expect("the engine is not suspended");
    let peak = crate::heatmap::raster::work::take_peak_decoded();

    let largest_chunk = activities
        .chunks(3)
        .map(|chunk| {
            chunk
                .iter()
                .filter_map(|(id, _)| stored.get(id))
                .map(Vec::len)
                .sum::<usize>()
        })
        .max()
        .unwrap();
    let total: usize = stored.values().map(Vec::len).sum();
    assert!(peak > 0, "the load reported nothing held");
    assert!(
        peak <= largest_chunk,
        "{peak} points held decoded at once, the largest chunk holds {largest_chunk} of {total}"
    );
    assert_eq!(loaded.corrupt.len(), 1);
    assert_eq!(loaded.corrupt[0].0, "broken");
    assert_eq!(loaded.tracks.len(), stored.len());
    for (id, points) in &stored {
        let want = crate::heatmap::raster::ProjectedTrack::new(points);
        for z in [1, 9, 17] {
            assert_eq!(
                loaded.tracks[id].tiles_along(z),
                want.tiles_along(z),
                "{id} z{z}"
            );
        }
    }
}

/// Scenario: one ride is stored in town A and the pass is asked to redraw
/// what that sweep deleted.
///
/// Expected behaviour: no town-B track is swept at a zoom where its reach
/// holds no swept tile, and every swept tile gets the tracks a cold pass
/// gives it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_after_one_sweep_plans_only_the_swept_ground() {
    let (mut activities, mut tracks) = two_towns();
    let added: Vec<GpsPoint> = (0..30)
        .map(|k| GpsPoint::new(46.2305, 7.35 + f64::from(k) * 0.001))
        .collect();
    activities.push(("a-new".into(), Bounds::from_points(&added).unwrap()));
    tracks.insert(
        "a-new".into(),
        Arc::new(crate::heatmap::raster::ProjectedTrack::new(&added)),
    );
    let config = crate::heatmap::raster::HeatmapConfig::default();
    let ground = ground_of(&added, &config);

    let (cold, cold_sweeps) = plan_tiles(&activities, &tracks, &config, None);
    let (planned, sweeps) = plan_tiles(&activities, &tracks, &config, Some(&ground));

    assert_eq!(cold_sweeps, 41 * usize::from(config.pass_max_zoom));
    let high = crate::heatmap::raster::HeatmapConfig {
        min_zoom: 12,
        pass_max_zoom: 17,
        max_zoom: 17,
    };
    let (_, high_sweeps) = plan_tiles(&activities, &tracks, &high, Some(&ground));
    assert!(
        high_sweeps <= 21 * 6,
        "a town-B track was swept at street level"
    );
    let town_b: Vec<_> = activities
        .iter()
        .filter(|(id, _)| id.starts_with('b'))
        .cloned()
        .collect();
    let (_, b_sweeps) = plan_tiles(&town_b, &tracks, &high, Some(&ground));
    assert_eq!(b_sweeps, 0, "a town-B track was swept at street level");
    assert!(sweeps < cold_sweeps);
    assert!(!planned.is_empty());
    for (key, got) in &planned {
        let want = &cold[key];
        assert_eq!(got.len(), want.len(), "tile {key:?} lost a track");
    }
    for key in cold.keys() {
        assert_eq!(
            planned.contains_key(key),
            ground.holds(key.0, key.1, key.2),
            "tile {key:?}"
        );
    }
}

/// Scenario: a ride is removed, so its box is swept rather than its track.
///
/// Expected behaviour: the plan covers every tile in the box and sweeps no
/// track whose reach misses it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removed_box_is_planned_as_its_whole_range() {
    let (activities, tracks) = two_towns();
    let config = crate::heatmap::raster::HeatmapConfig::default();
    let removed = &activities[0].1;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().to_string_lossy().into_owned();
    mark_tiles_swept(
        &path,
        &crate::heatmap::raster::bounds_spans(
            removed.min_lat,
            removed.max_lat,
            removed.min_lng,
            removed.max_lng,
            config.min_zoom,
            config.max_zoom,
        ),
    );
    let ground = SweptGround::read(dir.path()).unwrap();

    let (cold, _) = plan_tiles(&activities, &tracks, &config, None);
    let (planned, sweeps) = plan_tiles(&activities, &tracks, &config, Some(&ground));

    assert!(sweeps < 40 * usize::from(config.pass_max_zoom));
    for (key, got) in &planned {
        assert_eq!(got.len(), cold[key].len(), "tile {key:?}");
    }
    assert!(planned.keys().any(|k| k.0 == config.pass_max_zoom));
    assert!(
        planned.keys().all(|k| k.0 <= config.pass_max_zoom),
        "the box's deep ground was planned for a pass"
    );
}

/// Scenario: a set already owed for another reason, such as a format
/// change, is then swept by a store.
///
/// Expected behaviour: no record is kept, so the pass plans in full, and a
/// complete pass clears whatever record there is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_swept_record_only_stands_while_every_mark_was_a_sweep() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let path = base.to_string_lossy().into_owned();
    let one = [crate::heatmap::raster::TileSpan::tile(10, 1, 2)];

    write_dirty_marker(base);
    mark_tiles_swept(&path, &one);
    assert!(
        read_dirty_state(base).1.is_none(),
        "a full mark kept a record"
    );

    let (token, _) = read_dirty_state(base);
    clear_dirty_marker(&path, token);
    assert!(read_dirty_token(base).is_none());
    mark_tiles_swept(&path, &one);
    let (token, ground) = read_dirty_state(base);
    assert!(ground.unwrap().holds(10, 1, 2));

    mark_tiles_swept(&path, &[crate::heatmap::raster::TileSpan::tile(10, 3, 4)]);
    clear_dirty_marker(&path, token);
    let (_, ground) = read_dirty_state(base);
    let ground = ground.expect("a sweep during the pass lost the record");
    assert!(ground.holds(10, 1, 2) && ground.holds(10, 3, 4));

    let (token, _) = read_dirty_state(base);
    clear_dirty_marker(&path, token);
    assert!(read_dirty_state(base).1.is_none());
    write_dirty_marker(base);
    assert!(read_dirty_state(base).1.is_none());
}

/// Scenario: a fresh install with the map open on a street-level view
/// while the pass runs. The pass writes every zoom in full before the
/// next, so the tiles on screen were behind the whole lower sweep.
///
/// Expected behaviour: the ground the camera is on, at the zoom it is
/// showing, sorts first; the same ground at other zooms next; everything
/// else last, in the order it had.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_viewport_is_drawn_before_the_rest_of_the_sweep() {
    // Sion, where the demo library rides.
    let (lat, lon, zoom) = (46.233, 7.36, 14u8);
    let here = |z: u8| {
        (
            z,
            crate::heatmap::raster::lon_to_tile_x(lon, z).floor() as u32,
            crate::heatmap::raster::lat_to_tile_y(lat, z).floor() as u32,
        )
    };
    let priority = Some((lat, lon, zoom));

    assert_eq!(priority_rank(here(14), priority), 0, "the zoom on screen");
    assert_eq!(priority_rank(here(13), priority), 0, "and one either side");
    assert_eq!(priority_rank(here(15), priority), 0);
    assert_eq!(priority_rank(here(8), priority), 1, "same ground, far zoom");

    let elsewhere = (14u8, here(14).1 + 40, here(14).2 + 40);
    assert_eq!(priority_rank(elsewhere, priority), 2, "ground nobody is on");
}

/// Scenario: a fresh install with the map open at z14 over a town while
/// the pass runs. A phone screen at z14 spans several tiles each way, and
/// only the one under the centre was put first, so the rest of the screen
/// queued behind every lower zoom of the whole library.
///
/// Expected behaviour: a tile two columns from the centre at the zoom on
/// screen sorts before any lower-zoom tile outside the window.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_rest_of_the_screen_is_drawn_before_lower_zooms_elsewhere() {
    let (lat, lon, zoom) = (46.233, 7.36, 14u8);
    let centre = (
        zoom,
        crate::heatmap::raster::lon_to_tile_x(lon, zoom).floor() as u32,
        crate::heatmap::raster::lat_to_tile_y(lat, zoom).floor() as u32,
    );
    let beside = (zoom, centre.1 + 2, centre.2);
    let below = (zoom, centre.1, centre.2 + 2);
    // Geneva at z10, a whole tile column and more from Sion.
    let low_elsewhere = (
        10u8,
        crate::heatmap::raster::lon_to_tile_x(6.14, 10).floor() as u32,
        crate::heatmap::raster::lat_to_tile_y(46.20, 10).floor() as u32,
    );
    let priority = Some((lat, lon, zoom));
    let mut pending = [low_elsewhere, beside, (1, 0, 0), below, centre];

    pending
        .sort_unstable_by_key(|coord| (priority_rank(*coord, priority), coord.0, coord.1, coord.2));

    let at = |tile| pending.iter().position(|c| *c == tile).unwrap();
    assert!(
        at(beside) < at(low_elsewhere),
        "a tile on screen waited behind a z10 tile nobody is looking at"
    );
    assert!(at(below) < at(low_elsewhere));
    assert!(at(centre) < at(low_elsewhere));
    assert_eq!(priority_rank(low_elsewhere, priority), 2);
}

/// Scenario: the map is open over a town while a fresh library's pass
/// runs. The screen's tiles are written first, but the map only asks again
/// when the pass announces, which was at the end of the whole sweep.
///
/// Expected behaviour: the band announces on its last tile and never
/// before, once, whatever order the workers finish in; the tiles after it
/// announce nothing; a band that is empty or the whole pass leaves the
/// announcement to the end of the pass.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_first_band_announces_once_when_its_last_tile_lands() {
    let band = FirstBandDrawn::new(3, 10);
    assert!(!band.tile_done(true));
    assert!(!band.tile_done(false), "a later tile is not the band");
    assert!(!band.tile_done(true));
    assert!(band.tile_done(true), "the third of three");
    assert!(!band.tile_done(true), "not a second time");

    assert!(!FirstBandDrawn::new(0, 10).tile_done(true), "empty band");
    assert!(!FirstBandDrawn::new(10, 10).tile_done(true), "whole pass");
}

/// Scenario: Android killed the process while a pass was writing a tile,
/// leaving the temp file the write went through.
///
/// Expected behaviour: the temp file is not served.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_leftover_temp_file_is_not_served() {
    let _serial = crate::test_globals::serial_global_state();
    let tmp = tempfile::tempdir().expect("tempdir");
    let column = tmp.path().join("12").join("1");
    std::fs::create_dir_all(&column).expect("column");
    std::fs::write(column.join("1.png.0.tmp"), b"half a PNG").expect("temp");
    publish_heatmap_source(Some(HeatmapSource {
        dir: tmp.path().to_string_lossy().into_owned(),
        db_path: String::new(),
        bounds: Arc::new(rstar::RTree::new()),
        hidden: Arc::new(HashSet::new()),
    }));

    let served = heatmap_tile_bytes(12, 1, 1);

    publish_heatmap_source(None);
    assert!(served.is_none(), "a temp file was served as a tile");
}

/// Scenario: the map is open at z16 while a fresh library's pass runs.
/// The pass draws nothing deeper than z14, and a window ranked at z16
/// put z14 one band down with every other zoom of the same ground.
///
/// Expected behaviour: the z14 ground under the camera, and the zoom
/// either side of it, sort into the first band.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_camera_deeper_than_the_pass_puts_the_deepest_drawn_zoom_first() {
    let (lat, lon) = (46.233, 7.36);
    let here = |z: u8| {
        (
            z,
            crate::heatmap::raster::lon_to_tile_x(lon, z).floor() as u32,
            crate::heatmap::raster::lat_to_tile_y(lat, z).floor() as u32,
        )
    };
    let priority = Some((lat, lon, 16));

    assert_eq!(priority_rank(here(14), priority), 0);
    assert_eq!(priority_rank(here(13), priority), 0);
    assert_eq!(priority_rank(here(8), priority), 1);
    let elsewhere = (14u8, here(14).1 + 40, here(14).2 + 40);
    assert_eq!(priority_rank(elsewhere, priority), 2);
}

/// With no camera set nothing is preferred, which is the pass a sync runs
/// with no map open: every tile ranks the same and the zoom order stands.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_camera_leaves_the_order_alone() {
    assert_eq!(priority_rank((17, 1, 1), None), 0);
    assert_eq!(priority_rank((1, 0, 0), None), 0);
}

/// The whole point, on the list the pass actually sorts.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_sort_puts_the_viewports_tiles_at_the_front() {
    let (lat, lon) = (46.233, 7.36);
    let tile = |z: u8| {
        (
            z,
            crate::heatmap::raster::lon_to_tile_x(lon, z).floor() as u32,
            crate::heatmap::raster::lat_to_tile_y(lat, z).floor() as u32,
        )
    };
    let priority = Some((lat, lon, 14));
    let mut pending = [tile(1), tile(17), tile(14), (14, 99, 99), tile(2)];

    pending
        .sort_unstable_by_key(|coord| (priority_rank(*coord, priority), coord.0, coord.1, coord.2));

    assert_eq!(pending[0], tile(14), "the zoom on screen goes first");
    assert_eq!(
        pending.last(),
        Some(&(14, 99, 99)),
        "and ground nobody is looking at goes last"
    );
}

/// Scenario: a tile sweep marks the set dirty while a generation run is
/// already in flight. Expected behaviour: the run clears only the mark it
/// started with, so the sweep's mark survives and the deleted tiles are
/// redrawn on the next pass.
#[test]
fn clear_dirty_marker_keeps_a_mark_written_during_the_run() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let path = base.to_str().unwrap().to_string();

    write_dirty_marker(base);
    let token = read_dirty_token(base);

    write_dirty_marker(base);
    clear_dirty_marker(&path, token);

    assert!(
        base.join(DIRTY_MARKER).exists(),
        "a mark written mid-run must outlive the run that did not see it"
    );
}

/// Scenario: a sweep marks the set after the run cleared its own mark and
/// before the pass slot was released, so its request was refused.
/// Expected behaviour: the finished pass asks again once the slot is free.
#[test]
fn a_mark_written_after_the_clear_owes_a_follow_up_pass() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let path = base.to_str().unwrap().to_string();

    write_dirty_marker(base);
    let started_on = read_dirty_token(base);
    let remarked = clear_dirty_marker(&path, started_on.clone());
    assert!(!remarked);
    assert!(!follow_up_pass_owed(&path, &started_on, remarked, false));

    write_dirty_marker(base);
    assert!(follow_up_pass_owed(&path, &started_on, remarked, false));
    assert!(
        !follow_up_pass_owed(&path, &started_on, remarked, true),
        "a cancelled pass leaves the set dirty on purpose"
    );
}

#[test]
fn a_mark_that_could_not_be_removed_does_not_owe_a_pass() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let path = base.to_str().unwrap().to_string();

    write_dirty_marker(base);
    let started_on = read_dirty_token(base);
    assert!(!follow_up_pass_owed(&path, &started_on, false, false));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clear_dirty_marker_removes_the_mark_the_run_started_with() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let path = base.to_str().unwrap().to_string();

    write_dirty_marker(base);
    let token = read_dirty_token(base);
    clear_dirty_marker(&path, token);

    assert!(!base.join(DIRTY_MARKER).exists());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_mark_carries_its_own_token() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();

    write_dirty_marker(base);
    let first = read_dirty_token(base);
    write_dirty_marker(base);
    let second = read_dirty_token(base);

    assert!(first.is_some());
    assert_ne!(first, second);
}

/// A run that started on a clean set must not clear a mark that arrived
/// after it began.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_that_saw_no_mark_clears_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let path = base.to_str().unwrap().to_string();

    let token = read_dirty_token(base);
    assert!(token.is_none());

    write_dirty_marker(base);
    clear_dirty_marker(&path, token);

    assert!(base.join(DIRTY_MARKER).exists());
}

#[cfg(unix)]
#[test]
fn a_wipe_reports_a_failed_dirty_mark_after_removing_tiles() {
    use std::os::unix::fs::symlink;

    let _serial = crate::test_globals::serial_global_state();
    let tmp = tempfile::tempdir().expect("tempdir");
    let blocked = tmp.path().join("blocked");
    let healthy = tmp.path().join("healthy");
    crate::heatmap::raster::save_tile(&blocked, 12, 1, 1, b"old").expect("tile");
    crate::heatmap::raster::save_tile(&healthy, 12, 1, 1, b"old").expect("tile");
    symlink("missing/marker", blocked.join(DIRTY_MARKER)).expect("block marker write");

    let outcome = wipe_tile_sets(&[blocked.clone(), healthy.clone()]);

    assert!(outcome.is_err(), "the wipe hid a failed dirty mark");
    assert!(
        !blocked.join("12").exists(),
        "the blocked set was not emptied"
    );
    assert!(
        !healthy.join("12").exists(),
        "the other set was not emptied"
    );
    assert!(
        healthy.join(DIRTY_MARKER).exists(),
        "the other set was not marked"
    );
}

#[cfg(unix)]
#[test]
fn a_wipe_reports_failed_path_inspection_and_attempts_other_sets() {
    use std::os::unix::fs::symlink;

    let _serial = crate::test_globals::serial_global_state();
    let tmp = tempfile::tempdir().expect("tempdir");
    let looping = tmp.path().join("looping");
    let healthy = tmp.path().join("healthy");
    symlink("looping", &looping).expect("looping path");
    crate::heatmap::raster::save_tile(&healthy, 12, 1, 1, b"old").expect("tile");

    let outcome = wipe_tile_sets(&[looping, healthy.clone()]);

    assert!(outcome.is_err(), "the wipe hid a failed path inspection");
    assert!(
        !healthy.join("12").exists(),
        "the other set was not emptied"
    );
    assert!(
        healthy.join(DIRTY_MARKER).exists(),
        "the other set was not marked"
    );
}

/// Scenario: the engine spawns a tile pass at load when the set is stale,
/// and the GPS sync spawns another as soon as it stores a track. There is
/// one handle slot, so a second pass makes the first unobservable and the
/// two workers write the same tile files.
mod one_pass_at_a_time {
    use super::*;
    use crate::test_globals::serial_global_state;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_serial_guard_stops_a_pass_before_releasing_the_global_state() {
        let serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles-serial.db");
        let cancel = crate::persistence::CancelToken::new();
        let pass = claim_pass(&cancel).expect("pass claimed");
        let worker_cancel = cancel.clone();
        let (release, released) = std::sync::mpsc::channel::<()>();
        let worker = std::thread::spawn(move || {
            while !worker_cancel.is_cancelled() {
                if released.recv_timeout(Duration::from_millis(10)).is_ok() {
                    break;
                }
            }
            drop(pass);
        });

        drop(serial);
        let stopped = cancel.is_cancelled() && tile_pass_slot().is_none();
        let _ = release.send(());
        worker.join().expect("worker stopped");
        assert!(stopped, "the next test can inherit a running tile pass");
    }

    /// Claim the pass against the process-wide engine, which is the one
    /// the guard releases through.
    fn claim_pass(cancel: &crate::persistence::CancelToken) -> Option<TilePassGuard> {
        crate::persistence::with_persistent_engine(|engine| TilePassGuard::claim(engine, cancel))
            .expect("engine")
    }

    /// Scenario: a tile pass runs and the jobs surface asks the attempt
    /// store what is in flight.
    ///
    /// Expected behaviour: the store reports the pass held while it runs,
    /// forgets it when it ends normally, and backs the key off when the
    /// pass panicked.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_attempt_store_sees_the_pass_and_backs_off_a_panicked_one() {
        use crate::persistence::attempts::{Claim, attempt_backoff_ms, now_ms};
        let _serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles.db");
        let probe = || {
            crate::persistence::with_persistent_engine(|engine| {
                engine.claim_job(&tile_pass_key(), now_ms()).expect("claim")
            })
            .expect("engine")
        };
        let claim = claim_pass;

        let held = claim(&crate::persistence::CancelToken::new()).expect("free");
        assert_eq!(probe(), Claim::InFlight, "the store cannot see the pass");
        drop(held);
        assert_eq!(probe(), Claim::Taken, "a finished pass stayed held");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .release_job(&tile_pass_key(), Release::Deferred, now_ms())
                .expect("release")
        });

        let panicked = claim(&crate::persistence::CancelToken::new()).expect("free");
        let worker = std::thread::spawn(move || {
            let _held = panicked;
            panic!("background_generate_tiles");
        });
        assert!(worker.join().is_err());
        let Claim::BackingOff { until } = probe() else {
            panic!("a panicked pass left no backoff");
        };
        assert!(until > now_ms() + attempt_backoff_ms(0) - 5_000);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pass_on_another_engine_releases_its_lease() {
        let _serial = serial_global_state();
        let _installed = crate::test_globals::init_global_engine("installed.db");
        let other_dir = tempfile::tempdir().expect("tempdir");
        let db_path = other_dir.path().join("other.db");
        let other =
            PersistentEngine::new(db_path.to_str().expect("database path")).expect("other engine");
        let key = tile_pass_key();

        let held = TilePassGuard::claim(&other, &crate::persistence::CancelToken::new())
            .expect("the pass starts");
        assert_eq!(
            other.claim_job(&key, now_ms()).expect("claim"),
            Claim::InFlight
        );
        drop(held);

        assert_eq!(
            other.claim_job(&key, now_ms()).expect("claim"),
            Claim::Taken,
            "the pass left its lease on the other engine"
        );
        other
            .release_job(&key, Release::Deferred, now_ms())
            .expect("release");
    }

    #[test]
    fn a_second_pass_is_refused_while_one_runs() {
        let _serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles.db");
        let held = claim_pass(&crate::persistence::CancelToken::new()).expect("the slot was free");

        assert!(
            claim_pass(&crate::persistence::CancelToken::new()).is_none(),
            "a second pass was started beside the first"
        );

        drop(held);
        assert!(
            claim_pass(&crate::persistence::CancelToken::new()).is_some(),
            "the slot did not come back when the pass ended"
        );
    }

    #[test]
    fn a_pass_claimed_after_the_stop_cannot_write_after_the_wipe() {
        let _serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles.db");
        let tmp = tempfile::tempdir().expect("tempdir");
        let dir = tmp.path().join("tiles");
        crate::heatmap::raster::save_tile(&dir, 12, 1, 1, b"old").expect("old tile");
        let mut slipped = None;

        wipe_tile_sets_within_after_stop(
            std::slice::from_ref(&dir),
            Duration::from_secs(1),
            || slipped = claim_pass(&crate::persistence::CancelToken::new()),
        )
        .expect("wipe");
        if slipped.is_some() {
            crate::heatmap::raster::save_tile(&dir, 12, 1, 1, b"old").expect("late tile");
        }

        assert!(
            !dir.join("12").exists(),
            "a pass claimed the slot during the wipe and wrote old tiles afterwards"
        );
        drop(slipped);
        assert!(
            claim_pass(&crate::persistence::CancelToken::new()).is_some(),
            "the wipe left tile generation unavailable"
        );
    }

    #[test]
    fn a_panicking_pass_clears_its_registered_stop() {
        let _serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles.db");
        let claimed =
            claim_pass(&crate::persistence::CancelToken::new()).expect("the slot was free");
        let pass = std::thread::spawn(move || {
            let _held = claimed;
            panic!("background_generate_tiles");
        });
        assert!(pass.join().is_err(), "the pass panicked");

        assert!(
            stop_tile_pass(Duration::from_millis(20)).is_ok(),
            "a panicked pass left its stop registered, so a wipe would wait on it"
        );
    }

    /// Scenario: a wipe lands while a pass is still loading tracks, the
    /// stretch it cannot leave. Deleting under it would let it draw the
    /// old library into the emptied set.
    ///
    /// Expected behaviour: the stop asks the pass to end and fails when it
    /// has not by the end of the wait, and succeeds once it has.
    #[test]
    fn a_stop_fails_while_the_pass_outlives_the_wait() {
        let _serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles.db");
        let cancel = crate::persistence::CancelToken::new();
        let held = claim_pass(&cancel).expect("the slot was free");

        let outcome = stop_tile_pass(Duration::from_millis(20));

        assert!(
            outcome.is_err(),
            "the stop reported a pass still running as ended"
        );
        assert!(cancel.is_cancelled(), "the pass was never asked to stop");
        drop(held);
        assert!(
            stop_tile_pass(Duration::from_millis(20)).is_ok(),
            "the stop failed with no pass running"
        );
    }

    /// Scenario: the stopped pass ends and another claims the slot before
    /// the stop wakes. Waiting for an empty slot left the second running
    /// and failed the wipe at the end of the wait.
    ///
    /// Expected behaviour: the stop cancels whichever pass holds the slot
    /// and returns once none does.
    #[test]
    fn a_stop_also_stops_a_pass_that_claims_the_slot_meanwhile() {
        let _serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles.db");
        let first = crate::persistence::CancelToken::new();
        let held = claim_pass(&first).expect("the slot was free");
        let second = crate::persistence::CancelToken::new();
        let worker_first = first.clone();
        let worker_second = second.clone();
        let db_path =
            crate::persistence::with_persistent_engine(|e| e.db_path.clone()).expect("engine");
        let worker = std::thread::spawn(move || {
            while !worker_first.is_cancelled() {
                std::thread::yield_now();
            }
            // The first ends and the second takes the slot in one hold of
            // the lock, so the stop cannot wake between them.
            {
                let mut slot = tile_pass_slot();
                std::mem::forget(held);
                *slot = Some(worker_second.clone());
            }
            TILE_PASS_ENDED.notify_all();
            let _second = TilePassGuard {
                install: crate::persistence::engine_install(),
                db_path,
            };
            while !worker_second.is_cancelled() {
                std::thread::yield_now();
            }
        });

        let outcome = stop_tile_pass(Duration::from_secs(10));

        // Ends the worker when the stop missed it, so a failure is a
        // failure rather than a hang.
        second.cancel();
        worker.join().expect("the worker ends");
        assert!(
            outcome.is_ok(),
            "the pass that claimed the slot was never stopped"
        );
    }

    /// Scenario: the wipe's stop runs out while the pass is still going.
    ///
    /// Expected behaviour: nothing is deleted under the pass, and the set
    /// is still marked owed a draw, since the library it draws is gone.
    #[test]
    fn a_wipe_whose_pass_will_not_stop_deletes_nothing_and_marks_the_set() {
        let _serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles.db");
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let dir = tmp.path().join("tiles");
        crate::heatmap::raster::save_tile(&dir, 12, 1, 1, b"heat").expect("tile written");
        let held = claim_pass(&crate::persistence::CancelToken::new()).expect("the slot was free");

        let outcome = wipe_tile_sets_within(std::slice::from_ref(&dir), Duration::from_millis(20));

        drop(held);
        assert!(
            outcome.is_err(),
            "the wipe reported success under a live pass"
        );
        assert!(
            dir.join("12").join("1").join("1.png").exists(),
            "the wipe deleted under a pass that could still write"
        );
        assert!(
            dir.join(DIRTY_MARKER).exists(),
            "the wiped library's set is not marked"
        );
    }

    /// Scenario: the athlete hides two of three rides and an id the
    /// library does not hold, in one write, with the heatmap on.
    ///
    /// Expected behaviour: the hidden set holds the two rides and the
    /// unknown id and not the third, the whole call takes one sweep
    /// registration, and showing the same ids again takes one more and
    /// empties the set.
    #[test]
    fn many_activities_are_hidden_and_shown_in_one_write_and_one_sweep() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        for (id, lat) in [("a", 46.2), ("b", 46.3), ("c", 46.4)] {
            let track = (0..10)
                .map(|k| GpsPoint::new(lat, 7.35 + f64::from(k) * 0.001))
                .collect();
            engine
                .add_activity(id.to_string(), track, "Ride".to_string())
                .expect("activity stored");
        }
        let tiles = tempfile::tempdir().expect("tiles dir");
        engine.heatmap_tiles_path = Some(tiles.path().to_string_lossy().into_owned());
        let ids = ["a", "b", "gone"].map(String::from);

        let before = crate::persistence::sweeps_registered_on_this_thread();
        engine
            .set_heatmap_hidden_many(&ids, true)
            .expect("hidden stored");
        let hid = crate::persistence::sweeps_registered_on_this_thread() - before;

        assert_eq!(engine.heatmap_hidden_activity_ids(), ["a", "b", "gone"]);
        assert_eq!(hid, 1, "hiding three ids registered {hid} sweeps");
        assert!(is_heatmap_hidden(&engine.db, "gone"));
        assert!(!is_heatmap_hidden(&engine.db, "c"));

        let before = crate::persistence::sweeps_registered_on_this_thread();
        engine
            .set_heatmap_hidden_many(&ids, true)
            .expect("hidden again");
        assert_eq!(
            crate::persistence::sweeps_registered_on_this_thread(),
            before,
            "ids already hidden swept the tiles again"
        );

        engine
            .set_heatmap_hidden_many(&ids, false)
            .expect("shown stored");
        let shown = crate::persistence::sweeps_registered_on_this_thread() - before;
        assert!(engine.heatmap_hidden_activity_ids().is_empty());
        assert_eq!(shown, 1, "showing three ids registered {shown} sweeps");
    }

    /// Scenario: a hide of several ids fails part-way, on the third row.
    ///
    /// Expected behaviour: no id is hidden, in the table or in the set the
    /// tile paths read, and no sweep is taken.
    #[test]
    fn a_hide_that_fails_part_way_hides_none() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .db
            .execute_batch(
                "CREATE TRIGGER refuse_third BEFORE INSERT ON heatmap_hidden_activities
                 WHEN NEW.activity_id = 'third'
                 BEGIN SELECT RAISE(ABORT, 'refused'); END;",
            )
            .expect("trigger");
        let tiles = tempfile::tempdir().expect("tiles dir");
        engine.heatmap_tiles_path = Some(tiles.path().to_string_lossy().into_owned());
        let ids = ["first", "second", "third"].map(String::from);
        let before = crate::persistence::sweeps_registered_on_this_thread();

        assert!(engine.set_heatmap_hidden_many(&ids, true).is_err());

        assert!(engine.heatmap_hidden_activity_ids().is_empty());
        assert!(!is_heatmap_hidden(&engine.db, "first"));
        assert_eq!(
            crate::persistence::sweeps_registered_on_this_thread(),
            before
        );
    }

    /// The stop answers when the worker ends, not at the end of its wait.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stop_returns_when_the_pass_ends() {
        let _serial = serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("tiles.db");
        let cancel = crate::persistence::CancelToken::new();
        let held = claim_pass(&cancel).expect("the slot was free");
        let worker_cancel = cancel.clone();
        let worker = std::thread::spawn(move || {
            let _held = held;
            while !worker_cancel.is_cancelled() {
                std::thread::yield_now();
            }
        });

        let outcome = stop_tile_pass(Duration::from_secs(600));

        worker.join().expect("the worker ends");
        assert!(outcome.is_ok(), "the stop failed on a pass that ended");
        assert!(
            claim_pass(&crate::persistence::CancelToken::new()).is_some(),
            "the slot did not come back when the pass ended"
        );
    }
}
