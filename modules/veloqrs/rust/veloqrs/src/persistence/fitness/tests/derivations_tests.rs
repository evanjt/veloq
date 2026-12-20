use super::super::super::PersistentEngine;
use super::pooled::{PACE_LOOKBACK_DAYS, SYNC_PACE_WINDOW_DAYS};
use crate::ActivityMetrics;

const SETTINGS: &str = r#"[
    {"types":["Ride","GravelRide"],"hr_zone_names":["Easy","Steady","Hard"],"power_zone_names":["Active Recovery","Endurance"]},
    {"types":["Run"],"hr_zone_names":["Z1","Z2","Z3","Z4","Z5","Z6","Z7","Z8"]}
]"#;

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn zone_names_come_from_the_settings_entry_covering_the_sport_family() {
    use super::pooled::zone_names;

    assert_eq!(
        zone_names(Some(SETTINGS), "EBikeRide", "hr"),
        vec!["Easy", "Steady", "Hard"]
    );
    assert_eq!(
        zone_names(Some(SETTINGS), "Ride", "power"),
        vec!["Active Recovery", "Endurance"]
    );
    let run = zone_names(Some(SETTINGS), "Run", "hr");
    assert_eq!(run.len(), crate::persistence::fitness::ZONE_COLUMNS);
    assert_eq!(run.last().map(String::as_str), Some("Z7"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn zone_names_are_empty_when_the_settings_cannot_name_the_zones() {
    use super::pooled::zone_names;

    assert!(zone_names(None, "Ride", "hr").is_empty());
    assert!(zone_names(Some("not json"), "Ride", "hr").is_empty());
    assert!(zone_names(Some(SETTINGS), "Swim", "hr").is_empty());
    assert!(zone_names(Some(SETTINGS), "Run", "power").is_empty());
    assert!(zone_names(Some(SETTINGS), "Ride", "cadence").is_empty());
    let wrong = r#"[{"types":["Ride"],"hr_zone_names":"many"}]"#;
    assert!(zone_names(Some(wrong), "Ride", "hr").is_empty());
    let mixed = r#"[{"types":["Ride"],"hr_zone_names":["Easy",3]}]"#;
    assert!(zone_names(Some(mixed), "Ride", "hr").is_empty());
}

fn metric(id: &str, sport: &str, ftp: Option<u16>) -> ActivityMetrics {
    ActivityMetrics {
        activity_id: id.to_string(),
        name: sport.to_string(),
        date: 1_700_000_000,
        distance: 40_000.0,
        moving_time: 3_600,
        elapsed_time: 3_700,
        elevation_gain: 400.0,
        avg_hr: Some(140),
        avg_power: Some(200),
        sport_type: sport.to_string(),
        training_load: None,
        ftp,
        power_zone_times: Some(vec![10, 20, 30, 40, 50, 60, 70]),
        hr_zone_times: Some(vec![11, 22, 33, 44, 55]),
    }
}

fn engine_with(metrics: Vec<ActivityMetrics>) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine.set_activity_metrics(metrics).unwrap();
    engine
}

/// Scenario: a library holds more runs than rides and one hike.
///
/// Expected behaviour: the sport menu lists the sport with the most
/// activities first, and sports with the same count by name.
#[test]
fn the_sports_are_listed_by_activity_count() {
    let engine = engine_with(vec![
        metric("r1", "Ride", None),
        metric("u1", "Run", None),
        metric("u2", "Run", None),
        metric("u3", "Run", None),
        metric("r2", "Ride", None),
        metric("h1", "Hike", None),
        metric("w1", "Walk", None),
    ]);

    assert_eq!(
        super::pooled::try_available_sport_types(&engine.db).unwrap(),
        vec!["Run", "Ride", "Hike", "Walk"]
    );
}

/// 15 March 2026, noon UTC.
const MARCH: i64 = 1_773_576_000;

/// Monday 21 September 2026, 00:00:00 wall clock, as `activity_metrics.date`
/// holds it.
const MONDAY_21_SEPTEMBER: i64 = 1_789_948_800;
const WEEK: i64 = 7 * 86_400;

/// Scenario: a manual entry starts at exactly midnight on a Monday, which
/// is the anchor of its own week and the end of the week before.
///
/// Expected behaviour: it counts in the week it starts and in no other.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_on_a_monday_anchor_counts_in_one_week() {
    let mut on_anchor = metric("midnight", "Ride", None);
    on_anchor.date = MONDAY_21_SEPTEMBER;
    let engine = engine_with(vec![on_anchor]);

    let previous =
        super::pooled::window_stats(&engine.db, MONDAY_21_SEPTEMBER - WEEK, MONDAY_21_SEPTEMBER);
    let current =
        super::pooled::window_stats(&engine.db, MONDAY_21_SEPTEMBER, MONDAY_21_SEPTEMBER + WEEK);

    assert_eq!((previous.count, current.count), (0, 1));
    assert_eq!(previous.total_duration, 0.0);
    assert_eq!(current.total_duration, 3_600.0);
}

/// The last second of a week is still that week's.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_in_a_weeks_last_second_counts_in_that_week() {
    let mut last_second = metric("late", "Run", None);
    last_second.date = MONDAY_21_SEPTEMBER - 1;
    let engine = engine_with(vec![last_second]);

    let previous =
        super::pooled::window_stats(&engine.db, MONDAY_21_SEPTEMBER - WEEK, MONDAY_21_SEPTEMBER);
    let current =
        super::pooled::window_stats(&engine.db, MONDAY_21_SEPTEMBER, MONDAY_21_SEPTEMBER + WEEK);

    assert_eq!((previous.count, current.count), (1, 0));
}

fn lap(
    activity: &str,
    direction: &str,
    time: f64,
    metres: f64,
    coverage: f64,
) -> crate::SectionLap {
    crate::SectionLap {
        id: format!("{activity}_{direction}_{time}"),
        activity_id: activity.to_string(),
        time,
        pace: metres / time,
        distance: metres,
        direction: direction.to_string(),
        start_index: 0,
        end_index: 10,
        avg_hr: None,
        avg_power: None,
        coverage: Some(coverage),
        excluded: false,
        outside_distance_band: false,
        match_percentage: None,
        is_record: false,
        estimated: false,
        vam_m_per_h: None,
        vertical_w_per_kg: None,
    }
}

fn record(
    activity: &str,
    date: i64,
    laps: Vec<crate::SectionLap>,
) -> crate::SectionPerformanceRecord {
    crate::SectionPerformanceRecord {
        avg_pace_text: None,
        best_pace_text: None,
        activity_id: activity.to_string(),
        activity_name: format!("{activity} ride"),
        activity_date: crate::WholeNumber(date),
        lap_count: laps.len() as u32,
        best_time: laps.iter().map(|l| l.time).fold(f64::INFINITY, f64::min),
        best_pace: 0.0,
        best_forward_time: None,
        best_reverse_time: None,
        best_estimated: false,
        avg_time: 0.0,
        avg_pace: 0.0,
        direction: "same".to_string(),
        section_distance: 2_000.0,
        laps,
    }
}

fn calendar(records: Vec<crate::SectionPerformanceRecord>) -> Option<crate::CalendarSummary> {
    super::calendar_from(&crate::SectionPerformanceResult {
        records,
        best_forward_record: None,
        best_reverse_record: None,
        best_forward_is_pr: false,
        best_reverse_is_pr: false,
        forward_stats: None,
        reverse_stats: None,
    })
}

/// Scenario: one March ride laps a circuit section three times forward.
///
/// Expected behaviour: the calendar counts three traversals from one
/// activity, not one, and the outing has beaten nobody, so it carries no
/// trophy.
#[test]
fn a_three_lap_ride_is_three_traversals_from_one_activity() {
    let summary = calendar(vec![record(
        "loop",
        MARCH,
        vec![
            lap("loop", "same", 380.0, 2_000.0, 1.0),
            lap("loop", "same", 385.0, 2_000.0, 1.0),
            lap("loop", "same", 390.0, 2_000.0, 1.0),
        ],
    )])
    .expect("a calendar");

    let year = &summary.years[0];
    let month = &year.months[0];
    assert_eq!(month.traversal_count, 3);
    assert_eq!(month.forward.as_ref().map(|f| f.count), Some(3));
    assert_eq!(month.activity_count, 1);
    assert_eq!(year.traversal_count, 3);
    assert_eq!(year.forward.as_ref().map(|f| f.count), Some(3));
    assert_eq!(year.activity_count, 1);
    assert!(summary.forward_pr.is_none());
    assert_eq!(month.forward.as_ref().map(|f| f.best_time), Some(380.0));
}

/// An out-and-back is one traversal each way from one activity.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_out_and_back_is_one_traversal_each_way_from_one_activity() {
    let summary = calendar(vec![record(
        "oab",
        MARCH,
        vec![
            lap("oab", "same", 380.0, 2_000.0, 1.0),
            lap("oab", "reverse", 360.0, 2_000.0, 1.0),
        ],
    )])
    .expect("a calendar");

    let month = &summary.years[0].months[0];
    assert_eq!(month.forward.as_ref().map(|f| f.count), Some(1));
    assert_eq!(month.reverse.as_ref().map(|f| f.count), Some(1));
    assert_eq!(month.traversal_count, 2);
    assert_eq!(month.activity_count, 1);
}

/// Scenario: a 2 km section with six full forward laps near 380 s in May,
/// a 200 m lap at 40 s covering a tenth of it, and a `partial` lap at 30 s.
///
/// Expected behaviour: the calendar refuses both the way the record does,
/// so neither moves the month best, the year best or the calendar's PR,
/// and a record holding only such laps adds no entry.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fragment_or_partial_lap_moves_no_calendar_best() {
    let mut records: Vec<_> = (0..6)
        .map(|i| {
            let id = format!("full{i}");
            let laps = vec![lap(&id, "same", 380.0 + i as f64, 2_000.0, 1.0)];
            record(&id, MARCH + i * 3_600, laps)
        })
        .collect();
    records.push(record(
        "frag",
        MARCH,
        vec![
            lap("frag", "same", 40.0, 200.0, 0.1),
            lap("frag", "partial", 30.0, 300.0, 0.15),
        ],
    ));
    // A fragment alone, in a month with nothing else.
    records.push(record(
        "lonely",
        MARCH + 60 * 86_400,
        vec![lap("lonely", "same", 41.0, 200.0, 0.1)],
    ));

    let summary = calendar(records).expect("a calendar");

    let year = &summary.years[0];
    assert_eq!(year.months.len(), 1, "the fragment-only month has no entry");
    let month = &year.months[0];
    assert_eq!(month.forward.as_ref().map(|f| f.best_time), Some(380.0));
    assert_eq!(month.traversal_count, 6);
    assert_eq!(month.activity_count, 6);
    assert_eq!(year.forward.as_ref().map(|f| f.best_time), Some(380.0));
    assert_eq!(
        summary
            .forward_pr
            .as_ref()
            .map(|f| f.best_activity_id.as_str()),
        Some("full0")
    );
    assert!(
        month.reverse.is_none(),
        "a partial lap is not a reverse one either"
    );
}

/// A section holding only fragments has no calendar at all.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_of_fragments_has_no_calendar() {
    assert!(
        calendar(vec![record(
            "frag",
            MARCH,
            vec![lap("frag", "same", 40.0, 200.0, 0.1)]
        )])
        .is_none()
    );
}

/// Scenario: one direction holds timed traversals at 100 s in March and
/// 102 s in April, and an older estimated one at 96 s in June.
///
/// Expected behaviour: the estimate stands for no calendar figure while a
/// timed lap stands in its direction, so the year best is the timed 100 s,
/// the same time and outing the section's trophy carries, and June has no
/// entry.
#[test]
fn a_calendar_best_is_never_an_estimate_beside_a_timed_lap() {
    let april = MARCH + 31 * 86_400;
    let june = MARCH + 92 * 86_400;
    let summary = calendar(vec![
        record(
            "timed",
            MARCH,
            vec![lap("timed", "same", 100.0, 2_000.0, 1.0)],
        ),
        record(
            "rival",
            april,
            vec![lap("rival", "same", 102.0, 2_000.0, 1.0)],
        ),
        record(
            "estimate",
            june,
            vec![crate::SectionLap {
                estimated: true,
                ..lap("estimate", "same", 96.0, 2_000.0, 1.0)
            }],
        ),
    ])
    .expect("a calendar");

    let year = &summary.years[0];
    assert_eq!(year.forward.as_ref().map(|f| f.best_time), Some(100.0));
    assert_eq!(
        summary.forward_pr.as_ref().map(|f| f.best_time),
        Some(100.0)
    );
    assert_eq!(
        summary
            .forward_pr
            .as_ref()
            .map(|f| f.best_activity_id.as_str()),
        Some("timed")
    );
    assert_eq!(
        year.months.iter().map(|m| m.month).collect::<Vec<_>>(),
        vec![3, 4, 6],
        "the estimate-only June is counted"
    );
}

