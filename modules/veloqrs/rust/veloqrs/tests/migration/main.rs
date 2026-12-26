#[path = "../fixture_support/mod.rs"]
#[allow(dead_code)]
mod fixture_support;

#[path = "../migration_support/mod.rs"]
mod migration_support;

use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

fn serial_state() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|error| error.into_inner())
}

mod migration_activity_census_has_series;

mod migration_activity_edits;

mod migration_activity_labels;

mod migration_activity_metrics_source;

mod migration_athlete_thresholds;

mod migration_carry;

mod change_ledger;
mod released_upgrades;
mod upgrade_suite;

mod migration_catalogue_archive;

mod migration_checksums;

mod migration_from_released_library;

mod migration_from_released_v12;

mod migration_route_numbers;

mod migration_exercise_usage;

mod migration_link_endpoints;
mod migration_link_only_direct;

mod migration_linked_devices;

mod migration_linked_device_scope;

mod migration_linked_device_renewal;

mod migration_linked_device_lifetime;

mod migration_link_feed;

mod migration_file_track_checks;
mod migration_heatmap_daily_total;

mod migration_import_runs;

mod migration_activity_body_crc;
mod migration_stream_exact_codec;

mod migration_import_attempt_marks;
mod migration_import_entry_facts;
mod migration_import_scan;
mod migration_import_wellness_days;
mod migration_library_id;
mod migration_pace_history_activity;
mod migration_pack_state;
mod migration_remote_spent;
mod migration_ride_original_lost;
mod migration_ride_part_derivation;
mod migration_ride_part_looked;
mod migration_watch_import;
mod migration_wellness_hrv_method;
mod migration_wellness_upstream_answer;

mod migration_intervals_local_refs;

mod migration_local_curves;

mod migration_pre_upgrade_copy;
mod migration_profile_values;

mod migration_representative_choice;

mod migration_section_line_blobs;

mod migration_section_numbers;

mod migration_hr_zone_backfill;
mod migration_power_zone_overflow;

mod migration_drop_geocoding;

mod migration_climb_bests_spike_remeasure;

mod migration_strength_signatures;

mod migration_strength_equipment;

mod migration_strength_heart_rate;

mod migration_strength_session_notes;

mod migration_ride_identity;

mod migration_strength_live_position;

mod migration_strength_rest_target;
mod migration_strength_session_paired_event;

mod migration_strength_sessions;
mod migration_strength_sets_corrected;
mod migration_strength_watch_link;
mod migration_watch_file_sets;

mod migration_heatmap_hidden;

mod migration_exercise_corrections;

mod migration_pace_history_window_prune;

mod migration_job_runs;

mod migration_route_list_counts;

mod migration_retired_section_counts;
mod migration_restored_intent_prefixes;
mod migration_route_catalogue_figures;
mod migration_insight_outcomes;
mod migration_route_history;
mod migration_routes_screen_lookups;
mod migration_section_changes;

mod migration_metrics_caches;

mod migration_pool_swims;

mod migration_activity_sync_failures;

mod migration_activity_held_back;

mod migration_garmin_link_unresolved;
mod migration_garmin_threshold_source;

mod migration_pass_projection;

mod migration_drop_rank_record_flag;

mod migration_rank_inputs_reach;

mod migration_rank_trend_outings;

mod migration_filled_readings;

mod migration_push_runs_posted_entry;

mod migration_garmin_checks;
mod migration_watch_sections;
mod migration_watch_settings;

mod migration_section_rank_measures;

mod migration_activity_terrain_pose;

mod migration_push_claims;

mod migration_push_run_phases;

mod migration_saved_views;

mod migration_activity_lines;
mod migration_link_wakes;

mod migration_upgrade;

mod migration_v02x_to_current;

mod schema_golden;

mod schema_overstated_version;

mod schema_version_divergence;

mod migration_open_off_thread;

mod upgrade_scale;

mod upgrade_timing;

mod migration_original_absent;

mod migration_recorded_climbs;

mod migration_drop_stream_retention;
mod migration_recording_accounts;
mod migration_ride_parts;
mod migration_ride_sources;
mod migration_served_thresholds;

mod migration_ride_uploads;

mod migration_athlete_stamp;
mod migration_garmin_recordings_to_uploads;

mod migration_intervals_link_holders;

mod migration_library_sources;
mod migration_measured_elevation_gain;
mod migration_measured_moving_time;
mod migration_remeasured_moving_time;
mod migration_ride_identity_multisport;
mod migration_strength_file_replace_owed;

mod migration_wellness_sources;

mod migration_wellness_sleep_source;
mod migration_wellness_vitals_source;

mod migration_zone_settings;

mod migration_watch_pause;

mod migration_drop_computed_figure_settings;

mod migration_watch_link_address;

mod migration_strength_watch_press;

mod migration_phone_series_checked;

mod migration_strength_session_line;

mod migration_exercise_set_side;

mod migration_representative_direction_same;
// A lift in review from before the session kept its account, typed name and ending survives.
mod migration_lift_settle_state;
