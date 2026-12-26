//! The one writer of a route's history.
//!
//! A catalogue write hands the catalogue it replaces and the one it stores to
//! [`diff_routes`], which says what happened to each route, and
//! [`write_changes_on`] stores each change as a `route_history` row in the
//! same transaction. A restore places the rows a record carries through
//! [`place_carried_on`]. Nothing else inserts into `route_history`.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::{Map, Value, json};
use tracematch::RouteGroup;

use super::route_hold::{HeldRoute, Verdict};
use super::route_lines::MIN_ROUTE_ACTIVITIES;
use super::sections::changes::{Actor, moved_enough};

/// The row an upgrade writes for each route standing when the history began.
pub(crate) const KIND_BASELINE: &str = "baseline";
pub(crate) const KIND_FORMED: &str = "formed";
pub(crate) const KIND_JOINED: &str = "joined";
pub(crate) const KIND_LEFT: &str = "left";
/// On the route that went into another, which the row names.
pub(crate) const KIND_MERGED: &str = "merged";
/// On the route that took in the routes the row names.
pub(crate) const KIND_ABSORBED: &str = "absorbed";
/// On the route a new route split off, which the row names.
pub(crate) const KIND_SPLIT: &str = "split";
pub(crate) const KIND_DISSOLVED: &str = "dissolved";
pub(crate) const KIND_REFERENCE_MOVED: &str = "reference_moved";

/// What the athlete did to a route, each a row of its own with no run key.
pub(crate) const KIND_RENAMED: &str = "renamed";
pub(crate) const KIND_EXCLUDED: &str = "excluded";
pub(crate) const KIND_INCLUDED: &str = "included";
pub(crate) const KIND_REFERENCE_SET: &str = "reference_set";
pub(crate) const KIND_REFERENCE_RESET: &str = "reference_reset";

/// The kinds after which a route id stands for no route.
pub(crate) const RETIREMENTS: [&str; 2] = [KIND_MERGED, KIND_DISSOLVED];

/// What one regroup did to one route.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RouteChange {
    pub(crate) route_id: String,
    pub(crate) kind: &'static str,
    /// The activities the change brought in, sorted.
    pub(crate) activities_in: Vec<String>,
    /// The activities the change took out, sorted.
    pub(crate) activities_out: Vec<String>,
    /// The other routes the change names, sorted: where activities came from
    /// or went, the route merged into, the routes absorbed or split off.
    pub(crate) routes: Vec<String>,
    /// The member count before and after.
    pub(crate) count: (usize, usize),
    /// The reference before and after.
    pub(crate) reference: (Option<String>, Option<String>),
}

/// A route as the diff reads it: its members and its reference.
struct Standing<'a> {
    members: BTreeSet<&'a str>,
    reference: &'a str,
}

/// The routes of `groups` with at least [`MIN_ROUTE_ACTIVITIES`] members. A
/// smaller group is no route, so it has no history.
fn routes_of(groups: &[RouteGroup]) -> BTreeMap<&str, Standing<'_>> {
    groups
        .iter()
        .filter(|g| g.activity_ids.len() >= MIN_ROUTE_ACTIVITIES as usize)
        .map(|g| {
            (
                g.group_id.as_str(),
                Standing {
                    members: g.activity_ids.iter().map(String::as_str).collect(),
                    reference: g.representative_id.as_str(),
                },
            )
        })
        .collect()
}

fn homes<'a>(routes: &BTreeMap<&'a str, Standing<'a>>) -> HashMap<&'a str, &'a str> {
    routes
        .iter()
        .flat_map(|(&id, route)| route.members.iter().map(move |&m| (m, id)))
        .collect()
}

fn owned(ids: impl IntoIterator<Item = impl AsRef<str>>) -> Vec<String> {
    let set: BTreeSet<String> = ids.into_iter().map(|id| id.as_ref().to_string()).collect();
    set.into_iter().collect()
}

