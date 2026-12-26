use super::super::super::PersistentEngine;
use super::pooled::SYNC_PACE_WINDOW_DAYS;
use crate::ActivityMetrics;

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

fn lap(
    activity: &str,
    direction: &str,
    time: f64,
    metres: f64,
    coverage: f64,
) -> crate::SectionLap {
    crate::SectionLap {
        pace_text: None,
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
        is_recent_record: false,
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
    super::calendar_from(
        &crate::SectionPerformanceResult {
            records,
            best_forward_record: None,
            best_reverse_record: None,
            best_forward_is_pr: false,
            best_reverse_is_pr: false,
            forward_stats: None,
            reverse_stats: None,
            outing_copies: Vec::new(),
        },
        crate::persistence::sections::ranking::wall_now(),
    )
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

/// Scenario: a 1 km section run by eight activities, ten days apart, the
/// last of them lapping it three times, read as of the day after the last.
///
/// Expected behaviour: the claim reads one effort per activity, so the lapped
/// activity is one of eight, and its three laps one point.
#[test]
fn the_heart_rate_claim_reads_one_effort_per_activity() {
    const START: i64 = 1_700_000_000;
    let engine = engine_with(
        (0..8)
            .map(|i| ActivityMetrics {
                date: START + i as i64 * 10 * 86_400,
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
    for i in 0..8 {
        let id = format!("e{i}");
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?1, 'Run', 0, 0, 0, 0)",
                rusqlite::params![id],
            )
            .unwrap();
        let laps = if i == 7 { 3 } else { 1 };
        for lap in 0..laps {
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, lap_time, lap_pace,
                        avg_hr, coverage)
                     VALUES ('s1', ?1, 'same', ?2, ?2 + 10, 1000.0, 300.0, 1000.0 / 300.0,
                        ?3, 1.0)",
                    rusqlite::params![id, lap * 20, 150.0 + f64::from(i % 2)],
                )
                .unwrap();
        }
    }

    let today = START + 71 * 86_400;
    let trend =
        super::pooled::section_efficiency_claim(&engine.db, "s1", "Run", "Hill", 1000.0, today)
            .expect("eight activities make a claim");

    assert_eq!(trend.effort_count, 8);
    assert_eq!(trend.points.len(), 8);
    let comparison = trend.comparison.expect("the claim carries its blocks");
    assert_eq!((comparison.recent_count, comparison.baseline_count), (3, 5));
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
fn a_range_opening_mid_year_carries_the_earlier_part_of_that_year_in_its_running_total() {
    use crate::remote::protocol::FfiTotalsBucket::Month;
    let engine = engine_with(vec![
        on_day_as("a", "Ride", "2025-03-10", Some(50.0)),
        on_day_as("b", "Ride", "2025-09-10", Some(25.0)),
    ]);

    let totals = totals_of(&engine, "2025-07-01", "2025-12-31", Month);

    assert_eq!(totals.buckets[0].start_day, "2025-07-01");
    let counted: u32 = totals.buckets.iter().map(|b| b.total.count).sum();
    assert_eq!(counted, 1);
    let days = &totals.cumulative[0].days;
    assert_eq!(days.len(), 2);
    assert_eq!(days[0].figures.count, 1);
    assert_eq!(days[1].figures.count, 2);
    assert_eq!(days[1].figures.load, 75.0);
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
            ride("a0", 1_699_913_600, 360),
            ride("a1", 1_700_000_000, 340),
            ride("a2", 1_700_086_400, 300),
            ride("a3", 1_700_172_800, 320),
        ])
        .unwrap();
    seed_group(&engine, "g1", &["a0", "a1", "a2", "a3"]);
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
/// Expected behaviour: the trend reads the outing verdict the route
/// insights read, so it is neutral.
#[test]
fn test_route_highlights_trend_is_the_outing_verdict() {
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
    let highlight = last_highlight(&[1000, 1000, 1000, 960, 960, 960]);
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
        [600, 600, 600, 540, 540, 570],
        [1400, 1400, 1400, 990, 1000, 1015],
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
    let mut earlier_run = ride("run0", 1_700_043_200, 1600);
    earlier_run.sport_type = "Run".to_string();
    let mut first_run = ride("run1", 1_700_086_400, 1500);
    first_run.sport_type = "Run".to_string();
    let mut second_run = ride("run2", 1_700_172_800, 1470);
    second_run.sport_type = "Run".to_string();
    engine
        .set_activity_metrics(vec![
            ride("ride", 1_700_000_000, 720),
            earlier_run,
            first_run,
            second_run,
        ])
        .unwrap();
    seed_group(&engine, "g1", &["ride", "run0", "run1", "run2"]);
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

/// Scenario: the attempt detail reads its route comparison from the committed
/// rows, with three rides of the same route in one group.
///
/// Expected behaviour: the quickest counted ride is the record, and the
/// middle ride is judged against it and against the next best.
#[test]
fn a_route_comparison_names_the_record_and_the_rival() {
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

    let comparison = super::pooled::route_comparison(&engine.db, "a2", "g1").unwrap();

    assert!(comparison.counted);
    assert_eq!(comparison.attempts, 3);
    assert_eq!(comparison.moving_time, 3_500);
    assert_eq!(comparison.best_activity_id.as_deref(), Some("a2"));
    assert_eq!(comparison.rival_activity_id.as_deref(), Some("a1"));
    assert_eq!(comparison.rival_time, Some(3_600));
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

/// Scenario: nine attempts at 1000 s, then three at 1000, 960 and 965: the
/// recent three are 2.5 % quicker than the nine before, and the newest attempt
/// is 3.5 % quicker than the median of the three before it.
///
/// Expected behaviour: at the default 2 % both are faster. With the athlete's
/// threshold at 5 % the trend is steady and no gain over usual is stated, so
/// no push can say faster than usual and the route screen's trend agrees.
#[test]
fn test_route_highlights_read_the_athletes_faster_threshold() {
    use crate::notifications::preferences::Significance;
    let mut times = vec![1000; 10];
    times.extend([1000, 960, 965]);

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

#[test]
fn an_effort_beating_the_standing_record_is_a_record_and_an_equal_one_is_not() {
    use super::pooled::judge_encounter;

    let history = [("old-a", 100.0, false), ("old-b", 110.0, false)];
    let faster = judge_encounter(
        "now",
        95.0,
        true,
        false,
        &history,
        &crate::persistence::records::Outings::none(),
    );
    assert!(faster.is_pr);
    assert_eq!(faster.rank, Some(1));
    assert_eq!(faster.best_time, Some(100.0));

    let equal = judge_encounter(
        "now",
        100.0,
        true,
        false,
        &history,
        &crate::persistence::records::Outings::none(),
    );
    assert!(!equal.is_pr);
    assert_eq!(equal.rank, None);

    let slower = judge_encounter(
        "now",
        105.0,
        true,
        false,
        &history,
        &crate::persistence::records::Outings::none(),
    );
    assert!(!slower.is_pr);
    assert_eq!(slower.rank, Some(2));
}

#[test]
fn an_effort_with_no_history_in_its_sport_has_no_record_or_rank() {
    use super::pooled::judge_encounter;

    let alone = judge_encounter(
        "now",
        90.0,
        true,
        false,
        &[],
        &crate::persistence::records::Outings::none(),
    );
    assert!(!alone.is_pr);
    assert_eq!(alone.rank, None);
    assert_eq!(alone.best_time, None);
}

#[test]
fn the_activitys_own_laps_are_not_its_rivals() {
    use super::pooled::judge_encounter;

    let history = [
        ("now", 90.0, false),
        ("now", 120.0, false),
        ("old", 100.0, false),
    ];
    assert!(
        judge_encounter(
            "now",
            90.0,
            true,
            false,
            &history,
            &crate::persistence::records::Outings::none()
        )
        .is_pr
    );
    assert!(
        !judge_encounter(
            "now",
            120.0,
            true,
            false,
            &history,
            &crate::persistence::records::Outings::none()
        )
        .is_pr
    );
}

#[test]
fn estimated_laps_stand_only_where_nothing_was_timed_on_the_ground() {
    use super::pooled::judge_encounter;

    let timed = [("old", 100.0, false), ("est", 80.0, true)];
    assert_eq!(
        judge_encounter(
            "now",
            90.0,
            true,
            false,
            &timed,
            &crate::persistence::records::Outings::none()
        )
        .best_time,
        Some(100.0)
    );
    assert!(
        judge_encounter(
            "now",
            90.0,
            true,
            false,
            &timed,
            &crate::persistence::records::Outings::none()
        )
        .is_pr
    );
    assert!(
        !judge_encounter(
            "now",
            90.0,
            true,
            true,
            &timed,
            &crate::persistence::records::Outings::none()
        )
        .is_pr
    );

    let only_estimates = [("est", 80.0, true)];
    assert!(
        judge_encounter(
            "now",
            70.0,
            true,
            true,
            &only_estimates,
            &crate::persistence::records::Outings::none()
        )
        .is_pr
    );
}

#[test]
fn an_incomplete_traversal_holds_no_record() {
    use super::pooled::judge_encounter;

    let history = [("old", 100.0, false)];
    let partial = judge_encounter(
        "now",
        50.0,
        false,
        false,
        &history,
        &crate::persistence::records::Outings::none(),
    );
    assert!(!partial.is_pr);
    assert_eq!(partial.rank, None);
}

fn day_before(today: &str, days: i64) -> String {
    (chrono::NaiveDate::parse_from_str(today, "%Y-%m-%d").unwrap() - chrono::Duration::days(days))
        .to_string()
}

const INSIGHT_TODAY: &str = "2026-09-05";

/// Scenario: the only earlier eFTP reading is over a year old.
/// Expected behaviour: the Insights read has no baseline, so no step.
#[test]
fn an_insights_eftp_baseline_older_than_112_days_is_no_baseline() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            wellness_day(&day_before(INSIGHT_TODAY, 400), Some(200.0)),
            wellness_day(INSIGHT_TODAY, Some(260.0)),
        ])
        .unwrap();

    let shared = super::pooled::ftp_trend_to(&engine.db, INSIGHT_TODAY);
    let insights = super::pooled::ftp_trend_for_insights(&engine.db, INSIGHT_TODAY);

    assert_eq!(shared.previous_ftp, Some(200));
    assert_eq!(insights.latest_ftp, Some(260));
    assert_eq!(insights.previous_ftp, None);
    assert_eq!(insights.delta_watts, None);
}

/// Scenario: daily readings, flat for two months, then a rise ten days ago.
/// Expected behaviour: the step is dated the day the rise began, and its
/// baseline is the reading a month before the newest.
#[test]
fn an_insights_eftp_step_is_dated_the_day_it_cleared_the_threshold() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let days: Vec<_> = (0..=60)
        .rev()
        .map(|back| {
            let eftp = if back > 10 { 250.0 } else { 262.0 };
            wellness_day(&day_before(INSIGHT_TODAY, back), Some(eftp))
        })
        .collect();
    engine.upsert_wellness(&days).unwrap();

    let trend = super::pooled::ftp_trend_for_insights(&engine.db, INSIGHT_TODAY);

    assert_eq!(trend.previous_ftp, Some(250));
    assert_eq!(trend.delta_watts, Some(12));
    assert_eq!(
        trend.latest_date.map(|d| super::utc_day(d)),
        Some(day_before(INSIGHT_TODAY, 10)),
    );
}

