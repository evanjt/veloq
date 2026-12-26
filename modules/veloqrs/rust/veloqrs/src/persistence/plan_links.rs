//! Where a plan entry stands with a calendar it may be sent to.
//!
//! The one owner of `plan_links`. A row per connector, account and entry says
//! which event the entry is there, what each side last agreed, the other
//! side's words while the athlete has not answered, and whether the athlete
//! asked for the change. The entry is a line of the week plan, named by its
//! id, or an event a source sent, named `event:` and its id.
//!
//! The exchange's switch, [`EXCHANGE_KEY`], names the account it is on for.
//! A link of any other account is idle: no pass reads it and no command
//! marks it. An event Veloq sent carries `veloq:` and the line's id as its
//! external id, and while the line is held it is never drawn beside it,
//! whatever a link or the switch says: the offered filter in
//! `calendar_store` leaves it out, and its pairs read as the line's.
#![allow(
    dead_code,
    reason = "the exchange's pass and the day sheet's answers call these as they land"
)]

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::Value;

use super::calendar::{FfiPlannedCategory, category};

mod switch;
pub use switch::*;

/// The connector a link to intervals.icu names.
pub(crate) const INTERVALS: &str = "intervals";

/// The exchange's switch: JSON `{"account":…,"leaving":bool}`, the account it
/// is on for, or that it is leaving. Absent reads as off. It names an account,
/// so it is the library's and no backup carries it.
pub(crate) const EXCHANGE_KEY: &str = "__plan_exchange";

/// What an event Veloq sent carries before the line's id as its external id.
pub(crate) const EXTERNAL_PREFIX: &str = "veloq:";

/// What a subject naming a received event starts with.
pub(crate) const EVENT_PREFIX: &str = "event:";

/// Where a link stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LinkState {
    /// Chosen to go, never sent.
    Owed,
    /// Sent, or restored from a backup, and its event not yet read.
    Unconfirmed,
    /// Both sides agreed.
    Linked,
    /// Changed on both sides, the other side's words held.
    KeptBoth,
    /// Confirmed gone there, kept here.
    RemovedThere,
    /// The server or a rule said no, with the reason.
    Refused,
    /// A deletion there is owed.
    Removing,
    /// The exchange was turned off with its entries to be removed there.
    Leaving,
    /// The athlete said this entry and a received one are the same session.
    Same,
}

impl LinkState {
    const ALL: [Self; 9] = [
        Self::Owed,
        Self::Unconfirmed,
        Self::Linked,
        Self::KeptBoth,
        Self::RemovedThere,
        Self::Refused,
        Self::Removing,
        Self::Leaving,
        Self::Same,
    ];

    pub(crate) const fn stored(self) -> &'static str {
        match self {
            Self::Owed => "owed",
            Self::Unconfirmed => "unconfirmed",
            Self::Linked => "linked",
            Self::KeptBoth => "kept_both",
            Self::RemovedThere => "removed_there",
            Self::Refused => "refused",
            Self::Removing => "removing",
            Self::Leaving => "leaving",
            Self::Same => "same",
        }
    }

    pub(crate) fn parse(stored: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|state| state.stored() == stored)
    }

    /// Whether a deletion there is still owed, which no backup carries.
    pub(crate) const fn deletion_owed(self) -> bool {
        matches!(self, Self::Removing | Self::Leaving)
    }

    /// What a backup's link comes back as: an agreement is read again before
    /// anything is compared, so it returns unconfirmed.
    pub(crate) const fn restored(self) -> Self {
        match self {
            Self::Linked | Self::KeptBoth => Self::Unconfirmed,
            other => other,
        }
    }
}

/// One link as stored.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct PlanLink {
    pub connector: String,
    pub account_ref: String,
    /// A line's id, or [`EVENT_PREFIX`] and a received event's id.
    pub subject: String,
    pub remote_id: Option<String>,
    pub external_id: Option<String>,
    pub made_here: bool,
    pub state: LinkState,
    /// Each field as Veloq sent it, JSON.
    pub agreed_local: Option<String>,
    /// Each field as the server answered it, JSON.
    pub agreed_remote: Option<String>,
    /// The other side's words, held until the athlete answers.
    pub theirs: Option<String>,
    /// The whole event, while its deletion is owed.
    pub last_body: Option<String>,
    /// Unit: epoch_second.
    pub asked_at: Option<i64>,
    pub reason: Option<String>,
    /// Unit: epoch_second.
    pub updated_at: i64,
}

