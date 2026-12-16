//! Both directions' attempts on one grade-adjusted scale.
//!
//! An attempt's speed is multiplied by its direction's factor and its time
//! divided by it, so a run up a slope and a run down it that cost the same
//! energy read the same. The factor is one constant per direction, from the
//! line's recorded elevation, so it changes no order inside a direction. The
//! trend, histogram and range are the ones each direction gets on its own,
//! taken here over the adjusted attempts as though they all ran one way.

use super::attempt_histogram::{MIN_ATTEMPTS, section_histograms};
use super::pace_text::{stamp_focus, stamp_histogram, text_of};
use super::scatter_focus::{is_undrawn, scatter_focus};
use crate::metrics::grade_cost::{DirectionFactors, Withheld, direction_factors};
use crate::stats::trend_curve::trend_curves;
use crate::{
    FfiGradeAdjusted, FfiGradeAdjustedAttempt, FfiGradeAdjustedWithheld, FfiPerformanceSubject,
    FfiScatterFocus, FfiSectionChartPoint,
};

impl From<Withheld> for FfiGradeAdjustedWithheld {
    fn from(reason: Withheld) -> Self {
        match reason {
            // A line with no length has no climb on it either.
            Withheld::TooShort | Withheld::NoElevation => Self::NoElevation,
            Withheld::LowCoverage => Self::LowCoverage,
            Withheld::TooSteep => Self::TooSteep,
        }
    }
}

/// Why the counted attempts cannot be compared across directions, if they
/// cannot. An attempt outside a route's distance band is not counted.
fn too_little_to_compare(points: &[FfiSectionChartPoint]) -> Option<FfiGradeAdjustedWithheld> {
    let counted = points.iter().filter(|p| !p.outside_distance_band);
    let total = counted.clone().count();
    let reverse = counted.filter(|p| p.direction == "reverse").count();
    if total == 0 {
        Some(FfiGradeAdjustedWithheld::TooFewAttempts)
    } else if reverse == 0 || reverse == total {
        Some(FfiGradeAdjustedWithheld::OneDirection)
    } else if total < MIN_ATTEMPTS {
        Some(FfiGradeAdjustedWithheld::TooFewAttempts)
    } else {
        None
    }
}

/// `point` on the adjusted scale. Every one reads as the same direction, so
/// the functions that split by direction take them all together.
fn adjust(point: &FfiSectionChartPoint, factors: DirectionFactors) -> FfiSectionChartPoint {
    let factor = if point.direction == "reverse" {
        factors.reverse
    } else {
        factors.forward
    };
    FfiSectionChartPoint {
        speed: point.speed * factor,
        section_time: (f64::from(point.section_time) / factor).round() as u32,
        direction: "same".to_string(),
        ..point.clone()
    }
}

/// The adjusted attempts, trend, histogram and range over a range's chart
/// `points`, or why there are none. `drawn` is the focus the real scatter
/// draws by: an attempt it leaves undrawn has no point to adjust. `line` is
/// read only once the sport and the attempts can use it.
pub(crate) fn grade_adjusted(
    points: &[FfiSectionChartPoint],
    drawn: &FfiScatterFocus,
    subject: FfiPerformanceSubject,
    section_distance: Option<f64>,
    sport: Option<&str>,
    highlight: Option<&str>,
    line: impl FnOnce() -> Option<Vec<crate::GpsPoint>>,
) -> Result<FfiGradeAdjusted, FfiGradeAdjustedWithheld> {
    let sport = sport
        .filter(|sport| crate::sport::is_running(sport))
        .ok_or(FfiGradeAdjustedWithheld::Sport)?;
    if let Some(reason) = too_little_to_compare(points) {
        return Err(reason);
    }
    let line = line().ok_or(FfiGradeAdjustedWithheld::NoElevation)?;
    let factors = direction_factors(&line)?;

    let mut adjusted: Vec<FfiSectionChartPoint> =
        points.iter().map(|point| adjust(point, factors)).collect();
    let focus = scatter_focus(&mut adjusted, subject, highlight);
    let trend = trend_curves(&adjusted);
    let mut histogram = section_histograms(&adjusted, section_distance).forward;
    stamp_histogram(&mut histogram, sport);

    let attempts = points
        .iter()
        .zip(&adjusted)
        .filter(|(point, adjusted)| {
            !is_undrawn(point, drawn, subject) && !is_undrawn(adjusted, &focus, subject)
        })
        .map(|(_, adjusted)| FfiGradeAdjustedAttempt {
            lap_id: adjusted.lap_id.clone(),
            speed: adjusted.speed,
            speed_pace: text_of(adjusted.speed, sport),
            time_secs: (subject == FfiPerformanceSubject::Route).then_some(adjusted.section_time),
            off_scale: adjusted.off_scale,
        })
        .collect();

    let mut focus = focus.forward;
    let trend = match subject {
        FfiPerformanceSubject::Section => {
            stamp_focus(&mut focus, sport);
            trend.forward_speed
        }
        // A route's axis is time, which has no pace to print.
        FfiPerformanceSubject::Route => trend.forward_time,
    };
    Ok(FfiGradeAdjusted {
        forward_factor: factors.forward,
        reverse_factor: factors.reverse,
        attempts,
        trend,
        histogram: histogram.ok_or(FfiGradeAdjustedWithheld::TooFewAttempts)?,
        focus: focus.ok_or(FfiGradeAdjustedWithheld::TooFewAttempts)?,
    })
}
