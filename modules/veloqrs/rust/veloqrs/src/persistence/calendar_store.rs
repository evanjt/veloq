//! The received calendar events, `calendar_event_bodies`: the one owner of
//! the table.
//!
//! Each row keeps the body the source sent and typed columns read from it by
//! [`read`], stamped with [`READER_VERSION`]. A store writes only the rows
//! that differ, an upgrade and a restore fill the columns through the same
//! reader, and a row an older reader filled is filled again in batches. Every
//! read for the screens goes through one offered filter.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, named_params, params};
use serde_json::Value;

/// The table this module owns.
pub(crate) const TABLE: &str = "calendar_event_bodies";

/// The version of [`read`]. A change to what the reader fills raises it, and
/// every row stamped below it is filled again.
pub(crate) const READER_VERSION: i64 = 1;

/// The rows a refill pass fills at once, so one write stays short.
pub(crate) const REFILL_BATCH: usize = 200;

/// The typed facts one body holds. Every field is `None` when the body does
/// not say it, or does not parse.
#[derive(Debug, Default, Clone, PartialEq)]
pub(crate) struct EventColumns {
    pub(crate) remote_updated: Option<String>,
    pub(crate) calendar_id: Option<i64>,
    pub(crate) external_id: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) sport: Option<String>,
    pub(crate) name: Option<String>,
    pub(crate) plan_name: Option<String>,
    pub(crate) days: Option<EventDays>,
    pub(crate) for_week: Option<bool>,
    pub(crate) hidden: Option<bool>,
    pub(crate) planned_seconds: Option<i64>,
    pub(crate) planned_metres: Option<f64>,
    pub(crate) load: Option<f64>,
    pub(crate) target_seconds: Option<i64>,
    pub(crate) target_metres: Option<f64>,
    pub(crate) target_load: Option<f64>,
    pub(crate) availability: Option<String>,
    pub(crate) max_training_seconds: Option<i64>,
    pub(crate) paired_ref: Option<String>,
}

/// The local days an event covers, both inclusive, and its local start time
/// when it has one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct EventDays {
    pub(crate) first_day: String,
    pub(crate) last_day: String,
    pub(crate) starts_at: Option<String>,
}

fn local_stamp(stamp: &str) -> Option<chrono::NaiveDateTime> {
    let trimmed = stamp.split('.').next().unwrap_or(stamp);
    chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S")
        .ok()
        .or_else(|| {
            chrono::NaiveDate::parse_from_str(trimmed.get(..10)?, "%Y-%m-%d")
                .ok()?
                .and_hms_opt(0, 0, 0)
        })
}

/// The days an event covers, read from its local start and end as the source
/// wrote them, with no zone applied. A start at midnight is the day alone. An
/// end missing, or on or before the start, makes one day. An end at midnight
/// on a later date is exclusive, so the last day is the one before it. An end
/// with a time is its own day. `None` when the start is missing or unreadable.
pub(crate) fn event_days(start: Option<&str>, end: Option<&str>) -> Option<EventDays> {
    let start = local_stamp(start?)?;
    let midnight = chrono::NaiveTime::MIN;
    let first = start.date();
    let last = match end.and_then(local_stamp) {
        Some(end) if end > start => {
            if end.time() == midnight {
                (end.date() - chrono::Duration::days(1)).max(first)
            } else {
                end.date()
            }
        }
        _ => first,
    };
    Some(EventDays {
        first_day: first.to_string(),
        last_day: last.to_string(),
        starts_at: (start.time() != midnight).then(|| start.format("%H:%M").to_string()),
    })
}

