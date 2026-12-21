//! Contract tests for the per-screen data bundles.
//!
//! Each bundle replaces a fan-out of individual engine reads, so every test
//! here asserts the bundle field-for-field against the calls it replaced on a
//! fixture dataset. A drift between the two is the failure mode these guard.
//!
//! Strategy follows `encounters.rs`: a real `PersistentEngine` (so
//! migrations run) with fixtures written through a parallel rusqlite
//! connection, plus GPS tracks added through the engine API so trace
//! extraction has something to work on.
//!
//! Run: `cargo test --test app -p veloqrs -- screen_bundles::`

use rusqlite::{Connection, params};
use std::path::PathBuf;
use tempfile::TempDir;
use veloqrs::{GpsPoint, PersistentEngine};

struct Setup {
    engine: PersistentEngine,
    raw: Connection,
    _tmp: TempDir,
}

fn setup() -> Setup {
    let tmp = TempDir::new().expect("temp dir");
    let path: PathBuf = tmp.path().join("test.db");
    let path_str = path.to_str().unwrap().to_string();

    let engine = PersistentEngine::new(&path_str).expect("engine new");
    let raw = Connection::open(&path).expect("raw open");

    Setup {
        engine,
        raw,
        _tmp: tmp,
    }
}

/// A straight west-to-east line of `count` points, one every ~11m.
fn line(start_lat: f64, start_lng: f64, count: usize) -> Vec<GpsPoint> {
    (0..count)
        .map(|i| GpsPoint::new(start_lat, start_lng + (i as f64) * 0.0001))
        .collect()
}

fn insert_section(
    db: &Connection,
    id: &str,
    section_type: &str,
    name: &str,
    polyline: &[GpsPoint],
    source_activity_id: Option<&str>,
) {
    db.execute(
        "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                               distance_meters, disabled, version, source_activity_id)
         VALUES (?1, ?2, ?3, 'Ride', ?4, 800.0, 0, 1, ?5)",
        params![
            id,
            section_type,
            name,
            serde_json::to_string(polyline).expect("encode polyline"),
            source_activity_id
        ],
    )
    .expect("insert section");
}

fn insert_traversal(db: &Connection, section_id: &str, activity_id: &str, lap_time_s: f64) {
    db.execute(
        "INSERT INTO section_activities (section_id, activity_id, direction, start_index,
                                         end_index, distance_meters, lap_time, lap_pace, excluded)
         VALUES (?1, ?2, 'same', 0, 40, 800.0, ?3, ?4, 0)",
        params![section_id, activity_id, lap_time_s, 800.0 / lap_time_s],
    )
    .expect("insert traversal");
}

fn metrics(id: &str, date: i64) -> veloqrs::FfiActivityMetrics {
    veloqrs::FfiActivityMetrics {
        activity_id: id.to_string(),
        name: format!("Fixture {}", id),
        date: date as f64,
        distance: 1000.0,
        moving_time: 300,
        elapsed_time: 300,
        elevation_gain: 0.0,
        avg_hr: None,
        avg_power: None,
        sport_type: "Ride".to_string(),
        training_load: None,
        ftp: None,
    }
}

/// Two activities over the same line, one auto section and one custom section
/// on top of it, with a faster and a slower traversal of each.
fn populated() -> Setup {
    let mut s = setup();
    let track = line(46.2, 7.35, 60);

    s.engine
        .add_activity("a1".to_string(), track.clone(), "Ride".to_string())
        .expect("add a1");
    s.engine
        .add_activity("a2".to_string(), track.clone(), "Ride".to_string())
        .expect("add a2");
    s.engine
        .set_activity_metrics_extended(vec![
            metrics("a1", 1_700_000_000),
            metrics("a2", 1_700_086_400),
        ])
        .expect("set metrics");

    let polyline = line(46.2, 7.35, 30);
    insert_section(&s.raw, "auto1", "auto", "Auto Climb", &polyline, None);
    insert_section(
        &s.raw,
        "cust1",
        "custom",
        "My Portion",
        &polyline,
        Some("a1"),
    );

    insert_traversal(&s.raw, "auto1", "a1", 200.0);
    insert_traversal(&s.raw, "auto1", "a2", 240.0);
    insert_traversal(&s.raw, "cust1", "a1", 210.0);

    s
}

// ============================================================================
// Activity detail
// ============================================================================

#[test]
fn test_activity_detail_pr_sections_require_a_rival() {
    let _serial_state = crate::serial_state();
    let s = populated();
    let bundle = s.engine.activity_detail_data("a1", 2);
    assert_eq!(bundle.pr_section_ids, vec!["auto1"]);
    assert!(!bundle.pr_section_ids.contains(&"cust1".to_string()));
}

