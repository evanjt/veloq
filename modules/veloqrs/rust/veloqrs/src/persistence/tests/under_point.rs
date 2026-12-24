//! Scenario: the athlete taps the heatmap and the engine names the activities
//! whose tracks pass under the finger.
//!
//! Expected behaviour: a track counts when one of its segments comes within a
//! fingertip of the tap at the tap's zoom, never when only its bounding box
//! does; a hidden activity is absent; one track is decoded at a time; the
//! answer groups the hits by route, newest first, under a cap.

use std::sync::Arc;

use rusqlite::params;
use tracematch::GpsPoint;

use crate::ffi_types::FfiUnderPointKind;
use crate::persistence::line_simplify::METRES_PER_DEGREE;
use crate::persistence::tiles::HeatmapSource;
use crate::persistence::under_point::{Group, answer, query, traces};
use crate::persistence::{PersistentEngine, codec};

const TAP: (f64, f64) = (46.2, 7.35);

fn tap() -> GpsPoint {
    GpsPoint::new(TAP.0, TAP.1)
}

fn east_of_tap(metres: f64) -> f64 {
    TAP.1 + metres / (METRES_PER_DEGREE * TAP.0.to_radians().cos())
}

fn north_of_tap(metres: f64) -> f64 {
    TAP.0 + metres / METRES_PER_DEGREE
}

/// A north-south line `east_metres` east of the tap, through its latitude.
fn passing(east_metres: f64, points: u32) -> Vec<GpsPoint> {
    let lng = east_of_tap(east_metres);
    (0..points)
        .map(|i| {
            let t = f64::from(i) / f64::from(points - 1);
            GpsPoint::new(north_of_tap(-2_000.0 + 4_000.0 * t), lng)
        })
        .collect()
}

/// Four corners 900 m from the tap: its bounding box holds the tap and no
/// segment comes near it.
fn ring_around(metres: f64) -> Vec<GpsPoint> {
    let corner = |north: f64, east: f64| GpsPoint::new(north_of_tap(north), east_of_tap(east));
    vec![
        corner(-metres, -metres),
        corner(-metres, metres),
        corner(metres, metres),
        corner(metres, -metres),
        corner(-metres, -metres),
    ]
}

fn metrics(id: &str, date: i64) -> crate::ActivityMetrics {
    crate::ActivityMetrics {
        activity_id: id.to_string(),
        name: format!("ride {id}"),
        date,
        distance: 10_000.0,
        moving_time: 1_800,
        elapsed_time: 1_900,
        elevation_gain: 0.0,
        avg_hr: None,
        avg_power: None,
        sport_type: "Ride".to_string(),
        training_load: None,
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

fn store(engine: &mut PersistentEngine, id: &str, date: i64, track: Vec<GpsPoint>) {
    engine
        .add_activity(id.to_string(), track, "Ride".to_string())
        .expect("activity stored");
    engine
        .set_activity_metrics(vec![metrics(id, date)])
        .expect("metrics stored");
}

fn source_of(engine: &PersistentEngine) -> HeatmapSource {
    HeatmapSource {
        dir: String::new(),
        db_path: engine.db_path.clone(),
        bounds: Arc::clone(&engine.spatial_index),
        hidden: Arc::clone(&engine.heatmap_hidden),
    }
}

fn ids(hits: &[crate::persistence::under_point::Hit]) -> Vec<&str> {
    let mut ids: Vec<&str> = hits.iter().map(|h| h.activity_id.as_str()).collect();
    ids.sort_unstable();
    ids
}

/// Scenario: three tracks share a map cell. One passes 5 m from the tap, one
/// is a loop whose box holds the tap while its nearest segment is 900 m off,
/// and one passes straight over the tap but the athlete hid it.
///
/// Expected behaviour: at zoom 14 only the first answers.
#[test]
fn a_track_counts_by_its_nearest_segment_and_a_hidden_one_is_absent() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(&mut engine, "near", 1_700_000_000, passing(5.0, 40));
    store(&mut engine, "loop", 1_700_000_100, ring_around(900.0));
    store(&mut engine, "hidden", 1_700_000_200, passing(0.0, 40));
    engine
        .set_heatmap_hidden("hidden", true)
        .expect("hidden stored");

    let hits = query(&source_of(&engine), &engine.db, tap(), 14, None);

    assert_eq!(ids(&hits), ["near"]);
    assert!(
        (hits[0].nearest_m - 5.0).abs() < 1.0,
        "nearest approach was {}",
        hits[0].nearest_m
    );
}

/// Scenario: two tracks pass under the tap and the Map tab's filter keeps one.
///
/// Expected behaviour: only the kept activity is listed; with no filter both are.
#[test]
fn a_filtered_out_activity_under_the_tap_is_not_listed() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(&mut engine, "kept", 1_700_000_000, passing(5.0, 40));
    store(&mut engine, "filtered", 1_700_000_100, passing(8.0, 40));
    let source = source_of(&engine);
    let kept = crate::persistence::tiles::KeptActivities::new(["kept".to_string()]);

    let narrowed = query(&source, &engine.db, tap(), 14, Some(&kept));
    let whole = query(&source, &engine.db, tap(), 14, None);

    assert_eq!(ids(&narrowed), ["kept"]);
    assert_eq!(ids(&whole), ["filtered", "kept"]);
}

