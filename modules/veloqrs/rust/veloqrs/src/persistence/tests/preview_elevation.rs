//! A card's preview line carries the elevation of the track it summarises.

use crate::persistence::PersistentEngine;
use crate::persistence::activities::{persist_refilled_signatures, pooled as stored};
use crate::persistence::screens::pooled::preview_track_refilling;
use tempfile::TempDir;
use tracematch::GpsPoint;

fn track(with_elevation: bool) -> Vec<GpsPoint> {
    (0..300)
        .map(|i| {
            let t = f64::from(i);
            GpsPoint {
                latitude: 46.5 + t * 0.0004,
                longitude: 6.6 + (t * 0.5).sin() * 0.003,
                elevation: with_elevation.then_some(400.0 + t * 1.5),
            }
        })
        .collect()
}

fn library(dir: &TempDir, points: Vec<GpsPoint>) -> PersistentEngine {
    let path = dir.path().join("library.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .add_activity("a1".into(), points, "Ride".into())
        .expect("add_activity");
    engine
}

/// Overwrite the stored signature with the same vertices and no elevation, as
/// a row written before signatures kept it.
fn strip_signature_elevation(engine: &PersistentEngine) {
    let mut signature = stored::signature(&engine.db, "a1").expect("signature");
    for point in &mut signature.points {
        point.elevation = None;
    }
    crate::persistence::activities::write_signature(&engine.db, "a1", &signature)
        .expect("write the bare signature");
}

/// Scenario: the activity is stored again, with elevation, after a reader
/// rebuilt its signature and before that write reached the engine.
///
/// Expected behaviour: the newer row stands.
#[test]
fn a_write_back_never_replaces_a_row_that_already_carries_elevation() {
    let dir = TempDir::new().unwrap();
    let mut engine = library(&dir, track(true));
    let current = stored::signature(&engine.db, "a1").expect("signature");
    let mut stale = current.clone();
    for point in &mut stale.points {
        point.elevation = Some(9_000.0);
    }

    engine
        .store_refilled_signatures(&[stale])
        .expect("write back");

    let after = stored::signature(&engine.db, "a1").expect("signature");
    assert!(after.points.iter().all(|p| p.elevation != Some(9_000.0)));
}

/// An engine other than the one the read ran against takes nothing.
#[test]
fn a_write_back_for_a_replaced_engine_writes_nothing() {
    let dir = TempDir::new().unwrap();
    let engine = library(&dir, track(true));
    strip_signature_elevation(&engine);
    let (_, rebuilt) = preview_track_refilling(&engine.db, "a1");

    persist_refilled_signatures(u64::MAX, &[rebuilt.expect("rebuilt")]);

    assert!(
        stored::signature(&engine.db, "a1")
            .unwrap()
            .points
            .iter()
            .all(|p| p.elevation.is_none())
    );
}
