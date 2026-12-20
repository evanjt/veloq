//! Scenario: a calendar page draws a window of days with what was done on each,
//! what was planned, and each week's totals. It stitched four reads that cut a
//! day and a week in four places, and summed a week from rows on the page.
//!
//! Expected behaviour: one read answers a day for every day of the window in
//! order, each activity on its local day, each week's totals the sum of its
//! activities and the figures `insights.data` reads for the same week, a
//! planned event and the activity that answered it naming each other, and a
//! window past the cap refused.

use chrono::NaiveDate;

use super::pooled::{CalendarScreenError, calendar_screen_data};
use crate::persistence::PersistentEngine;
use crate::types::ActivityMetrics;
use crate::{
    FfiCalendarGrain, FfiCalendarScreen, FfiCalendarScreenAsk, FfiDayLoadStatus, FfiInsightsParams,
    FfiTimestampRange,
};

/// Midnight of a calendar day in the wall-clock timebase `activity_metrics` keeps.
fn day(date: &str) -> i64 {
    NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

fn at(date: &str, time: &str) -> i64 {
    let time = chrono::NaiveTime::parse_from_str(time, "%H:%M:%S").unwrap();
    day(date) + i64::from(chrono::Timelike::num_seconds_from_midnight(&time))
}

fn ride(id: &str, start: i64, moving_time: u32, load: f64) -> ActivityMetrics {
    ActivityMetrics {
        activity_id: id.into(),
        name: format!("Ride {id}"),
        date: start,
        distance: f64::from(moving_time) * 5.0,
        moving_time,
        elapsed_time: moving_time + 60,
        elevation_gain: 100.0,
        avg_hr: None,
        avg_power: None,
        sport_type: "Ride".into(),
        training_load: Some(load),
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

/// A Monday-first six-week window, 5 January to 15 February 2026.
const FIRST: &str = "2026-01-05";
const LAST: &str = "2026-02-15";
/// Tuesday 10 February, so the sixth week is still running.
fn now() -> f64 {
    at("2026-02-10", "12:00:00") as f64
}

fn library(extra: usize) -> PersistentEngine {
    seeded(PersistentEngine::in_memory().unwrap(), extra)
}

/// `engine` holding the rides, each in the census and as a synced body, so
/// every window reads as fully on the device.
fn seeded(mut engine: PersistentEngine, extra: usize) -> PersistentEngine {
    engine.sign_in_for_test("i1").unwrap();
    let mut rides = vec![
        // Last minutes of Wednesday, which stays on Wednesday.
        ride("late", at("2026-01-07", "23:30:00"), 3_600, 60.0),
        // The first minutes of Thursday.
        ride("early", at("2026-01-08", "00:10:00"), 1_800, 30.0),
        ride("w2", at("2026-01-14", "08:00:00"), 3_000, 50.0),
        ride("last-week", at("2026-02-03", "07:00:00"), 5_400, 90.0),
        ride("this-week", at("2026-02-09", "07:00:00"), 2_400, 40.0),
        // Before and after the window: in no day of it.
        ride("before", at("2026-01-04", "10:00:00"), 600, 10.0),
        ride("after", at("2026-02-16", "10:00:00"), 600, 10.0),
    ];
    for i in 0..extra {
        let date =
            NaiveDate::from_ymd_opt(2026, 1, 20).unwrap() + chrono::Duration::days((i % 5) as i64);
        rides.push(ride(
            &format!("x{i}"),
            at(&date.to_string(), "12:00:00") + i as i64,
            900,
            15.0,
        ));
    }
    let census: Vec<_> = rides
        .iter()
        .map(|ride| crate::net::types::ActivityCensusEntry {
            id: ride.activity_id.clone(),
            start_date_local: chrono::DateTime::from_timestamp(ride.date, 0)
                .map(|at| at.format("%Y-%m-%dT%H:%M:%S").to_string()),
            created: None,
            icu_sync_date: Some("v1".into()),
            has_latlng: false,
            has_series: false,
        })
        .collect();
    let bodies: Vec<_> = rides
        .iter()
        .map(|ride| (ride.activity_id.clone(), ride.date, "{}".to_string()))
        .collect();
    let ids: Vec<_> = rides.iter().map(|ride| ride.activity_id.clone()).collect();
    engine.record_activity_window("i1", "2025-01-01").unwrap();
    engine.record_activity_census("i1", &census).unwrap();
    engine.set_activity_metrics(rides.clone()).unwrap();
    engine
        .store_synced_activity_bodies("i1", &bodies, &ids, rides)
        .unwrap();
    engine
}

fn ask(oldest: &str, newest: &str, grain: FfiCalendarGrain) -> FfiCalendarScreenAsk {
    FfiCalendarScreenAsk {
        oldest: oldest.into(),
        newest: newest.into(),
        now_wall_seconds: now(),
        grain,
    }
}

fn read(engine: &PersistentEngine, ask: &FfiCalendarScreenAsk) -> FfiCalendarScreen {
    calendar_screen_data(&engine.db, ask).expect("calendar screen")
}

fn insights_params() -> FfiInsightsParams {
    let week = 7 * 86_400;
    let now = now() as i64;
    FfiInsightsParams {
        history_limit: 20,
        current_start: (now - week) as f64,
        current_end: now as f64,
        prev_start: (now - 2 * week) as f64,
        prev_end: (now - week) as f64,
        chronic_start: (now - 4 * week) as f64,
        today_start: (now - 86_400) as f64,
        include_sections: true,
        ranked_limit: 20,
        active_window_days: 180,
        efficiency_per_sport: 5,
        efficiency_min_hr_change_bpm: 1,
        efficiency_limit: 10,
        efficiency_min_efforts: 3,
        strength_month: FfiTimestampRange {
            start_ts: (now - 30 * 86_400) as f64,
            end_ts: now as f64,
        },
        strength_weeks: vec![FfiTimestampRange {
            start_ts: (now - week) as f64,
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

fn plan(engine: &mut PersistentEngine, events: &[serde_json::Value]) {
    let rows: Vec<(String, i64, String)> = events
        .iter()
        .map(|event| {
            let id = event["id"].to_string();
            let start = event["start_date_local"].as_str().unwrap();
            (id, day(&start[..10]), event.to_string())
        })
        .collect();
    engine
        .replace_calendar_events(day(FIRST), day(LAST) + 86_399, &rows)
        .unwrap();
}

fn workout(
    id: u32,
    date: &str,
    seconds: u32,
    load: u32,
    paired: Option<&str>,
) -> serde_json::Value {
    let mut event = serde_json::json!({
        "id": id, "name": format!("Session {id}"), "category": "WORKOUT",
        "start_date_local": format!("{date}T00:00:00"), "type": "Ride",
        "moving_time": seconds, "icu_training_load": load,
    });
    if let Some(activity) = paired {
        event["paired_activity_id"] = serde_json::json!(activity);
    }
    event
}

#[test]
fn a_six_week_window_answers_every_day_in_order_with_each_activity_on_its_local_day() {
    let engine = library(0);
    let screen = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));

    assert_eq!(screen.days.len(), 42);
    let dates: Vec<&str> = screen.days.iter().map(|d| d.date.as_str()).collect();
    assert_eq!(dates.first(), Some(&FIRST));
    assert_eq!(dates.last(), Some(&LAST));
    assert!(dates.windows(2).all(|pair| pair[0] < pair[1]));

    let ids = |date: &str| -> Vec<String> {
        screen
            .days
            .iter()
            .find(|d| d.date == date)
            .unwrap()
            .activities
            .iter()
            .map(|a| a.id.clone())
            .collect()
    };
    assert_eq!(ids("2026-01-07"), vec!["late"]);
    assert_eq!(ids("2026-01-08"), vec!["early"]);
    let late = &screen.days[2].activities[0];
    assert_eq!(late.start_date_local, "2026-01-07T23:30:00");
    assert_eq!(late.sport_type, "Ride");
    assert_eq!(late.family, "ride");
    assert_eq!(late.moving_time, 3_600.0);
    assert_eq!(late.training_load, Some(60.0));
    assert!(!late.has_track);
    assert_eq!(screen.days[2].load.total, Some(60.0));
    assert_eq!(screen.days[2].load.activity_count, 1);
    assert_eq!(screen.today, "2026-02-10");
    assert_eq!(screen.first_weekday, 1);
}

#[test]
fn a_weeks_totals_are_its_activities_and_the_figures_insights_reads_for_that_week() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let engine = seeded(
        PersistentEngine::new(dir.path().join("calendar.db").to_str().unwrap()).unwrap(),
        0,
    );
    let screen = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));

    assert_eq!(screen.weeks.len(), 6);
    assert_eq!(screen.weeks[0].start, "2026-01-05");
    assert_eq!(screen.weeks[0].end, "2026-01-11");
    for week in &screen.weeks {
        let from = week.start.as_str();
        let to = week.end.as_str();
        let in_week: Vec<_> = screen
            .days
            .iter()
            .filter(|d| from <= d.date.as_str() && d.date.as_str() <= to)
            .flat_map(|d| d.activities.iter())
            .collect();
        let stats = &week.comparison.current_stats;
        assert_eq!(stats.count as usize, in_week.len(), "{from}");
        assert_eq!(
            stats.total_duration,
            in_week.iter().map(|a| a.moving_time).sum::<f64>()
        );
        assert_eq!(
            stats.total_distance,
            in_week.iter().map(|a| a.distance).sum::<f64>()
        );
        assert_eq!(
            stats.total_tss,
            in_week.iter().filter_map(|a| a.training_load).sum::<f64>()
        );
    }
    assert_eq!(screen.weeks[0].comparison.current_stats.count, 2);

    crate::persistence::read_pool::bind(&engine.db_path);
    let insights = crate::persistence::read_pool::with_read_conn(|conn| {
        let params = crate::objects::fitness::with_week_bounds(insights_params());
        crate::persistence::screens::pooled::insights_data(conn, &params)
    })
    .expect("insights");
    crate::persistence::read_pool::close();
    let last = &screen.weeks[4];
    let this = &screen.weeks[5];
    let insight_last = &insights.weekly_totals[insights.weekly_totals.len() - 2];
    let insight_this = insights.weekly_totals.last().unwrap();
    assert_eq!(insight_last.start, day(&last.start) as f64);
    assert_eq!(
        last.comparison.current_stats.total_tss,
        insight_last.stats.total_tss
    );
    assert_eq!(
        last.comparison.current_stats.count,
        insight_last.stats.count
    );
    assert!(!last.partial);
    assert_eq!(insight_this.start, day(&this.start) as f64);
    assert_eq!(
        this.comparison.current_stats.total_tss,
        insight_this.stats.total_tss
    );
    assert!(this.partial);
}

#[test]
fn the_weeks_grain_keeps_planned_events_without_their_steps() {
    let mut engine = library(0);
    let mut event = workout(7010, "2026-01-14", 3_600, 55, None);
    event["description"] = serde_json::json!("- 10m 60%\n- 20m 90%");
    event["icu_ctl"] = serde_json::json!(48.5);
    plan(&mut engine, &[event]);
    let days = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));
    let weeks = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Weeks));
    let on = |screen: &FfiCalendarScreen| {
        screen
            .days
            .iter()
            .find(|d| d.date == "2026-01-14")
            .unwrap()
            .events
            .clone()
    };
    let (full, kept) = (on(&days), on(&weeks));
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].id, 7010.0);
    assert_eq!(kept[0].fitness, Some(48.5));
    assert_eq!(full[0].fitness, Some(48.5));
    assert_eq!(kept[0].training_load, Some(55.0));
    assert!(kept[0].description.is_none() && kept[0].lines.is_empty() && kept[0].bar.is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removed_intervals_source_leaves_the_calendar_page_no_planned_event() {
    let mut engine = library(0);
    plan(&mut engine, &[workout(7010, "2026-01-14", 3_600, 55, None)]);
    let before = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));
    assert_eq!(before.days.iter().map(|d| d.events.len()).sum::<usize>(), 1);
    assert!(before.planned_window.is_some());

    crate::persistence::library_sources::remove_source(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        200,
    )
    .unwrap();
    let after = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));

    assert!(after.days.iter().all(|d| d.events.is_empty()));
    assert!(after.weeks.iter().all(|w| w.planned_duration == 0.0));
    assert!(after.planned_window.is_none());
}

