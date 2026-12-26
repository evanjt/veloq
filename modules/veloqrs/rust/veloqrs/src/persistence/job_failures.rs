//! What failed in a job, read by reason.
//!
//! The engine keeps a job's failures in several stores with no common shape:
//! the attempt store holds a refusal token and the error text per job key, a
//! track refused for good sits on its census row, and an activity the server
//! holds no file for sits in `original_absent`. A Garmin ride given up sits in
//! the pull's skipped setting and a file an import could not read on its run's
//! entries; neither has an activity row, so a page names them by Garmin id and
//! by file path. Work that only opening an activity does (its chart, detail
//! and intervals) is listed under no job. A job names the stores it owns
//! in [`stores_of`], an exhaustive match, so a job added without an answer
//! does not compile. [`reason_of`] maps what a store holds to one closed
//! [`FfiJobFailureReason`], so free text never crosses to the app.
//!
//! An error shown is one still standing. The attempt store forgets a key when
//! its work lands, so a failure that later succeeds is in no group.

use std::collections::BTreeSet;

use rusqlite::{Connection, Result as SqlResult, params};

use super::job_runs::BackgroundJob;

/// Why work failed, in terms the athlete can act on or understand.
///
/// The declared order breaks a tie between two reasons of one count.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiJobFailureReason {
    /// The device had no network, or the request timed out.
    Offline,
    /// intervals.icu answered with an error or asked the engine to slow down.
    ServerRefused,
    /// intervals.icu rejected the credentials.
    SignInExpired,
    /// The server no longer has the activity, or holds no file for it.
    NotFound,
    /// The activity has no recorded track.
    NoTrack,
    /// The activity's track is too short to store.
    TooShort,
    /// A file or response could not be read.
    UnreadableFile,
    /// The device has no space left.
    StorageFull,
    /// A cause no other reason names.
    Other,
}

impl FfiJobFailureReason {
    pub(crate) const ALL: [Self; 9] = [
        Self::Offline,
        Self::ServerRefused,
        Self::SignInExpired,
        Self::NotFound,
        Self::NoTrack,
        Self::TooShort,
        Self::UnreadableFile,
        Self::StorageFull,
        Self::Other,
    ];

    /// The stored token, the name the app reads the reason by.
    pub fn token(self) -> &'static str {
        match self {
            Self::Offline => "offline",
            Self::ServerRefused => "serverRefused",
            Self::SignInExpired => "signInExpired",
            Self::NotFound => "notFound",
            Self::NoTrack => "noTrack",
            Self::TooShort => "tooShort",
            Self::UnreadableFile => "unreadableFile",
            Self::StorageFull => "storageFull",
            Self::Other => "other",
        }
    }

    /// The reason a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|reason| reason.token() == token)
    }
}

/// One reason and how many activities it affects.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiJobFailureCount {
    pub reason: FfiJobFailureReason,
    /// Unit: count.
    pub activities: u32,
}

/// What a failed row is about, which decides what a press on it opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiFailedKind {
    /// An activity the library holds, which a press opens.
    Activity,
    /// A file of a collection import that did not become a ride. Its
    /// `activity_id` is the file's path, and no activity opens.
    File,
    /// A Garmin ride that was given up and never stored. Its `activity_id` is
    /// Garmin's id, and no activity opens.
    GarminRide,
}

/// An activity a job failed on, or a file or Garmin ride that has no activity.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFailedActivity {
    /// The activity's id, or for a file or a Garmin ride the key it is named by.
    pub activity_id: String,
    /// What the row is about. Only an `Activity` row names an activity.
    pub kind: FfiFailedKind,
    /// Empty when no body is stored.
    pub name: String,
    /// The local start, empty when none is stored.
    pub start_date_local: String,
    /// Empty when none is stored.
    pub sport: String,
}

/// The last row of a page: the next page starts after it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFailureCursor {
    pub start_date_local: String,
    pub activity_id: String,
}

/// Rows in one page of failed activities.
pub const FAILURE_PAGE: u32 = 50;

/// A place a job's failures are kept.
enum Store {
    /// Attempt-store rows whose key starts with one of these kinds.
    Attempts(&'static [&'static str]),
    /// Tracks refused for good, kept on the census row.
    CensusRefusals,
    /// Activities the restore from kept files could not store and no row yet
    /// stands behind.
    KeptFiles,
    /// Activities the server holds no original file for.
    OriginalAbsent,
    /// Garmin rides whose original failed on every pass the pull allows.
    GarminGivenUp,
    /// Files of a collection import that did not become a ride.
    ImportedFiles,
    /// Series asks the server refused or that failed, and the reason each kept.
    SeriesAsks,
    /// Tracks whose elevation was refused or never reachable.
    ElevationStates,
    /// Parts of a ride a repair had nothing left to restore.
    LostParts,
    /// Uploads parked after their last automatic try.
    ParkedUploads,
}

