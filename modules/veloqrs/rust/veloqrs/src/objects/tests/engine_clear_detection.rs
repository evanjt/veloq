use crate::poison::Recover;
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use rusqlite::Connection;

use super::*;
use crate::persistence::WorkerPoll;
use crate::persistence::persistent_engine_ffi::{SECTION_DETECTION_HANDLE, persistent_engine_init};
use crate::persistence::regroup::pause_next_group_write;
use crate::persistence::sections::detection::ApplyOn;
use crate::test_globals::{seeded_global_engine, serial_global_state};
use crate::with_persistent_engine;

fn assert_catalogue_empty_after_reopen(path: &Path) {
    let conn = Connection::open(path).expect("database");
    let group_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM route_groups", [], |row| row.get(0))
        .expect("stored groups");
    assert_eq!(group_count, 0, "the clear must retain the empty catalogue");
    drop(conn);
    crate::persistence::clear_persistent_engine();
    assert!(persistent_engine_init(path.to_string_lossy().into_owned()));
    with_persistent_engine(|engine| {
        engine.reload_groups_from_db();
        assert!(
            engine.get_groups().is_empty(),
            "reopened engine must stay empty"
        );
    })
    .expect("reopened engine");
}

/// A derived clear keeps the activities unless a credential is held to fetch
/// them again, so the tests that run it hold one and release it on any exit.
struct HeldCredential;

impl HeldCredential {
    fn new() -> Self {
        crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
            .unwrap();
        Self
    }
}

impl Drop for HeldCredential {
    fn drop(&mut self) {
        crate::net::sync::clear_test_credentials();
    }
}

fn assert_clear_with_held_detection(clear: impl FnOnce(&VeloqEngine, &Path)) {
    let _serial = serial_global_state();
    let dir = seeded_global_engine();
    let path = dir.path().join("detection.db");
    let install = crate::persistence::engine_install();
    let (entered, resume) = pause_next_group_write(&path, install);
    let detection = with_persistent_engine(|engine| {
        engine.detect_sections_background_applying(ApplyOn::Worker)
    })
    .expect("engine");
    *SECTION_DETECTION_HANDLE.lock_recover() = Some(detection);
    let group_count = entered
        .recv_timeout(Duration::from_secs(5))
        .expect("group write reached");
    assert!(group_count > 0, "the worker must hold groups to restore");

    clear(&VeloqEngine, &path);
    let detection = SECTION_DETECTION_HANDLE
        .lock_recover()
        .take()
        .expect("detection");
    let cancelled = detection.cancel_requested();
    resume.send(()).expect("release group write");
    let (state, _) = detection.recv_state_with_cache_within(Some(Duration::from_secs(5)));
    assert!(
        !matches!(state, WorkerPoll::Running),
        "detection did not finish"
    );

    assert_catalogue_empty_after_reopen(&path);
    assert!(cancelled, "the clear must cancel detection");
}

#[test]
fn test_clear_held_detection_cannot_restore_groups() {
    assert_clear_with_held_detection(|engine, path| {
        crate::runtime::block_on(
            engine.run_clear_all(path.with_extension("tiles").to_string_lossy().into_owned()),
        )
        .unwrap();
    });
}

#[test]
fn test_run_clear_derived_held_detection_cannot_restore_groups() {
    assert_clear_with_held_detection(|engine, _| {
        let _held = HeldCredential::new();
        crate::runtime::block_on(engine.run_clear_derived()).unwrap();
    });
}

/// Scenario: a detection starts after the clear has retired the running jobs
/// and before its wipe takes the engine lock, so it captures the install the
/// retire left open and a snapshot of the catalogue about to go.
///
/// Expected behaviour: the wipe refuses it all the same, and the catalogue
/// stays empty after the run is released and after a reopen.
fn assert_clear_with_detection_started_after_retire(clear: impl FnOnce(&VeloqEngine, &Path)) {
    let _serial = serial_global_state();
    let dir = seeded_global_engine();
    let path = dir.path().join("detection.db");
    let (started_tx, started_rx) = mpsc::channel();
    let hook_path = path.clone();
    *crate::persistence::AFTER_INVALIDATE.lock_recover() = Some(Box::new(move || {
        let install = crate::persistence::engine_install();
        let (entered, resume) = pause_next_group_write(&hook_path, install);
        let detection = with_persistent_engine(|engine| {
            engine.detect_sections_background_applying(ApplyOn::Worker)
        })
        .expect("engine");
        let group_count = entered
            .recv_timeout(Duration::from_secs(5))
            .expect("group write reached");
        started_tx
            .send((detection, resume, group_count))
            .expect("test still waiting");
    }));

    clear(&VeloqEngine, &path);
    let (detection, resume, group_count) = started_rx
        .try_recv()
        .expect("the clear must retire its jobs before the wipe");
    assert!(group_count > 0, "the worker must hold groups to restore");
    resume.send(()).expect("release group write");
    let (state, _) = detection.recv_state_with_cache_within(Some(Duration::from_secs(5)));
    assert!(
        !matches!(state, WorkerPoll::Running),
        "detection did not finish"
    );

    assert_catalogue_empty_after_reopen(&path);
}

