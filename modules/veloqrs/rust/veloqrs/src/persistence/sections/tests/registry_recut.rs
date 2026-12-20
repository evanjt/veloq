//! A section that kept its line through several arrivals holds rows cut over
//! the line each arrival was counted on. The registry is the source the rows
//! are written from, so the repair re-cuts the registry's own members over the
//! row's line.
//!
//! Scenario: a registered section whose member holds a pass cut over another
//! line (other indices, opposite direction).
//! Expected behaviour: the member's portions equal a fresh cut over the
//! section's line, the stored rows follow, and a second run changes nothing.

use tracematch::GpsPoint;

use crate::persistence::PersistentEngine;

const LAT: f64 = 46.2;
const LNG: f64 = 7.3;
const STEP_DEG: f64 = 0.0001;
const POINTS: usize = 200;
const SECTION: &str = "kept-line";

fn northbound() -> Vec<GpsPoint> {
    (0..POINTS)
        .map(|i| GpsPoint::new(LAT + i as f64 * STEP_DEG, LNG))
        .collect()
}

fn stale_portion(activity: &str) -> tracematch::SectionPortion {
    tracematch::SectionPortion {
        activity_id: activity.into(),
        start_index: 40,
        end_index: 120,
        distance_meters: 500.0,
        direction: tracematch::Direction::Reverse,
    }
}

fn engine_with_stale_member() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    for id in ["m1", "m2"] {
        engine
            .add_activity(id.into(), northbound(), "Ride".into())
            .unwrap();
    }
    let polyline = northbound();
    let distance = tracematch::matching::calculate_route_distance(&polyline);
    let fresh = tracematch::track_portions("m2", &northbound(), &polyline, &engine.section_config);
    let mut portions = vec![stale_portion("m1")];
    portions.extend(fresh);
    engine
        .sections
        .push(std::sync::Arc::new(tracematch::FrequentSection {
            id: SECTION.into(),
            name: None,
            sport_type: "Ride".into(),
            polyline,
            representative_activity_id: "m2".into(),
            representative_range: Some((0, POINTS as u32 - 1)),
            representative_reversed: false,
            activity_ids: vec!["m1".into(), "m2".into()],
            activity_portions: portions,
            visit_count: 2,
            distance_meters: distance,
            activity_traces: Default::default(),
            confidence: 0.8,
            observation_count: 2,
            average_spread: 10.0,
            point_density: vec![1; POINTS],
            scale: Some("medium".to_string()),
            is_user_defined: false,
            stability: 1.0,
            version: 1,
            updated_at: None,
            created_at: None,
            elevation_gain_m: None,
            avg_grade_percent: None,
            enrichment: Default::default(),
            rank: None,
        }));
    engine.save_sections_with_events(&[]).unwrap();
    engine.section_identity_reseed();
    engine
}

fn registry_spans(engine: &PersistentEngine, activity: &str) -> Vec<(u32, u32, String)> {
    engine
        .section_identity_payload(SECTION)
        .expect("the registry holds the section")
        .activity_portions
        .iter()
        .filter(|p| p.activity_id == activity)
        .map(|p| (p.start_index, p.end_index, p.direction.to_string()))
        .collect()
}

fn stored_spans(engine: &PersistentEngine, activity: &str) -> Vec<(u32, u32)> {
    let mut stmt = engine
        .db
        .prepare(
            "SELECT start_index, end_index FROM section_activities
             WHERE section_id = ? AND activity_id = ? ORDER BY start_index",
        )
        .unwrap();
    stmt.query_map(rusqlite::params![SECTION, activity], |r| {
        Ok((r.get(0)?, r.get(1)?))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

#[test]
fn a_member_cut_over_another_line_is_re_cut_over_the_sections_own() {
    let mut engine = engine_with_stale_member();
    assert_eq!(registry_spans(&engine, "m1")[0].0, 40);
    let expected: Vec<_> =
        tracematch::track_portions("m1", &northbound(), &northbound(), &engine.section_config)
            .iter()
            .map(|p| (p.start_index, p.end_index, p.direction.to_string()))
            .collect();
    assert!(!expected.is_empty());

    let changed = engine.recut_registry_portions();

    assert_eq!(changed, 1);
    assert_eq!(registry_spans(&engine, "m1"), expected);
    assert_eq!(
        stored_spans(&engine, "m1"),
        expected.iter().map(|e| (e.0, e.1)).collect::<Vec<_>>(),
        "the stored rows follow the registry"
    );
}

#[test]
fn a_second_run_changes_nothing_and_keeps_every_member() {
    let mut engine = engine_with_stale_member();
    engine.recut_registry_portions();
    let after_first = (registry_spans(&engine, "m1"), registry_spans(&engine, "m2"));

    assert_eq!(engine.recut_registry_portions(), 0);

    assert_eq!(
        after_first,
        (registry_spans(&engine, "m1"), registry_spans(&engine, "m2"))
    );
    assert_eq!(
        engine
            .section_identity_payload(SECTION)
            .unwrap()
            .activity_ids,
        vec!["m1", "m2"]
    );
}

#[test]
fn a_member_whose_track_does_not_read_keeps_its_portions() {
    let mut engine = engine_with_stale_member();
    engine
        .db
        .execute("DELETE FROM gps_tracks WHERE activity_id = 'm1'", [])
        .unwrap();
    engine.clear_memory_caches();

    assert_eq!(engine.recut_registry_portions(), 0);

    assert_eq!(registry_spans(&engine, "m1")[0].0, 40);
}

#[test]
fn the_repair_runs_once_per_install() {
    let mut engine = engine_with_stale_member();

    assert!(engine.recut_registry_portions_once());
    assert!(!engine.recut_registry_portions_once());
}

fn standing_rank_marks(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row(
            "SELECT (SELECT count(*) FROM section_rank_dirty)
                  + (SELECT count(*) FROM section_rank_dirty_activity)",
            [],
            |r| r.get(0),
        )
        .unwrap()
}

/// Scenario: the re-cut rewrites a section's stored rows, which takes the
/// section's stored ranking inputs with them.
/// Expected behaviour: the inputs are written again as the re-cut ends, so no
/// section is left marked and without its inputs.
#[test]
fn a_re_cut_leaves_no_section_waiting_for_its_ranking_inputs() {
    let mut engine = engine_with_stale_member();
    engine.refresh_section_rank_inputs();
    assert_eq!(standing_rank_marks(&engine), 0);

    assert_eq!(engine.recut_registry_portions(), 1);

    assert_eq!(standing_rank_marks(&engine), 0);
}

/// Scenario: a member whose stored pass has the span and direction of a fresh
/// cut, and a distance that differs only in rounding.
/// Expected behaviour: the re-cut leaves it as it is.
#[test]
fn a_pass_differing_only_in_its_stored_distance_is_not_re_cut() {
    let mut engine = engine_with_stale_member();
    engine.recut_registry_portions();
    let section = engine
        .sections
        .iter_mut()
        .find(|s| s.id == SECTION)
        .expect("the section");
    for portion in &mut std::sync::Arc::make_mut(section).activity_portions {
        portion.distance_meters += 2.5;
    }
    engine.save_sections_with_events(&[]).unwrap();
    engine.section_identity_reseed();

    assert_eq!(engine.recut_registry_portions(), 0);
}
