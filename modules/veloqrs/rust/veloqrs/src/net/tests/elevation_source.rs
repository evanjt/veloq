//! Scenario: the elevation backfill's batch, driven over a source that records
//! what it was asked, once for each of its three asks.
//!
//! Expected behaviour: each track costs one call, naming the activity by the id
//! a connected holder gives it, on the sweep lane, and the answer stays filed
//! under the local key. A track no connected holder names costs no call.
