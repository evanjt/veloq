//! Placing a record's route rows: a route's name and number, its exclusions,
//! its chosen reference and its history.

use super::*;

impl PersistentEngine {
    /// Give a restored route name to the local route on its ground.
    ///
    /// A local route takes one restored name per restore, whichever pass
    /// placed it. Where the grouping here merged routes the backed-up library
    /// kept apart, the name whose old route matches the local one closest is
    /// written, and the others are given up on rather than written over it.
    /// A name equal to the one the route took is not lost, so it counts as
    /// placed.
    pub(super) fn place_route_name(
        &self,
        index: usize,
        claims: &RouteNameClaims,
        named: &mut BTreeMap<String, String>,
        kept_routes: &BTreeMap<String, String>,
    ) -> Result<NamePlacement, String> {
        let Some((claimed, name)) = claims.rows.get(&index) else {
            return Ok(NamePlacement::Waiting);
        };
        let route_id = kept_routes.get(claimed).unwrap_or(claimed);
        let taken = match named.get(route_id) {
            Some(taken) => Some(taken.as_str()),
            None => claims
                .winners
                .get(claimed)
                .filter(|(_, winner)| *winner != index)
                .and_then(|(_, winner)| claims.rows.get(winner))
                .map(|(_, winning)| winning.as_str()),
        };
        if let Some(taken) = taken {
            return Ok(if taken == name {
                NamePlacement::Placed
            } else {
                NamePlacement::Merged
            });
        }
        if self
            .route_name_shown_by_another(route_id, name)
            .map_err(|e| e.to_string())?
        {
            return Ok(NamePlacement::Merged);
        }
        self.db
            .execute(
                "INSERT INTO route_names (route_id, custom_name) VALUES (?, ?)
             ON CONFLICT(route_id) DO UPDATE SET custom_name = excluded.custom_name",
                params![route_id, name],
            )
            .map_err(|e| e.to_string())?;
        named.insert(route_id.clone(), name.clone());
        Ok(NamePlacement::Placed)
    }

    /// Give a restored number back to the route or section on its ground.
    ///
    /// Whatever local row holds the number now moves to the lowest free one
    /// in the same write, so no read sees two holders. With no ground here
    /// yet the number is held under the record's own key until it lands. A
    /// local row takes one restored number from a record, whichever pass
    /// placed it, so two old numbers whose ground resolves to it do not
    /// displace each other.
    ///
    /// The local row takes the record's id with its number, so every address
    /// that named it in the backed-up library opens the same ground here.
    pub(super) fn place_number(
        &mut self,
        row: &RecordRow,
        numbered: &mut BTreeMap<(NumberStore, String), u32>,
        kept_routes: &mut BTreeMap<String, String>,
        named: &mut BTreeMap<String, String>,
        retired_held: bool,
    ) -> Result<bool, String> {
        let Some((store, source_id, number)) = number_row(row) else {
            return Ok(true);
        };
        let held = format!("{HELD_NUMBER_PREFIX}{}:{source_id}", store.kind());
        // A section that left the list keeps its number under its own id, which
        // its ledger and, when removed, its row are placed under.
        if store == NumberStore::Sections
            && integer(&row.values, super::super::record_backup::DEPARTED) == Some(1)
        {
            hold_number(&self.db, store, source_id, number)?;
            numbered.insert((store, source_id.to_string()), number);
            return Ok(true);
        }
        // A record from before that mark still tells a section that had left
        // its list by the type missing from its number. That number is held
        // off the mints and given to no ground: a section that forms there now
        // is not the one that left.
        if retired_held && is_retired_section_number(row) {
            hold_number(&self.db, store, &held, number)?;
            return Ok(true);
        }
        let claimed = |id: &str| {
            numbered
                .get(&(store, id.to_string()))
                .is_some_and(|restored| *restored != number)
        };
        let local = match (store, row.ground.as_ref()) {
            (_, None) => None,
            (NumberStore::Routes, Some(ground)) => {
                route_group_match(&self.db, ground, &claimed)?.map(|(id, _)| id)
            }
            (NumberStore::Sections, Some(ground)) => {
                let scope = number_scope(row);
                match ground_line(&self.db, ground) {
                    Some(points) => matching_unclaimed_section(&self.db, &points, scope, &claimed)?,
                    None => None,
                }
            }
        };
        let Some(local) = local else {
            hold_number(&self.db, store, &held, number)?;
            return Ok(false);
        };
        self.db
            .execute(
                &format!("DELETE FROM {} WHERE {} = ?1", store.table(), store.key()),
                [&held],
            )
            .map_err(|e| e.to_string())?;
        let local = if local == source_id {
            local
        } else {
            let kept = source_id.to_string();
            match store {
                NumberStore::Sections => self.keep_section_id(&local, &kept)?,
                NumberStore::Routes => {
                    self.keep_route_id(&local, &kept)?;
                    if let Some(name) = named.remove(&local) {
                        named.insert(kept.clone(), name);
                    }
                    kept_routes.insert(local.clone(), kept.clone());
                }
            }
            numbered.remove(&(store, local));
            kept
        };
        hold_number(&self.db, store, &local, number)?;
        if store == NumberStore::Sections {
            self.keep_recorded_birth(&local, row)?;
        }
        numbered.insert((store, local), number);
        Ok(true)
    }

