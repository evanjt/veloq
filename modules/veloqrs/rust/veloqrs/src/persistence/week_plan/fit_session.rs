//! What a planned session asks of a place to do it, read from the plan itself so the places
//! offered for it cannot disagree with the entry the athlete sees.

use super::*;
use crate::persistence::calendar::{FfiPlanLineKind, FfiPlanOwner};
use crate::persistence::calendar_store::Offer;

/// A session or race of the plan, as the places that suit it are chosen by.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct FitSession {
    /// Empty when the entry names no sport.
    pub(crate) sport: String,
    /// The planned distance, as the Plan screen shows it.
    /// Unit: metre.
    pub(crate) planned_metres: Option<f64>,
    /// The planned time, as the Plan screen shows it.
    /// Unit: second.
    pub(crate) planned_seconds: Option<f64>,
    /// The longest work part set by distance.
    /// Unit: metre.
    pub(crate) work_metres: Option<f64>,
    /// The longest work part set by time.
    /// Unit: second.
    pub(crate) work_seconds: Option<f64>,
}

/// The session or race `owner` holds under `key`. `None` for an entry that is not held, or is
/// neither a session nor a race.
pub(crate) fn fit_session(conn: &Connection, owner: FfiPlanOwner, key: &str) -> Option<FitSession> {
    match owner {
        FfiPlanOwner::Athlete => athlete_session(conn, key),
        FfiPlanOwner::Source => {
            // An event Veloq sent for a held line is that line.
            match crate::persistence::plan_links::line_of_event(conn, key) {
                Ok(Some(line)) => athlete_session(conn, &line),
                Ok(None) => source_session(conn, key),
                Err(e) => {
                    log::warn!("veloqrs: [plan] the line sent as {key} was not read: {e}");
                    None
                }
            }
        }
    }
}

fn athlete_session(conn: &Connection, id: &str) -> Option<FitSession> {
    let line = line_of(conn, id).ok()??;
    if !matches!(line.kind, WeekPlanKind::Session | WeekPlanKind::Race) {
        return None;
    }
    let (work_metres, work_seconds) = longest_work(&line.lines);
    Some(FitSession {
        planned_metres: line.planned_metres,
        planned_seconds: planned_seconds_of(&line),
        work_metres,
        work_seconds,
        sport: line.sport,
    })
}

fn source_session(conn: &Connection, key: &str) -> Option<FitSession> {
    let event = Offer::now(conn)
        .and_then(|offer| offer.columns_of_ids(conn, &[key.to_owned()]))
        .ok()?
        .into_iter()
        .find(|event| event.event_id == key)?;
    if !matches!(
        super::plan_read::received_kind(&event),
        PlanEntryKind::Session | PlanEntryKind::Race
    ) {
        return None;
    }
    let day = parse_day(&event.first_day).ok()?;
    let start = day.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let lines =
        crate::persistence::calendar::pooled::source_events_answered(conn, start, start + 86_399)
            .ok()
            .and_then(|events| events.into_iter().find(|(held, _)| held.key == key))
            .map(|(held, _)| held.lines)
            .unwrap_or_default();
    let (work_metres, work_seconds) = longest_work(&lines);
    Some(FitSession {
        sport: event.sport.unwrap_or_default(),
        planned_metres: event.planned_metres,
        planned_seconds: event.planned_seconds.map(|s| s as f64),
        work_metres,
        work_seconds,
    })
}

/// The longest work part set by distance and the longest set by time. A part with a prescribed
/// distance is measured by it, since any time beside it is an estimate.
fn longest_work(lines: &[FfiPlanLine]) -> (Option<f64>, Option<f64>) {
    let mut metres: Option<f64> = None;
    let mut seconds: Option<f64> = None;
    for line in lines.iter().filter(|l| l.kind == FfiPlanLineKind::Work) {
        match (line.distance_metres, line.duration_seconds) {
            (Some(m), _) if m > 0.0 => metres = Some(metres.map_or(m, |held| held.max(m))),
            (None, Some(s)) if s > 0.0 => seconds = Some(seconds.map_or(s, |held| held.max(s))),
            _ => {}
        }
    }
    (metres, seconds)
}
