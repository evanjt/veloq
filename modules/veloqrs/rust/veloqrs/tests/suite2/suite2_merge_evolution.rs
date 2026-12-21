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

// ============================================================================
// Curiosity 1: MERGE (merge_user_sections)
// ============================================================================

// ============================================================================
// Curiosity 2: NEAR-DUPLICATE / CROSS-SPORT
// ============================================================================

// ============================================================================
// Curiosity 3: EVOLUTION / AUTO-MORPH (the headline, invariant 7)
// ============================================================================

// ============================================================================
// Curiosity 4: DELETE-THEN-RESYNC
// ============================================================================
