//! The athlete's source of training data, as the engine asks it.
//!
//! [`Source`] holds the reads: one method per request the sync, the on-demand
//! fetches, the backfills, the track fetch and the credential check make.
//! [`SourceWrites`] holds what an upload asks: sending a file, creating an
//! entry with no file, listing a window to find what an earlier upload
//! created, and setting an effort. The read methods have the parameters and
//! answer the intervals.icu endpoint has, and a source that is not
//! intervals.icu maps its answers into those shapes as they arrive. The write
//! methods take and answer the engine's own types ([`UploadFile`],
//! [`ManualEntry`], [`ListedUpload`], [`Replaced`]), a target maps them onto
//! its own requests, and [`WriteSet`] says which of the writes it takes. The
//! lane or dispatch a caller passes goes through unchanged. The live implementation is the intervals.icu session, named in
//! `net/live.rs`; a test drives the sync and the writes over a fake that
//! records what it was asked.

use crate::net::endpoints::BulkActivityBodies;
use crate::net::exchange::DAY_LIMIT;
use crate::net::governor::Dispatch;
use crate::net::intervals::wire::{
    ActivityRecord, AthleteRecord, RemoteActivitySummary, WellnessRecord,
};
use crate::net::transport::{NetError, Transport};
use crate::net::types::{ActivityHistorySummary, ParsedStreams, StreamDto};
use crate::persistence::calendar_store::IndexRow;
use chrono::{DateTime, Utc};
use std::collections::{BTreeMap, BTreeSet};
use std::future::Future;

pub trait Source: Send + Sync {
    /// The athlete every request is asked on behalf of.
    fn account(&self) -> &str;

    /// The transport the requests go out on, drawing on the process governor.
    fn transport(&self) -> &Transport;

    /// The generation of the held credential this source's token was taken
    /// from, or `None` for a source not bound to one.
    ///
    /// A refusal on a token that is no longer the held one says nothing about
    /// the credential held now.
    fn credential_generation(&self) -> Option<u64> {
        None
    }

    /// The sync run this source was claimed for, or `None` when it serves no
    /// run. A run that has been replaced ends without touching its successor.
    fn run_token(&self) -> Option<u64> {
        None
    }

    /// Whether the source refuses the credential when asked again.
    ///
    /// One 401 is not evidence, so the caller asks this before it signs the
    /// athlete out. True only when the second answer is a refusal too.
    fn confirm_rejected(&self) -> impl Future<Output = bool> + Send;

    /// Until when a refusal from the source holds every request at `now`.
    fn cooldown_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>>;

    /// When the work `e` refused may be asked for again, or `None` when `e`
    /// is not a refusal.
    fn refusal_lifts_at(&self, e: &NetError, now: DateTime<Utc>) -> Option<DateTime<Utc>>;

