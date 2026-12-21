//! Scenario: rides held by sources under accounts, some of which are later
//! removed, switched to another account or stop serving a ride.
//!
//! Expected behaviour: one id from two accounts is two holders, and a holder
//! is connected only while its source is enabled under its account and it has
//! not left.
