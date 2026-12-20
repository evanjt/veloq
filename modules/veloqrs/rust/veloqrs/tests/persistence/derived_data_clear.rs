//! Clear cache empties what the engine can re-derive and keeps what the
//! athlete made. The catalogue side is the detection wipe's own predicate,
//! the activity side is the retention delete's reference exclusion, so a
//! hand-cut, trimmed or disabled section and the stream its geometry is cut
//! from survive by construction.
//!
//! Run: `cargo test --test persistence -p veloqrs -- derived_data_clear::`

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::persistence::codec;
use veloqrs::sections::CreateSectionParams;
use veloqrs::{ActivityMetrics, PersistentEngine};

fn track() -> Vec<GpsPoint> {
    (0..60)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0001,
            longitude: 7.0,
            elevation: None,
        })
        .collect()
}

fn count(db: &Connection, sql: &str) -> i64 {
    db.query_row(sql, [], |row| row.get(0))
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

fn insert_section(db: &Connection, id: &str, kind: &str, trimmed: bool, disabled: bool) {
    let line = codec::serialize_track_points(&track()[0..12]);
    db.execute(
        "INSERT INTO sections
                 (id, section_type, name, sport_type, polyline_json, original_polyline_json,
                  polyline_blob, distance_meters, representative_activity_id, rep_start_index,
                  rep_end_index, geometry_source, created_at, is_user_defined, disabled,
                  bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES (?1, ?2, ?1, 'Ride', NULL, ?3, ?4, 1200.0, 'rep', 0, 12, 'exact',
                     '2026-01-01T00:00:00Z', ?5, ?6, 46.0, 46.1, 7.0, 7.1)",
        rusqlite::params![
            id,
            kind,
            trimmed.then_some("[]"),
            line,
            i32::from(kind == "custom"),
            i32::from(disabled),
        ],
    )
    .expect("insert section");
    db.execute(
        "INSERT INTO section_activities (section_id, activity_id, start_index, end_index)
             VALUES (?, 'plain', 0, 12)",
        [id],
    )
    .expect("insert member");
}

fn open(path: &Path) -> PersistentEngine {
    PersistentEngine::new(path.to_str().unwrap()).expect("engine")
}

/// Three activities, four sections and every derived cache filled, on disk
/// and ready to open.
///
/// `rep` carries the hand-cut section's geometry, `versioned` a pinned
/// geometry version, `plain` nothing but its own track. All three are older
/// than any sync range.
fn seed(dir: &TempDir) -> PathBuf {
    let path = dir.path().join("clear.db");
    let mut engine = open(&path);
    for id in ["rep", "versioned", "plain"] {
        engine
            .add_activity(id.into(), track(), "Ride".into())
            .expect("add activity");
        engine
            .update_activity_metadata(id, Some(1_600_000_000), None, None, None)
            .expect("metadata");
    }
    engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".into(),
            polyline: track()[0..30].to_vec(),
            distance_meters: 900.0,
            name: Some("Home climb".into()),
            source_activity_id: Some("rep".into()),
            start_index: Some(0),
            end_index: Some(29),
        })
        .expect("custom section");
    drop(engine);

    let db = Connection::open(&path).expect("raw open");
    db.execute(
        "UPDATE activities SET created_at = strftime('%s', 'now') - 400 * 86400",
        [],
    )
    .expect("age the activities");
    crate::fixture_support::hold_synced_rows_for_intervals(&db);
    insert_section(&db, "s_auto", "auto", false, false);
    insert_section(&db, "s_trimmed", "auto", true, false);
    insert_section(&db, "s_disabled", "auto", false, true);
    db.execute_batch(
            "INSERT INTO section_geometry
                 (section_id, version, blob, rep_activity_id, rep_start_index, rep_end_index, source)
             VALUES ('s_auto', 1, x'00', 'versioned', 0, 12, 'exact');
             INSERT INTO section_pins (section_id, version) VALUES ('s_auto', 1);
             INSERT INTO section_history (section_id, kind) VALUES ('s_auto', 'pinned');
             INSERT INTO section_intents (id, kind, polyline_json)
                 VALUES ('s_gone', 'deleted', '[]');
             INSERT INTO identity_state (key, blob) VALUES ('registry', x'00');
             INSERT INTO route_names (route_id, custom_name) VALUES ('r1', 'Loop');
             INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
                 VALUES ('r1', 'plain', 'plain', 'Ride');
             INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
                 VALUES ('r1', 'plain', 1.0, 'same');
             INSERT INTO overlap_cache (activity_a, activity_b, has_overlap, computed_at)
                 VALUES ('rep', 'plain', 1, 0);
             INSERT INTO processed_activities (activity_id) VALUES ('plain');
             INSERT INTO evidence_cache (id, config_digest, folded_ids, cache, updated_at)
                 VALUES (1, 'd', x'00', x'00', 0);",
        )
        .expect("fill the caches");
    path
}

