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

/// [`monthly_stats`] over the sport families chosen, every sport when none is.
pub(crate) fn monthly_stats_in(
    conn: &Connection,
    start_ts: i64,
    end_ts: i64,
    families: &[crate::FfiSportFamily],
) -> SqlResult<Vec<crate::FfiMonthlyStats>> {
    if families.is_empty() {
        return monthly_stats(conn, start_ts, end_ts);
    }
    let mut stmt = conn.prepare(
        "SELECT CAST(strftime('%Y', date, 'unixepoch') AS INTEGER),
                CAST(strftime('%m', date, 'unixepoch') AS INTEGER),
                sport_type, COUNT(*), COALESCE(SUM(moving_time), 0),
                COALESCE(SUM(distance), 0), COALESCE(SUM(training_load), 0),
                COALESCE(SUM(training_load IS NULL), 0)
         FROM activity_metrics
         WHERE date BETWEEN ?1 AND ?2
         GROUP BY 1, 2, 3
         ORDER BY 1, 2",
    )?;
    let mut months: Vec<crate::FfiMonthlyStats> = Vec::new();
    let rows = stmt.query_map(params![start_ts, end_ts], |row| {
        Ok((
            row.get::<_, i32>(0)?,
            row.get::<_, u32>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)? as u32,
            row.get::<_, f64>(4)?,
            row.get::<_, f64>(5)?,
            row.get::<_, f64>(6)?,
            row.get::<_, i64>(7)? as u32,
        ))
    })?;
    for row in rows {
        let (year, month, sport, count, duration, distance, tss, loadless) = row?;
        if !families.contains(&crate::FfiSportFamily::of(&sport)) {
            continue;
        }
        if months
            .last()
            .is_none_or(|last| (last.year, last.month) != (year, month))
        {
            months.push(crate::FfiMonthlyStats {
                year,
                month,
                stats: crate::FfiPeriodStats::default(),
            });
        }
        if let Some(last) = months.last_mut() {
            last.stats.count += count;
            last.stats.total_duration += duration;
            last.stats.total_distance += distance;
            last.stats.total_tss += tss;
            last.stats.loadless_count += loadless;
        }
    }
    Ok(months)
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

/// How a zone series groups days: single days, Monday weeks or calendar months.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ZoneBucket {
    Day,
    Week,
    Month,
}

impl ZoneBucket {
    pub(crate) fn parse(name: &str) -> Option<Self> {
        match name {
            "day" => Some(Self::Day),
            "week" => Some(Self::Week),
            "month" => Some(Self::Month),
            _ => None,
        }
    }

    /// The first day of the bucket holding `day`.
    fn start_of(self, day: chrono::NaiveDate) -> chrono::NaiveDate {
        use chrono::Datelike;
        match self {
            Self::Day => day,
            Self::Week => day - chrono::Duration::days(day.weekday().num_days_from_monday() as i64),
            Self::Month => day.with_day(1).unwrap_or(day),
        }
    }