/// Scenario: timed traversals in March and April and an estimated one in
/// June, all in one direction.
///
/// Expected behaviour: every charted traversal is counted, so the year
/// holds three and June holds one traversal and one activity, while the
/// estimate stands for no best: the year's forward best stays the timed
/// 100 s and June carries no direction best.
#[test]
fn an_estimated_lap_is_counted_but_holds_no_best() {
    let april = MARCH + 31 * 86_400;
    let june = MARCH + 92 * 86_400;
    let summary = calendar(vec![
        record("a", MARCH, vec![lap("a", "same", 100.0, 2_000.0, 1.0)]),
        record("b", april, vec![lap("b", "same", 102.0, 2_000.0, 1.0)]),
        record(
            "c",
            june,
            vec![crate::SectionLap {
                estimated: true,
                ..lap("c", "same", 96.0, 2_000.0, 1.0)
            }],
        ),
    ])
    .expect("a calendar");

    let year = &summary.years[0];
    assert_eq!(year.traversal_count, 3);
    assert_eq!(year.activity_count, 3);
    assert_eq!(year.forward.as_ref().map(|f| f.count), Some(3));
    assert_eq!(year.forward.as_ref().map(|f| f.best_time), Some(100.0));
    let june_month = year.months.iter().find(|m| m.month == 6).expect("June");
    assert_eq!(june_month.traversal_count, 1);
    assert_eq!(june_month.activity_count, 1);
    assert!(june_month.forward.is_none());
    assert_eq!(
        summary.forward_pr.as_ref().map(|f| f.best_time),
        Some(100.0)
    );
    assert_eq!(summary.forward_pr.as_ref().map(|f| f.count), Some(3));
}

/// Scenario: a reverse direction holds only an estimated lap, beside a
/// forward direction with a timed one on the same outing.
///
/// Expected behaviour: the estimate is the calendar's best in its own
/// direction, since the timed-first tier ranks laps within one direction.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_estimated_only_direction_keeps_its_calendar_best() {
    let summary = calendar(vec![record(
        "oab",
        MARCH,
        vec![
            crate::SectionLap {
                estimated: true,
                ..lap("oab", "reverse", 96.0, 2_000.0, 1.0)
            },
            lap("oab", "same", 360.0, 2_000.0, 1.0),
        ],
    )])
    .expect("a calendar");

    let month = &summary.years[0].months[0];
    assert_eq!(month.reverse.as_ref().map(|f| f.best_time), Some(96.0));
    assert_eq!(month.forward.as_ref().map(|f| f.best_time), Some(360.0));
}

/// Scenario: a 1 km section with three full efforts carrying heart rate,
/// and one row covering half of it at a pace the sanity range admits.
///
/// Expected behaviour: the efficiency trend is taken over full traversals,
/// so the fragment enters neither the regression nor the effort count.
#[test]
fn the_efficiency_trend_leaves_a_fragment_out() {
    let engine = engine_with(
        ["e1", "e2", "e3", "e4"]
            .iter()
            .enumerate()
            .map(|(i, id)| ActivityMetrics {
                date: 1_700_000_000 + i as i64 * 86_400,
                ..metric(id, "Ride", None)
            })
            .collect(),
    );
    // The junction rows name activities by id, and the trend reads their
    // metrics alone, so no track has to stand behind them.
    engine
        .db
        .execute_batch("PRAGMA foreign_keys = OFF")
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at)
             VALUES ('s1', 'auto', 'Hill', 'Ride', '[]', 1000.0, 0, 1,
                '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
    for id in ["e1", "e2", "e3", "e4"] {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?1, 'Ride', 0, 0, 0, 0)",
                rusqlite::params![id],
            )
            .unwrap();
    }
    for (id, distance, lap_time, coverage) in [
        ("e1", 1000.0, 240.0, 1.0),
        ("e2", 1000.0, 235.0, 1.0),
        ("e3", 1000.0, 230.0, 1.0),
        ("e4", 500.0, 100.0, 0.5),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace,
                    avg_hr, coverage)
                 VALUES ('s1', ?1, 'same', 0, 10, ?2, ?3, ?2 / ?3, 150.0, ?4)",
                rusqlite::params![id, distance, lap_time, coverage],
            )
            .unwrap();
    }

    let trend =
        super::pooled::section_efficiency_trend(&engine.db, "s1", "Ride", "Hill", 1000.0, i64::MIN)
            .expect("three full efforts make a trend");

    assert_eq!(trend.effort_count, 3);
    assert!(trend.points.iter().all(|p| p.pace_secs_per_km > 200.0));
}

/// A 1 km ridden section whose full efforts carry heart rate, one per
/// entry of `days_ago`, each that many days before now.
fn section_ridden_days_ago(days_ago: &[i64]) -> PersistentEngine {
    let now = chrono::Utc::now().timestamp();
    let ids: Vec<String> = (0..days_ago.len()).map(|i| format!("e{i}")).collect();
    let engine = engine_with(
        ids.iter()
            .zip(days_ago)
            .map(|(id, days)| ActivityMetrics {
                date: now - days * 86_400,
                ..metric(id, "Ride", None)
            })
            .collect(),
    );
    engine
        .db
        .execute_batch("PRAGMA foreign_keys = OFF")
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at)
             VALUES ('s1', 'auto', 'Hill', 'Ride', '[]', 1000.0, 0, 1,
                '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
    for (i, id) in ids.iter().enumerate() {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?1, 'Ride', 0, 0, 0, 0)",
                rusqlite::params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace,
                    avg_hr, coverage)
                 VALUES ('s1', ?1, 'same', 0, 10, 1000.0, ?2, 1000.0 / ?2, 150.0, 1.0)",
                rusqlite::params![id, 240.0 - i as f64],
            )
            .unwrap();
    }
    engine
}

/// The section screen's performance read over `days`, for rides.
fn section_screen(engine: &PersistentEngine, days: u32) -> crate::FfiSectionPerformanceData {
    crate::persistence::screens::pooled::section_detail_performance(
        &engine.db,
        "s1",
        days,
        Some("Ride"),
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    )
}

/// Scenario: a section ridden four times over a year ago and three times
/// in the last month, read under a six month range and over all time.
///
/// Expected behaviour: the efficiency card counts the efforts the chart
/// plots for the range, so under six months both read three and over all
/// time both read seven.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_section_efficiency_trend_follows_the_range() {
    let engine = section_ridden_days_ago(&[500, 480, 460, 440, 20, 10, 5]);

    let ranged = section_screen(&engine, 180);
    assert_eq!(ranged.chart_data.points.len(), 3);
    let trend = ranged.efficiency_trend.expect("three efforts in range");
    assert_eq!(trend.effort_count, 3);

    let whole = section_screen(&engine, 0);
    assert_eq!(whole.chart_data.points.len(), 7);
    assert_eq!(
        whole.efficiency_trend.expect("seven efforts").effort_count,
        7
    );
}

/// Scenario: a section ridden a dozen times, every one of them over a year
/// ago, read under a six month range.
///
/// Expected behaviour: the range holds no traversal, so the efficiency
/// card has no efforts to count either.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_range_with_no_traversal_has_no_efficiency_trend() {
    let engine = section_ridden_days_ago(&(400..412).collect::<Vec<_>>());

    let ranged = section_screen(&engine, 180);
    assert!(ranged.chart_data.points.is_empty());
    assert!(ranged.efficiency_trend.is_none());
}

/// Scenario: one 1 km section run six times at a high-pulse pace, then
/// ridden six times at a much faster pace and lower heart rate. Pooled, the
/// later rides' lower heart-rate cost reads as a falling ratio.
///
/// Expected behaviour: each sport's trend is taken over its own efforts, so
/// neither sport alone is improving and each reports six efforts.
#[test]
fn the_efficiency_trend_is_taken_per_sport() {
    let engine = engine_with(
        (0..12)
            .map(|i| ActivityMetrics {
                date: 1_700_000_000 + i as i64 * 86_400,
                ..metric(&format!("e{i}"), if i < 6 { "Run" } else { "Ride" }, None)
            })
            .collect(),
    );
    engine
        .db
        .execute_batch("PRAGMA foreign_keys = OFF")
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at)
             VALUES ('s1', 'auto', 'Hill', 'Run', '[]', 1000.0, 0, 1,
                '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
    for i in 0..12 {
        let (sport, lap_time, hr) = if i < 6 {
            ("Run", 300.0, 150.0)
        } else {
            ("Ride", 200.0, 140.0)
        };
        let id = format!("e{i}");
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?1, ?2, 0, 0, 0, 0)",
                rusqlite::params![id, sport],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace,
                    avg_hr, coverage)
                 VALUES ('s1', ?1, 'same', 0, 10, 1000.0, ?2, 1000.0 / ?2, ?3, 1.0)",
                rusqlite::params![id, lap_time, hr],
            )
            .unwrap();
    }

    for sport in ["Run", "Ride"] {
        let trend = super::pooled::section_efficiency_trend(
            &engine.db,
            "s1",
            sport,
            "Hill",
            1000.0,
            i64::MIN,
        )
        .expect("six efforts make a trend");
        assert_eq!(trend.sport_type, sport);
        assert_eq!(trend.effort_count, 6);
        assert_eq!(
            trend.direction,
            crate::EfficiencyDirection::Flat,
            "{sport} did not change"
        );
    }
}

/// Scenario: a 1 km section ridden six times its own way at 300 s/km and
/// 150 bpm, with three later rides the other way at 200 s/km and 140 bpm
/// among them. Pooled, the reverse rides' lower cost reads as improving.
///
/// Expected behaviour: the trend is taken in the latest complete
/// traversal's direction, so it is flat over the six same-way efforts;
/// once the newest ride is the other way, it is taken over those alone.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_efficiency_trend_is_taken_in_the_latest_direction() {
    let engine = engine_with(
        (0..10)
            .map(|i| ActivityMetrics {
                date: 1_700_000_000 + i as i64 * 86_400,
                ..metric(&format!("e{i}"), "Ride", None)
            })
            .collect(),
    );
    engine
        .db
        .execute_batch("PRAGMA foreign_keys = OFF")
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at)
             VALUES ('s1', 'auto', 'Hill', 'Ride', '[]', 1000.0, 0, 1,
                '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
    let insert = |i: usize| {
        let (direction, lap_time, hr) = if matches!(i, 3 | 5 | 7 | 9) {
            ("reverse", 200.0, 140.0)
        } else {
            ("same", 300.0, 150.0)
        };
        let id = format!("e{i}");
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?1, 'Ride', 0, 0, 0, 0)",
                rusqlite::params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace,
                    avg_hr, coverage)
                 VALUES ('s1', ?1, ?2, 0, 10, 1000.0, ?3, 1000.0 / ?3, ?4, 1.0)",
                rusqlite::params![id, direction, lap_time, hr],
            )
            .unwrap();
    };
    for i in 0..9 {
        insert(i);
    }

    let trend =
        super::pooled::section_efficiency_trend(&engine.db, "s1", "Ride", "Hill", 1000.0, i64::MIN)
            .expect("six same-way efforts make a trend");
    assert_eq!(trend.effort_count, 6);
    assert_eq!(trend.direction, crate::EfficiencyDirection::Flat);
    assert!(trend.points.iter().all(|p| p.pace_secs_per_km == 300.0));

    insert(9);
    let trend =
        super::pooled::section_efficiency_trend(&engine.db, "s1", "Ride", "Hill", 1000.0, i64::MIN)
            .expect("four reverse efforts make a trend");
    assert_eq!(trend.effort_count, 4);
    assert!(trend.points.iter().all(|p| p.pace_secs_per_km == 200.0));
}

/// Scenario: eight weekly efforts over one 1 km section, all at 300 seconds,
/// their heart rate one beat lower each week, read from the stored laps.
/// Eight is the fewest a direction is called from.
///
/// Expected behaviour: the trend is improving by the seven beats the fit
/// gives over the window, while every point carries its measured heart rate.
/// The same laps with the heart rate rising read as worsening.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_falling_heart_rate_at_one_pace_reads_from_the_laps_as_improving() {
    let engine = engine_with(
        (0..8)
            .map(|i| ActivityMetrics {
                date: 1_700_000_000 + i as i64 * 7 * 86_400,
                ..metric(&format!("e{i}"), "Run", None)
            })
            .collect(),
    );
    engine
        .db
        .execute_batch("PRAGMA foreign_keys = OFF")
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at)
             VALUES ('s1', 'auto', 'Hill', 'Run', '[]', 1000.0, 0, 1,
                '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
    let measured: Vec<f64> = (0..8).map(|i| 150.0 - f64::from(i)).collect();
    for (i, avg_hr) in measured.iter().enumerate() {
        let id = format!("e{i}");
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?1, 'Run', 0, 0, 0, 0)",
                rusqlite::params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace,
                    avg_hr, coverage)
                 VALUES ('s1', ?1, 'same', 0, 10, 1000.0, 300.0, 1000.0 / 300.0, ?2, 1.0)",
                rusqlite::params![id, avg_hr],
            )
            .unwrap();
    }

    let trend =
        super::pooled::section_efficiency_trend(&engine.db, "s1", "Run", "Hill", 1000.0, i64::MIN)
            .expect("eight efforts make a trend");

    let read: Vec<f64> = trend.points.iter().map(|p| p.avg_hr).collect();
    assert_eq!(read, measured);
    assert_eq!(trend.direction, crate::EfficiencyDirection::Improving);
    assert!(
        (trend.hr_change_bpm - -7.0).abs() < 0.01,
        "hr_change_bpm {} is the fitted slope over the window",
        trend.hr_change_bpm
    );

    engine
        .db
        .execute("UPDATE section_activities SET avg_hr = 293.0 - avg_hr", [])
        .unwrap();
    let worsening =
        super::pooled::section_efficiency_trend(&engine.db, "s1", "Run", "Hill", 1000.0, i64::MIN)
            .expect("eight efforts make a trend");
    assert_eq!(worsening.direction, crate::EfficiencyDirection::Worsening);
}

