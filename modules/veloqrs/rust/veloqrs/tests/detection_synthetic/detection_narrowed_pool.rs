//! A detect loads only the tracks the fold will read: the new activities plus
//! the members of the clusters they route into.
//!
//! Scenario: an athlete rides in three places far enough apart that the
//! detector's 50 km cluster gap keeps them separate, then records one more ride
//! at home.
//!
//! Expected behaviour: the catalogue that detect produces is the same one a
//! cold engine produces from the whole set. The fold's own guarantee is that an
//! incremental result is identical to the batch, and narrowing the pool is only
//! safe while that holds: the two other places' tracks are never read, and the
//! sections they hold are carried through untouched.
//!
//! Run: `cargo test --features synthetic --test detection_synthetic -p veloqrs -- detection_narrowed_pool::`

#![cfg(feature = "synthetic")]
