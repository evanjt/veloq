//! The registry across a config change, a pin, and a ground that comes back.
//!
//! A config change invalidates the debounce basis, not the identities. The
//! catalogue on disk is the only record of which id owns which ground, so the
//! registry is rebuilt from it rather than emptied: ids carry wherever ground
//! carries. The streaks start clean AND the next fold is decisive, so the
//! answer under the new params lands in one apply instead of `k`.
//!
//! A pin is durable user intent that the drawn line does not move. It reaches
//! the detector as `SectionUpdatePolicy::pinned_ids`, so the fold freezes the
//! pinned prior and withholds any fresh cut sharing its corridor.
//!
//! A tombstoned ground that re-forms comes back as itself: its own id, and its
//! own sport, not the sport of the batch that revived it.
//!
//! Synthetic geometry only.
//!
//! Run:
//!   cargo test -p veloqrs --features synthetic --test app_synthetic -- identity_reseed::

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

fn act(id: String, day: i64, pts: Vec<GpsPoint>) -> LifecycleActivity {
    act_of(id, day, pts, "Ride")
}

fn act_of(id: String, day: i64, pts: Vec<GpsPoint>, sport: &str) -> LifecycleActivity {
    LifecycleActivity {
        id,
        sport_type: sport.to_string(),
        start_date_unix: T0 + day * DAY,
        gps_points: pts,
    }
}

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

/// Rides enough to form a trunk section on a cold detect.
fn trunk_outings(count: usize) -> Vec<LifecycleActivity> {
    (0..count)
        .map(|i| {
            let offset = (i as f64 - (count as f64 - 1.0) / 2.0) * 1.5;
            act(format!("trunk_{i:02}"), i as i64, jittered_trunk(offset))
        })
        .collect()
}

/// A far-away two-point activity that forms no section: forces a fresh
/// detect+apply without perturbing any corridor.
fn filler_act(tag: &str, day: i64) -> LifecycleActivity {
    act(
        format!("filler_{tag}"),
        day,
        vec![pt(300_000.0, 0.0), pt(300_500.0, 0.0)],
    )
}

/// The real DB ids the registry carries.
fn carried_real_ids(engine: &PersistentEngine) -> Vec<String> {
    engine
        .section_identity_mirror_rows()
        .into_iter()
        .map(|(_, real_id, _, _)| real_id)
        .collect()
}

// ============================================================================
// A config change
// ============================================================================

/// Scenario: a section is accepted (the registry relinquishes it) and the
/// process dies before any catalogue save writes the blob again.
/// Expected behaviour: the reopened registry does not carry the accepted
/// ground. The registry mutation is durable the moment it happens, not the
/// next time a detect saves.
#[test]
fn a_relinquish_is_durable_without_a_save() {
    let (mut engine, dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "trunk", &refs(&trunk_outings(12)));
    let (id, _) = busiest_section(&cold.snapshot).expect("trunk section detected");
    assert!(
        carried_real_ids(&engine).contains(&id),
        "the registry never carried the trunk section"
    );
    engine.accept_section(&id).expect("accept_section");
    drop(engine);

    let path = dir.path().join("lifecycle.db");
    let mut reopened = PersistentEngine::new(path.to_str().unwrap()).expect("reopen engine");
    reopened.load().expect("load on reopen");
    assert!(
        !carried_real_ids(&reopened).contains(&id),
        "the restored registry carries a ground the accepted row now owns"
    );
}

// ============================================================================
// A pin
// ============================================================================

// ============================================================================
// A tombstoned ground coming back
// ============================================================================

/// Scenario: every ride that formed a corridor is deleted, the corridor
/// tombstones, and the same ground later fills with traffic of another sport.
/// Expected behaviour: it comes back as itself, under the old id, and its
/// heading follows the members it now has: every one is a run, so it reads
/// as a run, not as the sport the grave remembers.
#[test]
fn a_restored_section_comes_back_under_its_old_id_and_its_members_sport() {
    let (mut engine, _dir) = fresh_engine();
    let rides = trunk_outings(12);
    let cold = ingest_step(&mut engine, "rides", &refs(&rides)).snapshot;
    let (id, fp) = busiest_section(&cold).expect("trunk section detected");
    assert_eq!(fp.sport_type, "Ride");

    for ride in &rides {
        engine.remove_activity(&ride.id).expect("remove_activity");
    }
    for i in 0..4 {
        let filler = filler_act(&format!("gone_{i}"), 100 + i);
        ingest_step(&mut engine, "gone", &[&filler]);
    }
    assert!(
        !snapshot(&mut engine).sections.contains_key(&id),
        "the corridor never tombstoned, so the restore proves nothing"
    );

    let runs: Vec<LifecycleActivity> = (0..12)
        .map(|i| {
            let offset = (i as f64 - 5.5) * 1.5;
            act_of(
                format!("run_{i:02}"),
                200 + i as i64,
                jittered_trunk(offset),
                "Run",
            )
        })
        .collect();
    let after = ingest_step(&mut engine, "runs", &refs(&runs)).snapshot;

    let fp = after
        .sections
        .get(&id)
        .expect("the re-formed ground did not come back under its old id");
    assert_eq!(
        fp.sport_type, "Run",
        "a restored section kept the grave's sport instead of its members'"
    );
}
