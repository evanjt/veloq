//! Saved plans against the week plan: weeks saved as a plan, a plan's week
//! read and changed through the entry sheet's own commands, and a plan laid
//! down on weeks. A plan holds sessions and notes on a day, what copying a
//! week takes, each with a full copy of its workout.

use super::*;
use crate::persistence::plan_templates::{self, PlanTemplate, TemplateEntry, TemplateWorkout};

/// The Monday a saved plan's week is drawn on for the entry sheet, which
/// needs a week to place its days in. No entry is ever written on it.
/// Unit: iso_date.
pub const TEMPLATE_MONDAY: &str = "2001-01-01";

/// Where a saved plan is laid.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanAnchor")]
pub enum PlanAnchor {
    /// The plan's first week on the week holding `week`.
    StartOn {
        /// Any day of the week.
        /// Unit: iso_date.
        week: String,
    },
    /// The plan's last week on the week of the race entry `race`.
    EndOnRace { race: String },
}

/// One week a saved plan fills, before it is laid. Nothing is written.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanUseWeek")]
pub struct PlanUseWeek {
    /// The plan's week, the first being 1.
    /// Unit: count.
    pub number: u32,
    /// The Monday it lands on.
    /// Unit: iso_date.
    pub week: String,
    /// Entries laying adds to it.
    /// Unit: count.
    pub adds: u32,
    /// Entries left out, since an equal one is already there.
    /// Unit: count.
    pub skipped: u32,
    /// What the athlete already has there.
    pub there: Vec<WeekPlanLine>,
    /// Whether laying would take it past the entries a week holds.
    pub full: bool,
}

/// What laying a saved plan would do, counted before it is made.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanUse")]
pub struct PlanUse {
    /// The Monday the plan's first week lands on.
    /// Unit: iso_date.
    pub first_week: String,
    /// The Monday its last week lands on.
    /// Unit: iso_date.
    pub last_week: String,
    pub weeks: Vec<PlanUseWeek>,
    /// Unit: count.
    pub adds: u32,
    /// Unit: count.
    pub skipped: u32,
    /// The first week laying would take past the entries a week holds, when
    /// one would: then nothing is written.
    /// Unit: iso_date.
    pub full_week: Option<String>,
}

/// One week of a saved plan drawn as the entry sheet reads a week: each entry
/// a line on [`TEMPLATE_MONDAY`]'s week, its id naming its place in the plan.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanTemplateWeek")]
pub struct PlanTemplateWeek {
    /// The plan's week, the first being 1.
    /// Unit: count.
    pub number: u32,
    /// The Monday the sheet places its days in.
    /// Unit: iso_date.
    pub monday: String,
    pub lines: Vec<WeekPlanLine>,
}

/// A saved plan as its page draws it: every week in order, empty ones too.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanTemplateView")]
pub struct PlanTemplateView {
    pub id: String,
    pub name: String,
    /// False for a plan a later build wrote: shown, never changed or laid.
    pub readable: bool,
    pub weeks: Vec<PlanTemplateWeek>,
}

fn entry_id(index: usize) -> String {
    format!("template-entry-{index}")
}

fn entry_index(id: &str, held: usize) -> Result<usize, String> {
    id.strip_prefix("template-entry-")
        .and_then(|n| n.parse::<usize>().ok())
        .filter(|n| *n < held)
        .ok_or_else(|| "no such entry in this plan".to_owned())
}

fn add_days(day: NaiveDate, days: u32) -> NaiveDate {
    day + Duration::days(i64::from(days))
}

