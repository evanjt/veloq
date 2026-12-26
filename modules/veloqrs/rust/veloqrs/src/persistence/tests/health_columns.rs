//! Scenario: a session's canonical text is stored as columns and must come back
//! byte for byte.

use super::*;
use crate::persistence::health_session::canonical_text;

fn reading(start_ms: i64, value: f64) -> HealthReading {
    HealthReading {
        start_ms,
        end_ms: Some(start_ms.wrapping_add(1000)),
        value,
    }
}

/// Every series filled, with optional fields present on some readings only.
fn full_session() -> HealthSession {
    let route = (0..60)
        .map(|i| HealthRoutePoint {
            time_ms: 1_700_000_000_000 + i * 1000,
            lat: 46.5 + i as f64 * 0.000_013,
            lon: 7.25 - i as f64 * 0.000_021,
            altitude: (i % 5 != 0).then_some(500.0 + i as f64 * 0.25),
            horizontal_accuracy: Some(3.0 + (i % 4) as f64),
            vertical_accuracy: (i % 2 == 0).then_some(-1.0),
            speed: Some(6.0 + (i as f64 * 0.1).sin()),
            course: None,
            speed_accuracy: Some(0.5),
            course_accuracy: (i % 7 == 0).then_some(12.5),
        })
        .collect();
    HealthSession {
        record_id: "rec-1".into(),
        kind: "BIKING".into(),
        start_unix: 1_700_000_000,
        end_unix: Some(1_700_000_060),
        utc_offset_secs: Some(3600),
        end_utc_offset_secs: Some(7200),
        writing_app: Some("com.example.recorder".into()),
        device: Some(HealthDevice {
            manufacturer: Some("Acme".into()),
            model: None,
            kind: Some("watch".into()),
        }),
        route,
        heart_rate: (0..60)
            .map(|i| reading(1_700_000_000_000 + i * 1000, 120.0 + (i % 11) as f64))
            .collect(),
        power: (0..60)
            .map(|i| reading(1_700_000_000_000 + i * 1000, 200.0 + (i % 13) as f64 * 2.5))
            .collect(),
        speed: (0..60)
            .map(|i| HealthReading {
                start_ms: 1_700_000_000_000 + i * 1000,
                end_ms: None,
                value: 7.0 + i as f64 * 0.01,
            })
            .collect(),
        cadence: (0..60)
            .map(|i| HealthCadenceReading {
                start_ms: 1_700_000_000_000 + i * 1000,
                end_ms: Some(1_700_000_001_000 + i * 1000),
                value: 80.0 + (i % 3) as f64,
                record_type: (i % 2 == 0).then(|| "cycling".to_string()),
            })
            .collect(),
        distance: (0..60)
            .map(|i| HealthDistance {
                start_ms: 1_700_000_000_000 + i * 1000,
                end_ms: 1_700_000_001_000 + i * 1000,
                metres: 7.25 + i as f64 * 0.001,
            })
            .collect(),
        laps: vec![
            HealthLap {
                start_unix: 1_700_000_000,
                elapsed_secs: 30.5,
                distance: Some(210.0),
                start_ms: Some(1_700_000_000_000),
                end_ms: None,
            },
            HealthLap {
                start_unix: 1_700_000_030,
                elapsed_secs: 29.5,
                distance: None,
                start_ms: None,
                end_ms: Some(1_700_000_060_000),
            },
        ],
        samples: Vec::new(),
        changed: None,
        by_app: Vec::new(),
    }
}

fn round_trip(session: &HealthSession) {
    let text = canonical_text(session).expect("canonical");
    let packed = encode(&text).expect("encoded");
    assert_eq!(decode(&packed).unwrap(), text.as_bytes());
}

#[test]
fn a_session_with_every_series_comes_back_as_its_text() {
    round_trip(&full_session());
}

#[test]
fn doubles_that_decimals_cannot_hold_come_back_bit_for_bit() {
    let mut s = full_session();
    let odd = [
        0.1 + 0.2,
        1e-320,
        f64::MAX,
        f64::MIN_POSITIVE,
        -0.0,
        0.0,
        1e15,
        123_456_789.012_345_68,
        9_007_199_254_740_993.0,
        1.0 / 3.0,
    ];
    s.power = odd
        .iter()
        .enumerate()
        .map(|(i, v)| reading(i as i64 * 1000, *v))
        .collect();
    round_trip(&s);
}

fn golden_dir() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/health_columns")
}

/// Scenario: containers written once are kept, so a later decoder that cannot
/// read them fails here before it fails on a stored body.
#[test]
fn stored_containers_decode_to_their_texts() {
    let dir = golden_dir();
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "columns"))
        .collect();
    names.sort();
    assert!(!names.is_empty());
    for path in names {
        let text = std::fs::read(path.with_extension("json")).unwrap();
        let container = std::fs::read(&path).unwrap();
        assert_eq!(decode(&container).unwrap(), text, "{}", path.display());
    }
}
