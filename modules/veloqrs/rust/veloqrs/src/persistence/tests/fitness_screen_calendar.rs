//! Scenario: the fitness tab paints a year of calendar days, two calendar
//! years of monthly totals, the year and month to date against the same spans
//! of last year, and the weekly card's every range. They came from a training
//! read of their own beside the fitness read, so the one screen made two
//! screen reads on mount and two on each `activities` event.
//!
//! Expected behaviour: the fitness read answers every part over the windows
//! the screen names, each the same answer the part's own query gives over the
//! same rows, and a read that fails says so rather than answering an empty
//! year.

use chrono::NaiveDate;

use super::pooled::fitness_screen_data;
use super::season_windows;
use crate::persistence::PersistentEngine;
use crate::persistence::fitness::derivations::pooled::{
    activity_heatmap, monthly_stats, period_stats,
};
use crate::types::ActivityMetrics;
use crate::{FfiFitnessScreenWindows, FfiTimestampRange};

/// The fitness screen's read over `windows`, asked for no range span, since
/// the calendar parts follow the windows alone.
fn read(
    conn: &rusqlite::Connection,
    windows: &FfiFitnessScreenWindows,
) -> rusqlite::Result<crate::FfiFitnessScreenData> {
    fitness_screen_data(conn, "2026-03-03", &[], windows)
}

