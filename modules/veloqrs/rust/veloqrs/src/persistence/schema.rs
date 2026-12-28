//! Schema management: migrations, version tracking, and data population.

mod applied;
mod blob_migrations;
mod catalogue_repairs;
mod current_tables;
mod heatmap;
mod section_columns;
use crate::{GpsPoint, persistence::schema_info};
pub(in crate::persistence) use heatmap::{recompute_all_heatmap, recompute_heatmap_day};
use rusqlite::{Connection, Result as SqlResult, params};

use super::{PersistentEngine, codec, sections};

mod summaries;
pub(crate) use summaries::*;

#[cfg(any(test, feature = "synthetic"))]
pub(super) mod template;

/// App-level schema version, written to `schema_info` after the migration
/// pass and read by the post-migration hooks. `PRAGMA user_version` is the
/// other record, the count of listed migrations applied, and it ends one for
/// one with the migration list. It is the length of that list, so a merge of
/// two branches that each add a migration has nothing to reconcile. Which
/// migrations ran is recorded by name in `schema_migrations`.
pub const SUPPORTED_SCHEMA_VERSION: i32 = MIGRATION_SQL.len() as i32;

/// The number of migrations applied once `013_wellness_raw_body.sql` has run.
const WELLNESS_RAW_MIGRATION: i64 = 13;

/// A migration and the file name it is known by. The name is its identity: a
/// library records the names it has applied, so a build that lists the
/// unshipped migrations in another order applies only the ones it lacks.
#[derive(Clone, Copy)]
pub(super) struct Migration {
    path: &'static str,
    pub(super) sql: &'static str,
}

impl Migration {
    pub(super) fn name(&self) -> &'static str {
        self.path.rsplit('/').next().unwrap_or(self.path)
    }
}

/// Builds the list from one `include_str!` line per file, each entry keeping
/// the path it was read from, so the line stays the only place a file is named.
macro_rules! migration_list {
    (const $list:ident: $ty:ty = &[$(include_str!($path:literal)),* $(,)?];) => {
        const $list: $ty = &[$(Migration { path: $path, sql: include_str!($path) }),*];
    };
}

