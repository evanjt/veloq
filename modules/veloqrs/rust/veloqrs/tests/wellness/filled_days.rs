//! A sparkline day with no reading of its own is marked as filled.
//!
//! The HRV and resting heart rate series carry the last reading forward over
//! a day with none, which is what a line draws between two points. The summary
//! card's scrub labelled each value with the day under the finger, so HRV
//! logged on 1 and 10 September read the 1st's value under the 5th.
//!
//! Run: `cargo test --test wellness -p veloqrs -- filled_days::`
