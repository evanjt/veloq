//! A Garmin original becomes a stored activity.
//!
//! The row is keyed by the Garmin id (`origin::garmin_source_key`) and made
//! from the original FIT alone: Garmin's list entry only fills what the file
//! does not say. The FIT decoder maps the file into intervals.icu's stream
//! vocabulary, and the streams then go through the readers every other track
//! goes through, so a Garmin ride and a synced one are stored by one rule.
//!
//! A file that does not decode, or a row that does not store, stores nothing
//! and is recorded against the key. The key is not stored, so the next pull
//! owes it again.

use super::wire::ListedActivity;
use crate::fit::{ActivityStreams, FitActivity, FitParseError, parse_fit_activity};
use crate::net::types::StreamDto;
use crate::persistence::activities::FileSeries;
use crate::persistence::file_track_checks::{FileTrackCheck, server_records_of};
use crate::persistence::origin::{FILE_KEY_PREFIX, garmin_source_key};
use crate::persistence::ride_door::{self, Arrival, Placed};
use crate::persistence::ride_identity::{self, RideIdentity};
use crate::persistence::ride_sources;
use crate::persistence::ride_supply::{self, Supply};
use crate::persistence::ride_zone::{self, RideZone};
use crate::persistence::{Origin, PersistentEngine, SourceKind};
use crate::{FfiActivityBody, GpsPoint};

/// What storing an original did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ingested {
    /// A new row. `tracked` is whether it has a track for section detection.
    Stored { tracked: bool },
    /// The key was already stored, and nothing was written.
    AlreadyStored,
    /// The ride is one the library already holds under another key. No row
    /// was stored; the file is kept as that row's original when it is the
    /// fuller one.
    Linked { to: String },
}

#[derive(Debug)]
pub enum IngestError {
    /// The file did not decode, or holds no start time.
    Fit(FitParseError),
    /// The file decoded no further than its bytes: its streams do not decode,
    /// or its list entry has no start time. Asking again gives the same answer.
    Undecodable(String),
    /// The engine would not store the row, which a full or failing disk does
    /// for any row alike.
    Storage(String),
    /// The engine this was started on has closed.
    EngineClosed,
}

impl std::fmt::Display for IngestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            IngestError::Fit(e) => write!(f, "the original did not decode: {e}"),
            IngestError::Undecodable(e) => write!(f, "the original did not decode: {e}"),
            IngestError::Storage(e) => write!(f, "the activity did not store: {e}"),
            IngestError::EngineClosed => write!(f, "the engine closed"),
        }
    }
}

impl std::error::Error for IngestError {}

/// Everything one original stores, built before the engine is touched.
#[derive(Debug)]
pub struct Prepared {
    pub key: String,
    pub body: FfiActivityBody,
    /// The name and description the list entry gave the ride, before the
    /// sport stands in for a missing name.
    pub listed_name: Option<String>,
    pub listed_description: Option<String>,
    /// The track, empty for an activity with no usable fix.
    pub coords: Vec<GpsPoint>,
    pub streams: Vec<StreamDto>,
    pub clock: Vec<u32>,
    /// The sport the row is stored under and the start as the wall clock
    /// stamped as UTC, the space activity dates are stored in, that the file's
    /// thresholds are dated by.
    pub sport: String,
    pub start_wall: i64,
    /// The start in Unix seconds, as the file records it.
    pub start_unix: i64,
    /// The thresholds and profile the file carries, if any.
    pub thresholds: Option<crate::fit::FitThresholds>,
    /// The interval body the file's laps make, none for a file with fewer
    /// than two laps.
    pub laps: Option<String>,
    /// What the library compares this ride to its rows by.
    pub identity: RideIdentity,
    /// How many samples the file's clock holds: the length of the index an
    /// interval of a stored body addresses, a lap's `end_index` being one of
    /// its positions. Zero for a file with no clock.
    pub samples: usize,
    /// What the original's bytes are, as the originals table names it.
    pub format: &'static str,
    /// The Veloq session a watch's data field named in a strength file, with
    /// the file's active sets. Such a file belongs to that session's ride.
    pub watch_lift: Option<crate::fit::FitWatchLift>,
}

/// The body field holding the type key Garmin's list last gave the ride, so a
/// later listing that names another one is a retype on Garmin, and one that
/// names the same leaves the sport the file gave.
pub(crate) const LISTED_TYPE: &str = "garmin_type_key";

/// The wall clock minus UTC in seconds from a list entry's two start times.
fn listed_offset(listed: &ListedActivity) -> Option<i64> {
    let parse = |text: &str| {
        chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M:%S")
            .ok()
            .map(|t| t.and_utc().timestamp())
    };
    Some(parse(listed.start_time_local.as_deref()?)? - parse(listed.start_time_gmt.as_deref()?)?)
}

/// The fields of a stored body [`body_of`] measures from a file or its
/// source's list entry, which a join takes from the source that supplies the
/// ride's body.
pub(crate) const MEASURED_FIELDS: [&str; 15] = [
    "moving_time",
    "elapsed_time",
    "distance",
    "total_elevation_gain",
    "average_speed",
    "max_speed",
    "average_heartrate",
    "max_heartrate",
    "icu_average_watts",
    "device_max_power",
    "average_cadence",
    "calories",
    "average_temp",
    "device_name",
    "stream_types",
];

/// The measured figures a body intervals.icu serves may lack, because the
/// recording that was uploaded had no sensor for them, and which a file
/// joined to the ride fills. A body served again keeps them
/// ([`carry_file_figures`]).
pub(crate) const CARRIED_FIGURES: [&str; 7] = [
    "average_heartrate",
    "max_heartrate",
    "calories",
    "icu_average_watts",
    "device_max_power",
    "average_cadence",
    "average_temp",
];

/// The body key listing the figures of [`CARRIED_FIGURES`] a file gave the
/// stored body. A sync keeps a figure only while it is listed, so one the
/// server withdrew, with no file behind it, goes.
pub(crate) const FILE_FIGURES_KEY: &str = "veloq_file_figures";

/// List `fields` that are in [`CARRIED_FIGURES`] as given by a file, in `raw`.
/// With `reset` the list starts again, for a body whose figures were cleared.
pub(crate) fn note_file_figures(
    raw: &mut serde_json::Map<String, serde_json::Value>,
    fields: &[&str],
    reset: bool,
) {
    let mut listed: Vec<String> = if reset {
        Vec::new()
    } else {
        file_figures_of(raw)
    };
    for field in fields {
        if CARRIED_FIGURES.contains(field) && !listed.iter().any(|f| f == field) {
            listed.push((*field).to_string());
        }
    }
    listed.retain(|f| raw.get(f).is_some_and(|v| !v.is_null()));
    if listed.is_empty() {
        raw.remove(FILE_FIGURES_KEY);
    } else {
        raw.insert(FILE_FIGURES_KEY.to_string(), listed.into());
    }
}