/// What happened to each route between `prior` and `next`, both keyed by the
/// stable ids the remap gave them. A route id in both is the same route; one
/// only in `next` formed; one only in `prior` went into the route that holds
/// more than half its members, or dissolved. A formed route split off the
/// surviving route it took the most members from. The changes come in route
/// id order, each route's in a fixed kind order.
pub(crate) fn diff_routes(prior: &[RouteGroup], next: &[RouteGroup]) -> Vec<RouteChange> {
    let before = routes_of(prior);
    let after = routes_of(next);
    let home_before = homes(&before);
    let home_after = homes(&after);
    let mut changes = Vec::new();

    // Where each retired route went, and which routes each survivor took in.
    let mut absorbed: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for (&id, route) in before.iter().filter(|(id, _)| !after.contains_key(*id)) {
        let mut shared: BTreeMap<&str, usize> = BTreeMap::new();
        for member in &route.members {
            if let Some(&to) = home_after.get(member) {
                *shared.entry(to).or_default() += 1;
            }
        }
        let taker = shared
            .iter()
            .filter(|&(_, &n)| n * 2 > route.members.len())
            .max_by_key(|&(to, &n)| (n, std::cmp::Reverse(*to)))
            .map(|(&to, _)| to);
        let (kind, routes) = match taker {
            Some(to) => {
                absorbed.entry(to).or_default().insert(id);
                (KIND_MERGED, vec![to.to_string()])
            }
            None => (KIND_DISSOLVED, owned(shared.keys())),
        };
        changes.push(RouteChange {
            route_id: id.to_string(),
            kind,
            activities_in: Vec::new(),
            activities_out: owned(&route.members),
            routes,
            count: (route.members.len(), 0),
            reference: (Some(route.reference.to_string()), None),
        });
    }

    // The surviving route each formed route split off, by the most members
    // taken, the smaller id breaking a tie.
    let mut parent_of: BTreeMap<&str, &str> = BTreeMap::new();
    for (&id, route) in after.iter().filter(|(id, _)| !before.contains_key(*id)) {
        let mut taken: BTreeMap<&str, usize> = BTreeMap::new();
        for member in &route.members {
            if let Some(&from) = home_before.get(member) {
                *taken.entry(from).or_default() += 1;
            }
        }
        if let Some((&from, _)) = taken
            .iter()
            .max_by_key(|&(from, &n)| (n, std::cmp::Reverse(*from)))
            && after.contains_key(from)
        {
            parent_of.insert(id, from);
        }
    }

    for (&id, route) in &after {
        let count_after = route.members.len();
        let reference_after = Some(route.reference.to_string());
        let Some(was) = before.get(id) else {
            let from = route
                .members
                .iter()
                .filter_map(|m| home_before.get(m).copied());
            changes.push(RouteChange {
                route_id: id.to_string(),
                kind: KIND_FORMED,
                activities_in: owned(&route.members),
                activities_out: Vec::new(),
                routes: owned(from),
                count: (0, count_after),
                reference: (None, reference_after),
            });
            continue;
        };
        let count = (was.members.len(), count_after);
        let change = |kind, activities_in, activities_out, routes| RouteChange {
            route_id: id.to_string(),
            kind,
            activities_in,
            activities_out,
            routes,
            count,
            reference: (Some(was.reference.to_string()), reference_after.clone()),
        };
        let took = absorbed.get(id);
        let (from_absorbed, joined): (Vec<&str>, Vec<&str>) =
            route.members.difference(&was.members).partition(|m| {
                home_before
                    .get(*m)
                    .is_some_and(|from| took.is_some_and(|took| took.contains(from)))
            });
        let split_off: BTreeSet<&str> = parent_of
            .iter()
            .filter(|&(_, &parent)| parent == id)
            .map(|(&child, _)| child)
            .collect();
        let (to_split, left): (Vec<&str>, Vec<&str>) = was
            .members
            .difference(&route.members)
            .partition(|m| home_after.get(*m).is_some_and(|to| split_off.contains(to)));
        if !joined.is_empty() {
            let from = joined.iter().filter_map(|m| home_before.get(m).copied());
            changes.push(change(KIND_JOINED, owned(&joined), Vec::new(), owned(from)));
        }
        if !left.is_empty() {
            let to = left.iter().filter_map(|m| home_after.get(m).copied());
            changes.push(change(KIND_LEFT, Vec::new(), owned(&left), owned(to)));
        }
        if let Some(took) = took {
            changes.push(change(
                KIND_ABSORBED,
                owned(&from_absorbed),
                Vec::new(),
                owned(took),
            ));
        }
        if !split_off.is_empty() {
            changes.push(change(
                KIND_SPLIT,
                Vec::new(),
                owned(&to_split),
                owned(&split_off),
            ));
        }
        if was.reference != route.reference {
            changes.push(change(
                KIND_REFERENCE_MOVED,
                Vec::new(),
                Vec::new(),
                Vec::new(),
            ));
        }
    }
    changes.sort_by(|a, b| {
        a.route_id
            .cmp(&b.route_id)
            .then(order(a.kind).cmp(&order(b.kind)))
    });
    changes
}

