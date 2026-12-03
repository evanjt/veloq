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
use super::codec::TrackRead;
use crate::GpsPoint;
use crate::persistence::line_simplify::METRES_PER_DEGREE;

/// Why an activity is not in an export. The athlete acts on each differently:
/// a trainer ride has nothing to export, a trimmed ride is the privacy setting
/// doing its job, and a failure is a fault worth reporting.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SkipReason {
    NoTrack,
    Trimmed,
    Failed,
}

/// One activity left out of an export, with the reason it was left out. An
/// export that silently drops an unreadable track is indistinguishable from
/// one the user simply has no data for, so every skip is named.
struct SkippedActivity {
    activity_id: String,
    reason: String,
    kind: SkipReason,
    /// The skip was a decode failure rather than an absence of data.
    unreadable: bool,
}

impl SkippedActivity {
    fn new(activity_id: &str, kind: SkipReason, reason: impl Into<String>) -> Self {
        SkippedActivity {
            activity_id: activity_id.to_string(),
            reason: reason.into(),
            kind,
            unreadable: false,
        }
    }

    fn unreadable(activity_id: &str, reason: &str) -> Self {
        SkippedActivity {
            activity_id: activity_id.to_string(),
            reason: format!("unreadable track: {}", reason),
            kind: SkipReason::Failed,
            unreadable: true,
        }
    }

    fn as_json(&self) -> serde_json::Value {
        serde_json::json!({ "id": self.activity_id, "reason": self.reason })
    }
}

/// Log the unreadable skips at error, so a decode failure reaches the log even
/// when nobody opens the export.
fn log_unreadable(skipped: &[SkippedActivity]) {
    for entry in skipped.iter().filter(|s| s.unreadable) {
        log::error!(
            "[BulkExport] activity {} not exported: {}",
            entry.activity_id,
            entry.reason
        );
    }
}