#[test]
fn a_clear_takes_the_auto_sections_and_keeps_the_athletes_own() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    let db = Connection::open(&path).expect("raw open");

    let cleared = engine.clear_derived().expect("clear");

    assert_eq!(cleared.sections_removed, 1);
    let ids: Vec<String> = db
        .prepare("SELECT id FROM sections ORDER BY id")
        .and_then(|mut s| {
            s.query_map([], |r| r.get::<_, String>(0))
                .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .expect("ids");
    assert_eq!(
        ids.len(),
        3,
        "custom, trimmed and disabled survive: {ids:?}"
    );
    assert!(!ids.contains(&"s_auto".to_string()));
    assert!(ids.contains(&"s_trimmed".to_string()));
    assert!(ids.contains(&"s_disabled".to_string()));
    let summaries: Vec<String> = engine
        .get_section_summaries()
        .into_iter()
        .map(|s| s.id)
        .collect();
    assert!(
        !summaries.contains(&"s_auto".to_string()),
        "the in-memory catalogue still lists the auto section: {summaries:?}"
    );
    assert!(
        summaries.contains(&"s_trimmed".to_string()),
        "{summaries:?}"
    );
}

#[test]
fn a_clear_keeps_every_activity_a_section_references() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    let db = Connection::open(&path).expect("raw open");

    let cleared = engine.clear_derived().expect("clear");

    assert_eq!(cleared.activities_removed, 1);
    assert_eq!(cleared.activities_kept, 2);
    let mut kept = engine.get_activity_ids();
    kept.sort();
    assert_eq!(kept, vec!["rep".to_string(), "versioned".to_string()]);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM gps_tracks"), 2);
    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM gps_tracks WHERE activity_id = 'plain'"
        ),
        0,
        "the plain activity's track outlived it"
    );
    let members: Vec<(String, String)> = db
        .prepare("SELECT section_id, activity_id FROM section_activities ORDER BY 1, 2")
        .and_then(|mut s| {
            s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .expect("members");
    assert!(
        members.iter().all(|(_, a)| a != "plain"),
        "a spared section still names the removed activity: {members:?}"
    );
}

#[test]
fn a_clear_keeps_an_activity_named_by_a_dormant_record() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    let pending = serde_json::json!([{
        "table": "section_pins",
        "values": {"section_id": "foreign-id", "version": 7},
        "ground": {"rep_activity_id": "plain", "rep_start_index": 0,
            "rep_end_index": 12, "point_count": 60, "polyline_json": null}
    }]);
    engine
        .set_setting("__record_restore_pending", &pending.to_string())
        .unwrap();

    let first = engine.clear_derived().expect("first clear");
    let second = engine.clear_derived().expect("second clear");

    assert_eq!(first.activities_removed, 0);
    assert_eq!(first.activities_kept, 3);
    assert_eq!(second.activities_removed, 0);
    assert!(engine.get_activity_ids().contains(&"plain".to_string()));
}

#[test]
fn a_clear_refuses_unreadable_dormant_references_without_deleting_activities() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    engine
        .set_setting("__record_restore_pending", "unreadable")
        .unwrap();

    assert!(engine.clear_derived().is_err());
    assert_eq!(
        count(
            &Connection::open(&path).unwrap(),
            "SELECT COUNT(*) FROM activities"
        ),
        3
    );
}

#[test]
fn a_clear_leaves_the_record_tables_alone() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    let db = Connection::open(&path).expect("raw open");

    engine.clear_derived().expect("clear");

    for table in [
        "section_geometry",
        "section_pins",
        "section_history",
        "section_intents",
        "route_names",
    ] {
        assert_eq!(
            count(&db, &format!("SELECT COUNT(*) FROM {table}")),
            1,
            "{table} is the athlete's and was touched"
        );
    }
    // The clear writes the section registry again without the rides it
    // removed, beside the identity rows it leaves as they were.
    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM identity_state WHERE key = 'registry' AND blob = x'00'"
        ),
        1,
        "identity_state is the athlete's and was touched"
    );
    assert!(
        engine
            .section_ids_a_mint_must_avoid()
            .expect("ids")
            .contains("s_auto"),
        "the pinned id is still spoken for"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clear_empties_the_derived_caches() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    let db = Connection::open(&path).expect("raw open");

    engine.clear_derived().expect("clear");

    for table in [
        "route_groups",
        "activity_matches",
        "overlap_cache",
        "processed_activities",
        "evidence_cache",
    ] {
        assert_eq!(
            count(&db, &format!("SELECT COUNT(*) FROM {table} WHERE 1")),
            0,
            "{table} survived the clear"
        );
    }
    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM signatures WHERE activity_id = 'plain'"
        ),
        0,
        "the removed activity's signature survived"
    );
    let stats = engine.stats().unwrap();
    assert_eq!(stats.group_count, 0);
    assert!(stats.sections_dirty, "the next detect has to re-cut");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_clear_finds_nothing_and_does_not_fail() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    let db = Connection::open(&path).expect("raw open");

    engine.clear_derived().expect("first");
    let again = engine.clear_derived().expect("second");

    assert_eq!(count(&db, "SELECT COUNT(*) FROM activities"), 2);
    assert_eq!(again.sections_removed, 0);
    assert_eq!(again.activities_removed, 0);
    assert_eq!(again.activities_kept, 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_engine_clears_to_zero() {
    let dir = TempDir::new().unwrap();
    let mut engine = open(&dir.path().join("empty.db"));

    let cleared = engine.clear_derived().expect("clear");

    assert_eq!(cleared.sections_removed, 0);
    assert_eq!(cleared.activities_removed, 0);
    assert_eq!(cleared.activities_kept, 0);
}

/// Scenario: the athlete takes one attempt out of a route and one lap out of a
/// section they hand-trimmed, on an activity the clear keeps, then clears the
/// derived data.
///
/// Expected behaviour: both decisions stand. `persistence::tables` declares the
/// `excluded` column of `activity_matches` and `section_activities` as the
/// record part of two otherwise derived tables, and this is the path that
/// promises to keep what the athlete made.
#[test]
fn a_clear_keeps_the_attempts_and_laps_the_athlete_took_out() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let db = Connection::open(&path).expect("raw open");
    db.execute(
        "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
         VALUES ('r1', 'rep', 1.0, 'same', 1)",
        [],
    )
    .expect("exclude the attempt");
    db.execute(
        "INSERT INTO section_activities (section_id, activity_id, start_index, end_index, excluded)
         VALUES ('s_trimmed', 'rep', 0, 12, 1)",
        [],
    )
    .expect("exclude the lap");

    let mut engine = open(&path);
    engine.clear_derived().expect("clear");
    drop(engine);

    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM activity_matches
             WHERE route_id = 'r1' AND activity_id = 'rep' AND excluded = 1"
        ),
        1,
        "the attempt the athlete took out of the route must survive a derived clear"
    );
    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM section_activities
             WHERE section_id = 's_trimmed' AND activity_id = 'rep' AND excluded = 1"
        ),
        1,
        "the lap the athlete took out of a surviving section must survive a derived clear"
    );
}

