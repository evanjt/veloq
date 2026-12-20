use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::params;

use super::super::codec;
use super::tests::engine_with_null_laps;

struct StreamReads {
    times: Arc<AtomicUsize>,
    series_data: Arc<AtomicUsize>,
}

fn count_stream_reads(engine: &mut super::PersistentEngine) -> StreamReads {
    engine.db.flush_prepared_statement_cache();
    let reads = StreamReads {
        times: Arc::new(AtomicUsize::new(0)),
        series_data: Arc::new(AtomicUsize::new(0)),
    };
    let times = Arc::clone(&reads.times);
    let series_data = Arc::clone(&reads.series_data);
    engine
        .db
        .authorizer(Some(move |context: AuthContext<'_>| {
            if let AuthAction::Read {
                table_name,
                column_name,
                ..
            } = context.action
            {
                if table_name == "time_streams" && column_name == "times" {
                    times.fetch_add(1, Ordering::Relaxed);
                }
                if table_name == "activity_streams" && column_name == "data" {
                    series_data.fetch_add(1, Ordering::Relaxed);
                }
            }
            Authorization::Allow
        }))
        .unwrap();
    reads
}

fn stop_counting(engine: &mut super::PersistentEngine) {
    engine
        .db
        .authorizer(None::<fn(AuthContext<'_>) -> Authorization>)
        .unwrap();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_backfill_strapless_second_pass_skips_time_stream() {
    let mut engine = engine_with_null_laps(3);
    assert_eq!(engine.backfill_null_lap_times().unwrap(), 3);

    let reads = count_stream_reads(&mut engine);

    assert_eq!(engine.backfill_null_lap_times().unwrap(), 0);
    stop_counting(&mut engine);
    assert_eq!(reads.times.load(Ordering::Relaxed), 0);
    assert_eq!(reads.series_data.load(Ordering::Relaxed), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_backfill_late_heart_rate_skips_filled_time_stream() {
    let mut engine = engine_with_null_laps(2);
    assert_eq!(engine.backfill_null_lap_times().unwrap(), 2);
    let values = vec![Some(150.0); 8];
    let blob = codec::encode_series(&values, codec::series_scale("heartrate"));
    engine
        .db
        .execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES ('a1', 'heartrate', ?, 8)",
            params![blob],
        )
        .unwrap();
    let reads = count_stream_reads(&mut engine);

    assert_eq!(engine.backfill_null_lap_times().unwrap(), 2);
    stop_counting(&mut engine);
    assert_eq!(reads.times.load(Ordering::Relaxed), 0);
    assert!(reads.series_data.load(Ordering::Relaxed) >= 1);
    let avg_hr: f64 = engine
        .db
        .query_row(
            "SELECT avg_hr FROM section_activities WHERE section_id = 's0'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(avg_hr, 150.0);
}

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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_backfill_dropout_lap_of_a_stream_is_not_decoded_again() {
    // (label, stream kind, value of the dropout lap)
    let cases = [
        (
            "test_backfill_dropout_lap_is_not_decoded_again",
            "heartrate",
            150.0,
        ),
        (
            "test_backfill_power_dropout_lap_is_not_decoded_again",
            "watts",
            200.0,
        ),
    ];
    for (label, kind, value) in cases {
        let mut engine = engine_with_null_laps(1);
        store_series(&engine, kind, dropout_series(value));
        engine.backfill_null_lap_times().unwrap();
        engine.backfill_null_lap_times().unwrap();
        let reads = count_stream_reads(&mut engine);

        assert_eq!(engine.backfill_null_lap_times().unwrap(), 0, "{label}");
        stop_counting(&mut engine);
        assert_eq!(reads.series_data.load(Ordering::Relaxed), 0, "{label}");
    }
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_backfill_untimeable_lap_does_not_reread_time_stream() {
    let mut engine = engine_with_null_laps(2);
    engine
        .store_time_stream("a1", &[0, 10, 20, 30, 40])
        .unwrap();
    engine.backfill_null_lap_times().unwrap();

    let reads = count_stream_reads(&mut engine);

    engine.backfill_null_lap_times().unwrap();
    engine.backfill_null_lap_times().unwrap();
    stop_counting(&mut engine);
    assert_eq!(reads.times.load(Ordering::Relaxed), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_backfill_untimeable_lap_is_retried_when_a_new_stream_lands() {
    let engine = engine_with_null_laps(1);
    engine
        .store_time_stream("a1", &[0, 10, 20, 30, 40])
        .unwrap();
    engine.backfill_null_lap_times().unwrap();

    engine
        .store_time_stream("a1", &[0, 10, 20, 30, 40, 50, 60, 70])
        .unwrap();

    assert_eq!(engine.backfill_null_lap_times().unwrap(), 1);
    let lap_time: f64 = engine
        .db
        .query_row("SELECT lap_time FROM section_activities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(lap_time, 70.0);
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
