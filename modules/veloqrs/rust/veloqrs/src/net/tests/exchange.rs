//! Scenario: one pass of the plan exchange runs against a calendar that
//! answers as intervals.icu does, and is killed, cut off, signed out of or
//! refused part way.
//!
//! Expected behaviour: run again, every entry ends with one event. Nothing a
//! request answered is stored once the account or the switch moved while it
//! was out. A restored library asks nothing until the switch is on, then joins
//! the events it already has. A pass whose work was read back sends nothing,
//! however the server rewrote it. A refused send is kept with the server's
//! words, and a library from every shipped release opens with the switch off.
//! A change to an event someone else made goes by id with the fields it
//! changed alone, never over a change made there, and never to a locked event.

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

use chrono::{DateTime, Utc};
use serde_json::{Value, json};

use crate::net::endpoints::BulkActivityBodies;
use crate::net::exchange::Fields;
use crate::net::fake_calendar::{FakeCalendar, FakeEvent, Reply};
use crate::net::governor::Dispatch;
use crate::net::intervals::connector;
use crate::net::intervals::wire::{
    ActivityRecord, AthleteRecord, RemoteActivitySummary, WellnessRecord,
};
use crate::net::recording_source::unreachable_transport;
use crate::net::source::{
    CalendarBatch, ListedUpload, ManualEntry, Replaced, Source, SourceWrites, UploadFile, WriteSet,
};
use crate::net::sync::plan_exchange::{Cause, Counts, Ended, pass};
use crate::net::transport::{NetError, Transport};
use crate::net::types::{ActivityHistorySummary, ParsedStreams, StreamDto};
use crate::persistence::PersistentEngine;
use crate::persistence::calendar_store::IndexRow;
use crate::persistence::plan_links::{
    self, EntryExchange, EntryExchangeAnswer, EntryExchangeState, Exchange,
};
use crate::persistence::plan_stand_ins::{StandInChange, StandInField};
use crate::persistence::week_plan::{self, WeekPlanCommand, WeekPlanDraft};
use crate::poison::Recover;

pub(super) const ACCOUNT: &str = "athlete-exchange";
const OTHER_ACCOUNT: &str = "athlete-elsewhere";
/// The settings key the app keeps the signed-in grant under.
pub(super) const GRANT_KEY: &str = "veloq-upload-permission";
pub(super) const FULL_GRANT: &str = "ACTIVITY:WRITE,CALENDAR:WRITE";
/// The requests that change the calendar.
pub(super) const WRITES: [&str; 3] = ["calendar_upsert", "calendar_patch", "calendar_delete"];

/// How a request fails.
#[derive(Debug, Clone, Copy)]
pub(super) enum Lost {
    /// The connection dropped, as when the app is killed or the signal goes.
    NoSignal,
    /// The server answered this status with these words.
    Status(u16, &'static str),
}

impl Lost {
    fn error(self) -> NetError {
        match self {
            Lost::NoSignal => NetError::Transport("connection reset".into()),
            Lost::Status(status, words) => NetError::Http {
                status,
                body: words.into(),
            },
        }
    }
}

/// One request that fails, by its method and which call of it.
#[derive(Debug, Clone, Copy)]
struct Fault {
    method: &'static str,
    /// Counted from one over every call the server has had.
    nth: usize,
    /// The request was carried out there before its answer was lost.
    lands: bool,
    lost: Lost,
}

#[derive(Default)]
pub(super) struct Server {
    pub(super) calendar: FakeCalendar,
    /// Every request, by method, in order.
    asked: Vec<&'static str>,
    faults: Vec<Fault>,
    offline: bool,
    /// What the server keeps of the fields it is sent.
    keeps: Option<fn(&mut Fields)>,
    /// Run once while the next bulk call is out.
    during_upsert: Option<Box<dyn FnOnce() + Send>>,
    /// Each patch that landed: the event and the fields it was sent.
    patched: Vec<(String, Fields)>,
}

/// The athlete's intervals.icu calendar, held by the fake and answered as the
/// session answers: a bulk call is the body the connector builds, an event
/// is its fields with its id and external id.
#[derive(Clone)]
pub(super) struct Calendar {
    account: String,
    transport: Transport,
    pub(super) server: Arc<Mutex<Server>>,
}

/// What a request that landed answers, unless its answer was lost.
fn answered<T>(lost: Option<NetError>, answer: T) -> Result<T, NetError> {
    answered_with(lost, Ok(answer))
}

fn answered_with<T>(lost: Option<NetError>, answer: Result<T, NetError>) -> Result<T, NetError> {
    match lost {
        Some(e) => Err(e),
        None => answer,
    }
}

fn start_of(event: &FakeEvent) -> String {
    event
        .fields
        .get(connector::START)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn body_of(event: &FakeEvent) -> String {
    let mut body: serde_json::Map<String, Value> = event
        .fields
        .iter()
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    body.insert("id".into(), Value::from(event.id.clone()));
    if let Some(external) = &event.external_id {
        body.insert(connector::EXTERNAL_ID.into(), Value::from(external.clone()));
    }
    Value::Object(body).to_string()
}

/// The fields of one sent event as the server reads them.
fn fields_of(sent: &Value) -> Fields {
    sent.as_object()
        .map(|object| {
            object
                .iter()
                .filter(|(key, _)| key.as_str() != connector::EXTERNAL_ID)
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect()
        })
        .unwrap_or_default()
}

/// A distance kept to the whole metre, as the server rewrites one.
fn whole_metres(fields: &mut Fields) {
    if let Some(metres) = fields.get(connector::DISTANCE).and_then(Value::as_f64) {
        fields.insert(
            connector::DISTANCE.to_owned(),
            Value::from(metres.round() as i64),
        );
    }
}

impl Calendar {
    pub(super) fn new(account: &str) -> Self {
        Self {
            account: account.to_owned(),
            transport: unreachable_transport(),
            server: Arc::default(),
        }
    }

    /// Fail the `nth` call of `method` from now on.
    pub(super) fn fault(&self, method: &'static str, nth: usize, lands: bool, lost: Lost) {
        let mut server = self.server.lock_recover();
        let before = server
            .asked
            .iter()
            .filter(|asked| **asked == method)
            .count();
        server.faults.push(Fault {
            method,
            nth: before + nth,
            lands,
            lost,
        });
    }

    fn set_offline(&self, offline: bool) {
        self.server.lock_recover().offline = offline;
    }

    fn keeps(&self, keeps: fn(&mut Fields)) {
        self.server.lock_recover().keeps = Some(keeps);
    }

    fn during_upsert(&self, during: impl FnOnce() + Send + 'static) {
        self.server.lock_recover().during_upsert = Some(Box::new(during));
    }

    /// The fields each patch sent, by event, in order.
    fn patched(&self) -> Vec<(String, Fields)> {
        self.server.lock_recover().patched.clone()
    }

    /// An event the other side made, held there only.
    fn made_there(&self, day: &str, fields: Fields) -> String {
        self.server.lock_recover().calendar.made_there(day, fields)
    }

    /// A change made on the other side.
    fn edit_there(&self, id: &str, key: &str, to: Value) {
        let reply = self.server.lock_recover().calendar.edit_there(id, key, to);
        assert_eq!(reply, Reply::Done, "the event {id} is there");
    }

    pub(super) fn asked(&self) -> Vec<&'static str> {
        self.server.lock_recover().asked.clone()
    }

    pub(super) fn events(&self) -> Vec<FakeEvent> {
        self.server
            .lock_recover()
            .calendar
            .events()
            .cloned()
            .collect()
    }

    /// Take one request. `Err` when it fails before it lands, `Some` when it
    /// lands and its answer is lost on the way back.
    fn ask(&self, method: &'static str) -> Result<Option<NetError>, NetError> {
        let mut server = self.server.lock_recover();
        server.asked.push(method);
        if server.offline {
            return Err(Lost::NoSignal.error());
        }
        let nth = server
            .asked
            .iter()
            .filter(|asked| **asked == method)
            .count();
        let Some(at) = server
            .faults
            .iter()
            .position(|fault| fault.method == method && fault.nth == nth)
        else {
            return Ok(None);
        };
        let fault = server.faults.remove(at);
        if fault.lands {
            Ok(Some(fault.lost.error()))
        } else {
            Err(fault.lost.error())
        }
    }

    /// A request the exchange never makes, answered as refused and kept in
    /// the record so a count of requests sees it.
    fn not_asked<T>(&self, method: &'static str) -> Result<T, NetError> {
        self.server.lock_recover().asked.push(method);
        Err(Lost::Status(400, "not asked of the exchange").error())
    }
}

impl Source for Calendar {
    fn account(&self) -> &str {
        &self.account
    }

