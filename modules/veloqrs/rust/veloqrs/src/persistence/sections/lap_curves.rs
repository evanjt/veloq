//! Where a lap won or lost its time: each lap's clock along the section,
//! measured against the section's reference.
//!
//! A lap's points are projected onto the section's line, oriented so a
//! reverse lap runs its own axis from the far end, and its clock is resampled
//! onto a fixed distance grid. Progress that runs backward is held at its
//! running maximum, which is enough for the few samples GPS noise turns back.
//! A lap's delta at a grid point is its time since the start of the stretch it
//! shares with the reference, less the reference's over the same stretch.
//!
//! A line can pass over the same ground twice: a loop starts and finishes on
//! one spot, and an out-and-back returns down its own road. A point there is
//! as near one pass as the other, so it is placed on the pass nearer where the
//! lap had got to, rather than on whichever is a metre nearer. A lap runs
//! forward, so a pass behind that progress counts as further from it than a
//! pass the same distance ahead.
//!
//! A route is measured the same way, its representative activity's track as
//! the line and each attempt one lap over the whole activity.
//!
//! Nothing here is stored. The curves are derived from the track, the stream
//! and the line, so the read cache holds them until the database moves rather
//! than a column holding them across a migration.

use std::collections::HashMap;

use crate::{
    FfiDirectionDeltas, FfiFloat32Array, FfiLapDelta, FfiLapDeltaMissing, FfiLapDeltaMissingReason,
    FfiLapSeries, FfiLapSeriesKind, FfiLapSeriesMissing, FfiLapSeriesRead, FfiLineProfile,
    FfiReferenceSource, FfiSectionLapCurves, FfiSplitSummary, GpsPoint, SectionLap,
    SectionPerformanceResult,
};

/// Metres between two points of a lap's curve. Alignment between laps is good
/// to a few seconds over 100 m and better over the whole section, so a finer
/// grid would only resample noise.
pub(crate) const GRID_STEP_M: f64 = 10.0;

/// Metres each split spans, the stretch a curve is honest about as a shape.
pub(crate) const SPLIT_STEP_M: f64 = 100.0;

/// Slack on a grid comparison, for distances that are a grid point in
/// arithmetic but not quite in floating point.
const EPSILON_M: f64 = 1e-6;

/// How much further from a point a second pass of the line may be and still be
/// the pass the point is placed on. Wider than the two sides of a road and the
/// error of a GPS fix, narrower than a road running beside it.
const PASS_SLACK_M: f64 = 25.0;

/// How far along the line two of its nearest places must be apart to be two
/// passes rather than one stretch of a line GPS noise wrinkled.
const PASS_GAP_M: f64 = 20.0;

/// How many metres ahead one metre behind a lap's progress counts as, when
/// choosing between two passes.
const BACKWARD_WEIGHT: f64 = 3.0;

/// Side of a square of the index that finds the segments near a point.
const CELL_M: f64 = 50.0;

/// Rings of cells searched before every segment is measured instead, for a
/// point far off the line.
const MAX_RING: i32 = 8;

/// The section's line in local planar metres, with the distance along it at
/// each vertex and the grid every curve is sampled on.
struct Axis {
    origin: (f64, f64),
    metres_per_degree: (f64, f64),
    vertices: Vec<(f64, f64)>,
    along: Vec<f64>,
    length: f64,
    grid: Vec<f64>,
    /// The segments each square of `CELL_M` touches, a segment `i` running
    /// from vertex `i - 1` to vertex `i`.
    cells: HashMap<(i32, i32), Vec<u32>>,
}

/// Where a point falls on one segment of the line.
#[derive(Clone, Copy)]
struct Foot {
    segment: usize,
    /// Squared planar distance from the point.
    squared: f64,
    /// The segment parameter, 0 at its first vertex and 1 at its last.
    t: f64,
    along: f64,
}

fn cell_of(xy: (f64, f64)) -> (i32, i32) {
    (
        (xy.0 / CELL_M).floor() as i32,
        (xy.1 / CELL_M).floor() as i32,
    )
}

impl Axis {
    /// `None` for a line shorter than one grid step, which has no curve to draw.
    fn new(line: &[GpsPoint]) -> Option<Axis> {
        let first = line.first()?;
        let origin = (first.latitude, first.longitude);
        let per_latitude = crate::persistence::haversine_distance_meters(
            origin.0,
            origin.1,
            origin.0 + 0.01,
            origin.1,
        ) / 0.01;
        let metres_per_degree = (per_latitude, per_latitude * origin.0.to_radians().cos());
        let mut axis = Axis {
            origin,
            metres_per_degree,
            vertices: Vec::with_capacity(line.len()),
            along: Vec::with_capacity(line.len()),
            length: 0.0,
            grid: Vec::new(),
            cells: HashMap::new(),
        };
        let mut run = 0.0;
        for point in line {
            let xy = axis.planar(point);
            if let Some(last) = axis.vertices.last() {
                run += (xy.0 - last.0).hypot(xy.1 - last.1);
            }
            axis.vertices.push(xy);
            axis.along.push(run);
        }
        if !run.is_finite() || run < GRID_STEP_M {
            return None;
        }
        axis.length = run;
        let steps = (run / GRID_STEP_M - EPSILON_M).ceil() as usize;
        axis.grid = (0..steps).map(|k| k as f64 * GRID_STEP_M).collect();
        axis.grid.push(run);
        for i in 1..axis.vertices.len() {
            let (a, b) = (cell_of(axis.vertices[i - 1]), cell_of(axis.vertices[i]));
            for cx in a.0.min(b.0)..=a.0.max(b.0) {
                for cy in a.1.min(b.1)..=a.1.max(b.1) {
                    axis.cells.entry((cx, cy)).or_default().push(i as u32);
                }
            }
        }
        Some(axis)
    }

    fn planar(&self, point: &GpsPoint) -> (f64, f64) {
        (
            (point.latitude - self.origin.0) * self.metres_per_degree.0,
            (point.longitude - self.origin.1) * self.metres_per_degree.1,
        )
    }

