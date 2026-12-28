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

use rusqlite::{Connection, OptionalExtension, params};

use super::calendar::FfiPlanOwner;
use super::ride_identity::{self, Existing, RideIdentity};
use super::strength_sessions::SessionExercise;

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

pub(crate) fn owner_word(owner: FfiPlanOwner) -> &'static str {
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

/// Pair `activity`, whose wall-clock start is `start_wall`, with the one open entry the handle a
/// watch's file named stands for, as a recording. The athlete's own row stands, "not part of a
/// plan" included. A handle that finds no entry, or two, pairs nothing, and never is it
/// guessed from the day, sport or time. The entry is looked for in the week up to the activity's
/// day and the week from it, since a watch holds a week ahead and a file may arrive late.
/// Returns whether a pair was written.
pub(crate) fn join_named(
    conn: &Connection,
    activity: &str,
    handle: &str,
    start_wall: i64,
    now: i64,
) -> rusqlite::Result<bool> {
    if !rows_of(conn, &[activity.to_owned()])?.is_empty() {
        return Ok(false);
    }
    let Some(day) = chrono::DateTime::from_timestamp(start_wall, 0).map(|t| t.date_naive()) else {
        return Ok(false);
    };
    let mut held = Vec::new();
    for from in [day - chrono::Days::new(6), day] {
        for planned in super::watch_plan::gather(conn, &from.to_string())? {
            if planned.handle == handle
                && !held
                    .iter()
                    .any(|p: &super::watch_plan::Planned| p.key == planned.key)
            {
                held.push(planned);
            }
        }
    }
    let [entry] = held.as_slice() else {
        log::warn!(
            "veloqrs: [plan] the entry a file named for {activity} was not paired: {} held",
            held.len()
        );
        return Ok(false);
    };
    assign(
        conn,
        activity,
        (entry.owner, &entry.key),
        FfiPairOrigin::Recording,
        now,
    )?;
    Ok(true)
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

/// A pair with what the exchange keeps of it: the athlete's ask not yet read
/// back, and what intervals.icu last said.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Exchanged {
    pub pair: PlanPair,
    /// Unit: epoch_second.
    pub asked_at: Option<i64>,
    pub agreed_event: Option<String>,
}

/// The pairs the exchange answers for: asked, or agreed once. A pair never
/// asked and never agreed owes nothing. The newest decision first.
pub(crate) fn exchanged(conn: &Connection) -> rusqlite::Result<Vec<Exchanged>> {
    conn.prepare_cached(
        "SELECT activity_id, owner, entry, origin, decided_at, asked_at, agreed_event
         FROM plan_pairs WHERE asked_at IS NOT NULL OR agreed_event IS NOT NULL
         ORDER BY decided_at DESC, activity_id",
    )?
    .query_map([], |row| {
        Ok(Exchanged {
            pair: read(row)?,
            asked_at: row.get(5)?,
            agreed_event: row.get(6)?,
        })
    })?
    .collect()
}

/// The pair of one activity with what the exchange keeps of it, asked or not.
pub(crate) fn exchanged_of(
    conn: &Connection,
    activity: &str,
) -> rusqlite::Result<Option<Exchanged>> {
    conn.prepare_cached(
        "SELECT activity_id, owner, entry, origin, decided_at, asked_at, agreed_event
         FROM plan_pairs WHERE activity_id = ?1",
    )?
    .query_row([activity], |row| {
        Ok(Exchanged {
            pair: read(row)?,
            asked_at: row.get(5)?,
            agreed_event: row.get(6)?,
        })
    })
    .optional()
}

/// Mark the pairs of `activities` asked, inside the caller's write: the
/// athlete paired them while the exchange was on. A word that an activity was
/// in no plan is never sent, so it is not asked.
pub(crate) fn ask(conn: &Connection, activities: &[String], now: i64) -> rusqlite::Result<()> {
    if activities.is_empty() {
        return Ok(());
    }
    conn.prepare_cached(
        "UPDATE plan_pairs SET asked_at = ?2
         WHERE activity_id IN (SELECT value FROM json_each(?1))
           AND owner IS NOT NULL AND entry IS NOT NULL",
    )?
    .execute(params![listed(activities), now])?;
    Ok(())
}

