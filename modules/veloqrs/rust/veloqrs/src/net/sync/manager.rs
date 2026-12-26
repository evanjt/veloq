use super::*;

/// The FFI service object. The single thing TypeScript calls for I/O.
#[derive(uniffi::Object)]
pub struct SyncManager {
    pub(crate) _private: (),
}

/// Why the default sync must not start at `now`, held with the time it lifts.
///
/// A device the engine holds offline comes first: nothing is sent, nothing
/// is timed, and the connection returning is what asks again.
///
/// A refusal's cooldown, or the sync's own allowance spent, defers every step
/// it would run. `deferred` is when the allowance that stopped the last run
/// frees: a restart before then would spend the sync's requests only to stop
/// at the same place, so it waits, unless the athlete asked for it with a pull
/// to refresh, whose newest activities are the sync's own requests. Nothing is
/// asked of the budget, so the one probe a cooldown lets through is left for a
/// user request.
pub(super) fn sync_hold(
    governor: &crate::net::governor::Governor,
    deferred: Option<chrono::DateTime<chrono::Utc>>,
    force: bool,
    now: chrono::DateTime<chrono::Utc>,
    offline: bool,
) -> Option<FfiStartResult> {
    if offline {
        return Some(FfiStartOutcome::Offline.into());
    }
    governor
        .deferred_until(crate::net::governor::Intent::Sync, now)
        .or_else(|| deferred.filter(|until| !force && *until > now))
        .map(|until| FfiStartResult::backing_off(until.timestamp_millis()))
}

/// Start the default sync. The one dispatch both the FFI and a resume after
/// a clear go through.
///
/// While [`sync_hold`] holds it answers held with the time the hold lifts and
/// sends nothing: every foreground asks for a sync, and each of those would
/// otherwise start a run whose steps are deferred.
pub(crate) fn start_full_sync(force: bool) -> FfiStartResult {
    start_full_sync_for(force, SyncCause::Schedule)
}

/// Start the default sync, recording `cause` as what started it.
pub(crate) fn start_full_sync_for(force: bool, cause: SyncCause) -> FfiStartResult {
    if let Some(held) = sync_hold(
        &crate::net::governor::GOVERNOR,
        SYNC_SERVICE.deferred_until(),
        force,
        chrono::Utc::now(),
        crate::net::connectivity::is_offline(),
    ) {
        if held.outcome == FfiStartOutcome::Offline {
            SYNC_SERVICE.owe_to_reconnect(SyncRequest::Full { force });
        }
        // A wake-up that came early for other work spent the one this start
        // was owed, so it is asked for again.
        if let Some(at) = held
            .retry_at_ms
            .and_then(|ms| chrono::DateTime::from_timestamp_millis(ms as i64))
        {
            crate::net::resume::resume_at(at);
        }
        return held;
    }
    let session = match SYNC_SERVICE.try_start_caused(SyncRequest::Full { force }, cause) {
        Ok(session) => session,
        Err(refusal) => return refusal.into(),
    };
    // Which library this run belongs to, read on this thread rather than
    // on the runtime: a restore installing another database mid-run would
    // otherwise take pages fetched against the old one.
    let install = crate::persistence::engine_install();
    crate::runtime::spawn(async move {
        let _guard = FinishGuard;
        perform_sync_from(&SYNC_SERVICE, install, &session, force).await;
    });
    FfiStartOutcome::Started.into()
}

/// Start the default sync once a refusal has lifted. The engine's own
/// wake-up calls this; the profile is left to its age gate.
#[cfg(not(test))]
pub(crate) fn start_resumed_sync() -> FfiStartResult {
    start_full_sync(false)
}

/// Start a sync of one date window, answering `NotOwed` for a window the
/// census holds current.
///
/// A window refused `Busy` is not forgotten: the service keeps it owed and
/// starts it here again when the run holding the slot finishes, so the caller
/// asks once.
pub(super) fn start_window_sync(oldest: String, newest: String) -> FfiStartOutcome {
    start_window_sync_for(oldest, newest, SyncCause::Navigation)
}

