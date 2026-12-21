//! Registry seam contracts: the stateful section identity registry
//! (`persistence/sections/identity.rs`) against the pure hysteresis layer it
//! mirrors (`tracematch::sections::identity`).
//!
//! Five contracts, all driven through the full engine path (SQLite ingest ->
//! `detect_sections_background` -> `apply_sections_with_cache`):
//! - a no-new-data apply is a byte-level no-op on the DB and the registry,
//! - the registry's graves track the pure layer's tombstones after every
//!   apply, across restart, and through a restore,
//! - every promoting mutation relinquishes the real id and leaves no phantom
//!   carry, pending debounce, or UNIQUE collision behind,
//! - every registry row's payload polyline equals the pure layer's held
//!   ground (frozen rows hold prior geometry, adopted rows the batch's),
//! - one engine holding all durable ownership kinds at once survives repeat
//!   applies with the durable rows byte-unchanged.
//!
//! Synthetic geometry only; distinct corridors sit >100 m apart so the 50 m
//! ground metric never bridges them.
//!
//! Run:
//!   cargo test -p veloqrs --features synthetic --test app_synthetic -- identity_seam::

use tracematch::scenarios::LifecycleActivity;
use tracematch::{GpsPoint, shares_ground};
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

/// A full north-heading ride of the corridor at `east_m`, offset laterally by
/// `jitter_m` so consensus has real spread to average.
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

/// `count` laterally jittered rides of one corridor, every second day,
/// wide enough that even a short corpus spans past the occasion floor's
/// one-stay window (these scenarios exercise durable ownership, not
/// occasion support).
fn corridor_rides(prefix: &str, east_m: f64, count: usize, day0: i64) -> Vec<LifecycleActivity> {
    (0..count)
        .map(|i| {
            let jitter = (i as f64 - (count as f64 - 1.0) / 2.0) * 1.5;
            act(
                format!("{prefix}_{i:02}"),
                day0 + 2 * i as i64,
                corridor_ride(east_m, jitter),
            )
        })
        .collect()
}

/// A far-away two-point activity that forms no section: forces a fresh
/// detect+apply without perturbing any corridor.
fn filler_act(tag: &str, day: i64) -> LifecycleActivity {
    act(
        format!("filler_{tag}_{day}"),
        day,
        vec![pt(300_000.0, 0.0), pt(300_500.0, 0.0)],
    )
}

/// Ids of visible sections sharing ground with `ground`, sorted (BTreeMap
/// iteration order).
fn sections_on(snap: &SectionSnapshot, ground: &[GpsPoint]) -> Vec<String> {
    snap.sections
        .iter()
        .filter(|(_, f)| shares_ground(&f.polyline, ground))
        .map(|(id, _)| id.clone())
        .collect()
}

/// The busiest visible section on `ground`, so a small satellite cut never
/// masquerades as the corridor's carrier.
fn section_on(snap: &SectionSnapshot, ground: &[GpsPoint]) -> Option<(String, SectionFingerprint)> {
    snap.sections
        .iter()
        .filter(|(_, f)| shares_ground(&f.polyline, ground))
        .max_by_key(|(_, f)| f.visit_count)
        .map(|(id, f)| (id.clone(), f.clone()))
}

fn assert_graves_eq_tombstones(engine: &PersistentEngine, ctx: &str) {
    let mut graves: Vec<String> = engine
        .section_identity_grave_rows()
        .into_iter()
        .map(|(pid, _)| pid)
        .collect();
    graves.sort();
    assert_eq!(
        graves,
        engine.section_identity_tombstone_ids(),
        "{ctx}: the registry's graves diverged from the pure layer's tombstones"
    );
}

// ============================================================================
// 1. Back-to-back identical applies
// ============================================================================

// ============================================================================
// 2. Graves track tombstones
// ============================================================================

/// The graves corpus: corridors A and B, A's evidence removed after the cold
/// detect, three drain applies so A's dissolve debounce runs to its tombstone.
/// Returns everything the graves contracts assert against.
struct GravesRun {
    engine: PersistentEngine,
    dir: tempfile::TempDir,
    ground_a: Vec<GpsPoint>,
    rides_a: Vec<LifecycleActivity>,
    id_a: String,
    fp_a: SectionFingerprint,
    born_a: String,
}

