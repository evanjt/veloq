//! Scenario: the app asks the engine for the ride packs of a sealed library,
//! twice, with nothing changed between but the first run's packs carried.
//!
//! Expected behaviour: the first call stages a pack for each month and the
//! manifest and resolves with their names and lengths, the second stages the
//! manifest alone, and the files are in the staging directory.

use super::*;
use crate::persistence::seal::{OsRandom, Sealing};
use crate::test_globals::{init_global_engine, serial_global_state};
use crate::with_persistent_engine;

fn seed_ride(key: &str, date: i64) {
    with_persistent_engine(|engine| {
        engine
            .db
            .execute(
                "INSERT INTO activities
                    (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date, name)
                 VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, 'Spin')",
                rusqlite::params![key, date],
            )
            .expect("activity");
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, '{}')",
                rusqlite::params![key, date],
            )
            .expect("body");
    })
    .expect("engine");
}

#[test]
fn a_pack_run_resolves_with_the_staged_objects_and_a_second_stages_the_manifest_alone() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("engine.db");
    seed_ride("a", 1_699_950_000);
    seed_ride("b", 1_701_777_600);
    let staging = tempfile::tempdir().expect("staging");
    let seal = FfiSeal::from(Sealing::new(b"recovery words", &mut OsRandom).unwrap());
    let engine = VeloqEngine;
    let dir = staging.path().to_string_lossy().into_owned();

    let first =
        crate::runtime::block_on(engine.run_pack_backup(dir.clone(), seal.clone(), Vec::new()))
            .expect("the first run");

    assert_eq!((first.months, first.rides), (2, 2));
    assert_eq!(first.staged.len(), 3);
    assert!(first.staged[2].name.ends_with(".manifest.sealed"));
    for object in &first.staged {
        let length = std::fs::metadata(staging.path().join(&object.name))
            .expect("staged file")
            .len();
        assert_eq!(length as f64, object.bytes);
    }

    for pack in &first.staged[..2] {
        engine
            .mark_pack_carried(pack.name.clone(), vec!["folder".to_string()], Vec::new())
            .expect("the carried mark");
    }
    let second = crate::runtime::block_on(engine.run_pack_backup(dir, seal, Vec::new()))
        .expect("the second");
    let names: Vec<&str> = second.staged.iter().map(|o| o.name.as_str()).collect();
    assert_eq!(names, [first.staged[2].name.as_str()]);
    assert!(second.removed.is_empty());
}
