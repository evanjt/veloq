//! Performance Types.

use super::*;
use serde::{Deserialize, Serialize};

/// One ledger row of a section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionHistoryEvent {
    /// Unit: identifier.
    pub id: f64,
    pub at: String,
    /// formed, restored, split, recut, dissolved, merged, superseded,
    /// reverted, pr_rebased, baseline, algorithm_changed, name_released or
    /// name_taken.
    pub kind: String,
    /// What the row recorded, read from the stored payload. Absent when the
    /// row stored none or stored something unreadable.
    pub details: Option<FfiSectionEventDetails>,
    /// Unit: identifier.
    pub geometry_version: Option<f64>,
}

/// The fixed fields of a ledger row's stored payload. Keys a row does not
/// carry read as empty lists and absent options, and keys this record does
/// not name are ignored, so a row written by an older or newer build reads.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionEventDetails {
    /// Activities that arrived while the change was pending.
    pub around: Vec<String>,
    /// Activities a fork at the line's end collected.
    pub fork_around: Vec<String>,
    /// The era's records, one per sport and direction; a row written before
    /// records were held per direction carries no direction, and one written
    /// before they were held per sport carries one record and no sport.
    pub prs: Vec<FfiSectionEraRecord>,
    /// A re-based record's time before and after, within `pr_sport` and
    /// `pr_direction`.
    /// Unit: second.
    pub pr_from: Option<f64>,
    /// Unit: second.
    pub pr_to: Option<f64>,
    pub pr_sport: Option<String>,
    /// `same` or `reverse`; absent on a row written before records were held
    /// per direction.
    pub pr_direction: Option<String>,
    /// The sections a split left behind, in line order.
    pub siblings: Vec<String>,
    /// Unit: identifier.
    pub version: Option<f64>,
    /// The activity a re-anchor moved the line off, and the one it moved to.
    pub reanchored_from: Option<String>,
    pub reanchored_to: Option<String>,
    /// Whether an anchoring moved the line; absent on a row that does not say.
    pub moved: Option<bool>,
    /// The section a split piece was carved from, with its standing now.
    pub split_from: Option<FfiSectionLink>,
    /// The pieces a split left, with their standing now.
    pub split_into: Vec<FfiSectionLink>,
    /// Why the detector cut the line where it did, one entry per record that
    /// names this section, in the detector's order. Empty when the change
    /// recorded none.
    pub boundaries: Vec<FfiBoundaryReason>,
    /// What the change did to the line and the one reason for it, read from
    /// the row's version and the one before. Absent on a row that is not a
    /// detector change.
    pub summary: Option<FfiSectionChangeSummary>,
}

/// The headline of a ledger row and at most one reason, computed in the
/// engine so no screen does geometry or arithmetic on counts.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionChangeSummary {
    /// The line's length in metres in the version before, when one is stored.
    /// Unit: metre.
    pub length_before: Option<f64>,
    /// The line's length in metres in the row's version.
    /// Unit: metre.
    pub length_after: Option<f64>,
    /// The part of the line that moved: `start`, `end`, `both`, or `split`
    /// for a split. Absent when neither end moved.
    pub moved: Option<String>,
    /// For a split, the distance along the line in metres where it was cut.
    /// Unit: metre.
    pub at_metres: Option<f64>,
    /// The boundary record nearest the part that moved. Absent when the row
    /// stored none there, or only a kind this build does not explain.
    pub reason: Option<FfiChangeReason>,
    /// The records that moved with this re-cut, folded from the rows written
    /// beside it.
    pub records: Vec<FfiRecordMove>,
    /// On a record row folded onto a re-cut, the id of that re-cut's row.
    /// Unit: identifier.
    pub folded_into: Option<f64>,
}

/// One boundary record, reduced to its counts. `count` of `of` is the share
/// of the line's rides the record names: the rides that turn back, leave or
/// take the branch out of the rides through the join. A low-support reason
/// carries the support floor in `of` and no `count`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiChangeReason {
    pub kind: String,
    /// Unit: count.
    pub count: Option<u32>,
    /// Unit: count.
    pub of: Option<u32>,
    /// Metres a trim removed or a seam clip shortened.
    /// Unit: metre.
    pub metres: Option<f64>,
    /// The neighbouring section the record names, with its standing now.
    pub neighbour: Option<FfiSectionLink>,
}

/// A record's time before and after a re-cut, within one sport and direction.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordMove {
    pub sport: Option<String>,
    pub direction: Option<String>,
    /// Unit: second.
    pub from: Option<f64>,
    /// Unit: second.
    pub to: Option<f64>,
}

/// One reason the detector gave for where a section's line was cut.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBoundaryReason {
    /// The reason's serde tag: usage_change, fork, traffic_cliff, trim,
    /// low_support, terminus, pass_end or seam_clip.
    pub kind: String,
    /// How much of the drawn line a seam clip took off, in metres; absent on
    /// every other reason.
    /// Unit: metre.
    pub clipped_metres: Option<f64>,
}

