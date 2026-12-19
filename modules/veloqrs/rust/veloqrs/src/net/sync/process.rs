use super::*;

/// The count a download keeps, from the read pool like the last success.
pub(super) fn read_held_back_in_last_download() -> u32 {
    crate::error::with_reader(|conn| {
        crate::persistence::activity_held_back::new_in_last_download(conn).ok()
    })
    .ok()
    .flatten()
    .unwrap_or(0)
}

/// The row a clean finish writes, from the read pool so it never waits on a
/// step holding the write lock.
pub(super) fn read_last_success_at() -> Option<String> {
    crate::error::with_reader(|conn| {
        crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT,
        )
        .ok()
        .flatten()
    })
    .ok()
    .flatten()
}

/// Record now as the last clean finish, against the install the run began on.
/// A closed engine or an install a wipe has moved past writes nothing.
pub(super) fn stamp_last_success(install: u64) {
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let written = crate::persistence::with_persistent_engine_for(install, |engine| {
        engine.set_setting(
            crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT,
            &now,
        )?;
        crate::persistence::library_sources::stamp_success(
            &engine.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
            chrono::Utc::now().timestamp(),
        )
    });
    if let Some(Err(e)) = written {
        log::warn!("veloqrs: [Sync] could not record the last clean sync: {e}");
    }
}

/// Record on the intervals.icu source what the run failed with, against the
/// install it began on.
pub(super) fn stamp_source_error(install: u64, reason: FfiSyncErrorReason) {
    use crate::persistence::library_sources::{FfiSourceKind, stamp_error};
    let written = crate::persistence::with_persistent_engine_for(install, |engine| {
        stamp_error(&engine.db, FfiSourceKind::Intervals, reason)
    });
    if let Some(Err(e)) = written {
        log::warn!("veloqrs: [Sync] could not record the source's error: {e}");
    }
}

/// The library's coverage of the signed-in athlete's account, from a
/// connection that holds no engine lock. The one read the phone's screens and
/// a linked browser both make. With no credential the figures count the
/// Garmin rows stored.
pub(crate) fn library_coverage_of(conn: &rusqlite::Connection) -> LibraryCoverage {
    let athlete_id = SYNC_SERVICE.athlete_id().unwrap_or_default();
    crate::persistence::activities::pooled::library_coverage(conn, &athlete_id)
}

/// The sync's in-memory status, as the phone's own status read answers it.
pub(crate) fn sync_status() -> FfiSyncStatus {
    SYNC_SERVICE.snapshot()
}

/// The process-wide sync service.
pub static SYNC_SERVICE: LazyLock<SyncService> = LazyLock::new(|| {
    SyncService::starting_with(
        |force, cause| start_full_sync_for(force, cause).outcome,
        start_window_sync_for,
    )
});

/// The connection came back. Pushed from the FFI on the online edge.
///
/// The one place work the connection cost is asked again: the syncs and
/// windows the service keeps, the GPS track pass and a series pass the
/// connection cut short.
pub(crate) fn reconnected() {
    SYNC_SERVICE.reconnected();
    crate::net::gps_pass::reconnected();
    crate::net::stream_backfill::reconnected();
}

/// The short wait after a first transient failure has passed.
#[cfg(not(test))]
pub(crate) fn retry_transient_failure() {
    SYNC_SERVICE.retry_transient_failure();
}

/// The app came back from the background. Pushed from the FFI with the
/// network reading the provider takes on the return.
pub(crate) fn foregrounded() {
    SYNC_SERVICE.foregrounded();
}

/// Ask the credential again, on an endpoint a live one always answers.
///
/// [`Source::confirm_rejected`] on the session, which goes straight to the
/// transport rather than through a step, so its own 401 cannot re-enter
/// [`park_auth_expired`] and recurse.
#[cfg(test)]
pub(super) async fn credential_is_rejected(transport: &Transport, athlete_id: &str) -> bool {
    live_source(transport.clone(), athlete_id)
        .confirm_rejected()
        .await
}

/// Park the service on a rejected credential, once the rejection is confirmed.
///
/// Every 401 the app sees ends here, whatever raised it: a sync step, an
/// on-demand fetch, a write, or the elevation backfill. A **confirmed**
/// rejection signs the athlete out and keeps the database, and this state is
/// what `useSyncAuthExpiry` reads to do it, so a caller that reports its own
/// failure instead leaves the dead session standing.
///
/// An unconfirmed 401 leaves the state alone and the caller reports its own
/// error, so a single refusal never signs anybody out.
pub async fn park_auth_expired(source: &impl Source) {
    SYNC_SERVICE.park_if_rejected(source).await;
}

