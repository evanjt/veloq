//! Section mutations: create, rename, reference, delete, activity matching.
//!
//! Covers create/save operations, reference-activity selection (including complex
//! auto-vs-custom matching logic), junction-table additions, rename, delete, and
//! the activity-to-section matching helpers used by the editing submodule.

use super::{compute_section_portions, forced_portions, forced_reach_m, may_reach, strict_reach_m};
use crate::persistence::PersistentEngine;
use crate::persistence::sections::editing::{LineWrite, SourceAnchor};
use crate::persistence::sections::geometry;
use crate::persistence::sql::question_marks;
use crate::sections::{BatchAttachSummary, CreateSectionParams, IndexActivitySummary, SectionType};
use crate::sections::{LapCarry, assign_carried_exclusions};
use rusqlite::{OptionalExtension, params};
use std::collections::{BTreeMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};
use tracematch::matching::calculate_route_distance;
use tracematch::sections::shares_ground;

/// Rides read and matched together when a new section meets the library: a
/// few per core keeps the pool busy, and holding no more bounds the tracks in
/// memory on a library of thousands.
const MATCH_CHUNK: usize = 32;
use tracematch::{GpsPoint, SectionPortion};

mod attach;

/// The athlete's decisions on a section's junction rows, read before a
/// rebuild deletes the rows that carry them. `full` holds activities with
/// every row excluded; `partial` holds per-lap state: the `start_index` of
/// every row, excluded and included. `forced` holds the rides attached by
/// hand, which the rebuild re-cuts at the relaxed bar.
#[derive(Default)]
pub(super) struct UserDecisions {
    pub(super) full: Vec<String>,
    pub(super) partial: Vec<(String, LapCarry)>,
    pub(super) forced: Vec<String>,
}

impl PersistentEngine {
    /// Set the `excluded` flag on a section's junction rows: every row of
    /// `activity_id`, or the one traversal at `start_index`.
    ///
    /// The flag and the section's badges commit together, a call that
    /// matches no row is refused, and the memory copy and the caches are
    /// refreshed after the commit. This is the one writer of the flag.
    pub fn set_section_exclusion(
        &mut self,
        section_id: &str,
        activity_id: &str,
        start_index: Option<u32>,
        excluded: bool,
    ) -> Result<(), String> {
        let flag = i64::from(excluded);
        self.in_write_txn(|e| {
            let before = super::changes::members_on(&e.db, section_id)
                .map_err(|err| format!("Failed to read the section's passes: {err}"))?;
            let changed = match start_index {
                Some(start) => e.db.execute(
                    "UPDATE section_activities SET excluded = ?
                     WHERE section_id = ? AND activity_id = ? AND start_index = ?",
                    params![flag, section_id, activity_id, start],
                ),
                None => e.db.execute(
                    "UPDATE section_activities SET excluded = ?
                     WHERE section_id = ? AND activity_id = ?",
                    params![flag, section_id, activity_id],
                ),
            }
            .map_err(|err| format!("Failed to set the exclusion: {err}"))?;
            if changed == 0 {
                return Err(format!(
                    "Section {section_id} holds no traversal of activity {activity_id} to change"
                ));
            }
            let kind = if excluded {
                super::history::KIND_EXCLUDED
            } else {
                super::history::KIND_INCLUDED
            };
            super::changes::write_change_on(
                &e.db,
                super::changes::ChangeDraft::new(
                    section_id,
                    kind,
                    super::changes::Actor::Athlete,
                )
                .details(Some(
                    serde_json::json!({ "activity_id": activity_id, "start_index": start_index })
                        .to_string(),
                ))
                .members_before(Some(&before)),
            )
            .map_err(|err| format!("Failed to record the {kind} edit: {err}"))?;
            e.refresh_section_badges(&[section_id]);
            Ok(())
        })?;
        self.refresh_section_in_memory(section_id);
        self.invalidate_section_cache(section_id);
        // The perf LRU serves excluded=0 queries; a stale entry makes the
        // exclusion look like a no-op on the performance panel.
        self.invalidate_perf_cache();
        Ok(())
    }

    /// Exclude an activity from a section's analysis.
    #[doc(hidden)]
    pub fn exclude_activity_from_section(
        &mut self,
        section_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        self.set_section_exclusion(section_id, activity_id, None, true)
    }

    /// Exclude one traversal (junction row) from a section's analysis,
    /// addressed by its start index. The activity's other laps keep counting.
    #[doc(hidden)]
    pub fn exclude_section_lap(
        &mut self,
        section_id: &str,
        activity_id: &str,
        start_index: u32,
    ) -> Result<(), String> {
        self.set_section_exclusion(section_id, activity_id, Some(start_index), true)
    }

    /// Re-include a previously excluded traversal.
    #[doc(hidden)]
    pub fn include_section_lap(
        &mut self,
        section_id: &str,
        activity_id: &str,
        start_index: u32,
    ) -> Result<(), String> {
        self.set_section_exclusion(section_id, activity_id, Some(start_index), false)
    }

    /// Re-include a previously excluded activity in a section's analysis.
    #[doc(hidden)]
    pub fn include_activity_in_section(
        &mut self,
        section_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        self.set_section_exclusion(section_id, activity_id, None, false)
    }

    /// Create a new section the athlete drew, and tell the ledger.
    pub fn create_section(&mut self, params: CreateSectionParams) -> Result<String, String> {
        self.create_section_told(params, true)
    }

    /// Create a section a restore places, whose ledger rows the record
    /// carries, so no row of the athlete's drawing is written.
    pub(crate) fn create_section_unrecorded(
        &mut self,
        params: CreateSectionParams,
    ) -> Result<String, String> {
        self.create_section_told(params, false)
    }

    fn create_section_told(
        &mut self,
        params: CreateSectionParams,
        told: bool,
    ) -> Result<String, String> {
        if let Some(name) = params.name.as_deref() {
            self.check_new_section_name(&params.polyline, name)
                .map_err(|e| e.to_string())?;
        }
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();

        // Determine section type based on whether source_activity_id is provided
        let (section_type, id_prefix) = if params.source_activity_id.is_some() {
            (SectionType::Custom, "custom")
        } else {
            (SectionType::Auto, "auto")
        };

        // The trailing number disambiguates draws that share a millisecond.
        let mut id = String::new();
        for n in 0..100_000u32 {
            let candidate = format!("{}_{}__{:05}", id_prefix, ts, n);
            let taken: bool = self
                .db
                .query_row(
                    "SELECT 1 FROM sections WHERE id = ?",
                    params![candidate],
                    |_| Ok(()),
                )
                .optional()
                .map_err(|e| format!("Failed to check section id: {}", e))?
                .is_some();
            if !taken {
                id = candidate;
                break;
            }
        }
        if id.is_empty() {
            return Err(format!(
                "Failed to create section: every id for millisecond {} is taken",
                ts
            ));
        }
        let created_at = super::stamp_now();
        let polyline_blob = crate::persistence::codec::serialize_track_points(&params.polyline);

        // Compute bounds from polyline
        let (bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng) =
            if params.polyline.len() >= 2 {
                let bounds = tracematch::geo_utils::compute_bounds(&params.polyline);
                (
                    Some(bounds.min_lat),
                    Some(bounds.max_lat),
                    Some(bounds.min_lng),
                    Some(bounds.max_lng),
                )
            } else {
                (None, None, None, None)
            };

        // A cut from a stored ride is a slice of that ride, and the reference
        // triple is what a reader re-slices from. Without it the blob is the
        // only copy of a line the source activity still holds. The caller's
        // range is inclusive, the map hands `slice(start, end + 1)` to the
        // polyline above, while the triple is half-open, so the end moves on
        // by one crossing over. A range that spans one point is not a line and
        // indexes nothing worth rebuilding.
        let spans_a_line = matches!(
            (params.start_index, params.end_index),
            (Some(start), Some(end)) if end > start
        );
        let reference = crate::persistence::sections::geometry::reference(
            params.source_activity_id.as_deref(),
            params.start_index.filter(|_| spans_a_line),
            params
                .end_index
                .filter(|_| spans_a_line)
                .map(|end| end.saturating_add(1)),
            false,
        );
        let geometry_source = if reference.is_some() {
            crate::persistence::sections::SOURCE_EXACT
        } else {
            crate::persistence::sections::SOURCE_CONSENSUS
        };

        // The profile is the drawn line's own, so it is stored with the line
        // rather than left for ranking. The lift flag is not: only the
        // detector decides it.
        let profile = if params.polyline.len() >= 2 {
            tracematch::enrich(&params.polyline, params.distance_meters)
        } else {
            tracematch::Enrichment::default()
        };

        self.in_write_txn(|engine| {
            engine.db.execute(
                "INSERT INTO sections (
                    id, section_type, name, sport_type, polyline_json, polyline_blob, distance_meters,
                    representative_activity_id, source_activity_id, start_index, end_index,
                    rep_start_index, rep_end_index, geometry_source,
                    created_at, is_user_defined,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                    elevation_gain_m, avg_grade_percent, elevation_loss_m, max_grade_percent,
                    straightness, klass
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                          ?, ?, ?, ?, ?, ?)",
                params![
                    &id,
                    section_type.as_str(),
                    params.name.as_deref(),
                    &params.sport_type,
                    crate::persistence::codec::NO_POLYLINE_JSON,
                    polyline_blob,
                    params.distance_meters,
                    params.source_activity_id.as_ref(),
                    params.source_activity_id.as_deref(),
                    params.start_index,
                    params.end_index,
                    reference.map(|(_, start, _, _)| start),
                    reference.map(|(_, _, end, _)| end),
                    geometry_source,
                    &created_at,
                    1,
                    bounds_min_lat,
                    bounds_max_lat,
                    bounds_min_lng,
                    bounds_max_lng,
                    profile.elevation_gain_m,
                    profile.avg_grade_percent,
                    profile.elevation_loss_m,
                    profile.max_grade_percent,
                    profile.straightness,
                    profile.klass.map(tracematch::SectionClass::as_str),
                ],
            )
            .map_err(|e| format!("Failed to create section: {}", e))?;
            super::geometry::store_start(&engine.db, &id, &params.polyline)
                .map_err(|e| format!("Failed to create section: {}", e))?;

            engine.match_activities_to_section(&id, &params.polyline, &params.sport_type)?;
            if section_type == SectionType::Custom {
                engine.supersede_covered_auto_sections(&id)?;
            }
            if told {
                engine.record_edit_event(
                    &id,
                    super::history::KIND_DRAWN,
                    serde_json::json!({ "source_activity_id": params.source_activity_id }),
                    None,
                )?;
            }
            Ok(())
        })?;

