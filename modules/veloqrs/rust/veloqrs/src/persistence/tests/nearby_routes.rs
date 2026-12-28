//! Scenario: the record screen and the watch list the saved routes and sections around the
//! athlete's fix.
//!
//! Expected behaviour: the read returns the routes and sections of the sport's family whose start
//! lies within the radius, nearest start first, each with its length, best time and line, capped
//! at the limit; the followed route comes back wherever it lies; an empty library returns
//! nothing.

use crate::poison::Recover;
use std::hint::black_box;
use std::sync::Mutex;

use rusqlite::params;
use tracematch::GpsPoint;

use crate::persistence::PersistentEngine;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::nearby_routes::{
    ALL_KINDS, GUIDE_MAX_POINTS, GUIDE_MIN_POINTS, LineAsk, NEARBY_LIMIT, NearbyKind, NearbyPlace,
    pooled::{nearby_places, section_guide},
};
use crate::persistence::screens::fitting_places::{FfiFitTerrain, fitting_places};
use crate::persistence::week_plan::{WeekPlanCommand, WeekPlanDraft, WeekPlanKind, apply};

pub(crate) const FIX_LAT: f64 = 46.0;
pub(crate) const FIX_LNG: f64 = 7.0;
// One degree of latitude in metres, as the read measures it.
const METRES_PER_DEGREE: f64 = 111_320.0;

fn track(lat: f64, lng: f64) -> Vec<GpsPoint> {
    (0..20)
        .map(|i| GpsPoint {
            latitude: lat + i as f64 * 0.0001,
            longitude: lng,
            elevation: None,
        })
        .collect()
}

fn metrics(id: &str, sport: &str, distance: f64, moving_time: u32) -> crate::ActivityMetrics {
    crate::ActivityMetrics {
        activity_id: id.to_string(),
        name: id.to_string(),
        date: 1_700_000_000,
        distance,
        moving_time,
        elapsed_time: moving_time,
        elevation_gain: 0.0,
        avg_hr: None,
        avg_power: None,
        sport_type: sport.to_string(),
        training_load: None,
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

/// A route of two attempts whose line starts `north_metres` north of the fix.
fn add_route(
    engine: &mut PersistentEngine,
    id: &str,
    north_metres: f64,
    sport: &str,
    times: [u32; 2],
) {
    add_route_of(engine, id, north_metres, sport, &times);
}

/// A route with one attempt per entry of `times`, its line `north_metres` north of the fix.
pub(crate) fn add_route_of(
    engine: &mut PersistentEngine,
    id: &str,
    north_metres: f64,
    sport: &str,
    times: &[u32],
) {
    let lat = FIX_LAT + north_metres / METRES_PER_DEGREE;
    let members: Vec<String> = (0..times.len()).map(|i| format!("{id}-{i:03}")).collect();
    for member in &members {
        engine
            .add_activity(member.clone(), track(lat, FIX_LNG), sport.to_string())
            .expect("add activity");
    }
    engine
        .set_activity_metrics(
            members
                .iter()
                .zip(times)
                .map(|(member, &time)| metrics(member, sport, 5_000.0, time))
                .collect(),
        )
        .expect("metrics");
    let bounds = (lat, lat + 0.0019, FIX_LNG, FIX_LNG);
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                       activity_count, bounds_min_lat, bounds_max_lat,
                                       bounds_min_lng, bounds_max_lng)
             VALUES (?1, ?2, ?3, ?4, 2, ?5, ?6, ?7, ?8)",
            params![
                id,
                members[0],
                serde_json::to_string(&members).unwrap(),
                sport,
                bounds.0,
                bounds.1,
                bounds.2,
                bounds.3
            ],
        )
        .expect("insert group");
}

fn read(engine: &PersistentEngine, sport: &str) -> Vec<NearbyPlace> {
    nearby_places(
        &engine.db,
        FIX_LAT,
        FIX_LNG,
        sport,
        ALL_KINDS,
        None,
        LineAsk::default(),
    )
}

/// Scenario: matching is off while a route lies at the fix.
///
/// Expected behaviour: nothing is offered.
#[test]
fn nearby_places_is_empty_with_matching_off() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add_route(&mut engine, "near", 100.0, "Ride", [600, 620]);
    assert!(!read(&engine, "Ride").is_empty());

    engine.set_detection_enabled(false).expect("switch");

    assert!(read(&engine, "Ride").is_empty());
}

