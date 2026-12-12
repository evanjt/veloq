//! The range each direction's scatter axis draws, and the points past it.
//!
//! One stopped attempt would otherwise stretch the axis until the rest sit in
//! a line, so the range covers the 5th to 95th percentile of the direction's
//! counted attempts, widened to hold the record and the highlighted attempt,
//! and padded. A counted point past it is flagged on the side it lies, and the
//! screen draws it at the edge. An attempt outside the distance band is never
//! flagged or counted: inside the range it is drawn as it is, and past the
//! range it is not drawn at all. The range holds counted attempts at any
//! count; an outside-band attempt sets it only when none is counted. A section ranges on speed and a route on
//! time, the axis each screen draws.

use crate::{
    FfiFocusRange, FfiOffScale, FfiPerformanceSubject, FfiRecordStep, FfiScatterFocus,
    FfiSectionChartPoint,
};

/// Lower and upper percentile of the counted attempts the range covers.
const LOW_PERCENTILE: f64 = 0.05;
const HIGH_PERCENTILE: f64 = 0.95;

/// Fewest counted attempts a direction needs before any is flagged. Below
/// ten, the 5th and 95th percentiles sit within one attempt of the fastest
/// and slowest, so trimming would cut a real attempt rather than a tail; the
/// range then holds every counted point.
const MIN_TRIMMED_ATTEMPTS: usize = 10;

/// Share of the range's span added at each end.
const PADDING: f64 = 0.12;

/// Share of the value added at each end when every point has the same one.
const FLAT_PADDING: f64 = 0.05;

/// The value a point is placed at on the axis.
fn axis_value(point: &FfiSectionChartPoint, subject: FfiPerformanceSubject) -> f64 {
    match subject {
        FfiPerformanceSubject::Section => point.speed,
        FfiPerformanceSubject::Route => f64::from(point.section_time),
    }
}

/// Quantile of sorted values by linear interpolation between order
/// statistics.
fn quantile(sorted: &[f64], q: f64) -> f64 {
    let position = q * (sorted.len() - 1) as f64;
    let below = position.floor() as usize;
    let above = position.ceil() as usize;
    sorted[below] + (sorted[above] - sorted[below]) * (position - below as f64)
}

/// Where `value` lies against `range`. Slow is low speed or long time.
fn side(value: f64, range: &FfiFocusRange, subject: FfiPerformanceSubject) -> FfiOffScale {
    let (below, above) = match subject {
        FfiPerformanceSubject::Section => (FfiOffScale::Slow, FfiOffScale::Fast),
        FfiPerformanceSubject::Route => (FfiOffScale::Fast, FfiOffScale::Slow),
    };
    if value < range.low {
        below
    } else if value > range.high {
        above
    } else {
        FfiOffScale::None
    }
}

/// Where `point` lies against its direction's `range`. An attempt outside the
/// distance band is never past the range, so it is never flagged.
fn flag(
    point: &FfiSectionChartPoint,
    range: &FfiFocusRange,
    subject: FfiPerformanceSubject,
) -> FfiOffScale {
    if point.outside_distance_band {
        FfiOffScale::None
    } else {
        side(axis_value(point, subject), range, subject)
    }
}

/// The range of the direction `point` belongs to, if that direction has one.
fn range_of<'a>(
    focus: &'a FfiScatterFocus,
    point: &FfiSectionChartPoint,
) -> Option<&'a FfiFocusRange> {
    if point.direction == "reverse" {
        focus.reverse.as_ref()
    } else {
        focus.forward.as_ref()
    }
}

/// Whether the scatter leaves `point` undrawn: an attempt outside the distance
/// band that lies past its direction's range. The attempt list keeps it.
pub(crate) fn is_undrawn(
    point: &FfiSectionChartPoint,
    focus: &FfiScatterFocus,
    subject: FfiPerformanceSubject,
) -> bool {
    point.outside_distance_band
        && range_of(focus, point).is_some_and(|range| {
            side(axis_value(point, subject), range, subject) != FfiOffScale::None
        })
}

