//! Rows tied on their sort key must come out in the same order on every
//! read. Without a total order the pick follows SQLite's scan order, so
//! the same database answers the same question two ways.
//!
//! Run: `cargo test --test app -p veloqrs -- tied_row_ordering::`