/// Start a sync of one date window, recording `cause` as what started it.
pub(super) fn start_window_sync_for(
    oldest: String,
    newest: String,
    cause: SyncCause,
) -> FfiStartOutcome {
    if let Some(athlete_id) = SYNC_SERVICE.athlete_id() {
        // Recorded for every ask, including one that answers `NotOwed` or is
        // refused busy. Off this thread: the engine lock can be held by a long
        // write, and this call answers a gesture.
        let asked = (athlete_id.clone(), oldest.clone());
        let install = crate::persistence::engine_install();
        crate::runtime::spawn(async move {
            crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
                if let Err(e) = engine.record_activity_window(&asked.0, &asked.1) {
                    log::warn!("veloqrs: [sync] window record failed: {}", e);
                }
            })
            .await;
        });
        let window = (oldest.clone(), newest.clone());
        match with_reader(move |conn| {
            crate::persistence::activities::pooled::window_is_covered(
                conn,
                &athlete_id,
                &window.0,
                &window.1,
            )
        }) {
            // Early rather than refused: the engine is not open yet, so
            // nothing is known about the window either way.
            Err(_) => return FfiStartOutcome::NotReady,
            Ok(true) => return FfiStartOutcome::NotOwed,
            Ok(false) => {}
        }
    }
    let request = SyncRequest::Window {
        oldest: oldest.clone(),
        newest: newest.clone(),
    };
    if crate::net::connectivity::is_offline() {
        SYNC_SERVICE.owe_to_reconnect(request);
        return FfiStartOutcome::Offline;
    }
    let session = match SYNC_SERVICE.try_start_caused(request, cause) {
        Ok(session) => session,
        Err(refusal) => return refusal,
    };
    let install = crate::persistence::engine_install();
    crate::runtime::spawn(async move {
        let _guard = FinishGuard;
        perform_window_sync_from(&SYNC_SERVICE, install, &session, &oldest, &newest).await;
    });
    FfiStartOutcome::Started
}

/// Cancel the running sync for a partial clear, handing back what it was.
pub(crate) fn interrupt_sync() -> Option<Interrupted> {
    SYNC_SERVICE.interrupt()
}

/// Start again the sync a partial clear interrupted, once the wipe has ended.
pub(crate) fn resume_sync_after_clear(interrupted: Option<Interrupted>) {
    let Some(interrupted) = interrupted else {
        return;
    };
    let request = interrupted.request.clone();
    SYNC_SERVICE.resume_after_clear(interrupted, move || match request {
        SyncRequest::Full { force } => {
            start_full_sync(force);
        }
        SyncRequest::Window { oldest, newest } => {
            start_window_sync_for(oldest, newest, SyncCause::Schedule);
        }
    });
}