fn text(event: &Value, key: &str) -> Option<String> {
    match event.get(key)? {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn number(event: &Value, key: &str) -> Option<f64> {
    event
        .get(key)
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
}

fn whole(event: &Value, key: &str) -> Option<i64> {
    number(event, key).map(|v| v.round() as i64)
}

/// The typed columns of one stored body. A body that does not parse answers
/// every column empty, and is kept as it is.
pub(crate) fn read(raw: &str) -> EventColumns {
    let Ok(event) = serde_json::from_str::<Value>(raw) else {
        return EventColumns::default();
    };
    if !event.is_object() {
        return EventColumns::default();
    }
    let start = event.get("start_date_local").and_then(Value::as_str);
    let end = event.get("end_date_local").and_then(Value::as_str);
    EventColumns {
        remote_updated: text(&event, "updated"),
        calendar_id: whole(&event, "calendar_id"),
        external_id: text(&event, "external_id").filter(|id| !id.is_empty()),
        category: text(&event, "category"),
        sport: text(&event, "type"),
        name: text(&event, "name"),
        plan_name: text(&event, "plan_name"),
        days: event_days(start, end),
        for_week: event.get("for_week").and_then(Value::as_bool),
        hidden: event.get("hide_from_athlete").and_then(Value::as_bool),
        planned_seconds: whole(&event, "moving_time"),
        planned_metres: number(&event, "distance"),
        load: number(&event, "icu_training_load"),
        target_seconds: whole(&event, "time_target"),
        target_metres: number(&event, "distance_target"),
        target_load: number(&event, "load_target"),
        availability: text(&event, "training_availability"),
        max_training_seconds: whole(&event, "max_training_time"),
        paired_ref: super::calendar::paired_activity_id(event.get("paired_activity_id")),
    }
}

/// Write `columns` and the reader's version to the row of `event_id`.
fn fill(conn: &Connection, event_id: &str, columns: &EventColumns, version: i64) -> SqlResult<()> {
    let days = columns.days.as_ref();
    conn.prepare_cached(
        "UPDATE calendar_event_bodies SET
            reader_version = ?2, remote_updated = ?3, calendar_id = ?4, external_id = ?5,
            category = ?6, sport = ?7, name = ?8, plan_name = ?9,
            first_day = ?10, last_day = ?11, starts_at = ?12, for_week = ?13, hidden = ?14,
            planned_seconds = ?15, planned_metres = ?16, load = ?17,
            target_seconds = ?18, target_metres = ?19, target_load = ?20,
            availability = ?21, max_training_seconds = ?22, paired_ref = ?23
         WHERE event_id = ?1",
    )?
    .execute(params![
        event_id,
        version,
        columns.remote_updated,
        columns.calendar_id,
        columns.external_id,
        columns.category,
        columns.sport,
        columns.name,
        columns.plan_name,
        days.map(|d| d.first_day.as_str()),
        days.map(|d| d.last_day.as_str()),
        days.and_then(|d| d.starts_at.as_deref()),
        columns.for_week,
        columns.hidden,
        columns.planned_seconds,
        columns.planned_metres,
        columns.load,
        columns.target_seconds,
        columns.target_metres,
        columns.target_load,
        columns.availability,
        columns.max_training_seconds,
        columns.paired_ref,
    ])?;
    Ok(())
}

/// The account the library's calendar source names now, or `None` when no
/// source that supplies the calendar names one.
pub(crate) fn calendar_account(conn: &Connection) -> SqlResult<Option<String>> {
    use crate::persistence::library::capabilities::{FfiDataKind, suppliers_of};
    for source in suppliers_of(FfiDataKind::Calendar) {
        let account: Option<String> = conn
            .prepare_cached("SELECT account_ref FROM library_sources WHERE kind = ?1")?
            .query_row([source.as_str()], |row| row.get(0))
            .optional()?
            .flatten();
        if let Some(account) = account.filter(|a| !a.trim().is_empty()) {
            return Ok(Some(account));
        }
    }
    Ok(None)
}

/// What a write of received events is refused with when the source the
/// answer came from no longer holds the calendar.
const OTHER_ACCOUNT: &str = "the calendar source holds another account";

/// Refuse a write of what `sent` answered while the calendar source names
/// another account, as a sign-in to another account during a fetch leaves it.
/// A source that names no account, and an answer that names none, are not
/// refused. Called inside the write's transaction, so no switch lands between
/// the check and the write.
pub(crate) fn refuse_other_account(conn: &Connection, sent: Option<&str>) -> SqlResult<()> {
    let sent = sent.map(str::trim).filter(|a| !a.is_empty());
    match (sent, calendar_account(conn)?) {
        (Some(sent), Some(held)) if sent != held => Err(rusqlite::Error::InvalidParameterName(
            format!("{OTHER_ACCOUNT}: the answer is {sent}'s"),
        )),
        _ => Ok(()),
    }
}

/// Whether `error` is the refusal of an answer from an account the calendar
/// source no longer holds.
pub(crate) fn is_other_account(error: &rusqlite::Error) -> bool {
    matches!(error, rusqlite::Error::InvalidParameterName(text) if text.starts_with(OTHER_ACCOUNT))
}

/// Move the received events to the account `incoming` as a connect names it.
/// A row that names no account and has not departed was the present
/// account's: `previous`, or `incoming` when the source named none before.
/// Every row of another account departs at `now`, and the rows of `incoming`
/// that departed earlier are offered again. Another account clears the
/// coverage. Runs in its own savepoint.
pub(crate) fn follow_account(
    conn: &Connection,
    previous: Option<&str>,
    incoming: &str,
    now: i64,
) -> SqlResult<()> {
    conn.execute_batch("SAVEPOINT calendar_follow_account")?;
    let moved = (|| {
        conn.execute(
            "UPDATE calendar_event_bodies SET account_ref = ?1
             WHERE account_ref IS NULL AND departed_at IS NULL",
            [previous.unwrap_or(incoming)],
        )?;
        conn.execute(
            "UPDATE calendar_event_bodies SET departed_at = ?2
             WHERE departed_at IS NULL AND account_ref IS NOT ?1",
            params![incoming, now],
        )?;
        conn.execute(
            "UPDATE calendar_event_bodies SET departed_at = NULL
             WHERE departed_at IS NOT NULL AND account_ref = ?1",
            [incoming],
        )?;
        if previous != Some(incoming) {
            clear_coverage(conn)?;
        }
        Ok(())
    })();
    match moved {
        Ok(()) => conn.execute_batch("RELEASE calendar_follow_account"),
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO calendar_follow_account; RELEASE calendar_follow_account",
            );
            Err(err)
        }
    }
}

/// The by-id checks one pass makes at most, nearest day first.
pub(crate) const CHECKS_A_PASS: usize = 5;

/// The events one history fetch asks for at most, beside the fetch's ceiling
/// of days, so one answer stays a size the phone parses quickly.
pub(crate) const SPAN_EVENTS: usize = 500;

/// A held event as the receiver judges it against an answer.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct HeldEvent {
    pub(crate) event_id: String,
    /// The local day it starts, `None` when neither its body nor its row says.
    pub(crate) first_day: Option<String>,
    pub(crate) calendar_id: Option<i64>,
    pub(crate) remote_updated: Option<String>,
    pub(crate) paired_ref: Option<String>,
    pub(crate) absent: bool,
    pub(crate) hidden_there: bool,
    pub(crate) gone: bool,
}

impl HeldEvent {
    fn marked(&self) -> bool {
        self.absent || self.hidden_there || self.gone
    }
}

/// What one listed answer does to the held rows. Every listed event is
/// stored when it differs from the row held.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Receipt {
    /// Listed and held with a mark: every mark is cleared.
    pub(crate) clear: Vec<String>,
    /// Held, starting inside the asked range, not listed and not yet marked.
    pub(crate) mark_absent: Vec<String>,
    /// Absent and not yet answered by id, nearest day to today first, at most
    /// [`CHECKS_A_PASS`].
    pub(crate) ask: Vec<String>,
}

fn day_number(day: &str) -> Option<i64> {
    use chrono::Datelike;
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .ok()
        .map(|d| i64::from(d.num_days_from_ce()))
}

fn days_from(day: Option<&str>, today: &str) -> i64 {
    match (day.and_then(day_number), day_number(today)) {
        (Some(day), Some(today)) => (day - today).abs(),
        _ => i64::MAX,
    }
}

/// Judge an answer that listed `listed` for the inclusive local days `first`
/// to `last` against the `held` rows. The list matches an event by its start
/// day alone, so a row that starts outside the range is not judged by it. A
/// row missing from the answer is never removed: it is marked absent, and the
/// nearest absent rows are asked for by id.
pub(crate) fn receive(
    held: &[HeldEvent],
    listed: &[String],
    first: &str,
    last: &str,
    today: &str,
) -> Receipt {
    let listed_ids: std::collections::HashSet<&str> = listed.iter().map(String::as_str).collect();
    let mut receipt = Receipt::default();
    for row in held {
        if listed_ids.contains(row.event_id.as_str()) {
            if row.marked() {
                receipt.clear.push(row.event_id.clone());
            }
            continue;
        }
        let starts_inside = row
            .first_day
            .as_deref()
            .is_some_and(|day| day >= first && day <= last);
        if starts_inside && !row.absent {
            receipt.mark_absent.push(row.event_id.clone());
        }
    }
    let mut owed: Vec<&HeldEvent> = held
        .iter()
        .filter(|row| {
            !listed_ids.contains(row.event_id.as_str())
                && !row.hidden_there
                && !row.gone
                && (row.absent || receipt.mark_absent.contains(&row.event_id))
        })
        .collect();
    owed.sort_by(|a, b| {
        days_from(a.first_day.as_deref(), today)
            .cmp(&days_from(b.first_day.as_deref(), today))
            .then_with(|| a.event_id.cmp(&b.event_id))
    });
    receipt.ask = owed
        .into_iter()
        .take(CHECKS_A_PASS)
        .map(|row| row.event_id.clone())
        .collect();
    receipt
}

