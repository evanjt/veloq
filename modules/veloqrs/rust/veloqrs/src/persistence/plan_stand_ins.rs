//! What the athlete changed or hid, in Veloq only, of an event a source sent.
//!
//! The one owner of `plan_stand_ins`. A source's event is one only that source
//! changes, so a change made here never touches the event's row: it is a row
//! of its own, laid over the event wherever the event is read. Only the fields
//! the athlete changed are held. The event's words are never copied in: a
//! change of words is a splice, made on the words as they were and checked by
//! their hash, so a coach's long description is never cut or rebuilt. `base`
//! keeps the event as it stood when first changed, less its words, so the
//! entry is drawn before the event arrives, as on a new phone, and a change
//! made there since can be told.
//!
//! Both readers of received events lay these over what they read: the week
//! builder, from the typed columns, and the read of whole bodies. A hidden
//! event is in neither, so no total counts it. An illness or injury mark never
//! has a row, so none of its words enter a backup.

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, named_params, params};
use serde_json::Value;
use crate::remote::digest::sha256;

use super::calendar::{FfiPlannedCategory, Offered};
use super::calendar_store::{Offer, OfferedColumns};
use super::plan_workouts::{self, PlanWorkout};
use super::week_plan::{
    MAX_NOTE_CHARS, MAX_SPORT_CHARS, MAX_TEXT_CHARS, WeekPlanPriority, WeekPlanRefusal,
};

/// The most characters a change of words puts in. The words received are
/// never limited.
pub const MAX_INSERTED_CHARS: usize = MAX_NOTE_CHARS;

const DAY_FORMAT: &str = "%Y-%m-%d";

/// A field of a received event the athlete may change in Veloq only.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStandInField")]
pub enum StandInField {
    /// Its days: a span keeps its length.
    Day,
    StartsAt,
    Name,
    Sport,
    /// A race's letter.
    Priority,
    PlannedSeconds,
    PlannedMetres,
    /// Its description, as a splice.
    Words,
    /// Its steps, as the entry's own workout.
    Steps,
}

/// A change of words: where it starts, how many bytes go, the bytes put in,
/// and the hash of the words it was made on. It is laid only on those words.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWordsSplice")]
pub struct WordsSplice {
    /// Unit: byte.
    pub offset: u32,
    /// Unit: byte.
    pub removed: u32,
    pub inserted: String,
    /// The SHA-256 of the words it was made on, as hex.
    pub made_on: String,
}

/// A received event as it stood when the athlete first changed it, less its
/// words, which are only hashed.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStandInBase")]
pub struct StandInBase {
    /// The category as the source named it.
    pub category: String,
    /// Unit: iso_date.
    pub first_day: String,
    /// Inclusive.
    /// Unit: iso_date.
    pub last_day: String,
    /// Local `HH:MM`.
    #[serde(default)]
    pub starts_at: Option<String>,
    #[serde(default)]
    pub sport: String,
    #[serde(default)]
    pub name: String,
    /// Unit: second.
    #[serde(default)]
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    #[serde(default)]
    pub planned_metres: Option<f64>,
    /// The source's planned load.
    /// Unit: tss.
    #[serde(default)]
    pub load: Option<f64>,
    #[serde(default)]
    pub plan_name: Option<String>,
    /// The SHA-256 of its words then, as hex.
    #[serde(default)]
    pub words_hash: Option<String>,
}

/// What the athlete changed or hid of one received event, in Veloq only.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanStandIn")]
pub struct PlanStandIn {
    /// The source's event id.
    pub event_id: String,
    /// The account the event came from.
    pub account_ref: Option<String>,
    pub hidden: bool,
    /// The fields changed. One listed with no value was emptied.
    pub fields: Vec<StandInField>,
    /// Unit: iso_date.
    pub day: Option<String>,
    /// Unit: iso_date.
    pub end_day: Option<String>,
    pub starts_at: Option<String>,
    pub name: Option<String>,
    pub sport: Option<String>,
    pub priority: Option<WeekPlanPriority>,
    /// Unit: second.
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    pub planned_metres: Option<f64>,
    pub words_edit: Option<WordsSplice>,
    /// The entry's own steps, when they were replaced here.
    pub workout: Option<PlanWorkout>,
    pub base: StandInBase,
    /// Unit: epoch_second.
    pub updated_at: f64,
}

/// A change to a received event, in Veloq only. A field left `None` is left
/// as it stands.
#[derive(
    Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStandInChange")]
pub struct StandInChange {
    /// The first day to draw it on. A span keeps its length.
    /// Unit: iso_date.
    #[serde(default)]
    pub day: Option<String>,
    /// Local `HH:MM`.
    #[serde(default)]
    pub starts_at: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub sport: Option<String>,
    #[serde(default)]
    pub priority: Option<WeekPlanPriority>,
    /// Unit: second.
    #[serde(default)]
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    #[serde(default)]
    pub planned_metres: Option<f64>,
    /// The words in full as the athlete left them. Only what differs from the
    /// event's own is kept.
    #[serde(default)]
    pub words: Option<String>,
    /// Steps, as a versioned body, for the entry's own workout.
    #[serde(default)]
    pub steps: Option<String>,
}

