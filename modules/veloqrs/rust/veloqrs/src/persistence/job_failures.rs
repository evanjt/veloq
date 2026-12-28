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

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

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
    /// An imported FIT that is not an activity: a course, a workout, a monitoring file.
    NotActivity,
    /// An imported GPX or TCX with no timed recording.
    Route,
    /// An imported file whose bytes changed after the scan read them.
    ChangedSinceScan,
    /// An imported file left out after reading it ended the app twice.
    LeftOut,
    /// An imported file that was read and did not decode.
    DidNotDecode,
    /// An imported file in an archive under a password.
    Encrypted,
    /// An imported file, or its archive, past what the import reads.
    TooLarge,
    /// An imported file the archive stores in a way the import does not read.
    UnsupportedFormat,
    /// The device has no space left.
    StorageFull,
    /// The athlete withdrew a permission the source reads through, and
    /// granting it again is the fix.
    PermissionWithdrawn,
    /// A cause no other reason names.
    Other,
}

impl FfiJobFailureReason {
    pub(crate) const ALL: [Self; 18] = [
        Self::Offline,
        Self::ServerRefused,
        Self::SignInExpired,
        Self::NotFound,
        Self::NoTrack,
        Self::TooShort,
        Self::UnreadableFile,
        Self::NotActivity,
        Self::Route,
        Self::ChangedSinceScan,
        Self::LeftOut,
        Self::DidNotDecode,
        Self::Encrypted,
        Self::TooLarge,
        Self::UnsupportedFormat,
        Self::StorageFull,
        Self::PermissionWithdrawn,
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
            Self::NotActivity => "notActivity",
            Self::Route => "route",
            Self::ChangedSinceScan => "changedSinceScan",
            Self::LeftOut => "leftOut",
            Self::DidNotDecode => "didNotDecode",
            Self::Encrypted => "encrypted",
            Self::TooLarge => "tooLarge",
            Self::UnsupportedFormat => "unsupportedFormat",
            Self::StorageFull => "storageFull",
            Self::PermissionWithdrawn => "permissionWithdrawn",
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
        | BackgroundJob::HealthRead
        | BackgroundJob::ActivityRefetch
        | BackgroundJob::HeatmapTiles
        | BackgroundJob::NewGround
        | BackgroundJob::OfflineMap
        | BackgroundJob::RouteGrouping
        | BackgroundJob::GpxExport
        | BackgroundJob::ActivityFigures
        | BackgroundJob::LibraryCopy
        | BackgroundJob::GarminSwap
        | BackgroundJob::PlanExchange => &[],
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

/// Keep why Garmin ride `garmin_id` was passed over, its name and its start.
pub(crate) fn note_garmin_skip(
    conn: &Connection,
    garmin_id: i64,
    reason: FfiJobFailureReason,
    name: &str,
    started_at: &str,
    noted_at: i64,
) -> SqlResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO garmin_skip_causes (garmin_id, cause, name, started_at, noted_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![garmin_id, reason.token(), name, started_at, noted_at],
    )?;
    Ok(())
}

/// Drop the cause kept for a ride that has since stored or is held.
pub(crate) fn forget_garmin_skip(conn: &Connection, garmin_id: i64) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM garmin_skip_causes WHERE garmin_id = ?1",
        [garmin_id],
    )?;
    Ok(())
}

