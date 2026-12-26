//! What one pass of the plan exchange owes a calendar.
//!
//! [`reconcile`] is the one answer, and it is pure. It reads the athlete's
//! entries, their changes to received events, the pairs, the links and what
//! the calendar holds, and answers the requests a pass makes and the next row
//! of each link. It makes no request and keeps no queue: every pass works out
//! again what is still owed, so a pass whose answer was carried out and read
//! back answers nothing.
//!
//! Every side is a map of field to value as the connector reads it, so these
//! rules hold for any calendar. "Changed here" compares an entry with the
//! link's `agreed_local`, "changed there" compares the event with its
//! `agreed_remote`. The server rewrites what it is sent (a distance beside
//! timed steps comes back as 0, a bpm target as none), so comparing one side
//! with the other would send or pull that field for ever.
//!
//! "Asked" is a link's `asked_at`, set only by the athlete's own command. An
//! asked change goes whatever its day. An inferred one never touches a past
//! entry, a paired one or an event made elsewhere, and losses inferred from
//! the other side are braked: more than [`BRAKE`] in one pass apply none and
//! answer one question.
#![allow(
    dead_code,
    reason = "the exchange's pass, the connector and the day sheet call these as they land"
)]

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use crate::net::intervals::connector::START;
use crate::persistence::plan_links::{
    EVENT_PREFIX, Exchange, INTERVALS, LinkState, PlanLink, external_id_of,
};
use crate::persistence::plan_pairs::PlanPair;

/// One side of an entry or event, field by field, as the connector names it.
pub(crate) type Fields = BTreeMap<String, Value>;

/// Unit: second. How long a deletion waits for its notice's Undo.
pub(crate) const UNDO_SECONDS: i64 = 7;

/// The most losses inferred from the other side one pass applies.
pub(crate) const BRAKE: usize = 5;

/// The most events one day takes. One day past it refuses a whole bulk call.
pub(crate) const DAY_LIMIT: usize = 20;

/// The reasons a link is refused before any request.
pub(crate) mod reason {
    /// The day already holds [`super::DAY_LIMIT`] events.
    pub(crate) const DAY_FULL: &str = "day_full";
    /// Another entry in the same pass carries the same external id.
    pub(crate) const EXTERNAL_ID_TWICE: &str = "external_id_twice";
    /// The event may not be changed from here.
    pub(crate) const LOCKED: &str = "locked";
}

/// Why an entry or event stays as it is, for the day sheet and the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Stay {
    /// Any day of the week: no date to send it on.
    AnyDay,
    /// A target, which is never sent.
    Target,
    /// Time away with no last day yet.
    StillAway,
    /// No link: not ticked, or past and never asked.
    NotChosen,
    /// Set to Only in Veloq.
    OnlyInVeloq,
    /// Owed or changed with nothing asked, as after a restore or while the
    /// exchange was off: it waits for its tick in the list or its day sheet.
    WaitsForTick,
    /// Changed there on a past or paired entry: nothing is written and the
    /// sheet offers "Use theirs".
    ChangedThere,
    /// A linked entry moved to "Any day": the athlete is asked to leave it
    /// there or remove it there.
    LeaveOrRemove,
    /// A field being changed here was changed there too: both are shown and
    /// the athlete picks.
    BothChanged,
    /// The words changed there since the splice was made, so they stay here.
    WordsStay,
    /// Gone there and kept here: "No longer on intervals.icu".
    NoLongerThere,
    /// Changed there since agreed, then deleted here: theirs is kept and drawn
    /// as received, said once.
    KeptTheirs,
    /// The server or a rule said no.
    Refused,
    /// The event may not be changed from here.
    Locked,
    /// The day already holds the most events it takes.
    DayFull,
}

/// One of the athlete's own entries, as the connector maps it to an event.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Entry {
    /// The line's id.
    pub id: String,
    /// The first day. `None` is any day of the week.
    /// Unit: iso_date.
    pub day: Option<String>,
    /// Every field as the connector would send it.
    pub fields: Fields,
    /// Why the connector cannot send it at all, when it cannot.
    pub cannot: Option<Stay>,
    pub only_in_veloq: bool,
    /// The fields the connector names as lost or worked out by the server for
    /// this entry, which are never pulled and never sent again.
    pub lost: BTreeSet<String>,
}

/// The splice an edit of a received event's words was made on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Words {
    /// The field the words are in.
    pub field: String,
    /// The hash of the words the splice was made on.
    pub made_on: String,
}

/// What the athlete changed on an event made elsewhere, as the connector
/// would send it. The words go as the splice, laid by the connector on the
/// text it reads.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct StandIn {
    pub event_id: String,
    /// The changed fields only.
    pub changes: Fields,
    /// Those fields as they were received, less the words.
    pub base: Fields,
    /// The new first day, when it was moved.
    /// Unit: iso_date.
    pub day: Option<String>,
    pub words: Option<Words>,
}

/// One event the calendar answered, listed or read by id.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct RemoteEvent {
    pub id: String,
    pub external_id: Option<String>,
    /// Unit: iso_date.
    pub day: Option<String>,
    pub fields: Fields,
    /// An activity is paired with it there.
    pub paired: bool,
    /// It may not be changed from here.
    pub locked: bool,
    /// Fields whose changed text cannot be divided and joined again byte for
    /// byte: never pulled, held whole.
    pub whole: BTreeSet<String>,
    /// Fields the connector names as worked out by the server.
    pub worked_out: BTreeSet<String>,
    /// The hash of its words now.
    pub words_hash: Option<String>,
}

/// What a read by id answered, other than the event itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Check {
    /// 404: gone for good.
    Gone,
    /// 200 by id but not in the list.
    Hidden,
    /// Anything else: asked again next pass.
    Unreadable,
    /// 403, with the server's words.
    Refused(String),
}

/// What the calendar holds, as far as this pass read it.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Remote {
    pub events: Vec<RemoteEvent>,
    /// Reads by id that answered no event, by event id.
    pub checks: BTreeMap<String, Check>,
    /// The first and last day the list covered, inclusive. An event of ours
    /// on those days that it did not hold is not there.
    pub listed: Option<(String, String)>,
}

