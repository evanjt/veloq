//! Load, fitness, fatigue and form come from intervals.icu or are blank.
//!
//! Expected behaviour: a served day reads exactly what intervals.icu gave,
//! whatever rides it does not hold; a library with no intervals.icu has no
//! fitness at all; the pass at open removes every load and computed day an
//! earlier build wrote and leaves every served figure and recording as it was;
//! a new day writes no row of its own.

use crate::persistence::{Origin, PersistentEngine};
use rusqlite::params;

const DAY: i64 = 86_400;
/// 2023-11-14 22:13:20 UTC.
const FIRST_DAY_AT: i64 = 1_700_000_000;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().unwrap()
}

fn day(offset: i64) -> String {
    chrono::DateTime::from_timestamp(FIRST_DAY_AT + offset * DAY, 0)
        .unwrap()
        .date_naive()
        .to_string()
}

/// The figures a wellness day holds, and whose they are.
#[derive(Debug, PartialEq)]
struct Held {
    ctl: Option<f64>,
    atl: Option<f64>,
    ramp_rate: Option<f64>,
    source: Option<String>,
}

fn row(engine: &PersistentEngine, date: &str) -> Option<Held> {
    engine
        .db
        .query_row(
            "SELECT ctl, atl, ramp_rate, source FROM wellness WHERE date = ?1",
            params![date],
            |r| {
                Ok(Held {
                    ctl: r.get(0)?,
                    atl: r.get(1)?,
                    ramp_rate: r.get(2)?,
                    source: r.get(3)?,
                })
            },
        )
        .ok()
}

/// A day intervals.icu served, with its fitness, fatigue and ramp rate.
fn served(engine: &PersistentEngine, date: &str, load: (f64, f64, f64)) {
    crate::persistence::wellness_store::write_intervals_days(
        &engine.db,
        &[crate::persistence::wellness::WellnessRow {
            date: date.to_string(),
            ctl: Some(load.0),
            atl: Some(load.1),
            ramp_rate: Some(load.2),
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
        }],
    )
    .unwrap();
}

/// Days 0 to `days - 1` as intervals.icu serves them: fitness 50, fatigue 40,
/// no ramp.
fn served_days(engine: &PersistentEngine, days: i64) {
    for n in 0..days {
        served(engine, &day(n), (50.0, 40.0, 0.0));
    }
}

/// A ride under `id` with a load in its row and its figures marked `mark`,
/// held by intervals.icu under `intervals_id` when it serves the ride.
fn scored(
    engine: &PersistentEngine,
    id: &str,
    intervals_id: Option<&str>,
    mark: Origin,
    at: i64,
    load: f64,
) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng,
                                     max_lng, start_date, name, distance_meters, duration_secs)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?1, 0, 0)",
            params![id, at],
        )
        .unwrap();
    if let Some(intervals_id) = intervals_id {
        crate::persistence::ride_sources::hold_for_test(&engine.db, id, intervals_id);
    }
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type,
                                           training_load)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, 'Ride', ?3)",
            params![id, at, load],
        )
        .unwrap();
    for part in [
        crate::persistence::ride_parts::Part::Figures,
        crate::persistence::ride_parts::Part::Zones,
    ] {
        crate::persistence::ride_parts::stamp(&engine.db, id, part, mark, at).unwrap();
    }
}

/// A ride with a body carrying `body` and ten minutes of power streams.
fn with_body_and_streams(
    engine: &mut PersistentEngine,
    id: &str,
    at: i64,
    body: &serde_json::Value,
) {
    let time: Vec<Option<f64>> = (0..600).map(|s| Some(f64::from(s))).collect();
    engine
        .store_trackless_streams(
            id,
            &[
                crate::net::types::StreamDto {
                    kind: "time".into(),
                    data: time,
                    data2: None,
                    lists: None,
                },
                crate::net::types::StreamDto {
                    kind: "watts".into(),
                    data: vec![Some(250.0); 600],
                    data2: None,
                    lists: None,
                },
            ],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            params![id, at, body.to_string()],
        )
        .unwrap();
}

