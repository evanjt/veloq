//! A route's representative: the athlete's choice, the automatic pick, and the
//! write that stores either with its match percentages.

use super::*;

/// Each route whose representative the athlete chose, with that representative.
pub(super) fn chosen_representatives(conn: &Connection) -> SqlResult<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT id, representative_id FROM route_groups WHERE representative_chosen = 1",
    )?;
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

/// The routes a regroup carries the representative of: those whose
/// representative the athlete chose. Every other representative is the
/// grouping's own pick and is made again. When the record cannot be read,
/// every route in `prior` keeps its representative, so no choice is lost.
pub(in crate::persistence) fn routes_keeping_representative(
    conn: &Connection,
    prior: &[RouteGroup],
) -> HashSet<String> {
    match chosen_representatives(conn) {
        Ok(chosen) => chosen.into_iter().map(|(id, _)| id).collect(),
        Err(error) => {
            log::warn!("route_groups: chosen representatives unread, keeping every one: {error}");
            prior.iter().map(|group| group.group_id.clone()).collect()
        }
    }
}

/// `groups` as the incremental grouping takes them. It keeps an existing
/// group's representative while that is still a member, matched by group id,
/// so a representative the athlete did not choose is cleared and the grouping
/// makes its own pick there.
pub(in crate::persistence) fn groups_keeping_chosen_representatives(
    groups: &[RouteGroup],
    chosen: &HashSet<String>,
) -> Vec<RouteGroup> {
    groups
        .iter()
        .map(|group| {
            let mut group = group.clone();
            if !chosen.contains(&group.group_id) {
                group.representative_id.clear();
            }
            group
        })
        .collect()
}

/// What a held route keeps of its members: those with a stored track whose
/// track has not been replaced since the route was drawn. A replaced track is
/// an ungrouped ride again, paired like a new one, so it leaves its route
/// here. A route left with no member is dropped, and one whose reference left
/// has none until grouping picks one from the members that remain.
pub(in crate::persistence) fn held_members(
    group: &RouteGroup,
    live: &HashSet<&str>,
    moved: &HashSet<String>,
) -> Option<RouteGroup> {
    let mut group = group.clone();
    group
        .activity_ids
        .retain(|id| live.contains(id.as_str()) && !moved.contains(id));
    if group.activity_ids.is_empty() {
        return None;
    }
    if !group.activity_ids.contains(&group.representative_id) {
        group.representative_id.clear();
    }
    Some(group)
}

/// The stored groups seeded from `held_members`. An activity removed since the
/// groups were written is still listed in them, and an incremental regroup
/// seeds from every listed id: the removed ride would stay in its route, and
/// stay its representative, until the next full regroup.
pub(in crate::persistence) fn groups_of_live_members(
    groups: &[RouteGroup],
    live: &HashSet<&str>,
    moved: &HashSet<String>,
) -> Vec<RouteGroup> {
    groups
        .iter()
        .filter_map(|group| held_members(group, live, moved))
        .collect()
}

#[cfg(test)]
type RepresentativeWriteHook = Box<dyn FnOnce() + Send>;

#[cfg(test)]
static BEFORE_REPRESENTATIVE_WRITE: std::sync::Mutex<Option<RepresentativeWriteHook>> =
    std::sync::Mutex::new(None);

/// Run `hook` once, at the next representative write, before its transaction
/// opens and after the choice has followed the database.
#[cfg(test)]
pub(crate) fn before_next_representative_write(hook: impl FnOnce() + Send + 'static) {
    *BEFORE_REPRESENTATIVE_WRITE.lock().unwrap() = Some(Box::new(hook));
}
impl PersistentEngine {
    /// Choose a route's representative. A group write committed on another
    /// connection while the match percentages are recalculated refuses the
    /// write, and the choice runs again over the catalogue that write left,
    /// a bounded number of times.
    pub fn set_route_representative(
        &mut self,
        route_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        const ATTEMPTS: usize = 3;
        for _ in 0..ATTEMPTS {
            match self.try_set_route_representative(route_id, activity_id, true)? {
                RepresentativeWrite::Written => return Ok(()),
                RepresentativeWrite::Superseded => {}
            }
        }
        Err(format!(
            "Route groups kept changing while choosing a representative for {route_id}"
        ))
    }

