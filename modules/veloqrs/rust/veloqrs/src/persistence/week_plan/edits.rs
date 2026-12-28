//! Editing, removing, restoring and refreshing lines, and changing a saved workout the plan uses.

use super::*;

/// The draft an edit writes: the first seven fields as the edit gives them,
/// and every later field the edit gives, empties through `clear`, or leaves as
/// the line held it.
pub(super) fn edited(
    before: &WeekPlanLine,
    draft: &WeekPlanDraft,
    clear: &[WeekPlanField],
) -> WeekPlanDraft {
    fn pick<T: Clone>(given: &Option<T>, held: &Option<T>, cleared: bool) -> Option<T> {
        match given {
            Some(value) => Some(value.clone()),
            None if cleared => None,
            None => held.clone(),
        }
    }
    let held = draft_of(before);
    let cleared = |field: WeekPlanField| clear.contains(&field);
    // A span left as it was keeps its length from wherever its first day goes.
    let end_day = match (&draft.end_day, cleared(WeekPlanField::EndDay)) {
        (Some(end), _) => Some(end.clone()),
        (None, true) => None,
        (None, false) => {
            let span = (
                before.day.as_deref(),
                before.end_day.as_deref(),
                draft.day.as_deref(),
            );
            match span {
                (Some(first), Some(last), Some(day)) => {
                    match (parse_day(first), parse_day(last), parse_day(day)) {
                        (Ok(first), Ok(last), Ok(day)) => Some(iso(day + (last - first))),
                        _ => None,
                    }
                }
                _ => None,
            }
        }
    };
    WeekPlanDraft {
        kind: draft.kind.or(held.kind),
        end_day,
        starts_at: pick(
            &draft.starts_at,
            &held.starts_at,
            cleared(WeekPlanField::StartsAt),
        ),
        planned_seconds: pick(
            &draft.planned_seconds,
            &held.planned_seconds,
            cleared(WeekPlanField::PlannedSeconds),
        ),
        planned_metres: pick(
            &draft.planned_metres,
            &held.planned_metres,
            cleared(WeekPlanField::PlannedMetres),
        ),
        target_load: pick(
            &draft.target_load,
            &held.target_load,
            cleared(WeekPlanField::TargetLoad),
        ),
        note: pick(&draft.note, &held.note, cleared(WeekPlanField::Note)),
        workout_id: pick(
            &draft.workout_id,
            &held.workout_id,
            cleared(WeekPlanField::WorkoutId),
        ),
        priority: pick(
            &draft.priority,
            &held.priority,
            cleared(WeekPlanField::Priority),
        ),
        goal_seconds: pick(
            &draft.goal_seconds,
            &held.goal_seconds,
            cleared(WeekPlanField::GoalSeconds),
        ),
        series_id: pick(
            &draft.series_id,
            &held.series_id,
            cleared(WeekPlanField::SeriesId),
        ),
        only_in_veloq: draft.only_in_veloq.or(held.only_in_veloq),
        ..draft.clone()
    }
}

/// What an edit does to a line's workout.
pub(super) enum WorkoutEdit {
    Keep,
    Clear,
    CopySaved(String),
    CopyEntry(String),
}

/// A saved workout the copy did not come from, or an entry's workout other
/// than the line's own, is a new copy. The same ids, or none, keep the copy, since a
/// page loaded before the copies existed sends none. Clearing is asked for.
pub(super) fn workout_edit(
    before: &WeekPlanLine,
    draft: &WeekPlanDraft,
    clear: &[WeekPlanField],
) -> WorkoutEdit {
    let saved = present(draft.saved_workout_id.as_deref());
    let entry = present(draft.workout_id.as_deref());
    match (saved, entry) {
        (Some(saved), _) if before.saved_workout_id.as_ref() != Some(&saved) => {
            WorkoutEdit::CopySaved(saved)
        }
        (_, Some(entry)) if before.workout_id.as_ref() != Some(&entry) => {
            WorkoutEdit::CopyEntry(entry)
        }
        _ if clear.contains(&WeekPlanField::WorkoutId) => WorkoutEdit::Clear,
        _ => WorkoutEdit::Keep,
    }
}

