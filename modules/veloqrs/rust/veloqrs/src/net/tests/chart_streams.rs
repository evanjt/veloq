use super::*;
use crate::persistence::codec::decode_polyline;

fn floats(bytes: &[u8]) -> Vec<f64> {
    assert_eq!(bytes.len() % 8, 0, "a float buffer is whole samples");
    bytes
        .as_chunks::<8>()
        .0
        .iter()
        .map(|&c| f64::from_le_bytes(c))
        .collect()
}

fn same(actual: &[f64], expected: &[f64]) {
    assert_eq!(actual.len(), expected.len());
    for (a, e) in actual.iter().zip(expected) {
        assert!(
            a.to_bits() == e.to_bits() || (a.is_nan() && e.is_nan()),
            "{a} != {e}"
        );
    }
}

const RIDE: &str = r#"[
    {"type":"time","data":[0,1,2,3]},
    {"type":"latlng","data":[46.5,null,46.7,46.8],"data2":[7.1,7.2,7.3,7.4]},
    {"type":"altitude","data":[400.5,401.0,402.0,403.0]},
    {"type":"heartrate","data":[120,125,null,135]},
    {"type":"watts","data":[200,210,220,230]},
    {"type":"cadence","data":[80,81,82,83]},
    {"type":"velocity_smooth","data":[5.0,5.5,6.0,6.5]},
    {"type":"distance","data":[0,5.5,11.5,18]},
    {"type":"grade_smooth","data":[0.5,0.6,0.7,0.8]},
    {"type":"temp","data":[15,15,16,16]},
    {"type":"w_bal","data":[20000,19900,19800,19700]},
    {"type":"ga_velocity","data":[4.0,0,null,5.0]}
]"#;

/// Scenario: a full ride body is read for the detail charts.
///
/// Expected behaviour: every series arrives as floats in the index space the
/// coordinates leave, the sample with no coordinate is gone from all of them,
/// a null reads as NaN, and grade-adjusted pace is minutes per kilometre.
#[test]
fn every_series_crosses_in_one_index_space() {
    let streams = chart_streams_from_body(RIDE, "Ride").expect("a stream array");

    let track = decode_polyline(&streams.latlng).expect("the engine's track encoding");
    let coordinates: Vec<(f64, f64)> = track.iter().map(|p| (p.latitude, p.longitude)).collect();
    assert_eq!(coordinates, vec![(46.5, 7.1), (46.7, 7.3), (46.8, 7.4)]);

    same(&floats(&streams.time), &[0.0, 2.0, 3.0]);
    same(&floats(&streams.altitude), &[400.5, 402.0, 403.0]);
    same(&floats(&streams.heartrate), &[120.0, f64::NAN, 135.0]);
    same(&floats(&streams.watts), &[200.0, 220.0, 230.0]);
    same(&floats(&streams.cadence), &[80.0, 82.0, 83.0]);
    same(&floats(&streams.velocity_smooth), &[5.0, 6.0, 6.5]);
    same(&floats(&streams.distance), &[0.0, 11.5, 18.0]);
    // The recorded climb over the whole 18 m, not upstream's grade.
    let grade = (403.0 - 400.5) / 18.0 * 100.0;
    same(&floats(&streams.grade_smooth), &[grade; 3]);
    same(&floats(&streams.temp), &[15.0, 16.0, 16.0]);
    same(&floats(&streams.wbal), &[20000.0, 19800.0, 19700.0]);
    same(
        &floats(&streams.gap),
        &[1000.0 / 4.0 / 60.0, f64::NAN, 1000.0 / 5.0 / 60.0],
    );
}

/// Expected behaviour: the buffers hold the values exactly, not a rounded
/// copy, and are little-endian whatever the host is.
#[test]
fn values_are_exact_little_endian_floats() {
    let samples: Vec<f64> = (0..20_000).map(|i| f64::from(i) / 100.0).collect();
    let body = serde_json::to_string(&serde_json::json!([
        {"type": "watts", "data": samples}
    ]))
    .unwrap();
    let streams = chart_streams_from_body(&body, "Ride").unwrap();
    assert_eq!(streams.watts.len(), samples.len() * 8);
    assert_eq!(&streams.watts[..8], &samples[0].to_le_bytes());
    same(&floats(&streams.watts), &samples);
}

