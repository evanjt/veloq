//! A stored track that will not decode is never absorbed as an empty one.
//!
//! Detection abandons the run only when
//! enough of the library is unreadable to rule out isolated rot, the heatmap
//! redraws the tiles an unreadable activity reaches without paying a full pass
//! per launch, and both exports name every omission.
//!
//! Run: `cargo test --test persistence -p veloqrs -- corrupt_pool::`

use rusqlite::{Connection, OptionalExtension, params};
use std::path::PathBuf;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;

/// Not framed postcard, not unframed postcard, not an rmp array header: no
/// container claims it, so every decode path must report it as unreadable.
const UNDECODABLE: &[u8] = &[0x7f, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07];

const ABANDONED_POOL_KEY: &str = "detection_abandoned_pool";

fn track(seed: usize, n: usize) -> Vec<GpsPoint> {
    (0..n)
        .map(|i| GpsPoint {
            latitude: 46.2 + i as f64 * 0.000_09 + seed as f64 * 0.000_001,
            longitude: 7.36 - i as f64 * 0.000_113 + seed as f64 * 0.000_001,
            elevation: None,
        })
        .collect()
}

struct Setup {
    engine: PersistentEngine,
    raw: Connection,
    _dir: TempDir,
}

fn setup(activities: usize) -> Setup {
    let dir = TempDir::new().expect("temp dir");
    let path: PathBuf = dir.path().join("test.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine new");
    let batch: Vec<(String, Vec<GpsPoint>, String)> = (0..activities)
        .map(|i| (format!("a{i}"), track(i, 80), "Ride".to_string()))
        .collect();
    engine.add_activities_batch(batch).expect("add activities");
    let raw = Connection::open(&path).expect("raw open");
    Setup {
        engine,
        raw,
        _dir: dir,
    }
}

impl Setup {
    fn set_blob(&self, id: &str, blob: &[u8]) {
        let n = self
            .raw
            .execute(
                "UPDATE gps_tracks SET track_data = ? WHERE activity_id = ?",
                params![blob, id],
            )
            .expect("blob update");
        assert_eq!(n, 1, "expected one gps_tracks row for {id}");
    }

    fn corrupt(&self, id: &str) {
        self.set_blob(id, UNDECODABLE);
    }

    fn record(&self, key: &str) -> Option<serde_json::Value> {
        self.raw
            .query_row(
                "SELECT value FROM schema_info WHERE key = ?",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .expect("schema_info read")
            .map(|v| serde_json::from_str(&v).expect("record json"))
    }
}

// ------------------------------------------------------------ detection

#[test]
fn warm_detect_accepts_the_same_bad_rows_the_cold_detect_did() {
    let _serial_state = crate::serial_state();
    let mut s = setup(100);
    for i in 0..100 {
        let mut points = track(i % 10, 80);
        let place = (i / 10) as f64 * 10.0;
        for point in &mut points {
            point.latitude -= place;
        }
        s.engine
            .add_activity(format!("a{i}"), points, "Ride".to_string())
            .expect("move activity to its cluster");
    }
    for i in 0..8 {
        s.corrupt(&format!("a{i}"));
    }

    let cold = s.engine.detect_sections_background();
    let (result, cache) = cold.recv_with_cache();
    let (sections, processed_ids) = result.expect("cold detect must accept eight bad rows in 100");
    s.engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply cold detect");
    s.engine
        .save_processed_activity_ids(&processed_ids)
        .expect("save cold detect ids");

    let mut points = track(2, 80);
    for point in &mut points {
        point.latitude -= 10.0;
    }
    s.engine
        .add_activity("new".to_string(), points, "Ride".to_string())
        .expect("add nearby ride");
    let warm = s.engine.detect_sections_background();
    let (result, cache) = warm.recv_with_cache();
    let (sections, processed_ids) =
        result.expect("warm detect must accept the same eight bad rows");
    s.engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply warm detect");
    s.engine
        .save_processed_activity_ids(&processed_ids)
        .expect("save warm detect ids");
}

#[test]
fn a_narrowed_unreadable_track_does_not_abandon_the_run() {
    let _serial_state = crate::serial_state();
    let mut s = setup(20);
    let cold = s.engine.detect_sections_background();
    let (result, cache) = cold.recv_with_cache();
    let (sections, ids) = result.expect("cold detect");
    s.engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply cold detect");
    s.engine
        .save_processed_activity_ids(&ids)
        .expect("save ids");
    let mut before = serde_json::to_value(s.engine.get_sections()).expect("cold catalogue");
    for section in before.as_array_mut().expect("cold sections") {
        section
            .as_object_mut()
            .expect("cold section")
            .remove("rank");
    }

    let mut far = track(0, 80);
    for point in &mut far {
        point.latitude -= 30.0;
    }
    s.engine
        .add_activity("new".to_string(), far, "Ride".to_string())
        .expect("new ride");
    s.corrupt("new");

    let warm = s.engine.detect_sections_background();
    let (result, cache) = warm.recv_with_cache();
    let (sections, ids) = result.expect("one corrupt row in 21 must not abandon detection");
    s.engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply warm detect");
    s.engine
        .save_processed_activity_ids(&ids)
        .expect("save ids");

    let mut after = serde_json::to_value(s.engine.get_sections()).expect("warm catalogue");
    for section in after.as_array_mut().expect("warm sections") {
        section
            .as_object_mut()
            .expect("warm section")
            .remove("rank");
    }
    assert_eq!(after, before, "the catalogue is retained");
    assert!(!s.engine.detection_owed(), "the new id is processed");
}

/// Scenario: the whole pool is unreadable, the shape a codec change takes.
/// Expected behaviour: the run is abandoned rather than cutting a catalogue
/// over a corpus smaller than the library. The worker sends nothing, so the
/// poll reports a dead worker and the stored catalogue stands.
#[test]
fn an_unreadable_pool_abandons_the_detect() {
    let _serial_state = crate::serial_state();
    let mut s = setup(12);
    for i in 0..12 {
        s.corrupt(&format!("a{i}"));
    }

    let handle = s.engine.detect_sections_background();
    assert!(
        handle.recv().is_err(),
        "an unreadable pool must not yield a catalogue"
    );

    assert!(
        s.record(ABANDONED_POOL_KEY).is_some(),
        "the abandoned pool must be named so the next sync can recognise it"
    );
}

// ------------------------------------------------------------ heatmap
