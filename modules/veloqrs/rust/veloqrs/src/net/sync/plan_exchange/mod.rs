//! One pass of the plan exchange: read what the calendar holds, reconcile,
//! send, read back, and store both agreed sides.
//!
//! There is no queue. A pass reads the links, the entries and the events the
//! store holds, asks [`reconcile`] what is owed, and carries that out. A link
//! is written `unconfirmed` before its request, so a pass killed between the
//! two finds its event by external id next time and never sends blind. Every
//! request first reads the switch and the account again, and so does every
//! write of an answer, inside its own transaction: a pass that finds either
//! changed stops and stores nothing more. With no signal or a spent budget it
//! stops, and the next pass works out what is still owed.
//!
//! A pass runs after a routine sync, on the window that sync just stored,
//! after a plan change once its Undo has gone, and on "Send now". It never
//! runs in demo, during a restore, while the library is closed, for another
//! account, or without calendar writing held.

mod send;

use send::{send_creates, send_deletes, send_pairings, send_patches};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::{
    MAX_CALENDAR_FETCH_DAYS, SYNC_SERVICE, calendar_window, fetch_and_store_calendar,
    start_date_to_timestamp,
};
use crate::net::exchange::{
    Action, ActivityThere, Answer, Check, Entry, EntryThere, PairAction, PairStay, PairedThere,
    Pairing, Remote, StandIn, Switch, Today, UNDO_SECONDS, pairings_owed, reconcile,
};
use crate::net::governor::{Dispatch, Intent, Lane};
use crate::net::intervals::connector::{self, Context};
use crate::net::source::{CalendarBatch, CalendarSend, SourceWrites};
use crate::net::transport::NetError;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::calendar_store;
use crate::persistence::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome};
use crate::persistence::plan_links::{self, EVENT_PREFIX, INTERVALS, LinkState, PlanLink};
use crate::persistence::plan_pairs::PlanPair;
use crate::persistence::settings::settings_keys;
use crate::poison::Recover;

/// The athlete asked for each write a pass makes, by a change or a tap.
const EXCHANGE: Dispatch = Dispatch::new(Lane::Interactive, Intent::User);

/// The most events a pass reads by id. The rest wait for the next pass.
const BY_ID_A_PASS: usize = 10;

/// The most characters of the server's words a refused link keeps.
const REASON_CHARS: usize = 200;

/// What started a pass.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Cause {
    /// A routine sync, which has just stored the calendar window.
    Sync,
    /// A plan change, once its Undo has gone.
    Change,
    /// The athlete's "Send now".
    SendNow,
}

/// How a pass ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Ended {
    /// Everything owed was carried out, or nothing was.
    Done,
    /// It did not start: off, paused, another account, or no calendar writing.
    NotRun,
    /// The switch or the account changed while it ran. Nothing more was stored.
    Moved,
    /// The source refused calendar or activity writing. The grant now says
    /// so.
    WriteRefused,
    /// No signal, a spent budget or a refused credential. The next pass goes on.
    Stopped(String),
}

/// What one pass did, for its run.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Counts {
    pub requests: usize,
    /// Events made or changed there.
    pub sent: usize,
    pub deleted: usize,
    /// Entries the source or a rule refused.
    pub refused: usize,
}

fn to_sql(message: String) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(message.into())
}

/// Read from the library open at `install`. `None` when it is closed, is
/// another library now, or the read failed.
fn read<R>(install: u64, f: impl FnOnce(&Connection) -> rusqlite::Result<R>) -> Option<R> {
    // The pooled reader follows the installed library, so a swap is checked first.
    if crate::persistence::engine_install() != install {
        return None;
    }
    crate::persistence::read_pool::with_read_conn(f).and_then(|read| {
        read.map_err(|e| log::warn!("veloqrs: [exchange] a read failed: {e}"))
            .ok()
    })
}

/// Run `write` in one transaction, only while the switch and the account
/// still stand. `Some(false)` when either moved, `None` when the library is
/// closed or the write failed.
fn write_checked(
    install: u64,
    account: &str,
    write: impl FnOnce(&Connection) -> rusqlite::Result<()>,
) -> Option<bool> {
    crate::persistence::with_persistent_engine_for(install, |engine| -> rusqlite::Result<bool> {
        let tx = crate::persistence::WriteTxn::begin(&engine.db)?;
        let conn: &Connection = &tx;
        if !plan_links::still_for(conn, account)? {
            return Ok(false);
        }
        write(conn)?;
        tx.commit()?;
        Ok(true)
    })
    .and_then(|written| {
        written
            .map_err(|e| log::warn!("veloqrs: [exchange] a write failed: {e}"))
            .ok()
    })
}

/// What a checked write answered, as the pass goes on or ends.
fn went(written: Option<bool>) -> Result<(), Ended> {
    match written {
        Some(true) => Ok(()),
        Some(false) => Err(Ended::Moved),
        None => Err(Ended::Stopped("the library did not take the write".into())),
    }
}

fn is_demo(conn: &Connection) -> rusqlite::Result<bool> {
    use crate::persistence::settings::{setting_from, settings_keys::DEMO_LIBRARY};
    Ok(setting_from(conn, DEMO_LIBRARY)?.is_some_and(|value| value == "1"))
}

