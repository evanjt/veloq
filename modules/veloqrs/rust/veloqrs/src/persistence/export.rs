//! Bulk GPX export: stream GPS tracks from SQLite directly into a ZIP file.
//!
//! Processes one activity at a time - peak memory is ~1 track regardless of
//! total activity count. Avoids the OOM crash from holding all GPX strings
//! in the JS heap.

use std::io::Write;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use rusqlite::{OpenFlags, OptionalExtension, Result as SqlResult};

use super::PersistentEngine;
use crate::GpsPoint;
use crate::fit::recording::{FfiRecordingFit, reading};
use crate::fit::strength::{HeartRateSample, SetKind, StrengthSession, WrittenSet};
use crate::persistence::line_simplify::METRES_PER_DEGREE;
use crate::persistence::seal::ride_fit::body_utc_offset_secs;
use crate::persistence::strength::pooled::exercise_sets;
use crate::persistence::strength::sessions::{athlete_weight_unit_on, finished_session_claiming};

pub(crate) mod strength;

/// A stored start as the athlete's wall clock, with no zone.
///
/// Sync stores `start_date_local`, a naive local time, as if it were UTC, so
/// the value is no instant. A trailing `Z` would claim one and move every ride
/// by the athlete's offset in whatever reads the file.
pub(crate) fn wall_clock(ts: i64) -> Option<String> {
    chrono::DateTime::from_timestamp(ts, 0).map(|dt| dt.format("%Y-%m-%dT%H:%M:%S").to_string())
}

/// The release that wrote an export. The release audit holds the crate version
/// to the app's, so this is the version the athlete sees in the app.
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// What an export says about itself: what wrote it, when, from which source,
/// in which units and under which privacy radius. A file that leaves the
/// device carries its own provenance, since nothing else travels with it.
struct ExportStamp {
    /// UTC, unlike the ride times, because this one is an instant.
    exported_at: String,
    privacy_radius_m: Option<f64>,
}

impl ExportStamp {
    fn now(trim: Option<&PrivacyTrim>) -> Self {
        ExportStamp {
            exported_at: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string(),
            privacy_radius_m: trim.map(|t| t.radius_m),
        }
    }

    /// What one GPX file says of itself: the export time, and the radius when
    /// the trim shortened this track.
    fn for_track(&self, shortened: bool) -> GpxStamp<'_> {
        GpxStamp {
            exported_at: &self.exported_at,
            trimmed_by_m: self.privacy_radius_m.filter(|_| shortened),
        }
    }
}

/// The provenance one GPX file carries.
struct GpxStamp<'a> {
    exported_at: &'a str,
    /// The privacy radius, present only when it shortened this track.
    trimmed_by_m: Option<f64>,
}

/// The track an export writes and whether the trim shortened it, or `None`
/// when the trim leaves too little to be a track. A non-finite fix the trim
/// drops on the way does not count as shortening.
fn trim_for_export(
    trim: Option<&PrivacyTrim>,
    points: Vec<GpsPoint>,
) -> Option<(Vec<GpsPoint>, bool)> {
    let Some(trim) = trim else {
        return Some((points, false));
    };
    let finite = points.iter().filter(|p| is_finite_point(p)).count();
    trim.apply(&points).map(|kept| {
        let shortened = kept.len() < finite;
        (kept, shortened)
    })
}

/// What a run the athlete stopped answers with. A stop is not a failure, so
/// the bindings carry it as its own variant rather than this text.
pub const JOB_CANCELLED: &str = "Cancelled before it finished";

/// How far a running export has got, and whether it was asked to stop. The
/// export thread writes the counts and reads the latch, the polling thread
/// does the reverse, so all three are atomics rather than a field on the
/// result nobody can see until the end.
///
/// `visited` moves for every stored track the writer takes, written or
/// skipped, because `total` counts every stored track. The result says which
/// were left out and why.
#[derive(Default)]
pub struct BulkExportProgress {
    visited: AtomicU32,
    total: AtomicU32,
    cancelled: AtomicBool,
    /// A check the writer runs before each unit of work, answering why the
    /// run must stop, or `None` to go on.
    guard: std::sync::OnceLock<StopGuard>,
}

/// Answers why a run must stop now, `None` while it may go on.
pub type StopGuard = Box<dyn Fn() -> Option<String> + Send + Sync>;

impl BulkExportProgress {
    /// Install the check a writer runs before each unit of work. Set once;
    /// a second call is ignored.
    pub fn set_guard(&self, guard: StopGuard) {
        let _ = self.guard.set(guard);
    }

    /// Why the run must stop before its next unit of work: [`JOB_CANCELLED`]
    /// when asked to, or the guard's reason.
    pub(crate) fn stop_reason(&self) -> Option<String> {
        if self.cancelled() {
            return Some(JOB_CANCELLED.to_string());
        }
        self.guard.get().and_then(|guard| guard())
    }

    /// Ask the writer to stop before its next track. The track in hand is
    /// finished first, then the partial file is removed.
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }

    pub(crate) fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    /// Tracks visited so far, and how many the export expects to visit.
    pub fn read(&self) -> (u32, u32) {
        (
            self.visited.load(Ordering::Relaxed),
            self.total.load(Ordering::Relaxed),
        )
    }

    /// One more stored track taken, whatever became of it.
    pub(crate) fn visit(&self) {
        self.visited.fetch_add(1, Ordering::Relaxed);
    }

    /// Set how many units the run expects to visit.
    pub(crate) fn set_total(&self, total: u32) {
        self.total.store(total, Ordering::Relaxed);
    }
}

/// A GPX file ready to share: the name to save it under and its XML.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct GpxFile {
    pub filename: String,
    pub content: String,
}

/// The sport written for a track that carries none.
const UNKNOWN_SPORT: &str = "Unknown";

/// The part of a file name taken from an activity's name: letters and digits
/// of any script, `-` and `_`, everything else an underscore, at most 60
/// characters.
fn gpx_file_stem(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(60)
        .collect()
}

/// The one GPX file a single share writes, from points already trimmed for
/// privacy.
fn gpx_file_from_points(
    name: &str,
    sport: Option<&str>,
    time: Option<&str>,
    points: &[GpsPoint],
    stamp: &GpxStamp,
) -> GpxFile {
    GpxFile {
        filename: format!("{}.gpx", gpx_file_stem(name)),
        content: generate_gpx(name, sport, time, points, stamp),
    }
}

/// The GPX file for one shared track with the configured export privacy trim
/// applied, or `None` when the trim leaves too little to be a track. An
/// unreadable trim is an error, and no file is made.
pub(crate) fn single_gpx_file_from(
    conn: &rusqlite::Connection,
    name: &str,
    sport: Option<&str>,
    time: Option<&str>,
    points: &[GpsPoint],
) -> Result<Option<GpxFile>, String> {
    let finite: Vec<GpsPoint> = points
        .iter()
        .filter(|p| is_finite_point(p))
        .cloned()
        .collect();
    if finite.is_empty() {
        return Ok(None);
    }
    let trim = PrivacyTrim::from_connection(conn)?;
    let stamp = ExportStamp::now(trim.as_ref());
    let Some((kept, shortened)) = trim_for_export(trim.as_ref(), finite) else {
        return Ok(None);
    };
    Ok(Some(gpx_file_from_points(
        name,
        sport,
        time,
        &kept,
        &stamp.for_track(shortened),
    )))
}

/// A stored section's line and the name it is shown under. A section no
/// athlete named is shown under the section word.
fn section_line_and_name(
    conn: &rusqlite::Connection,
    section_id: &str,
) -> Result<(String, Vec<GpsPoint>), String> {
    let line = crate::persistence::sections::geometry::stored_line(conn, section_id)?;
    let name = crate::persistence::sections::naming::pooled::section_name(conn, section_id)
        .filter(|n| !n.is_empty())
        .unwrap_or_else(super::get_section_word);
    Ok((name, line))
}

/// A route's representative track and the name the route is shown under, or
/// `None` when the route has no track.
fn route_line_and_name(
    conn: &rusqlite::Connection,
    group_id: &str,
) -> Option<(String, Vec<GpsPoint>)> {
    use crate::persistence::routes::pooled as routes;

    let track = routes::representative_route(conn, group_id)?;
    let name = routes::route_names_for(conn, &[group_id])
        .remove(group_id)
        .unwrap_or_else(super::get_route_word);
    Some((name, track))
}

/// The GPX file for a stored section's line, read by its id with its elevation
/// and the name it is shown under, through the same privacy trim as any shared
/// track.
pub(crate) fn section_gpx_file_from(
    conn: &rusqlite::Connection,
    section_id: &str,
    sport: Option<&str>,
) -> Result<Option<GpxFile>, String> {
    let (name, line) = section_line_and_name(conn, section_id)?;
    single_gpx_file_from(conn, &name, sport, None, &line)
}

/// The GPX file for a route's representative track, read by the route's id
/// with its elevation and the name the route is shown under, through the same
/// privacy trim as any shared track.
pub(crate) fn route_gpx_file_from(
    conn: &rusqlite::Connection,
    group_id: &str,
    sport: Option<&str>,
) -> Result<Option<GpxFile>, String> {
    let Some((name, track)) = route_line_and_name(conn, group_id) else {
        return Ok(None);
    };
    single_gpx_file_from(conn, &name, sport, None, &track)
}

/// What asking for one activity's GPX file came to.
#[derive(Debug, Clone)]
pub(crate) enum ActivityGpx {
    /// The file, shortened by the export privacy trim when one is set.
    Ready(GpxFile),
    /// The activity has no stored track with a usable point.
    NoTrack,
    /// The activity has a track and the trim leaves too little of it.
    TrimmedAway,
}

