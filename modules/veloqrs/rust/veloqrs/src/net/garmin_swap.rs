//! Swapping Garmin's own file into an activity intervals.icu imported from
//! Garmin, one activity at a time, and putting intervals.icu's file back.
//!
//! intervals.icu's copy of a Garmin ride holds the same records as the
//! original but drops fields Garmin writes. The athlete asks for the swap on
//! one activity; nothing here runs on its own and nothing is deleted.
//!
//! The write goes only to an activity whose `external_id` is exactly the
//! Garmin id and whose source is Garmin's import. Before the file is replaced
//! the file intervals.icu holds is kept on the device, so every swap can be
//! undone the same way, and after it the file is read back and compared with
//! what was sent.

use std::path::{Path, PathBuf};

use crate::net::sync::{FfiCallKind, FfiCallOutcome};
use crate::net::upload_recording::{Verdict, classify, may_have_landed};
use crate::observer::{Announcement, notify};
use crate::persistence::origin::{garmin_import_id_or_linked, is_garmin_import_source};

/// The directory under the documents directory the previous files sit in.
const SWAP_DIR: &str = "garmin-swap";

/// Whether the athlete is offered the swap, or an undo, on an activity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiSwapState {
    /// Nothing is offered: no Garmin key, or not Garmin's import.
    Hidden = 1,
    /// Garmin's original holds more than intervals.icu's copy.
    Available = 2,
    /// A swap was made and intervals.icu's earlier file is kept to restore.
    Undoable = 3,
    /// A Garmin import that has not been compared yet. Opening it downloads
    /// nothing, the athlete asks for the check.
    Checkable = 4,
    /// The check found nothing more in Garmin's file.
    Unchanged = 5,
    /// A held-back import Garmin's original can fill. The write keeps no
    /// earlier file, so there is nothing to undo, even where intervals.icu
    /// turns out to serve the activity and the swap would have kept one.
    Fillable = 6,
}

/// What a feed card says about a stub, an activity intervals.icu holds but
/// does not serve. The one judge for the card, beside [`state`] for the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiStubVerdict {
    /// intervals.icu serves the activity.
    NotStub = 1,
    /// A stub of Garmin's import, and a key is connected to fill it.
    GarminUpdatable = 2,
    /// A stub of Garmin's import and no key is connected.
    NoKey = 3,
    /// A stub that is not Garmin's import, so there is nothing to offer.
    OtherSource = 4,
}

/// How a swap or an undo ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiSwapOutcome {
    /// intervals.icu's file is now Garmin's, read back byte for byte.
    Replaced = 1,
    /// intervals.icu already held that file, or Garmin's holds nothing more.
    Unchanged = 2,
    /// intervals.icu does not accept a replacement for this activity. Nothing
    /// changed.
    Refused = 3,
    /// The grant lacks write permission.
    PermissionBlocked = 4,
    /// The credential was refused.
    AuthExpired = 5,
    /// The call failed before or while sending. The earlier file is still the
    /// activity's unless the read-back says otherwise.
    Failed = 6,
    /// The activity is not Garmin's import, so no write is made to it.
    NotEligible = 7,
    /// The file was sent but the read-back differs. Undo restores the earlier
    /// file.
    Mismatch = 8,
    /// Garmin's original could not be fetched: no key, or Garmin refused.
    GarminUnavailable = 9,
    /// intervals.icu's earlier file is back, read back byte for byte.
    Restored = 10,
    /// The connection dropped, so the swap may or may not have gone through.
    /// The earlier file is kept and Undo puts it back.
    InDoubt = 11,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSwapResult {
    pub outcome: FfiSwapOutcome,
    pub detail: Option<String>,
}

impl FfiSwapResult {
    fn bare(outcome: FfiSwapOutcome) -> Self {
        Self {
            outcome,
            detail: None,
        }
    }

    fn with(outcome: FfiSwapOutcome, detail: String) -> Self {
        Self {
            outcome,
            detail: Some(detail),
        }
    }
}

/// What one FIT file says about itself.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
pub struct FfiFitFile {
    pub size_bytes: f64,
    /// The start, in Unix seconds.
    pub start_unix: Option<f64>,
    /// The recording device, from the file's own `file_id`.
    pub device: Option<String>,
    pub record_count: u32,
}

/// What a check found: Garmin's activity that matched, both files, and the
/// fields only Garmin's holds, as `message.field`.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
pub struct FfiGarminMatch {
    pub garmin_id: String,
    pub garmin: FfiFitFile,
    /// intervals.icu's file, or after a swap the earlier file an undo restores.
    pub intervals: FfiFitFile,
    pub missing_fields: Vec<String>,
}

