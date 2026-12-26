//! Route groups: loading, grouping, matching, representative routes, names.

use crate::persistence::schema_info;
use crate::{ActivityMatchInfo, Bounds, Direction, GpsPoint, RouteGroup, RouteSignature};
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, Row, params, types::Type};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

pub use self::naming::RouteNameError;
pub(crate) use self::naming::label_number;
#[cfg(test)]
use self::naming::numbered_label;
pub(super) use self::naming::stored_route_numbers;
use self::naming::{mint_order, mint_route_numbers, route_display_names, route_display_names_for};
use super::{GroupSummary, PersistentEngine, codec, get_route_word};

pub(crate) mod follower;
mod match_rule;
mod measurement;
mod naming;
pub(crate) mod pooled;
mod representative;
pub(crate) use match_rule::*;
pub(super) use measurement::*;
pub(super) use representative::*;

/// The engine-lock visit in which the groups were last announced, so a flag
/// cleared later in the same hold is not announced twice.
static GROUPS_ANNOUNCED_IN_HOLD: AtomicU64 = AtomicU64::new(u64::MAX);

#[cfg(test)]
#[path = "tests/route_decode.rs"]
mod route_decode_tests;

#[cfg(test)]
#[path = "tests/route_numbers.rs"]
mod route_number_tests;

pub(super) fn decode_activity_ids(
    row: &Row<'_>,
    group_id: &str,
    json_column: usize,
    blob_column: usize,
) -> SqlResult<Vec<String>> {
    if let Some(blob) = row.get::<_, Option<Vec<u8>>>(blob_column)? {
        return codec::deserialize(&blob).map_err(|error| {
            log::error!("route_groups id={group_id}: invalid activity_ids_blob: {error}");
            rusqlite::Error::FromSqlConversionFailure(
                blob_column,
                Type::Blob,
                Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, error)),
            )
        });
    }
    let json: String = row.get(json_column)?;
    serde_json::from_str(&json).map_err(|error| {
        log::error!("route_groups id={group_id}: invalid activity_ids: {error}");
        rusqlite::Error::FromSqlConversionFailure(json_column, Type::Text, Box::new(error))
    })
}

fn decode_group_bounds(row: &Row<'_>) -> SqlResult<Option<Bounds>> {
    Ok(
        match (
            row.get::<_, Option<f64>>(3)?,
            row.get::<_, Option<f64>>(4)?,
            row.get::<_, Option<f64>>(5)?,
            row.get::<_, Option<f64>>(6)?,
        ) {
            (Some(min_lat), Some(max_lat), Some(min_lng), Some(max_lng)) => Some(Bounds {
                min_lat,
                max_lat,
                min_lng,
                max_lng,
            }),
            _ => None,
        },
    )
}

fn decode_group_row(row: &Row<'_>) -> SqlResult<RouteGroup> {
    let group_id: String = row.get(0)?;
    let activity_ids = decode_activity_ids(row, &group_id, 2, 7)?;
    Ok(RouteGroup {
        group_id,
        representative_id: row.get(1)?,
        activity_ids,
        sport_type: String::new(),
        bounds: decode_group_bounds(row)?,
        custom_name: None,
        best_time: None,
        avg_time: None,
        best_pace: None,
        best_activity_id: None,
    })
}

/// Load route groups for a worker with its own database connection, in the
/// order the catalogue writer mints them, whatever order the rows were written.
pub(super) fn load_groups_from_db(conn: &Connection) -> Vec<RouteGroup> {
    let mut stmt = match conn.prepare(
        "SELECT id, representative_id, activity_ids,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                activity_ids_blob FROM route_groups ORDER BY activity_count DESC, id",
    ) {
        Ok(stmt) => stmt,
        Err(error) => {
            log::warn!("route_groups: failed to prepare worker query: {error}");
            return Vec::new();
        }
    };
    match stmt.query_map([], decode_group_row) {
        Ok(rows) => rows
            .filter_map(|row| match row {
                Ok(group) => Some(group),
                Err(error) => {
                    log::warn!("Skipping malformed row during group loading: {error}");
                    None
                }
            })
            .collect(),
        Err(error) => {
            log::warn!("route_groups: failed to query worker rows: {error}");
            Vec::new()
        }
    }
}
#[cfg(test)]
#[path = "tests/route_match_percentages.rs"]
mod match_percentage_regressions;

#[cfg(test)]
#[path = "tests/sport_rungs_measure.rs"]
mod sport_rungs_measure;

#[cfg(test)]
#[path = "tests/route_measurement_scope.rs"]
mod measurement_scope_tests;

#[cfg(test)]
#[path = "tests/live_route_overlap.rs"]
mod live_route_overlap_tests;

#[cfg(test)]
#[path = "tests/route_follower.rs"]
mod route_follower_tests;

#[cfg(test)]
#[path = "tests/regroup_on_reopen.rs"]
mod regroup_on_reopen_tests;

#[cfg(test)]
#[path = "tests/matcher_revision_upgrade.rs"]
mod matcher_revision_upgrade_tests;

/// One `route_groups` row as the catalogue writer stores it. Every row carries
/// its member count, which the size tally's triggers and the route list's
/// paged read key on: a row without one sends every list read back to decoding
/// each group's members.
#[derive(Debug, PartialEq)]
struct GroupRow {
    representative_id: String,
    activity_ids: String,
    sport_type: String,
    bounds: [Option<f64>; 4],
    activity_count: Option<i64>,
    activity_ids_blob: Option<Vec<u8>>,
}

impl GroupRow {
    fn of(group: &RouteGroup) -> SqlResult<Self> {
        // Dual-write: JSON for backward compatibility, blob for fast reads.
        let activity_ids = serde_json::to_string(&group.activity_ids)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        Ok(Self {
            representative_id: group.representative_id.clone(),
            activity_ids,
            sport_type: String::new(),
            bounds: [
                group.bounds.map(|b| b.min_lat),
                group.bounds.map(|b| b.max_lat),
                group.bounds.map(|b| b.min_lng),
                group.bounds.map(|b| b.max_lng),
            ],
            activity_count: i64::try_from(group.activity_ids.len()).ok(),
            activity_ids_blob: codec::serialize(&group.activity_ids).ok(),
        })
    }
}

/// Insert route groups that `route_groups` does not hold yet, for a test that
/// lays a catalogue down without a regroup.
#[cfg(test)]
pub(super) fn insert_route_groups<'a>(
    conn: &Connection,
    groups: impl IntoIterator<Item = &'a RouteGroup>,
) -> SqlResult<()> {
    for group in groups {
        insert_group_row(conn, &group.group_id, &GroupRow::of(group)?)?;
    }
    Ok(())
}

fn insert_group_row(conn: &Connection, id: &str, row: &GroupRow) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                   bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                                   activity_count, activity_ids_blob)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )?
    .execute(params![
        id,
        row.representative_id,
        row.activity_ids,
        row.sport_type,
        row.bounds[0],
        row.bounds[1],
        row.bounds[2],
        row.bounds[3],
        row.activity_count,
        row.activity_ids_blob,
    ])?;
    Ok(())
}

/// Bring `route_groups` to `groups`, writing only the rows that differ: a
/// route the regroup dissolved is deleted, a new one inserted, a changed one
/// updated in place and an unchanged one left alone, so a regroup that moves
/// one route writes one route and marks no other as changed.
///
/// The athlete's choice of representative stays on a route that keeps both
/// its id and that representative, and on no other: an updated row keeps the
/// mark only while its representative is the one it had.
///
/// With `prior`, the catalogue the stored rows hold, a group whose row equals
/// its prior one is left unread, and only the ids that differ are read back by
/// key and the routes `prior` held and `groups` does not are deleted.
fn write_route_groups(
    conn: &Connection,
    groups: &[RouteGroup],
    prior: Option<&[RouteGroup]>,
) -> SqlResult<()> {
    const COLUMNS: &str = "id, representative_id, activity_ids, sport_type,
         bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
         activity_count, activity_ids_blob";
    let decode = |row: &Row<'_>| -> SqlResult<(String, GroupRow)> {
        Ok((
            row.get::<_, String>(0)?,
            GroupRow {
                representative_id: row.get(1)?,
                activity_ids: row.get(2)?,
                sport_type: row.get(3)?,
                bounds: [row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?],
                activity_count: row.get(8)?,
                activity_ids_blob: row.get(9)?,
            },
        ))
    };
    let live: HashSet<&str> = groups.iter().map(|g| g.group_id.as_str()).collect();
    let mut rows: Vec<(&RouteGroup, GroupRow)> = groups
        .iter()
        .map(|group| GroupRow::of(group).map(|row| (group, row)))
        .collect::<SqlResult<_>>()?;
    let (stored, gone): (HashMap<String, GroupRow>, Vec<String>) = match prior {
        None => {
            let mut stmt = conn.prepare(&format!("SELECT {COLUMNS} FROM route_groups"))?;
            let stored: HashMap<String, GroupRow> =
                stmt.query_map([], decode)?.collect::<SqlResult<_>>()?;
            let gone = stored
                .keys()
                .filter(|id| !live.contains(id.as_str()))
                .cloned()
                .collect();
            (stored, gone)
        }
        Some(prior) => {
            let held: HashMap<&str, GroupRow> = prior
                .iter()
                .map(|group| GroupRow::of(group).map(|row| (group.group_id.as_str(), row)))
                .collect::<SqlResult<_>>()?;
            rows.retain(|(group, row)| held.get(group.group_id.as_str()) != Some(row));
            let mut stmt =
                conn.prepare_cached(&format!("SELECT {COLUMNS} FROM route_groups WHERE id = ?1"))?;
            let mut stored = HashMap::new();
            for (group, _) in &rows {
                if let Some((id, row)) = stmt.query_row([&group.group_id], decode).optional()? {
                    stored.insert(id, row);
                }
            }
            let gone = held
                .keys()
                .filter(|id| !live.contains(*id))
                .map(|id| (*id).to_string())
                .collect();
            (stored, gone)
        }
    };
    let mut delete = conn.prepare("DELETE FROM route_groups WHERE id = ?")?;
    for id in &gone {
        delete.execute(params![id])?;
    }
    drop(delete);

    let mut update = conn.prepare(
        "UPDATE route_groups SET
             representative_chosen = representative_chosen AND representative_id = ?2,
             representative_id = ?2, activity_ids = ?3, sport_type = ?4,
             bounds_min_lat = ?5, bounds_max_lat = ?6, bounds_min_lng = ?7, bounds_max_lng = ?8,
             activity_count = ?9, activity_ids_blob = ?10
         WHERE id = ?1",
    )?;
    rows.sort_by(|a, b| mint_order(a.0, b.0));
    for (group, row) in rows {
        match stored.get(&group.group_id) {
            Some(held) if *held == row => {}
            Some(_) => {
                update.execute(params![
                    group.group_id,
                    row.representative_id,
                    row.activity_ids,
                    row.sport_type,
                    row.bounds[0],
                    row.bounds[1],
                    row.bounds[2],
                    row.bounds[3],
                    row.activity_count,
                    row.activity_ids_blob,
                ])?;
            }
            None => insert_group_row(conn, &group.group_id, &row)?,
        }
    }
    Ok(())
}

