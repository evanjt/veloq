//! A sync reconciles what the device holds against what intervals.icu still
//! carries, so a ride deleted on the website, a duplicate merged, or a file
//! re-uploaded under a new id stops living on in the feed, the ledger, the
//! route records and the heatmap.
//!
//! Every guard here is a library wiped if it is dropped: an empty census, a
//! demo library, and a row the device minted that the server has never seen.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test persistence -p veloqrs -- sync_activity_census::`

use rusqlite::{Connection, params};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;

fn track(offset: f64) -> Vec<GpsPoint> {
    (0..60)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0002,
            longitude: 7.0 + offset,
            elevation: None,
        })
        .collect()
}

fn engine_with(dir: &TempDir, ids: &[&str]) -> PersistentEngine {
    let path = dir.path().join("routes.db");
    let mut engine = PersistentEngine::new(path.to_str().expect("utf-8")).expect("open");
    for (i, id) in ids.iter().enumerate() {
        engine
            .add_activity((*id).to_string(), track(i as f64 * 0.0001), "Ride".into())
            .expect("store");
    }
    crate::fixture_support::hold_synced_rows_for_intervals(&conn(dir));
    engine
}

fn conn(dir: &TempDir) -> Connection {
    Connection::open(dir.path().join("routes.db")).expect("open directly")
}

fn census(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| (*s).to_string()).collect()
}

fn stored(engine: &PersistentEngine) -> Vec<String> {
    let mut ids = engine.get_activity_ids();
    ids.sort();
    ids
}

#[test]
fn an_id_the_census_does_not_carry_is_removed() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["a1", "a2", "a3"]);

    let removed = engine.reconcile_against_census(&census(&["a1", "a3"]), "9999-12-31");

    assert_eq!(removed, vec!["a2".to_string()]);
    assert_eq!(stored(&engine), vec!["a1".to_string(), "a3".to_string()]);
}

#[test]
fn a_census_that_carries_every_local_id_removes_nothing() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["a1", "a2"]);

    assert!(
        engine
            .reconcile_against_census(&census(&["a1", "a2", "a9"]), "9999-12-31")
            .is_empty()
    );
    assert_eq!(stored(&engine).len(), 2);
}

/// A truncated or failed census is indistinguishable from an athlete who
/// deleted everything, and a blind difference then wipes the library.
#[test]
fn an_empty_census_removes_nothing() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["a1", "a2"]);

    assert!(
        engine
            .reconcile_against_census(&[], "9999-12-31")
            .is_empty()
    );
    assert_eq!(stored(&engine).len(), 2);
}

/// Demo activities are seeded on the device and no census carries them.
#[test]
fn a_demo_library_is_never_a_candidate() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["demo-test-0", "demo-stress-4", "a1"]);

    let removed = engine.reconcile_against_census(&census(&["a1"]), "9999-12-31");

    assert!(removed.is_empty(), "removed {removed:?}");
    assert_eq!(stored(&engine).len(), 3);
}

/// A row the device minted has never been upstream, so the server not naming
/// it says nothing at all.
#[test]
fn a_row_the_server_has_never_seen_is_never_a_candidate() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["a1", "local-ride"]);
    conn(&dir)
        .execute(
            "DELETE FROM ride_sources WHERE activity_id = 'local-ride' AND kind = 'intervals'",
            [],
        )
        .expect("a ride not yet uploaded");

    assert!(
        engine
            .reconcile_against_census(&census(&["a1"]), "9999-12-31")
            .is_empty()
    );
    assert_eq!(stored(&engine).len(), 2);
}

/// The comparison is against the server's own id, never the key: a row keyed
/// locally and later uploaded must not read as deleted.
#[test]
fn the_census_matches_on_the_server_id_not_the_key() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["local-ride"]);
    conn(&dir)
        .execute(
            "INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
             VALUES ('local-ride', 'intervals', 'i77', 0)",
            [],
        )
        .expect("the upload answered");

    assert!(
        engine
            .reconcile_against_census(&census(&["i77"]), "9999-12-31")
            .is_empty()
    );
    assert_eq!(stored(&engine).len(), 1);

    let removed = engine.reconcile_against_census(&census(&["i88"]), "9999-12-31");
    assert_eq!(removed, vec!["local-ride".to_string()]);
}

