//! Suite #2, config & evidence lifecycle.
//!
//! Changing detection config re-analyses the existing library, and removing an
//! activity purges its contribution. Method-agnostic persistence behaviour, run
//! as a persistence check. Snapshots read the user-visible DB view.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test suite2 -- suite2_lifecycle::`