/// What the swap asks of intervals.icu, of Garmin and of the device. The app
/// runs [`Live`]; a test hands in a fake.
pub(crate) trait SwapLink {
    fn has_garmin_key(&self) -> bool;
    /// The id intervals.icu knows the activity by: the stored key itself, or
    /// the intervals.icu id of the holder that names the ride when the key is
    /// a local one. Every request to intervals.icu is made with it.
    fn upstream(&self, id: &str) -> String;
    /// The activity as intervals.icu holds it now, as JSON.
    fn activity_json(&self, id: &str) -> Result<String, FfiCallOutcome>;
    /// The file intervals.icu holds for the activity.
    fn activity_file(&self, id: &str) -> Result<Vec<u8>, FfiCallOutcome>;
    /// Garmin's original FIT, `Err` with the reason when it cannot be had.
    fn garmin_original(&self, garmin_id: i64) -> Result<Vec<u8>, String>;
    /// Replace the activity's file from `path`.
    fn replace(
        &self,
        id: &str,
        path: &Path,
        filename: &str,
        keep_intervals: bool,
    ) -> FfiCallOutcome;
    /// Where the files kept for undo sit, `None` while the app has not said
    /// where its documents directory is.
    fn swap_dir(&self) -> Option<PathBuf>;
    /// Store Garmin's original on the phone as the activity's own, linked to
    /// the intervals.icu activity `stub` describes. Nothing is stored twice.
    fn keep_original(&self, garmin_id: i64, original: &[u8], stub: &str) -> Result<(), String>;
    /// Keep `bytes` as the file intervals.icu serves for the activity now, the
    /// original an export reads. A file kept before is held beside it.
    fn keep_served(&self, id: &str, bytes: &[u8]);
    /// Read the activity from intervals.icu again and store what it serves, so
    /// a body it now serves replaces the stub.
    fn reread(&self, id: &str);
    /// The activity as the phone stores it, as JSON. Reads no network.
    fn stored_json(&self, id: &str) -> Option<String>;
    /// The Garmin id the Garmin holder of the activity's ride names, `None`
    /// when the ride has no such holder. Reads no network.
    fn linked_garmin_id(&self, id: &str) -> Option<i64>;
    /// What a check of the activity found, as [`remember`] wrote it.
    fn remembered(&self, id: &str) -> Option<String>;
    /// Keep what a check found. An empty value forgets it.
    fn remember(&self, id: &str, value: &str);
    /// The finished lift the phone recorded for the activity and how many
    /// corrections its Garmin copy lacks, `None` for an activity with no such
    /// lift. Reads no network.
    fn phone_lift(&self, _id: &str) -> Option<PhoneLift> {
        None
    }
    /// The Garmin copy of the lift holds the sets built at `revision`.
    fn settle_garmin_owed(&self, _id: &str, _revision: i64) {}
    /// The Garmin copy no longer holds the phone's sets: an undo put the
    /// earlier file back.
    fn owe_garmin(&self, _id: &str) {}
}

/// The lift the phone recorded, and what its Garmin copy still lacks.
pub(crate) struct PhoneLift {
    pub session: crate::fit::strength::StrengthSession,
    /// Corrections the Garmin copy lacks, the revision a send settles.
    pub owed: i64,
}

/// Asks intervals.icu for the id it knows an activity by, and the inner link
/// for everything else, which stays on the stored key.
struct Named<'a>(&'a dyn SwapLink);

impl SwapLink for Named<'_> {
    fn has_garmin_key(&self) -> bool {
        self.0.has_garmin_key()
    }
    fn upstream(&self, id: &str) -> String {
        self.0.upstream(id)
    }
    fn activity_json(&self, id: &str) -> Result<String, FfiCallOutcome> {
        self.0.activity_json(&self.0.upstream(id))
    }
    fn activity_file(&self, id: &str) -> Result<Vec<u8>, FfiCallOutcome> {
        self.0.activity_file(&self.0.upstream(id))
    }
    fn garmin_original(&self, garmin_id: i64) -> Result<Vec<u8>, String> {
        self.0.garmin_original(garmin_id)
    }
    fn replace(
        &self,
        id: &str,
        path: &Path,
        filename: &str,
        keep_intervals: bool,
    ) -> FfiCallOutcome {
        self.0
            .replace(&self.0.upstream(id), path, filename, keep_intervals)
    }
    fn swap_dir(&self) -> Option<PathBuf> {
        self.0.swap_dir()
    }
    fn keep_original(&self, garmin_id: i64, original: &[u8], stub: &str) -> Result<(), String> {
        self.0.keep_original(garmin_id, original, stub)
    }
    fn keep_served(&self, id: &str, bytes: &[u8]) {
        self.0.keep_served(id, bytes)
    }
    fn reread(&self, id: &str) {
        self.0.reread(id)
    }
    fn stored_json(&self, id: &str) -> Option<String> {
        self.0.stored_json(id)
    }
    fn linked_garmin_id(&self, id: &str) -> Option<i64> {
        self.0.linked_garmin_id(id)
    }
    fn remembered(&self, id: &str) -> Option<String> {
        self.0.remembered(id)
    }
    fn remember(&self, id: &str, value: &str) {
        self.0.remember(id, value)
    }
    fn phone_lift(&self, id: &str) -> Option<PhoneLift> {
        self.0.phone_lift(id)
    }
    fn settle_garmin_owed(&self, id: &str, revision: i64) {
        self.0.settle_garmin_owed(id, revision)
    }
    fn owe_garmin(&self, id: &str) {
        self.0.owe_garmin(id)
    }
}

/// The link the app runs.
pub(crate) struct Live;

impl SwapLink for Live {
    fn has_garmin_key(&self) -> bool {
        crate::net::garmin_key::GARMIN_KEY.client().is_some()
    }

    fn upstream(&self, id: &str) -> String {
        crate::error::with_reader(|conn| crate::persistence::ride_sources::named_upstream(conn, id))
            .ok()
            .flatten()
            .unwrap_or_else(|| id.to_string())
    }

    fn activity_json(&self, id: &str) -> Result<String, FfiCallOutcome> {
        let (outcome, body) =
            crate::runtime::block_on(crate::net::sync::fetch_activity_json(id.to_string()));
        body.ok_or(outcome)
    }

    fn activity_file(&self, id: &str) -> Result<Vec<u8>, FfiCallOutcome> {
        let (outcome, file) =
            crate::runtime::block_on(crate::net::sync::fetch_activity_file(id.to_string()));
        file.ok_or(outcome)
    }

    fn garmin_original(&self, garmin_id: i64) -> Result<Vec<u8>, String> {
        let client = crate::net::garmin_key::GARMIN_KEY
            .client()
            .ok_or_else(|| "no Garmin key is connected".to_string())?;
        crate::runtime::block_on(async move {
            let (tx, rx) = tokio::sync::oneshot::channel();
            crate::runtime::spawn(async move {
                let _ = tx.send(
                    client
                        .download_original(garmin_id, crate::net::garmin::dispatch())
                        .await,
                );
            });
            rx.await
        })
        .map_err(|_| "the download ended without reporting".to_string())?
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Garmin holds no FIT original for this ride".to_string())
    }

