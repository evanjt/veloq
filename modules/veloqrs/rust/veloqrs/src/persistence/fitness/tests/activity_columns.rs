//! Expected behaviour: every column is as long as the id column with NaN where
//! an activity has no figure, the window bounds are inclusive, a family filter
//! narrows the rows, and a trend answers the line the pairs lie on.

use super::*;
use crate::persistence::PersistentEngine;

const DAY: i64 = 86_400;
const FIRST: i64 = 1_700_000_000;

fn body(id: &str, sport: &str, distance: f64, watts: Option<f64>, load: f64) -> String {
    let watts = watts.map_or(String::new(), |w| format!(r#","icu_average_watts":{w}"#));
    format!(
        r#"{{"id":"{id}","name":"n-{id}","type":"{sport}","start_date_local":"2025-01-01T08:00:00",
        "distance":{distance},"moving_time":3600,"icu_training_load":{load},
        "icu_efficiency_factor":1.5,"decoupling":4.0{watts}}}"#
    )
}

fn engine_with(rows: &[(&str, i64, String)]) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let rows: Vec<(String, i64, String)> = rows
        .iter()
        .map(|(id, date, raw)| ((*id).to_string(), *date, raw.clone()))
        .collect();
    engine.upsert_activity_bodies(&rows).unwrap();
    engine
}

fn floats(bytes: &[u8]) -> Vec<f64> {
    bytes
        .as_chunks::<8>()
        .0
        .iter()
        .map(|c| f64::from_le_bytes(*c))
        .collect()
}

fn pair(x: FfiActivityColumn, y: FfiActivityColumn) -> Option<FfiActivityColumnPair> {
    Some(FfiActivityColumnPair { x, y })
}

#[test]
fn columns_are_as_long_as_the_ids_with_nan_for_an_absent_figure() {
    let engine = engine_with(&[
        ("a", FIRST, body("a", "Ride", 10_000.0, Some(200.0), 50.0)),
        ("b", FIRST + DAY, body("b", "Ride", 20_000.0, None, 60.0)),
        (
            "c",
            FIRST + 2 * DAY,
            body("c", "Run", 5_000.0, Some(150.0), 30.0),
        ),
    ]);

    let got = activity_columns(&engine.db, FIRST, FIRST + 2 * DAY, &[], None).unwrap();

    assert_eq!(got.ids, ["a", "b", "c"]);
    assert_eq!(got.matched_count, 3);
    assert_eq!(got.families, ["ride", "ride", "run"]);
    assert_eq!(got.names.len(), 3);
    assert_eq!(got.sports, ["Ride", "Ride", "Run"]);
    assert_eq!(floats(&got.distance), [10_000.0, 20_000.0, 5_000.0]);
    assert_eq!(floats(&got.load), [50.0, 60.0, 30.0]);
    assert_eq!(floats(&got.efficiency_factor), [1.5, 1.5, 1.5]);
    assert_eq!(floats(&got.decoupling), [4.0, 4.0, 4.0]);
    let power = floats(&got.average_power);
    assert_eq!(power.len(), 3);
    assert_eq!(power[0], 200.0);
    assert!(power[1].is_nan());
    assert_eq!(power[2], 150.0);
    assert!(floats(&got.calories).iter().all(|v| v.is_nan()));
    assert!(got.trend.is_none());
}

#[test]
fn both_window_bounds_are_inclusive_and_a_family_narrows_the_rows() {
    let engine = engine_with(&[
        ("a", FIRST, body("a", "Ride", 1.0, None, 1.0)),
        ("b", FIRST + DAY, body("b", "Run", 1.0, None, 1.0)),
        ("c", FIRST + 2 * DAY, body("c", "Ride", 1.0, None, 1.0)),
        ("d", FIRST + 3 * DAY, body("d", "Ride", 1.0, None, 1.0)),
    ]);

    let all = activity_columns(&engine.db, FIRST, FIRST + 2 * DAY, &[], None).unwrap();
    assert_eq!(all.ids, ["a", "b", "c"]);

    let rides = activity_columns(
        &engine.db,
        FIRST,
        FIRST + 3 * DAY,
        &[FfiSportFamily::Ride],
        None,
    )
    .unwrap();
    assert_eq!(rides.ids, ["a", "c", "d"]);
    assert_eq!(rides.matched_count, 3);
}

