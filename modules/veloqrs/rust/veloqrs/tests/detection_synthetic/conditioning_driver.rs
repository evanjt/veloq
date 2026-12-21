//! Mid-backfill conditioning drives itself to a durable catalogue.
//!
//! Scenario: a long first sync stores activities one by one through the
//! ingest hooks. At the conditioning cadence a detection run fires, and its
//! worker applies the result with no TS poll anywhere.
//!
//! Runs as a single sequential test because the worker applies through the
//! process-global `PERSISTENT_ENGINE`, exactly like production.
