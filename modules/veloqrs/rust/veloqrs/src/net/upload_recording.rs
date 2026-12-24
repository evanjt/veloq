//! One recording's upload, from the begin to the effort, in Rust.
//!
//! The upload schedule runs this for each due ride, and the review save and
//! Upload now run it through `RecordingManager::upload_recording`. Each run
//! holds the engine install it read when it started: a restore or a wipe that
//! lands while the request is in flight moves the install on, and every write
//! after that is refused rather than landing in the library that replaced it.
//!
//! The order is the one the queue has always used: the owner check, the body
//! check, the begin, the request, the transition the answer names, then the
//! three writes that follow a landed upload. Those three are best effort, since
//! the server holds the activity by then, and each has a sweep that finishes
//! it on a later pass.

use crate::poison::Recover;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{LazyLock, Mutex};

use crate::net::source::{ListedUpload, ManualEntry, WriteSet};
use crate::net::sync::{FfiCallKind, FfiCallOutcome};
use crate::observer::{Announcement, notify};
use crate::persistence::originals::{original_from, original_of};
use crate::persistence::recordings::UploadTransition;
use crate::persistence::ride_uploads::{self, INTERVALS, RideUpload, UploadKey, UploadStatus};
use crate::persistence::{
    FfiRecordingEntry, PersistentEngine, SourceKind, with_persistent_engine_for,
};

/// What one attempt at a ride's upload came to. The review screen branches on
/// it, and the drain stops on every outcome but a settled ride.
///
/// The wire carries the variant's position, so the order is the contract:
/// append, never reorder. The discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiUploadOutcome {
    /// The target took the ride.
    Uploaded = 1,
    /// The grant lacks write permission. Every other ride would meet it too.
    PermissionBlocked = 2,
    /// The credential was refused. The ride waits with its attempts intact.
    AuthExpired = 3,
    /// A rejection retrying the same bytes cannot fix. The ride parks.
    Rejected = 4,
    /// A failure worth another attempt once the backoff has run.
    Retriable = 5,
    /// The request failed in transport. It may have reached the target, so
    /// the ride is looked for there before it is sent again.
    Network = 6,
    /// The FIT, or a manual entry's body, is not on the device.
    Missing = 7,
    /// The ride belongs to an athlete other than the one signed in, or to
    /// nobody, and is held for its own athlete.
    OtherAthlete = 8,
    /// The ride was not pending, or another run holds it: nothing was sent.
    NotStarted = 9,
}

impl FfiUploadOutcome {
    /// Whether the drain goes on to the next ride. A ride that landed or
    /// parked is settled; anything else would meet the next ride the same way,
    /// or is waiting on a backoff that applies to it alone.
    pub fn drain_continues(self) -> bool {
        matches!(self, Self::Uploaded | Self::Rejected | Self::Missing)
    }
}

/// One upload's outcome and the detail the athlete is shown for a failure.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiUploadResult {
    pub outcome: FfiUploadOutcome,
    pub error_detail: Option<String>,
    /// The ride joined an activity intervals.icu already holds, so the upload
    /// was closed without a send. `Uploaded` alone does not say so.
    pub held_upstream: bool,
}

impl FfiUploadResult {
    fn bare(outcome: FfiUploadOutcome) -> Self {
        Self {
            outcome,
            error_detail: None,
            held_upstream: false,
        }
    }

    fn held() -> Self {
        Self {
            held_upstream: true,
            ..Self::bare(FfiUploadOutcome::Uploaded)
        }
    }

    fn with(outcome: FfiUploadOutcome, detail: String) -> Self {
        Self {
            outcome,
            error_detail: Some(detail),
            held_upstream: false,
        }
    }
}

/// What the sequence asks of intervals.icu and of the credential held. The
/// schedule and the export hand in the live one; a test hands in a fake.
pub(crate) trait Uplink {
    /// The athlete whose credential the engine holds, `None` when it holds none.
    fn signed_in(&self) -> Option<String>;
    /// Which writes the target takes. The sequence asks for no write it does
    /// not declare.
    fn writes(&self) -> WriteSet;
    /// Post the ride's FIT, streamed from its path, under `external_id`.
    fn send_file(
        &self,
        ride: &FfiRecordingEntry,
        resolution: &Resolution,
        external_id: &str,
    ) -> FfiCallOutcome;
    /// Post a manual entry's body.
    fn send_manual(&self, ride: &FfiRecordingEntry, entry: ManualEntry) -> FfiCallOutcome;
    /// Set the effort on the activity the upload created.
    /// `athlete` is the ride's owner, refused when another account is signed in.
    fn send_rpe(&self, athlete: Option<&str>, upstream_ref: &str, rpe: u32) -> FfiCallOutcome;
    /// Read the activity an upload created back off the target, for the
    /// ride's owner `athlete`.
    fn read_back(&self, athlete: Option<&str>, upstream_ref: &str) -> FfiCallOutcome;
    /// Replace the file of the activity `upstream_ref` with the one at `path`,
    /// in place: the activity keeps its id, name and notes.
    fn replace_file(&self, upstream_ref: &str, path: &Path, filename: &str) -> FfiCallOutcome;
    /// The description the target holds for the activity, `None` when it
    /// holds none. `Err` is the answer when it could not be read.
    fn read_description(&self, upstream_ref: &str) -> Result<Option<String>, FfiCallOutcome>;
    /// Set the description of the activity `upstream_ref`.
    fn send_description(&self, upstream_ref: &str, text: &str) -> FfiCallOutcome;
    /// Look on the target for the activity an earlier attempt at the ride
    /// may have created, which carries `external_id`. `Ok` with a reference is
    /// that activity, `Ok` with none says the target holds none, and anything
    /// else is no answer.
    fn find_landed(
        &self,
        ride: &FfiRecordingEntry,
        manual: Option<&ManualEntry>,
        external_id: &str,
    ) -> FfiCallOutcome;
}

/// The uplink the app runs: the held credential and the shared transport.
/// Every request blocks the calling thread, which is the schedule's worker or
/// the thread the export spawned, never the JavaScript thread.
pub(crate) struct Live;

impl Uplink for Live {
    fn signed_in(&self) -> Option<String> {
        crate::net::sync::signed_in_athlete()
    }

    fn writes(&self) -> WriteSet {
        crate::net::sync::live_writes()
    }

    fn send_file(
        &self,
        ride: &FfiRecordingEntry,
        resolution: &Resolution,
        external_id: &str,
    ) -> FfiCallOutcome {
        crate::runtime::block_on(crate::net::sync::send_activity_file(
            ride.athlete_id.clone(),
            ride.fit_path.clone(),
            file_upload_name(ride),
            crate::net::sync::UploadFields {
                external_id: external_id.to_string(),
                name: upload_name_of(ride, resolution),
                description: ride.notes.clone(),
                paired_event_id: ride.paired_event_id.map(crate::ffi_types::int_from_wire),
                device_name: device_name_of(ride, resolution),
            },
        ))
    }

    fn send_manual(&self, ride: &FfiRecordingEntry, entry: ManualEntry) -> FfiCallOutcome {
        crate::runtime::block_on(crate::net::sync::send_manual_activity(
            ride.athlete_id.clone(),
            entry,
        ))
    }

    fn send_rpe(&self, athlete: Option<&str>, upstream_ref: &str, rpe: u32) -> FfiCallOutcome {
        crate::runtime::block_on(crate::net::sync::send_activity_rpe(
            athlete.map(str::to_string),
            upstream_ref.to_string(),
            rpe,
        ))
    }

    fn read_back(&self, athlete: Option<&str>, upstream_ref: &str) -> FfiCallOutcome {
        crate::runtime::block_on(crate::net::sync::read_back_activity(
            athlete.map(str::to_string),
            upstream_ref.to_string(),
        ))
    }

    fn replace_file(&self, upstream_ref: &str, path: &Path, filename: &str) -> FfiCallOutcome {
        // A lift's sets are its file's own, so no interval edited on the server is kept over them.
        crate::runtime::block_on(crate::net::sync::replace_activity_file_in_place(
            upstream_ref.to_string(),
            path.to_string_lossy().into_owned(),
            filename.to_string(),
            false,
        ))
    }

    fn read_description(&self, upstream_ref: &str) -> Result<Option<String>, FfiCallOutcome> {
        let (outcome, body) = crate::runtime::block_on(crate::net::sync::fetch_activity_json(
            upstream_ref.to_string(),
        ));
        let Some(body) = body.filter(|_| outcome.kind == FfiCallKind::Ok) else {
            return Err(outcome);
        };
        let held = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|json| json.get("description")?.as_str().map(str::to_string));
        Ok(held)
    }

    fn send_description(&self, upstream_ref: &str, text: &str) -> FfiCallOutcome {
        crate::runtime::block_on(crate::net::sync::send_activity_description(
            upstream_ref.to_string(),
            text.to_string(),
        ))
    }

    fn find_landed(
        &self,
        ride: &FfiRecordingEntry,
        manual: Option<&ManualEntry>,
        external_id: &str,
    ) -> FfiCallOutcome {
        let (oldest, newest) = search_window(ride, manual);
        let (ride_id, manual) = (external_id.to_string(), manual.cloned());
        crate::runtime::block_on(crate::net::sync::find_landed_activity(
            ride.athlete_id.clone(),
            oldest,
            newest,
            move |listed| landed_match(&ride_id, manual.as_ref(), listed),
        ))
    }
}