/// Bring `activity_matches` to one row per member of each route, writing only
/// the rows that differ. A member takes the first figure `matches` holds for it
/// in its route, and one with none, or whose track is unreadable, stands at
/// zero and the same direction. A row is written only for a member of its
/// route: a held map can still carry an activity that left a route whose id
/// survived, and every reader of the rows takes them as membership.
///
/// An excluded row is the athlete taking one attempt out of a route, the one
/// record among the match rows. A pair that survives keeps its row, and so its
/// exclusion. A pair that does not survive takes the exclusion with it, except
/// where `excluded` names the pair a regroup moved it to (`carried_choices`).
///
/// With `only`, the rows of the routes it names are written, and a row naming
/// one of their members under another route is deleted. Every other route's
/// rows are left as stored: a route outside it kept its members, its
/// representative and their measured rows.
fn write_activity_matches(
    conn: &Connection,
    groups: &[RouteGroup],
    matches: &HashMap<String, Vec<ActivityMatchInfo>>,
    only: Option<&HashSet<String>>,
    excluded: &HashSet<(String, String)>,
) -> SqlResult<()> {
    let in_scope = |route: &str| only.is_none_or(|routes| routes.contains(route));
    let groups: Vec<&RouteGroup> = groups.iter().filter(|g| in_scope(&g.group_id)).collect();
    let mut wanted: HashMap<(&str, &str), (f64, String)> = HashMap::new();
    for group in &groups {
        let route = group.group_id.as_str();
        let members: HashSet<&str> = group.activity_ids.iter().map(String::as_str).collect();
        for m in matches.get(&group.group_id).into_iter().flatten() {
            if members.contains(m.activity_id.as_str()) {
                wanted
                    .entry((route, m.activity_id.as_str()))
                    .or_insert_with(|| (m.match_percentage, m.direction.to_string()));
            }
        }
        for id in &group.activity_ids {
            wanted
                .entry((route, id.as_str()))
                .or_insert_with(|| (0.0, Direction::Same.to_string()));
        }
    }

    let stored: Vec<(String, String, f64, String)> = match only {
        None => {
            let mut stmt = conn.prepare(
                "SELECT route_id, activity_id, match_percentage, direction FROM activity_matches",
            )?;
            stmt.query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })?
            .collect::<SqlResult<_>>()?
        }
        Some(routes) => {
            let mut stmt = conn.prepare_cached(
                "SELECT route_id, activity_id, match_percentage, direction FROM activity_matches
                 WHERE route_id = ?1",
            )?;
            let mut stored = Vec::new();
            for route in routes {
                for row in stmt.query_map([route], |row| {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
                })? {
                    stored.push(row?);
                }
            }
            // A ride sits in one route, so a row naming one of these routes'
            // members under any other route is left from a route it left, and
            // is read here to be deleted with the rest.
            let mut elsewhere = conn.prepare_cached(
                "SELECT route_id, activity_id, match_percentage, direction FROM activity_matches
                 WHERE activity_id = ?1",
            )?;
            for group in &groups {
                for id in &group.activity_ids {
                    for row in elsewhere.query_map([id], |row| {
                        Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
                    })? {
                        let row: (String, String, f64, String) = row?;
                        if !routes.contains(&row.0) {
                            stored.push(row);
                        }
                    }
                }
            }
            stored
        }
    };
    let mut delete =
        conn.prepare("DELETE FROM activity_matches WHERE route_id = ? AND activity_id = ?")?;
    let mut update = conn.prepare(
        "UPDATE activity_matches SET match_percentage = ?, direction = ?
         WHERE route_id = ? AND activity_id = ?",
    )?;
    for (route, activity, percentage, direction) in &stored {
        match wanted.remove(&(route.as_str(), activity.as_str())) {
            None => {
                delete.execute(params![route, activity])?;
            }
            Some(want) if want.0 == *percentage && want.1 == *direction => {}
            Some((p, d)) => {
                update.execute(params![p, d, route, activity])?;
            }
        }
    }
    drop((delete, update));

    let mut insert = conn.prepare(
        "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
         VALUES (?, ?, ?, ?, ?)",
    )?;
    // Written in the routes' order, as the rows a regroup adds are read back.
    for group in groups {
        for id in &group.activity_ids {
            if let Some((p, d)) = wanted.remove(&(group.group_id.as_str(), id.as_str())) {
                let keep_out = excluded.contains(&(group.group_id.clone(), id.clone()));
                insert.execute(params![group.group_id, id, p, d, i64::from(keep_out)])?;
            }
        }
    }
    Ok(())
}

/// What a catalogue write may take as stored, so it reads and writes the rows
/// of the routes that moved and no other.
pub(crate) struct StoredCatalogue<'a> {
    /// The catalogue the stored rows hold, at the generation the write
    /// advances from.
    pub(crate) groups: &'a [RouteGroup],
    /// The routes whose match rows the write brings to the measured ones.
    /// Every other route kept its members and representative, so its rows
    /// stand; a route `groups` held and the write drops is deleted with them.
    pub(crate) rematched: &'a HashSet<String>,
    /// The activities whose stored track, and so signature, was replaced
    /// since `groups` were drawn.
    pub(crate) redrawn: &'a HashSet<String>,
}

/// Bring the stored route catalogue to `groups`, inside the caller's
/// transaction: the groups, the athlete's representative choices, the names of
/// dissolved routes, the route numbers, the match rows, the registry and the
/// rule the groups were made under, and what the write did to each route in
/// its history. The one group writer, `regroup::save_groups_to_db`, saves
/// through this whether a read or the background regroup ran it, and writes
/// only the rows the regroup changed. With `stored`, only the rows of the
/// routes that differ from it are read as well.
pub(super) fn write_group_catalogue(
    conn: &Connection,
    groups: &[RouteGroup],
    identity: &super::route_identity::RouteIdentity,
    matches: &HashMap<String, Vec<ActivityMatchInfo>>,
    match_config: &tracematch::MatchConfig,
    stored: Option<&StoredCatalogue<'_>>,
) -> SqlResult<()> {
    let held = super::route_hold::read_held(conn);
    // Read before the write replaces them: what the history compares with.
    let read_prior;
    let prior: &[RouteGroup] = match stored {
        Some(stored) => stored.groups,
        None => {
            read_prior = load_groups_from_db(conn);
            &read_prior
        }
    };
    let names_before = super::route_changes::typed_names(conn)?;
    let carried = carried_choices(conn, groups, stored.map(|s| s.groups), &held)?;
    write_route_groups(conn, groups, stored.map(|s| s.groups))?;
    let mut keep_pick = conn.prepare_cached(
        "UPDATE route_groups SET representative_chosen = 1
         WHERE id = ?1 AND representative_id = ?2",
    )?;
    for (route, representative) in identity.carried_picks() {
        keep_pick.execute(params![route, representative])?;
    }
    drop(keep_pick);
    let verdict = super::route_hold::judge_held(conn, &held, groups)?;
    let owed: HashSet<&str> = verdict.kept.iter().map(|r| r.id.as_str()).collect();

    // A name outlives its route only while the id survives. The remap keeps that
    // id, so this drops only the names of routes the regroup actually dissolved,
    // and a later mint that reissues the id does not inherit it.
    let live: HashSet<&str> = groups.iter().map(|g| g.group_id.as_str()).collect();
    let dissolved: Vec<String> = match stored {
        None => {
            let mut stmt = conn.prepare("SELECT route_id FROM route_names")?;
            stmt.query_map([], |row| row.get::<_, String>(0))?
                .filter(|id| {
                    !matches!(id, Ok(id) if live.contains(id.as_str()) || owed.contains(id.as_str()))
                })
                .collect::<SqlResult<_>>()?
        }
        Some(stored) => stored
            .groups
            .iter()
            .map(|g| g.group_id.clone())
            .filter(|id| !live.contains(id.as_str()))
            .chain(verdict.dissolved.iter().cloned())
            .collect(),
    };
    let mut delete_name = conn.prepare("DELETE FROM route_names WHERE route_id = ?")?;
    for id in &dissolved {
        delete_name.execute(params![id])?;
    }
    drop(delete_name);
    let mut carry_name =
        conn.prepare("INSERT OR IGNORE INTO route_names (route_id, custom_name) VALUES (?, ?)")?;
    for (route, name) in &carried.names {
        carry_name.execute(params![route, name])?;
    }
    drop(carry_name);
    mint_route_numbers(conn, groups, stored.map(|s| s.groups))?;

    let rewritten: Option<HashSet<String>> = stored.map(|stored| {
        let mut routes = stored.rematched.clone();
        routes.extend(
            stored
                .groups
                .iter()
                .map(|g| g.group_id.clone())
                .filter(|id| !live.contains(id.as_str())),
        );
        routes
    });
    write_activity_matches(conn, groups, matches, rewritten.as_ref(), &carried.excluded)?;
    super::route_changes::record_catalogue_on(conn, prior, &held, &verdict, groups, &names_before)?;

    if verdict.kept != held {
        super::route_hold::write_held(conn, &verdict.kept)?;
    }
    super::route_identity::write_identity(conn, identity)?;
    stamp_groups_match_rule(conn, match_config)
}