fn restoring() -> bool {
    crate::net::writer::holder() == Some(crate::net::writer::FfiWriterHolder::RecordRestore)
}

/// The account a pass may run for: the switch names it, the calendar source
/// holds it, calendar writing is held, and the library is no demo.
fn runs_for(conn: &Connection) -> rusqlite::Result<Option<String>> {
    if is_demo(conn)? {
        return Ok(None);
    }
    let Some(exchange) = plan_links::exchange(conn)? else {
        return Ok(None);
    };
    if !plan_links::still_for(conn, &exchange.account)? {
        return Ok(None);
    }
    let held = crate::persistence::recording_destination::calendar_write_held_from(conn);
    Ok((held == Some(true)).then_some(exchange.account))
}

/// Whether a request may go now: the library is open, no restore runs, and the
/// switch, the account and the credential all still name `account`.
fn may_ask<S: SourceWrites>(install: u64, source: &S, account: &str) -> Result<(), Ended> {
    if restoring() || source.account() != account {
        return Err(Ended::Moved);
    }
    match read(install, |conn| plan_links::still_for(conn, account)) {
        Some(true) => Ok(()),
        Some(false) => Err(Ended::Moved),
        None => Err(Ended::Stopped("the library is closed".into())),
    }
}

/// The routine window, widened to the days of entries the athlete asked to
/// send, when the whole still fits one list.
fn window_for(conn: &Connection, account: &str) -> rusqlite::Result<(String, String)> {
    let (first, last) = calendar_window();
    let asked: Option<(Option<String>, Option<String>)> = conn
        .prepare_cached(
            "SELECT MIN(l.day), MAX(COALESCE(l.end_day, l.day)) FROM plan_links p
             JOIN week_plan_lines l ON l.id = p.subject
             WHERE p.connector = ?1 AND p.account_ref = ?2 AND p.asked_at IS NOT NULL
               AND l.day IS NOT NULL",
        )?
        .query_row(params![INTERVALS, account], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    let Some((Some(asked_first), Some(asked_last))) = asked else {
        return Ok((first, last));
    };
    let wide_first = first.clone().min(asked_first);
    let wide_last = last.clone().max(asked_last);
    let day = |text: &str| chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").ok();
    let fits = day(wide_first.as_str())
        .zip(day(wide_last.as_str()))
        .is_some_and(|(a, b)| (b - a).num_days() < MAX_CALENDAR_FETCH_DAYS);
    Ok(if fits {
        (wide_first, wide_last)
    } else {
        (first, last)
    })
}

/// What a pass reconciles, read in one go.
struct Gathered {
    entries: Vec<Entry>,
    stand_ins: Vec<StandIn>,
    /// The athlete's changes to received events, as stored, which
    /// `stand_ins` reads against `bodies`.
    held_stand_ins: Vec<crate::persistence::plan_stand_ins::PlanStandIn>,
    /// Every body this pass holds, by event id.
    bodies: BTreeMap<String, Value>,
    pairs: Vec<PlanPair>,
    links: Vec<PlanLink>,
    remote: Remote,
    switch: Switch,
    /// Events to read by id: those a link names that the store does not
    /// hold, and those an asked change to an event made elsewhere is compared
    /// with, which are read as they stand now.
    unread: Vec<String>,
}

impl Gathered {
    /// Read each change to a received event against the body held now.
    fn read_stand_ins(&mut self) {
        self.stand_ins = self
            .held_stand_ins
            .iter()
            .map(|held| connector::stand_in_of(held, self.bodies.get(&held.event_id)))
            .collect();
    }
}

fn gather(
    conn: &Connection,
    account: &str,
    (first, last): (&str, &str),
) -> rusqlite::Result<Gathered> {
    use crate::persistence::week_plan;

    let links = plan_links::active(conn)?;
    let mut lines = week_plan::dated_between(conn, first, last)?;
    let first_monday = week_plan::week_of(first).map_err(to_sql)?;
    let last_monday = week_plan::week_of(last).map_err(to_sql)?;
    lines.extend(week_plan::undated_between(
        conn,
        &first_monday,
        &last_monday,
    )?);
    let mut seen: BTreeSet<String> = BTreeSet::new();
    lines.retain(|line| seen.insert(line.id.clone()));
    for link in &links {
        if link.subject.starts_with(EVENT_PREFIX) || seen.contains(&link.subject) {
            continue;
        }
        if let Some(line) = week_plan::line_of(conn, &link.subject).map_err(to_sql)? {
            seen.insert(line.id.clone());
            lines.push(line);
        }
    }

    let units = week_plan::distance_units(conn);
    let settings = crate::persistence::fitness::sport_settings::SportSettings::read(conn);
    let entries: Vec<Entry> = lines
        .iter()
        .map(|line| {
            let items = week_plan::followed_items(line, units);
            let lthr = settings.entry_for(&line.sport).and_then(|entry| entry.lthr);
            let context = Context {
                items: &items,
                sets_words: None,
                lthr,
            };
            connector::event_of(line, context).entry
        })
        .collect();
    let line_ids: Vec<String> = lines.iter().map(|line| line.id.clone()).collect();
    let pairs = crate::persistence::plan_pairs::rows_on(conn, FfiPlanOwner::Athlete, &line_ids)?;

    // The events the links name, and those carrying the external id of an
    // entry, are read whatever their day.
    let named: Vec<String> = links
        .iter()
        .filter_map(|link| link.remote_id.clone())
        .chain(
            links
                .iter()
                .filter_map(|link| link.subject.strip_prefix(EVENT_PREFIX))
                .map(str::to_owned),
        )
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let externals: Vec<String> = links
        .iter()
        .filter_map(|link| link.external_id.clone())
        .chain(line_ids.iter().map(|id| plan_links::external_id_of(id)))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let as_json = |values: &[String]| serde_json::to_string(values).unwrap_or_else(|_| "[]".into());
    type Row = (String, String, bool, bool, bool);
    let rows: Vec<Row> = conn
        .prepare_cached(
            "SELECT event_id, raw, gone_at IS NOT NULL, hidden_there IS NOT NULL,
                    absent_since IS NOT NULL
             FROM calendar_event_bodies
             WHERE departed_at IS NULL AND (account_ref IS NULL OR account_ref = ?1)
               AND (COALESCE(first_day, date(date, 'unixepoch')) BETWEEN ?2 AND ?3
                    OR event_id IN (SELECT value FROM json_each(?4))
                    OR external_id IN (SELECT value FROM json_each(?5)))",
        )?
        .query_map(
            params![
                account,
                first,
                last,
                as_json(named.as_slice()),
                as_json(externals.as_slice())
            ],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )?
        .collect::<rusqlite::Result<_>>()?;

    let mut remote = Remote {
        listed: Some((first.to_owned(), last.to_owned())),
        ..Remote::default()
    };
    let mut bodies: BTreeMap<String, Value> = BTreeMap::new();
    let mut unanswered: BTreeSet<String> = BTreeSet::new();
    for (event_id, raw, gone, hidden, absent) in rows {
        if gone {
            remote.checks.insert(event_id, Check::Gone);
            continue;
        }
        if hidden {
            remote.checks.insert(event_id, Check::Hidden);
            continue;
        }
        let Ok(body) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        // Not listed and not yet answered by id: neither here nor gone.
        if absent {
            unanswered.insert(event_id.clone());
        } else if let Some(event) = connector::remote_of(&body) {
            remote.events.push(event);
        }
        bodies.insert(event_id, body);
    }
    // A named event the list left out is read by id in this pass, so every
    // loss of one pass meets the brake together rather than a few a sync.
    let mut unread: Vec<String> = named
        .iter()
        .filter(|id| {
            (!bodies.contains_key(*id) || unanswered.contains(*id))
                && !remote.checks.contains_key(*id)
        })
        .cloned()
        .collect();
    // A change asked for an event made elsewhere is compared with the event
    // as it stands now, never with a stored copy that may be days old.
    for link in &links {
        let Some(event_id) = link.subject.strip_prefix(EVENT_PREFIX) else {
            continue;
        };
        let sends = link.asked_at.is_some()
            && matches!(
                link.state,
                LinkState::Owed
                    | LinkState::Linked
                    | LinkState::KeptBoth
                    | LinkState::RemovedThere
                    | LinkState::Refused
            );
        if sends && bodies.contains_key(event_id) && !unread.iter().any(|id| id == event_id) {
            unread.push(event_id.to_owned());
        }
    }

    let mut held_stand_ins = Vec::new();
    for link in &links {
        let Some(event_id) = link.subject.strip_prefix(EVENT_PREFIX) else {
            continue;
        };
        if let Some(held) = crate::persistence::plan_stand_ins::read(conn, event_id)? {
            held_stand_ins.push(held);
        }
    }

    let switch = switch_of(conn)?;
    let mut gathered = Gathered {
        entries,
        stand_ins: Vec::new(),
        held_stand_ins,
        bodies,
        pairs,
        links,
        remote,
        switch,
        unread,
    };
    gathered.read_stand_ins();
    Ok(gathered)
}

fn switch_of(conn: &Connection) -> rusqlite::Result<Switch> {
    Ok(Switch {
        exchange: plan_links::exchange(conn)?,
        paused: is_demo(conn)? || restoring(),
        may_write: crate::persistence::recording_destination::calendar_write_held_from(conn)
            == Some(true),
    })
}

/// The id intervals.icu holds an activity under: the one a source row names,
/// else its key when the key is that id.
fn upstream_of(conn: &Connection, activity: &str) -> Option<String> {
    crate::persistence::ride_sources::intervals_ref_of(conn, activity).or_else(|| {
        let digits = activity.strip_prefix('i')?;
        (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
            .then(|| activity.to_owned())
    })
}

fn activity_there(conn: &Connection, activity: &str) -> rusqlite::Result<ActivityThere> {
    if let Some(upstream) = upstream_of(conn, activity) {
        return Ok(ActivityThere::At(upstream));
    }
    let uploading: bool = conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM ride_uploads WHERE activity_id = ?1 AND target = ?2
                            AND state IN ('pending', 'uploading'))",
        )?
        .query_row(
            params![activity, crate::persistence::ride_uploads::INTERVALS],
            |row| row.get(0),
        )?;
    Ok(if uploading {
        ActivityThere::Uploading
    } else {
        ActivityThere::Absent
    })
}

