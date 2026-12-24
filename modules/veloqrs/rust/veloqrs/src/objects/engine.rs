mod record_payload;
use crate::error::{VeloqError, with_engine, with_reader, with_reader_try};
use crate::init_logging;
use crate::persistence::library::RecordAccount;
use crate::persistence::library::identity::{self, Accounts, record_accounts};
use crate::persistence::library_sources::FfiSourceKind;
use crate::persistence::{NAME_TRANSLATIONS, PERSISTENT_ENGINE, PersistentEngineStats};
use crate::poison::Recover;
use log::info;
use record_payload::*;
use std::sync::Arc;

/// What the clear-cache wipe removed.
/// What the Developer Dashboard reads that no other screen does: the native
/// push worker's recent runs and the request budget.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDashboardData {
    /// What each recent native push run did, newest first.
    pub push_runs: Vec<crate::push::FfiPushRun>,
    /// What each recent background Garmin check did, newest first.
    pub garmin_checks: Vec<crate::net::garmin::checks::FfiGarminCheck>,
    /// The request budget, or `None` where the governor only paces.
    pub request_budget: Option<crate::net::governor::FfiRequestBudget>,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct DerivedClearCounts {
    pub sections_removed: u32,
    pub activities_removed: u32,
    pub activities_kept: u32,
}

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordRestoreResult {
    pub placed: u32,
    pub unplaced: u32,
    pub missing_activity_ids: Vec<String>,
    /// History rows the latest restore left in its backup file, every pass
    /// so far included.
    pub not_restored: u32,
    /// Route names the latest restore gave up on to a merged route, every
    /// pass so far included.
    pub names_not_restored: u32,
    /// The record left out the export privacy home, so it is unset and the
    /// athlete has to set it again.
    pub export_home_left_out: bool,
    /// Scopes the restored record's library backed up that this install's
    /// choice does not send. The choice is left as it was.
    pub wider_scopes: Vec<crate::persistence::tables::FfiBackupScope>,
}

/// What an archive import did: which form the zip was, the record it restored,
/// and what became of its rides.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiArchiveImport")]
#[serde(rename_all = "camelCase")]
pub struct FfiArchiveImport {
    pub form: crate::persistence::archive_import::ArchiveForm,
    /// What the record placed, for every form but recordings.
    pub record: Option<FfiRecordRestoreResult>,
    pub rides_stored: u32,
    pub rides_skipped: u32,
    pub rides_refused: u32,
    /// Whether the file import started on a zip of recordings, which the
    /// import's progress then follows. Always false for a library.
    pub job_started: bool,
    /// The writer that refused a zip of recordings, when no job started
    /// because another import or a record restore holds the library.
    pub refused_by: Option<crate::net::writer::FfiWriterHolder>,
}

impl FfiArchiveImport {
    pub(crate) fn rides(&self) -> crate::persistence::archive_import::RideImport {
        crate::persistence::archive_import::RideImport {
            stored: self.rides_stored,
            skipped: self.rides_skipped,
            refused: self.rides_refused,
        }
    }
}

/// A record to check: a record zip on disk, or record JSON such as an older
/// `.veloq` file converts to.
#[derive(Debug, Clone, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRecordSource {
    Zip { path: String },
    Json { json: String },
}

/// What a check of a record learnt about it, once it found nothing the
/// restore would refuse, so the question before a restore can say what the
/// restore would replace.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRecordCheck {
    /// When the record was written, RFC 3339 in UTC, from its own content.
    /// `None` for a record written before records carried the time.
    pub written_at: Option<String>,
    /// How the account the record names meets this library's. The check
    /// refuses a record naming another athlete's account, so a matched one is
    /// this library's and an unmatched one is a source this library does not hold.
    pub account: RecordAccount,
    /// The kinds of the accounts the record names, intervals.icu first, so an
    /// unmatched record says which source it was written for. Empty when it
    /// names none.
    pub account_kinds: Vec<FfiSourceKind>,
    /// Route and section names the record carries.
    pub names: u32,
    /// Settings rows the record carries.
    pub settings: u32,
    /// Every other decision: hand-cut sections, pins, exclusions, numbers.
    pub decisions: u32,
    /// Whether the file was a sealed container, which the secret opened.
    pub sealed: bool,
    /// The name the phone that wrote the record gave itself, trimmed and
    /// bounded. `None` for a record that names no phone: one written before
    /// records carried it, by a phone that gave no name, or converted from an
    /// older database file.
    pub device_name: Option<String>,
}

/// One wrap of the data key in a seal: which secret opens it, its nonce and
/// the wrapped key.
// link-secret: a wrap of the data key, which every backup file already carries
#[derive(Debug, Clone, uniffi::Record)]
pub struct FfiSealWrap {
    /// `secret`, `recovery` or `platform`.
    pub by: String,
    pub nonce: Vec<u8>,
    pub wrapped: Vec<u8>,
}

/// What a run needs to write a sealed record: the data key, its id, the
/// derivation its wraps share and the wraps. Held in the keychain by the app,
/// and never logged.
// link-secret: the data key, which opens every backup sealed under it
#[derive(Clone, uniffi::Record)]
pub struct FfiSeal {
    pub dek: Vec<u8>,
    pub key_id: Vec<u8>,
    pub kdf_m_kib: u32,
    pub kdf_t: u32,
    pub kdf_p: u32,
    pub kdf_salt: Vec<u8>,
    pub wraps: Vec<FfiSealWrap>,
}

impl std::fmt::Debug for FfiSeal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FfiSeal(..)")
    }
}

impl From<&crate::persistence::seal::Sealing> for FfiSeal {
    fn from(sealing: &crate::persistence::seal::Sealing) -> Self {
        use crate::persistence::seal::WrapBy;
        Self {
            dek: sealing.dek.as_bytes().to_vec(),
            key_id: sealing.key_id.to_vec(),
            kdf_m_kib: sealing.kdf.m_kib,
            kdf_t: sealing.kdf.t,
            kdf_p: sealing.kdf.p,
            kdf_salt: sealing.kdf.salt.to_vec(),
            wraps: sealing
                .wraps
                .iter()
                .map(|wrap| FfiSealWrap {
                    by: match wrap.by {
                        WrapBy::Secret => "secret",
                        WrapBy::Recovery => "recovery",
                        WrapBy::Platform => "platform",
                    }
                    .to_string(),
                    nonce: wrap.nonce.to_vec(),
                    wrapped: wrap.wrapped.to_vec(),
                })
                .collect(),
        }
    }
}

/// A new backup key: what a run seals with, and the recovery key to show the
/// athlete. Both are held by the app and never logged.
// link-secret: the data key and the recovery key, which open every backup sealed under them
#[derive(Clone, uniffi::Record)]
pub struct FfiBackupKey {
    pub seal: FfiSeal,
    /// 26 base32 characters.
    pub recovery_key: String,
}

fn seal_error(error: crate::persistence::seal::SealError) -> VeloqError {
    VeloqError::database(error.to_string())
}

/// Make the data key and key id, with the recovery wrap and, when a platform
/// key is given, the platform wrap.
#[uniffi::export]
pub fn make_backup_key(platform_key: Option<Vec<u8>>) -> Result<FfiBackupKey, VeloqError> {
    use crate::persistence::seal::{
        KdfParams, OsRandom, PlatformKey, make_backup_key_with, make_recovery_key,
    };
    let mut rng = OsRandom;
    let platform = platform_key
        .map(|bytes| PlatformKey::from_slice(&bytes))
        .transpose()
        .map_err(seal_error)?;
    let recovery_key = make_recovery_key(&mut rng).map_err(seal_error)?;
    let kdf = KdfParams::standard(&mut rng).map_err(seal_error)?;
    let sealing = make_backup_key_with(kdf, &recovery_key, platform.as_ref(), &mut rng)
        .map_err(seal_error)?;
    Ok(FfiBackupKey {
        seal: FfiSeal::from(&sealing),
        recovery_key,
    })
}

/// A new data key and key id with a recovery wrap under `recovery_key`, as
/// typed or as shown, and a platform wrap when a platform key is given. A phone
/// that restored with a recovery key keeps it through this, with a data key of
/// its own.
#[uniffi::export]
pub fn make_backup_key_for(
    recovery_key: String,
    platform_key: Option<Vec<u8>>,
) -> Result<FfiSeal, VeloqError> {
    use crate::persistence::seal::{KdfParams, OsRandom, PlatformKey, make_backup_key_with};
    let mut rng = OsRandom;
    let platform = platform_key
        .map(|bytes| PlatformKey::from_slice(&bytes))
        .transpose()
        .map_err(seal_error)?;
    let kdf = KdfParams::standard(&mut rng).map_err(seal_error)?;
    let sealing = make_backup_key_with(kdf, &recovery_key, platform.as_ref(), &mut rng)
        .map_err(seal_error)?;
    Ok(FfiSeal::from(&sealing))
}

/// The same data key with a platform wrap under `platform_key`, replacing any
/// platform wrap it carried.
#[uniffi::export]
pub fn wrap_backup_key(seal: FfiSeal, platform_key: Vec<u8>) -> Result<FfiSeal, VeloqError> {
    use crate::persistence::seal::{OsRandom, PlatformKey, Sealing, rewrap_platform};
    let key = PlatformKey::from_slice(&platform_key).map_err(seal_error)?;
    let sealing = Sealing::try_from(seal)?;
    let next = rewrap_platform(&sealing, &key, &mut OsRandom).map_err(seal_error)?;
    Ok(FfiSeal::from(&next))
}

/// Hold the backup key a linked browser's sealed export seals under, or clear
/// it with `None` while the recovery key is not saved, so that export is
/// refused rather than written open.
///
/// # Errors
///
/// Fails when the key is malformed.
#[uniffi::export]
pub fn hold_link_export_seal(seal: Option<FfiSeal>) -> Result<(), VeloqError> {
    let sealing = seal
        .map(crate::persistence::seal::Sealing::try_from)
        .transpose()?;
    crate::remote::export::hold_seal(sealing);
    Ok(())
}

/// The name of the manifest object the library sealed under `seal` keeps at a
/// carrier, which a restore lists to find its packs.
#[uniffi::export]
pub fn pack_manifest_name(seal: FfiSeal) -> Result<String, VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    Ok(crate::persistence::seal::pack::manifest_name(
        &sealing.key_id,
    ))
}

/// The start of every pack object's name the library sealed under `seal`
/// keeps at a carrier, which a restore lists to find its packs when the
/// manifest is missing.
#[uniffi::export]
pub fn pack_name_prefix(seal: FfiSeal) -> Result<String, VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    Ok(crate::persistence::seal::pack::pack_name_prefix(
        &sealing.key_id,
    ))
}

/// The offer for the packs a carrier lists under [`pack_name_prefix`] when it
/// holds no manifest for them: each named by its month, without rides, since
/// the manifest is what counts them.
#[uniffi::export]
pub fn pack_offer_from_listing(
    listing: Vec<crate::persistence::seal::pack_restore::ListedObject>,
    seal: FfiSeal,
) -> Result<crate::persistence::seal::pack_restore::PackOffer, VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    Ok(crate::persistence::seal::pack_restore::pack_offer_from_listing(&listing, &sealing.key_id))
}

/// The name of the wellness object the library sealed under `seal` keeps at a
/// carrier, which a restore lists to find it.
#[uniffi::export]
pub fn wellness_object_name(seal: FfiSeal) -> Result<String, VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    Ok(crate::persistence::seal::pack::wellness_name(
        &sealing.key_id,
    ))
}

fn fixed<const N: usize>(bytes: &[u8], what: &str) -> Result<[u8; N], VeloqError> {
    <[u8; N]>::try_from(bytes)
        .map_err(|_| VeloqError::database(format!("The backup key's {what} is not {N} bytes")))
}

impl TryFrom<FfiSeal> for crate::persistence::seal::Sealing {
    type Error = VeloqError;