/// A metric on a given UTC day, with the three fields the season chart sums.
fn on_day(id: &str, day: &str, moving_time: u32, distance: f64, load: f64) -> ActivityMetrics {
    let date = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(12, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp();
    ActivityMetrics {
        date,
        distance,
        moving_time,
        training_load: Some(load),
        ..metric(id, "Ride", None)
    }
}

// Scenario: the season chart plots two calendar years month by month. It
// summed a parsed array of every body in the window to do it, so the cost
// scaled with the library rather than with the 24 bars it draws.
#[test]
fn monthly_stats_group_by_calendar_month() {
    let engine = engine_with(vec![
        on_day("a", "2025-01-05", 3_600, 40_000.0, 50.0),
        on_day("b", "2025-01-20", 1_800, 20_000.0, 25.0),
        on_day("c", "2025-03-01", 7_200, 80_000.0, 100.0),
    ]);

    let months = engine
        .get_monthly_stats(day_ts("2025-01-01"), day_ts("2025-12-31"))
        .unwrap();

    assert_eq!(months.len(), 2, "only months with activities are returned");
    assert_eq!(months[0].year, 2025);
    assert_eq!(months[0].month, 1);
    assert_eq!(months[0].stats.count, 2);
    assert_eq!(months[0].stats.total_duration, 5_400.0);
    assert_eq!(months[0].stats.total_distance, 60_000.0);
    assert_eq!(months[0].stats.total_tss, 75.0);
    assert_eq!(months[1].month, 3);
    assert_eq!(months[1].stats.count, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn monthly_stats_are_oldest_first_across_a_year_boundary() {
    let engine = engine_with(vec![
        on_day("a", "2025-12-20", 3_600, 40_000.0, 50.0),
        on_day("b", "2026-01-10", 3_600, 40_000.0, 50.0),
        on_day("c", "2026-02-10", 3_600, 40_000.0, 50.0),
    ]);

    let months = engine
        .get_monthly_stats(day_ts("2025-01-01"), day_ts("2026-12-31"))
        .unwrap();

    let order: Vec<(i32, u32)> = months.iter().map(|m| (m.year, m.month)).collect();
    assert_eq!(order, vec![(2025, 12), (2026, 1), (2026, 2)]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn monthly_stats_exclude_what_falls_outside_the_window() {
    let engine = engine_with(vec![
        on_day("before", "2024-12-31", 3_600, 40_000.0, 50.0),
        on_day("inside", "2025-06-15", 3_600, 40_000.0, 50.0),
        on_day("after", "2026-01-01", 3_600, 40_000.0, 50.0),
    ]);

    let months = engine
        .get_monthly_stats(day_ts("2025-01-01"), day_ts("2025-12-31"))
        .unwrap();

    assert_eq!(months.len(), 1);
    assert_eq!(months[0].month, 6);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn monthly_stats_are_empty_rather_than_absent_for_a_window_with_nothing_in_it() {
    let engine = engine_with(vec![on_day("a", "2025-01-05", 3_600, 40_000.0, 50.0)]);

    assert!(
        engine
            .get_monthly_stats(day_ts("2020-01-01"), day_ts("2020-12-31"))
            .unwrap()
            .is_empty()
    );
}

// A null training load is no load, not a month with no total: the chart
// plots every month of the year and a missing one reads as a gap.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn monthly_stats_count_an_activity_with_no_training_load() {
    let mut no_load = on_day("a", "2025-01-05", 3_600, 40_000.0, 0.0);
    no_load.training_load = None;
    let engine = engine_with(vec![no_load]);

    let months = engine
        .get_monthly_stats(day_ts("2025-01-01"), day_ts("2025-12-31"))
        .unwrap();

    assert_eq!(months.len(), 1);
    assert_eq!(months[0].stats.count, 1);
    assert_eq!(months[0].stats.total_tss, 0.0);
    assert_eq!(months[0].stats.total_duration, 3_600.0);
}

fn day_ts(day: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

fn on_day_as(id: &str, sport: &str, day: &str, load: Option<f64>) -> ActivityMetrics {
    ActivityMetrics {
        sport_type: sport.to_string(),
        training_load: load,
        elevation_gain: 100.0,
        ..on_day(id, day, 3_600, 10_000.0, 0.0)
    }
}

fn totals_of(
    engine: &PersistentEngine,
    start: &str,
    end: &str,
    bucket: crate::remote::protocol::FfiTotalsBucket,
) -> crate::remote::protocol::FfiLinkTotals {
    super::pooled::totals_series(
        &engine.db,
        Some(day_ts(start)),
        day_ts(end) + 86_399,
        bucket,
        &[],
        chrono::NaiveDate::from_ymd_opt(2030, 1, 1).unwrap(),
    )
    .unwrap()
}

// Scenario: a ride and a run either side of a year boundary, a week apart
// with an empty week between, and one activity with no load.
#[test]
fn totals_by_week_run_monday_first_with_each_family_apart_and_the_gap_kept() {
    use crate::FfiSportFamily::{Ride, Run};
    use crate::remote::protocol::FfiTotalsBucket::Week;
    // 2025-12-29 is a Monday, 2026-01-12 the Monday two weeks on.
    let engine = engine_with(vec![
        on_day_as("a", "Ride", "2025-12-31", Some(50.0)),
        on_day_as("b", "Run", "2026-01-04", None),
        on_day_as("c", "Ride", "2026-01-13", Some(30.0)),
    ]);

    let totals = totals_of(&engine, "2025-12-30", "2026-01-14", Week);

    let starts: Vec<&str> = totals
        .buckets
        .iter()
        .map(|b| b.start_day.as_str())
        .collect();
    assert_eq!(starts, ["2025-12-29", "2026-01-05", "2026-01-12"]);
    let first = &totals.buckets[0];
    assert_eq!(first.cells.len(), 2);
    let ride = first.cells.iter().find(|c| c.family == Ride).unwrap();
    let run = first.cells.iter().find(|c| c.family == Run).unwrap();
    assert_eq!((ride.figures.count, ride.figures.load), (1, 50.0));
    assert_eq!(ride.figures.climb_metres, 100.0);
    assert_eq!(ride.figures.moving_seconds, 3_600.0);
    assert_eq!(ride.figures.metres, 10_000.0);
    assert_eq!((run.figures.count, run.figures.loadless_count), (1, 1));
    assert_eq!(first.total.count, 2);
    assert_eq!(first.total.load, 50.0);
    assert_eq!(first.total.loadless_count, 1);
    assert!(totals.buckets[1].cells.is_empty());
    assert_eq!(totals.buckets[1].total.count, 0);
}

#[test]
fn an_activity_at_the_last_second_of_a_bucket_falls_in_that_bucket_only() {
    use crate::remote::protocol::FfiTotalsBucket::{Month, Week};
    let mut last = on_day_as("a", "Ride", "2026-01-04", Some(10.0));
    last.date += 12 * 3_600 - 1;
    let mut next = on_day_as("b", "Ride", "2026-01-04", Some(10.0));
    next.date = day_ts("2026-01-05");
    let engine = engine_with(vec![last, next]);

    let weeks = totals_of(&engine, "2025-12-29", "2026-01-11", Week);
    let counts: Vec<u32> = weeks.buckets.iter().map(|b| b.total.count).collect();
    assert_eq!(counts, [1, 1]);
    let months = totals_of(&engine, "2026-01-01", "2026-02-28", Month);
    let counts: Vec<u32> = months.buckets.iter().map(|b| b.total.count).collect();
    assert_eq!(counts, [2, 0]);
}

#[test]
fn each_years_cumulative_ends_on_that_years_total() {
    use crate::remote::protocol::FfiTotalsBucket::Year;
    let engine = engine_with(vec![
        on_day_as("a", "Ride", "2025-06-01", Some(50.0)),
        on_day_as("b", "Ride", "2025-12-31", Some(25.0)),
        on_day_as("c", "Run", "2026-01-02", Some(10.0)),
    ]);

    let totals = totals_of(&engine, "2025-01-01", "2026-12-31", Year);

    assert_eq!(totals.buckets.len(), 2);
    assert_eq!(totals.cumulative.len(), 2);
    for (bucket, year) in totals.buckets.iter().zip(&totals.cumulative) {
        let end = year.days.last().unwrap();
        assert_eq!(end.figures.count, bucket.total.count);
        assert_eq!(end.figures.load, bucket.total.load);
        assert_eq!(end.figures.metres, bucket.total.metres);
    }
    assert_eq!(totals.cumulative[0].year, 2025);
    assert_eq!(totals.cumulative[0].days[0].day_of_year, 152);
    assert_eq!(totals.cumulative[0].days[1].day_of_year, 365);
}

#[test]
fn the_running_bucket_is_partial_and_the_families_narrow_the_read() {
    use crate::FfiSportFamily::Run;
    use crate::remote::protocol::FfiTotalsBucket::Month;
    let engine = engine_with(vec![
        on_day_as("a", "Ride", "2026-01-03", Some(10.0)),
        on_day_as("b", "Run", "2026-02-03", Some(10.0)),
    ]);

    let totals = super::pooled::totals_series(
        &engine.db,
        Some(day_ts("2026-01-01")),
        day_ts("2026-02-28"),
        Month,
        &[Run],
        chrono::NaiveDate::from_ymd_opt(2026, 2, 10).unwrap(),
    )
    .unwrap();

    let partial: Vec<bool> = totals.buckets.iter().map(|b| b.partial).collect();
    assert_eq!(partial, [false, true]);
    assert_eq!(totals.buckets[0].total.count, 0);
    assert_eq!(totals.buckets[1].total.count, 1);
}

#[test]
fn a_range_of_over_a_thousand_buckets_is_refused() {
    use crate::remote::protocol::FfiTotalsBucket::Week;
    let engine = engine_with(Vec::new());
    let read = super::pooled::totals_series(
        &engine.db,
        Some(day_ts("2000-01-01")),
        day_ts("2026-01-01"),
        Week,
        &[],
        chrono::NaiveDate::from_ymd_opt(2030, 1, 1).unwrap(),
    );
    assert!(read.is_err());
}

// Scenario: an all-time ask by week over a library whose first activity is in 2015.
//
// Expected behaviour: the answer starts in the week of that activity and holds
// it, so no bucket of the decades before the library opens.
#[test]
fn all_time_by_week_starts_at_the_first_activity() {
    use crate::remote::protocol::FfiTotalsBucket::Week;
    let engine = engine_with(vec![
        on_day_as("a", "Ride", "2015-03-11", Some(50.0)),
        on_day_as("b", "Run", "2016-05-02", None),
    ]);

    let totals = super::pooled::totals_series(
        &engine.db,
        None,
        day_ts("2030-01-01") + 86_399,
        Week,
        &[],
        chrono::NaiveDate::from_ymd_opt(2030, 1, 1).unwrap(),
    )
    .unwrap();

    assert_eq!(totals.buckets[0].start_day, "2015-03-09");
    assert_eq!(totals.buckets[0].total.count, 1);
    assert_eq!(totals.buckets[0].total.load, 50.0);
    let last = totals.buckets.last().unwrap();
    assert_eq!(last.start_day, "2029-12-31");
}

// Scenario: a library whose own history is over a thousand weeks, first
// activity on 3 January 2000, asked for all time by week.
//
// Expected behaviour: the answer still comes, with its first bucket holding
// that activity. The thousand-bucket guard is for windows the caller names.
#[test]
fn all_time_by_week_answers_a_history_longer_than_a_thousand_weeks() {
    use crate::remote::protocol::FfiTotalsBucket::Week;
    let engine = engine_with(vec![on_day_as("a", "Ride", "2000-01-03", Some(10.0))]);

    let totals = super::pooled::totals_series(
        &engine.db,
        None,
        day_ts("2026-12-31") + 86_399,
        Week,
        &[],
        chrono::NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
    )
    .unwrap();

    assert!(totals.buckets.len() > 1_000);
    assert_eq!(totals.buckets[0].start_day, "2000-01-03");
    assert_eq!(totals.buckets[0].total.count, 1);
}

// Scenario: an all-time ask over a library with no activities.
//
// Expected behaviour: no buckets and no running totals, not an error.
#[test]
fn all_time_of_an_empty_library_answers_no_buckets() {
    use crate::remote::protocol::FfiTotalsBucket::Week;
    let engine = engine_with(Vec::new());

    let totals = super::pooled::totals_series(
        &engine.db,
        None,
        day_ts("2030-01-01"),
        Week,
        &[],
        chrono::NaiveDate::from_ymd_opt(2030, 1, 1).unwrap(),
    )
    .unwrap();

    assert!(totals.buckets.is_empty());
    assert!(totals.cumulative.is_empty());
}

// Scenario: the zone chart asked for `Ride` and the aggregate matched the
// string exactly, so a gravel or e-bike ride's zone seconds never reached
// the chart the athlete filtered to cycling.
#[test]
fn zone_distribution_sums_every_sport_in_the_family() {
    let engine = engine_with(vec![
        metric("a1", "Ride", None),
        metric("a2", "GravelRide", None),
        metric("a3", "EBikeRide", None),
        metric("a4", "Run", None),
    ]);

    assert_eq!(
        engine.get_zone_distribution("Ride", "power", 0, i64::MAX),
        vec![30.0, 60.0, 90.0, 120.0, 150.0, 180.0, 210.0]
    );
    assert_eq!(
        engine.get_zone_distribution("Run", "hr", 0, i64::MAX),
        vec![11.0, 22.0, 33.0, 44.0, 55.0, 0.0, 0.0]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn zone_distribution_counts_only_activities_inside_the_window() {
    let mut inside = metric("in", "Ride", None);
    inside.date = MONDAY_21_SEPTEMBER + 3_600;
    let mut before = metric("before", "Ride", None);
    before.date = MONDAY_21_SEPTEMBER - 1;
    let mut after = metric("after", "Ride", None);
    after.date = MONDAY_21_SEPTEMBER + 7 * 86_400;
    let engine = engine_with(vec![inside, before, after]);
    let (start, end) = (MONDAY_21_SEPTEMBER, MONDAY_21_SEPTEMBER + 86_400);

    assert_eq!(
        engine.get_zone_distribution("Ride", "power", start, end),
        vec![10.0, 20.0, 30.0, 40.0, 50.0, 60.0, 70.0]
    );
    assert_eq!(
        engine.get_zone_distribution("Ride", "hr", start, end),
        vec![11.0, 22.0, 33.0, 44.0, 55.0, 0.0, 0.0]
    );
    assert_eq!(
        engine.get_zone_distribution("Ride", "power", end, end + 1),
        vec![0.0; 7]
    );
}

fn ride_on(id: &str, date: i64, power: [u32; 7]) -> ActivityMetrics {
    let mut ride = metric(id, "Ride", None);
    ride.date = date;
    ride.power_zone_times = Some(power.to_vec());
    ride
}

// Scenario: the zones-over-time page asks for each week of a window.
// Expected behaviour: each Monday week holds its own seconds, shares total
// 100, a week with no rides is zeros, and the weeks add up to the one-window read.
#[test]
fn zone_series_answers_each_week_and_sums_to_the_one_window_read() {
    let engine = engine_with(vec![
        ride_on(
            "w1",
            MONDAY_21_SEPTEMBER + 3 * 86_400,
            [60, 20, 20, 0, 0, 0, 0],
        ),
        ride_on(
            "w1b",
            MONDAY_21_SEPTEMBER + 6 * 86_400,
            [0, 0, 100, 0, 0, 0, 0],
        ),
        ride_on(
            "w3",
            MONDAY_21_SEPTEMBER + 14 * 86_400,
            [0, 50, 0, 50, 0, 0, 0],
        ),
    ]);
    let week = 7 * 86_400;
    let (start, end) = (
        MONDAY_21_SEPTEMBER + 2 * 86_400,
        MONDAY_21_SEPTEMBER + 20 * 86_400,
    );

    let series = super::pooled::zone_series(
        &engine.db,
        "Ride",
        "power",
        start,
        end,
        super::pooled::ZoneBucket::Week,
    )
    .unwrap();

    let starts: Vec<f64> = series.buckets.iter().map(|b| b.start_ts).collect();
    assert_eq!(
        starts,
        vec![
            MONDAY_21_SEPTEMBER as f64,
            (MONDAY_21_SEPTEMBER + week) as f64,
            (MONDAY_21_SEPTEMBER + 2 * week) as f64
        ]
    );
    assert_eq!(
        series.buckets[0].seconds,
        vec![60.0, 20.0, 120.0, 0.0, 0.0, 0.0, 0.0]
    );
    assert_eq!(series.buckets[1].seconds, vec![0.0; 7]);
    assert_eq!(series.buckets[1].shares, vec![0; 7]);
    assert_eq!(
        series.buckets[2].seconds,
        vec![0.0, 50.0, 0.0, 50.0, 0.0, 0.0, 0.0]
    );
    assert_eq!(series.buckets[0].shares.iter().sum::<u32>(), 100);
    assert_eq!(series.buckets[2].shares.iter().sum::<u32>(), 100);
    let summed: Vec<f64> = (0..7)
        .map(|zone| series.buckets.iter().map(|b| b.seconds[zone]).sum())
        .collect();
    assert_eq!(
        summed,
        super::pooled::zone_distribution(&engine.db, "Ride", "power", start, end)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn zone_series_groups_by_calendar_month_and_refuses_an_unknown_zone_type() {
    let engine = engine_with(vec![
        ride_on("sep", day_ts("2026-09-30") + 3_600, [10, 0, 0, 0, 0, 0, 0]),
        ride_on("oct", day_ts("2026-10-01") + 3_600, [0, 20, 0, 0, 0, 0, 0]),
    ]);
    let (start, end) = (day_ts("2026-09-15"), day_ts("2026-10-20"));

    let months = super::pooled::zone_series(
        &engine.db,
        "Ride",
        "power",
        start,
        end,
        super::pooled::ZoneBucket::Month,
    )
    .unwrap();
    let starts: Vec<f64> = months.buckets.iter().map(|b| b.start_ts).collect();
    assert_eq!(
        starts,
        vec![day_ts("2026-09-01") as f64, day_ts("2026-10-01") as f64]
    );
    assert_eq!(months.buckets[0].seconds[0], 10.0);
    assert_eq!(months.buckets[1].seconds[1], 20.0);

    let none = super::pooled::zone_series(
        &engine.db,
        "Ride",
        "cadence",
        start,
        end,
        super::pooled::ZoneBucket::Month,
    )
    .unwrap();
    assert!(none.buckets.is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn zone_series_sums_the_sport_family_and_refuses_past_1000_buckets() {
    let mut gravel = metric("g", "GravelRide", None);
    gravel.date = MONDAY_21_SEPTEMBER;
    let engine = engine_with(vec![gravel, metric("run", "Run", None)]);

    let series = super::pooled::zone_series(
        &engine.db,
        "Ride",
        "power",
        MONDAY_21_SEPTEMBER,
        MONDAY_21_SEPTEMBER + 1,
        super::pooled::ZoneBucket::Week,
    )
    .unwrap();
    assert_eq!(
        series.buckets[0].seconds,
        vec![10.0, 20.0, 30.0, 40.0, 50.0, 60.0, 70.0]
    );

    assert!(
        super::pooled::zone_series(
            &engine.db,
            "Ride",
            "power",
            0,
            1_001 * 7 * 86_400,
            super::pooled::ZoneBucket::Week
        )
        .is_err()
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn zone_distribution_of_an_unknown_sport_is_its_own_rows() {
    let engine = engine_with(vec![
        metric("a1", "Ride", None),
        metric("a2", "Unicycle", None),
    ]);

    assert_eq!(
        engine.get_zone_distribution("Unicycle", "hr", 0, i64::MAX),
        vec![11.0, 22.0, 33.0, 44.0, 55.0, 0.0, 0.0]
    );
    assert_eq!(
        engine
            .get_zone_distribution("Pogo", "hr", 0, i64::MAX)
            .iter()
            .sum::<f64>(),
        0.0
    );
    assert!(
        engine
            .get_zone_distribution("Ride", "cadence", 0, i64::MAX)
            .is_empty()
    );
}

/// Scenario: three years of wellness on the device. The table is upserted
/// 365 days a sync and nothing ever prunes it.
///
/// Expected behaviour: the trend reads back only as far as the day it
/// compares against. Every body pulled past that is a JSON parse for an
/// answer already known.
mod trend_days {
    use super::super::trend_days;
    use std::cell::Cell;

    fn body(eftp: f64) -> String {
        serde_json::json!({ "sportInfo": [{"type": "Ride", "eftp": eftp}] }).to_string()
    }

    /// `n` days ending at 2026-09-05, newest first.
    fn newest_first(n: usize) -> Vec<(String, String)> {
        let end = chrono::NaiveDate::parse_from_str("2026-09-05", "%Y-%m-%d").unwrap();
        (0..n)
            .map(|i| {
                let date = end - chrono::Duration::days(i as i64);
                (date.format("%Y-%m-%d").to_string(), body(200.0 + i as f64))
            })
            .collect()
    }

    /// Counts what the reader actually pulled off the statement.
    fn pulled(rows: Vec<(String, String)>) -> (Vec<(String, u16)>, usize) {
        let count = Cell::new(0usize);
        let days = trend_days(rows.into_iter().inspect(|_| count.set(count.get() + 1)), 30);
        (days, count.get())
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn stops_at_the_day_it_compares_against() {
        let (days, read) = pulled(newest_first(1_100));

        assert_eq!(read, 31, "reads the newest day and thirty days back");
        assert_eq!(days.len(), 31);
        assert_eq!(days.last().unwrap().1, 200, "newest day last");
        assert_eq!(days.first().unwrap().1, 230, "the day compared against");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reads_what_there_is_when_the_history_is_shorter_than_the_window() {
        let (days, read) = pulled(newest_first(5));

        assert_eq!(read, 5);
        assert_eq!(days.len(), 5);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn skips_a_day_with_no_cycling_entry_without_counting_it_as_the_latest() {
        let mut rows = newest_first(40);
        rows[0].1 =
            serde_json::json!({ "sportInfo": [{"type": "Run", "eftp": 300.0}] }).to_string();

        let (days, _) = pulled(rows);

        assert_eq!(days.last().unwrap().0, "2026-09-04");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn keeps_reading_past_a_gap_to_find_a_day_old_enough() {
        // A month off the bike, then a season of riding before it.
        let mut rows = newest_first(200);
        for row in rows.iter_mut().take(60).skip(1) {
            row.1 = serde_json::json!({ "sportInfo": [] }).to_string();
        }

        let (days, _) = pulled(rows);

        assert_eq!(days.last().unwrap().0, "2026-09-05");
        assert!(
            days.first().unwrap().0.as_str() <= "2026-08-06",
            "the day compared against is at least thirty days older"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reads_the_whole_stream_when_no_day_carries_an_estimate() {
        let rows: Vec<(String, String)> = newest_first(10)
            .into_iter()
            .map(|(d, _)| (d, "not json at all".to_string()))
            .collect();

        let (days, read) = pulled(rows);

        assert!(days.is_empty());
        assert_eq!(read, 10);
    }
}

/// Every sport in the cycling family carries the same threshold, and a
/// running entry on the same day is a different number.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn ftp_trend_reads_every_cycling_sport_and_no_other() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let day = |date: &str, sport: &str, eftp: f64| {
        let mut row = wellness_day(date, None);
        row.raw = Some(
            serde_json::json!({
                "id": date,
                "sportInfo": [
                    {"type": "Run", "eftp": 300.0},
                    {"type": sport, "eftp": eftp},
                ],
            })
            .to_string(),
        );
        row
    };
    engine
        .upsert_wellness(&[
            day("2026-08-01", "TrackRide", 240.0),
            day("2026-09-05", "EBikeRide", 260.0),
        ])
        .unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");
    assert_eq!(trend.latest_ftp, Some(260));
    assert_eq!(trend.previous_ftp, Some(240));
}

/// An electric mountain bike's threshold is a cycling threshold: it moves
/// the FTP trend and is the fitness a cycling record is measured against.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_electric_mountain_bike_threshold_is_a_cycling_threshold() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let day = |date: &str, sport: &str, eftp: f64| {
        let mut row = wellness_day(date, None);
        row.raw = Some(
            serde_json::json!({
                "id": date,
                "sportInfo": [{"type": sport, "eftp": eftp}],
            })
            .to_string(),
        );
        row
    };
    engine
        .upsert_wellness(&[
            day("2026-08-01", "Ride", 240.0),
            day("2026-09-05", "EMountainBikeRide", 255.0),
        ])
        .unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");
    assert_eq!(trend.latest_ftp, Some(255));
    assert_eq!(trend.previous_ftp, Some(240));
    let midday = chrono::NaiveDate::from_ymd_opt(2026, 9, 6)
        .and_then(|d| d.and_hms_opt(12, 0, 0))
        .expect("midday")
        .and_utc()
        .timestamp() as f64;
    assert_eq!(engine.fitness_on("EMountainBikeRide", midday), Some(255.0));
}

/// Scenario: the stale-PR card asks what the athlete's fitness was on the
/// day a section record was set.
///
/// Expected behaviour: the eFTP from the newest wellness body at or before
/// that day, and nothing at all for a day before the first body.
#[test]
fn fitness_on_reads_the_day_the_record_was_set() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let day = |date: &str, eftp: f64| {
        let mut row = wellness_day(date, None);
        row.raw = Some(
            serde_json::json!({
                "id": date,
                "sportInfo": [{"type": "Ride", "eftp": eftp}],
            })
            .to_string(),
        );
        row
    };
    engine
        .upsert_wellness(&[day("2026-03-01", 230.0), day("2026-08-01", 250.0)])
        .unwrap();

    let at = |iso: &str| {
        chrono::NaiveDate::parse_from_str(iso, "%Y-%m-%d")
            .expect("date")
            .and_hms_opt(12, 0, 0)
            .expect("midday")
            .and_utc()
            .timestamp() as f64
    };

    assert_eq!(engine.fitness_on("Ride", at("2026-03-02")), Some(230.0));
    assert_eq!(engine.fitness_on("Ride", at("2026-08-15")), Some(250.0));
    assert_eq!(
        engine.fitness_on("Ride", at("2026-02-01")),
        None,
        "nothing recorded by then"
    );
}

/// Scenario: the stale-PR sheet draws the athlete's eFTP from the day a
/// record was set to now, above the section's efforts.
///
/// Expected behaviour: the line starts at the record's day with the value
/// held then and steps at each later estimate. A day before the first body
/// starts at that body, and a sport with nothing recorded has no line.
#[test]
fn fitness_since_starts_at_the_value_held_on_the_day() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let day = |date: &str, eftp: f64| {
        let mut row = wellness_day(date, None);
        row.raw = Some(
            serde_json::json!({
                "id": date,
                "sportInfo": [{"type": "Ride", "eftp": eftp}, {"type": "Run"}],
            })
            .to_string(),
        );
        row
    };
    engine
        .upsert_wellness(&[
            day("2026-03-01", 230.0),
            day("2026-05-01", 240.0),
            day("2026-08-01", 250.4),
        ])
        .unwrap();
    let at = |iso: &str| {
        chrono::NaiveDate::parse_from_str(iso, "%Y-%m-%d")
            .expect("date")
            .and_hms_opt(12, 0, 0)
            .expect("midday")
            .and_utc()
            .timestamp() as f64
    };
    let midnight = |iso: &str| at(iso) - 12.0 * 3600.0;

    let line: Vec<(f64, f64)> = engine
        .fitness_since("Ride", at("2026-03-10"))
        .into_iter()
        .map(|p| (p.value, p.date))
        .collect();
    assert_eq!(
        line,
        vec![
            (230.0, at("2026-03-10")),
            (240.0, midnight("2026-05-01")),
            (250.0, midnight("2026-08-01")),
        ]
    );
    let unrecorded: Vec<f64> = engine
        .fitness_since("Ride", at("2026-02-01"))
        .into_iter()
        .map(|p| p.value)
        .collect();
    assert_eq!(
        unrecorded,
        vec![230.0, 240.0, 250.0],
        "nothing by then, so the line starts at the first value after"
    );
    assert!(engine.fitness_since("Ride", at("2026-09-01")).len() == 1);
    assert!(engine.fitness_since("Run", at("2026-02-01")).is_empty());
    assert!(engine.fitness_since("Ride", f64::NAN).is_empty());
}

/// A long history is thinned to what a chart draws, and the newest value,
/// the one the card compares, is always kept.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn fitness_since_thins_a_long_history_and_keeps_the_newest() {
    let engine = PersistentEngine::in_memory().unwrap();
    for i in 0..400_i64 {
        engine.save_pace_snapshot(
            "Run",
            3.0 + i as f64 / 1000.0,
            None,
            None,
            1_700_000_000 + i * 86_400,
            SYNC_PACE_WINDOW_DAYS,
        );
    }

    let line = engine.fitness_since("Run", 1_700_000_000.0);
    assert!(
        line.len() <= super::pooled::FITNESS_SINCE_POINTS + 1,
        "{}",
        line.len()
    );
    assert_eq!(line[0].value, 3.0);
    let newest = line.last().expect("a newest point");
    assert_eq!(newest.date, (1_700_000_000 + 399 * 86_400) as f64);
    assert!((newest.value - 3.399).abs() < 1e-9);
}

/// The running and swimming side reads the critical-speed snapshot, on or
/// before the same day.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn fitness_on_reads_the_pace_snapshot_for_a_run() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot("Run", 3.0, None, None, 1_700_000_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot("Run", 3.5, None, None, 1_700_500_000, SYNC_PACE_WINDOW_DAYS);

    assert_eq!(engine.fitness_on("Run", 1_700_400_000.0), Some(3.0));
    assert_eq!(engine.fitness_on("Run", 1_700_600_000.0), Some(3.5));
    assert_eq!(engine.fitness_on("Run", 1_600_000_000.0), None);
    assert_eq!(engine.fitness_on("Walk", 1_700_600_000.0), None);
}

/// Scenario: the pace curve screen writes a snapshot of whatever range it
/// is showing, and the sync writes the 42-day one. A year curve's critical
/// speed is the athlete's best year where a six-week curve's is recent
/// form, so reading whichever row is newest on or before a date reads two
/// different facts on two consecutive days.
///
/// Expected behaviour: the fitness read takes the sync's window, the same
/// one the pace trend compares, and nothing else.
#[test]
fn fitness_on_takes_only_the_syncs_window() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot(
        "Run",
        3.95,
        None,
        None,
        1_700_000_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    // The screen, on the year range, the next day: the athlete's best year.
    engine.save_pace_snapshot("Run", 4.10, None, None, 1_700_086_400, 365);

    assert_eq!(
        engine.fitness_on("Run", 1_700_200_000.0),
        Some(3.95),
        "the year curve is a different fact, not a fitter athlete"
    );
}

/// A row upgraded from before the window column is of an unknown range, and
/// the read leaves it out rather than assuming it was the sync's. The card
/// it feeds is quiet until the next sync writes one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn fitness_on_leaves_out_a_row_from_before_the_window_column() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute(
            "INSERT INTO pace_history (date, sport_type, critical_speed, window_days)
             VALUES (?, 'Run', 4.10, NULL)",
            rusqlite::params![1_700_000_000i64],
        )
        .expect("a legacy row");

    assert_eq!(engine.fitness_on("Run", 1_700_200_000.0), None);
}

/// Activity FTP values do not drive the trend, which reads wellness eFTP.
#[test]
fn the_configured_setting_does_not_reach_the_trend() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut older = metric("a1", "Ride", Some(240));
    older.date = 1_700_000_000;
    let mut newer = metric("a2", "Ride", Some(300));
    newer.date = 1_700_100_000;
    engine.set_activity_metrics(vec![older, newer]).unwrap();
    engine
        .upsert_wellness(&[
            wellness_day("2026-08-01", Some(150.0)),
            wellness_day("2026-09-05", Some(141.0)),
        ])
        .unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");

    assert_eq!(
        trend.latest_ftp,
        Some(141),
        "the estimate, not the 300 W setting"
    );
    assert_eq!(trend.previous_ftp, Some(150));
}

/// A wellness day carrying the daily model estimate for cycling, which is
/// what intervals.icu puts in `sportInfo[].eftp`.
/// A day whose body carries a running estimate and no cycling entry.
fn run_only_day(date: &str) -> crate::persistence::wellness::WellnessRow {
    let mut row = wellness_day(date, Some(1.0));
    row.raw = Some(
        serde_json::json!({"id": date, "sportInfo": [{"type": "Run", "eftp": 300.0}]}).to_string(),
    );
    row
}

fn wellness_day(
    date: &str,
    cycling_eftp: Option<f64>,
) -> crate::persistence::wellness::WellnessRow {
    let raw = cycling_eftp.map(|eftp| {
        serde_json::json!({
            "id": date,
            "sportInfo": [
                {"type": "Ride", "eftp": eftp},
                {"type": "Run", "eftp": 999.0},
            ],
        })
        .to_string()
    });
    crate::persistence::wellness::WellnessRow {
        date: date.to_string(),
        ctl: None,
        atl: None,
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
        raw,
    }
}

static FTP_TREND_STEPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn count_ftp_trend_step() -> bool {
    FTP_TREND_STEPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    false
}

/// Scenario: a cyclist's wellness table grows a year per year of use, and
/// the trend needs only the newest estimate and the one a lookback older.
///
/// Expected behaviour: a 30-day trend costs the same SQLite virtual
/// machine steps over 800 stored days as over 400, because the query stops
/// stepping at the day it compares against, and the two trends agree.
#[test]
fn the_ftp_trend_stops_reading_at_the_day_it_compares_against() {
    let end = chrono::NaiveDate::parse_from_str("2026-09-05", "%Y-%m-%d").unwrap();
    let read = |days: i64| {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let rows: Vec<_> = (0..days)
            .map(|back| {
                let date = (end - chrono::Duration::days(back))
                    .format("%Y-%m-%d")
                    .to_string();
                wellness_day(&date, Some(200.0 + (back % 7) as f64))
            })
            .collect();
        engine.upsert_wellness(&rows).unwrap();
        FTP_TREND_STEPS.store(0, std::sync::atomic::Ordering::SeqCst);
        engine
            .db
            .progress_handler(1, Some(count_ftp_trend_step))
            .unwrap();
        let trend = engine.get_ftp_trend_over_to("2026-09-05", 30);
        engine.db.progress_handler(1, None::<fn() -> bool>).unwrap();
        (
            FTP_TREND_STEPS.load(std::sync::atomic::Ordering::SeqCst),
            trend,
        )
    };

    let (short_steps, short) = read(400);
    let (long_steps, long) = read(800);

    assert_eq!(short.latest_ftp, Some(200));
    assert_eq!(short.previous_ftp, Some(202), "the estimate 30 days back");
    assert_eq!(short.sample_count, 31);
    assert_eq!(short.history.len(), long.history.len());
    assert_eq!(
        (long.latest_ftp, long.previous_ftp, long.previous_date),
        (short.latest_ftp, short.previous_ftp, short.previous_date)
    );
    assert_eq!(
        long_steps, short_steps,
        "a longer history must not cost the trend more steps"
    );
}

/// Scenario: `icu_ftp` is the athlete's configured setting, and on a real
/// five-year account it holds one value throughout, so a trend read from it
/// never has a previous value and the delta never renders. The daily model
/// estimate is already on the device in the wellness body and does move.
///
/// Expected behaviour: the trend is the daily estimate, newest against the
/// same series a month back, and the cycling entry alone.
#[test]
fn the_ftp_trend_is_the_daily_estimate_and_not_the_setting() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    // A setting that never moves, which is what the old trend read.
    let mut older = metric("a1", "Ride", Some(155));
    older.date = 1_700_000_000;
    let mut newer = metric("a2", "Ride", Some(155));
    newer.date = 1_700_100_000;
    engine.set_activity_metrics(vec![older, newer]).unwrap();

    engine
        .upsert_wellness(&[
            wellness_day("2026-08-06", Some(148.0)),
            wellness_day("2026-09-04", Some(143.0)),
            wellness_day("2026-09-05", Some(141.0)),
        ])
        .unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");

    assert_eq!(trend.latest_ftp, Some(141), "the newest daily estimate");
    assert_eq!(
        trend.previous_ftp,
        Some(148),
        "the estimate a month back, not the row before it"
    );
}

/// A day with no cycling entry is not a cycling estimate, and a running one
/// is a different number entirely.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_trend_ignores_a_day_with_no_cycling_estimate() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            wellness_day("2026-08-06", Some(150.0)),
            wellness_day("2026-09-05", None),
        ])
        .unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");

    assert_eq!(trend.latest_ftp, Some(150));
    assert_eq!(trend.previous_ftp, None, "one value is not a trend");
}

/// Scenario: a runner's wellness bodies carry no cycling entry.
///
/// Expected behaviour: the query hands Rust none of them, and the trend is
/// the default.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_trend_query_fetches_no_body_without_a_cycling_estimate() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            run_only_day("2026-09-03"),
            run_only_day("2026-09-04"),
            run_only_day("2026-09-05"),
        ])
        .unwrap();

    let rows = super::pooled::cycling_wellness_rows(&engine.db, "2026-09-05", |rows| {
        rows.collect::<Vec<_>>()
    })
    .unwrap();

    assert!(rows.is_empty());
    let trend = engine.get_ftp_trend_to("2026-09-05");
    assert_eq!(trend.latest_ftp, None);
    assert_eq!(trend.previous_ftp, None);
}

/// A day with a cycling estimate among days without is the only row read.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_trend_query_keeps_only_days_with_a_cycling_estimate() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            wellness_day("2026-08-06", Some(148.0)),
            run_only_day("2026-09-04"),
            wellness_day("2026-09-05", Some(141.0)),
        ])
        .unwrap();

    let rows = super::pooled::cycling_wellness_rows(&engine.db, "2026-09-05", |rows| {
        rows.collect::<Vec<_>>()
    })
    .unwrap();

    let dates: Vec<_> = rows.iter().map(|(d, _)| d.as_str()).collect();
    assert_eq!(dates, ["2026-09-05", "2026-08-06"]);
    let trend = engine.get_ftp_trend_to("2026-09-05");
    assert_eq!(
        (trend.latest_ftp, trend.previous_ftp),
        (Some(141), Some(148))
    );
}