fn file_figures_of(raw: &serde_json::Map<String, serde_json::Value>) -> Vec<String> {
    raw.get(FILE_FIGURES_KEY)
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// `incoming`, a body intervals.icu served, with each figure of
/// [`CARRIED_FIGURES`] it lacks taken from `stored`, the body the row held,
/// when a file is recorded as where the figure came from
/// ([`FILE_FIGURES_KEY`]). A figure the served body carries is never replaced,
/// and one the file did not give is not kept. A body that does not parse as an
/// object is returned as it came.
pub(crate) fn carry_file_figures(stored: &str, incoming: &str) -> String {
    carry_file_figures_from(stored, incoming, false)
}

/// [`carry_file_figures`], where `file_stamped` says the ride's body is
/// recorded as a file's. A stored body with no [`FILE_FIGURES_KEY`] at all was
/// written before the marker existed, so with `file_stamped` every figure it
/// holds is kept as the file's rather than dropped: no source's data is lost.
pub(crate) fn carry_file_figures_from(stored: &str, incoming: &str, file_stamped: bool) -> String {
    let (Ok(serde_json::Value::Object(held)), Ok(serde_json::Value::Object(mut offered))) = (
        serde_json::from_str::<serde_json::Value>(stored),
        serde_json::from_str::<serde_json::Value>(incoming),
    ) else {
        return incoming.to_string();
    };
    let from_file = if file_stamped && !held.contains_key(FILE_FIGURES_KEY) {
        CARRIED_FIGURES.iter().map(|f| (*f).to_string()).collect()
    } else {
        file_figures_of(&held)
    };
    let mut carried = Vec::new();
    for field in CARRIED_FIGURES {
        if from_file.iter().any(|f| f == field)
            && !offered.get(field).is_some_and(|v| !v.is_null())
            && let Some(value) = held.get(field).filter(|v| !v.is_null())
        {
            offered.insert(field.to_string(), value.clone());
            carried.push(field);
        }
    }
    let had_marker = offered.remove(FILE_FIGURES_KEY).is_some();
    if carried.is_empty() {
        // Nothing to add or strip: keep the served text, key order and all.
        return if had_marker {
            serde_json::Value::Object(offered).to_string()
        } else {
            incoming.to_string()
        };
    }
    note_file_figures(&mut offered, &carried, true);
    serde_json::Value::Object(offered).to_string()
}

/// The intervals.icu activity body the row is stored with. A figure neither
/// the file nor the list entry gives is left out, never written as zero. A
/// file with no list entry behind it is named by its sport. The recording
/// device is named by the file's `file_id`, when the file carries one. The
/// wall clock is `zone`'s, marked when it was inferred.
fn body_of(
    key: &str,
    sport: &str,
    activity: &FitActivity,
    listed: Option<&ListedActivity>,
    zone: RideZone,
    stream_types: &[String],
) -> FfiActivityBody {
    let offset = zone.offset_secs;
    let local = chrono::DateTime::from_timestamp(activity.start_unix + offset, 0)
        .unwrap_or_default()
        .naive_utc();
    let totals = &activity.totals;
    let moving = totals.moving_secs.or(listed.and_then(|l| l.duration));
    let elapsed = totals
        .elapsed_secs
        .or(listed.and_then(|l| l.elapsed_duration));
    let distance = totals.distance.or(listed.and_then(|l| l.distance));
    let average_speed = totals.avg_speed.or_else(|| {
        distance
            .zip(moving)
            .filter(|(_, t)| *t > 0.0)
            .map(|(d, t)| d / t)
    });

    let mut raw = serde_json::Map::new();
    raw.insert("id".into(), key.into());
    raw.insert(
        "name".into(),
        listed
            .and_then(|l| l.activity_name.as_deref())
            .filter(|name| !name.trim().is_empty())
            .unwrap_or(sport)
            .into(),
    );
    raw.insert("type".into(), sport.into());
    if let Some(kind) = listed.and_then(|l| l.activity_type.as_ref()) {
        raw.insert(LISTED_TYPE.into(), kind.type_key.as_str().into());
    }
    if let Some(description) = listed
        .and_then(|l| l.description.as_deref())
        .map(str::trim)
        .filter(|d| !d.is_empty())
    {
        raw.insert("description".into(), description.into());
    }
    if let Some(device) = &activity.device {
        raw.insert("device_name".into(), device.as_str().into());
    }
    raw.insert(
        "start_date".into(),
        chrono::DateTime::from_timestamp(activity.start_unix, 0)
            .unwrap_or_default()
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string()
            .into(),
    );
    raw.insert(
        "start_date_local".into(),
        local.format("%Y-%m-%dT%H:%M:%S").to_string().into(),
    );
    ride_zone::mark(&mut raw, zone);
    // Whole seconds, as the body from intervals.icu carries them.
    for (name, seconds) in [("moving_time", moving), ("elapsed_time", elapsed)] {
        if let Some(seconds) = seconds.filter(|s| s.is_finite()) {
            raw.insert(name.into(), (seconds.round() as i64).into());
        }
    }
    let mut put = |name: &str, value: Option<f64>| {
        if let Some(value) = value.filter(|v| v.is_finite()) {
            raw.insert(name.into(), value.into());
        }
    };
    put("distance", distance);
    put("total_elevation_gain", totals.ascent);
    put("average_speed", average_speed);
    put("max_speed", totals.max_speed);
    put("average_heartrate", totals.avg_heart_rate);
    put("max_heartrate", totals.max_heart_rate);
    put("icu_average_watts", totals.avg_power);
    put("device_max_power", totals.max_power);
    put("average_cadence", totals.avg_cadence);
    put("calories", totals.calories);
    put("average_temp", totals.avg_temperature);
    raw.insert("stream_types".into(), stream_types.into());
    FfiActivityBody {
        activity_id: key.to_string(),
        date: (activity.start_unix + offset) as f64,
        raw: serde_json::Value::Object(raw).to_string(),
    }
}

/// Decode the original and build what it stores, touching nothing.
///
/// The series are the decoder's, in intervals.icu's names, reduced by the
/// readers a downloaded track goes through: with a usable fix they take the
/// track's index and the clock is the track's, and with none they stay in the
/// file's own samples with their `time`.
pub fn prepare(listed: &ListedActivity, fit: &[u8]) -> Result<Prepared, IngestError> {
    prepare_with(garmin_source_key(listed.activity_id), fit, Some(listed))
}

/// [`prepare`] for a file with no list entry behind it, under the key its
/// source mints. The file alone says everything the row holds.
pub fn prepare_file(key: &str, fit: &[u8]) -> Result<Prepared, IngestError> {
    prepare_with(key.to_string(), fit, None)
}

/// [`prepare_file`] for a file an export's index lists, which names the ride
/// and describes it.
pub fn prepare_file_listed(
    key: &str,
    fit: &[u8],
    listed: Option<&ListedActivity>,
) -> Result<Prepared, IngestError> {
    prepare_with(key.to_string(), fit, listed)
}

fn prepare_with(
    key: String,
    fit: &[u8],
    listed: Option<&ListedActivity>,
) -> Result<Prepared, IngestError> {
    let activity = parse_fit_activity(fit).map_err(IngestError::Fit)?;
    let mut prepared = prepare_activity(key, &activity, listed, "fit")?;
    // Only a strength file can name a lift, so no other sport is read twice.
    prepared.watch_lift = watch_lift_of(fit, &prepared.sport, &prepared.key);
    Ok(prepared)
}

/// The lift a FIT file of the sport `sport` names. Only a strength file can name
/// one, so no other sport is read twice.
pub fn watch_lift_of(fit: &[u8], sport: &str, key: &str) -> Option<crate::fit::FitWatchLift> {
    if sport != "WeightTraining" {
        return None;
    }
    crate::fit::parse::parse_fit_watch_lift(fit).unwrap_or_else(|e| {
        log::warn!("veloqrs: [garmin] the lift {key} names was not read: {e}");
        None
    })
}

/// The track a file's samples make, from their positions alone: the points
/// [`prepare_activity`] stores as `coords`, which it takes through the same
/// reduction, with no elevation since none is read. Empty for a file with no
/// usable track, and an error where the prepare's is.
pub fn track_of_positions(
    key: &str,
    positions: &[Option<(f64, f64)>],
) -> Result<Vec<GpsPoint>, IngestError> {
    let Some(latlng) = crate::fit::latlng_stream(positions) else {
        return Ok(Vec::new());
    };
    let result = crate::net::tracks::fetcher::track_from_streams(key, vec![latlng], false);
    match crate::net::tracks::run::usable_track(&result) {
        Ok(points) => Ok(points),
        Err(refusal) if crate::net::tracks::run::counts_as_failure(&refusal) => {
            Err(IngestError::Undecodable(format!(
                "the original's streams did not decode: {refusal:?}"
            )))
        }
        Err(_) => Ok(Vec::new()),
    }
}

/// Build what a decoded activity stores, whichever file format it was read
/// from. `format` names the original's bytes in the originals table.
pub fn prepare_activity(
    key: String,
    activity: &FitActivity,
    listed: Option<&ListedActivity>,
    format: &'static str,
) -> Result<Prepared, IngestError> {
    // A GPX or TCX that names no sport takes the list's. A FIT keeps its own,
    // and one with none is a multisport file whose legs differ.
    let (sport_number, sub_sport) = match activity.sport {
        Some(_) => (activity.sport, activity.sub_sport),
        None if format == "fit" => (None, activity.sub_sport),
        None => activity
            .track_type
            .as_deref()
            .and_then(crate::sport::listed_fit)
            .map(|(sport, sub)| (Some(sport), Some(sub)))
            .or_else(|| {
                listed
                    .and_then(|l| l.activity_type.as_ref())
                    .and_then(|kind| crate::sport::listed_fit(&kind.type_key))
                    .map(|(sport, sub)| (Some(sport), Some(sub)))
            })
            .unwrap_or((None, activity.sub_sport)),
    };
    let sport = crate::sport::from_fit(sport_number, sub_sport);
    let raw = activity.streams();
    let samples = raw
        .iter()
        .find(|s| s.kind == "time")
        .map_or(0, |s| s.data.len());
    let stream_types: Vec<String> = raw.iter().map(|s| s.kind.clone()).collect();

    let mut coords = Vec::new();
    let mut streams = Vec::new();
    let mut clock = Vec::new();
    if raw.iter().any(|s| s.kind == "latlng") {
        let result = crate::net::tracks::fetcher::track_from_streams(&key, raw.clone(), true);
        match crate::net::tracks::run::usable_track(&result) {
            Ok(points) => {
                coords = points;
                streams = result.streams;
                clock = result.times;
            }
            Err(refusal) if crate::net::tracks::run::counts_as_failure(&refusal) => {
                return Err(IngestError::Undecodable(format!(
                    "the original's streams did not decode: {refusal:?}"
                )));
            }
            Err(_) => {}
        }
    }
    if coords.is_empty() {
        let without_fix: Vec<StreamDto> = raw.into_iter().filter(|s| s.kind != "latlng").collect();
        streams = crate::net::types::trackless_series(&without_fix);
    }
    let zone = ride_zone::ride_zone(
        activity.start_unix,
        activity.utc_offset_secs,
        listed.and_then(listed_offset),
    );
    let body = body_of(&key, sport, activity, listed, zone, &stream_types);
    let start_wall = body.date as i64;
    let identity = FileRide {
        start_unix: activity.start_unix,
        zone,
        sport: sport_number,
        sub_sport,
        multisport: activity.multisport,
        device_serial: activity.serial_number,
        created_unix: activity.time_created,
        elapsed_secs: activity.totals.elapsed_secs.map(|s| s.round() as i64),
        distance_m: activity.totals.distance,
    }
    .identity();
    Ok(Prepared {
        key,
        listed_name: listed.and_then(|l| l.activity_name.clone()),
        listed_description: listed.and_then(|l| l.description.clone()),
        body,
        identity,
        samples,
        coords,
        streams,
        clock,
        sport: sport.to_string(),
        start_wall,
        start_unix: activity.start_unix,
        laps: crate::persistence::intervals::lap_body(activity),
        thresholds: activity.thresholds.clone(),
        format,
        watch_lift: None,
    })
}

/// What a file says about which ride it is, read by a full decode or a peek.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FileRide {
    pub start_unix: i64,
    /// The ride's wall clock against UTC, from the file, its listing, or
    /// inferred when neither gives one.
    pub zone: RideZone,
    pub sport: Option<u8>,
    pub sub_sport: Option<u8>,
    /// Whether the file's sessions name more than one sport.
    pub multisport: bool,
    pub device_serial: Option<u64>,
    pub created_unix: Option<i64>,
    /// The seconds the file says the ride lasted on the clock.
    pub elapsed_secs: Option<i64>,
    /// How far the file says the ride went, in metres.
    pub distance_m: Option<f64>,
}

