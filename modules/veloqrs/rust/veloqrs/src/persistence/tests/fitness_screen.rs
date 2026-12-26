//! Scenario: the fitness tab plots the eFTP over three months with the rides
//! that moved it, and falls back on the last stored critical speed for running
//! and swimming. It asked for the trend once per card and borrowed the summary
//! card's bundle, week totals and all, once per sport for the speeds.
//!
//! Expected behaviour: one read answers all three, with the FTP comparison
//! shared with the summary card and three months of chart history.

use super::pooled::{FITNESS_FTP_LOOKBACK_DAYS, fitness_screen_data, load_trend};
use crate::persistence::PersistentEngine;
use crate::persistence::fitness::derivations::pooled::{SYNC_PACE_WINDOW_DAYS, ftp_trend_to};
use crate::persistence::fitness::sport_settings::record_file_thresholds;
use crate::persistence::library::sources::FfiSourceKind;
use crate::persistence::wellness::WellnessRow;

const TODAY: &str = "2026-09-05";
/// The spans the fitness picker offers, in days.
const SPANS: [u32; 5] = [7, 30, 90, 180, 365];

/// The calendar windows as the screen names them on `TODAY`, which the
/// trend, the speeds and the strip do not depend on.
fn windows() -> crate::FfiFitnessScreenWindows {
    let today = crate::FfiTimestampRange {
        start_ts: 1_788_566_400.0,
        end_ts: 1_788_652_799.0,
    };
    crate::FfiFitnessScreenWindows {
        heatmap_first_day: TODAY.into(),
        heatmap_last_day: TODAY.into(),
        months: today.clone(),
        now_wall_seconds: 1_788_609_600.0,
        families: Vec::new(),
    }
}

fn eftp_day(date: &str, eftp: f64) -> WellnessRow {
    WellnessRow {
        date: date.into(),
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
        raw: Some(
            serde_json::json!({ "id": date, "sportInfo": [{ "type": "Ride", "eftp": eftp }] })
                .to_string(),
        ),
    }
}

fn library() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            eftp_day("2026-06-01", 240.0),
            eftp_day("2026-07-20", 252.0),
            eftp_day(TODAY, 260.0),
        ])
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time,
              elevation_gain, sport_type) VALUES ('r1', 'Hill repeats', 1781000000, 0, 0, 0, 0, 'Ride')",
            [],
        )
        .unwrap();
    engine
        .set_eftp_change("r1", 1_781_000_000, 252.0, 12.0, "Hill repeats")
        .unwrap();
    engine.save_pace_snapshot("Run", 3.6, None, None, 1_780_000_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot("Run", 3.8, None, None, 1_782_000_000, SYNC_PACE_WINDOW_DAYS);
    engine.save_pace_snapshot(
        "Swim",
        1.2,
        None,
        None,
        1_782_000_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    engine
}

#[test]
fn test_fitness_screen_read_uses_shared_ftp_comparison_and_stored_speeds() {
    let engine = library();
    let conn = engine.cold_connection();

    let read = fitness_screen_data(conn, TODAY, &SPANS, &windows()).unwrap();

    assert_eq!(read.ftp_trend.latest_ftp, Some(260));
    assert_eq!(
        read.ftp_trend.previous_ftp,
        Some(252),
        "compared across the shared month"
    );
    assert_eq!(read.ftp_trend.delta_watts, Some(8));
    assert_eq!(read.ftp_trend.history.len(), 3);
    assert_eq!(
        read.ftp_trend
            .changes
            .iter()
            .map(|c| c.activity_id.as_str())
            .collect::<Vec<_>>(),
        vec!["r1"]
    );
    assert_eq!(
        read.ftp_trend.previous_ftp,
        ftp_trend_to(conn, TODAY).previous_ftp
    );
}

#[test]
fn test_fitness_screen_ftp_direction_matches_summary_with_older_gain() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .upsert_wellness(&[
            eftp_day("2026-06-07", 240.0),
            eftp_day("2026-07-27", 252.0),
            eftp_day("2026-08-06", 255.0),
            eftp_day(TODAY, 252.0),
        ])
        .unwrap();
    let conn = engine.cold_connection();

    assert_eq!(FITNESS_FTP_LOOKBACK_DAYS, 90);
    let fitness = fitness_screen_data(conn, TODAY, &SPANS, &windows())
        .unwrap()
        .ftp_trend;
    let summary = ftp_trend_to(conn, TODAY);
    assert_eq!(fitness.delta_watts, summary.delta_watts);
    assert_eq!(fitness.delta_watts, Some(-3));
    assert_eq!(fitness.history.len(), 4);
}