/// What a read says of a received entry the athlete changed in Veloq only.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStandInMark")]
pub struct StandInMark {
    pub fields: Vec<StandInField>,
    /// The first day the source holds it on.
    /// Unit: iso_date.
    pub original_day: String,
    /// Whether it is drawn on other days than the source's.
    pub moved: bool,
    /// Whether the source changed the event since it was changed here.
    pub original_changed: bool,
    /// Whether the event itself is not held yet, so it is drawn from what was
    /// kept of it.
    pub drawn_from_base: bool,
}

/// The SHA-256 of a description, as hex.
pub(crate) fn words_hash(words: &str) -> String {
    sha256(&[words.as_bytes()])
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The description of a stored body, empty when it has none.
pub(crate) fn words_of(raw: &str) -> String {
    serde_json::from_str::<Value>(raw)
        .ok()
        .and_then(|event| {
            event
                .get("description")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .unwrap_or_default()
}

/// The splice that turns `held` into `wanted`: the bytes both start with and
/// end with are kept, and only what lies between goes in.
fn splice_of(held: &str, wanted: &str) -> WordsSplice {
    let prefix: usize = held
        .chars()
        .zip(wanted.chars())
        .take_while(|(a, b)| a == b)
        .map(|(a, _)| a.len_utf8())
        .sum();
    let (held_rest, wanted_rest) = (&held[prefix..], &wanted[prefix..]);
    let suffix: usize = held_rest
        .chars()
        .rev()
        .zip(wanted_rest.chars().rev())
        .take_while(|(a, b)| a == b)
        .map(|(a, _)| a.len_utf8())
        .sum();
    WordsSplice {
        offset: prefix as u32,
        removed: (held_rest.len() - suffix) as u32,
        inserted: wanted_rest[..wanted_rest.len() - suffix].to_owned(),
        made_on: words_hash(held),
    }
}

/// The words with the splice laid on, `None` when they are not the words it
/// was made on.
pub fn spliced(held: &str, splice: &WordsSplice) -> Option<String> {
    if words_hash(held) != splice.made_on {
        return None;
    }
    let start = splice.offset as usize;
    let end = start.checked_add(splice.removed as usize)?;
    if end > held.len() || !held.is_char_boundary(start) || !held.is_char_boundary(end) {
        return None;
    }
    let mut out = String::with_capacity(held.len() - (end - start) + splice.inserted.len());
    out.push_str(&held[..start]);
    out.push_str(&splice.inserted);
    out.push_str(&held[end..]);
    Some(out)
}

/// Whether a kind of received event may be changed in Veloq only: a session,
/// a race, a note or a holiday. An illness or injury mark is shown as
/// received, and so is every kind this app only shows.
fn refusal_of(category: &str) -> Option<&'static str> {
    match super::calendar::category(Some(category)).0 {
        FfiPlannedCategory::Workout
        | FfiPlannedCategory::Race
        | FfiPlannedCategory::Note
        | FfiPlannedCategory::Holiday => None,
        FfiPlannedCategory::Ill | FfiPlannedCategory::Injured => {
            Some("an illness or injury mark is shown as received and never changed")
        }
        _ => Some("this kind of entry is shown as received and never changed"),
    }
}

fn base_of(columns: &OfferedColumns, words: &str) -> StandInBase {
    StandInBase {
        category: columns.category.clone().unwrap_or_default(),
        first_day: columns.first_day.clone(),
        last_day: columns.last_day.clone(),
        starts_at: columns.starts_at.clone(),
        sport: columns.sport.clone().unwrap_or_default(),
        name: columns.name.clone().unwrap_or_default(),
        planned_seconds: columns.planned_seconds.map(|s| s as f64),
        planned_metres: columns.planned_metres,
        load: columns.load,
        plan_name: columns.plan_name.clone(),
        words_hash: Some(words_hash(words)),
    }
}

/// Whether the source holds the event otherwise than when it was first
/// changed here. Its words are compared when they are known.
fn changed_there(base: &StandInBase, held: &OfferedColumns, words: Option<&str>) -> bool {
    base.category != held.category.clone().unwrap_or_default()
        || base.first_day != held.first_day
        || base.last_day != held.last_day
        || base.starts_at != held.starts_at
        || base.sport != held.sport.clone().unwrap_or_default()
        || base.name != held.name.clone().unwrap_or_default()
        || base.planned_seconds != held.planned_seconds.map(|s| s as f64)
        || base.planned_metres != held.planned_metres
        || words.is_some_and(|words| base.words_hash.as_deref() != Some(&words_hash(words)))
}

const COLUMNS: &str = "event_id, account_ref, hidden, fields, day, end_day, starts_at, name, \
     sport, priority, planned_seconds, planned_metres, words_edit, workout_id, base, updated_at";

fn row_of(row: &rusqlite::Row<'_>) -> SqlResult<(PlanStandIn, Option<String>)> {
    let json = |index: usize, text: Option<String>| -> SqlResult<Option<Value>> {
        text.map(|text| {
            serde_json::from_str(&text).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    index,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })
        })
        .transpose()
    };
    let fields: Vec<StandInField> = json(3, row.get(3)?)?
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default();
    let words_edit: Option<WordsSplice> =
        json(12, row.get(12)?)?.and_then(|value| serde_json::from_value(value).ok());
    let base: StandInBase = json(14, row.get(14)?)?
        .and_then(|value| serde_json::from_value(value).ok())
        .ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(
                14,
                rusqlite::types::Type::Text,
                "a stand-in's base does not read".into(),
            )
        })?;
    let priority: Option<String> = row.get(9)?;
    Ok((
        PlanStandIn {
            event_id: row.get(0)?,
            account_ref: row.get(1)?,
            hidden: row.get::<_, i64>(2)? != 0,
            fields,
            day: row.get(4)?,
            end_day: row.get(5)?,
            starts_at: row.get(6)?,
            name: row.get(7)?,
            sport: row.get(8)?,
            priority: priority.as_deref().and_then(WeekPlanPriority::parse),
            planned_seconds: row.get::<_, Option<i64>>(10)?.map(|s| s as f64),
            planned_metres: row.get(11)?,
            words_edit,
            workout: None,
            base,
            updated_at: row.get::<_, i64>(15)? as f64,
        },
        row.get(13)?,
    ))
}