    fn foot(&self, (x, y): (f64, f64), segment: usize) -> Foot {
        let (ax, ay) = self.vertices[segment - 1];
        let (bx, by) = self.vertices[segment];
        let (dx, dy) = (bx - ax, by - ay);
        let span = dx * dx + dy * dy;
        let t = if span > 0.0 {
            (((x - ax) * dx + (y - ay) * dy) / span).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let (px, py) = (ax + t * dx, ay + t * dy);
        Foot {
            segment,
            squared: (x - px).powi(2) + (y - py).powi(2),
            t,
            along: self.along[segment - 1] + t * (self.along[segment] - self.along[segment - 1]),
        }
    }

    /// Fills `feet` with where `xy` falls on every segment within `reach` of
    /// it, and on some further ones. False, with `feet` left as it was, when
    /// the index cannot vouch for `reach`.
    fn feet_within(&self, xy: (f64, f64), reach: f64, feet: &mut Vec<Foot>) -> bool {
        // A segment within `ring * CELL_M` of the point touches a cell at most
        // `ring` cells from the point's own.
        let ring = (reach / CELL_M).ceil().max(1.0) as i32;
        if ring > MAX_RING {
            return false;
        }
        let home = cell_of(xy);
        feet.clear();
        for cx in home.0 - ring..=home.0 + ring {
            for cy in home.1 - ring..=home.1 + ring {
                if let Some(segments) = self.cells.get(&(cx, cy)) {
                    feet.extend(segments.iter().map(|&i| self.foot(xy, i as usize)));
                }
            }
        }
        true
    }

    /// Whether the line comes no nearer the point on either side of `foot`: a
    /// foot inside its segment, or one on a vertex both segments meeting there
    /// end on. A foot on a vertex the next segment runs on past is no place of
    /// its own, only the end of the segment before.
    fn is_local_nearest(&self, xy: (f64, f64), foot: &Foot) -> bool {
        if foot.t > 0.0 && foot.t < 1.0 {
            return true;
        }
        let last = self.vertices.len() - 1;
        if foot.t <= 0.0 {
            foot.segment == 1 || self.foot(xy, foot.segment - 1).t >= 1.0
        } else {
            foot.segment == last || self.foot(xy, foot.segment + 1).t <= 0.0
        }
    }

    /// Distance along the line to the point on it nearest `point`, or, where
    /// the line passes that ground more than once, to the nearest point on the
    /// pass closest to `reached`, the progress a lap travelling the way
    /// `reverse` says has made so far. `feet` is scratch the caller keeps
    /// across points, so a lap's projection allocates once rather than per
    /// point.
    fn along(&self, point: &GpsPoint, reached: f64, reverse: bool, feet: &mut Vec<Foot>) -> f64 {
        let xy = self.planar(point);
        // Ties go to the earlier segment, as a scan from the start would have it.
        let nearest_of = |feet: &[Foot]| {
            feet.iter().copied().reduce(|a, b| {
                if (b.squared, b.segment) < (a.squared, a.segment) {
                    b
                } else {
                    a
                }
            })
        };
        // Widen the search until it holds every segment within the slack of
        // the nearest, and measure them all when that is too far for the index.
        let mut reach = CELL_M;
        let nearest = loop {
            if !self.feet_within(xy, reach, feet) {
                feet.clear();
                feet.extend((1..self.vertices.len()).map(|i| self.foot(xy, i)));
                match nearest_of(feet) {
                    Some(nearest) => break nearest,
                    None => return 0.0,
                }
            }
            match nearest_of(feet) {
                Some(nearest) if nearest.squared.sqrt() + PASS_SLACK_M <= reach => {
                    break nearest;
                }
                Some(nearest) => reach = nearest.squared.sqrt() + PASS_SLACK_M,
                None => reach += CELL_M,
            }
        };
        let within = (nearest.squared.sqrt() + PASS_SLACK_M).powi(2);
        let away = |foot: &Foot| {
            let progress = if reverse {
                self.length - foot.along
            } else {
                foot.along
            };
            let ahead = progress - reached;
            if ahead >= 0.0 {
                ahead
            } else {
                -ahead * BACKWARD_WEIGHT
            }
        };
        feet.iter()
            .copied()
            .filter(|foot| {
                (foot.along - nearest.along).abs() > PASS_GAP_M
                    && foot.squared <= within
                    && self.is_local_nearest(xy, foot)
            })
            .fold(nearest, |chosen, foot| {
                if away(&foot) < away(&chosen) {
                    foot
                } else {
                    chosen
                }
            })
            .along
    }
}

/// Where a lap's samples fall along the section's line, and the stretch of the
/// grid they reach. What every series of the lap is resampled with.
struct Projection {
    /// The lap's progress at each sample, in its own direction of travel and
    /// never going back.
    progress: Vec<f64>,
    /// The first and last grid index the lap's progress reaches.
    from: usize,
    to: usize,
    /// Where the lap's projected progress starts and ends on its axis.
    start_m: f64,
    end_m: f64,
    /// The lap's median distance between two samples, the floor any boundary
    /// it crosses is known to.
    floor_m: f64,
}

/// The lap's samples projected onto the line, or `None` when it does not
/// advance along it by a grid step. `track` is the lap's own points.
fn project(axis: &Axis, track: &[GpsPoint], reverse: bool) -> Option<Projection> {
    if track.len() < 2 {
        return None;
    }
    let mut progress = Vec::with_capacity(track.len());
    let mut furthest = f64::NEG_INFINITY;
    let mut feet = Vec::new();
    for point in track {
        let along = axis.along(point, furthest.max(0.0), reverse, &mut feet);
        let oriented = if reverse { axis.length - along } else { along };
        furthest = furthest.max(oriented);
        progress.push(furthest);
    }
    let start_m = progress[0];
    let end_m = furthest;

    let mut steps: Vec<f64> = progress
        .windows(2)
        .map(|w| w[1] - w[0])
        .filter(|step| *step > 0.0)
        .collect();
    steps.sort_by(f64::total_cmp);
    let floor_m = steps.get(steps.len() / 2).copied().unwrap_or(0.0);

    // A lap within the slack of an end reaches it: the grid points short of
    // its first sample take that sample's value, those past its last sample
    // take the last one's.
    let slack = end_slack(floor_m);
    let from = if start_m <= slack {
        0
    } else {
        axis.grid.iter().position(|&g| g >= start_m - EPSILON_M)?
    };
    let to = if end_m >= axis.length - slack {
        axis.grid.len() - 1
    } else {
        axis.grid.iter().rposition(|&g| g <= end_m + EPSILON_M)?
    };
    if to <= from {
        return None;
    }
    Some(Projection {
        progress,
        from,
        to,
        start_m,
        end_m,
        floor_m,
    })
}

/// A sampled series on the grid, NaN outside the stretch the lap reaches and
/// wherever a sample either side of a grid point is missing. A grid point on a
/// sample takes that sample whatever its neighbour.
fn resample(axis: &Axis, lap: &Projection, value: impl Fn(usize) -> Option<f64>) -> Vec<f64> {
    let progress = &lap.progress;
    let mut on_grid = vec![f64::NAN; axis.grid.len()];
    let mut i = 0;
    for (k, &g) in axis.grid.iter().enumerate().take(lap.to + 1).skip(lap.from) {
        while i < progress.len() && progress[i] < g - EPSILON_M {
            i += 1;
        }
        on_grid[k] = if i == 0 || i == progress.len() {
            value(i.min(progress.len() - 1)).unwrap_or(f64::NAN)
        } else {
            let (p0, p1) = (progress[i - 1], progress[i]);
            let (v0, v1) = (value(i - 1), value(i));
            if p1 - p0 > 0.0 {
                match (v0, v1) {
                    (Some(v0), Some(v1)) => v0 + (g - p0) / (p1 - p0) * (v1 - v0),
                    (None, Some(v1)) if p1 - g <= EPSILON_M => v1,
                    (Some(v0), None) if g - p0 <= EPSILON_M => v0,
                    _ => f64::NAN,
                }
            } else {
                v1.unwrap_or(f64::NAN)
            }
        };
    }
    on_grid
}

/// One lap's clock on the grid, in seconds from its own first sample.
struct LapClock {
    /// The first and last grid index the lap's progress reaches.
    from: usize,
    to: usize,
    /// One per grid point, NaN outside `from..=to`.
    times: Vec<f64>,
    /// Where the lap's projected progress starts and ends on its axis.
    start_m: f64,
    end_m: f64,
    /// The lap's median distance between two samples, the floor any boundary
    /// it crosses is known to.
    floor_m: f64,
}

impl LapClock {
    /// Within a grid step and one sample of both ends of the section.
    fn covers_both_ends(&self, length: f64) -> bool {
        let slack = end_slack(self.floor_m);
        self.start_m <= slack && self.end_m >= length - slack
    }
}

/// How far inside an end a lap may start or stop and still count as reaching
/// it: a grid step and one sample. The clock takes the end itself on this
/// rule and the whole-section delta takes the lap as complete on it, so the
/// two never disagree.
fn end_slack(floor_m: f64) -> f64 {
    GRID_STEP_M + floor_m
}

/// The lap's clock on the grid, from its projection and one time per point.
fn lap_clock(axis: &Axis, lap: &Projection, times: &[u32]) -> LapClock {
    let first = times[0] as f64;
    let clock = resample(axis, lap, |i| Some(times[i] as f64))
        .into_iter()
        .map(|at| at - first)
        .collect();
    LapClock {
        from: lap.from,
        to: lap.to,
        times: clock,
        start_m: lap.start_m,
        end_m: lap.end_m,
        floor_m: lap.floor_m,
    }
}

/// A lap's clock set to zero at the first grid point every chosen lap reaches,
/// and blank before it. A clock runs from the lap's own first sample, so a lap
/// that joins the section late would otherwise read zero where a full lap has
/// already spent its elapsed time, and carry that offset to the end. With no
/// point all of them reach the whole clock is blank.
fn rezeroed_at_shared_start(clock: &[f64], all: &[&Vec<f64>]) -> Vec<f64> {
    let shared = (0..clock.len()).find(|&k| all.iter().all(|other| other[k].is_finite()));
    clock
        .iter()
        .enumerate()
        .map(|(k, at)| match shared {
            Some(zero) if k >= zero => at - clock[zero],
            _ => f64::NAN,
        })
        .collect()
}

/// Why a lap has no projection, or its projection, the stretch of the
/// activity's samples it was cut from and the clock over that stretch.
///
/// The rule every lap reader applies: a stream that is not the track's length
/// is not in the track's index space.
fn project_lap<'a>(
    axis: &Axis,
    lap: &SectionLap,
    reverse: bool,
    times: Option<&'a Vec<u32>>,
    track: Option<&Vec<GpsPoint>>,
) -> Result<(Projection, std::ops::Range<usize>, &'a [u32]), FfiLapDeltaMissingReason> {
    let (times, track) = match (times, track) {
        (None, _) => return Err(FfiLapDeltaMissingReason::NoTimeStream),
        (Some(_), None) => return Err(FfiLapDeltaMissingReason::NotProjectable),
        (Some(times), Some(track)) if times.len() != track.len() => {
            return Err(FfiLapDeltaMissingReason::MisalignedTimeStream);
        }
        (Some(times), Some(track)) => (times, track),
    };
    let start = lap.start_index as usize;
    let end = (lap.end_index as usize).min(track.len());
    (start < end)
        .then(|| project(axis, &track[start..end], reverse))
        .flatten()
        .map(|projection| (projection, start..end, &times[start..end]))
        .ok_or(FfiLapDeltaMissingReason::NotProjectable)
}

