//! A section's stored polyline must stay the slice its anchor columns name.
//!
//! Run: `cargo test --test section -p veloqrs -- section_anchor_geometry::`

use rusqlite::{Connection, params};
use tempfile::TempDir;
use tracematch::GpsPoint;
use tracematch::matching::calculate_route_distance;
use veloqrs::PersistentEngine;
use veloqrs::sections::CreateSectionParams;

const ACTIVITY_ID: &str = "act-anchor";

fn straight_track(points: usize) -> Vec<GpsPoint> {
    (0..points)
        .map(|i| GpsPoint::new(46.2 + i as f64 * 0.0001, 7.35))
        .collect()
}

fn stored_anchor(db: &Connection, section_id: &str) -> (String, u32, u32) {
    db.query_row(
        "SELECT source_activity_id, start_index, end_index FROM sections WHERE id = ?",
        params![section_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .expect("anchor columns")
}

fn stored_polyline(engine: &mut PersistentEngine, section_id: &str) -> Vec<GpsPoint> {
    engine
        .get_section_by_id(section_id)
        .expect("section")
        .polyline
}

fn assert_anchor_matches_geometry(engine: &mut PersistentEngine, db: &Connection, id: &str) {
    let (activity_id, start, end) = stored_anchor(db, id);
    let track = engine.get_gps_track(&activity_id).expect("source track");
    let slice = &track[start as usize..=end as usize];
    let polyline = stored_polyline(engine, id);

    assert_eq!(slice.len(), polyline.len(), "anchor range length");
    // Stored tracks are quantised by the point codec, so compare within a centimetre.
    for (a, b) in slice.iter().zip(polyline.iter()) {
        assert!((a.latitude - b.latitude).abs() < 1e-7, "latitude drift");
        assert!((a.longitude - b.longitude).abs() < 1e-7, "longitude drift");
    }
}

#[test]
fn trim_and_expand_keep_the_anchor_matching_the_polyline() {
    let tmp = TempDir::new().expect("temp dir");
    let path = tmp.path().join("anchor.db");
    let path_str = path.to_str().unwrap().to_string();

    let mut engine = PersistentEngine::new(&path_str).expect("engine");
    let track = straight_track(400);
    engine
        .add_activity(ACTIVITY_ID.to_string(), track.clone(), "Ride".to_string())
        .expect("add activity");

    let polyline = track[100..=200].to_vec();
    let section_id = engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".to_string(),
            distance_meters: calculate_route_distance(&polyline),
            polyline,
            name: Some("Anchor".to_string()),
            source_activity_id: Some(ACTIVITY_ID.to_string()),
            start_index: Some(100),
            end_index: Some(200),
        })
        .expect("create section");

    let db = Connection::open(&path).expect("raw open");
    assert_anchor_matches_geometry(&mut engine, &db, &section_id);

    engine.trim_section(&section_id, 10, 60).expect("trim");
    assert_eq!(
        stored_anchor(&db, &section_id),
        (ACTIVITY_ID.to_string(), 110, 160)
    );
    assert_anchor_matches_geometry(&mut engine, &db, &section_id);

    engine
        .expand_section_bounds(&section_id, ACTIVITY_ID, 50, 250)
        .expect("expand");
    assert_eq!(
        stored_anchor(&db, &section_id),
        (ACTIVITY_ID.to_string(), 50, 250)
    );
    assert_anchor_matches_geometry(&mut engine, &db, &section_id);

    engine
        .trim_section(&section_id, 5, 105)
        .expect("trim again");
    assert_eq!(
        stored_anchor(&db, &section_id),
        (ACTIVITY_ID.to_string(), 55, 155)
    );
    assert_anchor_matches_geometry(&mut engine, &db, &section_id);

    engine.reset_section_bounds(&section_id).expect("reset");
    assert_eq!(
        stored_anchor(&db, &section_id),
        (ACTIVITY_ID.to_string(), 100, 200)
    );
    assert_anchor_matches_geometry(&mut engine, &db, &section_id);
}

const OTHER_ACTIVITY_ID: &str = "act-other";

