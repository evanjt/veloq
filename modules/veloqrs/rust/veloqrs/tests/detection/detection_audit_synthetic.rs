//! Synthetic section detection audit.
//!
//! Builds 5 GPS tracks sharing a ~1.5 km overlapping segment (with per-track
//! jitter) and verifies that detection finds the overlap. Everything here runs
//! off generated fixtures, so it executes in CI on every push.

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
