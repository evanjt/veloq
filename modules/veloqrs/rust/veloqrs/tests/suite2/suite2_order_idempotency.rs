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

use std::collections::BTreeSet;

use tracematch::GpsPoint;
use tracematch::scenarios::{LifecycleActivity, LifecycleConfig, LifecycleCorpus};

use crate::lifecycle_support::*;

/// Drip is O(N) detections in debug, so keep the one-at-a-time corpus small.
/// 20 still forms real corridors under the 0.7 ride overlap and min_activities=2.
const DRIP_N: usize = 20;
/// Cold set for the re-ingest tests: one batch detect, then a couple of steps.
const COLD_N: usize = 30;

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

/// The activity in `pool` with the given id (its GPS is what we re-ingest).
fn activity_by_id<'a>(pool: &[&'a LifecycleActivity], id: &str) -> &'a LifecycleActivity {
    pool.iter()
        .copied()
        .find(|a| a.id == id)
        .expect("section activity id must be in the ingested pool")
}

/// Same activity, track shifted ~2.2 km north, clearly different ground that
/// cannot ground-match the original corridor (50 m tolerance).
fn with_shifted_track(a: &LifecycleActivity, dlat_deg: f64) -> LifecycleActivity {
    LifecycleActivity {
        id: a.id.clone(),
        sport_type: a.sport_type.clone(),
        start_date_unix: a.start_date_unix,
        gps_points: a
            .gps_points
            .iter()
            .map(|p| {
                GpsPoint::with_elevation(
                    p.latitude + dlat_deg,
                    p.longitude,
                    p.elevation.unwrap_or(300.0),
                )
            })
            .collect(),
    }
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

/// Guard: re-ingesting an unchanged activity is idempotent, the catalogue is
/// byte-identical. The re-added id is already processed and its track compares
/// equal, so detection short-circuits and returns the existing sections
/// untouched. Paired with `reingest_different_track_updates_catalogue`: a
/// verbatim re-ingest must be inert, a genuine change must not be.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn reingest_same_id_is_idempotent() {
    let corpus = cold_only_corpus(COLD_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &pool).snapshot;
    let victim = activity_by_id(
        &pool,
        busiest_section(&cold)
            .expect("a section")
            .1
            .activity_ids
            .iter()
            .next()
            .expect("a contributor"),
    );

    let after = try_ingest_step(&mut engine, "reingest", &[victim])
        .expect("re-ingest must not crash")
        .snapshot;

    assert_eq!(
        cold.catalogue_signature(),
        after.catalogue_signature(),
        "re-ingesting an identical activity changed the catalogue (not idempotent)",
    );
}

// ============================================================================
// Curiosity 3. SAME ID, DIFFERENT TRACK (mutation is ignored)
// ============================================================================

/// Replacing a seen activity's track with different ground perturbs the
/// catalogue: the section it fed can no longer describe the old corridor
/// unchanged. `add_activity` compares the incoming track against the stored one
/// and evicts the id from the processed set on a genuine change, so the next
/// detect re-derives the touched sections instead of short-circuiting.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn reingest_different_track_updates_catalogue() {
    let corpus = cold_only_corpus(COLD_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut engine, _dir) = fresh_engine();
    ingest_step(&mut engine, "cold", &pool);
    // Freshness is a DETECTION property, so compare the RAW catalogue: an
    // append-only damped fold never drops the moved contributor from the section
    // it fed, so the visible view legitimately would not change on a single move
    // (the damped view has no member-level purge). Detection re-derives
    // immediately.
    let cold = raw_snapshot(&engine);
    let original = activity_by_id(
        &pool,
        busiest_section(&cold)
            .expect("a section")
            .1
            .activity_ids
            .iter()
            .next()
            .expect("a contributor"),
    );
    let mutated = with_shifted_track(original, 0.02);

    try_ingest_step(&mut engine, "reingest-moved", &[&mutated]).expect("re-ingest must not crash");
    let after = raw_snapshot(&engine);

    assert_ne!(
        cold.catalogue_signature(),
        after.catalogue_signature(),
        "moving a contributing activity's track left the catalogue unchanged (mutation ignored)",
    );
}