/// What the source answered when one absent event was asked for by id.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum ById {
    /// Not found: deleted there.
    Gone,
    /// Found, with the body the source holds.
    There(String),
    /// Anything else, which is asked again on the next pass.
    Unsure,
}

/// What the by-id answers do to the absent rows.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Verdicts {
    /// Answered not found: that row alone.
    pub(crate) gone: Vec<String>,
    /// Found but not listed, and the other absent rows of its calendar, which
    /// vanished from the list with it.
    pub(crate) hidden_there: Vec<String>,
    /// Found on another day than held, so it moved out of the list's range:
    /// stored again from the answer, which clears its marks.
    pub(crate) moved: Vec<(String, String)>,
}

/// Judge the by-id `answers` against the `held` absent rows. A calendar
/// hidden there answers found for each of its events, so one answer hides
/// them all and costs one check. An event deleted from that calendar answers
/// not found and is the only one marked gone.
pub(crate) fn judge(held: &[HeldEvent], answers: &[(String, ById)]) -> Verdicts {
    let rows: std::collections::HashMap<&str, &HeldEvent> = held
        .iter()
        .map(|row| (row.event_id.as_str(), row))
        .collect();
    let mut verdicts = Verdicts::default();
    for (event_id, answer) in answers {
        let Some(row) = rows.get(event_id.as_str()) else {
            continue;
        };
        match answer {
            ById::Gone => verdicts.gone.push(event_id.clone()),
            ById::There(body) => {
                let columns = read(body);
                let day = columns.days.map(|days| days.first_day);
                if day.is_some() && day != row.first_day {
                    verdicts.moved.push((event_id.clone(), body.clone()));
                    continue;
                }
                verdicts.hidden_there.push(event_id.clone());
                if let Some(calendar) = columns.calendar_id.or(row.calendar_id) {
                    verdicts.hidden_there.extend(
                        held.iter()
                            .filter(|other| {
                                other.calendar_id == Some(calendar)
                                    && other.absent
                                    && !other.hidden_there
                                    && !other.gone
                            })
                            .map(|other| other.event_id.clone()),
                    );
                }
            }
            ById::Unsure => {}
        }
    }
    let settled: std::collections::HashSet<String> = verdicts
        .gone
        .iter()
        .cloned()
        .chain(verdicts.moved.iter().map(|(id, _)| id.clone()))
        .collect();
    let mut seen = std::collections::HashSet::new();
    verdicts
        .hidden_there
        .retain(|id| !settled.contains(id) && seen.insert(id.clone()));
    verdicts
}

/// One row of the index of all time: the fields the index asks for.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct IndexRow {
    pub(crate) event_id: String,
    pub(crate) updated: Option<String>,
    /// The local day it starts.
    pub(crate) first_day: Option<String>,
    /// `None` when the row left the key out, `Some(None)` when it was sent
    /// empty. The source leaves the key off a row with no pair.
    pub(crate) paired: Option<Option<String>>,
}

/// What an index of all time owes.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct IndexPlan {
    /// The held rows the index judges, as a list judges them.
    pub(crate) receipt: Receipt,
    /// The inclusive day spans to read in full, oldest first, each within the
    /// fetch's ceiling of days and about [`SPAN_EVENTS`] events.
    pub(crate) spans: Vec<(String, String)>,
    /// Whether the pair is compared: once any answer for the account carried
    /// the key, a row without it is unpaired.
    pub(crate) pairs_seen: bool,
}

/// Plan the reads an index of all time owes. A listed event that is not held,
/// is held with a mark, or differs in `updated` or in its paired activity is
/// read in full, unless it starts in `routine`, the window each sync reads in
/// full anyway. The pair is compared only once an answer for the account has
/// carried its key, since the source leaves it off an unpaired row.
pub(crate) fn plan_index(
    held: &[HeldEvent],
    index: &[IndexRow],
    range: (&str, &str),
    routine: (&str, &str),
    pairs_seen: bool,
    today: &str,
) -> IndexPlan {
    let pairs_seen = pairs_seen || index.iter().any(|row| row.paired.is_some());
    let rows: std::collections::HashMap<&str, &HeldEvent> = held
        .iter()
        .map(|row| (row.event_id.as_str(), row))
        .collect();
    let mut changed: Vec<String> = index
        .iter()
        .filter_map(|row| {
            let day = row.first_day.as_deref()?;
            if day >= routine.0 && day <= routine.1 {
                return None;
            }
            let differs = match rows.get(row.event_id.as_str()) {
                None => true,
                Some(held) => {
                    held.marked()
                        || held.remote_updated != row.updated
                        || (pairs_seen && held.paired_ref != row.paired.clone().flatten())
                }
            };
            differs.then(|| day.to_owned())
        })
        .collect();
    changed.sort();
    changed.dedup();
    let mut days: Vec<&str> = index
        .iter()
        .filter_map(|row| row.first_day.as_deref())
        .collect();
    days.sort_unstable();
    let listed: Vec<String> = index.iter().map(|row| row.event_id.clone()).collect();
    IndexPlan {
        receipt: receive(held, &listed, range.0, range.1, today),
        spans: cut_spans(&changed, &days),
        pairs_seen,
    }
}

/// Group sorted changed days into spans, each no longer than the fetch's
/// ceiling of days and holding about [`SPAN_EVENTS`] listed events at most.
/// `days` is every listed start day, sorted.
fn cut_spans(changed: &[String], days: &[&str]) -> Vec<(String, String)> {
    let events_between = |first: &str, last: &str| {
        days.partition_point(|day| *day <= last) - days.partition_point(|day| *day < first)
    };
    let mut spans: Vec<(String, String)> = Vec::new();
    let mut current: Option<(String, String)> = None;
    for day in changed {
        let fits =
            current
                .as_ref()
                .is_some_and(|(first, _)| match (day_number(first), day_number(day)) {
                    (Some(start), Some(end)) => {
                        end - start < crate::net::sync::MAX_CALENDAR_FETCH_DAYS
                            && events_between(first.as_str(), day.as_str()) <= SPAN_EVENTS
                    }
                    _ => false,
                });
        if fits {
            if let Some((_, last)) = current.as_mut() {
                last.clone_from(day);
            }
            continue;
        }
        if let Some(span) = current.replace((day.clone(), day.clone())) {
            spans.push(span);
        }
    }
    spans.extend(current);
    spans
}

/// The local day a stored `date` falls on: local wall time kept as UTC
/// seconds.
fn day_of(seconds: i64) -> Option<String> {
    chrono::DateTime::from_timestamp(seconds, 0).map(|at| at.date_naive().to_string())
}

fn today() -> String {
    chrono::Local::now().date_naive().to_string()
}