/// The GPX file for one stored activity, read by its id: its track with the
/// elevation of each point, its name, sport and start, through the same
/// privacy trim as the bulk export.
pub(crate) fn activity_gpx_file_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<ActivityGpx, String> {
    let Some(points) = crate::persistence::activities::pooled::recorded_track(conn, activity_id)
    else {
        return Ok(ActivityGpx::NoTrack);
    };
    if !points.iter().any(is_finite_point) {
        return Ok(ActivityGpx::NoTrack);
    }
    let (name, sport, date) = conn
        .query_row(
            "SELECT name, sport_type, date FROM activity_metrics WHERE activity_id = ?1",
            [activity_id],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<i64>>(2)?,
                ))
            },
        )
        .optional()
        .map_err(|e| format!("Query failed: {}", e))?
        .unwrap_or((None, None, None));
    let name = name.unwrap_or_else(|| activity_id.to_string());
    let time = date.and_then(wall_clock);
    Ok(
        match single_gpx_file_from(conn, &name, sport.as_deref(), time.as_deref(), &points)? {
            Some(file) => ActivityGpx::Ready(file),
            None => ActivityGpx::TrimmedAway,
        },
    )
}

/// A FIT course file ready to share.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FitCourseFile {
    pub filename: String,
    #[serde(with = "crate::remote::bytes")]
    pub content: Vec<u8>,
}

/// The FIT course for one shared line with the configured export privacy trim
/// applied, or `None` when the trim leaves too little to be a line. An
/// unreadable trim is an error, and no file is made.
fn fit_course_file_from(
    conn: &rusqlite::Connection,
    name: &str,
    sport: Option<&str>,
    points: &[GpsPoint],
) -> Result<Option<FitCourseFile>, String> {
    let finite: Vec<GpsPoint> = points
        .iter()
        .filter(|p| is_finite_point(p))
        .cloned()
        .collect();
    let trim = PrivacyTrim::from_connection(conn)?;
    let Some((kept, _)) = trim_for_export(trim.as_ref(), finite) else {
        return Ok(None);
    };
    let course = crate::fit::course::CourseLine {
        name,
        sport,
        points: &kept,
        start_unix: chrono::Utc::now().timestamp(),
    };
    Ok(course.to_fit().map(|content| FitCourseFile {
        filename: format!("{}.fit", gpx_file_stem(name)),
        content,
    }))
}

/// The FIT course for a stored section's line, read by its id.
pub(crate) fn section_fit_course_from(
    conn: &rusqlite::Connection,
    section_id: &str,
    sport: Option<&str>,
) -> Result<Option<FitCourseFile>, String> {
    let (name, line) = section_line_and_name(conn, section_id)?;
    fit_course_file_from(conn, &name, sport, &line)
}

/// The FIT course for a route's representative track, read by the route's id.
pub(crate) fn route_fit_course_from(
    conn: &rusqlite::Connection,
    group_id: &str,
    sport: Option<&str>,
) -> Result<Option<FitCourseFile>, String> {
    let Some((name, track)) = route_line_and_name(conn, group_id) else {
        return Ok(None);
    };
    fit_course_file_from(conn, &name, sport, &track)
}

/// What asking for one activity's FIT file came to.
#[derive(Debug, Clone)]
pub(crate) enum ActivityFit {
    /// The file, shortened by the export privacy trim when one is set.
    Ready(FitCourseFile),
    /// The library holds no samples for the activity to write.
    NoRows,
    /// The activity has a track and the trim leaves too little of it.
    TrimmedAway,
}

/// Whether a sample carries a position. A latitude or longitude of exactly
/// zero is no fix, as the recording writer reads it.
fn sample_has_fix(lat: f64, lng: f64) -> bool {
    lat.is_finite() && lng.is_finite() && lat != 0.0 && lng != 0.0
}

/// Whether any sample of the recording has a position.
fn has_fix(recording: &FfiRecordingFit) -> bool {
    let streams = &recording.streams;
    streams
        .latitude
        .iter()
        .zip(&streams.longitude)
        .any(|(&lat, &lng)| sample_has_fix(lat, lng))
}

/// The recording shortened at both ends by the privacy trim, or `None` when too
/// little of its track is left. The cut is by sample, the first and the last
/// that lie outside the radius, so the file keeps every sensor reading of the
/// samples it keeps. Time and distance restart at the first kept sample and
/// the start moves with it. Laps are dropped from a shortened recording,
/// because their summaries cover the samples that were cut. A recording with
/// no positions has no start to hide and is returned as it is.
fn trim_recording(
    trim: &PrivacyTrim,
    mut recording: crate::fit::recording::FfiRecordingFit,
) -> Option<(crate::fit::recording::FfiRecordingFit, bool)> {
    let streams = &recording.streams;
    let fixes: Vec<usize> = (0..streams.latitude.len())
        .filter(|&i| sample_has_fix(streams.latitude[i], streams.longitude[i]))
        .collect();
    if fixes.is_empty() {
        return Some((recording, false));
    }
    let at = |i: usize| (streams.latitude[i], streams.longitude[i]);
    let (start, end) = trim.centres(at(fixes[0]), at(fixes[fixes.len() - 1]));
    let outside = |i: usize, (lat, lng): (f64, f64)| {
        let (here_lat, here_lng) = at(i);
        super::haversine_distance_meters(here_lat, here_lng, lat, lng) > trim.radius_m
    };
    let first = fixes.iter().copied().find(|&i| outside(i, start))?;
    let last = fixes.iter().copied().rfind(|&i| outside(i, end))?;
    let kept_fixes = fixes
        .iter()
        .filter(|&&i| (first..=last).contains(&i))
        .count();
    if kept_fixes < MIN_EXPORTABLE_POINTS {
        return None;
    }
    let total = streams.time.len();
    if first == 0 && last + 1 >= total {
        return Some((recording, false));
    }

    // A column a ride has no reading for is stored empty, and stays empty.
    fn cut<T: Clone>(column: &mut Vec<T>, first: usize, last: usize) {
        *column = column
            .get(first..=last.min(column.len().saturating_sub(1)))
            .map(<[T]>::to_vec)
            .unwrap_or_default();
    }
    let streams = &mut recording.streams;
    let origin_time = streams.time[first];
    let origin_distance = streams.distance.get(first).copied().unwrap_or(0.0);
    cut(&mut streams.time, first, last);
    cut(&mut streams.latitude, first, last);
    cut(&mut streams.longitude, first, last);
    cut(&mut streams.altitude, first, last);
    cut(&mut streams.heartrate, first, last);
    cut(&mut streams.cadence, first, last);
    cut(&mut streams.speed, first, last);
    cut(&mut streams.distance, first, last);
    cut(&mut streams.power, first, last);
    if origin_time.is_finite() {
        streams.time.iter_mut().for_each(|t| *t -= origin_time);
        recording.start_unix_millis += origin_time * 1000.0;
    }
    if origin_distance.is_finite() {
        streams
            .distance
            .iter_mut()
            .for_each(|d| *d -= origin_distance);
    }
    recording.laps.clear();
    Some((recording, true))
}