#[test]
fn a_planned_workout_and_the_activity_that_answered_it_name_each_other() {
    let mut engine = library(0);
    plan(
        &mut engine,
        &[
            workout(7001, "2026-01-14", 3_600, 55, Some("w2")),
            workout(7002, "2026-01-15", 1_800, 25, None),
            workout(7003, "2026-02-12", 7_200, 100, None),
        ],
    );
    let screen = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));

    let on = |date: &str| screen.days.iter().find(|d| d.date == date).unwrap();
    let paired = &on("2026-01-14");
    assert_eq!(paired.events.len(), 1);
    assert_eq!(paired.events[0].paired_activity_id.as_deref(), Some("w2"));
    assert_eq!(paired.activities[0].id, "w2");
    assert_eq!(paired.activities[0].planned_event_id, Some(7001.0));
    assert_eq!(on("2026-01-15").events[0].id, 7002.0);
    assert!(on("2026-01-14").activities.iter().all(|a| a.id != "late"));
    assert_eq!(on("2026-01-07").activities[0].planned_event_id, None);

    let week = &screen.weeks[1];
    assert_eq!(week.start, "2026-01-12");
    assert_eq!(week.planned_duration, 5_400.0);
    assert_eq!(week.planned_load, 80.0);
    assert_eq!(screen.weeks[5].planned_duration, 7_200.0);
    assert_eq!(screen.planned_window.as_ref().unwrap().oldest, "2026-01-14");
    assert_eq!(screen.planned_window.as_ref().unwrap().newest, "2026-02-12");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_with_no_intervals_source_has_no_plan_source() {
    let engine = PersistentEngine::in_memory().unwrap();
    let screen = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));
    assert!(!screen.plan_source);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_signed_in_library_serves_its_plan() {
    let engine = library(0);
    let screen = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));
    assert!(screen.plan_source);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_day_with_no_activity_and_no_event_is_present_and_empty() {
    let engine = library(0);
    let screen = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));
    let quiet = screen.days.iter().find(|d| d.date == "2026-01-06").unwrap();
    assert!(quiet.activities.is_empty());
    assert!(quiet.events.is_empty());
    assert_eq!(quiet.load.status, FfiDayLoadStatus::Rest);
    assert_eq!(quiet.load.activity_count, 0);
    assert_eq!(quiet.load.total, None);
    assert!(screen.planned_window.is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_weeks_grain_over_a_year_answers_fifty_three_weeks_and_no_activity_rows() {
    let engine = library(0);
    let screen = read(
        &engine,
        &ask("2026-01-01", "2026-12-31", FfiCalendarGrain::Weeks),
    );
    assert_eq!(screen.days.len(), 365);
    assert_eq!(screen.weeks.len(), 53);
    assert_eq!(screen.weeks[0].start, "2025-12-29");
    assert!(screen.days.iter().all(|d| d.activities.is_empty()));
    assert!(
        screen
            .days
            .iter()
            .flat_map(|d| &d.events)
            .all(|e| e.lines.is_empty() && e.bar.is_empty() && e.description.is_none())
    );
    let jan7 = screen.days.iter().find(|d| d.date == "2026-01-07").unwrap();
    assert_eq!(jan7.load.activity_count, 1);
    assert_eq!(jan7.load.total, Some(60.0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_past_four_hundred_days_or_backwards_is_refused() {
    let engine = library(0);
    let refused = |oldest: &str, newest: &str| {
        matches!(
            calendar_screen_data(&engine.db, &ask(oldest, newest, FfiCalendarGrain::Weeks)),
            Err(CalendarScreenError::BadWindow(_))
        )
    };
    assert!(!refused("2026-01-01", "2027-02-04"), "400 days");
    assert!(refused("2026-01-01", "2027-02-05"), "401 days");
    assert!(refused("2026-02-01", "2026-01-31"));
    assert!(refused("not a day", "2026-01-31"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_running_week_is_compared_with_the_same_part_of_the_week_before() {
    let engine = library(0);
    let screen = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));
    let this = &screen.weeks[5];
    assert!(this.partial);
    // Tuesday noon against last Tuesday noon: the 3 February ride is in it.
    assert_eq!(this.comparison.previous_stats.count, 1);
    assert!(this.comparison.count.is_some());
    // A week that has not begun is compared with nothing.
    let future = calendar_screen_data(
        &engine.db,
        &FfiCalendarScreenAsk {
            now_wall_seconds: at("2026-01-05", "12:00:00") as f64,
            ..ask(FIRST, LAST, FfiCalendarGrain::Days)
        },
    )
    .unwrap();
    let later = &future.weeks[3];
    assert!(later.partial);
    assert_eq!(later.comparison.current_stats.count, 0);
    assert!(later.comparison.count.is_none());
    assert!(later.comparison.load.is_none());
}

/// Statements the read issues for a window of six weeks, whatever the library
/// holds. Counts statements, not time, so it holds on every machine.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_read_issues_the_same_statements_for_a_larger_library() {
    use crate::poison::Recover;
    use std::sync::Mutex;
    static STATEMENTS: Mutex<usize> = Mutex::new(0);
    fn count(_sql: &str) {
        *STATEMENTS.lock_recover() += 1;
    }
    let _serial = crate::test_globals::serial_global_state();
    let statements = |extra: usize| {
        let mut engine = library(extra);
        *STATEMENTS.lock_recover() = 0;
        crate::test_trace::trace_statements!(engine.db, count);
        let screen = read(&engine, &ask(FIRST, LAST, FfiCalendarGrain::Days));
        crate::test_trace::untrace(&mut engine.db);
        assert_eq!(screen.days.len(), 42);
        *STATEMENTS.lock_recover()
    };
    let small = statements(10);
    let large = statements(300);
    assert_eq!(small, large);
    assert!(small <= 90, "{small} statements for six weeks");
}
