//! Every section writer that changes which laps a section holds, or whether a
//! section is shown at all, leaves `activity_indicators` as a full recompute
//! would write it. The feed and the activity highlights read that table raw,
//! so a writer that skips the refresh shows a record chip for a section that
//! is gone or hidden, and misses the ride that now holds the record.

use rusqlite::params;
use tracematch::GpsPoint;

use crate::persistence::PersistentEngine;
use crate::sections::CreateSectionParams;

const POINTS: usize = 200;
const STEP_DEG: f64 = 0.0001;
const LAT: f64 = 46.2;
const LNG: f64 = 7.3;

/// The three timed rides, oldest first, with the seconds each takes per point.
const RIDES: [(&str, u32, i64); 3] = [
    ("steady", 3, 1_700_000_000),
    ("tempo", 2, 1_700_500_000),
    ("sprint", 1, 1_701_000_000),
];

/// A straight line north, about 2.2 km, one point every 11 m.
fn line() -> Vec<GpsPoint> {
    (0..POINTS)
        .map(|i| GpsPoint::new(LAT + i as f64 * STEP_DEG, LNG))
        .collect()
}

/// The points a ride covers before it reaches the line.
const LEAD_IN: u32 = 40;

/// One pass along the whole line, with ground before and after it.
fn ride() -> Vec<GpsPoint> {
    let lead_in = i64::from(LEAD_IN);
    (-lead_in..POINTS as i64 + lead_in)
        .map(|i| GpsPoint::new(LAT + i as f64 * STEP_DEG, LNG))
        .collect()
}

/// An auto section on the line holding the source and the timed rides, the
/// way a detection apply writes it.
fn detected_line() -> tracematch::FrequentSection {
    let polyline = line();
    let distance = tracematch::matching::calculate_route_distance(&polyline);
    let portion = |id: &str, start: u32| tracematch::SectionPortion {
        activity_id: id.into(),
        start_index: start,
        end_index: start + POINTS as u32 - 1,
        distance_meters: distance,
        direction: tracematch::Direction::Same,
    };
    let mut activity_portions = vec![portion("source", 0)];
    activity_portions.extend(RIDES.iter().map(|(id, _, _)| portion(id, LEAD_IN)));
    tracematch::FrequentSection {
        id: "auto-line".into(),
        name: None,
        sport_type: "Ride".into(),
        polyline: polyline.clone(),
        representative_activity_id: "source".into(),
        representative_range: None,
        representative_reversed: false,
        activity_ids: activity_portions
            .iter()
            .map(|p| p.activity_id.clone())
            .collect(),
        activity_portions,
        visit_count: 4,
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

/// A library of the source ride and the three timed rides, with the line as
/// an auto section first when `detected`, and badges computed from scratch.
pub(super) fn library(detected: bool) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .add_activity("source".into(), line(), "Ride".into())
        .unwrap();
    let track = ride();
    let mut ids = Vec::new();
    let mut times = Vec::new();
    let mut offsets = Vec::new();
    for (id, seconds_per_point, date) in RIDES {
        engine
            .add_activity(id.into(), track.clone(), "Ride".into())
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE activities SET start_date = ? WHERE id = ?",
                params![date, id],
            )
            .unwrap();
        ids.push(id.to_string());
        offsets.push(times.len() as u32);
        times.extend((0..track.len() as u32).map(|i| i * seconds_per_point));
    }
    engine.set_time_streams_flat(&ids, &times, &offsets);
    if detected {
        engine.sections.retain(|s| s.is_user_defined);
        engine.sections.push(detected_line().into());
        engine.save_sections_with_events(&[]).unwrap();
    }
    engine.recompute_activity_indicators().unwrap();
    engine
}

fn custom(engine: &mut PersistentEngine, name: &str, start: usize, end: usize) -> String {
    let polyline = line()[start..=end].to_vec();
    engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".into(),
            polyline: polyline.clone(),
            distance_meters: tracematch::matching::calculate_route_distance(&polyline),
            name: Some(name.into()),
            source_activity_id: Some("source".into()),
            start_index: Some(start as u32),
            end_index: Some(end as u32),
        })
        .unwrap()
}

fn detach(engine: &mut PersistentEngine, section_id: &str, activity_id: &str) {
    engine
        .db
        .execute(
            "DELETE FROM section_activities WHERE section_id = ? AND activity_id = ?",
            params![section_id, activity_id],
        )
        .unwrap();
    engine.recompute_activity_indicators().unwrap();
}

type Badge = (String, String, String, String, String, i64, i64);

