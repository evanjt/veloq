//! The past sessions and races no activity answers, for the page that assigns
//! them in one go, and the write that assigns what the athlete ticked.
//!
//! The suggestion is made here and nowhere else: it is on no other read, in no
//! total, and is never stored. One read of the weeks asked for serves the whole
//! page, so the statements do not grow with the library.

use std::collections::{HashMap, HashSet};

use super::plan_read::{PlanWeek, PlanWeekActivity, PlanWeekEntry, build_weeks, first_held_week};
use super::*;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::plan_pairs::{self, FfiPairOrigin, PlanPair};

/// The most weeks one read answers.
pub const OPEN_PAST_WEEKS_MAX: u32 = 12;

/// A past entry nothing answers, and what the athlete may do about it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiOpenPastEntry")]
pub struct OpenPastEntry {
    pub entry: PlanWeekEntry,
    /// The Monday of the entry's week.
    /// Unit: iso_date.
    pub week: String,
    /// The activity to tick, `None` when the athlete has to choose or the entry
    /// is on any day of its week.
    pub suggestion: Option<PairCandidate>,
    /// How many activities the picker would offer: the free ones of the entry's
    /// sport family on its day, or in its week for an entry on any day.
    pub choices: u32,
}

/// A run of past weeks of open entries.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiOpenPastEntries")]
pub struct OpenPastEntries {
    /// Newest first.
    pub entries: Vec<OpenPastEntry>,
    /// The Monday of the oldest week read, which the next read ends before.
    /// Unit: iso_date.
    pub oldest_week: String,
    /// The Monday of the first week the plan holds, `None` when it holds none.
    /// Unit: iso_date.
    pub first_week: Option<String>,
    /// Whether weeks older than those read are held.
    pub more: bool,
}

fn open(entry: &PlanWeekEntry) -> bool {
    matches!(entry.kind, PlanEntryKind::Race | PlanEntryKind::Session) && entry.activities.is_empty()
}

fn family_of(sport: &str) -> Option<String> {
    (!sport.is_empty()).then(|| crate::sport::sport_family_key(sport))
}

fn fits(family: &Option<String>, activity: &PlanWeekActivity) -> bool {
    family
        .as_ref()
        .is_none_or(|f| *f == crate::sport::sport_family_key(&activity.sport_type))
}

/// The local start of each activity, as UTC seconds, in one read.
fn starts_of(conn: &Connection, ids: &[String]) -> Result<HashMap<String, i64>, String> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let listed = serde_json::to_string(ids).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare_cached(
            "SELECT activity_id, date FROM activity_metrics
             WHERE activity_id IN (SELECT value FROM json_each(?1))",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([listed], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<_>>().map_err(|e| e.to_string())
}

/// The open sessions and races of the `weeks` weeks that end with the one
/// holding the day before `before`, newest first, in the days before `before`
/// and `today`. An entry with no activity near it is left out. Writes nothing.
pub fn open_past_entries(
    conn: &Connection,
    before: &str,
    weeks: u32,
    today: &str,
) -> Result<OpenPastEntries, String> {
    let today_day = parse_day(today)?;
    let cut = parse_day(before)?.min(today_day);
    let weeks = weeks.clamp(1, OPEN_PAST_WEEKS_MAX);
    let last_monday = monday_of(cut - Duration::days(1));
    let first = last_monday - Duration::days(7 * (i64::from(weeks) - 1));
    let cut_iso = iso(cut);
    let built = build_weeks(conn, first, weeks, today_day).map_err(|e| e.to_string())?;

    // The activities on no entry, by the day they started, and the ones the
    // athlete said were in no plan, who are offered but never suggested.
    let mut free: HashMap<String, Vec<&PlanWeekActivity>> = HashMap::new();
    for week in &built {
        for day in &week.days {
            for activity in &day.other_activities {
                free.entry(activity.day.clone()).or_default().push(activity);
            }
        }
    }
    let ids: Vec<String> = free.values().flatten().map(|a| a.id.clone()).collect();
    let in_no_plan: HashSet<String> = plan_pairs::rows_of(conn, &ids)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|row| row.owner.is_none())
        .map(|row| row.activity_id)
        .collect();

    // Every open entry once, a span on the day it starts.
    let mut seen: HashSet<(bool, String)> = HashSet::new();
    let mut found: Vec<(&PlanWeek, &PlanWeekEntry)> = Vec::new();
    for week in &built {
        for entry in week.days.iter().flat_map(|day| &day.entries) {
            let past = match &entry.first_day {
                Some(day) => day.as_str() < cut_iso.as_str(),
                None => week.last_day.as_str() < cut_iso.as_str(),
            };
            if open(entry) && past && seen.insert((entry.owner == FfiPlanOwner::Source, entry.key.clone())) {
                found.push((week, entry));
            }
        }
    }
    let mut crowd: HashMap<(String, Option<String>), u32> = HashMap::new();
    for (_, entry) in &found {
        if let Some(day) = &entry.first_day {
            *crowd.entry((day.clone(), family_of(&entry.sport))).or_default() += 1;
        }
    }

    let mut rows: Vec<(String, OpenPastEntry, Option<&PlanWeekActivity>)> = Vec::new();
    for (week, entry) in found {
        let family = family_of(&entry.sport);
        let near: Vec<&PlanWeekActivity> = match &entry.first_day {
            Some(day) => free
                .get(day)
                .into_iter()
                .flatten()
                .copied()
                .filter(|a| fits(&family, a))
                .collect(),
            None => {
                let (first_day, last_day) = (week.week.as_str(), week.last_day.as_str());
                free.iter()
                    .filter(|(day, _)| (first_day..=last_day).contains(&day.as_str()))
                    .flat_map(|(_, list)| list.iter().copied())
                    .filter(|a| fits(&family, a))
                    .collect()
            }
        };
        if near.is_empty() {
            continue;
        }
        let alone = entry
            .first_day
            .as_ref()
            .is_some_and(|day| crowd.get(&(day.clone(), family.clone())) == Some(&1));
        let suggested = match near.as_slice() {
            [only] if alone && !in_no_plan.contains(&only.id) => Some(*only),
            _ => None,
        };
        let day = entry.first_day.clone().unwrap_or_else(|| week.last_day.clone());
        rows.push((
            day,
            OpenPastEntry {
                entry: entry.clone(),
                week: week.week.clone(),
                suggestion: None,
                choices: near.len() as u32,
            },
            suggested,
        ));
    }
    rows.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.entry.key.cmp(&b.1.entry.key))
    });

    let suggested: Vec<String> = rows
        .iter()
        .filter_map(|(_, _, s)| s.map(|a| a.id.clone()))
        .collect();
    let starts = starts_of(conn, &suggested)?;
    let entries = rows
        .into_iter()
        .map(|(_, mut row, suggestion)| {
            row.suggestion = suggestion.map(|a| PairCandidate {
                id: a.id.clone(),
                name: a.name.clone(),
                sport_type: a.sport_type.clone(),
                day: a.day.clone(),
                starts_at: starts
                    .get(&a.id)
                    .and_then(|at| chrono::DateTime::from_timestamp(*at, 0))
                    .map(|t| t.format("%H:%M").to_string())
                    .unwrap_or_default(),
                moving_time: a.moving_time,
                distance: a.distance,
                on: None,
            });
            row
        })
        .collect();

    let first_week = first_held_week(conn, today).map_err(|e| e.to_string())?;
    let more = first_week
        .as_deref()
        .is_some_and(|held| held < iso(first).as_str());
    Ok(OpenPastEntries {
        entries,
        oldest_week: iso(first),
        first_week,
        more,
    })
}