impl FileRide {
    /// The identity the stored row of this file is compared by, the same
    /// whether the file was decoded or peeked.
    pub fn identity(&self) -> RideIdentity {
        RideIdentity {
            device_serial: self.device_serial,
            created_unix: self.created_unix,
            start_local: self.start_unix + self.zone.offset_secs,
            start_utc: Some(self.start_unix),
            sport: crate::sport::from_fit(self.sport, self.sub_sport).to_string(),
            elapsed_secs: self.elapsed_secs,
            multisport: self.multisport,
            distance_m: self.distance_m,
            zone_inferred: self.zone.inferred(),
        }
    }
}

/// Where a stored file's original is kept.
#[derive(Debug, Clone, Copy)]
pub enum Kept {
    /// Nowhere: `source` holds the original, or it is kept already.
    Nowhere { source: SourceKind },
    /// The originals table, under `source`, for an upload that reads it back
    /// or a ride no connector can serve again.
    Table { source: SourceKind },
}

impl Kept {
    /// The source the file came from, which gives every part read from it.
    const fn source(self) -> SourceKind {
        match self {
            Kept::Nowhere { source } | Kept::Table { source } => source,
        }
    }
}

/// The source a row stored from `fit` is known by: the Garmin id its key was
/// minted from, or the digest of the file a file key names.
fn own_source(key: &str, fit: &[u8]) -> Option<(SourceKind, String)> {
    use crate::persistence::ride_sources::file_ref;
    if let Some(id) = crate::persistence::origin::garmin_id_of_source_key(key) {
        return Some((SourceKind::Garmin, id.to_string()));
    }
    key.starts_with(FILE_KEY_PREFIX)
        .then(|| (SourceKind::Files, file_ref(fit)))
}