/// Scenario: an activity holds the record on one section and only a custom
/// section otherwise.
///
/// Expected behaviour: the read's preview names each record section with this
/// activity's time on it, and nothing for a section it holds no record on.
#[test]
fn test_activity_detail_preview_lists_the_record_sections_with_their_times() {
    let _serial_state = crate::serial_state();
    let s = populated();
    let bundle = s.engine.activity_detail_data("a1", 2);
    let encounter = bundle
        .encounters
        .iter()
        .find(|e| e.section_id == "auto1" && e.is_pr)
        .expect("a1's record encounter");

    assert_eq!(bundle.preview.records.len(), 1);
    let record = &bundle.preview.records[0];
    assert_eq!(record.section_name, encounter.section_name);
    assert_eq!(record.time_seconds, encounter.lap_time);
    assert!(bundle.encounters.iter().any(|e| e.section_id == "cust1"));
}

#[test]
fn test_activity_detail_first_reverse_section_outing_has_no_pr() {
    let _serial_state = crate::serial_state();
    let s = populated_with_pr_candidate(1_700_150_000);
    s.raw
        .execute(
            "UPDATE section_activities SET direction = 'reverse', lap_time = 150.0 WHERE section_id = 'auto1' AND activity_id = 'a3'",
            [],
        )
        .unwrap();
    let bundle = s.engine.activity_detail_data("a3", 2);
    assert!(!bundle.pr_section_ids.contains(&"auto1".to_string()));
    let forward = s.engine.activity_detail_data("a1", 2);
    assert!(forward.pr_section_ids.contains(&"auto1".to_string()));
}

#[test]
fn test_section_record_out_and_back_keeps_each_direction() {
    let _serial_state = crate::serial_state();
    let mut s = populated();
    s.raw
        .execute(
            "INSERT INTO section_activities (section_id, activity_id, direction, start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
             VALUES ('auto1', 'a1', 'reverse', 41, 59, 800.0, 150.0, 5.333333, 0)",
            [],
        )
        .unwrap();
    let result = s.engine.get_section_performances("auto1");
    let out_and_back = result
        .records
        .iter()
        .find(|r| r.activity_id == "a1")
        .unwrap();
    assert_eq!(out_and_back.best_time, 200.0);
    assert_eq!(out_and_back.direction, "same");
    assert_eq!(
        result.best_reverse_record.as_ref().unwrap().best_time,
        150.0
    );
}

// ============================================================================
// Map tab
// ============================================================================

#[test]
fn map_screen_name_needle_narrows_the_activities_but_not_the_chip_counts() {
    let _serial_state = crate::serial_state();
    let s = populated();
    let read = |needle: &str| {
        s.engine.map_screen_data(
            &veloqrs::FfiMapFilter {
                is_metric: true,
                name_needle: needle.to_string(),
                ..veloqrs::FfiMapFilter::window(1_600_000_000, 1_800_000_000)
            },
            false,
            false,
        )
    };

    let one = read("  FIXTURE A2 ");
    let ids: Vec<&str> = one
        .activities
        .iter()
        .map(|a| a.activity_id.as_str())
        .collect();
    assert_eq!(ids, vec!["a2"], "case and surrounding space do not matter");
    assert_eq!(one.activity_count, 2);
    let whole: u32 = read("").category_counts.iter().map(|c| c.count).sum();
    let counted: u32 = one.category_counts.iter().map(|c| c.count).sum();
    assert_eq!(counted, whole, "chips count the window, before the needle");

    assert_eq!(read("fixture").activities.len(), 2);
    assert_eq!(
        read("   ").activities.len(),
        2,
        "a blank needle matches all"
    );
    assert!(read("no such ride").activities.is_empty());
}

// ============================================================================
// Map sections
// ============================================================================

/// Scenario: detection left `auto1` labelled Run, but every outing that takes
/// it is a ride.
/// Expected behaviour: no read lists it under Run, and every read lists it
/// under Ride. The sports that took the ground decide, never the label.
#[test]
fn a_section_is_listed_under_the_sports_that_took_it_and_not_its_label() {
    let _serial_state = crate::serial_state();
    let s = populated();
    s.raw
        .execute(
            "UPDATE sections SET sport_type = 'Run' WHERE id = 'auto1'",
            [],
        )
        .expect("relabel");

    let has_auto1 = |ids: Vec<String>| ids.iter().any(|id| id == "auto1");
    let map = |sport| {
        s.engine
            .get_map_sections(Some(sport), None)
            .into_iter()
            .map(|x| x.id)
            .collect::<Vec<_>>()
    };
    let catalogue = |sport| {
        s.engine
            .get_sections_filtered(Some(sport), None)
            .into_iter()
            .map(|x| x.id)
            .collect::<Vec<_>>()
    };
    let summaries = |sport| {
        s.engine
            .get_section_summaries_for_sport(sport)
            .into_iter()
            .map(|x| x.id)
            .collect::<Vec<_>>()
    };

    assert!(
        !has_auto1(map("Run")),
        "the map listed a ride-only section under Run"
    );
    assert!(
        !has_auto1(catalogue("Run")),
        "the catalogue listed it under Run"
    );
    assert!(
        !has_auto1(summaries("Run")),
        "the summaries listed it under Run"
    );
    assert!(has_auto1(map("Ride")));
    assert!(has_auto1(catalogue("Ride")));
    assert!(has_auto1(summaries("Ride")));
}

