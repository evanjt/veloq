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
/// in which units and whether the privacy trim shortened it. A file that leaves the
/// device carries its own provenance, since nothing else travels with it.
struct ExportStamp {
    /// UTC, unlike the ride times, because this one is an instant.
    exported_at: String,
}

impl ExportStamp {
    fn now() -> Self {
        ExportStamp {
            exported_at: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        }
    }

    /// What one GPX file says of itself: the export time, and that the trim
    /// shortened this track. The radius is not written: it is the one figure a
    /// reader needs to place the zone from the cut ends.
    fn for_track(&self, shortened: bool) -> GpxStamp<'_> {
        GpxStamp {
            exported_at: &self.exported_at,
            shortened,
        }
    }
}

/// The provenance one GPX file carries.
struct GpxStamp<'a> {
    exported_at: &'a str,
    /// Whether the privacy trim shortened this track.
    shortened: bool,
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

/// The runs of points an export writes and whether the trim shortened them,
/// or `None` when the trim leaves too little to be a track. Every point inside
/// the zone is removed, so a ride that passes the door carries more than one run.
fn segments_for_export(
    trim: Option<&PrivacyTrim>,
    points: Vec<GpsPoint>,
) -> Option<(Vec<Vec<GpsPoint>>, bool)> {
    let Some(trim) = trim else {
        return Some((vec![points], false));
    };
    let finite = points.iter().filter(|p| is_finite_point(p)).count();
    trim.apply_segments(&points).map(|kept| {
        let shortened = kept.iter().map(Vec::len).sum::<usize>() < finite;
        (kept, shortened)
    })
}

/// What a run the athlete stopped answers with. A stop is not a failure, so
/// the bindings carry it as its own variant rather than this text.
pub const JOB_CANCELLED: &str = "Cancelled before it finished";

/// Record the run of a job that writes an archive, a backup or the library
/// export, once it has ended: the items it wrote when it finished, or the
/// text it ended with. A stop the athlete asked for is a stopped run, a
/// library wiped under it ended with the app's library, and any other text
/// reads as the failure it names.
pub(crate) fn record_archive_run(
    conn: &rusqlite::Connection,
    job: super::job_runs::BackgroundJob,
    started_at: i64,
    ended: Result<u32, &str>,
) {
    use super::job_runs::{FfiRunEnd, JobRun, RunOutcome, record_job_run};
    let (outcome, ended_because, written) = match ended {
        Ok(written) => (RunOutcome::Complete, FfiRunEnd::Finished, written),
        Err(JOB_CANCELLED) => (RunOutcome::Stopped, FfiRunEnd::Stopped, 0),
        Err(text) if text.contains("was wiped") => (RunOutcome::Stopped, FfiRunEnd::AppClosed, 0),
        Err(text) => (RunOutcome::Failed, FfiRunEnd::from_error_text(text), 0),
    };
    record_job_run(
        conn,
        &JobRun {
            job,
            finished_at: crate::WholeNumber(super::attempts::now_ms()),
            outcome,
            handled: written,
            added: 0,
            changed: written,
            retired: 0,
            failed: u32::from(outcome == RunOutcome::Failed),
            ended_because: Some(ended_because),
            left: Some(0),
        },
        Some(started_at),
    );
}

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
fn gpx_file_from_segments(
    name: &str,
    sport: Option<&str>,
    time: Option<&str>,
    segments: &[Vec<GpsPoint>],
    stamp: &GpxStamp,
) -> GpxFile {
    GpxFile {
        filename: format!("{}.gpx", gpx_file_stem(name)),
        content: generate_gpx(name, sport, time, segments, stamp),
    }
}

/// The trim a shared line is cut by, read through a connection. A section reads
/// the stored answer and a route reads the answer or the unanswered default.
type TrimReader = fn(&rusqlite::Connection) -> Result<Option<PrivacyTrim>, String>;

/// The GPX file for one shared line cut by the trim `read` returns, or `None`
/// when no fix is finite or the trim leaves too little to be a track. An
/// unreadable trim is an error, and no file is made.
fn single_gpx_file_read(
    read: TrimReader,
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
    let trim = read(conn)?;
    single_gpx_file_trimmed(trim, name, sport, time, finite)
}

/// The GPX file for one shared section line, cut by the stored answer.
pub(crate) fn single_gpx_file_from(
    conn: &rusqlite::Connection,
    name: &str,
    sport: Option<&str>,
    time: Option<&str>,
    points: &[GpsPoint],
) -> Result<Option<GpxFile>, String> {
    single_gpx_file_read(
        PrivacyTrim::from_connection,
        conn,
        name,
        sport,
        time,
        points,
    )
}