    fn replace(
        &self,
        id: &str,
        path: &Path,
        filename: &str,
        keep_intervals: bool,
    ) -> FfiCallOutcome {
        crate::runtime::block_on(crate::net::sync::replace_activity_file_in_place(
            id.to_string(),
            path.to_string_lossy().into_owned(),
            filename.to_string(),
            keep_intervals,
        ))
    }

    fn swap_dir(&self) -> Option<PathBuf> {
        crate::net::upload_recording::recording_file(SWAP_DIR)
    }

    fn keep_original(&self, garmin_id: i64, original: &[u8], stub: &str) -> Result<(), String> {
        use crate::net::garmin::ingest::{Ingested, ingest_original};
        let record: crate::net::intervals::wire::ActivityRecord =
            serde_json::from_str(stub).map_err(|e| e.to_string())?;
        let listed = crate::push::garmin::listed_from(garmin_id, &record);
        let install = crate::persistence::engine_install();
        // The activity is on intervals.icu already, so the upload never offers it.
        let ingested =
            ingest_original(install, &listed, original, false).map_err(|e| e.to_string())?;
        if matches!(ingested, Ingested::AlreadyStored) {
            let key = crate::persistence::origin::garmin_source_key(garmin_id);
            crate::persistence::with_persistent_engine_for(install, |e| {
                e.link_garmin_original(&key)
            })
            .ok_or_else(|| "the engine closed".to_string())?
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    fn keep_served(&self, id: &str, bytes: &[u8]) {
        let install = crate::persistence::engine_install();
        let now = crate::persistence::attempts::now_ms();
        let kept = crate::persistence::with_persistent_engine_for(install, |engine| {
            crate::persistence::originals::keep_served(
                &engine.db,
                id,
                crate::net::original_backfill::ORIGINAL_SOURCE,
                crate::persistence::originals::format_of(bytes),
                bytes,
                now,
            )
        });
        if !matches!(kept, Some(Ok(()))) {
            log::warn!("veloqrs: [garmin] the swapped file was not kept as the original");
        }
    }

    fn reread(&self, id: &str) {
        let Ok(body) = self.activity_json(&self.upstream(id)) else {
            return;
        };
        let install = crate::persistence::engine_install();
        let stored = crate::persistence::with_persistent_engine_for(install, |engine| {
            crate::push::record_activity_detail(engine, id, &body)
        });
        if !matches!(stored, Some(Ok(_))) {
            log::warn!("veloqrs: [garmin] the activity did not store after the update");
        }
    }

    fn stored_json(&self, id: &str) -> Option<String> {
        crate::error::with_reader(|conn| {
            conn.query_row(
                "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
                [id],
                |row| row.get::<_, String>(0),
            )
            .ok()
        })
        .ok()
        .flatten()
    }

    fn linked_garmin_id(&self, id: &str) -> Option<i64> {
        crate::error::with_reader(|conn| {
            let key = crate::persistence::ride_sources::intervals_holder(conn, id)
                .ok()
                .flatten()
                .unwrap_or_else(|| id.to_string());
            crate::persistence::ride_sources::garmin_id_of(conn, &key)
        })
        .ok()
        .flatten()
    }

    fn remembered(&self, id: &str) -> Option<String> {
        crate::error::with_reader(|conn| {
            crate::persistence::settings::setting_from(conn, &check_key(id))
                .ok()
                .flatten()
        })
        .ok()
        .flatten()
    }

    fn remember(&self, id: &str, value: &str) {
        let key = check_key(id);
        let install = crate::persistence::engine_install();
        let written =
            crate::persistence::with_persistent_engine_for(install, |e| e.set_setting(&key, value));
        if !matches!(written, Some(Ok(()))) {
            log::warn!("veloqrs: [garmin] a check result did not store");
        }
    }

    fn phone_lift(&self, id: &str) -> Option<PhoneLift> {
        crate::error::with_reader(|conn| {
            let key = crate::persistence::ride_sources::intervals_holder(conn, id)
                .ok()
                .flatten()
                .unwrap_or_else(|| id.to_string());
            let session =
                crate::persistence::strength_sessions::finished_session_claiming(conn, &key)
                    .ok()
                    .flatten()?;
            let unit = crate::persistence::strength_sessions::athlete_weight_unit_on(conn).ok()?;
            let owed = crate::persistence::lift_pairing::garmin_owed_of(conn, &key).ok()?;
            Some(PhoneLift {
                session: session.fit_session(unit),
                owed,
            })
        })
        .ok()
        .flatten()
    }

    fn settle_garmin_owed(&self, id: &str, revision: i64) {
        let install = crate::persistence::engine_install();
        let settled = crate::persistence::with_persistent_engine_for(install, |engine| {
            let key = crate::persistence::ride_sources::intervals_holder(&engine.db, id)
                .ok()
                .flatten()
                .unwrap_or_else(|| id.to_string());
            crate::persistence::lift_pairing::settle_garmin_owed(&engine.db, &key, revision)
        });
        if !matches!(settled, Some(Ok(_))) {
            log::warn!("veloqrs: [garmin] the owed state of a lift did not settle");
        }
    }

    fn owe_garmin(&self, id: &str) {
        let install = crate::persistence::engine_install();
        let owed = crate::persistence::with_persistent_engine_for(install, |engine| {
            let key = crate::persistence::ride_sources::intervals_holder(&engine.db, id)
                .ok()
                .flatten()
                .unwrap_or_else(|| id.to_string());
            crate::persistence::lift_pairing::mark_garmin_owed(&engine.db, &key)
        });
        if !matches!(owed, Some(Ok(()))) {
            log::warn!("veloqrs: [garmin] the owed state of a lift did not store");
        }
    }
}

/// The settings prefix a remembered check is stored under. It names files this
/// device kept, so no record carries it and a wipe removes it.
pub(crate) const CHECK_KEY_PREFIX: &str = "garmin_check.";

fn check_key(id: &str) -> String {
    format!("{CHECK_KEY_PREFIX}{id}")
}

/// What an activity's JSON says about whether Garmin's file can be swapped in.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Import {
    garmin_id: i64,
    /// Whether intervals.icu answered an empty stub for the activity.
    held_back: bool,
    /// Whether the athlete has edited the activity's intervals, so a
    /// replacement has to keep them.
    intervals_edited: bool,
    /// When intervals.icu last analysed the activity, which a comparison is
    /// cached against.
    analysed: String,
}

/// What a stored activity body makes of the card: a stub, and whether Garmin's
/// file can fill it. `linked` reads the Garmin id of the ride's Garmin holder,
/// asked only for a Garmin import whose `external_id` names none. A Garmin
/// import with no id from either is `NoKey`, since its source is Garmin and
/// there is nothing to update from.
pub(crate) fn stub_verdict(
    body: &crate::net::intervals::wire::ActivityRecord,
    key_held: bool,
    linked: impl FnOnce() -> Option<i64>,
) -> FfiStubVerdict {
    if !body.is_held_back() {
        return FfiStubVerdict::NotStub;
    }
    let source = body.source.as_deref();
    let id = garmin_import_id_or_linked(source, body.external_id.as_deref(), linked);
    match id {
        Some(_) if key_held => FfiStubVerdict::GarminUpdatable,
        Some(_) => FfiStubVerdict::NoKey,
        None if is_garmin_import_source(source) => FfiStubVerdict::NoKey,
        None => FfiStubVerdict::OtherSource,
    }
}

/// Whether the athlete has edited the activity's intervals, as the activity's
/// JSON says. `None` when the JSON carries no such flag.
fn intervals_edited(value: &serde_json::Value) -> Option<bool> {
    value.get("icu_intervals_edited").and_then(|v| v.as_bool())
}

fn import_of(link: &dyn SwapLink, id: &str, activity_json: &str) -> Option<Import> {
    let value: serde_json::Value = serde_json::from_str(activity_json).ok()?;
    let garmin_id = garmin_import_id_or_linked(
        value.get("source")?.as_str(),
        value.get("external_id")?.as_str(),
        || link.linked_garmin_id(id),
    )?;
    let held_back =
        serde_json::from_value::<crate::net::intervals::wire::ActivityRecord>(value.clone())
            .is_ok_and(|record| record.is_held_back());
    Some(Import {
        garmin_id,
        held_back,
        intervals_edited: intervals_edited(&value).unwrap_or(false),
        analysed: value
            .get("analyzed")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
    })
}

/// Forget what a check of the activity found.
fn forget_comparison(link: &dyn SwapLink, id: &str) {
    link.remember(id, "");
}

/// What a check found, kept against the analysed time it was made at, so an
/// activity is checked once until intervals.icu analyses it again.
#[derive(serde::Serialize, serde::Deserialize)]
struct Remembered {
    analysed: String,
    more: bool,
    found: FfiGarminMatch,
}

fn remembered_value(link: &dyn SwapLink, id: &str) -> Option<Remembered> {
    serde_json::from_str(&link.remembered(id)?).ok()
}

fn remembered_check(link: &dyn SwapLink, id: &str, import: &Import) -> Option<bool> {
    let kept = remembered_value(link, id)?;
    (kept.analysed == import.analysed).then_some(kept.more)
}

fn remember_comparison(link: &dyn SwapLink, id: &str, import: &Import, found: &Comparison) {
    let kept = Remembered {
        analysed: import.analysed.clone(),
        more: found.more,
        found: found.found.clone(),
    };
    if let Ok(value) = serde_json::to_string(&kept) {
        link.remember(id, &value);
    }
}

/// What the last check of the activity found, read from what the phone holds.
/// While a swap can be undone the match is kept whatever intervals.icu has
/// analysed since, because it describes the file Undo restores.
pub(crate) fn matched(link: &dyn SwapLink, id: &str) -> Option<FfiGarminMatch> {
    let kept = remembered_value(link, id)?;
    if previous_file(link, id).is_some_and(|p| p.is_file()) {
        return Some(kept.found);
    }
    let import = import_of(link, id, &link.stored_json(id)?)?;
    (kept.analysed == import.analysed).then_some(kept.found)
}

fn previous_file(link: &dyn SwapLink, id: &str) -> Option<PathBuf> {
    Some(link.swap_dir()?.join(format!("{id}.previous.fit")))
}

/// What is offered on the activity `id`. Reads only what the phone holds:
/// comparing the two files is the athlete's tap, see [`check`].
pub(crate) fn state(link: &dyn SwapLink, id: &str) -> FfiSwapState {
    if previous_file(link, id).is_some_and(|p| p.is_file()) {
        return FfiSwapState::Undoable;
    }
    if !link.has_garmin_key() {
        return FfiSwapState::Hidden;
    }
    let Some(json) = link.stored_json(id) else {
        return FfiSwapState::Hidden;
    };
    let Some(import) = import_of(link, id, &json) else {
        return FfiSwapState::Hidden;
    };
    // A stub has no file to compare, and Garmin's original is what the athlete
    // asks to have in its place.
    if import.held_back {
        return FfiSwapState::Fillable;
    }
    match remembered_check(link, id, &import) {
        Some(true) => FfiSwapState::Available,
        Some(false) => FfiSwapState::Unchanged,
        None => FfiSwapState::Checkable,
    }
}

/// Compare Garmin's original with intervals.icu's file, on the athlete's tap,
/// and keep the answer against the analysed time. A comparison that cannot be
/// made leaves the check on offer. Nothing is written to intervals.icu.
pub(crate) fn check(link: &dyn SwapLink, id: &str) -> FfiSwapState {
    let link = &Named(link);
    if !link.has_garmin_key() {
        return FfiSwapState::Hidden;
    }
    let Ok(json) = link.activity_json(id) else {
        return state(link, id);
    };
    let Some(import) = import_of(link, id, &json) else {
        return FfiSwapState::Hidden;
    };
    if import.held_back {
        return FfiSwapState::Fillable;
    }
    let Some(found) = compare(link, id, &import) else {
        return FfiSwapState::Checkable;
    };
    remember_comparison(link, id, &import, &found);
    if found.more {
        FfiSwapState::Available
    } else {
        FfiSwapState::Unchanged
    }
}

/// What comparing Garmin's original with intervals.icu's file found.
struct Comparison {
    /// Whether the original holds a message or a field the other lacks.
    more: bool,
    found: FfiGarminMatch,
}

fn fit_file(bytes: &[u8], seen: &crate::fit::FitInspection) -> FfiFitFile {
    FfiFitFile {
        size_bytes: bytes.len() as f64,
        start_unix: seen.start_unix.map(|at| at as f64),
        device: seen.device.clone(),
        record_count: seen.record_count,
    }
}

/// Compare the two files, `Err` when either does not decode.
fn compare_files(
    garmin_id: i64,
    original: &[u8],
    current: &[u8],
) -> Result<Comparison, crate::fit::FitParseError> {
    let (garmin, intervals) = (
        crate::fit::inspect(original)?,
        crate::fit::inspect(current)?,
    );
    let missing_fields: Vec<String> = garmin
        .fields
        .difference(&intervals.fields)
        .map(|(kind, field)| {
            if field.is_empty() {
                kind.clone()
            } else {
                format!("{kind}.{field}")
            }
        })
        .collect();
    Ok(Comparison {
        more: original != current && !missing_fields.is_empty(),
        found: FfiGarminMatch {
            garmin_id: garmin_id.to_string(),
            garmin: fit_file(original, &garmin),
            intervals: fit_file(current, &intervals),
            missing_fields,
        },
    })
}

/// Compare Garmin's original with intervals.icu's file, `None` when either
/// cannot be had or read.
fn compare(link: &dyn SwapLink, id: &str, import: &Import) -> Option<Comparison> {
    let original = link.garmin_original(import.garmin_id).ok()?;
    let current = link
        .activity_file(id)
        .ok()
        .filter(|file| !file.is_empty())?;
    compare_files(import.garmin_id, &original, &current).ok()
}

fn outcome_of(verdict: Verdict) -> FfiSwapResult {
    match verdict {
        Verdict::Landed(Some(_)) => FfiSwapResult::bare(FfiSwapOutcome::Replaced),
        Verdict::Landed(None) => FfiSwapResult::bare(FfiSwapOutcome::Unchanged),
        Verdict::PermissionBlocked => FfiSwapResult::bare(FfiSwapOutcome::PermissionBlocked),
        Verdict::AuthExpired(d) => FfiSwapResult::with(FfiSwapOutcome::AuthExpired, d),
        Verdict::Rejected(d) => FfiSwapResult::with(FfiSwapOutcome::Refused, d),
        Verdict::OtherAthlete => FfiSwapResult::bare(FfiSwapOutcome::Failed),
        Verdict::Network(d) | Verdict::Deferred(d) | Verdict::Retriable(d) => {
            FfiSwapResult::with(FfiSwapOutcome::Failed, d)
        }
    }
}

fn failed(detail: impl Into<String>) -> FfiSwapResult {
    FfiSwapResult::with(FfiSwapOutcome::Failed, detail.into())
}

/// What a post left on intervals.icu, as far as the phone can tell.
struct Posted {
    result: FfiSwapResult,
    /// The answer leaves the write in doubt, so it may have reached
    /// intervals.icu. See `may_have_landed`.
    in_doubt: bool,
    /// The file intervals.icu held after the post, when the read-back read one.
    held: Option<Vec<u8>>,
}

/// Replace intervals.icu's file with `bytes` and read it back. `landed` is the
/// outcome to report when the read-back matches. The temp file the post
/// streams from is removed whatever happens.
fn post_and_verify(
    link: &dyn SwapLink,
    id: &str,
    bytes: &[u8],
    keep_intervals: bool,
    landed: FfiSwapOutcome,
) -> Posted {
    post(link, id, bytes, keep_intervals, landed, true)
}

/// [`post_and_verify`], with the read-back optional: intervals.icu does not
/// serve the file of a stub, so there is nothing to read back.
fn post(
    link: &dyn SwapLink,
    id: &str,
    bytes: &[u8],
    keep_intervals: bool,
    landed: FfiSwapOutcome,
    read_back: bool,
) -> Posted {
    let settled = |result| Posted {
        result,
        in_doubt: false,
        held: None,
    };
    let Some(dir) = link.swap_dir() else {
        return settled(failed("the documents directory is not known yet"));
    };
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return settled(failed(format!("could not make room for the file: {e}")));
    }
    let outgoing = dir.join(format!("{id}.outgoing.fit"));
    if let Err(e) = crate::atomic_file::write_atomically(&outgoing, bytes) {
        return settled(failed(format!("could not stage the file: {e}")));
    }
    let answer = link.replace(id, &outgoing, &format!("{id}.fit"), keep_intervals);
    let _ = std::fs::remove_file(&outgoing);
    let in_doubt = may_have_landed(&answer);
    let posted = |result| Posted {
        result,
        in_doubt,
        held: None,
    };
    match classify(&answer) {
        Verdict::Landed(Some(_)) if !read_back => posted(FfiSwapResult::bare(landed)),
        Verdict::Landed(Some(_)) => posted(confirm(link, id, bytes, FfiSwapResult::bare(landed))),
        // The request may have reached intervals.icu before it failed.
        verdict @ (Verdict::Network(_) | Verdict::Retriable(_)) if read_back => {
            reconcile(link, id, bytes, landed, outcome_of(verdict), in_doubt)
        }
        // The same refusal a recording upload reads, so the store parks every
        // write surface together.
        Verdict::PermissionBlocked => {
            notify(Announcement::UploadPermissionRefused);
            posted(outcome_of(Verdict::PermissionBlocked))
        }
        other => posted(outcome_of(other)),
    }
}