// ============================================================================
// Widget snapshot
// ============================================================================

// ============================================================================
// Route detail
// ============================================================================

/// One attempt at the fixture route: its sport, how many days ago, its
/// distance and moving time, its match, and whether it was taken out.
struct Attempt {
    id: &'static str,
    sport: &'static str,
    days_ago: i64,
    distance: f64,
    moving_time: u32,
    match_percentage: f64,
    excluded: bool,
}

const ATTEMPTS: [Attempt; 6] = [
    Attempt {
        id: "ride_old",
        sport: "Ride",
        days_ago: 60,
        distance: 1000.0,
        moving_time: 270,
        match_percentage: 95.0,
        excluded: false,
    },
    Attempt {
        id: "ride_new",
        sport: "Ride",
        days_ago: 10,
        distance: 1010.0,
        moving_time: 300,
        match_percentage: 92.0,
        excluded: false,
    },
    // Half as long again as the others, so outside the band and faster.
    Attempt {
        id: "ride_long",
        sport: "Ride",
        days_ago: 5,
        distance: 1500.0,
        moving_time: 268,
        match_percentage: 70.0,
        excluded: false,
    },
    Attempt {
        id: "ride_excluded",
        sport: "Ride",
        days_ago: 3,
        distance: 1000.0,
        moving_time: 200,
        match_percentage: 90.0,
        excluded: true,
    },
    Attempt {
        id: "run_a",
        sport: "Run",
        days_ago: 8,
        distance: 1000.0,
        moving_time: 400,
        match_percentage: 88.0,
        excluded: false,
    },
    Attempt {
        id: "run_b",
        sport: "Run",
        days_ago: 4,
        distance: 1000.0,
        moving_time: 420,
        match_percentage: 87.0,
        excluded: false,
    },
];

/// A route of [`ATTEMPTS`], all ridden the route's own way.
fn route_with_attempts() -> Setup {
    let mut s = setup();
    let now = chrono::Utc::now().timestamp();
    for a in &ATTEMPTS {
        s.engine
            .add_activity(a.id.to_string(), line(46.2, 7.35, 60), a.sport.to_string())
            .expect("add attempt");
    }
    s.engine
        .set_activity_metrics_extended(
            ATTEMPTS
                .iter()
                .map(|a| veloqrs::FfiActivityMetrics {
                    distance: a.distance,
                    moving_time: a.moving_time,
                    elapsed_time: a.moving_time,
                    sport_type: a.sport.to_string(),
                    ..metrics(a.id, now - a.days_ago * 86_400)
                })
                .collect(),
        )
        .expect("set metrics");
    let ids: Vec<&str> = ATTEMPTS.iter().map(|a| a.id).collect();
    s.raw
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
             VALUES ('loop', 'ride_old', ?1, 'Ride', ?2)",
            params![serde_json::to_string(&ids).unwrap(), ids.len() as i64],
        )
        .expect("insert group");
    for a in &ATTEMPTS {
        s.raw
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
                 VALUES ('loop', ?1, ?2, 'same', ?3)",
                params![a.id, a.match_percentage, a.excluded],
            )
            .expect("insert match");
    }
    s
}

fn chart_ids(points: &[veloqrs::FfiSectionChartPoint]) -> Vec<&str> {
    points.iter().map(|p| p.activity_id.as_str()).collect()
}

#[test]
fn route_performance_ranges_the_chart_and_bests_and_keeps_the_calendar() {
    let _serial_state = crate::serial_state();
    let s = route_with_attempts();

    let whole = s
        .engine
        .route_detail_performance("loop", 0, Some("Ride"), None);
    let ranged = s
        .engine
        .route_detail_performance("loop", 30, Some("Ride"), None);

    assert_eq!(chart_ids(&ranged.chart_data.points), vec!["ride_new"]);
    assert!(
        ranged
            .lap_records
            .iter()
            .flat_map(|r| &r.laps)
            .any(|lap| lap.activity_id == "ride_long"),
        "the attempt left off the chart stays in the lap records"
    );
    assert!(ranged.chart_data.points.iter().all(|p| !p.is_best));
    let best = ranged.performances.best_forward_record.as_ref().unwrap();
    assert_eq!(best.activity_id, "ride_new");
    assert!(
        !ranged.best_forward_is_record,
        "the record is outside the range"
    );
    assert_eq!(
        format!("{:?}", ranged.calendar_summary),
        format!("{:?}", whole.calendar_summary)
    );
}

/// One attempt at a route that carries a heart rate, or does not.
struct HeartAttempt {
    id: &'static str,
    sport: &'static str,
    days_ago: i64,
    distance: f64,
    moving_time: u32,
    avg_hr: Option<u16>,
    excluded: bool,
    direction: &'static str,
}

