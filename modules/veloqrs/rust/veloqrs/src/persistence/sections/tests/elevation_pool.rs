//! The pool a detect reads while elevation is still owed.
//!
//! A pool that mixes tracks with elevation and tracks without lets a flat
//! track veto a real climb, so while the elevation download can still run a
//! detect reads only the tracks whose elevation is decided, and leaves the
//! others unprocessed for the next detect.

use tempfile::TempDir;
use tracematch::GpsPoint;

use crate::persistence::{ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNKNOWN, PersistentEngine};

fn ride(lat: f64) -> Vec<GpsPoint> {
    (0..40)
        .map(|i| GpsPoint::new(lat + f64::from(i) * 0.000_1, 7.0))
        .collect()
}

fn store(engine: &mut PersistentEngine, id: &str, lat: f64, state: u8) {
    engine
        .add_activity(id.into(), ride(lat), "Ride".into())
        .expect("add_activity");
    engine
        .record_elevation_state(&[(id.to_string(), state)])
        .expect("record_elevation_state");
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

fn library(dir: &TempDir) -> PersistentEngine {
    let mut engine =
        PersistentEngine::new(dir.path().join("pool.db").to_str().unwrap()).expect("engine");
    for (id, lat, state) in [
        ("a1", 46.0, ELEVATION_STATE_FETCHED),
        ("a2", 46.1, ELEVATION_STATE_FETCHED),
        ("a3", 46.2, ELEVATION_STATE_FETCHED),
        ("b1", 46.3, ELEVATION_STATE_UNKNOWN),
        ("b2", 46.4, ELEVATION_STATE_UNKNOWN),
    ] {
        store(&mut engine, id, lat, state);
    }
    engine
}

fn detect(engine: &mut PersistentEngine) -> Vec<String> {
    let handle = engine.detect_sections_background();
    let (sections, mut processed) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).expect("apply_sections");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save_processed_activity_ids");
    processed.sort();
    processed
}

/// Scenario: five tracks, two with elevation unknown, and the download able to run.
/// Expected behaviour: the detect reads and processes three, and the next
/// detect after the other two are decided reads all five.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_owed_track_is_left_out_and_unprocessed_until_decided() {
    let _serial = crate::test_globals::serial_global_state();
    let _creds = crate::net::sync::test_credentials();
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir);

    assert_eq!(detect(&mut engine), ["a1", "a2", "a3"]);
    assert!(!engine.processed_activity_ids.contains("b1"));
    assert!(!engine.processed_activity_ids.contains("b2"));
    assert_eq!(engine.detect_pool_ids(), ["a1", "a2", "a3"]);

    engine
        .record_elevation_state(&[
            ("b1".to_string(), ELEVATION_STATE_FETCHED),
            (
                "b2".to_string(),
                crate::persistence::ELEVATION_STATE_UNAVAILABLE,
            ),
        ])
        .expect("record_elevation_state");
    assert_eq!(detect(&mut engine), ["a1", "a2", "a3", "b1", "b2"]);
}

/// Scenario: a track nobody can ask about, because no credential is held.
/// Expected behaviour: nothing is owed, so the pool is the whole library and
/// a library that never updates is not starved of sections.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn nothing_is_held_out_when_the_download_cannot_run() {
    let _serial = crate::test_globals::serial_global_state();
    crate::net::sync::clear_test_credentials();
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir);

    assert_eq!(detect(&mut engine), ["a1", "a2", "a3", "b1", "b2"]);
}

/// Scenario: a library of only owed tracks.
/// Expected behaviour: the pool is empty and nothing is marked processed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_wholly_owed_has_an_empty_pool() {
    let _serial = crate::test_globals::serial_global_state();
    let _creds = crate::net::sync::test_credentials();
    let dir = TempDir::new().expect("tempdir");
    let mut engine =
        PersistentEngine::new(dir.path().join("owed.db").to_str().unwrap()).expect("engine");
    store(&mut engine, "b1", 46.0, ELEVATION_STATE_UNKNOWN);

    assert!(engine.detect_pool_ids().is_empty());
    assert!(!engine.processed_activity_ids.contains("b1"));
}

/// Scenario: credentials held and every track owed its elevation, so the pool
/// is empty and no track is read.
/// Expected behaviour: the detect answers with an empty catalogue, does not
/// report aborted, and records no abandoned pool.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_wholly_owed_library_detects_without_abandoning_the_pool() {
    let _serial = crate::test_globals::serial_global_state();
    let _creds = crate::net::sync::test_credentials();
    let dir = TempDir::new().expect("tempdir");
    let mut engine =
        PersistentEngine::new(dir.path().join("owed.db").to_str().unwrap()).expect("engine");
    store(&mut engine, "b1", 46.0, ELEVATION_STATE_UNKNOWN);
    store(&mut engine, "b2", 46.1, ELEVATION_STATE_UNKNOWN);

    let handle = engine.detect_sections_background();
    let progress = handle.progress.clone();
    let (sections, processed) = handle
        .recv()
        .expect("the detect answers rather than abandoning the pool");

    assert_ne!(progress.get_phase(), "aborted");
    assert!(sections.is_empty());
    assert!(processed.is_empty());
    let abandoned: Option<String> = engine
        .db
        .query_row(
            "SELECT value FROM schema_info WHERE key = ?",
            [super::ABANDONED_POOL_KEY],
            |row| row.get(0),
        )
        .ok();
    assert_eq!(abandoned, None);
}

fn long_ride() -> Vec<GpsPoint> {
    (0..400)
        .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.000_1, 7.0))
        .collect()
}

fn section_riders(engine: &PersistentEngine) -> Vec<String> {
    let mut stmt = engine
        .db
        .prepare("SELECT DISTINCT activity_id FROM section_activities ORDER BY activity_id")
        .expect("prepare");
    stmt.query_map([], |row| row.get::<_, String>(0))
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("rows")
}

/// Scenario: a run starts while one ride is owed its elevation, and the
/// download lands that ride's elevation before the run applies.
/// Expected behaviour: the run keeps the ride off the catalogue as it read it,
/// and the next detect takes it in.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_the_run_held_out_stays_off_the_catalogue_when_its_elevation_lands_mid_run() {
    let _serial = crate::test_globals::serial_global_state();
    let _creds = crate::net::sync::test_credentials();
    let dir = TempDir::new().expect("tempdir");
    let mut engine =
        PersistentEngine::new(dir.path().join("mid.db").to_str().unwrap()).expect("engine");
    for (id, state) in [
        ("a1", ELEVATION_STATE_FETCHED),
        ("a2", ELEVATION_STATE_FETCHED),
        ("a3", ELEVATION_STATE_FETCHED),
        ("b1", ELEVATION_STATE_UNKNOWN),
    ] {
        engine
            .add_activity(id.into(), long_ride(), "Ride".into())
            .expect("add_activity");
        engine
            .record_elevation_state(&[(id.to_string(), state)])
            .expect("record_elevation_state");
    }
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);

    let handle = engine.detect_sections_background();
    engine
        .record_elevation_state(&[("b1".to_string(), ELEVATION_STATE_FETCHED)])
        .expect("record_elevation_state");
    let (answer, cache) = handle.recv_with_cache();
    let (sections, processed) = answer.expect("the detect ran");
    assert!(!sections.is_empty(), "the three rides made no section");
    engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save_processed_activity_ids");

    assert_eq!(section_riders(&engine), ["a1", "a2", "a3"]);
    assert_eq!(detect(&mut engine), ["a1", "a2", "a3", "b1"]);
    assert_eq!(section_riders(&engine), ["a1", "a2", "a3", "b1"]);
}
