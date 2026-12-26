use super::*;

pub(super) fn fill_week(
    conn: &Connection,
    week: &str,
    drafts: &[WeekPlanDraft],
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let week = week_of(week)?;
    let mut listed: Vec<Checked> = list_week(conn, &week)?
        .iter()
        .map(|line| checked(&draft_of(line)))
        .collect::<Result<_, _>>()?;
    let mut after = Vec::new();
    for draft in drafts {
        let line = checked(draft)?.with_end();
        if line.week != week {
            return Err("a fill adds lines to the week it fills".into());
        }
        if listed.iter().any(|held| same_line(held, &line)) {
            continue;
        }
        if let Some(saved) = &line.saved_workout_id {
            saved_workout_exists(conn, saved)?;
        }
        room_in(conn, &week)?;
        let id = format!("plan-{}", super::super::mint_local_activity_id());
        insert(conn, &id, &line, None, (now, now))?;
        after.push(held(conn, &id)?);
        listed.push(line);
    }
    Ok(WeekPlanChange {
        before: Vec::new(),
        after,
    })
}

/// The activities stored for a week, as lines: each on its weekday, its sport,
/// its name, and its id as the activity it was copied from.
pub(super) fn activity_drafts(
    conn: &Connection,
    from: NaiveDate,
) -> Result<Vec<(NaiveDate, Checked)>, String> {
    let midnight = |date: NaiveDate| date.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let start = midnight(from);
    let end = midnight(from + Duration::days(7)) - 1;
    let mut statement = conn
        .prepare_cached(
            "SELECT activity_id, name, sport_type, date FROM activity_metrics
             WHERE date BETWEEN ?1 AND ?2 ORDER BY date, activity_id",
        )
        .map_err(|e| e.to_string())?;
    let rows = statement
        .query_map(params![start, end], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, name, sport, date)| {
            let day = chrono::DateTime::from_timestamp(date, 0)?.date_naive();
            let sport = sport
                .trim()
                .chars()
                .take(MAX_SPORT_CHARS)
                .collect::<String>();
            let name = name.trim();
            let text = if name.is_empty() {
                sport.as_str()
            } else {
                name
            };
            let text: String = text.chars().take(MAX_TEXT_CHARS).collect();
            (!sport.is_empty()).then(|| {
                (
                    day,
                    Checked {
                        week: iso(from),
                        day: Some(iso(day)),
                        sport,
                        text: text.trim().to_owned(),
                        copied_from_activity_id: Some(id),
                        ..Checked::default()
                    },
                )
            })
        })
        .collect())
}

/// The most weeks a fill offers to copy from.
pub const MAX_FILL_WEEKS: usize = 12;

/// The weeks before the one holding `week` that hold a line or an activity,
/// newest first and at most [`MAX_FILL_WEEKS`], with how many of each.
pub fn fill_weeks(conn: &Connection, week: &str) -> Result<Vec<WeekPlanFillWeek>, String> {
    let open = monday_of(parse_day(week)?);
    let mut held: BTreeMap<NaiveDate, (u32, u32)> = BTreeMap::new();
    let mut lines = conn
        .prepare_cached(
            "SELECT week_start, COUNT(*) FROM week_plan_lines
             WHERE week_start < ?1 GROUP BY week_start",
        )
        .map_err(|e| e.to_string())?;
    let planned = lines
        .query_map([iso(open)], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, u32>(1)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    for (start, count) in planned {
        held.entry(parse_day(&start)?).or_default().0 = count;
    }
    let before = open.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let mut days = conn
        .prepare_cached(
            "SELECT date / 86400, COUNT(*) FROM activity_metrics
             WHERE date < ?1 AND TRIM(sport_type) != '' GROUP BY date / 86400",
        )
        .map_err(|e| e.to_string())?;
    let done = days
        .query_map([before], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, u32>(1)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    for (day, count) in done {
        let Some(date) = chrono::DateTime::from_timestamp(day * 86_400, 0) else {
            continue;
        };
        held.entry(monday_of(date.date_naive())).or_default().1 += count;
    }
    Ok(held
        .into_iter()
        .rev()
        .filter(|(_, (planned, done))| planned + done > 0)
        .take(MAX_FILL_WEEKS)
        .map(|(start, (planned, done))| WeekPlanFillWeek {
            week: iso(start),
            planned,
            done,
        })
        .collect())
}

/// What filling `week` from `from_week` would add, each any day of its week:
/// that week's lines or its activities as `source` says, each moved to the
/// same weekday and none already on the list. With no source the lines are
/// taken when the week had any and the activities when it had none. Writes
/// nothing.
pub fn fill_preview(
    conn: &Connection,
    week: &str,
    from_week: &str,
    source: Option<WeekPlanSource>,
) -> Result<WeekPlanFill, String> {
    let target = monday_of(parse_day(week)?);
    let from = monday_of(parse_day(from_week)?);
    let shift = target - from;
    let source_lines = list_week(conn, &iso(from))?;
    let from_activities = match source {
        Some(source) => source == WeekPlanSource::Done,
        None => source_lines.is_empty(),
    };
    let offered: Vec<Checked> = if from_activities {
        activity_drafts(conn, from)?
            .into_iter()
            .map(|(_, line)| line)
            .collect()
    } else {
        // A copy takes what is done and the notes on a day: never a race, time
        // away, a target or the week's own note.
        source_lines
            .iter()
            .filter(|line| match line.kind {
                WeekPlanKind::Session => true,
                WeekPlanKind::Note => line.day.is_some(),
                WeekPlanKind::Race | WeekPlanKind::Away | WeekPlanKind::Target => false,
            })
            .map(|line| checked(&draft_of(line)))
            .collect::<Result<_, _>>()?
    };
    let mut listed: Vec<Checked> = list_week(conn, &iso(target))?
        .iter()
        .map(|line| checked(&draft_of(line)))
        .collect::<Result<_, _>>()?;
    let mut lines = Vec::new();
    for line in offered {
        let day = match &line.day {
            Some(day) => Some(iso(parse_day(day)? + shift)),
            None => None,
        };
        let end_day = match &line.end_day {
            Some(end) => Some(iso(parse_day(end)? + shift)),
            None => None,
        };
        // A copy is an entry of its own, never part of the repeat that made the original.
        let moved = Checked {
            week: iso(target),
            day,
            end_day,
            series_id: None,
            ..line
        };
        if listed.iter().any(|held| same_line(held, &moved)) {
            continue;
        }
        lines.push(draft_of_checked(&moved));
        listed.push(moved);
    }
    let weeks = fill_weeks(conn, week)?;
    Ok(WeekPlanFill {
        from_week: iso(from),
        from_end: iso(from + Duration::days(6)),
        from_activities,
        lines,
        weeks,
    })
}