static STATEMENTS: Mutex<usize> = Mutex::new(0);

fn count(_sql: &str) {
    *STATEMENTS.lock_recover() += 1;
}

fn statements_of_read(engine: &mut PersistentEngine) -> usize {
    *STATEMENTS.lock_recover() = 0;
    crate::test_trace::trace_statements!(engine.db, count);
    black_box(read(engine, "Ride"));
    crate::test_trace::untrace(&mut engine.db);
    *STATEMENTS.lock_recover()
}

/// A library of the nearest [`NEARBY_LIMIT`] routes, each with `attempts` attempts.
fn library(attempts: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for i in 0..NEARBY_LIMIT {
        add_route_of(
            &mut engine,
            &format!("r{i:02}"),
            i as f64 * 50.0,
            "Ride",
            &std::iter::repeat_n(1_800, attempts).collect::<Vec<_>>(),
        );
    }
    engine
}

#[test]
fn routes_within_the_radius_come_nearest_first_and_the_far_one_is_left_out() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add_route(&mut engine, "mid", 800.0, "Ride", [1_800, 1_700]);
    add_route(&mut engine, "near", 100.0, "Ride", [2_000, 2_100]);
    add_route(&mut engine, "far", 5_000.0, "Ride", [1_000, 1_100]);

    let routes = read(&engine, "Ride");

    let ids: Vec<&str> = routes.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["near", "mid"]);
    assert!(routes[0].away_meters < routes[1].away_meters);
    assert!((routes[1].away_meters - 800.0).abs() < 5.0);
}

#[test]
fn a_route_carries_its_length_best_time_and_line() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add_route(&mut engine, "loop", 0.0, "Ride", [1_800, 1_700]);

    let route = read(&engine, "Ride").remove(0);

    assert_eq!(route.distance_meters, 5_000.0);
    assert_eq!(route.best_time_seconds, Some(1_700));
    assert!(!route.encoded_coords.is_empty());
    // A fix inside the box is at distance zero.
    assert_eq!(route.away_meters, 0.0);
}

#[test]
fn the_limit_counts_only_the_kinds_asked_for() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for i in 0..NEARBY_LIMIT {
        add_route(
            &mut engine,
            &format!("r{i:02}"),
            800.0 + i as f64 * 50.0,
            "Ride",
            [1_800, 1_700],
        );
    }
    for (i, north) in [100.0, 200.0, 300.0].into_iter().enumerate() {
        add_section(
            &mut engine,
            &format!("climb{i}"),
            north,
            &[(80.0, 1_695_000_000)],
        );
    }

    let routes = nearby_places(
        &engine.db,
        FIX_LAT,
        FIX_LNG,
        "Ride",
        &[NearbyKind::Route],
        None,
        LineAsk::default(),
    );
    assert_eq!(routes.len(), NEARBY_LIMIT);
    assert!(routes.iter().all(|r| r.kind == NearbyKind::Route));
    assert_eq!(routes[0].id, "r00");

    let both = read(&engine, "Ride");
    assert_eq!(both.len(), NEARBY_LIMIT);
    assert_eq!(
        both.iter()
            .filter(|p| p.kind == NearbyKind::Section)
            .count(),
        3
    );
}

#[test]
fn a_section_that_starts_nearer_than_a_route_comes_first_and_both_are_offered() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    // The box of this route reaches the fix, its start is 1.5 km south of it.
    add_long_route(&mut engine, "long", -1_500.0, 100.0);
    add_section(&mut engine, "climb", 300.0, &[(80.0, 1_695_000_000)]);

    let places = read(&engine, "Ride");

    let ids: Vec<&str> = places.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, ["climb", "long"]);
    assert!(places.iter().all(|p| p.offered));
}