/// One sport's record in one direction on a section when an era ended.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionEraRecord {
    pub sport: Option<String>,
    /// `same` or `reverse`; absent on a row written before records were held
    /// per direction.
    pub direction: Option<String>,
    /// Seconds.
    /// Unit: second.
    pub time: f64,
}

/// A section the ledger names, with whether the catalogue still shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionLink {
    pub id: String,
    pub name: Option<String>,
    pub available: bool,
}

/// One stored geometry version of a section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionGeometryVersion {
    /// Unit: identifier.
    pub version: f64,
    pub created_at: String,
    pub milestone: bool,
    pub pinned: bool,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBackupScreenData {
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
    /// When every destination a run reached last took the wellness object, in
    /// milliseconds since the epoch, or nothing while none holds one.
    /// Unit: epoch_millisecond.
    pub wellness_written_at: Option<f64>,
    /// Rides intervals.icu does not hold: imported from a file, read from a
    /// Garmin original, or recorded here and never uploaded. A backup that
    /// carries no ride does not give them back.
    /// Unit: count.
    pub rides_not_on_intervals: u32,
    /// Wellness days no source could give back, by source, while the backup
    /// does not hold wellness: the scope is off, or no wellness object has
    /// been written yet. Empty otherwise.
    pub wellness_unprotected: Vec<FfiWellnessUnprotected>,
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
    pub activity_year_counts: Vec<FfiYearCount>,
}

/// Which kind of source a library row came from, classed by the activity key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLibrarySource {
    /// Handed down by intervals.icu, the seeded demo corpora included.
    Intervals,
    /// Read from a Garmin original.
    Garmin,
    /// Read from an imported file.
    File,
    /// Recorded on this phone.
    Recording,
}

/// What the library holds for one year and source, or for a total over them.
/// A row for a year and source has both set, a total by year has no source, a
/// total by source has no year and the overall total has neither.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLibraryRow {
    pub year: Option<u32>,
    pub source: Option<FfiLibrarySource>,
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
    /// Every source the library has had, each with its own last failure and
    /// run state.
    pub sources: Vec<crate::persistence::library_sources::FfiLibrarySourceEntry>,
    /// What the connected sources say together.
    pub state: crate::persistence::library_sources::FfiLibraryState,
}

/// Where a threshold figure shown on the thresholds screen came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiThresholdSource {
    /// The athlete set it in the app.
    Athlete,
    /// The sport settings body the athlete's account holds.
    SportSettings,
    /// The athlete profile the athlete's account holds.
    Profile,
    /// The newest figure the athlete's own activity files carry.
    File,
    /// The fitness model the athlete's intervals.icu account holds, which the
    /// app reads and does not set.
    IntervalsIcu,
    /// The figure the app assumes when nothing else gives one.
    Default,
    /// The figure the athlete's Garmin account gave, in force on the day.
    Garmin,
    /// The figure a ride recorded on this phone gave, in force on the day.
    Phone,
    /// The figure the phone's Health Connect store gave, in force on the day.
    HealthConnect,
    /// The figure the phone's Apple Health store gave, in force on the day.
    AppleHealth,
    /// The newest wellness day at or before the ride that holds the figure.
    Wellness,
    /// What the app estimates from the athlete's own rides when no source
    /// gives a figure.
    Estimate,
}

/// One of the figures the thresholds screen lets the athlete set.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiThresholdField {
    Ftp,
    ThresholdHr,
    MaxHr,
    RestingHr,
    WeightKg,
    /// Threshold pace, as a speed in metres per second.
    ThresholdPace,
    /// The fitness time constant, in whole days.
    FitnessDays,
    /// The fatigue time constant, in whole days.
    FatigueDays,
}

/// One figure with its value and source, both unset when nothing gives it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdFigure {
    pub field: FfiThresholdField,
    /// Unit: varies.
    pub value: Option<f64>,
    pub source: Option<FfiThresholdSource>,
    /// The day, `YYYY-MM-DD`, a figure the athlete set holds from. Unset for
    /// one that holds from the start of history and for every other source.
    pub effective_from: Option<String>,
}

/// The figures of one sport family.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportThresholds {
    /// The family's first sport type, the key a write names.
    pub sport: String,
    pub figures: Vec<FfiThresholdFigure>,
    /// The sport's heart rate zone edges and where they came from.
    pub hr_zones: crate::persistence::fitness::zone_settings::ZoneBounds,
    /// The upper edge of each power zone as a percent of FTP: the athlete's
    /// own, else the sport settings', else the defaults a ride is scored by.
    /// Unit: percent.
    pub power_zones: Vec<f64>,
    /// Where `power_zones` came from.
    pub power_zone_source: FfiZoneSource,
    /// Beside `power_zones`, each zone's upper edge in watts at the sport's
    /// current FTP, absent for the open top zone. Empty when the sport lists
    /// no zones or has no FTP.
    /// Unit: watt.
    pub power_zone_watts: Vec<Option<f64>>,
    /// Beside `hr_zones`, each zone's upper edge in beats per minute: the
    /// listed edges, or the default percents of the sport's maximum heart
    /// rate. Empty when the edges are percents and no maximum is known.
    /// Unit: beat_per_minute.
    pub hr_zone_bpm: Vec<f64>,
    /// A pace sport's zone edges as percents of threshold pace, read as a
    /// speed, the open top 999, and where they came from. Absent for a sport
    /// not judged by pace.
    pub pace_zones: Option<crate::persistence::fitness::zone_settings::ZoneBounds>,
}

