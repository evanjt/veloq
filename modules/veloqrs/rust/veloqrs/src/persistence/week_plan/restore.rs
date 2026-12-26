use super::*;

/// A line a backup carried, as the restore reads it.
pub(crate) struct PlacedLine<'a> {
    pub id: &'a str,
    pub draft: WeekPlanDraft,
    pub recorded_activity_id: Option<&'a str>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// The lines one restore places. A line is checked against the lines the
/// library held when the restore began, so the backup's own lines never stop
/// one another. A line that says what a held one says is the athlete's newer
/// choice: it is not placed, and the held id stands for it in `stands_for`.
pub(crate) struct PlanRestore {
    pub(super) held: Vec<(String, Checked)>,
    pub(super) stands_for: BTreeMap<String, String>,
}

impl PlanRestore {
    /// Take the lines the library holds now, before any row of the restore lands.
    pub(crate) fn begin(conn: &Connection) -> Result<Self, String> {
        let held = query(conn, "ORDER BY l.week_start, l.position, l.id", params![])
            .map_err(|e| e.to_string())?
            .iter()
            .filter_map(|line| Some((line.id.clone(), checked(&draft_of(line)).ok()?)))
            .collect();
        Ok(Self {
            held,
            stands_for: BTreeMap::new(),
        })
    }

    /// Put a line a backup carried back at the end of its week, under the id it
    /// had, or answer whether the row breaks the rules and so can never be
    /// placed. A line already held under that id is kept. A full week is no
    /// reason to refuse one: the cap applies to what the athlete adds.
    pub(crate) fn place(
        &mut self,
        conn: &Connection,
        placed: &PlacedLine<'_>,
    ) -> Result<bool, String> {
        let Ok(line) = checked(&placed.draft) else {
            return Ok(false);
        };
        if find(conn, placed.id)?.is_some() {
            return Ok(true);
        }
        if let Some((held_id, _)) = self.held.iter().find(|(_, held)| same_line(held, &line)) {
            if held_id != placed.id {
                self.stands_for
                    .insert(placed.id.to_owned(), held_id.clone());
            }
            return Ok(true);
        }
        insert(
            conn,
            placed.id,
            &line,
            placed.recorded_activity_id,
            (placed.created_at, placed.updated_at),
        )?;
        Ok(true)
    }

    /// A session started from a line that merged into a held one names the
    /// held line, so its link follows the athlete's copy.
    pub(crate) fn follow(&self, row: &mut RecordRow) {
        if row.table != "strength_sessions" {
            return;
        }
        let held = row
            .values
            .get("line_id")
            .and_then(Value::as_str)
            .and_then(|id| self.stands_for.get(id));
        if let Some(held) = held {
            row.values
                .insert("line_id".into(), Value::String(held.clone()));
        }
    }
}