/// Whether the account's calendar holds `event` as listed: not gone, hidden,
/// absent or departed.
fn event_held(conn: &Connection, account: &str, event: &str) -> rusqlite::Result<bool> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM calendar_event_bodies
                        WHERE event_id = ?1 AND departed_at IS NULL AND gone_at IS NULL
                          AND hidden_there IS NULL AND absent_since IS NULL
                          AND (account_ref IS NULL OR account_ref = ?2))",
    )?
    .query_row(params![event, account], |row| row.get(0))
}

/// Where the entry a pair names stands with the calendar of `account`.
fn entry_there(
    conn: &Connection,
    account: &str,
    owner: FfiPlanOwner,
    entry: &str,
) -> rusqlite::Result<EntryThere> {
    if owner == FfiPlanOwner::Source {
        return Ok(if event_held(conn, account, entry)? {
            EntryThere::Event(entry.to_owned())
        } else {
            EntryThere::NotHeld
        });
    }
    let held: bool = conn
        .prepare_cached("SELECT EXISTS (SELECT 1 FROM week_plan_lines WHERE id = ?1)")?
        .query_row([entry], |row| row.get(0))?;
    if !held {
        return Ok(EntryThere::NotHeld);
    }
    let Some(link) = plan_links::read(conn, INTERVALS, account, entry)? else {
        return Ok(EntryThere::NeverSent);
    };
    Ok(match (link.state, link.remote_id) {
        (LinkState::Linked | LinkState::KeptBoth | LinkState::Same, Some(event)) => {
            EntryThere::Event(event)
        }
        (LinkState::Owed, _) if link.asked_at.is_none() => EntryThere::NeverSent,
        (LinkState::Owed | LinkState::Unconfirmed | LinkState::Linked, _) => EntryThere::Owed,
        (LinkState::Refused, _) => EntryThere::NeverSent,
        _ => EntryThere::NotHeld,
    })
}