/// A section's line is a triple into one stored stream, so the reference moves
/// to another member before the row goes.
fn seed_section(dir: &TempDir, engine: &PersistentEngine, anchor: &str, members: &[&str]) {
    let polyline = engine.get_gps_track(anchor).expect("track")[10..=40].to_vec();
    let blob = veloqrs::persistence::codec::serialize_track_points(&polyline);
    let c = conn(dir);
    c.execute(
        "INSERT INTO sections
             (id, name, sport_type, section_type, polyline_blob, distance_meters,
              visit_count, created_at, source_activity_id, start_index, end_index,
              bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
         VALUES ('s1', 'Section 1', 'Ride', 'auto', ?, 1000.0, ?, datetime('now'),
                 ?, 10, 40, 0, 0, 0, 0)",
        params![blob, members.len() as u32, anchor],
    )
    .expect("seed section");
    for id in members {
        c.execute(
            "INSERT INTO section_activities
                 (section_id, activity_id, start_index, end_index, distance_meters, excluded)
             VALUES ('s1', ?, 10, 40, 1000.0, 0)",
            params![id],
        )
        .expect("seed member");
    }
}

fn anchor(dir: &TempDir) -> Option<String> {
    conn(dir)
        .query_row(
            "SELECT source_activity_id FROM sections WHERE id = 's1'",
            [],
            |row| row.get(0),
        )
        .expect("read anchor")
}

#[test]
fn a_section_anchored_to_the_vanished_activity_is_re_anchored_first() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "kept"]);
    seed_section(&dir, &engine, "gone", &["gone", "kept"]);

    let removed = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

    assert_eq!(removed, vec!["gone".to_string()]);
    assert_eq!(anchor(&dir).as_deref(), Some("kept"));
}

/// A section whose only visit was the vanished activity has nothing to
/// re-anchor to, so the row is protected and the delete is skipped.
#[test]
fn an_activity_a_section_cannot_do_without_is_kept() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "other"]);
    seed_section(&dir, &engine, "gone", &["gone"]);

    let removed = engine.reconcile_against_census(&census(&["other"]), "9999-12-31");

    assert!(removed.is_empty(), "removed {removed:?}");
    assert!(stored(&engine).contains(&"gone".to_string()));
    assert_eq!(anchor(&dir).as_deref(), Some("gone"));
}

fn seed_member(dir: &TempDir, id: &str, start: u32, end: u32) {
    conn(dir)
        .execute(
            "INSERT INTO section_activities
                 (section_id, activity_id, start_index, end_index, distance_meters, excluded)
             VALUES ('s1', ?, ?, ?, 1000.0, 0)",
            params![id, start, end],
        )
        .expect("seed member");
}

/// An activity the section still counts whose stored track is gone.
fn drop_track(dir: &TempDir, id: &str) {
    conn(dir)
        .execute("DELETE FROM gps_tracks WHERE activity_id = ?", params![id])
        .expect("drop track");
}

/// Scenario: a section has three members and the athlete deletes its anchor ride. The member
/// closest in length (ties break on id) has no stored track.
///
/// Expected behaviour: the next member that can carry the line takes the reference.
#[test]
fn a_trackless_closest_member_does_not_stop_the_re_anchor() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "kept", "a_no_track"]);
    seed_section(&dir, &engine, "gone", &["gone", "kept"]);
    seed_member(&dir, "a_no_track", 10, 40);
    drop_track(&dir, "a_no_track");

    let removed = engine.reconcile_against_census(&census(&["kept", "a_no_track"]), "9999-12-31");

    assert_eq!(removed, vec!["gone".to_string()]);
    assert_eq!(anchor(&dir).as_deref(), Some("kept"));
}

