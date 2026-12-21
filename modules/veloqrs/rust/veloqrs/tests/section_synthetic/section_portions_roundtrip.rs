//! End-to-end protection for Bug A: section activity_portions must
//! round-trip through the full detection → save → reload path.
//!
//! The bug: `split_section_by_density` in tracematch's postprocess used
//! to construct split sections with `activity_portions: Vec::new()` and
//! a comment "Will be recomputed later if needed", but the
//! recomputation never happened. save_sections then iterated empty
//! portions and inserted 0 junction rows. On reload, the section
//! appeared with 0 attached activities, "0 sections attached" in the
//! UI.
//!
//! This test runs the full pipeline on a dataset designed to trigger
//! density-based splitting, then asserts that every saved section has:
//!  - non-empty activity_ids
//!  - non-empty activity_portions
//!  - junction-table rows matching the in-memory portions
//!
//! If Bug A regresses (anywhere in tracematch or veloqrs), this test
//! will catch it at the save-and-reload boundary.

#![cfg(feature = "synthetic")]