    fn try_from(seal: FfiSeal) -> Result<Self, VeloqError> {
        use crate::persistence::seal::{Dek, KdfAlg, KdfParams, Sealing, Wrap, WrapBy};
        let wraps = seal
            .wraps
            .iter()
            .map(|wrap| {
                let by = match wrap.by.as_str() {
                    "secret" => WrapBy::Secret,
                    "recovery" => WrapBy::Recovery,
                    "platform" => WrapBy::Platform,
                    other => {
                        return Err(VeloqError::database(format!(
                            "The backup key has a wrap by {other}, which is not a role"
                        )));
                    }
                };
                Ok(Wrap {
                    by,
                    nonce: fixed(&wrap.nonce, "wrap nonce")?,
                    wrapped: fixed(&wrap.wrapped, "wrapped key")?,
                })
            })
            .collect::<Result<Vec<_>, VeloqError>>()?;
        Ok(Sealing {
            dek: Dek::from_bytes(fixed(&seal.dek, "data key")?),
            key_id: fixed(&seal.key_id, "id")?,
            kdf: KdfParams {
                alg: KdfAlg::Argon2id,
                version: crate::persistence::seal::ARGON2_VERSION,
                m_kib: seal.kdf_m_kib,
                t: seal.kdf_t,
                p: seal.kdf_p,
                salt: fixed(&seal.kdf_salt, "salt")?,
            },
            wraps,
        })
    }
}

impl From<crate::persistence::seal::Sealing> for FfiSeal {
    fn from(sealing: crate::persistence::seal::Sealing) -> Self {
        use crate::persistence::seal::WrapBy;
        FfiSeal {
            dek: sealing.dek.as_bytes().to_vec(),
            key_id: sealing.key_id.to_vec(),
            kdf_m_kib: sealing.kdf.m_kib,
            kdf_t: sealing.kdf.t,
            kdf_p: sealing.kdf.p,
            kdf_salt: sealing.kdf.salt.to_vec(),
            wraps: sealing
                .wraps
                .iter()
                .map(|wrap| FfiSealWrap {
                    by: match wrap.by {
                        WrapBy::Secret => "secret",
                        WrapBy::Recovery => "recovery",
                        WrapBy::Platform => "platform",
                    }
                    .to_string(),
                    nonce: wrap.nonce.to_vec(),
                    wrapped: wrap.wrapped.to_vec(),
                })
                .collect(),
        }
    }
}

fn platform_key_from(bytes: &[u8]) -> Result<crate::persistence::seal::PlatformKey, VeloqError> {
    crate::persistence::seal::PlatformKey::from_slice(bytes).map_err(seal_error)
}

/// The checks a restore of the record would run, and what it would place.
fn check_record_payload(
    payload: &crate::persistence::record_backup::RecordPayload,
    sealed: bool,
) -> Result<FfiRecordCheck, VeloqError> {
    crate::persistence::record_restore::check_record_rows(payload)?;
    let imported = payload.athlete_id.as_deref();
    let named = record_accounts(imported, &payload.entries);
    refuse_another_signed_in_athlete(&named)?;
    with_reader_try(|conn| {
        crate::persistence::record_restore::check_record_athlete_from_conn(conn, &named, None)
    })?;
    let signed_in = crate::net::sync::signed_in_athlete_id();
    let account = with_reader_try(|conn| {
        crate::persistence::record_restore::record_account_from_conn(
            conn,
            &named,
            signed_in.as_deref(),
        )
    })?;
    let counts = crate::persistence::record_restore::record_counts(payload);
    Ok(FfiRecordCheck {
        account,
        account_kinds: identity::account_kinds(&named),
        written_at: payload.written_at.clone(),
        names: counts.names,
        settings: counts.settings,
        decisions: counts.decisions,
        sealed,
        device_name: payload
            .device_name
            .as_deref()
            .and_then(crate::persistence::record_backup::bounded_device_name),
    })
}

/// One wipe of each kind at a time.
///
/// The flag is cleared by the wipe itself rather than by the caller's future,
/// because the two part company: a caller gives up at its own ceiling and the
/// wipe carries on, and the next caller has to be refused until the wipe, not
/// the wait, is over.
static CLEAR_DERIVED_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static CLEAR_ALL_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static BACKUP_IN_FLIGHT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static BULK_EXPORT_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// One run that can be stopped: the id a screen names to stop it, and the
/// latch its worker reads.
type StoppableRun<L> = Option<(u64, std::sync::Arc<L>)>;

/// The running export, for the progress read and the stop to find. Held beside
/// the flag rather than in the handle, which the awaiting task owns.
static BULK_EXPORT_RUN: std::sync::Mutex<
    StoppableRun<crate::persistence::export::BulkExportProgress>,
> = std::sync::Mutex::new(None);

/// The running record backup. The clear snapshot shares its slot and is
/// never here: it is the rollback a wipe stands on, so it is not the
/// athlete's to stop.
static RECORD_BACKUP_RUN: std::sync::Mutex<StoppableRun<std::sync::atomic::AtomicBool>> =
    std::sync::Mutex::new(None);

static PACK_BACKUP_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// The running pack run, for `cancel_run` to find.
static PACK_BACKUP_RUN: std::sync::Mutex<StoppableRun<std::sync::atomic::AtomicBool>> =
    std::sync::Mutex::new(None);

static WELLNESS_BACKUP_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// The running wellness run, for `cancel_run` to find.
static WELLNESS_BACKUP_RUN: std::sync::Mutex<StoppableRun<std::sync::atomic::AtomicBool>> =
    std::sync::Mutex::new(None);

/// Run ids for every kind `cancel_run` reaches, so an id never names a run of
/// another kind. Zero is never handed out.
static NEXT_STOPPABLE_RUN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// A fresh id for one run that `cancel_run` can stop.
pub(crate) fn next_stoppable_run() -> u64 {
    NEXT_STOPPABLE_RUN.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
}

/// A run held in its slot for as long as the work lasts, however it ends.
struct RunSlot<L: 'static> {
    slot: &'static std::sync::Mutex<StoppableRun<L>>,
    run: u64,
}

impl<L> RunSlot<L> {
    fn open(slot: &'static std::sync::Mutex<StoppableRun<L>>, latch: std::sync::Arc<L>) -> Self {
        let run = next_stoppable_run();
        *slot.lock_recover() = Some((run, latch));
        RunSlot { slot, run }
    }
}

impl<L> Drop for RunSlot<L> {
    fn drop(&mut self) {
        let mut held = self.slot.lock_recover();
        if held.as_ref().is_some_and(|(run, _)| *run == self.run) {
            *held = None;
        }
    }
}

/// The run in `slot`, if one is running.
fn running<L>(slot: &std::sync::Mutex<StoppableRun<L>>) -> StoppableRun<L> {
    slot.lock_recover().clone()
}

/// Whether a backup holds its slot now: the record backup, a pack run or a
/// wellness run.
pub(crate) fn backup_running() -> bool {
    use std::sync::atomic::Ordering;
    running(&RECORD_BACKUP_RUN).is_some()
        || PACK_BACKUP_IN_FLIGHT.load(Ordering::SeqCst)
        || WELLNESS_BACKUP_IN_FLIGHT.load(Ordering::SeqCst)
}

/// How far the running bulk export has got, as tracks visited of tracks
/// expected, or `None` when none runs.
pub(crate) fn bulk_export_now() -> Option<(u32, u32)> {
    running(&BULK_EXPORT_RUN).map(|(_, progress)| progress.read())
}

/// Ask the running bulk export to stop at its next track. Answers whether one
/// was going.
pub(crate) fn cancel_bulk_export() -> bool {
    match running(&BULK_EXPORT_RUN) {
        Some((_, progress)) => {
            progress.cancel();
            true
        }
        None => false,
    }
}

/// The id the backup screen's Cancel stops, for `cancel_run`, or nothing
/// running: the library export when one is going, else the record backup. Each
/// is single-flight, and the phone's export waits for the backup slot, so the
/// two do not run together from that screen.
pub(crate) fn record_backup_run() -> Option<u64> {
    running(&BULK_EXPORT_RUN)
        .map(|(run, _)| run)
        .or_else(|| running(&RECORD_BACKUP_RUN).map(|(run, _)| run))
}

/// Ask the backup in flight, whichever of its three runs holds a slot, to
/// stop at its next stage. Answers whether one was going.
pub(crate) fn cancel_running_backup() -> bool {
    let mut stopped = false;
    for slot in [&RECORD_BACKUP_RUN, &PACK_BACKUP_RUN, &WELLNESS_BACKUP_RUN] {
        if let Some((_, latch)) = running(slot) {
            latch.store(true, std::sync::atomic::Ordering::SeqCst);
            stopped = true;
        }
    }
    stopped
}

/// Ask the export, record backup or detector cutover `run` to stop. Returns
/// whether that run was still going.
///
/// Cooperative: the worker checks between activities, or between stages for
/// the backup and the cutover, and an export removes what it had written. An
/// id that names a finished run reaches nothing, so a stop cannot land on the
/// next one.
pub(crate) fn cancel_stoppable_run(run: u64) -> bool {
    if let Some((_, progress)) = running(&BULK_EXPORT_RUN).filter(|(held, _)| *held == run) {
        progress.cancel();
        return true;
    }
    if let Some((_, latch)) = running(&RECORD_BACKUP_RUN).filter(|(held, _)| *held == run) {
        latch.store(true, std::sync::atomic::Ordering::SeqCst);
        return true;
    }
    for slot in [&PACK_BACKUP_RUN, &WELLNESS_BACKUP_RUN] {
        if let Some((_, latch)) = running(slot).filter(|(held, _)| *held == run) {
            latch.store(true, std::sync::atomic::Ordering::SeqCst);
            return true;
        }
    }
    crate::persistence::cutover::cancel_cutover_run(run)
}

/// The error a worker's message crosses as. A stop is its own variant, so a
/// screen can say cancelled rather than failed.
fn job_error(msg: String) -> VeloqError {
    if msg == crate::persistence::export::JOB_CANCELLED {
        VeloqError::Cancelled
    } else {
        VeloqError::database(msg)
    }
}

/// A claim on a job slot, released when the work ends however it ends.
pub(crate) struct InFlight {
    _slot: crate::threads::JobSlot,
}

impl InFlight {
    /// The slot, or the refusal the caller shows.
    pub(crate) fn claim(
        flag: &'static std::sync::atomic::AtomicBool,
        taken: &str,
    ) -> Result<Self, VeloqError> {
        crate::threads::JobSlot::claim(flag)
            .map(|_slot| InFlight { _slot })
            .ok_or_else(|| VeloqError::Busy {
                msg: taken.to_string(),
            })
    }
}

/// `record` is the record backup's scope and stop latch. The clear snapshot
/// takes neither.
fn backup_handle(
    dest_path: &str,
    record: Option<(
        crate::persistence::record_backup::RecordScope,
        std::sync::Arc<std::sync::atomic::AtomicBool>,
        crate::persistence::seal::Sealing,
    )>,
) -> Result<crate::persistence::BackupHandle, VeloqError> {
    with_engine(|engine| match record {
        // Read inside the engine take, so it names the library this
        // handle was cut from.
        Some((scope, cancel, seal)) => engine.record_backup_background(
            dest_path,
            scope,
            crate::persistence::engine_install(),
            cancel,
            seal,
        ),
        None => engine.clear_snapshot_background(dest_path),
    })
}

/// Refuse a record of another athlete than the one signed in, and any record
/// while signed out. The signed-in account counts beside those the library has
/// held, so a record sharing any of them passes. A session with no account has
/// no athlete to compare, so it passes here and the library's own account
/// check decides. Restore and its pre-offer check both answer through this, so
/// the offer is never made for a record the restore would refuse.
fn refuse_another_signed_in_athlete(named: &Accounts) -> Result<(), VeloqError> {
    let Some(signed_in) = crate::net::sync::signed_in_athlete_id() else {
        if crate::net::sync::session_has_no_account() {
            return Ok(());
        }
        return Err(VeloqError::NotFound {
            msg: "Sign in before importing a backup".to_string(),
        });
    };
    with_reader_try(|conn| {
        crate::persistence::record_restore::check_record_athlete_from_conn(
            conn,
            named,
            Some(&signed_in),
        )
    })
}