/// The subject naming a received event.
pub(crate) fn event_subject(event_id: &str) -> String {
    format!("{EVENT_PREFIX}{event_id}")
}

/// The external id an event Veloq sends for a line carries.
pub(crate) fn external_id_of(line_id: &str) -> String {
    format!("{EXTERNAL_PREFIX}{line_id}")
}

/// Where the exchange stands: the account it is on for, or leaving.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct Exchange {
    pub account: String,
    #[serde(default)]
    pub leaving: bool,
}

/// The exchange's switch as stored, `None` when it is off. A value this build
/// cannot read is off.
pub(crate) fn exchange(conn: &Connection) -> SqlResult<Option<Exchange>> {
    Ok(super::settings::setting_from(conn, EXCHANGE_KEY)?
        .and_then(|raw| serde_json::from_str::<Exchange>(&raw).ok())
        .filter(|exchange| !exchange.account.trim().is_empty()))
}

/// Write the switch, or take it off with `None`, inside the caller's write.
pub(crate) fn set_exchange(conn: &Connection, to: Option<&Exchange>) -> SqlResult<()> {
    match to {
        None => super::settings::delete_setting_on(conn, EXCHANGE_KEY),
        Some(exchange) => {
            let value = serde_json::to_string(exchange)
                .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
            conn.prepare_cached(
                "INSERT INTO settings (key, value, updated_at)
                 VALUES (?1, ?2, strftime('%s', 'now'))
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                     updated_at = excluded.updated_at
                 WHERE settings.value IS NOT excluded.value",
            )?
            .execute(params![EXCHANGE_KEY, value])?;
            Ok(())
        }
    }
}

/// The account the exchange is on for, when it is on and the calendar source
/// holds that account now. Leaving is not on, and neither is a switch made
/// for an account the library no longer holds.
pub(crate) fn on_for(conn: &Connection) -> SqlResult<Option<String>> {
    let Some(exchange) = exchange(conn)? else {
        return Ok(None);
    };
    if exchange.leaving {
        return Ok(None);
    }
    let held = super::calendar_store::calendar_account(conn)?;
    Ok((held.as_deref() == Some(exchange.account.as_str())).then_some(exchange.account))
}

/// Whether the switch still names `account`, on or leaving, and the calendar
/// source still holds it. A pass reads this before each request and inside
/// each write of an answer, since either can change while a request is out.
pub(crate) fn still_for(conn: &Connection, account: &str) -> SqlResult<bool> {
    let Some(exchange) = exchange(conn)? else {
        return Ok(false);
    };
    if exchange.account != account {
        return Ok(false);
    }
    Ok(super::calendar_store::calendar_account(conn)?.as_deref() == Some(account))
}

/// Take one link away, inside the caller's write.
pub(crate) fn remove(
    conn: &Connection,
    (connector, account, subject): (&str, &str, &str),
) -> SqlResult<()> {
    conn.prepare_cached(
        "DELETE FROM plan_links WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3",
    )?
    .execute(params![connector, account, subject])?;
    Ok(())
}

const SELECT: &str = "SELECT connector, account_ref, subject, remote_id, external_id, made_here,
        state, agreed_local, agreed_remote, theirs, last_body, asked_at, reason, updated_at
     FROM plan_links";

/// A row whose state this build cannot read is no link it can act on.
fn read_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Option<PlanLink>> {
    let Some(state) = LinkState::parse(&row.get::<_, String>(6)?) else {
        return Ok(None);
    };
    Ok(Some(PlanLink {
        connector: row.get(0)?,
        account_ref: row.get(1)?,
        subject: row.get(2)?,
        remote_id: row.get(3)?,
        external_id: row.get(4)?,
        made_here: row.get::<_, i64>(5)? != 0,
        state,
        agreed_local: row.get(7)?,
        agreed_remote: row.get(8)?,
        theirs: row.get(9)?,
        last_body: row.get(10)?,
        asked_at: row.get(11)?,
        reason: row.get(12)?,
        updated_at: row.get(13)?,
    }))
}

