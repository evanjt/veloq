//! Scenario: a screen asks whether the cutover holds detection, at each point
//! of a migration's life: owed and not started, running, and settled.
//!
//! Expected behaviour: one engine answer covers both ways the cutover holds
//! detection, so a run whose token has already moved on still reads as held
//! until it gives the slot back.
