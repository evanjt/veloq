//! Screen reads for the insights family.

/// Every `stride`-th point of a track, plus the last one, so the result is at
/// most `max_points` plus one.
///
/// The same rule the widget's own projection uses, so striding here leaves that
/// pass an identity rather than changing the outline it draws. `max_points` of
/// zero means the whole track, which is what a caller that wants no cap asks
/// for.
pub(super) fn stride_track(points: Vec<crate::GpsPoint>, max_points: u32) -> Vec<crate::GpsPoint> {
    strided(&points, max_points as usize)
}

/// The rule itself, over a borrowed slice, so the section thumbnail below
/// draws the same outline as the widget.
pub(crate) fn strided(points: &[crate::GpsPoint], max_points: usize) -> Vec<crate::GpsPoint> {
    if max_points == 0 || points.len() <= max_points {
        return points.to_vec();
    }
    let stride = points.len().div_ceil(max_points).max(1);
    let last = points.len() - 1;
    let mut out: Vec<crate::GpsPoint> = points.iter().step_by(stride).cloned().collect();
    // The end of the ride is the part of the shape a stride is most likely to
    // drop, and the outline closes on it.
    if !last.is_multiple_of(stride) {
        out.push(points[last]);
    }
    out
}

/// `points` capped to at most `max_points` by [`strided`], keeping the first and the last. Zero
/// means the whole line, and a cap of one keeps the first point alone.
pub(crate) fn capped_line(points: &[crate::GpsPoint], max_points: usize) -> Vec<crate::GpsPoint> {
    match max_points {
        0 => points.to_vec(),
        1 => points.iter().take(1).copied().collect(),
        // `strided` adds the last point when the stride misses it, so it is asked for one fewer.
        cap => strided(points, cap - 1),
    }
}

/// The weeks the chronic window is read as. The window itself is whatever the
/// caller asked for, and the average is this divisor regardless, which is how
/// the insights screen has always read it.
pub(super) const CHRONIC_WEEKS: f64 = 4.0;

/// The chronic window as one week of it.
pub(super) fn chronic_week_average(chronic: &crate::FfiPeriodStats) -> crate::FfiPeriodStats {
    crate::FfiPeriodStats {
        count: (chronic.count as f64 / CHRONIC_WEEKS).round() as u32,
        total_duration: chronic.total_duration / CHRONIC_WEEKS,
        total_distance: chronic.total_distance / CHRONIC_WEEKS,
        total_tss: chronic.total_tss / CHRONIC_WEEKS,
        loadless_count: (chronic.loadless_count as f64 / CHRONIC_WEEKS).round() as u32,
    }
}

/// The chronic window one week at a time, oldest first, each dated by where
/// the week starts.
///
/// The comparison card's claim is about the last four weeks, and a total plus
/// an average cannot draw it: four weeks that fell steadily and four that
/// jumped once sum the same. The weeks are cut from the same span the total is
/// read over, so they add back up to it. `stats` reads `[from, to)`, since
/// each week ends at the second the next one starts.
pub(super) fn chronic_weeks(
    chronic_start: i64,
    chronic_end: i64,
    mut stats: impl FnMut(i64, i64) -> crate::FfiPeriodStats,
) -> Vec<crate::FfiWeeklyTotal> {
    let weeks = CHRONIC_WEEKS as i64;
    let span = chronic_end - chronic_start;
    if span <= 0 || weeks <= 0 {
        return Vec::new();
    }
    let step = span / weeks;
    if step <= 0 {
        return Vec::new();
    }
    (0..weeks)
        .map(|week| {
            let from = chronic_start + week * step;
            // The last week takes the remainder, so the weeks cover the whole
            // window rather than leaving a few seconds of it uncounted.
            let to = if week == weeks - 1 {
                chronic_end
            } else {
                from + step
            };
            crate::FfiWeeklyTotal {
                start: from as f64,
                stats: stats(from, to),
                partial: false,
            }
        })
        .collect()
}