fn file_upload_name(ride: &FfiRecordingEntry) -> String {
    format!("{}.fit", ride.id)
}

/// Where the bytes an upload sends come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Bytes {
    /// The recording's own file.
    File,
    /// The ride's kept original, staged into the file the row names.
    Original,
    /// The manual entry's body, which has no file.
    Manual,
}

/// What a ride is sent as, resolved once per upload: the recording's file when
/// a recording names the ride and its file is there, else the ride's original,
/// else its manual entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Resolution {
    pub(crate) bytes: Bytes,
    /// Whether a recording names the ride, so the athlete named it and wrote
    /// its notes. A ride no recording names carries only its original's own
    /// name and device.
    recorded: bool,
}

impl Resolution {
    pub(crate) fn resolve(manual: bool, recorded: bool, file_on_disk: bool) -> Self {
        let bytes = if manual {
            Bytes::Manual
        } else if recorded && file_on_disk {
            Bytes::File
        } else {
            Bytes::Original
        };
        Self { bytes, recorded }
    }

    /// Resolve `ride` against the recordings the library holds.
    fn of(install: u64, ride: &FfiRecordingEntry) -> Self {
        let recorded = under(install, |e| {
            e.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM recordings WHERE id = ?1)",
                [&ride.id],
                |row| row.get::<_, bool>(0),
            )
            .unwrap_or(true)
        })
        .unwrap_or(true);
        Self::resolve(ride.kind == "manual", recorded, fit_on_disk(ride))
    }

    /// The bytes are written from the ride's original before they are sent.
    pub(crate) fn is_staged_from_original(&self) -> bool {
        self.bytes == Bytes::Original
    }

    /// The upload carries the name the athlete gave the ride.
    pub(crate) fn names_upload(&self) -> bool {
        self.recorded
    }
}

/// The Garmin id of the live Garmin holder of `key`, for a ride no recording
/// names. Such an upload is sent under that id and its file is the one Garmin
/// kept, so the Garmin file is the only file of the ride it may send or delete.
/// `None` for a recorded ride and for one no live Garmin holder names.
fn garmin_upload_id(install: u64, key: &str, resolution: &Resolution) -> Option<i64> {
    if resolution.names_upload() {
        return None;
    }
    under(install, |e| {
        crate::persistence::ride_sources::garmin_id_of(&e.db, key)
    })
    .flatten()
}

/// The external id the ride is uploaded under, which is how a look for it and
/// intervals.icu's own import tell it apart. A ride no recording names carries
/// the Garmin id its live Garmin holder names, in the form the import links
/// on, whatever key its row carries; every other ride carries its id.
fn external_id_of(install: u64, ride: &FfiRecordingEntry, resolution: &Resolution) -> String {
    match garmin_upload_id(install, &ride.id, resolution) {
        Some(garmin_id) => format!("garmin:{garmin_id}"),
        None => ride.id.clone(),
    }
}

/// The name the upload carries, none when the athlete named nothing: the
/// original's own name stays on the file.
fn upload_name_of(ride: &FfiRecordingEntry, resolution: &Resolution) -> Option<String> {
    resolution.names_upload().then(|| ride.name.clone())
}

/// The device the file was recorded on, read from an original nobody named.
fn device_name_of(ride: &FfiRecordingEntry, resolution: &Resolution) -> Option<String> {
    if resolution.names_upload() {
        return None;
    }
    let bytes = std::fs::read(&ride.fit_path).ok()?;
    crate::fit::parse_fit_activity(&bytes).ok()?.device
}

/// The activity among `listed` that an earlier attempt at the ride created.
///
/// Every upload carries the ride's id as its external id, and the server may
/// keep it as sent or as the file's name, so either form is the ride. A manual
/// entry whose activity came back with no external id at all is matched on
/// its start and type instead, which an activity from any other source cannot
/// meet: those carry an external id of their own.
fn landed_match(
    ride_id: &str,
    manual: Option<&ManualEntry>,
    listed: &[ListedUpload],
) -> Option<String> {
    let file_name = format!("{ride_id}.fit");
    let by_external_id = listed.iter().find(|a| {
        a.external_ref
            .as_deref()
            .is_some_and(|ext| ext == ride_id || ext == file_name)
    });
    let by_start_and_type = || {
        let body = manual?;
        listed.iter().find(|a| {
            a.external_ref.as_deref().is_none_or(str::is_empty)
                && a.sport.as_deref() == Some(body.sport.as_str())
                && a.start_local
                    .as_deref()
                    .is_some_and(|start| same_second(start, &body.start_local))
        })
    };
    by_external_id
        .or_else(by_start_and_type)
        .map(|a| a.upstream_ref.clone())
}

/// Whether two local start times name the same second, whatever either adds
/// after it.
fn same_second(a: &str, b: &str) -> bool {
    const SECOND: usize = "YYYY-MM-DDTHH:MM:SS".len();
    a.get(..SECOND)
        .is_some_and(|second| b.get(..SECOND) == Some(second))
}

/// The local dates to list activities between when looking for a ride's
/// activity: the day it started, by its own local start when it has one, and a
/// day either side, which covers any offset between the device's clock and the
/// local time the server files the activity under.
fn search_window(ride: &FfiRecordingEntry, manual: Option<&ManualEntry>) -> (String, String) {
    let day = manual
        .and_then(|body| body.start_local.get(..10))
        .and_then(|date| chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok())
        .or_else(|| {
            chrono::DateTime::from_timestamp_millis(ride.start_time as i64)
                .map(|start| start.date_naive())
        })
        .unwrap_or_default();
    let day_off = |days: i64| {
        (day + chrono::TimeDelta::days(days))
            .format("%Y-%m-%d")
            .to_string()
    };
    (day_off(-1), day_off(1))
}

/// The body a manual entry holds, `None` when the device cannot produce it. A
/// file an earlier build left is read into its row first. It carries the
/// ride's id as its external id.
fn read_manual_body(install: u64, ride: &FfiRecordingEntry) -> Option<ManualEntry> {
    under(install, |e| {
        if e.manual_entry_of(ride).ok().flatten().is_none()
            && let Some(file) = ride.streams_path.as_deref().map(Path::new)
        {
            crate::persistence::manual_entries::adopt_file(&e.db, ride, file);
        }
        let stored = e.manual_entry_of(ride).ok().flatten()?;
        let edit = crate::persistence::activity::edits::unsent_for(&e.db, ride);
        Some((stored, edit))
    })
    .flatten()
    .map(|(entry, edit)| {
        let mut body = ManualEntry::from_stored(&entry, &ride.id);
        if let Some(edit) = edit {
            body.name = edit.name.unwrap_or(body.name);
            body.sport = edit.sport.unwrap_or(body.sport);
            if let Some(text) = edit.description {
                body.description = Some(text).filter(|text| !text.is_empty());
            }
        }
        body
    })
}

/// The app's documents directory, which the file names a row stores are
/// relative to. On iOS an update can move the app's data container and keep
/// its files, so no absolute path outlives one: the app hands the live
/// directory over with every call that can start an upload.
static DOCUMENTS_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The directory under the documents directory a recording's files sit in.
pub(crate) const RECORDINGS_DIR: &str = "recordings";

/// Take the documents directory, as a path or a `file://` URI. An empty one
/// forgets it.
pub(crate) fn set_files_root(root: &str) {
    let root = crate::net::transport::strip_file_scheme(root);
    *DOCUMENTS_DIR.lock_recover() = (!root.is_empty()).then(|| PathBuf::from(root));
}

/// The documents directory the app last handed over, `None` until it has.
pub(crate) fn files_root() -> Option<PathBuf> {
    DOCUMENTS_DIR.lock_recover().clone()
}

/// Where a file a row names sits now, `None` while it cannot be known.
///
/// A name relative to the documents directory resolves against the live one,
/// and waits until the app has said where that is. An absolute path under a
/// `recordings` directory was stored by an earlier build and may name a
/// container an update has moved, so it resolves by its file name under the
/// live `recordings/`. Any other absolute path is taken as it is.
pub(crate) fn recording_file(stored: &str) -> Option<PathBuf> {
    recording_file_under(DOCUMENTS_DIR.lock_recover().clone(), stored)
}

