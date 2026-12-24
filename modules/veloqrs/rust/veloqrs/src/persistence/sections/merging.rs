//! Section merging: user-initiated merges and merge candidates.

use rusqlite::Result as SqlResult;

use super::super::PersistentEngine;
use super::haversine_distance;
use super::is_section_handle;

/// What a merge writes besides the two ids.
struct MergeInputs<'a> {
    adoptions: &'a [(&'a str, super::named::CorridorAdoption)],
    portions: &'a [tracematch::SectionPortion],
    line: &'a [tracematch::GpsPoint],
    decisions: &'a super::mutations::UserDecisions,
    kept_before: &'a serde_json::Value,
}

impl PersistentEngine {
    /// Find merge candidates for a section.
    /// Returns sections with >30% polyline overlap or close centers with similar distances.
    pub fn get_merge_candidates(&self, section_id: &str) -> Vec<crate::FfiMergeCandidate> {
        self.ensure_named_overlay();
        let names = self.named_overlay_cached_names();
        pooled::merge_candidates(&self.db, section_id, &names)
    }

    /// The donor rides a merge into `primary_id` would leave out: those with
    /// no pass over the primary's line. Writes nothing, and runs the matcher
    /// the merge itself runs, so the list and the merge cannot disagree.
    pub fn merge_preview(
        &self,
        primary_id: &str,
        secondary_id: &str,
    ) -> SqlResult<Vec<crate::FfiMergeDropped>> {
        pooled::merge_preview_with(&self.db, &self.section_config, primary_id, secondary_id)
    }

    /// Merge two sections: rebuilds the primary's traversals against its own
    /// line over the rides of both, recomputes bounds and distance, deletes
    /// secondary. A donor ride with no pass over the primary's line leaves the
    /// section and stays in the library.
    /// Returns the primary section ID on success.
    pub fn merge_user_sections(
        &mut self,
        primary_id: &str,
        secondary_id: &str,
    ) -> SqlResult<String> {
        self.merge_user_sections_reporting(primary_id, secondary_id)
            .map(|(kept, _departed)| kept)
    }

