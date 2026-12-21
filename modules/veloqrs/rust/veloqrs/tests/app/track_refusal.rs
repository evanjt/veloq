//! A track the engine refused for good is remembered, so no sync asks for it again.
//!
//! An activity whose stream has no latlngs, or fewer than two usable points,
//! never reaches `gps_tracks`, so every sync found it missing and requested its
//! stream again. The refusal is kept on the census row beside the version it
//! was made against: a census pull does not erase it, an upstream edit does
//! retire it, and coverage counts the activity as settled.
//!
//! Run: `cargo test --test app -p veloqrs -- track_refusal::`