/// Ask every running job to stop, without waiting for any of them.
///
/// Called before the engine goes away. Each is a latch the worker reads
/// between stages, so this returns immediately and the workers wind down on
/// their own.
fn cancel_every_job() {
    cancel_jobs_except_sync();
    crate::net::sync::SYNC_SERVICE.request_cancel();
}

fn cancel_jobs_except_sync() {
    crate::net::tracks::queue::cancel_all_downloads();
    if let Some(handle) = crate::persistence::persistent_engine_ffi::SECTION_DETECTION_HANDLE
        .lock_recover()
        .as_ref()
    {
        handle.request_cancel();
    }
    if let Some(handle) = crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE
        .lock_recover()
        .as_ref()
    {
        handle.cancel();
    }
    crate::persistence::cancel_tile_sweeps();
}

/// Retire every job ahead of a whole-database wipe, which starts nothing again.
fn retire_jobs_before_clear() {
    cancel_every_job();
    crate::persistence::invalidate_engine_install();
}

/// Retire every job ahead of a partial wipe, handing back the sync it cut
/// short so the wipe's end can start it again.
fn retire_jobs_before_partial_clear() -> Option<crate::net::sync::Interrupted> {
    cancel_jobs_except_sync();
    let interrupted = crate::net::sync::interrupt_sync();
    crate::net::upload_recording::owe_release_to_live_runs();
    crate::persistence::invalidate_engine_install();
    interrupted
}

/// What a partial wipe owes once it has ended: the sync it cut short, and a
/// pass over a heatmap its retire cancelled or its removals dirtied. Run
/// outside the engine write lock, on the install the wipe left.
fn finish_partial_clear(interrupted: Option<crate::net::sync::Interrupted>) {
    crate::net::sync::resume_sync_after_clear(interrupted);
    crate::persistence::tiles::request_tile_pass_if_dirty(crate::persistence::engine_install());
}

#[derive(uniffi::Object)]
pub struct VeloqEngine;

#[uniffi::export]
impl VeloqEngine {
    #[uniffi::constructor]
    pub fn create(db_path: String) -> Arc<Self> {
        init_logging();

        info!("[VeloqEngine] Initialising at {}", db_path);
        if let Some(true) = crate::persistence::persistent_engine_ffi::open_if_closed(db_path, true)
        {
            crate::persistence::sections::conditioning::condition_pending();
        }
        // Lines owed to tracks stored before the table existed, written off
        // the engine lock.
        crate::persistence::activity_lines::backfill_in_background();

        Arc::new(Self)
    }

    /// Take whatever a push handler wrote while the app was away, and say
    /// whether there was anything to take.
    ///
    /// Call it on the foreground transition. On iOS the notification service
    /// extension is a second process against the same App Group database: it
    /// fetches a body, stores a track, writes the metrics row and indexes the
    /// activity, and a foreground engine that stayed alive through it holds
    /// tiers that predate all of it. Nothing else notices, because the rows
    /// are committed and this engine simply never re-reads them.
    ///
    /// False is the common resume and costs one `SELECT`. True means the tiers
    /// were replaced. A release standalone engine binary on the test handset measured
    /// the comparable targeted loaders at 18.9 to 20.0 ms of the 100 ms a
    /// transition gets, so this call blocks the JavaScript thread rather than
    /// reporting progress. The screens re-read after it, as they do after any
    /// other change.
    fn take_external_writes(&self) -> bool {
        crate::persistence::with_persistent_engine(|engine| engine.take_external_writes())
            .unwrap_or(false)
    }

    /// Register the listener Rust calls when work finishes off the JavaScript
    /// thread. One per process; a second call replaces the first.
    ///
    /// Required rather than `Option`, because the binding lowers an optional
    /// through its byte cursor, and that path never consults the handle map a
    /// JavaScript implementation lives in: `setObserver` threw "Cannot lower
    /// this object to a pointer" on every launch from the generator upgrade on
    /// 2026-09-15 until 2026-09-20, and every screen ran deaf. A bare object
    /// goes through `lower`, which does. Clearing is its own method.
    fn set_observer(&self, observer: Arc<dyn crate::observer::EngineObserver>) {
        crate::observer::set_observer(Some(observer));
        crate::push::present_owed_rides();
    }

    /// Drop the registered listener. `EngineClient.ts` calls it on its own
    /// thread from its two destroy paths, when the engine is wiped or replaced,
    /// and it returns without waiting for a delivery in flight.
    fn clear_observer(&self) {
        crate::observer::set_observer(None);
    }

    /// How the last init in this process ended.
    ///
    /// `is_initialized` says whether the engine is usable, which is what the
    /// caller needs to decide what to do next. This says why it is not, which
    /// is what the athlete needs to decide what to do about it.
    fn init_outcome(&self) -> crate::persistence::init::FfiInitOutcome {
        crate::persistence::init::last_init_outcome()
    }

    /// The bytes the last init needed, when it stopped for want of space.
    ///
    /// Read beside `init_outcome`: `None` for every other outcome.
    fn init_storage_shortfall(&self) -> Option<crate::persistence::init::FfiStorageShortfall> {
        crate::persistence::init::last_storage_shortfall()
    }

    fn is_initialized(&self) -> bool {
        PERSISTENT_ENGINE.lock_recover().is_some()
    }

    fn get_stats(&self) -> Result<PersistentEngineStats, VeloqError> {
        with_reader(crate::persistence::pooled_stats)?
    }