/// A request that may have reached intervals.icu: if its file is already the
/// one sent, the swap landed. Otherwise the file read back is kept, so the
/// caller can tell whether intervals.icu still holds the file it held before.
fn reconcile(
    link: &dyn SwapLink,
    id: &str,
    sent: &[u8],
    landed: FfiSwapOutcome,
    otherwise: FfiSwapResult,
    in_doubt: bool,
) -> Posted {
    let held = link.activity_file(id).ok();
    let result = match &held {
        Some(file) if file == sent => FfiSwapResult::bare(landed),
        _ => otherwise,
    };
    Posted {
        result,
        in_doubt,
        held,
    }
}

/// Read the file back and compare it with what was sent.
fn confirm(link: &dyn SwapLink, id: &str, sent: &[u8], ok: FfiSwapResult) -> FfiSwapResult {
    match link.activity_file(id) {
        Ok(held) if held == sent => ok,
        Ok(_) => FfiSwapResult::with(
            FfiSwapOutcome::Mismatch,
            "intervals.icu holds a different file than the one sent".into(),
        ),
        Err(e) => FfiSwapResult::with(
            FfiSwapOutcome::Mismatch,
            format!("the file could not be read back: {}", e.message),
        ),
    }
}

/// Swap Garmin's original into the activity `id`. A stub intervals.icu will
/// not serve takes Garmin's file with nothing to compare or restore. The
/// automatic pass takes this same path for each new import.
pub(crate) fn replace(link: &dyn SwapLink, id: &str) -> FfiSwapResult {
    let link = &Named(link);
    swap(link, id)
}