/// What the held calendar says the activity is paired with there, the event
/// it was expected on first while that one still names it. With no event
/// naming it, the expected event says "nothing" only while it is held.
fn paired_there(
    conn: &Connection,
    account: &str,
    refs: &[&str],
    expected: Option<&str>,
) -> rusqlite::Result<PairedThere> {
    let listed = serde_json::to_string(refs).unwrap_or_else(|_| "[]".into());
    let named: Option<String> = conn
        .prepare_cached(
            "SELECT event_id FROM calendar_event_bodies
             WHERE paired_ref IN (SELECT value FROM json_each(?1))
               AND departed_at IS NULL AND gone_at IS NULL AND hidden_there IS NULL
               AND absent_since IS NULL AND (account_ref IS NULL OR account_ref = ?2)
             ORDER BY event_id IS ?3 DESC, length(event_id), event_id LIMIT 1",
        )?
        .query_row(params![listed, account, expected], |row| row.get(0))
        .optional()?;
    if let Some(event) = named {
        return Ok(PairedThere::Event(event));
    }
    match expected {
        Some(event) if event_held(conn, account, event)? => Ok(PairedThere::Nothing),
        _ => Ok(PairedThere::Unknown),
    }
}

/// A pair with both ends as the store holds them.
fn pairing_of(
    conn: &Connection,
    account: &str,
    held: &crate::persistence::plan_pairs::Exchanged,
) -> rusqlite::Result<Pairing> {
    let pair = &held.pair;
    let entry = match (pair.owner, pair.entry.as_deref()) {
        (Some(owner), Some(entry)) => Some(entry_there(conn, account, owner, entry)?),
        _ => None,
    };
    let activity = activity_there(conn, &pair.activity_id)?;
    let mut refs = vec![pair.activity_id.as_str()];
    if let ActivityThere::At(upstream) = &activity {
        refs.push(upstream.as_str());
    }
    let expected = held.agreed_event.as_deref().or(match &entry {
        Some(EntryThere::Event(event)) => Some(event.as_str()),
        _ => None,
    });
    let there = paired_there(conn, account, &refs, expected)?;
    Ok(Pairing {
        activity_id: pair.activity_id.clone(),
        entry,
        activity,
        decided_at: pair.decided_at as i64,
        asked_at: held.asked_at,
        agreed_event: held.agreed_event.clone(),
        there,
    })
}

/// Every pair the exchange answers for, with both ends as the store holds
/// them, and the switch.
fn gather_pairs(conn: &Connection, account: &str) -> rusqlite::Result<(Vec<Pairing>, Switch)> {
    let mut pairs = Vec::new();
    for held in crate::persistence::plan_pairs::exchanged(conn)? {
        pairs.push(pairing_of(conn, account, &held)?);
    }
    Ok((pairs, switch_of(conn)?))
}

