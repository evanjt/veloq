//! Route reads that need no engine, only its database.
//!
//! The engine methods in the parent module are these same reads on the write connection, so
//! a pooled reader and a lock holder cannot answer differently.

/// The routes each of these sections is passed through on, from the same
/// join the engine method used to run here.
pub(crate) fn route_ids_for_sections(
    conn: &Connection,
    section_ids: &[String],
) -> HashMap<String, Vec<String>> {
    let mut out: HashMap<String, Vec<String>> = HashMap::new();
    if section_ids.is_empty() {
        return out;
    }
    let placeholders = crate::persistence::sql::question_marks(section_ids.len());
    // The floor is read off each matched group's own row. A group written
    // before the member count was stored has none, so its membership is
    // decoded, and only for that group.
    let floor = crate::persistence::route_lines::MIN_ROUTE_ACTIVITIES;
    let sql = format!(
        "SELECT DISTINCT sa.section_id, am.route_id, rg.activity_count,
                CASE WHEN rg.activity_count IS NULL THEN rg.activity_ids END,
                CASE WHEN rg.activity_count IS NULL THEN rg.activity_ids_blob END
         FROM section_activities sa
         JOIN activity_matches am ON am.activity_id = sa.activity_id
         JOIN route_groups rg ON rg.id = am.route_id
         WHERE sa.section_id IN ({placeholders}) AND sa.excluded = 0 AND am.excluded = 0
           AND (rg.activity_count IS NULL OR rg.activity_count >= {floor})
         ORDER BY sa.section_id, am.route_id"
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return out;
    };
    let rows = stmt.query_map(rusqlite::params_from_iter(section_ids.iter()), |row| {
        let route_id: String = row.get(1)?;
        let members = match row.get::<_, Option<u32>>(2)? {
            Some(count) => count,
            None => decode_activity_ids(row, &route_id, 3, 4)?.len() as u32,
        };
        Ok((row.get::<_, String>(0)?, route_id, members))
    });
    if let Ok(rows) = rows {
        for (section_id, route_id, members) in rows.filter_map(|r| r.ok()) {
            if members >= floor {
                out.entry(section_id).or_default().push(route_id);
            }
        }
    }
    out
}

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, Row, params};

use tracematch::{GpsPoint, RouteGroup};

use super::{decode_activity_ids, decode_group_bounds, decode_group_row};

pub(crate) fn representative_polylines(
    conn: &Connection,
    activity_ids: &[&str],
) -> HashMap<String, Vec<u8>> {
    if activity_ids.is_empty() {
        return HashMap::new();
    }
    let placeholders = crate::persistence::sql::question_marks(activity_ids.len());
    let query =
        format!("SELECT activity_id, points FROM signatures WHERE activity_id IN ({placeholders})");
    let Ok(mut stmt) = conn.prepare(&query) else {
        return HashMap::new();
    };
    let params: Vec<&dyn rusqlite::types::ToSql> = activity_ids
        .iter()
        .map(|id| id as &dyn rusqlite::types::ToSql)
        .collect();
    stmt.query_map(params.as_slice(), |row| {
        let id: String = row.get(0)?;
        let points_blob: Vec<u8> = row.get(1)?;
        let points: Vec<GpsPoint> = match super::codec::deserialize_points(&points_blob) {
            Ok(points) => points,
            Err(e) => {
                log::error!("signatures {id}: points read failed: {e}");
                return Ok(None);
            }
        };
        Ok(Some((
            id,
            crate::persistence::codec::encode_polyline(&points),
        )))
    })
    .map(|rows| rows.filter_map(Result::ok).flatten().collect())
    .unwrap_or_default()
}