// The migrations in application order. The supported version is its length.
migration_list! {
const MIGRATION_SQL: &[Migration] = &[
    include_str!("../migrations/001_initial_schema.sql"),
    include_str!("../migrations/002_unified_sections.sql"),
    include_str!("../migrations/003_drop_section_names.sql"),
    include_str!("../migrations/004_extend_activity_metrics.sql"),
    include_str!("../migrations/005_profile_and_settings.sql"),
    include_str!("../migrations/006_processed_activities.sql"),
    include_str!("../migrations/007_cache_section_performances.sql"),
    include_str!("../migrations/008_cache_all_performance_metrics.sql"),
    include_str!("../migrations/009_section_bounds_cache.sql"),
    include_str!("../migrations/010_route_groups_activity_count.sql"),
    include_str!("../migrations/011_pace_history.sql"),
    include_str!("../migrations/012_v030.sql"),
    include_str!("../migrations/013_wellness_raw_body.sql"),
    include_str!("../migrations/014_activity_bodies.sql"),
    include_str!("../migrations/015_curve_interval_calendar_bodies.sql"),
    include_str!("../migrations/016_stream_bodies.sql"),
    include_str!("../migrations/017_b4_core.sql"),
    include_str!("../migrations/018_evidence_cache.sql"),
    include_str!("../migrations/019_enrichment.sql"),
    include_str!("../migrations/020_fit_status_failures.sql"),
    include_str!("../migrations/021_activity_streams.sql"),
    include_str!("../migrations/022_portion_coverage.sql"),
    include_str!("../migrations/023_activity_matches_activity_index.sql"),
    include_str!("../migrations/024_activity_intervals_id.sql"),
    include_str!("../migrations/025_recordings.sql"),
    include_str!("../migrations/026_recording_reconciled.sql"),
    include_str!("../migrations/027_recording_athlete.sql"),
    include_str!("../migrations/028_attempt_store.sql"),
    include_str!("../migrations/029_stream_backfill.sql"),
    include_str!("../migrations/030_activity_metrics_date_index.sql"),
    include_str!("../migrations/031_activity_start_date_index.sql"),
    include_str!("../migrations/032_section_lift_intent.sql"),
    include_str!("../migrations/033_activity_rolling_ftp.sql"),
    include_str!("../migrations/034_activity_census.sql"),
    include_str!("../migrations/035_activity_census_fetched.sql"),
    include_str!("../migrations/036_activity_census_has_latlng.sql"),
    include_str!("../migrations/037_recording_kind.sql"),
    include_str!("../migrations/038_pace_history_window.sql"),
    include_str!("../migrations/039_push_runs.sql"),
    include_str!("../migrations/040_lap_power.sql"),
    include_str!("../migrations/041_remove_unused_metrics_copies.sql"),
    include_str!("../migrations/042_rebuild_activity_heatmap.sql"),
    include_str!("../migrations/043_recording_notes_rpe.sql"),
    include_str!("../migrations/044_activity_bodies_intervals_id.sql"),
    include_str!("../migrations/045_hr_zone_six_and_seven.sql"),
    include_str!("../migrations/046_route_numbers.sql"),
    include_str!("../migrations/047_section_numbers.sql"),
    include_str!("../migrations/048_section_forced_matches.sql"),
    include_str!("../migrations/049_census_track_refusal.sql"),
    include_str!("../migrations/050_lap_series_empty.sql"),
    include_str!("../migrations/051_hr_zone_top_backfill.sql"),
    include_str!("../migrations/052_route_representative_chosen.sql"),
    include_str!("../migrations/053_census_track_failures.sql"),
    include_str!("../migrations/054_catalogue_archive_in_ledger.sql"),
    include_str!("../migrations/055_lap_time_empty.sql"),
    include_str!("../migrations/056_section_rank_inputs.sql"),
    include_str!("../migrations/057_section_visible_count.sql"),
    include_str!("../migrations/058_route_line_layer.sql"),
    include_str!("../migrations/059_activity_climb_bests.sql"),
    include_str!("../migrations/060_section_line_blobs.sql"),
    include_str!("../migrations/061_gps_track_elevation_source.sql"),
    include_str!("../migrations/062_job_runs.sql"),
    include_str!("../migrations/063_geocoded_places.sql"),
    include_str!("../migrations/064_activity_new_ground.sql"),
    include_str!("../migrations/065_activity_census_has_series.sql"),
    include_str!("../migrations/066_route_list_counts.sql"),
    include_str!("../migrations/067_geocoded_names.sql"),
    include_str!("../migrations/068_evidence_debt.sql"),
    include_str!("../migrations/m20261010_121634_recording_upload_in_doubt.sql"),
    include_str!("../migrations/m20261011_133214_climb_bests_remeasure.sql"),
    include_str!("../migrations/m20261017_214808_pool_swim_lengths.sql"),
    include_str!("../migrations/m20261018_145637_push_runs_posted_entry.sql"),
    include_str!("../migrations/m20261018_165153_drop_geocoding.sql"),
    include_str!("../migrations/m20261024_214027_activity_sync_failures.sql"),
    include_str!("../migrations/m20261025_095653_activity_held_back.sql"),
    include_str!("../migrations/m20261025_121037_garmin_link_unresolved.sql"),
    include_str!("../migrations/m20261025_223104_download_answer_versions.sql"),
    include_str!("../migrations/m20261030_075054_pass_projection.sql"),
    include_str!("../migrations/m20261030_225057_drop_rank_record_flag.sql"),
    include_str!("../migrations/m20261103_090716_retired_ground_pairs.sql"),
    include_str!("../migrations/m20261108_130440_section_rep_reversed.sql"),
    include_str!("../migrations/m20261109_160800_climb_bests_spike_remeasure.sql"),
    include_str!("../migrations/m20261109_173229_coverage_empty.sql"),
    include_str!("../migrations/m20261111_010347_heatmap_hidden_activities.sql"),
    include_str!("../migrations/m20261111_041706_pace_history_window_prune.sql"),
    include_str!("../migrations/m20261111_120000_linked_devices.sql"),
    include_str!("../migrations/m20261112_005044_local_curves.sql"),
    include_str!("../migrations/m20261112_005258_activity_metrics_source.sql"),
    include_str!("../migrations/m20261112_054212_remote_writes.sql"),
    include_str!("../migrations/m20261112_110839_wellness_source.sql"),
    include_str!("../migrations/m20261112_194207_exercise_usage.sql"),
    include_str!("../migrations/m20261112_200000_strength_sessions.sql"),
    include_str!("../migrations/m20261112_202117_strength_signatures.sql"),
    include_str!("../migrations/m20261112_203000_strength_live_position.sql"),
    include_str!("../migrations/m20261113_203000_strength_heart_rate.sql"),
    include_str!("../migrations/m20261113_204131_ride_originals.sql"),
    include_str!("../migrations/m20261113_224412_strength_session_notes.sql"),
    include_str!("../migrations/m20261114_081609_ride_identity.sql"),
    include_str!("../migrations/m20261118_005039_link_room_secret.sql"),
    include_str!("../migrations/m20261118_010000_linked_connections.sql"),
    include_str!("../migrations/m20261118_020000_remote_spent.sql"),
    include_str!("../migrations/m20261118_024035_file_track_checks.sql"),
    include_str!("../migrations/m20261120_143732_power_zone_overflow.sql"),
    include_str!("../migrations/m20261203_151354_pack_state.sql"),
    include_str!("../migrations/m20261203_152000_pack_state_carried.sql"),
    include_str!("../migrations/m20261204_095210_exercise_set_corrections.sql"),
    include_str!("../migrations/m20261204_195500_linked_device_scope.sql"),
    include_str!("../migrations/m20261204_200815_linked_connection_country.sql"),
    include_str!("../migrations/m20261204_215702_linked_watches.sql"),
    include_str!("../migrations/m20261207_001443_linked_device_renewal.sql"),
    include_str!("../migrations/m20261207_020122_linked_device_lifetime.sql"),
    include_str!("../migrations/m20261207_031927_saved_views.sql"),
    include_str!("../migrations/m20261207_091943_activity_lines.sql"),
    include_str!("../migrations/m20261207_100508_link_feed.sql"),
    include_str!("../migrations/m20261207_104527_link_wakes.sql"),
    include_str!("../migrations/m20261208_121502_linked_connection_keeps_copy.sql"),
    include_str!("../migrations/m20261208_233009_import_runs.sql"),
    include_str!("../migrations/m20261209_000100_ride_identity_start_utc.sql"),
    include_str!("../migrations/m20261209_010000_ride_sources.sql"),
    include_str!("../migrations/m20261209_010100_athlete_thresholds.sql"),
    include_str!("../migrations/m20261209_010200_library_sources.sql"),
    include_str!("../migrations/m20261209_040142_import_scan.sql"),
    include_str!("../migrations/m20261209_040648_ride_original_extras.sql"),
    include_str!("../migrations/m20261209_061807_wellness_vitals_source.sql"),
    include_str!("../migrations/m20261209_082005_wellness_hrv_method.sql"),
    include_str!("../migrations/m20261209_104500_zone_settings.sql"),
    include_str!("../migrations/m20261209_110000_garmin_pull_cursor.sql"),
    include_str!("../migrations/m20261209_134500_file_laps.sql"),
    include_str!("../migrations/m20261209_141737_link_endpoints.sql"),
    include_str!("../migrations/m20261209_170000_activity_edits.sql"),
    include_str!("../migrations/m20261209_170552_stored_part_repairs.sql"),
    include_str!("../migrations/m20261209_192010_activity_body_crc.sql"),
    include_str!("../migrations/m20261209_202838_ride_original_lost.sql"),
    include_str!("../migrations/m20261210_044316_wellness_sleep_source.sql"),
    include_str!("../migrations/m20261211_062801_pack_carried.sql"),
    include_str!("../migrations/m20261211_215926_activity_labels.sql"),
    include_str!("../migrations/m20261212_004046_heatmap_daily_total.sql"),
    include_str!("../migrations/m20261212_214534_linked_connection_route.sql"),
    include_str!("../migrations/m20261214_004919_phone_sources.sql"),
    include_str!("../migrations/m20261214_010000_intervals_link_holders.sql"),
    include_str!("../migrations/m20261214_025521_profile_values.sql"),
    include_str!("../migrations/m20261214_035641_manual_entries.sql"),
    include_str!("../migrations/m20261214_042302_kept_lap_means.sql"),
    include_str!("../migrations/m20261214_074415_ride_holders.sql"),
    include_str!("../migrations/m20261214_090000_original_absent.sql"),
    include_str!("../migrations/m20261214_091500_original_body_codec.sql"),
    include_str!("../migrations/m20261214_094800_drop_stream_retention.sql"),
    include_str!("../migrations/m20261214_100000_wellness_sources.sql"),
    include_str!("../migrations/m20261214_103730_wellness_marks_dropped.sql"),
    include_str!("../migrations/m20261214_110000_drop_intervals_id_columns.sql"),
    include_str!("../migrations/m20261214_110001_ride_uploads.sql"),
    include_str!("../migrations/m20261214_112546_recording_accounts.sql"),
    include_str!("../migrations/m20261214_115138_threshold_sources.sql"),
    include_str!("../migrations/m20261214_133833_athlete_stamp.sql"),
    include_str!("../migrations/m20261214_140000_garmin_recordings_to_uploads.sql"),
    include_str!("../migrations/m20261214_164500_drop_recording_upload_columns.sql"),
    include_str!("../migrations/m20261214_210231_trackless_ride_holders.sql"),
    include_str!("../migrations/m20261216_040208_source_kind_words.sql"),
    include_str!("../migrations/m20261216_043242_recorded_elevation.sql"),
    include_str!("../migrations/m20261216_054331_ride_parts.sql"),
    include_str!("../migrations/m20261216_074555_recorded_climbs.sql"),
    include_str!("../migrations/m20261216_093421_recorded_climb_version.sql"),
    include_str!("../migrations/m20261216_101822_strength_equipment.sql"),
    include_str!("../migrations/m20261216_115111_metrics_source_dropped.sql"),
    include_str!("../migrations/m20261216_122707_strength_rest_target.sql"),
    include_str!("../migrations/m20261216_125637_curves_of_routeless_rides.sql"),
    include_str!("../migrations/m20261216_144744_lap_means_of_routeless_rides.sql"),
    include_str!("../migrations/m20261218_053758_temperature_checked.sql"),
    include_str!("../migrations/m20261219_012447_job_run_log.sql"),
    include_str!("../migrations/m20261219_034859_import_entry_facts.sql"),
    include_str!("../migrations/m20261219_040500_ride_identity_elapsed.sql"),
    include_str!("../migrations/m20261219_052510_ride_part_derivation.sql"),
    include_str!("../migrations/m20261219_060929_ride_part_looked.sql"),
    include_str!("../migrations/m20261219_125441_wellness_upstream_answer.sql"),
    include_str!("../migrations/m20261219_130259_push_claims.sql"),
    include_str!("../migrations/m20261219_133320_measured_moving_time.sql"),
    include_str!("../migrations/m20261220_010308_pace_history_activity.sql"),
    include_str!("../migrations/m20261220_015300_garmin_checks.sql"),
    include_str!("../migrations/m20261220_034016_push_announced.sql"),
    include_str!("../migrations/m20261220_044637_activity_terrain_pose.sql"),
    include_str!("../migrations/m20261220_103025_terrain_pose_window_class.sql"),
    include_str!("../migrations/m20261220_115537_section_rank_measures.sql"),
    include_str!("../migrations/m20261220_115922_section_start.sql"),
    include_str!("../migrations/m20261220_131634_pack_state_stamp.sql"),
    include_str!("../migrations/m20261220_140000_section_history_activity.sql"),
    include_str!("../migrations/m20261220_153000_settings_link_owed_mark.sql"),
    include_str!("../migrations/m20261220_162948_climb_bests_family.sql"),
    include_str!("../migrations/m20261220_172853_lap_backfill_owed.sql"),
    include_str!("../migrations/m20261220_172854_rank_measure_orphans.sql"),
    include_str!("../migrations/m20261221_021500_import_entry_listed_name.sql"),
    include_str!("../migrations/m20261221_022244_import_wellness_days.sql"),
    include_str!("../migrations/m20261222_004802_evidence_clusters.sql"),
    include_str!("../migrations/m20261222_024436_import_attempt_marks.sql"),
    include_str!("../migrations/m20261222_024643_measured_elevation_gain.sql"),
    include_str!("../migrations/m20261222_052303_remeasured_moving_time.sql"),
    include_str!("../migrations/m20261222_064500_strength_watch_link.sql"),
    include_str!("../migrations/m20261222_070000_link_only_direct.sql"),
    include_str!("../migrations/m20261222_071000_job_run_end.sql"),
    include_str!("../migrations/m20261222_074524_strength_file_replace_owed.sql"),
    include_str!("../migrations/m20261222_083857_week_plan_lines.sql"),
    include_str!("../migrations/m20261222_084303_watch_file_sets.sql"),
    include_str!("../migrations/m20261222_084304_lift_pairs.sql"),
    include_str!("../migrations/m20261222_100932_watch_file_session.sql"),
    include_str!("../migrations/m20261222_103500_removed_links.sql"),
    include_str!("../migrations/m20261222_111140_week_plan_follow.sql"),
    include_str!("../migrations/m20261222_112500_link_once.sql"),
    include_str!("../migrations/m20261222_112600_remote_write_undo.sql"),
    include_str!("../migrations/m20261222_124523_removed_rides.sql"),
    include_str!("../migrations/m20261222_203336_power_curves_held.sql"),
    include_str!("../migrations/m20261222_212455_wellness_departed.sql"),
    include_str!("../migrations/m20261222_212609_import_wellness_found.sql"),
    include_str!("../migrations/m20261222_213251_strength_session_paired_event.sql"),
    include_str!("../migrations/m20261222_223053_import_reason_kind.sql"),
    include_str!("../migrations/m20261223_011500_garmin_threshold_source.sql"),
    include_str!("../migrations/m20261223_012158_activity_edit_joined_sport.sql"),
    include_str!("../migrations/m20261223_013917_intervals_local_refs.sql"),
    include_str!("../migrations/m20261223_014704_rank_inputs_reach.sql"),
    include_str!("../migrations/m20261223_015052_ride_identity_multisport.sql"),
    include_str!("../migrations/m20261223_015103_filled_readings.sql"),
    include_str!("../migrations/m20261223_020755_watch_pause.sql"),
    include_str!("../migrations/m20261223_040926_strength_file_replace_wait.sql"),
    include_str!("../migrations/m20261223_041000_lift_pair_carried.sql"),
    include_str!("../migrations/m20261223_041100_merged_rides.sql"),
    include_str!("../migrations/m20261223_053115_strength_description_sent.sql"),
    include_str!("../migrations/m20261223_053255_drop_computed_figure_settings.sql"),
    include_str!("../migrations/m20261223_072526_watch_link_address.sql"),
    include_str!("../migrations/m20261223_092520_phone_series_checked.sql"),
    include_str!("../migrations/m20261223_093517_strength_session_line.sql"),
    include_str!("../migrations/m20261223_094710_exercise_set_side.sql"),
    include_str!("../migrations/m20261223_100422_import_entry_copies.sql"),
    include_str!("../migrations/m20261223_100600_health_session_elapsed_time.sql"),
    include_str!("../migrations/m20261223_110500_ride_upload_held.sql"),
    include_str!("../migrations/m20261223_143705_library_rebuilds.sql"),
    include_str!("../migrations/m20261223_153346_library_rebuilds_unread.sql"),
    include_str!("../migrations/m20261223_173000_ride_parts_by_part.sql"),
    include_str!("../migrations/m20261224_030039_rank_trend_outings.sql"),
    include_str!("../migrations/m20261224_030101_push_run_phases.sql"),
    include_str!("../migrations/m20261224_031119_route_catalogue_figures.sql"),
    include_str!("../migrations/m20261224_054213_run_key.sql"),
    include_str!("../migrations/m20261224_054500_garmin_original_absent.sql"),
    include_str!("../migrations/m20261224_054600_stream_backfill_failure.sql"),
    include_str!("../migrations/m20261224_060246_served_thresholds.sql"),
    include_str!("../migrations/m20261224_060820_library_rebuild_losses.sql"),
    include_str!("../migrations/m20261224_061125_recording_name_typed.sql"),
    include_str!("../migrations/m20261224_061306_routes_screen_lookups.sql"),
    include_str!("../migrations/m20261224_063920_library_rebuilds_owned_unread.sql"),
    include_str!("../migrations/m20261224_081249_uneven_curves_held.sql"),
    include_str!("../migrations/m20261224_081915_part_repair_rebuilt.sql"),
    include_str!("../migrations/m20261224_082718_representative_direction_same.sql"),
    include_str!("../migrations/m20261224_093746_section_change_marks.sql"),
    include_str!("../migrations/m20261224_093747_job_run_items.sql"),
    include_str!("../migrations/m20261224_102105_watch_sections.sql"),
    include_str!("../migrations/m20261224_102229_activity_history.sql"),
    include_str!("../migrations/m20261224_132858_original_backfill.sql"),
    include_str!("../migrations/m20261224_135728_stream_backfill_unreachable.sql"),
    include_str!("../migrations/m20261224_160832_route_history.sql"),
    include_str!("../migrations/m20261224_182841_section_change_fill.sql"),
    include_str!("../migrations/m20261225_022411_retired_section_counts.sql"),
    include_str!("../migrations/m20261225_030358_strength_watch_press.sql"),
    include_str!("../migrations/m20261225_031014_original_deflate_fit_index.sql"),
    include_str!("../migrations/m20261225_032656_calendar_event_columns.sql"),
    include_str!("../migrations/m20261225_161036_week_plan_entry_kinds.sql"),
    include_str!("../migrations/m20261225_192601_garmin_skip_causes.sql"),
    include_str!("../migrations/m20261225_195000_run_detail.sql"),
    include_str!("../migrations/m20261225_203000_job_run_log_job_index.sql"),
    include_str!("../migrations/m20261225_214620_strength_set_keys.sql"),
    include_str!("../migrations/m20261225_215053_strength_sets_corrected.sql"),
    include_str!("../migrations/m20261225_223753_watch_settings_held.sql"),
    include_str!("../migrations/m20261225_223959_plan_pairs.sql"),
    include_str!("../migrations/m20261225_224251_plan_workouts.sql"),
    include_str!("../migrations/m20261225_224252_link_feed_gate.sql"),
    include_str!("../migrations/m20261225_224253_section_waiting.sql"),
    include_str!("../migrations/m20261225_225216_restored_intent_prefixes.sql"),
    include_str!("../migrations/m20261225_225322_route_usual_time_counted.sql"),
    include_str!("../migrations/m20261225_225850_watch_section_choices.sql"),
    include_str!("../migrations/m20261225_234500_health_platform_wrong_year_days.sql"),
    include_str!("../migrations/m20261225_234514_library_rebuilds_unrefillable_unread.sql"),
    include_str!("../migrations/m20261225_235504_lift_settle_state.sql"),
    include_str!("../migrations/m20261225_235558_ride_upload_hold_until.sql"),
    include_str!("../migrations/m20261225_235609_ride_upload_paired.sql"),
    include_str!("../migrations/m20261225_235921_ride_source_checked_at.sql"),
    include_str!("../migrations/m20261226_001500_watch_import.sql"),
    include_str!("../migrations/m20261226_012413_library_events.sql"),
    include_str!("../migrations/m20261226_012527_lift_pair_watch_answer.sql"),
    include_str!("../migrations/m20261226_045523_job_skips.sql"),
    include_str!("../migrations/m20261226_045915_section_ends.sql"),
    include_str!("../migrations/m20261226_052109_lift_plan_answer.sql"),
    include_str!("../migrations/m20261226_052237_insight_outcomes.sql"),
    include_str!("../migrations/m20261226_073319_watch_plan_entries.sql"),
    include_str!("../migrations/m20261226_082129_plan_stand_ins.sql"),
    include_str!("../migrations/m20261226_082639_plan_step_logs.sql"),
    include_str!("../migrations/m20261226_090655_plan_links.sql"),
    include_str!("../migrations/m20261226_091500_lift_pair_garmin_owed.sql"),
    include_str!("../migrations/m20261226_092131_plan_templates.sql"),
    include_str!("../migrations/m20261226_115710_calendar_week_index_external.sql"),
    include_str!("../migrations/m20261226_120429_late_feed_triggers.sql"),
    include_str!("../migrations/m20261226_230743_device_copy_chosen.sql"),
    include_str!("../migrations/m20261226_230744_stream_weather_asked.sql"),
    include_str!("../migrations/m20261226_235730_plan_places.sql"),
];
}