fn stored_reference(
    db: &Connection,
    section_id: &str,
) -> (Option<String>, Option<u32>, Option<u32>, String) {
    db.query_row(
        "SELECT representative_activity_id, rep_start_index, rep_end_index, geometry_source
         FROM sections WHERE id = ?",
        params![section_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )
    .expect("reference columns")
}

/// A custom section cut from `ACTIVITY_ID[100..=200]`, beside a second ride.
fn cut_section(
    name: &str,
) -> (
    TempDir,
    String,
    PersistentEngine,
    Vec<GpsPoint>,
    Vec<GpsPoint>,
) {
    let tmp = TempDir::new().expect("temp dir");
    let path = tmp.path().join(format!("{name}.db"));
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let track = straight_track(400);
    // The second ride runs the same road at half the point spacing.
    let other: Vec<GpsPoint> = (0..800)
        .map(|i| GpsPoint::new(46.2 + i as f64 * 0.00005, 7.35))
        .collect();
    engine
        .add_activity(ACTIVITY_ID.to_string(), track.clone(), "Ride".to_string())
        .expect("add activity");
    engine
        .add_activity(
            OTHER_ACTIVITY_ID.to_string(),
            other.clone(),
            "Ride".to_string(),
        )
        .expect("add other activity");
    let polyline = track[100..=200].to_vec();
    let section_id = engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".to_string(),
            distance_meters: calculate_route_distance(&polyline),
            polyline,
            name: Some(name.to_string()),
            source_activity_id: Some(ACTIVITY_ID.to_string()),
            start_index: Some(100),
            end_index: Some(200),
        })
        .expect("create section");
    (tmp, section_id, engine, track, other)
}

/// The line a reader gets once the cached blob is gone: only the reference
/// triple is left to rebuild from.
fn line_with_blob_cleared(
    engine: PersistentEngine,
    tmp: &TempDir,
    name: &str,
    section_id: &str,
) -> Vec<GpsPoint> {
    drop(engine);
    let path = tmp.path().join(format!("{name}.db"));
    let db = Connection::open(&path).expect("raw open");
    db.execute(
        "UPDATE sections SET polyline_blob = NULL, polyline_json = NULL WHERE id = ?",
        params![section_id],
    )
    .expect("clear the blob");
    let mut reopened = PersistentEngine::new(path.to_str().unwrap()).expect("reopen");
    reopened.load().expect("load");
    stored_polyline(&mut reopened, section_id)
}

fn assert_same_line(want: &[GpsPoint], got: &[GpsPoint]) {
    assert_eq!(want.len(), got.len(), "line length");
    for (a, b) in want.iter().zip(got) {
        assert!((a.latitude - b.latitude).abs() < 1e-7, "latitude drift");
        assert!((a.longitude - b.longitude).abs() < 1e-7, "longitude drift");
    }
}

#[test]
fn trim_moves_the_reference_triple_with_the_line() {
    let (tmp, id, mut engine, track, _) = cut_section("trim_triple");
    engine.trim_section(&id, 10, 60).expect("trim");

    let db = Connection::open(tmp.path().join("trim_triple.db")).expect("raw open");
    assert_eq!(
        stored_reference(&db, &id),
        (
            Some(ACTIVITY_ID.to_string()),
            Some(110),
            Some(161),
            "exact".to_string()
        )
    );
    let line = line_with_blob_cleared(engine, &tmp, "trim_triple", &id);
    assert_same_line(&track[110..=160], &line);
}

#[test]
fn expand_onto_another_ride_moves_the_reference_triple() {
    let (tmp, id, mut engine, _, other) = cut_section("expand_triple");
    engine
        .expand_section_bounds(&id, OTHER_ACTIVITY_ID, 80, 440)
        .expect("expand");

    let db = Connection::open(tmp.path().join("expand_triple.db")).expect("raw open");
    assert_eq!(
        stored_reference(&db, &id),
        (
            Some(OTHER_ACTIVITY_ID.to_string()),
            Some(80),
            Some(441),
            "exact".to_string()
        )
    );
    let line = line_with_blob_cleared(engine, &tmp, "expand_triple", &id);
    assert_same_line(&other[80..=440], &line);
}