#[test]
fn the_fitness_screen_read_carries_the_fitness_and_fatigue_days_in_effect_today() {
    let engine = PersistentEngine::in_memory().unwrap();
    let defaults =
        fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();
    assert_eq!((defaults.fitness_days, defaults.fatigue_days), (42, 7));

    engine
        .set_setting(
            crate::persistence::settings_keys::FITNESS_MODEL_EVENTS,
            r#"[{"category":"FITNESS_DAYS","start_date_local":"2026-01-01T00:00:00","ctl_days":28,"atl_days":5},
                {"category":"FITNESS_DAYS","start_date_local":"2026-12-01T00:00:00","ctl_days":35,"atl_days":10}]"#,
        )
        .unwrap();

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();
    assert_eq!((read.fitness_days, read.fatigue_days), (28, 5));
}

const RECENT: i64 = 1_785_542_400;
const LONG_AGO: i64 = 1_704_067_200;

fn ride_with_ftp(engine: &PersistentEngine, id: &str, date: i64, sport: &str, ftp: Option<i64>) {
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time,
              elevation_gain, sport_type, ftp) VALUES (?1, 'Spin', ?2, 0, 0, 0, 0, ?3, ?4)",
            rusqlite::params![id, date, sport, ftp],
        )
        .unwrap();
}

#[test]
fn the_read_carries_the_set_cycling_ftp_and_running_lthr() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_sport_settings(
            r#"[{"types":["Ride"],"ftp":155},{"types":["Run"],"lthr":177},{"types":["Other"],"other":true}]"#,
        )
        .unwrap();
    ride_with_ftp(&engine, "a1", RECENT, "Ride", Some(260));

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    assert_eq!(
        read.cycling_ftp_setting,
        Some(155.0),
        "the setting comes before the activity"
    );
    assert_eq!(read.running_lthr, Some(177.0));
}

#[test]
fn the_read_answers_as_the_thresholds_page_and_no_activity_stands_in() {
    let no_ride_ftp =
        r#"[{"types":["Ride"],"lthr":160},{"types":["Other"],"other":true,"ftp":90,"lthr":150}]"#;
    let no_ride_entry =
        r#"[{"types":["Swim"],"ftp":80},{"types":["Other"],"other":true,"ftp":90,"lthr":150}]"#;
    for (settings, ride_ftp) in [(no_ride_ftp, None), (no_ride_entry, Some(90.0))] {
        let engine = PersistentEngine::in_memory().unwrap();
        engine.set_sport_settings(settings).unwrap();
        ride_with_ftp(&engine, "old", LONG_AGO, "Ride", Some(230));
        ride_with_ftp(&engine, "new", RECENT, "VirtualRide", Some(250));
        ride_with_ftp(&engine, "unset", RECENT + 1, "GravelRide", None);
        ride_with_ftp(&engine, "zero", RECENT + 2, "Ride", Some(0));
        ride_with_ftp(&engine, "run", RECENT + 3, "Run", Some(330));

        let read =
            fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

        assert_eq!(read.cycling_ftp_setting, ride_ftp, "{settings}");
        assert_eq!(read.running_lthr, Some(150.0), "{settings}");
    }
}