fn order(kind: &str) -> usize {
    [
        KIND_FORMED,
        KIND_JOINED,
        KIND_LEFT,
        KIND_ABSORBED,
        KIND_SPLIT,
        KIND_REFERENCE_MOVED,
        KIND_MERGED,
        KIND_DISSOLVED,
    ]
    .iter()
    .position(|k| *k == kind)
    .unwrap_or(usize::MAX)
}

/// The catalogue a write compares with: `prior`, the stored routes, and the
/// routes a wipe took that are back or dissolved, each held to the members
/// the new catalogue holds again. A held route still owed is left out, so
/// nothing is told about it until its activities are back, and a held route
/// is compared by its members only, since a reload draws its reference anew.
pub(crate) fn compared_prior(
    prior: &[RouteGroup],
    held: &[HeldRoute],
    verdict: &Verdict,
    next: &[RouteGroup],
) -> Vec<RouteGroup> {
    let mut compared = prior.to_vec();
    if held.is_empty() {
        return compared;
    }
    let stored: HashSet<&str> = prior.iter().map(|g| g.group_id.as_str()).collect();
    let live: HashMap<&str, &RouteGroup> = next.iter().map(|g| (g.group_id.as_str(), g)).collect();
    let back: HashSet<&str> = next
        .iter()
        .flat_map(|g| g.activity_ids.iter().map(String::as_str))
        .collect();
    for route in held {
        if route.members.is_empty() || stored.contains(route.id.as_str()) {
            continue;
        }
        let now = live.get(route.id.as_str());
        if now.is_none() && !verdict.dissolved.contains(&route.id) {
            continue;
        }
        compared.push(RouteGroup {
            group_id: route.id.clone(),
            representative_id: now.map_or_else(
                || route.representative.clone(),
                |g| g.representative_id.clone(),
            ),
            activity_ids: route
                .members
                .iter()
                .filter(|m| back.contains(m.as_str()))
                .cloned()
                .collect(),
            sport_type: String::new(),
            bounds: None,
            custom_name: None,
            best_time: None,
            avg_time: None,
            best_pace: None,
            best_activity_id: None,
        });
    }
    compared
}

/// The typed route names, by route.
pub(crate) fn typed_names(conn: &Connection) -> SqlResult<HashMap<String, String>> {
    let mut stmt = conn.prepare_cached("SELECT route_id, custom_name FROM route_names")?;
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

/// Store `changes` on `conn`, inside the catalogue write's transaction.
/// `names_before` are the typed names the write found, and the names after
/// are read from `conn`. Returns how many rows were written or extended.
///
/// One row per kind, route and run: a later pass under the held run key
/// extends the row the first wrote. A formed route whose id already has a
/// standing history is a route coming back after a wipe, and its row is a
/// quiet join. A plain join is quiet, and so is a new reference within the
/// told distance of the last told one.
pub(crate) fn write_changes_on(
    conn: &Connection,
    changes: &[RouteChange],
    names_before: &HashMap<String, String>,
    actor: Actor,
) -> SqlResult<usize> {
    if changes.is_empty() {
        return Ok(0);
    }
    let run_key = super::job_runs::held_run_key(conn)?;
    let names_after = typed_names(conn)?;
    let mut written = 0;
    for change in changes {
        let Some(change) = untold_part(conn, change)? else {
            continue;
        };
        let quiet = match change.kind {
            KIND_JOINED => change.routes.is_empty(),
            KIND_REFERENCE_MOVED => !reference_told(conn, &change)?,
            _ => false,
        };
        let details = details_of(conn, &change, names_before, &names_after)?;
        let extended = match run_key.as_deref() {
            Some(key) => extend_on(conn, &change, key, details.clone(), quiet)?,
            None => false,
        };
        if !extended {
            conn.prepare_cached(
                "INSERT INTO route_history (route_id, kind, details, run_key, quiet, actor)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?
            .execute(params![
                change.route_id,
                change.kind,
                Value::Object(details).to_string(),
                run_key,
                quiet,
                actor.as_str(),
            ])?;
        }
        written += 1;
    }
    Ok(written)
}

/// Store one change the athlete made to a route, in the transaction of the
/// edit it records. `details` holds the values before and after in the shape
/// a regroup's rows use, so the activity index reads them the same way.
pub(crate) fn write_athlete_change_on(
    conn: &Connection,
    route_id: &str,
    kind: &str,
    details: Value,
) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT INTO route_history (route_id, kind, details, run_key, quiet, actor)
         VALUES (?1, ?2, ?3, NULL, 0, ?4)",
    )?
    .execute(params![
        route_id,
        kind,
        details.to_string(),
        Actor::Athlete.as_str()
    ])?;
    Ok(())
}