/// The reason an import file's refusal reads as.
fn import_reason_of(refusal: Option<&super::import_runs::Refusal>) -> FfiJobFailureReason {
    use super::import_runs::FfiImportReason as Import;
    match refusal.map(|refusal| refusal.reason) {
        Some(Import::NotActivity) => FfiJobFailureReason::NotActivity,
        Some(Import::Route) => FfiJobFailureReason::Route,
        Some(Import::ChangedSinceScan) => FfiJobFailureReason::ChangedSinceScan,
        Some(Import::LeftOut) => FfiJobFailureReason::LeftOut,
        Some(Import::DidNotDecode) => FfiJobFailureReason::DidNotDecode,
        Some(Import::Encrypted) => FfiJobFailureReason::Encrypted,
        Some(Import::TooLarge) => FfiJobFailureReason::TooLarge,
        Some(Import::UnsupportedFormat) => FfiJobFailureReason::UnsupportedFormat,
        Some(Import::Unreadable) => FfiJobFailureReason::UnreadableFile,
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

/// What a store's rows name, which decides what a press on one opens.
#[derive(Clone, Copy, PartialEq, Eq)]
enum SubjectKind {
    Activity,
    File,
}

/// One store read as a statement of `(id, t1, t2)` rows, `t1` and `t2` being
/// the columns its reason is read from. Both `?1` and `?2` are bound: the run
/// window, or null for no window.
struct Source {
    kind: SubjectKind,
    sql: String,
    reason: fn(Option<&str>, Option<&str>) -> FfiJobFailureReason,
}

fn lost_part_reason(_: Option<&str>, _: Option<&str>) -> FfiJobFailureReason {
    FfiJobFailureReason::UnreadableFile
}

fn not_found_reason(_: Option<&str>, _: Option<&str>) -> FfiJobFailureReason {
    FfiJobFailureReason::NotFound
}

fn census_reason(kind: Option<&str>, _: Option<&str>) -> FfiJobFailureReason {
    match kind {
        Some("too_short") => FfiJobFailureReason::TooShort,
        _ => FfiJobFailureReason::NoTrack,
    }
}

fn series_reason(withheld: Option<&str>, token: Option<&str>) -> FfiJobFailureReason {
    // A refusal is the server's, whatever an earlier ask kept.
    if withheld == Some("1") {
        FfiJobFailureReason::ServerRefused
    } else {
        token
            .and_then(FfiJobFailureReason::from_token)
            .unwrap_or(FfiJobFailureReason::Other)
    }
}

fn elevation_reason(state: Option<&str>, _: Option<&str>) -> FfiJobFailureReason {
    // Never answered is the device's; refused is the server's.
    if state.and_then(|s| s.parse::<i64>().ok()) == Some(i64::from(super::ELEVATION_STATE_WITHHELD))
    {
        FfiJobFailureReason::ServerRefused
    } else {
        FfiJobFailureReason::Offline
    }
}

fn parked_reason(_: Option<&str>, error: Option<&str>) -> FfiJobFailureReason {
    reason_of(None, error)
}

fn import_file_reason(kind: Option<&str>, detail: Option<&str>) -> FfiJobFailureReason {
    let refusal = super::import_runs::Refusal::from_columns(
        kind.map(str::to_string),
        detail.map(str::to_string),
    );
    import_reason_of(refusal.as_ref())
}

/// Keys of one kind as a primary-key range, which seeks where a `substr` scans.
fn kind_keys(kind: &str, column: &str) -> String {
    format!("({column} >= '{kind}:' AND {column} < '{kind};')")
}

/// The statements that read a job's stores, none of which a window reaches
/// when its store keeps no time for its rows (a census refusal, an elevation
/// state): those are left out, as a run cannot be placed in them.
fn sources_of(job: BackgroundJob, windowed: bool) -> Vec<Source> {
    let mut sources = Vec::new();
    for store in stores_of(job) {
        let source = match store {
            Store::Attempts(kinds) => {
                let keys = kinds
                    .iter()
                    .map(|kind| kind_keys(kind, "key"))
                    .collect::<Vec<_>>()
                    .join(" OR ");
                // A key is `kind:activity` and may carry more after it.
                Source {
                    kind: SubjectKind::Activity,
                    sql: format!(
                        "SELECT CASE WHEN instr(rest, ':') > 0
                                     THEN substr(rest, 1, instr(rest, ':') - 1) ELSE rest END AS id,
                                last_refusal AS t1, last_error AS t2
                         FROM (SELECT substr(key, instr(key, ':') + 1) AS rest,
                                      last_refusal, last_error
                               FROM job_attempts
                               WHERE attempts > 0 AND ({keys})
                                 AND (?1 IS NULL OR last_attempt_at BETWEEN ?1 AND ?2))"
                    ),
                    reason: reason_of,
                }
            }
            Store::CensusRefusals | Store::ElevationStates | Store::GarminGivenUp if windowed => {
                continue;
            }
            Store::CensusRefusals => Source {
                kind: SubjectKind::Activity,
                sql: format!(
                    "SELECT c.intervals_id AS id, c.track_refusal AS t1, NULL AS t2
                     FROM activity_census c
                     WHERE {} AND ?1 IS NULL AND ?2 IS NULL",
                    super::activity::CENSUS_TRACK_REFUSED
                ),
                reason: census_reason,
            },
            Store::SeriesAsks => Source {
                // An activity whose series landed has no failure standing.
                kind: SubjectKind::Activity,
                sql: "SELECT b.activity_id AS id, CAST(b.withheld AS TEXT) AS t1,
                             CASE WHEN b.withheld = 1 THEN NULL ELSE b.failure END AS t2
                      FROM activity_stream_backfill b
                      WHERE (b.withheld = 1 OR b.failure IS NOT NULL)
                        AND NOT EXISTS (SELECT 1 FROM activity_streams s
                                        WHERE s.activity_id = b.activity_id)
                        AND (?1 IS NULL OR b.updated_at * 1000 BETWEEN ?1 AND ?2)"
                    .to_string(),
                reason: series_reason,
            },
            Store::ElevationStates => Source {
                kind: SubjectKind::Activity,
                sql: format!(
                    "SELECT activity_id AS id, CAST(elevation_state AS TEXT) AS t1, NULL AS t2
                     FROM gps_tracks
                     WHERE elevation_state IN ({}, {}) AND ?1 IS NULL AND ?2 IS NULL",
                    super::ELEVATION_STATE_UNREACHABLE,
                    super::ELEVATION_STATE_WITHHELD
                ),
                reason: elevation_reason,
            },
            Store::LostParts => Source {
                kind: SubjectKind::Activity,
                sql: "SELECT DISTINCT activity_id AS id, NULL AS t1, NULL AS t2
                      FROM stored_part_repairs
                      WHERE lost_at IS NOT NULL
                        AND (?1 IS NULL OR lost_at * 1000 BETWEEN ?1 AND ?2)"
                    .to_string(),
                reason: lost_part_reason,
            },
            Store::ParkedUploads => Source {
                kind: SubjectKind::Activity,
                sql: "SELECT activity_id AS id, NULL AS t1, last_error AS t2
                      FROM ride_uploads
                      WHERE state = 'failed'
                        AND (?1 IS NULL OR last_attempt_at BETWEEN ?1 AND ?2)"
                    .to_string(),
                reason: parked_reason,
            },
            Store::KeptFiles => Source {
                // A key is `rebuild:activity`; one stored since stands no more.
                kind: SubjectKind::Activity,
                sql: format!(
                    "SELECT substr(a.key, {len} + 2) AS id,
                            a.last_refusal AS t1, a.last_error AS t2
                     FROM job_attempts a
                     WHERE a.attempts > 0 AND {keys}
                       AND NOT EXISTS (SELECT 1 FROM activity_bodies b
                                       WHERE b.activity_id = substr(a.key, {len} + 2))
                       AND (?1 IS NULL OR a.last_attempt_at BETWEEN ?1 AND ?2)",
                    keys = kind_keys(crate::net::import::rebuild::ATTEMPT_KIND, "a.key"),
                    len = crate::net::import::rebuild::ATTEMPT_KIND.len(),
                ),
                reason: reason_of,
            },
            Store::OriginalAbsent => Source {
                kind: SubjectKind::Activity,
                sql: "SELECT activity_id AS id, NULL AS t1, NULL AS t2
                      FROM original_absent
                      WHERE ?1 IS NULL OR checked_at BETWEEN ?1 AND ?2"
                    .to_string(),
                reason: not_found_reason,
            },
            // Read from a setting, with no statement to count by.
            Store::GarminGivenUp => continue,
            Store::ImportedFiles => Source {
                kind: SubjectKind::File,
                sql: "SELECT e.path AS id, e.reason_kind AS t1, e.reason AS t2
                      FROM import_entries e
                      WHERE e.outcome = 'unreadable'
                        AND NOT EXISTS (
                            SELECT 1 FROM import_entries later
                            WHERE later.path = e.path AND later.run_id > e.run_id
                              AND later.outcome IN ('stored', 'ambiguous', 'linked', 'held'))
                        AND (?1 IS NULL OR EXISTS (
                            SELECT 1 FROM import_runs r
                            WHERE r.id = e.run_id
                              AND r.started_at * 1000 <= ?2
                              AND COALESCE(r.ended_at, r.started_at) * 1000 >= ?1))"
                    .to_string(),
                reason: import_file_reason,
            },
        };
        sources.push(source);
    }
    if super::job_skips::leaves_alone(job) {
        // What the athlete left alone under the job is no failure of it.
        for source in &mut sources {
            source.sql = format!(
                "SELECT id, t1, t2 FROM ({}) WHERE NOT EXISTS (
                     SELECT 1 FROM job_skips js WHERE js.job = '{}' AND js.subject = id)",
                source.sql,
                job.token()
            );
        }
    }
    sources
}

/// A Garmin ride the pull gave up on, with the cause, name and start kept
/// when it was last passed over.
struct GivenUpRide {
    id: String,
    reason: FfiJobFailureReason,
    name: String,
    started_at: String,
}

/// Whether a failure of `job` stands for the subject `subject`, one the
/// athlete left alone standing no more.
pub(crate) fn stands(conn: &Connection, job: BackgroundJob, subject: &str) -> SqlResult<bool> {
    if garmin_given_up(conn, job, false)?
        .iter()
        .any(|ride| ride.id == subject)
    {
        return Ok(true);
    }
    let sources = sources_of(job, false);
    if sources.is_empty() {
        return Ok(false);
    }
    let union = sources
        .iter()
        .map(|source| format!("SELECT id FROM ({})", source.sql))
        .collect::<Vec<_>>()
        .join(" UNION ");
    conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM ({union}) WHERE id = ?3)"),
        params![None::<i64>, None::<i64>, subject],
        |row| row.get(0),
    )
}