/// An account with no wellness body has nothing to report, rather than
/// falling back to a setting that would read as a fitness change.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_trend_is_empty_without_a_daily_estimate() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut only = metric("a1", "Ride", Some(240));
    only.date = 1_700_000_000;
    engine.set_activity_metrics(vec![only]).unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");

    assert_eq!(trend.latest_ftp, None);
    assert_eq!(trend.previous_ftp, None);
}

/// Scenario: the insight ranker weighs how much data a claim stands on, and
/// an FTP step measured off three days reads the same as one off thirty.
///
/// Expected behaviour: the trend says how many days carried an estimate
/// between the two it compared, so the ranker has a population to weigh.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_trend_reports_the_days_it_compared_across() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            // Outside the window the comparison reaches back to.
            wellness_day("2026-07-01", Some(160.0)),
            wellness_day("2026-08-06", Some(148.0)),
            wellness_day("2026-08-20", Some(145.0)),
            wellness_day("2026-09-04", Some(143.0)),
            wellness_day("2026-09-05", Some(141.0)),
        ])
        .unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");

    assert_eq!(trend.previous_ftp, Some(148), "the estimate a month back");
    assert_eq!(
        trend.sample_count, 4,
        "the days from the one it compared against to the newest, inclusive"
    );
}

/// A trend with nothing to compare against stands on the one day it has.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_trend_with_no_earlier_estimate_counts_only_what_it_holds() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[wellness_day("2026-09-05", Some(150.0))])
        .unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");

    assert_eq!(trend.previous_ftp, None, "one value is not a trend");
    assert_eq!(trend.sample_count, 1, "and it is one value");
}

