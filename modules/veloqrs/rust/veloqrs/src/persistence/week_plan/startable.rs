//! What the Record screen offers with Start: one read for both plans.
//!
//! It is the Plan screen's own week, so the order and the answer to "which
//! activity answered it" are the Plan's, and the Record list cannot disagree
//! with it. Nothing is stored.

use super::*;
use crate::persistence::calendar::{FfiPlanOwner, pooled};

/// Which group of the list an entry is in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStartableGroup")]
pub enum StartableGroup {
    /// A session or race on today.
    Today,
    /// An entry of this week on no day.
    AnyDay,
}

/// One entry Start can begin, the same cells for every owner.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStartableEntry")]
pub struct StartableEntry {
    pub group: StartableGroup,
    pub owner: FfiPlanOwner,
    /// The source's event id as text, or the line's id.
    pub key: String,
    /// The source's event number, the only id ever sent to a source. `None`
    /// for the athlete's own entry, and for a received one changed in Veloq
    /// only, whose recording answers the copy and not the source's event.
    /// Unit: identifier.
    pub event_id: Option<f64>,
    pub name: String,
    /// Empty when the entry names no sport.
    pub sport: String,
    /// The planned time: typed, or the sum of timed steps, else blank.
    /// Unit: second.
    pub planned_seconds: Option<f64>,
    /// The step bar of the steps a recording follows, empty with none.
    pub bar: Vec<FfiStepBlock>,
}

/// The entries of the week holding `today` that Start can begin: the week's
/// sessions and races on no day, and today's, less those an activity answered.
/// Today's come first, each group in the Plan screen's order.
pub fn startable_entries(conn: &Connection, today: &str) -> Result<Vec<StartableEntry>, String> {
    let day = parse_day(today)?;
    let week = plan_week(conn, today, today)?;
    let bars = received_bars(conn, day)?;
    let mut today_group = Vec::new();
    let mut any_day = Vec::new();
    for slot in &week.days {
        let group = match slot.day.as_deref() {
            None => StartableGroup::AnyDay,
            Some(d) if d == week.today => StartableGroup::Today,
            Some(_) => continue,
        };
        for entry in &slot.entries {
            if !matches!(entry.kind, PlanEntryKind::Session | PlanEntryKind::Race)
                || !entry.activities.is_empty()
            {
                continue;
            }
            let (event_id, bar, seconds) = match (&entry.owner, &entry.line) {
                (FfiPlanOwner::Athlete, Some(line)) => {
                    (None, line.bar.clone(), planned_seconds_of(line))
                }
                _ => {
                    let event_id = entry
                        .changed_here
                        .is_none()
                        .then(|| entry.key.parse::<f64>().ok())
                        .flatten();
                    let bar = bars.get(&entry.key).cloned().unwrap_or_default();
                    (event_id, bar, entry.planned_seconds)
                }
            };
            let built = StartableEntry {
                group,
                owner: entry.owner,
                key: entry.key.clone(),
                event_id,
                name: entry.name.clone(),
                sport: entry.sport.clone(),
                planned_seconds: seconds,
                bar,
            };
            match group {
                StartableGroup::Today => today_group.push(built),
                StartableGroup::AnyDay => any_day.push(built),
            }
        }
    }
    today_group.extend(any_day);
    Ok(today_group)
}

/// The step bars of the source's events on `day`, by event key.
fn received_bars(
    conn: &Connection,
    day: NaiveDate,
) -> Result<std::collections::HashMap<String, Vec<FfiStepBlock>>, String> {
    let start = day.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let events =
        pooled::source_events_answered(conn, start, start + 86_399).map_err(|e| e.to_string())?;
    Ok(events
        .into_iter()
        .map(|(event, _)| (event.key, event.bar))
        .collect())
}
