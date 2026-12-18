//! Scenario: an intervals.icu library whose streams were stored before the
//! per-ride figures were kept as streams were written.
//!
//! Expected behaviour: the backfill summarises each such activity once, in
//! every library, and leaves alone one with nothing to summarise and one with
//! a row.

use super::*;
use crate::net::types::StreamDto;
use rusqlite::params;
use tempfile::TempDir;

const AT: i64 = 1_700_000_000;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let engine =
        PersistentEngine::new(dir.path().join("curve_backfill.db").to_str().unwrap()).unwrap();
    (dir, engine)
}

fn stream(kind: &str, data: Vec<f64>) -> StreamDto {
    StreamDto {
        kind: kind.into(),
        data: data.into_iter().map(Some).collect(),
        data2: None,
        lists: None,
    }
}

fn add(engine: &PersistentEngine, id: &str, sport: &str, at: i64, watts: f64) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, ?2, 0, 0, 0, 0, ?3, ?1, 0, 0)",
            params![id, sport, at],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, ?3)",
            params![id, at, sport],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    let time: Vec<f64> = (0..1300).map(f64::from).collect();
    engine
        .store_trackless_streams(
            id,
            &[stream("time", time), stream("watts", vec![watts; 1300])],
        )
        .unwrap();
}

fn rows(engine: &PersistentEngine, id: &str) -> i64 {
    engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM activity_curves WHERE activity_id = ?1",
            params![id],
            |row| row.get(0),
        )
        .unwrap()
}

/// What an activity stored before the hook looks like: streams, no row.
fn forget_figures(engine: &PersistentEngine) {
    engine
        .db
        .execute("DELETE FROM activity_curves", [])
        .unwrap();
}

#[test]
fn an_activity_stored_before_the_hook_is_summarised_by_the_pass() {
    let (_dir, mut engine) = engine();
    add(&engine, "i-old", "Ride", AT, 250.0);
    add(&engine, "i-older", "Ride", AT - 86_400, 200.0);
    forget_figures(&engine);
    assert_eq!(owed_ids(&engine.db).unwrap(), ["i-old", "i-older"]);

    let mut attempted = HashSet::new();
    assert_eq!(
        engine
            .backfill_curve_figures_page(&mut attempted, PAGE)
            .unwrap(),
        2
    );

    assert_eq!(rows(&engine, "i-old"), 1);
    assert_eq!(rows(&engine, "i-older"), 1);
    assert!(owed_ids(&engine.db).unwrap().is_empty());
    assert_eq!(
        engine
            .backfill_curve_figures_page(&mut attempted, PAGE)
            .unwrap(),
        0
    );
}

#[test]
fn a_page_takes_the_newest_owed_activities_first_and_no_more_than_its_limit() {
    let (_dir, mut engine) = engine();
    add(&engine, "i-a", "Ride", AT, 250.0);
    add(&engine, "i-b", "Ride", AT - 86_400, 250.0);
    forget_figures(&engine);

    let mut attempted = HashSet::new();
    engine
        .backfill_curve_figures_page(&mut attempted, 1)
        .unwrap();

    assert_eq!(rows(&engine, "i-a"), 1);
    assert_eq!(rows(&engine, "i-b"), 0);
}

#[test]
fn an_activity_with_a_row_or_without_the_streams_is_not_owed() {
    let (_dir, engine) = engine();
    add(&engine, "i-held", "Ride", AT, 250.0);
    add(&engine, "i-swim-less", "Yoga", AT, 250.0);
    engine
        .db
        .execute(
            "DELETE FROM activity_curves WHERE activity_id = 'i-swim-less'",
            [],
        )
        .unwrap();

    assert!(owed_ids(&engine.db).unwrap().is_empty());
}

#[test]
fn an_activity_whose_streams_hold_only_zero_watts_is_tried_once_per_pass() {
    let (_dir, mut engine) = engine();
    add(&engine, "i-flat", "Ride", AT, 0.0);

    let mut attempted = HashSet::new();
    assert_eq!(
        engine
            .backfill_curve_figures_page(&mut attempted, PAGE)
            .unwrap(),
        1
    );
    assert_eq!(rows(&engine, "i-flat"), 0);
    assert_eq!(
        engine
            .backfill_curve_figures_page(&mut attempted, PAGE)
            .unwrap(),
        0
    );
}

#[test]
fn a_garmin_only_librarys_activity_stored_before_the_hook_is_owed() {
    let (_dir, engine) = engine();
    add(&engine, "src-g1", "Ride", AT, 250.0);
    assert!(owed_ids(&engine.db).unwrap().is_empty());

    forget_figures(&engine);

    assert_eq!(owed_ids(&engine.db).unwrap(), ["src-g1"]);
}

/// Waits until a pass started on the global engine has returned.
fn wait_until_idle(running: &AtomicBool) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while running.load(Ordering::SeqCst) {
        assert!(
            std::time::Instant::now() < deadline,
            "the pass never finished"
        );
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// Scenario: an intervals.icu library opened with an activity whose streams
/// were stored before the figures were kept, and the screens listening for the
/// engine to say what moved.
///
/// Expected behaviour: the pass announces that activities were stored once it
/// has kept a figure, and asking again with nothing owed starts nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pass_announces_the_figures_it_kept() {
    use crate::observer::{recorder::Recorder, set_observer};
    use crate::persistence::start::FfiStartOutcome;
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("curve_backfill_announce.db");
    with_persistent_engine(|engine| {
        add(engine, "i-old", "Ride", AT, 250.0);
        forget_figures(engine);
    })
    .unwrap();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    assert_eq!(start_backfill(), FfiStartOutcome::Started);
    wait_until_idle(&RUNNING);
    assert_eq!(recorder.count("activities_stored"), 1);

    assert_eq!(start_backfill(), FfiStartOutcome::NotOwed);
    assert_eq!(recorder.count("activities_stored"), 1);
    set_observer(None);
}

/// Scenario: an activity whose only stream is watts of zero, owed figures and
/// holding nothing the pass can keep.
///
/// Expected behaviour: the pass tries it and stores nothing, so it announces
/// nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_that_keeps_no_figure_announces_nothing() {
    use crate::observer::{recorder::Recorder, set_observer};
    use crate::persistence::start::FfiStartOutcome;
    use crate::persistence::with_persistent_engine;

    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("curve_backfill_silent.db");
    with_persistent_engine(|engine| {
        add(engine, "i-zero", "Ride", AT, 0.0);
        forget_figures(engine);
    })
    .unwrap();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    assert_eq!(start_backfill(), FfiStartOutcome::Started);
    wait_until_idle(&RUNNING);
    assert_eq!(recorder.count("activities_stored"), 0);
    set_observer(None);
}
