//! A ride the athlete attaches to a section by hand is cut at the relaxed bar,
//! every traversal it makes is written, and the attachment is a record the
//! junction rebuilds honour: a trim, a reset or a merge re-cuts it at the same
//! relaxed bar instead of dropping it at the strict one. A ride the relaxed bar
//! no longer reaches leaves, and the edit names it.

use rusqlite::params;
use tracematch::GpsPoint;

use crate::persistence::PersistentEngine;
use crate::sections::CreateSectionParams;

const POINTS: usize = 200;
const STEP_DEG: f64 = 0.0001;
const LAT: f64 = 46.2;
const LNG: f64 = 7.3;

/// Metres to degrees of longitude at the test latitude.
fn east(metres: f64) -> f64 {
    metres / (111_320.0 * LAT.to_radians().cos())
}

/// A straight line north, about 2.2 km, one point every 11 m.
fn line() -> Vec<GpsPoint> {
    (0..POINTS)
        .map(|i| GpsPoint::new(LAT + i as f64 * STEP_DEG, LNG))
        .collect()
}

/// Ground north of the line's start from point `from` to `to`, `offset` metres
/// east of it, with points in the order given.
fn leg(from: i64, to: i64, offset: f64) -> Vec<GpsPoint> {
    let step = if to >= from { 1 } else { -1 };
    let mut points = Vec::new();
    let mut i = from;
    loop {
        points.push(GpsPoint::new(LAT + i as f64 * STEP_DEG, LNG + east(offset)));
        if i == to {
            break;
        }
        i += step;
    }
    points
}

/// One pass along the whole line, with ground before and after it.
fn ride(offset: f64) -> Vec<GpsPoint> {
    leg(-40, POINTS as i64 + 40, offset)
}

/// An engine holding the line as a section, custom (cut from a source ride) or
/// detected, and nothing else attached to it.
fn engine_with_section(custom: bool) -> (PersistentEngine, String) {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let polyline = line();
    if custom {
        engine
            .add_activity("source".into(), polyline.clone(), "Ride".into())
            .unwrap();
    }
    let id = engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".into(),
            polyline: polyline.clone(),
            distance_meters: tracematch::matching::calculate_route_distance(&polyline),
            name: Some("Long straight".into()),
            source_activity_id: custom.then(|| "source".to_string()),
            start_index: custom.then_some(0),
            end_index: custom.then_some(POINTS as u32 - 1),
        })
        .unwrap();
    (engine, id)
}

fn add_ride(engine: &mut PersistentEngine, id: &str, track: Vec<GpsPoint>) {
    engine
        .add_activity(id.into(), track, "Ride".into())
        .unwrap();
}

/// Drop what the strict scan attached on adding the ride, so the force-match
/// is what writes the pair.
fn detach(engine: &PersistentEngine, section_id: &str, activity_id: &str) {
    engine
        .db
        .execute(
            "DELETE FROM section_activities WHERE section_id = ? AND activity_id = ?",
            params![section_id, activity_id],
        )
        .unwrap();
}

fn rows(engine: &PersistentEngine, section_id: &str, activity_id: &str) -> Vec<(u32, u32)> {
    let mut stmt = engine
        .db
        .prepare(
            "SELECT start_index, end_index FROM section_activities
             WHERE section_id = ? AND activity_id = ? ORDER BY start_index",
        )
        .unwrap();
    stmt.query_map(params![section_id, activity_id], |r| {
        Ok((r.get(0)?, r.get(1)?))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

fn is_forced(engine: &PersistentEngine, section_id: &str, activity_id: &str) -> bool {
    engine
        .db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM section_forced_matches
             WHERE section_id = ? AND activity_id = ?)",
            params![section_id, activity_id],
            |r| r.get(0),
        )
        .expect("the force-match record is readable")
}

/// The strict matcher keeps nothing past 50 m off the line; the relaxed
/// bar is 2.5 times the 200 m proximity threshold.
const PAST_STRICT: f64 = 300.0;

#[test]
fn a_forced_ride_keeps_its_row_through_a_reset_of_the_bounds() {
    let (mut engine, sid) = engine_with_section(false);
    add_ride(&mut engine, "wide", ride(PAST_STRICT));
    assert!(engine.rematch_activity_to_section("wide", &sid).unwrap());
    engine.trim_section(&sid, 20, 180).unwrap();

    let departed = engine.reset_section_bounds(&sid).unwrap();

    assert!(departed.is_empty(), "{departed:?}");
    assert_eq!(rows(&engine, &sid, "wide").len(), 1);
}

#[test]
fn a_merge_re_cuts_the_forced_rides_of_both_sections_onto_the_one_kept() {
    let (mut engine, primary) = engine_with_section(true);
    let donor_line = line()[20..180].to_vec();
    let donor = engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".into(),
            polyline: donor_line.clone(),
            distance_meters: tracematch::matching::calculate_route_distance(&donor_line),
            name: Some("Middle".into()),
            source_activity_id: Some("source".into()),
            start_index: Some(20),
            end_index: Some(179),
        })
        .unwrap();
    add_ride(&mut engine, "wide", ride(PAST_STRICT));
    assert!(engine.rematch_activity_to_section("wide", &donor).unwrap());

    engine.merge_user_sections(&primary, &donor).unwrap();

    assert_eq!(rows(&engine, &primary, "wide").len(), 1);
    assert!(is_forced(&engine, &primary, "wide"));
    assert!(!is_forced(&engine, &donor, "wide"));
}

