//! Scenario: activities are measured in start order, each against the z17
//! tiles every earlier one touched.
//!
//! Expected behaviour: the first activity in an empty library is entirely new
//! ground, an exact repeat is none, a partial overlap lands between, a track
//! that cannot be read adds no ground, and an activity with no tiles has no
//! fraction.

use super::*;
use crate::heatmap::raster::{tile_x_to_lon, tile_y_to_lat};
use crate::persistence::PersistentEngine;

const ROW: u32 = 52_000;
const FIRST_COLUMN: u32 = 68_000;

/// One point at the middle of each of `count` neighbouring tiles of a row,
/// starting `from` tiles along from a fixed column.
fn row_of_tiles(from: u32, count: u32) -> Vec<GpsPoint> {
    row_of_tiles_at(ROW, from, count)
}

/// [`row_of_tiles`] on the tile row `row`.
fn row_of_tiles_at(row: u32, from: u32, count: u32) -> Vec<GpsPoint> {
    let lat = tile_y_to_lat(f64::from(row) + 0.5, GROUND_ZOOM);
    (from..from + count)
        .map(|column| {
            let lon = tile_x_to_lon(f64::from(FIRST_COLUMN + column) + 0.5, GROUND_ZOOM);
            GpsPoint::new(lat, lon)
        })
        .collect()
}

fn novelty(tiles: u32, new_tiles: u32) -> Novelty {
    Novelty { tiles, new_tiles }
}

#[test]
fn a_partial_overlap_is_the_share_not_yet_covered() {
    let mut covered = Covered::default();
    covered.measure(Some(&row_of_tiles(0, 10)));
    let outing = covered.measure(Some(&row_of_tiles(6, 10))).unwrap();

    assert_eq!(outing, novelty(10, 6));
    assert_eq!(outing.fraction(), Some(0.6));
}

#[test]
fn ground_counts_once_for_the_activity_that_reached_it_first() {
    let mut covered = Covered::default();
    covered.measure(Some(&row_of_tiles(0, 4)));
    covered.measure(Some(&row_of_tiles(2, 4)));
    let third = covered.measure(Some(&row_of_tiles(0, 6))).unwrap();

    assert_eq!(third, novelty(6, 0));
}

fn store_activity(engine: &mut PersistentEngine, id: &str, start: i64, track: Vec<GpsPoint>) {
    engine
        .add_activities_batch(vec![(id.to_string(), track, "Ride".to_string())])
        .unwrap();
    engine
        .update_activity_metadata(id, Some(start), Some(id), None, None)
        .unwrap();
}

fn refresh(engine: &PersistentEngine) {
    let generation = engine.new_ground.generation();
    let measured = measure_library(&engine.db).unwrap();
    assert!(store(&engine.db, &engine.new_ground, generation, &measured).unwrap());
}

fn stored(engine: &PersistentEngine, id: &str) -> Option<(u32, u32)> {
    engine
        .db
        .query_row(
            "SELECT tiles, new_tiles FROM activity_new_ground WHERE activity_id = ?",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()
}

#[test]
fn removing_an_activity_clears_the_values_measured_against_it() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    refresh(&engine);
    assert_eq!(stored(&engine, "second"), Some((5, 0)));

    engine.remove_activity("first").unwrap();

    assert_eq!(owed_count(&engine.db).unwrap(), 1);
    refresh(&engine);
    assert_eq!(stored(&engine, "second"), Some((5, 5)));
}

#[test]
fn a_measurement_taken_before_a_removal_is_refused_and_taken_again() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    let before = engine.new_ground.generation();
    let stale = measure_library(&engine.db).unwrap();

    engine.remove_activity("first").unwrap();

    let stored_stale = store(&engine.db, &engine.new_ground, before, &stale).unwrap();
    assert!(
        !stored_stale,
        "a measurement older than the removal is refused"
    );
    assert_eq!(stored(&engine, "second"), None);
    assert_eq!(owed_count(&engine.db).unwrap(), 1);

    refresh(&engine);
    assert_eq!(stored(&engine, "second"), Some((5, 5)));
}

