//! Repeating a session: ordinary entries that share a `series_id`, each with a
//! workout row of its own. An edit, move or remove may reach the later ones of
//! the series, which is the same list the sheet counts before it asks.

use super::*;

/// The most weeks one repeat covers.
pub const MAX_REPEAT_WEEKS: u32 = 52;

/// What a repeat would write, counted before it is made. Nothing is written.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanRepeatPreview")]
pub struct WeekPlanRepeatPreview {
    /// Entries the repeat adds.
    /// Unit: count.
    pub entries: u32,
    /// The day of the last entry, `None` for entries on no day.
    /// Unit: iso_date.
    pub last_day: Option<String>,
    /// The Monday of the last entry's week.
    /// Unit: iso_date.
    pub last_week: Option<String>,
}

struct Occurrence {
    week: String,
    day: Option<String>,
    end_day: Option<String>,
}

/// The entries a repeat makes, the first one included, each on its own week
/// and day. A span keeps its length. Days before the first day are left out.
fn occurrences(
    draft: &WeekPlanDraft,
    every: u32,
    days: &[u32],
    weeks: u32,
) -> Result<Vec<Occurrence>, String> {
    if !(1..=2).contains(&every) {
        return Err("a repeat is every week or every second week".into());
    }
    if !(1..=MAX_REPEAT_WEEKS).contains(&weeks) {
        return Err(format!("a repeat covers 1 to {MAX_REPEAT_WEEKS} weeks"));
    }
    if days.iter().any(|d| *d > 6) {
        return Err("a repeat day is Monday to Sunday".into());
    }
    let first_week = monday_of(parse_day(&draft.week)?);
    let step = 7 * i64::from(every);
    let Some(first_day) = draft.day.as_deref().map(parse_day).transpose()? else {
        if !days.is_empty() {
            return Err("an entry on no day repeats by week, on no day".into());
        }
        return Ok((0..i64::from(weeks))
            .map(|k| Occurrence {
                week: iso(first_week + Duration::days(step * k)),
                day: None,
                end_day: None,
            })
            .collect());
    };
    let span = match draft.end_day.as_deref() {
        Some(end) => Some(parse_day(end)? - first_day),
        None => None,
    };
    let mut weekdays: Vec<i64> = days.iter().map(|d| i64::from(*d)).collect();
    weekdays.push(i64::from(first_day.weekday().num_days_from_monday()));
    weekdays.sort_unstable();
    weekdays.dedup();
    let mut out = Vec::new();
    for k in 0..i64::from(weeks) {
        let monday = first_week + Duration::days(step * k);
        for weekday in &weekdays {
            let date = monday + Duration::days(*weekday);
            if date < first_day {
                continue;
            }
            out.push(Occurrence {
                week: iso(monday),
                day: Some(iso(date)),
                end_day: span.map(|s| iso(date + s)),
            });
        }
    }
    Ok(out)
}

/// The draft a repeat copies, and the entry that becomes its first when one exists.
fn base(
    conn: &Connection,
    id: Option<&str>,
    draft: &WeekPlanDraft,
) -> Result<(WeekPlanDraft, Option<WeekPlanLine>), String> {
    let (mut base, held_line) = match id {
        Some(id) => {
            let line = held(conn, id)?;
            if line.series_id.is_some() {
                return Err("that entry already repeats".into());
            }
            (draft_of(&line), Some(line))
        }
        None => (draft.clone(), None),
    };
    if base.kind.unwrap_or_default() != WeekPlanKind::Session {
        return Err("only a session repeats".into());
    }
    base.copied_from_activity_id = None;
    base.series_id = None;
    Ok((base, held_line))
}

/// The entries a repeat adds, as drafts of their own, with the entry it adopts.
fn planned(
    conn: &Connection,
    id: Option<&str>,
    draft: &WeekPlanDraft,
    every: u32,
    days: &[u32],
    weeks: u32,
) -> Result<(Vec<WeekPlanDraft>, Option<WeekPlanLine>), String> {
    let (base, adopted) = base(conn, id, draft)?;
    let mut drafts = Vec::new();
    for (k, place) in occurrences(&base, every, days, weeks)?.into_iter().enumerate() {
        // The adopted entry is the first of the series, so it is not written twice.
        if adopted.is_some() && k == 0 {
            continue;
        }
        let mut next = base.clone();
        next.week = place.week;
        next.day = place.day;
        next.end_day = place.end_day;
        checked(&next)?;
        drafts.push(next);
    }
    let mut net: BTreeMap<&str, usize> = BTreeMap::new();
    for next in &drafts {
        *net.entry(next.week.as_str()).or_default() += 1;
    }
    for (week, added) in net {
        if count_in(conn, week)? + added > MAX_LINES_PER_WEEK {
            return Err(format!(
                "The week of {week} is full ({MAX_LINES_PER_WEEK} entries), so nothing changed"
            ));
        }
    }
    Ok((drafts, adopted))
}

/// What the repeat `command` would write. Writes nothing.
pub fn repeat_preview(
    conn: &Connection,
    command: &WeekPlanCommand,
) -> Result<WeekPlanRepeatPreview, WeekPlanRefusal> {
    let WeekPlanCommand::Repeat {
        id,
        draft,
        every,
        days,
        weeks,
    } = command
    else {
        return Err("not a repeat".into());
    };
    let (drafts, adopted) = planned(conn, id.as_deref(), draft, *every, days, *weeks)?;
    let last = drafts.last();
    Ok(WeekPlanRepeatPreview {
        entries: (drafts.len() + usize::from(adopted.is_some())) as u32,
        last_day: last
            .and_then(|d| d.day.clone())
            .or_else(|| adopted.as_ref().and_then(|l| l.day.clone())),
        last_week: last
            .map(|d| d.week.clone())
            .or_else(|| adopted.map(|l| l.week)),
    })
}