    fn transport(&self) -> &Transport {
        &self.transport
    }

    async fn confirm_rejected(&self) -> bool {
        false
    }

    fn cooldown_until(&self, _now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        None
    }

    fn refusal_lifts_at(&self, _e: &NetError, _now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        None
    }

    async fn current_athlete(&self, _dispatch: Dispatch) -> Result<AthleteRecord, NetError> {
        self.not_asked("current_athlete")
    }

    async fn athlete_body(&self, _dispatch: Dispatch) -> Result<String, NetError> {
        self.not_asked("athlete_body")
    }

    async fn sport_settings_body(&self, _dispatch: Dispatch) -> Result<String, NetError> {
        self.not_asked("sport_settings_body")
    }

    async fn fitness_model_events_body(&self, _dispatch: Dispatch) -> Result<String, NetError> {
        self.not_asked("fitness_model_events_body")
    }

    async fn wellness(
        &self,
        _oldest: &str,
        _newest: &str,
        _dispatch: Dispatch,
    ) -> Result<Vec<(WellnessRecord, String)>, NetError> {
        self.not_asked("wellness")
    }

    async fn census(
        &self,
        _today: &str,
        _dispatch: Dispatch,
    ) -> Result<ActivityHistorySummary, NetError> {
        self.not_asked("census")
    }

    async fn activities(
        &self,
        _oldest: &str,
        _newest: &str,
        _include_stats: bool,
        _limit: Option<u32>,
        _dispatch: Dispatch,
    ) -> Result<Vec<(ActivityRecord, String)>, NetError> {
        self.not_asked("activities")
    }

    async fn search_activities(
        &self,
        _query: &str,
        _limit: u32,
        _dispatch: Dispatch,
    ) -> Result<Option<Vec<RemoteActivitySummary>>, NetError> {
        self.not_asked("search_activities")
    }

    async fn activity_summaries(
        &self,
        _oldest: &str,
        _newest: &str,
        _dispatch: Dispatch,
    ) -> Result<Option<Vec<RemoteActivitySummary>>, NetError> {
        self.not_asked("activity_summaries")
    }

    async fn activity_body(
        &self,
        _upstream: &str,
        _dispatch: Dispatch,
    ) -> Result<String, NetError> {
        self.not_asked("activity_body")
    }

    async fn activity_bodies_in_bulk(
        &self,
        _upstream: &[String],
        _dispatch: Dispatch,
    ) -> Result<Vec<BulkActivityBodies>, NetError> {
        self.not_asked("activity_bodies_in_bulk")
    }

    async fn streams_body(
        &self,
        _upstream: &str,
        _types: &str,
        _dispatch: Dispatch,
    ) -> Result<String, NetError> {
        self.not_asked("streams_body")
    }

    async fn streams(
        &self,
        _upstream: &str,
        _types: &str,
        _dispatch: Dispatch,
    ) -> Result<ParsedStreams, NetError> {
        self.not_asked("streams")
    }

    async fn stream_series(
        &self,
        _upstream: &str,
        _types: &str,
        _dispatch: Dispatch,
    ) -> Result<Vec<StreamDto>, NetError> {
        self.not_asked("stream_series")
    }

    async fn streams_bytes(
        &self,
        _upstream: &str,
        _types: &str,
        _dispatch: Dispatch,
    ) -> Result<Vec<u8>, NetError> {
        self.not_asked("streams_bytes")
    }

    async fn altitude(
        &self,
        _upstream: &str,
        _dispatch: Dispatch,
    ) -> Result<Option<ParsedStreams>, NetError> {
        self.not_asked("altitude")
    }

    async fn time_stream(
        &self,
        _upstream: &str,
        _dispatch: Dispatch,
    ) -> Result<Vec<u32>, NetError> {
        self.not_asked("time_stream")
    }