/// The script the last failed migration pass was running, until the open that
/// hit it reads it.
static FAILED_MIGRATION: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

pub(super) fn remember_failed_migration(position: usize, migration: &Migration) {
    *FAILED_MIGRATION.lock().unwrap_or_else(|e| e.into_inner()) =
        Some(format!("migration {}: {}", position + 1, migration.name()));
}

/// The migration the last failed pass was running, named by its position and
/// file name. Taken, so one failure is read once.
pub(crate) fn take_failed_migration() -> Option<String> {
    FAILED_MIGRATION
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
}

/// Where a stop on the activity data download waits while the migrations run.
const STREAM_HOLD_CARRY_KEY: &str = "__stream_backfill_held_carry";

/// The retention window an earlier build stored, which a hold was made under.
const STREAM_WINDOW_KEY: &str = "__stream_retention_days";

/// The migration that drops the cutover archive tables, counted from one. The
/// open carries their rows into the ledger before it runs.
const ARCHIVE_DROP_MIGRATION: usize = 54;

/// The schema version that added the exercise usage tables. A library from
/// before it holds sets they were never built from.
const EXERCISE_USAGE_VERSION: i32 = 91;

/// The schema version that added the strength session signatures. A library
/// from before it holds sets no signature was built from.
const STRENGTH_SIGNATURE_VERSION: i32 = 93;

