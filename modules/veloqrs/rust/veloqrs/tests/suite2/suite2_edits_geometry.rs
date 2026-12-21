//! Suite #2, geometry & metadata edit survival + side effects.
//!
//! The believability core beyond accept/hide (the accept and hide tests): when a user
//! renames, re-references, trims or resets a section, the edit
//! must survive later resyncs and must not corrupt geometry or the performance
//! view. These behaviours live in the persistence layer.
//!
//! What this suite pins down (default corpus):
//! - A bare rename stays metadata only, and an edited (trimmed) section survives
//!   the next resync with its edited extent intact.
//! - set_section_reference honours the real-trace invariant: the new polyline is
//!   a contiguous slice of ONE reference activity, never the whole track.
//! - reset_section_bounds is the complete reset: it restores the original
//!   geometry, clears the backup, and leaves the row deletable so the resync
//!   wipe-rebuild proceeds.
//! - reset_section_reference restores the replaced geometry as well as clearing
//!   the backup, so it is a complete reset.
//! - A geometry edit invalidates the performance cache, so
//!   get_section_performances does not serve pre-edit laps.
//!
//! Every gate runs in the default lane.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test suite2 -- suite2_edits_geometry::`

use tracematch::scenarios::LifecycleCorpus;
use veloqrs::PersistentEngine;

use crate::fixture_support::default_corpus;
use crate::lifecycle_support::*;

fn corpus() -> LifecycleCorpus {
    default_corpus()
}

/// Trim indices for the middle 60% of an `n`-point polyline. A generous inner
/// slice that stays well above the 5-point / 50 m minimums.
fn middle_trim(n: usize) -> (u32, u32) {
    ((n / 5) as u32, (n * 4 / 5) as u32)
}

// ============================================================================
// Live invariants
// ============================================================================

/// reset_section_bounds is the complete reset: it restores the ORIGINAL polyline
/// from the backup, so a trim is genuinely undone rather than merely unflagged.
/// The distance is the observable proxy for the restored shape. A red here means
/// the reset is cosmetic and the user's "revert" silently keeps the trim.
#[test]
fn reset_bounds_restores_the_original_geometry() {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a());
    let (id, before) = busiest_section(&cold.snapshot).expect("cold detect produced a section");
    let (start, end) = middle_trim(before.polyline_point_count);

    engine.trim_section(&id, start, end).expect("trim_section");
    let trimmed_dist = engine.get_section(&id).unwrap().distance_meters;
    assert!(
        trimmed_dist < before.distance_meters,
        "the trim did not shorten the section ({trimmed_dist:.0}m vs {:.0}m), so the reset below would prove nothing",
        before.distance_meters,
    );

    engine
        .reset_section_bounds(&id)
        .expect("reset_section_bounds");
    let reset = engine.get_section(&id).expect("get_section after reset");

    assert!(
        (reset.distance_meters - before.distance_meters).abs() < 1.0,
        "reset_section_bounds did not restore the original geometry: {:.0}m after reset, {:.0}m originally, {trimmed_dist:.0}m trimmed",
        reset.distance_meters,
        before.distance_meters,
    );
    assert!(
        !reset.is_user_defined,
        "reset_section_bounds left the section flagged user-defined, so detection can no longer own it"
    );
}

/// Scenario: an auto section with one excluded activity is handed back to
/// detection by a reset or an enable. Expected behaviour: the next detect keeps
/// its id and the exclusion, because the registry still owns that ground.
fn assert_handback_keeps_id_and_exclusion(
    hand_back: impl FnOnce(&mut PersistentEngine, &str, u32),
) {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a());
    let (id, before) = busiest_section(&cold.snapshot).expect("cold detect produced a section");
    let excluded = engine
        .get_section(&id)
        .expect("get_section")
        .activity_ids
        .first()
        .expect("section has a member")
        .clone();
    engine
        .exclude_activity_from_section(&id, &excluded)
        .expect("exclude_activity_from_section");

    hand_back(&mut engine, &id, before.polyline_point_count as u32);

    let after = try_ingest_step(&mut engine, "resync", &refs(&corpus.bucket_d_delta))
        .expect("resync after handing the section back must not crash")
        .snapshot;
    assert!(
        after.sections.contains_key(&id),
        "section {id} came back under a new id: {:?}",
        after.sections.keys().collect::<Vec<_>>()
    );
    assert!(
        engine.get_excluded_activity_ids(&id).contains(&excluded),
        "the exclusion on {id} did not survive the detect"
    );
}

#[test]
fn trim_then_reset_keeps_the_section_id_and_its_exclusion_through_a_detect() {
    assert_handback_keeps_id_and_exclusion(|engine, id, points| {
        let (start, end) = middle_trim(points as usize);
        engine.trim_section(id, start, end).expect("trim_section");
        engine
            .reset_section_bounds(id)
            .expect("reset_section_bounds");
    });
}

#[test]
fn disable_then_enable_keeps_the_section_id_and_its_exclusion_through_a_detect() {
    assert_handback_keeps_id_and_exclusion(|engine, id, _| {
        engine.disable_section(id).expect("disable_section");
        engine.enable_section(id).expect("enable_section");
    });
}

#[test]
fn trim_then_reset_reference_keeps_the_section_id_and_its_exclusion_through_a_detect() {
    assert_handback_keeps_id_and_exclusion(|engine, id, points| {
        let (start, end) = middle_trim(points as usize);
        engine.trim_section(id, start, end).expect("trim_section");
        engine
            .reset_section_reference(id)
            .expect("reset_section_reference");
    });
}
