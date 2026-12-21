use std::time::Duration;

use super::*;
use crate::persistence::sections::detection::ApplyOn;
use crate::persistence::{WorkerPoll, engine_install};
use crate::test_globals::{init_global_engine, serial_global_state};
use crate::with_persistent_engine;

const WAIT: Duration = Duration::from_secs(10);

fn coords(base: f64) -> Vec<GpsPoint> {
    (0..8)
        .map(|i| GpsPoint::new(base + f64::from(i) * 0.001, 7.3))
        .collect()
}

fn store(engine: &mut PersistentEngine, id: &str, base: f64) {
    engine
        .add_activity(id.into(), coords(base), "Ride".into())
        .unwrap();
}

fn holder(groups: &[RouteGroup], member: &str) -> Option<String> {
    groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == member))
        .map(|group| group.group_id.clone())
}

fn catalogue(groups: &[RouteGroup]) -> Vec<(String, Vec<String>)> {
    let mut rows: Vec<(String, Vec<String>)> = groups
        .iter()
        .map(|group| {
            let mut members = group.activity_ids.clone();
            members.sort();
            (group.group_id.clone(), members)
        })
        .collect();
    rows.sort();
    rows
}

fn generation(path: &std::path::Path) -> u64 {
    read_group_generation(&Connection::open(path).unwrap()).unwrap()
}

/// Schedule under one lock hold and start once it has ended, the way a caller
/// does.
fn schedule() -> bool {
    match with_persistent_engine(|engine| engine.schedule_regroup()).expect("engine") {
        Some(scheduled) => {
            scheduled.start();
            true
        }
        None => false,
    }
}

/// `m` grouped and settled, then each of `stored` added, so the grouping is
/// owed. Returns the install and the settled catalogue.
fn grouped_library(stored: &[(&str, f64)]) -> (u64, Vec<RouteGroup>) {
    with_persistent_engine(|engine| {
        store(engine, "m", 40.0);
        let settled = engine.get_groups().to_vec();
        assert!(!engine.groups_are_dirty());
        for (id, base) in stored {
            store(engine, id, *base);
        }
        assert!(engine.groups_are_dirty());
        (engine_install(), settled)
    })
    .expect("engine")
}

#[test]
fn test_regroup_held_in_its_compute_leaves_the_lock_to_readers() {
    let _serial = serial_global_state();
    let dir = init_global_engine("regroup.db");
    let path = dir.path().join("regroup.db");
    let stored = [("a", 44.0), ("b", 48.0), ("c", 52.0), ("d", 56.0)];
    let (install, settled) = grouped_library(&stored);

    let (entered, resume) = pause_next_group_write(&path, install);
    assert!(schedule());
    entered
        .recv_timeout(WAIT)
        .expect("the worker reached its write");

    let (held, dirty) =
        with_persistent_engine(|engine| (engine.groups.clone(), engine.groups_are_dirty()))
            .expect("the lock is free while the regroup computes");
    assert_eq!(catalogue(&held), catalogue(&settled));
    assert!(dirty);
    assert!(crate::persistence::groups_dirty_for_readers());

    resume.send(()).unwrap();
    assert!(wait_for_every_regroup(WAIT));

    let (groups, dirty) =
        with_persistent_engine(|engine| (engine.groups.clone(), engine.groups_are_dirty()))
            .expect("engine");
    for (id, _) in stored {
        assert!(holder(&groups, id).is_some(), "{id} is in no route");
    }
    assert_eq!(holder(&groups, "m"), holder(&settled, "m"));
    assert!(!dirty);
    assert!(!crate::persistence::groups_dirty_for_readers());
    assert_eq!(
        catalogue(&load_groups_from_db(&Connection::open(&path).unwrap())),
        catalogue(&groups)
    );
}

#[test]
fn test_swap_against_a_replaced_install_changes_nothing() {
    let _serial = serial_global_state();
    let dir = init_global_engine("regroup.db");
    let (_, _) = grouped_library(&[("t", 44.0)]);

    let (entered, resume) = pause_next_regroup_swap();
    assert!(schedule());
    entered
        .recv_timeout(WAIT)
        .expect("the pass reached its swap");

    let _other = init_global_engine("other.db");
    let settled = with_persistent_engine(|engine| {
        store(engine, "x", 60.0);
        engine.get_groups().to_vec()
    })
    .expect("engine");
    with_persistent_engine(|engine| store(engine, "y", 64.0)).expect("engine");

    resume.send(()).unwrap();
    assert!(wait_for_every_regroup(WAIT));

    let (groups, dirty) =
        with_persistent_engine(|engine| (engine.groups.clone(), engine.groups_are_dirty()))
            .expect("engine");
    assert_eq!(catalogue(&groups), catalogue(&settled));
    assert!(dirty, "the other library's store is still owed");
    drop(dir);
}