/// Every stored badge, without the moment it was computed.
fn badges(engine: &PersistentEngine) -> Vec<Badge> {
    engine
        .db
        .prepare(
            "SELECT activity_id, indicator_type, target_id, target_name, direction,
                    CAST(ROUND(lap_time * 1000) AS INTEGER), trend
             FROM activity_indicators
             ORDER BY activity_id, indicator_type, target_id, direction",
        )
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn badges_on(engine: &PersistentEngine, section_id: &str) -> Vec<Badge> {
    badges(engine)
        .into_iter()
        .filter(|b| b.2 == section_id)
        .collect()
}

fn record_holder(engine: &PersistentEngine, section_id: &str) -> Vec<String> {
    badges_on(engine, section_id)
        .into_iter()
        .filter(|b| b.1 == "section_pr")
        .map(|b| b.0)
        .collect()
}

/// The table as the writer left it is the table a full recompute writes.
fn assert_current(engine: &PersistentEngine, after: &str) {
    let left = badges(engine);
    engine.recompute_activity_indicators().unwrap();
    assert_eq!(left, badges(engine), "stale badges after {after}");
}

#[test]
fn a_merge_moves_the_record_onto_the_kept_section_and_drops_the_donors_badges() {
    let mut engine = library(false);
    let kept = custom(&mut engine, "Long straight", 0, POINTS - 1);
    let donor = custom(&mut engine, "Middle", 20, 179);
    detach(&mut engine, &kept, "sprint");
    assert_eq!(record_holder(&engine, &kept), vec!["tempo"]);
    assert_eq!(record_holder(&engine, &donor), vec!["sprint"]);

    engine.merge_user_sections(&kept, &donor).unwrap();

    assert!(badges_on(&engine, &donor).is_empty());
    assert_eq!(record_holder(&engine, &kept), vec!["sprint"]);
    assert_current(&engine, "a merge");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_merge_gives_back_the_badges_of_a_section_the_donor_had_superseded() {
    let mut engine = library(true);
    let donor = custom(&mut engine, "Long straight", 0, POINTS - 1);
    let kept = custom(&mut engine, "Short middle", 60, 140);
    assert!(badges_on(&engine, "auto-line").is_empty());

    engine.merge_user_sections(&kept, &donor).unwrap();

    assert_eq!(record_holder(&engine, "auto-line"), vec!["sprint"]);
    assert_current(&engine, "a merge that frees a superseded section");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn disabling_a_section_drops_its_badges_and_enabling_it_brings_them_back() {
    let mut engine = library(false);
    let sid = custom(&mut engine, "Long straight", 0, POINTS - 1);
    let earned = badges_on(&engine, &sid);
    assert!(!earned.is_empty());

    engine.disable_section(&sid).unwrap();

    assert!(badges_on(&engine, &sid).is_empty());
    assert_current(&engine, "a disable");

    engine.enable_section(&sid).unwrap();

    assert_eq!(badges_on(&engine, &sid), earned);
    assert_current(&engine, "an enable");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_forced_rematch_of_a_faster_ride_takes_the_record() {
    let mut engine = library(false);
    let sid = custom(&mut engine, "Long straight", 0, POINTS - 1);
    detach(&mut engine, &sid, "sprint");
    assert_eq!(record_holder(&engine, &sid), vec!["tempo"]);

    assert!(engine.rematch_activity_to_section("sprint", &sid).unwrap());

    assert_eq!(record_holder(&engine, &sid), vec!["sprint"]);
    assert_current(&engine, "a forced rematch");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_custom_section_that_supersedes_an_auto_one_takes_its_badges_until_deleted() {
    let mut engine = library(true);
    let earned = badges_on(&engine, "auto-line");
    assert!(!earned.is_empty());

    let sid = custom(&mut engine, "Long straight", 0, POINTS - 1);

    assert!(badges_on(&engine, "auto-line").is_empty());
    assert_current(&engine, "a create that supersedes");

    engine.delete_section(&sid).unwrap();

    assert_eq!(badges_on(&engine, "auto-line"), earned);
    assert_current(&engine, "a delete that restores");
}

fn superseded_by(engine: &PersistentEngine, section_id: &str) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT superseded_by FROM sections WHERE id = ?",
            params![section_id],
            |r| r.get(0),
        )
        .unwrap()
}

/// A custom section over the first half of the line, which covers too little
/// of the auto section to hide it.
fn half_line_custom(engine: &mut PersistentEngine) -> String {
    let sid = custom(engine, "Half straight", 0, POINTS / 2 - 1);
    assert_eq!(superseded_by(engine, "auto-line"), None);
    sid
}

fn assert_hidden_behind(engine: &PersistentEngine, sid: &str, after: &str) {
    assert_eq!(
        superseded_by(engine, "auto-line").as_deref(),
        Some(sid),
        "auto section still live after {after}"
    );
    assert!(
        engine
            .get_section_summaries_by_type(None)
            .iter()
            .all(|s| s.id != "auto-line"),
        "auto section still listed after {after}"
    );
    assert!(badges_on(engine, "auto-line").is_empty());
    assert_current(engine, after);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn expanding_a_custom_section_over_an_auto_one_hides_it() {
    let mut engine = library(true);
    let sid = half_line_custom(&mut engine);

    engine
        .expand_section_bounds(&sid, "steady", LEAD_IN, LEAD_IN + POINTS as u32 - 1)
        .unwrap();

    assert_hidden_behind(&engine, &sid, "an expand");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn resetting_a_custom_section_to_a_longer_original_hides_the_auto_section_it_covers() {
    let mut engine = library(true);
    let sid = custom(&mut engine, "Long straight", 0, POINTS - 1);
    engine.trim_section(&sid, 0, POINTS as u32 / 2 - 1).unwrap();
    engine
        .db
        .execute("UPDATE sections SET superseded_by = NULL", [])
        .unwrap();
    engine.refresh_superseded_ids();

    engine.reset_section_bounds(&sid).unwrap();

    assert_hidden_behind(&engine, &sid, "a reset");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn reverting_a_custom_section_to_a_longer_version_hides_the_auto_section_it_covers() {
    let mut engine = library(true);
    let sid = custom(&mut engine, "Long straight", 0, POINTS - 1);
    engine.trim_section(&sid, 0, POINTS as u32 / 2 - 1).unwrap();
    let longer = engine
        .section_geometry_versions(&sid)
        .first()
        .map(|v| v.version)
        .unwrap();
    engine
        .db
        .execute("UPDATE sections SET superseded_by = NULL", [])
        .unwrap();
    engine.refresh_superseded_ids();

    engine.revert_section_to_version(&sid, longer).unwrap();

    assert_hidden_behind(&engine, &sid, "a revert");
}

#[test]
fn a_refresh_inside_an_open_write_transaction_writes_the_rows() {
    let mut engine = library(false);
    let sid = custom(&mut engine, "Long straight", 0, POINTS - 1);
    let earned = badges_on(&engine, &sid);
    assert!(!earned.is_empty());
    engine
        .db
        .execute(
            "DELETE FROM activity_indicators WHERE target_id = ?",
            [&sid],
        )
        .unwrap();

    engine.db.execute_batch("BEGIN IMMEDIATE").unwrap();
    let refreshed = engine.recompute_indicators_for_section(&sid);
    engine.db.execute_batch("COMMIT").unwrap();

    refreshed.unwrap();
    assert_eq!(badges_on(&engine, &sid), earned);
}

/// A ride that leaves the line after `covered` of its `POINTS` points,
/// timed at one second a point, so faster than every ride in the library.
fn add_short_ride(engine: &mut PersistentEngine, id: &str, covered: usize) {
    let track: Vec<GpsPoint> = (-i64::from(LEAD_IN)..covered as i64)
        .map(|i| GpsPoint::new(LAT + i as f64 * STEP_DEG, LNG))
        .collect();
    engine
        .add_activity(id.into(), track.clone(), "Ride".into())
        .unwrap();
    engine
        .db
        .execute(
            "UPDATE activities SET start_date = ? WHERE id = ?",
            params![1_702_000_000_i64, id],
        )
        .unwrap();
    let times: Vec<u32> = (0..track.len() as u32).collect();
    engine.set_time_streams_flat(&[id.to_string()], &times, &[0]);
}

fn coverage_of(engine: &PersistentEngine, activity_id: &str) -> Vec<Option<f64>> {
    engine
        .db
        .prepare("SELECT coverage FROM section_activities WHERE activity_id = ?")
        .unwrap()
        .query_map([activity_id], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn a_hand_attached_ride_covering_part_of_a_section_holds_no_record_after_a_recount() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = library(true);
    engine.set_detection_enabled(false).unwrap();
    add_short_ride(&mut engine, "short", 164);
    assert!(
        engine
            .rematch_activity_to_section("short", "auto-line")
            .unwrap()
    );
    engine.backfill_section_performance_cache();

    engine.recount_every_section(crate::persistence::engine_install());

    assert!(
        coverage_of(&engine, "short").iter().all(Option::is_some),
        "coverage is measured before the indicators read it"
    );
    assert_eq!(record_holder(&engine, "auto-line"), vec!["sprint"]);
}

/// Twenty sections, each crossed by three timed rides, with badges computed
/// from scratch.
fn twenty_sections() -> (PersistentEngine, Vec<String>) {
    let engine = library(false);
    let ids: Vec<String> = (0..20).map(|i| format!("piece-{i:02}")).collect();
    for id in &ids {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES (?, 'auto', ?, 'Ride', '[]', 400.0, 0, 1, '2026-01-01T00:00:00Z',
                    46.2, 46.21, 7.3, 7.31)",
                params![id, id],
            )
            .unwrap();
        for (ride, _, _) in RIDES {
            let lap = match ride {
                "steady" => 120.0,
                "tempo" => 100.0,
                _ => 90.0,
            };
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, lap_time)
                     VALUES (?, ?, 'same', 1, 8, 400.0, ?)",
                    params![id, ride, lap],
                )
                .unwrap();
        }
    }
    engine.refresh_section_rank_inputs();
    engine.recompute_activity_indicators().unwrap();
    (engine, ids)
}

/// Scenario: a ride lands on two of twenty sections and beats both records.
/// Expected behaviour: the tail of the detection apply works out those two
/// sections and no others, the table equals a whole pass, and a second tail
/// with nothing new works out none.
#[test]
fn a_new_ride_on_two_of_twenty_sections_rewrites_those_two() {
    use crate::persistence::indicators::take_sections_rewritten as rewritten;
    let (mut engine, ids) = twenty_sections();
    engine
        .add_activity("late".into(), ride(), "Ride".into())
        .unwrap();
    engine
        .db
        .execute(
            "UPDATE activities SET start_date = ? WHERE id = 'late'",
            params![1_702_000_000],
        )
        .unwrap();
    for id in [&ids[3], &ids[11]] {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time)
                 VALUES (?, 'late', 'same', 1, 8, 400.0, 70.0)",
                params![id],
            )
            .unwrap();
    }
    engine.refresh_section_rank_inputs();
    rewritten();

    engine.apply_sections_finalize();

    assert_eq!(rewritten(), 2);
    assert_eq!(record_holder(&engine, &ids[3]), vec!["late"]);
    assert_eq!(record_holder(&engine, &ids[11]), vec!["late"]);
    assert_eq!(record_holder(&engine, &ids[0]), vec!["sprint"]);
    assert_current(&engine, "a detection tail");

    rewritten();
    engine.apply_sections_finalize();
    assert_eq!(rewritten(), 0);
}

/// Scenario: a ride lands on two of twenty sections, and the route groups it
/// joins are rebuilt in the caller's thread before any detection runs.
/// Expected behaviour: the regroup works out the badges of those two sections
/// and no others, as the worker's regroup does, and the table equals a whole
/// pass.
#[test]
fn a_regroup_after_a_new_ride_rewrites_only_the_sections_it_crossed() {
    use crate::persistence::indicators::take_sections_rewritten as rewritten;
    let (mut engine, ids) = twenty_sections();
    engine
        .add_activity("late".into(), ride(), "Ride".into())
        .unwrap();
    engine
        .db
        .execute(
            "UPDATE activities SET start_date = ? WHERE id = 'late'",
            params![1_702_000_000],
        )
        .unwrap();
    for id in [&ids[3], &ids[11]] {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time)
                 VALUES (?, 'late', 'same', 1, 8, 400.0, 70.0)",
                params![id],
            )
            .unwrap();
    }
    engine.refresh_section_rank_inputs();
    rewritten();

    assert!(!engine.get_groups().is_empty());

    assert_eq!(rewritten(), 2);
    assert_eq!(record_holder(&engine, &ids[3]), vec!["late"]);
    assert_eq!(record_holder(&engine, &ids[0]), vec!["sprint"]);
    assert_current(&engine, "a regroup");
}