#[test]
fn a_section_whose_every_other_member_is_unusable_keeps_its_reference_ride() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "a_short", "b_no_track"]);
    seed_section(&dir, &engine, "gone", &["gone", "a_short"]);
    conn(&dir)
        .execute(
            "UPDATE section_activities SET end_index = 400 WHERE activity_id = 'a_short'",
            [],
        )
        .expect("break slice");
    seed_member(&dir, "b_no_track", 10, 40);
    drop_track(&dir, "b_no_track");

    let removed =
        engine.reconcile_against_census(&census(&["a_short", "b_no_track"]), "9999-12-31");

    assert!(removed.is_empty(), "removed {removed:?}");
    assert!(stored(&engine).contains(&"gone".to_string()));
    assert_eq!(anchor(&dir).as_deref(), Some("gone"));
}

/// A section whose anchor names the ride but lost its indices is still anchored to it.
#[test]
fn a_null_index_anchor_is_re_anchored_when_its_ride_goes() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "kept"]);
    seed_section(&dir, &engine, "gone", &["gone", "kept"]);
    conn(&dir)
        .execute(
            "UPDATE sections SET start_index = NULL, end_index = NULL WHERE id = 's1'",
            [],
        )
        .expect("null the indices");

    let removed = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

    assert_eq!(removed, vec!["gone".to_string()]);
    assert_eq!(anchor(&dir).as_deref(), Some("kept"));
}

/// The member slices are unusable but the section's own line sits in a member's track, so the
/// line is located there and kept.
#[test]
fn a_line_located_in_a_member_track_re_anchors_when_stored_slices_are_unusable() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "kept"]);
    seed_section(&dir, &engine, "gone", &["gone", "kept"]);
    let own_line = engine.get_gps_track("kept").expect("track")[10..=40].to_vec();
    conn(&dir)
        .execute(
            "UPDATE sections SET polyline_blob = ? WHERE id = 's1'",
            params![veloqrs::persistence::codec::serialize_track_points(
                &own_line
            )],
        )
        .expect("line from the member");
    conn(&dir)
        .execute(
            "UPDATE section_activities SET start_index = 10, end_index = 4000
             WHERE activity_id = 'kept'",
            [],
        )
        .expect("break slice");

    let removed = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

    assert_eq!(removed, vec!["gone".to_string()]);
    assert_eq!(anchor(&dir).as_deref(), Some("kept"));
}

/// A detected section as the catalogue write leaves it: the representative
/// triple, `geometry_source` exact, and no `source_activity_id`. Its first
/// geometry version is cut from the representative and stores no blob.
fn seed_detected_section(
    dir: &TempDir,
    engine: &mut PersistentEngine,
    representative: &str,
    members: &[&str],
) {
    let polyline = engine.get_gps_track(representative).expect("track")[10..=40].to_vec();
    let blob = veloqrs::persistence::codec::serialize_track_points(&polyline);
    let c = conn(dir);
    c.execute(
        "INSERT INTO sections
             (id, name, sport_type, section_type, polyline_blob, distance_meters,
              visit_count, created_at, representative_activity_id, rep_start_index,
              rep_end_index, geometry_source,
              bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
         VALUES ('s1', 'Section 1', 'Ride', 'auto', ?, 1000.0, ?, datetime('now'),
                 ?, 10, 41, 'exact', 0, 0, 0, 0)",
        params![blob, members.len() as u32, representative],
    )
    .expect("seed section");
    for id in members {
        c.execute(
            "INSERT INTO section_activities
                 (section_id, activity_id, start_index, end_index, distance_meters, excluded)
             VALUES ('s1', ?, 10, 40, 1000.0, 0)",
            params![id],
        )
        .expect("seed member");
    }
    engine
        .record_section_geometry("s1", &polyline, true, Some((representative, 10, 41, false)))
        .expect("record version");
}

fn representative(dir: &TempDir) -> Option<String> {
    conn(dir)
        .query_row(
            "SELECT representative_activity_id FROM sections WHERE id = 's1'",
            [],
            |row| row.get(0),
        )
        .expect("read representative")
}

fn version_blob_len(dir: &TempDir, version: i64) -> i64 {
    conn(dir)
        .query_row(
            "SELECT length(blob) FROM section_geometry WHERE section_id = 's1' AND version = ?",
            params![version],
            |row| row.get(0),
        )
        .expect("read version")
}

#[test]
fn a_detected_section_is_re_anchored_before_its_reference_ride_goes() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "kept"]);
    seed_detected_section(&dir, &mut engine, "gone", &["gone", "kept"]);
    assert_eq!(
        version_blob_len(&dir, 1),
        0,
        "the fixture is the emitter's shape"
    );
    let before = engine.section_geometry_polyline("s1", 1).expect("v1 reads");

    let removed = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

    assert_eq!(removed, vec!["gone".to_string()]);
    assert_eq!(representative(&dir).as_deref(), Some("kept"));
    assert_eq!(engine.section_geometry_polyline("s1", 1), Some(before));
}