/// The account a write is for: the one `sent` names, else the one the
/// calendar source names now.
fn account_of(conn: &Connection, sent: Option<&str>) -> SqlResult<Option<String>> {
    match sent.map(str::trim).filter(|a| !a.is_empty()) {
        Some(sent) => Ok(Some(sent.to_owned())),
        None => calendar_account(conn),
    }
}

const HELD_COLUMNS: &str = "event_id, COALESCE(first_day, date(date, 'unixepoch')), calendar_id,
    remote_updated, paired_ref, absent_since IS NOT NULL, hidden_there IS NOT NULL,
    gone_at IS NOT NULL";

fn held_row(row: &rusqlite::Row<'_>) -> SqlResult<HeldEvent> {
    Ok(HeldEvent {
        event_id: row.get(0)?,
        first_day: row.get(1)?,
        calendar_id: row.get(2)?,
        remote_updated: row.get(3)?,
        paired_ref: row.get(4)?,
        absent: row.get(5)?,
        hidden_there: row.get(6)?,
        gone: row.get(7)?,
    })
}

/// The rows of `account` a list of the `date` range judges: those that start
/// in it, and every absent row not yet answered by id, which the pass may ask
/// for. Another account's and a departed row are never judged or asked for.
fn held_for_list(
    conn: &Connection,
    account: Option<&str>,
    oldest_ts: i64,
    newest_ts: i64,
) -> SqlResult<Vec<HeldEvent>> {
    conn.prepare_cached(&format!(
        "SELECT {HELD_COLUMNS} FROM calendar_event_bodies
         WHERE departed_at IS NULL AND (account_ref IS NULL OR account_ref IS ?3)
           AND ((date >= ?1 AND date <= ?2)
                OR (absent_since IS NOT NULL AND hidden_there IS NULL AND gone_at IS NULL))"
    ))?
    .query_map(params![oldest_ts, newest_ts, account], held_row)?
    .collect()
}

/// Every row of `account` that has not departed, for an index of all time.
fn held_for_index(conn: &Connection, account: Option<&str>) -> SqlResult<Vec<HeldEvent>> {
    conn.prepare_cached(&format!(
        "SELECT {HELD_COLUMNS} FROM calendar_event_bodies
         WHERE departed_at IS NULL AND (account_ref IS NULL OR account_ref IS ?1)"
    ))?
    .query_map(params![account], held_row)?
    .collect()
}

/// Write one listed body for `account`, unless it is held as it is. A row
/// rewritten from an answer is cleared of every mark.
fn put(
    conn: &Connection,
    event_id: &str,
    date: i64,
    raw: &str,
    account: Option<&str>,
) -> SqlResult<()> {
    let same: bool = conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM calendar_event_bodies
             WHERE event_id = ?1 AND date = ?2 AND raw = ?3
               AND reader_version = ?4 AND account_ref IS ?5 AND departed_at IS NULL)",
        )?
        .query_row(
            params![event_id, date, raw, READER_VERSION, account],
            |row| row.get(0),
        )?;
    if same {
        return Ok(());
    }
    conn.prepare_cached(
        "INSERT INTO calendar_event_bodies (event_id, date, raw, updated_at, account_ref)
         VALUES (?1, ?2, ?3, strftime('%s', 'now'), ?4)
         ON CONFLICT(event_id) DO UPDATE SET
            date = excluded.date,
            raw = excluded.raw,
            updated_at = excluded.updated_at,
            account_ref = excluded.account_ref,
            departed_at = NULL,
            absent_since = NULL,
            hidden_there = NULL,
            gone_at = NULL",
    )?
    .execute(params![event_id, date, raw, account])?;
    fill(conn, event_id, &read(raw), READER_VERSION)
}

fn clear_marks(conn: &Connection, event_id: &str) -> SqlResult<()> {
    conn.prepare_cached(
        "UPDATE calendar_event_bodies
         SET absent_since = NULL, hidden_there = NULL, gone_at = NULL
         WHERE event_id = ?1
           AND (absent_since IS NOT NULL OR hidden_there IS NOT NULL OR gone_at IS NOT NULL)",
    )?
    .execute([event_id])?;
    Ok(())
}

fn mark_absent(conn: &Connection, event_id: &str) -> SqlResult<()> {
    conn.prepare_cached(
        "UPDATE calendar_event_bodies SET absent_since = strftime('%s', 'now')
         WHERE event_id = ?1 AND absent_since IS NULL",
    )?
    .execute([event_id])?;
    Ok(())
}

/// Store a source's answer for an inclusive window of `date` seconds: each
/// row as `(event_id, date, raw)`, sent for the account `sent`, or for the
/// account the calendar source names when `None`. The answer is refused when
/// the source holds another account. A row held with the same day, body and
/// account, filled by this reader, is not written, so an unchanged calendar
/// marks no change. A held event of that account that starts in the window
/// and is not listed is marked absent and kept, never removed: a hidden
/// calendar drops its events from a list as a deletion does. Another
/// account's events are not judged. The window widens the coverage. Answers
/// the absent events to ask for by id. The caller holds the transaction.
pub(crate) fn store_window(
    conn: &Connection,
    sent: Option<&str>,
    oldest_ts: i64,
    newest_ts: i64,
    rows: &[(String, i64, String)],
) -> SqlResult<Vec<String>> {
    refuse_other_account(conn, sent)?;
    let account = account_of(conn, sent)?;
    let (Some(first), Some(last)) = (day_of(oldest_ts), day_of(newest_ts)) else {
        return Err(rusqlite::Error::InvalidParameterName(
            "a calendar window with no day".into(),
        ));
    };
    let held = held_for_list(conn, account.as_deref(), oldest_ts, newest_ts)?;
    let listed: Vec<String> = rows.iter().map(|(id, _, _)| id.clone()).collect();
    let receipt = receive(&held, &listed, &first, &last, &today());
    for event_id in &receipt.mark_absent {
        mark_absent(conn, event_id)?;
    }
    for event_id in &receipt.clear {
        clear_marks(conn, event_id)?;
    }
    for (event_id, date, raw) in rows {
        put(conn, event_id, *date, raw, account.as_deref())?;
    }
    widen_coverage(conn, account.as_deref(), &first, &last)?;
    Ok(receipt.ask)
}

