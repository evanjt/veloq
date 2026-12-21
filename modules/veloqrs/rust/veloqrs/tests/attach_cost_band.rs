//! Scenario: a sync attaches each downloaded activity to the stored catalogue
//! one at a time, on the private corpus.
//! Expected behaviour: the per-activity median and p95, and the highest heap
//! any one attach rose to, stay inside a band of the baseline recorded beside
//! the corpus. There is no absolute ceiling, a slowdown fails the band and the
//! baseline moves only on a rebase that gives its reason.
//!
//! Run: `cargo test --release -p veloqrs --features real-corpus --test attach_cost_band -- --nocapture`
//! Rebase: set `TRACEMATCH_BITWISE_REBASE` to the reason, after reading the report.

#![cfg(feature = "real-corpus")]

mod cost_band_support;