fn with_workouts(
    conn: &Connection,
    rows: Vec<(PlanStandIn, Option<String>)>,
) -> SqlResult<Vec<PlanStandIn>> {
    rows.into_iter()
        .map(|(mut stand_in, workout_id)| {
            if let Some(id) = workout_id {
                stand_in.workout = plan_workouts::read(conn, &id)?;
            }
            Ok(stand_in)
        })
        .collect()
}

/// The stand-in of one event, `None` when the athlete changed nothing of it.
pub fn read(conn: &Connection, event_id: &str) -> SqlResult<Option<PlanStandIn>> {
    let row = conn
        .prepare_cached(&format!(
            "SELECT {COLUMNS} FROM plan_stand_ins WHERE event_id = ?1"
        ))?
        .query_row([event_id], row_of)
        .optional()?;
    Ok(with_workouts(conn, row.into_iter().collect())?.pop())
}

/// The stand-ins a window of days needs: those of the events `listed`, and
/// those drawn on any day of it, moved there or not yet held.
fn in_window(
    conn: &Connection,
    first: &str,
    last: &str,
    listed: &[String],
) -> SqlResult<HashMap<String, PlanStandIn>> {
    let ids = serde_json::to_string(listed).unwrap_or_else(|_| "[]".to_owned());
    let sql = format!(
        "SELECT {COLUMNS} FROM plan_stand_ins WHERE event_id IN (SELECT value FROM json_each(:ids))
         UNION SELECT {COLUMNS} FROM plan_stand_ins
           WHERE day IS NOT NULL AND day BETWEEN :first AND :last
         UNION SELECT {COLUMNS} FROM plan_stand_ins
           WHERE day IS NULL AND base_day BETWEEN :first AND :last
         UNION SELECT {COLUMNS} FROM plan_stand_ins
           WHERE COALESCE(end_day, base_last_day) > COALESCE(day, base_day)
             AND COALESCE(end_day, base_last_day) >= :first
             AND COALESCE(day, base_day) < :first"
    );
    let rows = conn
        .prepare_cached(&sql)?
        .query_map(
            named_params! { ":ids": ids, ":first": first, ":last": last },
            row_of,
        )?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(with_workouts(conn, rows)?
        .into_iter()
        .map(|stand_in| (stand_in.event_id.clone(), stand_in))
        .collect())
}

/// Whether a stand-in whose event is not held is drawn for the account the
/// calendar names now: one of another account is kept and not drawn.
fn drawn_for(stand_in: &PlanStandIn, account: Option<&str>) -> bool {
    match (stand_in.account_ref.as_deref(), account) {
        (Some(mine), Some(now)) => mine == now,
        _ => true,
    }
}

impl PlanStandIn {
    fn has(&self, field: StandInField) -> bool {
        self.fields.contains(&field)
    }

    /// Whether it holds a change a calendar can take: shown, and changing
    /// more than steps, which live inside the words there.
    pub(crate) fn may_go(&self) -> bool {
        !self.hidden
            && self
                .fields
                .iter()
                .any(|field| *field != StandInField::Steps)
    }

    /// The days it is drawn on: the athlete's, else the event's own.
    fn days(&self, first: &str, last: &str) -> (String, String) {
        match (&self.day, self.has(StandInField::Day)) {
            (Some(day), true) => (
                day.clone(),
                self.end_day.clone().unwrap_or_else(|| day.clone()),
            ),
            _ => (first.to_owned(), last.to_owned()),
        }
    }

    fn mark(&self, original_day: &str, changed_there: bool, from_base: bool) -> StandInMark {
        StandInMark {
            fields: self.fields.clone(),
            original_day: original_day.to_owned(),
            moved: self.has(StandInField::Day),
            original_changed: changed_there,
            drawn_from_base: from_base,
        }
    }
}

/// The event's columns as the athlete left them, with what a read says of
/// it, or `None` when it is hidden or not drawn on any day of the window.
fn lay_on_columns(
    mut row: OfferedColumns,
    stand_in: &PlanStandIn,
    window: (&str, &str),
    from_base: bool,
) -> Option<(OfferedColumns, StandInMark)> {
    if stand_in.hidden {
        return None;
    }
    let mark = stand_in.mark(
        &row.first_day,
        !from_base && changed_there(&stand_in.base, &row, None),
        from_base,
    );
    let (from, to) = stand_in.days(&row.first_day, &row.last_day);
    if to.as_str() < window.0 || from.as_str() > window.1 {
        return None;
    }
    row.first_day = from;
    row.last_day = to;
    if stand_in.has(StandInField::StartsAt) {
        row.starts_at.clone_from(&stand_in.starts_at);
    }
    if stand_in.has(StandInField::Name) {
        row.name.clone_from(&stand_in.name);
    }
    if stand_in.has(StandInField::Sport) {
        row.sport.clone_from(&stand_in.sport);
    }
    if let (true, Some(priority)) = (stand_in.has(StandInField::Priority), stand_in.priority) {
        row.category = Some(format!("RACE_{}", priority.stored()));
    }
    if stand_in.has(StandInField::PlannedSeconds) {
        row.planned_seconds = stand_in.planned_seconds.map(|s| s.round() as i64);
    }
    if stand_in.has(StandInField::PlannedMetres) {
        row.planned_metres = stand_in.planned_metres;
    }
    Some((row, mark))
}

