//! The section side reads that answer from committed rows: the ledger, the
//! map layer, the line and the performance derivations. Each one used to take
//! the engine write lock, so a sync page or a detection apply in flight held
//! the section screen for the length of its write.

use super::*;
use crate::test_globals::{seeded_global_engine, serial_global_state};

/// A custom section on the seeded library, a second one lying over an auto
/// section's ground, a pin, an exclusion and a split birth in the ledger: every
/// read below has something to answer with.
fn seeded_catalogue() -> (tempfile::TempDir, Arc<SectionManager>, String) {
    let tmp = seeded_global_engine();
    let sections = SectionManager::new();
    let id = sections
        .create("Ride".into(), Some("Climb".into()), "a0".into(), 0, 7)
        .unwrap();
    crate::with_persistent_engine(|e| {
        e.db.execute(
            "INSERT INTO sections (id, section_type, name, sport_type, distance_meters,
                                   polyline_json, polyline_blob, representative_activity_id,
                                   rep_start_index, rep_end_index, visit_count, activity_count,
                                   bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             SELECT 'auto_1', 'auto', 'Lower', 'Ride', distance_meters, polyline_json,
                    polyline_blob, representative_activity_id, rep_start_index, rep_end_index,
                    3, 3, bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng
             FROM sections WHERE id = ?1",
            rusqlite::params![id],
        )
        .unwrap();
        e.db.execute(
            "INSERT INTO section_history (section_id, at, kind, details)
             VALUES ('auto_1', datetime('now'), 'formed',
                     '{\"split_from\":\"parent_1\",\"discriminator\":\"north\"}')",
            [],
        )
        .unwrap();
        e.db.execute(
            "INSERT INTO section_history (section_id, at, kind, details)
             VALUES ('auto_gone', datetime('now'), 'merged', '{\"into\":\"auto_1\"}')",
            [],
        )
        .unwrap();
        let points: Vec<crate::GpsPoint> = (0..8)
            .map(|i| crate::GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
            .collect();
        let version = e.record_section_geometry(&id, &points, true, None).unwrap();
        assert!(e.pin_section_geometry(&id, version).unwrap());
    })
    .unwrap();
    (tmp, sections, id)
}

#[test]
fn test_performance_derivations_match_the_engine() {
    let _guard = serial_global_state();
    let (_tmp, sections, _id) = seeded_catalogue();

    assert_eq!(
        format!(
            "{:?}",
            sections.get_workout_sections("Ride".into(), 5).unwrap()
        ),
        format!(
            "{:?}",
            crate::with_persistent_engine(|e| e.get_workout_sections_for_sport("Ride", 5)).unwrap()
        )
    );
}
