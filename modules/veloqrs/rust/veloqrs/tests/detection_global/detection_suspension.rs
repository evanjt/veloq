//! Detection is all-or-nothing against an elevation backfill.
//!
//! A candidate lift span survives when its own track carries no elevation,
//! but a rescuing track without elevation cannot rescue it. Halfway through a
//! backfill a real climb is therefore vetoed as a lift, the spurious section
//! is written, and it takes a durable ledger id that outlives the backfill.
//!
//! This file holds the case of a library the backfill has not started: its
//! tracks read as outstanding and it is not uniformly elevated, and detection
//! still runs on it.
//!
//! Run: `cargo test --test detection_global -p veloqrs -- detection_suspension::`

use std::sync::Mutex;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;

/// Suspension is process-wide, so every test in this binary takes it in turn.
static SERIAL: Mutex<()> = Mutex::new(());

fn serial() -> std::sync::MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

fn track(seed: f64) -> Vec<GpsPoint> {
    (0..40)
        .map(|i| GpsPoint {
            latitude: 10.0 + seed * 0.01 + f64::from(i) * 0.0002,
            longitude: 20.0 + seed * 0.01,
            elevation: None,
        })
        .collect()
}

fn engine_with(ids: &[&str]) -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let mut engine =
        PersistentEngine::new(path.to_str().expect("utf-8 path")).expect("open engine");
    for (i, id) in ids.iter().enumerate() {
        engine
            .add_activity((*id).to_string(), track(i as f64), "Ride".to_string())
            .expect("store activity");
    }
    (dir, engine)
}

/// The elevation query is available but is not itself a gate: a library that
/// has never been backfilled still detects.
#[test]
fn an_unbackfilled_library_still_detects() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (_dir, mut engine) = engine_with(&["e1", "e2"]);

    assert!(
        engine.elevation_backfill_outstanding() > 0,
        "tracks stored without elevation read as outstanding"
    );
    assert!(!engine.library_uniformly_elevated());

    let handle = engine.detect_sections_background();
    assert!(
        handle.recv().is_ok(),
        "a non-uniform library detects unless a backfill holds the guard"
    );
}
