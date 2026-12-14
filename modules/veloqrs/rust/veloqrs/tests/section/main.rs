#[path = "../fixture_support/mod.rs"]
#[allow(dead_code)]
mod fixture_support;

use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

fn serial_state() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|error| error.into_inner())
}

#[path = "../migration_support/mod.rs"]
mod migration_support;

mod section_algorithm_change;

mod section_anchor_geometry;

mod section_create_matches_library;

mod section_avg_hr;

mod section_avg_power;

mod section_baseline_geometry;

mod section_blob_authority;

mod section_blob_internal_readers;

mod section_config_persistence;

mod section_coverage_backfill;

mod section_elevation;

mod section_geometry_point_count;

mod section_history_time;

mod section_id_collision;

mod section_intent_keys;

mod section_lift_intent;

mod section_match_candidates;

mod section_reference_range;

mod section_reference_reanchor;

mod section_summary_sports;

#[cfg(feature = "vault")]
mod section_filter_one_call;

#[cfg(feature = "vault")]
mod section_combined_filter_floor;