    /// The merge, and with the primary section ID the ids of the forced rides
    /// that have no pass over the kept line and so left the section.
    pub fn merge_user_sections_reporting(
        &mut self,
        primary_id: &str,
        secondary_id: &str,
    ) -> SqlResult<(String, Vec<String>)> {
        if primary_id == secondary_id {
            return Err(rusqlite::Error::InvalidParameterName(
                "Cannot merge a section with itself".to_string(),
            ));
        }

        // Validate both sections exist
        let primary_exists: bool = self
            .db
            .query_row(
                "SELECT COUNT(*) > 0 FROM sections WHERE id = ?",
                rusqlite::params![primary_id],
                |row| row.get(0),
            )
            .unwrap_or(false);
        let secondary_exists: bool = self
            .db
            .query_row(
                "SELECT COUNT(*) > 0 FROM sections WHERE id = ?",
                rusqlite::params![secondary_id],
                |row| row.get(0),
            )
            .unwrap_or(false);

        if !primary_exists || !secondary_exists {
            return Err(rusqlite::Error::InvalidParameterName(
                "One or both sections do not exist".to_string(),
            ));
        }

        let mut ride_ids = pooled::section_ride_ids(&self.db, primary_id);
        for id in pooled::section_ride_ids(&self.db, secondary_id) {
            if !ride_ids.contains(&id) {
                ride_ids.push(id);
            }
        }
        let line =
            pooled::merge_target_line(&self.db, &self.section_config, primary_id, &ride_ids)?;
        let (portions, _) =
            pooled::match_rides_to_line(&self.db, &self.section_config, &line, &ride_ids);
        // Exclusions and hand attachments are the athlete's decisions on a
        // ride: they survive the rebuild from whichever section carried them.
        let mut decisions = self.capture_user_decisions(primary_id);
        let donor_decisions = self.capture_user_decisions(secondary_id);
        // What the kept section holds before the merge, for the undo.
        let kept_before = {
            let (name, is_user_defined): (Option<String>, bool) = self.db.query_row(
                "SELECT name, is_user_defined FROM sections WHERE id = ?",
                rusqlite::params![primary_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            let taken_forced: Vec<&String> = donor_decisions
                .forced
                .iter()
                .filter(|id| !decisions.forced.contains(id))
                .collect();
            let taken_excluded: Vec<&String> = donor_decisions
                .full
                .iter()
                .filter(|id| !decisions.full.contains(id))
                .collect();
            // The kept section's own lap state on each ride the donor held a
            // decision on, which the merge overwrites with the donor's.
            let mut touched: Vec<&String> = donor_decisions
                .full
                .iter()
                .chain(donor_decisions.partial.iter().map(|(id, _)| id))
                .collect();
            touched.sort();
            touched.dedup();
            let kept_laps: Vec<serde_json::Value> = touched
                .into_iter()
                .map(|id| {
                    let partial = decisions.partial.iter().find(|(held, _)| held == id);
                    serde_json::json!({
                        "activity_id": id,
                        "whole": decisions.full.contains(id),
                        "excluded": partial.map(|(_, c)| c.excluded.clone()).unwrap_or_default(),
                        "included": partial.map(|(_, c)| c.included.clone()).unwrap_or_default(),
                    })
                })
                .collect();
            serde_json::json!({
                "kept_laps": kept_laps,
                "name": name,
                "is_user_defined": is_user_defined,
                "pin": self.pinned_section_version(primary_id),
                "forced_activity_ids": taken_forced,
                "excluded_activity_ids": taken_excluded,
            })
        };
        decisions.full.extend(donor_decisions.full);
        decisions.partial.extend(donor_decisions.partial);
        decisions.forced.extend(donor_decisions.forced);
        decisions.forced.sort();
        decisions.forced.dedup();

        // Both rows become user-owned by the merge: resolved names land on
        // the rows inside the transaction, so a failed merge keeps the intents.
        let adoptions: Vec<_> = [primary_id, secondary_id]
            .into_iter()
            .filter_map(|id| self.resolved_corridor_adoption(id).map(|a| (id, a)))
            .collect();

        crate::persistence::begin_write_txn(&self.db)?;
        let written = self.merge_rows(
            primary_id,
            secondary_id,
            &MergeInputs {
                adoptions: &adoptions,
                portions: &portions,
                line: &line,
                decisions: &decisions,
                kept_before: &kept_before,
            },
        );
        let (departed, freed, merged_outings) = match written {
            Ok(done) => {
                crate::persistence::commit_write_txn(&self.db)?;
                done
            }
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };

        self.finish_retirement(secondary_id, &freed);

        // Recompute bounds from existing polyline
        self.recompute_section_bounds(primary_id);

        // Reload sections into memory
        self.section_cache.clear();
        self.invalidate_perf_cache();
        self.load_sections()?;

        // Identity ownership of both grounds now belongs to the durable primary
        // row: relinquish them from the registry so the next detect neither
        // carries nor debounce-dissolves a ground the DB row now owns.
        self.section_identity_relinquish(primary_id);

        // The donor's chips go with it, the kept section's are earned again
        // over the rides of both, and a section the donor hid shows its own.
        self.refresh_section_badges(&[primary_id]);

        log::info!(
            "veloqrs: [merge] Merged section {} into {} ({} activities)",
            secondary_id,
            primary_id,
            merged_outings
        );

        Ok((primary_id.to_string(), departed))
    }

    /// The merge's writes, inside the transaction the caller holds: the
    /// donor is retired to the ledger, the kept section is rebuilt over the
    /// rides of both. Returns the forced rides that left, the sections the
    /// donor had hidden and the kept section's outing count.
    fn merge_rows(
        &mut self,
        primary_id: &str,
        secondary_id: &str,
        inputs: &MergeInputs,
    ) -> SqlResult<(Vec<String>, Vec<String>, u32)> {
        let MergeInputs {
            adoptions,
            portions,
            line,
            decisions,
            kept_before,
        } = *inputs;
        for (id, adoption) in adoptions {
            self.write_corridor_adoption(id, adoption)?;
        }

        // Inherit name from secondary if primary has no user-set name
        let primary_name: Option<String> = self
            .db
            .query_row(
                "SELECT name FROM sections WHERE id = ?",
                rusqlite::params![primary_id],
                |row| row.get(0),
            )
            .ok();

        if primary_name.as_deref().is_none_or(is_section_handle)
            && let Ok(Some(sec_name)) = self.db.query_row(
                "SELECT name FROM sections WHERE id = ?",
                rusqlite::params![secondary_id],
                |row| row.get::<_, Option<String>>(0),
            )
            && !is_section_handle(&sec_name)
        {
            self.db.execute(
                "UPDATE sections SET name = ? WHERE id = ?",
                rusqlite::params![&sec_name, primary_id],
            )?;
        }

        // A merge is durable user intent: mark the primary user-defined so the
        // detection wipe spares it and suppression keeps auto detection from
        // re-emitting (and colliding on) its ground on the next resync.
        self.db.execute(
            "UPDATE sections SET is_user_defined = 1 WHERE id = ?",
            rusqlite::params![primary_id],
        )?;

        // The donor leaves through the one retirement, which archives its
        // state first, so the page's Undo restores it as it was merged.
        let freed = self
            .retire_section_to_ledger(secondary_id, "merged", Some(primary_id))
            .map_err(rusqlite::Error::InvalidParameterName)?;
        // What the kept section held before the merge rides on the donor's
        // departure row, for the undo to put back.
        self.db.execute(
            "UPDATE section_history SET details = json_set(details, '$.kept', json(?2))
             WHERE id = (SELECT MAX(id) FROM section_history
                         WHERE section_id = ?1 AND kind = 'merged')",
            rusqlite::params![secondary_id, kept_before.to_string()],
        )?;
        self.db.execute(
            "DELETE FROM section_pins WHERE section_id = ?",
            rusqlite::params![primary_id],
        )?;

        self.db.execute(
            "DELETE FROM section_activities WHERE section_id IN (?1, ?2)",
            rusqlite::params![primary_id, secondary_id],
        )?;
        for portion in portions {
            self.db.execute(
                "INSERT OR IGNORE INTO section_activities
                 (section_id, activity_id, direction, start_index, end_index, distance_meters)
                 VALUES (?, ?, ?, ?, ?, ?)",
                rusqlite::params![
                    primary_id,
                    portion.activity_id,
                    portion.direction.to_string(),
                    portion.start_index,
                    portion.end_index,
                    portion.distance_meters,
                ],
            )?;
        }
        let departed = self
            .restore_user_decisions(primary_id, line, decisions)
            .map_err(rusqlite::Error::InvalidParameterName)?;

        // Outings, for the log line only. The stored sections.visit_count is
        // the junction triggers' business, including the move above.
        let merged_outings: u32 = self.db
            .query_row(
                "SELECT COUNT(DISTINCT activity_id) FROM section_activities WHERE section_id = ? AND excluded = 0",
                rusqlite::params![primary_id],
                |row| row.get(0),
            )
            .unwrap_or(0);

        let absorbed = serde_json::json!({ "absorbed": [secondary_id] }).to_string();
        super::changes::write_change_on(
            &self.db,
            super::changes::ChangeDraft::new(
                primary_id,
                super::history::KIND_ABSORBED,
                super::changes::Actor::Athlete,
            )
            .details(Some(absorbed)),
        )?;

        Ok((departed, freed, merged_outings))
    }

    /// Recompute a section's bounds and distance from its current polyline.
    /// Called after merge to ensure bounds reflect the primary section's polyline.
    fn recompute_section_bounds(&self, section_id: &str) {
        let points: Vec<tracematch::GpsPoint> =
            self.stored_section_polyline(section_id).unwrap_or_default();

        if points.len() < 2 {
            return;
        }

        let distance = tracematch::matching::calculate_route_distance(&points);

        let Some(bounds) = tracematch::Bounds::from_points(&points) else {
            return;
        };

        let _ = self.db.execute(
            "UPDATE sections SET distance_meters = ?,
             bounds_min_lat = ?, bounds_max_lat = ?, bounds_min_lng = ?, bounds_max_lng = ?
             WHERE id = ?",
            rusqlite::params![
                distance,
                bounds.min_lat,
                bounds.max_lat,
                bounds.min_lng,
                bounds.max_lng,
                section_id
            ],
        );
    }
}

/// The merge reads over a connection. The engine methods above delegate here
/// rather than carrying a second copy, so a pooled read and the engine's
/// cannot drift.
pub(crate) mod pooled {

    use rusqlite::{Connection, Result as SqlResult};

    /// [`merge_preview_with`] under the section config the settings rows hold,
    /// for a read that holds no engine.
    pub(crate) fn merge_preview(
        conn: &Connection,
        primary_id: &str,
        secondary_id: &str,
    ) -> SqlResult<Vec<crate::FfiMergeDropped>> {
        let config = crate::persistence::settings::section_config_from(conn)?;
        merge_preview_with(conn, &config, primary_id, secondary_id)
    }

    pub(crate) fn merge_preview_with(
        conn: &Connection,
        config: &tracematch::SectionConfig,
        primary_id: &str,
        secondary_id: &str,
    ) -> SqlResult<Vec<crate::FfiMergeDropped>> {
        merge_preview_counted_with(conn, config, primary_id, secondary_id)
            .map(|(dropped, _)| dropped)
    }

    /// [`merge_preview_with`] and the laps the merge measures on the kept line
    /// for the donor's rides, from the one match the merge itself makes.
    pub(crate) fn merge_preview_counted(
        conn: &Connection,
        primary_id: &str,
        secondary_id: &str,
    ) -> SqlResult<(Vec<crate::FfiMergeDropped>, u32)> {
        let config = crate::persistence::settings::section_config_from(conn)?;
        merge_preview_counted_with(conn, &config, primary_id, secondary_id)
    }

    fn merge_preview_counted_with(
        conn: &Connection,
        config: &tracematch::SectionConfig,
        primary_id: &str,
        secondary_id: &str,
    ) -> SqlResult<(Vec<crate::FfiMergeDropped>, u32)> {
        let donor_rides = section_ride_ids(conn, secondary_id);
        let line = merge_target_line(conn, config, primary_id, &donor_rides)?;
        let (portions, unmatched) = match_rides_to_line(conn, config, &line, &donor_rides);
        let laps = u32::try_from(portions.len()).unwrap_or(u32::MAX);
        let dropped = unmatched
            .into_iter()
            .map(|activity_id| {
                let (name, start_date) = conn
                    .query_row(
                        "SELECT COALESCE(name, ''), start_date FROM activities WHERE id = ?",
                        rusqlite::params![activity_id],
                        |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? as f64)),
                    )
                    .unwrap_or_default();
                crate::FfiMergeDropped {
                    activity_id,
                    name,
                    start_date,
                }
            })
            .collect();
        Ok((dropped, laps))
    }

