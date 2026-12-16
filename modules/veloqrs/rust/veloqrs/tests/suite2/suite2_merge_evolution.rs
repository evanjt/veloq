//! Suite #2: merge, near-duplicate/cross-sport, evolution, and delete.
//!
//! The auto-morph-vs-identity question (invariants 1, 2, 6, 7, 8). A user
//! merge, a near-duplicate corridor, a cross-sport shared corridor, an
//! evolving unpinned section, and a hard delete each probe whether the engine
//! keeps a stable, honest catalogue across resyncs. Persistence-layer
//! behaviour. Snapshots
//! read the user-visible DB view (`get_sections_by_type(None)`).
//!
//! Cross-sport merge is not a separate call here: `apply_sections` runs it in
//! its finalize tail, so every `ingest_step` already exercises it.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test suite2 -- suite2_merge_evolution::`

use rusqlite::Connection;
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use tracematch::GpsPoint;
use tracematch::scenarios::{LifecycleActivity, LifecycleCorpus};

use crate::fixture_support::default_corpus;
use crate::lifecycle_support::*;

/// Corpus generator constant, mirrored so the parallel-street ground can be
/// reconstructed exactly (the generator offsets in latitude only).
const METERS_PER_DEG_LAT: f64 = 111_320.0;

fn corpus() -> LifecycleCorpus {
    default_corpus()
}

/// A fingerprint carrying only ground, for `ground_matches` against a corridor
/// truth polyline. The match reads `polyline` alone; the rest is inert.
fn ground_fp(polyline: Vec<GpsPoint>) -> SectionFingerprint {
    SectionFingerprint {
        activity_ids: BTreeSet::new(),
        visit_count: 0,
        polyline_point_count: polyline.len(),
        distance_meters: 0.0,
        polyline,
        sport_type: String::new(),
        rank_score: None,
        klass: None,
        is_user_defined: false,
    }
}

/// Whether a line sits between two truths where they are apart: of the
/// line's points whose nearest main point is more than `GROUND_TOL_M` from
/// the parallel truth, at least 60% lie within tolerance of both. A line on
/// either truth fails on the separated stretch; only a midline blob passes.
fn straddles(line: &[GpsPoint], main: &[GpsPoint], parallel: &[GpsPoint]) -> bool {
    let nearest = |p: &GpsPoint, truth: &[GpsPoint]| -> (f64, GpsPoint) {
        truth
            .iter()
            .map(|q| (tracematch::geo_utils::haversine_distance(p, q), *q))
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .unwrap()
    };
    let mut apart = 0usize;
    let mut between = 0usize;
    for p in line {
        let (dm, nearest_main) = nearest(p, main);
        let (sep, _) = nearest(&nearest_main, parallel);
        if sep <= GROUND_TOL_M {
            continue;
        }
        apart += 1;
        let (dp, _) = nearest(p, parallel);
        if dm <= GROUND_TOL_M && dp <= GROUND_TOL_M {
            between += 1;
        }
    }
    apart > 0 && between as f64 >= 0.6 * apart as f64
}

/// The parallel-street ground: the ride corridor shifted north by `offset_m`,
/// exactly as the corpus seeds its near-miss activities. Lets us ask whether a
/// single section bridges the primary corridor and its 60 m neighbour.
fn parallel_ground(ride_main: &[GpsPoint], offset_m: f64) -> Vec<GpsPoint> {
    ride_main
        .iter()
        .map(|p| {
            GpsPoint::with_elevation(
                p.latitude + offset_m / METERS_PER_DEG_LAT,
                p.longitude,
                p.elevation.unwrap_or(300.0),
            )
        })
        .collect()
}

/// Distinct true sports among a section's members, per the corpus sport map. A
/// set of size > 1 is a cross-sport-collapsed section: a Run filed under a
/// Ride heading (or vice versa), whose per-sport performance view is lost.
fn member_sports(sport_map: &HashMap<String, String>, ids: &BTreeSet<String>) -> BTreeSet<String> {
    ids.iter()
        .filter_map(|id| sport_map.get(id).cloned())
        .collect()
}

