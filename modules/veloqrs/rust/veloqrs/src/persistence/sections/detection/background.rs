//! Starting a background detection run: the gates that refuse one, the funnel
//! every arm passes through, and the worker that loads the pool and detects,
//! then applies the result or hands it back.

use super::*;

impl PersistentEngine {
    /// Start section detection in a background thread.
    ///
    /// Returns a handle that can be polled for completion and progress.
    ///
    /// Detection always covers every activity, so the catalogue is a pure
    /// function of the activity set plus config.
    ///
    /// Note: This method is designed to be non-blocking on the calling thread.
    /// All heavy operations (groups loading, track loading, detection) happen
    /// in the background thread to keep the UI responsive.
    pub fn detect_sections_background(&mut self) -> SectionDetectionHandle {
        self.detect_sections_background_applying(ApplyOn::Caller)
    }

    /// The funnel every detection arm passes through, so the suspension gate
    /// sits here rather than at each caller. `apply_on` says which thread
    /// applies the result: a run installed in the shared slot and polled from
    /// JavaScript takes [`ApplyOn::Worker`], everything that blocks on the
    /// result takes [`ApplyOn::Caller`].
    pub(crate) fn detect_sections_background_applying(
        &mut self,
        apply_on: ApplyOn,
    ) -> SectionDetectionHandle {
        // The switch is the honest opt-out, so it holds every arm rather
        // than only the screens that used to read it in TypeScript. First,
        // because a library that wants no detection wants no cutover detect
        // either, and the check is one settings row.
        if !self.detection_enabled() {
            log::info!("veloqrs: [SectionDetection] Refused: detection is switched off");
            return Self::refused_detection_handle(DETECTION_PHASE_DISABLED);
        }
        if super::super::conditioning::detection_suspended() {
            log::info!(
                "veloqrs: [SectionDetection] Refused: detection is suspended for a backfill"
            );
            return Self::refused_detection_handle(DETECTION_PHASE_SUSPENDED);
        }
        // Every apply stamps this build's detector on the catalogue, so
        // a detect that beats the cutover retires the migration over a
        // catalogue nothing has captured. Refuse until the cutover has run.
        // `..._unchecked` is how the cutover's own cold detect gets past.
        if self.cutover_is_owed() {
            log::info!("veloqrs: [SectionDetection] Refused: a detector cutover is owed");
            return Self::refused_detection_handle(DETECTION_PHASE_CUTOVER_OWED);
        }
        self.detect_sections_background_unchecked_applying(apply_on)
    }

    /// Admit a forced run before clearing the processed set it will rebuild.
    pub(crate) fn force_detect_sections_background_applying(
        &mut self,
    ) -> Result<SectionDetectionHandle, DetectionRefusal> {
        if !self.detection_enabled() {
            return Err(DetectionRefusal::SwitchedOff);
        }
        if super::super::conditioning::detection_suspended() {
            return Err(DetectionRefusal::Suspended);
        }
        if self.cutover_is_owed() {
            return Err(DetectionRefusal::CutoverOwed);
        }
        if self.worker_db_path("detection").is_err() {
            return Err(DetectionRefusal::MemoryEngine);
        }
        self.clear_processed_activity_ids();
        Ok(self.detect_sections_background_unchecked_applying(ApplyOn::Worker))
    }

    /// The run behind [`detect_sections_background`], after its admission
    /// gates have passed. The backfill's final re-cut also uses this while it
    /// holds detection suspended for every other caller.
    pub(crate) fn detect_sections_background_unchecked(&mut self) -> SectionDetectionHandle {
        self.detect_sections_background_unchecked_applying(ApplyOn::Caller)
    }

