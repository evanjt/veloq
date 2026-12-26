//! The plan the Plan widgets draw: eight days from the athlete's today, each
//! with its first entries already worded. A widget picks its own days by the
//! device's date when it draws, so a file written on Thursday still answers on
//! Friday with no rewrite.

use chrono::{Datelike, Duration, NaiveDate};
use serde::Serialize;

use super::*;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::week_plan::{PlanEntryKind, PlanWeekEntry, plan_week};

/// Days the file holds, today first.
pub const PLAN_DAYS: i64 = 8;

/// Entries a day names. The rest are counted in `more`.
pub const PLAN_ENTRIES_PER_DAY: usize = 3;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanWidget {
    pub days: Vec<PlanWidgetDay>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanWidgetDay {
    /// The athlete's local day, `YYYY-MM-DD`.
    pub date: String,
    pub entries: Vec<PlanWidgetEntry>,
    /// Entries past the ones named.
    pub more: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanWidgetEntry {
    pub sport: String,
    pub name: String,
    /// The answering activity's time when one answered, else the start time.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time: Option<String>,
}

/// What a home screen may show: a race, a session or the athlete's own time
/// off. A note stays out, and so does a received illness or injury mark.
fn shown(entry: &PlanWeekEntry) -> bool {
    match entry.kind {
        PlanEntryKind::Race | PlanEntryKind::Session => true,
        PlanEntryKind::Away => entry.owner == FfiPlanOwner::Athlete,
        _ => false,
    }
}

fn entry_of(entry: &PlanWeekEntry) -> PlanWidgetEntry {
    let time = match entry.done_seconds {
        Some(done) if done > 0.0 => Some(format_duration(done)),
        _ => entry.starts_at.clone(),
    };
    PlanWidgetEntry {
        sport: entry.sport.clone(),
        name: entry.name.clone(),
        time,
    }
}

/// The plan from the athlete's today, `None` when the read fails or the plan
/// holds nothing in the window, so a file with no plan draws the empty state.
pub fn compose_plan(conn: &rusqlite::Connection, clock: Clock) -> Option<PlanWidget> {
    let today = chrono::DateTime::from_timestamp(clock.now_wall_seconds, 0)?.date_naive();
    let last = today + Duration::days(PLAN_DAYS - 1);
    let monday_of =
        |day: NaiveDate| day - Duration::days(i64::from(day.weekday().num_days_from_monday()));
    let iso = |day: NaiveDate| day.format("%Y-%m-%d").to_string();
    let mut weeks = vec![plan_week(conn, &iso(monday_of(today)), &iso(today)).ok()?];
    if monday_of(last) != monday_of(today) {
        weeks.push(plan_week(conn, &iso(monday_of(last)), &iso(today)).ok()?);
    }
    let days: Vec<PlanWidgetDay> = (0..PLAN_DAYS)
        .map(|offset| {
            let date = iso(today + Duration::days(offset));
            let held: Vec<&PlanWeekEntry> = weeks
                .iter()
                .flat_map(|week| week.days.iter())
                .filter(|day| day.day.as_deref() == Some(date.as_str()))
                .flat_map(|day| day.entries.iter())
                .filter(|entry| shown(entry))
                .collect();
            PlanWidgetDay {
                entries: held
                    .iter()
                    .take(PLAN_ENTRIES_PER_DAY)
                    .map(|entry| entry_of(entry))
                    .collect(),
                more: held.len().saturating_sub(PLAN_ENTRIES_PER_DAY) as u32,
                date,
            }
        })
        .collect();
    days.iter()
        .any(|day| !day.entries.is_empty())
        .then_some(PlanWidget { days })
}