/// Midnight of a calendar day in the wall-clock timebase `activity_metrics`
/// keeps, where the date part is the athlete's own day.
fn day(date: &str) -> i64 {
    NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

/// The first instant of `first` through the last of `last`.
fn days(first: &str, last: &str) -> FfiTimestampRange {
    FfiTimestampRange {
        start_ts: day(first) as f64,
        end_ts: (day(last) + 86_399) as f64,
    }
}

fn activity(id: &str, date: &str, sport: &str, moving_time: u32) -> ActivityMetrics {
    ActivityMetrics {
        activity_id: id.into(),
        name: id.into(),
        // Mid-morning, so no window edge is met by accident.
        date: day(date) + 9 * 3_600,
        distance: 10_000.0,
        moving_time,
        elapsed_time: moving_time + 60,
        elevation_gain: 100.0,
        avg_hr: Some(140),
        avg_power: None,
        sport_type: sport.into(),
        training_load: Some(50.0),
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

/// Today is Tuesday 3 March 2026.
fn windows() -> FfiFitnessScreenWindows {
    FfiFitnessScreenWindows {
        heatmap_first_day: "2025-03-09".into(),
        heatmap_last_day: "2026-03-03".into(),
        months: days("2025-01-01", "2026-03-03"),
        now_wall_seconds: (day("2026-03-03") + 12 * 3_600) as f64,
    }
}

fn library() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    // A window held back past the heatmap's cap, so the calendar draws the cap.
    engine.sign_in_for_test("i1").unwrap();
    engine.record_activity_window("i1", "2024-01-01").unwrap();
    engine
        .set_activity_metrics(vec![
            // Before every window.
            activity("old", "2024-12-31", "Ride", 3_600),
            // Last year to date, and in the monthly rows, before the heatmap.
            activity("jan", "2025-01-10", "Ride", 1_800),
            activity("jun", "2025-06-01", "Run", 2_400),
            activity("new-year", "2026-01-05", "Ride", 3_600),
            // Two on one day, which the heatmap counts as one cell of two.
            activity("ride", "2026-03-02", "Ride", 5_400),
            activity("run", "2026-03-02", "Run", 1_200),
            // After today, so after every window.
            activity("tomorrow", "2026-03-04", "Ride", 3_600),
        ])
        .unwrap();
    engine
}

/// The year and the month to date, each with the same span of last year.
fn season_totals(data: &crate::FfiFitnessScreenData) -> [&crate::FfiPeriodStats; 4] {
    let month = data.season_months.last().expect("the month to date");
    [
        &data.season_year.current_stats,
        &data.season_year.previous_stats,
        &month.current_stats,
        &month.previous_stats,
    ]
}

/// The wall-clock second at `time` ("HH:MM:SS") on a calendar day.
fn wall_at(date: &str, time: &str) -> i64 {
    let time = chrono::NaiveTime::parse_from_str(time, "%H:%M:%S").unwrap();
    day(date) + i64::from(chrono::Timelike::num_seconds_from_midnight(&time))
}

/// The four season windows as `(first day, last day)` pairs, the last day
/// inclusive to its final second.
fn season_days(now: i64) -> [(String, String); 4] {
    let w = season_windows(now);
    let date = |ts: i64| {
        chrono::DateTime::from_timestamp(ts, 0)
            .unwrap()
            .format("%Y-%m-%d %H:%M:%S")
            .to_string()
    };
    [
        w.year_current,
        w.year_previous,
        w.month_current,
        w.month_previous,
    ]
    .map(|(start, end)| (date(start), date(end)))
}

/// Scenario: the season card sets the year and the month to date against the
/// same elapsed span of last year, from the wall-clock instant the screen
/// names, as the weekly card does.
///
/// Expected behaviour: each current window runs from its first day's midnight
/// to the instant, and each previous window runs as many seconds from its own
/// start, so an activity at 15:00 last year is outside a window read at 09:00.
#[test]
fn the_season_windows_run_to_the_second_the_screen_names() {
    assert_eq!(
        season_days(wall_at("2026-11-19", "09:00:00")),
        [
            ("2026-01-01 00:00:00".into(), "2026-11-19 09:00:00".into()),
            ("2025-01-01 00:00:00".into(), "2025-11-19 09:00:00".into()),
            ("2026-11-01 00:00:00".into(), "2026-11-19 09:00:00".into()),
            ("2025-11-01 00:00:00".into(), "2025-11-19 09:00:00".into()),
        ]
    );
    let [_, year_previous, _, month_previous] = season_days(wall_at("2026-11-03", "09:00:00"));
    assert_eq!(year_previous.1, "2025-11-03 09:00:00");
    assert_eq!(month_previous.1, "2025-11-03 09:00:00");
}

/// Expected behaviour: the previous month never runs past its own length, so
/// 29 February is set against all of February the year before.
#[test]
fn the_previous_month_is_capped_at_its_length() {
    let [_, _, _, month_previous] = season_days(wall_at("2024-02-29", "12:00:00"));
    assert_eq!(month_previous.1, "2023-02-28 23:59:59");
}

/// Expected behaviour: the previous year is counted in seconds from its own
/// first day, so after a leap year 1 March reaches 29 February and not
/// 1 March, and 31 December stops at the previous year's last day.
#[test]
fn the_previous_year_runs_the_same_number_of_days_and_stops_at_its_end() {
    let [_, year_previous, _, _] = season_days(wall_at("2025-03-01", "12:00:00"));
    assert_eq!(year_previous.1, "2024-02-29 12:00:00");
    let [_, year_previous, _, _] = season_days(wall_at("2024-12-31", "12:00:00"));
    assert_eq!(year_previous.1, "2023-12-31 23:59:59");
}

#[test]
fn every_part_is_read_over_the_window_the_screen_names() {
    let engine = library();
    let data = read(&engine.db, &windows()).unwrap();

    assert_eq!(
        data.heatmap
            .iter()
            .map(|d| (d.date.as_str(), d.activity_count))
            .collect::<Vec<_>>(),
        vec![("2025-06-01", 1), ("2026-01-05", 1), ("2026-03-02", 2)],
        "the heatmap starts at its first drawn day and ends today"
    );
    assert_eq!(
        data.months
            .iter()
            .map(|m| (m.year, m.month, m.stats.count))
            .collect::<Vec<_>>(),
        vec![(2025, 1, 1), (2025, 6, 1), (2026, 1, 1), (2026, 3, 2)],
        "two calendar years to today, oldest first"
    );
    let [year_current, year_previous, month_current, month_previous] = season_totals(&data);
    assert_eq!(year_current.count, 3);
    assert_eq!(year_current.total_duration, 10_200.0);
    assert_eq!(year_previous.count, 1);
    assert_eq!(year_previous.total_duration, 1_800.0);
    assert_eq!(month_current.count, 2);
    assert_eq!(month_current.total_tss, 100.0);
    assert_eq!(month_previous.count, 0);
    assert_eq!(month_previous.total_distance, 0.0);
}

#[test]
fn each_part_answers_what_its_own_query_answers() {
    let engine = library();
    let w = windows();
    let data = read(&engine.db, &w).unwrap();
    let span = |r: &FfiTimestampRange| (r.start_ts as i64, r.end_ts as i64);

    assert_eq!(
        format!("{:?}", data.heatmap),
        format!(
            "{:?}",
            activity_heatmap(&engine.db, &w.heatmap_first_day, &w.heatmap_last_day).unwrap()
        )
    );
    let (start, end) = span(&w.months);
    assert_eq!(
        format!("{:?}", data.months),
        format!("{:?}", monthly_stats(&engine.db, start, end).unwrap())
    );
    let season = season_windows(w.now_wall_seconds as i64);
    for (got, (start, end)) in season_totals(&data).into_iter().zip([
        season.year_current,
        season.year_previous,
        season.month_current,
        season.month_previous,
    ]) {
        assert_eq!(
            format!("{got:?}"),
            format!("{:?}", period_stats(&engine.db, start, end))
        );
    }
}

#[test]
fn a_window_includes_an_activity_on_its_last_second_and_leaves_out_the_next() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let now = windows().now_wall_seconds as i64;
    let mut last = activity("edge", "2026-03-03", "Ride", 600);
    last.date = now;
    let mut later = activity("later", "2026-03-03", "Ride", 600);
    later.date = now + 1;
    let mut last_year_later = activity("last-year-later", "2025-03-03", "Ride", 600);
    last_year_later.date = day("2025-03-03") + 15 * 3_600;
    engine
        .set_activity_metrics(vec![last, later, last_year_later])
        .unwrap();

    let data = read(&engine.db, &windows()).unwrap();
    let [year_current, _, month_current, _] = season_totals(&data);
    assert_eq!(year_current.count, 1);
    assert_eq!(month_current.count, 1);
    assert_eq!(data.season_year.previous_stats.count, 0);
}

#[test]
fn a_read_that_fails_is_an_error_rather_than_an_empty_year() {
    for table in ["activity_metrics", "activity_heatmap"] {
        let engine = library();
        engine
            .db
            .execute_batch(&format!("DROP TABLE {table}"))
            .unwrap();

        assert!(
            read(&engine.db, &windows()).is_err(),
            "with {table} unreadable the screen would draw a year of nothing"
        );
    }
}

/// The windows with the clock at `hour` on `date`.
fn windows_at(date: &str, hour: i64) -> FfiFitnessScreenWindows {
    FfiFitnessScreenWindows {
        now_wall_seconds: (day(date) + hour * 3_600) as f64,
        ..windows()
    }
}

fn span(r: &FfiTimestampRange) -> (i64, i64) {
    (r.start_ts as i64, r.end_ts as i64)
}

#[test]
fn a_previous_window_never_runs_into_the_current_one() {
    let engine = PersistentEngine::in_memory().unwrap();
    // 31 March is further into its month than February ever runs.
    let data = read(&engine.db, &windows_at("2026-03-31", 10)).unwrap();

    assert_eq!(
        span(&data.comparisons.month.previous),
        (day("2026-02-01"), day("2026-03-01") - 1),
        "February whole, ending the second before March starts"
    );
}

// The calendar's span. Today is Sunday 18 October 2026, the screen's 52-week
// cap opens on Monday 20 October 2025, and a first sync holds the 90 days
// back to Monday 20 July 2026.

const SPAN_TODAY: &str = "2026-10-18";
const ATHLETE: &str = "i77";

fn span_windows() -> FfiFitnessScreenWindows {
    FfiFitnessScreenWindows {
        heatmap_first_day: "2025-10-20".into(),
        heatmap_last_day: SPAN_TODAY.into(),
        ..windows()
    }
}

fn span_read(engine: &PersistentEngine) -> crate::FfiFitnessScreenData {
    fitness_screen_data(&engine.db, SPAN_TODAY, &[], &span_windows()).unwrap()
}

/// An engine signed in to the athlete, holding activities back to `oldest`.
fn signed_in(oldest: &str) -> PersistentEngine {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.sign_in_for_test(ATHLETE).unwrap();
    engine.record_activity_window(ATHLETE, oldest).unwrap();
    engine
}

fn census_row(id: String, date: NaiveDate) -> crate::net::types::ActivityCensusEntry {
    crate::net::types::ActivityCensusEntry {
        id,
        start_date_local: Some(format!("{date}T09:00:00")),
        created: None,
        icu_sync_date: Some("v1".into()),
        has_latlng: true,
        has_series: false,
    }
}

/// One census row each Monday from `first` to the week of today, none of
/// them downloaded.
fn weekly_census(engine: &mut PersistentEngine, first: &str) -> Vec<NaiveDate> {
    let today = NaiveDate::parse_from_str(SPAN_TODAY, "%Y-%m-%d").unwrap();
    let mut dates = Vec::new();
    let mut date = NaiveDate::parse_from_str(first, "%Y-%m-%d").unwrap();
    while date <= today {
        dates.push(date);
        date += chrono::Duration::days(7);
    }
    let rows: Vec<_> = dates
        .iter()
        .map(|d| census_row(format!("c{d}"), *d))
        .collect();
    engine.record_activity_census(ATHLETE, &rows).unwrap();
    dates
}

/// Download the census rows on `dates`, as a window sync stores a page.
fn download(engine: &mut PersistentEngine, dates: &[NaiveDate]) {
    let ts = |d: &NaiveDate| d.and_hms_opt(9, 0, 0).unwrap().and_utc().timestamp();
    let rows: Vec<_> = dates
        .iter()
        .map(|d| (format!("c{d}"), ts(d), "{}".to_string()))
        .collect();
    let ids: Vec<_> = dates.iter().map(|d| format!("c{d}")).collect();
    let metrics = dates
        .iter()
        .map(|d| ActivityMetrics {
            date: ts(d),
            ..activity(&format!("c{d}"), &d.to_string(), "Ride", 3_600)
        })
        .collect();
    engine
        .store_synced_activity_bodies(ATHLETE, &rows, &ids, metrics)
        .unwrap();
}

#[test]
fn older_rows_downloaded_are_drawn_and_not_owed() {
    let mut engine = signed_in("2026-07-20");
    let census = weekly_census(&mut engine, "2025-11-03");
    download(&mut engine, &census);

    let data = span_read(&engine);

    assert_eq!(
        data.calendar_first_day, "2025-11-03",
        "a downloaded row older than the window is drawn"
    );
    assert_eq!(data.calendar_older_owed, 0);
}

// A comparison against a period the device holds only part of. Today is
// Wednesday 4 March 2026 at 09:00, so last week runs from Monday 23 February
// to Wednesday 25 February at 09:00.

// The season card's year and months to date. Today is Tuesday 3 March 2026.

fn insert_row(engine: &PersistentEngine, id: &str, intervals_id: Option<&str>) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES (?1, 'Ride', 0, 0, 0, 0)",
            rusqlite::params![id],
        )
        .unwrap();
    if let Some(intervals_id) = intervals_id {
        crate::persistence::ride_sources::hold_for_test(&engine.db, id, intervals_id);
    }
}