impl Remote {
    fn event(&self, id: &str) -> Option<&RemoteEvent> {
        self.events.iter().find(|event| event.id == id)
    }

    fn by_external(&self, external_id: &str) -> Option<&RemoteEvent> {
        self.events
            .iter()
            .find(|event| event.external_id.as_deref() == Some(external_id))
    }

    fn covers(&self, day: Option<&str>) -> bool {
        match (&self.listed, day) {
            (Some((first, last)), Some(day)) => first.as_str() <= day && day <= last.as_str(),
            _ => false,
        }
    }
}

/// Where the exchange and the pass stand.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Switch {
    /// The switch as stored, `None` when off.
    pub exchange: Option<Exchange>,
    /// Demo, a restore running, or the library opening.
    pub paused: bool,
    /// Calendar writing is held for the account.
    pub may_write: bool,
}

/// The pass's day and moment.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct Today {
    /// Unit: iso_date.
    pub day: String,
    /// Unit: epoch_second.
    pub now: i64,
}

/// One thing the pass does, in order. Each carries the link row the pass
/// writes with it: before the request for a send, in the same transaction
/// for a local write.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Action {
    /// Send a new event under the external id.
    Create {
        subject: String,
        external_id: String,
        /// Unit: iso_date.
        day: Option<String>,
        fields: Fields,
        link: PlanLink,
    },
    /// Send only these fields to the event by id.
    Patch {
        subject: String,
        remote_id: String,
        /// The day it moves to, when it moves.
        /// Unit: iso_date.
        day: Option<String>,
        fields: Fields,
        link: PlanLink,
    },
    /// Delete the event by id, never a range and never its others.
    Delete { subject: String, remote_id: String },
    /// Write theirs into the entry.
    Pull {
        subject: String,
        fields: Fields,
        link: PlanLink,
    },
    /// Hold their words on the link, before ours is sent.
    Hold { subject: String, link: PlanLink },
    /// The event took the change: the stand-in and its link go together.
    DropStandIn { event_id: String, subject: String },
    /// The event answered 404 to its deletion: mark it gone, drop the link.
    MarkGone { event_id: String, subject: String },
}

/// What one pass owes.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Answer {
    pub actions: Vec<Action>,
    /// Link rows written with no request, inserted or replaced.
    pub links: Vec<PlanLink>,
    /// Subjects whose link goes.
    pub dropped: Vec<String>,
    /// Why an entry stays, said on its day.
    pub stays: Vec<(String, Stay)>,
    /// More than [`BRAKE`] events gone there in one pass: none is applied, and
    /// the notification panel asks once about these subjects.
    pub question: Vec<String>,
    /// Calendar writing is not held: "Permission needed".
    pub permission_needed: bool,
    /// The exchange was leaving and nothing is left to remove: it is off.
    pub off: bool,
}

impl Answer {
    /// Whether the pass has nothing to do.
    pub(crate) fn is_empty(&self) -> bool {
        self.actions.is_empty()
            && self.links.is_empty()
            && self.dropped.is_empty()
            && self.question.is_empty()
            && !self.off
    }
}

/// What one pass owes the calendar, and each link's next row.
#[allow(
    clippy::too_many_arguments,
    reason = "every input is one table or fact the rules read, and none is optional"
)]
pub(crate) fn reconcile(
    entries: &[Entry],
    stand_ins: &[StandIn],
    pairs: &[PlanPair],
    links: &[PlanLink],
    remote: &Remote,
    today: &Today,
    account: &str,
    switch: &Switch,
) -> Answer {
    let mut pass = Pass {
        remote,
        today,
        account,
        paired: pairs
            .iter()
            .filter(|pair| pair.owner.is_some())
            .filter_map(|pair| pair.entry.as_deref())
            .collect(),
        answer: Answer::default(),
        losses: Vec::new(),
    };
    let Some(exchange) = switch.exchange.as_ref() else {
        return pass.answer;
    };
    if switch.paused || exchange.account != account {
        return pass.answer;
    }
    let links: Vec<&PlanLink> = links
        .iter()
        .filter(|link| link.connector == INTERVALS && link.account_ref == account)
        .collect();
    if exchange.leaving {
        pass.leave(&links);
        return pass.answer;
    }
    if !switch.may_write {
        pass.answer.permission_needed = true;
        return pass.answer;
    }

    let by_subject: BTreeMap<&str, &PlanLink> = links
        .iter()
        .map(|link| (link.subject.as_str(), *link))
        .collect();
    let held: BTreeSet<&str> = entries.iter().map(|entry| entry.id.as_str()).collect();
    for entry in entries {
        pass.entry(entry, by_subject.get(entry.id.as_str()).copied());
    }
    for link in &links {
        match link.subject.strip_prefix(EVENT_PREFIX) {
            Some(event_id) => {
                let stand_in = stand_ins.iter().find(|s| s.event_id == event_id);
                pass.elsewhere(link, event_id, stand_in);
            }
            None if !held.contains(link.subject.as_str()) => pass.deleted(link),
            None => {}
        }
    }
    pass.limit_days();
    pass.brake();
    pass.answer
}

/// A missing field reads as null on either side.
static NULL: Value = Value::Null;

fn value<'a>(fields: &'a Fields, key: &str) -> &'a Value {
    fields.get(key).unwrap_or(&NULL)
}

/// The first day and the rest of a start, as `2026-01-05` and `T06:30:00`.
fn split_start(start: &Value) -> Option<(&str, &str)> {
    let text = start.as_str()?;
    Some((text.get(..10)?, text.get(10..)?))
}