/// Where a file a row names sits under the documents directory `root`, as
/// [`recording_file`] resolves it against the live one.
pub(crate) fn recording_file_under(root: Option<PathBuf>, stored: &str) -> Option<PathBuf> {
    let stored = crate::net::transport::strip_file_scheme(stored);
    if stored.is_empty() {
        return None;
    }
    let path = Path::new(stored);
    if path.is_relative() {
        return root.map(|root| root.join(path));
    }
    let in_recordings = path
        .parent()
        .and_then(Path::file_name)
        .is_some_and(|dir| dir == RECORDINGS_DIR);
    match (root, path.file_name()) {
        (Some(root), Some(name)) if in_recordings => Some(root.join(RECORDINGS_DIR).join(name)),
        _ => Some(path.to_path_buf()),
    }
}

/// The ride with each file it names resolved to where it sits now, `None`
/// when one cannot be resolved yet. A manual entry's empty FIT path stays
/// empty.
fn with_live_paths(mut ride: FfiRecordingEntry) -> Option<FfiRecordingEntry> {
    let live = |stored: &str| recording_file(stored).map(|p| p.to_string_lossy().into_owned());
    if !ride.fit_path.is_empty() {
        ride.fit_path = live(&ride.fit_path)?;
    }
    if let Some(body) = ride.streams_path.take().filter(|body| !body.is_empty()) {
        ride.streams_path = Some(live(&body)?);
    }
    Some(ride)
}

/// Write a ride's kept original to the file its row names, which is
/// where the upload streams from. A Garmin upload stages Garmin's file, whatever
/// else the ride holds. False when no such file is kept or it cannot be written.
fn stage_original(install: u64, ride: &FfiRecordingEntry, resolution: &Resolution) -> bool {
    let Some(key) = ride.engine_activity_id.as_deref() else {
        return false;
    };
    let kept = if garmin_upload_id(install, key, resolution).is_some() {
        under(install, |e| original_from(&e.db, key, SourceKind::Garmin))
    } else {
        under(install, |e| original_of(&e.db, key))
    };
    let Some(Ok(Some(bytes))) = kept else {
        return false;
    };
    let path = Path::new(&ride.fit_path);
    if let Some(parent) = path.parent()
        && std::fs::create_dir_all(parent).is_err()
    {
        return false;
    }
    crate::atomic_file::write_atomically(path, &bytes).is_ok()
}

/// Whether the ride's kept original holds the FIT its file no longer does,
/// as it does for a restored recording.
fn original_kept(install: u64, ride: &FfiRecordingEntry) -> bool {
    ride.engine_activity_id.as_deref().is_some_and(|key| {
        matches!(
            under(install, |e| original_of(&e.db, key)),
            Some(Ok(Some(_)))
        )
    })
}

/// A lift the phone recorded that another source also holds is one activity, and the file it is
/// sent as is the pair's: the phone's sets and the watch's heart rate, not the recording's file
/// alone. The file is staged beside the recording and `ride` names it for the request. `None`
/// when the ride is not such a pair, or the file could not be staged, and the recording's own
/// file is sent.
fn stage_shared_lift(
    install: u64,
    ride: &mut FfiRecordingEntry,
    resolution: &Resolution,
) -> Option<StagedFit> {
    if resolution.bytes != Bytes::File {
        return None;
    }
    let key = ride.engine_activity_id.as_deref()?;
    let bytes = under(install, |e| {
        crate::persistence::export::paired_lift_fit(&e.db, key)
    })?
    .ok()??;
    let path = Path::new(&ride.fit_path).with_file_name(format!("shared-{}.fit", ride.id));
    crate::atomic_file::write_atomically(&path, &bytes).ok()?;
    ride.fit_path = path.to_string_lossy().into_owned();
    Some(StagedFit(ride.fit_path.clone()))
}

/// The file an upload is sent as when the athlete changed the sport of a
/// recording that has not landed: the file's bytes with that sport written
/// into them, beside the file and removed when the attempt ends. The file the
/// row names and the kept original are not touched. `None` when no sport was
/// edited, it is the one the file holds, or the file cannot be rewritten, and
/// the file is sent as it is.
fn stage_edited_sport(
    install: u64,
    ride: &mut FfiRecordingEntry,
    resolution: &Resolution,
) -> Option<StagedFit> {
    if resolution.bytes == Bytes::Manual {
        return None;
    }
    let sport = under(install, |e| {
        crate::persistence::activity::edits::unsent_for(&e.db, ride)
    })??
    .sport
    .filter(|sport| *sport != ride.activity_type)?;
    let bytes = crate::fit::write::with_sport(&std::fs::read(&ride.fit_path).ok()?, &sport)?;
    let path = Path::new(&ride.fit_path).with_file_name(format!("sport-{}.fit", ride.id));
    crate::atomic_file::write_atomically(&path, &bytes).ok()?;
    ride.fit_path = path.to_string_lossy().into_owned();
    Some(StagedFit(ride.fit_path.clone()))
}

/// The file an upload was staged in, removed when the attempt ends.
struct StagedFit(String);