/// The columns an event not held yet is drawn from: what was kept of it.
fn columns_of_base(stand_in: &PlanStandIn) -> OfferedColumns {
    let base = &stand_in.base;
    OfferedColumns {
        event_id: stand_in.event_id.clone(),
        first_day: base.first_day.clone(),
        last_day: base.last_day.clone(),
        starts_at: base.starts_at.clone(),
        for_week: false,
        category: Some(base.category.clone()),
        sport: Some(base.sport.clone()),
        name: Some(base.name.clone()),
        plan_name: base.plan_name.clone(),
        planned_seconds: base.planned_seconds.map(|s| s.round() as i64),
        planned_metres: base.planned_metres,
        load: base.load,
        target_seconds: None,
        target_metres: None,
        target_load: None,
        availability: None,
        paired_ref: None,
    }
}

/// The offered events of a window, as the week builder reads them, with the
/// athlete's changes laid on: a hidden one left out, a moved one on its new
/// days, and one not held yet drawn from what was kept of it.
pub(crate) fn over_columns(
    conn: &Connection,
    offer: &Offer,
    mut rows: Vec<OfferedColumns>,
    first: &str,
    last: &str,
) -> SqlResult<Vec<(OfferedColumns, Option<StandInMark>)>> {
    let listed: Vec<String> = rows.iter().map(|row| row.event_id.clone()).collect();
    let stand_ins = in_window(conn, first, last, &listed)?;
    if stand_ins.is_empty() {
        return Ok(rows.into_iter().map(|row| (row, None)).collect());
    }
    let listed: HashSet<String> = listed.into_iter().collect();
    let elsewhere: Vec<String> = stand_ins
        .keys()
        .filter(|id| !listed.contains(*id))
        .cloned()
        .collect();
    rows.extend(offer.columns_of_ids(conn, &elsewhere)?);
    let read: HashSet<&str> = rows.iter().map(|row| row.event_id.as_str()).collect();
    let unread: Vec<String> = elsewhere
        .iter()
        .filter(|id| !read.contains(id.as_str()))
        .cloned()
        .collect();
    let held = super::calendar_store::held_ids(conn, &unread)?;
    let mut drawn = Vec::with_capacity(rows.len());
    for row in rows {
        match stand_ins.get(&row.event_id) {
            None => drawn.push((row, None)),
            Some(stand_in) => {
                if let Some((row, mark)) = lay_on_columns(row, stand_in, (first, last), false) {
                    drawn.push((row, Some(mark)));
                }
            }
        }
    }
    for id in unread.iter().filter(|id| !held.contains(*id)) {
        let stand_in = &stand_ins[id];
        if !drawn_for(stand_in, offer.account()) {
            continue;
        }
        if let Some((row, mark)) =
            lay_on_columns(columns_of_base(stand_in), stand_in, (first, last), true)
        {
            drawn.push((row, Some(mark)));
        }
    }
    Ok(drawn)
}

/// The offered bodies of a window, each with its stand-in, the ones moved into
/// it added; and the stand-ins of events not held yet that are drawn in it.
/// Laying the change on is [`lay_on_event`]'s, once the body is read.
pub(crate) fn over_bodies(
    conn: &Connection,
    offer: &Offer,
    mut rows: Vec<Offered>,
    first: &str,
    last: &str,
) -> SqlResult<(Vec<(Offered, Option<PlanStandIn>)>, Vec<PlanStandIn>)> {
    let id_of = |row: &Offered| -> Option<String> {
        let event: Value = serde_json::from_str(&row.raw).ok()?;
        let id = event.get("id")?;
        id.as_f64()
            .or_else(|| id.as_str().and_then(|s| s.parse::<f64>().ok()))
            .map(|id| format!("{id}"))
    };
    let listed: Vec<String> = rows.iter().filter_map(id_of).collect();
    let mut stand_ins = in_window(conn, first, last, &listed)?;
    if stand_ins.is_empty() {
        return Ok((
            rows.into_iter().map(|row| (row, None)).collect(),
            Vec::new(),
        ));
    }
    let listed: HashSet<String> = listed.into_iter().collect();
    let elsewhere: Vec<String> = stand_ins
        .keys()
        .filter(|id| !listed.contains(*id))
        .cloned()
        .collect();
    rows.extend(offer.touching_ids(conn, &elsewhere)?);
    let mut with = Vec::with_capacity(rows.len());
    for row in rows {
        let stand_in = id_of(&row).and_then(|id| stand_ins.remove(&id));
        with.push((row, stand_in));
    }
    let unread: Vec<String> = elsewhere
        .into_iter()
        .filter(|id| stand_ins.contains_key(id))
        .collect();
    let held = super::calendar_store::held_ids(conn, &unread)?;
    let from_base = unread
        .into_iter()
        .filter(|id| !held.contains(id))
        .filter_map(|id| stand_ins.remove(&id))
        .filter(|stand_in| !stand_in.hidden && drawn_for(stand_in, offer.account()))
        .filter(|stand_in| {
            let (from, to) = stand_in.days(&stand_in.base.first_day, &stand_in.base.last_day);
            to.as_str() >= first && from.as_str() <= last
        })
        .collect();
    Ok((with, from_base))
}