/// Row lines for representatives with no signatures row, from their stored
/// tracks, strided to the thumbnail's budget. One query for the page, and
/// a representative with no readable track has no entry.
pub(crate) fn representative_track_previews(
    conn: &Connection,
    activity_ids: &[&str],
) -> HashMap<String, Vec<u8>> {
    if activity_ids.is_empty() {
        return HashMap::new();
    }
    let placeholders = crate::persistence::sql::question_marks(activity_ids.len());
    let query = format!(
        "SELECT activity_id, track_data FROM gps_tracks WHERE activity_id IN ({placeholders})"
    );
    let Ok(mut stmt) = conn.prepare(&query) else {
        return HashMap::new();
    };
    let params: Vec<&dyn rusqlite::types::ToSql> = activity_ids
        .iter()
        .map(|id| id as &dyn rusqlite::types::ToSql)
        .collect();
    stmt.query_map(params.as_slice(), |row| {
        let id: String = row.get(0)?;
        let blob: Vec<u8> = row.get(1)?;
        let points = crate::persistence::codec::TrackRead::of_row(conn, &id, &blob)
            .into_option("representative_track_previews", &id)
            .filter(|points| points.len() > 1);
        Ok(points.map(|points| (id, crate::persistence::screens::preview_line(&points))))
    })
    .map(|rows| rows.filter_map(Result::ok).flatten().collect())
    .unwrap_or_default()
}

/// The match rows for one route, in the shape the performance arithmetic
/// takes them.
///
/// A row whose direction will not parse is skipped, which is what
/// `load_activity_matches` does with it.
pub(crate) fn match_info(conn: &Connection, route_id: &str) -> Vec<crate::ActivityMatchInfo> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT activity_id, match_percentage, direction FROM activity_matches
         WHERE route_id = ?",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map(params![route_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, String>(2)?,
        ))
    });
    let Ok(rows) = rows else {
        return Vec::new();
    };
    rows.flatten()
        .filter_map(|(activity_id, match_percentage, direction)| {
            Some(crate::ActivityMatchInfo {
                activity_id,
                match_percentage,
                direction: direction.parse().ok()?,
            })
        })
        .collect()
}

/// Every route group, in the shape the route tab lists them in.
///
/// The blob is the current encoding of the membership and the JSON column
/// the one before it, the same order `load_groups` reads them in, so a
/// library written by either release answers the same.
#[cfg(test)]
pub(crate) fn all_groups(conn: &Connection) -> Vec<RouteGroup> {
    let names = all_route_names(conn);
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, representative_id, activity_ids,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                activity_ids_blob
         FROM route_groups",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map([], |row| group_from_row(row, &names));
    match rows {
        Ok(rows) => rows.flatten().collect(),
        Err(e) => {
            log::warn!("[routes] groups: {e:?}");
            Vec::new()
        }
    }
}

/// Every route group's summary, sport types included.
pub(crate) fn group_summaries(conn: &Connection) -> Vec<crate::persistence::GroupSummary> {
    let mut summaries = group_keys(conn, false, true);
    fill_page_details(conn, &mut summaries);
    summaries
}

/// Every route group's summary from stored columns alone: the count, the
/// bounds, the name and the representative's distance. The membership is
/// decoded only for a group with no stored count, and the sport types are
/// left empty for `fill_page_details`, so the search, the filters and the
/// order read one row per group and the page alone pays for its members.
/// The representative's distance is joined in only when `with_distances`
/// says the order needs it, and is otherwise left for `fill_page_details`.
/// The groups come most members first and then by id, the order routes are
/// minted in, which is the order a tie keeps.
pub(crate) fn group_keys(
    conn: &Connection,
    with_distances: bool,
    with_names: bool,
) -> Vec<crate::persistence::GroupSummary> {
    let (distance, join) = if with_distances {
        (
            "COALESCE(m.distance, 0.0)",
            "LEFT JOIN activity_metrics m ON m.activity_id = route_groups.representative_id",
        )
    } else {
        ("0.0", "")
    };
    let names = if with_names {
        all_route_names(conn)
    } else {
        HashMap::new()
    };
    group_summaries_where(
        conn,
        distance,
        &format!("{join} ORDER BY route_groups.activity_count DESC, route_groups.id"),
        [],
        &names,
    )
}