/// A lap's deltas against the reference.
struct Deltas {
    delta_secs: Vec<f32>,
    split_delta_secs: Vec<f32>,
    split_secs: Vec<f32>,
    end_delta_secs: Option<f32>,
}

/// The lap against the reference over the stretch both reach, re-zeroed at
/// its start. `None` when they share less than a grid step.
fn lap_deltas(axis: &Axis, lap: &LapClock, reference: &LapClock) -> Option<Deltas> {
    let from = lap.from.max(reference.from);
    let to = lap.to.min(reference.to);
    if to <= from {
        return None;
    }
    let (lap_zero, reference_zero) = (lap.times[from], reference.times[from]);
    let delta: Vec<f64> = (0..axis.grid.len())
        .map(|k| {
            if (from..=to).contains(&k) {
                (lap.times[k] - lap_zero) - (reference.times[k] - reference_zero)
            } else {
                f64::NAN
            }
        })
        .collect();

    let per_split = (SPLIT_STEP_M / GRID_STEP_M).round() as usize;
    let last = axis.grid.len() - 1;
    let splits = last.div_ceil(per_split);
    let bounds = |b: usize| (b * per_split, ((b + 1) * per_split).min(last));
    let split_delta_secs = (0..splits)
        .map(|b| {
            let (s, e) = bounds(b);
            if s >= from && e <= to {
                (delta[e] - delta[s]) as f32
            } else {
                f32::NAN
            }
        })
        .collect();
    let split_secs = (0..splits)
        .map(|b| {
            let (s, e) = bounds(b);
            if s >= lap.from && e <= lap.to {
                (lap.times[e] - lap.times[s]) as f32
            } else {
                f32::NAN
            }
        })
        .collect();

    let whole = lap.covers_both_ends(axis.length) && reference.covers_both_ends(axis.length);
    Some(Deltas {
        delta_secs: delta.iter().map(|d| *d as f32).collect(),
        split_delta_secs,
        split_secs,
        end_delta_secs: whole.then(|| delta[to] as f32),
    })
}

type LapKey = (String, u32);

fn key_of(lap: &SectionLap) -> LapKey {
    (lap.activity_id.clone(), lap.start_index)
}

fn runs_reverse(lap: &SectionLap) -> Option<bool> {
    match lap.direction.as_str() {
        "same" => Some(false),
        "reverse" => Some(true),
        // A `partial` overlap is a fragment of the ground and never a
        // traversal, the rule the chart and the record apply.
        _ => None,
    }
}

/// The lap a direction is measured against, and why it is that one.
///
/// The athlete's choice when they made one and that activity has a full lap
/// in this direction with a clock, else the direction's record over the whole
/// included history, the lap `best_*_record` names.
fn reference_lap<'a>(
    perf: &'a SectionPerformanceResult,
    reverse: bool,
    athlete_set: Option<&str>,
    has_clock: impl Fn(&SectionLap) -> bool,
) -> Option<(&'a SectionLap, FfiReferenceSource)> {
    let set = athlete_set
        .and_then(|id| perf.records.iter().find(|r| r.activity_id == id))
        .and_then(|record| {
            let (forward, backward) =
                crate::persistence::fitness::performances::direction_best_laps(
                    &record.laps,
                    record.section_distance,
                );
            if reverse { backward } else { forward }
        })
        .filter(|lap| has_clock(lap));
    if let Some(lap) = set {
        return Some((lap, FfiReferenceSource::AthleteSet));
    }

    let best = if reverse {
        perf.best_reverse_record.as_ref()
    } else {
        perf.best_forward_record.as_ref()
    }?;
    let lap = perf
        .records
        .iter()
        .find(|r| r.activity_id == best.activity_id)?
        .laps
        .iter()
        .find(|lap| {
            runs_reverse(lap) == Some(reverse)
                && lap.time == best.best_time
                && lap.counts_for_record(best.section_distance)
        })?;
    Some((lap, FfiReferenceSource::Record))
}