#[test]
fn the_followed_route_is_not_offered_when_it_starts_beyond_the_radius_by_its_start() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    // The box reaches the fix, the start is 5 km south of it.
    add_long_route(&mut engine, "long", -5_000.0, 100.0);

    assert!(read(&engine, "Ride").is_empty());
    let followed = nearby_places(
        &engine.db,
        FIX_LAT,
        FIX_LNG,
        "Ride",
        ALL_KINDS,
        Some("long"),
        LineAsk::default(),
    );
    assert_eq!(followed.len(), 1);
    assert_eq!(followed[0].id, "long");
    assert!(!followed[0].offered);
}

/// Each route group costs a fixed few statements, and the group listing costs a few more.
/// Anything that grows with the attempts of a route is far above this bound.
const GROUP_LEVEL_SLACK: usize = 10;

/// A route whose line runs from `start_north` to `end_north` metres north of the fix, so its box
/// reaches the fix while its start does not.
fn add_long_route(engine: &mut PersistentEngine, id: &str, start_north: f64, end_north: f64) {
    let members = [format!("{id}-000"), format!("{id}-001")];
    let lat0 = FIX_LAT + start_north / METRES_PER_DEGREE;
    let lat1 = FIX_LAT + end_north / METRES_PER_DEGREE;
    let line: Vec<GpsPoint> = (0..=20)
        .map(|i| GpsPoint {
            latitude: lat0 + (lat1 - lat0) * f64::from(i) / 20.0,
            longitude: FIX_LNG,
            elevation: Some(400.0 + f64::from(i)),
        })
        .collect();
    for (member, time) in members.iter().zip([1_900u32, 1_700]) {
        engine
            .add_activity(member.clone(), line.clone(), "Ride".to_string())
            .expect("add activity");
        let mut m = metrics(member, "Ride", 5_000.0, time);
        m.date = if time == 1_900 {
            1_700_000_000
        } else {
            1_700_500_000
        };
        m.elevation_gain = 20.0;
        engine.set_activity_metrics(vec![m]).expect("metrics");
    }
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                       activity_count, bounds_min_lat, bounds_max_lat,
                                       bounds_min_lng, bounds_max_lng)
             VALUES (?1, ?2, ?3, 'Ride', 2, ?4, ?5, ?6, ?6)",
            params![
                id,
                members[0],
                serde_json::to_string(&members).unwrap(),
                lat0.min(lat1),
                lat0.max(lat1),
                FIX_LNG
            ],
        )
        .expect("insert group");
}

/// A section whose line starts `north_metres` north of the fix, passed once per `laps` entry
/// as (seconds, date).
pub(crate) fn add_section(
    engine: &mut PersistentEngine,
    id: &str,
    north_metres: f64,
    laps: &[(f64, i64)],
) {
    let laps: Vec<(f64, i64, &str)> = laps.iter().map(|&(s, d)| (s, d, "Ride")).collect();
    add_section_of_sports(engine, id, north_metres, &laps);
}

/// As [`add_section`], each lap ridden, run or otherwise as its third entry says.
fn add_section_of_sports(
    engine: &mut PersistentEngine,
    id: &str,
    north_metres: f64,
    laps: &[(f64, i64, &str)],
) {
    let lat = FIX_LAT + north_metres / METRES_PER_DEGREE;
    let line: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint {
            latitude: lat + f64::from(i) * 0.0001,
            longitude: FIX_LNG,
            elevation: Some(500.0 + f64::from(i)),
        })
        .collect();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_blob,
                                   distance_meters, elevation_gain_m, visit_count,
                                   bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES (?1, 'auto', ?2, 'Ride', ?3, 210.0, 19.0, ?4, ?5, ?6, ?7, ?7)",
            params![
                id,
                format!("{id} climb"),
                crate::persistence::codec::serialize_track_points(&line),
                laps.len() as i64,
                lat,
                lat + 0.0019,
                FIX_LNG
            ],
        )
        .expect("insert section");
    for (i, &(seconds, date, sport)) in laps.iter().enumerate() {
        let activity = format!("{id}-act-{i}");
        engine
            .add_activity(activity.clone(), line.clone(), sport.to_string())
            .expect("add activity");
        let mut m = metrics(&activity, sport, 10_000.0, 3_000);
        m.date = date;
        engine.set_activity_metrics(vec![m]).expect("metrics");
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, start_index, end_index,
                                                 distance_meters, lap_time)
                 VALUES (?1, ?2, 0, 19, 210.0, ?3)",
                params![id, activity, seconds],
            )
            .expect("insert lap");
    }
}

