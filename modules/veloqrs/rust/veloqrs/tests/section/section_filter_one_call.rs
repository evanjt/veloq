//! One call answers "which sections", with a filter, and the corridor-name
//! overlay is applied once inside it.
//!
//! There were four: `get_all`, `get_filtered`, `get_by_type` and
//! `get_for_activity`, all returning the same record, with the overlay block
//! pasted into the first two and missing from the other two, so the name an
//! athlete gave a corridor showed on the sections list and not on the
//! activity screen.
//!
//! Run: `cargo test --test section -p veloqrs -- section_filter_one_call::`