// ============================================================================
// Curiosity 4. REMOVE-THEN-RE-ADD ROUND TRIP
// ============================================================================

/// A remove-then-re-add round trip passes THROUGH an effective removal: after
/// removing a contributor the catalogue stops referencing it (S1) before the
/// re-add restores S0. `remove_activity` clears the processed set, so the
/// after-remove detect re-derives the catalogue without the victim instead of
/// short-circuiting on a stale processed mark. The S2 == S0 half asserts
/// catalogue-signature EQUALITY, mirroring `drip_order_is_set_invariant`. (The
/// evidence-purge view of the same rows is `remove_activity_purges_evidence` in
/// suite2_lifecycle.)
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn remove_readd_roundtrips_through_effective_removal() {
    let corpus = cold_only_corpus(COLD_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut engine, _dir) = fresh_engine();
    ingest_step(&mut engine, "cold", &pool);
    // Detection-freshness gate, so read the RAW catalogue: the damped fold is
    // append-only and would keep the removed victim as a phantom member of a
    // surviving section (member-level purge on remove is the junction-FK cascade),
    // but DETECTION re-derives the catalogue without it immediately.
    let s0 = raw_snapshot(&engine);
    let victim = activity_by_id(
        &pool,
        busiest_section(&s0)
            .expect("a section")
            .1
            .activity_ids
            .iter()
            .next()
            .expect("a contributor"),
    );

    engine.remove_activity(&victim.id).expect("remove_activity");
    try_ingest_step(&mut engine, "after-remove", &[]).expect("detect after remove must not crash");
    let s1 = raw_snapshot(&engine);

    let still_referenced = s1
        .sections
        .values()
        .any(|s| s.activity_ids.contains(&victim.id));
    assert!(
        !still_referenced,
        "removed activity {} still contributes to the catalogue, removal never reached it",
        victim.id,
    );

    try_ingest_step(&mut engine, "after-readd", &[victim])
        .expect("detect after re-add must not crash");
    let s2 = raw_snapshot(&engine);
    assert_eq!(
        s0.catalogue_signature(),
        s2.catalogue_signature(),
        "re-adding the removed activity did not restore the original catalogue",
    );
}

// ============================================================================
// Curiosity 5. DUPLICATE ID INSIDE ONE BATCH
// ============================================================================

/// Guard: a duplicate id inside one batch collapses to a single stored activity
/// (INSERT OR REPLACE) and never crashes, the direct, unconfounded effect of the
/// duplicate. Catalogue equality is deliberately NOT asserted here: the
/// guard is about storage, and catalogue equality is gated by
/// `order_free_cold_batch`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn duplicate_in_batch_collapses_storage() {
    let corpus = cold_only_corpus(COLD_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();

    let (mut e_single, _d1) = fresh_engine();
    let single = ingest_step(&mut e_single, "single", &pool);

    let mut doubled: Vec<&LifecycleActivity> = pool.clone();
    doubled.insert(0, pool[0]);
    let (mut e_dup, _d2) = fresh_engine();
    let dup = try_ingest_step(&mut e_dup, "dup", &doubled).expect("dup batch must not crash");

    assert_eq!(
        single.activity_count, dup.activity_count,
        "a duplicate id in one batch was stored as two activities (expected INSERT OR REPLACE collapse)",
    );
}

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