fn connect_intervals(engine: &PersistentEngine) {
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i-held", "i-held");
}

fn near(actual: Option<f64>, expected: f64) {
    let actual = actual.expect("a figure");
    assert!(
        (actual - expected).abs() < 1e-9,
        "{actual} is not {expected}"
    );
}

/// Scenario: intervals.icu serves a fortnight at fitness 50 and fatigue 40. On
/// day 7 the athlete rode once on a watch it never saw, carrying a load an
/// earlier build worked out, and once on a ride it serves.
///
/// Expected behaviour: every day, every read of it and every surface reads the
/// served figures exactly; nothing is added for the watch ride.
#[test]
fn an_imported_ride_intervals_does_not_hold_leaves_the_served_figures_exactly() {
    use crate::persistence::wellness::pooled::{
        days_with_coverage, latest_ramp_rate_to, sparklines_to, wellness_days,
        widget_summary,
    };

    let engine = engine();
    connect_intervals(&engine);
    served_days(&engine, 14);
    scored(
        &engine,
        "src-watch",
        None,
        Origin::Veloq,
        FIRST_DAY_AT + 7 * DAY,
        100.0,
    );
    scored(
        &engine,
        "i7",
        Some("i7"),
        Origin::INTERVALS,
        FIRST_DAY_AT + 7 * DAY,
        100.0,
    );

    let days = wellness_days(&engine.db, &day(0), &day(13)).unwrap();
    assert_eq!(days.len(), 14);
    for (n, read) in days.iter().enumerate() {
        assert_eq!(
            (read.ctl, read.atl, read.ramp_rate, read.source.as_deref()),
            (Some(50.0), Some(40.0), Some(0.0), None),
            "day {n} reads as served"
        );
    }
    let read = days_with_coverage(&engine.db, &day(0), &day(13)).unwrap();
    assert!(read.form.iter().all(|form| *form == Some(10.0)));

    let lines = sparklines_to(&engine.db, 14, &day(13)).unwrap().unwrap();
    assert!(lines.fitness.iter().all(|v| *v == 50));
    assert!(lines.fatigue.iter().all(|v| *v == 40));
    near(latest_ramp_rate_to(&engine.db, 14, &day(13)), 0.0);

    let summary = widget_summary(&engine.db);
    assert_eq!(
        (summary.fitness, summary.fatigue, summary.form),
        (Some(50.0), Some(40.0), Some(10.0))
    );
}