/// What the athlete set on routes a regroup absorbed, to carry onto the route
/// that took them.
struct CarriedChoices {
    /// A typed name for a route that has none, from the absorbed route that
    /// shares the most members with it.
    names: Vec<(String, String)>,
    /// Each (route, activity) pair whose exclusion moves with the activity.
    excluded: HashSet<(String, String)>,
}

/// Read, before the catalogue write replaces them, the stored typed names and
/// exclusions of routes `groups` took over. A group takes over a stored route
/// when it holds more than half of that route's members. An excluded activity
/// stays excluded in the group it moved to; a dissolved route's name goes to
/// the taking group that has none, the one sharing the most members winning
/// and the smaller id breaking a tie. A route whose members went to no group
/// carries nothing, so a reissued id inherits no name.
fn carried_choices(
    conn: &Connection,
    groups: &[RouteGroup],
    prior: Option<&[RouteGroup]>,
    held: &[super::route_hold::HeldRoute],
) -> SqlResult<CarriedChoices> {
    let mut carried = CarriedChoices {
        names: Vec::new(),
        excluded: HashSet::new(),
    };
    let mut stored_names: HashMap<String, String> = HashMap::new();
    let mut stmt = conn.prepare("SELECT route_id, custom_name FROM route_names")?;
    for row in stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))? {
        let (id, name): (String, String) = row?;
        stored_names.insert(id, name);
    }
    let mut excluded: Vec<(String, String)> = Vec::new();
    let mut stmt =
        conn.prepare("SELECT route_id, activity_id FROM activity_matches WHERE excluded = 1")?;
    for row in stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))? {
        excluded.push(row?);
    }
    if stored_names.is_empty() && excluded.is_empty() {
        return Ok(carried);
    }

    let mut members: HashMap<String, HashSet<String>> = HashMap::new();
    match prior {
        Some(prior) => {
            for group in prior {
                members.insert(
                    group.group_id.clone(),
                    group.activity_ids.iter().cloned().collect(),
                );
            }
        }
        None => {
            let mut stmt = conn.prepare("SELECT route_id, activity_id FROM activity_matches")?;
            for row in stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))? {
                let (route, activity): (String, String) = row?;
                members.entry(route).or_default().insert(activity);
            }
        }
    }
    // A route a wipe took has no stored members, but it still shares them with
    // whichever group took them.
    for route in held {
        members
            .entry(route.id.clone())
            .or_insert_with(|| route.members.iter().cloned().collect());
    }
    let home: HashMap<&str, usize> = groups
        .iter()
        .enumerate()
        .flat_map(|(i, g)| g.activity_ids.iter().map(move |id| (id.as_str(), i)))
        .collect();
    let live: HashSet<&str> = groups.iter().map(|g| g.group_id.as_str()).collect();
    // The group that holds more than half of a stored route, and how many.
    let taker = |route: &str| -> Option<(usize, usize)> {
        let held = members.get(route)?;
        let mut shared: HashMap<usize, usize> = HashMap::new();
        for id in held {
            if let Some(&i) = home.get(id.as_str()) {
                *shared.entry(i).or_default() += 1;
            }
        }
        shared
            .into_iter()
            .filter(|&(_, n)| n * 2 > held.len())
            .max_by_key(|&(i, n)| (n, std::cmp::Reverse(i)))
    };

    for (route, activity) in excluded {
        let Some(&i) = home.get(activity.as_str()) else {
            continue;
        };
        if groups[i].group_id != route && taker(&route).is_some_and(|(took, _)| took == i) {
            carried
                .excluded
                .insert((groups[i].group_id.clone(), activity));
        }
    }

    let mut best: HashMap<usize, (usize, &str)> = HashMap::new();
    for route in stored_names.keys().filter(|id| !live.contains(id.as_str())) {
        let Some((i, n)) = taker(route) else { continue };
        if stored_names.contains_key(&groups[i].group_id) {
            continue;
        }
        let better = match best.get(&i) {
            None => true,
            Some(&(m, id)) => n > m || (n == m && route.as_str() < id),
        };
        if better {
            best.insert(i, (n, route.as_str()));
        }
    }
    for (i, (_, route)) in best {
        carried
            .names
            .push((groups[i].group_id.clone(), stored_names[route].clone()));
    }
    Ok(carried)
}

impl PersistentEngine {
    // ========================================================================
    // Loading
    // ========================================================================

    /// Load route groups from database. A load that fails leaves the list
    /// the engine already holds.
    pub(super) fn load_groups(&mut self) -> SqlResult<()> {
        let held = std::mem::take(&mut self.groups);
        let loaded = self.read_groups();
        if loaded.is_err() {
            self.groups = held;
        }
        loaded
    }

    fn read_groups(&mut self) -> SqlResult<()> {
        // Before the rows: a commit landing between the two reads then leaves
        // this engine on newer groups under an older generation, which costs a
        // background regroup its write, never the other way about.
        self.group_generation = super::route_identity::read_group_generation(&self.db)?;

        // Scope the statement to release the borrow before load_route_names
        {
            let mut stmt = self.db.prepare(
                "SELECT id, representative_id, activity_ids,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                        activity_ids_blob
                 FROM route_groups ORDER BY activity_count DESC, id",
            )?;

            self.groups = stmt
                .query_map([], decode_group_row)?
                .filter_map(|r| match r {
                    Ok(v) => Some(v),
                    Err(e) => {
                        log::warn!("Skipping malformed row during group loading: {:?}", e);
                        None
                    }
                })
                .collect();
        }

        // Load custom names and apply to groups
        self.load_route_names()?;

        // Load activity matches
        self.load_activity_matches()?;

        // If we have groups but no match info, force recompute to populate match percentages
        // This handles databases created before match percentage tracking was added
        let groups_count = self.groups.len();
        let matches_count = self.activity_matches.len();
        log::info!(
            "veloqrs: load_groups: {} groups, {} activity_matches entries",
            groups_count,
            matches_count
        );

        if !self.groups.is_empty() && self.activity_matches.is_empty() {
            log::info!(
                "veloqrs: Forcing groups recompute: groups exist but activity_matches is empty"
            );
            self.set_groups_dirty(true);
        } else if groups_match_rule_changed(&self.db, &self.match_config) {
            log::info!(
                "veloqrs: Forcing groups recompute: the match rule changed since they were made"
            );
            self.set_groups_dirty(true);
        } else if has_ungrouped_usable_signature(&self.db, &self.groups)? {
            if !self.groups_dirty {
                self.set_groups_dirty(true);
            }
        } else {
            self.set_groups_dirty(false);
        }

        // The stamps and the backfill are this pass's writes and share one
        // transaction. Each statement otherwise commits on its own, and most of
        // them change nothing, so a library paid one commit per member at every
        // launch and every adopt. Each is idempotent: a pass that rolls back is
        // made again by the next load.
        //
        // Backfill: ensure every group member has an activity_matches DB entry.
        // The grouping algorithm uses Union-Find which adds members transitively,
        // but only records match info for directly compared pairs.
        //
        // One prepared insert per member, not a probe and an insert. The key is
        // `(route_id, activity_id)`, so `OR IGNORE` leaves a row that already
        // carries a real percentage exactly where it was, and `changes()` is
        // the count the probe used to produce. This runs at launch and again
        // after every apply.
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        if !self.groups.is_empty() {
            stamp_groups_match_rule_if_absent(&tx, &self.match_config)?;
        }
        stamp_signatures_matcher_revision_if_empty(&tx)?;
        let mut backfilled = 0u32;
        if let Ok(mut stmt) = tx.prepare(
            "INSERT OR IGNORE INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES (?, ?, 0.0, 'same')",
        ) {
            for group in &self.groups {
                for activity_id in &group.activity_ids {
                    backfilled += stmt
                        .execute(rusqlite::params![&group.group_id, activity_id])
                        .unwrap_or(0) as u32;
                }
            }
        }
        tx.commit()?;
        if backfilled > 0 {
            // Reload matches to include the new entries
            self.load_activity_matches()?;
            log::info!(
                "veloqrs: Backfilled {} missing activity_matches entries from group member lists",
                backfilled
            );
        }

        // One-time migration: compute real AMD-based match percentages for
        // databases where all values are 0.0 (pre-fix data). Gated by a
        // schema_info flag so it runs exactly once per install.
        let already_migrated = schema_info::get(&self.db, "match_pct_backfilled_v1")
            .ok()
            .flatten()
            .is_some();

        if !already_migrated && !self.activity_matches.is_empty() {
            let rep_ids: std::collections::HashSet<&str> = self
                .groups
                .iter()
                .map(|g| g.representative_id.as_str())
                .collect();

            let has_any_nonzero = self
                .activity_matches
                .values()
                .flat_map(|matches| matches.iter())
                .any(|m| !rep_ids.contains(m.activity_id.as_str()) && m.match_percentage > 0.0);

            if !has_any_nonzero {
                log::info!(
                    "veloqrs: [migration] All non-representative match percentages are 0.0, \
                     running one-time AMD recalculation"
                );
                self.activity_matches = self.recalculate_match_percentages_from_tracks(None, None);
                match self.persist_match_percentages(None) {
                    Ok(()) => {
                        let _ = schema_info::set(&self.db, "match_pct_backfilled_v1", "1");
                    }
                    Err(e) => {
                        log::error!(
                            "veloqrs: [migration] Failed to persist match percentages: {}",
                            e
                        );
                    }
                }
            } else {
                let _ = schema_info::set(&self.db, "match_pct_backfilled_v1", "1");
            }
        }

        Ok(())
    }