        // Cache the new custom section in memory so the in-memory matcher
        // (index_new_activity) can add future activities to it, and so
        // get_sections() reflects it without a reload.
        self.refresh_section_in_memory(&id);

        // The new section earns its chips now, and an auto section it hides
        // stops showing them.
        self.refresh_section_badges(&[id.as_str()]);
        self.refresh_badges_of_superseded(&id);

        Ok(id)
    }

    /// Add an activity to a section's activity list with default portion values.
    /// For full portion details, use add_section_activity_with_portion().
    pub fn add_section_activity(
        &mut self,
        section_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        self.db
            .execute(
                "INSERT OR IGNORE INTO section_activities (section_id, activity_id, direction, start_index, end_index, distance_meters) VALUES (?, ?, 'same', 0, 0, 0)",
                params![section_id, activity_id],
            )
            .map_err(|e| format!("Failed to add section activity: {}", e))?;
        Ok(())
    }

    /// Add an activity to a section's activity list with full portion details.
    ///
    /// Each row is timed from the activity's stored time stream and carries
    /// its sensor means at insert, so the indicator pass that follows an edit
    /// reads measured laps. `heartrate` and `power` are the activity's series,
    /// loaded once by the caller for all of its portions.
    pub fn add_section_activity_with_portion(
        &mut self,
        section_id: &str,
        portion: &SectionPortion,
        heartrate: Option<&[Option<f64>]>,
        power: Option<&[Option<f64>]>,
    ) -> Result<(), String> {
        self.insert_section_activity_with_sensors(
            section_id,
            &portion.activity_id,
            &portion.direction,
            portion.start_index,
            portion.end_index,
            portion.distance_meters,
            heartrate,
            power,
        )
    }

    /// Accept (pin) an auto-detected section so it survives re-detection
    /// and its consensus polyline stops evolving.
    pub fn accept_section(&mut self, section_id: &str) -> Result<(), String> {
        self.accept_sections(&[section_id.to_owned()]).map(|_| ())
    }

    /// Accept (pin) detected sections as one write. Every id is checked before
    /// any is changed: each must exist, be detected and not yet accepted, and
    /// none may be named twice. The ids are returned, which are the ones
    /// `unaccept_sections` takes back.
    pub fn accept_sections(&mut self, section_ids: &[String]) -> Result<Vec<String>, String> {
        if section_ids.is_empty() {
            return Ok(Vec::new());
        }
        self.in_write_txn(|e| e.write_accept_sections(section_ids))?;
        self.mark_sections_accepted_in_memory(section_ids);
        for id in section_ids {
            self.invalidate_section_cache(id);
        }
        // The sections are now durable intent rows; the registry relinquishes
        // them so auto detection stops re-emitting (and colliding on) their ground.
        self.section_identity_relinquish_many(section_ids);
        Ok(section_ids.to_vec())
    }

    fn write_accept_sections(&mut self, section_ids: &[String]) -> Result<(), String> {
        let mut seen = HashSet::new();
        for id in section_ids {
            let row: Option<(String, bool)> = self
                .db
                .query_row(
                    "SELECT section_type, is_user_defined FROM sections WHERE id = ?",
                    params![id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("Failed to read section: {}", e))?;
            match row {
                None => return Err(format!("Section not found: {}", id)),
                Some((kind, _)) if kind != "auto" => {
                    return Err(format!("Section was not detected: {}", id));
                }
                Some((_, true)) => return Err(format!("Section is already accepted: {}", id)),
                Some(_) => {}
            }
            if !seen.insert(id.as_str()) {
                return Err(format!("Section named twice: {}", id));
            }
        }
        // The rows become user-owned: each resolved corridor name (if any)
        // moves onto its row and the intent retires, before the flag flip hides
        // the rows from resolution.
        for id in section_ids {
            self.adopt_corridor_name(id);
        }
        let pins: Vec<Option<i64>> = section_ids
            .iter()
            .map(|id| self.pinned_section_version(id))
            .collect();
        let listed = serde_json::to_string(section_ids)
            .map_err(|e| format!("Failed to list sections to accept: {}", e))?;
        self.db
            .execute(
                "DELETE FROM section_pins WHERE section_id IN (SELECT value FROM json_each(?1))",
                params![listed],
            )
            .map_err(|e| format!("Failed to drop pins: {}", e))?;
        self.db
            .execute(
                "UPDATE sections SET is_user_defined = 1, updated_at = ?1
                 WHERE id IN (SELECT value FROM json_each(?2))",
                params![super::stamp_now(), listed],
            )
            .map_err(|e| format!("Failed to accept sections: {}", e))?;
        for (id, pin) in section_ids.iter().zip(pins) {
            self.record_edit_event(
                id,
                super::history::KIND_ACCEPTED,
                accepted_details(pin),
                None,
            )?;
        }
        Ok(())
    }

    /// Accept all current auto-detected sections.
    pub fn accept_all_sections(&mut self) -> Result<u32, String> {
        Ok(self.accept_all_sections_listed()?.len() as u32)
    }

    /// Accept all current auto-detected sections and name the ones this call
    /// changed, so a write that takes the acceptance back can name exactly them.
    pub fn accept_all_sections_listed(&mut self) -> Result<Vec<String>, String> {
        let accepted = self.in_write_txn(|e| e.write_accept_all_sections())?;
        self.mark_all_auto_sections_accepted();
        self.invalidate_all_section_caches();
        // Every managed auto section is now durable; reseed so the registry holds
        // only the (now empty) non-user-defined set and carries none of them.
        self.section_identity_reseed();
        Ok(accepted)
    }

    /// Hand accepted detected sections back to detection: the flag an accept
    /// sets is cleared, and nothing else an accept did is undone. All of the
    /// ids are checked before any is changed.
    pub fn unaccept_sections(&mut self, section_ids: &[String]) -> Result<(), String> {
        self.in_write_txn(|e| e.write_unaccept_sections(section_ids))?;
        for id in section_ids {
            self.invalidate_section_cache(id);
        }
        self.refresh_sections_in_memory(section_ids);
        self.section_identity_admit_many(section_ids);
        Ok(())
    }

    fn write_unaccept_sections(&mut self, section_ids: &[String]) -> Result<(), String> {
        for id in section_ids {
            let kind: Option<String> = self
                .db
                .query_row(
                    "SELECT section_type FROM sections WHERE id = ?",
                    params![id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| format!("Failed to read section: {}", e))?;
            match kind.as_deref() {
                None => return Err(format!("Section not found: {}", id)),
                Some("auto") => {}
                Some(_) => return Err(format!("Section was not detected: {}", id)),
            }
        }
        for id in section_ids {
            self.db
                .execute(
                    "UPDATE sections SET is_user_defined = 0, updated_at = ? WHERE id = ?",
                    params![super::stamp_now(), id],
                )
                .map_err(|e| format!("Failed to unaccept section: {}", e))?;
            self.drop_section_pin(id);
            self.hand_back_accepted_section(id)?;
            self.record_edit_event(
                id,
                super::history::KIND_UNACCEPTED,
                serde_json::json!({}),
                None,
            )?;
        }
        Ok(())
    }

    /// Put back what the accept of `section_id` took: the pin it held, where
    /// that version still exists, and the name the accept moved onto the row.
    fn hand_back_accepted_section(&mut self, section_id: &str) -> Result<(), String> {
        let details: Option<String> = self
            .db
            .query_row(
                "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? ORDER BY id DESC LIMIT 1",
                params![section_id, super::history::KIND_ACCEPTED],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to read the acceptance: {}", e))?
            .flatten();
        let pin = details
            .and_then(|d| serde_json::from_str::<serde_json::Value>(&d).ok())
            .and_then(|d| d.get("pin").and_then(|v| v.as_i64()));
        if let Some(version) = pin {
            self.db
                .execute(
                    "INSERT OR IGNORE INTO section_pins (section_id, version)
                     SELECT section_id, version FROM section_geometry
                     WHERE section_id = ?1 AND version = ?2",
                    params![section_id, version],
                )
                .map_err(|e| format!("Failed to restore the pin: {}", e))?;
        }
        self.return_row_name_to_intent(section_id)
    }

    fn write_accept_all_sections(&mut self) -> Result<Vec<String>, String> {
        // Land every resolved corridor name on its row before the bulk
        // promotion hides those rows from resolution.
        let named: Vec<String> = self
            .get_named_corridors()
            .into_iter()
            .filter(|c| c.primary)
            .filter_map(|c| c.section_id)
            .collect();
        for id in &named {
            self.adopt_corridor_name(id);
        }
        let pinned: BTreeMap<String, i64> = self
            .db
            .prepare(
                "SELECT section_id, version FROM section_pins WHERE section_id IN
                 (SELECT id FROM sections
                  WHERE section_type = 'auto' AND is_user_defined = 0 AND disabled = 0)",
            )
            .and_then(|mut stmt| {
                stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                    .collect()
            })
            .map_err(|e| format!("Failed to read pins: {}", e))?;
        self.db
            .execute(
                "DELETE FROM section_pins WHERE section_id IN
                 (SELECT id FROM sections
                  WHERE section_type = 'auto' AND is_user_defined = 0 AND disabled = 0)",
                [],
            )
            .map_err(|e| format!("Failed to drop pins: {}", e))?;
        let accepted: Vec<String> = self
            .db
            .prepare(
                "SELECT id FROM sections
                 WHERE section_type = 'auto' AND is_user_defined = 0 AND disabled = 0",
            )
            .and_then(|mut stmt| stmt.query_map([], |row| row.get(0))?.collect())
            .map_err(|e| format!("Failed to list sections to accept: {}", e))?;
        let updated_at = super::stamp_now();
        self.db
            .execute(
                "UPDATE sections SET is_user_defined = 1, updated_at = ?
                 WHERE section_type = 'auto' AND is_user_defined = 0 AND disabled = 0",
                params![updated_at],
            )
            .map_err(|e| format!("Failed to accept sections: {}", e))?;
        for id in &accepted {
            self.record_edit_event(
                id,
                super::history::KIND_ACCEPTED,
                accepted_details(pinned.get(id).copied()),
                None,
            )?;
        }
        Ok(accepted)
    }

    /// Set a new reference activity for a section.
    ///
    /// For **auto-detected sections**: Updates `representative_activity_id` and replaces the
    /// polyline with the new activity's section-matching portion (extracted via spatial overlap).
    ///
    /// For **custom sections**: locates the drawn line on the new activity by geometry,
    /// refuses an activity that does not cover it, and rebuilds the member rows.
    pub fn set_section_reference(
        &mut self,
        section_id: &str,
        activity_id: &str,
    ) -> Result<Vec<String>, String> {
        let done = self.in_write_txn(|e| e.write_set_section_reference(section_id, activity_id));
        self.resync_section_after_edit(section_id, done.is_err());
        done
    }

    fn write_set_section_reference(
        &mut self,
        section_id: &str,
        activity_id: &str,
    ) -> Result<Vec<String>, String> {
        // Every branch below promotes the row to user-defined; the resolved
        // corridor name lands on the row first so the promotion keeps it.
        self.adopt_corridor_name(section_id);
        // Verify activity exists and get its track
        let track = self
            .get_gps_track(activity_id)
            .ok_or_else(|| format!("Activity not found: {}", activity_id))?;

        let section_type: String = self
            .db
            .query_row(
                "SELECT section_type FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .map_err(|_| format!("Section not found: {}", section_id))?;

        let updated_at = super::stamp_now();
        let mut departed = Vec::new();
        let mut version: Option<i64> = None;

        if section_type == "custom" {
            // The stored indices belong to the activity the line was drawn on,
            // so the drawn line is located on the new activity by geometry. A
            // ride that never covers it is refused: clamping would store some
            // other stretch of road as the athlete's line.
            let drawn: Vec<GpsPoint> = self.stored_section_polyline(section_id).unwrap_or_default();
            if drawn.len() < 2 {
                return Err("Section has no polyline to match against".to_string());
            }
            let portions =
                compute_section_portions(activity_id, &track, &drawn, &self.section_config);
            let Some(first) = portions.first() else {
                return Err(format!(
                    "Activity {} does not overlap sufficiently with section {}",
                    activity_id, section_id
                ));
            };
            // A pass is half-open, while the section's own range is the
            // inclusive one the athlete draws.
            let start = first.start_index;
            let end_exclusive = first.end_index;
            let (lo, hi) = (start as usize, end_exclusive as usize);
            if lo + 1 >= hi || hi > track.len() {
                return Err(format!(
                    "Activity {} does not cover section {}",
                    activity_id, section_id
                ));
            }
            let reversed = first.direction == tracematch::Direction::Reverse;
            let polyline = geometry::slice(&track, (activity_id, start, end_exclusive, reversed))
                .ok_or_else(|| {
                format!(
                    "Activity {} does not cover section {}",
                    activity_id, section_id
                )
            })?;

            // The first line the athlete drew survives the overwrite.
            self.back_up_original_line(section_id, &drawn)?;

            version = Some(
                self.record_section_geometry(
                    section_id,
                    &polyline,
                    true,
                    Some((activity_id, start, end_exclusive, reversed)),
                )
                .map_err(|e| format!("Failed to record section geometry: {}", e))?,
            );

            self.write_section_line(
                section_id,
                &polyline,
                Some((activity_id, start, end_exclusive, reversed)),
                LineWrite {
                    is_user_defined: Some(true),
                    clear_backup: false,
                    source: crate::persistence::sections::SOURCE_EXACT,
                    anchor: SourceAnchor::Set(Some((activity_id, start, end_exclusive - 1))),
                    updated_at: &updated_at,
                },
            )
            .map_err(|e| format!("Failed to update section reference: {}", e))?;

            // Every member is matched against the new line, not the old one.
            departed = self.rebuild_section_junctions(section_id, &polyline)?;
        } else {
            // For auto sections, extract the section-matching portion from the new activity's track
            let current_polyline: Vec<GpsPoint> =
                self.stored_section_polyline(section_id).unwrap_or_default();

            if current_polyline.is_empty() {
                return Err("Section has no polyline to match against".to_string());
            }

            let current_distance = calculate_route_distance(&current_polyline);

            let portions = compute_section_portions(
                activity_id,
                &track,
                &current_polyline,
                &self.section_config,
            );
            if portions.is_empty() {
                return Err(format!(
                    "Activity {} does not overlap sufficiently with section {}",
                    activity_id, section_id
                ));
            }

            // Use the first portion's indices to extract the new polyline
            let first = &portions[0];
            let start = first.start_index as usize;
            // A pass is half-open, so `end` is the first index past it.
            let end = (first.end_index as usize).min(track.len());
            let reversed = first.direction == tracematch::Direction::Reverse;
            let new_polyline: Vec<GpsPoint> =
                geometry::slice(&track, (activity_id, start as u32, end as u32, reversed))
                    .ok_or_else(|| {
                        format!(
                            "Activity {} does not cover section {}",
                            activity_id, section_id
                        )
                    })?;
            let new_distance = calculate_route_distance(&new_polyline);

            log::info!(
                "veloqrs: [set_section_reference] section={} activity={} \
                 track_points={} portion_points={} current_distance={:.0}m new_distance={:.0}m",
                section_id,
                activity_id,
                track.len(),
                new_polyline.len(),
                current_distance,
                new_distance,
            );

            // Sanity check: if extracted portion is > 3x the original section length,
            // the matching likely went wrong (e.g. parallel road included). In that case,
            // only update the representative_activity_id without replacing the polyline.
            let max_allowed_distance = current_distance * 3.0;
            if new_distance > max_allowed_distance {
                log::warn!(
                    "veloqrs: [set_section_reference] Extracted portion ({:.0}m) exceeds 3x \
                     original section length ({:.0}m). Keeping original polyline, only updating \
                     representative_activity_id.",
                    new_distance,
                    current_distance,
                );

                self.db
                    .execute(
                        "UPDATE sections SET
                            representative_activity_id = ?,
                            rep_start_index = NULL,
                            rep_end_index = NULL,
                            rep_reversed = 0,
                            geometry_source = ?,
                            is_user_defined = 1,
                            updated_at = ?
                         WHERE id = ?",
                        params![
                            activity_id,
                            crate::persistence::sections::SOURCE_CONSENSUS,
                            updated_at,
                            section_id
                        ],
                    )
                    .map_err(|e| format!("Failed to update section reference: {}", e))?;
            } else {
                self.back_up_original_line(section_id, &current_polyline)?;

                version = Some(
                    self.record_section_geometry(
                        section_id,
                        &new_polyline,
                        true,
                        Some((activity_id, start as u32, end as u32, reversed)),
                    )
                    .map_err(|e| format!("Failed to record section geometry: {}", e))?,
                );

                self.write_section_line(
                    section_id,
                    &new_polyline,
                    Some((activity_id, start as u32, end as u32, reversed)),
                    LineWrite {
                        is_user_defined: Some(true),
                        clear_backup: false,
                        source: crate::persistence::sections::SOURCE_EXACT,
                        anchor: SourceAnchor::Keep,
                        updated_at: &updated_at,
                    },
                )
                .map_err(|e| format!("Failed to update section reference: {}", e))?;

                // Re-match all activities against the new polyline
                departed = self.rematch_section_activities(section_id, &new_polyline)?;
            }

            // Add the new reference activity with proper portion details (all laps)
            // (rematch only includes previously-associated activities). A ride
            // attached by hand already holds the rows its relaxed cut gave it,
            // and a ride that holds rows keeps them: the stored cut and the new
            // line can start a pass a few points apart, which would stack a
            // second row beside the one the rematch wrote.
            if !self
                .forced_activity_ids(section_id)
                .iter()
                .any(|id| id == activity_id)
                && !self.holds_section_rows(section_id, activity_id)
            {
                let heartrate = self.load_heartrate_series(activity_id);
                let power = self.load_power_series(activity_id);
                for portion in &portions {
                    self.add_section_activity_with_portion(
                        section_id,
                        portion,
                        heartrate.as_deref(),
                        power.as_deref(),
                    )?;
                }
            }
        }

        // Invalidate cache so next fetch gets fresh data
        self.invalidate_section_cache(section_id);

        // Refresh in-memory section (for auto sections)
        self.refresh_section_in_memory(section_id);

        // Setting a reference promotes an auto section to user-defined; relinquish
        // it from the registry so detection stops re-emitting its (edited) ground.
        self.drop_section_pin(section_id);
        self.invalidate_perf_cache();
        self.section_identity_relinquish(section_id);

        self.record_edit_event(
            section_id,
            super::history::KIND_REFERENCE_SET,
            serde_json::json!({ "activity_id": activity_id }),
            version,
        )?;

        Ok(departed)
    }

    /// Rebuild a section's junction rows against its new line, the step every
    /// geometry edit ends with. A custom section rescans the library, an auto
    /// section re-cuts the rides it holds. Both carry the athlete's decisions
    /// across and return the rides attached by hand that the new line no
    /// longer reaches.
    pub(super) fn rebuild_section_junctions(
        &mut self,
        section_id: &str,
        polyline: &[GpsPoint],
    ) -> Result<Vec<String>, String> {
        let (section_type, sport_type): (String, String) = self
            .db
            .query_row(
                "SELECT section_type, sport_type FROM sections WHERE id = ?",
                params![section_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|e| format!("Failed to read section {}: {}", section_id, e))?;
        if section_type != "custom" {
            return self.rematch_section_activities(section_id, polyline);
        }
        self.rescan_section_junctions(section_id, polyline, &sport_type)
    }

    /// Rewrite a section's rows from a scan of the whole library, carrying the
    /// athlete's decisions across. Rides stored while the section was out of
    /// memory are found here, which a re-cut of the held rides cannot do.
    pub(super) fn rescan_section_junctions(
        &mut self,
        section_id: &str,
        polyline: &[GpsPoint],
        sport_type: &str,
    ) -> Result<Vec<String>, String> {
        let decisions = self.capture_user_decisions(section_id);
        // A member whose track does not read cannot be re-cut, so its rows stay
        // as the athlete left them rather than going with the rest.
        let unreadable = self.unreadable_members(&self.member_ids(section_id, &decisions));
        self.delete_section_rows_except(section_id, &unreadable)?;
        self.match_activities_to_section(section_id, polyline, sport_type)?;
        self.restore_user_decisions(section_id, polyline, &decisions)
    }

    /// Re-match activities against an updated section polyline.
    /// Checks all previously-associated activities and keeps only those that
    /// still overlap, and returns the rides attached by hand that left.
    /// A member whose track does not read keeps its rows, exclusion and
    /// attachment: it is unknown, not departed.
    pub(super) fn rematch_section_activities(
        &mut self,
        section_id: &str,
        new_polyline: &[GpsPoint],
    ) -> Result<Vec<String>, String> {
        self.rematch_section_rows(section_id, new_polyline)
            .map(|(departed, _)| departed)
    }

    /// The rematch, also naming the members it could not read and so left
    /// untouched. A caller that stamps a rule over the result is not complete
    /// while that list is not empty.
    pub(super) fn rematch_section_rows(
        &mut self,
        section_id: &str,
        new_polyline: &[GpsPoint],
    ) -> Result<(Vec<String>, Vec<String>), String> {
        // ALL members, excluded ones included: the flag is a user
        // decision and must survive the rebuild, not vanish with the rows.
        let decisions = self.capture_user_decisions(section_id);
        let activity_ids = self.member_ids(section_id, &decisions);

        if activity_ids.is_empty() || new_polyline.is_empty() {
            return Ok((Vec::new(), Vec::new()));
        }

        let line = tracematch::PreparedLine::new(new_polyline, &self.section_config);
        let mut unreadable = Vec::new();
        // Each member's rows are replaced only once its track has read, so a
        // member that cannot be read keeps what it had. Forced rides are
        // re-cut by the restore below.
        for aid in activity_ids
            .iter()
            .filter(|id| !decisions.forced.contains(id))
        {
            let Some(track) = self.get_gps_track(aid) else {
                unreadable.push(aid.clone());
                continue;
            };
            self.db
                .execute(
                    "DELETE FROM section_activities WHERE section_id = ? AND activity_id = ?",
                    params![section_id, aid],
                )
                .map_err(|e| format!("Failed to clear section activities: {}", e))?;
            // Re-add only what still matches, with full portion details (all laps)
            if let Some(line) = &line {
                let heartrate = self.load_heartrate_series(aid);
                let power = self.load_power_series(aid);
                for portion in line.portions(aid, &track) {
                    self.add_section_activity_with_portion(
                        section_id,
                        &portion,
                        heartrate.as_deref(),
                        power.as_deref(),
                    )?;
                }
            }
        }
        let departed = self.restore_user_decisions(section_id, new_polyline, &decisions)?;
        for aid in &decisions.forced {
            if self.get_gps_track(aid).is_none() {
                unreadable.push(aid.clone());
            }
        }
        unreadable.sort();
        unreadable.dedup();
        Ok((departed, unreadable))
    }

    /// Every ride a section holds: those with live rows, those excluded
    /// whole, and those attached by hand.
    fn member_ids(&self, section_id: &str, decisions: &UserDecisions) -> Vec<String> {
        let mut ids = self.get_section_activity_ids(section_id);
        ids.extend(decisions.full.iter().cloned());
        ids.extend(decisions.forced.iter().cloned());
        ids.sort();
        ids.dedup();
        ids
    }

    /// The ids among `activity_ids` whose stored track does not read.
    pub(super) fn unreadable_members(&self, activity_ids: &[String]) -> Vec<String> {
        activity_ids
            .iter()
            .filter(|id| self.get_gps_track(id).is_none())
            .cloned()
            .collect()
    }

    /// Delete a section's junction rows except those of `keep`.
    fn delete_section_rows_except(&self, section_id: &str, keep: &[String]) -> Result<(), String> {
        let mut sql = String::from("DELETE FROM section_activities WHERE section_id = ?");
        if !keep.is_empty() {
            sql.push_str(" AND activity_id NOT IN (");
            sql.push_str(&question_marks(keep.len()));
            sql.push(')');
        }
        let args = std::iter::once(section_id).chain(keep.iter().map(String::as_str));
        self.db
            .execute(&sql, rusqlite::params_from_iter(args))
            .map(|_| ())
            .map_err(|e| format!("Failed to clear section activities: {}", e))
    }

    /// Manually attach one activity to one section, for the activity
    /// screen's "should have matched" affordance. The bar relaxes because the
    /// user has already asserted the match: every traversal the forced cut
    /// finds is written, and the attachment is recorded so each later junction
    /// rebuild re-cuts the ride the same way instead of dropping it at the
    /// strict bar. Idempotent: a pair that already holds junction rows is left
    /// alone, detection's per-lap rows must not gain a stacked duplicate at a
    /// different start index.
    #[doc(hidden)]
    pub fn rematch_activity_to_section(
        &mut self,
        activity_id: &str,
        section_id: &str,
    ) -> Result<bool, String> {
        self.rematch_told(activity_id, section_id, true)
    }

    /// [`Self::rematch_activity_to_section`] for a restore, whose ledger rows
    /// the record carries, so the attach writes none of its own.
    pub(crate) fn rematch_activity_to_section_unrecorded(
        &mut self,
        activity_id: &str,
        section_id: &str,
    ) -> Result<bool, String> {
        self.rematch_told(activity_id, section_id, false)
    }

    fn rematch_told(
        &mut self,
        activity_id: &str,
        section_id: &str,
        told: bool,
    ) -> Result<bool, String> {
        let track = match self.get_gps_track(activity_id) {
            Some(t) if t.len() >= 3 => t,
            _ => return Ok(false),
        };
        let polyline = match self.get_sections().iter().find(|s| s.id == section_id) {
            Some(s) if !s.polyline.is_empty() => s.polyline.clone(),
            _ => return Ok(false),
        };
        if self.holds_section_rows(section_id, activity_id) {
            return Ok(true);
        }

        let portions = forced_portions(activity_id, &track, &polyline, &self.section_config);
        if portions.is_empty() {
            return Ok(false);
        }
        let heartrate = self.load_heartrate_series(activity_id);
        let power = self.load_power_series(activity_id);
        self.in_write_txn(|engine| {
            let before = super::changes::members_on(&engine.db, section_id)
                .map_err(|err| format!("Failed to read the section's passes: {err}"))?;
            for portion in &portions {
                engine.add_section_activity_with_portion(
                    section_id,
                    portion,
                    heartrate.as_deref(),
                    power.as_deref(),
                )?;
            }
            engine.record_forced_match(section_id, activity_id)?;
            if !told {
                return Ok(());
            }
            super::changes::write_change_on(
                &engine.db,
                super::changes::ChangeDraft::new(
                    section_id,
                    super::history::KIND_ATTACHED,
                    super::changes::Actor::Athlete,
                )
                .details(Some(
                    serde_json::json!({ "activity_id": activity_id }).to_string(),
                ))
                .members_before(Some(&before)),
            )
            .map(|_| ())
            .map_err(|err| format!("Failed to record the attach: {err}"))
        })?;
        self.refresh_section_in_memory(section_id);
        self.invalidate_section_cache(section_id);
        self.invalidate_perf_cache();
        self.refresh_section_badges(&[section_id]);
        Ok(true)
    }

    /// Restore exclusions after a junction rebuild. Fully excluded
    /// activities flag every new row. A partially excluded activity carries
    /// its per-lap state onto the nearest rebuilt row by `start_index`, so
    /// the small index shifts a geometry edit causes are absorbed; a lap
    /// further than half the smallest gap between adjacent laps, before the
    /// edit or after it, is dropped rather than guessed, and so is a carry
    /// that would leave every rebuilt row excluded when a lap was included. An excluded activity that no longer
    /// matches the new line has no rows, and nothing to carry.
    pub(super) fn reapply_exclusions(
        &self,
        section_id: &str,
        snapshot: &UserDecisions,
    ) -> Result<(), String> {
        for aid in &snapshot.full {
            self.db
                .execute(
                    "UPDATE section_activities SET excluded = 1 WHERE section_id = ? AND activity_id = ?",
                    params![section_id, aid],
                )
                .map_err(|e| format!("Failed to reapply exclusion: {}", e))?;
        }
        for (aid, carried) in &snapshot.partial {
            let rebuilt: Vec<u32> = {
                let mut stmt = self
                    .db
                    .prepare(
                        "SELECT start_index FROM section_activities
                         WHERE section_id = ? AND activity_id = ? ORDER BY start_index",
                    )
                    .map_err(|e| format!("Failed to read rebuilt laps: {}", e))?;
                stmt.query_map(params![section_id, aid], |row| row.get(0))
                    .map_err(|e| format!("Failed to read rebuilt laps: {}", e))?
                    .filter_map(|r| r.ok())
                    .collect()
            };
            for start in assign_carried_exclusions(carried, &rebuilt) {
                self.db
                    .execute(
                        "UPDATE section_activities SET excluded = 1
                         WHERE section_id = ? AND activity_id = ? AND start_index = ?",
                        params![section_id, aid, start],
                    )
                    .map_err(|e| format!("Failed to reapply lap exclusion: {}", e))?;
            }
        }
        Ok(())
    }

    /// Read every decision the athlete made on a section's rows before a
    /// junction rebuild deletes them.
    pub(super) fn capture_user_decisions(&self, section_id: &str) -> UserDecisions {
        let mut decisions = self.capture_exclusions(section_id);
        decisions.forced = self.forced_activity_ids(section_id);
        decisions
    }

    /// The id, name and date of each ride an edit took out of a section, read
    /// from the library so the screen names the ride without a second lookup.
    /// A ride the library no longer holds is left out.
    pub fn departed_rides(&self, activity_ids: &[String]) -> Vec<(String, String, i64)> {
        activity_ids
            .iter()
            .filter_map(|id| {
                crate::persistence::fitness::performances::laps::activity_meta(&self.db, id)
                    .map(|(name, date)| (id.clone(), name, date))
            })
            .collect()
    }

    /// Put the athlete's decisions back after a junction rebuild against
    /// `line`. Each ride attached by hand is cut at the relaxed bar and only
    /// there: whatever the strict pass wrote for it goes, since its passes
    /// start at other indices and one pass would count twice. A ride the
    /// relaxed cut no longer finds loses its rows and its record, and is
    /// returned. Exclusions are reapplied last, onto the rows as they stand.
    pub(super) fn restore_user_decisions(
        &self,
        section_id: &str,
        line: &[GpsPoint],
        decisions: &UserDecisions,
    ) -> Result<Vec<String>, String> {
        let mut departed = Vec::new();
        for aid in &decisions.forced {
            // A track that does not read says nothing about the line: the ride
            // keeps its rows and its record until it can be cut again.
            let Some(track) = self.get_gps_track(aid) else {
                continue;
            };
            self.db
                .execute(
                    "DELETE FROM section_activities WHERE section_id = ? AND activity_id = ?",
                    params![section_id, aid],
                )
                .map_err(|e| format!("Failed to clear a forced ride's rows: {}", e))?;
            let portions = forced_portions(aid, &track, line, &self.section_config);
            if portions.is_empty() {
                self.db
                    .execute(
                        "DELETE FROM section_forced_matches WHERE section_id = ? AND activity_id = ?",
                        params![section_id, aid],
                    )
                    .map_err(|e| format!("Failed to drop a forced match: {}", e))?;
                departed.push(aid.clone());
                continue;
            }
            let heartrate = self.load_heartrate_series(aid);
            let power = self.load_power_series(aid);
            for portion in &portions {
                self.insert_section_activity_with_sensors(
                    section_id,
                    aid,
                    &portion.direction,
                    portion.start_index,
                    portion.end_index,
                    portion.distance_meters,
                    heartrate.as_deref(),
                    power.as_deref(),
                )?;
            }
            // A merge carries the donor's forced rides onto the section kept.
            self.record_forced_match(section_id, aid)?;
        }
        self.reapply_exclusions(section_id, decisions)?;
        Ok(departed)
    }

    /// Record that the athlete attached a ride to a section by hand. A pair
    /// already recorded keeps the time it was first attached.
    pub(super) fn record_forced_match(
        &self,
        section_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        let forced_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        self.db
            .execute(
                "INSERT OR IGNORE INTO section_forced_matches (section_id, activity_id, forced_at)
                 VALUES (?, ?, ?)",
                params![section_id, activity_id, forced_at],
            )
            .map_err(|e| format!("Failed to record a forced match: {}", e))?;
        Ok(())
    }

    /// Whether a ride already holds junction rows for a section. A write that
    /// finds them leaves them in place, so a pass cut at another start index
    /// does not add a second row beside them.
    pub(super) fn holds_section_rows(&self, section_id: &str, activity_id: &str) -> bool {
        self.db
            .query_row(
                "SELECT COUNT(*) FROM section_activities WHERE section_id = ? AND activity_id = ?",
                params![section_id, activity_id],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0)
            > 0
    }

    /// The rides attached to a section by hand.
    pub(super) fn forced_activity_ids(&self, section_id: &str) -> Vec<String> {
        self.forced_ids(
            "SELECT activity_id FROM section_forced_matches WHERE section_id = ? ORDER BY activity_id",
            section_id,
        )
    }

    /// The sections a ride was attached to by hand.
    fn forced_section_ids(&self, activity_id: &str) -> Vec<String> {
        self.forced_ids(
            "SELECT section_id FROM section_forced_matches WHERE activity_id = ? ORDER BY section_id",
            activity_id,
        )
    }

    fn forced_ids(&self, sql: &str, key: &str) -> Vec<String> {
        let Ok(mut stmt) = self.db.prepare_cached(sql) else {
            return Vec::new();
        };
        stmt.query_map(params![key], |row| row.get(0))
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default()
    }

    /// Read a section's exclusion state before a junction rebuild deletes
    /// the rows that carry it.
    pub(super) fn capture_exclusions(&self, section_id: &str) -> UserDecisions {
        let any: bool = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM section_activities
                 WHERE section_id = ? AND excluded = 1)",
                params![section_id],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if !any {
            return UserDecisions::default();
        }
        let mut rows: Vec<(String, u32, bool)> = Vec::new();
        if let Ok(mut stmt) = self.db.prepare(
            "SELECT activity_id, start_index, excluded FROM section_activities
             WHERE section_id = ? ORDER BY activity_id, start_index",
        ) && let Ok(mapped) = stmt.query_map(params![section_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get::<_, i64>(2)? != 0))
        }) {
            rows.extend(mapped.filter_map(|r| r.ok()));
        }
        let mut snapshot = UserDecisions::default();
        let mut i = 0;
        while i < rows.len() {
            let aid = rows[i].0.clone();
            let mut carry = LapCarry {
                excluded: Vec::new(),
                included: Vec::new(),
            };
            while i < rows.len() && rows[i].0 == aid {
                if rows[i].2 {
                    carry.excluded.push(rows[i].1);
                } else {
                    carry.included.push(rows[i].1);
                }
                i += 1;
            }
            if carry.excluded.is_empty() {
                continue;
            }
            if carry.included.is_empty() {
                snapshot.full.push(aid);
            } else {
                snapshot.partial.push((aid, carry));
            }
        }
        snapshot
    }

    /// Reset a section's reference to automatic (algorithm-selected).
    /// Clears is_user_defined on a detected section; a drawn one stays user-made.
    pub fn reset_section_reference(&mut self, section_id: &str) -> Result<Vec<String>, String> {
        let done = self.in_write_txn(|e| e.write_reset_section_reference(section_id));
        self.resync_section_after_edit(section_id, done.is_err());
        done
    }

    fn write_reset_section_reference(&mut self, section_id: &str) -> Result<Vec<String>, String> {
        // A reference change backs the original line up; resetting puts it
        // back the same way a bounds reset does, so "reset to automatic"
        // restores the shape and not only the flag.
        let restored_line = self.has_original_bounds(section_id);
        let departed = if restored_line {
            self.reset_section_bounds(section_id)?
        } else {
            Vec::new()
        };
        // Drop the polyline backup with the demotion: the catalogue save
        // wipes only backup-free auto rows before re-inserting from
        // memory, so a demoted row still carrying its backup collides.
        // A drawn section is user-made whatever its reference, as a bounds
        // reset keeps it, so only a detected one is demoted here.
        self.db
            .execute(
                "UPDATE sections SET
                     is_user_defined = CASE WHEN section_type = 'custom' THEN 1 ELSE 0 END,
                     original_polyline_blob = NULL, original_polyline_json = NULL
                 WHERE id = ?",
                params![section_id],
            )
            .map_err(|e| format!("Failed to reset section reference: {}", e))?;
        self.drop_section_pin(section_id);

        // Invalidate cache so next fetch gets fresh data
        self.invalidate_section_cache(section_id);
        self.invalidate_perf_cache();

        // Refresh in-memory section (for auto sections)
        self.refresh_section_in_memory(section_id);

        self.section_identity_admit(section_id);

        // The restored line, when there was one, is the bounds reset's version.
        let version = if restored_line {
            self.section_geometry_versions(section_id)
                .last()
                .map(|v| v.version)
        } else {
            None
        };
        self.record_edit_event(
            section_id,
            super::history::KIND_REFERENCE_RESET,
            serde_json::json!({}),
            version,
        )?;

        Ok(departed)
    }

    /// The auto section whose line shares ground with `section_id`'s and that is
    /// live once `section_id` is gone: an auto row it hides shows again with it.
    fn auto_section_on_ground(&self, section_id: &str) -> Result<Option<String>, String> {
        let line = self.stored_section_polyline(section_id)?;
        let mut stmt = self
            .db
            .prepare(
                "SELECT id FROM sections
                 WHERE is_user_defined = 0 AND id <> ?
                   AND (superseded_by IS NULL OR superseded_by = ?)
                 ORDER BY id",
            )
            .map_err(|e| format!("Failed to find auto sections: {e}"))?;
        let ids: Vec<String> = stmt
            .query_map(params![section_id, section_id], |row| row.get(0))
            .map_err(|e| format!("Failed to find auto sections: {e}"))?
            .collect::<rusqlite::Result<_>>()
            .map_err(|e| format!("Failed to read auto sections: {e}"))?;
        drop(stmt);
        for id in ids {
            let other = self.stored_section_polyline(&id)?;
            if shares_ground(&line, &other) {
                return Ok(Some(id));
            }
        }
        Ok(None)
    }

    /// Delete a section the athlete made. A detected section is only disabled,
    /// so deleting one is refused and nothing changes.
    pub fn delete_user_made_section(&mut self, section_id: &str) -> Result<(), String> {
        let user_made: Option<bool> = self
            .db
            .query_row(
                "SELECT is_user_defined FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to read the section: {e}"))?;
        match user_made {
            None => Err(format!("Section not found: {section_id}")),
            Some(false) => Err(format!(
                "Section {section_id} was detected, not made by you, so it can be disabled but not deleted"
            )),
            Some(true) => self.delete_section(section_id),
        }
    }

    /// Delete a section.
    pub fn delete_section(&mut self, section_id: &str) -> Result<(), String> {
        let restored = self.in_write_txn(|engine| {
            // Every deleted section is the athlete's to bring back, so it goes
            // to the retired list rather than vanishing, its live state
            // archived first when none is held: into the auto section on its
            // ground when one is live, else dissolved.
            let into = engine.auto_section_on_ground(section_id)?;
            engine.record_deleted_intent(section_id, into.is_some());
            match into {
                Some(auto) => engine.retire_section_to_ledger(
                    section_id,
                    super::history::KIND_SUPERSEDED,
                    Some(&auto),
                ),
                None => engine.retire_section_to_ledger(section_id, "dissolved", None),
            }
        })?;

        // Invalidate cache
        self.invalidate_section_cache(section_id);
        for id in &restored {
            self.invalidate_section_cache(id);
        }
        self.refresh_superseded_ids();

        // Remove from in-memory cache and relinquish from the identity registry so
        // a later detect neither carries nor re-mints the removed section.
        self.remove_section_from_memory(section_id);
        self.drop_section_pin(section_id);
        self.section_identity_relinquish(section_id);

        // The removed section's chips go, and a section it hid shows its own
        // again.
        self.refresh_section_badges(&[section_id]);
        self.refresh_section_badges(&restored);

        Ok(())
    }
}