/// Say each pair's activity answered its entry, as the athlete's own word, once
/// the weeks read now still show the activity on no entry and the entry open.
/// Anything answered meanwhile writes nothing and is named in the refusal:
/// `activity answered: ID`, `entry answered: KEY` or `entry gone: KEY`.
pub(super) fn assign_open(
    conn: &Connection,
    pairs: &[PlanPair],
    today: &str,
    now: i64,
) -> Result<WeekPlanChange, String> {
    let today_day = parse_day(today)?;
    let mut weeks: HashMap<NaiveDate, Vec<PlanWeek>> = HashMap::new();
    let mut written = Vec::with_capacity(pairs.len());
    let mut taken: HashSet<String> = HashSet::new();
    for pair in pairs {
        let (Some(owner), Some(entry)) = (pair.owner, pair.entry.as_deref()) else {
            return Err("a pair names whose entry it is and which".into());
        };
        let activity = activity_key(&pair.activity_id)?.to_owned();
        if !taken.insert(activity.clone()) {
            return Err(format!("activity answered: {activity}"));
        }
        let at: i64 = conn
            .query_row(
                "SELECT date FROM activity_metrics WHERE activity_id = ?1",
                [&activity],
                |row| row.get(0),
            )
            .map_err(|_| format!("activity answered: {activity}"))?;
        let started = chrono::DateTime::from_timestamp(at, 0)
            .ok_or_else(|| format!("activity answered: {activity}"))?
            .date_naive();
        let entry_day = match owner {
            FfiPlanOwner::Athlete => line_of(conn, entry)?.map(|line| line.week),
            FfiPlanOwner::Source => conn
                .query_row(
                    "SELECT first_day FROM calendar_event_bodies WHERE event_id = ?1",
                    [entry],
                    |row| row.get::<_, Option<String>>(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .flatten(),
        };
        let Some(entry_day) = entry_day.and_then(|day| parse_day(&day).ok()) else {
            return Err(format!("entry gone: {entry}"));
        };
        let (activity_week, entry_week) = (monday_of(started), monday_of(entry_day));
        for monday in [activity_week, entry_week] {
            if !weeks.contains_key(&monday) {
                let built = build_weeks(conn, monday, 1, today_day).map_err(|e| e.to_string())?;
                weeks.insert(monday, built);
            }
        }
        let free = weeks[&activity_week]
            .iter()
            .flat_map(|week| &week.days)
            .any(|day| day.other_activities.iter().any(|a| a.id == activity));
        if !free {
            return Err(format!("activity answered: {activity}"));
        }
        let held = weeks[&entry_week]
            .iter()
            .flat_map(|week| &week.days)
            .flat_map(|day| &day.entries)
            .find(|e| e.owner == owner && e.key == entry);
        match held {
            None => return Err(format!("entry gone: {entry}")),
            Some(e) if !e.activities.is_empty() => {
                return Err(format!("entry answered: {entry}"));
            }
            Some(_) => {}
        }
        written.push(PlanPair {
            activity_id: activity,
            owner: Some(owner),
            entry: Some(entry.to_owned()),
            origin: FfiPairOrigin::Athlete,
            decided_at: now as f64,
        });
    }
    assign_many(conn, &written, now)
}
