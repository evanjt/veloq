use super::*;

/// A line a backup carried, as the restore reads it.
pub(crate) struct PlacedLine<'a> {
    pub id: &'a str,
    pub draft: WeekPlanDraft,
    pub created_at: i64,
    pub updated_at: i64,
}

/// The lines one restore places. A line is checked against the lines the
/// library held when the restore began, so the backup's own lines never stop
/// one another. A line that says what a held one says is the athlete's newer
/// choice: it is not placed, and the held id stands for it in `stands_for`.
/// The backup's workouts come before its lines and wait in `workouts`, each
/// placed with the line that owns it.
pub(crate) struct PlanRestore {
    pub(super) held: Vec<(String, Checked)>,
    pub(super) stands_for: BTreeMap<String, String>,
    workouts: BTreeMap<String, PlanWorkout>,
}

impl PlanRestore {
    /// Take the lines the library holds now, before any row of the restore lands.
    pub(crate) fn begin(conn: &Connection) -> Result<Self, String> {
        let held = query(conn, "ORDER BY l.week_start, l.position, l.id", params![])
            .map_err(|e| e.to_string())?
            .iter()
            .filter_map(|line| Some((line.id.clone(), checked_line(line).ok()?)))
            .collect();
        Ok(Self {
            held,
            stands_for: BTreeMap::new(),
            workouts: BTreeMap::new(),
        })
    }

    /// Keep a workout the backup carried until the line that owns it is
    /// placed, or answer that the row can never be read. A saved workout has
    /// no line to wait for: it is placed under its id at once, unless a row
    /// already holds that id, so every copy still names it.
    pub(crate) fn hold_workout(
        &mut self,
        conn: &Connection,
        row: &RecordRow,
    ) -> Result<bool, String> {
        let text = |column: &str| {
            row.values
                .get(column)
                .and_then(Value::as_str)
                .map(str::to_owned)
        };
        let stamp =
            |column: &str| row.values.get(column).and_then(Value::as_i64).unwrap_or(0) as f64;
        let (Some(id), Some(shape), Some(body)) = (text("id"), text("shape"), text("body")) else {
            return Ok(false);
        };
        let saved = row.values.get("library").and_then(Value::as_i64) == Some(1);
        let workout = PlanWorkout {
            id,
            shape,
            sport: text("sport").unwrap_or_default(),
            name: text("name").unwrap_or_default(),
            body,
            from_workout_id: text("from_workout_id"),
            created_at: stamp("created_at"),
            updated_at: stamp("updated_at"),
        };
        if saved {
            if plan_workouts::read(conn, &workout.id)
                .map_err(|e| e.to_string())?
                .is_none()
            {
                plan_workouts::put(conn, &workout).map_err(|e| e.to_string())?;
                plan_workouts::mark_saved(conn, &workout.id).map_err(|e| e.to_string())?;
            }
        } else {
            self.workouts.insert(workout.id.clone(), workout);
        }
        Ok(true)
    }

    /// The entry workout the backup carried under `id`, for a change to a
    /// received event whose steps were replaced, which owns it as a line would.
    pub(crate) fn held_workout(&self, id: &str) -> Option<PlanWorkout> {
        self.workouts.get(id).cloned()
    }

    /// Once every row is placed, a line an older build wrote, which names a
    /// saved lift, takes its own copy of it, the lift placed by now.
    pub(crate) fn finish(&self, conn: &Connection) -> Result<(), String> {
        plan_workouts::copy_saved_lifts_to_entries(conn).map_err(|e| e.to_string())
    }

    /// Put a line a backup carried back at the end of its week, under the id it
    /// had, and answer the id it stands under, or `None` when the row breaks
    /// the rules and so can never be placed. A line already held under that id
    /// is kept. A line equal to a held one is the held one, and every pair
    /// already placed on it moves there. A full week is no reason to refuse
    /// one: the cap applies to what the athlete adds.
    pub(crate) fn place(
        &mut self,
        conn: &Connection,
        placed: &PlacedLine<'_>,
    ) -> Result<Option<String>, String> {
        let Ok(mut line) = checked(&placed.draft) else {
            return Ok(None);
        };
        if find(conn, placed.id)?.is_some() {
            return Ok(Some(placed.id.to_owned()));
        }
        // A line an older build wrote names a saved lift, copied in `finish`.
        if line.saved_workout_id.is_none()
            && let Some(id) = line.workout_id.clone()
        {
            match self.workouts.get(&id) {
                Some(workout) => line.workout = Some(workout.clone()),
                None => return Ok(None),
            }
        }
        if let Some((held_id, _)) = self.held.iter().find(|(_, held)| same_line(held, &line)) {
            if held_id != placed.id {
                self.stands_for
                    .insert(placed.id.to_owned(), held_id.clone());
                crate::persistence::plan_pairs::rename_line(conn, placed.id, held_id)
                    .map_err(|e| e.to_string())?;
                crate::persistence::plan_links::rename_line(conn, placed.id, held_id)
                    .map_err(|e| e.to_string())?;
            }
            return Ok(Some(held_id.clone()));
        }
        if let Some(mut workout) = line.workout.clone() {
            // An entry owns its row, so an id already held here is minted anew.
            if plan_workouts::read(conn, &workout.id)
                .map_err(|e| e.to_string())?
                .is_some()
            {
                workout.id = plan_workouts::mint_id();
            }
            plan_workouts::put(conn, &workout).map_err(|e| e.to_string())?;
            line.workout_id = Some(workout.id);
        }
        insert(
            conn,
            placed.id,
            &line,
            (placed.created_at, placed.updated_at),
        )?;
        Ok(Some(placed.id.to_owned()))
    }

    /// A session started from a line that merged into a held one, and a pair
    /// and a link on it, name the held line, so they follow the athlete's copy.
    /// A row that waits for its activity keeps the held id it was given here.
    pub(crate) fn follow(&self, row: &mut RecordRow) {
        let column = match row.table.as_str() {
            "strength_sessions" => "line_id",
            "plan_pairs" | "plan_places"
                if row.values.get("owner").and_then(Value::as_str) == Some("athlete") =>
            {
                "entry"
            }
            "plan_links" => "subject",
            _ => return,
        };
        let held = row
            .values
            .get(column)
            .and_then(Value::as_str)
            .and_then(|id| self.stands_for.get(id));
        if let Some(held) = held {
            row.values
                .insert(column.into(), Value::String(held.clone()));
        }
    }
}