/// One link, `None` when the entry has none for that connector and account.
pub(crate) fn read(
    conn: &Connection,
    connector: &str,
    account: &str,
    subject: &str,
) -> SqlResult<Option<PlanLink>> {
    Ok(conn
        .prepare_cached(&format!(
            "{SELECT} WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3"
        ))?
        .query_row(params![connector, account, subject], read_row)
        .optional()?
        .flatten())
}

/// The links a pass works on: those of the account the exchange is on for,
/// or is leaving, by subject. Every other account's are idle, and none is
/// answered while the switch is off.
pub(crate) fn active(conn: &Connection) -> SqlResult<Vec<PlanLink>> {
    let Some(exchange) = exchange(conn)? else {
        return Ok(Vec::new());
    };
    if super::calendar_store::calendar_account(conn)?.as_deref() != Some(exchange.account.as_str())
    {
        return Ok(Vec::new());
    }
    let rows = conn
        .prepare_cached(&format!(
            "{SELECT} WHERE connector = ?1 AND account_ref = ?2 ORDER BY subject"
        ))?
        .query_map(params![INTERVALS, exchange.account], read_row)?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows.into_iter().flatten().collect())
}

/// Whether the event `event_id` is an illness or injury mark, which never has
/// a link. An event not held is not one.
fn health_mark(conn: &Connection, event_id: &str) -> SqlResult<bool> {
    let held: Option<Option<String>> = conn
        .prepare_cached("SELECT category FROM calendar_event_bodies WHERE event_id = ?1")?
        .query_row([event_id], |row| row.get(0))
        .optional()?;
    Ok(matches!(
        category(held.flatten().as_deref()).0,
        FfiPlannedCategory::Ill | FfiPlannedCategory::Injured
    ))
}

/// The refusal for a link that would name an illness or injury mark, by its
/// subject or by the event it stands for.
fn refusal(conn: &Connection, link: &PlanLink) -> Result<Option<&'static str>, String> {
    let events = link
        .subject
        .strip_prefix(EVENT_PREFIX)
        .into_iter()
        .chain(link.remote_id.as_deref());
    for event in events {
        if health_mark(conn, event).map_err(|e| e.to_string())? {
            return Ok(Some(
                "an illness or injury mark is shown as received and never sent",
            ));
        }
    }
    Ok(None)
}

/// Write a link as given, over the one held, inside the caller's write. The
/// other side's words are never touched here: [`keep_both`] holds them and
/// only the athlete's answer, [`answer_held`], lets them go. A link naming an
/// illness or injury mark is refused.
pub(crate) fn put(conn: &Connection, link: &PlanLink) -> Result<(), String> {
    if let Some(refused) = refusal(conn, link)? {
        return Err(refused.into());
    }
    conn.prepare_cached(
        "INSERT INTO plan_links (connector, account_ref, subject, remote_id, external_id,
             made_here, state, agreed_local, agreed_remote, theirs, last_body, asked_at,
             reason, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT (connector, account_ref, subject) DO UPDATE SET
             remote_id = excluded.remote_id, external_id = excluded.external_id,
             made_here = excluded.made_here, state = excluded.state,
             agreed_local = excluded.agreed_local, agreed_remote = excluded.agreed_remote,
             last_body = excluded.last_body, asked_at = excluded.asked_at,
             reason = excluded.reason, updated_at = excluded.updated_at",
    )
    .and_then(|mut statement| {
        statement.execute(params![
            link.connector,
            link.account_ref,
            link.subject,
            link.remote_id,
            link.external_id,
            i64::from(link.made_here),
            link.state.stored(),
            link.agreed_local,
            link.agreed_remote,
            link.theirs,
            link.last_body,
            link.asked_at,
            link.reason,
            link.updated_at,
        ])
    })
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Hold the other side's words and mark the link changed on both sides, in one
/// statement inside the caller's write, so nothing is sent before they are
/// kept. Answers whether a link was there to mark.
pub(crate) fn keep_both(
    conn: &Connection,
    (connector, account, subject): (&str, &str, &str),
    theirs: &str,
    now: i64,
) -> SqlResult<bool> {
    let marked = conn
        .prepare_cached(
            "UPDATE plan_links SET state = 'kept_both', theirs = ?4, updated_at = ?5
             WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3",
        )?
        .execute(params![connector, account, subject, theirs, now])?;
    Ok(marked > 0)
}

/// The athlete's answer to words held on both sides: either way the held copy
/// goes, and the link stands as agreed until the next read compares it.
pub(crate) fn answer_held(
    conn: &Connection,
    (connector, account, subject): (&str, &str, &str),
    now: i64,
) -> SqlResult<()> {
    conn.prepare_cached(
        "UPDATE plan_links SET theirs = NULL, updated_at = ?4,
             state = CASE state WHEN 'kept_both' THEN 'linked' ELSE state END
         WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3",
    )?
    .execute(params![connector, account, subject, now])?;
    Ok(())
}

/// What one command of the athlete touched, for [`mark_asked`].
#[derive(Debug, Default)]
pub(crate) struct Touched<'a> {
    /// Lines the command added.
    pub added: Vec<&'a str>,
    /// Lines it changed or removed.
    pub changed: Vec<&'a str>,
    /// Received events whose change in Veloq it wrote.
    pub events: Vec<&'a str>,
    /// Received events it changed where nothing was changed before, which go
    /// to the calendar when the event may be changed there.
    pub new_events: Vec<&'a str>,
    /// Received events whose every change in Veloq it took away.
    pub cleared_events: Vec<&'a str>,
}