/// Junction rows whose section no longer exists. The honest orphan count: a
/// leaked `section_activities` row keeps counting toward nothing and silently
/// bloats the table. Read raw because the visible view cannot see orphans.
fn orphan_junction_rows(db_path: &Path) -> i64 {
    let db = Connection::open(db_path).expect("open raw db for orphan check");
    db.query_row(
        "SELECT COUNT(*) FROM section_activities WHERE section_id NOT IN (SELECT id FROM sections)",
        [],
        |r| r.get(0),
    )
    .unwrap_or(0)
}

/// Sport map over the whole corpus, for cross-referencing member sports.
fn sport_map(corpus: &LifecycleCorpus) -> HashMap<String, String> {
    corpus
        .through_e()
        .iter()
        .map(|a| (a.id.clone(), a.sport_type.clone()))
        .collect()
}

// ============================================================================
// Curiosity 1: MERGE (merge_user_sections)
// ============================================================================

/// Gate: a merge must not leak junction rows for the consumed section.
/// `merge_user_sections` moves the rows then deletes the donor's remainder, so
/// no `section_activities` row points at a deleted section.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn merge_leaves_no_orphaned_junction_rows() {
    let corpus = corpus();
    let (mut engine, dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a()).snapshot;

    let (primary_id, primary) = busiest_section(&cold).expect("a primary section");
    let (secondary_id, _) = cold
        .sections
        .iter()
        .filter(|(id, f)| **id != primary_id && !ground_matches(&primary, f))
        .max_by_key(|(_, f)| f.visit_count)
        .map(|(id, f)| (id.clone(), f.clone()))
        .expect("a distinct section to consume");

    engine
        .merge_user_sections(&primary_id, &secondary_id)
        .expect("merge_user_sections");

    let orphans = orphan_junction_rows(&dir.path().join("lifecycle.db"));
    assert_eq!(
        orphans, 0,
        "merge leaked {orphans} junction rows pointing at the deleted donor section"
    );
}

/// A user merge survives a later resync as the merge, a durable user-defined
/// fact, not as a coincidence. A naive id-present check would pass even if the
/// id merely reappeared as a fresh auto section, so this asserts the honest
/// signal: the surviving section must be user-defined and still hold the
/// primary's rides, with no ride the library already held outside the two
/// members. The rides the resync brings do join it, as they join any section
/// the athlete made. That is the merge being recorded as durable user intent
/// and stable identity stopping the wipe from undoing it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn merge_survives_resync() {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a()).snapshot;

    let (primary_id, primary) = busiest_section(&cold).expect("a primary section");
    let (secondary_id, secondary) = cold
        .sections
        .iter()
        .filter(|(id, f)| **id != primary_id && !ground_matches(&primary, f))
        .max_by_key(|(_, f)| f.visit_count)
        .map(|(id, f)| (id.clone(), f.clone()))
        .expect("a distinct section to merge");
    let union: BTreeSet<String> = primary
        .activity_ids
        .union(&secondary.activity_ids)
        .cloned()
        .collect();

    let arrived: BTreeSet<String> = corpus
        .bucket_d_delta
        .iter()
        .map(|ride| ride.id.clone())
        .collect();
    let allowed: BTreeSet<String> = union.union(&arrived).cloned().collect();

    let merged_id = engine
        .merge_user_sections(&primary_id, &secondary_id)
        .expect("merge_user_sections");

    let after = try_ingest_step(&mut engine, "resync", &refs(&corpus.bucket_d_delta))
        .expect("resync after a merge must not crash")
        .snapshot;

    match after.sections.get(&merged_id) {
        None => panic!("merged section {merged_id} was wiped by the resync (merge undone)"),
        Some(kept) => assert!(
            kept.is_user_defined
                && primary.activity_ids.is_subset(&kept.activity_ids)
                && kept.activity_ids.is_subset(&allowed),
            "merge not durable: id {merged_id} reappeared as a fresh auto section \
             (is_user_defined={}, primary_rides_kept={}, only_merged_rides={}). The merge was undone, not honoured",
            kept.is_user_defined,
            primary.activity_ids.is_subset(&kept.activity_ids),
            kept.activity_ids.is_subset(&allowed),
        ),
    }
}