/// A start whose day moved on one side and whose time moved on the other,
/// with both kept. `None` when one part changed on both sides to different
/// values, which is a conflict to hold.
fn merge_start(
    local: &Value,
    there: &Value,
    agreed_local: &Value,
    agreed_remote: &Value,
) -> Option<Value> {
    let (local_day, local_time) = split_start(local)?;
    let (there_day, there_time) = split_start(there)?;
    let (agreed_day, agreed_time) = split_start(agreed_local)?;
    let (remote_day, remote_time) = split_start(agreed_remote)?;
    let day = match (local_day != agreed_day, there_day != remote_day) {
        (true, true) if local_day != there_day => return None,
        (true, _) => local_day,
        _ => there_day,
    };
    let time = match (local_time != agreed_time, there_time != remote_time) {
        (true, true) if local_time != there_time => return None,
        (true, _) => local_time,
        _ => there_time,
    };
    Some(Value::from(format!("{day}{time}")))
}

fn parse(raw: Option<&str>) -> Fields {
    raw.and_then(|raw| serde_json::from_str::<Fields>(raw).ok())
        .unwrap_or_default()
}

fn text(fields: &Fields) -> Option<String> {
    serde_json::to_string(fields).ok()
}

/// The link of an entry's change once the server answered the send: what it
/// answered is agreed. A later pass reads the event as it is by then, which
/// may hold another phone's write, so the answer is taken as the send's own.
pub(crate) fn answered(sent: &PlanLink, event: &RemoteEvent) -> PlanLink {
    let mut next = sent.clone();
    next.agreed_remote = text(&event.fields);
    next.state = if next.theirs.is_some() {
        LinkState::KeptBoth
    } else {
        LinkState::Linked
    };
    next
}

/// Two rows are the same write when they differ only in when they were made.
fn same_row(a: &PlanLink, b: &PlanLink) -> bool {
    a.connector == b.connector
        && a.account_ref == b.account_ref
        && a.subject == b.subject
        && a.remote_id == b.remote_id
        && a.external_id == b.external_id
        && a.made_here == b.made_here
        && a.state == b.state
        && parse(a.agreed_local.as_deref()) == parse(b.agreed_local.as_deref())
        && parse(a.agreed_remote.as_deref()) == parse(b.agreed_remote.as_deref())
        && parse(a.theirs.as_deref()) == parse(b.theirs.as_deref())
        && a.last_body == b.last_body
        && a.asked_at == b.asked_at
        && a.reason == b.reason
}

/// Where a link's event stands, as far as this pass read it.
enum There<'a> {
    Found(&'a RemoteEvent),
    Gone,
    Refused(&'a str),
    /// The list covered its day and did not hold it: a send never landed.
    NotFound,
    /// Not read, absent, hidden or unreadable: nothing is judged.
    Unknown,
}

struct Pass<'a> {
    remote: &'a Remote,
    today: &'a Today,
    account: &'a str,
    paired: BTreeSet<&'a str>,
    answer: Answer,
    /// Links gone there by inference, held for the brake.
    losses: Vec<PlanLink>,
}

impl<'a> Pass<'a> {
    fn stay(&mut self, subject: &str, why: Stay) {
        self.answer.stays.push((subject.to_owned(), why));
    }

    fn drop_link(&mut self, link: &PlanLink) {
        self.answer.dropped.push(link.subject.clone());
    }

    /// Write `next` with no request, unless it is what is stored.
    fn write(&mut self, next: PlanLink, stored: &PlanLink) {
        if !same_row(&next, stored) {
            self.answer.links.push(next);
        }
    }

    fn next_of(&self, link: &PlanLink) -> PlanLink {
        let mut next = link.clone();
        next.updated_at = self.today.now;
        next
    }

    fn refused(&mut self, link: &PlanLink, why: &str) {
        let mut next = self.next_of(link);
        next.state = LinkState::Refused;
        next.reason = Some(why.to_owned());
        // Cleared, so a refusal is not tried again until the athlete asks.
        next.asked_at = None;
        self.stay(&link.subject, Stay::Refused);
        self.write(next, link);
    }