/// Why a received body may not be changed there from here: a lock the source
/// sets, or a kind this app only shows. `None` when it may be.
pub(crate) fn event_lock(raw: &str) -> Option<super::calendar::FfiLockReason> {
    let Ok(body) = serde_json::from_str::<Value>(raw) else {
        return Some(super::calendar::FfiLockReason::ReceivedOnly);
    };
    let (kind, _) = category(body.get("category").and_then(Value::as_str));
    super::calendar_fields::changes(&body, kind).locked
}

/// Whether a received event of `account` may be changed there from here:
/// held, not gone, of that account, and with no lock on it.
pub(crate) fn event_may_change(
    conn: &Connection,
    account: &str,
    event_id: &str,
) -> SqlResult<bool> {
    let held: Option<(String, Option<String>)> = conn
        .prepare_cached(
            "SELECT raw, account_ref FROM calendar_event_bodies
             WHERE event_id = ?1 AND gone_at IS NULL AND departed_at IS NULL",
        )?
        .query_row([event_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    let Some((raw, owner)) = held else {
        return Ok(false);
    };
    if owner.is_some_and(|owner| owner != account) {
        return Ok(false);
    }
    Ok(event_lock(&raw).is_none())
}

/// Owe the deletion of a received event, inside the athlete's own write: the
/// link says `removing` with the whole body held and the ask stamped, so the
/// pass sends the deletion by id once the Undo has gone. Refused while the
/// exchange is off, for an event Veloq made, and for one that may not be
/// changed there.
pub(crate) fn owe_event_deletion(conn: &Connection, event_id: &str, now: i64) -> Result<(), String> {
    let account = on_for(conn)
        .map_err(|e| e.to_string())?
        .ok_or("the exchange is off")?;
    let own = line_of_event(conn, event_id).map_err(|e| e.to_string())?;
    if own.is_some() || !event_may_change(conn, &account, event_id).map_err(|e| e.to_string())? {
        return Err("that event may not be deleted on intervals.icu from here".into());
    }
    super::settings::delete_setting_on(conn, super::settings::settings_keys::PLAN_DELETE_REFUSED)
        .map_err(|e| e.to_string())?;
    let raw: String = conn
        .prepare_cached("SELECT raw FROM calendar_event_bodies WHERE event_id = ?1")
        .and_then(|mut statement| statement.query_row([event_id], |row| row.get(0)))
        .map_err(|e| e.to_string())?;
    put(
        conn,
        &PlanLink {
            connector: INTERVALS.to_owned(),
            account_ref: account,
            subject: event_subject(event_id),
            remote_id: Some(event_id.to_owned()),
            external_id: None,
            made_here: false,
            state: LinkState::Removing,
            agreed_local: None,
            agreed_remote: None,
            theirs: None,
            last_body: Some(raw),
            asked_at: Some(now),
            reason: None,
            updated_at: now,
        },
    )
}

/// Drop a received event's owed deletion, inside the caller's write. Answers
/// whether one was owed.
pub(crate) fn withdraw_event_deletion(conn: &Connection, event_id: &str) -> SqlResult<bool> {
    let dropped = conn
        .prepare_cached(
            "DELETE FROM plan_links WHERE subject = ?1 AND state = 'removing' AND made_here = 0",
        )?
        .execute([event_subject(event_id)])?;
    Ok(dropped > 0)
}

/// Drop every received event's owed deletion, inside the caller's write, and
/// draw each event again: the exchange went off or the source refused.
pub(crate) fn withdraw_event_deletions(conn: &Connection) -> SqlResult<()> {
    let owed: Vec<String> = conn
        .prepare_cached(
            "SELECT subject FROM plan_links WHERE state = 'removing' AND made_here = 0
               AND subject LIKE 'event:%'",
        )?
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<SqlResult<_>>()?;
    for subject in owed {
        if let Some(event_id) = subject.strip_prefix(EVENT_PREFIX)
            && withdraw_event_deletion(conn, event_id)?
        {
            super::plan_stand_ins::unhide(conn, event_id)
                .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
        }
    }
    Ok(())
}

/// Say the athlete asked for what their command touched, inside the
/// command's own write, and only while the exchange is on for the account
/// the library holds. A link held for the subject is stamped. A line the
/// command added, and that is not kept in Veloq only, is owed to that
/// account. A received event changed for the first time, and not locked
/// there, is owed by id, and one with no change left loses its link. A pass
/// and a restore never call this.
pub(crate) fn mark_asked(conn: &Connection, touched: &Touched<'_>, now: i64) -> SqlResult<()> {
    let Some(account) = on_for(conn)? else {
        return Ok(());
    };
    let mut stamp = conn.prepare_cached(
        "UPDATE plan_links SET asked_at = ?4, updated_at = ?4
         WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3",
    )?;
    for line in touched.added.iter().chain(&touched.changed) {
        stamp.execute(params![INTERVALS, account, line, now])?;
    }
    for event in &touched.events {
        stamp.execute(params![INTERVALS, account, event_subject(event), now])?;
    }
    let mut owe = conn.prepare_cached(
        "INSERT INTO plan_links (connector, account_ref, subject, external_id, made_here,
             state, asked_at, updated_at)
         SELECT ?1, ?2, l.id, ?3, 1, 'owed', ?4, ?4 FROM week_plan_lines l
         WHERE l.id = ?5 AND COALESCE(l.only_in_veloq, 0) = 0
         ON CONFLICT (connector, account_ref, subject) DO NOTHING",
    )?;
    for line in &touched.added {
        owe.execute(params![INTERVALS, account, external_id_of(line), now, line])?;
    }
    // A first change to a received event goes there by id, under no external
    // id of ours. A locked event's change stays in Veloq.
    let mut link_event = conn.prepare_cached(
        "INSERT INTO plan_links (connector, account_ref, subject, remote_id, made_here,
             state, asked_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 0, 'owed', ?5, ?5)
         ON CONFLICT (connector, account_ref, subject) DO UPDATE SET
             asked_at = excluded.asked_at, updated_at = excluded.updated_at
         WHERE plan_links.state NOT IN ('same', 'removing', 'leaving')",
    )?;
    for event in &touched.new_events {
        if event_may_change(conn, &account, event)? {
            link_event.execute(params![
                INTERVALS,
                account,
                event_subject(event),
                event,
                now
            ])?;
        }
    }
    // Nothing is left to send once every change is taken away. A deletion
    // owed is the athlete's own and stays.
    let mut unlink = conn.prepare_cached(
        "DELETE FROM plan_links
         WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3
           AND state NOT IN ('removing', 'leaving')",
    )?;
    for event in &touched.cleared_events {
        unlink.execute(params![INTERVALS, account, event_subject(event)])?;
    }
    Ok(())
}