/// What a failure is about. Only an activity has a row to read a name from.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Subject {
    Activity(String),
    /// A collection entry, by its path.
    File(String),
    /// A Garmin ride that has no row, by Garmin's id.
    Ride(String),
}

/// The stores each job owns. A job with none has no failures to list.
fn stores_of(job: BackgroundJob) -> &'static [Store] {
    match job {
        BackgroundJob::Sync => &[],
        BackgroundJob::TrackDownload => &[Store::Attempts(&["gps_track"]), Store::CensusRefusals],
        BackgroundJob::StreamBackfill => &[Store::SeriesAsks],
        BackgroundJob::ElevationBackfill => &[Store::ElevationStates],
        BackgroundJob::PartRepair => &[Store::LostParts],
        BackgroundJob::RecordingUpload => &[Store::ParkedUploads],
        BackgroundJob::OriginalFiles => &[Store::OriginalAbsent],
        BackgroundJob::KeptFileRestore => &[Store::KeptFiles],
        BackgroundJob::GarminPull => &[Store::GarminGivenUp],
        BackgroundJob::CollectionImport => &[Store::ImportedFiles],
        BackgroundJob::Detection
        | BackgroundJob::Cutover
        | BackgroundJob::PassRecount
        | BackgroundJob::LibraryCheck
        | BackgroundJob::TemperatureBackfill
        | BackgroundJob::PartRederive
        | BackgroundJob::Backup
        | BackgroundJob::ActivityRefetch
        | BackgroundJob::HeatmapTiles
        | BackgroundJob::NewGround
        | BackgroundJob::OfflineMap
        | BackgroundJob::RouteGrouping
        | BackgroundJob::GpxExport
        | BackgroundJob::ActivityFigures
        | BackgroundJob::LibraryCopy => &[],
    }
}

/// The reason an attempt-store row reads as. `refusal` is the start verdict's
/// name and `error` the text the failing call returned.
pub(crate) fn reason_of(refusal: Option<&str>, error: Option<&str>) -> FfiJobFailureReason {
    use FfiJobFailureReason as R;
    let text = error.unwrap_or_default().to_ascii_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|needle| text.contains(needle));
    if has(&["unauthorized", "(401)"]) {
        R::SignInExpired
    } else if has(&["storage is full", "no space"]) {
        R::StorageFull
    } else if has(&["http 404", "not found"]) {
        R::NotFound
    } else if has(&["rate limited", "http 4", "http 5"]) {
        R::ServerRefused
    } else if has(&["file error", "decode error"]) {
        R::UnreadableFile
    } else if has(&["transport error", "timed out"]) || refusal == Some("Offline") {
        R::Offline
    } else {
        R::Other
    }
}

/// The reason an import file's refusal reads as.
fn import_reason_of(refusal: Option<&super::import_runs::Refusal>) -> FfiJobFailureReason {
    use super::import_runs::FfiImportReason as Import;
    match refusal.map(|refusal| refusal.reason) {
        Some(
            Import::NotActivity
            | Import::Route
            | Import::ChangedSinceScan
            | Import::LeftOut
            | Import::Unreadable
            | Import::DidNotDecode
            | Import::Encrypted
            | Import::TooLarge
            | Import::UnsupportedFormat,
        ) => FfiJobFailureReason::UnreadableFile,
        Some(Import::NotStored) => reason_of(None, refusal.and_then(|r| r.detail.as_deref())),
        None => FfiJobFailureReason::Other,
    }
}

/// The epoch milliseconds a run started and finished at, both ends included.
#[derive(Debug, Clone, Copy)]
pub(crate) struct RunWindow {
    pub(crate) from_ms: i64,
    pub(crate) to_ms: i64,
}