#[test]
fn a_version_cut_from_the_vanished_ride_still_reads_after_it_goes() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "kept"]);
    seed_detected_section(&dir, &mut engine, "kept", &["gone", "kept"]);
    let polyline = engine.get_gps_track("gone").expect("track")[10..=40].to_vec();
    let version = engine
        .record_section_geometry("s1", &polyline, true, Some(("gone", 10, 41, false)))
        .expect("record version");
    assert_eq!(version_blob_len(&dir, version), 0);

    let removed = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

    assert_eq!(removed, vec!["gone".to_string()]);
    let read = engine
        .section_geometry_polyline("s1", version)
        .expect("the version survives the stream");
    assert_eq!(read.len(), polyline.len());
}

#[test]
fn a_detected_section_with_no_other_member_keeps_its_reference_ride() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["gone", "other"]);
    seed_detected_section(&dir, &mut engine, "gone", &["gone"]);

    let removed = engine.reconcile_against_census(&census(&["other"]), "9999-12-31");

    assert!(removed.is_empty(), "removed {removed:?}");
    assert!(stored(&engine).contains(&"gone".to_string()));
    assert_eq!(representative(&dir).as_deref(), Some("gone"));
}

/// An id removed once must not come back on the next sync.
#[test]
fn a_removed_id_stays_removed_across_a_second_census() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["a1", "a2"]);

    assert_eq!(
        engine.reconcile_against_census(&census(&["a1"]), "9999-12-31"),
        vec!["a2".to_string()]
    );
    assert!(
        engine
            .reconcile_against_census(&census(&["a1"]), "9999-12-31")
            .is_empty()
    );
    assert_eq!(stored(&engine), vec!["a1".to_string()]);
}

/// Store an activity the way the page write leaves one with no GPS: metrics
/// and body, and no `activities` row, since only the track store writes one.
fn store_trackless(dir: &TempDir, id: &str, sport: &str, date: &str) {
    let c = conn(dir);
    c.execute(
        "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain,
              sport_type)
         VALUES (?1, 'Trainer', unixepoch(?3), 0, 3600, 3600, 0, ?2)",
        params![id, sport, date],
    )
    .expect("store metrics");
    c.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, unixepoch(?2), '{}')",
        params![id, date],
    )
    .expect("store body");
    hold_trackless_for_intervals(dir);
}

/// Hold every trackless row a sync would have stored for intervals.icu, as the
/// page write does through the ride door. A key the device minted, imported or
/// seeded for the demo was never named by the server and gets no holder.
fn hold_trackless_for_intervals(dir: &TempDir) {
    conn(dir)
        .execute(
            "INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
             SELECT k.id, 'intervals', k.id, 0
             FROM (SELECT activity_id AS id FROM activity_metrics
                   UNION SELECT activity_id FROM activity_bodies) k
             WHERE k.id NOT LIKE 'local-%' AND k.id NOT LIKE 'src-%' AND k.id NOT LIKE 'demo-%'
               AND NOT EXISTS (SELECT 1 FROM ride_sources s
                               WHERE s.activity_id = k.id AND s.kind = 'intervals')",
            [],
        )
        .expect("hold the trackless rows for intervals.icu");
}