#[test]
fn places_come_nearest_start_first_and_carry_best_and_last() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    // The box of this route reaches the fix, its start is 1.5 km south of it.
    add_long_route(&mut engine, "long", -1_500.0, 100.0);
    add_section(
        &mut engine,
        "climb",
        300.0,
        &[
            (95.0, 1_690_000_000),
            (80.0, 1_695_000_000),
            (90.0, 1_699_000_000),
        ],
    );

    let places = read(&engine, "Ride");

    let ids: Vec<(&NearbyKind, &str)> = places.iter().map(|p| (&p.kind, p.id.as_str())).collect();
    assert_eq!(
        ids,
        [
            (&NearbyKind::Section, "climb"),
            (&NearbyKind::Route, "long")
        ]
    );
    assert!((places[0].away_meters - 300.0).abs() < 5.0);
    assert!((places[1].away_meters - 1_500.0).abs() < 5.0);

    let section = &places[0];
    assert_eq!(section.name, "climb climb");
    assert_eq!(section.pass_count, 3);
    assert_eq!(section.best_time_seconds, Some(80));
    assert_eq!(section.best_date, Some(crate::WholeNumber(1_695_000_000)));
    assert_eq!(section.last_time_seconds, Some(90));
    assert_eq!(section.last_date, Some(crate::WholeNumber(1_699_000_000)));
    assert_eq!(section.elevation_gain_meters, Some(19.0));

    let route = &places[1];
    assert_eq!(route.pass_count, 2);
    assert_eq!(route.best_time_seconds, Some(1_700));
    assert_eq!(route.last_time_seconds, Some(1_700));
    assert_eq!(route.last_date, Some(crate::WholeNumber(1_700_500_000)));
    assert_eq!(route.elevation_gain_meters, Some(20.0));
}

#[test]
fn a_place_line_is_capped_and_keeps_its_elevation() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add_section(&mut engine, "climb", 0.0, &[(80.0, 1_695_000_000)]);

    let place = read(&engine, "Ride").remove(0);
    let line = crate::persistence::codec::decode_polyline(&place.encoded_coords).expect("line");

    assert!(line.len() >= 2);
    assert!(line.iter().all(|p| p.elevation.is_some()));
    assert_eq!(line.first().unwrap().elevation, Some(500.0));
    assert_eq!(line.last().unwrap().elevation, Some(519.0));
}

#[test]
fn a_section_beyond_the_radius_by_its_start_is_left_out() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add_section(&mut engine, "far", 5_000.0, &[(80.0, 1_695_000_000)]);

    assert!(read(&engine, "Ride").is_empty());
}

/// A run planned as typed words, followed, with its work parts read from them.
fn planned_run(engine: &PersistentEngine, text: &str) -> String {
    let draft = WeekPlanDraft {
        week: "2026-01-05".into(),
        day: Some("2026-01-06".into()),
        sport: "Run".into(),
        text: text.into(),
        follow: Some(true),
        kind: Some(WeekPlanKind::Session),
        ..WeekPlanDraft::default()
    };
    apply(&engine.db, WeekPlanCommand::Add { draft }, 100)
        .expect("add the session")
        .after
        .remove(0)
        .id
}

