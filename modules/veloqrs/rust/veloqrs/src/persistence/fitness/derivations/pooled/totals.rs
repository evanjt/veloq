//! Volume totals by day, week, month or year, and the spans the volume
//! chart reads, from committed rows.

use chrono::{DateTime, Datelike};
use rusqlite::{Connection, params};

/// The most buckets a window the caller names may answer.
pub(crate) const TOTALS_MAX_BUCKETS: i64 = 1_000;

/// The most buckets an all-time answer may hold, from the library's first
/// activity to today. 10,000 weeks is about 192 years.
pub(crate) const TOTALS_ALL_TIME_MAX_BUCKETS: i64 = 10_000;

/// The date of the library's first activity, or none for an empty library.
fn first_activity_ts(conn: &Connection) -> Result<Option<i64>, String> {
    conn.query_row("SELECT MIN(date) FROM activity_metrics", [], |row| {
        row.get::<_, Option<i64>>(0)
    })
    .map_err(|e| e.to_string())
}

/// The first day of the bucket holding `day`: Monday for a week, the 1st
/// for a month, 1 January for a year.
fn bucket_start(
    day: chrono::NaiveDate,
    bucket: crate::remote::protocol::FfiTotalsBucket,
) -> chrono::NaiveDate {
    use crate::remote::protocol::FfiTotalsBucket::{Day, Month, Week, Year};
    match bucket {
        Day => day,
        Week => day - chrono::Duration::days(i64::from(day.weekday().num_days_from_monday())),
        Month => day.with_day(1).unwrap_or(day),
        Year => day.with_day(1).and_then(|d| d.with_month(1)).unwrap_or(day),
    }
}

/// The first day of the bucket after the one starting at `start`.
fn next_bucket(
    start: chrono::NaiveDate,
    bucket: crate::remote::protocol::FfiTotalsBucket,
) -> chrono::NaiveDate {
    use crate::remote::protocol::FfiTotalsBucket::{Day, Month, Week, Year};
    match bucket {
        Day => start + chrono::Duration::days(1),
        Week => start + chrono::Duration::days(7),
        Month => start
            .checked_add_months(chrono::Months::new(1))
            .unwrap_or(chrono::NaiveDate::MAX),
        Year => start
            .checked_add_months(chrono::Months::new(12))
            .unwrap_or(chrono::NaiveDate::MAX),
    }
}

/// The longest span the volume answers by day; longer ones answer by week.
pub(crate) const VOLUME_DAY_BARS_MAX_DAYS: u32 = 30;

fn add_figures(
    figures: &mut crate::remote::protocol::FfiTotalsFigures,
    row: &(f64, f64, f64, Option<f64>),
) {
    figures.count += 1;
    figures.moving_seconds += row.0;
    figures.metres += row.1;
    figures.climb_metres += row.2;
    match row.3 {
        Some(load) => figures.load += load,
        None => figures.loadless_count += 1,
    }
}