    /// Give back what the engine holds in memory and can rebuild, when the OS
    /// asks the process for memory. Parked readers close and every connection
    /// hands back its page cache. At the hard level, the last warning before
    /// the process is killed, the LRUs and the satellite rasters go too, at the
    /// cost of a recompute or a refetch on the next read.
    ///
    /// Async because it waits for the engine lock, which a sync or a detection
    /// run can hold for seconds.
    async fn release_memory(&self, hard: bool) {
        let released = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || crate::persistence::memory::release_memory(hard))
            .await;
        if let Err(e) = released {
            log::warn!("veloqrs: [VeloqEngine] the memory release thread died: {e}");
        }
    }

    /// The Developer Dashboard's own read: the recent native push runs and the
    /// request budget's counts, cooldown and next reset.
    ///
    /// Neither takes the engine lock: the runs come off the read pool and the
    /// budget from the governor and the settings rows, since it is a
    /// diagnostic opened while the foreground is live. An install that has
    /// had no push answers no runs rather than refusing.
    fn dashboard_data(&self) -> FfiDashboardData {
        FfiDashboardData {
            push_runs: crate::push::runs::recent(),
            garmin_checks: crate::net::garmin::checks::recent(),
            request_budget: crate::net::governor::request_budget(),
        }
    }

    /// Get activity IDs that need time streams fetched (have NULL lap_time, no time_stream).
    /// Used for one-time backfill after upgrade.
    fn get_activities_needing_time_streams(&self) -> Result<Vec<String>, VeloqError> {
        with_reader(crate::persistence::fitness::performances::activities_needing_time_streams)
    }

    /// Wipe everything the engine can re-derive, resolving with what went.
    ///
    /// 734 ms on a 750-activity library, the worst of the three wipes, and it
    /// sits behind the clear-cache button. The write lock is still taken, what
    /// moves off the calling thread is the wait. The ceiling stays with the
    /// caller, and a second call is refused until the wipe, not the wait, ends.
    pub async fn run_clear_derived(&self) -> Result<DerivedClearCounts, VeloqError> {
        let slot = InFlight::claim(&CLEAR_DERIVED_IN_FLIGHT, "A clear is already running")?;
        let interrupted = retire_jobs_before_partial_clear();
        let handle = crate::persistence::clear_derived_background();
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let outcome = handle.wait();
                drop(slot);
                finish_partial_clear(interrupted);
                outcome
            })
            .await
            .unwrap_or_else(|e| Err(format!("Clear thread died without a result: {e}")))
            .map(|cleared| DerivedClearCounts {
                sections_removed: cleared.sections_removed,
                activities_removed: cleared.activities_removed,
                activities_kept: cleared.activities_kept,
            })
            .map_err(VeloqError::database)
    }

    /// Wipe the whole database, resolving once it has ended.
    ///
    /// The caller re-opens the engine after this, so the promise is what keeps
    /// the re-open ordered after the wipe. No deadline belongs here: a wipe
    /// that outlasts a suspension still finishes, and the re-open has to follow
    /// it however long that took. The slot is released by the wipe's own
    /// thread, so a second call is refused until the wipe, not the wait, ends.
    ///
    /// The heatmap tiles under `heatmap_tiles_path` go with it, whether or not
    /// this engine has the heatmap on: the path is set only when the heatmap
    /// turns on, and the login screen wipes before that.
    async fn run_clear_all(&self, heatmap_tiles_path: String) -> Result<(), VeloqError> {
        let slot = InFlight::claim(&CLEAR_ALL_IN_FLIGHT, "A clear is already running")?;
        retire_jobs_before_clear();
        let handle = crate::persistence::clear_all_background(Some(heatmap_tiles_path));
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let outcome = handle.wait();
                drop(slot);
                outcome
            })
            .await
            .unwrap_or_else(|e| Err(format!("Clear thread died without a result: {e}")))
            .map_err(VeloqError::database)
    }

    /// Drop the persistent engine entirely, closing the SQLite connection.
    /// The next call to `create()` will re-initialise from scratch.
    ///
    /// Every running job is asked to stop first. Nothing here waits for them:
    /// a cancel is cooperative and read between stages, so a worker already
    /// past its last check still finishes, and a detection that finishes
    /// after this applies into whatever database is open by then. What the
    /// cancel buys is that a job with any of its work left ahead of it stops
    /// before reaching the new library, which is the window the restore path
    /// opens when it calls this and then `initWithPath` on the restored file.
    fn destroy(&self) {
        cancel_every_job();
        info!("[VeloqEngine] Destroying persistent engine");
        crate::persistence::close_for_restore();
    }

    fn mark_for_recomputation(&self) -> Result<(), VeloqError> {
        with_engine(|e| {
            e.mark_for_recomputation();
            info!("[VeloqEngine] Marked for re-computation");
        })
    }

    fn set_name_translations(&self, route_word: String, section_word: String) {
        if let Ok(mut translations) = NAME_TRANSLATIONS.write() {
            translations.route_word = route_word;
            translations.section_word = section_word;
        }
    }

    /// Everything launch does to the engine once the library's identity is
    /// settled, in one call.
    ///
    /// The name translations, the heatmap toggle, an activity count and the
    /// stats the date-range store opens from were separate calls taken one
    /// after another before first paint. Each is under a millisecond against a
    /// real library, so what this saves is takes of the engine lock rather
    /// than a payload. The translations are a process global and
    /// take none.
    fn launch_data(
        &self,
        route_word: String,
        section_word: String,
        heatmap_tiles_path: Option<String>,
    ) -> Result<PersistentEngineStats, VeloqError> {
        self.set_name_translations(route_word, section_word);
        with_engine(|e| e.launch_data(heatmap_tiles_path))?
    }

    fn sections(&self) -> Arc<super::sections::SectionManager> {
        Arc::new(super::sections::SectionManager { _private: () })
    }

    fn activities(&self) -> Arc<super::activities::ActivityManager> {
        Arc::new(super::activities::ActivityManager { _private: () })
    }

    fn routes(&self) -> Arc<super::routes::RouteManager> {
        Arc::new(super::routes::RouteManager { _private: () })
    }

    fn maps(&self) -> Arc<super::maps::MapManager> {
        Arc::new(super::maps::MapManager { _private: () })
    }

    fn fitness(&self) -> Arc<super::fitness::FitnessManager> {
        Arc::new(super::fitness::FitnessManager { _private: () })
    }

    fn settings(&self) -> Arc<super::settings::SettingsManager> {
        Arc::new(super::settings::SettingsManager { _private: () })
    }

    fn detection(&self) -> Arc<super::detection::DetectionManager> {
        Arc::new(super::detection::DetectionManager { _private: () })
    }

    fn strength(&self) -> Arc<super::strength::StrengthManager> {
        Arc::new(super::strength::StrengthManager { _private: () })
    }

    fn heatmap(&self) -> Arc<super::tiles::HeatmapManager> {
        Arc::new(super::tiles::HeatmapManager { _private: () })
    }

    fn recordings(&self) -> Arc<super::recordings::RecordingManager> {
        Arc::new(super::recordings::RecordingManager { _private: () })
    }

    fn remote(&self) -> Arc<super::remote::RemoteManager> {
        Arc::new(super::remote::RemoteManager { _private: () })
    }

    fn sync(&self) -> Arc<crate::net::sync::SyncManager> {
        Arc::new(crate::net::sync::SyncManager { _private: () })
    }

    /// Copy the database to `dest_path` as the rollback a destructive clear
    /// stands on, off the JS thread.
    ///
    /// It takes the backup slot, one write at a time. The slot is the copy's,
    /// not the waiter's: a caller that gives up at its own ceiling leaves the
    /// copy running, and the next caller is refused until the copy ends rather
    /// than until somebody reads its outcome.
    async fn write_clear_snapshot(&self, dest_path: String) -> Result<(), VeloqError> {
        let slot = InFlight::claim(&BACKUP_IN_FLIGHT, "A backup is already running")?;
        let handle = backup_handle(&dest_path, None)?;
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let outcome = handle
                    .recv_blocking()
                    .unwrap_or_else(|| Err("Backup thread died without a result".to_string()));
                drop(slot);
                outcome
            })
            .await
            .unwrap_or_else(|e| Err(format!("Backup thread died without a result: {e}")))
            .map_err(VeloqError::database)
    }

    /// Write the athlete record as a compressed backup off the JS thread.
    ///
    /// The backup screen's read names the run while it goes, for `cancel_run`.
    /// A stopped run answers `Cancelled` and leaves the destination as it was.
    ///
    /// The record is written as a sealed container under the destination's
    /// `.sealed` name (`.zip` becomes `.sealed`) and the plain zip of that name
    /// is removed.
    async fn run_record_backup(
        &self,
        dest_path: String,
        scope: crate::persistence::record_backup::RecordScope,
        seal: FfiSeal,
    ) -> Result<(), VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        let slot = InFlight::claim(&BACKUP_IN_FLIGHT, "A backup is already running")?;
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let run = RunSlot::open(&RECORD_BACKUP_RUN, std::sync::Arc::clone(&cancel));
        let handle = backup_handle(&dest_path, Some((scope, cancel, seal)))?;
        let install = crate::persistence::engine_install();
        let started_at = crate::persistence::attempts::now_ms();
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let outcome = handle
                    .recv_blocking()
                    .unwrap_or_else(|| Err("Backup thread died without a result".to_string()));
                drop(run);
                drop(slot);
                record_archive_end(
                    install,
                    crate::persistence::job_runs::BackgroundJob::Backup,
                    started_at,
                    &outcome,
                    |()| 1,
                );
                outcome
            })
            .await
            .unwrap_or_else(|e| Err(format!("Backup thread died without a result: {e}")))
            .map_err(job_error)
    }

    /// Seal every ride into one pack per calendar month, and a manifest naming
    /// them, into `staging_dir`, and resolve with what was staged.
    ///
    /// Only a month whose rides or bytes changed since the last run is sealed
    /// again, so a run on an unchanged library stages the manifest alone. The
    /// first run seals the whole library, so it runs on a thread and connection
    /// of its own and the call resolves when it ends. The caller carries each
    /// staged object and calls only for a library sealed under `seal`. A stopped
    /// run answers `Cancelled`, stages nothing and leaves the state as it was.
    ///
    /// `carrier_rides` are the rides the manifests the carriers hold under
    /// `seal` list. A library that has not sealed under `seal` before cannot
    /// tell a ride it deleted from one it lost, so a run there that would leave
    /// one of them out is refused, stages nothing, and leaves the carriers'
    /// packs as they are.
    async fn run_pack_backup(
        &self,
        staging_dir: String,
        seal: FfiSeal,
        carrier_rides: Vec<String>,
    ) -> Result<crate::persistence::seal::pack_run::PackRun, VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        let slot = InFlight::claim(&PACK_BACKUP_IN_FLIGHT, "A pack backup is already running")?;
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let run = RunSlot::open(&PACK_BACKUP_RUN, std::sync::Arc::clone(&cancel));
        let install = crate::persistence::engine_install();
        let started_at = crate::persistence::attempts::now_ms();
        let db_path = with_reader(|conn| conn.path().map(str::to_string))?
            .filter(|path| !path.is_empty())
            .ok_or(VeloqError::NotInitialized)?;
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let outcome = crate::persistence::seal::pack_run::run_pack_backup_at(
                    &db_path,
                    std::path::Path::new(&staging_dir),
                    &seal,
                    &|| {
                        if cancel.load(std::sync::atomic::Ordering::SeqCst) {
                            Some(crate::persistence::export::JOB_CANCELLED.to_string())
                        } else if crate::persistence::engine_install() != install {
                            Some("The library was wiped while the backup ran".to_string())
                        } else {
                            None
                        }
                    },
                    &carrier_rides,
                );
                drop(run);
                drop(slot);
                record_archive_end(
                    install,
                    crate::persistence::job_runs::BackgroundJob::Backup,
                    started_at,
                    &outcome,
                    |run| u32::try_from(run.staged.len()).unwrap_or(u32::MAX),
                );
                outcome
            })
            .await
            .unwrap_or_else(|e| Err(format!("Backup thread died without a result: {e}")))
            .map_err(job_error)
    }

    /// Seal the library's wellness rows into one object in `staging_dir`, and
    /// resolve with what was staged.
    ///
    /// `chosen` is the athlete's choice of the wellness scope: without it
    /// nothing is read or staged. The object is staged again only when its
    /// rows or key changed since the last run. Off the JS thread, on a
    /// connection of its own. A stopped run answers `Cancelled`, stages
    /// nothing and leaves the state as it was.
    async fn run_wellness_backup(
        &self,
        staging_dir: String,
        seal: FfiSeal,
        chosen: bool,
    ) -> Result<crate::persistence::seal::wellness::WellnessRun, VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        let slot = InFlight::claim(
            &WELLNESS_BACKUP_IN_FLIGHT,
            "A wellness backup is already running",
        )?;
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let run = RunSlot::open(&WELLNESS_BACKUP_RUN, std::sync::Arc::clone(&cancel));
        let install = crate::persistence::engine_install();
        let started_at = crate::persistence::attempts::now_ms();
        let db_path = with_reader(|conn| conn.path().map(str::to_string))?
            .filter(|path| !path.is_empty())
            .ok_or(VeloqError::NotInitialized)?;
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let outcome = crate::persistence::seal::wellness::run_wellness_backup_at(
                    &db_path,
                    std::path::Path::new(&staging_dir),
                    &seal,
                    chosen,
                    &|| {
                        if cancel.load(std::sync::atomic::Ordering::SeqCst) {
                            Some(crate::persistence::export::JOB_CANCELLED.to_string())
                        } else if crate::persistence::engine_install() != install {
                            Some("The library was wiped while the backup ran".to_string())
                        } else {
                            None
                        }
                    },
                );
                drop(run);
                drop(slot);
                record_archive_end(
                    install,
                    crate::persistence::job_runs::BackgroundJob::Backup,
                    started_at,
                    &outcome,
                    |run| run.rows,
                );
                outcome
            })
            .await
            .unwrap_or_else(|e| Err(format!("Backup thread died without a result: {e}")))
            .map_err(job_error)
    }

    /// Write back the wellness rows of the sealed object at `path`, each
    /// replacing a row of the same key, and resolve the days they hold.
    /// Answers the rows written. An object that does not authenticate is
    /// refused whole and writes nothing. Off the JS thread, on a connection of
    /// its own.
    async fn import_wellness(&self, path: String, seal: FfiSeal) -> Result<u32, VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        let install = crate::persistence::engine_install();
        let db_path = with_reader(|conn| conn.path().map(str::to_string))?
            .filter(|path| !path.is_empty())
            .ok_or(VeloqError::NotInitialized)?;
        let written = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let bytes =
                    std::fs::read(&path).map_err(|e| VeloqError::database(e.to_string()))?;
                // Only the object's own bytes are `ParseError`: a caller owes
                // the object on any other failure.
                let tables = crate::persistence::seal::wellness::read_wellness(&bytes, &seal.dek)
                    .map_err(|e| VeloqError::ParseError { msg: e.to_string() })?;
                let conn = crate::persistence::seal::pack_run::open_run_connection(&db_path)
                    .map_err(VeloqError::database)?;
                let moved = || crate::persistence::engine_install() != install;
                let mut written = 0;
                let landed =
                    crate::persistence::seal::pack_restore::guarded_piece(&conn, &moved, || {
                        written =
                            crate::persistence::seal::wellness::place_wellness(&conn, &tables)?;
                        crate::persistence::seal::wellness::resolve_restored(&conn)
                    })
                    .map_err(VeloqError::database)?;
                if !landed {
                    return Err(VeloqError::database(LIBRARY_MOVED));
                }
                Ok::<u32, VeloqError>(written)
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))??;
        if written > 0 {
            crate::observer::notify(crate::observer::Announcement::BodyStored {
                kind: "wellness".to_string(),
                activity_id: String::new(),
            });
        }
        Ok(written)
    }

    /// Place the rows of the sealed activity object at `path` (the recorded
    /// strength sessions, their sets and their heart rate) after the record
    /// they were written with. Answers the rows placed. An object that does
    /// not authenticate is refused whole and writes nothing. Off the JS
    /// thread.
    async fn import_activity_object(&self, path: String, seal: FfiSeal) -> Result<u32, VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        let install = crate::persistence::engine_install();
        let payload = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let bytes =
                    std::fs::read(&path).map_err(|e| VeloqError::database(e.to_string()))?;
                // Only the object's own bytes are `ParseError`: a caller owes
                // the object on any other failure.
                crate::persistence::seal::activity::read_activity(&bytes, &seal.dek)
                    .map_err(|msg| VeloqError::ParseError { msg })
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))??;
        let named = record_accounts(payload.athlete_id.as_deref(), &payload.entries);
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || refuse_another_signed_in_athlete(&named))
            .await
            .map_err(|e| VeloqError::database(e.to_string()))??;
        let _writer = claim_record_restore().await?;
        let result =
            crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
                engine.restore_activity_payload(payload)
            })
            .await
            .ok_or_else(|| library_gone(install))??;
        crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        Ok(result.placed)
    }

    /// Import the zip at `path`, whatever the athlete exported or backed up.
    /// A library export restores its record and stores each ride under the
    /// key it was packed with. A sealed one needs `secret`, a missing or wrong
    /// one is refused before anything is written. A record restores through
    /// the versioned record restore, and a zip of recordings starts the file
    /// import. Off the JS thread.
    async fn import_archive(
        &self,
        path: String,
        secret: Option<Vec<u8>>,
    ) -> Result<FfiArchiveImport, VeloqError> {
        let key = match secret.filter(|secret| !secret.is_empty()) {
            Some(secret) => ArchiveSecret::Typed(secret),
            None => ArchiveSecret::None,
        };
        import_archive_with(path, key).await
    }

    /// `import_archive` of a sealed zip opened with the platform key in place
    /// of a typed secret.
    async fn import_archive_with_platform_key(
        &self,
        path: String,
        platform_key: Vec<u8>,
    ) -> Result<FfiArchiveImport, VeloqError> {
        let key = platform_key_from(&platform_key)?;
        import_archive_with(path, ArchiveSecret::Platform(key)).await
    }

    /// Run the checks a restore of the record would run, the version, row
    /// content and both athlete checks, and write nothing. Off the JS thread,
    /// since it inflates an archive. Returns when the record was written,
    /// which a zip's file time does not keep through every restore, and what
    /// it would place.
    async fn check_record(
        &self,
        source: FfiRecordSource,
        secret: Option<Vec<u8>>,
    ) -> Result<FfiRecordCheck, VeloqError> {
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let (payload, sealed) = match source {
                    FfiRecordSource::Zip { path } => {
                        crate::persistence::record_backup::read_record_file(
                            &path,
                            secret.as_deref(),
                        )
                        .map(|opened| (opened.payload, opened.sealed))
                    }
                    FfiRecordSource::Json { json } => {
                        crate::persistence::record_restore::parse_record_payload(&json)
                            .and_then(|payload| {
                                crate::persistence::record_backup::check_record_version(
                                    payload.version,
                                )
                                .map(|()| payload)
                            })
                            .map(|payload| (payload, false))
                    }
                }?;
                check_record_payload(&payload, sealed)
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
    }

    /// `check_record` of a record file opened with the platform key in place
    /// of a typed secret.
    async fn check_record_with_platform_key(
        &self,
        path: String,
        platform_key: Vec<u8>,
    ) -> Result<FfiRecordCheck, VeloqError> {
        let key = platform_key_from(&platform_key)?;
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let opened = crate::persistence::record_backup::read_record_file_with_platform_key(
                    &path, &key,
                )?;
                check_record_payload(&opened.payload, opened.sealed)
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
    }

    /// A new random 32-byte platform key, for the operating system's key store.
    fn make_platform_key(&self) -> Result<Vec<u8>, VeloqError> {
        let mut rng = crate::persistence::seal::OsRandom;
        crate::persistence::seal::make_platform_key(&mut rng)
            .map(|key| key.as_bytes().to_vec())
            .map_err(seal_error)
    }

    /// The same data key with its platform wrap made or replaced under
    /// `platform_key`, every other wrap kept.
    fn wrap_platform_key(
        &self,
        seal: FfiSeal,
        platform_key: Vec<u8>,
    ) -> Result<FfiSeal, VeloqError> {
        let key = platform_key_from(&platform_key)?;
        let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
        let mut rng = crate::persistence::seal::OsRandom;
        crate::persistence::seal::rewrap_platform(&sealing, &key, &mut rng)
            .map(FfiSeal::from)
            .map_err(seal_error)
    }

    /// The id of the data key a sealed file is sealed under, which names the
    /// platform key to try, or `None` for a file that is not sealed. Off the
    /// JS thread, since it reads the file.
    async fn sealed_key_id(&self, path: String) -> Result<Option<Vec<u8>>, VeloqError> {
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || crate::persistence::record_backup::sealed_key_id(&path))
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
            .map(|id| id.map(|id| id.to_vec()))
            .map_err(VeloqError::database)
    }

    /// The data key a sealed record file holds, opened with `secret` or, when
    /// none is given, with the platform key. It opens the ride packs sealed
    /// beside the record. A plain zip holds no key and is refused. Off the JS
    /// thread, since a typed secret costs a key derivation.
    async fn read_record_seal(
        &self,
        path: String,
        secret: Option<Vec<u8>>,
        platform_key: Option<Vec<u8>>,
    ) -> Result<FfiSeal, VeloqError> {
        let platform_key = platform_key.as_deref().map(platform_key_from).transpose()?;
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let opened = match &platform_key {
                    Some(key) if secret.is_none() => {
                        crate::persistence::record_backup::read_record_file_with_platform_key(
                            &path, key,
                        )
                    }
                    _ => crate::persistence::record_backup::read_record_file(
                        &path,
                        secret.as_deref(),
                    ),
                }?;
                opened
                    .sealing
                    .map(|sealing| FfiSeal::from(&sealing))
                    .ok_or_else(|| "This record file is not sealed, so it holds no key".to_string())
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
            .map_err(VeloqError::database)
    }

    /// What the sealed manifest at `path` lists: the packs, newest month
    /// first, with the ride count and the bytes a restore would fetch.
    async fn read_pack_offer(
        &self,
        path: String,
        seal: FfiSeal,
    ) -> Result<crate::persistence::seal::pack_restore::PackOffer, VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
                crate::persistence::seal::pack_restore::read_pack_offer(&bytes, &seal.dek)
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
            .map_err(VeloqError::database)
    }

    /// The ride keys the sealed manifest at `path` lists across its packs,
    /// each once, opened under `seal`. Off the JS thread, since it reads the
    /// file.
    async fn read_manifest_rides(
        &self,
        path: String,
        seal: FfiSeal,
    ) -> Result<Vec<String>, VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
                crate::persistence::seal::pack_restore::read_manifest_rides(&bytes, &seal.dek)
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
            .map_err(VeloqError::database)
    }

    /// Where each of `keys` stands in the library: gone from it, held back
    /// because a part is owed a repair or its original is lost, or else held.
    fn ride_holds(
        &self,
        keys: Vec<String>,
    ) -> Result<crate::persistence::seal::pack_restore::RideHolds, VeloqError> {
        with_reader_try(|conn| crate::persistence::seal::pack_restore::ride_holds(conn, &keys))
    }

    /// Store the rides of the sealed pack at `path`, skipping those the
    /// library already holds. When `manifest_path` is given, the pack is
    /// checked against the manifest's listing of the object `name`, and a
    /// mismatch is reported while its rides are still stored. A pack that
    /// does not authenticate is refused whole and writes nothing. Off the JS
    /// thread, on a connection of its own.
    async fn import_pack(
        &self,
        path: String,
        manifest_path: Option<String>,
        name: String,
        seal: FfiSeal,
    ) -> Result<crate::persistence::seal::pack_restore::PackImport, VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        let install = crate::persistence::engine_install();
        let db_path = with_reader(|conn| conn.path().map(str::to_string))?
            .filter(|path| !path.is_empty())
            .ok_or(VeloqError::NotInitialized)?;
        let done = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let bytes =
                    std::fs::read(&path).map_err(|e| VeloqError::database(e.to_string()))?;
                let manifest = manifest_path
                    .map(|path| {
                        let listed = std::fs::read(&path)
                            .map_err(|e| VeloqError::database(e.to_string()))?;
                        crate::persistence::seal::pack::read_manifest(&listed, &seal.dek)
                            .map_err(|e| VeloqError::ParseError { msg: e.to_string() })
                    })
                    .transpose()?;
                let listing = manifest.as_ref().map(|manifest| {
                    crate::persistence::seal::pack_restore::Listing {
                        manifest,
                        name: &name,
                    }
                });
                let conn = crate::persistence::seal::pack_run::open_run_connection(&db_path)
                    .map_err(VeloqError::database)?;
                let moved = || crate::persistence::engine_install() != install;
                if moved() {
                    return Err(VeloqError::database(LIBRARY_MOVED));
                }
                let done = crate::persistence::seal::pack_restore::import_pack_until(
                    &conn, &bytes, &seal.dek, listing, &moved,
                )
                .map_err(|failure| match failure {
                    // Only the pack's own bytes are `ParseError`: a caller
                    // owes the month on any other failure.
                    crate::persistence::seal::pack_restore::StoreFailure::Unreadable(msg) => {
                        VeloqError::ParseError { msg }
                    }
                    crate::persistence::seal::pack_restore::StoreFailure::Storage(msg) => {
                        VeloqError::database(msg)
                    }
                })?;
                if moved() {
                    return Err(VeloqError::database(LIBRARY_MOVED));
                }
                Ok::<_, VeloqError>(done)
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))??;
        // Screens open on the library while its rides come back.
        if done.stored > 0 {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
        Ok(done)
    }

    /// The sealed packs a carrier holds that would restore a ride's stored
    /// track or series that failed its check, newest month first. Empty when
    /// nothing is owed. The caller fetches each and hands it to
    /// `repair_from_pack`.
    fn packs_owed_repair(&self) -> Result<Vec<String>, VeloqError> {
        with_reader_try(crate::net::import::repair::packs_owed_repair)
    }

    /// Record that the destinations in `took` hold a staged object, and mark
    /// it carried once no destination in `missed`, the others the run reached,
    /// lacks it: a pack's month, the activity object or the wellness object.
    /// `name` is the object's name as the run staged it.
    fn mark_pack_carried(
        &self,
        name: String,
        took: Vec<String>,
        missed: Vec<String>,
    ) -> Result<(), VeloqError> {
        crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::seal::pack_run::mark_pack_carried(conn, &name, &took, &missed)
                .map_err(|error| error.to_string())?;
            crate::persistence::seal::activity::mark_activity_carried(conn, &name, &took, &missed)?;
            crate::persistence::seal::wellness::mark_wellness_carried(conn, &name, &took, &missed)
        })
        .ok_or(VeloqError::NotInitialized)?
        .map_err(VeloqError::database)
    }

    /// Restore the damaged or lost tracks and series of the rides the sealed
    /// pack at `path` holds, and answer how many parts were written back. A
    /// pack that does not authenticate is refused whole and writes nothing.
    async fn repair_from_pack(&self, path: String, seal: FfiSeal) -> Result<u32, VeloqError> {
        let seal = crate::persistence::seal::Sealing::try_from(seal)?;
        crate::persistence::with_persistent_engine_blocking(move |engine| {
            let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
            crate::net::import::repair::repair_from_pack(engine, &bytes, &seal.dek)
                .map(|pass| pass.from_pack)
        })
        .await
        .ok_or(VeloqError::NotInitialized)?
        .map_err(VeloqError::database)
    }

    /// Apply record JSON off the JS thread, including converted legacy records.
    async fn restore_record_json(
        &self,
        json: String,
    ) -> Result<FfiRecordRestoreResult, VeloqError> {
        let install = crate::persistence::engine_install();
        let payload = crate::persistence::record_restore::parse_record_payload(&json)?;
        let _writer = claim_record_restore().await?;
        restore_record_payload(install, payload).await
    }

    /// Drop what an import left at the athlete's word. Without `waiting` it is
    /// the paused import, leaving the library and the records already waiting
    /// as they are. With it, it is the records still waiting to be placed,
    /// keeping what was placed and any paused import.
    async fn discard_record_import(&self, waiting: bool) -> Result<(), VeloqError> {
        crate::persistence::with_persistent_engine_blocking(move |engine| {
            if waiting {
                engine.discard_unplaced_records()
            } else {
                engine.discard_paused_import()
            }
        })
        .await
        .ok_or(VeloqError::NotInitialized)?
        .map_err(VeloqError::database)
    }

    /// List decisions that still await their activity or matching ground.
    async fn get_unplaced_backup_records(
        &self,
    ) -> Result<Vec<crate::persistence::record_restore::UnplacedRecord>, VeloqError> {
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(|| {
                with_reader(crate::persistence::record_restore::unplaced_records_from_conn)
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))??
            .map_err(VeloqError::database)
    }

    /// Write the whole library to one zip, from a start date on when one is
    /// given. Decrypted, it holds the record as JSON, the library tables and
    /// every ride as a FIT file beside its rows and any kept original.
    /// Encrypted, it holds the sealed objects a backup carrier holds, sealed
    /// under `seal`; without `seal` it is refused before anything is written.
    ///
    /// It runs on its own thread and connection, and a stop reaches it through
    /// `cancel_run` by the id its slot holds.
    async fn run_library_export(
        &self,
        dest_path: String,
        options: crate::persistence::library_export::LibraryExportOptions,
        seal: Option<FfiSeal>,
    ) -> Result<crate::persistence::library_export::LibraryExportResult, VeloqError> {
        let seal = seal
            .map(crate::persistence::seal::Sealing::try_from)
            .transpose()?;
        let slot = InFlight::claim(&BULK_EXPORT_IN_FLIGHT, "An export is already running")?;
        let progress =
            std::sync::Arc::new(crate::persistence::export::BulkExportProgress::default());
        let run = RunSlot::open(&BULK_EXPORT_RUN, std::sync::Arc::clone(&progress));
        let install = crate::persistence::engine_install();
        let started_at = crate::persistence::attempts::now_ms();
        let db_path = with_reader(|conn| conn.path().map(str::to_string))?
            .filter(|path| !path.is_empty())
            .ok_or(VeloqError::NotInitialized)?;
        let handle = crate::persistence::export::library_export_background(
            db_path, options, seal, &dest_path, progress,
        );

        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let outcome = handle
                    .recv_blocking()
                    .unwrap_or_else(|| Err("Export thread died without a result".to_string()));
                drop(run);
                drop(slot);
                let outcome = settle_bulk_export(
                    install,
                    crate::persistence::engine_install(),
                    &dest_path,
                    outcome,
                );
                record_archive_end(
                    install,
                    crate::persistence::job_runs::BackgroundJob::GpxExport,
                    started_at,
                    &outcome,
                    |result| result.rides,
                );
                outcome
            })
            .await
            .unwrap_or_else(|e| Err(format!("Export thread died without a result: {e}")))
            .map_err(job_error)
    }
}