/// Make the repeat: each entry in one transaction, and the adopted one marked.
pub(super) fn repeat(
    conn: &Connection,
    command: &WeekPlanCommand,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let WeekPlanCommand::Repeat {
        id,
        draft,
        every,
        days,
        weeks,
    } = command
    else {
        return Err("not a repeat".into());
    };
    let (drafts, adopted) = planned(conn, id.as_deref(), draft, *every, days, *weeks)?;
    let series = format!("series-{}", super::super::mint_local_activity_id());
    let mut change = WeekPlanChange::default();
    if let Some(line) = adopted {
        conn.execute(
            "UPDATE week_plan_lines SET series_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![series, now, line.id],
        )
        .map_err(|e| e.to_string())?;
        change.after.push(held(conn, &line.id)?);
        change.before.push(line);
    }
    for mut next in drafts {
        next.series_id = Some(series.clone());
        change.after.push(add_line(conn, &next, now)?);
    }
    Ok(change)
}

/// The entry and the later ones of its series a change reaches: the same
/// series, on or after its day, not before `today`, and with no activity.
/// An entry on no day counts by its week. An entry with no series is alone.
pub fn series_later(
    conn: &Connection,
    id: &str,
    today: &str,
) -> Result<Vec<WeekPlanLine>, String> {
    parse_day(today)?;
    let first = held(conn, id)?;
    let Some(series) = first.series_id.clone() else {
        return Ok(vec![first]);
    };
    let from = first.day.clone().unwrap_or_else(|| first.week.clone());
    let others = query(
        conn,
        "WHERE l.series_id = ?1 AND l.id != ?2
         ORDER BY l.week_start, l.day, l.position, l.id",
        params![series, id],
    )
    .map_err(|e| e.to_string())?;
    let mut out = vec![first];
    for line in others {
        let key = line.day.clone().unwrap_or_else(|| line.week.clone());
        let last = match line.day.as_deref() {
            Some(day) => day.to_owned(),
            None => iso(parse_day(&line.week)? + Duration::days(6)),
        };
        if key.as_str() >= from.as_str() && last.as_str() >= today && line.activity_ids.is_empty()
        {
            out.push(line);
        }
    }
    Ok(out)
}

/// How many entries "this and later ones" reaches, the entry itself included.
pub fn series_reach(conn: &Connection, id: &str, today: &str) -> Result<u32, String> {
    Ok(series_later(conn, id, today)?.len() as u32)
}

/// The draft that carries onto `line` only what the edit of its sibling changed.
fn carried(
    before: &WeekPlanLine,
    after: &WeekPlanLine,
    line: &WeekPlanLine,
) -> (WeekPlanDraft, Vec<WeekPlanField>) {
    let mut draft = draft_of(line);
    let mut clear = Vec::new();
    if before.sport != after.sport {
        draft.sport.clone_from(&after.sport);
    }
    if before.text != after.text {
        draft.text.clone_from(&after.text);
    }
    if before.text != after.text || before.sport != after.sport || before.follow != after.follow {
        draft.follow = Some(after.follow);
    }
    if before.note != after.note {
        draft.note = Some(after.note.clone());
    }
    if before.only_in_veloq != after.only_in_veloq {
        draft.only_in_veloq = Some(after.only_in_veloq);
    }
    macro_rules! optional {
        ($field:ident, $named:expr) => {
            if before.$field != after.$field {
                match &after.$field {
                    Some(value) => draft.$field = Some(value.clone()),
                    None => clear.push($named),
                }
            }
        };
    }
    optional!(starts_at, WeekPlanField::StartsAt);
    optional!(planned_seconds, WeekPlanField::PlannedSeconds);
    optional!(planned_metres, WeekPlanField::PlannedMetres);
    optional!(workout_id, WeekPlanField::WorkoutId);
    (draft, clear)
}

/// Edit the entry, then carry what changed onto the later ones of its series.
pub(super) fn edit_later(
    conn: &Connection,
    id: &str,
    draft: &WeekPlanDraft,
    clear: &[WeekPlanField],
    today: &str,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let reached = series_later(conn, id, today)?;
    let mut change = edit_line(conn, id, draft, clear, now)?;
    let (before, after) = (change.before[0].clone(), change.after[0].clone());
    for line in reached.iter().skip(1) {
        let (next, cleared) = carried(&before, &after, line);
        fold(&mut change, edit_line(conn, &line.id, &next, &cleared, now)?);
    }
    Ok(change)
}

/// Give the entry and the later ones of its series a workout of steps each.
pub(super) fn steps_later(
    conn: &Connection,
    id: &str,
    body: &str,
    today: &str,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let mut change = WeekPlanChange::default();
    for line in series_later(conn, id, today)? {
        fold(&mut change, set_steps(conn, &line.id, body, now)?);
    }
    Ok(change)
}

/// Take the entry and the later ones of its series off the list.
pub(super) fn remove_later(
    conn: &Connection,
    id: &str,
    today: &str,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let mut change = WeekPlanChange::default();
    for line in series_later(conn, id, today)? {
        fold(&mut change, remove_line(conn, &line.id, now)?);
    }
    Ok(change)
}
