//! Route highlights, comparisons and insights, read from committed rows.

use rusqlite::{Connection, params};

use super::trends::SECONDS_PER_DAY;

/// Route highlights for `activity_ids`, read from committed rows. Only the
/// groups holding a requested activity are loaded in full, and only their
/// members' efforts, so the cost is the requested route rather than the
/// library.
pub fn route_highlights(
    conn: &Connection,
    activity_ids: &[String],
) -> Vec<crate::FfiActivityRouteHighlight> {
    route_highlights_counted(conn, activity_ids)
        .into_iter()
        .map(|(highlight, _)| highlight)
        .collect()
}

/// [`route_highlights`] with the attempts each one's bucket counts.
pub fn route_highlights_counted(
    conn: &Connection,
    activity_ids: &[String],
) -> Vec<(crate::FfiActivityRouteHighlight, u32)> {
    use super::super::highlights::GroupView;
    use std::collections::{HashMap, HashSet};

    if activity_ids.is_empty() {
        log::debug!("route_highlights: groups=0 members=0 prs=0 trends=0");
        return Vec::new();
    }
    let requested: HashSet<&str> = activity_ids.iter().map(|s| s.as_str()).collect();

    let groups: Vec<(String, Vec<String>)> =
        group_membership_of(conn, &routes_matching(conn, activity_ids))
            .into_iter()
            .filter(|(_, members)| members.iter().any(|m| requested.contains(m.as_str())))
            .collect();
    if groups.is_empty() {
        log::debug!("route_highlights: groups=0 members=0 prs=0 trends=0");
        return Vec::new();
    }

    let views: Vec<GroupView<'_>> = groups
        .iter()
        .map(|(id, members)| GroupView {
            group_id: id.as_str(),
            activity_ids: members,
        })
        .collect();

    let group_ids: Vec<&str> = groups.iter().map(|(id, _)| id.as_str()).collect();
    let loaded = match_directions(conn, &group_ids);
    let mut directions: HashMap<&str, HashMap<&str, tracematch::Direction>> = HashMap::new();
    for (gid, members) in &groups {
        if let Some(by_activity) = loaded.get(gid.as_str()) {
            directions.insert(
                gid.as_str(),
                members
                    .iter()
                    .filter_map(|m| by_activity.get(m.as_str()).map(|dir| (m.as_str(), *dir)))
                    .collect(),
            );
        }
    }

    let member_ids: Vec<&str> = {
        let mut seen: HashSet<&str> = HashSet::new();
        groups
            .iter()
            .flat_map(|(_, members)| members.iter())
            .filter(|m| seen.insert(m.as_str()))
            .map(|m| m.as_str())
            .collect()
    };
    let efforts = member_efforts(conn, &member_ids);

    super::super::highlights::route_highlights(
        &views,
        &directions,
        &super::super::highlights::excluded_members(conn),
        &super::super::highlights::route_names(conn),
        |id| efforts.get(id).cloned(),
        activity_ids,
        &super::super::highlights::HighlightJudging {
            now: crate::clock::Clock::now().now_wall_seconds,
            trend_deadband: crate::notifications::preferences::Significance::on(conn)
                .faster_deadband(),
            outings: &crate::persistence::ride_identity::outings_among(
                conn,
                member_ids.iter().copied(),
            ),
        },
    )
}

/// What `activity_id` was judged against on the route `route_id`, read
/// from committed rows: the same bucket its route highlight is drawn from.
pub fn route_comparison(
    conn: &Connection,
    activity_id: &str,
    route_id: &str,
) -> Option<super::super::highlights::RouteComparison> {
    use std::collections::HashMap;

    let (group_id, members) = group_membership_of(conn, &[route_id.to_string()])
        .into_iter()
        .next()?;
    let loaded = match_directions(conn, &[group_id.as_str()]);
    let directions: HashMap<&str, tracematch::Direction> = loaded
        .get(&group_id)
        .map(|by_activity| {
            by_activity
                .iter()
                .map(|(id, direction)| (id.as_str(), *direction))
                .collect()
        })
        .unwrap_or_default();
    let excluded = super::super::highlights::excluded_members(conn);
    let member_ids: Vec<&str> = members.iter().map(String::as_str).collect();
    let efforts = member_efforts(conn, &member_ids);
    super::super::highlights::route_comparison(
        &super::super::highlights::GroupView {
            group_id: &group_id,
            activity_ids: &members,
        },
        Some(&directions),
        excluded.get(&group_id),
        activity_id,
        &|id| efforts.get(id).cloned(),
        &crate::persistence::ride_identity::outings_among(conn, member_ids.iter().copied()),
    )
}

