//! Scenario: an index exists for a read, the read is rewritten, and the planner
//! stops using the index while every test of the old statement still passes.
//!
//! Expected behaviour: each test runs the read the engine runs, captures the
//! statements SQLite was handed, and plans those. A statement that scans where
//! an index was added for it fails here.
