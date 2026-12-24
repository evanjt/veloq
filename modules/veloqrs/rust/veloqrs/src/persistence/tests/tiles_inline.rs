use super::*;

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

/// Scenario: two rides cross a street-level tile and the track query fails
/// the first time the map asks for it.
///
/// Expected behaviour: the ask answers no tile and keeps neither a PNG nor an
/// empty marker, so the next ask, with the query working, draws both rides.
#[test]
fn a_deep_tile_whose_tracks_could_not_be_read_keeps_nothing_and_is_drawn_next_ask() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::tempdir().expect("tempdir");
    let tiles = dir.path().join("tiles");
    std::fs::create_dir_all(&tiles).expect("tiles dir");
    std::fs::write(tiles.join("version.txt"), TILE_FORMAT_VERSION).expect("version");
    let mut engine =
        PersistentEngine::new(dir.path().join("lib.db").to_str().unwrap()).expect("engine");
    for (id, lat) in [("near", 45.0), ("nearer", 45.0003)] {
        let track = (0..200)
            .map(|k| GpsPoint::new(lat, 6.0 + f64::from(k) * 0.0001))
            .collect();
        engine
            .add_activity(id.to_string(), track, "Ride".to_string())
            .expect("stored");
    }
    engine.set_heatmap_tiles_path(tiles.to_string_lossy().into_owned());
    let z = 16;
    let x = crate::heatmap::raster::lon_to_tile_x(6.005, z).floor() as u32;
    let y = crate::heatmap::raster::lat_to_tile_y(45.0001, z).floor() as u32;
    let tile = |ext: &str| {
        tiles
            .join(z.to_string())
            .join(x.to_string())
            .join(format!("{y}.{ext}"))
    };

    engine
        .db
        .execute_batch("ALTER TABLE gps_tracks RENAME TO gps_tracks_away")
        .expect("tracks put away");
    let refused = heatmap_tile_bytes(z, x, y);
    engine
        .db
        .execute_batch("ALTER TABLE gps_tracks_away RENAME TO gps_tracks")
        .expect("tracks back");
    let drawn = heatmap_tile_bytes(z, x, y);
    engine.clear_heatmap_tiles_path();

    assert_eq!(refused, None, "a tile short of its tracks was answered");
    assert!(tile("png").exists(), "the second ask kept no tile");
    let blank = super::on_request::served_tile(None);
    assert!(
        drawn.is_some_and(|bytes| bytes != blank),
        "the second ask did not draw the rides"
    );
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

    /// Claim the pass against the process-wide engine, which is the one
    /// the guard releases through.
    fn claim_pass(cancel: &crate::persistence::CancelToken) -> Option<TilePassGuard> {
        crate::persistence::with_persistent_engine(|engine| TilePassGuard::claim(engine, cancel))
            .expect("engine")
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
}