/// Where a list of zone edges came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiZoneSource {
    /// The sport's entry in the sport settings body.
    SportSettings,
    /// The fixed bands used when no zones are listed: percents of FTP for
    /// power, of maximum heart rate for heart rate.
    Default,
    /// The bounds the athlete set by hand.
    Athlete,
}

/// The kind of zone bounds the athlete sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiZoneKind {
    /// Each bound is a zone's upper edge as a percent of FTP, 999 for an open
    /// top zone.
    Power,
    /// Each bound is a zone's upper edge in bpm.
    HeartRate,
    /// Each bound is a zone's upper edge as a percent of threshold pace read
    /// as a speed, 999 for an open top zone.
    Pace,
}

/// What the thresholds settings screen shows.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdsScreenData {
    /// The athlete's own figures, resting heart rate and weight, which hold
    /// for every sport.
    pub profile: Vec<FfiThresholdFigure>,
    pub sports: Vec<FfiSportThresholds>,
    /// The upper edge of each heart rate zone, as a percent of maximum heart
    /// rate, used when the athlete's sport settings list no zones of their own.
    /// Unit: percent.
    pub hr_zone_default_percents: Vec<f64>,
}

/// One value of a threshold figure that differs from the one before it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdChange {
    /// The first stored activity scored against the new value.
    pub activity_id: String,
    /// That activity's start.
    /// Unit: epoch_second.
    pub date: f64,
    /// The value the activity before it carried, absent for the first.
    /// Unit: varies.
    pub before: Option<f64>,
    /// Unit: varies.
    pub after: f64,
}

/// One figure's changes over a window.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdLane {
    pub field: FfiThresholdField,
    /// The value in force on the window's first day: the one the last
    /// activity before it carried. Absent when none did.
    /// Unit: varies.
    pub in_force: Option<f64>,
    /// Oldest first.
    pub changes: Vec<FfiThresholdChange>,
}

/// The figures of one sport family over a window, as its stored activities
/// carried them.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportThresholdHistory {
    /// The family's first sport type, as in [`FfiSportThresholds`].
    pub sport: String,
    /// Functional threshold power, threshold heart rate and maximum heart
    /// rate, in that order.
    pub lanes: Vec<FfiThresholdLane>,
}

/// One stored threshold pace reading.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdPaceReading {
    pub sport: String,
    /// Unit: epoch_second.
    pub date: f64,
    pub pace: FfiThresholdPace,
}

/// The cycling eFTP over a window.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiEftpWindow {
    /// The daily estimates inside the window, oldest first.
    pub history: Vec<FfiSeriesPoint>,
    /// Beside `history`, the day each point is the estimate of, `YYYY-MM-DD`.
    pub history_days: Vec<String>,
    /// The activities inside the window that moved it, oldest first.
    pub changes: Vec<FfiEftpChange>,
    /// Whether the wellness the estimates are read from was pulled.
    pub coverage: crate::RangeCoverage,
}

/// What the thresholds settings read answers over a window.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiThresholdHistory {
    pub sports: Vec<FfiSportThresholdHistory>,
    pub eftp: FfiEftpWindow,
    /// The running and swimming readings stored inside the window, oldest
    /// first.
    pub threshold_paces: Vec<FfiThresholdPaceReading>,
    /// Whether the activities the figures are read from were downloaded.
    pub activity_coverage: crate::RangeCoverage,
}

/// The sections where each experimental feature has something to show.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExperimentalExamples {
    /// A section whose page carries a wellness correlation, if any does.
    pub section_correlation_section_id: Option<String>,
}

/// What widening the library's start to an earlier date would download.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiHistoryRangeEstimate {
    pub count: u32,
    /// True when only per-year counts were known and the figure is prorated.
    pub approximate: bool,
    /// Whole days the backfill's daily allowance takes to draw `count`, after
    /// what today has already drawn, when that is more than one day. `None`
    /// when the range fits in what is left of today, or no daily cap holds.
    /// Unit: day.
    pub days: Option<u32>,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiYearCount {
    /// Unit: year.
    pub year: u32,
    /// Unit: count.
    pub count: u32,
}