    async fn original_file(
        &self,
        _upstream: &str,
        _dispatch: Dispatch,
    ) -> Result<Vec<u8>, NetError> {
        self.not_asked("original_file")
    }

    async fn intervals_body(
        &self,
        _upstream: &str,
        _dispatch: Dispatch,
    ) -> Result<String, NetError> {
        self.not_asked("intervals_body")
    }

    async fn calendar(
        &self,
        oldest: &str,
        newest: &str,
        _dispatch: Dispatch,
    ) -> Result<Vec<(String, String, String)>, NetError> {
        let lost = self.ask("calendar")?;
        let listed: Vec<(String, String, String)> = self
            .server
            .lock_recover()
            .calendar
            .events()
            .filter(|event| {
                event
                    .day
                    .as_deref()
                    .is_some_and(|day| oldest <= day && day <= newest)
            })
            .map(|event| (event.id.clone(), start_of(event), body_of(event)))
            .collect();
        answered(lost, listed)
    }

    async fn calendar_event(
        &self,
        event_id: &str,
        _dispatch: Dispatch,
    ) -> Result<Option<String>, NetError> {
        let lost = self.ask("calendar_event")?;
        let found = self
            .server
            .lock_recover()
            .calendar
            .event(event_id)
            .map(body_of);
        answered(lost, found)
    }

    async fn calendar_index(
        &self,
        _oldest: &str,
        _newest: &str,
        _dispatch: Dispatch,
    ) -> Result<Vec<IndexRow>, NetError> {
        self.not_asked("calendar_index")
    }

    async fn power_curves(
        &self,
        _sport: &str,
        _curves: &str,
        _dispatch: Dispatch,
    ) -> Result<String, NetError> {
        self.not_asked("power_curves")
    }

    async fn pace_curves(
        &self,
        _sport: &str,
        _curves: &str,
        _gap: bool,
        _dispatch: Dispatch,
    ) -> Result<String, NetError> {
        self.not_asked("pace_curves")
    }
}

impl SourceWrites for Calendar {
    fn writes(&self) -> WriteSet {
        WriteSet::ALL
    }

    async fn upload_activity(
        &self,
        _file: UploadFile<'_>,
        _dispatch: Dispatch,
    ) -> Result<Option<String>, NetError> {
        self.not_asked("upload_activity")
    }

    async fn replace_activity_file(
        &self,
        _upstream: &str,
        _file_path: &str,
        _filename: &str,
        _keep_intervals: bool,
        _dispatch: Dispatch,
    ) -> Result<Replaced, NetError> {
        self.not_asked("replace_activity_file")
    }

    async fn create_activity(
        &self,
        _entry: &ManualEntry,
        _dispatch: Dispatch,
    ) -> Result<Option<String>, NetError> {
        self.not_asked("create_activity")
    }

    async fn activities_between(
        &self,
        _oldest: &str,
        _newest: &str,
        _dispatch: Dispatch,
    ) -> Result<Vec<ListedUpload>, NetError> {
        self.not_asked("activities_between")
    }

    async fn update_activity_description(
        &self,
        _upstream: &str,
        _description: &str,
        _dispatch: Dispatch,
    ) -> Result<(), NetError> {
        self.not_asked("update_activity_description")
    }

    async fn update_activity_rpe(
        &self,
        _upstream: &str,
        _rpe: u32,
        _dispatch: Dispatch,
    ) -> Result<(), NetError> {
        self.not_asked("update_activity_rpe")
    }

    async fn update_activity_paired(
        &self,
        _upstream: &str,
        _event: i64,
        _dispatch: Dispatch,
    ) -> Result<(), NetError> {
        self.not_asked("update_activity_paired")
    }

    /// Each event is made, or replaced where its external id is already
    /// there, from the body the connector builds.
    async fn calendar_upsert(
        &self,
        batch: &CalendarBatch,
        _dispatch: Dispatch,
    ) -> Result<Vec<(String, String, String)>, NetError> {
        let lost = self.ask("calendar_upsert")?;
        let during = self.server.lock_recover().during_upsert.take();
        if let Some(during) = during {
            during();
        }
        let body = connector::bulk_body(batch);
        let mut server = self.server.lock_recover();
        let keeps = server.keeps;
        let mut made = Vec::new();
        for (send, sent) in batch
            .events()
            .iter()
            .zip(body.as_array().into_iter().flatten())
        {
            let mut fields = fields_of(sent);
            if let Some(keeps) = keeps {
                keeps(&mut fields);
            }
            let held = server
                .calendar
                .events()
                .find(|event| event.external_id.as_deref() == Some(send.external_id.as_str()))
                .map(|event| event.id.clone());
            let id = match held {
                Some(id) => {
                    let reply = server.calendar.patch(&id, send.day.as_deref(), &fields);
                    assert_eq!(reply, Reply::Done, "the calendar replaces {id}");
                    id
                }
                None => {
                    match server
                        .calendar
                        .create(&send.external_id, send.day.as_deref(), &fields)
                    {
                        Reply::Made(id) => id,
                        other => panic!("the calendar refused a send: {other:?}"),
                    }
                }
            };
            let event = server.calendar.event(&id).expect("the event just written");
            made.push((id.clone(), start_of(event), body_of(event)));
        }
        drop(server);
        answered_with(lost, Ok(made))
    }

    async fn calendar_patch(
        &self,
        event_id: &str,
        fields: &std::collections::BTreeMap<String, Value>,
        _dispatch: Dispatch,
    ) -> Result<Option<String>, NetError> {
        let lost = self.ask("calendar_patch")?;
        let mut sent = fields_of(&connector::patch_body(fields));
        let mut server = self.server.lock_recover();
        server.patched.push((event_id.to_owned(), sent.clone()));
        if let Some(keeps) = server.keeps {
            keeps(&mut sent);
        }
        let day = sent
            .get(connector::START)
            .and_then(Value::as_str)
            .and_then(|start| start.get(..10))
            .map(str::to_owned);
        let answer = match server.calendar.patch(event_id, day.as_deref(), &sent) {
            Reply::Done => Ok(server.calendar.event(event_id).map(body_of)),
            Reply::NotFound => Ok(None),
            refused => Err(NetError::Http {
                status: 422,
                body: format!("{refused:?}"),
            }),
        };
        drop(server);
        answered_with(lost, answer)
    }

