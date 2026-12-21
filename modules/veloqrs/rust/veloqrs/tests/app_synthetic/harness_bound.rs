//! Scenario: `cargo test` has no per-test timeout, so a test that never
//! returns reads as a slow suite and holds every full run to the job's own
//! limit.
//!
//! Expected behaviour: `within` fails the test past its bound with a message
//! naming the label and the bound, passes a body that returns in time, and
//! re-raises the body's own panic unchanged so an assertion inside it reads as
//! it always did.

#![cfg(feature = "synthetic")]