fn unpacked(bytes: &[u8]) -> Vec<f64> {
    if bytes.is_empty() {
        return Vec::new();
    }
    crate::persistence::codec::decode_series(bytes)
        .expect("a stored-form series")
        .into_iter()
        .map(|sample| sample.unwrap_or(f64::NAN))
        .collect()
}

fn within(actual: &[f64], expected: &[f64], half_step: f64) {
    assert_eq!(actual.len(), expected.len());
    for (a, e) in actual.iter().zip(expected) {
        assert!(
            (a.is_nan() && e.is_nan()) || (a - e).abs() <= half_step + 1e-9,
            "{a} != {e}"
        );
    }
}

/// Scenario: the same body is answered as float runs and as stored-form series.
///
/// Expected behaviour: every packed series decodes to the samples the float
/// answer carries, to the step its scale records, gaps stay gaps, the track is
/// the same bytes, and a series the body lacks stays an empty buffer.
#[test]
fn the_packed_answer_decodes_to_the_float_answer() {
    let floats_answer = chart_streams_in_shape(RIDE, "Ride", false).expect("a stream array");
    let packed = chart_streams_in_shape(RIDE, "Ride", true).expect("a stream array");
    assert_eq!(packed.latlng, floats_answer.latlng);
    let pairs: [(&str, &[u8], &[u8]); 11] = [
        ("time", &packed.time, &floats_answer.time),
        ("altitude", &packed.altitude, &floats_answer.altitude),
        ("heartrate", &packed.heartrate, &floats_answer.heartrate),
        ("watts", &packed.watts, &floats_answer.watts),
        ("cadence", &packed.cadence, &floats_answer.cadence),
        (
            "velocity_smooth",
            &packed.velocity_smooth,
            &floats_answer.velocity_smooth,
        ),
        ("distance", &packed.distance, &floats_answer.distance),
        (
            "grade_smooth",
            &packed.grade_smooth,
            &floats_answer.grade_smooth,
        ),
        ("temp", &packed.temp, &floats_answer.temp),
        ("wbal", &packed.wbal, &floats_answer.wbal),
        ("gap", &packed.gap, &floats_answer.gap),
    ];
    for (field, packed, as_floats) in pairs {
        within(
            &unpacked(packed),
            &floats(as_floats),
            0.5 / packed_scale(field),
        );
    }
}

/// Expected behaviour: a series the body lacks is empty in both shapes, an
/// all-gap series stays present and all gaps, and a long steady series is far
/// smaller packed than as floats.
#[test]
fn packed_absent_and_all_gap_series_and_the_size() {
    let body = r#"[{"type":"time","data":[0,1,2]},{"type":"heartrate","data":[null,null,null]}]"#;
    let packed = chart_streams_in_shape(body, "Ride", true).unwrap();
    assert!(packed.watts.is_empty());
    assert!(unpacked(&packed.heartrate).iter().all(|v| v.is_nan()));
    assert_eq!(unpacked(&packed.heartrate).len(), 3);

    let samples: Vec<String> = (0..3600).map(|i| (140 + i % 7).to_string()).collect();
    let steady = format!(
        r#"[{{"type":"time","data":[{}]}},{{"type":"heartrate","data":[{}]}}]"#,
        (0..3600)
            .map(|i| i.to_string())
            .collect::<Vec<_>>()
            .join(","),
        samples.join(",")
    );
    let packed = chart_streams_in_shape(&steady, "Ride", true).unwrap();
    let as_floats = chart_streams_in_shape(&steady, "Ride", false).unwrap();
    assert!(packed.heartrate.len() * 2 < as_floats.heartrate.len());
    assert!(packed.time.len() * 2 < as_floats.time.len());
}