/// The engine's own reset makes the same promise, and it removes no activity
/// at all, so nothing else can explain a lost exclusion.
#[test]
fn clearing_routes_and_sections_keeps_the_attempts_the_athlete_took_out() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let db = Connection::open(&path).expect("raw open");
    db.execute(
        "UPDATE activity_matches SET excluded = 1 WHERE route_id = 'r1' AND activity_id = 'plain'",
        [],
    )
    .expect("exclude the attempt");

    let mut engine = open(&path);
    engine
        .clear_routes_and_sections()
        .expect("clear routes and sections");
    drop(engine);

    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM activity_matches
             WHERE route_id = 'r1' AND activity_id = 'plain' AND excluded = 1"
        ),
        1,
        "a route reset must not throw away the attempts the athlete took out"
    );
}

/// An exclusion the athlete never made must not appear, so the restore is a
/// restore and not a blanket re-flag.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clear_invents_no_exclusion_that_was_never_made() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let db = Connection::open(&path).expect("raw open");

    let mut engine = open(&path);
    engine.clear_derived().expect("clear");
    drop(engine);

    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM activity_matches WHERE excluded = 1"
        ),
        0,
        "nothing was excluded, so nothing may come back excluded"
    );
    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM section_activities WHERE excluded = 1"
        ),
        0
    );
}

/// Every table that holds an activity id with no foreign key to it, with the
/// seed for one row. `activity_matches` and `activity_indicators` are seeded
/// in a shape the catalogue wipe itself spares, an excluded attempt and a
/// record on a surviving section, so a row that goes can only have gone with
/// its activity.
fn activity_keyed_seeds() -> Vec<(&'static str, &'static str)> {
    vec![
        (
            "activity_bodies",
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, '{}')",
        ),
        (
            "recorded_climbs",
            "INSERT INTO recorded_climbs (activity_id, gain, settled_at) VALUES (?1, 1.0, 0)",
        ),
        (
            "activity_metrics",
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                 elapsed_time, elevation_gain, sport_type)
             VALUES (?1, 'n', 0, 0, 0, 0, 0, 'Ride')",
        ),
        (
            "activity_indicators",
            "INSERT INTO activity_indicators
                 (activity_id, indicator_type, target_id, direction, computed_at)
             VALUES (?1, 'section_pr', 's_trimmed', 'same', 0)",
        ),
        (
            "activity_matches",
            "INSERT INTO activity_matches
                 (route_id, activity_id, match_percentage, direction, excluded)
             VALUES ('r_kept', ?1, 1.0, 'same', 1)",
        ),
        (
            "activity_streams",
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES (?1, 'watts', X'00', 1)",
        ),
        (
            "activity_stream_backfill",
            "INSERT INTO activity_stream_backfill (activity_id) VALUES (?1)",
        ),
        (
            "temperature_checked",
            "INSERT INTO temperature_checked (activity_id) VALUES (?1)",
        ),
        (
            "stream_bodies",
            "INSERT INTO stream_bodies (activity_id, types, raw) VALUES (?1, 'watts', '{}')",
        ),
        (
            "interval_bodies",
            "INSERT INTO interval_bodies (activity_id, raw) VALUES (?1, '{}')",
        ),
        (
            "exercise_sets",
            "INSERT INTO exercise_sets (activity_id, set_order, exercise_category, set_type)
             VALUES (?1, 0, 0, 0)",
        ),
        (
            "fit_file_status",
            "INSERT INTO fit_file_status (activity_id, processed_at) VALUES (?1, 0)",
        ),
        (
            "swim_lengths",
            "INSERT INTO swim_lengths (activity_id, length_index) VALUES (?1, 0)",
        ),
        (
            "pool_swims",
            "INSERT INTO pool_swims (activity_id, pool_length_m) VALUES (?1, 25.0)",
        ),
        (
            "activity_sync_failures",
            "INSERT INTO activity_sync_failures (activity_id, message, failed_at)
             VALUES (?1, 'did not decode', 0)",
        ),
        (
            "strength_signatures",
            "INSERT INTO strength_signatures (activity_id, signature, done_at) VALUES (?1, '1.2', 0)",
        ),
        (
            "ride_originals",
            "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body, kept_at)
             VALUES (?1, 'import', 'fit', 0, x'00', x'00', 0)",
        ),
        (
            "original_absent",
            "INSERT INTO original_absent (activity_id, checked_at) VALUES (?1, 0)",
        ),
        (
            "file_track_checks",
            "INSERT INTO file_track_checks (activity_id, file_records) VALUES (?1, 10)",
        ),
        (
            "ride_identity",
            "INSERT INTO ride_identity (activity_id, device_serial, created_unix, start_local, sport)
             VALUES (?1, 1, 2, 3, 'Ride')
             ON CONFLICT(activity_id) DO UPDATE SET device_serial = 1",
        ),
        (
            "activity_held_back",
            "INSERT INTO activity_held_back (activity_id, source) VALUES (?1, 'GARMIN_CONNECT')",
        ),
        (
            "garmin_link_unresolved",
            "INSERT INTO garmin_link_unresolved (activity_id, candidates) VALUES (?1, 2)",
        ),
        (
            "activity_edits",
            "INSERT INTO activity_edits (activity_id, name, edited_at) VALUES (?1, 'n', 0)",
        ),
        (
            "activity_labels",
            "INSERT INTO activity_labels (activity_id, label, label_key, added_at)
             VALUES (?1, 'Gravel', 'gravel', 0)",
        ),
        (
            "stored_part_repairs",
            "INSERT INTO stored_part_repairs (activity_id, part, noted_at) VALUES (?1, 'track', 0)",
        ),
        (
            "eftp_changes",
            "INSERT INTO eftp_changes (activity_id, date, eftp, delta, activity_name)
             VALUES (?1, 0, 250.0, 0.0, 'n')",
        ),
        (
            "section_forced_matches",
            "INSERT INTO section_forced_matches (section_id, activity_id, forced_at)
             VALUES ('s_trimmed', ?1, 0)",
        ),
        (
            "section_rank_dirty_activity",
            "INSERT OR REPLACE INTO section_rank_dirty_activity (activity_id) VALUES (?1)",
        ),
        (
            "heatmap_hidden_activities",
            "INSERT INTO heatmap_hidden_activities (activity_id, hidden_at) VALUES (?1, 0)",
        ),
        (
            "exercise_set_corrections",
            "INSERT INTO exercise_set_corrections
                 (activity_id, set_order, from_category, exercise_category, corrected_at)
             VALUES (?1, 0, 0, 1, 0)",
        ),
        (
            "activity_lines",
            "INSERT OR REPLACE INTO activity_lines (activity_id, polyline, vertex_count)
             VALUES (?1, x'00', 1)",
        ),
        (
            "ride_sources",
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
             VALUES (?1, 'intervals', 'ref-' || ?1, 0)",
        ),
        (
            "ride_parts",
            "INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
             VALUES (?1, 'series', 'intervals', 0)",
        ),
        (
            "manual_entries",
            "INSERT INTO manual_entries
                 (activity_id, sport, name, start_time, elapsed_s, created_at)
             VALUES (?1, 'Ride', 'n', 0, 60, 0)",
        ),
        (
            "ride_uploads",
            "INSERT INTO ride_uploads (activity_id, target, state, upstream_ref)
             VALUES (?1, 'intervals', 'uploaded', 'up-' || ?1)",
        ),
        (
            "ride_original_extras",
            "INSERT INTO ride_original_extras
                 (activity_id, sha256, source, format, raw_len, body, kept_at)
             VALUES (?1, x'01', 'files', 'fit', 0, x'00', 0)",
        ),
        (
            "import_entries",
            "INSERT INTO import_entries (run_id, idx, path, activity_id)
             VALUES (1, length(?1), 'rides/' || ?1 || '.fit', ?1)",
        ),
        (
            "import_seen",
            "INSERT INTO import_seen (sha256, outcome, activity_id, seen_at)
             VALUES ('sha-' || ?1, 'stored', ?1, 0)",
        ),
        (
            "push_announced",
            "INSERT INTO push_announced (activity_id, first_posted_at, title, body, outcome)
             VALUES (?1, 0, 't', 'b', 'posted')",
        ),
        (
            "activity_terrain_pose",
            "INSERT INTO activity_terrain_pose (activity_id, bearing, pitch, rule_version)
             VALUES (?1, 130.0, 35.0, 1)",
        ),
        (
            "push_claims",
            "INSERT INTO push_claims
                 (ts, activity_id, path, outcome, placement, rung, title, body)
             VALUES (0, ?1, 'webhook', 'posted', 'post', 'section_pr', 't', 'b')",
        ),
    ]
}

