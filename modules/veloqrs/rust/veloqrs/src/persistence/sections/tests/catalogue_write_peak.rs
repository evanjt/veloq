//! A catalogue write holds the stream series one chunk at a time.
//!
//! Scenario: a library of 450 rides, each with a heart rate and a power series
//! of 3,000 samples, all carried by one section. The whole library decodes to
//! about 43 MB of samples, so a write that keeps every series resident peaks
//! there.
//!
//! Expected behaviour: the peak live memory on the writing thread stays within
//! one and a half chunks of series, where the whole library would take three,
//! and each junction row still carries the mean of its own traversal.

use std::collections::HashMap;

use tracematch::{Direction, FrequentSection, GpsPoint, SectionPortion};

use crate::net::types::StreamDto;
use crate::persistence::PersistentEngine;

use super::STREAM_READ_CHUNK;

const RIDES: usize = 3 * STREAM_READ_CHUNK;
const SAMPLES: usize = 3_000;
const TRAVERSAL: u32 = 50;

fn track() -> Vec<GpsPoint> {
    (0..50)
        .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0005, 7.0))
        .collect()
}

fn heart_rate(ride: usize, sample: usize) -> Option<f64> {
    Some((60 + ride % 120 + sample % 7) as f64)
}

fn power(ride: usize, sample: usize) -> Option<f64> {
    Some((150 + ride % 200 + sample % 11) as f64)
}

fn ride_id(ride: usize) -> String {
    format!("r{ride:04}")
}

fn section(rides: &[String]) -> FrequentSection {
    FrequentSection {
        id: "s_library".to_string(),
        name: None,
        sport_type: "Ride".to_string(),
        polyline: track(),
        representative_activity_id: rides[0].clone(),
        representative_range: None,
        representative_reversed: false,
        activity_ids: rides.to_vec(),
        activity_portions: rides
            .iter()
            .map(|ride| SectionPortion {
                activity_id: ride.clone(),
                start_index: 0,
                end_index: TRAVERSAL,
                distance_meters: 2500.0,
                direction: Direction::Same,
            })
            .collect(),
        visit_count: rides.len() as u32,
        distance_meters: 2500.0,
        activity_traces: HashMap::new(),
        confidence: 0.8,
        observation_count: rides.len() as u32,
        average_spread: 10.0,
        point_density: vec![rides.len() as u32; 50],
        scale: Some("medium".to_string()),
        is_user_defined: false,
        stability: 1.0,
        version: 1,
        updated_at: None,
        created_at: None,
        elevation_gain_m: None,
        avg_grade_percent: None,
        enrichment: Default::default(),
        rank: None,
    }
}

fn library() -> (PersistentEngine, Vec<String>) {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let rides: Vec<String> = (0..RIDES).map(ride_id).collect();
    for (ride, id) in rides.iter().enumerate() {
        engine
            .add_activity(id.clone(), track(), "Ride".to_string())
            .unwrap();
        let hr = (0..SAMPLES).map(|s| heart_rate(ride, s)).collect();
        let watts = (0..SAMPLES).map(|s| power(ride, s)).collect();
        engine
            .store_activity_streams(
                id,
                &[
                    StreamDto {
                        kind: "heartrate".to_string(),
                        data: hr,
                        data2: None,
                        lists: None,
                    },
                    StreamDto {
                        kind: "watts".to_string(),
                        data: watts,
                        data2: None,
                        lists: None,
                    },
                ],
            )
            .unwrap();
    }
    (engine, rides)
}

fn mean(series: impl Iterator<Item = Option<f64>>) -> f64 {
    let present: Vec<f64> = series.flatten().collect();
    present.iter().sum::<f64>() / present.len() as f64
}

