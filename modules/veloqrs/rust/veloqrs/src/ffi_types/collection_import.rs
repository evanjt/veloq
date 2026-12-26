//! Importing a collection of ride files: scan, preview, progress and history.

use serde::Serialize;

pub use crate::persistence::import_runs::FfiImportReason;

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
    /// The collection could not be opened or walked. `detail` is the
    /// reader's own English, kept for a report and never shown as the wording.
    Unreadable {
        detail: String,
    },
    /// The collection changed after its scan began.
    Changed {
        detail: String,
    },
    /// The app ended twice before a file of the run was read.
    EndedTwice {
        detail: String,
    },
    /// The job ended without saying why.
    EndedUnexpectedly {
        detail: String,
    },
    /// No scanned import holds the id that was confirmed.
    NoScan {
        detail: String,
    },
    /// The library the job writes into is gone or not yet known.
    Unstorable,
    /// The phone has no room left to store what the import read.
    Storage,
}

impl FfiImportHalt {
    pub fn unreadable(unread: crate::net::import::Unread) -> Self {
        use crate::net::import::HaltReason as R;
        let detail = unread.detail;
        match unread.reason {
            R::Unreadable => Self::Unreadable { detail },
            R::Changed => Self::Changed { detail },
            R::EndedTwice => Self::EndedTwice { detail },
            R::EndedUnexpectedly => Self::EndedUnexpectedly { detail },
            R::NoScan => Self::NoScan { detail },
        }
    }

    /// The halt a run's recorded `halt_reason` names.
    pub fn of_run_reason(recorded: &str) -> Option<Self> {
        use crate::net::import::Halt;
        Some(match Halt::of_run_reason(recorded)? {
            Halt::Cancelled => Self::Cancelled,
            Halt::Unstorable => Self::Unstorable,
            Halt::Storage => Self::Storage,
            Halt::Unreadable(unread) => Self::unreadable(unread),
        })
    }
}

/// A file that did not become a ride.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportFailure {
    /// The file, as the collection names it.
    pub name: String,
    /// The key it was recorded against; absent when its bytes could not be read.
    pub key: Option<String>,
    pub reason: FfiImportReason,
    /// What the failure itself said, for a report; never shown as the reason.
    pub detail: Option<String>,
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
    /// Files that did not decode or store, or could not be read.
    pub failed: u32,
    /// Files of a format the import reads that hold no activity, never among
    /// `failed`.
    pub not_activity: u32,
    /// Entries whose bytes an earlier entry of the same collection held,
    /// counted in no other count.
    pub copies: u32,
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
            State::Stopped(Halt::Unreadable(unread)) => (
                FfiImportPhase::Stopped,
                Some(FfiImportHalt::unreadable(unread)),
            ),
            State::Stopped(Halt::Unstorable) => {
                (FfiImportPhase::Stopped, Some(FfiImportHalt::Unstorable))
            }
            State::Stopped(Halt::Storage) => {
                (FfiImportPhase::Stopped, Some(FfiImportHalt::Storage))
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
            copies: progress.copies,
            other_format: progress.other_format,
            skipped: progress.skipped,
            current: progress.current,
            failures: progress
                .failures
                .into_iter()
                .map(|f| FfiImportFailure {
                    name: f.name,
                    key: f.key,
                    reason: f.reason.reason,
                    detail: f.reason.detail,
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
    /// Files copied from a watch on the cable.
    Watch,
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
            FfiImportOrigin::Watch => Self::Watch,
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
    /// Entries whose bytes an earlier entry of the same collection held. Each
    /// is counted here and in no class.
    /// Unit: count.
    pub copies: u32,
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
            copies: counts.copies,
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

impl FfiImportScan {
    /// What a scan that ended as `scanned` answers. A single file that was
    /// stored straight away tells the library's readers.
    pub(crate) fn of(
        scanned: Result<crate::net::import::Scanned, crate::net::import::Halt>,
    ) -> Self {
        use crate::net::import::Halt;
        match scanned {
            Ok(scanned) => {
                if scanned.imported {
                    crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
                }
                Self {
                    run_id: u32::try_from(scanned.scan.run_id).ok(),
                    halt: None,
                    totals: scanned.scan.counts.into(),
                    imported: scanned.imported,
                }
            }
            Err(halt) => Self {
                run_id: None,
                halt: Some(match halt {
                    Halt::Cancelled => FfiImportHalt::Cancelled,
                    Halt::Unreadable(unread) => FfiImportHalt::unreadable(unread),
                    Halt::Unstorable => FfiImportHalt::Unstorable,
                    Halt::Storage => FfiImportHalt::Storage,
                }),
                totals: FfiImportTotals::default(),
                imported: false,
            },
        }
    }
}

/// One file as a watch on the cable lists it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWatchListedFile {
    /// The folder the watch keeps it in, such as `GARMIN/Activity`.
    pub folder: String,
    pub name: String,
    /// Its size in bytes.
    pub size: f64,
    /// When the watch says the file last changed, in Unix seconds, if it says.
    pub modified: Option<f64>,
}

impl From<FfiWatchListedFile> for crate::net::import::watch::ListedFile {
    fn from(file: FfiWatchListedFile) -> Self {
        // The casts saturate, and a size no file has matches no copy.
        Self {
            folder: file.folder,
            name: file.name,
            size: file.size as u64,
            modified: file
                .modified
                .filter(|secs| secs.is_finite())
                .map(|secs| secs as i64),
        }
    }
}

impl From<crate::net::import::watch::ListedFile> for FfiWatchListedFile {
    fn from(file: crate::net::import::watch::ListedFile) -> Self {
        Self {
            folder: file.folder,
            name: file.name,
            size: file.size as f64,
            modified: file.modified.map(|secs| secs as f64),
        }
    }
}

/// What the library has of one file a watch lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiWatchStanding {
    /// Read from this watch before, and the library holds its bytes.
    Held,
    /// Not read yet, and its name starts within a minute of a ride the library
    /// holds. Not counted among the new: the import decides once it is read.
    ProbablyHeld,
    /// The library lacks it.
    New,
    /// Read before as a whole file whose closing checksum did not match it.
    Damaged,
}

/// One file a watch lists, and what the library has of it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWatchFile {
    pub file: FfiWatchListedFile,
    pub standing: FfiWatchStanding,
    /// The activity that holds it, or probably holds it.
    pub activity_id: Option<String>,
}