/// Store what intervals.icu said `activity` is paired with, and answer its
/// ask, inside the caller's write. A pair asked again since `asked_at` was
/// read keeps its new ask.
pub(crate) fn settle(
    conn: &Connection,
    activity: &str,
    event: Option<&str>,
    asked_at: Option<i64>,
) -> rusqlite::Result<()> {
    conn.prepare_cached(
        "UPDATE plan_pairs SET agreed_event = ?2, asked_at = NULL
         WHERE activity_id = ?1 AND asked_at IS ?3",
    )?
    .execute(params![activity, event, asked_at])?;
    Ok(())
}

/// Take the source's pairing over the athlete's row, inside the caller's
/// write: both agreed on `agreed`, it changed there and not here. A row asked
/// or agreed otherwise since stays.
pub(crate) fn take_theirs(conn: &Connection, activity: &str, agreed: &str) -> rusqlite::Result<()> {
    conn.prepare_cached(
        "DELETE FROM plan_pairs
         WHERE activity_id = ?1 AND asked_at IS NULL AND agreed_event = ?2",
    )?
    .execute(params![activity, agreed])?;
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
         SELECT ?2, owner, entry, origin, decided_at, NULL, asked_at, agreed_event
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
    hand_back_word(conn, from, to, &Word::line(line))
}

/// What a pair said, without its activity: whose entry and which, both empty
/// for the word that it was in no plan.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct Word {
    pub owner: Option<String>,
    pub entry: Option<String>,
}

impl Word {
    fn line(line: &str) -> Self {
        Self {
            owner: Some("athlete".to_owned()),
            entry: Some(line.to_owned()),
        }
    }
}

/// The words of the rows `activity` holds, to hand back after a move.
pub(crate) fn words_of(conn: &Connection, activity: &str) -> rusqlite::Result<Vec<Word>> {
    Ok(rows_of(conn, &[activity.to_owned()])?
        .into_iter()
        .map(|pair| Word {
            owner: pair.owner.map(|owner| owner_word(owner).to_owned()),
            entry: pair.entry,
        })
        .collect())
}

/// Move the pair of `from` that still says `word` to `to`, inside the
/// caller's transaction. A pair the athlete has since changed stays, and so
/// does any row `to` already holds.
pub(crate) fn hand_back_word(
    conn: &Connection,
    from: &str,
    to: &str,
    word: &Word,
) -> rusqlite::Result<()> {
    let moved = conn
        .prepare_cached(
            "INSERT OR IGNORE INTO plan_pairs
                 (activity_id, owner, entry, origin, decided_at, absent_as, asked_at, agreed_event)
             SELECT ?2, owner, entry, origin, decided_at, NULL, asked_at, agreed_event
             FROM plan_pairs WHERE activity_id = ?1 AND owner IS ?3 AND entry IS ?4",
        )?
        .execute(params![from, to, word.owner, word.entry])?;
    if moved > 0 {
        clear(conn, from)?;
    }
    Ok(())
}

/// Give `pair`, a race's, to every leg that holds none of its own, inside the
/// caller's transaction. The race answers each leg it was cut into.
pub(crate) fn give_legs(
    conn: &Connection,
    pair: &PlanPair,
    legs: &[String],
) -> rusqlite::Result<()> {
    for leg in legs {
        if *leg == pair.activity_id {
            continue;
        }
        conn.prepare_cached(
            "INSERT OR IGNORE INTO plan_pairs
                 (activity_id, owner, entry, origin, decided_at, asked_at, agreed_event)
             SELECT ?2, owner, entry, origin, decided_at, asked_at, agreed_event
             FROM plan_pairs WHERE activity_id = ?1",
        )?
        .execute(params![pair.activity_id, leg])?;
    }
    Ok(())
}

/// The row of an activity that is leaving intervals.icu, with the recording's
/// identity read while its rows are still held.
pub(crate) struct Departing {
    pair: PlanPair,
    absent_as: Option<String>,
}