#[cfg(test)]
impl SyncManager {
    pub(super) fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl SyncManager {
    /// Set the credential once (method = "oauth" | "api_key"). Never passed per request.
    pub(super) fn set_credentials(
        &self,
        method: String,
        secret: String,
        athlete_id: String,
    ) -> Result<(), VeloqError> {
        give_credentials(&method, secret, athlete_id)?;
        crate::persistence::session_mark::session_began();
        Ok(())
    }

    /// Forget the intervals.icu credential (logout). The Garmin key is a
    /// separate credential for a separate source and stays held: a Garmin-only
    /// session has no intervals.icu credential at all, and `clear_garmin_key`
    /// is the one way to drop the key.
    pub(super) fn clear_credentials(&self) {
        SYNC_SERVICE.clear_credentials();
        SYNC_SERVICE.note_signed_out(&governor::GOVERNOR);
        crate::persistence::session_mark::session_ended();
    }

    /// Development builds only: connect the sources `kinds`, intervals.icu
    /// under `athlete_id` and Garmin under a seed account, and store one ride
    /// every one of them holds. Returns the ride's key.
    ///
    /// The app signs in afterwards with a placeholder credential, so first the
    /// sync service's transport is pointed at a closed port on this device for
    /// the rest of the process: nothing the seeded session sends leaves the
    /// phone, and no real 401 parks it. A kind other than intervals.icu and
    /// Garmin is refused and nothing is written.
    pub(super) fn debug_seed_sources(
        &self,
        kinds: Vec<crate::persistence::library_sources::FfiSourceKind>,
        athlete_id: String,
    ) -> Result<String, VeloqError> {
        use crate::persistence::library_sources::FfiSourceKind;
        if let Some(kind) = kinds
            .iter()
            .find(|kind| !matches!(kind, FfiSourceKind::Intervals | FfiSourceKind::Garmin))
        {
            return Err(VeloqError::ParseError {
                msg: format!(
                    "a seed holds intervals.icu and Garmin, not {}",
                    kind.as_str()
                ),
            });
        }
        route_session_to(Some(SEED_UNREACHABLE_BASE));
        let now = chrono::Utc::now().timestamp();
        crate::error::with_engine_try(|engine| engine.debug_seed_sources(&kinds, &athlete_id, now))
    }

    /// Development builds only: park the sync service as a credential the
    /// profile confirmed rejected parks it, so the app takes the same way out
    /// a real refusal sends it.
    pub(super) fn debug_reject_session(&self) {
        SYNC_SERVICE.park_auth_expired_now();
    }

    /// Lift the backfill's day cap, or put it back. Refused unless the held
    /// credential is a personal key.
    pub(super) fn set_backfill_cap_lifted(&self, lifted: bool) -> Result<(), VeloqError> {
        SYNC_SERVICE.set_backfill_cap_lifted(&governor::GOVERNOR, lifted)
    }

    /// Download every original the library owes, past the originals' tenth,
    /// for this process only. Refused unless the day cap is lifted on a
    /// personal key sign-in.
    pub(super) fn download_every_original_now(&self) -> Result<(), VeloqError> {
        SYNC_SERVICE.waive_originals_share(&governor::GOVERNOR)?;
        crate::net::original_backfill::autostart_original_backfill();
        Ok(())
    }

    /// Draw an upgrade's catch-up at the install's own daily share, or put the
    /// slower pace back.
    pub(super) fn set_catch_up_faster(&self, faster: bool) {
        governor::GOVERNOR.set_catch_up_faster(governor::GOVERNOR.now(), faster);
    }

    /// Ask Garmin whether a pasted Personal key works, with one token
    /// exchange, and hold it for this process only when it does. The key goes
    /// to Garmin's token endpoint and nowhere else, and is never stored by
    /// the engine: the app keeps it in the keychain.
    pub(super) async fn connect_garmin(
        &self,
        key: String,
    ) -> crate::net::garmin_key::GarminKeyStatus {
        crate::net::garmin_key::connect_garmin(key).await
    }

    /// The replacement the last accepted key made on the Garmin source, read
    /// once. `None` when it joined the account the source already named.
    pub(super) fn take_garmin_replacement(
        &self,
    ) -> Option<crate::persistence::library_sources::FfiSourceAdd> {
        crate::net::garmin_key::take_garmin_replacement()
    }

    /// The account behind the key Garmin accepted: the name on it. `None` when
    /// no key is held.
    pub(super) async fn garmin_account(&self) -> Option<crate::net::garmin_account::GarminAccount> {
        crate::net::garmin_account::garmin_account().await
    }

    /// Hold the key the keychain gave back at launch, without asking Garmin.
    pub(super) fn hold_garmin_key(&self, key: String) {
        crate::net::garmin_key::hold_garmin_key(&key);
    }

    /// Disconnect Garmin: forget the key. Nothing already fetched is removed.
    pub(super) fn clear_garmin_key(&self) {
        crate::net::garmin_key::clear_garmin_key();
    }

    /// Pull Garmin's rides now: a paused pass goes on at once and a stopped
    /// one starts. Returns whether a pass is running afterwards.
    pub(super) fn pull_garmin_now(&self) -> bool {
        crate::net::garmin::pull::pull_now(crate::persistence::engine_install()).is_ok()
    }

    /// Retry the Garmin rides the pull gave up on: they are listed and tried
    /// again by a new pass. Returns whether a pass started, which it does not
    /// while one runs.
    pub(super) fn retry_garmin_given_up(&self) -> bool {
        crate::net::garmin::pull::retry_given_up(crate::persistence::engine_install())
    }

    /// Import the FIT files at `path`: a file, a directory, a zip or a zip of
    /// zips the app can read. Runs on a thread of its own. Returns the
    /// writer that refused it, `None` when a job started; another import or a
    /// record restore refuses, and a Garmin pass is waited out.
    pub(super) fn start_import(&self, path: String) -> Option<crate::net::writer::FfiWriterHolder> {
        crate::net::import::start(
            crate::persistence::engine_install(),
            std::path::PathBuf::from(path),
            crate::net::import::Origin::Picker,
        )
        .err()
    }

    /// Scan the collection at `path`, handed over through `origin`, off the JS
    /// thread, storing nothing: each entry is classed new, enhances, held, not
    /// an activity, unsupported or unreadable, for the preview to read and
    /// `confirm_import` to store. A single file opened or shared from another
    /// app that scans as new is stored straight away. `display_name` is the
    /// name the athlete picked it under, which labels the run.
    pub(super) async fn scan_import(
        &self,
        path: String,
        origin: crate::ffi_types::FfiImportOrigin,
        display_name: Option<String>,
    ) -> crate::ffi_types::FfiImportScan {
        use crate::net::import::Halt;
        let install = crate::persistence::engine_install();
        let scanned = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                crate::net::import::scan_collection_labelled(
                    install,
                    std::path::Path::new(&path),
                    origin.into(),
                    display_name.as_deref().filter(|name| !name.is_empty()),
                    &mut |_| std::ops::ControlFlow::Continue(()),
                )
            })
            .await
            .unwrap_or_else(|e| Err(Halt::unreadable(e.to_string())));
        crate::ffi_types::FfiImportScan::of(scanned)
    }

    /// What the library has of each file the watch `device` lists, newest
    /// first: held, probably held, new, or damaged on the watch. A file read
    /// from this watch before is held while the library holds its bytes. Reads
    /// only, off the JS thread, and a listing shorter than the last changes
    /// nothing.
    pub(super) async fn watch_files(
        &self,
        device: String,
        files: Vec<crate::ffi_types::FfiWatchListedFile>,
    ) -> Vec<crate::ffi_types::FfiWatchFile> {
        let files: Vec<crate::net::import::watch::ListedFile> =
            files.into_iter().map(Into::into).collect();
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                crate::error::with_reader(|conn| {
                    crate::net::import::watch::answer(conn, &device, &files)
                })
            })
            .await
            .ok()
            .and_then(|read| read.ok())
            .and_then(|answered| {
                answered
                    .map_err(|e| log::warn!("veloqrs: [import] the watch was not answered: {e}"))
                    .ok()
            })
            .map(|answers| answers.into_iter().map(Into::into).collect())
            .unwrap_or_default()
    }

    /// Scan the files copied from the watch `device` into `path`, each at its
    /// folder and name below it, off the JS thread, storing nothing, as an
    /// import from the watch. `files` are the copies as the watch listed them,
    /// and `display_name` the watch's name, which labels the run. A FIT that
    /// does not end on a matching closing checksum is refused, and a whole one
    /// whose checksum is wrong is remembered as damaged on the watch.
    /// `confirm_import` stores the rest as for any collection.
    pub(super) async fn scan_watch_import(
        &self,
        path: String,
        device: String,
        display_name: Option<String>,
        files: Vec<crate::ffi_types::FfiWatchListedFile>,
    ) -> crate::ffi_types::FfiImportScan {
        use crate::net::import::Halt;
        let install = crate::persistence::engine_install();
        let files: Vec<crate::net::import::watch::ListedFile> =
            files.into_iter().map(Into::into).collect();
        let scanned = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                crate::net::import::watch::scan(
                    install,
                    std::path::Path::new(&path),
                    &device,
                    display_name.as_deref().filter(|name| !name.is_empty()),
                    &files,
                    &mut |_| std::ops::ControlFlow::Continue(()),
                )
            })
            .await
            .unwrap_or_else(|e| Err(Halt::unreadable(e.to_string())));
        crate::ffi_types::FfiImportScan::of(scanned)
    }

    /// What importing the scanned import `run_id` would do, in one read: its
    /// totals by class, the new rides' span, distance, time and sports, a row
    /// per calendar year and month, and the refused files by reason. `None`
    /// when there is no such import.
    pub(super) fn import_summary(&self, run_id: u32) -> Option<crate::ffi_types::FfiImportSummary> {
        crate::error::with_reader(|conn| {
            crate::ffi_types::FfiImportSummary::read(conn, i64::from(run_id))
        })
        .ok()?
    }

    /// What import `run_id` did, in one read. `None` when there is no such
    /// import.
    pub(super) fn import_result(&self, run_id: u32) -> Option<crate::ffi_types::FfiImportResult> {
        crate::error::with_reader(|conn| {
            crate::ffi_types::FfiImportResult::read(conn, i64::from(run_id))
        })
        .ok()?
    }

    /// The `limit` entries of import `run_id` under `filter` from the
    /// `offset`th, at most 500. `reason` narrows a failed page to one reason.
    pub(super) fn import_result_page(
        &self,
        run_id: u32,
        filter: crate::ffi_types::FfiImportOutcomeFilter,
        reason: Option<crate::ffi_types::FfiImportReason>,
        offset: u32,
        limit: u32,
    ) -> Vec<crate::ffi_types::FfiImportResultEntry> {
        crate::error::with_reader(|conn| {
            crate::ffi_types::FfiImportResult::page(
                conn,
                i64::from(run_id),
                filter,
                reason,
                offset,
                limit,
            )
        })
        .unwrap_or_default()
    }

    /// The `limit` entries of the scanned import `run_id` that `filter` holds,
    /// from the `offset`th, newest start first, with the filter's count and,
    /// on the first page, its months. `None` when there is no such import.
    pub(super) fn import_entries_page(
        &self,
        run_id: u32,
        filter: crate::ffi_types::FfiImportFilter,
        offset: u32,
        limit: u32,
    ) -> Option<crate::ffi_types::FfiImportEntriesPage> {
        crate::error::with_reader(|conn| {
            crate::ffi_types::FfiImportEntriesPage::read(
                conn,
                i64::from(run_id),
                &filter,
                offset,
                limit,
            )
        })
        .ok()?
    }

    /// The `limit` import runs started last, newest first, with what each
    /// scanned, what it did with each entry and whether it was confirmed.
    pub(super) fn import_history(&self, limit: u32) -> Vec<crate::ffi_types::FfiImportHistoryRun> {
        const MAX_RUNS: u32 = 200;
        crate::error::with_reader(|conn| {
            crate::persistence::import_runs::history(conn, limit.min(MAX_RUNS))
        })
        .ok()
        .and_then(|read| {
            read.map_err(|e| log::warn!("veloqrs: [import] the history was not read: {e}"))
                .ok()
        })
        .map(|runs| runs.into_iter().map(Into::into).collect())
        .unwrap_or_default()
    }

    /// Drop the scanned import `run_id` the athlete dismissed, with its
    /// entries. Returns whether one was dropped: a confirmed run, one still
    /// scanning and an unknown one stay.
    pub(super) fn drop_import_scan(&self, run_id: u32) -> bool {
        crate::error::with_engine(|engine| {
            crate::persistence::import_runs::drop_scan(&engine.db, i64::from(run_id))
        })
        .ok()
        .and_then(|dropped| {
            dropped
                .map_err(|e| log::warn!("veloqrs: [import] the scan was not dropped: {e}"))
                .ok()
        })
        .unwrap_or(false)
    }

    /// Store what the scanned import `run_id` classed new or enhances, on a
    /// thread of its own, from where an earlier confirm of it stopped. Returns
    /// the writer that refused it, `None` when a job started; another import
    /// or a record restore refuses, and a Garmin pass is waited out.
    pub(super) fn confirm_import(
        &self,
        run_id: u32,
    ) -> Option<crate::net::writer::FfiWriterHolder> {
        crate::net::import::confirm(crate::persistence::engine_install(), i64::from(run_id)).err()
    }

    /// Go on with an import a kill left running, with nothing picked, as launch
    /// asks once the library is open: a confirmed scan stores what it has not
    /// stored yet, any other import walks on from its next entry. Returns where
    /// its collection sits when a job started, so the caller can follow it and
    /// remove a copy it staged once the job ends. A collection that is gone or
    /// has changed stops the run instead, so it is taken up at one launch only.
    pub(super) fn resume_import(&self) -> Option<String> {
        crate::net::import::resume_left_running(crate::persistence::engine_install())
            .map(|path| path.to_string_lossy().into_owned())
    }

    /// Whether the import reads a file of this name: a format it decodes that
    /// is not litter. A picked folder is staged by this rule alone.
    pub(super) fn import_reads_name(&self, name: String) -> bool {
        crate::net::import::reads_name(&name)
    }

    /// Stop the import at its next file. What is stored stays.
    pub(super) fn cancel_import(&self) {
        crate::net::import::cancel();
    }

    /// The import's state, counts and failures, in this process.
    pub(super) fn import_progress(&self) -> crate::ffi_types::FfiImportProgress {
        crate::net::import::progress_now().into()
    }

    /// A webhook named this activity: start a Garmin pass when intervals.icu
    /// says Garmin supplied it. Returns whether one started.
    pub(super) fn pull_garmin_for_activity(&self, activity_id: String) -> bool {
        crate::net::garmin::pull::pull_for_webhook(
            crate::persistence::engine_install(),
            &activity_id,
        )
    }

    /// What the activity offers from Garmin: a check, Garmin's own file, or an
    /// undo of an earlier swap. Reads only what the phone holds and makes no
    /// request.
    pub(super) async fn garmin_swap_state(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapState {
        swap_off_thread(activity_id, crate::net::garmin_swap::state).await
    }

    /// Compare Garmin's original with intervals.icu's file and remember the
    /// answer against the activity. Downloads both, so it runs off the calling
    /// thread, and writes nothing to intervals.icu.
    pub(super) async fn garmin_swap_check(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapState {
        swap_off_thread(activity_id, crate::net::garmin_swap::check).await
    }

    /// What the last check of the activity found: Garmin's activity id, both
    /// files and the fields only Garmin's holds. Reads only what the phone
    /// holds and makes no request.
    pub(super) async fn garmin_swap_match(
        &self,
        activity_id: String,
    ) -> Option<crate::net::garmin_swap::FfiGarminMatch> {
        swap_off_thread(activity_id, crate::net::garmin_swap::matched).await
    }

    /// Replace intervals.icu's file for the activity with Garmin's original.
    /// The earlier file is kept for `garmin_swap_undo`.
    pub(super) async fn garmin_swap_replace(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapResult {
        swap_recorded(activity_id, crate::net::garmin_swap::SwapHow::Asked).await
    }

    /// Put the file intervals.icu held before the swap back.
    pub(super) async fn garmin_swap_undo(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapResult {
        swap_recorded(activity_id, crate::net::garmin_swap::SwapHow::Undo).await
    }

    /// What the lift offers for its Garmin copy on intervals.icu: nothing, an
    /// update owed, or an undo. Reads only what the phone holds.
    pub(super) async fn garmin_update_state(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiGarminUpdateState {
        swap_off_thread(activity_id, crate::net::garmin_swap::update_state).await
    }

    /// Put the phone's sets into intervals.icu's Garmin copy of the lift, on
    /// the athlete's tap. The earlier file is kept for `garmin_swap_undo`.
    pub(super) async fn garmin_update_send(
        &self,
        activity_id: String,
    ) -> crate::net::garmin_swap::FfiSwapResult {
        swap_recorded(activity_id, crate::net::garmin_swap::SwapHow::Update).await
    }


    /// Start a sync. Returns instantly, naming whether the job started and, if
    /// not, whether asking again later would. Work runs on the shared runtime;
    /// observe progress via `get_sync_status`.
    ///
    /// `force` fetches the athlete profile and its sport settings whatever
    /// their age. A foreground passes false and they come at most once in six
    /// hours; a pull to refresh and a saved recording pass true.
    ///
    /// Inside a refusal's cooldown, or before the install's own allowance
    /// frees for a run that stopped on it, it answers `Held` with the time it
    /// lifts, and the engine starts the sync itself at that time.
    pub(super) fn sync_now(&self, force: bool) -> Result<FfiStartResult, VeloqError> {
        Ok(start_full_sync(force))
    }

    /// Start the pull of every source the library has connected. Returns at
    /// once, naming the sources whose pull started, the phone stores the app is
    /// to read, and each source that was refused with why. The trigger says
    /// what asked: a refresh or a newly connected source goes ahead of the
    /// waits a source paces itself by. The error is a library that is not open
    /// or cannot be read.
    pub(super) fn pull_all(&self, trigger: FfiPullTrigger) -> Result<FfiPullAll, VeloqError> {
        crate::persistence::library::pull::pull_all(crate::persistence::engine_install(), trigger)
    }

    /// What a date range holds: nothing, a download still owed, or every
    /// activity in it local and current.
    ///
    /// A chart that draws an empty axis cannot say why on its own, and saying
    /// "no data" for a range nobody pulled is the collapse this answers. The
    /// read is a count over the census, so it is a screen read and not a sync.
    ///
    /// No open engine answers `NotFetched`: nothing is known about the range
    /// either way, and `Empty` would be a claim. With no credential the rows
    /// are Garmin's, and the backfill's progress says how far they reach.
    pub(super) fn range_coverage(&self, oldest: String, newest: String) -> RangeCoverage {
        let athlete_id = SYNC_SERVICE.athlete_id().unwrap_or_default();
        with_reader(move |conn| {
            crate::persistence::activities::pooled::range_coverage(
                conn,
                &athlete_id,
                &oldest,
                &newest,
            )
        })
        .unwrap_or(RangeCoverage::NotFetched)
    }

    /// How much of the signed-in athlete's library is on the device: the
    /// activity pages and the GPS tracks, each as stored against upstream.
    ///
    /// Every progress figure before this one was the current run's own queue,
    /// so a library of 1,598 rides with 400 tracks stored reported "12/12" and
    /// then nothing. This is the window the athlete asked for, counted off the census.
    ///
    /// No open engine answers zeros, which every surface reads as nothing to
    /// report: nothing is known about the account, and a figure would be a
    /// claim. With no credential the figures count the Garmin rows stored.
    pub(super) fn library_coverage(&self) -> LibraryCoverage {
        with_reader(library_coverage_of).unwrap_or_default()
    }

    /// Fetch and store one date window of activities. Returns instantly,
    /// naming whether the job started and, if not, whether asking again later
    /// would. The feed calls this for windows the default sync misses.
    ///
    /// A window the census says is already local and current answers `NotOwed`
    /// without starting anything. The check is made before the exclusive slot
    /// is claimed, so a window that owes nothing never shows up as a running
    /// sync, and the caller needs no memory of what it has already asked for:
    /// a `Set` a relaunch empties is what made every launch re-download the
    /// pages the feed had already scrolled to.
    pub(super) fn sync_activities_window(
        &self,
        oldest: String,
        newest: String,
    ) -> Result<FfiStartOutcome, VeloqError> {
        Ok(start_window_sync(oldest, newest))
    }

    /// Fetch and store a power curve for a sport and window. The outcome says
    /// why it did not start: `Busy` while the same curve is being fetched,
    /// `Held` while a failed one backs off, `NotConfigured` with no credential.
    pub(super) fn sync_power_curve(&self, sport: String, days: f64) -> FfiStartResult {
        let days = crate::ffi_types::int_from_wire(days);
        spawn_once(
            JobKey::new("power", &[&sport, &days.to_string()]),
            Intent::User,
            move |install, session| async move { power_curve_job(install, &session, sport, days).await },
        )
    }

    /// Fetch and store a pace curve. `gap` asks for gradient-adjusted pace and
    /// is only honoured for running.
    pub(super) fn sync_pace_curve(&self, sport: String, days: f64, gap: bool) -> FfiStartResult {
        let days = crate::ffi_types::int_from_wire(days);
        spawn_once(
            JobKey::new("pace", &[&sport, &days.to_string(), &gap.to_string()]),
            Intent::User,
            move |install, session| async move {
                pace_curve_job(install, &session, sport, days, gap).await
            },
        )
    }

    /// Fetch and store an activity's work/recovery intervals.
    pub(super) fn sync_activity_intervals(&self, activity_id: String) -> FfiStartResult {
        spawn_once(
            JobKey::new("intervals", &[&activity_id]),
            Intent::User,
            move |install, session| async move {
                activity_intervals_job(install, &session, activity_id).await
            },
        )
    }

    /// Refresh the whole calendar: start a sync that reads the index of all
    /// time whatever its age, and every changed span of it, as a pull down on
    /// the plan does. Answers as `sync_now` does. An ask a held or busy sync
    /// refuses is kept for the next sync that runs.
    pub(super) fn refresh_calendar(&self) -> FfiStartResult {
        CALENDAR_INDEX_ASKED.store(true, Ordering::Relaxed);
        start_full_sync_for(false, SyncCause::Pull)
    }

    /// Fetch and store the calendar events in a date window. An event the
    /// window held and the source no longer lists is marked absent and kept.
    pub(super) fn sync_calendar_events(&self, oldest: String, newest: String) -> FfiStartResult {
        spawn_once(
            JobKey::new("calendar", &[&oldest, &newest]),
            Intent::User,
            move |install, session| async move {
                fetch_and_store_calendar(
                    install,
                    &session,
                    &oldest,
                    &newest,
                    Lane::Interactive.into(),
                )
                .await
            },
        )
    }

    /// Fetch and store an activity's streams for a series selection. The
    /// types string is the cache key, so callers must pass it consistently.
    pub(super) fn sync_activity_streams(
        &self,
        activity_id: String,
        types: String,
    ) -> FfiStartResult {
        spawn_once(
            JobKey::new("streams", &[&activity_id, &types]),
            Intent::User,
            move |install, session| async move {
                activity_streams_job(install, &session, activity_id, types).await
            },
        )
    }

    /// Fetch and store an activity's full detail body, replacing the lighter
    /// row the list sync wrote.
    pub(super) fn sync_activity_detail(&self, activity_id: String) -> FfiStartResult {
        spawn_once(
            JobKey::new("detail", &[&activity_id]),
            Intent::User,
            move |install, session| async move {
                activity_detail_job(install, &session, activity_id).await
            },
        )
    }

    /// Search the signed-in athlete's account for the activities the library
    /// does not hold, for the end of a feed search that has run out of local
    /// results. `query` is the feed's own: a name is searched by name, a date
    /// range alone is listed, and the sport, distance and moving time bounds
    /// narrow what comes back; its paging fields are ignored. Opening a row is
    /// `sync_activity_detail` on its server id.
    ///
    /// A refused or unreachable request resolves `Failed` rather than an empty
    /// list, so the screen can say the search did not happen.
    pub async fn search_remote_activities(
        &self,
        query: crate::FfiActivityBodiesQuery,
    ) -> crate::FfiRemoteActivitySearch {
        use crate::FfiRemoteSearchStatus as Status;
        let Ok(session) = SYNC_SERVICE.build_session() else {
            return crate::FfiRemoteActivitySearch::without_rows(Status::Unavailable);
        };
        if crate::net::connectivity::is_offline() {
            return crate::FfiRemoteActivitySearch::without_rows(Status::Failed);
        }
        let install = crate::persistence::engine_install();
        crate::runtime::ASYNC_RUNTIME
            .spawn(async move {
                let held = async |ids: Vec<String>| {
                    crate::persistence::with_persistent_engine_blocking_for(install, move |e| {
                        e.held_upstream_ids(&ids)
                    })
                    .await
                    .and_then(Result::ok)
                    .unwrap_or_default()
                };
                match crate::net::remote_search::search(&session, &query, held).await {
                    Ok(found) => found.into(),
                    Err(NetError::Unauthorized) => {
                        park_auth_expired(&session).await;
                        crate::FfiRemoteActivitySearch::without_rows(Status::Failed)
                    }
                    Err(e) => {
                        log::warn!("[Sync] remote activity search failed: {e}");
                        crate::FfiRemoteActivitySearch::without_rows(Status::Failed)
                    }
                }
            })
            .await
            .unwrap_or_else(|_| crate::FfiRemoteActivitySearch::without_rows(Status::Failed))
    }

    /// Fetch and store what one activity still lacks for a screen that opens
    /// with no network, its detail streams, intervals and track, resolving with
    /// whether it lacks nothing afterwards.
    ///
    /// For the task a push wakes, which has seconds to finish the ride before
    /// the athlete taps its entry, so it resolves when the work ends rather than
    /// starting a job nobody can wait on. No credential, no network and a
    /// refused credential all resolve false: the bodies stay owed and the next
    /// sync asks for them.
    ///
    /// Once the track is indexed, the activity's section detection is started
    /// and not waited for. The iOS notification service extension cannot hold
    /// a detection run, so this is where a ride pushed there gets its
    /// sections, and the screens hear of them when the run applies. A ride the
    /// Android push already detected starts nothing.
    pub async fn ready_activity_bodies(&self, activity_id: String) -> bool {
        let Ok(session) = SYNC_SERVICE.build_session() else {
            return false;
        };
        if crate::net::connectivity::is_offline() {
            return false;
        }
        let install = crate::persistence::engine_install();
        crate::runtime::ASYNC_RUNTIME
            .spawn(async move {
                if !SYNC_SERVICE.still_signed_in(session.account()) {
                    return false;
                }
                match ready_owed_activity(install, &session, &activity_id).await {
                    Ok(ready) => {
                        let started = crate::runtime::ASYNC_RUNTIME
                            .spawn_blocking(move || {
                                crate::objects::detection::start_for_activity(install, &activity_id)
                            })
                            .await;
                        if let Err(e) = started {
                            log::warn!("[Sync] no detection start after readying: {e}");
                        }
                        ready
                    }
                    Err(NetError::Unauthorized) => {
                        park_auth_expired(&session).await;
                        false
                    }
                    Err(e) => {
                        log::warn!("[Sync] {activity_id} could not be readied: {e}");
                        false
                    }
                }
            })
            .await
            .unwrap_or(false)
    }

    /// Fetch and store the `time` streams the section-performance maths needs.
    /// Activities that already have one are skipped, so a repeat call over the
    /// same list costs nothing.
    pub(super) fn sync_time_streams(&self, activity_ids: Vec<String>) -> FfiStartResult {
        if activity_ids.is_empty() {
            // Nothing was asked for, so refusing is the right answer and will
            // stay the right answer.
            return FfiStartOutcome::NotOwed.into();
        }
        let key = JobKey::over("timestreams", &activity_ids);
        spawn_once(key, Intent::Backfill, move |install, session| async move {
            time_streams_job(install, &session, activity_ids).await
        })
    }

    /// Soft-cancel the running sync.
    pub(super) fn cancel(&self) {
        SYNC_SERVICE.request_cancel();
    }

    /// Current status snapshot.
    pub(super) fn get_sync_status(&self) -> FfiSyncStatus {
        SYNC_SERVICE.snapshot()
    }

    /// How many on-demand bodies have landed in SQLite this session.
    ///
    /// An on-demand fetch settles on a Rust thread with no way to reach the
    /// TypeScript listener map, so a reader waiting on a body watches this and
    /// fans a change out over the engine channel when it moves.
    pub(super) fn bodies_stored(&self) -> f64 {
        bodies_stored() as f64
    }
}