/// Scenario: a planned session with a work part offers the sections that outlast the part by no
/// more than a quarter of it, a distance part by length and a time part by best time.
///
/// Expected behaviour: a section shorter than the part, or longer than a quarter past it, is left
/// out, and so is a best time that falls short of the part or runs a quarter past it.
#[test]
fn a_work_part_offers_a_section_up_to_a_quarter_past_it() {
    // The session's words, then each section as (id, length in metres, best in seconds), then the
    // sections the places offer.
    let cases: &[(&str, &[(&str, f64, f64)], &[&str])] = &[
        (
            "4x1000m",
            &[
                ("at-1200m", 1_200.0, 200.0),
                ("over-1400m", 1_400.0, 200.0),
                ("under-600m", 600.0, 200.0),
            ],
            &["at-1200m"],
        ),
        (
            "4x3min",
            &[("best-200s", 1_000.0, 200.0), ("best-300s", 1_000.0, 300.0)],
            &["best-200s"],
        ),
    ];
    for (text, sections, offered) in cases {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        let session = planned_run(&engine, text);
        for (i, (id, metres, best)) in sections.iter().enumerate() {
            let north = 100.0 + i as f64 * 20.0;
            add_section_of_sports(&mut engine, id, north, &[(*best, 1_695_000_000, "Run")]);
            // Each lap runs the whole section, so its time is a record the place is judged on.
            engine
                .db
                .execute(
                    "UPDATE sections SET distance_meters = ?2, sport_type = 'Run' WHERE id = ?1",
                    params![id, metres],
                )
                .expect("set the length and sport");
            engine
                .db
                .execute(
                    "UPDATE section_activities SET distance_meters = ?2 WHERE section_id = ?1",
                    params![id, metres],
                )
                .expect("set the lap length");
            // The stored best a time part is judged on, as the ranking would write it.
            engine
                .db
                .execute(
                    "INSERT INTO section_rank_inputs (section_id, sport_type, traversal_count,
                            last_date, improvement_score, anomaly_score, best_time_secs,
                            median_recent_secs, trend)
                     VALUES (?1, 'Run', 9, 1695000000, 0, 0, ?2, ?2, 0)",
                    params![id, best],
                )
                .expect("store the best time");
        }

        let found = fitting_places(
            &engine.db,
            FfiPlanOwner::Athlete,
            &session,
            Some((FIX_LAT, FIX_LNG)),
            FfiFitTerrain::All,
            LineAsk::default(),
        );

        let mut got: Vec<&str> = found.places.iter().map(|p| p.place.id.as_str()).collect();
        got.sort_unstable();
        let mut want = offered.to_vec();
        want.sort_unstable();
        assert_eq!(got, want, "the places offered for {text}");
    }
}

/// The link's reply to a watch's `nearby.places` request at the fix.
fn watch_reply(engine: &PersistentEngine, sport: &str) -> String {
    let request = serde_json::json!({
        "id": 11,
        "method": "nearby.places",
        "params": { "latitude": FIX_LAT, "longitude": FIX_LNG, "sport": sport },
    })
    .to_string();
    let caller = crate::remote::protocol::Caller {
        reach: crate::remote::protocol::Reach::Watch,
        ..crate::remote::protocol::Caller::default()
    };
    crate::remote::protocol::answer_from(&engine.db, &caller, &request)
}

#[test]
fn the_watch_reply_lists_the_section_first_with_its_best_and_last_time() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add_long_route(&mut engine, "long", -1_500.0, 100.0);
    add_section(
        &mut engine,
        "climb",
        300.0,
        &[(80.0, 1_695_000_000), (90.0, 1_699_000_000)],
    );

    let text = watch_reply(&engine, "Ride");

    let reply: serde_json::Value = serde_json::from_str(&text).expect("reply is JSON");
    assert!(reply["error"].is_null(), "{text}");
    assert_eq!(reply["id"], 11, "{text}");
    let places = reply["result"]["places"].as_array().expect("places");
    assert_eq!(places[0]["kind"], "section");
    assert_eq!(places[0]["id"], "climb");
    assert_eq!(places[0]["bestTimeSeconds"], 80);
    assert_eq!(places[0]["lastTimeSeconds"], 90);
    assert_eq!(places[1]["id"], "long");
}

#[test]
fn the_watch_reply_over_an_empty_library_is_an_empty_list() {
    let engine = PersistentEngine::in_memory().expect("engine");

    let text = watch_reply(&engine, "Ride");

    let reply: serde_json::Value = serde_json::from_str(&text).expect("reply is JSON");
    assert_eq!(reply["result"]["places"], serde_json::json!([]));
}

/// A library of 1,600 activities, ten routes of 160 attempts: the read's work is the statements
/// it issues, and it must stay at the count a library of two attempts per route costs.
#[test]
fn the_watch_read_over_sixteen_hundred_activities_issues_no_more_statements() {
    let few = statements_of_read(&mut library(2));
    let many = statements_of_read(&mut library(160));

    assert!(
        many <= few + GROUP_LEVEL_SLACK,
        "a read over 1,600 activities issued {many} statements, against {few} over 20"
    );
}

