//! Retiring a section to the ledger and bringing it back: the archive of its
//! live state, the departure snapshot, and the restore that replays its laps,
//! exclusions and forced matches.

use super::*;

impl PersistentEngine {
    /// The one place a restorable section leaves the catalogue for the ledger:
    /// its row, junction rows, forced matches and pin go, the sections it hid
    /// show again, and its departure is recorded. Its archived states stay,
    /// and its current state is archived first unless the newest archived row
    /// already holds the same line, name and sport, so the retired list rolls
    /// back to the state it left in. The excluded rides go into the departure
    /// snapshot for the restore to replay. With `into` and the `superseded` kind the pair is written
    /// on both ids, so the retired list shows the link.
    ///
    /// Runs inside the caller's write transaction and returns the ids it freed;
    /// [`Self::finish_retirement`] settles the in-memory state after the
    /// commit. Writes no suppression intent: the ground stays free for the
    /// section it went to.
    pub(in crate::persistence::sections) fn retire_section_to_ledger(
        &mut self,
        section_id: &str,
        kind: &str,
        into: Option<&str>,
    ) -> Result<Vec<String>, String> {
        self.archive_live_section(section_id)?;
        let mut snapshot = serde_json::Map::new();
        crate::persistence::sections::history::pooled::retirement_snapshot_on(
            &self.db,
            section_id,
            &mut snapshot,
        );
        let forced = self.forced_activity_ids(section_id);
        if !forced.is_empty() {
            snapshot.insert("forced_activity_ids".into(), serde_json::json!(forced));
        }
        let decisions = self.capture_exclusions(section_id);
        if !decisions.full.is_empty() || !decisions.partial.is_empty() {
            snapshot.insert(
                "excluded".into(),
                serde_json::json!({ "full": decisions.full, "partial": decisions.partial }),
            );
        }
        let freed: Vec<String> = self
            .db
            .prepare("SELECT id FROM sections WHERE superseded_by = ?")
            .and_then(|mut stmt| {
                stmt.query_map(params![section_id], |row| row.get(0))?
                    .collect::<rusqlite::Result<_>>()
            })
            .map_err(|e| format!("Failed to find superseded sections: {e}"))?;
        for table in [
            "section_activities",
            "section_forced_matches",
            "section_pins",
        ] {
            self.db
                .execute(
                    &format!("DELETE FROM {table} WHERE section_id = ?"),
                    params![section_id],
                )
                .map_err(|e| format!("Failed to drop the section's {table}: {e}"))?;
        }
        self.db
            .execute(
                "UPDATE sections SET superseded_by = NULL WHERE superseded_by = ?",
                params![section_id],
            )
            .map_err(|e| format!("Failed to show superseded sections again: {e}"))?;
        let rows = self
            .db
            .execute("DELETE FROM sections WHERE id = ?", params![section_id])
            .map_err(|e| format!("Failed to retire section: {e}"))?;
        if rows == 0 {
            return Err(format!("Section not found: {section_id}"));
        }
        match into {
            Some(into) if kind == super::super::history::KIND_SUPERSEDED => {
                super::super::history::append_superseded_pair_with_on(
                    &self.db, section_id, into, None, snapshot,
                )
                .map(|_| ())
            }
            _ => {
                if let Some(into) = into {
                    snapshot.insert("into".into(), serde_json::json!(into));
                }
                let details = serde_json::Value::Object(snapshot).to_string();
                super::super::changes::write_change_on(
                    &self.db,
                    super::super::changes::ChangeDraft::new(
                        section_id,
                        kind,
                        super::super::changes::Actor::Athlete,
                    )
                    .details(Some(details)),
                )
                .map(|_| ())
            }
        }
        .map_err(|e| format!("Failed to record the retirement: {e}"))?;
        Ok(freed)
    }