fn identity_text(identity: &RideIdentity) -> String {
    serde_json::json!({
        "deviceSerial": identity.device_serial,
        "createdUnix": identity.created_unix,
        "startLocal": identity.start_local,
        "startUtc": identity.start_utc,
        "sport": identity.sport,
        "elapsedSecs": identity.elapsed_secs,
        "multisport": identity.multisport,
        "distanceM": identity.distance_m,
    })
    .to_string()
}

fn identity_from(text: &str) -> Option<RideIdentity> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    Some(RideIdentity {
        device_serial: value.get("deviceSerial").and_then(serde_json::Value::as_u64),
        created_unix: value.get("createdUnix").and_then(serde_json::Value::as_i64),
        start_local: value.get("startLocal")?.as_i64()?,
        start_utc: value.get("startUtc").and_then(serde_json::Value::as_i64),
        sport: value.get("sport")?.as_str()?.to_owned(),
        elapsed_secs: value.get("elapsedSecs").and_then(serde_json::Value::as_i64),
        multisport: value
            .get("multisport")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false),
        distance_m: value.get("distanceM").and_then(serde_json::Value::as_f64),
        zone_inferred: false,
    })
}

/// Take the row of `activity` and its recording's identity before its rows go,
/// or none when it holds no row.
pub(crate) fn departing(conn: &Connection, activity: &str) -> rusqlite::Result<Option<Departing>> {
    let Some(pair) = rows_of(conn, &[activity.to_owned()])?.into_iter().next() else {
        return Ok(None);
    };
    let absent_as = ride_identity::identity_of(conn, activity)?
        .as_ref()
        .map(identity_text);
    Ok(Some(Departing { pair, absent_as }))
}

/// Write the row of an activity that left intervals.icu back, naming the
/// recording it was, after its rows went.
pub(crate) fn stay_absent(conn: &Connection, departing: &Departing) -> rusqlite::Result<()> {
    place(
        conn,
        &PlacedPair {
            pair: departing.pair.clone(),
            absent_as: departing.absent_as.as_deref(),
            asked_at: None,
            agreed_event: None,
        },
    )
}

/// Settle the rows of activities that are gone: a row whose key is stored
/// again stops being absent, and one whose recording is stored under another
/// key moves to it, to every leg when a race is held as its legs. A recording
/// that two stored rows could be, or that two absent rows name one row for,
/// takes nothing. Run inside the caller's transaction after a store or a
/// departure.
pub(crate) fn claim_returned(conn: &Connection) -> rusqlite::Result<()> {
    let absent: Vec<(String, String)> = conn
        .prepare_cached(
            "SELECT activity_id, absent_as FROM plan_pairs WHERE absent_as IS NOT NULL
             ORDER BY activity_id",
        )?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut found: Vec<(String, Vec<String>)> = Vec::new();
    for (key, text) in absent {
        let held: bool = conn
            .prepare_cached("SELECT EXISTS(SELECT 1 FROM activity_bodies WHERE activity_id = ?1)")?
            .query_row([&key], |row| row.get(0))?;
        if held {
            conn.prepare_cached("UPDATE plan_pairs SET absent_as = NULL WHERE activity_id = ?1")?
                .execute([&key])?;
            continue;
        }
        let Some(identity) = identity_from(&text) else {
            continue;
        };
        let takers = match ride_identity::existing_ride_other_than(conn, &identity, Some(&key))? {
            Existing::One(taker) => vec![taker],
            Existing::Ambiguous(_) => Vec::new(),
            Existing::Nothing if identity.multisport => {
                ride_identity::covering_legs(conn, &identity)?
            }
            Existing::Nothing => Vec::new(),
        };
        if !takers.is_empty() {
            found.push((key, takers));
        }
    }
    for (key, takers) in &found {
        let rivals = found
            .iter()
            .filter(|(other, others)| other != key && others.iter().any(|t| takers.contains(t)))
            .count();
        if rivals > 0 {
            continue;
        }
        let Some(pair) = rows_of(conn, std::slice::from_ref(key))?.into_iter().next() else {
            continue;
        };
        let Some((first, rest)) = takers.split_first() else {
            continue;
        };
        rehome(conn, key, first)?;
        give_legs(
            conn,
            &PlanPair {
                activity_id: first.clone(),
                ..pair
            },
            rest,
        )?;
    }
    Ok(())
}