/// The schema version that added the day's total to the calendar rows and
/// shaded each day by it. A library from before it holds levels of the
/// longest session and no total.
const HEATMAP_TOTAL_VERSION: i32 = 137;

/// The schema version from which a track's elevation is only ever what its
/// device recorded. A library from before it holds tracks on the corrected
/// series, each owed an ask for the recorded one.
const RECORDED_ELEVATION_VERSION: i32 = 159;

/// The schema version whose step fills what older section changes never
/// stored, where the stored lines prove it.
const SECTION_CHANGE_FILL_VERSION: i32 = step_of("m20261224_182841_section_change_fill.sql");

/// The schema version that added the typed columns of the received calendar
/// events. A library from before it holds rows no reader filled.
const CALENDAR_COLUMNS_VERSION: i32 = step_of("m20261225_032656_calendar_event_columns.sql");

/// The schema version that gave each plan entry its own workout. A library
/// from before it holds lines that point at a saved lift.
const PLAN_WORKOUTS_VERSION: i32 = step_of("m20261225_224251_plan_workouts.sql");

/// The schema version a file reaches once the migration named `name` has run:
/// its place in the list, counted from one. Found by name, so a migration
/// listed before it on another branch moves the number with it.
const fn step_of(name: &str) -> i32 {
    let name = name.as_bytes();
    let mut index = 0;
    while index < MIGRATION_SQL.len() {
        let path = MIGRATION_SQL[index].path.as_bytes();
        if path.len() >= name.len() {
            let offset = path.len() - name.len();
            let mut at = 0;
            while at < name.len() && path[offset + at] == name[at] {
                at += 1;
            }
            if at == name.len() {
                return index as i32 + 1;
            }
        }
        index += 1;
    }
    panic!("the migration is not listed");
}

/// A hook the schema pass runs for a file stamped below `before`, or one the
/// pass applies the migration at `before` to, once the migrations have run. It
/// belongs to the step that reaches `before`: a file walked one migration at a
/// time meets it there.
pub struct VersionedHook {
    pub name: &'static str,
    pub before: i32,
    pub run: fn(&Connection) -> SqlResult<()>,
}

/// The versioned hooks in the order the pass runs them.
///
/// The calendar rows are a cache of `activity_metrics`. Before their version
/// they shaded a day by its longest session and held no total, and a file at
/// 40 or 41 whose migrations had already run never had the rebuild migration
/// 042 makes, so every older file is rebuilt.
pub const VERSIONED_HOOKS: &[VersionedHook] = &[
    VersionedHook {
        name: "owe_recorded_elevation",
        before: RECORDED_ELEVATION_VERSION,
        run: PersistentEngine::owe_recorded_elevation_hook,
    },
    VersionedHook {
        name: "rebuild_exercise_usage",
        before: EXERCISE_USAGE_VERSION,
        run: super::exercise_usage::rebuild,
    },
    VersionedHook {
        name: "rebuild_strength_signature",
        before: STRENGTH_SIGNATURE_VERSION,
        run: super::strength_signature::rebuild,
    },
    VersionedHook {
        name: "recompute_all_heatmap",
        before: HEATMAP_TOTAL_VERSION,
        run: recompute_all_heatmap,
    },
    VersionedHook {
        name: "fill_section_changes",
        before: SECTION_CHANGE_FILL_VERSION,
        run: sections::ledger_fill::fill,
    },
    VersionedHook {
        name: "fill_calendar_columns",
        before: CALENDAR_COLUMNS_VERSION,
        run: super::calendar_store::fill_calendar_columns,
    },
    VersionedHook {
        name: "copy_saved_lifts_to_entries",
        before: PLAN_WORKOUTS_VERSION,
        run: super::plan_workouts::copy_saved_lifts_to_entries,
    },
];

/// Marks the refusal to open a database a later build wrote, so the init
/// failover can tell it apart from corruption and leave the file alone.
pub(crate) const FORWARD_SCHEMA_MARKER: &str = "database schema is newer than this build";

/// Names the refusal of a file whose pragma claims migrations that left no
/// tables, so a caller can tell it from an ordinary migration failure.
pub(crate) const OVERSTATED_SCHEMA_MARKER: &str = "schema version overstated";

/// The init outcome for an open the schema check refused, or `None` when the
/// failure is not one of its refusals.
///
/// Both refusals are about the version records, not the bytes, so the file is
/// healthy as far as SQLite goes and the remedy is never to replace it: the
/// init path returns this outcome before it reaches the quarantine.
pub(crate) fn refused_outcome(
    e: &rusqlite::Error,
) -> Option<crate::persistence::init::FfiInitOutcome> {
    use crate::persistence::init::FfiInitOutcome;
    let message = e.to_string();
    if message.contains(FORWARD_SCHEMA_MARKER) {
        Some(FfiInitOutcome::ForwardSchema)
    } else if message.contains(OVERSTATED_SCHEMA_MARKER) {
        Some(FfiInitOutcome::VersionMismatch)
    } else {
        None
    }
}

impl PersistentEngine {
    pub(super) const SCHEMA_VERSION: i32 = SUPPORTED_SCHEMA_VERSION;

