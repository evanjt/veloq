//! Moving and copying entries and whole weeks. Every command plans first
//! with [`plan`], which reads and writes nothing, then writes exactly the plan,
//! so the preview's count is what the command does.

use super::*;

/// What a move or copy would change, counted before it is made. Nothing is written.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanRelocation")]
pub struct WeekPlanRelocation {
    /// Entries that change place.
    /// Unit: count.
    pub moved: u32,
    /// Entries added as copies.
    /// Unit: count.
    pub copied: u32,
    /// Copies left out because an equal entry is already there.
    /// Unit: count.
    pub skipped: u32,
    /// What already lies on the target days, not counting entries that move.
    pub lands_on: Vec<WeekPlanLine>,
}

struct Placement {
    line: WeekPlanLine,
    week: String,
    day: Option<String>,
    end_day: Option<String>,
}

#[derive(Default)]
struct Plan {
    moves: Vec<Placement>,
    copies: Vec<Checked>,
    skipped: u32,
    lands_on: Vec<WeekPlanLine>,
}

/// The day and last day `line` has once its first day is `to`, a span keeping its length.
fn shifted_to(line: &WeekPlanLine, to: NaiveDate) -> Result<(String, Option<String>), String> {
    match line.day.as_deref() {
        Some(day) => {
            let by = to - parse_day(day)?;
            let end = match line.end_day.as_deref() {
                Some(end) => Some(iso(parse_day(end)? + by)),
                None => None,
            };
            Ok((iso(to), end))
        }
        None => Ok((iso(to), (line.kind != WeekPlanKind::Away).then(|| iso(to)))),
    }
}

fn shifted_by(
    line: &WeekPlanLine,
    by: Duration,
) -> Result<(Option<String>, Option<String>), String> {
    let day = match line.day.as_deref() {
        Some(day) => Some(iso(parse_day(day)? + by)),
        None => None,
    };
    let end = match line.end_day.as_deref() {
        Some(end) => Some(iso(parse_day(end)? + by)),
        None => None,
    };
    Ok((day, end))
}

/// Move every line by `days`. A line on no day keeps its day and moves by the whole weeks.
fn shift_all(plan: &mut Plan, lines: Vec<WeekPlanLine>, days: i32) -> Result<(), String> {
    let by = Duration::days(i64::from(days));
    for line in lines {
        let (day, end_day) = shifted_by(&line, by)?;
        let week = match &day {
            Some(day) => iso(monday(day)?),
            None => iso(parse_day(&line.week)? + Duration::days(7 * i64::from(days.div_euclid(7)))),
        };
        plan.moves.push(Placement {
            line,
            week,
            day,
            end_day,
        });
    }
    Ok(())
}

/// A copy is an entry of its own: no pair, no link to an activity, no repeat.
fn copy_of(
    line: &WeekPlanLine,
    week: String,
    day: Option<String>,
    end_day: Option<String>,
) -> Result<Checked, String> {
    Ok(Checked {
        week,
        day,
        end_day,
        series_id: None,
        copied_from_activity_id: None,
        ..checked_line(line)?
    })
}

fn monday(text: &str) -> Result<NaiveDate, String> {
    Ok(monday_of(parse_day(text)?))
}

fn distinct_ids(ids: &[String]) -> Vec<&String> {
    let mut seen = Vec::new();
    for id in ids {
        if !seen.contains(&id) {
            seen.push(id);
        }
    }
    seen
}

fn on_days(
    conn: &Connection,
    days: &[String],
    skip: &[String],
) -> Result<Vec<WeekPlanLine>, String> {
    let mut out: Vec<WeekPlanLine> = Vec::new();
    for day in days {
        let found = query(
            conn,
            "WHERE l.day = ?1 ORDER BY l.position, l.id",
            params![day],
        )
        .map_err(|e| e.to_string())?;
        for line in found {
            if !skip.contains(&line.id) && !out.iter().any(|o| o.id == line.id) {
                out.push(line);
            }
        }
    }
    Ok(out)
}

