//! The plan entry an activity answers, for the activity's own page.

use super::plan_read::line_name;
use super::*;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::calendar_store::Offer;
use crate::persistence::plan_pairs::{self, PairedBy, SourcePairing};

/// Why an activity's pairing stays in Veloq while the exchange is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPlanStay {
    /// Its entry was never sent, as a past entry is not.
    EntryStays,
    /// The activity is not on intervals.icu.
    NotThere,
    /// The athlete unpaired it, which is never sent.
    Unpaired,
    /// Another pairing stands on intervals.icu, which Veloq does not replace.
    TheirsStands,
}

/// Why `activity_id`'s pairing stays in Veloq, read by the rules of the
/// exchange's pass. `None` while the exchange is off or nothing stays.
pub fn activity_plan_stay(conn: &Connection, activity_id: &str) -> Option<FfiPlanStay> {
    use crate::net::exchange::PairStay;
    let stay = crate::net::sync::plan_exchange::pair_stay(conn, activity_id)
        .unwrap_or_else(|e| {
            log::warn!("veloqrs: [plan] the stay of {activity_id} was not read: {e}");
            None
        })?;
    Some(match stay {
        PairStay::EntryStays => FfiPlanStay::EntryStays,
        PairStay::NotThere => FfiPlanStay::NotThere,
        PairStay::Unpaired => FfiPlanStay::Unpaired,
        PairStay::TheirsStands => FfiPlanStay::TheirsStands,
    })
}

/// The held entry an activity answers.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiActivityPlanEntry")]
pub struct ActivityPlanEntry {
    /// The line's id, or the received event's id as text.
    pub key: String,
    pub owner: FfiPlanOwner,
    pub name: String,
    /// `None` for an entry on any day of its week.
    /// Unit: iso_date.
    pub day: Option<String>,
    /// The Monday of the entry's week.
    /// Unit: iso_date.
    pub week: String,
    /// True when the source paired it and the athlete has not said otherwise.
    pub paired_by_source: bool,
    /// The entry's planned steps in order, empty when it holds none. The page lists them beside
    /// the activity's laps when the recording kept no step log, and never lines the two up.
    pub steps: Vec<WeekPlanStep>,
}

/// The planned steps of a received entry, read from the day it falls on.
fn received_steps(conn: &Connection, key: &str, first_day: &str) -> Vec<WeekPlanStep> {
    let Ok(day) = chrono::NaiveDate::parse_from_str(first_day, "%Y-%m-%d") else {
        return Vec::new();
    };
    let start = day.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let Ok(events) = crate::persistence::calendar::pooled::source_events_answered(
        conn,
        start,
        start + 86_399,
    ) else {
        return Vec::new();
    };
    events
        .into_iter()
        .find(|(event, _)| event.key == key)
        .map(|(event, _)| {
            event
                .lines
                .into_iter()
                .map(|line| WeekPlanStep {
                    rest: line.kind == crate::persistence::calendar::FfiPlanLineKind::Rest,
                    seconds: line.duration_seconds,
                    metres: line.distance_metres,
                    text: line.text,
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The entry `activity_id` answers: the athlete's word first, else the
/// source's pairing found by its `paired_ref`. An entry that is not held
/// answers `None` and its pair stays stored. No event body is parsed.
pub fn activity_plan_entry(
    conn: &Connection,
    activity_id: &str,
) -> Result<Option<ActivityPlanEntry>, String> {
    let ids = [activity_id.to_owned()];
    let rows = plan_pairs::rows_of(conn, &ids).map_err(|e| e.to_string())?;
    let mut source: Vec<SourcePairing> = Vec::new();
    if !rows.iter().any(|row| row.activity_id == activity_id) {
        let mut refs = vec![activity_id.to_owned()];
        refs.extend(crate::persistence::ride_sources::intervals_ref_of(
            conn,
            activity_id,
        ));
        let listed = serde_json::to_string(&refs).map_err(|e| e.to_string())?;
        let mut found = conn
            .prepare_cached(
                "SELECT event_id FROM calendar_event_bodies
                 WHERE paired_ref IN (SELECT value FROM json_each(?1))",
            )
            .map_err(|e| e.to_string())?;
        source = found
            .query_map([listed], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .map(|event| {
                event
                    .map(|event| SourcePairing {
                        event,
                        activity_id: activity_id.to_owned(),
                    })
                    .map_err(|e| e.to_string())
            })
            .collect::<Result<_, _>>()?;
    }
    let Some(answer) = plan_pairs::effective(&rows, &source).into_iter().next() else {
        return Ok(None);
    };
    let paired_by_source = answer.paired_by == PairedBy::Source;
    match answer.owner {
        FfiPlanOwner::Athlete => Ok(line_of(conn, &answer.entry)?.map(|line| ActivityPlanEntry {
            name: line_name(&line),
            day: line.day.clone(),
            week: line.week.clone(),
            key: answer.entry,
            owner: FfiPlanOwner::Athlete,
            paired_by_source,
            steps: line.steps,
        })),
        FfiPlanOwner::Source => {
            // An event Veloq sent for a held line is that line.
            let sent_for = crate::persistence::plan_links::line_of_event(conn, &answer.entry)
                .map_err(|e| e.to_string())?;
            if let Some(line) = sent_for {
                return Ok(line_of(conn, &line)?.map(|line| ActivityPlanEntry {
                    name: line_name(&line),
                    day: line.day.clone(),
                    week: line.week.clone(),
                    key: line.id.clone(),
                    owner: FfiPlanOwner::Athlete,
                    paired_by_source,
                    steps: line.steps,
                }));
            }
            let first: Option<String> = conn
                .query_row(
                    "SELECT first_day FROM calendar_event_bodies WHERE event_id = ?1",
                    [&answer.entry],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            let Some(first) = first else { return Ok(None) };
            let held = Offer::now(conn)
                .and_then(|offer| offer.columns(conn, &first, &first))
                .map_err(|e| e.to_string())?
                .into_iter()
                .find(|event| event.event_id == answer.entry);
            Ok(held.map(|event| ActivityPlanEntry {
                steps: received_steps(conn, &answer.entry, &event.first_day),
                week: week_of(&event.first_day).unwrap_or_default(),
                day: (!event.for_week).then(|| event.first_day.clone()),
                name: event.name.unwrap_or_default(),
                key: answer.entry,
                owner: FfiPlanOwner::Source,
                paired_by_source,
            }))
        }
    }
}
