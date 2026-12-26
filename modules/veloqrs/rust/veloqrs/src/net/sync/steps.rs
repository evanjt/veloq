use super::*;

/// How many days of wellness one request covers, and the window the sync
/// refreshes. Matches the widest range the fitness screens offer, so a range
/// change never needs a fresh request. The days held follow the library's
/// rides: older days are asked in chunks of this length back to the oldest
/// stored ride.
pub(super) const WELLNESS_DAYS: i64 = 365;

/// How many days of activities one sync pulls. Matches the default range the
/// settings slider starts at, so the number the app says it holds is the
/// number it downloaded. Every accepted `sync_activities_window` ask widens
/// the window the engine records beyond this.
pub(crate) const ACTIVITY_DAYS: i64 = 90;

/// The steps `perform_sync` runs, for the progress counters TypeScript polls.
/// The activity pull is two of them: the newest owed window ahead of the rest
/// of the library, and the rest of the library behind the calendar. The
/// calendar is two as well: the routine window, and its history behind the
/// activities.
pub(super) const SYNC_STEPS: u32 = 11;

/// [`perform_sync_from`] over the intervals.icu session a transport and an
/// athlete make, the form the mock-server tests drive.
#[cfg(test)]
pub(crate) async fn perform_sync(
    svc: &SyncService,
    install: u64,
    transport: Transport,
    athlete_id: String,
    force: bool,
) {
    let session = live_source(transport, athlete_id);
    perform_sync_from(svc, install, &session, force).await;
}