    fn next(self, start: chrono::NaiveDate) -> chrono::NaiveDate {
        use chrono::Datelike;
        match self {
            Self::Day => start + chrono::Duration::days(1),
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
    let sports = crate::sport::family_of(sport_type);
    let settings = crate::persistence::fitness::sport_settings_from(conn);
    let names = zone_names(settings.as_deref(), sport_type, zone_type);
    let buckets = zone_buckets(conn, Some(&sports), zone_type, start_ts, end_ts, bucket)?;
    Ok(crate::FfiZoneSeries { names, buckets })
}

/// The buckets of a zone series over `sports`, or over every sport when none
/// is given, each activity counted in the zones it stored for its own sport.
pub(crate) fn zone_buckets(
    conn: &Connection,
    sports: Option<&[&str]>,
    zone_type: &str,
    start_ts: i64,
    end_ts: i64,
    bucket: ZoneBucket,
) -> Result<Vec<crate::FfiZoneBucket>, String> {
    let prefix = match zone_type {
        "power" => "power_z",
        "hr" => "hr_z",
        _ => return Ok(Vec::new()),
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
    let sport_clause = sports.map_or_else(
        || "1 = 1".to_string(),
        |sports| format!("sport_type IN ({})", crate::sport::sql_list(sports)),
    );
    let sums = (1..=columns)
        .map(|zone| format!("COALESCE(SUM({prefix}{zone}), 0)"))
        .collect::<Vec<_>>()
        .join(", ");
    let key = match bucket {
        ZoneBucket::Day => "date(date, 'unixepoch')",
        ZoneBucket::Week => "date(date, 'unixepoch', 'weekday 0', '-6 days')",
        ZoneBucket::Month => "date(date, 'unixepoch', 'start of month')",
    };
    let query = format!(
        "SELECT {key}, {sums}
         FROM activity_metrics
         WHERE {sport_clause} AND date BETWEEN ?1 AND ?2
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

    Ok(starts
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
        .collect())
}

/// The sports of the chosen families, none meaning every sport (`None`).
/// A family name is any sport in it, as `Ride` or `Run`, and a family the
/// engine groups wider than its own list is whole through [`crate::sport::FAMILIES`].
fn sports_of_families(families: &[String]) -> Option<Vec<&'static str>> {
    if families.is_empty() {
        return None;
    }
    let mut sports: Vec<&'static str> = Vec::new();
    for (name, members) in crate::sport::FAMILIES {
        if families.iter().any(|f| f == name) {
            sports.extend(members.iter().copied());
        }
    }
    Some(sports)
}

/// Zone time over the chosen sport families for `start_ts..=end_ts`, none
/// chosen meaning every sport, with `bucket` ("day" or "week", anything else
/// none) answering the same time per bucket. The names are the athlete's
/// own when one family is chosen and a sport of it has settings.
pub(crate) fn family_zone_distribution(
    conn: &Connection,
    families: &[String],
    zone_type: &str,
    start_ts: i64,
    end_ts: i64,
    bucket: &str,
) -> Result<crate::FfiZoneDistribution, String> {
    let sports = sports_of_families(families);
    let sports_ref = sports.as_deref();
    let prefix = match zone_type {
        "power" => "power_z",
        "hr" => "hr_z",
        _ => {
            return Ok(crate::FfiZoneDistribution {
                seconds: Vec::new(),
                shares: Vec::new(),
                names: Vec::new(),
                series: Vec::new(),
            });
        }
    };
    let columns = crate::persistence::fitness::ZONE_COLUMNS;
    let sums = (1..=columns)
        .map(|zone| format!("COALESCE(SUM({prefix}{zone}), 0)"))
        .collect::<Vec<_>>()
        .join(", ");
    let sport_clause = sports_ref.map_or_else(
        || "1 = 1".to_string(),
        |sports| format!("sport_type IN ({})", crate::sport::sql_list(sports)),
    );
    let query = format!(
        "SELECT {sums} FROM activity_metrics
         WHERE {sport_clause} AND date BETWEEN ?1 AND ?2"
    );
    let seconds: Vec<f64> = conn
        .query_row(&query, params![start_ts, end_ts], |row| {
            (0..columns).map(|zone| row.get(zone)).collect()
        })
        .map_err(|e| e.to_string())?;
    let names = match (families, sports_ref) {
        ([_], Some(sports)) => {
            let settings = crate::persistence::fitness::sport_settings_from(conn);
            sports
                .first()
                .map(|sport| zone_names(settings.as_deref(), sport, zone_type))
                .unwrap_or_default()
        }
        _ => Vec::new(),
    };
    let series = match ZoneBucket::parse(bucket) {
        Some(bucket) if bucket != ZoneBucket::Month => {
            zone_buckets(conn, sports_ref, zone_type, start_ts, end_ts, bucket)?
        }
        _ => Vec::new(),
    };
    Ok(crate::FfiZoneDistribution {
        shares: crate::persistence::fitness::whole_shares(&seconds),
        seconds,
        names,
        series,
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
        series: Vec::new(),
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