    /// The event of one of our own entries.
    fn there(&self, link: &PlanLink, day: Option<&str>) -> There<'a> {
        let remote: &'a Remote = self.remote;
        if let Some(id) = link.remote_id.as_deref() {
            if let Some(event) = remote.event(id) {
                return There::Found(event);
            }
            return match remote.checks.get(id) {
                Some(Check::Gone) => There::Gone,
                Some(Check::Refused(why)) => There::Refused(why),
                _ => There::Unknown,
            };
        }
        let external = link
            .external_id
            .clone()
            .unwrap_or_else(|| external_id_of(&link.subject));
        if let Some(event) = remote.by_external(&external) {
            return There::Found(event);
        }
        if remote.covers(day) {
            There::NotFound
        } else {
            There::Unknown
        }
    }

    /// An event made elsewhere, by its id.
    fn there_by_id(&self, event_id: &str) -> There<'a> {
        let remote: &'a Remote = self.remote;
        if let Some(event) = remote.event(event_id) {
            return There::Found(event);
        }
        match remote.checks.get(event_id) {
            Some(Check::Gone) => There::Gone,
            Some(Check::Refused(why)) => There::Refused(why),
            _ => There::Unknown,
        }
    }

    fn past(&self, entry: &Entry) -> bool {
        entry
            .day
            .as_deref()
            .is_some_and(|day| day < self.today.day.as_str())
    }

    fn entry(&mut self, entry: &Entry, link: Option<&PlanLink>) {
        let Some(link) = link else {
            self.unlinked(entry);
            return;
        };
        match link.state {
            LinkState::Same | LinkState::Leaving => {}
            // Asked again by the athlete's own act: tried once more.
            LinkState::Refused if link.asked_at.is_some() => self.owed(entry, link),
            LinkState::Refused => self.stay(&entry.id, Stay::Refused),
            LinkState::Owed => self.owed(entry, link),
            LinkState::Unconfirmed => self.unconfirmed(entry, link, link),
            LinkState::RemovedThere => match self.there(link, entry.day.as_deref()) {
                There::Found(event) => {
                    let mut next = self.next_of(link);
                    next.state = LinkState::Linked;
                    next.remote_id = Some(event.id.clone());
                    self.compare(entry, next, link, event);
                }
                // "Send again", or the Undo of a deletion that landed.
                _ if link.asked_at.is_some() => self.create(entry, link),
                _ => self.stay(&entry.id, Stay::NoLongerThere),
            },
            LinkState::Linked | LinkState::KeptBoth => self.linked(entry, link),
            // Kept in Veloq only, with "Remove it there": the deletion goes.
            LinkState::Removing if entry.only_in_veloq => self.removing(link),
            // An entry back while its deletion is owed: its Undo.
            LinkState::Removing => self.undone(entry, link),
        }
    }

    /// No link: joined when an event already carries its external id, never
    /// made twice. Otherwise it stays in Veloq.
    fn unlinked(&mut self, entry: &Entry) {
        if entry.cannot.is_none() && !entry.only_in_veloq {
            let external = external_id_of(&entry.id);
            if let Some(event) = self.remote.by_external(&external) {
                let link = PlanLink {
                    connector: INTERVALS.to_owned(),
                    account_ref: self.account.to_owned(),
                    subject: entry.id.clone(),
                    remote_id: Some(event.id.clone()),
                    external_id: Some(external),
                    made_here: true,
                    state: LinkState::Linked,
                    agreed_local: text(&entry.fields),
                    agreed_remote: text(&event.fields),
                    theirs: None,
                    last_body: None,
                    asked_at: None,
                    reason: None,
                    updated_at: self.today.now,
                };
                self.answer.links.push(link);
                return;
            }
        }
        self.stay(&entry.id, entry.cannot.unwrap_or(Stay::NotChosen));
    }

    fn owed(&mut self, entry: &Entry, link: &PlanLink) {
        if link.asked_at.is_none() {
            self.stay(&entry.id, Stay::WaitsForTick);
            return;
        }
        let external = link
            .external_id
            .clone()
            .unwrap_or_else(|| external_id_of(&entry.id));
        if let Some(event) = self.remote.by_external(&external) {
            let mut next = self.next_of(link);
            next.state = LinkState::Unconfirmed;
            next.remote_id = Some(event.id.clone());
            next.external_id = Some(external);
            self.unconfirmed(entry, &next, link);
            return;
        }
        self.create(entry, link);
    }

    /// Send the entry as a new event under its external id. The link is
    /// written `unconfirmed` before the request, so a kill between the two
    /// sends nothing twice: the next pass finds it by its external id.
    fn create(&mut self, entry: &Entry, link: &PlanLink) {
        if entry.only_in_veloq {
            self.stay(&entry.id, Stay::OnlyInVeloq);
            return;
        }
        if let Some(why) = entry.cannot {
            self.stay(&entry.id, why);
            return;
        }
        let external = link
            .external_id
            .clone()
            .unwrap_or_else(|| external_id_of(&entry.id));
        let mut next = self.next_of(link);
        next.state = LinkState::Unconfirmed;
        next.remote_id = None;
        next.external_id = Some(external.clone());
        next.agreed_local = text(&entry.fields);
        next.agreed_remote = None;
        next.reason = None;
        self.answer.actions.push(Action::Create {
            subject: entry.id.clone(),
            external_id: external,
            day: entry.day.clone(),
            fields: entry.fields.clone(),
            link: next,
        });
    }

    /// `link` is the row as this pass sees it, `stored` the row as stored.
    fn unconfirmed(&mut self, entry: &Entry, link: &PlanLink, stored: &PlanLink) {
        let asked = link.asked_at.is_some();
        match self.there(link, entry.day.as_deref()) {
            There::Found(event) => {
                let mut next = self.next_of(link);
                next.remote_id = Some(event.id.clone());
                let agreed_local = parse(link.agreed_local.as_deref());
                if agreed_local.is_empty() {
                    next.agreed_local = text(&entry.fields);
                }
                // A send takes what the server answered as agreed when the answer
                // comes. The event read now may hold another phone's write, so it
                // is agreed only where nothing was: a restored link keeps what it
                // agreed, and a pull follows.
                if link.agreed_remote.is_none() {
                    next.agreed_remote = text(&event.fields);
                }
                if asked && !self.changed_here(entry, &parse(next.agreed_local.as_deref())) {
                    next.asked_at = None;
                }
                next.state = if next.theirs.is_some() {
                    LinkState::KeptBoth
                } else {
                    LinkState::Linked
                };
                self.compare(entry, next, stored, event);
            }
            There::Gone if asked => self.create(entry, link),
            There::Gone => {
                let mut next = self.next_of(link);
                next.state = LinkState::RemovedThere;
                self.losses.push(next);
            }
            There::NotFound if asked && link.remote_id.is_none() => self.create(entry, link),
            There::Refused(why) => {
                let why = why.to_owned();
                self.refused(link, &why);
            }
            There::NotFound | There::Unknown => {}
        }
    }

    fn changed_here(&self, entry: &Entry, agreed_local: &Fields) -> bool {
        entry
            .fields
            .keys()
            .chain(agreed_local.keys())
            .filter(|key| !entry.lost.contains(*key))
            .any(|key| value(&entry.fields, key) != value(agreed_local, key))
    }

    fn linked(&mut self, entry: &Entry, link: &PlanLink) {
        match self.there(link, entry.day.as_deref()) {
            There::Found(event) => {
                let next = self.next_of(link);
                self.compare(entry, next, link, event);
            }
            // The athlete's own act on an event deleted there, an Undo among
            // them: a new event under the same external id, the pair kept.
            There::Gone if link.asked_at.is_some() => self.create(entry, link),
            There::Gone => {
                let mut next = self.next_of(link);
                next.state = LinkState::RemovedThere;
                self.losses.push(next);
            }
            There::Refused(why) => {
                let why = why.to_owned();
                self.refused(link, &why);
            }
            There::NotFound | There::Unknown => {}
        }
    }

    /// The Undo of a deletion. Before it was sent the link goes back as it
    /// was. After, the entry goes again as a new event under the same
    /// external id.
    fn undone(&mut self, entry: &Entry, link: &PlanLink) {
        match self.there(link, entry.day.as_deref()) {
            There::Found(event) => {
                let mut next = self.next_of(link);
                next.state = if next.theirs.is_some() {
                    LinkState::KeptBoth
                } else {
                    LinkState::Linked
                };
                next.remote_id = Some(event.id.clone());
                next.asked_at = None;
                self.compare(entry, next, link, event);
            }
            There::Gone | There::NotFound => self.create(entry, link),
            There::Refused(_) | There::Unknown => {}
        }
    }

    /// Compare an entry and its event field by field, from `next`, the link
    /// as this pass already moved it.
    fn compare(
        &mut self,
        entry: &Entry,
        mut next: PlanLink,
        stored: &PlanLink,
        event: &RemoteEvent,
    ) {
        if entry.only_in_veloq {
            self.stay(&entry.id, Stay::OnlyInVeloq);
            self.write(next, stored);
            return;
        }
        if entry.cannot.is_some() {
            self.stay(&entry.id, Stay::LeaveOrRemove);
            self.write(next, stored);
            return;
        }
        let asked = next.asked_at.is_some();
        let free = !self.past(entry) && !event.paired && !self.paired.contains(entry.id.as_str());
        let local = &entry.fields;
        let mut agreed_local = parse(next.agreed_local.as_deref());
        let mut agreed_remote = parse(next.agreed_remote.as_deref());
        let mut held = parse(next.theirs.as_deref());
        let there = &event.fields;
        let keys: BTreeSet<&String> = local
            .keys()
            .chain(agreed_local.keys())
            .chain(agreed_remote.keys())
            .chain(there.keys())
            .filter(|key| !entry.lost.contains(*key) && !event.worked_out.contains(*key))
            .collect();

        let mut send = Fields::new();
        let mut pull = Fields::new();
        let mut hold = Fields::new();
        let mut agreed = Vec::new();
        let mut waits = false;
        let mut kept_there = false;
        let mut merged_day: Option<String> = None;
        for key in keys {
            let here = value(local, key) != value(&agreed_local, key);
            let moved = value(there, key) != value(&agreed_remote, key);
            // A move and a new time are two fields in one value: both stand.
            if here
                && moved
                && asked
                && key.as_str() == START
                && value(local, key) != value(there, key)
                && let Some(merged) = merge_start(
                    value(local, key),
                    value(there, key),
                    value(&agreed_local, key),
                    value(&agreed_remote, key),
                )
            {
                merged_day = merged.as_str().and_then(|m| m.get(..10)).map(str::to_owned);
                if &merged != value(there, key) {
                    send.insert(key.clone(), merged.clone());
                }
                if &merged != value(local, key) {
                    pull.insert(key.clone(), merged);
                }
                continue;
            }
            match (here, moved) {
                (false, false) => {}
                (true, false) if asked => {
                    send.insert(key.clone(), value(local, key).clone());
                }
                (true, false) => waits = true,
                (false, true) if event.whole.contains(key) => {
                    if value(&held, key) != value(there, key) {
                        hold.insert(key.clone(), value(there, key).clone());
                    }
                }
                (false, true) if free => {
                    pull.insert(key.clone(), value(there, key).clone());
                }
                (false, true) => kept_there = true,
                (true, true) if value(local, key) == value(there, key) => agreed.push(key.clone()),
                (true, true) if asked => {
                    hold.insert(key.clone(), value(there, key).clone());
                    send.insert(key.clone(), value(local, key).clone());
                }
                (true, true) => {
                    waits = true;
                    kept_there = true;
                }
            }
        }
        // A change here nobody asked for holds the whole entry until its tick.
        if waits {
            pull.clear();
            self.stay(&entry.id, Stay::WaitsForTick);
        }
        if kept_there {
            self.stay(&entry.id, Stay::ChangedThere);
        }
        for key in agreed {
            let both = value(local, &key).clone();
            agreed_local.insert(key.clone(), both.clone());
            agreed_remote.insert(key, both);
        }
        next.agreed_local = text(&agreed_local);
        next.agreed_remote = text(&agreed_remote);

        if !hold.is_empty() {
            held.extend(hold);
            next.theirs = text(&held);
            next.state = LinkState::KeptBoth;
            self.answer.actions.push(Action::Hold {
                subject: entry.id.clone(),
                link: next.clone(),
            });
        }
        if !pull.is_empty() {
            for (key, pulled) in &pull {
                agreed_local.insert(key.clone(), pulled.clone());
                agreed_remote.insert(key.clone(), pulled.clone());
            }
            next.agreed_local = text(&agreed_local);
            next.agreed_remote = text(&agreed_remote);
            self.answer.actions.push(Action::Pull {
                subject: entry.id.clone(),
                fields: pull,
                link: next.clone(),
            });
        }
        if send.is_empty() {
            if !waits {
                next.asked_at = None;
            }
            let last = self
                .last_written(&entry.id)
                .unwrap_or_else(|| stored.clone());
            self.write(next, &last);
            return;
        }
        for (key, sent) in &send {
            agreed_local.insert(key.clone(), sent.clone());
        }
        next.agreed_local = text(&agreed_local);
        next.state = LinkState::Unconfirmed;
        let day = merged_day.or_else(|| entry.day.clone());
        let moves = day.is_some() && day != event.day;
        self.answer.actions.push(Action::Patch {
            subject: entry.id.clone(),
            remote_id: event.id.clone(),
            day: if moves { day } else { None },
            fields: send,
            link: next,
        });
    }

    /// The link row an action of this pass already writes for a subject.
    fn last_written(&self, subject: &str) -> Option<PlanLink> {
        self.answer
            .actions
            .iter()
            .rev()
            .find_map(|action| match action {
                Action::Pull {
                    subject: s, link, ..
                }
                | Action::Hold { subject: s, link }
                    if s == subject =>
                {
                    Some(link.clone())
                }
                _ => None,
            })
    }

    /// A link whose own entry is gone here.
    fn deleted(&mut self, link: &PlanLink) {
        match link.state {
            // A deletion that landed keeps its link, cleared of its event, so
            // the entry's Undo sends it again under the same external id.
            LinkState::RemovedThere if link.remote_id.is_none() => {}
            LinkState::Owed | LinkState::Refused | LinkState::RemovedThere => self.drop_link(link),
            LinkState::Removing => self.removing(link),
            LinkState::Unconfirmed | LinkState::Linked | LinkState::KeptBoth
                if link.asked_at.is_some() =>
            {
                self.removing(link);
            }
            // Removed with the exchange off, the event hidden here: nothing
            // goes. A `same` link waits for its entry's Undo.
            LinkState::Unconfirmed
            | LinkState::Linked
            | LinkState::KeptBoth
            | LinkState::Same
            | LinkState::Leaving => {}
        }
    }

    /// An asked deletion of our own event, once its Undo has gone. It is never
    /// braked.
    fn removing(&mut self, link: &PlanLink) {
        if self.undo_open(link) {
            return;
        }
        match self.there(link, None) {
            There::Gone => {
                let mut next = self.next_of(link);
                next.state = LinkState::RemovedThere;
                next.remote_id = None;
                next.asked_at = None;
                next.agreed_local = None;
                next.agreed_remote = None;
                self.write(next, link);
            }
            There::NotFound => self.drop_link(link),
            There::Refused(why) => {
                let why = why.to_owned();
                self.refused(link, &why);
            }
            There::Found(event) => {
                let agreed = parse(link.agreed_remote.as_deref());
                let changed = !agreed.is_empty()
                    && agreed
                        .keys()
                        .chain(event.fields.keys())
                        .filter(|key| !event.worked_out.contains(*key))
                        .any(|key| value(&agreed, key) != value(&event.fields, key));
                if changed {
                    self.stay(&link.subject, Stay::KeptTheirs);
                    self.drop_link(link);
                } else {
                    self.answer.actions.push(Action::Delete {
                        subject: link.subject.clone(),
                        remote_id: event.id.clone(),
                    });
                }
            }
            There::Unknown => {}
        }
    }

    fn undo_open(&self, link: &PlanLink) -> bool {
        link.asked_at
            .is_some_and(|at| self.today.now - at < UNDO_SECONDS)
    }

    /// A link of an event made elsewhere. Nothing inferred touches it: only
    /// the athlete's asked change or deletion goes.
    fn elsewhere(&mut self, link: &PlanLink, event_id: &str, stand_in: Option<&StandIn>) {
        match link.state {
            LinkState::Same | LinkState::Leaving => {}
            LinkState::Removing => self.remove_elsewhere(link, event_id),
            LinkState::Unconfirmed => self.read_back(link, event_id),
            LinkState::Owed
            | LinkState::Linked
            | LinkState::KeptBoth
            | LinkState::RemovedThere
            | LinkState::Refused => {
                let Some(stand_in) = stand_in else {
                    return;
                };
                if link.asked_at.is_some() {
                    self.send_elsewhere(link, event_id, stand_in);
                } else if let There::Found(event) = self.there_by_id(event_id) {
                    let words = stand_in.words.as_ref().map(|words| words.field.as_str());
                    let moved = stand_in
                        .changes
                        .keys()
                        .filter(|key| Some(key.as_str()) != words)
                        .any(|key| value(&event.fields, key) != value(&stand_in.base, key));
                    if moved {
                        self.stay(&link.subject, Stay::BothChanged);
                    }
                }
            }
        }
    }

    /// Only the changed fields go, and only while each still stands there as
    /// it was received.
    fn send_elsewhere(&mut self, link: &PlanLink, event_id: &str, stand_in: &StandIn) {
        let event = match self.there_by_id(event_id) {
            There::Found(event) => event,
            There::Gone => {
                self.stay(&link.subject, Stay::NoLongerThere);
                return;
            }
            There::Refused(why) => {
                let why = why.to_owned();
                self.refused(link, &why);
                return;
            }
            There::NotFound | There::Unknown => return,
        };
        if event.locked {
            self.stay(&link.subject, Stay::Locked);
            let mut next = self.next_of(link);
            next.state = LinkState::Refused;
            next.reason = Some(reason::LOCKED.to_owned());
            next.asked_at = None;
            self.write(next, link);
            return;
        }
        let words = stand_in.words.as_ref();
        let mut send = Fields::new();
        let mut both = false;
        let mut words_stay = false;
        for (key, changed) in &stand_in.changes {
            if let Some(words) = words.filter(|words| &words.field == key) {
                if event.words_hash.as_deref() == Some(words.made_on.as_str()) {
                    send.insert(key.clone(), changed.clone());
                } else {
                    words_stay = true;
                }
                continue;
            }
            if value(&event.fields, key) == value(&stand_in.base, key) {
                send.insert(key.clone(), changed.clone());
            } else {
                both = true;
            }
        }
        if both {
            self.stay(&link.subject, Stay::BothChanged);
            return;
        }
        if words_stay {
            self.stay(&link.subject, Stay::WordsStay);
        }
        let mut next = self.next_of(link);
        next.remote_id = Some(event.id.clone());
        if send.is_empty() {
            next.asked_at = None;
            self.write(next, link);
            return;
        }
        next.state = LinkState::Unconfirmed;
        next.agreed_local = text(&send);
        next.reason = None;
        let moves = stand_in.day.is_some() && stand_in.day != event.day;
        self.answer.actions.push(Action::Patch {
            subject: link.subject.clone(),
            remote_id: event.id.clone(),
            day: if moves { stand_in.day.clone() } else { None },
            fields: send,
            link: next,
        });
    }

    /// The read back of a change sent to an event made elsewhere.
    fn read_back(&mut self, link: &PlanLink, event_id: &str) {
        let event = match self.there_by_id(event_id) {
            There::Found(event) => event,
            There::Gone => {
                self.stay(&link.subject, Stay::NoLongerThere);
                return;
            }
            There::Refused(why) => {
                let why = why.to_owned();
                self.refused(link, &why);
                return;
            }
            There::NotFound | There::Unknown => return,
        };
        let sent = parse(link.agreed_local.as_deref());
        let took = sent.iter().all(|(key, sent)| {
            event.worked_out.contains(key)
                || event.whole.contains(key)
                || value(&event.fields, key) == sent
        });
        if took {
            self.answer.actions.push(Action::DropStandIn {
                event_id: event_id.to_owned(),
                subject: link.subject.clone(),
            });
            return;
        }
        let mut next = self.next_of(link);
        next.state = LinkState::Linked;
        next.agreed_remote = text(&event.fields);
        next.asked_at = None;
        self.stay(&link.subject, Stay::ChangedThere);
        self.write(next, link);
    }

    /// The athlete's deletion of an event made elsewhere, after the dialog,
    /// sent by id once its Undo has gone.
    fn remove_elsewhere(&mut self, link: &PlanLink, event_id: &str) {
        if self.undo_open(link) {
            return;
        }
        match self.there_by_id(event_id) {
            There::Gone => self.answer.actions.push(Action::MarkGone {
                event_id: event_id.to_owned(),
                subject: link.subject.clone(),
            }),
            // Refused there: the link goes and the event is drawn again.
            There::Refused(_) => self.drop_link(link),
            There::Found(_) | There::NotFound | There::Unknown => {
                self.answer.actions.push(Action::Delete {
                    subject: link.subject.clone(),
                    remote_id: event_id.to_owned(),
                });
            }
        }
    }

    /// The exchange turned off with "Remove the ones Veloq added": deletions
    /// by id only, no sends, no pulls, no brake.
    fn leave(&mut self, links: &[&PlanLink]) {
        let mut left = 0;
        for link in links {
            match link.state {
                // Refused there: kept, counted, and not asked again.
                LinkState::Leaving if link.reason.is_some() => left += 1,
                LinkState::Leaving if link.made_here => {
                    let remote_id = link.remote_id.clone().or_else(|| {
                        let external = link
                            .external_id
                            .clone()
                            .unwrap_or_else(|| external_id_of(&link.subject));
                        self.remote
                            .by_external(&external)
                            .map(|event| event.id.clone())
                    });
                    match remote_id {
                        Some(id) if self.remote.checks.get(&id) == Some(&Check::Gone) => {
                            self.drop_link(link);
                        }
                        Some(id) => {
                            left += 1;
                            self.answer.actions.push(Action::Delete {
                                subject: link.subject.clone(),
                                remote_id: id,
                            });
                        }
                        // Never landed, as far as a list that was read says.
                        None if self.remote.listed.is_some() => self.drop_link(link),
                        None => left += 1,
                    }
                }
                LinkState::Leaving | LinkState::Same => self.drop_link(link),
                _ => {}
            }
        }
        self.answer.off = left == 0;
    }

    /// Past [`DAY_LIMIT`] on one day, a send is refused with the reason, and
    /// so is a second send under one external id.
    fn limit_days(&mut self) {
        let mut per_day: BTreeMap<String, usize> = BTreeMap::new();
        for event in &self.remote.events {
            if let Some(day) = &event.day {
                *per_day.entry(day.clone()).or_default() += 1;
            }
        }
        let mut externals = BTreeSet::new();
        let actions = std::mem::take(&mut self.answer.actions);
        let mut kept = Vec::with_capacity(actions.len());
        for action in actions {
            match &action {
                Action::Create {
                    subject,
                    external_id,
                    day,
                    link,
                    ..
                } => {
                    let why = if !externals.insert(external_id.clone()) {
                        Some(reason::EXTERNAL_ID_TWICE)
                    } else if day
                        .as_ref()
                        .is_some_and(|day| per_day.get(day).copied().unwrap_or(0) >= DAY_LIMIT)
                    {
                        Some(reason::DAY_FULL)
                    } else {
                        None
                    };
                    if let Some(why) = why {
                        let mut next = link.clone();
                        next.state = LinkState::Refused;
                        next.reason = Some(why.to_owned());
                        next.agreed_local = None;
                        next.asked_at = None;
                        self.answer.stays.push((subject.clone(), Stay::Refused));
                        self.answer.links.push(next);
                        continue;
                    }
                    if let Some(day) = day {
                        *per_day.entry(day.clone()).or_default() += 1;
                    }
                }
                Action::Patch {
                    subject,
                    day: Some(day),
                    ..
                } => {
                    if per_day.get(day).copied().unwrap_or(0) >= DAY_LIMIT {
                        self.answer.stays.push((subject.clone(), Stay::DayFull));
                        continue;
                    }
                    *per_day.entry(day.clone()).or_default() += 1;
                }
                _ => {}
            }
            kept.push(action);
        }
        self.answer.actions = kept;
    }

    /// Losses inferred from the other side, past the brake, apply none.
    fn brake(&mut self) {
        let losses = std::mem::take(&mut self.losses);
        if losses.len() > BRAKE {
            self.answer.question = losses.into_iter().map(|link| link.subject).collect();
            return;
        }
        for link in losses {
            self.answer
                .stays
                .push((link.subject.clone(), Stay::NoLongerThere));
            self.answer.links.push(link);
        }
    }
}