/// Scenario: the same backup restored onto a library whose re-sync stores the
/// rides in two pages, with a detect after each.
///
/// Expected behaviour: the first detect shows each section with the rides
/// stored so far and none it has not stored, in the saved catalogue and in
/// the one held in memory, and once the second page is in
/// the library shows what the backed-up one showed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restore_re_synced_in_pages_shows_only_stored_rides_until_all_are_back() {
    let corpus = cold_only_corpus(DRIP_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut original, _original_dir, arrived) = backed_up_with_a_change_pending(&pool);
    let backup = original.record_backup_json().expect("backup");

    let (mut restored, _restored_dir) = fresh_engine();
    restored.restore_record_json(&backup).expect("restore");
    let half = arrived / 2;
    let first_page = try_ingest_step(&mut restored, "first page", &pool[..half])
        .expect("a detect on part of the rides must not fail")
        .snapshot;
    let stored: BTreeSet<&str> = pool[..half].iter().map(|a| a.id.as_str()).collect();
    for section in first_page.sections.values() {
        assert!(
            section
                .activity_ids
                .iter()
                .all(|id| stored.contains(id.as_str())),
            "a section shows a ride the restore has not stored"
        );
    }
    for section in restored.get_sections() {
        assert!(
            section
                .activity_ids
                .iter()
                .chain(section.activity_portions.iter().map(|p| &p.activity_id))
                .all(|id| stored.contains(id.as_str())),
            "the catalogue the matcher reads holds a ride the restore has not stored"
        );
    }

    try_ingest_step(&mut restored, "second page", &pool[half..arrived]).expect("second page");
    assert_eq!(
        snapshot(&mut restored).catalogue_signature(),
        snapshot(&mut original).catalogue_signature(),
        "the restored library shows another catalogue once every ride is back"
    );
}

/// Store `rides` as a download does, with no detect behind them.
fn store(engine: &mut veloqrs::PersistentEngine, rides: &[&LifecycleActivity]) {
    for a in rides {
        engine
            .add_activity(a.id.clone(), a.gps_points.clone(), a.sport_type.clone())
            .expect("add_activity");
        engine
            .update_activity_metadata(&a.id, Some(a.start_date_unix), None, None, None)
            .expect("update_activity_metadata");
    }
}

/// Each shown section's line and members beside the label it shows, a name
/// or a number, sorted.
fn labelled(engine: &mut veloqrs::PersistentEngine) -> Vec<String> {
    let mut rows: Vec<String> = engine
        .try_get_sections_by_type(None)
        .expect("the visible catalogue reads whole")
        .into_iter()
        .map(|s| {
            format!(
                "{}m|p{}|[{}]|{}",
                s.distance_meters.round() as i64,
                s.polyline.len(),
                s.activity_ids.join(","),
                s.name.unwrap_or_default(),
            )
        })
        .collect();
    rows.sort();
    rows
}

/// Scenario: the re-sync has stored and detected half the backed-up rides,
/// and cut a catalogue of its own from them, when the backup is restored.
/// The rest of the rides arrive after the restore.
///
/// Expected behaviour: the restore replaces the catalogue the library cut on
/// its own, so once every ride is back the library shows what the backed-up
/// one showed, each section under the number it was shown with, and one
/// further arrival on each leaves them showing the same.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restore_after_the_re_syncs_first_detect_shows_the_backed_up_catalogue() {
    let corpus = cold_only_corpus(DRIP_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut original, _original_dir, arrived) = backed_up_with_a_change_pending(&pool);
    let backup = original.record_backup_json().expect("backup");

    let (mut restored, _restored_dir) = fresh_engine();
    let half = arrived / 2;
    try_ingest_step(&mut restored, "first page", &pool[..half]).expect("first page");
    restored.restore_record_json(&backup).expect("restore");
    try_ingest_step(&mut restored, "second page", &pool[half..arrived]).expect("second page");
    assert_eq!(
        snapshot(&mut restored).catalogue_signature(),
        snapshot(&mut original).catalogue_signature(),
        "a restore after the library's own detect shows the library's cut"
    );
    assert_eq!(
        labelled(&mut restored),
        labelled(&mut original),
        "a restored section shows another number than the backed-up one"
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

/// Scenario: the re-sync has stored and detected every backed-up ride
/// before the backup is restored, so no ride is left to arrive after it.
///
/// Expected behaviour: the library shows the backed-up catalogue, each
/// section under its backed-up number, as soon as the restore returns, and a
/// detect with nothing new to cut leaves it so.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restore_after_the_whole_re_sync_shows_the_backed_up_catalogue_at_once() {
    let corpus = cold_only_corpus(DRIP_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut original, _original_dir, arrived) = backed_up_with_a_change_pending(&pool);
    let backup = original.record_backup_json().expect("backup");

    let (mut restored, _restored_dir) = fresh_engine();
    try_ingest_step(&mut restored, "re-sync", &pool[..arrived]).expect("re-sync");
    restored.restore_record_json(&backup).expect("restore");
    assert_eq!(
        labelled(&mut restored),
        labelled(&mut original),
        "the restore left the library's own cut showing"
    );
    try_ingest_step(&mut restored, "after restore", &[]).expect("detect");
    assert_eq!(
        labelled(&mut restored),
        labelled(&mut original),
        "a detect with nothing new moved the restored catalogue"
    );
}