/// The routes a run's history rows name, by what the athlete reads:
/// formed routes are added, a route that took in, lost or split off members or
/// moved its line is changed, and one that merged away or dissolved is retired.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct RunRoutes {
    pub(crate) added: u32,
    pub(crate) changed: u32,
    pub(crate) retired: u32,
}

/// The routes the history rows held under `run_key` name, but for a line that
/// moved too little to tell. A join that no other route sent is quiet in the
/// history, yet its route did change, so it counts. Both passes of a
/// regroup write under one key, so a pass that was superseded still leaves the
/// routes the pass before it committed.
pub(crate) fn routes_of_run(conn: &Connection, run_key: &str) -> SqlResult<RunRoutes> {
    let mut stmt = conn.prepare_cached(
        "SELECT kind, COUNT(*) FROM route_history
         WHERE run_key = ?1 AND (quiet = 0 OR kind = 'joined') GROUP BY kind",
    )?;
    let rows = stmt.query_map([run_key], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, u32>(1)?))
    })?;
    let mut routes = RunRoutes::default();
    for row in rows {
        let (kind, count) = row?;
        match kind.as_str() {
            KIND_FORMED => routes.added += count,
            KIND_JOINED | KIND_LEFT | KIND_SPLIT | KIND_ABSORBED | KIND_REFERENCE_MOVED => {
                routes.changed += count;
            }
            KIND_MERGED | KIND_DISSOLVED => routes.retired += count,
            _ => {}
        }
    }
    Ok(routes)
}

/// The rows [`routes_of_run`] counts: told, or a join, of a kind the athlete
/// reads as added, changed or retired. `alias` names `route_history` in the
/// statement and `key` the run's key, a parameter or a column.
pub(crate) fn run_listed(alias: &str, key: &str) -> String {
    format!(
        "{alias}.run_key = {key} AND ({alias}.quiet = 0 OR {alias}.kind = 'joined')
         AND {alias}.kind IN ('formed', 'joined', 'left', 'split', 'absorbed', 'reference_moved',
                              'merged', 'dissolved')"
    )
}

/// How many changes [`run_route_rows`] lists for the run under `run_key`, the
/// sum of what [`routes_of_run`] counts.
pub(crate) fn run_route_count(conn: &Connection, run_key: &str) -> SqlResult<u32> {
    conn.prepare_cached(&format!(
        "SELECT COUNT(*) FROM route_history h WHERE {}",
        run_listed("h", "?1")
    ))?
    .query_row([run_key], |row| row.get(0))
}