/// Let go of an activity that is removed: the entry stays, and no longer
/// names it.
pub(crate) fn forget(conn: &Connection, activity: &str) -> rusqlite::Result<()> {
    clear(conn, activity)
}

/// A load figure and the source that gave it, so two sources never meet.
#[derive(Debug, Clone, PartialEq)]
pub struct SourcedLoad {
    pub value: f64,
    pub source: String,
}

/// What an entry planned. Strength reads `exercises` from the entry's own
/// copy of its workout, never the saved one.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlannedEntry {
    pub sport: String,
    pub seconds: Option<f64>,
    pub metres: Option<f64>,
    pub load: Option<SourcedLoad>,
    pub exercises: Vec<SessionExercise>,
}

/// What an activity that answered the entry did.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DoneActivity {
    pub id: String,
    pub moving_secs: Option<f64>,
    pub metres: Option<f64>,
    pub load: Option<SourcedLoad>,
    pub exercises: Vec<SessionExercise>,
    /// The steps the recording followed, read from its step log, empty when it
    /// kept none.
    pub steps: Vec<super::plan_step_logs::FfiStepRow>,
}

/// One set of an exercise, as planned or as done.
#[derive(Debug, Clone, PartialEq)]
pub struct SetFigure {
    pub reps: Option<u32>,
    pub weight_kg: Option<f64>,
    pub duration_secs: Option<f64>,
    pub warm_up: bool,
}

/// What a row says on one side.
#[derive(Debug, Clone, PartialEq)]
pub enum Beside {
    /// No source gives a figure.
    Blank,
    /// An exercise this side does not hold.
    Absent,
    Seconds(f64),
    Metres(f64),
    Load(SourcedLoad),
    Sets(Vec<SetFigure>),
}