/// Why the pair of `activity` stays in Veloq, by the rules of the pass over
/// that one pair. `None` while the exchange is off or the pair owes nothing.
pub(crate) fn pair_stay(conn: &Connection, activity: &str) -> rusqlite::Result<Option<PairStay>> {
    let switch = switch_of(conn)?;
    let Some(account) = switch.exchange.as_ref().map(|e| e.account.clone()) else {
        return Ok(None);
    };
    let Some(held) = crate::persistence::plan_pairs::exchanged_of(conn, activity)? else {
        return Ok(None);
    };
    let pairs = [pairing_of(conn, &account, &held)?];
    Ok(pairings_owed(&pairs, &account, &switch, true)
        .stays
        .into_iter()
        .next()
        .map(|(_, stay)| stay))
}

/// A body the source answered, as the store keeps it.
fn stored_row(event_id: &str, body: &str) -> Option<(String, i64, String)> {
    let parsed = serde_json::from_str::<Value>(body).ok()?;
    let start = parsed.get("start_date_local").and_then(Value::as_str);
    let date = start_date_to_timestamp(start)?;
    Some((event_id.to_owned(), date, body.to_owned()))
}

/// Read by id the events a link names that the store does not hold, and the
/// events an asked change made elsewhere goes to. What is found is stored and
/// replaces any copy this pass held, and what is gone, refused or unreadable
/// is answered for this pass, so nothing is sent against an old copy.
async fn read_unread<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    gathered: &mut Gathered,
    counts: &mut Counts,
) -> Result<(), Ended> {
    let mut ask: Vec<String> = gathered.unread.drain(..).collect();
    // Past the pass's reads, an event waits for the next pass unjudged.
    for event_id in ask.split_off(ask.len().min(BY_ID_A_PASS)) {
        gathered.remote.events.retain(|event| event.id != event_id);
        gathered.remote.checks.insert(event_id, Check::Unreadable);
    }
    let mut found = Vec::new();
    for event_id in ask {
        may_ask(install, source, account)?;
        counts.requests += 1;
        let answer = source.calendar_event(&event_id, EXCHANGE).await;
        if !matches!(&answer, Err(e) if stops(e)) {
            gathered.remote.events.retain(|event| event.id != event_id);
            gathered.remote.checks.remove(&event_id);
            gathered.bodies.remove(&event_id);
        }
        match answer {
            Ok(Some(body)) => {
                let parsed = serde_json::from_str::<Value>(&body).ok();
                if let Some(event) = parsed.as_ref().and_then(connector::remote_of) {
                    gathered.remote.events.push(event);
                }
                if let Some(parsed) = parsed {
                    gathered.bodies.insert(event_id.clone(), parsed);
                }
                found.extend(stored_row(&event_id, &body));
            }
            Ok(None) => {
                gathered.remote.checks.insert(event_id, Check::Gone);
            }
            Err(NetError::Http { status: 403, body }) => {
                gathered
                    .remote
                    .checks
                    .insert(event_id, Check::Refused(reason_of(&body)));
            }
            Err(e) if stops(&e) => return Err(Ended::Stopped(e.to_string())),
            Err(e) => {
                log::info!("veloqrs: [exchange] {event_id} left for the next pass: {e}");
                gathered.remote.checks.insert(event_id, Check::Unreadable);
            }
        }
    }
    gathered.read_stand_ins();
    if found.is_empty() {
        return Ok(());
    }
    went(write_checked(install, account, |conn| {
        calendar_store::store_read_back(conn, account, &found)
    }))
}

/// No signal, a spent budget or a dead credential: every later request would
/// fare the same.
fn stops(e: &NetError) -> bool {
    matches!(e, NetError::Unauthorized) || e.is_refusal() || e.is_connectivity()
}

fn reason_of(words: &str) -> String {
    let trimmed = words.trim();
    if trimmed.is_empty() {
        return "refused".to_owned();
    }
    trimmed.chars().take(REASON_CHARS).collect()
}

/// The link of a send the source refused, with its words. Not tried again
/// until the athlete asks.
fn refused_link(link: &PlanLink, why: &str, now: i64) -> PlanLink {
    PlanLink {
        state: LinkState::Refused,
        reason: Some(reason_of(why)),
        asked_at: None,
        agreed_local: None,
        updated_at: now,
        ..link.clone()
    }
}

/// Every write of an answer that makes no request, and the row of each send,
/// written `unconfirmed` before its request, in one transaction.
fn store_answer(
    conn: &Connection,
    account: &str,
    answer: &Answer,
    now: i64,
    with_sends: bool,
) -> rusqlite::Result<()> {
    let put = |link: &PlanLink| plan_links::put(conn, link).map_err(to_sql);
    for link in &answer.links {
        put(link)?;
    }
    for subject in &answer.dropped {
        draw_again(conn, account, subject)?;
        plan_links::remove(conn, (INTERVALS, account, subject.as_str()))?;
    }
    for action in &answer.actions {
        match action {
            Action::Create { link, .. } | Action::Patch { link, .. } if with_sends => put(link)?,
            Action::Create { .. } | Action::Patch { .. } | Action::Delete { .. } => {}
            Action::Hold { subject, link } => {
                if let Some(theirs) = &link.theirs {
                    plan_links::keep_both(conn, (INTERVALS, account, subject.as_str()), theirs, now)?;
                }
                put(link)?;
            }
            Action::Pull {
                subject,
                fields,
                link,
            } => {
                let Some(line) =
                    crate::persistence::week_plan::line_of(conn, subject).map_err(to_sql)?
                else {
                    continue;
                };
                let pulled = connector::line_pulled(&line, fields);
                match crate::persistence::week_plan::take_pulled(conn, &pulled.line, now) {
                    Ok(_) => put(link)?,
                    // A line the plan refuses stays as it is, and the next pass asks again.
                    Err(refused) => {
                        log::warn!("veloqrs: [plan] the pull into {subject} was refused: {refused}")
                    }
                }
            }
            Action::DropStandIn { event_id, subject } => {
                drop_sent(conn, account, event_id, subject)?;
            }
            Action::MarkGone { event_id, subject } => {
                draw_again(conn, account, subject)?;
                calendar_store::mark_gone(conn, event_id)?;
                plan_links::remove(conn, (INTERVALS, account, subject.as_str()))?;
            }
        }
    }
    if answer.off {
        plan_links::set_exchange(conn, None)?;
    }
    Ok(())
}

