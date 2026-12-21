use crate::error::{VeloqError, with_engine, with_reader};
use crate::persistence::attempts::{self, Claim, ClaimGuard, JobKey};
use crate::persistence::persistent_engine_ffi::SECTION_DETECTION_HANDLE;
use crate::persistence::route_grouping_preview::{
    PreviewOutcome as GroupingOutcome, PreviewStrictness, ROUTE_GROUPING_PREVIEW_HANDLE,
    RouteSpread,
};
use crate::persistence::run::{FfiRunProgress, FfiRunState};
use crate::persistence::sections::preview::{
    PreviewCentre, PreviewOverlay, PreviewPoll, SECTION_PREVIEW_HANDLE,
};
use crate::persistence::start::{FfiStartOutcome, FfiStartResult};
use crate::poison::Recover;
use log::info;
use std::sync::Arc;

#[derive(uniffi::Object)]
pub struct SectionPreview {
    pub(crate) _private: (),
}

#[uniffi::export]
impl SectionPreview {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// Ranked riding areas. Sections substrate (bounds cache + visit_count)
    /// when any auto section carries bounds, activity-bbox bins otherwise
    /// ((0, 0, 0, 0) sentinel filtered). Ordered visit_total DESC, bin_key ASC.
    pub fn centres(&self, limit: u32) -> Result<Vec<PreviewCentre>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::sections::preview::pooled::preview_centres(conn, limit)
        })
    }

    /// The live auto catalogue for the riding area containing (lat, lng), in
    /// the same section shape a run's payload carries. Scoped
    /// by the same component the run uses, so the screen opens on exactly the
    /// catalogue the next run will diff against. None when no activity covers
    /// the point.
    pub fn current(
        &self,
        lat: f64,
        lng: f64,
    ) -> Result<Option<Vec<crate::FfiPreviewSection>>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::sections::preview::pooled::preview_current(conn, lat, lng)
        })
    }

    /// Resolve the whole geo component containing (lat, lng) and start the
    /// pure preview detect over it. Only the five exposed fields of `config`
    /// overlay the engine's live config.
    ///
    /// The refusals are four opposite answers rather than one `false`.
    /// `Held` is a backfill holding detection, a real detect running, or the
    /// same component backing off after a failed attempt: all three lift on
    /// their own. `Busy` is a run already in flight, which ends. `NotOwed` is
    /// no activity covering the point, which no amount of asking changes.
    /// `NotReady` is the engine not being open yet, which is early rather
    /// than refused.
    ///
    /// The component, not the point, is the job: two taps a metre apart
    /// resolve to one component and so to one key. The five config fields are
    /// deliberately **not** in the key. The backoff exists to stop a
    /// re-rendering screen asking on every frame, and a slider is what that
    /// screen re-renders over, so keying on the config would free the backoff
    /// exactly when it is needed.
    pub fn start(
        &self,
        lat: f64,
        lng: f64,
        config: crate::FfiSectionConfig,
    ) -> Result<FfiStartResult, VeloqError> {
        self.start_at(lat, lng, config, attempts::now_ms)
    }

    /// Where the run stands and how far along it is.
    ///
    /// A read only: an ended run keeps the slot and reads the same until the
    /// next start reaps it, or until `take` collects a complete one. So no
    /// read of progress can swallow how the run ended before the reader that
    /// settles it gets there.
    pub fn progress(&self) -> FfiRunProgress {
        let mut slot = SECTION_PREVIEW_HANDLE.lock_recover();
        let Some(handle) = slot.as_mut() else {
            return FfiRunProgress::at(FfiRunState::Idle);
        };
        let state = match handle.poll_status() {
            PreviewPoll::Running => FfiRunState::Running,
            PreviewPoll::Complete => FfiRunState::Complete,
            PreviewPoll::Cancelled => FfiRunState::Cancelled,
            PreviewPoll::ReadFailed => {
                log::error!("veloqrs: [SectionPreview] Track pool read failed");
                FfiRunState::Failed
            }
            PreviewPoll::PoolUnusable => {
                log::error!(
                    "veloqrs: [SectionPreview] Preview refused: too much of the pool is unreadable to detect over"
                );
                FfiRunState::Refused
            }
            PreviewPoll::Died => {
                log::error!("veloqrs: [SectionPreview] Preview thread died without a result");
                FfiRunState::Failed
            }
        };
        FfiRunProgress {
            state,
            phase: handle.progress.get_phase(),
            completed: handle.progress.get_completed(),
            total: handle.progress.get_total(),
            percent: handle.progress.get_percent(),
        }
    }

    /// The one payload, once. None while running or after taken.
    pub fn take(&self) -> Option<crate::FfiPreviewResult> {
        let mut slot = SECTION_PREVIEW_HANDLE.lock_recover();
        let payload = slot.as_mut()?.take_payload()?;
        *slot = None;
        Some(payload)
    }

    /// Ask the run to stop. Returns whether there was one.
    ///
    /// Cooperative: aborts within one load chunk; once inside the detect the
    /// run completes and is discarded.
    pub fn cancel(&self) -> bool {
        let slot = SECTION_PREVIEW_HANDLE.lock_recover();
        match slot.as_ref() {
            Some(handle) => {
                handle.request_cancel();
                info!("veloqrs: [SectionPreview] Cancel requested");
                true
            }
            None => false,
        }
    }
}