    /// The line the merged section's rides are matched against. A primary
    /// with no usable line cannot be matched against, so with rides to place
    /// the merge refuses rather than rebuild the junction empty.
    pub(super) fn merge_target_line(
        conn: &Connection,
        config: &tracematch::SectionConfig,
        primary_id: &str,
        ride_ids: &[String],
    ) -> SqlResult<Vec<tracematch::GpsPoint>> {
        let line = super::super::geometry::stored_line(conn, primary_id).unwrap_or_default();
        if !ride_ids.is_empty() && tracematch::PreparedLine::new(&line, config).is_none() {
            return Err(rusqlite::Error::InvalidParameterName(
                "The section kept by a merge has no line to match rides against".to_string(),
            ));
        }
        Ok(line)
    }

    /// Every ride with a junction row on the section, excluded ones included.
    pub(super) fn section_ride_ids(conn: &Connection, section_id: &str) -> Vec<String> {
        let Ok(mut stmt) = conn
            .prepare("SELECT DISTINCT activity_id FROM section_activities WHERE section_id = ?")
        else {
            return Vec::new();
        };
        stmt.query_map(rusqlite::params![section_id], |row| row.get(0))
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default()
    }

    /// Match each ride against one line: every pass it makes over it, and the
    /// rides with none. The one matcher both the preview and the merge use.
    pub(super) fn match_rides_to_line(
        conn: &Connection,
        config: &tracematch::SectionConfig,
        line: &[tracematch::GpsPoint],
        ride_ids: &[String],
    ) -> (Vec<tracematch::SectionPortion>, Vec<String>) {
        let Some(prepared) = tracematch::PreparedLine::new(line, config) else {
            return (Vec::new(), ride_ids.to_vec());
        };
        let mut portions = Vec::new();
        let mut unmatched = Vec::new();
        for id in ride_ids {
            let found = crate::persistence::activities::pooled::gps_track(conn, id)
                .map(|track| prepared.portions(id, &track))
                .unwrap_or_default();
            if found.is_empty() {
                unmatched.push(id.clone());
            } else {
                portions.extend(found);
            }
        }
        (portions, unmatched)
    }