/// Store what the source answered for absent events asked by id, for the
/// account `sent`. Refused when the source holds another account. The caller
/// holds the transaction.
pub(crate) fn store_checks(
    conn: &Connection,
    sent: Option<&str>,
    answers: &[(String, ById)],
) -> SqlResult<()> {
    refuse_other_account(conn, sent)?;
    let account = account_of(conn, sent)?;
    let held: Vec<HeldEvent> = conn
        .prepare_cached(&format!(
            "SELECT {HELD_COLUMNS} FROM calendar_event_bodies
             WHERE departed_at IS NULL AND (account_ref IS NULL OR account_ref IS ?1)
               AND absent_since IS NOT NULL"
        ))?
        .query_map(params![account], held_row)?
        .collect::<SqlResult<_>>()?;
    let verdicts = judge(&held, answers);
    for event_id in &verdicts.gone {
        conn.prepare_cached(
            "UPDATE calendar_event_bodies SET gone_at = strftime('%s', 'now')
             WHERE event_id = ?1 AND gone_at IS NULL",
        )?
        .execute([event_id])?;
    }
    for event_id in &verdicts.hidden_there {
        conn.prepare_cached(
            "UPDATE calendar_event_bodies SET hidden_there = strftime('%s', 'now')
             WHERE event_id = ?1 AND hidden_there IS NULL",
        )?
        .execute([event_id])?;
    }
    for (event_id, raw) in &verdicts.moved {
        let start = serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|body| {
                body.get("start_date_local")
                    .and_then(Value::as_str)
                    .and_then(local_stamp)
            })
            .map(|at| at.and_utc().timestamp());
        if let Some(date) = start {
            clear_marks(conn, event_id)?;
            put(conn, event_id, date, raw, account.as_deref())?;
        }
    }
    Ok(())
}

/// Store the bodies a write to the calendar answered, each `(event_id, date,
/// raw)`, for the account `sent`. Refused when the source holds another
/// account. Nothing else in a window is judged, since only these were read.
/// The caller holds the transaction.
pub(crate) fn store_read_back(
    conn: &Connection,
    sent: &str,
    rows: &[(String, i64, String)],
) -> SqlResult<()> {
    refuse_other_account(conn, Some(sent))?;
    for (event_id, date, raw) in rows {
        put(conn, event_id, *date, raw, Some(sent))?;
    }
    Ok(())
}

/// Mark one event deleted there, as a deletion by id answered. The caller
/// holds the transaction.
pub(crate) fn mark_gone(conn: &Connection, event_id: &str) -> SqlResult<()> {
    conn.prepare_cached(
        "UPDATE calendar_event_bodies SET gone_at = strftime('%s', 'now')
         WHERE event_id = ?1 AND gone_at IS NULL",
    )?
    .execute([event_id])?;
    Ok(())
}

/// Plan what an index of all time for the account `sent` owes, with
/// `routine` the window each sync reads in full.
pub(crate) fn index_plan(
    conn: &Connection,
    sent: Option<&str>,
    index: &[IndexRow],
    range: (&str, &str),
    routine: (&str, &str),
) -> SqlResult<IndexPlan> {
    refuse_other_account(conn, sent)?;
    let account = account_of(conn, sent)?;
    let held = held_for_index(conn, account.as_deref())?;
    let pairs_seen = coverage(conn)?
        .filter(|held| held.account == account)
        .is_some_and(|held| held.pairs_seen);
    Ok(plan_index(
        &held,
        index,
        range,
        routine,
        pairs_seen,
        &today(),
    ))
}

/// Mark what an index judged absent, before its spans are read. Answers the
/// absent events to ask for by id. The caller holds the transaction.
pub(crate) fn store_index_absences(
    conn: &Connection,
    sent: Option<&str>,
    plan: &IndexPlan,
) -> SqlResult<Vec<String>> {
    refuse_other_account(conn, sent)?;
    for event_id in &plan.receipt.mark_absent {
        mark_absent(conn, event_id)?;
    }
    Ok(plan.receipt.ask.clone())
}

/// The setting that says which days of the calendar were read whole, for
/// which account, and when the last index of all time was taken.
pub(crate) const COVERAGE_KEY: &str = "__calendar_coverage";

/// The days of one account's calendar that lists answered whole.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct Coverage {
    pub(crate) account: Option<String>,
    pub(crate) first: String,
    pub(crate) last: String,
    /// Epoch seconds of the last index whose changed spans all landed.
    #[serde(default)]
    pub(crate) indexed_at: Option<i64>,
    /// Whether any answer for the account has carried the paired activity.
    #[serde(default)]
    pub(crate) pairs_seen: bool,
}

/// The coverage held, whatever its account.
pub(crate) fn coverage(conn: &Connection) -> SqlResult<Option<Coverage>> {
    let raw: Option<String> = conn
        .prepare_cached("SELECT value FROM settings WHERE key = ?1")?
        .query_row([COVERAGE_KEY], |row| row.get(0))
        .optional()?;
    Ok(raw.and_then(|raw| serde_json::from_str(&raw).ok()))
}