/// Store the row, and keep the original where `kept` says. A row that fails
/// to store takes a kept original back out, and an original that cannot be
/// kept stores no row.
///
/// The curves and the ride's zone times are not worked out here: the curves
/// take in every ride, so a caller storing a batch calls [`finish_batch`] once
/// after it.
pub fn store(
    engine: &mut PersistentEngine,
    prepared: &Prepared,
    fit: &[u8],
    kept: Kept,
) -> Result<Ingested, IngestError> {
    if engine.has_stored_activity(&prepared.key) {
        return Ok(Ingested::AlreadyStored);
    }
    match kept {
        Kept::Nowhere { .. } => {}
        Kept::Table { source } => {
            crate::persistence::originals::keep_original(
                &engine.db,
                &prepared.key,
                source,
                prepared.format,
                fit,
                chrono::Utc::now().timestamp(),
            )
            .map_err(|e| IngestError::Storage(e.to_string()))?;
        }
    }
    let origin = Origin::from(kept.source());
    let series = FileSeries {
        streams: &prepared.streams,
        clock: &prepared.clock,
        origin,
    };
    match engine.save_file_activity(&prepared.key, &prepared.coords, &prepared.body, &series) {
        Ok(()) => {
            // The row is stored whether or not it links, and a later sync
            // links it when this does not.
            // Only a sport that reads its file owes it a verdict.
            if prepared.format == "fit"
                && matches!(prepared.sport.as_str(), "WeightTraining" | "Swim")
                && let Err(e) = engine.settle_fit_bytes(&prepared.key, fit, origin)
            {
                log::warn!("veloqrs: [garmin] sets of {} not kept: {e}", prepared.key);
            }
            // The source is noted before the link, which reads the Garmin id
            // from the holder the row now carries.
            if let Some((kind, upstream_ref)) = own_source(&prepared.key, fit) {
                let now = chrono::Utc::now().timestamp();
                if let Err(e) = ride_sources::account_for(&engine.db, kind).and_then(|account| {
                    ride_sources::record(
                        &engine.db,
                        &prepared.key,
                        kind,
                        &account,
                        &upstream_ref,
                        now,
                    )
                }) {
                    log::warn!("veloqrs: [garmin] source of {} not kept: {e}", prepared.key);
                }
            }
            if let Err(e) = engine.link_garmin_original(&prepared.key) {
                log::warn!("veloqrs: [garmin] link of {} failed: {}", prepared.key, e);
            }
            if let Err(e) = ride_identity::record(&engine.db, &prepared.key, &prepared.identity) {
                log::warn!(
                    "veloqrs: [garmin] identity of {} not kept: {}",
                    prepared.key,
                    e
                );
            }
            if let Some(lift) = &prepared.watch_lift
                && let Err(e) =
                    ride_identity::record_watch_session(&engine.db, &prepared.key, &lift.session_id)
            {
                log::warn!(
                    "veloqrs: [garmin] session of {} not kept: {}",
                    prepared.key,
                    e
                );
            }
            if let Some(laps) = &prepared.laps
                && let Err(e) =
                    engine.store_file_laps(&prepared.key, laps, file_records_of(prepared), origin)
            {
                log::warn!("veloqrs: [garmin] laps of {} not kept: {}", prepared.key, e);
            }
            let kept = prepared.thresholds.as_ref().map(|found| {
                crate::persistence::fitness::sport_settings::record_file_thresholds(
                    &engine.db,
                    kept.source(),
                    &prepared.sport,
                    prepared.start_wall,
                    found,
                )
            });
            if let Some(Err(e)) = kept {
                log::warn!(
                    "veloqrs: [garmin] thresholds of {} not kept: {}",
                    prepared.key,
                    e
                );
            }
            Ok(Ingested::Stored {
                tracked: !prepared.coords.is_empty(),
            })
        }
        Err(e) => {
            match kept {
                Kept::Nowhere { .. } => {}
                Kept::Table { .. } => {
                    let _ = crate::persistence::originals::drop_original(&engine.db, &prepared.key);
                }
            }
            Err(IngestError::Storage(e.to_string()))
        }
    }
}