fn uncounted(engine: &PersistentEngine) -> u32 {
    read(&engine.db, &windows()).unwrap().uncounted_imports
}

#[test]
fn imports_the_server_figures_leave_out_are_counted() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert_eq!(uncounted(&engine), 0, "an empty library");

    insert_row(&engine, "src-file-a", None);
    insert_row(&engine, "src-file-b", None);
    assert_eq!(uncounted(&engine), 2, "no ride holds a load from anyone");

    insert_row(&engine, "i100", Some("i100"));
    assert_eq!(
        uncounted(&engine),
        2,
        "a server ride leaves the imports as they were"
    );

    insert_row(&engine, "src-garmin-c", Some("i101"));
    assert_eq!(
        uncounted(&engine),
        2,
        "a linked original takes the server's figures"
    );

    insert_row(&engine, "local-d", None);
    crate::persistence::ride_uploads::open(
        &engine.db,
        &crate::persistence::ride_uploads::RideUpload::new(
            &crate::persistence::ride_uploads::UploadKey::new("local-d", "intervals", ""),
            "pending",
        ),
    )
    .unwrap();
    insert_row(&engine, "demo-e", None);
    assert_eq!(
        uncounted(&engine),
        2,
        "recordings and demo rows are not imports"
    );
}

#[test]
fn an_import_scored_on_the_phone_is_counted_as_held_by_fitness() {
    let engine = PersistentEngine::in_memory().unwrap();
    insert_row(&engine, "i100", Some("i100"));
    insert_row(&engine, "src-file-a", None);
    insert_row(&engine, "src-file-b", None);
    engine
        .db
        .execute(
            "INSERT INTO wellness_intervals (date, ctl, atl) VALUES ('2023-11-14', 50.0, 40.0)",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type,
                                           training_load)
             VALUES ('src-file-a', 'a', 1700000000, 0, 0, 0, 0, 'Ride', 60.0)",
            [],
        )
        .unwrap();
    crate::persistence::ride_parts::stamp(
        &engine.db,
        "src-file-a",
        crate::persistence::ride_parts::Part::Figures,
        crate::persistence::Origin::Veloq,
        0,
    )
    .unwrap();

    let data = read(&engine.db, &windows()).unwrap();

    assert_eq!(data.counted_imports, 1);
    assert_eq!(data.uncounted_imports, 1);
}
