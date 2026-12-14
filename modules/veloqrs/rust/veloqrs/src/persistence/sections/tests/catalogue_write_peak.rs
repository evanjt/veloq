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
        scale: Some(tracematch::sections::ScaleName::Medium),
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
