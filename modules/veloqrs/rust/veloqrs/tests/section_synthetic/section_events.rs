//! The lifecycle emitter: the identity apply turns fired changes into
//! `section_history` and `section_geometry` rows, written inside the same
//! transaction as the catalogue save. Contracts:
//! - a mint writes one `formed` event with the birth geometry as version 1,
//! - repeat applies of an unchanged pool write nothing (no event spam from
//!   agreement refinements),
//! - a sustained dissolve writes one `dissolved` event carrying the era
//!   snapshot of the section as it was (visits per month at fire time),
//! - a re-emergence writes one `restored` event with a fresh geometry
//!   version, onto the same real id.
//!
//! Synthetic geometry only; corridors sit >100 m apart so the 50 m ground
//! metric never bridges them.
//!
//! Run:
//!   cargo test -p veloqrs --features synthetic --test section_synthetic -- section_events::

use tracematch::scenarios::LifecycleActivity;
use tracematch::{GpsPoint, shares_ground};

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

fn corridor_ride(east_m: f64, jitter_m: f64) -> Vec<GpsPoint> {
    let mut pts = Vec::new();
    let mut d = 0.0;
    while d <= TRUNK_LEN_M {
        pts.push(pt(d, east_m + jitter_m));
        d += STEP_M;
    }
    pts
}

fn corridor_ground(east_m: f64) -> Vec<GpsPoint> {
    corridor_ride(east_m, 0.0)
}

fn act(id: String, day: i64, pts: Vec<GpsPoint>) -> LifecycleActivity {
    LifecycleActivity {
        id,
        sport_type: "Ride".to_string(),
        start_date_unix: T0 + day * DAY,
        gps_points: pts,
    }
}

/// `count` laterally jittered rides of one corridor, one per day.
fn corridor_rides(prefix: &str, east_m: f64, count: usize, day0: i64) -> Vec<LifecycleActivity> {
    (0..count)
        .map(|i| {
            let jitter = (i as f64 - (count as f64 - 1.0) / 2.0) * 1.5;
            act(
                format!("{prefix}_{i:02}"),
                day0 + i as i64,
                corridor_ride(east_m, jitter),
            )
        })
        .collect()
}

/// The busiest visible section on `ground`.
fn section_on(snap: &SectionSnapshot, ground: &[GpsPoint]) -> Option<(String, SectionFingerprint)> {
    snap.sections
        .iter()
        .filter(|(_, f)| shares_ground(&f.polyline, ground))
        .max_by_key(|(_, f)| f.visit_count)
        .map(|(id, f)| (id.clone(), f.clone()))
}

// ---------------------------------------------------------------- lineage

/// A ride that follows the trunk to its midpoint and peels east.
fn fork_ride(jitter_m: f64) -> Vec<GpsPoint> {
    let mut pts = Vec::new();
    let mut d = 0.0;
    while d <= TRUNK_LEN_M / 2.0 {
        pts.push(pt(d, jitter_m));
        d += STEP_M;
    }
    // North-east at 45 degrees for the second half.
    let leg = TRUNK_LEN_M / 2.0;
    let mut t = STEP_M;
    while t <= leg {
        let along = t / 2f64.sqrt();
        pts.push(pt(TRUNK_LEN_M / 2.0 + along, along + jitter_m));
        t += STEP_M;
    }
    pts
}

fn fork_rides(prefix: &str, count: usize, day0: i64) -> Vec<LifecycleActivity> {
    (0..count)
        .map(|i| {
            let jitter = (i as f64 - (count as f64 - 1.0) / 2.0) * 1.5;
            act(
                format!("{prefix}_{i:02}"),
                day0 + i as i64,
                fork_ride(jitter),
            )
        })
        .collect()
}

// ------------------------------------------------------------------ revert

// ------------------------------------------------------------ PR re-basing

// ----------------------------------------------------------------- retired

/// A pin holds a stored line against the detector. A user who accepts,
/// trims, re-references or re-matches the section has taken it
/// over, and the pin goes with the edit rather than fighting it.
#[test]
fn a_promotion_mutation_drops_the_pin() {
    let (mut engine, _dir) = fresh_engine();
    let rides = corridor_rides("ca", 0.0, 9, 0);
    let snap = ingest_step(&mut engine, "cold", &refs(&rides)).snapshot;
    let (id, _) = section_on(&snap, &corridor_ground(0.0)).expect("corpus fault: no section");

    let pin = |engine: &mut veloqrs::PersistentEngine| {
        engine
            .revert_section_to_version(&id, 1)
            .expect("revert pins");
        assert_eq!(engine.pinned_section_version(&id), Some(1));
    };

    pin(&mut engine);
    let len = engine.get_section_by_id(&id).unwrap().polyline.len() as u32;
    engine.trim_section(&id, 1, len - 2).expect("trim");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "a trim drops the pin"
    );

    pin(&mut engine);
    let other = engine
        .get_section_by_id(&id)
        .unwrap()
        .activity_ids
        .into_iter()
        .find(|a| a != &rides[0].id)
        .expect("a second member");
    engine
        .set_section_reference(&id, &other)
        .expect("set reference");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "a reference change drops the pin"
    );

    // A trim and a reference change take the section over, so it is reset to
    // an auto section before an accept has something left to promote.
    engine.reset_section_bounds(&id).expect("back to auto");
    pin(&mut engine);
    engine.accept_section(&id).expect("accept");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "an accept drops the pin"
    );

    pin(&mut engine);
    let aid = rides[0].id.clone();
    let last = engine.get_gps_track(&aid).expect("a stored track").len() as u32 - 1;
    engine
        .expand_section_bounds(&id, &aid, 0, last)
        .expect("expand");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "an expand drops the pin"
    );

    pin(&mut engine);
    engine.reset_section_bounds(&id).expect("reset");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "a reset drops the pin"
    );
}

/// Naming an auto section makes its line the athlete's: the next detection
/// that would re-cut its ground leaves it whole, under its id and name.
#[test]
fn a_named_section_survives_a_recut_of_its_ground() {
    let (mut engine, _dir) = fresh_engine();
    let straight = corridor_rides("ca", 0.0, 9, 0);
    let snap = ingest_step(&mut engine, "cold", &refs(&straight)).snapshot;
    let (trunk, _) = section_on(&snap, &corridor_ground(0.0)).expect("corpus fault: no trunk");
    let line_before = engine.get_section_by_id(&trunk).unwrap().polyline;

    engine
        .set_section_name(&trunk, Some("Morning Berg"))
        .expect("name");
    assert_eq!(engine.pinned_section_version(&trunk), Some(1));
    engine
        .set_section_name(&trunk, Some("Berg Loop"))
        .expect("rename");
    assert_eq!(engine.pinned_section_version(&trunk), Some(1));

    let forked = fork_rides("cf", 9, 20);
    ingest_step(&mut engine, "fork", &refs(&forked));

    let kept = engine
        .get_section_by_id(&trunk)
        .expect("the named section survives the fork");
    assert_eq!(kept.polyline, line_before);
    assert_eq!(
        engine
            .get_all_section_names()
            .get(&trunk)
            .map(String::as_str),
        Some("Berg Loop")
    );
    assert_eq!(engine.pinned_section_version(&trunk), Some(1));
    assert!(
        engine
            .section_history(&trunk)
            .iter()
            .all(|e| e.kind != "split"),
        "a pinned section is not split"
    );
}