#[test]
fn with_no_sport_settings_the_read_takes_the_files_ftp_and_threshold_hr() {
    let engine = PersistentEngine::in_memory().unwrap();
    let ride = crate::fit::FitThresholds {
        ftp: Some(245.0),
        ..Default::default()
    };
    let run = crate::fit::FitThresholds {
        threshold_hr: Some(172.0),
        ..Default::default()
    };
    record_file_thresholds(&engine.db, FfiSourceKind::Files, "Ride", RECENT, &ride).unwrap();
    record_file_thresholds(&engine.db, FfiSourceKind::Files, "Run", RECENT, &run).unwrap();

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    assert_eq!(read.cycling_ftp_setting, Some(245.0));
    assert_eq!(read.running_lthr, Some(172.0));
}

#[test]
fn a_threshold_heart_rate_estimated_from_max_is_not_the_running_lthr() {
    let engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_sport_settings(r#"[{"types":["Run"],"max_hr":190}]"#)
        .unwrap();

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    assert_eq!(read.running_lthr, None);
}

/// One activity with its stored body, its date in wall-clock seconds.
struct Session<'a> {
    id: &'a str,
    sport: &'a str,
    date: i64,
    moving_time: i64,
    power: Option<i64>,
    hr: Option<i64>,
    load: Option<f64>,
    body: serde_json::Value,
}

fn store_session(engine: &PersistentEngine, s: &Session) {
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time,
              elevation_gain, sport_type, avg_power, avg_hr, training_load)
             VALUES (?1, ?2, ?3, 21000, ?4, ?4, 0, ?5, ?6, ?7, ?8)",
            rusqlite::params![
                s.id,
                format!("{} session", s.id),
                s.date,
                s.moving_time,
                s.sport,
                s.power,
                s.hr,
                s.load
            ],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            rusqlite::params![s.id, s.date, s.body.to_string()],
        )
        .unwrap();
}

fn ride(id: &str, date: i64, minutes: i64, decoupling: serde_json::Value) -> Session<'_> {
    Session {
        id,
        sport: "Ride",
        date,
        moving_time: minutes * 60,
        power: Some(210),
        hr: Some(140),
        load: Some(60.0),
        body: serde_json::json!({ "id": id, "decoupling": decoupling }),
    }
}

const SEP_04_0700: i64 = 1_788_505_200;
const SEP_01_0700: i64 = 1_788_246_000;

fn dot(day: &str, load: f64) -> crate::FfiLoadDot {
    crate::FfiLoadDot {
        activity_id: day.into(),
        name: day.into(),
        sport_type: "Ride".into(),
        family: "ride".into(),
        start_date_local: format!("{day}T07:00:00"),
        moving_time: 3600,
        distance: 0.0,
        load,
    }
}

/// Scenario: the scatter of activities by load draws a least-squares line and a
/// band of one standard deviation about it.
///
/// Expected behaviour: the engine fits the line over the dots by whole days from
/// the first dot's day, and sends none for fewer than two dots or one day.
#[test]
fn the_load_trend_is_the_least_squares_line_by_day_from_the_first_dot() {
    let rising = [
        dot("2026-09-01", 10.0),
        dot("2026-09-02", 20.0),
        dot("2026-09-03", 30.0),
    ];
    let line = load_trend(&rising).expect("three dots on three days");
    assert_eq!(line.origin_day, "2026-09-01");
    assert!((line.slope_per_day - 10.0).abs() < 1e-9);
    assert!((line.intercept - 10.0).abs() < 1e-9);
    assert!(line.spread.abs() < 1e-9);

    let bent = [
        dot("2026-09-01", 0.0),
        dot("2026-09-02", 10.0),
        dot("2026-09-03", 0.0),
    ];
    let line = load_trend(&bent).unwrap();
    assert!(line.slope_per_day.abs() < 1e-9);
    assert!((line.intercept - 10.0 / 3.0).abs() < 1e-9);
    assert!((line.spread - (200.0_f64 / 3.0).sqrt()).abs() < 1e-9);
}