impl From<crate::net::import::watch::Answer> for FfiWatchFile {
    fn from(answer: crate::net::import::watch::Answer) -> Self {
        use crate::net::import::watch::Standing;
        Self {
            file: answer.file.into(),
            standing: match answer.standing {
                Standing::Held => FfiWatchStanding::Held,
                Standing::ProbablyHeld => FfiWatchStanding::ProbablyHeld,
                Standing::New => FfiWatchStanding::New,
                Standing::Damaged => FfiWatchStanding::Damaged,
            },
            activity_id: answer.activity_id,
        }
    }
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
    /// The reason the scan recorded, absent when it recorded none, as for a
    /// file the import does not read.
    pub reason: Option<FfiImportReason>,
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
    /// The days of wellness the collection's export files hold.
    /// Unit: count.
    pub wellness_days: u32,
}

/// The held ride `id`'s name, start, sport and length, `None` when it is not
/// held. The one read of a held ride that an import list or result names.
pub(crate) fn held_ride(
    conn: &rusqlite::Connection,
    id: &str,
) -> rusqlite::Result<Option<FfiImportRide>> {
    let found = conn
        .prepare_cached(
            "SELECT name, date, sport_type, distance, elapsed_time
             FROM activity_metrics WHERE activity_id = ?1",
        )?
        .query_row([id], |row| {
            Ok(FfiImportRide {
                id: id.to_string(),
                name: row.get(0)?,
                start: row.get::<_, Option<i64>>(1)?.map(|at| at as f64),
                sport: row.get(2)?,
                distance: row.get(3)?,
                elapsed: row.get::<_, Option<i64>>(4)?.map(|s| s as f64),
            })
        });
    match found {
        Ok(ride) => Ok(Some(ride)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e),
    }
}

/// What a list of a scanned run's entries is of.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiImportFilterKind {
    /// The entries that are rides the library does not hold.
    New,
    Enhances,
    Held,
    NotActivity,
    Unsupported,
    Unreadable,
    /// The new entries that carry rivals: held rides each could also be.
    PossibleDuplicates,
}

