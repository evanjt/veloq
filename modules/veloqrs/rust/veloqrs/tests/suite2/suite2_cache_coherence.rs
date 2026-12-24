//! Suite #2, cache coherence after a section is deleted: the junction cascades
//! on the section's foreign key, so no membership row outlives it. That needs
//! foreign keys enforced on the engine connection.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test suite2 -- suite2_cache_coherence::`

use tracematch::scenarios::LifecycleCorpus;
use veloqrs::PersistentEngine;

use crate::fixture_support::default_corpus;
use crate::lifecycle_support::*;

fn corpus() -> LifecycleCorpus {
    default_corpus()
}

/// A fresh engine cold-detected over bucket A, plus the busiest section id.
fn cold() -> (PersistentEngine, tempfile::TempDir, String) {
    let corpus = corpus();
    let (mut engine, dir) = fresh_engine();
    let step = ingest_step(&mut engine, "cold", &corpus.through_a());
    let (id, _f) = busiest_section(&step.snapshot).expect("cold detect produced a section");
    (engine, dir, id)
}

// ============================================================================
// Coherence invariants
// ============================================================================

/// Foreign keys are enforced on the engine connection, so delete_section's
/// ON DELETE CASCADE actually purges the junction. Verified by proving a junction
/// row cannot be inserted for a non-existent section. This is the coherent
/// baseline the membership gates are measured against.
#[test]
fn delete_section_cascade_is_enforced() {
    let (mut engine, _dir, _id) = cold();
    let ghost = engine.add_section_activity("ghost_section_xyz", "ghost_activity");
    assert!(
        ghost.is_err(),
        "a junction row was inserted for a non-existent section. FK not enforced, delete leaves orphans"
    );
}