    /// Number any group that has no number yet, then put every group's
    /// shown name on it.
    fn load_route_names(&mut self) -> SqlResult<()> {
        mint_route_numbers(&self.db, &self.groups, None)?;
        self.apply_route_names()
    }

    /// Put each group's shown name on the in-memory groups, in the current
    /// route word, and drop cached groups that carry the previous one.
    pub(crate) fn apply_route_names(&mut self) -> SqlResult<()> {
        let route_word = get_route_word();
        let names = route_display_names(&self.db, &route_word)?;
        for group in &mut self.groups {
            group.custom_name = names.get(&group.group_id).cloned();
        }
        self.route_names_word = route_word;
        Ok(())
    }

    /// Put the shown name on each group `prior` did not hold, the ids a save
    /// has just numbered. Every other group carries the name it was held
    /// under, so a change of route word since then names them all again.
    #[cfg(test)]
    fn apply_route_names_to_new(&mut self, prior: &[RouteGroup]) -> SqlResult<()> {
        let route_word = get_route_word();
        if route_word != self.route_names_word {
            return self.apply_route_names();
        }
        let held: HashSet<&str> = prior.iter().map(|g| g.group_id.as_str()).collect();
        let fresh: Vec<&str> = self
            .groups
            .iter()
            .map(|g| g.group_id.as_str())
            .filter(|id| !held.contains(id))
            .collect();
        if fresh.is_empty() {
            return Ok(());
        }
        let names = route_display_names_for(&self.db, &route_word, &fresh)?;
        for group in &mut self.groups {
            if !held.contains(group.group_id.as_str()) {
                group.custom_name = names.get(&group.group_id).cloned();
            }
        }
        Ok(())
    }

    // ========================================================================
    // Route Groups
    // ========================================================================

    /// How tightly rides group into routes, and the two settings rows behind
    /// it, in one place.
    ///
    /// The grouping is recomputed only when `groups_dirty` is set, and until
    /// this existed that flag was set by the activity ingestion paths alone.
    /// So the rule could change and the groups it made would stand until an
    /// unrelated import happened to dirty them. Guarded on equality for the
    /// same reason `set_section_config` is: re-sending the value already held
    /// is not a reason to regroup a whole library.
    pub fn set_match_strictness(
        &mut self,
        min_match_pct: f64,
        endpoint_threshold: f64,
    ) -> SqlResult<()> {
        if self.match_config.min_match_percentage == min_match_pct
            && self.match_config.endpoint_threshold == endpoint_threshold
        {
            return Ok(());
        }
        // Both rows go in one transaction and the rule is adopted only after
        // it commits, so memory and disk never differ and a failed write
        // leaves the rule and the groups as they were.
        let rows = [
            (
                crate::persistence::settings_keys::MATCH_MIN_MATCH_PCT.to_string(),
                min_match_pct.to_string(),
            ),
            (
                crate::persistence::settings_keys::MATCH_ENDPOINT_THRESHOLD.to_string(),
                endpoint_threshold.to_string(),
            ),
        ];
        self.set_settings(&rows)?;
        self.adopt_match_strictness(min_match_pct, endpoint_threshold);
        Ok(())
    }

    /// Put a strictness into effect in memory, for every path that changes
    /// it: the setter and a restored record. Answers whether it differed from
    /// the one in force; an equal one changes nothing.
    pub(crate) fn adopt_match_strictness(
        &mut self,
        min_match_pct: f64,
        endpoint_threshold: f64,
    ) -> bool {
        if self.match_config.min_match_percentage == min_match_pct
            && self.match_config.endpoint_threshold == endpoint_threshold
        {
            return false;
        }
        // Groups from before the rule was stamped were made under the rule
        // being replaced, and that has to be on record before it goes.
        if let Err(e) = stamp_groups_match_rule_if_absent(&self.db, &self.match_config) {
            log::warn!("veloqrs: [adopt_match_strictness] stamp failed: {}", e);
        }
        self.match_config.min_match_percentage = min_match_pct;
        self.match_config.endpoint_threshold = endpoint_threshold;
        self.set_groups_dirty(true);
        true
    }

    /// The strictness in force, as `(min_match_percentage, endpoint_threshold)`.
    pub fn match_strictness(&self) -> (f64, f64) {
        (
            self.match_config.min_match_percentage,
            self.match_config.endpoint_threshold,
        )
    }

    /// Whether the grouping is waiting to be recomputed.
    #[doc(hidden)]
    pub fn groups_are_dirty(&self) -> bool {
        self.groups_dirty
    }

    /// Get route groups, recomputing if dirty.
    pub fn get_groups(&mut self) -> &[RouteGroup] {
        if self.groups_dirty {
            self.recompute_groups();
        }
        if self.route_names_word != get_route_word()
            && let Err(error) = self.apply_route_names()
        {
            log::warn!("[get_groups] route names: {error}");
        }
        &self.groups
    }

    /// Reload groups from DB (e.g. after the background thread saved fresh
    /// groups). Clears the dirty flag so the next `get_groups()` won't
    /// re-trigger a synchronous recompute.
    pub fn reload_groups_from_db(&mut self) {
        if let Err(e) = self.load_groups_with_registry() {
            log::warn!("[reload_groups_from_db] Failed: {}", e);
        }
    }

    /// Adopt the groups and registry a background regroup has just committed,
    /// leaving a regroup that is owed still owed. The flag cannot tell the
    /// regroup this run answered from a store made while it ran, so it stays
    /// set and the next read regroups over the adopted catalogue.
    ///
    /// Every way a worker's commit reaches the engine ends here, so this is
    /// where readers are told the catalogue changed. The announcement is
    /// queued, and the reader it wakes reads through the lock this hold has.
    pub(crate) fn adopt_committed_groups(&mut self) {
        let dirty = self.groups_dirty;
        self.reload_groups_from_db();
        // Re-asserting a flag that was already set invalidates nothing new, so
        // the epoch stays where it was: a run reads a moved epoch as a store.
        self.groups_dirty = dirty;
        GROUPS_ANNOUNCED_IN_HOLD.store(super::engine_access_epoch(), Ordering::Release);
        crate::observer::notify(crate::observer::Announcement::GroupsChanged);
    }

    /// Adopt the groups a finished detection run or regroup pass left in the
    /// database. The grouping stays owed when the run could not commit its
    /// regroup, and when anything marked it stale after the run captured
    /// `epoch_at_spawn`: the run grouped the library as it stood at spawn, so a
    /// store made since is in no route yet.
    ///
    /// The lock take has already followed a commit made off the engine, so a
    /// generation that matches the database's has nothing left to load. A flag
    /// that stays set keeps its epoch: a regroup still in flight reads a moved
    /// epoch as a store, and re-asserting the flag stores nothing.
    pub(crate) fn adopt_run_groups(&mut self, regroup_owed: bool, epoch_at_spawn: u64) {
        let owed = regroup_owed || self.groups_dirty_epoch != epoch_at_spawn;
        if !regroup_owed {
            self.moved_tracks.retain(|_, epoch| *epoch > epoch_at_spawn);
        }
        let was_owed = self.groups_dirty;
        let current = super::route_identity::read_group_generation(&self.db)
            .is_ok_and(|generation| generation == self.group_generation);
        if !current {
            self.adopt_committed_groups();
        }
        if owed && was_owed {
            self.groups_dirty = true;
        } else {
            self.set_groups_dirty(owed);
        }
        // A lock take that followed the commit in an earlier hold announced the
        // new groups with the regroup still owed, and a reader it woke may have
        // read the flag between the two holds. Clearing it is a change that
        // reader has not seen. An announcement in this hold is read after it.
        if current
            && was_owed
            && !self.groups_dirty
            && GROUPS_ANNOUNCED_IN_HOLD.load(Ordering::Acquire) != super::engine_access_epoch()
        {
            crate::observer::notify(crate::observer::Announcement::GroupsChanged);
        }
    }

    /// Adopt a group write committed on another connection that no caller
    /// adopted, as when the cutover's wait gives up and its detect commits
    /// afterwards. The engine lock runs this before handing the engine to any
    /// caller once such a write has committed, so no reader acts on the groups
    /// that commit replaced. A write runs it again where a commit can land
    /// inside the same lock hold.
    pub(crate) fn follow_committed_groups(&mut self) {
        match super::route_identity::read_group_generation(&self.db) {
            Ok(generation) if generation != self.group_generation => {
                self.adopt_committed_groups();
            }
            Ok(_) => {}
            Err(e) => {
                log::warn!(
                    "veloqrs: [follow_committed_groups] generation read failed: {}",
                    e
                );
                // Unread, so the next lock take tries again.
                super::route_identity::note_group_commit_off_engine();
            }
        }
    }