/// The Garmin rides a pull gave up on, from its setting, which holds the
/// pull's own short list and no row per activity, each with the cause kept
/// beside it. A ride given up before the causes were kept has none.
fn garmin_given_up(
    conn: &Connection,
    job: BackgroundJob,
    windowed: bool,
) -> SqlResult<Vec<GivenUpRide>> {
    let mut rides = garmin_given_up_all(conn, job, windowed)?;
    if !rides.is_empty() && super::job_skips::leaves_alone(job) {
        // A ride the athlete left alone is no failure of the pull.
        let left: std::collections::HashSet<String> = super::job_skips::left_alone(conn, job)?
            .into_iter()
            .collect();
        rides.retain(|ride| !left.contains(&ride.id));
    }
    Ok(rides)
}

/// Every ride the pull gave up on, the ones left alone included.
fn garmin_given_up_all(
    conn: &Connection,
    job: BackgroundJob,
    windowed: bool,
) -> SqlResult<Vec<GivenUpRide>> {
    if windowed
        || !stores_of(job)
            .iter()
            .any(|s| matches!(s, Store::GarminGivenUp))
    {
        return Ok(Vec::new());
    }
    let text =
        super::settings::setting_from(conn, crate::net::garmin::pull::SKIPPED)?.unwrap_or_default();
    let given_up: Vec<i64> = crate::net::garmin::pull::parse_skipped(&text)
        .into_iter()
        .filter(|(_, passes)| *passes >= crate::net::garmin::pull::SKIPS_TO_GIVE_UP)
        .map(|(id, _)| id)
        .collect();
    if given_up.is_empty() {
        return Ok(Vec::new());
    }
    let mut stmt = conn
        .prepare("SELECT cause, name, started_at FROM garmin_skip_causes WHERE garmin_id = ?1")?;
    given_up
        .into_iter()
        .map(|id| {
            let kept = stmt
                .query_row([id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })
                .optional()?;
            let (reason, name, started_at) = match kept {
                Some((cause, name, started_at)) => (
                    FfiJobFailureReason::from_token(&cause).unwrap_or(FfiJobFailureReason::Other),
                    name,
                    started_at,
                ),
                None => (FfiJobFailureReason::Other, String::new(), String::new()),
            };
            Ok(GivenUpRide {
                id: id.to_string(),
                reason,
                name,
                started_at,
            })
        })
        .collect()
}

