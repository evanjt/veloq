//! Placing a record's section rows: the section itself, a removed or departed
//! one, its birth, exclusions, pins, forced matches, watch choices and history.

use super::*;

impl PersistentEngine {
    /// The restored name of a section, or none where the library already shows
    /// it elsewhere: the local name stays and the loss is counted.
    fn restorable_section_name(
        &self,
        row: &RecordRow,
        ground: &[GpsPoint],
        names_dropped: &mut u32,
    ) -> Option<String> {
        let name = string(&row.values, "name")?;
        if self.check_new_section_name(ground, name).is_err() {
            *names_dropped += 1;
            return None;
        }
        Some(name.to_owned())
    }

    pub(super) fn place_section(
        &mut self,
        row: &RecordRow,
        names_dropped: &mut u32,
    ) -> Result<bool, String> {
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        if integer(&row.values, "disabled") == Some(1)
            && string(&row.values, "superseded_by").is_none()
        {
            return self.place_removed_section(row, ground);
        }
        let user_defined = integer(&row.values, "is_user_defined") == Some(1)
            || string(&row.values, "original_polyline_json").is_some();
        if string(&row.values, "section_type") == Some("auto") && user_defined {
            let Some(points) = ground_line(&self.db, ground) else {
                return Ok(false);
            };
            if matching_section(&self.db, &points, MatchScope::UserAuto)?.is_some() {
                return Ok(true);
            }
            let Some(sport_type) = string(&row.values, "sport_type") else {
                return Ok(false);
            };
            let original = original_line(row)?;
            if original.as_ref().is_some_and(|undo| undo.len() < 2) {
                return Ok(false);
            }
            let name = self.restorable_section_name(row, &points, names_dropped);
            let params = crate::sections::CreateSectionParams {
                sport_type: sport_type.to_string(),
                polyline: points,
                distance_meters: row
                    .values
                    .get("distance_meters")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0),
                name,
                source_activity_id: None,
                start_index: None,
                end_index: None,
            };
            let id = self.create_section_unrecorded(params)?;
            self.db
                .execute(
                    "UPDATE sections SET original_polyline_blob = ?1,
                     representative_activity_id = ?2, rep_start_index = ?3,
                     rep_end_index = ?4, rep_reversed = ?5 WHERE id = ?6",
                    params![
                        original.as_deref().map(codec::serialize_track_points),
                        ground.rep_activity_id,
                        ground.rep_start_index,
                        ground.rep_end_index,
                        ground.rep_reversed,
                        id
                    ],
                )
                .map_err(|e| e.to_string())?;
            return Ok(true);
        }
        if string(&row.values, "section_type") != Some("custom") {
            let Some(name) = string(&row.values, "name") else {
                return Ok(false);
            };
            let Some(points) = ground_line(&self.db, ground) else {
                return Ok(false);
            };
            if self
                .restorable_section_name(row, &points, names_dropped)
                .is_none()
            {
                return Ok(true);
            }
            let source_id = string(&row.values, "id").unwrap_or("unnamed");
            self.db
                .execute(
                    "INSERT INTO section_intents (id, kind, polyline_blob, name, sport_type)
                 VALUES (?1, 'named', ?2, ?3, ?4)
                 ON CONFLICT(id, kind) DO UPDATE SET name = excluded.name,
                     polyline_blob = excluded.polyline_blob, polyline_json = NULL",
                    params![
                        format!("{RESTORED_INTENT_PREFIX}section_{source_id}"),
                        codec::serialize_track_points(&points),
                        name,
                        string(&row.values, "sport_type")
                    ],
                )
                .map_err(|e| e.to_string())?;
            return Ok(true);
        }
        let Some(CutGround {
            source,
            range,
            points,
        }) = cut_line(&self.db, ground)
        else {
            return Ok(false);
        };
        let original = original_line(row)?;
        if original.as_ref().is_some_and(|undo| undo.len() < 2) {
            return Ok(false);
        }
        if let Some(held) = matching_section(&self.db, &points, MatchScope::Custom)? {
            if let Some(undo) = original.as_deref() {
                self.db
                    .execute(
                        "UPDATE sections SET original_polyline_blob = ?1
                         WHERE id = ?2 AND original_polyline_blob IS NULL",
                        params![codec::serialize_track_points(undo), held],
                    )
                    .map_err(|e| e.to_string())?;
            }
            return Ok(true);
        }
        let Some(sport_type) = string(&row.values, "sport_type") else {
            return Ok(false);
        };
        let name = self.restorable_section_name(row, &points, names_dropped);
        let params = crate::sections::CreateSectionParams {
            sport_type: sport_type.to_string(),
            polyline: points,
            distance_meters: row
                .values
                .get("distance_meters")
                .and_then(Value::as_f64)
                .unwrap_or(0.0),
            name,
            source_activity_id: Some(source),
            start_index: range.map(|(start, _)| start),
            end_index: range.map(|(_, end)| end - 1),
        };
        let id = self.create_section_unrecorded(params)?;
        if let Some(undo) = original.as_deref() {
            self.db
                .execute(
                    "UPDATE sections SET original_polyline_blob = ?1 WHERE id = ?2",
                    params![codec::serialize_track_points(undo), id],
                )
                .map_err(|e| e.to_string())?;
        }
        Ok(true)
    }

    /// Put a section the athlete removed back as a removed section, under the
    /// id the record names. A removed section is no corridor detection cuts, so
    /// nothing on its ground stands in for it, and its ledger and number are
    /// placed on it by that id. The rides it held are matched afresh, then it
    /// leaves the list again.
    fn place_removed_section(
        &mut self,
        row: &RecordRow,
        ground: &RecordGround,
    ) -> Result<bool, String> {
        let (Some(id), Some(sport_type)) =
            (string(&row.values, "id"), string(&row.values, "sport_type"))
        else {
            return Ok(false);
        };
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        let held: bool = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?1)",
                [id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if held {
            return Ok(true);
        }
        let mut columns: Vec<String> = Vec::new();
        let mut values: Vec<rusqlite::types::Value> = Vec::new();
        let mut statement = self
            .db
            .prepare("SELECT name FROM pragma_table_info('sections')")
            .map_err(|e| e.to_string())?;
        let names = statement
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        drop(statement);
        let original = original_line(row)?;
        // The start is the placed line's, not the one the record carried.
        let start = crate::persistence::sections::geometry::start_of(&points);
        for name in names {
            let value = match name.as_str() {
                "polyline_blob" => {
                    rusqlite::types::Value::Blob(codec::serialize_track_points(&points))
                }
                "start_lat" => start.map_or(rusqlite::types::Value::Null, |(lat, _)| {
                    rusqlite::types::Value::Real(lat)
                }),
                "start_lng" => start.map_or(rusqlite::types::Value::Null, |(_, lng)| {
                    rusqlite::types::Value::Real(lng)
                }),
                "original_polyline_blob" => original
                    .as_deref()
                    .map_or(rusqlite::types::Value::Null, |line| {
                        rusqlite::types::Value::Blob(codec::serialize_track_points(line))
                    }),
                "superseded_by" => continue,
                _ => match row.values.get(&name) {
                    Some(Value::String(text)) => rusqlite::types::Value::Text(text.clone()),
                    Some(Value::Number(n)) => n.as_i64().map_or_else(
                        || rusqlite::types::Value::Real(n.as_f64().unwrap_or_default()),
                        rusqlite::types::Value::Integer,
                    ),
                    Some(Value::Bool(b)) => rusqlite::types::Value::Integer(i64::from(*b)),
                    Some(Value::Null) => rusqlite::types::Value::Null,
                    _ => continue,
                },
            };
            columns.push(name);
            values.push(value);
        }
        let marks = vec!["?"; columns.len()].join(", ");
        self.db
            .execute(
                &format!(
                    "INSERT INTO sections ({}) VALUES ({marks})",
                    columns.join(", ")
                ),
                rusqlite::params_from_iter(values),
            )
            .map_err(|e| e.to_string())?;
        self.rescan_section_rides(id, &points, sport_type)?;
        Ok(true)
    }

    /// Place a ledger row of a section that left the list under the id it
    /// names. Such a section has no other on its ground that it can be placed
    /// on, and a retired one has no row at all.
    pub(super) fn place_departed_history(&self, row: &RecordRow) -> Result<bool, String> {
        let (Some(section_id), Some(at), Some(kind)) = (
            string(&row.values, "section_id"),
            string(&row.values, "at"),
            string(&row.values, "kind"),
        ) else {
            return Ok(false);
        };
        let details = string(&row.values, "details");
        let version = match (
            integer(&row.values, "geometry_version"),
            row.ground.as_ref(),
        ) {
            // The version is gone from the record, so the row keeps its number
            // and no line is stored under it.
            (Some(imported), Some(ground)) if ground.version_missing => Some(imported),
            (Some(imported), Some(ground)) => ground_line(&self.db, ground)
                .map(|points| {
                    store_restored_geometry(
                        &self.db,
                        section_id,
                        imported,
                        Some(at),
                        ground,
                        &points,
                        true,
                    )
                })
                .transpose()?,
            _ => None,
        };
        let placed =
            sections::changes::holds_carried_on(&self.db, section_id, at, kind, details, version)
                .map_err(|e| e.to_string())?;
        if !placed {
            sections::changes::place_carried_on(
                &self.db,
                &sections::changes::CarriedRow::from_values(
                    &row.values,
                    section_id,
                    at,
                    kind,
                    version,
                ),
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(true)
    }
}

impl PersistentEngine {
    /// Give the section a restored number landed on the birth its number row
    /// carries, when that is earlier than the one this library stamped: it is
    /// the backed-up section, cut again here. A stamp that does not read as a
    /// time is left alone.
    pub(super) fn keep_recorded_birth(
        &mut self,
        section_id: &str,
        row: &RecordRow,
    ) -> Result<(), String> {
        let Some(recorded) = string(&row.values, "created_at") else {
            return Ok(());
        };
        let Ok(recorded_at) = chrono::DateTime::parse_from_rfc3339(recorded) else {
            return Ok(());
        };
        let local: Option<String> = self
            .db
            .query_row(
                "SELECT created_at FROM sections WHERE id = ?1",
                [section_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();
        let later_here = local
            .as_deref()
            .and_then(|local| chrono::DateTime::parse_from_rfc3339(local).ok())
            .is_none_or(|local_at| recorded_at < local_at);
        if !later_here {
            return Ok(());
        }
        self.db
            .execute(
                "UPDATE sections SET created_at = ?1 WHERE id = ?2",
                params![recorded, section_id],
            )
            .map_err(|e| e.to_string())?;
        // The registry is what a detect writes the row from, so it takes the
        // birth too, and the blob follows at once.
        let recorded = recorded.to_string();
        if self.edit_section(section_id, |section| {
            section.created_at = Some(recorded.clone());
        }) {
            self.section_identity_persist();
        }
        Ok(())
    }

    pub(super) fn place_section_exclusion(&self, row: &RecordRow) -> Result<bool, String> {
        if integer(&row.values, "excluded") != Some(1) {
            return Ok(true);
        }
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        let Some(section_id) = matching_section(&self.db, &points, MatchScope::Any)? else {
            return Ok(false);
        };
        let Some(activity_id) = string(&row.values, "activity_id") else {
            return Ok(false);
        };
        let Some(start) = integer(&row.values, "start_index").and_then(|s| u32::try_from(s).ok())
        else {
            return Ok(false);
        };
        let rebuilt: Vec<u32> = {
            let mut statement = self
                .db
                .prepare(
                    "SELECT start_index FROM section_activities
                     WHERE section_id = ?1 AND activity_id = ?2 ORDER BY start_index",
                )
                .map_err(|e| e.to_string())?;
            statement
                .query_map(params![section_id, activity_id], |row| row.get(0))
                .map_err(|e| e.to_string())?
                .collect::<rusqlite::Result<Vec<u32>>>()
                .map_err(|e| e.to_string())?
        };
        let Some(landing) = exclusion_landing(row, start, &rebuilt) else {
            return Ok(false);
        };
        let mut changed = 0usize;
        for lap in landing {
            changed += self
                .db
                .execute(
                    "UPDATE section_activities SET excluded = 1 WHERE section_id = ?1 AND activity_id = ?2 AND start_index = ?3",
                    params![section_id, activity_id, lap],
                )
                .map_err(|e| e.to_string())?;
        }
        Ok(changed > 0)
    }
}

impl PersistentEngine {
    pub(super) fn place_pin(&mut self, row: &RecordRow) -> Result<bool, String> {
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        let named = self.pinned_section(row)?;
        if ground_reference(ground).is_none() {
            return self.place_line_pin(row, ground, named);
        }
        let Some((reference, points)) = exact_line(&self.db, ground).or_else(|| {
            // A stored ride that no longer rebuilds the slice still lets the
            // carried line place, as an orphaned version.
            let reference = ground_reference(ground)?;
            let stored = self
                .db
                .query_row(
                    "SELECT 1 FROM gps_tracks WHERE activity_id = ?",
                    [reference.0],
                    |_| Ok(()),
                )
                .optional()
                .ok()
                .flatten()
                .is_some();
            stored
                .then(|| carried_line(ground))
                .flatten()
                .map(|points| (reference, points))
        }) else {
            return Ok(false);
        };
        let section_id = match named.map_or_else(
            || matching_section(&self.db, &points, MatchScope::Any),
            |id| Ok(Some(id)),
        )? {
            Some(id) => id,
            None => {
                let sport_type: Option<String> = self
                    .db
                    .query_row(
                        "SELECT sport_type FROM activities WHERE id = ?",
                        [reference.0],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(|e| e.to_string())?;
                let Some(sport_type) = sport_type else {
                    return Ok(false);
                };
                let id = self.create_section_unrecorded(crate::sections::CreateSectionParams {
                    sport_type,
                    distance_meters: tracematch::matching::calculate_route_distance(&points),
                    polyline: points.clone(),
                    name: None,
                    source_activity_id: None,
                    start_index: None,
                    end_index: None,
                })?;
                self.db
                    .execute(
                        "UPDATE sections SET representative_activity_id = ?1,
                         rep_start_index = ?2, rep_end_index = ?3, rep_reversed = ?4,
                         geometry_source = 'exact'
                     WHERE id = ?5",
                        params![reference.0, reference.1, reference.2, reference.3, id],
                    )
                    .map_err(|e| e.to_string())?;
                id
            }
        };
        let Some(imported_version) = integer(&row.values, "version") else {
            return Ok(false);
        };
        place_restored_pin(
            &self.db,
            &section_id,
            imported_version,
            row,
            ground,
            &points,
        )?;
        Ok(true)
    }

    /// A consensus version names no ride, so its line is its only ground: it
    /// lands on the local section that line resolves to, or waits for one.
    fn place_line_pin(
        &mut self,
        row: &RecordRow,
        ground: &RecordGround,
        named: Option<String>,
    ) -> Result<bool, String> {
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        let Some(section_id) = named.map_or_else(
            || matching_section(&self.db, &points, MatchScope::Any),
            |id| Ok(Some(id)),
        )?
        else {
            return Ok(false);
        };
        let Some(imported_version) = integer(&row.values, "version") else {
            return Ok(false);
        };
        place_restored_pin(
            &self.db,
            &section_id,
            imported_version,
            row,
            ground,
            &points,
        )?;
        Ok(true)
    }

    /// A choice for the watch lands on the local section its ground resolves to.
    pub(super) fn place_watch_choice(&mut self, row: &RecordRow) -> Result<bool, String> {
        let (Some(ground), Some(choice)) = (row.ground.as_ref(), string(&row.values, "choice"))
        else {
            return Ok(false);
        };
        let choice = match choice {
            "always" => super::super::watch_sections::WatchChoice::Always,
            "never" => super::super::watch_sections::WatchChoice::Never,
            _ => return Ok(false),
        };
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        let Some(section_id) = matching_section(&self.db, &points, MatchScope::Any)? else {
            return Ok(false);
        };
        super::super::watch_sections::set_choice(&self.db, &section_id, Some(choice))
            .map_err(|e| e.to_string())?;
        Ok(true)
    }

    /// A force-match lands on the local section its ground resolves to, once
    /// the ride is here: the ride is cut at the forced bar and the record
    /// kept, with the time it was first attached.
    pub(super) fn place_forced_match(&mut self, row: &RecordRow) -> Result<bool, String> {
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        let (Some(activity_id), Some(forced_at)) = (
            string(&row.values, "activity_id"),
            integer(&row.values, "forced_at"),
        ) else {
            return Ok(false);
        };
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(false);
        };
        // A hand-cut section is told apart from a detected one lying on the
        // same road by the type the backup carries; a row without one takes
        // the hand-cut section first, then any.
        let section_id = match string(&row.values, "section_type") {
            Some("custom") => matching_section(&self.db, &points, MatchScope::Custom)?,
            Some(_) => matching_section(&self.db, &points, MatchScope::Any)?,
            None => match matching_section(&self.db, &points, MatchScope::Custom)? {
                Some(id) => Some(id),
                None => matching_section(&self.db, &points, MatchScope::Any)?,
            },
        };
        let Some(section_id) = section_id else {
            return Ok(false);
        };
        if !self.rematch_activity_to_section_unrecorded(activity_id, &section_id)? {
            return Ok(false);
        }
        self.db
            .execute(
                "INSERT INTO section_forced_matches (section_id, activity_id, forced_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(section_id, activity_id) DO UPDATE SET forced_at = excluded.forced_at",
                params![section_id, activity_id, forced_at],
            )
            .map_err(|e| e.to_string())?;
        Ok(true)
    }

    /// The sections named by id some of whose recorded ledger rows cannot be
    /// placed yet: the version a row names is drawn by a line not here.
    pub(super) fn unready_ledgers(
        &self,
        history: &[RecordRow],
        held: &HeldBack,
    ) -> Result<BTreeSet<String>, String> {
        let mut unready = BTreeSet::new();
        for row in history {
            let Named::Here(id) = self.named_section(row, held)? else {
                continue;
            };
            let drawn = integer(&row.values, "geometry_version").is_none()
                || row.ground.as_ref().is_some_and(|ground| {
                    ground.version_missing || ground_line(&self.db, ground).is_some()
                });
            if !drawn {
                unready.insert(id);
            }
        }
        Ok(unready)
    }

    /// The section a recorded ledger row lands on.
    ///
    /// A record that numbers its sections names each by the id this restore
    /// keeps for it, so a row lands on the section that holds its id, never on
    /// another that shares its ground. It waits while `held` holds that
    /// section back, and once nothing does and no section holds the id it
    /// stays under that id, as the ledger of a section the library no longer
    /// shows. A
    /// record from before the numbers names ids no restore keeps, so its rows
    /// are placed by ground.
    pub(super) fn named_section(&self, row: &RecordRow, held: &HeldBack) -> Result<Named, String> {
        let Some(id) = string(&row.values, "section_id") else {
            return Ok(Named::ByGround);
        };
        if held.ledgers.contains(id) {
            return Ok(Named::Waiting);
        }
        if self.holds_section(id)? {
            return Ok(Named::Here(id.to_string()));
        }
        if held.numbers.contains(id) {
            return Ok(Named::Waiting);
        }
        let kept = super::super::kept_ids::kept_ids(&self.db)
            .map_err(|e| e.to_string())?
            .sections;
        Ok(if kept.contains(id) {
            Named::Here(id.to_string())
        } else {
            Named::ByGround
        })
    }

    pub(super) fn place_history(&self, row: &RecordRow, held: &HeldBack) -> Result<bool, String> {
        let Some(ground) = row.ground.as_ref() else {
            return Ok(false);
        };
        let points = ground_line(&self.db, ground);
        let named = self.named_section(row, held)?;
        let own = matches!(named, Named::Here(_));
        let section_id = match named {
            Named::Here(id) => id,
            Named::Waiting => return Ok(false),
            Named::ByGround => {
                let Some(points) = points.as_deref() else {
                    return Ok(false);
                };
                let Some(id) = matching_section(&self.db, points, MatchScope::Any)? else {
                    return Ok(false);
                };
                id
            }
        };
        let (Some(at), Some(kind)) = (string(&row.values, "at"), string(&row.values, "kind"))
        else {
            return Ok(false);
        };
        let details = string(&row.values, "details");
        let version = match integer(&row.values, "geometry_version") {
            // A version the record no longer holds keeps its number on the
            // section the row names by id, and none on another section, whose
            // numbering it does not share. No line is stored for it.
            Some(imported) if ground.version_missing => own.then_some(imported),
            // A version is drawn by its own line, which has to be here to store.
            Some(imported) => {
                let Some(points) = points.as_deref() else {
                    return Ok(false);
                };
                Some(store_restored_geometry(
                    &self.db,
                    &section_id,
                    imported,
                    Some(at),
                    ground,
                    points,
                    own,
                )?)
            }
            None => None,
        };
        let placed =
            sections::changes::holds_carried_on(&self.db, &section_id, at, kind, details, version)
                .map_err(|e| e.to_string())?;
        if placed {
            return Ok(true);
        }
        let carried =
            sections::changes::CarriedRow::from_values(&row.values, &section_id, at, kind, version);
        // A section forms once. The forming this library's detect wrote when
        // the restored rides cut the ground again is the record's, so the
        // record's row takes its place and the ledger reads as it was.
        let reformed = if kind == sections::history::KIND_FORMED {
            sections::changes::reform_carried_on(&self.db, &carried).map_err(|e| e.to_string())?
        } else {
            0
        };
        if reformed == 0 {
            sections::changes::place_carried_on(&self.db, &carried).map_err(|e| e.to_string())?;
        }
        Ok(true)
    }
}
