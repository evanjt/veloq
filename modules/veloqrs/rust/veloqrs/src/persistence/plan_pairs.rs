//! Which activity answered which plan entry.
//!
//! The one owner of the athlete's word on it. A row per activity names the
//! entry the activity answered, a line of the week plan or an event the
//! source sent, or no entry at all, which says the activity was in no plan.
//! One activity answers one entry, and one entry may hold several.
//!
//! The source's own pairings are never copied in. [`effective`] lays the
//! athlete's rows over them, activity by activity, so taking a row away shows
//! the source's again, and a refused pairing stays refused when a sync stores
//! it again. A row whose entry is not held stays, and is drawn once the entry
//! is. A row follows its activity to another key ([`rehome`]) and goes with
//! it when the activity is removed for good ([`forget`]).

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{Connection, params};

use super::calendar::FfiPlanOwner;

/// How a pair was made.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPairOrigin {
    /// A recording started from the entry.
    Recording,
    /// The athlete's own hand.
    Athlete,
}

impl FfiPairOrigin {
    fn stored(self) -> &'static str {
        match self {
            Self::Recording => "recording",
            Self::Athlete => "athlete",
        }
    }

    pub(crate) fn parse(stored: &str) -> Option<Self> {
        [Self::Recording, Self::Athlete]
            .into_iter()
            .find(|origin| origin.stored() == stored)
    }
}

/// Who said an activity answered an entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PairedBy {
    /// The athlete, in Veloq.
    Athlete,
    /// The source, on its own calendar.
    Source,
}

fn owner_word(owner: FfiPlanOwner) -> &'static str {
    match owner {
        FfiPlanOwner::Athlete => "athlete",
        FfiPlanOwner::Source => "source",
    }
}

pub(crate) fn parse_owner(stored: &str) -> Option<FfiPlanOwner> {
    [FfiPlanOwner::Athlete, FfiPlanOwner::Source]
        .into_iter()
        .find(|owner| owner_word(*owner) == stored)
}

/// The athlete's row for one activity.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanPair")]
pub struct PlanPair {
    pub activity_id: String,
    /// Whose entry the activity answered, `None` with `entry` when the athlete
    /// said it was in no plan.
    pub owner: Option<FfiPlanOwner>,
    /// The line's id, or the received event's id as text.
    pub entry: Option<String>,
    pub origin: FfiPairOrigin,
    /// Unit: epoch_second.
    pub decided_at: f64,
}

/// An event the source sent and the activity it paired it with, the activity
/// under the key the library holds it by.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourcePairing {
    pub event: String,
    pub activity_id: String,
}

/// The entry an activity answers, and who said so.
#[derive(Debug, Clone, PartialEq)]
pub struct Answer {
    pub activity_id: String,
    pub owner: FfiPlanOwner,
    pub entry: String,
    pub paired_by: PairedBy,
}

/// Each activity's entry: the athlete's row where there is one, else the
/// source's pairing, else nothing. A row with no entry answers nothing, over
/// any pairing of the source's. Where the source pairs one activity with two
/// events, the lower event id stands. The athlete's answers come in the order
/// of `rows`, then the source's by activity.
pub fn effective(rows: &[PlanPair], source: &[SourcePairing]) -> Vec<Answer> {
    let decided: BTreeSet<&str> = rows.iter().map(|row| row.activity_id.as_str()).collect();
    let mut answers: Vec<Answer> = rows
        .iter()
        .filter_map(|row| {
            Some(Answer {
                activity_id: row.activity_id.clone(),
                owner: row.owner?,
                entry: row.entry.clone()?,
                paired_by: PairedBy::Athlete,
            })
        })
        .collect();
    let mut theirs: BTreeMap<&str, &str> = BTreeMap::new();
    for pairing in source {
        if decided.contains(pairing.activity_id.as_str()) {
            continue;
        }
        let event = theirs
            .entry(pairing.activity_id.as_str())
            .or_insert(pairing.event.as_str());
        // Ids are numbers as text: the shorter is the lower.
        if (pairing.event.len(), pairing.event.as_str()) < (event.len(), *event) {
            *event = pairing.event.as_str();
        }
    }
    answers.extend(theirs.into_iter().map(|(activity, event)| Answer {
        activity_id: activity.to_owned(),
        owner: FfiPlanOwner::Source,
        entry: event.to_owned(),
        paired_by: PairedBy::Source,
    }));
    answers
}

