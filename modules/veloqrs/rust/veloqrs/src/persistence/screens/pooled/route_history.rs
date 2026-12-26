//! A route's history as its page and its detail read show it.
//!
//! The rows are read as stored: this computes no geometry and decides nothing
//! the writer in `route_changes` did not record.

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension};
use serde_json::Value;

use crate::persistence::route_changes::{KIND_BASELINE, KIND_MERGED, RETIREMENTS};

/// How many changes the route's history lists by name: every row but the
/// quiet ones and the baseline, which stands as the recorded-since date.
pub(crate) fn route_history_count(conn: &Connection, route_id: &str) -> u32 {
    conn.prepare_cached(
        "SELECT COUNT(*) FROM route_history
         WHERE route_id = ?1 AND quiet = 0 AND kind <> ?2",
    )
    .and_then(|mut stmt| stmt.query_row([route_id, KIND_BASELINE], |row| row.get(0)))
    .unwrap_or(0)
}

/// When the route's history began, for a route that stood before the record
/// did: its baseline row's time.
pub(crate) fn route_recorded_since(conn: &Connection, route_id: &str) -> Option<String> {
    conn.prepare_cached("SELECT MIN(at) FROM route_history WHERE route_id = ?1 AND kind = ?2")
        .and_then(|mut stmt| stmt.query_row([route_id, KIND_BASELINE], |row| row.get(0)))
        .ok()
        .flatten()
}

fn is_live(conn: &Connection, route_id: &str) -> bool {
    conn.prepare_cached("SELECT 1 FROM route_groups WHERE id = ?1")
        .and_then(|mut stmt| stmt.exists([route_id]))
        .unwrap_or(false)
}