    /// Keep a live section's current state as an `archived` ledger row, the
    /// shape a restore reads, so a retired row comes back as it left. Nothing
    /// is written when the newest archived row already holds the same line,
    /// name and sport.
    pub(in crate::persistence::sections) fn archive_live_section(
        &self,
        section_id: &str,
    ) -> Result<(), String> {
        type Row = (
            Option<String>,
            String,
            f64,
            Option<u32>,
            Option<String>,
            Option<String>,
            Option<u32>,
            Option<u32>,
            bool,
        );
        let (
            name,
            sport,
            distance,
            visits,
            created,
            rep_activity,
            rep_start,
            rep_end,
            rep_reversed,
        ): Row = self
            .db
            .query_row(
                "SELECT name, sport_type, distance_meters, visit_count, created_at,
                        representative_activity_id, rep_start_index, rep_end_index,
                        rep_reversed
                 FROM sections WHERE id = ?",
                params![section_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                        row.get(8)?,
                    ))
                },
            )
            .map_err(|e| format!("Failed to read section {section_id}: {e}"))?;
        let line = self.stored_section_polyline(section_id)?;
        if self.newest_archived_state_matches(section_id, &line, name.as_deref(), &sport) {
            return Ok(());
        }
        let reference = super::super::geometry::reference(
            rep_activity.as_deref(),
            rep_start,
            rep_end,
            rep_reversed,
        );
        let version = super::super::history::record_archived_geometry_on(
            &self.db, section_id, &line, reference,
        )
        .map_err(|e| format!("Failed to keep the section's line: {e}"))?;
        let details = serde_json::json!({
            "name": name,
            "sport_type": sport,
            "distance_meters": distance,
            "visit_count": visits,
            "created_at": created,
        })
        .to_string();
        super::super::changes::write_change_on(
            &self.db,
            super::super::changes::ChangeDraft::new(
                section_id,
                super::super::KIND_ARCHIVED,
                super::super::changes::Actor::Athlete,
            )
            .details(Some(details))
            .version(version),
        )
        .map_err(|e| format!("Failed to keep the section's state: {e}"))?;
        Ok(())
    }

    /// Whether the archived state a restore would read holds `line`, `name`
    /// and `sport`.
    pub(super) fn newest_archived_state_matches(
        &self,
        section_id: &str,
        line: &[GpsPoint],
        name: Option<&str>,
        sport: &str,
    ) -> bool {
        let Some(version) = crate::persistence::sections::history::pooled::restorable_version_of(
            &self.db, section_id,
        ) else {
            return false;
        };
        let details: Option<String> = self
            .db
            .query_row(
                "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? AND geometry_version = ?
                 ORDER BY id DESC LIMIT 1",
                params![section_id, super::super::KIND_ARCHIVED, version.0],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten();
        let details: serde_json::Value = details
            .as_deref()
            .and_then(|d| serde_json::from_str(d).ok())
            .unwrap_or(serde_json::Value::Null);
        details.get("sport_type").and_then(|v| v.as_str()) == Some(sport)
            && details.get("name").and_then(|v| v.as_str()) == name
            && self
                .section_geometry_version(section_id, version.0)
                .is_some_and(|(stored, _)| stored == line)
    }

    /// The in-memory half of [`Self::retire_section_to_ledger`], after its
    /// commit: caches, the hidden-id set, the identity registry and the chips
    /// of the retired section and of the sections it had hidden.
    pub(in crate::persistence::sections) fn finish_retirement(
        &mut self,
        section_id: &str,
        freed: &[String],
    ) {
        self.invalidate_section_cache(section_id);
        for id in freed {
            self.invalidate_section_cache(id);
        }
        self.refresh_superseded_ids();
        self.remove_section_from_memory(section_id);
        self.section_identity_relinquish(section_id);
        self.refresh_section_badges(&[section_id]);
        self.refresh_section_badges(freed);
    }

    pub(super) fn section_row_exists(&self, section_id: &str) -> bool {
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?)",
                params![section_id],
                |row| row.get(0),
            )
            .unwrap_or(false)
    }

    /// Give a section the cutover retired a row again, under its own id so the
    /// ledger stays attached. Only an archived state carries what the row
    /// needs (name and sport), so a version no archived row names is refused.
    /// The row is custom and user-defined: a detect re-derives auto rows and
    /// would delete it. The caller's revert then writes the line, junctions,
    /// pin and ledger row.
    pub(super) fn recreate_retired_section(
        &mut self,
        section_id: &str,
        version: i64,
        polyline: &[GpsPoint],
        reference: Option<&(String, u32, u32, bool)>,
    ) -> Result<(), String> {
        let details: Option<String> = self
            .db
            .query_row(
                "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? AND geometry_version = ?
                 ORDER BY id DESC LIMIT 1",
                params![
                    section_id,
                    crate::persistence::sections::KIND_ARCHIVED,
                    version
                ],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to read the archived state: {e}"))?
            .ok_or_else(|| format!("Section not found: {}", section_id))?;
        let details: serde_json::Value = details
            .as_deref()
            .and_then(|d| serde_json::from_str(d).ok())
            .unwrap_or(serde_json::Value::Null);
        let sport_type = details
            .get("sport_type")
            .and_then(|v| v.as_str())
            .ok_or_else(|| format!("Archived state of {section_id} names no sport"))?;
        let name = details.get("name").and_then(|v| v.as_str());
        let created_at = super::super::stamp_now();
        self.db
            .execute(
                "INSERT INTO sections (
                    id, section_type, name, sport_type, polyline_json, polyline_blob,
                    distance_meters, source_activity_id, start_index, end_index,
                    created_at, is_user_defined
                 ) VALUES (?, 'custom', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
                params![
                    section_id,
                    name,
                    sport_type,
                    crate::persistence::codec::NO_POLYLINE_JSON,
                    crate::persistence::codec::serialize_track_points(polyline),
                    calculate_route_distance(polyline),
                    reference.map(|(id, _, _, _)| id.as_str()),
                    reference.map(|(_, start, _, _)| *start),
                    reference.map(|(_, _, end, _)| *end),
                    created_at,
                ],
            )
            .map_err(|e| format!("Failed to recreate section: {e}"))?;
        self.restore_forced_matches(section_id)
    }

    /// When `section_id` left by a merge, put the kept section back as the
    /// merge found it: its own name (unless the athlete has renamed it since),
    /// its user-defined flag, its pin, and none of the forced rides and
    /// exclusions it took from the donor. A donor that left any other way, or
    /// whose kept section is gone, changes nothing.
    ///
    /// Returns the kept id when the merge was undone, with whether the restore
    /// handed it back to detection, for the caller to refresh its chips and
    /// admit it to the registry after the commit.
    pub(super) fn undo_merge_on_kept(
        &mut self,
        section_id: &str,
    ) -> Result<Option<(String, bool)>, String> {
        let Some((kind, details)) = self.last_departure(section_id) else {
            return Ok(None);
        };
        if kind != "merged" {
            return Ok(None);
        }
        let (Some(kept_id), Some(before)) = (
            details.get("into").and_then(|v| v.as_str()),
            details.get("kept"),
        ) else {
            return Ok(None);
        };
        if !self.section_row_exists(kept_id) {
            return Ok(None);
        }
        let strings = |key: &str| -> Vec<String> {
            before
                .get(key)
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default()
        };
        let donor_name = details.get("name").and_then(|v| v.as_str());
        let current: Option<String> = self
            .db
            .query_row(
                "SELECT name FROM sections WHERE id = ?",
                params![kept_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to read section {kept_id}: {e}"))?;
        if current.as_deref() == donor_name {
            let name = before.get("name").and_then(|v| v.as_str());
            self.db
                .execute(
                    "UPDATE sections SET name = ? WHERE id = ?",
                    params![name, kept_id],
                )
                .map_err(|e| format!("Failed to restore the kept name: {e}"))?;
        }
        let user_defined = before
            .get("is_user_defined")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        self.db
            .execute(
                "UPDATE sections SET is_user_defined = ? WHERE id = ?",
                params![user_defined, kept_id],
            )
            .map_err(|e| format!("Failed to restore the kept flag: {e}"))?;
        if let Some(version) = before.get("pin").and_then(|v| v.as_i64()) {
            self.db
                .execute(
                    "INSERT OR IGNORE INTO section_pins (section_id, version)
                     SELECT section_id, version FROM section_geometry
                     WHERE section_id = ?1 AND version = ?2",
                    params![kept_id, version],
                )
                .map_err(|e| format!("Failed to restore the kept pin: {e}"))?;
        }
        for activity_id in strings("forced_activity_ids") {
            self.db
                .execute(
                    "DELETE FROM section_forced_matches WHERE section_id = ? AND activity_id = ?",
                    params![kept_id, activity_id],
                )
                .map_err(|e| format!("Failed to drop a carried forced match: {e}"))?;
        }
        for activity_id in strings("excluded_activity_ids") {
            self.db
                .execute(
                    "UPDATE section_activities SET excluded = 0
                     WHERE section_id = ? AND activity_id = ?",
                    params![kept_id, activity_id],
                )
                .map_err(|e| format!("Failed to lift a carried exclusion: {e}"))?;
        }
        for held in before
            .get("kept_laps")
            .and_then(|v| v.as_array())
            .into_iter()
            .flatten()
        {
            self.restore_kept_laps(kept_id, held)?;
        }
        if !user_defined {
            self.return_row_name_to_intent(kept_id)?;
        }
        self.invalidate_section_cache(kept_id);
        self.refresh_section_in_memory(kept_id);
        Ok(Some((kept_id.to_string(), !user_defined)))
    }

    /// Put one ride's lap exclusions on the kept section back as the merge
    /// recorded them: every lap included, then the whole ride or the carried
    /// laps excluded again.
    pub(super) fn restore_kept_laps(
        &self,
        kept_id: &str,
        held: &serde_json::Value,
    ) -> Result<(), String> {
        let Some(activity_id) = held.get("activity_id").and_then(|v| v.as_str()) else {
            return Ok(());
        };
        let starts = |key: &str| -> Vec<u32> {
            held.get(key)
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default()
        };
        let whole = held.get("whole").and_then(|v| v.as_bool()).unwrap_or(false);
        let flag = |excluded: bool, start: Option<u32>| -> Result<(), String> {
            self.db
                .execute(
                    "UPDATE section_activities SET excluded = ?1
                     WHERE section_id = ?2 AND activity_id = ?3
                       AND (?4 IS NULL OR start_index = ?4)",
                    params![i64::from(excluded), kept_id, activity_id, start],
                )
                .map(|_| ())
                .map_err(|e| format!("Failed to restore a kept lap: {e}"))
        };
        flag(whole, None)?;
        if whole {
            return Ok(());
        }
        let rebuilt: Vec<u32> = {
            let mut stmt = self
                .db
                .prepare(
                    "SELECT start_index FROM section_activities
                     WHERE section_id = ? AND activity_id = ? ORDER BY start_index",
                )
                .map_err(|e| format!("Failed to read the kept laps: {e}"))?;
            stmt.query_map(params![kept_id, activity_id], |row| row.get(0))
                .map_err(|e| format!("Failed to read the kept laps: {e}"))?
                .filter_map(|r| r.ok())
                .collect()
        };
        let carry = crate::sections::LapCarry {
            excluded: starts("excluded"),
            included: starts("included"),
        };
        for start in crate::sections::assign_carried_exclusions(&carry, &rebuilt) {
            flag(true, Some(start))?;
        }
        Ok(())
    }

    /// The exclusions the section's newest departure snapshot records, which
    /// the retirement took out with the junction rows.
    pub(super) fn retired_exclusions(&self, section_id: &str) -> UserDecisions {
        self.last_departure(section_id)
            .and_then(|(_, value)| {
                let held = value.get("excluded")?;
                Some(UserDecisions {
                    full: serde_json::from_value(held.get("full")?.clone()).ok()?,
                    partial: serde_json::from_value(held.get("partial")?.clone()).ok()?,
                    forced: Vec::new(),
                })
            })
            .unwrap_or_default()
    }

    /// How a section last left the catalogue: the kind and details of its
    /// newest departure row, `dissolved`, `merged`, or the `superseded` row
    /// that names what replaced it. The `superseded` row written on the
    /// surviving section carries `supersedes` instead and is not a departure.
    /// A departure that held nothing to snapshot has no keys, so a reader asks
    /// this and treats a missing key as empty, never reaching past it to an
    /// older departure.
    pub(super) fn last_departure(&self, section_id: &str) -> Option<(String, serde_json::Value)> {
        let mut stmt = self
            .db
            .prepare(
                "SELECT kind, details FROM section_history
                 WHERE section_id = ? AND kind IN ('dissolved', 'merged', 'superseded')
                 ORDER BY id DESC",
            )
            .ok()?;
        let rows = stmt
            .query_map(params![section_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })
            .ok()?;
        rows.flatten().find_map(|(kind, details)| {
            let value = details
                .as_deref()
                .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
                .unwrap_or_else(|| serde_json::json!({}));
            let departed = kind != "superseded" || value.get("superseded_by").is_some();
            departed.then_some((kind, value))
        })
    }

    /// Record again the rides the athlete attached by hand before the section
    /// was retired, which its departure snapshot names, for each one still
    /// in the library. The caller's junction rebuild then re-cuts them at the
    /// relaxed bar.
    pub(super) fn restore_forced_matches(&self, section_id: &str) -> Result<(), String> {
        let forced: Option<Vec<String>> = self.last_departure(section_id).and_then(|(_, value)| {
            serde_json::from_value(value.get("forced_activity_ids")?.clone()).ok()
        });
        for activity_id in forced.unwrap_or_default() {
            if self.get_gps_track(&activity_id).is_some() {
                self.record_forced_match(section_id, &activity_id)?;
            }
        }
        Ok(())
    }
}
