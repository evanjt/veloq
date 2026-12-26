//! The activities an entry of the plan can take, for the picker that assigns
//! one. One read serves the picker: the week it shows, the entry's own day
//! first, then the days nearest it.

use std::collections::HashMap;

use super::plan_read::{PlanWeekActivity, activity_rows, build_weeks, line_name, midnight};
use super::*;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::plan_pairs;

const DAY_SECONDS: i64 = 86_400;

/// The entry an activity is already on.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPairHolder")]
pub struct PairHolder {
    pub owner: FfiPlanOwner,
    pub key: String,
    /// Empty when the entry is not held.
    pub name: String,
}

/// One activity the picker lists.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPairCandidate")]
pub struct PairCandidate {
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// Unit: iso_date.
    pub day: String,
    /// Local `HH:MM`.
    pub starts_at: String,
    /// Unit: second.
    pub moving_time: f64,
    /// Unit: metre.
    pub distance: f64,
    /// The other entry it is on, `None` when it is on none. An activity the
    /// athlete marked as in no plan is listed with `None`, like the rest.
    pub on: Option<PairHolder>,
}

/// A week of candidates for one entry.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPairCandidates")]
pub struct PairCandidates {
    /// The Monday of the week listed.
    /// Unit: iso_date.
    pub week: String,
    /// The Sunday of the week listed.
    /// Unit: iso_date.
    pub last_day: String,
    /// The Monday of the entry's own week.
    /// Unit: iso_date.
    pub home_week: String,
    pub candidates: Vec<PairCandidate>,
}

/// The day and sport an entry names, `None` when it is not held.
fn anchor(
    conn: &Connection,
    owner: FfiPlanOwner,
    key: &str,
) -> Result<Option<(Option<String>, String, String)>, String> {
    match owner {
        FfiPlanOwner::Athlete => Ok(line_of(conn, key)?.map(|line| {
            let week = line.week.clone();
            (line.day.clone(), line.sport.clone(), week)
        })),
        FfiPlanOwner::Source => Ok(conn
            .query_row(
                "SELECT first_day, COALESCE(sport, '') FROM calendar_event_bodies WHERE event_id = ?1",
                [key],
                |row| Ok((row.get::<_, Option<String>>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .map(|(day, sport)| {
                let week = day
                    .as_deref()
                    .and_then(|d| week_of(d).ok())
                    .unwrap_or_default();
                (day, sport, week)
            })),
    }
}

fn days_between(from: &str, to: &str) -> i64 {
    match (parse_day(from), parse_day(to)) {
        (Ok(from), Ok(to)) => (to - from).num_days(),
        _ => 0,
    }
}

/// The activities of the week holding `week`, ordered for the entry
/// (`owner`, `key`): its own day's first and then the nearest days, within a
/// day the entry's sport family first and then the start time. An entry on any
/// day lists its week newest first. `week` of `None` opens the entry's own
/// week. Activities already on the entry are left out.
pub fn pair_candidates(
    conn: &Connection,
    owner: FfiPlanOwner,
    key: &str,
    week: Option<&str>,
    today: &str,
) -> Result<PairCandidates, String> {
    let (day, sport, home) = anchor(conn, owner, key)?.ok_or_else(|| "no such entry".to_owned())?;
    let home_week = if home.is_empty() {
        week_of(today)?
    } else {
        home
    };
    let monday = parse_day(&week_of(week.unwrap_or(&home_week))?)?;
    let sunday = monday + Duration::days(6);
    let window = activity_rows(
        conn,
        "WHERE date BETWEEN ?1 AND ?2",
        [midnight(monday), midnight(sunday) + DAY_SECONDS - 1],
    )
    .map_err(|e| e.to_string())?;

    // Where each activity of the week is now, read through the week's own
    // answer so the athlete's word is laid over the source's.
    let mut holders: HashMap<String, PairHolder> = HashMap::new();
    let built = build_weeks(conn, monday, 1, parse_day(today)?).map_err(|e| e.to_string())?;
    for plan_day in built.iter().flat_map(|w| &w.days) {
        for entry in &plan_day.entries {
            for activity in &entry.activities {
                holders.insert(
                    activity.id.clone(),
                    PairHolder {
                        owner: entry.owner,
                        key: entry.key.clone(),
                        name: entry.name.clone(),
                    },
                );
            }
        }
    }
    let ids: Vec<String> = window.iter().map(|a| a.id.clone()).collect();
    for row in plan_pairs::rows_of(conn, &ids).map_err(|e| e.to_string())? {
        let (Some(owner), Some(entry)) = (row.owner, row.entry) else {
            holders.remove(&row.activity_id);
            continue;
        };
        if holders.contains_key(&row.activity_id) {
            continue;
        }
        let name = match owner {
            FfiPlanOwner::Athlete => line_of(conn, &entry)?
                .as_ref()
                .map(line_name)
                .unwrap_or_default(),
            FfiPlanOwner::Source => String::new(),
        };
        holders.insert(
            row.activity_id,
            PairHolder {
                owner,
                key: entry,
                name,
            },
        );
    }

    let family = (!sport.is_empty()).then(|| crate::sport::sport_family_key(&sport));
    let mut rows: Vec<(PlanWeekActivity, i64)> = Vec::new();
    for activity in window {
        let on = holders.get(&activity.id);
        if on.is_some_and(|h| h.owner == owner && h.key == key) {
            continue;
        }
        let at = activity_start(conn, &activity.id)?;
        rows.push((activity, at));
    }
    rows.sort_by(|(a, a_at), (b, b_at)| match day.as_deref() {
        Some(anchor_day) => {
            let near = |x: &PlanWeekActivity| days_between(anchor_day, &x.day).abs();
            let same = |x: &PlanWeekActivity| {
                family
                    .as_ref()
                    .is_some_and(|f| *f == crate::sport::sport_family_key(&x.sport_type))
            };
            near(a)
                .cmp(&near(b))
                .then_with(|| a.day.cmp(&b.day))
                .then_with(|| same(b).cmp(&same(a)))
                .then_with(|| a_at.cmp(b_at))
                .then_with(|| a.id.cmp(&b.id))
        }
        None => b_at.cmp(a_at).then_with(|| a.id.cmp(&b.id)),
    });

    Ok(PairCandidates {
        week: iso(monday),
        last_day: iso(sunday),
        home_week,
        candidates: rows
            .into_iter()
            .map(|(a, at)| PairCandidate {
                starts_at: chrono::DateTime::from_timestamp(at, 0)
                    .map(|t| t.format("%H:%M").to_string())
                    .unwrap_or_default(),
                on: holders.get(&a.id).cloned(),
                id: a.id,
                name: a.name,
                sport_type: a.sport_type,
                day: a.day,
                moving_time: a.moving_time,
                distance: a.distance,
            })
            .collect(),
    })
}

/// The local wall time an activity started, as UTC seconds.
fn activity_start(conn: &Connection, id: &str) -> Result<i64, String> {
    conn.query_row(
        "SELECT date FROM activity_metrics WHERE activity_id = ?1",
        [id],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}