    /// Load route groups and the registry that assigns their stable ids.
    pub(super) fn load_groups_with_registry(&mut self) -> SqlResult<()> {
        self.load_groups()?;
        if !self.route_identity_restore() {
            self.route_identity_reseed();
        }
        Ok(())
    }

    /// Regroup the library through the one group writer the background
    /// regroup runs, over the catalogue this engine holds, and adopt what it
    /// committed. A pool too unreadable to group keeps the routes and settles
    /// the flag, so the next read does not group it again; a save that could
    /// not commit leaves the regroup owed.
    fn recompute_groups(&mut self) {
        let started = std::time::Instant::now();
        // A background regroup can commit after the adopt meant for it, as the
        // cutover's detect does once its wait has given up. Grouping over the
        // groups that commit replaced would be refused, so the regroup starts
        // from the commit.
        self.follow_committed_groups();
        let prior = self.groups.clone();
        let moved_tracks: HashSet<String> = self.moved_tracks.keys().cloned().collect();
        let reach = Arc::clone(&self.spatial_index);
        let held = super::regroup::HeldCatalogue {
            groups: &prior,
            generation: self.group_generation,
            moved_tracks: &moved_tracks,
            reach: &reach,
        };
        let (_, save) = super::regroup::recompute_and_save_groups(
            &self.db,
            super::engine_install(),
            &self.match_config,
            &held,
        );
        // The writer rebuilds signatures an earlier matcher built.
        self.signature_cache.clear();
        match save {
            super::regroup::GroupSave::Committed => {
                self.reload_groups_from_db();
                self.set_groups_dirty(false);
                self.moved_tracks.clear();
                // A route regroup moves no section badge, so only the sections
                // a write marked since the last pass are rewritten, as the
                // worker's swap does.
                if let Err(e) = self.recompute_owed_indicators() {
                    log::warn!(
                        "veloqrs: [recompute_groups] Indicator recomputation failed: {}",
                        e
                    );
                }
            }
            super::regroup::GroupSave::Refused => self.set_groups_dirty(false),
            super::regroup::GroupSave::Superseded => self.reload_groups_from_db(),
            super::regroup::GroupSave::Kept => self.set_groups_dirty(true),
        }
        log::info!(
            "[RUST: PERF] recompute_groups: {}ms ({save:?})",
            started.elapsed().as_millis()
        );
    }

    /// Recalculate match percentages using original GPS tracks instead of simplified signatures.
    /// Uses AMD (Average Minimum Distance) for accurate track comparison.
    /// Recompute match percentages against each group's representative.
    ///
    /// `only_group` narrows the work to one group, which is what a tap that
    /// chooses a representative needs: the other groups' representatives have
    /// not moved, so their percentages cannot have changed. `None` does the whole
    /// library, which is what regrouping needs. Without the filter, choosing a
    /// representative for one route loaded and compared every track in every
    /// group, on the JS thread and under the write lock.
    fn recalculate_match_percentages_from_tracks(
        &self,
        only_group: Option<&str>,
        representative_override: Option<&str>,
    ) -> HashMap<String, Vec<ActivityMatchInfo>> {
        let scope = only_group.map(|id| HashSet::from([id.to_string()]));
        measure_match_percentages(
            &self.groups,
            &self.activity_matches,
            &self.match_config,
            |id| self.load_gps_track_from_db(id),
            scope.as_ref(),
            &HashMap::new(),
            representative_override,
        )
    }

    /// Write in-memory match percentages back to SQLite.
    /// Writes every match value, including a drop to zero and the representative's self-match.
    ///
    /// `only_group` matches the recompute above: write back what was just
    /// recalculated and nothing else. One transaction, not one per row: every
    /// `UPDATE` used to autocommit, which is a disk sync each, on a user tap.
    fn persist_match_percentages(&self, only_group: Option<&str>) -> SqlResult<()> {
        super::begin_write_txn(&self.db)?;
        let result = self.write_match_percentages(only_group);
        match result {
            Ok(updated) => {
                super::commit_write_txn(&self.db)?;
                if updated > 0 {
                    log::info!("veloqrs: Persisted {} match percentages to DB", updated);
                }
                Ok(())
            }
            Err(e) => {
                // A partial write would leave percentages disagreeing with the
                // representative they were measured against.
                super::rollback_write_txn(&self.db);
                Err(e)
            }
        }
    }

    fn write_match_percentages(&self, only_group: Option<&str>) -> SqlResult<u32> {
        let mut stmt = self.db.prepare(
            "UPDATE activity_matches SET match_percentage = ?, direction = ?
             WHERE route_id = ? AND activity_id = ?",
        )?;
        let mut updated = 0u32;
        for (route_id, matches) in &self.activity_matches {
            if let Some(id) = only_group
                && route_id != id
            {
                continue;
            }
            for m in matches {
                updated += stmt.execute(params![
                    m.match_percentage,
                    m.direction.to_string(),
                    route_id,
                    m.activity_id
                ])? as u32;
            }
        }
        Ok(updated)
    }

    /// Write the whole catalogue from memory, every row compared with the one
    /// stored.
    #[cfg(test)]
    pub(super) fn save_groups(&mut self) -> SqlResult<()> {
        self.save_catalogue(None)
    }

    /// Write the catalogue from memory. With `stored`, only the rows of the
    /// routes that differ from it are read and written, and the route-line
    /// layer is patched rather than drawn again.
    #[cfg(test)]
    fn save_catalogue(&mut self, stored: Option<&StoredCatalogue<'_>>) -> SqlResult<()> {
        // The catalogue write below must be atomic: a failure mid-way would
        // otherwise leave the groups and their match rows disagreeing.
        super::begin_write_txn(&self.db)?;

        let result = (|| -> SqlResult<u64> {
            write_group_catalogue(
                &self.db,
                &self.groups,
                &self.route_identity,
                &self.activity_matches,
                &self.match_config,
                stored,
            )?;

            // Advanced without a compare: this write replaces the whole
            // catalogue from memory, so a background commit landing since the
            // engine last followed is overwritten along with its generation,
            // and memory and the database agree again.
            let before = super::route_identity::read_group_generation(&self.db)?;
            let generation = super::route_identity::advance_group_generation(&self.db)?;
            match stored {
                Some(stored) => {
                    super::route_lines::patch(&self.db, before, &self.groups, stored.redrawn)?
                }
                None => {
                    super::route_lines::rebuild(&self.db)?;
                }
            }
            Ok(generation)
        })();

        let committed = match result {
            Ok(generation) => super::commit_write_txn(&self.db).map(|()| generation),
            Err(error) => {
                super::rollback_write_txn(&self.db);
                Err(error)
            }
        };
        match committed {
            Ok(generation) => {
                self.group_generation = generation;
                self.route_identity.clear_carried_picks();
                // The held map is the seed the next measurement starts from, so
                // it keeps only the rows the save wrote.
                let members: HashMap<&str, HashSet<&str>> = self
                    .groups
                    .iter()
                    .map(|g| {
                        let ids = g.activity_ids.iter().map(String::as_str).collect();
                        (g.group_id.as_str(), ids)
                    })
                    .collect();
                let held: HashMap<String, Vec<ActivityMatchInfo>> =
                    std::mem::take(&mut self.activity_matches)
                        .into_iter()
                        .filter_map(|(route_id, mut rows)| {
                            let ids = members.get(route_id.as_str())?;
                            rows.retain(|m| ids.contains(m.activity_id.as_str()));
                            Some((route_id, rows))
                        })
                        .collect();
                self.activity_matches = held;
                // A group this save numbered is shown under that number at once,
                // not only after the next load. The save has committed either way.
                let named = match stored {
                    Some(stored) => self.apply_route_names_to_new(stored.groups),
                    None => self.apply_route_names(),
                };
                if let Err(error) = named {
                    log::warn!("[save_groups] route names: {error}");
                }
                Ok(())
            }
            Err(e) => Err(e),
        }
    }

    // ========================================================================
    // Group Queries
    // ========================================================================

    /// Get group summaries for the routes screen, from the one assembly the
    /// pooled read uses. A group's sports come from `activities` and fall back
    /// to `activity_metrics`, so they are known from ingest, before metrics.
    pub fn get_group_summaries(&self) -> Vec<GroupSummary> {
        pooled::group_summaries(&self.db)
    }

    // ========================================================================
    // Representative Routes
    // ========================================================================

    /// The stored representative's own track for a route group.
    pub fn get_representative_route(&self, group_id: &str) -> Option<Vec<GpsPoint>> {
        pooled::representative_route(&self.db, group_id)
    }

    // ========================================================================
    // Route Names
    // ========================================================================

    /// Whether a route other than `route_id` is shown under `name`, typed or
    /// numbered. Every write of a route name asks this one question.
    pub(crate) fn route_name_shown_by_another(
        &self,
        route_id: &str,
        name: &str,
    ) -> rusqlite::Result<bool> {
        Ok(route_display_names(&self.db, &get_route_word())?
            .into_iter()
            .any(|(id, shown)| id != route_id && shown == name))
    }