/// Scenario: a watch asks for each nearby line capped and packed.
///
/// Expected behaviour: with a cap and `packed`, each place carries `packed_line` decoding to at
/// most the cap and an empty `encoded_coords`; with the default ask the polyline is carried as
/// before and nothing is packed.
#[test]
fn a_nearby_line_is_capped_and_packed_when_asked() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add_route(&mut engine, "near", 100.0, "Ride", [1000, 1100]);

    let asked = LineAsk {
        max_points: 5,
        packed: true,
    };
    let places = nearby_places(&engine.db, FIX_LAT, FIX_LNG, "Ride", ALL_KINDS, None, asked);
    assert_eq!(places.len(), 1);
    assert!(places[0].encoded_coords.is_empty());
    let line = crate::persistence::codec::unpack_line(places[0].packed_line.as_ref().unwrap())
        .expect("a packed line");
    assert!(!line.is_empty() && line.len() <= 5, "{}", line.len());

    let plain = read(&engine, "Ride");
    assert!(plain[0].packed_line.is_none());
    assert!(!plain[0].encoded_coords.is_empty());
}

#[test]
fn a_section_shows_only_the_asked_sports_laps_and_is_offered_by_them() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add_section_of_sports(
        &mut engine,
        "climb",
        300.0,
        &[
            (60.0, 1_690_000_000, "Ride"),
            (62.0, 1_691_000_000, "Ride"),
            (64.0, 1_692_000_000, "Ride"),
            (200.0, 1_695_000_000, "Run"),
            (240.0, 1_699_000_000, "Run"),
        ],
    );

    let run = read(&engine, "Run");

    assert_eq!(run.len(), 1);
    assert_eq!(run[0].sport_type, "Run");
    assert_eq!(run[0].pass_count, 2);
    assert_eq!(run[0].best_time_seconds, Some(200));
    assert_eq!(run[0].best_date, Some(crate::WholeNumber(1_695_000_000)));
    assert_eq!(run[0].last_time_seconds, Some(240));
    assert_eq!(run[0].last_date, Some(crate::WholeNumber(1_699_000_000)));

    let ride = read(&engine, "Ride");
    assert_eq!(ride[0].pass_count, 3);
    assert_eq!(ride[0].best_time_seconds, Some(60));
    assert_eq!(ride[0].last_time_seconds, Some(64));
}

const GUIDE_STEP_DEGREES: f64 = 0.0005;

/// A section drawn as `line`, with one pass per entry of `passes`: whether it runs the line
/// backwards, its date and its elapsed seconds at each sample of its own track.
fn add_guided(
    engine: &mut PersistentEngine,
    id: &str,
    name: Option<&str>,
    line: &[GpsPoint],
    passes: &[(bool, i64, Vec<u32>)],
) {
    let length: f64 = line
        .windows(2)
        .map(|w| {
            crate::persistence::haversine_distance_meters(
                w[0].latitude,
                w[0].longitude,
                w[1].latitude,
                w[1].longitude,
            )
        })
        .sum();
    let lats = line.iter().map(|p| p.latitude);
    let lngs = line.iter().map(|p| p.longitude);
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_blob,
                                   distance_meters, elevation_gain_m, visit_count,
                                   bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES (?1, 'auto', ?2, 'Ride', ?3, ?4, 0.0, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                name,
                crate::persistence::codec::serialize_track_points(line),
                length,
                passes.len() as i64,
                lats.clone().fold(f64::MAX, f64::min),
                lats.fold(f64::MIN, f64::max),
                lngs.clone().fold(f64::MAX, f64::min),
                lngs.fold(f64::MIN, f64::max),
            ],
        )
        .expect("insert section");
    for (i, (reverse, date, times)) in passes.iter().enumerate() {
        let activity = format!("{id}-act-{i}");
        let mut track = line.to_vec();
        if *reverse {
            track.reverse();
        }
        engine
            .add_activity(activity.clone(), track, "Ride".to_string())
            .expect("add activity");
        let mut m = metrics(&activity, "Ride", 10_000.0, 3_000);
        m.date = *date;
        engine.set_activity_metrics(vec![m]).expect("metrics");
        engine.set_time_streams_flat(&[activity.clone()], times, &[0]);
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, start_index, end_index,
                                                 distance_meters, lap_time, direction)
                 VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6)",
                params![
                    id,
                    activity,
                    line.len() as i64,
                    length,
                    f64::from(*times.last().unwrap()),
                    if *reverse { "reverse" } else { "same" },
                ],
            )
            .expect("insert pass");
    }
}