    /// Restore the representative chosen by route grouping for the current members.
    pub fn reset_route_representative(&mut self, route_id: &str) -> Result<(), String> {
        const ATTEMPTS: usize = 3;
        for _ in 0..ATTEMPTS {
            self.follow_committed_groups();
            let automatic = self.automatic_route_representative(route_id)?;
            match self.try_set_route_representative(route_id, &automatic, false)? {
                RepresentativeWrite::Written => return Ok(()),
                RepresentativeWrite::Superseded => {}
            }
        }
        Err(format!(
            "Route groups kept changing while resetting the representative for {route_id}"
        ))
    }

    fn automatic_route_representative(&mut self, route_id: &str) -> Result<String, String> {
        let members = self
            .groups
            .iter()
            .find(|group| group.group_id == route_id)
            .ok_or_else(|| format!("Route group {route_id} not found"))?
            .activity_ids
            .clone();
        let signatures: Vec<RouteSignature> = members
            .iter()
            .map(|id| {
                self.get_signature(id)
                    .map(|signature| signature.as_ref().clone())
                    .ok_or_else(|| format!("Route signature {id} not found"))
            })
            .collect::<Result<_, _>>()?;
        let groups = tracematch::group_signatures(&signatures, &self.match_config);
        if groups.len() != 1 || groups[0].activity_ids.len() != members.len() {
            return Err(format!("Route group {route_id} has changed during reset"));
        }
        Ok(groups[0].representative_id.clone())
    }

    fn try_set_route_representative(
        &mut self,
        route_id: &str,
        activity_id: &str,
        chosen: bool,
    ) -> Result<RepresentativeWrite, String> {
        self.follow_committed_groups();
        let member = self
            .groups
            .iter()
            .find(|g| g.group_id == route_id)
            .ok_or_else(|| format!("Route group {} not found", route_id))?
            .activity_ids
            .iter()
            .any(|id| id == activity_id);

        if !member {
            return Err(format!(
                "Activity {} is not a member of route {}",
                activity_id, route_id
            ));
        }

        let calculated = self
            .recalculate_match_percentages_from_tracks(Some(route_id), Some(activity_id))
            .remove(route_id)
            .unwrap_or_default();

        let Some(generation) =
            self.write_representative_selection(route_id, activity_id, chosen, &calculated)?
        else {
            return Ok(RepresentativeWrite::Superseded);
        };
        self.group_generation = generation;

        self.groups
            .iter_mut()
            .find(|group| group.group_id == route_id)
            .unwrap()
            .representative_id = activity_id.to_string();
        self.activity_matches
            .insert(route_id.to_string(), calculated);

        Ok(RepresentativeWrite::Written)
    }

