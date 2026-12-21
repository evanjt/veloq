//! Applying an unchanged catalogue twice must leave storage untouched.
//!
//! A catalogue save can also write a geometry version and a history
//! row. Those tables are kept forever, so a save path that wrote on every apply
//! would grow the history of a section that never changed and fill the section's
//! timeline with events the user never caused. Detection re-runs on every sync,
//! so "same input, no writes" is the property that keeps the timeline honest.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test app_synthetic -- apply_idempotency::`
