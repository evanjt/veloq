//! Scenario: the browser sets any two windows against each other, the totals
//! and each sport family, with every move judged by the trend table.
//!
//! Expected behaviour: a move is judged as the summary card judges it, a
//! window the device holds part of has no trend, and a family present in one
//! window only has none either.

use super::*;
use crate::persistence::PersistentEngine;
use crate::types::ActivityMetrics;
use chrono::NaiveDate;

const ATHLETE: &str = "i77";
const HOUR: u32 = 3_600;

fn day(date: &str) -> i64 {
    NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

fn ride(id: &str, date: &str, sport: &str, moving_time: u32, climb: f64) -> ActivityMetrics {
    ActivityMetrics {
        activity_id: id.into(),
        name: id.into(),
        date: day(date) + 9 * 3_600,
        distance: 10_000.0,
        moving_time,
        elapsed_time: moving_time + 60,
        elevation_gain: climb,
        avg_hr: None,
        avg_power: None,
        sport_type: sport.into(),
        training_load: Some(50.0),
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

fn signed_in() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().unwrap();
    engine.sign_in_for_test(ATHLETE).unwrap();
    engine
        .record_activity_window(ATHLETE, "2024-01-01")
        .unwrap();
    engine
}

/// Store `rows` as downloaded, each named in the census.
fn store(engine: &mut PersistentEngine, rows: &[ActivityMetrics]) {
    let ids: Vec<_> = rows.iter().map(|m| m.activity_id.clone()).collect();
    let bodies: Vec<_> = rows
        .iter()
        .map(|m| (m.activity_id.clone(), m.date, "{}".to_string()))
        .collect();
    let census: Vec<_> = rows
        .iter()
        .map(|m| crate::net::types::ActivityCensusEntry {
            id: m.activity_id.clone(),
            start_date_local: chrono::DateTime::from_timestamp(m.date, 0)
                .map(|d| d.format("%Y-%m-%dT%H:%M:%S").to_string()),
            created: None,
            icu_sync_date: Some("v1".into()),
            has_latlng: true,
            has_series: false,
        })
        .collect();
    engine.record_activity_census(ATHLETE, &census).unwrap();
    engine
        .store_synced_activity_bodies(ATHLETE, &bodies, &ids, rows.to_vec())
        .unwrap();
}

fn window(first: &str, last: &str) -> FfiLinkPeriodWindow {
    FfiLinkPeriodWindow {
        start_ts: day(first) as f64,
        end_ts: (day(last) + 86_399) as f64,
    }
}

fn ask(families: &[&str]) -> FfiLinkPeriodsAsk {
    FfiLinkPeriodsAsk {
        current: window("2026-03-01", "2026-03-07"),
        previous: window("2026-02-01", "2026-02-07"),
        sport_families: families.iter().map(|f| f.to_string()).collect(),
    }
}

#[test]
fn ten_hours_against_eight_is_a_quarter_up_with_the_tables_glyph() {
    let mut engine = signed_in();
    store(
        &mut engine,
        &[
            ride("p1", "2026-02-02", "Ride", 8 * HOUR, 400.0),
            ride("c1", "2026-03-02", "Ride", 10 * HOUR, 500.0),
        ],
    );

    let got = compare(&engine.db, &ask(&[])).unwrap();

    let duration = got.total.duration.expect("both windows are whole");
    assert_eq!(duration.glyph, "↑");
    assert_eq!(duration.percent, Some(25));
    assert_eq!(got.total.current.climb, 500.0);
    assert_eq!(got.total.previous.climb, 400.0);
    let climb = got.total.climb.expect("climb is judged beside the rest");
    assert_eq!(climb.percent, Some(25));
}

#[test]
fn a_window_not_fully_downloaded_has_no_trend_at_all() {
    let mut engine = signed_in();
    store(
        &mut engine,
        &[
            ride("p1", "2026-02-02", "Ride", HOUR, 0.0),
            ride("c1", "2026-03-02", "Ride", 2 * HOUR, 0.0),
        ],
    );
    let owed = crate::net::types::ActivityCensusEntry {
        id: "owed".into(),
        start_date_local: Some("2026-03-03T09:00:00".into()),
        created: None,
        icu_sync_date: Some("v1".into()),
        has_latlng: true,
        has_series: false,
    };
    engine.record_activity_census(ATHLETE, &[owed]).unwrap();

    let got = compare(&engine.db, &ask(&[])).unwrap();

    assert_eq!(got.current_coverage, crate::RangeCoverage::NotFetched);
    assert!(got.total.count.is_none() && got.total.duration.is_none());
    assert!(got.families.iter().all(|f| f.duration.is_none()));
}

#[test]
fn a_load_move_is_withheld_when_most_of_a_window_has_no_load() {
    let mut engine = signed_in();
    let mut rows = Vec::new();
    for (i, date) in ["2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05"]
        .iter()
        .enumerate()
    {
        let mut row = ride(&format!("p{i}"), date, "Ride", HOUR, 0.0);
        row.training_load = Some(60.0);
        rows.push(row);
    }
    for (i, date) in ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"]
        .iter()
        .enumerate()
    {
        let mut row = ride(&format!("c{i}"), date, "Ride", HOUR, 0.0);
        row.training_load = if i == 0 { Some(60.0) } else { None };
        rows.push(row);
    }
    store(&mut engine, &rows);

    let got = compare(&engine.db, &ask(&[])).unwrap();

    assert_eq!(got.total.current.loadless_count, 3);
    assert_eq!(got.total.previous.loadless_count, 0);
    assert!(got.total.load.is_none());
    assert!(got.total.duration.is_some());
    assert!(got.families[0].load.is_none());
}

#[test]
fn a_load_move_is_kept_when_both_windows_carry_load() {
    let mut engine = signed_in();
    let mut a = ride("p1", "2026-02-02", "Ride", HOUR, 0.0);
    a.training_load = Some(60.0);
    let mut b = ride("c1", "2026-03-02", "Ride", HOUR, 0.0);
    b.training_load = Some(90.0);
    store(&mut engine, &[a, b]);

    let got = compare(&engine.db, &ask(&[])).unwrap();

    assert_eq!(got.total.load.expect("comparable").percent, Some(50));
}

#[test]
fn rides_and_runs_are_judged_apart() {
    let mut engine = signed_in();
    store(
        &mut engine,
        &[
            ride("p1", "2026-02-02", "Ride", 4 * HOUR, 0.0),
            ride("p2", "2026-02-03", "Run", 2 * HOUR, 0.0),
            ride("c1", "2026-03-02", "Ride", 8 * HOUR, 0.0),
            ride("c2", "2026-03-03", "Run", HOUR, 0.0),
        ],
    );

    let got = compare(&engine.db, &ask(&[])).unwrap();

    let family = |name: &str| got.families.iter().find(|f| f.family == name).unwrap();
    let rides = family("ride").duration.as_ref().unwrap();
    let runs = family("run").duration.as_ref().unwrap();
    assert_eq!((rides.glyph.as_str(), rides.percent), ("↑", Some(100)));
    assert_eq!((runs.glyph.as_str(), runs.percent), ("↓", Some(50)));
}

#[test]
fn a_family_in_one_window_only_has_no_trend_and_the_ask_can_narrow_them() {
    let mut engine = signed_in();
    store(
        &mut engine,
        &[
            ride("p1", "2026-02-02", "Ride", HOUR, 0.0),
            ride("c1", "2026-03-02", "Ride", 2 * HOUR, 0.0),
            ride("c2", "2026-03-03", "Run", HOUR, 0.0),
        ],
    );

    let got = compare(&engine.db, &ask(&[])).unwrap();
    let run = got.families.iter().find(|f| f.family == "run").unwrap();
    assert_eq!(run.current.count, 1);
    assert_eq!(run.previous.count, 0);
    assert!(run.count.is_none() && run.duration.is_none());

    let narrowed = compare(&engine.db, &ask(&["ride"])).unwrap();
    assert_eq!(narrowed.families.len(), 1);
    assert_eq!(narrowed.families[0].family, "ride");
}

#[test]
fn each_window_reads_fitness_fatigue_and_form_on_its_last_day() {
    let mut engine = signed_in();
    let day_row = |date: &str, ctl: f64, atl: f64| crate::persistence::wellness::WellnessRow {
        date: date.into(),
        ctl: Some(ctl),
        atl: Some(atl),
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
    };
    engine
        .upsert_wellness(&[
            day_row("2026-02-07", 40.0, 30.0),
            day_row("2026-03-07", 50.4, 55.0),
        ])
        .unwrap();

    let got = compare(&engine.db, &ask(&[])).unwrap();

    let current = got.current_form.expect("the last day is stored");
    assert_eq!(current.date, "2026-03-07");
    assert_eq!(
        (current.fitness, current.fatigue, current.form),
        (Some(50.0), Some(55.0), Some(-5.0))
    );
    assert_eq!(got.previous_form.unwrap().form, Some(10.0));
}

#[test]
fn a_window_that_ends_before_it_starts_is_refused() {
    let mut bad = ask(&[]);
    bad.current = window("2026-03-07", "2026-03-01");
    bad.current.end_ts = bad.current.start_ts - 1.0;

    let refused = check(&bad).unwrap_err();

    assert!(refused.starts_with("bad params"), "{refused}");
}

#[test]
fn a_family_is_answered_under_its_lower_case_name() {
    let mut engine = signed_in();
    store(
        &mut engine,
        &[
            ride("p1", "2026-02-02", "Hike", HOUR, 0.0),
            ride("c1", "2026-03-02", "Hike", HOUR, 0.0),
        ],
    );

    let got = compare(&engine.db, &ask(&[])).unwrap();

    let names: Vec<&str> = got.families.iter().map(|f| f.family.as_str()).collect();
    assert_eq!(names, vec!["foot"]);
}