/// Name the line `to` wherever a link names the line `from`, inside the
/// caller's write: a restored line that is a held one. A link the held line
/// already has for that connector and account stands, and the other goes.
pub(crate) fn rename_line(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    conn.prepare_cached("UPDATE OR IGNORE plan_links SET subject = ?2 WHERE subject = ?1")?
        .execute(params![from, to])?;
    conn.prepare_cached("DELETE FROM plan_links WHERE subject = ?1")?
        .execute([from])?;
    Ok(())
}

/// An own entry and the received event the athlete said it is the same
/// session as.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiSameMark")]
pub struct SameMark {
    pub line_id: String,
    pub event_id: String,
}

/// The event a line is said to be the same as, when the link is the calendar
/// account's and the line is held.
pub(crate) fn same_mark_of(conn: &Connection, line: &str) -> SqlResult<Option<SameMark>> {
    Ok(same_lines(conn)?
        .into_iter()
        .find(|(_, held)| held == line)
        .map(|(event_id, line_id)| SameMark { line_id, event_id }))
}

/// Put a line's word back to a mark, or to none, inside the caller's write.
pub(crate) fn put_back_same(
    conn: &Connection,
    line: &str,
    mark: Option<&SameMark>,
    now: i64,
) -> Result<(), String> {
    unmark_same(conn, line).map_err(|e| e.to_string())?;
    match mark {
        Some(mark) => mark_same(conn, line, &mark.event_id, now),
        None => Ok(()),
    }
}

