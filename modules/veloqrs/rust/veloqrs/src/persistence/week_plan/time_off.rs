//! Time off: one `away` entry, and what happens to the plan inside its days.
//!
//! The entry is written by [`add_line`] like any other, so its kind rules and
//! the last day checks hold. What the athlete chose for the entries inside it
//! is part of the same write, so one Undo puts both back.

use chrono::Duration;
use rusqlite::Connection;

use super::{
    WeekPlanChange, WeekPlanCommand, WeekPlanDraft, WeekPlanKind, WeekPlanLine, WeekPlanRefusal,
    add_line, dated_between, fold, parse_day, relocate, remove_line, week_of,
};

/// What becomes of the athlete's open entries inside the days away.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiTimeOffInside")]
pub enum TimeOffInside {
    /// Change none of them.
    Leave,
    /// Shift them together by whole days so the first lands on the day after
    /// the last day away.
    MoveAfter,
    /// Take them off the plan.
    Remove,
}

/// What lies inside a span of days, as the sheet counts it. Nothing is written.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiTimeOffReach")]
pub struct TimeOffReach {
    /// The athlete's sessions and notes inside the days that no activity
    /// answered: the ones Move after and Remove act on.
    pub open: Vec<WeekPlanLine>,
    /// Entries inside the days that an activity answered, which stay.
    /// Unit: count.
    pub answered: u32,
    /// The races inside the days, which never move and are never removed.
    pub races: Vec<WeekPlanLine>,
}

/// The entries of the athlete's plan on `first` to `last`, both inclusive,
/// sorted into what a choice may act on and what it never touches. An open
/// span, with no last day, reaches nothing: it offers only Leave.
pub fn time_off_reach(
    conn: &Connection,
    first: &str,
    last: Option<&str>,
) -> Result<TimeOffReach, String> {
    let mut reach = TimeOffReach::default();
    let Some(last) = last else {
        return Ok(reach);
    };
    parse_day(first)?;
    parse_day(last)?;
    for line in dated_between(conn, first, last).map_err(|e| e.to_string())? {
        match line.kind {
            WeekPlanKind::Race => reach.races.push(line),
            WeekPlanKind::Session | WeekPlanKind::Note if !line.activity_ids.is_empty() => {
                reach.answered += 1;
            }
            WeekPlanKind::Session | WeekPlanKind::Note => reach.open.push(line),
            WeekPlanKind::Away | WeekPlanKind::Target => {}
        }
    }
    Ok(reach)
}

/// Write the time off and apply `inside` to the open entries it covers.
pub(super) fn time_off(
    conn: &Connection,
    draft: &WeekPlanDraft,
    inside: TimeOffInside,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let Some(first) = draft.day.clone() else {
        return Err("time away needs a first day".into());
    };
    let last = draft.end_day.clone();
    if inside != TimeOffInside::Leave && last.is_none() {
        return Err("time away still going can only leave the entries inside it".into());
    }
    let reach = time_off_reach(conn, &first, last.as_deref())?;
    let mut change = WeekPlanChange::default();
    let mut draft = draft.clone();
    draft.kind = Some(WeekPlanKind::Away);
    draft.week = week_of(&first)?;
    change.after.push(add_line(conn, &draft, now)?);
    match inside {
        TimeOffInside::Leave => {}
        TimeOffInside::Remove => {
            for line in &reach.open {
                fold(&mut change, remove_line(conn, &line.id, now)?);
            }
        }
        TimeOffInside::MoveAfter => {
            // `reach` is by day, so the first open entry holds the earliest day.
            let earliest = reach
                .open
                .iter()
                .filter_map(|line| line.day.as_deref())
                .next();
            if let (Some(earliest), Some(last)) = (earliest, last.as_deref()) {
                let target = parse_day(last)? + Duration::days(1);
                let days = i32::try_from((target - parse_day(earliest)?).num_days())
                    .map_err(|e| e.to_string())?;
                for line in &reach.open {
                    let shift = WeekPlanCommand::Move {
                        id: line.id.clone(),
                        days,
                        with_later: false,
                    };
                    fold(&mut change, relocate(conn, &shift, now)?);
                }
            }
        }
    }
    Ok(change)
}