impl SectionPreview {
    /// The start itself, with the clock handed in.
    ///
    /// Split the way `spawn_once_at` is split from `spawn_once`, and for the
    /// same reason: the backoff is a pure function of the attempt count, so a
    /// test that had to spend the ladder would assert on wall clock.
    pub(crate) fn start_at<C: Fn() -> i64>(
        &self,
        lat: f64,
        lng: f64,
        config: crate::FfiSectionConfig,
        clock: C,
    ) -> Result<FfiStartResult, VeloqError> {
        self.start_at_with(lat, lng, config, clock, || {})
    }

    /// `start_at`, with a hook run once the key is claimed.
    fn start_at_with<C: Fn() -> i64>(
        &self,
        lat: f64,
        lng: f64,
        config: crate::FfiSectionConfig,
        clock: C,
        after_claim: impl FnOnce(),
    ) -> Result<FfiStartResult, VeloqError> {
        // The slot mutex is held across reap, check, spawn and install, so two
        // concurrent starts cannot both pass the emptiness check.
        let mut slot = SECTION_PREVIEW_HANDLE.lock_recover();

        // Reap a terminal run first: a cancelled, dead or complete-but-untaken
        // preview must not occupy the slot forever once its poller has gone
        // away. A fresh start supersedes an untaken payload, which was cut for
        // parameters the caller has already abandoned.
        if let Some(handle) = slot.as_mut() {
            match handle.poll_status() {
                PreviewPoll::Running => {
                    info!("veloqrs: [SectionPreview] Start refused: a preview is already running");
                    return Ok(FfiStartOutcome::Busy.into());
                }
                PreviewPoll::Complete
                | PreviewPoll::Cancelled
                | PreviewPoll::ReadFailed
                | PreviewPoll::PoolUnusable
                | PreviewPoll::Died => {
                    *slot = None;
                }
            }
        }

        // Read after the slot, not before it. A preview in flight holds a
        // suspension of its own, so asking this first answered "a backfill is
        // holding detection" for the commonest case there is, a second start
        // while one runs. The slot knows the specific answer, so it goes first
        // and this is left with the one it is actually about.
        if crate::persistence::detection_suspended() {
            info!("veloqrs: [SectionPreview] Start refused: detection is suspended");
            return Ok(FfiStartOutcome::Held.into());
        }

        // Checked under the preview slot lock so a real detect observed here
        // is current as of this start; a detect that begins mid-spawn merely
        // overlaps a read-only run, it cannot corrupt anything.
        {
            let detect_guard = SECTION_DETECTION_HANDLE.lock_recover();
            if detect_guard.is_some() {
                info!("veloqrs: [SectionPreview] Start refused: a real detect is running");
                return Ok(FfiStartOutcome::Busy.into());
            }
        }

        let overlay = PreviewOverlay {
            proximity_threshold: config.proximity_threshold,
            min_section_length: config.min_section_length,
            max_section_length: config.max_section_length,
            min_activities: config.min_activities,
            divergence_threshold: config.divergence_threshold,
        };

        // The component is resolved before anything is claimed, because it is
        // the key. No component is `NotOwed` and takes no key at all: there is
        // nothing to back off from and nothing to ask again about.
        let Some(component) = with_reader(|conn| {
            crate::persistence::sections::preview::pooled::preview_component(conn, lat, lng)
        })?
        else {
            info!("veloqrs: [SectionPreview] Start refused: no activity covers the point");
            return Ok(FfiStartOutcome::NotOwed.into());
        };

        let key = JobKey::over("preview", &component);
        let install = crate::persistence::engine_install();
        // The claim writes, so it takes the engine `Mutex` rather than a
        // pooled reader like the resolve above.
        let claim = crate::persistence::with_persistent_engine_for(install, |engine| {
            engine.claim_job(&key, clock())
        });
        match claim {
            // The lease lives in the engine, so a start before it opens is
            // early rather than refused for a reason that will never lift.
            None => return Ok(FfiStartOutcome::NotReady.into()),
            Some(Err(e)) => {
                log::warn!(
                    "veloqrs: [SectionPreview] could not claim {}: {}",
                    key.as_str(),
                    e
                );
                return Ok(FfiStartOutcome::NotReady.into());
            }
            // Nothing in this process holds the slot, or the check above would
            // have said so, but a run whose lease outlived its handle can.
            Some(Ok(Claim::InFlight)) => return Ok(FfiStartOutcome::Busy.into()),
            Some(Ok(Claim::BackingOff { until })) => {
                info!(
                    "veloqrs: [SectionPreview] {} is backing off until {}",
                    key.as_str(),
                    until
                );
                return Ok(FfiStartResult::backing_off(until));
            }
            Some(Ok(Claim::Taken)) => {}
        }
        // Until the worker holds it, every return gives the key back, a `?`
        // included: no worker was spawned to free it.
        let claim = ClaimGuard::new(install, key.clone());
        after_claim();

        // The engine `Mutex`: `preview_detect_background` needs engine memory
        // and starts the worker, which a pooled reader cannot.
        match with_engine(|e| e.preview_detect_background(lat, lng, overlay, key))? {
            Some(handle) => {
                *slot = Some(handle);
                claim.hand_over();
                info!("veloqrs: [SectionPreview] Preview started");
                Ok(FfiStartOutcome::Started.into())
            }
            None => {
                // The component resolved a moment ago, so this is the pool
                // moving under the start rather than an ordinary refusal.
                info!("veloqrs: [SectionPreview] Start refused: the component went away");
                Ok(FfiStartOutcome::NotOwed.into())
            }
        }
    }
}

