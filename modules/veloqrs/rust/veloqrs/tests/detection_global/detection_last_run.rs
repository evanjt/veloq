//! A detection run leaves one row saying when it finished, how many activities
//! it took on and how many sections it formed, re-cut and retired.
//!
//! Scenario: four parallel tracks over one line form a section on the first
//! run; a fifth track is stored and the run repeats.
//!
//! Expected behaviour: the first run reads complete with every activity
//! handled and the formed sections as added, and the second run replaces that
//! row rather than adding another.
//!
//! Run: `cargo test --test detection_global -p veloqrs -- detection_last_run::`