#[test]
fn test_only_a_committed_save_settles_the_regroup() {
    assert!(!GroupSave::Committed.owes_regroup());
    assert!(GroupSave::Superseded.owes_regroup());
    assert!(GroupSave::Kept.owes_regroup());
}

/// A detection run whose group write fails leaves the grouping owed, so a
/// later pass can write it.
#[test]
fn test_detection_with_a_failed_group_write_leaves_the_regroup_owed() {
    let _serial = serial_global_state();
    let dir = init_global_engine("regroup.db");
    let path = dir.path().join("regroup.db");
    let (_, settled) = grouped_library(&[("t", 44.0)]);
    with_persistent_engine(|engine| {
        engine
            .db
            .execute_batch(
                "CREATE TRIGGER refuse_groups BEFORE INSERT ON route_groups
                 BEGIN SELECT RAISE(ABORT, 'refused'); END;",
            )
            .unwrap();
    })
    .expect("engine");

    let detection = with_persistent_engine(|engine| {
        engine.detect_sections_background_applying(ApplyOn::Worker)
    })
    .expect("engine");
    let (state, _) = detection.recv_state_with_cache_within(Some(WAIT));
    assert!(!matches!(state, WorkerPoll::Running));
    crate::test_globals::wait_for_detection_workers();

    let (groups, dirty) =
        with_persistent_engine(|engine| (engine.groups.clone(), engine.groups_are_dirty()))
            .expect("engine");
    assert_eq!(catalogue(&groups), catalogue(&settled));
    assert!(dirty, "nothing was written, so the regroup is still owed");
    assert_eq!(
        catalogue(&load_groups_from_db(&Connection::open(&path).unwrap())),
        catalogue(&settled)
    );
}

#[test]
fn test_failed_save_keeps_the_prior_catalogue_and_the_flag() {
    let _serial = serial_global_state();
    let dir = init_global_engine("regroup.db");
    let path = dir.path().join("regroup.db");
    let (_, settled) = grouped_library(&[("t", 44.0)]);
    with_persistent_engine(|engine| {
        engine
            .db
            .execute_batch(
                "CREATE TRIGGER refuse_groups BEFORE INSERT ON route_groups
                 BEGIN SELECT RAISE(ABORT, 'refused'); END;",
            )
            .unwrap();
    })
    .expect("engine");
    let before = generation(&path);

    assert!(schedule());
    assert!(wait_for_every_regroup(WAIT));

    let (groups, dirty) =
        with_persistent_engine(|engine| (engine.groups.clone(), engine.groups_are_dirty()))
            .expect("engine");
    assert_eq!(catalogue(&groups), catalogue(&settled));
    assert!(holder(&groups, "t").is_none());
    assert!(dirty);
    assert_eq!(generation(&path), before);
    assert_eq!(
        catalogue(&load_groups_from_db(&Connection::open(&path).unwrap())),
        catalogue(&settled)
    );
}

#[test]
fn a_regroup_in_flight_on_one_library_does_not_hold_another_back() {
    let first_dir = tempfile::tempdir().unwrap();
    let second_dir = tempfile::tempdir().unwrap();
    let mut first = PersistentEngine::new(first_dir.path().join("first.db").to_str().unwrap())
        .expect("first engine");
    let mut second = PersistentEngine::new(second_dir.path().join("second.db").to_str().unwrap())
        .expect("second engine");
    store(&mut first, "a", 46.0);
    store(&mut second, "b", 47.0);
    first.set_groups_dirty(true);
    second.set_groups_dirty(true);

    let held = first.schedule_regroup();
    assert!(held.is_some(), "the first library takes its regroup");
    assert!(
        second.schedule_regroup().is_some(),
        "a regroup on another library must not wait on the first"
    );
    assert!(
        first.schedule_regroup().is_none(),
        "one library holds one regroup at a time"
    );
}