#[cfg(test)]
thread_local! {
    static FINISHED_BATCHES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The batches finished on this thread since [`reset_finished_batches`].
#[cfg(test)]
pub(crate) fn finished_batches() -> usize {
    FINISHED_BATCHES.with(std::cell::Cell::get)
}

#[cfg(test)]
pub(crate) fn reset_finished_batches() {
    FINISHED_BATCHES.with(|n| n.set(0));
}

/// What the stored rides of a batch owe the library, worked out once for the
/// whole batch: each ride's zone times, against the zones and thresholds every
/// file of the batch has recorded by now, then the local curves, which take in
/// every ride and so grow with the library.
///
/// A batch of one is a push or a swap; a window of rides or a whole import is
/// one batch. A leg the batch stored may complete a race stored before it,
/// which then goes onto its first leg before the curves take in the library.
pub fn finish_batch(engine: &mut PersistentEngine, keys: &[String]) {
    #[cfg(test)]
    FINISHED_BATCHES.with(|n| n.set(n.get() + 1));
    for key in keys {
        if let Err(e) = engine.settle_zone_times(key) {
            log::warn!("veloqrs: [garmin] zone times of {key} not worked out: {e}");
        }
    }
    engine.settle_covered_races();
    if let Err(e) = crate::persistence::fitness::curves_local::refresh(
        &engine.db,
        crate::persistence::streams::wall_now_seconds(),
    ) {
        log::warn!(
            "veloqrs: [garmin] curves after a batch of {} not worked out: {e}",
            keys.len()
        );
    }
}

/// [`finish_batch`] on the library open at `install`. `false` when it has
/// closed.
pub fn finish_batch_for(install: u64, keys: &[String]) -> bool {
    crate::persistence::with_persistent_engine_for(install, |e| finish_batch(e, keys)).is_some()
}

/// Where the door places a prepared file arriving as the source `kind` calls
/// `upstream_ref`. A file that did not decode is placed by its reference alone,
/// and a failed read of the library places it nowhere.
///
/// A file that names a Veloq session is the same ride as the row that session
/// is held under when their spans overlap, unless the library already holds the
/// file itself. A file that names a session but ran apart from it is placed by
/// its start alone.
pub fn place_file(
    engine: &PersistentEngine,
    prepared: &Result<Prepared, IngestError>,
    kind: SourceKind,
    upstream_ref: &str,
    declared: &[(SourceKind, String)],
) -> Placed {
    let arrival = Arrival {
        kind,
        upstream_ref,
        declared,
        identity: prepared.as_ref().ok().map(|p| &p.identity),
    };
    let placed = ride_door::place(&engine.db, &arrival).unwrap_or_else(|e| {
        log::warn!("veloqrs: [garmin] the library was not asked for {upstream_ref}: {e}");
        Placed::New { rivals: Vec::new() }
    });
    match (placed, named_row(engine, prepared)) {
        (held @ Placed::Held(_), _) => held,
        (_, Some(row)) => Placed::Same(row),
        (Placed::Same(row), None) if kind == SourceKind::Files => {
            apart_from_track(engine, prepared, row)
        }
        (placed, None) => placed,
    }
}

/// A file that joined a row by its start alone, not by a device pair, is
/// another ride when both hold a track and the two are not one path: two people who start together share a
/// start and not a route. The row it resembled is named as its rival, so the
/// file is stored beside it as a possible duplicate. A file or a row with no
/// track has nothing to disagree with.
fn apart_from_track(
    engine: &PersistentEngine,
    prepared: &Result<Prepared, IngestError>,
    row: String,
) -> Placed {
    let Ok(prepared) = prepared else {
        return Placed::Same(row);
    };
    if ride_identity::names_device(&engine.db, &prepared.identity, &row).unwrap_or(false) {
        return Placed::Same(row);
    }
    let held = ride_supply::held_track(&engine.db, &row);
    if ride_supply::apart_tracks(&held, &prepared.coords) {
        Placed::New { rivals: vec![row] }
    } else {
        Placed::Same(row)
    }
}

/// The row of the finished session a file names, when the library stores it.
fn named_row(
    engine: &PersistentEngine,
    prepared: &Result<Prepared, IngestError>,
) -> Option<String> {
    let prepared = prepared.as_ref().ok()?;
    named_row_on(
        &engine.db,
        prepared.watch_lift.as_ref(),
        prepared.start_unix,
        prepared.identity.elapsed_secs,
    )
}

/// [`named_row`] for a lift read from a file that began at `start` and ran
/// `elapsed_secs`, on any connection: the preview asks the library the
/// question the store asks.
pub(crate) fn named_row_on(
    conn: &rusqlite::Connection,
    lift: Option<&crate::fit::FitWatchLift>,
    start: i64,
    elapsed_secs: Option<i64>,
) -> Option<String> {
    let lift = lift?;
    let row = crate::persistence::strength_sessions::row_of_finished_session_on(
        conn,
        &lift.session_id,
        start,
        elapsed_secs.unwrap_or(0),
    )
    .unwrap_or_else(|e| {
        log::warn!(
            "veloqrs: [garmin] the row of the session {} was not read: {e}",
            lift.session_id
        );
        None
    })?;
    // A phone lift the athlete parted is paired with nothing by itself again,
    // and a file that names its session is no exception.
    match crate::persistence::lift_pairing::holds_parted(conn, &row) {
        Ok(false) => Some(row),
        Ok(true) => None,
        Err(e) => {
            log::warn!("veloqrs: [garmin] the parting of {row} was not read: {e}");
            None
        }
    }
}

/// A file whose ride the library holds as the row `row`: no row is stored.
/// `known_as` is the kind and reference the file's source is recorded under.
///
/// [`ride_supply::choose`] says which parts the file gives the row, in
/// whichever order the two arrived: a device's file outranks a health store's
/// copy for the name, notes, measured totals, track, series and laps, and what
/// intervals.icu serves stays. A row that holds no track and no series takes the
/// file's, so the ride is not owed a download of what the athlete has just
/// handed over, when the file's record count is the server's. The intervals of
/// a stored body address the server's samples and the last of them ends at its
/// record count, so a file with any other count is not that recording and its
/// series stay owed. With no interval body there is no count to contradict, and
/// the file is taken; an interval body that arrives later is held against it.
/// A row that took anything is scored again.
///
/// The file is kept by [`ride_supply::keep_offered`]: a health store's copy that
/// gave nothing is held beside the original, and a device's file that gave the
/// parts replaces a health copy as the original.
///
/// A multisport file joining a row not marked multisport is a race lying on its
/// first leg ([`Placed::Within`]), and is laid there by [`lay_race`] instead.
pub fn link_to_row(
    engine: &mut PersistentEngine,
    row: &str,
    source: SourceKind,
    fit: &[u8],
    prepared: &Result<Prepared, IngestError>,
    known_as: (SourceKind, &str),
) -> Result<Ingested, IngestError> {
    let mut owed = Vec::new();
    let linked = link_to_row_owing(engine, row, source, fit, prepared, known_as, &mut owed);
    if !owed.is_empty() {
        finish_batch(engine, &owed);
    }
    linked
}

/// [`link_to_row`] for a caller with a batch of its own: the row, when it took
/// anything that owes the library its work, is added to `owed` and the caller
/// passes every such key to its one [`finish_batch`].
pub fn link_to_row_owing(
    engine: &mut PersistentEngine,
    row: &str,
    source: SourceKind,
    fit: &[u8],
    prepared: &Result<Prepared, IngestError>,
    known_as: (SourceKind, &str),
    owed: &mut Vec<String>,
) -> Result<Ingested, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    if let Ok(prepared) = prepared
        && lies_on_leg(&engine.db, prepared, row).map_err(storage)?
    {
        return lay_race(engine, row, source, fit, prepared, known_as);
    }
    let now = chrono::Utc::now().timestamp();
    let supply = match prepared {
        Ok(prepared) => {
            let held_track = engine.get_gps_track(row).unwrap_or_default();
            ride_supply::joining(
                &engine.db,
                row,
                source,
                !prepared.coords.is_empty(),
                ride_supply::tracks_agree(&held_track, &prepared.coords),
                prepared.identity.elapsed_secs,
            )
            .map_err(storage)?
        }
        Err(_) => Supply::default(),
    };
    // A file that did not decode names no format; it is kept only when its
    // header says it is a FIT file.
    let format = match prepared {
        Ok(prepared) => Some(prepared.format),
        Err(_) => crate::fit::file_type(fit).map(|_| "fit"),
    };
    if let Some(format) = format
        && !fit.is_empty()
    {
        ride_supply::keep_offered(&engine.db, row, source, format, fit, supply.any(), now)
            .map_err(storage)?;
    }
    let account = ride_sources::account_for(&engine.db, known_as.0).map_err(storage)?;
    ride_sources::record(&engine.db, row, known_as.0, &account, known_as.1, now)
        .map_err(storage)?;
    if let Ok(prepared) = prepared {
        let origin = Origin::from(source);
        // A health store's copy fills no gap in a row: what it holds of the
        // ride a device or intervals.icu holds better, and the download a
        // gap is owed stays owed.
        let given = if !source.is_health_store() || supply.track {
            supply_series(engine, row, prepared, origin, supply.track)
        } else {
            SeriesGiven::default()
        };
        let series = given.whole;
        if series && let Some(laps) = &prepared.laps {
            if let Err(e) = engine.store_file_laps(row, laps, file_records_of(prepared), origin) {
                log::warn!("veloqrs: [garmin] laps of {row} not kept: {e}");
            }
        } else if supply.track
            && let Err(e) = drop_outranked_laps(engine, row, source)
        {
            log::warn!("veloqrs: [garmin] laps of {row} not let go: {e}");
        }
        let filled_fields: Vec<&str> = given
            .filled
            .iter()
            .flat_map(|kind| fields_of_reading(kind).iter().copied())
            .collect();
        let fields: &[&str] = if series {
            &MEASURED_FIELDS
        } else {
            &filled_fields
        };
        if supply.body {
            take_body(engine, row, prepared, origin, supply.track);
        } else if !fields.is_empty() {
            // A body intervals.icu serves keeps every figure it gave, and takes
            // from the file only the measured figures it can lack.
            let served = ride_supply::served(&engine.db, row).map_err(storage)?;
            let fields: Vec<&str> = fields
                .iter()
                .copied()
                .filter(|field| !served || CARRIED_FIGURES.contains(field))
                .collect();
            if !fields.is_empty()
                && let Err(e) = engine.fill_file_figures(row, &prepared.body, &fields)
            {
                log::warn!("veloqrs: [garmin] the figures of {row} not filled from its file: {e}");
            }
        }
        if !source.is_health_store()
            && let Some(found) = &prepared.thresholds
            && let Err(e) = crate::persistence::fitness::sport_settings::record_file_thresholds(
                &engine.db,
                source,
                &prepared.sport,
                prepared.start_wall,
                found,
            )
        {
            log::warn!("veloqrs: [garmin] thresholds of {row} not kept: {e}");
        }
        if supply.any() || series || !given.filled.is_empty() {
            owed.push(row.to_string());
        }
    }
    // A file of a sport that reads its file gives the held row the sets or
    // lengths it has no verdict on yet.
    if format == Some("fit")
        && let Err(e) = engine.settle_joined_fit(row, fit, Origin::from(source))
    {
        log::warn!("veloqrs: [garmin] sets of {row} not kept: {e}");
    }
    if format == Some("fit")
        && source != SourceKind::Phone
        && let Err(e) =
            crate::persistence::lift_pairing::set_aside_arrived_sets(&engine.db, row, fit)
    {
        log::warn!("veloqrs: [garmin] sets of {row} not set aside: {e}");
    }
    // A watch's file of a lift the phone followed fills the sets it missed.
    if let Ok(Prepared {
        watch_lift: Some(lift),
        ..
    }) = prepared
        && let Err(e) = engine.fill_from_watch_file(row, lift)
    {
        log::warn!("veloqrs: [garmin] sets of {row} not filled from the watch: {e}");
    }
    Ok(Ingested::Linked {
        to: row.to_string(),
    })
}

/// Whether the file `prepared`, joining the row `row`, is a race lying on its
/// first leg: a multisport file, and a row that is not a race's own.
///
/// # Errors
///
/// A read of the library that failed.
pub(crate) fn lies_on_leg(
    conn: &rusqlite::Connection,
    prepared: &Prepared,
    row: &str,
) -> rusqlite::Result<bool> {
    Ok(prepared.identity.multisport && !ride_identity::marked_multisport(conn, row)?)
}

