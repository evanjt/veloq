//! The exchange's switch as the athlete turns it: what would go, the one
//! command that turns it on with every mark the athlete ticked, and where each
//! of their entries stands with the calendar.
//!
//! Turning it on writes the switch, the ticked entries' links and the ticked
//! pairings' marks in one transaction, so a failure leaves it off with
//! nothing asked. An entry not ticked gets no link and stays in Veloq. No
//! backup carries the switch, so a restored, upgraded or development library
//! opens with it off, and a restored link comes back with nothing asked.

use std::collections::{BTreeSet, HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::{
    Exchange, INTERVALS, LinkState, PlanLink, SELECT, answer_held, external_id_of, on_for, read,
    read_row, set_exchange,
};
use crate::net::exchange::{Entry, Fields, Stay};
use crate::net::intervals::connector::{self, Context};
use crate::persistence::week_plan::{self, WeekPlanLine};

/// The first and last days any line can hold, for a read of every line.
const FIRST_DAY: &str = "0001-01-01";
const LAST_DAY: &str = "9999-12-31";

/// One entry the list offers to send.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiExchangeOfferEntry")]
pub struct ExchangeOfferEntry {
    pub line_id: String,
    /// The day it would go on: its first day, or the week's Monday for a
    /// note on the week.
    /// Unit: iso_date.
    pub day: String,
    pub sport: String,
    pub text: String,
    pub saved_workout_name: Option<String>,
}

/// What turning the exchange on would send, before anything is asked.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiExchangeOffer")]
pub struct ExchangeOffer {
    /// Entries from today on with no event there yet, by day. Ticked at first.
    pub coming: Vec<ExchangeOfferEntry>,
    /// Earlier entries with no event there, by day. Folded and unticked.
    pub past: Vec<ExchangeOfferEntry>,
    /// Entries sent before and changed since while the exchange was off.
    /// Folded and unticked.
    pub changed: Vec<ExchangeOfferEntry>,
    /// Pairings made before now, not yet sent. Folded and unticked.
    pub pairings: u32,
    /// Entries already there, as after a restore: joined and compared, never
    /// listed as new.
    pub already_there: u32,
}

/// What the athlete ticked when turning the exchange on.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiExchangeTurnOn")]
pub struct ExchangeTurnOn {
    /// The ticked entries, new and changed, by line id.
    pub lines: Vec<String>,
    /// Whether the pairings made before were ticked.
    pub pairings: bool,
}

/// The exchange as the Training plan page draws it.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanExchange")]
pub struct PlanExchange {
    /// Whether the library's calendar comes from an account the exchange can
    /// be on for. Without one the page draws no group.
    pub has_account: bool,
    pub on: bool,
    /// Turned off with its entries still being removed there.
    pub leaving: bool,
    /// When an entry last agreed with its event, `None` before any did.
    /// Unit: epoch_second.
    pub sent_at: Option<f64>,
    /// Entries asked to go and not yet agreed.
    pub to_send: u32,
    /// While leaving, events still to remove there.
    pub to_remove: u32,
    /// While leaving, events the server refused to remove.
    pub could_not_remove: u32,
    /// Entries already there while the switch is off, as after a restore.
    pub already_there: u32,
}

/// Where one of the athlete's entries stands with the calendar, one fixed
/// line on its day sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiEntryExchangeState")]
pub enum EntryExchangeState {
    /// Sent and agreed.
    OnIntervals,
    /// Asked to go, or a removal there owed, and not yet answered.
    Waiting,
    /// Changed on both sides: theirs is held until the athlete picks.
    ChangedOnBoth,
    /// Gone there and kept here.
    RemovedThere,
    /// The server or a rule said no.
    Refused,
    /// Changed here while nothing was asked: "Send this change".
    ChangedHere,
    /// Never sent, and its day has gone.
    StaysPast,
    /// On any day of its week, so there is no day to send it on.
    StaysAnyDay,
    /// A target, which never goes.
    StaysTarget,
    /// Time away with no last day yet.
    StaysAway,
    /// Set to Only in Veloq.
    StaysOnlyHere,
    /// Coming, and not ticked when the exchange was turned on.
    StaysNotChosen,
    /// A received entry with nothing changed here and nothing owed.
    Received,
    /// A received entry its source locks: a change stays in Veloq.
    Locked,
    /// A received entry whose words were changed here on words since changed
    /// there: the words stay in Veloq.
    WordsStay,
}

/// One entry's line on its day sheet.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiEntryExchange")]
pub struct EntryExchange {
    pub state: EntryExchangeState,
    /// Their name, or the first line of their words, while held on both.
    pub theirs: Option<String>,
    /// The server's words when it refused.
    pub reason: Option<String>,
    /// A received entry someone else made: a change of its name, words or
    /// steps asks first.
    pub ask_first: bool,
    /// Why intervals.icu could not send the entry on to the athlete's
    /// services, in its words. Empty when it said nothing.
    pub push_errors: Vec<String>,
    /// The event may be deleted on intervals.icu from here: the exchange is on,
    /// no lock holds it and it is not a kind only shown.
    pub may_delete: bool,
}

/// An answer to an entry's line on its day sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiEntryExchangeAnswer")]
pub enum EntryExchangeAnswer {
    /// Changed on both: their words replace ours, and go.
    UseTheirs,
    /// Changed on both: ours stands.
    KeepMine,
    /// Removed there: sent again as a new event.
    SendAgain,
    /// Changed here with nothing asked, or refused: ask for it now.
    SendChange,
    /// Kept in Veloq only after it was sent: the event stays there and the
    /// link goes, never pulled into again.
    LeaveItThere,
    /// Kept in Veloq only after it was sent: its event is deleted by id.
    RemoveItThere,
}

/// The event each line would go out as, mapped as the pass maps it.
fn mapper(conn: &Connection) -> impl Fn(&WeekPlanLine) -> Entry {
    let units = week_plan::distance_units(conn);
    let settings = crate::persistence::fitness::sport_settings::SportSettings::read(conn);
    move |line: &WeekPlanLine| {
        let items = week_plan::followed_items(line, units);
        let lthr = settings.entry_for(&line.sport).and_then(|entry| entry.lthr);
        let context = Context {
            items: &items,
            sets_words: None,
            lthr,
        };
        connector::event_of(line, context).entry
    }
}

/// Every held line, dated ones by day, then those on no day by week.
fn every_line(conn: &Connection) -> rusqlite::Result<Vec<WeekPlanLine>> {
    let mut lines = week_plan::dated_between(conn, FIRST_DAY, LAST_DAY)?;
    lines.extend(week_plan::undated_between(conn, FIRST_DAY, LAST_DAY)?);
    Ok(lines)
}

/// The links of one account, by subject.
fn links_of(conn: &Connection, account: &str) -> rusqlite::Result<HashMap<String, PlanLink>> {
    let rows = conn
        .prepare_cached(&format!(
            "{SELECT} WHERE connector = ?1 AND account_ref = ?2"
        ))?
        .query_map(params![INTERVALS, account], read_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .flatten()
        .map(|link| (link.subject.clone(), link))
        .collect())
}

/// The external ids of Veloq's own events the store holds for an account.
fn held_externals(conn: &Connection, account: &str) -> rusqlite::Result<HashSet<String>> {
    conn.prepare_cached(
        "SELECT external_id FROM calendar_event_bodies
         WHERE external_id IS NOT NULL AND substr(external_id, 1, 6) = 'veloq:'
           AND departed_at IS NULL AND gone_at IS NULL
           AND (account_ref IS NULL OR account_ref = ?1)",
    )?
    .query_map([account], |row| row.get::<_, String>(0))?
    .collect()
}

/// Whether an entry differs from what it last agreed, field by field, leaving
/// out what the connector names as lost. An entry never agreed has not
/// changed.
fn changed_since_agreed(entry: &Entry, link: &PlanLink) -> bool {
    let Some(agreed) = link
        .agreed_local
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Fields>(raw).ok())
    else {
        return false;
    };
    let keys: BTreeSet<&String> = entry
        .fields
        .keys()
        .chain(agreed.keys())
        .filter(|key| !entry.lost.contains(*key))
        .collect();
    keys.into_iter().any(|key| {
        entry.fields.get(key).unwrap_or(&Value::Null) != agreed.get(key).unwrap_or(&Value::Null)
    })
}