#[test]
fn an_unreadable_stored_track_is_left_out_and_the_rest_answer() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(&mut engine, "good", 1_700_000_000, passing(5.0, 40));
    store(&mut engine, "bad", 1_700_000_100, passing(5.0, 40));
    engine
        .db
        .execute(
            "UPDATE gps_tracks SET track_data = X'FF' WHERE activity_id = 'bad'",
            [],
        )
        .expect("corrupted");

    let hits = query(&source_of(&engine), &engine.db, tap(), 14, None);

    assert_eq!(ids(&hits), ["good"]);
}

fn add_route(engine: &PersistentEngine, id: &str, members: &[String]) {
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                       activity_count, bounds_min_lat, bounds_max_lat,
                                       bounds_min_lng, bounds_max_lng)
             VALUES (?1, ?2, ?3, 'Ride', ?4, 46.0, 46.4, 7.0, 7.6)",
            params![
                id,
                members[0],
                serde_json::to_string(members).unwrap(),
                members.len() as i64
            ],
        )
        .expect("group stored");
    for member in members {
        engine
            .db
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
                 VALUES (?1, ?2, 95.0, 'same')",
                params![id, member],
            )
            .expect("match stored");
    }
}

/// A section whose line is `line`, ridden by `members`.
fn add_section(
    engine: &PersistentEngine,
    id: &str,
    name: Option<&str>,
    line: &[GpsPoint],
    members: &[&str],
) {
    let bounds = tracematch::geo_utils::compute_bounds(line);
    engine
        .db
        .execute(
            "INSERT INTO sections
                 (id, section_type, name, sport_type, polyline_blob, distance_meters, visit_count,
                  representative_activity_id, rep_start_index, rep_end_index,
                  geometry_source, created_at, is_user_defined,
                  bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES (?, 'auto', ?, 'Ride', ?, 1200.0, ?, ?, 0, 12, 'exact',
                     '2026-01-01T00:00:00Z', 0, ?, ?, ?, ?)",
            params![
                id,
                name,
                codec::serialize_track_points(line),
                members.len() as i64,
                members[0],
                bounds.min_lat,
                bounds.max_lat,
                bounds.min_lng,
                bounds.max_lng,
            ],
        )
        .expect("section stored");
    for member in members {
        engine
            .db
            .execute(
                "INSERT INTO section_activities
                     (section_id, activity_id, direction, start_index, end_index, distance_meters)
                 VALUES (?1, ?2, 'same', 0, 10, 1200.0)",
                params![id, member],
            )
            .expect("section member stored");
    }
}

/// Three groups cross the tap: a route of two activities, a section of three
/// (one of them also in the route) and one activity in neither.
fn route_section_and_loose(engine: &mut PersistentEngine) {
    for (id, date) in [
        ("route-a", 1_700_000_100),
        ("route-b", 1_700_000_200),
        ("section-a", 1_700_000_300),
        ("section-b", 1_700_000_400),
        ("loose", 1_700_000_500),
    ] {
        store(engine, id, date, passing(3.0, 40));
    }
    add_route(engine, "loop", &["route-a".into(), "route-b".into()]);
    add_section(
        engine,
        "climb",
        Some("The climb"),
        &passing(3.0, 40),
        &["section-a", "section-b", "route-a"],
    );
}

/// Scenario: a route, a section and a loose activity all cross the tap, and
/// one activity is in both the route and the section.
///
/// Expected behaviour: three groups, the route, the section and the
/// activities in no route; the section lists its three members newest first;
/// the shared activity is listed under both and counted once in the total.
#[test]
fn a_section_under_the_tap_is_a_group_of_its_own_between_the_routes_and_no_route() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    route_section_and_loose(&mut engine);

    let found = answer(&source_of(&engine), &engine.db, tap(), 14);

    assert_eq!(found.total, 5);
    let shape: Vec<(FfiUnderPointKind, Option<&str>, u32)> = found
        .groups
        .iter()
        .map(|g| (g.kind, g.id.as_deref(), g.count))
        .collect();
    assert_eq!(
        shape,
        [
            (FfiUnderPointKind::Route, Some("loop"), 2),
            (FfiUnderPointKind::Section, Some("climb"), 3),
            (FfiUnderPointKind::NoRoute, None, 3),
        ]
    );
    let section = &found.groups[1];
    assert_eq!(section.name.as_deref(), Some("The climb"));
    assert_eq!(section.number, None);
    let members: Vec<&str> = section.activities.iter().map(|a| a.id.as_str()).collect();
    assert_eq!(members, ["section-b", "section-a", "route-a"]);
}