#[cfg(test)]
thread_local! {
    static ATTACH_CUTS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
#[path = "tests/forced_matches.rs"]
mod forced_matches;

#[cfg(test)]
#[path = "tests/unreadable_tracks.rs"]
mod unreadable_tracks;

#[cfg(test)]
#[path = "tests/registry_excluded_members.rs"]
mod registry_excluded_members;

#[cfg(test)]
#[path = "tests/registry_admit_one.rs"]
mod registry_admit_one;

#[cfg(test)]
#[path = "tests/registry_recut.rs"]
mod registry_recut;

#[cfg(test)]
#[path = "tests/bulk_acceptance.rs"]
mod bulk_acceptance;

#[cfg(test)]
#[path = "tests/bulk_visibility.rs"]
mod bulk_visibility;

#[cfg(test)]
#[path = "tests/athlete_ledger.rs"]
mod athlete_ledger;

/// The details an `accepted` event stores: the version the section was pinned
/// at, when it was, so an undo can pin it there again.
fn accepted_details(pin: Option<i64>) -> serde_json::Value {
    match pin {
        Some(version) => serde_json::json!({ "pin": version }),
        None => serde_json::json!({}),
    }
}

#[cfg(test)]
mod tests {

    use super::*;

    use crate::persistence::commit_counter;

    /// A straight run of points, long enough that the matcher takes it for a
    /// traversal of a section cut from the same ground.
    fn track() -> Vec<GpsPoint> {
        (0..200)
            .map(|i| GpsPoint {
                latitude: 46.2 + f64::from(i) * 0.0001,
                longitude: 7.3,
                elevation: None,
            })
            .collect()
    }

    /// One activity over ground that `sections` sections already cover.
    fn engine_over_sections(sections: usize) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let points = track();
        engine
            .add_activity("a1".to_string(), points.clone(), "Ride".to_string())
            .unwrap();
        let json = serde_json::to_string(&points).unwrap();
        for s in 0..sections {
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?, 'auto', ?, 'Ride', ?, 2200.0, 0, 1, '2026-01-01T00:00:00Z',
                        46.2, 46.22, 7.3, 7.3)",
                    params![format!("s{s}"), format!("Section {s}"), json],
                )
                .unwrap();
        }
        engine.load_sections().unwrap();
        engine
    }

    fn drawn_section(engine: &mut PersistentEngine) -> Result<String, String> {
        let points = track();
        engine.create_section(CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: points.clone(),
            distance_meters: tracematch::matching::calculate_route_distance(&points),
            name: Some("Drawn".to_string()),
            source_activity_id: Some("a1".to_string()),
            start_index: Some(0),
            end_index: Some(199),
        })
    }

    fn lap_times(engine: &PersistentEngine, section_id: &str) -> Vec<Option<f64>> {
        let mut stmt = engine
            .db
            .prepare("SELECT lap_time FROM section_activities WHERE section_id = ?")
            .unwrap();
        stmt.query_map(params![section_id], |row| row.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    }

    fn with_one_second_stream(engine: &mut PersistentEngine) {
        let times: Vec<u32> = (0..200).collect();
        engine.store_time_streams_flat(&["a1".to_string()], &times, &[0, 200]);
    }

    #[test]
    fn a_new_section_cannot_take_a_name_another_section_shows() {
        let mut engine = engine_over_sections(0);
        drawn_section(&mut engine).unwrap();

        let second = drawn_section(&mut engine);

        assert!(second.is_err(), "{second:?}");
        assert_eq!(engine.get_sections().len(), 1);
    }

    #[test]
    fn a_new_section_cannot_take_a_numbered_label_another_section_holds() {
        let mut engine = engine_over_sections(3);
        let points = track();
        let created = engine.create_section(CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: points.clone(),
            distance_meters: tracematch::matching::calculate_route_distance(&points),
            name: Some("Section 3".to_string()),
            source_activity_id: Some("a1".to_string()),
            start_index: Some(0),
            end_index: Some(199),
        });

        assert!(created.is_err(), "{created:?}");
    }

    #[test]
    fn a_drawn_section_rows_carry_the_measured_lap_time() {
        let mut engine = engine_over_sections(0);
        with_one_second_stream(&mut engine);
        let custom = drawn_section(&mut engine).unwrap();

        let laps = lap_times(&engine, &custom);
        assert!(!laps.is_empty());
        assert!(laps.iter().all(|t| t.is_some_and(|t| t > 0.0)), "{laps:?}");
    }

    #[test]
    fn drawing_and_deleting_a_section_hides_then_restores_every_covered_auto_section() {
        let mut engine = engine_over_sections(2);
        let custom = drawn_section(&mut engine).unwrap();
        for id in ["s0", "s1"] {
            assert_eq!(
                engine
                    .db
                    .query_row(
                        "SELECT superseded_by FROM sections WHERE id = ?",
                        params![id],
                        |row| row.get::<_, Option<String>>(0),
                    )
                    .unwrap(),
                Some(custom.clone()),
            );
            assert!(!engine.get_section_summaries().iter().any(|s| s.id == id));
        }
        engine.delete_section(&custom).unwrap();
        assert!(engine.delete_section(&custom).is_err());
        for id in ["s0", "s1"] {
            assert!(engine.get_section_summaries().iter().any(|s| s.id == id));
            assert!(engine.get_visible_sections().iter().any(|s| s.id == id));
        }
        let retired = engine.retired_sections();
        assert_eq!(retired.len(), 1);
        assert_eq!(retired[0].section_id, custom);
    }

    /// Two detected sections laid end to end over the whole track: `s0` on the
    /// first half, `s1` on the second.
    fn engine_over_two_halves() -> PersistentEngine {
        let mut engine = engine_over_sections(0);
        let points = track();
        for (id, line) in [("s0", &points[..100]), ("s1", &points[100..])] {
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at)
                     VALUES (?, 'auto', ?, 'Ride', ?, 1100.0, 0, 1, '2026-01-01T00:00:00Z')",
                    params![id, id, serde_json::to_string(line).unwrap()],
                )
                .unwrap();
        }
        engine.load_sections().unwrap();
        engine
    }

    fn hidden_by(engine: &PersistentEngine, id: &str) -> Option<String> {
        engine
            .db
            .query_row(
                "SELECT superseded_by FROM sections WHERE id = ?",
                params![id],
                |row| row.get(0),
            )
            .unwrap()
    }

    fn listed(engine: &PersistentEngine, id: &str) -> bool {
        engine.get_section_summaries().iter().any(|s| s.id == id)
    }

    #[test]
    fn trimming_a_drawn_section_shows_the_detected_section_it_no_longer_covers() {
        let mut engine = engine_over_two_halves();
        let custom = drawn_section(&mut engine).unwrap();
        assert_eq!(hidden_by(&engine, "s1"), Some(custom.clone()));

        engine.trim_section(&custom, 0, 99).unwrap();

        assert_eq!(hidden_by(&engine, "s1"), None);
        assert!(listed(&engine, "s1"));
        assert_eq!(hidden_by(&engine, "s0"), Some(custom));
        assert!(!listed(&engine, "s0"));
    }

    #[test]
    fn shortening_a_drawn_section_through_expand_shows_the_detected_section_it_no_longer_covers() {
        let mut engine = engine_over_two_halves();
        let custom = drawn_section(&mut engine).unwrap();
        assert_eq!(hidden_by(&engine, "s1"), Some(custom.clone()));

        engine.expand_section_bounds(&custom, "a1", 0, 99).unwrap();

        assert_eq!(hidden_by(&engine, "s1"), None);
        assert!(listed(&engine, "s1"));
        assert_eq!(hidden_by(&engine, "s0"), Some(custom));
    }

    #[test]
    fn moving_a_drawn_section_back_over_a_released_section_hides_it_again() {
        let mut engine = engine_over_two_halves();
        let custom = drawn_section(&mut engine).unwrap();
        engine.trim_section(&custom, 0, 99).unwrap();
        assert_eq!(hidden_by(&engine, "s1"), None);

        engine.expand_section_bounds(&custom, "a1", 0, 199).unwrap();

        assert_eq!(hidden_by(&engine, "s1"), Some(custom));
        assert!(!listed(&engine, "s1"));
    }

    #[test]
    fn a_release_clears_the_pair_a_catalogue_wipe_holds_for_the_section() {
        let mut engine = engine_over_two_halves();
        let custom = drawn_section(&mut engine).unwrap();
        super::super::catalogue::write_held_supersessions(
            &engine.db,
            &[
                ("s1".to_string(), custom.clone()),
                ("s_other".to_string(), custom.clone()),
            ],
        )
        .unwrap();

        engine.trim_section(&custom, 0, 99).unwrap();

        assert_eq!(
            super::super::catalogue::held_supersessions(&engine.db),
            vec![("s_other".to_string(), custom)]
        );
    }

    #[test]
    fn a_pair_the_athlete_chose_stays_hidden_when_the_drawn_section_stops_covering_it() {
        let mut engine = engine_over_sections(0);
        let points = track();
        // The detected section holds two thirds of its length inside the drawn
        // one, under the bar a draw hides at, so only a choice hides it.
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at)
                 VALUES ('s_partial', 'auto', 's_partial', 'Ride', ?, 1650.0, 0, 1,
                    '2026-01-01T00:00:00Z')",
                params![serde_json::to_string(&points[50..]).unwrap()],
            )
            .unwrap();
        engine.load_sections().unwrap();
        let custom = engine
            .create_section(CreateSectionParams {
                sport_type: "Ride".to_string(),
                polyline: points[..150].to_vec(),
                distance_meters: tracematch::matching::calculate_route_distance(&points[..150]),
                name: Some("Drawn".to_string()),
                source_activity_id: Some("a1".to_string()),
                start_index: Some(0),
                end_index: Some(149),
            })
            .unwrap();
        assert_eq!(hidden_by(&engine, "s_partial"), None);
        assert!(engine.prefer_section(&custom, "s_partial").unwrap());
        assert_eq!(hidden_by(&engine, "s_partial"), Some(custom.clone()));
        let chosen: Option<bool> = engine
            .db
            .query_row(
                "SELECT json_extract(details, '$.chosen') FROM section_history
                 WHERE section_id = 's_partial' AND kind = 'superseded'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(chosen, Some(true));

        engine.trim_section(&custom, 0, 99).unwrap();

        assert_eq!(hidden_by(&engine, "s_partial"), Some(custom));
        assert!(!listed(&engine, "s_partial"));
    }

    #[test]
    fn a_pair_an_older_build_wrote_with_no_overlap_is_read_as_chosen() {
        let mut engine = engine_over_two_halves();
        let custom = drawn_section(&mut engine).unwrap();
        engine
            .db
            .execute(
                "UPDATE section_history SET details = json_set(details, '$.overlap_fraction', NULL)
                 WHERE section_id = 's1' AND kind = 'superseded'",
                [],
            )
            .unwrap();

        engine.trim_section(&custom, 0, 99).unwrap();

        assert_eq!(hidden_by(&engine, "s1"), Some(custom));
    }

    #[test]
    fn a_failed_supersession_rolls_back_the_draw_and_all_flags() {
        let mut engine = engine_over_sections(2);
        engine.db.execute_batch(
            "CREATE TRIGGER reject_second_supersession BEFORE UPDATE OF superseded_by ON sections
             WHEN NEW.id = 's1' AND NEW.superseded_by IS NOT NULL
             BEGIN SELECT RAISE(FAIL, 'reject'); END",
        ).unwrap();

        assert!(drawn_section(&mut engine).is_err());
        let custom_rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM sections WHERE section_type = 'custom'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let hidden_rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM sections WHERE superseded_by IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!((custom_rows, hidden_rows), (0, 0));
    }

    #[test]
    fn an_unreadable_auto_row_is_skipped_and_stays_visible_while_the_draw_supersedes_the_rest() {
        let mut engine = engine_over_sections(2);
        engine
            .db
            .execute(
                "UPDATE sections SET polyline_json = 'invalid' WHERE id = 's0'",
                [],
            )
            .unwrap();

        let custom = drawn_section(&mut engine).unwrap();

        let custom_rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM sections WHERE section_type = 'custom'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(custom_rows, 1);
        let superseded_by = |id: &str| -> Option<String> {
            engine
                .db
                .query_row(
                    "SELECT superseded_by FROM sections WHERE id = ?",
                    params![id],
                    |row| row.get(0),
                )
                .unwrap()
        };
        assert_eq!(superseded_by("s1"), Some(custom.clone()));
        assert_eq!(superseded_by("s0"), None);
        assert!(engine.get_section_summaries().iter().any(|s| s.id == "s0"));
        assert_eq!(
            engine.find_superseded_auto_sections(&custom, 50.0, 0.8),
            vec!["s1".to_string()]
        );
    }

    #[test]
    fn a_catalogue_save_keeps_superseded_auto_sections_hidden() {
        let mut engine = engine_over_sections(2);
        let (_, portions) = engine.attach_activity_junctions("a1").unwrap();
        assert!(portions >= 2);
        engine.load_sections().unwrap();
        let custom = drawn_section(&mut engine).unwrap();

        engine.save_sections_with_events(&[]).unwrap();

        for id in ["s0", "s1"] {
            let superseded_by: Option<String> = engine
                .db
                .query_row(
                    "SELECT superseded_by FROM sections WHERE id = ?",
                    params![id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(superseded_by, Some(custom.clone()));
            assert!(!engine.get_section_summaries().iter().any(|s| s.id == id));
            assert!(!engine.get_visible_sections().iter().any(|s| s.id == id));
        }
        engine.load_sections().unwrap();
        assert!(["s0", "s1"].iter().all(|id| {
            engine.get_sections().iter().any(|s| s.id == *id)
                && !engine.get_visible_sections().iter().any(|s| s.id == *id)
        }));
    }

    fn superseded_by(engine: &PersistentEngine, id: &str) -> Option<String> {
        engine
            .db
            .query_row(
                "SELECT superseded_by FROM sections WHERE id = ?",
                params![id],
                |row| row.get(0),
            )
            .unwrap()
    }

    /// Scenario: the athlete draws a section over two detected ones, then
    /// clears routes and sections. The re-detect mints the same ground again
    /// under the ids the registry kept.
    ///
    /// Expected behaviour: the drawn section still replaces them, as it did
    /// before the clear, and the hold is spent once it is placed.
    #[test]
    fn a_clear_and_re_detect_keeps_the_auto_sections_a_drawn_one_replaced() {
        let mut engine = engine_over_sections(2);
        engine.attach_activity_junctions("a1").unwrap();
        engine.load_sections().unwrap();
        let custom = drawn_section(&mut engine).unwrap();
        let detected: Vec<std::sync::Arc<tracematch::FrequentSection>> = engine
            .sections
            .iter()
            .filter(|s| !s.is_user_defined)
            .cloned()
            .collect();
        assert_eq!(detected.len(), 2);

        engine.clear_routes_and_sections().unwrap();
        engine.sections.extend(detected);
        engine.save_sections_with_events(&[]).unwrap();

        for id in ["s0", "s1"] {
            assert_eq!(superseded_by(&engine, id), Some(custom.clone()));
            assert!(!engine.get_section_summaries().iter().any(|s| s.id == id));
            assert!(!engine.get_visible_sections().iter().any(|s| s.id == id));
        }

        engine.delete_section(&custom).unwrap();
        engine.save_sections_with_events(&[]).unwrap();
        for id in ["s0", "s1"] {
            assert_eq!(superseded_by(&engine, id), None);
        }
    }

    /// Scenario: the athlete draws a section over a detected one, a detection
    /// pass drops that ground because its support fell away, and a later pass
    /// mints it again under the same id.
    ///
    /// Expected behaviour: the drawn section still replaces it.
    #[test]
    fn a_detection_pass_that_drops_replaced_ground_keeps_it_replaced_when_it_returns() {
        let mut engine = engine_over_sections(2);
        engine.attach_activity_junctions("a1").unwrap();
        engine.load_sections().unwrap();
        let custom = drawn_section(&mut engine).unwrap();
        let detected: Vec<std::sync::Arc<tracematch::FrequentSection>> = engine
            .sections
            .iter()
            .filter(|s| !s.is_user_defined)
            .cloned()
            .collect();
        assert_eq!(detected.len(), 2);

        engine.sections.retain(|s| s.is_user_defined);
        engine.save_sections_with_events(&[]).unwrap();
        engine.sections.extend(detected);
        engine.save_sections_with_events(&[]).unwrap();

        for id in ["s0", "s1"] {
            assert_eq!(superseded_by(&engine, id), Some(custom.clone()));
            assert!(!engine.get_section_summaries().iter().any(|s| s.id == id));
        }
    }

    #[test]
    fn lift_unflag_reaches_memory_cache_and_catalogue_reinsert() {
        let mut engine = engine_over_sections(1);
        engine.attach_activity_junctions("a1").unwrap();
        engine
            .db
            .execute("UPDATE sections SET is_lift = 1 WHERE id = 's0'", [])
            .unwrap();
        engine.load_sections().unwrap();
        assert!(engine.get_section_by_id("s0").unwrap().enrichment.is_lift);

        engine.set_section_is_lift("s0", false).unwrap();

        assert!(
            !engine
                .get_sections()
                .iter()
                .find(|s| s.id == "s0")
                .unwrap()
                .enrichment
                .is_lift
        );
        assert!(!engine.get_section_by_id("s0").unwrap().enrichment.is_lift);
        std::sync::Arc::make_mut(engine.sections.iter_mut().find(|s| s.id == "s0").unwrap())
            .enrichment
            .is_lift = true;
        engine.save_sections_with_events(&[]).unwrap();
        assert!(
            !engine
                .get_sections()
                .iter()
                .find(|s| s.id == "s0")
                .unwrap()
                .enrichment
                .is_lift
        );
        let stored: i64 = engine
            .db
            .query_row("SELECT is_lift FROM sections WHERE id = 's0'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(stored, 0);
    }

    #[test]
    fn a_failed_intent_write_leaves_the_lift_flag_set() {
        let mut engine = engine_over_sections(1);
        engine
            .db
            .execute("UPDATE sections SET is_lift = 1 WHERE id = 's0'", [])
            .unwrap();
        engine.load_sections().unwrap();
        engine
            .db
            .execute_batch(
                "CREATE TRIGGER reject_intent BEFORE INSERT ON section_intents
                 BEGIN SELECT RAISE(FAIL, 'reject intent'); END",
            )
            .unwrap();

        assert!(engine.set_section_is_lift("s0", false).is_err());

        let stored: i64 = engine
            .db
            .query_row("SELECT is_lift FROM sections WHERE id = 's0'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(stored, 1);
        assert!(engine.get_section_by_id("s0").unwrap().enrichment.is_lift);
    }

    #[test]
    fn a_merge_that_fails_after_adopting_a_name_keeps_the_named_intent() {
        let mut engine = engine_over_sections(2);
        engine.set_section_name("s0", Some("Quarry Lane")).unwrap();
        let intents = |engine: &PersistentEngine| -> i64 {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM section_intents WHERE kind = 'named'",
                    [],
                    |row| row.get(0),
                )
                .unwrap()
        };
        assert_eq!(intents(&engine), 1);
        engine
            .db
            .execute_batch(
                "CREATE TRIGGER reject_delete BEFORE DELETE ON sections
                 BEGIN SELECT RAISE(FAIL, 'reject delete'); END",
            )
            .unwrap();

        assert!(engine.merge_user_sections("s0", "s1").is_err());

        assert_eq!(intents(&engine), 1);
    }

    #[test]
    fn lift_unflag_survives_a_failed_rank_after_catalogue_reinsert() {
        let mut engine = engine_over_sections(1);
        engine.attach_activity_junctions("a1").unwrap();
        engine
            .db
            .execute("UPDATE sections SET is_lift = 1 WHERE id = 's0'", [])
            .unwrap();
        engine.load_sections().unwrap();
        engine.set_section_is_lift("s0", false).unwrap();
        std::sync::Arc::make_mut(engine.sections.iter_mut().find(|s| s.id == "s0").unwrap())
            .enrichment
            .is_lift = true;
        engine.save_sections_with_events(&[]).unwrap();
        engine
            .db
            .execute_batch(
                "CREATE TRIGGER reject_rank BEFORE UPDATE OF rank_score ON sections
             BEGIN SELECT RAISE(FAIL, 'reject rank'); END",
            )
            .unwrap();

        assert!(engine.rank_catalogue().is_err());
        let stored: i64 = engine
            .db
            .query_row("SELECT is_lift FROM sections WHERE id = 's0'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(stored, 0);
        assert!(
            !engine
                .get_sections()
                .iter()
                .find(|s| s.id == "s0")
                .unwrap()
                .enrichment
                .is_lift
        );
    }

    /// Scenario: attach ran a DELETE, an INSERT per portion and an UPDATE per
    /// exclusion with no transaction, so each statement autocommitted with its
    /// own fsync, under the write lock, once per activity a sync stored.
    ///
    /// Expected behaviour: one commit for the whole attach.
    #[test]
    fn attaching_an_activity_across_many_sections_commits_once() {
        let mut engine = engine_over_sections(12);
        let commits = commit_counter::watch(&mut engine);

        let (matched, portions) = engine.attach_activity_junctions("a1").unwrap();

        assert_eq!(matched, 12, "every section covers the same ground");
        assert!(portions >= 12, "each match writes at least one portion");
        assert_eq!(commit_counter::count(&commits), 1);
    }

    #[test]
    fn a_later_junction_failure_leaves_earlier_section_memory_at_the_committed_rows() {
        let mut engine = engine_over_sections(2);
        engine
            .db
            .execute_batch(
                "CREATE TRIGGER fail_second_section BEFORE INSERT ON section_activities
             WHEN NEW.section_id = 's1' BEGIN SELECT RAISE(FAIL, 'second section'); END",
            )
            .unwrap();

        assert!(engine.attach_activity_junctions("a1").is_err());

        let section = engine
            .sections
            .iter()
            .find(|section| section.id == "s0")
            .unwrap();
        assert!(section.activity_ids.is_empty());
        assert!(section.activity_portions.is_empty());
        let rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM section_activities WHERE section_id = 's0'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(rows, 0);
        engine
            .db
            .execute_batch("DROP TRIGGER fail_second_section")
            .unwrap();
        engine.attach_activity_junctions("a1").unwrap();
        let section = engine
            .sections
            .iter()
            .find(|section| section.id == "s0")
            .unwrap();
        assert!(section.activity_ids.contains(&"a1".to_string()));
    }
}
