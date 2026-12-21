//! Scenario: the metadata sync has settled while the GPS pass, section
//! detection or the heatmap pass is still running.
//!
//! Expected behaviour: the sync status names the one running piece, the
//! earliest in the order the work runs, with its own progress, and names none
//! when nothing is running.