/// The GPX file for one shared track cut by `trim`, which is the stored answer
/// for a line and the stored answer or the unanswered default for an activity.
fn single_gpx_file_trimmed(
    trim: Option<PrivacyTrim>,
    name: &str,
    sport: Option<&str>,
    time: Option<&str>,
    finite: Vec<GpsPoint>,
) -> Result<Option<GpxFile>, String> {
    let stamp = ExportStamp::now();
    let Some((kept, shortened)) = segments_for_export(trim.as_ref(), finite) else {
        return Ok(None);
    };
    Ok(Some(gpx_file_from_segments(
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
/// and the name it is shown under, cut by the stored privacy answer. A section
/// is a shared stretch of road, so it is whole while the question is unanswered.
pub(crate) fn section_gpx_file_from(
    conn: &rusqlite::Connection,
    section_id: &str,
    sport: Option<&str>,
) -> Result<Option<GpxFile>, String> {
    let (name, line) = section_line_and_name(conn, section_id)?;
    single_gpx_file_from(conn, &name, sport, None, &line)
}

/// The GPX file for a route's representative track, read by the route's id
/// with its elevation and the name the route is shown under. A route is one
/// track an athlete may have started at home, so it takes the activity trim,
/// unanswered default included.
pub(crate) fn route_gpx_file_from(
    conn: &rusqlite::Connection,
    group_id: &str,
    sport: Option<&str>,
) -> Result<Option<GpxFile>, String> {
    let Some((name, track)) = route_line_and_name(conn, group_id) else {
        return Ok(None);
    };
    single_gpx_file_read(PrivacyTrim::for_activity, conn, &name, sport, None, &track)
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
        match single_gpx_file_trimmed(
            PrivacyTrim::for_activity(conn)?,
            &name,
            sport.as_deref(),
            time.as_deref(),
            points
                .iter()
                .filter(|p| is_finite_point(p))
                .cloned()
                .collect(),
        )? {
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

/// The FIT course for one shared line cut by the trim `read` returns, or
/// `None` when the trim leaves too little to be a line. An unreadable trim is
/// an error, and no file is made.
fn fit_course_file_from(
    read: TrimReader,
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
    let trim = read(conn)?;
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

/// The FIT course for a stored section's line, read by its id, cut by the
/// stored privacy answer.
pub(crate) fn section_fit_course_from(
    conn: &rusqlite::Connection,
    section_id: &str,
    sport: Option<&str>,
) -> Result<Option<FitCourseFile>, String> {
    let (name, line) = section_line_and_name(conn, section_id)?;
    fit_course_file_from(PrivacyTrim::from_connection, conn, &name, sport, &line)
}

/// The FIT course for a route's representative track, read by the route's id.
/// It takes the activity trim, unanswered default included, as the GPX does.
pub(crate) fn route_fit_course_from(
    conn: &rusqlite::Connection,
    group_id: &str,
    sport: Option<&str>,
) -> Result<Option<FitCourseFile>, String> {
    let Some((name, track)) = route_line_and_name(conn, group_id) else {
        return Ok(None);
    };
    fit_course_file_from(PrivacyTrim::for_activity, conn, &name, sport, &track)
}

/// What asking for one activity's FIT file came to.
#[derive(Debug, Clone)]
pub(crate) enum ActivityFit {
    /// The file, shortened by the export privacy trim when one is set.
    Ready(FitCourseFile),
    /// The library holds no samples for the activity to write.
    NoRows,
    /// The activity has a track whose times are not stored yet, so no file can be
    /// written from it.
    NoTimes,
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

/// The recording with every sample inside the zone removed, or `None` when too
/// little of its track is left. The cut is by sample, wherever the sample lies,
/// so a ride that passes the door mid-way does not carry it, and the file keeps
/// every sensor reading of the samples it keeps. Time and distance restart at
/// the first kept sample and the start moves with it. Distance is also taken
/// up across each removed stretch, so the path length from the zone's edge to
/// the door is not left in the totals. Laps are dropped from a shortened
/// recording, because their summaries cover the samples that were cut. A
/// recording with no positions has no start to hide and is returned as it is.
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
    let (start, end) = trim.zones(at(fixes[0]), at(fixes[fixes.len() - 1]));
    let hidden = |i: usize| {
        let (lat, lng) = at(i);
        start.contains_at(lat, lng) || end.contains_at(lat, lng)
    };
    let shown: Vec<usize> = fixes.iter().copied().filter(|&i| !hidden(i)).collect();
    if shown.len() < MIN_EXPORTABLE_POINTS {
        return None;
    }
    let (first, last) = (shown[0], shown[shown.len() - 1]);
    // A sample with no position between the first and last shown one stays.
    let keep: Vec<usize> = (first..=last)
        .filter(|&i| !sample_has_fix(streams.latitude[i], streams.longitude[i]) || !hidden(i))
        .collect();
    let total = streams.time.len();
    if keep.len() == total {
        return Some((recording, false));
    }

    // A column a ride has no reading for is stored empty, and stays empty.
    fn pick<T: Clone>(column: &mut Vec<T>, keep: &[usize]) {
        *column = if column.is_empty() {
            Vec::new()
        } else {
            keep.iter()
                .filter_map(|&i| column.get(i).cloned())
                .collect()
        };
    }
    let streams = &mut recording.streams;
    let origin_time = streams.time[first];
    // The distance that stands before each kept sample, with every removed
    // stretch closed up.
    let distances: Vec<f64> = {
        let mut closed = 0.0;
        let mut previous: Option<usize> = None;
        keep.iter()
            .map(|&i| {
                let here = streams.distance.get(i).copied().unwrap_or(0.0);
                if let Some(before) = previous.filter(|&before| i > before + 1) {
                    let there = streams.distance.get(before).copied().unwrap_or(0.0);
                    if here.is_finite() && there.is_finite() {
                        closed += here - there;
                    }
                }
                previous = Some(i);
                here - closed
            })
            .collect()
    };
    let origin_distance = distances.first().copied().unwrap_or(0.0);
    let has_distance = !streams.distance.is_empty();
    pick(&mut streams.time, &keep);
    pick(&mut streams.latitude, &keep);
    pick(&mut streams.longitude, &keep);
    pick(&mut streams.altitude, &keep);
    pick(&mut streams.heartrate, &keep);
    pick(&mut streams.cadence, &keep);
    pick(&mut streams.speed, &keep);
    pick(&mut streams.power, &keep);
    if has_distance {
        streams.distance = distances;
    }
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
    // The pause the whole ride had no longer describes the samples kept.
    recording.paused_seconds = recording.measured_pause();
    Some((recording, true))
}

/// The sets `activity_id` holds, as the strength writer takes them, or `None` when it holds
/// none. A finished phone session that claims the activity is the source, so its rests are
/// written; otherwise the stored sets are, with the athlete's corrected exercise. A stored set
/// with no start time follows the one before it, by duration.
pub(crate) fn activity_strength(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<StrengthSession>, String> {
    labelled_strength(conn, activity_id, SetLabels::Chosen)
}

/// [`activity_strength`] with each corrected set labelled as the file it was read from labelled
/// it, so the sets written back take their corrections again when they are stored.
pub(crate) fn activity_strength_as_file(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<StrengthSession>, String> {
    labelled_strength(conn, activity_id, SetLabels::File)
}

/// Which exercise a stored set is written with: the one the athlete chose, or the one the file
/// gave for a set the athlete corrected.
#[derive(Clone, Copy)]
enum SetLabels {
    Chosen,
    File,
}

fn labelled_strength(
    conn: &rusqlite::Connection,
    activity_id: &str,
    labels: SetLabels,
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
            let (category, name) = match (labels, set.corrected_from) {
                (SetLabels::File, Some(file)) => file,
                _ => (set.exercise_category, set.exercise_name),
            };
            WrittenSet {
                kind: if rest { SetKind::Rest } else { SetKind::Active },
                category: (!rest).then_some(category),
                name,
                repetitions: set.repetitions,
                weight_kg: set.weight_kg,
                start_offset_secs,
                duration_secs,
                side: set.side,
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
    let heart_rate = heart_rate_samples(&streams.time, &streams.heartrate, began);
    if !heart_rate.is_empty() {
        strength.heart_rate = heart_rate;
    }
    strength.to_fit()
}

/// The readings of a heart rate series on a clock of seconds after `began`, as offsets from a
/// session's start.
fn heart_rate_samples(time: &[f64], heart_rate: &[f64], began: i64) -> Vec<HeartRateSample> {
    time.iter()
        .zip(heart_rate)
        .filter_map(|(time, bpm)| {
            let bpm = reading(Some(bpm))?.round().clamp(1.0, 254.0) as u8;
            let offset = (began + time.floor() as i64).max(0);
            Some(HeartRateSample {
                offset_secs: u32::try_from(offset).unwrap_or(u32::MAX),
                bpm,
            })
        })
        .collect()
}

/// The heart rate stored under a row that has no recording to read, on the clock of `strength`.
/// Empty when the row holds none.
fn stored_heart_rate(
    conn: &rusqlite::Connection,
    activity_id: &str,
    strength: &StrengthSession,
) -> Result<Vec<HeartRateSample>, String> {
    let failed = |e: rusqlite::Error| format!("Query failed: {}", e);
    let streams =
        crate::persistence::streams::pooled::activity_streams(conn, activity_id).map_err(failed)?;
    let series = |kind: &str| -> Vec<f64> {
        streams
            .iter()
            .find(|s| s.kind == kind)
            .map(|s| s.data.iter().map(|v| v.unwrap_or(f64::NAN)).collect())
            .unwrap_or_default()
    };
    let began = activity_start_unix(conn, activity_id)
        .map_err(failed)?
        .map_or(0, |start| start - strength.start_unix);
    Ok(heart_rate_samples(
        &series("time"),
        &series("heartrate"),
        began,
    ))
}

/// Give `strength` the heart rate stored under `activity_id`, when the row holds any.
fn fill_stored_heart_rate(
    conn: &rusqlite::Connection,
    activity_id: &str,
    strength: &mut StrengthSession,
) -> Result<(), String> {
    let heart_rate = stored_heart_rate(conn, activity_id, strength)?;
    if !heart_rate.is_empty() {
        strength.heart_rate = heart_rate;
    }
    Ok(())
}

/// Whether the heart rate stored under `activity_id` may leave the device with the phone's sets.
/// It may only when the series that gave it is stamped from a source that is not a health store,
/// and no reading filled into it came from one. The origins the row records decide it, not the
/// sources that hold the row, since a watch and a health store can both hold one row. The
/// athlete's own export does not ask this.
fn stored_heart_rate_may_upload(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<bool, String> {
    let failed = |e: rusqlite::Error| format!("Query failed: {}", e);
    let from_health = |origin: super::source_kind::Origin| matches!(origin, super::source_kind::Origin::Source(kind) if kind.is_health_store());
    let series = super::ride_parts::origin_of(conn, activity_id, super::ride_parts::Part::Series)
        .map_err(failed)?;
    let filled = super::ride_supply::filled_from(conn, activity_id, "heartrate").map_err(failed)?;
    Ok(series.is_some_and(|origin| !from_health(origin))
        && filled.is_none_or(|(origin, _)| !from_health(origin)))
}

/// The file of a lift the phone recorded and another source also holds, as an upload and a
/// corrected file send it: the phone's sets, with the stored heart rate when
/// [`stored_heart_rate_may_upload`] allows it. `None` for an activity that is not such a pair.
/// An export hands out [`merged_lift_fit`] when the pair keeps a file from elsewhere, and this
/// file otherwise.
pub(crate) fn paired_lift_fit(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<Vec<u8>>, String> {
    let paired = super::lift_pairing::lift_pairing_of(conn, activity_id)
        .map_err(|e| format!("Query failed: {}", e))?
        .is_some_and(|pairing| pairing.paired);
    if !paired {
        return Ok(None);
    }
    let Some(mut strength) = activity_strength(conn, activity_id)? else {
        return Ok(None);
    };
    if stored_heart_rate_may_upload(conn, activity_id)? {
        fill_stored_heart_rate(conn, activity_id, &mut strength)?;
    }
    Ok(Some(strength.to_fit()))
}

/// The first FIT file `activity_id` keeps from a source other than this phone, the original
/// first, that takes the sets of `strength`, with them in place of its own. A file `shared` is
/// handed to somebody else drops the watch's personal data first.
fn watch_file_with_sets(
    conn: &rusqlite::Connection,
    activity_id: &str,
    strength: &StrengthSession,
    shared: bool,
) -> Result<Option<Vec<u8>>, String> {
    Ok(super::originals::kept_formatted_files_of(conn, activity_id)
        .map_err(|e| format!("Query failed: {}", e))?
        .into_iter()
        .filter(|(source, format, _)| *source != super::SourceKind::Phone && format == "fit")
        .filter_map(|(_, _, watch)| {
            if shared {
                veloq_import::fit_raw::without_personal_data(&watch)
            } else {
                Some(watch)
            }
        })
        .find_map(|watch| crate::fit::strength::with_phone_sets(&watch, strength)))
}

/// The file of a lift the phone recorded and a watch also holds: the watch's kept FIT file
/// whole, with the phone's sets in place of its own. `None` for an activity that is not such a
/// pair, that keeps no FIT file from elsewhere, or whose file does not take the sets. It is
/// handed out, never kept: the watch's file stays the original.
pub(crate) fn merged_lift_fit(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<Vec<u8>>, String> {
    let paired = super::lift_pairing::lift_pairing_of(conn, activity_id)
        .map_err(|e| format!("Query failed: {}", e))?
        .is_some_and(|pairing| pairing.paired);
    if !paired {
        return Ok(None);
    }
    let Some(strength) = activity_strength(conn, activity_id)? else {
        return Ok(None);
    };
    watch_file_with_sets(conn, activity_id, &strength, false)
}

/// Where a FIT export takes its bytes. The export and the screen that offers the file read the
/// same choice, so the sheet says what the athlete will get.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FitSource {
    /// The file the device wrote, as kept, without the profile, zones and watch serial number.
    Kept,
    /// A file Veloq writes from the samples and sets it has saved.
    Rebuilt,
}

/// What an activity's FIT export is made of, decided once for the file and for its source.
enum FitPlan {
    /// No file to hand out, and why.
    Absent(ActivityFit),
    Ready {
        recording: Option<crate::fit::recording::FfiRecordingFit>,
        strength: Option<StrengthSession>,
        paired: bool,
        /// The kept original and the source it came from, when it is handed out in place of a
        /// rebuilt file.
        kept: Option<(super::SourceKind, Vec<u8>)>,
        /// The watch's file of a paired lift with the phone's sets in place of its own,
        /// without the watch's personal data, when it is handed out in place of a rebuilt file.
        merged: Option<Vec<u8>>,
    },
}

/// The positions a FIT file carries, in degrees: every record's, then every lap's and session's
/// start, end and bounding corners. The records come first and in order, so the first and last
/// of them are where the file starts and stops.
fn fit_positions(bytes: &[u8]) -> Option<(Vec<(f64, f64)>, Vec<(f64, f64)>)> {
    const PAIRS: [(&str, &str); 5] = [
        ("start_position_lat", "start_position_long"),
        ("end_position_lat", "end_position_long"),
        ("nec_lat", "nec_long"),
        ("swc_lat", "swc_long"),
        ("position_lat", "position_long"),
    ];
    let records = veloq_import::fit::decode(bytes).ok()?;
    let (mut samples, mut summaries) = (Vec::new(), Vec::new());
    for record in &records {
        let is_sample = record.kind() == fitparser::profile::MesgNum::Record;
        if !is_sample
            && record.kind() != fitparser::profile::MesgNum::Lap
            && record.kind() != fitparser::profile::MesgNum::Session
        {
            continue;
        }
        let read = |name: &str| {
            record
                .fields()
                .iter()
                .find(|f| f.name() == name)
                .and_then(|f| veloq_import::fit::semicircles_to_degrees(f.value()))
        };
        for (lat_name, lng_name) in PAIRS {
            if let (Some(lat), Some(lng)) = (read(lat_name), read(lng_name))
                && sample_has_fix(lat, lng)
            {
                if is_sample {
                    samples.push((lat, lng));
                } else {
                    summaries.push((lat, lng));
                }
            }
        }
    }
    Some((samples, summaries))
}

/// Whether a kept FIT file may be handed out under `trim`: none of its record positions, and no
/// lap or session position, lies in the zones the trim cuts. With no home held the zones sit on
/// the file's own first and last fix, which the file's own records then lie in, so it is never
/// handed out whole. A file that does not decode is not judged clear. A file with no position at
/// all has no door to give.
fn original_clear_of(trim: &PrivacyTrim, bytes: &[u8]) -> bool {
    let Some((samples, summaries)) = fit_positions(bytes) else {
        return false;
    };
    let (Some(first), Some(last)) = (samples.first(), samples.last()) else {
        return summaries.is_empty() || {
            let (start, end) = trim.zones(summaries[0], summaries[summaries.len() - 1]);
            !summaries
                .iter()
                .any(|p| start.contains_at(p.0, p.1) || end.contains_at(p.0, p.1))
        };
    };
    let (start, end) = trim.zones(*first, *last);
    !samples
        .iter()
        .chain(&summaries)
        .any(|p| start.contains_at(p.0, p.1) || end.contains_at(p.0, p.1))
}

fn fit_plan(conn: &rusqlite::Connection, activity_id: &str) -> Result<FitPlan, String> {
    let recording = crate::persistence::seal::ride_bytes::activity_recording_of(conn, activity_id)
        .map_err(|e| format!("Query failed: {}", e))?;
    let strength = activity_strength(conn, activity_id)?;
    let trim = PrivacyTrim::for_activity(conn)?;
    let (recording, cut) = match (recording, trim) {
        (None, trim) if strength.is_none() => {
            // A track with no times writes no file of its own. A kept original still stands
            // in for it, but a privacy trim is judged on the recording, which needs the
            // times, so a trim withholds the file until they arrive.
            let untimed = super::seal::ride_bytes::track_without_times_of(conn, activity_id)
                .map_err(|e| format!("Query failed: {}", e))?;
            if !untimed {
                // No track at all. A kept original may still stand in, and the check below
                // answers NoRows when none does.
                (None, false)
            } else if trim.is_some() || kept_fit_original_with_source(conn, activity_id).is_none() {
                return Ok(FitPlan::Absent(ActivityFit::NoTimes));
            } else {
                (None, false)
            }
        }
        (None, _) => (None, false),
        (Some(recording), None) => (Some(recording), false),
        (Some(recording), Some(trim)) => match trim_recording(&trim, recording) {
            Some((recording, cut)) => (Some(recording), cut),
            None => return Ok(FitPlan::Absent(ActivityFit::TrimmedAway)),
        },
    };
    // A kept FIT original is the file as the device wrote it, and it holds the athlete's age,
    // sex, zones and the watch's serial number. A file handed to somebody else keeps only the
    // messages that describe the activity. The rebuilt file is the fallback when the trim cut the
    // track or the original does not tokenise whole.
    // A lift the phone recorded and another source also holds has no single device's file to
    // hand out: the watch's file carries the phone's sets in place of its own, and when no file
    // from elsewhere takes them, the file is written from the phone's sets and the stored heart
    // rate.
    let paired = strength.is_some()
        && super::lift_pairing::lift_pairing_of(conn, activity_id)
            .map_err(|e| format!("Query failed: {}", e))?
            .is_some_and(|pairing| pairing.paired);
    let kept = kept_fit_original_with_source(conn, activity_id)
        .filter(|_| !cut && !paired)
        .and_then(|(source, original)| {
            veloq_import::fit_raw::without_personal_data(&original).map(|bytes| (source, bytes))
        })
        // The trim was judged on the stored rows, and the original may run further than
        // they do, so the file handed out is judged on its own positions.
        .filter(|(_, bytes)| {
            trim.as_ref()
                .is_none_or(|trim| original_clear_of(trim, bytes))
        });
    let merged = match &strength {
        Some(strength) if paired && !cut => {
            watch_file_with_sets(conn, activity_id, strength, true)?
        }
        _ => None,
    };
    // Nothing to write and no original to hand out: no file, whatever the rows of the ride hold
    // beyond its body.
    if recording.is_none() && strength.is_none() && kept.is_none() {
        return Ok(FitPlan::Absent(ActivityFit::NoRows));
    }
    Ok(FitPlan::Ready {
        recording,
        strength,
        paired,
        kept,
        merged,
    })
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
    let (recording, strength, paired, kept, merged) = match fit_plan(conn, activity_id)? {
        FitPlan::Absent(absent) => return Ok(absent),
        FitPlan::Ready {
            recording,
            strength,
            paired,
            kept,
            merged,
        } => (recording, strength, paired, kept, merged),
    };
    let name = activity_name(conn, activity_id)?.unwrap_or_else(|| activity_id.to_string());
    let content = match kept.map(|(_, original)| original).or(merged) {
        Some(file) => file,
        None => match (recording, strength) {
            (Some(recording), Some(strength)) if !has_fix(&recording) => {
                trackless_strength_fit(strength, &recording)
            }
            (Some(recording), strength) => recording.to_fit_with_sets(strength.as_ref()),
            (None, Some(mut strength)) => {
                if paired {
                    fill_stored_heart_rate(conn, activity_id, &mut strength)?;
                }
                strength.to_fit()
            }
            (None, None) => return Ok(ActivityFit::NoRows),
        },
    };
    Ok(ActivityFit::Ready(FitCourseFile {
        filename: format!("{}.fit", gpx_file_stem(&name)),
        content,
    }))
}

/// Where the FIT file `activity_fit_file_from` hands out comes from, and for a kept original the
/// source that served it. `None` when it hands out no file.
pub(crate) fn fit_source_of(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<(FitSource, Option<super::SourceKind>)>, String> {
    Ok(match fit_plan(conn, activity_id)? {
        FitPlan::Absent(_) => None,
        FitPlan::Ready {
            kept: Some((source, _)),
            ..
        } => Some((FitSource::Kept, Some(source))),
        FitPlan::Ready { kept: None, .. } => Some((FitSource::Rebuilt, None)),
    })
}

/// The FIT original `activity_id` keeps, byte for byte: no privacy trim, and none of the
/// personal data the shared file drops (age, sex, zones, the device serial number). `None` when
/// the activity keeps no FIT original that passes its digest.
pub(crate) fn activity_original_fit_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<FitCourseFile>, String> {
    let Some(content) = kept_fit_original(conn, activity_id) else {
        return Ok(None);
    };
    let name = activity_name(conn, activity_id)?.unwrap_or_else(|| activity_id.to_string());
    Ok(Some(FitCourseFile {
        filename: format!("{}.fit", gpx_file_stem(&name)),
        content,
    }))
}

/// A recording's FIT bytes as the recording the writer takes, with a clock of
/// seconds after the first sample. A sample with no fix carries NaN positions,
/// no reading is zero for heart rate and cadence and a gap elsewhere, and a
/// distance holds the last reading. Laps are not carried over.
fn recording_of_fit_bytes(bytes: &[u8]) -> Result<crate::fit::recording::FfiRecordingFit, String> {
    let activity = crate::fit::parse_fit_activity(bytes)
        .map_err(|e| format!("The recording's FIT could not be read: {}", e))?;
    let first = activity
        .samples
        .first()
        .map_or(activity.start_unix, |s| s.timestamp);
    let column = |read: &dyn Fn(&crate::fit::FitSample) -> Option<f64>, none: f64| -> Vec<f64> {
        activity
            .samples
            .iter()
            .map(|s| read(s).unwrap_or(none))
            .collect()
    };
    let mut last = 0.0;
    let distance = activity
        .samples
        .iter()
        .map(|s| {
            last = s.distance.unwrap_or(last);
            last
        })
        .collect();
    let streams = crate::fit::recording::FfiRecordingStreams {
        time: activity
            .samples
            .iter()
            .map(|s| (s.timestamp - first) as f64)
            .collect(),
        latitude: column(&|s| s.position.map(|p| p.0), f64::NAN),
        longitude: column(&|s| s.position.map(|p| p.1), f64::NAN),
        altitude: column(&|s| s.altitude, f64::NAN),
        heartrate: column(&|s| s.heart_rate, 0.0),
        power: activity.samples.iter().map(|s| s.power).collect(),
        cadence: column(&|s| s.cadence, 0.0),
        speed: column(&|s| s.speed, f64::NAN),
        distance,
    };
    let mut recording = crate::fit::recording::FfiRecordingFit {
        activity_type: crate::sport::from_fit(activity.sport, activity.sub_sport).to_string(),
        start_unix_millis: first as f64 * 1000.0,
        streams,
        laps: Vec::new(),
        paused_seconds: 0.0,
    };
    recording.paused_seconds = recording.measured_pause();
    Ok(recording)
}

/// The FIT file for a recording that has no stored activity, decoded from its
/// bytes and written through the same export privacy trim as a stored one.
/// `TrimmedAway` when the trim leaves too little of its track. An unreadable
/// file is an error, never an untrimmed pass-through.
pub(crate) fn recording_fit_file_from(
    bytes: &[u8],
    name: &str,
    trim: Option<&PrivacyTrim>,
) -> Result<ActivityFit, String> {
    let recording = recording_of_fit_bytes(bytes)?;
    if recording.streams.time.is_empty() {
        return Ok(ActivityFit::NoRows);
    }
    let recording = match trim {
        None => recording,
        Some(trim) => match trim_recording(trim, recording) {
            Some((recording, _)) => recording,
            None => return Ok(ActivityFit::TrimmedAway),
        },
    };
    Ok(ActivityFit::Ready(FitCourseFile {
        filename: format!("{}.fit", gpx_file_stem(name)),
        content: recording.to_fit(),
    }))
}

/// The bytes of the original `activity_id` keeps when it is a FIT file that passes its digest.
fn kept_fit_original(conn: &rusqlite::Connection, activity_id: &str) -> Option<Vec<u8>> {
    kept_fit_original_with_source(conn, activity_id).map(|(_, bytes)| bytes)
}

/// The FIT original `activity_id` keeps and the source that served it, when it passes its digest.
fn kept_fit_original_with_source(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Option<(super::SourceKind, Vec<u8>)> {
    let (format, source): (String, super::SourceKind) = conn
        .query_row(
            "SELECT format, source FROM ride_originals WHERE activity_id = ?1",
            [activity_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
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
        .map(|bytes| (source, bytes))
}

/// Which export files an activity can be written to, read from the rows the two writers read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ExportSources {
    /// The GPX writer has a finite point to write.
    pub has_gps_track: bool,
    /// The FIT writer has something to write: timed samples, with or without a track, or sets.
    pub has_samples: bool,
    /// Where the FIT file comes from, `None` when the export hands out no file.
    pub fit_source: Option<FitSource>,
    /// The source the kept original came from, set exactly when `fit_source` is `Kept`.
    pub fit_kept_from: Option<super::SourceKind>,
}

/// What the GPX and FIT exports of this activity would find, so a screen offers a format only
/// when the file exists and says why when it does not.
pub(crate) fn activity_export_sources(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> ExportSources {
    let fit = fit_source_of(conn, activity_id).ok().flatten();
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
        fit_source: fit.map(|(source, _)| source),
        fit_kept_from: fit.and_then(|(_, kept_from)| kept_from),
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
    segments: &[Vec<GpsPoint>],
    stamp: &GpxStamp,
) -> String {
    let escaped_name = escape_xml(name);
    let escaped_sport = escape_xml(sport.unwrap_or(UNKNOWN_SPORT));

    let mut gpx = String::with_capacity(segments.iter().map(Vec::len).sum::<usize>() * 80 + 500);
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
    if stamp.shortened {
        gpx.push_str("    <desc>Shortened by the export privacy setting.</desc>\n");
    }
    gpx.push_str(&format!("    <type>{}</type>\n", escaped_sport));

    for points in segments {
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
    }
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
    super::backup_exclusion::keep_library_out_of_backup(dest_path);
    let copied = copy_in_one_step(&source, &mut dest);
    super::backup_exclusion::keep_library_out_of_backup(dest_path);
    copied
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
        let dest_path = dest_path.to_string();
        let (tx, rx) = std::sync::mpsc::channel();
        let db_path = match self.worker_db_path("backup") {
            Ok(path) => path,
            Err(reason) => {
                tx.send(Err(reason)).ok();
                return super::BackupHandle { receiver: rx };
            }
        };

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
    /// The library's secret for placing the hidden zone, drawn again whenever
    /// the home changes. It never leaves the device in a record or an export.
    pub seed: u64,
}

/// The circle an export cuts out. It is not centred on the home: every cut
/// end of every file would then lie on one circle around the front door, and
/// a few files fix it. The centre is displaced from the anchor by between 30%
/// and 60% of the chosen radius, and the radius grows by the same distance, so
/// the chosen distance around the anchor is always inside it.
#[derive(Debug, Clone, Copy)]
struct Zone {
    centre: (f64, f64),
    radius_m: f64,
}

impl Zone {
    fn contains(&self, p: &GpsPoint) -> bool {
        super::haversine_distance_meters(p.latitude, p.longitude, self.centre.0, self.centre.1)
            <= self.radius_m
    }

    fn contains_at(&self, lat: f64, lng: f64) -> bool {
        super::haversine_distance_meters(lat, lng, self.centre.0, self.centre.1) <= self.radius_m
    }
}

/// One step of a 64-bit mixing function, so a seed and a cell give offsets
/// that do not depend on the toolchain's hasher.
fn mix(value: u64) -> u64 {
    let mut z = value.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// A value in `[0, 1)` from the top bits of `bits`.
fn unit(bits: u64) -> f64 {
    (bits >> 11) as f64 / (1u64 << 53) as f64
}

/// Fewer points than this is not a track, so the activity is named in the skip
/// ledger rather than exported as a degenerate one.
const MIN_EXPORTABLE_POINTS: usize = 2;

/// The displacement of the zone, as a share of the chosen radius.
const ZONE_OFFSET_MIN: f64 = 0.3;
const ZONE_OFFSET_SPAN: f64 = 0.3;

/// A grid cell about a kilometre wide, so that tracks starting at one place
/// share one displacement when no home is held.
fn cell_key((lat, lng): (f64, f64)) -> u64 {
    let cell = |degrees: f64| (degrees * 100.0).floor() as i64 as u64;
    mix(cell(lat)) ^ cell(lng).rotate_left(32)
}

/// Metres cut from each end of an activity's or a route's track while the
/// athlete has not said whether to leave the start and end out.
pub const UNANSWERED_RADIUS_M: f64 = 250.0;

impl PrivacyTrim {
    /// The same trim, read through a connection, for a single export that
    /// takes no engine lock.
    pub fn from_connection(conn: &rusqlite::Connection) -> Result<Option<Self>, String> {
        Self::from_reader(|key| super::settings::setting_from(conn, key))
    }

    /// The trim for an activity's track, and for a route's representative
    /// track, which is one track an athlete may have started at home. An
    /// athlete who has not yet answered whether to leave the start and end out
    /// has no radius row, and that state shares the least: each end is cut
    /// around where the track itself starts and stops, at
    /// [`UNANSWERED_RADIUS_M`]. A stored radius, zero included, is an answer
    /// and is read as stored. A section line reads [`Self::from_connection`],
    /// which answers no trim until asked, because a section is a shared stretch
    /// of road.
    pub fn for_activity(conn: &rusqlite::Connection) -> Result<Option<Self>, String> {
        Self::activity_from_reader(|key| super::settings::setting_from(conn, key))
    }

    fn activity_from_reader(
        read: impl Fn(&str) -> SqlResult<Option<String>>,
    ) -> Result<Option<Self>, String> {
        if let Some(trim) = Self::from_reader(&read)? {
            return Ok(Some(trim));
        }
        let answered = read(super::settings_keys::EXPORT_PRIVACY_RADIUS_M)
            .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
            .is_some();
        if answered {
            return Ok(None);
        }
        // The zone is displaced by the library's own seed, so the cut ends of
        // the files it shares do not sit on a circle anyone can place.
        let seed = read(super::settings_keys::EXPORT_ZONE_SEED)
            .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
            .and_then(|raw| raw.parse::<u64>().ok())
            .ok_or_else(|| "The export zone seed could not be read".to_string())?;
        Ok(Some(Self {
            home: None,
            radius_m: UNANSWERED_RADIUS_M,
            seed,
        }))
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
        let seed = match read(super::settings_keys::EXPORT_ZONE_SEED)
            .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
        {
            Some(raw) => raw.parse::<u64>().map_err(|_| {
                "The export privacy settings hold a value that is not a number".to_string()
            })?,
            None => 0,
        };
        Ok(Some(Self {
            home,
            radius_m,
            seed,
        }))
    }

    /// The zone around `anchor`: the home itself, or with no home the track's
    /// own end.
    fn zone(&self, anchor: (f64, f64)) -> Zone {
        let key = match self.home {
            Some(_) => 0,
            None => cell_key(anchor),
        };
        let drawn = mix(self.seed ^ key);
        let share = ZONE_OFFSET_MIN + ZONE_OFFSET_SPAN * unit(drawn);
        let angle = std::f64::consts::TAU * unit(mix(drawn));
        let offset_m = share * self.radius_m;
        let lat = anchor.0 + offset_m * angle.cos() / METRES_PER_DEGREE;
        let lng = anchor.1
            + offset_m * angle.sin()
                / (METRES_PER_DEGREE * anchor.0.to_radians().cos().abs().max(1e-6));
        Zone {
            centre: (lat, lng),
            radius_m: self.radius_m * (1.0 + share),
        }
    }

    /// The zones the start and the end of a track are cut by: the one zone of
    /// the home for both, or with no home one around each end.
    fn zones(&self, first: (f64, f64), last: (f64, f64)) -> (Zone, Zone) {
        match self.home {
            Some(home) => {
                let zone = self.zone(home);
                (zone, zone)
            }
            None => (self.zone(first), self.zone(last)),
        }
    }

    /// The track with its two ends cut and no hole in it, for a line that is
    /// one navigable path, or `None` when too little is left.
    pub fn apply(&self, points: &[GpsPoint]) -> Option<Vec<GpsPoint>> {
        if self.radius_m <= 0.0 || points.is_empty() {
            return Some(points.to_vec());
        }
        let points = finite_points(points);
        let points = points.as_slice();
        let (head, tail) = (points.first()?, points.last()?);
        let (start, end) = self.zones(
            (head.latitude, head.longitude),
            (tail.latitude, tail.longitude),
        );
        let first = points.iter().position(|p| !start.contains(p))?;
        let last = points.iter().rposition(|p| !end.contains(p))?;
        let kept = &points[first..=last];
        (kept.len() >= MIN_EXPORTABLE_POINTS).then(|| kept.to_vec())
    }

    /// The track as separate runs of points, with every point inside the zone
    /// removed wherever it lies, so a ride that passes the door mid-way does
    /// not carry it. `None` when too little is left to be a track.
    pub fn apply_segments(&self, points: &[GpsPoint]) -> Option<Vec<Vec<GpsPoint>>> {
        if self.radius_m <= 0.0 || points.is_empty() {
            return Some(vec![points.to_vec()]);
        }
        let points = finite_points(points);
        let (head, tail) = (points.first()?, points.last()?);
        let (start, end) = self.zones(
            (head.latitude, head.longitude),
            (tail.latitude, tail.longitude),
        );
        let mut segments: Vec<Vec<GpsPoint>> = Vec::new();
        let mut open = false;
        for point in &points {
            if start.contains(point) || end.contains(point) {
                open = false;
                continue;
            }
            if !open {
                segments.push(Vec::new());
                open = true;
            }
            if let Some(run) = segments.last_mut() {
                run.push(*point);
            }
        }
        let kept: usize = segments.iter().map(Vec::len).sum();
        (kept >= MIN_EXPORTABLE_POINTS).then_some(segments)
    }
}

/// The fixes that have a position. One with none is neither inside nor
/// outside a zone, and would stop a cut at the door, so the writers drop it
/// first.
fn finite_points(points: &[GpsPoint]) -> Vec<GpsPoint> {
    points
        .iter()
        .filter(|p| p.latitude.is_finite() && p.longitude.is_finite())
        .cloned()
        .collect()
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
    /// The cut zone's centre, so the map draws the circle the export cuts and
    /// not the one around the home. The home itself when the radius is zero.
    pub zone_lat: f64,
    pub zone_lng: f64,
    /// The cut zone's radius in metres; zero when there is no trim.
    pub zone_radius_m: f64,
}

/// Longitude degrees spanning `radius_m` at this latitude, bounded so a
/// latitude near the pole widens the box rather than dividing by zero.
fn lng_span_degrees(lat: f64, radius_m: f64) -> f64 {
    let shrink = lat.to_radians().cos().abs().max(1e-6);
    (radius_m / (METRES_PER_DEGREE * shrink)).min(180.0)
}

/// What a trim at this home and radius would do to the current library.
///
/// Counts by the zone an export cuts, built from the library's stored seed, so
/// the number matches the files: the displaced circle, and every point of a
/// track, so a ride that passes the door mid-way is touched. Stored bounding
/// boxes choose the candidates, and only a track whose box meets the zone is
/// decoded. `dropped` is the rides the cut leaves too short to export.
pub(crate) fn export_privacy_preview_from(
    conn: &rusqlite::Connection,
    home_lat: f64,
    home_lng: f64,
    radius_m: f64,
) -> SqlResult<ExportPrivacyPreview> {
    let with_track: u32 =
        conn.query_row("SELECT COUNT(*) FROM gps_tracks", [], |row| row.get(0))?;
    let none = ExportPrivacyPreview {
        with_track,
        touched: 0,
        dropped: 0,
        zone_lat: home_lat,
        zone_lng: home_lng,
        zone_radius_m: 0.0,
    };

    if radius_m.is_nan() || radius_m <= 0.0 || !home_lat.is_finite() || !home_lng.is_finite() {
        return Ok(none);
    }

    let seed = super::settings::setting_from(conn, super::settings_keys::EXPORT_ZONE_SEED)?
        .and_then(|raw| raw.parse::<u64>().ok())
        .unwrap_or(0);
    let trim = PrivacyTrim {
        home: Some((home_lat, home_lng)),
        radius_m,
        seed,
    };
    let zone = trim.zone((home_lat, home_lng));

    let lat_span = zone.radius_m / METRES_PER_DEGREE;
    let lng_span = lng_span_degrees(zone.centre.0, zone.radius_m);
    let (lat_lo, lat_hi) = (zone.centre.0 - lat_span, zone.centre.0 + lat_span);
    let (lng_lo, lng_hi) = (zone.centre.1 - lng_span, zone.centre.1 + lng_span);

    let mut stmt = conn.prepare(
        "SELECT a.id
         FROM activities a
         JOIN gps_tracks g ON g.activity_id = a.id
         WHERE a.max_lat >= ?1 AND a.min_lat <= ?2 AND a.max_lng >= ?3 AND a.min_lng <= ?4",
    )?;
    let ids = stmt
        .query_map([lat_lo, lat_hi, lng_lo, lng_hi], |row| {
            row.get::<_, String>(0)
        })?
        .collect::<SqlResult<Vec<_>>>()?;

    let mut touched: u32 = 0;
    let mut dropped: u32 = 0;
    for id in ids {
        let super::codec::TrackRead::Present(points) = super::codec::read_track(conn, &id) else {
            continue;
        };
        if !points.iter().any(|p| zone.contains(p)) {
            continue;
        }
        touched += 1;
        if trim.apply_segments(&points).is_none() {
            dropped += 1;
        }
    }

    Ok(ExportPrivacyPreview {
        touched,
        dropped,
        zone_lat: zone.centre.0,
        zone_lng: zone.centre.1,
        zone_radius_m: zone.radius_m,
        ..none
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
            seed: 7,
        }
    }

    /// A point `metres` from home along `bearing` radians (0 is north).
    fn at_bearing(lat: f64, lng: f64, bearing: f64, metres: f64) -> GpsPoint {
        GpsPoint {
            latitude: lat + metres * bearing.cos() / 111_320.0,
            longitude: lng + metres * bearing.sin() / (111_320.0 * lat.to_radians().cos()),
            elevation: None,
        }
    }

    fn metres_between(a: (f64, f64), b: (f64, f64)) -> f64 {
        super::super::haversine_distance_meters(a.0, a.1, b.0, b.1)
    }

    /// The centre of the circle of `radius` that the cut ends lie nearest to,
    /// found the way a stranger holding the shared files and the stated radius
    /// would: a search over candidate centres.
    fn fitted_centre(ends: &[(f64, f64)], radius: f64, around: (f64, f64)) -> (f64, f64) {
        let cost = |c: (f64, f64)| -> f64 {
            ends.iter()
                .map(|e| (metres_between(c, *e) - radius).powi(2))
                .sum()
        };
        let mut best = around;
        let mut step = radius * 2.0;
        while step > 0.5 {
            let mut improved = true;
            while improved {
                improved = false;
                for (dn, de) in [(1.0f64, 0.0f64), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)] {
                    let probe = at_bearing(best.0, best.1, de.atan2(dn), step);
                    if cost((probe.latitude, probe.longitude)) < cost(best) {
                        best = (probe.latitude, probe.longitude);
                        improved = true;
                    }
                }
            }
            step /= 2.0;
        }
        best
    }

    /// Scenario: twenty rides leave one home in different directions and are
    /// shared. Expected behaviour: the circle their cut ends lie on is not
    /// centred on the door, whatever the seed.
    #[test]
    fn the_cut_ends_of_many_files_do_not_fix_the_home() {
        const RADIUS: f64 = 250.0;
        let mut near = 0;
        for seed in 1..=20u64 {
            let home = (HOME_LAT + seed as f64 * 0.01, HOME_LNG);
            let trim = PrivacyTrim {
                home: Some(home),
                radius_m: RADIUS,
                seed,
            };
            let ends: Vec<(f64, f64)> = (0..20)
                .map(|k| {
                    let bearing = std::f64::consts::TAU * (k as f64 + 0.37) / 20.0;
                    let track: Vec<GpsPoint> = (0..200)
                        .map(|step| at_bearing(home.0, home.1, bearing, step as f64 * 10.0))
                        .collect();
                    let cut = trim.apply(&track).expect("the ride survives");
                    (cut[0].latitude, cut[0].longitude)
                })
                .collect();
            let centre = fitted_centre(&ends, RADIUS, home);
            if metres_between(centre, home) < RADIUS / 4.0 {
                near += 1;
            }
        }
        assert!(near <= 1, "{near} of 20 homes were located");
    }

    /// Scenario: two libraries that never answered the leave-home-out
    /// question share a track that starts in the same cell.
    ///
    /// Expected behaviour: each cuts the track at its own place, because each
    /// drew a seed when it opened, and an unreadable seed refuses the trim.
    #[test]
    fn unanswered_libraries_draw_their_own_cut_zone() {
        let track: Vec<GpsPoint> = (0..200).map(|k| north(k as f64 * 10.0)).collect();
        let start_of_cut = |dir: &tempfile::TempDir| {
            let path = dir.path().join("unanswered.db");
            let engine =
                crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
            let trim = PrivacyTrim::for_activity(&engine.db)
                .expect("the trim reads")
                .expect("an unanswered library trims");
            assert_ne!(trim.seed, 0);
            let cut = trim.apply(&track).expect("the ride survives");
            (cut[0].latitude, cut[0].longitude)
        };
        let (first, second) = (
            tempfile::TempDir::new().unwrap(),
            tempfile::TempDir::new().unwrap(),
        );
        assert_ne!(start_of_cut(&first), start_of_cut(&second));

        let unreadable = PrivacyTrim::activity_from_reader(|_| Ok(None));
        assert!(unreadable.is_err(), "{unreadable:?}");
    }

    #[test]
    fn a_ride_that_returns_to_the_door_carries_no_point_near_it() {
        let trim = trim(200.0);
        let out_and_back: Vec<GpsPoint> = [
            10.0, 300.0, 900.0, 300.0, 20.0, 5.0, 300.0, 900.0, 300.0, 10.0,
        ]
        .iter()
        .map(|m| north(*m))
        .collect();

        let segments = trim
            .apply_segments(&out_and_back)
            .expect("the ride survives");

        assert_eq!(segments.len(), 2);
        for point in segments.iter().flatten() {
            assert!(
                metres_between((point.latitude, point.longitude), (HOME_LAT, HOME_LNG)) > 200.0
            );
        }
    }

    #[test]
    fn the_gpx_names_no_radius_and_starts_a_segment_after_each_cut() {
        let trim = trim(200.0);
        let ride: Vec<GpsPoint> = [10.0, 300.0, 900.0, 20.0, 600.0, 900.0, 10.0]
            .iter()
            .map(|m| north(*m))
            .collect();
        let (segments, shortened) =
            segments_for_export(Some(&trim), ride).expect("the ride survives");
        let stamp = GpxStamp {
            exported_at: "2026-01-01T00:00:00Z",
            shortened,
        };

        let gpx = generate_gpx("Loop", Some("Ride"), None, &segments, &stamp);

        assert_eq!(gpx.matches("<trkseg>").count(), 2);
        assert!(gpx.contains("Shortened"));
        assert!(!gpx.contains("radius") && !gpx.contains("200 m"), "{gpx}");
    }

    #[test]
    fn a_recording_loses_the_samples_inside_the_zone_and_the_distance_across_them() {
        let trim = trim(200.0);
        let metres = [10.0, 600.0, 1500.0, 20.0, 1200.0, 1500.0, 10.0];
        let points: Vec<GpsPoint> = metres.iter().map(|m| north(*m)).collect();
        let streams = crate::fit::recording::FfiRecordingStreams {
            time: (0..7).map(|i| i as f64).collect(),
            latitude: points.iter().map(|p| p.latitude).collect(),
            longitude: points.iter().map(|p| p.longitude).collect(),
            altitude: Vec::new(),
            heartrate: Vec::new(),
            power: Vec::new(),
            cadence: Vec::new(),
            speed: Vec::new(),
            distance: vec![0.0, 590.0, 1490.0, 2470.0, 3650.0, 4550.0, 5540.0],
        };
        let recording = crate::fit::recording::FfiRecordingFit {
            activity_type: "Ride".to_string(),
            start_unix_millis: 0.0,
            streams,
            laps: Vec::new(),
            paused_seconds: 0.0,
        };

        let (cut, shortened) = trim_recording(&trim, recording).expect("the ride survives");

        assert!(shortened);
        assert_eq!(cut.streams.latitude.len(), 4);
        // The 2160 m between the fixes either side of the door is closed up.
        assert_eq!(cut.streams.distance, vec![0.0, 900.0, 900.0, 1800.0]);
    }

    #[test]
    fn a_recording_file_that_starts_at_home_is_trimmed_by_its_bytes() {
        let metres = [
            10.0, 60.0, 600.0, 900.0, 1500.0, 2400.0, 1400.0, 700.0, 80.0, 10.0,
        ];
        let points: Vec<GpsPoint> = metres.iter().map(|m| north(*m)).collect();
        let recording = crate::fit::recording::FfiRecordingFit {
            activity_type: "Ride".to_string(),
            start_unix_millis: 1_700_000_000_000.0,
            streams: crate::fit::recording::FfiRecordingStreams {
                time: (0..10).map(|i| i as f64).collect(),
                latitude: points.iter().map(|p| p.latitude).collect(),
                longitude: points.iter().map(|p| p.longitude).collect(),
                altitude: Vec::new(),
                heartrate: Vec::new(),
                power: Vec::new(),
                cadence: Vec::new(),
                speed: Vec::new(),
                distance: (0..10).map(|i| i as f64 * 100.0).collect(),
            },
            laps: Vec::new(),
            paused_seconds: 0.0,
        };
        let bytes = recording.to_fit();

        let fit = recording_fit_file_from(&bytes, "Morning ride", Some(&trim(200.0)))
            .expect("the file decodes");

        let ActivityFit::Ready(file) = fit else {
            panic!("the ride is long enough to share");
        };
        assert_eq!(file.filename, "Morning_ride.fit");
        let track = crate::fit::parse::parse_fit_track(&file.content).unwrap();
        assert!(!track.is_empty());
        for point in &track {
            let metres = (point.latitude - HOME_LAT) * 111_320.0;
            assert!(
                metres.abs() > 200.0,
                "{metres} m from home is inside the zone"
            );
        }
    }

    #[test]
    fn a_recording_file_with_too_little_outside_the_zone_is_trimmed_away() {
        let points: Vec<GpsPoint> = [10.0, 20.0, 30.0, 40.0].iter().map(|m| north(*m)).collect();
        let recording = crate::fit::recording::FfiRecordingFit {
            activity_type: "Ride".to_string(),
            start_unix_millis: 1_700_000_000_000.0,
            streams: crate::fit::recording::FfiRecordingStreams {
                time: (0..4).map(|i| i as f64).collect(),
                latitude: points.iter().map(|p| p.latitude).collect(),
                longitude: points.iter().map(|p| p.longitude).collect(),
                ..Default::default()
            },
            laps: Vec::new(),
            paused_seconds: 0.0,
        };

        let fit = recording_fit_file_from(&recording.to_fit(), "Short", Some(&trim(200.0)))
            .expect("the file decodes");

        assert!(matches!(fit, ActivityFit::TrimmedAway));
    }

    #[test]
    fn an_unreadable_recording_file_is_an_error() {
        assert!(recording_fit_file_from(b"not a fit file", "x", None).is_err());
    }

    #[test]
    fn a_new_home_draws_a_new_seed_and_the_same_home_keeps_it() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER);",
        )
        .unwrap();
        let write = |pairs: &[(&str, &str)]| {
            let pairs: Vec<(String, String)> = pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
            super::super::settings::set_settings_on(&conn, &pairs).unwrap();
        };
        let seed = || {
            super::super::settings::setting_from(
                &conn,
                super::super::settings_keys::EXPORT_ZONE_SEED,
            )
            .unwrap()
        };
        let home = [(HOME_LAT_KEY, "46.2333"), (HOME_LNG_KEY, "7.36")];

        write(&[(RADIUS_KEY, "200")]);
        let first = seed().expect("a radius draws the first seed");
        write(&home);
        let second = seed().expect("a home draws a seed");
        write(&home);
        assert_eq!(seed().as_deref(), Some(second.as_str()));
        write(&[(HOME_LAT_KEY, "46.5")]);
        assert_ne!(seed().as_deref(), Some(second.as_str()));
        assert_ne!(first, second);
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
    fn a_ride_entirely_inside_the_radius_is_not_exported() {
        let track: Vec<GpsPoint> = [10.0, 40.0, 20.0].iter().map(|m| north(*m)).collect();

        assert!(trim(100.0).apply(&track).is_none());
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
        // The athlete has answered the privacy question with the whole track. The
        // unanswered default cuts both ends of a fixture this short, so this test
        // is about elevation and needs the whole line.
        crate::persistence::settings::set_settings_on(
            &engine.db,
            &[(
                crate::persistence::settings_keys::EXPORT_PRIVACY_RADIUS_M.to_string(),
                "0".to_string(),
            )],
        )
        .expect("answer the question");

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

    fn engine(dir: &TempDir) -> PersistentEngine {
        let path = dir.path().join("routes.db");
        PersistentEngine::new(path.to_str().unwrap()).expect("engine")
    }
}

#[cfg(test)]
mod strength_side_tests {
    use super::*;
    use crate::fit::SetSide;
    use crate::fit::parse::parse_fit_strength_sets;

    /// A one-arm row from a watch: left, a rest, right, and a two-handed set.
    fn watch_file() -> Vec<u8> {
        let set = |kind: SetKind, side: Option<SetSide>, start: u32| WrittenSet {
            kind,
            category: (kind != SetKind::Rest).then_some(23),
            name: (kind != SetKind::Rest).then_some(24),
            repetitions: (kind != SetKind::Rest).then_some(8),
            weight_kg: (kind != SetKind::Rest).then_some(22.5),
            start_offset_secs: start,
            duration_secs: 30.0,
            side,
        };
        StrengthSession {
            start_unix: 1_767_592_800,
            sets: vec![
                set(SetKind::Active, Some(SetSide::Left), 0),
                set(SetKind::Rest, None, 30),
                set(SetKind::Active, Some(SetSide::Right), 90),
                set(SetKind::Active, None, 150),
            ],
            heart_rate: Vec::new(),
            weight_unit: crate::strength::weight::WeightUnit::Kilogram,
        }
        .to_fit()
    }

    /// Scenario: a watch's file naming a left and a right set is parsed and stored, then
    /// exported and the export parsed again, as a second device would read it.
    ///
    /// Expected behaviour: the stored sets keep their sides, the export writes them, and
    /// the file read back names the same sides as the one the watch wrote.
    #[test]
    fn a_stored_sets_side_survives_the_export() {
        let engine = PersistentEngine::in_memory().unwrap();
        let parsed = parse_fit_strength_sets(&watch_file()).unwrap();
        engine.store_exercise_sets("lift", &parsed).unwrap();
        let expected = vec![Some(SetSide::Left), None, Some(SetSide::Right), None];

        let stored: Vec<_> = engine
            .get_exercise_sets("lift")
            .unwrap()
            .iter()
            .map(|set| set.side)
            .collect();
        assert_eq!(stored, expected);

        let exported = activity_strength(&engine.db, "lift").unwrap().unwrap();
        let written: Vec<_> = exported.sets.iter().map(|set| set.side).collect();
        assert_eq!(written, expected);

        let read_back: Vec<_> = parse_fit_strength_sets(&exported.to_fit())
            .unwrap()
            .iter()
            .map(|set| set.side)
            .collect();
        assert_eq!(read_back, expected);
    }
}
