//! The span the feed's filter bars draw across.

use crate::persistence::feed_match::climb_sql;
use rusqlite::Connection;

/// The span the feed's filter bars draw across, from one pass over the
/// metrics. The dates take every stored activity. Each distance and time
/// bound takes only its positive values, so a session with no distance
/// does not pull the shortest to zero. Every field is `None` on an empty
/// library, and on a library with no positive distance or time.
///
/// With sport families chosen, the distance and time bounds take only the
/// activities in those families, so a bar drawn for Run stops at the longest
/// run, and so do the figures. The dates and facets always span the whole
/// library, and an empty `families` takes every sport.
pub fn feed_filter_bounds(
    conn: &Connection,
    families: &[crate::FfiSportFamily],
) -> rusqlite::Result<crate::FfiFeedFilterBounds> {
    let mut bounds = conn.query_row(
        "SELECT MIN(date), MAX(date) FROM activity_metrics",
        [],
        |row| {
            Ok(crate::FfiFeedFilterBounds {
                oldest_ts: row.get(0)?,
                newest_ts: row.get(1)?,
                ..Default::default()
            })
        },
    )?;
    let mut sized = conn.prepare(
        "SELECT sport_type,
                MIN(CASE WHEN distance > 0 THEN distance END),
                MAX(CASE WHEN distance > 0 THEN distance END),
                MIN(CASE WHEN moving_time > 0 THEN moving_time END),
                MAX(CASE WHEN moving_time > 0 THEN moving_time END)
         FROM activity_metrics GROUP BY sport_type",
    )?;
    let mut rows = sized.query([])?;
    let narrow =
        |held: Option<f64>, next: Option<f64>, pick: fn(f64, f64) -> f64| match (held, next) {
            (Some(a), Some(b)) => Some(pick(a, b)),
            (a, b) => a.or(b),
        };
    while let Some(row) = rows.next()? {
        let sport: String = row.get(0)?;
        if !families.is_empty() && !families.contains(&crate::FfiSportFamily::of(&sport)) {
            continue;
        }
        bounds.min_distance = narrow(bounds.min_distance, row.get(1)?, f64::min);
        bounds.max_distance = narrow(bounds.max_distance, row.get(2)?, f64::max);
        bounds.min_moving_time = narrow(bounds.min_moving_time, row.get(3)?, f64::min);
        bounds.max_moving_time = narrow(bounds.max_moving_time, row.get(4)?, f64::max);
    }
    let value = |figure: crate::FfiFeedFigure| match figure {
        crate::FfiFeedFigure::Climb => climb_sql("raw"),
        crate::FfiFeedFigure::ClimbPerKm => format!(
            "(CASE WHEN CAST(json_extract(raw, '$.distance') AS REAL) >= 1000
                   THEN {climb} / (CAST(json_extract(raw, '$.distance') AS REAL) / 1000.0) END)",
            climb = climb_sql("raw")
        ),
        _ => {
            let keys: Vec<String> = figure
                .body_keys()
                .iter()
                .map(|key| format!("json_extract(raw, '$.{key}')"))
                .collect();
            match keys.as_slice() {
                [only] => format!("CAST({only} AS REAL)"),
                _ => format!("CAST(COALESCE({}) AS REAL)", keys.join(", ")),
            }
        }
    };
    let in_families = if families.is_empty() {
        String::new()
    } else {
        let sports: Vec<String> = conn
            .prepare("SELECT DISTINCT COALESCE(json_extract(raw, '$.type'), '') FROM activity_bodies WHERE json_valid(raw)")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .filter(|sport| families.contains(&crate::FfiSportFamily::of(sport)))
            .map(|sport| format!("'{}'", sport.replace('\'', "''")))
            .collect();
        if sports.is_empty() {
            " AND 0".to_owned()
        } else {
            format!(
                " AND COALESCE(json_extract(raw, '$.type'), '') IN ({})",
                sports.join(", ")
            )
        }
    };
    let extremes: Vec<String> = crate::FfiFeedFigure::ALL
        .iter()
        .map(|figure| format!("MIN({v}), MAX({v})", v = value(*figure)))
        .collect();
    let held = conn.query_row(
        &format!(
            "SELECT {} FROM activity_bodies WHERE json_valid(raw){in_families}",
            extremes.join(", ")
        ),
        [],
        |row| {
            let mut held = Vec::new();
            for (at, figure) in crate::FfiFeedFigure::ALL.iter().enumerate() {
                let min: Option<f64> = row.get(at * 2)?;
                let max: Option<f64> = row.get(at * 2 + 1)?;
                if let (Some(min), Some(max)) = (min, max) {
                    held.push(crate::FfiFeedFigureBounds {
                        figure: *figure,
                        min,
                        max,
                    });
                }
            }
            Ok(held)
        },
    )?;
    bounds.figures = held;
    let facets = |key: &str| -> rusqlite::Result<Vec<crate::FfiFeedFacet>> {
        conn.prepare(&format!(
            "SELECT json_extract(raw, '$.{key}') AS v, COUNT(*) FROM activity_bodies
             WHERE json_valid(raw) AND typeof(v) = 'text' AND v <> ''
             GROUP BY v ORDER BY COUNT(*) DESC, v"
        ))?
        .query_map([], |row| {
            Ok(crate::FfiFeedFacet {
                value: row.get(0)?,
                count: row.get(1)?,
            })
        })?
        .collect()
    };
    bounds.sports = facets("type")?;
    bounds.devices = facets("device_name")?;
    bounds.labels = crate::persistence::activity_labels::library_labels(conn)?
        .into_iter()
        .map(|held| crate::FfiFeedFacet {
            value: held.label,
            count: held.activity_count,
        })
        .collect();
    Ok(bounds)
}
