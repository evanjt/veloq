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
    /// Pair the activity the upload created with the planned workout `event`.
    /// `athlete` is the ride's owner, refused when another account is signed in.
    fn send_pairing(&self, athlete: Option<&str>, upstream_ref: &str, event: i64)
    -> FfiCallOutcome;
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
    /// Look on the target for a lift that overlaps `ride`, which a watch
    /// recorded of the same session. `Ok` with a reference is that lift,
    /// `Ok` with none says the target holds none, and anything else is no
    /// answer.
    fn find_overlapping_lift(&self, ride: &FfiRecordingEntry, wall: (i64, i64)) -> FfiCallOutcome;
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

    fn send_pairing(
        &self,
        athlete: Option<&str>,
        upstream_ref: &str,
        event: i64,
    ) -> FfiCallOutcome {
        crate::runtime::block_on(crate::net::sync::send_activity_pairing(
            athlete.map(str::to_string),
            upstream_ref.to_string(),
            event,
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

    fn find_overlapping_lift(&self, ride: &FfiRecordingEntry, wall: (i64, i64)) -> FfiCallOutcome {
        let (oldest, newest) = search_window(ride, None);
        crate::runtime::block_on(crate::net::sync::find_landed_activity(
            ride.athlete_id.clone(),
            oldest,
            newest,
            move |listed| overlapping_lift(wall, listed),
        ))
    }
}

/// The lift among `listed` that runs over the span `wall` (local start and
/// length, in seconds), which a watch recorded of the session the phone did.
fn overlapping_lift(wall: (i64, i64), listed: &[ListedUpload]) -> Option<String> {
    let (start, length) = wall;
    listed
        .iter()
        .find(|a| {
            a.sport.as_deref() == Some("WeightTraining")
                && a.start_local
                    .as_deref()
                    .and_then(|at| {
                        chrono::NaiveDateTime::parse_from_str(at.get(..19)?, "%Y-%m-%dT%H:%M:%S")
                            .ok()
                    })
                    .map(|at| at.and_utc().timestamp())
                    .is_some_and(|at| {
                        at >= start - crate::persistence::ride_identity::START_TOLERANCE_SECS
                            && at <= start + length
                    })
        })
        .map(|a| a.upstream_ref.clone())
}

mod naming;
pub(crate) use naming::*;

mod files;
pub(crate) use files::*;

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
/// for it, from the review save, Upload now or the ride's page: a parked ride
/// is requeued first, and its backoff does not apply. A ride no recording
/// names is queued from its kept original first, once intervals.icu no longer
/// holds it.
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

    let signed_in = uplink.signed_in();
    let asked = match (manual, signed_in.as_deref()) {
        (true, Some(athlete)) => under(install, |e| e.ride_asked_for(id, athlete))
            .and_then(Result::ok)
            .unwrap_or_else(|| id.to_string()),
        _ => id.to_string(),
    };
    let id = asked.as_str();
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
    let owner = match ride.athlete_id.as_deref() {
        None if manual => signed_in.as_deref(),
        owned => owned,
    };
    if owner.is_none() || owner != signed_in.as_deref() {
        hold_for_its_athlete(install, signed_in.as_deref());
        return FfiUploadResult::bare(O::OtherAthlete);
    }

    if let Some(result) = hold_gate(install, &ride, manual, uplink, now_ms) {
        return result;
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

/// What a lift a watch followed owes before its own file goes up: its wait for
/// the watch's copy. `None` says to go on and send. The athlete's own word
/// skips the wait. When the wait has ended, intervals.icu is asked once for a
/// lift over the same span: one there is the watch's, so the upload closes
/// under it and nothing is sent. With none there the wait lapsed, and the
/// lifts that follow go at once until a copy next arrives.
fn hold_gate(
    install: u64,
    ride: &FfiRecordingEntry,
    manual: bool,
    uplink: &dyn Uplink,
    now_ms: &dyn Fn() -> i64,
) -> Option<FfiUploadResult> {
    use FfiUploadOutcome as O;

    let key = ride
        .engine_activity_id
        .clone()
        .unwrap_or_else(|| crate::persistence::recordings::provisional_activity_id(&ride.id));
    let until = under(install, |e| {
        crate::persistence::ride_uploads::hold_until(&e.db, &key)
    })
    .and_then(Result::ok)
    .flatten()?;
    if manual {
        under(install, |e| {
            crate::persistence::ride_uploads::clear_hold(&e.db, &key)
        });
        return None;
    }
    if now_ms() < until {
        return Some(FfiUploadResult::bare(O::NotStarted));
    }
    if !uplink.writes().listing {
        under(install, |e| settle_lapse(e, &key));
        return None;
    }
    let wall = under(install, |e| {
        e.db.query_row(
            "SELECT start_local, elapsed_secs FROM ride_identity WHERE activity_id = ?1",
            [&key],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
        )
        .ok()
    })
    .flatten()
    .unwrap_or((
        (ride.start_time / 1000.0) as i64,
        ride.duration_seconds as i64,
    ));
    let found = uplink.find_overlapping_lift(ride, wall);
    if found.kind != FfiCallKind::Ok {
        return Some(FfiUploadResult::with(
            O::Network,
            "the watch's copy could not be looked for".to_string(),
        ));
    }
    match found.id {
        Some(held) => {
            let closed = under(install, |e| {
                crate::persistence::ride_uploads::close_as_held(&e.db, &key, &held, now_ms())
            });
            if !matches!(closed, Some(Ok(true))) {
                return Some(FfiUploadResult::bare(O::NotStarted));
            }
            Some(FfiUploadResult::held())
        }
        None => {
            under(install, |e| settle_lapse(e, &key));
            None
        }
    }
}

/// Note that the wait ended with no copy: the upload goes now and so do the
/// lifts after it, until a copy arrives.
fn settle_lapse(e: &crate::persistence::PersistentEngine, key: &str) {
    let _ = crate::persistence::ride_uploads::clear_hold(&e.db, key);
    let _ = crate::persistence::ride_uploads::set_hold_lapsed(&e.db, true);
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
    // A file carries the planned workout in its request. A manual create does not.
    let by_file = manual_body.is_none();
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
                after_landing(install, ride, &upstream_ref, uplink, by_file);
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
/// strength session's sets come out of its own FIT, the pairing and the effort
/// go up.
fn after_landing(
    install: u64,
    ride: &FfiRecordingEntry,
    upstream_ref: &str,
    uplink: &dyn Uplink,
    by_file: bool,
) {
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

    pair_landed(install, ride, upstream_ref, uplink, by_file);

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

/// The planned workout a ride pairs with, when it names one. intervals.icu has
/// no event 0, and the upload leaves such a field out.
fn planned_event(ride: &FfiRecordingEntry) -> Option<i64> {
    ride.paired_event_id
        .map(crate::ffi_types::int_from_wire)
        .filter(|event| *event != 0)
}

/// Whether intervals.icu has the ride's pairing. A row that cannot be read
/// reads as not sent, and the request is made again, which the server takes as
/// it is.
fn pairing_sent(install: u64, id: &str) -> bool {
    matches!(
        under(install, |e| e.recording_pairing_sent(id)),
        Some(Ok(true))
    )
}

/// Mark the ride's pairing as sent on the target, and answer whether the mark
/// was written. A failure leaves the pairing owed.
fn mark_paired(install: u64, id: &str) -> bool {
    match under(install, |e| e.set_recording_paired_sent(id)) {
        Some(Ok(())) => true,
        Some(Err(err)) => {
            log::warn!("veloqrs: [upload] could not record the pairing of {id}: {err}");
            false
        }
        None => false,
    }
}

/// Pair the activity a landed upload created with the ride's planned workout.
/// A file carried the pairing in its request, so the target already has it. A
/// manual create does not, so the pairing goes up as its own request, and a
/// refusal leaves the ride owing it for the sweep: the upload itself landed.
fn pair_landed(
    install: u64,
    ride: &FfiRecordingEntry,
    upstream_ref: &str,
    uplink: &dyn Uplink,
    by_file: bool,
) {
    let Some(event) = planned_event(ride) else {
        return;
    };
    if by_file {
        mark_paired(install, &ride.id);
    } else if uplink.writes().pairing {
        if uplink
            .send_pairing(ride.athlete_id.as_deref(), upstream_ref, event)
            .kind
            == FfiCallKind::Ok
        {
            mark_paired(install, &ride.id);
        } else {
            log::warn!(
                "veloqrs: [upload] could not pair {}, the sweep retries it",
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
    let mut stopped = false;
    while let Some(next) = under(install, |e| e.next_pending_recording(now_ms()))
        .and_then(Result::ok)
        .flatten()
    {
        if !attempted.insert(next.id.clone()) {
            break;
        }
        let result = upload_ride_under(install, &next.id, false, uplink, now_ms);
        notify(Announcement::RecordingsChanged);
        outcomes.push((next.id.clone(), result.outcome));
        if !result.outcome.drain_continues() {
            break;
        }
        if super::upload_schedule::cancelled() {
            stopped = true;
            break;
        }
    }
    if !stopped {
        // A cancel that arrived with nothing left to stop leaves no hold on
        // the recordings saved after it.
        super::upload_schedule::forget_cancel();
    }
    if !outcomes.is_empty() {
        let _ = under(install, |e| {
            record_drain_run(&e.db, started_at, &outcomes, stopped)
        });
    }
}

/// Record a drain that sent the recordings `outcomes` lists, in order: those
/// that landed, those parked for good, what stopped it, and the recordings
/// still pending after it. Each recording is named with how it ended. A drain
/// the athlete `stopped` after the file in flight ends as stopped, whatever
/// that file's own outcome.
pub(crate) fn record_drain_run(
    conn: &rusqlite::Connection,
    started_at: i64,
    sent: &[(String, FfiUploadOutcome)],
    stopped: bool,
) {
    use crate::persistence::job_failures::FfiJobFailureReason as Reason;
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemKind, RunItemRole, RunOutcome,
        record_job_run_items,
    };
    let outcomes: Vec<FfiUploadOutcome> = sent.iter().map(|(_, outcome)| *outcome).collect();
    let items: Vec<RunItem> = sent
        .iter()
        .map(|(id, outcome)| {
            let item = |role| RunItem::new(role, RunItemKind::Recording, id.as_str());
            match outcome {
                FfiUploadOutcome::Uploaded => item(RunItemRole::Added),
                FfiUploadOutcome::Rejected | FfiUploadOutcome::Missing => {
                    item(RunItemRole::Failed).with_reason(FfiRunEnd::OutOfReach.token())
                }
                FfiUploadOutcome::PermissionBlocked | FfiUploadOutcome::AuthExpired => {
                    item(RunItemRole::Skipped)
                        .with_reason(FfiRunEnd::error(Reason::SignInExpired).token())
                }
                FfiUploadOutcome::Retriable => {
                    item(RunItemRole::Skipped).with_reason(FfiRunEnd::ServerWait.token())
                }
                FfiUploadOutcome::Network => {
                    item(RunItemRole::Skipped).with_reason(FfiRunEnd::Offline.token())
                }
                FfiUploadOutcome::OtherAthlete => {
                    item(RunItemRole::Skipped).with_reason(FfiRunEnd::OutOfReach.token())
                }
                FfiUploadOutcome::NotStarted => {
                    item(RunItemRole::Skipped).with_reason(FfiRunEnd::Stopped.token())
                }
            }
        })
        .collect();
    let count = |wanted: &[FfiUploadOutcome]| {
        u32::try_from(outcomes.iter().filter(|o| wanted.contains(o)).count()).unwrap_or(u32::MAX)
    };
    let uploaded = count(&[FfiUploadOutcome::Uploaded]);
    let parked = count(&[FfiUploadOutcome::Rejected, FfiUploadOutcome::Missing]);
    let stopped_by = outcomes.last().copied().filter(|o| !o.drain_continues());
    let ended_because = match stopped_by {
        None if stopped => FfiRunEnd::Stopped,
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
        (None, _) if stopped => RunOutcome::Stopped,
        (None, 0) => RunOutcome::Complete,
        (None, _) => RunOutcome::Partial,
        (Some(FfiUploadOutcome::Retriable | FfiUploadOutcome::Network), _) => RunOutcome::Deferred,
        (Some(FfiUploadOutcome::NotStarted), _) => RunOutcome::Stopped,
        (Some(_), _) => RunOutcome::Failed,
    };
    let left = crate::persistence::recordings::pooled::pending_count(conn).ok();
    record_job_run_items(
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
        &items,
    );
}

mod owed;
pub(crate) use owed::*;

#[cfg(test)]
#[path = "tests/upload_recording.rs"]
mod tests;