/// A received event whose deletion was owed is hidden in Veloq for the debt
/// alone: once the link goes, whether the deletion landed, was refused or was
/// never needed, the event is drawn again, a gone one on its past day.
fn draw_again(conn: &Connection, account: &str, subject: &str) -> rusqlite::Result<()> {
    let Some(event_id) = subject.strip_prefix(EVENT_PREFIX) else {
        return Ok(());
    };
    let owed = plan_links::read(conn, INTERVALS, account, subject)?
        .is_some_and(|link| link.state == LinkState::Removing);
    if owed {
        crate::persistence::plan_stand_ins::unhide(conn, event_id).map_err(to_sql)?;
    }
    Ok(())
}

/// The event took what was sent: those changes go from the stand-in with its
/// link, in the caller's transaction. A change that did not go, words whose
/// splice no longer fits or steps, which live inside the words, stays in
/// Veloq on the event as it now stands.
fn drop_sent(
    conn: &Connection,
    account: &str,
    event_id: &str,
    subject: &str,
) -> rusqlite::Result<()> {
    use crate::persistence::plan_stand_ins;
    if let Some(held) = plan_stand_ins::read(conn, event_id)? {
        let sent: BTreeSet<String> = plan_links::read(conn, INTERVALS, account, subject)?
            .and_then(|link| link.agreed_local)
            .and_then(|raw| serde_json::from_str::<BTreeMap<String, Value>>(&raw).ok())
            .map(|fields| fields.into_keys().collect())
            .unwrap_or_default();
        let keep: Vec<_> = held
            .fields
            .iter()
            .copied()
            .filter(|field| {
                !connector::stand_in_keys(*field)
                    .iter()
                    .any(|key| sent.contains(*key))
            })
            .collect();
        let gone = if keep.is_empty() {
            plan_stand_ins::use_original(conn, event_id)
                .map(|_| ())
                .map_err(|_| ())
        } else {
            plan_stand_ins::keep_only(conn, event_id, &keep).map_err(|_| ())
        };
        gone.map_err(|()| to_sql(format!("the change to {event_id} did not go")))?;
    }
    plan_links::remove(conn, (INTERVALS, account, subject))
}

/// Set or delete one flag the notification panel reads. A failed write only
/// logs: the next pass states the same fact again.
fn put_notice(install: u64, key: &str, value: Option<&str>) {
    let done = crate::persistence::with_persistent_engine_for(install, |engine| match value {
        Some(value) => crate::persistence::settings::set_settings_on(
            &engine.db,
            &[(key.to_owned(), value.to_owned())],
        )
        .map(|_| ()),
        None => crate::persistence::settings::delete_setting_on(&engine.db, key),
    });
    if !matches!(done, Some(Ok(()))) {
        log::warn!("veloqrs: [exchange] the panel flag {key} did not store");
    }
}

/// Whether the switch is on for a real library and calendar writing is not
/// held, which no pass can run through.
fn permission_gone(conn: &Connection) -> rusqlite::Result<bool> {
    if is_demo(conn)? {
        return Ok(false);
    }
    let Some(exchange) = plan_links::exchange(conn)? else {
        return Ok(false);
    };
    if exchange.leaving || !plan_links::still_for(conn, &exchange.account)? {
        return Ok(false);
    }
    let held = crate::persistence::recording_destination::calendar_write_held_from(conn);
    Ok(held != Some(true))
}

/// One send the source refused for want of calendar writing: the grant says
/// so, and the pass stops.
fn write_refused(install: u64) -> Ended {
    let lowered = crate::persistence::with_persistent_engine_for(install, |engine| {
        crate::persistence::recording_destination::lower_write_on(&engine.db, "CALENDAR")
    });
    if !matches!(lowered, Some(Ok(()))) {
        log::warn!("veloqrs: [exchange] the refused calendar writing did not store");
    }
    put_notice(install, settings_keys::PLAN_EXCHANGE_PERMISSION, Some("1"));
    Ended::WriteRefused
}


fn today() -> Today {
    Today {
        day: chrono::Local::now().date_naive().to_string(),
        now: crate::clock::Clock::now().now_seconds,
    }
}

