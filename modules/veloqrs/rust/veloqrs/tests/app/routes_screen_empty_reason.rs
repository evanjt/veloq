//! An empty routes or sections list says why it is empty.
//!
//! Scenario: libraries whose catalogues hold nothing for different reasons:
//! only indoor sessions, outdoor rides that never repeat, rides no detect has
//! seen yet, and rides whose detect waits on elevation.
//!
//! Expected behaviour: the routes screen read names the reason for each list,
//! with the repeat threshold when detection found nothing, and names none once
//! the catalogue holds something to show.
//!
//! Run: `cargo test --test app -p veloqrs -- routes_screen_empty_reason::`