/// A route whose attempts are `attempts`, each taken in its own direction.
fn route_of(attempts: &[HeartAttempt]) -> Setup {
    let mut s = setup();
    let now = chrono::Utc::now().timestamp();
    for a in attempts {
        s.engine
            .add_activity(a.id.to_string(), line(46.2, 7.35, 60), a.sport.to_string())
            .expect("add attempt");
    }
    s.engine
        .set_activity_metrics_extended(
            attempts
                .iter()
                .map(|a| veloqrs::FfiActivityMetrics {
                    distance: a.distance,
                    moving_time: a.moving_time,
                    elapsed_time: a.moving_time,
                    avg_hr: a.avg_hr,
                    sport_type: a.sport.to_string(),
                    ..metrics(a.id, now - a.days_ago * 86_400)
                })
                .collect(),
        )
        .expect("set metrics");
    let ids: Vec<&str> = attempts.iter().map(|a| a.id).collect();
    s.raw
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
             VALUES ('loop', ?1, ?2, 'Ride', ?3)",
            params![ids[0], serde_json::to_string(&ids).unwrap(), ids.len() as i64],
        )
        .expect("insert group");
    for a in attempts {
        s.raw
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
                 VALUES ('loop', ?1, 90.0, ?2, ?3)",
                params![a.id, a.direction, a.excluded],
            )
            .expect("insert match");
    }
    s
}

const fn ride(
    id: &'static str,
    days_ago: i64,
    moving_time: u32,
    avg_hr: Option<u16>,
) -> HeartAttempt {
    HeartAttempt {
        id,
        sport: "Ride",
        days_ago,
        distance: 1000.0,
        moving_time,
        avg_hr,
        excluded: false,
        direction: "same",
    }
}

/// Scenario: a route ridden six times its own way at a steady pace and pulse,
/// with three faster, lower-pulse rides the other way among the later ones.
/// Pooled, the reverse rides' lower cost reads as an improving trend.
///
/// Expected behaviour: the trend is taken in the latest counted attempt's
/// direction, so it is flat over six efforts; once the newest ride is the
/// other way, it is taken over the reverse rides alone.
#[test]
fn route_efficiency_trend_is_taken_in_the_latest_direction() {
    let _serial_state = crate::serial_state();
    let reverse = |id, days_ago| HeartAttempt {
        direction: "reverse",
        ..ride(id, days_ago, 200, Some(140))
    };
    let mut attempts = vec![
        ride("same_a", 90, 300, Some(150)),
        ride("same_b", 80, 300, Some(150)),
        ride("same_c", 70, 300, Some(150)),
        reverse("back_a", 60),
        ride("same_d", 50, 300, Some(150)),
        reverse("back_b", 40),
        ride("same_e", 30, 300, Some(150)),
        reverse("back_c", 20),
        ride("same_f", 10, 300, Some(150)),
    ];

    let s = route_of(&attempts);
    let trend = s
        .engine
        .route_detail_performance("loop", 0, Some("Ride"), None)
        .efficiency_trend
        .expect("six same-way attempts carry heart rate");
    assert_eq!(trend.effort_count, 6);
    assert_eq!(trend.direction, veloqrs::EfficiencyDirection::Flat);
    assert!(trend.points.iter().all(|p| p.pace_secs_per_km == 300.0));
    drop(s);

    attempts.push(reverse("back_d", 5));
    let s = route_of(&attempts);
    let trend = s
        .engine
        .route_detail_performance("loop", 0, Some("Ride"), None)
        .efficiency_trend
        .expect("four reverse attempts carry heart rate");
    assert_eq!(trend.effort_count, 4);
    assert!(trend.points.iter().all(|p| p.pace_secs_per_km == 200.0));
}

// ============================================================================
// Insights
// ============================================================================

fn insights_params() -> veloqrs::FfiInsightsParams {
    let now = 1_700_200_000;
    veloqrs::FfiInsightsParams {
        history_limit: 20,
        current_start: (now - 7 * 86_400) as f64,
        current_end: now as f64,
        prev_start: (now - 14 * 86_400) as f64,
        prev_end: (now - 7 * 86_400) as f64,
        chronic_start: (now - 35 * 86_400) as f64,
        today_start: (now - 86_400) as f64,
        include_sections: true,
        ranked_limit: 50,
        active_window_days: 90,
        efficiency_per_sport: 5,
        efficiency_min_hr_change_bpm: 1,
        efficiency_limit: 2,
        efficiency_min_efforts: 3,
        strength_month: veloqrs::FfiTimestampRange {
            start_ts: (now - 28 * 86_400) as f64,
            end_ts: now as f64,
        },
        strength_weeks: vec![veloqrs::FfiTimestampRange {
            start_ts: (now - 7 * 86_400) as f64,
            end_ts: now as f64,
        }],
        wellness_oldest: "2026-01-01".to_string(),
        wellness_newest: "2026-12-31".to_string(),
        hrv_window_days: 7,
        section_change_window_days: 14,
        stale_threshold_days: 30,
        stale_min_gain_percent: 3.0,
        stale_max_opportunities: 3,
        stale_min_traversals: 1,
        recent_pr_window_days: 7,
        recent_pr_min_outings: 3,
    }
}