    async fn calendar_delete(&self, event_id: &str, _dispatch: Dispatch) -> Result<bool, NetError> {
        let lost = self.ask("calendar_delete")?;
        let answer = match self.server.lock_recover().calendar.delete(event_id) {
            Reply::Done => Ok(true),
            Reply::NotFound => Ok(false),
            _ => Err(Lost::Status(403, "locked").error()),
        };
        answered_with(lost, answer)
    }
}

pub(super) fn on<R>(f: impl FnOnce(&mut PersistentEngine) -> R) -> R {
    crate::persistence::with_persistent_engine(f).expect("the library is open")
}

pub(super) fn now() -> i64 {
    crate::clock::Clock::now().now_seconds
}

/// Today and `offset` days on, as the pass reads its day.
pub(super) fn day(offset: i64) -> String {
    (chrono::Local::now().date_naive() + chrono::Duration::days(offset)).to_string()
}

pub(super) fn grant(engine: &PersistentEngine, scopes: &str) {
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?1, ?2, 0)",
            rusqlite::params![GRANT_KEY, json!({ "grantedScopes": scopes }).to_string()],
        )
        .expect("the grant stores");
}

fn granted() -> Option<String> {
    let raw = on(|engine| crate::persistence::settings::setting_from(&engine.db, GRANT_KEY))
        .expect("the grant reads")?;
    serde_json::from_str::<Value>(&raw)
        .ok()?
        .get("grantedScopes")
        .and_then(Value::as_str)
        .map(str::to_owned)
}

fn switch_on(engine: &PersistentEngine) {
    plan_links::set_exchange(
        &engine.db,
        Some(&Exchange {
            account: ACCOUNT.to_owned(),
            leaving: false,
        }),
    )
    .expect("the switch stores");
}

/// A library signed in to the account, calendar writing granted and the
/// exchange on for it.
fn library(file: &str) -> tempfile::TempDir {
    let dir = crate::test_globals::init_global_engine(file);
    on(|engine| {
        engine.sign_in_for_test(ACCOUNT).expect("signed in");
        grant(engine, FULL_GRANT);
        switch_on(engine);
    });
    dir
}

pub(super) fn session(day: &str, words: &str) -> WeekPlanDraft {
    WeekPlanDraft {
        week: day.to_owned(),
        day: Some(day.to_owned()),
        sport: "Ride".to_owned(),
        text: words.to_owned(),
        ..WeekPlanDraft::default()
    }
}

/// Add the entries as the athlete's own change at `at`, and answer their ids.
pub(super) fn plan(drafts: Vec<WeekPlanDraft>, at: i64) -> Vec<String> {
    let commands: Vec<WeekPlanCommand> = drafts
        .into_iter()
        .map(|draft| WeekPlanCommand::Add { draft })
        .collect();
    on(|engine| week_plan::apply_all(&engine.db, commands, at))
        .expect("the plan takes the entries")
        .after
        .iter()
        .map(|line| line.id.clone())
        .collect()
}

fn exchange(source: &Calendar, cause: Cause) -> (Ended, Counts) {
    crate::runtime::block_on(pass(crate::persistence::engine_install(), source, cause))
}

pub(super) fn run(source: &Calendar, cause: Cause) -> Ended {
    exchange(source, cause).0
}

/// One link as stored, whatever the switch says.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Stored {
    pub(super) account: String,
    pub(super) subject: String,
    pub(super) state: String,
    pub(super) remote_id: Option<String>,
    pub(super) reason: Option<String>,
}