/// The entries after `first` a move takes with it: sessions, races and dated
/// notes with no activity. Time away and targets stay.
fn later_than(
    conn: &Connection,
    first: &WeekPlanLine,
    day: &str,
) -> Result<Vec<WeekPlanLine>, String> {
    query(
        conn,
        "WHERE l.day IS NOT NULL AND l.id != ?1
           AND l.kind IN ('session', 'race', 'note')
           AND NOT EXISTS (SELECT 1 FROM plan_pairs p
                           WHERE p.owner = 'athlete' AND p.entry = l.id)
           AND (l.day > ?2 OR (l.day = ?2 AND l.position > ?3))
         ORDER BY l.day, l.position, l.id",
        params![first.id, day, first.position],
    )
    .map_err(|e| e.to_string())
}

/// Whether a week's copy takes the line: what is done and the notes on a day,
/// never a race, time away, a target or the week's own note.
pub(super) fn copies_with_week(line: &WeekPlanLine) -> bool {
    match line.kind {
        WeekPlanKind::Session => true,
        WeekPlanKind::Note => line.day.is_some(),
        WeekPlanKind::Race | WeekPlanKind::Away | WeekPlanKind::Target => false,
    }
}

/// Decide what a relocation command does. Refuses a week that would be over full.
fn plan(conn: &Connection, command: &WeekPlanCommand) -> Result<Plan, WeekPlanRefusal> {
    let mut plan = Plan::default();
    let mut listed: BTreeMap<String, Vec<Checked>> = BTreeMap::new();
    match command {
        WeekPlanCommand::Move {
            id,
            days,
            with_later,
        } => {
            let first = held(conn, id)?;
            let Some(day) = first.day.clone() else {
                return Err("a line on no day has no day to move from".into());
            };
            let mut lines = vec![first.clone()];
            if *with_later {
                lines.extend(later_than(conn, &first, &day)?);
            }
            shift_all(&mut plan, lines, *days)?;
        }
        WeekPlanCommand::MoveSeries { id, days, today } => {
            let first = held(conn, id)?;
            if first.day.is_none() {
                return Err("a line on no day has no day to move from".into());
            }
            shift_all(&mut plan, series_later(conn, id, today)?, *days)?;
        }
        WeekPlanCommand::MoveTo { ids, week, day } => {
            let week = iso(monday(week)?);
            let target = match day {
                Some(day) => {
                    let date = parse_day(day)?;
                    if iso(monday_of(date)) != week {
                        return Err("the day is not in that week".into());
                    }
                    Some(date)
                }
                None => None,
            };
            for id in distinct_ids(ids) {
                let line = held(conn, id)?;
                let (day, end_day) = match target {
                    Some(date) => {
                        let (day, end) = shifted_to(&line, date)?;
                        (Some(day), end)
                    }
                    None => {
                        if matches!(line.kind, WeekPlanKind::Race | WeekPlanKind::Away) {
                            return Err(format!("a {} needs a day", line.kind.named()).into());
                        }
                        (None, None)
                    }
                };
                plan.moves.push(Placement {
                    line,
                    week: week.clone(),
                    day,
                    end_day,
                });
            }
            if let Some(day) = day {
                let moving: Vec<String> = ids.clone();
                plan.lands_on = on_days(conn, std::slice::from_ref(day), &moving)?;
            }
        }
        WeekPlanCommand::MoveWeeks { weeks, by } => {
            let shift = Duration::days(7 * i64::from(*by));
            let mut sources: Vec<NaiveDate> =
                weeks.iter().map(|w| monday(w)).collect::<Result<_, _>>()?;
            sources.sort();
            sources.dedup();
            for source in sources {
                for line in list_week(conn, &iso(source))? {
                    // An answered entry stays where it was done.
                    if !line.activity_ids.is_empty() {
                        continue;
                    }
                    let (day, end_day) = shifted_by(&line, shift)?;
                    plan.moves.push(Placement {
                        week: iso(source + shift),
                        line,
                        day,
                        end_day,
                    });
                }
            }
        }
        WeekPlanCommand::CopyTo { ids, days } => {
            let mut dates = Vec::new();
            for day in days {
                let date = parse_day(day)?;
                if !dates.contains(&date) {
                    dates.push(date);
                }
            }
            for id in distinct_ids(ids) {
                let line = held(conn, id)?;
                if line.kind == WeekPlanKind::Target {
                    return Err("a target is for a week, not a day".into());
                }
                for date in &dates {
                    let (day, end_day) = shifted_to(&line, *date)?;
                    let week = iso(monday_of(*date));
                    let copy = copy_of(&line, week, Some(day), end_day)?;
                    add_copy(conn, &mut plan, &mut listed, copy)?;
                }
            }
            plan.lands_on = on_days(conn, days, &[])?;
        }
        WeekPlanCommand::CopyWeeks { weeks, to } => {
            let mut sources: Vec<NaiveDate> =
                weeks.iter().map(|w| monday(w)).collect::<Result<_, _>>()?;
            sources.sort();
            sources.dedup();
            let Some(first) = sources.first().copied() else {
                return Ok(plan);
            };
            let shift = monday(to)? - first;
            for source in sources {
                for line in list_week(conn, &iso(source))? {
                    if !copies_with_week(&line) {
                        continue;
                    }
                    let (day, end_day) = shifted_by(&line, shift)?;
                    let copy = copy_of(&line, iso(source + shift), day, end_day)?;
                    add_copy(conn, &mut plan, &mut listed, copy)?;
                }
            }
        }
        _ => return Err("not a move or a copy".into()),
    }
    check_room(conn, &plan)?;
    Ok(plan)
}