impl Drop for StagedFit {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn fit_on_disk(ride: &FfiRecordingEntry) -> bool {
    recording_file(&ride.fit_path).is_some_and(|path| path.is_file())
}

/// What a request's answer means for the ride.
#[derive(Debug, PartialEq)]
pub(crate) enum Verdict {
    Landed(Option<String>),
    OtherAthlete,
    PermissionBlocked,
    AuthExpired(String),
    Network(String),
    /// The governor held the request back, or a 429 set a cooldown. The ride
    /// did nothing wrong, so it waits without an attempt counted.
    Deferred(String),
    Retriable(String),
    Rejected(String),
}

/// Read the request's answer. A 403 is a missing write grant whatever else the
/// answer says, and only a transport failure is a network failure: a refused,
/// rate-limited or locally failed write is not, and holding one for the
/// connection would wait on a change that cannot help it.
pub(crate) fn classify(answer: &FfiCallOutcome) -> Verdict {
    let detail = || {
        answer
            .detail
            .clone()
            .unwrap_or_else(|| answer.message.clone())
    };
    match (answer.kind, answer.status) {
        (FfiCallKind::Ok, _) => Verdict::Landed(answer.id.clone()),
        (FfiCallKind::OtherAthlete, _) => Verdict::OtherAthlete,
        (_, Some(403)) => Verdict::PermissionBlocked,
        (_, Some(401)) => Verdict::AuthExpired(detail()),
        (FfiCallKind::Network, _) => Verdict::Network(answer.message.clone()),
        (FfiCallKind::RateLimited, None) => Verdict::Deferred(detail()),
        (_, None) => Verdict::Retriable(detail()),
        (_, Some(status)) if status >= 500 || status == 408 || status == 429 => {
            Verdict::Retriable(detail())
        }
        (_, Some(_)) => Verdict::Rejected(detail()),
    }
}

/// Whether an answer leaves open that the server created the activity. A
/// transport failure can come after the request was sent, a 5xx or a 408 after
/// the server applied it, and a call that ended without reporting says
/// nothing. Only a success or a refusal the server or the engine gave before
/// acting settles it.
pub(crate) fn may_have_landed(answer: &FfiCallOutcome) -> bool {
    match (answer.kind, answer.status) {
        (FfiCallKind::Ok | FfiCallKind::OtherAthlete, _) => false,
        (_, Some(status)) => status >= 500 || status == 408,
        // A deferral raised inside a cooldown, or a 429 that set one: the
        // server refused it before acting.
        (FfiCallKind::RateLimited, None) => false,
        (_, None) => true,
    }
}

/// The engine, only while it is still the install this run started under.
fn under<R>(install: u64, f: impl FnOnce(&mut PersistentEngine) -> R) -> Option<R> {
    with_persistent_engine_for(install, f)
}

/// Apply one transition under the install, and answer whether it was written.
fn moved(install: u64, id: &str, transition: UploadTransition, now_ms: i64) -> bool {
    moved_answer(install, id, transition, now_ms).is_some_and(|answer| answer.applied)
}

fn moved_answer(
    install: u64,
    id: &str,
    transition: UploadTransition,
    now_ms: i64,
) -> Option<crate::persistence::recordings::FfiUploadTransitionAnswer> {
    match under(install, |e| e.transition_recording(id, &transition, now_ms)) {
        Some(Ok(answer)) => Some(answer),
        Some(Err(err)) => {
            log::warn!("veloqrs: [upload] could not record a transition for {id}: {err}");
            None
        }
        None => None,
    }
}

/// Hold every ride that is not the signed-in athlete's, this one included.
/// With nobody signed in there is nobody to hold it from, and it waits as it is.
fn hold_for_its_athlete(install: u64, signed_in: Option<&str>) {
    if let Some(athlete) = signed_in
        && let Some(Err(err)) = under(install, |e| e.hold_recordings_of_other_athletes(athlete))
    {
        log::warn!("veloqrs: [upload] could not hold another athlete's rides: {err}");
    }
}

/// Upload one ride under the install open now. `manual` is the athlete asking
/// for it, from the review save or Upload now: a parked ride is requeued first,
/// and its backoff does not apply.
pub(crate) fn upload_ride(
    id: &str,
    manual: bool,
    uplink: &dyn Uplink,
    now_ms: &dyn Fn() -> i64,
) -> FfiUploadResult {
    let install = crate::persistence::engine_install();
    let result = upload_ride_under(install, id, manual, uplink, now_ms);
    notify(Announcement::RecordingsChanged);
    result
}

fn upload_ride_under(
    install: u64,
    id: &str,
    manual: bool,
    uplink: &dyn Uplink,
    now_ms: &dyn Fn() -> i64,
) -> FfiUploadResult {
    use FfiUploadOutcome as O;

    let Some(ride) = under(install, |e| e.get_recording_as_sent(id))
        .and_then(Result::ok)
        .flatten()
    else {
        return FfiUploadResult::bare(O::NotStarted);
    };
    // A file named relative to a documents directory nobody has given yet may
    // well be there, so the ride is not judged missing: it waits for a run
    // that knows where to look.
    let Some(ride) = with_live_paths(ride) else {
        log::warn!("veloqrs: [upload] no documents directory to find {id}'s files in");
        return FfiUploadResult::bare(O::NotStarted);
    };

    // Before anything is read or written: another athlete's ride is theirs to
    // settle. An unstamped one has no owner to upload for, unless the athlete
    // sends it by hand, and then it goes to the account signed in.
    let signed_in = uplink.signed_in();
    let owner = match ride.athlete_id.as_deref() {
        None if manual => signed_in.as_deref(),
        owned => owned,
    };
    if owner.is_none() || owner != signed_in.as_deref() {
        hold_for_its_athlete(install, signed_in.as_deref());
        return FfiUploadResult::bare(O::OtherAthlete);
    }

    // A ride that landed or began sending since the athlete asked is not sent
    // again; the athlete hears how that run ends instead.
    if manual && !moved(install, id, UploadTransition::Requeue, now_ms()) {
        return join_or_read(install, id);
    }
    let mut ride = ride;
    if let Some(athlete) = signed_in.as_deref()
        && ride.athlete_id.is_none()
    {
        // The ride names the account it is sent under from here on, so the
        // upload and its later steps are the signed-in athlete's.
        let adopted = under(install, |e| e.adopt_unowned_recording(id, athlete));
        if !matches!(adopted, Some(Ok(true))) {
            log::warn!("veloqrs: [upload] could not give {id} the signed-in account");
            return FfiUploadResult::bare(O::NotStarted);
        }
        ride.athlete_id = Some(athlete.to_string());
    }

    // A manual entry has no file, so the FIT check is not asked about one: it
    // would find nothing and park the entry, which nothing requeues.
    let install_f = install as f64;
    let missing = |error: &str| {
        let rejected = UploadTransition::Rejected {
            install: install_f,
            error: error.to_string(),
        };
        moved(install, id, rejected, now_ms());
        FfiUploadResult::with(O::Missing, error.to_string())
    };
    let resolution = Resolution::of(install, &ride);
    let writes = uplink.writes();
    let takes = if resolution.bytes == Bytes::Manual {
        writes.manual_entry
    } else {
        writes.file
    };
    if !takes {
        let error = "The target does not take this kind of upload";
        let rejected = UploadTransition::Rejected {
            install: install_f,
            error: error.to_string(),
        };
        moved(install, id, rejected, now_ms());
        return FfiUploadResult::with(O::Rejected, error.to_string());
    }
    let manual_body = if resolution.bytes == Bytes::Manual {
        match read_manual_body(install, &ride) {
            Some(body) => Some(body),
            None => return missing("Manual entry body missing on device"),
        }
    } else {
        if resolution.names_upload()
            && resolution.is_staged_from_original()
            && !original_kept(install, &ride)
        {
            return missing("FIT file missing on device");
        }
        None
    };

    // A refused begin means the ride is not pending, or another run has it:
    // sending now would upload one ride twice. A Garmin ride's file is the
    // running run's to write and delete, so it is staged only by the run that
    // began.
    let flight = match Flight::begin(install, id, now_ms) {
        Ok(flight) => flight,
        Err(true) => return FfiUploadResult::held(),
        Err(false) => {
            return if manual {
                join_or_read(install, id)
            } else {
                FfiUploadResult::bare(O::NotStarted)
            };
        }
    };
    let _staged = if resolution.is_staged_from_original() {
        let staged = StagedFit(ride.fit_path.clone());
        if !stage_original(install, &ride, &resolution) {
            let result = missing("FIT file missing on device");
            flight.land(&result);
            return result;
        }
        Some(staged)
    } else {
        stage_shared_lift(install, &mut ride, &resolution)
    };
    let mut ride = ride;
    let _sport_staged = stage_edited_sport(install, &mut ride, &resolution);
    let (ride, lift) = with_strength_description(install, ride);
    let result = send_and_settle(
        install,
        &ride,
        &resolution,
        manual_body,
        lift.as_ref(),
        uplink,
        now_ms,
    );
    flight.land(&result);
    result
}

/// The rides a run has begun and not yet settled, each with whoever is waiting
/// to hear how it ends.
///
/// Saving a ride wakes the schedule, which usually begins it before the review
/// save asks, and the athlete is owed that run's outcome rather than being told
/// nothing started.
static IN_FLIGHT: LazyLock<Mutex<HashMap<String, Run>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// One run's entry: whoever waits on it, and the token that tells it from a
/// later run of the same ride.
struct Run {
    generation: u64,
    waiters: Vec<mpsc::Sender<FfiUploadResult>>,
}

static NEXT_GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn in_flight() -> std::sync::MutexGuard<'static, HashMap<String, Run>> {
    IN_FLIGHT.lock_recover()
}

/// Runs live when a partial clear began, by ride and generation. A run's
/// outcome write is refused once the install has moved, so its row would stay
/// `uploading`; each is released as in doubt when its run ends.
static OWED_RELEASE: LazyLock<Mutex<HashMap<String, u64>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Mark every live run as owing its ride a release, ahead of a partial clear
/// that moves the install. A run that ends before the move has settled its
/// row and the release finds nothing uploading; one that ends after it has its
/// write refused, and the release is what moves the row on.
pub(crate) fn owe_release_to_live_runs() {
    let live: Vec<(String, u64)> = in_flight()
        .iter()
        .map(|(id, run)| (id.clone(), run.generation))
        .collect();
    OWED_RELEASE.lock_recover().extend(live);
}

/// Release a ride whose run ended after its install moved, under the install
/// now open, so the next drain looks on the target before it sends again.
fn release_after_retired_run(id: &str) {
    let now_ms = crate::persistence::attempts::now_ms();
    let open = crate::persistence::engine_install();
    let released = under(open, |e| e.release_stranded_upload(id, now_ms));
    if let Some(Err(err)) = released {
        log::warn!("veloqrs: [upload] could not release {id} after a clear: {err}");
    }
}

/// One run's hold on a ride between its begin and its outcome. Dropped without
/// landing, a panic among them, it lets its waiters go with nothing to tell.
struct Flight {
    id: String,
    generation: u64,
}

impl Flight {
    /// Begin the ride, and mark it in flight in the same step, so a manual call
    /// refused by this begin always finds the run it was refused for. A ride
    /// with a live entry is never begun again, whatever its row says.
    /// A refusal that closed a ride intervals.icu holds already says so in the
    /// error.
    fn begin(install: u64, id: &str, now_ms: &dyn Fn() -> i64) -> Result<Self, bool> {
        let mut flights = in_flight();
        if flights.contains_key(id) {
            return Err(false);
        }
        let answer = moved_answer(install, id, UploadTransition::Begin, now_ms());
        if !answer.as_ref().is_some_and(|a| a.applied) {
            let held = answer.is_some_and(|a| {
                a.refusal == Some(crate::persistence::ride_uploads::UploadRefusal::AnotherActivity)
            });
            return Err(held);
        }
        let generation = NEXT_GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        flights.insert(
            id.to_string(),
            Run {
                generation,
                waiters: Vec::new(),
            },
        );
        Ok(Self {
            id: id.to_string(),
            generation,
        })
    }

    /// Remove this run's own entry, and nobody else's.
    fn leave(&self) -> Vec<mpsc::Sender<FfiUploadResult>> {
        let waiters = {
            let mut flights = in_flight();
            match flights.get(&self.id) {
                Some(run) if run.generation == self.generation => flights
                    .remove(&self.id)
                    .map(|run| run.waiters)
                    .unwrap_or_default(),
                _ => return Vec::new(),
            }
        };
        let owed = {
            let mut owed = OWED_RELEASE.lock_recover();
            match owed.get(&self.id) {
                Some(generation) if *generation == self.generation => {
                    owed.remove(&self.id).is_some()
                }
                _ => false,
            }
        };
        if owed {
            release_after_retired_run(&self.id);
        }
        waiters
    }

