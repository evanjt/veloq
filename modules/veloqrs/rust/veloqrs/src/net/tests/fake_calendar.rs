//! An in-memory calendar that answers as intervals.icu was measured to.
//!
//! It keeps what it is sent the way the server does: a distance beside timed
//! steps comes back as 0, a bpm target comes back as none, a day past
//! [`DAY_LIMIT`] events is refused, and `updated` moves on every write, an
//! identical one too. It carries out a pass's [`Action`]s and answers the
//! [`Remote`] the next pass reads, so the exchange's rules run against it
//! with no request.
#![allow(
    dead_code,
    reason = "the exchange's table and property tests drive these as they land"
)]

use std::collections::BTreeMap;

use serde_json::Value;

use crate::net::exchange::{Action, Check, DAY_LIMIT, Fields, Remote, RemoteEvent, reason};

/// The field the server zeroes beside timed steps.
pub(crate) const DISTANCE: &str = "distance";
/// The workout's steps, as text.
pub(crate) const STEPS: &str = "steps";
/// The target of the steps, which the server drops when it is in bpm.
pub(crate) const TARGET: &str = "target";

/// One event as the fake holds it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct FakeEvent {
    pub id: String,
    pub external_id: Option<String>,
    /// Unit: iso_date.
    pub day: Option<String>,
    pub fields: Fields,
    /// Moves on every write.
    pub updated: u64,
    pub paired: bool,
    pub locked: bool,
}

/// What one request answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Reply {
    /// Made, with the new event's id.
    Made(String),
    Done,
    NotFound,
    Refused(String),
    /// Nothing was asked of the server: a write here only.
    Local,
}

/// The calendar, its events by id.
#[derive(Debug, Clone, Default)]
pub(crate) struct FakeCalendar {
    events: BTreeMap<String, FakeEvent>,
    /// Ids answered 404 for good.
    deleted: Vec<String>,
    next_id: u64,
    clock: u64,
    /// Requests that changed something.
    pub writes: usize,
}

/// Whether steps text holds a timed step: a number then `s`, `m` or `h`, so
/// `10m` is timed and `5km` is not.
fn timed(steps: &str) -> bool {
    steps.split_whitespace().any(|token| {
        let Some((last, number)) = token.as_bytes().split_last() else {
            return false;
        };
        matches!(*last, b's' | b'm' | b'h')
            && !number.is_empty()
            && number.iter().all(u8::is_ascii_digit)
    })
}

/// What the server keeps of what it is sent.
fn kept(mut fields: Fields) -> Fields {
    let timed_steps = fields.get(STEPS).and_then(Value::as_str).is_some_and(timed);
    if timed_steps && fields.contains_key(DISTANCE) {
        fields.insert(DISTANCE.to_owned(), Value::from(0));
    }
    let bpm = fields
        .get(TARGET)
        .and_then(Value::as_str)
        .is_some_and(|target| target.to_ascii_lowercase().contains("bpm"));
    if bpm {
        fields.insert(TARGET.to_owned(), Value::Null);
    }
    fields
}

impl FakeCalendar {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    fn stamp(&mut self) -> u64 {
        self.clock += 1;
        self.clock
    }

    fn on_day(&self, day: &str, but: Option<&str>) -> usize {
        self.events
            .values()
            .filter(|event| event.day.as_deref() == Some(day) && Some(event.id.as_str()) != but)
            .count()
    }

    /// An event made on the other side, by the athlete or a coach.
    pub(crate) fn made_there(&mut self, day: &str, fields: Fields) -> String {
        self.next_id += 1;
        let id = format!("e{}", self.next_id);
        let updated = self.stamp();
        self.events.insert(
            id.clone(),
            FakeEvent {
                id: id.clone(),
                external_id: None,
                day: Some(day.to_owned()),
                fields: kept(fields),
                updated,
                paired: false,
                locked: false,
            },
        );
        id
    }

    /// A change made on the other side.
    pub(crate) fn edit_there(&mut self, id: &str, key: &str, to: Value) -> Reply {
        let updated = self.stamp();
        let Some(event) = self.events.get_mut(id) else {
            return Reply::NotFound;
        };
        event.fields.insert(key.to_owned(), to);
        event.fields = kept(std::mem::take(&mut event.fields));
        event.updated = updated;
        Reply::Done
    }

    /// A deletion made on the other side.
    pub(crate) fn delete_there(&mut self, id: &str) -> Reply {
        match self.events.remove(id) {
            Some(_) => {
                self.deleted.push(id.to_owned());
                Reply::Done
            }
            None => Reply::NotFound,
        }
    }