/// What the background jobs have done and still owe, read once each time a job
/// settles or activities land. The running progress is not here: it moves on
/// every item and stays on the routes status poll.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiBackgroundJobsData {
    /// The last run of each job that has run on this install.
    pub runs: Vec<crate::persistence::job_runs::JobRun>,
    /// Stored activities no detect has seen. `None` when it cannot be counted,
    /// which must not read as nothing left to do.
    /// Unit: count.
    pub detection_awaiting: Option<u32>,
    /// Whether a section rebuild is still owed.
    pub cutover_owed: bool,
    /// Whole days the stream backfill's daily allowance takes to draw what it
    /// owes, when that is more than one day. `None` when the queue fits in a
    /// day, is empty, or cannot be counted.
    /// Unit: day.
    pub stream_days_to_finish: Option<u32>,
    /// The activities the backfill draws in one budget day, the figure
    /// `stream_days_to_finish` counts against. `None` when it has no daily cap.
    /// Unit: count.
    pub backfill_day_share: Option<u32>,
    /// The Garmin pull, `None` while no Garmin key is held.
    pub garmin_pull: Option<FfiGarminPull>,
    /// When the elevation and stream downloads may next be asked again, in
    /// epoch milliseconds, while a refusal's cooldown or the request budget
    /// holds them. `None` when nothing holds them.
    /// Unit: epoch_millisecond.
    pub downloads_held_until_ms: Option<f64>,
    /// Who asked for that wait. `None` when nothing holds them.
    pub downloads_held_cause: Option<FfiHoldCause>,
    /// What the backfill has drawn of today's allowance and when it resets.
    /// `None` where the governor only paces.
    pub daily_limit: Option<crate::net::governor::FfiDailyLimit>,
    /// Whether the one-time pass recount is running on its own thread now.
    pub pass_recount_running: bool,
    /// The fetch-again job over a list of activities: running now, or how it
    /// ended, with what is done, failed and left. `None` until one has run
    /// since launch.
    pub ready_many: Option<crate::net::ready_many::FfiReadyManyProgress>,
    /// How much of the library at the staged cut has its elevation decided,
    /// while older activities are still joining. `None` once the counts are
    /// written, and for a library that never staged.
    pub staged_history: Option<FfiStagedHistory>,
}

/// The library at a staged cut, as tracks with a decided elevation out of all
/// the tracks the download can ask about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStagedHistory {
    /// Unit: count.
    pub done: u32,
    /// Unit: count.
    pub total: u32,
    /// The whole days the tracks still owed take on the daily backfill share,
    /// or `None` when they fit in one day.
    /// Unit: day.
    pub days_to_finish: Option<u32>,
}

/// Who asked for a hold on the downloads, named in the order the engine
/// decides it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiHoldCause {
    /// intervals.icu asked for the wait, through a refusal's cooldown.
    Upstream,
    /// The shared intervals.icu pool is low, so the backfill yields to
    /// everyone's sync until it recovers.
    Pool,
    /// This install's own share of its request budget.
    Budget,
}

impl From<crate::net::resume::HoldCause> for FfiHoldCause {
    fn from(cause: crate::net::resume::HoldCause) -> Self {
        match cause {
            crate::net::resume::HoldCause::Upstream => Self::Upstream,
            crate::net::resume::HoldCause::Pool => Self::Pool,
            crate::net::resume::HoldCause::Budget => Self::Budget,
        }
    }
}

/// What Retry now did.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRetryNow {
    /// Both downloads were restarted.
    pub started: bool,
    /// When the hold that refused the restart lifts, epoch milliseconds.
    pub held_until_ms: Option<f64>,
    /// Who asked for that hold. `None` when nothing refused the restart.
    pub held_cause: Option<FfiHoldCause>,
}

/// Where the Garmin pull stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiGarminPullPhase {
    /// No pass has run in this process; the next sync starts one.
    Idle,
    Running,
    /// Garmin asked for a pause; nothing is sent before `resume_at`.
    Paused,
    /// Every ride back to the oldest has been walked.
    Done,
    /// The pass ended on `halt`.
    Stopped,
}

/// Why a Garmin pass stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiGarminHalt {
    KeyRejected,
    Unreachable,
    Unstorable,
}

/// The Garmin pull's count, month and terminal state, for the settings screen.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGarminPull {
    pub phase: FfiGarminPullPhase,
    /// Milliseconds since the epoch that a paused pass resumes at.
    pub resume_at: Option<crate::WholeNumber>,
    /// Set when `phase` is `Stopped`.
    pub halt: Option<FfiGarminHalt>,
    /// Originals this device has stored from Garmin.
    /// Unit: count.
    pub stored: u32,
    /// The earliest month the history pull has finished, as `YYYY-MM`.
    pub reached_month: Option<String>,
    /// Whether the history pull has passed the oldest ride.
    pub backfill_done: bool,
    /// Rides whose original failed on every pass tried, which no pass lists
    /// again until the athlete retries them.
    /// Unit: count.
    pub given_up: u32,
}

/// What storing a health platform's exercise session did.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiHealthSessionOutcome {
    /// A new ride, stored under `key`. `ambiguous` is set when more than one
    /// held ride could have been its ride, so none was chosen.
    Stored { key: String, ambiguous: bool },
    /// The session was already held, and nothing was written.
    AlreadyHeld,
    /// The ride is one the library holds as `to`, which now also knows the
    /// session. No row was stored.
    Linked { to: String },
}

/// Where a collection import stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportPhase {
    /// No import has run in this process.
    Idle,
    Running,
    /// Every entry of the collection was walked.
    Done,
    /// The athlete stopped it. What is stored stays.
    Cancelled,
    /// The job ended on `halt` before the collection did.
    Stopped,
}