fn keyed_rows(dir: &TempDir, id: &str) -> i64 {
    conn(dir)
        .query_row(
            "SELECT (SELECT COUNT(*) FROM activity_metrics WHERE activity_id = ?1)
                  + (SELECT COUNT(*) FROM activity_bodies WHERE activity_id = ?1)",
            params![id],
            |row| row.get(0),
        )
        .expect("count rows")
}

fn removal_stamps(engine: &PersistentEngine) -> Vec<(String, Option<i64>)> {
    let mut stamps = engine.try_curve_removals_by_sport().expect("read stamps");
    stamps.sort();
    stamps
}

/// Scenario: the athlete deletes a duplicate indoor ride on intervals.icu. It
/// has no GPS, so it has metrics and a body and no `activities` row, and the
/// census only ever read `activities`: the ride stayed in the feed, the weekly
/// load and the power aggregates, and its family's curves kept its efforts.
///
/// Expected behaviour: the census removes it like any other departure, takes
/// every row keyed on it, and stamps its sport for the curve sweep.
#[test]
fn a_trackless_activity_deleted_upstream_is_removed() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["kept"]);
    store_trackless(&dir, "trainer", "VirtualRide", "2025-01-01");

    let removed = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

    assert_eq!(removed, vec!["trainer".to_string()]);
    assert_eq!(keyed_rows(&dir, "trainer"), 0);
    let stamps = removal_stamps(&engine);
    assert_eq!(stamps.len(), 1, "stamps {stamps:?}");
    assert_eq!(stamps[0].0, "VirtualRide");
    assert_eq!(stored(&engine), vec!["kept".to_string()]);
}

#[test]
fn a_trackless_activity_the_census_names_is_kept() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["kept"]);
    store_trackless(&dir, "swim", "Swim", "2025-01-01");

    assert!(
        engine
            .reconcile_against_census(&census(&["kept", "swim"]), "9999-12-31")
            .is_empty()
    );
    assert_eq!(keyed_rows(&dir, "swim"), 2);
    assert!(removal_stamps(&engine).is_empty());
}

/// The census stops at the device's local today, so a trackless activity dated
/// after it is one the census could not have named.
#[test]
fn a_trackless_activity_after_the_census_newest_is_kept() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["kept"]);
    store_trackless(&dir, "early", "WeightTraining", "2025-01-01");
    store_trackless(&dir, "tomorrow", "WeightTraining", "2025-01-03");

    let removed = engine.reconcile_against_census(&census(&["kept"]), "2025-01-02");

    assert_eq!(removed, vec!["early".to_string()]);
    assert_eq!(keyed_rows(&dir, "tomorrow"), 2);
}

/// A trackless recording the device minted has no server id to compare, and
/// demo rows of every shape are seeded here and carried by no census.
#[test]
fn trackless_local_and_demo_rows_are_never_candidates() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["kept"]);
    for id in [
        "local-0a1b",
        "demo-test-3",
        "demo-stress-1",
        "demo-2025-01-01-0",
    ] {
        store_trackless(&dir, id, "Ride", "2025-01-01");
    }

    let removed = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

    assert!(removed.is_empty(), "removed {removed:?}");
    for id in [
        "local-0a1b",
        "demo-test-3",
        "demo-stress-1",
        "demo-2025-01-01-0",
    ] {
        assert_eq!(keyed_rows(&dir, id), 2, "{id}");
    }
}

/// A ride imported from a file has a key from the reserved source prefix and
/// was never upstream, so the server not naming it says nothing. The census
/// is non-empty: an empty one returns before reading any candidate.
#[test]
fn an_imported_row_with_a_track_is_never_a_candidate() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["kept", "src-file-a"]);

    let removed = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

    assert!(removed.is_empty(), "removed {removed:?}");
    assert_eq!(
        stored(&engine),
        vec!["kept".to_string(), "src-file-a".to_string()]
    );
    let intervals_id: Option<String> = conn(&dir)
        .query_row(
            "SELECT (SELECT upstream_ref FROM ride_sources
                     WHERE activity_id = 'src-file-a' AND kind = 'intervals')",
            [],
            |row| row.get(0),
        )
        .expect("imported row");
    assert_eq!(
        intervals_id, None,
        "an imported key is not its own upstream id"
    );
}