/// The activity and start index of the lap that held a direction's record
/// before the one holding it now: the step before the last of the record
/// progression.
fn previous_record_lap(perf: &SectionPerformanceResult, reverse: bool) -> Option<(&str, u32)> {
    let progression = crate::persistence::records::section_record_progression(perf, reverse);
    let step = progression.len().checked_sub(2).map(|i| &progression[i])?;
    perf.records
        .iter()
        .filter(|record| record.activity_id == step.activity_id)
        .flat_map(|record| &record.laps)
        .find(|lap| lap.id == step.lap_id)
        .map(|lap| (lap.activity_id.as_str(), lap.start_index))
}

/// The laps a split's median needs. Measured over the laps beside the record,
/// the median of five names the same costliest 100 m as every lap does in 189
/// to 200 of 200 subsets, and correlates 0.93 to 0.98 with the median of all.
pub(crate) const SUMMARY_MIN_LAPS: usize = 5;

/// The laps a split's quartiles need. The interquartile range of five laps
/// correlates only 0.33 to 0.50 with that of all, and of eight 0.64 to 0.76.
pub(crate) const SPREAD_MIN_LAPS: usize = 8;

/// Whether `lap` is the reference itself: a lap of the reference's activity
/// level with it everywhere, as only the reference measured against itself
/// is. Another lap of the same activity is a lap like any other.
fn is_reference(lap: &FfiLapDelta, reference_activity_id: &str) -> bool {
    lap.activity_id == reference_activity_id
        && lap
            .delta_secs
            .iter()
            .filter(|delta| delta.is_finite())
            .all(|&delta| delta == 0.0)
}

/// The value a fraction `p` of the way through `sorted`, linearly interpolated
/// between the order statistics either side.
fn quantile(sorted: &[f32], p: f64) -> f32 {
    let h = (sorted.len() - 1) as f64 * p;
    let (below, above) = (h.floor() as usize, h.ceil() as usize);
    let (low, high) = (sorted[below] as f64, sorted[above] as f64);
    (low + (h - below as f64) * (high - low)) as f32
}

/// Each split's median and quartiles over the laps other than the reference,
/// each split over the laps that cover it. `None` when no split reaches
/// [`SUMMARY_MIN_LAPS`].
fn split_summary(laps: &[FfiLapDelta], reference_activity_id: &str) -> Option<FfiSplitSummary> {
    let laps: Vec<&FfiLapDelta> = laps
        .iter()
        .filter(|lap| !is_reference(lap, reference_activity_id))
        .collect();
    let splits = laps
        .iter()
        .map(|lap| lap.split_delta_secs.len())
        .max()
        .unwrap_or(0);
    let mut median = Vec::with_capacity(splits);
    let mut lower = Vec::with_capacity(splits);
    let mut upper = Vec::with_capacity(splits);
    let mut counted = Vec::with_capacity(splits);
    // One buffer for every split, as a long route has hundreds of them.
    let mut values: Vec<f32> = Vec::with_capacity(laps.len());
    for split in 0..splits {
        values.clear();
        values.extend(
            laps.iter()
                .filter_map(|lap| lap.split_delta_secs.get(split).copied())
                .filter(|value| value.is_finite()),
        );
        values.sort_by(f32::total_cmp);
        let at = |p, floor| {
            if values.len() >= floor {
                quantile(&values, p)
            } else {
                f32::NAN
            }
        };
        median.push(at(0.5, SUMMARY_MIN_LAPS));
        lower.push(at(0.25, SPREAD_MIN_LAPS));
        upper.push(at(0.75, SPREAD_MIN_LAPS));
        counted.push(values.len() as u32);
    }
    counted
        .iter()
        .any(|&n| n as usize >= SUMMARY_MIN_LAPS)
        .then(|| FfiSplitSummary {
            median_secs: median.into(),
            lower_quartile_secs: lower.into(),
            upper_quartile_secs: upper.into(),
            laps: counted,
        })
}

/// The typical lap's delta at each grid point: the median over the laps other
/// than the reference that reach it, NaN where fewer than
/// [`SUMMARY_MIN_LAPS`] do. `None` when no point has that many.
fn typical_curve(laps: &[FfiLapDelta], reference_activity_id: &str) -> Option<FfiFloat32Array> {
    let laps: Vec<&FfiLapDelta> = laps
        .iter()
        .filter(|lap| !is_reference(lap, reference_activity_id))
        .collect();
    let points = laps
        .iter()
        .map(|lap| lap.delta_secs.len())
        .max()
        .unwrap_or(0);
    let mut typical = Vec::with_capacity(points);
    let mut reached = false;
    // One buffer for every point, as a long route has thousands of them.
    let mut values: Vec<f32> = Vec::with_capacity(laps.len());
    for point in 0..points {
        values.clear();
        values.extend(
            laps.iter()
                .filter_map(|lap| lap.delta_secs.get(point).copied())
                .filter(|value| value.is_finite()),
        );
        if values.len() >= SUMMARY_MIN_LAPS {
            values.sort_by(f32::total_cmp);
            typical.push(quantile(&values, 0.5));
            reached = true;
        } else {
            typical.push(f32::NAN);
        }
    }
    reached.then(|| typical.into())
}

/// The reference a chart opens on for `highlight`: the athlete's own when set,
/// else the record, unless the highlighted attempt is the record, which
/// measured against itself is level everywhere and says nothing, and a
/// previous record exists to measure it against instead.
fn default_reference(
    reference_activity_id: &str,
    reference_source: FfiReferenceSource,
    previous_record: Option<&FfiLapDelta>,
    highlight: Option<&str>,
) -> FfiReferenceSource {
    match reference_source {
        FfiReferenceSource::Record
            if previous_record.is_some() && highlight == Some(reference_activity_id) =>
        {
            FfiReferenceSource::PreviousRecord
        }
        source => source,
    }
}