/// Why an import ended before the collection did.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportHalt {
    Cancelled,
    /// The collection could not be read, with the reason.
    Unreadable {
        reason: String,
    },
    /// The library the job writes into is gone or not yet known.
    Unstorable,
}

/// A file that did not become a ride.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportFailure {
    /// The file, as the collection names it.
    pub name: String,
    /// The key it was recorded against; absent when its bytes could not be read.
    pub key: Option<String>,
    pub reason: String,
}

/// A collection import's state and what it has walked.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportProgress {
    pub phase: FfiImportPhase,
    /// Set when `phase` is `Cancelled` or `Stopped`.
    pub halt: Option<FfiImportHalt>,
    /// Entries in the collection, once a walk has reached its end.
    pub total: Option<u32>,
    /// Entries read by the run, over every job that walked it.
    pub seen: u32,
    /// New rows, `ambiguous` among them.
    pub stored: u32,
    /// Files whose ride the library already holds, `linked` among them.
    pub already_stored: u32,
    /// Files whose ride is a row the library holds under another key.
    pub linked: u32,
    /// Files stored as a row of their own although more than one row could be
    /// their ride.
    pub ambiguous: u32,
    /// Files that did not decode or store, `not_activity` among them.
    pub failed: u32,
    /// Files of a format the import reads that hold no activity.
    pub not_activity: u32,
    /// GPX and TCX files, which a later step decodes.
    pub other_format: u32,
    /// Files the import does not read.
    pub skipped: u32,
    /// The entry being worked on, or the last one.
    pub current: Option<String>,
    /// The first failures by name; `failed` is the exact count.
    pub failures: Vec<FfiImportFailure>,
}

impl From<crate::net::import::Snapshot> for FfiImportProgress {
    fn from(snapshot: crate::net::import::Snapshot) -> Self {
        use crate::net::import::{Halt, State};
        let (phase, halt) = match snapshot.state {
            State::Idle => (FfiImportPhase::Idle, None),
            State::Running => (FfiImportPhase::Running, None),
            State::Done => (FfiImportPhase::Done, None),
            State::Stopped(Halt::Cancelled) => {
                (FfiImportPhase::Cancelled, Some(FfiImportHalt::Cancelled))
            }
            State::Stopped(Halt::Unreadable(reason)) => (
                FfiImportPhase::Stopped,
                Some(FfiImportHalt::Unreadable { reason }),
            ),
            State::Stopped(Halt::Unstorable) => {
                (FfiImportPhase::Stopped, Some(FfiImportHalt::Unstorable))
            }
        };
        let progress = snapshot.progress;
        Self {
            phase,
            halt,
            total: progress.total,
            seen: progress.seen,
            stored: progress.stored,
            already_stored: progress.already_stored,
            linked: progress.linked,
            ambiguous: progress.ambiguous,
            failed: progress.failed,
            not_activity: progress.not_activity,
            other_format: progress.other_format,
            skipped: progress.skipped,
            current: progress.current,
            failures: progress
                .failures
                .into_iter()
                .map(|f| FfiImportFailure {
                    name: f.name,
                    key: f.key,
                    reason: f.reason,
                })
                .collect(),
        }
    }
}

/// Where a collection to import was handed over from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportOrigin {
    /// Files, a folder or an archive picked in the app.
    Picker,
    /// A folder the athlete keeps importing from.
    Folder,
    /// A file another app opened with this one.
    Opened,
    /// A file another app shared to this one.
    Share,
    /// Files sent from a linked browser.
    Link,
    /// Files sent from a computer.
    Computer,
}

impl From<FfiImportOrigin> for crate::net::import::Origin {
    fn from(origin: FfiImportOrigin) -> Self {
        match origin {
            FfiImportOrigin::Picker => Self::Picker,
            FfiImportOrigin::Folder => Self::Folder,
            FfiImportOrigin::Opened => Self::Opened,
            FfiImportOrigin::Share => Self::Share,
            FfiImportOrigin::Link => Self::Link,
            FfiImportOrigin::Computer => Self::Computer,
        }
    }
}

/// What a scan found an entry of a collection to be.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportClass {
    /// A ride the library does not hold: confirming stores it.
    New,
    /// A ride the library holds under another row: confirming links the file
    /// to it and fills only what the row lacks.
    Enhances,
    /// The same file is already in the library.
    Held,
    /// A file of a format the import reads that holds no activity.
    NotActivity,
    /// A file the import does not read.
    Unsupported,
    /// A file that could not be read or did not decode.
    Unreadable,
}

impl From<FfiImportClass> for crate::net::import::Class {
    fn from(class: FfiImportClass) -> Self {
        match class {
            FfiImportClass::New => Self::New,
            FfiImportClass::Enhances => Self::Enhances,
            FfiImportClass::Held => Self::Held,
            FfiImportClass::NotActivity => Self::NotActivity,
            FfiImportClass::Unsupported => Self::Unsupported,
            FfiImportClass::Unreadable => Self::Unreadable,
        }
    }
}

/// What a file would give the ride it enhances.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportAddition {
    /// The file, kept as the ride's original.
    Original,
    /// The recorded track.
    Track,
    /// The recorded series.
    Series,
}