/// The rows a backup carries: none whose deletion there is owed, and none
/// whose entry is gone. A received event's entry stays while its body or the
/// athlete's change to it is held.
pub(crate) const BACKUP_FILTER: &str = "state NOT IN ('removing', 'leaving')
     AND (EXISTS (SELECT 1 FROM week_plan_lines l WHERE l.id = plan_links.subject)
          OR (substr(subject, 1, 6) = 'event:'
              AND (EXISTS (SELECT 1 FROM calendar_event_bodies b
                           WHERE b.event_id = substr(plan_links.subject, 7))
                   OR EXISTS (SELECT 1 FROM plan_stand_ins s
                              WHERE s.event_id = substr(plan_links.subject, 7)))))
     ORDER BY connector, account_ref, subject";

/// Place a link a backup carried, inside the restore's write. An agreement
/// comes back unconfirmed, so the event is read again before anything is
/// compared, and nothing is asked, so the first pass sends nothing. Words held
/// on both sides stay until the athlete answers. A deletion owed is never
/// placed, nor a link naming an illness or injury mark. The link held here
/// wins. A row this build cannot read is dropped as placed.
pub(crate) fn place(
    conn: &Connection,
    values: &serde_json::Map<String, Value>,
) -> Result<bool, String> {
    let text = |key: &str| values.get(key).and_then(Value::as_str).map(str::to_owned);
    let (Some(connector), Some(account), Some(subject), Some(state)) = (
        text("connector"),
        text("account_ref"),
        text("subject"),
        text("state").as_deref().and_then(LinkState::parse),
    ) else {
        return Ok(true);
    };
    if state.deletion_owed() {
        return Ok(true);
    }
    let link = PlanLink {
        connector,
        account_ref: account,
        subject,
        remote_id: text("remote_id"),
        external_id: text("external_id"),
        made_here: values.get("made_here").and_then(Value::as_i64).unwrap_or(0) != 0,
        state: state.restored(),
        agreed_local: text("agreed_local"),
        agreed_remote: text("agreed_remote"),
        theirs: text("theirs"),
        last_body: None,
        asked_at: None,
        reason: text("reason"),
        updated_at: values
            .get("updated_at")
            .and_then(Value::as_i64)
            .unwrap_or(0),
    };
    if refusal(conn, &link)?.is_some() {
        return Ok(true);
    }
    conn.prepare_cached(
        "INSERT INTO plan_links (connector, account_ref, subject, remote_id, external_id,
             made_here, state, agreed_local, agreed_remote, theirs, last_body, asked_at,
             reason, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, NULL, ?11, ?12)
         ON CONFLICT (connector, account_ref, subject) DO NOTHING",
    )
    .and_then(|mut statement| {
        statement.execute(params![
            link.connector,
            link.account_ref,
            link.subject,
            link.remote_id,
            link.external_id,
            i64::from(link.made_here),
            link.state.stored(),
            link.agreed_local,
            link.agreed_remote,
            link.theirs,
            link.reason,
            link.updated_at,
        ])
    })
    .map_err(|e| e.to_string())?;
    Ok(true)
}