/// The most pairings one pass sends. Each costs three requests (the read
/// first, the set and the read back), so a library that ticks hundreds goes
/// over several passes, inside the rate the governor measured.
pub(crate) const PAIRINGS_A_PASS: usize = 10;

/// Where an activity stands on intervals.icu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ActivityThere {
    /// Held there under this id.
    At(String),
    /// A recording still on its way up.
    Uploading,
    /// Not on intervals.icu.
    Absent,
}

/// Where the entry a pair names stands with the calendar.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum EntryThere {
    /// Its event there, by id: a received event, or one sent for a line.
    Event(String),
    /// Owed and not yet read back: its first send comes first.
    Owed,
    /// Never sent and not owed, so nothing about it is owed either.
    NeverSent,
    /// Not held here.
    NotHeld,
}

/// What the held calendar says the activity is paired with there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PairedThere {
    /// A held event names the activity.
    Event(String),
    /// The event it was paired with is held and names it no longer.
    Nothing,
    /// No held event says either way.
    Unknown,
}

/// One of the athlete's pairs, with what the pass knows of both ends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Pairing {
    pub activity_id: String,
    /// `None` when the athlete said the activity was in no plan.
    pub entry: Option<EntryThere>,
    pub activity: ActivityThere,
    /// Unit: epoch_second.
    pub decided_at: i64,
    /// Unit: epoch_second.
    pub asked_at: Option<i64>,
    /// What intervals.icu last said the activity is paired with.
    pub agreed_event: Option<String>,
    pub there: PairedThere,
}