/// Lay a stand-in on an event read from its body, whose words are `words`.
/// Answers whether it is drawn in the window: not when hidden, nor when moved
/// off every day of it. Replaced steps are the caller's to draw, from
/// [`PlanStandIn::workout`].
pub(crate) fn lay_on_event(
    event: &mut super::calendar::FfiPlannedEvent,
    stand_in: &PlanStandIn,
    words: Option<&str>,
    window: (&str, &str),
) -> bool {
    if stand_in.hidden {
        return false;
    }
    let from_base = words.is_none();
    let held = OfferedColumns {
        event_id: stand_in.event_id.clone(),
        first_day: event.day.clone(),
        last_day: event.last_day.clone(),
        starts_at: event.starts_at.clone(),
        for_week: event.for_week,
        category: event.source_category.clone(),
        sport: Some(event.sport.clone()),
        name: Some(event.name.clone()),
        plan_name: event.plan_name.clone(),
        planned_seconds: event.moving_time.map(|s| s.round() as i64),
        planned_metres: event.distance,
        load: event.training_load,
        target_seconds: None,
        target_metres: None,
        target_load: None,
        availability: None,
        paired_ref: None,
    };
    let mut there = !from_base && changed_there(&stand_in.base, &held, words);
    let (from, to) = stand_in.days(&event.day, &event.last_day);
    if to.as_str() < window.0 || from.as_str() > window.1 {
        return false;
    }
    let original_day = event.day.clone();
    event.day = from;
    event.last_day = to;
    if stand_in.has(StandInField::StartsAt) {
        event.starts_at.clone_from(&stand_in.starts_at);
    }
    if stand_in.has(StandInField::Name) {
        event.name = stand_in.name.clone().unwrap_or_default();
    }
    if stand_in.has(StandInField::Sport) {
        event.sport = stand_in.sport.clone().unwrap_or_default();
    }
    if let (true, Some(priority)) = (stand_in.has(StandInField::Priority), stand_in.priority) {
        let category = format!("RACE_{}", priority.stored());
        let (kind, level) = super::calendar::category(Some(category.as_str()));
        event.category = kind;
        event.race_level = level;
    }
    if stand_in.has(StandInField::PlannedSeconds) {
        event.moving_time = stand_in.planned_seconds;
    }
    if stand_in.has(StandInField::PlannedMetres) {
        event.distance = stand_in.planned_metres;
    }
    if let (Some(words), Some(splice)) = (words, &stand_in.words_edit) {
        match spliced(words, splice) {
            Some(text) => event.description = Some(text).filter(|t| !t.trim().is_empty()),
            // Words changed there since: theirs are drawn, and the sheet says so.
            None => there = true,
        }
    }
    event.changed_here = Some(stand_in.mark(&original_day, there, from_base));
    true
}

fn day_after(day: &str, days: i64) -> Result<String, String> {
    let date = chrono::NaiveDate::parse_from_str(day.trim(), DAY_FORMAT)
        .map_err(|_| format!("{day} is not a day"))?;
    Ok((date + chrono::Duration::days(days))
        .format(DAY_FORMAT)
        .to_string())
}

fn days_between(from: &str, to: &str) -> Result<i64, String> {
    let parse = |day: &str| {
        chrono::NaiveDate::parse_from_str(day.trim(), DAY_FORMAT)
            .map_err(|_| format!("{day} is not a day"))
    };
    Ok((parse(to)? - parse(from)?).num_days())
}

fn words_checked(value: &str, max: usize, what: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() {
        return Err(format!("{what} cannot be empty"));
    }
    if value.chars().count() > max {
        return Err(format!("{what} holds at most {max} characters"));
    }
    Ok(value.to_owned())
}

fn positive(value: f64, what: &str) -> Result<f64, String> {
    if value.is_finite() && value > 0.0 {
        Ok(value)
    } else {
        Err(format!("{what} is more than nothing"))
    }
}

/// The event as a stand-in is made on: its columns, words and account, or
/// what an earlier change kept of it when it is not held.
struct Made {
    held: Option<(OfferedColumns, String)>,
    account: Option<String>,
    base: StandInBase,
}

fn made_on(
    conn: &Connection,
    event_id: &str,
    before: Option<&PlanStandIn>,
) -> Result<Made, WeekPlanRefusal> {
    let held = super::calendar_store::held_event(conn, event_id).map_err(|e| e.to_string())?;
    let (held, account) = match held {
        Some((raw, columns, account)) => (Some((columns, words_of(&raw))), account),
        None => (None, None),
    };
    let base = match (before, &held) {
        (Some(before), _) => before.base.clone(),
        (None, Some((columns, words))) => base_of(columns, words),
        (None, None) => return Err("that event is not held".into()),
    };
    let category = held
        .as_ref()
        .and_then(|(columns, _)| columns.category.clone())
        .unwrap_or_else(|| base.category.clone());
    if let Some(refusal) = refusal_of(&category) {
        return Err(refusal.into());
    }
    let account = account
        .or_else(|| before.and_then(|b| b.account_ref.clone()))
        .or(super::calendar_store::calendar_account(conn).map_err(|e| e.to_string())?);
    Ok(Made {
        held,
        account,
        base,
    })
}