    pub(super) fn place_route_exclusion(&self, row: &RecordRow) -> Result<bool, String> {
        if integer(&row.values, "excluded") != Some(1) {
            return Ok(true);
        }
        let Some(route_id) = row
            .ground
            .as_ref()
            .map(|ground| route_group(&self.db, ground))
            .transpose()?
            .flatten()
        else {
            return Ok(false);
        };
        let Some(activity_id) = string(&row.values, "activity_id") else {
            return Ok(false);
        };
        let changed = self
            .db
            .execute(
                "UPDATE activity_matches SET excluded = 1 WHERE route_id = ?1 AND activity_id = ?2",
                params![route_id, activity_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(changed > 0)
    }

    /// The athlete's choice of a route's reference ride, set on the route the
    /// row's ground resolves to. It waits while no route holds the ground or
    /// the chosen ride is not yet one of its members.
    pub(super) fn place_route_reference(&self, row: &RecordRow) -> Result<bool, String> {
        let Some(representative_id) = string(&row.values, "representative_id") else {
            return Ok(false);
        };
        let Some(route_id) = row
            .ground
            .as_ref()
            .map(|ground| route_group(&self.db, ground))
            .transpose()?
            .flatten()
        else {
            return Ok(false);
        };
        self.place_chosen_representative(&route_id, representative_id)
    }

    /// A route's history row, placed on the route standing on its ground
    /// here, or under its own id when the route had merged away or
    /// dissolved. It waits while no route holds the ground.
    pub(super) fn place_route_history(&self, row: &RecordRow) -> Result<bool, String> {
        let (Some(recorded), Some(at), Some(kind)) = (
            string(&row.values, "route_id"),
            string(&row.values, "at"),
            string(&row.values, "kind"),
        ) else {
            return Ok(false);
        };
        let route_id = if integer(&row.values, super::super::record_backup::DEPARTED) == Some(1) {
            recorded.to_string()
        } else {
            let Some(route_id) = row
                .ground
                .as_ref()
                .map(|ground| route_group(&self.db, ground))
                .transpose()?
                .flatten()
            else {
                return Ok(false);
            };
            route_id
        };
        super::super::route_changes::place_carried_on(
            &self.db,
            &super::super::route_changes::CarriedRow {
                route_id: &route_id,
                at,
                kind,
                details: string(&row.values, "details"),
                quiet: integer(&row.values, "quiet").is_some_and(|quiet| quiet != 0),
                actor: string(&row.values, "actor"),
                batch: string(&row.values, "batch"),
            },
        )
        .map_err(|e| e.to_string())?;
        Ok(true)
    }
}