/// The sync job: fetch the profile slice and write it into SQLite. Every step
/// is independent, so one failing endpoint does not cost the others their data.
/// A 401 is terminal, because no later step can succeed with a dead credential.
///
/// Free function over `&SyncService` so tests can drive it against a local
/// service instance, and generic over the source so they can drive it with a
/// fake that records what it was asked and when.
pub(crate) async fn perform_sync_from<S: Source>(
    svc: &SyncService,
    install: u64,
    source: &S,
    force: bool,
) {
    let athlete_id = source.account();
    if svc.is_cancelled() || svc.is_parked() || !svc.still_signed_in(athlete_id) {
        svc.finish_run(source, SyncState::Idle, None, false);
        start_garmin_after_run(svc, athlete_id, install, force);
        return;
    }
    svc.begin_steps(SYNC_STEPS);
    svc.note_bodies_at_start();
    if let Some(Err(e)) = crate::persistence::with_persistent_engine_for(install, |engine| {
        crate::persistence::activity_held_back::begin_download(&engine.db)
    }) {
        log::warn!("veloqrs: [Sync] could not reset the held-back count: {e}");
    }

    let mut last_error: Option<SyncFailure> = None;
    let cancelled = || svc.is_cancelled();

    macro_rules! step {
        ($step:expr, $body:expr) => {{
            if svc.is_cancelled() || svc.is_parked() || !svc.still_signed_in(athlete_id) {
                svc.finish_run(source, SyncState::Idle, last_error, false);
                start_garmin_after_run(svc, athlete_id, install, force);
                return;
            }
            svc.begin_step($step);
            match $body {
                Ok(()) => {
                    svc.complete_step();
                    true
                }
                // The loop parks itself rather than calling
                // `park_auth_expired`: it holds its own service, which under
                // test is not the process-wide one, and it owes a terminal
                // finish either way. `park_auth_expired_now` is that finish
                // plus the latch, so a confirmed rejection refuses the next
                // `sync_now` rather than letting it spend a round trip on a
                // credential already known to be dead.
                Err(NetError::Unauthorized) => {
                    svc.end_unauthorized(source).await;
                    start_garmin_after_run(svc, athlete_id, install, force);
                    return;
                }
                // A refusal speaks for every step after it, so the run ends
                // here, sends nothing more and resumes when it lifts.
                Err(e) if e.is_refusal() => {
                    svc.finish_refused(source, $step, &e, last_error);
                    start_garmin_after_run(svc, athlete_id, install, force);
                    return;
                }
                // A failed step is not a completed one, so the counter stays
                // an honest count of what actually landed in SQLite.
                Err(e) => {
                    let failure = SyncFailure::from(&e);
                    log::warn!("[Sync] {:?} step failed: {}", $step, failure.message);
                    last_error = Some(SyncFailure::new(
                        failure.reason,
                        format!("{:?}: {}", $step, failure.message),
                    ));
                    false
                }
            }
        }};
    }

    // The profile slice first. Each part is one small request, and together
    // they fill the feed's summary card: the athlete's name, the FTP and the
    // fitness figure. Behind the activity windows they took minutes to arrive
    // on a first launch, and the card sat on its placeholders beside a feed
    // already full of cards. A step that fails costs the others nothing.
    //
    // Every foreground runs this, so the parts that rarely change are gated:
    // the athlete body, which carries the sport settings, only once the stored
    // one is older than the gate or when the caller forces it. A step skipped
    // as current still counts, so a finished run reads every step done.
    if profile_is_owed(athlete_id, force) {
        step!(FfiSyncStep::Athlete, sync_athlete(install, source).await);
    } else {
        svc.complete_step();
    }
    // Wellness asks a whole year only when the stored year is short at its
    // oldest end, a first launch above all, and then nothing the census says
    // can widen it, so it keeps its place ahead of the census for the fitness
    // figure. Otherwise it waits for the census, which names the older days
    // whose fitness and form an activity download is about to move.
    let today = chrono::Local::now().date_naive();
    let floor = oldest_stored_ride_day();
    let stored_wellness = stored_wellness_dates(today, floor);
    let answered = answered_wellness(athlete_id);
    let (whole_year, whole_year_newest, whole_year_answering) =
        wellness_request(&stored_wellness, answered, None, floor, today, force);
    let wellness_ahead =
        whole_year_newest >= today && whole_year <= today - chrono::Duration::days(WELLNESS_DAYS);
    if wellness_ahead {
        let answering = whole_year_answering;
        step!(
            FfiSyncStep::Wellness,
            sync_wellness(install, source, whole_year, Some(answering)).await
        );
    }
    // Then the census, because it is the input to every window: they ask it
    // what is still owed. A census step that fails leaves them on their fixed
    // range, which is what ran before the census existed, so the activities
    // still land.
    let census_succeeded = step!(
        FfiSyncStep::Census,
        sync_activity_history_summary(install, source)
            .await
            .map(|_| ())
    );
    // Then the newest owed window on its own, ahead of the rest of the
    // library. The first-launch standby lifts on the first stored activity
    // (`src/features/home/lib/feedEmptyState.ts`), so the profile slice above
    // is the whole of what this window waits on.
    let plan = owed_activity_windows(athlete_id, census_succeeded).await;
    let windows = &plan.windows;
    if !wellness_ahead {
        step!(
            FfiSyncStep::Wellness,
            sync_wellness_to_floor(
                install,
                source,
                athlete_id,
                plan.owed_from.as_deref(),
                floor,
                force,
                &cancelled,
            )
            .await
        );
    }
    // The newest few by count before any window, because the newest window is
    // the whole library on a first launch and the athlete waits on it.
    step!(
        FfiSyncStep::FirstActivities,
        sync_newest_activities(install, source, windows, &cancelled).await
    );
    let (head, rest) = windows.split_at(windows.len().min(1));
    let has_first_use_window = first_use_window(windows).is_some();
    let head_landed = step!(
        FfiSyncStep::Activities,
        async {
            sync_activity_windows(install, source, head, SYNC_REQUEST, &cancelled).await?;
            // A window without a count-limited request ahead of it lands the
            // newest rows here, so those activities owe bodies only now.
            if !has_first_use_window {
                ready_newest_activities(install, source, &cancelled).await?;
            }
            Ok(())
        }
        .await
    );
    let (oldest, newest) = calendar_window();
    step!(
        FfiSyncStep::Calendar,
        fetch_and_store_calendar(install, source, &oldest, &newest, PROFILE_SLICE).await
    );
    // The rest of the library behind the head window and the calendar, so a
    // ninety-day backfill does not hold the fitness and health screens on
    // nothing.
    let rest_landed = step!(
        FfiSyncStep::RemainingActivities,
        sync_activity_windows(install, source, rest, LIBRARY_HISTORY, &cancelled).await
    );
    // The calendar beyond the routine window, behind the activities: once a
    // day, or when the athlete asks, and never in the run a launch starts.
    step!(
        FfiSyncStep::CalendarHistory,
        sync_calendar_history(
            install,
            source,
            force,
            svc.run_cause() == SyncCause::Launch,
            &cancelled
        )
        .await
    );
    // A cancel stops the windows without an error, so it is read here too: a
    // refetch that stopped part way has not brought every body up to the set.
    if head_landed
        && rest_landed
        && !cancelled()
        && let Some(fields) = plan.fields.clone()
    {
        record_activity_fields(install, fields).await;
    }
    step!(
        FfiSyncStep::Curves,
        sync_curves(install, source, &cancelled).await
    );
    step!(
        FfiSyncStep::IntervalBodies,
        sync_interval_bodies(install, source, &cancelled, &|done, total| {
            svc.set_step_items(done, total)
        })
        .await
    );
    step!(
        FfiSyncStep::RecordActivities,
        fetch_owed_record_activities(install, source, &cancelled, &|done, total| {
            svc.set_step_items(done, total)
        })
        .await
    );

    // The last step returns Ok when it is cut short: a cancel ends its walk
    // and a sign-out ends it before the next request. The step guards only
    // read these before they start, so a run is judged here, once it has
    // finished, for the athlete it began for.
    let interrupted = cancelled() || !svc.still_signed_in(athlete_id);
    let success = last_error.is_none() && !interrupted;
    crate::persistence::sections::conditioning::condition_pending_for_install(install);
    svc.finish_run(source, SyncState::Idle, last_error, success);
    if success {
        crate::net::stream_backfill::autostart_stream_backfill();
        // A launch made offline asked for nothing, and this run proves the
        // connection, so the tracks still owed their elevation are asked now.
        crate::net::elevation_backfill::start_source_pass();
    }
    start_garmin_after_run(svc, athlete_id, install, force);
    if success {
        crate::net::garmin_auto_swap::start(install);
        // The calendar window was stored by this run, so the exchange reads it.
        super::plan_exchange::after_sync(install);
    }
}