/// The tables holding an activity id that a removal reaches some other way,
/// or that are not the activity's to lose: the ones the foreign key cascade
/// empties, the processed list the clear empties whole, and the push worker's
/// run log.
const REACHED_OTHERWISE: &[&str] = &[
    "activity_climb_bests",
    "activity_curves",
    "activity_new_ground",
    "gps_tracks",
    "kept_lap_means",
    "signatures",
    "time_streams",
    "section_activities",
    "processed_activities",
    "push_runs",
];

/// The seeded tables whose row for a removed activity is the athlete's own
/// decision: a ride attached to a section by hand, an attempt taken out of a
/// route, a ride hidden from the heatmap and an exercise chosen over the
/// watch's, or what the athlete brought in: the scan's entry for a file. The
/// activity returns when the range widens, and the decision must still be
/// there. `ride_sources` and `import_seen` are not
/// among them: a row naming a removed ride would make a pull or an import
/// skip the source as held, so the ride never came back, and the file itself
/// stays in `ride_originals`.
/// The seeded tables whose row outlives its ride: where a ride was sent and
/// what it is still owed, which the recording's own files answer for.
const OUTLIVES_THE_RIDE: &[&str] = &["ride_uploads"];

const ATHLETE_DECISIONS: &[&str] = &[
    "activity_matches",
    "section_forced_matches",
    "heatmap_hidden_activities",
    "exercise_set_corrections",
    "import_entries",
    "activity_edits",
    "activity_labels",
    "manual_entries",
];

fn keyed_rows(db: &Connection, table: &str, id: &str) -> i64 {
    db.query_row(
        &format!("SELECT COUNT(*) FROM {table} WHERE activity_id = ?1"),
        [id],
        |row| row.get(0),
    )
    .unwrap_or_else(|e| panic!("{table}: {e}"))
}

/// The seed list is read against the schema, so a table added with an
/// `activity_id` column and no seed here fails rather than going untested.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_seeds_cover_every_table_keyed_on_an_activity() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let db = Connection::open(&path).expect("raw open");
    let mut schema: Vec<String> = db
        .prepare(
            "SELECT m.name FROM sqlite_master m
             JOIN pragma_table_info(m.name) p
             WHERE m.type = 'table' AND p.name = 'activity_id'
             ORDER BY m.name",
        )
        .and_then(|mut s| {
            s.query_map([], |r| r.get::<_, String>(0))
                .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .expect("schema");
    schema.retain(|t| !REACHED_OTHERWISE.contains(&t.as_str()));
    let mut seeded: Vec<String> = activity_keyed_seeds()
        .iter()
        .map(|(t, _)| (*t).to_string())
        .collect();
    seeded.sort();
    assert_eq!(schema, seeded);
}

/// Scenario: a library whose oldest rides no section references, cleared.
///
/// Expected behaviour: every row keyed on a removed activity goes with it,
/// except the athlete's own decisions about it, and the activity the clear keeps keeps all of its own. The
/// cascade reaches four tables, so a bare activity delete stranded the feed
/// body, the metrics every aggregate counts and the stream bytes the clear
/// exists to free.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clear_takes_every_row_keyed_on_a_removed_activity() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    // Opened first: an open recomputes a stale indicator table, which would
    // take the seeded rows before the clear could.
    let mut engine = open(&path);
    let db = Connection::open(&path).expect("raw open");
    // The kept activity's only ride_sources and ride_parts rows are the seeded ones counted below.
    db.execute(
        "DELETE FROM ride_sources WHERE kind = 'intervals' AND activity_id = 'rep'",
        [],
    )
    .expect("drop the holder the seed added to the kept activity");
    db.execute("DELETE FROM ride_parts WHERE activity_id = 'rep'", [])
        .expect("drop the track's source the seed stamped on the kept activity");
    db.execute(
        "INSERT INTO import_runs (id, origin, state, started_at) VALUES (1, 'picker', 'done', 0)",
        [],
    )
    .expect("seed the import run the entries hang off");
    for id in ["plain", "rep"] {
        for (table, sql) in activity_keyed_seeds() {
            db.execute(sql, [id])
                .unwrap_or_else(|e| panic!("seed {table} for {id}: {e}"));
        }
    }

    engine.clear_derived().expect("clear");
    drop(engine);

    for (table, _) in activity_keyed_seeds() {
        let athlete_decision = ATHLETE_DECISIONS.contains(&table);
        let outlives = OUTLIVES_THE_RIDE.contains(&table);
        assert_eq!(
            keyed_rows(&db, table, "plain"),
            i64::from(athlete_decision || outlives),
            "{table} {}",
            if outlives {
                "lost where its ride was sent"
            } else if athlete_decision {
                "lost a decision of the athlete's"
            } else {
                "still holds the removed activity"
            }
        );
        assert_eq!(
            keyed_rows(&db, table, "rep"),
            1,
            "{table} lost a row of the activity the clear keeps"
        );
    }
}