/// Replace a stub's file with Garmin's original and keep the original on the
/// phone. The activity may be served again afterwards or stay a stub, and the
/// post stands either way.
fn replace_stub(link: &dyn SwapLink, id: &str, json: &str, import: &Import) -> FfiSwapResult {
    let original = match link.garmin_original(import.garmin_id) {
        Ok(original) => original,
        Err(reason) => return FfiSwapResult::with(FfiSwapOutcome::GarminUnavailable, reason),
    };
    if let Err(e) = crate::fit::parse_fit_activity(&original) {
        return failed(format!("Garmin's file could not be read: {e}"));
    }
    let result = post(
        link,
        id,
        &original,
        import.intervals_edited,
        FfiSwapOutcome::Replaced,
        false,
    )
    .result;
    if result.outcome != FfiSwapOutcome::Replaced {
        return result;
    }
    forget_comparison(link, id);
    link.reread(id);
    match link.keep_original(import.garmin_id, &original, json) {
        Ok(()) => result,
        Err(e) => FfiSwapResult::with(
            FfiSwapOutcome::Replaced,
            format!("the original was not kept on the phone: {e}"),
        ),
    }
}

/// Whether intervals.icu answered that it will not serve the file, which is
/// what a stub does. A transport failure, a server error, a rate limit or a
/// refused credential says nothing about the activity.
fn refuses_the_file(e: &FfiCallOutcome) -> bool {
    e.kind == FfiCallKind::Http
        && e.status
            .is_some_and(|s| (400..500).contains(&s) && s != 429)
}

