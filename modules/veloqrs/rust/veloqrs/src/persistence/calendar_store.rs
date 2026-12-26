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
/// that departed earlier are offered again. Runs in its own savepoint.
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

/// Store a source's answer for an inclusive window of `date` seconds: each
/// row as `(event_id, date, raw)`, sent for the account `sent`, or for the
/// account the calendar source names when `None`. The answer is refused when
/// the source holds another account. A row held with the same day, body and
/// account, filled by this reader, is not written, so an unchanged calendar
/// marks no change. An event of that account the window held and the answer
/// does not list is removed. Another account's events stay, since nothing
/// can fetch them again. The caller holds the transaction.
pub(crate) fn store_window(
    conn: &Connection,
    sent: Option<&str>,
    oldest_ts: i64,
    newest_ts: i64,
    rows: &[(String, i64, String)],
) -> SqlResult<()> {
    refuse_other_account(conn, sent)?;
    let account = match sent.map(str::trim).filter(|a| !a.is_empty()) {
        Some(sent) => Some(sent.to_owned()),
        None => calendar_account(conn)?,
    };
    let listed: std::collections::HashSet<&str> =
        rows.iter().map(|(id, _, _)| id.as_str()).collect();
    let held_in_window: Vec<String> = conn
        .prepare_cached(
            "SELECT event_id FROM calendar_event_bodies
             WHERE date >= ?1 AND date <= ?2 AND departed_at IS NULL
               AND (account_ref IS NULL OR account_ref IS ?3)",
        )?
        .query_map(params![oldest_ts, newest_ts, account], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    for id in held_in_window {
        if !listed.contains(id.as_str()) {
            conn.prepare_cached("DELETE FROM calendar_event_bodies WHERE event_id = ?1")?
                .execute([&id])?;
        }
    }
    for (event_id, date, raw) in rows {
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
            continue;
        }
        conn.prepare_cached(
            "INSERT INTO calendar_event_bodies (event_id, date, raw, updated_at, account_ref)
             VALUES (?1, ?2, ?3, strftime('%s', 'now'), ?4)
             ON CONFLICT(event_id) DO UPDATE SET
                date = excluded.date,
                raw = excluded.raw,
                updated_at = excluded.updated_at,
                account_ref = excluded.account_ref,
                departed_at = NULL",
        )?
        .execute(params![event_id, date, raw, account])?;
        fill(conn, event_id, &read(raw), READER_VERSION)?;
    }
    Ok(())
}

/// Fill the rows of `event_ids` through the reader, each with no account
/// taking `account`. A restore calls it for the rows it placed, which may
/// carry only the columns the table had when they were written.
pub(crate) fn fill_placed(
    conn: &Connection,
    event_ids: &[String],
    account: Option<&str>,
) -> SqlResult<()> {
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
/// carried out of a damaged file whose columns it cannot vouch for.
pub(crate) fn refill_all(conn: &Connection) -> SqlResult<()> {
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
/// after. Every read below states it, and nothing else reads the table for a
/// screen.
macro_rules! offered {
    () => {
        "departed_at IS NULL
         AND (account_ref IS NULL OR :account IS NULL OR account_ref = :account)
         AND absent_since IS NULL AND hidden_there IS NULL AND hidden IS NOT 1
         AND (gone_at IS NULL OR (last_day < :today AND paired_ref IS NOT NULL))
         AND (:before IS NULL OR first_day < :before)"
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

#[cfg(test)]
#[path = "tests/calendar_store.rs"]
mod tests;