pub(super) fn edit_line(
    conn: &Connection,
    id: &str,
    draft: &WeekPlanDraft,
    clear: &[WeekPlanField],
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let before = held(conn, id)?;
    let change = workout_edit(&before, draft, clear);
    let mut next = edited(&before, draft, clear);
    (next.saved_workout_id, next.workout_id) = match &change {
        WorkoutEdit::Keep => (None, before.workout_id.clone()),
        WorkoutEdit::Clear => (None, None),
        WorkoutEdit::CopySaved(saved) => (Some(saved.clone()), None),
        WorkoutEdit::CopyEntry(entry) => (None, Some(entry.clone())),
    };
    let mut line = checked(&next)?;
    if matches!(change, WorkoutEdit::Keep)
        && before
            .workout
            .as_ref()
            .is_some_and(|w| w.shape == plan_workouts::SETS)
        && line.sport != before.sport
    {
        return Err(
            "an entry holding sets keeps its sport: take the workout off to change it".into(),
        );
    }
    match change {
        WorkoutEdit::Keep => {}
        WorkoutEdit::Clear | WorkoutEdit::CopySaved(_) | WorkoutEdit::CopyEntry(_) => {
            own_workout(conn, &mut line, now)?;
            if let Some(old) = &before.workout_id {
                plan_workouts::remove(conn, old).map_err(|e| e.to_string())?;
            }
        }
    }
    place_on(
        conn,
        &before,
        &line.week,
        (line.day.as_deref(), line.end_day.as_deref()),
        now,
    )?;
    // Without an answer the yes stays only while the line reads the same.
    let follow = line.follow.unwrap_or_else(|| {
        before.follow
            && same_shape(
                &before.steps,
                &read_steps(&line.sport, &line.text, distance_units(conn)),
            )
    });
    conn.execute(
        "UPDATE week_plan_lines SET sport = ?1, text = ?2, saved_workout_id = ?3,
             copied_from_activity_id = ?4, follow = ?5, kind = ?6, starts_at = ?7,
             planned_seconds = ?8, planned_metres = ?9, target_load = ?10, note = ?11,
             workout_id = ?12, priority = ?13, goal_seconds = ?14, series_id = ?15,
             only_in_veloq = ?16
         WHERE id = ?17",
        params![
            line.sport,
            line.text,
            None::<String>,
            line.copied_from_activity_id,
            accepted(conn, &line, follow),
            line.kind.stored(),
            line.starts_at,
            line.planned_seconds,
            line.planned_metres,
            line.target_load,
            line.note,
            line.workout_id,
            line.priority.map(WeekPlanPriority::stored),
            line.goal_seconds,
            line.series_id,
            line.only_in_veloq,
            id
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(WeekPlanChange {
        after: vec![held(conn, id)?],
        before: vec![before],
        ..WeekPlanChange::default()
    })
}

/// Take a line off the list with its pairs, workout and chosen place. Its link
/// stays, for the exchange to settle. With the exchange off, an event Veloq
/// sent for it that is still there would be drawn once the line goes, so it is
/// hidden in Veloq in the same change, and one Undo brings both back.
pub(super) fn remove_line(conn: &Connection, id: &str, now: i64) -> Result<WeekPlanChange, String> {
    let before = held(conn, id)?;
    let left = if crate::persistence::plan_links::on_for(conn)
        .map_err(|e| e.to_string())?
        .is_none()
    {
        crate::persistence::plan_links::events_left_by(conn, id).map_err(|e| e.to_string())?
    } else {
        Vec::new()
    };
    let pairs_before =
        crate::persistence::plan_pairs::release_line(conn, id).map_err(|e| e.to_string())?;
    // The place chosen for it goes too, carried in the change for the Undo.
    let (place_before, _) = crate::persistence::plan_places::choose(
        conn,
        crate::persistence::calendar::FfiPlanOwner::Athlete,
        id,
        None,
        now,
    )?;
    conn.execute("DELETE FROM week_plan_lines WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    if let Some(workout) = &before.workout_id {
        plan_workouts::remove(conn, workout).map_err(|e| e.to_string())?;
    }
    let mut change = WeekPlanChange {
        before: vec![before],
        pairs_before,
        places_before: place_before.into_iter().collect(),
        ..WeekPlanChange::default()
    };
    for event in &left {
        let hidden = crate::persistence::plan_stand_ins::hide(conn, event, now)
            .map_err(|e| e.to_string())?;
        fold(&mut change, stand_in_change(hidden));
    }
    Ok(change)
}

/// Write each line back as it was, under its id, week, day and place, with its
/// workout as it answered it. A line that breaks the rules is refused, so the
/// list never holds one.
pub(super) fn restore_lines(
    conn: &Connection,
    lines: &[WeekPlanLine],
) -> Result<WeekPlanChange, String> {
    let updates = COLUMNS
        .split(',')
        .map(str::trim)
        .filter(|column| *column != "id")
        .map(|column| format!("{column} = excluded.{column}"))
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!(
        "INSERT INTO week_plan_lines ({COLUMNS}) VALUES ({PLACEHOLDERS})
         ON CONFLICT (id) DO UPDATE SET {updates}"
    );
    let mut before = Vec::new();
    for restored in lines {
        let line = checked(&draft_of(restored))?;
        if line.week != restored.week {
            return Err("a line's week is a Monday".into());
        }
        if let Some(held) = find(conn, &restored.id)? {
            // A workout a later edit gave the line goes with the edit.
            if let Some(later) = &held.workout_id
                && restored.workout_id.as_ref() != Some(later)
            {
                plan_workouts::remove(conn, later).map_err(|e| e.to_string())?;
            }
            before.push(held);
        }
        match (&restored.workout, &restored.workout_id) {
            (Some(workout), Some(id)) if &workout.id == id => {
                plan_workouts::put(conn, workout).map_err(|e| e.to_string())?;
            }
            (None, None) => {}
            _ => {
                if restored
                    .workout_id
                    .as_deref()
                    .is_none_or(|id| plan_workouts::read(conn, id).ok().flatten().is_none())
                {
                    return Err("a line's workout comes back with it".into());
                }
            }
        }
        let stored = Stored {
            id: &restored.id,
            position: i64::from(restored.position),
            stamps: (restored.created_at as i64, restored.updated_at as i64),
            follow: accepted(conn, &line, restored.follow),
        };
        conn.execute(
            &sql,
            rusqlite::params_from_iter(line_values(&line, &stored)),
        )
        .map_err(|e| e.to_string())?;
    }
    let after = lines
        .iter()
        .map(|restored| held(conn, &restored.id))
        .collect::<Result<_, _>>()?;
    Ok(WeekPlanChange {
        before,
        after,
        ..WeekPlanChange::default()
    })
}

/// The last day a line covers: its own last day, or the Sunday of its week
/// for a line on no day.
fn last_day_of(line: &WeekPlanLine) -> Result<String, String> {
    match line.end_day.as_deref().or(line.day.as_deref()) {
        Some(day) => Ok(day.to_owned()),
        None => Ok(iso(parse_day(&line.week)? + Duration::days(6))),
    }
}

/// The entries copied from the saved lift `saved_id` that a change to it may
/// still reach: coming (not before `today`) and unanswered, soonest first.
/// Past and answered ones keep what they were planned with and are left out.
pub fn coming_from_saved(
    conn: &Connection,
    saved_id: &str,
    today: &str,
) -> Result<Vec<WeekPlanLine>, String> {
    let today = iso(parse_day(today)?);
    let lines = query(
        conn,
        "WHERE w.from_workout_id = ?1 ORDER BY l.week_start, l.day IS NOT NULL, l.day, l.position, l.id",
        [saved_id],
    )
    .map_err(|e| e.to_string())?;
    let mut coming = Vec::new();
    for line in lines {
        if line.activity_ids.is_empty() && last_day_of(&line)? >= today {
            coming.push(line);
        }
    }
    Ok(coming)
}

/// After a saved workout changes, take it again into lines copied from it.
/// A past or answered line keeps the workout it was planned with.
pub(super) fn refresh_lines(
    conn: &Connection,
    ids: &[String],
    today: &str,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let today = iso(parse_day(today)?);
    let mut before = Vec::new();
    for id in ids {
        let line = held(conn, id)?;
        let workout = line
            .workout_id
            .clone()
            .filter(|_| line.saved_workout_id.is_some())
            .ok_or("this entry holds no copy of a saved workout")?;
        if !line.activity_ids.is_empty() {
            return Err("an answered entry keeps the workout it was done from".into());
        }
        if last_day_of(&line)? < today {
            return Err("a past entry keeps the workout it was planned with".into());
        }
        plan_workouts::refresh_from_saved(conn, &workout, now)?;
        before.push(line);
    }
    let after = ids
        .iter()
        .map(|id| held(conn, id))
        .collect::<Result<_, _>>()?;
    Ok(WeekPlanChange {
        before,
        after,
        ..WeekPlanChange::default()
    })
}

/// Give a line an own workout of steps. The old workout's row goes with the
/// swap, so no row is left that no line holds.
pub(super) fn set_steps(
    conn: &Connection,
    id: &str,
    body: &str,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let before = held(conn, id)?;
    if plan_steps::endurance_sport(&before.sport).is_none() {
        return Err("only a run, ride or swim holds steps".into());
    }
    let workout = plan_workouts::write_steps(conn, &before.sport, "", body, now)?;
    conn.execute(
        "UPDATE week_plan_lines SET workout_id = ?2, saved_workout_id = NULL, updated_at = ?3
         WHERE id = ?1",
        params![id, workout.id, now],
    )
    .map_err(|e| e.to_string())?;
    if let Some(old) = &before.workout_id {
        plan_workouts::remove(conn, old).map_err(|e| e.to_string())?;
    }
    Ok(WeekPlanChange {
        after: vec![held(conn, id)?],
        before: vec![before],
        ..WeekPlanChange::default()
    })
}

/// A saved workout after a change, with the coming entries that hold a copy
/// of it as it was and may take the change through [`WeekPlanCommand::Refresh`].
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanLibraryChange")]
pub struct LibraryChange {
    pub workout: PlanWorkout,
    /// Entry ids, in day order. Past entries, answered ones and copies the
    /// athlete has since changed are not here.
    pub offered: Vec<String>,
}

/// Change a saved workout in one transaction, touching its own row alone, and
/// name the entries it offers the change to. `today` is the athlete's local day.
pub fn change_library(
    conn: &Connection,
    id: &str,
    name: Option<&str>,
    body: Option<&str>,
    today: &str,
    now: i64,
) -> Result<LibraryChange, WeekPlanRefusal> {
    let today = iso(parse_day(today)?);
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let was = plan_workouts::library_row(&tx, id)
        .map_err(|e| e.to_string())?
        .ok_or("no such saved workout")?;
    let mut offered = Vec::new();
    for line in query(
        &tx,
        "WHERE w.from_workout_id = ?1 AND w.library = 0
         ORDER BY l.day, l.position, l.id",
        [id],
    )
    .map_err(|e| e.to_string())?
    {
        let unchanged = line
            .workout
            .as_ref()
            .is_some_and(|copy| plan_workouts::same_body(copy, &was));
        if unchanged && line.activity_ids.is_empty() && last_day_of(&line)? >= today {
            offered.push(line.id);
        }
    }
    let workout = plan_workouts::change_library(&tx, id, name, body, now)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(LibraryChange { workout, offered })
}