#[test]
fn the_load_trend_is_absent_without_two_dots_on_two_days() {
    assert!(load_trend(&[]).is_none());
    assert!(load_trend(&[dot("2026-09-01", 10.0)]).is_none());
    assert!(load_trend(&[dot("2026-09-01", 10.0), dot("2026-09-01", 30.0)]).is_none());
}

#[test]
fn the_load_trend_counts_a_dot_with_no_recorded_load_as_zero() {
    let line = load_trend(&[dot("2026-09-01", 0.0), dot("2026-09-03", 20.0)]).unwrap();
    assert!((line.slope_per_day - 10.0).abs() < 1e-9);
    assert!(line.intercept.abs() < 1e-9);
}

#[test]
fn the_read_carries_the_trend_of_the_dots_it_carries() {
    let engine = PersistentEngine::in_memory().unwrap();
    store_session(&engine, &ride("a", SEP_01_0700, 30, 1.0.into()));
    store_session(&engine, &ride("b", SEP_04_0700, 30, 1.0.into()));

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &[30], &windows()).unwrap();

    let line = read.load_trend.expect("two dots on two days");
    assert_eq!(line.origin_day, "2026-09-01");
    let none = fitness_screen_data(engine.cold_connection(), TODAY, &[], &windows()).unwrap();
    assert!(none.load_trend.is_none());
}

/// Scenario: an athlete in a timezone west of UTC opens the eFTP chart. The
/// estimates are stamped at midnight UTC of the day they belong to.
///
/// Expected behaviour: each point of the history names its own day, so the page
/// plots it on that day and not the evening before.
#[test]
fn each_eftp_point_names_the_day_it_is_the_estimate_of() {
    let engine = library();

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    assert_eq!(
        read.ftp_trend.history_days,
        vec!["2026-06-01", "2026-07-20", TODAY]
    );
    assert_eq!(
        read.ftp_trend.history_days.len(),
        read.ftp_trend.history.len()
    );
}

fn pace_body(critical_speed: f64) -> String {
    serde_json::json!({
        "list": [{
            "distance": [1000.0],
            "values": [285.0],
            "paceModels": [{ "type": "CS", "criticalSpeed": critical_speed }],
        }]
    })
    .to_string()
}

fn store_pace_body(engine: &PersistentEngine, sport: &str, days: i64, critical_speed: f64) {
    engine
        .set_curve_body(
            crate::persistence::bodies::CurveKind::Pace,
            sport,
            days,
            false,
            &pace_body(critical_speed),
        )
        .unwrap();
}

fn threshold_run(read: &crate::FfiFitnessScreenData, days: u32) -> Option<crate::FfiThresholdPace> {
    read.threshold_paces
        .iter()
        .find(|span| span.days == days)
        .expect("every span asked for is answered")
        .run
        .clone()
}

