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

/// How far back a section or route comparison reaches, in days before the
/// effort being judged. Efforts are chosen by count, the last three against the
/// three before, and an effort older than this is left out of the count rather
/// than compared. Two years and a month, so a place visited once a year still
/// compares this December with last December and the one before.
pub const TREND_REACH_DAYS: i64 = 760;

const TREND_REACH_SECS: i64 = TREND_REACH_DAYS * 86_400;

/// One effort of a series: when it was made, in epoch seconds, and its time.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DatedTime {
    pub date: i64,
    pub time: f64,
}

/// The efforts of `efforts` that are within reach of an effort made at `at`:
/// no more than [`TREND_REACH_DAYS`] older. Order is kept.
pub fn within_reach(efforts: &[DatedTime], at: i64) -> Vec<DatedTime> {
    efforts
        .iter()
        .copied()
        .filter(|effort| at.saturating_sub(effort.date) <= TREND_REACH_SECS)
        .collect()
}

/// The earliest date among `efforts`, the oldest month a comparison reached.
fn oldest(efforts: &[DatedTime]) -> Option<i64> {
    efforts.iter().map(|effort| effort.date).min()
}

/// The two medians a series' trend compares, and how far back they reached.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WindowMedians {
    /// The median of the three efforts before the last three.
    pub previous: f64,
    /// The median of the last three efforts.
    pub recent: f64,
    /// The date of the oldest of the six efforts compared, in epoch seconds.
    pub since: i64,
}

/// The last outings a verdict reads as recent.
pub const OUTINGS_RECENT: usize = 3;

/// The most outings before those a verdict compares them with.
pub const OUTINGS_BEFORE: usize = 9;

/// One time per outing from every pass of a series, oldest first: the quickest
/// pass of each activity, the laps of one outing being one outing's scatter and
/// not several. `passes` are `(activity id, pass)` in any order. A pass with no
/// finite positive time is no pass.
pub fn quickest_per_outing<'a>(
    passes: impl IntoIterator<Item = (&'a str, DatedTime)>,
) -> Vec<DatedTime> {
    let mut quickest: std::collections::HashMap<&str, DatedTime> = std::collections::HashMap::new();
    for (activity, pass) in passes {
        if !pass.time.is_finite() || pass.time <= 0.0 {
            continue;
        }
        quickest
            .entry(activity)
            .and_modify(|held| {
                if pass.time < held.time {
                    *held = pass;
                }
            })
            .or_insert(pass);
    }
    let mut outings: Vec<DatedTime> = quickest.into_values().collect();
    outings.sort_by(|a, b| a.date.cmp(&b.date).then(a.time.total_cmp(&b.time)));
    outings
}

/// Whether a series of one time per outing, oldest first, has moved: `1`
/// faster, `-1` slower, `0` steady. This is the one verdict a section's and a
/// route's arrow stand on.
///
/// The last [`OUTINGS_RECENT`] outings against up to [`OUTINGS_BEFORE`] before
/// them, among those within reach of the newest, by [`mean_shift`] then
/// [`classify_estimate`]: the change has to clear its own 95 per cent interval,
/// so the series' scatter is not read as a trend, and be larger than `floor`
/// of the older mean. Under six outings there are not two windows and it is
/// steady.
pub fn outing_trend(outings: &[DatedTime], floor: f64) -> i8 {
    let Some(judged) = outings.last() else {
        return 0;
    };
    let reach = within_reach(outings, judged.date);
    let n = reach.len();
    if n < OUTINGS_RECENT * 2 {
        return 0;
    }
    let recent: Vec<f64> = reach[n - OUTINGS_RECENT..]
        .iter()
        .map(|outing| outing.time)
        .collect();
    let before_from = (n - OUTINGS_RECENT).saturating_sub(OUTINGS_BEFORE);
    let before: Vec<f64> = reach[before_from..n - OUTINGS_RECENT]
        .iter()
        .map(|outing| outing.time)
        .collect();
    let Some(change) = mean_shift(&before, &recent) else {
        return 0;
    };
    let before_mean = before.iter().sum::<f64>() / before.len() as f64;
    // A larger time is slower, so the estimate's direction is the reverse.
    -classify_estimate(&change, floor.max(0.0) * before_mean)
}

/// The two medians a printed size in seconds reads: the three efforts before
/// the last three, and the last three, among the efforts within reach of the
/// newest. `None` with fewer than six of those, where there are not two
/// windows.
pub fn median_window_medians(efforts: &[DatedTime]) -> Option<WindowMedians> {
    let judged = efforts.last()?;
    let reach = within_reach(efforts, judged.date);
    let n = reach.len();
    if n < 6 {
        return None;
    }
    let times: Vec<f64> = reach[n - 6..].iter().map(|effort| effort.time).collect();
    Some(WindowMedians {
        previous: median_of_three(&times[..3]),
        recent: median_of_three(&times[3..]),
        since: oldest(&reach[n - 6..])?,
    })
}

