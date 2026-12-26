//! Which long jobs run, the slots that stop them and the guards that refuse a second one.

use super::*;

/// One wipe of each kind at a time.
///
/// The flag is cleared by the wipe itself rather than by the caller's future,
/// because the two part company: a caller gives up at its own ceiling and the
/// wipe carries on, and the next caller has to be refused until the wipe, not
/// the wait, is over.
pub(super) static CLEAR_DERIVED_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
pub(super) static CLEAR_ALL_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
pub(super) static BACKUP_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
pub(super) static BULK_EXPORT_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// One run that can be stopped: the id a screen names to stop it, and the
/// latch its worker reads.
pub(super) type StoppableRun<L> = Option<(u64, std::sync::Arc<L>)>;

/// The running export, for the progress read and the stop to find. Held beside
/// the flag rather than in the handle, which the awaiting task owns.
pub(super) static BULK_EXPORT_RUN: std::sync::Mutex<
    StoppableRun<crate::persistence::export::BulkExportProgress>,
> = std::sync::Mutex::new(None);

/// The running record backup. The clear snapshot shares its slot and is
/// never here: it is the rollback a wipe stands on, so it is not the
/// athlete's to stop.
pub(super) static RECORD_BACKUP_RUN: std::sync::Mutex<StoppableRun<std::sync::atomic::AtomicBool>> =
    std::sync::Mutex::new(None);

pub(super) static PACK_BACKUP_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// The running pack run, for `cancel_run` to find.
pub(super) static PACK_BACKUP_RUN: std::sync::Mutex<StoppableRun<std::sync::atomic::AtomicBool>> =
    std::sync::Mutex::new(None);

pub(super) static WELLNESS_BACKUP_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// The running wellness run, for `cancel_run` to find.
pub(super) static WELLNESS_BACKUP_RUN: std::sync::Mutex<
    StoppableRun<std::sync::atomic::AtomicBool>,
> = std::sync::Mutex::new(None);

/// Run ids for every kind `cancel_run` reaches, so an id never names a run of
/// another kind. Zero is never handed out.
pub(super) static NEXT_STOPPABLE_RUN: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(1);

/// A fresh id for one run that `cancel_run` can stop.
pub(crate) fn next_stoppable_run() -> u64 {
    NEXT_STOPPABLE_RUN.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
}

/// A run held in its slot for as long as the work lasts, however it ends.
pub(super) struct RunSlot<L: 'static> {
    slot: &'static std::sync::Mutex<StoppableRun<L>>,
    pub(super) run: u64,
}

impl<L> RunSlot<L> {
    pub(super) fn open(
        slot: &'static std::sync::Mutex<StoppableRun<L>>,
        latch: std::sync::Arc<L>,
    ) -> Self {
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
        drop(held);
        crate::observer::jobs_changed();
    }
}

/// The run in `slot`, if one is running.
pub(super) fn running<L>(slot: &std::sync::Mutex<StoppableRun<L>>) -> StoppableRun<L> {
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
/// stop at its next stage, and an upload in flight to stop once the
/// destination in hand ends. Answers whether one was going.
pub(crate) fn cancel_running_backup() -> bool {
    let mut stopped = false;
    for slot in [&RECORD_BACKUP_RUN, &PACK_BACKUP_RUN, &WELLNESS_BACKUP_RUN] {
        if let Some((_, latch)) = running(slot) {
            latch.store(true, std::sync::atomic::Ordering::SeqCst);
            stopped = true;
        }
    }
    crate::persistence::backup_destinations::ask_upload_stop() || stopped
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
pub(super) fn job_error(msg: String) -> VeloqError {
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
pub(super) fn backup_handle(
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
pub(super) fn refuse_another_signed_in_athlete(named: &Accounts) -> Result<(), VeloqError> {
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
pub(super) fn cancel_every_job() {
    cancel_jobs_except_sync();
    crate::net::sync::SYNC_SERVICE.request_cancel();
}

pub(super) fn cancel_jobs_except_sync() {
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
pub(super) fn retire_jobs_before_clear() {
    cancel_every_job();
    crate::persistence::invalidate_engine_install();
}

/// Retire every job ahead of a partial wipe, handing back the sync it cut
/// short so the wipe's end can start it again.
pub(super) fn retire_jobs_before_partial_clear() -> Option<crate::net::sync::Interrupted> {
    cancel_jobs_except_sync();
    let interrupted = crate::net::sync::interrupt_sync();
    crate::net::upload_recording::owe_release_to_live_runs();
    crate::persistence::invalidate_engine_install();
    interrupted
}

/// What a partial wipe owes once it has ended: the sync it cut short, and a
/// pass over a heatmap its retire cancelled or its removals dirtied. Run
/// outside the engine write lock, on the install the wipe left.
pub(super) fn finish_partial_clear(interrupted: Option<crate::net::sync::Interrupted>) {
    crate::net::sync::resume_sync_after_clear(interrupted);
    crate::persistence::tiles::request_tile_pass_if_dirty(crate::persistence::engine_install());
}
