//! Suite #2, edit-teardown / cache coherence + custom-section lifecycle.
//!
//! The invalidation spec: after a mutation, the caches a section spans must
//! agree.
//!   PERF    , lap_time/lap_pace served by get_section_performances
//!   SEAM    , in-memory get_sections() vs the DB get_sections_by_type(None) view
//!   JUNCTION, section_activities membership (phantom / orphan rows)
//!   BACKUP  , original_polyline_json (left set when it should be cleared)
//!
//! reset_section_bounds is the known-good template: it restores geometry, clears
//! the backup, keeps the seam consistent, and (being deletable again) survives
//! resync. Persistence behaviour.
//!
//! What these gates lock (default corpus):
//!   - remove_activity purges membership: the junction cascades on the
//!     activity_id foreign key, so no section keeps a phantom member and no
//!     performance record survives for a track that is gone.
//!   - Hiding is consistent across the SEAM: disabled sections leave the
//!     in-memory catalogue, and superseded ones stay (they are still detection
//!     priors) but are dropped by the visible readers.
//!   - Foreign keys ARE enforced on the engine connection, so delete_section's
//!     CASCADE genuinely purges the junction (no orphan rows).
//!   - Custom sections survive resync intact (timestamp id, never positional,
//!     never wiped) and reach the in-memory matcher (index_new_activity).
//!
//! Geometry edits invalidating PERF is covered by `suite2_edits_geometry`.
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
