//! The retired-versus-current map read: each retired section with its newest
//! decodable line, every catalogue row visible or not, and the pairs between
//! them with the reason for each.

use crate::persistence::PersistentEngine;
use crate::persistence::codec;
use crate::persistence::sections::retired_map::GROUND_COMPARES;
use crate::{FfiRetiredMapData, FfiRetiredPairLink};
use rusqlite::params;
use tempfile::TempDir;
use tracematch::GpsPoint;

fn ride(longitude: f64) -> Vec<GpsPoint> {
    (0..40)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.000_1,
            longitude,
            elevation: None,
        })
        .collect()
}

fn insert_section(engine: &PersistentEngine, id: &str, line: &[GpsPoint]) {
    let bounds = tracematch::geo_utils::compute_bounds(line);
    engine
        .db
        .execute(
            "INSERT INTO sections
                 (id, section_type, name, sport_type, polyline_blob, distance_meters,
                  representative_activity_id, rep_start_index, rep_end_index,
                  geometry_source, created_at, is_user_defined,
                  bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES (?, 'auto', ?, 'Ride', ?, 1200.0, 'a1', 0, 12, 'exact',
                     '2026-01-01T00:00:00Z', 0, ?, ?, ?, ?)",
            params![
                id,
                format!("Name of {id}"),
                codec::serialize_track_points(line),
                bounds.min_lat,
                bounds.max_lat,
                bounds.min_lng,
                bounds.max_lng,
            ],
        )
        .expect("insert the section");
}

/// A library holding one stored ride and one auto section, `s_old`, on the
/// ride's first stretch.
fn library(dir: &TempDir, name: &str) -> PersistentEngine {
    let path = dir.path().join(name);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .add_activity("a1".into(), ride(7.0), "Ride".into())
        .expect("add_activity");
    insert_section(&engine, "s_old", &ride(7.0)[0..12]);
    engine
}

/// Take `section_id` out of the catalogue and record how it left.
fn retire(engine: &PersistentEngine, section_id: &str, kind: &str, details: &str) {
    engine
        .db
        .execute("DELETE FROM sections WHERE id = ?", [section_id])
        .expect("retire the section");
    engine
        .db
        .execute(
            "INSERT INTO section_history (section_id, at, kind, details)
             VALUES (?, '2026-02-01 00:00:00', ?, ?)",
            params![section_id, kind, details],
        )
        .expect("the departure");
}

/// Bring the stored ground pairs level, as the background worker does, and say
/// how many passes wrote.
///
/// Takes the serial guard: a level writes against the process-wide install
/// counter, and a serial test that opens or wipes an engine moves it, so a
/// level running beside one is refused with `InvalidQuery`.
fn level_passes(engine: &PersistentEngine) -> usize {
    let _serial = crate::test_globals::serial_global_state();
    engine
        .level_retired_pairs()
        .expect("level the ground pairs")
}

/// Level the ground pairs and drop the read cache, so the next read sees them.
fn level(engine: &PersistentEngine) {
    level_passes(engine);
    crate::persistence::read_cache::clear();
}

fn pairs_of(data: &FfiRetiredMapData) -> Vec<(String, String, FfiRetiredPairLink)> {
    data.pairs
        .iter()
        .map(|p| (p.retired_id.clone(), p.current_id.clone(), p.link))
        .collect()
}

/// Scenario: the cutover retired a section, the detector cut a live section
/// over the same stretch, and a third live section lies on another corridor.
/// Expected behaviour: the retired and the overlapping live section pair as
/// `ground` with the overlap measured, both carry their lines, the far
/// section pairs with nothing, and the far section was never compared.
#[test]
fn a_retired_line_pairs_with_the_live_section_on_its_ground_and_skips_the_far_one() {
    let dir = TempDir::new().expect("tempdir");
    let engine = library(&dir, "ground-pair.db");
    engine.archive_current_catalogue().expect("archive");
    retire(&engine, "s_old", "dissolved", "{}");
    insert_section(&engine, "s_new", &ride(7.0)[0..14]);
    insert_section(&engine, "s_far", &ride(7.5)[0..12]);

    GROUND_COMPARES.with(|c| c.set(0));
    level(&engine);
    let data = engine.retired_map_data();

    assert_eq!(data.retired.len(), 1);
    assert_eq!(data.retired[0].section.section_id, "s_old");
    assert!(
        data.retired[0]
            .encoded_polyline
            .as_ref()
            .is_some_and(|line| !line.is_empty()),
        "the newest stored version draws"
    );
    let mut ids: Vec<&str> = data.current.iter().map(|c| c.id.as_str()).collect();
    ids.sort_unstable();
    assert_eq!(ids, vec!["s_far", "s_new"]);
    assert!(data.current.iter().all(|c| !c.encoded_polyline.is_empty()));
    assert_eq!(
        pairs_of(&data),
        vec![("s_old".into(), "s_new".into(), FfiRetiredPairLink::Ground)]
    );
    assert!(data.pairs[0].overlap.is_some_and(|o| o > 0.6));
    assert_eq!(
        GROUND_COMPARES.with(std::cell::Cell::get),
        1,
        "the bounding-box prefilter keeps the far section out of the comparison"
    );
}

/// Scenario: a retired section was archived with its visit count, and a live
/// section sits on its ground with a stored length and visit count.
/// Expected behaviour: the live row carries its distance and visits, and the
/// retired section carries the visits its archived state recorded, or the
/// ones its retirement event recorded when that names them.
#[test]
fn both_sides_of_the_comparison_carry_a_distance_and_a_visit_count() {
    let dir = TempDir::new().expect("tempdir");
    let engine = library(&dir, "counts.db");
    engine
        .db
        .execute("UPDATE sections SET visit_count = 9 WHERE id = 's_old'", [])
        .expect("visits on the old section");
    engine.archive_current_catalogue().expect("archive");
    retire(&engine, "s_old", "dissolved", "{}");
    insert_section(&engine, "s_new", &ride(7.0)[0..14]);
    engine
        .db
        .execute("UPDATE sections SET visit_count = 4 WHERE id = 's_new'", [])
        .expect("visits on the new section");

    let data = engine.retired_map_data();

    let current = data.current.iter().find(|c| c.id == "s_new").expect("row");
    assert_eq!(current.visit_count, 4);
    assert!((current.distance_meters - 1200.0).abs() < 1e-9);
    assert_eq!(data.retired[0].section.visit_count, Some(9));

    engine
        .db
        .execute(
            "UPDATE section_history SET details = '{\"visit_count\": 11}'
             WHERE section_id = 's_old' AND kind = 'dissolved'",
            [],
        )
        .expect("the departure names its visits");
    let named = engine.retired_map_data();
    assert_eq!(named.retired[0].section.visit_count, Some(11));
}
