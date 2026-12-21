//! Suite #2, route grouping/matching lifecycle.
//!
//! Routes are a SEPARATE pipeline from section detection. The harness
//! `ingest_step` only drives `detect_sections_background`; route grouping is
//! lazy behind `get_groups()` (recomputes when `groups_dirty`, which
//! `add_activity` sets). So every route step here is: ingest via the harness,
//! then call `get_groups()` to force grouping and snapshot the result.
//!
//! Unlike sections, grouping keys off group MEMBERSHIP (`already_grouped`), not
//! `processed_activity_ids`, and the incremental path seeds Union-Find with the
//! existing group structure and threads `existing_reps` through. These tests pin
//! what that has to deliver: a deterministic byte-stable catalogue, an opaque id
//! that survives a resync, and a chosen representative, custom name, and
//! membership that survive with it. Every gate runs in the default lane.
//!
//! Persistence behaviour.
//!
//! Run:
//!   cargo test -p veloqrs --features synthetic --test suite2 -- suite2_routes_lifecycle::

// ============================================================================
// Route fingerprint, the identity + membership view the app renders
// ============================================================================

// ============================================================================
// Curiosity 0, route grouping determinism
// ============================================================================

// ============================================================================
// Curiosity 1. ROUTE IDENTITY STABILITY across a resync
// ============================================================================

// ============================================================================
// Curiosity 2. REPRESENTATIVE SURVIVAL across a resync
// ============================================================================

// ============================================================================
// Curiosity 3. NAME SURVIVAL across a resync
// ============================================================================

// ============================================================================
// Curiosity 4, does the processed-set short-circuit reach routes?
// ============================================================================

// ============================================================================
// Curiosity 5. FIRST / SINGLE ATTEMPT SAFETY of route highlights
// ============================================================================
