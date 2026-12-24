//! The routes a catalogue wipe took, held until their activities are back.
//!
//! A wipe empties `route_groups`, and the regroup that follows has nothing to
//! carry an id by, so every route would be minted again and its name, number
//! and chosen reference lost. The wipe holds each outgoing route here, in the
//! same record table as the registry that re-mints the ids. Both group
//! writers add the held routes to the prior the remap matches by shared
//! members, and the catalogue write releases an entry once the route is back.
//! Activities come back in batches, so an entry can span several regroups.

use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, Result as SqlResult, params};
use serde::{Deserialize, Serialize};
use tracematch::RouteGroup;

use super::route_identity::RouteIdentity;

/// `identity_state.key` for the routes a catalogue wipe took.
pub(crate) const HELD_ROUTES_KEY: &str = "wiped_route_catalogue";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct HeldRoute {
    pub(crate) id: String,
    /// Empty once only the chosen reference is still owed.
    pub(crate) members: Vec<String>,
    pub(crate) representative: String,
    /// Whether the athlete chose the reference.
    pub(crate) chosen: bool,
}

/// What the write found of each held route.
pub(crate) struct Verdict {
    /// Entries still owed, to hold on.
    pub(crate) kept: Vec<HeldRoute>,
    /// Ids whose route did not come back as itself: its members are all in
    /// the library and no live route carries the id.
    pub(crate) dissolved: Vec<String>,
}

pub(crate) fn read_held(conn: &Connection) -> Vec<HeldRoute> {
    let blob: Option<Vec<u8>> = conn
        .query_row(
            "SELECT blob FROM identity_state WHERE key = ?",
            params![HELD_ROUTES_KEY],
            |row| row.get(0),
        )
        .ok();
    let Some(blob) = blob else {
        return Vec::new();
    };
    serde_json::from_slice(&blob).unwrap_or_else(|e| {
        log::warn!("veloqrs: [routes] held routes unreadable, dropped: {e}");
        Vec::new()
    })
}

pub(crate) fn held_route(conn: &Connection, id: &str) -> Option<HeldRoute> {
    read_held(conn).into_iter().find(|held| held.id == id)
}

pub(crate) fn write_held(conn: &Connection, held: &[HeldRoute]) -> SqlResult<()> {
    if held.is_empty() {
        conn.execute(
            "DELETE FROM identity_state WHERE key = ?",
            params![HELD_ROUTES_KEY],
        )?;
        return Ok(());
    }
    let blob = serde_json::to_vec(held)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    conn.execute(
        "INSERT INTO identity_state (key, blob, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
        params![HELD_ROUTES_KEY, blob],
    )?;
    Ok(())
}

/// Hold the routes a wipe is about to delete, merged into what an earlier
/// wipe still holds: a second clear before the reload finishes sees only the
/// routes the first reload rebuilt, and must not drop the rest.
pub(crate) fn hold_routes_through_wipe(conn: &Connection) -> SqlResult<()> {
    let mut stmt = conn.prepare(
        "SELECT id, representative_id, activity_ids, representative_chosen, activity_ids_blob
         FROM route_groups",
    )?;
    let mut captured: Vec<HeldRoute> = Vec::new();
    let rows = stmt.query_map([], |row| {
        let id: String = row.get(0)?;
        let members = super::routes::decode_activity_ids(row, &id, 2, 4);
        Ok(members.map(|members| HeldRoute {
            representative: row.get(1).unwrap_or_default(),
            chosen: row.get::<_, i64>(3).is_ok_and(|chosen| chosen != 0),
            members,
            id,
        }))
    })?;
    // A row whose members cannot be read has nothing to carry by, and must
    // not stop the clear.
    for row in rows {
        captured.extend(row?.ok());
    }
    drop(stmt);
    if captured.is_empty() {
        return Ok(());
    }
    let mut held: BTreeMap<String, HeldRoute> = read_held(conn)
        .into_iter()
        .map(|route| (route.id.clone(), route))
        .collect();
    for new in captured {
        match held.get_mut(&new.id) {
            None => {
                held.insert(new.id.clone(), new);
            }
            Some(old) => {
                for member in new.members {
                    if !old.members.contains(&member) {
                        old.members.push(member);
                    }
                }
                if new.chosen || !old.chosen {
                    old.representative = new.representative;
                    old.chosen = new.chosen;
                }
            }
        }
    }
    write_held(conn, &held.into_values().collect::<Vec<_>>())
}