fn swap(link: &dyn SwapLink, id: &str) -> FfiSwapResult {
    let Ok(json) = link.activity_json(id) else {
        return failed("the activity could not be read from intervals.icu");
    };
    let Some(import) = import_of(link, id, &json) else {
        return FfiSwapResult::bare(FfiSwapOutcome::NotEligible);
    };
    // A stub whose file intervals.icu serves anyway is a served activity.
    let served = if import.held_back {
        match link.activity_file(id) {
            Ok(file) if !file.is_empty() => Some(file),
            Ok(_) => return replace_stub(link, id, &json, &import),
            Err(e) if refuses_the_file(&e) => return replace_stub(link, id, &json, &import),
            Err(e) => {
                return failed(format!(
                    "intervals.icu's file could not be read: {}",
                    e.message
                ));
            }
        }
    } else {
        None
    };
    let original = match link.garmin_original(import.garmin_id) {
        Ok(original) => original,
        Err(reason) => return FfiSwapResult::with(FfiSwapOutcome::GarminUnavailable, reason),
    };
    let current = match served.map_or_else(|| link.activity_file(id), Ok) {
        Ok(current) => current,
        Err(e) => {
            return failed(format!(
                "intervals.icu's file could not be read: {}",
                e.message
            ));
        }
    };
    // An empty file is no file: there would be nothing to restore.
    if current.is_empty() {
        return failed("intervals.icu holds no file for this activity");
    }
    match crate::fit::holds_more_than(&original, &current) {
        Ok(true) => {}
        Ok(false) => return FfiSwapResult::bare(FfiSwapOutcome::Unchanged),
        Err(e) => return failed(format!("a file could not be read: {e}")),
    }
    let Some(kept) = previous_file(link, id) else {
        return failed("the documents directory is not known yet");
    };
    if let Some(dir) = kept.parent()
        && let Err(e) = std::fs::create_dir_all(dir)
    {
        return failed(format!("could not make room for the earlier file: {e}"));
    }
    if let Err(e) = crate::atomic_file::write_durably(&kept, &current) {
        return failed(format!("could not keep the earlier file: {e}"));
    }
    let posted = post_and_verify(
        link,
        id,
        &original,
        import.intervals_edited,
        FfiSwapOutcome::Replaced,
    );
    // A swap that changed the file, or may have, leaves an earlier one to
    // restore, and what it restores is what the match describes. The earlier
    // file goes only when intervals.icu is known to still hold it: the
    // read-back shows it, or the answer shows the write never reached it.
    let changed = matches!(
        posted.result.outcome,
        FfiSwapOutcome::Replaced | FfiSwapOutcome::Mismatch
    );
    let still_held = posted.held.as_deref() == Some(current.as_slice());
    let keep_earlier = changed || (posted.in_doubt && !still_held);
    match compare_files(import.garmin_id, &original, &current) {
        Ok(found) if keep_earlier => remember_comparison(link, id, &import, &found),
        _ => forget_comparison(link, id),
    }
    if !keep_earlier {
        let _ = std::fs::remove_file(&kept);
    }
    if posted.result.outcome == FfiSwapOutcome::Replaced {
        link.keep_served(id, &original);
        link.reread(id);
    }
    if posted.result.outcome == FfiSwapOutcome::Failed && posted.in_doubt && keep_earlier {
        return FfiSwapResult::with(
            FfiSwapOutcome::InDoubt,
            posted.result.detail.unwrap_or_default(),
        );
    }
    posted.result
}

