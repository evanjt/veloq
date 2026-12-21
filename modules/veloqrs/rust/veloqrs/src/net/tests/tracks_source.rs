//! Scenario: one track of the GPS download, driven over a source that records
//! what it was asked.
//!
//! Expected behaviour: a track costs one call, naming the activity by its id
//! upstream, asking the track's series or the whole set when widened, on the
//! lane the caller passed.