/// What an import into a library that was wiped or replaced under it fails with.
const LIBRARY_MOVED: &str = "The library changed during the restore";

/// Why a restore's engine call answered nothing: the library it started
/// against was replaced, or the engine is not open.
fn library_gone(install: u64) -> VeloqError {
    if crate::persistence::engine_install() == install {
        VeloqError::NotInitialized
    } else {
        VeloqError::database(LIBRARY_MOVED)
    }
}

/// Restore the record of an opened archive and store its rides. The archive
/// is a library export or a record: recordings are the file import's.
pub(crate) async fn import_prepared(
    path: std::path::PathBuf,
    prepared: crate::persistence::archive_import::Prepared,
) -> Result<FfiArchiveImport, VeloqError> {
    import_prepared_counted(path, prepared)
        .await
        .map_err(|(why, _)| why)
}

/// [`import_prepared`] that says what the rides already written stored when it
/// fails, for the job that reports them.
pub(crate) async fn import_prepared_counted(
    path: std::path::PathBuf,
    prepared: crate::persistence::archive_import::Prepared,
) -> Result<FfiArchiveImport, (VeloqError, crate::net::import::Progress)> {
    let none = crate::net::import::Progress::default;
    let install = crate::persistence::engine_install();
    let form = prepared.form;
    let record = match prepared.record.as_ref() {
        Some(opened) => Some(
            restore_record_payload(install, opened.payload.clone())
                .await
                .map_err(|e| (e, none()))?,
        ),
        None => None,
    };
    let rides = crate::runtime::ASYNC_RUNTIME
        .spawn_blocking(move || crate::net::import::archive::rides(install, &path, &prepared))
        .await
        .map_err(|e| (VeloqError::database(e.to_string()), none()))?
        .map_err(|(why, kept)| (VeloqError::database(why), kept))?;
    crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    Ok(FfiArchiveImport {
        form,
        record,
        rides_stored: rides.stored,
        rides_skipped: rides.skipped,
        rides_refused: rides.refused,
        job_started: false,
        refused_by: None,
    })
}

