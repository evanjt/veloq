//! Monthly totals, zone distributions, sport types and the activity heatmap.

use rusqlite::{Connection, Result as SqlResult, params};

/// A window's totals grouped by calendar month, oldest first, or the
/// error the read failed with.
pub(crate) fn monthly_stats(
    conn: &Connection,
    start_ts: i64,
    end_ts: i64,
) -> SqlResult<Vec<crate::FfiMonthlyStats>> {
    let mut stmt = conn.prepare(
        "SELECT CAST(strftime('%Y', date, 'unixepoch') AS INTEGER),
                CAST(strftime('%m', date, 'unixepoch') AS INTEGER),
                COUNT(*), COALESCE(SUM(moving_time), 0),
                COALESCE(SUM(distance), 0), COALESCE(SUM(training_load), 0),
                COALESCE(SUM(training_load IS NULL), 0)
         FROM activity_metrics
         WHERE date BETWEEN ?1 AND ?2
         GROUP BY 1, 2
         ORDER BY 1, 2",
    )?;

    stmt.query_map(params![start_ts, end_ts], |row| {
        Ok(crate::FfiMonthlyStats {
            year: row.get(0)?,
            month: row.get::<_, u32>(1)?,
            stats: crate::FfiPeriodStats {
                count: row.get::<_, i64>(2)? as u32,
                total_duration: row.get(3)?,
                total_distance: row.get(4)?,
                total_tss: row.get(5)?,
                loadless_count: row.get::<_, i64>(6)? as u32,
            },
        })
    })?
    .collect()
}

/// Zone seconds summed over a sport's family for the activities dated in
/// `start_ts..=end_ts`, stamps in the wall-clock-as-UTC timebase
/// `activity_metrics.date` holds. `zone_type` is `"power"` or `"hr"`, and
/// anything else, like a failed read, is empty.
pub(crate) fn zone_distribution(
    conn: &Connection,
    sport_type: &str,
    zone_type: &str,
    start_ts: i64,
    end_ts: i64,
) -> Vec<f64> {
    let family = crate::sport::sql_list(&crate::sport::family_of(sport_type));
    // Use cached zone columns for 40-100x speedup (was 50-200ms, now 2-5ms)
    let prefix = match zone_type {
        "power" => "power_z",
        "hr" => "hr_z",
        _ => return Vec::new(),
    };
    let sums = (1..=crate::persistence::fitness::ZONE_COLUMNS)
        .map(|zone| format!("COALESCE(SUM({prefix}{zone}), 0)"))
        .collect::<Vec<_>>()
        .join(", ");
    let query = format!(
        "SELECT {sums}
         FROM activity_metrics
         WHERE sport_type IN ({family}) AND date BETWEEN ?1 AND ?2"
    );

    match conn.query_row(&query, params![start_ts, end_ts], |row| {
        (0..crate::persistence::fitness::ZONE_COLUMNS)
            .map(|zone| row.get(zone))
            .collect()
    }) {
        Ok(result) => result,
        Err(rusqlite::Error::QueryReturnedNoRows) => Vec::new(),
        Err(e) => {
            log::warn!(
                "[fitness] get_zone_distribution query failed for sport={}, zone={}: {}",
                sport_type,
                zone_type,
                e
            );
            Vec::new()
        }
    }
}

/// How a zone series groups days: Monday weeks or calendar months.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ZoneBucket {
    Week,
    Month,
}

impl ZoneBucket {
    pub(crate) fn parse(name: &str) -> Option<Self> {
        match name {
            "week" => Some(Self::Week),
            "month" => Some(Self::Month),
            _ => None,
        }
    }

    /// The first day of the bucket holding `day`.
    fn start_of(self, day: chrono::NaiveDate) -> chrono::NaiveDate {
        use chrono::Datelike;
        match self {
            Self::Week => day - chrono::Duration::days(day.weekday().num_days_from_monday() as i64),
            Self::Month => day.with_day(1).unwrap_or(day),
        }
    }

    fn next(self, start: chrono::NaiveDate) -> chrono::NaiveDate {
        use chrono::Datelike;
        match self {
            Self::Week => start + chrono::Duration::days(7),
            Self::Month => {
                let (year, month) = (start.year(), start.month());
                let (year, month) = if month == 12 {
                    (year + 1, 1)
                } else {
                    (year, month + 1)
                };
                chrono::NaiveDate::from_ymd_opt(year, month, 1).unwrap_or(start)
            }
        }
    }
}

/// The most buckets one series answers.
pub(crate) const MAX_ZONE_BUCKETS: usize = 1000;