#[cfg(test)]
thread_local! {
    /// Rows the failure statements returned to Rust.
    static ROWS_READ: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
pub(crate) fn rows_read() -> usize {
    ROWS_READ.with(std::cell::Cell::get)
}

fn note_rows(_n: usize) {
    #[cfg(test)]
    ROWS_READ.with(|rows| rows.set(rows.get() + _n));
}

fn window_params(window: Option<RunWindow>) -> (Option<i64>, Option<i64>) {
    window.map_or((None, None), |w| (Some(w.from_ms), Some(w.to_ms)))
}

type Pair = (Option<String>, Option<String>);

/// The distinct reason tokens a source holds and how many subjects each
/// names, one row a pair and never one a subject.
fn token_groups(
    conn: &Connection,
    source: &Source,
    window: Option<RunWindow>,
) -> SqlResult<Vec<(Pair, u32)>> {
    let (from_ms, to_ms) = window_params(window);
    let mut stmt = conn.prepare(&format!(
        "SELECT t1, t2, COUNT(DISTINCT id) FROM ({}) GROUP BY t1, t2",
        source.sql
    ))?;
    let groups = stmt
        .query_map(params![from_ms, to_ms], |row| {
            Ok(((row.get(0)?, row.get(1)?), row.get::<_, u32>(2)?))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    note_rows(groups.len());
    Ok(groups)
}

/// The token pairs of `groups` that read as `reason`, as the JSON the
/// statements match a row's tokens against.
fn pairs_json(source: &Source, groups: &[(Pair, u32)], reason: FfiJobFailureReason) -> String {
    let pairs: Vec<&Pair> = groups
        .iter()
        .map(|(pair, _)| pair)
        .filter(|(t1, t2)| (source.reason)(t1.as_deref(), t2.as_deref()) == reason)
        .collect();
    serde_json::to_string(&pairs).unwrap_or_else(|_| "[]".to_string())
}

/// The match of a row's tokens against the pairs in parameter `n`, null-safe.
fn in_pairs(n: usize) -> String {
    format!(
        "EXISTS (SELECT 1 FROM json_each(?{n}) j
                 WHERE json_extract(j.value, '$[0]') IS t1
                   AND json_extract(j.value, '$[1]') IS t2)"
    )
}

/// Subjects a job has a standing failure for, by reason. A subject one store
/// names under two token pairs that read as one reason is counted once, and
/// the stores a job owns never share a reason, so a sum over them is exact.
fn reason_counts(
    conn: &Connection,
    job: BackgroundJob,
    window: Option<RunWindow>,
) -> SqlResult<std::collections::BTreeMap<FfiJobFailureReason, u32>> {
    let (from_ms, to_ms) = window_params(window);
    let mut by_reason = std::collections::BTreeMap::<FfiJobFailureReason, u32>::new();
    for source in sources_of(job, window.is_some()) {
        let groups = token_groups(conn, &source, window)?;
        let mut shares = std::collections::BTreeMap::<FfiJobFailureReason, Vec<u32>>::new();
        for ((t1, t2), n) in &groups {
            shares
                .entry((source.reason)(t1.as_deref(), t2.as_deref()))
                .or_default()
                .push(*n);
        }
        for (reason, shared) in shares {
            let n = if let [only] = shared[..] {
                only
            } else {
                // Two pairs of one reason may name one subject.
                let pairs = pairs_json(&source, &groups, reason);
                let n: u32 = conn.query_row(
                    &format!(
                        "SELECT COUNT(DISTINCT id) FROM ({}) WHERE {}",
                        source.sql,
                        in_pairs(3)
                    ),
                    params![from_ms, to_ms, pairs],
                    |row| row.get(0),
                )?;
                note_rows(1);
                n
            };
            *by_reason.entry(reason).or_default() += n;
        }
    }
    for ride in garmin_given_up(conn, job, window.is_some())? {
        let n = by_reason.entry(ride.reason).or_default();
        *n = n.saturating_add(1);
    }
    Ok(by_reason)
}

/// A job's standing failures, each reason with the activities it affects,
/// largest first. At most one row per reason.
pub fn job_failures(conn: &Connection, job: BackgroundJob) -> SqlResult<Vec<FfiJobFailureCount>> {
    counts_of(reason_counts(conn, job, None)?)
}

/// The failures still standing that one run wrote, inside its window, each
/// reason with the activities it affects, largest first.
pub(crate) fn job_failures_in(
    conn: &Connection,
    job: BackgroundJob,
    window: RunWindow,
) -> SqlResult<Vec<FfiJobFailureCount>> {
    counts_of(reason_counts(conn, job, Some(window))?)
}

fn counts_of(
    by_reason: std::collections::BTreeMap<FfiJobFailureReason, u32>,
) -> SqlResult<Vec<FfiJobFailureCount>> {
    let mut counts: Vec<FfiJobFailureCount> = by_reason
        .into_iter()
        .map(|(reason, activities)| FfiJobFailureCount { reason, activities })
        .collect();
    counts.sort_by_key(|count| std::cmp::Reverse(count.activities));
    Ok(counts)
}

/// How many activities a job has a standing failure for, each once. One
/// statement over the union of its stores, since an activity two stores name
/// is one.
pub fn failed_activities(conn: &Connection, job: BackgroundJob) -> SqlResult<u32> {
    let sources = sources_of(job, false);
    let mut total = garmin_given_up(conn, job, false)?.len() as u64;
    if !sources.is_empty() {
        let union = sources
            .iter()
            .map(|source| format!("SELECT id FROM ({})", source.sql))
            .collect::<Vec<_>>()
            .join(" UNION ");
        let n: i64 = conn.query_row(
            &format!("SELECT COUNT(*) FROM ({union})"),
            params![None::<i64>, None::<i64>],
            |row| row.get(0),
        )?;
        note_rows(1);
        total += u64::try_from(n).unwrap_or(0);
    }
    Ok(u32::try_from(total).unwrap_or(u32::MAX))
}

/// A page of Garmin rides given up, which have no activity row: Garmin's id
/// is kept in `activity_id`, with the name and start kept beside its cause,
/// empty for a ride given up before causes were kept. A start may be unknown,
/// so the page orders by id, largest first, and the cursor carries the last id.
fn page_of_rides(
    mut rides: Vec<GivenUpRide>,
    after: Option<&FfiFailureCursor>,
    limit: u32,
) -> Vec<FfiFailedActivity> {
    rides.sort_by(|a, b| b.id.cmp(&a.id));
    rides
        .into_iter()
        .filter(|ride| after.is_none_or(|cursor| ride.id < cursor.activity_id))
        .take(limit.min(FAILURE_PAGE) as usize)
        .map(|ride| FfiFailedActivity {
            activity_id: ride.id,
            kind: FfiFailedKind::GarminRide,
            name: ride.name,
            start_date_local: ride.started_at,
            sport: String::new(),
        })
        .collect()
}

/// The activities under one reason, newest start first with the id breaking a
/// tie, one page after `after`. `limit` is capped at [`FAILURE_PAGE`]. The
/// order reads the census start, so a page reads a body for its own rows only.
pub fn job_failure_activities(
    conn: &Connection,
    job: BackgroundJob,
    reason: FfiJobFailureReason,
    after: Option<&FfiFailureCursor>,
    limit: u32,
) -> SqlResult<Vec<FfiFailedActivity>> {
    let rides = garmin_given_up(conn, job, false)?;
    if !rides.is_empty() {
        let rides = rides
            .into_iter()
            .filter(|ride| ride.reason == reason)
            .collect();
        return Ok(page_of_rides(rides, after, limit));
    }
    let limit = limit.min(FAILURE_PAGE);
    let (after_start, after_id) = after.map_or((None, None), |cursor| {
        (
            Some(cursor.start_date_local.as_str()),
            Some(cursor.activity_id.as_str()),
        )
    });
    let mut matching = Vec::new();
    let mut pair_sets: Vec<String> = Vec::new();
    let mut kind = SubjectKind::Activity;
    for source in sources_of(job, false) {
        let groups = token_groups(conn, &source, None)?;
        let pairs = pairs_json(&source, &groups, reason);
        if pairs == "[]" {
            continue;
        }
        kind = source.kind;
        // The pair sets follow `?1` to `?5`, one parameter a store.
        matching.push(format!(
            "SELECT id FROM ({}) WHERE {}",
            source.sql,
            in_pairs(6 + pair_sets.len())
        ));
        pair_sets.push(pairs);
    }
    if matching.is_empty() {
        return Ok(Vec::new());
    }
    let start_of = match kind {
        SubjectKind::Activity => {
            "COALESCE((SELECT c.start_date_local FROM activity_census c
                       WHERE c.intervals_id = ids.id LIMIT 1), '')"
        }
        SubjectKind::File => "''",
    };
    let sql = format!(
        "WITH ids AS ({}),
              keyed AS (SELECT ids.id AS id, {start_of} AS start FROM ids)
         SELECT id, start FROM keyed
         WHERE ?3 IS NULL OR start < ?3 OR (start = ?3 AND id < ?4)
         ORDER BY start DESC, id DESC
         LIMIT ?5",
        matching.join(" UNION ")
    );
    let mut values: Vec<rusqlite::types::Value> = vec![
        rusqlite::types::Value::Null,
        rusqlite::types::Value::Null,
        after_start.map_or(rusqlite::types::Value::Null, |s| s.to_string().into()),
        after_id.map_or(rusqlite::types::Value::Null, |s| s.to_string().into()),
        i64::from(limit).into(),
    ];
    values.extend(pair_sets.into_iter().map(rusqlite::types::Value::from));
    let mut stmt = conn.prepare(&sql)?;
    let page = stmt
        .query_map(rusqlite::params_from_iter(values), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    note_rows(page.len());
    page.into_iter()
        .map(|(id, start)| match kind {
            SubjectKind::File => Ok(file_row(id)),
            SubjectKind::Activity => activity_row(conn, id, start),
        })
        .collect()
}

/// The activities the athlete left alone under `job`, newest start first with
/// the id breaking a tie, one page after `after`, each to be asked for again.
/// `limit` is capped at [`FAILURE_PAGE`].
pub fn left_alone_activities(
    conn: &Connection,
    job: BackgroundJob,
    after: Option<&FfiFailureCursor>,
    limit: u32,
) -> SqlResult<Vec<FfiFailedActivity>> {
    let (after_start, after_id) = after.map_or((None, None), |cursor| {
        (
            Some(cursor.start_date_local.as_str()),
            Some(cursor.activity_id.as_str()),
        )
    });
    // A file or a Garmin ride has no activity: it is named as the error list
    // names it, and ordered by the start kept beside its cause.
    let start_of = match job {
        BackgroundJob::CollectionImport => "''",
        BackgroundJob::GarminPull => {
            "COALESCE((SELECT g.started_at FROM garmin_skip_causes g
                       WHERE CAST(g.garmin_id AS TEXT) = js.subject), '')"
        }
        _ => {
            "COALESCE((SELECT c.start_date_local FROM activity_census c
                       WHERE c.intervals_id = js.subject LIMIT 1), '')"
        }
    };
    let mut stmt = conn.prepare(&format!(
        "WITH keyed AS (
             SELECT js.subject AS id, {start_of} AS start
             FROM job_skips js WHERE js.job = ?1)
         SELECT id, start FROM keyed
         WHERE ?2 IS NULL OR start < ?2 OR (start = ?2 AND id < ?3)
         ORDER BY start DESC, id DESC
         LIMIT ?4"
    ))?;
    let page = stmt
        .query_map(
            params![job.token(), after_start, after_id, limit.min(FAILURE_PAGE)],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )?
        .collect::<SqlResult<Vec<_>>>()?;
    note_rows(page.len());
    page.into_iter()
        .map(|(id, start)| match job {
            BackgroundJob::CollectionImport => Ok(file_row(id)),
            BackgroundJob::GarminPull => garmin_row(conn, id, start),
            _ => activity_row(conn, id, start),
        })
        .collect()
}