fn is_user_defined(db: &Connection, section_id: &str) -> i64 {
    db.query_row(
        "SELECT is_user_defined FROM sections WHERE id = ?",
        params![section_id],
        |row| row.get(0),
    )
    .expect("user-defined flag")
}

fn joined(db: &Connection, section_id: &str, activity_id: &str) -> bool {
    let rows: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM section_activities WHERE section_id = ? AND activity_id = ?",
            params![section_id, activity_id],
            |row| row.get(0),
        )
        .expect("junction rows");
    rows > 0
}

/// One detection run, applied the way the app applies one.
fn detect(engine: &mut PersistentEngine) {
    let handle = engine.detect_sections_background();
    let (main, cache_update) = handle.recv_with_cache();
    let (sections, processed_ids) = main.unwrap_or_default();
    engine
        .apply_sections_save_with_cache(sections, cache_update)
        .expect("apply detection");
    engine
        .save_processed_activity_ids(&processed_ids)
        .expect("save processed ids");
    engine.apply_sections_finalize();
}

#[test]
fn set_then_reset_reference_keeps_a_drawn_section_user_made() {
    let (tmp, id, mut engine, track, _) = cut_section("reference_triple");
    engine
        .set_section_reference(&id, OTHER_ACTIVITY_ID)
        .expect("set reference");
    engine
        .reset_section_reference(&id)
        .expect("reset reference");

    let db = Connection::open(tmp.path().join("reference_triple.db")).expect("raw open");
    assert_eq!(
        stored_reference(&db, &id),
        (
            Some(ACTIVITY_ID.to_string()),
            Some(100),
            Some(201),
            "exact".to_string()
        )
    );
    assert_eq!(is_user_defined(&db, &id), 1);

    // A detection run keeps the drawn section in memory only while its flag is
    // set, so a ride recorded after it must still join it.
    detect(&mut engine);
    engine
        .add_activity(
            "act-after-reset".to_string(),
            track.clone(),
            "Ride".to_string(),
        )
        .expect("add activity");
    detect(&mut engine);
    assert!(
        joined(&db, &id, "act-after-reset"),
        "a ride over a drawn section joins it after a reset reference"
    );

    let line = line_with_blob_cleared(engine, &tmp, "reference_triple", &id);
    assert_same_line(&track[100..=200], &line);
}

#[test]
fn revert_to_a_version_writes_the_anchor_of_that_version() {
    let (tmp, id, mut engine, _, _) = cut_section("revert_anchor");
    engine
        .set_section_reference(&id, OTHER_ACTIVITY_ID)
        .expect("set reference");
    let db = Connection::open(tmp.path().join("revert_anchor.db")).expect("raw open");
    assert_eq!(stored_anchor(&db, &id).0, OTHER_ACTIVITY_ID);

    let first = engine
        .section_geometry_versions(&id)
        .iter()
        .map(|v| v.version)
        .min()
        .expect("a version");
    engine
        .revert_section_to_version(&id, first)
        .expect("revert to the first version");

    assert_eq!(stored_anchor(&db, &id), (ACTIVITY_ID.to_string(), 100, 200));
    assert!(
        engine.sections_anchored_to(OTHER_ACTIVITY_ID).is_empty(),
        "the reverted line still hangs on the ride it left"
    );
    assert_eq!(engine.sections_anchored_to(ACTIVITY_ID), vec![id]);
}

#[test]
fn a_drawn_section_demoted_by_an_earlier_reset_is_user_made_on_open() {
    let (tmp, id, engine, _, _) = cut_section("demoted_drawn");
    drop(engine);
    let path = tmp.path().join("demoted_drawn.db");
    let db = Connection::open(&path).expect("raw open");
    db.execute(
        "UPDATE sections SET is_user_defined = 0 WHERE id = ?",
        params![id],
    )
    .expect("demote the drawn row");
    drop(db);

    let mut reopened = PersistentEngine::new(path.to_str().unwrap()).expect("reopen");
    reopened.load().expect("load");

    let db = Connection::open(&path).expect("raw open");
    assert_eq!(is_user_defined(&db, &id), 1);
    assert!(
        reopened
            .get_sections()
            .iter()
            .any(|s| s.id == id && s.is_user_defined),
        "the drawn section is in memory as user-made after an open"
    );
}