    /// The athlete the credential belongs to, whatever `account` names.
    fn current_athlete(
        &self,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<AthleteRecord, NetError>> + Send;

    fn athlete_body(
        &self,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<String, NetError>> + Send;

    fn sport_settings_body(
        &self,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<String, NetError>> + Send;

    fn fitness_model_events_body(
        &self,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<String, NetError>> + Send;

    fn wellness(
        &self,
        oldest: &str,
        newest: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<(WellnessRecord, String)>, NetError>> + Send;

    /// Every activity the athlete has, through `today`, in the census form.
    fn census(
        &self,
        today: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<ActivityHistorySummary, NetError>> + Send;

    fn activities(
        &self,
        oldest: &str,
        newest: &str,
        include_stats: bool,
        limit: Option<u32>,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<(ActivityRecord, String)>, NetError>> + Send;

    /// Whether the source answers the account search, that is whether
    /// [`Source::search_activities`] and [`Source::activity_summaries`] give
    /// rows rather than `None`. The feed offers the search only when this holds,
    /// so a source without one is never offered what it cannot answer.
    fn searches(&self) -> bool {
        false
    }

    /// The activities whose name holds `query`, newest first and at most
    /// `limit`, for a search of what the device does not hold. `None` when the
    /// source has no search, which hides the offer.
    fn search_activities(
        &self,
        query: &str,
        limit: u32,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Option<Vec<RemoteActivitySummary>>, NetError>> + Send {
        let _ = (query, limit, dispatch);
        async { Ok(None) }
    }

    /// The activities between two local dates, inclusive, as a row of the
    /// remote search draws them. `None` when the source has no such listing.
    fn activity_summaries(
        &self,
        oldest: &str,
        newest: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Option<Vec<RemoteActivitySummary>>, NetError>> + Send {
        let _ = (oldest, newest, dispatch);
        async { Ok(None) }
    }

    fn activity_body(
        &self,
        upstream: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<String, NetError>> + Send;

    /// The detail and interval bodies of up to
    /// [`crate::net::endpoints::BULK_ACTIVITIES_MAX`] activities at once.
    fn activity_bodies_in_bulk(
        &self,
        upstream: &[String],
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<BulkActivityBodies>, NetError>> + Send;

    fn streams_body(
        &self,
        upstream: &str,
        types: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<String, NetError>> + Send;

    fn streams(
        &self,
        upstream: &str,
        types: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<ParsedStreams, NetError>> + Send;

    /// The listed series as the server sent them, typed and in its own index
    /// space, with nothing reduced.
    fn stream_series(
        &self,
        upstream: &str,
        types: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<StreamDto>, NetError>> + Send;

    /// The streams response as its raw bytes, for a caller that decodes and
    /// measures it itself.
    fn streams_bytes(
        &self,
        upstream: &str,
        types: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<u8>, NetError>> + Send;

    /// The elevation series alone, `None` when the activity carries none.
    fn altitude(
        &self,
        upstream: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Option<ParsedStreams>, NetError>> + Send;

    /// Cumulative seconds at each track point, empty when there is no clock.
    fn time_stream(
        &self,
        upstream: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<u32>, NetError>> + Send;

    /// The file the activity was recorded as.
    fn original_file(
        &self,
        upstream: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<u8>, NetError>> + Send;

    fn intervals_body(
        &self,
        upstream: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<String, NetError>> + Send;

    /// `(id, start_date_local, body)` for each calendar event in the window.
    fn calendar(
        &self,
        oldest: &str,
        newest: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<(String, String, String)>, NetError>> + Send;

    /// One calendar event's body by id, `None` when the source answers not
    /// found.
    fn calendar_event(
        &self,
        event_id: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Option<String>, NetError>> + Send;

    /// The index of the calendar events in the window: id, `updated`, start
    /// day and paired activity, with no body.
    fn calendar_index(
        &self,
        oldest: &str,
        newest: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<IndexRow>, NetError>> + Send;

    fn power_curves(
        &self,
        sport: &str,
        curves: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<String, NetError>> + Send;

    fn pace_curves(
        &self,
        sport: &str,
        curves: &str,
        gap: bool,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<String, NetError>> + Send;
}

/// The writes a target takes. A write a target does not take is never asked
/// of it: the upload sequence reads this before it sends, owes or sweeps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WriteSet {
    /// A recorded file sent as a new activity.
    pub file: bool,
    /// An activity created with no file behind it.
    pub manual_entry: bool,
    /// The effort the athlete gave a ride, set after the upload.
    pub effort: bool,
    /// The planned workout a ride pairs with, set after a manual entry is
    /// created, since the create takes no pairing.
    pub pairing: bool,
    /// An activity's file replaced in place.
    pub replace_file: bool,
    /// A landed upload read back, which is what confirms it and lets its
    /// recording go.
    pub read_back: bool,
    /// A window of activities listed, which is how an upload that may have
    /// landed is looked for.
    pub listing: bool,
    /// An activity's description read and rewritten.
    pub description: bool,
    /// A plan's events made, changed and deleted on the calendar, one by id
    /// or several in one call.
    pub calendar: bool,
}

impl WriteSet {
    /// Every write.
    pub const ALL: Self = Self {
        file: true,
        manual_entry: true,
        effort: true,
        pairing: true,
        replace_file: true,
        read_back: true,
        listing: true,
        description: true,
        calendar: true,
    };
}

/// One event a calendar write sends: the external id it goes under, the
/// first day it is on, and its fields as the connector mapped them.
#[derive(Debug, Clone, PartialEq)]
pub struct CalendarSend {
    pub external_id: String,
    /// `None` for an event on no day.
    /// Unit: iso_date.
    pub day: Option<String>,
    pub fields: BTreeMap<String, serde_json::Value>,
}

/// Why a calendar batch was refused before any request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CalendarRefusal {
    /// The day would hold more events than one call takes.
    DayFull(String),
    /// Two events carry this external id.
    ExternalIdTwice(String),
}

/// Events sent in one call, held to what the server takes in one: no day past
/// the day limit and no external id twice. One such day or id refuses the
/// whole call there, so a batch that breaks either is never built and no
/// request is made.
#[derive(Debug, Clone, PartialEq)]
pub struct CalendarBatch {
    events: Vec<CalendarSend>,
}

impl CalendarBatch {
    /// The batch, `held` naming how many events each day already holds there.
    pub fn new(
        events: Vec<CalendarSend>,
        held: &BTreeMap<String, usize>,
    ) -> Result<Self, CalendarRefusal> {
        let mut per_day = held.clone();
        let mut externals = BTreeSet::new();
        for send in &events {
            if !externals.insert(send.external_id.as_str()) {
                return Err(CalendarRefusal::ExternalIdTwice(send.external_id.clone()));
            }
            if let Some(day) = &send.day {
                let count = per_day.entry(day.clone()).or_default();
                *count += 1;
                if *count > DAY_LIMIT {
                    return Err(CalendarRefusal::DayFull(day.clone()));
                }
            }
        }
        Ok(Self { events })
    }

    pub fn events(&self) -> &[CalendarSend] {
        &self.events
    }
}

/// A recorded file sent as a new activity.
#[derive(Debug, Clone, Copy)]
pub struct UploadFile<'a> {
    /// Where the file sits on the device; it is streamed from there.
    pub path: &'a str,
    /// The name the file is sent under.
    pub filename: &'a str,
    /// The ride's own reference, which a later look for the upload matches on.
    pub external_ref: &'a str,
    /// The activity's name, left to the file when unset.
    pub name: Option<&'a str>,
    pub description: Option<&'a str>,
    /// The planned event the ride pairs with.
    pub paired_event_id: Option<i64>,
    /// The device the file was recorded on, when it names one.
    pub device_name: Option<&'a str>,
}

/// An activity entered by hand: the `manual_entries` row, with the reference
/// the ride is sent under.
#[derive(Debug, Clone, PartialEq)]
pub struct ManualEntry {
    pub sport: String,
    pub name: String,
    /// The wall clock the athlete read at the start, `YYYY-MM-DDTHH:MM:SS`.
    pub start_local: String,
    pub elapsed_s: i64,
    pub moving_s: Option<i64>,
    pub distance_m: Option<f64>,
    pub elevation_gain_m: Option<f64>,
    pub avg_heartrate_bpm: Option<f64>,
    pub description: Option<String>,
    pub trainer: bool,
    pub commute: bool,
    pub external_ref: String,
}

impl ManualEntry {
    /// The entry for a stored row, sent under the recording's own reference.
    /// The start is the wall clock the athlete read, the instant shifted by the
    /// offset the device had when it was saved.
    pub(crate) fn from_stored(
        entry: &crate::persistence::manual_entries::StoredEntry,
        external_ref: &str,
    ) -> Self {
        let start_local = chrono::DateTime::from_timestamp_millis(
            entry
                .start_time
                .saturating_add(entry.utc_offset_s.unwrap_or(0).saturating_mul(1000)),
        )
        .unwrap_or_default()
        .format("%Y-%m-%dT%H:%M:%S")
        .to_string();
        Self {
            sport: entry.sport.clone(),
            name: entry.name.clone(),
            start_local,
            elapsed_s: entry.elapsed_s,
            moving_s: entry.moving_s,
            distance_m: entry.distance_m,
            elevation_gain_m: entry.elevation_gain_m,
            avg_heartrate_bpm: entry.avg_heartrate_bpm,
            description: entry.description.clone(),
            trainer: entry.trainer,
            commute: entry.commute,
            external_ref: external_ref.to_string(),
        }
    }
}

/// One activity as the upload's duplicate check lists it: what it matches a
/// recording on.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ListedUpload {
    /// The target's own reference to the activity, opaque to the engine.
    pub upstream_ref: String,
    /// The reference the upload carried, as the target kept it.
    pub external_ref: Option<String>,
    pub start_local: Option<String>,
    pub sport: Option<String>,
}

/// What a file replacement answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Replaced {
    /// The file was replaced and the activity reprocessed, under this reference.
    Under(String),
    /// The file was the one already held: nothing changed.
    Unchanged,
}

/// What an upload asks of the source, beside the reads.
pub trait SourceWrites: Source {
    /// Which of the writes this target takes.
    fn writes(&self) -> WriteSet;

    /// Send a recorded file as a new activity, answering the reference it was given.
    fn upload_activity(
        &self,
        file: UploadFile<'_>,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Option<String>, NetError>> + Send;

    /// Create an activity with no file behind it, answering the reference it was given.
    fn create_activity(
        &self,
        entry: &ManualEntry,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Option<String>, NetError>> + Send;

    /// The activities between two local dates, as the upload's duplicate check
    /// reads them.
    fn activities_between(
        &self,
        oldest: &str,
        newest: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<ListedUpload>, NetError>> + Send;

    /// Replace an activity's file in place, keeping the athlete's custom
    /// fields and, when asked, the intervals they edited.
    fn replace_activity_file(
        &self,
        upstream: &str,
        file_path: &str,
        filename: &str,
        keep_intervals: bool,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Replaced, NetError>> + Send;

    /// Set an activity's description.
    fn update_activity_description(
        &self,
        upstream: &str,
        description: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<(), NetError>> + Send;

    /// Set the effort the athlete gave an activity.
    fn update_activity_rpe(
        &self,
        upstream: &str,
        rpe: u32,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<(), NetError>> + Send;

    /// Pair an activity with the planned workout `event`.
    fn update_activity_paired(
        &self,
        upstream: &str,
        event: i64,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<(), NetError>> + Send;

    /// Send a batch of events in one call, each made, or replaced where its
    /// external id is already there. Answers `(id, start_date_local, body)`
    /// for each event the call answered.
    fn calendar_upsert(
        &self,
        batch: &CalendarBatch,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Vec<(String, String, String)>, NetError>> + Send;

    /// Change only the fields given on one event, by its id. Answers the
    /// event's body as it now stands, `None` when the calendar no longer holds
    /// it.
    fn calendar_patch(
        &self,
        event_id: &str,
        fields: &BTreeMap<String, serde_json::Value>,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<Option<String>, NetError>> + Send;

    /// Delete one event by its id, never a range and never the events made
    /// with it. `false` when it was already gone.
    fn calendar_delete(
        &self,
        event_id: &str,
        dispatch: Dispatch,
    ) -> impl Future<Output = Result<bool, NetError>> + Send;
}
