//! One rule for "is this better, worse, or the same".
//!
//! Every trend chip, ranking score and wellness label used to carry its own
//! copy of the same three-way comparison, each with its own inequality and its
//! own idea of which direction counted as better. The deadband stays a
//! parameter because the screens genuinely disagree on how big a move has to
//! be, but the comparison itself lives here.
//!
//! A verdict on a whole series, rather than on two numbers, goes through
//! [`classify_estimate`]: the change has to clear its own 95 per cent interval
//! as well as a floor, so a noisy series is not read as a trend.

/// Improvement of `current` against `baseline`, as a fraction of the baseline,
/// for a metric where **lower is better** (lap and split times).
///
/// `None` when the baseline carries no signal: zero, negative or non-finite.
pub fn time_improvement(baseline: f64, current: f64) -> Option<f64> {
    if !baseline.is_finite() || baseline <= 0.0 || !current.is_finite() {
        return None;
    }
    Some((baseline - current) / baseline)
}

/// Three-way verdict on a signed improvement fraction: `1` better, `-1` worse,
/// `0` inside the deadband. The comparison is strict on both sides, so a move
/// of exactly the deadband reads as stable.
pub fn classify_change(improvement: f64, deadband: f64) -> i8 {
    debug_assert!(deadband >= 0.0, "deadband must not be negative");
    if !improvement.is_finite() {
        return 0;
    }
    if improvement > deadband {
        1
    } else if improvement < -deadband {
        -1
    } else {
        0
    }
}

/// [`time_improvement`] then [`classify_change`], the shape every lap-time
/// trend actually wants. `None` when the baseline carries no signal.
pub fn classify_time(baseline: f64, current: f64, deadband: f64) -> Option<i8> {
    time_improvement(baseline, current).map(|pct| classify_change(pct, deadband))
}

/// A three-way trend over one series of times, oldest to newest. Sections and
/// routes both stand on it, so neither reads a thinner history than the other.
///
/// The median of the last three efforts against the median of the three
/// before. Under six traversals there are not two windows to compare and the
/// verdict is stable: it used to fall back to the first effort against the
/// last, which is one day against one day, so a headwind on the first ride
/// read as a season of progress while the card said "Recent median".
pub fn median_window_trend(times: &[f64], deadband: f64) -> i8 {
    median_window_medians(times)
        .and_then(|(previous, recent)| classify_time(previous, recent, deadband))
        .unwrap_or(0)
}

/// The two medians [`median_window_trend`] compares, previous then recent:
/// the three efforts before the last three, and the last three. `None` under
/// six times, where there are not two windows.
pub fn median_window_medians(times: &[f64]) -> Option<(f64, f64)> {
    let n = times.len();
    if n < 6 {
        return None;
    }
    Some((
        median_of_three(&times[n - 6..n - 3]),
        median_of_three(&times[n - 3..]),
    ))
}

/// How far `this` is from the athlete's usual: `this` minus the median of the
/// three attempts just before it, in the series' unit, so negative when
/// quicker. `None` unless there are three earlier attempts and the gap is at
/// least `deadband` of that median and at least one unit either way. Every
/// "than usual" claim, faster or slower, route or section, reads this.
pub fn gap_to_usual(earlier: &[f64], this: f64, deadband: f64) -> Option<f64> {
    let n = earlier.len();
    if n < 3 {
        return None;
    }
    let usual = median_of_three(&earlier[n - 3..]);
    let gap = this - usual;
    (usual > 0.0 && gap.abs() >= 1.0 && gap.abs() >= usual * deadband).then_some(gap)
}

fn median_of_three(window: &[f64]) -> f64 {
    let mut sorted = window.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    sorted[1]
}

/// A change estimated from a series, with what it takes to judge it: its
/// standard error, the degrees of freedom behind that error, and the series'
/// own spread around the fit, in the series' units.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Change {
    pub size: f64,
    pub std_error: f64,
    pub dof: usize,
    pub spread: f64,
}

/// Two-sided 95 per cent critical values of Student's t for one to thirty
/// degrees of freedom.
const T_95: [f64; 30] = [
    12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160,
    2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056,
    2.052, 2.048, 2.045, 2.042,
];

/// 97.5th percentile of the standard normal.
const Z_95: f64 = 1.959_964;

/// The two-sided 95 per cent critical value of Student's t on `dof` degrees of
/// freedom: tabulated to thirty, past that the Cornish-Fisher expansion about
/// the normal, which is within 0.001 of the table at thirty and converges on
/// 1.96. Infinite at zero, so a change with no freedom to judge it never
/// clears its interval.
pub fn t_critical_95(dof: usize) -> f64 {
    match dof {
        0 => f64::INFINITY,
        1..=30 => T_95[dof - 1],
        _ => {
            let v = dof as f64;
            let z = Z_95;
            z + (z.powi(3) + z) / (4.0 * v)
                + (5.0 * z.powi(5) + 16.0 * z.powi(3) + 3.0 * z) / (96.0 * v * v)
        }
    }
}