    fn land(self, result: &FfiUploadResult) {
        for waiter in self.leave() {
            let _ = waiter.send(result.clone());
        }
    }
}

impl Drop for Flight {
    fn drop(&mut self) {
        self.leave();
    }
}

/// The outcome of the run that holds the ride, waited for, or when none holds
/// it, what the row says: a ride already uploaded answers so, and anything else
/// was not started by this call.
fn join_or_read(install: u64, id: &str) -> FfiUploadResult {
    let joined = in_flight().get_mut(id).map(|run| {
        let (tx, rx) = mpsc::channel();
        run.waiters.push(tx);
        rx
    });
    if let Some(rx) = joined {
        return rx
            .recv()
            .unwrap_or_else(|_| FfiUploadResult::bare(FfiUploadOutcome::NotStarted));
    }
    let row = under(install, |e| e.get_recording(id))
        .and_then(Result::ok)
        .flatten()
        .filter(|row| row.upload_status == "uploaded");
    let Some(row) = row else {
        return FfiUploadResult::bare(FfiUploadOutcome::NotStarted);
    };
    // A join that closed the upload on a held activity sent nothing, and says so.
    // The join keyed the closure by the key the recording's ride had before it
    // joined, which is the provisional one, and moved the row off it since.
    let provisional = crate::persistence::recordings::provisional_activity_id(id);
    let joined_held = [
        Some(id),
        Some(provisional.as_str()),
        row.engine_activity_id.as_deref(),
    ]
    .into_iter()
    .flatten()
    .fold(false, |held, key| {
        crate::persistence::ride_uploads::take_closed_by_join(key) || held
    });
    if joined_held {
        FfiUploadResult::held()
    } else {
        FfiUploadResult::bare(FfiUploadOutcome::Uploaded)
    }
}

/// What a send of a lift's file leaves to keep: the session, the description
/// the request carries with the notes it was built from, and the count of
/// corrections the file was built at.
struct LiftSent {
    session_id: String,
    description: Option<String>,
    notes: Option<String>,
    revision: i64,
}

/// A strength file's upload description: the summary of the sets its session
/// holds, when the athlete has not switched that off, then the notes. Any other
/// ride, and a strength ride with no finished session behind it, keeps its
/// notes as they are. The row itself is not changed. What the send keeps comes
/// back beside the ride, to be written only once a request actually goes out.
fn with_strength_description(
    install: u64,
    mut ride: FfiRecordingEntry,
) -> (FfiRecordingEntry, Option<LiftSent>) {
    if ride.kind == "manual" || ride.activity_type != "WeightTraining" {
        return (ride, None);
    }
    let Some(key) = ride.engine_activity_id.clone() else {
        return (ride, None);
    };
    let found = under(install, |e| {
        let session = e.finished_strength_session_for(&key).ok().flatten()?;
        let revision = e.strength_file_revision(&key).ok().flatten()?.1;
        let summary = e
            .get_setting(crate::persistence::settings::settings_keys::STRENGTH_SUMMARY)
            .ok()
            .flatten()
            .as_deref()
            != Some("0");
        let unit = e.athlete_weight_unit().ok()?;
        Some((session, revision, summary, unit))
    })
    .flatten();
    let Some((session, revision, summary, unit)) = found else {
        return (ride, None);
    };
    let notes = ride.notes.clone();
    ride.notes = crate::strength::summary::description(&session, summary, notes.as_deref(), unit);
    let sent = LiftSent {
        session_id: session.id,
        description: ride.notes.clone(),
        notes,
        revision,
    };
    (ride, Some(sent))
}

/// Send a begun ride and move it by the transition the answer names.
fn send_and_settle(
    install: u64,
    ride: &FfiRecordingEntry,
    resolution: &Resolution,
    manual_body: Option<ManualEntry>,
    lift: Option<&LiftSent>,
    uplink: &dyn Uplink,
    now_ms: &dyn Fn() -> i64,
) -> FfiUploadResult {
    use FfiUploadOutcome as O;

    let id = ride.id.as_str();
    let install_f = install as f64;
    // Whether the mark was written under the live install.
    let in_doubt =
        |value: bool| match under(install, |e| e.set_recording_upload_in_doubt(id, value)) {
            Some(Ok(())) => true,
            Some(Err(err)) => {
                log::warn!("veloqrs: [upload] could not mark {id}'s attempt: {err}");
                false
            }
            None => false,
        };

    // An earlier attempt may have created the activity without the answer
    // saying so. Posting again would make a second one, so the server is asked
    // first, and a ride it already holds settles as that activity.
    let unsettled = under(install, |e| e.recording_upload_in_doubt(id))
        .and_then(Result::ok)
        .flatten()
        .unwrap_or(true);
    let external_id = external_id_of(install, ride, resolution);
    let can_list = uplink.writes().listing;
    // Whether this call is the one that put a request on the wire.
    let mut sent_here = false;
    let looked = (unsettled && can_list)
        .then(|| uplink.find_landed(ride, manual_body.as_ref(), &external_id));
    let verdict = match &looked {
        Some(found) if found.kind == FfiCallKind::Ok && found.id.is_some() => {
            log::info!("veloqrs: [upload] {id} was already on intervals.icu, not sending it again");
            classify(found)
        }
        // A look that failed sent nothing and settled nothing, so the mark
        // stays and the ride waits as a send that failed the same way would.
        // A refusal of the look says nothing against the ride's own bytes.
        Some(found) if found.kind != FfiCallKind::Ok => match classify(found) {
            Verdict::Rejected(error) => Verdict::Retriable(error),
            verdict => verdict,
        },
        _ => {
            // Written before the request goes out, so an app killed while it
            // is in flight leaves the next attempt looking first. A request
            // is never sent unmarked: a restore or a failed write leaves
            // nothing to look for, and the send could post the ride twice.
            if in_doubt(true) {
                sent_here = true;
                // Kept as the request goes out, never at a look that found the
                // activity: the text on intervals.icu is the one first sent.
                if let Some(lift) = lift {
                    let kept = under(install, |e| {
                        e.record_strength_description_sent(
                            &lift.session_id,
                            lift.description.as_deref(),
                            lift.notes.as_deref(),
                        )
                    });
                    if let Some(Err(err)) = kept {
                        log::warn!("veloqrs: [upload] could not keep the description sent: {err}");
                    }
                }
                let manual_for_look = manual_body.clone();
                let answer = match manual_body {
                    Some(body) => uplink.send_manual(ride, body),
                    None => uplink.send_file(ride, resolution, &external_id),
                };
                // A success with no id says the server took the ride, not which
                // activity it made, so the server is asked before the ride settles.
                // When it names none the ride stays in doubt and the next attempt
                // looks first.
                let mut verdict = classify(&answer);
                let mut named_none = false;
                if verdict == Verdict::Landed(None) && can_list {
                    verdict = match classify(&uplink.find_landed(
                        ride,
                        manual_for_look.as_ref(),
                        &external_id,
                    )) {
                        found @ Verdict::Landed(Some(_)) => found,
                        _ => {
                            named_none = true;
                            Verdict::Retriable(
                                "the server took the ride but named no activity".into(),
                            )
                        }
                    };
                }
                if !named_none && !may_have_landed(&answer) {
                    in_doubt(false);
                }
                verdict
            } else {
                Verdict::Network("the ride could not be marked before it was sent".to_string())
            }
        }
    };

    let outcome = |transition: UploadTransition| moved(install, id, transition, now_ms());
    match verdict {
        Verdict::Landed(upstream_ref) => {
            outcome(UploadTransition::Uploaded {
                install: install_f,
                upstream_ref: upstream_ref.clone(),
            });
            if let Some(upstream_ref) = upstream_ref {
                after_landing(install, ride, &upstream_ref, uplink);
            }
            // The file this request carried is current unless a correction was
            // counted since it was built. A landing found by a look is an
            // earlier request's file, so a correction made after that stays owed.
            if sent_here && let Some(lift) = lift {
                let settled = under(install, |e| {
                    e.settle_strength_file_replacement(&lift.session_id, lift.revision)
                });
                if let Some(Err(err)) = settled {
                    log::warn!("veloqrs: [upload] could not settle the lift's file: {err}");
                }
            }
            // Nothing is deleted here. A 200 says the server took the bytes,
            // not that the activity survived, and until it has been read back
            // the FIT on the device is the only copy of the ride.
            FfiUploadResult::bare(O::Uploaded)
        }
        // The engine saw another athlete's credential and sent nothing.
        Verdict::OtherAthlete => {
            hold_for_its_athlete(install, uplink.signed_in().as_deref());
            FfiUploadResult::bare(O::OtherAthlete)
        }
        Verdict::PermissionBlocked => {
            outcome(UploadTransition::PermissionBlocked { install: install_f });
            notify(Announcement::UploadPermissionRefused);
            FfiUploadResult::bare(O::PermissionBlocked)
        }
        // A refused credential is not the ride's fault, so it waits rather than
        // parking. The sign-out the 401 triggers leaves it for its athlete.
        Verdict::AuthExpired(error) => {
            outcome(UploadTransition::HeldForAuth {
                install: install_f,
                error: error.clone(),
            });
            FfiUploadResult::with(O::AuthExpired, error)
        }
        // The connection failed, which costs the ride no attempt. Whether the
        // request reached intervals.icu is unknown, and the mark written before
        // it went out has the next attempt look for it first.
        Verdict::Network(error) => {
            outcome(UploadTransition::HeldForNetwork {
                install: install_f,
                error: error.clone(),
            });
            FfiUploadResult::with(O::Network, error)
        }
        // The governor's cooldown is the athlete's account being rationed, not
        // a fault in the ride: it waits with its attempts intact.
        Verdict::Deferred(error) => {
            outcome(UploadTransition::HeldForNetwork {
                install: install_f,
                error: error.clone(),
            });
            FfiUploadResult::with(O::Retriable, error)
        }
        Verdict::Retriable(error) => {
            outcome(UploadTransition::Failed {
                install: install_f,
                error: error.clone(),
            });
            FfiUploadResult::with(O::Retriable, error)
        }
        // Retrying the same bytes cannot succeed. The ride parks for the
        // athlete with its file kept.
        Verdict::Rejected(error) => {
            outcome(UploadTransition::Rejected {
                install: install_f,
                error: error.clone(),
            });
            FfiUploadResult::with(O::Rejected, error)
        }
    }
}

