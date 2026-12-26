-- The change feed serves linked browsers, so it is open only while one is
-- linked. `link_clock.linked` is set when the first browser is linked and
-- cleared, with every mark, when the last one goes; the feed triggers write
-- nothing while it is clear, and leave a mark already at the next revision
-- as it is. A library with a browser linked keeps its epoch and its marks; one
-- with none drops the marks nothing will read. Every feed trigger is made
-- again with the new body. The text below is written by
-- `link_feed::gate_migration_sql`.

ALTER TABLE link_clock ADD COLUMN linked INTEGER NOT NULL DEFAULT 0;

UPDATE link_clock SET linked = EXISTS (SELECT 1 FROM linked_devices);

DELETE FROM link_marks WHERE NOT (SELECT linked FROM link_clock);

DROP TRIGGER IF EXISTS link_feed_activity_climb_bests_ai;
DROP TRIGGER IF EXISTS link_feed_activity_climb_bests_au;
DROP TRIGGER IF EXISTS link_feed_activity_climb_bests_ad;
DROP TRIGGER IF EXISTS link_feed_activities_ai;
DROP TRIGGER IF EXISTS link_feed_activities_au;
DROP TRIGGER IF EXISTS link_feed_activities_ad;
DROP TRIGGER IF EXISTS link_feed_activity_bodies_ai;
DROP TRIGGER IF EXISTS link_feed_activity_bodies_au;
DROP TRIGGER IF EXISTS link_feed_activity_bodies_ad;
DROP TRIGGER IF EXISTS link_feed_activity_heatmap_ai;
DROP TRIGGER IF EXISTS link_feed_activity_heatmap_au;
DROP TRIGGER IF EXISTS link_feed_activity_heatmap_ad;
DROP TRIGGER IF EXISTS link_feed_activity_indicators_ai;
DROP TRIGGER IF EXISTS link_feed_activity_indicators_au;
DROP TRIGGER IF EXISTS link_feed_activity_indicators_ad;
DROP TRIGGER IF EXISTS link_feed_activity_matches_ai;
DROP TRIGGER IF EXISTS link_feed_activity_matches_au;
DROP TRIGGER IF EXISTS link_feed_activity_matches_ad;
DROP TRIGGER IF EXISTS link_feed_activity_metrics_ai;
DROP TRIGGER IF EXISTS link_feed_activity_metrics_au;
DROP TRIGGER IF EXISTS link_feed_activity_metrics_ad;
DROP TRIGGER IF EXISTS link_feed_activity_streams_ai;
DROP TRIGGER IF EXISTS link_feed_activity_streams_au;
DROP TRIGGER IF EXISTS link_feed_activity_streams_ad;
DROP TRIGGER IF EXISTS link_feed_activity_new_ground_ai;
DROP TRIGGER IF EXISTS link_feed_activity_new_ground_au;
DROP TRIGGER IF EXISTS link_feed_activity_new_ground_ad;
DROP TRIGGER IF EXISTS link_feed_athlete_profile_ai;
DROP TRIGGER IF EXISTS link_feed_athlete_profile_au;
DROP TRIGGER IF EXISTS link_feed_athlete_profile_ad;
DROP TRIGGER IF EXISTS link_feed_calendar_event_bodies_ai;
DROP TRIGGER IF EXISTS link_feed_calendar_event_bodies_au;
DROP TRIGGER IF EXISTS link_feed_calendar_event_bodies_ad;
DROP TRIGGER IF EXISTS link_feed_activity_curves_ai;
DROP TRIGGER IF EXISTS link_feed_activity_curves_au;
DROP TRIGGER IF EXISTS link_feed_activity_curves_ad;
DROP TRIGGER IF EXISTS link_feed_curve_bodies_ai;
DROP TRIGGER IF EXISTS link_feed_curve_bodies_au;
DROP TRIGGER IF EXISTS link_feed_curve_bodies_ad;
DROP TRIGGER IF EXISTS link_feed_exercise_sets_ai;
DROP TRIGGER IF EXISTS link_feed_exercise_sets_au;
DROP TRIGGER IF EXISTS link_feed_exercise_sets_ad;
DROP TRIGGER IF EXISTS link_feed_ride_originals_ai;
DROP TRIGGER IF EXISTS link_feed_ride_originals_au;
DROP TRIGGER IF EXISTS link_feed_ride_originals_ad;
DROP TRIGGER IF EXISTS link_feed_exercise_usage_ai;
DROP TRIGGER IF EXISTS link_feed_exercise_usage_au;
DROP TRIGGER IF EXISTS link_feed_exercise_usage_ad;
DROP TRIGGER IF EXISTS link_feed_strength_signatures_ai;
DROP TRIGGER IF EXISTS link_feed_strength_signatures_au;
DROP TRIGGER IF EXISTS link_feed_strength_signatures_ad;
DROP TRIGGER IF EXISTS link_feed_exercise_followers_ai;
DROP TRIGGER IF EXISTS link_feed_exercise_followers_au;
DROP TRIGGER IF EXISTS link_feed_exercise_followers_ad;
DROP TRIGGER IF EXISTS link_feed_swim_lengths_ai;
DROP TRIGGER IF EXISTS link_feed_swim_lengths_au;
DROP TRIGGER IF EXISTS link_feed_swim_lengths_ad;
DROP TRIGGER IF EXISTS link_feed_pool_swims_ai;
DROP TRIGGER IF EXISTS link_feed_pool_swims_au;
DROP TRIGGER IF EXISTS link_feed_pool_swims_ad;
DROP TRIGGER IF EXISTS link_feed_eftp_changes_ai;
DROP TRIGGER IF EXISTS link_feed_eftp_changes_au;
DROP TRIGGER IF EXISTS link_feed_eftp_changes_ad;
DROP TRIGGER IF EXISTS link_feed_gps_tracks_ai;
DROP TRIGGER IF EXISTS link_feed_gps_tracks_au;
DROP TRIGGER IF EXISTS link_feed_gps_tracks_ad;
DROP TRIGGER IF EXISTS link_feed_interval_bodies_ai;
DROP TRIGGER IF EXISTS link_feed_interval_bodies_au;
DROP TRIGGER IF EXISTS link_feed_interval_bodies_ad;
DROP TRIGGER IF EXISTS link_feed_pace_history_ai;
DROP TRIGGER IF EXISTS link_feed_pace_history_au;
DROP TRIGGER IF EXISTS link_feed_pace_history_ad;
DROP TRIGGER IF EXISTS link_feed_retired_ground_lines_ai;
DROP TRIGGER IF EXISTS link_feed_retired_ground_lines_au;
DROP TRIGGER IF EXISTS link_feed_retired_ground_lines_ad;
DROP TRIGGER IF EXISTS link_feed_retired_ground_pairs_ai;
DROP TRIGGER IF EXISTS link_feed_retired_ground_pairs_au;
DROP TRIGGER IF EXISTS link_feed_retired_ground_pairs_ad;
DROP TRIGGER IF EXISTS link_feed_route_groups_ai;
DROP TRIGGER IF EXISTS link_feed_route_groups_au;
DROP TRIGGER IF EXISTS link_feed_route_groups_ad;
DROP TRIGGER IF EXISTS link_feed_route_line_layer_ai;
DROP TRIGGER IF EXISTS link_feed_route_line_layer_au;
DROP TRIGGER IF EXISTS link_feed_route_line_layer_ad;
DROP TRIGGER IF EXISTS link_feed_recordings_ai;
DROP TRIGGER IF EXISTS link_feed_recordings_au;
DROP TRIGGER IF EXISTS link_feed_recordings_ad;
DROP TRIGGER IF EXISTS link_feed_ride_uploads_ai;
DROP TRIGGER IF EXISTS link_feed_ride_uploads_au;
DROP TRIGGER IF EXISTS link_feed_ride_uploads_ad;
DROP TRIGGER IF EXISTS link_feed_heatmap_hidden_activities_ai;
DROP TRIGGER IF EXISTS link_feed_heatmap_hidden_activities_au;
DROP TRIGGER IF EXISTS link_feed_heatmap_hidden_activities_ad;
DROP TRIGGER IF EXISTS link_feed_activity_history_ai;
DROP TRIGGER IF EXISTS link_feed_activity_history_au;
DROP TRIGGER IF EXISTS link_feed_activity_history_ad;
DROP TRIGGER IF EXISTS link_feed_activity_edits_ai;
DROP TRIGGER IF EXISTS link_feed_activity_edits_au;
DROP TRIGGER IF EXISTS link_feed_activity_edits_ad;
DROP TRIGGER IF EXISTS link_feed_activity_labels_ai;
DROP TRIGGER IF EXISTS link_feed_activity_labels_au;
DROP TRIGGER IF EXISTS link_feed_activity_labels_ad;
DROP TRIGGER IF EXISTS link_feed_athlete_thresholds_ai;
DROP TRIGGER IF EXISTS link_feed_athlete_thresholds_au;
DROP TRIGGER IF EXISTS link_feed_athlete_thresholds_ad;
DROP TRIGGER IF EXISTS link_feed_profile_values_ai;
DROP TRIGGER IF EXISTS link_feed_profile_values_au;
DROP TRIGGER IF EXISTS link_feed_profile_values_ad;
DROP TRIGGER IF EXISTS link_feed_zone_settings_ai;
DROP TRIGGER IF EXISTS link_feed_zone_settings_au;
DROP TRIGGER IF EXISTS link_feed_zone_settings_ad;
DROP TRIGGER IF EXISTS link_feed_saved_views_ai;
DROP TRIGGER IF EXISTS link_feed_saved_views_au;
DROP TRIGGER IF EXISTS link_feed_saved_views_ad;
DROP TRIGGER IF EXISTS link_feed_week_plan_lines_ai;
DROP TRIGGER IF EXISTS link_feed_week_plan_lines_au;
DROP TRIGGER IF EXISTS link_feed_week_plan_lines_ad;
DROP TRIGGER IF EXISTS link_feed_plan_workouts_ai;
DROP TRIGGER IF EXISTS link_feed_plan_workouts_au;
DROP TRIGGER IF EXISTS link_feed_plan_workouts_ad;
DROP TRIGGER IF EXISTS link_feed_plan_pairs_ai;
DROP TRIGGER IF EXISTS link_feed_plan_pairs_au;
DROP TRIGGER IF EXISTS link_feed_plan_pairs_ad;
DROP TRIGGER IF EXISTS link_feed_exercise_set_corrections_ai;
DROP TRIGGER IF EXISTS link_feed_exercise_set_corrections_au;
DROP TRIGGER IF EXISTS link_feed_exercise_set_corrections_ad;
DROP TRIGGER IF EXISTS link_feed_route_names_ai;
DROP TRIGGER IF EXISTS link_feed_route_names_au;
DROP TRIGGER IF EXISTS link_feed_route_names_ad;
DROP TRIGGER IF EXISTS link_feed_route_numbers_ai;
DROP TRIGGER IF EXISTS link_feed_route_numbers_au;
DROP TRIGGER IF EXISTS link_feed_route_numbers_ad;
DROP TRIGGER IF EXISTS link_feed_route_history_ai;
DROP TRIGGER IF EXISTS link_feed_route_history_au;
DROP TRIGGER IF EXISTS link_feed_route_history_ad;
DROP TRIGGER IF EXISTS link_feed_section_activities_ai;
DROP TRIGGER IF EXISTS link_feed_section_activities_au;
DROP TRIGGER IF EXISTS link_feed_section_activities_ad;
DROP TRIGGER IF EXISTS link_feed_section_geometry_ai;
DROP TRIGGER IF EXISTS link_feed_section_geometry_au;
DROP TRIGGER IF EXISTS link_feed_section_geometry_ad;
DROP TRIGGER IF EXISTS link_feed_section_forced_matches_ai;
DROP TRIGGER IF EXISTS link_feed_section_forced_matches_au;
DROP TRIGGER IF EXISTS link_feed_section_forced_matches_ad;
DROP TRIGGER IF EXISTS link_feed_section_history_ai;
DROP TRIGGER IF EXISTS link_feed_section_history_au;
DROP TRIGGER IF EXISTS link_feed_section_history_ad;
DROP TRIGGER IF EXISTS link_feed_section_intents_ai;
DROP TRIGGER IF EXISTS link_feed_section_intents_au;
DROP TRIGGER IF EXISTS link_feed_section_intents_ad;
DROP TRIGGER IF EXISTS link_feed_section_rank_inputs_ai;
DROP TRIGGER IF EXISTS link_feed_section_rank_inputs_au;
DROP TRIGGER IF EXISTS link_feed_section_rank_inputs_ad;
DROP TRIGGER IF EXISTS link_feed_section_numbers_ai;
DROP TRIGGER IF EXISTS link_feed_section_numbers_au;
DROP TRIGGER IF EXISTS link_feed_section_numbers_ad;
DROP TRIGGER IF EXISTS link_feed_section_pins_ai;
DROP TRIGGER IF EXISTS link_feed_section_pins_au;
DROP TRIGGER IF EXISTS link_feed_section_pins_ad;
DROP TRIGGER IF EXISTS link_feed_strength_sessions_ai;
DROP TRIGGER IF EXISTS link_feed_strength_sessions_au;
DROP TRIGGER IF EXISTS link_feed_strength_sessions_ad;
DROP TRIGGER IF EXISTS link_feed_strength_session_exercises_ai;
DROP TRIGGER IF EXISTS link_feed_strength_session_exercises_au;
DROP TRIGGER IF EXISTS link_feed_strength_session_exercises_ad;
DROP TRIGGER IF EXISTS link_feed_strength_session_sets_ai;
DROP TRIGGER IF EXISTS link_feed_strength_session_sets_au;
DROP TRIGGER IF EXISTS link_feed_strength_session_sets_ad;
DROP TRIGGER IF EXISTS link_feed_strength_session_groups_ai;
DROP TRIGGER IF EXISTS link_feed_strength_session_groups_au;
DROP TRIGGER IF EXISTS link_feed_strength_session_groups_ad;
DROP TRIGGER IF EXISTS link_feed_strength_session_rests_ai;
DROP TRIGGER IF EXISTS link_feed_strength_session_rests_au;
DROP TRIGGER IF EXISTS link_feed_strength_session_rests_ad;
DROP TRIGGER IF EXISTS link_feed_strength_session_heart_rate_ai;
DROP TRIGGER IF EXISTS link_feed_strength_session_heart_rate_au;
DROP TRIGGER IF EXISTS link_feed_strength_session_heart_rate_ad;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_bars_ai;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_bars_au;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_bars_ad;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_plates_ai;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_plates_au;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_plates_ad;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_fixed_ai;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_fixed_au;
DROP TRIGGER IF EXISTS link_feed_strength_equipment_fixed_ad;
DROP TRIGGER IF EXISTS link_feed_sections_ai;
DROP TRIGGER IF EXISTS link_feed_sections_au;
DROP TRIGGER IF EXISTS link_feed_sections_ad;
DROP TRIGGER IF EXISTS link_feed_settings_ai;
DROP TRIGGER IF EXISTS link_feed_settings_au;
DROP TRIGGER IF EXISTS link_feed_settings_ad;
DROP TRIGGER IF EXISTS link_feed_activity_lines_ai;
DROP TRIGGER IF EXISTS link_feed_activity_lines_au;
DROP TRIGGER IF EXISTS link_feed_activity_lines_ad;
DROP TRIGGER IF EXISTS link_feed_sport_settings_ai;
DROP TRIGGER IF EXISTS link_feed_sport_settings_au;
DROP TRIGGER IF EXISTS link_feed_sport_settings_ad;
DROP TRIGGER IF EXISTS link_feed_stream_bodies_ai;
DROP TRIGGER IF EXISTS link_feed_stream_bodies_au;
DROP TRIGGER IF EXISTS link_feed_stream_bodies_ad;
DROP TRIGGER IF EXISTS link_feed_time_streams_ai;
DROP TRIGGER IF EXISTS link_feed_time_streams_au;
DROP TRIGGER IF EXISTS link_feed_time_streams_ad;
DROP TRIGGER IF EXISTS link_feed_wellness_ai;
DROP TRIGGER IF EXISTS link_feed_wellness_au;
DROP TRIGGER IF EXISTS link_feed_wellness_ad;
DROP TRIGGER IF EXISTS link_feed_linked_devices_ai;
DROP TRIGGER IF EXISTS link_feed_linked_devices_ad;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_climb_bests_ai AFTER INSERT ON activity_climb_bests
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_climb_bests_au AFTER UPDATE ON activity_climb_bests
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_climb_bests_ad AFTER DELETE ON activity_climb_bests
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activities_ai AFTER INSERT ON activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 0, gone_at = NULL
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activities_au AFTER UPDATE ON activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 0, gone_at = NULL
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.id AS TEXT), revision + 1, 1, CAST(strftime('%s', 'now') AS INTEGER)
    FROM link_clock WHERE OLD.id IS NOT NULL AND OLD.id IS NOT NEW.id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 1, gone_at = excluded.gone_at
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activities_ad AFTER DELETE ON activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.id AS TEXT), revision + 1, 1, CAST(strftime('%s', 'now') AS INTEGER)
    FROM link_clock WHERE OLD.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 1, gone_at = excluded.gone_at
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_bodies_ai AFTER INSERT ON activity_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_bodies_au AFTER UPDATE ON activity_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_bodies_ad AFTER DELETE ON activity_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_heatmap_ai AFTER INSERT ON activity_heatmap
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_heatmap_au AFTER UPDATE ON activity_heatmap
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_heatmap_ad AFTER DELETE ON activity_heatmap
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_indicators_ai AFTER INSERT ON activity_indicators
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_indicators_au AFTER UPDATE ON activity_indicators
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_indicators_ad AFTER DELETE ON activity_indicators
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_matches_ai AFTER INSERT ON activity_matches
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_matches_au AFTER UPDATE ON activity_matches
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL AND OLD.route_id IS NOT NEW.route_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_matches_ad AFTER DELETE ON activity_matches
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_metrics_ai AFTER INSERT ON activity_metrics
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_metrics_au AFTER UPDATE ON activity_metrics
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_metrics_ad AFTER DELETE ON activity_metrics
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_streams_ai AFTER INSERT ON activity_streams
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_streams_au AFTER UPDATE ON activity_streams
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_streams_ad AFTER DELETE ON activity_streams
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_new_ground_ai AFTER INSERT ON activity_new_ground
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_new_ground_au AFTER UPDATE ON activity_new_ground
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_new_ground_ad AFTER DELETE ON activity_new_ground
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_profile_ai AFTER INSERT ON athlete_profile
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_profile_au AFTER UPDATE ON athlete_profile
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_profile_ad AFTER DELETE ON athlete_profile
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_calendar_event_bodies_ai AFTER INSERT ON calendar_event_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'calendar', CAST(NEW.event_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.event_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_calendar_event_bodies_au AFTER UPDATE ON calendar_event_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'calendar', CAST(NEW.event_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.event_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'calendar', CAST(OLD.event_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.event_id IS NOT NULL AND OLD.event_id IS NOT NEW.event_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_calendar_event_bodies_ad AFTER DELETE ON calendar_event_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'calendar', CAST(OLD.event_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.event_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_curves_ai AFTER INSERT ON activity_curves
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_curves_au AFTER UPDATE ON activity_curves
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_curves_ad AFTER DELETE ON activity_curves
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_curve_bodies_ai AFTER INSERT ON curve_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_curve_bodies_au AFTER UPDATE ON curve_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_curve_bodies_ad AFTER DELETE ON curve_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_sets_ai AFTER INSERT ON exercise_sets
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'strength', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_sets_au AFTER UPDATE ON exercise_sets
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'strength', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'strength', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_sets_ad AFTER DELETE ON exercise_sets
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'strength', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_originals_ai AFTER INSERT ON ride_originals
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_originals_au AFTER UPDATE ON ride_originals
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_originals_ad AFTER DELETE ON ride_originals
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_usage_ai AFTER INSERT ON exercise_usage
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_usage_au AFTER UPDATE ON exercise_usage
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_usage_ad AFTER DELETE ON exercise_usage
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_signatures_ai AFTER INSERT ON strength_signatures
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_signatures_au AFTER UPDATE ON strength_signatures
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_signatures_ad AFTER DELETE ON strength_signatures
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_followers_ai AFTER INSERT ON exercise_followers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_followers_au AFTER UPDATE ON exercise_followers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_followers_ad AFTER DELETE ON exercise_followers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_swim_lengths_ai AFTER INSERT ON swim_lengths
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_swim_lengths_au AFTER UPDATE ON swim_lengths
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_swim_lengths_ad AFTER DELETE ON swim_lengths
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_pool_swims_ai AFTER INSERT ON pool_swims
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_pool_swims_au AFTER UPDATE ON pool_swims
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_pool_swims_ad AFTER DELETE ON pool_swims
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_eftp_changes_ai AFTER INSERT ON eftp_changes
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'wellness', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_eftp_changes_au AFTER UPDATE ON eftp_changes
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'wellness', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_eftp_changes_ad AFTER DELETE ON eftp_changes
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'wellness', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_gps_tracks_ai AFTER INSERT ON gps_tracks
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_gps_tracks_au AFTER UPDATE ON gps_tracks
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_gps_tracks_ad AFTER DELETE ON gps_tracks
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_interval_bodies_ai AFTER INSERT ON interval_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_interval_bodies_au AFTER UPDATE ON interval_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_interval_bodies_ad AFTER DELETE ON interval_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_pace_history_ai AFTER INSERT ON pace_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_pace_history_au AFTER UPDATE ON pace_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_pace_history_ad AFTER DELETE ON pace_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_retired_ground_lines_ai AFTER INSERT ON retired_ground_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_retired_ground_lines_au AFTER UPDATE ON retired_ground_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_retired_ground_lines_ad AFTER DELETE ON retired_ground_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_retired_ground_pairs_ai AFTER INSERT ON retired_ground_pairs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_retired_ground_pairs_au AFTER UPDATE ON retired_ground_pairs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_retired_ground_pairs_ad AFTER DELETE ON retired_ground_pairs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_groups_ai AFTER INSERT ON route_groups
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 0, gone_at = NULL
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_groups_au AFTER UPDATE ON route_groups
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 0, gone_at = NULL
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.id AS TEXT), revision + 1, 1, CAST(strftime('%s', 'now') AS INTEGER)
    FROM link_clock WHERE OLD.id IS NOT NULL AND OLD.id IS NOT NEW.id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 1, gone_at = excluded.gone_at
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_groups_ad AFTER DELETE ON route_groups
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.id AS TEXT), revision + 1, 1, CAST(strftime('%s', 'now') AS INTEGER)
    FROM link_clock WHERE OLD.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 1, gone_at = excluded.gone_at
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_line_layer_ai AFTER INSERT ON route_line_layer
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_line_layer_au AFTER UPDATE ON route_line_layer
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_line_layer_ad AFTER DELETE ON route_line_layer
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_recordings_ai AFTER INSERT ON recordings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_recordings_au AFTER UPDATE ON recordings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_recordings_ad AFTER DELETE ON recordings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_uploads_ai AFTER INSERT ON ride_uploads
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_uploads_au AFTER UPDATE ON ride_uploads
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_uploads_ad AFTER DELETE ON ride_uploads
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_heatmap_hidden_activities_ai AFTER INSERT ON heatmap_hidden_activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_heatmap_hidden_activities_au AFTER UPDATE ON heatmap_hidden_activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_heatmap_hidden_activities_ad AFTER DELETE ON heatmap_hidden_activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_history_ai AFTER INSERT ON activity_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_history_au AFTER UPDATE ON activity_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_history_ad AFTER DELETE ON activity_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_edits_ai AFTER INSERT ON activity_edits
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_edits_au AFTER UPDATE ON activity_edits
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_edits_ad AFTER DELETE ON activity_edits
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_labels_ai AFTER INSERT ON activity_labels
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_labels_au AFTER UPDATE ON activity_labels
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_labels_ad AFTER DELETE ON activity_labels
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_thresholds_ai AFTER INSERT ON athlete_thresholds
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_thresholds_au AFTER UPDATE ON athlete_thresholds
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_athlete_thresholds_ad AFTER DELETE ON athlete_thresholds
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_profile_values_ai AFTER INSERT ON profile_values
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_profile_values_au AFTER UPDATE ON profile_values
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_profile_values_ad AFTER DELETE ON profile_values
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_zone_settings_ai AFTER INSERT ON zone_settings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_zone_settings_au AFTER UPDATE ON zone_settings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_zone_settings_ad AFTER DELETE ON zone_settings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_saved_views_ai AFTER INSERT ON saved_views
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_saved_views_au AFTER UPDATE ON saved_views
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_saved_views_ad AFTER DELETE ON saved_views
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_week_plan_lines_ai AFTER INSERT ON week_plan_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_week_plan_lines_au AFTER UPDATE ON week_plan_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_week_plan_lines_ad AFTER DELETE ON week_plan_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_workouts_ai AFTER INSERT ON plan_workouts
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_workouts_au AFTER UPDATE ON plan_workouts
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_workouts_ad AFTER DELETE ON plan_workouts
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_pairs_ai AFTER INSERT ON plan_pairs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_pairs_au AFTER UPDATE ON plan_pairs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_pairs_ad AFTER DELETE ON plan_pairs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_set_corrections_ai AFTER INSERT ON exercise_set_corrections
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'strength', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_set_corrections_au AFTER UPDATE ON exercise_set_corrections
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'strength', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'strength', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_exercise_set_corrections_ad AFTER DELETE ON exercise_set_corrections
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'strength', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_names_ai AFTER INSERT ON route_names
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_names_au AFTER UPDATE ON route_names
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL AND OLD.route_id IS NOT NEW.route_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_names_ad AFTER DELETE ON route_names
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_numbers_ai AFTER INSERT ON route_numbers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_numbers_au AFTER UPDATE ON route_numbers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL AND OLD.route_id IS NOT NEW.route_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_numbers_ad AFTER DELETE ON route_numbers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_history_ai AFTER INSERT ON route_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_history_au AFTER UPDATE ON route_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL AND OLD.route_id IS NOT NEW.route_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_history_ad AFTER DELETE ON route_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_activities_ai AFTER INSERT ON section_activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_activities_au AFTER UPDATE ON section_activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_activities_ad AFTER DELETE ON section_activities
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_geometry_ai AFTER INSERT ON section_geometry
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_geometry_au AFTER UPDATE ON section_geometry
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_geometry_ad AFTER DELETE ON section_geometry
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_forced_matches_ai AFTER INSERT ON section_forced_matches
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_forced_matches_au AFTER UPDATE ON section_forced_matches
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_forced_matches_ad AFTER DELETE ON section_forced_matches
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_history_ai AFTER INSERT ON section_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_history_au AFTER UPDATE ON section_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_history_ad AFTER DELETE ON section_history
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_intents_ai AFTER INSERT ON section_intents
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_intents_au AFTER UPDATE ON section_intents
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_intents_ad AFTER DELETE ON section_intents
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_rank_inputs_ai AFTER INSERT ON section_rank_inputs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_rank_inputs_au AFTER UPDATE ON section_rank_inputs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_rank_inputs_ad AFTER DELETE ON section_rank_inputs
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_numbers_ai AFTER INSERT ON section_numbers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_numbers_au AFTER UPDATE ON section_numbers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_numbers_ad AFTER DELETE ON section_numbers
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_pins_ai AFTER INSERT ON section_pins
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_pins_au AFTER UPDATE ON section_pins
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_pins_ad AFTER DELETE ON section_pins
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_sessions_ai AFTER INSERT ON strength_sessions
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_sessions_au AFTER UPDATE ON strength_sessions
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_sessions_ad AFTER DELETE ON strength_sessions
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_exercises_ai AFTER INSERT ON strength_session_exercises
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_exercises_au AFTER UPDATE ON strength_session_exercises
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_exercises_ad AFTER DELETE ON strength_session_exercises
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_sets_ai AFTER INSERT ON strength_session_sets
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_sets_au AFTER UPDATE ON strength_session_sets
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_sets_ad AFTER DELETE ON strength_session_sets
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_groups_ai AFTER INSERT ON strength_session_groups
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_groups_au AFTER UPDATE ON strength_session_groups
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_groups_ad AFTER DELETE ON strength_session_groups
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_rests_ai AFTER INSERT ON strength_session_rests
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_rests_au AFTER UPDATE ON strength_session_rests
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_rests_ad AFTER DELETE ON strength_session_rests
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_heart_rate_ai AFTER INSERT ON strength_session_heart_rate
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_heart_rate_au AFTER UPDATE ON strength_session_heart_rate
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_session_heart_rate_ad AFTER DELETE ON strength_session_heart_rate
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_bars_ai AFTER INSERT ON strength_equipment_bars
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_bars_au AFTER UPDATE ON strength_equipment_bars
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_bars_ad AFTER DELETE ON strength_equipment_bars
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_plates_ai AFTER INSERT ON strength_equipment_plates
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_plates_au AFTER UPDATE ON strength_equipment_plates
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_plates_ad AFTER DELETE ON strength_equipment_plates
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_fixed_ai AFTER INSERT ON strength_equipment_fixed
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_fixed_au AFTER UPDATE ON strength_equipment_fixed
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_fixed_ad AFTER DELETE ON strength_equipment_fixed
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_sections_ai AFTER INSERT ON sections
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 0, gone_at = NULL
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_sections_au AFTER UPDATE ON sections
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 0, gone_at = NULL
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.id AS TEXT), revision + 1, 1, CAST(strftime('%s', 'now') AS INTEGER)
    FROM link_clock WHERE OLD.id IS NOT NULL AND OLD.id IS NOT NEW.id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 1, gone_at = excluded.gone_at
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_sections_ad AFTER DELETE ON sections
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.id AS TEXT), revision + 1, 1, CAST(strftime('%s', 'now') AS INTEGER)
    FROM link_clock WHERE OLD.id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision, gone = 1, gone_at = excluded.gone_at
    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_settings_ai AFTER INSERT ON settings
