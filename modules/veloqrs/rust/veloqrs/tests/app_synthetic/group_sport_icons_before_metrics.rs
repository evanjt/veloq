//! Scenario: the app has just opened. Activities are ingested with their sport
//! and their metadata, and metrics load a moment later. A route list and a
//! section list sit on the same screen.
//!
//! Expected behaviour: a route group reports the sports that have traversed it
//! from the same authority a section does, `activity_metadata`, so the two
//! lists cannot disagree about a library they are reading at the same instant.
//!
//! Run: `cargo test --test app_synthetic -p veloqrs --features synthetic -- group_sport_icons_before_metrics::`

#![cfg(feature = "synthetic")]