/// A scanned collection's entries counted by class.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportTotals {
    /// Unit: count.
    pub new: u32,
    /// Unit: count.
    pub enhances: u32,
    /// Unit: count.
    pub held: u32,
    /// Unit: count.
    pub not_activity: u32,
    /// Unit: count.
    pub unsupported: u32,
    /// Unit: count.
    pub unreadable: u32,
}

impl From<crate::net::import::ClassCounts> for FfiImportTotals {
    fn from(counts: crate::net::import::ClassCounts) -> Self {
        Self {
            new: counts.new,
            enhances: counts.enhances,
            held: counts.held,
            not_activity: counts.not_activity,
            unsupported: counts.unsupported,
            unreadable: counts.unreadable,
        }
    }
}

/// What scanning a collection came to.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportScan {
    /// The scanned run, which the preview reads and confirming stores. Absent
    /// when the scan stopped before its end and left nothing.
    pub run_id: Option<u32>,
    /// Why the scan stopped before its end.
    pub halt: Option<FfiImportHalt>,
    pub totals: FfiImportTotals,
    /// Whether a single opened or shared file that scanned as new was stored
    /// straight away, with no preview to confirm.
    pub imported: bool,
}

/// One scanned entry, as the preview lists it.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportEntry {
    /// The entry's place in the collection, from 0.
    /// Unit: index.
    pub index: u32,
    /// The entry as the collection names it.
    pub name: String,
    /// Unit: byte.
    pub size: Option<u32>,
    /// The ride's start.
    /// Unit: epoch_second.
    pub start: Option<f64>,
    pub sport: Option<String>,
    /// The ride the file is held as, or the ride it enhances.
    pub activity_id: Option<String>,
    /// What the file would give the ride it enhances.
    pub adds: Vec<FfiImportAddition>,
    /// Why the file is not an activity or could not be read.
    pub reason: Option<String>,
}

/// A sport among the entries of one class, with how many.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportSport {
    pub sport: String,
    /// Unit: count.
    pub count: u32,
}

/// A scanned collection's totals, and one page of one class with the span of
/// its starts and its sports.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportPreview {
    /// Unit: identifier.
    pub run_id: u32,
    /// Whether the athlete has confirmed the import.
    pub confirmed: bool,
    pub totals: FfiImportTotals,
    /// The class the page and the span are of.
    pub kind: FfiImportClass,
    /// The first start among the class's entries.
    /// Unit: epoch_second.
    pub first_start: Option<f64>,
    /// The last start among the class's entries.
    /// Unit: epoch_second.
    pub last_start: Option<f64>,
    /// The class's entries per sport, the commonest first.
    pub sports: Vec<FfiImportSport>,
    /// The page asked for, in the collection's order.
    pub entries: Vec<FfiImportEntry>,
}

impl FfiImportPreview {
    /// The most entries one page of a preview carries.
    pub(crate) const MAX_PAGE: u32 = 500;

    /// The scanned import `run_id`'s totals by class, and the `limit` entries
    /// of class `kind` from the `offset`th, at most [`Self::MAX_PAGE`]. `None`
    /// when there is no such import or it could not be read.
    pub(crate) fn read(
        conn: &rusqlite::Connection,
        run_id: i64,
        kind: FfiImportClass,
        offset: u32,
        limit: u32,
    ) -> Option<Self> {
        crate::net::import::preview(conn, run_id, kind.into(), offset, limit.min(Self::MAX_PAGE))
            .map_err(|e| log::warn!("veloqrs: [import] the preview was not read: {e}"))
            .ok()?
            .map(|preview| Self::of(preview, kind))
    }

    pub(crate) fn of(preview: crate::net::import::Preview, kind: FfiImportClass) -> Self {
        use crate::persistence::import_runs::RunState;
        let to_u32 = |n: u64| u32::try_from(n).unwrap_or(u32::MAX);
        Self {
            run_id: u32::try_from(preview.run.id).unwrap_or(u32::MAX),
            confirmed: !matches!(preview.run.state, RunState::Scanning | RunState::Previewed),
            totals: preview.counts.into(),
            kind,
            first_start: preview.span.first_start.map(|at| at as f64),
            last_start: preview.span.last_start.map(|at| at as f64),
            sports: preview
                .span
                .sports
                .into_iter()
                .map(|(sport, count)| FfiImportSport { sport, count })
                .collect(),
            entries: preview
                .entries
                .into_iter()
                .map(|entry| FfiImportEntry {
                    index: to_u32(entry.idx),
                    name: entry.path,
                    size: entry.size.map(to_u32),
                    start: entry.facts.start_utc.map(|at| at as f64),
                    sport: entry.facts.sport,
                    activity_id: entry.activity_id,
                    adds: entry
                        .adds
                        .iter()
                        .filter_map(|token| match token.as_str() {
                            "original" => Some(FfiImportAddition::Original),
                            "track" => Some(FfiImportAddition::Track),
                            "series" => Some(FfiImportAddition::Series),
                            _ => None,
                        })
                        .collect(),
                    reason: entry.reason,
                })
                .collect(),
        }
    }
}