/// Scenario: a library an earlier build worked figures out for. intervals.icu
/// served days 0 to 4 and a ride on day 2, then was removed, and its days and
/// the ride are kept. Veloq folded days 5 to 9 and scored a watch ride on day
/// 6, with laps, from streams that stay.
///
/// Expected behaviour: the pass at open leaves every served day, the served
/// ride's figures, body and mark, and the watch ride's streams and laps as
/// they were; the watch ride keeps no load, intensity, normalised power,
/// efficiency or decoupling, in its row, body or laps, and no mark; no day
/// holds a computed figure. A second open finds nothing.
#[test]
fn opening_a_library_with_computed_and_served_days_keeps_every_served_day_and_no_computed_one() {
    use crate::persistence::wellness_store::{Computed, write_computed_days};
    use serde_json::json;

    let mut engine = engine();
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        Some("a1"),
        10,
    )
    .unwrap();
    for n in 0..5 {
        served(&engine, &day(n), (50.0 + n as f64, 40.0, 1.0));
    }
    let served_body = json!({"icu_training_load": 80.0, "icu_intensity": 90.0});
    scored(
        &engine,
        "i2",
        Some("i2"),
        Origin::INTERVALS,
        FIRST_DAY_AT + 2 * DAY,
        80.0,
    );
    with_body_and_streams(&mut engine, "i2", FIRST_DAY_AT + 2 * DAY, &served_body);
    crate::persistence::library_sources::remove_source(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        20,
    )
    .unwrap();

    write_computed_days(
        &engine.db,
        &(5..10)
            .map(|n| {
                (
                    day(n),
                    Computed::Load {
                        ctl: 30.0,
                        atl: 20.0,
                        ramp_rate: 2.0,
                    },
                )
            })
            .collect::<Vec<_>>(),
    )
    .unwrap();
    let watch_at = FIRST_DAY_AT + 6 * DAY;
    scored(&engine, "src-watch", None, Origin::Veloq, watch_at, 60.0);
    with_body_and_streams(
        &mut engine,
        "src-watch",
        watch_at,
        &json!({
            "name": "Watch ride",
            "icu_training_load": 60.0,
            "icu_intensity": 95.0,
            "icu_weighted_avg_watts": 250.0,
            "icu_efficiency_factor": 1.6,
            "decoupling": 2.0,
            "icu_ftp": 260.0,
            "icu_zone_times": [{"id": "Z1", "secs": 600}],
        }),
    );
    engine
        .rewrite_interval_body(
            "src-watch",
            &json!({"icu_intervals": [{
                "start_time": 0, "end_time": 599,
                "icu_training_load": 60.0, "icu_intensity": 95.0, "average_watts": 250.0,
            }]})
            .to_string(),
        )
        .unwrap();
    assert!(row(&engine, &day(6)).unwrap().ctl.is_some());

    assert!(engine.clear_worked_out_figures().unwrap() > 0);

    for n in 0..5 {
        assert_eq!(
            row(&engine, &day(n)).unwrap(),
            Held {
                ctl: Some(50.0 + n as f64),
                atl: Some(40.0),
                ramp_rate: Some(1.0),
                source: None,
            },
            "served day {n} is unchanged"
        );
    }
    for n in 5..10 {
        assert!(
            row(&engine, &day(n)).is_none_or(|held| held.ctl.is_none()
                && held.atl.is_none()
                && held.ramp_rate.is_none()),
            "day {n} holds no computed figure"
        );
    }
    let computed: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM wellness_computed
              WHERE ctl IS NOT NULL OR atl IS NOT NULL OR ramp_rate IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(computed, 0);

    let load = |id: &str| -> Option<f64> {
        engine
            .db
            .query_row(
                "SELECT training_load FROM activity_metrics WHERE activity_id = ?1",
                [id],
                |r| r.get(0),
            )
            .unwrap()
    };
    let figures = |id: &str| {
        crate::persistence::ride_parts::origin_of(
            &engine.db,
            id,
            crate::persistence::ride_parts::Part::Figures,
        )
        .unwrap()
    };
    let body = |id: &str| -> serde_json::Value {
        serde_json::from_str(&engine.get_activity_body(id).unwrap()).unwrap()
    };
    assert_eq!(load("i2"), Some(80.0));
    assert_eq!(figures("i2"), Some(Origin::INTERVALS));
    assert_eq!(body("i2"), served_body);

    assert_eq!(load("src-watch"), None);
    assert_eq!(engine.activity_metrics["src-watch"].training_load, None);
    assert_eq!(figures("src-watch"), None);
    assert_eq!(
        body("src-watch"),
        json!({"name": "Watch ride"}),
        "the worked out figures and the zones binned with them leave the body"
    );
    let laps: serde_json::Value =
        serde_json::from_str(&engine.get_interval_body("src-watch").unwrap().unwrap()).unwrap();
    assert_eq!(
        laps,
        json!({"icu_intervals": [{"start_time": 0, "end_time": 599, "average_watts": 250.0}]})
    );
    let streams =
        crate::persistence::streams::pooled::activity_streams(&engine.db, "src-watch").unwrap();
    assert!(streams.iter().any(|s| s.kind == "watts"));

    assert_eq!(engine.clear_worked_out_figures().unwrap(), 0);
}