    /// Set the name the athlete typed for a route. `None`, or the route's own
    /// numbered label in the current language, clears it, so the route is
    /// shown under its number again and that label follows the language.
    ///
    /// A name another route is shown under, typed or numbered, is
    /// refused and changes nothing, so no two routes read alike. A name for a
    /// route the catalogue does not hold is refused as not found, since a
    /// regroup may have dissolved the id while the rename was open.
    pub fn set_route_name(
        &mut self,
        route_id: &str,
        name: Option<&str>,
    ) -> Result<(), RouteNameError> {
        let route_word = get_route_word();
        if name.is_some() {
            let catalogued: Option<i64> = self
                .db
                .query_row(
                    "SELECT 1 FROM route_groups WHERE id = ?",
                    params![route_id],
                    |row| row.get(0),
                )
                .optional()?;
            if catalogued.is_none() {
                return Err(RouteNameError::NotFound(route_id.to_string()));
            }
        }
        let number: Option<u32> = self
            .db
            .query_row(
                "SELECT number FROM route_numbers WHERE route_id = ?",
                params![route_id],
                |row| row.get(0),
            )
            .optional()?;
        // A name reading as the route word and a number is a number label:
        // it clears for the route's own number and is refused for any other,
        // held or not, so clearing a typed name can never show two alike.
        let name = match name.and_then(|n| label_number(n, &route_word).map(|v| (n, v))) {
            Some((n, label)) => {
                if number != Some(label) {
                    return Err(RouteNameError::Taken(n.to_string()));
                }
                None
            }
            None => name,
        };
        if let Some(name) = name {
            let taken = route_display_names(&self.db, &route_word)?
                .into_iter()
                .any(|(id, shown)| id != route_id && shown == name);
            if taken {
                return Err(RouteNameError::Taken(name.to_string()));
            }
        }
        let typed = name;
        let tx = super::WriteTxn::begin(&self.db)?;
        let before: Option<String> = tx
            .query_row(
                "SELECT custom_name FROM route_names WHERE route_id = ?",
                params![route_id],
                |row| row.get(0),
            )
            .optional()?;
        match typed {
            Some(name) => {
                tx.execute(
                    "INSERT OR REPLACE INTO route_names (route_id, custom_name) VALUES (?, ?)",
                    params![route_id, name],
                )?;
            }
            None => {
                tx.execute(
                    "DELETE FROM route_names WHERE route_id = ?",
                    params![route_id],
                )?;
            }
        }
        if before.as_deref() != typed {
            super::route_changes::write_athlete_change_on(
                &tx,
                route_id,
                super::route_changes::KIND_RENAMED,
                serde_json::json!({"name": {"before": before, "after": typed}}),
            )?;
        }
        tx.commit()?;
        let shown = match typed {
            Some(name) => Some(name.to_string()),
            None => route_display_names_for(&self.db, &route_word, &[route_id])?.remove(route_id),
        };
        if let Some(group) = self.groups.iter_mut().find(|g| g.group_id == route_id) {
            group.custom_name = shown;
        }
        Ok(())
    }

    /// The name every route is shown under, keyed by route. Test accessor:
    /// the regroup names only the routes it numbered.
    #[doc(hidden)]
    pub fn get_all_route_names(&self) -> HashMap<String, String> {
        pooled::all_route_names(&self.db)
    }

    // ========================================================================
    // Route Activity Exclusion
    // ========================================================================

    /// Set the `excluded` flag on a route's `activity_matches` row. A call
    /// that matches no row is refused.
    fn set_route_exclusion(
        &mut self,
        route_id: &str,
        activity_id: &str,
        excluded: bool,
    ) -> Result<(), String> {
        let tx = super::WriteTxn::begin(&self.db)
            .map_err(|e| format!("Failed to set the route exclusion: {e}"))?;
        let changed = tx
            .execute(
                "UPDATE activity_matches SET excluded = ? WHERE route_id = ? AND activity_id = ?",
                params![i64::from(excluded), route_id, activity_id],
            )
            .map_err(|e| format!("Failed to set the route exclusion: {e}"))?;
        if changed == 0 {
            return Err(format!(
                "Route {route_id} holds no match of activity {activity_id} to change"
            ));
        }
        let (kind, side) = if excluded {
            (super::route_changes::KIND_EXCLUDED, "activities_out")
        } else {
            (super::route_changes::KIND_INCLUDED, "activities_in")
        };
        super::route_changes::write_athlete_change_on(
            &tx,
            route_id,
            kind,
            serde_json::json!({ side: [activity_id] }),
        )
        .map_err(|e| format!("Failed to record the route exclusion: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to set the route exclusion: {e}"))?;
        Ok(())
    }

    /// Exclude an activity from a route's analysis.
    pub fn exclude_activity_from_route(
        &mut self,
        route_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        self.set_route_exclusion(route_id, activity_id, true)
    }

    /// Re-include a previously excluded activity in a route's analysis.
    pub fn include_activity_in_route(
        &mut self,
        route_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        self.set_route_exclusion(route_id, activity_id, false)
    }

    /// Get activity IDs that are excluded from a route.
    pub fn get_excluded_route_activity_ids(&self, route_id: &str) -> Vec<String> {
        pooled::excluded_route_activity_ids(&self.db, route_id)
    }
}

impl PersistentEngine {
    /// The routes each section's activities are grouped into, from the
    /// junction join, for a batch of sections in one statement. `DISTINCT`
    /// because the junction is keyed per pass, and an exclusion on either
    /// table keeps its row out, and a group under the routes list's floor is
    /// not a route. A section on no route is absent from the map.
    pub fn route_ids_for_sections(&self, section_ids: &[String]) -> HashMap<String, Vec<String>> {
        pooled::route_ids_for_sections(&self.db, section_ids)
    }

    /// The visible sections a route's activities pass through, from the same join.
    pub fn section_ids_for_route(&self, route_id: &str) -> Vec<String> {
        pooled::section_ids_for_route(&self.db, route_id)
    }
}