pub(super) fn stored_links() -> Vec<Stored> {
    on(|engine| {
        let mut statement = engine.db.prepare(
            "SELECT account_ref, subject, state, remote_id, reason FROM plan_links
             ORDER BY subject",
        )?;
        let links = statement
            .query_map([], |row| {
                Ok(Stored {
                    account: row.get(0)?,
                    subject: row.get(1)?,
                    state: row.get(2)?,
                    remote_id: row.get(3)?,
                    reason: row.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>();
        links
    })
    .expect("the links read")
}

fn stored_bodies() -> i64 {
    on(|engine| {
        engine
            .db
            .query_row("SELECT count(*) FROM calendar_event_bodies", [], |row| {
                row.get(0)
            })
    })
    .expect("the calendar reads")
}

/// Every entry has one event there, its link agreed on that event, and the
/// calendar holds nothing else.
fn assert_one_event_each(source: &Calendar, lines: &[String], case: &str) {
    let events = source.events();
    let links = stored_links();
    for line in lines {
        let external = plan_links::external_id_of(line);
        let held: Vec<&FakeEvent> = events
            .iter()
            .filter(|event| event.external_id.as_deref() == Some(external.as_str()))
            .collect();
        assert_eq!(held.len(), 1, "{case}: {line} has one event");
        let link = links
            .iter()
            .find(|link| &link.subject == line)
            .unwrap_or_else(|| panic!("{case}: {line} has a link"));
        assert_eq!(link.state, "linked", "{case}: {line}");
        assert_eq!(
            link.remote_id.as_deref(),
            Some(held[0].id.as_str()),
            "{case}: {line}"
        );
    }
    assert_eq!(events.len(), lines.len(), "{case}: no other event");
}

#[test]
fn a_pass_killed_between_any_two_steps_leaves_one_event_for_each_entry_once_run_again() {
    let _serial = crate::test_globals::serial_global_state();
    // Where it dies, the request it dies on, and whether that request landed.
    let kills: [(&str, &'static str, usize, bool); 3] = [
        ("after the unconfirmed write", "calendar_upsert", 1, false),
        ("after the upsert", "calendar_upsert", 1, true),
        ("before the read back", "calendar", 2, false),
    ];
    for (point, method, nth, lands) in kills {
        let _library = library("exchange-killed.db");
        let lines = plan(
            vec![
                session(&day(2), "Tempo"),
                session(&day(3), "Endurance"),
                session(&day(5), "Hill repeats"),
            ],
            now(),
        );
        let source = Calendar::new(ACCOUNT);
        source.fault(method, nth, lands, Lost::NoSignal);

        let killed = run(&source, Cause::SendNow);
        assert!(matches!(killed, Ended::Stopped(_)), "{point}: {killed:?}");
        for link in stored_links() {
            assert_eq!(
                link.state, "unconfirmed",
                "{point}: the row is written before its request"
            );
        }

        assert_eq!(run(&source, Cause::SendNow), Ended::Done, "{point}");
        assert_one_event_each(&source, &lines, point);
    }
}

#[test]
fn an_entry_made_offline_and_recorded_is_sent_when_the_signal_comes_back_two_days_on() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-offline.db");
    let made_on = day(-2);
    let change = on(|engine| {
        week_plan::apply(
            &engine.db,
            WeekPlanCommand::AddFor {
                activity_id: "ride-offline".to_owned(),
                draft: session(&made_on, "Long ride"),
            },
            now() - 2 * 86_400,
        )
    })
    .expect("the entry is made with its recording");
    let line = change.after[0].id.clone();
    let source = Calendar::new(ACCOUNT);

    source.set_offline(true);
    let offline = run(&source, Cause::Change);
    assert!(matches!(offline, Ended::Stopped(_)), "{offline:?}");
    assert!(source.events().is_empty());

    source.set_offline(false);
    assert_eq!(run(&source, Cause::Change), Ended::Done);
    let events = source.events();
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0].external_id.as_deref(),
        Some(plan_links::external_id_of(&line).as_str())
    );
    assert_eq!(events[0].day.as_deref(), Some(made_on.as_str()));
}

#[test]
fn nothing_a_bulk_call_answers_is_stored_once_the_account_or_switch_moved() {
    let _serial = crate::test_globals::serial_global_state();
    let moves: [(&str, fn(&mut PersistentEngine)); 2] = [
        (
            "another account signed in",
            |engine: &mut PersistentEngine| {
                engine
                    .sign_in_for_test(OTHER_ACCOUNT)
                    .expect("the other account signs in");
            },
        ),
        ("the switch turned off", |engine: &mut PersistentEngine| {
            plan_links::set_exchange(&engine.db, None).expect("the switch goes off");
        }),
    ];
    for (what, moved) in moves {
        let _library = library("exchange-moved.db");
        plan(
            vec![session(&day(1), "Openers"), session(&day(4), "Sweet spot")],
            now(),
        );
        let source = Calendar::new(ACCOUNT);
        source.during_upsert(move || on(moved));

        assert_eq!(run(&source, Cause::SendNow), Ended::Moved, "{what}");
        assert_eq!(source.events().len(), 2, "{what}: the call landed there");
        assert_eq!(stored_bodies(), 0, "{what}: no answer is stored");
        for link in stored_links() {
            assert_eq!(
                link.account, ACCOUNT,
                "{what}: no link names the new account"
            );
            assert_eq!(link.remote_id, None, "{what}: no event is agreed");
            assert_eq!(link.state, "unconfirmed", "{what}");
        }
        assert_eq!(
            source.asked().last(),
            Some(&"calendar_upsert"),
            "{what}: nothing is asked after the move"
        );
    }
}

#[test]
fn a_restored_library_asks_nothing_until_the_switch_is_on_then_ends_with_five_events_not_ten() {
    let _serial = crate::test_globals::serial_global_state();
    let source = Calendar::new(ACCOUNT);
    let (lines, record) = {
        let _before = library("exchange-before-restore.db");
        let lines = plan(
            (1..=5)
                .map(|offset| session(&day(offset), "Intervals"))
                .collect(),
            now(),
        );
        assert_eq!(run(&source, Cause::SendNow), Ended::Done);
        assert_one_event_each(&source, &lines, "before the backup");
        let record = on(|engine| {
            crate::persistence::record_backup::collect_record_payload(&engine.db)
                .map(|payload| serde_json::to_string(&payload).expect("the record serialises"))
        })
        .expect("the record is written");
        (lines, record)
    };

    let _restored = crate::test_globals::init_global_engine("exchange-restored.db");
    on(|engine| {
        engine.sign_in_for_test(ACCOUNT).expect("signed in");
        grant(engine, FULL_GRANT);
        engine
            .restore_record_json(&record)
            .expect("the record restores");
    });
    let before = source.asked().len();
    for cause in [Cause::Sync, Cause::Change, Cause::SendNow] {
        assert_eq!(run(&source, cause), Ended::NotRun, "{cause:?}");
    }
    assert_eq!(
        source.asked().len(),
        before,
        "no request until the switch is on: {:?}",
        &source.asked()[before..]
    );

    on(|engine| switch_on(engine));
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert_eq!(source.events().len(), lines.len());
    let after = source.asked();
    assert!(
        after[before..].iter().all(|asked| !WRITES.contains(asked)),
        "the restored entries join their events: {:?}",
        &after[before..]
    );
}

#[test]
fn the_second_pass_sends_nothing_though_the_server_rewrote_a_distance() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-settled.db");
    plan(
        vec![WeekPlanDraft {
            sport: "Run".to_owned(),
            planned_metres: Some(21_097.5),
            ..session(&day(4), "Half marathon pace")
        }],
        now(),
    );
    let source = Calendar::new(ACCOUNT);
    source.keeps(whole_metres);

    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    let events = source.events();
    assert_eq!(events.len(), 1);
    assert_eq!(
        events[0].fields.get(connector::DISTANCE),
        Some(&json!(21_098)),
        "the server kept another distance than it was sent"
    );

    let before = source.asked().len();
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    let second = source.asked()[before..].to_vec();
    assert!(
        second.iter().all(|asked| !WRITES.contains(asked)),
        "{second:?}"
    );
    assert_eq!(source.events(), events);
}

#[test]
fn forty_entries_go_in_at_most_four_requests() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-forty.db");
    let lines = plan(
        (0..40)
            .map(|i| session(&day(7 + i / 2), &format!("Session {i}")))
            .collect(),
        now(),
    );
    let source = Calendar::new(ACCOUNT);

    let (ended, counts) = exchange(&source, Cause::SendNow);
    assert_eq!(ended, Ended::Done);
    let asked = source.asked();
    assert!(asked.len() <= 4, "{asked:?}");
    assert_eq!(
        asked
            .iter()
            .filter(|asked| **asked == "calendar_upsert")
            .count(),
        1
    );
    assert!(counts.requests <= 4, "{counts:?}");
    assert_eq!(counts.sent, 40);
    assert_one_event_each(&source, &lines, "forty in one call");
}

fn entries_held() -> i64 {
    on(|engine| {
        engine
            .db
            .query_row("SELECT count(*) FROM week_plan_lines", [], |row| row.get(0))
    })
    .expect("the plan reads")
}