const SELECT: &str = "SELECT activity_id, owner, entry, origin, decided_at FROM plan_pairs";

fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<PlanPair> {
    let owner = row
        .get::<_, Option<String>>(1)?
        .as_deref()
        .and_then(parse_owner);
    let entry: Option<String> = row.get(2)?;
    Ok(PlanPair {
        activity_id: row.get(0)?,
        // An owner this build cannot read is no entry it can draw.
        entry: owner.and(entry),
        owner,
        origin: FfiPairOrigin::parse(&row.get::<_, String>(3)?).unwrap_or(FfiPairOrigin::Athlete),
        decided_at: row.get::<_, i64>(4)? as f64,
    })
}

fn listed(values: &[String]) -> String {
    serde_json::to_string(values).unwrap_or_else(|_| "[]".to_owned())
}

/// The athlete's rows for `activities`, in the order the rows were decided.
pub(crate) fn rows_of(conn: &Connection, activities: &[String]) -> rusqlite::Result<Vec<PlanPair>> {
    if activities.is_empty() {
        return Ok(Vec::new());
    }
    conn.prepare_cached(&format!(
        "{SELECT} WHERE activity_id IN (SELECT value FROM json_each(?1))
         ORDER BY decided_at, activity_id"
    ))?
    .query_map([listed(activities)], read)?
    .collect()
}

/// The athlete's rows naming any of `entries` of `owner`, in the order they
/// were decided.
pub(crate) fn rows_on(
    conn: &Connection,
    owner: FfiPlanOwner,
    entries: &[String],
) -> rusqlite::Result<Vec<PlanPair>> {
    if entries.is_empty() {
        return Ok(Vec::new());
    }
    conn.prepare_cached(&format!(
        "{SELECT} WHERE owner = ?1 AND entry IN (SELECT value FROM json_each(?2))
         ORDER BY decided_at, activity_id"
    ))?
    .query_map(params![owner_word(owner), listed(entries)], read)?
    .collect()
}

/// What the activities on `entries` and those the source paired answer, read
/// from the athlete's rows that touch either, laid over `source`.
pub(crate) fn answers(
    conn: &Connection,
    source: &[SourcePairing],
    entries: &[(FfiPlanOwner, String)],
) -> rusqlite::Result<Vec<Answer>> {
    let mut rows: BTreeMap<String, PlanPair> = BTreeMap::new();
    let paired: Vec<String> = source.iter().map(|p| p.activity_id.clone()).collect();
    for row in rows_of(conn, &paired)? {
        rows.insert(row.activity_id.clone(), row);
    }
    for owner in [FfiPlanOwner::Source, FfiPlanOwner::Athlete] {
        let keys: Vec<String> = entries
            .iter()
            .filter(|(o, _)| *o == owner)
            .map(|(_, key)| key.clone())
            .collect();
        for row in rows_on(conn, owner, &keys)? {
            rows.insert(row.activity_id.clone(), row);
        }
    }
    let mut rows: Vec<PlanPair> = rows.into_values().collect();
    rows.sort_by(|a, b| {
        a.decided_at
            .total_cmp(&b.decided_at)
            .then_with(|| a.activity_id.cmp(&b.activity_id))
    });
    Ok(effective(&rows, source))
}

/// Write the athlete's row for an activity as given, over the one it held.
/// The columns the row does not carry stay as they were.
pub(crate) fn put(conn: &Connection, pair: &PlanPair) -> rusqlite::Result<()> {
    conn.prepare_cached(
        "INSERT INTO plan_pairs (activity_id, owner, entry, origin, decided_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (activity_id) DO UPDATE SET owner = excluded.owner,
             entry = excluded.entry, origin = excluded.origin,
             decided_at = excluded.decided_at",
    )?
    .execute(params![
        pair.activity_id,
        pair.owner.map(owner_word),
        pair.entry,
        pair.origin.stored(),
        pair.decided_at as i64,
    ])?;
    Ok(())
}

/// Put `activity` on `entry` of `owner`, taking it off any other.
pub(crate) fn assign(
    conn: &Connection,
    activity: &str,
    (owner, entry): (FfiPlanOwner, &str),
    origin: FfiPairOrigin,
    now: i64,
) -> rusqlite::Result<()> {
    put(
        conn,
        &PlanPair {
            activity_id: activity.to_owned(),
            owner: Some(owner),
            entry: Some(entry.to_owned()),
            origin,
            decided_at: now as f64,
        },
    )
}