/// The route buckets the insights panel names, read for the groups with an
/// attempt inside the larger of the two windows.
///
/// A record needs an attempt inside its window and a trend needs the
/// newest attempt inside the active one, so a route with neither holds
/// nothing to say and is never loaded. That keeps the read to the recent
/// routes rather than the library.
pub fn route_insights(
    conn: &Connection,
    p: &crate::FfiInsightsParams,
) -> Vec<crate::FfiRouteInsight> {
    use super::super::highlights::{GroupView, RouteInsightWindow};
    use std::collections::{HashMap, HashSet};

    let now = p.current_end as i64;
    let recent_since = now
        - i64::from(crate::persistence::insights::section_pr::RECENT_WINDOW_DAYS) * SECONDS_PER_DAY;
    let active_since = now - i64::from(p.active_window_days) * SECONDS_PER_DAY;
    let since = recent_since.min(active_since);

    let route_ids = recently_attempted_routes(conn, since);
    if route_ids.is_empty() {
        return Vec::new();
    }
    let groups = group_membership_of(conn, &route_ids);
    let (loaded, excluded) = route_matches(conn, &route_ids);
    let views: Vec<GroupView<'_>> = groups
        .iter()
        .map(|(id, members)| GroupView {
            group_id: id.as_str(),
            activity_ids: members,
        })
        .collect();
    let mut directions: HashMap<&str, HashMap<&str, tracematch::Direction>> = HashMap::new();
    for (gid, members) in &groups {
        if let Some(by_activity) = loaded.get(gid.as_str()) {
            directions.insert(
                gid.as_str(),
                members
                    .iter()
                    .filter_map(|m| by_activity.get(m.as_str()).map(|dir| (m.as_str(), *dir)))
                    .collect(),
            );
        }
    }
    let member_ids: Vec<&str> = {
        let mut seen: HashSet<&str> = HashSet::new();
        groups
            .iter()
            .flat_map(|(_, members)| members.iter())
            .filter(|m| seen.insert(m.as_str()))
            .map(|m| m.as_str())
            .collect()
    };
    let efforts = member_efforts(conn, &member_ids);

    let mut rows = super::super::highlights::route_insights(
        &views,
        &directions,
        &excluded,
        &HashMap::new(),
        |id| efforts.get(id).cloned(),
        &RouteInsightWindow {
            now,
            recent_window_days: crate::persistence::insights::section_pr::RECENT_WINDOW_DAYS,
            active_window_days: p.active_window_days,
            history_limit: p.history_limit,
            trend_deadband: crate::notifications::preferences::Significance::on(conn)
                .faster_deadband(),
        },
        &crate::persistence::ride_identity::outings_among(conn, member_ids.iter().copied()),
    );
    let named: Vec<&str> = rows.iter().map(|r| r.route_id.as_str()).collect();
    let names = crate::persistence::routes::pooled::route_names_for(conn, &named);
    for row in &mut rows {
        row.route_name = names.get(&row.route_id).cloned().unwrap_or_default();
    }
    rows
}

/// The groups holding a member whose attempt is on or after `since`.
fn recently_attempted_routes(conn: &Connection, since: i64) -> Vec<String> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT DISTINCT am.route_id
         FROM activity_metrics m
         CROSS JOIN activity_matches am ON am.activity_id = m.activity_id
         WHERE m.date >= ?1 AND am.excluded = 0",
    ) else {
        log::warn!("[highlights] recent routes prepare failed");
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map(params![since], |row| row.get::<_, String>(0)) else {
        log::warn!("[highlights] recent routes query failed");
        return Vec::new();
    };
    rows.flatten().collect()
}

/// The routes holding a match row for any of `activity_ids`, found through
/// the activity index so the read does not walk every route group. The
/// group's own member list is checked by the caller, so a row a regroup has
/// not rewritten names no group the activity left.
fn routes_matching(conn: &Connection, activity_ids: &[String]) -> Vec<String> {
    let mut routes: Vec<String> = Vec::new();
    for chunk in activity_ids.chunks(500) {
        let marks = crate::persistence::sql::question_marks(chunk.len());
        let read = conn
            .prepare(&format!(
                "SELECT DISTINCT route_id FROM activity_matches WHERE activity_id IN ({marks})"
            ))
            .and_then(|mut stmt| {
                stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| row.get(0))?
                    .collect::<rusqlite::Result<Vec<String>>>()
            });
        match read {
            Ok(found) => routes.extend(found),
            Err(e) => log::warn!("[highlights] match rows: {e:?}"),
        }
    }
    routes.sort();
    routes.dedup();
    routes
}

/// `group_membership` for `ids` alone.
fn group_membership_of(conn: &Connection, ids: &[String]) -> Vec<(String, Vec<String>)> {
    let mut out = Vec::new();
    for chunk in ids.chunks(500) {
        let marks = crate::persistence::sql::question_marks(chunk.len());
        let Ok(mut stmt) = conn.prepare(&format!(
            "SELECT id, activity_ids, activity_ids_blob FROM route_groups WHERE id IN ({marks})"
        )) else {
            log::warn!("[highlights] groups prepare failed");
            continue;
        };
        let rows = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
            let id: String = row.get(0)?;
            let members = crate::persistence::routes::decode_activity_ids(row, &id, 1, 2)?;
            Ok((id, members))
        });
        match rows {
            Ok(rows) => out.extend(rows.flatten()),
            Err(e) => log::warn!("[highlights] groups: {e:?}"),
        }
    }
    out
}