    /// [`detect_sections_background_unchecked`] with the choice of which
    /// thread applies the result.
    pub(crate) fn detect_sections_background_unchecked_applying(
        &mut self,
        apply_on: ApplyOn,
    ) -> SectionDetectionHandle {
        if let Err(reason) = self.worker_db_path("detection") {
            log::error!("veloqrs: [SectionDetection] Refused: {reason}");
            return Self::refused_detection_handle(DETECTION_PHASE_MEMORY_ENGINE);
        }
        // A clear owed from an earlier failed DELETE is settled here, before
        // the processed set is read: this is the one place the stale set would
        // otherwise short-circuit a detect the config change asked for.
        self.retry_pending_processed_clear();

        let (tx, rx) = mpsc::channel();
        // Out-of-band channel for the evidence-cache update. Left unsent by
        // the short-circuit, so the caller's `take_cache` returns None and the
        // engine cache is untouched.
        let (cache_tx, cache_rx) = mpsc::channel::<CacheUpdate>();
        // Mid-fold checkpoints go here rather than down the channel, so a run
        // nobody polls holds one copy of the catalogue and not one per two
        // seconds of fold.
        let checkpoint_slot = Arc::new(CheckpointSlot::default());
        let worker_checkpoint = Arc::clone(&checkpoint_slot);
        // Present only for a self-applying run, and set once its own apply
        // has landed. The poll reads it to tell a result it must save from a
        // run that has already saved itself.
        let worker_applied = match apply_on {
            ApplyOn::Worker => Some(Arc::new(AtomicBool::new(false))),
            ApplyOn::Caller => None,
        };
        // Which library this run belongs to. Captured here, on the thread that
        // holds the engine, so a restore installing another database under the
        // worker cannot be mistaken for this one: the path is the same file
        // name either way.
        let install_at_spawn = super::super::super::engine_install();

        // Create shared progress tracker
        let progress = SectionDetectionProgress::new();
        let progress_clone = progress.clone();

        let groups_epoch_at_spawn = self.groups_dirty_epoch;
        self.mark_run_spawn();

        // Short-circuit: no new activities and no cluster owing a recompute
        // means nothing to detect, and no evidence for the debounce. The
        // debounce counts arrivals, so this detect steps it zero times: the
        // visible catalogue, the pending ledger and the registry stay as the
        // last ingest left them, and a dissolve that ingest began converges on
        // the arrivals of the next one rather than on idle syncs. Only the
        // processed ids are saved. A blocking caller still receives a batch to
        // hand to the apply, the last raw one or, in a fresh process, the
        // visible catalogue, and the apply recognises it and steps nothing.
        // A registry that owes its view to the saved catalogue, as a restore
        // leaves it, is not short-circuited: the run is what writes that view.
        //
        // Every caller holds the engine lock here, so the test reads the
        // engine in place and copies nothing first. The cache's debt is read
        // from its row's count while the cache is still unrestored, so an echo
        // never pays the cache's decode either.
        let pool = self.detect_pool_ids();
        let nothing_new = pool
            .iter()
            .all(|id| self.processed_activity_ids.contains(id));
        if nothing_new
            && self.sections.iter().any(|s| !s.is_user_defined)
            && self.evidence_cache_debt() == 0
            && !self.section_identity_owes_apply()
        {
            log::info!(
                "veloqrs: [SectionDetection] No new activities, skipping detection ({} already processed)",
                self.processed_activity_ids.len()
            );
            let all_ids = pool;
            // No detection ran, so the evidence cache is unchanged: `cache_tx` is
            // dropped unsent, `take_cache` returns None, and the caller leaves the
            // engine cache as-is.
            match &worker_applied {
                // A self-applying run saves the processed ids on a thread of
                // its own, so neither the ask nor the poll behind it pays for
                // the write.
                Some(flag) => {
                    self.idle_batch = None;
                    let flag = Arc::clone(flag);
                    let echo_progress = progress.clone();
                    let completion_slot = Arc::clone(&checkpoint_slot);
                    #[cfg(test)]
                    let worker_guard = crate::test_globals::detection_worker_started();
                    crate::threads::spawn_background("veloq-save", move || {
                        #[cfg(test)]
                        let _worker_guard = worker_guard.running();
                        // The guard holds the sender, so the notice lands
                        // once the outcome is readable.
                        let ended = DetectionEnded::holding(tx).settling(Some(completion_slot));
                        echo_progress.set_phase("saving", 1);
                        if settle_idle_on_worker(
                            install_at_spawn,
                            &all_ids,
                            &echo_progress,
                            groups_epoch_at_spawn,
                        ) {
                            flag.store(true, Ordering::SeqCst);
                        }
                        ended.senders().send((Vec::new(), Vec::new())).ok();
                    });
                    return SectionDetectionHandle {
                        receiver: rx,
                        final_update: std::sync::Mutex::new(None),
                        cache_receiver: cache_rx,
                        checkpoint: checkpoint_slot,
                        progress,
                        worker_applied,
                        cancel: Arc::new(AtomicBool::new(false)),
                        run_groups: Default::default(),
                    };
                }
                // The owned copy the caller receives is made on a thread of
                // its own, never on the one that asked for the detect.
                None => {
                    let echo: Arc<[FrequentSection]> = match &self.raw_sections {
                        Some(raw) => Arc::clone(raw),
                        None => self
                            .sections
                            .iter()
                            .filter(|s| !s.is_user_defined)
                            .map(|s| FrequentSection::clone(s))
                            .collect(),
                    };
                    self.idle_batch = Some(Arc::clone(&echo));
                    crate::threads::spawn_background("veloq-echo", move || {
                        tx.send((echo.to_vec(), all_ids)).ok();
                    });
                }
            }
            return SectionDetectionHandle {
                receiver: rx,
                final_update: std::sync::Mutex::new(None),
                cache_receiver: cache_rx,
                checkpoint: Arc::new(CheckpointSlot::default()),
                progress,
                worker_applied,
                // The echo is one send and already under way; there is no
                // stage boundary to stop it at.
                cancel: Arc::new(AtomicBool::new(false)),
                run_groups: Default::default(),
            };
        }

        // This detect has evidence to offer, so a batch an earlier idle one
        // handed out and nobody applied is no longer the next apply's.
        self.idle_batch = None;

        let db_path = self.db_path.clone();
        let section_config = self.section_config.clone();

        // The incremental folds new activities into a per-cluster evidence
        // cache. The worker takes the engine's cache and its folded-id shadow
        // as shared handles and makes its own copy to fold into, on its own
        // thread. It ships the copy back via `cache_tx`; the cache-aware apply
        // stores it only if the save succeeds, so `self`'s cache can never
        // advance past the applied catalogue.
        let (cache_at_spawn, folded_at_spawn) = self.shared_evidence_cache();

        // Capture whether groups need recomputation. Instead of blocking the
        // calling thread (which freezes the JS progress bar), we pass this
        // flag to the background thread and let it recompute from DB.
        let needs_group_recompute = self.groups_dirty;
        let match_config = self.match_config.clone();
        let current_groups = self.groups.clone();
        let group_generation = self.group_generation;
        let moved_tracks: HashSet<String> = self.moved_tracks.keys().cloned().collect();
        let reach = Arc::clone(&self.spatial_index);

        // The sport of every activity, keyed by its id.
        let sport_map: HashMap<String, String> = self
            .activity_metadata
            .iter()
            .map(|(id, m)| (id.clone(), m.sport_type.clone()))
            .collect();
        let activity_ids = self.detect_pool_ids();
        let held_out_at_spawn: HashSet<String> = {
            let pooled: HashSet<&String> = activity_ids.iter().collect();
            self.activity_metadata
                .keys()
                .filter(|id| !pooled.contains(id))
                .cloned()
                .collect()
        };

        // The catalogue this detect re-derives from. It seeds the Unified
        // incremental (its add/dissolve diff is computed against this prior
        // catalogue). Only the auto catalogue belongs here: `self.sections`
        // also carries the durable user-defined sections (custom + accepted)
        // for the matcher, but the incremental converges the AUTO batch and
        // must not treat a custom section as an auto prior. The engine's own
        // payloads are shared here and copied on the worker, not under the lock.
        let existing_at_spawn: Vec<Arc<FrequentSection>> = self
            .sections
            .iter()
            .filter(|s| !s.is_user_defined)
            .cloned()
            .collect();

        // Pinned sections hold their drawn line: the fold freezes them and
        // withholds any fresh cut sharing their corridor. Read here, on the
        // engine, so the worker takes the durable intent as an explicit input.
        let pinned_ids = self.pinned_section_ids();

        // What the fold will actually read, asked before anything is read.
        //
        // Phase one routes on the new ids, phase two recomputes only a dirty
        // cluster and reads only its own members, and phase three tolerates a
        // missing id. So a track outside every touched cluster is loaded and
        // decoded for nothing, which at a real library's size is most of them
        // on a sync that stores one activity.
        //
        // The plan is a superset by construction and the bbox comes from the
        // metadata rather than the track, so it can never be short: that would
        // panic a recompute rather than answer worse. An empty plan, a cold
        // cache or a non-Unified path all fall back to the whole pool.
        let ids_to_load = plan_pool(
            &activity_ids,
            &folded_at_spawn,
            &cache_at_spawn,
            &self.activity_metadata,
            &section_config,
        )
        .unwrap_or_else(|| activity_ids.clone());
        let narrowed_pool = ids_to_load.len() < activity_ids.len();
        // A cluster a removal emptied is cut by a fold that reads no track,
        // so a narrowed pool with nothing to load still folds.
        let owes_cut = cache_at_spawn.dirty_clusters() > 0;
        // A run that will fold takes the engine's handle to the cache, so the
        // worker holds the only one and moves it rather than copying it. The
        // stored row holds this cache, so a run that aborts before its fold
        // leaves the engine to restore from the row on its next read.
        if (!ids_to_load.is_empty() || owes_cut) && self.evidence_row_current {
            self.mark_evidence_cache_unrestored();
        }
        // Every track is held back for its elevation, so the pool is empty by
        // choice and not because the store lost a row. `detect_pool_ids` only
        // returns nothing from a library with metadata when every track is owed.
        let held_back = activity_ids.is_empty() && !self.activity_metadata.is_empty();
        // A narrowed pool that loads nothing echoes the last batch, which the
        // worker copies out of this shared handle only if it gets that far.
        let raw_at_spawn = if narrowed_pool {
            self.raw_sections.clone()
        } else {
            None
        };
        if narrowed_pool {
            log::info!(
                "veloqrs: [SectionDetection] pool narrowed to {} of {} tracks by the clusters the new ids touch",
                ids_to_load.len(),
                activity_ids.len()
            );
        }
        progress.set_phase("loading", ids_to_load.len() as u32);

        // Clone activity_ids for the background thread (to persist as processed after detection)
        let all_activity_ids = activity_ids.clone();

        let applied_flag = worker_applied.clone();

        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_worker = Arc::clone(&cancel);
        let run_groups: Arc<std::sync::OnceLock<(bool, u64)>> = Arc::default();
        let worker_run_groups = Arc::clone(&run_groups);

        let completion_slot = applied_flag.as_ref().map(|_| Arc::clone(&checkpoint_slot));
        // Taken here, under the engine lock that captured the flag, and held
        // until the run ends, so a regroup scheduled meanwhile leaves the
        // question of what is still owed to this run's apply.
        let regroup_claim = if needs_group_recompute {
            super::super::super::regroup::claim_regroup(&self.db_path)
        } else {
            None
        };
        DETECTION_WORKERS_STARTED.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        #[cfg(test)]
        let worker_guard = crate::test_globals::detection_worker_started();
        crate::threads::spawn_background("veloq-detect", move || {
            #[cfg(test)]
            let _worker_guard = worker_guard.running();
            // The guard holds both senders, so whether the run applied,
            // aborted or panicked the notice lands after the outcome the poll
            // behind it will read.
            let ended = DetectionEnded::holding((tx, cache_tx)).settling(completion_slot);
            log::info!(
                "veloqrs: [SectionDetection] Background thread started with {} activity IDs",
                ids_to_load.len()
            );
            // Copied at once and let go, so an edit the engine makes meanwhile
            // copies no section it would otherwise edit in place.
            let existing_sections: Vec<FrequentSection> = existing_at_spawn
                .iter()
                .map(|s| FrequentSection::clone(s))
                .collect();
            drop(existing_at_spawn);

            let conn = match crate::persistence::library_file::open_library(
                &db_path,
                crate::persistence::library_file::Access::Create,
            ) {
                Ok(c) => {
                    let _ = c.busy_timeout(std::time::Duration::from_secs(5));
                    let _ = crate::persistence::apply_write_pragmas(&c);
                    c
                }
                Err(e) => {
                    log::warn!("veloqrs: [SectionDetection] Failed to open DB: {:?}", e);
                    return;
                }
            };

            // A pool already decoded and rejected is not decoded again until it
            // changes or the window lapses, so an unreadable store costs one
            // full load per window rather than one per sync. The run still ends
            // without a result, so the poll reports the same abort.
            if abandon_window_active(&conn, &activity_ids) {
                log::error!(
                    "veloqrs: [SectionDetection] Abandoning detection: this pool of {} activities was already found unreadable within the last {} hours. The catalogue is left unchanged.",
                    activity_ids.len(),
                    ABANDON_RETRY_SECONDS / 3600
                );
                progress_clone.set_phase("aborted", 0);
                return;
            }

            // Between stages, never inside one. Returning without sending is
            // the abort shape this worker already uses: the poll reads the
            // channel as gone, clears the handle, and the slot is free for the
            // next run.
            if cancel_worker.load(Ordering::SeqCst) {
                log::info!("veloqrs: [SectionDetection] Cancelled before the groups were built");
                progress_clone.set_phase(PHASE_CANCELLED, 0);
                return;
            }

            let (groups, regroup_owed) = if regroup_claim.is_some() {
                log::info!(
                    "veloqrs: [SectionDetection] Recomputing route groups on background thread..."
                );
                let (groups, save) = regroup_on_worker(
                    &conn,
                    install_at_spawn,
                    &match_config,
                    &HeldCatalogue {
                        groups: &current_groups,
                        generation: group_generation,
                        moved_tracks: &moved_tracks,
                        reach: &reach,
                    },
                    apply_on,
                    &super::super::super::job_runs::RunKey::from_stored(
                        progress_clone.run_key.clone(),
                    ),
                );
                (groups, Some(save.owes_regroup()))
            } else if needs_group_recompute {
                log::info!(
                    "veloqrs: [SectionDetection] A regroup is already in flight, leaving the grouping to it"
                );
                (load_groups_from_db(&conn), None)
            } else {
                (load_groups_from_db(&conn), Some(false))
            };
            // Before any result is sent, so a caller that applies the result
            // reads what this regroup decided once it has received it. A run
            // that left the grouping to another regroup records nothing, and
            // the caller keeps the flag that regroup settles.
            if let Some(owed) = regroup_owed {
                let _ = worker_run_groups.set((owed, groups_epoch_at_spawn));
            }
            log::info!(
                "veloqrs: [SectionDetection] {} groups ready (recomputed={})",
                groups.len(),
                needs_group_recompute
            );

            if cancel_worker.load(Ordering::SeqCst) {
                log::info!("veloqrs: [SectionDetection] Cancelled before the track load");
                progress_clone.set_phase(PHASE_CANCELLED, 0);
                return;
            }

            progress_clone.set_phase("loading", ids_to_load.len() as u32);

            // The detector consumes full-resolution tracks and borrows each
            // one directly, so every track must be resident at once. Chunking
            // caps the transient spike, the resident set is inherent to the
            // all-pairs algorithm, and downsampling on load would change
            // detection output. `track_pool::load_tracks_chunked` is the one
            // loader; the preview cuts over a pool built the same way, and it
            // used to be a second copy of this loop that had already diverged
            // on what it reported about a corrupt row.
            const MEMORY_WARN_THRESHOLD: usize = 800;

            if ids_to_load.len() > MEMORY_WARN_THRESHOLD {
                log::warn!(
                    "veloqrs: [SectionDetection] Loading {} full-resolution tracks for detection - all must stay resident simultaneously (all-pairs algorithm). Peak memory may be high (~{}MB est.); chunked load bounds only the transient spike, not the resident set.",
                    ids_to_load.len(),
                    // Rough estimate: ~64KB resident per track at ~1k points.
                    ids_to_load.len() * 64 / 1024,
                );
            }

            let pool = match super::super::track_pool::load_tracks_chunked(
                &conn,
                &ids_to_load,
                &progress_clone,
                &cancel_worker,
            ) {
                Ok(pool) => pool,
                Err(super::super::track_pool::TrackLoadError::Cancelled) => {
                    log::info!("veloqrs: [SectionDetection] Cancelled during the track load");
                    progress_clone.set_phase(PHASE_CANCELLED, 0);
                    return;
                }
                Err(super::super::track_pool::TrackLoadError::ReadFailed) => {
                    log::error!("veloqrs: [SectionDetection] Track pool read failed");
                    progress_clone.set_phase("aborted", 0);
                    return;
                }
            };

            let corrupt_tracks = pool.corrupt;
            let tracks = pool.tracks;

            // Activity start times for the occasion support floor: ground
            // visited only within one stay is a trip, not repetition. Dates
            // before 2000 are treated as unknown (each its own occasion),
            // mirroring how anonymised exports are handled corpus-side. Read
            // here beside the tracks, on the worker's own connection, and for
            // the tracks the fold reads when the pool is narrowed.
            let start_epochs = start_epochs_of(&conn, narrowed_pool.then_some(&ids_to_load));

            log::info!(
                "veloqrs: [SectionDetection] Loaded {} tracks ({} empty/missing, {} unreadable) from {} activity IDs",
                tracks.len(),
                pool.empty,
                corrupt_tracks.len(),
                ids_to_load.len()
            );

            // The pool is the corpus the catalogue is cut over, so an
            // unreadable row is never absorbed quietly. It is named in the log
            // and recorded in schema_info, and past both bars the run is
            // abandoned rather than allowed to re-cut every section against a
            // corpus smaller than the user's library. Dropping `tx` unsent
            // leaves the poll reporting Died, which clears the handle and
            // leaves the stored catalogue exactly as it stands.
            let library_readable = activity_ids.len() - corrupt_tracks.len();
            // A pool held back whole for its elevation reads no rows. The count
            // below covers the whole table, which still holds the owed rows, so
            // it cannot equal what the pool read and is not a check on it.
            let empty_verified = if tracks.is_empty() {
                let rows_counted = conn
                    .query_row("SELECT COUNT(*) FROM gps_tracks", [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .ok();
                empty_pool_verified(
                    narrowed_pool,
                    held_back,
                    corrupt_tracks.len(),
                    rows_counted,
                    pool.readable,
                )
            } else {
                true
            };
            let usable = pool_is_usable(library_readable, corrupt_tracks.len()) && empty_verified;
            log_corrupt_tracks("SectionDetection", library_readable, &corrupt_tracks);
            progress_clone.set_pool(
                activity_ids.len(),
                corrupt_tracks
                    .iter()
                    .map(|t| t.activity_id.clone())
                    .collect(),
            );

            if !usable {
                if tracks.is_empty() {
                    log::error!(
                        "veloqrs: [SectionDetection] Abandoning detection: the empty track pool could not be verified against stored rows. The catalogue is left unchanged."
                    );
                } else {
                    log::error!(
                        "veloqrs: [SectionDetection] Abandoning detection: {} of {} stored tracks are unreadable, past both the {} row floor and the {:.0}% ceiling. The catalogue is left unchanged.",
                        corrupt_tracks.len(),
                        activity_ids.len(),
                        MIN_CORRUPT_TO_ABANDON,
                        MAX_CORRUPT_POOL_FRACTION * 100.0
                    );
                }
                record_abandoned_pool(&conn, install_at_spawn, &activity_ids);
                progress_clone.set_phase("aborted", 0);
                return;
            }
            clear_abandoned_pool(&conn, install_at_spawn);

            if tracks.is_empty() && !(narrowed_pool && owes_cut) {
                log::info!("veloqrs: [SectionDetection] No tracks loaded, skipping detection");
                // A held-back pool keeps the stored catalogue, as a narrowed
                // pool that loads nothing does: the owed tracks were never
                // judged, so nothing says the catalogue should go.
                let sections = match (narrowed_pool || held_back, raw_at_spawn) {
                    (false, _) => Vec::new(),
                    (true, Some(raw)) => raw.to_vec(),
                    (true, None) => existing_sections,
                };
                match &applied_flag {
                    Some(flag) => {
                        progress_clone.set_phase("saving", 1);
                        if apply_on_worker(
                            install_at_spawn,
                            sections,
                            None,
                            &all_activity_ids,
                            &progress_clone,
                            regroup_owed,
                            groups_epoch_at_spawn,
                        ) {
                            flag.store(true, Ordering::SeqCst);
                        }
                    }
                    None => {
                        progress_clone.set_phase("complete", 0);
                        ended.senders().0.send((sections, all_activity_ids)).ok();
                        return;
                    }
                }
                ended.senders().0.send((Vec::new(), all_activity_ids)).ok();
                return;
            }

            let total_points: usize = tracks.iter().map(|(_, t)| t.len()).sum();
            log::info!(
                "veloqrs: [SectionDetection] Total GPS points: {}, avg per track: {}",
                total_points,
                total_points / tracks.len().max(1)
            );

            progress_clone.set_phase("analyzing", 0);

            // The per-point time offsets the lift veto reads. Held here so
            // the borrowed view below outlives the fold, and positional to
            // `tracks` so an activity with no stored stream, or one whose
            // stream does not index its points, simply reads as untimed.
            // Four bytes a point beside the pool's sixteen, on a resident
            // set the loader already warns about above.
            let Ok(seconds) = super::super::track_pool::load_seconds_chunked(&conn, &tracks) else {
                log::info!("veloqrs: [SectionDetection] Suspended during the time-stream load");
                progress_clone.set_phase(PHASE_CANCELLED, 0);
                return;
            };
            let timed = seconds.iter().filter(|s| !s.is_empty()).count();
            let seconds_view = super::super::track_pool::seconds_view(&seconds);
            log::info!(
                "veloqrs: [SectionDetection] {} of {} pool tracks carry a time stream the veto can read",
                timed,
                tracks.len()
            );

            {
                // The order-free CACHED incremental. It folds only the
                // activities not yet in the evidence cache and recomputes just the
                // cluster(s) they touch, reusing every untouched cluster verbatim,
                // so a multi-cluster sync is O(touched-cluster) not O(pool). The
                // result is identical to the batch by construction (each cluster
                // is an order-free pure function of its set).
                //
                // The new-id set is derived from the cache's own folded shadow,
                // NOT from `processed_activity_ids`: `pool − folded_at_spawn`. On a
                // cold cache (fresh engine, restart, or any invalidation) that is
                // the whole pool, so the fold seeds every cluster = the full batch;
                // on a warm cache it is just the genuinely new activities. This is
                // what makes a restart self-heal (the DB holds the catalogue; the
                // cache rebuilds) without ever double-routing an already-folded id.
                let new_ids_for_cache: Vec<String> = tracks
                    .iter()
                    .map(|(id, _)| id.clone())
                    .filter(|id| !folded_at_spawn.contains(id))
                    .collect();
                let new_id_refs: Vec<&str> = new_ids_for_cache.iter().map(|s| s.as_str()).collect();

                log::info!(
                    "veloqrs: [SectionDetection] Unified cached incremental: {} new of {} pool tracks against {} existing sections ({} folded in cache)",
                    new_id_refs.len(),
                    tracks.len(),
                    existing_sections.len(),
                    folded_at_spawn.len(),
                );

                let mut cache = owned_evidence_cache(cache_at_spawn);
                // The cache will fold everything it did before plus the new pool
                // ids just routed (each present in the pool, so actually folded).
                // Keeping this shadow set in step with the returned cache is what
                // lets the next detect compute `pool − folded` correctly.
                let mut folded_after = Arc::unwrap_or_clone(folded_at_spawn);
                folded_after.extend(new_ids_for_cache.iter().cloned());
                // A checkpoint after each cut cluster, throttled: the poller
                // persists the newest one, so a killed run resumes from
                // there instead of from the last completed detect.
                let run_started = std::time::Instant::now();
                let mut last_checkpoint = run_started;
                let mut last_done = 0usize;
                // A cancel is read here, at each cluster boundary: the fold
                // stops after putting one unthrottled checkpoint, so the slot
                // holds the point it stopped at and a retry resumes from it.
                let mut observe = |done: usize, total: usize, cache: &SectionEvidenceCache| {
                    progress_clone.set_progress(done, total);
                    let cancelled = cancel_worker.load(Ordering::SeqCst);
                    if !cancelled
                        && !checkpoint_due(
                            done,
                            total,
                            last_done,
                            last_checkpoint.elapsed(),
                            run_started.elapsed(),
                        )
                    {
                        return ControlFlow::Continue(());
                    }
                    last_checkpoint = std::time::Instant::now();
                    last_done = done;
                    worker_checkpoint.put(CacheUpdate {
                        cache: cache.checkpoint(),
                        folded_ids: folded_after.clone(),
                        pool: HashSet::new(),
                        held_out: HashSet::new(),
                        checkpoint: true,
                        boundaries: Vec::new(),
                        held_lines: None,
                    });
                    if cancelled {
                        ControlFlow::Break(())
                    } else {
                        ControlFlow::Continue(())
                    }
                };
                let pinned_set: HashSet<String> = pinned_ids.iter().cloned().collect();
                let fold_started = std::time::Instant::now();
                let fold = match tracematch::detect_fold(
                    &mut cache,
                    &existing_sections,
                    &tracematch::DetectInput::new(&tracks, &sport_map)
                        .with_seconds(&seconds_view)
                        .with_start_epochs(&start_epochs),
                    &new_id_refs,
                    &section_config,
                    &tracematch::SectionUpdatePolicy {
                        pinned_ids,
                        freeze_all_geometry: false,
                    },
                    Some(&mut observe),
                ) {
                    Ok(fold) => fold,
                    Err(stopped) => {
                        // Nothing is sent and nothing is applied, the shape
                        // of the earlier cancel checks: the stored catalogue
                        // stays as it was.
                        log::info!(
                            "veloqrs: [SectionDetection] Cancelled during the fold, after {} of {} clusters",
                            stopped.done,
                            stopped.total
                        );
                        progress_clone.set_phase(PHASE_CANCELLED, stopped.total as u32);
                        progress_clone.set_progress(stopped.done, stopped.total);
                        return;
                    }
                };
                progress_clone.note_phase("detection", fold_started.elapsed().as_millis());
                let held_lines = Some(crate::persistence::sections::waiting::held_rows(
                    &fold.held,
                    &pinned_set,
                ));
                let sections_to_send = fold.catalogue;

                log::info!(
                    "veloqrs: [SectionDetection] Unified cached incremental complete: {} sections",
                    sections_to_send.len()
                );

                // The fold is the last reader of the pool and its time
                // streams. Held across the apply below they sit resident
                // beside everything the apply loads for itself, so the run
                // peaks at two full passes of the library rather than one.
                drop(seconds_view);
                drop(seconds);
                drop(tracks);

                let update = CacheUpdate {
                    cache,
                    folded_ids: folded_after,
                    pool: activity_ids.iter().cloned().collect(),
                    held_out: held_out_at_spawn,
                    checkpoint: false,
                    boundaries: fold.boundaries,
                    held_lines,
                };

                // No consensus seed here. The accumulator is read only by
                // `sections::incremental`, which the unified arm never calls,
                // so seeding it rebuilds an R-tree and rescans every member
                // track per section for a value nothing consumes.

                progress_clone.set_phase("saving", 1);
                match &applied_flag {
                    // A self-applying run saves its own result here, on this
                    // thread, and only then reports finished. The cache goes
                    // straight into the apply rather than out on `cache_tx`:
                    // nobody downstream takes it, and the poll behind this
                    // has nothing left to adopt.
                    Some(flag) => {
                        if apply_on_worker(
                            install_at_spawn,
                            sections_to_send,
                            Some(update),
                            &all_activity_ids,
                            &progress_clone,
                            regroup_owed,
                            groups_epoch_at_spawn,
                        ) {
                            flag.store(true, Ordering::SeqCst);
                        }
                        ended.senders().0.send((Vec::new(), Vec::new())).ok();
                    }
                    // Ship the cache update BEFORE the main result. `recv`/`poll_state`
                    // on the main channel is the caller's signal to `take_cache`, so
                    // sending the cache first guarantees it is present by then.
                    None => {
                        ended.senders().1.send(update).ok();
                        ended
                            .senders()
                            .0
                            .send((sections_to_send, all_activity_ids))
                            .ok();
                    }
                }
            }
        });

        SectionDetectionHandle {
            receiver: rx,
            final_update: std::sync::Mutex::new(None),
            cache_receiver: cache_rx,
            checkpoint: checkpoint_slot,
            progress,
            worker_applied,
            cancel,
            run_groups,
        }
    }
}
