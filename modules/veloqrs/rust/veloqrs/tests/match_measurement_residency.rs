//! Scenario: a regroup that puts every route in scope, a first grouping and a
//! strictness change, measured on the private corpus.
//! Expected behaviour: a report of how far the process's resident memory and
//! the live heap rise while the match percentages are measured, read at each
//! phase boundary the regroup logs. This is a measuring instrument: it asserts
//! only that the regroup ran at full scope.
//!
//! Run: `cargo test --release -p veloqrs --features real-corpus --test match_measurement_residency -- --nocapture`
//!
//! Nothing here prints a coordinate, an activity id or a corpus directory.

#![cfg(feature = "real-corpus")]

mod cost_band_support;
