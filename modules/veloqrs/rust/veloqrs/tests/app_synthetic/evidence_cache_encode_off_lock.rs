//! Scenario: a detection run finishes on a real library and applies. The
//! evidence cache is about 13 KB per activity, so encoding it is the expensive
//! half of filing it, and the final apply did that inside the engine write
//! lock while every reader waited.
//!
//! Expected behaviour: the worker encodes before it takes the lock, and the row
//! it hands in is byte-for-byte the row the under-lock path would have written.
//! A cache that files differently depending on who encoded it would resume the
//! next launch onto something the catalogue does not match.

#![cfg(feature = "synthetic")]
