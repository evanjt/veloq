//! `compare.series` and `compare.curves`: several activities on one grid the
//! engine resamples them onto, and each activity's own stored best-figure
//! curve.
//!
//! A line is interpolated between its own finite samples and is NaN outside
//! its own range and across a gap, so a page draws the runs as they come and
//! works out no figure itself.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::curve_set::FfiLinkCurveKind;
use crate::FfiFloat32Array;

/// The fewest and most activities one ask may compare.
pub const MIN_IDS: usize = 2;
pub const MAX_IDS: usize = 10;

/// The most points one grid may hold.
pub const MAX_POINTS: u32 = 2_000;

/// What the x axis of a comparison counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLinkCompareAxis {
    Distance,
    Time,
}

/// A stream a comparison can draw.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLinkCompareType {
    Velocity,
    Heartrate,
    Watts,
    Cadence,
    Altitude,
}

impl FfiLinkCompareType {
    fn stream_name(self) -> &'static str {
        match self {
            Self::Velocity => "velocity_smooth",
            Self::Heartrate => "heartrate",
            Self::Watts => "watts",
            Self::Cadence => "cadence",
            Self::Altitude => "altitude",
        }
    }

    fn bytes(self, streams: &crate::FfiActivityStreams) -> &[u8] {
        match self {
            Self::Velocity => &streams.velocity_smooth,
            Self::Heartrate => &streams.heartrate,
            Self::Watts => &streams.watts,
            Self::Cadence => &streams.cadence,
            Self::Altitude => &streams.altitude,
        }
    }
}

/// What `compare.series` is asked: two to ten activities, the x axis, the
/// streams and how many grid points.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCompareSeriesAsk {
    pub ids: Vec<String>,
    pub axis: FfiLinkCompareAxis,
    pub types: Vec<FfiLinkCompareType>,
    /// Unit: count.
    #[serde(default = "default_points")]
    pub points: u32,
}

fn default_points() -> u32 {
    MAX_POINTS
}

/// One stream of one activity on the shared grid, NaN where the activity has
/// no sample.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCompareLine {
    #[serde(rename = "type")]
    pub series: FfiLinkCompareType,
    pub values: FfiFloat32Array,
}

/// One activity's lines, in the ask's order of types.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCompareActivity {
    pub id: String,
    pub lines: Vec<FfiLinkCompareLine>,
}

/// What `compare.series` answers. `xs` is empty when no activity holds a
/// sample of any asked stream.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCompareSeries {
    /// Metres or seconds, per the ask's axis.
    /// Unit: varies.
    pub xs: FfiFloat32Array,
    pub activities: Vec<FfiLinkCompareActivity>,
}

/// What `compare.curves` is asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCompareCurvesAsk {
    pub ids: Vec<String>,
    pub kind: FfiLinkCurveKind,
}

/// One activity's stored best figures: seconds and watts for power, seconds and
/// beats a minute for heart rate, metres and seconds taken for pace. A checkpoint the activity never reached is NaN.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCompareCurve {
    pub id: String,
    /// The durations in seconds for power and heart rate, the distances in metres
    /// for pace.
    pub xs: FfiFloat32Array,
    pub values: FfiFloat32Array,
}

/// What `compare.curves` answers: the activities that hold a curve, in the
/// ask's order.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCompareCurves {
    pub curves: Vec<FfiLinkCompareCurve>,
}

/// One line's samples: x with its value, in sample order.
pub struct Samples {
    pub xs: Vec<f64>,
    pub values: Vec<f64>,
}

/// Runs of consecutive samples whose x and value are both finite.
fn segments(line: &Samples) -> Vec<Vec<(f64, f64)>> {
    let mut runs: Vec<Vec<(f64, f64)>> = Vec::new();
    let mut open = false;
    for (value, x) in line.values.iter().zip(&line.xs) {
        if !value.is_finite() || !x.is_finite() {
            open = false;
            continue;
        }
        if !open {
            runs.push(Vec::new());
            open = true;
        }
        if let Some(run) = runs.last_mut() {
            run.push((*x, *value));
        }
    }
    runs
}

/// The evenly spaced x grid over every finite sample of every line: from the
/// smallest x to the largest, `points` of them, or one when the range is a
/// point. Empty when no line holds a sample.
pub fn grid(lines: &[&Samples], points: usize) -> Vec<f64> {
    let mut low = f64::INFINITY;
    let mut high = f64::NEG_INFINITY;
    for run in lines.iter().flat_map(|line| segments(line)).flatten() {
        low = low.min(run.0);
        high = high.max(run.0);
    }
    if low > high {
        return Vec::new();
    }
    if high <= low {
        return vec![low];
    }
    let count = points.max(2);
    (0..count)
        .map(|at| low + (high - low) * at as f64 / (count - 1) as f64)
        .collect()
}

