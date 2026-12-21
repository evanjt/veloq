//! Scenario: a mixed-sport library detected from two ingest orders, then
//! detected a second time over the same pool.
//! Expected behaviour: every run spans all sports and yields the same section
//! membership, so the catalogue is a pure function of the pool plus config.

#![cfg(feature = "synthetic")]