/// Scenario: a ride synced from intervals.icu keeps its original file. The
/// athlete deletes the ride upstream. An original intervals.icu gave is a copy
/// only intervals.icu held, so the census removes the ride. An original another
/// source gave is a copy that source still holds, and an original of a source
/// this build does not know counts as another's.
///
/// Expected behaviour: the ride is removed only when its one kept original
/// came from intervals.icu.
#[test]
fn a_kept_original_holds_the_ride_only_when_another_source_gave_it() {
    for (source, removed) in [
        ("intervals", true),
        ("files", false),
        ("phone", false),
        ("garmin", false),
        ("mystery", false),
    ] {
        let dir = TempDir::new().expect("tempdir");
        let mut engine = engine_with(&dir, &["kept", "gone"]);
        conn(&dir)
            .execute(
                "INSERT INTO ride_originals
                     (activity_id, source, format, raw_len, sha256, body, kept_at)
                 VALUES ('gone', ?1, 'fit', 0, x'00', x'00', 0)",
                params![source],
            )
            .expect("keep the original");

        let dropped = engine.reconcile_against_census(&census(&["kept"]), "9999-12-31");

        if removed {
            assert_eq!(dropped, vec!["gone".to_string()], "source {source}");
            assert_eq!(stored(&engine), vec!["kept".to_string()], "source {source}");
        } else {
            assert!(dropped.is_empty(), "source {source} removed {dropped:?}");
            assert_eq!(
                stored(&engine),
                vec!["gone".to_string(), "kept".to_string()],
                "source {source}"
            );
        }
    }
}

fn keep_original_from(dir: &TempDir, id: &str, source: &str) {
    conn(dir)
        .execute(
            "INSERT INTO ride_originals
                 (activity_id, source, format, raw_len, sha256, body, kept_at)
             VALUES (?1, ?2, 'fit', 0, x'00', x'00', 0)",
            params![id, source],
        )
        .expect("keep the original");
}

fn depart_intervals_holder(dir: &TempDir, id: &str) {
    conn(dir)
        .execute(
            "UPDATE ride_sources SET gone_at = 1 WHERE activity_id = ?1 AND kind = 'intervals'",
            params![id],
        )
        .expect("depart the holder");
}

/// Scenario: a ride was kept after intervals.icu deleted it, so its only
/// holder is a departed intervals.icu one and its only original is the one
/// intervals.icu gave. Another ride in the same state anchors a section, and a
/// third has a kept original another source gave.
///
/// Expected behaviour: the next reconcile removes the first, keeps the other
/// two, and a second reconcile changes nothing.
#[test]
fn a_ride_kept_after_a_departure_is_removed_by_the_next_reconcile() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["live", "stale", "anchored", "owned", "other"]);
    seed_section(&dir, &engine, "anchored", &["anchored", "other"]);
    for id in ["stale", "anchored", "owned"] {
        depart_intervals_holder(&dir, id);
    }
    keep_original_from(&dir, "stale", "intervals");
    keep_original_from(&dir, "anchored", "intervals");
    keep_original_from(&dir, "owned", "files");

    let removed =
        engine.reconcile_against_census(&census(&["live", "anchored", "other"]), "9999-12-31");

    assert!(
        removed.contains(&"stale".to_string()),
        "removed {removed:?}"
    );
    assert!(
        !removed.contains(&"owned".to_string()),
        "removed {removed:?}"
    );
    assert!(stored(&engine).contains(&"owned".to_string()));
    assert!(stored(&engine).contains(&"anchored".to_string()));

    let again =
        engine.reconcile_against_census(&census(&["live", "anchored", "other"]), "9999-12-31");
    assert!(again.is_empty(), "removed {again:?}");
}