/// The groups with at least `min_activities` members whose bounds lie within `radius_metres` of
/// the point, and the `followed` group wherever it lies when it has that many, with their
/// distances and names. The bounds are tested as a box in the query and left to the caller for
/// the exact rule, so the rows read and the names looked up are the groups near the point and
/// not every group of the library. A group with no stored count is counted from its members
/// after the read. In the order routes are minted in.
pub(crate) fn group_keys_near(
    conn: &Connection,
    latitude: f64,
    longitude: f64,
    radius_metres: f64,
    min_activities: u32,
    followed: Option<&str>,
) -> Vec<crate::persistence::GroupSummary> {
    let lat_pad = radius_metres / crate::persistence::line_simplify::METRES_PER_DEGREE;
    let lng_pad = lat_pad / latitude.to_radians().cos().abs().max(1e-6);
    let mut summaries = group_summaries_where(
        conn,
        "COALESCE(m.distance, 0.0)",
        "LEFT JOIN activity_metrics m ON m.activity_id = route_groups.representative_id
         WHERE (route_groups.activity_count IS NULL OR route_groups.activity_count >= ?1)
           AND ((route_groups.bounds_max_lat >= ?2 AND route_groups.bounds_min_lat <= ?3
                 AND route_groups.bounds_max_lng >= ?4 AND route_groups.bounds_min_lng <= ?5)
                OR route_groups.id = ?6)
         ORDER BY route_groups.activity_count DESC, route_groups.id",
        params![
            min_activities,
            latitude - lat_pad,
            latitude + lat_pad,
            longitude - lng_pad,
            longitude + lng_pad,
            followed
        ],
        &HashMap::new(),
    );
    summaries.retain(|g| g.activity_count >= min_activities);
    #[cfg(test)]
    crate::heatmap::raster::work::group_rows_read(summaries.len());
    let ids: Vec<&str> = summaries.iter().map(|g| g.group_id.as_str()).collect();
    let mut names = route_names_for(conn, &ids);
    for group in &mut summaries {
        group.custom_name = names.remove(&group.group_id);
    }
    summaries
}

/// One page of the groups with at least `min_activities` members, most
/// members first and ties by id, read through the count index so the read
/// stops at the page. Only a group with a
/// stored count is placed, so a caller checks `group_sizes` first.
pub(crate) fn group_keys_page(
    conn: &Connection,
    min_activities: u32,
    offset: u32,
    limit: u32,
) -> Vec<crate::persistence::GroupSummary> {
    group_summaries_where(
        conn,
        "0.0",
        "WHERE route_groups.activity_count >= ?1
         ORDER BY route_groups.activity_count DESC, route_groups.id
         LIMIT ?2 OFFSET ?3",
        params![min_activities, limit, offset],
        &HashMap::new(),
    )
}

/// How many groups have each member count, from the stored sizes the
/// group triggers keep, or `None` while a group written before the count
/// was stored has none.
pub(crate) fn group_sizes(conn: &Connection) -> Option<Vec<(u32, u32)>> {
    let uncounted: bool = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM route_groups WHERE activity_count IS NULL)",
            [],
            |row| row.get(0),
        )
        .ok()?;
    if uncounted {
        return None;
    }
    let mut stmt = conn
        .prepare("SELECT activity_count, n FROM route_group_sizes WHERE n > 0")
        .ok()?;
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .ok()?
        .collect::<rusqlite::Result<Vec<_>>>()
        .ok()
}

fn group_summaries_where(
    conn: &Connection,
    distance: &str,
    tail: &str,
    bound: impl rusqlite::Params,
    names: &HashMap<String, String>,
) -> Vec<crate::persistence::GroupSummary> {
    let sql = format!(
        "SELECT route_groups.id, route_groups.representative_id, route_groups.activity_count,
                route_groups.bounds_min_lat, route_groups.bounds_max_lat,
                route_groups.bounds_min_lng, route_groups.bounds_max_lng,
                {distance},
                CASE WHEN route_groups.activity_count IS NULL THEN route_groups.activity_ids END,
                CASE WHEN route_groups.activity_count IS NULL
                     THEN route_groups.activity_ids_blob END
         FROM route_groups {tail}"
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return Vec::new();
    };
    let rows = stmt.query_map(bound, |row| {
        let group_id: String = row.get(0)?;
        let activity_count = match row.get::<_, Option<u32>>(2)? {
            Some(count) => count,
            None => decode_activity_ids(row, &group_id, 8, 9)?.len() as u32,
        };
        Ok(crate::persistence::GroupSummary {
            custom_name: names.get(&group_id).cloned(),
            representative_id: row.get(1)?,
            activity_count,
            bounds: decode_group_bounds(row)?,
            distance_meters: row.get(7)?,
            sport_types: Vec::new(),
            group_id,
        })
    });
    match rows {
        Ok(rows) => rows.flatten().collect(),
        Err(e) => {
            log::warn!("[routes] groups: {e:?}");
            Vec::new()
        }
    }
}