WHEN NEW.key <> '__best_efforts_judgement_owed' AND (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_settings_au AFTER UPDATE ON settings
WHEN (NEW.key <> '__best_efforts_judgement_owed' OR OLD.key <> '__best_efforts_judgement_owed') AND (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_settings_ad AFTER DELETE ON settings
WHEN OLD.key <> '__best_efforts_judgement_owed' AND (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_lines_ai AFTER INSERT ON activity_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_lines_au AFTER UPDATE ON activity_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_lines_ad AFTER DELETE ON activity_lines
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_sport_settings_ai AFTER INSERT ON sport_settings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_sport_settings_au AFTER UPDATE ON sport_settings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_sport_settings_ad AFTER DELETE ON sport_settings
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_stream_bodies_ai AFTER INSERT ON stream_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_stream_bodies_au AFTER UPDATE ON stream_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_stream_bodies_ad AFTER DELETE ON stream_bodies
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_time_streams_ai AFTER INSERT ON time_streams
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_time_streams_au AFTER UPDATE ON time_streams
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_time_streams_ad AFTER DELETE ON time_streams
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_wellness_ai AFTER INSERT ON wellness
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'wellness', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'wellness', CAST(NEW.date AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.date IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_wellness_au AFTER UPDATE ON wellness
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'wellness', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'wellness', CAST(NEW.date AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.date IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'wellness', CAST(OLD.date AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.date IS NOT NULL AND OLD.date IS NOT NEW.date
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_wellness_ad AFTER DELETE ON wellness
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'wellness', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'wellness', CAST(OLD.date AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.date IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_linked_devices_ai AFTER INSERT ON linked_devices
WHEN NOT (SELECT linked FROM link_clock)
BEGIN
    UPDATE link_clock SET linked = 1, epoch = lower(hex(randomblob(16)));
END;

CREATE TRIGGER IF NOT EXISTS link_feed_linked_devices_ad AFTER DELETE ON linked_devices
WHEN NOT EXISTS (SELECT 1 FROM linked_devices)
BEGIN
    UPDATE link_clock SET linked = 0;
    DELETE FROM link_marks;
END;
