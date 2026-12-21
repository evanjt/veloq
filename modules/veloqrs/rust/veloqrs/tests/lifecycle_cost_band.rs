//! Scenario: a year's expansion on the synthetic lifecycle corpus, step by step.
//! Expected behaviour: the window expansion, the single add and the year's
//! remainder each stay inside a band of the baseline recorded beside the
//! corpora, in time and in how far each raised the heap, and so does the
//! apply tail. A step may get faster. The baseline moves only on a rebase that
//! gives its reason.
//!
//! Run: `cargo test --release -p veloqrs --features synthetic,real-corpus --test lifecycle_cost_band -- --nocapture`
//! Rebase: set `TRACEMATCH_BITWISE_REBASE` to the reason, after reading the report.

#![cfg(all(feature = "synthetic", feature = "real-corpus"))]

mod cost_band_support;
#[path = "lifecycle_support/mod.rs"]
mod lifecycle_support;