/// The route changes the run under `run_key` made, in the order it wrote them,
/// `limit` of them after the first `offset`. A route the catalogue still holds
/// opens and reads its name now. One that is gone reads the name its row kept,
/// and opens nothing.
pub(crate) fn run_route_rows(
    conn: &Connection,
    run_key: &str,
    offset: u32,
    limit: u32,
) -> SqlResult<Vec<crate::FfiRunRow>> {
    let rows: Vec<(String, String, Option<String>, bool)> = conn
        .prepare_cached(&format!(
            "SELECT h.route_id, h.kind,
                    COALESCE(json_extract(h.details, '$.name.after'),
                             json_extract(h.details, '$.name.before')),
                    EXISTS (SELECT 1 FROM route_groups g WHERE g.id = h.route_id)
             FROM route_history h WHERE {}
             ORDER BY h.id LIMIT ?2 OFFSET ?3",
            run_listed("h", "?1")
        ))?
        .query_map(params![run_key, limit, offset], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?
        .collect::<SqlResult<_>>()?;
    let live: Vec<&str> = rows
        .iter()
        .filter(|row| row.3)
        .map(|row| row.0.as_str())
        .collect();
    let names = super::routes::pooled::route_names_for(conn, &live);
    Ok(rows
        .into_iter()
        .map(|(route_id, kind, kept_name, held)| crate::FfiRunRow {
            opens: held.then(|| route_id.clone()),
            name: names.get(&route_id).cloned().or(kept_name),
            id: route_id,
            detail: String::new(),
            reason: None,
            section_change: None,
            route_change: Some(kind),
        })
        .collect())
}

/// The part of `change` the route's history does not already say, or `None`
/// when it says all of it: an activity already in or already out, a
/// reference already held, a route already retired. A restored library
/// groups its activities again over the rows the record carried, and a
/// forming whose id already stands is a route coming back after a wipe, so
/// what is left of it is a join.
fn untold_part(conn: &Connection, change: &RouteChange) -> SqlResult<Option<RouteChange>> {
    let mut change = change.clone();
    let newest = newest_kind(conn, &change.route_id)?;
    let standing = newest
        .as_deref()
        .is_some_and(|kind| !RETIREMENTS.contains(&kind));
    if newest.is_none() {
        return Ok(Some(change));
    }
    match change.kind {
        KIND_MERGED | KIND_DISSOLVED => return Ok(standing.then_some(change)),
        KIND_REFERENCE_MOVED => {
            let held = newest_reference(conn, &change.route_id)?;
            return Ok((held != change.reference.1).then_some(change));
        }
        KIND_FORMED if standing => change.kind = KIND_JOINED,
        _ => {}
    }
    let mut untold_in = Vec::new();
    for id in &change.activities_in {
        if side_of(conn, &change.route_id, id)? != Some(true) {
            untold_in.push(id.clone());
        }
    }
    let mut untold_out = Vec::new();
    for id in &change.activities_out {
        if side_of(conn, &change.route_id, id)? != Some(false) {
            untold_out.push(id.clone());
        }
    }
    let moved = !untold_in.is_empty() || !untold_out.is_empty();
    change.activities_in = untold_in;
    change.activities_out = untold_out;
    Ok((moved || change.kind == KIND_FORMED).then_some(change))
}

/// The kind of the route's newest row.
fn newest_kind(conn: &Connection, route_id: &str) -> SqlResult<Option<String>> {
    conn.prepare_cached(
        "SELECT kind FROM route_history WHERE route_id = ?1
         ORDER BY at DESC, id DESC LIMIT 1",
    )?
    .query_row([route_id], |row| row.get(0))
    .optional()
}

/// The reference the route's newest row that sets one leaves it with. Every
/// row carries the reference after it, so a row of the same pass would name
/// the new one.
fn newest_reference(conn: &Connection, route_id: &str) -> SqlResult<Option<String>> {
    Ok(conn
        .prepare_cached(
            "SELECT json_extract(details, '$.reference.after') FROM route_history
             WHERE route_id = ?1 AND kind IN ('baseline', 'formed', 'reference_moved')
             ORDER BY at DESC, id DESC LIMIT 1",
        )?
        .query_row([route_id], |row| row.get::<_, Option<String>>(0))
        .optional()?
        .flatten())
}

/// Whether the route's newest row that moved `activity_id` took it in
/// (`true`) or out (`false`), or `None` when no row moved it.
fn side_of(conn: &Connection, route_id: &str, activity_id: &str) -> SqlResult<Option<bool>> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM json_each(h.details, '$.activities_in') WHERE value = ?2)
         FROM route_history h JOIN route_history_activity a ON a.history_id = h.id
         WHERE a.activity_id = ?2 AND h.route_id = ?1
           AND (EXISTS (SELECT 1 FROM json_each(h.details, '$.activities_in') WHERE value = ?2)
                OR EXISTS (SELECT 1 FROM json_each(h.details, '$.activities_out')
                           WHERE value = ?2))
         ORDER BY h.at DESC, h.id DESC LIMIT 1",
    )?
    .query_row(params![route_id, activity_id], |row| row.get(0))
    .optional()
}