/// One direction's laps against its reference, with the peak the plot scales
/// to, the typical lap per split and per grid point, the previous record and
/// the reference the chart opens on for `highlight`. `None` without a lap
/// beside the reference, as a direction is worth drawing only with one.
fn compared(
    reference_activity_id: String,
    reference_source: FfiReferenceSource,
    laps: Vec<FfiLapDelta>,
    missing: Vec<FfiLapDeltaMissing>,
    previous_record: Option<FfiLapDelta>,
    highlight: Option<&str>,
) -> Option<FfiDirectionDeltas> {
    if laps
        .iter()
        .all(|lap| is_reference(lap, &reference_activity_id))
    {
        return None;
    }
    let peak_delta_secs = laps
        .iter()
        .flat_map(|lap| lap.delta_secs.iter().copied())
        .filter(|delta| delta.is_finite())
        .fold(0.0_f32, |peak, delta| peak.max(delta.abs()));
    let split_summary = split_summary(&laps, &reference_activity_id);
    let typical_delta_secs = typical_curve(&laps, &reference_activity_id);
    let default_reference = default_reference(
        &reference_activity_id,
        reference_source,
        previous_record.as_ref(),
        highlight,
    );
    Some(FfiDirectionDeltas {
        reference_activity_id,
        reference_source,
        laps,
        missing,
        peak_delta_secs,
        split_summary,
        typical_delta_secs,
        previous_record,
        default_reference,
    })
}

fn either(curves: FfiSectionLapCurves) -> Option<FfiSectionLapCurves> {
    (curves.forward.is_some() || curves.reverse.is_some()).then_some(curves)
}

/// One pass's clock at chosen vertices of the section's line, in seconds from the start gate.
///
/// `track` and `times` are the pass's own samples, one time each. The pass is projected onto the
/// line the way a lap's curve is, and its clock is read along the line in its direction of
/// travel, so a reverse pass answers the far end's vertices late. The clock is then fitted to the
/// pass's stored section time: 0 at the start gate, `total_secs` at the end gate, never
/// decreasing, rather than starting at the pass's first sample as a lap's clock does. A vertex
/// the pass does not reach takes the nearer end. `None` when the pass does not advance along the
/// line by a grid step or its clock is flat.
pub(crate) fn pass_clock_at(
    line: &[GpsPoint],
    reverse: bool,
    track: &[GpsPoint],
    times: &[u32],
    total_secs: f64,
    vertices: &[usize],
) -> Option<Vec<f64>> {
    if track.len() != times.len() || !total_secs.is_finite() || total_secs <= 0.0 {
        return None;
    }
    let axis = Axis::new(line)?;
    let projection = project(&axis, track, reverse)?;
    let clock = lap_clock(&axis, &projection, times);
    let reached: Vec<(f64, f64)> = (clock.from..=clock.to)
        .filter(|&k| clock.times[k].is_finite())
        .map(|k| (axis.grid[k], clock.times[k]))
        .collect();
    let (first, last) = (reached.first()?, reached.last()?);
    let span = last.1 - first.1;
    if reached.len() < 2 || span.is_nan() || span <= 0.0 {
        return None;
    }
    let mut held = 0.0_f64;
    let fitted: Vec<(f64, f64)> = reached
        .iter()
        .map(|&(at, t)| {
            held = held.max(((t - first.1) / span * total_secs).clamp(0.0, total_secs));
            (at, held)
        })
        .collect();
    let at_distance = |d: f64| -> f64 {
        let end = fitted.len() - 1;
        if d <= fitted[0].0 {
            return fitted[0].1;
        }
        if d >= fitted[end].0 {
            return fitted[end].1;
        }
        let after = fitted.partition_point(|&(at, _)| at <= d).clamp(1, end);
        let ((d0, t0), (d1, t1)) = (fitted[after - 1], fitted[after]);
        if d1 > d0 {
            t0 + (d - d0) / (d1 - d0) * (t1 - t0)
        } else {
            t1
        }
    };
    Some(
        vertices
            .iter()
            .map(|&i| {
                let along = axis.along.get(i).copied().unwrap_or(axis.length);
                at_distance(if reverse { axis.length - along } else { along })
            })
            .collect(),
    )
}

/// Every lap's deltas over the whole included history `perf` holds.
///
/// `track_of` and `stream_of` are asked once per activity with a lap, and
/// `stream_of` first, so an activity with no stream costs no track decode.
pub(crate) fn lap_curves<T, S>(
    line: &[GpsPoint],
    perf: &SectionPerformanceResult,
    athlete_set: Option<&str>,
    mut track_of: T,
    mut stream_of: S,
) -> Option<FfiSectionLapCurves>
where
    T: FnMut(&str) -> Option<Vec<GpsPoint>>,
    S: FnMut(&str) -> Option<Vec<u32>>,
{
    let axis = Axis::new(line)?;

    let mut clocks: HashMap<LapKey, Result<LapClock, FfiLapDeltaMissingReason>> = HashMap::new();
    for record in &perf.records {
        let laps: Vec<(&SectionLap, bool)> = record
            .laps
            .iter()
            .filter_map(|lap| runs_reverse(lap).map(|reverse| (lap, reverse)))
            .collect();
        if laps.is_empty() {
            continue;
        }
        let times = stream_of(&record.activity_id);
        let track = times.as_ref().and_then(|_| track_of(&record.activity_id));
        for (lap, reverse) in laps {
            let clock = project_lap(&axis, lap, reverse, times.as_ref(), track.as_ref())
                .map(|(projection, _, times)| lap_clock(&axis, &projection, times));
            clocks.insert(key_of(lap), clock);
        }
    }

    let direction = |reverse: bool| -> Option<FfiDirectionDeltas> {
        let has_clock = |lap: &SectionLap| clocks.get(&key_of(lap)).is_some_and(Result::is_ok);
        let (reference, source) = reference_lap(perf, reverse, athlete_set, has_clock)?;
        let Some(Ok(reference_clock)) = clocks.get(&key_of(reference)) else {
            return None;
        };
        let mut laps = Vec::new();
        let mut missing = Vec::new();
        for record in &perf.records {
            for lap in record
                .laps
                .iter()
                .filter(|l| runs_reverse(l) == Some(reverse))
            {
                let missed = |reason| FfiLapDeltaMissing {
                    activity_id: record.activity_id.clone(),
                    start_index: lap.start_index,
                    activity_date: record.activity_date.0 as f64,
                    reason,
                };
                let clock = match clocks.get(&key_of(lap)) {
                    Some(Ok(clock)) => clock,
                    Some(Err(reason)) => {
                        missing.push(missed(*reason));
                        continue;
                    }
                    None => continue,
                };
                match lap_deltas(&axis, clock, reference_clock) {
                    Some(d) => laps.push(FfiLapDelta {
                        activity_id: record.activity_id.clone(),
                        start_index: lap.start_index,
                        activity_date: record.activity_date.0 as f64,
                        delta_secs: d.delta_secs.into(),
                        split_delta_secs: d.split_delta_secs.into(),
                        split_secs: d.split_secs.into(),
                        end_delta_secs: d.end_delta_secs,
                    }),
                    None => missing.push(missed(FfiLapDeltaMissingReason::NotProjectable)),
                }
            }
        }
        let previous_record = previous_record_lap(perf, reverse).and_then(|(id, start)| {
            laps.iter()
                .find(|lap| lap.activity_id == id && lap.start_index == start)
                .cloned()
        });
        compared(
            reference.activity_id.clone(),
            source,
            laps,
            missing,
            previous_record,
            None,
        )
    };

    either(FfiSectionLapCurves {
        grid_step_m: GRID_STEP_M,
        split_step_m: SPLIT_STEP_M,
        section_length_m: axis.length,
        forward: direction(false),
        reverse: direction(true),
    })
}

