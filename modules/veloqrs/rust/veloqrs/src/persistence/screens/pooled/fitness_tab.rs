//! The fitness tab's read: the load chart, the thresholds, the decoupling ride
//! and the sport mix.

use super::*;

pub(crate) use crate::persistence::fitness::derivations::pooled::family_zone_distribution;

/// The days the fitness chart draws; its eFTP step uses the shared comparison window.
pub const FITNESS_FTP_LOOKBACK_DAYS: i64 = 90;

/// Everything the fitness tab paints with that stays fixed while it is
/// mounted: the eFTP trend with the chart's history and the activities
/// that moved it, the last stored critical speed for running and for
/// swimming, and the set cycling FTP and running LTHR.
///
/// The trend is read from wellness bodies and the eFTP markers a sync
/// stores, the speeds from the snapshots a pace curve download writes, and
/// the cycling FTP and running LTHR as the Thresholds page answers them,
/// and all of them land with the `activities` event.
///
/// The trend's coverage is the wellness over the days its chart draws, so an
/// empty chart can say whether those bodies were never pulled. The range and
/// sport the athlete taps are not here: a tap would otherwise re-read the
/// trend to get a curve. The decoupling ride and the strip's activities follow
/// the range, so the read answers each of `span_days` and a tap reads nothing.
///
/// The calendar, the weekly card and the year comparison sit on the same
/// tab and go stale on the same event, so they are here too: the heatmap
/// days, the monthly rows, and the year and month to date against the
/// same spans of last year, each over the window `windows` names, and each
/// of the weekly card's ranges to now against the same elapsed span of the
/// period before. Every one is an aggregate of `activity_metrics`, or of
/// the heatmap cache the metrics writer keeps beside it. The weekly card's
/// range is chosen with a tap, so all five ranges are here; each is two
/// indexed sums. A calendar part that cannot be read fails the read, so
/// the cards never draw a year of nothing from a table they could not
/// read.
pub fn fitness_screen_data(
    conn: &Connection,
    today: &str,
    span_days: &[u32],
    windows: &crate::FfiFitnessScreenWindows,
) -> rusqlite::Result<crate::FfiFitnessScreenData> {
    use crate::persistence::fitness::derivations::pooled as fitness;
    use crate::persistence::fitness::derivations::pooled::{activity_heatmap, monthly_stats_in};
    use crate::persistence::fitness::sport_settings;
    let today_date = chrono::NaiveDate::parse_from_str(today, "%Y-%m-%d").ok();
    let window_start = today_date
        .map(|day| (day - chrono::Duration::days(FITNESS_FTP_LOOKBACK_DAYS)).to_string())
        .unwrap_or_else(|| today.to_string());
    let (fitness_days, fatigue_days) = today_date
        .map_or(super::super::DEFAULT_FITNESS_DAYS, |day| {
            super::super::stored_fitness_days_on(conn, day)
        });
    let (calendar_first_day, calendar_older_owed) =
        calendar_span(conn, today_date, &windows.heatmap_first_day)?;
    let span = |r: &crate::FfiTimestampRange| {
        (
            crate::ffi_types::int_from_wire(r.start_ts),
            crate::ffi_types::int_from_wire(r.end_ts),
        )
    };
    let (months_start, months_end) = span(&windows.months);
    let now_wall_seconds = crate::ffi_types::int_from_wire(windows.now_wall_seconds);
    let season = super::super::season_windows(now_wall_seconds);
    let [week, month, three_months, six_months] =
        crate::clock::summary_period_bounds(now_wall_seconds)
            .map(|bounds| super::super::summary_comparison(conn, bounds));
    let dots = load_dots(conn, today_date, span_days);
    let served_rides = served_ride_count(conn, today_date, span_days)?;
    Ok(crate::FfiFitnessScreenData {
        new_best_efforts_days: crate::persistence::fitness::bests_seen::read_for_screens(conn)
            .fresh_period_days()
            .map(|days| days as u32),
        blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::Fitness,
        ),
        ftp_trend: fitness::ftp_trend_with_history(conn, today, FITNESS_FTP_LOOKBACK_DAYS),
        ftp_trend_coverage: crate::persistence::wellness::pooled::coverage(
            conn,
            &window_start,
            today,
        ),
        threshold_paces: threshold_paces(conn, Some(today), span_days),
        sport_mix: sport_mix(conn),
        sport_families: crate::persistence::insights_sport_filter::library_families(conn)
            .into_iter()
            .map(|family| family.name().to_string())
            .collect(),
        sport_held: super::super::bests::BEST_EFFORT_SPORTS
            .iter()
            .map(|sport| super::super::bests::sport_held(conn, sport))
            .collect::<rusqlite::Result<_>>()?,
        fitness_days,
        fatigue_days,
        cycling_ftp_setting: sport_settings::cycling_ftp(conn, now_wall_seconds),
        running_lthr: sport_settings::running_lthr(conn, now_wall_seconds),
        decoupling_sources: decoupling_sources(conn, today_date, span_days),
        load_trend: load_trend(&dots),
        load_dots: dots,
        volume: today_date.map_or_else(Vec::new, |day| fitness::volume_spans(conn, day, span_days)),
        heatmap: activity_heatmap(conn, &calendar_first_day, &windows.heatmap_last_day)?,
        calendar_first_day,
        calendar_older_owed,
        months: monthly_stats_in(conn, months_start, months_end, &windows.families)?,
        season_year: super::super::summary_comparison_in(
            conn,
            (
                season.year_current.0,
                season.year_current.1,
                season.year_previous.0,
                season.year_previous.1,
            ),
            &windows.families,
        )?,
        season_months: super::super::season_month_bounds(
            season.year_current,
            season.month_current,
            season.month_previous,
        )
        .into_iter()
        .map(|bounds| super::super::summary_comparison_in(conn, bounds, &windows.families))
        .collect::<rusqlite::Result<_>>()?,
        comparisons: crate::FfiSummaryComparisons {
            week: week?,
            month: month?,
            three_months: three_months?,
            six_months: six_months?,
        },
        served_rides,
    })
}