/// Say `activity` was in no plan, whatever the source pairs it with.
pub(crate) fn part(conn: &Connection, activity: &str, now: i64) -> rusqlite::Result<()> {
    put(
        conn,
        &PlanPair {
            activity_id: activity.to_owned(),
            owner: None,
            entry: None,
            origin: FfiPairOrigin::Athlete,
            decided_at: now as f64,
        },
    )
}

/// Take the athlete's word on `activity` back, so the source's pairing reads
/// again.
pub(crate) fn clear(conn: &Connection, activity: &str) -> rusqlite::Result<()> {
    conn.prepare_cached("DELETE FROM plan_pairs WHERE activity_id = ?1")?
        .execute([activity])?;
    Ok(())
}

/// Take every pair off a line that goes, answering them as they stood.
pub(crate) fn release_line(conn: &Connection, line: &str) -> rusqlite::Result<Vec<PlanPair>> {
    let held = rows_on(conn, FfiPlanOwner::Athlete, &[line.to_owned()])?;
    conn.prepare_cached("DELETE FROM plan_pairs WHERE owner = 'athlete' AND entry = ?1")?
        .execute([line])?;
    Ok(held)
}

/// Name the line `to` wherever a pair names the line `from`, inside the
/// caller's transaction.
pub(crate) fn rename_line(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    conn.prepare_cached("UPDATE plan_pairs SET entry = ?2 WHERE owner = 'athlete' AND entry = ?1")?
        .execute(params![from, to])?;
    Ok(())
}

/// A pair a backup carried, placed under its activity's key whether or not
/// the activity is held. A row the library holds for that activity wins.
pub(crate) struct PlacedPair<'a> {
    pub pair: PlanPair,
    pub absent_as: Option<&'a str>,
    pub asked_at: Option<i64>,
    pub agreed_event: Option<&'a str>,
}

pub(crate) fn place(conn: &Connection, placed: &PlacedPair<'_>) -> rusqlite::Result<()> {
    let pair = &placed.pair;
    conn.prepare_cached(
        "INSERT INTO plan_pairs
             (activity_id, owner, entry, origin, decided_at, absent_as, asked_at, agreed_event)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (activity_id) DO NOTHING",
    )?
    .execute(params![
        pair.activity_id,
        pair.owner.map(owner_word),
        pair.entry,
        pair.origin.stored(),
        pair.decided_at as i64,
        placed.absent_as,
        placed.asked_at,
        placed.agreed_event,
    ])?;
    Ok(())
}

/// Follow an activity whose key changes, inside the caller's transaction.
/// The staying key's own row stands, a word that it was in no plan included.
pub(crate) fn rehome(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    if from == to {
        return Ok(());
    }
    conn.prepare_cached(
        "INSERT OR IGNORE INTO plan_pairs
             (activity_id, owner, entry, origin, decided_at, absent_as, asked_at, agreed_event)
         SELECT ?2, owner, entry, origin, decided_at, absent_as, asked_at, agreed_event
         FROM plan_pairs WHERE activity_id = ?1",
    )?
    .execute(params![from, to])?;
    clear(conn, from)
}

/// Move the pair of `from` on the line `line` to `to`, inside the caller's
/// transaction. A pair the athlete has since moved off that line stays, and so
/// does any row `to` already holds.
pub(crate) fn hand_back(
    conn: &Connection,
    from: &str,
    to: &str,
    line: &str,
) -> rusqlite::Result<()> {
    let moved = conn
        .prepare_cached(
            "INSERT OR IGNORE INTO plan_pairs
                 (activity_id, owner, entry, origin, decided_at, absent_as, asked_at, agreed_event)
             SELECT ?2, owner, entry, origin, decided_at, absent_as, asked_at, agreed_event
             FROM plan_pairs WHERE activity_id = ?1 AND owner = 'athlete' AND entry = ?3",
        )?
        .execute(params![from, to, line])?;
    if moved > 0 {
        clear(conn, from)?;
    }
    Ok(())
}

/// Let go of an activity that is removed: the entry stays, and no longer
/// names it.
pub(crate) fn forget(conn: &Connection, activity: &str) -> rusqlite::Result<()> {
    clear(conn, activity)
}

#[cfg(test)]
#[path = "tests/plan_pairs.rs"]
mod tests;