/// The writes a landed upload owes, each best effort and each finished by a
/// later sweep when it fails: the provisional row gains the server's id, a
/// strength session's sets come out of its own FIT, and the effort goes up.
fn after_landing(install: u64, ride: &FfiRecordingEntry, upstream_ref: &str, uplink: &dyn Uplink) {
    // Read again: the save attaches the provisional key after it inserts the
    // ride, and the schedule can begin the ride in between.
    let ride = &under(install, |e| e.get_recording_as_sent(&ride.id))
        .and_then(Result::ok)
        .flatten()
        .unwrap_or_else(|| ride.clone());

    // The provisional row keeps its key and gains the server's id. Without it
    // the next sync stores the ride again under the server's own key.
    if let Some(Err(err)) = under(install, |e| e.reconcile_recording_upload(&ride.id)) {
        log::warn!(
            "veloqrs: [upload] could not record the upload of {}: {err}",
            ride.id
        );
    }

    // intervals.icu keeps the sets in the file it was handed, so nothing comes
    // back down the sync for them. A session recorded on the phone already
    // holds them, with the detail the file cannot carry: it takes the id and
    // its sets follow the ride, and the file is not read again.
    let recorded = ride.activity_type == "WeightTraining"
        && ride.engine_activity_id.as_deref().is_some_and(|key| {
            match under(install, |e| e.relink_recorded_session(key, upstream_ref)) {
                Some(Ok(relinked)) => relinked,
                Some(Err(err)) => {
                    log::warn!(
                        "veloqrs: [upload] could not move the strength session of {}: {err}",
                        ride.id
                    );
                    false
                }
                None => false,
            }
        });
    // Sets are stored under the id only while a row holds it: a save that has
    // not yet placed the ride leaves the id with no row, and sets stored then
    // sit under a key nothing reads. The sweep imports them once a row does.
    let id_held = || {
        under(install, |e| {
            crate::persistence::activity::pooled::claiming_key(&e.db, upstream_ref).is_some()
        })
        .unwrap_or(false)
    };
    if ride.activity_type == "WeightTraining" && !recorded && id_held() {
        // The row read again stores the path as the app wrote it, so it
        // resolves against the live documents directory like every other read.
        let imported = recording_file(&ride.fit_path)
            .ok_or_else(|| "the documents directory is not known yet".to_string())
            .and_then(|path| std::fs::read(path).map_err(|e| e.to_string()))
            .and_then(|bytes| {
                crate::objects::strength::import_fit_sets_under(install, upstream_ref, &bytes)
                    .map_err(|e| e.to_string())
            });
        match imported {
            Ok(count) => log::info!(
                "veloqrs: [upload] imported {count} strength sets from {}",
                ride.id
            ),
            Err(err) => log::warn!(
                "veloqrs: [upload] strength set import failed for {}: {err}",
                ride.id
            ),
        }
    }

    // The upload takes no effort field, so it goes up as a second request. A
    // failure leaves the ride owing it, and the sweep retries this request
    // alone: sending the file again would make a second activity.
    if let Some(rpe) = ride
        .rpe
        .filter(|_| !ride.effort_sent() && uplink.writes().effort)
    {
        if uplink
            .send_rpe(ride.athlete_id.as_deref(), upstream_ref, rpe)
            .kind
            == FfiCallKind::Ok
        {
            under(install, |e| e.set_recording_rpe_sent(&ride.id));
        } else {
            log::warn!(
                "veloqrs: [upload] could not set the effort of {}, the sweep retries it",
                ride.id
            );
        }
    }
}

/// Upload every due ride in the order it was recorded, until one answers an
/// outcome the rest would meet too. Each ride is attempted once per drain, so
/// a row a refused write left pending cannot be sent twice in a row.
pub(crate) fn drain(uplink: &dyn Uplink, now_ms: &dyn Fn() -> i64) {
    let install = crate::persistence::engine_install();
    let started_at = now_ms();
    let mut attempted = HashSet::new();
    let mut outcomes = Vec::new();
    while let Some(next) = under(install, |e| e.next_pending_recording(now_ms()))
        .and_then(Result::ok)
        .flatten()
    {
        if !attempted.insert(next.id.clone()) {
            break;
        }
        let result = upload_ride_under(install, &next.id, false, uplink, now_ms);
        notify(Announcement::RecordingsChanged);
        outcomes.push(result.outcome);
        if !result.outcome.drain_continues() {
            break;
        }
    }
    if !outcomes.is_empty() {
        let _ = under(install, |e| record_drain_run(&e.db, started_at, &outcomes));
    }
}

/// Record a drain that sent the recordings `outcomes` lists, in order: those
/// that landed, those parked for good, what stopped it, and the recordings
/// still pending after it.
pub(crate) fn record_drain_run(
    conn: &rusqlite::Connection,
    started_at: i64,
    outcomes: &[FfiUploadOutcome],
) {
    use crate::persistence::job_failures::FfiJobFailureReason as Reason;
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_job_run,
    };
    let count = |wanted: &[FfiUploadOutcome]| {
        u32::try_from(outcomes.iter().filter(|o| wanted.contains(o)).count()).unwrap_or(u32::MAX)
    };
    let uploaded = count(&[FfiUploadOutcome::Uploaded]);
    let parked = count(&[FfiUploadOutcome::Rejected, FfiUploadOutcome::Missing]);
    let stopped_by = outcomes.last().copied().filter(|o| !o.drain_continues());
    let ended_because = match stopped_by {
        None => {
            if parked > 0 {
                FfiRunEnd::OutOfReach
            } else {
                FfiRunEnd::Finished
            }
        }
        Some(FfiUploadOutcome::PermissionBlocked | FfiUploadOutcome::AuthExpired) => {
            FfiRunEnd::error(Reason::SignInExpired)
        }
        Some(FfiUploadOutcome::Retriable) => FfiRunEnd::ServerWait,
        Some(FfiUploadOutcome::Network) => FfiRunEnd::Offline,
        Some(FfiUploadOutcome::OtherAthlete) => FfiRunEnd::OutOfReach,
        Some(_) => FfiRunEnd::Stopped,
    };
    let outcome = match (stopped_by, parked) {
        (None, 0) => RunOutcome::Complete,
        (None, _) => RunOutcome::Partial,
        (Some(FfiUploadOutcome::Retriable | FfiUploadOutcome::Network), _) => RunOutcome::Deferred,
        (Some(FfiUploadOutcome::NotStarted), _) => RunOutcome::Stopped,
        (Some(_), _) => RunOutcome::Failed,
    };
    let left = crate::persistence::recordings::pooled::pending_count(conn).ok();
    record_job_run(
        conn,
        &JobRun {
            job: BackgroundJob::RecordingUpload,
            finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
            outcome,
            handled: u32::try_from(outcomes.len()).unwrap_or(u32::MAX),
            added: uploaded,
            changed: 0,
            retired: 0,
            failed: parked + u32::from(outcome == RunOutcome::Failed),
            ended_because: Some(ended_because),
            left,
        },
        Some(started_at),
    );
}

