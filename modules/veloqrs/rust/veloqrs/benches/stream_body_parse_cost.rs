//! What parsing a stream body costs, measured on a body of the `StreamDto`
//! shape the sync path parses.
//!
//! `float_roundtrip` is enabled for `serde_json` across the workspace
//! (`modules/veloqrs/rust/Cargo.toml`), so every `serde_json::from_slice` of a
//! `Vec<StreamDto>` pays for it. The cost depends on how many digits each
//! number carries, so the body is measured at two precisions: full `f64`
//! values, whose shortest text runs to 16 or 17 significant digits, and values
//! rounded to four decimal places. Those two bracket the effect on a real body.
//!
//! The binary also counts how many 17-digit strings `serde_json` parses to a
//! different `f64` than `str::parse` does, so a build can be read as having the
//! feature on or off without knowing which it was.
//!
//! Run: `cargo bench --bench stream_body_parse_cost -p veloqrs`

use std::hint::black_box;
use std::time::Instant;

use veloqrs::net::types::StreamDto;

/// Numeric streams in one body, before `latlng`.
const KINDS: &[&str] = &[
    "time",
    "distance",
    "altitude",
    "heartrate",
    "cadence",
    "watts",
    "velocity_smooth",
    "temp",
    "grade_smooth",
];

/// Samples per stream, and parses timed per sample. 3,600 is one hour at 1 Hz,
/// 14,400 is four hours.
const CASES: &[(usize, usize)] = &[(3_600, 40), (14_400, 10)];

/// Timed samples per case. The median is reported with the minimum.
const SAMPLES: usize = 15;

/// Strings checked against `str::parse`.
const ROUNDTRIP_CHECKS: usize = 10_000;

/// Xorshift generator, so every run times the same bytes.
struct Rng(u64);

impl Rng {
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    /// A value in `[0, 1)` with the full 53 bits of an `f64` mantissa.
    fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[derive(Clone, Copy)]
enum Precision {
    /// The values as computed, with no rounding.
    Full,
    /// Rounded to four decimal places.
    Short,
}

impl Precision {
    fn apply(self, value: f64) -> f64 {
        match self {
            Precision::Full => value,
            Precision::Short => (value * 10_000.0).round() / 10_000.0,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Precision::Full => "full",
            Precision::Short => "4dp",
        }
    }
}

/// One body: a stream per kind in `KINDS`, then `latlng` with lat in `data`
/// and lng in `data2`. Roughly one sample in 500 is null, as a gap is on the
/// wire.
fn body(samples: usize, precision: Precision) -> Vec<StreamDto> {
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let mut columns: Vec<Vec<Option<f64>>> = vec![Vec::with_capacity(samples); KINDS.len()];
    let mut lat_column = Vec::with_capacity(samples);
    let mut lng_column = Vec::with_capacity(samples);

    let mut distance = 0.0_f64;
    let mut altitude = 150.0_f64;
    let mut lat = 46.5190_f64;
    let mut lng = 6.5668_f64;

    for i in 0..samples {
        let speed = 6.0 + 6.0 * rng.unit();
        distance += speed;
        altitude += rng.unit() - 0.5;
        lat += 0.0001 * (rng.unit() - 0.5);
        lng += 0.0001 * (rng.unit() - 0.5);

        let values = [
            i as f64,
            distance,
            altitude,
            110.0 + 60.0 * rng.unit(),
            80.0 + 15.0 * rng.unit(),
            150.0 + 200.0 * rng.unit(),
            3.0 + 5.0 * rng.unit(),
            18.0 + 4.0 * rng.unit(),
            10.0 * (rng.unit() - 0.5),
        ];
        for (column, value) in columns.iter_mut().zip(values) {
            column.push(Some(precision.apply(value)));
        }
        lat_column.push(gap_or(&mut rng, precision.apply(lat)));
        lng_column.push(gap_or(&mut rng, precision.apply(lng)));
    }

    let mut streams: Vec<StreamDto> = KINDS
        .iter()
        .zip(columns)
        .map(|(kind, data)| StreamDto {
            kind: (*kind).to_string(),
            data,
            data2: None,
            lists: None,
        })
        .collect();
    streams.push(StreamDto {
        kind: "latlng".to_string(),
        data: lat_column,
        data2: Some(lng_column),
        lists: None,
    });
    streams
}

fn gap_or(rng: &mut Rng, value: f64) -> Option<f64> {
    if rng.next_u64().is_multiple_of(500) {
        None
    } else {
        Some(value)
    }
}

/// How many of `ROUNDTRIP_CHECKS` 17-digit strings `serde_json` reads to a
/// different `f64` bit pattern from `str::parse`, which is correctly rounded.
fn roundtrip_mismatches() -> usize {
    let mut rng = Rng(0x2545_F491_4F6C_DD1D);
    (0..ROUNDTRIP_CHECKS)
        .filter(|_| {
            let whole = rng.next_u64() % 1_000;
            let fraction = rng.next_u64() % 10_000_000_000_000_000;
            let text = format!("{whole}.{fraction:016}");
            let via_serde: f64 = serde_json::from_str(&text).expect("a decimal literal");
            let via_std: f64 = text.parse().expect("a decimal literal");
            via_serde.to_bits() != via_std.to_bits()
        })
        .count()
}

/// Nanoseconds per parse, averaged over `iterations` parses of `bytes`.
fn time_parse(bytes: &[u8], iterations: usize) -> f64 {
    let start = Instant::now();
    for _ in 0..iterations {
        let parsed: Vec<StreamDto> =
            serde_json::from_slice(black_box(bytes)).expect("a stream body");
        black_box(parsed);
    }
    start.elapsed().as_nanos() as f64 / iterations as f64
}

fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(|a, b| a.partial_cmp(b).expect("finite timings"));
    values[values.len() / 2]
}

fn main() {
    let mismatches = roundtrip_mismatches();
    println!(
        "serde_json disagrees with str::parse on {mismatches} of {ROUNDTRIP_CHECKS} 17-digit strings"
    );

    for &(samples, iterations) in CASES {
        for precision in [Precision::Full, Precision::Short] {
            let streams = body(samples, precision);
            let bytes = serde_json::to_vec(&streams).expect("serialise the body");
            time_parse(&bytes, 1);

            let timings: Vec<f64> = (0..SAMPLES)
                .map(|_| time_parse(&bytes, iterations))
                .collect();
            let minimum = timings.iter().copied().fold(f64::INFINITY, f64::min);
            let median_ns = median(timings);
            let megabytes_per_second = bytes.len() as f64 / median_ns * 1_000.0;

            println!(
                "{samples:>6} samples {:>4} {:>9} bytes  median {:>10.1} us  min {:>10.1} us  {:>7.1} MB/s",
                precision.label(),
                bytes.len(),
                median_ns / 1_000.0,
                minimum / 1_000.0,
                megabytes_per_second,
            );
        }
    }
}