/// What a row is about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BesideName {
    Time,
    Distance,
    Load,
    /// The FIT category and name id pair.
    Exercise {
        category: u16,
        name: Option<u16>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct BesideRow {
    pub name: BesideName,
    pub planned: Beside,
    pub done: Beside,
}

/// The rows of an entry and its activities, planned beside done.
#[derive(Debug, Clone, PartialEq)]
pub struct BesideDone {
    /// False for an entry that planned nothing but words: done figures stand
    /// alone then.
    pub show_planned: bool,
    pub rows: Vec<BesideRow>,
    /// One row a step, from the first activity that kept a step log. Empty when
    /// none did: laps are never lined up with the plan's steps.
    pub steps: Vec<super::plan_step_logs::FfiStepRow>,
}

fn is_strength(sport: &str) -> bool {
    matches!(sport, "WeightTraining" | "Strength")
}

fn has_distance(sport: &str) -> bool {
    matches!(
        sport,
        "Ride"
            | "VirtualRide"
            | "EBikeRide"
            | "GravelRide"
            | "MountainBikeRide"
            | "Run"
            | "TrailRun"
            | "VirtualRun"
            | "Walk"
            | "Hike"
            | "Swim"
            | "OpenWaterSwim"
    )
}

fn sets_of_exercise(exercise: &SessionExercise) -> Vec<SetFigure> {
    exercise
        .sets
        .iter()
        .map(|set| SetFigure {
            reps: set.reps,
            weight_kg: set.weight_kg,
            duration_secs: set.duration_secs,
            warm_up: set.warm_up,
        })
        .collect()
}

/// Each exercise once, by category and name id, with its sets in the order
/// they were listed.
fn joined(
    lists: impl Iterator<Item = Vec<SessionExercise>>,
) -> Vec<((u16, Option<u16>), Vec<SetFigure>)> {
    let mut out: Vec<((u16, Option<u16>), Vec<SetFigure>)> = Vec::new();
    for exercises in lists {
        for exercise in &exercises {
            let key = (exercise.exercise_category, exercise.exercise_name);
            let sets = sets_of_exercise(exercise);
            match out.iter_mut().find(|(held, _)| *held == key) {
                Some((_, held)) => held.extend(sets),
                None => out.push((key, sets)),
            }
        }
    }
    out
}

/// Planned beside done for one entry. Nothing is worked out: a figure no
/// source gives stays blank, and done load shows only when every activity
/// has one from the source the plan names.
pub fn beside_done(entry: &PlannedEntry, activities: &[DoneActivity]) -> BesideDone {
    let mut seen = BTreeSet::new();
    let done: Vec<&DoneActivity> = activities
        .iter()
        .filter(|activity| seen.insert(activity.id.as_str()))
        .collect();
    let sum = |pick: fn(&DoneActivity) -> Option<f64>| -> Option<f64> {
        let held: Vec<f64> = done.iter().filter_map(|activity| pick(activity)).collect();
        (!held.is_empty()).then(|| held.iter().sum())
    };
    let done_time = sum(|activity| activity.moving_secs).map_or(Beside::Blank, Beside::Seconds);
    let planned_time = entry.seconds.map_or(Beside::Blank, Beside::Seconds);
    let time = BesideRow {
        name: BesideName::Time,
        planned: planned_time,
        done: done_time,
    };

    let mut rows = Vec::new();
    if is_strength(&entry.sport) {
        let planned = joined(std::iter::once(entry.exercises.clone()));
        let did = joined(done.iter().map(|activity| activity.exercises.clone()));
        for ((category, name), sets) in &planned {
            let done_sets = did
                .iter()
                .find(|(key, _)| key == &(*category, *name))
                .map_or(Beside::Absent, |(_, sets)| Beside::Sets(sets.clone()));
            rows.push(BesideRow {
                name: BesideName::Exercise {
                    category: *category,
                    name: *name,
                },
                planned: Beside::Sets(sets.clone()),
                done: done_sets,
            });
        }
        for ((category, name), sets) in &did {
            if planned.iter().any(|(key, _)| key == &(*category, *name)) {
                continue;
            }
            rows.push(BesideRow {
                name: BesideName::Exercise {
                    category: *category,
                    name: *name,
                },
                planned: Beside::Absent,
                done: Beside::Sets(sets.clone()),
            });
        }
        rows.push(time);
    } else {
        rows.push(time);
        if has_distance(&entry.sport) {
            rows.push(BesideRow {
                name: BesideName::Distance,
                planned: entry.metres.map_or(Beside::Blank, Beside::Metres),
                done: sum(|activity| activity.metres).map_or(Beside::Blank, Beside::Metres),
            });
        }
        let planned_load = entry.load.clone();
        let source = planned_load
            .as_ref()
            .map(|planned| planned.source.clone())
            .or_else(|| {
                done.first()
                    .and_then(|activity| activity.load.as_ref())
                    .map(|load| load.source.clone())
            });
        let done_load = source.and_then(|source| {
            let all = !done.is_empty()
                && done.iter().all(|activity| {
                    activity
                        .load
                        .as_ref()
                        .is_some_and(|load| load.source == source)
                });
            all.then(|| SourcedLoad {
                value: done
                    .iter()
                    .filter_map(|activity| activity.load.as_ref())
                    .map(|load| load.value)
                    .sum(),
                source,
            })
        });
        rows.push(BesideRow {
            name: BesideName::Load,
            planned: planned_load.map_or(Beside::Blank, Beside::Load),
            done: done_load.map_or(Beside::Blank, Beside::Load),
        });
    }

    let show_planned = entry.seconds.is_some()
        || entry.metres.is_some()
        || entry.load.is_some()
        || !entry.exercises.is_empty();
    let steps = done
        .iter()
        .find(|activity| !activity.steps.is_empty())
        .map(|activity| activity.steps.clone())
        .unwrap_or_default();
    BesideDone {
        show_planned,
        rows,
        steps,
    }
}

/// What a row is about, on the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiBesideKind {
    Time,
    Distance,
    Load,
    Exercise,
}

/// What a figure is, on the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiBesideFigureKind {
    /// No source gives a figure.
    Blank,
    /// An exercise this side does not hold.
    Absent,
    Seconds,
    Metres,
    Load,
    Sets,
}

