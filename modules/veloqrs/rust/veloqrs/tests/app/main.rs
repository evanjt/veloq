use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

fn serial_state() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|error| error.into_inner())
}

#[path = "../fixture_support/mod.rs"]
#[allow(dead_code)]
mod fixture_support;

#[path = "../migration_support/mod.rs"]
mod migration_support;

mod attempt_store;

mod basemap_preseed;

mod basemap_tile_store;

mod census_fetch_marks_survive;

mod sealed_released_archives;

mod track_refusal;

mod track_fetch_failures;

mod clone_preserves_lap_time;
mod detection_rules;

mod custom_section_provenance;

mod efficiency_trend_direction;

mod efficiency_trend_signal;

mod elevation_ingest;

mod elevation_resume_ladder;

mod elevation_state;

mod encounters;

mod every_table_declares_an_owner;

mod export_privacy_preview;

mod external_write_reload;

mod fit_strength_candidates;

mod gps_fetch_candidates;

mod indicators;

mod insights_summary_fanout;

mod lap_time_backfill_scope;

mod lazy_statics_are_std;

mod library_coverage;

mod match_percentage_persistence;

mod match_strictness_invalidates;

mod match_strictness_persistence;

mod merge_sections;

mod mint_avoids_pins_and_archive;

mod notification_templates;

mod per_lap_exclude;

mod pinned_section_support_floor;

mod polyline_json_nullable;

mod ranked_sections_complete_traversals;

mod ranked_sections_one_read;

mod restore_summaries;

mod route_attempt_standing;

mod route_name_sport_prefix;

mod routes_screen_empty_reason;

mod routes_screen_query;

mod set_route_representative;

mod stale_pr_candidates;

mod stream_alignment;

mod strength_fit_parser;

mod superseded_lookup_is_one_call;

mod thread_names;

mod preview_centres;

mod tied_row_ordering;

mod transport_pool_sharing;

mod visit_count_invariant;

mod basemap_cold_miss;

mod basemap_composite;

mod basemap_geo_answer;

mod basemap_not_found;

mod basemap_source_allowlist;

mod basemap_tilejson;

mod catalogue_provenance;

mod routes_status_data;

mod screen_bundles;