    /// One section's stored line, empty when it cannot be read.
    fn stored_line(conn: &Connection, section_id: &str) -> Vec<tracematch::GpsPoint> {
        super::super::geometry::stored_line(conn, section_id).unwrap_or_else(|e| {
            log::error!("veloqrs: pooled section polyline decode error for {section_id}: {e}");
            Vec::new()
        })
    }

    /// A line flattened the way the overlap takes it.
    fn flat(points: &[tracematch::GpsPoint]) -> Vec<f64> {
        points
            .iter()
            .flat_map(|p| [p.latitude, p.longitude])
            .collect()
    }

    /// Degrees of latitude that cover 300 m with room to spare; a degree is at
    /// least 110.5 km.
    const CENTER_BOX_DEGREES: f64 = 0.0035;

    pub(crate) fn merge_candidates(
        conn: &Connection,
        section_id: &str,
        corridor_names: &impl crate::persistence::sections::named::pooled::SectionNames,
    ) -> Vec<crate::FfiMergeCandidate> {
        // Get the query section's data
        let query_data: Option<(f64, f64, f64)> = conn
            .query_row(
                "SELECT (COALESCE(bounds_min_lat, 0) + COALESCE(bounds_max_lat, 0)) / 2.0,
                        (COALESCE(bounds_min_lng, 0) + COALESCE(bounds_max_lng, 0)) / 2.0,
                        distance_meters
                 FROM sections WHERE id = ? AND bounds_min_lat IS NOT NULL",
                rusqlite::params![section_id],
                |row| {
                    Ok((
                        row.get::<_, f64>(0)?,
                        row.get::<_, f64>(1)?,
                        row.get::<_, f64>(2)?,
                    ))
                },
            )
            .ok();

        let (center_lat, center_lng, query_dist) = match query_data {
            Some(d) => d,
            None => return vec![],
        };

        let query_polyline = flat(&stored_line(conn, section_id));
        if query_polyline.len() < 4 {
            return vec![];
        }

        // Find nearby sections (within 300m center distance). The query keeps
        // only centres inside a box a little wider than that radius, so the
        // exact distance below is taken for the few that are near rather than
        // for every section.
        let box_lat = CENTER_BOX_DEGREES;
        let box_lng = CENTER_BOX_DEGREES / center_lat.to_radians().cos().abs().max(0.01);
        let mut stmt = match conn.prepare(
            "SELECT s.id, s.name, s.sport_types, s.distance_meters,
                    s.visit_count,
                    (COALESCE(s.bounds_min_lat, 0) + COALESCE(s.bounds_max_lat, 0)) / 2.0,
                    (COALESCE(s.bounds_min_lng, 0) + COALESCE(s.bounds_max_lng, 0)) / 2.0
             FROM sections s
             WHERE s.id != ?1 AND s.disabled = 0 AND s.superseded_by IS NULL
               AND s.bounds_min_lat IS NOT NULL
               AND ABS((COALESCE(s.bounds_min_lat, 0) + COALESCE(s.bounds_max_lat, 0)) / 2.0 - ?2) <= ?4
               AND MIN(
                       ABS((COALESCE(s.bounds_min_lng, 0) + COALESCE(s.bounds_max_lng, 0)) / 2.0 - ?3),
                       360.0 - ABS((COALESCE(s.bounds_min_lng, 0) + COALESCE(s.bounds_max_lng, 0)) / 2.0 - ?3)
                   ) <= ?5
             ORDER BY s.id",
        ) {
            Ok(s) => s,
            Err(_) => return vec![],
        };

        let rows = stmt
            .query_map(
                rusqlite::params![section_id, center_lat, center_lng, box_lat, box_lng],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,         // id
                        row.get::<_, Option<String>>(1)?, // name
                        row.get::<_, Option<String>>(2)?, // sport_types
                        row.get::<_, f64>(3)?,            // distance_meters
                        row.get::<_, u32>(4)?,            // visit_count
                        row.get::<_, f64>(5)?,            // center_lat
                        row.get::<_, f64>(6)?,            // center_lng
                    ))
                },
            )
            .ok();

        let mut candidates: Vec<crate::FfiMergeCandidate> = Vec::new();

        if let Some(rows) = rows {
            for row in rows.flatten() {
                let (id, name, sport_types, distance_meters, visit_count, lat, lng) = row;
                // Corridor names outrank generated row names on auto sections.
                let name = corridor_names.name_of(&id).or(name);

                let center_dist = super::haversine_distance(center_lat, center_lng, lat, lng);
                if center_dist > 300.0 {
                    continue;
                }

                // Check distance similarity (within 30%)
                let max_dist = query_dist.max(distance_meters);
                let min_dist = query_dist.min(distance_meters);
                let dist_ratio = if max_dist > 0.0 {
                    (max_dist - min_dist) / max_dist
                } else {
                    1.0
                };
                if dist_ratio > 0.3 {
                    continue;
                }

                // Compute polyline overlap
                let candidate_line = stored_line(conn, &id);
                let candidate_polyline = flat(&candidate_line);
                let overlap = if candidate_polyline.len() >= 4 {
                    // Both lines come off disk already paired, so the
                    // even-length refusal cannot fire here.
                    crate::persistence::compute_polyline_overlap(
                        query_polyline.clone(),
                        candidate_polyline,
                        tracematch::sections::GROUND_TOL_M,
                    )
                    .unwrap_or(0.0)
                } else {
                    0.0
                };

                if overlap >= 0.3 {
                    candidates.push(crate::FfiMergeCandidate {
                        section_id: id,
                        name,
                        sport_types: crate::persistence::sections::queries::pooled::sport_set(
                            sport_types,
                        ),
                        distance_meters,
                        visit_count,
                        overlap_pct: overlap,
                        center_distance_meters: center_dist,
                        encoded_polyline: crate::persistence::screens::preview_line(
                            &candidate_line,
                        ),
                    });
                }
            }
        }

        candidates.sort_by(|a, b| {
            b.overlap_pct
                .partial_cmp(&a.overlap_pct)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.section_id.cmp(&b.section_id))
        });
        candidates.truncate(10);
        candidates
    }
}

#[cfg(test)]
#[path = "tests/merge_preview.rs"]
mod merge_preview;
