//! Scenario: section detail and activity detail read a section's route ids
//! for every section they show. Deciding which matched routes clear the
//! routes list's floor by first loading every route group in the library
//! makes each of those reads grow with the library while the answer stays
//! one or two ids.
//!
//! Expected behaviour: the route ids of one section cost the same number of
//! SQLite virtual machine steps beside ten unrelated route groups as beside
//! four hundred, and a group whose member count was never stored is judged by
//! its members, so one with two members is still a route and one with a
//! single member is not. The steps come from SQLite's progress handler, which
//! reads no clock.
