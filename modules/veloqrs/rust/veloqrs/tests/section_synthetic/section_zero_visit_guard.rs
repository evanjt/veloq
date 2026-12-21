//! A section whose portions all belong to activities the pool no longer
//! holds gets zero junction rows, so no `visit_count` trigger fires and the
//! catalogue gains a "0 visits" card over an empty detail screen. The apply
//! must drop such a section instead of persisting it.
//!
//! Run: `cargo test --test section_synthetic -p veloqrs --features synthetic -- section_zero_visit_guard::`

#![cfg(feature = "synthetic")]
