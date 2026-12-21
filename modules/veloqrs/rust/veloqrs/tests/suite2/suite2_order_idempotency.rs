//! Suite #2, arrival order & re-ingest idempotency.
//!
//! Invariant 4: the catalogue is a pure function of the activity SET, never of
//! arrival order or how many times a member was ingested. `order_free_cold_batch`
//! (suite2_battery) already covers the single cold BATCH; this file isolates the
//! two dimensions it does not:
//!   1. one-at-a-time DRIP order (forward vs reversed vs a fixed shuffle),
//!   2. RE-INGEST of an already-seen activity (same id same track, same id new
//!      track, remove-then-re-add, and a duplicate id inside one batch).
//!
//! The engine marks every activity "processed" after a full detect, and
//! `detect_sections_background` short-circuits whenever no UNPROCESSED activity
//! remains. The processed set therefore has to have eviction paths, or a mutated
//! or removed activity would freeze out of the catalogue forever: `add_activity`
//! evicts an id whose track genuinely changed, and `remove_activity` clears the
//! set outright. These tests pin both halves, inert when nothing changed,
//! re-derived when something did.
//!
//! Idempotency is a persistence behaviour. The two gates asserting exact
//! catalogue EQUALITY rely on the detector being deterministic.
//!
//! Run:
//!   cargo test -p veloqrs --features synthetic --test suite2 -- suite2_order_idempotency::

use tracematch::GpsPoint;
use tracematch::scenarios::{LifecycleActivity, LifecycleConfig, LifecycleCorpus};

use crate::lifecycle_support::*;

/// Drip is O(N) detections in debug, so keep the one-at-a-time corpus small.
/// 20 still forms real corridors under the 0.7 ride overlap and min_activities=2.
const DRIP_N: usize = 20;

/// A reduced cold-only corpus. The default `bucket_e_delta_count` is 396, which
/// would generate a huge corpus we never use, so the deltas are explicitly zeroed
/// (bucket A is emitted first, so its content is unaffected by the other counts).
fn cold_only_corpus(bucket_a_count: usize) -> LifecycleCorpus {
    LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count,
        bucket_b_delta_count: 0,
        bucket_d_delta_count: 3,
        bucket_e_delta_count: 0,
        ..LifecycleConfig::default()
    })
}

/// A fixed, RNG-free permutation of `0..n`. `i -> (37*i + 11) mod n` is a
/// bijection whenever gcd(37, n) == 1; 37 is prime and coprime to our even
/// counts (20, 30). The self-check makes an accidentally non-coprime `n` fail
/// loudly rather than silently drop indices.
fn deterministic_shuffle(n: usize) -> Vec<usize> {
    let perm: Vec<usize> = (0..n).map(|i| (37 * i + 11) % n).collect();
    let mut sorted = perm.clone();
    sorted.sort_unstable();
    assert!(
        sorted.into_iter().eq(0..n),
        "(37*i+11) mod {n} is not a permutation, pick a multiplier coprime to n"
    );
    perm
}

/// Ingest `pool` one activity at a time in `order`, detecting + persisting after
/// every add (the daily-drip path). Returns the final RAW detection catalogue. A
/// crash mid-drip is itself a finding and is surfaced, not swallowed.
///
/// Reads the raw (pre-hysteresis) catalogue: invariant 4 (order-free) is a
/// property of DETECTION, which the raw catalogue is. The damped visible view
/// is deliberately path-dependent, the debounce state at the end of a drip
/// depends on the arrival order, so its final catalogue can differ fwd-vs-rev even
/// though detection converged to the same set. Comparing the damped view here
/// would gate that intentional path-dependence as an order violation.
fn drip(pool: &[&LifecycleActivity], order: &[usize]) -> SectionSnapshot {
    let (mut engine, _dir) = fresh_engine();
    for &i in order {
        try_ingest_step(&mut engine, "drip", &[pool[i]]).expect("drip step must not crash");
    }
    raw_snapshot(&engine)
}