/// Every (subject, reason) a job's stores hold, each pair once. With a
/// `window`, only what was written inside it: a store that keeps no time for
/// its rows (a census refusal, a Garmin activity given up) cannot be placed in a
/// run and is left out.
fn standing(
    conn: &Connection,
    job: BackgroundJob,
    window: Option<RunWindow>,
) -> SqlResult<BTreeSet<(Subject, FfiJobFailureReason)>> {
    let (from_ms, to_ms) = window.map_or((None, None), |w| (Some(w.from_ms), Some(w.to_ms)));
    let mut found = BTreeSet::new();
    for store in stores_of(job) {
        match store {
            Store::Attempts(kinds) => {
                let mut stmt = conn.prepare(
                    "SELECT key, last_refusal, last_error FROM job_attempts
                     WHERE attempts > 0
                       AND (?1 IS NULL OR last_attempt_at BETWEEN ?1 AND ?2)",
                )?;
                let rows = stmt.query_map(params![from_ms, to_ms], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                    ))
                })?;
                for row in rows {
                    let (key, refusal, error) = row?;
                    let mut parts = key.split(':');
                    let (Some(kind), Some(activity)) = (parts.next(), parts.next()) else {
                        continue;
                    };
                    if kinds.contains(&kind) {
                        found.insert((
                            Subject::Activity(activity.to_string()),
                            reason_of(refusal.as_deref(), error.as_deref()),
                        ));
                    }
                }
            }
            Store::CensusRefusals | Store::GarminGivenUp | Store::ElevationStates
                if window.is_some() => {}
            Store::CensusRefusals => {
                let mut stmt = conn.prepare(&format!(
                    "SELECT c.intervals_id, c.track_refusal FROM activity_census c WHERE {}",
                    super::activity::CENSUS_TRACK_REFUSED
                ))?;
                let rows = stmt.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })?;
                for row in rows {
                    let (id, kind) = row?;
                    let reason = match kind.as_str() {
                        "too_short" => FfiJobFailureReason::TooShort,
                        _ => FfiJobFailureReason::NoTrack,
                    };
                    found.insert((Subject::Activity(id), reason));
                }
            }
            Store::SeriesAsks => {
                // An activity whose series landed has no failure standing.
                let mut stmt = conn.prepare(
                    "SELECT b.activity_id, b.withheld, b.failure FROM activity_stream_backfill b
                     WHERE (b.withheld = 1 OR b.failure IS NOT NULL)
                       AND NOT EXISTS (SELECT 1 FROM activity_streams s
                                       WHERE s.activity_id = b.activity_id)
                       AND (?1 IS NULL OR b.updated_at * 1000 BETWEEN ?1 AND ?2)",
                )?;
                let rows = stmt.query_map(params![from_ms, to_ms], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, bool>(1)?,
                        row.get::<_, Option<String>>(2)?,
                    ))
                })?;
                for row in rows {
                    let (id, withheld, token) = row?;
                    // A refusal is the server's, whatever an earlier ask kept.
                    let reason = if withheld {
                        FfiJobFailureReason::ServerRefused
                    } else {
                        token
                            .as_deref()
                            .and_then(FfiJobFailureReason::from_token)
                            .unwrap_or(FfiJobFailureReason::Other)
                    };
                    found.insert((Subject::Activity(id), reason));
                }
            }
            Store::ElevationStates => {
                let mut stmt = conn.prepare(
                    "SELECT activity_id, elevation_state FROM gps_tracks
                     WHERE elevation_state IN (?1, ?2)",
                )?;
                let rows = stmt.query_map(
                    params![
                        i64::from(super::ELEVATION_STATE_UNREACHABLE),
                        i64::from(super::ELEVATION_STATE_WITHHELD)
                    ],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
                )?;
                for row in rows {
                    let (id, state) = row?;
                    // Never answered is the device's; refused is the server's.
                    let reason = if state == i64::from(super::ELEVATION_STATE_WITHHELD) {
                        FfiJobFailureReason::ServerRefused
                    } else {
                        FfiJobFailureReason::Offline
                    };
                    found.insert((Subject::Activity(id), reason));
                }
            }
            Store::LostParts => {
                let mut stmt = conn.prepare(
                    "SELECT DISTINCT activity_id FROM stored_part_repairs
                     WHERE lost_at IS NOT NULL
                       AND (?1 IS NULL OR lost_at * 1000 BETWEEN ?1 AND ?2)",
                )?;
                for id in stmt.query_map(params![from_ms, to_ms], |row| row.get::<_, String>(0))? {
                    found.insert((Subject::Activity(id?), FfiJobFailureReason::UnreadableFile));
                }
            }
            Store::ParkedUploads => {
                let mut stmt = conn.prepare(
                    "SELECT activity_id, last_error FROM ride_uploads
                     WHERE state = 'failed'
                       AND (?1 IS NULL OR last_attempt_at BETWEEN ?1 AND ?2)",
                )?;
                let rows = stmt.query_map(params![from_ms, to_ms], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
                })?;
                for row in rows {
                    let (id, error) = row?;
                    found.insert((Subject::Activity(id), reason_of(None, error.as_deref())));
                }
            }
            Store::KeptFiles => {
                let mut stmt = conn.prepare(
                    "SELECT substr(a.key, length(?3) + 2), a.last_refusal, a.last_error
                     FROM job_attempts a
                     WHERE a.attempts > 0 AND substr(a.key, 1, length(?3) + 1) = ?3 || ':'
                       AND NOT EXISTS (SELECT 1 FROM activity_bodies b
                                       WHERE b.activity_id = substr(a.key, length(?3) + 2))
                       AND (?1 IS NULL OR a.last_attempt_at BETWEEN ?1 AND ?2)",
                )?;
                let rows = stmt.query_map(
                    params![from_ms, to_ms, crate::net::import::rebuild::ATTEMPT_KIND],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, Option<String>>(1)?,
                            row.get::<_, Option<String>>(2)?,
                        ))
                    },
                )?;
                for row in rows {
                    let (id, refusal, error) = row?;
                    found.insert((
                        Subject::Activity(id),
                        reason_of(refusal.as_deref(), error.as_deref()),
                    ));
                }
            }
            Store::OriginalAbsent => {
                let mut stmt = conn.prepare(
                    "SELECT activity_id FROM original_absent
                     WHERE ?1 IS NULL OR checked_at BETWEEN ?1 AND ?2",
                )?;
                for id in stmt.query_map(params![from_ms, to_ms], |row| row.get::<_, String>(0))? {
                    found.insert((Subject::Activity(id?), FfiJobFailureReason::NotFound));
                }
            }
            Store::GarminGivenUp => {
                let text = super::settings::setting_from(conn, crate::net::garmin::pull::SKIPPED)?
                    .unwrap_or_default();
                for (id, passes) in crate::net::garmin::pull::parse_skipped(&text) {
                    if passes >= crate::net::garmin::pull::SKIPS_TO_GIVE_UP {
                        // The pull keeps a count and no cause, so no reason is known.
                        found.insert((Subject::Ride(id.to_string()), FfiJobFailureReason::Other));
                    }
                }
            }
            Store::ImportedFiles => {
                let mut stmt = conn.prepare(
                    "SELECT e.path, e.reason_kind, e.reason FROM import_entries e
                     WHERE e.outcome = 'unreadable'
                       AND NOT EXISTS (
                           SELECT 1 FROM import_entries later
                           WHERE later.path = e.path AND later.run_id > e.run_id
                             AND later.outcome IN ('stored', 'ambiguous', 'linked', 'held'))
                       AND (?1 IS NULL OR EXISTS (
                           SELECT 1 FROM import_runs r
                           WHERE r.id = e.run_id
                             AND r.started_at * 1000 <= ?2
                             AND COALESCE(r.ended_at, r.started_at) * 1000 >= ?1))",
                )?;
                let rows = stmt.query_map(params![from_ms, to_ms], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        super::import_runs::Refusal::from_columns(row.get(1)?, row.get(2)?),
                    ))
                })?;
                for row in rows {
                    let (path, refusal) = row?;
                    found.insert((Subject::File(path), import_reason_of(refusal.as_ref())));
                }
            }
        }
    }
    Ok(found)
}