/// The most laps one series read answers, the cap the page's compare holds.
pub(crate) const MAX_SERIES_LAPS: usize = 10;

/// The refusal for an ask of more laps than a series read answers.
pub(crate) fn refuse_overlong(asked: usize) -> Result<(), String> {
    if asked > MAX_SERIES_LAPS {
        Err(format!(
            "{asked} laps asked, and at most {MAX_SERIES_LAPS} are answered"
        ))
    } else {
        Ok(())
    }
}

impl FfiLapSeriesKind {
    /// The stored stream the series is read from.
    pub(crate) fn stream(self) -> &'static str {
        match self {
            FfiLapSeriesKind::Speed => "velocity_smooth",
            FfiLapSeriesKind::HeartRate => "heartrate",
            FfiLapSeriesKind::Power => "watts",
            FfiLapSeriesKind::Cadence => "cadence",
            // Derived from the lap clocks, read from no stored stream.
            FfiLapSeriesKind::TimeGap => "time_gap",
        }
    }
}

fn to_floats(values: &[f64]) -> FfiFloat32Array {
    values
        .iter()
        .map(|&value| value as f32)
        .collect::<Vec<f32>>()
        .into()
}

/// The line's elevation on the grid, from the vertices that hold one, and its
/// grade over [`SPLIT_STEP_M`] centred on each point. `None` when no vertex
/// holds an elevation.
fn line_profile(axis: &Axis, line: &[GpsPoint]) -> Option<FfiLineProfile> {
    let knots: Vec<(f64, f64)> = line
        .iter()
        .zip(&axis.along)
        .filter_map(|(point, &along)| Some((along, point.elevation.filter(|e| e.is_finite())?)))
        .collect();
    let (first, last) = (knots.first()?, knots.last()?);
    let mut at = 0;
    let elevation: Vec<f64> = axis
        .grid
        .iter()
        .map(|&g| {
            if g <= first.0 {
                return first.1;
            }
            if g >= last.0 {
                return last.1;
            }
            while knots[at + 1].0 < g {
                at += 1;
            }
            let ((a, ea), (b, eb)) = (knots[at], knots[at + 1]);
            if b > a {
                ea + (g - a) / (b - a) * (eb - ea)
            } else {
                eb
            }
        })
        .collect();
    let half = (SPLIT_STEP_M / GRID_STEP_M / 2.0).round() as usize;
    let top = axis.grid.len() - 1;
    let grade: Vec<f64> = (0..=top)
        .map(|k| {
            let (lo, hi) = (k.saturating_sub(half), (k + half).min(top));
            (elevation[hi] - elevation[lo]) / (axis.grid[hi] - axis.grid[lo]) * 100.0
        })
        .collect();
    Some(FfiLineProfile {
        elevation_m: to_floats(&elevation),
        grade_percent: to_floats(&grade),
    })
}

/// The chosen laps' streams on the grid, and the line's own profile.
///
/// A lap's series are resampled over the projection its clock is, so a reverse
/// lap runs from the far end and a point the lap did not reach is NaN. A stream
/// that is not the track's length is not in the track's index space and reads
/// as absent. `asked` is each lap by activity and start index; a lap the
/// section does not hold is refused by name, more than [`MAX_SERIES_LAPS`] are
/// refused, and a lap that cannot be projected is listed missing with its
/// reason while the others answer.
///
/// `series_of` is asked once per activity and series, and only for a lap that
/// has a projection.
pub(crate) fn lap_series<T, S, V, P>(
    line: &[GpsPoint],
    perf: &SectionPerformanceResult,
    asked: &[(String, u32)],
    kinds: &[FfiLapSeriesKind],
    mut track_of: T,
    mut stream_of: S,
    mut series_of: V,
    mut sport_of: P,
) -> Result<FfiLapSeriesRead, String>
where
    T: FnMut(&str) -> Option<Vec<GpsPoint>>,
    S: FnMut(&str) -> Option<Vec<u32>>,
    V: FnMut(&str, FfiLapSeriesKind) -> Option<Vec<Option<f64>>>,
    P: FnMut(&str) -> Option<String>,
{
    refuse_overlong(asked.len())?;
    let axis = Axis::new(line).ok_or_else(|| {
        format!("the line is shorter than {GRID_STEP_M} m, so it has no series to draw")
    })?;

    let mut laps_asked: Vec<(&SectionLap, &LapKey)> = Vec::with_capacity(asked.len());
    for key in asked {
        let lap = perf
            .records
            .iter()
            .flat_map(|record| &record.laps)
            .find(|lap| lap.activity_id == key.0 && lap.start_index == key.1)
            .ok_or_else(|| format!("unknown lap: {} at {}", key.0, key.1))?;
        if !laps_asked.iter().any(|(_, seen)| *seen == key) {
            laps_asked.push((lap, key));
        }
    }

    struct Held {
        times: Option<Vec<u32>>,
        track: Option<Vec<GpsPoint>>,
        series: HashMap<FfiLapSeriesKind, Option<Vec<Option<f64>>>>,
        sport: String,
    }
    let mut held: HashMap<&str, Held> = HashMap::new();
    let mut laps = Vec::new();
    // Each answered lap's clock on the grid, in the order of `laps`.
    let mut clocks: Vec<Option<Vec<f64>>> = Vec::new();
    let mut missing = Vec::new();
    for (lap, _) in laps_asked {
        let id = lap.activity_id.as_str();
        let held = held.entry(id).or_insert_with(|| {
            let times = stream_of(id);
            let track = times.as_ref().and_then(|_| track_of(id));
            Held {
                times,
                track,
                series: HashMap::new(),
                sport: sport_of(id).unwrap_or_default(),
            }
        });
        let lost = |reason| FfiLapSeriesMissing {
            activity_id: lap.activity_id.clone(),
            start_index: lap.start_index,
            reason,
        };
        let Some(reverse) = runs_reverse(lap) else {
            missing.push(lost(FfiLapDeltaMissingReason::NotProjectable));
            continue;
        };
        let (projection, range, times) = match project_lap(
            &axis,
            lap,
            reverse,
            held.times.as_ref(),
            held.track.as_ref(),
        ) {
            Ok((projection, range, times)) => (projection, range, times),
            Err(reason) => {
                missing.push(lost(reason));
                continue;
            }
        };
        let clock = kinds
            .contains(&FfiLapSeriesKind::TimeGap)
            .then(|| lap_clock(&axis, &projection, times).times);
        clocks.push(clock);
        let track_len = held.track.as_ref().map_or(0, Vec::len);
        let mut read = |kind: FfiLapSeriesKind| {
            if !kinds.contains(&kind) {
                return None;
            }
            let stored = held
                .series
                .entry(kind)
                .or_insert_with(|| series_of(id, kind).filter(|series| series.len() == track_len));
            let stored = stored.as_ref()?;
            let slice = &stored[range.clone()];
            Some(to_floats(&resample(&axis, &projection, |i| {
                slice[i].filter(|value| value.is_finite())
            })))
        };
        laps.push(FfiLapSeries {
            activity_id: lap.activity_id.clone(),
            start_index: lap.start_index,
            direction: if reverse { "reverse" } else { "same" }.to_owned(),
            speed: read(FfiLapSeriesKind::Speed),
            heart_rate: read(FfiLapSeriesKind::HeartRate),
            power: read(FfiLapSeriesKind::Power),
            cadence: read(FfiLapSeriesKind::Cadence),
            cadence_unit: crate::sport::cadence_unit(&held.sport),
            time_gap: None,
        });
    }
    if kinds.contains(&FfiLapSeriesKind::TimeGap) {
        let held: Vec<&Vec<f64>> = clocks.iter().flatten().collect();
        let zeroed: Vec<Option<Vec<f64>>> = clocks
            .iter()
            .map(|clock| {
                clock
                    .as_ref()
                    .map(|clock| rezeroed_at_shared_start(clock, &held))
            })
            .collect();
        let leading: Vec<f64> = (0..axis.grid.len())
            .map(|k| {
                zeroed
                    .iter()
                    .flatten()
                    .map(|clock| clock[k])
                    .filter(|at| at.is_finite())
                    .fold(f64::NAN, f64::min)
            })
            .collect();
        for (lap, clock) in laps.iter_mut().zip(&zeroed) {
            lap.time_gap = clock.as_ref().map(|clock| {
                to_floats(
                    &clock
                        .iter()
                        .zip(&leading)
                        .map(|(at, lead)| at - lead)
                        .collect::<Vec<f64>>(),
                )
            });
        }
    }

    Ok(FfiLapSeriesRead {
        grid_step_m: GRID_STEP_M,
        length_m: axis.length,
        profile: line_profile(&axis, line),
        laps,
        missing,
    })
}