/// What the server's read-back of a landed upload says about it.
#[derive(Debug, PartialEq)]
enum ReadBack {
    Present,
    /// The server's own 404, and nothing else.
    Gone,
    /// A network failure, a refused credential, a 500: not an answer, and the
    /// ride keeps its files.
    Unknown,
}

fn read_back_verdict(answer: &FfiCallOutcome) -> ReadBack {
    match (answer.kind, answer.status) {
        (FfiCallKind::Ok, _) => ReadBack::Present,
        (_, Some(404)) => ReadBack::Gone,
        _ => ReadBack::Unknown,
    }
}

/// Finish what the uploads could not in the moment, under the install open
/// when it starts, in the order each step depends on the last: the provisional
/// row takes the server's id, an owed effort goes up, and a landed ride is read
/// back and, once intervals.icu has it and it owes nothing, deleted with its
/// files. A 200 from the upload says the server took the bytes, not that the
/// activity survived, so until it reads back the device's copy is the only one.
///
/// Answers whether it left work owed for a later sweep: an effort the server
/// refused, a read-back it did not answer, a Garmin offer or a reconcile that
/// could not be written.
pub(crate) fn sweep(uplink: &dyn Uplink, now_ms: &dyn Fn() -> i64) -> bool {
    let install = crate::persistence::engine_install();
    let mut owed = false;
    // Before the drain: an entry an earlier build kept as a file becomes a row.
    if let Some(Err(err)) = under(install, |e| e.adopt_manual_files()) {
        log::warn!("veloqrs: [upload] could not adopt manual entry files: {err}");
        owed = true;
    }
    let mut changed = reconcile_landed(install, &mut owed);
    // Read once: the requests below go under the credential held, so only that
    // athlete's rides are asked about, and with nobody signed in there is
    // nothing to ask with.
    if let Some(athlete) = uplink.signed_in() {
        changed |= offer_garmin_originals(install, &athlete, &mut owed);
        changed |= send_owed_efforts(install, &athlete, uplink, &mut owed);
        send_owed_replacements(install, &athlete, uplink, now_ms, &mut owed);
        changed |= confirm_landed(install, &athlete, uplink, now_ms, &mut owed);
    }
    if changed {
        notify(Announcement::RecordingsChanged);
    }
    owed
}

/// Queue the Garmin originals the upload owes, under the athlete signed in,
/// for those whose original is still kept, as a pending upload row of the
/// ride and nothing else. One without its file stays a complete local row and
/// is not offered. True when a row was queued; an offer that could not be
/// written sets `owed`.
pub(crate) fn offer_garmin_originals(install: u64, athlete: &str, owed: &mut bool) -> bool {
    let offers = match under(install, |e| e.garmin_uploads_owed()) {
        Some(Ok(offers)) => offers,
        Some(Err(_)) => {
            *owed = true;
            Vec::new()
        }
        None => Vec::new(),
    };
    let mut queued = false;
    for offer in offers {
        if !matches!(
            under(install, |e| original_of(&e.db, &offer.key)),
            Some(Ok(Some(_)))
        ) {
            continue;
        }
        let upload = RideUpload::new(
            &UploadKey::new(&offer.key, INTERVALS, athlete),
            UploadStatus::Pending.as_str(),
        );
        // A closed engine is not owed work: the next start's sweep finds the
        // offer again, as it does for a reconcile.
        match under(install, |e| ride_uploads::open(&e.db, &upload)) {
            Some(Ok(written)) => queued |= written,
            Some(Err(_)) => *owed = true,
            None => {}
        }
    }
    queued
}

/// Send intervals.icu the file of every lift recorded on the phone that a
/// correction changed after its upload landed, in place of the file it holds,
/// and settle each one that lands. The file is written beside the recordings
/// for the request and removed after it. Only the lifts that landed under
/// `athlete` are sent. A 404 settles the debt, any other refusal parks the
/// lift with its reason, and an answer that is no verdict on the file waits
/// longer after each try; a lift waiting sets `owed`.
fn send_owed_replacements(
    install: u64,
    athlete: &str,
    uplink: &dyn Uplink,
    now_ms: &dyn Fn() -> i64,
    owed: &mut bool,
) {
    if !uplink.writes().replace_file {
        return;
    }
    let replacements = match under(install, |e| {
        e.owed_strength_file_replacements(athlete, now_ms())
    }) {
        Some(Ok(replacements)) => replacements,
        Some(Err(err)) => {
            *owed = true;
            log::warn!("veloqrs: [upload] could not read the owed file replacements: {err}");
            return;
        }
        None => return,
    };
    if replacements.is_empty() {
        // None is due, but one may be waiting out a failed try: the schedule
        // sweeps again only while the sweep says work is owed.
        match under(install, |e| e.strength_file_replacement_waiting(athlete)) {
            Some(Ok(waiting)) => *owed |= waiting,
            Some(Err(err)) => {
                *owed = true;
                log::warn!("veloqrs: [upload] could not read the waiting replacements: {err}");
            }
            None => {}
        }
        return;
    }
    let Some(dir) = recording_file(RECORDINGS_DIR) else {
        *owed = true;
        return;
    };
    for replacement in replacements {
        let path = dir.join(format!("replace-{}.fit", replacement.session_id));
        let staged =
            std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&path, &replacement.fit));
        if let Err(err) = staged {
            *owed = true;
            log::warn!(
                "veloqrs: [upload] could not stage the new file of {}: {err}",
                replacement.intervals_id
            );
            continue;
        }
        let filename = format!("{}.fit", replacement.intervals_id);
        let answer = uplink.replace_file(&replacement.intervals_id, &path, &filename);
        if let Err(err) = std::fs::remove_file(&path)
            && err.kind() != std::io::ErrorKind::NotFound
        {
            log::warn!(
                "veloqrs: [upload] could not delete {}: {err}",
                path.display()
            );
        }
        let mut fate = replacement_fate(&answer);
        if fate == ReplacementFate::Settled
            && answer.status != Some(404)
            && !refresh_description(install, uplink, &replacement)
        {
            fate = ReplacementFate::Wait(None);
        }
        let recorded = under(install, |e| match &fate {
            ReplacementFate::Settled => e
                .settle_strength_file_replacement(&replacement.session_id, replacement.revision)
                .map(|_| ()),
            ReplacementFate::Parked(reason) => e
                .park_strength_file_replacement(
                    &replacement.session_id,
                    replacement.revision,
                    reason,
                )
                .map(|_| ()),
            ReplacementFate::Wait(until_ms) => e
                .defer_strength_file_replacement(
                    &replacement.session_id,
                    replacement.revision,
                    |attempts| replacement_retry_at(now_ms(), attempts, *until_ms),
                )
                .map(|_| ()),
        });
        if !matches!(recorded, Some(Ok(()))) {
            *owed = true;
        } else if matches!(fate, ReplacementFate::Wait(_)) {
            *owed = true;
            log::warn!(
                "veloqrs: [upload] could not replace the file of {}, it is sent again later",
                replacement.intervals_id
            );
        }
    }
}

/// After a lift's file landed, put its new sets summary into the description
/// there, when intervals.icu still holds the text Veloq sent. A description the
/// athlete or intervals.icu changed since is theirs and is left alone. False
/// when the description could not be read or written, so the replacement is
/// tried again.
fn refresh_description(
    install: u64,
    uplink: &dyn Uplink,
    replacement: &crate::persistence::strength_sessions::OwedFileReplacement,
) -> bool {
    if !uplink.writes().description {
        return true;
    }
    let planned = under(install, |e| -> rusqlite::Result<Option<(String, String)>> {
        let Some((sent, notes)) = e.strength_description_sent(&replacement.session_id)? else {
            return Ok(None);
        };
        let Some(session) = e.finished_strength_session_by_id(&replacement.session_id)? else {
            return Ok(None);
        };
        let summary = e
            .get_setting(crate::persistence::settings::settings_keys::STRENGTH_SUMMARY)?
            .as_deref()
            != Some("0");
        let unit = e.athlete_weight_unit()?;
        let new = crate::strength::summary::description(&session, summary, notes.as_deref(), unit);
        Ok(new.filter(|new| *new != sent).map(|new| (sent, new)))
    });
    let (sent, new) = match planned {
        Some(Ok(Some(planned))) => planned,
        Some(Ok(None)) | None => return true,
        Some(Err(err)) => {
            log::warn!("veloqrs: [upload] could not plan the new description: {err}");
            return false;
        }
    };
    match uplink.read_description(&replacement.intervals_id) {
        Ok(held) if held.as_deref() == Some(sent.as_str()) => {}
        Ok(_) => return true,
        Err(_) => return false,
    }
    if uplink
        .send_description(&replacement.intervals_id, &new)
        .kind
        != FfiCallKind::Ok
    {
        return false;
    }
    let kept = under(install, |e| {
        let notes = e
            .strength_description_sent(&replacement.session_id)
            .ok()
            .flatten()
            .and_then(|(_, notes)| notes);
        e.record_strength_description_sent(&replacement.session_id, Some(&new), notes.as_deref())
    });
    if let Some(Err(err)) = kept {
        log::warn!("veloqrs: [upload] could not keep the description sent: {err}");
    }
    true
}