    pub(crate) fn event(&self, id: &str) -> Option<&FakeEvent> {
        self.events.get(id)
    }

    pub(crate) fn events(&self) -> impl Iterator<Item = &FakeEvent> {
        self.events.values()
    }

    pub(crate) fn set_paired(&mut self, id: &str, paired: bool) {
        if let Some(event) = self.events.get_mut(id) {
            event.paired = paired;
        }
    }

    pub(crate) fn set_locked(&mut self, id: &str, locked: bool) {
        if let Some(event) = self.events.get_mut(id) {
            event.locked = locked;
        }
    }

    pub(crate) fn create(
        &mut self,
        external_id: &str,
        day: Option<&str>,
        fields: &Fields,
    ) -> Reply {
        if day.is_some_and(|day| self.on_day(day, None) >= DAY_LIMIT) {
            return Reply::Refused(reason::DAY_FULL.to_owned());
        }
        self.next_id += 1;
        let id = format!("e{}", self.next_id);
        let updated = self.stamp();
        self.writes += 1;
        self.events.insert(
            id.clone(),
            FakeEvent {
                id: id.clone(),
                external_id: Some(external_id.to_owned()),
                day: day.map(str::to_owned),
                fields: kept(fields.clone()),
                updated,
                paired: false,
                locked: false,
            },
        );
        Reply::Made(id)
    }

    /// Fields left out are kept, as a PUT by id keeps them.
    pub(crate) fn patch(&mut self, id: &str, day: Option<&str>, fields: &Fields) -> Reply {
        if !self.events.contains_key(id) {
            return Reply::NotFound;
        }
        if day.is_some_and(|day| self.on_day(day, Some(id)) >= DAY_LIMIT) {
            return Reply::Refused(reason::DAY_FULL.to_owned());
        }
        let updated = self.stamp();
        let Some(event) = self.events.get_mut(id) else {
            return Reply::NotFound;
        };
        if event.locked {
            return Reply::Refused(reason::LOCKED.to_owned());
        }
        let mut merged = std::mem::take(&mut event.fields);
        merged.extend(fields.iter().map(|(key, sent)| (key.clone(), sent.clone())));
        event.fields = kept(merged);
        if let Some(day) = day {
            event.day = Some(day.to_owned());
        }
        event.updated = updated;
        self.writes += 1;
        Reply::Done
    }

    pub(crate) fn delete(&mut self, id: &str) -> Reply {
        if self.events.get(id).is_some_and(|event| event.locked) {
            return Reply::Refused(reason::LOCKED.to_owned());
        }
        let reply = self.delete_there(id);
        if reply == Reply::Done {
            self.writes += 1;
        }
        reply
    }

    /// Carry out a pass's requests in order. A local write asks nothing of
    /// the server.
    pub(crate) fn carry_out(&mut self, actions: &[Action]) -> Vec<Reply> {
        actions
            .iter()
            .map(|action| match action {
                Action::Create {
                    external_id,
                    day,
                    fields,
                    ..
                } => self.create(external_id, day.as_deref(), fields),
                Action::Patch {
                    remote_id,
                    day,
                    fields,
                    ..
                } => self.patch(remote_id, day.as_deref(), fields),
                Action::Delete { remote_id, .. } => self.delete(remote_id),
                Action::Pull { .. }
                | Action::Hold { .. }
                | Action::DropStandIn { .. }
                | Action::MarkGone { .. } => Reply::Local,
            })
            .collect()
    }

    fn remote_event(event: &FakeEvent) -> RemoteEvent {
        RemoteEvent {
            id: event.id.clone(),
            external_id: event.external_id.clone(),
            day: event.day.clone(),
            fields: event.fields.clone(),
            paired: event.paired,
            locked: event.locked,
            ..RemoteEvent::default()
        }
    }

    /// What a pass reads: the list of `first` to `last` inclusive, and each
    /// of `by_id` read by id.
    pub(crate) fn remote(&self, first: &str, last: &str, by_id: &[String]) -> Remote {
        let mut remote = Remote {
            listed: Some((first.to_owned(), last.to_owned())),
            ..Remote::default()
        };
        for event in self.events.values() {
            let listed = event
                .day
                .as_deref()
                .is_some_and(|day| first <= day && day <= last);
            if listed || by_id.contains(&event.id) {
                remote.events.push(Self::remote_event(event));
            }
        }
        for id in by_id {
            if !self.events.contains_key(id) {
                let check = if self.deleted.contains(id) {
                    Check::Gone
                } else {
                    Check::Unreadable
                };
                remote.checks.insert(id.clone(), check);
            }
        }
        remote
    }
}