/// Releases the running slot when a sync task unwinds.
///
/// Tokio catches the panic, so without this the skipped `finish()` leaves
/// state=Syncing and `claim_slot()` refuses every later sync for the session.
pub(crate) struct FinishGuard;

impl Drop for FinishGuard {
    fn drop(&mut self) {
        if std::thread::panicking() {
            SYNC_SERVICE.finish(
                SyncState::Idle,
                Some(SyncFailure::new(
                    FfiSyncErrorReason::Internal,
                    "sync task panicked",
                )),
                false,
            );
        }
    }
}

/// How many on-demand bodies have landed in SQLite this session.
///
/// The observer is what wakes a waiting reader. This is the reconciliation
/// behind it: a body stored between engine init and the observer registering
/// announces to nobody, and the count is the only record that it landed.
pub(super) static BODIES_STORED: AtomicU64 = AtomicU64::new(0);

/// The count a cold start reads to catch a body stored before it was listening.
pub fn bodies_stored() -> u64 {
    BODIES_STORED.load(Ordering::Relaxed)
}

/// How many fetched bodies had nowhere to land this session.
///
/// The engine answers `None` when it is not there: destroyed, or not yet
/// initialised. That is not a write that failed, it is bytes that came off the
/// network and were dropped, and counting it with the failures would hide it.
pub(super) static BODIES_DISCARDED: AtomicU64 = AtomicU64::new(0);

/// The count of fetched bodies dropped for want of an engine to write them to.
/// The running total rides on the warning `discarded` writes, so nothing in
/// the crate reads it back except the tests that prove it moves.
#[cfg(test)]
pub(crate) fn bodies_discarded() -> u64 {
    BODIES_DISCARDED.load(Ordering::Relaxed)
}

/// The id a URL upstream needs for a stored activity: the id of its connected
/// intervals.icu holder. A ride no such holder names has none, and is never
/// turned into a URL.
pub(crate) async fn upstream_id(install: u64, activity_id: &str) -> Option<String> {
    let key = activity_id.to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        crate::persistence::ride_sources::named_upstream(&engine.db, &key)
    })
    .await
    .flatten()
}

/// `store_body_or_fail` with the outcome dropped, for tests that only read the
/// count or the announcement it leaves behind.
#[cfg(test)]
pub(super) async fn store_body<F>(install: u64, kind: &'static str, activity_id: String, write: F)
where
    F: FnOnce(&mut PersistentEngine) -> SqlResult<()> + Send + 'static,
{
    let _ = store_body_or_fail(install, kind, activity_id, write).await;
}

/// Write one on-demand body, then announce it once it is actually in SQLite.
///
/// Only a successful write announces. A failed store leaves nothing for a
/// reader to find, so waking it would cost an FFI read for a body that is
/// still absent. `activity_id` is empty for a body keyed by something else,
/// such as a curve keyed by sport and window.
///
/// The observer is called after the engine lock is released, since the binding
/// blocks this thread until JavaScript returns.
///
/// The outcome is the caller's: a refused write is `NetError::Storage`, and an
/// absent engine is `EngineClosed`.
///
/// A step whose write found no engine used to count as a success: the run
/// reported `Idle` with no error and the health row stamped `lastSuccessAt`,
/// so a clear-and-sync or a restore mid-run left the athlete told the library
/// was fresh as of now while every remaining write had been dropped.
pub(super) async fn store_body_or_fail<F>(
    install: u64,
    kind: &'static str,
    activity_id: String,
    write: F,
) -> Result<(), NetError>
where
    F: FnOnce(&mut PersistentEngine) -> SqlResult<()> + Send + 'static,
{
    store_bodies_or_fail(install, vec![(kind, activity_id)], write).await
}

/// [`store_body_or_fail`] for one write that lands several bodies, each
/// announced as `(kind, activity_id)` once the write is in SQLite.
pub(super) async fn store_bodies_or_fail<F>(
    install: u64,
    bodies: Vec<(&'static str, String)>,
    write: F,
) -> Result<(), NetError>
where
    F: FnOnce(&mut PersistentEngine) -> SqlResult<()> + Send + 'static,
{
    let kinds = bodies
        .iter()
        .map(|(kind, _)| *kind)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>()
        .join("+");
    let failed_kinds = kinds.clone();
    let stored = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        write(engine).inspect_err(|e| {
            log::warn!("[Sync] {} store failed: {}", failed_kinds, e);
        })
    })
    .await;
    match stored {
        Some(Ok(())) => {
            BODIES_STORED.fetch_add(bodies.len() as u64, Ordering::Relaxed);
            for (kind, activity_id) in bodies {
                observer::notify(Announcement::BodyStored {
                    kind: kind.to_string(),
                    activity_id,
                });
            }
            Ok(())
        }
        // The write reached the engine and the engine refused it. Counting
        // that as a step that landed is what stamped `lastSuccessAt` on a run
        // whose page is not in the library.
        Some(Err(e)) => Err(NetError::storage(format!("{kinds} store failed"), &e)),
        // No engine answered, so nothing was even attempted.
        None => {
            for (kind, activity_id) in &bodies {
                discarded(kind, activity_id);
            }
            Err(NetError::EngineClosed)
        }
    }
}