#[cfg(test)]
mod tests {
    /// A signature whose points blob will not decode is left out of the
    /// polylines and the failure is logged, as the lock-holding read does.
    #[test]
    fn an_undecodable_signature_is_skipped_out_loud() {
        crate::test_log::capturing();
        let engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES ('garbled-sig', 'Ride', 0, 0, 0, 0)",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO signatures (activity_id, points, start_point_lat, start_point_lng,
                                         end_point_lat, end_point_lng, total_distance, point_count)
                 VALUES ('garbled-sig', x'ff', 0, 0, 0, 0, 0, 2)",
                [],
            )
            .unwrap();
        let out = super::pooled::representative_polylines(&engine.db, &["garbled-sig"]);
        assert!(out.is_empty());
        let said = crate::test_log::errors_with("signatures garbled-sig");
        assert_eq!(said.len(), 1, "{said:?}");
    }

    use rusqlite::params;

    use super::{PersistentEngine, mint_order};
    use tracematch::GpsPoint;

    fn stored_names(engine: &PersistentEngine) -> Vec<(String, String)> {
        let mut rows: Vec<(String, String)> = engine.get_all_route_names().into_iter().collect();
        rows.sort();
        rows
    }

    /// Scenario: the groups table cannot be read when the groups are loaded again.
    /// Expected behaviour: the load reports the failure and the engine keeps the
    /// groups it already held, so the route list does not empty.
    #[test]
    fn a_failed_group_load_keeps_the_groups_already_held() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
                 VALUES ('r_1', 'rep_r_1', '[\"a\"]', 'Walk')",
                [],
            )
            .unwrap();
        engine.load_groups().unwrap();
        assert_eq!(engine.groups.len(), 1);

        engine
            .db
            .execute("ALTER TABLE route_groups RENAME TO route_groups_away", [])
            .unwrap();
        assert!(engine.load_groups().is_err());
        assert_eq!(engine.groups.len(), 1);
    }

    /// Scenario: the athlete typed "Walk Route 2" on one loop while another
    /// holds "Route 2", then the groups are loaded twice with a third unnamed
    /// group arriving between the loads.
    /// Expected behaviour: both stored names are untouched, the new group
    /// takes neither number, and the second load changes nothing.
    #[test]
    fn loading_groups_keeps_a_typed_sport_prefixed_name() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["r_1", "r_2"] {
            engine
                .db
                .execute(
                    "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
                 VALUES (?, ?, '[\"a\"]', 'Walk')",
                    params![id, format!("rep_{id}")],
                )
                .unwrap();
        }
        for (id, name) in [("r_1", "Walk Route 2"), ("r_2", "Route 2")] {
            engine
                .db
                .execute(
                    "INSERT INTO route_names (route_id, custom_name) VALUES (?, ?)",
                    params![id, name],
                )
                .unwrap();
        }

        engine.load_groups().unwrap();
        let stored = engine.get_all_route_names();
        assert_eq!(stored.get("r_1").map(String::as_str), Some("Walk Route 2"));
        assert_eq!(stored.get("r_2").map(String::as_str), Some("Route 2"));

        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('r_3', 'rep_r_3', '[\"a\"]', 'Walk')",
                [],
            )
            .unwrap();
        engine.load_groups().unwrap();
        let with_third = stored_names(&engine);
        let third = with_third
            .iter()
            .find(|(id, _)| id == "r_3")
            .map(|(_, name)| name.as_str())
            .expect("the third group is named");
        assert_ne!(third, "Route 2");
        assert_ne!(third, "Walk Route 2");
        assert_eq!(
            with_third.iter().filter(|(_, name)| name == third).count(),
            1
        );

        engine.load_groups().unwrap();
        assert_eq!(stored_names(&engine), with_third);
        assert_eq!(
            engine.get_all_route_names().get("r_1").map(String::as_str),
            Some("Walk Route 2")
        );
    }

    /// Scenario: three numbered routes, the third typed as "Hill climb", then
    /// the first is renamed to "Route 3", to an unheld "Route 9", and to its
    /// own label, and finally the third's typed name is cleared.
    /// Expected behaviour: a number label that is not the route's own is
    /// refused as taken and changes nothing, its own label clears the typed
    /// name, and after clearing no two routes are shown alike.
    #[test]
    fn a_typed_number_label_is_refused_unless_it_is_the_routes_own() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["r_1", "r_2", "r_3"] {
            engine
                .db
                .execute(
                    "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
                 VALUES (?, ?, '[\"a\"]', 'Ride')",
                    params![id, format!("rep_{id}")],
                )
                .unwrap();
        }
        engine.load_groups().unwrap();
        let word = super::get_route_word();
        let own = |engine: &PersistentEngine, id: &str| -> String {
            let n: u32 = engine
                .db
                .query_row(
                    "SELECT number FROM route_numbers WHERE route_id = ?",
                    params![id],
                    |row| row.get(0),
                )
                .unwrap();
            super::numbered_label(&word, n)
        };
        let typed_name_stored = |engine: &PersistentEngine, id: &str| -> bool {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM route_names WHERE route_id = ?",
                    params![id],
                    |row| row.get::<_, u32>(0),
                )
                .unwrap()
                > 0
        };
        let third_label = own(&engine, "r_3");
        engine.set_route_name("r_3", Some("Hill climb")).unwrap();

        assert_eq!(
            engine.set_route_name("r_1", Some(&third_label)),
            Err(super::RouteNameError::Taken(third_label.clone()))
        );
        let unheld = super::numbered_label(&word, 9);
        assert_eq!(
            engine.set_route_name("r_1", Some(&unheld)),
            Err(super::RouteNameError::Taken(unheld.clone()))
        );
        assert!(!typed_name_stored(&engine, "r_1"));

        let first_label = own(&engine, "r_1");
        engine.set_route_name("r_1", Some(&first_label)).unwrap();
        assert!(!typed_name_stored(&engine, "r_1"));

        engine.set_route_name("r_3", None).unwrap();
        let mut shown: Vec<String> = ["r_1", "r_2", "r_3"]
            .iter()
            .map(|id| {
                engine
                    .get_all_route_names()
                    .remove(*id)
                    .unwrap_or_else(|| own(&engine, id))
            })
            .collect();
        shown.sort();
        shown.dedup();
        assert_eq!(shown.len(), 3);
    }

    /// Scenario: a rename sheet stays open while a regroup dissolves its route, so
    /// the id it names is no longer in the catalogue.
    /// Expected behaviour: the name is refused and no row keeps it.
    #[test]
    fn a_name_for_a_route_that_no_longer_exists_is_refused() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        assert_eq!(
            engine.set_route_name("r_999", Some("Weir circuit")),
            Err(super::RouteNameError::NotFound("r_999".to_string()))
        );
        let stored: u32 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM route_names WHERE route_id = 'r_999'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored, 0);
    }

    #[test]
    fn renaming_a_warmed_group_updates_its_next_detail_read() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('r1', 'a1', '[\"a1\"]', 'Ride')",
                [],
            )
            .unwrap();
        assert_eq!(
            super::pooled::group_by_id(&engine.db, "r1")
                .unwrap()
                .custom_name,
            None
        );

        engine.set_route_name("r1", Some("Morning loop")).unwrap();

        assert_eq!(
            super::pooled::group_by_id(&engine.db, "r1")
                .unwrap()
                .custom_name
                .as_deref(),
            Some("Morning loop")
        );
    }

    #[test]
    fn loading_groups_drops_a_warmed_group_from_the_prior_generation() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('r1', 'a1', '[\"a1\"]', 'Ride')",
                [],
            )
            .unwrap();
        assert!(super::pooled::group_by_id(&engine.db, "r1").is_some());
        engine
            .db
            .execute("DELETE FROM route_groups WHERE id = 'r1'", [])
            .unwrap();

        engine.load_groups().unwrap();

        assert!(super::pooled::group_by_id(&engine.db, "r1").is_none());
    }

    #[test]
    fn a_failed_group_save_keeps_the_prior_catalogue_and_a_retry_due() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let track: Vec<GpsPoint> = (0..12)
            .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect();
        engine
            .add_activity("a1".to_string(), track.clone(), "Ride".to_string())
            .unwrap();
        engine.get_groups();
        let before: Vec<Vec<String>> = engine
            .groups
            .iter()
            .map(|group| group.activity_ids.clone())
            .collect();
        let identity = engine.route_identity_blob();
        let route_id = engine.groups[0].group_id.clone();
        let stored_before: String = engine
            .db
            .query_row(
                "SELECT activity_ids FROM route_groups WHERE id = ?",
                [&route_id],
                |row| row.get(0),
            )
            .unwrap();
        engine
            .add_activity("a2".to_string(), track, "Ride".to_string())
            .unwrap();
        engine.db.commit_hook(Some(|| true)).unwrap();

        engine.recompute_groups();

        assert!(engine.groups_are_dirty());
        let after: Vec<Vec<String>> = engine
            .groups
            .iter()
            .map(|group| group.activity_ids.clone())
            .collect();
        assert_eq!(after, before);
        assert_eq!(engine.route_identity_blob(), identity);
        let stored_after: String = engine
            .db
            .query_row(
                "SELECT activity_ids FROM route_groups WHERE id = ?",
                [&route_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored_after, stored_before);
        engine.db.commit_hook(Some(|| false)).unwrap();
        assert!(
            engine
                .get_groups()
                .iter()
                .any(|group| group.activity_ids.contains(&"a2".to_string()))
        );
        assert!(!engine.groups_are_dirty());
    }

    #[test]
    fn a_removed_ride_is_dropped_from_its_stored_route_after_a_reload() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(id.to_string(), loop_track(), "Ride".to_string())
                .unwrap();
        }
        engine.get_groups();
        engine.remove_activity("a3").unwrap();
        // A process kill drops the in-memory dirty flag and the loaded groups.
        engine.set_groups_dirty(false);

        engine.load_groups().unwrap();

        assert!(engine.groups_are_dirty());
        assert!(
            engine
                .get_groups()
                .iter()
                .all(|group| !group.activity_ids.contains(&"a3".to_string()))
        );
    }

    fn loop_track() -> Vec<GpsPoint> {
        (0..12)
            .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect()
    }

    fn match_rows_naming(engine: &PersistentEngine, id: &str) -> i64 {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM activity_matches WHERE activity_id = ?",
                [id],
                |row| row.get(0),
            )
            .unwrap()
    }

    #[test]
    fn an_incremental_regroup_drops_a_removed_member_from_its_route() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(id.to_string(), loop_track(), "Ride".to_string())
                .unwrap();
        }
        assert_eq!(engine.get_groups().len(), 1);

        engine.remove_activity("a2").unwrap();
        engine
            .add_activity("a4".to_string(), loop_track(), "Ride".to_string())
            .unwrap();
        let groups = engine.get_groups().to_vec();

        assert_eq!(groups.len(), 1);
        let mut members = groups[0].activity_ids.clone();
        members.sort();
        assert_eq!(members, vec!["a1", "a3", "a4"]);
        let stored_count: i64 = engine
            .db
            .query_row(
                "SELECT activity_count FROM route_groups WHERE id = ?",
                [&groups[0].group_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored_count, 3);
        assert_eq!(match_rows_naming(&engine, "a2"), 0);
    }

    #[test]
    fn an_incremental_regroup_picks_a_new_representative_when_the_removed_one_held_the_role() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(id.to_string(), loop_track(), "Ride".to_string())
                .unwrap();
        }
        let removed = engine.get_groups()[0].representative_id.clone();

        engine.remove_activity(&removed).unwrap();
        engine
            .add_activity("a4".to_string(), loop_track(), "Ride".to_string())
            .unwrap();
        let groups = engine.get_groups().to_vec();

        assert_eq!(groups.len(), 1);
        assert_ne!(groups[0].representative_id, removed);
        assert!(
            groups[0]
                .activity_ids
                .contains(&groups[0].representative_id)
        );
        assert_eq!(match_rows_naming(&engine, &removed), 0);
    }

    #[test]
    fn regroup_replaces_a_warmed_groups_members() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let track: Vec<GpsPoint> = (0..12)
            .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect();
        engine
            .add_activity("a1".to_string(), track.clone(), "Ride".to_string())
            .unwrap();
        let group_id = engine.get_groups()[0].group_id.clone();
        assert_eq!(
            super::pooled::group_by_id(&engine.db, &group_id)
                .unwrap()
                .activity_ids,
            vec!["a1"]
        );

        engine
            .add_activity("a2".to_string(), track, "Ride".to_string())
            .unwrap();
        engine.get_groups();

        assert_eq!(
            super::pooled::group_by_id(&engine.db, &group_id)
                .unwrap()
                .activity_ids
                .len(),
            2
        );
    }

    #[test]
    fn every_catalogue_clear_drops_warmed_section_reads() {
        for clear in [0, 1, 2] {
            let mut engine = PersistentEngine::in_memory().unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at)
                 VALUES ('s1', 'auto', 'Section 1', 'Ride', '[]', 400.0, 0, 1,
                    '2026-01-01T00:00:00Z')",
                    [],
                )
                .unwrap();
            engine.load_sections().unwrap();
            assert!(engine.get_section_by_id("s1").is_some());

            match clear {
                0 => engine.clear().unwrap(),
                1 => engine.clear_routes_and_sections().unwrap(),
                _ => {
                    engine.clear_derived().unwrap();
                }
            }

            assert!(engine.get_section_by_id("s1").is_none(), "clear {clear}");
        }
    }

    /// Route numbers follow the order the groups formed in date order, then
    /// member count, then stable id.
    mod numbering_order {
        use super::mint_order;
        use std::cmp::Ordering;

        fn group(id: &str, sport: &str, members: usize) -> tracematch::RouteGroup {
            tracematch::RouteGroup {
                group_id: id.to_string(),
                representative_id: format!("{id}_0"),
                activity_ids: (0..members).map(|i| format!("{id}_{i}")).collect(),
                sport_type: sport.to_string(),
                bounds: None,
                custom_name: None,
                best_time: None,
                avg_time: None,
                best_pace: None,
                best_activity_id: None,
            }
        }

        #[test]
        fn the_bigger_group_is_numbered_first() {
            assert_eq!(
                mint_order(&group("g1", "Walk", 9), &group("g2", "Ride", 2)),
                Ordering::Less
            );
        }

        #[test]
        fn sport_does_not_rank_a_group() {
            assert_eq!(
                mint_order(&group("g1", "Walk", 4), &group("g2", "Ride", 4)),
                Ordering::Less,
                "tied on members, the id settles it, not the alphabet of the sports"
            );
            assert_eq!(
                mint_order(&group("g2", "Ride", 4), &group("g1", "Walk", 4)),
                Ordering::Greater
            );
        }

        #[test]
        fn a_tie_settles_on_the_id_so_two_runs_number_the_same_way() {
            let a = group("g1", "Ride", 4);
            let b = group("g2", "Ride", 4);
            assert_eq!(mint_order(&a, &b), Ordering::Less);
            assert_eq!(mint_order(&b, &a), Ordering::Greater);
            assert_eq!(mint_order(&a, &a), Ordering::Equal);
        }
    }

    /// Two sections over three activities, four routes, with one exclusion on
    /// each side of the join: `a3`'s pass through `s2` and `a2`'s match on `r4`.
    fn engine_with_routes_and_sections() -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(
                    id.to_string(),
                    vec![GpsPoint::new(46.2, 7.3), GpsPoint::new(46.21, 7.31)],
                    "Ride".to_string(),
                )
                .unwrap();
        }
        for sid in ["s1", "s2"] {
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?, 'auto', ?, 'Ride', '[]', 400.0, 0, 1, '2026-01-01T00:00:00Z',
                        46.2, 46.21, 7.3, 7.31)",
                    params![sid, sid],
                )
                .unwrap();
        }
        for (sid, aid, excluded) in [
            ("s1", "a1", 0),
            ("s1", "a2", 0),
            ("s2", "a2", 0),
            ("s2", "a3", 1),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, excluded)
                     VALUES (?, ?, 'same', 0, 2, 400.0, ?)",
                    params![sid, aid, excluded],
                )
                .unwrap();
        }
        for (rid, aid, excluded) in [
            ("r1", "a1", 0),
            ("r2", "a1", 0),
            ("r2", "a2", 0),
            ("r3", "a3", 0),
            ("r4", "a2", 1),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO activity_matches (route_id, activity_id, match_percentage,
                        direction, excluded)
                     VALUES (?, ?, 100.0, 'same', ?)",
                    params![rid, aid, excluded],
                )
                .unwrap();
        }
        for rid in ["r1", "r2", "r3", "r4"] {
            engine
                .db
                .execute(
                    "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                        activity_count)
                     VALUES (?, 'a1', '[]', 'Ride', 2)",
                    params![rid],
                )
                .unwrap();
        }
        // The rows above stand in for a saved regroup; a dirty flag would
        // have `get_groups` rewrite them from the activities' empty signatures.
        engine.groups_dirty = false;
        engine
    }

    #[test]
    fn a_section_read_carries_the_routes_its_activities_are_grouped_into() {
        let engine = engine_with_routes_and_sections();

        let s1 = engine.get_section("s1").unwrap();
        assert_eq!(s1.route_ids, Some(vec!["r1".to_string(), "r2".to_string()]));

        let s2 = engine.get_section("s2").unwrap();
        assert_eq!(s2.route_ids, Some(vec!["r2".to_string()]));
    }

    #[test]
    fn a_section_names_only_the_routes_the_routes_list_shows() {
        let engine = engine_with_routes_and_sections();
        engine
            .db
            .execute(
                "UPDATE route_groups SET activity_count = 1 WHERE id = 'r1'",
                [],
            )
            .unwrap();

        let s1 = engine.get_section("s1").unwrap();
        assert_eq!(s1.route_ids, Some(vec!["r2".to_string()]));

        let routes = engine.route_ids_for_sections(&["s1".to_string(), "s2".to_string()]);
        assert_eq!(routes["s1"], vec!["r2"]);
        assert_eq!(routes["s2"], vec!["r2"]);
    }

    #[test]
    fn the_section_list_carries_route_ids_on_every_row() {
        let engine = engine_with_routes_and_sections();

        let mut sections = engine.get_sections_by_type(None);
        sections.sort_by(|a, b| a.id.cmp(&b.id));

        let routes: Vec<Option<Vec<String>>> = sections.into_iter().map(|s| s.route_ids).collect();
        assert_eq!(
            routes,
            vec![
                Some(vec!["r1".to_string(), "r2".to_string()]),
                Some(vec!["r2".to_string()]),
            ]
        );
    }

    #[test]
    fn the_batch_read_names_each_section_once_per_route_and_honours_both_exclusions() {
        let engine = engine_with_routes_and_sections();

        let routes = engine.route_ids_for_sections(&["s1".to_string(), "s2".to_string()]);

        assert_eq!(routes["s1"], vec!["r1", "r2"]);
        assert_eq!(routes["s2"], vec!["r2"]);
        assert!(engine.route_ids_for_sections(&[]).is_empty());
    }

    #[test]
    fn a_route_read_names_the_visible_sections_its_activities_pass_through() {
        let engine = engine_with_routes_and_sections();

        assert_eq!(engine.section_ids_for_route("r2"), vec!["s1", "s2"]);
        assert_eq!(engine.section_ids_for_route("r1"), vec!["s1"]);
        assert!(
            engine.section_ids_for_route("r3").is_empty(),
            "a3's pass is excluded"
        );
        assert!(
            engine.section_ids_for_route("r4").is_empty(),
            "a2's match is excluded"
        );
        assert!(engine.section_ids_for_route("r9").is_empty());

        engine
            .db
            .execute("UPDATE sections SET disabled = 1 WHERE id = 's2'", [])
            .unwrap();
        assert_eq!(engine.section_ids_for_route("r2"), vec!["s1"]);
    }

    #[test]
    fn a_section_no_route_covers_carries_an_empty_list_not_none() {
        let engine = engine_with_routes_and_sections();
        engine
            .db
            .execute("DELETE FROM activity_matches", [])
            .unwrap();

        assert_eq!(engine.get_section("s1").unwrap().route_ids, Some(vec![]));
    }
}

