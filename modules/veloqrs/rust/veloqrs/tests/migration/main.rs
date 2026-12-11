#[path = "../migration_support/mod.rs"]
mod migration_support;

use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

fn serial_state() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|error| error.into_inner())
}

#[path = "../migration_activity_census_has_series.rs"]
mod migration_activity_census_has_series;

#[path = "../migration_activity_edits.rs"]
mod migration_activity_edits;

#[path = "../migration_activity_metrics_source.rs"]
mod migration_activity_metrics_source;

#[path = "../migration_athlete_thresholds.rs"]
mod migration_athlete_thresholds;

#[path = "../migration_carry.rs"]
mod migration_carry;

#[path = "../migration_catalogue_archive.rs"]
mod migration_catalogue_archive;

#[path = "../migration_checksums.rs"]
mod migration_checksums;

#[path = "../migration_from_released_library.rs"]
mod migration_from_released_library;

#[path = "../migration_from_released_v12.rs"]
mod migration_from_released_v12;

#[path = "../migration_route_numbers.rs"]
mod migration_route_numbers;

#[path = "../migration_exercise_usage.rs"]
mod migration_exercise_usage;

#[path = "../migration_link_endpoints.rs"]
mod migration_link_endpoints;

#[path = "../migration_linked_devices.rs"]
mod migration_linked_devices;

#[path = "../migration_linked_device_scope.rs"]
mod migration_linked_device_scope;

#[path = "../migration_linked_device_renewal.rs"]
mod migration_linked_device_renewal;

#[path = "../migration_linked_device_lifetime.rs"]
mod migration_linked_device_lifetime;

#[path = "../migration_link_feed.rs"]
mod migration_link_feed;

#[path = "../migration_file_track_checks.rs"]
mod migration_file_track_checks;
#[path = "../migration_import_runs.rs"]
mod migration_import_runs;

#[path = "../migration_activity_body_crc.rs"]
mod migration_activity_body_crc;

#[path = "../migration_import_scan.rs"]
mod migration_import_scan;
#[path = "../migration_library_id.rs"]
mod migration_library_id;
#[path = "../migration_pack_state.rs"]
mod migration_pack_state;
#[path = "../migration_remote_spent.rs"]
mod migration_remote_spent;
#[path = "../migration_ride_original_lost.rs"]
mod migration_ride_original_lost;
#[path = "../migration_wellness_hrv_method.rs"]
mod migration_wellness_hrv_method;

#[path = "../migration_local_curves.rs"]
mod migration_local_curves;

#[path = "../migration_pre_upgrade_copy.rs"]
mod migration_pre_upgrade_copy;

#[path = "../migration_representative_choice.rs"]
mod migration_representative_choice;

#[path = "../migration_section_line_blobs.rs"]
mod migration_section_line_blobs;

#[path = "../migration_section_numbers.rs"]
mod migration_section_numbers;

#[path = "../migration_hr_zone_backfill.rs"]
mod migration_hr_zone_backfill;
#[path = "../migration_power_zone_overflow.rs"]
mod migration_power_zone_overflow;

#[path = "../migration_drop_geocoding.rs"]
mod migration_drop_geocoding;

#[path = "../migration_climb_bests_spike_remeasure.rs"]
mod migration_climb_bests_spike_remeasure;

#[path = "../migration_strength_signatures.rs"]
mod migration_strength_signatures;

#[path = "../migration_strength_heart_rate.rs"]
mod migration_strength_heart_rate;

#[path = "../migration_strength_session_notes.rs"]
mod migration_strength_session_notes;

#[path = "../migration_ride_identity.rs"]
mod migration_ride_identity;

#[path = "../migration_strength_live_position.rs"]
mod migration_strength_live_position;

#[path = "../migration_strength_sessions.rs"]
mod migration_strength_sessions;

#[path = "../migration_heatmap_hidden.rs"]
mod migration_heatmap_hidden;

#[path = "../migration_exercise_corrections.rs"]
mod migration_exercise_corrections;

#[path = "../migration_pace_history_window_prune.rs"]
mod migration_pace_history_window_prune;

#[path = "../migration_job_runs.rs"]
mod migration_job_runs;

#[path = "../migration_route_list_counts.rs"]
mod migration_route_list_counts;

#[path = "../migration_metrics_caches.rs"]
mod migration_metrics_caches;

#[path = "../migration_pool_swims.rs"]
mod migration_pool_swims;

#[path = "../migration_activity_sync_failures.rs"]
mod migration_activity_sync_failures;

#[path = "../migration_activity_held_back.rs"]
mod migration_activity_held_back;

#[path = "../migration_garmin_link_unresolved.rs"]
mod migration_garmin_link_unresolved;

#[path = "../migration_pass_projection.rs"]
mod migration_pass_projection;

#[path = "../migration_drop_rank_record_flag.rs"]
mod migration_drop_rank_record_flag;

#[path = "../migration_push_runs_posted_entry.rs"]
mod migration_push_runs_posted_entry;

#[path = "../migration_saved_views.rs"]
mod migration_saved_views;

#[path = "../migration_activity_lines.rs"]
mod migration_activity_lines;
#[path = "../migration_link_wakes.rs"]
mod migration_link_wakes;

#[path = "../migration_upgrade.rs"]
mod migration_upgrade;

#[path = "../migration_v02x_to_current.rs"]
mod migration_v02x_to_current;

#[path = "../schema_golden.rs"]
mod schema_golden;

#[path = "../schema_overstated_version.rs"]
mod schema_overstated_version;

#[path = "../schema_version_divergence.rs"]
mod schema_version_divergence;

#[path = "../migration_open_off_thread.rs"]
mod migration_open_off_thread;

#[path = "../upgrade_scale.rs"]
mod upgrade_scale;

#[path = "../upgrade_timing.rs"]
mod upgrade_timing;

#[path = "../migration_ride_sources.rs"]
mod migration_ride_sources;

#[path = "../migration_library_sources.rs"]
mod migration_library_sources;

#[path = "../migration_wellness_sleep_source.rs"]
mod migration_wellness_sleep_source;
#[path = "../migration_wellness_vitals_source.rs"]
mod migration_wellness_vitals_source;

#[path = "../migration_zone_settings.rs"]
mod migration_zone_settings;