/// Where a past import run stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportRunState {
    /// The scan was cut short and left no preview.
    Scanning,
    /// Scanned and waiting for the athlete to confirm or discard it.
    Previewed,
    /// Left running, or still running.
    Running,
    Done,
    /// Ended by the athlete, or by a kill before a later run went on.
    Stopped,
    /// Ended because the collection or the library could not be used.
    Failed,
}

/// What a past import stored or left, counted by outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportOutcomes {
    pub stored: u32,
    pub ambiguous: u32,
    pub linked: u32,
    pub held: u32,
    pub not_activity: u32,
    pub unsupported: u32,
    pub unreadable: u32,
}

/// One past import run, as the import screen's history lists it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportHistoryRun {
    pub run_id: u32,
    pub origin: FfiImportOrigin,
    /// What the collection was called, when it had a name.
    pub label: Option<String>,
    pub state: FfiImportRunState,
    /// When the run started, in Unix seconds.
    pub started_at: f64,
    /// Whether the athlete confirmed the import, or it ran without a preview.
    pub confirmed: bool,
    /// What the scan found, per class. All zero for a run never scanned.
    pub scanned: FfiImportTotals,
    /// What the run did with each entry it has read.
    pub outcomes: FfiImportOutcomes,
}

impl From<crate::persistence::import_runs::HistoryRun> for FfiImportHistoryRun {
    fn from(past: crate::persistence::import_runs::HistoryRun) -> Self {
        use crate::persistence::import_runs::{Origin, RunState};
        let run = past.run;
        Self {
            run_id: u32::try_from(run.id).unwrap_or(u32::MAX),
            origin: match Origin::from_token(&run.origin) {
                Some(Origin::Folder) => FfiImportOrigin::Folder,
                Some(Origin::Opened) => FfiImportOrigin::Opened,
                Some(Origin::Share) => FfiImportOrigin::Share,
                Some(Origin::Link) => FfiImportOrigin::Link,
                Some(Origin::Computer) => FfiImportOrigin::Computer,
                Some(Origin::Picker) | None => FfiImportOrigin::Picker,
            },
            label: run.label,
            state: match run.state {
                RunState::Scanning => FfiImportRunState::Scanning,
                RunState::Previewed => FfiImportRunState::Previewed,
                RunState::Running => FfiImportRunState::Running,
                RunState::Done => FfiImportRunState::Done,
                RunState::Stopped => FfiImportRunState::Stopped,
                RunState::Failed => FfiImportRunState::Failed,
            },
            started_at: run.started_at as f64,
            confirmed: past.confirmed,
            scanned: past.classes.into(),
            outcomes: FfiImportOutcomes {
                stored: run.counts.stored,
                ambiguous: run.counts.ambiguous,
                linked: run.counts.linked,
                held: run.counts.held,
                not_activity: run.counts.not_activity,
                unsupported: run.counts.unsupported,
                unreadable: run.counts.unreadable,
            },
        }
    }
}

/// A recent change on a live section, for the insights feed.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionChange {
    pub section_id: String,
    /// The name the athlete is shown for the section: their own, else its
    /// number, else the composition from its split parent. The id when the
    /// section has none.
    pub section_name: String,
    pub kind: String,
    pub at: String,
    /// The section's line as it now stands, delta+varint encoded and thinned
    /// as `FfiRecentPr.encoded_polyline` is. Empty when it cannot be read.
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
}

/// Section performance result for FFI.
/// Complete performance data for a section across all activities.
/// Replaces the JSON-returning `persistent_engine_get_section_performances_json()`.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionPerformanceResult {
    /// Performance records sorted by date (oldest first)
    pub records: Vec<crate::SectionPerformanceRecord>,
    /// Best record in forward/same direction
    pub best_forward_record: Option<crate::SectionPerformanceRecord>,
    /// Best record in reverse direction
    pub best_reverse_record: Option<crate::SectionPerformanceRecord>,
    /// Whether the forward best strictly beats another forward outing.
    pub best_forward_is_pr: bool,
    /// Whether the reverse best strictly beats another reverse outing.
    pub best_reverse_is_pr: bool,
    /// Summary stats for forward/same direction
    pub forward_stats: Option<crate::DirectionStats>,
    /// Summary stats for reverse direction
    pub reverse_stats: Option<crate::DirectionStats>,
}

impl From<crate::SectionPerformanceResult> for FfiSectionPerformanceResult {
    fn from(r: crate::SectionPerformanceResult) -> Self {
        let is_pr = |best: &Option<crate::SectionPerformanceRecord>| {
            best.as_ref()
                .is_some_and(|b| crate::persistence::records::is_section_record_pr(&r, b))
        };
        let best_forward_is_pr = is_pr(&r.best_forward_record);
        let best_reverse_is_pr = is_pr(&r.best_reverse_record);
        Self {
            records: r.records,
            best_forward_is_pr,
            best_reverse_is_pr,
            best_forward_record: r.best_forward_record,
            best_reverse_record: r.best_reverse_record,
            forward_stats: r.forward_stats,
            reverse_stats: r.reverse_stats,
        }
    }
}

