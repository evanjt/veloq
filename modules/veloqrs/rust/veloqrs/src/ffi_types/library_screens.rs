//! The backup, record and cache screens, and the library counts.

use super::*;

/// Where an exported activity track is cut.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiExportTrimAround {
    /// The track goes out whole.
    Nothing,
    /// Around the stored home.
    Home,
    /// Around where each track itself starts and stops.
    Ends,
}

/// The trim an activity's export applies, answered by the engine so no screen
/// re-derives it from the stored rows.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExportTrim {
    pub around: FfiExportTrimAround,
    /// Metres cut from each end, zero when nothing is cut.
    /// Unit: metre.
    pub radius_m: f64,
    /// Whether the athlete answered, against the default cut while none was given.
    pub chosen: bool,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBackupScreenData {
    /// The cut an activity's exported track takes, as the engine applies it.
    pub export_trim: FfiExportTrim,
    pub home_lat: Option<String>,
    pub home_lng: Option<String>,
    pub radius_m: Option<String>,
    pub suggestion: Option<crate::persistence::SuggestedHome>,
    /// History rows the latest restore left in its backup file because no
    /// section here covers their ground.
    /// Unit: count.
    pub not_restored: u32,
    /// Route names the latest restore gave up on because the grouping here
    /// merged their routes into one that already took a restored name.
    /// Unit: count.
    pub names_not_restored: u32,
    /// The running record backup's id, for `cancel_run`, or nothing running.
    /// Read from the job, not the database: a backup is single-flight.
    /// Unit: identifier.
    pub record_backup_run: Option<f64>,
    /// When the last backup ran, in milliseconds since the epoch, or nothing
    /// before the first.
    /// Unit: epoch_millisecond.
    pub last_backup_at: Option<f64>,
    /// Each destination that has taken a backup, by id, in id order.
    pub destinations: Vec<FfiBackupDestination>,
    /// Whether the library has been sealed under a backup key.
    pub sealed: bool,
    /// Whether the last record backup was sealed under a backup key, from the
    /// mark its stamp wrote. Packs are not needed, so it is true with no pack
    /// sealed, when activity data is off.
    pub record_sealed: bool,
    /// What a backup carries, metadata first: the athlete's choice, or the
    /// platform's default while none was made.
    pub scopes: Vec<crate::persistence::tables::FfiBackupScope>,
    /// Rides the library holds a body for.
    /// Unit: count.
    pub rides_total: u32,
    /// Rides in the months the destination holds sealed.
    /// Unit: count.
    pub rides_backed_up: u32,
    /// Months with a ride that the destination does not hold sealed.
    /// Unit: count.
    pub months_pending: u32,
    /// Months with a ride, the total `months_pending` is counted against.
    /// Unit: count.
    pub months_total: u32,
    /// Whether a destination still holds months sealed under a key the library
    /// no longer seals them under: the key changed and the months owed are
    /// being sealed again and sent.
    pub resealing: bool,
    /// When every destination a run reached last took the wellness object, in
    /// milliseconds since the epoch, or nothing while none holds one.
    /// Unit: epoch_millisecond.
    pub wellness_written_at: Option<f64>,
    /// Whether the wellness object would hold a row: a source's days, file days
    /// or a profile value from a file. The wellness switch is listed while it
    /// does, whichever source is connected.
    pub wellness_held: bool,
    /// Rides no connected intervals.icu or Garmin source holds: imported from
    /// a file, recorded here and never uploaded, or held by a source since
    /// disconnected. A backup that carries no ride does not give them back.
    /// Unit: count.
    pub rides_no_source_returns: u32,
    /// Wellness days no source could give back, by source, while the backup
    /// does not hold wellness: the scope is off, or no wellness object has
    /// been written yet. Empty otherwise.
    pub wellness_unprotected: Vec<FfiWellnessUnprotected>,
    /// The catch-up of downloads the library still owes, or nothing while it
    /// owes none.
    pub catch_up: Option<FfiCatchUp>,
}