/// Store one activity's `time` stream, then tell whoever is waiting for it.
///
/// The announcement is made after the engine lock is released, and only when
/// the write landed in SQLite: a cold start has nowhere to put the stream, and a screen
/// told it had arrived would read a gap that is still there.
///
/// Answers whether it landed: a write the engine refused or had nowhere to make
/// is an error, so the pass that asked ends as failed and its key backs off
/// rather than releasing as done.
pub(crate) async fn store_time_stream(
    install: u64,
    activity_id: String,
    times: Vec<u32>,
) -> Result<(), NetError> {
    let id = activity_id.clone();
    let stored = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.set_time_streams_flat(&[id], &times, &[0])
    })
    .await;
    if let Some(persisted) = stored {
        if persisted.is_empty() {
            log::warn!("time_stream store failed for {activity_id}: not persisted");
            Err(NetError::Storage(format!(
                "time_stream for {activity_id} not persisted"
            )))
        } else {
            observer::notify(Announcement::TimeStreamsStored(persisted));
            Ok(())
        }
    } else {
        discarded("time_stream", &activity_id);
        Err(NetError::EngineClosed)
    }
}

/// How many leftover time streams are asked for at once, by the sync tail and by the
/// on-demand pass alike.
///
/// Only activities whose fetch was not widened reach here: a widened fetch
/// carries `time` with the track and stores it there. The governor paces
/// the requests either way, so this bounds the memory a chunk holds rather
/// than the rate.
pub(crate) const TIME_STREAM_CONCURRENCY: usize = 25;