/// Whether the athlete has edited the activity's intervals, read from the
/// activity as intervals.icu serves it now. `Err` when that cannot be read:
/// a replacement sent without the answer would regenerate the edits away.
fn edited_now(link: &dyn SwapLink, id: &str) -> Result<bool, String> {
    let json = link.activity_json(id).map_err(|e| e.message)?;
    let value: serde_json::Value = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    intervals_edited(&value)
        .ok_or_else(|| "the activity does not say whether its intervals were edited".to_string())
}

/// Remove every earlier file the swap kept, so a wipe leaves none behind for
/// the next athlete to see.
pub(crate) fn forget_all() {
    if let Some(dir) = crate::net::upload_recording::recording_file(SWAP_DIR) {
        forget_all_in(&dir);
    }
}

fn forget_all_in(dir: &Path) {
    let _ = std::fs::remove_dir_all(dir);
}

/// Put the earlier file back into the activity `id`.
pub(crate) fn undo(link: &dyn SwapLink, id: &str) -> FfiSwapResult {
    let link = &Named(link);
    let Some(kept) = previous_file(link, id).filter(|p| p.is_file()) else {
        return FfiSwapResult::bare(FfiSwapOutcome::Unchanged);
    };
    let Ok(earlier) = std::fs::read(&kept) else {
        return failed("the earlier file could not be read from the device");
    };
    // A file that is empty or no FIT would replace intervals.icu's file with
    // nothing the athlete can use, so it is never sent.
    if earlier.is_empty() || crate::fit::inspect(&earlier).is_err() {
        return failed("the earlier file on the device is damaged, so the undo was not sent");
    }
    let edited = match edited_now(link, id) {
        Ok(edited) => edited,
        Err(reason) => {
            return failed(format!("the undo was not sent: {reason}"));
        }
    };
    let result = post_and_verify(link, id, &earlier, edited, FfiSwapOutcome::Restored).result;
    forget_comparison(link, id);
    if result.outcome == FfiSwapOutcome::Restored {
        let _ = std::fs::remove_file(&kept);
        // A lift's sets were in the file just replaced: they are owed again.
        if link.phone_lift(id).is_some() {
            link.owe_garmin(id);
        }
        link.keep_served(id, &earlier);
        link.reread(id);
    }
    result
}

/// How a swap came about, kept on its run item.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SwapHow {
    /// The automatic pass after a sync took it.
    Automatic,
    /// The athlete asked for this one ride.
    Asked,
    /// The athlete put the earlier file back.
    Undo,
    /// The athlete sent the Garmin copy of a lift the phone's sets.
    Update,
}

impl SwapHow {
    fn token(self) -> &'static str {
        match self {
            Self::Automatic => "automatic",
            Self::Asked => "asked",
            Self::Undo => "undo",
            Self::Update => "update",
        }
    }
}

/// The run a set of swap attempts makes, with one item per attempt, or `None`
/// when nothing was attempted. The one place that words a swap as a run, so a
/// tap, an undo and the automatic pass record alike: a pass is one run and a
/// tap is a run of one.
pub(crate) fn swap_run(
    how: SwapHow,
    attempts: &[(String, FfiSwapOutcome)],
    finished_at: i64,
) -> Option<(
    crate::persistence::job_runs::JobRun,
    Vec<crate::persistence::job_runs::RunItem>,
)> {
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunOutcome,
    };
    if attempts.is_empty() {
        return None;
    }
    let mut items = Vec::with_capacity(attempts.len());
    let (mut changed, mut failed) = (0u32, 0u32);
    for (id, outcome) in attempts {
        let role = match outcome {
            FfiSwapOutcome::Replaced | FfiSwapOutcome::Restored => {
                changed += 1;
                RunItemRole::Changed
            }
            FfiSwapOutcome::Unchanged | FfiSwapOutcome::NotEligible => RunItemRole::Skipped,
            _ => {
                failed += 1;
                RunItemRole::Failed
            }
        };
        let item = RunItem::activity(role, id.as_str()).with_detail(how.token());
        items.push(match role {
            RunItemRole::Changed => item,
            _ => item.with_reason(format!("{outcome:?}")),
        });
    }
    let handled = attempts.len() as u32;
    let (outcome, ended_because) = if failed == 0 {
        (RunOutcome::Complete, FfiRunEnd::Finished)
    } else if changed == 0 {
        (RunOutcome::Failed, FfiRunEnd::OutOfReach)
    } else {
        (RunOutcome::Partial, FfiRunEnd::OutOfReach)
    };
    Some((
        JobRun {
            job: BackgroundJob::GarminSwap,
            finished_at: crate::WholeNumber(finished_at),
            outcome,
            handled,
            added: 0,
            changed,
            retired: 0,
            failed,
            ended_because: Some(ended_because),
            left: None,
        },
        items,
    ))
}