/// A line's values at the grid: interpolated inside a run of its own samples,
/// NaN outside every run, so a gap is not bridged.
pub fn resample(line: &Samples, grid: &[f64]) -> Vec<f64> {
    let runs = segments(line);
    grid.iter()
        .map(|&x| {
            let Some(run) = runs.iter().find(|run| {
                matches!((run.first(), run.last()), (Some(a), Some(b)) if x >= a.0 && x <= b.0)
            }) else {
                return f64::NAN;
            };
            let after = run.partition_point(|sample| sample.0 < x);
            let Some(to) = run.get(after) else {
                return f64::NAN;
            };
            if to.0 == x || after == 0 {
                return to.1;
            }
            let from = run[after - 1];
            from.1 + (to.1 - from.1) * (x - from.0) / (to.0 - from.0)
        })
        .collect()
}

fn floats(bytes: &[u8]) -> Vec<f64> {
    let (chunks, _) = bytes.as_chunks::<8>();
    chunks.iter().map(|c| f64::from_le_bytes(*c)).collect()
}

fn f32s(values: &[f64]) -> FfiFloat32Array {
    values.iter().map(|v| *v as f32).collect::<Vec<_>>().into()
}

/// Read each activity's streams and put them on one grid.
pub fn compare_series(
    conn: &Connection,
    ask: &FfiLinkCompareSeriesAsk,
) -> rusqlite::Result<FfiLinkCompareSeries> {
    let axis_name = match ask.axis {
        FfiLinkCompareAxis::Distance => "distance",
        FfiLinkCompareAxis::Time => "time",
    };
    let mut names: Vec<&str> = ask.types.iter().map(|t| t.stream_name()).collect();
    names.push(axis_name);
    names.sort_unstable();
    names.dedup();
    let wanted = names.join(",");
    let mut own: Vec<Vec<Samples>> = Vec::with_capacity(ask.ids.len());
    for id in &ask.ids {
        let (streams, _) =
            crate::objects::activities::chart_streams_read(conn, id, &wanted, false)?;
        let streams = streams.unwrap_or_default();
        let xs = floats(match ask.axis {
            FfiLinkCompareAxis::Distance => &streams.distance,
            FfiLinkCompareAxis::Time => &streams.time,
        });
        own.push(
            ask.types
                .iter()
                .map(|kind| Samples {
                    xs: xs.clone(),
                    values: floats(kind.bytes(&streams)),
                })
                .collect(),
        );
    }
    let all: Vec<&Samples> = own.iter().flatten().collect();
    let xs = grid(&all, ask.points as usize);
    let activities = ask
        .ids
        .iter()
        .zip(&own)
        .map(|(id, lines)| FfiLinkCompareActivity {
            id: id.clone(),
            lines: ask
                .types
                .iter()
                .zip(lines)
                .map(|(kind, samples)| FfiLinkCompareLine {
                    series: *kind,
                    values: f32s(&resample(samples, &xs)),
                })
                .collect(),
        })
        .collect();
    Ok(FfiLinkCompareSeries {
        xs: f32s(&xs),
        activities,
    })
}

/// Each asked activity's stored curve. An activity with none, or whose curve
/// reached no checkpoint, is absent.
pub fn compare_curves(
    conn: &Connection,
    ask: &FfiLinkCompareCurvesAsk,
) -> rusqlite::Result<FfiLinkCompareCurves> {
    use crate::persistence::fitness::curves_local::{
        PACE_DISTANCES, POWER_DURATIONS, stored_curve,
    };
    let (kind, xs): (&str, Vec<f32>) = match ask.kind {
        FfiLinkCurveKind::Power => ("power", POWER_DURATIONS.iter().map(|d| *d as f32).collect()),
        FfiLinkCurveKind::Pace => ("pace", PACE_DISTANCES.iter().map(|d| *d as f32).collect()),
        FfiLinkCurveKind::Hr => ("hr", POWER_DURATIONS.iter().map(|d| *d as f32).collect()),
    };
    let mut curves = Vec::new();
    for id in &ask.ids {
        let Some(points) = stored_curve(conn, id, kind)? else {
            continue;
        };
        let values: Vec<f32> = xs
            .iter()
            .enumerate()
            .map(|(at, _)| match points.get(at) {
                Some(v) if v.is_finite() && *v > 0.0 => *v,
                _ => f32::NAN,
            })
            .collect();
        if values.iter().all(|v| v.is_nan()) {
            continue;
        }
        curves.push(FfiLinkCompareCurve {
            id: id.clone(),
            xs: xs.clone().into(),
            values: values.into(),
        });
    }
    Ok(FfiLinkCompareCurves { curves })
}

#[cfg(test)]
#[path = "tests/compare.rs"]
mod tests;
