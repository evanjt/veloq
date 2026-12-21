//! A preview run announces its own end and every phase it enters.
//!
//! The screen subscribes to `preview_finished` instead of polling, so the
//! event has to arrive on every exit path and never before the outcome the
//! poller will read. It subscribes to `preview_phase` for the same reason:
//! progress is read on a transition, so a run that fails to announce one
//! leaves the button frozen where it stood.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test preview -p veloqrs -- preview_finished_event::`
