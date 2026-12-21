//! Scenario: the stream backfill's batch, driven over a source that records
//! what it was asked.
//!
//! Expected behaviour: each gap costs one call for the whole series set,
//! naming the activity by its id upstream, on the sweep lane.
