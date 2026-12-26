//! One race as its sheet draws it: the Plan screen's own entry, with the days
//! to go from the athlete's today, its goal, and the time it took from the
//! activities that answered it. Nothing is stored.

use super::*;
use crate::persistence::calendar::FfiPlanOwner;

/// One leg of a race: an activity that answered it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanRaceLeg")]
pub struct PlanRaceLeg {
    /// The id the library keys the activity by.
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// Start to finish on the clock, stops included. `None` when the activity
    /// holds none.
    /// Unit: second.
    pub elapsed_seconds: Option<f64>,
    /// Unit: metre.
    pub distance: f64,
}

/// A race as its sheet draws it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanRace")]
pub struct PlanRace {
    /// The entry as the Plan screen's week reads it.
    pub entry: PlanWeekEntry,
    /// The Monday of the race's week.
    /// Unit: iso_date.
    pub week: String,
    /// The race's first day, `None` for one on any day of its week.
    /// Unit: iso_date.
    pub day: Option<String>,
    /// The days from the athlete's today to race day, 0 on the day. `None`
    /// once it has passed, and for a race on no day.
    /// Unit: count.
    pub days_to_go: Option<u32>,
    /// The source's event number, the only id ever sent to a source. `None`
    /// for the athlete's own race.
    /// Unit: identifier.
    pub event_id: Option<f64>,
    /// The goal the athlete set. A received race carries none.
    /// Unit: second.
    pub goal_seconds: Option<f64>,
    /// The athlete's note, empty for none.
    pub note: String,
    /// The activities that answered it, in the order they started.
    pub legs: Vec<PlanRaceLeg>,
    /// The legs' clock times summed. `None` with no leg, or when a leg holds
    /// no clock time.
    /// Unit: second.
    pub finish_seconds: Option<f64>,
}

/// The race `key` of `owner` in the week holding `week`, read against the
/// athlete's `today`. `None` when the week holds no race of that key.
pub fn plan_race(
    conn: &Connection,
    owner: FfiPlanOwner,
    key: &str,
    week: &str,
    today: &str,
) -> Result<Option<PlanRace>, String> {
    let read = plan_week(conn, week, today)?;
    let today = parse_day(today)?;
    let Some(entry) = read
        .days
        .iter()
        .flat_map(|day| day.entries.iter())
        .find(|entry| {
            entry.owner == owner && entry.key == key && entry.kind == PlanEntryKind::Race
        })
        .cloned()
    else {
        return Ok(None);
    };
    let days_to_go = entry
        .first_day
        .as_deref()
        .and_then(|day| parse_day(day).ok())
        .and_then(|day| u32::try_from((day - today).num_days()).ok());
    let legs = race_legs(conn, &entry.activities).map_err(|e| e.to_string())?;
    let finish_seconds = if legs.is_empty() {
        None
    } else {
        legs.iter().map(|leg| leg.elapsed_seconds).sum::<Option<f64>>()
    };
    let (goal_seconds, note) = match &entry.line {
        Some(line) => (line.goal_seconds, line.note.clone()),
        None => (None, String::new()),
    };
    let event_id = match owner {
        FfiPlanOwner::Source => entry.key.parse::<f64>().ok(),
        FfiPlanOwner::Athlete => None,
    };
    Ok(Some(PlanRace {
        week: read.week,
        day: entry.first_day.clone(),
        days_to_go,
        event_id,
        goal_seconds,
        note,
        legs,
        finish_seconds,
        entry,
    }))
}

/// Each answering activity with its clock time, which the week's read does
/// not carry.
fn race_legs(
    conn: &Connection,
    activities: &[PlanWeekActivity],
) -> rusqlite::Result<Vec<PlanRaceLeg>> {
    let mut stmt =
        conn.prepare_cached("SELECT elapsed_time FROM activity_metrics WHERE activity_id = ?1")?;
    let mut legs = Vec::with_capacity(activities.len());
    for activity in activities {
        let elapsed: Option<i64> = stmt
            .query_row([&activity.id], |row| row.get(0))
            .optional()?;
        legs.push(PlanRaceLeg {
            id: activity.id.clone(),
            name: activity.name.clone(),
            sport_type: activity.sport_type.clone(),
            elapsed_seconds: elapsed.filter(|s| *s > 0).map(|s| s as f64),
            distance: activity.distance,
        });
    }
    Ok(legs)
}