/// Restore the backup while a download is open, store a first page holding
/// `newer` beside half the backed-up rides and detect it as a conditioning
/// run does, then store the rest, detected before the download ends when
/// `detect_last_page`, and end the download. Returns the library once the
/// detect its end owes has run.
fn restored_while_downloading(
    backup: &str,
    backed_up: &[&LifecycleActivity],
    newer: &LifecycleActivity,
    detect_last_page: bool,
) -> (veloqrs::PersistentEngine, tempfile::TempDir) {
    let (mut restored, dir) = fresh_engine();
    restored.ingest_download_started();
    restored.restore_record_json(backup).expect("restore");
    let half = backed_up.len() / 2;
    let mut first_page = vec![newer];
    first_page.extend_from_slice(&backed_up[..half]);
    try_ingest_step(&mut restored, "first page", &first_page).expect("first page");
    let stored: BTreeSet<&str> = first_page.iter().map(|a| a.id.as_str()).collect();
    for section in restored.get_sections() {
        assert!(
            section
                .activity_ids
                .iter()
                .all(|id| stored.contains(id.as_str())),
            "a section shows a ride the download has not stored"
        );
    }
    if detect_last_page {
        try_ingest_step(&mut restored, "last page", &backed_up[half..]).expect("last page");
    } else {
        store(&mut restored, &backed_up[half..]);
    }
    restored.ingest_download_ended();
    assert!(
        restored.detection_owed(),
        "the download's end owes no detect for the rides it held"
    );
    try_ingest_step(&mut restored, "sync end", &[]).expect("sync end");
    (restored, dir)
}

/// Scenario: the backup is restored while the re-sync's download is open.
/// Its first page holds one ride newer than the backup beside some of the
/// backed-up rides; the rest follow, and a conditioning run detects each
/// page before the download ends, so only the rides held for the
/// download's end are left to count.
///
/// Expected behaviour: the library ends showing what the backed-up one shows
/// once that newer ride arrives on it: the newer ride is counted once, on
/// the whole backed-up state, and no backed-up ride is counted again.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restore_while_the_re_sync_downloads_counts_a_newer_ride_once_on_the_backed_up_state() {
    let corpus = cold_only_corpus(DRIP_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut original, _original_dir, arrived) = backed_up_with_a_change_pending(&pool);
    let backup = original.record_backup_json().expect("backup");
    let newer = pool[arrived];

    let (mut restored, _restored_dir) =
        restored_while_downloading(&backup, &pool[..arrived], newer, true);
    try_ingest_step(&mut original, "newer", &[newer]).expect("newer arrival");
    assert_eq!(
        snapshot(&mut restored).catalogue_signature(),
        snapshot(&mut original).catalogue_signature(),
        "the restored library counted the backed-up rides again around the newer one"
    );
}

/// Scenario: as above, with the last page stored and not yet detected when
/// the download ends.
///
/// Expected behaviour: the same: the detect after the download's end counts
/// the newer ride once, on the whole backed-up state.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restore_while_the_re_sync_downloads_counts_a_newer_ride_once_when_the_last_page_waits() {
    let corpus = cold_only_corpus(DRIP_N);
    let pool: Vec<&LifecycleActivity> = corpus.bucket_a.iter().collect();
    let (mut original, _original_dir, arrived) = backed_up_with_a_change_pending(&pool);
    let backup = original.record_backup_json().expect("backup");
    let newer = pool[arrived];

    let (mut restored, _restored_dir) =
        restored_while_downloading(&backup, &pool[..arrived], newer, false);
    try_ingest_step(&mut original, "newer", &[newer]).expect("newer arrival");
    assert_eq!(
        snapshot(&mut restored).catalogue_signature(),
        snapshot(&mut original).catalogue_signature(),
        "the restored library counted the backed-up rides again around the newer one"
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
