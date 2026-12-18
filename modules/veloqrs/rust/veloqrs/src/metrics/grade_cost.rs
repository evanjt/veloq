//! One grade factor per direction of a line, from a published running-cost curve.
//!
//! The factor is the length-weighted mean of C(i)/C(0) over the line, where C
//! is the metabolic cost of running at gradient `i` (rise over run) in the
//! fifth-order fit of Minetti, Moia, Roi, Susta and Ferretti, "Energy cost of
//! walking and running at extreme uphill and downhill slopes", Journal of
//! Applied Physiology 93, 2002: C(i) = 155.4 i^5 - 30.4 i^4 - 43.3 i^3 plus
//! 46.3 i^2 plus 19.5 i plus 3.6, in J/(kg m). A pace on the line is divided by
//! the factor of its direction to give the pace the same effort would hold on
//! the flat. No sample of any attempt is read: only the line's own elevation.
//!
//! A line that cannot be judged honestly is withheld with its reason, so a
//! missing elevation or a cliff never reaches a screen as a factor.

use tracematch::GpsPoint;
use tracematch::geo_utils::haversine_distance;

/// Even step the line is resampled to, in metres.
const STEP_M: f64 = 10.0;

/// Distance the elevation is smoothed over, in metres. A shorter line is
/// smoothed over its whole length.
const SMOOTHING_M: f64 = 100.0;

/// Least share of points that must carry an elevation.
const MIN_COVERAGE: f64 = 0.9;

/// Smoothed gradient past which a step is too steep for the fit to be trusted.
const MAX_TRUSTED_GRADIENT: f64 = 0.20;

/// Share of the length that may exceed [`MAX_TRUSTED_GRADIENT`].
const MAX_STEEP_SHARE: f64 = 0.1;

/// Steepest gradient the cost curve was measured at, in either direction. The
/// curve is never read past it: a line with any smoothed step steeper than this
/// is withheld, whatever share of its length that step covers.
const MAX_MEASURED_GRADIENT: f64 = 0.45;

/// A line shorter than this has no gradient worth reading, in metres.
const MIN_LENGTH_M: f64 = 1.0;

