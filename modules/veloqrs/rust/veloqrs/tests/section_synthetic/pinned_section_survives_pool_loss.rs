//! Scenario: the athlete pins an auto section, then every activity that
//! traversed it leaves the pool, and the next detect is applied.
//!
//! Expected behaviour: the pinned section stays in the catalogue and on disk
//! with no traversals, and an unpinned section in the same state is dropped.

#![cfg(feature = "synthetic")]