/// The curves of the laps from `cutoff` to `until`, measured against the reference
/// the whole history chose, with the reference a chart opens on for the
/// highlighted attempt. The time chips filter this way, so a chip change
/// computes nothing, and a kept lap shares its curve with the held one rather
/// than copying it. The previous record is kept whatever its date.
pub(crate) fn in_range(
    curves: &FfiSectionLapCurves,
    cutoff: i64,
    until: i64,
    highlight: Option<&str>,
) -> Option<FfiSectionLapCurves> {
    let cutoff = cutoff as f64;
    let until = until as f64;
    let ranged = |deltas: &Option<FfiDirectionDeltas>| {
        let deltas = deltas.as_ref()?;
        compared(
            deltas.reference_activity_id.clone(),
            deltas.reference_source,
            deltas
                .laps
                .iter()
                .filter(|lap| (cutoff..=until).contains(&lap.activity_date))
                .cloned()
                .collect(),
            deltas
                .missing
                .iter()
                .filter(|lap| (cutoff..=until).contains(&lap.activity_date))
                .cloned()
                .collect(),
            deltas.previous_record.clone(),
            highlight,
        )
    };
    either(FfiSectionLapCurves {
        grid_step_m: curves.grid_step_m,
        split_step_m: curves.split_step_m,
        section_length_m: curves.section_length_m,
        forward: ranged(&curves.forward),
        reverse: ranged(&curves.reverse),
    })
}

/// The curves read on a pooled connection, with no engine lock.
pub(crate) mod pooled {
    use std::cell::Cell;
    use std::sync::Arc;

    use rusqlite::Connection;

    use crate::{
        FfiLapSeriesKind, FfiLapSeriesRead, FfiSectionLapCurves, SectionPerformanceResult,
    };

    thread_local! {
        static COMPUTATIONS: Cell<usize> = const { Cell::new(0) };
        static DECODES: Cell<usize> = const { Cell::new(0) };
    }

    #[cfg(test)]
    pub(crate) fn reset_test_counters() {
        COMPUTATIONS.with(|count| count.set(0));
        DECODES.with(|count| count.set(0));
    }

    /// How many times this thread has computed a section's curves in full.
    #[cfg(test)]
    pub(crate) fn computations() -> usize {
        COMPUTATIONS.with(Cell::get)
    }

    fn count(counter: &'static std::thread::LocalKey<Cell<usize>>) {
        counter.with(|count| count.set(count.get() + 1));
    }