#[test]
fn a_new_activity_makes_the_table_owed_again() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    refresh(&engine);
    assert_eq!(owed_count(&engine.db).unwrap(), 0);

    store_activity(&mut engine, "backfilled", 500, row_of_tiles(0, 5));

    assert_eq!(owed_count(&engine.db).unwrap(), 1);
    refresh(&engine);
    assert_eq!(stored(&engine, "backfilled"), Some((5, 5)));
    assert_eq!(stored(&engine, "first"), Some((5, 0)));
}

#[test]
fn the_owed_work_at_open_measures_a_library_on_a_thread_of_its_own() {
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("new_ground_pass.db");
    with_persistent_engine(|engine| {
        store_activity(engine, "first", 1_000, row_of_tiles(0, 8));
        store_activity(engine, "second", 2_000, row_of_tiles(4, 8));
    })
    .unwrap();

    crate::net::elevation_backfill::start_owed_work();

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while with_persistent_engine(|engine| owed_count(&engine.db).unwrap()).unwrap() > 0 {
        assert!(
            std::time::Instant::now() < deadline,
            "the pass never finished"
        );
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    with_persistent_engine(|engine| {
        assert_eq!(stored(engine, "first"), Some((8, 8)));
        assert_eq!(stored(engine, "second"), Some((8, 4)));
    })
    .unwrap();
    // The thread clears its slot just after the last round, so wait it out.
    while RUNNING.load(Ordering::SeqCst) {
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    with_persistent_engine(|engine| {
        let runs = crate::persistence::job_runs::job_runs(&engine.db).unwrap();
        let run = runs
            .iter()
            .find(|run| run.job == crate::persistence::job_runs::BackgroundJob::NewGround)
            .expect("the pass records its run");
        assert_eq!(run.handled, 2);
        assert_eq!(
            run.outcome,
            crate::persistence::job_runs::RunOutcome::Complete
        );
    })
    .unwrap();
}

fn table(engine: &PersistentEngine) -> Vec<(String, u32, u32)> {
    let mut stmt = engine
        .db
        .prepare("SELECT activity_id, tiles, new_tiles FROM activity_new_ground ORDER BY 1")
        .unwrap();
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn whole_pass(engine: &PersistentEngine) -> Vec<(String, u32, u32)> {
    let mut rows: Vec<_> = measure_library(&engine.db)
        .unwrap()
        .into_iter()
        .map(|(id, novelty)| (id, novelty.tiles, novelty.new_tiles))
        .collect();
    rows.sort();
    rows
}

/// Measure what is owed and store it, returning how many tracks were decoded.
fn refresh_owed(engine: &PersistentEngine) -> usize {
    let generation = engine.new_ground.generation();
    let measured = measure_owed(&engine.db).unwrap();
    assert!(store_measured(&engine.db, &engine.new_ground, generation, &measured).unwrap());
    measured.decoded
}

fn library_of_fifty(engine: &mut PersistentEngine) {
    for n in 0..50u32 {
        // Each on a tile row of its own, far from the row the arrivals use.
        store_activity(
            engine,
            &format!("far{n:02}"),
            1_000 + i64::from(n),
            row_of_tiles_at(ROW + 1_000 + n * 10, 0, 6),
        );
    }
    refresh_owed(engine);
}

#[test]
fn a_newest_activity_on_other_ground_decodes_only_its_own_track() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    library_of_fifty(&mut engine);
    assert_eq!(table(&engine).len(), 50);

    store_activity(&mut engine, "arrival", 9_000, row_of_tiles(0, 5));

    assert_eq!(refresh_owed(&engine), 1);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "arrival"), Some((5, 5)));
}