/// Route performance result for FFI.
/// Complete performance data for a route group across all activities.
/// Replaces the JSON-returning `persistent_engine_get_route_performances_json()`.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRoutePerformanceResult {
    /// Performances sorted by date (oldest first)
    pub performances: Vec<crate::RoutePerformance>,
    /// Activity metrics for all activities in the route (inlined to avoid duplicate FFI call)
    pub activity_metrics: Vec<FfiActivityMetrics>,
    /// Fastest forward performance, or fastest reverse when none ran forward.
    pub best: Option<crate::RoutePerformance>,
    /// Best performance in forward/same direction
    pub best_forward: Option<crate::RoutePerformance>,
    /// Best performance in reverse direction
    pub best_reverse: Option<crate::RoutePerformance>,
    /// Best performance in the current activity's direction.
    pub current_direction_best: Option<crate::RoutePerformance>,
    /// Summary stats for forward/same direction
    pub forward_stats: Option<crate::DirectionStats>,
    /// Summary stats for reverse direction
    pub reverse_stats: Option<crate::DirectionStats>,
    /// Current activity's standing, with rank one reserved for a strict record.
    /// Unit: index.
    pub current_rank: Option<u32>,
    /// Timed comparable attempts in the current direction.
    /// Unit: count.
    pub attempt_count: u32,
    /// Share of those attempts slower than the current one, 0 to 100.
    /// `None` for a lone attempt or an activity that is not on the route.
    /// Unit: percent.
    pub percentile_rank: Option<f64>,
    /// The trend curve and band over the counted attempts, for the scatter
    /// chart: the same smoother a section's chart uses.
    pub trend_curves: FfiSectionTrendCurves,
    /// The histogram of those attempts' elapsed times, per direction.
    pub histograms: FfiAttemptHistograms,
}

/// One wellness variable's relationship to attempt speed in one direction.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionCorrelation {
    /// `same` or `reverse`.
    pub direction: String,
    /// Stable snake_case token: `ctl`, `hrv`, `resting_hr`, `sleep_secs`...
    pub variable: String,
    pub result: FfiCorrelation,
    /// Variables of this direction that carried an estimate: the family the
    /// mover label was Holm-adjusted across. The same on every row of a
    /// direction, and 0 when none of them had enough pairs.
    /// Unit: count.
    pub family_size: u32,
    /// How strong the link reads: `none`, `very_weak`, `weak`, `moderate`,
    /// `strong` or `very_strong`. `none` for a row with no clear link or no
    /// coefficient, and for a mover whose interval reaches zero.
    pub strength: String,
    /// Which way the input goes when speed rises: `higher` or `lower`, `None`
    /// when the row names no clear link.
    pub faster_when: Option<String>,
    /// The largest pair count over this direction's rows, for the line shown
    /// when none carries a coefficient. The same on every row of a direction.
    /// Unit: count.
    pub largest_n: u32,
    /// What the row says about its link: `mover`, `too_few_to_tell`,
    /// `no_clear_link`, or `none` for a row with no coefficient. A row that
    /// does not show a link is `too_few_to_tell` when its attempts are under
    /// what a link of moderate size needs, and `no_clear_link` otherwise.
    pub reading: String,
    /// For `too_few_to_tell`: how many more attempts a moderate link would
    /// need to clear Holm's first step at this direction's family size.
    /// Unit: count.
    pub attempts_needed: Option<u32>,
    /// A mover that did not hold after adjusting for the family: its interval
    /// excludes zero but Holm's step-down did not keep it.
    pub demoted: bool,
}

/// A correlation, or the reason there is none. An enum so a coefficient cannot
/// be read off a state that has none.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiCorrelation {
    /// Fewer complete pairs than the floor.
    TooFew { n: u32 },
    /// One series never varies.
    Undefined { n: u32 },
    /// No relationship that holds across the direction's family: the 95 per
    /// cent interval spans zero, or excludes it but not by enough to survive
    /// Holm's correction.
    Inconclusive { r: f64, n: u32, low: f64, high: f64 },
    /// Holds under Holm's correction across the family, so the 95 per cent
    /// interval excludes zero too.
    Mover { r: f64, n: u32, low: f64, high: f64 },
}

impl From<crate::RoutePerformanceResult> for FfiRoutePerformanceResult {
    fn from(r: crate::RoutePerformanceResult) -> Self {
        let trend_curves = crate::stats::trend_curve::route_trend_curves(&r.performances);
        let histograms =
            crate::persistence::sections::attempt_histogram::route_histograms(&r.performances);
        Self {
            trend_curves,
            histograms,
            performances: r.performances,
            activity_metrics: r
                .activity_metrics
                .into_iter()
                .map(FfiActivityMetrics::from)
                .collect(),
            best: r.best,
            best_forward: r.best_forward,
            best_reverse: r.best_reverse,
            current_direction_best: r.current_direction_best,
            forward_stats: r.forward_stats,
            reverse_stats: r.reverse_stats,
            current_rank: r.current_rank,
            attempt_count: r.attempt_count,
            percentile_rank: r.percentile_rank,
        }
    }
}