/// List the window and store it, as the routine sync does.
async fn list<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    (first, last): (&str, &str),
    counts: &mut Counts,
) -> Result<(), Ended> {
    may_ask(install, source, account)?;
    counts.requests += 1;
    fetch_and_store_calendar(install, source, first, last, EXCHANGE)
        .await
        .map_err(|e| Ended::Stopped(e.to_string()))
}

/// One pass against `source`, for the library open at `install`.
pub(crate) async fn pass<S: SourceWrites>(
    install: u64,
    source: &S,
    cause: Cause,
) -> (Ended, Counts) {
    let mut counts = Counts::default();
    let ended = match run(install, source, cause, &mut counts).await {
        Ok(()) => Ended::Done,
        Err(ended) => ended,
    };
    (ended, counts)
}

async fn run<S: SourceWrites>(
    install: u64,
    source: &S,
    cause: Cause,
    counts: &mut Counts,
) -> Result<(), Ended> {
    if restoring() {
        return Err(Ended::NotRun);
    }
    let Some(account) = read(install, runs_for).flatten() else {
        if read(install, permission_gone) == Some(true) {
            put_notice(install, settings_keys::PLAN_EXCHANGE_PERMISSION, Some("1"));
        }
        return Err(Ended::NotRun);
    };
    put_notice(install, settings_keys::PLAN_EXCHANGE_PERMISSION, None);
    if source.account() != account {
        return Err(Ended::NotRun);
    }
    let window = read(install, |conn| window_for(conn, &account))
        .ok_or_else(|| Ended::Stopped("the library is closed".into()))?;
    let span = (window.0.as_str(), window.1.as_str());
    // A routine sync stored its window a moment ago. Anything else lists it
    // first, so an event that may have landed is found by its external id.
    if cause != Cause::Sync || window != calendar_window() {
        list(install, source, &account, span, counts).await?;
    }

    let mut gathered = read(install, |conn| gather(conn, &account, span))
        .ok_or_else(|| Ended::Stopped("the library is closed".into()))?;
    read_unread(install, source, &account, &mut gathered, counts).await?;
    let today = today();
    let answer = reconcile(
        &gathered.entries,
        &gathered.stand_ins,
        &gathered.pairs,
        &gathered.links,
        &gathered.remote,
        &today,
        &account,
        &gathered.switch,
    );
    // The losses past the brake are held back, and the panel asks once.
    if answer.question.is_empty() {
        put_notice(install, settings_keys::PLAN_EXCHANGE_QUESTION, None);
    } else {
        let asked = serde_json::to_string(&answer.question).unwrap_or_else(|_| "[]".into());
        put_notice(install, settings_keys::PLAN_EXCHANGE_QUESTION, Some(asked.as_str()));
    }
    if !answer.permission_needed && !answer.is_empty() {
        carry_out(
            install,
            source,
            &account,
            span,
            &answer,
            &gathered.remote,
            &today,
            counts,
        )
        .await?;
    }
    // A pair goes once the entry it names has gone and been read back.
    send_pairings(install, source, &account, counts).await
}

/// Carry out what the entries owe: store the rows, send, read back, and store
/// what the second answer agrees, sending nothing more in this pass.
#[allow(
    clippy::too_many_arguments,
    reason = "the pass's account, window, answer and what it read, each needed once"
)]
async fn carry_out<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    span: (&str, &str),
    answer: &Answer,
    remote: &Remote,
    today: &Today,
    counts: &mut Counts,
) -> Result<(), Ended> {
    went(write_checked(install, account, |conn| {
        store_answer(conn, account, answer, today.now, true)
    }))?;
    let sends = answer.actions.iter().any(|action| {
        matches!(
            action,
            Action::Create { .. } | Action::Patch { .. } | Action::Delete { .. }
        )
    });
    if !sends {
        return Ok(());
    }
    send_creates(install, source, account, answer, remote, today.now, counts).await?;
    send_patches(install, source, account, answer, today.now, counts).await?;
    // The exchange is off once what it added is gone: nothing is left to read
    // back for it.
    if send_deletes(install, source, account, answer, counts).await? {
        return Ok(());
    }

    // Nothing is agreed until it is read back: list again, and store what the
    // second answer agrees, sending nothing more in this pass.
    list(install, source, account, span, counts).await?;
    let gathered = read(install, |conn| gather(conn, account, span))
        .ok_or_else(|| Ended::Stopped("the library is closed".into()))?;
    let today = self::today();
    let settled = reconcile(
        &gathered.entries,
        &gathered.stand_ins,
        &gathered.pairs,
        &gathered.links,
        &gathered.remote,
        &today,
        account,
        &gathered.switch,
    );
    if settled.permission_needed || settled.is_empty() {
        return Ok(());
    }
    went(write_checked(install, account, |conn| {
        store_answer(conn, account, &settled, today.now, false)
    }))
}

/// One pass with the held credential, on the calling thread.
fn run_live(install: u64, cause: Cause) -> (Ended, Counts) {
    let session = match SYNC_SERVICE.build_session() {
        Ok(session) => session,
        Err(_) => return (Ended::NotRun, Counts::default()),
    };
    crate::runtime::block_on(pass(install, &session, cause))
}