/// Scenario: an intervals.icu library served through day 3, holding a ride
/// with a load, opened on day 6 with no sync.
///
/// Expected behaviour: the day roll writes no row for days 4 to 6, and the
/// served days are as they were.
#[test]
fn an_open_on_a_new_day_with_no_sync_writes_no_row_for_today() {
    use crate::persistence::fitness::curves_local::settle_day;

    let engine = engine();
    connect_intervals(&engine);
    for n in 0..4 {
        served(&engine, &day(n), (50.0, 40.0, 0.0));
    }
    scored(
        &engine,
        "i2",
        Some("i2"),
        Origin::INTERVALS,
        FIRST_DAY_AT + 2 * DAY,
        80.0,
    );

    settle_day(&engine.db, FIRST_DAY_AT + 6 * DAY).unwrap();

    for n in 4..=6 {
        assert!(row(&engine, &day(n)).is_none(), "day {n} has no row");
    }
    assert_eq!(row(&engine, &day(3)).unwrap().ctl, Some(50.0));
}

/// A day intervals.icu served with its HRV, resting heart rate and weight, and
/// with the loads it always carries.
fn served_vitals(engine: &PersistentEngine, date: &str, hrv: f64, rhr: f64, weight: f64) {
    crate::persistence::wellness_store::write_intervals_days(
        &engine.db,
        &[crate::persistence::wellness::WellnessRow {
            date: date.to_string(),
            ctl: Some(50.0),
            atl: Some(40.0),
            ramp_rate: None,
            hrv: Some(hrv),
            resting_hr: Some(rhr),
            weight: Some(weight),
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: None,
        }],
    )
    .unwrap();
}

/// Scenario: intervals.icu served HRV, resting heart rate and weight through
/// day 3. Today's sync then answered the loads and no vitals, and the day roll
/// ran at open.
///
/// Expected behaviour: the card reads each vital from the last day a source
/// served it, so the three stay on day 3 and the HRV baseline is day 2's,
/// rather than going blank until the next sync.
#[test]
fn the_vitals_stay_on_the_last_day_a_source_served_them_when_today_has_none() {
    use crate::persistence::fitness::curves_local::settle_day;
    use crate::persistence::wellness::pooled::widget_summary;

    let engine = engine();
    connect_intervals(&engine);
    served_vitals(&engine, &day(2), 60.0, 52.0, 70.0);
    served_vitals(&engine, &day(3), 62.0, 50.0, 71.0);
    served(&engine, &day(4), (50.0, 40.0, 0.0));

    settle_day(&engine.db, FIRST_DAY_AT + 4 * DAY).unwrap();

    let s = widget_summary(&engine.db);
    assert_eq!(s.hrv, Some(62.0));
    assert_eq!(s.rhr, Some(50.0));
    assert_eq!(s.weight, Some(71.0));
    assert_eq!(s.hrv_previous, Some(60.0));
}

/// Scenario: a library with no intervals.icu account, whose earlier build
/// folded its rides' loads, then removed.
///
/// Expected behaviour: after the pass at open no day holds fitness, fatigue or
/// ramp rate, and the newest form reads as none rather than zero.
#[test]
fn a_library_without_intervals_holds_no_fitness_after_the_pass() {
    use crate::persistence::wellness::pooled::{wellness_days, widget_summary};
    use crate::persistence::wellness_store::{Computed, write_computed_days};

    let mut engine = engine();
    scored(&engine, "src-a", None, Origin::Veloq, FIRST_DAY_AT, 100.0);
    write_computed_days(
        &engine.db,
        &[(
            day(0),
            Computed::Load {
                ctl: 2.0,
                atl: 13.0,
                ramp_rate: 2.0,
            },
        )],
    )
    .unwrap();

    engine.clear_worked_out_figures().unwrap();

    assert!(
        wellness_days(&engine.db, &day(0), &day(3))
            .unwrap()
            .iter()
            .all(|d| d.ctl.is_none() && d.atl.is_none() && d.ramp_rate.is_none())
    );
    assert_eq!(widget_summary(&engine.db).form, None);
}