/// Scenario: two activities ride one route and a third sits alone in a group
/// of one, which the engine stores for every signature.
///
/// Expected behaviour: one route group of two and the lone activity under no
/// route, since a group of one is not a route.
#[test]
fn a_group_of_one_activity_is_no_route() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for (id, date) in [
        ("rep-a", 1_700_000_100),
        ("rep-b", 1_700_000_200),
        ("once", 1_700_000_300),
    ] {
        store(&mut engine, id, date, passing(3.0, 40));
    }
    add_route(&engine, "loop", &["rep-a".into(), "rep-b".into()]);
    add_route(&engine, "single", &["once".into()]);

    let found = answer(&source_of(&engine), &engine.db, tap(), 14);

    let shape: Vec<(FfiUnderPointKind, Option<&str>, u32)> = found
        .groups
        .iter()
        .map(|g| (g.kind, g.id.as_deref(), g.count))
        .collect();
    assert_eq!(
        shape,
        [
            (FfiUnderPointKind::Route, Some("loop"), 2),
            (FfiUnderPointKind::NoRoute, None, 1),
        ]
    );
}

/// Scenario: matching is off while a route and a section cross the tap.
///
/// Expected behaviour: the stored routes and sections are not offered, so the
/// activities come back in no route and no section.
#[test]
fn a_tap_with_matching_off_lists_no_route_and_no_section() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    route_section_and_loose(&mut engine);
    engine.set_detection_enabled(false).expect("switch");

    let found = answer(&source_of(&engine), &engine.db, tap(), 14);

    assert_eq!(found.total, 5);
    let kinds: Vec<FfiUnderPointKind> = found.groups.iter().map(|g| g.kind).collect();
    assert_eq!(kinds, [FfiUnderPointKind::NoRoute]);
}

/// Scenario: a section whose line is 60 m from the tap, ridden by activities
/// that pass 3 m from it.
///
/// Expected behaviour: the section is under the tap when the fingertip reaches
/// its line, at zoom 12 and not at zoom 16, whatever the activities do.
#[test]
fn a_section_is_under_the_tap_by_its_own_line_not_by_its_members() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(&mut engine, "rider", 1_700_000_000, passing(3.0, 40));
    add_section(&engine, "off", None, &passing(60.0, 40), &["rider"]);
    let source = source_of(&engine);

    let at_16 = answer(&source, &engine.db, tap(), 16);
    let at_12 = answer(&source, &engine.db, tap(), 12);

    let kinds = |found: &crate::ffi_types::FfiActivitiesUnderPoint| -> Vec<FfiUnderPointKind> {
        found.groups.iter().map(|g| g.kind).collect()
    };
    assert_eq!(kinds(&at_16), [FfiUnderPointKind::NoRoute]);
    assert_eq!(
        kinds(&at_12),
        [FfiUnderPointKind::Section, FfiUnderPointKind::NoRoute]
    );
    assert_eq!(at_12.total, 1);
}

/// Scenario: a section on the tap that the athlete disabled, one a merge
/// superseded, an activity the athlete excluded from a third, and one whose
/// members are all hidden from the heatmap.
///
/// Expected behaviour: none of them is a group.
#[test]
fn a_disabled_superseded_or_memberless_section_is_not_offered() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(&mut engine, "rider", 1_700_000_000, passing(3.0, 40));
    store(&mut engine, "hidden", 1_700_000_100, passing(3.0, 40));
    engine.set_heatmap_hidden("hidden", true).expect("hidden");
    add_section(&engine, "off", None, &passing(3.0, 40), &["rider"]);
    add_section(&engine, "merged", None, &passing(3.0, 40), &["rider"]);
    add_section(&engine, "excluded", None, &passing(3.0, 40), &["rider"]);
    add_section(&engine, "unseen", None, &passing(3.0, 40), &["hidden"]);
    engine
        .db
        .execute("UPDATE sections SET disabled = 1 WHERE id = 'off'", [])
        .expect("disabled");
    engine
        .db
        .execute(
            "UPDATE sections SET superseded_by = 'off' WHERE id = 'merged'",
            [],
        )
        .expect("superseded");
    engine
        .db
        .execute(
            "UPDATE section_activities SET excluded = 1 WHERE section_id = 'excluded'",
            [],
        )
        .expect("excluded");

    let found = answer(&source_of(&engine), &engine.db, tap(), 14);

    let kinds: Vec<FfiUnderPointKind> = found.groups.iter().map(|g| g.kind).collect();
    assert_eq!(kinds, [FfiUnderPointKind::NoRoute]);
}

