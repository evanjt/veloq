//! Scenario: the history range sheet proposes a start date earlier than the
//! oldest activity held, and says how many activities that widening
//! downloads.
//!
//! Expected behaviour: the figure counts the activities the remote history
//! lists inside the range that the library does not hold, so it changes with
//! the start date. With only per-year counts known it prorates by days and
//! says it is approximate.