/// The walk over the activities missing a `time` stream, with the fetch, the
/// store and the sign-in read handed in so every stop condition can be
/// exercised without a transport.
///
/// The sign-in read is at the boundary and not only before the walk. The
/// transport was built before the job was spawned, so it carries a token the
/// athlete can sign out of part way through: a list of a hundred would
/// otherwise keep fetching on a revoked credential until it was exhausted,
/// spending the governor's budget and writing streams into a library that is
/// about to be cleared. Signing out is not a failure, so the pass ends `Ok`
/// and the job key releases rather than backing off against whoever signs in
/// next.
///
/// A refusal ends the walk after the chunk it arrived in and is returned. A
/// per-activity 404 is skipped. Any other failure, a failed store included, does not stop the walk, and
/// the first one is returned once the walk is over, so the caller backs the key
/// off instead of releasing it as done.
pub(super) async fn drain_time_streams_with<S, F, Fut, St, StFut>(
    missing: Vec<String>,
    mut still_signed_in: S,
    mut fetch: F,
    mut store: St,
) -> Result<(), NetError>
where
    S: FnMut() -> bool,
    F: FnMut(String) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u32>, NetError>>,
    St: FnMut(String, Vec<u32>) -> StFut,
    StFut: std::future::Future<Output = Result<(), NetError>>,
{
    let mut first_failure = None;
    for chunk in missing.chunks(TIME_STREAM_CONCURRENCY) {
        if !still_signed_in() {
            log::info!("[Sync] abandoning a time-stream pass, the athlete has signed out");
            return Ok(());
        }
        // The chunk is fetched together, so a long list costs one round trip
        // per chunk rather than one per activity. A wait on the whole pass
        // is bounded by the chunk count, not the list length.
        let fetched = futures::future::join_all(chunk.iter().map(|activity_id| {
            let request = fetch(activity_id.clone());
            async move { (activity_id.clone(), request.await) }
        }))
        .await;
        let mut unauthorized = false;
        let mut refusal = None;
        for (activity_id, result) in fetched {
            match result {
                // An empty answer is stored too, as a zero-length row. This lane
                // asked for exactly one thing and upstream said there is none, so
                // the row records that the question was put. Dropping it left the
                // activity named by `get_activities_missing_time_streams` on every
                // pass for the life of the install, and left the section screens
                // waiting out `TIME_STREAM_TIMEOUT_MS` for an announcement that
                // never came.
                Ok(times) => {
                    if let Err(e) = store(activity_id.clone(), times).await {
                        log::warn!("[Sync] time stream {activity_id} not stored: {e}");
                        first_failure.get_or_insert(e);
                    }
                }
                // One refusal speaks for the chunk: what already came back is
                // kept and nothing further is asked for.
                Err(NetError::Unauthorized) => unauthorized = true,
                Err(e) if e.is_refusal() => {
                    log::info!("[Sync] time stream {} held back: {}", activity_id, e);
                    refusal.get_or_insert(e);
                }
                // Upstream has no stream for this activity, so there is nothing
                // to be owed and nothing failed.
                Err(NetError::Http { status: 404, .. }) => {
                    log::warn!("[Sync] time stream {} not found upstream", activity_id);
                }
                // One activity without streams must not stop the batch; the
                // section list would stay stuck on "loading". The first such
                // failure is returned once the walk is over, so the key backs
                // off rather than releasing as done.
                Err(e) => {
                    log::warn!("[Sync] time stream {} failed: {}", activity_id, e);
                    first_failure.get_or_insert(e);
                }
            }
        }
        if unauthorized {
            return Err(NetError::Unauthorized);
        }
        if let Some(e) = refusal {
            return Err(e);
        }
    }
    match first_failure {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Record a fetched body that had no engine to be written to.
///
/// The engine answers `None` when it is gone or not yet up, and the caller
/// cannot tell that from a write nobody asked for. Both the count and the line
/// exist so the loss is visible: the request was made, the bytes came back and
/// they were dropped.
pub(crate) fn discarded(kind: &str, activity_id: &str) {
    let total = BODIES_DISCARDED.fetch_add(1, Ordering::Relaxed) + 1;
    log::warn!(
        "[Sync] {kind} discarded, no engine to store it in: {activity_id} ({total} this session)"
    );
}

/// Fetch and store a power curve for a sport and window, the work behind
/// [`SyncManager::sync_power_curve`].
pub(super) async fn power_curve_job(
    install: u64,
    source: &impl Source,
    sport: String,
    days: i64,
) -> Result<(), NetError> {
    let body = source
        .power_curves(&sport, &curve_window(days), Lane::Interactive.into())
        .await?;
    store_body_or_fail(install, "power_curve", String::new(), move |engine| {
        engine.set_curve_body(CurveKind::Power, &sport, days, false, &body)
    })
    .await
}

/// Fetch and store a pace curve, the work behind [`SyncManager::sync_pace_curve`].
pub(super) async fn pace_curve_job(
    install: u64,
    source: &impl Source,
    sport: String,
    days: i64,
    gap: bool,
) -> Result<(), NetError> {
    let body = source
        .pace_curves(&sport, &curve_window(days), gap, Lane::Interactive.into())
        .await?;
    store_body_or_fail(install, "pace_curve", String::new(), move |engine| {
        engine.set_curve_body(CurveKind::Pace, &sport, days, gap, &body)
    })
    .await
}

/// Fetch and store an activity's intervals, the work behind
/// [`SyncManager::sync_activity_intervals`]. An activity with no id upstream
/// asks nothing.
pub(super) async fn activity_intervals_job(
    install: u64,
    source: &impl Source,
    activity_id: String,
) -> Result<(), NetError> {
    let Some(upstream) = upstream_id(install, &activity_id).await else {
        return Ok(());
    };
    let body = source
        .intervals_body(&upstream, Lane::Interactive.into())
        .await?;
    store_body_or_fail(install, "intervals", activity_id.clone(), move |engine| {
        engine.set_interval_body(&activity_id, &body)
    })
    .await
}

/// Fetch and store an activity's streams for a series selection, the work
/// behind [`SyncManager::sync_activity_streams`].
pub(super) async fn activity_streams_job(
    install: u64,
    source: &impl Source,
    activity_id: String,
    types: String,
) -> Result<(), NetError> {
    let Some(upstream) = upstream_id(install, &activity_id).await else {
        return Ok(());
    };
    let body = source
        .streams_body(&upstream, &types, Lane::Interactive.into())
        .await?;
    store_body_or_fail(install, "streams", activity_id.clone(), move |engine| {
        engine.set_stream_body(&activity_id, &types, &body)
    })
    .await
}

/// Fetch and store an activity's full detail body, the work behind
/// [`SyncManager::sync_activity_detail`].
///
/// A caller may name the activity by the server's id, as a push or a deep
/// link does. When a stored row claims that id, the body is stored under that
/// row's key, so an uploaded recording keeps one row rather than gaining a
/// second under the server's id.
pub(super) async fn activity_detail_job(
    install: u64,
    source: &impl Source,
    activity_id: String,
) -> Result<(), NetError> {
    // A row that claims the id holds the ride, and the id it is asked for is
    // that row's connected holder's. An id no row holds or is stored under is
    // the server's own and names itself; a stored ride no holder names, one
    // whose holder has left, or a key minted here is not asked for.
    let named = activity_id.clone();
    let resolved =
        crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
            let claimed = engine.activity_id_for_intervals_id(&named);
            let key = claimed.as_deref().unwrap_or(&named);
            let upstream = crate::persistence::ride_sources::named_upstream(&engine.db, key)
                .or_else(|| {
                    let unknown = engine
                        .held_upstream_ids(std::slice::from_ref(&named))
                        .is_ok_and(|held| held.is_empty())
                        && crate::persistence::ride_sources::holders_of(&engine.db, key)
                            .is_ok_and(|holders| holders.is_empty());
                    (unknown
                        && crate::persistence::origin::origin_of(&named)
                            == crate::persistence::origin::ActivityOrigin::External)
                        .then(|| named.clone())
                });
            (claimed, upstream)
        })
        .await;
    let Some((claimed, Some(upstream))) = resolved else {
        return Ok(());
    };
    let activity_id = claimed.unwrap_or(activity_id);
    let body = source
        .activity_body(&upstream, Lane::Interactive.into())
        .await?;
    let Some(date) = detail_body_date(&body) else {
        return Ok(());
    };
    store_body_or_fail(
        install,
        "activity_detail",
        activity_id.clone(),
        move |engine| {
            engine.store_activity_detail_body(&activity_id, date, &body)?;
            crate::persistence::ride_sources::link_intervals(
                &engine.db,
                &activity_id,
                &upstream,
                crate::clock::Clock::now().now_seconds,
            )?;
            Ok(())
        },
    )
    .await
}

