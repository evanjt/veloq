//! The fixed-point contract: a detect over an unchanged activity set must
//! converge and then stop moving.
//!
//! Detection re-runs on every sync and feeds the previous catalogue back in as
//! the prior, so the pipeline is a map from catalogue to catalogue. Hysteresis
//! may legitimately move the visible view for a few rounds, but the map has to
//! reach a fixed point and stay on it. A cycle instead of a fixed point rewrites
//! the user's section list, their ids and their history timeline on every sync,
//! forever.
//!
//! What is pinned here that `detection_settles.rs` does not reach is the apply
//! observed at BOTH its boundaries: the catalogue the save commits, and the
//! catalogue the deferred tail leaves behind. A tail that edits the catalogue
//! the save just wrote is a period-2 oscillation even when every round looks
//! identical from outside, because the detector re-derives the pre-tail shape
//! from the ground on the next sync and the tail edits it again.
//!
//! Rounds run the production apply with the evidence cache advancing on the
//! save, but leave the processed activity ids unsaved, so every round re-derives
//! the catalogue from the pool. A sync with nothing new steps nothing and
//! writes nothing, so it cannot cycle; a re-derivation over the same pool, as a
//! detect owing a recompute runs, is what this contract is about.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test detection_synthetic -- detection_fixed_point::`

#![cfg(feature = "synthetic")]