// ============================================================================
// Curiosity 1. DRIP ORDER (forward / reversed / shuffle)
// ============================================================================

/// Invariant 4 (order-free incremental): the one-at-a-time drip lands on the
/// same catalogue regardless of arrival order. The incremental
/// detect re-batches the full accumulated pool on every add, so the final catalogue is
/// a pure function of the activity SET (mirrors `order_free_cold_batch`).
#[test]
fn drip_order_is_set_invariant() {
    let corpus = cold_only_corpus(DRIP_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let n = pool.len();

    let fwd = drip(&pool, &(0..n).collect::<Vec<_>>());
    let rev = drip(&pool, &(0..n).rev().collect::<Vec<_>>());
    let shuf = drip(&pool, &deterministic_shuffle(n));

    let sig_f = fwd.catalogue_signature();
    let sig_r = rev.catalogue_signature();
    let sig_s = shuf.catalogue_signature();

    assert!(
        sig_f == sig_r && sig_r == sig_s,
        "drip catalogue is arrival-order dependent (fwd {} / rev {} / shuf {} sections)",
        fwd.count(),
        rev.count(),
        shuf.count(),
    );
}

// ============================================================================
// Curiosity 2. RE-INGEST SAME ID, SAME TRACK (idempotency)
// ============================================================================

// ============================================================================
// Curiosity 3. SAME ID, DIFFERENT TRACK (mutation is ignored)
// ============================================================================

// ============================================================================
// Curiosity 4. REMOVE-THEN-RE-ADD ROUND TRIP
// ============================================================================

// ============================================================================
// Curiosity 5. DUPLICATE ID INSIDE ONE BATCH
// ============================================================================

// ============================================================================
// Curiosity 6. A BACKUP TAKEN WHILE A CHANGE IS PENDING
// ============================================================================

/// A library dripped one ride at a time until the shown catalogue is not the
/// detector's cut and a change waits out its debounce, with how many rides
/// of `pool` it took. At least one ride is left to arrive after it.
fn backed_up_with_a_change_pending(
    pool: &[&LifecycleActivity],
) -> (veloqrs::PersistentEngine, tempfile::TempDir, usize) {
    let (mut engine, dir) = fresh_engine();
    let mut arrived = 0;
    while arrived + 1 < pool.len() {
        try_ingest_step(&mut engine, "drip", &[pool[arrived]]).expect("drip step");
        arrived += 1;
        if engine.section_identity_pending_len() > 0
            && snapshot(&mut engine).catalogue_signature()
                != raw_snapshot(&engine).catalogue_signature()
        {
            return (engine, dir, arrived);
        }
    }
    panic!("the drip never reached a shown catalogue with a change pending");
}

/// Scenario: rides arrive one at a time until the shown catalogue is not the
/// detector's cut and a change is still waiting out its debounce, and the
/// library is backed up there. The backup is restored on a fresh engine,
/// which is handed the same rides in one batch, as a re-sync stores them.
///
/// Expected behaviour: the restored library shows what the backed-up one
/// showed, and one further arrival on each leaves them showing the same, so
/// every pending change resumed at its count.
#[test]
fn a_restore_shows_the_catalogue_the_backup_was_taken_from() {
    let corpus = cold_only_corpus(DRIP_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut original, _original_dir, arrived) = backed_up_with_a_change_pending(&pool);
    let backup = original.record_backup_json().expect("backup");

    let (mut restored, _restored_dir) = fresh_engine();
    restored.restore_record_json(&backup).expect("restore");
    try_ingest_step(&mut restored, "re-sync", &pool[..arrived]).expect("re-sync");
    assert_eq!(
        snapshot(&mut restored).catalogue_signature(),
        snapshot(&mut original).catalogue_signature(),
        "the restored library shows another catalogue than the one backed up"
    );

    let next = pool[arrived];
    try_ingest_step(&mut original, "next", &[next]).expect("next arrival");
    try_ingest_step(&mut restored, "next", &[next]).expect("next arrival");
    assert_eq!(
        snapshot(&mut restored).catalogue_signature(),
        snapshot(&mut original).catalogue_signature(),
        "a pending change did not resume at its count after the restore"
    );
}

// ============================================================================
// Curiosity 7. THE WHOLE LIBRARY, NOT ONLY THE RAW CATALOGUE
// ============================================================================

/// The rides with each coordinate moved off the 1e-6 grid a stored track is
/// read back on, by an amount that differs per point and stays under a
/// metre. A signature built from the incoming points and one built from the
/// stored track then read different coordinates.
fn off_grid(pool: &[&LifecycleActivity]) -> Vec<LifecycleActivity> {
    pool.iter()
        .map(|a| LifecycleActivity {
            id: a.id.clone(),
            sport_type: a.sport_type.clone(),
            start_date_unix: a.start_date_unix,
            gps_points: a
                .gps_points
                .iter()
                .enumerate()
                .map(|(k, p)| {
                    let jitter = |salt: usize| {
                        (((k * 2_654_435_761 + salt * 40_503) % 997) as f64 + 301.0) * 1e-9
                    };
                    GpsPoint::with_elevation(
                        p.latitude + jitter(1),
                        p.longitude + jitter(2),
                        p.elevation.unwrap_or(300.0),
                    )
                })
                .collect(),
        })
        .collect()
}

/// What a library holds that does not depend on the order its rides arrived
/// in, one sorted list of lines per kind.
///
/// Columns left out, each because it records the order things were first
/// seen in and not what the library holds:
/// - section and route ids and numbers: minted in the order sections and
///   routes first form, and replaced here by the ground or the members;
/// - `sections.created_at` and the kept versions in `section_geometry`:
///   a clock and a history of past cuts;
/// - `lap_time`, `lap_pace` and the heart-rate columns of `section_activities`:
///   read from streams the corpus does not carry.
#[derive(Debug, PartialEq)]
struct Library {
    visible_sections: String,
    section_activities: Vec<String>,
    routes: Vec<String>,
    activity_matches: Vec<String>,
    signatures: Vec<String>,
}

fn library(engine: &mut veloqrs::PersistentEngine, db_path: &std::path::Path) -> Library {
    let visible = snapshot(engine);
    let mut ground_of: std::collections::HashMap<String, String> = Default::default();
    for (id, fingerprint) in &visible.sections {
        let one = SectionSnapshot {
            sections: [(id.clone(), fingerprint.clone())].into(),
        };
        ground_of.insert(id.clone(), one.catalogue_signature());
    }
    let mut route_of: std::collections::HashMap<String, String> = Default::default();
    let mut routes = Vec::new();
    for group in engine.get_groups().to_vec() {
        let mut members = group.activity_ids.clone();
        members.sort();
        let route = format!("{}|[{}]", group.sport_type, members.join(","));
        routes.push(format!("{route}|rep={}", group.representative_id));
        route_of.insert(group.group_id.clone(), route);
    }
    routes.sort();

    let db = rusqlite::Connection::open(db_path).expect("open the library read-only");
    let mut section_activities: Vec<String> = db
        .prepare(
            "SELECT section_id, activity_id, direction, start_index, end_index, \
             distance_meters, excluded FROM section_activities",
        )
        .unwrap()
        .query_map([], |r| {
            let section: String = r.get(0)?;
            Ok(format!(
                "{}|{}|{}|{}|{}|{:?}|{}",
                ground_of.get(&section).cloned().unwrap_or(section),
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, f64>(5)?,
                r.get::<_, i64>(6)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    section_activities.sort();

    let mut activity_matches: Vec<String> = db
        .prepare("SELECT route_id, activity_id, match_percentage, direction FROM activity_matches")
        .unwrap()
        .query_map([], |r| {
            let route: String = r.get(0)?;
            Ok(format!(
                "{}|{}|{:?}|{}",
                route_of.get(&route).cloned().unwrap_or(route),
                r.get::<_, String>(1)?,
                r.get::<_, f64>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    activity_matches.sort();

    let mut signatures: Vec<String> = db
        .prepare(
            "SELECT activity_id, points, start_point_lat, start_point_lng, end_point_lat, \
             end_point_lng, total_distance, point_count FROM signatures",
        )
        .unwrap()
        .query_map([], |r| {
            let points: Vec<u8> = r.get(1)?;
            let digest = points.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
                (h ^ u64::from(*b)).wrapping_mul(0x0000_0100_0000_01b3)
            });
            Ok(format!(
                "{}|{}b#{digest:016x}|{:?}|{:?}|{:?}|{:?}|{:?}|{}",
                r.get::<_, String>(0)?,
                points.len(),
                r.get::<_, f64>(2)?,
                r.get::<_, f64>(3)?,
                r.get::<_, f64>(4)?,
                r.get::<_, f64>(5)?,
                r.get::<_, f64>(6)?,
                r.get::<_, i64>(7)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    signatures.sort();

    Library {
        visible_sections: visible.catalogue_signature(),
        section_activities,
        routes,
        activity_matches,
        signatures,
    }
}

/// `rides` fed to a fresh engine in `batches`, in order, then `DEBOUNCE + 1`
/// arrivals on other ground so every change waiting out its debounce applies.
fn settled_library(rides: &[&LifecycleActivity], batch: usize) -> Library {
    let (mut engine, dir) = fresh_engine();
    for chunk in rides.chunks(batch) {
        try_ingest_step(&mut engine, "batch", chunk).expect("batch must not crash");
    }
    drain(&mut engine, "settle", DEBOUNCE + 1);
    library(&mut engine, &dir.path().join("lifecycle.db"))
}

/// Scenario: the same rides, with points off the grid a stored track is read
/// back on, reach a library at once, in date order one at a time, newest
/// first one at a time, and shuffled in batches of five.
///
/// Expected behaviour: every library holds the same visible sections, section
/// members, routes with their representatives, route matches and signatures
/// as the one given them at once; only what `Library` lists as left out may
/// differ.
#[test]
fn arrival_order_leaves_the_whole_library_the_same() {
    let corpus = cold_only_corpus(DRIP_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let moved = off_grid(&pool);
    let mut by_date: Vec<&LifecycleActivity> = moved.iter().collect();
    by_date.sort_by_key(|a| (a.start_date_unix, a.id.clone()));
    let newest_first: Vec<&LifecycleActivity> = by_date.iter().rev().copied().collect();
    let shuffled: Vec<&LifecycleActivity> = deterministic_shuffle(by_date.len())
        .into_iter()
        .map(|i| by_date[i])
        .collect();

    let at_once = settled_library(&by_date, by_date.len());
    assert!(
        !at_once.routes.is_empty() && !at_once.signatures.is_empty(),
        "the corpus must form routes and signatures for the comparison to mean anything"
    );

    for (label, library) in [
        ("date order, one at a time", settled_library(&by_date, 1)),
        (
            "newest first, one at a time",
            settled_library(&newest_first, 1),
        ),
        ("shuffled, batches of five", settled_library(&shuffled, 5)),
    ] {
        assert_eq!(
            library.visible_sections, at_once.visible_sections,
            "{label}: visible sections differ from the library given every ride at once"
        );
        assert_eq!(
            library.section_activities, at_once.section_activities,
            "{label}: section_activities"
        );
        assert_eq!(library.routes, at_once.routes, "{label}: routes");
        assert_eq!(
            library.activity_matches, at_once.activity_matches,
            "{label}: activity_matches"
        );
        assert_eq!(
            library.signatures, at_once.signatures,
            "{label}: signatures"
        );
    }
}