/// The run a pass leaves on the jobs page, or `None` when it did not start.
/// The one place that words a pass as a run: requests are what it took on,
/// sent and deleted what it changed there, refused what failed.
pub(crate) fn exchange_run(ended: &Ended, counts: &Counts, finished_at: i64) -> Option<JobRun> {
    use crate::persistence::job_failures::FfiJobFailureReason;
    let (outcome, ended_because) = match ended {
        Ended::NotRun => return None,
        Ended::Done if counts.refused == 0 => (RunOutcome::Complete, FfiRunEnd::Finished),
        Ended::Done => (RunOutcome::Partial, FfiRunEnd::Finished),
        Ended::Moved => (RunOutcome::Stopped, FfiRunEnd::Stopped),
        Ended::WriteRefused => (
            RunOutcome::Failed,
            FfiRunEnd::Error {
                reason: FfiJobFailureReason::PermissionWithdrawn,
            },
        ),
        Ended::Stopped(_) => (RunOutcome::Deferred, FfiRunEnd::ServerWait),
    };
    let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    Some(JobRun {
        job: BackgroundJob::PlanExchange,
        finished_at: crate::WholeNumber(finished_at),
        outcome,
        handled: count(counts.requests),
        added: 0,
        changed: count(counts.sent),
        retired: count(counts.deleted),
        failed: count(counts.refused),
        ended_because: Some(ended_because),
        left: None,
    })
}

/// Keep a finished pass as a run in the library open at `install`.
fn record(install: u64, started_at: i64, ended: &Ended, counts: &Counts) {
    let Some(run) = exchange_run(ended, counts, crate::persistence::attempts::now_ms()) else {
        return;
    };
    let _ = crate::persistence::with_persistent_engine_for(install, |engine| {
        crate::persistence::job_runs::record_job_run_items(&engine.db, &run, Some(started_at), &[])
    });
}

static ACTIVE: AtomicBool = AtomicBool::new(false);

/// A pass was asked for while one ran: it runs once more when that one ends.
static AGAIN: AtomicBool = AtomicBool::new(false);

/// The library and moment a pass after a plan change is due.
static DUE: Mutex<Option<(u64, Instant)>> = Mutex::new(None);

/// Whether a pass is running now.
pub(crate) fn running() -> bool {
    ACTIVE.load(Ordering::Acquire)
}

/// Run a pass for the library open at `install` on a thread of its own. Asked
/// while one runs, one more follows it.
pub(crate) fn start(install: u64, cause: Cause) {
    let Some(slot) = crate::threads::JobSlot::claim(&ACTIVE) else {
        AGAIN.store(true, Ordering::Release);
        return;
    };
    let spawned = crate::threads::try_spawn_named("plan-exchange", move || {
        let mut cause = cause;
        loop {
            let started_at = crate::persistence::attempts::now_ms();
            let (ended, counts) = run_live(install, cause);
            record(install, started_at, &ended, &counts);
            let why = match &ended {
                Ended::Stopped(why) => why.as_str(),
                _ => "",
            };
            log::info!(
                "veloqrs: [exchange] pass ended {ended:?} {why}: {} requests, {} sent, {} deleted, {} refused",
                counts.requests,
                counts.sent,
                counts.deleted,
                counts.refused
            );
            if !AGAIN.swap(false, Ordering::AcqRel) {
                break;
            }
            cause = Cause::Change;
        }
        drop(slot);
        // Asked between the last look and the release.
        if AGAIN.swap(false, Ordering::AcqRel) {
            start(install, Cause::Change);
        }
    });
    if let Err(e) = spawned {
        log::warn!("veloqrs: [exchange] the pass did not start: {e}");
    }
}

/// The pass after a routine sync, on the window it just stored.
pub(crate) fn after_sync(install: u64) {
    start(install, Cause::Sync);
}

/// The athlete's "Send now", turning the exchange on, or an answer on a day
/// sheet.
pub(crate) fn send_now(install: u64) {
    start(install, Cause::SendNow);
}

/// A plan change was made: a pass runs once its Undo has gone. A later change
/// moves the moment on, so a run of edits makes one pass.
pub(crate) fn after_change(install: u64) {
    let due = Instant::now() + Duration::from_secs(UNDO_SECONDS.unsigned_abs() + 1);
    let waiting = {
        let mut held = DUE.lock_recover();
        let waiting = held.is_some();
        *held = Some((install, due));
        waiting
    };
    if waiting {
        return;
    }
    if let Err(e) = crate::threads::try_spawn_named("plan-exch-wait", wait_then_start) {
        log::warn!("veloqrs: [exchange] the wait for the Undo did not start: {e}");
        *DUE.lock_recover() = None;
    }
}

fn wait_then_start() {
    loop {
        let next = *DUE.lock_recover();
        let Some((_, due)) = next else {
            return;
        };
        let now = Instant::now();
        if now < due {
            std::thread::sleep(due - now);
            continue;
        }
        let taken = {
            let mut held = DUE.lock_recover();
            match *held {
                Some((install, at)) if at <= Instant::now() => {
                    *held = None;
                    Some(install)
                }
                _ => None,
            }
        };
        if let Some(install) = taken {
            start(install, Cause::Change);
            return;
        }
    }
}