/// Scenario: a removed activity's stored original, by what supplied it.
///
/// Expected behaviour: an original a connector supplied is dropped, since the
/// connector serves it again; one an imported file supplied is kept, because
/// intervals.icu never held the file.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clear_keeps_an_original_only_an_imported_file_supplied() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    engine
        .add_activity("served".into(), track(), "Ride".into())
        .expect("add activity");
    engine
        .update_activity_metadata("served", Some(1_600_000_000), None, None, None)
        .expect("metadata");
    let db = Connection::open(&path).expect("raw open");
    db.execute(
        "UPDATE activities SET created_at = strftime('%s', 'now') - 400 * 86400",
        [],
    )
    .expect("age the activities");
    for (id, source) in [("plain", "files"), ("served", "garmin")] {
        db.execute(
            "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body, kept_at)
             VALUES (?1, ?2, 'fit', 0, x'00', x'00', 0)",
            rusqlite::params![id, source],
        )
        .expect("seed original");
        db.execute(
            "INSERT INTO ride_original_extras
                 (activity_id, sha256, source, format, raw_len, body, kept_at)
             VALUES (?1, x'01', ?2, 'fit', 0, x'00', 0)",
            rusqlite::params![id, source],
        )
        .expect("seed extra original");
    }

    crate::fixture_support::hold_synced_rows_for_intervals(
        &Connection::open(&path).expect("raw open"),
    );
    engine.clear_derived().expect("clear");
    drop(engine);

    assert_eq!(
        keyed_rows(&db, "ride_originals", "plain"),
        1,
        "the original an imported file supplied was deleted"
    );
    assert_eq!(
        keyed_rows(&db, "ride_originals", "served"),
        0,
        "the original a connector can serve again was kept"
    );
    assert_eq!(
        keyed_rows(&db, "ride_original_extras", "plain"),
        1,
        "the extra file of an imported ride was deleted"
    );
    assert_eq!(
        keyed_rows(&db, "ride_original_extras", "served"),
        0,
        "the extra file of a ride a connector serves again was kept"
    );
}

/// Scenario: a table added later, holding athlete data keyed on an activity,
/// that no clear list names.
///
/// Expected behaviour: the clear leaves it alone. The clear deletes by name
/// and by predicate, so a table it was never told about keeps its rows even
/// for an activity the clear removes.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clear_keeps_a_table_it_was_never_told_about() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let db = Connection::open(&path).expect("raw open");
    db.execute_batch(
        "CREATE TABLE athlete_notes (activity_id TEXT NOT NULL, note TEXT NOT NULL);
         INSERT INTO athlete_notes VALUES ('plain', 'headwind'), ('rep', 'new wheels');",
    )
    .expect("a new plain table");

    let mut engine = open(&path);
    let cleared = engine.clear_derived().expect("clear");
    drop(engine);

    assert_eq!(cleared.activities_removed, 1, "plain went");
    assert_eq!(keyed_rows(&db, "athlete_notes", "plain"), 1);
    assert_eq!(keyed_rows(&db, "athlete_notes", "rep"), 1);
}

/// The widget's own window, wide enough to hold every seeded date.
fn latest_is_pr(engine: &mut PersistentEngine) -> bool {
    engine
        .widget_snapshot_data(0, 2_000_000_000, 0, 1, 7, 10)
        .latest_is_pr
}

/// `versioned` is the latest ride and holds a record on the auto section,
/// `rep` holds one on the athlete's own section. Returns that section's id.
/// Seeded after the engine opens, since an open recomputes a stale
/// indicator table.
fn seed_section_records(engine: &mut PersistentEngine, db: &Connection) -> String {
    let custom: String = db
        .query_row(
            "SELECT id FROM sections WHERE section_type = 'custom'",
            [],
            |row| row.get(0),
        )
        .expect("the hand-cut section");
    let metrics = [("rep", 1_600_000_000), ("versioned", 1_700_000_000)]
        .into_iter()
        .map(|(id, date)| ActivityMetrics {
            activity_id: id.into(),
            name: id.into(),
            date,
            distance: 1000.0,
            moving_time: 100,
            elapsed_time: 100,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: "Ride".into(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        })
        .collect();
    engine.set_activity_metrics(metrics).expect("metrics");
    db.execute(
        "INSERT INTO activity_indicators
             (activity_id, indicator_type, target_id, direction, lap_time, computed_at)
         VALUES ('versioned', 'section_pr', 's_auto', 'same', 60.0, 0),
                ('rep', 'section_pr', ?1, 'same', 60.0, 0)",
        [&custom],
    )
    .expect("records");
    custom
}

fn assert_only_the_athletes_record_left(
    engine: &mut PersistentEngine,
    db: &Connection,
    custom: &str,
) {
    assert!(
        !latest_is_pr(engine),
        "the widget still calls the latest ride a record on a section that is gone"
    );
    assert_eq!(
        count(
            db,
            "SELECT COUNT(*) FROM activity_indicators
             WHERE target_id NOT IN (SELECT id FROM sections)"
        ),
        0,
        "an indicator names a section the clear removed"
    );
    assert_eq!(
        db.query_row(
            "SELECT COUNT(*) FROM activity_indicators
             WHERE activity_id = 'rep' AND target_id = ?1",
            [custom],
            |row| row.get::<_, i64>(0),
        )
        .expect("count"),
        1,
        "the record on the athlete's own section went with the auto one"
    );
}

/// Scenario: the latest ride holds a record on an auto section and the
/// athlete turns route matching off.
///
/// Expected behaviour: the record goes with the section, so the widget stops
/// calling the ride a PR, and the record on the athlete's own section stays.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clearing_routes_and_sections_takes_the_records_of_the_sections_it_removed() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    engine.load().expect("load");
    let db = Connection::open(&path).expect("raw open");
    let custom = seed_section_records(&mut engine, &db);
    assert!(latest_is_pr(&mut engine), "the seed must start as a record");

    engine
        .clear_routes_and_sections()
        .expect("clear routes and sections");

    assert_only_the_athletes_record_left(&mut engine, &db, &custom);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clear_takes_the_records_of_the_sections_it_removed() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    engine.load().expect("load");
    let db = Connection::open(&path).expect("raw open");
    let custom = seed_section_records(&mut engine, &db);
    assert!(latest_is_pr(&mut engine), "the seed must start as a record");

    engine.clear_derived().expect("clear");

    assert_only_the_athletes_record_left(&mut engine, &db, &custom);
}