/// The route's newest row: its kind, time and stored details.
fn newest_row(conn: &Connection, route_id: &str) -> Option<(String, String, Option<String>)> {
    conn.prepare_cached(
        "SELECT kind, at, details FROM route_history WHERE route_id = ?1
         ORDER BY at DESC, id DESC LIMIT 1",
    )
    .and_then(|mut stmt| {
        stmt.query_row([route_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .optional()
    })
    .ok()
    .flatten()
}

fn parse(details: Option<&str>) -> Value {
    details
        .and_then(|text| serde_json::from_str(text).ok())
        .unwrap_or(Value::Null)
}

/// The route a merge row says the route went into.
fn merged_into(details: &Value) -> Option<String> {
    details
        .get("routes")?
        .as_array()?
        .first()?
        .as_str()
        .map(str::to_string)
}

/// How `route_id` left, when it names no route and its newest row is a
/// departure. A merge names the live end of its chain: a survivor that later
/// merged on hands over to its own, and a chain that loops or ends in a
/// dissolve names none.
pub(crate) fn route_retirement(
    conn: &Connection,
    route_id: &str,
) -> Option<crate::FfiRouteRetirement> {
    if is_live(conn, route_id) {
        return None;
    }
    let (kind, at, details) = newest_row(conn, route_id)?;
    if !RETIREMENTS.contains(&kind.as_str()) {
        return None;
    }
    let mut seen = HashSet::from([route_id.to_string()]);
    let mut next = (kind == KIND_MERGED)
        .then(|| merged_into(&parse(details.as_deref())))
        .flatten();
    let into = loop {
        let Some(id) = next else { break None };
        if is_live(conn, &id) {
            break Some(id);
        }
        if !seen.insert(id.clone()) {
            break None;
        }
        next = newest_row(conn, &id)
            .filter(|(kind, _, _)| kind == KIND_MERGED)
            .and_then(|(_, _, details)| merged_into(&parse(details.as_deref())));
    };
    let into_name = into
        .as_deref()
        .and_then(|id| crate::persistence::routes::pooled::route_names_for(conn, &[id]).remove(id));
    Some(crate::FfiRouteRetirement {
        kind,
        at,
        into,
        into_name,
    })
}

/// One stored row as the page reads it.
struct Row {
    id: i64,
    at: String,
    kind: String,
    quiet: bool,
    details: Value,
}

fn ids_at(details: &Value, key: &str) -> Vec<String> {
    details
        .get(key)
        .and_then(Value::as_array)
        .map(|ids| {
            ids.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn pair<'a>(details: &'a Value, key: &str, side: &str) -> Option<&'a Value> {
    details.get(key)?.get(side).filter(|value| !value.is_null())
}

fn count_at(details: &Value, side: &str) -> Option<u32> {
    pair(details, "count", side)?
        .as_u64()
        .map(|n| n.min(u64::from(u32::MAX)) as u32)
}

fn text_at(details: &Value, key: &str, side: &str) -> Option<String> {
    pair(details, key, side)?.as_str().map(str::to_string)
}

/// The lines as the page shows them, each told row with the activities and
/// routes it names resolved.
fn events_of(conn: &Connection, lines: Vec<(Row, u32)>) -> Vec<crate::FfiRouteHistoryEvent> {
    let mut activity_ids: Vec<String> = Vec::new();
    for (row, folded) in &lines {
        if *folded == 0 {
            activity_ids.extend(ids_at(&row.details, "activities_in"));
            activity_ids.extend(ids_at(&row.details, "activities_out"));
            activity_ids.extend(text_at(&row.details, "reference", "after"));
        }
    }
    activity_ids.sort();
    activity_ids.dedup();
    let names: HashMap<String, String> =
        crate::persistence::activities::pooled::metrics_for_ids(conn, &activity_ids)
            .into_iter()
            .map(|(id, metrics)| (id, metrics.name))
            .collect();
    let named = |id: String| crate::FfiRouteHistoryActivity {
        name: names.get(&id).cloned(),
        id,
    };

    lines
        .into_iter()
        .map(|(row, folded)| {
            if folded > 0 {
                return crate::FfiRouteHistoryEvent {
                    id: row.id as f64,
                    at: row.at,
                    kind: row.kind,
                    quiet_count: folded,
                    count_before: None,
                    count_after: None,
                    activities_in: Vec::new(),
                    activities_out: Vec::new(),
                    routes: Vec::new(),
                    reference_after: None,
                    length_before: None,
                    length_after: None,
                    name_before: None,
                    name_after: None,
                };
            }
            let d = &row.details;
            let stored_names = d.get("names");
            let route_ids = ids_at(d, "routes");
            let live_names = crate::persistence::routes::pooled::route_names_for(
                conn,
                &route_ids.iter().map(String::as_str).collect::<Vec<_>>(),
            );
            let routes = route_ids
                .into_iter()
                .map(|id| crate::FfiRouteLink {
                    name: stored_names
                        .and_then(|names| names.get(&id))
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .or_else(|| live_names.get(&id).cloned()),
                    available: is_live(conn, &id),
                    id,
                })
                .collect();
            crate::FfiRouteHistoryEvent {
                id: row.id as f64,
                quiet_count: 0,
                count_before: count_at(d, "before"),
                count_after: count_at(d, "after"),
                activities_in: ids_at(d, "activities_in").into_iter().map(named).collect(),
                activities_out: ids_at(d, "activities_out").into_iter().map(named).collect(),
                routes,
                reference_after: text_at(d, "reference", "after").map(named),
                length_before: pair(d, "length", "before").and_then(Value::as_f64),
                length_after: pair(d, "length", "after").and_then(Value::as_f64),
                name_before: text_at(d, "name", "before"),
                name_after: text_at(d, "name", "after"),
                at: row.at,
                kind: row.kind,
            }
        })
        .collect()
}

/// A page of the route's history, newest first, of at most `limit` lines,
/// read from the rows before the row `before` names. A run of quiet rows is
/// one line, and the baseline is left to [`route_recorded_since`]. Rows of one
/// time are taken in id order, so a page boundary between them drops and
/// repeats nothing.
pub fn route_history(
    conn: &Connection,
    route_id: &str,
    before: Option<f64>,
    limit: u32,
) -> crate::FfiRouteHistoryPage {
    let limit = limit.max(1) as usize;
    let before = before.map(crate::ffi_types::int_from_wire);
    let mut lines: Vec<(Row, u32)> = Vec::new();
    let mut more = false;
    let read = conn
        .prepare_cached(
            "SELECT h.id, h.at, h.kind, h.quiet, h.details FROM route_history h
             WHERE h.route_id = ?1 AND h.kind <> ?2
               AND (?3 IS NULL OR (h.at, h.id) <
                    (SELECT c.at, c.id FROM route_history c WHERE c.id = ?3))
             ORDER BY h.at DESC, h.id DESC",
        )
        .and_then(|mut stmt| {
            let mut rows = stmt.query(rusqlite::params![route_id, KIND_BASELINE, before])?;
            while let Some(row) = rows.next()? {
                let row = Row {
                    id: row.get(0)?,
                    at: row.get(1)?,
                    kind: row.get(2)?,
                    quiet: row.get(3)?,
                    details: parse(row.get::<_, Option<String>>(4)?.as_deref()),
                };
                if row.quiet
                    && let Some((last, folded)) = lines.last_mut()
                    && *folded > 0
                {
                    last.id = row.id;
                    *folded += 1;
                    continue;
                }
                if lines.len() == limit {
                    more = true;
                    break;
                }
                let folded = u32::from(row.quiet);
                lines.push((row, folded));
            }
            Ok(())
        });
    if let Err(error) = read {
        log::warn!("[routes] history of {route_id}: {error:?}");
    }

    let next_before = more
        .then(|| lines.last().map(|(row, _)| row.id as f64))
        .flatten();
    let events = events_of(conn, lines);
    crate::FfiRouteHistoryPage {
        events,
        next_before,
    }
}

/// Every told change in any route's history that names `activity_id`, newest
/// first: a route it joined, left, or drew the line of. The rows are found
/// through `route_history_activity`, so the cost follows the activity and not
/// the history, and a route that has since merged away keeps its rows.
pub(crate) fn route_changes_naming_activity(
    conn: &Connection,
    activity_id: &str,
) -> Vec<crate::FfiActivityRouteChange> {
    let mut lines: Vec<(String, Row)> = Vec::new();
    let read = conn
        .prepare_cached(
            "SELECT h.id, h.route_id, h.at, h.kind, h.details FROM route_history h
             WHERE h.id IN (SELECT history_id FROM route_history_activity WHERE activity_id = ?1)
               AND h.quiet = 0 AND h.kind <> ?2
             ORDER BY h.at DESC, h.id DESC",
        )
        .and_then(|mut stmt| {
            let mut rows = stmt.query(rusqlite::params![activity_id, KIND_BASELINE])?;
            while let Some(row) = rows.next()? {
                lines.push((
                    row.get(1)?,
                    Row {
                        id: row.get(0)?,
                        at: row.get(2)?,
                        kind: row.get(3)?,
                        quiet: false,
                        details: parse(row.get::<_, Option<String>>(4)?.as_deref()),
                    },
                ));
            }
            Ok(())
        });
    if let Err(error) = read {
        log::warn!("[routes] route changes of {activity_id}: {error:?}");
    }
    let route_ids: Vec<&str> = lines.iter().map(|(id, _)| id.as_str()).collect();
    let live_names = crate::persistence::routes::pooled::route_names_for(conn, &route_ids);
    let reference_ids: Vec<String> = lines
        .iter()
        .filter_map(|(_, row)| text_at(&row.details, "reference", "before"))
        .collect();
    let reference_names: HashMap<String, String> =
        crate::persistence::activities::pooled::metrics_for_ids(conn, &reference_ids)
            .into_iter()
            .map(|(id, metrics)| (id, metrics.name))
            .collect();
    let facts: Vec<_> = lines
        .iter()
        .map(|(route_id, row)| {
            let relation = if ids_at(&row.details, "activities_in")
                .iter()
                .any(|id| id == activity_id)
            {
                "joined"
            } else if ids_at(&row.details, "activities_out")
                .iter()
                .any(|id| id == activity_id)
            {
                "left"
            } else {
                "reference"
            };
            let stored_name = text_at(&row.details, "name", "after")
                .or_else(|| text_at(&row.details, "name", "before"));
            let reference_before = text_at(&row.details, "reference", "before").map(|id| {
                crate::FfiRouteHistoryActivity {
                    name: reference_names.get(&id).cloned(),
                    id,
                }
            });
            let match_percentage = conn
                .prepare_cached(
                    "SELECT match_percentage FROM activity_matches
                     WHERE route_id = ?1 AND activity_id = ?2",
                )
                .and_then(|mut stmt| {
                    stmt.query_row([route_id.as_str(), activity_id], |r| {
                        r.get::<_, Option<f64>>(0)
                    })
                })
                .ok()
                .flatten();
            let retirement = route_retirement(conn, route_id);
            (
                route_id.clone(),
                live_names.get(route_id).cloned().or(stored_name),
                relation.to_string(),
                match_percentage,
                reference_before,
                retirement,
            )
        })
        .collect();
    let events = events_of(conn, lines.into_iter().map(|(_, row)| (row, 0)).collect());
    facts
        .into_iter()
        .zip(events)
        .map(
            |(
                (route_id, route_name, relation, match_percentage, reference_before, retirement),
                event,
            )| {
                let survivor = retirement.and_then(|gone| {
                    gone.into.map(|id| crate::FfiRouteLink {
                        name: gone.into_name,
                        available: true,
                        id,
                    })
                });
                crate::FfiActivityRouteChange {
                    available: is_live(conn, &route_id),
                    route_id,
                    route_name,
                    survivor,
                    relation,
                    match_percentage,
                    reference_before,
                    event,
                }
            },
        )
        .collect()
}