/// Lay the race file `fit` on `row`, the row of its first leg: the legs are the
/// activities, so the race gives the leg nothing, no name, track, series, laps,
/// figures or sets. Its file is held beside the leg's and never becomes its
/// original, and the race is held there ([`ride_door::hold_race`]), so it
/// arriving again from the same source changes nothing.
fn lay_race(
    engine: &PersistentEngine,
    row: &str,
    source: SourceKind,
    fit: &[u8],
    prepared: &Prepared,
    known_as: (SourceKind, &str),
) -> Result<Ingested, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let now = chrono::Utc::now().timestamp();
    if !fit.is_empty() {
        crate::persistence::originals::set_aside(
            &engine.db,
            row,
            source,
            prepared.format,
            fit,
            now,
        )
        .map_err(storage)?;
    }
    ride_door::hold_race(&engine.db, row, known_as.0, known_as.1, now).map_err(storage)?;
    Ok(Ingested::Linked {
        to: row.to_string(),
    })
}

/// Give the row the body a file that outranks its source says of the ride, and
/// stamp the body as the file's source's. A failure is logged and the row keeps
/// the body it had.
fn take_body(
    engine: &mut PersistentEngine,
    row: &str,
    prepared: &Prepared,
    origin: Origin,
    series_replaced: bool,
) {
    let listed = (
        prepared.listed_name.as_deref(),
        prepared.listed_description.as_deref(),
    );
    let taken = engine
        .take_file_body(row, &prepared.body, listed, series_replaced)
        .and_then(|_| {
            crate::persistence::ride_parts::stamp_now(
                &engine.db,
                row,
                crate::persistence::ride_parts::Part::Body,
                origin,
            )
        });
    if let Err(e) = taken {
        log::warn!("veloqrs: [garmin] the body of {row} not taken from its file: {e}");
    }
}

/// Let the laps of `row` go when the series they addressed have just been
/// replaced by a source of `source` that holds none and outranks what gave the
/// laps. The laps intervals.icu serves are its own and stay.
fn drop_outranked_laps(
    engine: &mut PersistentEngine,
    row: &str,
    source: SourceKind,
) -> rusqlite::Result<()> {
    use crate::persistence::ride_parts::{self, Part};
    let held = ride_parts::origin_of(&engine.db, row, Part::Laps)?;
    if held.is_some() && ride_supply::outranks(source, held) {
        engine.drop_file_laps(row)?;
    }
    Ok(())
}

/// What a file's series gave the row that holds the same ride.
#[derive(Debug, Default)]
struct SeriesGiven {
    /// The row's track and series are now the file's, so the file's laps
    /// address them.
    whole: bool,
    /// The readings the row held none of that the file filled, laid on the
    /// row's own samples, whose laps stay.
    filled: Vec<&'static str>,
}

/// Store the track and series of a file for the row that holds the same ride:
/// in place of the row's own with `replace` set, which the join's choice of
/// supplier decides, else when the row has none and the file's record count is
/// the server's. A row that holds a track or series of its own keeps them and
/// takes from the file only the readings it holds none of, lined up by
/// [`ride_supply::fill`].
///
/// The check is recorded on the row, unless an earlier file supplied the row's
/// series and this one did not, whose check stands. A failure is logged: the
/// row stays as it was and the download stays owed.
fn supply_series(
    engine: &mut PersistentEngine,
    row: &str,
    prepared: &Prepared,
    origin: Origin,
    replace: bool,
) -> SeriesGiven {
    let file_records = file_records_of(prepared);
    let server_records = engine
        .get_interval_body(row)
        .ok()
        .flatten()
        .as_deref()
        .and_then(server_records_of);
    let mut check = FileTrackCheck {
        file_records,
        server_records,
        supplied: false,
    };
    let series = FileSeries {
        streams: &prepared.streams,
        clock: &prepared.clock,
        origin,
    };
    let mut given = SeriesGiven::default();
    let holds = ride_supply::holds_track(&engine.db, row).unwrap_or_else(|e| {
        log::warn!("veloqrs: [garmin] the series of {row} were not read: {e}");
        true
    });
    if replace {
        match engine.replace_file_series_for_row(row, &prepared.coords, &series) {
            Ok(stored) => given.whole = stored,
            Err(e) => log::warn!("veloqrs: [garmin] the file's series of {row} not stored: {e}"),
        }
    } else if holds {
        let offered = ride_supply::Offered {
            streams: &prepared.streams,
            clock: &offered_clock(prepared),
            start_unix: prepared.start_unix,
            origin,
        };
        match engine.fill_missing_readings(row, &offered) {
            Ok(filled) => given.filled = filled,
            Err(e) => log::warn!("veloqrs: [garmin] the readings of {row} not filled: {e}"),
        }
    } else if check.mismatched() {
        log::info!(
            "veloqrs: [garmin] the file of {row} holds {file_records} records and the server {}, so its series stay owed",
            server_records.unwrap_or_default()
        );
    } else {
        match engine.store_file_series_for_row(row, &prepared.coords, &series) {
            Ok(stored) => given.whole = stored,
            Err(e) => log::warn!("veloqrs: [garmin] the file's series of {row} not stored: {e}"),
        }
    }
    check.supplied = given.whole;
    let earlier_supplied = engine
        .file_track_check(row)
        .is_some_and(|earlier| earlier.supplied);
    if (given.whole || !earlier_supplied)
        && let Err(e) = engine.record_file_track_check(row, &check)
    {
        log::warn!("veloqrs: [garmin] the file check of {row} not recorded: {e}");
    }
    given
}

/// The seconds of each sample of a prepared file's series: the track's clock,
/// else the `time` its series carry with no track.
fn offered_clock(prepared: &Prepared) -> Vec<u32> {
    if !prepared.coords.is_empty() {
        return prepared.clock.clone();
    }
    prepared
        .streams
        .iter()
        .find(|s| s.kind == "time")
        .map(|time| {
            time.data
                .iter()
                .map(|t| {
                    t.filter(|t| t.is_finite() && *t >= 0.0)
                        .map_or(u32::MAX, |t| t.round() as u32)
                })
                .collect()
        })
        .filter(|clock: &Vec<u32>| !clock.contains(&u32::MAX))
        .unwrap_or_default()
}

/// The body fields measured from a reading, which a fill of that reading
/// gives a body lacking them.
fn fields_of_reading(kind: &str) -> &'static [&'static str] {
    match kind {
        "heartrate" => &["average_heartrate", "max_heartrate"],
        "watts" => &["icu_average_watts", "device_max_power"],
        "cadence" => &["average_cadence"],
        "temp" => &["average_temp"],
        _ => &[],
    }
}

fn file_records_of(prepared: &Prepared) -> u32 {
    u32::try_from(prepared.samples).unwrap_or(u32::MAX)
}

/// A Garmin original placed by the door. A ride the library holds under its
/// Garmin id is already stored. A ride another row holds by identity is that
/// row's, which keeps its key and gains the Garmin id. A row intervals.icu
/// holds by more than the phone's own upload of a lift, whether it names the
/// Garmin id or matches by identity, or no row at
/// all, leaves the original to be stored, and the Garmin link then decides
/// whether the copy joins it under the original's key. `None` is that case.
/// A row the original names by its Veloq session is that row's whoever holds
/// it.
fn placed_original(
    engine: &mut PersistentEngine,
    prepared: &Result<Prepared, IngestError>,
    fit: &[u8],
    garmin_id: i64,
) -> Option<Result<Ingested, IngestError>> {
    let id = garmin_id.to_string();
    let declared: Vec<(SourceKind, String)> = match prepared {
        Ok(prepared) => crate::persistence::garmin_link::copies_naming(
            &engine.db,
            garmin_id,
            prepared.start_wall,
        )
        .unwrap_or_else(|e| {
            log::warn!("veloqrs: [garmin] the copies naming {id} were not read: {e}");
            Vec::new()
        })
        .into_iter()
        .map(|upstream| (SourceKind::Intervals, upstream))
        .collect(),
        Err(_) => Vec::new(),
    };
    match place_file(engine, prepared, SourceKind::Garmin, &id, &declared) {
        Placed::Held(_) => Some(Ok(Ingested::AlreadyStored)),
        Placed::Same(row)
            if named_row(engine, prepared).as_deref() != Some(row.as_str())
                && held_by_intervals(engine, &row) =>
        {
            None
        }
        Placed::Same(row) | Placed::Within(row) => {
            let known_as = (SourceKind::Garmin, id.as_str());
            Some(link_to_row(
                engine,
                &row,
                SourceKind::Garmin,
                fit,
                prepared,
                known_as,
            ))
        }
        Placed::Declared(_) | Placed::New { .. } => None,
    }
}