/// A straight line `intervals` steps long running north from the fix.
fn straight(intervals: usize) -> Vec<GpsPoint> {
    (0..=intervals)
        .map(|i| GpsPoint::new(FIX_LAT + i as f64 * GUIDE_STEP_DEGREES, FIX_LNG))
        .collect()
}

/// A line of `vertices` points swinging 23 m either side of a northward course.
fn zigzag(vertices: usize) -> Vec<GpsPoint> {
    (0..vertices)
        .map(|i| {
            let side = if i % 2 == 0 { -0.0003 } else { 0.0003 };
            GpsPoint::new(FIX_LAT + i as f64 * GUIDE_STEP_DEGREES, FIX_LNG + side)
        })
        .collect()
}

/// Scenario: the watch follows a section run up in 252 seconds and down in 180.
///
/// Expected behaviour: the guide answers a clock for each direction, each from 0 at its start
/// gate to its own best time at its end gate and never falling, with the best and the latest
/// time of each.
#[test]
fn a_guide_answers_a_clock_for_each_direction_run() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let line = straight(36);
    let up: Vec<u32> = (0..=36).map(|i| i * 7).collect();
    let slower_up: Vec<u32> = (0..=36).map(|i| i * 8).collect();
    let down: Vec<u32> = (0..=36).map(|i| i * 5).collect();
    add_guided(
        &mut engine,
        "gx",
        Some("Hill"),
        &line,
        &[
            (false, 1_690_000_000, up),
            (true, 1_695_000_000, down),
            (false, 1_699_000_000, slower_up),
        ],
    );

    let guide = section_guide(&engine.db, "gx", "Ride").expect("guide");

    assert_eq!(guide.name, "Hill");
    assert_eq!(guide.directions.len(), 2);
    let (forward, reverse) = (&guide.directions[0], &guide.directions[1]);
    assert!(!forward.reverse && reverse.reverse);
    assert_eq!((forward.best_seconds, forward.last_seconds), (252.0, 288.0));
    assert_eq!((reverse.best_seconds, reverse.last_seconds), (180.0, 180.0));
    for (direction, total) in [(forward, 252.0), (reverse, 180.0)] {
        assert_eq!(direction.seconds.len(), guide.points.len());
        assert_eq!(direction.seconds.first().copied(), Some(0.0));
        assert!((direction.seconds.last().unwrap() - total).abs() < 1e-6);
        assert!(direction.seconds.windows(2).all(|w| w[1] >= w[0]));
    }
    assert_eq!(guide.points.len(), GUIDE_MIN_POINTS);
}

/// Scenario: a section with no name of its own is opened on the watch.
///
/// Expected behaviour: the guide's name is the label the athlete sees elsewhere, never the id.
#[test]
fn a_guide_for_an_unnamed_section_answers_its_shown_name() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let times: Vec<u32> = (0..=36).map(|i| i * 7).collect();
    add_guided(
        &mut engine,
        "gx",
        None,
        &straight(36),
        &[(false, 1_690_000_000, times)],
    );

    let guide = section_guide(&engine.db, "gx", "Ride").expect("guide");

    assert!(!guide.name.is_empty());
    assert_ne!(guide.name, "gx");
}