/// Cost at a gradient of zero, J/(kg m).
const FLAT_COST: f64 = 3.6;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DirectionFactors {
    pub forward: f64,
    pub reverse: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Withheld {
    /// Fewer than two points, or no length to speak of.
    TooShort,
    /// No point carries an elevation.
    NoElevation,
    /// Under 90 % of the points carry an elevation.
    LowCoverage,
    /// A step is steeper than the curve was measured at, or more than a tenth of
    /// the length is steeper than the fit is trusted at.
    TooSteep,
}

/// Cost of running at `gradient` relative to the flat, C(i)/C(0). The fit was
/// measured only within [`MAX_MEASURED_GRADIENT`] either side of zero. Past that
/// range the polynomial extrapolates, and [`direction_factors`] never passes such
/// a gradient in.
pub fn running_cost_ratio(gradient: f64) -> f64 {
    let i = gradient;
    let cost = ((((155.4 * i - 30.4) * i - 43.3) * i + 46.3) * i + 19.5) * i + FLAT_COST;
    cost / FLAT_COST
}

/// The factor each direction of `line` runs at, forward as given and reverse
/// along the same points backwards.
pub fn direction_factors(line: &[GpsPoint]) -> Result<DirectionFactors, Withheld> {
    if line.len() < 2 {
        return Err(Withheld::TooShort);
    }
    let carrying = line.iter().filter(|p| p.elevation.is_some()).count();
    if carrying == 0 {
        return Err(Withheld::NoElevation);
    }
    if (carrying as f64) < MIN_COVERAGE * line.len() as f64 {
        return Err(Withheld::LowCoverage);
    }

    let profile = elevation_profile(line);
    let length = profile.last().map_or(0.0, |&(d, _)| d);
    if !length.is_finite() || length < MIN_LENGTH_M {
        return Err(Withheld::TooShort);
    }

    let steps = (length / STEP_M).round().max(1.0) as usize;
    let step = length / steps as f64;
    let elevations = resample(&profile, steps, step);
    let smoothed = smooth(&elevations, ((SMOOTHING_M / step) / 2.0).floor() as usize);
    let gradients: Vec<f64> = smoothed.windows(2).map(|w| (w[1] - w[0]) / step).collect();

    if gradients.iter().any(|g| g.abs() > MAX_MEASURED_GRADIENT) {
        return Err(Withheld::TooSteep);
    }

    let too_steep = gradients
        .iter()
        .filter(|g| g.abs() > MAX_TRUSTED_GRADIENT)
        .count();
    if too_steep as f64 > MAX_STEEP_SHARE * gradients.len() as f64 {
        return Err(Withheld::TooSteep);
    }

    let mean = |sign: f64| {
        gradients
            .iter()
            .map(|&g| running_cost_ratio(sign * g))
            .sum::<f64>()
            / gradients.len() as f64
    };
    Ok(DirectionFactors {
        forward: mean(1.0),
        reverse: mean(-1.0),
    })
}

/// Grade in per cent at each sample: the elevation's change over the
/// [`SMOOTHING_M`] of ground around it, narrowed at the ends. `distance` is
/// metres along the track and `elevation` metres, sample for sample. A sample
/// with no distance or elevation is NaN, and so is the whole answer's place for
/// a line that covers no ground.
pub fn grade_percent(distance: &[f64], elevation: &[f64]) -> Vec<f64> {
    let mut profile: Vec<(f64, f64)> = Vec::with_capacity(elevation.len());
    for (&d, &e) in distance.iter().zip(elevation) {
        if d.is_finite() && e.is_finite() {
            let along = profile.last().map_or(d, |&(last, _)| d.max(last));
            profile.push((along, e));
        }
    }
    let (Some(&(start, _)), Some(&(end, _))) = (profile.first(), profile.last()) else {
        return Vec::new();
    };
    if end - start < MIN_LENGTH_M {
        return Vec::new();
    }
    elevation
        .iter()
        .enumerate()
        .map(|(i, e)| {
            let d = distance.get(i).copied().unwrap_or(f64::NAN);
            if !d.is_finite() || !e.is_finite() {
                return f64::NAN;
            }
            let from = (d - SMOOTHING_M / 2.0).clamp(start, end);
            let to = (d + SMOOTHING_M / 2.0).clamp(start, end);
            if to - from < MIN_LENGTH_M {
                return f64::NAN;
            }
            (interpolate(&profile, to) - interpolate(&profile, from)) / (to - from) * 100.0
        })
        .collect()
}

/// Cumulative distance against elevation at each point carrying one, with the
/// points between them filled by their neighbours' mean slope. The ends take
/// the nearest known elevation.
fn elevation_profile(line: &[GpsPoint]) -> Vec<(f64, f64)> {
    let mut distance = Vec::with_capacity(line.len());
    let mut along = 0.0;
    distance.push(0.0);
    for w in line.windows(2) {
        along += haversine_distance(&w[0], &w[1]);
        distance.push(along);
    }
    let known: Vec<(f64, f64)> = line
        .iter()
        .zip(&distance)
        .filter_map(|(p, &d)| p.elevation.map(|e| (d, e)))
        .collect();
    line.iter()
        .zip(&distance)
        .map(|(_, &d)| (d, interpolate(&known, d)))
        .collect()
}

/// Elevation at distance `d` along a profile sorted by distance, held at the
/// first and last value beyond its ends.
fn interpolate(profile: &[(f64, f64)], d: f64) -> f64 {
    let after = profile.partition_point(|&(x, _)| x < d);
    if after == 0 {
        return profile[0].1;
    }
    if after == profile.len() {
        return profile[after - 1].1;
    }
    let (x0, y0) = profile[after - 1];
    let (x1, y1) = profile[after];
    if x1 <= x0 {
        return y1;
    }
    y0 + (y1 - y0) * (d - x0) / (x1 - x0)
}

fn resample(profile: &[(f64, f64)], steps: usize, step: f64) -> Vec<f64> {
    (0..=steps)
        .map(|k| interpolate(profile, k as f64 * step))
        .collect()
}

/// Box mean over `half` samples either side. Near an end the window narrows
/// to stay centred, so a straight slope is returned unchanged.
fn smooth(values: &[f64], half: usize) -> Vec<f64> {
    let last = values.len() - 1;
    (0..values.len())
        .map(|i| {
            let h = half.min(i).min(last - i);
            let window = &values[i - h..=i + h];
            window.iter().sum::<f64>() / window.len() as f64
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Metres per degree of latitude on the haversine sphere.
    const M_PER_DEG: f64 = 111_194.926_6;

    fn line(length_m: f64, n: usize, elevation: impl Fn(f64) -> Option<f64>) -> Vec<GpsPoint> {
        (0..n)
            .map(|k| {
                let d = length_m * k as f64 / (n - 1) as f64;
                let mut p = GpsPoint::new(d / M_PER_DEG, 0.0);
                p.elevation = elevation(d);
                p
            })
            .collect()
    }

    fn slope(length_m: f64, grade: f64) -> Vec<GpsPoint> {
        line(length_m, 101, |d| Some(100.0 + grade * d))
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn flat_line_costs_nothing_extra_either_way() {
        let f = direction_factors(&slope(1000.0, 0.0)).unwrap();
        assert!((f.forward - 1.0).abs() < 1e-9);
        assert!((f.reverse - 1.0).abs() < 1e-9);
    }

    #[test]
    fn even_five_percent_line_matches_the_published_curve() {
        let f = direction_factors(&slope(1000.0, 0.05)).unwrap();
        assert!((f.forward - 1.301).abs() < 0.001, "{}", f.forward);
        assert!((f.reverse - 0.763).abs() < 0.001, "{}", f.reverse);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reversing_the_line_swaps_the_factors() {
        let hill = line(1500.0, 151, |d| Some(50.0 + 30.0 * (d / 300.0).sin()));
        let mut back = hill.clone();
        back.reverse();
        let a = direction_factors(&hill).unwrap();
        let b = direction_factors(&back).unwrap();
        assert!((a.forward - b.reverse).abs() < 1e-9);
        assert!((a.reverse - b.forward).abs() < 1e-9);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_metre_of_noise_on_a_flat_line_moves_neither_factor_a_percent() {
        let noisy = line(1000.0, 201, |d| {
            Some(
                100.0
                    + if ((d / 5.0) as usize).is_multiple_of(2) {
                        0.5
                    } else {
                        -0.5
                    },
            )
        });
        let f = direction_factors(&noisy).unwrap();
        assert!((f.forward - 1.0).abs() < 0.01, "{}", f.forward);
        assert!((f.reverse - 1.0).abs() < 0.01, "{}", f.reverse);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn eighty_percent_coverage_is_withheld() {
        let partial = line(1000.0, 101, |d| {
            if ((d / 10.0) as usize).is_multiple_of(5) {
                None
            } else {
                Some(d * 0.02)
            }
        });
        assert_eq!(direction_factors(&partial), Err(Withheld::LowCoverage));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn no_elevation_is_withheld() {
        let bare = line(1000.0, 101, |_| None);
        assert_eq!(direction_factors(&bare), Err(Withheld::NoElevation));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_thirty_percent_line_is_withheld() {
        assert_eq!(
            direction_factors(&slope(500.0, 0.30)),
            Err(Withheld::TooSteep)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_short_cliff_inside_a_long_line_is_tolerated_but_a_long_one_is_not() {
        let with_ramp = |ramp_m: f64| {
            line(2000.0, 401, move |d| {
                Some(if d < ramp_m { 0.3 * d } else { 0.3 * ramp_m })
            })
        };
        assert!(direction_factors(&with_ramp(100.0)).is_ok());
        assert_eq!(
            direction_factors(&with_ramp(400.0)),
            Err(Withheld::TooSteep)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_single_altimeter_spike_withholds_a_long_gentle_line() {
        let spiked = line(6000.0, 601, |d| {
            let hill = 50.0 + 30.0 * (d / 300.0).sin();
            Some(if (d - 3000.0).abs() < 1e-6 {
                hill + 350.0
            } else {
                hill
            })
        });
        assert_eq!(direction_factors(&spiked), Err(Withheld::TooSteep));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_step_inside_the_measured_range_answers_while_it_is_a_tenth_or_less() {
        let ramp = line(6000.0, 601, |d| Some(100.0 + 0.44 * d.min(300.0)));
        let f = direction_factors(&ramp).unwrap();
        assert!(f.forward > 0.0, "{}", f.forward);
        assert!(f.reverse > 0.0, "{}", f.reverse);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_step_past_the_measured_range_is_withheld_at_any_length() {
        let ramp = line(6000.0, 601, |d| Some(100.0 + 0.46 * d.min(300.0)));
        assert_eq!(direction_factors(&ramp), Err(Withheld::TooSteep));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn empty_and_single_point_lines_are_withheld() {
        assert_eq!(direction_factors(&[]), Err(Withheld::TooShort));
        let one = [GpsPoint::with_elevation(0.0, 0.0, 10.0)];
        assert_eq!(direction_factors(&one), Err(Withheld::TooShort));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_line_that_does_not_move_is_withheld() {
        let still = [GpsPoint::with_elevation(0.0, 0.0, 10.0); 5];
        assert_eq!(direction_factors(&still), Err(Withheld::TooShort));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn short_line_is_smoothed_over_its_whole_length() {
        let f = direction_factors(&slope(40.0, 0.05)).unwrap();
        assert!((f.forward - 1.301).abs() < 0.001);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sample_takes_its_grade_from_the_hundred_metres_around_it() {
        let distance: Vec<f64> = (0..=1000).map(f64::from).collect();
        let elevation: Vec<f64> = distance
            .iter()
            .map(|d| 0.1 * (d - 500.0).max(0.0))
            .collect();
        let grade = grade_percent(&distance, &elevation);
        // 50 m ahead of the sample reaches the start of the climb and no more.
        assert!(grade[450].abs() < 1e-9, "{}", grade[450]);
        assert!((grade[451] - 0.1).abs() < 1e-9, "{}", grade[451]);
        assert!((grade[460] - 1.0).abs() < 1e-9, "{}", grade[460]);
    }
}