fn fresh(event_id: &str, made: &Made) -> PlanStandIn {
    PlanStandIn {
        event_id: event_id.to_owned(),
        account_ref: made.account.clone(),
        hidden: false,
        fields: Vec::new(),
        day: None,
        end_day: None,
        starts_at: None,
        name: None,
        sport: None,
        priority: None,
        planned_seconds: None,
        planned_metres: None,
        words_edit: None,
        workout: None,
        base: made.base.clone(),
        updated_at: 0.0,
    }
}

fn mark_field(stand_in: &mut PlanStandIn, field: StandInField, changed: bool) {
    stand_in.fields.retain(|f| *f != field);
    if changed {
        stand_in.fields.push(field);
    }
}

/// Write a stand-in as given, or take its row away when it changes nothing.
fn store(conn: &Connection, stand_in: &PlanStandIn) -> Result<(), String> {
    if !stand_in.hidden && stand_in.fields.is_empty() {
        conn.execute(
            "DELETE FROM plan_stand_ins WHERE event_id = ?1",
            [&stand_in.event_id],
        )
        .map_err(|e| e.to_string())?;
        return Ok(());
    }
    conn.execute(
        "INSERT INTO plan_stand_ins (event_id, account_ref, hidden, fields, day, end_day,
             starts_at, name, sport, priority, planned_seconds, planned_metres, words_edit,
             workout_id, base, base_day, base_last_day, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
         ON CONFLICT (event_id) DO UPDATE SET
             account_ref = excluded.account_ref, hidden = excluded.hidden,
             fields = excluded.fields, day = excluded.day, end_day = excluded.end_day,
             starts_at = excluded.starts_at, name = excluded.name, sport = excluded.sport,
             priority = excluded.priority, planned_seconds = excluded.planned_seconds,
             planned_metres = excluded.planned_metres, words_edit = excluded.words_edit,
             workout_id = excluded.workout_id, base = excluded.base,
             base_day = excluded.base_day, base_last_day = excluded.base_last_day,
             updated_at = excluded.updated_at",
        params![
            stand_in.event_id,
            stand_in.account_ref,
            i64::from(stand_in.hidden),
            json(&stand_in.fields),
            stand_in.day,
            stand_in.end_day,
            stand_in.starts_at,
            stand_in.name,
            stand_in.sport,
            stand_in.priority.map(WeekPlanPriority::stored),
            stand_in.planned_seconds.map(|s| s.round() as i64),
            stand_in.planned_metres,
            stand_in.words_edit.as_ref().map(|splice| json(splice)),
            stand_in.workout.as_ref().map(|w| w.id.clone()),
            json(&stand_in.base),
            stand_in.base.first_day,
            stand_in.base.last_day,
            stand_in.updated_at as i64,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// A stored JSON column, each a type this module owns.
fn json<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "null".to_owned())
}

/// Change a received event in Veloq only, inside the caller's transaction.
/// Answers it as it stood before, and as it stands after: `None` for no row.
/// A field set back to the event's own is no longer changed, and a stand-in
/// left changing nothing goes.
pub(crate) fn change(
    conn: &Connection,
    event_id: &str,
    change: &StandInChange,
    restore: &[StandInField],
    now: i64,
) -> Result<(Option<PlanStandIn>, Option<PlanStandIn>), WeekPlanRefusal> {
    let before = read(conn, event_id).map_err(|e| e.to_string())?;
    let made = made_on(conn, event_id, before.as_ref())?;
    let mut next = before.clone().unwrap_or_else(|| fresh(event_id, &made));
    let (own_first, own_last, own) = match &made.held {
        Some((columns, _)) => (
            columns.first_day.clone(),
            columns.last_day.clone(),
            columns.clone(),
        ),
        None => (
            made.base.first_day.clone(),
            made.base.last_day.clone(),
            columns_of_base(&next),
        ),
    };

    if let Some(day) = &change.day {
        let shift = days_between(&own_first, day)?;
        next.day = Some(day_after(&own_first, shift)?);
        next.end_day = (own_last != own_first)
            .then(|| day_after(&own_last, shift))
            .transpose()?;
        mark_field(&mut next, StandInField::Day, shift != 0);
        if shift == 0 {
            (next.day, next.end_day) = (None, None);
        }
    }
    if let Some(starts_at) = &change.starts_at {
        let at = chrono::NaiveTime::parse_from_str(starts_at.trim(), "%H:%M")
            .map_err(|_| format!("{starts_at} is not a time of day"))?
            .format("%H:%M")
            .to_string();
        mark_field(
            &mut next,
            StandInField::StartsAt,
            own.starts_at.as_deref() != Some(at.as_str()),
        );
        next.starts_at = Some(at);
    }
    if let Some(name) = &change.name {
        let name = words_checked(name, MAX_TEXT_CHARS, "a name")?;
        mark_field(
            &mut next,
            StandInField::Name,
            own.name.as_deref() != Some(name.as_str()),
        );
        next.name = Some(name);
    }
    if let Some(sport) = &change.sport {
        let sport = words_checked(sport, MAX_SPORT_CHARS, "a sport")?;
        mark_field(
            &mut next,
            StandInField::Sport,
            own.sport.as_deref() != Some(sport.as_str()),
        );
        next.sport = Some(sport);
    }
    if let Some(priority) = change.priority {
        let race = super::calendar::category(own.category.as_deref()).0 == FfiPlannedCategory::Race;
        if !race {
            return Err("only a race has a letter".into());
        }
        let own_letter = own
            .category
            .as_deref()
            .and_then(|c| c.strip_prefix("RACE_"));
        mark_field(
            &mut next,
            StandInField::Priority,
            own_letter != Some(priority.stored()),
        );
        next.priority = Some(priority);
    }
    if let Some(seconds) = change.planned_seconds {
        let seconds = positive(seconds, "a planned time")?.round();
        mark_field(
            &mut next,
            StandInField::PlannedSeconds,
            own.planned_seconds.map(|s| s as f64) != Some(seconds),
        );
        next.planned_seconds = Some(seconds);
    }
    if let Some(metres) = change.planned_metres {
        let metres = positive(metres, "a planned distance")?;
        mark_field(
            &mut next,
            StandInField::PlannedMetres,
            own.planned_metres != Some(metres),
        );
        next.planned_metres = Some(metres);
    }
    if let Some(wanted) = &change.words {
        let Some((_, words)) = &made.held else {
            return Err("its words are not held yet".into());
        };
        let splice = splice_of(words, wanted);
        if splice.inserted.chars().count() > MAX_INSERTED_CHARS {
            return Err(
                format!("the words put in hold at most {MAX_INSERTED_CHARS} characters").into(),
            );
        }
        let same = splice.removed == 0 && splice.inserted.is_empty();
        mark_field(&mut next, StandInField::Words, !same);
        next.words_edit = (!same).then_some(splice);
    }
    if let Some(body) = &change.steps {
        let sport = next
            .sport
            .clone()
            .filter(|_| next.has(StandInField::Sport))
            .or_else(|| own.sport.clone())
            .unwrap_or_default();
        if super::plan_steps::endurance_sport(&sport).is_none() {
            return Err("only a run, ride or swim holds steps".into());
        }
        let workout = plan_workouts::write_steps(conn, &sport, "", body, now)?;
        if let Some(old) = next.workout.replace(workout) {
            plan_workouts::remove(conn, &old.id).map_err(|e| e.to_string())?;
        }
        mark_field(&mut next, StandInField::Steps, true);
    }
    for field in restore {
        clear_field(conn, &mut next, *field)?;
    }
    next.updated_at = now as f64;
    store(conn, &next)?;
    let after = read(conn, event_id).map_err(|e| e.to_string())?;
    Ok((before, after))
}

/// Take one field's change off a stand-in, its own workout with its steps.
fn clear_field(
    conn: &Connection,
    stand_in: &mut PlanStandIn,
    field: StandInField,
) -> Result<(), String> {
    mark_field(stand_in, field, false);
    match field {
        StandInField::Day => (stand_in.day, stand_in.end_day) = (None, None),
        StandInField::StartsAt => stand_in.starts_at = None,
        StandInField::Name => stand_in.name = None,
        StandInField::Sport => stand_in.sport = None,
        StandInField::Priority => stand_in.priority = None,
        StandInField::PlannedSeconds => stand_in.planned_seconds = None,
        StandInField::PlannedMetres => stand_in.planned_metres = None,
        StandInField::Words => stand_in.words_edit = None,
        StandInField::Steps => {
            if let Some(old) = stand_in.workout.take() {
                plan_workouts::remove(conn, &old.id).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// Take the base again from the event as held now, so what the athlete
/// changed is laid over the event as it stands there.
fn rebase(conn: &Connection, stand_in: &mut PlanStandIn) -> Result<(), String> {
    let held =
        super::calendar_store::held_event(conn, &stand_in.event_id).map_err(|e| e.to_string())?;
    if let Some((raw, columns, _)) = held {
        stand_in.base = base_of(&columns, &words_of(&raw));
    }
    Ok(())
}

/// Keep only `keep` of what the athlete changed of an event, inside the
/// caller's transaction: the rest now stands there as they asked. The base
/// is taken again from the event as held, so a kept field is laid over the
/// event as it stands. Nothing kept takes the row away.
pub(crate) fn keep_only(
    conn: &Connection,
    event_id: &str,
    keep: &[StandInField],
) -> Result<(), String> {
    let Some(mut next) = read(conn, event_id).map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let dropped: Vec<StandInField> = next
        .fields
        .iter()
        .copied()
        .filter(|field| !keep.contains(field))
        .collect();
    for field in dropped {
        clear_field(conn, &mut next, field)?;
    }
    rebase(conn, &mut next)?;
    store(conn, &next)
}

/// "Keep mine" on a change made there since: the event as it stands now is
/// what the athlete's change is laid on, so the change goes over it, inside
/// the caller's transaction. Words changed there still stay, since their
/// splice was made on other words.
pub(crate) fn keep_mine(conn: &Connection, event_id: &str, now: i64) -> Result<(), String> {
    let Some(mut next) = read(conn, event_id).map_err(|e| e.to_string())? else {
        return Err("nothing of that event was changed in Veloq".into());
    };
    rebase(conn, &mut next)?;
    next.updated_at = now as f64;
    store(conn, &next)
}

/// Hide a received event in Veloq, inside the caller's transaction. What the
/// athlete changed of it stays, so the same Undo brings it back as it was.
pub(crate) fn hide(
    conn: &Connection,
    event_id: &str,
    now: i64,
) -> Result<(Option<PlanStandIn>, Option<PlanStandIn>), WeekPlanRefusal> {
    let before = read(conn, event_id).map_err(|e| e.to_string())?;
    let made = made_on(conn, event_id, before.as_ref())?;
    let mut next = before.clone().unwrap_or_else(|| fresh(event_id, &made));
    next.hidden = true;
    next.updated_at = now as f64;
    store(conn, &next)?;
    Ok((before, read(conn, event_id).map_err(|e| e.to_string())?))
}

/// Draw a hidden received event again, inside the caller's transaction. What
/// the athlete changed of it stays.
pub(crate) fn unhide(conn: &Connection, event_id: &str) -> Result<(), String> {
    let Some(mut next) = read(conn, event_id).map_err(|e| e.to_string())? else {
        return Ok(());
    };
    if next.hidden {
        next.hidden = false;
        store(conn, &next)?;
    }
    Ok(())
}

/// Take every change of a received event away, so it reads as the source
/// holds it, inside the caller's transaction.
pub(crate) fn use_original(
    conn: &Connection,
    event_id: &str,
) -> Result<(Option<PlanStandIn>, Option<PlanStandIn>), WeekPlanRefusal> {
    let Some(before) = read(conn, event_id).map_err(|e| e.to_string())? else {
        return Err("nothing of that event was changed in Veloq".into());
    };
    conn.execute("DELETE FROM plan_stand_ins WHERE event_id = ?1", [event_id])
        .map_err(|e| e.to_string())?;
    if let Some(workout) = &before.workout {
        plan_workouts::remove(conn, &workout.id).map_err(|e| e.to_string())?;
    }
    Ok((Some(before), None))
}

/// Put an event's stand-in back as a change's `before` held it: `None` takes
/// its row away. Its own workout comes back under its id.
pub(crate) fn put_back(
    conn: &Connection,
    event_id: &str,
    was: Option<&PlanStandIn>,
) -> Result<(), String> {
    let now = read(conn, event_id).map_err(|e| e.to_string())?;
    if let Some(workout) = now.as_ref().and_then(|n| n.workout.as_ref()) {
        let kept = was
            .and_then(|w| w.workout.as_ref())
            .is_some_and(|w| w.id == workout.id);
        if !kept {
            plan_workouts::remove(conn, &workout.id).map_err(|e| e.to_string())?;
        }
    }
    match was {
        None => {
            conn.execute("DELETE FROM plan_stand_ins WHERE event_id = ?1", [event_id])
                .map_err(|e| e.to_string())?;
        }
        Some(was) => {
            if let Some(workout) = &was.workout {
                plan_workouts::put(conn, workout).map_err(|e| e.to_string())?;
            }
            store(conn, was)?;
        }
    }
    Ok(())
}

/// Place a stand-in a backup carried, inside the restore's transaction. The
/// one held here wins. `workout` is its own workout as the backup carried it.
/// Answers whether the row is done with: a row this build cannot read, or one
/// a health mark would hold, is dropped as placed.
pub(crate) fn place(
    conn: &Connection,
    values: &serde_json::Map<String, Value>,
    workout: Option<PlanWorkout>,
) -> Result<bool, String> {
    let text = |key: &str| values.get(key).and_then(Value::as_str).map(str::to_owned);
    let Some(event_id) = text("event_id") else {
        return Ok(true);
    };
    if read(conn, &event_id).map_err(|e| e.to_string())?.is_some() {
        return Ok(true);
    }
    let parsed = |key: &str| text(key).and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let Some(base) = parsed("base").and_then(|v| serde_json::from_value::<StandInBase>(v).ok())
    else {
        return Ok(true);
    };
    if refusal_of(&base.category).is_some() {
        return Ok(true);
    }
    let workout = match workout {
        Some(mut workout) => {
            // An entry owns its row, so an id already held here is minted anew.
            if plan_workouts::read(conn, &workout.id)
                .map_err(|e| e.to_string())?
                .is_some()
            {
                workout.id = plan_workouts::mint_id();
            }
            plan_workouts::put(conn, &workout).map_err(|e| e.to_string())?;
            Some(workout)
        }
        None => None,
    };
    let mut fields: Vec<StandInField> = parsed("fields")
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    if workout.is_none() {
        fields.retain(|f| *f != StandInField::Steps);
    }
    let stand_in = PlanStandIn {
        event_id,
        account_ref: text("account_ref"),
        hidden: values.get("hidden").and_then(Value::as_i64).unwrap_or(0) != 0,
        fields,
        day: text("day"),
        end_day: text("end_day"),
        starts_at: text("starts_at"),
        name: text("name"),
        sport: text("sport"),
        priority: text("priority")
            .as_deref()
            .and_then(WeekPlanPriority::parse),
        planned_seconds: values.get("planned_seconds").and_then(Value::as_f64),
        planned_metres: values.get("planned_metres").and_then(Value::as_f64),
        words_edit: parsed("words_edit").and_then(|v| serde_json::from_value(v).ok()),
        workout,
        base,
        updated_at: values
            .get("updated_at")
            .and_then(Value::as_i64)
            .unwrap_or(0) as f64,
    };
    store(conn, &stand_in)?;
    Ok(true)
}