/// A clear followed by the re-detect it owes, over a detected catalogue.
/// The detector needs a corpus, so these run in the synthetic lane.
#[cfg(feature = "synthetic")]
mod through_the_redetect {
    use super::*;
    use tracematch::scenarios::{LifecycleConfig, LifecycleCorpus};

    #[derive(Clone, Copy, Debug)]
    enum Clear {
        Derived,
        RoutesAndSections,
    }

    fn corpus() -> LifecycleCorpus {
        LifecycleCorpus::generate(&LifecycleConfig {
            bucket_a_count: 30,
            bucket_b_delta_count: 0,
            bucket_e_delta_count: 0,
            parallel_street_count: 0,
            ..LifecycleConfig::default()
        })
    }

    /// Add whatever of the corpus the engine does not hold, the way a sync
    /// refills the library after a clear removed it.
    fn add_corpus(engine: &mut PersistentEngine, corpus: &LifecycleCorpus, lapped: bool) {
        for a in corpus.through_a() {
            if engine.has_activity(&a.id) {
                continue;
            }
            engine
                .add_activity(a.id.clone(), a.gps_points.clone(), a.sport_type.clone())
                .unwrap();
            engine
                .update_activity_metadata(&a.id, Some(a.start_date_unix), None, None, None)
                .unwrap();
        }
        let base = &corpus.bucket_c_single;
        if lapped && !engine.has_activity("act_lapped") {
            engine
                .add_activity("act_lapped".into(), base.lapped(3), base.sport_type.clone())
                .unwrap();
            engine
                .update_activity_metadata(
                    "act_lapped",
                    Some(base.start_date_unix),
                    None,
                    None,
                    None,
                )
                .unwrap();
        }
    }

    fn detect(engine: &mut PersistentEngine) {
        let handle = engine.detect_sections_background();
        let (sections, _) = handle.recv().expect("the detect ran");
        engine.apply_sections(sections).unwrap();
    }

    /// Give `id` a pinned geometry elsewhere, so the derived clear keeps it
    /// the way it keeps any activity a section's stored line is cut from.
    fn keep_through_the_clear(path: &Path, id: &str) {
        Connection::open(path)
            .expect("raw open")
            .execute(
                "INSERT INTO section_geometry
                     (section_id, version, blob, rep_activity_id, rep_start_index,
                      rep_end_index, source)
                 VALUES ('held_elsewhere', 1, x'00', ?1, 0, 12, 'exact')",
                [id],
            )
            .expect("keep the activity");
    }

    /// Clear, close the app, reopen it, let the sync refill the library and
    /// run the re-detect. The restart is inside the window on purpose: the
    /// exclusions have to outlive the process, not only the wipe.
    fn clear_restart_and_redetect(
        engine: PersistentEngine,
        path: &Path,
        how: Clear,
        lapped: bool,
    ) -> PersistentEngine {
        let mut engine = engine;
        match how {
            Clear::Derived => {
                engine.clear_derived().expect("clear");
            }
            Clear::RoutesAndSections => engine.clear_routes_and_sections().expect("clear"),
        }
        drop(engine);
        let mut engine = open(path);
        engine.load().expect("load");
        add_corpus(&mut engine, &corpus(), lapped);
        detect(&mut engine);
        engine
    }

    fn an_excluded_activity_comes_back_excluded(how: Clear) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("redetect.db");
        let mut engine = open(&path);
        add_corpus(&mut engine, &corpus(), false);
        detect(&mut engine);
        let section = engine
            .get_sections_by_type(None)
            .into_iter()
            .filter(|s| !s.is_user_defined)
            .max_by_key(|s| s.activity_ids.len())
            .expect("an auto section from 30 overlapping tracks");
        let (sid, member) = (section.id.clone(), section.activity_ids[0].clone());
        engine.exclude_activity_from_section(&sid, &member).unwrap();
        keep_through_the_clear(&path, &member);

        let mut engine = clear_restart_and_redetect(engine, &path, how, false);