/// Scenario: the step happened 29 days ago and every reading since is level.
/// Expected behaviour: the card has expired, so there is no baseline.
#[test]
fn an_insights_eftp_step_expires_after_28_days() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let days: Vec<_> = (0..=90)
        .rev()
        .map(|back| {
            let eftp = if back > 29 { 250.0 } else { 262.0 };
            wellness_day(&day_before(INSIGHT_TODAY, back), Some(eftp))
        })
        .collect();
    engine.upsert_wellness(&days).unwrap();

    let trend = super::pooled::ftp_trend_for_insights(&engine.db, INSIGHT_TODAY);

    assert_eq!(trend.previous_ftp, None);
}

/// Scenario: critical speed stepped 60 days ago, then weekly snapshots at the
/// same value.
/// Expected behaviour: the Insights read dates the step 60 days back, which is
/// past a card's life, so it carries no step. A step 10 days back is dated so.
#[test]
fn an_insights_pace_step_is_dated_by_the_snapshot_it_began_at() {
    let now = 1_800_000_000_i64;
    let day = 86_400;
    let weekly = |step_days_ago: i64| {
        let engine = PersistentEngine::in_memory().unwrap();
        for weeks_ago in (0..=12).rev() {
            let at = now - weeks_ago * 7 * day;
            let speed = if (now - at) / day > step_days_ago {
                3.2
            } else {
                3.5
            };
            engine.save_pace_snapshot("Run", speed, None, None, at, 42);
        }
        super::pooled::pace_trend_for_insights(&engine.db, "Run", now)
    };

    let old = weekly(60);
    assert_eq!(old.previous_pace, None);

    let fresh = weekly(10);
    assert_eq!(fresh.previous_pace, Some(3.2));
    assert_eq!(fresh.latest_date, Some((now - 7 * day) as f64));
}