/// Scenario: a writer renames one of twenty badged sections, and another
/// deletes one, each straight on its row, after the owed pass has compared
/// every badge's name once.
/// Expected behaviour: the next owed pass gives the renamed section's badges
/// its new name and drops the deleted section's badges, works out those two
/// sections and no others, and the table equals a whole pass. A pass after it,
/// with nothing renamed, works out none.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rename_or_a_delete_on_the_row_reaches_the_badges_at_the_next_owed_pass() {
    use crate::persistence::indicators::take_sections_rewritten as rewritten;
    let (engine, ids) = twenty_sections();
    engine.recompute_owed_indicators().unwrap();
    rewritten();

    engine
        .db
        .execute(
            "UPDATE sections SET name = 'Orchard climb' WHERE id = ?",
            params![ids[5]],
        )
        .unwrap();
    engine
        .db
        .execute("DELETE FROM sections WHERE id = ?", params![ids[9]])
        .unwrap();
    engine.recompute_owed_indicators().unwrap();

    assert_eq!(rewritten(), 2);
    assert!(
        badges_on(&engine, &ids[5])
            .iter()
            .all(|b| b.3 == "Orchard climb"),
        "the renamed section's badges kept the old name"
    );
    assert!(badges_on(&engine, &ids[9]).is_empty());
    assert_current(&engine, "a rename and a delete");

    rewritten();
    engine.recompute_owed_indicators().unwrap();
    assert_eq!(rewritten(), 0);
}