/// Fetch and store the time streams the listed activities are missing, the
/// work behind [`SyncManager::sync_time_streams`]. Only an activity with an id
/// upstream is asked for.
pub(super) async fn time_streams_job(
    install: u64,
    source: &impl Source,
    activity_ids: Vec<String>,
) -> Result<(), NetError> {
    let missing = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.get_activities_missing_time_streams(&activity_ids)
    })
    .await
    .unwrap_or_default();
    let mut askable = Vec::with_capacity(missing.len());
    for id in missing {
        if upstream_id(install, &id).await.is_some() {
            askable.push(id);
        }
    }
    let athlete_id = source.account().to_string();

    drain_time_streams_with(
        askable,
        || SYNC_SERVICE.still_signed_in(&athlete_id),
        |activity_id| async move {
            let Some(upstream) = upstream_id(install, &activity_id).await else {
                return Err(NetError::Storage(format!(
                    "{activity_id} has no id upstream"
                )));
            };
            source.time_stream(&upstream, Lane::Backfill.into()).await
        },
        |activity_id, times| store_time_stream(install, activity_id, times),
    )
    .await
}

/// Run an on-demand fetch unless one with the same key is already running.
///
/// The key is a lease on the attempt store rather than a process-local set.
/// A set a restart empties cannot tell a fetch that was in flight when the app
/// died from a key nobody ever asked for, so a job that died holding one used
/// to be invisibly free and a key that kept failing was re-admitted the
/// instant it landed. Both are now the store's answer: the lease is a
/// generation the engine mints at init, and a failure backs the key off.
///
/// The refusals are five opposite answers rather than one `false`. No
/// credential never becomes one by asking again. A device that has said it is
/// offline gets nothing by asking until it is back. A key already in flight
/// stops being held the moment that job lands. A key backing off lands on its
/// own schedule. And a start before the engine opens is early, not refused.
///
/// `intent` is what the job's requests are for. A start the request budget
/// would defer under that intent is held with the time the hold lifts, before
/// the lease is taken, so the key stays free for the reconnect or resume.
pub(crate) fn spawn_once<F, Fut>(key: JobKey, intent: Intent, job: F) -> FfiStartResult
where
    F: FnOnce(u64, LiveSource) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<(), NetError>> + Send,
{
    spawn_once_at(key, &crate::net::governor::GOVERNOR, intent, now_ms, job)
}