/// The sets `activity_id` holds, as the strength writer takes them, or `None` when it holds
/// none. A finished phone session that claims the activity is the source, so its rests are
/// written; otherwise the stored sets are, with the athlete's corrected exercise. A stored set
/// with no start time follows the one before it, by duration.
fn activity_strength(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<StrengthSession>, String> {
    let failed = |e: rusqlite::Error| format!("Query failed: {}", e);
    let unit = athlete_weight_unit_on(conn).map_err(failed)?;
    if let Some(session) = finished_session_claiming(conn, activity_id).map_err(failed)? {
        let written = session.fit_session(unit);
        if !written.sets.is_empty() {
            return Ok(Some(written));
        }
    }
    let stored = exercise_sets(conn, activity_id).map_err(failed)?;
    let Some(start) = activity_start_unix(conn, activity_id)
        .map_err(failed)?
        .or_else(|| stored.iter().find_map(|s| s.start_time))
    else {
        return Ok(None);
    };
    let mut next = 0u32;
    let sets: Vec<WrittenSet> = stored
        .into_iter()
        .map(|set| {
            let start_offset_secs = set.start_time.map_or(next, |at| {
                u32::try_from((at - start).max(0)).unwrap_or(u32::MAX)
            });
            let duration_secs = set.duration_secs.unwrap_or(0.0).max(0.0);
            next = start_offset_secs.saturating_add(duration_secs.round() as u32);
            let rest = set.set_type == crate::fit::STORED_REST;
            WrittenSet {
                kind: if rest { SetKind::Rest } else { SetKind::Active },
                category: (!rest).then_some(set.exercise_category),
                name: set.exercise_name,
                repetitions: set.repetitions,
                weight_kg: set.weight_kg,
                start_offset_secs,
                duration_secs,
            }
        })
        .collect();
    Ok((!sets.is_empty()).then_some(StrengthSession {
        start_unix: start,
        sets,
        heart_rate: Vec::new(),
        weight_unit: unit,
    }))
}

/// The activity's start in UTC, from its activities row or else its metrics row. Both store
/// the wall clock read as UTC, which the body's offset takes back.
fn activity_start_unix(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> rusqlite::Result<Option<i64>> {
    let mut start = None;
    for sql in [
        "SELECT start_date FROM activities WHERE id = ?1",
        "SELECT date FROM activity_metrics WHERE activity_id = ?1",
    ] {
        start = conn
            .query_row(sql, [activity_id], |row| row.get::<_, Option<i64>>(0))
            .optional()?
            .flatten();
        if start.is_some() {
            break;
        }
    }
    let body: Option<String> = conn
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [activity_id],
            |row| row.get(0),
        )
        .optional()?;
    let offset = body.as_deref().and_then(body_utc_offset_secs).unwrap_or(0);
    Ok(start.map(|start| start - offset))
}

/// The strength file of an activity with no track. The recording's heart rate stream is the
/// file's when it holds a reading; a session's own readings stand in until then.
fn trackless_strength_fit(mut strength: StrengthSession, recording: &FfiRecordingFit) -> Vec<u8> {
    let began = (recording.start_unix_millis / 1000.0).floor() as i64 - strength.start_unix;
    let streams = &recording.streams;
    let heart_rate: Vec<HeartRateSample> = streams
        .time
        .iter()
        .zip(&streams.heartrate)
        .filter_map(|(time, bpm)| {
            let bpm = reading(Some(bpm))?.round().clamp(1.0, 254.0) as u8;
            let offset = (began + time.floor() as i64).max(0);
            Some(HeartRateSample {
                offset_secs: u32::try_from(offset).unwrap_or(u32::MAX),
                bpm,
            })
        })
        .collect();
    if !heart_rate.is_empty() {
        strength.heart_rate = heart_rate;
    }
    strength.to_fit()
}

/// The FIT file for one stored activity, written from the same rows and the
/// same writer as the file a sealed pack carries, through the same export
/// privacy trim as the GPX file. An activity with sets carries them: in its
/// recording's file when that holds a track, else in a strength file. `NoRows`
/// for a key the library holds neither samples nor sets for.
pub(crate) fn activity_fit_file_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<ActivityFit, String> {
    let recording = crate::persistence::seal::ride_bytes::activity_recording_of(conn, activity_id)
        .map_err(|e| format!("Query failed: {}", e))?;
    let strength = activity_strength(conn, activity_id)?;
    let (recording, cut) = match (recording, PrivacyTrim::from_connection(conn)?) {
        (None, _) if strength.is_none() => return Ok(ActivityFit::NoRows),
        (None, _) => (None, false),
        (Some(recording), None) => (Some(recording), false),
        (Some(recording), Some(trim)) => match trim_recording(&trim, recording) {
            Some((recording, cut)) => (Some(recording), cut),
            None => return Ok(ActivityFit::TrimmedAway),
        },
    };
    let name = activity_name(conn, activity_id)?.unwrap_or_else(|| activity_id.to_string());
    // A kept FIT original is the file as the device wrote it. It is exported as it is unless the
    // privacy trim cut the track, and then only the rebuilt, trimmed file is safe to hand out.
    let content = match kept_fit_original(conn, activity_id) {
        Some(original) if !cut => original,
        _ => match (recording, strength) {
            (Some(recording), Some(strength)) if !has_fix(&recording) => {
                trackless_strength_fit(strength, &recording)
            }
            (Some(recording), strength) => recording.to_fit_with_sets(strength.as_ref()),
            (None, Some(strength)) => strength.to_fit(),
            (None, None) => return Ok(ActivityFit::NoRows),
        },
    };
    Ok(ActivityFit::Ready(FitCourseFile {
        filename: format!("{}.fit", gpx_file_stem(&name)),
        content,
    }))
}

/// The bytes of the original `activity_id` keeps when it is a FIT file that passes its digest.
fn kept_fit_original(conn: &rusqlite::Connection, activity_id: &str) -> Option<Vec<u8>> {
    let format: String = conn
        .query_row(
            "SELECT format FROM ride_originals WHERE activity_id = ?1",
            [activity_id],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten()?;
    if format != "fit" {
        return None;
    }
    super::originals::original_of(conn, activity_id)
        .ok()
        .flatten()
}

/// Which export files an activity can be written to, read from the rows the two writers read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ExportSources {
    /// The GPX writer has a finite point to write.
    pub has_gps_track: bool,
    /// The FIT writer has something to write: timed samples, with or without a track, or sets.
    pub has_samples: bool,
}

/// What the GPX and FIT exports of this activity would find, so a screen offers a format only
/// when the file exists and says why when it does not.
pub(crate) fn activity_export_sources(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> ExportSources {
    ExportSources {
        has_gps_track: crate::persistence::activities::pooled::gps_track(conn, activity_id)
            .is_some_and(|points| points.iter().any(is_finite_point)),
        has_samples: crate::persistence::seal::ride_bytes::activity_recording_of(conn, activity_id)
            .ok()
            .flatten()
            .is_some()
            || activity_strength(conn, activity_id)
                .ok()
                .flatten()
                .is_some(),
    }
}

/// The name an activity is shown under, from its metrics row or else its
/// activities row.
fn activity_name(conn: &rusqlite::Connection, activity_id: &str) -> Result<Option<String>, String> {
    for sql in [
        "SELECT name FROM activity_metrics WHERE activity_id = ?1",
        "SELECT name FROM activities WHERE id = ?1",
    ] {
        let found = conn
            .query_row(sql, [activity_id], |row| row.get::<_, Option<String>>(0))
            .optional()
            .map_err(|e| format!("Query failed: {}", e))?
            .flatten()
            .filter(|n| !n.is_empty());
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

/// Generate GPX 1.1 XML for a single activity. A missing sport is written as
/// `Unknown`, and a point's elevation is written when it is finite.
///
/// The metadata `<time>` stays the ride's start: the points carry no time of
/// their own, so it is the only date a reader gets for the track. The export
/// time goes in the metadata description instead.
fn generate_gpx(
    name: &str,
    sport: Option<&str>,
    time: Option<&str>,
    points: &[GpsPoint],
    stamp: &GpxStamp,
) -> String {
    let escaped_name = escape_xml(name);
    let escaped_sport = escape_xml(sport.unwrap_or(UNKNOWN_SPORT));

    let mut gpx = String::with_capacity(points.len() * 80 + 500);
    gpx.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    gpx.push_str(&format!(
        "<gpx version=\"1.1\" creator=\"Veloq {}\"\n",
        escape_xml(APP_VERSION)
    ));
    gpx.push_str("  xmlns=\"http://www.topografix.com/GPX/1/1\"\n");
    gpx.push_str("  xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"\n");
    gpx.push_str("  xsi:schemaLocation=\"http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd\">\n");
    gpx.push_str("  <metadata>\n");
    gpx.push_str(&format!("    <name>{}</name>\n", escaped_name));
    gpx.push_str(&format!(
        "    <desc>Exported {}</desc>\n",
        escape_xml(stamp.exported_at)
    ));
    if let Some(t) = time {
        gpx.push_str(&format!("    <time>{}</time>\n", escape_xml(t)));
    }
    gpx.push_str("  </metadata>\n");
    gpx.push_str("  <trk>\n");
    gpx.push_str(&format!("    <name>{}</name>\n", escaped_name));
    if let Some(radius) = stamp.trimmed_by_m {
        gpx.push_str(&format!(
            "    <desc>Shortened at the ends by the {} m export privacy radius.</desc>\n",
            radius
        ));
    }
    gpx.push_str(&format!("    <type>{}</type>\n", escaped_sport));
    gpx.push_str("    <trkseg>\n");

    for p in points {
        if p.latitude.is_finite() && p.longitude.is_finite() {
            gpx.push_str(&format!(
                "      <trkpt lat=\"{:.6}\" lon=\"{:.6}\">\n",
                p.latitude, p.longitude
            ));
            if let Some(ele) = p.elevation.filter(|e| e.is_finite()) {
                gpx.push_str(&format!("        <ele>{}</ele>\n", ele));
            }
            gpx.push_str("      </trkpt>\n");
        }
    }

    gpx.push_str("    </trkseg>\n");
    gpx.push_str("  </trk>\n");
    gpx.push_str("</gpx>");

    gpx
}

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(test)]
mod gpx_writer_tests {
    use super::*;

    fn fix(lat: f64, lon: f64, ele: Option<f64>) -> GpsPoint {
        GpsPoint {
            latitude: lat,
            longitude: lon,
            elevation: ele,
        }
    }

    const WHOLE: GpxStamp = GpxStamp {
        exported_at: "2026-10-01T09:30:00Z",
        trimmed_by_m: None,
    };

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_whole_track_carries_the_export_time_and_no_trim_note() {
        let gpx = generate_gpx("Ride", None, None, &[fix(1.0, 2.0, None)], &WHOLE);
        assert!(
            gpx.contains("<desc>Exported 2026-10-01T09:30:00Z</desc>"),
            "{gpx}"
        );
        assert_eq!(gpx.matches("<desc>").count(), 1, "{gpx}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_shortened_track_names_the_radius_that_shortened_it() {
        let stamp = GpxStamp {
            trimmed_by_m: Some(250.0),
            ..WHOLE
        };
        let gpx = generate_gpx("Ride", None, None, &[fix(1.0, 2.0, None)], &stamp);
        assert!(gpx.contains("the 250 m export privacy radius"), "{gpx}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn coordinates_are_written_to_six_places() {
        let gpx = generate_gpx(
            "Ride",
            Some("Ride"),
            None,
            &[fix(46.51963400000001, 6.632273, None)],
            &WHOLE,
        );
        assert!(gpx.contains("lat=\"46.519634\" lon=\"6.632273\""), "{gpx}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_missing_sport_is_written_as_unknown() {
        let gpx = generate_gpx("Ride", None, None, &[fix(1.0, 2.0, None)], &WHOLE);
        assert!(gpx.contains("<type>Unknown</type>"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn elevation_is_written_when_a_point_carries_it() {
        let gpx = generate_gpx(
            "Ride",
            Some("Ride"),
            None,
            &[fix(1.0, 2.0, Some(35.5)), fix(1.1, 2.1, None)],
            &WHOLE,
        );
        assert_eq!(gpx.matches("<ele>35.5</ele>").count(), 1);
        assert_eq!(gpx.matches("<ele>").count(), 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_non_finite_elevation_is_left_out() {
        let gpx = generate_gpx(
            "Ride",
            Some("Ride"),
            None,
            &[
                fix(1.0, 2.0, Some(f64::NAN)),
                fix(1.0, 2.0, Some(f64::INFINITY)),
            ],
            &WHOLE,
        );
        assert!(!gpx.contains("<ele>"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn non_finite_coordinates_are_dropped() {
        let gpx = generate_gpx(
            "Ride",
            Some("Ride"),
            None,
            &[
                fix(f64::NAN, 2.0, None),
                fix(1.0, f64::INFINITY, None),
                fix(3.0, 4.0, None),
            ],
            &WHOLE,
        );
        assert_eq!(gpx.matches("<trkpt").count(), 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn markup_in_name_sport_and_time_is_escaped() {
        let gpx = generate_gpx(
            "A & <B> \"C\" 'D'",
            Some("<Ride>"),
            Some("2026-01-01T10:00:00&"),
            &[],
            &WHOLE,
        );
        assert!(gpx.contains("<name>A &amp; &lt;B&gt; &quot;C&quot; &apos;D&apos;</name>"));
        assert!(gpx.contains("<type>&lt;Ride&gt;</type>"));
        assert!(gpx.contains("<time>2026-01-01T10:00:00&amp;</time>"));
        assert!(!gpx.contains("<B>"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_stem_keeps_letters_of_any_script() {
        assert_eq!(gpx_file_stem("朝のライド"), "朝のライド");
        assert_eq!(gpx_file_stem("a b/c.d"), "a_b_c_d");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_stem_is_at_most_sixty_characters() {
        assert_eq!(gpx_file_stem(&"x".repeat(100)).chars().count(), 60);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_single_file_is_named_for_the_ride_and_carries_its_track() {
        let file = gpx_file_from_points(
            "朝のライド",
            None,
            Some("2026-09-22T07:00:00"),
            &[fix(46.5, 6.6, None), fix(46.6, 6.7, None)],
            &WHOLE,
        );
        assert_eq!(file.filename, "朝のライド.gpx");
        assert!(file.content.contains("<time>2026-09-22T07:00:00</time>"));
        assert!(file.content.contains("<type>Unknown</type>"));
        assert_eq!(file.content.matches("<trkpt").count(), 2);
    }
}

// ============================================================================
// Clear rollback snapshot
// ============================================================================

/// Copy `source` into `dest` with `sqlite3_backup`, in one step.
///
/// The library is a WAL file, where a reader neither waits for a writer nor
/// blocks one. One step reads the whole file inside a single read
/// transaction, so the copy is a consistent snapshot as of its start and no
/// commit from another connection can restart it. Stepping in small
/// batches would let each commit restart the copy from the first page, so a
/// sync or a backfill committing faster than one pass would keep it from
/// finishing.
fn copy_in_one_step(
    source: &rusqlite::Connection,
    dest: &mut rusqlite::Connection,
) -> Result<(), String> {
    use rusqlite::backup::StepResult;

    let copy = rusqlite::backup::Backup::new(source, dest)
        .map_err(|e| format!("Failed to init backup: {}", e))?;
    match copy.step(-1).map_err(|e| format!("Backup failed: {}", e))? {
        StepResult::Done => Ok(()),
        other => Err(format!("Backup stopped before the end: {:?}", other)),
    }
}

/// Copy the database file to `dest_path` from a connection of its own.
///
/// The copy is one read of the whole library, held for its length under a
/// suspension hold, so a suspension waits for it and a copy asked for while
/// suspended does not start.
fn copy_database_snapshot(db_path: &str, dest_path: &str) -> Result<(), String> {
    let _read = super::suspension::begin_read()
        .ok_or_else(|| "The snapshot was refused while the engine is suspended".to_string())?;
    let source = rusqlite::Connection::open(db_path)
        .map_err(|e| format!("Failed to open backup source: {}", e))?;
    // A WAL read can still meet a transient busy, in recovery or when a
    // checkpoint resets the WAL index. Wait it out rather than failing the
    // copy.
    source
        .busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| format!("Failed to set backup busy timeout: {}", e))?;
    let mut dest = rusqlite::Connection::open(dest_path)
        .map_err(|e| format!("Failed to open backup destination: {}", e))?;
    copy_in_one_step(&source, &mut dest)
}

#[cfg(test)]
mod snapshot_copy_tests {
    use super::*;

    const ROWS: i64 = 2000;

    fn source_in(dir: &std::path::Path) -> rusqlite::Connection {
        let conn = rusqlite::Connection::open(dir.join("live.db")).unwrap();
        conn.pragma_update(None, "journal_mode", "WAL").unwrap();
        conn.execute_batch("CREATE TABLE bulk (id INTEGER PRIMARY KEY, blob BLOB)")
            .unwrap();
        // One commit for the whole fill: a commit per row is an fsync per row,
        // which on a real disk is most of a minute.
        let fill = conn.unchecked_transaction().unwrap();
        for _ in 0..ROWS {
            fill.execute("INSERT INTO bulk (blob) VALUES (zeroblob(4096))", [])
                .unwrap();
        }
        fill.commit().unwrap();
        conn
    }

    fn count(conn: &rusqlite::Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM bulk", [], |r| r.get(0))
            .unwrap()
    }

    /// Scenario: the app is suspended before a clear's rollback snapshot is
    /// copied, on a thread that is not the engine's own.
    /// Expected behaviour: the copy is refused and leaves no file, since a
    /// read of the whole library may not be open across the suspension.
    #[test]
    fn a_snapshot_is_refused_while_suspended() {
        use crate::persistence::suspension::{
            entered_background, prepare_for_suspension, resume_after_suspension,
        };
        let _guard = crate::test_globals::serial_global_state();
        let _tmp = crate::test_globals::init_global_engine("snapshot-suspension.db");
        let dir = tempfile::TempDir::new().unwrap();
        let _source = source_in(dir.path());
        let live = dir.path().join("live.db").to_str().unwrap().to_string();
        let copy = dir.path().join("copy.db");
        let copy_path = copy.to_str().unwrap().to_string();

        entered_background();
        assert!(prepare_for_suspension(std::time::Duration::from_secs(5)));
        let refused = {
            let (live, copy_path) = (live.clone(), copy_path.clone());
            std::thread::spawn(move || copy_database_snapshot(&live, &copy_path))
                .join()
                .unwrap()
        };
        resume_after_suspension();

        assert!(refused.is_err(), "the copy does not start while suspended");
        assert!(!copy.exists(), "a refused copy leaves nothing behind");
    }

    /// Scenario: a second connection commits in a loop for as long as the
    /// snapshot runs, as a sync or a backfill does.
    /// Expected behaviour: the snapshot finishes, is intact, and holds the
    /// rows the source had when the copy began.
    #[test]
    fn a_snapshot_finishes_beside_a_writer_that_never_stops() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::{Arc, mpsc};

        let dir = tempfile::TempDir::new().unwrap();
        let source = source_in(dir.path());
        let live = dir.path().join("live.db");
        let copy = dir.path().join("copy.db");
        let before = count(&source);
        source
            .execute_batch("CREATE TABLE small (n INTEGER)")
            .unwrap();

        let stop = Arc::new(AtomicBool::new(false));
        let writer = {
            let (live, stop) = (live.clone(), Arc::clone(&stop));
            std::thread::spawn(move || {
                let conn = rusqlite::Connection::open(live).unwrap();
                conn.busy_timeout(std::time::Duration::from_secs(5))
                    .unwrap();
                while !stop.load(Ordering::Relaxed) {
                    conn.execute("INSERT INTO small (n) VALUES (1)", [])
                        .unwrap();
                }
            })
        };

        let (tx, rx) = mpsc::channel();
        let (live_path, copy_path) = (
            live.to_str().unwrap().to_string(),
            copy.to_str().unwrap().to_string(),
        );
        std::thread::spawn(move || {
            tx.send(copy_database_snapshot(&live_path, &copy_path)).ok();
        });
        let result = rx.recv_timeout(std::time::Duration::from_secs(30));
        stop.store(true, Ordering::Relaxed);
        writer.join().unwrap();

        result.expect("the snapshot did not finish").unwrap();
        let copied = rusqlite::Connection::open(&copy).unwrap();
        assert_eq!(count(&copied), before);
        let integrity: String = copied
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
    }

    #[test]
    fn a_quiet_source_copies_whole() {
        let dir = tempfile::TempDir::new().unwrap();
        let source = source_in(dir.path());
        let mut dest = rusqlite::Connection::open(dir.path().join("copy.db")).unwrap();

        copy_in_one_step(&source, &mut dest).unwrap();

        assert_eq!(count(&dest), ROWS);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_database_copies() {
        let dir = tempfile::TempDir::new().unwrap();
        let source = rusqlite::Connection::open(dir.path().join("live.db")).unwrap();
        let mut dest = rusqlite::Connection::open(dir.path().join("copy.db")).unwrap();

        copy_in_one_step(&source, &mut dest).unwrap();
    }
}

impl PersistentEngine {
    /// Start the rollback snapshot of a destructive clear: an atomic SQLite
    /// copy on a background thread.
    ///
    /// The copy opens its own connection to the same file, so it never takes
    /// the engine lock: a 400-activity library takes over a second to copy,
    /// and on the calling thread that is a second of dropped frames. The copy
    /// is one step, a consistent snapshot that a commit landing mid-copy
    /// neither waits for nor restarts.
    pub fn clear_snapshot_background(&self, dest_path: &str) -> super::BackupHandle {
        let db_path = self.db_path.clone();
        let dest_path = dest_path.to_string();
        let (tx, rx) = std::sync::mpsc::channel();

        crate::threads::spawn_named("veloq-backup", move || {
            let result = copy_database_snapshot(&db_path, &dest_path);
            match &result {
                Ok(()) => log::info!("[snapshot] Database copied to {}", dest_path),
                Err(e) => log::error!("[snapshot] Copy to {} failed: {}", dest_path, e),
            }
            tx.send(result).ok();
        });

        super::BackupHandle { receiver: rx }
    }
}

/// Start the library export on a background thread, on a connection of its
/// own to the file at `db_path`, the way a bulk export runs. It reads nothing
/// from the engine, so it takes no engine lock. `progress` is the run's own
/// counters and stop latch, made by the caller.
pub fn library_export_background(
    db_path: String,
    options: super::library_export::LibraryExportOptions,
    sealing: Option<super::seal::Sealing>,
    dest_path: &str,
    progress: Arc<BulkExportProgress>,
) -> super::LibraryExportHandle {
    library_export_background_narrowed(
        db_path,
        options,
        super::library_export::RideNarrowing::default(),
        sealing,
        dest_path,
        progress,
    )
}

/// [`library_export_background`] keeping only the rides `narrowing` names.
pub fn library_export_background_narrowed(
    db_path: String,
    options: super::library_export::LibraryExportOptions,
    narrowing: super::library_export::RideNarrowing,
    sealing: Option<super::seal::Sealing>,
    dest_path: &str,
    progress: Arc<BulkExportProgress>,
) -> super::LibraryExportHandle {
    let dest_path = dest_path.to_string();
    let (tx, rx) = std::sync::mpsc::channel();

    crate::threads::spawn_named("veloq-export", move || {
        let result = open_export_connection(&db_path).and_then(|db| {
            super::library_export::write_library_export_narrowed(
                &db,
                &dest_path,
                options,
                &narrowing,
                sealing.as_ref(),
                &progress,
            )
        });
        match &result {
            Ok(written) => settle_found_originals(&db_path, written),
            Err(e) => log::error!("[LibraryExport] Export to {} failed: {}", dest_path, e),
        }
        tx.send(result).ok();
    });

    super::LibraryExportHandle { receiver: rx }
}

/// Mark the rides a finished export found with an unreadable original as
/// having lost it. The export reads through a read-only connection, so the
/// marks go through one of their own once the archive is written. The archive
/// is the athlete's either way, so a mark that cannot be written is logged and
/// the export still answers.
fn settle_found_originals(db_path: &str, written: &super::library_export::LibraryExportResult) {
    let found: Vec<String> = written
        .unreadable_originals
        .iter()
        .map(|ride| ride.key.clone())
        .collect();
    match super::seal::pack_run::open_run_connection(db_path) {
        Ok(conn) => super::originals::settle_after_run(&conn, &found, "LibraryExport"),
        Err(e) => log::warn!("veloqrs: [LibraryExport] Lost originals not marked: {e}"),
    }
}

/// A read-only connection for the export thread. The engine's own connection
/// stays free, and a write landing mid-export is waited out rather than
/// failing the export on a transient busy.
fn open_export_connection(db_path: &str) -> Result<rusqlite::Connection, String> {
    let db = rusqlite::Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_NO_MUTEX
            | OpenFlags::SQLITE_OPEN_URI,
    )
    .map_err(|e| format!("Failed to open export source: {}", e))?;
    db.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| format!("Failed to set export busy timeout: {}", e))?;
    Ok(db)
}

/// Where the athlete lives, and how much of a track around it never leaves the
/// device in an export.
///
/// A ride's first and last fix are the most repeated coordinates in a library,
/// so an export handed to a coach or attached to a support thread carries the
/// door. Trimming happens here and nowhere else: the stored track, the
/// reference triple and every `start_index` are untouched, so the detector's
/// output does not move and a section's geometry on the device is unchanged.
#[derive(Debug, Clone, Copy)]
pub struct PrivacyTrim {
    /// Where the athlete lives. `None` is a home that was chosen and is not
    /// held here, as after a restore: the trim then fails closed and cuts
    /// around where each track itself starts and stops.
    pub home: Option<(f64, f64)>,
    /// Metres. Zero is off, which is exactly the behaviour before this existed.
    pub radius_m: f64,
}

/// Fewer points than this is not a track, so the activity is named in the skip
/// ledger rather than exported as a degenerate one.
const MIN_EXPORTABLE_POINTS: usize = 2;

impl PrivacyTrim {
    /// The same trim, read through a connection, for a single export that
    /// takes no engine lock.
    pub fn from_connection(conn: &rusqlite::Connection) -> Result<Option<Self>, String> {
        Self::from_reader(|key| super::settings::setting_from(conn, key))
    }

    /// Reads the radius, then the home when the radius asks for a trim. A row
    /// that is absent, or a radius of zero, is no trim and reads no further.
    fn from_reader(
        read: impl Fn(&str) -> SqlResult<Option<String>>,
    ) -> Result<Option<Self>, String> {
        let number = |key: &str| -> Result<Option<f64>, String> {
            let stored = read(key)
                .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?;
            let Some(raw) = stored else {
                return Ok(None);
            };
            raw.parse::<f64>()
                .ok()
                .filter(|value| value.is_finite())
                .map(Some)
                .ok_or_else(|| {
                    "The export privacy settings hold a value that is not a number".to_string()
                })
        };
        let Some(radius_m) = number(super::settings_keys::EXPORT_PRIVACY_RADIUS_M)? else {
            return Ok(None);
        };
        if radius_m <= 0.0 {
            return Ok(None);
        }
        let (home_lat, home_lng) = (
            number(super::settings_keys::EXPORT_HOME_LAT)?,
            number(super::settings_keys::EXPORT_HOME_LNG)?,
        );
        let home = match (home_lat, home_lng) {
            (Some(lat), Some(lng)) => Some((lat, lng)),
            _ => {
                // A home that was chosen and is not held leaves no door to
                // cut around, and an export that went out whole would give it
                // away, so the ends of each track stand in for it.
                let chosen = read(super::settings_keys::EXPORT_HOME_CHOSEN)
                    .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
                    .is_some();
                if !chosen {
                    return Ok(None);
                }
                None
            }
        };
        Ok(Some(Self { home, radius_m }))
    }

    /// The point each end is cut around: the home for both, or with no home
    /// the track's own first and last fix.
    fn centres(&self, first: (f64, f64), last: (f64, f64)) -> ((f64, f64), (f64, f64)) {
        match self.home {
            Some(home) => (home, home),
            None => (first, last),
        }
    }

    /// The track as it should be exported, or `None` when trimming leaves too
    /// little to be a track.
    ///
    /// Only the ends are trimmed. A loop that passes the door mid-ride keeps
    /// those points, because removing them would cut the track in two and the
    /// thing being protected is where the ride starts and stops.
    pub fn apply(&self, points: &[GpsPoint]) -> Option<Vec<GpsPoint>> {
        if self.radius_m <= 0.0 || points.is_empty() {
            return Some(points.to_vec());
        }

        // A fix with no position is neither inside nor outside the radius, and
        // would stop the trim at the door, so the writers drop it first.
        let finite: Vec<GpsPoint> = points
            .iter()
            .filter(|p| p.latitude.is_finite() && p.longitude.is_finite())
            .cloned()
            .collect();
        let points = finite.as_slice();

        let (head, tail) = (points.first()?, points.last()?);
        let (start, end) = self.centres(
            (head.latitude, head.longitude),
            (tail.latitude, tail.longitude),
        );
        let outside = |p: &GpsPoint, (lat, lng): (f64, f64)| {
            super::haversine_distance_meters(p.latitude, p.longitude, lat, lng) > self.radius_m
        };

        let first = points.iter().position(|p| outside(p, start))?;
        let last = points.iter().rposition(|p| outside(p, end))?;
        let kept = &points[first..=last];
        (kept.len() >= MIN_EXPORTABLE_POINTS).then(|| kept.to_vec())
    }
}

/// What the trim would do to the library as it stands.
///
/// A radius in metres means nothing on its own. The number that makes the
/// setting concrete is how many rides it reaches, and how many it would leave
/// out of the archive altogether.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct ExportPrivacyPreview {
    /// Activities an export would write at all, the denominator.
    pub with_track: u32,
    /// Activities whose first or last fix lies inside the radius, so the
    /// exported copy is shorter than the stored one.
    pub touched: u32,
    /// Activities the export would leave out and name in the skip ledger.
    pub dropped: u32,
}

/// Longitude degrees spanning `radius_m` at this latitude, bounded so a
/// latitude near the pole widens the box rather than dividing by zero.
fn lng_span_degrees(lat: f64, radius_m: f64) -> f64 {
    let shrink = lat.to_radians().cos().abs().max(1e-6);
    (radius_m / (METRES_PER_DEGREE * shrink)).min(180.0)
}

/// What a trim at this home and radius would do to the current library.
///
/// Reads stored endpoints and bounding boxes only, so the count costs one
/// query over two small tables rather than a decode of every track.
///
/// `dropped` is deliberately conservative. A bounding box lying wholly
/// inside the circle guarantees every point is trimmed, but a box that
/// pokes out only guarantees one surviving point where the export needs
/// two, so a ride can still be dropped without being counted here. The
/// skip ledger the export writes stays the authoritative list.
pub(crate) fn export_privacy_preview_from(
    conn: &rusqlite::Connection,
    home_lat: f64,
    home_lng: f64,
    radius_m: f64,
) -> SqlResult<ExportPrivacyPreview> {
    let with_track: u32 =
        conn.query_row("SELECT COUNT(*) FROM gps_tracks", [], |row| row.get(0))?;

    if radius_m.is_nan() || radius_m <= 0.0 || !home_lat.is_finite() || !home_lng.is_finite() {
        return Ok(ExportPrivacyPreview {
            with_track,
            touched: 0,
            dropped: 0,
        });
    }

    let lat_span = radius_m / METRES_PER_DEGREE;
    let lng_span = lng_span_degrees(home_lat, radius_m);
    let (lat_lo, lat_hi) = (home_lat - lat_span, home_lat + lat_span);
    let (lng_lo, lng_hi) = (home_lng - lng_span, home_lng + lng_span);

    // The box is a prefilter: an endpoint outside it cannot be inside the
    // circle, and every candidate is measured again below.
    let mut stmt = conn.prepare(
        "SELECT s.start_point_lat, s.start_point_lng, s.end_point_lat, s.end_point_lng,
                a.min_lat, a.max_lat, a.min_lng, a.max_lng
         FROM signatures s
         JOIN gps_tracks g ON g.activity_id = s.activity_id
         JOIN activities a ON a.id = s.activity_id
         WHERE (s.start_point_lat BETWEEN ?1 AND ?2 AND s.start_point_lng BETWEEN ?3 AND ?4)
            OR (s.end_point_lat BETWEEN ?1 AND ?2 AND s.end_point_lng BETWEEN ?3 AND ?4)",
    )?;

    let rows = stmt.query_map([lat_lo, lat_hi, lng_lo, lng_hi], |row| {
        Ok((
            row.get::<_, f64>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, f64>(2)?,
            row.get::<_, f64>(3)?,
            row.get::<_, f64>(4)?,
            row.get::<_, f64>(5)?,
            row.get::<_, f64>(6)?,
            row.get::<_, f64>(7)?,
        ))
    })?;

    let inside = |lat: f64, lng: f64| {
        super::haversine_distance_meters(lat, lng, home_lat, home_lng) <= radius_m
    };

    let mut touched: u32 = 0;
    let mut dropped: u32 = 0;
    for row in rows {
        let (start_lat, start_lng, end_lat, end_lng, min_lat, max_lat, min_lng, max_lng) = row?;
        if !inside(start_lat, start_lng) && !inside(end_lat, end_lng) {
            continue;
        }
        touched += 1;
        let corners = [
            (min_lat, min_lng),
            (min_lat, max_lng),
            (max_lat, min_lng),
            (max_lat, max_lng),
        ];
        if corners.iter().all(|(lat, lng)| inside(*lat, *lng)) {
            dropped += 1;
        }
    }

    Ok(ExportPrivacyPreview {
        with_track,
        touched,
        dropped,
    })
}

impl PersistentEngine {
    /// What a trim at this home and radius would do to the current library.
    /// The count is `export_privacy_preview_from` over the engine's connection.
    pub fn export_privacy_preview(
        &self,
        home_lat: f64,
        home_lng: f64,
        radius_m: f64,
    ) -> SqlResult<ExportPrivacyPreview> {
        export_privacy_preview_from(&self.db, home_lat, home_lng, radius_m)
    }
}

#[cfg(test)]
mod privacy_trim_tests {
    use super::*;

    const HOME_LAT: f64 = 46.2333;
    const HOME_LNG: f64 = 7.36;

    /// Roughly `metres` north of home.
    fn north(metres: f64) -> GpsPoint {
        GpsPoint {
            latitude: HOME_LAT + metres / 111_320.0,
            longitude: HOME_LNG,
            elevation: None,
        }
    }

    fn trim(radius_m: f64) -> PrivacyTrim {
        PrivacyTrim {
            home: Some((HOME_LAT, HOME_LNG)),
            radius_m,
        }
    }

    /// Distance from home in metres, to the nearest ten, since the helper that
    /// builds the fixture converts metres to degrees approximately.
    fn distances(points: &[GpsPoint]) -> Vec<i64> {
        points
            .iter()
            .map(|p| {
                let m = super::super::haversine_distance_meters(
                    p.latitude,
                    p.longitude,
                    HOME_LAT,
                    HOME_LNG,
                );
                (m / 10.0).round() as i64 * 10
            })
            .collect()
    }

    #[test]
    fn a_track_that_starts_and_ends_at_the_door_loses_both_ends() {
        let track: Vec<GpsPoint> = [10.0, 60.0, 300.0, 900.0, 400.0, 50.0, 5.0]
            .iter()
            .map(|m| north(*m))
            .collect();

        let exported = trim(100.0).apply(&track).expect("the ride survives a trim");

        assert_eq!(distances(&exported), vec![300, 900, 400]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_track_the_trim_does_not_reach_is_untouched() {
        // (label, trim radius in metres, track points in metres north of home)
        let cases: [(&str, f64, [f64; 3]); 2] = [
            (
                "a_track_that_never_approaches_home_is_untouched",
                100.0,
                [800.0, 1200.0, 1500.0],
            ),
            (
                "a_radius_of_zero_is_exactly_the_old_behaviour",
                0.0,
                [5.0, 10.0, 400.0],
            ),
        ];
        for (label, radius, metres) in cases {
            let track: Vec<GpsPoint> = metres.iter().map(|m| north(*m)).collect();

            assert_eq!(trim(radius).apply(&track).unwrap(), track, "{label}");
        }
    }

    #[test]
    fn a_ride_entirely_inside_the_radius_is_not_exported() {
        let track: Vec<GpsPoint> = [10.0, 40.0, 20.0].iter().map(|m| north(*m)).collect();

        assert!(trim(100.0).apply(&track).is_none());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_trim_that_leaves_one_point_is_not_a_track() {
        let track: Vec<GpsPoint> = [10.0, 500.0, 20.0].iter().map(|m| north(*m)).collect();

        assert!(trim(100.0).apply(&track).is_none());
    }

    /// A loop that passes the door mid-ride keeps those points. Removing them
    /// would cut the track in two, and what is protected is where it starts.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pass_through_home_mid_ride_is_kept() {
        let track: Vec<GpsPoint> = [900.0, 20.0, 800.0].iter().map(|m| north(*m)).collect();

        let exported = trim(100.0).apply(&track).unwrap();

        assert_eq!(distances(&exported), vec![900, 20, 800]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_track_stays_empty_rather_than_failing() {
        assert_eq!(trim(100.0).apply(&[]).unwrap().len(), 0);
    }

    const RADIUS_KEY: &str = super::super::settings_keys::EXPORT_PRIVACY_RADIUS_M;
    const HOME_LAT_KEY: &str = super::super::settings_keys::EXPORT_HOME_LAT;
    const HOME_LNG_KEY: &str = super::super::settings_keys::EXPORT_HOME_LNG;

    /// Settings as the reader sees them: `stored` holds the rows, and `failing`
    /// names a key whose read errors the way an unreadable row does.
    fn settings<'a>(
        stored: &'a [(&'a str, &'a str)],
        failing: Option<&'a str>,
    ) -> impl Fn(&str) -> SqlResult<Option<String>> + 'a {
        move |key| {
            if failing == Some(key) {
                return Err(rusqlite::Error::InvalidQuery);
            }
            Ok(stored
                .iter()
                .find(|(stored_key, _)| *stored_key == key)
                .map(|(_, value)| value.to_string()))
        }
    }

    const HOME_AND_RADIUS: [(&str, &str); 3] = [
        (HOME_LAT_KEY, "46.2333"),
        (HOME_LNG_KEY, "7.36"),
        (RADIUS_KEY, "200"),
    ];

    #[test]
    fn a_failed_read_of_the_radius_fails_the_export() {
        let trim = PrivacyTrim::from_reader(settings(&HOME_AND_RADIUS, Some(RADIUS_KEY)));
        assert!(trim.is_err());
    }

    #[test]
    fn a_failed_read_of_either_home_key_fails_the_export() {
        for failing in [HOME_LAT_KEY, HOME_LNG_KEY] {
            let trim = PrivacyTrim::from_reader(settings(&HOME_AND_RADIUS, Some(failing)));
            assert!(trim.is_err(), "{failing}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_missing_trim_is_no_trim_and_not_an_error() {
        let trim = PrivacyTrim::from_reader(settings(&[], None));
        assert!(matches!(trim, Ok(None)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_radius_of_zero_is_no_trim_whatever_the_home_reads_as() {
        let stored = [(RADIUS_KEY, "0")];
        let trim = PrivacyTrim::from_reader(settings(&stored, Some(HOME_LAT_KEY)));
        assert!(matches!(trim, Ok(None)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_radius_with_no_home_is_no_trim() {
        let stored = [(RADIUS_KEY, "200")];
        let trim = PrivacyTrim::from_reader(settings(&stored, None));
        assert!(matches!(trim, Ok(None)));
    }

    #[test]
    fn a_stored_radius_that_is_not_a_number_fails_the_export() {
        let stored = [
            (HOME_LAT_KEY, "46.2333"),
            (HOME_LNG_KEY, "7.36"),
            (RADIUS_KEY, "two hundred"),
        ];
        let trim = PrivacyTrim::from_reader(settings(&stored, None));
        assert!(trim.is_err());
    }

    #[test]
    fn a_stored_value_that_parses_but_is_not_finite_fails_the_export() {
        for bad in ["NaN", "inf", "-inf"] {
            for key in [RADIUS_KEY, HOME_LAT_KEY, HOME_LNG_KEY] {
                let mut stored = HOME_AND_RADIUS.to_vec();
                stored.retain(|(k, _)| *k != key);
                stored.push((key, bad));
                let trim = PrivacyTrim::from_reader(settings(&stored, None));
                assert!(trim.is_err(), "{key} = {bad}");
            }
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_complete_trim_is_read_as_stored() {
        let trim = PrivacyTrim::from_reader(settings(&HOME_AND_RADIUS, None))
            .expect("read")
            .expect("trim");
        assert_eq!(trim.radius_m, 200.0);
        assert_eq!(trim.home, Some((46.2333, 7.36)));
    }

    #[test]
    fn an_unreadable_settings_table_fails_the_export_rather_than_exporting_untrimmed() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        assert!(PrivacyTrim::from_connection(&conn).is_err());
    }
}

/// A home the athlete can confirm, and how sure the guess is.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedHome {
    /// Unit: degree.
    pub latitude: f64,
    /// Unit: degree.
    pub longitude: f64,
    /// Rides whose first or last fix falls in the cluster.
    /// Unit: count.
    pub activity_count: u32,
    /// Endpoints in the cluster, of every endpoint in the library.
    /// Unit: ratio.
    pub endpoint_share: f64,
}

/// The cell edge the suggestion clusters on, and the radius the trim defaults
/// to. A ride's endpoints scatter by tens of metres around one door, so a
/// hundred is wide enough to gather them and narrow enough not to swallow the
/// next street.
const HOME_CELL_M: f64 = 100.0;

/// Where the athlete's rides start and finish most often, or none when
/// there is not enough to guess from.
///
/// A guess, not an answer: it is offered for confirmation and the trim
/// stays off until someone confirms it. Endpoints are the first and last
/// fix of every stored track, which is the pair a bulk export would carry.
pub(crate) fn suggest_export_home_from(conn: &rusqlite::Connection) -> Option<SuggestedHome> {
    let endpoints = track_endpoints(conn);
    if endpoints.len() < 2 {
        return None;
    }

    // A cell grid rather than a clustering pass: the question is which
    // hundred metres, and every endpoint is one row.
    let mut cells: std::collections::HashMap<(i64, i64), Vec<(f64, f64)>> =
        std::collections::HashMap::new();
    let lat_cell = HOME_CELL_M / 111_320.0;
    for (lat, lng) in &endpoints {
        let lng_cell = HOME_CELL_M / (111_320.0 * lat.to_radians().cos().abs().max(0.01));
        cells
            .entry(((lat / lat_cell) as i64, (lng / lng_cell) as i64))
            .or_default()
            .push((*lat, *lng));
    }

    // Ties go to the lower cell key, so the same library suggests the same
    // home every time it is asked.
    let (_, densest) = cells
        .into_iter()
        .max_by_key(|(key, points)| (points.len(), std::cmp::Reverse(*key)))?;
    if densest.len() < 2 {
        return None;
    }

    // The cell picks the neighbourhood, distance picks the cluster. A door
    // near a cell edge scatters its endpoints across two cells, so counting
    // the cell alone undercounts it and pulls the centre to one side.
    let seed_lat = densest.iter().map(|(lat, _)| lat).sum::<f64>() / densest.len() as f64;
    let seed_lng = densest.iter().map(|(_, lng)| lng).sum::<f64>() / densest.len() as f64;
    let cluster: Vec<&(f64, f64)> = endpoints
        .iter()
        .filter(|(lat, lng)| {
            super::haversine_distance_meters(*lat, *lng, seed_lat, seed_lng) <= HOME_CELL_M
        })
        .collect();
    if cluster.len() < 2 {
        return None;
    }

    let count = cluster.len() as f64;
    Some(SuggestedHome {
        latitude: cluster.iter().map(|(lat, _)| lat).sum::<f64>() / count,
        longitude: cluster.iter().map(|(_, lng)| lng).sum::<f64>() / count,
        activity_count: cluster.len() as u32,
        endpoint_share: count / endpoints.len() as f64,
    })
}

/// The first and last fix of every stored track, as columns.
///
/// `signatures` holds both endpoints already, and the privacy preview this
/// suggestion is offered for reads them from there, so reading the same
/// rows keeps the suggestion and the trim looking at one set of
/// activities. Decoding every `gps_tracks` blob instead was a full-table
/// decode from a settings-row mount, for two points a row.
fn track_endpoints(conn: &rusqlite::Connection) -> Vec<(f64, f64)> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT s.start_point_lat, s.start_point_lng, s.end_point_lat, s.end_point_lng
         FROM signatures s
         JOIN gps_tracks g ON g.activity_id = s.activity_id",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, f64>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, f64>(2)?,
            row.get::<_, f64>(3)?,
        ))
    }) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (start_lat, start_lng, end_lat, end_lng) in rows.flatten() {
        out.push((start_lat, start_lng));
        out.push((end_lat, end_lng));
    }
    out
}

impl PersistentEngine {
    /// Where the athlete's rides start and finish most often, or none when
    /// there is not enough to guess from. The guess is
    /// `suggest_export_home_from` over the engine's connection.
    #[cfg(test)]
    pub fn suggest_export_home(&self) -> Option<SuggestedHome> {
        suggest_export_home_from(&self.db)
    }
}

#[cfg(test)]
mod suggested_home_tests {
    use super::*;
    use tempfile::TempDir;

    const HOME_LAT: f64 = 46.2333;
    const HOME_LNG: f64 = 7.36;

    fn near_home(offset_m: f64) -> GpsPoint {
        GpsPoint {
            latitude: HOME_LAT + offset_m / 111_320.0,
            longitude: HOME_LNG,
            elevation: None,
        }
    }

    fn away(km: f64) -> GpsPoint {
        GpsPoint {
            latitude: HOME_LAT + km * 1000.0 / 111_320.0,
            longitude: HOME_LNG,
            elevation: None,
        }
    }

    fn engine(dir: &TempDir) -> PersistentEngine {
        let path = dir.path().join("routes.db");
        PersistentEngine::new(path.to_str().unwrap()).expect("engine")
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_door_every_ride_starts_at_is_the_suggestion() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        for (i, offset) in [5.0, 20.0, 40.0, 15.0].iter().enumerate() {
            engine
                .add_activity(
                    format!("ride{i}"),
                    vec![near_home(*offset), away(3.0), near_home(offset + 10.0)],
                    "Ride".into(),
                )
                .expect("add");
        }

        let home = engine.suggest_export_home().expect("a home to confirm");

        let metres = super::super::haversine_distance_meters(
            home.latitude,
            home.longitude,
            HOME_LAT,
            HOME_LNG,
        );
        assert!(metres < 100.0, "the suggestion is {metres} m from the door");
        assert_eq!(home.activity_count, 8, "both ends of all four rides");
        assert!(home.endpoint_share > 0.9);
    }

    /// The suggestion and the trim it is offered for now read the same rows,
    /// so an activity the trim cannot see cannot pull the suggested door.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_with_no_signature_does_not_move_the_suggestion() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        for (i, offset) in [5.0, 20.0, 40.0, 15.0].iter().enumerate() {
            engine
                .add_activity(
                    format!("ride{i}"),
                    vec![near_home(*offset), away(3.0), near_home(offset + 10.0)],
                    "Ride".into(),
                )
                .expect("add");
        }
        engine
            .add_activity(
                "elsewhere".into(),
                vec![away(40.0), away(41.0), away(40.5)],
                "Ride".into(),
            )
            .expect("add");
        engine
            .db
            .execute("DELETE FROM signatures WHERE activity_id = 'elsewhere'", [])
            .unwrap();

        let home = engine.suggest_export_home().expect("a home to confirm");

        assert_eq!(home.activity_count, 8, "both ends of the four signed rides");
        assert!(home.endpoint_share > 0.9, "and nothing else counted");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_with_nothing_to_cluster_suggests_nothing() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        engine
            .add_activity("only".into(), vec![away(5.0), away(9.0)], "Ride".into())
            .expect("add");

        assert!(engine.suggest_export_home().is_none());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_library_suggests_nothing_rather_than_a_point_at_zero() {
        let dir = TempDir::new().unwrap();
        assert!(engine(&dir).suggest_export_home().is_none());
    }

    /// The same library answers the same way twice, so a confirmation screen
    /// does not offer a different home on a second visit.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_suggestion_is_stable() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        for i in 0..4 {
            engine
                .add_activity(
                    format!("r{i}"),
                    vec![near_home(f64::from(i) * 10.0), away(2.0)],
                    "Ride".into(),
                )
                .expect("add");
        }

        let first = engine.suggest_export_home().expect("home");
        let second = engine.suggest_export_home().expect("home");
        assert_eq!(first.latitude, second.latitude);
        assert_eq!(first.longitude, second.longitude);
    }
}

/// `read` under a suspension hold, for the one-statement reads either side of
/// the paged tracks.
pub(crate) fn held_read<T>(read: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let _read = super::suspension::begin_read()
        .ok_or_else(|| "The export was refused while the engine is suspended".to_string())?;
    read()
}

/// A point the GeoJSON export writes: one with both coordinates finite.
fn is_finite_point(p: &GpsPoint) -> bool {
    p.latitude.is_finite() && p.longitude.is_finite()
}

/// One activity as a GeoJSON `LineString` feature. Points with a non-finite
/// coordinate are left out of the line.
/// An unknown date, distance or moving time is written as null.
pub struct GeoJsonFeature<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub sport: &'a str,
    pub date: Option<&'a str>,
    /// Metres.
    pub distance: Option<f64>,
    /// Seconds.
    pub moving_time: Option<i64>,
    /// The privacy trim shortened this track.
    pub trimmed: bool,
    pub points: &'a [GpsPoint],
}

/// Write one feature as compact JSON straight into `writer` and return the
/// bytes written. Serde writes many short pieces, so `writer` should be
/// buffered.
///
/// serde_json is built without `preserve_order`, so the export has always
/// written its keys sorted. The structs below declare their fields in that
/// order, which keeps the bytes the same.
pub fn write_geojson_feature<W: Write>(
    writer: &mut W,
    feature: &GeoJsonFeature,
) -> Result<u64, String> {
    use serde::Serialize;

    struct Coordinates<'a>(&'a [GpsPoint]);

    impl Serialize for Coordinates<'_> {
        fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
            serializer.collect_seq(
                self.0
                    .iter()
                    .filter(|p| is_finite_point(p))
                    .map(|p| [p.longitude, p.latitude]),
            )
        }
    }

    #[derive(Serialize)]
    struct Geometry<'a> {
        coordinates: Coordinates<'a>,
        #[serde(rename = "type")]
        kind: &'static str,
    }

    #[derive(Serialize)]
    struct Properties<'a> {
        date: Option<&'a str>,
        distance: Option<f64>,
        id: &'a str,
        #[serde(rename = "movingTime")]
        moving_time: Option<i64>,
        name: &'a str,
        sport: &'a str,
        trimmed: bool,
    }

    #[derive(Serialize)]
    struct Feature<'a> {
        geometry: Geometry<'a>,
        properties: Properties<'a>,
        #[serde(rename = "type")]
        kind: &'static str,
    }

    struct Counted<'w, W> {
        inner: &'w mut W,
        bytes: u64,
    }

    impl<W: Write> Write for Counted<'_, W> {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            let n = self.inner.write(buf)?;
            self.bytes += n as u64;
            Ok(n)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            self.inner.flush()
        }
    }

    let value = Feature {
        geometry: Geometry {
            coordinates: Coordinates(feature.points),
            kind: "LineString",
        },
        properties: Properties {
            date: feature.date,
            distance: feature.distance,
            id: feature.id,
            moving_time: feature.moving_time,
            name: feature.name,
            sport: feature.sport,
            trimmed: feature.trimmed,
        },
        kind: "Feature",
    };
    let mut counted = Counted {
        inner: writer,
        bytes: 0,
    };
    serde_json::to_writer(&mut counted, &value).map_err(|e| {
        if e.is_io() {
            format!("Write failed: {}", e)
        } else {
            format!("JSON serialization failed: {}", e)
        }
    })?;
    Ok(counted.bytes)
}

#[cfg(test)]
mod engine_line_gpx_tests {
    use super::*;
    use tempfile::TempDir;

    /// Five points climbing 3 m each, every one carrying its elevation.
    fn climb() -> Vec<GpsPoint> {
        (0..5)
            .map(|i| GpsPoint {
                latitude: 46.500 + i as f64 * 0.001,
                longitude: 6.600,
                elevation: Some(400.0 + i as f64 * 3.0),
            })
            .collect()
    }

    fn engine(dir: &TempDir) -> PersistentEngine {
        let path = dir.path().join("lines.db");
        PersistentEngine::new(path.to_str().unwrap()).expect("engine")
    }

    /// A section row whose stored polyline is `line`, under `name` when it
    /// has one.
    fn insert_section(engine: &PersistentEngine, id: &str, name: Option<&str>, line: &[GpsPoint]) {
        engine
            .db
            .execute(
                "INSERT INTO sections
                     (id, section_type, name, sport_type, polyline_json, polyline_blob,
                      distance_meters, representative_activity_id, rep_start_index,
                      rep_end_index, geometry_source, created_at, is_user_defined,
                      bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES (?1, 'auto', ?2, 'Ride', NULL, ?3, 1200.0,
                         'a1', 0, ?4, 'exact', '2026-01-01T00:00:00Z', 0,
                         46.5, 46.6, 6.6, 6.6)",
                rusqlite::params![
                    id,
                    name,
                    crate::persistence::codec::serialize_track_points(line),
                    line.len() as i64 - 1
                ],
            )
            .expect("insert the section");
    }

    /// Scenario: a section is shared by its id, and the screen passes no
    /// points of its own.
    /// Expected behaviour: every point of the stored line is written with its
    /// elevation, under the name the section is shown by.
    #[test]
    fn a_section_shared_by_id_keeps_the_elevation_of_every_point() {
        let dir = TempDir::new().unwrap();
        let engine = engine(&dir);
        insert_section(&engine, "s_col", Some("Col test"), &climb());

        let file = section_gpx_file_from(&engine.db, "s_col", Some("Ride"))
            .expect("export")
            .expect("a track");

        assert_eq!(
            file.content.matches("<trkpt").count(),
            5,
            "{}",
            file.content
        );
        assert_eq!(file.content.matches("<ele>").count(), 5, "{}", file.content);
        assert_eq!(file.filename, "Col_test.gpx");
    }

    /// A section the athlete never named is shared under the name the engine
    /// shows it by, the same name the section screen reads.
    #[test]
    fn an_unnamed_section_is_shared_under_the_name_the_engine_shows() {
        let dir = TempDir::new().unwrap();
        let engine = engine(&dir);
        insert_section(&engine, "s_bare", None, &climb());
        let shown =
            crate::persistence::sections::naming::pooled::section_name(&engine.db, "s_bare")
                .expect("the engine names an unnamed section");

        let file = section_gpx_file_from(&engine.db, "s_bare", Some("Ride"))
            .expect("export")
            .expect("a track");

        assert_eq!(file.filename, format!("{}.gpx", gpx_file_stem(&shown)));
    }

    /// Scenario: a section is shared as a watch course by its id.
    /// Expected behaviour: one record per stored point, each with its
    /// elevation, under the section's name, ending at the line's length.
    #[test]
    fn a_section_course_by_id_holds_every_point_with_its_elevation() {
        let dir = TempDir::new().unwrap();
        let engine = engine(&dir);
        insert_section(&engine, "s_col", Some("Col test"), &climb());

        let file = section_fit_course_from(&engine.db, "s_col", Some("Ride"))
            .expect("export")
            .expect("a course");

        assert_eq!(file.filename, "Col_test.fit");
        let info = crate::fit::inspect(&file.content).expect("decodes");
        assert_eq!(info.record_count, 5);
        assert!(
            info.fields
                .contains(&("record".into(), "enhanced_altitude".into()))
        );
    }

    /// A route with no stored track makes no course.
    #[test]
    fn a_route_with_no_track_makes_no_course() {
        let dir = TempDir::new().unwrap();
        let engine = engine(&dir);
        assert!(
            route_fit_course_from(&engine.db, "missing", None)
                .expect("export")
                .is_none()
        );
    }

    /// Scenario: a route is shared by its id, and its representative activity
    /// carries elevation.
    /// Expected behaviour: the file writes the elevation of every point and
    /// takes the name the route is shown by.
    #[test]
    fn a_route_shared_by_id_keeps_the_elevation_of_its_representative() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        engine
            .add_activity("a1".into(), climb(), "Ride".into())
            .expect("add ride");
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
                 VALUES ('g1', 'a1', '[\"a1\"]', 'Ride', 1)",
                [],
            )
            .expect("route group");
        engine
            .db
            .execute(
                "INSERT INTO route_names (route_id, custom_name) VALUES ('g1', 'Lake loop')",
                [],
            )
            .expect("route name");

        let file = route_gpx_file_from(&engine.db, "g1", Some("Ride"))
            .expect("export")
            .expect("a track");

        assert_eq!(
            file.content.matches("<trkpt").count(),
            5,
            "{}",
            file.content
        );
        assert_eq!(file.content.matches("<ele>").count(), 5, "{}", file.content);
        assert_eq!(file.filename, "Lake_loop.gpx");
    }
}

#[cfg(test)]
mod export_connection_and_single_file_tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn test_export_connection_rejects_writes() {
        let dir = TempDir::new().unwrap();
        let engine = engine(&dir);
        let db = open_export_connection(&engine.db_path).expect("export connection");

        let tables: i64 = db
            .query_row("SELECT COUNT(*) FROM sqlite_master", [], |row| row.get(0))
            .expect("read schema");
        assert!(tables > 0);
        assert!(
            db.execute("CREATE TABLE export_write_probe (id INTEGER)", [])
                .is_err()
        );
    }

    const HOME_LAT: f64 = 46.2333;
    const HOME_LNG: f64 = 7.36;

    /// 2026-09-22 07:00 on the athlete's wall clock, stored the way sync
    /// stores `start_date_local`: the naive time read as if it were UTC.
    const SEVEN_AM: i64 = 1_790_060_400;

    fn north(metres: f64) -> GpsPoint {
        GpsPoint {
            latitude: HOME_LAT + metres / 111_320.0,
            longitude: HOME_LNG,
            elevation: None,
        }
    }

    fn engine(dir: &TempDir) -> PersistentEngine {
        let path = dir.path().join("routes.db");
        PersistentEngine::new(path.to_str().unwrap()).expect("engine")
    }

    fn ride(engine: &mut PersistentEngine, id: &str, name: &str, date: i64, metres: &[f64]) {
        engine
            .add_activity(
                id.into(),
                metres.iter().map(|m| north(*m)).collect(),
                "Ride".into(),
            )
            .expect("add ride");
        metrics(engine, id, name, date);
    }

    fn metrics(engine: &PersistentEngine, id: &str, name: &str, date: i64) {
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, ?2, ?3, 1000.0, 600, 600, 0.0, 'Ride')",
                rusqlite::params![id, name, date],
            )
            .expect("metrics row");
    }

    fn set_home(engine: &PersistentEngine, radius_m: f64) {
        for (key, value) in [
            ("__export_home_lat", HOME_LAT),
            ("__export_home_lng", HOME_LNG),
            ("__export_privacy_radius_m", radius_m),
        ] {
            engine
                .set_setting(key, &value.to_string())
                .expect("setting");
        }
    }

    fn climbing_ride(engine: &mut PersistentEngine, id: &str) {
        let points: Vec<GpsPoint> = [0.0, 30.0, 60.0, 900.0, 1400.0, 2000.0, 60.0, 30.0]
            .iter()
            .enumerate()
            .map(|(i, m)| GpsPoint {
                elevation: Some(400.0 + i as f64),
                ..north(*m)
            })
            .collect();
        engine
            .add_activity(id.into(), points, "Ride".into())
            .expect("add ride");
        metrics(engine, id, "Morning ride", SEVEN_AM);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_activity_file_tells_no_track_from_trimmed_away() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "near-door",
            "Short loop",
            SEVEN_AM,
            &[0.0, 30.0, 60.0],
        );
        set_home(&engine, 100.0);

        assert!(matches!(
            activity_gpx_file_from(&engine.db, "near-door").expect("read"),
            ActivityGpx::TrimmedAway
        ));
        assert!(matches!(
            activity_gpx_file_from(&engine.db, "never-synced").expect("read"),
            ActivityGpx::NoTrack
        ));
    }

    /// Scenario: a restore brought the radius and the marker that a home was
    /// chosen, but not the home.
    ///
    /// Expected behaviour: the track still leaves with both ends cut by the
    /// radius, around where the ride itself starts and stops. Disregarding
    /// the home turns the trim off, and setting it again trims around it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_marked_home_with_none_stored_trims_both_ends_by_the_radius() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        climbing_ride(&mut engine, "door-ride");
        engine
            .set_setting("__export_privacy_radius_m", "100")
            .unwrap();
        engine.set_setting("__export_home_chosen", "1").unwrap();

        let points = |engine: &PersistentEngine| {
            let ActivityGpx::Ready(file) =
                activity_gpx_file_from(&engine.db, "door-ride").expect("read")
            else {
                panic!("expected a file");
            };
            file.content.matches("<trkpt").count()
        };
        assert_eq!(points(&engine), 3);

        crate::persistence::settings::disregard_export_home_on(&engine.db).unwrap();
        assert_eq!(engine.get_setting("__export_home_chosen").unwrap(), None);
        assert_eq!(points(&engine), 8);

        engine.set_setting("__export_home_chosen", "1").unwrap();
        set_home(&engine, 100.0);
        assert_eq!(points(&engine), 3);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_activity_file_is_whole_with_no_trim_set() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        climbing_ride(&mut engine, "door-ride");

        let ActivityGpx::Ready(file) =
            activity_gpx_file_from(&engine.db, "door-ride").expect("read")
        else {
            panic!("expected a file");
        };
        assert_eq!(file.content.matches("<trkpt").count(), 8);
        assert_eq!(file.content.matches("<ele>").count(), 8);
    }
}