/// Whether a moved reference is told: its line runs far enough from the
/// line of the last told reference, or from the reference it replaced when
/// none was told. Only a row that sets the reference tells one: every row
/// carries the reference after it, so a row of the same pass would name the
/// new one. A reference whose activity is gone is read from the route-line
/// layer, which still draws it. A line that cannot be read is told.
fn reference_told(conn: &Connection, change: &RouteChange) -> SqlResult<bool> {
    let told: Option<String> = conn
        .prepare_cached(
            "SELECT json_extract(details, '$.reference.after') FROM route_history
             WHERE route_id = ?1 AND quiet = 0
               AND kind IN ('baseline', 'formed', 'reference_moved')
               AND json_type(details, '$.reference.after') = 'text'
             ORDER BY at DESC, id DESC LIMIT 1",
        )?
        .query_row([&change.route_id], |row| row.get(0))
        .optional()?
        .flatten();
    let Some(reference) = told.or_else(|| change.reference.0.clone()) else {
        return Ok(true);
    };
    let Some(after) = change.reference.1.as_deref() else {
        return Ok(true);
    };
    let line = |id: &str| match super::codec::read_track(conn, id) {
        super::codec::TrackRead::Present(points) => Some(points),
        _ => super::route_lines::held_line(conn, id),
    };
    Ok(match (line(&reference), line(after)) {
        (Some(reference), Some(after)) => moved_enough(&reference, &after),
        _ => true,
    })
}

fn distance_of(conn: &Connection, activity_id: Option<&str>) -> SqlResult<Option<f64>> {
    let Some(id) = activity_id else {
        return Ok(None);
    };
    Ok(conn
        .prepare_cached("SELECT distance FROM activity_metrics WHERE activity_id = ?1")?
        .query_row([id], |row| row.get::<_, Option<f64>>(0))
        .optional()?
        .flatten())
}

fn before_after(before: Value, after: Value) -> Value {
    let mut pair = Map::new();
    if !before.is_null() {
        pair.insert("before".to_string(), before);
    }
    if !after.is_null() {
        pair.insert("after".to_string(), after);
    }
    Value::Object(pair)
}

fn details_of(
    conn: &Connection,
    change: &RouteChange,
    names_before: &HashMap<String, String>,
    names_after: &HashMap<String, String>,
) -> SqlResult<Map<String, Value>> {
    let mut details = Map::new();
    if !change.activities_in.is_empty() {
        details.insert("activities_in".to_string(), json!(change.activities_in));
    }
    if !change.activities_out.is_empty() {
        details.insert("activities_out".to_string(), json!(change.activities_out));
    }
    if !change.routes.is_empty() {
        details.insert("routes".to_string(), json!(change.routes));
    }
    details.insert(
        "count".to_string(),
        json!({"before": change.count.0, "after": change.count.1}),
    );
    let (reference_before, reference_after) = &change.reference;
    details.insert(
        "reference".to_string(),
        before_after(json!(reference_before), json!(reference_after)),
    );
    details.insert(
        "length".to_string(),
        before_after(
            json!(distance_of(conn, reference_before.as_deref())?),
            json!(distance_of(conn, reference_after.as_deref())?),
        ),
    );
    let after = if change.count.1 > 0 {
        names_after.get(&change.route_id)
    } else {
        None
    };
    details.insert(
        "name".to_string(),
        before_after(json!(names_before.get(&change.route_id)), json!(after)),
    );
    let others: Map<String, Value> = change
        .routes
        .iter()
        .filter_map(|id| {
            names_before
                .get(id)
                .or_else(|| names_after.get(id))
                .map(|name| (id.clone(), json!(name)))
        })
        .collect();
    if !others.is_empty() {
        details.insert("names".to_string(), Value::Object(others));
    }
    Ok(details)
}