#[test]
fn a_set_threshold_pace_outranks_the_curve_and_the_stored_speed() {
    let engine = library();
    engine
        .set_sport_settings(r#"[{"types":["Run"],"threshold_pace":4.0}]"#)
        .unwrap();
    store_pace_body(&engine, "Run", 30, 3.5);

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    for days in SPANS {
        let pace = threshold_run(&read, days).expect("a pace");
        assert_eq!(pace.speed, 4.0);
        assert_eq!(pace.source, crate::FfiThresholdPaceSource::Set);
        assert_eq!(pace.metric_text, "4:10");
        assert_eq!(pace.imperial_text, "6:42");
    }
}

#[test]
fn a_curve_names_its_own_span_and_the_other_spans_use_the_stored_speed() {
    let engine = library();
    store_pace_body(&engine, "Run", 30, 3.5);

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    let measured = threshold_run(&read, 30).expect("a pace");
    assert_eq!(measured.speed, 3.5);
    assert_eq!(measured.source, crate::FfiThresholdPaceSource::Curve);
    assert_eq!(measured.metric_text, "4:46");
    assert_eq!(measured.imperial_text, "7:40");
    let stored = threshold_run(&read, 90).expect("a pace");
    assert_eq!(stored.speed, 3.8);
    assert_eq!(stored.source, crate::FfiThresholdPaceSource::Stored);
    assert_eq!(stored.metric_text, "4:23");
}

/// Scenario: an intervals.icu library with no threshold pace set, a served
/// pace curve for one span, and recent runs whose own streams carry pace.
///
/// Expected behaviour: the span with the served curve reads its critical
/// speed, labelled as the curve's, and every other span the stored speed.
/// Nothing is worked out from the runs' own streams as a set pace.
#[test]
fn an_intervals_library_with_runs_and_no_set_pace_reads_the_served_critical_speed() {
    use crate::net::types::StreamDto;
    let engine = library();
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        Some("athlete-a"),
        10,
    )
    .unwrap();
    let clock: Vec<f64> = (0..=1500).map(f64::from).collect();
    let streams = vec![
        StreamDto {
            kind: "time".into(),
            data: clock.iter().copied().map(Some).collect(),
            data2: None,
            lists: None,
        },
        StreamDto {
            kind: "distance".into(),
            // A fast first two minutes, then a steady 4.2 m/s.
            data: clock
                .iter()
                .map(|t| {
                    Some(if *t <= 120.0 {
                        t * 5.5
                    } else {
                        660.0 + (t - 120.0) * 4.2
                    })
                })
                .collect(),
            data2: None,
            lists: None,
        },
    ];
    // The pace a run's streams give is read against the day the screen is
    // read on, so the runs sit in the days just before it.
    let recent = chrono::Utc::now().timestamp() - 86_400;
    for n in 0..3_i64 {
        let id = format!("run-{n}");
        let start = recent - n * 86_400;
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                         start_date, name, distance_meters, duration_secs)
                 VALUES (?1, 'Run', 0, 0, 0, 0, ?2, ?1, 0, 0)",
                rusqlite::params![id, start],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                               elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, ?1, ?2, 0, 0, 0, 0, 'Run')",
                rusqlite::params![id, start],
            )
            .unwrap();
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        engine.store_trackless_streams(&id, &streams).unwrap();
    }
    crate::persistence::fitness::curve_backfill::summarise_owed(&engine.db).unwrap();
    store_pace_body(&engine, "Run", 30, 3.5);

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    let measured = threshold_run(&read, 30).expect("a pace");
    assert_eq!(measured.speed, 3.5);
    assert_eq!(measured.source, crate::FfiThresholdPaceSource::Curve);
    let stored = threshold_run(&read, 90).expect("a pace");
    assert_eq!(stored.speed, 3.8);
    assert_eq!(stored.source, crate::FfiThresholdPaceSource::Stored);
}

#[test]
fn a_curve_with_no_usable_speed_falls_through_to_the_stored_speed() {
    let engine = library();
    store_pace_body(&engine, "Run", 30, 0.0);

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    assert_eq!(threshold_run(&read, 30).expect("a pace").speed, 3.8);
}

#[test]
fn swimming_is_chosen_the_same_way_and_printed_per_hundred_metres() {
    let engine = library();

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    let swim = read.threshold_paces[0].swim.clone().expect("a pace");
    assert_eq!(swim.speed, 1.2);
    assert_eq!(swim.metric_text, "1:23");
    assert_eq!(swim.imperial_text, "1:16");
}

#[test]
fn with_no_setting_curve_or_stored_speed_there_is_no_threshold_pace() {
    let engine = PersistentEngine::in_memory().unwrap();

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    assert_eq!(read.threshold_paces.len(), SPANS.len());
    assert!(
        read.threshold_paces
            .iter()
            .all(|span| span.run.is_none() && span.swim.is_none())
    );
}