/// The bytes the links hold toward the plan's budget.
pub(crate) const BYTES_SQL: &str = "SELECT COALESCE(SUM(
         COALESCE(LENGTH(CAST(agreed_local AS BLOB)), 0)
       + COALESCE(LENGTH(CAST(agreed_remote AS BLOB)), 0)
       + COALESCE(LENGTH(CAST(theirs AS BLOB)), 0)
       + COALESCE(LENGTH(CAST(last_body AS BLOB)), 0)
       + COALESCE(LENGTH(CAST(reason AS BLOB)), 0)), 0)
     FROM plan_links";

/// A held event Veloq sent for a line: the line, the event, and the activity
/// the source paired it with, as the source names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SentEvent {
    pub line: String,
    pub event: String,
    pub paired_ref: Option<String>,
}

/// The held events of the calendar's account that carry the external id of
/// any of `lines`. Each is that line as sent, so it is never drawn beside it.
pub(crate) fn sent_events(conn: &Connection, lines: &[String]) -> SqlResult<Vec<SentEvent>> {
    if lines.is_empty() {
        return Ok(Vec::new());
    }
    let account = super::calendar_store::calendar_account(conn)?;
    let listed = serde_json::to_string(lines).unwrap_or_else(|_| "[]".to_owned());
    conn.prepare_cached(
        "SELECT substr(external_id, 7), event_id, paired_ref FROM calendar_event_bodies
         WHERE external_id IS NOT NULL
           AND external_id IN (SELECT 'veloq:' || value FROM json_each(?1))
           AND departed_at IS NULL
           AND (account_ref IS NULL OR ?2 IS NULL OR account_ref = ?2)
         ORDER BY event_id",
    )?
    .query_map(params![listed, account], |row| {
        Ok(SentEvent {
            line: row.get(0)?,
            event: row.get(1)?,
            paired_ref: row.get(2)?,
        })
    })?
    .collect()
}