        assert!(
            engine.get_section_by_id(&sid).is_some(),
            "{how:?}: the re-detect did not re-mint {sid}, so there is nothing to carry onto"
        );
        assert_eq!(
            engine.get_excluded_activity_ids(&sid),
            vec![member],
            "{how:?}: the activity the athlete took out of an auto section counts again"
        );
    }

    fn an_excluded_lap_comes_back_excluded(how: Clear) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("redetect_laps.db");
        let mut engine = open(&path);
        add_corpus(&mut engine, &corpus(), true);
        detect(&mut engine);
        let section = engine
            .get_sections_for_activity("act_lapped")
            .iter()
            .filter_map(|s| engine.get_section_by_id(&s.id))
            .filter(|s| !s.is_user_defined)
            .find(|s| {
                s.activity_portions
                    .iter()
                    .filter(|p| p.activity_id == "act_lapped")
                    .count()
                    >= 2
            })
            .expect("a section holding several act_lapped laps");
        let sid = section.id.clone();
        let mut starts: Vec<u32> = section
            .activity_portions
            .iter()
            .filter(|p| p.activity_id == "act_lapped")
            .map(|p| p.start_index)
            .collect();
        starts.sort_unstable();
        engine
            .exclude_section_lap(&sid, "act_lapped", starts[1])
            .unwrap();
        keep_through_the_clear(&path, "act_lapped");

        let mut engine = clear_restart_and_redetect(engine, &path, how, true);

        assert!(
            engine.get_section_by_id(&sid).is_some(),
            "{how:?}: the re-detect did not re-mint {sid}, so there is nothing to carry onto"
        );
        let laps: Vec<(String, u32)> = engine
            .get_excluded_section_laps(&sid)
            .into_iter()
            .filter(|(aid, _)| aid == "act_lapped")
            .collect();
        assert_eq!(
            laps.len(),
            1,
            "{how:?}: the lap the athlete took out counts again: {laps:?}"
        );
        assert!(
            !engine
                .get_excluded_activity_ids(&sid)
                .contains(&"act_lapped".to_string()),
            "{how:?}: one excluded lap widened to the whole activity"
        );
    }

    #[test]
    fn a_clear_keeps_an_activity_excluded_from_an_auto_section() {
        an_excluded_activity_comes_back_excluded(Clear::Derived);
    }

    #[test]
    fn clearing_routes_and_sections_keeps_an_activity_excluded_from_an_auto_section() {
        an_excluded_activity_comes_back_excluded(Clear::RoutesAndSections);
    }

    #[test]
    fn a_clear_keeps_a_lap_excluded_from_an_auto_section() {
        an_excluded_lap_comes_back_excluded(Clear::Derived);
    }

    #[test]
    fn clearing_routes_and_sections_keeps_a_lap_excluded_from_an_auto_section() {
        an_excluded_lap_comes_back_excluded(Clear::RoutesAndSections);
    }

    /// Scenario: Clear cache in the app's own order. The clear removes the
    /// excluded member with every other activity no section keeps, the
    /// re-detect runs at once over what is left, and only then does the sync
    /// bring the library back for the detect after it.
    ///
    /// Expected behaviour: the near-empty re-detect cannot place the
    /// exclusion, so it keeps holding it, and the detect over the refilled
    /// library puts it back.
    #[test]
    fn an_exclusion_outlives_the_redetect_that_runs_before_the_sync_refills() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("redetect_before_refill.db");
        let mut engine = open(&path);
        add_corpus(&mut engine, &corpus(), false);
        // Synced from intervals.icu, so the clear may let go of what it sends
        // again.
        crate::fixture_support::hold_synced_rows_for_intervals(
            &Connection::open(&path).expect("raw open"),
        );
        detect(&mut engine);
        let section = engine
            .get_sections_by_type(None)
            .into_iter()
            .filter(|s| !s.is_user_defined)
            .max_by_key(|s| s.activity_ids.len())
            .expect("an auto section from 30 overlapping tracks");
        let sid = section.id.clone();
        // A ride any section's line is cut from stays through a clear, so the
        // member is one that represents none.
        let representatives: std::collections::HashSet<String> = Connection::open(&path)
            .expect("raw open")
            .prepare(
                "SELECT representative_activity_id FROM sections
                  WHERE representative_activity_id IS NOT NULL
                 UNION SELECT rep_activity_id FROM section_geometry
                  WHERE rep_activity_id IS NOT NULL",
            )
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let member = section
            .activity_ids
            .iter()
            .find(|id| !representatives.contains(*id))
            .expect("a member that represents no section")
            .clone();
        engine.exclude_activity_from_section(&sid, &member).unwrap();

        engine.clear_derived().expect("clear");
        assert!(
            !engine.has_activity(&member),
            "the clear kept {member}, so this is not the app's order"
        );
        detect(&mut engine);
        add_corpus(&mut engine, &corpus(), false);
        detect(&mut engine);

        assert!(
            engine.get_section_by_id(&sid).is_some(),
            "the re-detect did not re-mint {sid}, so there is nothing to carry onto"
        );
        assert_eq!(
            engine.get_excluded_activity_ids(&sid),
            vec![member],
            "the re-detect before the refill spent the hold"
        );
        drop(engine);
        assert_eq!(
            count(
                &Connection::open(&path).expect("raw open"),
                "SELECT COUNT(*) FROM identity_state WHERE key = 'wiped_section_exclusions'"
            ),
            0,
            "a hold that was placed is still held"
        );
    }

    /// A second clear before the re-detect finds no rows left to capture, and
    /// must not release what the first one holds.
    #[test]
    fn a_second_clear_before_the_redetect_keeps_the_exclusion() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("redetect_twice.db");
        let mut engine = open(&path);
        add_corpus(&mut engine, &corpus(), false);
        detect(&mut engine);
        let section = engine
            .get_sections_by_type(None)
            .into_iter()
            .filter(|s| !s.is_user_defined)
            .max_by_key(|s| s.activity_ids.len())
            .expect("an auto section from 30 overlapping tracks");
        let (sid, member) = (section.id.clone(), section.activity_ids[0].clone());
        engine.exclude_activity_from_section(&sid, &member).unwrap();
        keep_through_the_clear(&path, &member);
        engine.clear_routes_and_sections().expect("first clear");

        let engine = clear_restart_and_redetect(engine, &path, Clear::Derived, false);

        assert_eq!(engine.get_excluded_activity_ids(&sid), vec![member]);
    }

    /// Nothing excluded before the clear, nothing excluded after the
    /// re-detect: the carry restores and never invents.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_redetect_after_a_clear_invents_no_exclusion() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("redetect_none.db");
        let mut engine = open(&path);
        add_corpus(&mut engine, &corpus(), false);
        detect(&mut engine);

        let engine = clear_restart_and_redetect(engine, &path, Clear::Derived, false);
        drop(engine);

        assert_eq!(
            count(
                &Connection::open(&path).expect("raw open"),
                "SELECT COUNT(*) FROM section_activities WHERE excluded = 1"
            ),
            0
        );
    }
}