#[test]
fn the_fitness_screen_read_carries_the_stored_block_layout() {
    use crate::persistence::screen_layout::{Screen, encode};
    let engine = library();
    let choose = |id: &str, shown: bool| crate::FfiLayoutChoice {
        id: id.to_string(),
        shown,
    };

    let default_ids = |engine: &PersistentEngine| -> Vec<String> {
        fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows())
            .unwrap()
            .blocks
            .into_iter()
            .map(|b| b.id)
            .collect()
    };
    let before = default_ids(&engine);
    assert_eq!(before.len(), Screen::Fitness.registry().len());

    let stored = encode(
        Screen::Fitness,
        &[
            choose("season", true),
            choose("gone", true),
            choose("chart", false),
            choose("wellness", false),
        ],
    );
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(Screen::Fitness.settings_key().to_string(), stored)],
    )
    .unwrap();

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    let at = |id: &str| read.blocks.iter().position(|b| b.id == id).unwrap();
    assert!(at("season") < at("chart"), "the stored order is kept");
    assert!(read.blocks.iter().all(|b| b.id != "gone"));
    let chart = read.blocks.iter().find(|b| b.id == "chart").unwrap();
    assert!(chart.anchor && chart.shown, "the anchor stays shown");
    assert!(
        !read
            .blocks
            .iter()
            .find(|b| b.id == "wellness")
            .unwrap()
            .shown
    );
    assert_eq!(read.blocks.len(), before.len());
}

/// Scenario: the newest eFTP day is Veloq's own estimate and the day it is
/// compared against came from intervals.icu.
///
/// Expected behaviour: the trend names the source of each of its two days, so a
/// sentence about it credits neither source for the other's day.
#[test]
fn the_eftp_trend_names_the_source_of_each_of_its_two_days() {
    let engine = library();
    engine
        .db
        .execute_batch(
            "UPDATE wellness SET eftp_from = 'intervals' WHERE date < '2026-09-05';
             UPDATE wellness SET eftp_from = 'veloq' WHERE date = '2026-09-05';",
        )
        .unwrap();

    let read = fitness_screen_data(engine.cold_connection(), TODAY, &SPANS, &windows()).unwrap();

    assert!(read.ftp_trend.latest_computed);
    assert_eq!(read.ftp_trend.latest_source, None);
    assert!(!read.ftp_trend.previous_computed);
    assert_eq!(
        read.ftp_trend.previous_source,
        Some(FfiSourceKind::Intervals)
    );
}

// ----------------------------------------------------------------------------
// Volume by day or week for every span
// ----------------------------------------------------------------------------

/// A Wednesday, so the running week holds three days and a 90-day range opens
/// on a Thursday.
const VOLUME_TODAY: &str = "2026-09-02";

fn wall_ts(day: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(8, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

fn volume_activity(engine: &PersistentEngine, id: &str, day: &str, sport: &str, minutes: i64) {
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time,
              elevation_gain, sport_type, training_load)
             VALUES (?1, 'Session', ?2, 10000, ?3, ?3, 0, ?4, 50)",
            rusqlite::params![id, wall_ts(day), minutes * 60, sport],
        )
        .unwrap();
}

fn volume_span(read: &crate::FfiFitnessScreenData, days: u32) -> &crate::FfiVolumeSpan {
    read.volume.iter().find(|span| span.days == days).unwrap()
}

fn volume_read(engine: &PersistentEngine) -> crate::FfiFitnessScreenData {
    fitness_screen_data(engine.cold_connection(), VOLUME_TODAY, &SPANS, &windows()).unwrap()
}