/// Why a pair stays in Veloq, for the activity's sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum PairStay {
    /// Its entry was never sent and is not owed.
    EntryStays,
    /// The activity is not on intervals.icu.
    NotThere,
    /// Unpaired here, which is never sent.
    Unpaired,
    /// Made before the switch or restored, and paired with another event
    /// there, which it never replaces.
    TheirsStands,
}

/// One thing the pass does about a pair.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PairAction {
    /// Read the activity's pairing there, set `event` unless another stands
    /// there and `replaces` is false, read it back, and store what it says.
    Send {
        activity_id: String,
        upstream: String,
        event: String,
        /// The athlete's own act while the switch was on, or a change here
        /// after both agreed: it stands over theirs.
        replaces: bool,
        asked_at: i64,
    },
    /// Store what intervals.icu says, with no request: the ask is answered.
    Settle {
        activity_id: String,
        event: Option<String>,
        asked_at: Option<i64>,
    },
    /// Changed there after both agreed, and not here: the athlete's row goes,
    /// so the source's pairing reads.
    TakeTheirs {
        activity_id: String,
        agreed_event: String,
    },
}

/// What one pass owes the pairings.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct PairAnswer {
    pub actions: Vec<PairAction>,
    pub stays: Vec<(String, PairStay)>,
    /// Pairs owed while activity writing is not held: "Pairings stay in
    /// Veloq".
    pub permission_needed: bool,
}

