//! Scenario: a sync spawns the heatmap tile pass and waits for it.
//!
//! Expected behaviour: the pass announces itself when it finishes, so the
//! waiting screen hears it instead of draining the worker's receiver on a
//! timer.

use std::sync::{Mutex, MutexGuard};

use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::objects::observer::set_observer;

use crate::observer_support::Recorder;

/// Both tests install the process-global observer and drain the equally global
/// tile-generation handle, so they cannot overlap: the winner would record the
/// loser's announcement as a second one of its own.
static SERIAL: Mutex<()> = Mutex::new(());
fn serial() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

/// One short ride, enough that the pass has a tile to draw.
fn ride(seed: f64) -> Vec<GpsPoint> {
    (0..40)
        .map(|i| GpsPoint::new(46.2 + seed + f64::from(i) * 0.0005, 7.35 + seed))
        .collect()
}

fn seeded_engine() -> (PersistentEngine, TempDir) {
    let tmp = TempDir::new().expect("tempdir");
    let db = tmp.path().join("heatmap.db");
    let mut engine = PersistentEngine::new(db.to_str().unwrap()).expect("open engine");
    for (i, seed) in [0.0, 0.01].into_iter().enumerate() {
        engine
            .add_activity(format!("a{i}"), ride(seed), "Ride".to_string())
            .expect("add_activity");
    }
    (engine, tmp)
}

fn drain_pass() {
    let handle = veloqrs::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .expect("a dirty cache spawns a pass");
    handle.recv_blocking().expect("the pass completes");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_finished_tile_pass_announces_itself() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (mut engine, tmp) = seeded_engine();
    let tiles = tmp.path().join("tiles");
    std::fs::create_dir_all(&tiles).expect("create tiles dir");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    engine.set_heatmap_tiles_path(tiles.to_str().unwrap().to_string());
    drain_pass();
    recorder.wait_for("tiles_generated", 1);
    veloqrs::objects::observer::flush();
    set_observer(None);

    assert_eq!(recorder.count("tiles_generated"), 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_run_with_nobody_listening_is_not_an_error() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (mut engine, tmp) = seeded_engine();
    let tiles = tmp.path().join("tiles");
    std::fs::create_dir_all(&tiles).expect("create tiles dir");
    veloqrs::objects::observer::flush();
    set_observer(None);

    engine.set_heatmap_tiles_path(tiles.to_str().unwrap().to_string());
    drain_pass();

    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));
    veloqrs::objects::observer::flush();
    set_observer(None);
    assert!(recorder.events().is_empty());
}
