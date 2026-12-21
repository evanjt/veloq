//! Scenario: a Unified fold checkpoints mid-run, then sends the authoritative
//! evidence cache last.
//!
//! Expected behaviour: the blocking collector hands back the authoritative
//! update, not the first checkpoint. A checkpoint is a mid-fold snapshot with
//! clusters still dirty, `leaves` stripped, `folded_ids` already claiming the
//! whole pool and no `boundaries` at all. Adopting one as final makes the next
//! detect compute `pool - folded = {}` and reload everything anyway, and loses
//! every fork attribution the ledger reads.

#![cfg(feature = "synthetic")]