fn heatmap(db: &Connection) -> Vec<(String, i64, i64, i64)> {
    db.prepare(
        "SELECT date, intensity, max_duration, activity_count FROM activity_heatmap ORDER BY date",
    )
    .and_then(|mut s| {
        s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .map(|rows| rows.filter_map(Result::ok).collect())
    })
    .expect("heatmap")
}

/// Scenario: the training calendar is read from `activity_heatmap`, and a
/// clear removes the metrics rows of every activity no section references.
///
/// Expected behaviour: afterwards the calendar matches the metrics that are
/// left. A day that held only removed activities has no row, and a day that
/// also held a kept reference activity counts that one alone.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clear_leaves_the_heatmap_matching_the_metrics_it_kept() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    engine
        .add_activity("solo".into(), track(), "Ride".into())
        .expect("add activity");
    let metric = |id: &str, date: i64, moving_time: u32| ActivityMetrics {
        activity_id: id.into(),
        name: "Ride".into(),
        date,
        moving_time,
        sport_type: "Ride".into(),
        ..ActivityMetrics::default()
    };
    engine
        .set_activity_metrics(vec![
            metric("rep", 1_704_067_200, 3_500),
            metric("plain", 1_704_070_800, 7_300),
            metric("solo", 1_704_240_000, 5_500),
        ])
        .expect("metrics");
    let db = Connection::open(&path).expect("raw open");
    assert_eq!(heatmap(&db).len(), 2, "the seed fills two days");

    crate::fixture_support::hold_synced_rows_for_intervals(
        &Connection::open(&path).expect("raw open"),
    );
    engine.clear_derived().expect("clear");

    assert_eq!(heatmap(&db), vec![("2024-01-01".into(), 2, 3_500, 1)]);
}

/// Scenario: a watch session whose set the athlete relabelled, in a library
/// whose derived data is cleared. The clear removes the activity and its sets,
/// and the next sync downloads and parses the file again.
///
/// Expected behaviour: the set reads as the athlete chose it, with what the
/// watch wrote beside it, and no usage is counted for the watch's label.
#[test]
fn a_relabelled_watch_set_is_still_relabelled_after_a_clear_and_the_next_parse() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    let set = |order: u32, category: u16| veloqrs::fit::FitExerciseSet {
        set_order: order,
        exercise_category: category,
        exercise_name: Some(1),
        set_type: 0,
        repetitions: Some(8),
        weight_kg: Some(40.0),
        duration_secs: None,
        start_time: None,
        corrected_from: None,
    };
    let file = [set(0, 5), set(1, 5)];
    engine.store_exercise_sets("plain", &file).expect("store");
    let db = Connection::open(&path).expect("raw open");
    db.execute(
        "INSERT INTO exercise_set_corrections
             (activity_id, set_order, from_category, from_name,
              exercise_category, exercise_name, corrected_at)
         VALUES ('plain', 1, 5, 1, 9, 2, 0)",
        [],
    )
    .expect("correction");

    engine.clear_derived().expect("clear");
    assert!(engine.get_exercise_sets("plain").unwrap().is_empty());

    engine
        .store_exercise_sets("plain", &file)
        .expect("parse again");

    let read = engine.get_exercise_sets("plain").unwrap();
    let shown: Vec<_> = read
        .iter()
        .map(|s| (s.exercise_category, s.exercise_name, s.corrected_from))
        .collect();
    assert_eq!(
        shown,
        vec![(5, Some(1), None), (9, Some(2), Some((5, Some(1))))]
    );
}

/// Scenario: an imported file and a phone recording, each linked to the
/// intervals.icu page of the same ride, and an intervals.icu ride, all older
/// than any section references, then cleared.
///
/// Expected behaviour: the file's row, track and original and the recording's
/// row and track stay, since intervals.icu need not serve a track for a page
/// the link names; the intervals.icu ride, which it sends again, is removed.
#[test]
fn a_clear_keeps_a_linked_file_and_recording_with_their_tracks() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = open(&path);
    for id in ["src-file-0a1b2c3d4e5f6071", "local-ride", "i900"] {
        engine
            .add_activity(id.into(), track(), "Ride".into())
            .expect("add activity");
        engine
            .update_activity_metadata(id, Some(1_600_000_000), None, None, None)
            .expect("metadata");
    }
    let db = Connection::open(&path).expect("raw open");
    db.execute(
        "UPDATE activities SET created_at = strftime('%s', 'now') - 400 * 86400",
        [],
    )
    .expect("age the activities");
    db.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES ('src-file-0a1b2c3d4e5f6071', 'intervals', 'i777', 0)",
        [],
    )
    .expect("link the file");
    db.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES ('local-ride', 'intervals', 'i778', 0)",
        [],
    )
    .expect("link the recording");
    db.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
         VALUES ('local-ride', 'phone', 'local-ride', 0)",
        [],
    )
    .expect("the phone holds what it recorded");
    db.execute(
        "INSERT INTO ride_originals (activity_id, source, format, raw_len, sha256, body, kept_at)
         VALUES ('src-file-0a1b2c3d4e5f6071', 'files', 'fit', 0, x'00', x'00', 0)",
        [],
    )
    .expect("seed original");

    crate::fixture_support::hold_synced_rows_for_intervals(
        &Connection::open(&path).expect("raw open"),
    );
    engine.clear_derived().expect("clear");
    drop(engine);

    for id in ["src-file-0a1b2c3d4e5f6071", "local-ride"] {
        assert_eq!(
            count(
                &db,
                &format!("SELECT COUNT(*) FROM activities WHERE id = '{id}'")
            ),
            1,
            "{id} lost its row"
        );
        assert_eq!(
            count(
                &db,
                &format!("SELECT COUNT(*) FROM gps_tracks WHERE activity_id = '{id}'")
            ),
            1,
            "{id} lost its track"
        );
    }
    assert_eq!(
        keyed_rows(&db, "ride_originals", "src-file-0a1b2c3d4e5f6071"),
        1,
        "the file's original was deleted"
    );
    assert_eq!(
        count(&db, "SELECT COUNT(*) FROM activities WHERE id = 'i900'"),
        0,
        "an intervals.icu ride is the engine's to remove"
    );
}