/// How far `this` is from the athlete's usual: its time minus the median of
/// the three attempts just before it, in the series' unit, so negative when
/// quicker. Only attempts within reach of `this` count. `None` unless three of
/// them are left and the gap is at least `deadband` of that median and at least
/// one unit either way. Every "than usual" claim, faster or slower, route or
/// section, reads this.
pub fn gap_to_usual(earlier: &[DatedTime], this: DatedTime, deadband: f64) -> Option<f64> {
    let reach = within_reach(earlier, this.date);
    let n = reach.len();
    if n < 3 {
        return None;
    }
    let times: Vec<f64> = reach[n - 3..].iter().map(|effort| effort.time).collect();
    let usual = median_of_three(&times);
    let gap = this.time - usual;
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
    const DAY: i64 = 86_400;

    /// One effort a day from the epoch, in order.
    fn daily(times: &[f64]) -> Vec<DatedTime> {
        times
            .iter()
            .enumerate()
            .map(|(day, &time)| DatedTime {
                date: day as i64 * DAY,
                time,
            })
            .collect()
    }

    /// Scenario: the window reads faster, 560 against 600, while the last
    /// attempt, 610, was the slowest of the six; then a quicker and a slower
    /// attempt against the three before them.
    ///
    /// Expected behaviour: the gap belongs to the attempt itself, against the
    /// median of the three before it, and inside the deadband it is no claim.
    #[test]
    fn an_attempt_is_judged_against_the_three_before_it() {
        let earlier = daily(&[600.0, 600.0, 600.0, 560.0, 560.0]);
        let next = |time| DatedTime {
            date: DAY * 5,
            time,
        };
        assert_eq!(gap_to_usual(&earlier, next(610.0), TWO_PERCENT), Some(50.0));
        assert_eq!(gap_to_usual(&earlier, next(565.0), TWO_PERCENT), None);
        assert_eq!(
            gap_to_usual(&earlier, next(540.0), TWO_PERCENT),
            Some(-20.0)
        );
        assert_eq!(
            gap_to_usual(&daily(&[600.0, 600.0]), next(500.0), TWO_PERCENT),
            None
        );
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

/// Scenario: a section ridden a few times, and one whose times scatter by a
/// tenth from outing to outing.
///
/// Expected behaviour: a direction only when the last three outings differ
/// from the up to nine before by more than that series' own scatter explains,
/// and nothing at all under six outings.
#[cfg(test)]
mod outing_trend_tests {
    use super::{DatedTime, outing_trend, quickest_per_outing};

    const TWO_PERCENT: f64 = 0.02;

    fn daily(times: &[f64]) -> Vec<DatedTime> {
        times
            .iter()
            .enumerate()
            .map(|(day, &time)| DatedTime {
                date: day as i64 * 86_400,
                time,
            })
            .collect()
    }

    #[test]
    fn twelve_scattered_outings_with_no_change_are_steady() {
        let times = daily(&[
            481.0, 461.0, 494.0, 497.0, 455.0, 424.0, 472.0, 493.0, 444.0, 523.0, 483.0, 405.0,
        ]);
        assert_eq!(outing_trend(&times, TWO_PERCENT), 0);
    }

    #[test]
    fn a_clear_drop_past_three_per_cent_scatter_is_faster() {
        let mut times = vec![
            300.0, 309.0, 291.0, 306.0, 294.0, 303.0, 297.0, 309.0, 291.0,
        ];
        times.extend([240.0, 240.0, 240.0]);
        assert_eq!(outing_trend(&daily(&times), TWO_PERCENT), 1);
    }

    #[test]
    fn a_clear_rise_past_scatter_is_slower() {
        let mut times = vec![
            300.0, 309.0, 291.0, 306.0, 294.0, 303.0, 297.0, 309.0, 291.0,
        ];
        times.extend([360.0, 360.0, 360.0]);
        assert_eq!(outing_trend(&daily(&times), TWO_PERCENT), -1);
    }

    #[test]
    fn six_outings_judge_three_against_three() {
        let times = daily(&[405.0, 400.0, 395.0, 305.0, 300.0, 295.0]);
        assert_eq!(outing_trend(&times, TWO_PERCENT), 1);
        let times = daily(&[295.0, 300.0, 305.0, 395.0, 400.0, 405.0]);
        assert_eq!(outing_trend(&times, TWO_PERCENT), -1);
    }

    #[test]
    fn five_outings_are_steady() {
        let times = daily(&[600.0, 600.0, 600.0, 400.0, 400.0]);
        assert_eq!(outing_trend(&times, TWO_PERCENT), 0);
        assert_eq!(outing_trend(&[], TWO_PERCENT), 0);
    }

    #[test]
    fn a_change_inside_the_floor_is_steady_however_still_the_series() {
        // No scatter at all, one per cent faster: the floor holds it.
        let times = daily(&[500.0, 500.0, 500.0, 495.0, 495.0, 495.0]);
        assert_eq!(outing_trend(&times, TWO_PERCENT), 0);
    }

    #[test]
    fn only_the_nine_before_the_last_three_count() {
        // Ten slow outings far back are older than the nine compared.
        let mut times = vec![900.0; 10];
        times.extend([300.0; 9]);
        times.extend([300.0; 3]);
        assert_eq!(outing_trend(&daily(&times), TWO_PERCENT), 0);
    }

    #[test]
    fn laps_of_one_outing_are_one_outing() {
        let at = |day: i64, time: f64| DatedTime {
            date: day * 86_400,
            time,
        };
        let passes = vec![
            ("a", at(0, 310.0)),
            ("b", at(1, 300.0)),
            ("b", at(1, 280.0)),
            ("b", at(1, 290.0)),
            ("c", at(2, 305.0)),
        ];
        assert_eq!(
            quickest_per_outing(passes),
            vec![at(0, 310.0), at(1, 280.0), at(2, 305.0)]
        );
    }

    #[test]
    fn outings_come_back_oldest_first() {
        let at = |day: i64, time: f64| DatedTime {
            date: day * 86_400,
            time,
        };
        let passes = vec![("late", at(5, 1.0)), ("early", at(1, 2.0))];
        assert_eq!(quickest_per_outing(passes), vec![at(1, 2.0), at(5, 1.0)]);
    }
}

/// Scenario: a place the athlete visits once a year, and one they rode a lot
/// five years ago and once today.
///
/// Expected behaviour: efforts are chosen by count, but none older than the
/// reach before the effort judged, so last December still compares with this
/// one, and five-year-old efforts give no trend and no usual at all.
#[cfg(test)]
mod reach_tests {
    use super::*;

    const TWO_PERCENT: f64 = 0.02;
    const DAY: i64 = 86_400;
    /// 2026-12-15, the day judged.
    const TODAY: i64 = 1_797_292_800;

    fn on(days_ago: i64, time: f64) -> DatedTime {
        DatedTime {
            date: TODAY - days_ago * DAY,
            time,
        }
    }

    #[test]
    fn last_december_against_this_december_reads_faster() {
        let efforts = [
            on(369, 600.0),
            on(367, 600.0),
            on(365, 600.0),
            on(4, 500.0),
            on(2, 500.0),
            on(0, 500.0),
        ];
        assert_eq!(outing_trend(&efforts, TWO_PERCENT), 1);
        let medians = median_window_medians(&efforts).unwrap();
        assert_eq!((medians.previous, medians.recent), (600.0, 500.0));
        assert_eq!(medians.since, TODAY - 369 * DAY);
    }

    #[test]
    fn three_efforts_five_years_ago_give_no_trend_against_three_now() {
        let efforts = [
            on(5 * 365 + 4, 600.0),
            on(5 * 365 + 2, 600.0),
            on(5 * 365, 600.0),
            on(4, 500.0),
            on(2, 500.0),
            on(0, 500.0),
        ];
        assert_eq!(median_window_medians(&efforts), None);
        assert_eq!(outing_trend(&efforts, TWO_PERCENT), 0);
    }

    #[test]
    fn five_efforts_five_years_ago_give_no_usual_for_one_today() {
        let earlier: Vec<DatedTime> = (0..5).map(|n| on(5 * 365 + n, 600.0)).collect();
        assert_eq!(gap_to_usual(&earlier, on(0, 500.0), TWO_PERCENT), None);
    }

    #[test]
    fn the_reach_ends_on_its_last_day() {
        let reach = TREND_REACH_DAYS;
        let efforts = [on(reach + 1, 600.0), on(reach, 600.0), on(reach - 1, 600.0)];
        assert_eq!(
            within_reach(&efforts, TODAY),
            vec![on(reach, 600.0), on(reach - 1, 600.0)]
        );
        // Two of the three before are left, so there is no usual.
        assert_eq!(gap_to_usual(&efforts, on(0, 500.0), TWO_PERCENT), None);
        let usual = [on(reach, 600.0), on(reach - 1, 600.0), on(reach - 2, 600.0)];
        assert_eq!(
            gap_to_usual(&usual, on(0, 500.0), TWO_PERCENT),
            Some(-100.0)
        );
    }

    #[test]
    fn an_empty_series_has_no_verdict() {
        assert_eq!(median_window_medians(&[]), None);
        assert_eq!(outing_trend(&[], TWO_PERCENT), 0);
        assert_eq!(gap_to_usual(&[], on(0, 500.0), TWO_PERCENT), None);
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