/// A job's standing failures, each reason with the activities it affects,
/// largest first. At most one row per reason.
pub fn job_failures(conn: &Connection, job: BackgroundJob) -> SqlResult<Vec<FfiJobFailureCount>> {
    counts_of(standing(conn, job, None)?)
}

/// The failures still standing that one run wrote, inside its window, each
/// reason with the activities it affects, largest first.
pub(crate) fn job_failures_in(
    conn: &Connection,
    job: BackgroundJob,
    window: RunWindow,
) -> SqlResult<Vec<FfiJobFailureCount>> {
    counts_of(standing(conn, job, Some(window))?)
}

fn counts_of(
    standing: BTreeSet<(Subject, FfiJobFailureReason)>,
) -> SqlResult<Vec<FfiJobFailureCount>> {
    let mut by_reason = std::collections::BTreeMap::<FfiJobFailureReason, u32>::new();
    for (_, reason) in standing {
        *by_reason.entry(reason).or_default() += 1;
    }
    let mut counts: Vec<FfiJobFailureCount> = by_reason
        .into_iter()
        .map(|(reason, activities)| FfiJobFailureCount { reason, activities })
        .collect();
    counts.sort_by_key(|count| std::cmp::Reverse(count.activities));
    Ok(counts)
}

/// How many activities a job has a standing failure for, each once.
pub fn failed_activities(conn: &Connection, job: BackgroundJob) -> SqlResult<u32> {
    let subjects: BTreeSet<Subject> = standing(conn, job, None)?
        .into_iter()
        .map(|(subject, _)| subject)
        .collect();
    Ok(u32::try_from(subjects.len()).unwrap_or(u32::MAX))
}

