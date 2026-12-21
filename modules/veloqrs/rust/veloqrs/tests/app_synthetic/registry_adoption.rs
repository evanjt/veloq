//! Contract suite for the registry adoption seam (D2): the visible registry
//! mirrors the pure hysteresis layer's held ground. An agreement carry adopts
//! the batch payload immediately; a material re-cut keeps the prior geometry
//! for the debounce window and adopts when it fires. Adoption takes the
//! batch's coherent geometry family (polyline, distance, consensus state,
//! portions) while carrying the row's identity: id, created_at, name.
//!
//! The gates were written first and red-baselined against the frozen
//! registry, then ungated when adoption landed.
//! Membership monotonicity across adoption is carried by the lifecycle
//! stability gates, not duplicated here. The pure layer's own adoption
//! behaviour (agreement threshold, k-streak firing) is covered by tracematch
//! unit tests; this suite tests only the registry mirroring and its
//! persistence.

use tracematch::GpsPoint;
use tracematch::scenarios::LifecycleActivity;
use veloqrs::PersistentEngine;

use crate::fixture_support::{deg_lat, deg_lon};
use crate::lifecycle_support::*;

const DAY: i64 = 86_400;
const T0: i64 = 1_700_000_000;
const TRUNK_LEN_M: f64 = 2_000.0;
const STEP_M: f64 = 10.0;
const BASE_LAT: f64 = 46.0;
const BASE_LON: f64 = 7.10;

fn pt(north_m: f64, east_m: f64) -> GpsPoint {
    GpsPoint {
        latitude: BASE_LAT + deg_lat(north_m),
        longitude: BASE_LON + deg_lon(east_m, BASE_LAT),
        elevation: Some(500.0),
    }
}

/// Trunk from 0 to `to_m` north, then optionally east for `spur_m`.
fn trunk_then_spur(to_m: f64, spur_m: f64) -> Vec<GpsPoint> {
    let mut pts = Vec::new();
    let mut d = 0.0;
    while d <= to_m {
        pts.push(pt(d, 0.0));
        d += STEP_M;
    }
    let mut e = STEP_M;
    while e <= spur_m {
        pts.push(pt(to_m, e));
        e += STEP_M;
    }
    pts
}

fn act(id: String, day: i64, pts: Vec<GpsPoint>) -> LifecycleActivity {
    LifecycleActivity {
        id,
        sport_type: "Ride".to_string(),
        start_date_unix: T0 + day * DAY,
        gps_points: pts,
    }
}

fn haversine_m(a: &GpsPoint, b: &GpsPoint) -> f64 {
    let r = 6_371_000.0_f64;
    let (la1, lo1) = (a.latitude.to_radians(), a.longitude.to_radians());
    let (la2, lo2) = (b.latitude.to_radians(), b.longitude.to_radians());
    let dla = la2 - la1;
    let dlo = lo2 - lo1;
    let h = (dla / 2.0).sin().powi(2) + la1.cos() * la2.cos() * (dlo / 2.0).sin().powi(2);
    2.0 * r * h.sqrt().asin()
}

/// Fraction of `samples` within `GROUND_TOL_M` of `line`.
fn coverage_frac(samples: &[GpsPoint], line: &[GpsPoint]) -> f64 {
    if samples.is_empty() || line.is_empty() {
        return 0.0;
    }
    let covered = samples
        .iter()
        .filter(|s| {
            line.iter()
                .map(|p| haversine_m(s, p))
                .fold(f64::INFINITY, f64::min)
                <= GROUND_TOL_M
        })
        .count();
    covered as f64 / samples.len() as f64
}

fn created_at_of(engine: &mut PersistentEngine, id: &str) -> Option<String> {
    engine.get_section_by_id(id).and_then(|s| s.created_at)
}

// ============================================================================
// Corpora. The agreement corpus produces an AGREEMENT-level change through a
// reference re-pick: cold rides spread laterally across the corridor, the
// later wave clusters a few metres east of their centre, so the medoid of the
// grown set re-picks to a wave ride and the reference polyline moves by
// metres while the extent stays put (mutual overlap ~1.0, far above the 0.85
// agreement threshold, adopts with no debounce). The junction corpus
// produces a MATERIAL re-cut: branches peeling at 45% and 60% split the
// trunk into pieces (mutual overlap of any piece against the full trunk is
// well below 0.85), so the pure layer debounces and fires at k = 3.
// ============================================================================

