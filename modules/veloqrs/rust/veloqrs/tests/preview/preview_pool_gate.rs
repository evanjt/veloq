//! A preview refuses the pool a real detect would refuse.
//!
//! The preview detector reads the same stored tracks the real detect cuts
//! over, so a pool too unreadable to cut must not still yield proposals. The
//! refusal reaches the caller as its own poll status rather than an empty
//! result.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test preview -p veloqrs -- preview_pool_gate::`