// Scenario: a Sunday ride and a Monday run in a 90-day range.
//
// Expected behaviour: they fall in two weekly bars, each holding its own sport.
#[test]
fn a_sunday_and_the_monday_after_fall_in_two_weekly_bars() {
    let engine = PersistentEngine::in_memory().unwrap();
    volume_activity(&engine, "a", "2026-08-23", "Ride", 60);
    volume_activity(&engine, "b", "2026-08-24", "Run", 30);

    let read = volume_read(&engine);
    let span = volume_span(&read, 90);

    let bar = |start: &str| span.bars.iter().find(|bar| bar.start_day == start).unwrap();
    assert_eq!(bar("2026-08-17").total.count, 1);
    assert_eq!(bar("2026-08-17").total.moving_seconds, 3600.0);
    assert_eq!(bar("2026-08-24").total.count, 1);
    assert_eq!(bar("2026-08-24").total.moving_seconds, 1800.0);
    assert_eq!(span.total.count, 2);
    assert_eq!(span.by_sport.len(), 2);
}

// Scenario: a 90-day range opens on a Thursday and the week's Tuesday holds a ride.
//
// Expected behaviour: the first bar is the whole week from its Monday, and holds the ride.
#[test]
fn a_range_of_weeks_opens_on_the_monday_of_its_first_day() {
    let engine = PersistentEngine::in_memory().unwrap();
    volume_activity(&engine, "a", "2026-06-02", "Ride", 45);

    let read = volume_read(&engine);
    let span = volume_span(&read, 90);

    assert_eq!(span.bars[0].start_day, "2026-06-01");
    assert_eq!(span.bars[0].total.count, 1);
    assert_eq!(span.bars.last().unwrap().start_day, "2026-08-31");
}

// Scenario: three whole weeks and the running one hold hours.
//
// Expected behaviour: the average is over the whole bars, so the running week
// neither lifts nor drags it.
#[test]
fn the_average_leaves_out_the_running_week() {
    let engine = PersistentEngine::in_memory().unwrap();
    volume_activity(&engine, "a", "2026-08-12", "Ride", 60);
    volume_activity(&engine, "b", "2026-09-01", "Ride", 600);

    let read = volume_read(&engine);
    let span = volume_span(&read, 30);
    assert!(span.bars.last().unwrap().partial);
    assert_eq!(span.bars[0].start_day.len(), 10);

    let weeks = volume_span(&read, 90);
    let whole = weeks.bars.iter().filter(|bar| !bar.partial).count() as f64;
    let average = weeks.average.as_ref().unwrap();
    assert_eq!(average.bars as f64, whole);
    assert_eq!(average.moving_seconds, 3600.0 / whole);
}

// Scenario: the fitness screen is asked for the five spans.
//
// Expected behaviour: 7 and 30 days answer days, longer ones weeks, and the
// range's activities are read by one statement over `activity_metrics`.
#[test]
fn all_five_spans_are_filled_by_one_pass_over_the_activities() {
    use rusqlite::trace::{TraceEvent, TraceEventCodes};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let mut engine = PersistentEngine::in_memory().unwrap();
    volume_activity(&engine, "a", "2026-08-30", "Ride", 60);
    let seen = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&seen);
    engine
        .db
        .trace_v2(
            TraceEventCodes::SQLITE_TRACE_STMT,
            Some(move |event: TraceEvent<'_>| {
                if let TraceEvent::Stmt(_, sql) = event
                    && sql.contains("activity_metrics")
                {
                    counter.fetch_add(1, Ordering::SeqCst);
                }
            }),
        )
        .unwrap();
    let today = chrono::NaiveDate::from_ymd_opt(2026, 9, 2).unwrap();

    let volume =
        crate::persistence::fitness::derivations::pooled::volume_spans(&engine.db, today, &SPANS);

    assert_eq!(seen.load(Ordering::SeqCst), 1);
    let bars: Vec<usize> = volume.iter().map(|span| span.bars.len()).collect();
    assert_eq!(bars[0], 8);
    assert_eq!(bars[1], 31);
    assert!(bars[2] >= 13 && bars[4] >= 53);
    assert_eq!(
        volume.iter().map(|span| span.days).collect::<Vec<_>>(),
        SPANS
    );
}