impl RouteIdentity {
    /// `remap` over a prior that also holds the routes a wipe took, so id,
    /// name and number carry by shared members. A held route no live route
    /// carries joins the prior as a route of its own, and a chosen reference
    /// the live prior lost is put back.
    pub(crate) fn remap_held(
        &mut self,
        held: &[HeldRoute],
        mut prior: Vec<RouteGroup>,
        new_groups: Vec<RouteGroup>,
        chosen: &HashSet<String>,
    ) -> (Vec<RouteGroup>, HashMap<String, String>) {
        if held.is_empty() {
            return self.remap(prior, new_groups, chosen);
        }
        let mut chosen = chosen.clone();
        let mut picks: BTreeMap<String, String> = BTreeMap::new();
        let at: HashMap<String, usize> = prior
            .iter()
            .enumerate()
            .map(|(i, group)| (group.group_id.clone(), i))
            .collect();
        for route in held {
            let pick = route.chosen && !route.representative.is_empty();
            match at.get(&route.id) {
                Some(&i) => {
                    // A reference chosen since the wipe stands over the held one.
                    if pick && !chosen.contains(&route.id) {
                        prior[i].representative_id = route.representative.clone();
                        picks.insert(route.id.clone(), route.representative.clone());
                        chosen.insert(route.id.clone());
                    }
                }
                None if route.members.is_empty() => {}
                None => {
                    prior.push(RouteGroup {
                        group_id: route.id.clone(),
                        representative_id: route.representative.clone(),
                        activity_ids: route.members.clone(),
                        sport_type: String::new(),
                        bounds: None,
                        custom_name: None,
                        best_time: None,
                        avg_time: None,
                        best_pace: None,
                        best_activity_id: None,
                    });
                    if pick {
                        picks.insert(route.id.clone(), route.representative.clone());
                        chosen.insert(route.id.clone());
                    }
                }
            }
        }
        let (groups, id_map) = self.remap(prior, new_groups, &chosen);
        for group in &groups {
            if picks.get(&group.group_id) == Some(&group.representative_id) {
                self.carried_picks
                    .insert(group.group_id.clone(), group.representative_id.clone());
            }
        }
        (groups, id_map)
    }
}

/// Judge each held route against the catalogue just written, which `conn`
/// holds. A route whose id is live is carried. It stays held only while its
/// chosen reference is owed: the reference is not on the stored row and its
/// activity is not back. One no live route carries is dissolved once every
/// member is back, and held until then.
pub(crate) fn judge_held(
    conn: &Connection,
    held: &[HeldRoute],
    groups: &[RouteGroup],
) -> SqlResult<Verdict> {
    let live: HashSet<&str> = groups.iter().map(|g| g.group_id.as_str()).collect();
    let mut stored = conn.prepare(
        "SELECT representative_id, representative_chosen FROM route_groups WHERE id = ?",
    )?;
    let mut present = conn.prepare("SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?)")?;
    let mut verdict = Verdict {
        kept: Vec::new(),
        dissolved: Vec::new(),
    };
    for route in held {
        if live.contains(route.id.as_str()) {
            let (representative, applied): (String, i64) =
                stored.query_row(params![route.id], |row| Ok((row.get(0)?, row.get(1)?)))?;
            let owed = route.chosen
                && !route.representative.is_empty()
                && !(applied != 0 && representative == route.representative)
                && !present
                    .query_row(params![route.representative], |row| row.get::<_, bool>(0))?;
            // A reference chosen since the wipe stands, and is not owed.
            let rechosen = applied != 0 && representative != route.representative;
            if owed && !rechosen {
                verdict.kept.push(HeldRoute {
                    members: Vec::new(),
                    ..route.clone()
                });
            }
            continue;
        }
        let mut back = true;
        for member in &route.members {
            if !present.query_row(params![member], |row| row.get::<_, bool>(0))? {
                back = false;
                break;
            }
        }
        if back {
            verdict.dissolved.push(route.id.clone());
        } else {
            verdict.kept.push(route.clone());
        }
    }
    Ok(verdict)
}