/// One direction's range over its drawn points, or `None` with no point.
fn direction_range(
    drawn: &[&FfiSectionChartPoint],
    subject: FfiPerformanceSubject,
    highlight: Option<&str>,
) -> Option<FfiFocusRange> {
    let values = |points: &mut dyn Iterator<Item = &&FfiSectionChartPoint>| -> Vec<f64> {
        points
            .map(|p| axis_value(p, subject))
            .filter(|v| v.is_finite())
            .collect()
    };
    let mut counted = values(&mut drawn.iter().filter(|p| !p.outside_distance_band));
    counted.sort_by(f64::total_cmp);
    let (mut low, mut high) = if counted.len() >= MIN_TRIMMED_ATTEMPTS {
        (
            quantile(&counted, LOW_PERCENTILE),
            quantile(&counted, HIGH_PERCENTILE),
        )
    } else {
        // Outside-band attempts set the range only when no attempt is counted.
        let held = if counted.is_empty() {
            values(&mut drawn.iter())
        } else {
            counted
        };
        (
            held.iter().copied().reduce(f64::min)?,
            held.iter().copied().reduce(f64::max)?,
        )
    };
    // The record and the highlighted attempt are what the screen is about, so
    // they are always on the axis.
    let kept = values(
        &mut drawn
            .iter()
            .filter(|p| p.is_best || highlight.is_some_and(|id| p.activity_id == id)),
    );
    for value in kept {
        low = low.min(value);
        high = high.max(value);
    }
    let span = high - low;
    let pad = if span > 0.0 {
        span * PADDING
    } else {
        low.abs() * FLAT_PADDING
    };
    Some(FfiFocusRange {
        high_pace: None,
        low_pace: None,
        mid_pace: None,
        pace_ticks_metric: Vec::new(),
        pace_ticks_imperial: Vec::new(),
        low: low - pad,
        high: high + pad,
        slow_count: 0,
        fast_count: 0,
    })
}

/// Each direction's focus range over `points`, flagging every point past it
/// and counting them.
pub(crate) fn scatter_focus(
    points: &mut [FfiSectionChartPoint],
    subject: FfiPerformanceSubject,
    highlight: Option<&str>,
) -> FfiScatterFocus {
    let range = |reverse: bool| {
        let drawn: Vec<&FfiSectionChartPoint> = points
            .iter()
            .filter(|p| (p.direction == "reverse") == reverse)
            .collect();
        direction_range(&drawn, subject, highlight)
    };
    let mut focus = FfiScatterFocus {
        forward: range(false),
        reverse: range(true),
    };
    for point in points.iter_mut() {
        let range = if point.direction == "reverse" {
            focus.reverse.as_mut()
        } else {
            focus.forward.as_mut()
        };
        let Some(range) = range else { continue };
        point.off_scale = flag(point, range, subject);
        match point.off_scale {
            FfiOffScale::Slow => range.slow_count += 1,
            FfiOffScale::Fast => range.fast_count += 1,
            FfiOffScale::None => {}
        }
    }
    focus
}

/// Fewest record steps inside the range for the progression to be returned.
const MIN_PROGRESSION_STEPS: usize = 2;

/// Empties `steps` unless at least two of them lie inside `range`, on the axis
/// the screen draws: one step is a point, not a staircase.
pub(crate) fn limit_progression(
    steps: &mut Vec<FfiRecordStep>,
    range: Option<&FfiFocusRange>,
    subject: FfiPerformanceSubject,
) {
    let inside = range.map_or(0, |range| {
        steps
            .iter()
            .filter(|step| {
                let value = match subject {
                    FfiPerformanceSubject::Section => step.speed,
                    FfiPerformanceSubject::Route => step.section_time,
                };
                (range.low..=range.high).contains(&value)
            })
            .count()
    });
    if inside < MIN_PROGRESSION_STEPS {
        steps.clear();
    }
}

/// Flag `points` against a focus already taken, counting none of them: the
/// excluded attempts the show-excluded view draws on the same axis.
pub(crate) fn flag_against(
    points: &mut [FfiSectionChartPoint],
    focus: &FfiScatterFocus,
    subject: FfiPerformanceSubject,
) {
    for point in points.iter_mut() {
        point.off_scale =
            range_of(focus, point).map_or(FfiOffScale::None, |range| flag(point, range, subject));
    }
}

#[cfg(test)]
#[path = "tests/scatter_focus.rs"]
mod tests;