// ============================================================================
// Curiosity 2: NEAR-DUPLICATE / CROSS-SPORT
// ============================================================================

/// Target gate: a section must never span a corridor and its near-duplicate
/// (invariant 8, under-represent never merge). Red if the consensus method
/// welds the ride corridor and its 60 m parallel into one midline blob; green
/// if it keeps them disjoint or drops the thinner one. The ignore reason is the
/// v1 failure the redesign targets; flip to a live guard if the detector already
/// holds.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn near_duplicate_corridors_stay_disjoint() {
    let corpus = corpus();
    let ride_main = ground_fp(corpus.corridors[0].polyline.clone());
    let parallel = ground_fp(parallel_ground(&corpus.corridors[0].polyline, 60.0));

    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a()).snapshot;

    // The parallel street is a latitude shift of a winding corridor, so on
    // the corridor's north-south legs the two lines coincide and a section
    // there matches both truths on ground alone. Bridging is judged where
    // the truths are apart: a section sits between them only if most of
    // its points are within tolerance of both where they are separated.
    let bridging: Vec<String> = cold
        .sections
        .iter()
        .filter(|(_, f)| ground_matches(f, &ride_main) && ground_matches(f, &parallel))
        .filter(|(_, f)| straddles(&f.polyline, &ride_main.polyline, &parallel.polyline))
        .map(|(id, _)| id.clone())
        .collect();
    assert!(
        bridging.is_empty(),
        "sections {bridging:?} bridge the ride corridor and its 60m parallel (invariant 8)"
    );
}

/// Gate (invariant 2): the detector pools sports, so a corridor two sports share is
/// ONE section carrying the traversals of both, headed by a sport its own
/// traffic does. A red is a heading nobody rode: a placeholder label, or a
/// sport a minority of the members do, either of which puts a running effort
/// under a nonsensical PR. The per-sport comparison view is a leaderboard-layer
/// split of these members, not a second section, so it is not gated here.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_cross_sport_corridor_is_one_section_headed_by_its_own_traffic() {
    let corpus = corpus();
    let smap = sport_map(&corpus);

    // The cross-sport corridor carries runs alone in bucket A. Through
    // bucket B both sports run it end to end.
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_b()).snapshot;

    let mixed: Vec<(&String, &SectionFingerprint, BTreeSet<String>)> = cold
        .sections
        .iter()
        .filter_map(|(id, f)| {
            let sports = member_sports(&smap, &f.activity_ids);
            (sports.len() > 1).then_some((id, f, sports))
        })
        .collect();
    assert!(
        !mixed.is_empty(),
        "no section pools two sports, so pooling is off and this gate proves nothing"
    );

    for (id, f, sports) in &mixed {
        assert!(
            sports.contains(&f.sport_type),
            "section {id} is headed {} but its members ride {sports:?}",
            f.sport_type
        );
        let heading_count = f
            .activity_ids
            .iter()
            .filter(|a| smap.get(*a) == Some(&f.sport_type))
            .count();
        let best = sports
            .iter()
            .map(|s| {
                f.activity_ids
                    .iter()
                    .filter(|a| smap.get(*a) == Some(s))
                    .count()
            })
            .max()
            .unwrap_or(0);
        assert_eq!(
            heading_count, best,
            "section {id} is headed {} on {heading_count} of its traversals while another sport has {best}",
            f.sport_type
        );
    }
}

// ============================================================================
// Curiosity 3: EVOLUTION / AUTO-MORPH (the headline, invariant 7)
// ============================================================================

/// Track the section that best matches `corridor` in a snapshot: its id,
/// visit_count, and distance. `None` if the ground vanished.
fn track(snap: &SectionSnapshot, corridor: &SectionFingerprint) -> Option<(String, u32, f64)> {
    snap.sections
        .iter()
        .filter(|(_, f)| ground_matches(corridor, f))
        .max_by_key(|(_, f)| f.visit_count)
        .map(|(id, f)| (id.clone(), f.visit_count, f.distance_meters))
}

