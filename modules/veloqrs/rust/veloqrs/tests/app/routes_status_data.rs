//! Scenario: four timers on the routes screens polled four progress exports,
//! each taking the engine lock on its own interval, and the elevation count
//! was read from three files on three schedules.
//!
//! Expected behaviour: one read answers all of them, and it answers the same
//! as the four it replaces, including the two distinctions that are easy to
//! flatten: a count that cannot be answered is null rather than zero, and it
//! is not taken at all while a pass is reporting its own figures.
//!
//! Runs against the process-global engine, so the tests take a file-local lock
//! and run one at a time.
