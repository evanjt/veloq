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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_with_one_series_and_an_empty_series_comes_back() {
    round_trip(&HealthSession {
        record_id: "r".into(),
        kind: "WALKING".into(),
        start_unix: 5,
        heart_rate: vec![reading(5_000, 90.0)],
        ..HealthSession::default()
    });
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_single_reading_in_every_series_comes_back() {
    let mut s = full_session();
    s.route.truncate(1);
    s.heart_rate.truncate(1);
    s.power.truncate(1);
    s.speed.truncate(1);
    s.cadence.truncate(1);
    s.distance.truncate(1);
    s.laps.truncate(1);
    round_trip(&s);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn times_that_go_backwards_and_negative_values_come_back() {
    let mut s = full_session();
    s.heart_rate = vec![
        reading(9_000_000, 70.0),
        reading(1_000, 71.0),
        reading(i64::MAX - 5, 72.0),
        reading(i64::MIN + 5, -73.0),
    ];
    s.route[3].horizontal_accuracy = Some(-1.0);
    s.start_unix = -42;
    round_trip(&s);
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_decimal_column_is_smaller_than_the_planes_of_the_same_values() {
    let mut whole = Vec::new();
    let values: Vec<f64> = (0..400).map(|i| 100.0 + (i % 50) as f64 * 0.5).collect();
    put_doubles(&mut whole, &values);
    assert_eq!(whole[0], MODE_DECIMAL);
    assert!(whole.len() < values.len() * 2, "{} bytes", whole.len());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_text_that_is_not_in_canonical_key_order_still_encodes_and_rebuilds_canonically() {
    let text = canonical_text(&full_session()).unwrap();
    let mut value: serde_json::Value = serde_json::from_str(&text).unwrap();
    let object = value.as_object_mut().unwrap();
    let kind = object.remove("kind").unwrap();
    let mut reordered = serde_json::Map::new();
    reordered.insert("kind".into(), kind);
    reordered.extend(object.clone());
    let reordered = serde_json::to_string(&reordered).unwrap();
    assert_ne!(reordered, text);
    // The rebuilt text is the canonical one, so a keeper comparing it with the
    // input finds a mismatch and stores deflate.
    let rebuilt = decode(&encode(&reordered).unwrap()).unwrap();
    assert_eq!(rebuilt, text.as_bytes());
    assert_ne!(rebuilt, reordered.as_bytes());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn text_that_is_not_a_session_does_not_encode() {
    assert!(encode("not json").is_none());
    assert!(encode("[1,2]").is_none());
    assert!(
        encode(r#"{"recordId":"r","kind":"k","startUnix":1,"samples":[{"unix":1}]}"#).is_none()
    );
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

/// Writes the golden containers from the sessions above:
/// `HEALTH_COLUMNS_WRITE=1 cargo test health_columns::tests::write_goldens`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn write_goldens() {
    if std::env::var_os("HEALTH_COLUMNS_WRITE").is_none() {
        return;
    }
    let mut odd = full_session();
    odd.power = [0.1 + 0.2, 1e-320, -0.0, f64::MAX, 1.0 / 3.0]
        .iter()
        .enumerate()
        .map(|(i, v)| reading(i as i64 * 1000 - 2000, *v))
        .collect();
    std::fs::create_dir_all(golden_dir()).unwrap();
    for (name, session) in [("full", full_session()), ("odd_doubles", odd)] {
        let text = canonical_text(&session).unwrap();
        let path = golden_dir().join(name);
        std::fs::write(path.with_extension("json"), &text).unwrap();
        std::fs::write(path.with_extension("columns"), encode(&text).unwrap()).unwrap();
    }
}

#[cfg(any(test, feature = "vault"))]
mod damage {
    use super::*;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_truncated_or_flipped_container_is_an_error_never_another_text() {
        let text = canonical_text(&full_session()).unwrap();
        let packed = encode(&text).unwrap();
        for len in 0..packed.len() {
            assert!(decode(&packed[..len]).is_err(), "cut at {len}");
        }
        for at in (0..packed.len()).step_by(7) {
            for bit in [0x01u8, 0x80] {
                let mut damaged = packed.clone();
                damaged[at] ^= bit;
                match decode(&damaged) {
                    Err(_) => {}
                    Ok(back) => assert_eq!(back, text.as_bytes(), "byte {at} bit {bit}"),
                }
            }
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_count_no_payload_could_hold_allocates_nothing_and_errors() {
        let mut payload = Vec::new();
        write_head(&mut payload, &HealthSession::default());
        // Head wrote six zero counts at its end; replace the route count.
        let at = payload.len() - 6;
        payload.truncate(at);
        write_varint(&mut payload, u64::MAX >> 1);
        let packed = frame(&payload);
        assert!(decode(&packed).is_err());
    }
}