/// Extend the row of the same kind, route and run with a later pass's
/// change: the activities and routes add up, and the after side moves on.
fn extend_on(
    conn: &Connection,
    change: &RouteChange,
    run_key: &str,
    details: Map<String, Value>,
    quiet: bool,
) -> SqlResult<bool> {
    let held: Option<(i64, Option<String>)> = conn
        .prepare_cached(
            "SELECT id, details FROM route_history
             WHERE route_id = ?1 AND kind = ?2 AND run_key = ?3 ORDER BY id DESC LIMIT 1",
        )?
        .query_row(params![change.route_id, change.kind, run_key], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .optional()?;
    let Some((id, stored)) = held else {
        return Ok(false);
    };
    let mut merged = match stored.as_deref().map(serde_json::from_str::<Value>) {
        Some(Ok(Value::Object(stored))) => stored,
        _ => Map::new(),
    };
    for key in ["activities_in", "activities_out", "routes"] {
        let mut ids: BTreeSet<String> = BTreeSet::new();
        for side in [merged.get(key), details.get(key)].into_iter().flatten() {
            if let Value::Array(values) = side {
                ids.extend(values.iter().filter_map(Value::as_str).map(str::to_string));
            }
        }
        if !ids.is_empty() {
            merged.insert(key.to_string(), json!(ids));
        }
    }
    for key in ["count", "reference", "length", "name"] {
        let mut pair = match merged.remove(key) {
            Some(Value::Object(pair)) => pair,
            _ => Map::new(),
        };
        let fresh = details.get(key).and_then(Value::as_object);
        if !pair.contains_key("before")
            && let Some(before) = fresh.and_then(|f| f.get("before"))
        {
            pair.insert("before".to_string(), before.clone());
        }
        pair.remove("after");
        if let Some(after) = fresh.and_then(|f| f.get("after")) {
            pair.insert("after".to_string(), after.clone());
        }
        merged.insert(key.to_string(), Value::Object(pair));
    }
    if let Some(Value::Object(names)) = details.get("names") {
        let held = merged
            .entry("names".to_string())
            .or_insert_with(|| Value::Object(Map::new()));
        if let Value::Object(held) = held {
            for (id, name) in names {
                held.entry(id.clone()).or_insert_with(|| name.clone());
            }
        }
    }
    conn.prepare_cached("UPDATE route_history SET details = ?2, quiet = ?3 WHERE id = ?1")?
        .execute(params![id, Value::Object(merged).to_string(), quiet])?;
    Ok(true)
}

/// Record what a catalogue write changed, inside its transaction: `prior` is
/// the catalogue it replaced, `held` and `verdict` what a wipe held and what
/// the write found of it, and `names_before` the typed names it found.
pub(crate) fn record_catalogue_on(
    conn: &Connection,
    prior: &[RouteGroup],
    held: &[HeldRoute],
    verdict: &Verdict,
    next: &[RouteGroup],
    names_before: &HashMap<String, String>,
) -> SqlResult<usize> {
    let compared = compared_prior(prior, held, verdict, next);
    let changes = diff_routes(&compared, next);
    write_changes_on(conn, &changes, names_before, Actor::Detector)
}

/// A history row as a backed-up record carries it, placed on the route a
/// restore found for it here.
pub(crate) struct CarriedRow<'a> {
    pub(crate) route_id: &'a str,
    pub(crate) at: &'a str,
    pub(crate) kind: &'a str,
    pub(crate) details: Option<&'a str>,
    pub(crate) quiet: bool,
    pub(crate) actor: Option<&'a str>,
    pub(crate) batch: Option<&'a str>,
}

/// Place a carried row, once: a row the library already holds as the record
/// has it is not written again. The run that wrote it was the backed-up
/// library's, so it lands with no run key. A carried forming takes the place
/// of the first forming this library wrote on the route after it, since the
/// route the restored activities formed again is the record's own. Returns
/// whether a row was written.
pub(crate) fn place_carried_on(conn: &Connection, row: &CarriedRow<'_>) -> SqlResult<bool> {
    if matches!(row.kind, KIND_FORMED | KIND_BASELINE) {
        let reformed = conn
            .prepare_cached(
                "UPDATE route_history SET at = ?2, kind = ?3, details = ?4, run_key = NULL,
                     quiet = ?5, actor = ?6, batch = ?7
                 WHERE id = (SELECT id FROM route_history
                             WHERE route_id = ?1 AND kind = 'formed' AND at > ?2
                             ORDER BY id LIMIT 1)",
            )?
            .execute(params![
                row.route_id,
                row.at,
                row.kind,
                row.details,
                row.quiet,
                row.actor,
                row.batch,
            ])?;
        if reformed > 0 {
            return Ok(true);
        }
    }
    let held: bool = conn
        .prepare_cached(
            "SELECT EXISTS(SELECT 1 FROM route_history
                 WHERE route_id = ?1 AND at = ?2 AND kind = ?3 AND details IS ?4)",
        )?
        .query_row(params![row.route_id, row.at, row.kind, row.details], |r| {
            r.get(0)
        })?;
    if held {
        return Ok(false);
    }
    conn.prepare_cached(
        "INSERT INTO route_history (route_id, at, kind, details, quiet, actor, batch)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?
    .execute(params![
        row.route_id,
        row.at,
        row.kind,
        row.details,
        row.quiet,
        row.actor,
        row.batch,
    ])?;
    Ok(true)
}

#[cfg(test)]
#[path = "tests/route_history.rs"]
mod tests;