/// An account with nothing stored counts nothing, rather than one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_ftp_trend_counts_nothing() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(engine.get_ftp_trend_to("2026-09-05").sample_count, 0);
}

/// Scenario: the fitness tab captions its eFTP badge "from 3 months ago"
/// and plots the daily series, and the trend compared across a month.
///
/// Expected behaviour: given a 90-day lookback the step is read against
/// the day 90 days back and the history carries every day of the window,
/// where the default lookback still compares across 30.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_trend_reads_the_lookback_it_is_asked_for() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut days = vec![wellness_day("2026-06-07", Some(150.0))];
    let start = chrono::NaiveDate::from_ymd_opt(2026, 6, 8).unwrap();
    for offset in 0..90 {
        let day = (start + chrono::Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string();
        days.push(wellness_day(&day, Some(160.0 + offset as f64 / 10.0)));
    }
    engine.upsert_wellness(&days).unwrap();

    let month = engine.get_ftp_trend_to("2026-09-05");
    assert_eq!(month.previous_ftp, Some(166), "the estimate 30 days back");

    let quarter = engine.get_ftp_trend_over_to("2026-09-05", 90);
    assert_eq!(quarter.latest_ftp, Some(169));
    assert_eq!(quarter.previous_ftp, Some(150), "the estimate 90 days back");
    assert_eq!(quarter.delta_watts, Some(19));
    assert_eq!(quarter.sample_count, 91);
    assert_eq!(
        quarter.history.len(),
        91,
        "every day of the window reaches the chart, not the card's tail"
    );
}

