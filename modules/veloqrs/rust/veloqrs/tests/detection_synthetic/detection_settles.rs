//! Locked decision 4: the catalogue is a pure function of the activity set.
//!
//! Detection re-runs on every sync, and the identity layer feeds the previous
//! catalogue back in as the prior. So repeated detection over an UNCHANGED set
//! is a fixed-point question, not a no-op: hysteresis may legitimately move the
//! visible catalogue for a few rounds, but decision 7 requires it to converge
//! and never flip-flop. A catalogue that kept moving would rewrite the user's
//! section list, and their history timeline, on every sync forever.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test detection_synthetic -- detection_settles::`

#![cfg(feature = "synthetic")]
