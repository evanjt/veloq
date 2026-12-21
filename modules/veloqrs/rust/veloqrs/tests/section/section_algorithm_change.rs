//! The detector-change half of the ledger: `algorithm_changed` and
//! `superseded`.
//!
//! The change is driven off the generation marker stored beside the catalogue
//! (detection method plus config digest), not off a settings call, because the
//! two real flip cases never touch settings: one user's persisted config
//! overwrites the new default, the other picks it up silently at load.
//!
//! The old shape has to be kept before the new cut lands, so every event pins
//! the outgoing geometry as a milestone. Without that there is no "before" to
//! put beside the "after".

use std::path::Path;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::persistence::sections::DetectorGeneration;

const SID: &str = "s_1700000000000__ab12cd34";

fn poly(seed: u32) -> Vec<GpsPoint> {
    let dec = |v: f64| -> f64 { format!("{v:.6}").parse().unwrap() };
    (0..20)
        .map(|i| GpsPoint {
            latitude: dec(40.0 + f64::from(seed) * 0.001 + f64::from(i) * 0.000_09),
            longitude: dec(5.0 + f64::from(i) * 0.000_11),
            elevation: None,
        })
        .collect()
}

fn engine_at(path: &Path) -> PersistentEngine {
    PersistentEngine::new(path.to_str().unwrap()).expect("open engine")
}

fn fresh() -> (PersistentEngine, TempDir) {
    let dir = TempDir::new().expect("tempdir");
    let engine = engine_at(&dir.path().join("routes.db"));
    (engine, dir)
}

fn generation(method: &str, digest: &str) -> DetectorGeneration {
    DetectorGeneration {
        method: method.to_string(),
        digest: digest.to_string(),
    }
}

fn kinds_of(engine: &PersistentEngine, sid: &str) -> Vec<String> {
    engine
        .section_history(sid)
        .into_iter()
        .map(|e| e.kind)
        .collect()
}

/// Scenario: a section that drifted without an event, which is what carrying a
/// batch geometry forward does. The newest stored version is not the line the
/// section holds.
/// Expected behaviour: the line handed in is stored as a new milestone, so the
/// overlay's "before" is the shape actually being replaced.
#[test]
fn a_stale_newest_version_does_not_stand_in_for_the_current_line() {
    let (mut engine, _dir) = fresh();
    engine
        .record_section_geometry(SID, &poly(0), false, None)
        .unwrap();
    engine
        .record_section_geometry(SID, &poly(1), false, None)
        .unwrap();
    let current = poly(7);

    engine
        .record_section_algorithm_change(
            SID,
            Some(&current),
            Some(&generation("corridor", "aaaa")),
            &generation("unified", "bbbb"),
        )
        .unwrap();

    let versions = engine.section_geometry_versions(SID);
    assert_eq!(versions.len(), 3, "the drifted line is versioned, not lost");
    assert!(versions.iter().find(|v| v.version == 3).unwrap().milestone);
    assert!(
        !versions.iter().find(|v| v.version == 2).unwrap().milestone,
        "version 2 is not what the section carried, so it is not the before"
    );
    assert_eq!(engine.section_geometry_polyline(SID, 3).unwrap(), current);
    assert_eq!(engine.section_history(SID)[0].geometry_version, Some(3));
}

/// Expected behaviour: retention keeps the milestone, so the shape a user is
/// told about is still readable years of detects later.
#[test]
fn the_milestoned_shape_survives_retention() {
    let (mut engine, _dir) = fresh();
    for seed in 0..4 {
        engine
            .record_section_geometry(SID, &poly(seed), false, None)
            .unwrap();
    }
    let kept = poly(3);
    engine
        .record_section_algorithm_change(SID, None, None, &generation("unified", "bbbb"))
        .unwrap();
    for seed in 10..16 {
        engine
            .record_section_geometry(SID, &poly(seed), false, None)
            .unwrap();
    }

    assert_eq!(engine.section_geometry_polyline(SID, 4).unwrap(), kept);
}

/// Scenario: the ledger outlives the catalogue, so a retired id keeps its rows
/// after every trace of its section is gone.
#[test]
fn superseded_rows_survive_a_reopen() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    {
        let mut engine = engine_at(&path);
        engine
            .record_section_superseded(SID, "s_new", None)
            .unwrap();
    }
    let engine = engine_at(&path);
    assert_eq!(kinds_of(&engine, SID), vec!["superseded"]);
}
