//! The span the feed's filter bars draw across.

use crate::persistence::feed_match::climb_sql;
use rusqlite::Connection;
use rusqlite::types::ValueRef;
use std::collections::BTreeMap;

/// The first and last stored start, read from the metrics alone so the feed's
/// first page does not wait on the filter ranges.
pub fn feed_date_span(conn: &Connection) -> rusqlite::Result<crate::FfiFeedDateSpan> {
    conn.query_row(
        "SELECT MIN(date), MAX(date) FROM activity_metrics",
        [],
        |row| {
            Ok(crate::FfiFeedDateSpan {
                oldest_ts: row.get(0)?,
                newest_ts: row.get(1)?,
            })
        },
    )
}

/// The span the feed's filter bars draw across, from one pass over the
/// metrics and one over the bodies. The dates take every stored activity. Each distance and time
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
    let columns: Vec<String> = crate::FfiFeedFigure::ALL
        .iter()
        .map(|figure| value(*figure))
        .collect();
    let mut bodies = conn.prepare(&format!(
        "SELECT json_extract(raw, '$.type'), json_extract(raw, '$.device_name'), {}
         FROM activity_bodies WHERE json_valid(raw)",
        columns.join(", ")
    ))?;
    let mut rows = bodies.query([])?;
    let mut sports: BTreeMap<String, u32> = BTreeMap::new();
    let mut devices: BTreeMap<String, u32> = BTreeMap::new();
    let mut extremes: Vec<Option<(f64, f64)>> = vec![None; crate::FfiFeedFigure::ALL.len()];
    while let Some(row) = rows.next()? {
        let text = |at: usize| -> rusqlite::Result<Option<String>> {
            Ok(match row.get_ref(at)? {
                ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
                _ => None,
            })
        };
        let sport = text(0)?;
        if let Some(sport) = sport.as_deref().filter(|sport| !sport.is_empty()) {
            *sports.entry(sport.to_owned()).or_default() += 1;
        }
        if let Some(device) = text(1)?.filter(|device| !device.is_empty()) {
            *devices.entry(device).or_default() += 1;
        }
        let family = crate::FfiSportFamily::of(sport.as_deref().unwrap_or(""));
        if !families.is_empty() && !families.contains(&family) {
            continue;
        }
        for (at, held) in extremes.iter_mut().enumerate() {
            if let Some(mut next) = row.get::<_, Option<f64>>(at + 2)? {
                if crate::FfiFeedFigure::ALL[at] == crate::FfiFeedFigure::Cadence {
                    next = crate::sport::cadence_per_minute(sport.as_deref().unwrap_or(""), next);
                }
                *held = Some(match *held {
                    Some((min, max)) => (min.min(next), max.max(next)),
                    None => (next, next),
                });
            }
        }
    }
    bounds.figures = crate::FfiFeedFigure::ALL
        .iter()
        .zip(extremes)
        .filter_map(|(figure, held)| {
            held.map(|(min, max)| crate::FfiFeedFigureBounds {
                figure: *figure,
                min,
                max,
            })
        })
        .collect();
    let by_count = |held: BTreeMap<String, u32>| -> Vec<crate::FfiFeedFacet> {
        let mut facets: Vec<crate::FfiFeedFacet> = held
            .into_iter()
            .map(|(value, count)| crate::FfiFeedFacet { value, count })
            .collect();
        facets.sort_by_key(|facet| std::cmp::Reverse(facet.count));
        facets
    };
    bounds.sports = by_count(sports);
    bounds.devices = by_count(devices);
    bounds.labels = crate::persistence::activity_labels::library_labels(conn)?
        .into_iter()
        .map(|held| crate::FfiFeedFacet {
            value: held.label,
            count: held.activity_count,
        })
        .collect();
    Ok(bounds)
}