/// `populated()` plus a third outing over the same line. A section earns a PR
/// slot only once three activities have travelled it.
fn populated_with_pr_candidate(third_date: i64) -> Setup {
    let mut s = populated();
    s.engine
        .add_activity("a3".to_string(), line(46.2, 7.35, 60), "Ride".to_string())
        .expect("add a3");
    s.engine
        .set_activity_metrics_extended(vec![metrics("a3", third_date)])
        .expect("set metrics a3");
    insert_traversal(&s.raw, "auto1", "a3", 190.0);
    s
}

/// Move the whole window so `end` is the call's present.
fn insights_params_ending(end: i64) -> veloqrs::FfiInsightsParams {
    let mut p = insights_params();
    p.current_end = end as f64;
    p.current_start = (end - 7 * 86_400) as f64;
    p.prev_start = (end - 14 * 86_400) as f64;
    p.prev_end = (end - 7 * 86_400) as f64;
    p.chronic_start = (end - 35 * 86_400) as f64;
    p.today_start = (end - 86_400) as f64;
    p
}

#[test]
fn insights_computes_performances_for_a_section_visited_this_week() {
    let _serial_state = crate::serial_state();
    let s = populated_with_pr_candidate(1_700_150_000);
    let p = insights_params_ending(1_700_200_000);

    let bundle = s.engine.insights_data(&p);

    assert!(s.engine.performance_computations() > 0);
    assert_eq!(
        bundle
            .recent_prs
            .iter()
            .map(|pr| pr.section_id.as_str())
            .collect::<Vec<_>>(),
        vec!["auto1"]
    );
}

#[test]
fn test_insights_pr_candidates_that_are_not_fresh_records_have_no_recent_record() {
    // (label, populated at, row change, window end)
    let cases = [
        (
            "test_insights_partial_laps_have_no_recent_record",
            1_700_150_000,
            "UPDATE section_activities SET direction = 'partial' WHERE section_id = 'auto1'",
            1_700_200_000,
        ),
        (
            "test_insights_first_reverse_outing_has_no_recent_record",
            1_700_850_000,
            "UPDATE section_activities SET direction = 'reverse', lap_time = 150.0 WHERE section_id = 'auto1' AND activity_id = 'a3'",
            1_700_900_000,
        ),
        (
            "test_insights_tied_best_has_no_recent_record",
            1_700_150_000,
            "UPDATE section_activities SET lap_time = 200.0 WHERE section_id = 'auto1' AND activity_id = 'a3'",
            1_700_200_000,
        ),
    ];
    for (label, populated_at, change, window_end) in cases {
        let _serial_state = crate::serial_state();
        let s = populated_with_pr_candidate(populated_at);
        s.raw.execute(change, []).unwrap();
        let bundle = s.engine.insights_data(&insights_params_ending(window_end));
        assert!(bundle.recent_prs.is_empty(), "{label}");
    }
}

/// Scenario: a section holds a fresh forward record and an older, faster
/// reverse record that has left the window.
///
/// Expected behaviour: the row shows the forward record, the most recently set
/// one, rather than losing it to the faster reverse record.
#[test]
fn a_fresh_record_in_one_direction_is_not_hidden_by_a_faster_old_one_in_the_other() {
    let _serial_state = crate::serial_state();
    let mut s = populated_with_pr_candidate(1_700_150_000);
    for (id, date, time) in [("a4", 1_690_000_000, 100.0), ("a5", 1_690_086_400, 120.0)] {
        s.engine
            .add_activity(id.to_string(), line(46.2, 7.35, 60), "Ride".to_string())
            .expect("add activity");
        s.engine
            .set_activity_metrics_extended(vec![metrics(id, date)])
            .expect("set metrics");
        insert_traversal(&s.raw, "auto1", id, time);
        s.raw
            .execute(
                "UPDATE section_activities SET direction = 'reverse' WHERE section_id = 'auto1' AND activity_id = ?1",
                [id],
            )
            .unwrap();
    }

    let bundle = s
        .engine
        .insights_data(&insights_params_ending(1_700_200_000));

    let times: Vec<f64> = bundle
        .recent_prs
        .iter()
        .filter(|pr| pr.section_id == "auto1")
        .map(|pr| pr.best_time)
        .collect();
    assert_eq!(times, vec![190.0]);
}