/// Scenario: an account's rides were stamped gone because another intervals.icu
/// account replaced it, and each kept the original intervals.icu gave. One ride
/// was instead departed by the census under the account now connected.
///
/// Expected behaviour: the next reconcile, with a census that names only the
/// connected account's rides, removes the ride the connected account's census
/// dropped and keeps every ride held under the replaced account.
#[test]
fn rides_under_a_replaced_account_survive_the_next_reconcile() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["live", "old", "dropped"]);
    {
        let c = conn(&dir);
        c.execute(
            "UPDATE ride_sources SET account_ref = 'acct-a' WHERE activity_id = 'old'",
            [],
        )
        .expect("name the old account");
        c.execute(
            "UPDATE ride_sources SET account_ref = 'acct-b' WHERE activity_id IN ('live', 'dropped')",
            [],
        )
        .expect("name the new account");
        c.execute(
            "INSERT OR REPLACE INTO library_sources (kind, account_ref, enabled, added_at)
             VALUES ('intervals', 'acct-b', 1, 0)",
            [],
        )
        .expect("connect the new account");
    }
    for id in ["old", "dropped"] {
        depart_intervals_holder(&dir, id);
        keep_original_from(&dir, id, "intervals");
    }

    let removed = engine.reconcile_against_census(&census(&["live"]), "9999-12-31");

    assert!(!removed.contains(&"old".to_string()), "removed {removed:?}");
    assert!(stored(&engine).contains(&"old".to_string()));
    assert!(
        removed.contains(&"dropped".to_string()),
        "removed {removed:?}"
    );
}

fn gone_at_of(dir: &TempDir, id: &str) -> Option<i64> {
    conn(dir)
        .query_row(
            "SELECT gone_at FROM ride_sources WHERE activity_id = ?1 AND kind = 'intervals'",
            params![id],
            |row| row.get(0),
        )
        .expect("read the holder")
}

/// Scenario: an activity held under acct-a with a kept intervals.icu original.
/// The athlete connects acct-b, then acct-a again, and the census for acct-a
/// names the activity.
///
/// Expected behaviour: nothing is removed and the holder is live again.
#[test]
fn signing_back_in_to_the_first_account_keeps_its_activities() {
    use veloqrs::persistence::library_sources::{self, FfiSourceKind};
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["a1", "a2"]);
    {
        let c = conn(&dir);
        c.execute("UPDATE ride_sources SET account_ref = 'acct-a'", [])
            .expect("name the account");
        c.execute(
            "INSERT OR REPLACE INTO library_sources (kind, account_ref, enabled, added_at)
             VALUES ('intervals', 'acct-a', 1, 0)",
            [],
        )
        .expect("connect acct-a");
        for acct in ["acct-b", "acct-a"] {
            library_sources::add(&c, FfiSourceKind::Intervals, None, Some(acct), 5)
                .expect("connect");
        }
    }
    keep_original_from(&dir, "a1", "intervals");

    let removed = engine.reconcile_against_census(&census(&["a1", "a2"]), "9999-12-31");

    assert!(removed.is_empty(), "removed {removed:?}");
    assert_eq!(stored(&engine), vec!["a1".to_string(), "a2".to_string()]);
    assert_eq!(gone_at_of(&dir, "a1"), None);
}

/// Scenario: the holder is already stamped gone under the connected account
/// and the census names the activity.
///
/// Expected behaviour: the activity stays and the holder is live again.
#[test]
fn a_census_naming_a_departed_holder_of_the_connected_account_revives_it() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine_with(&dir, &["a1", "a2"]);
    {
        let c = conn(&dir);
        c.execute("UPDATE ride_sources SET account_ref = 'acct-a'", [])
            .expect("name the account");
        c.execute(
            "INSERT OR REPLACE INTO library_sources (kind, account_ref, enabled, added_at)
             VALUES ('intervals', 'acct-a', 1, 0)",
            [],
        )
        .expect("connect acct-a");
    }
    depart_intervals_holder(&dir, "a1");
    keep_original_from(&dir, "a1", "intervals");

    let removed = engine.reconcile_against_census(&census(&["a1", "a2"]), "9999-12-31");

    assert!(removed.is_empty(), "removed {removed:?}");
    assert_eq!(gone_at_of(&dir, "a1"), None);
}