/// What a replacement's answer means for the debt.
#[derive(Debug, PartialEq)]
enum ReplacementFate {
    /// It landed, or the activity is gone from intervals.icu: nothing is owed.
    Settled,
    /// A refusal retrying cannot change: the reason the lift shows.
    Parked(String),
    /// No verdict on the file: sent again later, not before the time the
    /// answer named, when it named one.
    Wait(Option<i64>),
}

fn replacement_fate(answer: &FfiCallOutcome) -> ReplacementFate {
    if answer.status == Some(404) {
        return ReplacementFate::Settled;
    }
    match classify(answer) {
        Verdict::Landed(_) => ReplacementFate::Settled,
        Verdict::PermissionBlocked => ReplacementFate::Parked(
            "intervals.icu does not let Veloq write to this activity".to_string(),
        ),
        Verdict::OtherAthlete => {
            ReplacementFate::Parked("the activity belongs to another account".to_string())
        }
        Verdict::Rejected(reason) => ReplacementFate::Parked(reason),
        Verdict::AuthExpired(_)
        | Verdict::Network(_)
        | Verdict::Deferred(_)
        | Verdict::Retriable(_) => ReplacementFate::Wait(answer.retry_at_ms.map(|ms| ms as i64)),
    }
}

/// The first wait after a failed replacement, doubled with each try.
const REPLACEMENT_WAIT_MS: i64 = 5 * 60_000;
/// The longest a replacement waits between tries.
const REPLACEMENT_WAIT_CAP_MS: i64 = 6 * 3_600_000;

/// When a replacement tried `attempts` times may be sent again.
fn replacement_retry_at(now_ms: i64, attempts: i64, named_ms: Option<i64>) -> i64 {
    let doublings = u32::try_from(attempts.saturating_sub(1))
        .unwrap_or(u32::MAX)
        .min(16);
    let wait = REPLACEMENT_WAIT_MS
        .saturating_mul(1_i64 << doublings)
        .min(REPLACEMENT_WAIT_CAP_MS);
    (now_ms + wait).max(named_ms.unwrap_or(0))
}

/// Every recording as its upload sends it: the athlete each names is the
/// account its upload goes to.
fn rows(install: u64) -> Vec<FfiRecordingEntry> {
    under(install, |e| e.list_recordings_as_sent())
        .and_then(Result::ok)
        .unwrap_or_default()
}

/// Whether the ride is one the signed-in athlete may settle: their own, or an
/// unstamped one from before the stamp existed.
fn settled_by(ride: &FfiRecordingEntry, athlete: &str) -> bool {
    ride.athlete_id
        .as_deref()
        .is_none_or(|owner| owner == athlete)
}

/// Write the server's id onto every provisional row a landed upload could not
/// reach, an engine closed at the moment of the upload being the case this is
/// for.
fn reconcile_landed(install: u64, owed: &mut bool) -> bool {
    let mut changed = false;
    for ride in rows(install) {
        match under(install, |e| e.reconcile_recording_upload(&ride.id)) {
            Some(Ok(reconciled)) => changed |= reconciled,
            Some(Err(err)) => {
                *owed = true;
                log::warn!(
                    "veloqrs: [upload] could not record the upload of {}: {err}",
                    ride.id
                );
            }
            None => return changed,
        }
    }
    changed
}

/// Send every effort a landed upload could not, as its own request: the
/// upload already landed, and sending the file again would make a second
/// activity. An effort the server refuses sets `owed`.
fn send_owed_efforts(install: u64, athlete: &str, uplink: &dyn Uplink, owed: &mut bool) -> bool {
    let mut changed = false;
    if !uplink.writes().effort {
        return changed;
    }
    for ride in rows(install) {
        if ride.upload_status != "uploaded"
            || ride.effort_sent()
            || ride.athlete_id.as_deref() != Some(athlete)
        {
            continue;
        }
        let (Some(upstream_ref), Some(rpe)) = (ride.intervals_ref(), ride.rpe) else {
            continue;
        };
        if uplink
            .send_rpe(ride.athlete_id.as_deref(), upstream_ref, rpe)
            .kind
            != FfiCallKind::Ok
        {
            *owed = true;
            log::warn!(
                "veloqrs: [upload] could not set the effort of {}, the next sweep retries it",
                ride.id
            );
            continue;
        }
        if let Some(Ok(())) = under(install, |e| e.set_recording_rpe_sent(&ride.id)) {
            changed = true;
        }
    }
    changed
}

/// Read every landed upload back. One the server has, owing nothing, is
/// confirmed, and its recording is deleted with its files once no upload of
/// its ride is left unconfirmed; one it answers 404 for parks with its files
/// kept; anything else is not an answer and waits for the next sweep.
///
/// A ride whose provisional row has not taken the server's id is left until
/// it has, since deleting the recording would lose the only record of the
/// reconcile still owed. One still owing its effort is read back, so a
/// vanished upload parks, but never confirmed: the effort lives only on its
/// row. A confirmed upload is not read back again, and its recording stays
/// while the ride is owed to another target.
fn confirm_landed(
    install: u64,
    athlete: &str,
    uplink: &dyn Uplink,
    now_ms: &dyn Fn() -> i64,
    owed: &mut bool,
) -> bool {
    let mut changed = false;
    let writes = uplink.writes();
    if !writes.read_back {
        return changed;
    }
    for ride in rows(install) {
        if ride.upload_status != "uploaded"
            || !settled_by(&ride, athlete)
            || (ride.engine_activity_id.is_some() && !ride.linked())
        {
            continue;
        }
        let Some(upstream_ref) = ride.intervals_ref() else {
            continue;
        };
        let confirm = || match under(install, |e| e.confirm_recording_upload(&ride.id, now_ms())) {
            Some(Ok(may_go)) => may_go,
            Some(Err(err)) => {
                log::warn!(
                    "veloqrs: [upload] could not confirm the upload of {}: {err}",
                    ride.id
                );
                false
            }
            None => false,
        };
        let owes_effort = writes.effort && ride.rpe.is_some() && !ride.effort_sent();
        if let Some(Ok(true)) = under(install, |e| e.recording_upload_confirmed(&ride.id)) {
            // A join confirms the upload without reading anything back, and the
            // effort request is its own, so the row stays while the effort is
            // unsent.
            if !owes_effort && confirm() {
                changed |= delete_confirmed(install, &ride);
            }
            continue;
        }
        match read_back_verdict(&uplink.read_back(Some(athlete), upstream_ref)) {
            ReadBack::Present if owes_effort => {}
            ReadBack::Present => {
                if confirm() {
                    changed |= delete_confirmed(install, &ride);
                }
            }
            ReadBack::Gone => {
                let rejected = UploadTransition::Rejected {
                    install: install as f64,
                    error: "intervals.icu no longer has this activity".to_string(),
                };
                if moved(install, &ride.id, rejected, now_ms()) {
                    log::warn!(
                        "veloqrs: [upload] {upstream_ref} is not on intervals.icu, keeping {}",
                        ride.id
                    );
                    changed = true;
                }
            }
            ReadBack::Unknown => *owed = true,
        }
    }
    changed
}

/// Delete a confirmed ride's recording, if it has one, and then the files its
/// row named. The row goes first: a file left behind by a failed removal is an
/// orphan, while a row left pointing at a deleted file would read as a ride
/// whose FIT went missing.
///
/// A Garmin file kept for the ride stays: every Garmin activity keeps its
/// original, as the intervals.icu pass keeps every one it serves.
fn delete_confirmed(install: u64, ride: &FfiRecordingEntry) -> bool {
    match under(install, |e| e.delete_recording(&ride.id)) {
        Some(Ok(_)) => {}
        Some(Err(err)) => {
            log::warn!(
                "veloqrs: [upload] could not delete recording {}: {err}",
                ride.id
            );
            return false;
        }
        None => return false,
    }
    for stored in std::iter::once(ride.fit_path.as_str()).chain(ride.streams_path.as_deref()) {
        let Some(path) = recording_file(stored) else {
            continue;
        };
        if let Err(err) = std::fs::remove_file(&path)
            && err.kind() != std::io::ErrorKind::NotFound
        {
            log::warn!(
                "veloqrs: [upload] could not delete {}: {err}",
                path.display()
            );
        }
    }
    log::info!(
        "veloqrs: [upload] confirmed and deleted recording {}",
        ride.id
    );
    true
}

#[cfg(test)]
#[path = "tests/upload_recording.rs"]
mod tests;