/// Whether intervals.icu holds the row `row` by more than the phone's own
/// upload of a lift, which is no copy of the watch's ride. A failed read is
/// taken as held, which stores the original and leaves the pairing to the
/// Garmin link.
fn held_by_intervals(engine: &PersistentEngine, row: &str) -> bool {
    ride_door::held_from_elsewhere(&engine.db, row, SourceKind::Intervals).unwrap_or_else(|e| {
        log::warn!("veloqrs: [garmin] the holders of {row} were not read: {e}");
        true
    })
}

/// Settle one original's preparation against the engine: store it and clear
/// the activity's failure, or record why it could not be and store nothing.
pub fn settle(
    engine: &mut PersistentEngine,
    key: &str,
    kept: Kept,
    fit: &[u8],
    prepared: Result<Prepared, IngestError>,
) -> Result<Ingested, IngestError> {
    let outcome = prepared.and_then(|prepared| store(engine, &prepared, fit, kept));
    match &outcome {
        Ok(_) => crate::persistence::activity_sync_failures::clear(&engine.db, key),
        Err(e @ (IngestError::Fit(_) | IngestError::Undecodable(_) | IngestError::Storage(_))) => {
            crate::persistence::activity_sync_failures::record(
                &engine.db,
                key,
                &e.to_string(),
                crate::persistence::attempts::now_ms(),
            )
        }
        Err(_) => {}
    }
    outcome
}

/// [`prepare`] and [`settle`] in one call, for a caller already holding the
/// engine. A stored row is a batch of one.
pub fn ingest_into(
    engine: &mut PersistentEngine,
    listed: &ListedActivity,
    fit: &[u8],
) -> Result<Ingested, IngestError> {
    let key = garmin_source_key(listed.activity_id);
    if engine.has_stored_activity(&key) {
        return Ok(Ingested::AlreadyStored);
    }
    let kept = Kept::Table {
        source: SourceKind::Garmin,
    };
    let prepared = prepare(listed, fit);
    if let Some(linked) = placed_original(engine, &prepared, fit, listed.activity_id) {
        return linked;
    }
    let ingested = settle(engine, &key, kept, fit, prepared)?;
    if matches!(ingested, Ingested::Stored { .. }) {
        finish_batch(engine, &[key]);
    }
    Ok(ingested)
}

/// Build what an activity typed in on Garmin stores, from its list record
/// alone: it has no original to download. The sport is the list's type, and the
/// ride is compared by its start, sport and elapsed time as any other is.
pub fn prepare_typed(listed: &ListedActivity) -> Result<Prepared, IngestError> {
    let parse = |text: Option<&str>| {
        text.and_then(|t| chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%d %H:%M:%S").ok())
            .map(|t| t.and_utc().timestamp())
    };
    let start_unix = parse(listed.start_time_gmt.as_deref())
        .ok_or_else(|| IngestError::Undecodable("the list entry has no start time".into()))?;
    let zone = ride_zone::ride_zone(start_unix, None, listed_offset(listed));
    let offset = zone.offset_secs;
    let key = garmin_source_key(listed.activity_id);
    let sport = listed
        .activity_type
        .as_ref()
        .map_or(crate::sport::UNKNOWN, |kind| {
            crate::sport::from_type_key(&kind.type_key)
        });
    let utc = |unix: i64| {
        chrono::DateTime::from_timestamp(unix, 0)
            .unwrap_or_default()
            .naive_utc()
    };
    let mut raw = serde_json::Map::new();
    raw.insert("id".into(), key.as_str().into());
    raw.insert(
        "name".into(),
        listed
            .activity_name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(sport)
            .into(),
    );
    raw.insert("type".into(), sport.into());
    if let Some(kind) = &listed.activity_type {
        raw.insert(LISTED_TYPE.into(), kind.type_key.as_str().into());
    }
    if let Some(description) = listed
        .description
        .as_deref()
        .map(str::trim)
        .filter(|d| !d.is_empty())
    {
        raw.insert("description".into(), description.into());
    }
    raw.insert(
        "start_date".into(),
        utc(start_unix)
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string()
            .into(),
    );
    raw.insert(
        "start_date_local".into(),
        utc(start_unix + offset)
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string()
            .into(),
    );
    ride_zone::mark(&mut raw, zone);
    for (name, seconds) in [
        ("moving_time", listed.duration),
        ("elapsed_time", listed.elapsed_duration),
    ] {
        if let Some(seconds) = seconds.filter(|s| s.is_finite()) {
            raw.insert(name.into(), (seconds.round() as i64).into());
        }
    }
    if let Some(distance) = listed.distance.filter(|d| d.is_finite() && *d > 0.0) {
        raw.insert("distance".into(), distance.into());
    }
    raw.insert("stream_types".into(), serde_json::json!([]));
    let body = FfiActivityBody {
        activity_id: key.clone(),
        date: (start_unix + offset) as f64,
        raw: serde_json::Value::Object(raw).to_string(),
    };
    let identity = RideIdentity {
        device_serial: None,
        created_unix: None,
        start_local: start_unix + offset,
        start_utc: Some(start_unix),
        sport: sport.to_string(),
        elapsed_secs: listed
            .elapsed_duration
            .filter(|s| s.is_finite())
            .map(|s| s.round() as i64),
        multisport: false,
        distance_m: None,
        zone_inferred: zone.inferred(),
    };
    Ok(Prepared {
        key,
        listed_name: listed.activity_name.clone(),
        listed_description: listed.description.clone(),
        body,
        identity,
        samples: 0,
        coords: Vec::new(),
        streams: Vec::new(),
        clock: Vec::new(),
        sport: sport.to_string(),
        start_wall: start_unix + offset,
        start_unix,
        laps: None,
        thresholds: None,
        format: "typed",
        watch_lift: None,
    })
}

/// Store an activity typed in on Garmin from its list record, through the door
/// every other ride arrives by: a ride the library already holds, from Garmin
/// or another source, is not stored again.
pub fn ingest_typed_into(
    engine: &mut PersistentEngine,
    listed: &ListedActivity,
) -> Result<Ingested, IngestError> {
    let key = garmin_source_key(listed.activity_id);
    if engine.has_stored_activity(&key) {
        return Ok(Ingested::AlreadyStored);
    }
    let prepared = prepare_typed(listed);
    let id = listed.activity_id.to_string();
    match place_file(engine, &prepared, SourceKind::Garmin, &id, &[]) {
        Placed::Held(_) => return Ok(Ingested::AlreadyStored),
        Placed::Same(row) => {
            hold_typed_on(engine, &row, listed, &id)?;
            return Ok(Ingested::Linked { to: row });
        }
        Placed::Within(row) => {
            let now = chrono::Utc::now().timestamp();
            ride_door::hold_race(&engine.db, &row, SourceKind::Garmin, &id, now)
                .map_err(|e| IngestError::Storage(e.to_string()))?;
            return Ok(Ingested::Linked { to: row });
        }
        Placed::Declared(_) | Placed::New { .. } => {}
    }
    let kept = Kept::Nowhere {
        source: SourceKind::Garmin,
    };
    settle(engine, &key, kept, &[], prepared)
}

/// Record Garmin as a holder of `row`, the ride an activity typed in on Garmin
/// matches, and give the row the name and description it has none of. The
/// row's figures stay as they are: a typed entry carries none to add.
fn hold_typed_on(
    engine: &mut PersistentEngine,
    row: &str,
    listed: &ListedActivity,
    id: &str,
) -> Result<(), IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let now = chrono::Utc::now().timestamp();
    let account = ride_sources::account_for(&engine.db, SourceKind::Garmin).map_err(storage)?;
    ride_sources::record(&engine.db, row, SourceKind::Garmin, &account, id, now)
        .map_err(storage)?;
    if let Err(e) = engine.fill_listed_text(
        row,
        listed.activity_name.as_deref(),
        listed.description.as_deref(),
    ) {
        log::warn!("veloqrs: [garmin] the listed text of {row} not filled: {e}");
    }
    Ok(())
}