fn offered(line: &WeekPlanLine, day: &str) -> ExchangeOfferEntry {
    ExchangeOfferEntry {
        line_id: line.id.clone(),
        day: day.to_owned(),
        sport: line.sport.clone(),
        text: line.text.clone(),
        saved_workout_name: line.saved_workout_name.clone(),
    }
}

/// What turning the exchange on would send for the calendar's account,
/// against the athlete's `today`. A line that cannot go, is kept in Veloq
/// only, or was said to be the same as a received one is not listed.
pub fn exchange_offer(conn: &Connection, today: &str) -> Result<ExchangeOffer, String> {
    let Some(account) =
        crate::persistence::calendar_store::calendar_account(conn).map_err(|e| e.to_string())?
    else {
        return Ok(ExchangeOffer::default());
    };
    let links = links_of(conn, &account).map_err(|e| e.to_string())?;
    let there = held_externals(conn, &account).map_err(|e| e.to_string())?;
    let map = mapper(conn);
    let mut offer = ExchangeOffer::default();
    let mut already_there = 0_u32;
    for line in every_line(conn).map_err(|e| e.to_string())? {
        let entry = map(&line);
        if entry.only_in_veloq || entry.cannot.is_some() {
            continue;
        }
        let Some(day) = entry.day.clone() else {
            continue;
        };
        let link = links.get(&line.id);
        if there.contains(&external_id_of(&line.id))
            && link.is_none_or(|link| link.state == LinkState::Owed)
        {
            already_there += 1;
            continue;
        }
        match link {
            None => {}
            Some(link) if link.state == LinkState::Owed && link.asked_at.is_none() => {}
            Some(link)
                if matches!(link.state, LinkState::Linked | LinkState::KeptBoth)
                    && link.asked_at.is_none() =>
            {
                if changed_since_agreed(&entry, link) {
                    offer.changed.push(offered(&line, &day));
                }
                continue;
            }
            Some(link) if link.state == LinkState::Unconfirmed && link.asked_at.is_none() => {
                already_there += 1;
                continue;
            }
            Some(_) => continue,
        }
        if day.as_str() >= today {
            offer.coming.push(offered(&line, &day));
        } else {
            offer.past.push(offered(&line, &day));
        }
    }
    offer.already_there = already_there;
    offer.pairings = unsent_pairings(conn).map_err(|e| e.to_string())?;
    Ok(offer)
}