#[test]
fn a_newest_activity_decodes_the_earlier_tracks_that_touch_it() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    library_of_fifty(&mut engine);
    store_activity(&mut engine, "near_a", 2_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "near_b", 2_100, row_of_tiles(3, 5));
    refresh_owed(&engine);

    store_activity(&mut engine, "arrival", 9_000, row_of_tiles(2, 8));

    assert_eq!(refresh_owed(&engine), 3);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "arrival"), Some((8, 2)));
}

#[test]
fn an_old_arrival_measures_again_the_later_activities_it_touches() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    library_of_fifty(&mut engine);
    store_activity(&mut engine, "later_a", 5_000, row_of_tiles(0, 6));
    store_activity(&mut engine, "later_b", 6_000, row_of_tiles(10, 6));
    refresh_owed(&engine);
    assert_eq!(stored(&engine, "later_a"), Some((6, 6)));

    store_activity(&mut engine, "backfilled", 3_000, row_of_tiles(4, 4));

    let decoded = refresh_owed(&engine);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "later_a"), Some((6, 4)));
    assert_eq!(stored(&engine, "later_b"), Some((6, 6)));
    assert!(decoded <= 3, "decoded {decoded} tracks");
}

#[test]
fn an_overlapping_arrival_between_two_others_matches_the_whole_pass() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "early", 1_000, row_of_tiles(0, 6));
    store_activity(&mut engine, "late", 3_000, row_of_tiles(4, 8));
    refresh_owed(&engine);

    store_activity(&mut engine, "middle", 2_000, row_of_tiles(2, 6));

    refresh_owed(&engine);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "late"), Some((8, 4)));
}

#[test]
fn a_library_with_nothing_measured_takes_the_whole_pass() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "a", 1_000, row_of_tiles(0, 4));
    store_activity(&mut engine, "b", 2_000, row_of_tiles(2, 4));

    assert_eq!(refresh_owed(&engine), 2);
    assert_eq!(table(&engine), whole_pass(&engine));
}

#[test]
fn after_a_removal_the_table_equals_a_whole_pass() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    library_of_fifty(&mut engine);
    store_activity(&mut engine, "first", 2_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "second", 3_000, row_of_tiles(0, 5));
    refresh_owed(&engine);

    engine.remove_activity("first").unwrap();
    refresh_owed(&engine);

    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "second"), Some((5, 5)));
}

#[test]
fn a_stale_partial_measurement_is_refused() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    refresh_owed(&engine);
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    let before = engine.new_ground.generation();
    let stale = measure_owed(&engine.db).unwrap();

    engine.remove_activity("first").unwrap();

    assert!(!store_measured(&engine.db, &engine.new_ground, before, &stale).unwrap());
}

#[test]
fn replacing_a_track_on_other_ground_owes_the_values_it_changes() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    refresh_owed(&engine);
    assert_eq!(stored(&engine, "second"), Some((5, 0)));

    engine
        .add_activities_batch(vec![(
            "first".to_string(),
            row_of_tiles(20, 5),
            "Ride".to_string(),
        )])
        .unwrap();

    assert_eq!(owed_count(&engine.db).unwrap(), 2);
    refresh_owed(&engine);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "second"), Some((5, 5)));
}

#[test]
fn reingesting_an_identical_track_owes_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    refresh_owed(&engine);

    engine
        .add_activities_batch(vec![(
            "first".to_string(),
            row_of_tiles(0, 5),
            "Ride".to_string(),
        )])
        .unwrap();

    assert_eq!(owed_count(&engine.db).unwrap(), 0);
    assert_eq!(stored(&engine, "second"), Some((5, 0)));
}

/// A ride with a body, as a phone save writes it.
fn saved_body(id: &str) -> crate::FfiActivityBody {
    crate::FfiActivityBody {
        activity_id: id.into(),
        date: 1_767_340_800.0,
        raw: format!(
            r#"{{"id":"{id}","start_date_local":"2026-01-02T08:00:00","type":"Ride","distance":738.0,"moving_time":578}}"#
        ),
    }
}

fn no_series() -> crate::persistence::activities::FileSeries<'static> {
    crate::persistence::activities::FileSeries {
        streams: &[],
        clock: &[],
        origin: crate::persistence::Origin::PHONE,
    }
}