/// What one pass owes intervals.icu for the athlete's pairs, from each pair's
/// row, its agreed event, the held calendar and the link of its entry. It makes
/// no request. A pair made before the switch, or restored, goes only once it is
/// asked by its own tick, and never replaces another pairing there. At most
/// [`PAIRINGS_A_PASS`] are sent, the athlete's own acts first.
pub(crate) fn pairings_owed(
    pairs: &[Pairing],
    account: &str,
    switch: &Switch,
    may_pair: bool,
) -> PairAnswer {
    let mut answer = PairAnswer::default();
    let Some(exchange) = switch.exchange.as_ref() else {
        return answer;
    };
    if switch.paused || exchange.leaving || exchange.account != account {
        return answer;
    }
    let mut sends: Vec<PairAction> = Vec::new();
    for pair in pairs {
        let event = match &pair.entry {
            None => {
                answer
                    .stays
                    .push((pair.activity_id.clone(), PairStay::Unpaired));
                continue;
            }
            Some(EntryThere::NotHeld | EntryThere::Owed) => continue,
            Some(EntryThere::NeverSent) => {
                answer
                    .stays
                    .push((pair.activity_id.clone(), PairStay::EntryStays));
                continue;
            }
            Some(EntryThere::Event(event)) => event,
        };
        let upstream = match &pair.activity {
            ActivityThere::Uploading => continue,
            ActivityThere::Absent => {
                answer
                    .stays
                    .push((pair.activity_id.clone(), PairStay::NotThere));
                continue;
            }
            ActivityThere::At(upstream) => upstream,
        };
        let agreed = pair.agreed_event.as_deref();
        if pair.there == PairedThere::Event(event.clone()) {
            if agreed != Some(event.as_str()) || pair.asked_at.is_some() {
                answer.actions.push(PairAction::Settle {
                    activity_id: pair.activity_id.clone(),
                    event: Some(event.clone()),
                    asked_at: pair.asked_at,
                });
            }
            continue;
        }
        let Some(asked_at) = pair.asked_at else {
            // Agreed and the same here, changed there: theirs is taken.
            let moved_there = match &pair.there {
                PairedThere::Event(there) => agreed != Some(there.as_str()),
                PairedThere::Nothing => true,
                PairedThere::Unknown => false,
            };
            if agreed == Some(event.as_str()) && moved_there {
                answer.actions.push(PairAction::TakeTheirs {
                    activity_id: pair.activity_id.clone(),
                    agreed_event: event.clone(),
                });
            }
            continue;
        };
        // A tick in the list stamps a pair made earlier; the athlete's own
        // pairing while the switch is on stamps it as it is made.
        let own_act = pair.decided_at >= asked_at;
        let changed_here = agreed.is_some_and(|agreed| agreed != event.as_str());
        let replaces = own_act || changed_here;
        match &pair.there {
            PairedThere::Event(there) if !replaces && agreed != Some(there.as_str()) => {
                answer
                    .stays
                    .push((pair.activity_id.clone(), PairStay::TheirsStands));
                answer.actions.push(PairAction::Settle {
                    activity_id: pair.activity_id.clone(),
                    event: Some(there.clone()),
                    asked_at: Some(asked_at),
                });
            }
            _ => sends.push(PairAction::Send {
                activity_id: pair.activity_id.clone(),
                upstream: upstream.clone(),
                event: event.clone(),
                replaces,
                asked_at,
            }),
        }
    }
    if !may_pair {
        answer.permission_needed = !sends.is_empty();
        return answer;
    }
    // The athlete's own acts first, then the newest ask.
    sends.sort_by_key(|send| match send {
        PairAction::Send {
            replaces, asked_at, ..
        } => (!*replaces, std::cmp::Reverse(*asked_at)),
        _ => (true, std::cmp::Reverse(0)),
    });
    answer
        .actions
        .extend(sends.into_iter().take(PAIRINGS_A_PASS));
    answer
}

#[cfg(test)]
#[path = "tests/exchange_reconcile.rs"]
mod reconcile_tests;
