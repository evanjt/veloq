//! Suite #2. Battery.
//!
//! The detector driven through the lifecycle journeys over the shared harness.
//! Every check here is live: the identity, order-freedom, and incremental-persistence
//! invariants the detection and identity layers deliver are asserted, not
//! printed.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test suite2 -- suite2_battery::`