fn run_graves_scenario(check_each_apply: bool) -> GravesRun {
    let (mut engine, dir) = fresh_engine();
    let ground_a = corridor_ground(0.0);
    let ground_b = corridor_ground(1_500.0);
    let rides_a = corridor_rides("a", 0.0, 9, 0);
    let rides_b = corridor_rides("b", 1_500.0, 9, 10);
    let mut pool = refs(&rides_a);
    pool.extend(refs(&rides_b));
    let cold = ingest_step(&mut engine, "cold", &pool).snapshot;
    let (id_a, fp_a) = section_on(&cold, &ground_a).expect("corpus fault: corridor A section");
    let (id_b, _) = section_on(&cold, &ground_b).expect("corpus fault: corridor B section");
    let born_a = engine
        .get_section_by_id(&id_a)
        .and_then(|s| s.created_at)
        .expect("created_at stamped on first save");
    if check_each_apply {
        assert_graves_eq_tombstones(&engine, "cold");
    }

    for aid in &fp_a.activity_ids {
        engine.remove_activity(aid).expect("remove_activity");
    }
    for i in 0..3 {
        let filler = filler_act("drain", 40 + i);
        let snap = ingest_step(&mut engine, "drain", &[&filler]).snapshot;
        if check_each_apply {
            assert_graves_eq_tombstones(&engine, &format!("drain {i}"));
        }
        if i == 2 {
            assert!(
                !engine.section_identity_tombstone_ids().is_empty(),
                "scenario fault: the sustained dissolve did not fire at k"
            );
            assert!(
                sections_on(&snap, &ground_a).is_empty(),
                "scenario fault: corridor A is still visible after its dissolve fired"
            );
            assert!(
                sections_on(&snap, &ground_b).contains(&id_b),
                "corridor B lost its id during A's dissolve"
            );
        }
    }
    GravesRun {
        engine,
        dir,
        ground_a,
        rides_a,
        id_a,
        fp_a,
        born_a,
    }
}

/// Scenario: the app restarts while corridor A sits in its grave, then A's
/// evidence returns.
/// Expected behaviour: the identity_state blob restores the registry exactly
/// (graves and tombstones included), so the ground still re-emerges under its
/// old real id and birth date. This is the gate a reseed cannot pass: a
/// reseed sees only the DB rows, so graves, tombstones, and debounce streaks
/// would be lost and the re-emerged ground would mint a fresh id. The green
/// `identity_registries_survive_restart` gate never catches a broken decode
/// because its grave-free growth state is one a reseed reproduces
/// byte-for-byte; this one holds the blob to a real round-trip.
#[test]
fn grave_restore_survives_restart() {
    let run = run_graves_scenario(false);
    let registry_before = run.engine.section_identity_fingerprint();
    let path = run.dir.path().join("lifecycle.db");
    let GravesRun {
        engine,
        rides_a,
        fp_a,
        id_a,
        born_a,
        ground_a,
        ..
    } = run;
    drop(engine);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("reopen");
    engine.load().expect("load");
    assert_eq!(
        engine.section_identity_fingerprint(),
        registry_before,
        "restart did not restore the registry blob exactly"
    );
    assert_graves_eq_tombstones(&engine, "after restart");
    assert!(
        engine
            .section_identity_grave_rows()
            .iter()
            .any(|(_, real)| real == &id_a),
        "the grave lost corridor A's real id across the restart"
    );

    let restore: Vec<&LifecycleActivity> = rides_a
        .iter()
        .filter(|a| fp_a.activity_ids.contains(&a.id))
        .collect();
    let snap = ingest_step(&mut engine, "restore", &restore).snapshot;
    assert_eq!(
        sections_on(&snap, &ground_a),
        vec![id_a.clone()],
        "the ground did not re-emerge under its old real id after the restart"
    );
    assert_eq!(
        engine
            .get_section_by_id(&id_a)
            .and_then(|s| s.created_at)
            .as_deref(),
        Some(born_a.as_str()),
        "the restored section lost its birth date across the restart"
    );
}

// ============================================================================
// 3. Promotion always relinquishes
// ============================================================================

// ============================================================================
// 4. The mirror invariant across every carry fate
// ============================================================================

// ============================================================================
// 5. Every durable ownership kind at once
// ============================================================================
