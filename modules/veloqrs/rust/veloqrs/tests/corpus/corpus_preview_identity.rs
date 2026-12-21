//! Scenario: an athlete opens the detection preview and presses Preview without
//! moving a slider, on a real library.
//! Expected behaviour: the sliders open on the live config, so the proposal is
//! the cut the catalogue already holds and the diff is entirely unchanged. A
//! `gone` count under those conditions is the preview's own scoping, not a
//! different cut, and not the athlete.
//!
//! This is a measuring instrument. Run it with `--nocapture` to read the
//! counts; the assertion is the part that must not drift.
//!
//!     TRACEMATCH_CORPUS=<dir> cargo test -p veloqrs --features real-corpus \
//!         --test corpus -- --nocapture
//!
//! The corpora are personal activity history and never enter the repository.
//! Nothing here prints a coordinate, an activity id, a section name or a corpus
//! directory name. The report is counts only, and must stay that way.

#![cfg(feature = "real-corpus")]