/// The entry as a line of the week of `monday`, its workout a row nobody
/// holds, under `workout_id`.
fn line_of_entry(
    entry: &TemplateEntry,
    monday: NaiveDate,
    id: String,
    position: u32,
    stamps: (f64, f64),
) -> WeekPlanLine {
    let day = entry.weekday.map(|weekday| add_days(monday, weekday));
    let workout_id = entry.workout.as_ref().map(|_| format!("{id}-workout"));
    let workout = entry
        .workout
        .as_ref()
        .zip(workout_id.clone())
        .map(|(workout, workout_id)| PlanWorkout {
            created_at: stamps.0,
            updated_at: stamps.1,
            ..workout.as_workout(workout_id, 0)
        });
    WeekPlanLine {
        id,
        week: iso(monday),
        day: day.map(iso),
        sport: entry.sport.clone(),
        text: entry.text.clone(),
        saved_workout_id: workout.as_ref().and_then(|w| w.from_workout_id.clone()),
        saved_workout_name: workout.as_ref().map(|w| w.name.clone()),
        copied_from_activity_id: None,
        activity_ids: Vec::new(),
        steps: Vec::new(),
        follow: entry.follow,
        lines: Vec::new(),
        bar: Vec::new(),
        kind: entry.kind,
        end_day: day.map(|day| iso(add_days(day, entry.span_days))),
        starts_at: entry.starts_at.clone(),
        planned_seconds: entry.planned_seconds,
        planned_metres: entry.planned_metres,
        target_load: None,
        note: entry.note.clone(),
        workout_id,
        workout,
        priority: None,
        goal_seconds: None,
        series_id: None,
        only_in_veloq: entry.only_in_veloq,
        position,
        created_at: stamps.0,
        updated_at: stamps.1,
    }
}

/// The entry a line of the week of `monday` makes in the plan's week `number`.
fn entry_of_line(
    line: &WeekPlanLine,
    monday: NaiveDate,
    number: u32,
) -> Result<TemplateEntry, String> {
    let (weekday, span_days) = match line.day.as_deref() {
        Some(day) => {
            let first = parse_day(day)?;
            let last = match line.end_day.as_deref() {
                Some(end) => parse_day(end)?,
                None => first,
            };
            (
                Some(
                    u32::try_from((first - monday).num_days())
                        .unwrap_or(0)
                        .min(6),
                ),
                u32::try_from((last - first).num_days()).unwrap_or(0),
            )
        }
        None => (None, 0),
    };
    Ok(TemplateEntry {
        week: number,
        weekday,
        span_days,
        kind: line.kind,
        sport: line.sport.clone(),
        text: line.text.clone(),
        follow: line.follow,
        starts_at: line.starts_at.clone(),
        planned_seconds: line.planned_seconds,
        planned_metres: line.planned_metres,
        note: line.note.clone(),
        only_in_veloq: line.only_in_veloq,
        workout: line.workout.as_ref().map(TemplateWorkout::of),
    })
}

/// Save the weeks holding `weeks` as a new plan named `name`: sessions and
/// notes on a day, as copying a week takes them. The first week is the plan's
/// first, and the plan runs to the last, empty weeks between kept.
pub fn save_weeks_as_plan(
    conn: &Connection,
    weeks: &[String],
    name: &str,
    now: i64,
) -> Result<PlanTemplate, String> {
    let mut mondays: Vec<NaiveDate> = weeks
        .iter()
        .map(|week| parse_day(week).map(monday_of))
        .collect::<Result<_, _>>()?;
    mondays.sort();
    mondays.dedup();
    let (Some(first), Some(last)) = (mondays.first().copied(), mondays.last().copied()) else {
        return Err("choose a week to save".to_owned());
    };
    let count = u32::try_from((last - first).num_days() / 7 + 1).unwrap_or(u32::MAX);
    let mut entries = Vec::new();
    for monday in mondays {
        let number = u32::try_from((monday - first).num_days() / 7 + 1).unwrap_or(u32::MAX);
        for line in list_week(conn, &iso(monday))? {
            if super::relocate::copies_with_week(&line) {
                entries.push(entry_of_line(&line, monday, number)?);
            }
        }
    }
    plan_templates::write(conn, None, name, count, entries, now)
}

fn template_monday() -> NaiveDate {
    parse_day(TEMPLATE_MONDAY).unwrap_or(NaiveDate::MIN)
}

/// The lines of the plan's week `number`, as the entry sheet reads a week.
fn week_lines(conn: &Connection, plan: &PlanTemplate, number: u32) -> Vec<WeekPlanLine> {
    let monday = template_monday();
    let mut lines: Vec<WeekPlanLine> = plan
        .entries
        .iter()
        .enumerate()
        .filter(|(_, entry)| entry.week == number)
        .map(|(index, entry)| {
            line_of_entry(
                entry,
                monday,
                entry_id(index),
                u32::try_from(index).unwrap_or(u32::MAX),
                (plan.created_at, plan.updated_at),
            )
        })
        .collect();
    read_through(conn, &mut lines);
    lines
}