/// The weekly bars the comparison card draws: the four chronic weeks, last week
/// whole, and this week so far once it holds an activity, flagged partial.
///
/// The week-over-week comparison reads last week only up to the same point as
/// this one, which is a fair verdict and a wrong bar: drawn beside whole weeks,
/// a part of last week reads as a week that fell short.
///
/// `stats` reads `[from, to)`, so an activity at exactly Monday 00:00:00 is in
/// one bar only.
pub(super) fn weekly_totals(
    p: &crate::FfiInsightsParams,
    current_week: &crate::FfiPeriodStats,
    last_week: &crate::FfiPeriodStats,
    mut stats: impl FnMut(i64, i64) -> crate::FfiPeriodStats,
) -> Vec<crate::FfiWeeklyTotal> {
    let mut weeks = chronic_weeks(
        crate::ffi_types::int_from_wire(p.chronic_start),
        crate::ffi_types::int_from_wire(p.prev_start),
        &mut stats,
    );
    weeks.push(crate::FfiWeeklyTotal {
        start: p.prev_start,
        stats: last_week.clone(),
        partial: false,
    });
    if current_week.count > 0 {
        weeks.push(crate::FfiWeeklyTotal {
            start: p.current_start,
            stats: current_week.clone(),
            partial: true,
        });
    }
    weeks
}

/// The share of a period's activities with no load beyond which its load total
/// stands for too little of it to compare.
const LOADLESS_SHARE_LARGE: f64 = 0.5;

/// How far the two periods' shares of activities with no load may differ
/// before their load totals measure different things.
const LOADLESS_SHARE_STEP: f64 = 0.25;

/// Whether two periods' load totals can be set against each other.
///
/// A total counts an activity with no recorded load as zero, so a period that
/// lost the load of most of its activities falls against one that kept it
/// without having trained less. A steady share of such activities in both
/// periods, one unscored class a week, leaves the totals comparable.
pub(crate) fn load_comparable(
    current: &crate::FfiPeriodStats,
    previous: &crate::FfiPeriodStats,
) -> bool {
    loadless_shares_comparable(
        (current.count, current.loadless_count),
        (previous.count, previous.loadless_count),
    )
}

/// [`load_comparable`] on each period's `(count, loadless count)`.
pub(crate) fn loadless_shares_comparable(current: (u32, u32), previous: (u32, u32)) -> bool {
    let share = |(count, loadless): (u32, u32)| {
        if count == 0 {
            0.0
        } else {
            f64::from(loadless) / f64::from(count)
        }
    };
    let (cur, prev) = (share(current), share(previous));
    cur <= LOADLESS_SHARE_LARGE
        && prev <= LOADLESS_SHARE_LARGE
        && (cur - prev).abs() <= LOADLESS_SHARE_STEP
}

/// One period against an earlier one, on training load where both carry it and
/// on moving time where either does not.
///
/// `None` where there is nothing to divide: an earlier period at zero has no
/// ratio, and a later one at zero is a period that did not happen rather than a
/// fall of 100%.
pub(super) fn period_comparison(
    current: &crate::FfiPeriodStats,
    previous: &crate::FfiPeriodStats,
    compared_start: f64,
) -> Option<crate::FfiPeriodComparison> {
    let metric = if previous.total_tss > 0.0
        && current.total_tss > 0.0
        && load_comparable(current, previous)
    {
        crate::FfiLoadMetric::Tss
    } else {
        crate::FfiLoadMetric::Duration
    };
    let (cur, prev) = match metric {
        crate::FfiLoadMetric::Tss => (current.total_tss, previous.total_tss),
        crate::FfiLoadMetric::Duration => (current.total_duration, previous.total_duration),
    };
    if prev <= 0.0 || cur <= 0.0 {
        return None;
    }
    let (name, scale) = match metric {
        crate::FfiLoadMetric::Tss => ("weekTss", 1.0),
        crate::FfiLoadMetric::Duration => ("weekHours", 1.0 / 3600.0),
    };
    let (direction, verdict) = crate::stats::trend_table::judge(name, cur * scale, prev * scale);
    Some(crate::FfiPeriodComparison {
        metric,
        current: cur,
        previous: prev,
        ratio: cur / prev - 1.0,
        compared_start,
        direction: direction.to_string(),
        verdict: verdict.to_string(),
    })
}

