//! Scenario: an intervals.icu library whose streams were stored before the
//! per-ride figures were kept as streams were written.
//!
//! Expected behaviour: the backfill summarises each such activity once, in
//! every library, and leaves alone one with nothing to summarise and one with
//! a row.

use super::super::curves_local::{rides_ending, stored_curve};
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

/// Scenario: a ride with a power meter arrived typed as a run, so it holds a
/// pace row and no power row, and the athlete has corrected it to a ride.
///
/// Expected behaviour: it is owed its power figures, since a row of the old
/// sport's kind is no figure of the new one, and the pass stores them.
#[test]
fn a_row_of_the_old_sports_kind_does_not_stand_for_the_new_sports() {
    let (_dir, mut engine) = engine();
    add(&engine, "i-retyped", "Ride", AT, 300.0);
    engine
        .db
        .execute(
            "UPDATE activity_curves SET kind = 'pace' WHERE activity_id = 'i-retyped'
                AND kind = 'power'",
            [],
        )
        .unwrap();

    assert_eq!(owed_ids(&engine.db).unwrap(), ["i-retyped"]);

    let mut attempted = HashSet::new();
    engine
        .backfill_curve_figures_page(&mut attempted, PAGE)
        .unwrap();

    let power: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM activity_curves
              WHERE activity_id = 'i-retyped' AND kind = 'power'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(power, 1);
    assert!(owed_ids(&engine.db).unwrap().is_empty());
}

/// Scenario: a ride whose power meter read zero all the way. The streams
/// were read and hold no figure.
///
/// Expected behaviour: one pass settles it, so it is not owed again. The empty
/// row it leaves shows no figure and moves no window's earliest date, and real
/// watts stored later give it one. A series that will not decode is not a
/// reading of zero: that activity stays owed.
#[test]
fn an_activity_whose_streams_hold_only_zero_watts_is_settled_by_one_pass() {
    let (_dir, mut engine) = engine();
    add(&engine, "i-real", "Ride", AT, 250.0);
    add(&engine, "i-flat", "Ride", AT - 86_400, 0.0);
    forget_figures(&engine);
    assert_eq!(owed_ids(&engine.db).unwrap().len(), 2);

    let mut attempted = HashSet::new();
    let (tried, stored) = engine
        .backfill_curve_figures_page_counted(&mut attempted, PAGE)
        .unwrap();

    assert_eq!((tried, stored), (2, 1));
    assert!(owed_ids(&engine.db).unwrap().is_empty());
    assert_eq!(stored_curve(&engine.db, "i-flat", "power").unwrap(), None);
    let (rides, window) = rides_ending(&engine.db, "power", "Ride", 0, AT + 1).unwrap();
    assert_eq!(rides.len(), 1);
    assert_eq!(window.earliest, AT);

    let time: Vec<f64> = (0..1300).map(f64::from).collect();
    engine
        .store_trackless_streams(
            "i-flat",
            &[stream("time", time), stream("watts", vec![300.0; 1300])],
        )
        .unwrap();
    assert!(
        stored_curve(&engine.db, "i-flat", "power")
            .unwrap()
            .is_some()
    );
}

#[test]
fn a_series_that_will_not_decode_leaves_the_activity_owed() {
    let (_dir, mut engine) = engine();
    add(&engine, "i-torn", "Ride", AT, 250.0);
    forget_figures(&engine);
    engine
        .db
        .execute(
            "UPDATE activity_streams SET data = x'ff' WHERE activity_id = 'i-torn' AND kind = 'watts'",
            [],
        )
        .unwrap();

    let mut attempted = HashSet::new();
    engine
        .backfill_curve_figures_page(&mut attempted, PAGE)
        .unwrap();

    assert_eq!(owed_ids(&engine.db).unwrap(), ["i-torn"]);
}

#[test]
fn a_garmin_only_librarys_activity_stored_before_the_hook_is_owed() {
    let (_dir, engine) = engine();
    add(&engine, "src-g1", "Ride", AT, 250.0);
    assert!(owed_ids(&engine.db).unwrap().is_empty());

    forget_figures(&engine);

    assert_eq!(owed_ids(&engine.db).unwrap(), ["src-g1"]);
}
