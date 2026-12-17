//! FFI-safe types with UniFFI derives.
//!
//! The records and enums that cross the UniFFI boundary. Some mirror a
//! tracematch type and add the derives the boundary needs.

// ============================================================================
// Integers on the wire
// ============================================================================
//
// A timestamp, duration, rowid or run id, version, day count or byte count
// crosses the FFI as `f64`, because an `i64` or `u64` lifts as a `bigint` in
// TypeScript and `JSON.stringify` refuses one. `f64` is exact to 2^53, which
// every one of those kinds stays under. Going out it is `value as f64`. Coming
// in it is one of the two below, so every export floors the same way. A record
// field holds `crate::WholeNumber`, which does both.

/// An integer the FFI carried as `f64`, floored. NaN is 0 and an infinity
/// saturates, which is what `as` does.
pub(crate) fn int_from_wire(value: f64) -> i64 {
    value.floor() as i64
}

/// An unsigned integer the FFI carried as `f64`, floored. A negative value is
/// 0, as are NaN, and an infinity saturates.
pub(crate) fn uint_from_wire(value: f64) -> u64 {
    value.floor() as u64
}

mod account_screen;
mod activity_detail_batch;
mod activity_pattern;
mod aerobic_efficiency;
mod aggregate_query_result;
mod background_jobs;
mod batch_screen_data;
mod best_efforts_screen;
mod collection_import;
mod core_records;
mod fitness_screen;
mod fitness_screen_calendar;
mod heatmap;
mod insights_batch;
mod library_screens;
mod map_screen_batch;
mod materialised_activity_indicator;
mod muscle_exercise_detail;
mod performance;
mod preview_and_cutover_payloads;
mod ranked_section;
mod route;
mod route_detail_batch;
mod route_highlight;
mod section_detail_batch;
mod section_detection;
mod section_history;
mod section_matching_and_merge;
mod source_pulls;
mod startup_batch;
mod strength_training;
mod thresholds;
mod unified_section;
mod widget_snapshot_batch;

pub use account_screen::*;
pub use activity_detail_batch::*;
pub use activity_pattern::*;
pub use aerobic_efficiency::*;
pub use aggregate_query_result::*;
pub use background_jobs::*;
pub use batch_screen_data::*;
pub use best_efforts_screen::*;
pub use collection_import::*;
pub use core_records::*;
pub use fitness_screen::*;
pub use fitness_screen_calendar::*;
pub use heatmap::*;
pub use insights_batch::*;
pub use library_screens::*;
pub use map_screen_batch::*;
pub use materialised_activity_indicator::*;
pub use muscle_exercise_detail::*;
pub use performance::*;
pub use preview_and_cutover_payloads::*;
pub use ranked_section::*;
pub use route::*;
pub use route_detail_batch::*;
pub use route_highlight::*;
pub use section_detail_batch::*;
pub use section_detection::*;
pub use section_history::*;
pub use section_matching_and_merge::*;
pub use source_pulls::*;
pub use startup_batch::*;
pub use strength_training::*;
pub use thresholds::*;
pub use unified_section::*;
pub use widget_snapshot_batch::*;

#[cfg(test)]
mod tests;
