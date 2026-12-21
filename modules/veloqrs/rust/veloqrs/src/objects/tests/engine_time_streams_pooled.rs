//! Scenario: a sync page holds the engine write lock while the time-stream
//! backfill asks which stored activities still lack a usable stream.
//!
//! Expected behaviour: the list is read from committed rows on a pooled
//! connection and returns while the writer holds the engine, and it is the
//! list the engine's own method gives.