/// What the library still has to download to hold every activity in full: the
/// original file and the sample series.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCatchUp {
    /// Activities the library holds that intervals.icu can serve.
    /// Unit: count.
    pub total: u32,
    /// Activities still owing a download.
    /// Unit: count.
    pub owed: u32,
    /// The share of `total` that owes nothing, rounded down.
    /// Unit: percent.
    pub lossless_percent: u32,
    /// What the owed downloads cost.
    /// Unit: byte.
    pub bytes: f64,
    /// Requests the backfill draws in a budget day, or nothing while a personal
    /// key's lifted cap leaves no daily figure.
    /// Unit: count.
    pub per_day: Option<u32>,
    /// Whole budget days the owed downloads take at that pace, or nothing when
    /// what is left of today covers them or no daily figure holds.
    /// Unit: day.
    pub days_left: Option<u32>,
    /// Whether the athlete can ask for the install's own daily share, which is
    /// larger than the pace now.
    pub can_go_faster: bool,
}

/// The wellness days of one source that it could not give back after a lost
/// library.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWellnessUnprotected {
    /// The source: `garmin`, `health_connect`, `apple_health` or `files`.
    pub source: String,
    /// Unit: count.
    pub days: u32,
    /// The oldest of those days, as `YYYY-MM-DD`.
    pub oldest_date: String,
}

/// When one backup destination last took a backup, and how much of the library
/// it holds.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBackupDestination {
    /// The destination: `device`, `webdav`, `folder`, `googleDrive` or `icloud`.
    pub id: String,
    /// Unit: epoch_millisecond.
    pub last_at: f64,
    /// Rides in the month packs this destination holds, sealed under the
    /// library's key at the target it writes to now. A destination that took
    /// no pack holds none.
    /// Unit: count.
    pub rides_backed_up: u32,
    /// Whether this destination's last backup is more than
    /// `BEHIND_AFTER_DAYS` older than the newest any destination took. The
    /// engine decides it, and a lone destination is never behind.
    pub behind: bool,
}

/// What the record screen offers before a recording starts.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordScreenData {
    /// Sport types the library holds, the one with most activities first, ties
    /// in name order. Empty for a library with no activity.
    pub library_sports: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCacheScreenData {
    /// Unit: byte.
    pub stream_store_bytes: f64,
    /// Bytes the kept originals take, deflated, as the originals owner counts them.
    /// Unit: byte.
    pub original_store_bytes: f64,
    /// Bytes of the library file that are not kept originals: everything the
    /// phone rebuilds from them. Original files plus this is the file's size.
    /// Unit: byte.
    pub working_data_bytes: f64,
    pub activity_year_counts: Vec<FfiYearCount>,
}

/// What the library holds for one year and source, or for a total over them.
/// A row for a year and source has both set, a total by year has no source, a
/// total by source has no year and the overall total has neither.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLibraryRow {
    pub year: Option<u32>,
    pub source: Option<crate::persistence::SourceKind>,
    /// Unit: count.
    pub activities: u32,
    /// Activities that hold a GPS track. Unit: count.
    pub with_track: u32,
    /// Activities that hold at least one stream. Unit: count.
    pub with_streams: u32,
    /// Activities that hold a kept original. Unit: count.
    pub with_original: u32,
    /// Unit: byte.
    pub stream_bytes: f64,
    /// Unit: byte.
    pub original_bytes: f64,
    /// Unit: epoch_second.
    pub first_start: f64,
    /// Unit: epoch_second.
    pub last_start: f64,
}

/// The library by year and by source, with every total the page shows.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLibraryStatus {
    /// One row for each year and source the library holds, oldest year first.
    pub rows: Vec<FfiLibraryRow>,
    pub by_year: Vec<FfiLibraryRow>,
    pub by_source: Vec<FfiLibraryRow>,
    pub total: FfiLibraryRow,
    /// The last check of the library file for damaged pages. `None` when it
    /// has never run.
    pub check: Option<crate::persistence::library_check::LibraryCheck>,
    /// Why the library file was rebuilt, the last five, newest first. Empty
    /// when it never was.
    pub rebuilds: Vec<crate::persistence::library_rebuild::FfiLibraryRebuild>,
    /// Every source the library has had, each with its own last failure and
    /// run state.
    pub sources: Vec<crate::persistence::library_sources::FfiLibrarySourceEntry>,
    /// What the connected sources say together.
    pub state: crate::persistence::library_sources::FfiLibraryState,
}
