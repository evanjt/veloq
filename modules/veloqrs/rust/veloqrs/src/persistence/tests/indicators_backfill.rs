use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use rusqlite::params;

use super::tests::engine_with_null_laps;

fn store_series(engine: &super::PersistentEngine, kind: &str, values: Vec<Option<f64>>) {
    engine
        .store_activity_streams(
            "a1",
            &[crate::net::types::StreamDto {
                kind: kind.to_string(),
                data: values,
                data2: None,
                lists: None,
            }],
        )
        .unwrap();
}

fn dropout_series(value: f64) -> Vec<Option<f64>> {
    let mut series = vec![None; 8];
    series[0] = Some(value);
    series
}

#[test]
fn test_backfill_dropout_lap_is_filled_when_the_series_is_replaced() {
    let engine = engine_with_null_laps(1);
    store_series(&engine, "heartrate", dropout_series(150.0));
    engine.backfill_null_lap_times().unwrap();
    engine.backfill_null_lap_times().unwrap();

    store_series(&engine, "heartrate", vec![Some(140.0); 8]);

    assert_eq!(engine.backfill_null_lap_times().unwrap(), 1);
    let avg_hr: f64 = engine
        .db
        .query_row(
            "SELECT avg_hr FROM section_activities WHERE section_id = 's0'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(avg_hr, 140.0);
}

/// A library of `rides` strapless rides over `s0`, each timed by a pass, then
/// one more ride stored with its lap untimed. Returns the steps the next pass
/// takes, which times that one lap.
fn steps_to_time_one_new_lap(rides: usize) -> usize {
    let mut engine = engine_with_null_laps(1);
    let coords: Vec<tracematch::GpsPoint> = (0..8)
        .map(|i| tracematch::GpsPoint {
            latitude: 46.2 + f64::from(i) * 0.001,
            longitude: 7.3,
            elevation: None,
        })
        .collect();
    let store_ride = |engine: &mut super::PersistentEngine, id: &str| {
        engine
            .add_activity(id.to_string(), coords.clone(), "Ride".to_string())
            .unwrap();
        engine
            .store_time_stream(id, &[0, 10, 20, 30, 40, 50, 60, 70])
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters)
                 VALUES ('s0', ?, 'same', 1, 8, 400.0)",
                params![id],
            )
            .unwrap();
    };
    for n in 0..rides {
        store_ride(&mut engine, &format!("r{n}"));
    }
    assert_eq!(engine.backfill_null_lap_times().unwrap(), rides + 1);
    store_ride(&mut engine, "new");

    let steps = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&steps);
    engine
        .db
        .progress_handler(
            1,
            Some(move || {
                counted.fetch_add(1, Ordering::Relaxed);
                false
            }),
        )
        .unwrap();
    assert_eq!(engine.backfill_null_lap_times().unwrap(), 1);
    engine.db.progress_handler(1, None::<fn() -> bool>).unwrap();
    steps.load(Ordering::Relaxed)
}

/// Scenario: every ride in a library without a heart-rate strap keeps a lap
/// with no heart rate for good, and the pass that times a new ride's lap ran
/// on every store.
///
/// Expected behaviour: the pass reads the laps of the ride that was stored,
/// not every lap of the library, so it takes the same steps whatever the
/// library holds.
#[test]
fn timing_a_new_lap_costs_the_same_in_a_larger_library() {
    let small = steps_to_time_one_new_lap(10);
    let large = steps_to_time_one_new_lap(40);
    assert!(
        large as f64 <= small as f64 * 1.2,
        "timing one new lap took {large} steps beside 40 rides and {small} beside 10"
    );
}