/// Three-way verdict on an estimated change: `1` when it rose, `-1` when it
/// fell, `0` when its 95 per cent interval spans zero or it is no larger than
/// `floor`, the smallest change worth calling in the series' units. This is
/// the rule for whether a series moved; a fixed percentage on its own ignores
/// how noisy the series is, so scatter crosses it as readily as a trend does.
pub fn classify_estimate(change: &Change, floor: f64) -> i8 {
    if !change.size.is_finite() || !change.std_error.is_finite() || change.std_error < 0.0 {
        return 0;
    }
    let margin = t_critical_95(change.dof) * change.std_error;
    if change.size.abs() <= margin || change.size.abs() <= floor.max(0.0) {
        return 0;
    }
    if change.size > 0.0 { 1 } else { -1 }
}

/// The least-squares slope of `y` on `x`, with its standard error from the
/// residuals on `n - 2` degrees of freedom. `None` under three points, when
/// every `x` is the same, or when a value is not finite.
pub fn slope_change(points: &[(f64, f64)]) -> Option<Change> {
    if points.len() < 3 || !points.iter().all(|(x, y)| x.is_finite() && y.is_finite()) {
        return None;
    }
    let n = points.len() as f64;
    let mean_x = points.iter().map(|(x, _)| x).sum::<f64>() / n;
    let mean_y = points.iter().map(|(_, y)| y).sum::<f64>() / n;
    let sxx: f64 = points.iter().map(|(x, _)| (x - mean_x).powi(2)).sum();
    if sxx <= 0.0 {
        return None;
    }
    let sxy: f64 = points
        .iter()
        .map(|(x, y)| (x - mean_x) * (y - mean_y))
        .sum();
    let slope = sxy / sxx;
    let dof = points.len() - 2;
    let residual_ss: f64 = points
        .iter()
        .map(|(x, y)| (y - (mean_y + slope * (x - mean_x))).powi(2))
        .sum();
    let residual_variance = residual_ss / dof as f64;
    Some(Change {
        size: slope,
        std_error: (residual_variance / sxx).sqrt(),
        dof,
        spread: residual_variance.sqrt(),
    })
}

/// The change in `y` per unit of `x` with a second covariate held fixed, from
/// the least-squares fit `y = a + b * x + c * z`. `rows` are `(x, z, y)`.
/// Returns `b` with its standard error on `n - 3` degrees of freedom, and `c`.
/// `None` under four rows, when `x` has no spread, when `z` is constant or
/// collinear with `x` (the fit has no second term to hold fixed), or when a
/// value is not finite.
pub fn adjusted_slope(rows: &[(f64, f64, f64)]) -> Option<(Change, f64)> {
    if rows.len() < 4
        || !rows
            .iter()
            .all(|(x, z, y)| x.is_finite() && z.is_finite() && y.is_finite())
    {
        return None;
    }
    let n = rows.len() as f64;
    let mean = |pick: fn(&(f64, f64, f64)) -> f64| rows.iter().map(pick).sum::<f64>() / n;
    let (mx, mz, my) = (mean(|r| r.0), mean(|r| r.1), mean(|r| r.2));
    let (mut sxx, mut sxz, mut szz, mut sxy, mut szy) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for (x, z, y) in rows {
        let (dx, dz, dy) = (x - mx, z - mz, y - my);
        sxx += dx * dx;
        sxz += dx * dz;
        szz += dz * dz;
        sxy += dx * dy;
        szy += dz * dy;
    }
    let det = sxx * szz - sxz * sxz;
    if sxx <= 0.0 || szz <= 1e-12 * n * mz * mz || det <= 1e-9 * sxx * szz {
        return None;
    }
    let b = (szz * sxy - sxz * szy) / det;
    let c = (sxx * szy - sxz * sxy) / det;
    let dof = rows.len() - 3;
    let residual_ss: f64 = rows
        .iter()
        .map(|(x, z, y)| (y - my - b * (x - mx) - c * (z - mz)).powi(2))
        .sum();
    let residual_variance = residual_ss / dof as f64;
    Some((
        Change {
            size: b,
            std_error: (residual_variance * szz / det).sqrt(),
            dof,
            spread: residual_variance.sqrt(),
        },
        c,
    ))
}