/// A lookback longer than the stored history compares against nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_lookback_longer_than_the_history_has_no_step() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            wellness_day("2026-08-20", Some(150.0)),
            wellness_day("2026-09-05", Some(155.0)),
        ])
        .unwrap();

    let trend = engine.get_ftp_trend_over_to("2026-09-05", 90);

    assert_eq!(trend.latest_ftp, Some(155));
    assert_eq!(trend.previous_ftp, None);
    assert_eq!(trend.history.len(), 2);
}

/// Scenario: the FTP step is stated on the insights screen, in a
/// notification body and on the widget, and each subtracted its own way.
///
/// Expected behaviour: the trend carries the step, so every reader quotes
/// the one number.
#[test]
fn the_ftp_trend_carries_the_step_in_watts() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            wellness_day("2026-08-06", Some(155.0)),
            wellness_day("2026-09-05", Some(168.0)),
        ])
        .unwrap();

    let trend = engine.get_ftp_trend_to("2026-09-05");

    assert_eq!(trend.previous_ftp, Some(155));
    assert_eq!(trend.latest_ftp, Some(168));
    assert_eq!(trend.delta_watts, Some(13));
}

/// A fall is a step too, and the sign is the trend's to state.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_step_carries_its_sign() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            wellness_day("2026-08-06", Some(168.0)),
            wellness_day("2026-09-05", Some(155.0)),
        ])
        .unwrap();

    assert_eq!(engine.get_ftp_trend_to("2026-09-05").delta_watts, Some(-13));
}

/// Scenario: the summary card judged the FTP arrow in TypeScript off the
/// two estimates the trend handed it.
///
/// Expected behaviour: the trend carries the arrow, judged once on the
/// shared table: up for a gain, down for a loss, flat inside the deadband,
/// and none with nothing to compare against.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_trend_carries_its_arrow() {
    let arrow = |earlier: f64, latest: f64| {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .upsert_wellness(&[
                wellness_day("2026-08-06", Some(earlier)),
                wellness_day("2026-09-05", Some(latest)),
            ])
            .unwrap();
        engine.get_ftp_trend_to("2026-09-05").glyph
    };

    assert_eq!(arrow(155.0, 168.0).as_deref(), Some("↑"));
    assert_eq!(arrow(168.0, 155.0).as_deref(), Some("↓"));
    assert_eq!(arrow(155.0, 156.0).as_deref(), Some("→"));
    assert_eq!(arrow(155.0, 157.0).as_deref(), Some("↑"));

    let mut alone = PersistentEngine::in_memory().unwrap();
    alone
        .upsert_wellness(&[wellness_day("2026-09-05", Some(150.0))])
        .unwrap();
    assert_eq!(alone.get_ftp_trend_to("2026-09-05").glyph, None);
}

/// Nothing to compare against is no step, not a step of zero.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_ftp_trend_with_no_earlier_estimate_carries_no_step() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[wellness_day("2026-09-05", Some(150.0))])
        .unwrap();

    assert_eq!(engine.get_ftp_trend_to("2026-09-05").delta_watts, None);
    assert_eq!(
        PersistentEngine::in_memory()
            .unwrap()
            .get_ftp_trend_to("2026-09-05")
            .delta_watts,
        None
    );
}

/// Scenario: a running pace step is read as a gain percent and as seconds
/// off the kilometre, and both were derived from the two speeds by hand.
///
/// Expected behaviour: the trend carries the move in the unit the sport is
/// paced in.
#[test]
fn the_run_pace_trend_carries_the_gain_and_the_seconds_off_the_kilometre() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot("Run", 3.2, None, None, 1_700_000_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot("Run", 3.5, None, None, 1_700_200_000, SYNC_PACE_WINDOW_DAYS);

    let trend = engine.get_pace_trend("Run");

    let gain = trend.gain_percent.expect("a gain");
    assert!((gain - 9.375).abs() < 1e-6, "{gain} percent of 3.2 m/s");
    // 1000/3.2 is 312.5 s and 1000/3.5 is 285.71 s.
    let delta = trend.delta_seconds.expect("a delta");
    assert!((delta - 26.785_714_285).abs() < 1e-6, "{delta} s/km");
}

/// Scenario: the milestone card prints the latest and previous pace.
///
/// Expected behaviour: the trend carries each as text in both unit systems,
/// per kilometre or mile for a run and per 100 m or 100 yd for a swim, and
/// nothing with no snapshot.
#[test]
fn a_pace_trend_carries_its_latest_and_previous_pace_as_text() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot("Run", 3.0, None, None, 1_700_000_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot("Run", 4.0, None, None, 1_700_200_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot(
        "Swim",
        1.0,
        None,
        None,
        1_700_000_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    engine.save_pace_snapshot(
        "Swim",
        1.25,
        None,
        None,
        1_700_200_000,
        SYNC_PACE_WINDOW_DAYS,
    );

    let run = engine.get_pace_trend("Run");
    assert_eq!(run.latest_pace_metric_text.as_deref(), Some("4:10"));
    assert_eq!(run.latest_pace_imperial_text.as_deref(), Some("6:42"));
    assert_eq!(run.previous_pace_metric_text.as_deref(), Some("5:33"));
    assert_eq!(run.previous_pace_imperial_text.as_deref(), Some("8:56"));
    let history: Vec<_> = run
        .history
        .iter()
        .map(|p| (p.metric_text.as_deref(), p.imperial_text.as_deref()))
        .collect();
    assert_eq!(
        history,
        [(Some("5:33"), Some("8:56")), (Some("4:10"), Some("6:42"))]
    );

    let swim = engine.get_pace_trend("Swim");
    assert_eq!(swim.latest_pace_metric_text.as_deref(), Some("1:20"));
    assert_eq!(swim.latest_pace_imperial_text.as_deref(), Some("1:13"));
    assert_eq!(swim.previous_pace_metric_text.as_deref(), Some("1:40"));
    assert_eq!(swim.previous_pace_imperial_text.as_deref(), Some("1:31"));
    assert_eq!(swim.history[1].metric_text.as_deref(), Some("1:20"));
    assert_eq!(swim.history[1].imperial_text.as_deref(), Some("1:13"));

    let empty = engine.get_pace_trend("Ride");
    assert_eq!(empty.latest_pace_metric_text, None);
    assert_eq!(empty.previous_pace_imperial_text, None);
}

/// Scenario: a screen reader says the pace in words, which only the app's
/// language files hold, so the engine hands over the whole minutes and
/// seconds and the app writes the sentence.
///
/// Expected behaviour: each pace carries its parts in both unit systems,
/// the same figures its text prints, and nothing with no snapshot.
#[test]
fn a_pace_trend_carries_its_pace_as_minutes_and_seconds() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot("Run", 3.0, None, None, 1_700_000_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot("Run", 4.0, None, None, 1_700_200_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot(
        "Swim",
        1.0,
        None,
        None,
        1_700_000_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    engine.save_pace_snapshot(
        "Swim",
        1.25,
        None,
        None,
        1_700_200_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    let parts = |minutes, seconds| Some(crate::FfiPaceParts { minutes, seconds });

    let run = engine.get_pace_trend("Run");
    assert_eq!(run.latest_pace_metric_parts, parts(4, 10));
    assert_eq!(run.latest_pace_imperial_parts, parts(6, 42));
    assert_eq!(run.previous_pace_metric_parts, parts(5, 33));
    assert_eq!(run.previous_pace_imperial_parts, parts(8, 56));

    let swim = engine.get_pace_trend("Swim");
    assert_eq!(swim.latest_pace_metric_parts, parts(1, 20));
    assert_eq!(swim.latest_pace_imperial_parts, parts(1, 13));
    assert_eq!(swim.previous_pace_metric_parts, parts(1, 40));
    assert_eq!(swim.previous_pace_imperial_parts, parts(1, 31));

    let empty = engine.get_pace_trend("Ride");
    assert_eq!(empty.latest_pace_metric_parts, None);
    assert_eq!(empty.previous_pace_imperial_parts, None);
}

/// Swimming is paced over a hundred metres, not a kilometre.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_swim_pace_trend_paces_over_a_hundred_metres() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot(
        "Swim",
        1.0,
        None,
        None,
        1_700_000_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    engine.save_pace_snapshot(
        "Swim",
        1.25,
        None,
        None,
        1_700_200_000,
        SYNC_PACE_WINDOW_DAYS,
    );

    let trend = engine.get_pace_trend("Swim");

    assert_eq!(trend.gain_percent, Some(25.0));
    // 100 s per 100 m against 80 s per 100 m.
    assert_eq!(trend.delta_seconds, Some(20.0));
}

/// Scenario: `pace_history` is written by two callers with different
/// windows. The pace curve screen wrote the critical speed of whatever
/// range it was showing, 7 days to a year, and the sync writes the 42-day
/// curve. A year curve's critical speed is the athlete's best year and a
/// 42-day curve's is the last six weeks, so the card compared two estimates
/// of different things and called the difference an improvement.
///
/// Expected behaviour: a snapshot carries the window it was read over, and
/// the trend compares only snapshots of one window.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_windows_on_adjacent_days_are_not_a_trend() {
    let engine = PersistentEngine::in_memory().unwrap();
    // The screen, on the year range: the athlete's best year.
    engine.save_pace_snapshot("Run", 4.10, None, None, 1_700_000_000, 365);
    // The sync, the next day: the last six weeks.
    engine.save_pace_snapshot("Run", 3.95, None, None, 1_700_086_400, 42);

    let trend = engine.get_pace_trend("Run");

    assert_eq!(
        trend.previous_pace, None,
        "two windows are not a comparison"
    );
    assert_eq!(trend.gain_percent, None);
    assert_eq!(trend.delta_seconds, None);
}

/// The two writers no longer overwrite each other either: the window is
/// part of what makes a snapshot distinct, so a screen row and a sync row
/// stamped the same day are two rows.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_screen_snapshot_does_not_replace_the_syncs_for_that_day() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot("Run", 3.95, None, None, 1_700_000_000, 42);
    engine.save_pace_snapshot("Run", 4.10, None, None, 1_700_000_000, 365);
    engine.save_pace_snapshot("Run", 3.80, None, None, 1_699_000_000, 42);

    let trend = engine.get_pace_trend("Run");

    assert_eq!(
        trend.latest_pace,
        Some(3.95),
        "the sync's row, not the screen's"
    );
    assert_eq!(trend.previous_pace, Some(3.80));
}

/// A comparison against a snapshot older than the lookback is not a trend,
/// the way the FTP trend is bounded. Otherwise the card reaches back
/// through twenty rows of whatever age and calls it a recent improvement.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_previous_snapshot_past_the_lookback_is_not_a_trend() {
    let engine = PersistentEngine::in_memory().unwrap();
    let today = 1_700_000_000;
    let long_ago = today - (PACE_LOOKBACK_DAYS + 5) * 86_400;
    engine.save_pace_snapshot("Run", 3.60, None, None, long_ago, 42);
    engine.save_pace_snapshot("Run", 3.95, None, None, today, 42);

    let trend = engine.get_pace_trend("Run");

    assert_eq!(trend.latest_pace, Some(3.95));
    assert_eq!(trend.previous_pace, None, "too old to be a move");
}

/// Expected behaviour: the lookback is bound by date, so a daily syncer
/// with more than twenty recent rows still reaches the older reading.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_daily_syncer_reaches_the_lookback_past_twenty_rows() {
    let engine = PersistentEngine::in_memory().unwrap();
    let today = 1_700_000_000;
    engine.save_pace_snapshot("Run", 3.40, None, None, today - 35 * 86_400, 42);
    for day in 0..25 {
        engine.save_pace_snapshot("Run", 3.50, None, None, today - day * 86_400, 42);
    }

    let trend = engine.get_pace_trend("Run");

    assert_eq!(trend.previous_pace, Some(3.40));
    assert_eq!(trend.sample_count, 26);
}