/// An auto section on the line with the one ride that traced it, the way a
/// detection apply writes it.
fn detected_line() -> tracematch::FrequentSection {
    let polyline = line();
    let distance = tracematch::matching::calculate_route_distance(&polyline);
    tracematch::FrequentSection {
        id: "auto-line".into(),
        name: None,
        sport_type: "Ride".into(),
        polyline: polyline.clone(),
        representative_activity_id: "source".into(),
        representative_range: None,
        representative_reversed: false,
        activity_ids: vec!["source".into()],
        activity_portions: vec![tracematch::SectionPortion {
            activity_id: "source".into(),
            start_index: 0,
            end_index: POINTS as u32 - 1,
            distance_meters: distance,
            direction: tracematch::Direction::Same,
        }],
        visit_count: 1,
        distance_meters: distance,
        activity_traces: Default::default(),
        confidence: 0.8,
        observation_count: 1,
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
    }
}

fn apply_detected_line(engine: &mut PersistentEngine) {
    engine.sections.retain(|s| s.is_user_defined);
    engine.sections.push(detected_line().into());
    engine.save_sections_with_events(&[]).unwrap();
}

#[test]
fn a_ride_forced_onto_an_auto_section_keeps_its_row_through_a_detection_apply() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    add_ride(&mut engine, "source", line());
    add_ride(&mut engine, "wide", ride(PAST_STRICT));
    apply_detected_line(&mut engine);
    assert!(rows(&engine, "auto-line", "wide").is_empty());
    assert!(
        engine
            .rematch_activity_to_section("wide", "auto-line")
            .unwrap()
    );
    let forced_rows = rows(&engine, "auto-line", "wide");
    assert_eq!(forced_rows.len(), 1);

    apply_detected_line(&mut engine);

    assert_eq!(rows(&engine, "auto-line", "wide"), forced_rows);
    assert!(is_forced(&engine, "auto-line", "wide"));
    assert_eq!(rows(&engine, "auto-line", "source").len(), 1);

    apply_detected_line(&mut engine);
    assert_eq!(rows(&engine, "auto-line", "wide"), forced_rows);
}

#[test]
fn an_excluded_forced_ride_stays_excluded_through_a_detection_apply() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    add_ride(&mut engine, "source", line());
    add_ride(&mut engine, "wide", ride(PAST_STRICT));
    apply_detected_line(&mut engine);
    assert!(
        engine
            .rematch_activity_to_section("wide", "auto-line")
            .unwrap()
    );
    engine
        .exclude_activity_from_section("auto-line", "wide")
        .unwrap();

    apply_detected_line(&mut engine);

    let excluded: Vec<bool> = engine
        .db
        .prepare("SELECT excluded FROM section_activities WHERE section_id = 'auto-line' AND activity_id = 'wide'")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(excluded, vec![true]);
}

/// Scenario: a section is pinned at its stored geometry, then a ride is
/// attached by hand. The line is unchanged, so the pin must survive: a restore
/// replays the attachment and would otherwise lose the pin.
#[test]
fn attaching_a_ride_keeps_the_sections_pin() {
    let (mut engine, sid) = engine_with_section(true);
    add_ride(&mut engine, "near", ride(0.0));
    engine.trim_section(&sid, 20, 180).unwrap();
    let version: i64 = engine
        .db
        .query_row(
            "SELECT MAX(version) FROM section_geometry WHERE section_id = ?",
            params![sid],
            |r| r.get(0),
        )
        .unwrap();
    engine.revert_section_to_version(&sid, version).unwrap();
    assert_eq!(engine.pinned_section_version(&sid), Some(version));
    detach(&engine, &sid, "near");

    assert!(engine.rematch_activity_to_section("near", &sid).unwrap());

    assert_eq!(engine.pinned_section_version(&sid), Some(version));
}

