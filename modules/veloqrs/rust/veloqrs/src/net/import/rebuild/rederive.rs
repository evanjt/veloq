//! The parts of a stored ride written again by the current code, from what
//! the phone keeps.
//!
//! `ride_parts` records the derivation version each part was written under.
//! A part below its current version was written by code that would now write
//! something else from the same source, and this pass writes it again with no
//! request to any server:
//!
//! - **From the kept original.** A ride whose parts were read from its kept
//!   original, with an original that passes its digest, is decoded once, and
//!   each part below its version that the original's source gave is written
//!   again: the track, every series the file holds, the laps.
//! - **From the series as served.** Series or a track intervals.icu gave,
//!   stored in the exact form, are the values it served, so they are read and
//!   written again through the current codec, every value bit for bit equal.
//! - **From the file the server holds.** Series intervals.icu gave that were
//!   stored rounded to a fixed scale per kind, before the exact form, are
//!   written at the precision of the ride's kept original, where the file
//!   holds the server's record count and each series rounds, sample for
//!   sample, to what is stored. A series the server computes, or one that
//!   differs anywhere, stays as stored.
//! - **Left as is.** Anything else is not written, and the part records the
//!   version it was looked at under, so the ride is met once a version. An
//!   original that fails its digest is noted for the repair pass by the read.
//!
//! Figures and zones Veloq worked out are settled again for the batch's rides
//! by [`finish_batch`]. What the athlete gave is never written: the body
//! intervals.icu served, the name, notes and effort, corrections and edits. A
//! ride read from a file keeps its body, which gains only a series kind the
//! file now gives and its `stream_types` did not name, and, for a format that
//! records no timer, the moving time and average speed the decoder measures
//! from the samples.

use crate::net::garmin::ingest::{Prepared, finish_batch};
use crate::net::import::repair::parts_from_original;
use crate::net::types::StreamDto;
use crate::persistence::codec;
use crate::persistence::derivation;
use crate::persistence::file_track_checks::{FileTrackCheck, server_records_of};
use crate::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunKey, RunOutcome,
    record_keyed_job_run_items,
};
use crate::persistence::ride_parts::{self, Part, Stamped};
use crate::persistence::{Origin, PersistentEngine};
use rusqlite::{OptionalExtension, params};

/// What one batch did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Batch {
    /// Rides with a part written again.
    pub changed: Vec<String>,
    /// Rides looked at with nothing to write them from.
    pub left: Vec<String>,
    /// Rides a storage error left owed, which the next run meets again.
    pub failed: Vec<String>,
    /// Kept originals read and decoded.
    pub decoded: u32,
    /// Served rides left as they are because the kept file holds another
    /// record count than the server's series.
    pub counts_differ: u32,
    /// Rounded served series left as stored because only the server computes
    /// them, so no file holds their values.
    pub server_series: u32,
    /// The last key looked at, the cursor of the next batch.
    pub last: Option<String>,
}

impl Batch {
    fn add(&mut self, other: Batch) {
        self.changed.extend(other.changed);
        self.left.extend(other.left);
        self.failed.extend(other.failed);
        self.decoded += other.decoded;
        self.counts_differ += other.counts_differ;
        self.server_series += other.server_series;
    }
}

/// What one ride's look did.
#[derive(Default)]
struct Looked {
    /// A part was written again.
    wrote: bool,
    /// Its figures and zones are owed a settle.
    settle: bool,
    /// The kept file holds another record count than the server's series.
    counts_differ: bool,
    /// Rounded served series left because only the server computes them.
    server_series: u32,
}

/// What names the kept original a decode was made from: its digest, source and
/// format.
type Stamp = (Vec<u8>, String, String);