/// Counting the statements a regroup runs is how the signature load proves it
/// reads the table once rather than once per activity.
#[cfg(test)]
mod regroup_signature_reads {
    use crate::poison::Recover;
    use std::sync::Mutex;

    use super::PersistentEngine;
    use tracematch::GpsPoint;

    static SQL: Mutex<Vec<String>> = Mutex::new(Vec::new());

    fn record(sql: &str) {
        SQL.lock_recover().push(sql.to_string());
    }

    fn reset() {
        SQL.lock_recover().clear();
    }

    /// Statements that read one activity's signature row, the per-activity
    /// shape the LRU miss runs.
    fn per_activity_reads() -> usize {
        SQL.lock_recover()
            .iter()
            .filter(|sql| sql.contains("FROM signatures WHERE activity_id ="))
            .count()
    }

    fn track(seed: f64) -> Vec<GpsPoint> {
        (0..12)
            .map(|i| GpsPoint {
                latitude: 46.0 + seed * 0.01 + f64::from(i) * 0.0005,
                longitude: 7.0 + seed * 0.01,
                elevation: None,
            })
            .collect()
    }

    fn engine_with(activities: usize) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let batch: Vec<(String, Vec<GpsPoint>, String)> = (0..activities)
            .map(|i| {
                (
                    format!("a{i}"),
                    track(f64::from(i as u32)),
                    "Ride".to_string(),
                )
            })
            .collect();
        engine.add_activities_batch(batch).unwrap();
        engine
    }

    /// Scenario: the signature cache holds 200 entries and a regroup walks
    /// every activity through it, so past 200 the walk evicts what it just
    /// loaded and every regroup decodes every blob one row at a time.
    ///
    /// Expected behaviour: the regroup reads the signatures it needs in one
    /// statement, so a library twice the cache size costs no per-row reads.
    #[test]
    fn a_regroup_past_the_cache_size_reads_no_signature_row_by_itself() {
        let mut engine = engine_with(400);
        crate::test_trace::trace_statements!(engine.db, record);

        reset();
        let grouped = engine.get_groups().len();

        assert_eq!(
            per_activity_reads(),
            0,
            "the regroup read signatures one row at a time"
        );
        assert!(grouped > 0, "the regroup produced no groups at all");

        // The second pass is the one the cache was supposed to serve, and the
        // one that used to pay the whole walk again.
        reset();
        engine.groups_dirty = true;
        let again = engine.get_groups().len();

        assert_eq!(
            per_activity_reads(),
            0,
            "the second regroup read row by row"
        );
        assert_eq!(again, grouped, "the same library grouped differently");
        crate::test_trace::untrace(&mut engine.db);
    }
}
