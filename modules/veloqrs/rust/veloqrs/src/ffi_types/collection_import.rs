//! Importing a collection of ride files: scan, preview, progress and history.

use serde::Serialize;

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
    /// A scan is reading the collection and storing nothing.
    Scanning,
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
            State::Scanning => (FfiImportPhase::Scanning, None),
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

/// How many entries of the three classes a scan can store or skip fall in one
/// stretch of the calendar.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportPeriod {
    /// Unit: count.
    pub new: u32,
    /// Unit: count.
    pub enhances: u32,
    /// Unit: count.
    pub held: u32,
}

/// One calendar month of a scanned collection's rides.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportMonth {
    /// From 1 for January.
    /// Unit: index.
    pub month: u32,
    pub counts: FfiImportPeriod,
}

/// One calendar year of a scanned collection's rides, by the ride's local
/// start.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportYear {
    /// Unit: index.
    pub year: u32,
    pub counts: FfiImportPeriod,
    /// The months the year has rides in, newest first.
    pub months: Vec<FfiImportMonth>,
}

/// The files refused for one reason.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportRefusal {
    /// Why the files were refused: not an activity, unsupported or unreadable.
    pub kind: FfiImportClass,
    /// The reason the scan recorded, empty when it recorded none.
    pub reason: String,
    /// Unit: count.
    pub count: u32,
    /// The first three of them in the collection's order, as it names them.
    pub names: Vec<String>,
}

/// What importing a scanned collection would do, in one read.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportSummary {
    /// Unit: identifier.
    pub run_id: u32,
    /// Whether the athlete has confirmed the import.
    pub confirmed: bool,
    pub totals: FfiImportTotals,
    /// How many of the new rides could have been more than one ride the
    /// library holds, so none was chosen.
    /// Unit: count.
    pub possible_duplicates: u32,
    /// The first start among the new rides.
    /// Unit: epoch_second.
    pub first_start: Option<f64>,
    /// The last start among the new rides.
    /// Unit: epoch_second.
    pub last_start: Option<f64>,
    /// The new rides' distances added up, over those that state one.
    /// Unit: metre.
    pub distance: f64,
    /// The new rides' elapsed times added up, over those that state one.
    /// Unit: second.
    pub elapsed: f64,
    /// The new rides per sport, the commonest first.
    pub sports: Vec<FfiImportSport>,
    /// A row per calendar year, newest first.
    pub years: Vec<FfiImportYear>,
    /// The entries with no start, which no year holds.
    pub undated: FfiImportPeriod,
    /// The refused files by reason, the commonest first.
    pub refusals: Vec<FfiImportRefusal>,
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

/// The files an import refused for one reason.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportFailureGroup {
    /// The reason the import recorded, empty when it recorded none.
    pub reason: String,
    /// Unit: count.
    pub count: u32,
    /// The first three of them in the collection's order, as it names them.
    pub names: Vec<String>,
}

/// What an import did, in one read, for a run that has walked any entry.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportResult {
    /// The run, which is also the id the feed filter `import_run` takes to
    /// list the rides it stored.
    /// Unit: identifier.
    pub run_id: u32,
    pub state: FfiImportRunState,
    /// Set when the run was cancelled or ended on a fault.
    pub halt: Option<FfiImportHalt>,
    /// The rides stored, those stored beside a candidate among them.
    /// Unit: count.
    pub stored: u32,
    /// The first start among the stored rides.
    /// Unit: epoch_second.
    pub first_start: Option<f64>,
    /// The last start among the stored rides.
    /// Unit: epoch_second.
    pub last_start: Option<f64>,
    /// The stored rides' distances added up, over those that state one.
    /// Unit: metre.
    pub distance: f64,
    /// The stored rides' elapsed times added up, over those that state one.
    /// Unit: second.
    pub elapsed: f64,
    /// The stored rides per sport, the commonest first.
    pub sports: Vec<FfiImportSport>,
    /// Files that filled in a ride the library already held.
    /// Unit: count.
    pub linked: u32,
    /// Files the library already held.
    /// Unit: count.
    pub held: u32,
    /// Rides stored although more than one held ride could be them.
    /// Unit: count.
    pub possible_duplicates: u32,
    /// Files that were not an activity or could not be read.
    /// Unit: count.
    pub failed: u32,
    /// The failed files by reason, the commonest first.
    pub failures: Vec<FfiImportFailureGroup>,
    /// Files of a format the import does not read.
    /// Unit: count.
    pub skipped: u32,
}

/// Which entries of a run's result a page lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportOutcomeFilter {
    /// Rides stored, those stored beside a candidate among them.
    Stored,
    /// Files that filled in a held ride.
    Linked,
    /// Files the library already held.
    Held,
    /// Rides stored although more than one held ride could be them.
    PossibleDuplicate,
    /// Files that were not an activity or could not be read.
    Failed,
}

/// One entry of a run's result.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportResultEntry {
    /// The entry's place in the collection, from 0.
    /// Unit: index.
    pub index: u32,
    /// The entry as the collection names it.
    pub name: String,
    /// The ride the entry stored or linked to.
    pub ride_id: Option<String>,
    /// The ride's start.
    /// Unit: epoch_second.
    pub start: Option<f64>,
    /// Why the file failed.
    pub reason: Option<String>,
    /// The held rides a possible duplicate could be, as their ids.
    pub rivals: Vec<String>,
}