#[test]
fn insights_computes_performances_for_a_section_visited_on_the_window_edge() {
    let _serial_state = crate::serial_state();
    let end = 1_700_200_000;
    // The oldest date the seven-day window still holds.
    let s = populated_with_pr_candidate(end - 7 * 86_400);
    let p = insights_params_ending(end);

    let bundle = s.engine.insights_data(&p);

    assert!(s.engine.performance_computations() > 0);
    assert_eq!(bundle.recent_prs.len(), 1);
}

// ============================================================================
// Insights: sport types
// ============================================================================

// ============================================================================
// Startup
// ============================================================================

/// Scenario: the summary card judged its week hours and week count arrows in
/// TypeScript, from the two weeks the engine handed it.
///
/// Expected behaviour: with no census the device cannot say it holds either
/// week in full, so the bundle carries no arrow; the arrows' verdicts on a
/// whole pair of weeks are pinned where `week_trends` is.
#[test]
fn startup_draws_no_week_arrow_before_the_census_covers_the_weeks() {
    let _serial_state = crate::serial_state();
    let s = populated();
    let p = insights_params();

    let bundle = s.engine.startup_data(
        p.current_start as i64,
        p.current_end as i64,
        p.prev_start as i64,
        p.prev_end as i64,
        &[],
        false,
    );

    assert_eq!(bundle.summary_card.current_week.count, 2);
    assert_eq!(bundle.summary_card.prev_week.count, 0);
    assert_eq!(bundle.summary_card.week_count_trend, None);
    assert_eq!(bundle.summary_card.week_hours_trend, None);
}

// ============================================================================
// Launch
// ============================================================================

// ============================================================================
// Section detail
// ============================================================================

#[test]
fn section_detail_does_not_guess_a_type_when_its_row_cannot_be_read() {
    let mut s = populated();
    assert!(s.engine.get_section_by_id("cust1").is_some());
    s.raw
        .execute("DROP TABLE sections", [])
        .expect("remove section table from fixture");

    let detail = s.engine.section_detail_data("cust1");
    assert!(detail.section.is_none());
}

#[test]
fn test_section_detail_preserves_disabled_auto_identity() {
    let _serial_state = crate::serial_state();
    let s = populated();
    s.raw
        .execute(
            "UPDATE sections SET disabled = 1, superseded_by = 'cust1' WHERE id = 'auto1'",
            [],
        )
        .expect("retire auto section");

    let section = s
        .engine
        .section_detail_data("auto1")
        .section
        .expect("disabled section stays reachable by id");
    assert_eq!(section.section_type, "auto");
    assert!(section.disabled);
    assert_eq!(section.superseded_by.as_deref(), Some("cust1"));
    assert_eq!(section.route_ids, Some(Vec::new()));
    assert_eq!(section.activity_portions.len(), 2);
}

#[test]
fn test_section_detail_preserves_custom_source_slice() {
    let _serial_state = crate::serial_state();
    let s = populated();
    s.raw
        .execute(
            "UPDATE sections SET start_index = 4, end_index = 24 WHERE id = 'cust1'",
            [],
        )
        .expect("set source slice");
    s.raw
        .execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage,
                 direction, excluded) VALUES ('r1', 'a1', 100.0, 'same', 0)",
            [],
        )
        .expect("match source activity to route");
    s.raw
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                 activity_count) VALUES ('r1', 'a1', '[]', 'Ride', 2)",
            [],
        )
        .expect("route held by two activities");

    let section = s
        .engine
        .section_detail_data("cust1")
        .section
        .expect("custom section");
    assert_eq!(section.section_type, "custom");
    assert_eq!(section.source_activity_id.as_deref(), Some("a1"));
    assert_eq!(section.start_index, Some(4));
    assert_eq!(section.end_index, Some(24));
    assert_eq!(section.route_ids, Some(vec!["r1".to_string()]));
    assert_eq!(section.activity_portions.len(), 1);

    s.raw
        .execute(
            "DELETE FROM section_activities WHERE section_id = 'cust1'",
            [],
        )
        .expect("leave custom section linked by its source activity");
    let from_activity = s
        .engine
        .activity_detail_data("a1", 2)
        .custom_sections
        .into_iter()
        .find(|item| item.id == "cust1")
        .expect("source custom section in activity detail");
    let from_detail = s
        .engine
        .section_detail_data("cust1")
        .section
        .expect("source custom section in section detail");
    assert_eq!(from_detail.section_type, from_activity.section_type);
    assert_eq!(
        from_detail.source_activity_id,
        from_activity.source_activity_id
    );
    assert_eq!(from_detail.start_index, from_activity.start_index);
    assert_eq!(from_detail.end_index, from_activity.end_index);
    assert_eq!(from_detail.route_ids, from_activity.route_ids);
    assert!(from_detail.activity_portions.is_empty());
}

