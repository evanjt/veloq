//! A detection apply recounts each section's summary once, not once per
//! junction row.
//!
//! `sections.visit_count`, `activity_count` and `sport_types` are kept by
//! triggers on `section_activities`. A recount on every inserted row makes the
//! catalogue save quadratic in a section's rows, all of it under the engine
//! write lock every screen read queues behind. The save suspends the insert
//! triggers and recounts the rows it wrote in one pass.
//!
//! Scenario: a corpus where every activity shares one corridor, so a handful
//! of sections carry thousands of junction rows between them.
//! Expected behaviour: the number of summary updates the apply makes is at
//! most the number of sections it saved, the columns still agree with the
//! junction table afterwards, and the suspension leaves no marker behind.

#![cfg(feature = "synthetic")]
