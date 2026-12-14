//! Scenario: a climbing best keeps to the corrected series, so every track the
//! backfill writes, and every track it wrote before the engine recorded the
//! series, has to say which series its points carry.
//!
//! Expected behaviour: the reducers keep the series `parse_streams` chose, a
//! pass records it with the points, and the walk over older tracks records it
//! only when the points carry what upstream answers with.

use super::*;
use crate::net::connectivity;
use crate::persistence::{
    ELEVATION_SOURCE_CORRECTED, ELEVATION_SOURCE_DEVICE, ELEVATION_SOURCE_UNKNOWN,
    ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNKNOWN,
};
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

fn parsed(fixed: bool) -> ParsedStreams {
    ParsedStreams {
        latlng: line(0.0)
            .iter()
            .map(|p| [p.latitude, p.longitude])
            .collect(),
        altitude: heights(500.0),
        altitude_is_fixed: fixed,
        ..ParsedStreams::default()
    }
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

fn walk(answer: impl Fn(&str) -> Fetched) -> SourceWalk {
    let queue = owed();
    resolve_sources_with(
        engine_install(),
        &queue,
        || true,
        |ids| ids.iter().map(|id| (id.clone(), answer(id))).collect(),
    )
}

#[test]
fn the_reducers_keep_the_series_parse_streams_chose() {
    assert!(matches!(
        reduce(parsed(true)),
        Fetched::Elevated(_, ElevationSeries::Corrected, _)
    ));
    assert!(matches!(
        reduce(parsed(false)),
        Fetched::Elevated(_, ElevationSeries::Device, _)
    ));
    assert!(matches!(
        reduce_altitudes(Some(parsed(true))),
        Fetched::Altitudes(_, ElevationSeries::Corrected)
    ));
    assert!(matches!(
        reduce_altitudes(Some(parsed(false))),
        Fetched::Altitudes(_, ElevationSeries::Device)
    ));
}

/// Scenario: one track takes the splice from the device series, the other
/// was re-processed upstream and comes back whole with the corrected one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_records_the_series_of_each_track_it_elevates() {
    let _serial = serial_global_state();
    let _dir = library(&["spliced", "replaced"]);
    let queue: Vec<(String, String)> = ["spliced", "replaced"]
        .iter()
        .map(|id| (id.to_string(), "Ride".to_string()))
        .collect();

    drain_queue_with(engine_install(), &queue, true, |ids, ask| {
        ids.iter()
            .map(|id| {
                let answer = match (id.as_str(), ask) {
                    ("spliced", _) => Fetched::Altitudes(heights(700.0), ElevationSeries::Device),
                    (_, Ask::Elevation) => {
                        Fetched::Altitudes(vec![1.0; POINTS + 2], ElevationSeries::Device)
                    }
                    (_, Ask::Track | Ask::Wide) => Fetched::Elevated(
                        elevate(&line(0.01), &heights(800.0)),
                        ElevationSeries::Corrected,
                        Vec::new(),
                    ),
                };
                (id.clone(), answer)
            })
            .collect()
    });

    assert_eq!(state("spliced"), ELEVATION_STATE_FETCHED);
    assert_eq!(source("spliced"), ELEVATION_SOURCE_DEVICE);
    assert_eq!(state("replaced"), ELEVATION_STATE_FETCHED);
    assert_eq!(source("replaced"), ELEVATION_SOURCE_CORRECTED);
}

/// Only a fetched track of unknown series is owed the read. A track still
/// owed elevation goes through the backfill, and one whose series is known
/// has nothing to settle.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_series_queue_holds_only_fetched_tracks_of_unknown_series() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["owed", "known", "demo-ride"]);
    with_persistent_engine(|e| {
        e.add_activity("flat".into(), line(0.5), "Ride".into())
            .expect("add flat");
        e.record_elevation_source(&[("known".to_string(), ELEVATION_SOURCE_CORRECTED)])
            .expect("source");
    })
    .expect("engine");

    assert_eq!(owed(), vec!["owed".to_string()]);
}

/// Scenario: upstream answers with the series the stored points carry.
/// Expected behaviour: the series is recorded and not a byte of the track
/// moves.
#[test]
fn a_track_carrying_the_answered_series_records_it_and_keeps_its_points() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["valley"]);
    let before = blob("valley");

    let walked = walk(|_| Fetched::Altitudes(heights(500.0), ElevationSeries::Device));

    assert_eq!(walked.recorded, 1);
    assert_eq!(source("valley"), ELEVATION_SOURCE_DEVICE);
    assert_eq!(state("valley"), ELEVATION_STATE_FETCHED);
    assert_eq!(blob("valley"), before, "the points are left as they are");
    assert!(owed().is_empty());
}

/// Scenario: upstream now answers with a series the stored points do not
/// carry, so which one they hold cannot be told.
/// Expected behaviour: the track goes back to the elevation queue, whose
/// splice writes the series a fresh ingest would choose and records it.
#[test]
fn a_track_carrying_another_series_is_handed_back_to_the_backfill() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["ridge"]);

    let walked = walk(|_| Fetched::Altitudes(heights(900.0), ElevationSeries::Corrected));

    assert_eq!(walked.handed_back, 1);
    assert_eq!(state("ridge"), ELEVATION_STATE_UNKNOWN);
    assert_eq!(source("ridge"), ELEVATION_SOURCE_UNKNOWN);
    let queued = with_persistent_engine(|e| e.tracks_missing_elevation())
        .expect("engine")
        .expect("queue");
    assert_eq!(queued, vec![("ridge".to_string(), "Ride".to_string())]);
    assert!(owed().is_empty());
}

/// Scenario: upstream answers about the activity with no altitude to
/// compare, on every pass.
/// Expected behaviour: each answer counts against the track, which leaves
/// the series queue at the limit and stays unknown and fetched.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_upstream_never_answers_for_leaves_the_series_queue() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["quiet"]);

    for asked in 1..=ELEVATION_ATTEMPT_LIMIT {
        assert_eq!(owed(), vec!["quiet".to_string()], "owed before ask {asked}");
        let walked = walk(|_| Fetched::NoAltitude);
        assert_eq!(walked.unanswered, 1);
    }

    assert!(owed().is_empty());
    assert_eq!(source("quiet"), ELEVATION_SOURCE_UNKNOWN);
    assert_eq!(state("quiet"), ELEVATION_STATE_FETCHED);
}

/// A refused connection and a rejected credential say nothing about the
/// track, so neither counts against it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_ask_counts_nothing_and_a_rejected_credential_stops_the_walk() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["offline"]);

    let walked = walk(|_| Fetched::Failed(NetError::Transport("reset".into())));
    assert_eq!(walked, SourceWalk::default());
    assert!(!walked.unauthorized);

    let walked = walk(|_| Fetched::Failed(NetError::Unauthorized));
    assert!(walked.stopped);
    assert!(walked.unauthorized);
    assert_eq!(owed(), vec!["offline".to_string()], "still owed");
    assert_eq!(source("offline"), ELEVATION_SOURCE_UNKNOWN);
}
