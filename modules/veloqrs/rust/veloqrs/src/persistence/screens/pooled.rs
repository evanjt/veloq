//! Screen reads that need no engine, only its database.
//!
//! These take a `Connection` rather than `&PersistentEngine`, which is what
//! lets the app run them on a pooled read-only connection while a write is in
//! flight. The cost of that, and the reason each one has to be moved
//! deliberately rather than swept: a pooled connection sees committed rows
//! only, never the engine's in-memory tier and never a write still inside its
//! transaction. So each function here reads the tables the memory tier is
//! loaded from, and the engine methods above are the same query on the write
//! connection.

mod section_detail;
use crate::persistence::terrain_pose::stored as stored_pose;
use crate::persistence::{Origin, SourceKind, ride_parts::Part as RidePart};
use rusqlite::Connection;
pub use section_detail::*;

mod calendar;
pub use calendar::*;

mod feed_bounds;
pub use feed_bounds::*;

mod map_frame;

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
    use crate::persistence::fitness::derivations::pooled::{activity_heatmap, monthly_stats};
    use crate::persistence::fitness::sport_settings;
    let today_date = chrono::NaiveDate::parse_from_str(today, "%Y-%m-%d").ok();
    let window_start = today_date
        .map(|day| (day - chrono::Duration::days(FITNESS_FTP_LOOKBACK_DAYS)).to_string())
        .unwrap_or_else(|| today.to_string());
    let (fitness_days, fatigue_days) = today_date.map_or(super::DEFAULT_FITNESS_DAYS, |day| {
        super::stored_fitness_days_on(conn, day)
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
    let season = super::season_windows(now_wall_seconds);
    let [week, month, three_months, six_months] =
        crate::clock::summary_period_bounds(now_wall_seconds)
            .map(|bounds| super::summary_comparison(conn, bounds));
    let dots = load_dots(conn, today_date, span_days);
    let served_rides = served_ride_count(conn, today_date, span_days)?;
    Ok(crate::FfiFitnessScreenData {
        has_new_best_efforts: crate::persistence::fitness::bests_seen::read(conn).has_fresh(),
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
        threshold_paces: threshold_paces(conn, span_days),
        sport_mix: sport_mix(conn),
        fitness_days,
        fatigue_days,
        cycling_ftp_setting: sport_settings::cycling_ftp(conn, now_wall_seconds),
        running_lthr: sport_settings::running_lthr(conn, now_wall_seconds),
        decoupling_sources: decoupling_sources(conn, today_date, span_days),
        load_trend: load_trend(&dots),
        load_dots: dots,
        weekly_hours: weekly_hours(conn),
        heatmap: activity_heatmap(conn, &calendar_first_day, &windows.heatmap_last_day)?,
        calendar_first_day,
        calendar_older_owed,
        months: monthly_stats(conn, months_start, months_end)?,
        season_year: super::summary_comparison(
            conn,
            (
                season.year_current.0,
                season.year_current.1,
                season.year_previous.0,
                season.year_previous.1,
            ),
        )?,
        season_months: super::season_month_bounds(
            season.year_current,
            season.month_current,
            season.month_previous,
        )
        .into_iter()
        .map(|bounds| super::summary_comparison(conn, bounds))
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
fn threshold_paces(conn: &Connection, span_days: &[u32]) -> Vec<crate::FfiSpanThresholdPaces> {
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
    span_days
        .iter()
        .map(|&days| crate::FfiSpanThresholdPaces {
            days,
            run: chosen("Run", days, run, format_pace_compact),
            swim: chosen("Swim", days, swim, format_swim_pace),
        })
        .collect()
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
fn served_ride_count_between(conn: &Connection, start: i64, end: i64) -> rusqlite::Result<u32> {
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

/// The weeks the weekly hours chart draws.
pub const WEEKLY_HOURS_WEEKS: i64 = 12;

/// Moving hours per week and sport family over the `WEEKLY_HOURS_WEEKS`
/// weeks ending at the latest week that holds an activity, oldest first.
/// Weeks run Monday to Sunday over the wall-clock day an activity is
/// stored under, and a week between two with activity is kept with no
/// hours. The family is the engine's own for the sport. A read that fails
/// answers no weeks.
fn weekly_hours(conn: &Connection) -> Vec<crate::FfiWeeklyHours> {
    // Day zero of the epoch was a Thursday, so the Monday-first week
    // number of a day is (day + 3) / 7.
    let rows = conn
        .prepare_cached(
            "WITH latest(week) AS (SELECT MAX((date / 86400 + 3) / 7) FROM activity_metrics)
             SELECT (date / 86400 + 3) / 7, sport_type, SUM(moving_time)
             FROM activity_metrics, latest
             WHERE date >= (latest.week - ?1 + 1) * 7 * 86400 - 3 * 86400
             GROUP BY 1, 2",
        )
        .and_then(|mut stmt| {
            stmt.query_map([WEEKLY_HOURS_WEEKS], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()
        })
        .map_err(|e| log::warn!("veloqrs: [fitness] weekly hours read failed: {e}"))
        .unwrap_or_default();
    let Some(latest) = rows.iter().map(|(week, _, _)| *week).max() else {
        return Vec::new();
    };
    (latest - WEEKLY_HOURS_WEEKS + 1..=latest)
        .map(|week| {
            let hours = crate::sport::FAMILIES
                .iter()
                .filter_map(|(family, _)| {
                    let seconds: i64 = rows
                        .iter()
                        .filter(|(w, sport, _)| {
                            *w == week && crate::sport::sport_family(sport) == *family
                        })
                        .map(|(_, _, seconds)| seconds)
                        .sum();
                    (seconds > 0).then(|| crate::FfiFamilyHours {
                        family: family.to_lowercase(),
                        hours: seconds as f64 / 3600.0,
                    })
                })
                .collect();
            let monday =
                chrono::DateTime::from_timestamp(crate::clock::week_start_seconds(week), 0)
                    .map(|t| t.format("%Y-%m-%d").to_string())
                    .unwrap_or_default();
            crate::FfiWeeklyHours {
                week_start: monday,
                hours,
            }
        })
        .collect()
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

/// Everything the Best Efforts screen paints with over the last `days`
/// days to `now`, or over all time when `days` is 0.
///
/// The period is the screen's one parameter and every part of the screen
/// moves with it, so a toggle re-reads the whole of this and nothing it
/// did not need. Power and pace come from the curve bodies stored under
/// the period, and a sport whose body was never fetched says so, which is
/// the front end's cue to ask for it. Climbing comes from the rows the
/// climb writer keeps per activity.
pub fn best_efforts_data(
    conn: &Connection,
    days: i64,
    clock: crate::clock::Clock,
) -> rusqlite::Result<crate::FfiBestEffortsData> {
    let mut data = best_efforts_data_ending(conn, days, None, clock)?;
    // The seen-state is the row the sync judged and a visit moved: this read
    // takes it and works out nothing.
    let seen = crate::persistence::fitness::bests_seen::read(conn);
    for sport in &mut data.sports {
        for effort in &mut sport.efforts {
            effort.is_new = seen.is_showing(&sport.sport, effort.checkpoint, days);
        }
    }
    for family in &mut data.climbing {
        for best in &mut family.bests {
            best.is_new = seen.is_showing_climb(&family.sport, best.window_s, days);
        }
    }
    data.new_periods = seen
        .showing_periods()
        .into_iter()
        .map(|days| days as f64)
        .collect();
    Ok(data)
}

/// The power and pace sides of the Best Efforts screen over the `days` days to
/// `end`: one figure per checkpoint for each sport, read from its stored curve.
pub(crate) fn best_effort_sports(
    conn: &Connection,
    days: i64,
    end: Option<i64>,
    clock: crate::clock::Clock,
) -> rusqlite::Result<Vec<crate::FfiBestEffortsSport>> {
    use crate::persistence::curves::pooled::{pace_curve_ending, power_curve_ending};

    let mut sports = Vec::with_capacity(super::BEST_EFFORT_SPORTS.len());
    for sport in super::BEST_EFFORT_SPORTS {
        let (fetched, mut efforts) = if sport == "Ride" {
            let (fetched, curve) = power_curve_ending(conn, sport, days, end, clock)?;
            (fetched, super::power_bests(curve.as_ref()))
        } else {
            let (fetched, curve) = pace_curve_ending(conn, sport, days, false, end, clock)?;
            let checkpoints: &[(f64, crate::FfiBestEffortKind)] = if sport == "Run" {
                &super::RUN_CHECKPOINTS
            } else {
                &super::SWIM_CHECKPOINTS
            };
            (
                fetched,
                super::pace_bests(curve.as_ref(), sport, checkpoints),
            )
        };
        super::key_efforts_by_library(conn, &mut efforts)?;
        sports.push(crate::FfiBestEffortsSport {
            sport: sport.to_string(),
            fetched,
            efforts,
        });
    }
    Ok(sports)
}

/// [`best_efforts_data`] over the `days` days to `end`, in the wall-clock
/// seconds activity dates are kept in. An `end` before today is a period
/// no stored curve describes, so it is worked out from the per-ride
/// figures; `None`, or an `end` that falls today, is the period to now.
pub fn best_efforts_data_ending(
    conn: &Connection,
    days: i64,
    end: Option<i64>,
    clock: crate::clock::Clock,
) -> rusqlite::Result<crate::FfiBestEffortsData> {
    use crate::persistence::curves::pooled::closed_window_end;

    let sports = best_effort_sports(conn, days, end, clock)?;

    // Activity dates hold the wall clock, so the window edges are taken from it too.
    let until = closed_window_end(end, clock);
    let since = (days > 0).then(|| until.unwrap_or(clock.now_wall_seconds) - days * 86_400);
    let climbing = super::CLIMB_SPORTS
        .iter()
        .map(|sport| super::climb_bests(conn, sport, since, until))
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut data = crate::FfiBestEffortsData {
        sports,
        climbing,
        new_periods: Vec::new(),
    };
    super::name_best_activities(conn, &mut data)?;
    Ok(data)
}

/// Everything the map tab paints with.
///
/// The chips come from the read cache, which holds them until something
/// commits: they are a `DISTINCT` over every metrics row, asked on every
/// read of this screen, and they change only when a sync lands.
pub fn map_screen_data(
    conn: &Connection,
    filter: &crate::FfiMapFilter,
    layers: MapLayers,
) -> crate::FfiMapScreenData {
    let chips = crate::persistence::read_cache::sport_types(conn, || available_sport_types(conn));
    screen_data(conn, filter, layers, chips)
}

/// The section detail screen's performance bundle, read from SQLite alone.
///
/// Every part of it is arithmetic over one sport's performances, so the
/// engine method and this one share [`super::section_detail_from`] and
/// differ only in where the performances come from: the engine's LRU and
/// memory tier on one path, a pooled connection on the other. `curves`
/// says whether this read computes the lap curves or serves them only
/// once held.
pub fn section_detail_performance(
    conn: &Connection,
    section_id: &str,
    time_range_days: u32,
    sport_filter: Option<&str>,
    highlight_activity_id: Option<&str>,
    curves: crate::persistence::sections::lap_curves::pooled::CurveRead,
) -> crate::FfiSectionPerformanceData {
    section_detail_performance_to(
        conn,
        section_id,
        time_range_days,
        None,
        sport_filter,
        highlight_activity_id,
        curves,
    )
}

/// [`section_detail_performance`] over a range that ends at `range_end`
/// (epoch seconds on the activity dates' wall clock, inclusive) rather
/// than at now. `None` ends it now.
pub fn section_detail_performance_to(
    conn: &Connection,
    section_id: &str,
    time_range_days: u32,
    range_end: Option<i64>,
    sport_filter: Option<&str>,
    highlight_activity_id: Option<&str>,
    curves: crate::persistence::sections::lap_curves::pooled::CurveRead,
) -> crate::FfiSectionPerformanceData {
    use crate::persistence::fitness::performances::{laps, pooled};
    let sports = laps::sports(conn, section_id);
    let only_sport = match sports.as_slice() {
        [(sport, _)] => Some(sport.as_str()),
        _ => None,
    };
    let section_distance = laps::section_distance(conn, section_id);
    super::section_detail_from(
        &sports,
        section_distance,
        sport_filter,
        time_range_days,
        range_end,
        crate::FfiPerformanceSubject::Section,
        highlight_activity_id,
        crate::persistence::library::sources::wellness_source(conn)
            .map(|s| s.self_report)
            .unwrap_or(false),
        |oldest, newest| {
            crate::persistence::wellness::pooled::wellness_days_of_one_hrv_method(
                conn, oldest, newest,
            )
            .unwrap_or_default()
        },
        |sport| {
            crate::persistence::sections::lap_curves::pooled::cached_lap_curves(
                conn,
                section_id,
                sport.or(only_sport),
                curves,
            )
        },
        |sport, since, until| {
            // This section's name alone: the whole overlay grows with the catalogue.
            let names =
                crate::persistence::sections::named::pooled::overlay_names_for(conn, &[section_id]);
            section_efficiency_trend_of(conn, section_id, sport, &names, since, until)
        },
        || crate::persistence::sections::geometry::recorded_line(conn, section_id),
        |sport| pooled::untimed_section_passes(conn, section_id, sport),
        |sport, since, until| laps::untimed_traversals(conn, section_id, sport, since, until),
        |sport, rows| {
            // A section ridden in one sport reads the same rows with or without
            // the filter, so both ask for the one cached entry.
            let sport = sport.or(only_sport);
            match rows {
                laps::Rows::Included => {
                    pooled::cached_section_performances(conn, section_id, sport)
                }
                laps::Rows::Excluded => {
                    pooled::cached_excluded_section_performances(conn, section_id, sport)
                }
            }
        },
    )
}

/// Everything the home-screen widget snapshot is composed from.
///
/// The widget writer runs on every background transition and every settled
/// sync, so it used to take the engine write lock behind whatever the sync
/// was committing. Every read here is committed rows.
pub fn widget_snapshot_data(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
    sparkline_days: u32,
    max_gps_points: u32,
) -> crate::FfiWidgetSnapshotData {
    use crate::persistence::wellness::pooled as wellness;

    let today = crate::persistence::wellness::today_iso();
    let latest = crate::persistence::activities::pooled::latest_metrics(conn);

    let (latest_is_pr, latest_comparison, latest_gps) = match latest.as_ref() {
        Some(m) => {
            let ids = [m.activity_id.clone()];
            let highlights =
                crate::persistence::fitness::derivations::pooled::route_highlights(conn, &ids);
            let is_pr = holds_a_record(
                &highlights,
                &crate::persistence::indicators::pooled::activity_indicators(conn, &ids),
            );
            let comparison = latest_comparison(conn, m, highlights.first());
            let gps = crate::persistence::activities::pooled::gps_track(conn, &m.activity_id)
                .map(|points| super::stride_track(points, max_gps_points))
                .unwrap_or_default();
            (is_pr, comparison, gps)
        }
        None => (false, crate::WidgetLatestComparison::default(), Vec::new()),
    };

    crate::FfiWidgetSnapshotData {
        sparklines: wellness::sparklines_to(conn, sparkline_days, &today)
            .ok()
            .flatten(),
        summary: widget_summary_card(conn, current_start, current_end, prev_start, prev_end),
        latest: latest.map(crate::FfiActivityMetrics::from),
        latest_is_pr,
        latest_comparison,
        ramp_rate: wellness::latest_ramp_rate_to(conn, sparkline_days, &today),
        latest_gps,
        // The strength windows hang off the composer's clock, which reads them.
        ..Default::default()
    }
}

/// What the latest activity is measured against, from the same reads the
/// feed card and the route screen make: its place among the attempts at its
/// route, the sections it holds a record on, and, for an activity with no
/// route to be judged on, the load that sport usually carries.
fn latest_comparison(
    conn: &Connection,
    latest: &crate::ActivityMetrics,
    highlight: Option<&crate::FfiActivityRouteHighlight>,
) -> crate::WidgetLatestComparison {
    use crate::persistence::activities::pooled as activities;

    let route = highlight.and_then(|h| route_standing(conn, &latest.activity_id, h));
    let typical_load = if route.is_none() {
        activities::typical_training_load(
            conn,
            &latest.sport_type,
            &latest.activity_id,
            latest.date,
            TYPICAL_LOAD_DAYS,
        )
    } else {
        None
    };
    // The names overlay only renames a section, and a count needs none.
    let encounters = crate::persistence::fitness::derivations::pooled::activity_section_encounters(
        conn,
        &latest.activity_id,
        &std::collections::BTreeMap::new(),
    );
    crate::WidgetLatestComparison {
        route,
        section_pr_count: encounters.iter().filter(|e| e.is_pr).count() as u32,
        typical_load,
    }
}

/// The days before an activity the load it is judged against is taken from.
const TYPICAL_LOAD_DAYS: i64 = 28;

/// Where the activity stands among the attempts at the route `highlight`
/// names, read as the route screen reads it. None when there is no other
/// attempt to stand among.
fn route_standing(
    conn: &Connection,
    activity_id: &str,
    highlight: &crate::FfiActivityRouteHighlight,
) -> Option<crate::WidgetRouteStanding> {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::fitness::performances::{
        current_gap_seconds, is_comparable_attempt, route_performances,
    };
    use crate::persistence::routes::pooled as routes;

    let group = routes::group_by_id(conn, &highlight.route_id)?;
    let excluded = routes::excluded_route_activity_ids(conn, &highlight.route_id);
    let match_info = routes::match_info(conn, &highlight.route_id);
    let mut member_ids = group.activity_ids.clone();
    member_ids.push(activity_id.to_string());
    let metrics = activities::metrics_for_ids(conn, &member_ids);
    let outings = crate::persistence::ride_identity::outings_among(
        conn,
        member_ids.iter().map(String::as_str),
    );
    let result = route_performances(
        &group.activity_ids,
        Some(&match_info),
        &excluded,
        |id| metrics.get(id).cloned(),
        Some(activity_id),
        None,
        &outings,
    );
    if result.attempt_count < 2 {
        return None;
    }
    let direction = result
        .performances
        .iter()
        .find(|p| p.is_current)
        .map(|p| p.direction.as_str());
    Some(crate::WidgetRouteStanding {
        route_name: highlight.route_name.clone(),
        rank: result.current_rank,
        attempt_count: result.attempt_count,
        time_delta_seconds: current_gap_seconds(&result),
        prior_attempt_seconds: crate::persistence::fitness::performances::one_per_outing(
            &result.performances,
            &outings,
            Some(activity_id),
        )
        .iter()
        .filter(|p| !p.is_current && is_comparable_attempt(p, direction))
        .map(|p| p.moving_time)
        .collect(),
    })
}

/// Whether the activity holds a record, by either of the two things that
/// say so: the route highlight computed from its group, or an indicator a
/// detection run recorded against it.
pub(super) fn holds_a_record(
    route_highlights: &[crate::FfiActivityRouteHighlight],
    indicators: &[crate::FfiActivityIndicator],
) -> bool {
    route_highlights.iter().any(|r| r.is_pr)
        || indicators.iter().any(|i| i.indicator_type == "section_pr")
}

/// Everything the route detail screen paints with that one sport and one
/// range do not change: the route, its line and headline, exclusions and
/// signatures. Attempt times come from [`route_detail_performance`].
///
/// The route is the last saved grouping rather than one the engine would
/// regroup on the way past: a pooled reader sees committed rows, and
/// `route_groups` holds the previous grouping until something on the write
/// lock asks for a regroup. That deferred-regroup staleness is accepted and
/// announced to the athlete elsewhere, so this read inherits it rather than
/// fixing it.
pub fn route_detail_data(conn: &Connection, group_id: &str) -> crate::FfiRouteDetailData {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::routes::pooled as routes;

    let group = routes::group_by_id(conn, group_id);
    let activity_ids: Vec<String> = group
        .as_ref()
        .map(|g| g.activity_ids.clone())
        .unwrap_or_default();
    let excluded = routes::excluded_route_activity_ids(conn, group_id);
    let excluded_metrics = activities::metrics_for_ids(conn, &excluded);
    let excluded_attempts = excluded
        .iter()
        .map(|id| {
            let metrics = excluded_metrics.get(id);
            crate::FfiExcludedAttempt {
                activity_id: id.clone(),
                name: metrics.map(|m| m.name.clone()).unwrap_or_default(),
                date: metrics.map_or(0.0, |m| m.date as f64),
                moving_time: metrics.map_or(0, |m| m.moving_time),
            }
        })
        .collect();

    let representative = group
        .as_ref()
        .and_then(|g| activities::metrics_of(conn, &g.representative_id));
    let (distance_meters, elevation_gain_meters) =
        representative.map_or((0.0, 0.0), |m| (m.distance, m.elevation_gain));

    crate::FfiRouteDetailData {
        activity_count: activity_count(conn),
        distance_meters,
        elevation_gain_meters,
        encoded_representative: routes::representative_route(conn, group_id)
            .map(|points| crate::persistence::codec::encode_polyline(points.as_slice()))
            .unwrap_or_default(),
        excluded_attempts,
        map_signatures: activities::map_signatures_for_ids(conn, &activity_ids),
        missing_time_stream_ids: activities::activities_missing_time_streams(conn, &activity_ids),
        group: group.map(|g| routes::ffi_group(conn, g)),
        blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::Route,
        ),
        imagery_sharp: activities::imagery_sharp_over(conn, &activity_ids),
    }
}

/// The route detail screen's performance bundle, in the section
/// performance read's shape.
///
/// Each attempt enters [`super::section_detail_from`] as one lap over the
/// whole activity, so the calendar, the chart, the ranged bests, the trend,
/// the histogram, the correlations and the sport counts are the section's
/// arithmetic. What the route judges for itself travels on the attempt:
/// the distance band [`route_performances`] decides and the match. The lap
/// curves run along the route's representative line, and `curves` says
/// whether this read computes them or serves them only once held.
///
/// [`route_performances`]: crate::persistence::fitness::performances::route_performances
pub fn route_detail_performance(
    conn: &Connection,
    group_id: &str,
    time_range_days: u32,
    sport_filter: Option<&str>,
    highlight_activity_id: Option<&str>,
    curves: crate::persistence::sections::lap_curves::pooled::CurveRead,
) -> crate::FfiSectionPerformanceData {
    route_detail_performance_to(
        conn,
        group_id,
        time_range_days,
        None,
        sport_filter,
        highlight_activity_id,
        curves,
    )
}

/// [`route_detail_performance`] over a range that ends at `range_end`
/// (epoch seconds on the activity dates' wall clock, inclusive) rather
/// than at now. `None` ends it now.
pub fn route_detail_performance_to(
    conn: &Connection,
    group_id: &str,
    time_range_days: u32,
    range_end: Option<i64>,
    sport_filter: Option<&str>,
    highlight_activity_id: Option<&str>,
    curves: crate::persistence::sections::lap_curves::pooled::CurveRead,
) -> crate::FfiSectionPerformanceData {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::fitness::derivations::{Effort, efficiency_trend};
    use crate::persistence::fitness::performances::{
        excluded_route_performances, is_comparable_attempt, laps, route_attempts,
        route_performances,
    };
    use crate::persistence::routes::pooled as routes;

    let group = routes::group_by_id(conn, group_id);
    let activity_ids: Vec<String> = group
        .as_ref()
        .map(|g| g.activity_ids.clone())
        .unwrap_or_default();
    let excluded = routes::excluded_route_activity_ids(conn, group_id);
    let match_info = routes::match_info(conn, group_id);
    // Read once: every sport's included and excluded attempts are taken
    // from the same members.
    let metrics = activities::metrics_for_ids(conn, &activity_ids);
    let metrics_of = |id: &str| metrics.get(id).cloned();
    let copies = crate::persistence::ride_identity::outings_among(
        conn,
        activity_ids.iter().map(String::as_str),
    );
    let route_distance = group
        .as_ref()
        .and_then(|g| activities::metrics_of(conn, &g.representative_id))
        .map_or(0.0, |m| m.distance);

    // Every sport that has taken the route and its attempts that count,
    // most first, ties by name. A sport with every attempt excluded is
    // listed at none, so its attempts can still be restored under it.
    let mut sports: Vec<(String, u32)> = Vec::new();
    for id in &activity_ids {
        let Some(m) = metrics.get(id.as_str()) else {
            continue;
        };
        let counts = u32::from(!excluded.contains(id));
        match sports.iter_mut().find(|(sport, _)| *sport == m.sport_type) {
            Some((_, outings)) => *outings += counts,
            None => sports.push((m.sport_type.clone(), counts)),
        }
    }
    sports.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    // A sport's included or excluded attempts, each one lap over the whole
    // activity.
    let attempts_of = |sport: Option<&str>, rows: laps::Rows| {
        let attempts = match rows {
            laps::Rows::Included => route_performances(
                &activity_ids,
                Some(&match_info),
                &excluded,
                metrics_of,
                None,
                sport,
                &copies,
            ),
            laps::Rows::Excluded => excluded_route_performances(
                &activity_ids,
                &match_info,
                &excluded,
                metrics_of,
                sport,
            ),
        };
        route_attempts(&attempts, route_distance, rows)
    };

    super::section_detail_from(
        &sports,
        None,
        sport_filter,
        time_range_days,
        range_end,
        crate::FfiPerformanceSubject::Route,
        highlight_activity_id,
        crate::persistence::library::sources::wellness_source(conn)
            .map(|s| s.self_report)
            .unwrap_or(false),
        |oldest, newest| {
            crate::persistence::wellness::pooled::wellness_days_of_one_hrv_method(
                conn, oldest, newest,
            )
            .unwrap_or_default()
        },
        |sport| {
            crate::persistence::sections::lap_curves::pooled::cached_route_lap_curves(
                conn,
                group_id,
                sport,
                curves,
                || attempts_of(sport, laps::Rows::Included),
            )
        },
        |sport, since, until| {
            let attempts = route_performances(
                &activity_ids,
                Some(&match_info),
                &excluded,
                metrics_of,
                None,
                Some(sport),
                &copies,
            );
            // Counted attempts with a heart rate, in the latest one's
            // direction: the way back is a different climb, as the
            // section trend and the ranking read it.
            let weighed: Vec<_> = attempts
                .performances
                .iter()
                .filter(|p| is_comparable_attempt(p, None))
                .filter_map(|p| Some((p, p.avg_hr.filter(|hr| *hr > 0)?)))
                .collect();
            let latest_direction = weighed
                .iter()
                .max_by_key(|(p, _)| p.date)
                .map(|(p, _)| p.direction.as_str());
            let efforts: Vec<Effort> = weighed
                .iter()
                .filter(|(p, _)| is_comparable_attempt(p, latest_direction))
                .filter(|(p, _)| (since..=until).contains(&p.date.0))
                .map(|(p, hr)| Effort {
                    time_secs: f64::from(p.moving_time),
                    avg_hr: f64::from(*hr),
                    distance_meters: p.distance,
                    date: p.date.0,
                    avg_power: p.avg_power.filter(|w| *w > 0).map(f64::from),
                })
                .collect();
            let name = group
                .as_ref()
                .and_then(|g| g.custom_name.as_deref())
                .unwrap_or("Route");
            efficiency_trend(group_id, sport, name, &efforts)
        },
        || {
            let representative = &group.as_ref()?.representative_id;
            activities::recorded_track(conn, representative)
        },
        |_| Vec::new(),
        |_, _, _| 0,
        |sport, rows| std::sync::Arc::new(attempts_of(sport, rows)),
    )
}

/// Everything the activity detail screen paints with.
///
/// The engine path answers the counts and the sport from the memory tier and
/// the group from the lazily regrouped list; this one has committed rows
/// only, so it inherits the same deferred-regroup staleness the route detail
/// read above records.
pub fn activity_detail_data(
    conn: &Connection,
    activity_id: &str,
    min_route_activities: u32,
) -> crate::FfiActivityDetailData {
    let key_held = crate::net::garmin_key::GARMIN_KEY.client().is_some();
    activity_detail_data_with_key(conn, activity_id, min_route_activities, key_held)
}

/// [`activity_detail_data`] with the Garmin key's presence given, which the
/// activity's stub verdict reads.
pub(crate) fn activity_detail_data_with_key(
    conn: &Connection,
    activity_id: &str,
    min_route_activities: u32,
    key_held: bool,
) -> crate::FfiActivityDetailData {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::fitness::derivations::pooled as derivations;
    use crate::persistence::indicators::pooled as indicators;
    use crate::persistence::routes::pooled as routes;
    use crate::persistence::sections::named::pooled as named;
    use crate::persistence::sections::queries::pooled as sections;

    let names = named::overlay_names(conn);

    let route_groups: Vec<crate::FfiRouteGroup> = routes::group_holding(conn, activity_id)
        .filter(|g| g.activity_ids.len() as u32 >= min_route_activities)
        .map(|g| routes::ffi_group(conn, g))
        .into_iter()
        .collect();
    let representative_signature = route_groups
        .first()
        .and_then(|g| {
            routes::representative_polylines(conn, &[g.representative_id.as_str()])
                .remove(&g.representative_id)
        })
        .unwrap_or_default();

    let matched = sections::sections_for_activity(conn, activity_id, &names);
    // The same dedup the engine path does: a custom section this activity
    // traverses is already in `matched_sections`.
    let matched_ids: std::collections::HashSet<&str> =
        matched.iter().map(|s| s.id.as_str()).collect();
    let custom: Vec<_> = sections::custom_sections_naming_activity(conn, activity_id, &names)
        .into_iter()
        .filter(|s| !matched_ids.contains(s.id.as_str()))
        .collect();

    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    let mut targets: Vec<(String, Vec<crate::GpsPoint>)> = Vec::new();
    for section in matched.iter().chain(custom.iter()) {
        if seen.insert(section.id.as_str()) {
            targets.push((section.id.clone(), section.polyline.clone()));
        }
    }

    let track = activities::gps_track(conn, activity_id).unwrap_or_default();
    let section_traces = super::section_traces(&track, &targets);

    let encounters = derivations::activity_section_encounters(conn, activity_id, &names);
    let pr_section_ids: Vec<String> = targets
        .iter()
        .filter(|(section_id, _)| {
            encounters
                .iter()
                .any(|r| r.section_id == *section_id && r.is_pr)
        })
        .map(|(section_id, _)| section_id.clone())
        .collect();

    let preview = super::activity_preview(&encounters, &pr_section_ids);

    let memberships: Vec<crate::FfiActivityMembership> =
        routes::activity_route_memberships(conn, activity_id)
            .into_iter()
            .chain(sections::activity_section_memberships(
                conn,
                activity_id,
                &names,
            ))
            .collect();

    let ids = [activity_id.to_string()];
    let activity_indicators = indicators::activity_indicators(conn, &ids);
    let section_card_count = crate::persistence::indicators::encounter_card_count(&encounters);
    let (max_hr, max_hr_source) = super::activity_max_hr(conn, activity_id);
    let hr_zones = super::activity_hr_zones_from(conn, activity_id);
    let body = activities::activity_body(conn, activity_id).ok().flatten();
    let provenance = crate::persistence::ride_sources::label_of(
        &crate::persistence::ride_sources::holders_of(conn, activity_id).unwrap_or_default(),
    );
    let provenance_writer = provenance
        .is_health_store()
        .then(|| crate::persistence::health_session::writing_app_of(conn, activity_id))
        .flatten();
    let power_zones = super::activity_power_zones(body.as_deref()).unwrap_or_default();
    let lost =
        crate::persistence::part_repairs::unreadable_parts(conn, activity_id).unwrap_or_default();
    let parts = crate::persistence::ride_parts::origins_of(conn, activity_id).unwrap_or_default();
    let part = |wanted| {
        parts
            .iter()
            .find(|stamped| stamped.part == wanted)
            .map(|stamped| stamped.origin)
    };
    let (figures_origin, _) = split_origin(part(RidePart::Figures));
    let (zones_origin, _) = split_origin(part(RidePart::Zones));
    let (series_origin, series_computed_here) = split_origin(part(RidePart::Series));
    let server_figures = part(RidePart::ServerFigures).is_some();
    let export_sources = crate::persistence::export::activity_export_sources(conn, activity_id);
    crate::FfiActivityDetailData {
        exercise_groups: crate::persistence::strength::pooled::exercise_sets(conn, activity_id)
            .map(|sets| {
                crate::strength::aggregate::summarise_session(
                    crate::objects::strength::sets_to_ffi(activity_id, &sets),
                )
                .groups
            })
            .unwrap_or_default(),
        strength_record: crate::notifications::strength_record_sentence_pooled(conn, activity_id),
        lift_pairing: crate::persistence::lift_pairing::lift_pairing_of(conn, activity_id)
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: [lifts] the pairing of {activity_id} was not read: {e}");
                None
            }),
        fitness_impact: activities::metrics_of(conn, activity_id).and_then(|metrics| {
            // The date is local wall-clock in epoch seconds.
            let days = chrono::DateTime::from_timestamp(metrics.date, 0)
                .map_or(super::DEFAULT_FITNESS_DAYS, |start| {
                    super::stored_fitness_days_on(conn, start.date_naive())
                });
            super::activity_load_impact(metrics.training_load, &metrics.sport_type, days)
        }),
        // Each card takes the step in its own unit, so the step passes whole.
        fitness_step: derivations::activity_fitness_step(conn, activity_id),
        notification_claim: crate::push::claims::delivered_claim(conn, activity_id)
            .ok()
            .flatten()
            .map(Into::into),
        activity_count: activity_count(conn),
        // The catalogue row and the track are written in one batch and the
        // track cascades from the row, so holding one is holding the other.
        has_gps_track: activities::has_activity(conn, activity_id).unwrap_or(false),
        has_samples: export_sources.has_samples,
        fit_source: export_sources.fit_source,
        fit_kept_from: export_sources.fit_kept_from,
        section_count: sections::section_count(conn),
        route_groups,
        representative_signature,
        matched_sections: matched
            .into_iter()
            .map(crate::persistence::PersistentEngine::matched_section)
            .collect(),
        custom_sections: custom.into_iter().map(crate::FfiSection::from).collect(),
        encounters,
        memberships,
        section_card_count,
        highlights: crate::FfiActivityHighlightsBundle {
            section_counts: crate::persistence::indicators::section_counts_of(
                &ids,
                &activity_indicators,
            ),
            indicators: activity_indicators,
            route_highlights: derivations::route_highlights(conn, &ids),
            new_ground: crate::persistence::new_ground::pooled::new_ground_of(conn, &ids),
            strength_cards: crate::objects::strength::strength_cards(conn, &ids),
        },
        section_traces,
        pr_section_ids,
        preview,
        max_hr,
        max_hr_source,
        hr_zone_seconds: hr_zones.iter().map(|band| band.seconds).sum(),
        hr_zones,
        summary: {
            let metrics = activities::metrics_of(conn, activity_id);
            super::activity_summary(
                body.as_deref(),
                &activities::activity_sport(conn, activity_id).unwrap_or_default(),
                metrics.as_ref().map_or(0.0, |m| m.distance),
                metrics.as_ref().map_or(0, |m| m.moving_time),
            )
        },
        power_zone_seconds: power_zones.iter().map(|band| band.seconds).sum(),
        power_zones,
        ledger_changes:
            crate::persistence::sections::history::pooled::ledger_changes_naming_activity(
                conn,
                activity_id,
                &names,
            ),
        intervals_id: crate::persistence::activities::intervals_web_id(
            activity_id,
            activities::stored_intervals_id(conn, activity_id).as_deref(),
        ),
        pool_swim: crate::persistence::strength::pooled::pool_swim(conn, activity_id)
            .unwrap_or_default(),
        sync_failure: crate::persistence::activity_sync_failures::of(conn, activity_id)
            .unwrap_or_default(),
        held_back: crate::persistence::activity_held_back::of(conn, activity_id)
            .unwrap_or_default(),
        stub: body
            .as_deref()
            .map_or(crate::net::garmin_swap::FfiStubVerdict::NotStub, |raw| {
                crate::persistence::activity::stub_of(conn, activity_id, raw, key_held)
            }),
        lost_track: lost.contains(&crate::persistence::part_repairs::Part::Track),
        original_unreadable: crate::persistence::originals::original_unreadable(conn, activity_id),
        lost_series: lost
            .iter()
            .filter_map(|part| match part {
                crate::persistence::part_repairs::Part::Series(kind) => Some(kind.clone()),
                crate::persistence::part_repairs::Part::Track
                | crate::persistence::part_repairs::Part::Body
                | crate::persistence::part_repairs::Part::Original => None,
            })
            .collect(),
        provenance,
        provenance_writer,
        heatmap_hidden: crate::persistence::tiles::is_heatmap_hidden(conn, activity_id),
        replaced_climb: crate::persistence::recorded_climbs::replaced(conn, activity_id)
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: [climbs] the climb of {activity_id} was not read: {e}");
                None
            }),
        edits: crate::persistence::activity_edits::of(conn, activity_id).unwrap_or_default(),
        labels: crate::persistence::activity_labels::of(conn, activity_id).unwrap_or_default(),
        imagery_sharp: activities::imagery_sharp(conn, activity_id),
        terrain_pose: stored_pose(
            conn,
            activity_id,
            crate::persistence::terrain_pose::WindowClass::Sheet,
        ),
        terrain_pose_panel: stored_pose(
            conn,
            activity_id,
            crate::persistence::terrain_pose::WindowClass::Panel,
        ),
        blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::Activity,
        ),
        figures_origin,
        zones_origin,
        series_origin,
        series_computed_here,
        server_figures,
        supplied_parts: crate::persistence::ride_parts::supplied_by(conn, activity_id)
            .unwrap_or_default()
            .into_iter()
            .map(|(part, source)| crate::FfiSuppliedPart {
                part: part.as_str().to_string(),
                source,
            })
            .collect(),
        filled_series: crate::persistence::ride_supply::filled_series(conn, activity_id)
            .unwrap_or_default()
            .into_iter()
            .map(|(kind, source, lag_secs)| crate::FfiFilledSeries {
                kind,
                source,
                lag_secs,
            })
            .collect(),
    }
}

/// An origin as the source that gave a part, or that Veloq computed it.
fn split_origin(origin: Option<Origin>) -> (Option<SourceKind>, bool) {
    match origin {
        Some(Origin::Source(kind)) => (Some(kind), false),
        Some(Origin::Veloq) => (None, true),
        None => (None, false),
    }
}

/// Everything the insights tab is computed from.
///
/// The pooled path reads persisted rows under the same deferred-regroup
/// staleness as the other pooled screens.
pub fn insights_data(conn: &Connection, p: &crate::FfiInsightsParams) -> crate::FfiInsightsData {
    insights_data_at(conn, p)
}

pub(super) fn insights_data_at(
    conn: &Connection,
    p: &crate::FfiInsightsParams,
) -> crate::FfiInsightsData {
    use crate::persistence::fitness::derivations::efficiency_claim_evidence;
    use crate::persistence::fitness::derivations::pooled as derivations;
    use crate::persistence::sections::named::pooled as named;
    use crate::persistence::sections::queries::pooled as sections;
    use crate::persistence::sections::ranking::pooled as ranking;
    use crate::persistence::strength::pooled as strength;

    use crate::persistence::insights_sport_filter as sport_filter;

    let names = named::overlay_names(conn);
    let now_ts = p.current_end;
    let filter = sport_filter::read(conn);

    // Period stats (4 queries, all in one engine lock)
    let current_week = derivations::period_stats(
        conn,
        crate::ffi_types::int_from_wire(p.current_start),
        crate::ffi_types::int_from_wire(p.current_end),
    );
    let previous_week = derivations::period_stats(
        conn,
        crate::ffi_types::int_from_wire(p.prev_start),
        super::previous_week_end(p, &current_week),
    );
    let last_week = derivations::window_stats(
        conn,
        crate::ffi_types::int_from_wire(p.prev_start),
        crate::ffi_types::int_from_wire(p.current_start),
    );
    let chronic_period = derivations::window_stats(
        conn,
        crate::ffi_types::int_from_wire(p.chronic_start),
        crate::ffi_types::int_from_wire(p.prev_start),
    );

    // Trends
    let today = crate::persistence::wellness::today_iso();
    let ftp_trend = derivations::ftp_trend_to(conn, &today);
    let run_pace_trend = derivations::pace_trend(conn, "Run");

    // Recent PRs - loop stays in Rust, never crosses FFI
    let mut recent_prs = Vec::new();
    // Every pair holding a record, whatever the record category hides: the
    // stale-record exclusion and the trend overlap are about the data, so
    // hiding a card does not raise another for the same section.
    let mut record_pairs: std::collections::HashSet<(String, String)> =
        std::collections::HashSet::new();
    let available_sports = available_sport_types(conn);
    for_each_recent_record(
        conn,
        crate::ffi_types::int_from_wire(now_ts),
        p.recent_pr_window_days,
        p.recent_pr_min_outings,
        &names,
        &available_sports,
        |s, sport, perf, reverse, record, days_ago| {
            record_pairs.insert((s.id.clone(), sport.clone()));
            if filter.hides(sport_filter::SECTION_PR, sport) {
                return;
            }
            let outings = crate::persistence::records::Outings::of_result(perf);
            let standing = super::section_pr_standing(&perf.records, record, reverse, &outings);
            // One row per (section, sport): a section holds a record in
            // each sport that travels it, and neither replaces the other.
            match recent_prs
                .iter_mut()
                .find(|p: &&mut crate::FfiRecentPr| p.section_id == s.id && p.sport_type == *sport)
            {
                // A fresher duplicate of the same pair takes the row whole.
                // Every field below the section is that sport's, so
                // carrying the time over on its own would mix records.
                Some(held) if days_ago < held.days_ago => {
                    held.best_time = record.best_time;
                    held.best_estimated = record.best_estimated;
                    held.days_ago = days_ago;
                    held.achieved_date = record.activity_date.0 as f64;
                    held.traversal_count = super::section_traversals(&perf.records);
                    held.standing_count = standing.standing_count;
                    held.percentile_faster = standing.percentile_faster;
                    held.previous_best_time = standing.previous_best_time;
                    held.previous_best_date = standing.previous_best_date;
                    held.delta_seconds = standing.delta_seconds;
                    held.best_activity_id = Some(record.activity_id.clone());
                    held.recent_efforts = super::activity_series_tail(
                        crate::persistence::records::record_direction_efforts(
                            &perf.records,
                            reverse,
                        ),
                        p.history_limit,
                        |(r, time)| (time, r.activity_date.0 as f64, Some(r.activity_id.clone())),
                    );
                }
                Some(_) => {}
                None => recent_prs.push(crate::FfiRecentPr {
                    section_id: s.id.clone(),
                    section_name: s.name.clone().unwrap_or_else(|| "Section".to_string()),
                    best_time: record.best_time,
                    best_estimated: record.best_estimated,
                    days_ago,
                    achieved_date: record.activity_date.0 as f64,
                    sport_type: sport.clone(),
                    // This sport's passes, not the section's. `perf` is
                    // already filtered to the sport the record was set
                    // in, and every record carries its laps.
                    traversal_count: super::section_traversals(&perf.records),
                    standing_count: standing.standing_count,
                    percentile_faster: standing.percentile_faster,
                    previous_best_time: standing.previous_best_time,
                    previous_best_date: standing.previous_best_date,
                    delta_seconds: standing.delta_seconds,
                    // `perf.records` is already computed here, oldest
                    // first, to find the record above. The card draws the
                    // tail of it rather than the sheet reading the whole
                    // bundle back per open.
                    recent_efforts: super::activity_series_tail(
                        crate::persistence::records::record_direction_efforts(
                            &perf.records,
                            reverse,
                        ),
                        p.history_limit,
                        |(r, time)| (time, r.activity_date.0 as f64, Some(r.activity_id.clone())),
                    ),
                    best_activity_id: Some(record.activity_id.clone()),
                    // Filled below, from one query over the rows that
                    // earned a slot rather than a read per pair the loop
                    // meets.
                    encoded_polyline: Vec::new(),
                }),
            }
        },
    );

    // The loop meets the most visited sections first, and the insights screen
    // cuts this list at its cap, so the newest records go first. The stable
    // sort keeps the visit order between records set at the same moment.
    recent_prs.sort_by(|a, b| b.achieved_date.total_cmp(&a.achieved_date));

    // The card draws the section it names, so each row carries the line.
    // One query over the sections that earned a slot, after the loop,
    // because the loop meets every (section, sport) pair. A section held
    // in two sports is read once and drawn on both rows.
    {
        let mut ids: Vec<&str> = recent_prs.iter().map(|pr| pr.section_id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        let lines = crate::persistence::sections::pooled::section_polylines(conn, &ids);
        for pr in &mut recent_prs {
            if let Some(encoded) = lines.get(&pr.section_id) {
                pr.encoded_polyline = super::preview_line(
                    &crate::persistence::codec::decode_polyline(encoded).unwrap_or_default(),
                );
            }
        }
    }

    // Every sport the library holds is ranked: a sport done irregularly
    // still has sections worth a trend.
    let sport_types = available_sports;

    let section_count = sections::section_count(conn);
    let sections_ready = p.include_sections && section_count > 0;

    // One read for every sport, then one ranking per sport. The ranking is
    // within a sport and stays there; the scan it used to repeat per sport
    // grew with the number of sports rather than with the sections. Nothing
    // is read from the traversals here: the laps and best activities are
    // read once at the end, for the sections that are kept.
    let scored: Vec<ranking::ScoredSport> = if sections_ready {
        ranking::scored_sections_by_sports(conn, &sport_types, &names)
    } else {
        Vec::new()
    };
    let best_dates: std::collections::HashMap<(&str, &str), Option<f64>> = scored
        .iter()
        .flat_map(|(sport, rows)| {
            rows.iter()
                .map(move |(r, date)| ((sport.as_str(), r.section_id.as_str()), *date))
        })
        .collect();
    let limited_ranked: Vec<crate::FfiRankedSectionsBySport> = scored
        .iter()
        .map(|(sport, rows)| crate::FfiRankedSectionsBySport {
            sport_type: sport.clone(),
            sections: rows
                .iter()
                .take(p.ranked_limit as usize)
                .map(|(r, _)| r.clone())
                .collect(),
        })
        .collect();
    let mut full_ranked_sections: Vec<crate::FfiRankedSectionsBySport> = scored
        .iter()
        .map(|(sport, rows)| crate::FfiRankedSectionsBySport {
            sport_type: sport.clone(),
            sections: rows.iter().map(|(r, _)| r.clone()).collect(),
        })
        .collect();
    let ranked_sections: Vec<crate::FfiRankedSectionsBySport> = limited_ranked
        .iter()
        .filter(|batch| !filter.hides(sport_filter::SECTION_TREND, &batch.sport_type))
        .cloned()
        .collect();

    // Efficiency candidates: the most recently visited ranked sections.
    // A trend on a section untouched for months is a curiosity, not an
    // insight, so anything outside the active window is dropped.
    // A trend is one sport's efforts on a section, so a section ranked in
    // two sports is two candidates.
    let mut candidates: Vec<(String, String)> = Vec::new();
    for batch in limited_ranked
        .iter()
        .filter(|batch| !filter.hides(sport_filter::EFFICIENCY_TREND, &batch.sport_type))
    {
        let recent = batch
            .sections
            .iter()
            .filter(|rs| rs.days_since_last <= p.active_window_days)
            .take(p.efficiency_per_sport as usize);
        for rs in recent {
            let pair = (rs.section_id.clone(), batch.sport_type.clone());
            if !candidates.contains(&pair) {
                candidates.push(pair);
            }
        }
    }

    // Each section's recent activities against the ones before them, as of
    // the panel's own day rather than over every effort the section had.
    let today_start = crate::ffi_types::int_from_wire(p.today_start);
    let mut efficiency_trends: Vec<crate::FfiEfficiencyTrend> = Vec::new();
    for (section_id, sport_type) in &candidates {
        let Some((name, length)) = sections::section_name_and_length(conn, section_id, &names)
        else {
            continue;
        };
        let Some(trend) = derivations::section_efficiency_claim(
            conn,
            section_id,
            sport_type,
            name.as_deref().unwrap_or("Section"),
            length,
            today_start,
        ) else {
            continue;
        };
        if trend.direction == crate::EfficiencyDirection::Flat
            || trend.effort_count < p.efficiency_min_efforts
        {
            continue;
        }
        if !super::hr_change_clears_floor(trend.hr_change_bpm, p.efficiency_min_hr_change_bpm) {
            continue;
        }
        efficiency_trends.push(trend);
    }
    // The claims the data back most strongly first, whichever way they go.
    efficiency_trends
        .sort_by(|a, b| efficiency_claim_evidence(b).total_cmp(&efficiency_claim_evidence(a)));
    efficiency_trends.truncate(p.efficiency_limit as usize);

    let has_strength_data = strength::strength_activity_count(conn).unwrap_or(0) > 0;
    let strength_series = if has_strength_data {
        strength_insight_series(conn, &p.strength_month, &p.strength_weeks)
    } else {
        None
    };

    let chronic_week_average = super::chronic_week_average(&chronic_period);
    let weekly_totals = super::weekly_totals(p, &current_week, &last_week, |from, to| {
        derivations::window_stats(conn, from, to)
    });
    let (week_over_week, week_against_chronic) = super::complete_period_comparisons(
        conn,
        p,
        &current_week,
        &previous_week,
        &last_week,
        &chronic_week_average,
    );
    // The three tails the insights screen used to reach back for, one
    // engine call each, on top of the heaviest read in the tree.
    //
    // The stale-PR exclusion looked like a caller's argument and was not.
    // The screen passed the sections already carrying a `section_pr-`
    // insight, which come only from `recent_prs`, and this bundle has just
    // built those. Taken here it is the whole list rather than the three
    // the screen surfaces, so a section that set a record and did not make
    // the cut is still not offered as stale. That is the rule the exclusion
    // was always for, stated where the data is.
    let hrv_trend = crate::persistence::wellness::pooled::hrv_trend_to(
        conn,
        p.hrv_window_days,
        &crate::persistence::wellness::today_iso(),
    )
    .unwrap_or(None);
    let hrv_withheld_since = crate::persistence::wellness::pooled::hrv_withheld_since_to(
        conn,
        p.hrv_window_days,
        &crate::persistence::wellness::today_iso(),
    )
    .unwrap_or(None);
    let recent_section_changes =
        crate::persistence::sections::history::pooled::recent_section_changes(
            conn,
            p.section_change_window_days,
        )
        .into_iter()
        .map(|c| crate::FfiSectionChange {
            section_name: names
                .get(&c.section_id)
                .cloned()
                .unwrap_or_else(|| c.section_id.clone()),
            section_id: c.section_id,
            kind: c.kind,
            at: c.at,
            encoded_polyline: Vec::new(),
        })
        .collect::<Vec<_>>();
    // The line each change is about, one query over the sections named,
    // thinned as the record rows' lines are.
    let recent_section_changes = {
        let mut changes = recent_section_changes;
        if filter.filters(sport_filter::SECTION_CHANGED) {
            let sports = section_sports(conn, changes.iter().map(|c| c.section_id.as_str()));
            changes.retain(|c| {
                sports
                    .get(&c.section_id)
                    .is_none_or(|sport| !filter.hides(sport_filter::SECTION_CHANGED, sport))
            });
        }
        let mut ids: Vec<&str> = changes.iter().map(|c| c.section_id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        let lines = crate::persistence::sections::pooled::section_polylines(conn, &ids);
        for change in &mut changes {
            if let Some(encoded) = lines.get(&change.section_id) {
                change.encoded_polyline = super::preview_line(
                    &crate::persistence::codec::decode_polyline(encoded).unwrap_or_default(),
                );
            }
        }
        changes
    };
    let exclude = record_pairs.clone();
    let swim_pace_trend = derivations::pace_trend(conn, "Swim");
    let now_secs = crate::ffi_types::int_from_wire(now_ts);
    let ftp_step = derivations::ftp_trend_for_insights(conn, &today);
    let run_pace_step = derivations::pace_trend_for_insights(conn, "Run", now_secs);
    let swim_pace_step = derivations::pace_trend_for_insights(conn, "Swim", now_secs);
    let stale_pr_opportunities = crate::persistence::fitness::stale_pr::opportunities(
        &crate::persistence::fitness::stale_pr::StalePrTrends {
            ftp: &ftp_trend,
            run_pace: &run_pace_trend,
            swim_pace: &swim_pace_trend,
        },
        &sport_types,
        &crate::persistence::fitness::stale_pr::StalePrRequest {
            stale_threshold_days: p.stale_threshold_days,
            min_gain_percent: p.stale_min_gain_percent,
            max_opportunities: p.stale_max_opportunities,
            min_traversals: p.stale_min_traversals,
            now: now_secs as f64,
            exclude_section_sports: &exclude,
            exclude_sections: &std::collections::HashSet::new(),
        },
        |sport| ranking::stale_scored_sections(conn, sport, p.stale_threshold_days, &names),
        |sport, at| crate::persistence::fitness::derivations::pooled::fitness_on(conn, sport, at),
        |section_id, sport, time| {
            let perf =
                crate::persistence::fitness::performances::pooled::cached_section_performances(
                    conn,
                    section_id,
                    Some(sport),
                );
            crate::persistence::records::standing_record_outings(&perf, time)
        },
    );
    let mut stale_pr_opportunities = stale_pr_opportunities;
    for sport in &sport_types {
        let wanted: Vec<(&str, f64, Option<f64>)> = stale_pr_opportunities
            .iter()
            .filter(|o| &o.sport_type == sport)
            .map(|o| (o.section_id.as_str(), o.best_time_secs, Some(o.pr_date)))
            .collect();
        if wanted.is_empty() {
            continue;
        }
        let found = ranking::enrichment(conn, sport, &wanted);
        for o in stale_pr_opportunities
            .iter_mut()
            .filter(|o| &o.sport_type == sport)
        {
            found.apply(
                &o.section_id.clone(),
                &mut o.recent_efforts,
                &mut o.best_activity_id,
            );
            // The record's chart draws the counted laps of its own direction,
            // as a fresh record's does, not every lap on the section.
            if let Some(activity_id) = o.best_activity_id.as_deref() {
                let perf =
                    crate::persistence::fitness::performances::pooled::cached_section_performances(
                        conn,
                        &o.section_id,
                        Some(sport),
                    );
                o.recent_efforts = crate::persistence::records::standing_record_efforts(
                    &perf,
                    activity_id,
                    o.best_time_secs,
                    p.history_limit,
                );
            }
        }
    }
    let stale_pr_opportunities = crate::persistence::fitness::stale_pr::with_record_detail(
        stale_pr_opportunities,
        |o| {
            ranking::record_effort(
                conn,
                &o.section_id,
                o.best_activity_id.as_deref()?,
                o.best_time_secs,
            )
        },
        |sport, since| {
            crate::persistence::fitness::derivations::pooled::fitness_since(conn, sport, since)
        },
    );

    let covered: std::collections::HashSet<(&str, &str)> = record_pairs
        .iter()
        .map(|(section, sport)| (section.as_str(), sport.as_str()))
        .chain(
            stale_pr_opportunities
                .iter()
                .map(|pr| (pr.section_id.as_str(), pr.sport_type.as_str())),
        )
        .collect();
    let mut trend_faster_count = 0;
    let mut trend_slower_count = 0;
    full_ranked_sections
        .retain(|batch| !filter.hides(sport_filter::SECTION_TREND, &batch.sport_type));
    for batch in &mut full_ranked_sections {
        batch.sections.retain(|section| {
            if covered.contains(&(section.section_id.as_str(), batch.sport_type.as_str()))
                || section.days_since_last > p.active_window_days
            {
                return false;
            }
            let eligible = crate::persistence::sections::ranking::eligible_trend(
                section.trend,
                section.days_since_last,
                p.active_window_days,
            )
            .is_some();
            if eligible && section.trend > 0 {
                trend_faster_count += 1;
            } else if eligible {
                trend_slower_count += 1;
            }
            eligible
        });
    }

    // The laps and best activities, once per sport, for the sections the
    // two lists keep.
    let mut ranked_sections = ranked_sections;
    for sport in &sport_types {
        let kept = |batches: &[crate::FfiRankedSectionsBySport]| -> Vec<(String, f64)> {
            batches
                .iter()
                .filter(|b| &b.sport_type == sport)
                .flat_map(|b| {
                    b.sections
                        .iter()
                        .map(|r| (r.section_id.clone(), r.best_time_secs))
                })
                .collect()
        };
        let mut ids = kept(&ranked_sections);
        ids.extend(kept(&full_ranked_sections));
        ids.sort_by(|a, b| a.0.cmp(&b.0));
        ids.dedup_by(|a, b| a.0 == b.0);
        if ids.is_empty() {
            continue;
        }
        let wanted: Vec<(&str, f64, Option<f64>)> = ids
            .iter()
            .map(|(id, time)| {
                let date = best_dates
                    .get(&(sport.as_str(), id.as_str()))
                    .copied()
                    .flatten();
                (id.as_str(), *time, date)
            })
            .collect();
        let found = ranking::enrichment(conn, sport, &wanted);
        for batch in ranked_sections
            .iter_mut()
            .chain(full_ranked_sections.iter_mut())
            .filter(|b| &b.sport_type == sport)
        {
            for r in &mut batch.sections {
                found.apply(
                    &r.section_id.clone(),
                    &mut r.recent_efforts,
                    &mut r.best_activity_id,
                );
            }
        }
    }

    let stale_pr_opportunities: Vec<_> = stale_pr_opportunities
        .into_iter()
        .filter(|o| !filter.hides(sport_filter::STALE_PR, &o.sport_type))
        .collect();
    let mut route_insights = derivations::route_insights(conn, p);
    route_insights.retain(|r| !filter.hides(sport_filter::ROUTE, &r.sport_type));
    let route_record_count = route_insights.iter().filter(|r| r.is_recent_record).count() as u32;
    let route_faster_count = route_insights.iter().filter(|r| r.trend > 0).count() as u32;
    let route_slower_count = route_insights.iter().filter(|r| r.trend < 0).count() as u32;
    let served_rides = served_ride_count_between(
        conn,
        crate::ffi_types::int_from_wire(p.current_end) - i64::from(p.active_window_days) * 86_400,
        crate::ffi_types::int_from_wire(p.current_end),
    )
    .unwrap_or_else(|e| {
        log::warn!("veloqrs: [insights] served ride count failed: {e}");
        0
    });
    let candidates =
        crate::persistence::insights::candidates(&crate::persistence::insights::Inputs {
            trend_sections: &full_ranked_sections,
            trend_faster_count,
            trend_slower_count,
            route_insights: &route_insights,
            route_counts: crate::persistence::insights::route::Counts {
                records: route_record_count,
                faster: route_faster_count,
                slower: route_slower_count,
            },
            section_changes: &recent_section_changes,
            now: now_secs,
        });

    crate::FfiInsightsData {
        blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::Insights,
        ),
        current_week,
        previous_week,
        chronic_period,
        chronic_week_average,
        weekly_totals,
        ftp_trend: ftp_step,
        run_pace_trend: run_pace_step,
        swim_pace_trend: swim_pace_step,
        recent_pr_counts: super::recent_pr_counts(
            recent_prs
                .iter()
                .map(|pr| (pr.section_id.as_str(), pr.sport_type.as_str())),
        ),
        recent_prs,
        section_count,
        sport_types,
        ranked_sections,
        trend_sections: full_ranked_sections,
        trend_faster_count,
        trend_slower_count,
        route_insights,
        route_record_count,
        route_faster_count,
        route_slower_count,
        efficiency_trends,
        has_strength_data,
        strength_series,
        week_over_week,
        week_against_chronic,
        hrv_trend,
        hrv_withheld_since,
        recent_section_changes,
        stale_pr_opportunities,
        served_rides,
        candidates,
    }
}

/// The sport each named section is stored under.
fn section_sports<'a>(
    conn: &Connection,
    ids: impl Iterator<Item = &'a str>,
) -> std::collections::HashMap<String, String> {
    let mut sports = std::collections::HashMap::new();
    let Ok(mut stmt) = conn.prepare_cached("SELECT sport_type FROM sections WHERE id = ?") else {
        return sports;
    };
    for id in ids {
        if sports.contains_key(id) {
            continue;
        }
        if let Ok(sport) = stmt.query_row([id], |row| row.get::<_, String>(0)) {
            sports.insert(id.to_string(), sport);
        }
    }
    sports
}

/// Calls `found` for each (section, sport) holding a record set inside the
/// last `window_days` before `now`, with the section's performances, the
/// direction and record, and the record's age in days. A section needs
/// `min_outings` outings in the sport to hold a slot. The insights' recent
/// records and the sections list's recent-record view both read through it.
pub(crate) fn for_each_recent_record(
    conn: &Connection,
    now: i64,
    window_days: u32,
    min_outings: u32,
    names: &std::collections::BTreeMap<String, String>,
    available_sports: &[String],
    mut found: impl FnMut(
        &crate::sections::SectionSummary,
        &String,
        &crate::SectionPerformanceResult,
        bool,
        &crate::SectionPerformanceRecord,
        u32,
    ),
) {
    use crate::persistence::fitness::performances::pooled as performances;
    use crate::persistence::sections::queries::pooled as sections;

    let recent_since = now - i64::from(window_days) * 86_400;
    // One read, then the fan-out in memory. Asking per sport runs the whole
    // summary query once per sport and throws away every row belonging to
    // the others, which on a fourteen-sport library is thirteen wasted
    // scans and a third of this bundle.
    let recent_visits = sections_visited_since(conn, recent_since);
    // A record inside the window needs an outing inside the window, so only
    // the sections visited in it are read. When the junction cannot be
    // read, every section is a candidate.
    let candidates = match &recent_visits {
        Some(_) => sections::section_summaries_visited_since(conn, recent_since, names),
        None => sections::section_summaries_filtered(conn, None, true, names),
    };
    // One candidate per (section, sport): shared ground holds a record in
    // each sport that travels it, and neither may be measured against the
    // other's laps. Outings, not passes: a slot is earned by returning.
    let all_summaries = crate::persistence::sections::summaries_by_sport(
        &candidates,
        available_sports,
        min_outings,
    );
    for (sport, s) in &all_summaries {
        // Computing one section's performances costs tens of milliseconds,
        // so the junction says which sections are worth asking about before
        // any of them is computed.
        if let Some(recent) = &recent_visits
            && !recent.contains(&(s.id.clone(), sport.clone()))
        {
            continue;
        }
        let perf = performances::cached_section_performances(conn, &s.id, Some(sport));
        // The per-direction bests exclude partial and short traversals.
        if let Some((reverse, record)) = crate::persistence::records::headline_section_record(&perf)
            && record.activity_date >= crate::WholeNumber(recent_since)
        {
            let days_ago = crate::calendar_days_between(record.activity_date.0, now);
            found(s, sport, &perf, reverse, record, days_ago);
        }
    }
}

/// The sections holding a record set inside the window, as the insights
/// read judges one. With a sport, only a record set in that sport's family
/// counts, as the sections list narrows by family.
pub(crate) fn recent_record_section_ids(
    conn: &Connection,
    now: i64,
    window_days: u32,
    min_outings: u32,
    sport: Option<&str>,
) -> std::collections::HashSet<String> {
    let family = sport.map(crate::sport::family_of);
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let mut ids = std::collections::HashSet::new();
    for_each_recent_record(
        conn,
        now,
        window_days,
        min_outings,
        &names,
        &available_sport_types(conn),
        |s, record_sport, _, _, _, _| {
            if family
                .as_ref()
                .is_none_or(|f| f.contains(&record_sport.as_str()))
            {
                ids.insert(s.id.clone());
            }
        },
    );
    ids
}

/// The (section, sport) pairs travelled on or after `since`, or `None`
/// when the junction cannot be read, which leaves the caller computing
/// every section as it did before.
fn sections_visited_since(
    conn: &Connection,
    since: i64,
) -> Option<std::collections::HashSet<(String, String)>> {
    let mut stmt = conn
        .prepare(
            "SELECT DISTINCT sa.section_id, am.sport_type
             FROM activity_metrics am
             CROSS JOIN section_activities sa ON sa.activity_id = am.activity_id
             WHERE sa.excluded = 0 AND am.date >= ?1",
        )
        .map_err(|e| log::warn!("[screens] recent visit prepare failed: {}", e))
        .ok()?;
    let rows = stmt
        .query_map(rusqlite::params![since], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| log::warn!("[screens] recent visit query failed: {}", e))
        .ok()?;
    Some(rows.flatten().collect())
}

/// Strength volume over one month and a set of weeks, or `None` when a
/// range cannot be read or a session in the month is still owed its file.
///
/// An owed session has no sets yet, so a week it falls in reads as zero
/// rather than untrained. The series waits for those files, and the cards
/// built from it (progression, balance and snapshot) wait with it.
fn strength_insight_series(
    conn: &Connection,
    month: &crate::FfiTimestampRange,
    weeks: &[crate::FfiTimestampRange],
) -> Option<crate::FfiStrengthInsightSeries> {
    let owed = crate::persistence::strength::pooled::unprocessed_strength_count_in_range(
        conn,
        crate::ffi_types::int_from_wire(month.start_ts),
        crate::ffi_types::int_from_wire(month.end_ts),
    )
    .ok()?;
    if owed > 0 {
        return None;
    }
    let monthly = crate::strength::aggregate::aggregate_strength_sets(
        &crate::persistence::strength::pooled::exercise_sets_in_range(
            conn,
            crate::ffi_types::int_from_wire(month.start_ts),
            crate::ffi_types::int_from_wire(month.end_ts),
        )
        .ok()?,
    );
    let mut weekly = Vec::with_capacity(weeks.len());
    for range in weeks {
        let sets = crate::persistence::strength::pooled::exercise_sets_in_range(
            conn,
            crate::ffi_types::int_from_wire(range.start_ts),
            crate::ffi_types::int_from_wire(range.end_ts),
        )
        .ok()?;
        let mut summary = crate::strength::aggregate::aggregate_strength_sets(&sets);
        summary.start_ts = range.start_ts;
        weekly.push(summary);
    }
    let progressions = crate::strength::aggregate::strength_progressions(&monthly, &weekly);
    Some(crate::FfiStrengthInsightSeries {
        monthly,
        weekly,
        progressions,
    })
}

/// One section's efficiency trend over the efforts since `since`, with
/// its name and length read from the row rather than the in-memory
/// catalogue the engine path uses.
pub(crate) fn section_efficiency_trend_of(
    conn: &Connection,
    section_id: &str,
    sport_type: &str,
    names: &std::collections::BTreeMap<String, String>,
    since: i64,
    until: i64,
) -> Option<crate::FfiEfficiencyTrend> {
    let (name, length) = crate::persistence::sections::queries::pooled::section_name_and_length(
        conn, section_id, names,
    )?;
    crate::persistence::fitness::derivations::pooled::section_efficiency_trend_between(
        conn,
        section_id,
        sport_type,
        name.as_deref().unwrap_or("Section"),
        length,
        since,
        until,
    )
}

/// The old-versus-new sections map, cached under the read stamp so a
/// selection change on the map reads nothing. It covers the whole
/// catalogue and every retired section.
pub fn retired_map_data(conn: &Connection) -> std::sync::Arc<crate::FfiRetiredMapData> {
    crate::persistence::read_cache::retired_map(conn, || {
        crate::persistence::sections::retired_map::retired_map_data(conn)
    })
}

/// The feed's first paint: the summary card and the preview tracks.
///
/// Both halves are committed rows, so a sync page mid-transaction delays
/// neither. What a card drawn here cannot show is the activity that sync
/// is still writing, which is the same thing it could not show a moment
/// earlier.
pub fn startup_data(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
    preview_activity_ids: &[String],
    remote_search: bool,
) -> crate::FfiStartupData {
    startup_data_refilling(
        conn,
        current_start,
        current_end,
        prev_start,
        prev_end,
        preview_activity_ids,
        remote_search,
    )
    .0
}

/// [`startup_data`] and the signatures rebuilt to draw its preview lines,
/// for the caller to write back with `persist_refilled_signatures`.
/// `remote_search` is the held source's answer to whether it searches, which
/// the caller reads from the sync service, not from the library.
pub fn startup_data_refilling(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
    preview_activity_ids: &[String],
    remote_search: bool,
) -> (crate::FfiStartupData, Vec<tracematch::RouteSignature>) {
    let mut refilled = Vec::new();
    let mut preview_tracks = Vec::with_capacity(preview_activity_ids.len());
    for id in preview_activity_ids {
        let (track, rebuilt) = preview_track_refilling(conn, id);
        preview_tracks.extend(track);
        refilled.extend(rebuilt);
    }
    let data = crate::FfiStartupData {
        summary_card: summary_card(conn, current_start, current_end, prev_start, prev_end),
        preview_tracks,
        sparklines: feed_sparklines(conn, &crate::persistence::wellness::today_iso()),
        remote_search,
        feed_card_blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::FeedCard,
        ),
        has_new_best_efforts: crate::persistence::fitness::bests_seen::read(conn).has_fresh(),
    };
    (data, refilled)
}

/// The feed card's plots ending on `today`, over the period the card stored.
/// A library shorter than the period gives the days it has.
pub(crate) fn feed_sparklines(
    conn: &Connection,
    today: &str,
) -> Option<crate::FfiWellnessSparklines> {
    use crate::persistence::summary_card_choice::{period_days, read};
    let days = period_days(&read(conn).period);
    crate::persistence::wellness::pooled::sparklines_to(conn, days, today)
        .ok()
        .flatten()
}

/// The week against the week before it, plus the three trends beside them.
pub fn summary_card(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
) -> crate::FfiSummaryCardData {
    use crate::persistence::fitness::derivations::pooled as fitness;
    let current_week = fitness::period_stats(conn, current_start, current_end);
    let prev_week = fitness::period_stats(conn, prev_start, prev_end);
    let whole = weeks_are_whole(conn, current_start, current_end, prev_start, prev_end);
    let (week_hours_trend, week_count_trend) = super::week_trends(&current_week, &prev_week, whole);
    crate::FfiSummaryCardData {
        wellness: crate::persistence::wellness::pooled::summary(conn),
        current_week,
        prev_week,
        week_hours_trend,
        week_count_trend,
        ftp_trend: fitness::ftp_trend_to(conn, &crate::persistence::wellness::today_iso()),
        run_pace_trend: fitness::pace_trend(conn, "Run"),
        swim_pace_trend: fitness::pace_trend(conn, "Swim"),
    }
}

/// Whether the device holds both weeks in full, so a move between them is
/// the account's and not a gap in what was downloaded.
fn weeks_are_whole(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
) -> bool {
    use crate::persistence::activities::pooled::period_is_covered;
    period_is_covered(conn, current_start, current_end)
        && period_is_covered(conn, prev_start, prev_end)
}

fn widget_summary_card(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
) -> crate::WidgetSummaryCardData {
    use crate::persistence::fitness::derivations::pooled as fitness;
    let current_week = fitness::period_stats(conn, current_start, current_end);
    let prev_week = fitness::period_stats(conn, prev_start, prev_end);
    let whole = weeks_are_whole(conn, current_start, current_end, prev_start, prev_end);
    let (week_hours_trend, week_count_trend) = super::week_trends(&current_week, &prev_week, whole);
    crate::WidgetSummaryCardData {
        wellness: crate::persistence::wellness::pooled::widget_summary(conn),
        current_week,
        prev_week,
        week_hours_trend,
        week_count_trend,
        ftp_trend: fitness::ftp_trend_to(conn, &crate::persistence::wellness::today_iso()),
        run_pace_trend: fitness::pace_trend(conn, "Run"),
        swim_pace_trend: fitness::pace_trend(conn, "Swim"),
    }
}

/// One card's preview line, from the signature the read cache holds.
///
/// `None` for an activity with no signature or an empty one: there is
/// nothing to draw.
pub fn preview_track(conn: &Connection, activity_id: &str) -> Option<crate::FfiPreviewTrack> {
    preview_track_refilling(conn, activity_id).0
}

/// [`preview_track`] and, when the stored signature carries no elevation
/// over a track that does, the signature rebuilt from that track, which
/// the line is drawn from. The caller writes it back with
/// `persist_refilled_signatures`.
pub fn preview_track_refilling(
    conn: &Connection,
    activity_id: &str,
) -> (
    Option<crate::FfiPreviewTrack>,
    Option<tracematch::RouteSignature>,
) {
    let Some(stored) = crate::persistence::read_cache::signature(conn, activity_id, || {
        crate::persistence::activities::pooled::signature(conn, activity_id)
    }) else {
        return (None, None);
    };
    if stored.points.is_empty() {
        return (None, None);
    }
    let rebuilt = crate::persistence::activities::pooled::signature_with_track_elevation(
        conn,
        activity_id,
        &stored,
    );
    let points = rebuilt.as_ref().map_or(&stored.points, |r| &r.points);
    let track = crate::FfiPreviewTrack {
        activity_id: activity_id.to_string(),
        encoded_coords: crate::persistence::codec::encode_polyline(points),
    };
    (Some(track), rebuilt)
}

/// What the map's time window, chips, distance and moving-time bounds and
/// search keep of an activity.
///
/// The one judge of which activities the map shows: the screen read, the
/// start marks and every layer drawn for the filtered activities go through
/// it, so no two of them can disagree about what is kept. It reads the
/// feed's rules: a sport's family is `FfiSportFamily::of`, a name is
/// compared through `fold_name`, and a range keeps both its ends.
pub(crate) struct MapKeeper {
    selected: std::collections::HashSet<String>,
    families: Vec<crate::FfiSportFamily>,
    distance_band: crate::MapDistanceBand,
    is_metric: bool,
    distance: (Option<f64>, Option<f64>),
    moving_time: (Option<f64>, Option<f64>),
    climb: (Option<f64>, Option<f64>),
    climb_per_km: (Option<f64>, Option<f64>),
    needle: String,
}

impl MapKeeper {
    pub(crate) fn new(filter: &crate::FfiMapFilter) -> Self {
        Self {
            selected: filter.sport_types.iter().cloned().collect(),
            families: filter.sport_families.clone(),
            distance_band: filter.distance_band,
            is_metric: filter.is_metric,
            distance: (filter.min_distance, filter.max_distance),
            moving_time: (filter.min_moving_time, filter.max_moving_time),
            climb: (filter.min_climb, filter.max_climb),
            climb_per_km: (filter.min_climb_per_km, filter.max_climb_per_km),
            needle: crate::persistence::name_fold::fold_name(filter.name_needle.trim()),
        }
    }

    /// Whether the filter names a climb, so the read has to take each
    /// activity's climb from its body.
    pub(crate) fn needs_climb(&self) -> bool {
        let named = |(min, max): (Option<f64>, Option<f64>)| min.is_some() || max.is_some();
        named(self.climb) || named(self.climb_per_km)
    }

    /// `climb` is what [`feed_match::Facts::climb`] answers for the
    /// activity, or None where it has none. A bound on a climb figure an
    /// activity has none of keeps nothing, as in the feed.
    pub(crate) fn keeps(
        &self,
        sport_type: &str,
        distance: f64,
        moving_time: u32,
        name: &str,
        climb: Option<f64>,
    ) -> bool {
        let within = |value: f64, (min, max): (Option<f64>, Option<f64>)| {
            min.is_none_or(|m| value >= m) && max.is_none_or(|m| value <= m)
        };
        (self.selected.is_empty() || self.selected.contains(sport_type))
            && (self.families.is_empty()
                || self
                    .families
                    .contains(&crate::FfiSportFamily::of(sport_type)))
            && map_distance_matches(distance, self.distance_band, self.is_metric)
            && within(distance, self.distance)
            && within(f64::from(moving_time), self.moving_time)
            && self.keeps_climb(distance, climb)
            && (self.needle.is_empty()
                || crate::persistence::name_fold::fold_name(name).contains(&self.needle))
    }
}

impl MapKeeper {
    fn keeps_climb(&self, distance: f64, climb: Option<f64>) -> bool {
        let within = |value: Option<f64>, (min, max): (Option<f64>, Option<f64>)| {
            (min.is_none() && max.is_none())
                || value.is_some_and(|v| min.is_none_or(|m| v >= m) && max.is_none_or(|m| v <= m))
        };
        within(climb, self.climb)
            && within(
                crate::persistence::feed_match::climb_per_km(climb, Some(distance)),
                self.climb_per_km,
            )
    }
}

/// The wire window of a filter: its oldest and newest time, open ends
/// reaching every date.
pub(crate) fn map_window_bounds(filter: &crate::FfiMapFilter) -> (i64, i64) {
    (
        filter
            .oldest_ts
            .map_or(i64::MIN, crate::ffi_types::int_from_wire),
        filter
            .newest_ts
            .map_or(i64::MAX, crate::ffi_types::int_from_wire),
    )
}

/// The activities with a track the map keeps in the window, newest first,
/// the order `map_screen_data` lists them in.
pub(crate) fn map_kept_activities(
    conn: &Connection,
    filter: &crate::FfiMapFilter,
) -> rusqlite::Result<Vec<crate::persistence::MapActivityComplete>> {
    let (start_date, end_date) = map_window_bounds(filter);
    let keep = MapKeeper::new(filter);
    let window = map_window(conn, start_date, end_date, keep.needs_climb())?;
    Ok(window
        .drawn
        .into_iter()
        .filter(|activity| {
            keep.keeps(
                &activity.sport_type,
                activity.distance,
                activity.duration,
                &activity.name,
                window.climbs.get(&activity.activity_id).copied().flatten(),
            )
        })
        .collect())
}

/// The two layers a map read may carry. `None` leaves a layer out; `Some`
/// asks for it, holding the stamp of the copy the caller already has, if
/// any.
#[derive(Debug, Clone, Copy, Default)]
pub struct MapLayers {
    pub route_lines: Option<Option<f64>>,
    pub sections: Option<Option<f64>>,
    /// Whether the filter narrows the heatmap as well as the marks.
    pub heatmap_follows_filter: bool,
}

/// The screen itself, given the chips whoever asked for it is entitled to.
pub(crate) fn screen_data(
    conn: &Connection,
    filter: &crate::FfiMapFilter,
    layers: MapLayers,
    available_sport_types: Vec<String>,
) -> crate::FfiMapScreenData {
    let (start_date, end_date) = map_window_bounds(filter);
    // Taken before either layer is read, so a commit while they are read
    // moves the next stamp rather than hiding under this one. The filters
    // narrow the activities alone, so a filter change re-reads under the
    // same stamp and a layer the caller holds is not shipped again.
    let stamp = crate::persistence::read_cache::stamp(conn).map(|stamp| stamp as f64);
    let holds = |held: Option<f64>| stamp.is_some() && held == stamp;
    // A window that cannot be read names no cause rather than a wrong one.
    let keep = MapKeeper::new(filter);
    let (window, trackless, climbs, readable) =
        match map_window(conn, start_date, end_date, keep.needs_climb()) {
            Ok(window) => (window.drawn, window.trackless, window.climbs, true),
            Err(e) => {
                log::warn!("[map] window: {e:?}");
                (Vec::new(), Vec::new(), Default::default(), false)
            }
        };
    let climb_of = |id: &str| climbs.get(id).copied().flatten();
    let mapped = window.len() as u32;
    let category_counts = crate::FfiSportFamily::ALL
        .into_iter()
        .map(|family| crate::ffi_types::FfiMapCategoryCount {
            family,
            count: window
                .iter()
                .filter(|activity| crate::FfiSportFamily::of(&activity.sport_type) == family)
                .count() as u32,
        })
        .collect();
    // The chip counts above are of the window alone, so a search does not
    // empty the chips that would widen it again.
    let activities = window
        .into_iter()
        .filter(|activity| {
            keep.keeps(
                &activity.sport_type,
                activity.distance,
                activity.duration,
                &activity.name,
                climb_of(&activity.activity_id),
            )
        })
        .collect::<Vec<_>>();
    let unmapped = trackless
        .iter()
        .filter(|row| {
            keep.keeps(
                &row.sport_type,
                row.distance,
                row.moving_time,
                &row.name,
                climb_of(&row.activity_id),
            )
        })
        .fold(crate::FfiMapUnmapped::default(), |mut counts, row| {
            if row.owed {
                counts.downloading += 1;
            } else {
                counts.without_gps += 1;
            }
            counts
        });
    let heatmap_token = crate::persistence::tiles::publish_kept(
        activities
            .iter()
            .map(|activity| activity.activity_id.clone()),
        layers.heatmap_follows_filter,
    );
    // The window holds every activity the library counts and the filters
    // drop none of its tracks, so the marks are the whole library's.
    let library = activity_count(conn);
    let whole_library = readable
        && mapped + trackless.len() as u32 == library
        && activities.len() == mapped as usize;
    let marks_key = crate::basemap::publish_marks(&activities, whole_library);
    let opening_frame = map_frame::opening_frame(&activities);
    // The cause is read off the whole window, before the filters, since
    // a filter is the first cause it names.
    let empty_reason = if activities.is_empty() && readable {
        let pending = trackless.iter().filter(|row| row.owed).count() as u32;
        map_empty_reason(mapped + trackless.len() as u32, mapped, 0, pending)
    } else {
        None
    };
    let (route_count, route_lines) = match layers.route_lines {
        // Matching off, no route is stored for the map to count or draw.
        _ if !crate::persistence::settings::detection_enabled_from(conn) => (0, None),
        Some(held) => route_line_layer(conn, stamp, holds(held)),
        // Off, the read takes the count column alone: no route group or
        // track is touched.
        None => (
            crate::persistence::route_lines::pooled::route_count(conn).unwrap_or_default(),
            None,
        ),
    };
    crate::FfiMapScreenData {
        activity_count: library,
        available_sport_types,
        category_counts,
        activities,
        route_count,
        route_lines,
        section_count: crate::persistence::sections::queries::pooled::section_count(conn),
        sections: layers
            .sections
            .map(|held| section_layer(conn, stamp, holds(held))),
        empty_reason,
        unmapped,
        heatmap_token,
        marks_key,
        opening_frame,
    }
}

/// The route count and, when the layer is read, the layer.
type RouteLines = (u32, Option<crate::ffi_types::FfiRouteLineLayer>);

/// The route-line layer a map read carries, with the route count beside it.
///
/// Held by the caller, the read takes the count column alone; otherwise it
/// takes the one layer row. Neither touches a route group or a track. The
/// Map tab's read and the detail maps' context read both build the layer
/// here.
fn route_line_layer(conn: &Connection, stamp: Option<f64>, held: bool) -> RouteLines {
    if held {
        return match crate::persistence::route_lines::pooled::counted_generation(conn) {
            Ok(Some((generation, count))) => (
                count,
                Some(crate::ffi_types::FfiRouteLineLayer {
                    generation: generation as f64,
                    stamp,
                    routes: None,
                }),
            ),
            _ => (0, None),
        };
    }
    match crate::persistence::route_lines::pooled::layer_with_generation(conn) {
        Ok(Some((generation, lines))) => {
            // Names and sizes change without a regroup, so they are
            // read beside the layer rather than stored in it.
            let ids: Vec<&str> = lines.iter().map(|line| line.route_id.as_str()).collect();
            let names = crate::persistence::routes::pooled::route_names_for(conn, &ids);
            let sizes =
                crate::persistence::routes::pooled::activity_counts_and_distances(conn, &ids);
            let routes = lines
                .into_iter()
                .map(|line| {
                    let (activity_count, distance_meters) =
                        sizes.get(&line.route_id).copied().unwrap_or_default();
                    crate::ffi_types::FfiRouteLine {
                        name: names.get(&line.route_id).cloned().unwrap_or_default(),
                        activity_count,
                        distance_meters,
                        route_id: line.route_id,
                        route_number: line.number,
                        polyline: line.polyline,
                    }
                })
                .collect::<Vec<_>>();
            (
                routes.len() as u32,
                Some(crate::ffi_types::FfiRouteLineLayer {
                    generation: generation as f64,
                    stamp,
                    routes: Some(routes),
                }),
            )
        }
        _ => (0, None),
    }
}

/// The section overlay a map read carries, shipped unless the caller holds it.
fn section_layer(conn: &Connection, stamp: Option<f64>, held: bool) -> crate::FfiMapSectionLayer {
    crate::FfiMapSectionLayer {
        stamp,
        sections: (!held).then(|| map_section_list(conn).as_ref().clone()),
    }
}

/// The library's sections and routes alone, for a detail map that draws
/// them under its subject. The same two layers, stamped the same way, as
/// [`screen_data`] carries, without the activities.
pub fn map_context_layers(
    conn: &Connection,
    held_sections: Option<f64>,
    held_routes: Option<f64>,
) -> crate::FfiMapContextLayers {
    // Taken before either layer is read, as in `screen_data`.
    let stamp = crate::persistence::read_cache::stamp(conn).map(|stamp| stamp as f64);
    let holds = |held: Option<f64>| stamp.is_some() && held == stamp;
    crate::FfiMapContextLayers {
        sections: Some(section_layer(conn, stamp, holds(held_sections))),
        routes: route_line_layer(conn, stamp, holds(held_routes)).1,
    }
}

/// The sections the map draws, read once per database state: the list the
/// phone's overlay and the linked browser's section layer both come from.
/// Each line is already thinned to the collection tolerance, so both draw
/// the same one; a section's own read keeps its full line.
pub(crate) fn map_section_list(conn: &Connection) -> std::sync::Arc<Vec<crate::FfiMapSection>> {
    crate::persistence::read_cache::map_sections(conn, || {
        let mut sections = crate::persistence::sections::pooled::map_sections(
            conn,
            None,
            Some(1),
            &crate::persistence::sections::named::pooled::overlay_names(conn),
        );
        for section in &mut sections {
            if let Some(points) =
                crate::persistence::codec::decode_polyline(&section.encoded_polyline)
            {
                section.encoded_polyline = crate::persistence::codec::encode_polyline(
                    &crate::basemap::for_collection(&points),
                );
            }
        }
        sections
    })
}

/// Why the map draws nothing, or `None` while it draws anything.
/// `window` counts the activities in the date window, `mapped` those of
/// them with a stored track, `shown` the tracks left after the sport,
/// distance and name filters, and `pending` the window's tracks still to
/// download. Filters answer first, since loosening them draws at once.
pub(crate) fn map_empty_reason(
    window: u32,
    mapped: u32,
    shown: u32,
    pending: u32,
) -> Option<crate::FfiMapEmptyReason> {
    if shown > 0 {
        None
    } else if mapped > 0 {
        Some(crate::FfiMapEmptyReason::Filtered { mapped })
    } else if window == 0 {
        Some(crate::FfiMapEmptyReason::NoActivities)
    } else if pending > 0 {
        Some(crate::FfiMapEmptyReason::TracksPending {
            activities: window,
            pending,
        })
    } else {
        Some(crate::FfiMapEmptyReason::NoGps { activities: window })
    }
}

fn map_distance_matches(distance: f64, band: crate::MapDistanceBand, is_metric: bool) -> bool {
    let (xshort, short, medium) = if is_metric {
        (5_000.0, 10_000.0, 50_000.0)
    } else {
        (4_828.0, 9_656.0, 48_280.0)
    };
    match band {
        crate::MapDistanceBand::All => true,
        crate::MapDistanceBand::XShort => distance < xshort,
        crate::MapDistanceBand::Short => distance >= xshort && distance < short,
        crate::MapDistanceBand::Medium => distance >= short && distance < medium,
        crate::MapDistanceBand::Long => distance >= medium,
    }
}

/// The library total, including activities whose GPS has not arrived.
pub(crate) fn activity_count(conn: &Connection) -> u32 {
    crate::persistence::activities::pooled::library_count(conn).unwrap_or_else(|e| {
        log::warn!("[map] activity count: {e:?}");
        0
    })
}

/// The sports the filter chips offer.
pub(crate) fn available_sport_types(conn: &Connection) -> Vec<String> {
    crate::persistence::fitness::derivations::pooled::try_available_sport_types(conn)
        .unwrap_or_else(|e| {
            log::warn!("[map] sport types: {e:?}");
            Vec::new()
        })
}

/// An activity in the map's date window with no stored track, carrying
/// what the filters read and whether its download is still owed.
pub(crate) struct TracklessActivity {
    pub activity_id: String,
    pub sport_type: String,
    pub distance: f64,
    pub moving_time: u32,
    pub name: String,
    pub owed: bool,
}

/// The activities in a date window, before the map's chip, distance and
/// name filters: those with a stored track, which the map draws, and
/// those without.
pub(crate) struct MapWindow {
    pub drawn: Vec<crate::persistence::MapActivityComplete>,
    pub trackless: Vec<TracklessActivity>,
    /// Each activity's climb as the feed's matcher reads it, None where it
    /// has none. Filled only when the read is asked for climbs.
    pub climbs: std::collections::HashMap<String, Option<f64>>,
}

/// Activities inside a date window, before map chip and distance filters.
pub fn map_activities_filtered(
    conn: &Connection,
    start_date: i64,
    end_date: i64,
) -> Vec<crate::persistence::MapActivityComplete> {
    map_window(conn, start_date, end_date, false)
        .map(|window| window.drawn)
        .unwrap_or_else(|e| {
            log::warn!("[map] window: {e:?}");
            Vec::new()
        })
}

/// Every activity with a metrics row in the window, split by whether it
/// has a stored track. An activity with no metrics row has no date to place
/// it in the window, so it is not counted. The signature is a left join,
/// since one that has not been derived yet still draws, without its
/// marker. The census is read only for a row with no track, and is the one
/// place a trackless row learns whether its download is owed.
pub(crate) fn map_window(
    conn: &Connection,
    start_date: i64,
    end_date: i64,
    with_climb: bool,
) -> rusqlite::Result<MapWindow> {
    // The body is joined only for a filter that names a climb, so an
    // unfiltered read costs what it did.
    let (climb, bodies) = if with_climb {
        (
            crate::persistence::feed_match::climb_sql("b.raw"),
            "LEFT JOIN activity_bodies b ON b.activity_id = m.activity_id",
        )
    } else {
        ("NULL".to_owned(), "")
    };
    let mut stmt = conn.prepare(&format!(
        "SELECT m.activity_id, m.name, m.sport_type, m.date, m.distance, m.moving_time,
                a.id IS NOT NULL,
                a.min_lat, a.max_lat, a.min_lng, a.max_lng,
                s.start_point_lat, s.start_point_lng,
                CASE WHEN a.id IS NULL THEN {owed} ELSE 0 END,
                {climb}
         FROM activity_metrics m
         {bodies}
         LEFT JOIN activities a ON a.id = m.activity_id
         LEFT JOIN signatures s ON a.id IS NOT NULL AND s.activity_id = m.activity_id
         WHERE m.date >= ?1 AND m.date <= ?2
         ORDER BY m.date DESC, m.activity_id",
        owed = crate::persistence::activities::METRICS_TRACK_OWED.as_str(),
    ))?;
    let mut window = MapWindow {
        drawn: Vec::new(),
        trackless: Vec::new(),
        climbs: std::collections::HashMap::new(),
    };
    let mut rows = stmt.query(rusqlite::params![start_date, end_date])?;
    while let Some(row) = rows.next()? {
        let sport_type: String = row.get(2)?;
        if with_climb {
            window.climbs.insert(row.get(0)?, row.get(14)?);
        }
        if !row.get::<_, bool>(6)? {
            window.trackless.push(TracklessActivity {
                activity_id: row.get(0)?,
                name: row.get(1)?,
                sport_type,
                distance: row.get(4)?,
                moving_time: row.get(5)?,
                owed: row.get(13)?,
            });
            continue;
        }
        let start_lat: Option<f64> = row.get(11)?;
        let start_lng: Option<f64> = row.get(12)?;
        window.drawn.push(crate::persistence::MapActivityComplete {
            activity_id: row.get(0)?,
            name: row.get(1)?,
            is_virtual: crate::sport::is_virtual(&sport_type),
            sport_type,
            date: row.get(3)?,
            distance: row.get(4)?,
            duration: row.get(5)?,
            bounds: crate::Bounds {
                min_lat: row.get(7)?,
                max_lat: row.get(8)?,
                min_lng: row.get(9)?,
                max_lng: row.get(10)?,
            },
            start_lat: start_lat.filter(|_| start_lng.is_some()),
            start_lng: start_lng.filter(|_| start_lat.is_some()),
        });
    }
    Ok(window)
}
