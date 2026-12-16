//! Scenario: a page compares several activities of different length on one
//! grid, and draws each activity's stored best-figure curve.
//!
//! Expected behaviour: the grid runs from the earliest sample to the latest,
//! a line is NaN past its own end and across a gap, a value between two
//! samples is their interpolation, and an activity with no stored curve is
//! absent from the curves rather than zero.

use super::*;
use crate::persistence::PersistentEngine;

fn line(points: &[(f64, f64)]) -> Samples {
    Samples {
        xs: points.iter().map(|p| p.0).collect(),
        values: points.iter().map(|p| p.1).collect(),
    }
}

#[test]
fn the_grid_runs_from_the_earlier_start_to_the_later_end() {
    let short = line(&[(0.0, 1.0), (10.0, 2.0)]);
    let long = line(&[(5.0, 1.0), (30.0, 2.0)]);
    let xs = grid(&[&short, &long], 7);
    assert_eq!(xs, vec![0.0, 5.0, 10.0, 15.0, 20.0, 25.0, 30.0]);
}

#[test]
fn a_shorter_line_is_nan_outside_its_own_range() {
    let short = line(&[(0.0, 1.0), (10.0, 3.0)]);
    let grid = [-1.0, 0.0, 5.0, 10.0, 12.0];
    let values = resample(&short, &grid);
    assert!(values[0].is_nan());
    assert_eq!(&values[1..4], &[1.0, 2.0, 3.0]);
    assert!(values[4].is_nan());
}

#[test]
fn a_gap_in_a_line_is_not_bridged() {
    let gapped = line(&[
        (0.0, 1.0),
        (10.0, 1.0),
        (20.0, f64::NAN),
        (30.0, 5.0),
        (40.0, 5.0),
    ]);
    let values = resample(&gapped, &[10.0, 15.0, 20.0, 25.0, 30.0]);
    assert_eq!(values[0], 1.0);
    assert!(values[1].is_nan() && values[2].is_nan() && values[3].is_nan());
    assert_eq!(values[4], 5.0);
}

#[test]
fn a_non_finite_x_breaks_the_line_like_a_non_finite_value() {
    let broken = line(&[(0.0, 1.0), (f64::NAN, 2.0), (20.0, 3.0), (30.0, 4.0)]);
    let values = resample(&broken, &[0.0, 10.0, 25.0]);
    assert_eq!(values[0], 1.0);
    assert!(values[1].is_nan());
    assert_eq!(values[2], 3.5);
}

#[test]
fn lines_with_no_sample_make_an_empty_grid_and_a_point_range_one_point() {
    let empty = line(&[(0.0, f64::NAN)]);
    assert!(grid(&[&empty], 100).is_empty());
    let point = line(&[(4.0, 9.0)]);
    assert_eq!(grid(&[&point], 100), vec![4.0]);
    assert_eq!(resample(&point, &[4.0]), vec![9.0]);
}

fn stream(kind: &str, data: Vec<f64>) -> crate::net::types::StreamDto {
    crate::net::types::StreamDto {
        kind: kind.into(),
        data: data.into_iter().map(Some).collect(),
        data2: None,
        lists: None,
    }
}

fn add_activity(engine: &PersistentEngine, id: &str) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, 'Ride', 0, 0, 0, 0, 1700000000, ?1, 0, 0)",
            rusqlite::params![id],
        )
        .unwrap();
}

fn ride(engine: &PersistentEngine, id: &str, secs: usize, watts: f64) {
    add_activity(engine, id);
    engine
        .store_trackless_streams(
            id,
            &[
                stream("time", (0..secs).map(|t| t as f64).collect()),
                stream("watts", vec![watts; secs]),
            ],
        )
        .unwrap();
}

fn ask(ids: &[&str]) -> FfiLinkCompareSeriesAsk {
    FfiLinkCompareSeriesAsk {
        ids: ids.iter().map(|id| id.to_string()).collect(),
        axis: FfiLinkCompareAxis::Time,
        types: vec![FfiLinkCompareType::Watts],
        points: 11,
    }
}

#[test]
fn two_stored_rides_of_different_length_share_one_grid() {
    let engine = PersistentEngine::in_memory().unwrap();
    ride(&engine, "short", 11, 100.0);
    ride(&engine, "long", 21, 200.0);
    let answer = compare_series(&engine.db, &ask(&["short", "long"])).unwrap();
    assert_eq!(answer.xs.len(), 11);
    assert_eq!(answer.xs[0], 0.0);
    assert_eq!(answer.xs[10], 20.0);
    let [short, long] = &answer.activities[..] else {
        panic!("two activities");
    };
    assert_eq!(short.id, "short");
    let short = &short.lines[0].values;
    assert_eq!(short[5], 100.0);
    assert!(short[10].is_nan());
    assert_eq!(long.lines[0].values[10], 200.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_with_no_streams_is_a_run_of_nan() {
    let engine = PersistentEngine::in_memory().unwrap();
    ride(&engine, "held", 11, 100.0);
    let answer = compare_series(&engine.db, &ask(&["held", "ghost"])).unwrap();
    assert!(
        answer.activities[1].lines[0]
            .values
            .iter()
            .all(|v| v.is_nan())
    );
}

fn store_curve(engine: &PersistentEngine, id: &str, kind: &str, points: Vec<f32>) {
    add_activity(engine, id);
    let blob = crate::persistence::codec::serialize(&points).unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_curves (activity_id, kind, points) VALUES (?1, ?2, ?3)",
            rusqlite::params![id, kind, blob],
        )
        .unwrap();
}

#[test]
fn an_activity_with_no_stored_curve_is_absent_not_zero() {
    let engine = PersistentEngine::in_memory().unwrap();
    let mut points = vec![0.0_f32; 61];
    points[0] = 800.0;
    points[4] = 700.0;
    store_curve(&engine, "has", "power", points);
    store_curve(&engine, "empty", "power", Vec::new());
    add_activity(&engine, "none");
    let answer = compare_curves(
        &engine.db,
        &FfiLinkCompareCurvesAsk {
            ids: vec!["has".into(), "empty".into(), "none".into()],
            kind: FfiLinkCurveKind::Power,
        },
    )
    .unwrap();
    assert_eq!(answer.curves.len(), 1);
    let curve = &answer.curves[0];
    assert_eq!(curve.id, "has");
    assert_eq!(curve.xs[4], 5.0);
    assert_eq!(curve.values[4], 700.0);
    assert!(curve.values[5].is_nan());
}

#[test]
fn a_curve_of_the_other_kind_is_not_read() {
    let engine = PersistentEngine::in_memory().unwrap();
    store_curve(&engine, "runner", "pace", vec![30.0; 20]);
    let answer = compare_curves(
        &engine.db,
        &FfiLinkCompareCurvesAsk {
            ids: vec!["runner".into()],
            kind: FfiLinkCurveKind::Power,
        },
    )
    .unwrap();
    assert!(answer.curves.is_empty());
}