/// [`zone_distribution`] for each week or month of `start_ts..=end_ts`, the
/// same columns grouped by the bucket holding the activity's day. Every
/// bucket from the one holding `start_ts` to the one holding `end_ts` is
/// answered, an empty one as zeros, its start the bucket's first day at
/// midnight in the same wall-clock timebase. An unknown zone type has no
/// buckets, and a window of more than [`MAX_ZONE_BUCKETS`] is an error.
pub(crate) fn zone_series(
    conn: &Connection,
    sport_type: &str,
    zone_type: &str,
    start_ts: i64,
    end_ts: i64,
    bucket: ZoneBucket,
) -> Result<crate::FfiZoneSeries, String> {
    let prefix = match zone_type {
        "power" => "power_z",
        "hr" => "hr_z",
        _ => {
            return Ok(crate::FfiZoneSeries {
                names: Vec::new(),
                buckets: Vec::new(),
            });
        }
    };
    let day_of = |ts: i64| {
        chrono::DateTime::from_timestamp(ts, 0)
            .map(|stamp| stamp.date_naive())
            .ok_or_else(|| "bad params: a window edge is out of range".to_string())
    };
    let first = bucket.start_of(day_of(start_ts)?);
    let last = bucket.start_of(day_of(end_ts)?);
    let mut starts = Vec::new();
    let mut cursor = first;
    while cursor <= last {
        if starts.len() == MAX_ZONE_BUCKETS {
            return Err(format!("bad params: more than {MAX_ZONE_BUCKETS} buckets"));
        }
        starts.push(cursor);
        cursor = bucket.next(cursor);
    }

    let columns = crate::persistence::fitness::ZONE_COLUMNS;
    let family = crate::sport::sql_list(&crate::sport::family_of(sport_type));
    let sums = (1..=columns)
        .map(|zone| format!("COALESCE(SUM({prefix}{zone}), 0)"))
        .collect::<Vec<_>>()
        .join(", ");
    let key = match bucket {
        ZoneBucket::Week => "date(date, 'unixepoch', 'weekday 0', '-6 days')",
        ZoneBucket::Month => "date(date, 'unixepoch', 'start of month')",
    };
    let query = format!(
        "SELECT {key}, {sums}
         FROM activity_metrics
         WHERE sport_type IN ({family}) AND date BETWEEN ?1 AND ?2
         GROUP BY 1"
    );
    let mut seconds_by_day: std::collections::HashMap<String, Vec<f64>> =
        std::collections::HashMap::new();
    let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![start_ts, end_ts], |row| {
            let day: String = row.get(0)?;
            let seconds = (1..=columns)
                .map(|zone| row.get(zone))
                .collect::<SqlResult<Vec<f64>>>()?;
            Ok((day, seconds))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (day, seconds) = row.map_err(|e| e.to_string())?;
        seconds_by_day.insert(day, seconds);
    }

    let settings = crate::persistence::fitness::sport_settings_from(conn);
    let buckets = starts
        .into_iter()
        .map(|day| {
            let seconds = seconds_by_day
                .remove(&day.format("%Y-%m-%d").to_string())
                .unwrap_or_else(|| vec![0.0; columns]);
            crate::FfiZoneBucket {
                start_ts: first_ts(day) as f64,
                shares: crate::persistence::fitness::whole_shares(&seconds),
                seconds,
            }
        })
        .collect();
    Ok(crate::FfiZoneSeries {
        names: zone_names(settings.as_deref(), sport_type, zone_type),
        buckets,
    })
}

fn first_ts(day: chrono::NaiveDate) -> i64 {
    day.and_hms_opt(0, 0, 0)
        .map_or(0, |at| at.and_utc().timestamp())
}

/// The athlete's own zone names for a sport, from the cached sport
/// settings body, at most one per stored zone column. Empty when the settings are missing, do not cover the
/// sport, or carry no names for that zone type.
pub(crate) fn zone_names(
    sport_settings: Option<&str>,
    sport_type: &str,
    zone_type: &str,
) -> Vec<String> {
    let settings =
        crate::persistence::fitness::sport_settings::SportSettings::parse(sport_settings);
    let Some(entry) = settings.family_entry_for(sport_type) else {
        return Vec::new();
    };
    let mut names = match zone_type {
        "power" => entry.power_zone_names.clone(),
        "hr" => entry.hr_zone_names.clone(),
        _ => return Vec::new(),
    };
    names.truncate(crate::persistence::fitness::ZONE_COLUMNS);
    names
}

/// [`zone_distribution`] with the athlete's zone names beside it.
pub(crate) fn zone_distribution_named(
    conn: &Connection,
    sport_type: &str,
    zone_type: &str,
    start_ts: i64,
    end_ts: i64,
) -> crate::FfiZoneDistribution {
    let settings = crate::persistence::fitness::sport_settings_from(conn);
    let seconds = zone_distribution(conn, sport_type, zone_type, start_ts, end_ts);
    crate::FfiZoneDistribution {
        shares: crate::persistence::fitness::whole_shares(&seconds),
        seconds,
        names: zone_names(settings.as_deref(), sport_type, zone_type),
    }
}

/// Distinct sport types, the one with the most activities first and a tie
/// by name, or the error the read failed with. Read from the stored count
/// of each sport, so it steps once per sport and not once per activity.
pub(crate) fn try_available_sport_types(conn: &Connection) -> SqlResult<Vec<String>> {
    let mut stmt =
        conn.prepare("SELECT sport_type FROM sport_activity_counts ORDER BY n DESC, sport_type")?;
    let rows = stmt.query_map([], |row| row.get(0))?;
    rows.collect()
}

/// Heatmap days within a `YYYY-MM-DD` window, oldest first, or the error
/// the read failed with. A row that will not read is skipped.
pub(crate) fn activity_heatmap(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> SqlResult<Vec<crate::FfiHeatmapDay>> {
    let mut stmt = conn.prepare(
        "SELECT date, intensity, max_duration, activity_count, total_duration
         FROM activity_heatmap
         WHERE date BETWEEN ?1 AND ?2
         ORDER BY date",
    )?;

    let rows = stmt.query_map(params![start_date, end_date], |row| {
        Ok(crate::FfiHeatmapDay {
            date: row.get(0)?,
            intensity: row.get::<_, u8>(1)?,
            max_duration: row.get(2)?,
            activity_count: row.get::<_, u32>(3)?,
            total_duration: row.get(4)?,
        })
    })?;
    Ok(rows.flatten().collect())
}