#[test]
fn test_section_detail_skips_a_corrupt_point_density_column() {
    // (label, row change)
    let cases = [
        (
            "test_section_detail_skips_corrupt_point_density_blob",
            "UPDATE sections SET point_density_blob = x'ff' WHERE id = 'auto1'",
        ),
        (
            "test_section_detail_skips_corrupt_point_density_json",
            "UPDATE sections SET point_density_json = 'broken' WHERE id = 'auto1'",
        ),
    ];
    for (label, change) in cases {
        let _serial_state = crate::serial_state();
        let s = populated();
        s.raw.execute(change, []).expect("corrupt point density");

        assert!(
            s.engine.section_detail_data("auto1").section.is_none(),
            "{label}"
        );
    }
}

/// Ledger rows for sections that left the catalogue, the way a fired
/// retirement writes them.
fn ledger(s: &Setup, rows: &[(&str, &str, &str)]) {
    for (id, kind, details) in rows {
        s.raw
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details)
                 VALUES (?1, '2026-08-01 00:00:00', ?2, ?3)",
                params![id, kind, details],
            )
            .expect("ledger row");
    }
}

#[test]
fn a_retirement_loop_ends_without_a_link() {
    let s = populated();
    ledger(
        &s,
        &[
            ("gone1", "merged", "{\"into\":\"gone2\"}"),
            ("gone2", "merged", "{\"into\":\"gone1\"}"),
        ],
    );

    let retirement = s
        .engine
        .section_detail_data("gone1")
        .retirement
        .expect("retired");

    assert!(retirement.into.is_none());
}

#[test]
fn a_restored_section_reads_as_the_normal_page() {
    let s = populated();
    ledger(&s, &[("auto1", "dissolved", "{}")]);

    let bundle = s.engine.section_detail_data("auto1");

    assert!(bundle.section.is_some());
    assert!(bundle.retirement.is_none());
}

// ============================================================================
// One bundle computes one section's performances once
// ============================================================================

/// One wellness day, carrying only what form is read from.
fn wellness_day(
    date: &str,
    ctl: Option<f64>,
    atl: Option<f64>,
) -> veloqrs::persistence::wellness::WellnessRow {
    veloqrs::persistence::wellness::WellnessRow {
        date: date.to_string(),
        ctl,
        atl,
        ramp_rate: None,
        hrv: None,
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        sleep_score: None,
        soreness: None,
        fatigue: None,
        stress: None,
        mood: None,
        motivation: None,
        raw: None,
    }
}

/// Form is fitness, fatigue and the difference, which every caller was sorting
/// a month of rows to reach. The bundle carries the day it was read from, so a
/// stale reading can be named rather than passed off as today's.
#[test]
fn the_bundle_carries_the_newest_form_reading_in_its_window() {
    let _serial_state = crate::serial_state();
    let mut s = populated();
    s.engine
        .upsert_wellness(&[
            wellness_day("2026-09-10", Some(40.0), Some(55.0)),
            wellness_day("2026-09-12", Some(42.0), Some(30.0)),
        ])
        .expect("store wellness");

    let mut p = insights_params();
    p.wellness_oldest = "2026-09-01".to_string();
    p.wellness_newest = "2026-09-30".to_string();

    let form = s.engine.insights_data(&p).form.expect("a window with rows");

    assert_eq!(
        form.date, "2026-09-12",
        "the newest day in the window is the reading"
    );
    assert_eq!(form.ctl, 42.0);
    assert_eq!(form.atl, 30.0);
}

/// A day the athlete logged without an upstream fitness figure is still the
/// newest day, and it reads as nothing rather than as a collapse to zero.
#[test]
fn a_newest_day_missing_its_figures_reads_as_zero_rather_than_reaching_back() {
    let _serial_state = crate::serial_state();
    let mut s = populated();
    s.engine
        .upsert_wellness(&[
            wellness_day("2026-09-10", Some(40.0), Some(20.0)),
            wellness_day("2026-09-12", None, None),
        ])
        .expect("store wellness");

    let mut p = insights_params();
    p.wellness_oldest = "2026-09-01".to_string();
    p.wellness_newest = "2026-09-30".to_string();

    let form = s
        .engine
        .insights_data(&p)
        .form
        .expect("the window has rows");
    assert_eq!(form.date, "2026-09-12");
    assert_eq!(form.ctl, 0.0);
    assert_eq!(form.atl, 0.0);
}

/// Three runs over one line, the newest the fastest, each inside the record
/// window of `insights_params`.
fn three_runs_over_one_line() -> Setup {
    let mut s = setup();
    let track = line(46.2, 7.35, 200);
    let now = 1_700_200_000;
    let mut rows = Vec::new();
    for (id, days_ago, moving_time) in [("r1", 5, 320), ("r2", 3, 310), ("r3", 1, 280)] {
        s.engine
            .add_activity(id.to_string(), track.clone(), "Run".to_string())
            .expect("add run");
        let mut row = metrics(id, now - days_ago * 86_400);
        row.sport_type = "Run".to_string();
        row.moving_time = moving_time;
        row.elapsed_time = moving_time;
        rows.push(row);
    }
    s.engine
        .set_activity_metrics_extended(rows)
        .expect("metrics");
    assert!(
        !s.engine.get_groups().is_empty(),
        "the runs share no route group"
    );
    s.engine.load().expect("load");
    s
}