fn write_coverage(conn: &Connection, coverage: &Coverage) -> SqlResult<()> {
    let value = serde_json::to_string(coverage)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    conn.prepare_cached(
        "INSERT INTO settings (key, value, updated_at)
         VALUES (?1, ?2, strftime('%s', 'now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
         WHERE settings.value IS NOT excluded.value",
    )?
    .execute(params![COVERAGE_KEY, value])?;
    Ok(())
}

/// Forget what was read: an account change, a restore of events and a
/// rebuild each leave rows no list vouched for. Called inside their write.
pub(crate) fn clear_coverage(conn: &Connection) -> SqlResult<()> {
    conn.prepare_cached("DELETE FROM settings WHERE key = ?1")?
        .execute([COVERAGE_KEY])?;
    Ok(())
}

/// The days a held coverage for `account` widens to once `first` to `last`
/// is read whole. A range that overlaps or touches it joins it. One apart
/// from it leaves it as it is, since the days between were never read.
/// Another account's coverage is replaced.
pub(crate) fn widened(
    held: Option<Coverage>,
    account: Option<&str>,
    first: &str,
    last: &str,
) -> Coverage {
    let fresh = Coverage {
        account: account.map(str::to_owned),
        first: first.to_owned(),
        last: last.to_owned(),
        indexed_at: None,
        pairs_seen: false,
    };
    let Some(held) = held.filter(|held| held.account.as_deref() == account) else {
        return fresh;
    };
    let touches = |a_last: &str, b_first: &str| match (day_number(a_last), day_number(b_first)) {
        (Some(a), Some(b)) => b <= a + 1,
        _ => false,
    };
    if touches(held.last.as_str(), first) && touches(last, held.first.as_str()) {
        Coverage {
            first: held.first.as_str().min(first).to_owned(),
            last: held.last.as_str().max(last).to_owned(),
            ..held
        }
    } else {
        held
    }
}

fn widen_coverage(
    conn: &Connection,
    account: Option<&str>,
    first: &str,
    last: &str,
) -> SqlResult<()> {
    let widened = widened(coverage(conn)?, account, first, last);
    write_coverage(conn, &widened)
}

/// Record an index of all time for the account `sent` whose changed spans all
/// landed: every day of its range is read, at `now`.
pub(crate) fn record_index(
    conn: &Connection,
    sent: Option<&str>,
    range: (&str, &str),
    pairs_seen: bool,
    now: i64,
) -> SqlResult<()> {
    refuse_other_account(conn, sent)?;
    let account = account_of(conn, sent)?;
    let held = coverage(conn)?.filter(|held| held.account == account);
    let (first, last) = match &held {
        Some(held) => (
            held.first.as_str().min(range.0).to_owned(),
            held.last.as_str().max(range.1).to_owned(),
        ),
        None => (range.0.to_owned(), range.1.to_owned()),
    };
    write_coverage(
        conn,
        &Coverage {
            account,
            first,
            last,
            indexed_at: Some(now),
            pairs_seen: pairs_seen || held.is_some_and(|held| held.pairs_seen),
        },
    )
}

/// The days read whole for the account the calendar source names now, `None`
/// when no list for it has landed.
pub(crate) fn covered(conn: &Connection) -> SqlResult<Option<(String, String)>> {
    let account = calendar_account(conn)?;
    Ok(coverage(conn)?
        .filter(|held| held.account.is_none() || account.is_none() || held.account == account)
        .map(|held| (held.first, held.last)))
}

/// When the last index of all time for the account `sent` landed, `None`
/// when none has.
pub(crate) fn indexed_at(conn: &Connection, sent: Option<&str>) -> SqlResult<Option<i64>> {
    let account = account_of(conn, sent)?;
    Ok(coverage(conn)?
        .filter(|held| held.account == account)
        .and_then(|held| held.indexed_at))
}

/// Fill the rows of `event_ids` through the reader, each with no account
/// taking `account`. A restore calls it for the rows it placed, which may
/// carry only the columns the table had when they were written. Placed rows
/// clear the coverage, since no list vouched for them.
pub(crate) fn fill_placed(
    conn: &Connection,
    event_ids: &[String],
    account: Option<&str>,
) -> SqlResult<()> {
    if !event_ids.is_empty() {
        clear_coverage(conn)?;
    }
    for event_id in event_ids {
        let raw: Option<String> = conn
            .prepare_cached("SELECT raw FROM calendar_event_bodies WHERE event_id = ?1")?
            .query_row([event_id], |row| row.get(0))
            .optional()?;
        let Some(raw) = raw else { continue };
        fill(conn, event_id, &read(&raw), READER_VERSION)?;
        if let Some(account) = account {
            conn.prepare_cached(
                "UPDATE calendar_event_bodies SET account_ref = ?2
                 WHERE event_id = ?1 AND account_ref IS NULL",
            )?
            .execute(params![event_id, account])?;
        }
    }
    Ok(())
}

/// Fill up to `limit` rows a reader older than `version` filled, and answer
/// how many it filled. The background pass calls it until it answers 0.
pub(crate) fn refill_stale(conn: &Connection, version: i64, limit: usize) -> SqlResult<usize> {
    let stale: Vec<(String, String)> = conn
        .prepare_cached(
            "SELECT event_id, raw FROM calendar_event_bodies
             WHERE reader_version < ?1 ORDER BY event_id LIMIT ?2",
        )?
        .query_map(params![version, limit as i64], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?
        .collect::<SqlResult<_>>()?;
    for (event_id, raw) in &stale {
        fill(conn, event_id, &read(raw), version)?;
    }
    Ok(stale.len())
}

/// Fill every row's typed columns again, as a rebuild does for the rows it
/// carried out of a damaged file whose columns it cannot vouch for, and clear
/// the coverage, which cannot vouch for them either.
pub(crate) fn refill_all(conn: &Connection) -> SqlResult<()> {
    clear_coverage(conn)?;
    conn.execute("UPDATE calendar_event_bodies SET reader_version = 0", [])?;
    while refill_stale(conn, READER_VERSION, REFILL_BATCH)? > 0 {}
    Ok(())
}

/// The upgrade's fill: every row the library holds, read once, each with no
/// account taking the one the calendar source names now, or none.
pub(crate) fn fill_calendar_columns(conn: &Connection) -> SqlResult<()> {
    let account = calendar_account(conn)?;
    if let Some(account) = &account {
        conn.execute(
            "UPDATE calendar_event_bodies SET account_ref = ?1 WHERE account_ref IS NULL",
            [account],
        )?;
    }
    while refill_stale(conn, READER_VERSION, REFILL_BATCH)? > 0 {}
    Ok(())
}

/// The rows offered to the athlete. Each is from the connected account, or
/// from no named account, and has not departed. None is absent from the
/// source's list, hidden there or hidden from the athlete. A gone event is
/// offered only on a past day with an activity paired. While the source is
/// removed, only the days before its removal are: nothing updates the days
/// after. An event Veloq sent for a line still held is that line, drawn as
/// the line, so it is never offered beside it, whatever a link or the
/// exchange's switch says. Every read below states it, and nothing else reads
/// the table for a screen.
macro_rules! offered {
    () => {
        "departed_at IS NULL
         AND (account_ref IS NULL OR :account IS NULL OR account_ref = :account)
         AND absent_since IS NULL AND hidden_there IS NULL AND hidden IS NOT 1
         AND (gone_at IS NULL OR (last_day < :today AND paired_ref IS NOT NULL))
         AND (:before IS NULL OR first_day < :before)
         AND (external_id IS NULL OR substr(external_id, 1, 6) != 'veloq:'
              OR NOT EXISTS (SELECT 1 FROM week_plan_lines sent_for
                             WHERE sent_for.id = substr(calendar_event_bodies.external_id, 7)))"
    };
}

/// The offered events that cover any day of an inclusive day range, each
/// once, in the order they start: those starting in the range, then, through
/// the index of events longer than a day, those that began before it and
/// reach into it.
pub(crate) const OFFERED_WEEK_SQL: &str = concat!(
    "SELECT raw, first_day, last_day, starts_at, for_week, date, event_id
     FROM calendar_event_bodies
     WHERE first_day >= :first AND first_day <= :last AND ",
    offered!(),
    " UNION ALL
     SELECT raw, first_day, last_day, starts_at, for_week, date, event_id
     FROM calendar_event_bodies
     WHERE last_day > first_day AND last_day >= :first AND first_day < :first AND ",
    offered!(),
    " ORDER BY first_day, date, event_id"
);

/// The first and last day an offered event starts on.
pub(crate) const OFFERED_SPAN_SQL: &str = concat!(
    "SELECT MIN(first_day), MAX(first_day) FROM calendar_event_bodies
     WHERE first_day IS NOT NULL AND ",
    offered!()
);

/// The offered workouts that start on a day or later.
pub(crate) const OFFERED_WORKOUTS_FROM_SQL: &str = concat!(
    "SELECT COUNT(*) FROM calendar_event_bodies
     WHERE first_day >= :first AND category = 'WORKOUT' AND ",
    offered!()
);

/// What the offered filter is judged against: the account the calendar source
/// names now, the local day it is, and the local day the source was removed
/// on while it is removed.
pub(crate) struct Offer {
    account: Option<String>,
    today: String,
    before: Option<String>,
}

/// The local day the calendar source was removed on, `None` while a source
/// that supplies the calendar is connected or none ever was.
fn removed_on(conn: &Connection) -> SqlResult<Option<String>> {
    use crate::persistence::library::capabilities::{FfiDataKind, suppliers_of};
    if !crate::persistence::library_sources::supplier_removed(conn, FfiDataKind::Calendar)? {
        return Ok(None);
    }
    let mut latest: Option<i64> = None;
    for source in suppliers_of(FfiDataKind::Calendar) {
        let removed_at: Option<i64> = conn
            .prepare_cached("SELECT removed_at FROM library_sources WHERE kind = ?1")?
            .query_row([source.as_str()], |row| row.get(0))
            .optional()?
            .flatten();
        latest = latest.max(removed_at);
    }
    // A removed row with no stamp offers nothing, as before the stamp existed.
    Ok(Some(latest.map_or_else(String::new, |at| {
        chrono::DateTime::from_timestamp(at, 0)
            .map(|at| at.with_timezone(&chrono::Local).date_naive().to_string())
            .unwrap_or_default()
    })))
}

impl Offer {
    /// The filter for this library on the local day `today` (`YYYY-MM-DD`).
    pub(crate) fn on(conn: &Connection, today: &str) -> SqlResult<Self> {
        Ok(Self {
            account: calendar_account(conn)?,
            today: today.to_string(),
            before: removed_on(conn)?,
        })
    }

    /// The filter for this library on the phone's local day.
    pub(crate) fn now(conn: &Connection) -> SqlResult<Self> {
        Self::on(conn, &chrono::Local::now().date_naive().to_string())
    }

    /// The offered events that cover any day from `first` to `last`, each
    /// once, with the days the store read for them.
    pub(crate) fn touching(
        &self,
        conn: &Connection,
        first: &str,
        last: &str,
    ) -> SqlResult<Vec<super::calendar::Offered>> {
        conn.prepare_cached(OFFERED_WEEK_SQL)?
            .query_map(
                named_params! {
                    ":first": first, ":last": last,
                    ":account": self.account, ":today": self.today, ":before": self.before,
                },
                |row| {
                    let first_day: String = row.get(1)?;
                    let last_day: Option<String> = row.get(2)?;
                    Ok(super::calendar::Offered {
                        raw: row.get(0)?,
                        days: EventDays {
                            last_day: last_day.unwrap_or_else(|| first_day.clone()),
                            first_day,
                            starts_at: row.get(3)?,
                        },
                        for_week: row.get::<_, Option<bool>>(4)?.unwrap_or(false),
                    })
                },
            )?
            .collect()
    }

    /// The account the filter offers events of, `None` when the source names none.
    pub(crate) fn account(&self) -> Option<&str> {
        self.account.as_deref()
    }

    /// The offered events among `ids`, whatever days they cover, with the
    /// days the store read for them.
    pub(crate) fn touching_ids(
        &self,
        conn: &Connection,
        ids: &[String],
    ) -> SqlResult<Vec<super::calendar::Offered>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let listed = serde_json::to_string(ids).unwrap_or_else(|_| "[]".to_owned());
        conn.prepare_cached(OFFERED_IDS_SQL)?
            .query_map(
                named_params! {
                    ":ids": listed,
                    ":account": self.account, ":today": self.today, ":before": self.before,
                },
                |row| {
                    let first_day: String = row.get(1)?;
                    let last_day: Option<String> = row.get(2)?;
                    Ok(super::calendar::Offered {
                        raw: row.get(0)?,
                        days: EventDays {
                            last_day: last_day.unwrap_or_else(|| first_day.clone()),
                            first_day,
                            starts_at: row.get(3)?,
                        },
                        for_week: row.get::<_, Option<bool>>(4)?.unwrap_or(false),
                    })
                },
            )?
            .collect()
    }

    /// The first and last day an offered event starts on, `None` when none is.
    pub(crate) fn span(&self, conn: &Connection) -> SqlResult<Option<(String, String)>> {
        let (first, last): (Option<String>, Option<String>) =
            conn.prepare_cached(OFFERED_SPAN_SQL)?.query_row(
                named_params! {
                    ":account": self.account, ":today": self.today, ":before": self.before,
                },
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
        Ok(first.zip(last))
    }

    /// The offered workouts starting on `first` or later.
    pub(crate) fn workouts_from(&self, conn: &Connection, first: &str) -> SqlResult<u32> {
        conn.prepare_cached(OFFERED_WORKOUTS_FROM_SQL)?.query_row(
            named_params! {
                ":first": first, ":account": self.account, ":today": self.today,
                ":before": self.before,
            },
            |row| row.get(0),
        )
    }
}

/// The offered events among a list of ids, read by their key.
const OFFERED_IDS_SQL: &str = concat!(
    "SELECT raw, first_day, last_day, starts_at, for_week, date, event_id
     FROM calendar_event_bodies
     WHERE event_id IN (SELECT value FROM json_each(:ids)) AND ",
    offered!(),
    " ORDER BY first_day, date, event_id"
);

/// The ids among `ids` that the store holds a row of, offered or not.
pub(crate) fn held_ids(
    conn: &Connection,
    ids: &[String],
) -> SqlResult<std::collections::HashSet<String>> {
    if ids.is_empty() {
        return Ok(std::collections::HashSet::new());
    }
    let listed = serde_json::to_string(ids).unwrap_or_else(|_| "[]".to_owned());
    conn.prepare_cached(
        "SELECT event_id FROM calendar_event_bodies
         WHERE event_id IN (SELECT value FROM json_each(?1))",
    )?
    .query_map([listed], |row| row.get(0))?
    .collect()
}

/// One offered event as its typed columns hold it. Nothing here reads the
/// body.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct OfferedColumns {
    pub(crate) event_id: String,
    pub(crate) first_day: String,
    pub(crate) last_day: String,
    pub(crate) starts_at: Option<String>,
    pub(crate) for_week: bool,
    pub(crate) category: Option<String>,
    pub(crate) sport: Option<String>,
    pub(crate) name: Option<String>,
    pub(crate) plan_name: Option<String>,
    pub(crate) planned_seconds: Option<i64>,
    pub(crate) planned_metres: Option<f64>,
    pub(crate) load: Option<f64>,
    pub(crate) target_seconds: Option<i64>,
    pub(crate) target_metres: Option<f64>,
    pub(crate) target_load: Option<f64>,
    pub(crate) availability: Option<String>,
    pub(crate) paired_ref: Option<String>,
}

macro_rules! typed_columns {
    () => {
        "event_id, first_day, last_day, starts_at, for_week, category, sport, name, plan_name,
         planned_seconds, planned_metres, load, target_seconds, target_metres, target_load,
         availability, paired_ref, date"
    };
}

/// The offered events that cover any day of an inclusive day range, each
/// once, read from their columns: those starting in the range through the
/// week index, then those that began before it and reach into it through the
/// index of events longer than a day.
pub(crate) const OFFERED_COLUMNS_SQL: &str = concat!(
    "SELECT ",
    typed_columns!(),
    " FROM calendar_event_bodies
     WHERE first_day >= :first AND first_day <= :last AND ",
    offered!(),
    " UNION ALL SELECT ",
    typed_columns!(),
    " FROM calendar_event_bodies
     WHERE last_day > first_day AND last_day >= :first AND first_day < :first AND ",
    offered!(),
    " ORDER BY first_day, date, event_id"
);

/// One held event as a stand-in is made on: its words and typed columns, and
/// the account it came from. `None` when no row holds that id.
pub(crate) fn held_event(
    conn: &Connection,
    event_id: &str,
) -> SqlResult<Option<(String, OfferedColumns, Option<String>)>> {
    conn.prepare_cached(concat!(
        "SELECT raw, ",
        typed_columns!(),
        ", account_ref FROM calendar_event_bodies WHERE event_id = ?1"
    ))?
    .query_row([event_id], |row| {
        let first_day: Option<String> = row.get(2)?;
        let first_day = first_day.unwrap_or_default();
        Ok((
            row.get::<_, String>(0)?,
            OfferedColumns {
                event_id: row.get(1)?,
                last_day: row
                    .get::<_, Option<String>>(3)?
                    .unwrap_or_else(|| first_day.clone()),
                first_day,
                starts_at: row.get(4)?,
                for_week: row.get::<_, Option<bool>>(5)?.unwrap_or(false),
                category: row.get(6)?,
                sport: row.get(7)?,
                name: row.get(8)?,
                plan_name: row.get(9)?,
                planned_seconds: row.get(10)?,
                planned_metres: row.get(11)?,
                load: row.get(12)?,
                target_seconds: row.get(13)?,
                target_metres: row.get(14)?,
                target_load: row.get(15)?,
                availability: row.get(16)?,
                paired_ref: row.get(17)?,
            },
            row.get(19)?,
        ))
    })
    .optional()
}

/// The offered events among a list of ids, read from their columns.
const OFFERED_COLUMNS_IDS_SQL: &str = concat!(
    "SELECT ",
    typed_columns!(),
    " FROM calendar_event_bodies
     WHERE event_id IN (SELECT value FROM json_each(:ids)) AND ",
    offered!(),
    " ORDER BY first_day, date, event_id"
);

/// The first offered race on a day or later. The category list repeats the
/// marker index's own, so the planner can take that index.
pub(crate) const OFFERED_NEXT_RACE_SQL: &str = concat!(
    "SELECT event_id, first_day, name, category FROM calendar_event_bodies
     WHERE first_day >= :from
       AND category IN ('RACE_A', 'RACE_B', 'RACE_C', 'PLAN', 'SEASON_START')
       AND category NOT IN ('PLAN', 'SEASON_START') AND ",
    offered!(),
    " ORDER BY first_day, date, event_id LIMIT 1"
);

/// The first offered race on or after a day: its id, day, name and category.
pub(crate) type OfferedRace = (String, String, Option<String>, Option<String>);

impl Offer {
    /// The offered events covering any day from `first` to `last`, each once
    /// and in the order they start, read from their columns alone.
    pub(crate) fn columns(
        &self,
        conn: &Connection,
        first: &str,
        last: &str,
    ) -> SqlResult<Vec<OfferedColumns>> {
        conn.prepare_cached(OFFERED_COLUMNS_SQL)?
            .query_map(
                named_params! {
                    ":first": first, ":last": last,
                    ":account": self.account, ":today": self.today, ":before": self.before,
                },
                |row| {
                    let first_day: String = row.get(1)?;
                    Ok(OfferedColumns {
                        event_id: row.get(0)?,
                        last_day: row
                            .get::<_, Option<String>>(2)?
                            .unwrap_or_else(|| first_day.clone()),
                        first_day,
                        starts_at: row.get(3)?,
                        for_week: row.get::<_, Option<bool>>(4)?.unwrap_or(false),
                        category: row.get(5)?,
                        sport: row.get(6)?,
                        name: row.get(7)?,
                        plan_name: row.get(8)?,
                        planned_seconds: row.get(9)?,
                        planned_metres: row.get(10)?,
                        load: row.get(11)?,
                        target_seconds: row.get(12)?,
                        target_metres: row.get(13)?,
                        target_load: row.get(14)?,
                        availability: row.get(15)?,
                        paired_ref: row.get(16)?,
                    })
                },
            )?
            .collect()
    }

    /// The offered events among `ids`, read from their columns alone.
    pub(crate) fn columns_of_ids(
        &self,
        conn: &Connection,
        ids: &[String],
    ) -> SqlResult<Vec<OfferedColumns>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let listed = serde_json::to_string(ids).unwrap_or_else(|_| "[]".to_owned());
        conn.prepare_cached(OFFERED_COLUMNS_IDS_SQL)?
            .query_map(
                named_params! {
                    ":ids": listed,
                    ":account": self.account, ":today": self.today, ":before": self.before,
                },
                |row| {
                    let first_day: String = row.get(1)?;
                    Ok(OfferedColumns {
                        event_id: row.get(0)?,
                        last_day: row
                            .get::<_, Option<String>>(2)?
                            .unwrap_or_else(|| first_day.clone()),
                        first_day,
                        starts_at: row.get(3)?,
                        for_week: row.get::<_, Option<bool>>(4)?.unwrap_or(false),
                        category: row.get(5)?,
                        sport: row.get(6)?,
                        name: row.get(7)?,
                        plan_name: row.get(8)?,
                        planned_seconds: row.get(9)?,
                        planned_metres: row.get(10)?,
                        load: row.get(11)?,
                        target_seconds: row.get(12)?,
                        target_metres: row.get(13)?,
                        target_load: row.get(14)?,
                        availability: row.get(15)?,
                        paired_ref: row.get(16)?,
                    })
                },
            )?
            .collect()
    }

    /// The first offered race starting on `from` or later, `None` when none is.
    pub(crate) fn next_race(
        &self,
        conn: &Connection,
        from: &str,
    ) -> SqlResult<Option<OfferedRace>> {
        conn.prepare_cached(OFFERED_NEXT_RACE_SQL)?
            .query_row(
                named_params! {
                    ":from": from, ":account": self.account, ":today": self.today,
                    ":before": self.before,
                },
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()
    }
}

#[cfg(test)]
#[path = "tests/calendar_store.rs"]
mod tests;
