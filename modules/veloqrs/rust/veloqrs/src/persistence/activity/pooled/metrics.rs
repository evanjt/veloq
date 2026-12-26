//! Activity metrics read off a pooled connection: by id, the latest, the rides
//! still missing a time stream, and the typical training load.

use super::*;

/// The columns [`metrics_from_row`] reads, in its order.
pub(super) const METRICS_COLUMNS: &str = "activity_id, name, date, distance, moving_time, elapsed_time, \
    elevation_gain, avg_hr, avg_power, sport_type, training_load, ftp";

/// One `activity_metrics` row, in the shape the engine's own tier holds.
pub(super) fn metrics_from_row(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<crate::ActivityMetrics> {
    Ok(crate::ActivityMetrics {
        activity_id: row.get(0)?,
        name: row.get(1)?,
        date: row.get(2)?,
        distance: row.get(3)?,
        moving_time: row.get(4)?,
        elapsed_time: row.get(5)?,
        elevation_gain: row.get(6)?,
        avg_hr: row.get::<_, Option<i32>>(7)?.map(|v| v as u16),
        avg_power: row.get::<_, Option<i32>>(8)?.map(|v| v as u16),
        sport_type: row.get(9)?,
        training_load: row.get(10)?,
        ftp: row.get::<_, Option<i32>>(11)?.map(|v| v as u16),
        power_zone_times: None,
        hr_zone_times: None,
    })
}

/// The metrics rows of `ids`, keyed by activity id. An id with no row is absent.
///
/// One statement per chunk of ids, so a read over a route's attempts issues the
/// same statements whatever the number of attempts.
pub(crate) fn metrics_for_ids(
    conn: &Connection,
    ids: &[String],
) -> HashMap<String, crate::ActivityMetrics> {
    pub(super) const CHUNK: usize = 500;

    let mut rows = HashMap::with_capacity(ids.len());
    for chunk in ids.chunks(CHUNK) {
        let placeholders = crate::persistence::sql::question_marks(chunk.len());
        let sql = format!(
            "SELECT {METRICS_COLUMNS} FROM activity_metrics WHERE activity_id IN ({placeholders})"
        );
        let Ok(mut stmt) = conn.prepare(&sql) else {
            continue;
        };
        let params_vec: Vec<&dyn rusqlite::ToSql> =
            chunk.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
        let Ok(found) = stmt.query_map(params_vec.as_slice(), metrics_from_row) else {
            continue;
        };
        rows.extend(found.flatten().map(|m| (m.activity_id.clone(), m)));
    }
    rows
}

/// One activity's metrics row.
pub(crate) fn metrics_of(conn: &Connection, activity_id: &str) -> Option<crate::ActivityMetrics> {
    metrics_for_ids(conn, &[activity_id.to_string()]).remove(activity_id)
}

/// The metrics rows of these activities, read in chunked `IN` statements.
/// An activity with no row is simply absent from the map.
pub(crate) fn metrics_of_many(
    conn: &Connection,
    activity_ids: &[&str],
) -> std::collections::HashMap<String, crate::ActivityMetrics> {
    // Under SQLite's default limit of 999 bound parameters.
    pub(super) const CHUNK: usize = 500;
    let mut found = std::collections::HashMap::with_capacity(activity_ids.len());
    for chunk in activity_ids.chunks(CHUNK) {
        let marks = crate::persistence::sql::question_marks(chunk.len());
        let sql = format!(
            "SELECT activity_id, name, date, distance, moving_time, elapsed_time,
                    elevation_gain, avg_hr, avg_power, sport_type,
                    training_load, ftp
             FROM activity_metrics WHERE activity_id IN ({marks})"
        );
        let read = conn.prepare(&sql).and_then(|mut stmt| {
            stmt.query_map(rusqlite::params_from_iter(chunk.iter()), metrics_from_row)?
                .collect::<rusqlite::Result<Vec<_>>>()
        });
        match read {
            Ok(rows) => {
                for metrics in rows {
                    found.insert(metrics.activity_id.clone(), metrics);
                }
            }
            Err(e) => log::warn!("[metrics_of_many] query failed: {e}"),
        }
    }
    found
}

/// Which of these activities has no usable stored time stream.
///
/// The stored row and the length rule answer alone: the time-stream LRU is
/// not consulted, because it holds any stored stream whatever its length.
/// A stream whose `point_count` disagrees with its track's is not in the
/// track's index space and no lap time can be read off it. A zero-count row
/// is exempt, since it records that upstream has no `time` for the activity.
/// The engine's own method is this function over its connection.
pub(crate) fn activities_missing_time_streams(
    conn: &Connection,
    activity_ids: &[String],
) -> Vec<String> {
    if activity_ids.is_empty() {
        return Vec::new();
    }
    let placeholders = crate::persistence::sql::question_marks(activity_ids.len());
    let query = format!(
        "SELECT ts.activity_id FROM time_streams ts
         LEFT JOIN gps_tracks g ON g.activity_id = ts.activity_id
         WHERE ts.activity_id IN ({})
           AND (ts.point_count = 0
                OR g.activity_id IS NULL
                OR g.point_count = ts.point_count)",
        placeholders
    );
    let mut stmt = match conn.prepare(&query) {
        Ok(s) => s,
        // Offering every id again is the safe failure: a refetch is
        // wasted work, a missed one is a blank lap chart.
        Err(_) => return activity_ids.to_vec(),
    };
    let bound: Vec<&dyn rusqlite::ToSql> = activity_ids
        .iter()
        .map(|s| s as &dyn rusqlite::ToSql)
        .collect();
    let stored: std::collections::HashSet<String> = stmt
        .query_map(bound.as_slice(), |row| row.get::<_, String>(0))
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    activity_ids
        .iter()
        .filter(|id| !stored.contains(*id))
        .cloned()
        .collect()
}

/// The time streams a screen can wait for: the missing ones that a fetch
/// upstream can fill. A ride no connected intervals.icu holder names is never
/// asked for, so its stream never lands and a wait on it would end only at its
/// deadline. One upstream links later is owed again on the next read.
pub(crate) fn time_streams_owed_upstream(
    conn: &Connection,
    activity_ids: &[String],
) -> Vec<String> {
    let mut owed = activities_missing_time_streams(conn, activity_ids);
    owed.retain(|id| crate::persistence::ride_sources::named_upstream(conn, id).is_some());
    owed
}

/// The newest activity by date, with the fields the widget snapshot draws.
///
/// Every metrics row counts, whether or not an activity row exists for it,
/// and a tie on date goes to the lowest activity id.
pub(crate) fn latest_metrics(conn: &Connection) -> Option<crate::ActivityMetrics> {
    conn.query_row(
        "SELECT activity_id, name, date, distance, moving_time, elapsed_time,
                elevation_gain, avg_hr, avg_power, sport_type,
                training_load, ftp
         FROM activity_metrics ORDER BY date DESC, activity_id ASC LIMIT 1",
        [],
        metrics_from_row,
    )
    .optional()
    .unwrap_or_else(|e| {
        log::warn!("[widget] latest metrics: {e:?}");
        None
    })
}

/// The load an activity of `sport_type` usually carries: the median
/// recorded load among the sport family's activities in the `days` up to
/// `date`, the activity `except_id` left out. An activity with no recorded
/// load, which is stored as none or zero, is not a measured zero and is not
/// counted. None when nothing in the window has one.
pub(crate) fn typical_training_load(
    conn: &Connection,
    sport_type: &str,
    except_id: &str,
    date: i64,
    days: i64,
) -> Option<f64> {
    let sports = crate::sport::family_of(sport_type);
    let marks = crate::persistence::sql::question_marks(sports.len());
    let query = format!(
        "SELECT training_load FROM activity_metrics
         WHERE sport_type IN ({marks}) AND date >= ? AND date <= ?
           AND activity_id != ? AND training_load > 0
         ORDER BY training_load"
    );
    let from = date - days * 86_400;
    let mut params: Vec<&dyn rusqlite::ToSql> =
        sports.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
    params.extend([&from as &dyn rusqlite::ToSql, &date, &except_id]);
    let mut stmt = conn
        .prepare_cached(&query)
        .map_err(|e| log::warn!("[widget] typical load: {e:?}"))
        .ok()?;
    let loads: Vec<f64> = stmt
        .query_map(params.as_slice(), |row| row.get::<_, f64>(0))
        .map(|rows| rows.flatten().filter(|load| load.is_finite()).collect())
        .unwrap_or_default();
    let middle = loads.len() / 2;
    match loads.len() {
        0 => None,
        n if n % 2 == 1 => Some(loads[middle]),
        _ => Some((loads[middle - 1] + loads[middle]) / 2.0),
    }
}