#[test]
fn a_provisional_save_over_a_known_track_owes_the_values_it_changes() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    refresh_owed(&engine);

    engine
        .save_provisional_activity("first", row_of_tiles(20, 5), &saved_body("first"))
        .unwrap();

    assert_eq!(owed_count(&engine.db).unwrap(), 2);
    refresh_owed(&engine);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "second"), Some((5, 5)));
}

#[test]
fn a_file_series_replacement_owes_the_values_it_changes() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .save_provisional_activity("first", row_of_tiles(0, 5), &saved_body("first"))
        .unwrap();
    engine
        .update_activity_metadata("first", Some(1_000), Some("first"), None, None)
        .unwrap();
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    refresh_owed(&engine);
    assert_eq!(stored(&engine, "second"), Some((5, 0)));

    assert!(
        engine
            .replace_file_series_for_row("first", &row_of_tiles(20, 5), &no_series())
            .unwrap()
    );

    assert_eq!(owed_count(&engine.db).unwrap(), 2);
    refresh_owed(&engine);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "second"), Some((5, 5)));
}

#[test]
fn a_file_series_with_the_same_track_owes_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .save_provisional_activity("first", row_of_tiles(0, 5), &saved_body("first"))
        .unwrap();
    engine
        .update_activity_metadata("first", Some(1_000), Some("first"), None, None)
        .unwrap();
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    refresh_owed(&engine);

    assert!(
        engine
            .replace_file_series_for_row("first", &row_of_tiles(0, 5), &no_series())
            .unwrap()
    );

    assert_eq!(owed_count(&engine.db).unwrap(), 0);
    assert_eq!(stored(&engine, "second"), Some((5, 0)));
}

#[test]
fn a_fuller_refill_owes_the_values_its_longer_track_changes() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .save_provisional_activity("first", row_of_tiles(20, 3), &saved_body("first"))
        .unwrap();
    engine
        .update_activity_metadata("first", Some(1_000), Some("first"), None, None)
        .unwrap();
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    refresh_owed(&engine);
    assert_eq!(stored(&engine, "second"), Some((5, 5)));

    assert!(
        engine
            .refill_row(
                "first",
                &row_of_tiles(0, 8),
                // The refill writes the body's date, so it must keep the ride's start.
                &crate::FfiActivityBody {
                    date: 1_000.0,
                    ..saved_body("first")
                },
                &no_series()
            )
            .unwrap()
    );

    assert_eq!(owed_count(&engine.db).unwrap(), 2);
    refresh_owed(&engine);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "second"), Some((5, 0)));
}

#[test]
fn restoring_an_unreadable_track_owes_the_ground_it_gives_back() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    engine
        .db
        .execute(
            "UPDATE gps_tracks SET track_data = x'070707' WHERE activity_id = 'first'",
            [],
        )
        .unwrap();
    refresh_owed(&engine);
    assert_eq!(stored(&engine, "second"), Some((5, 5)));

    engine
        .restore_stored_track("first", &row_of_tiles(0, 5), None)
        .unwrap();

    assert_eq!(owed_count(&engine.db).unwrap(), 2);
    refresh_owed(&engine);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "second"), Some((5, 0)));
}

#[test]
fn rederiving_a_track_on_other_ground_owes_the_values_it_changes() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    store_activity(&mut engine, "first", 1_000, row_of_tiles(0, 5));
    store_activity(&mut engine, "second", 2_000, row_of_tiles(0, 5));
    refresh_owed(&engine);

    engine
        .rederive_stored_track(
            "first",
            &row_of_tiles(20, 5),
            &[],
            crate::persistence::Origin::PHONE,
        )
        .unwrap();

    assert_eq!(owed_count(&engine.db).unwrap(), 2);
    refresh_owed(&engine);
    assert_eq!(table(&engine), whole_pass(&engine));
    assert_eq!(stored(&engine, "second"), Some((5, 5)));
}