/// The running and swimming threshold pace of each span, in order.
///
/// The one place the rule lives: the pace the athlete set, else the
/// critical speed of the span's stored curve, else the last critical speed
/// a download stored. A set pace is the athlete's own word and the curve
/// is a measurement, the order the cycling FTP follows. The stored speed
/// stands in offline and before a session's first download, so the figure
/// does not vanish. A speed that is not a positive number is absent at
/// every step.
fn threshold_paces(
    conn: &Connection,
    today: Option<&str>,
    span_days: &[u32],
) -> Vec<crate::FfiSpanThresholdPaces> {
    use crate::persistence::curves::pooled::pace_curve;
    use crate::persistence::fitness::derivations::pooled::pace_trend;
    use crate::persistence::fitness::sport_settings::{ThresholdField, thresholds_now};
    use crate::units::{format_pace_compact, format_swim_pace};

    let positive = |speed: Option<f64>| speed.filter(|s| s.is_finite() && *s > 0.0);
    // The set and stored speeds do not depend on the span, so each is read once.
    let fixed = |sport: &str| {
        let set = thresholds_now(conn, sport).get(ThresholdField::ThresholdPace);
        let stored = pace_trend(conn, sport).latest_pace;
        (positive(set.map(|set| set.value)), positive(stored))
    };
    let measured = |sport: &str, days: u32| {
        let (_, curve) = pace_curve(conn, sport, i64::from(days), false).ok()?;
        positive(curve?.critical_speed)
    };
    let chosen = |sport: &str,
                  days: u32,
                  (set, stored): (Option<f64>, Option<f64>),
                  text: fn(f64, bool) -> String| {
        use crate::FfiThresholdPaceSource::{Curve, Set, Stored};
        set.map(|speed| (speed, Set))
            .or_else(|| measured(sport, days).map(|speed| (speed, Curve)))
            .or(stored.map(|speed| (speed, Stored)))
            .map(|(speed, source)| crate::FfiThresholdPace {
                speed,
                source,
                metric_text: text(speed, true),
                imperial_text: text(speed, false),
            })
    };
    let (run, swim) = (fixed("Run"), fixed("Swim"));
    let today_date = today.and_then(|t| chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d").ok());
    let series = |sport: &str, days: u32| {
        today_date.map_or_else(Vec::new, |day| {
            let (start, end) = span_bounds(day, days);
            pace_series(conn, sport, start, end)
        })
    };
    span_days
        .iter()
        .map(|&days| crate::FfiSpanThresholdPaces {
            days,
            run: chosen("Run", days, run, format_pace_compact),
            swim: chosen("Swim", days, swim, format_swim_pace),
            run_series: series("Run", days),
            swim_series: series("Swim", days),
        })
        .collect()
}

/// The critical speeds stored for the sport's family inside `start..=end`,
/// oldest first. Only the sync's window length is read, as the insights do.
fn pace_series(
    conn: &Connection,
    sport: &str,
    start: i64,
    end: i64,
) -> Vec<crate::FfiPaceSeriesPoint> {
    use crate::persistence::fitness::derivations::pooled::SYNC_PACE_WINDOW_DAYS;
    let family = crate::sport::sql_list(&crate::sport::family_of(sport));
    let sql = format!(
        "SELECT date, critical_speed FROM pace_history
         WHERE sport_type IN ({family}) AND window_days = {SYNC_PACE_WINDOW_DAYS}
           AND date BETWEEN ?1 AND ?2 AND critical_speed > 0
         ORDER BY date ASC"
    );
    let Ok(mut stmt) = conn.prepare_cached(&sql) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map(rusqlite::params![start, end], |row| {
        Ok(crate::FfiPaceSeriesPoint {
            date: row.get::<_, i64>(0)? as f64,
            speed: row.get(1)?,
        })
    }) else {
        return Vec::new();
    };
    rows.flatten().collect()
}

/// The shortest ride the decoupling card reports, in seconds."""
pub const DECOUPLING_MIN_MOVING_SECONDS: i64 = 30 * 60;

/// The wall-clock seconds the span of `days` back from `today` runs over,
/// from the first day's start to the end of today, inclusive.
fn span_bounds(today: chrono::NaiveDate, days: u32) -> (i64, i64) {
    let first = today - chrono::Duration::days(i64::from(days));
    let start = first.and_hms_opt(0, 0, 0).map(|t| t.and_utc().timestamp());
    let end = today
        .and_hms_opt(23, 59, 59)
        .map(|t| t.and_utc().timestamp());
    (start.unwrap_or(0), end.unwrap_or(0))
}

/// An activity's wall-clock start as intervals.icu sends it.
fn wall_clock(date: i64) -> String {
    chrono::DateTime::from_timestamp(date, 0)
        .map(|t| t.format("%Y-%m-%dT%H:%M:%S").to_string())
        .unwrap_or_default()
}

/// The decoupling ride of each span: the newest cycling activity inside it
/// of half an hour or more with power, heart rate and a finite decoupling
/// on its stored body. Spans share today as their end, so the newest such
/// ride in the longest span is every span's answer that reaches back to
/// it. The value is read from the body because intervals.icu's is what its
/// activity screen prints, and a half with no power arrives as the string
/// `-Infinity`, which the type check passes over. A read that fails names
/// no ride.
fn decoupling_sources(
    conn: &Connection,
    today: Option<chrono::NaiveDate>,
    span_days: &[u32],
) -> Vec<crate::FfiSpanDecoupling> {
    let newest = match (today, span_days.iter().max()) {
        (Some(today), Some(&longest)) => {
            let (start, end) = span_bounds(today, longest);
            newest_decoupling_ride(conn, start, end)
        }
        _ => None,
    };
    span_days
        .iter()
        .map(|&days| crate::FfiSpanDecoupling {
            days,
            source: newest.as_ref().and_then(|(date, source)| {
                let (start, _) = span_bounds(today?, days);
                (*date >= start).then(|| source.clone())
            }),
        })
        .collect()
}

fn newest_decoupling_ride(
    conn: &Connection,
    start: i64,
    end: i64,
) -> Option<(i64, crate::FfiDecouplingSource)> {
    let sql = format!(
        "SELECT m.activity_id, m.name, m.date, m.sport_type,
                    json_extract(b.raw, '$.decoupling'), {}
             FROM activity_metrics m
             JOIN activity_bodies b ON b.activity_id = m.activity_id
             WHERE m.date BETWEEN ?1 AND ?2
               AND m.moving_time >= ?3
               AND m.avg_power > 0 AND m.avg_hr > 0
               AND json_valid(b.raw)
               AND json_type(b.raw, '$.decoupling') IN ('integer', 'real')
             ORDER BY m.date DESC",
        crate::persistence::fitness::ride_metrics::veloq_scored_sql("m.activity_id"),
    );
    let rows: Vec<(String, String, i64, String, f64, bool)> = conn
        .prepare_cached(&sql)
        .and_then(|mut stmt| {
            stmt.query_map(
                rusqlite::params![start, end, DECOUPLING_MIN_MOVING_SECONDS],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )?
            .collect()
        })
        .map_err(|e| log::warn!("veloqrs: [fitness] decoupling read failed: {e}"))
        .unwrap_or_default();
    rows.into_iter()
        .find(|(_, _, _, sport, value, _)| crate::sport::is_cycling(sport) && value.is_finite())
        .map(|(activity_id, name, date, _, decoupling, computed_here)| {
            (
                date,
                crate::FfiDecouplingSource {
                    activity_id,
                    name,
                    start_date_local: wall_clock(date),
                    decoupling,
                    computed_here,
                },
            )
        })
}

/// Every activity inside the longest span, oldest first. A read that fails
/// marks nothing.
fn load_dots(
    conn: &Connection,
    today: Option<chrono::NaiveDate>,
    span_days: &[u32],
) -> Vec<crate::FfiLoadDot> {
    let (Some(today), Some(&longest)) = (today, span_days.iter().max()) else {
        return Vec::new();
    };
    let (start, end) = span_bounds(today, longest);
    conn.prepare_cached(
        "SELECT activity_id, name, sport_type, date, moving_time, distance,
                COALESCE(training_load, 0)
         FROM activity_metrics WHERE date BETWEEN ?1 AND ?2 ORDER BY date, activity_id",
    )
    .and_then(|mut stmt| {
        stmt.query_map(rusqlite::params![start, end], |row| {
            let sport_type: String = row.get(2)?;
            Ok(crate::FfiLoadDot {
                activity_id: row.get(0)?,
                name: row.get(1)?,
                family: crate::sport::sport_family_key(&sport_type),
                sport_type,
                start_date_local: wall_clock(row.get(3)?),
                moving_time: u32::try_from(row.get::<_, i64>(4)?).unwrap_or(0),
                distance: row.get(5)?,
                load: row.get(6)?,
            })
        })?
        .collect()
    })
    .map_err(|e| log::warn!("veloqrs: [fitness] load dots read failed: {e}"))
    .unwrap_or_default()
}

/// How many rides of the longest span intervals.icu served the figures of.
fn served_ride_count(
    conn: &Connection,
    today: Option<chrono::NaiveDate>,
    span_days: &[u32],
) -> rusqlite::Result<u32> {
    let (Some(today), Some(&longest)) = (today, span_days.iter().max()) else {
        return Ok(0);
    };
    let (start, end) = span_bounds(today, longest);
    served_ride_count_between(conn, start, end)
}

/// The same count over the rides starting from `start` to `end`.
pub(super) fn served_ride_count_between(
    conn: &Connection,
    start: i64,
    end: i64,
) -> rusqlite::Result<u32> {
    conn.prepare_cached(
        "SELECT COUNT(*)
         FROM activity_metrics m
         JOIN ride_parts p ON p.activity_id = m.activity_id AND p.part = ?3 AND p.origin = ?4
         WHERE m.date BETWEEN ?1 AND ?2",
    )?
    .query_row(
        rusqlite::params![
            start,
            end,
            RidePart::Figures.as_str(),
            Origin::INTERVALS.as_str(),
        ],
        |row| row.get(0),
    )
}

/// The least-squares line of the dots' loads by whole days from the first
/// dot's day, with the standard deviation of the loads about it. A dot with
/// no recorded load counts as zero, as the strip draws it. Absent for fewer
/// than two dots or dots that all fall on one day.
pub(crate) fn load_trend(dots: &[crate::FfiLoadDot]) -> Option<crate::FfiLoadTrend> {
    let day_of = |dot: &crate::FfiLoadDot| {
        chrono::NaiveDate::parse_from_str(dot.start_date_local.get(..10)?, "%Y-%m-%d").ok()
    };
    let points: Vec<(chrono::NaiveDate, f64)> = dots
        .iter()
        .filter_map(|dot| Some((day_of(dot)?, dot.load)))
        .filter(|(_, load)| load.is_finite())
        .collect();
    let origin = points.iter().map(|(day, _)| *day).min()?;
    let xy: Vec<(f64, f64)> = points
        .iter()
        .map(|(day, load)| ((*day - origin).num_days() as f64, *load))
        .collect();
    let line = crate::persistence::fitness::activity_columns::fit_line(&xy)?;
    Some(crate::FfiLoadTrend {
        origin_day: origin.to_string(),
        slope_per_day: line.slope,
        intercept: line.intercept,
        spread: line.spread,
    })
}

/// The activities the sport mix counts, the most recent first. A fixed
/// number rather than a span of days keeps the read level as the library
/// grows, and still lets an athlete who stopped for a season count.
pub const SPORT_MIX_ACTIVITIES: u32 = 50;

/// Rides, runs and swims among the most recent activities, each sport
/// counting every member of its family, and the one with the most. A read
/// that fails counts nothing, so the athlete keeps the sport they had.
/// The calendar's first drawn day, and how many activities between the
/// cap and that day the device still owes.
///
/// The calendar draws what the device holds, so it opens on the Monday of
/// the latest of three days, and never after the Monday of the oldest
/// activity row held on or after `cap`, whatever the window says: the oldest day of the window the athlete holds,
/// the account's oldest activity when the census names any, and `cap`, the
/// first day the screen will draw at most. A first sync holds 90 days, and a
/// year drawn over it would read the rest of the year as no training. The
/// window is read here, so a widened ask grows the calendar with the read
/// that follows it. The owed count is the census rows from the cap to the
/// day before the first drawn day that still owe their download, so the
/// card can say the shorter calendar is not the whole year.
fn calendar_span(
    conn: &Connection,
    today: Option<chrono::NaiveDate>,
    cap: &str,
) -> rusqlite::Result<(String, u32)> {
    use crate::persistence::activities::pooled::{census_oldest_day, census_owed_count};
    use chrono::{Datelike, NaiveDate};
    let parse = |day: &str| NaiveDate::parse_from_str(day.get(..10)?, "%Y-%m-%d").ok();
    let monday =
        |day: NaiveDate| day - chrono::Duration::days(day.weekday().num_days_from_monday().into());
    let Some(cap_day) = parse(cap) else {
        return Ok((cap.to_string(), 0));
    };
    let today = today.unwrap_or_else(|| chrono::Local::now().date_naive());
    let athlete = crate::persistence::stored_athlete_id(conn);
    let mut first = cap_day;
    if let Some(held) = parse(&crate::persistence::held_window_oldest_on(conn, today)) {
        first = first.max(monday(held));
    }
    if !athlete.is_empty()
        && let Some(oldest) = census_oldest_day(conn, &athlete)?
            .as_deref()
            .and_then(parse)
    {
        first = first.max(monday(oldest));
    }
    // A row the device holds is drawn whatever the window says: a library
    // with no account, or a window narrower than what was imported.
    let cap_seconds = cap_day
        .and_hms_opt(0, 0, 0)
        .map_or(0, |t| t.and_utc().timestamp());
    let oldest_row: Option<i64> = conn.query_row(
        "SELECT MIN(date) FROM activity_metrics WHERE date >= ?1",
        [cap_seconds],
        |row| row.get(0),
    )?;
    if let Some(held) = oldest_row
        .and_then(|ts| chrono::DateTime::from_timestamp(ts, 0))
        .map(|t| t.date_naive())
    {
        first = first.min(monday(held).max(cap_day));
    }
    // An account whose oldest activity is in the future still draws this week.
    first = first.min(monday(today).max(cap_day));
    let older_owed = if athlete.is_empty() || first <= cap_day {
        0
    } else {
        let before = (first - chrono::Duration::days(1)).to_string();
        census_owed_count(conn, &athlete, &cap_day.to_string(), &before)?
    };
    Ok((first.to_string(), older_owed))
}

fn sport_mix(conn: &Connection) -> crate::FfiSportMix {
    let rows: Vec<(String, u32)> = conn
        .prepare_cached(
            "SELECT sport_type, COUNT(*) FROM (
                 SELECT sport_type FROM activity_metrics ORDER BY date DESC LIMIT ?1
             ) GROUP BY sport_type",
        )
        .and_then(|mut stmt| {
            stmt.query_map([SPORT_MIX_ACTIVITIES], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect()
        })
        .unwrap_or_default();
    let count = |member: fn(&str) -> bool| {
        rows.iter()
            .filter(|(sport, _)| member(sport))
            .map(|(_, n)| n)
            .sum::<u32>()
    };
    let ranked = [
        (count(crate::sport::is_cycling), "Cycling"),
        (count(crate::sport::is_running), "Running"),
        (count(crate::sport::is_swimming), "Swimming"),
    ];
    let top = ranked.iter().map(|(n, _)| *n).max().unwrap_or(0);
    let mut leaders = ranked.iter().filter(|(n, _)| *n == top && top > 0);
    let dominant = match (leaders.next(), leaders.next()) {
        (Some((_, sport)), None) => Some(sport.to_string()),
        _ => None,
    };
    crate::FfiSportMix {
        rides: ranked[0].0,
        runs: ranked[1].0,
        swims: ranked[2].0,
        dominant,
    }
}