    /// Database migrations, each recorded by name in `schema_migrations` once
    /// it has run.
    ///
    /// The numbered notes below cover some of them; [`Self::migration_scripts`]
    /// names every file, in order, and the file names say what each adds.
    ///
    /// M1–M11: shipped in 0.2.2 (PRAGMA user_version = 11).
    /// M12: consolidated 0.2.2 → 0.3.0 upgrade.
    /// M13: untyped wellness body.
    /// M14: untyped activity bodies.
    /// M15: untyped curve, interval and calendar bodies.
    /// M16: bounded activity stream body cache.
    /// M17: section history, geometry versions and pins.
    /// M18: persisted evidence cache.
    /// M19: section enrichment and ranking columns.
    /// M20: settled FIT verdict, replacing the has_sets bit a failure poisoned.
    /// M21: durable per-activity stream store, sized by the athlete.
    /// M22: how much of its section a traversal covers, for the record rule.
    /// M23: activity_matches indexed by activity, for the section-to-route join.
    /// M24: the intervals.icu id as metadata beside the key, not as the key.
    /// M56: per-section ranking inputs kept as a running summary.
    /// M57: the visible section count kept as a stored row.
    /// M58: the route lines the map draws, built once per group write.
    /// M59: each climbing activity's best window per length.
    /// M60: a trim's original line and an intent's footprint as quantised blobs.
    /// M61: which altitude series each stored track's points carry.
    /// M62: each background job's last run, one row per job.
    /// M63: the place name the geocoder answered for each cell, kept so no
    /// place is asked twice.
    /// M64: each activity's z17 tiles and how many no earlier activity touched.
    /// M65: whether the census says an activity carries a series beyond its
    /// track, so a trackless one can join the stream backfill.
    /// M66: the routes screen's counts by section kind and group size, replacing
    /// the single visible section count.
    /// M67: the name the geocoder gave each route and section that appeared
    /// while geocoding was on, apart from the names the athlete typed.
    /// M68: checkpoint debt beside the evidence blob, readable without decoding it.
    /// M69: whether a recording's last upload attempt may have created the
    /// activity without saying so, looked for on the server before a re-send.
    /// M70: every stored climb best cleared once, so the backfill re-measures
    /// windows that ran across a pause on a track's final step.
    /// M71: a pool swim's lengths and pool length, and every swim owed its
    /// FIT file again so the lengths are read.
    /// M72: the title and body each native push run posted, so a second run
    /// for the same ride posts only what is new.
    /// M73: the geocoded place and name tables and the geocoding settings
    /// dropped, since no place name is asked of a geocoder any more.
    /// M54: the cutover archive tables dropped, their rows carried into the
    /// section ledger first by [`Self::init_schema`].
    /// The nullable `polyline_json` rebuild is a pragma-guarded hook, not a
    /// numbered migration, so the version stays one for one with the SQL.
    ///
    /// This form tracks only a count, as builds before the record did, so a
    /// test seeds a library such a build left with it.
    #[cfg(test)]
    pub(super) fn migrations() -> rusqlite_migration::Migrations<'static> {
        rusqlite_migration::Migrations::new(
            Self::migration_scripts()
                .into_iter()
                .map(rusqlite_migration::M::up)
                .collect(),
        )
    }

    /// The migration SQL in application order. Exposed so migration tests can
    /// seed a database at an arbitrary released version by applying a prefix of
    /// this exact list, rather than hand-copying `include_str!` lines that then
    /// drift from what ships.
    #[doc(hidden)]
    pub fn migration_scripts() -> Vec<&'static str> {
        MIGRATION_SQL.iter().map(|m| m.sql).collect()
    }

    /// Each migration's file name, in application order: the name a library
    /// records it under.
    #[doc(hidden)]
    pub fn migration_names() -> Vec<&'static str> {
        MIGRATION_SQL.iter().map(Migration::name).collect()
    }

    /// Apply `list`, each a file name and its SQL, as a build whose migration
    /// list it was would have: what the file has not run, recorded by name.
    #[doc(hidden)]
    #[cfg(any(test, feature = "synthetic"))]
    pub fn migrate_with(
        conn: &mut Connection,
        list: &[(&'static str, &'static str)],
    ) -> SqlResult<()> {
        let list: Vec<Migration> = list
            .iter()
            .map(|&(path, sql)| Migration { path, sql })
            .collect();
        applied::apply(conn, &list, list.len())
    }

    /// Run the schema pass on any connection, an in-memory one included.
    #[doc(hidden)]
    #[cfg(any(test, feature = "synthetic"))]
    pub fn run_schema_pass(conn: &mut Connection) -> SqlResult<()> {
        Self::init_schema(conn)
    }

    /// Run the versioned hooks that belong to the step reaching `step`, on a
    /// connection whose migrations `1..=step` have run, and name each one run.
    #[doc(hidden)]
    #[cfg(any(test, feature = "synthetic"))]
    pub fn run_step_hooks(conn: &Connection, step: i32) -> SqlResult<Vec<&'static str>> {
        let mut ran = Vec::new();
        for hook in VERSIONED_HOOKS.iter().filter(|hook| hook.before == step) {
            (hook.run)(conn)?;
            ran.push(hook.name);
        }
        Ok(ran)
    }

    /// Run the section change `around` pass to its end on `conn`, as the
    /// background pass started after an open does page by page.
    #[doc(hidden)]
    #[cfg(any(test, feature = "synthetic"))]
    pub fn judge_section_changes(conn: &Connection) -> SqlResult<()> {
        while sections::ledger_fill::judge_around(conn, usize::MAX)? > 0 {}
        Ok(())
    }

    /// The tables each prefix of the migrations leaves behind, entry `n` for
    /// migrations `1..=n`, read from the migration SQL itself rather than from
    /// a list beside it: a hand-kept map drifts, and what this has to describe
    /// is exactly what those files do.
    ///
    /// Creates add, drops remove and a rename moves the name, in file order,
    /// so a table a later migration rebuilt under a temporary name is not
    /// claimed. Index and trigger DDL is not a table and is passed over.
    pub(super) fn tables_after_each() -> Vec<std::collections::BTreeSet<String>> {
        #[cfg(any(test, feature = "synthetic"))]
        template::SCRIPT_PARSES.with(|parses| parses.set(parses.get() + 1));
        let mut tables: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
        let mut after = vec![tables.clone()];
        for script in Self::migration_scripts() {
            // Comments first: a statement here nearly always opens with a
            // `--` line, and its words would otherwise be the ones matched.
            let stripped: String = script
                .lines()
                .map(|line| line.split("--").next().unwrap_or(""))
                .collect::<Vec<&str>>()
                .join("\n");
            for statement in stripped.split(';') {
                let words: Vec<String> = statement
                    .split_whitespace()
                    .map(|w| w.trim_matches(['"', '`', '\'', '(']).to_lowercase())
                    .collect();
                let w: Vec<&str> = words.iter().map(String::as_str).collect();
                match w.as_slice() {
                    ["create", "table", "if", "not", "exists", name, ..]
                    | ["create", "table", name, ..] => {
                        tables.insert((*name).to_string());
                    }
                    ["drop", "table", "if", "exists", name, ..] | ["drop", "table", name, ..] => {
                        tables.remove(*name);
                    }
                    ["alter", "table", from, "rename", "to", to, ..] => {
                        tables.remove(*from);
                        tables.insert((*to).to_string());
                    }
                    _ => {}
                }
            }
            after.push(tables.clone());
        }
        after
    }

    pub(super) const CURRENT_TABLES: &[&str] = current_tables::CURRENT_TABLES;

    /// Refuse a file whose `PRAGMA user_version` claims migrations that did not
    /// leave their tables behind.
    ///
    /// Diagnosis only. The message names both version records and the tables
    /// the pragma implies but the file does not hold, because the failure it
    /// replaces named whichever table the pass reached first and nothing about
    /// why it was reached.
    ///
    /// The tables it expects are the ones every prefix from the pragma's to
    /// this build's holds. A table a later migration drops can be missing from
    /// a file whose pragma understates what ran, so its absence says nothing
    /// about an overstatement. A file that records its migrations by name
    /// claims the longest prefix of this list it recorded instead.
    fn refuse_an_overstated_version(conn: &Connection, app_version: i32) -> SqlResult<()> {
        let pragma: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if pragma <= 0 {
            return Ok(());
        }
        let claimed = match applied::recorded_prefix(conn, MIGRATION_SQL)? {
            Some(prefix) => i64::try_from(prefix).unwrap_or(i64::MAX),
            None => pragma,
        };
        // A file at this build's version expects the final table set, held in a list so the
        // scripts are not parsed on every launch.
        let expected: std::collections::BTreeSet<String> =
            if claimed >= i64::from(Self::SCHEMA_VERSION) {
                Self::CURRENT_TABLES
                    .iter()
                    .map(|table| (*table).to_string())
                    .collect()
            } else {
                let after = Self::tables_after_each();
                let from = usize::try_from(claimed).unwrap_or(0).min(after.len() - 1);
                let mut held = after[from].clone();
                for later in &after[from + 1..] {
                    held.retain(|table| later.contains(table));
                }
                held
            };
        if expected.is_empty() {
            return Ok(());
        }
        let mut present: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
        {
            let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")?;
            for row in stmt.query_map([], |row| row.get::<_, String>(0))? {
                present.insert(row?);
            }
        }
        // A file that has not been migrated at all is not this: the pragma is
        // zero there, and this only fires when it names work that left nothing.
        let missing: Vec<&str> = expected
            .iter()
            .filter(|t| !present.contains(*t))
            .map(String::as_str)
            .collect();
        if missing.is_empty() {
            return Ok(());
        }
        Err(rusqlite::Error::ToSqlConversionFailure(Box::new(
            std::io::Error::other(format!(
                "{}: user_version {} implies {} tables, schema_info {}, and these are absent: {}. \
                 The migration pass would skip the files that create them and fail on the first \
                 one it assumes. Nothing here repairs it.",
                OVERSTATED_SCHEMA_MARKER,
                pragma,
                expected.len(),
                app_version,
                missing.join(", "),
            )),
        )))
    }

    /// Initialise the database schema using migrations.
    pub(super) fn init_schema(conn: &mut Connection) -> SqlResult<()> {
        // Create schema_info table if not exists (for app-level version tracking)
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_info (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )",
            [],
        )?;

        // Get current schema version (0 if not set = pre-0.1.0 database)
        let current_version: i32 = schema_info::get_integer(conn, "schema_version")
            .ok()
            .flatten()
            .and_then(|v| i32::try_from(v).ok())
            .unwrap_or(0);

        log::info!(
            "veloqrs: [Schema] Current version: {}, Target version: {}",
            current_version,
            Self::SCHEMA_VERSION
        );

        // Migrations only run upward, so a file a later build wrote is missing
        // nothing the app can add: it has columns this code does not know and
        // lacks none it does. Opening it fails at query time instead, one
        // feature at a time. Refuse it whole, and leave the file where it is.
        //
        // Either record can be the one ahead. A later build stamps
        // `schema_info` only after its pass, so a kill between the two leaves
        // the pragma ahead and the app record at this build's version, and the
        // pass would take every listed migration as run on a count past them.
        let applied_migrations: i64 =
            conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        let known_migrations = Self::migration_scripts().len() as i64;
        if current_version > Self::SCHEMA_VERSION || applied_migrations > known_migrations {
            return Err(rusqlite::Error::ToSqlConversionFailure(Box::new(
                std::io::Error::other(format!(
                    "{}: file is schema_info {} and user_version {}, this build supports {} and {}",
                    FORWARD_SCHEMA_MARKER,
                    current_version,
                    applied_migrations,
                    Self::SCHEMA_VERSION,
                    known_migrations
                )),
            )));
        }

        // A pragma that overstates what ran makes the pass skip the file that
        // creates a table and reach the one that alters it, and the failure
        // names that table rather than the version records behind it. Diagnose
        // it here, before the pass: the repair is not this build's to make,
        // and the migration bytes are checksummed so no numbered file can be
        // rewritten to cover for it.
        Self::refuse_an_overstated_version(conn, current_version)?;

        // Copy the file before anything changes it, and only then: a launch
        // with nothing to migrate pays nothing, and releases the copy the
        // last upgrade took once the detector cutover no longer owes it.
        let pending = applied::pending(conn, MIGRATION_SQL)?;
        let migration_pending = current_version < Self::SCHEMA_VERSION || !pending.is_empty();
        #[cfg(any(test, feature = "synthetic"))]
        if migration_pending {
            template::MIGRATION_PASSES.with(|passes| passes.set(passes.get() + 1));
        }
        let pre_upgrade_copy = if migration_pending {
            super::pre_upgrade_copy::take(conn, current_version)
        } else {
            super::pre_upgrade_copy::release(conn);
            None
        };

        // A pragma that counts 013 as applied on a file without its column
        // would fail every later migration that reads `wellness.raw`, so the
        // column goes in ahead of the pass as well as after it.
        if applied_migrations >= WELLNESS_RAW_MIGRATION {
            Self::ensure_wellness_raw_column(conn)?;
        }

        // Run all pending migrations
        let migrations_started = std::time::Instant::now();
        // Only a pass can drop the hold, and an open with none must write nothing a reader can see.
        if migration_pending {
            Self::carry_stream_hold_out(conn)?;
        }
        // 054 drops the cutover archive tables, and what they hold is carried
        // into the ledger by Rust that no SQL file can run. So the files
        // before it run first, the rows move, and the drop runs after.
        if pending.contains(&(ARCHIVE_DROP_MIGRATION - 1)) {
            applied::apply(conn, MIGRATION_SQL, ARCHIVE_DROP_MIGRATION - 1)?;
            // The ledger and live-row columns the carry reads and writes,
            // which older files gain only from these hooks.
            Self::ensure_section_geometry_provenance(conn)?;
            Self::ensure_sections_geometry_provenance(conn)?;
            let carried = super::cutover::carry_legacy_archive_into_ledger(conn)?;
            if carried > 0 {
                log::info!(
                    "veloqrs: [Migration] Carried {carried} archived sections into the ledger"
                );
            }
        }
        applied::apply(conn, MIGRATION_SQL, MIGRATION_SQL.len())?;
        Self::carry_stream_hold_back(conn)?;

        let migrations_ms = crate::elapsed_ms(migrations_started);
        let hooks_started = std::time::Instant::now();

        if current_version < 12 {
            Self::migrate_polyline_json_to_blob(conn)?;
            Self::migrate_route_group_ids_to_blob(conn)?;
        }

        // The visit_count denormalisation column and its recompute
        // triggers live here rather than in 017.sql because ADD COLUMN is not
        // idempotent under the raw repeated apply that migration_017_is_rerunnable
        // does. The hook is pragma-guarded and self-healing, so it is safe to run
        // unconditionally after every migration pass.
        Self::ensure_visit_count_denormalisation(conn)?;
        Self::ensure_section_summary_denormalisation(conn)?;
        Self::ensure_section_intents_named_shape(conn)?;
        Self::repair_orphan_supersession(conn)?;
        Self::ensure_section_geometry_provenance(conn)?;
        Self::ensure_sections_geometry_provenance(conn)?;
        Self::backfill_custom_section_reference(conn)?;
        match super::ride_identity::mark_multisport_originals(conn) {
            Ok(0) => {}
            Ok(marked) => log::info!("veloqrs: [Migration] Marked {marked} multisport rides"),
            Err(e) => log::warn!("veloqrs: [Migration] Multisport marks not read: {e}"),
        }
        // After the pass, because a library from before the identity table
        // has no `ride_identity` until the pass creates it.
        match super::ride_identity::backfill_recording_starts(conn) {
            Ok(0) => {}
            Ok(filled) => log::info!("veloqrs: [Migration] Gave {filled} recordings a UTC start"),
            Err(e) => log::warn!("veloqrs: [Migration] Recording starts not read: {e}"),
        }
        Self::ensure_wellness_raw_column(conn)?;
        // Once, after the migration that split the wellness sources.
        super::wellness_store::resolve_if_pending(conn)?;
        Self::ensure_gps_track_elevation_state(conn)?;
        Self::ensure_gps_track_elevation_attempts(conn)?;
        Self::ensure_gps_track_elevation_source(conn)?;
        Self::ensure_gps_track_elevation_queue_index(conn)?;
        Self::ensure_section_elevation_columns(conn)?;
        Self::ensure_sections_polyline_nullable(conn)?;
        Self::ensure_section_geometry_baseline(conn, current_version);
        Self::ensure_content_ids(conn)?;
        // After every rebuild of `sections`, which drops the numbering trigger.
        // Below 47 the rows carry the labels a build before numbers minted.
        sections::numbers::ensure_section_numbers(conn, current_version < 47)?;
        Self::ensure_section_rank_triggers(conn)?;
        Self::ensure_store_path_marks(conn)?;
        Self::ensure_catalogue_write_bounds(conn)?;
        Self::ensure_shown_names_stamp(conn)?;
        Self::ensure_route_list_counts(conn)?;
        sections::history::pooled::ensure_retired_section_counts(conn, migration_pending)?;
        // After every rebuild of `sections`, which drops the trigger, and
        // before the fill, so a start stored from here on follows its line.
        sections::geometry::ensure_start_follows_line(conn)?;
        sections::geometry::fill_starts(conn);
        // After every rebuild of a feeding table, which drops the triggers
        // named on it with the old table.
        super::link_feed::ensure_triggers(conn)?;
        // Idempotent: a file with no undated map or file list stored moves nothing.
        super::fitness::sport_settings::adopt_legacy_overrides(conn)?;
        super::fitness::sport_settings::adopt_file_thresholds(conn)?;
        // Another order of the unshipped list can stamp past a step it never ran.
        for hook in VERSIONED_HOOKS {
            let step_pending =
                usize::try_from(hook.before - 1).is_ok_and(|at| pending.contains(&at));
            if current_version < hook.before || step_pending {
                (hook.run)(conn)?;
            }
        }

        // A new file holds no activity body, so none was fetched with another
        // field set. Unstamped, its first sync would refetch the library it
        // had just downloaded. A file an older build wrote stays unstamped,
        // and that is what makes its next sync refetch.
        if current_version == 0 {
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value, updated_at)
                 VALUES (?1, ?2, strftime('%s', 'now'))",
                params![
                    super::settings_keys::ACTIVITY_BODY_FIELDS,
                    crate::net::intervals::wire::stored_activity_fields()
                ],
            )?;
        }

        // The version is written last because every hook above that gates on
        // it reads the version this pass started from. Written before them, a
        // hook that fails or a process that dies part way leaves the file
        // recorded as current, and the next launch skips what never ran.
        schema_info::set(conn, "schema_version", &Self::SCHEMA_VERSION.to_string())?;
        conn.execute(
            "INSERT OR REPLACE INTO schema_info (key, value) VALUES ('last_migration', datetime('now'))",
            [],
        )?;
        if let Some(copy) = &pre_upgrade_copy {
            super::pre_upgrade_copy::record(conn, copy)?;
        }
        // An open that moved the schema is a line of the full log. A new file
        // was on no older schema, so it writes none. The line annotates the
        // upgrade, so a failed write is logged and the open goes on.
        if current_version > 0 && current_version < Self::SCHEMA_VERSION {
            let upgrade = super::library_events::LibraryEvent::Upgrade {
                from: current_version,
                to: Self::SCHEMA_VERSION,
            };
            if let Err(e) = super::library_events::record(conn, upgrade, None) {
                log::warn!("veloqrs: [Schema] The upgrade was not written to the log: {e}");
            }
        }

        // The first launch after an update is the one a user waits on, and a
        // field report of a slow one is unactionable without a split between
        // the SQL chain and these hooks. Only an upgrade reports: an ordinary
        // launch migrates nothing, so a timing there would read as one.
        if current_version < Self::SCHEMA_VERSION {
            log::info!(
                "veloqrs: [Schema] Migration complete from version {} to {}, migrations {}ms, hooks {}ms",
                current_version,
                Self::SCHEMA_VERSION,
                migrations_ms,
                crate::elapsed_ms(hooks_started)
            );
        }

        Ok(())
    }

    /// Add `wellness.raw` when a `user_version` overstating what was applied
    /// skipped migration 013. Keyed on column presence, not on the version.
    fn ensure_wellness_raw_column(conn: &Connection) -> SqlResult<()> {
        if conn.prepare("SELECT 1 FROM wellness LIMIT 0").is_ok()
            && conn.prepare("SELECT raw FROM wellness LIMIT 0").is_err()
        {
            conn.execute("ALTER TABLE wellness ADD COLUMN raw TEXT", [])?;
        }
        Ok(())
    }

    /// Add `gps_tracks.elevation_state`, the per-activity elevation provenance:
    /// 0 unknown, 1 fetched, 2 unavailable upstream. Default 0, so a row stored
    /// before the column existed reads as unknown rather than as a claim that
    /// its points carry elevation.
    ///
    /// Lives in a hook rather than in 017.sql because `ALTER TABLE ADD COLUMN`
    /// is not idempotent and that file is applied repeatedly by
    /// `migration_017_is_rerunnable`. Keyed on column presence, so it is safe to
    /// run after every migration pass.
    fn ensure_gps_track_elevation_state(conn: &Connection) -> SqlResult<()> {
        if conn
            .prepare("SELECT elevation_state FROM gps_tracks LIMIT 0")
            .is_err()
        {
            conn.execute(
                "ALTER TABLE gps_tracks ADD COLUMN elevation_state INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        Ok(())
    }

    /// Add `gps_tracks.elevation_attempts`, how many asks have settled nothing
    /// for this track. Default 0, so a row stored before the column existed
    /// starts its count from the next ask rather than from a number nobody
    /// recorded.
    ///
    /// The count has to survive the process: the backfill runs about once per
    /// launch, so a counter held in memory would never reach the limit that
    /// retires a track, and the queue would stay above zero for ever.
    ///
    /// Lives in a hook rather than in a numbered migration for the same reason
    /// [`Self::ensure_gps_track_elevation_state`] does: `ALTER TABLE ADD
    /// COLUMN` is not idempotent and 017 reruns.
    fn ensure_gps_track_elevation_attempts(conn: &Connection) -> SqlResult<()> {
        if conn
            .prepare("SELECT elevation_attempts FROM gps_tracks LIMIT 0")
            .is_err()
        {
            conn.execute(
                "ALTER TABLE gps_tracks ADD COLUMN elevation_attempts INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        Ok(())
    }

    /// Add `gps_tracks.elevation_source` when a `user_version` overstating
    /// what was applied skipped the numbered file that adds it. Keyed on column
    /// presence, not on the version, so it is safe to run on every open.
    fn ensure_gps_track_elevation_source(conn: &Connection) -> SqlResult<()> {
        if conn
            .prepare("SELECT elevation_source FROM gps_tracks LIMIT 0")
            .is_err()
        {
            conn.execute(
                "ALTER TABLE gps_tracks ADD COLUMN elevation_source INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        Ok(())
    }

    /// Index the columns the elevation queues filter on, so they find their
    /// tracks without reading each track's point body. Created here because the
    /// columns it names may be added by the ensures above.
    fn ensure_gps_track_elevation_queue_index(conn: &Connection) -> SqlResult<()> {
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_gps_tracks_elevation_queue
             ON gps_tracks(elevation_state, elevation_source, elevation_attempts, activity_id)",
            [],
        )?;
        Ok(())
    }

    /// [`Self::owe_recorded_elevation`] on a file that holds the columns it
    /// writes. A file migrated one step at a time reaches its version before
    /// the pass has added them, so they are ensured first.
    fn owe_recorded_elevation_hook(conn: &Connection) -> SqlResult<()> {
        Self::ensure_gps_track_elevation_state(conn)?;
        Self::ensure_gps_track_elevation_attempts(conn)?;
        Self::ensure_gps_track_elevation_source(conn)?;
        Self::owe_recorded_elevation(conn)
    }

    /// Let every track stored on the corrected series be asked for the recorded
    /// one, whatever asks an earlier build had counted against it. The source
    /// it names is the mark, so nothing else is written.
    fn owe_recorded_elevation(conn: &Connection) -> SqlResult<()> {
        conn.execute(
            "UPDATE gps_tracks SET elevation_attempts = 0
             WHERE elevation_source = ?1 AND elevation_attempts > 0",
            params![i64::from(super::ELEVATION_SOURCE_CORRECTED)],
        )?;
        Ok(())
    }

    /// Add the nullable elevation pair to `sections`. NULL means the row
    /// predates elevation metadata; the next detect's wipe-and-reinsert
    /// fills auto rows lazily. Keyed on column presence because
    /// `ALTER TABLE ADD COLUMN` is not idempotent and 017 reruns.
    fn ensure_section_elevation_columns(conn: &Connection) -> SqlResult<()> {
        if conn
            .prepare("SELECT elevation_gain_m FROM sections LIMIT 0")
            .is_err()
        {
            conn.execute("ALTER TABLE sections ADD COLUMN elevation_gain_m REAL", [])?;
            conn.execute("ALTER TABLE sections ADD COLUMN avg_grade_percent REAL", [])?;
        }
        Ok(())
    }

    /// Every index on `sections` as `CREATE INDEX IF NOT EXISTS`, so a rebuild
    /// can replay what a migration added without naming it here. Indexes
    /// SQLite made itself for a UNIQUE or PRIMARY KEY have no `sql` and come
    /// back with the table definition.
    fn sections_index_ddl(conn: &Connection) -> SqlResult<Vec<String>> {
        conn.prepare(
            "SELECT sql FROM sqlite_master
             WHERE type = 'index' AND tbl_name = 'sections' AND sql IS NOT NULL",
        )?
        .query_map([], |row| row.get::<_, String>(0))?
        .map(|sql| sql.map(|sql| sql.replacen("CREATE INDEX ", "CREATE INDEX IF NOT EXISTS ", 1)))
        .collect()
    }

    /// The athlete's stop on the activity data download, stored under a key the
    /// stream-window migration deletes beside the window it was made under. A
    /// hold still in force, one whose value equals the stored window, moves to
    /// [`STREAM_HOLD_CARRY_KEY`] before the pass.
    fn carry_stream_hold_out(conn: &Connection) -> SqlResult<()> {
        let has_settings: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings')",
            [],
            |row| row.get(0),
        )?;
        if !has_settings {
            return Ok(());
        }
        // A missing, unparseable or negative window row read as 0, the default.
        let window: String = conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                [STREAM_WINDOW_KEY],
                |row| row.get::<_, String>(0),
            )
            .ok()
            .and_then(|value| value.trim().parse::<i64>().ok())
            .filter(|days| *days >= 0)
            .unwrap_or(0)
            .to_string();
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at)
             SELECT ?1, value, updated_at FROM settings
             WHERE key = ?2 AND value = ?3",
            rusqlite::params![
                STREAM_HOLD_CARRY_KEY,
                crate::net::stream_backfill::STREAM_HOLD_KEY,
                window
            ],
        )?;
        Ok(())
    }

    /// Write a carried hold back after the pass and drop the carry key. A crash
    /// between the two leaves the carry key, and the next open finishes it.
    fn carry_stream_hold_back(conn: &Connection) -> SqlResult<()> {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at)
             SELECT ?1, value, updated_at FROM settings WHERE key = ?2",
            rusqlite::params![
                crate::net::stream_backfill::STREAM_HOLD_KEY,
                STREAM_HOLD_CARRY_KEY
            ],
        )?;
        conn.execute(
            "DELETE FROM settings WHERE key = ?1",
            rusqlite::params![STREAM_HOLD_CARRY_KEY],
        )?;
        Ok(())
    }

    /// Add to `to` any column `from` carries that the rebuild's fixed DDL does
    /// not name, so a migration written after this hook keeps its data and its
    /// indexes. NOT NULL without a default cannot be added to a populated
    /// table, so that column is added nullable rather than failing the swap.
    fn carry_forward_columns(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
        let existing: Vec<String> = conn
            .prepare(&format!("PRAGMA table_info({to})"))?
            .query_map([], |row| row.get::<_, String>(1))?
            .collect::<SqlResult<_>>()?;
        let source: Vec<(String, String, i64, Option<String>)> = conn
            .prepare(&format!("PRAGMA table_info({from})"))?
            .query_map([], |row| {
                Ok((row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?))
            })?
            .collect::<SqlResult<_>>()?;
        for (name, kind, notnull, default) in source {
            if existing.contains(&name) {
                continue;
            }
            let mut ddl = format!("ALTER TABLE {to} ADD COLUMN \"{name}\" {kind}");
            if let Some(default) = &default {
                ddl.push_str(&format!(" DEFAULT {default}"));
                if notnull != 0 {
                    ddl.push_str(" NOT NULL");
                }
            }
            conn.execute(&ddl, [])?;
            log::info!("veloqrs: [Schema] carried {name} through the sections rebuild");
        }
        Ok(())
    }

    /// Columns the two tables share, in the destination's order.
    fn shared_columns(conn: &Connection, from: &str, to: &str) -> SqlResult<String> {
        let names = |table: &str| -> SqlResult<Vec<String>> {
            conn.prepare(&format!("PRAGMA table_info({table})"))?
                .query_map([], |row| row.get::<_, String>(1))?
                .collect()
        };
        let source = names(from)?;
        let shared: Vec<String> = names(to)?
            .into_iter()
            .filter(|name| source.contains(name))
            .collect();
        Ok(shared.join(", "))
    }

    /// Rebuild `sections` so `polyline_json` is nullable. The blob has been
    /// the geometry since 0.3.0 and the column has carried a placeholder
    /// since; a NOT NULL column that every write must fill with nothing is a
    /// trap for the next writer. SQLite cannot drop a constraint in place, so
    /// this is a copy-swap. Foreign keys go off around it, outside the
    /// transaction where the pragma is a no-op: with them on, dropping a
    /// referenced table cascades a delete into every junction row.
    fn ensure_sections_polyline_nullable(conn: &Connection) -> SqlResult<()> {
        let not_null = conn
            .prepare("PRAGMA table_info(sections)")?
            .query_map([], |row| {
                Ok((row.get::<_, String>(1)?, row.get::<_, i64>(3)?))
            })?
            .filter_map(|r| r.ok())
            .any(|(name, notnull)| name == "polyline_json" && notnull != 0);
        if !not_null {
            return Ok(());
        }
        conn.pragma_update(None, "foreign_keys", "OFF")?;
        let rebuilt = Self::rebuild_sections_nullable(conn);
        let restored = conn.pragma_update(None, "foreign_keys", "ON");
        rebuilt?;
        restored
    }

    /// One transaction: a leftover from a torn run is dropped first, the old
    /// table survives any failure, and the swap is atomic.
    fn rebuild_sections_nullable(conn: &Connection) -> SqlResult<()> {
        // Both the copied columns and the replayed indexes are read off the
        // live table, so a column or index a later migration adds survives a
        // rebuild that predates it.
        let index_ddl = Self::sections_index_ddl(conn)?;
        let tx = crate::persistence::WriteTxn::begin(conn)?;
        tx.execute_batch(
            "DROP TABLE IF EXISTS sections_rebuild;
             CREATE TABLE sections_rebuild (
                 id TEXT PRIMARY KEY,
                 section_type TEXT NOT NULL CHECK(section_type IN ('auto', 'custom')),
                 name TEXT,
                 sport_type TEXT NOT NULL,
                 polyline_json TEXT,
                 distance_meters REAL NOT NULL,
                 representative_activity_id TEXT,
                 confidence REAL,
                 observation_count INTEGER,
                 average_spread REAL,
                 point_density_json TEXT,
                 scale TEXT,
                 version INTEGER DEFAULT 1,
                 is_user_defined INTEGER DEFAULT 0,
                 stability REAL,
                 source_activity_id TEXT,
                 start_index INTEGER,
                 end_index INTEGER,
                 created_at TEXT NOT NULL DEFAULT (datetime('now')),
                 updated_at TEXT,
                 bounds_min_lat REAL,
                 bounds_max_lat REAL,
                 bounds_min_lng REAL,
                 bounds_max_lng REAL,
                 original_polyline_json TEXT,
                 disabled INTEGER NOT NULL DEFAULT 0,
                 superseded_by TEXT DEFAULT NULL,
                 consensus_state_blob BLOB,
                 polyline_blob BLOB,
                 point_density_blob BLOB,
                 visit_count INTEGER NOT NULL DEFAULT 0,
                 rep_start_index INTEGER,
                 rep_end_index INTEGER,
                 geometry_source TEXT
                     CHECK(geometry_source IS NULL
                           OR geometry_source IN ('exact', 'consensus', 'orphaned')),
                 elevation_gain_m REAL,
                 avg_grade_percent REAL,
                 activity_count INTEGER NOT NULL DEFAULT 0,
                 sport_types TEXT,
                 elevation_loss_m REAL,
                 max_grade_percent REAL,
                 straightness REAL,
                 klass TEXT,
                 is_lift INTEGER NOT NULL DEFAULT 0,
                 rank_score REAL,
                 sport_rank_score REAL
             );",
        )?;
        Self::carry_forward_columns(&tx, "sections", "sections_rebuild")?;
        let columns = Self::shared_columns(&tx, "sections", "sections_rebuild")?;
        tx.execute(
            &format!("INSERT INTO sections_rebuild ({columns}) SELECT {columns} FROM sections"),
            [],
        )?;
        // The visit_count triggers name `sections` in their bodies, and a
        // RENAME re-parses every trigger; with the table gone that fails.
        // They come back through `ensure_visit_count_denormalisation` below.
        tx.execute_batch(
            "DROP TRIGGER IF EXISTS section_activities_visit_count_ai;
             DROP TRIGGER IF EXISTS section_activities_visit_count_ad;
             DROP TRIGGER IF EXISTS section_activities_visit_count_au;
             DROP TRIGGER IF EXISTS section_activities_visit_count_amove;
             DROP TRIGGER IF EXISTS section_activities_summary_ai;
             DROP TRIGGER IF EXISTS section_activities_summary_ad;
             DROP TRIGGER IF EXISTS section_activities_summary_au;
             DROP TRIGGER IF EXISTS section_activities_summary_amove;
             DROP TRIGGER IF EXISTS activity_metrics_sports_ai;
             DROP TRIGGER IF EXISTS activity_metrics_sports_au;
             DROP TRIGGER IF EXISTS retired_section_history_ai;
             DROP TRIGGER IF EXISTS retired_section_history_ad;
             DROP TRIGGER IF EXISTS retired_section_history_au;
             DROP TABLE sections;
             ALTER TABLE sections_rebuild RENAME TO sections;
             CREATE INDEX IF NOT EXISTS idx_sections_type ON sections(section_type);
             CREATE INDEX IF NOT EXISTS idx_sections_sport ON sections(sport_type);
             CREATE INDEX IF NOT EXISTS idx_sections_disabled ON sections(disabled);
             CREATE INDEX IF NOT EXISTS idx_sections_superseded ON sections(superseded_by);",
        )?;
        for ddl in &index_ddl {
            tx.execute_batch(ddl)?;
        }
        tx.commit()?;
        Self::ensure_visit_count_denormalisation(conn)?;
        Self::ensure_section_summary_denormalisation(conn)?;
        let violations: i64 =
            conn.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })?;
        if violations > 0 {
            log::warn!(
                "veloqrs: [Schema] {} foreign key rows dangling after the sections rebuild",
                violations
            );
        }
        Ok(())
    }

    /// Add the `section_geometry` provenance triple. Keyed on column presence,
    /// because 017 creates the table only when absent and so cannot reach one a
    /// database already carries. Nullable throughout: a corridor-era version is
    /// an averaged line belonging to no single activity.
    fn ensure_section_geometry_provenance(conn: &Connection) -> SqlResult<()> {
        let table_exists = conn
            .prepare("SELECT section_id FROM section_geometry LIMIT 0")
            .is_ok();
        // Probes the last column added, inside one transaction, so a torn run
        // leaves nothing and the next open retries.
        if table_exists
            && conn
                .prepare("SELECT rep_end_index FROM section_geometry LIMIT 0")
                .is_err()
        {
            conn.execute_batch(
                "BEGIN;
                 ALTER TABLE section_geometry ADD COLUMN rep_activity_id TEXT;
                 ALTER TABLE section_geometry ADD COLUMN rep_start_index INTEGER;
                 ALTER TABLE section_geometry ADD COLUMN rep_end_index INTEGER;
                 COMMIT;",
            )?;
        }
        // Separately probed: a database that took the triple from an earlier
        // build has the columns above and not this one.
        if table_exists
            && conn
                .prepare("SELECT source FROM section_geometry LIMIT 0")
                .is_err()
        {
            conn.execute(
                "ALTER TABLE section_geometry ADD COLUMN source TEXT
                 CHECK(source IS NULL OR source IN ('exact', 'consensus', 'orphaned'))",
                [],
            )?;
        }
        // The count of the stream a version was sliced from, checked before a
        // re-slice. Backfilled from the track while it is still stored; a
        // version whose stream is gone stays NULL, which reads as unverifiable.
        if table_exists
            && conn
                .prepare("SELECT point_count FROM section_geometry LIMIT 0")
                .is_err()
        {
            conn.execute_batch(
                "BEGIN;
                 ALTER TABLE section_geometry ADD COLUMN point_count INTEGER;
                 UPDATE section_geometry
                 SET point_count = (SELECT point_count FROM gps_tracks
                                    WHERE activity_id = section_geometry.rep_activity_id)
                 WHERE rep_activity_id IS NOT NULL;
                 COMMIT;",
            )?;
        }
        Ok(())
    }

    /// Add the live row's provenance triple. `section_geometry` carries one per
    /// stored version; these carry it for the geometry a section holds now, so a
    /// read can re-slice the stored stream instead of decoding the cached blob.
    fn ensure_sections_geometry_provenance(conn: &Connection) -> SqlResult<()> {
        // Probes the last column added, inside one transaction, so a torn run
        // leaves nothing and the next open retries.
        if conn
            .prepare("SELECT geometry_source FROM sections LIMIT 0")
            .is_err()
        {
            conn.execute_batch(
                "BEGIN;
                 ALTER TABLE sections ADD COLUMN rep_start_index INTEGER;
                 ALTER TABLE sections ADD COLUMN rep_end_index INTEGER;
                 ALTER TABLE sections ADD COLUMN geometry_source TEXT
                     CHECK(geometry_source IS NULL
                           OR geometry_source IN ('exact', 'consensus', 'orphaned'));
                 COMMIT;",
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "tests/old_library.rs"]
pub(crate) mod old_library;

#[cfg(test)]
#[path = "tests/schema.rs"]
mod tests;
