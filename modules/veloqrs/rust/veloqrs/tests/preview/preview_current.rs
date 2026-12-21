//! The catalogue the preview screen opens on.
//!
//! `SectionPreview::current` reports the live auto sections for one riding
//! area without cutting anything. It must agree with what a run over the same
//! point diffs against, cost the database nothing, and stay quiet where the
//! library has no ground.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test preview -p veloqrs -- preview_current::`