/// A stored start as the athlete's wall clock, with no zone.
///
/// Sync stores `start_date_local`, a naive local time, as if it were UTC, so
/// the value is no instant. A trailing `Z` would claim one and move every ride
/// by the athlete's offset in whatever reads the file.
fn wall_clock(ts: i64) -> Option<String> {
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

    fn as_json(&self) -> serde_json::Value {
        serde_json::json!({
            "app": "Veloq",
            "appVersion": APP_VERSION,
            "exportedAt": self.exported_at,
            "source": "intervals.icu",
            "units": { "distance": "m", "movingTime": "s" },
            "privacyRadiusM": self.privacy_radius_m,
        })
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

/// One activity's row in `activities.json`. An unknown date, distance or
/// moving time is null, because zero is a measurement. The fields are declared
/// in sorted order, the order the file has always carried.
#[derive(serde::Serialize)]
struct ActivityRow {
    date: Option<String>,
    /// Metres.
    distance: Option<f64>,
    #[serde(rename = "hasGpx")]
    has_gpx: bool,
    id: String,
    /// Seconds.
    #[serde(rename = "movingTime")]
    moving_time: Option<i64>,
    name: String,
    sport: String,
    /// The privacy trim shortened the exported track.
    trimmed: bool,
}

/// `name`, or the first free `name_2`, `name_3` and so on. Two rides share a
/// stem whenever a watch names both legs of a commute alike, and the archive
/// refuses a repeated entry. `written` holds names uppercased, because a
/// case-insensitive filesystem, the default on macOS and Windows, extracts
/// `Ride.gpx` and `ride.gpx` to one file. Lowercasing would keep a final `ς`
/// apart from `σ`, which both uppercase to `Σ`.
fn unique_entry(written: &mut std::collections::HashSet<String>, stem: &str) -> String {
    let mut name = format!("{stem}.gpx");
    let mut n = 2;
    while written.contains(&name.to_uppercase()) {
        name = format!("{stem}_{n}.gpx");
        n += 1;
    }
    written.insert(name.to_uppercase());
    name
}

/// What a finished bulk export wrote, and what it left out under each reason.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiBulkExportResult")]
pub struct BulkExportResult {
    pub exported: u32,
    /// Activities with no stored track, such as trainer rides.
    pub no_track: u32,
    /// Tracks the privacy trim left too short to export.
    pub trimmed: u32,
    /// Tracks that could not be read or written.
    pub failed: u32,
    pub total_bytes: f64,
}

impl BulkExportResult {
    fn tally(exported: u32, skipped: &[SkippedActivity], total_bytes: u64) -> Self {
        let count = |kind| skipped.iter().filter(|s| s.kind == kind).count() as u32;
        BulkExportResult {
            exported,
            no_track: count(SkipReason::NoTrack),
            trimmed: count(SkipReason::Trimmed),
            failed: count(SkipReason::Failed),
            total_bytes: total_bytes as f64,
        }
    }
}

/// Which file a bulk export writes.
///
/// The wire carries the variant's position, so the order here is the contract:
/// append, never reorder. The discriminants start at one so no member is
/// falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum BulkExportFormat {
    /// A ZIP of one GPX file per activity, plus its metadata and skip list.
    Gpx = 1,
    /// One GeoJSON FeatureCollection holding every track.
    GeoJson = 2,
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

    /// The row count is one cheap query and it is what makes a progress bar
    /// possible. A failure to count is not a failure to export, so it leaves
    /// the total at zero.
    fn set_total_from(&self, db: &rusqlite::Connection) {
        if let Ok(count) = db.query_row("SELECT COUNT(*) FROM gps_tracks", [], |row| {
            row.get::<_, i64>(0)
        }) {
            self.total.store(count.max(0) as u32, Ordering::Relaxed);
        }
    }
}

/// The two whole-library exports, called the way the app calls them: on the
/// export thread over its own read-only connection. The engine exposes no
/// synchronous export, so tests reach the exports through this trait.
#[cfg(test)]
pub(crate) trait BulkExportForTests {
    /// Every activity with GPS data as GPX files inside a ZIP archive.
    fn bulk_export_gpx(&self, dest_path: &str) -> Result<BulkExportResult, String>;
    /// Every activity with GPS data as one GeoJSON FeatureCollection.
    fn bulk_export_geojson(&self, dest_path: &str) -> Result<BulkExportResult, String>;
}

#[cfg(test)]
impl BulkExportForTests for PersistentEngine {
    fn bulk_export_gpx(&self, dest_path: &str) -> Result<BulkExportResult, String> {
        run_bulk_export_for_test(self, BulkExportFormat::Gpx, dest_path)
    }

    fn bulk_export_geojson(&self, dest_path: &str) -> Result<BulkExportResult, String> {
        run_bulk_export_for_test(self, BulkExportFormat::GeoJson, dest_path)
    }
}

#[cfg(test)]
fn run_bulk_export_for_test(
    engine: &PersistentEngine,
    format: BulkExportFormat,
    dest_path: &str,
) -> Result<BulkExportResult, String> {
    engine
        .bulk_export_background(format, dest_path, Default::default())?
        .recv_blocking()
        .unwrap_or_else(|| Err("Export thread died without a result".to_string()))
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
    let Some(points) = crate::persistence::activities::pooled::gps_track(conn, activity_id) else {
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
    let course = crate::fit_course::CourseLine {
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

/// The recording shortened at both ends by the privacy trim, or `None` when too
/// little of its track is left. The cut is by sample, the first and the last
/// that lie outside the radius, so the file keeps every sensor reading of the
/// samples it keeps. Time and distance restart at the first kept sample and
/// the start moves with it. Laps are dropped from a shortened recording,
/// because their summaries cover the samples that were cut. A recording with
/// no positions has no start to hide and is returned as it is.
fn trim_recording(
    trim: &PrivacyTrim,
    mut recording: crate::fit_recording::FfiRecordingFit,
) -> Option<(crate::fit_recording::FfiRecordingFit, bool)> {
    let streams = &recording.streams;
    let fixes: Vec<usize> = (0..streams.latitude.len())
        .filter(|&i| sample_has_fix(streams.latitude[i], streams.longitude[i]))
        .collect();
    if fixes.is_empty() {
        return Some((recording, false));
    }
    let outside = |i: &usize| {
        super::haversine_distance_meters(
            streams.latitude[*i],
            streams.longitude[*i],
            trim.home_lat,
            trim.home_lng,
        ) > trim.radius_m
    };
    let first = fixes.iter().copied().find(outside)?;
    let last = fixes.iter().copied().rfind(outside)?;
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

/// The FIT file for one stored activity, written from the same rows and the
/// same writer as the file a sealed pack carries, through the same export
/// privacy trim as the GPX file. `NoRows` for a key the library holds no
/// samples for.
pub(crate) fn activity_fit_file_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<ActivityFit, String> {
    let recording = crate::persistence::seal::ride_bytes::activity_recording_of(conn, activity_id)
        .map_err(|e| format!("Query failed: {}", e))?;
    let Some(recording) = recording else {
        return Ok(ActivityFit::NoRows);
    };
    let recording = match PrivacyTrim::from_connection(conn)? {
        None => recording,
        Some(trim) => match trim_recording(&trim, recording) {
            Some((kept, _)) => kept,
            None => return Ok(ActivityFit::TrimmedAway),
        },
    };
    let name = activity_name(conn, activity_id)?.unwrap_or_else(|| activity_id.to_string());
    Ok(ActivityFit::Ready(FitCourseFile {
        filename: format!("{}.fit", gpx_file_stem(&name)),
        content: recording.to_fit(),
    }))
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

    /// Start a bulk export on a background thread, on a connection of its own.
    ///
    /// Reading a whole library into a file takes seconds. On the calling
    /// thread that is seconds of dropped frames, and under the engine's write
    /// lock it is seconds of stalled writes for every sync landing behind it,
    /// so the export gets the same treatment as the backup: its own thread and
    /// its own connection. Only the privacy trim is read here, because it is
    /// one setting and it decides what the file may contain.
    ///
    /// `progress` is the run's own counters and stop latch, made by the caller
    /// so a stop asked for before the worker starts still reaches it.
    ///
    /// An unreadable trim answers an error before any thread starts.
    pub fn bulk_export_background(
        &self,
        format: BulkExportFormat,
        dest_path: &str,
        progress: Arc<BulkExportProgress>,
    ) -> Result<super::BulkExportHandle, String> {
        let db_path = self.db_path.clone();
        let dest_path = dest_path.to_string();
        let trim = PrivacyTrim::from_settings(self)?;
        let worker_progress = Arc::clone(&progress);
        let (tx, rx) = std::sync::mpsc::channel();

        crate::threads::spawn_named("veloq-export", move || {
            let result = open_export_connection(&db_path).and_then(|db| match format {
                BulkExportFormat::Gpx => export_gpx(&db, trim, &dest_path, &worker_progress),
                BulkExportFormat::GeoJson => {
                    export_geojson(&db, trim, &dest_path, &worker_progress)
                }
            });
            if let Err(e) = &result {
                log::error!("[BulkExport] Export to {} failed: {}", dest_path, e);
            }
            tx.send(result).ok();
        });

        Ok(super::BulkExportHandle {
            receiver: rx,
            progress,
        })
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
    let dest_path = dest_path.to_string();
    let (tx, rx) = std::sync::mpsc::channel();

    crate::threads::spawn_named("veloq-export", move || {
        let result = open_export_connection(&db_path).and_then(|db| {
            super::library_export::write_library_export(
                &db,
                &dest_path,
                options,
                sealing.as_ref(),
                &progress,
            )
        });
        if let Err(e) = &result {
            log::error!("[LibraryExport] Export to {} failed: {}", dest_path, e);
        }
        tx.send(result).ok();
    });

    super::LibraryExportHandle { receiver: rx }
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
    pub home_lat: f64,
    pub home_lng: f64,
    /// Metres. Zero is off, which is exactly the behaviour before this existed.
    pub radius_m: f64,
}

/// Fewer points than this is not a track, so the activity is named in the skip
/// ledger rather than exported as a degenerate one.
const MIN_EXPORTABLE_POINTS: usize = 2;

impl PrivacyTrim {
    /// The trim the athlete has configured, or none. Both halves are needed:
    /// a radius with no home cannot trim anything, and a home with no radius
    /// is not a request to.
    ///
    /// An unreadable setting is an error, not no trim: the export it would
    /// have trimmed is refused rather than written with the door in it.
    pub fn from_settings(engine: &PersistentEngine) -> Result<Option<Self>, String> {
        Self::from_reader(|key| engine.get_setting(key))
    }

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
        let (Some(home_lat), Some(home_lng)) = (home_lat, home_lng) else {
            return Ok(None);
        };
        Ok(Some(Self {
            home_lat,
            home_lng,
            radius_m,
        }))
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

        let inside = |p: &GpsPoint| {
            super::haversine_distance_meters(p.latitude, p.longitude, self.home_lat, self.home_lng)
                <= self.radius_m
        };

        let first = points.iter().position(|p| !inside(p))?;
        let last = points.iter().rposition(|p| !inside(p))?;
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
            home_lat: HOME_LAT,
            home_lng: HOME_LNG,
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
    fn a_track_that_never_approaches_home_is_untouched() {
        let track: Vec<GpsPoint> = [800.0, 1200.0, 1500.0].iter().map(|m| north(*m)).collect();

        assert_eq!(trim(100.0).apply(&track).unwrap(), track);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_radius_of_zero_is_exactly_the_old_behaviour() {
        let track: Vec<GpsPoint> = [5.0, 10.0, 400.0].iter().map(|m| north(*m)).collect();

        assert_eq!(trim(0.0).apply(&track).unwrap(), track);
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
        assert_eq!(trim.home_lat, 46.2333);
        assert_eq!(trim.home_lng, 7.36);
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

/// An activity with no row in `gps_tracks`, such as a trainer ride.
struct Trackless {
    id: String,
    name: Option<String>,
    sport: Option<String>,
    date: Option<i64>,
    distance: Option<f64>,
    moving_time: Option<i64>,
}

/// Every activity with no stored track. Both writers name these in their skip
/// ledger, so the two formats count the same library the same way.
fn trackless_activities(db: &rusqlite::Connection) -> Result<Vec<Trackless>, String> {
    let mut stmt = db
        .prepare(
            "SELECT m.activity_id, m.name, m.sport_type, m.date, m.distance, m.moving_time
             FROM activity_metrics m
             WHERE m.activity_id NOT IN (SELECT activity_id FROM gps_tracks)
             ORDER BY m.date DESC",
        )
        .map_err(|e| format!("No-GPS query failed: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Trackless {
                id: row.get(0)?,
                name: row.get(1)?,
                sport: row.get(2)?,
                date: row.get(3)?,
                distance: row.get(4)?,
                moving_time: row.get(5)?,
            })
        })
        .map_err(|e| format!("No-GPS query failed: {}", e))?;
    Ok(rows.flatten().collect())
}

/// One stored track with the metrics both writers put beside it.
struct StoredTrack {
    activity_id: String,
    track_blob: Vec<u8>,
    name: Option<String>,
    sport_type: Option<String>,
    date: Option<i64>,
    distance: Option<f64>,
    moving_time: Option<i64>,
}

/// Tracks read under one hold. Few enough that the suspension waits a moment
/// for the page in flight, not for the export.
const EXPORT_PAGE: i64 = 32;

/// Newest first, a page at a time from the key after `?1`/`?2`. A track with
/// no metrics row sorts last, under the key `?3`, which no date reaches. The
/// inner select reads keys alone, so the sort never carries a track blob.
const EXPORT_PAGE_SQL: &str = "
    SELECT g.activity_id, g.track_data, m.name, m.sport_type, m.date, m.distance,
           m.moving_time, page.sort_key
    FROM (SELECT t.activity_id AS id, IFNULL(a.date, ?3) AS sort_key
          FROM gps_tracks t
          LEFT JOIN activity_metrics a ON a.activity_id = t.activity_id
          WHERE ?1 IS NULL
             OR IFNULL(a.date, ?3) < ?1
             OR (IFNULL(a.date, ?3) = ?1 AND t.activity_id > ?2)
          ORDER BY sort_key DESC, id
          LIMIT ?4) page
    JOIN gps_tracks g ON g.activity_id = page.id
    LEFT JOIN activity_metrics m ON m.activity_id = page.id
    ORDER BY page.sort_key DESC, page.id";

/// Hand every stored track to `write`, newest first, counting each as visited.
///
/// The library is read in pages, each its own short read under a suspension
/// hold that ends, statement finalised, before the next is asked for. On iOS a
/// read open across a suspension holds a lock in the shared container, which
/// the system answers with a termination, so the whole export may not be one
/// read. While suspended the next page's hold waits for the resume, and the
/// writer's own file stays open meanwhile, since it is not the library.
/// A track whose row cannot be read reaches `write` as the skip naming it, and
/// an error from `write` ends the export.
fn each_stored_track(
    db: &rusqlite::Connection,
    progress: &BulkExportProgress,
    mut write: impl FnMut(Result<StoredTrack, SkippedActivity>) -> Result<(), String>,
) -> Result<(), String> {
    let mut after: Option<(i64, String)> = None;
    loop {
        let _read = super::suspension::begin_read()
            .ok_or_else(|| "The export was refused while the engine is suspended".to_string())?;
        let mut stmt = db
            .prepare(EXPORT_PAGE_SQL)
            .map_err(|e| format!("Query failed: {}", e))?;
        let (after_key, after_id) = match &after {
            Some((key, id)) => (Some(*key), id.as_str()),
            None => (None, ""),
        };
        let mut rows = stmt
            .query(rusqlite::params![
                after_key,
                after_id,
                i64::MIN,
                EXPORT_PAGE
            ])
            .map_err(|e| format!("Query failed: {}", e))?;
        let mut read: i64 = 0;
        while let Some(row) = rows.next().map_err(|e| format!("Query failed: {}", e))? {
            if progress.cancelled() {
                return Err(JOB_CANCELLED.to_string());
            }
            read += 1;
            let key: i64 = row.get(7).map_err(|e| format!("Query failed: {}", e))?;
            let id: String = row.get(0).map_err(|e| format!("Query failed: {}", e))?;
            let track = (|| -> SqlResult<StoredTrack> {
                Ok(StoredTrack {
                    activity_id: id.clone(),
                    track_blob: row.get(1)?,
                    name: row.get(2)?,
                    sport_type: row.get(3)?,
                    date: row.get(4)?,
                    distance: row.get(5)?,
                    moving_time: row.get(6)?,
                })
            })()
            .map_err(|e| {
                SkippedActivity::new(&id, SkipReason::Failed, format!("row read failed: {}", e))
            });
            after = Some((key, id));
            progress.visit();
            write(track)?;
        }
        if read < EXPORT_PAGE {
            return Ok(());
        }
    }
}

/// `read` under a suspension hold, for the one-statement reads either side of
/// the paged tracks.
pub(crate) fn held_read<T>(read: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let _read = super::suspension::begin_read()
        .ok_or_else(|| "The export was refused while the engine is suspended".to_string())?;
    read()
}

/// A stopped export leaves nothing at its destination. A half-written
/// archive opens as a shorter library than the athlete has, so it is not
/// kept as partial work.
fn nothing_left_if_cancelled(
    dest_path: &str,
    outcome: Result<BulkExportResult, String>,
) -> Result<BulkExportResult, String> {
    if outcome.as_ref().is_err_and(|e| e == JOB_CANCELLED) {
        let _ = std::fs::remove_file(dest_path);
    }
    outcome
}

/// The gpx writer, taking the connection rather than the engine, so a
/// background thread can run it on a connection of its own.
fn export_gpx(
    db: &rusqlite::Connection,
    trim: Option<PrivacyTrim>,
    dest_path: &str,
    progress: &BulkExportProgress,
) -> Result<BulkExportResult, String> {
    nothing_left_if_cancelled(dest_path, write_gpx(db, trim, dest_path, progress))
}

fn write_gpx(
    db: &rusqlite::Connection,
    trim: Option<PrivacyTrim>,
    dest_path: &str,
    progress: &BulkExportProgress,
) -> Result<BulkExportResult, String> {
    let file = std::fs::File::create(dest_path)
        .map_err(|e| format!("Failed to create ZIP file: {}", e))?;

    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(6));

    held_read(|| {
        progress.set_total_from(db);
        Ok(())
    })?;
    let stamp = ExportStamp::now(trim.as_ref());
    let mut exported: u32 = 0;
    let mut skipped: Vec<SkippedActivity> = Vec::new();
    let mut total_bytes: u64 = 0;

    // Metadata entries for activities.json
    let mut metadata_entries: Vec<ActivityRow> = Vec::new();
    let mut entry_names = std::collections::HashSet::new();

    each_stored_track(db, progress, |track| {
        let StoredTrack {
            activity_id,
            track_blob,
            name,
            sport_type,
            date,
            distance,
            moving_time,
        } = match track {
            Ok(track) => track,
            Err(unread) => {
                skipped.push(unread);
                return Ok(());
            }
        };

        let points: Vec<GpsPoint> = match TrackRead::from_blob(&track_blob) {
            TrackRead::Present(points) => points,
            TrackRead::Missing => {
                skipped.push(SkippedActivity::new(
                    &activity_id,
                    SkipReason::NoTrack,
                    "no stored track",
                ));
                return Ok(());
            }
            TrackRead::Corrupt(reason) => {
                skipped.push(SkippedActivity::unreadable(&activity_id, &reason));
                return Ok(());
            }
        };

        if points.is_empty() {
            skipped.push(SkippedActivity::new(
                &activity_id,
                SkipReason::NoTrack,
                "track holds no points",
            ));
            return Ok(());
        }

        let display_name = name.as_deref().unwrap_or(&activity_id);
        let date_str = date.and_then(wall_clock);
        let date_prefix = date
            .map(|ts| {
                chrono::DateTime::from_timestamp(ts, 0)
                    .map(|dt| dt.format("%Y-%m-%d").to_string())
                    .unwrap_or_else(|| "unknown".to_string())
            })
            .unwrap_or_else(|| "unknown".to_string());

        // The exported copy alone is shortened. The stored track and every
        // index into it are untouched.
        let Some((points, shortened)) = trim_for_export(trim.as_ref(), points) else {
            skipped.push(SkippedActivity::new(
                &activity_id,
                SkipReason::Trimmed,
                "trimmed to fewer points than a track",
            ));
            return Ok(());
        };

        // The same test the GeoJSON writer makes, so the two count it alike.
        if !points
            .iter()
            .any(|p| p.latitude.is_finite() && p.longitude.is_finite())
        {
            skipped.push(SkippedActivity::new(
                &activity_id,
                SkipReason::Failed,
                "track holds no finite coordinates",
            ));
            return Ok(());
        }

        // Generate GPX XML
        let gpx = generate_gpx(
            display_name,
            sport_type.as_deref(),
            date_str.as_deref(),
            &points,
            &stamp.for_track(shortened),
        );

        let safe_name = gpx_file_stem(display_name);
        let filename = unique_entry(&mut entry_names, &format!("{date_prefix}_{safe_name}"));

        // Write to ZIP
        if let Err(e) = zip.start_file(&filename, options) {
            log::warn!("Failed to start ZIP entry {}: {}", filename, e);
            skipped.push(SkippedActivity::new(
                &activity_id,
                SkipReason::Failed,
                format!("archive entry failed: {}", e),
            ));
            return Ok(());
        }
        if let Err(e) = zip.write_all(gpx.as_bytes()) {
            log::warn!("Failed to write ZIP entry {}: {}", filename, e);
            skipped.push(SkippedActivity::new(
                &activity_id,
                SkipReason::Failed,
                format!("archive write failed: {}", e),
            ));
            return Ok(());
        }

        total_bytes += gpx.len() as u64;
        exported += 1;

        // Add metadata entry
        metadata_entries.push(ActivityRow {
            date: date_str,
            distance,
            has_gpx: true,
            name: display_name.to_string(),
            id: activity_id,
            moving_time,
            sport: sport_type.unwrap_or_else(|| UNKNOWN_SPORT.to_string()),
            trimmed: shortened,
        });
        Ok(())
    })?;

    // Also add activities WITHOUT GPS tracks to metadata
    for Trackless {
        id,
        name,
        sport,
        date,
        distance,
        moving_time,
    } in held_read(|| trackless_activities(db))?
    {
        metadata_entries.push(ActivityRow {
            date: date.and_then(wall_clock),
            distance,
            has_gpx: false,
            name: name.unwrap_or_else(|| id.clone()),
            id: id.clone(),
            moving_time,
            sport: sport.unwrap_or_else(|| UNKNOWN_SPORT.to_string()),
            trimmed: false,
        });
        skipped.push(SkippedActivity::new(
            &id,
            SkipReason::NoTrack,
            "no stored track",
        ));
    }

    // Write activities.json metadata
    let meta_json =
        serde_json::to_string_pretty(&metadata_entries).unwrap_or_else(|_| "[]".to_string());
    zip.start_file("activities.json", options)
        .map_err(|e| format!("Failed to write metadata: {}", e))?;
    zip.write_all(meta_json.as_bytes())
        .map_err(|e| format!("Failed to write metadata: {}", e))?;
    total_bytes += meta_json.len() as u64;

    // The archive carries its own omissions, so a user who opens it can
    // see which activities are absent and why without reading a log.
    let skipped_json =
        serde_json::to_string_pretty(&skipped.iter().map(|s| s.as_json()).collect::<Vec<_>>())
            .unwrap_or_else(|_| "[]".to_string());
    zip.start_file("skipped.json", options)
        .map_err(|e| format!("Failed to write skip list: {}", e))?;
    zip.write_all(skipped_json.as_bytes())
        .map_err(|e| format!("Failed to write skip list: {}", e))?;
    total_bytes += skipped_json.len() as u64;

    let stamp_json =
        serde_json::to_string_pretty(&stamp.as_json()).unwrap_or_else(|_| "{}".to_string());
    zip.start_file("export.json", options)
        .map_err(|e| format!("Failed to write provenance: {}", e))?;
    zip.write_all(stamp_json.as_bytes())
        .map_err(|e| format!("Failed to write provenance: {}", e))?;
    total_bytes += stamp_json.len() as u64;

    zip.finish()
        .map_err(|e| format!("Failed to finalize ZIP: {}", e))?;

    log_unreadable(&skipped);
    log::info!(
        "[BulkExport] Exported {} activities ({} skipped), {} bytes uncompressed",
        exported,
        skipped.len(),
        total_bytes
    );

    Ok(BulkExportResult::tally(exported, &skipped, total_bytes))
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

/// The geojson writer, taking the connection rather than the engine, so a
/// background thread can run it on a connection of its own.
fn export_geojson(
    db: &rusqlite::Connection,
    trim: Option<PrivacyTrim>,
    dest_path: &str,
    progress: &BulkExportProgress,
) -> Result<BulkExportResult, String> {
    nothing_left_if_cancelled(dest_path, write_geojson(db, trim, dest_path, progress))
}

fn write_geojson(
    db: &rusqlite::Connection,
    trim: Option<PrivacyTrim>,
    dest_path: &str,
    progress: &BulkExportProgress,
) -> Result<BulkExportResult, String> {
    use std::io::BufWriter;

    let file = std::fs::File::create(dest_path)
        .map_err(|e| format!("Failed to create GeoJSON file: {}", e))?;
    let mut writer = BufWriter::new(file);

    held_read(|| {
        progress.set_total_from(db);
        Ok(())
    })?;
    let mut exported: u32 = 0;
    let mut skipped: Vec<SkippedActivity> = Vec::new();
    let mut total_bytes: u64 = 0;

    // The provenance is a foreign member ahead of the features, so a reader
    // streaming the file meets it before the first track.
    let stamp_json = serde_json::to_string(&ExportStamp::now(trim.as_ref()).as_json())
        .unwrap_or_else(|_| "{}".to_string());
    let header =
        format!("{{\"type\":\"FeatureCollection\",\"export\":{stamp_json},\"features\":[\n");
    writer
        .write_all(header.as_bytes())
        .map_err(|e| format!("Write failed: {}", e))?;
    total_bytes += header.len() as u64;

    let mut first = true;
    each_stored_track(db, progress, |track| {
        let StoredTrack {
            activity_id,
            track_blob,
            name,
            sport_type,
            date,
            distance,
            moving_time,
        } = match track {
            Ok(track) => track,
            Err(unread) => {
                skipped.push(unread);
                return Ok(());
            }
        };

        let points: Vec<GpsPoint> = match TrackRead::from_blob(&track_blob) {
            TrackRead::Present(points) => points,
            TrackRead::Missing => {
                skipped.push(SkippedActivity::new(
                    &activity_id,
                    SkipReason::NoTrack,
                    "no stored track",
                ));
                return Ok(());
            }
            TrackRead::Corrupt(reason) => {
                skipped.push(SkippedActivity::unreadable(&activity_id, &reason));
                return Ok(());
            }
        };

        if points.is_empty() {
            skipped.push(SkippedActivity::new(
                &activity_id,
                SkipReason::NoTrack,
                "track holds no points",
            ));
            return Ok(());
        }

        let display_name = name.as_deref().unwrap_or(&activity_id);
        let sport = sport_type.as_deref().unwrap_or(UNKNOWN_SPORT);
        let date_str = date.and_then(wall_clock);

        // The exported copy alone is shortened. The stored track and every
        // index into it are untouched. The setting names no format, so this is
        // the same trim the GPX writer applies to the same rows.
        let Some((points, shortened)) = trim_for_export(trim.as_ref(), points) else {
            skipped.push(SkippedActivity::new(
                &activity_id,
                SkipReason::Trimmed,
                "trimmed to fewer points than a track",
            ));
            return Ok(());
        };

        if !points.iter().any(is_finite_point) {
            skipped.push(SkippedActivity::new(
                &activity_id,
                SkipReason::Failed,
                "track holds no finite coordinates",
            ));
            return Ok(());
        }

        if !first {
            writer
                .write_all(b",\n")
                .map_err(|e| format!("Write failed: {}", e))?;
        }
        let feature = GeoJsonFeature {
            id: &activity_id,
            name: display_name,
            sport,
            date: date_str.as_deref(),
            distance,
            moving_time,
            trimmed: shortened,
            points: &points,
        };
        let written = write_geojson_feature(&mut writer, &feature)?;

        total_bytes += written;
        exported += 1;
        first = false;
        Ok(())
    })?;

    for trackless in held_read(|| trackless_activities(db))? {
        skipped.push(SkippedActivity::new(
            &trackless.id,
            SkipReason::NoTrack,
            "no stored track",
        ));
    }

    // Close the feature array and carry the omissions as a foreign member,
    // so the file states what it is missing and why.
    let skipped_json =
        serde_json::to_string(&skipped.iter().map(|s| s.as_json()).collect::<Vec<_>>())
            .unwrap_or_else(|_| "[]".to_string());
    writer
        .write_all(b"\n],\"skipped\":")
        .map_err(|e| format!("Write failed: {}", e))?;
    writer
        .write_all(skipped_json.as_bytes())
        .map_err(|e| format!("Write failed: {}", e))?;
    writer
        .write_all(b"}")
        .map_err(|e| format!("Write failed: {}", e))?;
    writer.flush().map_err(|e| format!("Flush failed: {}", e))?;
    total_bytes += skipped_json.len() as u64;

    log_unreadable(&skipped);
    log::info!(
        "[BulkExport] GeoJSON exported {} activities ({} skipped), {} bytes",
        exported,
        skipped.len(),
        total_bytes
    );

    Ok(BulkExportResult::tally(exported, &skipped, total_bytes))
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
mod bulk_export_tests {
    use super::*;
    use std::io::Read;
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

    fn archive_entry(zip_path: &std::path::Path, name: &str) -> String {
        let file = std::fs::File::open(zip_path).expect("open zip");
        let mut archive = zip::ZipArchive::new(file).expect("read zip");
        let mut body = String::new();
        archive
            .by_name(name)
            .unwrap_or_else(|_| panic!("no {name} in the archive"))
            .read_to_string(&mut body)
            .expect("read entry");
        body
    }

    fn gpx_entries(zip_path: &std::path::Path) -> Vec<String> {
        let file = std::fs::File::open(zip_path).expect("open zip");
        let archive = zip::ZipArchive::new(file).expect("read zip");
        let mut names: Vec<String> = archive
            .file_names()
            .map(|n| n.expect("entry name").into_owned())
            .filter(|n| n.ends_with(".gpx"))
            .collect();
        names.sort();
        names
    }

    fn assert_both_exported(names: [&str; 2]) {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "leg-out",
            names[0],
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        ride(
            &mut engine,
            "leg-back",
            names[1],
            SEVEN_AM + 36_000,
            &[2000.0, 1400.0, 900.0],
        );

        let dest = dir.path().join("export.zip");
        let result = engine
            .bulk_export_gpx(dest.to_str().unwrap())
            .expect("gpx export");

        assert_eq!(result.exported, 2);
        assert_eq!(result.failed, 0);
        let entries = gpx_entries(&dest);
        assert_eq!(entries.len(), 2, "{entries:?}");
        assert_ne!(
            entries[0].to_uppercase(),
            entries[1].to_uppercase(),
            "a case-insensitive filesystem extracts {entries:?} to one file"
        );
        let meta: serde_json::Value =
            serde_json::from_str(&archive_entry(&dest, "activities.json")).unwrap();
        assert_eq!(meta.as_array().unwrap().len(), 2);
        let skipped: serde_json::Value =
            serde_json::from_str(&archive_entry(&dest, "skipped.json")).unwrap();
        assert_eq!(skipped, serde_json::json!([]));
    }

    #[test]
    fn two_rides_with_one_name_on_one_day_are_both_in_the_archive() {
        assert_both_exported(["Morning Ride", "Morning Ride"]);
    }

    #[test]
    fn names_the_sanitiser_folds_together_are_both_in_the_archive() {
        assert_both_exported(["Ride #1", "Ride @1"]);
    }

    #[test]
    fn names_that_differ_only_in_case_are_two_files_once_extracted() {
        assert_both_exported(["Morning Ride", "Morning ride"]);
    }

    /// Lowercasing alone keeps a word-final sigma apart from a medial one,
    /// while a case-insensitive filesystem folds both to one capital.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn names_that_differ_only_in_greek_sigma_are_two_files_once_extracted() {
        assert_both_exported(["ΟΔΟΣ", "Οδος"]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn names_that_differ_past_sixty_characters_are_both_in_the_archive() {
        let stem = "A".repeat(60);
        assert_both_exported([&format!("{stem} out"), &format!("{stem} back")]);
    }

    #[test]
    fn every_exported_time_is_the_stored_wall_clock_with_no_zone() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "sydney",
            "Harbour loop",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        metrics(&engine, "trainer", "Trainer", SEVEN_AM);

        let zip = dir.path().join("export.zip");
        engine.bulk_export_gpx(zip.to_str().unwrap()).expect("gpx");
        let gpx = archive_entry(&zip, &gpx_entries(&zip)[0]);
        assert!(
            gpx.contains("<time>2026-09-22T07:00:00</time>"),
            "the GPX metadata time: {gpx}"
        );
        let meta: serde_json::Value =
            serde_json::from_str(&archive_entry(&zip, "activities.json")).unwrap();
        for row in meta.as_array().unwrap() {
            assert_eq!(row["date"], "2026-09-22T07:00:00", "{row}");
        }

        let geojson = dir.path().join("export.geojson");
        engine
            .bulk_export_geojson(geojson.to_str().unwrap())
            .expect("geojson");
        let doc: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&geojson).unwrap()).unwrap();
        assert_eq!(
            doc["features"][0]["properties"]["date"],
            "2026-09-22T07:00:00"
        );
    }

    /// Two trainer rides, three rides wholly inside the home radius and one
    /// unreadable track. The counts differ so a writer that swaps two reasons
    /// fails, and neither writer may call a trimmed ride GPS-less.
    fn mixed_library(dir: &TempDir) -> PersistentEngine {
        let mut engine = engine(dir);
        ride(
            &mut engine,
            "outdoor",
            "Outdoor",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        for id in ["doorstep-1", "doorstep-2", "doorstep-3"] {
            ride(
                &mut engine,
                id,
                "Doorstep",
                SEVEN_AM,
                &[5.0, 30.0, 60.0, 20.0],
            );
        }
        ride(
            &mut engine,
            "garbled",
            "Garbled",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        engine
            .db
            .execute(
                "UPDATE gps_tracks SET track_data = ?1 WHERE activity_id = 'garbled'",
                rusqlite::params![vec![0x7fu8, 1, 2, 3, 4, 5, 6, 7]],
            )
            .expect("garble");
        metrics(&engine, "trainer", "Trainer", SEVEN_AM);
        metrics(&engine, "trainer-2", "Trainer", SEVEN_AM);
        set_home(&engine, 100.0);
        engine
    }

    /// A stored track whose every point is non-finite has nothing to draw. The
    /// GPX writer used to write an empty segment and count it exported, while
    /// the GeoJSON writer counted it failed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn both_writers_fail_a_track_with_no_finite_point() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "outdoor",
            "Outdoor",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        ride(
            &mut engine,
            "nowhere",
            "Nowhere",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        let nan = GpsPoint {
            latitude: f64::NAN,
            longitude: f64::NAN,
            elevation: None,
        };
        let blob = super::super::codec::serialize_points(&[nan, nan]).expect("blob");
        engine
            .db
            .execute(
                "UPDATE gps_tracks SET track_data = ?1 WHERE activity_id = 'nowhere'",
                rusqlite::params![blob],
            )
            .expect("store non-finite track");

        let zip = dir.path().join("export.zip");
        let gpx = engine.bulk_export_gpx(zip.to_str().unwrap()).expect("gpx");
        let geojson = dir.path().join("export.geojson");
        let json = engine
            .bulk_export_geojson(geojson.to_str().unwrap())
            .expect("geojson");

        assert_eq!((gpx.exported, gpx.failed), (1, 1), "gpx");
        assert_eq!((json.exported, json.failed), (1, 1), "geojson");
        assert_eq!(gpx_entries(&zip).len(), 1);
    }

    /// The total counts every stored track, so the count has to move for a
    /// track the writer skips as well, or a run with skips ends short of it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn progress_reaches_its_total_when_tracks_are_skipped() {
        let dir = TempDir::new().unwrap();
        let engine = mixed_library(&dir);
        let stored: u32 = engine
            .db
            .query_row("SELECT COUNT(*) FROM gps_tracks", [], |row| row.get(0))
            .expect("count tracks");

        let gpx_progress = BulkExportProgress::default();
        let gpx = export_gpx(
            &engine.db,
            PrivacyTrim::from_settings(&engine).expect("trim"),
            dir.path().join("export.zip").to_str().unwrap(),
            &gpx_progress,
        )
        .expect("gpx");
        let json_progress = BulkExportProgress::default();
        let json = export_geojson(
            &engine.db,
            PrivacyTrim::from_settings(&engine).expect("trim"),
            dir.path().join("export.geojson").to_str().unwrap(),
            &json_progress,
        )
        .expect("geojson");

        assert_eq!(stored, 5);
        assert_eq!(gpx_progress.read(), (stored, stored), "gpx");
        assert_eq!(json_progress.read(), (stored, stored), "geojson");
        assert_eq!((gpx.exported, gpx.trimmed, gpx.failed), (1, 3, 1), "gpx");
        assert_eq!(
            (json.exported, json.trimmed, json.failed),
            (1, 3, 1),
            "geojson"
        );
    }

    /// One ride exported both ways, with a non-finite first fix ahead of the
    /// door points, so the two writers must make the same trim.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_exports_the_same_track_singly_and_in_bulk() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "door-ride",
            "Morning ride",
            SEVEN_AM,
            &[0.0, 30.0, 60.0, 900.0, 1400.0, 2000.0, 60.0, 30.0],
        );
        let stored = engine.get_gps_track("door-ride").expect("stored track");
        let mut with_gap = vec![GpsPoint {
            latitude: f64::NAN,
            longitude: f64::NAN,
            elevation: None,
        }];
        with_gap.extend(stored.iter().cloned());
        let blob = super::super::codec::serialize_points(&with_gap).expect("blob");
        engine
            .db
            .execute(
                "UPDATE gps_tracks SET track_data = ?1 WHERE activity_id = 'door-ride'",
                rusqlite::params![blob],
            )
            .expect("store track");
        set_home(&engine, 100.0);

        let single = single_gpx_file_from(
            &engine.db,
            "Morning ride",
            Some("Ride"),
            Some("2026-09-22T07:00:00"),
            &with_gap,
        )
        .expect("single file")
        .expect("a track");
        let dest = dir.path().join("export.zip");
        engine
            .bulk_export_gpx(dest.to_str().unwrap())
            .expect("bulk");
        let entries = gpx_entries(&dest);
        assert_eq!(entries.len(), 1, "{entries:?}");
        let bulk = archive_entry(&dest, &entries[0]);

        let lines = |gpx: &str, tag: &str| -> Vec<String> {
            gpx.lines()
                .filter(|l| l.trim_start().starts_with(tag))
                .map(|l| l.trim().to_string())
                .collect()
        };
        for tag in ["<trkpt", "<type>", "<time>", "<ele>"] {
            assert_eq!(lines(&single.content, tag), lines(&bulk, tag), "{tag}");
        }
        assert_eq!(lines(&single.content, "<trkpt").len(), 3);
        assert_eq!(single.filename, "Morning_ride.gpx");
        assert_eq!(entries[0], "2026-09-22_Morning_ride.gpx");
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

    /// Scenario: a ride starts and ends at the door with a 100 m radius set.
    /// Expected behaviour: the file holds no point inside the radius, one
    /// elevation per point, and the bytes the bulk export writes for it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_activity_file_is_trimmed_and_carries_elevation() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        climbing_ride(&mut engine, "door-ride");
        set_home(&engine, 100.0);

        let ActivityGpx::Ready(file) =
            activity_gpx_file_from(&engine.db, "door-ride").expect("read")
        else {
            panic!("expected a file");
        };

        let points = file.content.matches("<trkpt").count();
        assert_eq!(points, 3, "{}", file.content);
        assert_eq!(file.content.matches("<ele>").count(), points);
        assert!(file.content.contains("<time>2026-09-22T07:00:00</time>"));
        assert_eq!(file.filename, "Morning_ride.gpx");

        let dest = dir.path().join("export.zip");
        engine
            .bulk_export_gpx(dest.to_str().unwrap())
            .expect("bulk");
        let entries = gpx_entries(&dest);
        let bulk = archive_entry(&dest, &entries[0]);
        let body = |gpx: &str| -> String {
            gpx.lines()
                .filter(|l| !l.contains("<desc>Exported"))
                .collect::<Vec<_>>()
                .join("\n")
        };
        assert_eq!(body(&file.content), body(&bulk));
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

    /// A track synced before its summary has no metrics row, so its date,
    /// distance and moving time are unknown. Zero is a measurement, so an
    /// unknown is written as null.
    #[test]
    fn an_unknown_distance_time_or_date_is_null_rather_than_zero() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        engine
            .add_activity(
                "bare".into(),
                [900.0, 1400.0, 2000.0].iter().map(|m| north(*m)).collect(),
                "Ride".into(),
            )
            .expect("add ride");

        let zip = dir.path().join("export.zip");
        engine.bulk_export_gpx(zip.to_str().unwrap()).expect("gpx");
        let meta: serde_json::Value =
            serde_json::from_str(&archive_entry(&zip, "activities.json")).unwrap();
        let row = &meta[0];
        for key in ["date", "distance", "movingTime"] {
            assert!(row[key].is_null(), "{key} in {row}");
        }

        let geojson = dir.path().join("export.geojson");
        engine
            .bulk_export_geojson(geojson.to_str().unwrap())
            .expect("geojson");
        let doc: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&geojson).unwrap()).unwrap();
        let properties = &doc["features"][0]["properties"];
        for key in ["date", "distance", "movingTime"] {
            assert!(properties[key].is_null(), "{key} in {properties}");
        }
    }

    /// A known distance and time still read as numbers next to the unknown.
    #[test]
    fn a_known_distance_and_time_are_written_as_numbers() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "known",
            "Known",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        metrics(&engine, "trainer", "Trainer", SEVEN_AM);

        let zip = dir.path().join("export.zip");
        engine.bulk_export_gpx(zip.to_str().unwrap()).expect("gpx");
        let meta: serde_json::Value =
            serde_json::from_str(&archive_entry(&zip, "activities.json")).unwrap();
        for row in meta.as_array().unwrap() {
            assert_eq!(row["distance"], 1000.0, "{row}");
            assert_eq!(row["movingTime"], 600, "{row}");
        }
    }

    /// One ride the privacy radius shortens at both ends and one it never
    /// reaches. Only the shortened one may say it was trimmed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_the_privacy_radius_shortened_is_marked_in_every_format() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "from-door",
            "From the door",
            SEVEN_AM,
            &[10.0, 40.0, 900.0, 1400.0, 2000.0, 60.0],
        );
        ride(
            &mut engine,
            "away",
            "Away",
            SEVEN_AM + 36_000,
            &[900.0, 1400.0, 2000.0],
        );
        set_home(&engine, 200.0);

        let zip = dir.path().join("export.zip");
        engine.bulk_export_gpx(zip.to_str().unwrap()).expect("gpx");
        let meta: serde_json::Value =
            serde_json::from_str(&archive_entry(&zip, "activities.json")).unwrap();
        let trimmed = |id: &str| {
            meta.as_array()
                .unwrap()
                .iter()
                .find(|row| row["id"] == id)
                .map(|row| row["trimmed"].clone())
                .unwrap()
        };
        assert_eq!(trimmed("from-door"), true);
        assert_eq!(trimmed("away"), false);

        let shortened = archive_entry(&zip, "2026-09-22_From_the_door.gpx");
        assert!(shortened.contains("<desc>"), "{shortened}");
        assert!(shortened.contains("200 m"), "{shortened}");
        let whole = archive_entry(&zip, "2026-09-22_Away.gpx");
        assert!(!whole.contains("privacy"), "{whole}");

        let geojson = dir.path().join("export.geojson");
        engine
            .bulk_export_geojson(geojson.to_str().unwrap())
            .expect("geojson");
        let doc: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&geojson).unwrap()).unwrap();
        for feature in doc["features"].as_array().unwrap() {
            let id = feature["properties"]["id"].as_str().unwrap();
            assert_eq!(feature["properties"]["trimmed"], id == "from-door", "{id}");
        }
    }

    /// A non-finite fix is dropped before the trim, so dropping it alone
    /// does not count as the radius shortening the ride.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_dropped_non_finite_fix_is_not_a_trim() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "gap",
            "Gap",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        let mut with_gap = vec![GpsPoint {
            latitude: f64::NAN,
            longitude: f64::NAN,
            elevation: None,
        }];
        with_gap.extend(engine.get_gps_track("gap").expect("track"));
        let blob = super::super::codec::serialize_points(&with_gap).expect("blob");
        engine
            .db
            .execute(
                "UPDATE gps_tracks SET track_data = ?1 WHERE activity_id = 'gap'",
                rusqlite::params![blob],
            )
            .expect("store track");
        set_home(&engine, 200.0);

        let zip = dir.path().join("export.zip");
        engine.bulk_export_gpx(zip.to_str().unwrap()).expect("gpx");
        let meta: serde_json::Value =
            serde_json::from_str(&archive_entry(&zip, "activities.json")).unwrap();
        assert_eq!(meta[0]["trimmed"], false);
    }

    fn assert_provenance(stamp: &serde_json::Value, radius: serde_json::Value) {
        assert_eq!(stamp["app"], "Veloq");
        assert_eq!(stamp["appVersion"], env!("CARGO_PKG_VERSION"));
        assert_eq!(stamp["source"], "intervals.icu");
        assert_eq!(
            stamp["units"],
            serde_json::json!({ "distance": "m", "movingTime": "s" })
        );
        assert_eq!(stamp["privacyRadiusM"], radius);
        let at = stamp["exportedAt"].as_str().expect("an export time");
        assert!(
            chrono::DateTime::parse_from_rfc3339(at).is_ok() && at.ends_with('Z'),
            "{at}"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn both_formats_say_what_wrote_them_when_and_in_which_units() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "ride",
            "Ride",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );
        set_home(&engine, 150.0);

        let zip = dir.path().join("export.zip");
        engine.bulk_export_gpx(zip.to_str().unwrap()).expect("gpx");
        let stamp: serde_json::Value =
            serde_json::from_str(&archive_entry(&zip, "export.json")).unwrap();
        assert_provenance(&stamp, serde_json::json!(150.0));
        let gpx = archive_entry(&zip, &gpx_entries(&zip)[0]);
        let creator = format!("creator=\"Veloq {}\"", env!("CARGO_PKG_VERSION"));
        assert!(gpx.contains(&creator), "{gpx}");
        assert!(
            gpx.contains(&format!(
                "<desc>Exported {}</desc>",
                stamp["exportedAt"].as_str().unwrap()
            )),
            "{gpx}"
        );

        let geojson = dir.path().join("export.geojson");
        engine
            .bulk_export_geojson(geojson.to_str().unwrap())
            .expect("geojson");
        let doc: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&geojson).unwrap()).unwrap();
        assert_provenance(&doc["export"], serde_json::json!(150.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_export_with_no_privacy_radius_says_so() {
        let dir = TempDir::new().unwrap();
        let mut engine = engine(&dir);
        ride(
            &mut engine,
            "ride",
            "Ride",
            SEVEN_AM,
            &[900.0, 1400.0, 2000.0],
        );

        let zip = dir.path().join("export.zip");
        engine.bulk_export_gpx(zip.to_str().unwrap()).expect("gpx");
        let stamp: serde_json::Value =
            serde_json::from_str(&archive_entry(&zip, "export.json")).unwrap();
        assert_provenance(&stamp, serde_json::Value::Null);
    }

    /// Scenario: the athlete stops an export before the writer takes its
    /// next track.
    /// Expected behaviour: both writers answer cancelled, visit nothing more
    /// and leave no file at the destination.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cancelled_export_answers_cancelled_and_leaves_no_file() {
        type Writer = fn(
            &rusqlite::Connection,
            Option<PrivacyTrim>,
            &str,
            &BulkExportProgress,
        ) -> Result<BulkExportResult, String>;
        let dir = TempDir::new().unwrap();
        let engine = mixed_library(&dir);
        let writers: [(&str, Writer); 2] = [
            ("export.zip", export_gpx),
            ("export.geojson", export_geojson),
        ];
        for (name, write) in writers {
            let dest = dir.path().join(name);
            let progress = BulkExportProgress::default();
            progress.cancel();

            let outcome = write(&engine.db, None, dest.to_str().unwrap(), &progress);

            assert_eq!(outcome.err().as_deref(), Some(JOB_CANCELLED), "{name}");
            assert_eq!(progress.read().0, 0, "{name} took a track after the stop");
            assert!(!dest.exists(), "{name} left a partial file");
        }
    }

    /// An export nobody stopped is untouched by the latch it carries.
    #[test]
    fn an_export_nobody_cancelled_writes_its_file() {
        let dir = TempDir::new().unwrap();
        let engine = mixed_library(&dir);
        let dest = dir.path().join("export.zip");
        let progress = BulkExportProgress::default();

        let result = export_gpx(
            &engine.db,
            PrivacyTrim::from_settings(&engine).expect("trim"),
            dest.to_str().unwrap(),
            &progress,
        )
        .expect("gpx");

        assert_eq!(result.exported, 1);
        assert!(dest.exists());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_gpx_result_names_each_skip_reason_apart() {
        let dir = TempDir::new().unwrap();
        let engine = mixed_library(&dir);
        let dest = dir.path().join("export.zip");
        let result = engine.bulk_export_gpx(dest.to_str().unwrap()).expect("gpx");

        assert_eq!(result.exported, 1);
        assert_eq!(result.no_track, 2);
        assert_eq!(result.trimmed, 3);
        assert_eq!(result.failed, 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_geojson_result_counts_the_same_skips_as_the_gpx_one() {
        let dir = TempDir::new().unwrap();
        let engine = mixed_library(&dir);
        let dest = dir.path().join("export.geojson");
        let result = engine
            .bulk_export_geojson(dest.to_str().unwrap())
            .expect("geojson");

        assert_eq!(result.exported, 1);
        assert_eq!(result.no_track, 2);
        assert_eq!(result.trimmed, 3);
        assert_eq!(result.failed, 1);
        let doc: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&dest).unwrap()).unwrap();
        let ids: Vec<&str> = doc["skipped"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["id"].as_str().unwrap())
            .collect();
        assert!(
            ids.contains(&"trainer"),
            "the ledger names the trainer ride: {ids:?}"
        );
    }
}
