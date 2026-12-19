//! The calendar's day rows, rebuilt from the activity metrics.

use rusqlite::{Connection, Result as SqlResult, params};

/// The calendar's upper bounds of levels 1 to 3 on a day's total moving time,
/// in seconds: 45 minutes, 1.5 hours and 2.5 hours. A day past the last is
/// level 4, a day with no moving time level 0.
const HEATMAP_DAILY_TIME_BRACKETS: [i64; 3] = [2_700, 5_400, 9_000];

fn heatmap_insert(predicate: &str) -> String {
    let [light, medium, heavy] = HEATMAP_DAILY_TIME_BRACKETS;
    format!(
        "INSERT INTO activity_heatmap
             (date, intensity, max_duration, total_duration, activity_count)
         SELECT day, CASE
                    WHEN total > {heavy} THEN 4
                    WHEN total > {medium} THEN 3
                    WHEN total > {light} THEN 2
                    WHEN total > 0 THEN 1
                    ELSE 0 END,
                longest, total, n
         FROM (SELECT date(date, 'unixepoch') AS day, MAX(moving_time) AS longest,
                      SUM(moving_time) AS total, COUNT(*) AS n
               FROM activity_metrics {predicate} GROUP BY date(date, 'unixepoch'))"
    )
}

pub(in crate::persistence) fn recompute_heatmap_day(
    conn: &Connection,
    timestamp: i64,
) -> SqlResult<()> {
    let Some(date): Option<String> =
        conn.query_row("SELECT date(?1, 'unixepoch')", [timestamp], |row| {
            row.get(0)
        })?
    else {
        return Ok(());
    };
    conn.execute("DELETE FROM activity_heatmap WHERE date = ?", [&date])?;
    let start = timestamp.div_euclid(86_400) * 86_400;
    conn.execute(
        &heatmap_insert("WHERE date >= ?1 AND date < ?2"),
        params![start, start + 86_400],
    )?;
    Ok(())
}

pub(in crate::persistence) fn recompute_all_heatmap(conn: &Connection) -> SqlResult<()> {
    conn.execute("DELETE FROM activity_heatmap", [])?;
    conn.execute(&heatmap_insert(""), [])?;
    Ok(())
}