/// Retire a section the way a delete does, settling the memory state after.
fn retire(engine: &mut PersistentEngine, section_id: &str) {
    let freed = engine
        .in_write_txn(|e| e.retire_section_to_ledger(section_id, "dissolved", None))
        .unwrap();
    engine.finish_retirement(section_id, &freed);
}

/// Add a ride along the section and attach it by hand.
fn attach_ride(engine: &mut PersistentEngine, section_id: &str, id: &str) {
    add_ride(engine, id, ride(0.0));
    detach(engine, section_id, id);
    assert!(engine.rematch_activity_to_section(id, section_id).unwrap());
}

fn restore_newest_archived(engine: &mut PersistentEngine, section_id: &str) {
    let version = crate::persistence::sections::history::pooled::restorable_version_of(
        &engine.db, section_id,
    )
    .expect("an archived state")
    .0;
    engine
        .revert_section_to_version(section_id, version)
        .unwrap();
}

/// Scenario: a section is retired and restored, then trimmed, renamed and
/// given an excluded ride, retired again and restored again.
/// Expected behaviour: the second restore returns the trimmed line, the new
/// name and the exclusion, not the state of the first retirement.
#[test]
fn a_second_restore_brings_back_the_state_the_section_left_in() {
    let (mut engine, sid) = engine_with_section(true);
    attach_ride(&mut engine, &sid, "kept");
    attach_ride(&mut engine, &sid, "bad");

    retire(&mut engine, &sid);
    restore_newest_archived(&mut engine, &sid);

    engine.trim_section(&sid, 20, 180).unwrap();
    engine.set_section_name(&sid, Some("Dam wall")).unwrap();
    engine
        .set_section_exclusion(&sid, "bad", None, true)
        .unwrap();
    let trimmed = engine.stored_section_polyline(&sid).unwrap();

    retire(&mut engine, &sid);
    restore_newest_archived(&mut engine, &sid);

    assert!(
        engine.stored_section_polyline(&sid).unwrap() == trimmed,
        "the restored line is not the trimmed one"
    );
    assert_eq!(
        crate::persistence::sections::naming::pooled::section_name(&engine.db, &sid).as_deref(),
        Some("Dam wall")
    );
    let excluded: Vec<String> = engine
        .db
        .prepare(
            "SELECT DISTINCT activity_id FROM section_activities
             WHERE section_id = ? AND excluded = 1",
        )
        .unwrap()
        .query_map(params![sid], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(excluded, vec!["bad".to_string()]);
}

/// Scenario: a section with an excluded ride is retired once and restored.
/// Expected behaviour: the exclusion comes back with the first restore.
#[test]
fn a_first_restore_keeps_the_excluded_ride_excluded() {
    let (mut engine, sid) = engine_with_section(true);
    attach_ride(&mut engine, &sid, "kept");
    attach_ride(&mut engine, &sid, "bad");
    engine
        .set_section_exclusion(&sid, "bad", None, true)
        .unwrap();

    retire(&mut engine, &sid);
    restore_newest_archived(&mut engine, &sid);

    let excluded: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_activities
             WHERE section_id = ? AND activity_id = 'bad' AND excluded = 1",
            params![sid],
            |r| r.get(0),
        )
        .unwrap();
    assert!(excluded > 0);
}

/// Scenario: a section with an excluded ride is retired and restored, the ride
/// is included again, and the section is retired and restored a second time.
/// Expected behaviour: the second departure held no exclusion, so the ride
/// stays included rather than the first departure's list coming back.
#[test]
fn a_second_restore_does_not_replay_an_older_exclusion() {
    let (mut engine, sid) = engine_with_section(true);
    attach_ride(&mut engine, &sid, "kept");
    attach_ride(&mut engine, &sid, "bad");
    engine
        .set_section_exclusion(&sid, "bad", None, true)
        .unwrap();
    retire(&mut engine, &sid);
    restore_newest_archived(&mut engine, &sid);
    engine
        .set_section_exclusion(&sid, "bad", None, false)
        .unwrap();

    retire(&mut engine, &sid);
    restore_newest_archived(&mut engine, &sid);

    let excluded: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_activities
             WHERE section_id = ? AND activity_id = 'bad' AND excluded = 1",
            params![sid],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(excluded, 0);
}