/// A page of failures that have no activity row: the file's name for an
/// import file and Garmin's id for a ride. The key is kept in `activity_id`
/// and the start is empty, so the page orders by key, largest first, and the
/// cursor carries the last key.
fn page_of_subjects(
    mut subjects: Vec<Subject>,
    after: Option<&FfiFailureCursor>,
    limit: u32,
) -> Vec<FfiFailedActivity> {
    let key_of = |subject: &Subject| match subject {
        Subject::File(key) | Subject::Ride(key) | Subject::Activity(key) => key.clone(),
    };
    subjects.sort_by_key(|subject| std::cmp::Reverse(key_of(subject)));
    subjects
        .iter()
        .filter(|subject| after.is_none_or(|cursor| key_of(subject) < cursor.activity_id))
        .take(limit.min(FAILURE_PAGE) as usize)
        .map(|subject| FfiFailedActivity {
            activity_id: key_of(subject),
            kind: match subject {
                Subject::Activity(_) => FfiFailedKind::Activity,
                Subject::File(_) => FfiFailedKind::File,
                Subject::Ride(_) => FfiFailedKind::GarminRide,
            },
            name: match subject {
                Subject::File(path) => path.rsplit(['/', '\\']).next().unwrap_or(path).to_string(),
                Subject::Ride(_) | Subject::Activity(_) => String::new(),
            },
            start_date_local: String::new(),
            sport: String::new(),
        })
        .collect()
}

/// The activities under one reason, newest start first with the id breaking a
/// tie, one page after `after`. `limit` is capped at [`FAILURE_PAGE`].
pub fn job_failure_activities(
    conn: &Connection,
    job: BackgroundJob,
    reason: FfiJobFailureReason,
    after: Option<&FfiFailureCursor>,
    limit: u32,
) -> SqlResult<Vec<FfiFailedActivity>> {
    let mut ids: Vec<String> = Vec::new();
    let mut others: Vec<Subject> = Vec::new();
    for (subject, found) in standing(conn, job, None)? {
        if found != reason {
            continue;
        }
        match subject {
            Subject::Activity(id) => ids.push(id),
            other => others.push(other),
        }
    }
    if !others.is_empty() {
        return Ok(page_of_subjects(others, after, limit));
    }
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let ids = serde_json::to_string(&ids).unwrap_or_else(|_| "[]".to_string());
    let (after_start, after_id) = after.map_or((None, None), |cursor| {
        (
            Some(cursor.start_date_local.as_str()),
            Some(cursor.activity_id.as_str()),
        )
    });
    let mut stmt = conn.prepare(
        "SELECT id, name, start, sport FROM (
             SELECT t.value AS id,
                    COALESCE((SELECT json_extract(b.raw, '$.name') FROM activity_bodies b
                              WHERE b.activity_id = t.value AND json_valid(b.raw)),
                             (SELECT r.name FROM recordings r
                              WHERE r.engine_activity_id = t.value OR r.id = t.value LIMIT 1),
                             '') AS name,
                    COALESCE((SELECT json_extract(b.raw, '$.start_date_local') FROM activity_bodies b
                              WHERE b.activity_id = t.value AND json_valid(b.raw)),
                             (SELECT c.start_date_local FROM activity_census c
                              WHERE c.intervals_id = t.value LIMIT 1), '') AS start,
                    COALESCE((SELECT json_extract(b.raw, '$.type') FROM activity_bodies b
                              WHERE b.activity_id = t.value AND json_valid(b.raw)), '') AS sport
             FROM json_each(?1) t
         )
         WHERE ?2 IS NULL OR start < ?2 OR (start = ?2 AND id < ?3)
         ORDER BY start DESC, id DESC
         LIMIT ?4",
    )?;
    stmt.query_map(
        params![ids, after_start, after_id, limit.min(FAILURE_PAGE)],
        |row| {
            Ok(FfiFailedActivity {
                activity_id: row.get(0)?,
                kind: FfiFailedKind::Activity,
                name: row.get(1)?,
                start_date_local: row.get(2)?,
                sport: row.get(3)?,
            })
        },
    )?
    .collect()
}

#[cfg(test)]
#[path = "tests/job_failures.rs"]
mod tests;