/// The activities in each of `ids` and the representative's distance,
/// the figure the route list shows, keyed by group. A group written
/// before the count was stored is counted from its members.
pub(crate) fn activity_counts_and_distances(
    conn: &Connection,
    ids: &[&str],
) -> HashMap<String, (u32, f64)> {
    let mut sizes = HashMap::new();
    for chunk in ids.chunks(500) {
        let marks = crate::persistence::sql::question_marks(chunk.len());
        for group in group_summaries_where(
            conn,
            "COALESCE(m.distance, 0.0)",
            &format!(
                "LEFT JOIN activity_metrics m ON m.activity_id = route_groups.representative_id
                 WHERE route_groups.id IN ({marks})"
            ),
            rusqlite::params_from_iter(chunk.iter()),
            &HashMap::new(),
        ) {
            sizes.insert(
                group.group_id,
                (group.activity_count, group.distance_meters),
            );
        }
    }
    sizes
}

/// Name the groups of a page, reading the names of those routes alone.
pub(crate) fn name_groups(conn: &Connection, summaries: &mut [crate::persistence::GroupSummary]) {
    let ids: Vec<&str> = summaries.iter().map(|s| s.group_id.as_str()).collect();
    let names = super::route_display_names_for(conn, &super::get_route_word(), &ids)
        .unwrap_or_else(|error| {
            log::warn!("[routes] route names: {error:?}");
            HashMap::new()
        });
    for summary in summaries {
        summary.custom_name = names.get(&summary.group_id).cloned();
    }
}

/// The sport types of the activities in each of `summaries`, and the
/// representative's distance, read for those groups only.
pub(crate) fn fill_page_details(
    conn: &Connection,
    summaries: &mut [crate::persistence::GroupSummary],
) {
    if summaries.is_empty() {
        return;
    }
    let group_ids: Vec<&str> = summaries.iter().map(|s| s.group_id.as_str()).collect();
    let members = group_members(conn, &group_ids);
    let wanted: Vec<&str> = members.values().flatten().map(String::as_str).collect();
    let sports = activity_sports(conn, &wanted);
    let representatives: Vec<&str> = summaries
        .iter()
        .map(|s| s.representative_id.as_str())
        .collect();
    let distances = activity_distances(conn, &representatives);
    for summary in summaries {
        summary.distance_meters = distances
            .get(&summary.representative_id)
            .copied()
            .unwrap_or(0.0);
        summary.sport_types = members
            .get(&summary.group_id)
            .into_iter()
            .flatten()
            .filter_map(|id| sports.get(id))
            .cloned()
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect();
    }
}

fn json_array(ids: &[&str]) -> String {
    serde_json::to_string(ids).unwrap_or_else(|_| "[]".to_string())
}

/// The member activity ids of each listed group. A group whose stored
/// membership will not decode is left out, as `all_groups` leaves it out.
fn group_members(conn: &Connection, group_ids: &[&str]) -> HashMap<String, Vec<String>> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, activity_ids, activity_ids_blob FROM route_groups
         WHERE id IN (SELECT value FROM json_each(?1))",
    ) else {
        return HashMap::new();
    };
    stmt.query_map(params![json_array(group_ids)], |row| {
        let group_id: String = row.get(0)?;
        let ids = decode_activity_ids(row, &group_id, 1, 2)?;
        Ok((group_id, ids))
    })
    .map(|rows| rows.flatten().collect())
    .unwrap_or_default()
}

/// One attempt of a route that counts: not taken out of the route, with a
/// moving time.
#[derive(Debug, Clone)]
pub(crate) struct RouteAttempt {
    pub(crate) sport_type: String,
    /// The start on the athlete's wall clock, in epoch seconds.
    pub(crate) date: i64,
    /// Unit: second.
    pub(crate) moving_time: i64,
    /// Unit: metre.
    pub(crate) distance: f64,
    /// How the attempt runs against the route; the same direction when no
    /// match was stored.
    pub(crate) direction: tracematch::Direction,
}