/// One set of an exercise, as planned or as done.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiBesideSet")]
pub struct BesideSetWire {
    /// Unit: count.
    pub reps: Option<u32>,
    /// Unit: kilogram.
    pub weight_kg: Option<f64>,
    /// Unit: second.
    pub duration_secs: Option<f64>,
    pub warm_up: bool,
}

/// One side of a row.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiBesideFigure")]
pub struct BesideFigureWire {
    pub kind: FfiBesideFigureKind,
    /// Seconds, metres or load by `kind`; `None` for the others.
    /// Unit: varies.
    pub value: Option<f64>,
    /// The source a load came from, for `Load` alone.
    pub source: Option<String>,
    /// The sets of an exercise, for `Sets` alone.
    pub sets: Vec<BesideSetWire>,
}

/// One row, planned beside done.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiBesideRow")]
pub struct BesideRowWire {
    pub kind: FfiBesideKind,
    /// The FIT category, for an exercise.
    /// Unit: code.
    pub category: Option<u32>,
    /// The FIT name id, for an exercise that has one.
    /// Unit: code.
    pub exercise_name: Option<u32>,
    /// The exercise's name, empty for a time, distance or load row.
    pub label: String,
    pub planned: BesideFigureWire,
    pub done: BesideFigureWire,
}

/// An entry's rows as the screens draw them.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiBesideDone")]
pub struct BesideDoneWire {
    /// False when the entry planned nothing but words: done figures stand alone.
    pub show_planned: bool,
    pub rows: Vec<BesideRowWire>,
    /// One row a step from the first recording that kept a step log, empty when none did.
    pub steps: Vec<super::plan_step_logs::FfiStepRow>,
}

impl From<&Beside> for BesideFigureWire {
    fn from(figure: &Beside) -> Self {
        let plain = |kind, value| Self {
            kind,
            value,
            source: None,
            sets: Vec::new(),
        };
        match figure {
            Beside::Blank => plain(FfiBesideFigureKind::Blank, None),
            Beside::Absent => plain(FfiBesideFigureKind::Absent, None),
            Beside::Seconds(value) => plain(FfiBesideFigureKind::Seconds, Some(*value)),
            Beside::Metres(value) => plain(FfiBesideFigureKind::Metres, Some(*value)),
            Beside::Load(load) => Self {
                source: Some(load.source.clone()),
                ..plain(FfiBesideFigureKind::Load, Some(load.value))
            },
            Beside::Sets(sets) => Self {
                sets: sets
                    .iter()
                    .map(|set| BesideSetWire {
                        reps: set.reps,
                        weight_kg: set.weight_kg,
                        duration_secs: set.duration_secs,
                        warm_up: set.warm_up,
                    })
                    .collect(),
                ..plain(FfiBesideFigureKind::Sets, None)
            },
        }
    }
}

impl From<&BesideDone> for BesideDoneWire {
    fn from(beside: &BesideDone) -> Self {
        Self {
            show_planned: beside.show_planned,
            steps: beside.steps.clone(),
            rows: beside
                .rows
                .iter()
                .map(|row| {
                    let (kind, category, exercise_name) = match &row.name {
                        BesideName::Time => (FfiBesideKind::Time, None, None),
                        BesideName::Distance => (FfiBesideKind::Distance, None, None),
                        BesideName::Load => (FfiBesideKind::Load, None, None),
                        BesideName::Exercise { category, name } => (
                            FfiBesideKind::Exercise,
                            Some(u32::from(*category)),
                            name.map(u32::from),
                        ),
                    };
                    let label = match &row.name {
                        BesideName::Exercise { category, name } => {
                            crate::strength::muscles::exercise_display_name(*category, *name)
                        }
                        _ => String::new(),
                    };
                    BesideRowWire {
                        kind,
                        category,
                        exercise_name,
                        label,
                        planned: (&row.planned).into(),
                        done: (&row.done).into(),
                    }
                })
                .collect(),
        }
    }
}

#[cfg(test)]
#[path = "tests/plan_pairs.rs"]
mod tests;