fn switch_stored() -> Option<Exchange> {
    on(|engine| plan_links::exchange(&engine.db)).expect("the switch reads")
}

#[test]
fn removing_what_veloq_added_survives_no_signal_a_kill_and_a_restart_and_ends_off_with_every_entry_kept()
 {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-leaving.db");
    plan(
        (0..40)
            .map(|i| session(&day(7 + i / 2), &format!("Session {i}")))
            .collect(),
        now(),
    );
    let source = Calendar::new(ACCOUNT);
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert_eq!(source.events().len(), 40);

    on(|engine| plan_links::turn_off_and_remove(&engine.db, now())).expect("turns off");
    assert!(switch_stored().is_some_and(|exchange| exchange.leaving));

    source.set_offline(true);
    assert!(matches!(run(&source, Cause::SendNow), Ended::Stopped(_)));
    assert_eq!(source.events().len(), 40, "nothing goes with no signal");
    source.set_offline(false);

    // Killed after 15 deletions, the 16th never landing.
    source.fault("calendar_delete", 16, false, Lost::NoSignal);
    assert!(matches!(run(&source, Cause::SendNow), Ended::Stopped(_)));
    assert_eq!(source.events().len(), 25);
    assert!(switch_stored().is_some_and(|exchange| exchange.leaving));

    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert!(source.events().is_empty());
    assert!(switch_stored().is_none(), "the switch reads off");
    assert_eq!(entries_held(), 40, "every entry stays in Veloq");
}

#[test]
fn turned_on_part_way_through_a_removal_what_is_still_there_joins_again() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-leaving-back.db");
    plan(
        (0..40)
            .map(|i| session(&day(7 + i / 2), &format!("Session {i}")))
            .collect(),
        now(),
    );
    let source = Calendar::new(ACCOUNT);
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    on(|engine| plan_links::turn_off_and_remove(&engine.db, now())).expect("turns off");
    source.fault("calendar_delete", 16, false, Lost::NoSignal);
    assert!(matches!(run(&source, Cause::SendNow), Ended::Stopped(_)));

    on(|engine| {
        plan_links::turn_on(
            &engine.db,
            &plan_links::ExchangeTurnOn {
                lines: Vec::new(),
                pairings: false,
            },
            now(),
        )
    })
    .expect("turns on");
    assert!(switch_stored().is_some_and(|exchange| !exchange.leaving));
    let joined = stored_links()
        .iter()
        .filter(|link| link.state == "unconfirmed" || link.state == "linked")
        .count();
    assert_eq!(joined, 25, "what is still there joins again");
    assert_eq!(stored_links().len(), 25, "what was removed has no link");
}

#[test]
fn a_403_on_a_send_lowers_calendar_writing_to_reading_and_stops() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-forbidden.db");
    plan(
        vec![session(&day(2), "Recovery"), session(&day(3), "VO2")],
        now(),
    );
    let source = Calendar::new(ACCOUNT);
    source.fault("calendar_upsert", 1, false, Lost::Status(403, "Forbidden"));

    assert_eq!(run(&source, Cause::SendNow), Ended::WriteRefused);
    assert_eq!(granted().as_deref(), Some("ACTIVITY:WRITE,CALENDAR:READ"));
    assert_eq!(
        source.asked().last(),
        Some(&"calendar_upsert"),
        "nothing is asked after the refusal"
    );
    assert!(source.events().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_422_on_a_bulk_call_marks_each_of_its_entries_refused_with_the_servers_words() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-unprocessable.db");
    let words = "start_date_local is out of range";
    let lines = plan(
        vec![session(&day(2), "Track"), session(&day(6), "Fartlek")],
        now(),
    );
    let source = Calendar::new(ACCOUNT);
    source.fault("calendar_upsert", 1, false, Lost::Status(422, words));

    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert!(source.events().is_empty());
    let links = stored_links();
    assert_eq!(links.len(), lines.len());
    for link in links {
        assert_eq!(link.state, "refused", "{}", link.subject);
        assert_eq!(link.reason.as_deref(), Some(words), "{}", link.subject);
    }

    let before = source.asked().len();
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert!(
        source.asked()[before..]
            .iter()
            .all(|asked| !WRITES.contains(asked)),
        "a refusal is not tried again until the athlete asks"
    );
}

#[test]
fn each_shipped_release_and_this_build_open_with_the_switch_off_and_write_no_event() {
    let _serial = crate::test_globals::serial_global_state();
    // The account the released fixtures were signed in to.
    let athlete = "i900100";
    let libraries: [(&str, Option<&str>); 3] = [
        (
            "0.4.0",
            Some(include_str!("../../../tests/fixtures/v79_library.sql")),
        ),
        (
            "0.4.1",
            Some(include_str!("../../../tests/fixtures/v81_library.sql")),
        ),
        ("this build", None),
    ];
    for (release, dump) in libraries {
        let dir = tempfile::TempDir::new().expect("a directory");
        let path = dir.path().join("library.db");
        if let Some(dump) = dump {
            let seed = rusqlite::Connection::open(&path).expect("the seed opens");
            seed.execute_batch(dump)
                .expect("the release's library replays");
            // Counted already, so no recount rewrites the library while it opens.
            seed.execute(
                "INSERT OR REPLACE INTO schema_info (key, value) VALUES ('pass_rule_version', '1000')",
                [],
            )
            .expect("the pass rule is stamped");
        }
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_string_lossy().into_owned()
            ),
            "{release} opens"
        );
        on(|engine| {
            engine.sign_in_for_test(athlete).expect("signed in");
            grant(engine, FULL_GRANT);
            assert_eq!(
                plan_links::exchange(&engine.db).expect("the switch reads"),
                None,
                "{release}: the switch is off"
            );
        });
        plan(vec![session(&day(3), "Threshold")], now());
        let source = Calendar::new(athlete);

        for cause in [Cause::Sync, Cause::Change, Cause::SendNow] {
            assert_eq!(run(&source, cause), Ended::NotRun, "{release}: {cause:?}");
        }
        assert!(source.asked().is_empty(), "{release}: {:?}", source.asked());
        assert!(stored_links().is_empty(), "{release}: nothing is owed");
    }
}

