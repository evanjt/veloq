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
    /// The engine would not store the row.
    Storage(String),
    /// The engine this was started on has closed.
    EngineClosed,
}

impl std::fmt::Display for IngestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            IngestError::Fit(e) => write!(f, "the original did not decode: {e}"),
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

/// The wall clock minus UTC in seconds from a list entry's two start times.
fn listed_offset(listed: &ListedActivity) -> Option<i64> {
    let parse = |text: &str| {
        chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M:%S")
            .ok()
            .map(|t| t.and_utc().timestamp())
    };
    Some(parse(listed.start_time_local.as_deref()?)? - parse(listed.start_time_gmt.as_deref()?)?)
}

/// The intervals.icu activity body the row is stored with. A figure neither
/// the file nor the list entry gives is left out, never written as zero. A
/// file with no list entry behind it is named by its sport. The recording
/// device is named by the file's `file_id`, when the file carries one.
fn body_of(
    key: &str,
    sport: &str,
    activity: &FitActivity,
    listed: Option<&ListedActivity>,
    stream_types: &[String],
) -> FfiActivityBody {
    let offset = activity
        .utc_offset_secs
        .or_else(|| listed.and_then(listed_offset))
        .unwrap_or(0);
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
    if prepared.sport == "WeightTraining" {
        prepared.watch_lift = crate::fit::parse::parse_fit_watch_lift(fit).unwrap_or_else(|e| {
            log::warn!(
                "veloqrs: [garmin] the lift {} names was not read: {e}",
                prepared.key
            );
            None
        });
    }
    Ok(prepared)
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
        None => listed
            .and_then(|l| l.activity_type.as_ref())
            .and_then(|kind| crate::sport::listed_fit(&kind.type_key))
            .map_or((None, activity.sub_sport), |(sport, sub)| {
                (Some(sport), Some(sub))
            }),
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
                return Err(IngestError::Storage(format!(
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
    let body = body_of(&key, sport, activity, listed, &stream_types);
    let start_wall = body.date as i64;
    let identity = FileRide {
        start_unix: activity.start_unix,
        offset_secs: start_wall - activity.start_unix,
        sport: sport_number,
        sub_sport,
        device_serial: activity.serial_number,
        created_unix: activity.time_created,
        elapsed_secs: activity.totals.elapsed_secs.map(|s| s.round() as i64),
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
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileRide {
    pub start_unix: i64,
    /// The file's wall clock against UTC, zero when it carries none.
    pub offset_secs: i64,
    pub sport: Option<u8>,
    pub sub_sport: Option<u8>,
    pub device_serial: Option<u64>,
    pub created_unix: Option<i64>,
    /// The seconds the file says the ride lasted on the clock.
    pub elapsed_secs: Option<i64>,
}

impl FileRide {
    /// The identity the stored row of this file is compared by, the same
    /// whether the file was decoded or peeked.
    pub fn identity(&self) -> RideIdentity {
        RideIdentity {
            device_serial: self.device_serial,
            created_unix: self.created_unix,
            start_local: self.start_unix + self.offset_secs,
            start_utc: Some(self.start_unix),
            sport: crate::sport::from_fit(self.sport, self.sub_sport).to_string(),
            elapsed_secs: self.elapsed_secs,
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
/// The curves, the fitness series and the ride's scores are not worked out
/// here: they fold in every ride, so a caller storing a batch calls
/// [`finish_batch`] once after it.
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
/// whole batch: each ride's scores, against the thresholds every file of the
/// batch has recorded by now, then the local curves and the fitness series,
/// which fold in every ride and so grow with the library.
///
/// A batch of one is a push or a swap; a window of rides or a whole import is
/// one batch.
pub fn finish_batch(engine: &mut PersistentEngine, keys: &[String]) {
    #[cfg(test)]
    FINISHED_BATCHES.with(|n| n.set(n.get() + 1));
    for key in keys {
        if let Err(e) = engine.settle_ride_metrics(key) {
            log::warn!("veloqrs: [garmin] metrics of {key} not worked out: {e}");
        }
    }
    if let Err(e) = crate::persistence::fitness::curves_local::refresh(
        &engine.db,
        crate::persistence::streams::wall_now_seconds(),
    ) {
        log::warn!(
            "veloqrs: [garmin] curves after a batch of {} not worked out: {e}",
            keys.len()
        );
    }
    if let Err(e) = crate::persistence::fitness::fitness_series::refresh(
        &engine.db,
        &crate::persistence::wellness::today_iso(),
    ) {
        log::warn!(
            "veloqrs: [garmin] fitness after a batch of {} not worked out: {e}",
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
/// is held under, whatever their starts, unless the library already holds the
/// file itself.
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
        (placed, None) => placed,
    }
}

/// The row of the finished session a file names, when the library stores it.
fn named_row(
    engine: &PersistentEngine,
    prepared: &Result<Prepared, IngestError>,
) -> Option<String> {
    let lift = prepared.as_ref().ok()?.watch_lift.as_ref()?;
    engine
        .row_of_finished_session(&lift.session_id)
        .unwrap_or_else(|e| {
            log::warn!(
                "veloqrs: [garmin] the row of the session {} was not read: {e}",
                lift.session_id
            );
            None
        })
}

/// A file whose ride the library holds as the row `row`: no row is stored.
/// `known_as` is the kind and reference the file's source is recorded under.
/// The file becomes that row's original when it keeps none, or when it holds
/// every message and field the kept one does and more. A file and a kept one
/// that each hold something the other lacks are both kept.
///
/// A row that holds no track and no series takes the file's, so the ride is not
/// owed a download of what the athlete has just handed over, when the file's
/// record count is the server's. The intervals of a stored body address the
/// server's samples and the last of them ends at its record count, so a file
/// with any other count is not that recording and its series stay owed. With no
/// interval body there is no count to contradict, and the file is taken; an
/// interval body that arrives later is held against it.
pub fn link_to_row(
    engine: &mut PersistentEngine,
    row: &str,
    source: SourceKind,
    fit: &[u8],
    prepared: &Result<Prepared, IngestError>,
    known_as: (SourceKind, &str),
) -> Result<Ingested, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    // A file that did not decode names no format; it is kept only when its
    // header says it is a FIT file.
    let format = match prepared {
        Ok(prepared) => Some(prepared.format),
        Err(_) => crate::fit::file_type(fit).map(|_| "fit"),
    };
    if let Some(format) = format {
        crate::persistence::originals::keep_fuller(
            &engine.db,
            row,
            source,
            format,
            fit,
            chrono::Utc::now().timestamp(),
        )
        .map_err(storage)?;
    }
    let account = ride_sources::account_for(&engine.db, known_as.0).map_err(storage)?;
    ride_sources::record(
        &engine.db,
        row,
        known_as.0,
        &account,
        known_as.1,
        chrono::Utc::now().timestamp(),
    )
    .map_err(storage)?;
    if let Ok(prepared) = prepared
        && supply_series(engine, row, prepared, Origin::from(source))
        && let Some(laps) = &prepared.laps
        && let Err(e) =
            engine.store_file_laps(row, laps, file_records_of(prepared), Origin::from(source))
    {
        log::warn!("veloqrs: [garmin] laps of {row} not kept: {e}");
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

/// Store the track and series of a file for the row that holds the same ride,
/// when the row has none and the file's record count is the server's. The
/// check is recorded on the row either way. A failure is logged: the row stays
/// as it was and the download stays owed. True when the row's series are now
/// the file's.
fn supply_series(
    engine: &mut PersistentEngine,
    row: &str,
    prepared: &Prepared,
    origin: Origin,
) -> bool {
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
    if check.mismatched() {
        log::info!(
            "veloqrs: [garmin] the file of {row} holds {file_records} records and the server {}, so its series stay owed",
            server_records.unwrap_or_default()
        );
    } else {
        let series = FileSeries {
            streams: &prepared.streams,
            clock: &prepared.clock,
            origin,
        };
        match engine.store_file_series_for_row(row, &prepared.coords, &series) {
            Ok(stored) => check.supplied = stored,
            Err(e) => log::warn!("veloqrs: [garmin] the file's series of {row} not stored: {e}"),
        }
    }
    // A row whose track a file supplied earlier keeps that mark.
    check.supplied |= engine
        .file_track_check(row)
        .is_some_and(|earlier| earlier.supplied);
    if let Err(e) = engine.record_file_track_check(row, &check) {
        log::warn!("veloqrs: [garmin] the file check of {row} not recorded: {e}");
    }
    check.supplied
}

fn file_records_of(prepared: &Prepared) -> u32 {
    u32::try_from(prepared.samples).unwrap_or(u32::MAX)
}

/// A Garmin original placed by the door. A ride the library holds under its
/// Garmin id is already stored. A ride another row holds by identity is that
/// row's, which keeps its key and gains the Garmin id. A row intervals.icu
/// holds, whether it names the Garmin id or matches by identity, or no row at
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
        Placed::Same(row) => {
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

/// Whether intervals.icu holds the row `row`. A failed read is taken as held,
/// which stores the original and leaves the pairing to the Garmin link.
fn held_by_intervals(engine: &PersistentEngine, row: &str) -> bool {
    ride_door::held_by(&engine.db, row, SourceKind::Intervals).unwrap_or_else(|e| {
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
        Err(e @ (IngestError::Fit(_) | IngestError::Storage(_))) => {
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
    keep: bool,
    listed: &ListedActivity,
    fit: &[u8],
) -> Result<Ingested, IngestError> {
    let key = garmin_source_key(listed.activity_id);
    if engine.has_stored_activity(&key) {
        return Ok(Ingested::AlreadyStored);
    }
    let kept = if keep {
        Kept::Table {
            source: SourceKind::Garmin,
        }
    } else {
        Kept::Nowhere {
            source: SourceKind::Garmin,
        }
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

/// Store the original of one listed activity in the library open at
/// `install`, and queue section detection for a new row with a track.
///
/// The original is kept only when `keep_for_upload` is set, which is the case
/// for an upload that reads it back. Otherwise nothing is kept.
///
/// The decode runs before the engine is taken, so the lock is held for the
/// writes alone.
pub fn ingest_original(
    install: u64,
    listed: &ListedActivity,
    fit: &[u8],
    keep_for_upload: bool,
) -> Result<Ingested, IngestError> {
    ingest_original_in_batch(install, listed, fit, keep_for_upload, true)
}

/// [`ingest_original`] for a caller storing a batch of rides, which passes
/// `finish` false and calls [`finish_batch`] over the keys it stored when the
/// batch ends.
pub fn ingest_original_in_batch(
    install: u64,
    listed: &ListedActivity,
    fit: &[u8],
    keep_for_upload: bool,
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
        let kept = if keep_for_upload {
            Kept::Table {
                source: SourceKind::Garmin,
            }
        } else {
            Kept::Nowhere {
                source: SourceKind::Garmin,
            }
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
    if keep_for_upload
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
