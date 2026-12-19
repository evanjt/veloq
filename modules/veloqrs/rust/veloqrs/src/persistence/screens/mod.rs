//! Per-screen data bundles.
//!
//! One method per rendered surface, each composing the reads that screen used
//! to make one at a time. Living on `PersistentEngine` keeps the FFI
//! objects thin and lets tests compare a bundle against the individual calls
//! it replaces without standing up the global engine.

mod account;
mod bests;
mod engine;
mod history;
mod import;
mod insights;
pub mod pooled;
mod sections;
mod status;
mod strength;
mod trends;
mod zones;

pub use account::account_screen_data;
pub(crate) use bests::*;
pub use history::*;
pub(crate) use insights::*;
pub(crate) use sections::*;
pub use status::*;
pub use strength::*;
pub(crate) use trends::*;
pub(crate) use zones::*;

#[cfg(test)]
#[path = "../tests/import_screen.rs"]
mod import_screen_tests;

#[cfg(test)]
#[path = "../tests/calendar_screen.rs"]
mod calendar_screen_tests;

#[cfg(test)]
#[path = "../tests/week_trends_coverage.rs"]
mod week_trends_coverage_tests;

#[cfg(test)]
#[path = "../tests/library_status.rs"]
mod library_status_tests;

#[cfg(test)]
#[path = "../tests/cache_screen_originals.rs"]
mod cache_screen_originals;

#[cfg(test)]
#[path = "../tests/screens_performance_cache.rs"]
mod performance_cache_tests;

#[cfg(test)]
#[path = "../tests/history_range_estimate.rs"]
mod history_range_estimate_tests;

#[cfg(test)]
#[path = "../tests/best_efforts_screen.rs"]
mod best_efforts_tests;

#[cfg(test)]
#[path = "../tests/activity_pace_text.rs"]
mod activity_pace_text_tests;

#[cfg(test)]
#[path = "../tests/fitness_screen_calendar.rs"]
mod fitness_screen_calendar_tests;

#[cfg(test)]
#[path = "../tests/fitness_screen.rs"]
mod fitness_screen_tests;

#[cfg(test)]
#[path = "../tests/section_pr_standing.rs"]
mod section_pr_standing_tests;

#[cfg(test)]
#[path = "../tests/section_record.rs"]
mod section_record_tests;

#[cfg(test)]
#[path = "../tests/sport_settings_fallback.rs"]
mod sport_settings_fallback_tests;

#[cfg(test)]
#[path = "../tests/map_empty_reason.rs"]
mod map_empty_reason_tests;

#[cfg(test)]
#[path = "../tests/retired_map.rs"]
mod retired_map_tests;

#[cfg(test)]
#[cfg(test)]
#[path = "../tests/screens_inline.rs"]
mod tests;

#[cfg(test)]
#[path = "../tests/stat_trend_percent.rs"]
mod stat_trend_percent_tests;