/// The climb of each listed activity's stored body, by the feed's climb rule
/// ([`climb_sql`](crate::persistence::feed_match::climb_sql)), with the body's
/// distance in metres. An activity with no body, or no climb by that rule, has
/// no entry.
pub(crate) fn body_climbs(
    conn: &Connection,
    activity_ids: &[&str],
) -> HashMap<String, (f64, Option<f64>)> {
    let sql = format!(
        "SELECT activity_id, {climb},
                CASE WHEN json_valid(raw)
                     THEN CAST(json_extract(raw, '$.distance') AS REAL) END
         FROM activity_bodies
         WHERE activity_id IN (SELECT value FROM json_each(?1))",
        climb = crate::persistence::feed_match::climb_sql("raw")
    );
    conn.prepare(&sql)
        .and_then(|mut stmt| {
            stmt.query_map(params![json_array(activity_ids)], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<f64>>(1)?,
                    row.get::<_, Option<f64>>(2)?,
                ))
            })
            .map(|rows| {
                rows.flatten()
                    .filter_map(|(id, climb, distance)| Some((id, (climb?, distance))))
                    .collect()
            })
        })
        .unwrap_or_default()
}

/// The attempts that count toward a route's figures, the best time and the
/// usual time alike: timed, not a partial match, and within the distance band
/// of their sport and direction. The band is judged per sport and direction,
/// round the median distance of every timed attempt in that bucket.
pub(crate) fn counted_attempts(attempts: &[RouteAttempt]) -> Vec<&RouteAttempt> {
    let mut buckets: HashMap<(&str, tracematch::Direction), Vec<&RouteAttempt>> = HashMap::new();
    for attempt in attempts
        .iter()
        .filter(|a| a.moving_time > 0 && a.distance > 0.0)
        .filter(|a| a.direction != tracematch::Direction::Partial)
    {
        buckets
            .entry((attempt.sport_type.as_str(), attempt.direction))
            .or_default()
            .push(attempt);
    }
    buckets
        .into_iter()
        .flat_map(|((sport, _), own)| {
            let distances: Vec<f64> = own.iter().map(|a| a.distance).collect();
            let counted = crate::persistence::records::counted_for_route_record(sport, &distances);
            own.into_iter()
                .zip(counted)
                .filter_map(|(a, counted)| counted.then_some(a))
                .collect::<Vec<_>>()
        })
        .collect()
}

/// The counted attempts of each listed group, read from the stored membership,
/// the exclusions and the metrics in three queries however many groups there
/// are. A group with none has no entry.
pub(crate) fn route_attempts(
    conn: &Connection,
    group_ids: &[&str],
) -> HashMap<String, Vec<RouteAttempt>> {
    let members = group_members(conn, group_ids);
    let mut excluded: std::collections::HashSet<(String, String)> = Default::default();
    let mut directions: HashMap<(String, String), tracematch::Direction> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT route_id, activity_id, excluded, direction FROM activity_matches
         WHERE route_id IN (SELECT value FROM json_each(?1))",
    ) && let Ok(rows) = stmt.query_map(params![json_array(group_ids)], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<i64>>(2)?,
            row.get::<_, String>(3)?,
        ))
    }) {
        for (route, activity, out, direction) in rows.flatten() {
            if out == Some(1) {
                excluded.insert((route.clone(), activity.clone()));
            }
            if let Ok(direction) = direction.parse() {
                directions.insert((route, activity), direction);
            }
        }
    }
    let wanted: Vec<&str> = members.values().flatten().map(String::as_str).collect();
    let metrics: HashMap<String, (String, i64, i64, f64)> = conn
        .prepare(
            "SELECT activity_id, sport_type, date, moving_time, distance FROM activity_metrics
             WHERE activity_id IN (SELECT value FROM json_each(?1)) AND moving_time > 0",
        )
        .and_then(|mut stmt| {
            stmt.query_map(params![json_array(&wanted)], |row| {
                Ok((
                    row.get(0)?,
                    (row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?),
                ))
            })
            .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();
    members
        .into_iter()
        .filter_map(|(group_id, ids)| {
            let attempts: Vec<RouteAttempt> = ids
                .into_iter()
                .filter(|id| !excluded.contains(&(group_id.clone(), id.clone())))
                .filter_map(|id| {
                    let (sport_type, date, moving_time, distance) = metrics.get(&id)?.clone();
                    let direction = directions
                        .get(&(group_id.clone(), id))
                        .copied()
                        .unwrap_or_default();
                    Some(RouteAttempt {
                        sport_type,
                        date,
                        moving_time,
                        distance,
                        direction,
                    })
                })
                .collect();
            (!attempts.is_empty()).then_some((group_id, attempts))
        })
        .collect()
}

fn activity_distances(conn: &Connection, activity_ids: &[&str]) -> HashMap<String, f64> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT activity_id, distance FROM activity_metrics
         WHERE activity_id IN (SELECT value FROM json_each(?1))",
    ) else {
        return HashMap::new();
    };
    stmt.query_map(params![json_array(activity_ids)], |row| {
        Ok((row.get(0)?, row.get(1)?))
    })
    .map(|rows| rows.flatten().collect())
    .unwrap_or_default()
}