#[test]
fn a_trend_through_pairs_on_a_known_line_answers_its_slope_and_intercept() {
    // load = 2 * distance_km + 5
    let engine = engine_with(&[
        ("a", FIRST, body("a", "Ride", 10_000.0, None, 25.0)),
        ("b", FIRST + DAY, body("b", "Ride", 20_000.0, None, 45.0)),
        (
            "c",
            FIRST + 2 * DAY,
            body("c", "Ride", 30_000.0, None, 65.0),
        ),
    ]);

    let got = activity_columns(
        &engine.db,
        FIRST,
        FIRST + 2 * DAY,
        &[],
        pair(FfiActivityColumn::Distance, FfiActivityColumn::Load),
    )
    .unwrap();

    let trend = got.trend.expect("trend");
    assert!((trend.slope - 0.002).abs() < 1e-12, "{}", trend.slope);
    assert!((trend.intercept - 5.0).abs() < 1e-9, "{}", trend.intercept);
    assert!(trend.spread.abs() < 1e-9);
    assert_eq!(trend.rows, 3);
}

#[test]
fn one_row_with_both_figures_answers_no_trend() {
    let engine = engine_with(&[
        ("a", FIRST, body("a", "Ride", 10_000.0, Some(200.0), 25.0)),
        ("b", FIRST + DAY, body("b", "Ride", 20_000.0, None, 45.0)),
    ]);

    let got = activity_columns(
        &engine.db,
        FIRST,
        FIRST + DAY,
        &[],
        pair(FfiActivityColumn::AveragePower, FfiActivityColumn::Load),
    )
    .unwrap();

    assert!(got.trend.is_none());
}

#[test]
fn rows_past_the_cap_keep_the_newest_and_count_them_all() {
    let rows: Vec<(String, i64, String)> = (0..MAX_ROWS as i64 + 3)
        .map(|n| {
            (
                format!("r{n:05}"),
                FIRST + n,
                body(&format!("r{n:05}"), "Ride", 1.0, None, 1.0),
            )
        })
        .collect();
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine.upsert_activity_bodies(&rows).unwrap();

    let got = activity_columns(&engine.db, FIRST, FIRST + MAX_ROWS as i64 + 3, &[], None).unwrap();

    assert_eq!(got.ids.len(), MAX_ROWS);
    assert_eq!(got.matched_count, MAX_ROWS as u32 + 3);
    assert_eq!(got.ids[0], "r00003");
    assert_eq!(got.ids.last().unwrap(), &format!("r{:05}", MAX_ROWS + 2));
}

#[test]
fn a_line_through_two_points_has_no_spread_and_one_x_has_no_line() {
    let line = fit_line(&[(0.0, 1.0), (2.0, 5.0)]).unwrap();
    assert_eq!((line.slope, line.intercept, line.spread), (2.0, 1.0, 0.0));
    assert!(fit_line(&[(1.0, 1.0), (1.0, 5.0)]).is_none());
    assert!(fit_line(&[(1.0, 1.0)]).is_none());
}

/// Cost of the read over 2,000 stored bodies of the size a synced library
/// holds, against the 100 ms a tap allows. Ignored by default; run in release
/// on a quiet machine, twice:
///   cargo test --release -p veloqrs --lib activity_columns_cost -- --ignored --nocapture
#[test]
#[ignore = "measurement"]
fn activity_columns_cost_over_two_thousand_bodies() {
    let padding = "x".repeat(6_000);
    let rows: Vec<(String, i64, String)> = (0..2_000i64)
        .map(|n| {
            let id = format!("i{n:05}");
            let raw = body(&id, "Ride", 10_000.0 + n as f64, Some(180.0), 50.0);
            let raw = raw.replacen('{', &format!(r#"{{"pad":"{padding}","#), 1);
            (id, FIRST + n * 3_600, raw)
        })
        .collect();
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine.upsert_activity_bodies(&rows).unwrap();
    let pair = pair(FfiActivityColumn::Distance, FfiActivityColumn::Load);

    for _ in 0..2 {
        let started = std::time::Instant::now();
        let got = activity_columns(&engine.db, FIRST, FIRST + 2_000 * 3_600, &[], pair).unwrap();
        eprintln!("activity_columns 2000 rows: {:?}", started.elapsed());
        assert_eq!(got.ids.len(), 2_000);
    }
}