#[test]
fn insights_leaves_an_excluded_run_out_of_the_route_record() {
    let s = three_runs_over_one_line();
    s.raw
        .execute(
            "UPDATE activity_matches SET excluded = 1 WHERE activity_id = 'r3'",
            [],
        )
        .expect("exclude");

    let bundle = s.engine.insights_data(&insights_params());

    assert_eq!(bundle.route_insights.len(), 1);
    assert_eq!(bundle.route_insights[0].best_time, 310.0);
    assert_eq!(bundle.route_insights[0].attempt_count, 2);
}

/// One section ridden five times with the third the fastest, a fortnight of
/// HRV ending today, one recut section and six weeks of activities, all inside
/// the window `insights_params_ending(INSIGHTS_END)` reads.
const INSIGHTS_END: i64 = 1_700_200_000;

fn insights_with_history_to_mark() -> Setup {
    let mut s = populated();
    let track = line(46.2, 7.35, 60);
    let rides = [
        ("a3", INSIGHTS_END - 6 * 86_400, 190.0),
        ("a4", INSIGHTS_END - 5 * 86_400, 230.0),
        ("a5", INSIGHTS_END - 4 * 86_400, 250.0),
    ];
    for (id, date, lap) in rides {
        s.engine
            .add_activity(id.to_string(), track.clone(), "Ride".to_string())
            .expect("add ride");
        s.engine
            .set_activity_metrics_extended(vec![metrics(id, date)])
            .expect("ride metrics");
        insert_traversal(&s.raw, "auto1", id, lap);
    }
    // The fixture's first two rides are older than the window's start, so the
    // third in date order is the one the record is set on.
    s.raw
        .execute(
            "UPDATE activity_metrics SET date = ?1 WHERE activity_id = 'a1'",
            params![INSIGHTS_END - 9 * 86_400],
        )
        .expect("date a1");
    s.raw
        .execute(
            "UPDATE activity_metrics SET date = ?1 WHERE activity_id = 'a2'",
            params![INSIGHTS_END - 8 * 86_400],
        )
        .expect("date a2");

    let today = chrono::Local::now().date_naive();
    let days: Vec<_> = (0..14)
        .map(|back| {
            let mut day = wellness_day(
                &(today - chrono::Duration::days(13 - back)).to_string(),
                None,
                None,
            );
            day.hrv = Some(if back < 7 { 70.0 } else { 55.0 });
            day
        })
        .collect();
    s.engine.upsert_wellness(&days).expect("store hrv");

    s.raw
        .execute(
            "INSERT INTO section_history (section_id, at, kind, details)
             VALUES ('cust1', datetime('now'), 'recut', NULL)",
            [],
        )
        .expect("recut");

    let weeks: Vec<_> = (0..6)
        .map(|week| metrics(&format!("w{week}"), INSIGHTS_END - (week * 7 + 3) * 86_400))
        .collect();
    s.engine
        .set_activity_metrics_extended(weeks)
        .expect("weekly metrics");
    s
}

fn history_params() -> veloqrs::FfiInsightsParams {
    let mut p = insights_params_ending(INSIGHTS_END);
    p.hrv_window_days = 14;
    // Four whole weeks before the compared week, as the app asks for them.
    p.chronic_start = p.prev_start - 28.0 * 86_400.0;
    p
}

#[test]
fn the_weekly_totals_are_dated_a_week_apart_through_the_compared_week() {
    let _serial_state = crate::serial_state();
    let s = insights_with_history_to_mark();
    let p = history_params();

    let bundle = s.engine.insights_data(&p);

    let starts: Vec<f64> = bundle.weekly_totals.iter().map(|w| w.start).collect();
    assert_eq!(
        starts.len(),
        6,
        "four chronic weeks, last week, and this week so far"
    );
    assert!(
        starts.windows(2).all(|w| w[1] - w[0] == 7.0 * 86_400.0),
        "{starts:?}"
    );
    assert_eq!(starts[0], p.chronic_start);
    assert_eq!(starts[4], p.prev_start, "last week, whole");
    assert_eq!(starts[5], p.current_start, "the compared week, so far");
    let partial: Vec<bool> = bundle.weekly_totals.iter().map(|w| w.partial).collect();
    assert_eq!(partial, [false, false, false, false, false, true]);
    assert_eq!(
        bundle.weekly_totals[5].stats.total_duration,
        bundle.current_week.total_duration
    );
    let chronic: f64 = bundle.weekly_totals[..4]
        .iter()
        .map(|w| w.stats.total_duration)
        .sum();
    assert_eq!(chronic, bundle.chronic_period.total_duration);
    assert_eq!(
        bundle.weekly_totals[4].stats.total_duration,
        bundle.previous_week.total_duration
    );
}