/// The saved plan `id` as its page draws it, every week in order.
pub fn template_view(conn: &Connection, id: &str) -> Result<PlanTemplateView, String> {
    let plan = plan_templates::read(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such saved plan".to_owned())?;
    let weeks = (1..=plan.weeks)
        .map(|number| PlanTemplateWeek {
            number,
            monday: TEMPLATE_MONDAY.to_owned(),
            lines: week_lines(conn, &plan, number),
        })
        .collect();
    Ok(PlanTemplateView {
        id: plan.id,
        name: plan.name,
        readable: plan.readable,
        weeks,
    })
}

/// The workout a draft names, copied as it stands now: a saved one, or a
/// row the builder wrote. `None` when the draft names neither.
fn named_copy(
    conn: &Connection,
    saved: Option<&str>,
    entry: Option<&str>,
    now: i64,
) -> Result<Option<TemplateWorkout>, String> {
    if let Some(saved) = saved {
        return plan_workouts::saved_as_workout(conn, saved, now)
            .map_err(|e| e.to_string())?
            .map(|workout| Some(TemplateWorkout::of(&workout)))
            .ok_or_else(|| "no such saved workout".to_owned());
    }
    match entry {
        Some(id) => plan_workouts::read(conn, id)
            .map_err(|e| e.to_string())?
            .map(|workout| Some(TemplateWorkout::of(&workout)))
            .ok_or_else(|| "no such workout".to_owned()),
        None => Ok(None),
    }
}

/// The entry a draft for the plan's week makes, held to the rules an entry
/// of the week plan keeps. A plan holds sessions and notes on a day alone.
fn entry_of_draft(
    conn: &Connection,
    draft: &WeekPlanDraft,
    number: u32,
    workout: Option<TemplateWorkout>,
    follow: bool,
) -> Result<TemplateEntry, String> {
    let line = checked(draft)?.with_end();
    let monday = template_monday();
    if line.week != iso(monday) {
        return Err("an entry of a saved plan stays in its week".to_owned());
    }
    match line.kind {
        WeekPlanKind::Session => {}
        WeekPlanKind::Note if line.day.is_some() => {}
        _ => return Err("a saved plan holds sessions, and notes on a day".to_owned()),
    }
    let follow = accepted(
        conn,
        &Checked {
            saved_workout_id: None,
            workout_id: None,
            ..line.clone()
        },
        follow && workout.is_none(),
    );
    let (weekday, span_days) = match line.day.as_deref() {
        Some(day) => {
            let first = parse_day(day)?;
            let last = match line.last_day() {
                Some(last) => parse_day(last)?,
                None => first,
            };
            (
                Some(
                    u32::try_from((first - monday).num_days())
                        .unwrap_or(0)
                        .min(6),
                ),
                u32::try_from((last - first).num_days()).unwrap_or(0),
            )
        }
        None => (None, 0),
    };
    Ok(TemplateEntry {
        week: number,
        weekday,
        span_days,
        kind: line.kind,
        sport: line.sport,
        text: line.text,
        follow,
        starts_at: line.starts_at,
        planned_seconds: line.planned_seconds,
        planned_metres: line.planned_metres,
        note: line.note,
        only_in_veloq: line.only_in_veloq,
        workout,
    })
}

/// Change the plan `id`'s week `number` by the commands the entry sheet
/// answers for it: an add, an edit, a remove, or steps built for an entry.
/// Changing the plan changes no dated entry. Refused whole, with nothing
/// written, by any rule an entry breaks.
pub fn change_template_week(
    conn: &Connection,
    id: &str,
    number: u32,
    commands: &[WeekPlanCommand],
    now: i64,
) -> Result<PlanTemplate, String> {
    let plan = plan_templates::readable(conn, id)?;
    if number == 0 || number > plan.weeks {
        return Err("the plan holds no such week".to_owned());
    }
    let lines = week_lines(conn, &plan, number);
    let line_for = |index: usize| {
        let id = entry_id(index);
        lines
            .iter()
            .find(|line| line.id == id)
            .cloned()
            .ok_or_else(|| "no such entry in this week".to_owned())
    };
    let count = plan.entries.len();
    let mut entries: Vec<Option<TemplateEntry>> = plan.entries.iter().cloned().map(Some).collect();
    for command in commands {
        match command {
            WeekPlanCommand::Add { draft } => {
                let workout = named_copy(
                    conn,
                    present(draft.saved_workout_id.as_deref()).as_deref(),
                    present(draft.workout_id.as_deref()).as_deref(),
                    now,
                )?;
                let entry =
                    entry_of_draft(conn, draft, number, workout, draft.follow == Some(true))?;
                entries.push(Some(entry));
            }
            WeekPlanCommand::Edit { id, draft, clear } => {
                let index = entry_index(id, count)?;
                let before = line_for(index)?;
                let kept = entries[index].as_ref().and_then(|e| e.workout.clone());
                let change = workout_edit(&before, draft, clear);
                let mut next = edited(&before, draft, clear);
                let workout = match &change {
                    WorkoutEdit::Keep => kept,
                    WorkoutEdit::Clear => None,
                    WorkoutEdit::CopySaved(saved) => {
                        named_copy(conn, Some(saved.as_str()), None, now)?
                    }
                    WorkoutEdit::CopyEntry(entry) => {
                        named_copy(conn, None, Some(entry.as_str()), now)?
                    }
                };
                if matches!(change, WorkoutEdit::Keep)
                    && workout
                        .as_ref()
                        .is_some_and(|w| w.shape == plan_workouts::SETS)
                    && next.sport.trim() != before.sport
                {
                    return Err(
                        "an entry holding sets keeps its sport: take the workout off to change it"
                            .to_owned(),
                    );
                }
                // The checks see a workout where the entry holds one, by no row id.
                next.saved_workout_id = None;
                next.workout_id = workout.as_ref().map(|_| format!("{id}-workout"));
                let follow = next.follow.unwrap_or(before.follow);
                entries[index] = Some(entry_of_draft(conn, &next, number, workout, follow)?);
            }
            WeekPlanCommand::Remove { id } => {
                let index = entry_index(id, count)?;
                line_for(index)?;
                entries[index] = None;
            }
            WeekPlanCommand::Steps { id, body } => {
                let index = entry_index(id, count)?;
                line_for(index)?;
                let body = plan_steps::checked_body(body, plan_workouts::MAX_BODY_BYTES)?;
                if let Some(entry) = entries[index].as_mut() {
                    let name = entry
                        .workout
                        .as_ref()
                        .map(|w| w.name.clone())
                        .unwrap_or_default();
                    entry.workout = Some(TemplateWorkout {
                        shape: plan_steps::STEPS.to_owned(),
                        sport: entry.sport.clone(),
                        name,
                        body,
                        from_workout_id: None,
                    });
                    entry.follow = false;
                }
            }
            _ => return Err("a saved plan takes adds, changes and removes alone".to_owned()),
        }
    }
    plan_templates::write(
        conn,
        Some(&plan.id),
        &plan.name,
        plan.weeks,
        entries.into_iter().flatten().collect(),
        now,
    )
}

/// The races from `today` on, soonest first, that a plan can be laid to end on.
pub fn coming_races(conn: &Connection, today: &str) -> Result<Vec<WeekPlanLine>, String> {
    let today = iso(parse_day(today)?);
    query(
        conn,
        "WHERE l.kind = 'race' AND l.day >= ?1 ORDER BY l.day, l.position, l.id",
        [today],
    )
    .map_err(|e| e.to_string())
}

/// Each entry laying the plan `id` adds, and what it would do to each week.
fn lay(
    conn: &Connection,
    id: &str,
    anchor: &PlanAnchor,
) -> Result<(Vec<Checked>, PlanUse), WeekPlanRefusal> {
    let plan = plan_templates::readable(conn, id)?;
    let weeks = i64::from(plan.weeks.max(1));
    let first = match anchor {
        PlanAnchor::StartOn { week } => monday_of(parse_day(week)?),
        PlanAnchor::EndOnRace { race } => {
            let race = held(conn, race)?;
            if race.kind != WeekPlanKind::Race {
                return Err("a plan ends on a race".into());
            }
            monday_of(parse_day(&race.week)?) - Duration::days(7 * (weeks - 1))
        }
    };
    let mut adds = Vec::new();
    let mut weeks_out = Vec::new();
    for number in 1..=plan.weeks {
        let monday = first + Duration::days(7 * i64::from(number - 1));
        let there = list_week(conn, &iso(monday))?;
        let mut listed: Vec<Checked> = there.iter().map(checked_line).collect::<Result<_, _>>()?;
        let (mut added, mut skipped) = (0u32, 0u32);
        for entry in plan.entries.iter().filter(|entry| entry.week == number) {
            let line = laid_line(entry, monday)?;
            if listed.iter().any(|held| same_line(held, &line)) {
                skipped += 1;
                continue;
            }
            listed.push(line.clone());
            adds.push(line);
            added += 1;
        }
        weeks_out.push(PlanUseWeek {
            number,
            week: iso(monday),
            adds: added,
            skipped,
            full: there.len() + added as usize > MAX_LINES_PER_WEEK,
            there,
        });
    }
    let preview = PlanUse {
        first_week: iso(first),
        last_week: iso(first + Duration::days(7 * (weeks - 1))),
        adds: weeks_out.iter().map(|week| week.adds).sum(),
        skipped: weeks_out.iter().map(|week| week.skipped).sum(),
        full_week: weeks_out
            .iter()
            .find(|week| week.full)
            .map(|week| week.week.clone()),
        weeks: weeks_out,
    };
    Ok((adds, preview))
}

/// The entry as a line laid on the week of `monday`, its workout held for
/// comparing and not yet written.
fn laid_line(entry: &TemplateEntry, monday: NaiveDate) -> Result<Checked, String> {
    let day = entry.weekday.map(|weekday| add_days(monday, weekday));
    let draft = WeekPlanDraft {
        week: iso(monday),
        day: day.map(iso),
        sport: entry.sport.clone(),
        text: entry.text.clone(),
        follow: Some(entry.follow),
        kind: Some(entry.kind),
        end_day: day.map(|day| iso(add_days(day, entry.span_days))),
        starts_at: entry.starts_at.clone(),
        planned_seconds: entry.planned_seconds,
        planned_metres: entry.planned_metres,
        note: Some(entry.note.clone()),
        // The checks see a workout where the entry holds one; the row is written when laid.
        workout_id: entry
            .workout
            .as_ref()
            .map(|_| "template-workout".to_owned()),
        only_in_veloq: Some(entry.only_in_veloq),
        ..WeekPlanDraft::default()
    };
    let mut line = checked(&draft)?.with_end();
    line.workout = entry
        .workout
        .as_ref()
        .map(|workout| workout.as_workout(String::new(), 0));
    Ok(line)
}

/// What laying the plan `id` at `anchor` would add, week by week, with what
/// is there already. Writes nothing.
pub fn plan_use_preview(
    conn: &Connection,
    id: &str,
    anchor: &PlanAnchor,
) -> Result<PlanUse, WeekPlanRefusal> {
    lay(conn, id, anchor).map(|(_, preview)| preview)
}

/// Lay the plan `id` at `anchor`: each entry a new entry with a new workout
/// row of its own, leaving out one equal to an entry already there. It only
/// adds. Refused whole, naming the week, when a week would be over full.
pub(super) fn use_plan(
    conn: &Connection,
    id: &str,
    anchor: &PlanAnchor,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let (adds, preview) = lay(conn, id, anchor)?;
    if let Some(week) = preview.full_week {
        return Err(format!(
            "The week of {week} is full ({MAX_LINES_PER_WEEK} entries), so nothing changed"
        )
        .into());
    }
    let mut after = Vec::new();
    for mut line in adds {
        match line.workout.take() {
            Some(workout) => {
                let row = PlanWorkout {
                    id: plan_workouts::mint_id(),
                    created_at: now as f64,
                    updated_at: now as f64,
                    ..workout
                };
                plan_workouts::put(conn, &row).map_err(|e| e.to_string())?;
                line.workout_id = Some(row.id.clone());
                line.workout = Some(row);
            }
            None => line.workout_id = None,
        }
        let id = format!("plan-{}", super::super::mint_local_activity_id());
        insert(conn, &id, &line, (now, now))?;
        after.push(held(conn, &id)?);
    }
    Ok(WeekPlanChange {
        after,
        ..WeekPlanChange::default()
    })
}