/// The pairings made before now that no calendar has agreed and nobody asked
/// to send.
fn unsent_pairings(conn: &Connection) -> rusqlite::Result<u32> {
    conn.prepare_cached(
        "SELECT COUNT(*) FROM plan_pairs
         WHERE owner IS NOT NULL AND entry IS NOT NULL
           AND asked_at IS NULL AND agreed_event IS NULL",
    )?
    .query_row([], |row| row.get(0))
}

/// Turn the exchange on for the calendar's account, with every mark the
/// athlete ticked, in one transaction. A ticked entry with no link is owed
/// and asked. A ticked one already linked keeps its link and is asked. Ticked
/// pairings are marked asked. Nothing unticked is touched.
pub fn turn_on(conn: &Connection, chosen: &ExchangeTurnOn, now: i64) -> Result<(), String> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let conn: &Connection = &tx;
    let account = crate::persistence::calendar_store::calendar_account(conn)
        .map_err(|e| e.to_string())?
        .ok_or("no calendar account")?;
    set_exchange(
        conn,
        Some(&Exchange {
            account: account.clone(),
            leaving: false,
        }),
    )
    .map_err(|e| e.to_string())?;
    // Turned on part way through a removal: what is still there joins again,
    // and what was removed is offered with its box.
    conn.prepare_cached(
        "UPDATE plan_links SET state = 'unconfirmed', reason = NULL, asked_at = NULL,
             updated_at = ?3
         WHERE connector = ?1 AND account_ref = ?2 AND state = 'leaving'",
    )
    .and_then(|mut statement| statement.execute(params![INTERVALS, account, now]))
    .map_err(|e| e.to_string())?;
    // The statement is dropped before the commit, which takes the transaction.
    {
        let mut owe = conn
            .prepare_cached(
                "INSERT INTO plan_links (connector, account_ref, subject, external_id, made_here,
                 state, asked_at, updated_at)
             SELECT ?1, ?2, l.id, ?3, 1, 'owed', ?4, ?4 FROM week_plan_lines l
             WHERE l.id = ?5 AND COALESCE(l.only_in_veloq, 0) = 0
             ON CONFLICT (connector, account_ref, subject) DO UPDATE SET
                 asked_at = excluded.asked_at, updated_at = excluded.updated_at
             WHERE plan_links.state NOT IN ('same', 'removing', 'leaving')",
            )
            .map_err(|e| e.to_string())?;
        for line in &chosen.lines {
            owe.execute(params![INTERVALS, account, external_id_of(line), now, line])
                .map_err(|e| e.to_string())?;
        }
    }
    if chosen.pairings {
        conn.prepare_cached(
            "UPDATE plan_pairs SET asked_at = ?1
             WHERE owner IS NOT NULL AND entry IS NOT NULL
               AND asked_at IS NULL AND agreed_event IS NULL",
        )
        .and_then(|mut statement| statement.execute([now]))
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Turn the exchange off, leaving what was sent there. Every link stays and
/// idles, so turning it on again joins and compares rather than sending twice.
pub fn turn_off(conn: &Connection) -> Result<(), String> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    // A deletion owed is never sent once the exchange is off.
    super::withdraw_event_deletions(&tx).map_err(|e| e.to_string())?;
    set_exchange(&tx, None).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

/// Turn the exchange off and owe the removal of every event Veloq made, in
/// one transaction. The switch stays on its account as leaving, each link to
/// an event made here becomes `leaving`, and every other link (made
/// elsewhere, said to be the same, or already gone there) is dropped with
/// nothing sent. A pass then deletes by id until none is left.
pub fn turn_off_and_remove(conn: &Connection, now: i64) -> Result<(), String> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let conn: &Connection = &tx;
    let Some(exchange) = super::exchange(conn).map_err(|e| e.to_string())? else {
        return Ok(());
    };
    super::withdraw_event_deletions(conn).map_err(|e| e.to_string())?;
    set_exchange(
        conn,
        Some(&Exchange {
            account: exchange.account.clone(),
            leaving: true,
        }),
    )
    .map_err(|e| e.to_string())?;
    conn.prepare_cached(
        "UPDATE plan_links SET state = 'leaving', reason = NULL, asked_at = ?3, updated_at = ?3
         WHERE connector = ?1 AND account_ref = ?2 AND made_here = 1
           AND state NOT IN ('same', 'removed_there', 'leaving')",
    )
    .and_then(|mut statement| statement.execute(params![INTERVALS, exchange.account, now]))
    .map_err(|e| e.to_string())?;
    conn.prepare_cached(
        "DELETE FROM plan_links WHERE connector = ?1 AND account_ref = ?2 AND state != 'leaving'",
    )
    .and_then(|mut statement| statement.execute(params![INTERVALS, exchange.account]))
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

/// Take the switch off once no link of a leaving exchange is left to
/// answer, inside the caller's write. One kept by a refusal still counts.
/// Answers whether it took the switch off.
pub(crate) fn end_leaving_when_empty(conn: &Connection, account: &str) -> rusqlite::Result<bool> {
    let left: i64 = conn
        .prepare_cached(
            "SELECT COUNT(*) FROM plan_links
             WHERE connector = ?1 AND account_ref = ?2 AND state = 'leaving'",
        )?
        .query_row(params![INTERVALS, account], |row| row.get(0))?;
    if left == 0 && super::exchange(conn)?.is_some_and(|exchange| exchange.leaving) {
        set_exchange(conn, None)?;
        return Ok(true);
    }
    Ok(false)
}

/// The exchange as the Training plan page draws it.
pub fn plan_exchange(conn: &Connection) -> Result<PlanExchange, String> {
    let sql = |e: rusqlite::Error| e.to_string();
    let Some(account) = crate::persistence::calendar_store::calendar_account(conn).map_err(sql)?
    else {
        return Ok(PlanExchange::default());
    };
    let stored = super::exchange(conn).map_err(sql)?;
    let on = on_for(conn).map_err(sql)?.is_some();
    let leaving = stored.as_ref().is_some_and(|exchange| exchange.leaving);
    let (sent_at, to_send): (Option<i64>, u32) = conn
        .prepare_cached(
            "SELECT MAX(CASE WHEN state = 'linked' THEN updated_at END),
                    COUNT(CASE WHEN asked_at IS NOT NULL
                                    AND state IN ('owed', 'unconfirmed', 'linked', 'kept_both',
                                                  'removing', 'leaving')
                               THEN 1 END)
             FROM plan_links WHERE connector = ?1 AND account_ref = ?2",
        )
        .and_then(|mut statement| {
            statement.query_row(params![INTERVALS, account], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
        })
        .map_err(sql)?;
    let (to_remove, could_not_remove): (u32, u32) = if leaving {
        conn.prepare_cached(
            "SELECT COUNT(CASE WHEN reason IS NULL THEN 1 END),
                    COUNT(CASE WHEN reason IS NOT NULL THEN 1 END)
             FROM plan_links WHERE connector = ?1 AND account_ref = ?2 AND state = 'leaving'",
        )
        .and_then(|mut statement| {
            statement.query_row(params![INTERVALS, account], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
        })
        .map_err(sql)?
    } else {
        (0, 0)
    };
    let already_there = if on {
        0
    } else {
        let there = held_externals(conn, &account).map_err(sql)?;
        let held: u32 = conn
            .prepare_cached(
                "SELECT COUNT(*) FROM week_plan_lines l
                 WHERE ('veloq:' || l.id) IN (SELECT value FROM json_each(?1))",
            )
            .and_then(|mut statement| {
                let listed = serde_json::to_string(&there.into_iter().collect::<Vec<_>>())
                    .unwrap_or_else(|_| "[]".to_owned());
                statement.query_row([listed], |row| row.get(0))
            })
            .map_err(sql)?;
        held
    };
    Ok(PlanExchange {
        has_account: true,
        on,
        leaving,
        sent_at: sent_at.map(|at| at as f64),
        to_send,
        to_remove,
        could_not_remove,
        already_there,
    })
}

/// Their name, else the first line of their words, from what is held.
fn theirs_shown(theirs: Option<&str>) -> Option<String> {
    let held: Fields = serde_json::from_str(theirs?).ok()?;
    let text = |key: &str| {
        held.get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_owned)
    };
    text(connector::NAME).or_else(|| {
        text(connector::DESCRIPTION)
            .and_then(|words| words.lines().next().map(|first| first.trim().to_owned()))
    })
}

/// Where each of `lines` stands with the calendar of the account the
/// exchange is on for, by line id, against the athlete's `today`. A line
/// said to be the same as a received one has no line here: its own says so.
pub(crate) fn entry_states(
    conn: &Connection,
    account: &str,
    lines: &[&WeekPlanLine],
    today: &str,
) -> rusqlite::Result<HashMap<String, EntryExchange>> {
    let links = links_of(conn, account)?;
    let map = mapper(conn);
    let ids: Vec<String> = lines.iter().map(|line| line.id.clone()).collect();
    let mut push_errors = super::sent_push_errors(conn, &ids)?;
    let mut states = HashMap::new();
    for &line in lines {
        let entry = map(line);
        let mut theirs = None;
        let mut reason = None;
        let state = match links.get(&line.id) {
            Some(link) => match link.state {
                LinkState::Same => continue,
                LinkState::Removing | LinkState::Leaving => EntryExchangeState::Waiting,
                LinkState::Refused => {
                    reason = link.reason.clone();
                    EntryExchangeState::Refused
                }
                LinkState::RemovedThere => EntryExchangeState::RemovedThere,
                LinkState::KeptBoth => {
                    theirs = theirs_shown(link.theirs.as_deref());
                    EntryExchangeState::ChangedOnBoth
                }
                LinkState::Owed if link.asked_at.is_some() => EntryExchangeState::Waiting,
                LinkState::Owed => stays(&entry, line, today),
                LinkState::Unconfirmed if link.asked_at.is_some() => EntryExchangeState::Waiting,
                LinkState::Unconfirmed => EntryExchangeState::OnIntervals,
                LinkState::Linked if !changed_since_agreed(&entry, link) => {
                    EntryExchangeState::OnIntervals
                }
                LinkState::Linked if link.asked_at.is_some() => EntryExchangeState::Waiting,
                LinkState::Linked => EntryExchangeState::ChangedHere,
            },
            None => stays(&entry, line, today),
        };
        states.insert(
            line.id.clone(),
            EntryExchange {
                state,
                theirs,
                reason,
                ask_first: false,
                push_errors: push_errors.remove(&line.id).unwrap_or_default(),
                may_delete: false,
            },
        );
    }
    Ok(states)
}

/// Where each received event stands with the calendar of the account the
/// exchange is on for, by event id: a change owed, waiting, refused, changed
/// there too, words that stay, a lock, or nothing changed. A kind this app
/// only shows has no line.
pub(crate) fn event_states(
    conn: &Connection,
    account: &str,
    event_ids: &[&str],
) -> rusqlite::Result<HashMap<String, EntryExchange>> {
    use crate::persistence::calendar::{FfiLockReason, FfiMayChange};
    use crate::persistence::plan_stand_ins;

    let mut states = HashMap::new();
    for &event_id in event_ids {
        let raw: Option<String> = conn
            .prepare_cached("SELECT raw FROM calendar_event_bodies WHERE event_id = ?1")?
            .query_row([event_id], |row| row.get(0))
            .optional()?;
        let body = raw
            .as_deref()
            .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
        let (kind, _) = crate::persistence::calendar::category(
            body.as_ref()
                .and_then(|body| body.get("category"))
                .and_then(Value::as_str),
        );
        let changes = body
            .as_ref()
            .map(|body| crate::persistence::calendar_fields::changes(body, kind));
        if changes.is_some_and(|changes| {
            matches!(
                changes.locked,
                Some(FfiLockReason::HealthMark | FfiLockReason::ReceivedOnly)
            )
        }) {
            continue;
        }
        let ask_first = changes.is_some_and(|changes| {
            changes.name == FfiMayChange::AskFirst || changes.words == FfiMayChange::AskFirst
        });
        let may_delete = changes.is_some_and(|changes| {
            changes.locked.is_none() && changes.delete != FfiMayChange::No
        });
        let link = read(conn, INTERVALS, account, &super::event_subject(event_id))?;
        let stand_in = plan_stand_ins::read(conn, event_id)?.filter(|stand_in| stand_in.may_go());
        let mut theirs = None;
        let mut reason = None;
        let state = match (&stand_in, &link) {
            (_, Some(link)) if link.state.deletion_owed() => EntryExchangeState::Waiting,
            _ if changes.is_some_and(|changes| changes.locked.is_some()) => {
                EntryExchangeState::Locked
            }
            (None, _) => EntryExchangeState::Received,
            (Some(_), Some(link)) if link.state == LinkState::Refused => {
                reason = link.reason.clone();
                EntryExchangeState::Refused
            }
            (Some(held), link) => {
                let change = connector::stand_in_of(held, body.as_ref());
                let there = body.as_ref().and_then(connector::remote_of);
                let words_field = change.words.as_ref().map(|words| words.field.clone());
                let words_stay = change.words.as_ref().is_some_and(|words| {
                    there.as_ref().and_then(|event| event.words_hash.as_deref())
                        != Some(words.made_on.as_str())
                });
                let moved: Vec<&String> = change
                    .changes
                    .keys()
                    .filter(|key| Some(*key) != words_field.as_ref())
                    .filter(|key| {
                        there.as_ref().is_some_and(|event| {
                            event.fields.get(*key).unwrap_or(&Value::Null)
                                != change.base.get(*key).unwrap_or(&Value::Null)
                        })
                    })
                    .collect();
                let asked = link
                    .as_ref()
                    .is_some_and(|link| link.asked_at.is_some() && link.state != LinkState::Same);
                let only_words = held.fields.iter().all(|field| {
                    matches!(
                        field,
                        plan_stand_ins::StandInField::Words | plan_stand_ins::StandInField::Steps
                    )
                });
                if asked && !moved.is_empty() {
                    if moved.iter().any(|key| key.as_str() == connector::NAME) {
                        theirs = there
                            .as_ref()
                            .and_then(|event| event.fields.get(connector::NAME))
                            .and_then(Value::as_str)
                            .map(str::to_owned);
                    }
                    EntryExchangeState::ChangedOnBoth
                } else if words_stay && only_words {
                    EntryExchangeState::WordsStay
                } else if asked {
                    EntryExchangeState::Waiting
                } else {
                    EntryExchangeState::ChangedHere
                }
            }
        };
        states.insert(
            event_id.to_owned(),
            EntryExchange {
                state,
                theirs,
                reason,
                ask_first,
                push_errors: Vec::new(),
                may_delete,
            },
        );
    }
    Ok(states)
}

/// Answer a received event's line on its day sheet, in one transaction,
/// while the exchange is on. "Send this change" asks for the athlete's change
/// to go there, the way a change made with the exchange on does. "Keep mine"
/// lays it over the event as it now stands and asks. "Use theirs" takes the
/// change away. A locked event's change stays in Veloq.
pub fn answer_event(
    conn: &Connection,
    event_id: &str,
    answer: EntryExchangeAnswer,
    now: i64,
) -> Result<(), String> {
    use crate::persistence::plan_stand_ins;

    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let conn: &Connection = &tx;
    let account = on_for(conn)
        .map_err(|e| e.to_string())?
        .ok_or("the exchange is off")?;
    let subject = super::event_subject(event_id);
    match answer {
        EntryExchangeAnswer::SendAgain => {
            return Err("a received event is never sent again".into());
        }
        EntryExchangeAnswer::LeaveItThere | EntryExchangeAnswer::RemoveItThere => {
            return Err("a received event is not Veloq's to leave or remove there".into());
        }
        EntryExchangeAnswer::UseTheirs => {
            plan_stand_ins::use_original(conn, event_id).map_err(|refusal| refusal.to_string())?;
            super::remove(conn, (INTERVALS, account.as_str(), subject.as_str()))
                .map_err(|e| e.to_string())?;
        }
        EntryExchangeAnswer::SendChange | EntryExchangeAnswer::KeepMine => {
            plan_stand_ins::read(conn, event_id)
                .map_err(|e| e.to_string())?
                .filter(|stand_in| stand_in.may_go())
                .ok_or("nothing of that event was changed in Veloq that can go there")?;
            if !super::event_may_change(conn, &account, event_id).map_err(|e| e.to_string())? {
                return Err("that event may not be changed on intervals.icu".into());
            }
            if answer == EntryExchangeAnswer::KeepMine {
                plan_stand_ins::keep_mine(conn, event_id, now)?;
            }
            // A refused or unread link is compared afresh: the athlete's tap
            // is the ask, whatever came before.
            conn.prepare_cached(
                "INSERT INTO plan_links (connector, account_ref, subject, remote_id, made_here,
                     state, asked_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, 0, 'owed', ?5, ?5)
                 ON CONFLICT (connector, account_ref, subject) DO UPDATE SET
                     asked_at = excluded.asked_at, updated_at = excluded.updated_at,
                     reason = NULL,
                     state = CASE WHEN plan_links.state IN ('refused', 'unconfirmed')
                                  THEN 'owed' ELSE plan_links.state END
                 WHERE plan_links.state NOT IN ('same', 'removing', 'leaving')",
            )
            .and_then(|mut statement| {
                statement.execute(params![INTERVALS, account, subject, event_id, now])
            })
            .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Why an entry with no link, or one never asked, stays in Veloq.
fn stays(entry: &Entry, line: &WeekPlanLine, today: &str) -> EntryExchangeState {
    if entry.only_in_veloq {
        return EntryExchangeState::StaysOnlyHere;
    }
    match entry.cannot {
        Some(Stay::AnyDay) => return EntryExchangeState::StaysAnyDay,
        Some(Stay::Target) => return EntryExchangeState::StaysTarget,
        Some(Stay::StillAway) => return EntryExchangeState::StaysAway,
        _ => {}
    }
    let day = line.end_day.as_deref().or(entry.day.as_deref());
    if day.is_some_and(|day| day < today) {
        EntryExchangeState::StaysPast
    } else {
        EntryExchangeState::StaysNotChosen
    }
}

/// Answer an entry's line on its day sheet, in one transaction, while the
/// exchange is on for the calendar's account. Each answer is the athlete's
/// own, so what it changes is asked.
pub fn answer_entry(
    conn: &Connection,
    line_id: &str,
    answer: EntryExchangeAnswer,
    now: i64,
) -> Result<(), String> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let conn: &Connection = &tx;
    let account = on_for(conn)
        .map_err(|e| e.to_string())?
        .ok_or("the exchange is off")?;
    let key = (INTERVALS, account.as_str(), line_id);
    let link = read(conn, INTERVALS, &account, line_id)
        .map_err(|e| e.to_string())?
        .ok_or("the entry has no link")?;
    match answer {
        EntryExchangeAnswer::UseTheirs => {
            let theirs = link
                .theirs
                .as_deref()
                .filter(|_| link.state == LinkState::KeptBoth)
                .ok_or("nothing of theirs is held")?;
            let held: Fields = serde_json::from_str(theirs).map_err(|e| e.to_string())?;
            let line = week_plan::line_of(conn, line_id)?.ok_or("the entry is not held")?;
            let pulled = connector::line_pulled(&line, &held);
            week_plan::take_theirs(conn, &pulled.line, now)
                .map_err(|refusal| refusal.to_string())?;
            answer_held(conn, key, now).map_err(|e| e.to_string())?;
        }
        EntryExchangeAnswer::KeepMine => {
            answer_held(conn, key, now).map_err(|e| e.to_string())?;
            ask(conn, key, now)?;
        }
        EntryExchangeAnswer::SendAgain => {
            if link.state != LinkState::RemovedThere {
                return Err("the entry is not removed there".into());
            }
            super::put(
                conn,
                &PlanLink {
                    remote_id: None,
                    state: LinkState::Owed,
                    agreed_local: None,
                    agreed_remote: None,
                    theirs: None,
                    last_body: None,
                    asked_at: Some(now),
                    reason: None,
                    updated_at: now,
                    ..link
                },
            )?;
        }
        EntryExchangeAnswer::LeaveItThere => {
            super::remove(conn, key).map_err(|e| e.to_string())?;
        }
        EntryExchangeAnswer::RemoveItThere => {
            if !link.made_here || link.remote_id.is_none() {
                return Err("the entry has no event of its own there".into());
            }
            super::put(
                conn,
                &PlanLink {
                    state: LinkState::Removing,
                    asked_at: Some(now),
                    updated_at: now,
                    ..link
                },
            )?;
        }
        EntryExchangeAnswer::SendChange => {
            if link.state == LinkState::Refused {
                super::put(
                    conn,
                    &PlanLink {
                        state: if link.remote_id.is_some() {
                            LinkState::Linked
                        } else {
                            LinkState::Owed
                        },
                        asked_at: Some(now),
                        reason: None,
                        updated_at: now,
                        ..link
                    },
                )?;
            } else {
                ask(conn, key, now)?;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Stamp a link asked, inside the caller's write.
fn ask(
    conn: &Connection,
    (connector, account, subject): (&str, &str, &str),
    now: i64,
) -> Result<(), String> {
    conn.prepare_cached(
        "UPDATE plan_links SET asked_at = ?4, updated_at = ?4
         WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3",
    )
    .and_then(|mut statement| statement.execute(params![connector, account, subject, now]))
    .map_err(|e| e.to_string())?;
    Ok(())
}