// An event someone else made, changed in Veloq and sent to the coach's
// calendar by id.

const EVENT_WORDS: &str = "Warm up easy.\nMain set steady.\nCool down.";

/// An event the coach made on `offset` days from today, held there and read
/// into the library as a sync would, with the fields a patch must leave alone.
fn received(source: &Calendar, offset: i64, extra: &[(&str, Value)]) -> String {
    let when = day(offset);
    let mut fields = Fields::new();
    fields.insert(connector::START.into(), json!(format!("{when}T09:00:00")));
    fields.insert(connector::END.into(), json!(format!("{when}T10:00:00")));
    fields.insert(connector::NAME.into(), json!("Hill repeats"));
    fields.insert(connector::TYPE.into(), json!("Ride"));
    fields.insert(connector::CATEGORY.into(), json!("WORKOUT"));
    fields.insert(connector::DESCRIPTION.into(), json!(EVENT_WORDS));
    fields.insert("tags".into(), json!(["build", "coach"]));
    fields.insert("color".into(), json!("red"));
    fields.insert(
        "attachments".into(),
        json!([{ "id": 7, "name": "map.pdf" }]),
    );
    fields.insert("coach_unknown_field".into(), json!({ "kept": [1, 2, 3] }));
    for (key, value) in extra {
        fields.insert((*key).to_owned(), value.clone());
    }
    let id = source.made_there(&when, fields);
    store_held(source, &id);
    id
}

/// Read the event as the calendar holds it into the library.
fn store_held(source: &Calendar, id: &str) {
    let event = source
        .events()
        .into_iter()
        .find(|event| event.id == id)
        .expect("the event is there");
    let date = chrono::NaiveDateTime::parse_from_str(&start_of(&event), "%Y-%m-%dT%H:%M:%S")
        .expect("the start reads")
        .and_utc()
        .timestamp();
    let row = (id.to_owned(), date, body_of(&event));
    on(|engine| crate::persistence::calendar_store::store_read_back(&engine.db, ACCOUNT, &[row]))
        .expect("the event is stored");
}

/// The athlete changes a received event in Veloq only.
fn change_event(id: &str, change: StandInChange) {
    on(|engine| {
        week_plan::apply_all(
            &engine.db,
            vec![WeekPlanCommand::StandIn {
                event_id: id.to_owned(),
                change,
                restore: Vec::new(),
            }],
            now(),
        )
    })
    .expect("the change is taken");
}

fn rename(id: &str, name: &str) {
    change_event(
        id,
        StandInChange {
            name: Some(name.to_owned()),
            ..StandInChange::default()
        },
    );
}

fn answer(id: &str, answer: EntryExchangeAnswer) {
    on(|engine| plan_links::answer_event(&engine.db, id, answer, now()))
        .expect("the answer is taken");
}

fn event_line(id: &str) -> EntryExchange {
    on(|engine| plan_links::event_states(&engine.db, ACCOUNT, &[id]))
        .expect("the states read")
        .remove(id)
        .expect("the event has a line")
}

fn held_fields(source: &Calendar, id: &str) -> Fields {
    source
        .events()
        .into_iter()
        .find(|event| event.id == id)
        .expect("the event is there")
        .fields
}

fn sent_keys(source: &Calendar) -> Vec<BTreeSet<String>> {
    source
        .patched()
        .iter()
        .map(|(_, fields)| fields.keys().cloned().collect())
        .collect()
}