/// Read what the zip at `path` is and open its record with `key`, off the JS
/// thread, then import it: a library export restores its record and rides, a
/// record restores as it always has, and a zip of recordings starts the file
/// import.
async fn import_archive_with(
    path: String,
    key: ArchiveSecret,
) -> Result<FfiArchiveImport, VeloqError> {
    use crate::persistence::archive_import::{ArchiveForm, ArchiveKey, prepare};
    let location = std::path::PathBuf::from(&path);
    let opened = location.clone();
    let prepared = crate::runtime::ASYNC_RUNTIME
        .spawn_blocking(move || {
            let key = match &key {
                ArchiveSecret::None => ArchiveKey::None,
                ArchiveSecret::Typed(secret) => ArchiveKey::Secret(secret),
                ArchiveSecret::Platform(key) => ArchiveKey::Platform(key),
            };
            prepare(&opened, key)
        })
        .await
        .map_err(|e| VeloqError::database(e.to_string()))??;
    if prepared.form == ArchiveForm::Files {
        let install = crate::persistence::engine_install();
        let started =
            crate::net::import::start(install, location, crate::net::import::Origin::Opened);
        return Ok(FfiArchiveImport {
            form: ArchiveForm::Files,
            record: None,
            rides_stored: 0,
            rides_skipped: 0,
            rides_refused: 0,
            job_started: started.is_ok(),
            refused_by: started.err(),
        });
    }
    let _writer = claim_record_restore().await?;
    import_prepared(location, prepared).await
}

/// The claim a record restore holds while it writes, refused when another bulk
/// writer runs. The import job holds its own and restores through
/// [`import_prepared`] without taking a second.
async fn claim_record_restore() -> Result<crate::net::garmin::pull::RestoreClaim, VeloqError> {
    crate::net::garmin::pull::claim_for_restore(crate::persistence::engine_install())
        .await
        .map_err(|held| VeloqError::Busy {
            msg: format!("not restored: {held} is running"),
        })
}

/// The key an archive import opens a sealed record with, owned so it crosses
/// to the blocking thread.
enum ArchiveSecret {
    None,
    Typed(Vec<u8>),
    Platform(crate::persistence::seal::PlatformKey),
}

/// Record an archive job's run in the library it started against, through
/// [`crate::persistence::export::record_archive_run`]. `written` counts what
/// a finished run wrote.
fn record_archive_end<T>(
    install: u64,
    job: crate::persistence::job_runs::BackgroundJob,
    started_at: i64,
    outcome: &Result<T, String>,
    written: impl FnOnce(&T) -> u32,
) {
    let ended = match outcome {
        Ok(value) => Ok(written(value)),
        Err(text) => Err(text.as_str()),
    };
    let _ = crate::persistence::with_persistent_engine_for(install, |engine| {
        crate::persistence::export::record_archive_run(&engine.db, job, started_at, ended);
    });
}

/// What an export answers once its worker has ended. A library wiped while it
/// ran is not the one the caller asked about, so its counts and its file are
/// not owed on.
fn settle_bulk_export<T>(
    started_in: u64,
    now: u64,
    dest_path: &str,
    outcome: Result<T, String>,
) -> Result<T, String> {
    if started_in == now {
        return outcome;
    }
    let _ = std::fs::remove_file(dest_path);
    Err("The library was wiped while the export ran".to_string())
}

#[cfg(test)]
#[path = "tests/platform_key_exports.rs"]
mod platform_key_export_tests;

#[cfg(test)]
#[path = "tests/engine_clear_detection.rs"]
mod clear_detection_tests;

#[cfg(test)]
#[path = "tests/pack_backup.rs"]
mod pack_backup_tests;

#[cfg(test)]
#[path = "tests/backup_cross_import.rs"]
mod backup_cross_import_tests;

