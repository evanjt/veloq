//! Scenario: a sync spawns the heatmap tile pass and waits for it.
//!
//! Expected behaviour: the pass announces itself when it finishes, so the
//! waiting screen hears it instead of draining the worker's receiver on a
//! timer.