#[test]
fn test_clear_refuses_detection_started_after_retire() {
    assert_clear_with_detection_started_after_retire(|engine, path| {
        crate::runtime::block_on(
            engine.run_clear_all(path.with_extension("tiles").to_string_lossy().into_owned()),
        )
        .unwrap();
    });
}

#[test]
fn test_run_clear_derived_refuses_detection_started_after_retire() {
    assert_clear_with_detection_started_after_retire(|engine, _| {
        let _held = HeldCredential::new();
        crate::runtime::block_on(engine.run_clear_derived()).unwrap();
    });
}

/// Scenario: the held detection is released once the wipe has committed and
/// before the install moves, so its write checks the install inside that gap.
///
/// Expected behaviour: the write waits for the wipe to finish and is refused,
/// because the wipe holds the lifecycle lock `worker_write` checks under.
#[test]
fn test_worker_write_in_the_gap_after_the_wipe_commits_is_refused() {
    let _serial = serial_global_state();
    let dir = seeded_global_engine();
    let path = dir.path().join("detection.db");
    let (started_tx, started_rx) = mpsc::channel();
    let hook_path = path.clone();
    *crate::persistence::AFTER_INVALIDATE.lock_recover() = Some(Box::new(move || {
        let install = crate::persistence::engine_install();
        let (entered, resume) = pause_next_group_write(&hook_path, install);
        let detection = with_persistent_engine(|engine| {
            engine.detect_sections_background_applying(ApplyOn::Worker)
        })
        .expect("engine");
        entered
            .recv_timeout(Duration::from_secs(5))
            .expect("group write reached");
        started_tx
            .send((detection, resume))
            .expect("test still waiting");
    }));
    let (released_tx, released_rx) = mpsc::channel();
    let probe_path = path.clone();
    *crate::persistence::AFTER_WIPE.lock_recover() = Some(Box::new(move || {
        let (detection, resume) = started_rx.try_recv().expect("detection started");
        resume.send(()).expect("release group write");
        // A write that is correctly held never lands here, so this waits out
        // the deadline. One that is not lands within it.
        let probe = Connection::open(&probe_path).expect("probe");
        let deadline = std::time::Instant::now() + Duration::from_secs(1);
        while std::time::Instant::now() < deadline {
            let groups: i64 = probe
                .query_row("SELECT COUNT(*) FROM route_groups", [], |row| row.get(0))
                .unwrap_or(0);
            if groups > 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        released_tx.send(detection).expect("test still waiting");
    }));

    let held = HeldCredential::new();
    crate::runtime::block_on(VeloqEngine.run_clear_derived()).unwrap();
    drop(held);
    let detection = released_rx.try_recv().expect("the wipe must run its hook");
    let (state, _) = detection.recv_state_with_cache_within(Some(Duration::from_secs(5)));
    assert!(
        !matches!(state, WorkerPoll::Running),
        "detection did not finish"
    );

    assert_catalogue_empty_after_reopen(&path);
}

/// Scenario: a detection run holds the `section_detect` lease when Clear Cache
/// cancels it. The run settles against the install it started on, which the
/// clear has moved, so its release is refused.
///
/// Expected behaviour: the wipe gives the lease back itself, and the next
/// start claims rather than answering Busy.
#[test]
fn test_run_clear_derived_gives_back_a_cancelled_detection_lease() {
    let _serial = serial_global_state();
    let dir = seeded_global_engine();
    let path = dir.path().join("detection.db");
    let install = crate::persistence::engine_install();
    let (entered, resume) = pause_next_group_write(&path, install);
    crate::persistence::sections::detection_slot::claim_detect().expect("first claim");
    let detection = with_persistent_engine(|engine| {
        engine.detect_sections_background_applying(ApplyOn::Worker)
    })
    .expect("engine");
    *SECTION_DETECTION_HANDLE.lock_recover() = Some(detection);
    entered
        .recv_timeout(Duration::from_secs(5))
        .expect("group write reached");

    crate::runtime::block_on(VeloqEngine.run_clear_derived()).unwrap();
    let detection = SECTION_DETECTION_HANDLE
        .lock_recover()
        .take()
        .expect("detection");
    resume.send(()).expect("release group write");
    let (state, _) = detection.recv_state_with_cache_within(Some(Duration::from_secs(5)));
    assert!(
        !matches!(state, WorkerPoll::Running),
        "detection did not finish"
    );

    assert!(
        crate::persistence::sections::detection_slot::claim_detect().is_ok(),
        "detection must be startable after the clear"
    );
}