fn keys(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

fn writes_asked(source: &Calendar) -> usize {
    source
        .asked()
        .iter()
        .filter(|asked| WRITES.contains(asked))
        .count()
}

/// The body the library holds for an event, as fields.
fn stored_event(id: &str) -> Fields {
    let raw: String = on(|engine| {
        engine.db.query_row(
            "SELECT raw FROM calendar_event_bodies WHERE event_id = ?1",
            [id],
            |row| row.get(0),
        )
    })
    .expect("the event is stored");
    serde_json::from_str::<Fields>(&raw).expect("the body reads")
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn moving_a_received_event_sends_its_start_and_end_alone_and_all_else_reads_back_equal() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-event-move.db");
    let source = Calendar::new(ACCOUNT);
    let id = received(&source, 1, &[]);
    let mut left = held_fields(&source, &id);
    left.remove(connector::START);
    left.remove(connector::END);

    change_event(
        &id,
        StandInChange {
            day: Some(day(3)),
            ..StandInChange::default()
        },
    );
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);

    assert_eq!(
        sent_keys(&source),
        vec![keys(&[connector::START, connector::END])]
    );
    let mut there = held_fields(&source, &id);
    assert_eq!(
        there.get(connector::START),
        Some(&json!(format!("{}T09:00:00", day(3))))
    );
    there.remove(connector::START);
    there.remove(connector::END);
    assert_eq!(
        there, left,
        "tags, colour, attachments and the unknown field"
    );
    let mut stored = stored_event(&id);
    stored.remove(connector::START);
    stored.remove(connector::END);
    stored.remove("id");
    assert_eq!(stored, left, "the read back is the event as it stands");
    assert!(stored_links().is_empty(), "what went has no link left");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn renaming_a_received_event_with_long_words_and_a_nested_repeat_sends_the_name_alone() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-event-long-words.db");
    let source = Calendar::new(ACCOUNT);
    let mut words = String::from("Main set\n3x\n- 10m 60%\n- 2x\n  - 1m 100%\n  - 1m 50%\n");
    while words.chars().count() < 5_000 {
        words.push_str("Keep the cadence smooth and the shoulders loose.\n");
    }
    let id = received(
        &source,
        2,
        &[(connector::DESCRIPTION, json!(words.clone()))],
    );

    rename(&id, "Threshold blocks");
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);

    assert_eq!(sent_keys(&source), vec![keys(&[connector::NAME])]);
    let there = held_fields(&source, &id);
    assert_eq!(there.get(connector::NAME), Some(&json!("Threshold blocks")));
    assert_eq!(there.get(connector::DESCRIPTION), Some(&json!(words)));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_name_changed_there_since_is_not_written_over_until_keep_mine() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-event-both.db");
    let source = Calendar::new(ACCOUNT);
    let id = received(&source, 2, &[]);

    rename(&id, "Mine");
    source.edit_there(&id, connector::NAME, json!("Theirs"));
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);

    assert!(
        source.patched().is_empty(),
        "nothing is written over theirs"
    );
    assert_eq!(
        held_fields(&source, &id).get(connector::NAME),
        Some(&json!("Theirs"))
    );
    let line = event_line(&id);
    assert_eq!(line.state, EntryExchangeState::ChangedOnBoth);
    assert_eq!(line.theirs.as_deref(), Some("Theirs"));

    answer(&id, EntryExchangeAnswer::KeepMine);
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert_eq!(sent_keys(&source), vec![keys(&[connector::NAME])]);
    assert_eq!(
        held_fields(&source, &id).get(connector::NAME),
        Some(&json!("Mine"))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_locked_event_is_never_asked_and_a_403_keeps_the_change_with_the_reason_and_no_later_pass_sends()
 {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-event-locks.db");
    let source = Calendar::new(ACCOUNT);
    let coach_locked = received(&source, 1, &[("athlete_cannot_edit", json!(true))]);
    let steps_locked = received(&source, 2, &[("structure_read_only", json!(true))]);
    for id in [&coach_locked, &steps_locked] {
        rename(id, "Mine");
    }
    assert!(stored_links().is_empty(), "a lock owes nothing");
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert_eq!(writes_asked(&source), 0, "no request for a locked event");
    for id in [&coach_locked, &steps_locked] {
        assert_eq!(event_line(id).state, EntryExchangeState::Locked, "{id}");
    }

    let open = received(&source, 3, &[]);
    rename(&open, "Mine");
    source.fault(
        "calendar_patch",
        1,
        false,
        Lost::Status(403, "Event is locked by the coach"),
    );
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    let line = event_line(&open);
    assert_eq!(line.state, EntryExchangeState::Refused);
    assert_eq!(line.reason.as_deref(), Some("Event is locked by the coach"));
    let stand_in = on(|engine| crate::persistence::plan_stand_ins::read(&engine.db, &open))
        .expect("the change reads")
        .expect("the change is kept in Veloq");
    assert_eq!(stand_in.fields, vec![StandInField::Name]);

    let before = writes_asked(&source);
    for cause in [Cause::Sync, Cause::Change, Cause::SendNow] {
        assert_eq!(run(&source, cause), Ended::Done, "{cause:?}");
    }
    assert_eq!(
        writes_asked(&source),
        before,
        "a refusal waits for the athlete"
    );
}

#[test]
fn a_library_restored_from_an_old_backup_writes_no_coach_event_until_send_this_change() {
    let _serial = crate::test_globals::serial_global_state();
    let source = Calendar::new(ACCOUNT);
    let (id, record) = {
        let _before = library("exchange-event-before-restore.db");
        on(|engine| {
            plan_links::set_exchange(&engine.db, None).expect("the switch goes off");
        });
        let id = received(&source, 2, &[]);
        rename(&id, "Mine");
        assert!(stored_links().is_empty(), "off, so nothing was owed");
        let record = on(|engine| {
            crate::persistence::record_backup::collect_record_payload(&engine.db)
                .map(|payload| serde_json::to_string(&payload).expect("the record serialises"))
        })
        .expect("the record is written");
        (id, record)
    };

    let _restored = crate::test_globals::init_global_engine("exchange-event-restored.db");
    on(|engine| {
        engine.sign_in_for_test(ACCOUNT).expect("signed in");
        grant(engine, FULL_GRANT);
        engine
            .restore_record_json(&record)
            .expect("the record restores");
        switch_on(engine);
    });
    for cause in [Cause::Sync, Cause::Change, Cause::SendNow] {
        assert_eq!(run(&source, cause), Ended::Done, "{cause:?}");
    }
    assert_eq!(writes_asked(&source), 0, "the change waits to be asked");
    assert_eq!(event_line(&id).state, EntryExchangeState::ChangedHere);

    answer(&id, EntryExchangeAnswer::SendChange);
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert_eq!(sent_keys(&source), vec![keys(&[connector::NAME])]);
    assert_eq!(
        held_fields(&source, &id).get(connector::NAME),
        Some(&json!("Mine"))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rename_goes_and_words_edited_on_words_changed_there_stay_in_veloq_after_the_read_back() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-event-words-stay.db");
    let source = Calendar::new(ACCOUNT);
    let id = received(&source, 2, &[]);

    change_event(
        &id,
        StandInChange {
            name: Some("Mine".to_owned()),
            words: Some("Warm up easy.\nMain set hard.\nCool down.".to_owned()),
            ..StandInChange::default()
        },
    );
    source.edit_there(&id, connector::DESCRIPTION, json!("The coach rewrote it"));
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);

    assert_eq!(sent_keys(&source), vec![keys(&[connector::NAME])]);
    let there = held_fields(&source, &id);
    assert_eq!(there.get(connector::NAME), Some(&json!("Mine")));
    assert_eq!(
        there.get(connector::DESCRIPTION),
        Some(&json!("The coach rewrote it"))
    );
    let stand_in = on(|engine| crate::persistence::plan_stand_ins::read(&engine.db, &id))
        .expect("the change reads")
        .expect("the words stay in Veloq");
    assert_eq!(stand_in.fields, vec![StandInField::Words]);
    assert_eq!(event_line(&id).state, EntryExchangeState::WordsStay);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_change_made_while_the_exchange_was_off_gets_no_link_when_edited_again_and_waits_to_be_sent() {
    let _serial = crate::test_globals::serial_global_state();
    let _library = library("exchange-event-made-off.db");
    let source = Calendar::new(ACCOUNT);
    let id = received(&source, 2, &[]);

    on(|engine| plan_links::set_exchange(&engine.db, None).expect("the switch goes off"));
    rename(&id, "First");
    on(|engine| switch_on(engine));
    rename(&id, "Second");
    assert!(stored_links().is_empty(), "an earlier change is not owed");
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert_eq!(writes_asked(&source), 0);
    assert_eq!(event_line(&id).state, EntryExchangeState::ChangedHere);

    answer(&id, EntryExchangeAnswer::SendChange);
    assert_eq!(run(&source, Cause::SendNow), Ended::Done);
    assert_eq!(sent_keys(&source), vec![keys(&[connector::NAME])]);
    assert_eq!(
        held_fields(&source, &id).get(connector::NAME),
        Some(&json!("Second"))
    );
}
