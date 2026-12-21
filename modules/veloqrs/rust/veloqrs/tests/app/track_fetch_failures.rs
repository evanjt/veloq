//! A track whose download fails on every settled run is given up on, so no sync
//! asks for it or reports it for ever.
//!
//! The count is kept on the census row beside the upstream version it was made
//! against: a census pull does not erase it, a landed track clears it, and an
//! edit upstream retires it.
//!
//! Run: `cargo test --test app -p veloqrs -- track_fetch_failures::`