fn add_copy(
    conn: &Connection,
    plan: &mut Plan,
    listed: &mut BTreeMap<String, Vec<Checked>>,
    copy: Checked,
) -> Result<(), String> {
    if !listed.contains_key(&copy.week) {
        let held_lines = list_week(conn, &copy.week)?
            .iter()
            .map(checked_line)
            .collect::<Result<Vec<_>, _>>()?;
        listed.insert(copy.week.clone(), held_lines);
    }
    let there = listed.entry(copy.week.clone()).or_default();
    if there.iter().any(|held| same_line(held, &copy)) {
        plan.skipped += 1;
        return Ok(());
    }
    there.push(copy.clone());
    plan.copies.push(copy);
    Ok(())
}

/// Refuse the whole change when a week would hold more than it can.
fn check_room(conn: &Connection, plan: &Plan) -> Result<(), WeekPlanRefusal> {
    let mut net: BTreeMap<&str, i64> = BTreeMap::new();
    for placed in plan.moves.iter().filter(|p| p.week != p.line.week) {
        *net.entry(placed.week.as_str()).or_default() += 1;
        *net.entry(placed.line.week.as_str()).or_default() -= 1;
    }
    for copy in &plan.copies {
        *net.entry(copy.week.as_str()).or_default() += 1;
    }
    for (week, change) in net {
        if change > 0 && count_in(conn, week)? as i64 + change > MAX_LINES_PER_WEEK as i64 {
            return Err(WeekPlanRefusal::WeekFull);
        }
    }
    Ok(())
}

/// What the move or copy `command` would change. Writes nothing.
pub fn relocation_preview(
    conn: &Connection,
    command: &WeekPlanCommand,
) -> Result<WeekPlanRelocation, WeekPlanRefusal> {
    let plan = plan(conn, command)?;
    Ok(WeekPlanRelocation {
        moved: plan.moves.len() as u32,
        copied: plan.copies.len() as u32,
        skipped: plan.skipped,
        lands_on: plan.lands_on,
    })
}

/// Make the move or copy `command` plans.
pub(super) fn relocate(
    conn: &Connection,
    command: &WeekPlanCommand,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let plan = plan(conn, command)?;
    let mut before = Vec::new();
    let mut after = Vec::new();
    let mut moved = Vec::new();
    for placed in plan.moves {
        if placed.week != placed.line.week
            || placed.day != placed.line.day
            || placed.end_day != placed.line.end_day
        {
            place_unchecked(
                conn,
                &placed.line,
                &placed.week,
                (placed.day.as_deref(), placed.end_day.as_deref()),
                now,
            )?;
        }
        moved.push(placed.line.id.clone());
        before.push(placed.line);
    }
    for id in &moved {
        after.push(held(conn, id)?);
    }
    for mut copy in plan.copies {
        own_workout(conn, &mut copy, now)?;
        let id = format!("plan-{}", super::super::mint_local_activity_id());
        insert(conn, &id, &copy, (now, now))?;
        after.push(held(conn, &id)?);
    }
    Ok(WeekPlanChange {
        before,
        after,
        ..WeekPlanChange::default()
    })
}