/// Which entries of a scanned run a list shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportFilter {
    pub kind: FfiImportFilterKind,
    /// Narrows the entries to those the scan gave this reason. Absent for
    /// every reason.
    pub reason: Option<FfiImportReason>,
}

/// A ride the library holds, as an entry names the one it matches or could be.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportRide {
    pub id: String,
    pub name: String,
    /// Unit: epoch_second.
    pub start: Option<f64>,
    pub sport: String,
    /// Unit: metre.
    pub distance: Option<f64>,
    /// Unit: second.
    pub elapsed: Option<f64>,
}

/// One scanned entry of a list, with what a row of it shows.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportListedEntry {
    /// The entry's place in the collection, from 0.
    /// Unit: index.
    pub index: u32,
    pub kind: FfiImportClass,
    /// The last component of the entry's path.
    pub name: String,
    /// The entry as the collection names it.
    pub path: String,
    /// The ride's start by the clock on its wall.
    /// Unit: epoch_second.
    pub start_local: Option<f64>,
    pub sport: Option<String>,
    /// Unit: second.
    pub elapsed: Option<f64>,
    /// Unit: metre.
    pub distance: Option<f64>,
    /// What the file would give the ride it enhances.
    pub adds: Vec<FfiImportAddition>,
    /// Why the file is not an activity or could not be read.
    pub reason: Option<FfiImportReason>,
    /// What the failure itself said, for a report; never shown as the reason.
    pub detail: Option<String>,
    /// The held ride the file is, or the one it enhances. Absent when that
    /// ride has since been removed.
    pub matched: Option<FfiImportRide>,
    /// The held rides a new entry could also be, those still held.
    pub rivals: Vec<FfiImportRide>,
}

/// How many entries of a list start in one calendar month.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportCalendarMonth {
    /// Unit: index.
    pub year: u32,
    /// From 1 for January.
    /// Unit: index.
    pub month: u32,
    /// Unit: count.
    pub count: u32,
}

/// One page of a list of a scanned run's entries.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportEntriesPage {
    /// Unit: identifier.
    pub run_id: u32,
    /// How many entries the filter holds.
    /// Unit: count.
    pub count: u32,
    /// The filter's months by the ride's local start, newest first. Carried by
    /// the first page only.
    pub months: Vec<FfiImportCalendarMonth>,
    /// The filter's entries with no start. Carried by the first page only.
    /// Unit: count.
    pub undated: u32,
    pub entries: Vec<FfiImportListedEntry>,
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
    /// Entries whose bytes an earlier entry of the same collection held.
    pub copies: u32,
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
                Some(Origin::Watch) => FfiImportOrigin::Watch,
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
                copies: run.counts.copies,
            },
        }
    }
}

/// The files an import refused for one reason.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiImportFailureGroup {
    /// The reason the import recorded, absent when it recorded none.
    pub reason: Option<FfiImportReason>,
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
    /// Files that could not be read or did not store.
    /// Unit: count.
    pub failed: u32,
    /// The failed files by reason, the commonest first.
    pub failures: Vec<FfiImportFailureGroup>,
    /// Files of a format the import reads that hold no activity, never among
    /// `failed`.
    /// Unit: count.
    pub not_activity: u32,
    /// Entries whose bytes an earlier entry of the same collection held,
    /// counted in no other count.
    /// Unit: count.
    pub copies: u32,
    /// Files of a format the import does not read.
    /// Unit: count.
    pub skipped: u32,
    /// The days of wellness stored from the collection's export files.
    /// Unit: count.
    pub wellness_days: u32,
    /// The days of wellness the collection's export files held. More than
    /// the days stored when the day write was refused.
    /// Unit: count.
    pub wellness_found: u32,
    /// Whether the read of the export files stopped before their end, so
    /// days may be missing from both counts.
    pub wellness_unread: bool,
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
    /// Files of a format the import reads that hold no activity.
    NotActivity,
    /// Files that could not be read or did not store.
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
    pub reason: Option<FfiImportReason>,
    /// What the failure itself said, for a report; never shown as the reason.
    pub detail: Option<String>,
    /// The held rides a possible duplicate could be, as their ids.
    pub rivals: Vec<String>,
}