#[cfg(test)]
#[path = "tests/record_restore_without_runtime.rs"]
mod record_restore_without_runtime;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::persistent_engine_ffi::SECTION_DETECTION_HANDLE;
    use crate::poison::Recover;
    use crate::test_globals::{init_global_engine, serial_global_state};
    use crate::with_persistent_engine;
    use tracematch::GpsPoint;

    fn seed_activity(id: &str) {
        with_persistent_engine(|e| {
            let track: Vec<GpsPoint> = (0..8)
                .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
                .collect();
            e.add_activity(id.to_string(), track, "Ride".into())
                .expect("add activity");
            e.update_activity_metadata(
                id,
                Some(1_700_000_000),
                Some("ride"),
                Some(1000.0),
                Some(600),
            )
            .expect("metadata");
            e.db.execute(
                "INSERT OR IGNORE INTO activity_bodies (activity_id, date, raw)
                 VALUES (?1, 1700000000, '{}')",
                [id],
            )
            .expect("body");
            crate::persistence::streams::connect_intervals_holding_synced_rows(&e.db);
        })
        .expect("engine");
    }

    #[test]
    fn create_on_a_live_engine_keeps_it_and_destroy_drops_it() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("engine.db");
        seed_activity("a1");

        let engine =
            VeloqEngine::create(tmp.path().join("other.db").to_string_lossy().into_owned());
        assert!(engine.is_initialized());
        assert_eq!(
            engine.activities().get_count().unwrap(),
            1,
            "a second create must not reopen"
        );

        engine.destroy();
        assert!(!engine.is_initialized());
        assert!(matches!(
            engine.activities().get_count(),
            Err(VeloqError::NotInitialized)
        ));
        assert!(matches!(
            engine.get_stats(),
            Err(VeloqError::NotInitialized)
        ));
    }

    #[test]
    fn destroy_keeps_a_native_push_from_opening_the_file_being_replaced() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("restore-window.db");
        let path = tmp.path().join("restore-window.db");
        let engine = VeloqEngine;
        engine.destroy();

        assert!(
            crate::push::prepare_native_session(&path.to_string_lossy(), "api_key", "secret", "i1")
                .is_err(),
            "a push must stop while restore has the engine closed"
        );
        assert!(!engine.is_initialized());
        VeloqEngine::create(path.to_string_lossy().into_owned());
        assert!(engine.is_initialized());
    }

    #[test]
    fn test_destroy_unbinds_read_pool() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("destroy-read-pool.db");
        let engine = VeloqEngine;

        assert!(crate::persistence::read_pool::with_read_conn(|_| ()).is_some());
        engine.destroy();
        assert!(
            crate::persistence::read_pool::with_read_conn(|_| ()).is_none(),
            "destroy must refuse reads from the closed library"
        );
    }

    /// Scenario: a library upgraded from a build that kept no activity lines
    /// is opened.
    ///
    /// Expected behaviour: the open writes a line for every stored track
    /// without the athlete doing anything.
    #[test]
    fn create_writes_the_lines_an_upgrade_left_owed() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("owed-lines.db");
        seed_activity("a1");
        seed_activity("a2");
        with_persistent_engine(|e| e.db.execute("DELETE FROM activity_lines", []).unwrap())
            .expect("engine");
        let path = tmp.path().join("owed-lines.db");
        crate::persistence::clear_persistent_engine();

        let engine = VeloqEngine::create(path.to_string_lossy().into_owned());
        let lines = || {
            with_persistent_engine(|e| {
                e.db.query_row("SELECT count(*) FROM activity_lines", [], |row| {
                    row.get::<_, i64>(0)
                })
                .unwrap()
            })
            .expect("engine")
        };
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
        while lines() < 2 && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(lines(), 2, "every stored track has a line after the open");
        engine.destroy();
    }

    #[test]
    fn stats_report_an_unreadable_count_rather_than_an_empty_library() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("stats_unreadable.db");
        seed_activity("a1");
        let engine = VeloqEngine;
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        assert!(matches!(
            crate::persistence::pooled_stats(&conn),
            Err(VeloqError::Database { .. })
        ));
        assert_eq!(engine.get_stats().unwrap().activity_count, 1);
    }

    #[test]
    fn pooled_stats_equal_the_engines_after_each_kind_of_write() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("stats_parity.db");
        let engine = VeloqEngine;
        let parity = |when: &str| {
            let pooled = engine.get_stats().unwrap();
            let mut own = with_persistent_engine(|e| e.stats().unwrap()).unwrap();
            // Process-wide figures that move between the two reads, not rows.
            own.sqlite_heap_bytes = pooled.sqlite_heap_bytes;
            own.satellite_cache_bytes = pooled.satellite_cache_bytes;
            assert_eq!(format!("{pooled:?}"), format!("{own:?}"), "after {when}");
            pooled
        };
        parity("init");
        seed_activity("a1");
        seed_activity("a2");
        assert_eq!(parity("an add").activity_count, 2);
        with_persistent_engine(|e| e.mark_sections_dirty()).unwrap();
        assert!(parity("a sections mark").sections_dirty);
        with_persistent_engine(|e| {
            e.db.execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
                 VALUES ('g1', 'a1', '[\"a1\",\"a2\"]', 'Ride', 2)",
                [],
            )
            .unwrap();
            e.adopt_committed_groups();
            e.set_groups_dirty(true);
        })
        .unwrap();
        let grouped = parity("a regroup");
        assert_eq!(grouped.group_count, 1);
        assert!(grouped.groups_dirty);
        with_persistent_engine(|e| e.clear().unwrap()).unwrap();
        let cleared = parity("a clear");
        assert_eq!(cleared.activity_count, 0);
        assert_eq!(cleared.group_count, 0);
    }

    #[test]
    fn record_json_restore_runs_off_thread_and_returns_placement_counts() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("record-json.db");
        let _credentials = crate::net::sync::test_credentials();
        let json = serde_json::json!({
            "version": 1,
            "entries": [{"table": "settings", "values": {"key": "units", "value": "miles"}}]
        });
        let result = crate::runtime::block_on(VeloqEngine.restore_record_json(json.to_string()))
            .expect("restore record JSON");
        assert_eq!((result.placed, result.unplaced), (1, 0));
        let stored = with_persistent_engine(|e| e.get_setting("units").unwrap()).unwrap();
        assert_eq!(stored.as_deref(), Some("miles"));
    }

    #[test]
    fn record_restore_rejects_another_signed_in_athlete_before_writing() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("record-owner.db");
        crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
            .unwrap();
        let json = serde_json::json!({
            "version": 1,
            "athlete_id": "athlete-2",
            "entries": [{"table": "settings", "values": {"key": "units", "value": "miles"}}]
        });
        let result = crate::runtime::block_on(VeloqEngine.restore_record_json(json.to_string()));
        crate::net::sync::clear_test_credentials();
        assert!(result.is_err());
        let stored = with_persistent_engine(|e| e.get_setting("units").unwrap()).unwrap();
        assert_eq!(stored, None);
    }

    /// Scenario: a phone restored from a device backup holds a decisions zip,
    /// and the launch decides whether to offer it before anyone taps Restore.
    ///
    /// Expected behaviour: the check refuses exactly what the restore would
    /// refuse, another signed-in athlete, a library held by another athlete,
    /// a newer format, a row whose content cannot be placed and nobody signed
    /// in, and it writes nothing either way.
    #[test]
    fn record_zip_check_refuses_what_the_restore_refuses_and_writes_nothing() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("record-zip-check.db");
        let zip = |athlete: &str, version: u32| {
            let path = tmp.path().join(format!("{athlete}-{version}.zip"));
            let payload = serde_json::from_value(serde_json::json!({
                "version": version,
                "athlete_id": athlete,
                "entries": [{"table": "settings", "values": {"key": "units", "value": "miles"}}]
            }))
            .unwrap();
            crate::persistence::record_backup::write_record_zip(&payload, path.to_str().unwrap())
                .unwrap();
            path.to_str().unwrap().to_string()
        };
        let check = |path: String| {
            crate::runtime::block_on(VeloqEngine.check_record(FfiRecordSource::Zip { path }, None))
        };

        crate::net::sync::clear_test_credentials();
        assert!(
            check(zip("athlete-1", 1)).is_err(),
            "checked with nobody signed in"
        );

        crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
            .unwrap();
        let own = check(zip("athlete-1", 1));
        let dated_path = tmp.path().join("dated.zip");
        let dated_payload = serde_json::from_value(serde_json::json!({
            "version": 1,
            "athlete_id": "athlete-1",
            "written_at": "2026-10-01T12:00:00.000Z",
            "device_name": "  Kestrel Tablet  ",
            "entries": []
        }))
        .unwrap();
        crate::persistence::record_backup::write_record_zip(
            &dated_payload,
            dated_path.to_str().unwrap(),
        )
        .unwrap();
        let dated = check(dated_path.to_str().unwrap().to_string());
        let other = check(zip("athlete-2", 1));
        let newer = check(zip("athlete-1", 2));
        with_persistent_engine(|e| e.sign_in_for_test("athlete-3").unwrap());
        let held_by_another = check(zip("athlete-1", 1));
        with_persistent_engine(|e| e.sign_in_for_test("athlete-1").unwrap());
        let unreadable_path = tmp.path().join("unreadable.zip");
        let unreadable_payload = serde_json::from_value(serde_json::json!({
            "version": 1,
            "athlete_id": "athlete-1",
            "entries": [{"table": "section_intents",
                         "values": {"id": "x", "kind": "named", "polyline_json": "not json"}}]
        }))
        .unwrap();
        crate::persistence::record_backup::write_record_zip(
            &unreadable_payload,
            unreadable_path.to_str().unwrap(),
        )
        .unwrap();
        let unreadable = check(unreadable_path.to_str().unwrap().to_string());
        crate::net::sync::clear_test_credentials();

        assert!(
            own.is_ok(),
            "refused the signed-in athlete's own zip: {own:?}"
        );
        let own = own.unwrap();
        assert_eq!(own.written_at, None, "an undated zip named a time");
        assert_eq!(own.device_name, None, "a zip naming no phone named one");
        let dated = dated.unwrap();
        assert_eq!(
            dated.written_at.as_deref(),
            Some("2026-10-01T12:00:00.000Z"),
            "the check lost the time the zip was written"
        );
        assert_eq!(
            dated.device_name.as_deref(),
            Some("Kestrel Tablet"),
            "the check lost the phone that wrote the zip"
        );
        assert!(other.is_err(), "accepted another signed-in athlete's zip");
        assert!(
            newer.is_err(),
            "accepted a format this build cannot restore"
        );
        assert!(
            held_by_another.is_err(),
            "accepted a zip for a library another athlete holds"
        );
        assert!(
            unreadable.is_err(),
            "accepted a zip holding a row no library could place"
        );
        let stored = with_persistent_engine(|e| e.get_setting("units").unwrap()).unwrap();
        assert_eq!(stored, None, "the check wrote the record");
    }

    /// Scenario: the athlete picks a backup to restore, and the question that
    /// asks before it replaces anything has to say what the backup holds.
    ///
    /// Expected behaviour: the check of a zip and of the same record as JSON
    /// both return when it was written, whether it names an account, and how
    /// many names, settings and other decisions it would place. A JSON record
    /// naming no account says so, and JSON that is not a record is refused.
    /// A record naming an account the library does not hold says it is
    /// unmatched and which kind it names, and one naming the library's own
    /// account says it is matched.
    #[test]
    fn record_check_says_what_the_record_would_place() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("record-check-counts.db");
        crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
            .unwrap();
        let record = serde_json::json!({
            "version": 1,
            "athlete_id": "athlete-1",
            "written_at": "2026-10-01T12:00:00.000Z",
            "entries": [
                {"table": "settings", "values": {"key": "units", "value": "miles"}},
                {"table": "settings", "values": {"key": "theme", "value": "dark"}},
                {"table": "route_names", "values": {"route_id": "r1", "custom_name": "Ridge loop"}},
                {"table": "legacy_section_name", "values": {"section_id": "s1", "name": "Quarry climb"}},
                {"table": "sections", "values": {"id": "c1", "name": "Harbour sprint",
                    "section_type": "custom", "sport_type": "Ride",
                    "source_activity_id": "a1", "start_index": 0, "end_index": 4}},
                {"table": "sections", "values": {"id": "c2", "name": null,
                    "section_type": "custom", "sport_type": "Ride",
                    "source_activity_id": "a1", "start_index": 5, "end_index": 9}},
                {"table": "section_pins", "values": {"section_id": "c1"}}
            ]
        });
        let zip_path = tmp.path().join("counted.zip");
        crate::persistence::record_backup::write_record_zip(
            &serde_json::from_value(record.clone()).unwrap(),
            zip_path.to_str().unwrap(),
        )
        .unwrap();
        let check = |source: FfiRecordSource| {
            crate::runtime::block_on(VeloqEngine.check_record(source, None))
        };
        let from_zip = check(FfiRecordSource::Zip {
            path: zip_path.to_str().unwrap().to_string(),
        });
        let from_json = check(FfiRecordSource::Json {
            json: record.to_string(),
        });
        let unnamed = check(FfiRecordSource::Json {
            json: serde_json::json!({"version": 1, "athlete_id": null, "entries": []}).to_string(),
        });
        let not_a_record = check(FfiRecordSource::Json {
            json: "{\"hello\": 1}".to_string(),
        });
        crate::net::sync::clear_test_credentials();

        for (label, checked) in [("zip", from_zip), ("json", from_json)] {
            let checked = checked.unwrap_or_else(|e| panic!("refused the {label}: {e:?}"));
            assert_eq!(
                checked.written_at.as_deref(),
                Some("2026-10-01T12:00:00.000Z"),
                "the {label} check lost the time"
            );
            assert_eq!(
                checked.account,
                RecordAccount::Matched,
                "the {label} check lost the account"
            );
            assert_eq!(checked.account_kinds, vec![FfiSourceKind::Intervals]);
            assert_eq!(
                checked.names, 3,
                "{label}: a route, a section and a hand-cut name"
            );
            assert_eq!(checked.settings, 2, "{label}: two settings");
            assert_eq!(
                checked.decisions, 2,
                "{label}: an unnamed hand-cut and a pin"
            );
        }
        let unnamed = unnamed.unwrap();
        assert_eq!(
            unnamed.account,
            RecordAccount::Unnamed,
            "an anonymous record named an account"
        );
        assert_eq!(unnamed.written_at, None);
        assert_eq!(
            (unnamed.names, unnamed.settings, unnamed.decisions),
            (0, 0, 0)
        );
        assert!(not_a_record.is_err(), "accepted JSON that is not a record");

        // A Garmin-only library: nobody is signed in to intervals.icu, and the
        // library holds one Garmin account. An intervals.icu record names an
        // account this library does not hold, so it is not this athlete's
        // account and the check must not say it is. A Garmin record naming the
        // library's own account is.
        crate::net::sync::give_credentials("none", String::new(), String::new()).unwrap();
        with_persistent_engine(|e| {
            crate::persistence::library_sources::add(
                &e.db,
                FfiSourceKind::Garmin,
                None,
                Some("garmin-1"),
                1,
            )
            .unwrap()
        })
        .unwrap();
        let garmin_record = serde_json::json!({
            "version": 1,
            "athlete_id": null,
            "written_at": "2026-10-01T12:00:00.000Z",
            "entries": [
                {"table": "library_sources", "values": {"kind": "garmin", "account_ref": "garmin-1"}},
                {"table": "settings", "values": {"key": "units", "value": "miles"}}
            ]
        });
        let intervals_on_garmin = check(FfiRecordSource::Json {
            json: record.to_string(),
        });
        let garmin_on_garmin = check(FfiRecordSource::Json {
            json: garmin_record.to_string(),
        });
        crate::net::sync::clear_test_credentials();

        let intervals_on_garmin =
            intervals_on_garmin.expect("refused an intervals.icu record of a Garmin-only library");
        assert_eq!(
            intervals_on_garmin.account,
            RecordAccount::Unmatched,
            "an intervals.icu record was said to be written for a Garmin-only library's account"
        );
        assert_eq!(
            intervals_on_garmin.account_kinds,
            vec![FfiSourceKind::Intervals]
        );
        let garmin_on_garmin = garmin_on_garmin.expect("refused the library's own Garmin record");
        assert_eq!(
            garmin_on_garmin.account,
            RecordAccount::Matched,
            "a Garmin record of the library's own account was not said to be written for it"
        );

        let stored = with_persistent_engine(|e| e.get_setting("units").unwrap()).unwrap();
        assert_eq!(stored, None, "the check wrote the record");
    }

    /// Scenario: an import paused by a storage failure, resumed at launch by
    /// an import of no entries, which carries it.
    ///
    /// Expected behaviour: it resumes only for the athlete it names.
    #[test]
    fn paused_record_import_resumes_only_for_its_athlete() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("record-resume.db");
        let json = serde_json::json!({
            "version": 1,
            "athlete_id": "athlete-1",
            "entries": [{"table": "settings", "values": {"key": "units", "value": "miles"}}]
        });
        with_persistent_engine(|e| {
            e.db.execute_batch(
                "CREATE TEMP TRIGGER refuse_progress BEFORE INSERT ON settings
                 WHEN NEW.key = '__record_restore_pending'
                 BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END",
            )
            .unwrap();
        });
        crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
            .unwrap();
        let failed = crate::runtime::block_on(VeloqEngine.restore_record_json(json.to_string()));
        assert!(failed.is_err());
        let sources: i64 = with_persistent_engine(|e| {
            e.db.query_row("SELECT COUNT(*) FROM library_sources", [], |r| r.get(0))
                .unwrap()
        })
        .unwrap();
        assert_eq!(sources, 0, "a failed import left its account connected");
        with_persistent_engine(|e| {
            e.db.execute_batch("DROP TRIGGER temp.refuse_progress")
                .unwrap()
        });

        crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-2")
            .unwrap();
        let resume = || {
            crate::runtime::block_on(
                VeloqEngine.restore_record_json(r#"{"version":1,"entries":[]}"#.to_string()),
            )
        };
        let other = resume();
        let other_wrote = with_persistent_engine(|e| e.get_setting("units").unwrap()).unwrap();
        crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
            .unwrap();
        let own = resume();
        crate::net::sync::clear_test_credentials();

        assert!(other.is_err(), "resumed under another signed-in athlete");
        assert_eq!(other_wrote, None);
        let own = own.expect("resume");
        assert_eq!((own.placed, own.unplaced), (1, 0));
        let stored = with_persistent_engine(|e| e.get_setting("units").unwrap()).unwrap();
        assert_eq!(stored.as_deref(), Some("miles"));
    }

    #[test]
    fn record_restore_requires_a_signed_in_athlete_before_writing() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("record-sign-in.db");
        crate::net::sync::clear_test_credentials();
        let json = serde_json::json!({
            "version": 1,
            "entries": [{"table": "settings", "values": {"key": "units", "value": "miles"}}]
        });
        let result = crate::runtime::block_on(VeloqEngine.restore_record_json(json.to_string()));
        assert!(result.is_err());
        let stored = with_persistent_engine(|e| e.get_setting("units").unwrap()).unwrap();
        assert_eq!(stored, None);
    }

    #[test]
    fn the_two_clears_remove_what_they_say() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("engine.db");
        let engine = VeloqEngine;
        seed_activity("a1");
        seed_activity("a2");

        // A synced activity is re-derivable, so the derived clear takes it and
        // keeps only what a section still references. It takes them only
        // while a credential is held to fetch them again.
        crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
            .unwrap();
        let derived = crate::runtime::block_on(engine.run_clear_derived()).unwrap();
        crate::net::sync::clear_test_credentials();
        assert_eq!(derived.activities_removed, 2);
        assert_eq!(derived.activities_kept, 0);
        assert_eq!(derived.sections_removed, 0);
        assert_eq!(engine.activities().get_count().unwrap(), 0);

        seed_activity("a3");
        let tiles = _tmp.path().join("tiles");
        crate::runtime::block_on(engine.run_clear_all(tiles.to_string_lossy().into_owned()))
            .unwrap();
        assert_eq!(engine.activities().get_count().unwrap(), 0);
        engine.mark_for_recomputation().unwrap();
    }

    /// Scenario: a caller gave up on the whole-database wipe at its own
    /// ceiling and the wipe carried on, then ended with nobody waiting.
    ///
    /// Expected behaviour: the slot belongs to the wipe, so the next wipe is
    /// accepted as soon as it has ended and completes.
    #[test]
    fn a_clear_all_slot_is_free_once_the_wipe_has_ended() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("clear-all-slot-free.db");
        seed_activity("a1");
        let tiles = tmp.path().join("tiles").to_string_lossy().into_owned();

        crate::runtime::block_on(VeloqEngine.run_clear_all(tiles.clone())).unwrap();
        seed_activity("a2");
        crate::runtime::block_on(VeloqEngine.run_clear_all(tiles)).unwrap();
        assert_eq!(VeloqEngine.activities().get_count().unwrap(), 0);
    }

    /// Scenario: the restore path calls `destroy` and then `initWithPath` on
    /// the restored file, with no cancel of anything first. A detection,
    /// a tile pass or a sync that was running kept running, and the detection
    /// applied a catalogue computed from the old library into the new one.
    ///
    /// Expected behaviour: every job is asked to stop before the engine goes.
    /// The cancel is cooperative, so this is what stops a worker with work
    /// still ahead of it rather than a guarantee about one already past its
    /// last check, which is an open question.
    #[test]
    fn destroy_asks_every_running_job_to_stop() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("destroy-cancels.db");
        let engine = VeloqEngine;
        seed_activity("a1");

        let detection = with_persistent_engine(|e| {
            e.detect_sections_background_applying(
                crate::persistence::sections::detection::ApplyOn::Worker,
            )
        })
        .expect("engine");
        let cancelled_before = detection.cancel_requested();
        *SECTION_DETECTION_HANDLE.lock_recover() = Some(detection);

        engine.destroy();

        assert!(!cancelled_before, "nothing was cancelled before destroy");
        let handle = SECTION_DETECTION_HANDLE.lock_recover();
        assert!(
            handle.as_ref().expect("handle").cancel_requested(),
            "the detection was asked to stop"
        );
        drop(handle);

        // Leave nothing running behind this test: a detached worker holds the
        // engine write lock and the next test's backup then reads as one
        // already running.
        let finished = SECTION_DETECTION_HANDLE
            .lock_recover()
            .take()
            .expect("handle");
        let _ = finished.recv();
    }

    #[test]
    fn destroy_settles_a_fetch_while_its_reply_is_held_and_new_library_stays_clean() {
        use std::io::Write;

        use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
        use crate::net::tracks::fetcher::ActivityFetcher;
        use crate::net::tracks::queue::DownloadPriority;
        use crate::net::transport::Transport;

        let _guard = serial_global_state();
        let _old = init_global_engine("old-fetch.db");
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("fake transport");
        let base = format!("http://{}", listener.local_addr().expect("fake address"));
        let (request_started, started) = std::sync::mpsc::channel();
        let (release_reply, reply_released) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().expect("track request");
            request_started.send(()).ok();
            reply_released.recv().expect("release the reply");
            let body = r#"[{"type":"latlng","data":[46.0,46.1],"data2":[7.0,7.1]}]"#;
            let _ = write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
        });
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let transport = Transport::with_governor(base, AuthMethod::ApiKey("test"), governor)
            .expect("fake transport");
        let run = crate::net::tracks::run::start_fetch_and_store_with_fetcher(
            vec!["old-athlete".into()],
            vec![],
            DownloadPriority::Bulk,
            ActivityFetcher::with_transport(transport),
        );
        started
            .recv_timeout(std::time::Duration::from_secs(10))
            .expect("the fetch reached the fake transport");

        VeloqEngine.destroy();
        let _new = init_global_engine("new-fetch.db");
        let (settled, result) = std::sync::mpsc::channel();
        let watcher = std::thread::spawn(move || {
            loop {
                if let Some(value) = crate::ffi::take_fetch_and_store_result(run) {
                    settled.send(value).ok();
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        });
        // The reply stays held until the run has settled, so a destroy that
        // waited for it would never settle and this wait would hit the hang
        // guard. The guard is far above any scheduling delay: it is not the
        // bound on how fast the run settles.
        let completed = result
            .recv_timeout(std::time::Duration::from_secs(60))
            .expect("destroy must not wait for the old reply");
        release_reply.send(()).expect("release the reply");
        watcher.join().expect("result watcher");
        server.join().expect("fake transport");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while crate::ffi::get_fetch_run_progress(run).active {
            assert!(
                std::time::Instant::now() < deadline,
                "fetch run never left the queue"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        assert!(
            completed.synced_ids.is_empty(),
            "the old track was not stored"
        );
        assert!(
            with_persistent_engine(|e| e.get_gps_track("old-athlete").is_none())
                .expect("new library"),
            "the old track reached the new library"
        );
    }

    #[test]
    fn a_backup_nobody_waited_for_still_frees_the_next_one() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("reap.db");
        let engine = VeloqEngine;
        seed_activity("a1");

        // An abandoned wait is what an overrun ceiling leaves behind: the copy
        // runs on, and the slot is its to release.
        let first = tmp.path().join("first.db").to_string_lossy().into_owned();
        let abandoned = crate::runtime::ASYNC_RUNTIME
            .spawn(async move { VeloqEngine.write_clear_snapshot(first).await });
        abandoned.abort();

        let second = tmp.path().join("second.db").to_string_lossy().into_owned();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        loop {
            match crate::runtime::block_on(engine.write_clear_snapshot(second.clone())) {
                Ok(()) => break,
                Err(e) => {
                    assert!(
                        std::time::Instant::now() < deadline,
                        "the abandoned copy never released the slot: {e}"
                    );
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
            }
        }
        assert!(std::path::Path::new(&second).exists());
    }

    /// Scenario: a caller gives up on a wipe at the ceiling its session allows,
    /// which it may, and the wipe carries on.
    ///
    /// Expected behaviour: the slot belongs to the wipe and not to the wait, so
    /// the abandoned run releases it when the wiping ends and the next caller
    /// is not refused for the life of the process. That is what the polled
    /// shape got wrong: a finished worker nobody polled held its slot for ever,
    /// and the auto-backup path swallowed the refusal.
    #[test]
    fn a_wipe_nobody_waited_for_still_frees_the_next_one() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("reap-clear.db");
        let engine = VeloqEngine;
        seed_activity("a1");

        let abandoned =
            crate::runtime::ASYNC_RUNTIME.spawn(async { VeloqEngine.run_clear_derived().await });
        abandoned.abort();

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        loop {
            match crate::runtime::block_on(engine.run_clear_derived()) {
                Ok(_) => break,
                Err(e) => {
                    assert!(
                        std::time::Instant::now() < deadline,
                        "the abandoned wipe never released the slot: {e}"
                    );
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
            }
        }
    }

    #[test]
    fn backup_runs_once_at_a_time_and_holds_the_library() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("engine.db");
        let engine = VeloqEngine;
        seed_activity("a1");

        // The copy claims its slot and then waits here for the engine, so the
        // second call meets a copy that is certainly still going. Left free,
        // a small library is copied between two polls of the slot and the
        // copy is never seen running.
        let (holding, held) = std::sync::mpsc::channel();
        let (release, released) = std::sync::mpsc::channel::<()>();
        let writer = std::thread::spawn(move || {
            with_persistent_engine(|_| {
                holding.send(()).ok();
                released.recv().ok();
            })
            .expect("engine");
        });
        held.recv().expect("the writer took the lock");

        let dest = tmp.path().join("backup.db").to_string_lossy().into_owned();
        let running = {
            let dest = dest.clone();
            crate::runtime::ASYNC_RUNTIME
                .spawn(async move { VeloqEngine.write_clear_snapshot(dest).await })
        };
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        while !BACKUP_IN_FLIGHT.load(std::sync::atomic::Ordering::SeqCst) {
            assert!(
                std::time::Instant::now() < deadline,
                "no copy was under way"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert!(
            matches!(
                crate::runtime::block_on(engine.write_clear_snapshot(dest.clone())),
                Err(VeloqError::Busy { .. })
            ),
            "a second copy started while the first was still running"
        );

        // Once it has landed the next call is a fresh copy rather than a
        // refusal that never lifts.
        release.send(()).ok();
        writer.join().expect("writer thread");
        crate::runtime::block_on(running)
            .expect("the backup task")
            .expect("the copy");
        assert!(std::path::Path::new(&dest).exists());
        crate::runtime::block_on(engine.write_clear_snapshot(dest.clone()))
            .expect("a finished copy does not block the next one");

        let copy = crate::persistence::validate_backup_database(dest).unwrap();
        assert_eq!(copy.activity_count, 1);
        assert_ne!(copy.schema_version, "0");
        assert!(copy.athlete_id.is_none());
    }

    /// Scenario: the backup screen reads the run its Cancel stops while a
    /// library export is going.
    /// Expected behaviour: it names the export's run, and nothing once the
    /// export's slot is released.
    #[test]
    fn the_backup_screen_names_a_running_library_export() {
        let _guard = serial_global_state();
        assert_eq!(record_backup_run(), None, "nothing running yet");
        let slot = RunSlot::open(
            &BULK_EXPORT_RUN,
            std::sync::Arc::new(crate::persistence::export::BulkExportProgress::default()),
        );
        assert_eq!(record_backup_run(), Some(slot.run));
        assert!(cancel_stoppable_run(slot.run), "the export was not found");
        drop(slot);
        assert_eq!(record_backup_run(), None, "the run was kept");
    }

    /// An export that outlives a library wipe answers an error and leaves no
    /// file, so the next athlete is never offered the previous one's counts.
    #[test]
    fn an_export_across_a_wipe_fails_and_leaves_no_file() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let dest = tmp.path().join("all.zip");
        let dest_path = dest.to_string_lossy().into_owned();
        std::fs::write(&dest, b"previous athlete").expect("write");

        assert!(settle_bulk_export(1, 2, &dest_path, Ok(7_u32)).is_err());
        assert!(!dest.exists());

        std::fs::write(&dest, b"current athlete").expect("write");
        assert_eq!(settle_bulk_export(2, 2, &dest_path, Ok(7_u32)), Ok(7));
        assert!(dest.exists());
    }
}