/// [`ingest_typed_into`] on the library open at `install`, left for the caller
/// to settle with [`finish_batch_for`].
pub fn ingest_typed(install: u64, listed: &ListedActivity) -> Result<Ingested, IngestError> {
    crate::persistence::with_persistent_engine_for(install, |e| ingest_typed_into(e, listed))
        .ok_or(IngestError::EngineClosed)?
}

/// Follow what Garmin's list says now of the activities the library holds under
/// their Garmin keys: the name, and the sport when Garmin's own type for the
/// activity has changed since it was last listed. What the athlete set in
/// Veloq stays theirs, and an activity not held is not stored. Answers how many
/// rows changed.
pub fn follow_listed_into(engine: &mut PersistentEngine, listed: &[&ListedActivity]) -> usize {
    let mut changed = 0;
    for ride in listed {
        let key = garmin_source_key(ride.activity_id);
        let type_key = ride
            .activity_type
            .as_ref()
            .map(|kind| kind.type_key.as_str());
        match engine.follow_listed_fields(&key, ride.activity_name.as_deref(), type_key) {
            Ok(true) => changed += 1,
            Ok(false) => {}
            Err(e) => log::warn!("veloqrs: [garmin] {key} did not follow its listing: {e}"),
        }
        match rezone_from_listing(engine, ride) {
            Ok(true) => changed += 1,
            Ok(false) => {}
            Err(e) => log::warn!("veloqrs: [garmin] {key} was not re-zoned: {e}"),
        }
    }
    changed
}

/// Give a row whose wall clock was guessed the offset Garmin's list now gives
/// for it. The row is the Garmin key's own, else the ride Garmin holds. A body
/// intervals.icu serves, and a wall clock the file or an earlier listing read,
/// are left as they are.
fn rezone_from_listing(
    engine: &mut PersistentEngine,
    listed: &ListedActivity,
) -> rusqlite::Result<bool> {
    let Some(offset) = listed_offset(listed) else {
        return Ok(false);
    };
    let key = garmin_source_key(listed.activity_id);
    let row = if engine.has_stored_activity(&key) {
        key
    } else {
        use rusqlite::OptionalExtension;
        let held: Option<String> = engine
            .db
            .query_row(
                "SELECT activity_id FROM ride_sources
                 WHERE kind = ?1 AND upstream_ref = ?2 AND gone_at IS NULL LIMIT 1",
                rusqlite::params![SourceKind::Garmin, listed.activity_id.to_string()],
                |r| r.get(0),
            )
            .optional()?;
        match held {
            Some(row) => row,
            None => return Ok(false),
        }
    };
    if crate::persistence::ride_supply::served(&engine.db, &row)? {
        return Ok(false);
    }
    let Some(held) = engine.get_activity_body(&row) else {
        return Ok(false);
    };
    let Ok(serde_json::Value::Object(mut raw)) = serde_json::from_str(&held) else {
        return Ok(false);
    };
    if !raw.contains_key(ride_zone::INFERRED_KEY) {
        return Ok(false);
    }
    let Some(start) = raw
        .get("start_date")
        .and_then(serde_json::Value::as_str)
        .and_then(|t| chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%dT%H:%M:%SZ").ok())
        .map(|t| t.and_utc().timestamp())
    else {
        return Ok(false);
    };
    let zone = ride_zone::ride_zone(start, None, Some(offset));
    raw.insert(
        "start_date_local".into(),
        chrono::DateTime::from_timestamp(start + zone.offset_secs, 0)
            .unwrap_or_default()
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string()
            .into(),
    );
    ride_zone::mark(&mut raw, zone);
    engine.restore_stored_body(
        &row,
        start + zone.offset_secs,
        &serde_json::Value::Object(raw).to_string(),
        None,
    )?;
    Ok(true)
}

/// [`follow_listed_into`] on the library open at `install`.
pub fn follow_listed(install: u64, listed: &[&ListedActivity]) -> usize {
    crate::persistence::with_persistent_engine_for(install, |e| follow_listed_into(e, listed))
        .unwrap_or(0)
}

/// Store the original of one listed activity in the library open at
/// `install`, and queue section detection for a new row with a track.
///
/// The original is always kept, as the intervals.icu pass keeps every one.
/// `offer_upload` says the athlete's upload reads it back, so a new ride is
/// offered to it.
///
/// The decode runs before the engine is taken, so the lock is held for the
/// writes alone.
pub fn ingest_original(
    install: u64,
    listed: &ListedActivity,
    fit: &[u8],
    offer_upload: bool,
) -> Result<Ingested, IngestError> {
    ingest_original_in_batch(install, listed, fit, offer_upload, true)
}

/// [`ingest_original`] for a caller storing a batch of rides, which passes
/// `finish` false and calls [`finish_batch`] over the keys it stored when the
/// batch ends.
pub fn ingest_original_in_batch(
    install: u64,
    listed: &ListedActivity,
    fit: &[u8],
    offer_upload: bool,
    finish: bool,
) -> Result<Ingested, IngestError> {
    let key = garmin_source_key(listed.activity_id);
    let stored =
        crate::persistence::with_persistent_engine_for(install, |e| e.has_stored_activity(&key))
            .ok_or(IngestError::EngineClosed)?;
    if stored {
        return Ok(Ingested::AlreadyStored);
    }
    let prepared = prepare(listed, fit);
    let ingested = crate::persistence::with_persistent_engine_for(install, |e| {
        let kept = Kept::Table {
            source: SourceKind::Garmin,
        };
        if let Some(linked) = placed_original(e, &prepared, fit, listed.activity_id) {
            return linked;
        }
        let ingested = settle(e, &key, kept, fit, prepared)?;
        if finish && matches!(ingested, Ingested::Stored { .. }) {
            finish_batch(e, std::slice::from_ref(&key));
        }
        Ok::<_, IngestError>(ingested)
    })
    .ok_or(IngestError::EngineClosed)??;
    if offer_upload
        && matches!(ingested, Ingested::Stored { .. })
        && let Some(athlete) = crate::net::sync::signed_in_athlete()
    {
        crate::net::upload_recording::offer_garmin_originals(install, &athlete, &mut false);
    }
    if ingested == (Ingested::Stored { tracked: true }) {
        use crate::persistence::sections::conditioning;
        conditioning::note_stored_for(install, 1);
        conditioning::condition_pending();
    }
    Ok(ingested)
}

#[cfg(test)]
mod tests;