/// Auto-morph honesty: as a corridor accumulates traversals across two resyncs
/// it must never shed history silently. Its visit_count falls only on a step
/// that fired a re-cut of that section, which the ledger narrates and which
/// takes the count of the line it fired with, the line one batch of the same
/// rides draws. The ground never vanishes from the catalogue while activities
/// are only being added. A red here is a section silently shedding traversals
/// as it grows.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn unpinned_corridor_never_loses_visits_as_it_grows() {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();

    let s_a = ingest_step(&mut engine, "a/cold", &corpus.through_a()).snapshot;
    let (busy_id, busy) = busiest_section(&s_a).expect("a busy corridor to follow");
    let corridor = ground_fp(busy.polyline.clone());

    let at = |snap: &SectionSnapshot, step: &str| {
        track(snap, &corridor)
            .unwrap_or_else(|| panic!("corridor {busy_id} vanished from the catalogue at {step}"))
    };
    let mut held = at(&s_a, "a/cold");
    let steps: [(&str, Vec<&LifecycleActivity>); 2] = [
        ("b/expand", refs(&corpus.bucket_b_delta)),
        ("c/single", vec![&corpus.bucket_c_single]),
    ];
    for (label, activities) in steps {
        let events_before = engine.section_history(&held.0).len();
        let snap = ingest_step(&mut engine, label, &activities).snapshot;
        let now = at(&snap, label);
        if now.1 < held.1 {
            let recut = engine
                .section_history(&held.0)
                .iter()
                .skip(events_before)
                .any(|e| e.kind == "recut");
            assert!(
                now.0 == held.0 && recut,
                "corridor {busy_id} lost traversals at {label} with no re-cut fired: visit_count {} -> {}",
                held.1,
                now.1
            );
        }
        held = now;
    }
}

/// Invariant 7, hysteresis: an unpinned section keeps its identity as its
/// extent evolves. Asserts `identity_retention >= 0.85` across both the big
/// expand (a->b) and the single add (b->c). The assign-once identity layer
/// carries the id with the corridor, so a growing set adds sections instead of
/// reshuffling ids off their ground.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn unpinned_evolution_keeps_identity() {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();

    let s_a = ingest_step(&mut engine, "a/cold", &corpus.through_a()).snapshot;
    let s_b = ingest_step(&mut engine, "b/expand", &refs(&corpus.bucket_b_delta)).snapshot;
    let s_c = ingest_step(&mut engine, "c/single", &[&corpus.bucket_c_single]).snapshot;

    assert_catalogue_populated("a/cold", &s_a);
    assert_catalogue_populated("b/expand", &s_b);
    let ab = identity_retention(&s_a, &s_b);
    let bc = identity_retention(&s_b, &s_c);
    assert!(
        ab >= 0.85 && bc >= 0.85,
        "evolution renumbered sections: identity_retention a->b={ab:.2}, b->c={bc:.2} \
         (want >= 0.85, surviving ground kept its id)"
    );
}

// ============================================================================
// Curiosity 4: DELETE-THEN-RESYNC
// ============================================================================

/// A deleted corridor must not re-emerge on resync (invariant 6).
/// `delete_section` records a durable `section_intents` row before the row
/// delete, and the emitter suppresses that ground on every later detect.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn deleted_corridor_stays_deleted() {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a()).snapshot;
    let (id, deleted_ground) = busiest_section(&cold).expect("a busy corridor to delete");

    engine.delete_section(&id).expect("delete_section");
    let after = ingest_step(&mut engine, "resync", &refs(&corpus.bucket_b_delta)).snapshot;

    let reemerged = after
        .sections
        .values()
        .any(|s| ground_matches(&deleted_ground, s));
    assert!(
        !reemerged,
        "deleted corridor {id} re-emerged as a visible section after resync (invariant 6)"
    );
}
