//! A detection run announces its own end, on every exit path.
//!
//! The screens subscribe to `detection_applied` instead of draining
//! `poll_state` on a timer, so the event has to arrive whether the run
//! applied, aborted or died, and never before the outcome a follower reads.
//! The worker frees its own slot before it announces, so one follower poll
//! returns the recorded outcome without taking it.
//! A run that ends without announcing leaves the bar frozen at its last
//! percentage and the rescan screen never returns.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test detection_global -p veloqrs -- detection_applied_event::`