/// Scenario: a section's line passes the tap and none of the activities
/// under the tap rode it.
///
/// Expected behaviour: no section group.
#[test]
fn a_section_none_of_the_listed_activities_rode_is_not_offered() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(&mut engine, "rider", 1_700_000_000, passing(3.0, 40));
    store(&mut engine, "elsewhere", 1_700_000_100, passing(900.0, 40));
    add_section(&engine, "quiet", None, &passing(3.0, 40), &["elsewhere"]);

    let found = answer(&source_of(&engine), &engine.db, tap(), 14);

    assert_eq!(found.groups.len(), 1);
    assert_eq!(found.groups[0].kind, FfiUnderPointKind::NoRoute);
}

/// Scenario: the sheet lists a section group and the athlete chooses it.
///
/// Expected behaviour: the traces are the section's members under the tap,
/// newest first, and never the activity that rode no section.
#[test]
fn a_section_group_draws_its_members_and_not_the_loose_activity() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    route_section_and_loose(&mut engine);
    let source = source_of(&engine);

    let section = traces(&source, &engine.db, tap(), 14, Group::Section("climb"));
    let route = traces(&source, &engine.db, tap(), 14, Group::Route("loop"));

    let ids = |traces: &[crate::persistence::under_point::Trace]| -> Vec<String> {
        traces.iter().map(|t| t.activity_id.clone()).collect()
    };
    assert_eq!(ids(&section), ["section-b", "section-a", "route-a"]);
    assert_eq!(ids(&route), ["route-b", "route-a"]);
    assert!(traces(&source, &engine.db, tap(), 14, Group::Section("absent")).is_empty());
}

/// Scenario: a route of two attempts (1 800 s and 1 500 s, the faster one
/// earlier), a section of three laps and a loose activity cross the tap.
///
/// Expected behaviour: the route group answers its representative's length,
/// its sport, two passes, the faster attempt's time and the later attempt's
/// date; the section group answers its visit count, its length and its best
/// lap time; the no-route group answers no figures.
#[test]
fn route_and_section_groups_carry_their_sports_length_passes_best_and_last_date() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    route_section_and_loose(&mut engine);
    engine
        .db
        .execute(
            "UPDATE activity_metrics SET moving_time = 1500 WHERE activity_id = 'route-a'",
            [],
        )
        .expect("faster attempt");
    for (activity, lap) in [
        ("section-a", 140.0),
        ("section-b", 120.0),
        ("route-a", 130.0),
    ] {
        engine
            .db
            .execute(
                "UPDATE section_activities SET lap_time = ?1 WHERE activity_id = ?2",
                params![lap, activity],
            )
            .expect("lap");
    }

    let found = answer(&source_of(&engine), &engine.db, tap(), 14);

    let route = &found.groups[0];
    assert_eq!(route.sport_types, ["Ride"]);
    assert_eq!(route.distance_m, 10_000.0);
    assert_eq!(route.passes, 2);
    assert_eq!(route.best_time, Some(1_500));
    assert_eq!(route.last_date, Some(1_700_000_200.0));
    let section = &found.groups[1];
    assert_eq!(section.sport_types, ["Ride"]);
    assert_eq!(section.distance_m, 1_200.0);
    assert_eq!(section.passes, 3);
    assert_eq!(section.best_time, Some(120));
    assert_eq!(section.last_date, Some(1_700_000_400.0));
    let loose = &found.groups[2];
    assert!(loose.sport_types.is_empty());
    assert_eq!((loose.distance_m, loose.passes), (0.0, 0));
    assert_eq!((loose.best_time, loose.last_date), (None, None));
}

/// Scenario: a route whose attempts all have a zero moving time.
///
/// Expected behaviour: the group still answers its length and its passes, with
/// no best time.
#[test]
fn a_route_whose_attempts_have_no_time_answers_no_best_and_still_its_length() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    route_section_and_loose(&mut engine);
    engine
        .db
        .execute("UPDATE activity_metrics SET moving_time = 0", [])
        .expect("untimed");

    let found = answer(&source_of(&engine), &engine.db, tap(), 14);

    let route = &found.groups[0];
    assert_eq!(route.best_time, None);
    assert_eq!(route.distance_m, 10_000.0);
}

/// Expected behaviour: an answer reads figures once per route and section
/// group, never per hit.
#[test]
fn figures_are_read_once_per_route_and_section_group() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    route_section_and_loose(&mut engine);
    crate::heatmap::raster::work::take_figure_reads();

    let found = answer(&source_of(&engine), &engine.db, tap(), 14);

    let wanted = found
        .groups
        .iter()
        .filter(|g| g.kind != FfiUnderPointKind::NoRoute)
        .count();
    assert_eq!(wanted, 2);
    assert_eq!(crate::heatmap::raster::work::take_figure_reads(), wanted);
}