/// Scenario: the best pass of a straight 2 km section climbs slowly for half of it then
/// descends fast.
///
/// Expected behaviour: the guide's line is thinned for time as well as shape, so no time
/// interpolated between its points lies more than 6 seconds from the pass's own clock.
#[test]
fn a_guide_keeps_the_points_where_the_pace_changes() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let line = straight(200);
    let times: Vec<u32> = (0..=200)
        .map(|i| {
            if i <= 70 {
                i * 4
            } else {
                280 + (i - 70) * 6 / 10
            }
        })
        .collect();
    add_guided(
        &mut engine,
        "gx",
        Some("Hill"),
        &line,
        &[(false, 1_690_000_000, times.clone())],
    );

    let guide = section_guide(&engine.db, "gx", "Ride").expect("guide");

    let clock = &guide.directions[0].seconds;
    let total = f64::from(*times.last().unwrap());
    let metres: Vec<f64> = guide.points.iter().map(|p| p[1]).collect();
    let span = metres.last().unwrap();
    // The pass's own clock at a vertex, read at its distance along the straight line.
    let own = |m: f64| f64::from(times[(m / span * 200.0).round() as usize]);
    for i in 0..=200 {
        let m = i as f64 / 200.0 * span;
        let after = metres
            .partition_point(|&p| p <= m)
            .clamp(1, metres.len() - 1);
        let (m0, m1) = (metres[after - 1], metres[after]);
        let at = clock[after - 1] + (m - m0) / (m1 - m0) * (clock[after] - clock[after - 1]);
        assert!(
            (at - own(m)).abs() <= 6.0,
            "{at} against {} at {m} m",
            own(m)
        );
    }
    assert!((clock.last().unwrap() - total).abs() < 1e-6);
    assert!(guide.within_tolerance);
}

/// Scenario: a winding section whose shape needs more than the 32 points a guide starts with.
///
/// Expected behaviour: the guide adds points until the line is within tolerance, and a section
/// still missing at the cap says so.
#[test]
fn a_winding_guide_gets_the_points_it_needs_up_to_a_cap() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let steady = |vertices: usize| -> Vec<u32> { (0..vertices as u32).map(|i| i * 3).collect() };
    add_guided(
        &mut engine,
        "few",
        Some("Few"),
        &zigzag(45),
        &[(false, 1_690_000_000, steady(45))],
    );
    add_guided(
        &mut engine,
        "many",
        Some("Many"),
        &zigzag(100),
        &[(false, 1_690_000_000, steady(100))],
    );

    let few = section_guide(&engine.db, "few", "Ride").expect("guide");
    let many = section_guide(&engine.db, "many", "Ride").expect("guide");

    assert!(few.points.len() > GUIDE_MIN_POINTS);
    assert!(few.within_tolerance);
    assert_eq!(many.points.len(), GUIDE_MAX_POINTS);
    assert!(!many.within_tolerance);
}

/// Scenario: a section the athlete has never timed a pass over is asked for.
///
/// Expected behaviour: there is no guide to follow.
#[test]
fn a_section_with_no_counted_pass_has_no_guide() {
    let engine = PersistentEngine::in_memory().expect("engine");

    assert_eq!(section_guide(&engine.db, "none", "Ride"), None);
}

/// Scenario: starts gathered in a town, in a second town 12 km off and a few far away, all in one
/// six-degree block.
///
/// Expected behaviour: the usual start lies in the town the athlete starts from most, not at the
/// mean of every start.
#[test]
fn the_usual_start_lies_where_the_athlete_starts_most() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let mut seed = 0_u64;
    let mut jitter = move || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((seed >> 33) as f64 / (1u64 << 31) as f64) - 0.5
    };
    let mut all = Vec::new();
    for (count, north, tag) in [(60, 0.0, "a"), (40, 12_000.0, "b"), (5, 150_000.0, "c")] {
        for i in 0..count {
            let lat = FIX_LAT + (north + jitter() * 300.0) / METRES_PER_DEGREE;
            let lng = FIX_LNG + jitter() * 300.0 / (METRES_PER_DEGREE * FIX_LAT.to_radians().cos());
            let id = format!("{tag}{i:03}");
            engine
                .add_activity(id.clone(), track(lat, lng), "Run".to_string())
                .expect("add activity");
            all.push(metrics(&id, "Run", 5_000.0, 1_800));
        }
    }
    engine.set_activity_metrics(all).expect("metrics");

    let (lat, lng) = crate::persistence::screens::fitting_places::usual_start(&engine.db, &["Run"])
        .expect("anchor");

    let away = crate::persistence::nearby_routes::metres_to_point(
        &crate::GpsPoint {
            latitude: lat,
            longitude: lng,
            elevation: None,
        },
        FIX_LAT,
        FIX_LNG,
    );
    assert!(away < 500.0, "anchor {away} m from the first town");
}