#[test]
fn the_catalogue_write_peaks_at_a_chunk_of_series_not_the_library() {
    let (mut engine, rides) = library();
    engine.sections = vec![section(&rides).into()];

    let ((), peak) = crate::test_alloc::peak_live_during(|| {
        engine.save_sections_with_events(&[]).unwrap();
    });

    // One chunk holds both series of every ride in it. The means map and the
    // decode of one series at a time sit on top of that.
    let one_chunk = STREAM_READ_CHUNK * 2 * SAMPLES * std::mem::size_of::<Option<f64>>();
    assert!(
        2 * peak < 3 * one_chunk,
        "the write held {peak} bytes of series live, against {one_chunk} for one chunk"
    );

    let (ride, hr, watts): (String, Option<f64>, Option<f64>) = engine
        .db
        .query_row(
            "SELECT activity_id, avg_hr, avg_power FROM section_activities
             WHERE section_id = 's_library' AND activity_id = ?1",
            [&rides[RIDES - 1]],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    assert_eq!(ride, rides[RIDES - 1]);
    let last = RIDES - 1;
    let expected_hr = mean((0..TRAVERSAL as usize).map(|s| heart_rate(last, s)));
    let expected_watts = mean((0..TRAVERSAL as usize).map(|s| power(last, s)));
    assert!(
        (hr.unwrap() - expected_hr).abs() < 1e-9,
        "heart rate {hr:?}"
    );
    assert!(
        (watts.unwrap() - expected_watts).abs() < 1e-9,
        "power {watts:?}"
    );
}

fn sized_library(rides: usize) -> (PersistentEngine, Vec<String>) {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let ids: Vec<String> = (0..rides).map(ride_id).collect();
    for (ride, id) in ids.iter().enumerate() {
        add_ride(&mut engine, ride, id, 100);
    }
    (engine, ids)
}

fn add_ride(engine: &mut PersistentEngine, ride: usize, id: &str, samples: usize) {
    engine
        .add_activity(id.to_string(), track(), "Ride".to_string())
        .unwrap();
    store_series(engine, id, ride, samples);
}

fn store_series(engine: &PersistentEngine, id: &str, ride: usize, samples: usize) {
    engine
        .store_activity_streams(
            id,
            &[
                StreamDto {
                    kind: "heartrate".to_string(),
                    data: (0..samples).map(|s| heart_rate(ride, s)).collect(),
                    data2: None,
                    lists: None,
                },
                StreamDto {
                    kind: "watts".to_string(),
                    data: (0..samples).map(|s| power(ride, s)).collect(),
                    data2: None,
                    lists: None,
                },
            ],
        )
        .unwrap();
}

fn decoded() -> usize {
    super::DECODED_SERIES.with(|n| n.replace(0))
}

fn stored_means(engine: &PersistentEngine, id: &str) -> (Option<f64>, Option<f64>) {
    engine
        .db
        .query_row(
            "SELECT avg_hr, avg_power FROM section_activities
             WHERE section_id = 's_library' AND activity_id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap()
}

fn window_means(ride: usize) -> (f64, f64) {
    (
        mean((0..TRAVERSAL as usize).map(|s| heart_rate(ride, s))),
        mean((0..TRAVERSAL as usize).map(|s| power(ride, s))),
    )
}

/// Scenario: a library already saved once gains one ride and is saved again.
/// Expected behaviour: only the new ride's two series are decoded, and every
/// row's means equal what a full rebuild would give.
#[test]
fn a_second_save_decodes_only_the_series_it_has_no_mean_for() {
    let (mut engine, mut rides) = sized_library(5);
    engine.sections = vec![section(&rides).into()];
    engine.save_sections_with_events(&[]).unwrap();
    assert_eq!(decoded(), 10);

    add_ride(&mut engine, 5, "r0005", 100);
    rides.push("r0005".to_string());
    engine.sections = vec![section(&rides).into()];
    engine.save_sections_with_events(&[]).unwrap();
    assert_eq!(decoded(), 2, "only the new ride's series are read");

    for (ride, id) in rides.iter().enumerate() {
        let (hr, watts) = stored_means(&engine, id);
        let (expected_hr, expected_watts) = window_means(ride);
        assert!((hr.unwrap() - expected_hr).abs() < 1e-9, "{id} hr {hr:?}");
        assert!(
            (watts.unwrap() - expected_watts).abs() < 1e-9,
            "{id} power {watts:?}"
        );
    }
}

/// Scenario: a ride's series is replaced between two saves.
/// Expected behaviour: its row takes the mean of the new series, and the other
/// rows keep theirs without a decode.
#[test]
fn a_replaced_series_is_measured_again() {
    let (mut engine, rides) = sized_library(3);
    engine.sections = vec![section(&rides).into()];
    engine.save_sections_with_events(&[]).unwrap();
    decoded();

    store_series(&engine, "r0001", 40, 100);
    engine.save_sections_with_events(&[]).unwrap();
    assert_eq!(decoded(), 2);

    let (hr, watts) = stored_means(&engine, "r0001");
    let (expected_hr, expected_watts) = window_means(40);
    assert!((hr.unwrap() - expected_hr).abs() < 1e-9, "hr {hr:?}");
    assert!(
        (watts.unwrap() - expected_watts).abs() < 1e-9,
        "power {watts:?}"
    );
}

/// Scenario: a ride was saved with no series, which then arrive.
/// Expected behaviour: the next save measures the row.
#[test]
fn a_series_that_arrives_later_is_picked_up() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .add_activity("r0000".to_string(), track(), "Ride".to_string())
        .unwrap();
    let rides = vec!["r0000".to_string()];
    engine.sections = vec![section(&rides).into()];
    engine.save_sections_with_events(&[]).unwrap();
    assert_eq!(stored_means(&engine, "r0000"), (None, None));

    store_series(&engine, "r0000", 7, 100);
    engine.save_sections_with_events(&[]).unwrap();
    let (hr, _) = stored_means(&engine, "r0000");
    assert!((hr.unwrap() - window_means(7).0).abs() < 1e-9);
}

/// Scenario: a ride's heart rate series is replaced and its power series is not.
/// Expected behaviour: the next save measures the heart rate again and keeps the
/// power mean it holds, decoding one series.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_replaced_heart_rate_series_keeps_the_power_mean() {
    let (mut engine, rides) = sized_library(3);
    engine.sections = vec![section(&rides).into()];
    engine.save_sections_with_events(&[]).unwrap();
    let (_, power_before) = stored_means(&engine, "r0001");
    decoded();

    engine
        .store_activity_streams(
            "r0001",
            &[StreamDto {
                kind: "heartrate".to_string(),
                data: (0..100).map(|s| heart_rate(40, s)).collect(),
                data2: None,
                lists: None,
            }],
        )
        .unwrap();
    engine.save_sections_with_events(&[]).unwrap();
    assert_eq!(decoded(), 1);

    let (hr, power) = stored_means(&engine, "r0001");
    assert!((hr.unwrap() - window_means(40).0).abs() < 1e-9, "hr {hr:?}");
    assert_eq!(power, power_before);
}