/// Full trunk ridden at a constant lateral offset east of the base line.
fn jittered_trunk(offset_m: f64) -> Vec<GpsPoint> {
    let mut pts = Vec::new();
    let mut d = 0.0;
    while d <= TRUNK_LEN_M {
        pts.push(pt(d, offset_m));
        d += STEP_M;
    }
    pts
}

struct AgreementCorpus {
    cold: Vec<LifecycleActivity>,
    _wave: Vec<LifecycleActivity>,
    trunk_ground: Vec<GpsPoint>,
}

fn agreement_corpus() -> AgreementCorpus {
    let cold = (0..9)
        .map(|i| {
            let offset = (i as f64 - 4.0) * 1.5;
            act(format!("cold_{i:02}"), i, jittered_trunk(offset))
        })
        .collect();
    let wave = (0..15)
        .map(|i| {
            let offset = 4.0 + 0.2 * (i % 3) as f64;
            act(format!("wave_{i:02}"), 9 + i, jittered_trunk(offset))
        })
        .collect();
    AgreementCorpus {
        cold,
        _wave: wave,
        trunk_ground: trunk_then_spur(TRUNK_LEN_M, 0.0),
    }
}

// ============================================================================
// GUARDS: green before D2, load-bearing after it. Never ignored.
// ============================================================================

// ============================================================================
// GATES: red until the registry adopts pure-layer geometry. Each documents
// the assertion it must fail at today; ungate when D2 lands.
// ============================================================================

/// Scenario: a section's evidence is deleted, the dissolve debounce fires,
/// and the evidence later returns.
/// Expected behaviour: the section comes back as itself, id AND birth date.
/// The grave payload is the only carrier of created_at once the row is gone.
#[test]
fn restored_section_keeps_created_at() {
    let c = agreement_corpus();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &refs(&c.cold));
    let (id, fp) = busiest_section(&cold.snapshot).expect("cold trunk section");
    let born = created_at_of(&mut engine, &id).expect("created_at stamped on first save");

    for aid in &fp.activity_ids {
        engine.remove_activity(aid).expect("remove_activity");
    }
    let mut snap = cold.snapshot;
    for i in 0..3 {
        let filler = act(
            format!("drain_{i}"),
            40 + i,
            vec![pt(300_000.0, 0.0), pt(300_500.0, 0.0)],
        );
        snap = ingest_step(&mut engine, &format!("drain_{i}"), &[&filler]).snapshot;
    }
    assert!(
        !snap
            .sections
            .values()
            .any(|s| coverage_frac(&c.trunk_ground, &s.polyline) > 0.5),
        "scenario failed to dissolve the section"
    );

    let restore: Vec<&LifecycleActivity> = c
        .cold
        .iter()
        .filter(|a| fp.activity_ids.contains(&a.id))
        .collect();
    assert!(!restore.is_empty());
    let mut snap = ingest_step(&mut engine, "restore", &restore).snapshot;
    for i in 0..3 {
        let filler = act(
            format!("hold_{i}"),
            50 + i,
            vec![pt(300_000.0, 0.0), pt(300_500.0, 0.0)],
        );
        snap = ingest_step(&mut engine, &format!("hold_{i}"), &[&filler]).snapshot;
    }
    let returned: Vec<&String> = snap
        .sections
        .iter()
        .filter(|(_, f)| coverage_frac(&c.trunk_ground, &f.polyline) > 0.5)
        .map(|(sid, _)| sid)
        .collect();
    assert_eq!(
        returned.len(),
        1,
        "the ground did not re-emerge as one section"
    );
    assert_eq!(
        returned[0], &id,
        "the section did not come back under its own id"
    );
    assert_eq!(
        created_at_of(&mut engine, &id).as_deref(),
        Some(born.as_str()),
        "the restored section lost its birth date"
    );
}