/// The mean of `newer` minus the mean of `older`, with the standard error of
/// that difference from the spread pooled across both groups, on
/// `len - 2` degrees of freedom. `None` when either group is empty, when there
/// is no freedom left to estimate the spread, or when a value is not finite.
pub fn mean_shift(older: &[f64], newer: &[f64]) -> Option<Change> {
    if older.is_empty() || newer.is_empty() || older.len() + newer.len() < 3 {
        return None;
    }
    if !older.iter().chain(newer).all(|v| v.is_finite()) {
        return None;
    }
    let mean = |xs: &[f64]| xs.iter().sum::<f64>() / xs.len() as f64;
    let squares = |xs: &[f64], m: f64| xs.iter().map(|v| (v - m).powi(2)).sum::<f64>();
    let (older_mean, newer_mean) = (mean(older), mean(newer));
    let dof = older.len() + newer.len() - 2;
    let pooled_variance = (squares(older, older_mean) + squares(newer, newer_mean)) / dof as f64;
    let weight = 1.0 / older.len() as f64 + 1.0 / newer.len() as f64;
    Some(Change {
        size: newer_mean - older_mean,
        std_error: (pooled_variance * weight).sqrt(),
        dof,
        spread: pooled_variance.sqrt(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO_PERCENT: f64 = 0.02;

    /// Scenario: the window reads faster, 560 against 600, while the last
    /// attempt, 610, was the slowest of the six; then a quicker and a slower
    /// attempt against the three before them.
    ///
    /// Expected behaviour: the gap belongs to the attempt itself, against the
    /// median of the three before it, and inside the deadband it is no claim.
    #[test]
    fn an_attempt_is_judged_against_the_three_before_it() {
        let earlier = [600.0, 600.0, 600.0, 560.0, 560.0];
        assert_eq!(gap_to_usual(&earlier, 610.0, TWO_PERCENT), Some(50.0));
        assert_eq!(gap_to_usual(&earlier, 565.0, TWO_PERCENT), None);
        assert_eq!(gap_to_usual(&earlier, 540.0, TWO_PERCENT), Some(-20.0));
        assert_eq!(gap_to_usual(&[600.0, 600.0], 500.0, TWO_PERCENT), None);
    }

    #[test]
    fn faster_than_the_deadband_is_improving() {
        assert_eq!(classify_time(100.0, 97.0, TWO_PERCENT), Some(1));
    }

    #[test]
    fn slower_than_the_deadband_is_declining() {
        assert_eq!(classify_time(100.0, 103.0, TWO_PERCENT), Some(-1));
    }

    #[test]
    fn a_non_finite_input_has_no_verdict() {
        assert_eq!(classify_time(f64::NAN, 90.0, TWO_PERCENT), None);
        assert_eq!(classify_time(f64::INFINITY, 90.0, TWO_PERCENT), None);
        assert_eq!(classify_time(100.0, f64::NAN, TWO_PERCENT), None);
    }
}

/// Scenario: a section the athlete has ridden a handful of times. The card
/// says "Recent median" under a verdict that, below six traversals, compared
/// one day against one day.
///
/// Expected behaviour: the verdict is the medians the card names, and nothing
/// at all until there are two windows of three to compare.
#[cfg(test)]
mod median_window_trend_tests {
    use super::median_window_trend;

    const TWO_PERCENT: f64 = 0.02;

    #[test]
    fn six_traversals_compare_the_two_medians() {
        // Medians 400 then 380, five per cent faster.
        let times = [405.0, 400.0, 395.0, 385.0, 380.0, 375.0];
        assert_eq!(median_window_trend(&times, TWO_PERCENT), 1);
    }

    #[test]
    fn a_rising_median_is_a_decline() {
        let times = [375.0, 380.0, 385.0, 395.0, 400.0, 405.0];
        assert_eq!(median_window_trend(&times, TWO_PERCENT), -1);
    }
}

/// Scenario: a series whose change has to be told apart from its own scatter.
///
/// Expected behaviour: a direction only when the 95 per cent interval excludes
/// zero and the change is larger than the floor.
#[cfg(test)]
mod estimate_tests {
    use super::*;

    /// Hand-checked: y = 2x + 3z + 1 on every row, so the plane has no
    /// residual, the slope held fixed on z is 2 and z's own coefficient is 3.
    #[test]
    fn the_adjusted_slope_holds_the_covariate_fixed() {
        let rows = [
            (0.0, 0.0, 1.0),
            (1.0, 0.0, 3.0),
            (2.0, 1.0, 8.0),
            (3.0, 1.0, 10.0),
            (4.0, 0.0, 9.0),
        ];
        let (change, covariate) = adjusted_slope(&rows).unwrap();
        assert!((change.size - 2.0).abs() < 1e-9);
        assert!((covariate - 3.0).abs() < 1e-9);
        assert!(change.std_error.abs() < 1e-9);
        assert_eq!(change.dof, 2);
        assert_eq!(classify_estimate(&change, 0.0), 1);
    }
}
