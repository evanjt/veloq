//! Elevation on the ingest path.
//!
//! Per-point elevation has two consumers in the unified detector. The lift veto
//! raises no candidate unless at least two points carry one. The level test in
//! the same-traffic pass segmenter treats a missing elevation as the same level,
//! so absence merges stacked ground rather than leaving it undecided.
//!
//! Expected behaviour: a stored track round-trips its elevation, and a lift
//! candidate needs point elevation to be raised.

use tempfile::TempDir;
use veloqrs::persistence::ElevationSeries;
use veloqrs::{GpsPoint, PersistentEngine};

const METRES_PER_DEGREE_LAT: f64 = 111_132.0;

/// A straight climbing line: 100 points, 10 m apart, 50 percent grade. Clears
/// `lift_span_m` 300, `lift_min_grade` 0.22 and `lift_min_straight` 0.975 with
/// margin, so a tunables change moves the veto threshold without turning the
/// elevation assertion below red.
fn climbing_line(with_elevation: bool) -> Vec<GpsPoint> {
    let step = 10.0 / METRES_PER_DEGREE_LAT;
    (0..100)
        .map(|i| {
            let lat = 46.0 + i as f64 * step;
            if with_elevation {
                GpsPoint::with_elevation(lat, 7.0, 1000.0 + i as f64 * 5.0)
            } else {
                GpsPoint::new(lat, 7.0)
            }
        })
        .collect()
}

#[test]
fn stored_track_round_trips_elevation() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("engine.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();

    engine
        .add_activity(
            "climb-1".to_string(),
            climbing_line(true),
            "Ride".to_string(),
        )
        .unwrap();

    let loaded = engine.get_gps_track("climb-1").unwrap();
    assert_eq!(loaded.len(), 100);
    assert_eq!(loaded[0].elevation, Some(1000.0));
    assert_eq!(loaded[99].elevation, Some(1495.0));
}

/// Adding elevation by re-ingesting the whole track replaces the coordinates
/// the catalogue was derived from, so the activity is evicted from the
/// processed set and every section on it is re-derived. Splicing writes the
/// points the device already holds, so nothing is invalidated.
#[test]
fn a_splice_is_not_a_mutation_and_a_re_ingest_is() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("engine.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();

    let flat = climbing_line(false);
    let elevations: Vec<f64> = (0..flat.len()).map(|i| 1000.0 + i as f64 * 5.0).collect();
    for id in ["spliced", "re-ingested"] {
        engine
            .add_activity(id.to_string(), flat.clone(), "Ride".to_string())
            .unwrap();
    }
    engine
        .save_processed_activity_ids(&["spliced".to_string(), "re-ingested".to_string()])
        .unwrap();
    // The stored track is the quantised one, which is what a splice must
    // reproduce coordinate for coordinate.
    let stored = engine.get_gps_track("spliced").unwrap();

    assert!(
        engine
            .splice_track_elevation("spliced", &elevations, ElevationSeries::Device)
            .unwrap()
    );
    engine
        .add_activity(
            "re-ingested".to_string(),
            climbing_line(true),
            "Ride".to_string(),
        )
        .unwrap();

    assert!(
        processed(&path, "spliced"),
        "a splice must not re-derive the catalogue"
    );
    assert!(
        !processed(&path, "re-ingested"),
        "a replaced track must re-derive the catalogue"
    );

    let loaded = engine.get_gps_track("spliced").unwrap();
    assert_eq!(loaded.len(), stored.len());
    for (was, now) in stored.iter().zip(&loaded) {
        assert_eq!((was.latitude, was.longitude), (now.latitude, now.longitude));
    }
    assert_eq!(loaded[0].elevation, Some(1000.0));
}

/// The processed set on a second connection, so an assertion cannot be
/// satisfied by an in-memory value the database never received.
/// Scenario: a library upgraded from 0.3.x holds a track as full-precision
/// rmp, and the elevation backfill splices elevation onto it.
///
/// Expected behaviour: the coordinates read the same before and after the
/// splice, to the bit.
#[test]
fn splicing_a_legacy_track_moves_no_coordinate() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("engine.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();

    let legacy: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint::new(46.123_456_78 + i as f64 * 0.000_123_456_7, 7.123_456_78))
        .collect();
    engine
        .add_activity("legacy".to_string(), legacy.clone(), "Ride".to_string())
        .unwrap();
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute(
            "UPDATE gps_tracks SET track_data = ?1 WHERE activity_id = 'legacy'",
            rusqlite::params![rmp_serde::to_vec(&legacy).unwrap()],
        )
        .unwrap();

    let before = engine.get_gps_track("legacy").unwrap();
    let elevations: Vec<f64> = (0..legacy.len()).map(|i| 500.0 + i as f64).collect();
    assert!(
        engine
            .splice_track_elevation("legacy", &elevations, ElevationSeries::Device)
            .unwrap()
    );
    let after = engine.get_gps_track("legacy").unwrap();

    assert_eq!(before.len(), after.len());
    for (was, now) in before.iter().zip(&after) {
        assert_eq!(was.latitude.to_bits(), now.latitude.to_bits());
        assert_eq!(was.longitude.to_bits(), now.longitude.to_bits());
    }
    assert_eq!(after[0].elevation, Some(500.0));
}

fn processed(path: &std::path::Path, id: &str) -> bool {
    let conn = rusqlite::Connection::open(path).expect("reopen database");
    conn.query_row(
        "SELECT COUNT(*) FROM processed_activities WHERE activity_id = ?1",
        rusqlite::params![id],
        |row| row.get::<_, i64>(0),
    )
    .expect("read processed set")
        > 0
}