/// How one grouping-preview run ended.
#[derive(Debug, Clone, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiGroupingOutcome {
    /// The grouping the strictness produced.
    Grouped {
        groups: Vec<FfiRouteGroupPreview>,
        /// How many preview groups each of today's routes falls into.
        spreads: Vec<RouteSpread>,
    },
    /// A run the caller superseded, which is the normal end of one: every knob
    /// movement cancels the run in flight.
    Cancelled,
    /// A library with no signatures to group. Not a failure. A run already
    /// going is superseded and waited out, so it never reads as this.
    Refused,
}

/// One proposed route group at a previewed strictness.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRouteGroupPreview {
    /// The grouping's own key for this group. It is NOT a stable route id: the
    /// preview never runs the identity remap that assigns one, so this joins
    /// rows within one payload and must never be persisted or matched against
    /// a route id the app holds.
    pub key: String,
    /// Member activity ids, sorted.
    pub activity_ids: Vec<String>,
}

/// Tells the run in the slot, if any, to discard its result. The grouping
/// cannot be interrupted, so the caller then waits for the slot to free.
fn supersede_in_flight() -> bool {
    let slot = ROUTE_GROUPING_PREVIEW_HANDLE.lock_recover();
    match slot.as_ref() {
        Some(latch) => {
            latch.store(true, std::sync::atomic::Ordering::SeqCst);
            true
        }
        None => false,
    }
}