/// The row of an import file, named by the last part of its path.
fn file_row(id: String) -> FfiFailedActivity {
    FfiFailedActivity {
        name: id.rsplit(['/', '\\']).next().unwrap_or(&id).to_string(),
        activity_id: id,
        kind: FfiFailedKind::File,
        start_date_local: String::new(),
        sport: String::new(),
    }
}

/// The row of a Garmin ride, with the name its cause kept.
fn garmin_row(conn: &Connection, id: String, start: String) -> SqlResult<FfiFailedActivity> {
    let name = conn
        .query_row(
            "SELECT name FROM garmin_skip_causes WHERE CAST(garmin_id AS TEXT) = ?1",
            [&id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .unwrap_or_default();
    Ok(FfiFailedActivity {
        activity_id: id,
        kind: FfiFailedKind::GarminRide,
        name,
        start_date_local: start,
        sport: String::new(),
    })
}

/// One activity row of a page, with the name and sport its stored body holds.
fn activity_row(conn: &Connection, id: String, start: String) -> SqlResult<FfiFailedActivity> {
    // A body is read for the rows of this page only; an activity with none, as
    // a recording not yet stored, takes the recording's name.
    let (name, sport) = conn.query_row(
        "SELECT COALESCE(
                    (SELECT json_extract(b.raw, '$.name') FROM activity_bodies b
                     WHERE b.activity_id = ?1 AND json_valid(b.raw)),
                    (SELECT r.name FROM recordings r
                     WHERE r.engine_activity_id = ?1 OR r.id = ?1 LIMIT 1),
                    ''),
                COALESCE((SELECT json_extract(b.raw, '$.type') FROM activity_bodies b
                          WHERE b.activity_id = ?1 AND json_valid(b.raw)), '')",
        [&id],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    )?;
    Ok(FfiFailedActivity {
        activity_id: id,
        kind: FfiFailedKind::Activity,
        name,
        start_date_local: start,
        sport,
    })
}

#[cfg(test)]
#[path = "tests/job_failures.rs"]
mod tests;
