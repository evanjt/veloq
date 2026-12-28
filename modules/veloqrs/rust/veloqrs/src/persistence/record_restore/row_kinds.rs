//! Placing one recorded row by the table it came from, the simple tables here
//! and the rest handed to their own placers.

use super::*;

impl PersistentEngine {
    pub(super) fn place_record_row(
        &mut self,
        row: &RecordRow,
        names_dropped: &mut u32,
        held: &HeldBack,
        plan: &mut super::super::week_plan::PlanRestore,
    ) -> Result<bool, String> {
        match row.table.as_str() {
            "settings" => {
                let (Some(key), Some(value)) =
                    (string(&row.values, "key"), string(&row.values, "value"))
                else {
                    return Ok(false);
                };
                // Earlier builds kept the Garmin connector as a flag, and a
                // record they wrote carries it; the library's sources hold it now.
                if key == super::super::settings::settings_keys::GARMIN_CONNECTOR_ENABLED {
                    super::super::library_sources::place(
                        &self.db,
                        &super::super::library_sources::PlacedSource {
                            kind: super::super::library_sources::FfiSourceKind::Garmin,
                            scheme: Some(
                                super::super::library_sources::FfiSourceScheme::PersonalKey,
                            ),
                            account_ref: None,
                            enabled: value == "true",
                            added_at: chrono::Utc::now().timestamp(),
                            removed_at: None,
                        },
                    )
                    .map_err(|e| e.to_string())?;
                    return Ok(true);
                }
                // A key a backup never carries is dropped as placed, so the
                // import does not wait on it.
                if !super::super::record_backup::is_record_setting(key) {
                    log::info!("[RecordRestore] Skipped setting {key}, not carried by a backup");
                    return Ok(true);
                }
                if self.is_held_section_config_key(key) {
                    log::info!(
                        "[RecordRestore] Skipped setting {key}, held while the cutover is owed"
                    );
                    return Ok(true);
                }
                self.set_setting(key, value).map_err(|e| e.to_string())?;
                if key == super::super::settings::settings_keys::THRESHOLD_OVERRIDES {
                    super::super::fitness::sport_settings::adopt_legacy_overrides(&self.db)
                        .map_err(|e| e.to_string())?;
                }
                Ok(true)
            }
            "athlete_thresholds" => {
                let (Some(key), Some(field), Some(value)) = (
                    string(&row.values, "sport_key"),
                    string(&row.values, "field"),
                    row.values.get("value").and_then(Value::as_f64),
                ) else {
                    return Ok(false);
                };
                // A backup made before the column carried the athlete's rows only.
                super::super::fitness::sport_settings::place_threshold_row(
                    &self.db,
                    string(&row.values, "source").unwrap_or("athlete"),
                    key,
                    field,
                    value,
                    integer(&row.values, "effective_from"),
                    integer(&row.values, "set_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())
            }
            "profile_values" => {
                let (Some(source), Some(field), Some(value)) = (
                    string(&row.values, "source"),
                    string(&row.values, "field"),
                    string(&row.values, "value"),
                ) else {
                    return Ok(false);
                };
                super::super::profile::place(
                    &self.db,
                    source,
                    field,
                    value,
                    integer(&row.values, "seen_at").unwrap_or(0),
                    chrono::Local::now().date_naive(),
                )
                .map_err(|e| e.to_string())
            }
            "sport_settings" => {
                let Some(data) = string(&row.values, "data") else {
                    return Ok(false);
                };
                // A sync that ran since the backup holds newer figures.
                self.db
                    .execute(
                        "INSERT INTO sport_settings (id, data, updated_at) VALUES ('current', ?1, ?2)
                         ON CONFLICT(id) DO UPDATE SET data = excluded.data,
                             updated_at = excluded.updated_at
                         WHERE excluded.updated_at > sport_settings.updated_at",
                        params![data, integer(&row.values, "updated_at").unwrap_or(0)],
                    )
                    .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "zone_settings" => {
                let (Some(key), Some(kind), Some(bounds)) = (
                    string(&row.values, "sport_key"),
                    string(&row.values, "kind"),
                    string(&row.values, "bounds_json"),
                ) else {
                    return Ok(false);
                };
                super::super::fitness::zone_settings::place_zone_row(
                    &self.db,
                    key,
                    kind,
                    bounds,
                    integer(&row.values, "set_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())
            }
            "section_intents" => {
                let (Some(id), Some(kind), Some(points)) = (
                    string(&row.values, "id"),
                    string(&row.values, "kind"),
                    intent_line(row)?,
                ) else {
                    return Ok(false);
                };
                // A suppression intent recorded while its section's line would
                // not decode carries an empty line, and is kept; any other
                // kind is matched by its ground and needs one.
                let suppresses = matches!(kind, "disabled" | "deleted");
                if points.len() < 2 && !(suppresses && points.is_empty()) {
                    return Ok(false);
                }
                // A removed or not-a-lift intent is keyed by its section's id,
                // which the section is placed under, so it keeps that id. Only
                // a name is told from a typed one by its prefix.
                let stored_id = if matches!(kind, "disabled" | "deleted" | "lift") {
                    id.to_string()
                } else {
                    format!("{RESTORED_INTENT_PREFIX}{id}")
                };
                self.db
                    .execute(
                        "INSERT INTO section_intents (id, kind, polyline_blob, name, sport_type, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?6, datetime('now')))
                     ON CONFLICT(id, kind) DO UPDATE SET polyline_blob = excluded.polyline_blob,
                         polyline_json = NULL,
                         name = excluded.name, sport_type = excluded.sport_type",
                        params![
                            stored_id,
                            kind,
                            codec::serialize_track_points(&points),
                            string(&row.values, "name"),
                            string(&row.values, "sport_type"),
                            string(&row.values, "created_at")
                        ],
                    )
                    .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "section_pins" => self.place_pin(row),
            "heatmap_hidden_activities" => {
                let Some(activity_id) = string(&row.values, "activity_id") else {
                    return Ok(false);
                };
                self.set_heatmap_hidden_at(
                    &[activity_id.to_string()],
                    true,
                    integer(&row.values, "hidden_at"),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "job_skips" => {
                let (Some(job), Some(subject)) =
                    (string(&row.values, "job"), string(&row.values, "subject"))
                else {
                    return Ok(false);
                };
                super::super::job_skips::place(
                    &self.db,
                    job,
                    subject,
                    integer(&row.values, "skipped_at").unwrap_or_default(),
                    string(&row.values, "version"),
                )
                .map_err(|e| e.to_string())
            }
            "activity_edits" => {
                let Some(activity_id) = string(&row.values, "activity_id") else {
                    return Ok(false);
                };
                let edit = super::super::activity_edits::ActivityEdit {
                    name: string(&row.values, "name").map(str::to_owned),
                    sport: string(&row.values, "sport").map(str::to_owned),
                    description: string(&row.values, "description").map(str::to_owned),
                    rpe: integer(&row.values, "rpe").and_then(|rpe| u32::try_from(rpe).ok()),
                };
                // A field a later build could not read is dropped as placed,
                // rather than holding the import.
                let Ok(edit) = super::super::activity_edits::checked(&edit) else {
                    return Ok(true);
                };
                // What the source last said, as the row kept it. A record from
                // before those columns carries none, and the body supplies them.
                let source = super::super::activity_edits::ActivityEdit {
                    name: string(&row.values, "source_name").map(str::to_owned),
                    sport: string(&row.values, "source_sport").map(str::to_owned),
                    description: string(&row.values, "source_description").map(str::to_owned),
                    rpe: super::super::activity_edits::rpe_of(
                        row.values.get("source_rpe").and_then(Value::as_f64),
                    ),
                };
                super::super::activity_edits::place(
                    &self.db,
                    activity_id,
                    &edit,
                    &source,
                    integer(&row.values, "edited_at").unwrap_or(0),
                    integer(&row.values, "joined").is_some_and(|joined| joined != 0),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "activity_labels" => {
                let (Some(activity_id), Some(label)) = (
                    string(&row.values, "activity_id"),
                    string(&row.values, "label"),
                ) else {
                    return Ok(false);
                };
                // A label a later build could not read is dropped as placed,
                // rather than holding the import.
                super::super::activity_labels::place(
                    &self.db,
                    activity_id,
                    label,
                    integer(&row.values, "added_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "activity_history" => {
                let (Some(activity_id), Some(event)) = (
                    string(&row.values, "activity_id"),
                    string(&row.values, "event"),
                ) else {
                    return Ok(false);
                };
                let owned = |column: &str| string(&row.values, column).map(str::to_owned);
                let change = super::super::activities::history::Change {
                    activity_id: activity_id.to_owned(),
                    event: event.to_owned(),
                    field: owned("field"),
                    before_value: owned("before_value"),
                    after_value: owned("after_value"),
                    other_activity_id: owned("other_activity_id"),
                    source: owned("source"),
                    actor: owned("actor"),
                    batch: owned("batch"),
                    quiet: integer(&row.values, "quiet").is_some_and(|quiet| quiet != 0),
                    details: row.values.get("details").and_then(|details| match details {
                        Value::Null => None,
                        Value::String(raw) => {
                            Some(serde_json::from_str(raw).unwrap_or_else(|_| details.clone()))
                        }
                        other => Some(other.clone()),
                    }),
                };
                // The run that wrote the row was the backed-up library's, and a
                // change is never a removal this library made, so the row lands
                // alone, with no run key and no tombstone.
                super::super::activities::history::place_on(
                    &self.db,
                    string(&row.values, "at"),
                    &change,
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "insight_outcomes" => {
                let (Some(category), Some(key)) = (
                    string(&row.values, "category"),
                    string(&row.values, "message_key"),
                ) else {
                    return Ok(false);
                };
                let owned = |column: &str| string(&row.values, column).map(str::to_owned);
                super::super::insight_outcomes::place(
                    &self.db,
                    &super::super::insight_outcomes::Placed {
                        at_ms: integer(&row.values, "at_ms").unwrap_or(0),
                        category: category.to_owned(),
                        message_key: key.to_owned(),
                        args: owned("args").unwrap_or_else(|| "[]".to_owned()),
                        section_id: owned("section_id"),
                        route_id: owned("route_id"),
                        sport_type: owned("sport_type"),
                        kept: integer(&row.values, "kept").is_some_and(|kept| kept != 0),
                        reason: owned("reason"),
                        score: row.values.get("score").and_then(Value::as_f64),
                    },
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "saved_views" => {
                let (Some(id), Some(name), Some(address)) = (
                    string(&row.values, "id"),
                    string(&row.values, "name"),
                    string(&row.values, "address"),
                ) else {
                    return Ok(false);
                };
                super::super::saved_views::place(
                    &self.db,
                    id,
                    name,
                    address,
                    (
                        integer(&row.values, "created_at").unwrap_or(0),
                        integer(&row.values, "updated_at").unwrap_or(0),
                    ),
                )
            }
            "plan_workouts" => plan.hold_workout(&self.db, row),
            "plan_templates" => super::super::plan_templates::place(&self.db, &row.values),
            "plan_stand_ins" => {
                let workout =
                    string(&row.values, "workout_id").and_then(|id| plan.held_workout(id));
                super::super::plan_stand_ins::place(&self.db, &row.values, workout)
            }
            "plan_links" => super::super::plan_links::place(&self.db, &row.values),
            "plan_places" => super::super::plan_places::place(&self.db, &row.values),
            "week_plan_lines" => {
                let (Some(id), Some(week), Some(sport)) = (
                    string(&row.values, "id"),
                    string(&row.values, "week_start"),
                    string(&row.values, "sport"),
                ) else {
                    return Ok(false);
                };
                use super::super::week_plan::{WeekPlanKind, WeekPlanPriority};
                let owned = |column: &str| string(&row.values, column).map(str::to_owned);
                let real = |column: &str| row.values.get(column).and_then(Value::as_f64);
                // A backup from before the kinds holds none and reads as a session. A
                // kind or priority this build cannot read is no line it can place.
                let kind = match row.values.get("kind").filter(|value| !value.is_null()) {
                    None => None,
                    Some(value) => match serde_json::from_value::<WeekPlanKind>(value.clone()) {
                        Ok(kind) => Some(kind),
                        Err(_) => return Ok(false),
                    },
                };
                let priority = match row.values.get("priority").filter(|value| !value.is_null()) {
                    None => None,
                    Some(value) => {
                        match serde_json::from_value::<WeekPlanPriority>(value.clone()) {
                            Ok(priority) => Some(priority),
                            Err(_) => return Ok(false),
                        }
                    }
                };
                let standing = plan.place(
                    &self.db,
                    &super::super::week_plan::PlacedLine {
                        id,
                        draft: super::super::week_plan::WeekPlanDraft {
                            week: week.to_owned(),
                            day: owned("day"),
                            sport: sport.to_owned(),
                            text: owned("text").unwrap_or_default(),
                            saved_workout_id: owned("saved_workout_id"),
                            copied_from_activity_id: owned("copied_from_activity_id"),
                            follow: Some(integer(&row.values, "follow").unwrap_or(0) != 0),
                            kind,
                            end_day: owned("end_day"),
                            starts_at: owned("starts_at"),
                            planned_seconds: real("planned_seconds"),
                            planned_metres: real("planned_metres"),
                            target_load: real("target_load"),
                            note: owned("note"),
                            workout_id: owned("workout_id"),
                            priority,
                            goal_seconds: real("goal_seconds"),
                            series_id: owned("series_id"),
                            only_in_veloq: Some(
                                integer(&row.values, "only_in_veloq").unwrap_or(0) != 0,
                            ),
                        },
                        created_at: integer(&row.values, "created_at").unwrap_or(0),
                        updated_at: integer(&row.values, "updated_at").unwrap_or(0),
                    },
                )?;
                let Some(standing) = standing else {
                    return Ok(false);
                };
                // A development backup holds the recorded activity on the line.
                if let Some(activity) = string(&row.values, "recorded_activity_id")
                    .map(str::trim)
                    .filter(|id| !id.is_empty())
                {
                    super::super::plan_pairs::place(
                        &self.db,
                        &super::super::plan_pairs::PlacedPair {
                            pair: super::super::plan_pairs::PlanPair {
                                activity_id: activity.to_owned(),
                                owner: Some(super::super::calendar::FfiPlanOwner::Athlete),
                                entry: Some(standing),
                                origin: super::super::plan_pairs::FfiPairOrigin::Recording,
                                decided_at: integer(&row.values, "updated_at").unwrap_or(0) as f64,
                            },
                            absent_as: None,
                            asked_at: None,
                            agreed_event: None,
                        },
                    )
                    .map_err(|e| e.to_string())?;
                }
                Ok(true)
            }
            "plan_pairs" => {
                use super::super::plan_pairs::{FfiPairOrigin, PlacedPair, PlanPair, parse_owner};
                // A row this build cannot read is dropped as placed, rather than
                // holding the import.
                let Some(activity) = string(&row.values, "activity_id") else {
                    return Ok(true);
                };
                let Some(origin) = string(&row.values, "origin").and_then(FfiPairOrigin::parse)
                else {
                    return Ok(true);
                };
                let owner = match string(&row.values, "owner") {
                    None => None,
                    Some(word) => match parse_owner(word) {
                        Some(owner) => Some(owner),
                        None => return Ok(true),
                    },
                };
                let entry = string(&row.values, "entry").map(str::to_owned);
                if owner.is_some() != entry.is_some() {
                    return Ok(true);
                }
                super::super::plan_pairs::place(
                    &self.db,
                    &PlacedPair {
                        pair: PlanPair {
                            activity_id: activity.to_owned(),
                            owner,
                            entry,
                            origin,
                            decided_at: integer(&row.values, "decided_at").unwrap_or(0) as f64,
                        },
                        absent_as: string(&row.values, "absent_as"),
                        asked_at: integer(&row.values, "asked_at"),
                        agreed_event: string(&row.values, "agreed_event"),
                    },
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "plan_step_logs" => {
                let (Some(activity_id), Some(body)) = (
                    string(&row.values, "activity_id"),
                    string(&row.values, "body"),
                ) else {
                    return Ok(false);
                };
                super::super::plan_step_logs::place(
                    &self.db,
                    activity_id,
                    body,
                    integer(&row.values, "updated_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "library_sources" => {
                use super::super::library_sources::{FfiSourceScheme, PlacedSource};
                // A kind this build does not know is dropped as placed.
                let Some(kind) = string(&row.values, "kind").and_then(SourceKind::parse_any) else {
                    return Ok(true);
                };
                super::super::library_sources::place(
                    &self.db,
                    &PlacedSource {
                        kind,
                        scheme: string(&row.values, "scheme").and_then(FfiSourceScheme::parse),
                        account_ref: string(&row.values, "account_ref"),
                        enabled: integer(&row.values, "enabled").unwrap_or(0) != 0,
                        added_at: integer(&row.values, "added_at")
                            .unwrap_or_else(|| chrono::Utc::now().timestamp()),
                        removed_at: integer(&row.values, "removed_at"),
                    },
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "exercise_set_corrections" => {
                let (Some(activity_id), Some(set_order), Some(from_category), Some(category)) = (
                    string(&row.values, "activity_id"),
                    integer(&row.values, "set_order"),
                    integer(&row.values, "from_category"),
                    integer(&row.values, "exercise_category"),
                ) else {
                    return Ok(false);
                };
                let Ok(set_order) = u32::try_from(set_order) else {
                    return Ok(false);
                };
                super::super::exercise_corrections::place(
                    &self.db,
                    activity_id,
                    set_order,
                    &super::super::exercise_corrections::PlacedCorrection {
                        from: (from_category, integer(&row.values, "from_name")),
                        chosen: (category, integer(&row.values, "exercise_name")),
                        corrected_at: integer(&row.values, "corrected_at")
                            .unwrap_or_else(|| chrono::Utc::now().timestamp()),
                    },
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            table if super::super::strength_sessions::SESSION_TABLES.contains(&table) => {
                // The library's copy of a session stands whole: a session that
                // finished or was edited since the backup is never mixed with
                // the backup's rows or put back to the state it had then.
                if string(&row.values, "id")
                    .or_else(|| string(&row.values, "session_id"))
                    .is_some_and(|id| held.sessions.contains(id))
                {
                    return Ok(true);
                }
                self.place_strength_session_row(row)
            }
            "manual_entries" => {
                use super::super::manual_entries::StoredEntry;
                let (Some(activity_id), Some(sport), Some(name), Some(start), Some(elapsed)) = (
                    string(&row.values, "activity_id"),
                    string(&row.values, "sport"),
                    string(&row.values, "name"),
                    integer(&row.values, "start_time"),
                    integer(&row.values, "elapsed_s"),
                ) else {
                    return Ok(false);
                };
                let figure = |key: &str| row.values.get(key).and_then(Value::as_f64);
                super::super::manual_entries::place(
                    &self.db,
                    &StoredEntry {
                        activity_id: activity_id.to_owned(),
                        recording_id: string(&row.values, "recording_id").map(str::to_owned),
                        sport: sport.to_owned(),
                        name: name.to_owned(),
                        start_time: start,
                        utc_offset_s: integer(&row.values, "utc_offset_s"),
                        elapsed_s: elapsed,
                        moving_s: integer(&row.values, "moving_s"),
                        distance_m: figure("distance_m"),
                        elevation_gain_m: figure("elevation_gain_m"),
                        avg_heartrate_bpm: figure("avg_heartrate_bpm"),
                        description: string(&row.values, "description").map(str::to_owned),
                        trainer: integer(&row.values, "trainer").unwrap_or(0) != 0,
                        commute: integer(&row.values, "commute").unwrap_or(0) != 0,
                    },
                    integer(&row.values, "created_at").unwrap_or(0),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "recordings" => self.place_recording_words(row),
            "lift_pairs" => {
                let Some(recording) = string(&row.values, "recording_id") else {
                    return Ok(false);
                };
                super::super::lift_pairing::place(
                    &self.db,
                    recording,
                    integer(&row.values, "parted_at"),
                    string(&row.values, "partner_sets"),
                    string(&row.values, "watch_answer")
                        .zip(string(&row.values, "watch_answer_key")),
                )
                .map_err(|e| e.to_string())?;
                Ok(true)
            }
            "section_forced_matches" => self.place_forced_match(row),
            "watch_section_choices" => self.place_watch_choice(row),
            "section_history"
                if integer(&row.values, super::super::record_backup::DEPARTED) == Some(1) =>
            {
                self.place_departed_history(row)
            }
            "section_history" => self.place_history(row, held),
            super::super::record_backup::LEGACY_SECTION_NAME
            | super::super::record_backup::LEGACY_SECTION_DISABLED
            | super::super::record_backup::LEGACY_SECTION_SUPERSEDED => {
                // The legacy file carries only an old section ID. Keep its name
                // or state pending until a recovery route can identify the ground.
                Ok(false)
            }
            "sections" => self.place_section(row, names_dropped),
            "section_activities" => self.place_section_exclusion(row),
            "activity_matches" => self.place_route_exclusion(row),
            "route_groups" => self.place_route_reference(row),
            "route_history" => self.place_route_history(row),
            _ => Ok(false),
        }
    }
}