/// Both comparisons the insights screen reads, from the windows it is given.
/// The week-over-week comparison reads last week up to the same point as the
/// current week, and the chronic comparison reads all of last week. Each is
/// present when it can be taken, since which of them the screen shows is the
/// screen's own gate.
pub(super) fn period_comparisons(
    current_week: &crate::FfiPeriodStats,
    previous_week: &crate::FfiPeriodStats,
    last_week: &crate::FfiPeriodStats,
    chronic_week: &crate::FfiPeriodStats,
    (current_start, previous_start): (f64, f64),
) -> (
    Option<crate::FfiPeriodComparison>,
    Option<crate::FfiPeriodComparison>,
) {
    let week_over_week = if current_week.count > 0 {
        period_comparison(current_week, previous_week, current_start)
    } else {
        None
    };
    let week_against_chronic = if last_week.count > 0 {
        period_comparison(last_week, chronic_week, previous_start)
    } else {
        None
    };
    (week_over_week, week_against_chronic)
}

/// How many sections hold a recent record, per sport, from the
/// (section, sport) pairs the recent-record loop found. The workout list is
/// capped at five rows, so the count is read from here and never from it.
///
/// A sport is counted as the sections list counts it: by its family, with a
/// section once however many sports of the family it holds a record in. Every
/// sport of a family present is keyed, so a workout in any of them finds it.
pub(super) fn recent_pr_counts<'a>(
    held: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> Vec<crate::FfiSportPrCount> {
    let held: Vec<(&str, &str)> = held.into_iter().collect();
    let mut keys: Vec<&str> = Vec::new();
    for (_, sport) in &held {
        for member in crate::sport::family_of(sport) {
            if !keys.contains(&member) {
                keys.push(member);
            }
        }
    }
    keys.into_iter()
        .filter_map(|key| {
            let family = crate::sport::family_of(key);
            let sections: std::collections::HashSet<&str> = held
                .iter()
                .filter(|(_, sport)| family.contains(sport))
                .map(|(id, _)| *id)
                .collect();
            (!sections.is_empty()).then(|| crate::FfiSportPrCount {
                sport_type: key.to_string(),
                count: sections.len() as u32,
            })
        })
        .collect()
}

pub(super) fn previous_week_end(
    p: &crate::FfiInsightsParams,
    current: &crate::FfiPeriodStats,
) -> i64 {
    if current.count == 0 {
        crate::ffi_types::int_from_wire(p.current_start)
    } else {
        crate::ffi_types::int_from_wire(p.prev_end)
    }
}

/// A partial activity window cannot support a claim about the whole period.
///
/// The week-over-week comparison reads last week only up to the same point as
/// the current week, so it needs that part covered. The chronic comparison
/// judges all of last week, so it needs the whole of it covered.
pub(super) fn complete_period_comparisons(
    conn: &rusqlite::Connection,
    p: &crate::FfiInsightsParams,
    current: &crate::FfiPeriodStats,
    previous: &crate::FfiPeriodStats,
    last_week: &crate::FfiPeriodStats,
    chronic: &crate::FfiPeriodStats,
) -> (
    Option<crate::FfiPeriodComparison>,
    Option<crate::FfiPeriodComparison>,
) {
    use crate::persistence::activities::pooled::period_is_covered;

    let current_complete = period_is_covered(
        conn,
        crate::ffi_types::int_from_wire(p.current_start),
        crate::ffi_types::int_from_wire(p.current_end),
    );
    let previous_complete = period_is_covered(
        conn,
        crate::ffi_types::int_from_wire(p.prev_start),
        previous_week_end(p, current),
    );
    if !current_complete || !previous_complete {
        // The empty-current-week branch also needs proof of that emptiness.
        return (None, None);
    }
    let (weekly, chronic_comparison) = period_comparisons(
        current,
        previous,
        last_week,
        chronic,
        (p.current_start, p.prev_start),
    );
    let last_week_complete = period_is_covered(
        conn,
        crate::ffi_types::int_from_wire(p.prev_start),
        crate::ffi_types::int_from_wire(p.current_start),
    );
    let chronic_complete = period_is_covered(
        conn,
        crate::ffi_types::int_from_wire(p.chronic_start),
        crate::ffi_types::int_from_wire(p.prev_start),
    );
    (
        weekly,
        if last_week_complete && chronic_complete {
            chronic_comparison
        } else {
            None
        },
    )
}