    /// Whether a read computes the curves it does not hold, or leaves them
    /// owed. Computing them decodes a track and a time stream for every lap
    /// over the whole history, which on a well-ridden section or route takes
    /// longer than a tap may block, so a screen's own read only serves them
    /// once held.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) enum CurveRead {
        Held,
        Computed,
    }

    /// One section's curves under one sport filter over the whole included
    /// history, cached until the database moves. `None` when `read` is
    /// [`CurveRead::Held`] and they are not held.
    pub(crate) fn cached_lap_curves(
        conn: &Connection,
        section_id: &str,
        sport_type_filter: Option<&str>,
        read: CurveRead,
    ) -> Option<Arc<Option<FfiSectionLapCurves>>> {
        let key = match sport_type_filter {
            Some(sport) => format!("{section_id}:{sport}"),
            None => section_id.to_string(),
        };
        match read {
            CurveRead::Held => crate::persistence::read_cache::held_lap_curves(conn, &key),
            CurveRead::Computed => Some(crate::persistence::read_cache::lap_curves(
                conn,
                &key,
                || lap_curves(conn, section_id, sport_type_filter),
            )),
        }
    }

    /// One route's curves under one sport filter, over the included attempts
    /// `attempts` reads, cached until the database moves. `None` when `read`
    /// is [`CurveRead::Held`] and they are not held.
    pub(crate) fn cached_route_lap_curves(
        conn: &Connection,
        route_id: &str,
        sport_type_filter: Option<&str>,
        read: CurveRead,
        attempts: impl FnOnce() -> SectionPerformanceResult,
    ) -> Option<Arc<Option<FfiSectionLapCurves>>> {
        // Keyed apart from the sections, whose ids a route's may share.
        let key = match sport_type_filter {
            Some(sport) => format!("route:{route_id}:{sport}"),
            None => format!("route:{route_id}"),
        };
        match read {
            CurveRead::Held => crate::persistence::read_cache::held_lap_curves(conn, &key),
            CurveRead::Computed => Some(crate::persistence::read_cache::lap_curves(
                conn,
                &key,
                || route_lap_curves(conn, route_id, attempts()),
            )),
        }
    }

    /// An attempt's lap runs to the end of whatever track it has.
    fn whole_activities(attempts: &mut SectionPerformanceResult) {
        for lap in attempts.records.iter_mut().flat_map(|r| r.laps.iter_mut()) {
            lap.end_index = u32::MAX;
        }
    }

    /// A route's curves along its representative's track, each attempt one
    /// lap over its whole activity. The reference the athlete set is the
    /// representative they chose; one the grouping picked is no choice.
    fn route_lap_curves(
        conn: &Connection,
        route_id: &str,
        mut attempts: SectionPerformanceResult,
    ) -> Option<FfiSectionLapCurves> {
        use crate::persistence::fitness::performances::laps;
        use crate::persistence::routes::pooled as routes;
        count(&COMPUTATIONS);
        if attempts.records.is_empty() {
            return None;
        }
        let line = routes::representative_route(conn, route_id)?;
        whole_activities(&mut attempts);
        let athlete_set = routes::chosen_representative(conn, route_id);
        super::lap_curves(
            &line,
            &attempts,
            athlete_set.as_deref(),
            |id| {
                count(&DECODES);
                crate::persistence::activities::pooled::recorded_track(conn, id)
            },
            |id| {
                count(&DECODES);
                laps::time_stream(conn, id).map(|(times, _)| times)
            },
        )
    }

    fn lap_curves(
        conn: &Connection,
        section_id: &str,
        sport_type_filter: Option<&str>,
    ) -> Option<FfiSectionLapCurves> {
        use crate::persistence::fitness::performances::{laps, pooled as performances};
        count(&COMPUTATIONS);
        let perf = performances::cached_section_performances(conn, section_id, sport_type_filter);
        if perf.records.is_empty() {
            return None;
        }
        let line = crate::persistence::sections::geometry::stored_line(conn, section_id).ok()?;
        let athlete_set =
            crate::persistence::sections::history::pooled::athlete_reference(conn, section_id);
        super::lap_curves(
            &line,
            &perf,
            athlete_set.as_deref(),
            |id| {
                count(&DECODES);
                crate::persistence::activities::pooled::recorded_track(conn, id)
            },
            |id| {
                count(&DECODES);
                laps::time_stream(conn, id).map(|(times, _)| times)
            },
        )
    }
    /// The key an ask of chosen laps is cached under: the laps in the order
    /// asked, the series as a set.
    fn series_key(
        subject: &str,
        sport_type_filter: Option<&str>,
        asked: &[(String, u32)],
        kinds: &[FfiLapSeriesKind],
    ) -> String {
        let mut streams: Vec<&str> = kinds.iter().map(|kind| kind.stream()).collect();
        streams.sort_unstable();
        streams.dedup();
        let laps: Vec<String> = asked
            .iter()
            .map(|(id, start)| format!("{id}@{start}"))
            .collect();
        format!(
            "series:{subject}:{}:{}:{}",
            sport_type_filter.unwrap_or_default(),
            laps.join(","),
            streams.join(",")
        )
    }

    fn decode_track(conn: &Connection, id: &str) -> Option<Vec<tracematch::GpsPoint>> {
        count(&DECODES);
        crate::persistence::activities::pooled::recorded_track(conn, id)
    }

    fn decode_times(conn: &Connection, id: &str) -> Option<Vec<u32>> {
        count(&DECODES);
        crate::persistence::fitness::performances::laps::time_stream(conn, id)
            .map(|(times, _)| times)
    }

    fn decode_series(
        conn: &Connection,
        id: &str,
        kind: FfiLapSeriesKind,
    ) -> Option<Vec<Option<f64>>> {
        count(&DECODES);
        let series = crate::persistence::streams::pooled::activity_series(conn, id, kind.stream())?;
        if kind != FfiLapSeriesKind::Cadence {
            return Some(series);
        }
        // Stored cycles a minute become the sport's own unit, as the activity page shows them.
        let sport = crate::persistence::activities::pooled::metrics_of(conn, id)
            .map(|metrics| metrics.sport_type)
            .unwrap_or_default();
        Some(
            series
                .into_iter()
                .map(|value| value.map(|stored| crate::sport::cadence_per_minute(&sport, stored)))
                .collect(),
        )
    }

    fn decode_sport(conn: &Connection, id: &str) -> Option<String> {
        conn.query_row(
            "SELECT sport_type FROM activity_metrics WHERE activity_id = ?",
            [id],
            |row| row.get(0),
        )
        .ok()
    }

    /// The streams of chosen laps of one section along its stored line, under
    /// one sport filter, cached until the database moves. More laps than a
    /// read answers are refused before anything is computed or held.
    pub(crate) fn cached_section_lap_series(
        conn: &Connection,
        section_id: &str,
        sport_type_filter: Option<&str>,
        asked: &[(String, u32)],
        kinds: &[FfiLapSeriesKind],
    ) -> Arc<Result<FfiLapSeriesRead, String>> {
        if let Err(refusal) = super::refuse_overlong(asked.len()) {
            return Arc::new(Err(refusal));
        }
        let key = series_key(section_id, sport_type_filter, asked, kinds);
        crate::persistence::read_cache::lap_series(conn, &key, || {
            use crate::persistence::fitness::performances::pooled as performances;
            count(&COMPUTATIONS);
            let perf =
                performances::cached_section_performances(conn, section_id, sport_type_filter);
            let line = crate::persistence::sections::geometry::stored_line(conn, section_id)?;
            super::lap_series(
                &line,
                &perf,
                asked,
                kinds,
                |id| decode_track(conn, id),
                |id| decode_times(conn, id),
                |id, kind| decode_series(conn, id, kind),
                |id| decode_sport(conn, id),
            )
        })
    }

    /// The streams of chosen attempts of one route along its representative's
    /// track, each attempt one lap over its whole activity.
    pub(crate) fn cached_route_lap_series(
        conn: &Connection,
        route_id: &str,
        sport_type_filter: Option<&str>,
        asked: &[(String, u32)],
        kinds: &[FfiLapSeriesKind],
    ) -> Arc<Result<FfiLapSeriesRead, String>> {
        if let Err(refusal) = super::refuse_overlong(asked.len()) {
            return Arc::new(Err(refusal));
        }
        // Keyed apart from the sections, whose ids a route's may share.
        let key = series_key(
            &format!("route:{route_id}"),
            sport_type_filter,
            asked,
            kinds,
        );
        crate::persistence::read_cache::lap_series(conn, &key, || {
            use crate::persistence::fitness::performances::{
                laps, route_attempts, route_performances_of,
            };
            use crate::persistence::routes::pooled as routes;
            count(&COMPUTATIONS);
            let line = routes::representative_route(conn, route_id)
                .ok_or_else(|| format!("route {route_id} has no track to draw along"))?;
            let distance = routes::group_by_id(conn, route_id)
                .and_then(|group| {
                    crate::persistence::activities::pooled::metrics_of(
                        conn,
                        &group.representative_id,
                    )
                })
                .map_or(0.0, |metrics| metrics.distance);
            let performed = route_performances_of(conn, route_id, None, sport_type_filter);
            let outings = crate::persistence::ride_identity::outings_among(
                conn,
                performed
                    .performances
                    .iter()
                    .map(|p| p.activity_id.as_str()),
            );
            let mut attempts = route_attempts(&performed, distance, laps::Rows::Included, &outings);
            whole_activities(&mut attempts);
            super::lap_series(
                &line,
                &attempts,
                asked,
                kinds,
                |id| decode_track(conn, id),
                |id| decode_times(conn, id),
                |id, kind| decode_series(conn, id, kind),
                |id| decode_sport(conn, id),
            )
        })
    }
}

#[cfg(test)]
#[path = "tests/lap_curves.rs"]
mod tests;
