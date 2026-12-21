//! Scenario: a track's elevation is what its device recorded. An earlier build
//! stored upstream's corrected series where it found one, and before that a
//! series nothing named.
//!
//! Expected behaviour: a pass names what it stores, and the settle puts the
//! recorded series on every older track in place: no coordinate moves, nothing
//! enters the elevation queue, and what is measured from the elevation follows.
//! Until it has settled, a track on the corrected series offers none.

use super::*;
use crate::net::connectivity;
use crate::persistence::{ELEVATION_SOURCE_DEVICE, ELEVATION_STATE_FETCHED};
use crate::test_globals::{init_global_engine, serial_global_state};
use tempfile::TempDir;

const POINTS: usize = 8;

fn line(seed: f64) -> Vec<GpsPoint> {
    (0..POINTS)
        .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
        .collect()
}

fn heights(base: f64) -> Vec<f64> {
    (0..POINTS).map(|i| base + i as f64 * 1.3).collect()
}

fn elevate(points: &[GpsPoint], series: &[f64]) -> Vec<GpsPoint> {
    points
        .iter()
        .zip(series)
        .map(|(p, e)| GpsPoint::with_elevation(p.latitude, p.longitude, *e))
        .collect()
}

/// A library holding each named track, stored flat.
fn library(ids: &[&str]) -> TempDir {
    let tmp = init_global_engine("elevation_series.db");
    connectivity::reset();
    reset_pause();
    with_persistent_engine(|engine| {
        for (i, id) in ids.iter().enumerate() {
            engine
                .add_activity(id.to_string(), line(i as f64 * 0.01), "Ride".into())
                .expect("add activity");
        }
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    })
    .expect("engine");
    tmp
}

/// A library of tracks a build before the column fetched elevation for:
/// elevated, fetched, and of unknown series.
fn fetched_library(ids: &[&str]) -> TempDir {
    let tmp = library(&[]);
    with_persistent_engine(|engine| {
        for (i, id) in ids.iter().enumerate() {
            let flat = line(i as f64 * 0.01);
            engine
                .add_activity(
                    id.to_string(),
                    elevate(&flat, &heights(500.0)),
                    "Ride".into(),
                )
                .expect("add activity");
        }
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        let states: Vec<(String, u8)> = ids
            .iter()
            .map(|id| (id.to_string(), ELEVATION_STATE_FETCHED))
            .collect();
        engine.record_elevation_state(&states).expect("state");
    })
    .expect("engine");
    tmp
}

fn source(id: &str) -> u8 {
    with_persistent_engine(|e| e.elevation_source_of_track(id))
        .expect("engine")
        .expect("stored")
}

fn state(id: &str) -> u8 {
    let state: i64 = with_persistent_engine(|e| {
        e.db.query_row(
            "SELECT elevation_state FROM gps_tracks WHERE activity_id = ?1",
            params![id],
            |row| row.get(0),
        )
    })
    .expect("engine")
    .expect("stored");
    u8::try_from(state).expect("a state")
}

fn blob(id: &str) -> Vec<u8> {
    with_persistent_engine(|e| {
        e.db.query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            params![id],
            |row| row.get(0),
        )
    })
    .expect("engine")
    .expect("blob")
}

fn owed() -> Vec<String> {
    with_persistent_engine(|e| e.tracks_owed_elevation_source())
        .expect("engine")
        .expect("queue")
}

fn walk_asking(answer: impl Fn(&str, Ask) -> Fetched) -> SourceWalk {
    let queue = owed();
    resolve_sources_with(
        engine_install(),
        &queue,
        || true,
        |ids, ask| ids.iter().map(|id| (id.clone(), answer(id, ask))).collect(),
    )
}

fn walk(answer: impl Fn(&str) -> Fetched) -> SourceWalk {
    walk_asking(|id, _| answer(id))
}

/// Scenario: upstream answers with the series the stored points carry.
/// Expected behaviour: the series is recorded and not a byte of the track
/// moves.
#[test]
fn a_track_carrying_the_answered_series_records_it_and_keeps_its_points() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["valley"]);
    let before = blob("valley");

    let walked = walk(|_| Fetched::Altitudes(heights(500.0)));

    assert_eq!(walked.recorded, 1);
    assert_eq!(source("valley"), ELEVATION_SOURCE_DEVICE);
    assert_eq!(state("valley"), ELEVATION_STATE_FETCHED);
    assert_eq!(blob("valley"), before, "the points are left as they are");
    assert!(owed().is_empty());
}