/// The sport of each listed activity. An activity with no GPS row is read
/// from its metrics row, and that second read happens only when some
/// listed activity needs it.
fn activity_sports(conn: &Connection, activity_ids: &[&str]) -> HashMap<String, String> {
    let read = |sql: &str, ids: &[&str]| -> HashMap<String, String> {
        let Ok(mut stmt) = conn.prepare(sql) else {
            return HashMap::new();
        };
        stmt.query_map(params![json_array(ids)], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
    };
    let mut sports = read(
        "SELECT id, sport_type FROM activities
         WHERE id IN (SELECT value FROM json_each(?1))",
        activity_ids,
    );
    let missing: Vec<&str> = activity_ids
        .iter()
        .copied()
        .filter(|id| !sports.contains_key(*id))
        .collect();
    if !missing.is_empty() {
        sports.extend(read(
            "SELECT activity_id, sport_type FROM activity_metrics
             WHERE activity_id IN (SELECT value FROM json_each(?1))",
            &missing,
        ));
    }
    sports
}

/// The start of each route's newest included attempt, in one statement.
/// A route with none has no entry.
pub(crate) fn route_last_dates(conn: &Connection) -> HashMap<String, f64> {
    let read = || -> SqlResult<HashMap<String, f64>> {
        conn.prepare(
            "SELECT m.route_id, MAX(am.date)
             FROM activity_matches m
             JOIN activity_metrics am ON am.activity_id = m.activity_id
             WHERE m.excluded = 0
             GROUP BY m.route_id",
        )?
        .query_map([], |row| Ok((row.get(0)?, row.get::<_, i64>(1)? as f64)))?
        .collect()
    };
    read().unwrap_or_else(|error| {
        log::warn!("[routes] last dates unreadable: {error:?}");
        HashMap::new()
    })
}

/// One route group by id, with its own name read and no other route's.
pub(crate) fn group_by_id(conn: &Connection, group_id: &str) -> Option<RouteGroup> {
    let names = route_names_for(conn, &[group_id]);
    conn.query_row(
        "SELECT id, representative_id, activity_ids,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                activity_ids_blob
         FROM route_groups WHERE id = ?",
        params![group_id],
        |row| group_from_row(row, &names),
    )
    .ok()
}

/// One `route_groups` row, with the name it is shown under.
fn group_from_row(row: &Row<'_>, names: &HashMap<String, String>) -> SqlResult<RouteGroup> {
    let mut group = decode_group_row(row)?;
    group.custom_name = names.get(&group.group_id).cloned();
    Ok(group)
}

/// The route group `activity_id` is a member of, found through its match
/// rows rather than by decoding every group. Every save writes a match row
/// for each member, and the membership is checked against the group, so a
/// row a regroup has not yet rewritten names no group it left.
pub(crate) fn group_holding(conn: &Connection, activity_id: &str) -> Option<RouteGroup> {
    let route_ids: Vec<String> = conn
        .prepare("SELECT route_id FROM activity_matches WHERE activity_id = ?")
        .and_then(|mut stmt| {
            stmt.query_map(params![activity_id], |row| row.get(0))?
                .collect::<SqlResult<_>>()
        })
        .unwrap_or_else(|error| {
            log::warn!("[routes] routes of {activity_id}: {error:?}");
            Vec::new()
        });
    route_ids
        .iter()
        .filter_map(|id| group_by_id(conn, id))
        .find(|group| group.activity_ids.iter().any(|id| id == activity_id))
}

/// The stored representative's own track for a route group.
pub(crate) fn representative_route(conn: &Connection, group_id: &str) -> Option<Vec<GpsPoint>> {
    let representative_id: String = conn
        .query_row(
            "SELECT representative_id FROM route_groups WHERE id = ?1",
            params![group_id],
            |row| row.get(0),
        )
        .ok()?;
    crate::persistence::activities::pooled::gps_track(conn, &representative_id)
}

/// The representative the athlete chose for a route, or `None` while it
/// is the grouping's own pick.
pub(crate) fn chosen_representative(conn: &Connection, group_id: &str) -> Option<String> {
    conn.query_row(
        "SELECT representative_id FROM route_groups
         WHERE id = ?1 AND representative_chosen = 1",
        params![group_id],
        |row| row.get(0),
    )
    .optional()
    .unwrap_or_else(|error| {
        log::warn!("[routes] chosen representative of {group_id}: {error:?}");
        None
    })
}

/// The group as a screen carries it, with the athlete's choice of
/// representative read from its row, which the group itself does not hold.
pub(crate) fn ffi_group(conn: &Connection, group: RouteGroup) -> crate::FfiRouteGroup {
    let representative_chosen = chosen_representative(conn, &group.group_id).is_some();
    crate::FfiRouteGroup {
        representative_chosen,
        ..crate::FfiRouteGroup::from(group)
    }
}

/// The name every route is shown under, keyed by group: the one the
/// athlete typed, otherwise its number behind the current route word.
pub(crate) fn all_route_names(conn: &Connection) -> HashMap<String, String> {
    super::route_display_names(conn, &super::get_route_word()).unwrap_or_else(|error| {
        log::warn!("[routes] route names: {error:?}");
        HashMap::new()
    })
}

/// The names of `ids` alone, for a read that shows a few routes of many.
pub(crate) fn route_names_for(conn: &Connection, ids: &[&str]) -> HashMap<String, String> {
    super::route_display_names_for(conn, &super::get_route_word(), ids).unwrap_or_else(|error| {
        log::warn!("[routes] route names: {error:?}");
        HashMap::new()
    })
}

/// Every route group this activity has a match row in, with whether the
/// athlete excluded it from that route. The group's own member list keeps
/// an excluded activity, so the match row is the one record of it.
pub(crate) fn activity_route_memberships(
    conn: &Connection,
    activity_id: &str,
) -> Vec<crate::FfiActivityMembership> {
    let rows: Vec<(String, bool)> = conn
        .prepare(
            "SELECT am.route_id, MAX(am.excluded) = 1 FROM activity_matches am
             JOIN route_groups g ON g.id = am.route_id
             WHERE am.activity_id = ? GROUP BY am.route_id ORDER BY am.route_id",
        )
        .and_then(|mut stmt| {
            stmt.query_map(params![activity_id], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<SqlResult<_>>()
        })
        .unwrap_or_else(|error| {
            log::warn!("[routes] memberships of {activity_id}: {error:?}");
            Vec::new()
        });
    let ids: Vec<&str> = rows.iter().map(|(id, _)| id.as_str()).collect();
    let mut names = route_names_for(conn, &ids);
    rows.into_iter()
        .map(|(id, excluded)| crate::FfiActivityMembership {
            kind: "route".to_string(),
            name: names.remove(&id),
            id,
            excluded,
        })
        .collect()
}

/// The activities the athlete took out of a route group.
pub(crate) fn excluded_route_activity_ids(conn: &Connection, route_id: &str) -> Vec<String> {
    let mut stmt = match conn.prepare(
        "SELECT DISTINCT activity_id FROM activity_matches WHERE route_id = ? AND excluded = 1",
    ) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    stmt.query_map(params![route_id], |row| row.get(0))
        .map(|rows| {
            rows.filter_map(|r| match r {
                Ok(v) => Some(v),
                Err(e) => {
                    log::warn!(
                        "Skipping malformed row during excluded activity loading: {:?}",
                        e
                    );
                    None
                }
            })
            .collect()
        })
        .unwrap_or_default()
}

/// The sections every activity on a route passes through.
pub(crate) fn section_ids_for_route(conn: &Connection, route_id: &str) -> Vec<String> {
    let sql = format!(
        "SELECT DISTINCT sa.section_id
         FROM activity_matches am
         JOIN section_activities sa ON sa.activity_id = am.activity_id
         JOIN sections s ON s.id = sa.section_id
         WHERE am.route_id = ? AND am.excluded = 0 AND sa.excluded = 0 AND {}
         ORDER BY sa.section_id",
        super::PersistentEngine::VISIBLE_FILTER
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return Vec::new();
    };
    stmt.query_map(params![route_id], |row| row.get(0))
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
}