/// Blocks until the slot is empty. The slot is freed by the run's own thread
/// when its grouping ends, so this is bounded by one run.
fn wait_for_free_slot() {
    while ROUTE_GROUPING_PREVIEW_HANDLE.lock_recover().is_some() {
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// What the grouping knob would do, before it is applied.
///
/// The grouping functions are pure and this runs them off the engine lock over
/// the cached signatures. Nothing is written, and the engine's own groups,
/// match info and route identities are untouched.
#[derive(uniffi::Object)]
pub struct RouteGroupingPreview {
    pub(crate) _private: (),
}

#[uniffi::export]
impl RouteGroupingPreview {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// Group the whole library at this strictness, resolving with what it
    /// found. Only the two knobs the control exposes cross the boundary; the
    /// rest of the match config is the engine's live one.
    ///
    /// The run is superseded rather than waited out: every knob movement
    /// cancels the one in flight and asks for another, so `Cancelled` is the
    /// ordinary end of a run and not a failure. `Refused` is a library with no
    /// signatures to group. A run already going is cancelled and waited out
    /// before this one starts.
    ///
    /// The ceiling is the caller's. The grouping is one tracematch call and
    /// cannot be interrupted, so a caller that gives up cancels, and the run
    /// discards its result when it reaches the latch.
    pub async fn run(
        &self,
        min_match_percentage: f64,
        endpoint_threshold: f64,
    ) -> Result<FfiGroupingOutcome, VeloqError> {
        let handle = loop {
            if supersede_in_flight() {
                info!("veloqrs: [RouteGroupingPreview] Superseding a run still grouping");
                crate::runtime::ASYNC_RUNTIME
                    .spawn_blocking(wait_for_free_slot)
                    .await
                    .map_err(|e| VeloqError::database(format!("Preview wait died: {e}")))?;
            }
            // The slot mutex is held across check, spawn and install, so two
            // concurrent calls cannot both pass the emptiness check.
            let mut slot = ROUTE_GROUPING_PREVIEW_HANDLE.lock_recover();
            if slot.is_some() {
                // Another call took the slot between the wait and here.
                continue;
            }

            let strictness = PreviewStrictness {
                min_match_percentage,
                endpoint_threshold,
            };
            // The engine `Mutex`, not a pooled reader: the signature cache this fills is the
            // engine's, and a miss reads SQLite.
            match with_engine(|e| e.grouping_preview_background(strictness))? {
                Some(handle) => {
                    // The latch is what `cancel` reaches, and it stays behind
                    // when the handle goes to the thread that awaits it.
                    *slot = Some(handle.cancel_handle());
                    info!("veloqrs: [RouteGroupingPreview] Preview started");
                    break handle;
                }
                None => {
                    info!("veloqrs: [RouteGroupingPreview] Refused: no signatures to group");
                    return Ok(FfiGroupingOutcome::Refused);
                }
            }
        };

        let outcome = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let outcome = handle.recv();
                // The slot is the run's, not the waiter's: it is freed when the
                // grouping ends, however the caller behaved.
                *ROUTE_GROUPING_PREVIEW_HANDLE.lock_recover() = None;
                outcome
            })
            .await
            .map_err(|e| {
                VeloqError::database(format!("Preview thread died without a result: {e}"))
            })?;

        Ok(match outcome {
            Some(GroupingOutcome::Complete(result)) => FfiGroupingOutcome::Grouped {
                spreads: result.spreads,
                groups: result
                    .groups
                    .into_iter()
                    .map(|g| FfiRouteGroupPreview {
                        key: g.key,
                        activity_ids: g.activity_ids,
                    })
                    .collect(),
            },
            Some(GroupingOutcome::Cancelled) => FfiGroupingOutcome::Cancelled,
            None => {
                log::error!("veloqrs: [RouteGroupingPreview] Preview thread died without a result");
                return Err(VeloqError::database(
                    "Preview thread died without a result".to_string(),
                ));
            }
        })
    }

    /// Cooperative. The grouping itself is one tracematch call and cannot be
    /// interrupted, so a cancel that arrives inside it discards the result
    /// rather than shortening the run.
    pub fn cancel(&self) -> Result<(), VeloqError> {
        let slot = ROUTE_GROUPING_PREVIEW_HANDLE.lock_recover();
        if let Some(cancel) = slot.as_ref() {
            cancel.store(true, std::sync::atomic::Ordering::SeqCst);
            info!("veloqrs: [RouteGroupingPreview] Cancel requested");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::poison::Recover;
    use crate::test_globals::{seeded_global_engine, serial_global_state};

    fn clear_grouping_slot() {
        *ROUTE_GROUPING_PREVIEW_HANDLE.lock_recover() = None;
    }

    /// Every byte of the route-group tables and the state the grouping owns
    /// outside them, so "wrote nothing" is a comparison and not a hope. Three
    /// things live outside the tables and each is a way a preview could look
    /// clean and be wrong: the group cache is in memory, the dirty flag
    /// decides whether the next read recomputes, and the strictness itself is
    /// a persisted setting, which is what `set_match_strictness` writes and
    /// what a preview must never touch on its way to the same grouping call.
    fn grouping_state() -> String {
        with_engine(|e| {
            let tables: String = [
                "route_groups",
                "activity_matches",
                "route_names",
                "route_numbers",
            ]
            .iter()
            .map(|t| {
                let rows: Vec<String> =
                    e.db.prepare(&format!("SELECT * FROM {t}"))
                        .and_then(|mut stmt| {
                            let cols = stmt.column_count();
                            let rows = stmt.query_map([], move |row| {
                                Ok((0..cols)
                                    .map(|i| {
                                        row.get_ref(i).map(|v| format!("{v:?}")).unwrap_or_default()
                                    })
                                    .collect::<Vec<_>>()
                                    .join("|"))
                            })?;
                            rows.collect::<Result<Vec<String>, _>>()
                        })
                        .unwrap_or_default();
                format!("{t}[{}]", rows.join(";"))
            })
            .collect::<Vec<_>>()
            .join(" ");
            let held: Vec<String> = e
                .get_groups()
                .iter()
                .map(|g| format!("{}:{}", g.group_id, g.activity_ids.join(",")))
                .collect();
            let (min_pct, endpoint) = e.match_strictness();
            format!(
                "{tables} held[{}] strictness[{min_pct},{endpoint}] dirty[{}]",
                held.join(";"),
                e.groups_are_dirty()
            )
        })
        .expect("engine")
    }

    /// Scenario: the knob that regroups the whole library has no preview, and
    /// the only thing that groups today also writes every table it touches.
    /// Expected behaviour: the preview object runs the same grouping and
    /// leaves storage byte-identical.
    #[test]
    fn a_grouping_preview_writes_nothing() {
        let _guard = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_grouping_slot();
        let preview = RouteGroupingPreview::new();

        // Group for real first, so the comparison is against a populated
        // state rather than an empty one a preview could not disturb.
        with_engine(|e| {
            e.get_groups();
        })
        .expect("engine");
        let before = grouping_state();
        assert!(
            before.contains("held["),
            "the fixture has a grouping to disturb"
        );

        let groups = match crate::runtime::block_on(preview.run(40.0, 500.0)).expect("the run") {
            FfiGroupingOutcome::Grouped { groups, .. } => groups,
            other => panic!("the preview did not group: {other:?}"),
        };
        assert!(
            !groups.is_empty(),
            "six activities on one track group into something"
        );
        assert!(
            groups
                .windows(2)
                .all(|w| w[0].activity_ids.len() >= w[1].activity_ids.len()),
            "ordered by member count descending, the order the route list paints in"
        );
        assert!(
            groups
                .iter()
                .all(|g| g.activity_ids.windows(2).all(|w| w[0] <= w[1])),
            "members sorted, so one strictness gives one payload"
        );

        assert_eq!(grouping_state(), before, "the preview wrote something");
        clear_grouping_slot();
    }

    /// Scenario: the knob moves while the previous run is still inside its
    /// uninterruptible grouping. Expected behaviour: the new run waits for the
    /// slot and groups, rather than reading as an empty library.
    #[test]
    fn a_run_asked_while_another_is_grouping_waits_for_it_and_groups() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let _guard = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_grouping_slot();
        let preview = RouteGroupingPreview::new();

        let latch = Arc::new(AtomicBool::new(false));
        *ROUTE_GROUPING_PREVIEW_HANDLE.lock_recover() = Some(latch.clone());
        let finishing = std::thread::spawn(move || {
            let give_up = std::time::Instant::now() + std::time::Duration::from_secs(3);
            while !latch.load(Ordering::SeqCst) && std::time::Instant::now() < give_up {
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            std::thread::sleep(std::time::Duration::from_millis(60));
            *ROUTE_GROUPING_PREVIEW_HANDLE.lock_recover() = None;
        });

        let outcome = crate::runtime::block_on(preview.run(65.0, 500.0)).expect("the run");
        finishing.join().expect("the superseded run ended");
        assert!(
            matches!(outcome, FfiGroupingOutcome::Grouped { .. }),
            "the run after a superseded one must group: {outcome:?}"
        );
        clear_grouping_slot();
    }
}

#[cfg(test)]
#[path = "tests/preview_pooled.rs"]
mod preview_pooled_tests;