/// Which way round each activity ran each of `ids`, and its exclusions,
/// from one read.
#[allow(clippy::type_complexity)]
fn route_matches(
    conn: &Connection,
    ids: &[String],
) -> (
    std::collections::HashMap<String, std::collections::HashMap<String, tracematch::Direction>>,
    std::collections::HashMap<String, std::collections::HashSet<String>>,
) {
    use std::collections::{HashMap, HashSet};

    let mut directions: HashMap<String, HashMap<String, tracematch::Direction>> = HashMap::new();
    let mut excluded_members: HashMap<String, HashSet<String>> = HashMap::new();
    for chunk in ids.chunks(500) {
        let marks = crate::persistence::sql::question_marks(chunk.len());
        let Ok(mut stmt) = conn.prepare(&format!(
            "SELECT route_id, activity_id, direction, excluded FROM activity_matches
             WHERE route_id IN ({marks})"
        )) else {
            log::warn!("[highlights] matches prepare failed");
            continue;
        };
        let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, bool>(3)?,
            ))
        }) else {
            log::warn!("[highlights] matches query failed");
            continue;
        };
        for (route_id, activity_id, direction, excluded) in rows.flatten() {
            if excluded {
                excluded_members
                    .entry(route_id.clone())
                    .or_default()
                    .insert(activity_id.clone());
            }
            if excluded {
                continue;
            }
            if let Ok(parsed) = direction.parse::<tracematch::Direction>() {
                directions
                    .entry(route_id)
                    .or_default()
                    .insert(activity_id, parsed);
            }
        }
    }
    (directions, excluded_members)
}

/// Which way round each activity ran its group's route.
///
/// A row whose direction will not parse is skipped, which is what
/// `load_activity_matches` does with it, and the computation then treats
/// the activity as forward like it treats one with no row at all.
fn match_directions(
    conn: &Connection,
    group_ids: &[&str],
) -> std::collections::HashMap<String, std::collections::HashMap<String, tracematch::Direction>> {
    use std::collections::HashMap;

    let mut out: HashMap<String, HashMap<String, tracematch::Direction>> = HashMap::new();
    if group_ids.is_empty() {
        return out;
    }
    let placeholders = crate::persistence::sql::question_marks(group_ids.len());
    let sql = format!(
        "SELECT route_id, activity_id, direction FROM activity_matches WHERE excluded = 0 AND route_id IN ({placeholders})"
    );
    let mut stmt = match conn.prepare(&sql) {
        Ok(stmt) => stmt,
        Err(e) => {
            log::warn!("[highlights] matches: {e:?}");
            return out;
        }
    };
    let params: Vec<&dyn rusqlite::types::ToSql> = group_ids
        .iter()
        .map(|id| id as &dyn rusqlite::types::ToSql)
        .collect();
    let rows = stmt.query_map(params.as_slice(), |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    });
    let Ok(rows) = rows else {
        log::warn!("[highlights] matches query failed");
        return out;
    };
    for (route_id, activity_id, direction) in rows.flatten() {
        let Ok(parsed) = direction.parse::<tracematch::Direction>() else {
            continue;
        };
        out.entry(route_id).or_default().insert(activity_id, parsed);
    }
    out
}

/// The distance, time and date each member rode, for the speed and record
/// arithmetic.
fn member_efforts(
    conn: &Connection,
    activity_ids: &[&str],
) -> std::collections::HashMap<String, super::super::highlights::Effort> {
    use super::super::highlights::Effort;
    use std::collections::HashMap;

    let mut out: HashMap<String, Effort> = HashMap::new();
    // SQLite's default parameter limit is 999; stay well under it.
    const CHUNK: usize = 500;
    for chunk in activity_ids.chunks(CHUNK) {
        let placeholders = crate::persistence::sql::question_marks(chunk.len());
        let sql = format!(
            "SELECT activity_id, distance, moving_time, date, sport_type FROM activity_metrics
             WHERE activity_id IN ({placeholders})"
        );
        let mut stmt = match conn.prepare(&sql) {
            Ok(stmt) => stmt,
            Err(e) => {
                log::warn!("[highlights] efforts: {e:?}");
                return out;
            }
        };
        let params: Vec<&dyn rusqlite::types::ToSql> = chunk
            .iter()
            .map(|id| id as &dyn rusqlite::types::ToSql)
            .collect();
        let rows = stmt.query_map(params.as_slice(), |row| {
            Ok((
                row.get::<_, String>(0)?,
                Effort {
                    distance: row.get(1)?,
                    moving_time: row.get(2)?,
                    date: row.get(3)?,
                    sport_type: row.get(4)?,
                },
            ))
        });
        match rows {
            Ok(rows) => out.extend(rows.flatten()),
            Err(e) => log::warn!("[highlights] efforts: {e:?}"),
        }
    }
    out
}