/// Inside the lookback it is a trend, which is the other half of the bound.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_previous_snapshot_inside_the_lookback_is_a_trend() {
    let engine = PersistentEngine::in_memory().unwrap();
    let today = 1_700_000_000;
    let recent = today - (PACE_LOOKBACK_DAYS - 5) * 86_400;
    engine.save_pace_snapshot("Run", 3.60, None, None, recent, 42);
    engine.save_pace_snapshot("Run", 3.95, None, None, today, 42);

    let trend = engine.get_pace_trend("Run");

    assert_eq!(trend.previous_pace, Some(3.60));
}

/// A row upgraded from before the window column is of an unknown window,
/// and an unknown window cannot be compared with a known one. It is left
/// out rather than assumed to be the sync's: assuming is how the card came
/// to compare a year curve with a six-week one in the first place.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_row_from_before_the_window_column_is_not_compared() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute(
            "INSERT INTO pace_history (date, sport_type, critical_speed, window_days)
             VALUES (?, 'Run', 4.10, NULL)",
            rusqlite::params![1_700_000_000i64],
        )
        .expect("a legacy row");
    engine.save_pace_snapshot("Run", 3.95, None, None, 1_700_086_400, 42);

    let trend = engine.get_pace_trend("Run");

    assert_eq!(trend.latest_pace, Some(3.95));
    assert_eq!(trend.previous_pace, None);
}

/// Scenario: the card judged critical speed in m/s against a polarity
/// written for minutes per kilometre, so 3.80 to 3.95 m/s, about 4:23 to
/// 4:13 per km, drew a decline.
///
/// Expected behaviour: the engine judges the move as pace in the unit the
/// sport is paced in, so faster is up, slower is down, and a move inside
/// the table's deadband is flat.
#[test]
fn the_pace_trend_judges_faster_as_up_in_the_sports_own_pace() {
    fn glyph(sport: &str, earlier: f64, later: f64) -> Option<String> {
        let engine = PersistentEngine::in_memory().unwrap();
        engine.save_pace_snapshot(
            sport,
            earlier,
            None,
            None,
            1_700_000_000,
            SYNC_PACE_WINDOW_DAYS,
        );
        engine.save_pace_snapshot(
            sport,
            later,
            None,
            None,
            1_700_200_000,
            SYNC_PACE_WINDOW_DAYS,
        );
        engine.get_pace_trend(sport).glyph
    }

    assert_eq!(glyph("Run", 3.80, 3.95).as_deref(), Some("↑"));
    assert_eq!(glyph("Run", 3.95, 3.80).as_deref(), Some("↓"));
    // 4:23.2 to 4:21.1 per km, 0.034 min/km against a 0.05 deadband.
    assert_eq!(glyph("Run", 3.80, 3.83).as_deref(), Some("→"));

    // Swimming is judged per 100 m: 1:20 to 1:14.1 is up, 1:16.9 to 1:15.2
    // is 0.029 min inside the deadband.
    assert_eq!(glyph("Swim", 1.25, 1.35).as_deref(), Some("↑"));
    assert_eq!(glyph("Swim", 1.35, 1.25).as_deref(), Some("↓"));
    assert_eq!(glyph("Swim", 1.30, 1.33).as_deref(), Some("→"));
}

/// No earlier snapshot that differs is no move, which the card draws flat
/// as it always has. No snapshot at all is nothing to draw.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pace_trend_with_no_different_snapshot_is_flat_and_an_empty_one_has_no_glyph() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot("Run", 3.5, None, None, 1_700_000_000, SYNC_PACE_WINDOW_DAYS);
    assert_eq!(engine.get_pace_trend("Run").glyph.as_deref(), Some("→"));

    let empty = PersistentEngine::in_memory().unwrap().get_pace_trend("Run");
    assert_eq!(empty.glyph, None);
}

/// One snapshot is no move, and an empty history is no move either.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pace_trend_with_nothing_to_compare_carries_no_move() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot("Run", 3.5, None, None, 1_700_000_000, SYNC_PACE_WINDOW_DAYS);

    let trend = engine.get_pace_trend("Run");
    assert_eq!(trend.gain_percent, None);
    assert_eq!(trend.delta_seconds, None);

    let empty = PersistentEngine::in_memory().unwrap().get_pace_trend("Run");
    assert_eq!(empty.gain_percent, None);
    assert_eq!(empty.delta_seconds, None);
}

/// The pace trend stands on its snapshots the same way.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pace_trend_reports_the_snapshots_behind_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot("Run", 3.0, None, None, 1_700_000_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot("Run", 3.2, None, None, 1_700_100_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot("Run", 3.5, None, None, 1_700_200_000, SYNC_PACE_WINDOW_DAYS);

    assert_eq!(engine.get_pace_trend("Run").sample_count, 3);
    assert_eq!(
        engine.get_pace_trend("Pogo").sample_count,
        0,
        "a sport with no history stands on nothing"
    );
}

// The pace trend was keyed on `Run` alone, so a snapshot saved for a trail
// run was invisible to the running trend.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn pace_trend_reads_every_sport_in_the_family() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.save_pace_snapshot(
        "TrailRun",
        3.0,
        None,
        None,
        1_700_000_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    engine.save_pace_snapshot("Run", 3.5, None, None, 1_700_100_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot(
        "Swim",
        1.2,
        None,
        None,
        1_700_200_000,
        SYNC_PACE_WINDOW_DAYS,
    );

    let trend = engine.get_pace_trend("Run");
    assert_eq!(trend.latest_pace, Some(3.5));
    assert_eq!(trend.previous_pace, Some(3.0));
    assert_eq!(engine.get_pace_trend("Swim").latest_pace, Some(1.2));
    assert!(engine.get_pace_trend("Pogo").latest_pace.is_none());
}

/// Scenario: the read behind the sport filter hits a broken table.
///
/// Expected behaviour: the fallible reader says so, because "no sports"
/// and "the read failed" are the same empty list to everything above it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_sport_type_read_is_reported() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(
        engine.try_available_sport_types().unwrap(),
        Vec::<String>::new()
    );

    engine
        .db
        .execute_batch("DROP TABLE activity_metrics")
        .unwrap();

    assert!(engine.try_available_sport_types().is_err());
    assert!(engine.get_available_sport_types().is_empty());
}

/// Scenario: a detail screen and the activity list read the route
/// highlights through the pooled reader, from the committed rows.
///
/// Expected behaviour: an id in no group is left out, and the quickest
/// real attempt holds the record.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn pooled_route_highlights_leave_out_the_unknown_id_and_name_the_record() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_activity_metrics(vec![
            ride("a1", 1_700_000_000, 3_600),
            ride("a2", 1_700_086_400, 3_500),
            ride("a3", 1_700_172_800, 3_700),
        ])
        .unwrap();
    seed_group(&engine, "g1", &["a1", "a2", "a3"]);
    engine.load_groups().unwrap();
    engine.load_activity_matches().unwrap();

    let ids = vec!["a1".to_string(), "a2".to_string(), "unknown".to_string()];
    let highlights = super::pooled::route_highlights(&engine.db, &ids);

    assert_eq!(highlights.len(), 2, "the id in no group is left out");
    assert!(
        highlights.iter().any(|h| h.is_pr),
        "a2 is the quickest of the three, so one of them is a record"
    );
}

/// A group with two forward rides, two reverse rides and a quick partial
/// overlap, which is a shortcut and not an attempt at the route.
fn engine_with_a_partial_shortcut() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_activity_metrics(vec![
            ride("fwd1", 1_700_000_000, 600),
            ride("fwd2", 1_700_086_400, 620),
            ride("rev1", 1_700_172_800, 650),
            ride("rev2", 1_700_259_200, 700),
            ride("cut", 1_700_345_600, 500),
            ride("cut2", 1_700_432_000, 510),
        ])
        .unwrap();
    seed_group(
        &engine,
        "g1",
        &["fwd1", "fwd2", "rev1", "rev2", "cut", "cut2"],
    );
    for (id, direction, pct) in [
        ("rev1", "reverse", 0.95),
        ("rev2", "reverse", 0.95),
        ("cut", "partial", 0.6),
        ("cut2", "partial", 0.6),
    ] {
        engine
            .db
            .execute(
                "UPDATE activity_matches SET direction = ?1, match_percentage = ?2
                 WHERE route_id = 'g1' AND activity_id = ?3",
                rusqlite::params![direction, pct, id],
            )
            .unwrap();
    }
    engine.load_groups().unwrap();
    engine.load_activity_matches().unwrap();
    engine
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_partial_match_takes_no_highlight_and_is_nobody_s_rival() {
    let engine = engine_with_a_partial_shortcut();
    let ids: Vec<String> = ["fwd1", "fwd2", "rev1", "rev2", "cut", "cut2"]
        .iter()
        .map(|s| s.to_string())
        .collect();

    let highlights = super::pooled::route_highlights(&engine.db, &ids);

    assert!(
        highlights.iter().all(|h| h.activity_id != "cut"),
        "a partial match has no highlight"
    );
    let rev1 = highlights.iter().find(|h| h.activity_id == "rev1").unwrap();
    assert!(
        rev1.is_pr,
        "the quickest real reverse attempt is the record"
    );
    assert_eq!(rev1.time_delta_seconds, Some(0));
}

#[test]
fn a_partial_current_activity_has_no_rank_count_or_percentile() {
    let engine = engine_with_a_partial_shortcut();

    let result = engine.get_route_performances("g1", Some("cut"), None);

    assert_eq!(result.current_rank, None);
    assert_eq!(result.attempt_count, 0);
    assert_eq!(result.percentile_rank, None);
}

#[test]
fn test_route_highlights_excluded_attempt_cannot_hold_record() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_activity_metrics(vec![
            ride("a1", 1_700_000_000, 340),
            ride("a2", 1_700_086_400, 300),
            ride("a3", 1_700_172_800, 320),
        ])
        .unwrap();
    seed_group(&engine, "g1", &["a1", "a2", "a3"]);
    engine.load_groups().unwrap();
    engine.load_activity_matches().unwrap();
    let ids = vec!["a2".to_string(), "a3".to_string()];

    engine.exclude_activity_from_route("g1", "a2").unwrap();
    let highlights = super::pooled::route_highlights(&engine.db, &ids);
    assert!(highlights.iter().all(|h| h.activity_id != "a2"));
    assert!(
        highlights
            .iter()
            .find(|h| h.activity_id == "a3")
            .unwrap()
            .is_pr
    );
    assert_eq!(
        engine
            .get_route_performances("g1", Some("a3"), None)
            .best
            .unwrap()
            .activity_id,
        "a3"
    );

    engine.include_activity_in_route("g1", "a2").unwrap();
    let restored = super::pooled::route_highlights(&engine.db, &ids);
    assert!(
        restored
            .iter()
            .find(|h| h.activity_id == "a2")
            .unwrap()
            .is_pr
    );
    assert!(
        !restored
            .iter()
            .find(|h| h.activity_id == "a3")
            .unwrap()
            .is_pr
    );
}

/// Scenario: a ride far shorter than the route's usual distance is faster
/// in absolute time than every attempt in the band.
///
/// Expected behaviour: it is no attempt at the record, so it carries no gap
/// and no PR, and every in-band attempt's gap is its time minus the
/// performance read's best for the direction.
#[test]
fn test_route_highlights_give_an_outside_band_attempt_no_gap() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut short = ride("short", 1_700_345_600, 3_000);
    short.distance = 20_000.0;
    engine
        .set_activity_metrics(vec![
            ride("a1", 1_700_000_000, 3_600),
            ride("a2", 1_700_086_400, 3_620),
            ride("a3", 1_700_172_800, 3_640),
            ride("a4", 1_700_259_200, 3_660),
            short,
        ])
        .unwrap();
    seed_group(&engine, "g1", &["a1", "a2", "a3", "a4", "short"]);
    engine.load_groups().unwrap();
    engine.load_activity_matches().unwrap();
    let ids: Vec<String> = ["a1", "a2", "a3", "a4", "short"]
        .iter()
        .map(|s| s.to_string())
        .collect();

    let highlights = super::pooled::route_highlights(&engine.db, &ids);

    let short = highlights
        .iter()
        .find(|h| h.activity_id == "short")
        .unwrap();
    assert_eq!(short.time_delta_seconds, None);
    assert!(!short.is_pr);
    assert_eq!(short.pr_improvement_seconds, None);
    for (id, moving_time) in [("a1", 3_600), ("a2", 3_620), ("a3", 3_640), ("a4", 3_660)] {
        let best = engine
            .get_route_performances("g1", Some(id), None)
            .current_direction_best
            .unwrap();
        let highlight = highlights.iter().find(|h| h.activity_id == id).unwrap();
        assert_eq!(
            highlight.time_delta_seconds,
            Some(moving_time - best.moving_time as i32),
            "{id}"
        );
    }
}