/// Count, moving time, distance, climb and load per bucket and sport
/// family over `start_ts..=end_ts`, stamps in the wall-clock-as-UTC
/// timebase `activity_metrics.date` holds, with each calendar year's
/// running total from 1 January of the first year the window touches, so
/// the first year's line carries what came before the window opened
/// rather than starting at zero. `families` empty
/// counts every family. Every bucket from the one holding the first day to
/// the one holding the last is answered, a bucket with nothing included,
/// and a bucket that ends after `today` is `partial`. A `start_ts` of none
/// is all time: the window opens at the library's first activity, and an
/// empty library answers no buckets. A window the caller names that would
/// answer more than `TOTALS_MAX_BUCKETS` buckets is an error, and so is an
/// all-time answer past `TOTALS_ALL_TIME_MAX_BUCKETS`.
pub(crate) fn totals_series(
    conn: &Connection,
    start_ts: Option<i64>,
    end_ts: i64,
    bucket: crate::remote::protocol::FfiTotalsBucket,
    families: &[crate::FfiSportFamily],
    today: chrono::NaiveDate,
) -> Result<crate::remote::protocol::FfiLinkTotals, String> {
    use crate::remote::protocol::{
        FfiLinkTotals, FfiTotalsBucketRow, FfiTotalsCell, FfiTotalsFigures, FfiTotalsRunningDay,
        FfiTotalsYear,
    };
    use std::collections::BTreeMap;

    let day_of = |ts: i64| {
        DateTime::from_timestamp(ts, 0)
            .map(|t| t.date_naive())
            .ok_or_else(|| "the window holds a time that is not a date".to_string())
    };
    let first_day = match start_ts {
        Some(start) => Some(day_of(start)?),
        None => first_activity_ts(conn)?.map(day_of).transpose()?,
    };
    let mut starts = Vec::new();
    if let Some(first_day) = first_day {
        let cap = if start_ts.is_some() {
            TOTALS_MAX_BUCKETS
        } else {
            TOTALS_ALL_TIME_MAX_BUCKETS
        };
        let last = bucket_start(day_of(end_ts)?, bucket);
        let mut at = bucket_start(first_day, bucket);
        while at <= last {
            if starts.len() as i64 >= cap {
                return Err(format!("the window holds more than {cap} buckets"));
            }
            starts.push(at);
            at = next_bucket(at, bucket);
        }
    }

    let lower_ts = start_ts.unwrap_or(i64::MIN);
    let read_from_ts = match first_day.filter(|_| start_ts.is_some()) {
        Some(day) => chrono::NaiveDate::from_ymd_opt(day.year(), 1, 1)
            .and_then(|jan_first| jan_first.and_hms_opt(0, 0, 0))
            .map_or(lower_ts, |at| at.and_utc().timestamp().min(lower_ts)),
        None => lower_ts,
    };
    let mut stmt = conn
        .prepare_cached(
            "SELECT date, sport_type, moving_time, distance, elevation_gain, training_load
             FROM activity_metrics WHERE date BETWEEN ?1 AND ?2 ORDER BY date",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![read_from_ts, end_ts], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                (
                    row.get::<_, Option<f64>>(2)?.unwrap_or(0.0),
                    row.get::<_, Option<f64>>(3)?.unwrap_or(0.0),
                    row.get::<_, Option<f64>>(4)?.unwrap_or(0.0),
                    row.get::<_, Option<f64>>(5)?,
                ),
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;

    let mut cells: BTreeMap<(chrono::NaiveDate, usize), FfiTotalsFigures> = BTreeMap::new();
    let mut running: BTreeMap<i32, BTreeMap<u32, FfiTotalsFigures>> = BTreeMap::new();
    for (date, sport, figures) in &rows {
        let family = crate::FfiSportFamily::of(sport);
        if !families.is_empty() && !families.contains(&family) {
            continue;
        }
        let day = day_of(*date)?;
        let slot = crate::FfiSportFamily::ALL
            .iter()
            .position(|f| *f == family)
            .unwrap_or(0);
        if *date >= lower_ts {
            add_figures(
                cells.entry((bucket_start(day, bucket), slot)).or_default(),
                figures,
            );
        }
        add_figures(
            running
                .entry(day.year())
                .or_default()
                .entry(day.ordinal())
                .or_default(),
            figures,
        );
    }

    let buckets = starts
        .iter()
        .map(|start| {
            let mut total = FfiTotalsFigures::default();
            let cells = crate::FfiSportFamily::ALL
                .iter()
                .enumerate()
                .filter_map(|(slot, family)| {
                    let figures = *cells.get(&(*start, slot))?;
                    total.count += figures.count;
                    total.moving_seconds += figures.moving_seconds;
                    total.metres += figures.metres;
                    total.climb_metres += figures.climb_metres;
                    total.load += figures.load;
                    total.loadless_count += figures.loadless_count;
                    Some(FfiTotalsCell {
                        family: *family,
                        figures,
                    })
                })
                .collect();
            FfiTotalsBucketRow {
                start_day: start.format("%Y-%m-%d").to_string(),
                partial: next_bucket(*start, bucket) > today,
                cells,
                total,
            }
        })
        .collect();

    let cumulative = running
        .into_iter()
        .map(|(year, days)| {
            let mut sum = FfiTotalsFigures::default();
            let days = days
                .into_iter()
                .map(|(day_of_year, figures)| {
                    sum.count += figures.count;
                    sum.moving_seconds += figures.moving_seconds;
                    sum.metres += figures.metres;
                    sum.climb_metres += figures.climb_metres;
                    sum.load += figures.load;
                    sum.loadless_count += figures.loadless_count;
                    FfiTotalsRunningDay {
                        day_of_year,
                        figures: sum,
                    }
                })
                .collect();
            FfiTotalsYear { year, days }
        })
        .collect();

    Ok(FfiLinkTotals {
        buckets,
        cumulative,
        coverage: crate::persistence::activities::pooled::period_coverage(conn, lower_ts, end_ts),
    })
}