/// Start Garmin's pull once an intervals.icu run has ended, by whatever road.
///
/// Garmin is its own service: a run intervals.icu refused or rejected is no
/// reason to leave Garmin's activities unpulled. A run the athlete stopped is
/// different, and so is one whose athlete has been signed out or changed, since
/// the athlete it was for is being cleared. A forced run, a refresh, wakes a
/// pass that is waiting out a pause.
fn start_garmin_after_run(svc: &SyncService, athlete_id: &str, install: u64, force: bool) {
    if svc.is_stopped() || !svc.still_signed_in(athlete_id) {
        return;
    }
    #[cfg(test)]
    GARMIN_STARTS.with(|starts| starts.borrow_mut().push(force));
    // A refusal needs no answer here: no key is held, or a writer holds the
    // library and the next trigger asks again.
    let _ = if force {
        crate::net::garmin::pull::pull_now(install)
    } else {
        crate::net::garmin::pull::start(install)
    };
}

/// The Garmin starts a run made on this thread, each with its `force`.
#[cfg(test)]
thread_local! {
    static GARMIN_STARTS: std::cell::RefCell<Vec<bool>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Take the Garmin starts made on this thread since the last call.
#[cfg(test)]
pub(crate) fn take_garmin_starts() -> Vec<bool> {
    GARMIN_STARTS.with(|starts| std::mem::take(&mut *starts.borrow_mut()))
}

/// [`perform_window_sync_from`] over the intervals.icu session a transport and
/// an athlete make.
#[cfg(test)]
pub(crate) async fn perform_window_sync(
    svc: &SyncService,
    install: u64,
    transport: Transport,
    athlete_id: String,
    oldest: &str,
    newest: &str,
) {
    let session = live_source(transport, athlete_id);
    perform_window_sync_from(svc, install, &session, oldest, newest).await;
}

/// The window job: fetch and store one date window of activities.
///
/// Free function over `&SyncService` for the same reason `perform_sync_from`
/// is one, so a test can drive the whole job against a local service instead
/// of the process-wide one.
pub(crate) async fn perform_window_sync_from<S: Source>(
    svc: &SyncService,
    install: u64,
    source: &S,
    oldest: &str,
    newest: &str,
) {
    let athlete_id = source.account();
    if svc.is_cancelled() || !svc.still_signed_in(athlete_id) {
        svc.finish_run(source, SyncState::Idle, None, false);
        return;
    }
    svc.begin_steps(1);
    svc.note_bodies_at_start();
    svc.begin_step(FfiSyncStep::Activities);
    let cancelled = || svc.is_cancelled();
    let owner = athlete_id.to_string();
    let from = oldest.to_string();
    let through = newest.to_string();
    let owed = crate::persistence::with_persistent_engine_blocking(move |engine| {
        engine.owed_dates_in_window(&owner, &from, &through)
    })
    .await
    .flatten();
    let windows = owed.map_or_else(
        || vec![(oldest.into(), newest.into())],
        |days| owed_windows(&days),
    );
    let windows: Vec<_> = windows
        .into_iter()
        .map(|range| ActivityWindow {
            range,
            eligible_ids: None,
        })
        .collect();
    match sync_activity_windows(install, source, &windows, ASKED_WINDOW, &cancelled).await {
        Ok(()) if !svc.is_cancelled() => {
            svc.complete_step();
            svc.finish_run(source, SyncState::Idle, None, true);
        }
        Ok(()) => svc.finish_run(source, SyncState::Idle, None, false),
        Err(NetError::Unauthorized) => {
            // Latched, for the same reason the step loop latches: one confirmed
            // rejection is the answer for every caller until the credential
            // changes.
            svc.end_unauthorized(source).await;
        }
        Err(e) if e.is_refusal() => svc.finish_refused(source, FfiSyncStep::Activities, &e, None),
        Err(e) => svc.finish_run(source, SyncState::Idle, Some(SyncFailure::from(&e)), false),
    }
}