/// What intervals.icu said when it could not send an event on to the athlete's
/// services, by the line the event was sent for. A line with none is absent.
pub(crate) fn sent_push_errors(
    conn: &Connection,
    lines: &[String],
) -> SqlResult<std::collections::HashMap<String, Vec<String>>> {
    let mut errors = std::collections::HashMap::new();
    if lines.is_empty() {
        return Ok(errors);
    }
    let account = super::calendar_store::calendar_account(conn)?;
    let listed = serde_json::to_string(lines).unwrap_or_else(|_| "[]".to_owned());
    let rows: Vec<(String, String)> = conn
        .prepare_cached(
            "SELECT substr(external_id, 7), raw FROM calendar_event_bodies
             WHERE external_id IS NOT NULL
               AND external_id IN (SELECT 'veloq:' || value FROM json_each(?1))
               AND departed_at IS NULL
               AND (account_ref IS NULL OR ?2 IS NULL OR account_ref = ?2)
             ORDER BY event_id",
        )?
        .query_map(params![listed, account], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    for (line, raw) in rows {
        let found = push_errors_of(&raw);
        if !found.is_empty() {
            errors.entry(line).or_insert(found);
        }
    }
    Ok(errors)
}

/// The `push_errors` of a stored event body: a list of words, or one string.
/// Blank words are dropped.
pub(crate) fn push_errors_of(raw: &str) -> Vec<String> {
    let Ok(event) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let words = |value: &Value| value.as_str().map(str::trim).filter(|w| !w.is_empty()).map(str::to_owned);
    match event.get("push_errors") {
        Some(Value::Array(list)) => list.iter().filter_map(words).collect(),
        Some(one) => words(one).into_iter().collect(),
        None => Vec::new(),
    }
}

/// The held line an event stands for, when Veloq sent it for a line still held.
pub(crate) fn line_of_event(conn: &Connection, event_id: &str) -> SqlResult<Option<String>> {
    conn.prepare_cached(
        "SELECT l.id FROM calendar_event_bodies b
         JOIN week_plan_lines l ON l.id = substr(b.external_id, 7)
         WHERE b.event_id = ?1 AND substr(b.external_id, 1, 6) = 'veloq:'",
    )?
    .query_row([event_id], |row| row.get(0))
    .optional()
}

/// The held events that still stand for a line being removed: those carrying
/// its external id, and the one a link of the calendar's account names. An
/// illness or injury mark, and a kind never changed in Veloq, are left out.
pub(crate) fn events_left_by(conn: &Connection, line: &str) -> SqlResult<Vec<String>> {
    let account = super::calendar_store::calendar_account(conn)?;
    let found: Vec<(String, Option<String>)> = conn
        .prepare_cached(
            "SELECT event_id, category FROM calendar_event_bodies
             WHERE departed_at IS NULL AND gone_at IS NULL
               AND (external_id = ?1
                    OR event_id IN (SELECT remote_id FROM plan_links
                                    WHERE subject = ?2 AND remote_id IS NOT NULL
                                      AND account_ref = ?3))
             ORDER BY event_id",
        )?
        .query_map(params![external_id_of(line), line, account], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?
        .collect::<SqlResult<_>>()?;
    Ok(found
        .into_iter()
        .filter(|(_, kind)| {
            matches!(
                category(kind.as_deref()).0,
                FfiPlannedCategory::Workout
                    | FfiPlannedCategory::Race
                    | FfiPlannedCategory::Note
                    | FfiPlannedCategory::Holiday
            )
        })
        .map(|(event, _)| event)
        .collect())
}

/// The received events the athlete said are one of their own entries, by
/// event id to the line's id. Only the calendar's account counts, and only a
/// line still held: a link another account made is idle, and when the line
/// goes the event is drawn again.
pub(crate) fn same_lines(
    conn: &Connection,
) -> SqlResult<std::collections::HashMap<String, String>> {
    let Some(account) = super::calendar_store::calendar_account(conn)? else {
        return Ok(std::collections::HashMap::new());
    };
    conn.prepare_cached(
        "SELECT p.remote_id, p.subject FROM plan_links p
         JOIN week_plan_lines l ON l.id = p.subject
         WHERE p.connector = ?1 AND p.account_ref = ?2 AND p.state = 'same'
           AND p.remote_id IS NOT NULL",
    )?
    .query_map(params![INTERVALS, account], |row| {
        Ok((row.get(0)?, row.get(1)?))
    })?
    .collect()
}

/// Say the line and the received event are the same session, inside the
/// caller's write. Nothing is sent and no text moves. Refused when the line
/// or the event already has a link, and for an illness or injury mark.
pub(crate) fn mark_same(
    conn: &Connection,
    line: &str,
    event_id: &str,
    now: i64,
) -> Result<(), String> {
    let account = super::calendar_store::calendar_account(conn)
        .map_err(|e| e.to_string())?
        .ok_or("no calendar account")?;
    let held: bool = conn
        .prepare_cached("SELECT EXISTS (SELECT 1 FROM week_plan_lines WHERE id = ?1)")
        .and_then(|mut s| s.query_row([line], |row| row.get(0)))
        .map_err(|e| e.to_string())?;
    if !held {
        return Err("the entry is not held".into());
    }
    for subject in [line.to_owned(), event_subject(event_id)] {
        if read(conn, INTERVALS, &account, &subject)
            .map_err(|e| e.to_string())?
            .is_some_and(|link| link.state != LinkState::Same)
        {
            return Err("the entry already has a link".into());
        }
    }
    put(
        conn,
        &PlanLink {
            connector: INTERVALS.to_owned(),
            account_ref: account,
            subject: line.to_owned(),
            remote_id: Some(event_id.to_owned()),
            external_id: None,
            made_here: false,
            state: LinkState::Same,
            agreed_local: None,
            agreed_remote: None,
            theirs: None,
            last_body: None,
            asked_at: None,
            reason: None,
            updated_at: now,
        },
    )
}

/// Say the line is not the same as its event, or undo saying so, inside the
/// caller's write. Answers whether a `same` link was there.
pub(crate) fn unmark_same(conn: &Connection, line: &str) -> SqlResult<bool> {
    let Some(account) = super::calendar_store::calendar_account(conn)? else {
        return Ok(false);
    };
    let removed = conn
        .prepare_cached(
            "DELETE FROM plan_links
             WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3 AND state = 'same'",
        )?
        .execute(params![INTERVALS, account, line])?;
    Ok(removed > 0)
}
