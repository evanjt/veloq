//! Scenario: a detected catalogue, read back through the stored triple rather
//! than the cached line.
//! Expected behaviour: a section drawn from one activity records the range it
//! was sliced from and which way its line reads it, and re-slicing the stored
//! stream reproduces the line point for point. That is what makes the cached
//! blob droppable.

#![cfg(feature = "synthetic")]