fn stamp_of(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<Option<Stamp>> {
    conn.prepare_cached("SELECT sha256, source, format FROM ride_originals WHERE activity_id = ?1")?
        .query_row([key], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()
}

/// Originals decoded on a reader before the library lock is taken, each with
/// the stamp of the row it came from.
#[derive(Default)]
pub(crate) struct Ahead(std::collections::HashMap<String, (Stamp, Prepared)>);

#[cfg(test)]
thread_local! {
    /// Decodes made at the write, where the lock is held.
    pub(crate) static DECODED_AT_WRITE: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

impl Ahead {
    /// The decode made ahead when the original is the one it came from, else
    /// a decode now.
    fn take_or_decode(
        &mut self,
        conn: &rusqlite::Connection,
        key: &str,
    ) -> rusqlite::Result<Option<Prepared>> {
        if let Some((stamp, prepared)) = self.0.remove(key)
            && stamp_of(conn, key)?.as_ref() == Some(&stamp)
        {
            return Ok(Some(prepared));
        }
        #[cfg(test)]
        DECODED_AT_WRITE.with(|n| n.set(n.get() + 1));
        super::prepared_original(conn, key)
    }
}

/// Whether the walk of `key` will decode its kept original.
fn decodes(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<bool> {
    let owed = owed_parts(conn, key)?;
    if !has_original(conn, key)? {
        return Ok(false);
    }
    if parts_from_original(conn, key)? {
        let source = Origin::from(super::source_of(conn, key));
        return Ok([Part::Track, Part::Series, Part::Laps]
            .into_iter()
            .any(|part| owes(&owed, part, source)));
    }
    if !owes(&owed, Part::Series, Origin::INTERVALS) {
        return Ok(false);
    }
    let mut kinds =
        conn.prepare_cached("SELECT data FROM activity_streams WHERE activity_id = ?1")?;
    let mut rows = kinds.query_map([key], |r| r.get::<_, Vec<u8>>(0))?;
    rows.try_fold(false, |any, blob| {
        Ok(any || !codec::series_blob_is_exact(&blob?))
    })
}

/// Decode, on `conn`, the kept originals of `keys` that the walk will decode.
/// An original that does not decode is left to the walk, which notes it.
pub(crate) fn decode_ahead(conn: &rusqlite::Connection, keys: &[String]) -> Ahead {
    let mut ahead = Ahead::default();
    for key in keys {
        let Ok(true) = decodes(conn, key) else {
            continue;
        };
        let Ok(Some(stamp)) = stamp_of(conn, key) else {
            continue;
        };
        if let Ok(Some(prepared)) = super::prepared_original(conn, key) {
            ahead.0.insert(key.clone(), (stamp, prepared));
        }
    }
    ahead
}

/// The parts of `key` below their current version.
fn owed_parts(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<Vec<Stamped>> {
    Ok(ride_parts::origins_of(conn, key)?
        .into_iter()
        .filter(|stamped| stamped.derivation < derivation::current(stamped.part))
        .collect())
}

fn owes(owed: &[Stamped], part: Part, origin: Origin) -> bool {
    owed.iter()
        .any(|stamped| stamped.part == part && stamped.origin == origin)
}

fn has_original(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<bool> {
    conn.prepare_cached("SELECT EXISTS (SELECT 1 FROM ride_originals WHERE activity_id = ?1)")?
        .query_row([key], |row| row.get(0))
}

/// The point count of the ride's stored track, `None` when it has none.
fn stored_points(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<Option<usize>> {
    let points: Option<i64> = conn
        .prepare_cached("SELECT point_count FROM gps_tracks WHERE activity_id = ?1")?
        .query_row([key], |row| row.get(0))
        .optional()?;
    Ok(points.and_then(|n| usize::try_from(n).ok()))
}

/// Look at one ride, and write what is owed and can be written.
fn rederive_ride(
    engine: &mut PersistentEngine,
    key: &str,
    decoded: &mut u32,
    ahead: &mut Ahead,
    run_key: &RunKey,
) -> rusqlite::Result<Looked> {
    let owed = owed_parts(&engine.db, key)?;
    let mut looked = Looked::default();
    if parts_from_original(&engine.db, key)? && has_original(&engine.db, key)? {
        let source = Origin::from(super::source_of(&engine.db, key));
        let zones_owed = owes(&owed, Part::Zones, Origin::Veloq);
        if zones_owed
            || [Part::Track, Part::Series, Part::Laps]
                .into_iter()
                .any(|part| owes(&owed, part, source))
        {
            *decoded += 1;
            if let Some(prepared) = ahead.take_or_decode(&engine.db, key)? {
                looked.wrote |= from_original(engine, key, &prepared, source, &owed)?;
                looked.wrote |= remeasure(engine, key, &prepared, run_key)?;
                if zones_owed {
                    keep_thresholds(engine, key, &prepared);
                }
            }
        }
    }
    if owes(&owed, Part::Track, Origin::INTERVALS) {
        looked.wrote |= served_track(engine, key)?;
    }
    if owes(&owed, Part::Series, Origin::INTERVALS) {
        if served_series(engine, key)? {
            looked.wrote = true;
        } else if has_original(&engine.db, key)? && !parts_from_original(&engine.db, key)? {
            let wrote = served_from_file(engine, key, decoded, &mut looked, ahead)?;
            looked.wrote |= wrote;
        }
    }
    looked.settle = looked.wrote || owes(&owed, Part::Zones, Origin::Veloq);
    Ok(looked)
}

/// Keep the thresholds the original states for its own day, as its first
/// import did, so a library pulled in an order that dropped some of them reads
/// each past ride against the figure its file gave. The settle that follows
/// bins the zones against them.
fn keep_thresholds(engine: &PersistentEngine, key: &str, prepared: &Prepared) {
    use crate::persistence::fitness::sport_settings::{file_figure_source, record_file_thresholds};
    let Some(found) = &prepared.thresholds else {
        return;
    };
    let holder = super::source_of(&engine.db, key);
    if holder.is_health_store() {
        return;
    }
    // A removed source's figures were forgotten on purpose.
    let figures = file_figure_source(holder);
    if crate::persistence::library_sources::is_removed(&engine.db, figures).unwrap_or(false) {
        return;
    }
    if let Err(e) = record_file_thresholds(
        &engine.db,
        holder,
        &prepared.sport,
        prepared.start_wall,
        found,
    ) {
        log::warn!("veloqrs: [rederive] thresholds of {key} not kept: {e}");
    }
}

/// Write the parts the original's `source` gave from the decoded original.
/// Series are written only where they address the samples the ride's series
/// are stored against: the file's track has the stored track's length, or
/// neither has one.
fn from_original(
    engine: &mut PersistentEngine,
    key: &str,
    prepared: &Prepared,
    source: Origin,
    owed: &[Stamped],
) -> rusqlite::Result<bool> {
    let mut wrote = false;
    if owes(owed, Part::Track, source) && !prepared.coords.is_empty() {
        engine.rederive_stored_track(key, &prepared.coords, &prepared.clock, source)?;
        wrote = true;
    }
    let file_points = (!prepared.coords.is_empty()).then_some(prepared.coords.len());
    if owes(owed, Part::Series, source)
        && stored_points(&engine.db, key)? == file_points
        && engine.rederive_stored_series(key, &prepared.streams, source)?
    {
        name_stream_types(engine, key, &prepared.streams)?;
        wrote = true;
    }
    if owes(owed, Part::Laps, source)
        && let Some(laps) = &prepared.laps
    {
        let records = u32::try_from(prepared.samples).unwrap_or(u32::MAX);
        engine.store_file_laps(key, laps, records, source)?;
        wrote = true;
    }
    Ok(wrote)
}

/// The formats that record no timer, so the decoder measures a ride's moving
/// time from its samples.
const MEASURED_FORMATS: [&str; 3] = ["gpx", "tcx", "health"];

/// The body keys the decoder measures from the samples of a ride read from
/// one of [`MEASURED_FORMATS`]: the moving time, and the average speed over
/// it.
const MEASURED_KEYS: [&str; 3] = ["moving_time", "average_speed", "total_elevation_gain"];

/// The formats whose distance the decoder measures from the file's points.
/// A file that gives none leaves the stored one, which an index may have
/// given.
const DISTANCE_FORMATS: [&str; 2] = ["gpx", "tcx"];

/// Give a ride read from a format with no timer the moving time, average
/// speed and distance the current decoder measures from its original, or none
/// when the samples hold nothing to measure from. A body intervals.icu served
/// is not written. False when nothing changed.
fn remeasure(
    engine: &mut PersistentEngine,
    key: &str,
    prepared: &Prepared,
    run_key: &RunKey,
) -> rusqlite::Result<bool> {
    if !MEASURED_FORMATS.contains(&prepared.format) {
        return Ok(false);
    }
    if ride_parts::origins_of(&engine.db, key)?
        .iter()
        .any(|stamped| stamped.part == Part::ServerFigures)
    {
        return Ok(false);
    }
    let Ok(serde_json::Value::Object(measured)) = serde_json::from_str(&prepared.body.raw) else {
        return Ok(false);
    };
    let mut keys = MEASURED_KEYS.to_vec();
    if DISTANCE_FORMATS.contains(&prepared.format) && measured.contains_key("distance") {
        keys.push("distance");
    }
    engine.rewrite_measured_figures(key, &measured, &keys, run_key)
}

/// Name in the body's `stream_types` every kind of `streams` it does not name
/// yet, leaving every other key as it is. A body intervals.icu served is not
/// written.
fn name_stream_types(
    engine: &mut PersistentEngine,
    key: &str,
    streams: &[StreamDto],
) -> rusqlite::Result<()> {
    if ride_parts::origins_of(&engine.db, key)?
        .iter()
        .any(|stamped| stamped.part == Part::ServerFigures)
    {
        return Ok(());
    }
    let stored: Option<(i64, String)> = engine
        .db
        .query_row(
            "SELECT date, raw FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((date, raw)) = stored else {
        return Ok(());
    };
    let Ok(serde_json::Value::Object(mut body)) = serde_json::from_str(&raw) else {
        return Ok(());
    };
    let Some(types) = body
        .entry("stream_types")
        .or_insert_with(|| serde_json::Value::Array(Vec::new()))
        .as_array_mut()
    else {
        return Ok(());
    };
    let before = types.len();
    for stream in streams {
        if !types.iter().any(|t| *t == *stream.kind) {
            types.push(stream.kind.clone().into());
        }
    }
    if types.len() == before {
        return Ok(());
    }
    engine.restore_stored_body(
        key,
        date,
        &serde_json::Value::Object(body).to_string(),
        None,
    )
}

/// Write a served track stored in the exact form through the current codec.
/// False when it is stored in an older form or does not decode.
fn served_track(engine: &mut PersistentEngine, key: &str) -> rusqlite::Result<bool> {
    let blob: Option<Vec<u8>> = engine
        .db
        .query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .optional()?;
    if !blob.as_deref().is_some_and(codec::track_blob_is_exact) {
        return Ok(false);
    }
    let Some(points) = engine.get_gps_track(key).filter(|p| !p.is_empty()) else {
        return Ok(false);
    };
    engine.rederive_stored_track(key, &points, &[], Origin::INTERVALS)?;
    Ok(true)
}

/// Write served series stored in the exact form through the current codec.
/// False when any of the ride's series is stored in an older form or does not
/// decode, since its values may not be the ones served.
fn served_series(engine: &mut PersistentEngine, key: &str) -> rusqlite::Result<bool> {
    let rows: Vec<(String, Vec<u8>)> = engine
        .db
        .prepare_cached("SELECT kind, data FROM activity_streams WHERE activity_id = ?1")?
        .query_map(params![key], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    if rows.is_empty() {
        return Ok(false);
    }
    let mut series = Vec::with_capacity(rows.len());
    for (kind, blob) in rows {
        if !codec::series_blob_is_exact(&blob) {
            return Ok(false);
        }
        let stream = if let Some(lists) = codec::decode_list_series(&blob) {
            StreamDto {
                kind,
                data: Vec::new(),
                data2: None,
                lists: Some(lists),
            }
        } else if let Some(data) = codec::decode_series(&blob) {
            StreamDto {
                kind,
                data,
                data2: None,
                lists: None,
            }
        } else {
            return Ok(false);
        };
        series.push(stream);
    }
    engine.rederive_stored_series(key, &series, Origin::INTERVALS)
}

/// The series whose served values are the recorded ones a file holds, so a
/// file's series of that kind can stand for the served one. Every other kind
/// the server works out itself (`velocity_smooth` is smoothed from the
/// recorded speed, `grade_smooth`, `ga_velocity` and `w_bal` are computed),
/// and a file's series of the same name is not its value.
const RECORDED: [&str; 7] = [
    "time",
    "heartrate",
    "watts",
    "cadence",
    "altitude",
    "distance",
    "temp",
];

/// The record count the server holds for a ride: where the last interval of
/// its stored body ends, else the length of its stored `time`.
fn server_records(engine: &PersistentEngine, key: &str) -> rusqlite::Result<Option<u32>> {
    if let Some(records) = engine
        .get_interval_body(key)?
        .as_deref()
        .and_then(server_records_of)
    {
        return Ok(Some(records));
    }
    let samples: Option<i64> = engine
        .db
        .prepare_cached(
            "SELECT sample_count FROM activity_streams WHERE activity_id = ?1 AND kind = 'time'",
        )?
        .query_row([key], |r| r.get(0))
        .optional()?;
    Ok(match samples {
        Some(n) => u32::try_from(n).ok(),
        None => crate::persistence::activity::pooled::time_stream(&engine.db, key)
            .and_then(|times| u32::try_from(times.len()).ok()),
    })
}

/// Whether every sample of `file`, rounded at `scale`, is the stored sample.
fn rounds_to(file: &[Option<f64>], stored: &[Option<f64>], scale: f64) -> bool {
    file.len() == stored.len()
        && file.iter().zip(stored).all(|(file, stored)| {
            match (file.filter(|v| v.is_finite()), stored) {
                (None, None) => true,
                (Some(file), Some(stored)) => (file * scale).round() == (stored * scale).round(),
                _ => false,
            }
        })
}

/// Write a served ride's rounded series from its kept original. The file's
/// record count is checked against the server's and recorded on the ride; a
/// count that differs writes nothing. Where they agree, each rounded series
/// the file holds is written at the file's precision when the file's values
/// round to the stored ones at every sample. The series take the current
/// version only when every rounded series was written or is one the file
/// cannot give. False when nothing was written.
fn served_from_file(
    engine: &mut PersistentEngine,
    key: &str,
    decoded: &mut u32,
    looked: &mut Looked,
    ahead: &mut Ahead,
) -> rusqlite::Result<bool> {
    let rounded: Vec<(String, Vec<u8>)> = engine
        .db
        .prepare_cached("SELECT kind, data FROM activity_streams WHERE activity_id = ?1")?
        .query_map(params![key], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
        })?
        .filter(|row| !matches!(row, Ok((_, blob)) if codec::series_blob_is_exact(blob)))
        .collect::<rusqlite::Result<_>>()?;
    if rounded.is_empty() {
        return Ok(false);
    }
    *decoded += 1;
    let Some(prepared) = ahead.take_or_decode(&engine.db, key)? else {
        return Ok(false);
    };
    // A ride whose track a file supplied earlier keeps that mark.
    let check = FileTrackCheck {
        file_records: u32::try_from(prepared.samples).unwrap_or(u32::MAX),
        server_records: server_records(engine, key)?,
        supplied: engine
            .file_track_check(key)
            .is_some_and(|earlier| earlier.supplied),
    };
    engine.record_file_track_check(key, &check)?;
    if check.server_records.is_none() {
        return Ok(false);
    }
    if check.mismatched() {
        looked.counts_differ = true;
        return Ok(false);
    }
    let file_points = (!prepared.coords.is_empty()).then_some(prepared.coords.len());
    if stored_points(&engine.db, key)? != file_points {
        return Ok(false);
    }
    let mut written = Vec::new();
    let mut settled = true;
    for (kind, blob) in rounded {
        if !RECORDED.contains(&kind.as_str()) {
            looked.server_series += 1;
            continue;
        }
        let Some(file) = prepared
            .streams
            .iter()
            .find(|s| s.kind == kind && s.lists.is_none())
        else {
            continue;
        };
        let agrees = codec::rounded_series_scale(&blob)
            .zip(codec::decode_series(&blob))
            .is_some_and(|(scale, stored)| rounds_to(&file.data, &stored, scale));
        if agrees {
            written.push(file.clone());
        } else {
            settled = false;
        }
    }
    if settled {
        if written.is_empty() {
            ride_parts::stamp_now(&engine.db, key, Part::Series, Origin::INTERVALS)?;
            return Ok(false);
        }
        return engine.rederive_stored_series(key, &written, Origin::INTERVALS);
    }
    let mut wrote = false;
    for series in &written {
        wrote |= engine.restore_stored_series(key, series)?;
    }
    Ok(wrote)
}

/// The next batch of rides after `after`.
pub(crate) fn batch_keys(conn: &rusqlite::Connection, after: &str, limit: usize) -> Vec<String> {
    ride_parts::below_current(conn, after, limit).unwrap_or_else(|e| {
        log::warn!("veloqrs: [rederive] the rides were not listed: {e}");
        Vec::new()
    })
}

/// Look at the next batch of rides after `after`.
#[cfg(test)]
pub(crate) fn rederive_batch(
    engine: &mut PersistentEngine,
    after: &str,
    limit: usize,
    run_key: &RunKey,
) -> Batch {
    let keys = batch_keys(&engine.db, after, limit);
    let ahead = decode_ahead(&engine.db, &keys);
    rederive_keys(engine, keys, ahead, run_key)
}

/// Write what is owed to `keys`, from the originals decoded `ahead`. The
/// figures it re-measures name `run_key`.
pub(crate) fn rederive_keys(
    engine: &mut PersistentEngine,
    keys: Vec<String>,
    mut ahead: Ahead,
    run_key: &RunKey,
) -> Batch {
    let mut out = Batch::default();
    let mut settle = Vec::new();
    for key in keys {
        out.last = Some(key.clone());
        match rederive_ride(engine, &key, &mut out.decoded, &mut ahead, run_key) {
            Ok(looked) => {
                out.counts_differ += u32::from(looked.counts_differ);
                out.server_series += looked.server_series;
                if looked.wrote {
                    out.changed.push(key.clone());
                } else {
                    out.left.push(key.clone());
                }
                if looked.settle {
                    settle.push(key.clone());
                }
            }
            Err(e) => {
                log::warn!("veloqrs: [rederive] {key} was not written: {e}");
                out.failed.push(key.clone());
                continue;
            }
        }
        if let Err(e) = ride_parts::mark_looked(&engine.db, &key) {
            log::warn!("veloqrs: [rederive] {key} was not marked: {e}");
        }
    }
    if !settle.is_empty() {
        // A settle that finds the figures as stored stamps them at the current
        // version; one that cannot score the ride leaves them as marked above.
        finish_batch(engine, &settle);
    }
    out
}

/// Every batch from the start, summed.
#[cfg(test)]
pub(crate) fn rederive_all(engine: &mut PersistentEngine, limit: usize) -> Batch {
    let mut total = Batch::default();
    let mut after = String::new();
    let run_key = RunKey::mint();
    loop {
        let batch = rederive_batch(engine, &after, limit, &run_key);
        let Some(last) = batch.last.clone() else {
            break;
        };
        total.add(batch);
        after = last;
    }
    total.last = Some(after).filter(|a| !a.is_empty());
    total
}

/// Rides per engine hold.
const BATCH: usize = 25;

pub(super) static RUNNING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// The parts the running pass set out to bring current.
static TOTAL: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// Whether the athlete paused the pass, until a resume or the next launch.
static PAUSED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whether the pass is writing parts again now.
pub(crate) fn running() -> bool {
    RUNNING.load(std::sync::atomic::Ordering::SeqCst)
}

/// The parts the running pass set out to bring current, `None` while none runs.
pub(crate) fn running_total() -> Option<u32> {
    running().then(|| TOTAL.load(std::sync::atomic::Ordering::SeqCst))
}

/// Whether the athlete has paused the pass in this process.
pub(crate) fn paused() -> bool {
    PAUSED.load(std::sync::atomic::Ordering::SeqCst)
}

/// The setting that records the athlete's pause of this pass, so it lasts
/// across launches until they resume.
pub const REDERIVE_HOLD_KEY: &str = "__rederive_held";

/// Whether the athlete has paused the pass: the stored hold, or a pause just
/// asked for in this process.
pub(crate) fn paused_on(conn: &rusqlite::Connection) -> bool {
    paused() || crate::net::backfill_pass::hold_stored(conn, REDERIVE_HOLD_KEY).unwrap_or(false)
}

/// Drop the process flag a pause set, as a relaunch does.
#[cfg(test)]
pub(crate) fn clear_pause_flag_for_test() {
    PAUSED.store(false, std::sync::atomic::Ordering::SeqCst);
}

/// Stop the pass at its next batch boundary and store the hold. The rides
/// already looked at are marked, so a resume lists only what is still owed.
pub fn pause_pass() {
    PAUSED.store(true, std::sync::atomic::Ordering::SeqCst);
    crate::net::backfill_pass::store_hold_in_engine(REDERIVE_HOLD_KEY, "Rederive");
    log::info!("[Rederive] pass paused until resumed");
}

/// The pause, recorded on `conn`, for a caller that already holds the
/// library's connection.
pub(crate) fn pause_pass_on(conn: &rusqlite::Connection) {
    PAUSED.store(true, std::sync::atomic::Ordering::SeqCst);
    if crate::net::backfill_pass::store_hold(conn, REDERIVE_HOLD_KEY).is_err() {
        log::warn!(
            "[Rederive] the pause could not be recorded, so the next launch may start again"
        );
    }
}

/// Lift the athlete's pause and start the pass again.
pub fn resume_pass() -> crate::persistence::start::FfiStartOutcome {
    let _ = crate::error::with_engine(|e| {
        crate::net::backfill_pass::lift_hold(&e.db, REDERIVE_HOLD_KEY)
    });
    PAUSED.store(false, std::sync::atomic::Ordering::SeqCst);
    log::info!("[Rederive] pass resumed");
    start_pass()
}

/// The lift of the pause, on `conn`, then the start.
pub(crate) fn resume_pass_on(
    conn: &rusqlite::Connection,
) -> crate::persistence::start::FfiStartOutcome {
    let _ = crate::net::backfill_pass::lift_hold(conn, REDERIVE_HOLD_KEY);
    PAUSED.store(false, std::sync::atomic::Ordering::SeqCst);
    log::info!("[Rederive] pass resumed");
    start_pass()
}

/// Whether a start is answered before it claims the slot: nothing owed, or
/// the athlete's stored pause.
pub(crate) fn start_gate(
    conn: &rusqlite::Connection,
) -> Option<crate::persistence::start::FfiStartOutcome> {
    use crate::persistence::start::FfiStartOutcome;
    match ride_parts::below_current_count(conn) {
        Ok(0) => Some(FfiStartOutcome::NotOwed),
        Ok(_) if paused_on(conn) => Some(FfiStartOutcome::Held),
        Ok(_) => None,
        Err(_) => Some(FfiStartOutcome::NotReady),
    }
}

/// Write again, on a thread of its own and a batch at a time, the parts stored
/// under an older derivation version. It reads only what is stored and asks
/// no server, so it needs no credential; with nothing owed it costs one query
/// and no thread, so it is safe to ask at every open. A pass the athlete
/// paused answers held until a resume.
pub fn start_pass() -> crate::persistence::start::FfiStartOutcome {
    use crate::persistence::start::FfiStartOutcome;
    use std::sync::atomic::Ordering;
    match crate::error::with_reader(start_gate) {
        Ok(Some(answer)) => return answer,
        Ok(None) => {}
        Err(_) => return FfiStartOutcome::NotReady,
    }
    let owed = match crate::error::with_reader(ride_parts::below_current_count) {
        Ok(Ok(owed)) => owed,
        _ => return FfiStartOutcome::NotReady,
    };
    let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) else {
        return FfiStartOutcome::Busy;
    };
    TOTAL.store(u32::try_from(owed).unwrap_or(u32::MAX), Ordering::SeqCst);
    let install = crate::persistence::engine_install();
    // Minted now, so every figure the pass writes names the run it records.
    let run_key = RunKey::mint();
    crate::threads::spawn_named("veloq-rederive", move || {
        let _slot = slot;
        let _mark = crate::persistence::job_now::begin(
            crate::persistence::job_runs::BackgroundJob::PartRederive,
        );
        let started_at = crate::persistence::attempts::now_ms();
        let mut after = String::new();
        let mut total = Batch::default();
        let mut paused = false;
        loop {
            if PAUSED.load(Ordering::SeqCst) {
                paused = true;
                break;
            }
            // Decode on a reader; the lock only rechecks each original and writes.
            let keys = match crate::error::with_reader(|conn| {
                let keys = batch_keys(conn, &after, BATCH);
                let ahead = decode_ahead(conn, &keys);
                (keys, ahead)
            }) {
                Ok(read) => read,
                Err(_) => break,
            };
            let (keys, ahead) = keys;
            let Some(batch) = crate::persistence::with_persistent_engine_for(install, |engine| {
                rederive_keys(engine, keys, ahead, &run_key)
            }) else {
                break;
            };
            let Some(last) = batch.last.clone() else {
                break;
            };
            total.add(batch);
            after = last;
            crate::persistence::yield_to_waiters();
        }
        let changed = total.changed.len();
        log::info!(
            "veloqrs: [rederive] {changed} rides written, {} left, {} left for a file with another record count, {} rounded series only the server computes",
            total.left.len(),
            total.counts_differ,
            total.server_series
        );
        crate::persistence::with_persistent_engine_for(install, |engine| {
            record_run(
                &engine.db,
                &run_key,
                paused,
                &total.changed,
                &total.left,
                &total.failed,
                started_at,
            );
        });
        if changed > 0 {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
    });
    FfiStartOutcome::Started
}

/// Record a pass that wrote the activities `changed`, left those in `left` for
/// a file it could not use and failed on those in `failed`, or that the athlete
/// paused, with each activity it named.
pub(crate) fn record_run(
    conn: &rusqlite::Connection,
    key: &RunKey,
    paused: bool,
    changed: &[String],
    left: &[String],
    failed: &[String],
    started_at: i64,
) {
    let items: Vec<RunItem> = changed
        .iter()
        .map(|key| RunItem::activity(RunItemRole::Changed, key.as_str()))
        .chain(left.iter().map(|key| {
            RunItem::activity(RunItemRole::Skipped, key.as_str())
                .with_reason(FfiRunEnd::OutOfReach.token())
        }))
        .chain(failed.iter().map(|key| {
            RunItem::activity(RunItemRole::Failed, key.as_str()).with_reason(
                FfiRunEnd::error(crate::persistence::job_failures::FfiJobFailureReason::Other)
                    .token(),
            )
        }))
        .collect();
    let count = |keys: &[String]| u32::try_from(keys.len()).unwrap_or(u32::MAX);
    let (changed, left, failed) = (count(changed), count(left), count(failed));
    record_keyed_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::PartRederive,
            finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
            outcome: if paused {
                RunOutcome::Paused
            } else if failed == 0 {
                RunOutcome::Complete
            } else {
                RunOutcome::Partial
            },
            handled: changed + left + failed,
            added: 0,
            changed,
            retired: 0,
            failed,
            ended_because: Some(if paused {
                FfiRunEnd::Stopped
            } else if failed > 0 {
                FfiRunEnd::error(crate::persistence::job_failures::FfiJobFailureReason::Other)
            } else if left > 0 {
                FfiRunEnd::OutOfReach
            } else {
                FfiRunEnd::Finished
            }),
            // An activity with nothing to write it from is out of reach, not owed;
            // a storage error leaves it for the next pass.
            left: Some(failed),
        },
        Some(started_at),
        key,
        &items,
    );
}