/// The volume of each span in `span_days` ending `today`, every span filled
/// by the one statement over `activity_metrics`. A span of 30 days or fewer
/// answers days, a longer one weeks that open on the Monday of the span's
/// first day, so its first bar is whole. The read opens at the earliest
/// such bar, the longest span's. The average, overall and for each sport,
/// takes the bars that have ended.
pub(crate) fn volume_spans(
    conn: &Connection,
    today: chrono::NaiveDate,
    span_days: &[u32],
) -> Vec<crate::FfiVolumeSpan> {
    use crate::remote::protocol::FfiTotalsBucket::{Day, Week};
    use crate::remote::protocol::{FfiTotalsBucketRow, FfiTotalsCell, FfiTotalsFigures};

    let plans: Vec<_> = span_days
        .iter()
        .map(|&days| {
            let bucket = if days <= VOLUME_DAY_BARS_MAX_DAYS {
                Day
            } else {
                Week
            };
            let first = bucket_start(today - chrono::Duration::days(i64::from(days)), bucket);
            (days, bucket, first)
        })
        .collect();
    let Some(open) = plans.iter().map(|(_, _, first)| *first).min() else {
        return Vec::new();
    };
    let at = |day: chrono::NaiveDate, h, m, s| {
        day.and_hms_opt(h, m, s)
            .map_or(0, |t| t.and_utc().timestamp())
    };
    let (open_ts, end_ts) = (at(open, 0, 0, 0), at(today, 23, 59, 59));
    let rows = conn
        .prepare_cached(
            "SELECT date, sport_type, moving_time, distance, elevation_gain, training_load
             FROM activity_metrics WHERE date BETWEEN ?1 AND ?2",
        )
        .and_then(|mut stmt| {
            stmt.query_map(params![open_ts, end_ts], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    (
                        row.get::<_, Option<f64>>(2)?.unwrap_or(0.0),
                        row.get::<_, Option<f64>>(3)?.unwrap_or(0.0),
                        row.get::<_, Option<f64>>(4)?.unwrap_or(0.0),
                        row.get::<_, Option<f64>>(5)?,
                    ),
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()
        })
        .map_err(|e| log::warn!("veloqrs: [fitness] volume read failed: {e}"))
        .unwrap_or_default();
    // Each row's day and sport slot once, shared by every span.
    let placed: Vec<_> = rows
        .iter()
        .filter_map(|(date, sport, figures)| {
            let day = DateTime::from_timestamp(*date, 0)?.date_naive();
            let family = crate::FfiSportFamily::of(sport);
            let slot = crate::FfiSportFamily::ALL
                .iter()
                .position(|f| *f == family)?;
            Some((day, slot, figures))
        })
        .collect();

    plans
        .into_iter()
        .map(|(days, bucket, first)| {
            let mut starts = Vec::new();
            let mut start = first;
            while start <= today {
                starts.push(start);
                start = next_bucket(start, bucket);
            }
            let mut cells =
                vec![[FfiTotalsFigures::default(); crate::FfiSportFamily::ALL.len()]; starts.len()];
            for (day, slot, figures) in &placed {
                if *day < first {
                    continue;
                }
                let index = match bucket {
                    Day => (*day - first).num_days(),
                    _ => (*day - first).num_days() / 7,
                };
                if let Some(row) = usize::try_from(index).ok().and_then(|i| cells.get_mut(i)) {
                    add_figures(&mut row[*slot], figures);
                }
            }
            let mut by_sport = [FfiTotalsFigures::default(); crate::FfiSportFamily::ALL.len()];
            let mut whole_by_sport =
                [FfiTotalsFigures::default(); crate::FfiSportFamily::ALL.len()];
            let mut total = FfiTotalsFigures::default();
            let mut bars = Vec::with_capacity(starts.len());
            for (start, row) in starts.iter().zip(&cells) {
                let mut bar_total = FfiTotalsFigures::default();
                let mut bar_cells = Vec::new();
                for (slot, figures) in row.iter().enumerate() {
                    if figures.count == 0 {
                        continue;
                    }
                    sum_figures(&mut bar_total, figures);
                    sum_figures(&mut by_sport[slot], figures);
                    if next_bucket(*start, bucket) <= today {
                        sum_figures(&mut whole_by_sport[slot], figures);
                    }
                    bar_cells.push(FfiTotalsCell {
                        family: crate::FfiSportFamily::ALL[slot],
                        figures: *figures,
                    });
                }
                sum_figures(&mut total, &bar_total);
                bars.push(FfiTotalsBucketRow {
                    start_day: start.format("%Y-%m-%d").to_string(),
                    partial: next_bucket(*start, bucket) > today,
                    cells: bar_cells,
                    total: bar_total,
                });
            }
            let whole: Vec<_> = bars.iter().filter(|bar| !bar.partial).collect();
            let n = whole.len() as f64;
            let mean = |f: fn(&FfiTotalsFigures) -> f64| {
                whole.iter().map(|bar| f(&bar.total)).sum::<f64>() / n
            };
            let average = (!whole.is_empty()).then(|| crate::FfiVolumeAverage {
                bars: whole.len() as u32,
                count: mean(|t| f64::from(t.count)),
                moving_seconds: mean(|t| t.moving_seconds),
                metres: mean(|t| t.metres),
                climb_metres: mean(|t| t.climb_metres),
                load: mean(|t| t.load),
            });
            let sport_averages = whole_by_sport
                .iter()
                .enumerate()
                .filter(|(_, figures)| !whole.is_empty() && figures.count > 0)
                .map(|(slot, figures)| crate::FfiVolumeSportAverage {
                    family: crate::FfiSportFamily::ALL[slot],
                    average: crate::FfiVolumeAverage {
                        bars: whole.len() as u32,
                        count: f64::from(figures.count) / n,
                        moving_seconds: figures.moving_seconds / n,
                        metres: figures.metres / n,
                        climb_metres: figures.climb_metres / n,
                        load: figures.load / n,
                    },
                })
                .collect();
            crate::FfiVolumeSpan {
                days,
                bucket,
                bars,
                by_sport: by_sport
                    .iter()
                    .enumerate()
                    .filter(|(_, figures)| figures.count > 0)
                    .map(|(slot, figures)| FfiTotalsCell {
                        family: crate::FfiSportFamily::ALL[slot],
                        figures: *figures,
                    })
                    .collect(),
                total,
                average,
                sport_averages,
                coverage: crate::persistence::activities::pooled::period_coverage(
                    conn,
                    at(first, 0, 0, 0),
                    end_ts,
                ),
            }
        })
        .collect()
}

fn sum_figures(
    into: &mut crate::remote::protocol::FfiTotalsFigures,
    from: &crate::remote::protocol::FfiTotalsFigures,
) {
    into.count += from.count;
    into.moving_seconds += from.moving_seconds;
    into.metres += from.metres;
    into.climb_metres += from.climb_metres;
    into.load += from.load;
    into.loadless_count += from.loadless_count;
}