/// The highlights of the last attempt in a series of moving times, one a
/// day over the same distance.
fn last_highlight(times: &[u32]) -> crate::FfiActivityRouteHighlight {
    last_highlight_with(
        times,
        crate::notifications::preferences::Significance::default(),
    )
}

/// [`last_highlight`] with the athlete's significance choices stored.
fn last_highlight_with(
    times: &[u32],
    significance: crate::notifications::preferences::Significance,
) -> crate::FfiActivityRouteHighlight {
    let mut engine = PersistentEngine::in_memory().unwrap();
    crate::notifications::preferences::write(
        &engine.db,
        &crate::notifications::preferences::NotificationPreferences {
            options: crate::notifications::preferences::NotificationOptions {
                significance,
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .unwrap();
    let ids: Vec<String> = (0..times.len()).map(|n| format!("a{n}")).collect();
    engine
        .set_activity_metrics(
            ids.iter()
                .zip(times)
                .enumerate()
                .map(|(n, (id, t))| ride(id, 1_700_000_000 + n as i64 * 86_400, *t))
                .collect(),
        )
        .unwrap();
    let members: Vec<&str> = ids.iter().map(String::as_str).collect();
    seed_group(&engine, "g1", &members);
    engine.load_groups().unwrap();
    engine.load_activity_matches().unwrap();
    let last = ids.last().unwrap().clone();
    super::pooled::route_highlights(&engine.db, &[last])
        .pop()
        .unwrap()
}

/// Scenario: early attempts were slow and the recent ones are level. The
/// newest is quicker than the all-time average speed but no quicker than the
/// recent attempts.
///
/// Expected behaviour: the trend reads the median windows the route
/// insights read, so it is neutral.
#[test]
fn test_route_highlights_trend_is_the_median_window_verdict() {
    let highlight = last_highlight(&[1300, 1000, 1000, 1000, 1000, 1000]);
    assert_eq!(highlight.trend, 0);
    assert_eq!(highlight.trend_seconds, None);
}

/// Scenario: the three newest attempts are 40 s quicker than the three
/// before them.
///
/// Expected behaviour: the trend is faster, and its size is the change
/// between the two window medians, not the gap to the best attempt.
#[test]
fn test_route_highlights_trend_size_is_the_median_change() {
    let highlight = last_highlight(&[1000, 1000, 1000, 1000, 960, 960]);
    assert_eq!(highlight.trend, 1);
    assert_eq!(highlight.trend_seconds, Some(-40.0));
}

/// Scenario: the recent window beats the previous one, but this attempt is
/// the slowest of the recent ones (and, in the second series, slower than the
/// three attempts before it).
///
/// Expected behaviour: no gain over usual is stated, so nothing can claim
/// this attempt was faster than usual.
#[test]
fn test_route_highlights_usual_gap_is_withheld_for_a_slower_attempt() {
    for times in [
        [600, 600, 600, 560, 560, 610],
        [1200, 1150, 1000, 990, 1010, 1005],
    ] {
        let highlight = last_highlight(&times);
        assert_eq!(highlight.trend, 1, "{times:?}");
        assert_eq!(highlight.usual_gap_seconds, None, "{times:?}");
    }
}

/// Scenario: this attempt is 3 % quicker than the median of the three before
/// it, and in another series only 1 % quicker.
///
/// Expected behaviour: the gap is that median minus this time when it clears
/// the 2 % deadband, and absent when it does not.
#[test]
fn test_route_highlights_usual_gap_is_the_gain_over_the_previous_median() {
    let faster = last_highlight(&[1000, 1000, 1000, 1000, 1000, 970]);
    assert_eq!(faster.usual_gap_seconds, Some(30.0));
    let within_deadband = last_highlight(&[1000, 1000, 1000, 1000, 1000, 990]);
    assert_eq!(within_deadband.usual_gap_seconds, None);
}

#[test]
fn test_route_highlights_compares_efforts_within_one_sport() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut first_run = ride("run1", 1_700_086_400, 1500);
    first_run.sport_type = "Run".to_string();
    let mut second_run = ride("run2", 1_700_172_800, 1470);
    second_run.sport_type = "Run".to_string();
    engine
        .set_activity_metrics(vec![
            ride("ride", 1_700_000_000, 720),
            first_run,
            second_run,
        ])
        .unwrap();
    seed_group(&engine, "g1", &["ride", "run1", "run2"]);
    engine.load_groups().unwrap();
    engine.load_activity_matches().unwrap();
    let ids = vec!["run1".to_string(), "run2".to_string()];
    let highlights = super::pooled::route_highlights(&engine.db, &ids);
    assert!(
        !highlights
            .iter()
            .find(|h| h.activity_id == "run1")
            .unwrap()
            .is_pr
    );
    assert!(
        highlights
            .iter()
            .find(|h| h.activity_id == "run2")
            .unwrap()
            .is_pr
    );
    assert_eq!(
        highlights
            .iter()
            .find(|h| h.activity_id == "run2")
            .unwrap()
            .pr_improvement_seconds,
        Some(30)
    );
    assert_eq!(
        highlights
            .iter()
            .find(|h| h.activity_id == "run1")
            .unwrap()
            .time_delta_seconds,
        Some(30)
    );
}

/// Scenario: a loop is ridden forward, then run once forward and ridden
/// once in reverse. The run and the reverse ride are each the first in
/// their sport and direction.
///
/// Expected behaviour: none of the three reads as a record or carries a
/// gap against another sport's time.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_route_highlights_a_lone_first_outing_is_no_record_and_no_delta() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut run = ride("run", 1_700_086_400, 1500);
    run.sport_type = "Run".to_string();
    engine
        .set_activity_metrics(vec![
            ride("ride", 1_700_000_000, 720),
            run,
            ride("ride_rev", 1_700_172_800, 700),
        ])
        .unwrap();
    seed_group(&engine, "g1", &["ride", "run", "ride_rev"]);
    engine
        .db
        .execute(
            "UPDATE activity_matches SET direction = 'reverse' WHERE activity_id = 'ride_rev'",
            [],
        )
        .unwrap();
    engine.load_groups().unwrap();
    engine.load_activity_matches().unwrap();
    let ids = vec![
        "ride".to_string(),
        "run".to_string(),
        "ride_rev".to_string(),
    ];
    let highlights = super::pooled::route_highlights(&engine.db, &ids);
    for id in &ids {
        let h = highlights.iter().find(|h| &h.activity_id == id).unwrap();
        assert!(!h.is_pr, "{id} is alone in its sport and direction");
        assert_eq!(h.time_delta_seconds, Some(0), "{id}");
        assert_eq!(h.pr_improvement_seconds, None, "{id}");
    }
}

/// An activity in no group has no route to be measured against.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn pooled_route_highlights_are_empty_without_a_group() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_activity_metrics(vec![ride("a1", 1_700_000_000, 3_600)])
        .unwrap();

    let ids = vec!["a1".to_string()];
    assert!(super::pooled::route_highlights(&engine.db, &ids).is_empty());
}

/// The custom name an athlete gave a route is on the highlight, and it is
/// read from the same table either way.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn pooled_route_highlights_carry_the_custom_route_name() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_activity_metrics(vec![ride("a1", 1_700_000_000, 3_600)])
        .unwrap();
    seed_group(&engine, "g1", &["a1"]);
    engine
        .db
        .execute(
            "INSERT INTO route_names (route_id, custom_name) VALUES ('g1', 'The river loop')",
            [],
        )
        .unwrap();
    engine.load_groups().unwrap();
    engine.load_activity_matches().unwrap();

    let ids = vec!["a1".to_string()];
    let highlights = super::pooled::route_highlights(&engine.db, &ids);
    assert_eq!(highlights[0].route_name, "The river loop");
}

/// A ride of `moving_time` seconds over a fixed distance, so the speed
/// ordering is the time ordering reversed.
fn ride(id: &str, date: i64, moving_time: u32) -> ActivityMetrics {
    ActivityMetrics {
        activity_id: id.to_string(),
        name: id.to_string(),
        date,
        distance: 40_000.0,
        moving_time,
        elapsed_time: moving_time + 100,
        elevation_gain: 400.0,
        avg_hr: None,
        avg_power: None,
        sport_type: "Ride".to_string(),
        training_load: None,
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

/// One group holding `members`, each matched forward, as detection writes
/// it.
fn seed_group(engine: &PersistentEngine, group_id: &str, members: &[&str]) {
    let ids: Vec<String> = members.iter().map(|m| m.to_string()).collect();
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES (?1, ?2, ?3, 'Ride')",
            rusqlite::params![group_id, members[0], serde_json::to_string(&ids).unwrap()],
        )
        .unwrap();
    for m in members {
        engine
            .db
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
                 VALUES (?1, ?2, 0.95, 'same')",
                rusqlite::params![group_id, m],
            )
            .unwrap();
    }
}

/// Local wall-clock instant as `activity_metrics.date` holds it.
fn local(date: &str, time: &str) -> i64 {
    chrono::NaiveDateTime::parse_from_str(&format!("{date} {time}"), "%Y-%m-%d %H:%M:%S")
        .unwrap()
        .and_utc()
        .timestamp()
}

fn loaded(id: &str, at: i64, load: Option<f64>) -> ActivityMetrics {
    let mut m = metric(id, "Ride", None);
    m.date = at;
    m.training_load = load;
    m
}

/// Scenario: activities on one local day carry loads that are known,
/// missing or an explicit zero, and two sit either side of midnight.
///
/// Expected behaviour: each local date reports its own recorded total and
/// whether every activity on it carried a load.
#[test]
fn daily_activity_load_reports_total_and_completeness_per_local_date() {
    use crate::FfiDayLoadStatus::{Complete, Partial, Unavailable};
    let engine = engine_with(vec![
        loaded("a1", local("2026-03-10", "08:00:00"), Some(40.0)),
        loaded("a2", local("2026-03-10", "17:00:00"), Some(60.0)),
        loaded("b1", local("2026-03-11", "00:00:00"), Some(40.0)),
        loaded("b2", local("2026-03-11", "23:59:59"), None),
        loaded("c1", local("2026-03-12", "00:00:01"), None),
        loaded("d1", local("2026-03-13", "12:00:00"), Some(0.0)),
    ]);

    let days = super::pooled::daily_activity_loads(
        &engine.db,
        local("2026-03-10", "00:00:00"),
        local("2026-03-13", "23:59:59"),
    );

    let got: Vec<_> = days
        .iter()
        .map(|d| (d.date.as_str(), d.status, d.total, d.activity_count))
        .collect();
    assert_eq!(
        got,
        vec![
            ("2026-03-10", Complete, Some(100.0), 2),
            ("2026-03-11", Partial, Some(40.0), 2),
            ("2026-03-12", Unavailable, None, 1),
            ("2026-03-13", Complete, Some(0.0), 1),
        ]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_day_with_no_activities_is_rest() {
    use crate::FfiDayLoadStatus::Rest;
    let day = super::day_load("2026-03-14", &[]);
    assert_eq!((day.status, day.total, day.activity_count), (Rest, None, 0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn daily_activity_load_leaves_out_days_outside_the_window() {
    let engine = engine_with(vec![
        loaded("a", local("2026-03-09", "23:59:59"), Some(10.0)),
        loaded("b", local("2026-03-15", "00:00:00"), Some(10.0)),
    ]);
    let days = super::pooled::daily_activity_loads(
        &engine.db,
        local("2026-03-10", "00:00:00"),
        local("2026-03-14", "23:59:59"),
    );
    assert!(days.is_empty());
}

/// Scenario: the recent window is 3 % quicker than the one before, and the
/// newest attempt is 3.5 % quicker than the median of the three before it.
///
/// Expected behaviour: at the default 2 % both are faster. With the athlete's
/// threshold at 5 % the trend is steady and no gain over usual is stated, so
/// no push can say faster than usual and the route screen's trend agrees.
#[test]
fn test_route_highlights_read_the_athletes_faster_threshold() {
    use crate::notifications::preferences::Significance;
    let times = [1000, 1000, 1000, 1000, 970, 965];

    let default = last_highlight(&times);
    assert_eq!(default.trend, 1);
    assert_eq!(default.usual_gap_seconds, Some(35.0));

    let strict = last_highlight_with(
        &times,
        Significance {
            faster_percent: 5,
            ..Default::default()
        },
    );
    assert_eq!(strict.trend, 0);
    assert_eq!(strict.trend_seconds, None);
    assert_eq!(strict.usual_gap_seconds, None);
}
