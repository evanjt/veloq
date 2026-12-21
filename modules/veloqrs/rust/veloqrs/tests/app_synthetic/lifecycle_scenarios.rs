//! Lifecycle scenarios A to F.
//!
//! End-to-end tests of the real-app pipeline: SQLite ingest → background
//! section detection → `apply_sections` → snapshot. Each scenario simulates
//! one user-visible step (cold start, expand timerange, add one activity,
//! add a small batch, year expansion, full-rebuild convergence).
//!
//! Test naming convention:
//! - `scenario_*_baseline` prints perf and behaviour metrics for the perf
//!   doc and asserts only weak invariants (ingestion succeeds).
//! - `scenario_*_stable` asserts the strict invariants: an add never removes
//!   an activity from a visible section and the section count never regresses.
//!   They run by default, so a regression fails the suite.
//!
//! The year expansion step (scenario E) is the `lifecycle_year_expansion_cost`
//! bench. The whole file needs the `synthetic` feature, so a plain `cargo test`
//! never builds it.
//!
//! Two purposes:
//! 1. **Performance baseline**, every step prints its timing to stdout. The
//!    perf doc is regenerated from the captured output.
//! 2. **Correctness regression net**, the `_stable` tests pin the behaviour
//!    the visible catalogue guarantees.

// ============================================================================
// Snapshot types, what we record per step
// ============================================================================

// ============================================================================
// Engine helpers
// ============================================================================

// ============================================================================
// Behaviour metrics, measured, not asserted (printed for the perf doc)
// ============================================================================

// ============================================================================
// Strict stability assertions, used by the `_stable` tests
// ============================================================================

// ============================================================================
// Weak invariants (always asserted)
// ============================================================================

// ============================================================================
// Scenario A, cold start (no comparisons; just baseline)
// ============================================================================

// ============================================================================
// Scenario B, expand 90d → 1y
// ============================================================================

// ============================================================================
// Scenario C, single-activity add
// ============================================================================

// ============================================================================
// Scenario D, small batch (3 activities)
// ============================================================================

// ============================================================================
// Ground diff, for comparing two catalogues that minted their own ids
// ============================================================================

// ============================================================================
// Scenario F, full-rebuild convergence (incremental sequence vs single-shot)
// ============================================================================

// ============================================================================
// Scenario G, a backfill conditioned while it downloads
// ============================================================================