/// Write a swap's run into the library open at `install`.
pub(crate) fn record_swap_run(
    install: u64,
    started_at: i64,
    how: SwapHow,
    attempts: &[(String, FfiSwapOutcome)],
) {
    let Some((run, items)) = swap_run(how, attempts, crate::persistence::attempts::now_ms())
    else {
        return;
    };
    let _ = crate::persistence::with_persistent_engine_for(install, |e| {
        crate::persistence::job_runs::record_job_run_items(&e.db, &run, Some(started_at), &items)
    });
}

#[cfg(test)]
#[path = "tests/garmin_swap.rs"]
mod tests;

/// What the activity offers for putting the phone's sets into intervals.icu's
/// Garmin copy of a lift.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiGarminUpdateState {
    /// Nothing is offered: not a lift recorded here, or not Garmin's import.
    Hidden = 1,
    /// The phone's sets match what was last sent, or were never changed.
    Current = 2,
    /// A change in Veloq the copy lacks. Sent only on the athlete's tap.
    Owed = 3,
    /// An update was sent and the file it replaced is kept, so Undo is there.
    Undoable = 4,
}

/// What the lift offers, read from what the phone holds. Makes no request.
pub(crate) fn update_state(link: &dyn SwapLink, id: &str) -> FfiGarminUpdateState {
    let Some(lift) = link.phone_lift(id) else {
        return FfiGarminUpdateState::Hidden;
    };
    let Some(json) = link.stored_json(id) else {
        return FfiGarminUpdateState::Hidden;
    };
    if import_of(link, id, &json).is_none() {
        return FfiGarminUpdateState::Hidden;
    }
    if lift.owed > 0 {
        return FfiGarminUpdateState::Owed;
    }
    if previous_file(link, id).is_some_and(|p| p.is_file()) {
        return FfiGarminUpdateState::Undoable;
    }
    FfiGarminUpdateState::Current
}

/// Put the phone's sets into intervals.icu's copy of a Garmin lift, on the
/// athlete's tap. The file intervals.icu serves now takes them, so the watch's
/// own records stay. A copy intervals.icu will not serve takes Garmin's
/// original instead. When neither takes the sets nothing is sent. The first
/// earlier file is kept for [`undo`] and a later update never overwrites it.
pub(crate) fn update(link: &dyn SwapLink, id: &str) -> FfiSwapResult {
    let link = &Named(link);
    let Some(lift) = link.phone_lift(id) else {
        return FfiSwapResult::bare(FfiSwapOutcome::NotEligible);
    };
    let Ok(json) = link.activity_json(id) else {
        return failed("the activity could not be read from intervals.icu");
    };
    let Some(import) = import_of(link, id, &json) else {
        return FfiSwapResult::bare(FfiSwapOutcome::NotEligible);
    };
    let served = link.activity_file(id).ok().filter(|file| !file.is_empty());
    let merged = served
        .as_deref()
        .and_then(|file| crate::fit::strength::with_phone_sets(file, &lift.session))
        .map(|merged| (merged, true))
        .or_else(|| {
            let original = link.garmin_original(import.garmin_id).ok()?;
            crate::fit::strength::with_phone_sets(&original, &lift.session)
                .map(|merged| (merged, false))
        });
    let Some((merged, from_served)) = merged else {
        return failed("neither intervals.icu's file nor Garmin's takes the sets, so nothing was sent");
    };
    let Some(kept) = previous_file(link, id) else {
        return failed("the documents directory is not known yet");
    };
    // Only a file read from intervals.icu is worth restoring, and the first one
    // kept is the one Undo puts back.
    let made_kept = match served.as_deref().filter(|_| from_served) {
        Some(current) if !kept.is_file() => {
            if let Some(dir) = kept.parent()
                && let Err(e) = std::fs::create_dir_all(dir)
            {
                return failed(format!("could not make room for the earlier file: {e}"));
            }
            if let Err(e) = crate::atomic_file::write_durably(&kept, current) {
                return failed(format!("could not keep the earlier file: {e}"));
            }
            true
        }
        _ => false,
    };
    let posted = post(
        link,
        id,
        &merged,
        import.intervals_edited,
        FfiSwapOutcome::Replaced,
        from_served,
    );
    let changed = matches!(
        posted.result.outcome,
        FfiSwapOutcome::Replaced | FfiSwapOutcome::Mismatch
    );
    let still_held = posted.held.as_deref() == served.as_deref();
    let keep_earlier = changed || (posted.in_doubt && !still_held);
    if made_kept && !keep_earlier {
        let _ = std::fs::remove_file(&kept);
    }
    if posted.result.outcome == FfiSwapOutcome::Replaced {
        forget_comparison(link, id);
        link.keep_served(id, &merged);
        link.reread(id);
        link.settle_garmin_owed(id, lift.owed);
    }
    if posted.result.outcome == FfiSwapOutcome::Failed && posted.in_doubt && keep_earlier {
        return FfiSwapResult::with(
            FfiSwapOutcome::InDoubt,
            posted.result.detail.unwrap_or_default(),
        );
    }
    posted.result
}
