//! Scenario: a sync fails to ready one activity, fails again, and later
//! readies it cleanly, with another activity failing beside it.
//!
//! Expected behaviour: the failure is kept against its own activity only, a
//! second failure replaces the first rather than adding a row, a clear takes
//! only that activity's row, and removing the activity takes its failure.