    /// Write the choice and advance the generation, or `None` when a group
    /// write committed since this engine last followed the database, in which
    /// case nothing is written. Compared inside the write's own transaction,
    /// as the background regroup compares, so nothing commits in between.
    fn write_representative_selection(
        &mut self,
        route_id: &str,
        activity_id: &str,
        chosen: bool,
        calculated: &[ActivityMatchInfo],
    ) -> Result<Option<u64>, String> {
        #[cfg(test)]
        {
            let hook = BEFORE_REPRESENTATIVE_WRITE.lock().unwrap().take();
            if let Some(hook) = hook {
                hook();
            }
        }
        let mut superseded = false;
        let written = self.in_write_txn(|engine| {
            let stored = super::super::route_identity::read_group_generation(&engine.db)
                .map_err(|error| format!("DB read failed: {error}"))?;
            if stored != engine.group_generation {
                superseded = true;
                return Err(String::from("superseded"));
            }
            let before: Option<String> = engine
                .db
                .query_row(
                    "SELECT representative_id FROM route_groups WHERE id = ?",
                    params![route_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|error| format!("DB read failed: {error}"))?;
            let generation = store_representative(
                &engine.db,
                route_id,
                activity_id,
                chosen,
                calculated,
                stored,
            )?;
            let kind = if chosen {
                super::super::route_changes::KIND_REFERENCE_SET
            } else {
                super::super::route_changes::KIND_REFERENCE_RESET
            };
            super::super::route_changes::write_athlete_change_on(
                &engine.db,
                route_id,
                kind,
                serde_json::json!({"reference": {"before": before, "after": activity_id}}),
            )
            .map_err(|error| format!("DB update failed: {error}"))?;
            Ok(generation)
        });
        match written {
            Err(_) if superseded => Ok(None),
            written => written.map(Some),
        }
    }
}

/// Write a route's representative and the match percentages measured against
/// it, advance the group generation, and redraw the route's line. Answers the
/// new generation. The caller holds the write transaction and has checked
/// `stored` is the generation it read.
fn store_representative(
    db: &Connection,
    route_id: &str,
    activity_id: &str,
    chosen: bool,
    calculated: &[ActivityMatchInfo],
    stored: u64,
) -> Result<u64, String> {
    let updated = db
        .execute(
            "UPDATE route_groups SET representative_id = ?, representative_chosen = ?
             WHERE id = ?",
            params![activity_id, chosen, route_id],
        )
        .map_err(|error| format!("DB update failed: {error}"))?;
    if updated != 1 {
        return Err(format!("Route group {route_id} is no longer stored"));
    }
    for item in calculated {
        db.execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(route_id, activity_id) DO UPDATE SET
                 match_percentage = excluded.match_percentage,
                 direction = excluded.direction",
            params![
                route_id,
                item.activity_id,
                item.match_percentage,
                item.direction.to_string()
            ],
        )
        .map_err(|error| format!("DB update failed: {error}"))?;
    }
    let generation = super::super::route_identity::advance_group_generation(db)
        .map_err(|error| format!("DB update failed: {error}"))?;
    super::super::route_lines::replace_representative(db, route_id, activity_id, stored)
        .map_err(|error| format!("DB update failed: {error}"))?;
    Ok(generation)
}

impl PersistentEngine {
    /// Make `activity_id` the athlete's chosen reference of the stored route
    /// `route_id`, from the database alone: a restore places it inside its own
    /// transaction, where the groups this engine holds may be older than the
    /// ones stored. `false` when the route is not stored or the ride is not
    /// one of its members. The engine follows the advanced generation on its
    /// next lock take.
    pub(crate) fn place_chosen_representative(
        &self,
        route_id: &str,
        activity_id: &str,
    ) -> Result<bool, String> {
        let group = self
            .db
            .query_row(
                "SELECT id, representative_id, activity_ids,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                        activity_ids_blob
                 FROM route_groups WHERE id = ?",
                [route_id],
                decode_group_row,
            )
            .optional()
            .map_err(|error| format!("DB read failed: {error}"))?;
        let Some(group) = group else {
            return Ok(false);
        };
        if !group.activity_ids.iter().any(|id| id == activity_id) {
            return Ok(false);
        }
        let calculated = measure_match_percentages(
            std::slice::from_ref(&group),
            &HashMap::new(),
            &self.match_config,
            |id| self.load_gps_track_from_db(id),
            None,
            &HashMap::new(),
            Some(activity_id),
        )
        .remove(route_id)
        .unwrap_or_default();
        let stored = super::super::route_identity::read_group_generation(&self.db)
            .map_err(|error| format!("DB read failed: {error}"))?;
        store_representative(&self.db, route_id, activity_id, true, &calculated, stored)?;
        Ok(true)
    }
}

/// What became of one attempt at a representative choice.
enum RepresentativeWrite {
    Written,
    /// A group write committed between the follow and the write, so nothing
    /// was written and the choice is to run again over that write's groups.
    Superseded,
}
